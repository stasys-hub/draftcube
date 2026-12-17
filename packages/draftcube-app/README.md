<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../../docs/assets/draftcube-lockup-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="../../docs/assets/draftcube-lockup-light.svg" />
  <img alt="Draftcube" src="../../docs/assets/draftcube-lockup-dark.svg" height="44" />
</picture>

# Draftcube Editor (`draftcube-app`)

Web editor frontend for [Draftcube](../../README.md) — an AI-native, self-hostable isometric architecture diagram editor powered by `@draftcube/core`.

## Architecture & Stack

- **UI & Styling**: React 18, TypeScript, Tailwind CSS v4, Radix UI, Lucide icons, and self-hosted Roboto / Roboto Mono (`@fontsource/roboto`, `@fontsource/roboto-mono`)
- **State & Domain**: Zustand 5 store backed by `@draftcube/core` immutable commands, Zod v2 schema validation, and 100-step undo/redo history
- **Security**: `DOMPurify` sanitization for custom SVGs and rendered Markdown node descriptions
- **Bundler**: Rsbuild (`rsbuild dev`, `rsbuild build`, `rsbuild preview`)

## Editor Capabilities

- **Workspace Shell**: Collapsible floating left sidebar (`Diagrams`, `Icons & Assets`, `Layers`, `Auto-Layout & AI`, `Import/Export`, `Validation`, `Settings`), bottom tool dock, contextual right inspector, and `Cmd/Ctrl+K` command palette.
- **Isometric Canvas**: Zoom-to-cursor, Spacebar/middle-mouse pan, marquee multi-select, drag-and-drop icon placement, whole-zone dragging (`Ctrl`/`Alt` for isolated zone drag), A*-routed connectors, inline text editing, context menu actions, multi-view diagrams, and starter templates.
- **2.5D & Theme Support**: Light and dark themes plus optional 2.5D isometric tile projection for flat 2D logos (global toggle and per-icon inspector override).
- **Icons & Assets**: 18 built-in MIT isometric core icons, custom SVG upload/removal, optional curated icon packs (persisted in IndexedDB locally or `DATA_DIR/packs/` on server), and batched open-license Iconify search.
- **Import, Export & Sync**: Vector SVG, 2x PNG, JSON v1/v2 import/export, clipboard export, and live WebSocket synchronization when connected to `@draftcube/server`.

## Local Development

From the monorepo root:

```bash
npm install
npm run build:core
npm run dev
```

Or run scripts directly inside `packages/draftcube-app`:

```bash
npm start                 # Start Rsbuild dev server on http://localhost:3000
npm run build             # Build production static bundle into build/
npm run preview           # Preview production build locally
npm run typecheck         # Run strict tsc --noEmit
npm test                  # Run Vitest + Testing Library suite
npm run test:coverage     # Run Vitest with V8 coverage
```

To deploy behind a non-root subpath, set `PUBLIC_URL` during build:

```bash
PUBLIC_URL="/draftcube/" npm run build
```

## Keyboard Shortcuts

| Shortcut | Action |
| --- | --- |
| `V` / `H` / `N` / `R` / `C` / `T` | Select / Pan / Place Node / Draw Zone / Connector / Text Box tool |
| `Space + Drag` or `Middle Drag` | Pan canvas |
| `Scroll` / `Pinch` | Zoom to cursor |
| `Ctrl` / `Alt + Drag Zone` | Move zone without inner nodes |
| `⌘K` / `Ctrl+K` | Open Command Palette |
| `⌘Z` / `⇧⌘Z` | Undo / Redo |
| `⌘C` / `⌘V` / `⌘D` / `⌘A` | Copy / Paste / Duplicate / Select all |
| `Arrow Keys` | Nudge selection by 1 tile |
| `Delete` / `Backspace` | Delete selection |
| `Escape` | Cancel tool / deselect |

## License

MIT — see root [LICENSE](../../LICENSE).
