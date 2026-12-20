import { applyCommands } from './commands.js';
import type { DiagramCommand } from './contracts.js';
import {
  type Connector,
  type ConnectorCategory,
  type ConnectorDirection,
  type ConnectorStyle,
  type Coords,
  createEmptyDiagram,
  type DiagramDocument,
  type DiagramView,
  diagramDocumentSchema,
  type NodeItem,
  type OverlayNetwork,
  type TextBox,
  type ViewNode,
  type Zone,
  type ZoneNetwork
} from './schema/diagram.js';

/** Metadata describing a built-in starter architecture template. */
export interface StarterTemplateMeta {
  /** Stable template identifier passed to `createDiagramFromTemplate`. */
  id: string;
  /** Human-readable template title. */
  name: string;
  /** Architecture domain category (e.g. `'Cloud & Backend'`, `'Infrastructure'`). */
  category: string;
  /** Concise summary of the architecture pattern and included components. */
  description: string;
  /** Number of nodes placed in the template's main view. */
  nodeCount: number;
  /** Number of bounding zones in the template's main view. */
  zoneCount: number;
  /** Number of connectors in the template's main view. */
  connectorCount: number;
}

interface TemplateNodeSpec {
  id: string;
  name: string;
  icon: string;
  description: string;
  tags?: string[];
  ip?: string;
  subtitle?: string;
  overlays?: string[];
  tile: Coords;
}

interface TemplateZoneSpec {
  id: string;
  label: string;
  color: string;
  from: Coords;
  to: Coords;
  network?: ZoneNetwork;
}

interface TemplateConnectorSpec {
  id: string;
  sourceItemId: string;
  targetItemId: string;
  description?: string;
  style?: ConnectorStyle;
  direction?: ConnectorDirection;
  color?: string;
  animated?: boolean;
  category?: ConnectorCategory;
  speed?: string;
  waypoints?: Coords[];
}

interface TemplateBlueprint {
  id: string;
  name: string;
  category: string;
  description: string;
  overlays?: readonly OverlayNetwork[];
  nodes: readonly TemplateNodeSpec[];
  zones: readonly TemplateZoneSpec[];
  connectors: readonly TemplateConnectorSpec[];
}

const TEMPLATE_BLUEPRINTS: readonly TemplateBlueprint[] = [
  {
    id: 'microservices',
    name: 'Microservices Platform',
    category: 'Cloud & Backend',
    description:
      'Multi-tier microservices architecture with edge WAF, API gateway, domain services, shared data/messaging tier, and OpenTelemetry observability.',
    zones: [
      {
        id: 'zone-edge',
        label: 'Edge & Ingress',
        color: 'slate',
        from: { x: 0, y: 0 },
        to: { x: 4, y: 8 }
      },
      {
        id: 'zone-services',
        label: 'Services Mesh',
        color: 'blue',
        from: { x: 6, y: 0 },
        to: { x: 12, y: 8 }
      },
      {
        id: 'zone-data',
        label: 'Data & Messaging',
        color: 'emerald',
        from: { x: 14, y: 0 },
        to: { x: 18, y: 8 }
      },
      {
        id: 'zone-observability',
        label: 'Observability',
        color: 'amber',
        from: { x: 6, y: 10 },
        to: { x: 12, y: 13 }
      }
    ],
    nodes: [
      {
        id: 'web-client',
        name: 'Web App',
        icon: 'core:browser',
        description: 'Browser SPA frontend',
        tags: ['client', 'edge'],
        tile: { x: 1, y: 1 }
      },
      {
        id: 'mobile-client',
        name: 'Mobile App',
        icon: 'core:mobile',
        description: 'iOS & Android native clients',
        tags: ['client', 'mobile'],
        tile: { x: 1, y: 7 }
      },
      {
        id: 'waf',
        name: 'Edge WAF',
        icon: 'core:firewall',
        description: 'DDoS mitigation & rate limits',
        tags: ['security', 'edge'],
        tile: { x: 3, y: 4 }
      },
      {
        id: 'api-gateway',
        name: 'API Gateway',
        icon: 'core:gateway',
        description: 'JWT verification & L7 routing',
        tags: ['network', 'gateway'],
        tile: { x: 7, y: 4 }
      },
      {
        id: 'auth-service',
        name: 'Auth Service',
        icon: 'core:shield',
        description: 'OIDC & token issuance',
        tags: ['security', 'service'],
        tile: { x: 10, y: 1 }
      },
      {
        id: 'order-service',
        name: 'Orders Service',
        icon: 'core:container',
        description: 'Order lifecycle & checkout',
        tags: ['compute', 'service'],
        tile: { x: 10, y: 4 }
      },
      {
        id: 'billing-service',
        name: 'Billing Service',
        icon: 'core:container',
        description: 'Invoices & payment webhooks',
        tags: ['compute', 'service'],
        tile: { x: 10, y: 7 }
      },
      {
        id: 'postgres',
        name: 'PostgreSQL',
        icon: 'core:database',
        description: 'Primary transactional store',
        tags: ['data', 'sql'],
        tile: { x: 16, y: 1 }
      },
      {
        id: 'redis',
        name: 'Redis Cache',
        icon: 'core:cache',
        description: 'Session & hot-key cache',
        tags: ['data', 'cache'],
        tile: { x: 16, y: 4 }
      },
      {
        id: 'kafka',
        name: 'Kafka Event Bus',
        icon: 'core:queue',
        description: 'Async domain event streaming',
        tags: ['data', 'messaging'],
        tile: { x: 16, y: 7 }
      },
      {
        id: 'observability',
        name: 'Metrics & Tracing',
        icon: 'core:monitoring',
        description: 'OpenTelemetry traces, logs & alerts',
        tags: ['observability'],
        tile: { x: 9, y: 11 }
      }
    ],
    connectors: [
      {
        id: 'conn-web-waf',
        sourceItemId: 'web-client',
        targetItemId: 'waf',
        description: 'HTTPS'
      },
      {
        id: 'conn-mobile-waf',
        sourceItemId: 'mobile-client',
        targetItemId: 'waf',
        description: 'HTTPS'
      },
      {
        id: 'conn-waf-gw',
        sourceItemId: 'waf',
        targetItemId: 'api-gateway',
        description: 'Filtered Traffic'
      },
      {
        id: 'conn-gw-auth',
        sourceItemId: 'api-gateway',
        targetItemId: 'auth-service',
        description: 'Verify Token',
        style: 'DASHED'
      },
      {
        id: 'conn-gw-orders',
        sourceItemId: 'api-gateway',
        targetItemId: 'order-service',
        description: 'gRPC / REST'
      },
      {
        id: 'conn-gw-billing',
        sourceItemId: 'api-gateway',
        targetItemId: 'billing-service',
        description: 'gRPC / REST'
      },
      {
        id: 'conn-auth-redis',
        sourceItemId: 'auth-service',
        targetItemId: 'redis',
        description: 'Session Store'
      },
      {
        id: 'conn-orders-pg',
        sourceItemId: 'order-service',
        targetItemId: 'postgres',
        description: 'Read / Write'
      },
      {
        id: 'conn-orders-kafka',
        sourceItemId: 'order-service',
        targetItemId: 'kafka',
        description: 'OrderCreated',
        style: 'DASHED',
        animated: true
      },
      {
        id: 'conn-billing-kafka',
        sourceItemId: 'billing-service',
        targetItemId: 'kafka',
        description: 'Consume Events',
        style: 'DASHED'
      },
      {
        id: 'conn-billing-pg',
        sourceItemId: 'billing-service',
        targetItemId: 'postgres',
        description: 'Ledger Writes'
      },
      {
        id: 'conn-gw-obs',
        sourceItemId: 'api-gateway',
        targetItemId: 'observability',
        description: 'OTel Telemetry',
        style: 'DOTTED',
        color: 'amber'
      },
      {
        id: 'conn-orders-obs',
        sourceItemId: 'order-service',
        targetItemId: 'observability',
        description: 'Traces & Logs',
        style: 'DOTTED',
        color: 'amber'
      }
    ]
  },
  {
    id: 'kubernetes-cluster',
    name: 'Kubernetes Cluster',
    category: 'Infrastructure',
    description:
      'Production Kubernetes cluster featuring external load balancing, ingress controller, control plane, stateless pods, and stateful data & monitoring.',
    zones: [
      {
        id: 'zone-ingress',
        label: 'External Ingress',
        color: 'indigo',
        from: { x: 0, y: 2 },
        to: { x: 5, y: 8 }
      },
      {
        id: 'zone-control-plane',
        label: 'Control Plane',
        color: 'slate',
        from: { x: 7, y: 0 },
        to: { x: 13, y: 3 }
      },
      {
        id: 'zone-workloads',
        label: 'Workload Pods',
        color: 'blue',
        from: { x: 7, y: 5 },
        to: { x: 13, y: 11 }
      },
      {
        id: 'zone-stateful',
        label: 'Stateful Data & Monitoring',
        color: 'emerald',
        from: { x: 15, y: 2 },
        to: { x: 19, y: 11 }
      }
    ],
    nodes: [
      {
        id: 'users',
        name: 'End Users',
        icon: 'core:user',
        description: 'Public internet traffic',
        tags: ['client'],
        tile: { x: 1, y: 5 }
      },
      {
        id: 'ext-lb',
        name: 'Load Balancer',
        icon: 'core:load-balancer',
        description: 'Cloud L4/L7 load balancer',
        tags: ['network'],
        tile: { x: 4, y: 3 }
      },
      {
        id: 'ingress-gw',
        name: 'Ingress Controller',
        icon: 'core:gateway',
        description: 'TLS termination & path rules',
        tags: ['network', 'k8s'],
        tile: { x: 4, y: 7 }
      },
      {
        id: 'api-server',
        name: 'K8s API Server',
        icon: 'core:server',
        description: 'Cluster control & scheduling',
        tags: ['control-plane', 'k8s'],
        tile: { x: 8, y: 1 }
      },
      {
        id: 'etcd',
        name: 'etcd Cluster',
        icon: 'core:database',
        description: 'Distributed cluster state',
        tags: ['control-plane', 'data'],
        tile: { x: 12, y: 1 }
      },
      {
        id: 'web-pod',
        name: 'Web Pod',
        icon: 'core:container',
        description: 'Frontend Deployment (3x)',
        tags: ['pod', 'compute'],
        tile: { x: 8, y: 6 }
      },
      {
        id: 'api-pod',
        name: 'API Pod',
        icon: 'core:container',
        description: 'Backend API Deployment (5x)',
        tags: ['pod', 'compute'],
        tile: { x: 12, y: 6 }
      },
      {
        id: 'worker-pod',
        name: 'Job Worker Pod',
        icon: 'core:worker',
        description: 'Async queue consumer pods',
        tags: ['pod', 'worker'],
        tile: { x: 10, y: 9 }
      },
      {
        id: 'primary-db',
        name: 'Managed DB',
        icon: 'core:database',
        description: 'HA relational database',
        tags: ['data', 'stateful'],
        tile: { x: 17, y: 4 }
      },
      {
        id: 'pv-storage',
        name: 'Persistent Volumes',
        icon: 'core:storage',
        description: 'CSI block & shared volumes',
        tags: ['storage', 'stateful'],
        tile: { x: 17, y: 7 }
      },
      {
        id: 'prometheus',
        name: 'Prometheus & Grafana',
        icon: 'core:monitoring',
        description: 'Pod metrics, logs & alerts',
        tags: ['observability'],
        tile: { x: 17, y: 10 }
      }
    ],
    connectors: [
      {
        id: 'conn-users-lb',
        sourceItemId: 'users',
        targetItemId: 'ext-lb',
        description: 'HTTPS'
      },
      {
        id: 'conn-lb-ingress',
        sourceItemId: 'ext-lb',
        targetItemId: 'ingress-gw',
        description: 'Forward TLS'
      },
      {
        id: 'conn-ingress-web',
        sourceItemId: 'ingress-gw',
        targetItemId: 'web-pod',
        description: 'HTTP /'
      },
      {
        id: 'conn-ingress-api',
        sourceItemId: 'ingress-gw',
        targetItemId: 'api-pod',
        description: 'HTTP /api',
        animated: true
      },
      {
        id: 'conn-apiserver-etcd',
        sourceItemId: 'api-server',
        targetItemId: 'etcd',
        description: 'Raft State',
        direction: 'BIDIRECTIONAL'
      },
      {
        id: 'conn-apiserver-api',
        sourceItemId: 'api-server',
        targetItemId: 'api-pod',
        description: 'Schedule & Watch',
        style: 'DASHED'
      },
      {
        id: 'conn-api-worker',
        sourceItemId: 'api-pod',
        targetItemId: 'worker-pod',
        description: 'Dispatch Job'
      },
      {
        id: 'conn-api-db',
        sourceItemId: 'api-pod',
        targetItemId: 'primary-db',
        description: 'SQL Pool'
      },
      {
        id: 'conn-worker-pv',
        sourceItemId: 'worker-pod',
        targetItemId: 'pv-storage',
        description: 'Volume I/O'
      },
      {
        id: 'conn-api-prom',
        sourceItemId: 'api-pod',
        targetItemId: 'prometheus',
        description: 'Scrape /metrics',
        style: 'DOTTED',
        color: 'emerald'
      },
      {
        id: 'conn-worker-prom',
        sourceItemId: 'worker-pod',
        targetItemId: 'prometheus',
        description: 'Scrape /metrics',
        style: 'DOTTED',
        color: 'emerald'
      }
    ]
  },
  {
    id: 'event-driven-pipeline',
    name: 'Event-Driven Data Pipeline',
    category: 'Data & Streaming',
    description:
      'High-throughput streaming pipeline from event producers through ingestion gateway, partitioned message broker, serverless enrichers, to data lake and warehouse.',
    zones: [
      {
        id: 'zone-producers',
        label: 'Event Producers',
        color: 'slate',
        from: { x: 0, y: 1 },
        to: { x: 3, y: 7 }
      },
      {
        id: 'zone-ingestion',
        label: 'Ingestion & Broker',
        color: 'indigo',
        from: { x: 5, y: 1 },
        to: { x: 10, y: 7 }
      },
      {
        id: 'zone-processing',
        label: 'Stream Processing',
        color: 'amber',
        from: { x: 12, y: 1 },
        to: { x: 16, y: 7 }
      },
      {
        id: 'zone-sinks',
        label: 'Storage & Analytics',
        color: 'emerald',
        from: { x: 18, y: 0 },
        to: { x: 22, y: 8 }
      }
    ],
    nodes: [
      {
        id: 'app-events',
        name: 'App Telemetry',
        icon: 'core:browser',
        description: 'Clickstream & web events',
        tags: ['producer'],
        tile: { x: 1, y: 2 }
      },
      {
        id: 'iot-devices',
        name: 'Device Feeds',
        icon: 'core:mobile',
        description: 'Mobile & edge sensor feeds',
        tags: ['producer'],
        tile: { x: 1, y: 6 }
      },
      {
        id: 'ingest-gw',
        name: 'Ingestion Gateway',
        icon: 'core:gateway',
        description: 'Schema validation & auth',
        tags: ['ingestion', 'network'],
        tile: { x: 6, y: 4 }
      },
      {
        id: 'stream-bus',
        name: 'Event Stream',
        icon: 'core:queue',
        description: 'Partitioned topic broker',
        tags: ['streaming', 'broker'],
        tile: { x: 9, y: 4 }
      },
      {
        id: 'enrich-fn',
        name: 'Enricher Function',
        icon: 'core:function',
        description: 'Stateless transform & filter',
        tags: ['serverless', 'compute'],
        tile: { x: 14, y: 2 }
      },
      {
        id: 'agg-worker',
        name: 'Aggregator Worker',
        icon: 'core:worker',
        description: 'Windowed rollup jobs',
        tags: ['worker', 'compute'],
        tile: { x: 14, y: 6 }
      },
      {
        id: 'data-lake',
        name: 'Object Data Lake',
        icon: 'core:storage',
        description: 'Parquet raw & curated tiers',
        tags: ['storage', 'lake'],
        tile: { x: 20, y: 1 }
      },
      {
        id: 'analytics-db',
        name: 'Analytics Warehouse',
        icon: 'core:database',
        description: 'OLAP query & BI engine',
        tags: ['database', 'analytics'],
        tile: { x: 20, y: 4 }
      },
      {
        id: 'pipeline-mon',
        name: 'Pipeline Monitor',
        icon: 'core:monitoring',
        description: 'Consumer lag, DLQ & throughput',
        tags: ['observability'],
        tile: { x: 20, y: 7 }
      }
    ],
    connectors: [
      {
        id: 'conn-app-ingest',
        sourceItemId: 'app-events',
        targetItemId: 'ingest-gw',
        description: 'POST /events'
      },
      {
        id: 'conn-iot-ingest',
        sourceItemId: 'iot-devices',
        targetItemId: 'ingest-gw',
        description: 'HTTPS / MQTT'
      },
      {
        id: 'conn-ingest-stream',
        sourceItemId: 'ingest-gw',
        targetItemId: 'stream-bus',
        description: 'Publish Batch',
        animated: true
      },
      {
        id: 'conn-stream-enrich',
        sourceItemId: 'stream-bus',
        targetItemId: 'enrich-fn',
        description: 'Event Trigger',
        style: 'DASHED'
      },
      {
        id: 'conn-stream-agg',
        sourceItemId: 'stream-bus',
        targetItemId: 'agg-worker',
        description: 'Consumer Group',
        style: 'DASHED'
      },
      {
        id: 'conn-enrich-lake',
        sourceItemId: 'enrich-fn',
        targetItemId: 'data-lake',
        description: 'Write Parquet'
      },
      {
        id: 'conn-agg-warehouse',
        sourceItemId: 'agg-worker',
        targetItemId: 'analytics-db',
        description: 'Upsert Rollups'
      },
      {
        id: 'conn-stream-mon',
        sourceItemId: 'stream-bus',
        targetItemId: 'pipeline-mon',
        description: 'Partition Lag',
        style: 'DOTTED',
        color: 'amber'
      },
      {
        id: 'conn-agg-mon',
        sourceItemId: 'agg-worker',
        targetItemId: 'pipeline-mon',
        description: 'Job Health',
        style: 'DOTTED',
        color: 'amber'
      }
    ]
  },
  {
    id: 'ai-rag-stack',
    name: 'AI / RAG Agent Stack',
    category: 'AI & Agents',
    description:
      'Retrieval-augmented generation (RAG) agent platform with web chat client, API gateway & auth guardrails, agent orchestrator, ingestion worker, vector/SQL store, semantic cache, and LLM telemetry.',
    zones: [
      {
        id: 'zone-access',
        label: 'Client & Security',
        color: 'rose',
        from: { x: 0, y: 1 },
        to: { x: 5, y: 7 }
      },
      {
        id: 'zone-runtime',
        label: 'Agent Runtime',
        color: 'indigo',
        from: { x: 7, y: 1 },
        to: { x: 12, y: 7 }
      },
      {
        id: 'zone-knowledge',
        label: 'Knowledge & Telemetry',
        color: 'emerald',
        from: { x: 14, y: 0 },
        to: { x: 18, y: 10 }
      }
    ],
    nodes: [
      {
        id: 'chat-ui',
        name: 'Chat Web App',
        icon: 'core:browser',
        description: 'Streaming AI assistant UI',
        tags: ['client', 'ui'],
        tile: { x: 1, y: 4 }
      },
      {
        id: 'ai-gateway',
        name: 'AI API Gateway',
        icon: 'core:gateway',
        description: 'Prompt guardrails & rate limits',
        tags: ['network', 'security'],
        tile: { x: 4, y: 2 }
      },
      {
        id: 'auth-guard',
        name: 'Auth & Secrets',
        icon: 'core:shield',
        description: 'RBAC, tenant isolation & keys',
        tags: ['security'],
        tile: { x: 4, y: 6 }
      },
      {
        id: 'orchestrator',
        name: 'Agent Orchestrator',
        icon: 'core:server',
        description: 'RAG planner & tool loop',
        tags: ['ai', 'compute'],
        tile: { x: 8, y: 4 }
      },
      {
        id: 'embed-worker',
        name: 'Embedding Worker',
        icon: 'core:worker',
        description: 'Document chunking & indexing',
        tags: ['ai', 'worker'],
        tile: { x: 11, y: 2 }
      },
      {
        id: 'tool-runner',
        name: 'Tool Sandbox',
        icon: 'core:function',
        description: 'Isolated function execution',
        tags: ['ai', 'serverless'],
        tile: { x: 11, y: 6 }
      },
      {
        id: 'doc-store',
        name: 'Document Store',
        icon: 'core:storage',
        description: 'Source PDFs & knowledge base',
        tags: ['storage'],
        tile: { x: 16, y: 1 }
      },
      {
        id: 'vector-db',
        name: 'Vector & SQL DB',
        icon: 'core:database',
        description: 'pgvector hybrid retrieval',
        tags: ['data', 'vector'],
        tile: { x: 16, y: 4 }
      },
      {
        id: 'semantic-cache',
        name: 'Semantic Cache',
        icon: 'core:cache',
        description: 'Prompt & embedding cache',
        tags: ['data', 'cache'],
        tile: { x: 16, y: 7 }
      },
      {
        id: 'llm-telemetry',
        name: 'LLM Telemetry',
        icon: 'core:monitoring',
        description: 'Token cost, evals & traces',
        tags: ['observability'],
        tile: { x: 16, y: 9 }
      }
    ],
    connectors: [
      {
        id: 'conn-chat-gw',
        sourceItemId: 'chat-ui',
        targetItemId: 'ai-gateway',
        description: 'SSE / WebSocket',
        animated: true
      },
      {
        id: 'conn-gw-auth',
        sourceItemId: 'ai-gateway',
        targetItemId: 'auth-guard',
        description: 'Verify Policy',
        style: 'DASHED'
      },
      {
        id: 'conn-gw-orch',
        sourceItemId: 'ai-gateway',
        targetItemId: 'orchestrator',
        description: 'Validated Prompt'
      },
      {
        id: 'conn-orch-cache',
        sourceItemId: 'orchestrator',
        targetItemId: 'semantic-cache',
        description: 'Cache Lookup',
        direction: 'BIDIRECTIONAL'
      },
      {
        id: 'conn-orch-vector',
        sourceItemId: 'orchestrator',
        targetItemId: 'vector-db',
        description: 'Hybrid Search'
      },
      {
        id: 'conn-orch-tools',
        sourceItemId: 'orchestrator',
        targetItemId: 'tool-runner',
        description: 'Invoke Tool'
      },
      {
        id: 'conn-docs-embed',
        sourceItemId: 'doc-store',
        targetItemId: 'embed-worker',
        description: 'Index Docs',
        style: 'DASHED'
      },
      {
        id: 'conn-embed-vector',
        sourceItemId: 'embed-worker',
        targetItemId: 'vector-db',
        description: 'Upsert Vectors'
      },
      {
        id: 'conn-orch-telemetry',
        sourceItemId: 'orchestrator',
        targetItemId: 'llm-telemetry',
        description: 'Evals & Traces',
        style: 'DOTTED',
        color: 'indigo'
      },
      {
        id: 'conn-gw-telemetry',
        sourceItemId: 'ai-gateway',
        targetItemId: 'llm-telemetry',
        description: 'Tokens & Latency',
        style: 'DOTTED',
        color: 'indigo'
      }
    ]
  },
  {
    id: 'homelab-network',
    name: 'Homelab Network & VLANs',
    category: 'Infrastructure',
    description:
      'Segmented homelab network showcasing VLAN zones with varied badge edges, static IP addressing, Tailscale & WireGuard mesh overlays, and categorized link layers.',
    overlays: [
      { id: 'tailscale', name: 'Tailscale', color: '#8b5cf6', cidr: '100.64.0.0/10' },
      { id: 'wireguard', name: 'WireGuard', color: '#10b981', cidr: '10.99.0.0/24' }
    ],
    zones: [
      {
        id: 'zone-core-mgmt',
        label: 'Core & Mgmt',
        color: 'slate',
        from: { x: 0, y: 1 },
        to: { x: 6, y: 7 },
        network: {
          vlanId: 10,
          cidr: '10.10.10.0/24',
          gateway: '10.10.10.1',
          note: 'Router, switching & IPMI management plane',
          badgeEdge: 'bottom-right'
        }
      },
      {
        id: 'zone-servers',
        label: 'Servers & Lab',
        color: 'blue',
        from: { x: 8, y: 0 },
        to: { x: 14, y: 7 },
        network: {
          vlanId: 20,
          cidr: '10.10.20.0/24',
          gateway: '10.10.20.1',
          note: 'Hypervisors, NAS & self-hosted services',
          badgeEdge: 'bottom-left'
        }
      },
      {
        id: 'zone-iot-dmz',
        label: 'IoT & DMZ',
        color: 'amber',
        from: { x: 4, y: 9 },
        to: { x: 12, y: 13 },
        network: {
          vlanId: 30,
          cidr: '10.10.30.0/24',
          gateway: '10.10.30.1',
          note: 'Isolated wireless, cameras & home automation',
          badgeEdge: 'top-right'
        }
      }
    ],
    nodes: [
      {
        id: 'router',
        name: 'OPNsense Firewall',
        icon: 'core:firewall',
        description: 'Inter-VLAN routing, firewall & WireGuard',
        tags: ['network', 'security'],
        ip: '10.10.10.1',
        subtitle: 'OPNsense',
        overlays: ['tailscale', 'wireguard'],
        tile: { x: 1, y: 2 }
      },
      {
        id: 'core-switch',
        name: 'Core Switch',
        icon: 'core:network',
        description: 'Managed L3 PoE+ & SFP+ aggregation switch',
        tags: ['network', 'switching'],
        ip: '10.10.10.2',
        subtitle: 'Core Switch',
        tile: { x: 4, y: 2 }
      },
      {
        id: 'ups',
        name: 'Rack UPS',
        icon: 'core:cube',
        description: 'Battery backup with NUT shutdown server',
        tags: ['power', 'infra'],
        ip: '10.10.10.5',
        subtitle: 'UPS 1500VA',
        tile: { x: 1, y: 5 }
      },
      {
        id: 'ipmi-mgmt',
        name: 'Mgmt Console',
        icon: 'core:monitoring',
        description: 'Out-of-band BMC, IPMI & PiKVM host',
        tags: ['mgmt', 'observability'],
        ip: '10.10.10.10',
        subtitle: 'IPMI / PiKVM',
        overlays: ['tailscale'],
        tile: { x: 4, y: 5 }
      },
      {
        id: 'proxmox',
        name: 'Proxmox Host',
        icon: 'core:server',
        description: 'KVM hypervisor running lab VMs & LXC',
        tags: ['compute', 'virtualization'],
        ip: '10.10.20.10',
        subtitle: 'Proxmox VE',
        overlays: ['tailscale', 'wireguard'],
        tile: { x: 9, y: 2 }
      },
      {
        id: 'truenas',
        name: 'TrueNAS Storage',
        icon: 'core:storage',
        description: 'ZFS RAIDZ2 array serving NFS & SMB',
        tags: ['storage', 'nas'],
        ip: '10.10.20.20',
        subtitle: 'TrueNAS',
        overlays: ['tailscale'],
        tile: { x: 13, y: 2 }
      },
      {
        id: 'app-host',
        name: 'App Host',
        icon: 'core:container',
        description: 'Self-hosted Docker services & reverse proxy',
        tags: ['compute', 'docker'],
        ip: '10.10.20.30',
        subtitle: 'Docker / Caddy',
        overlays: ['tailscale'],
        tile: { x: 9, y: 5 }
      },
      {
        id: 'postgres-lab',
        name: 'Lab Database',
        icon: 'core:database',
        description: 'Shared PostgreSQL instance for lab apps',
        tags: ['data', 'sql'],
        ip: '10.10.20.40',
        subtitle: 'PostgreSQL 16',
        tile: { x: 13, y: 5 }
      },
      {
        id: 'wifi-ap',
        name: 'Wi-Fi 6E AP',
        icon: 'core:gateway',
        description: 'Ceiling AP broadcasting isolated IoT SSID',
        tags: ['wireless', 'network'],
        ip: '10.10.30.2',
        subtitle: 'UniFi U6-Ent',
        tile: { x: 5, y: 11 }
      },
      {
        id: 'home-assistant',
        name: 'Home Assistant',
        icon: 'core:worker',
        description: 'Local smart-home automation & Zigbee bridge',
        tags: ['iot', 'automation'],
        ip: '10.10.30.10',
        subtitle: 'Home Assistant',
        overlays: ['tailscale'],
        tile: { x: 8, y: 11 }
      },
      {
        id: 'dmz-proxy',
        name: 'DMZ Edge Proxy',
        icon: 'core:load-balancer',
        description: 'Ingress tunnel endpoint for external access',
        tags: ['dmz', 'security'],
        ip: '10.10.30.20',
        subtitle: 'WireGuard Edge',
        overlays: ['wireguard'],
        tile: { x: 11, y: 11 }
      }
    ],
    connectors: [
      {
        id: 'conn-router-switch',
        sourceItemId: 'router',
        targetItemId: 'core-switch',
        description: 'Trunk',
        category: 'network',
        speed: '10G SFP+',
        color: 'blue'
      },
      {
        id: 'conn-switch-proxmox',
        sourceItemId: 'core-switch',
        targetItemId: 'proxmox',
        description: 'LACP Bond',
        category: 'network',
        speed: '2×2.5G',
        color: 'blue',
        animated: true
      },
      {
        id: 'conn-switch-truenas',
        sourceItemId: 'core-switch',
        targetItemId: 'truenas',
        description: 'Uplink',
        category: 'network',
        speed: '10G SFP+',
        color: 'blue'
      },
      {
        id: 'conn-proxmox-truenas',
        sourceItemId: 'proxmox',
        targetItemId: 'truenas',
        description: 'VM Pool',
        category: 'storage',
        speed: '10G NFS',
        direction: 'BIDIRECTIONAL',
        color: 'emerald'
      },
      {
        id: 'conn-proxmox-app',
        sourceItemId: 'proxmox',
        targetItemId: 'app-host',
        description: 'vmbr0',
        category: 'network',
        speed: '10G VirtIO',
        color: 'blue'
      },
      {
        id: 'conn-app-db',
        sourceItemId: 'app-host',
        targetItemId: 'postgres-lab',
        description: 'SQL Pool',
        category: 'storage',
        speed: '2.5G',
        color: 'emerald'
      },
      {
        id: 'conn-router-dmz',
        sourceItemId: 'router',
        targetItemId: 'dmz-proxy',
        description: 'S2S VPN',
        category: 'tunnel',
        speed: 'WireGuard',
        style: 'DASHED',
        color: 'indigo',
        animated: true
      },
      {
        id: 'conn-ipmi-proxmox',
        sourceItemId: 'ipmi-mgmt',
        targetItemId: 'proxmox',
        description: 'Out-of-Band',
        category: 'mgmt',
        speed: 'IPMI',
        style: 'DASHED',
        color: 'slate'
      },
      {
        id: 'conn-ipmi-truenas',
        sourceItemId: 'ipmi-mgmt',
        targetItemId: 'truenas',
        description: 'BMC',
        category: 'mgmt',
        speed: 'IPMI',
        style: 'DASHED',
        color: 'slate'
      },
      {
        id: 'conn-ups-switch',
        sourceItemId: 'ups',
        targetItemId: 'core-switch',
        description: 'Battery',
        category: 'power',
        speed: 'UPS',
        style: 'DOTTED',
        color: 'amber'
      },
      {
        id: 'conn-ups-proxmox',
        sourceItemId: 'ups',
        targetItemId: 'proxmox',
        description: 'NUT Power',
        category: 'power',
        speed: 'UPS',
        style: 'DOTTED',
        color: 'amber'
      },
      {
        id: 'conn-switch-wifi',
        sourceItemId: 'core-switch',
        targetItemId: 'wifi-ap',
        description: 'PoE+ Trunk',
        category: 'network',
        speed: '2.5G',
        color: 'blue'
      },
      {
        id: 'conn-wifi-ha',
        sourceItemId: 'wifi-ap',
        targetItemId: 'home-assistant',
        description: 'IoT SSID',
        category: 'wireless',
        speed: 'Wi-Fi 6E',
        style: 'DOTTED',
        color: 'blue'
      }
    ]
  }
];

const BLUEPRINT_MAP = new Map<string, TemplateBlueprint>(
  TEMPLATE_BLUEPRINTS.map((blueprint) => [blueprint.id, blueprint])
);

/** Catalog of built-in starter architecture templates. */
export const STARTER_TEMPLATES: readonly StarterTemplateMeta[] = TEMPLATE_BLUEPRINTS.map(
  (blueprint) => ({
    id: blueprint.id,
    name: blueprint.name,
    category: blueprint.category,
    description: blueprint.description,
    nodeCount: blueprint.nodes.length,
    zoneCount: blueprint.zones.length,
    connectorCount: blueprint.connectors.length
  })
);

/**
 * Instantiates a complete, schema-valid v2 `DiagramDocument` from a built-in starter template.
 *
 * @param templateId - Identifier of a template in `STARTER_TEMPLATES`.
 * @param customTitle - Optional custom diagram title (defaults to the template's `name`).
 * @returns Fully populated, collision-free `DiagramDocument`.
 * @throws {Error} When `templateId` does not match any built-in template or `customTitle` is blank.
 */
export const createDiagramFromTemplate = (
  templateId: string,
  customTitle?: string
): DiagramDocument => {
  const blueprint = BLUEPRINT_MAP.get(templateId);
  if (!blueprint) {
    const available = TEMPLATE_BLUEPRINTS.map((t) => t.id).join(', ');
    throw new Error(`Unknown starter template "${templateId}". Available templates: ${available}.`);
  }

  const resolvedTitle = customTitle !== undefined ? customTitle.trim() : blueprint.name;
  if (resolvedTitle.length === 0) {
    throw new Error('Diagram title must not be empty.');
  }

  const base = createEmptyDiagram(resolvedTitle);
  const commands: DiagramCommand[] = [
    {
      type: 'setTitle',
      title: resolvedTitle,
      description: blueprint.description
    },
    ...(blueprint.overlays ?? []).map(
      (overlay): DiagramCommand => ({
        type: 'upsertOverlay',
        overlay: structuredClone(overlay)
      })
    ),
    ...blueprint.zones.map(
      (zone): DiagramCommand => ({
        type: 'upsertZone',
        id: zone.id,
        label: zone.label,
        color: zone.color,
        from: zone.from,
        to: zone.to,
        ...(zone.network !== undefined ? { network: structuredClone(zone.network) } : {})
      })
    ),
    ...blueprint.nodes.map(
      (node): DiagramCommand => ({
        type: 'upsertNode',
        id: node.id,
        name: node.name,
        icon: node.icon,
        description: node.description,
        ...(node.tags ? { tags: node.tags } : {}),
        ...(node.ip !== undefined ? { ip: node.ip } : {}),
        ...(node.subtitle !== undefined ? { subtitle: node.subtitle } : {}),
        ...(node.overlays !== undefined ? { overlays: [...node.overlays] } : {}),
        tile: node.tile
      })
    ),
    ...blueprint.connectors.map(
      (conn): DiagramCommand => ({
        type: 'connectNodes',
        id: conn.id,
        sourceItemId: conn.sourceItemId,
        targetItemId: conn.targetItemId,
        ...(conn.description !== undefined ? { description: conn.description } : {}),
        ...(conn.style !== undefined ? { style: conn.style } : {}),
        ...(conn.direction !== undefined ? { direction: conn.direction } : {}),
        ...(conn.color !== undefined ? { color: conn.color } : {}),
        ...(conn.animated !== undefined ? { animated: conn.animated } : {}),
        ...(conn.category !== undefined ? { category: conn.category } : {}),
        ...(conn.speed !== undefined ? { speed: conn.speed } : {}),
        ...(conn.waypoints !== undefined ? { waypoints: conn.waypoints } : {})
      })
    )
  ];

  const { document } = applyCommands(base, commands);
  return diagramDocumentSchema.parse(document);
};

const resolveUniqueId = (baseId: string, viewId: string, usedIds: Set<string>): string => {
  if (!usedIds.has(baseId)) {
    usedIds.add(baseId);
    return baseId;
  }

  const prefixed = `${viewId}__${baseId}`;
  if (!usedIds.has(prefixed)) {
    usedIds.add(prefixed);
    return prefixed;
  }

  let suffix = 2;
  while (usedIds.has(`${prefixed}_${suffix}`)) {
    suffix += 1;
  }
  const uniqueId = `${prefixed}_${suffix}`;
  usedIds.add(uniqueId);
  return uniqueId;
};

/**
 * Populates an existing view in a `DiagramDocument` from a built-in starter template,
 * remapping any colliding element IDs so other views remain isolated and untouched.
 *
 * Items only referenced by the previous contents of `viewId` are pruned, while items
 * referenced by other views are preserved alongside the template's newly created items.
 *
 * @param document - Source diagram document (never mutated).
 * @param viewId - Target view identifier inside `document.views`.
 * @param templateId - Identifier of a starter template in `STARTER_TEMPLATES`.
 * @returns Schema-validated `DiagramDocument` with the target view populated.
 * @throws {Error} When `viewId` does not exist in `document.views` or `templateId` is unknown.
 */
export const applyTemplateToView = (
  document: DiagramDocument,
  viewId: string,
  templateId: string
): DiagramDocument => {
  const targetView = document.views.find((view) => view.id === viewId);
  if (!targetView) {
    throw new Error(`View "${viewId}" not found in diagram.`);
  }

  const templateDoc = createDiagramFromTemplate(templateId);
  const templateView = templateDoc.views[0];
  if (!templateView) {
    throw new Error(`Starter template "${templateId}" has no views.`);
  }

  const otherViews = document.views.filter((view) => view.id !== viewId);
  const otherViewItemIds = new Set<string>(
    otherViews.flatMap((view) => [
      ...view.items.map((node) => node.id),
      ...view.connectors.flatMap((conn) =>
        conn.anchors.flatMap((anchor) => (anchor.ref.item ? [anchor.ref.item] : []))
      )
    ])
  );

  const retainedItems = document.items.filter((item) => otherViewItemIds.has(item.id));
  const usedItemIds = new Set<string>([
    ...otherViewItemIds,
    ...retainedItems.map((item) => item.id)
  ]);
  const usedZoneIds = new Set<string>(
    otherViews.flatMap((view) => view.zones.map((zone) => zone.id))
  );
  const usedConnectorIds = new Set<string>(
    otherViews.flatMap((view) => view.connectors.map((conn) => conn.id))
  );
  const usedAnchorIds = new Set<string>(
    otherViews.flatMap((view) =>
      view.connectors.flatMap((conn) => conn.anchors.map((anchor) => anchor.id))
    )
  );
  const usedTextBoxIds = new Set<string>(
    otherViews.flatMap((view) => view.textBoxes.map((tb) => tb.id))
  );

  const itemIdMap = new Map<string, string>();
  const remappedItems: NodeItem[] = templateDoc.items.map((item) => {
    const nextId = resolveUniqueId(item.id, viewId, usedItemIds);
    itemIdMap.set(item.id, nextId);
    return {
      ...structuredClone(item),
      id: nextId
    };
  });

  const remappedViewItems: ViewNode[] = templateView.items.map((node) => {
    const nextId = itemIdMap.get(node.id) ?? resolveUniqueId(node.id, viewId, usedItemIds);
    itemIdMap.set(node.id, nextId);
    return {
      id: nextId,
      tile: { x: node.tile.x, y: node.tile.y },
      ...(node.labelHeight !== undefined ? { labelHeight: node.labelHeight } : {})
    };
  });

  const remappedZones: Zone[] = templateView.zones.map((zone) => ({
    ...structuredClone(zone),
    id: resolveUniqueId(zone.id, viewId, usedZoneIds)
  }));

  const anchorIdMap = new Map<string, string>();
  for (const conn of templateView.connectors) {
    for (const anchor of conn.anchors) {
      anchorIdMap.set(anchor.id, resolveUniqueId(anchor.id, viewId, usedAnchorIds));
    }
  }

  const remappedConnectors: Connector[] = templateView.connectors.map((conn) => ({
    ...structuredClone(conn),
    id: resolveUniqueId(conn.id, viewId, usedConnectorIds),
    anchors: conn.anchors.map((anchor) => {
      const mappedAnchorId = anchorIdMap.get(anchor.id) ?? anchor.id;
      const mappedRefItem =
        anchor.ref.item !== undefined
          ? (itemIdMap.get(anchor.ref.item) ?? anchor.ref.item)
          : undefined;
      const mappedRefAnchor =
        anchor.ref.anchor !== undefined
          ? (anchorIdMap.get(anchor.ref.anchor) ?? anchor.ref.anchor)
          : undefined;
      return {
        id: mappedAnchorId,
        ref: {
          ...(mappedRefItem !== undefined ? { item: mappedRefItem } : {}),
          ...(anchor.ref.tile !== undefined
            ? { tile: { x: anchor.ref.tile.x, y: anchor.ref.tile.y } }
            : {}),
          ...(mappedRefAnchor !== undefined ? { anchor: mappedRefAnchor } : {})
        }
      };
    })
  }));

  const remappedTextBoxes: TextBox[] = templateView.textBoxes.map((tb) => ({
    ...structuredClone(tb),
    id: resolveUniqueId(tb.id, viewId, usedTextBoxIds)
  }));

  const nextViews: DiagramView[] = document.views.map((view) => {
    if (view.id !== viewId) {
      return structuredClone(view);
    }
    return {
      id: view.id,
      name: view.name,
      ...(view.description !== undefined ? { description: view.description } : {}),
      items: remappedViewItems,
      zones: remappedZones,
      connectors: remappedConnectors,
      textBoxes: remappedTextBoxes
    };
  });

  const existingOverlayIds = new Set<string>(document.overlays.map((o) => o.id));
  const mergedOverlays: OverlayNetwork[] = [
    ...structuredClone(document.overlays),
    ...templateDoc.overlays
      .filter((overlay) => !existingOverlayIds.has(overlay.id))
      .map((overlay) => structuredClone(overlay))
  ];

  const nextDoc: DiagramDocument = {
    ...structuredClone(document),
    overlays: mergedOverlays,
    items: [...structuredClone(retainedItems), ...remappedItems],
    views: nextViews
  };

  return diagramDocumentSchema.parse(nextDoc);
};
