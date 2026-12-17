# Feature Ideas Backlog

Candidate features and their planning status. Nothing here is approved for implementation until it is scheduled below and, where needed, its ADR is accepted. Ideas marked **ADR required** change the public diagram schema or the rendering model and need an accepted ADR first (see [AGENTS.md](../AGENTS.md)).

---

## Next Up (maintainer-selected, 2026-12-13)

The maintainer selected these ideas for implementation **after the legacy cleanup** (`chore/remove-legacy-packages`) lands on `main`:

1. **I-5 Animated connectors** that show data flow, plus **I-6 step-through presentation mode**.
2. **I-7 Smoother interactions:** placement previews, snap feedback, and short animations on move and undo.

Planned delivery:

| Order | Branch | Scope | Gate |
|---|---|---|---|
| 1 | `feat/canvas-micro-interactions` *(Done)* | I-7: ghost placement preview, snap pulse, drop/connect target highlight, tweened move/undo/auto-layout transitions | None (no schema change) |
| 2 | `feat/animated-connectors-and-presentation` *(Done)* | ADR-0008 *(Accepted)* + I-5 (animated connectors across core, SVG export, inspector, MCP) + I-6 (step-through presentation mode with progressive reveal & smooth camera transitions) | ADR-0008 *(Accepted)* |

> All motion must respect `prefers-reduced-motion`.

---

## Inspired by Shaper (shaper.ui8.dev)

[Shaper](https://shaper.ui8.dev/) by UI8 is a browser tool for drawing shapes on a grid. Its main features are preset stamps, a symmetry toggle, one-key 2D→3D "clay" extrusion, stroke record/playback loops, and a minimal, tactile UI. The ideas below translate those concepts into isometric architecture diagramming.

| # | Idea | Shaper origin | Value | Effort | Gate |
|---|---|---|---|---|---|
| I-1 | Flat top-down ⇄ isometric view toggle | One-key 2D ⇄ 3D | High | M | **ADR required** (rendering) |
| I-2 | Elevated zones (zones as raised slabs) | Extrusion / clay volume | High | M | **ADR required** (schema) |
| I-3 | Pattern stamps (reusable sub-diagram fragments) | Preset stamps | High | S–M | Optional ADR if stamps become a stored format |
| I-4 | Array-duplicate and mirror selection | Symmetry toggle | Medium | S | None |
| I-5 | Animated connectors (flow direction) **— Next Up** | Record & playback loops | Medium | S | **ADR required** (optional schema field) |
| I-6 | Step-through presentation mode across views **— Next Up** | Record & playback loops | Medium | M | ADR required only if a sequence is persisted |
| I-7 | Tactile micro-interactions **— Next Up** | Overall UI feel | Medium | S | None |
| ✗ | GLB / 3D model export | GLB export | Rejected | — | Requires a heavy 3D runtime (three.js) and does not fit 2.5D diagrams |

### I-1: Flat ⇄ isometric view toggle
- One key (e.g. `Tab`) switches the canvas between a flat orthographic grid and the isometric projection.
- Dense layouts are easier to edit on a flat grid, while the isometric view stays the presentation and export format.
- `@draftcube/core` geometry is already pure, so this is mainly a projection swap in the canvas renderer and hit-testing. The diagram data stays unchanged.
- Open questions: should exports follow the active mode? How do icons render in flat mode (top-down glyph vs. upright)?

### I-2: Elevated zones
- Add an optional `elevation` (or `height`) to zones, rendered as a raised slab with visible side faces.
- Lets tiers (edge → app → data) or network layers stack visually, like a layer cake.
- Needs: v2 schema field, SVG exporter parity, layout engine awareness (nodes sit on top of the slab), and MCP tool support.

### I-3: Pattern stamps
- Drop a reusable fragment in one click, e.g. "LB + 3 replicas", "K8s cluster", "VPC + public/private subnets".
- Extends the existing view-level starter templates (`applyTemplateToView`) down to fragment level, placed relative to the cursor tile with collision avoidance.
- Users can save a selection as a custom stamp. The MCP server can expose stamps as a tool (`placeStamp`).

### I-4: Array-duplicate and mirror selection
- "Duplicate N times along iso X/Y with spacing S" for server racks, replica sets, and AZ copies.
- "Mirror selection" across an iso axis, for symmetric topologies (active/passive, multi-region).
- Builds on existing multi-select, duplicate, and collision-free align/distribute commands.

### I-5: Animated connectors
- Optional per-connector `animated` flag rendering flowing dashes in the connector's direction.
- Pure CSS `stroke-dashoffset` animation. Exported SVGs can embed it so animated diagrams work in docs and slides.
- Must respect `prefers-reduced-motion`.

### I-6: Presentation mode
- Full-screen step-through across views (or saved camera positions) with smooth pan/zoom transitions.
- Optional progressive reveal: elements appear in z-order or in a user-defined sequence.

### I-7: Tactile micro-interactions
- Ghost preview of the icon under the cursor while placing or dragging from the sidebar.
- Short snap pulse when an element lands on a tile, and hover highlight on drop and connect targets.
- Short tweened transitions for moves, undo/redo, and auto-layout results (all disabled under `prefers-reduced-motion`).

---

## High-Value Studio & Ecosystem Ideas (added 2026-12-16)

| # | Idea | Value | Effort | Gate |
|---|---|---|---|---|
| I-8 | Shareable URL / stateless snapshot links (LZ-compressed JSON in URL hash) | High | S–M | **ADR required** (security, size limits, sanitization) |
| I-9 | Infrastructure & diagram format importers — Tier 1 (Compose, Podman Quadlets, Kubernetes/Helm) **Done (`ADR-0011`)**; Tier 2/3 (Terraform, Mermaid, D2) open | High | M–L | **ADR-0011 Accepted** (Tier 1); future ADR for Tier 2/3 |
| I-10 | Optional minimap toggle (bottom-right viewport overview next to ZoomPill) | Medium | S | None |
| I-11 | Smart snap alignment guides & keyboard nudging polish | Medium | S–M | None |
| I-12 | Hierarchical drill-down ("zoom in / zoom out") views **Done (`ADR-0013`)** | High | S–M | **ADR-0013 Accepted** |

### I-8: Shareable URL / stateless snapshot links *(Planned ADR after Batch 2)*
- Encode a compressed v2 diagram JSON payload in the URL hash (`#d=...`), similar to Excalidraw and Mermaid Live, so diagrams can be shared via PRs, RFCs, or the GitHub Pages demo with zero backend required.
- Hash fragments stay client-side (never sent to HTTP servers or access logs).
- Must strictly enforce safety: compressed/decompressed size caps (decompression-bomb guard), Zod v2 schema validation, DOMPurify SVG/Markdown sanitization, and safe handling of oversized/custom-icon payloads.

### I-9: Infrastructure & diagram format importers *(Tier 1 Done via ADR-0011; Tier 2/3 open)*
- **Shipped (`ADR-0011`, `feat/infra-importers`):** Deterministic parsers in `@draftcube/core` (`detectInfraFormat`, `importInfrastructure`), Studio **Import / Export → Infrastructure** tab, and MCP `import_infrastructure` tool covering:
  - **Compose Spec** (`compose.yml` / `docker-compose.yml` — Docker Compose & Podman Compose)
  - **Podman Quadlets** (`.container`, `.pod`, `.network`, `.volume`) & `podman generate kube`
  - **Kubernetes YAML / `helm template`** multi-document output (`Namespace`, `Ingress`, `HTTPRoute`, `Service`, `Deployment`, `StatefulSet`, `DaemonSet`, `Pod`, `Job`, `CronJob`, `PersistentVolumeClaim`, `NetworkPolicy`, optional redacted `ConfigMap`/`Secret`)
- **Open follow-ups (Tier 2/3 — future ADR):**
  - **IaC / cloud graphs:** Terraform / OpenTofu (`terraform show -json` state/plan or `terraform graph` DOT), CloudFormation / AWS CDK templates, Pulumi export JSON.
  - **Architecture & diagram DSLs:** Mermaid (`flowchart` / `graph` / `architecture-beta`), D2, PlantUML / C4-PlantUML, Structurizr DSL, OpenAPI / AsyncAPI service specs.

### I-10: Minimap toggle
- Optional collapsible mini-viewport anchored near `ZoomPill` showing zones, nodes, and the current camera frame, with click/drag-to-pan for large multi-zone architectures.

### I-11: Smart snap alignment guides & keyboard nudging polish
- Live isometric X/Y alignment guide lines when dragging nodes into alignment with neighboring nodes, paired with refined keyboard nudging for nodes and connector waypoints.

### I-12: Hierarchical drill-down ("zoom in / zoom out") views *(Done via ADR-0013)*
- **Shipped (`ADR-0013`, `feat/drill-down-views`):** Optional `linkedViewId` on nodes/zones and `parentViewId` on views, canvas drill-in badges, double-click / `Enter` / context-menu / Right Inspector one-click detail view creation, breadcrumb bar with **Zoom Out** (`Alt+↑`, `Backspace`, and scroll-out past `25%` min zoom with momentum cooldown), smooth zoom transitions, Presentation Mode integration, and MCP support.

---

## Inspirational References

- **[Designed to Scale](https://designed-to-scale.vercel.app/#/)** *(added 2026-12-15)* — Interactive software architecture and system design platform using animated, step-by-step diagrams to walk through scaling concepts (load balancing, caching, sharding, queues, consensus) and real-world case studies from a single server to millions of users. Potential inspiration for Draftcube:
  - Guided narrative steps paired with view transitions (side-panel or caption card explaining *why* each architecture stage evolved).
  - Interactive request-flow storytelling / scenario playback on top of animated connectors and presentation mode.
  - Curated multi-view scaling case-study templates (e.g., single server → load balanced → cached → sharded).

---

## Follow-ups from code review (2026-12-13)

- [x] **Connector drag uses a stale snapshot:** re-read the live connector (as well as zone and text-box metadata) from the store on each drag move, finish, and double-click so concurrent live-sync or MCP edits survive active drags.
- [x] **Escape-to-cancel drags:** added `rollbackTransaction` to the editor store and drag-cancel registration across canvas layers so pressing `Escape` mid-drag restores pre-drag state without polluting undo history.
- [x] **Split `IsometricCanvas.tsx`** into focused hooks (`useCanvasPointer`, `useCanvasContextMenu`, `useCanvasKeyboard`).

---

## UI/UX Polish Todo (2026-12-16 design review)

### Batch 1 — Visual Polish & System Consistency (`feat/ui-polish-batch-1`)

- [x] **IconsPanel hierarchy & density:** demote `Library | Packs | Online` to an underline tab strip, make Search + Pack Filter sticky, replace the permanent dashed upload dropzone with an inline upload button + full-panel drag overlay, keep pack filter pills single-row scrollable, and allow 2-line clamped icon labels.
- [x] **Shared primitives & theme tokens:** extract shared `Switch` and `SegmentedControl` primitives in `primitives.tsx`; harmonize `CanvasContextMenu` onto `FLOATING_SURFACE_CLASS` + `<kbd>` shortcut pills; normalize section headings and `2×` copy; raise dark `--text-muted` contrast to WCAG AA (`#8e8e98`) and add `--surface-icon-badge`.
- [x] **ViewTabsBar single-view polish:** hide the disabled delete button when only one view exists.
- [x] **Ergonomics & discoverability:** bind `⌘S`/`Ctrl+S` to save the current diagram (with brief saved feedback), add a subtle hover `Pencil` icon on the inline-editable diagram title, and show a subtle active-tool mode hint pill above `FloatingToolDock` for creation tools (`node`, `zone`, `connector`, `text`).

### Batch 2 — Canvas & Power-User Ergonomics (`feat/ui-polish-batch-2`)

- [x] **Connector label overlay & collision avoidance:** render connector label pills in a dedicated top SVG overlay layer and gently auto-offset colliding default (`0.5`) labels along their paths.
- [x] **LayersPanel ergonomics:** hover-to-highlight corresponding nodes live on the canvas, reveal delete icons only on hover/focus, add a quick filter input, and support `Shift`/`⌘`-click multi-select.
- [x] **RightInspector & narrow-viewport resilience:** pin a sticky footer action bar (`Duplicate` / `Delete`) with a header deselect button in `RightInspector`, and gracefully auto-collapse/compact HUD controls on narrow (`<1024px`) viewports.
