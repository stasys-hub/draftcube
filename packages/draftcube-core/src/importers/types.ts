import type {
  ConnectorDirection,
  ConnectorStyle,
  DiagramDocument,
  ZoneNetwork
} from '../schema/diagram.js';

/** Supported declarative infrastructure manifest formats (ADR-0011). */
export type InfraFormat = 'compose' | 'quadlet' | 'kubernetes';

/** Format selection accepted by {@link importInfrastructure}. */
export type InfraImportFormatOption = 'auto' | InfraFormat;

/** Semantic architecture tier used for icon/zone grouping when no explicit network/namespace exists. */
export type InfraTier = 'edge' | 'app' | 'data' | 'ops';

/** Raw infrastructure input accepting either single-string content, multi-file map, or both. */
export interface InfraImportInput {
  /** Single manifest or concatenated multi-document text (YAML or Quadlet units). */
  content?: string;
  /** Optional map of filename -> file contents (ideal for multi-file Podman Quadlets or YAML bundles). */
  files?: Readonly<Record<string, string>>;
}

/** Tuning options for {@link importInfrastructure}. */
export interface InfraImportOptions {
  /** Explicit format override or `'auto'` (default) for automatic detection. */
  format?: InfraImportFormatOption;
  /** Optional diagram title override. */
  title?: string;
  /** Optional primary view name override (default `'Main'`). */
  viewName?: string;
  /** Whether to materialize named volumes / PersistentVolumeClaims as storage nodes (default `true`). */
  includeVolumes?: boolean;
  /** Whether to include Kubernetes ConfigMaps and Secrets as metadata-only nodes (default `false`). */
  includeConfigResources?: boolean;
  /** When importing a single Kubernetes namespace, group workloads into semantic tier zones (default `true`). */
  groupSingleNamespaceByTier?: boolean;
}

/** Normalized intermediate zone before diagram layout. */
export interface InfraZone {
  id: string;
  label: string;
  color?: string;
  network?: ZoneNetwork;
}

/** Normalized intermediate node before diagram layout. */
export interface InfraNode {
  id: string;
  name: string;
  icon: string;
  tier: InfraTier;
  zoneId?: string;
  description?: string;
  tags?: string[];
}

/** Normalized intermediate connector edge before diagram layout. */
export interface InfraEdge {
  id?: string;
  sourceId: string;
  targetId: string;
  label?: string;
  style?: ConnectorStyle;
  direction?: ConnectorDirection;
  color?: string;
  animated?: boolean;
}

/** Format-agnostic intermediate infrastructure graph lowered to a `DiagramDocument`. */
export interface InfraGraph {
  title: string;
  zones: InfraZone[];
  nodes: InfraNode[];
  edges: InfraEdge[];
  warnings: string[];
  skippedCount: number;
}

/** Summary counts reported alongside an imported `DiagramDocument`. */
export interface InfraImportSummary {
  zones: number;
  nodes: number;
  connectors: number;
  skipped: number;
}

/** Result returned by {@link importInfrastructure}. */
export interface InfraImportResult {
  document: DiagramDocument;
  format: InfraFormat;
  summary: InfraImportSummary;
  warnings: string[];
}

/** Maximum raw byte budget accepted per infrastructure import call (1 MiB). */
export const MAX_INFRA_IMPORT_BYTES = 1_048_576;

/** Maximum number of nodes materialized in a single imported diagram view. */
export const MAX_INFRA_NODES = 200;

/** Maximum YAML alias expansions permitted per document to block billion-laughs payloads. */
export const MAX_YAML_ALIASES = 50;
