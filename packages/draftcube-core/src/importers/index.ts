import { parseComposeSpec } from './compose.js';
import { parseKubernetesYaml } from './kubernetes.js';
import { parsePodmanQuadlets } from './quadlet.js';
import type {
  InfraFormat,
  InfraImportInput,
  InfraImportOptions,
  InfraImportResult
} from './types.js';

export { parseComposeSpec } from './compose.js';
export { inferInfraIcon, infraGraphToDiagram } from './infraGraph.js';
export { parseKubernetesYaml } from './kubernetes.js';
export { parsePodmanQuadlets } from './quadlet.js';
export {
  type InfraEdge,
  type InfraFormat,
  type InfraGraph,
  type InfraImportFormatOption,
  type InfraImportInput,
  type InfraImportOptions,
  type InfraImportResult,
  type InfraImportSummary,
  type InfraNode,
  type InfraTier,
  type InfraZone,
  MAX_INFRA_IMPORT_BYTES,
  MAX_INFRA_NODES,
  MAX_YAML_ALIASES
} from './types.js';

const QUADLET_FILENAME_REGEX = /\.(?:container|pod|network|volume)$/i;
const QUADLET_SECTION_REGEX = /^\s*\[(?:Container|Pod|Network|Volume)\]\s*$/m;
const K8S_APIVERSION_REGEX = /^\s*apiVersion\s*:/m;
const K8S_KIND_REGEX = /^\s*kind\s*:/m;
const COMPOSE_SERVICES_REGEX = /^\s*services\s*:/m;

const combineYamlText = (input: InfraImportInput): string => {
  const parts: string[] = [];
  if (input.files) {
    for (const content of Object.values(input.files)) {
      const trimmed = content.trim();
      if (trimmed.length > 0) parts.push(trimmed);
    }
  }
  if (input.content && input.content.trim().length > 0) {
    parts.push(input.content.trim());
  }
  return parts.join('\n---\n');
};

/**
 * Heuristically detects whether the provided infrastructure manifest(s) represent
 * **Podman Quadlets**, **Kubernetes / Helm / `podman generate kube` YAML**, or
 * **Compose Spec** (`compose.yml` / `docker-compose.yml`).
 *
 * @param input - Raw text content and/or filename-to-content map.
 * @returns Detected {@link InfraFormat}, or `null` when unrecognized.
 */
export const detectInfraFormat = (input: InfraImportInput): InfraFormat | null => {
  if (input.files) {
    const filenames = Object.keys(input.files);
    if (filenames.some((name) => QUADLET_FILENAME_REGEX.test(name))) {
      return 'quadlet';
    }
  }

  const combined = combineYamlText(input);
  if (!combined) return null;

  if (QUADLET_SECTION_REGEX.test(combined)) {
    return 'quadlet';
  }
  if (K8S_APIVERSION_REGEX.test(combined) && K8S_KIND_REGEX.test(combined)) {
    return 'kubernetes';
  }
  if (COMPOSE_SERVICES_REGEX.test(combined)) {
    return 'compose';
  }
  return null;
};

/**
 * Deterministically imports Compose Spec (`compose.yml`), Podman Quadlet unit files,
 * `podman generate kube` output, or Kubernetes / `helm template` YAML manifests into
 * a validated, auto-laid-out Draftcube v2 `DiagramDocument`.
 *
 * @param input - Single manifest text, multi-file map, or both.
 * @param options - Format override, title/view overrides, and resource inclusion toggles.
 * @returns Validated {@link InfraImportResult} including summary counts and warnings.
 * @throws {Error} When input is empty, unrecognized, malformed, or exceeds safety caps.
 */
export const importInfrastructure = (
  input: InfraImportInput,
  options: InfraImportOptions = {}
): InfraImportResult => {
  const formatOption = options.format ?? 'auto';
  const resolvedFormat: InfraFormat | null =
    formatOption === 'auto' ? detectInfraFormat(input) : formatOption;

  if (!resolvedFormat) {
    throw new Error(
      'Could not detect infrastructure format. Provide a Compose file (services:), Podman Quadlet units ([Container]/[Pod]/[Network]), or Kubernetes YAML (apiVersion:/kind:).'
    );
  }

  switch (resolvedFormat) {
    case 'compose': {
      const text = combineYamlText(input);
      if (!text) throw new Error('Compose input is empty.');
      return parseComposeSpec(text, options);
    }
    case 'quadlet':
      return parsePodmanQuadlets(input, options);
    case 'kubernetes': {
      const text = combineYamlText(input);
      if (!text) throw new Error('Kubernetes YAML input is empty.');
      return parseKubernetesYaml(text, options);
    }
  }
};
