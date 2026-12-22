# Contributing to Open SEO Agent Kit

Thanks for helping improve Open SEO Agent Kit.

## Prerequisites

- Node.js `>=26.0.0`
- npm (workspaces monorepo)

## Local Setup

```bash
npm ci
npm run build
npm run typecheck
npm test
```

Run `npm run build` before `npm run typecheck` on a fresh checkout so workspace `.d.ts` files exist in `dist/`.

## Architecture & Conventions

- Keep auditing read-only by default and preserve all crawler safety controls (IANA IP classification, DNS pinning, manual redirect checks, TLS verification, and body size limits).
- Never invent measurements or convert missing/unavailable data into zero or passing states; use the explicit `MeasurementState` union (`measured`, `estimated`, `notMeasured`, `unavailable`).
- Keep SEO/GEO/AEO logic inside `@open-seo-agent-kit/*` packages rather than skill or plugin adapters.
- Review [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/SECURITY.md](docs/SECURITY.md), and [docs/DECISIONS/ADR-0001.md](docs/DECISIONS/ADR-0001.md) before proposing structural changes.

## Pull Request Checklist

- Changes are focused and follow existing package boundaries.
- New or changed behavior includes focused Vitest tests.
- `npm run build`, `npm run typecheck`, and `npm test` all pass.
- Docs or reference files are updated if public APIs, CLI flags, MCP schemas, or rules changed.
- No secrets, tokens, or unapproved external network dependencies are introduced.
