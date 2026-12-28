---
name: draftcube-architect
description: Design, edit, validate, and export clean 2.5D isometric architecture diagrams using Draftcube MCP tools, v2 JSON schema, semantic layout, and multi-view patterns.
---

# Draftcube Architect

Design, edit, validate, and export crisp 2.5D isometric architecture diagrams using Draftcube's native MCP tools and v2 document model.

## Authoring Workflow

Follow this sequence whenever creating or modifying a diagram:

1. **Discover icons, colors, or starter templates first**
   - Call `search_icons` (or read `icons://catalog`) before choosing icon IDs or color IDs. `icons://catalog` returns the built-in `core:*` icons, the default color palette (`blue`, `indigo`, `emerald`, `amber`, `rose`, `slate`, or any `#hex` color), and installed icon packs.
   - If the request fits a common pattern (`microservices`, `kubernetes-cluster`, `event-driven-pipeline`, `ai-rag-stack`), inspect `list_templates` (or `templates://catalog`) and bootstrap with `apply_template`.
   - If the user has existing Compose (`compose.yml`), Podman Quadlet (`.container`/`.pod`/`.network`/`.volume`), `podman generate kube`, or Kubernetes / `helm template` YAML manifests, call `import_infrastructure` first to generate a deterministic, collision-free baseline diagram with secret values redacted, then refine labels/styling if needed.
   - For an existing diagram, inspect `get_diagram` (or `diagram://{id}`) first; large base64 custom assets are automatically stripped to `<custom-asset>` to preserve context budget.

2. **Plan enclosing zones with 1-tile padding**
   - Group components into architectural tiers (`Edge & Ingress`, `Services Mesh`, `Data & Messaging`, `Observability`) using `upsert_zone`.
   - Give every zone at least **1 tile of padding** around its interior nodes (for example, if nodes sit at `x: 1..3, y: 1..5`, size the zone `from: { x: 0, y: 0 }, to: { x: 4, y: 6 }`) and leave a 1–2 tile gap between adjacent zones.

3. **Author elements atomically**
   - Prefer `batch_commands` when creating or updating multiple zones, nodes, connectors, views, and text boxes together. All commands execute atomically in a single revision and broadcast live to open browser editor sessions over WebSocket. `batch_commands` supports the full authoring surface, including semantic `zoneId` and `relativeTo` placement on `upsertNode` (even referencing zones or nodes created earlier in the same batch), `linkedViewId`, `parentViewId`, and `animated`.
   - For incremental edits, use `upsert_zone` (optional `network: { cidr?, vlanId?, gateway?, note?, badgeEdge? } | null`), `upsert_node` (with explicit `tile`, semantic `zoneId`, or `relativeTo: { nodeId, direction, gap }`, plus optional `ip`, `subtitle`, `overlays`, and `iconScale`), `connect_nodes` (supports optional `waypoints`, `labelPosition`, `animated: true`, `category`, and `speed`), `manage_overlay` (`upsert`/`remove` mesh overlays), and `upsert_textbox`.

4. **Refine layout when needed**
   - Run `auto_layout` with:
     - `layered` for left-to-right request and data pipelines
     - `zone-grouped` to pack nodes cleanly inside existing zones without tile collisions
     - `grid` for symmetric catalogs or flat inventories

5. **Always validate before finishing**
   - Run `validate_diagram` after edits and fix all issues until `errorCount === 0`.
   - Review warnings too (`NODE_TILE_COLLISION`, `TEXTBOX_OVERLAP`, `LABEL_CROSSES_ZONE`, `UNKNOWN_ICON`, `UNKNOWN_COLOR`, `CONNECTOR_SELF_LOOP`, `INVALID_IP`, `IP_OUTSIDE_ZONE_CIDR`, `UNKNOWN_OVERLAY`) and resolve them so the diagram is completely clean.

6. **Render a visual preview**
   - Call `export_png` (returns an MCP `image/png` content block when optional `sharp` is installed) or `export_svg` (or read `diagram://{id}/svg`) to verify visual balance, label legibility, and connector routing.

## Visual Polish Heuristics

- **Elevate dense labels with `labelHeight`:** When nodes are packed closely or stacked along the isometric diagonal, set `labelHeight` (typically `60`–`180`, allowed range `0`–`400`) on selected nodes via `upsertNode` / `upsert_node` to lift their label pill cleanly above the icon with a dotted callout stem.
- **Keep labels concise:** Zone labels sit along the top isometric edge; keep them to 1–3 short words (e.g., `Edge & Ingress`, `Control Plane`). Keep node names concise and put protocols/details in `description`.
- **Encode flow semantics on connectors:**
  - `style: "SOLID"` — synchronous request/response and primary data reads/writes
  - `style: "DASHED"` — asynchronous events, message queues, and control-plane watches
  - `style: "DOTTED"` — telemetry, metrics, logs, and observability streams
  - Set `direction` (`FORWARD`, `BACKWARD`, `BIDIRECTIONAL`, `NONE`) and concise `description` badges (`HTTPS`, `gRPC`, `OrderCreated`).
  - For network/homelab diagrams, set `category` (`network`, `tunnel`, `wireless`, `power`, `storage`, `mgmt`) and optional `speed` (`10G`, `2×2.5G`, `Trunk +3`) on connectors, `network` (`vlanId`, `cidr`, `gateway`, `note`, `badgeEdge`) on subnet zones, and `ip` / `subtitle` / `overlays` on nodes. Model mesh overlays (Tailscale, WireGuard, NetBird) with `manage_overlay` instead of full-mesh connector lines.
- **Use hierarchical multi-view drill-down for complex architectures:** Rather than crowding 25+ components into a single canvas, use `manage_view` with `parentViewId` plus `linkedViewId` on overview nodes or zones (`ADR-0013`) to build C4-style zoom-in/zoom-out layers (e.g., `System Overview` → click `Services Mesh` or `Orders Service` → detailed internals view).

## Icon Rules

- Prefer the built-in MIT `core:*` catalog or installed open-license packs (`cloud-native-isometric`, `simple-icons-infra`, `open-tech-logos`):
  - Compute: `core:server`, `core:container`, `core:function`, `core:worker`, `core:cube`
  - Data: `core:database`, `core:cache`, `core:queue`, `core:storage`
  - Network: `core:gateway`, `core:load-balancer`, `core:network`
  - Security: `core:firewall`, `core:shield`
  - Client: `core:user`, `core:browser`, `core:mobile`
  - Observability: `core:monitoring`
- Never inline bloated multi-hundred-KB base64 icon payloads when a clean catalog icon ID exists. Only register a custom asset via `upsert_custom_icon` when a specific logo or diagram-unique symbol is required.

## Example: Atomic `batch_commands` Call

```json
{
  "diagramId": "payments-platform",
  "commands": [
    {
      "type": "setTitle",
      "title": "Payments Platform",
      "description": "Edge ingress, checkout API, async settlement, and ledger store"
    },
    {
      "type": "upsertZone",
      "id": "zone-edge",
      "label": "Edge & Ingress",
      "color": "slate",
      "from": { "x": 0, "y": 0 },
      "to": { "x": 4, "y": 4 }
    },
    {
      "type": "upsertZone",
      "id": "zone-core",
      "label": "Core Services",
      "color": "blue",
      "from": { "x": 6, "y": 0 },
      "to": { "x": 11, "y": 6 }
    },
    {
      "type": "upsertZone",
      "id": "zone-data",
      "label": "Data & Events",
      "color": "emerald",
      "from": { "x": 13, "y": 0 },
      "to": { "x": 17, "y": 6 }
    },
    {
      "type": "upsertNode",
      "id": "web-app",
      "name": "Web App",
      "icon": "core:browser",
      "description": "Checkout SPA",
      "tile": { "x": 1, "y": 2 }
    },
    {
      "type": "upsertNode",
      "id": "edge-waf",
      "name": "Edge WAF",
      "icon": "core:firewall",
      "description": "Rate limits & TLS",
      "tile": { "x": 3, "y": 2 },
      "labelHeight": 90
    },
    {
      "type": "upsertNode",
      "id": "api-gw",
      "name": "API Gateway",
      "icon": "core:gateway",
      "description": "JWT auth & routing",
      "tile": { "x": 7, "y": 3 }
    },
    {
      "type": "upsertNode",
      "id": "checkout-svc",
      "name": "Checkout API",
      "icon": "core:container",
      "description": "Idempotent orders",
      "tile": { "x": 10, "y": 2 }
    },
    {
      "type": "upsertNode",
      "id": "settlement-wrk",
      "name": "Settlement Worker",
      "icon": "core:worker",
      "description": "Async payout jobs",
      "tile": { "x": 10, "y": 5 }
    },
    {
      "type": "upsertNode",
      "id": "ledger-db",
      "name": "Ledger DB",
      "icon": "core:database",
      "description": "PostgreSQL ACID store",
      "tile": { "x": 15, "y": 2 }
    },
    {
      "type": "upsertNode",
      "id": "event-bus",
      "name": "Payment Events",
      "icon": "core:queue",
      "description": "Kafka topic stream",
      "tile": { "x": 15, "y": 5 }
    },
    {
      "type": "connectNodes",
      "id": "conn-web-waf",
      "sourceItemId": "web-app",
      "targetItemId": "edge-waf",
      "style": "SOLID",
      "direction": "FORWARD",
      "description": "HTTPS"
    },
    {
      "type": "connectNodes",
      "id": "conn-waf-gw",
      "sourceItemId": "edge-waf",
      "targetItemId": "api-gw",
      "style": "SOLID",
      "direction": "FORWARD",
      "description": "Filtered TLS"
    },
    {
      "type": "connectNodes",
      "id": "conn-gw-checkout",
      "sourceItemId": "api-gw",
      "targetItemId": "checkout-svc",
      "style": "SOLID",
      "direction": "FORWARD",
      "description": "gRPC"
    },
    {
      "type": "connectNodes",
      "id": "conn-checkout-db",
      "sourceItemId": "checkout-svc",
      "targetItemId": "ledger-db",
      "style": "SOLID",
      "direction": "FORWARD",
      "description": "SQL Tx"
    },
    {
      "type": "connectNodes",
      "id": "conn-checkout-bus",
      "sourceItemId": "checkout-svc",
      "targetItemId": "event-bus",
      "style": "DASHED",
      "direction": "FORWARD",
      "description": "PaymentAuthorized"
    },
    {
      "type": "connectNodes",
      "id": "conn-bus-settlement",
      "sourceItemId": "event-bus",
      "targetItemId": "settlement-wrk",
      "style": "DASHED",
      "direction": "FORWARD",
      "description": "Consume Batch"
    },
    {
      "type": "upsertTextBox",
      "id": "note-pci",
      "tile": { "x": 8, "y": 6 },
      "content": "Isolated PCI boundary",
      "fontSize": 14,
      "orientation": "X"
    }
  ]
}
```
