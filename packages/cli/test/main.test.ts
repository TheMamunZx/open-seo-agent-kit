/**
 * CLI argument parsing, orchestration and exit-code tests (Phase CLI.1).
 *
 * Uses the existing crawl fixture helpers and an injected fake crawler so no
 * network access is required and crawler SSRF protections are never weakened.
 */
import { describe, it, expect } from 'vitest';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { CrawlOptions, CrawlResult } from '@open-seo/crawler';
import { WebsiteCrawler } from '@open-seo/crawler';
import { main, parseCliArgs, runAudit } from '../src/main.js';
import { page, crawl, signals } from '../../audits/test/technical/helpers.js';

/** A fake crawler returning a fixed result and counting invocations. */
function makeCrawler(result: CrawlResult) {
  const state = { calls: 0 };
  const crawler = {
    async crawl(): Promise<CrawlResult> {
      state.calls += 1;
      return result;
    },
  };
  return { crawler, state };
}

/** Collects written output for assertions. */
function collectors() {
  let out = '';
  let err = '';
  return {
    stdout: (t: string) => {
      out += t;
    },
    stderr: (t: string) => {
      err += t;
    },
    get out() {
      return out;
    },
    get err() {
      return err;
    },
  };
}

const sampleResult = () => crawl([page({ requestedUrl: 'https://example.com/', finalUrl: 'https://example.com/' })]);

describe('parseCliArgs', () => {
  it('returns help for --help and -h', () => {
    expect(parseCliArgs(['--help']).kind).toBe('help');
    expect(parseCliArgs(['-h']).kind).toBe('help');
  });

  it('reports a missing command', () => {
    const r = parseCliArgs([]);
    expect(r.kind).toBe('error');
    if (r.kind === 'error') expect(r.message).toContain('Missing command');
  });

  it('reports an unknown command', () => {
    const r = parseCliArgs(['foo']);
    expect(r.kind).toBe('error');
    if (r.kind === 'error') expect(r.message).toContain('Unknown command');
  });

  it('reports a missing URL', () => {
    const r = parseCliArgs(['audit']);
    expect(r.kind).toBe('error');
    if (r.kind === 'error') expect(r.message).toContain('Missing URL');
  });

  it('reports an invalid URL', () => {
    const r = parseCliArgs(['audit', 'not a url']);
    expect(r.kind).toBe('error');
    if (r.kind === 'error') expect(r.message).toContain('Invalid URL');
  });

  it('rejects unsupported protocols', () => {
    const r = parseCliArgs(['audit', 'ftp://example.com']);
    expect(r.kind).toBe('error');
    if (r.kind === 'error') expect(r.message).toContain('Unsupported protocol');
  });

  it('parses valid max-pages and max-depth', () => {
    const r = parseCliArgs(['audit', 'https://example.com', '--max-pages', '20', '--max-depth', '3']);
    expect(r.kind).toBe('run');
    if (r.kind === 'run') {
      expect(r.options.maxPages).toBe(20);
      expect(r.options.maxDepth).toBe(3);
    }
  });

  it('accepts max-depth 0', () => {
    const r = parseCliArgs(['audit', 'https://example.com', '--max-depth', '0']);
    expect(r.kind).toBe('run');
    if (r.kind === 'run') expect(r.options.maxDepth).toBe(0);
  });

  it('rejects invalid max-pages values', () => {
    for (const v of ['0', 'abc', '-1', '1.5', '']) {
      const r = parseCliArgs(['audit', 'https://example.com', '--max-pages', v]);
      expect(r.kind, `max-pages ${v}`).toBe('error');
    }
  });

  it('rejects invalid max-depth values', () => {
    for (const v of ['-1', 'abc', '2.5']) {
      const r = parseCliArgs(['audit', 'https://example.com', '--max-depth', v]);
      expect(r.kind, `max-depth ${v}`).toBe('error');
    }
  });

  it('rejects unknown options', () => {
    const r = parseCliArgs(['audit', 'https://example.com', '--nope']);
    expect(r.kind).toBe('error');
  });

  it('rejects a missing option value', () => {
    const r = parseCliArgs(['audit', 'https://example.com', '--max-pages']);
    expect(r.kind).toBe('error');
  });

  it('parses --json and --output', () => {
    const r = parseCliArgs(['audit', 'https://example.com', '--json', '--output', 'r.json']);
    expect(r.kind).toBe('run');
    if (r.kind === 'run') {
      expect(r.options.json).toBe(true);
      expect(r.options.output).toBe('r.json');
    }
  });

  it('rejects unexpected extra positionals', () => {
    const r = parseCliArgs(['audit', 'https://example.com', 'extra']);
    expect(r.kind).toBe('error');
  });
});

describe('main', () => {
  it('prints help and exits 0', async () => {
    const io = collectors();
    const code = await main(['--help'], { stdout: io.stdout, stderr: io.stderr });
    expect(code).toBe(0);
    expect(io.out).toContain('Usage: open-seo');
    expect(io.out).toContain('Exit codes:');
  });

  it('returns exit code 2 for invalid arguments', async () => {
    const io = collectors();
    const code = await main([], { stdout: io.stdout, stderr: io.stderr });
    expect(code).toBe(2);
    expect(io.err).toContain('Missing command');
  });
});

describe('runAudit', () => {
  const baseOptions = { command: 'audit' as const, url: 'https://example.com/', json: false };

  it('runs one audit and prints a text report', async () => {
    const { crawler, state } = makeCrawler(sampleResult());
    const io = collectors();
    const code = await runAudit(baseOptions, { crawler, stdout: io.stdout, stderr: io.stderr });
    expect(code).toBe(0);
    expect(state.calls).toBe(1);
    expect(io.out).toContain('Open SEO audit report');
    expect(io.out).toContain('https://example.com/');
    expect(io.out).toContain('Pages crawled: 1');
  });

  it('emits valid JSON to stdout with --json', async () => {
    const { crawler } = makeCrawler(sampleResult());
    const io = collectors();
    const code = await runAudit({ ...baseOptions, json: true }, { crawler, stdout: io.stdout, stderr: io.stderr });
    expect(code).toBe(0);
    const parsed = JSON.parse(io.out) as { target: { url: string }; findings: unknown[] };
    expect(parsed.target.url).toBe('https://example.com/');
    expect(Array.isArray(parsed.findings)).toBe(true);
  });

  it('writes the report to a file with --output', async () => {
    const { crawler } = makeCrawler(sampleResult());
    const io = collectors();
    const file = join(tmpdir(), `open-seo-cli-test-${Date.now()}.json`);
    try {
      const code = await runAudit({ ...baseOptions, json: true, output: file }, { crawler, stdout: io.stdout, stderr: io.stderr });
      expect(code).toBe(0);
      const content = await readFile(file, 'utf8');
      expect(() => JSON.parse(content)).not.toThrow();
      expect(io.err).toContain('Report saved to');
      expect(io.out).toBe(''); // nothing mixed into stdout when writing to file
    } finally {
      await rm(file, { force: true });
    }
  });

  it('keeps exit code 0 even when findings are present', async () => {
    const withIssues = crawl([
      page({ requestedUrl: 'https://example.com/', finalUrl: 'https://example.com/', documentSignals: signals({ title: null }) }),
    ]);
    const { crawler } = makeCrawler(withIssues);
    const io = collectors();
    const code = await runAudit(baseOptions, { crawler, stdout: io.stdout, stderr: io.stderr });
    expect(code).toBe(0);
    expect(io.out).toMatch(/Findings:\s+[1-9]/);
  });

  it('returns exit code 1 when the crawl fails', async () => {
    const throwing = {
      async crawl(): Promise<CrawlResult> {
        throw new Error('crawl boom');
      },
    };
    const io = collectors();
    const code = await runAudit(baseOptions, { crawler: throwing, stdout: io.stdout, stderr: io.stderr });
    expect(code).toBe(1);
    // The isolated module failure must be surfaced to stderr, not fail silently.
    expect(io.err).toContain('crawl boom');
  });

  it('returns exit code 1 on cancellation without invoking the crawler', async () => {
    const { crawler, state } = makeCrawler(sampleResult());
    const io = collectors();
    const controller = new AbortController();
    controller.abort();
    const code = await runAudit(baseOptions, { crawler, signal: controller.signal, stdout: io.stdout, stderr: io.stderr });
    expect(code).toBe(1);
    expect(state.calls).toBe(0);
    expect(io.err).toContain('cancelled');
  });

  it('runs a real audit against a local fixture server', async () => {
    const server = createServer((req, res) => {
      if (req.url === '/robots.txt') {
        res.writeHead(404);
        res.end();
        return;
      }
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end('<!doctype html><html><head><title>Fixture</title></head><body><h1>Hi</h1></body></html>');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const port = (server.address() as AddressInfo).port;
    try {
      // Explicit test-only authorization; production SSRF protections stay intact.
      const crawler = {
        async crawl(target: string, options?: CrawlOptions): Promise<CrawlResult> {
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
      const io = collectors();
      const code = await runAudit(
        { command: 'audit', url: `http://localhost:${port}/`, json: false, maxPages: 1 },
        { crawler, stdout: io.stdout, stderr: io.stderr }
      );
      expect(code).toBe(0);
      expect(io.out).toContain(`http://localhost:${port}/`);
      expect(io.out).toContain('Pages crawled: 1');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
