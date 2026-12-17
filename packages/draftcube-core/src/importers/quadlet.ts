import {
  applyDefaultTierZones,
  assertImportSizeWithinLimit,
  extractReferencedServiceHosts,
  inferInfraIcon,
  infraGraphToDiagram
} from './infraGraph.js';
import type {
  InfraEdge,
  InfraGraph,
  InfraImportInput,
  InfraImportOptions,
  InfraImportResult,
  InfraNode,
  InfraZone
} from './types.js';

type QuadletUnitKind = 'container' | 'pod' | 'network' | 'volume';

interface ParsedQuadletUnit {
  filename: string;
  stem: string;
  kind: QuadletUnitKind;
  sections: Map<string, Map<string, string[]>>;
}

const QUADLET_EXTENSION_REGEX = /\.(container|pod|network|volume)$/i;
const HEADER_FILENAME_REGEX =
  /^(?:#|;)\s*(?:file:\s*)?([a-zA-Z0-9._/-]+\.(?:container|pod|network|volume))\s*$/i;

const getSectionValues = (unit: ParsedQuadletUnit, section: string, key: string): string[] => {
  return unit.sections.get(section.toLowerCase())?.get(key.toLowerCase()) ?? [];
};

const getFirstSectionValue = (
  unit: ParsedQuadletUnit,
  section: string,
  key: string
): string | undefined => {
  return getSectionValues(unit, section, key)[0];
};

const parseIniSections = (raw: string): Map<string, Map<string, string[]>> => {
  const sections = new Map<string, Map<string, string[]>>();
  let currentSection = '';

  for (const rawLine of raw.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith(';')) {
      continue;
    }

    const sectionMatch = /^\[([^\]]+)\]$/.exec(line);
    if (sectionMatch?.[1]) {
      currentSection = sectionMatch[1].trim().toLowerCase();
      if (!sections.has(currentSection)) {
        sections.set(currentSection, new Map<string, string[]>());
      }
      continue;
    }

    const eqIdx = line.indexOf('=');
    if (eqIdx <= 0 || !currentSection) continue;

    const key = line.slice(0, eqIdx).trim().toLowerCase();
    const value = line.slice(eqIdx + 1).trim();
    if (!key) continue;

    let sectionMap = sections.get(currentSection);
    if (!sectionMap) {
      sectionMap = new Map<string, string[]>();
      sections.set(currentSection, sectionMap);
    }
    const existing = sectionMap.get(key) ?? [];
    existing.push(value);
    sectionMap.set(key, existing);
  }

  return sections;
};

const inferQuadletKind = (
  filename: string | undefined,
  sections: Map<string, Map<string, string[]>>
): QuadletUnitKind | null => {
  if (filename) {
    const extMatch = QUADLET_EXTENSION_REGEX.exec(filename.trim());
    if (extMatch?.[1]) {
      return extMatch[1].toLowerCase() as QuadletUnitKind;
    }
  }
  if (sections.has('container')) return 'container';
  if (sections.has('pod')) return 'pod';
  if (sections.has('network')) return 'network';
  if (sections.has('volume')) return 'volume';
  return null;
};

const stripUnitSuffix = (raw: string): string => {
  const base = raw.trim().split('/').pop() ?? raw.trim();
  return base.replace(/\.(?:container|pod|network|volume|service)$/i, '');
};

const splitSingleContentIntoUnits = (
  content: string
): Array<{ filename?: string; body: string }> => {
  const blocks: Array<{ filename?: string; body: string }> = [];
  let currentFilename: string | undefined;
  let currentLines: string[] = [];

  const flush = () => {
    const body = currentLines.join('\n').trim();
    if (body.length > 0) {
      blocks.push({ ...(currentFilename ? { filename: currentFilename } : {}), body });
    }
    currentLines = [];
  };

  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed === '---') {
      flush();
      currentFilename = undefined;
      continue;
    }
    const headerMatch = HEADER_FILENAME_REGEX.exec(trimmed);
    if (headerMatch?.[1]) {
      if (currentLines.some((l) => l.trim().startsWith('['))) {
        flush();
      }
      currentFilename = headerMatch[1].trim();
      continue;
    }
    currentLines.push(line);
  }

  flush();
  return blocks;
};

const parseQuadletUnits = (input: InfraImportInput): ParsedQuadletUnit[] => {
  const rawUnits: Array<{ filename?: string; body: string }> = [];

  if (input.files) {
    for (const [filename, body] of Object.entries(input.files)) {
      if (body.trim().length > 0) {
        rawUnits.push({ filename, body });
      }
    }
  }

  if (input.content && input.content.trim().length > 0) {
    rawUnits.push(...splitSingleContentIntoUnits(input.content));
  }

  const parsed: ParsedQuadletUnit[] = [];
  rawUnits.forEach((raw, index) => {
    const sections = parseIniSections(raw.body);
    const kind = inferQuadletKind(raw.filename, sections);
    if (!kind) return;

    const explicitName =
      kind === 'container'
        ? getFirstSectionValue(
            { filename: '', stem: '', kind, sections },
            'container',
            'ContainerName'
          )
        : kind === 'pod'
          ? getFirstSectionValue({ filename: '', stem: '', kind, sections }, 'pod', 'PodName')
          : kind === 'network'
            ? getFirstSectionValue(
                { filename: '', stem: '', kind, sections },
                'network',
                'NetworkName'
              )
            : getFirstSectionValue(
                { filename: '', stem: '', kind, sections },
                'volume',
                'VolumeName'
              );

    const stem = raw.filename
      ? stripUnitSuffix(raw.filename)
      : explicitName?.trim() || `${kind}-${index + 1}`;
    const filename = raw.filename ?? `${stem}.${kind}`;

    parsed.push({ filename, stem, kind, sections });
  });

  return parsed;
};

const summarizeImage = (image: string): string => {
  const trimmed = image.trim();
  const segments = trimmed.split('/');
  const last = segments[segments.length - 1] ?? trimmed;
  return last.length > 40 ? `${last.slice(0, 39)}…` : last;
};

/**
 * Parses Podman Quadlet systemd unit files (`.container`, `.pod`, `.network`, `.volume`)
 * from either a multi-file map or a single pasted block into a validated Draftcube v2
 * `DiagramDocument`.
 *
 * Strictly redacts `Environment=` values — values are scanned solely for structural
 * references to sibling container units and are never copied into diagram text.
 *
 * @param input - Quadlet unit text and/or filename-to-content map.
 * @param options - Optional title, view name, and volume inclusion controls.
 * @returns Validated {@link InfraImportResult}.
 * @throws {Error} On oversized input or when no valid Quadlet unit sections are present.
 */
export const parsePodmanQuadlets = (
  input: InfraImportInput,
  options: InfraImportOptions = {}
): InfraImportResult => {
  const texts: string[] = [];
  if (input.content) texts.push(input.content);
  if (input.files) texts.push(...Object.values(input.files));
  assertImportSizeWithinLimit(texts);

  const units = parseQuadletUnits(input);
  if (units.length === 0) {
    throw new Error(
      'No Podman Quadlet units found. Expected [Container], [Pod], [Network], or [Volume] sections.'
    );
  }

  const includeVolumes = options.includeVolumes ?? true;
  const warnings: string[] = [];
  const zones: InfraZone[] = [];
  const zoneIds = new Set<string>();
  const nodes: InfraNode[] = [];
  const edges: InfraEdge[] = [];

  const ensureZone = (rawRef: string, prefix: 'pod' | 'net', labelSuffix: string): string => {
    const stem = stripUnitSuffix(rawRef);
    const zoneId = `${prefix}-${stem.toLowerCase()}`;
    if (!zoneIds.has(zoneId)) {
      zoneIds.add(zoneId);
      zones.push({
        id: zoneId,
        label: `${stem} (${labelSuffix})`,
        color: prefix === 'pod' ? 'purple' : 'blue'
      });
    }
    return zoneId;
  };

  // Pass 1: register explicit .pod, .network, and .volume units.
  const volumeIdByStem = new Map<string, string>();
  for (const unit of units) {
    if (unit.kind === 'pod') {
      const podName = getFirstSectionValue(unit, 'pod', 'PodName') ?? unit.stem;
      ensureZone(podName, 'pod', 'Pod');
    } else if (unit.kind === 'network') {
      const netName = getFirstSectionValue(unit, 'network', 'NetworkName') ?? unit.stem;
      ensureZone(netName, 'net', 'Network');
    } else if (unit.kind === 'volume' && includeVolumes) {
      const volName = getFirstSectionValue(unit, 'volume', 'VolumeName') ?? unit.stem;
      const volId = `vol-${volName.toLowerCase()}`;
      volumeIdByStem.set(unit.stem.toLowerCase(), volId);
      volumeIdByStem.set(volName.toLowerCase(), volId);
      nodes.push({
        id: volId,
        name: volName,
        icon: 'core:storage',
        tier: 'data',
        description: 'Podman volume',
        tags: ['podman', 'quadlet', 'volume']
      });
    }
  }

  // Pass 2: register .container units as nodes.
  const containerUnits = units.filter((u) => u.kind === 'container');
  const containerIdByKey = new Map<string, string>();
  const knownHostNames = new Set<string>();

  for (const unit of containerUnits) {
    const displayName = getFirstSectionValue(unit, 'container', 'ContainerName') ?? unit.stem;
    const nodeId = `ctr-${unit.stem.toLowerCase()}`;
    containerIdByKey.set(unit.stem.toLowerCase(), nodeId);
    containerIdByKey.set(displayName.toLowerCase(), nodeId);
    knownHostNames.add(unit.stem.toLowerCase());
    knownHostNames.add(displayName.toLowerCase());

    const image = getFirstSectionValue(unit, 'container', 'Image');
    const ports = getSectionValues(unit, 'container', 'PublishPort');
    const podRef = getFirstSectionValue(unit, 'container', 'Pod');
    const networkRef = getFirstSectionValue(unit, 'container', 'Network');

    let zoneId: string | undefined;
    if (podRef) {
      zoneId = ensureZone(podRef, 'pod', 'Pod');
    } else if (networkRef && networkRef !== 'host' && networkRef !== 'none') {
      zoneId = ensureZone(networkRef, 'net', 'Network');
    }

    const inferred = inferInfraIcon({
      ...(image ? { image } : {}),
      name: displayName,
      role: 'workload'
    });

    const descParts: string[] = [];
    if (image) descParts.push(summarizeImage(image));
    if (ports.length > 0) descParts.push(`Ports: ${ports.slice(0, 3).join(', ')}`);

    nodes.push({
      id: nodeId,
      name: displayName,
      icon: inferred.icon,
      tier: inferred.tier,
      ...(zoneId ? { zoneId } : {}),
      ...(descParts.length > 0 ? { description: descParts.join(' · ') } : {}),
      tags: ['podman', 'quadlet']
    });
  }

  if (nodes.length === 0) {
    throw new Error('Quadlet input did not declare any containers or volumes to visualize.');
  }

  // Pass 3: wire systemd unit dependencies, volume mounts, and safe env host hints.
  for (const unit of containerUnits) {
    const sourceId = containerIdByKey.get(unit.stem.toLowerCase());
    if (!sourceId) continue;

    const ownerNode = nodes.find((n) => n.id === sourceId);
    const linkedTargets = new Set<string>();

    const depTokens = [
      ...getSectionValues(unit, 'unit', 'Requires'),
      ...getSectionValues(unit, 'unit', 'Wants'),
      ...getSectionValues(unit, 'unit', 'After')
    ].flatMap((line) => line.split(/\s+/).filter(Boolean));

    for (const token of depTokens) {
      const targetStem = stripUnitSuffix(token).toLowerCase();
      const targetId = containerIdByKey.get(targetStem);
      if (targetId && targetId !== sourceId && !linkedTargets.has(targetId)) {
        linkedTargets.add(targetId);
        edges.push({
          sourceId,
          targetId,
          label: 'requires',
          style: 'SOLID',
          direction: 'FORWARD'
        });
      }
    }

    if (includeVolumes) {
      for (const volSpec of getSectionValues(unit, 'container', 'Volume')) {
        const rawSource = volSpec.split(':')[0]?.trim();
        if (!rawSource) continue;
        const isBindPath = rawSource.startsWith('/') || rawSource.startsWith('.');
        if (isBindPath) continue;

        const volStem = stripUnitSuffix(rawSource);
        const key = volStem.toLowerCase();
        let volId = volumeIdByStem.get(key);
        if (!volId) {
          volId = `vol-${key}`;
          volumeIdByStem.set(key, volId);
          nodes.push({
            id: volId,
            name: volStem,
            icon: 'core:storage',
            tier: 'data',
            ...(ownerNode?.zoneId ? { zoneId: ownerNode.zoneId } : {}),
            description: 'Podman volume',
            tags: ['podman', 'quadlet', 'volume']
          });
        }
        edges.push({
          sourceId,
          targetId: volId,
          label: 'mount',
          style: 'DASHED',
          direction: 'FORWARD'
        });
      }
    }

    // Inspect Environment= values only for sibling hostnames without retaining raw values.
    const selfLower = unit.stem.toLowerCase();
    for (const envEntry of getSectionValues(unit, 'container', 'Environment')) {
      const eqIdx = envEntry.indexOf('=');
      if (eqIdx < 0) continue;
      const rawVal = envEntry.slice(eqIdx + 1).replace(/^["']|["']$/g, '');
      for (const host of extractReferencedServiceHosts(rawVal, knownHostNames, selfLower)) {
        const targetId = containerIdByKey.get(host);
        if (targetId && targetId !== sourceId && !linkedTargets.has(targetId)) {
          linkedTargets.add(targetId);
          edges.push({
            sourceId,
            targetId,
            style: 'DASHED',
            direction: 'FORWARD'
          });
        }
      }
    }
  }

  const graph: InfraGraph = {
    title: options.title?.trim() || 'Podman Quadlet Architecture',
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
    format: 'quadlet'
  });
};
