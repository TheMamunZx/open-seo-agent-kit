# Open SEO Agent Kit

Universal, agent-agnostic SEO, GEO, and AEO toolkit for auditing websites over CLI, MCP, and portable Agent Skills.

[![npm version](https://img.shields.io/npm/v/@open-seo-agent-kit/cli.svg)](https://www.npmjs.com/package/@open-seo-agent-kit/cli)
[![CI](https://github.com/TheMamunZx/open-seo-agent-kit/actions/workflows/ci.yml/badge.svg)](https://github.com/TheMamunZx/open-seo-agent-kit/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Node.js >=26](https://img.shields.io/badge/node-%3E%3D26-brightgreen.svg)](package.json)

## Quick Start

### CLI (`@open-seo-agent-kit/cli`)

```bash
npm install -g @open-seo-agent-kit/cli

open-seo audit https://example.com
open-seo audit https://example.com --max-pages 20 --max-depth 3
open-seo audit https://example.com --json --output report.json
```

Or run without a global install:

```bash
npx @open-seo-agent-kit/cli audit https://example.com
```

Exit codes: `0` audit completed (findings may still be present), `1` crawl/audit failure or cancellation, `2` invalid arguments.

### MCP Server (`@open-seo-agent-kit/mcp`)

Runs over `stdio` using `@modelcontextprotocol/server` v2 and exposes the read-only `open_seo_audit` tool (`url` required; optional `maxPages` and `maxDepth`).

```bash
npm install -g @open-seo-agent-kit/mcp
```

Add to your MCP client configuration:

```json
{
  "mcpServers": {
    "open-seo": {
      "command": "open-seo-mcp",
      "args": []
    }
  }
}
```

Or invoke via `npx`:

```json
{
  "mcpServers": {
    "open-seo": {
      "command": "npx",
      "args": ["-y", "@open-seo-agent-kit/mcp"]
    }
  }
}
```

### Agent Skill Installer (from source)

Copies `skills/open-seo-audit/` into supported agent project or user skill directories (deduplicating shared paths automatically).

```bash
node scripts/install-skill.mjs --list-agents
node scripts/install-skill.mjs --agent codex --scope project
node scripts/install-skill.mjs --agent claude --scope user
node scripts/install-skill.mjs --agent all --scope project
```

### MCP Auto-Configurator (from source)

Build first so `packages/mcp/dist/main.js` exists, then register `@open-seo-agent-kit/mcp` without altering unrelated MCP servers or skill files.

```bash
npm install && npm run build
node scripts/configure-mcp.mjs --list-agents
node scripts/configure-mcp.mjs --agent claude --scope project --dry-run
node scripts/configure-mcp.mjs --agent claude --scope project
node scripts/configure-mcp.mjs --agent all --scope project
```

Agents requiring TOML, YAML, Bash-like scripts, or extensions (`codex`, `vibe`, `goose`, `crush`, `pi`) are reported with manual setup commands rather than edited automatically.

## Packages

All five packages are published on npm at version `0.1.0` and require Node.js `>=26.0.0`.

| Package | Version | Purpose |
| --- | --- | --- |
| [`@open-seo-agent-kit/core`](https://www.npmjs.com/package/@open-seo-agent-kit/core) | `0.1.0` | Shared types, measurement model, finding model, and pluggable audit engine |
| [`@open-seo-agent-kit/crawler`](https://www.npmjs.com/package/@open-seo-agent-kit/crawler) | `0.1.0` | Secure HTTP transport, SSRF/DNS-rebinding protection, BFS crawler, and bounded document signals |
| [`@open-seo-agent-kit/audits`](https://www.npmjs.com/package/@open-seo-agent-kit/audits) | `0.1.0` | Technical SEO, on-page/editorial, content quality, performance, structured data, GEO, and AEO audit modules |
| [`@open-seo-agent-kit/cli`](https://www.npmjs.com/package/@open-seo-agent-kit/cli) | `0.1.0` | Terminal CLI (`open-seo`) running the read-only audit pipeline with text and JSON reports |
| [`@open-seo-agent-kit/mcp`](https://www.npmjs.com/package/@open-seo-agent-kit/mcp) | `0.1.0` | Stdio MCP server (`open-seo-mcp`) exposing the `open_seo_audit` tool |

## Capabilities

Auditing is read-only by default, performs a single crawl per audit, and reports explicit measurement states (`measured`, `estimated`, `notMeasured`, `unavailable`) without fabricating scores or hiding missing data.

- **Technical SEO**: availability, indexability, canonicals, metadata, headings, redirects, HTTPS, browser security headers, TLS observations, mobile viewport signals, sitemap consistency, internal link health, and URL variants.
- **On-page & Editorial Transparency**: content region extraction (`main` / `article` / `role=main` / `body` fallback), headings, image alt attributes, link text, content integrity/repetition/structure, authorship, publisher metadata, external sources, and date signals.
- **Performance Intelligence**: optional Google CrUX field data and PageSpeed Insights Lighthouse lab data (strictly separated; requires `OPEN_SEO_GOOGLE_API_KEY` when enabled).
- **Structured Data**: bounded JSON-LD, Microdata, and RDFa extraction; offline **Schema.org 30.1** vocabulary registry (1,016 types, 1,694 properties, 81 enumeration types, 545 values); offline Google Feature Registry with **14/25 validators implemented** (Article, Breadcrumb, Discussion Forum, Employer Aggregate Rating, Event, JobPosting, LocalBusiness, Product [Snippet, Merchant Listing, Variants], Profile Page, Q&A, Recipe, Review Snippet, Software App, and Video).
- **GEO (Generative Engine Optimization)**: `robots.txt` accessibility, RFC 9309 evaluation of AI crawler tokens (`OAI-SearchBot`, `Claude-SearchBot`, `PerplexityBot`, `Googlebot`, `GPTBot`, `ClaudeBot`, `Google-Extended`, `Claude-User`, `Perplexity-User`), content extractability, and attribution signals.
- **AEO (Answer Engine Optimization)**: question/answer heading and `<details>`/`<summary>` structure, same-scope `FAQPage`/`QAPage` content alignment, and direct-answer section observations.
- **Agent Skills**: canonical `skills/open-seo-audit/SKILL.md` with installer support across **25 agents** (deduplicated to 6 project / 6 user destinations).
- **MCP Integration**: automated JSON configuration for **20 MCP targets** (16 project / 19 user) plus manual setup output for 5 non-JSON targets.

See [docs/REFERENCE.md](docs/REFERENCE.md) for the full rule catalog, validator details, security guarantees, crawl limits, and internal API exports.

## Status

- **Release**: `v0.1.0` — all 5 `@open-seo-agent-kit/*` packages published to npm.
- **Tests**: 1,439 passing tests across 55 test files.
- **Security**: deny-by-default IANA IP classification, DNS-pinned sockets against rebinding, manual redirect validation, TLS verification, and bounded compressed/decompressed body limits.
- **Primary agent invocation convention**: `website.com/open-seo` (only Codex has a completed end-to-end runtime verification test).

## Documentation

- [Technical Reference](docs/REFERENCE.md) — detailed structured data validators, GEO/AEO/on-page/technical rules, crawler defaults/limits, and core API types
- [Architecture](docs/ARCHITECTURE.md) — package boundaries and system design
- [Roadmap](docs/ROADMAP.md) — phase plan and upcoming capabilities
- [Security](docs/SECURITY.md) — SSRF, DNS rebinding, redirect, TLS, and resource-limit design
- [Agent Compatibility](docs/agent-compatibility.md) — 28-agent research registry, skill paths, and caveats
- [MCP Compatibility](docs/mcp-compatibility.md) — MCP client schemas, automated targets, and manual setup examples
- [ADR-0001](docs/DECISIONS/ADR-0001.md) — governing architectural decision record
- [Schema.org Vocabulary Notice](NOTICE-vocabulary.md) — CC BY-SA 3.0 attribution for snapshotted vocabulary data

## License & Contributing

Licensed under the [MIT License](LICENSE). Schema.org vocabulary data under `data/schemaorg/30.1/` is licensed under CC BY-SA 3.0 (see [NOTICE-vocabulary.md](NOTICE-vocabulary.md)).

To contribute, review [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and [docs/DECISIONS/ADR-0001.md](docs/DECISIONS/ADR-0001.md), then run verification before opening a pull request:

```bash
npm ci
npm run typecheck
npm run build
npm test
```
