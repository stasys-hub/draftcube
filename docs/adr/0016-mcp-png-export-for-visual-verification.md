# ADR-0016: Optional MCP PNG Export (`export_png`) for Agent Visual Verification

- **Status:** Accepted
- **Date:** 2026-12-28
- **Decision Makers:** Maintainer

## Context

`export_svg` in `@draftcube/mcp` returns raw isometric SVG markup (~40–80 KB for typical architecture diagrams). In practice, MCP clients truncate or spill large text tool responses to disk, and vision-capable LLM agents cannot directly inspect raw SVG strings without shelling out to external tools like `rsvg-convert`.

Adding an `export_png` MCP tool that returns a native MCP `image` content block (`{ type: 'image', data: '<base64>', mimeType: 'image/png' }`) allows agents to visually verify label legibility, zone spacing, connector routing, and overall composition in both `stdio` and Streamable HTTP (`/mcp`) modes—without granting arbitrary filesystem write access.

However, SVG-to-PNG rasterization requires native/WASM binaries (~20–30 MB), which should **not** bloat default local installs or default Docker images for users who do not need PNG export over MCP. In addition, [ADR-0002](./0002-licensing-dependencies-and-security.md) enforces a permissive-only SPDX license allowlist (`MIT`, `Apache-2.0`, `BSD-2-Clause`, `BSD-3-Clause`, `ISC`, `0BSD`, `CC0-1.0`, `Unlicense`, `Python-2.0`, `OFL-1.1`).

## Options Considered

1. **Option A: Optional `sharp` (`Apache-2.0`) peer dependency with lazy dynamic import (Recommended)**
   - **Pros:**
     - **Zero default weight:** Declared as an optional peer dependency (`peerDependencies` + `peerDependenciesMeta.sharp.optional = true`), so default `npm install` and default Docker builds install **0 bytes** of native rasterizer code.
     - **Permissive license:** `Apache-2.0` satisfies ADR-0002 and `scripts/check-licenses.mjs` with zero exceptions.
     - **Opt-in everywhere:** Local users opt in via `npm install --no-save sharp` (or adding `sharp` in their host environment); Docker users opt in via `--build-arg ENABLE_PNG_EXPORT=true` (mirroring `INSTALL_ICON_PACKS` from ADR-0006), which installs `sharp` + Alpine `fontconfig`/`ttf-dejavu` only when enabled.
     - **Graceful fallback:** When `sharp` is not installed, `export_png` returns a clear, actionable message explaining how to enable it and pointing the agent to `export_svg`.
   - **Cons:**
     - Users who want `export_png` must opt in explicitly (`npm install sharp` or `ENABLE_PNG_EXPORT=true`).
     - Still requires DoS bounds (`maxDimension` cap and `limitInputPixels`) when enabled on self-hosted `/mcp` endpoints.

2. **Option B: Required `sharp` dependency in `@draftcube/mcp`**
   - **Pros:** Works out of the box without an opt-in step.
   - **Cons:** Adds ~20–30 MB of native binaries and container font packages to every install and Docker image, even for users who never use MCP PNG export.

3. **Option C: `@resvg/resvg-js` (`MPL-2.0`)**
   - **Pros:** Fast Rust-based SVG renderer with built-in font loading.
   - **Cons:** `MPL-2.0` is weak copyleft and outside ADR-0002's permissive-only allowlist.

4. **Option D: `outputPath` parameter on `export_svg`**
   - **Pros:** Zero dependencies.
   - **Cons:** Still requires external CLI rasterization for vision models and introduces arbitrary file-write risk over Streamable HTTP (`/mcp`).

## Decision

Add an **optional** `export_png` tool to `@draftcube/mcp` backed by lazily imported **`sharp`** (`Apache-2.0`):

1. **Zero-weight optional dependency:**
   - Declare `sharp` under `peerDependencies` with `peerDependenciesMeta: { sharp: { optional: true } }` in `packages/draftcube-mcp/package.json` (not `dependencies` or `optionalDependencies`, which npm installs by default).
   - Load `sharp` lazily via dynamic `import('sharp')` only when `export_png` is called. Support an injectable `renderSvgToPng` hook in `CreateDraftcubeMcpServerOptions` for deterministic, dependency-free unit testing.
2. **Tool contract (`export_png`):**
   - Inputs: `diagramId` (plus optional `id` alias), `viewId`, `padding`, `background`, `showGrid`, `tileSize`, `theme`, `projectFlatIcons`, `showNodeDescriptions`, `scale` (`0.5`–`3`, default `1.5`), and `maxDimension` (`256`–`4096`, default `2048`).
   - When `sharp` is available: renders SVG via `exportDiagramToSvg`, rasterizes to PNG with bounded output dimensions (`limitInputPixels` + `resize` with `fit: 'inside'`, `withoutEnlargement: true`), and returns an MCP `image` content block (`mimeType: 'image/png'`, base64 `data`) plus a compact JSON metadata text block (`{ id, width, height, bytes }`).
   - When `sharp` is not installed: returns an MCP tool error with instructions to install `sharp` (`npm install --no-save sharp` or Docker `--build-arg ENABLE_PNG_EXPORT=true`) or use `export_svg`.
3. **Docker opt-in (`Dockerfile`):**
   - Add `ARG ENABLE_PNG_EXPORT=false` (default `false`) to `Dockerfile`. Only when `ENABLE_PNG_EXPORT=true` does the image install `fontconfig ttf-dejavu` and `sharp` (`--no-save`). Default images remain completely unchanged in size.

## Consequences

- Default `npm install` and default Docker images gain **zero** additional dependency weight.
- Users and agents who want direct PNG visual self-checks can opt in cleanly in both local `stdio` and Docker `/mcp` deployments.
- `scripts/check-licenses.mjs` continues to pass with zero exceptions.

## Verification

- Default `package-lock.json` contains no `sharp` package and `npm run check:licenses` passes with zero violations.
- Unit and MCP protocol tests cover both paths:
  - Missing `sharp`: returns a clear, actionable error without crashing the server.
  - Enabled renderer (injected mock in unit tests): returns a valid MCP `image` content block (`mimeType: 'image/png'`) and metadata, and enforces `scale`/`maxDimension` bounds.
- `npm run check:lint`, `npm run typecheck`, `npm test`, and `npm run build` pass across all workspaces.
