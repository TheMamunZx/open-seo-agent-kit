/**
 * Open SEO MCP Server tests (Phase MCP.1).
 *
 * Uses @modelcontextprotocol/client with InMemoryTransport and the existing
 * local fixture server + test-only crawler authorization pattern so production
 * SSRF protections stay completely intact.
 */
import { describe, it, expect } from 'vitest';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import type { AuditResult } from '@open-seo-agent-kit/core';
import type { CrawlOptions, CrawlResult } from '@open-seo-agent-kit/crawler';
import { WebsiteCrawler } from '@open-seo-agent-kit/crawler';
import {
  OPEN_SEO_AUDIT_TOOL_NAME,
  OPEN_SEO_MCP_SERVER_INFO,
  createOpenSeoMcpServer,
} from '../src/server.js';
import type { CreateOpenSeoMcpServerOptions } from '../src/server.js';
import { page, crawl, signals } from '../../audits/test/technical/helpers.js';

async function connectTestClient(options: CreateOpenSeoMcpServerOptions = {}) {
  const server = createOpenSeoMcpServer(options);
  const client = new Client({ name: 'open-seo-mcp-test-client', version: '0.1.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  return {
    server,
    client,
    close: async () => {
      await Promise.all([client.close(), server.close()]);
    },
  };
}

function getTextContent(result: { content: Array<{ type: string; text?: string }> }): string {
  const first = result.content[0];
  if (!first || first.type !== 'text' || typeof first.text !== 'string') {
    throw new Error('Expected single text content item in MCP tool response.');
  }
  return first.text;
}

describe('createOpenSeoMcpServer', () => {
  it('initializes, advertises only open_seo_audit, and exposes schema and annotations', async () => {
    const conn = await connectTestClient();
    try {
      expect(conn.client.getServerVersion()).toEqual(OPEN_SEO_MCP_SERVER_INFO);

      const caps = conn.client.getServerCapabilities();
      expect(caps?.tools).toBeDefined();
      expect(caps?.resources).toBeUndefined();
      expect(caps?.prompts).toBeUndefined();

      const { tools } = await conn.client.listTools();
      expect(tools).toHaveLength(1);

      const tool = tools[0]!;
      expect(tool.name).toBe(OPEN_SEO_AUDIT_TOOL_NAME);
      expect(tool.description).toContain('read-only');
      expect(tool.annotations).toMatchObject({
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: true,
      });

      const schema = tool.inputSchema as {
        type: string;
        additionalProperties: boolean;
        required: string[];
        properties: Record<string, { type: string; minimum?: number; minLength?: number }>;
      };
      expect(schema.type).toBe('object');
      expect(schema.additionalProperties).toBe(false);
      expect(schema.required).toEqual(['url']);
      expect(schema.properties.url?.type).toBe('string');
      expect(schema.properties.url?.minLength).toBe(1);
      expect(schema.properties.maxPages?.type).toBe('integer');
      expect(schema.properties.maxPages?.minimum).toBe(1);
      expect(schema.properties.maxDepth?.type).toBe('integer');
      expect(schema.properties.maxDepth?.minimum).toBe(0);
    } finally {
      await conn.close();
    }
  });

  it('rejects missing, empty, invalid, and non-HTTP/HTTPS URLs', async () => {
    const conn = await connectTestClient();
    try {
      const missingRes = await conn.client.callTool({ name: OPEN_SEO_AUDIT_TOOL_NAME, arguments: {} });
      expect(missingRes.isError).toBe(true);
      expect(getTextContent(missingRes)).toContain("required property 'url'");

      const emptyRes = await conn.client.callTool({ name: OPEN_SEO_AUDIT_TOOL_NAME, arguments: { url: '' } });
      expect(emptyRes.isError).toBe(true);
      expect(getTextContent(emptyRes)).toContain('Input validation error');

      const whitespaceRes = await conn.client.callTool({
        name: OPEN_SEO_AUDIT_TOOL_NAME,
        arguments: { url: '   ' },
      });
      expect(whitespaceRes.isError).toBe(true);
      expect(getTextContent(whitespaceRes)).toContain('Invalid URL');

      const badUrlRes = await conn.client.callTool({
        name: OPEN_SEO_AUDIT_TOOL_NAME,
        arguments: { url: 'not a valid url' },
      });
      expect(badUrlRes.isError).toBe(true);
      expect(getTextContent(badUrlRes)).toContain('Invalid URL');

      const ftpRes = await conn.client.callTool({
        name: OPEN_SEO_AUDIT_TOOL_NAME,
        arguments: { url: 'ftp://example.com' },
      });
      expect(ftpRes.isError).toBe(true);
      expect(getTextContent(ftpRes)).toContain('Unsupported protocol');
    } finally {
      await conn.close();
    }
  });

  it('rejects invalid maxPages, maxDepth, and unknown input properties', async () => {
    const conn = await connectTestClient();
    try {
      for (const badArgs of [
        { url: 'https://example.com', maxPages: 0 },
        { url: 'https://example.com', maxPages: -1 },
        { url: 'https://example.com', maxPages: 1.5 },
        { url: 'https://example.com', maxPages: '5' },
        { url: 'https://example.com', maxDepth: -1 },
        { url: 'https://example.com', maxDepth: 2.5 },
        { url: 'https://example.com', maxDepth: '1' },
        { url: 'https://example.com', unknownOption: true },
      ]) {
        const res = await conn.client.callTool({ name: OPEN_SEO_AUDIT_TOOL_NAME, arguments: badArgs });
        expect(res.isError).toBe(true);
        expect(getTextContent(res)).toContain('Input validation error');
      }
    } finally {
      await conn.close();
    }
  });

  it('runs the real audit pipeline against a local fixture server and preserves AuditResult JSON', async () => {
    const server = createServer((req, res) => {
      if (req.url === '/robots.txt') {
        res.writeHead(404);
        res.end();
        return;
      }
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end('<!doctype html><html><head></head><body><h1>Fixture without title</h1></body></html>');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const port = (server.address() as AddressInfo).port;

    let crawlCount = 0;
    const seenOptions: CrawlOptions[] = [];

    // Explicit test-only authorization; production SSRF protections remain intact.
    const crawler = {
      async crawl(target: string, options?: CrawlOptions): Promise<CrawlResult> {
        crawlCount += 1;
        seenOptions.push(options ?? {});
        return new WebsiteCrawler().crawl(target, {
          ...options,
          clientOptions: {
            urlPolicy: { allowedPorts: new Set([port]) },
            authorizedTargets: [{ hostname: 'localhost', addresses: ['127.0.0.1'] }],
            resolver: async () => ['127.0.0.1'],
          },
        });
      },
    };

    const conn = await connectTestClient({ crawler });
    try {
      const targetUrl = `http://localhost:${port}/`;
      const res = await conn.client.callTool({
        name: OPEN_SEO_AUDIT_TOOL_NAME,
        arguments: { url: targetUrl, maxPages: 1, maxDepth: 0 },
      });

      expect(res.isError).not.toBe(true);
      expect(crawlCount).toBe(1);
      expect(seenOptions[0]?.maxPages).toBe(1);
      expect(seenOptions[0]?.maxDepth).toBe(0);

      const jsonText = getTextContent(res);
      expect(jsonText).not.toContain('<h1>Fixture without title</h1>');

      const parsed = JSON.parse(jsonText) as AuditResult;
      expect(parsed.status).toBe('completed');
      expect(parsed.target.url).toBe(targetUrl);
      expect(typeof parsed.durationMs).toBe('number');
      expect(parsed.modules).toHaveLength(1);
      expect(parsed.modules[0]?.module).toBe('technical-seo');
      expect(parsed.findings.length).toBeGreaterThan(0);

      const missingTitle = parsed.findings.find((f) => f.rule === 'missing-title');
      expect(missingTitle).toBeDefined();
      expect(missingTitle?.severity).toBeDefined();
      expect(missingTitle?.measurementState.kind).toBe('measured');
      expect(missingTitle?.evidence?.sourceUrl).toBe(targetUrl);
      expect(missingTitle?.recommendation.trim().length).toBeGreaterThan(0);
    } finally {
      await conn.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('forwards maxPages/maxDepth only when explicitly provided', async () => {
    const recordedOptions: CrawlOptions[] = [];
    const crawler = {
      async crawl(_target: string, options?: CrawlOptions): Promise<CrawlResult> {
        recordedOptions.push(options ?? {});
        return crawl([page({ requestedUrl: 'https://example.com/', finalUrl: 'https://example.com/', documentSignals: signals({}) })]);
      },
    };

    const conn = await connectTestClient({ crawler });
    try {
      await conn.client.callTool({
        name: OPEN_SEO_AUDIT_TOOL_NAME,
        arguments: { url: 'https://example.com/' },
      });
      expect(recordedOptions[0]).toBeDefined();
      expect('maxPages' in recordedOptions[0]!).toBe(false);
      expect('maxDepth' in recordedOptions[0]!).toBe(false);
    } finally {
      await conn.close();
    }
  });

  it('returns an MCP tool error on crawl failure without crashing the server', async () => {
    let shouldFail = true;
    const crawler = {
      async crawl(): Promise<CrawlResult> {
        if (shouldFail) {
          throw new Error('simulated crawl failure');
        }
        return crawl([page({ requestedUrl: 'https://example.com/', finalUrl: 'https://example.com/' })]);
      },
    };

    const conn = await connectTestClient({ crawler });
    try {
      const failRes = await conn.client.callTool({
        name: OPEN_SEO_AUDIT_TOOL_NAME,
        arguments: { url: 'https://example.com/' },
      });
      expect(failRes.isError).toBe(true);
      expect(getTextContent(failRes)).toContain('simulated crawl failure');

      // Server remains healthy for subsequent calls.
      shouldFail = false;
      const okRes = await conn.client.callTool({
        name: OPEN_SEO_AUDIT_TOOL_NAME,
        arguments: { url: 'https://example.com/' },
      });
      expect(okRes.isError).not.toBe(true);
      const parsed = JSON.parse(getTextContent(okRes)) as AuditResult;
      expect(parsed.status).toBe('completed');
    } finally {
      await conn.close();
    }
  });

  it('propagates request cancellation signal to the crawler', async () => {
    let observedSignal: AbortSignal | undefined;
    let crawlStarted!: () => void;
    const startedPromise = new Promise<void>((resolve) => {
      crawlStarted = resolve;
    });

    const crawler = {
      async crawl(_target: string, options?: CrawlOptions): Promise<CrawlResult> {
        observedSignal = options?.signal;
        crawlStarted();
        return await new Promise<CrawlResult>((_resolve, reject) => {
          if (observedSignal?.aborted) {
            const err = new Error('aborted');
            err.name = 'AbortError';
            reject(err);
            return;
          }
          observedSignal?.addEventListener(
            'abort',
            () => {
              const err = new Error('aborted');
              err.name = 'AbortError';
              reject(err);
            },
            { once: true }
          );
        });
      },
    };

    const conn = await connectTestClient({ crawler });
    const controller = new AbortController();
    try {
      const callPromise = conn.client.callTool(
        { name: OPEN_SEO_AUDIT_TOOL_NAME, arguments: { url: 'https://example.com/' } },
        { signal: controller.signal }
      );

      await startedPromise;
      expect(observedSignal).toBeDefined();
      expect(observedSignal?.aborted).toBe(false);

      controller.abort();
      await expect(callPromise).rejects.toThrow();

      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(observedSignal?.aborted).toBe(true);
    } finally {
      await conn.close();
    }
  });
});
