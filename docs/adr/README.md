# Architecture Decision Log

This directory tracks all significant architectural, tooling, licensing, UI, and AI-integration decisions for this repository.

## Governance Rules

1. Every significant design or architecture decision starts as a `Proposed` ADR in this folder.
2. Implementation does not begin until the maintainer reviews and approves the ADR (`Status: Accepted`).
3. Decisions are immutable once accepted. To revise a decision, add a new ADR that supersedes the old one and update the status column below.

## Decision Index

| ID | Title | Status | Date |
|---|---|---|---|
| [ADR-0001](./0001-tooling-and-quality-gates.md) | Tooling, Testing, and CI/CD Quality Gates | Accepted | 2026-12-10 |
| [ADR-0002](./0002-licensing-dependencies-and-security.md) | Licensing, Dependency Pruning, and Security Hygiene | Accepted | 2026-12-10 |
| [ADR-0003](./0003-monorepo-architecture-and-self-hosting.md) | Monorepo Layering, Runtime Language, and Self-Hosting | Accepted | 2026-12-10 |
| [ADR-0004](./0004-ui-ux-and-canvas-remap.md) | UI/UX Overhaul, Canvas Controls, and Native SVG Export | Accepted | 2026-12-10 |
| [ADR-0005](./0005-ai-native-core-and-mcp-server.md) | AI-Native Core Model and Native MCP Server | Accepted | 2026-12-10 |
| [ADR-0006](./0006-optional-icon-packs-and-typography.md) | Optional Icon Pack Architecture and Self-Hosted Typography | Accepted | 2026-12-10 |
| [ADR-0007](./0007-connector-label-position-and-icon-scale.md) | Connector Label Position and Icon Scaling | Accepted | 2026-12-13 |
| [ADR-0008](./0008-animated-connectors-and-presentation-mode.md) | Animated Connectors and Step-Through Presentation Mode | Accepted | 2026-12-15 |
| [ADR-0009](./0009-unified-left-panel-and-visual-language.md) | Unified Left Workspace Panel and Floating HUD Visual Language | Accepted | 2026-12-16 |
| [ADR-0010](./0010-shareable-url-snapshot-links.md) | Shareable URL Snapshot Links | Proposed | 2026-12-16 |
| [ADR-0011](./0011-container-and-kubernetes-importers.md) | Container and Kubernetes Infrastructure Importers | Accepted | 2026-12-16 |
| [ADR-0012](./0012-mermaid-isometric-import-and-export.md) | Mermaid Isometric Importer and Exporter | Proposed | 2026-12-17 |
| [ADR-0013](./0013-hierarchical-drill-down-views.md) | Hierarchical Drill-Down Views (Zoom-In / Zoom-Out) | Accepted | 2026-12-17 |
| [ADR-0014](./0014-rebrand-and-decouple-to-draftcube.md) | Rebrand and Decouple to Draftcube | Accepted | 2026-12-17 |
| [ADR-0015](./0015-network-zones-and-link-layers.md) | Network Zones, Node IP Metadata, Link Categories, and Overlay Dots | Accepted | 2026-12-20 |
| [ADR-0016](./0016-mcp-png-export-for-visual-verification.md) | Optional MCP PNG Export (`export_png`) for Agent Visual Verification | Accepted | 2026-12-28 |

## Creating a New ADR

Copy [template.md](./template.md) to `docs/adr/NNNN-short-kebab-title.md`, fill in the sections concisely, and add a row to the table above.
