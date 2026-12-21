![Draftcube isometric architecture editor](docs/assets/draftcube-hero.svg)

[![Live Demo](https://img.shields.io/badge/Live%20Demo-GitHub%20Pages-7c6cf6?style=flat)](https://stasys-hub.github.io/draftcube/)
[![CI](https://github.com/stasys-hub/draftcube/actions/workflows/ci.yml/badge.svg)](https://github.com/stasys-hub/draftcube/actions/workflows/ci.yml)
[![Docker Build](https://github.com/stasys-hub/draftcube/actions/workflows/docker.yml/badge.svg)](https://github.com/stasys-hub/draftcube/actions/workflows/docker.yml)
[![Pages Deploy](https://github.com/stasys-hub/draftcube/actions/workflows/pages.yml/badge.svg)](https://github.com/stasys-hub/draftcube/actions/workflows/pages.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)

Draftcube is a self-hostable 2.5D isometric architecture diagram editor with a headless TypeScript core and a native MCP server. It runs either in the browser with local storage or on your own server via Node.js or Docker.

You can draw diagrams manually, import Docker Compose, Podman Quadlets, or Kubernetes/Helm YAML directly into isometric layouts, or let an AI coding agent edit open canvases over WebSocket. Diagrams support nested drill-down views, A* connector routing, animated flows, optional icon packs, and SVG, 2x PNG, or v2 JSON export. Zones can also act as network subnets with VLAN/CIDR badges, node IP validation, filterable link layers, and mesh overlay dots for homelab and infrastructure layouts.

![Draftcube editor screenshot](docs/assets/studio-screenshot.png)

## Monorepo packages

| Package | Name | Responsibility |
| --- | --- | --- |
| [`packages/draftcube-core`](./packages/draftcube-core) | `@draftcube/core` | v2 Zod schema, immutable commands, A* pathfinder, layout engine, infrastructure importers, built-in icons, and SVG exporter |
| [`packages/draftcube-app`](./packages/draftcube-app) | `draftcube-app` | React + Tailwind v4 web editor with multi-view drill-down, presentation mode, icon packs, and export dialogs |
| [`packages/draftcube-server`](./packages/draftcube-server) | `@draftcube/server` | Hono server hosting the SPA, validated REST API, WebSocket sync, and Streamable HTTP `/mcp` endpoint |
| [`packages/draftcube-mcp`](./packages/draftcube-mcp) | `@draftcube/mcp` | Native MCP server (20 tools, 4 resources, 2 prompts) over `stdio` and Streamable HTTP |

## Quick start

### Browser demo

Open [https://stasys-hub.github.io/draftcube/](https://stasys-hub.github.io/draftcube/) to use Draftcube in local browser mode (`localStorage` + IndexedDB icon packs). Self-host with Docker Compose below for disk persistence, WebSocket sync, and `/mcp`.

### Local development

Requires Node.js `>=20` (Node 22 recommended) and npm `>=10`.

```bash
npm install
npm run build:core
npm run dev
```

Open `http://localhost:3000`.

### Docker Compose

```bash
cp .env.example .env
docker compose up -d --build
```

Check health probes and open `http://127.0.0.1:3000`:

```bash
curl http://127.0.0.1:3000/healthz
curl http://127.0.0.1:3000/readyz
```

See [docs/SELF_HOSTING.md](./docs/SELF_HOSTING.md) for `AUTH_TOKEN`, reverse proxies (Caddy, Traefik, Nginx), `INSTALL_ICON_PACKS`, and backups.

### AI and MCP integration

Draftcube exposes an MCP server over Streamable HTTP (`/mcp`) and local `stdio`. Edits sent through MCP broadcast immediately over WebSocket to open browser tabs.

Open **Auto-Layout & AI** in the editor sidebar to copy a ready-made client config for your active host and port, and install the [draftcube-architect](./skills/draftcube-architect/SKILL.md) skill so agents follow Draftcube's layout and validation rules. Full tool and client docs live in [docs/AI_AND_MCP.md](./docs/AI_AND_MCP.md).

#### Streamable HTTP (`/mcp`)

Point your MCP client (Claude Code, Cursor, Antigravity, Codex, Windsurf) to:

```text
http://localhost:3000/mcp
```

If `AUTH_TOKEN` is set on the server, send `Authorization: Bearer <AUTH_TOKEN>`.

#### Local `stdio` CLI

Build `@draftcube/core` and `@draftcube/mcp`:

```bash
npm run build:core
npm run build:mcp
```

Configure your MCP client to run `packages/draftcube-mcp/dist/cli.js`:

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

Set `DRAFTCUBE_SERVER_URL` (and optionally `DRAFTCUBE_AUTH_TOKEN`) to sync with a running `@draftcube/server`. Omit `DRAFTCUBE_SERVER_URL` and set `DRAFTCUBE_DATA_DIR` (defaults to `./data`) to read and write diagram JSON files directly on disk.

## Testing and quality gates

```bash
npm run check               # Biome lint/format + strict tsc --noEmit
npm run check:licenses      # Verify production dependencies against SPDX allowlist
npm test                    # Run Vitest suites across all workspaces
npm run test:coverage       # Run Vitest with V8 coverage reports
npm run build               # Build all packages
npm run test:e2e            # Run Playwright E2E suite
npm run icons:install -- cloud-native-isometric simple-icons-infra
```

## Documentation

| Document | Contents |
| --- | --- |
| [docs/AI_AND_MCP.md](./docs/AI_AND_MCP.md) | 20 MCP tools, 4 resources, 2 prompts, client setup, and WebSocket sync |
| [skills/draftcube-architect/SKILL.md](./skills/draftcube-architect/SKILL.md) | Agent skill for Claude Code, Cursor, Antigravity, and Codex |
| [llms.txt](./llms.txt) | Compact repository index for LLMs |
| [schemas/diagram.v2.schema.json](./schemas/diagram.v2.schema.json) | Exported v2 JSON Schema from `@draftcube/core` |
| [LLM-GENERATION-GUIDE.md](./LLM-GENERATION-GUIDE.md) | Standalone v2 JSON authoring guide and `core:*` icon list |
| [docs/SELF_HOSTING.md](./docs/SELF_HOSTING.md) | Docker Compose, auth, reverse proxies, icon packs, and backups |
| [AGENTS.md](./AGENTS.md) | Engineering standards, testing rules, and ADR process |
| [docs/adr/README.md](./docs/adr/README.md) | Architecture Decision Log (`ADR-0001` through `ADR-0015`) |
| [docs/IMPLEMENTATION_PLAN.md](./docs/IMPLEMENTATION_PLAN.md) | Rewrite roadmap |
| [docs/IDEAS.md](./docs/IDEAS.md) | Feature backlog |

## License and credits

Released under the [MIT License](./LICENSE).

Draftcube grew out of the open-source lineage of [Isoflow](https://github.com/markmanx/isoflow) and FossFLOW. Original MIT copyright notices remain in [LICENSE](./LICENSE). Network zones, VLAN/CIDR metadata, link layers, and overlay dots were inspired by [homelab-diagram](https://github.com/Goblinmine/homelab-diagram).
