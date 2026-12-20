import { applyCommands } from '../commands.js';
import type { DiagramCommand } from '../contracts.js';
import { autoLayout } from '../layout.js';
import { createEmptyDiagram, diagramDocumentSchema } from '../schema/diagram.js';
import {
  type InfraFormat,
  type InfraGraph,
  type InfraImportResult,
  type InfraTier,
  MAX_INFRA_IMPORT_BYTES,
  MAX_INFRA_NODES
} from './types.js';

const ZONE_COLOR_CYCLE = ['blue', 'emerald', 'purple', 'amber', 'cyan', 'slate'] as const;

const TIER_ZONE_META: Record<InfraTier, { id: string; label: string; color: string }> = {
  edge: { id: 'tier-edge', label: 'Edge & Ingress', color: 'purple' },
  app: { id: 'tier-app', label: 'Services & Workloads', color: 'blue' },
  data: { id: 'tier-data', label: 'Data & Storage', color: 'emerald' },
  ops: { id: 'tier-ops', label: 'Observability & Ops', color: 'amber' }
};

interface IconMatchRule {
  pattern: RegExp;
  icon: string;
  tier: InfraTier;
}

const IMAGE_ICON_RULES: readonly IconMatchRule[] = [
  {
    pattern:
      /(?:postgres|postgresql|mysql|mariadb|mongo|mongodb|cockroach|timescale|clickhouse|sqlite|oracle|mssql|cassandra|surreal|neo4j|etcd)/i,
    icon: 'core:database',
    tier: 'data'
  },
  {
    pattern: /(?:redis|valkey|memcached|dragonfly|keydb|hazelcast)/i,
    icon: 'core:cache',
    tier: 'data'
  },
  {
    pattern: /(?:kafka|redpanda|rabbitmq|nats|pulsar|activemq|mosquitto|emqx|zookeeper)/i,
    icon: 'core:queue',
    tier: 'data'
  },
  {
    pattern: /(?:minio|localstack|garage|seaweedfs|ceph|s3|storage|volume|pvc|backup|velero)/i,
    icon: 'core:storage',
    tier: 'data'
  },
  {
    pattern:
      /(?:prometheus|grafana|jaeger|tempo|loki|otel|opentelemetry|datadog|elastic|elasticsearch|kibana|fluent|vector|sentry|uptime|alertmanager)/i,
    icon: 'core:monitoring',
    tier: 'ops'
  },
  {
    pattern: /(?:keycloak|authelia|authentik|dex|vault|oauth|oidc|idp|auth|identity|cerbos|opa)/i,
    icon: 'core:shield',
    tier: 'edge'
  },
  {
    pattern: /(?:waf|firewall|crowdsec|modsecurity|falco)/i,
    icon: 'core:firewall',
    tier: 'edge'
  },
  {
    pattern:
      /(?:traefik|caddy|nginx|haproxy|envoy|kong|apisix|krakend|ingress|gateway|proxy|reverse-proxy|cloudflare)/i,
    icon: 'core:gateway',
    tier: 'edge'
  },
  {
    pattern: /(?:frontend|web|spa|ui|dashboard|client|next|nuxt|vite|react|vue|svelte|storybook)/i,
    icon: 'core:browser',
    tier: 'edge'
  },
  {
    pattern: /(?:worker|celery|sidekiq|bull|cron|scheduler|batch|consumer|runner|agent|job)/i,
    icon: 'core:worker',
    tier: 'app'
  }
];

/**
 * Infers a built-in `@draftcube/core` icon ID and architecture tier from container image,
 * service name, and resource role hints.
 *
 * @param hints - Image reference, service/resource name, Kubernetes kind, or semantic role.
 * @returns Matched `{ icon, tier }`.
 */
export const inferInfraIcon = (hints: {
  image?: string;
  name?: string;
  kind?: string;
  role?: 'ingress' | 'service' | 'workload' | 'storage' | 'config';
}): { icon: string; tier: InfraTier } => {
  if (hints.role === 'ingress') {
    return { icon: 'core:gateway', tier: 'edge' };
  }
  if (hints.role === 'storage') {
    return { icon: 'core:storage', tier: 'data' };
  }
  if (hints.role === 'config') {
    const isSecret = hints.kind?.toLowerCase() === 'secret';
    return { icon: isSecret ? 'core:shield' : 'core:cube', tier: 'ops' };
  }
  if (hints.role === 'service') {
    return { icon: 'core:load-balancer', tier: 'edge' };
  }

  const normalizedKind = hints.kind?.toLowerCase() ?? '';
  if (normalizedKind === 'job' || normalizedKind === 'cronjob') {
    return { icon: 'core:worker', tier: 'app' };
  }

  const combined = `${hints.image ?? ''} ${hints.name ?? ''}`.trim();
  for (const rule of IMAGE_ICON_RULES) {
    if (rule.pattern.test(combined)) {
      return { icon: rule.icon, tier: rule.tier };
    }
  }

  if (normalizedKind === 'statefulset') {
    return { icon: 'core:database', tier: 'data' };
  }

  return { icon: 'core:container', tier: 'app' };
};

/**
 * Sanitizes an arbitrary identifier into a `SAFE_ID_REGEX`-compliant (`[a-zA-Z0-9._-]`) ID.
 *
 * @param raw - Source identifier string.
 * @param fallback - Fallback base string if sanitization leaves nothing.
 * @returns Clean safe ID segment.
 */
export const sanitizeSafeId = (raw: string, fallback: string): string => {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return cleaned.length > 0 ? cleaned : fallback;
};

/**
 * Ensures raw UTF-8 input stays within the 1 MiB import safety budget.
 *
 * @param texts - Raw input strings to measure.
 * @throws {Error} When total UTF-8 size exceeds `MAX_INFRA_IMPORT_BYTES`.
 */
export const assertImportSizeWithinLimit = (texts: readonly string[]): void => {
  let totalBytes = 0;
  for (const text of texts) {
    // Approximate UTF-8 byte upper bound cleanly without requiring Node Buffer in browsers.
    totalBytes += new TextEncoder().encode(text).byteLength;
    if (totalBytes > MAX_INFRA_IMPORT_BYTES) {
      throw new Error(
        `Infrastructure input exceeds the ${Math.round(MAX_INFRA_IMPORT_BYTES / 1024)} KiB safety limit.`
      );
    }
  }
};

/**
 * Scans a raw environment/URL value strictly for structural references to known sibling
 * service hostnames (e.g., `postgres://user:pass@db:5432/app` or `REDIS_HOST=redis`)
 * without ever retaining, returning, or logging the value itself.
 *
 * @param rawValue - Environment value string to inspect.
 * @param knownServiceNames - Lowercase set of sibling service names in the manifest.
 * @param selfName - Lowercase name of the owning service (excluded from self-links).
 * @returns Matching sibling service names referenced as hosts.
 */
export const extractReferencedServiceHosts = (
  rawValue: string,
  knownServiceNames: ReadonlySet<string>,
  selfName: string
): string[] => {
  const value = rawValue.trim();
  if (!value) return [];

  const matched = new Set<string>();
  const lower = value.toLowerCase();

  // Direct host match (e.g. DB_HOST=postgres or REDIS_ADDR=redis:6379)
  const hostOnly = lower.split(':')[0]?.trim();
  if (hostOnly && hostOnly !== selfName && knownServiceNames.has(hostOnly)) {
    matched.add(hostOnly);
  }

  // URI host extraction (e.g. postgres://user:secret@db:5432/mydb, http://api:8080/v1)
  const uriHostRegex = /[a-z][a-z0-9+.-]*:\/\/(?:[^/\s@]+@)?([a-z0-9][a-z0-9._-]*)(?::\d+)?/gi;
  let match = uriHostRegex.exec(value);
  while (match !== null) {
    const candidate = match[1]?.toLowerCase();
    if (candidate && candidate !== selfName && knownServiceNames.has(candidate)) {
      matched.add(candidate);
    }
    match = uriHostRegex.exec(value);
  }

  return Array.from(matched);
};

/**
 * Assigns tier-based zones (`Edge & Ingress`, `Services & Workloads`, `Data & Storage`,
 * `Observability & Ops`) to an `InfraGraph` when no explicit network/namespace zones exist.
 *
 * @param graph - Mutable intermediate graph to enrich with tier zones when appropriate.
 */
export const applyDefaultTierZones = (graph: InfraGraph): void => {
  if (graph.zones.length > 0 || graph.nodes.length < 2) {
    return;
  }

  const usedTiers = new Set<InfraTier>(graph.nodes.map((node) => node.tier));
  if (usedTiers.size < 2) {
    return;
  }

  const orderedTiers: readonly InfraTier[] = ['edge', 'app', 'data', 'ops'];
  for (const tier of orderedTiers) {
    if (!usedTiers.has(tier)) continue;
    const meta = TIER_ZONE_META[tier];
    graph.zones.push({ id: meta.id, label: meta.label, color: meta.color });
  }

  for (const node of graph.nodes) {
    if (!node.zoneId) {
      node.zoneId = TIER_ZONE_META[node.tier].id;
    }
  }
};

/**
 * Lowers a normalized {@link InfraGraph} into a validated, collision-free v2 `DiagramDocument`
 * using `@draftcube/core`'s semantic zone-grouped or layered `autoLayout` engine.
 *
 * @param graph - Intermediate infrastructure graph.
 * @param options - Title, view name, and source format metadata.
 * @returns Validated `DiagramDocument`, import summary, and non-fatal warnings.
 */
export const infraGraphToDiagram = (
  graph: InfraGraph,
  options: { title?: string; viewName?: string; format: InfraFormat }
): InfraImportResult => {
  const warnings = [...graph.warnings];
  let skipped = graph.skippedCount;

  let effectiveNodes = graph.nodes;
  if (effectiveNodes.length > MAX_INFRA_NODES) {
    const omitted = effectiveNodes.length - MAX_INFRA_NODES;
    skipped += omitted;
    warnings.push(
      `Manifest contains ${effectiveNodes.length} nodes; truncated to ${MAX_INFRA_NODES} nodes (${omitted} omitted).`
    );
    effectiveNodes = effectiveNodes.slice(0, MAX_INFRA_NODES);
  }

  const usedIds = new Set<string>();
  const allocateId = (raw: string, prefix: string): string => {
    const base = sanitizeSafeId(raw, prefix);
    if (!usedIds.has(base)) {
      usedIds.add(base);
      return base;
    }
    let suffix = 2;
    while (usedIds.has(`${base}-${suffix}`)) {
      suffix += 1;
    }
    const next = `${base}-${suffix}`;
    usedIds.add(next);
    return next;
  };

  // Deduplicate & keep only non-empty zones that contain at least one surviving node.
  const referencedZoneIds = new Set(
    effectiveNodes.map((n) => n.zoneId).filter((z): z is string => typeof z === 'string')
  );
  const activeZones = graph.zones.filter((zone) => referencedZoneIds.has(zone.id));
  const zoneIdMap = new Map<string, string>();
  const zoneIndexById = new Map<string, number>();

  activeZones.forEach((zone, index) => {
    const safeId = allocateId(`zone-${zone.id}`, 'zone');
    zoneIdMap.set(zone.id, safeId);
    zoneIndexById.set(zone.id, index);
  });

  const nodeIdMap = new Map<string, string>();
  for (const node of effectiveNodes) {
    nodeIdMap.set(node.id, allocateId(node.id, 'node'));
  }

  const title = (options.title?.trim() || graph.title || 'Imported Infrastructure').slice(0, 200);
  const viewName = options.viewName?.trim() || 'Main';
  const docId = sanitizeSafeId(title, 'imported-infra');
  const baseDoc = createEmptyDiagram(title, docId);
  if (baseDoc.views[0]) {
    baseDoc.views[0].name = viewName;
  }

  const commands: DiagramCommand[] = [];

  // Place zones in spacious temporary slots so autoLayout('zone-grouped') infers exact membership.
  const ZONE_SLOT_SPAN = 50;
  activeZones.forEach((zone, idx) => {
    const safeZoneId = zoneIdMap.get(zone.id);
    if (!safeZoneId) return;
    const x0 = idx * ZONE_SLOT_SPAN;
    commands.push({
      type: 'upsertZone',
      viewId: 'main',
      id: safeZoneId,
      from: { x: x0, y: 0 },
      to: { x: x0 + 40, y: 40 },
      color: zone.color ?? ZONE_COLOR_CYCLE[idx % ZONE_COLOR_CYCLE.length] ?? 'blue',
      label: zone.label,
      ...(zone.network ? { network: zone.network } : {})
    });
  });

  const zoneMemberCursor = new Map<number, number>();
  let unzonedCursor = 0;

  for (const node of effectiveNodes) {
    const safeNodeId = nodeIdMap.get(node.id);
    if (!safeNodeId) continue;

    let tile: { x: number; y: number };
    const zoneIdx = node.zoneId !== undefined ? zoneIndexById.get(node.zoneId) : undefined;
    if (zoneIdx !== undefined) {
      const slot = zoneMemberCursor.get(zoneIdx) ?? 0;
      zoneMemberCursor.set(zoneIdx, slot + 1);
      tile = {
        x: zoneIdx * ZONE_SLOT_SPAN + 1 + (slot % 35),
        y: 1 + Math.floor(slot / 35)
      };
    } else {
      const slot = unzonedCursor;
      unzonedCursor += 1;
      tile = {
        x: slot % 35,
        y: 60 + Math.floor(slot / 35)
      };
    }

    commands.push({
      type: 'upsertNode',
      viewId: 'main',
      id: safeNodeId,
      name: node.name,
      icon: node.icon,
      ...(node.description ? { description: node.description } : {}),
      ...(node.tags && node.tags.length > 0 ? { tags: node.tags } : {}),
      tile
    });
  }

  // Deduplicate edges cleanly by (source, target, label).
  const seenEdges = new Set<string>();
  let connectorCount = 0;
  for (const edge of graph.edges) {
    const safeSource = nodeIdMap.get(edge.sourceId);
    const safeTarget = nodeIdMap.get(edge.targetId);
    if (!safeSource || !safeTarget || safeSource === safeTarget) continue;

    const edgeKey = `${safeSource}->${safeTarget}:${edge.label ?? ''}`;
    if (seenEdges.has(edgeKey)) continue;
    seenEdges.add(edgeKey);

    const connId = allocateId(edge.id ?? `conn-${safeSource}-${safeTarget}`, 'conn');
    connectorCount += 1;
    commands.push({
      type: 'connectNodes',
      viewId: 'main',
      id: connId,
      sourceItemId: safeSource,
      targetItemId: safeTarget,
      style: edge.style ?? 'SOLID',
      direction: edge.direction ?? 'FORWARD',
      ...(edge.color ? { color: edge.color } : {}),
      ...(edge.label ? { description: edge.label } : {}),
      ...(edge.animated ? { animated: true } : {})
    });
  }

  const { document: populated } = applyCommands(baseDoc, commands);
  const strategy = activeZones.length > 0 ? 'zone-grouped' : 'layered';
  const laidOut = autoLayout(populated, 'main', strategy);
  const validated = diagramDocumentSchema.parse(laidOut);

  return {
    document: validated,
    format: options.format,
    summary: {
      zones: activeZones.length,
      nodes: effectiveNodes.length,
      connectors: connectorCount,
      skipped
    },
    warnings
  };
};
