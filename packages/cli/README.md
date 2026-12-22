# @open-seo-agent-kit/cli

Command-line interface for running Open SEO website audits from a terminal.

## Installation

```bash
npm install -g @open-seo-agent-kit/cli
# or run from a project install:
npx open-seo --help
```

Requires Node.js >= 26.0.0. The command is `open-seo`.

## Commands and options

```
open-seo audit <url> [options]
open-seo --help
```

| Option | Description |
|---|---|
| `--max-pages <n>` | Maximum pages to crawl (positive integer). |
| `--max-depth <n>` | Maximum crawl depth (non-negative integer). |
| `--json` | Output the raw `AuditResult` as JSON. |
| `--output, -o <file>` | Write the report to a file instead of stdout. |
| `--help, -h` | Show help. |

## Examples

```bash
open-seo audit https://example.com
open-seo audit https://example.com --max-pages 20 --max-depth 3
open-seo audit https://example.com --json
open-seo audit https://example.com --json --output report.json
```

`--json` emits the raw `AuditResult`; without it, a readable text report is grouped by severity with rule id, affected URL, measurement state and recommendation. Findings do not by themselves fail the process.

## Exit codes

| Code | Meaning |
|---|---|
| `0` | Audit completed (findings may still be present). |
| `1` | Crawl/audit execution failure, cancellation, or output write failure. |
| `2` | Invalid arguments or unsupported command. |

Auditing is read-only by default and keeps the crawler's SSRF, DNS-rebinding, robots.txt and rate-limit protections enabled.

## Repository

Part of [open-seo-agent-kit](https://github.com/TheMamunZx/open-seo-agent-kit). Licensed under MIT.
