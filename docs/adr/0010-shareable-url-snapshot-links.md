# ADR-0010 Shareable URL Snapshot Links

- **Status:** Accepted
- **Date:** 2026-12-16
- **Decision Makers:** Maintainer

## Context

FossFLOW works both as a self-hosted Docker studio and as a static browser application (including the public GitHub Pages demo). Today, sharing a diagram in a pull request, RFC, chat message, or documentation page requires exporting a JSON file or static SVG/PNG image and sending it out-of-band.

Stateless URL snapshot links (popularized by Excalidraw and Mermaid Live) allow any user to click a link and immediately view or fork an interactive isometric diagram with **zero backend storage and zero external SaaS dependencies**.

However, decoding untrusted user-supplied data directly from a URL introduces concrete security, privacy, and UX risks that must be strictly bounded before implementation:

1. **Decompression bombs (zip bombs):** A small crafted compressed payload could expand to tens of megabytes and freeze or crash the browser tab.
2. **XSS / SVG / URL injection:** Shared diagrams can contain Markdown descriptions, custom icon `data:` URLs, and arbitrary strings that must never execute script or make unintended network requests.
3. **Silent workspace clobbering / CSRF-style overwrite:** Opening a shared link while signed into a local or self-hosted server workspace must never overwrite an existing saved diagram or auto-sync untrusted content to the server.
4. **URL length limits and data leakage:** Very large diagrams (especially those embedding custom PNG/SVG icons) can exceed URL limits in chat tools/browsers, and putting payload data in HTTP query strings (`?d=...`) would leak diagram contents into web server access logs and HTTP `Referer` headers.

## Options Considered

1. **Option A (Recommended) — Versioned URL Fragment (`#s=v1.<base64url>`) with Native Web `CompressionStream('deflate-raw')` + Strict Sanitization & Isolated Preview State**
   - Pros:
     - **Zero new dependencies:** Uses standard Web `CompressionStream` / `DecompressionStream` (`deflate-raw`), supported in all modern browsers (Chrome 80+, Firefox 113+, Safari 16.4+) and Node 22+.
     - **Client-side only (privacy-preserving):** URL hash fragments (`#s=...`) are never transmitted in HTTP requests, never appear in reverse-proxy/CDN server logs, and are excluded from HTTP `Referer` headers.
     - **Deterministic decompression-bomb protection:** Reading from `DecompressionStream` chunk-by-chunk allows aborting immediately if decompressed bytes exceed `256 KiB`.
     - **Tighter URLs than LZ-string:** Raw DEFLATE + unpadded `base64url` typically produces 25–35% shorter URLs than `lz-string`, keeping typical architecture diagrams well under 2–4 KB.
     - **Zero workspace clobbering:** Shared snapshots load into an isolated in-memory preview banner (`Viewing shared snapshot — [Save Copy] [Dismiss]`) and never auto-save to `localStorage` or the self-hosted server.
   - Cons:
     - Encoding/decoding is `async` (stream API), requiring a small async helper in `@fossflow/core` and `fossflow-app`.
     - Diagrams with large embedded raster custom icons may exceed practical URL sizes unless unused or custom icons are stripped.
2. **Option B — `lz-string` (MIT) in URL Fragment**
   - Pros: Synchronous API; works in legacy pre-2023 browsers.
   - Cons: Adds a new runtime dependency, yields noticeably longer URLs, and lacks native streaming byte limits against crafted decompression payloads.
3. **Option C — Server-Side Short Links (`POST /api/shares`)**
   - Pros: Short URLs regardless of diagram size.
   - Cons: Does not work in static / GitHub Pages / local-only mode, introduces persistent server storage + retention/abuse management, and violates the zero-backend shareability goal.

## Decision

Adopt **Option A**: implement safe, stateless, versioned URL snapshot links encoded solely in the URL hash fragment (`#s=v1.<base64url>`).

### 1. Encoding Format (`@fossflow/core`)

Add a pure, zero-dependency module `packages/fossflow-core/src/shareLink.ts` exporting `encodeDiagramSnapshot(doc, options)` and `decodeDiagramSnapshot(payload)`:

- **Fragment prefix:** `#s=v1.<base64url>` (`v1` format tag allows clean future format evolution without legacy ambiguity).
- **Pre-encode optimization:**
  - Always prune unused `customIcons` (icons not referenced by any `item.icon` in `document.items`) before serializing.
  - Optionally strip embedded `customIcons` (`stripCustomIcons: true`), remapping affected items cleanly to `'core:server'` (or preserving icon ID fallback) so large custom-icon diagrams remain shareable.
- **Compression:** UTF-8 JSON → `CompressionStream('deflate-raw')` → URL-safe Base64 (`-` and `_`, no `=` padding).
- **Size limits:**
  - `SOFT_URL_WARNING_CHARS = 8_000` (UI displays an informational note that some chat clients may truncate very long links).
  - `MAX_ENCODED_CHARS = 32_768` (~24 KiB compressed hard cap on both encode and decode).
  - `MAX_DECOMPRESSED_BYTES = 262_144` (256 KiB hard cap enforced while reading stream chunks; stream is cancelled immediately on overflow).

### 2. Defense-in-Depth Security & Sanitization Pipeline

Every decoded snapshot MUST pass all four gates before entering `editorStore`:

1. **Byte & character bounds:** Reject payloads exceeding `MAX_ENCODED_CHARS`, malformed `base64url`, unsupported version prefixes, or decompressed streams exceeding `MAX_DECOMPRESSED_BYTES`.
2. **Strict schema validation:** Parse JSON safely (`JSON.parse`) and validate strictly with `DiagramDocumentSchema.safeParse()` (Zod v4). Reject invalid payloads with a user-visible error toast rather than partial hydration.
3. **Untrusted icon & content sanitization (`fossflow-app`):**
   - Reject or drop any `CustomIcon.url` that does not match safe image `data:image/(png|jpeg|jpg|webp|gif|svg+xml)` URLs (blocking `javascript:`, `http(s):` tracking pixels, and `data:text/html`).
   - Decode and sanitize every `data:image/svg+xml` custom icon through `DOMPurify.sanitize(..., { USE_PROFILES: { svg: true } })` before hydrating into editor state.
   - Node Markdown descriptions remain rendered via the existing `DOMPurify`-sanitized React AST renderer and XML-escaped SVG exporter.
4. **Workspace isolation (no silent overwrite / no auto-sync):**
   - Hydrating a `#s=v1....` snapshot sets `sharedSnapshotMode: true` in `editorStore`, assigns a fresh ephemeral diagram ID, disconnects any active WebSocket live-sync room, and **disables automatic persistence** to both `localStorage` and `@fossflow/server`.
   - A clean top floating banner (`Viewing shared snapshot`) offers two explicit actions:
     - **Save Copy to Workspace** — persists the diagram under a new unique ID in local/server storage, clears the URL hash via `history.replaceState`, and exits snapshot mode.
     - **Return to Workspace** (or dismiss) — clears the URL hash and restores the user's previous workspace diagram untouched.

### 3. Studio UX Integration

- Add **Share Link** section in the **Import / Export** modal (`ImportExportPanel.tsx`) with:
  - One-click **Copy Share Link** button, live character count indicator, and soft/hard size warnings.
  - Optional **"Exclude custom icons"** toggle (shown when the diagram uses custom icons) with live size recalculation.
  - Concise privacy note: *"Diagram data is compressed into the URL fragment and never uploaded to a server. Anyone with the link can view it."*
- Add **"Copy Share Link"** action to the **App Menu** (`WorkspacePanel.tsx`) and **Command Palette** (`⌘K`).

## Consequences

- **Positive:**
  - Enables instant 1-click diagram sharing in GitHub PRs, RFCs, Slack/Discord, and the GitHub Pages demo with zero backend infrastructure.
  - Zero new runtime dependencies and zero license additions (`ADR-0002` compliant).
  - Hardened against decompression bombs, XSS/SVG injection, tracking pixels, server-log leaks, and accidental workspace clobbering.
- **Tradeoffs & Risks:**
  - Very large diagrams with high-resolution embedded PNG icons cannot fit inside URL limits unless custom icons are excluded; the UI will clearly guide users to strip custom icons or export `.json`.
  - Requires `CompressionStream` / `DecompressionStream` support (universally available in modern browsers and Node 22; unsupported browsers show a clear fallback message).

## Verification

- **Unit tests (`@fossflow/core`):**
  - Round-trip encode/decode fidelity for complex diagrams (views, zones, connectors, animated flags, descriptions, custom icons).
  - Unused custom icon pruning and `stripCustomIcons` mode.
  - Rejection of invalid version tags, malformed base64url, oversized encoded strings (`>32 KiB`), crafted decompression bombs (`>256 KiB` stream abort), and schema-invalid JSON.
- **Integration & security tests (`fossflow-app`):**
  - XSS regression test verifying `<script>` / `onload=` inside a shared SVG custom icon and `javascript:` icon URLs are sanitized/stripped on hydration.
  - Workspace-isolation test verifying loading `#s=v1....` does not overwrite saved local diagrams or issue `PUT /api/diagrams/...` requests until **Save Copy** is clicked.
- **Playwright E2E test:**
  - Generate a share link from **Import / Export**, navigate a clean browser context to that URL, verify the diagram renders with the shared-snapshot banner, and verify **Save Copy** persists it cleanly.
- **Quality gates:** `npm run check`, `npm test`, `npm run build`, `npm run check:licenses`, and `npm run test:e2e`.
