# AGENTS.md

Engineering standards, workflow rules, and architecture governance for this repository. Every contributor and AI coding agent must follow these rules.

## Core Principles

- **KISS and SOLID.** Prefer simple, well-separated modules with clear responsibilities over clever abstractions.
- **Smallest complete change.** Solve the whole task with the least new code. Take the first option that works cleanly:
  1. Skip features, options, wrappers, config knobs, and "for later" abstractions nobody asked for.
  2. Reuse helpers, components, services, and patterns already in this codebase.
  3. Use standard library or platform features unless the project already has its own component.
  4. Use an already-installed dependency before writing or adding anything new.
  5. Otherwise write the minimum readable code that handles the task and its edge cases.
- **Readable over compact.** The shortest readable diff wins once you know everything it must touch. A dense one-liner or nested ternary that needs decoding is not short. Deletion beats addition.
- **No backwards-compatibility tax unless required.** When refactoring internal modules or v2 schemas, optimize for clean design rather than carrying legacy shims.
- **Self-hostable by design.** Features must work cleanly in local development and self-hosted Docker deployments without external SaaS dependencies.

## Scope, Bug Fixes, and Shortcuts

- **Map scope before editing.** Read the task and the code it touches. List every caller, test, fixture, config, and export affected, and check what could break for users (data loss, exposure, broken callers). Finish every part the task needs; leave unrequested extras out.
- **Fix root causes once.** Before editing a bug fix, grep every caller of the touched function, then fix the root cause in the shared code instead of patching one call site.
- **Preserve safety on refactors.** Code you move or merge keeps its validation and error handling. Between options of equal size, pick the one correct on edge cases.
- **Mark known shortcuts.** A shortcut with a known limit gets a one-line comment in the form `shortcut: <the limit>, <when to upgrade>`.
- **Never cut corners on:** validation at trust boundaries, error handling that prevents data loss, security, accessibility, or anything the maintainer explicitly asked for.

## Decision Gatekeeping (ADRs)

All architectural, design, dependency, schema, licensing, and UI framework decisions are gatekept by the repository maintainer.

- Before implementing any significant architectural or design change, create a draft Architecture Decision Record in `docs/adr/NNNN-short-title.md` with `Status: Proposed` and add it to `docs/adr/README.md`.
- Do not begin implementation of a proposed ADR until the maintainer explicitly marks it `Accepted`.
- Never silently swap core libraries, change the public diagram schema, alter licenses, or modify the deployment model without an approved ADR.

## Branching, Commits, and Releases

- **Feature branches only.** Never commit feature work or fixes directly to `main`. Every feature, bug fix, refactor, or chore gets its own branch (`feat/<slug>`, `fix/<slug>`, `chore/<slug>`, `docs/<slug>`, `refactor/<slug>`).
- **Conventional Commits.** Use `feat:`, `fix:`, `refactor:`, `test:`, `docs:`, `chore:`, `perf:`, `ci:`, and `build:` prefixes. Mark breaking changes with `!` or a `BREAKING CHANGE:` footer.
- **Digestible commits.** Split large changes into logical, independently compilable commits so `git bisect` and code review remain straightforward.
- **Semantic Versioning.** Releases follow SemVer (`MAJOR.MINOR.PATCH`), driven by Conventional Commits.

## Code Documentation and Comments

- **Docstrings (TSDoc).** Document public functions, hooks, classes, schemas, and exported types using concise TSDoc (`/** ... */`) describing purpose, parameters, return values, and thrown errors where relevant. Skip boilerplate docstrings on small, self-explanatory internal helpers.
- **Comments explain why, not what.** Do not comment obvious or trivial code. Write concise one-line comments only for non-obvious invariants, coordinate math, performance constraints, or workarounds for external bugs.
- **No noisy filler.** Avoid redundant section banners, stale TODOs without context, and commented-out dead code.

## Testing and Quality Gates

The goal of tests is to verify **functionality, invariants, and correctness**, not to inflate line-coverage percentages with shallow assertions. New non-trivial logic (branches, loops, parsers, security, or new scripts) needs a focused test; trivial edits do not need shallow tests.

- **Unit tests** cover pure domain logic, isometric geometry, pathfinding, schema validation, and store reducers.
- **Integration tests** cover interaction state machines (cursor, drag, pan, rectangle draw/resize, connector workflows) and React hooks/components.
- **Regression tests** must be added for every confirmed bug fix so the bug cannot silently return.
- **Browser E2E tests** (Playwright) cover critical end-to-end canvas workflows, custom icon import, undo/redo, and export/import round-trips.

Before opening a pull request or marking work complete, verify all applicable checks pass locally:

1. Type checking (`tsc --noEmit` with strict settings).
2. Linting and formatting (`npm run check:lint`, Biome).
3. Unit, integration, and coverage tests (`npm test`).
4. Full monorepo build (`npm run build`).
5. License and security checks in CI (SPDX allowlist and dependency audit).

## Dependencies, Licensing, and Security

- **Prefer permissive OSI-approved licenses** (MIT, Apache-2.0, BSD-2-Clause, BSD-3-Clause, ISC, 0BSD, CC0-1.0). Never introduce proprietary, "no-charge", or copyleft (GPL/AGPL/SSPL) runtime dependencies.
- **Minimize dependency weight.** Do not add a package for trivial helpers that can be written cleanly and tested in a few dozen lines of TypeScript.
- **Sanitize untrusted input.** Sanitize imported SVGs and rendered Markdown/HTML to prevent XSS. Validate all API and MCP payloads with Zod schemas.
- **Preserve upstream attribution.** Keep original MIT notices intact in `LICENSE`.

## Agent Working Rules

- Read relevant files and existing ADRs before proposing or editing code.
- If `WRITING.md` exists locally in the repository root, follow it for all prose, docs, README edits, and commit messages.
- Keep user untracked working files (such as local diagrams or custom icon folders) out of commits unless explicitly asked.
- Never push to remote or delete branches unless explicitly asked by the maintainer.
- When blocked or facing an open design choice, surface the options clearly and wait for the maintainer's decision instead of guessing.
- End coding replies with one or two lines stating what was skipped or not checked, and any risk the maintainer should know.
