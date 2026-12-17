# ADR-0014 Rebrand and Decouple to Draftcube

- **Status:** Accepted
- **Date:** 2026-12-17
- **Decision Makers:** Maintainer

## Context

Over the course of `ADR-0001` through `ADR-0013`, this repository evolved from a legacy upstream fork into an independent, ground-up v2 isometric architecture studio featuring a pure headless TypeScript core, modern Studio UI, Hono REST + WebSocket live-sync server, native 19-tool MCP server, optional open-license icon packs, Compose/Podman/Kubernetes manifest importers, and hierarchical drill-down views.

Remaining inside the upstream GitHub fork network under the legacy FossFLOW brand causes two concrete problems:

1. **Discoverability:** GitHub excludes forked repositories from global code search unless they surpass the parent's star count.
2. **Product identity:** Package names, Docker images, MCP identifiers, and documentation no longer match upstream FossFLOW's architecture, schema, or roadmap.

The maintainer selected **`Draftcube`** (`https://github.com/stasys-hub/draftcube`) as the standalone brand name and repository.

## Options Considered

1. **Option A (Recommended) — Clean Standalone Repository (`stasys-hub/draftcube`) + Full Monorepo Rename with MIT Attribution and Silent Browser Storage Migration**
   - Pros:
     - Clean standalone GitHub repository immediately indexed by GitHub Search and Google, with `main` as default branch and GitHub Pages at `https://stasys-hub.github.io/draftcube/`.
     - Full git commit history and ADR trail preserved intact.
     - Consistent brand naming across npm workspaces (`@draftcube/*`), Docker/Compose, MCP (`draftcube`, `DRAFTCUBE_*`), Agent Skill (`draftcube-architect`), CSS classes, and documentation.
     - One-time silent read-fallback from legacy `fossflow-v2-*` browser `localStorage` keys ensures existing local users do not lose locally saved diagrams.
     - Preserves original MIT copyright notice in `LICENSE` and credits Isoflow/FossFLOW origins in `README.md`.
   - Cons:
     - Touches workspace directory paths and package names in a single coordinated change; downstream MCP configs and Docker images update to `draftcube`.
2. **Option B — Rename Only the UI Strings While Keeping `@fossflow/*` Package Names**
   - Pros: Smaller diff.
   - Cons: Permanent mismatch between user-facing brand (`Draftcube`), npm scopes (`@fossflow/*`), Docker services, and MCP tooling.

## Decision

Adopt **Option A**: decouple into standalone repository `https://github.com/stasys-hub/draftcube` (preserving full git history) and rebrand the monorepo cleanly to **Draftcube**:

- **License & Attribution:** Keep `Copyright (c) 2023 Mark Mankarious` intact in `LICENSE`, add `Copyright (c) 2026 stasys-hub` above it, and include an *Acknowledgments* section in `README.md` noting original inspiration/origins from Isoflow and FossFLOW.
- **Workspaces & Packages:**
  - Root package: `draftcube-monorepo`
  - `packages/draftcube-core` (`@draftcube/core`)
  - `packages/draftcube-app` (`draftcube-app`)
  - `packages/draftcube-server` (`@draftcube/server`)
  - `packages/draftcube-mcp` (`@draftcube/mcp`, `createDraftcubeMcpServer`)
- **Agent Skill:** `skills/draftcube-architect/SKILL.md` (`name: draftcube-architect`).
- **Environment & Deployment:** `DRAFTCUBE_SERVER_URL`, `DRAFTCUBE_AUTH_TOKEN`, `DRAFTCUBE_DATA_DIR`, `DRAFTCUBE_IMAGE`, Docker image `draftcube`, Compose service `draftcube`, volume `draftcube_data`.
- **Browser Storage Safety:** Migrate `localStorage` keys to `draftcube-v2-*` (`draftcube-v2-diagrams`, `draftcube-v2-active-diagram`, `draftcube-v2-settings`) with a one-time silent read fallback from `fossflow-v2-*` so local browser diagrams carry over automatically. IndexedDB icon pack store uses `draftcube-icon-packs`.
- **Legacy v1 Diagram Import:** Keep `importLegacyV1Diagram` intact so users can still import legacy v1 JSON exports seamlessly.
- **Historical ADRs:** `docs/adr/0001` through `0013` remain immutable historical records as written per ADR governance rules.

## Consequences

- **Positive:**
  - Clean, uncrowded, search-indexed standalone identity (`Draftcube`) across GitHub, GitHub Pages, Docker, npm workspaces, and MCP.
  - Zero loss of git history, tests, ADRs, or local browser diagrams.
- **Tradeoffs & Risks:**
  - Existing local MCP client configs (`FOSSFLOW_*` / `packages/fossflow-mcp/dist/cli.js`) must be updated to `DRAFTCUBE_*` / `packages/draftcube-mcp/dist/cli.js`.

## Verification

- `npm install` (workspace symlink & lockfile regeneration)
- `npm run check` (Biome lint/format + strict `tsc --noEmit` across all 4 workspaces)
- `npm test` (full unit & integration suite across all 4 packages)
- `npm run build`
- `npm run check:licenses`
- `npm run test:e2e` (full Playwright Chromium suite)
- `git grep -i fossflow` audit confirming no unintended stale references remain outside historical ADRs, `CHANGELOG.md`, MIT attribution, legacy v1 importer, and browser `localStorage` fallback.
