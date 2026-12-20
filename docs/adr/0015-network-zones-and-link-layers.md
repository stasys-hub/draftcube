# ADR-0015 Network Zones, Node IP Metadata, Link Categories, and Overlay Dots

- **Status:** Accepted
- **Date:** 2026-12-20
- **Decision Makers:** Maintainer

## Context

Draftcube models architectural boundaries as `Zone` rectangles with a plain `label` and `color`, nodes as `NodeItem` entries with `name`/`icon`/`description`/`tags`, and links as `Connector` paths with visual styling (`SOLID`/`DASHED`/`DOTTED`, `color`, `width`, `animated`).

For homelab, self-hosted, and enterprise network diagrams, users frequently need to document:
1. **Subnets and VLANs** — turning a zone into a network segment displaying its VLAN ID, CIDR range, and optional gateway/policy note.
2. **Node IP addresses and sub-labels** — displaying a compact monospace IP or role beneath a node, and catching accidental IP-to-subnet mismatches.
3. **Multi-layer links and mesh overlays** — distinguishing physical LAN, VPN/WireGuard tunnels, wireless, storage, management, and UPS power links with non-destructive layer visibility toggles, plus showing overlay networks (Tailscale, WireGuard, NetBird) as compact colored dots on nodes instead of full-mesh connector clutter.

All of these capabilities must remain **100% opt-in and backwards-compatible** so general-purpose cloud, microservices, and C4 diagrams stay clean and zero-friction.

## Options Considered

1. **Option A (Recommended) — Optional Network Metadata on Existing v2 Primitives (`Zone`, `NodeItem`, `Connector`, `DiagramDocument`)**
   - Pros:
     - **100% backwards-compatible:** Existing v2 diagrams parse and render identically with zero migration.
     - **Zero new dependencies:** Pure IPv4/CIDR parsing, containment checks, and host-preserving subnet renumbering take ~120 lines of tested TypeScript in `@draftcube/core`.
     - **Natural isometric fit:** Network metadata renders cleanly on the lower-right isometric edge of zones, as subtle monospace sub-labels on nodes, and as colored dots for mesh overlays — avoiding cramped 2D switch-port cards.
     - **Ecosystem leverage:** Docker Compose `ipam.config.subnet` / `gateway` can auto-populate network zones, `validateDiagram` can flag CIDR mismatches, and existing MCP tools gain optional fields without breaking clients.
   - Cons:
     - Does not model per-port physical switch patch panels directly on the canvas (those remain better served by Drill-Down Views or a future inspector-only port table).
2. **Option B — Separate First-Class `Network` / `Switch` / `Port` Entity Graph**
   - Pros: Strict physical network modeling (24-port switch rows, LACP port bonding).
   - Cons: Heavy schema duplication with `Zone`/`NodeItem`/`Connector`, cramped rendering in 2.5D isometric projection, and unnecessary complexity for non-network diagrams.
3. **Option C — Free-Text Tags & Labels Only**
   - Pros: Zero schema changes.
   - Cons: No structured lower-right CIDR/VLAN rendering, no CIDR validation or renumbering, no layer visibility filtering, and no overlay dot indicators.

## Decision

Adopt **Option A**: extend the v2 schema with optional, opt-in network metadata across `@draftcube/core`, `draftcube-app`, and `@draftcube/mcp`.

### 1. Schema & Pure Domain Logic (`@draftcube/core`)

- **`zoneSchema`:** Add optional `network` object:
  ```ts
  export const zoneNetworkBadgeEdgeSchema = z.enum([
    'bottom-right',
    'bottom-left',
    'top-left',
    'top-right'
  ]);

  export const zoneNetworkSchema = z.object({
    cidr: z.string().min(1).max(64).optional(),
    vlanId: z.number().int().min(1).max(4094).optional(),
    gateway: z.string().min(1).max(64).optional(),
    note: z.string().max(120).optional(),
    badgeEdge: zoneNetworkBadgeEdgeSchema.optional()
  });
  ```
  Presence of `zone.network` marks the zone as a Network/Subnet; setting `network: null` in `upsertZone` reverts it to a standard zone. Optional `badgeEdge` selects which isometric diamond edge displays the badge (default `'bottom-right'`).
- **`nodeItemSchema`:** Add optional:
  - `ip: z.string().min(1).max(64).optional()` — IPv4/IPv6 address (or host shorthand such as `.10`).
  - `subtitle: z.string().min(1).max(80).optional()` — optional secondary monospace label (e.g., role, hostname, or port).
  - `overlays: z.array(z.string().min(1)).optional()` — IDs of document-level overlay networks this node belongs to.
- **`connectorSchema`:** Add optional:
  - `category: z.enum(['network', 'tunnel', 'wireless', 'power', 'storage', 'mgmt']).optional()` — link layer category for filtering and preset styling.
  - `speed: z.string().min(1).max(32).optional()` — optional compact speed/trunk tag (e.g., `10G`, `2×2.5G`, `Trunk +3`) shown in the connector label pill.
- **`diagramDocumentSchema`:** Add optional:
  - `overlays: z.array(overlayNetworkSchema).default([])` where `overlayNetworkSchema = z.object({ id: safeIdSchema, name: z.string().min(1).max(64), color: z.string().min(1).optional(), cidr: z.string().min(1).max(64).optional() })`.
- **Pure Network Utility (`packages/draftcube-core/src/network.ts`):**
  - IPv4 address & CIDR parsing (`parseIpv4`, `parseIpv4Cidr`, `isIpv4InCidr`), basic IPv6 syntax validation, and `renumberIpv4InCidr(ip, oldCidr, newCidr)` preserving host bits when a subnet prefix changes.
  - `isTileInsideZone(tile, zone)` helper for geometric containment checks.
- **Commands (`commands.ts`):**
  - `upsertZone`: accept optional `network?: ZoneNetwork | null` (`undefined` preserves, `null` clears).
  - `upsertNode`: accept optional `ip?: string | null`, `subtitle?: string | null`, `overlays?: string[] | null`.
  - `upsertConnector`: accept optional `category?: ConnectorCategory | null`, `speed?: string | null`.
  - Add `upsertOverlay`, `removeOverlay` (cleans stale node `overlays` references), and `renumberZoneSubnet` (updates zone CIDR and rewrites matching member node IPv4 addresses atomically).
- **Validation (`validation.ts`):**
  - `INVALID_CIDR` (error) on malformed `zone.network.cidr` or `overlay.cidr`.
  - `INVALID_IP` (warning) on malformed `node.ip` or `zone.network.gateway`.
  - `IP_OUTSIDE_ZONE_CIDR` (warning) when a node sits inside a network zone whose CIDR does not contain the node's IPv4 address (and when `zone.network.gateway` falls outside `zone.network.cidr`).
  - `UNKNOWN_OVERLAY` (warning) when a node references an overlay ID not declared in `document.overlays`.
- **Compose Importer (`importers/compose.ts` & `importers/infraGraph.ts`):**
  - When a Compose network declares `ipam.config[].subnet` (and optional `gateway`), populate `zone.network` automatically.
- **SVG Export (`svg.ts`):**
  - Render the network zone badge (`VLAN <id> · <cidr>`) neatly along the selected isometric edge (`zone.network.badgeEdge ?? 'bottom-right'`), always oriented upright left-to-right.
  - Render node `ip` / `subtitle` as a subtle monospace sub-label below the node title and render colored overlay indicator dots on member nodes (plus a compact overlay legend when overlays are present).
  - Render connector `speed` alongside `description` in connector label pills.

### 2. Studio UX & Canvas Interactions (`draftcube-app`)

- **Zone Inspector & Canvas (`ZoneLayer.tsx`, `RightInspector`):**
  - Add a **Network / Subnet** toggle switch in `ZoneInspector`. When enabled, expose compact inputs for **VLAN ID**, **CIDR**, **Gateway**, and **Policy / Note**, plus a one-click **Renumber member IPs** prompt/action when changing CIDR on a zone with IP-bearing nodes.
  - Render the formatted network badge (`VLAN 20 · 10.10.20.0/24`) on the lower-right isometric edge of the zone, matching `svg.ts` output.
- **Node Inspector & Canvas (`NodeLayer.tsx`, `RightInspector`):**
  - Add compact **IP Address**, **Sub-label**, and **Overlays** multi-toggle controls in `NodeInspector`.
  - Display a subtle monospace sub-label below the node name (when `ip` or `subtitle` is set) and compact colored overlay dots on the node pill/badge.
  - Add a **Show network badges** toggle in `SettingsPanel` (default on) so users can hide IP/subnet metadata for high-level executive views without deleting data.
- **Connector Inspector & Layer Visibility (`ConnectorLayer.tsx`, `LayersPanel.tsx`):**
  - Add **Link Category** (`Network`, `Tunnel`, `Wireless`, `Power`, `Storage`, `Mgmt`) and **Speed / Tag** inputs in `ConnectorInspector`. Picking a category applies a sensible default style/color preset only when the user hasn't customized it (or via an explicit preset apply).
  - Add a collapsible **Link Layers & Overlays** visibility filter section in `LayersPanel` (plus a compact indicator when any layer is hidden) to toggle individual connector categories and overlay dots on/off without mutating the document.
  - Add an **Overlay Networks** management sub-section in `LayersPanel` (create/edit/delete overlays with name, color, and optional CIDR).

### 3. MCP Integration (`@draftcube/mcp`)

- Extend `upsert_zone` with optional `network` (`{ cidr?, vlanId?, gateway?, note? } | null`).
- Extend `upsert_node` with optional `ip`, `subtitle`, and `overlays` (`null` to clear).
- Extend `upsert_connector` with optional `category` and `speed` (`null` to clear).
- Add `manage_overlay` tool (`upsert` / `remove`) so AI agents can create overlay networks (e.g., Tailscale mesh) and attach nodes directly.
- Regenerate `schemas/diagram.v2.schema.json`.

## Consequences

- **Positive:**
  - Makes Draftcube genuinely network- and homelab-aware while preserving its clean 2.5D isometric aesthetic and general-purpose usability.
  - Eliminates mesh connector spaghetti via overlay dots and declutters multi-concern diagrams via link layer visibility toggles.
  - Zero new runtime dependencies and 100% backwards-compatible with existing v2 documents.
- **Tradeoffs & Risks:**
  - IPv4 containment and renumbering are deterministic; IPv6 validation is syntax-checked only in this phase (shortcut: full IPv6 bitmask renumbering deferred until requested).
  - Layer visibility filters are UI view state (not persisted in the diagram document) so toggling layers never pollutes undo history or shared documents.

## Verification

- **Unit tests (`@draftcube/core`):**
  - Schema parsing for `zone.network`, `node.ip`/`subtitle`/`overlays`, `connector.category`/`speed`, and `document.overlays`.
  - `network.ts`: IPv4 CIDR parsing, boundary containment checks, malformed input rejection, and host-preserving renumbering.
  - `commands.ts`: set/preserve/clear semantics, `renumberZoneSubnet`, and `removeOverlay` reference cleanup.
  - `validation.ts`: `INVALID_CIDR`, `INVALID_IP`, `IP_OUTSIDE_ZONE_CIDR`, `UNKNOWN_OVERLAY`.
  - `compose.ts`: `ipam.config.subnet` + `gateway` imported onto network zones.
  - `svg.ts`: lower-right network zone badge, node IP sub-label, overlay dots + legend, and connector speed tag.
- **Integration tests (`draftcube-app` & `@draftcube/mcp`):**
  - Zone Inspector network toggle + CIDR/VLAN editing, Node IP/overlay editing, Connector category + layer visibility filtering, and MCP tool round-trips.
- **Quality gates:** `npm run check`, `npm test`, `npm run build`, `npm run check:licenses`, and `npm run generate:schema`.
