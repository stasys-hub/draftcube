import { parseAllDocuments } from 'yaml';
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

interface K8sResource {
  apiVersion: string;
  kind: string;
  metadata: {
    name: string;
    namespace: string;
    labels: Record<string, string>;
  };
  spec: Record<string, unknown>;
}

const WORKLOAD_KINDS = new Set(['Deployment', 'StatefulSet', 'DaemonSet', 'Pod', 'Job', 'CronJob']);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const toStringRecord = (value: unknown): Record<string, string> => {
  if (!isRecord(value)) return {};
  const result: Record<string, string> = {};
  for (const [k, v] of Object.entries(value)) {
    if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
      result[k] = String(v);
    }
  }
  return result;
};

const matchesSelector = (
  selector: Readonly<Record<string, string>>,
  labels: Readonly<Record<string, string>>
): boolean => {
  const entries = Object.entries(selector);
  if (entries.length === 0) return false;
  return entries.every(([key, val]) => labels[key] === val);
};

const hasUnrenderedGoTemplate = (content: string): boolean => {
  const nonCommentLines = content
    .split(/\r?\n/)
    .filter((line) => !line.trimStart().startsWith('#'))
    .join('\n');
  return /\{\{-?\s*(?:\.Values|\.Release|\.Chart|include|if|range|define|template|with)\b/.test(
    nonCommentLines
  );
};

const summarizeImage = (image: string): string => {
  const trimmed = image.trim();
  const segments = trimmed.split('/');
  const last = segments[segments.length - 1] ?? trimmed;
  return last.length > 36 ? `${last.slice(0, 35)}…` : last;
};

const flattenK8sDocs = (rawDocs: unknown[]): K8sResource[] => {
  const flattened: K8sResource[] = [];

  const pushIfResource = (candidate: unknown) => {
    if (!isRecord(candidate)) return;
    const kind = typeof candidate.kind === 'string' ? candidate.kind.trim() : '';
    const apiVersion = typeof candidate.apiVersion === 'string' ? candidate.apiVersion.trim() : '';
    if (!kind) return;

    if (kind === 'List' && Array.isArray(candidate.items)) {
      for (const item of candidate.items) {
        pushIfResource(item);
      }
      return;
    }

    const meta = isRecord(candidate.metadata) ? candidate.metadata : {};
    const name = typeof meta.name === 'string' ? meta.name.trim() : '';
    if (!name) return;

    const namespace =
      typeof meta.namespace === 'string' && meta.namespace.trim().length > 0
        ? meta.namespace.trim()
        : 'default';

    flattened.push({
      apiVersion,
      kind,
      metadata: {
        name,
        namespace,
        labels: toStringRecord(meta.labels)
      },
      spec: isRecord(candidate.spec) ? candidate.spec : {}
    });
  };

  for (const doc of rawDocs) {
    pushIfResource(doc);
  }

  return flattened;
};

interface ExtractedWorkloadInfo {
  nodeId: string;
  resource: K8sResource;
  podLabels: Record<string, string>;
  images: string[];
  ports: string[];
  pvcClaims: string[];
  configMapRefs: string[];
  secretRefs: string[];
  rawEnvValues: string[];
}

const extractPodTemplate = (
  resource: K8sResource
): { podSpec: Record<string, unknown>; podLabels: Record<string, string> } => {
  if (resource.kind === 'Pod') {
    return { podSpec: resource.spec, podLabels: resource.metadata.labels };
  }
  if (resource.kind === 'CronJob') {
    const jobTemplate = isRecord(resource.spec.jobTemplate) ? resource.spec.jobTemplate : {};
    const jobSpec = isRecord(jobTemplate.spec) ? jobTemplate.spec : {};
    const template = isRecord(jobSpec.template) ? jobSpec.template : {};
    const tplMeta = isRecord(template.metadata) ? template.metadata : {};
    return {
      podSpec: isRecord(template.spec) ? template.spec : {},
      podLabels: { ...resource.metadata.labels, ...toStringRecord(tplMeta.labels) }
    };
  }
  const template = isRecord(resource.spec.template) ? resource.spec.template : {};
  const tplMeta = isRecord(template.metadata) ? template.metadata : {};
  return {
    podSpec: isRecord(template.spec) ? template.spec : {},
    podLabels: { ...resource.metadata.labels, ...toStringRecord(tplMeta.labels) }
  };
};

const extractWorkloadInfo = (resource: K8sResource, nodeId: string): ExtractedWorkloadInfo => {
  const { podSpec, podLabels } = extractPodTemplate(resource);
  const containers = Array.isArray(podSpec.containers) ? podSpec.containers : [];

  const images: string[] = [];
  const ports: string[] = [];
  const pvcClaims = new Set<string>();
  const configMapRefs = new Set<string>();
  const secretRefs = new Set<string>();
  const rawEnvValues: string[] = [];

  for (const rawContainer of containers) {
    if (!isRecord(rawContainer)) continue;
    if (typeof rawContainer.image === 'string' && rawContainer.image.trim()) {
      images.push(rawContainer.image.trim());
    }
    if (Array.isArray(rawContainer.ports)) {
      for (const rawPort of rawContainer.ports) {
        if (!isRecord(rawPort)) continue;
        const containerPort = rawPort.containerPort;
        const hostPort = rawPort.hostPort;
        if (typeof containerPort === 'number') {
          ports.push(
            typeof hostPort === 'number' ? `${hostPort}:${containerPort}` : String(containerPort)
          );
        }
      }
    }

    if (Array.isArray(rawContainer.envFrom)) {
      for (const entry of rawContainer.envFrom) {
        if (!isRecord(entry)) continue;
        if (isRecord(entry.configMapRef) && typeof entry.configMapRef.name === 'string') {
          configMapRefs.add(entry.configMapRef.name);
        }
        if (isRecord(entry.secretRef) && typeof entry.secretRef.name === 'string') {
          secretRefs.add(entry.secretRef.name);
        }
      }
    }

    if (Array.isArray(rawContainer.env)) {
      for (const entry of rawContainer.env) {
        if (!isRecord(entry)) continue;
        // Scan plain env values only for structural service references — never retain the value.
        if (typeof entry.value === 'string') {
          rawEnvValues.push(entry.value);
        }
        const valueFrom = isRecord(entry.valueFrom) ? entry.valueFrom : undefined;
        if (valueFrom) {
          if (
            isRecord(valueFrom.configMapKeyRef) &&
            typeof valueFrom.configMapKeyRef.name === 'string'
          ) {
            configMapRefs.add(valueFrom.configMapKeyRef.name);
          }
          if (isRecord(valueFrom.secretKeyRef) && typeof valueFrom.secretKeyRef.name === 'string') {
            secretRefs.add(valueFrom.secretKeyRef.name);
          }
        }
      }
    }
  }

  const volumes = Array.isArray(podSpec.volumes) ? podSpec.volumes : [];
  for (const vol of volumes) {
    if (!isRecord(vol)) continue;
    if (
      isRecord(vol.persistentVolumeClaim) &&
      typeof vol.persistentVolumeClaim.claimName === 'string'
    ) {
      pvcClaims.add(vol.persistentVolumeClaim.claimName);
    }
    if (isRecord(vol.configMap) && typeof vol.configMap.name === 'string') {
      configMapRefs.add(vol.configMap.name);
    }
    if (isRecord(vol.secret) && typeof vol.secret.secretName === 'string') {
      secretRefs.add(vol.secret.secretName);
    }
  }

  if (Array.isArray(resource.spec.volumeClaimTemplates)) {
    for (const vct of resource.spec.volumeClaimTemplates) {
      if (isRecord(vct) && isRecord(vct.metadata) && typeof vct.metadata.name === 'string') {
        pvcClaims.add(vct.metadata.name);
      }
    }
  }

  return {
    nodeId,
    resource,
    podLabels,
    images,
    ports,
    pvcClaims: Array.from(pvcClaims),
    configMapRefs: Array.from(configMapRefs),
    secretRefs: Array.from(secretRefs),
    rawEnvValues
  };
};

const extractIngressTargets = (
  resource: K8sResource
): Array<{ serviceName: string; label?: string }> => {
  const targets: Array<{ serviceName: string; label?: string }> = [];

  if (resource.kind === 'HTTPRoute') {
    const rules = Array.isArray(resource.spec.rules) ? resource.spec.rules : [];
    for (const rule of rules) {
      if (!isRecord(rule)) continue;
      const matches = Array.isArray(rule.matches) ? rule.matches : [];
      const firstPath =
        isRecord(matches[0]) &&
        isRecord(matches[0].path) &&
        typeof matches[0].path.value === 'string'
          ? matches[0].path.value
          : undefined;
      const backendRefs = Array.isArray(rule.backendRefs) ? rule.backendRefs : [];
      for (const backend of backendRefs) {
        if (!isRecord(backend) || typeof backend.name !== 'string') continue;
        targets.push({
          serviceName: backend.name,
          label: firstPath ? `HTTP ${firstPath}` : 'HTTP'
        });
      }
    }
    return targets;
  }

  const hasTls = Array.isArray(resource.spec.tls) && resource.spec.tls.length > 0;
  const proto = hasTls ? 'HTTPS' : 'HTTP';

  const defaultBackend = isRecord(resource.spec.defaultBackend)
    ? resource.spec.defaultBackend
    : undefined;
  if (
    defaultBackend &&
    isRecord(defaultBackend.service) &&
    typeof defaultBackend.service.name === 'string'
  ) {
    targets.push({ serviceName: defaultBackend.service.name, label: proto });
  }

  const rules = Array.isArray(resource.spec.rules) ? resource.spec.rules : [];
  for (const rule of rules) {
    if (!isRecord(rule) || !isRecord(rule.http)) continue;
    const paths = Array.isArray(rule.http.paths) ? rule.http.paths : [];
    for (const pathEntry of paths) {
      if (!isRecord(pathEntry) || !isRecord(pathEntry.backend)) continue;
      const pathStr = typeof pathEntry.path === 'string' ? pathEntry.path : undefined;
      const serviceName =
        isRecord(pathEntry.backend.service) && typeof pathEntry.backend.service.name === 'string'
          ? pathEntry.backend.service.name
          : typeof pathEntry.backend.serviceName === 'string'
            ? pathEntry.backend.serviceName
            : undefined;
      if (serviceName) {
        targets.push({
          serviceName,
          label: pathStr && pathStr !== '/' ? `${proto} ${pathStr}` : proto
        });
      }
    }
  }

  return targets;
};

/**
 * Parses multi-document Kubernetes YAML, `helm template` output, and `podman generate kube` YAML
 * into a validated, auto-laid-out Draftcube v2 `DiagramDocument`.
 *
 * Strictly redacts `Secret.data`, `Secret.stringData`, `ConfigMap.data`, and container env values
 * so credentials never leak into node descriptions or exported diagrams.
 *
 * @param content - Multi-document Kubernetes YAML string.
 * @param options - Optional title, view name, volume/config toggles, and namespace grouping controls.
 * @returns Validated {@link InfraImportResult}.
 * @throws {Error} On oversized input, unrendered Helm templates, YAML syntax/alias errors, or empty manifests.
 */
export const parseKubernetesYaml = (
  content: string,
  options: InfraImportOptions = {}
): InfraImportResult => {
  assertImportSizeWithinLimit([content]);

  if (hasUnrenderedGoTemplate(content)) {
    throw new Error(
      'Detected unrendered Helm/Go template syntax ({{ ... }}). Run "helm template ." first and import the rendered YAML.'
    );
  }

  const yamlDocs = parseAllDocuments(content);
  const rawObjects: unknown[] = [];

  for (const doc of yamlDocs) {
    if (doc.errors.length > 0) {
      throw new Error(`Invalid Kubernetes YAML: ${doc.errors[0]?.message ?? 'parse error'}`);
    }
    const parsed = doc.toJS({ maxAliasCount: MAX_YAML_ALIASES });
    if (parsed !== null && parsed !== undefined) {
      rawObjects.push(parsed);
    }
  }

  const resources = flattenK8sDocs(rawObjects);
  if (resources.length === 0) {
    throw new Error(
      'No valid Kubernetes resources found (expected objects with "kind" and "metadata.name").'
    );
  }

  const includeVolumes = options.includeVolumes ?? true;
  const includeConfigResources = options.includeConfigResources ?? false;
  const groupSingleNamespaceByTier = options.groupSingleNamespaceByTier ?? true;

  const warnings: string[] = [];
  let skippedCount = 0;

  const explicitNamespaces = new Set<string>();
  const usedNamespaces = new Set<string>();
  for (const res of resources) {
    if (res.kind === 'Namespace') {
      explicitNamespaces.add(res.metadata.name);
      usedNamespaces.add(res.metadata.name);
    } else {
      usedNamespaces.add(res.metadata.namespace);
    }
  }

  const useNamespaceZones =
    usedNamespaces.size > 1 || (explicitNamespaces.size >= 1 && !groupSingleNamespaceByTier);

  const zones: InfraZone[] = [];
  if (useNamespaceZones) {
    for (const ns of usedNamespaces) {
      zones.push({ id: `ns-${ns}`, label: `Namespace: ${ns}` });
    }
  }

  const resolveZoneId = (ns: string): string | undefined =>
    useNamespaceZones ? `ns-${ns}` : undefined;

  const nodes: InfraNode[] = [];
  const edges: InfraEdge[] = [];

  const workloads: ExtractedWorkloadInfo[] = [];
  const serviceNodeByNsName = new Map<string, { nodeId: string; resource: K8sResource }>();
  const ingressResources: Array<{ nodeId: string; resource: K8sResource }> = [];
  const pvcNodeByNsName = new Map<string, string>();
  const configNodeByNsName = new Map<string, string>();
  const secretNodeByNsName = new Map<string, string>();
  const networkPolicies: K8sResource[] = [];

  const nsKey = (ns: string, name: string): string => `${ns}/${name}`;

  for (const res of resources) {
    const { kind, metadata, spec } = res;
    const zoneId = resolveZoneId(metadata.namespace);

    if (kind === 'Namespace') {
      continue;
    }

    if (WORKLOAD_KINDS.has(kind)) {
      const nodeId = `k8s-${kind.toLowerCase()}-${metadata.namespace}-${metadata.name}`;
      const info = extractWorkloadInfo(res, nodeId);
      workloads.push(info);

      const primaryImage = info.images[0];
      const inferred = inferInfraIcon({
        ...(primaryImage ? { image: primaryImage } : {}),
        name: metadata.name,
        kind,
        role: 'workload'
      });

      const replicas = typeof spec.replicas === 'number' ? spec.replicas : undefined;
      const descParts: string[] = [replicas !== undefined ? `${kind} (${replicas}×)` : kind];
      if (info.images.length === 1 && primaryImage) {
        descParts.push(summarizeImage(primaryImage));
      } else if (info.images.length > 1) {
        descParts.push(`${info.images.length} containers`);
      }
      if (info.ports.length > 0) {
        descParts.push(`Ports: ${info.ports.slice(0, 3).join(', ')}`);
      }

      nodes.push({
        id: nodeId,
        name: metadata.name,
        icon: inferred.icon,
        tier: inferred.tier,
        ...(zoneId ? { zoneId } : {}),
        description: descParts.join(' · '),
        tags: ['kubernetes', kind.toLowerCase()]
      });
      continue;
    }

    if (kind === 'Service') {
      const nodeId = `k8s-svc-${metadata.namespace}-${metadata.name}`;
      const serviceType = typeof spec.type === 'string' ? spec.type : 'ClusterIP';
      const ports = Array.isArray(spec.ports)
        ? spec.ports
            .filter(isRecord)
            .map((p) => (typeof p.port === 'number' ? String(p.port) : null))
            .filter((p): p is string => p !== null)
        : [];
      const isExternal = serviceType === 'LoadBalancer' || serviceType === 'NodePort';
      const descParts = [`Service (${serviceType})`];
      if (ports.length > 0) descParts.push(`Port ${ports.slice(0, 3).join(', ')}`);

      serviceNodeByNsName.set(nsKey(metadata.namespace, metadata.name), { nodeId, resource: res });
      nodes.push({
        id: nodeId,
        name: metadata.name,
        icon: isExternal ? 'core:load-balancer' : 'core:network',
        tier: isExternal ? 'edge' : 'app',
        ...(zoneId ? { zoneId } : {}),
        description: descParts.join(' · '),
        tags: ['kubernetes', 'service']
      });
      continue;
    }

    if (kind === 'Ingress' || kind === 'HTTPRoute') {
      const nodeId = `k8s-ing-${metadata.namespace}-${metadata.name}`;
      const rules = Array.isArray(spec.rules) ? spec.rules : [];
      const hosts = rules
        .filter(isRecord)
        .map((r) => (typeof r.host === 'string' ? r.host : null))
        .filter((h): h is string => h !== null);
      const descParts = [kind];
      if (hosts.length > 0) descParts.push(hosts[0] ?? '');

      ingressResources.push({ nodeId, resource: res });
      nodes.push({
        id: nodeId,
        name: metadata.name,
        icon: 'core:gateway',
        tier: 'edge',
        ...(zoneId ? { zoneId } : {}),
        description: descParts.filter(Boolean).join(' · '),
        tags: ['kubernetes', kind.toLowerCase()]
      });
      continue;
    }

    if (kind === 'PersistentVolumeClaim') {
      if (!includeVolumes) {
        skippedCount += 1;
        continue;
      }
      const nodeId = `k8s-pvc-${metadata.namespace}-${metadata.name}`;
      const resourcesObj = isRecord(spec.resources) ? spec.resources : undefined;
      const requests =
        resourcesObj && isRecord(resourcesObj.requests) ? resourcesObj.requests : undefined;
      const storage =
        requests && typeof requests.storage === 'string' ? requests.storage : undefined;

      pvcNodeByNsName.set(nsKey(metadata.namespace, metadata.name), nodeId);
      nodes.push({
        id: nodeId,
        name: metadata.name,
        icon: 'core:storage',
        tier: 'data',
        ...(zoneId ? { zoneId } : {}),
        description: storage ? `PVC (${storage})` : 'PersistentVolumeClaim',
        tags: ['kubernetes', 'pvc']
      });
      continue;
    }

    if (kind === 'ConfigMap' || kind === 'Secret') {
      if (!includeConfigResources) {
        skippedCount += 1;
        continue;
      }
      const nodeId = `k8s-${kind.toLowerCase()}-${metadata.namespace}-${metadata.name}`;
      const inferred = inferInfraIcon({ kind, role: 'config' });
      if (kind === 'ConfigMap') {
        configNodeByNsName.set(nsKey(metadata.namespace, metadata.name), nodeId);
      } else {
        secretNodeByNsName.set(nsKey(metadata.namespace, metadata.name), nodeId);
      }
      // Strictly metadata-only: never inspect or copy Secret.data / Secret.stringData / ConfigMap.data.
      nodes.push({
        id: nodeId,
        name: metadata.name,
        icon: inferred.icon,
        tier: inferred.tier,
        ...(zoneId ? { zoneId } : {}),
        description: kind,
        tags: ['kubernetes', kind.toLowerCase()]
      });
      continue;
    }

    if (kind === 'NetworkPolicy') {
      networkPolicies.push(res);
      continue;
    }

    skippedCount += 1;
  }

  if (nodes.length === 0) {
    throw new Error(
      'No supported Kubernetes workloads, services, ingresses, or PVCs were found in the manifest.'
    );
  }

  // Wire Ingress / HTTPRoute -> Service
  for (const { nodeId, resource } of ingressResources) {
    const targets = extractIngressTargets(resource);
    for (const target of targets) {
      const svcEntry = serviceNodeByNsName.get(
        nsKey(resource.metadata.namespace, target.serviceName)
      );
      if (svcEntry) {
        edges.push({
          sourceId: nodeId,
          targetId: svcEntry.nodeId,
          ...(target.label ? { label: target.label } : {}),
          style: 'SOLID',
          direction: 'FORWARD',
          animated: true
        });
      }
    }
  }

  // Wire Service -> Matching Workloads via spec.selector
  for (const { nodeId, resource } of serviceNodeByNsName.values()) {
    const selector = toStringRecord(resource.spec.selector);
    if (Object.keys(selector).length === 0) continue;

    const firstPort =
      Array.isArray(resource.spec.ports) &&
      isRecord(resource.spec.ports[0]) &&
      typeof resource.spec.ports[0].port === 'number'
        ? resource.spec.ports[0].port
        : undefined;

    for (const workload of workloads) {
      if (workload.resource.metadata.namespace !== resource.metadata.namespace) continue;
      if (matchesSelector(selector, workload.podLabels)) {
        edges.push({
          sourceId: nodeId,
          targetId: workload.nodeId,
          ...(firstPort !== undefined ? { label: `TCP ${firstPort}` } : {}),
          style: 'SOLID',
          direction: 'FORWARD'
        });
      }
    }
  }

  // Wire Workloads -> PVCs, optional ConfigMaps/Secrets, and inferred sibling Service hosts
  const serviceNamesByNs = new Map<string, Set<string>>();
  for (const { resource } of serviceNodeByNsName.values()) {
    const ns = resource.metadata.namespace;
    const set = serviceNamesByNs.get(ns) ?? new Set<string>();
    set.add(resource.metadata.name.toLowerCase());
    serviceNamesByNs.set(ns, set);
  }

  for (const workload of workloads) {
    const ns = workload.resource.metadata.namespace;
    const zoneId = resolveZoneId(ns);

    if (includeVolumes) {
      for (const claimName of workload.pvcClaims) {
        const key = nsKey(ns, claimName);
        let pvcId = pvcNodeByNsName.get(key);
        if (!pvcId) {
          pvcId = `k8s-pvc-${ns}-${claimName}`;
          pvcNodeByNsName.set(key, pvcId);
          nodes.push({
            id: pvcId,
            name: claimName,
            icon: 'core:storage',
            tier: 'data',
            ...(zoneId ? { zoneId } : {}),
            description: 'PVC claim',
            tags: ['kubernetes', 'pvc']
          });
        }
        edges.push({
          sourceId: workload.nodeId,
          targetId: pvcId,
          label: 'PVC',
          style: 'DASHED',
          direction: 'FORWARD'
        });
      }
    }

    if (includeConfigResources) {
      for (const cmName of workload.configMapRefs) {
        const cmId = configNodeByNsName.get(nsKey(ns, cmName));
        if (cmId) {
          edges.push({
            sourceId: workload.nodeId,
            targetId: cmId,
            label: 'config',
            style: 'DOTTED',
            direction: 'FORWARD'
          });
        }
      }
      for (const secretName of workload.secretRefs) {
        const secId = secretNodeByNsName.get(nsKey(ns, secretName));
        if (secId) {
          edges.push({
            sourceId: workload.nodeId,
            targetId: secId,
            label: 'secret',
            style: 'DOTTED',
            direction: 'FORWARD'
          });
        }
      }
    }

    const knownServices = serviceNamesByNs.get(ns);
    if (knownServices && knownServices.size > 0) {
      const selfLower = workload.resource.metadata.name.toLowerCase();
      for (const rawVal of workload.rawEnvValues) {
        for (const host of extractReferencedServiceHosts(rawVal, knownServices, selfLower)) {
          const matchedSvc = Array.from(serviceNodeByNsName.values()).find(
            (entry) =>
              entry.resource.metadata.namespace === ns &&
              entry.resource.metadata.name.toLowerCase() === host
          );
          if (matchedSvc && matchedSvc.nodeId !== workload.nodeId) {
            edges.push({
              sourceId: workload.nodeId,
              targetId: matchedSvc.nodeId,
              style: 'DASHED',
              direction: 'FORWARD'
            });
          }
        }
      }
    }
  }

  // Wire NetworkPolicy allow edges between matched workloads in the same namespace
  for (const policy of networkPolicies) {
    const ns = policy.metadata.namespace;
    const targetSelector =
      isRecord(policy.spec.podSelector) && isRecord(policy.spec.podSelector.matchLabels)
        ? toStringRecord(policy.spec.podSelector.matchLabels)
        : {};
    const targetWorkloads = workloads.filter(
      (w) =>
        w.resource.metadata.namespace === ns &&
        (Object.keys(targetSelector).length === 0 || matchesSelector(targetSelector, w.podLabels))
    );

    const ingressRules = Array.isArray(policy.spec.ingress) ? policy.spec.ingress : [];
    for (const rule of ingressRules) {
      if (!isRecord(rule) || !Array.isArray(rule.from)) continue;
      for (const peer of rule.from) {
        if (!isRecord(peer) || !isRecord(peer.podSelector)) continue;
        const fromLabels = toStringRecord(peer.podSelector.matchLabels);
        if (Object.keys(fromLabels).length === 0) continue;
        const sourceWorkloads = workloads.filter(
          (w) => w.resource.metadata.namespace === ns && matchesSelector(fromLabels, w.podLabels)
        );
        for (const src of sourceWorkloads) {
          for (const dst of targetWorkloads) {
            if (src.nodeId === dst.nodeId) continue;
            edges.push({
              sourceId: src.nodeId,
              targetId: dst.nodeId,
              label: 'Policy Allow',
              style: 'DASHED',
              direction: 'FORWARD',
              color: 'amber'
            });
          }
        }
      }
    }
  }

  const isPodmanKube =
    resources.length > 0 &&
    resources.every(
      (r) => r.kind === 'Pod' || r.kind === 'Service' || r.kind === 'PersistentVolumeClaim'
    ) &&
    resources.some((r) => r.kind === 'Pod');

  const defaultTitle = isPodmanKube
    ? 'Podman Kube Architecture'
    : usedNamespaces.size === 1 && !usedNamespaces.has('default')
      ? `${Array.from(usedNamespaces)[0]} (Kubernetes)`
      : 'Kubernetes Architecture';

  const graph: InfraGraph = {
    title: options.title?.trim() || defaultTitle,
    zones,
    nodes,
    edges,
    warnings,
    skippedCount
  };

  if (!useNamespaceZones && groupSingleNamespaceByTier) {
    applyDefaultTierZones(graph);
  }

  return infraGraphToDiagram(graph, {
    ...(options.title ? { title: options.title } : {}),
    ...(options.viewName ? { viewName: options.viewName } : {}),
    format: 'kubernetes'
  });
};
