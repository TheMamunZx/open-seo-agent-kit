# @open-seo-agent-kit/mcp

Model Context Protocol (MCP) server for Open SEO, exposing website SEO audits to MCP-compatible agents over **stdio**.

## Installation

```bash
npm install @open-seo-agent-kit/mcp
# or install globally to get the `open-seo-mcp` command:
npm install -g @open-seo-agent-kit/mcp
```

Requires Node.js >= 26.0.0.

## Purpose and tool

The server wires the read-only pipeline `WebsiteCrawler → TechnicalSeoAuditModule → AuditEngine` and exposes a single tool:

- **`open_seo_audit`** — performs a read-only crawl and SEO audit of a public HTTP/HTTPS website and returns the serialized `AuditResult` JSON (status, findings, severities, measurement states, evidence, recommendations).

### Tool arguments

| Argument | Type | Required | Description |
|---|---|---|---|
| `url` | string | yes | Absolute HTTP(S) URL to audit. Private/loopback/local addresses are blocked by SSRF protection. |
| `maxPages` | integer >= 1 | no | Maximum pages to crawl. |
| `maxDepth` | integer >= 0 | no | Maximum crawl depth from the seed URL. |

Unknown arguments are rejected.

## Configuration

The server runs over **stdio** and uses the real entry point `dist/main.js`:

```json
{
  "mcpServers": {
    "open-seo": {
      "command": "node",
      "args": ["/absolute/path/to/node_modules/@open-seo-agent-kit/mcp/dist/main.js"]
    }
  }
}
```

When installed globally, use `"command": "open-seo-mcp"` with `"args": []`.

`stdout` is reserved exclusively for MCP JSON-RPC messages; startup and diagnostic logs are written to `stderr`.

## Repository

Part of [open-seo-agent-kit](https://github.com/TheMamunZx/open-seo-agent-kit). Licensed under MIT.
