# Draftcube v2 Diagram Generation Guide

> **Recommended:** When an AI agent is connected to a running Draftcube instance or local workspace, prefer the **native MCP server** ([docs/AI_AND_MCP.md](./docs/AI_AND_MCP.md)) and the **Draftcube Architect Agent Skill** ([skills/draftcube-architect/SKILL.md](./skills/draftcube-architect/SKILL.md)) instead of hand-writing raw JSON. MCP tools handle semantic placement (`zoneId`, `relativeTo`), atomic `batch_commands`, `auto_layout`, `validate_diagram`, and live WebSocket canvas updates automatically.

Use this guide when generating standalone **Draftcube v2 JSON** files for import via **Import / Export** in the Draftcube Editor or via `POST /api/diagrams`.

> **Note on legacy v1:** Do **not** generate legacy Isoflow compact (`t` / `i` / `v`) or legacy v1 (`icons` / `rectangles` / `showArrow`) JSON for new diagrams. Draftcube Editor automatically upgrades imported legacy v1 files via `importLegacyV1Diagram`, while all native diagrams, APIs, and exports use **v2 (`schemaVersion: "2.0"`)**.

---

## Machine-Readable JSON Schema

Validate generated JSON against the canonical JSON Schema exported directly from `@draftcube/core`:

- [`schemas/diagram.v2.schema.json`](./schemas/diagram.v2.schema.json) (regenerated via `npm run generate:schema`)
- Source Zod schema: [`packages/draftcube-core/src/schema/diagram.ts`](./packages/draftcube-core/src/schema/diagram.ts)

---

## v2 Document Structure

A Draftcube v2 `DiagramDocument` separates shared component definitions (`items`) from per-view spatial layouts (`views`), enabling multi-view architectures without duplicating node metadata.

### Top-Level Fields

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `schemaVersion` | `"2.0"` | Yes (defaults to `"2.0"`) | Always set `"schemaVersion": "2.0"`. |
| `id` | `string` | No | Optional safe ID (`^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$`). |
| `title` | `string` | Yes | 1–200 characters. |
| `description` | `string` | No | Optional diagram summary. |
| `colors` | `Array<{ id, value }>` | No (defaults to `[]`) | Palette entries referenced by `id` in zones/connectors. |
| `customIcons` | `Array<CustomIcon>` | No (defaults to `[]`) | Custom SVG/image assets (`id`, `name`, `url`, `isIsometric`, `collection`). |
| `overlays` | `Array<OverlayNetwork>` | No (defaults to `[]`) | Optional mesh overlay definitions (`id`, `name`, `color?`, `cidr?`) referenced by `items[].overlays`. |
| `items` | `Array<NodeItem>` | No (defaults to `[]`) | Shared catalog of diagram components (`id`, `name`, `icon`, `description`, `tags`, optional `ip`, `subtitle`, `overlays`). |
| `views` | `Array<DiagramView>` | Yes (`minItems: 1`) | One or more canvas views (`id`, `name`, `description`, `items`, `zones`, `connectors`, `textBoxes`). |

### Default Palette IDs

Newly created diagrams include these 6 color IDs in `colors` (zones and connectors may also use raw `#rrggbb` hex values):

- `blue` (`#3b82f6`)
- `indigo` (`#6366f1`)
- `emerald` (`#10b981`)
- `amber` (`#f59e0b`)
- `rose` (`#f43f5e`)
- `slate` (`#64748b`)

### View Elements

- **View Nodes (`views[].items`)**: `{ "id": "<item-id>", "tile": { "x": 3, "y": 4 }, "labelHeight": 90 }`
  - `tile`: Integer isometric grid coordinates (`x`, `y`). Never place two nodes on the same tile in the same view.
  - `labelHeight` (optional, `0`–`400`): Lifts the node's label pill above the icon with a dotted callout line—use `60`–`180` on crowded or diagonally stacked nodes so labels never overlap neighboring icons.
- **Zones (`views[].zones`)**: `{ "id": "zone-id", "from": { "x": 0, "y": 0 }, "to": { "x": 4, "y": 6 }, "color": "blue", "label": "Services", "network": { "vlanId": 20, "cidr": "10.10.20.0/24", "gateway": "10.10.20.1", "note": "Isolated" } }`
  - Use integer bounds with at least 1 tile of padding around enclosed nodes and concise 1–3 word labels.
  - `network` (optional): Turns a zone into a network/subnet segment (`cidr`, `vlanId` `1`–`4094`, `gateway`, `note`) rendered along the lower-right isometric edge.
- **Connectors (`views[].connectors`)**:
  - `anchors`: At least 2 entries, e.g. `[{ "id": "c1_src", "ref": { "item": "node-a" } }, { "id": "c1_dst", "ref": { "item": "node-b" } }]`. Intermediate waypoints use `{ "id": "c1_wp_0", "ref": { "tile": { "x": 5, "y": 2 } } }`.
  - `style`: `"SOLID"` (sync requests/data), `"DASHED"` (async events/queues), or `"DOTTED"` (telemetry/observability).
  - `direction`: `"FORWARD"` (default), `"BACKWARD"`, `"BIDIRECTIONAL"`, or `"NONE"`.
  - `width`: `1`–`40` (default `10`).
  - `category` (optional): `"network"`, `"tunnel"`, `"wireless"`, `"power"`, `"storage"`, or `"mgmt"` for link layer filtering.
  - `speed` (optional): Compact speed/trunk tag (e.g., `"10G"`, `"2×2.5G"`) displayed in the connector label pill.
- **Text Boxes (`views[].textBoxes`)**: `{ "id": "tb-1", "tile": { "x": 2, "y": 8 }, "content": "Note text", "fontSize": 16, "orientation": "X" }` (`orientation`: `"X"` or `"Y"`).

---

## Built-In `core:*` Icons (18 MIT Icons)

Reference these built-in icons directly in `items[].icon` without adding `customIcons`:

| Category | Icon ID | Name | Typical Use |
| --- | --- | --- | --- |
| `compute` | `core:server` | Server | Backend host, API service, control plane |
| `compute` | `core:container` | Container | Docker container, Kubernetes pod, microservice |
| `compute` | `core:function` | Function | Serverless function, edge worker, lambda |
| `compute` | `core:worker` | Worker | Background job, queue consumer, AI agent worker |
| `compute` | `core:cube` | Generic Block | Abstract component, module, or placeholder |
| `data` | `core:database` | Database | Relational / vector / document database |
| `data` | `core:cache` | Cache | Redis, Memcached, semantic or hot-key cache |
| `data` | `core:queue` | Queue | Kafka, RabbitMQ, SQS, event stream / broker |
| `data` | `core:storage` | Object Storage | S3 bucket, blob store, persistent volume, data lake |
| `network` | `core:gateway` | API Gateway | API gateway, ingress controller, reverse proxy |
| `network` | `core:load-balancer` | Load Balancer | L4/L7 load balancer (ALB, NLB, Nginx, Caddy) |
| `network` | `core:network` | Network | VPC, subnet, DNS, CDN, service mesh |
| `security` | `core:firewall` | Firewall | WAF, security boundary, ACL / policy gate |
| `security` | `core:shield` | Auth / Identity | IAM, OAuth/OIDC, KMS, vault, secrets |
| `client` | `core:user` | User | End user, operator, developer persona |
| `client` | `core:browser` | Web App | Browser SPA, dashboard, web frontend |
| `client` | `core:mobile` | Mobile Client | iOS / Android app, IoT or edge device |
| `observability` | `core:monitoring` | Observability | Prometheus, Grafana, OpenTelemetry, logs & alerts |

---

## Complete Valid v2 JSON Example

```json
{
  "schemaVersion": "2.0",
  "id": "saas-web-stack",
  "title": "SaaS Web Application",
  "description": "Edge ingress, API service tier, PostgreSQL + Redis, and telemetry.",
  "colors": [
    { "id": "blue", "value": "#3b82f6" },
    { "id": "indigo", "value": "#6366f1" },
    { "id": "emerald", "value": "#10b981" },
    { "id": "amber", "value": "#f59e0b" },
    { "id": "rose", "value": "#f43f5e" },
    { "id": "slate", "value": "#64748b" }
  ],
  "customIcons": [],
  "items": [
    {
      "id": "web-client",
      "name": "Web App",
      "icon": "core:browser",
      "description": "React SPA frontend"
    },
    {
      "id": "edge-waf",
      "name": "Edge WAF",
      "icon": "core:firewall",
      "description": "TLS & rate limiting"
    },
    {
      "id": "api-gw",
      "name": "API Gateway",
      "icon": "core:gateway",
      "description": "JWT auth & routing"
    },
    {
      "id": "core-api",
      "name": "Core API",
      "icon": "core:container",
      "description": "Stateless backend pods"
    },
    {
      "id": "postgres",
      "name": "PostgreSQL",
      "icon": "core:database",
      "description": "Primary SQL store"
    },
    {
      "id": "redis",
      "name": "Redis Cache",
      "icon": "core:cache",
      "description": "Session & query cache"
    },
    {
      "id": "otel",
      "name": "Observability",
      "icon": "core:monitoring",
      "description": "Metrics & OTel traces"
    }
  ],
  "views": [
    {
      "id": "main",
      "name": "System Overview",
      "zones": [
        {
          "id": "zone-edge",
          "label": "Edge & Ingress",
          "color": "slate",
          "from": { "x": 0, "y": 0 },
          "to": { "x": 4, "y": 4 }
        },
        {
          "id": "zone-compute",
          "label": "Application Tier",
          "color": "blue",
          "from": { "x": 6, "y": 0 },
          "to": { "x": 11, "y": 4 }
        },
        {
          "id": "zone-data",
          "label": "Data & Telemetry",
          "color": "emerald",
          "from": { "x": 13, "y": 0 },
          "to": { "x": 17, "y": 7 }
        }
      ],
      "items": [
        { "id": "web-client", "tile": { "x": 1, "y": 2 } },
        { "id": "edge-waf", "tile": { "x": 3, "y": 2 }, "labelHeight": 90 },
        { "id": "api-gw", "tile": { "x": 7, "y": 2 } },
        { "id": "core-api", "tile": { "x": 10, "y": 2 } },
        { "id": "postgres", "tile": { "x": 15, "y": 1 } },
        { "id": "redis", "tile": { "x": 15, "y": 4 } },
        { "id": "otel", "tile": { "x": 15, "y": 6 } }
      ],
      "connectors": [
        {
          "id": "conn-web-waf",
          "anchors": [
            { "id": "conn-web-waf_src", "ref": { "item": "web-client" } },
            { "id": "conn-web-waf_dst", "ref": { "item": "edge-waf" } }
          ],
          "width": 10,
          "style": "SOLID",
          "direction": "FORWARD",
          "description": "HTTPS"
        },
        {
          "id": "conn-waf-gw",
          "anchors": [
            { "id": "conn-waf-gw_src", "ref": { "item": "edge-waf" } },
            { "id": "conn-waf-gw_dst", "ref": { "item": "api-gw" } }
          ],
          "width": 10,
          "style": "SOLID",
          "direction": "FORWARD",
          "description": "Filtered TLS"
        },
        {
          "id": "conn-gw-api",
          "anchors": [
            { "id": "conn-gw-api_src", "ref": { "item": "api-gw" } },
            { "id": "conn-gw-api_dst", "ref": { "item": "core-api" } }
          ],
          "width": 10,
          "style": "SOLID",
          "direction": "FORWARD",
          "description": "REST / gRPC"
        },
        {
          "id": "conn-api-pg",
          "anchors": [
            { "id": "conn-api-pg_src", "ref": { "item": "core-api" } },
            { "id": "conn-api-pg_dst", "ref": { "item": "postgres" } }
          ],
          "width": 10,
          "style": "SOLID",
          "direction": "FORWARD",
          "description": "SQL Pool"
        },
        {
          "id": "conn-api-redis",
          "anchors": [
            { "id": "conn-api-redis_src", "ref": { "item": "core-api" } },
            { "id": "conn-api-redis_dst", "ref": { "item": "redis" } }
          ],
          "width": 10,
          "style": "DASHED",
          "direction": "BIDIRECTIONAL",
          "description": "Cache R/W"
        },
        {
          "id": "conn-api-otel",
          "anchors": [
            { "id": "conn-api-otel_src", "ref": { "item": "core-api" } },
            { "id": "conn-api-otel_dst", "ref": { "item": "otel" } }
          ],
          "width": 8,
          "style": "DOTTED",
          "direction": "FORWARD",
          "color": "amber",
          "description": "OTel Traces"
        }
      ],
      "textBoxes": [
        {
          "id": "note-overview",
          "tile": { "x": 7, "y": 6 },
          "content": "All traffic terminates TLS at Edge WAF",
          "fontSize": 14,
          "orientation": "X"
        }
      ]
    }
  ]
}
```
