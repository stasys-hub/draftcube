# AI & MCP Integration Guide

Draftcube (`@draftcube/mcp`) includes a native Model Context Protocol (MCP) server so AI coding agents can create, inspect, arrange, validate, and export 2.5D isometric architecture diagrams—with real-time WebSocket sync to open browser editor sessions.

---

## Quick Setup

Connect your MCP client using either **Streamable HTTP** (recommended when running `@draftcube/server` or Docker) or **local `stdio`**.

### Option A: Streamable HTTP (`/mcp`) — Live Browser Sync

Start `@draftcube/server` via Docker Compose (`docker compose up -d --build`) or locally after `npm run build`:

```bash
PORT=3000 STATIC_DIR=./packages/draftcube-app/build DATA_DIR=./data \
  node packages/draftcube-server/dist/main.js
```

The server exposes the Editor UI, REST API, WebSocket live sync (`/ws/diagrams/:id`), and Streamable HTTP MCP endpoint on the same origin:

```text
http://localhost:3000/mcp
```

> **Tip:** Inside the Draftcube Editor UI, open **Auto-Layout & AI** in the left sidebar to copy ready-made **Streamable HTTP** or **Local stdio** JSON snippets that automatically match your active browser origin and port (for example `http://localhost:3001/mcp` or `https://diagrams.example.com/mcp`).

Every mutation made through `/mcp` persists atomically and broadcasts immediately over WebSocket:
- **`diagram:sync` / `diagram:deleted`**: Updates open browser tabs viewing that diagram in real time.
- **`catalog:changed`**: Broadcasts across all connected tabs so the **Diagrams** drawer refreshes automatically and displays a non-intrusive **`New diagram available: <Title> — [Open]`** banner whenever an agent creates a new diagram.

#### Claude Code

```bash
# Unauthenticated local server
claude mcp add --transport http draftcube http://localhost:3000/mcp

# When AUTH_TOKEN is enabled on @draftcube/server
claude mcp add --transport http draftcube http://localhost:3000/mcp \
  --header "Authorization: Bearer <AUTH_TOKEN>"
```

#### Cursor / Antigravity / Windsurf (`mcp.json`)

```json
{
  "mcpServers": {
    "draftcube": {
      "url": "http://localhost:3000/mcp",
      "headers": {
        "Authorization": "Bearer <AUTH_TOKEN>"
      }
    }
  }
}
```

> Remove the `headers` object when `AUTH_TOKEN` is not configured on your local server.

---

### Option B: Local `stdio` CLI

Build `@draftcube/core` and `@draftcube/mcp` from the repository root:

```bash
npm install
npm run build:core
npm run build:mcp
```

Then configure your MCP client to launch `packages/draftcube-mcp/dist/cli.js` directly with Node.js:

#### Mode 1: Connected to a Running `@draftcube/server` (Live WebSocket Sync)

```json
{
  "mcpServers": {
    "draftcube": {
      "command": "node",
      "args": ["/absolute/path/to/Draftcube/packages/draftcube-mcp/dist/cli.js"],
      "env": {
        "DRAFTCUBE_SERVER_URL": "http://localhost:3000",
        "DRAFTCUBE_AUTH_TOKEN": "<optional-bearer-token>"
      }
    }
  }
}
```

#### Mode 2: Direct Local Directory Mode (No HTTP Server Required)

Omit `DRAFTCUBE_SERVER_URL` and set `DRAFTCUBE_DATA_DIR` (defaults to `./data`) to read and write `<id>.json` diagram files atomically on disk:

```json
{
  "mcpServers": {
    "draftcube": {
      "command": "node",
      "args": ["/absolute/path/to/Draftcube/packages/draftcube-mcp/dist/cli.js"],
      "env": {
        "DRAFTCUBE_DATA_DIR": "/absolute/path/to/diagrams"
      }
    }
  }
}
```

---

## How to Use Native AI Integration (Live Workflow)

1. **Start Draftcube Server** (Docker Compose or `node packages/draftcube-server/dist/main.js`) and open the Editor in your browser (confirm **Server Connected** in the bottom-left sidebar).
2. **Connect your AI client** using the copyable snippet in the sidebar's **Auto-Layout & AI** panel (or one of the client configs above).
3. **Install the `draftcube-architect` skill** (below) so your agent knows Draftcube's zone padding, `batch_commands`, `labelHeight` stem, and `validate_diagram` rules.
4. **Prompt your agent** and watch the canvas respond live:

> **Example — Create a multi-view diagram:**
> *"Use the `draftcube-architect` skill and Draftcube MCP to create a multi-view diagram `ai-agent-platform` titled `Self-Hosted AI Agent Platform` with an `overview` view and a `rag-pipeline` view. Use `batch_commands`, `core:*` icons, `SOLID` sync connectors, `DASHED` async connectors, and `labelHeight: 90` on crowded nodes. Run `auto_layout` (`zone-grouped`) and `validate_diagram` until 0 errors."*

When the agent creates the diagram, a **`New diagram available — [Open]`** toast pops up immediately in your open browser tab. Click **Open**, then iterate live:

> **Example — Live in-place edit:**
> *"Update `ai-agent-platform` on `overview`: add a `Rate Limiter / WAF` (`core:firewall`) ahead of API Gateway, add a `Dead-Letter Queue` (`core:queue`, `labelHeight: 110`) connected with a `DASHED` line from the Agent Worker, and re-validate."*

Every mutation streams onto the open canvas in real time over WebSocket.

---

## Installing the Agent Skill

Draftcube ships a dedicated Agent Skill at [`skills/draftcube-architect/SKILL.md`](../skills/draftcube-architect/SKILL.md) with semantic layout rules, `labelHeight` callout heuristics, `core:*` icon selection, and atomic `batch_commands` workflows.

- **Workspace-local agents:** Agents that discover repository `skills/*/SKILL.md` directories pick up `skills/draftcube-architect/SKILL.md` automatically.
- **Claude Code:** Copy or symlink `skills/draftcube-architect` into `.claude/skills/draftcube-architect` (project) or `~/.claude/skills/draftcube-architect` (global).
- **Cursor:** Copy or symlink `skills/draftcube-architect` into `.cursor/skills/draftcube-architect`.
- **Antigravity:** Copy or symlink `skills/draftcube-architect` into `~/.gemini/config/skills/draftcube-architect`.
- **Codex:** Copy or symlink `skills/draftcube-architect` into `~/.codex/skills/draftcube-architect`.

---

## MCP Reference

`@draftcube/mcp` exposes **20 tools**, **4 resources**, and **2 prompts**.

### Tools (20)

| Tool | Category | Purpose |
| --- | --- | --- |
| `list_diagrams` | Diagrams | List all available diagrams with title, revision number, updated timestamp, and byte size. |
| `get_diagram` | Diagrams | Fetch a diagram by `id` plus structural summary. Strips large custom icon payloads unless `includeCustomIconData: true`. |
| `create_diagram` | Diagrams | Create a new empty Draftcube v2 diagram (`title`, optional safe `id` and `description`). |
| `delete_diagram` | Diagrams | Delete a diagram by `id`. |
| `search_icons` | Discovery | Search built-in `core:*` icons and installed optional icon packs (`includeInstalledPacks`, default `true`) by free-text `query` and optional `category`, with raw SVG payloads stripped. |
| `list_templates` | Templates | List built-in starter architecture templates (`microservices`, `kubernetes-cluster`, `event-driven-pipeline`, `ai-rag-stack`). |
| `apply_template` | Templates | Populate a diagram or target view from a starter template with collision-free coordinates and isolated IDs. |
| `manage_view` | Views | Create, rename, duplicate, or remove views in a multi-view diagram (`System Overview`, `Network & Security`, `Data Flow`), with optional `parentViewId` for hierarchical drill-down views (`ADR-0013`). |
| `manage_overlay` | Network | Create, update, or remove document-level overlay networks (`id`, `name`, optional `color`, `cidr`). Removing an overlay clears references from all nodes. |
| `upsert_zone` | Authoring | Create or update a named bounding zone (`from`, `to`, optional `color`, `label`, `linkedViewId` for zoom-in drill-down, and `network`: `{ cidr?, vlanId?, gateway?, note?, badgeEdge? } \| null`) in a view. |
| `upsert_node` | Authoring | Create or update a node using explicit `tile`, semantic `zoneId` (`placeInZone`), or `relativeTo` (`north`/`south`/`east`/`west`), plus optional `ip`, `subtitle`, `overlays` (`null` to clear), `labelHeight` (`0`–`400`), `iconScale`, and `linkedViewId` for zoom-in drill-down. |
| `connect_nodes` | Authoring | Connect two nodes with optional `waypoints`, `style` (`SOLID`, `DASHED`, `DOTTED`), `direction` (`FORWARD`, `BACKWARD`, `BIDIRECTIONAL`, `NONE`), `color`, `width`, `description`, `labelPosition` (`0`–`1`), `animated` (`true` for flowing dashes), `category` (`network`, `tunnel`, `wireless`, `power`, `storage`, `mgmt`), and `speed` (`null` to clear). |
| `upsert_textbox` | Authoring | Create or update an isometric text callout box (`tile`, `content`, `fontSize`, `orientation`: `X` or `Y`). |
| `upsert_custom_icon` | Assets | Register or update a custom SVG icon (`id`, `name`, `svg`, optional `isIsometric`) on a diagram after strict `<svg` and XSS script/event-handler validation. |
| `remove_elements` | Authoring | Remove nodes (plus cascading attached connectors), zones, connectors, or text boxes from a view. |
| `batch_commands` | Authoring | Atomically apply an ordered list of v2 `DiagramCommand` mutations in a single revision; rolls back entirely if any command fails. |
| `import_infrastructure` | Importers | Deterministically convert Compose Spec (`compose.yml`), Podman Quadlet units (`.container`/`.pod`/`.network`/`.volume`), `podman generate kube`, or Kubernetes / `helm template` YAML into a validated, auto-laid-out isometric diagram (secret & env values strictly redacted). |
| `auto_layout` | Layout | Rearrange nodes (and enclosing zones) cleanly without tile collisions using `layered`, `grid`, or `zone-grouped` strategy. |
| `validate_diagram` | Verification | Validate against the v2 Zod schema and referential/collision invariants; returns `valid`, `errorCount`, `warningCount`, and structured `issues`. |
| `export_svg` | Export | Render a diagram view into a deterministic standalone isometric vector SVG string (`viewId`, `theme`, `showGrid`, `padding`, `tileSize`, `background`, `projectFlatIcons`, `showNodeDescriptions`). |

### Resources (4)

| URI | MIME Type | Description |
| --- | --- | --- |
| `icons://catalog` | `application/json` | Complete metadata for the 18 built-in MIT `core:*` icons plus any installed optional icon packs (SVG payloads stripped). |
| `templates://catalog` | `application/json` | Metadata for all built-in starter architecture templates (`STARTER_TEMPLATES`). |
| `diagram://{id}` | `application/json` | Diagram summary and v2 document with large custom icon payloads stripped for token efficiency. |
| `diagram://{id}/svg` | `image/svg+xml` | Rendered isometric vector SVG preview of the diagram. |

### Prompts (2)

| Prompt | Purpose |
| --- | --- |
| `design_architecture` | Guides an agent through icon/template discovery, zoned layout, semantic `batch_commands` authoring, `validate_diagram`, and `export_svg` preview. |
| `review_diagram` | Guides an agent through auditing an existing diagram for validation errors, tile collisions, label overlap (`labelHeight`), and multi-view clarity. |

---

## Security & Token-Efficiency Notes

- **Path-traversal protection (`safeIdSchema`):** All diagram, asset, and resource template IDs are validated against `^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$` (`safeIdSchema`) and checked with `path.resolve` containment before touching disk or issuing REST paths.
- **Token-efficient asset stripping (`<custom-asset>`):** Both `get_diagram` (by default) and `diagram://{id}` replace `data:` URIs and icon URLs longer than 256 characters with `"<custom-asset>"` so large SVG/PNG assets do not flood the LLM context window. Pass `includeCustomIconData: true` to `get_diagram` when raw asset URLs are explicitly needed.
- **SVG XSS rejection:** Custom icons ingested via `upsert_custom_icon` and `/api/icons/:id` reject unsafe schemes, malformed SVG data URIs, `<script>` tags, `javascript:` URIs, and inline `on*=` event handlers, while `exportDiagramToSvg` strictly XML-escapes all labels, descriptions, and attributes.
- **Bearer authentication:** Setting `AUTH_TOKEN` on `@draftcube/server` enforces `Authorization: Bearer <token>` on `/api/*`, `/mcp`, and `/ws/diagrams/*` (configure `DRAFTCUBE_AUTH_TOKEN` in `stdio` remote mode), leaving `/healthz` and `/readyz` unauthenticated for container probes.
