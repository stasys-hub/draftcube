# Contributing to Draftcube

Thanks for your interest in contributing! This guide covers the local setup, project layout, and workflow. The binding engineering rules live in [AGENTS.md](./AGENTS.md). Please read them before opening a pull request.

## Code of Conduct

Be respectful, collaborative, patient, and welcoming. Harassment or discrimination of any kind is not tolerated.

## Getting Started

### Prerequisites

- Node.js `>=20` (Node 22 recommended, see `.nvmrc`) and npm `>=10`
- Git
- Docker (optional, for self-hosted deployment)

### Quick Start

```bash
git clone https://github.com/YOUR_USERNAME/draftcube.git
cd Draftcube
npm install
npm run build:core
npm run dev
```

Open `http://localhost:3000`.

### Useful Scripts

```bash
npm run dev               # Start the web studio dev server
npm run build             # Build core, app, MCP server, and server
npm run check             # Biome lint/format + strict tsc --noEmit
npm run check:fix         # Apply safe Biome fixes
npm test                  # Unit and integration tests (Vitest)
npm run test:coverage     # Tests with V8 coverage
npm run test:e2e          # Playwright end-to-end suite
npm run check:licenses    # Verify production dependencies against the SPDX allowlist
npm run generate:schema   # Regenerate schemas/diagram.v2.schema.json
```

### Editor Setup

The repository ships VS Code settings for the [Biome extension](https://marketplace.visualstudio.com/items?itemName=biomejs.biome) (format and organize imports on save).

## Project Structure

| Package | Name | Responsibility |
| --- | --- | --- |
| [`packages/draftcube-core`](./packages/draftcube-core) | `@draftcube/core` | Headless v2 diagram schema, immutable commands, A* pathfinder, layout engine, built-in icons, and SVG exporter |
| [`packages/draftcube-app`](./packages/draftcube-app) | `draftcube-app` | Isometric diagramming web studio (React, Tailwind CSS v4, Radix UI, Zustand, Rsbuild) |
| [`packages/draftcube-server`](./packages/draftcube-server) | `@draftcube/server` | Self-hostable Hono API, static SPA host, WebSocket live sync, and Streamable HTTP `/mcp` mount |
| [`packages/draftcube-mcp`](./packages/draftcube-mcp) | `@draftcube/mcp` | Native MCP server (`stdio` CLI and Streamable HTTP handler) |

Further reading:

- [docs/IMPLEMENTATION_PLAN.md](./docs/IMPLEMENTATION_PLAN.md): roadmap and completed phases
- [docs/IDEAS.md](./docs/IDEAS.md): unscheduled feature ideas and follow-ups
- [docs/adr/](./docs/adr/README.md): Architecture Decision Records
- [docs/SELF_HOSTING.md](./docs/SELF_HOSTING.md) and [docs/AI_AND_MCP.md](./docs/AI_AND_MCP.md)

## Development Workflow

1. **Check for an ADR.** Architectural, schema, dependency, licensing, or UI framework changes need an ADR accepted by the maintainer first (see [docs/adr/README.md](./docs/adr/README.md)).
2. **Create a branch.** Never commit directly to `main`. Use `feat/<slug>`, `fix/<slug>`, `chore/<slug>`, `docs/<slug>`, or `refactor/<slug>`.
3. **Write tests with your change:**
   - Unit tests for pure domain logic (geometry, pathfinding, schema, commands).
   - Integration tests for interaction flows and React components.
   - A regression test for every bug fix.
   - Playwright E2E tests for critical canvas workflows.
4. **Commit with [Conventional Commits](https://www.conventionalcommits.org/)** (`feat:`, `fix:`, `refactor:`, `test:`, `docs:`, `chore:`, `perf:`, `ci:`, `build:`). Mark breaking changes with `!` or a `BREAKING CHANGE:` footer. Keep commits small and independently compilable.
5. **Run the quality gates** before opening a pull request:
   ```bash
   npm run check && npm test && npm run build && npm run test:e2e
   ```

## Coding Standards

- **KISS and SOLID:** small, focused modules. Prefer readable code over clever one-liners.
- **TypeScript strict mode:** avoid `any` and non-null assertions.
- **TSDoc** on exported functions, hooks, types, and schemas. Comments explain *why*, not *what*.
- **Dependencies:** permissive OSI licenses only (MIT, Apache-2.0, BSD, ISC, 0BSD, CC0-1.0). Don't add packages for trivial helpers.
- **Security:** sanitize imported SVG and rendered Markdown/HTML, and validate API/MCP payloads with Zod.

## Pull Requests

- Describe the change, link related issues, and add screenshots or GIFs for UI changes.
- Make sure all quality gates pass and CI is green.

## License

By contributing, you agree that your contributions are licensed under the project's [MIT License](./LICENSE).
