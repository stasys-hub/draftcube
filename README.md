![Draftcube — Self-hostable, AI-native 2.5D isometric architecture editor](docs/assets/draftcube-hero.svg)

# Draftcube

Self-hostable, AI-native isometric architecture diagram editor.

[![Live Demo](https://img.shields.io/badge/Live%20Demo-GitHub%20Pages-7c6cf6?style=flat)](https://stasys-hub.github.io/draftcube/)
[![CI](https://github.com/stasys-hub/draftcube/actions/workflows/ci.yml/badge.svg)](https://github.com/stasys-hub/draftcube/actions/workflows/ci.yml)
[![Docker Build](https://github.com/stasys-hub/draftcube/actions/workflows/docker.yml/badge.svg)](https://github.com/stasys-hub/draftcube/actions/workflows/docker.yml)
[![Pages Deploy](https://github.com/stasys-hub/draftcube/actions/workflows/pages.yml/badge.svg)](https://github.com/stasys-hub/draftcube/actions/workflows/pages.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)

> **Try it now:** Open the [**Live Demo**](https://stasys-hub.github.io/draftcube/) directly in your browser — no install or account required (diagrams save locally in your browser with IndexedDB icon packs and full SVG/PNG/JSON export).

![Draftcube isometric architecture diagram editor](docs/assets/studio-screenshot.jpg)

## Highlights

- **Headless Core (`@draftcube/core`)** — Pure TypeScript v2 Zod schema, JSON Schema export, immutable command mutations, hierarchical drill-down view utilities (`ADR-0013`), 18 built-in MIT isometric core icons, 8-directional A* pathfinding, semantic auto-layout (`placeInZone`, `placeRelativeTo`, `autoLayout`), deterministic **Compose / Podman Quadlets / Kubernetes & Helm YAML** importers (`ADR-0011`), and deterministic vector SVG export with optional 2.5D tile projection and collision-avoiding connector labels.
- **Modern Editor UI (`packages/draftcube-app`)** — Built on React, Tailwind CSS v4, Radix UI, Lucide, Zustand, and self-hosted Roboto typography. Includes a unified floating left workspace panel (`ADR-0009`), bottom tool dock, contextual right inspector with sticky actions, `Cmd/Ctrl+K` command palette, drag-and-drop placement with ghost previews and snap pulses, animated data-flow connectors & step-through presentation mode (`ADR-0008`), **hierarchical drill-down views** with canvas zoom-in badges, breadcrumbs, scroll-out-to-parent gesture, and smooth transitions (`ADR-0013`), editable connector paths & collision-avoiding label overlay, per-node & per-icon scaling (`ADR-0007`), elevated `labelHeight` callouts, context menus, inline editing, multi-view diagrams, starter templates, one-click Infrastructure manifest import, optional 2.5D tile projection for flat 2D logos, dark/light themes, 100-step undo/redo with smooth motion transitions, and SVG/2× PNG/JSON/clipboard export.
- **Optional Icon Packs & Open Iconify Search (`ADR-0006`)** — 3-tab `Icons` browser (`Library` | `Packs` | `Online`) supporting curated optional packs (`cloud-native-isometric`, `simple-icons-infra`, `open-tech-logos`), IndexedDB browser persistence in local-only mode, `DATA_DIR/packs/` persistence on self-hosted servers, and batched open-license Iconify search (`MIT`, `Apache-2.0`, `ISC`, `CC0-1.0`) with mirror fallback.
- **Self-Hostable Hono Server + Live WebSocket Sync (`@draftcube/server`)** — Single-process non-root Node 22 server serving the static SPA, validated REST API with atomic JSON writes, real-time WebSocket live canvas sync (`/ws/diagrams/:id`), optional Bearer `AUTH_TOKEN`, `/healthz` and `/readyz` probes, and hardened Docker Compose packaging.
- **Native MCP Server & Agent Skill (`@draftcube/mcp`)** — Native Model Context Protocol server over `stdio` and Streamable HTTP (`/mcp`) exposing **19 semantic tools** (including `import_infrastructure`), **4 token-efficient resources** (`icons://catalog`, `templates://catalog`, `diagram://{id}`, `diagram://{id}/svg`), and **2 guided prompts** (`design_architecture`, `review_diagram`) wired into live WebSocket sync, paired with the [`draftcube-architect`](./skills/draftcube-architect/SKILL.md) Agent Skill.

## Monorepo Architecture

| Package | Name | Responsibility |
| --- | --- | --- |
| [`packages/draftcube-core`](./packages/draftcube-core) | `@draftcube/core` | Headless v2 diagram schema, immutable commands, A* pathfinder, layout engine, built-in icons, and SVG exporter |
| [`packages/draftcube-app`](./packages/draftcube-app) | `draftcube-app` | Isometric diagram web editor (React, Tailwind CSS v4, Radix UI, Zustand, Rsbuild) |
| [`packages/draftcube-server`](./packages/draftcube-server) | `@draftcube/server` | Self-hostable Hono API, static SPA host, WebSocket live sync, and Streamable HTTP `/mcp` mount |
| [`packages/draftcube-mcp`](./packages/draftcube-mcp) | `@draftcube/mcp` | Native MCP server (`stdio` CLI and Streamable HTTP handler) |

## Quick Start

### Hosted Browser Demo

Open [https://stasys-hub.github.io/draftcube/](https://stasys-hub.github.io/draftcube/) to try the Draftcube Editor immediately in local browser mode (`localStorage` + IndexedDB icon packs). To enable shared disk persistence, WebSocket live canvas sync, and the native `/mcp` endpoint, self-host with Docker Compose below.

### Local Development

Requires Node.js `>=20` (Node 22 recommended) and npm `>=10`.

```bash
npm install
npm run build:core
npm run dev
```

Open `http://localhost:3000`.

### Self-Hosted Docker Compose

```bash
cp .env.example .env
docker compose up -d --build
```

Verify the service probes and open `http://127.0.0.1:3000`:

```bash
curl http://127.0.0.1:3000/healthz
curl http://127.0.0.1:3000/readyz
```

See [docs/SELF_HOSTING.md](./docs/SELF_HOSTING.md) for `AUTH_TOKEN` setup, reverse proxies (Caddy, Traefik, Nginx), `INSTALL_ICON_PACKS`, and volume backups.

### Native AI Integration (MCP + Live Canvas Sync)

Draftcube integrates natively with AI coding agents (Claude Code, Cursor, Antigravity, Codex, Windsurf) over **Streamable HTTP** (`/mcp`) or **local `stdio`**, streaming every diagram creation and edit directly to open browser sessions over WebSocket:

1. **Run the server** via `docker compose up -d --build` (or `npm run build` + `STATIC_DIR=./packages/draftcube-app/build DATA_DIR=./data node packages/draftcube-server/dist/main.js`) and open Draftcube in your browser.
2. **Copy your MCP config** directly from the sidebar's **Auto-Layout & AI** panel (automatically adapts to your active host and port, e.g. `http://localhost:3000/mcp` or `http://localhost:3001/mcp`).
3. **Install the Agent Skill** at [skills/draftcube-architect/SKILL.md](./skills/draftcube-architect/SKILL.md) so your agent follows Draftcube's semantic zone padding, `batch_commands`, `labelHeight`, `core:*` icon, and `validate_diagram` best practices.
4. **Watch diagrams sync live:** When an agent creates a new diagram, open browser tabs receive a workspace-wide `catalog:changed` event showing a **`New diagram available — [Open]`** toast; once opened, subsequent edits stream onto the canvas in real time.

See [docs/AI_AND_MCP.md](./docs/AI_AND_MCP.md) for client-specific configs, example prompts, and the full reference for all **19 MCP tools**, **4 resources**, and **2 prompts**.

#### Option A: Streamable HTTP (`/mcp`)

Start `@draftcube/server` (locally or via Docker Compose) and point your MCP client to:

```text
http://localhost:3000/mcp
```

If `AUTH_TOKEN` is set on the server, pass `Authorization: Bearer <AUTH_TOKEN>` in your MCP client headers. Edits made through `/mcp` broadcast immediately over WebSocket to open editor sessions.

#### Option B: Local `stdio` CLI

Build `@draftcube/core` and `@draftcube/mcp` locally:

```bash
npm run build:core
npm run build:mcp
```

Then configure your MCP client to launch `packages/draftcube-mcp/dist/cli.js` over `stdio`:

```json
{
  "mcpServers": {
    "draftcube": {
      "command": "node",
      "args": ["/absolute/path/to/Draftcube/packages/draftcube-mcp/dist/cli.js"],
      "env": {
        "DRAFTCUBE_SERVER_URL": "http://localhost:3000"
      }
    }
  }
}
```

- Set `DRAFTCUBE_SERVER_URL` (and optionally `DRAFTCUBE_AUTH_TOKEN`) to sync directly with a running `@draftcube/server` instance.
- Omit `DRAFTCUBE_SERVER_URL` and set `DRAFTCUBE_DATA_DIR` (defaults to `./data`) to read and write diagram JSON files directly on disk.

## Testing & Quality Gates

```bash
npm run check               # Biome lint/format + strict tsc --noEmit
npm run check:licenses      # Verify production dependencies against SPDX allowlist
npm test                    # Run Vitest suites across all workspaces
npm run test:coverage       # Run Vitest with V8 coverage reports
npm run build               # Build all packages
npm run test:e2e            # Run Playwright E2E suite
npm run icons:install -- cloud-native-isometric simple-icons-infra # Pre-install optional packs
```

## Documentation

| Document | Description |
| --- | --- |
| [docs/AI_AND_MCP.md](./docs/AI_AND_MCP.md) | 19 MCP tools, 4 resources, 2 prompts, client setup, and live WebSocket canvas sync |
| [skills/draftcube-architect/SKILL.md](./skills/draftcube-architect/SKILL.md) | AI agent skill for Claude Code, Cursor, Antigravity, and Codex |
| [llms.txt](./llms.txt) | Token-efficient repository index for LLMs and coding tools |
| [schemas/diagram.v2.schema.json](./schemas/diagram.v2.schema.json) | Machine-readable v2 JSON Schema exported from `@draftcube/core` |
| [LLM-GENERATION-GUIDE.md](./LLM-GENERATION-GUIDE.md) | Standalone v2 JSON authoring guide and built-in `core:*` icon reference |
| [docs/SELF_HOSTING.md](./docs/SELF_HOSTING.md) | Docker Compose, Bearer auth, reverse proxies, optional icon packs, and backups |
| [AGENTS.md](./AGENTS.md) | Engineering standards, testing rules, and ADR gatekeeping |
| [docs/adr/README.md](./docs/adr/README.md) | Architecture Decision Log (`ADR-0001` through `ADR-0014`) |
| [docs/IMPLEMENTATION_PLAN.md](./docs/IMPLEMENTATION_PLAN.md) | Phased rewrite roadmap |
| [docs/IDEAS.md](./docs/IDEAS.md) | Feature ideas backlog and design polish tracker |

## License & Credits

Released under the [MIT License](./LICENSE).

Draftcube originally grew out of the open-source lineage of [Isoflow](https://github.com/markmanx/isoflow) and FossFLOW; original MIT copyright notices are preserved in [LICENSE](./LICENSE).
