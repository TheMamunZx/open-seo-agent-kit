/**
 * Open SEO MCP Server (Phase MCP.1).
 *
 * Exposes the existing Open SEO audit pipeline:
 *   WebsiteCrawler → TechnicalSeoAuditModule → AuditEngine
 *
 * Performs exactly one crawl per tool invocation, preserves crawler SSRF and
 * DNS-rebinding protections, respects robots.txt and rate limits, forwards
 * request cancellation (`ctx.mcpReq.signal`), and returns the full serialized
 * AuditResult without raw HTML or internal crawl state.
 */

import { McpServer, fromJsonSchema } from '@modelcontextprotocol/server';
import { AuditEngine } from '@open-seo-agent-kit/core';
import type { AuditResult, AuditTarget } from '@open-seo-agent-kit/core';
import { WebsiteCrawler } from '@open-seo-agent-kit/crawler';
import type { CrawlOptions } from '@open-seo-agent-kit/crawler';
import { TechnicalSeoAuditModule } from '@open-seo-agent-kit/audits';
import type { CrawlProvider } from '@open-seo-agent-kit/audits';

/** MCP server implementation metadata. */
export const OPEN_SEO_MCP_SERVER_INFO = {
  name: 'open-seo-mcp',
  version: '0.1.0',
} as const;

/** Registered MCP tool name. */
export const OPEN_SEO_AUDIT_TOOL_NAME = 'open_seo_audit';

/** Validated input arguments for `open_seo_audit`. */
export interface OpenSeoAuditInput {
  readonly url: string;
  readonly maxPages?: number;
  readonly maxDepth?: number;
}

/**
 * JSON Schema (Draft 2020-12) for `open_seo_audit`.
 * Passed through the SDK's `fromJsonSchema` helper so no extra schema package
 * is needed while rejecting unknown fields and invalid numeric bounds.
 */
export const OPEN_SEO_AUDIT_INPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['url'],
  properties: {
    url: {
      type: 'string',
      minLength: 1,
      description:
        'Absolute HTTP or HTTPS URL of the website to crawl and audit (for example, "https://example.com"). Private, loopback, and local network addresses are blocked by default SSRF protections.',
    },
    maxPages: {
      type: 'integer',
      minimum: 1,
      description:
        'Optional positive integer limiting the maximum number of pages to crawl (crawler default: 100, hard limit: 5000).',
    },
    maxDepth: {
      type: 'integer',
      minimum: 0,
      description:
        'Optional non-negative integer limiting the maximum crawl depth from the seed URL (crawler default: 3, hard limit: 20).',
    },
  },
} as const;

/** Dependencies/options for creating an Open SEO MCP server instance. */
export interface CreateOpenSeoMcpServerOptions {
  /** Override the crawler provider (for deterministic tests; defaults to WebsiteCrawler). */
  readonly crawler?: CrawlProvider;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Validate the input URL string for HTTP(S) protocol and structural validity.
 * Returns the parsed URL or an error message.
 */
function validateHttpUrl(rawUrl: string): { readonly ok: true; readonly url: URL } | { readonly ok: false; readonly message: string } {
  if (rawUrl.trim() === '') {
    return { ok: false, message: 'Invalid URL: url must be a non-empty http(s) URL.' };
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, message: `Invalid URL "${rawUrl}". Provide an absolute http(s) URL.` };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      ok: false,
      message: `Unsupported protocol "${parsed.protocol}". Only http and https are supported.`,
    };
  }
  return { ok: true, url: parsed };
}

/**
 * Serialize an AuditResult to JSON while expanding Error instances to
 * `{ name, message }` so module error details are preserved.
 */
export function serializeAuditResultJson(result: AuditResult): string {
  const replacer = (_key: string, value: unknown): unknown => {
    if (value instanceof Error) {
      return { name: value.name, message: value.message };
    }
    return value;
  };
  return JSON.stringify(result, replacer, 2);
}

/**
 * Create a configured `McpServer` instance with `open_seo_audit` registered.
 * A fresh instance should be created per connection (or via `serveStdio` factory).
 */
export function createOpenSeoMcpServer(options: CreateOpenSeoMcpServerOptions = {}): McpServer {
  const server = new McpServer(OPEN_SEO_MCP_SERVER_INFO, {
    capabilities: { tools: {} },
  });

  const inputSchema = fromJsonSchema<OpenSeoAuditInput>(OPEN_SEO_AUDIT_INPUT_SCHEMA);

  server.registerTool(
    OPEN_SEO_AUDIT_TOOL_NAME,
    {
      title: 'Open SEO Website Audit',
      description:
        'Perform a read-only crawl and SEO audit of a public HTTP/HTTPS website, returning the full AuditResult JSON with findings, severities, measurement states, evidence, and recommendations. Crawls external websites while enforcing built-in SSRF, DNS-rebinding, robots.txt, and rate-limit protections.',
      inputSchema,
      annotations: {
        title: 'Open SEO Website Audit',
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async (args, ctx) => {
      const urlCheck = validateHttpUrl(args.url);
      if (!urlCheck.ok) {
        return {
          isError: true,
          content: [{ type: 'text', text: urlCheck.message }],
        };
      }

      if (args.maxPages !== undefined && (!Number.isSafeInteger(args.maxPages) || args.maxPages < 1)) {
        return {
          isError: true,
          content: [{ type: 'text', text: `Invalid maxPages "${String(args.maxPages)}": must be a positive integer.` }],
        };
      }

      if (args.maxDepth !== undefined && (!Number.isSafeInteger(args.maxDepth) || args.maxDepth < 0)) {
        return {
          isError: true,
          content: [{ type: 'text', text: `Invalid maxDepth "${String(args.maxDepth)}": must be a non-negative integer.` }],
        };
      }

      const target: AuditTarget = {
        url: args.url,
        domain: urlCheck.url.hostname,
      };

      const crawlOptions: CrawlOptions = {
        ...(args.maxPages !== undefined ? { maxPages: args.maxPages } : {}),
        ...(args.maxDepth !== undefined ? { maxDepth: args.maxDepth } : {}),
      };

      const crawler: CrawlProvider = options.crawler ?? new WebsiteCrawler();
      const engine = new AuditEngine();
      engine.register(new TechnicalSeoAuditModule(crawler, { crawlOptions }));

      let result: AuditResult;
      try {
        result = await engine.execute(target, ctx.mcpReq.signal);
      } catch (error) {
        return {
          isError: true,
          content: [{ type: 'text', text: `Audit failed: ${errorMessage(error)}` }],
        };
      }

      const failedModules = result.modules.filter((m) => m.status === 'failed');
      if (result.status === 'failed' || failedModules.length > 0) {
        const failureDetails = failedModules
          .map((m) => (m.error ? `${m.module}: ${m.error.message}` : `${m.module}: failed`))
          .join('; ');
        return {
          isError: true,
          content: [
            {
              type: 'text',
              text:
                failureDetails !== ''
                  ? `Audit failed (${failureDetails})`
                  : `Audit failed with status "${result.status}".`,
            },
          ],
        };
      }

      return {
        content: [
          {
            type: 'text',
            text: serializeAuditResultJson(result),
          },
        ],
      };
    }
  );

  return server;
}
