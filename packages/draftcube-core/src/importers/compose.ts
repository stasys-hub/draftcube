import { parseDocument } from 'yaml';
import type { ZoneNetwork } from '../schema/diagram.js';
import {
  applyDefaultTierZones,
  assertImportSizeWithinLimit,
  extractReferencedServiceHosts,
  inferInfraIcon,
  infraGraphToDiagram
} from './infraGraph.js';
import {
  type InfraEdge,
  type InfraGraph,
  type InfraImportOptions,
  type InfraImportResult,
  type InfraNode,
  type InfraZone,
  MAX_YAML_ALIASES
} from './types.js';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const formatComposePort = (entry: unknown): string | null => {
  if (typeof entry === 'string' || typeof entry === 'number') {
    const raw = String(entry).trim();
    return raw.length > 0 ? raw : null;
  }
  if (isRecord(entry)) {
    const published = entry.published !== undefined ? String(entry.published) : '';
    const target = entry.target !== undefined ? String(entry.target) : '';
    const protocol =
      typeof entry.protocol === 'string' && entry.protocol !== 'tcp' ? `/${entry.protocol}` : '';
    if (published && target) return `${published}:${target}${protocol}`;
    if (target) return `${target}${protocol}`;
  }
  return null;
};

const extractNetworkIpam = (rawNetwork: unknown): ZoneNetwork | undefined => {
  if (!isRecord(rawNetwork) || !isRecord(rawNetwork.ipam)) return undefined;
  const configs = rawNetwork.ipam.config;
  if (!Array.isArray(configs)) return undefined;

  for (const entry of configs) {
    if (!isRecord(entry)) continue;
    const subnet =
      typeof entry.subnet === 'string' && entry.subnet.trim().length > 0
        ? entry.subnet.trim().slice(0, 64)
        : undefined;
    const gateway =
      typeof entry.gateway === 'string' && entry.gateway.trim().length > 0
        ? entry.gateway.trim().slice(0, 64)
        : undefined;
    if (subnet || gateway) {
      return {
        ...(subnet ? { cidr: subnet } : {}),
        ...(gateway ? { gateway } : {})
      };
    }
  }
  return undefined;
};

const extractServiceNetworks = (rawNetworks: unknown): string[] => {
  if (Array.isArray(rawNetworks)) {
    return rawNetworks.filter(
      (item): item is string => typeof item === 'string' && item.trim().length > 0
    );
  }
  if (isRecord(rawNetworks)) {
    return Object.keys(rawNetworks).filter((key) => key.trim().length > 0);
  }
  return [];
};

const extractServiceDependsOn = (rawDepends: unknown): string[] => {
  if (Array.isArray(rawDepends)) {
    return rawDepends.filter(
      (item): item is string => typeof item === 'string' && item.trim().length > 0
    );
  }
  if (isRecord(rawDepends)) {
    return Object.keys(rawDepends).filter((key) => key.trim().length > 0);
  }
  return [];
};

const extractServiceLinks = (rawLinks: unknown): string[] => {
  if (!Array.isArray(rawLinks)) return [];
  const targets: string[] = [];
  for (const item of rawLinks) {
    if (typeof item !== 'string') continue;
    const service = item.split(':')[0]?.trim();
    if (service) targets.push(service);
  }
  return targets;
};

const extractNamedVolumeRefs = (
  rawVolumes: unknown,
  declaredVolumes: ReadonlySet<string>
): string[] => {
  if (!Array.isArray(rawVolumes)) return [];
  const refs: string[] = [];

  for (const entry of rawVolumes) {
    if (typeof entry === 'string') {
      const source = entry.split(':')[0]?.trim();
      if (!source) continue;
      // Ignore bind mounts (relative ./, ../, absolute /, or Windows drive paths).
      const isBindPath =
        source.startsWith('.') ||
        source.startsWith('/') ||
        source.startsWith('~') ||
        /^[a-zA-Z]:[\\/]/.test(source);
      if (!isBindPath && (declaredVolumes.has(source) || /^[a-zA-Z0-9._-]+$/.test(source))) {
        refs.push(source);
      }
    } else if (isRecord(entry)) {
      const type = typeof entry.type === 'string' ? entry.type : 'volume';
      const source = typeof entry.source === 'string' ? entry.source.trim() : '';
      if (type === 'volume' && source) {
        refs.push(source);
      }
    }
  }

  return refs;
};

const collectEnvironmentValues = (rawEnv: unknown): string[] => {
  const values: string[] = [];
  if (Array.isArray(rawEnv)) {
    for (const item of rawEnv) {
      if (typeof item !== 'string') continue;
      const eqIdx = item.indexOf('=');
      if (eqIdx >= 0) {
        values.push(item.slice(eqIdx + 1));
      }
    }
  } else if (isRecord(rawEnv)) {
    for (const val of Object.values(rawEnv)) {
      if (typeof val === 'string' || typeof val === 'number') {
        values.push(String(val));
      }
    }
  }
  return values;
};

const summarizeImage = (image: string): string => {
  const trimmed = image.trim();
  const segments = trimmed.split('/');
  const last = segments[segments.length - 1] ?? trimmed;
  return last.length > 40 ? `${last.slice(0, 39)}…` : last;
};

/**
 * Parses a Compose Spec (`compose.yml` / `docker-compose.yml` for Docker Compose or Podman Compose)
 * into a validated, auto-laid-out Draftcube v2 `DiagramDocument`.
 *
 * Strictly redacts environment variable values — values are scanned solely for structural
 * sibling service hostnames and are never copied into node descriptions, tags, or metadata.
 *
 * @param content - Raw YAML content of a Compose file.
 * @param options - Optional title, view name, and volume inclusion controls.
 * @returns Validated {@link InfraImportResult}.
 * @throws {Error} On oversized input, YAML syntax/alias errors, or missing `services`.
 */
export const parseComposeSpec = (
  content: string,
  options: InfraImportOptions = {}
): InfraImportResult => {
  assertImportSizeWithinLimit([content]);

  const doc = parseDocument(content);
  if (doc.errors.length > 0) {
    throw new Error(`Invalid Compose YAML: ${doc.errors[0]?.message ?? 'parse error'}`);
  }

  const root = doc.toJS({ maxAliasCount: MAX_YAML_ALIASES });
  if (!isRecord(root) || !isRecord(root.services)) {
    throw new Error('Compose manifest must contain a top-level "services" mapping.');
  }

  const includeVolumes = options.includeVolumes ?? true;
  const projectName =
    typeof root.name === 'string' && root.name.trim().length > 0 ? root.name.trim() : undefined;

  const warnings: string[] = [];
  const zones: InfraZone[] = [];
  const zoneIds = new Set<string>();
  const nodes: InfraNode[] = [];
  const edges: InfraEdge[] = [];

  if (isRecord(root.networks)) {
    for (const [netName, rawNet] of Object.entries(root.networks)) {
      const trimmed = netName.trim();
      if (!trimmed || zoneIds.has(trimmed)) continue;
      zoneIds.add(trimmed);
      const network = extractNetworkIpam(rawNet);
      zones.push({
        id: trimmed,
        label: trimmed,
        ...(network ? { network } : {})
      });
    }
  }

  const declaredVolumes = new Set<string>(
    isRecord(root.volumes)
      ? Object.keys(root.volumes)
          .map((k) => k.trim())
          .filter(Boolean)
      : []
  );

  const serviceEntries = Object.entries(root.services);
  if (serviceEntries.length === 0) {
    throw new Error('Compose manifest "services" mapping is empty.');
  }

  const serviceNameSet = new Set<string>(serviceEntries.map(([name]) => name.toLowerCase()));
  const serviceIdByLower = new Map<string, string>();
  const volumeNodesCreated = new Map<string, string>();

  for (const [serviceName, rawService] of serviceEntries) {
    const serviceId = `svc-${serviceName}`;
    serviceIdByLower.set(serviceName.toLowerCase(), serviceId);

    const svc = isRecord(rawService) ? rawService : {};
    const image = typeof svc.image === 'string' ? svc.image.trim() : undefined;
    const ports = Array.isArray(svc.ports)
      ? svc.ports.map(formatComposePort).filter((p): p is string => p !== null)
      : [];

    const inferred = inferInfraIcon({
      ...(image ? { image } : {}),
      name: serviceName,
      role: 'workload'
    });

    const serviceNetworks = extractServiceNetworks(svc.networks);
    let primaryZoneId: string | undefined;
    for (const net of serviceNetworks) {
      if (!zoneIds.has(net)) {
        zoneIds.add(net);
        zones.push({ id: net, label: net });
      }
      if (!primaryZoneId) {
        primaryZoneId = net;
      }
    }

    const descParts: string[] = [];
    if (image) {
      descParts.push(summarizeImage(image));
    } else if (svc.build !== undefined) {
      descParts.push('Custom build');
    }
    if (ports.length > 0) {
      descParts.push(`Ports: ${ports.slice(0, 3).join(', ')}`);
    }

    nodes.push({
      id: serviceId,
      name: serviceName,
      icon: inferred.icon,
      tier: inferred.tier,
      ...(primaryZoneId ? { zoneId: primaryZoneId } : {}),
      ...(descParts.length > 0 ? { description: descParts.join(' · ') } : {}),
      tags: ['compose']
    });
  }

  // Second pass: wire depends_on, links, named volumes, and safe env host references.
  for (const [serviceName, rawService] of serviceEntries) {
    const svc = isRecord(rawService) ? rawService : {};
    const sourceId = serviceIdByLower.get(serviceName.toLowerCase());
    if (!sourceId) continue;

    const explicitTargets = new Set<string>();

    for (const dep of extractServiceDependsOn(svc.depends_on)) {
      const targetId = serviceIdByLower.get(dep.toLowerCase());
      if (targetId && targetId !== sourceId) {
        explicitTargets.add(targetId);
        edges.push({
          sourceId,
          targetId,
          label: 'depends on',
          style: 'SOLID',
          direction: 'FORWARD'
        });
      }
    }

    for (const linked of extractServiceLinks(svc.links)) {
      const targetId = serviceIdByLower.get(linked.toLowerCase());
      if (targetId && targetId !== sourceId && !explicitTargets.has(targetId)) {
        explicitTargets.add(targetId);
        edges.push({
          sourceId,
          targetId,
          label: 'link',
          style: 'SOLID',
          direction: 'FORWARD'
        });
      }
    }

    // Scan environment values solely for sibling hostnames without storing raw env values.
    const envValues = collectEnvironmentValues(svc.environment);
    const selfLower = serviceName.toLowerCase();
    for (const val of envValues) {
      for (const host of extractReferencedServiceHosts(val, serviceNameSet, selfLower)) {
        const targetId = serviceIdByLower.get(host);
        if (targetId && targetId !== sourceId && !explicitTargets.has(targetId)) {
          explicitTargets.add(targetId);
          edges.push({
            sourceId,
            targetId,
            style: 'DASHED',
            direction: 'FORWARD'
          });
        }
      }
    }

    if (includeVolumes) {
      const volumeRefs = extractNamedVolumeRefs(svc.volumes, declaredVolumes);
      const ownerNode = nodes.find((n) => n.id === sourceId);
      for (const volName of volumeRefs) {
        let volNodeId = volumeNodesCreated.get(volName);
        if (!volNodeId) {
          volNodeId = `vol-${volName}`;
          volumeNodesCreated.set(volName, volNodeId);
          nodes.push({
            id: volNodeId,
            name: volName,
            icon: 'core:storage',
            tier: 'data',
            ...(ownerNode?.zoneId ? { zoneId: ownerNode.zoneId } : {}),
            description: 'Named volume',
            tags: ['compose', 'volume']
          });
        }
        edges.push({
          sourceId,
          targetId: volNodeId,
          label: 'mount',
          style: 'DASHED',
          direction: 'FORWARD'
        });
      }
    }
  }

  const graph: InfraGraph = {
    title:
      options.title?.trim() || (projectName ? `${projectName} (Compose)` : 'Compose Architecture'),
    zones,
    nodes,
    edges,
    warnings,
    skippedCount: 0
  };

  applyDefaultTierZones(graph);

  return infraGraphToDiagram(graph, {
    ...(options.title ? { title: options.title } : {}),
    ...(options.viewName ? { viewName: options.viewName } : {}),
    format: 'compose'
  });
};
