# Implementation Plan

Phased roadmap for turning this fork into a clean, well-tested, self-hostable, AI-native isometric diagramming platform.

Every phase is gated on approval of its corresponding ADR(s) in [docs/adr/README.md](./adr/README.md), implemented on dedicated feature branches, and merged to `main` only after all CI quality gates pass.

---

## Phase 0 - Engineering Foundations and Governance (Completed on `main`)

- [x] Author `AGENTS.md` with KISS/SOLID rules, TSDoc/comment standards, branching, and ADR gatekeeping.
- [x] Author `docs/adr/README.md`, ADR template, and ADRs (`ADR-0001` through `ADR-0006`).
- [x] Maintainer reviews and marks `ADR-0001` through `ADR-0006` as `Accepted`.
- [ ] Switch GitHub default branch from `master` to `main` and enable PR + CI branch protection (on push).

---

## Phase 1 - Tooling, CI/CD, and Dependency/License Cleanup (`ADR-0001`, `ADR-0002` — Completed on `main`)

- [x] Replace ESLint 8 + Airbnb + Prettier with **Biome** (`biome.json`).
- [x] Enforce strict `tsc --noEmit` across all workspaces (`noUncheckedIndexedAccess: true` on all new packages).
- [x] Migrate Jest -> **Vitest** with `@vitest/coverage-v8`.
- [x] Add **Playwright** E2E suite (`playwright.config.ts`, `e2e/canvas-smoke.spec.ts`).
- [x] Add GitHub Actions CI + `release-please` + SPDX license check script (`scripts/check-licenses.mjs`).
- [x] Add `"license": "MIT"` to all workspace `package.json` files and prune dead/non-OSI packages (`gsap`, `paper`, `recharts`, `auto-bind`, `react-hook-form`, `file-saver`, `pathfinding`, `heap`, `chroma-js`, `react-quill-new`, `quill`).
- [x] Add `DOMPurify` SVG/Markdown sanitization and tested internal A* + color utilities (`0` vulnerabilities).

---

## Phase 2 - Headless Core Package (`packages/draftcube-core`) (`ADR-0003`, `ADR-0005` — Completed on `main`)

- [x] Clean v2 Zod v4 diagram schema + `exportDiagramJsonSchema()` + legacy v1 importer.
- [x] Pure zero-DOM isometric geometry, 8-directional A* pathfinder with obstacles, batch `applyCommand`/`applyCommands`, and referential/collision validation.
- [x] Built-in MIT `CORE_ICONS` catalog (`18` hand-crafted 2:1 isometric SVG illustrations in `@draftcube/core`).
- [x] Semantic layout engine (`placeInZone`, `placeRelativeTo`, `autoLayout` with `layered`, `grid`, and `zone-grouped` strategies).
- [x] Deterministic headless isometric vector SVG exporter (`exportDiagramToSvg`) matching live canvas styling, including optional 2.5D isometric tile projection (`projectFlatIcons`) for flat 2D logos.

---

## Phase 3 - Proper Self-Hostable Server (`packages/draftcube-server`) (`ADR-0003` — Completed on `main`)

- [x] Rewritten Node 22 Hono server serving static SPA, validated REST API (strict ID allowlist + atomic writes + `413` limits), WebSocket live sync rooms (`/ws/diagrams/:id`), optional Bearer `AUTH_TOKEN`, `/healthz` + `/readyz`, and graceful shutdown.
- [x] Multi-stage non-root Node 22 `Dockerfile`, hardened `compose.yml` + `compose.dev.yml`, `.env.example`, and `docs/SELF_HOSTING.md`.
- [x] Full HTTP, WebSocket live sync, and security regression tests.

---

## Phase 4 - Native MCP Server (`packages/draftcube-mcp`) (`ADR-0005` — Completed on `main`)

- [x] Native `@modelcontextprotocol/sdk` server exposing 3 token-efficient resources (`icons://catalog`, `diagram://{id}`, `diagram://{id}/svg`) and 12 semantic tools.
- [x] Supports both `stdio` CLI (`LocalDirectoryBackend` or `RemoteServerBackend`) and Streamable HTTP (`/mcp`) mounted directly on `@draftcube/server` with live WebSocket broadcast.
- [x] End-to-end MCP protocol and `MCP -> Server -> WebSocket` live-sync integration tests.

---

## Phase 5 - Canvas Remap and Full UI/UX Overhaul (`ADR-0004` — Completed on `main`)

- [x] Single Zustand document store executing `@draftcube/core` commands with 100-step undo/redo, drag transactions, multi-select, copy/paste/duplicate, arrow-key nudging, zoom-to-cursor, zoom-to-fit, and live WebSocket sync client.
- [x] Native vector SVG + 2x offscreen canvas PNG export (removing `dom-to-image` from app) with optional 2.5D isometric tile projection for flat 2D logos.
- [x] Replace MUI v5 + Emotion + `@isoflow/isopacks` with Tailwind CSS v4 + Radix UI + Lucide + self-hosted Roboto/Roboto Mono (`92%` JS bundle reduction, `0` license exceptions).
- [x] Floating collapsible left sidebar (`248px` <-> `60px`), workspace drawers (Diagrams, Icons & Assets, Layers, Auto-Layout & AI, Import/Export, Validation, Settings), bottom-center tool dock, contextual right inspector (including per-icon `2.5D Tile` / `Upright` rendering toggle), bottom-right zoom pill, `Cmd/Ctrl+K` command palette, whole-zone dragging (`Ctrl`/`Alt` isolated zone drag), and dark/light themes.
- [x] Evict legacy cache-first PWA service worker so browsers always serve fresh builds.

---

## Phase 6 - Optional Icon Pack Manager (`ADR-0006` — Completed on `main`)

- [x] Curated optional icon pack registry (`cloud-native-isometric` [CC BY-ND 4.0 unmodified + attribution + README], `simple-icons-infra` [CC0-1.0], `open-tech-logos` [CC0-1.0]) plus live Iconify search filtered strictly to `{MIT, Apache-2.0, ISC, CC0-1.0}` with batched JSON preview hydration, `AbortController`, and official mirror fallback (`api.iconify.design`, `api.simplesvg.com`, `api.unisvg.com`).
- [x] Server pack endpoints (`/api/packs`, `POST /api/packs/:id/install`, `DELETE /api/packs/:id`) storing packs safely in `DATA_DIR/packs/`, plus IndexedDB browser pack storage (with automatic legacy `localStorage` migration) for local-only mode.
- [x] Build/CLI optional extras installer (`npm run icons:install <pack...>` and Docker `INSTALL_ICON_PACKS` build arg).
- [x] In-app 3-tab Pack Manager UI (`Library` | `Packs` | `Online`) inside `Icons & Assets` displaying exact license tags, creator attribution links, one-click Install / Remove, and deletion of uploaded/online-imported icons (`removeCustomIcon`).
- [x] Unit and integration tests verifying pack manifest validation, unmodified SVG + attribution preservation, path-traversal protection, batched Iconify fallback, custom icon removal, and isometric/2.5D export parity.

---

## Phase 7 - Studio UX Polish, Multi-View Templates, CI Hardening, and Native AI Ecosystem (Completed on `main`)

- [x] Canvas interactive UX: drag-and-drop icons from sidebar onto isometric tiles, right-click target-aware context menus, double-click inline label editing, quick-connect `+` hover handles, and elevated `labelHeight` callouts with vertical dotted guide stems matching SVG exports.
- [x] Multi-view tabs bar (`upsertView`, `removeView`), multi-select convenience toolbar (`Wrap in Zone`, collision-free `Align Iso X/Y`, `Distribute Iso X/Y`, `reorderElements`), 1-click SVG/2× PNG clipboard copy, and 4 validated starter architecture templates that populate the active view cleanly (`applyTemplateToView`).
- [x] Server pack manager parity (recursive Git Trees discovery + batched Iconify JSON mirror fallback) and hardened CI/CD (removed legacy GitHub Pages/CircleCI, added Docker non-root + `/healthz`/`/readyz` smoke tests, expanded Playwright E2E suite).
- [x] Expanded native MCP server to **18 tools**, **4 resources**, and **2 prompts** with installed icon pack discovery, workspace-wide `catalog:changed` live sync + `"New diagram available"` browser toast, dynamic MCP origin config in `AiLayoutPanel`, `skills/draftcube-architect/SKILL.md`, `docs/AI_AND_MCP.md`, `llms.txt`, and `schemas/diagram.v2.schema.json`.
- [x] Editable connector paths: drag a connector body to insert a bend point, drag or double-click waypoint handles, and `Reset Path` in the context menu and inspector.

---

## Phase 8 - Legacy Cleanup, Motion, and Presentation (Completed on `main`)

- [x] Remove legacy `draftcube-lib`, `draftcube-backend`, nginx/entrypoint files, and stale Isoflow docs (`chore/remove-legacy-packages`).
- [x] Smoother interactions: placement previews, snap feedback, and short animations on move and undo ([IDEAS.md](./IDEAS.md) I-7).
- [x] ADR-0007 for connector label position and icon scaling (`feat/label-position-icon-scale-grid-fade`).
- [x] ADR-0008 for animated connectors and step-through presentation mode.
- [x] Animated connectors showing data flow, plus a step-through presentation mode (I-5, I-6).

---

## Backlog

Unscheduled feature ideas and review follow-ups are tracked in [IDEAS.md](./IDEAS.md).
