/**
 * WebsiteCrawler integration tests: BFS, scope, dedupe, limits, robots,
 * retries, timeout, cancellation, and query-parameter loops.
 *
 * All tests use local servers and injected DNS with exact test-only
 * authorization. Production defaults remain deny-by-default.
 */
import { describe, it, expect, afterEach } from 'vitest';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { WebsiteCrawler } from '../src/crawler.js';
import type { CrawlOptions } from '../src/crawl-types.js';
import type { SafeHttpClientOptions } from '../src/http.js';

const closers: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (closers.length) await closers.pop()!();
});

function startServer(handler: http.RequestListener): Promise<number> {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, '127.0.0.1', () => {
      const port = (server.address() as AddressInfo).port;
      closers.push(() => new Promise<void>((r) => server.close(() => r())));
      resolve(port);
    });
  });
}

function clientOptionsFor(port: number): SafeHttpClientOptions {
  return {
    urlPolicy: { allowedPorts: new Set([port]) },
    authorizedTargets: [{ hostname: 'localhost', addresses: ['127.0.0.1'] }],
    resolver: async () => ['127.0.0.1'],
  };
}

function crawl(port: number, options: CrawlOptions = {}) {
  return new WebsiteCrawler().crawl(`http://localhost:${port}/`, {
    minRequestIntervalMs: 0,
    followSitemaps: false,
    clientOptions: clientOptionsFor(port),
    ...options,
  });
}

const html = (body: string) => ({
  'content-type': 'text/html; charset=utf-8',
});

const routes = (map: Record<string, string | { status: number; location?: string; type?: string; body?: string }>) =>
  ((req: http.IncomingMessage, res: http.ServerResponse) => {
    const entry = map[req.url ?? '/'];
    if (entry === undefined) {
      res.writeHead(404);
      res.end('not found');
      return;
    }
    if (typeof entry === 'string') {
      res.writeHead(200, html(''));
      res.end(entry);
    } else if (entry.location) {
      res.writeHead(entry.status, { location: entry.location });
      res.end();
    } else {
      res.writeHead(entry.status, { 'content-type': entry.type ?? 'text/html' });
      res.end(entry.body ?? '');
    }
  }) as http.RequestListener;

describe('BFS and discovery', () => {
  it('crawls breadth-first in deterministic order', async () => {
    const port = await startServer(
      routes({
        '/': `<a href="/a">a</a><a href="/b">b</a>`,
        '/a': `<a href="/a1">a1</a>`,
        '/b': `<a href="/b1">b1</a>`,
        '/a1': 'leaf',
        '/b1': 'leaf',
      })
    );

    const result = await crawl(port);
    expect(result.pages.map((p) => new URL(p.requestedUrl).pathname)).toEqual([
      '/', '/a', '/b', '/a1', '/b1',
    ]);
  });

  it('separates internal from external links', async () => {
    const port = await startServer(
      routes({
        '/': `<a href="/internal">i</a><a href="https://external.example/page">e</a>`,
        '/internal': 'ok',
      })
    );

    const result = await crawl(port);
    expect(result.internalUrls).toContain(`http://localhost:${port}/internal`);
    expect(result.externalLinks).toContain('https://external.example/page');
    // External pages are never crawled.
    expect(result.pages.every((p) => p.requestedUrl.startsWith(`http://localhost:${port}`))).toBe(true);
  });

  it('resolves relative URLs', async () => {
    const port = await startServer(
      routes({
        '/': `<a href="sub/page">rel</a>`,
        '/sub/page': 'ok',
      })
    );
    const result = await crawl(port);
    expect(result.pages.map((p) => new URL(p.requestedUrl).pathname)).toContain('/sub/page');
  });

  it('deduplicates URLs', async () => {
    const port = await startServer(
      routes({
        '/': `<a href="/x">1</a><a href="/x">2</a><a href="/x#frag">3</a>`,
        '/x': 'ok',
      })
    );
    const result = await crawl(port);
    const xs = result.pages.filter((p) => new URL(p.requestedUrl).pathname === '/x');
    expect(xs).toHaveLength(1);
  });

  it('records redirect final URL', async () => {
    const port = await startServer(
      routes({
        '/': `<a href="/old">old</a>`,
        '/old': { status: 301, location: '/new' },
        '/new': 'new content',
      })
    );
    const result = await crawl(port);
    const page = result.pages.find((p) => new URL(p.requestedUrl).pathname === '/old');
    expect(page?.finalUrl).toBe(`http://localhost:${port}/new`);
    expect(page?.httpStatus).toBe(200);
  });
});

describe('Cross-origin redirect scope', () => {
  const multiHostClient = (port: number): SafeHttpClientOptions => ({
    urlPolicy: { allowedPorts: new Set([port]) },
    authorizedTargets: [
      { hostname: 'localhost', addresses: ['127.0.0.1'] },
      { hostname: 'www.localhost', addresses: ['127.0.0.1'] },
      { hostname: 'external.test', addresses: ['127.0.0.1'] },
    ],
    resolver: async () => ['127.0.0.1'],
  });

  const crawlHost = (port: number, host: string, options: CrawlOptions = {}) =>
    new WebsiteCrawler().crawl(`http://${host}:${port}/`, {
      minRequestIntervalMs: 0,
      followSitemaps: false,
      clientOptions: multiHostClient(port),
      ...options,
    });

  it('establishes the effective origin from a www-to-apex seed redirect', async () => {
    const port = await startServer((req, res) => {
      const host = req.headers.host ?? '';
      if (req.url === '/robots.txt') { res.writeHead(404); res.end(); return; }
      if (host.startsWith('www.')) {
        res.writeHead(301, { location: `http://localhost:${port}/` });
        res.end();
        return;
      }
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end(req.url === '/' ? `<a href="/a">a</a>` : 'page');
    });

    const result = await crawlHost(port, 'www.localhost');
    expect(result.effectiveOrigin).toBe(`http://localhost:${port}`);
    expect(result.seedFinalUrl).toBe(`http://localhost:${port}/`);
    expect(result.pages.map((p) => new URL(p.requestedUrl).pathname)).toContain('/a');
  });

  it('establishes the effective origin from an apex-to-www seed redirect', async () => {
    const port = await startServer((req, res) => {
      const host = req.headers.host ?? '';
      if (req.url === '/robots.txt') { res.writeHead(404); res.end(); return; }
      if (!host.startsWith('www.')) {
        res.writeHead(302, { location: `http://www.localhost:${port}/` });
        res.end();
        return;
      }
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end(req.url === '/' ? `<a href="/b">b</a>` : 'page');
    });

    const result = await crawlHost(port, 'localhost');
    expect(result.effectiveOrigin).toBe(`http://www.localhost:${port}`);
    expect(result.pages.map((p) => new URL(p.requestedUrl).pathname)).toContain('/b');
  });

  it('reports an internal page redirect to an external host as out of scope', async () => {
    const port = await startServer((req, res) => {
      const host = req.headers.host ?? '';
      if (req.url === '/robots.txt') { res.writeHead(404); res.end(); return; }
      if (host.startsWith('external.')) {
        res.writeHead(200, { 'content-type': 'text/html' });
        res.end(`<a href="/should-not-crawl">x</a>`);
        return;
      }
      if (req.url === '/') { res.writeHead(200, { 'content-type': 'text/html' }); res.end(`<a href="/internal">i</a>`); return; }
      if (req.url === '/internal') { res.writeHead(302, { location: `http://external.test:${port}/landing` }); res.end(); return; }
      res.writeHead(404); res.end();
    });

    const result = await crawlHost(port, 'localhost');
    const internal = result.pages.find((p) => new URL(p.requestedUrl).pathname === '/internal');
    expect(internal?.crawlStatus).toBe('skipped');
    expect(internal?.error).toContain('out of scope');
    expect(internal?.finalUrl).toContain('external.test');

    // External redirect destination is never scheduled as a page.
    expect(result.pages.some((p) => p.requestedUrl.includes('external.test'))).toBe(false);
    expect(result.pages.some((p) => p.requestedUrl.includes('/should-not-crawl'))).toBe(false);
  });

  it('does not expand the crawl frontier through an external redirect', async () => {
    const port = await startServer((req, res) => {
      const host = req.headers.host ?? '';
      if (req.url === '/robots.txt') { res.writeHead(404); res.end(); return; }
      if (host.startsWith('external.')) {
        res.writeHead(200, { 'content-type': 'text/html' });
        res.end(`<a href="/expanded">x</a><a href="/expanded2">y</a>`);
        return;
      }
      if (req.url === '/') { res.writeHead(200, { 'content-type': 'text/html' }); res.end(`<a href="/go">g</a>`); return; }
      if (req.url === '/go') { res.writeHead(301, { location: `http://external.test:${port}/landing` }); res.end(); return; }
      res.writeHead(404); res.end();
    });

    const result = await crawlHost(port, 'localhost');
    const paths = result.pages.map((p) => new URL(p.requestedUrl).pathname);
    expect(paths).not.toContain('/expanded');
    expect(paths).not.toContain('/expanded2');
    expect(result.pagesVisited).toBeLessThanOrEqual(2);
  });

  it('keeps a redirect that returns into the origin in scope', async () => {
    const port = await startServer((req, res) => {
      const host = req.headers.host ?? '';
      if (req.url === '/robots.txt') { res.writeHead(404); res.end(); return; }
      if (host.startsWith('external.')) {
        if (req.url === '/back') { res.writeHead(302, { location: `http://localhost:${port}/final` }); res.end(); return; }
        res.writeHead(404); res.end(); return;
      }
      if (req.url === '/') { res.writeHead(200, { 'content-type': 'text/html' }); res.end(`<a href="/hop">h</a>`); return; }
      if (req.url === '/hop') { res.writeHead(302, { location: `http://external.test:${port}/back` }); res.end(); return; }
      if (req.url === '/final') { res.writeHead(200, { 'content-type': 'text/html' }); res.end('final'); return; }
      res.writeHead(404); res.end();
    });

    const result = await crawlHost(port, 'localhost');
    // The /hop chain ends back at /final on the established origin → processed.
    expect(result.pages.some((p) => p.finalUrl.endsWith('/final'))).toBe(true);
  });

  it('interprets robots rules from a cross-authority redirect for the original origin', async () => {
    const port = await startServer((req, res) => {
      const host = req.headers.host ?? '';
      if (req.url === '/robots.txt' && !host.startsWith('external.')) {
        res.writeHead(302, { location: `http://external.test:${port}/robots.txt` });
        res.end();
        return;
      }
      if (req.url === '/robots.txt' && host.startsWith('external.')) {
        res.writeHead(200, { 'content-type': 'text/plain' });
        res.end('User-agent: *\nDisallow: /blocked/\n');
        return;
      }
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end(req.url === '/' ? `<a href="/blocked/x">b</a><a href="/ok">o</a>` : 'page');
    });

    const result = await crawlHost(port, 'localhost');
    const blockedPage = result.pages.find((p) => new URL(p.requestedUrl).pathname === '/blocked/x');
    expect(blockedPage?.crawlStatus).toBe('blocked');
    const ok = result.pages.find((p) => new URL(p.requestedUrl).pathname === '/ok');
    expect(ok?.crawlStatus).toBe('fetched');
  });
});

describe('Sitemap seeds', () => {
  it('never schedules duplicate sitemap URLs for crawling twice', async () => {
    let pageHits = 0;
    const port = await startServer((req, res) => {
      if (req.url === '/robots.txt') { res.writeHead(200, { 'content-type': 'text/plain' }); res.end('User-agent: *\nAllow: /\n'); return; }
      if (req.url === '/sitemap.xml') {
        res.writeHead(200, { 'content-type': 'application/xml' });
        res.end(`<urlset><url><loc>http://localhost:${port}/page</loc></url><url><loc>http://localhost:${port}/page</loc></url></urlset>`);
        return;
      }
      if (req.url === '/page') { pageHits += 1; res.writeHead(200, { 'content-type': 'text/html' }); res.end('page'); return; }
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end('seed');
    });

    const result = await new WebsiteCrawler().crawl(`http://localhost:${port}/`, {
      minRequestIntervalMs: 0,
      clientOptions: clientOptionsFor(port),
    });

    expect(pageHits).toBe(1);
    expect(result.pages.filter((p) => new URL(p.requestedUrl).pathname === '/page')).toHaveLength(1);
  });
});

describe('Limits', () => {
  it('enforces the depth limit', async () => {
    const port = await startServer(
      routes({
        '/': `<a href="/d1">1</a>`,
        '/d1': `<a href="/d2">2</a>`,
        '/d2': `<a href="/d3">3</a>`,
        '/d3': 'deep',
      })
    );
    const result = await crawl(port, { maxDepth: 1 });
    const paths = result.pages.map((p) => new URL(p.requestedUrl).pathname);
    expect(paths).toContain('/');
    expect(paths).toContain('/d1');
    expect(paths).not.toContain('/d2');
  });

  it('enforces the page limit', async () => {
    const port = await startServer((req, res) => {
      res.writeHead(200, { 'content-type': 'text/html' });
      // every page links to the next
      const n = Number(new URL(req.url ?? '/', 'http://x').searchParams.get('n') ?? '0');
      res.end(`<a href="/?n=${n + 1}">next</a>`);
    });

    const result = await crawl(port, { maxPages: 3, maxDepth: 10 });
    expect(result.pagesVisited).toBeLessThanOrEqual(3);
    expect(result.status).toBe('maxPages');
  });

  it('skips unsupported content types', async () => {
    const port = await startServer(
      routes({
        '/': `<a href="/file.pdf">pdf</a>`,
        '/file.pdf': { status: 200, type: 'application/pdf', body: '%PDF-1.4' },
      })
    );
    const result = await crawl(port);
    const pdf = result.pages.find((p) => new URL(p.requestedUrl).pathname === '/file.pdf');
    expect(pdf?.crawlStatus).toBe('skipped');
  });

  it('respects robots.txt disallow', async () => {
    const port = await startServer(
      routes({
        '/robots.txt': { status: 200, type: 'text/plain', body: 'User-agent: *\nDisallow: /private/' },
        '/': `<a href="/private/secret">s</a><a href="/public">p</a>`,
        '/private/secret': 'secret',
        '/public': 'public',
      })
    );
    const result = await crawl(port);
    const blocked = result.pages.find((p) => new URL(p.requestedUrl).pathname === '/private/secret');
    expect(blocked?.crawlStatus).toBe('blocked');
    const pub = result.pages.find((p) => new URL(p.requestedUrl).pathname === '/public');
    expect(pub?.crawlStatus).toBe('fetched');
  });
});

describe('Retries and errors', () => {
  it('retries a 429 then succeeds', async () => {
    let hits = 0;
    const port = await startServer((_req, res) => {
      if (_req.url === '/robots.txt') { res.writeHead(404); res.end(); return; }
      hits += 1;
      if (hits === 1) { res.writeHead(429, { 'retry-after': '0' }); res.end(); return; }
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end('ok');
    });

    const result = await crawl(port);
    expect(result.pages[0]!.crawlStatus).toBe('fetched');
    expect(hits).toBeGreaterThanOrEqual(2);
  });

  it('honors 503 Retry-After', async () => {
    let hits = 0;
    const port = await startServer((_req, res) => {
      if (_req.url === '/robots.txt') { res.writeHead(404); res.end(); return; }
      hits += 1;
      if (hits === 1) { res.writeHead(503, { 'retry-after': '0' }); res.end(); return; }
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end('ok');
    });

    const result = await crawl(port);
    expect(result.pages[0]!.crawlStatus).toBe('fetched');
    expect(hits).toBeGreaterThanOrEqual(2);
  });

  it('records a request timeout as a failed page', async () => {
    const port = await startServer((req, res) => {
      if (req.url === '/robots.txt') { res.writeHead(404); res.end(); return; }
      setTimeout(() => { res.writeHead(200, { 'content-type': 'text/html' }); res.end('late'); }, 300).unref();
    });

    const result = await crawl(port, {
      clientOptions: { ...clientOptionsFor(port), timeoutMs: 50 },
    });
    expect(result.pages[0]!.crawlStatus).toBe('failed');
  });
});

describe('Cancellation and timeouts', () => {
  it('cancels a crawl via AbortSignal and preserves partial results', async () => {
    const port = await startServer((req, res) => {
      if (req.url === '/robots.txt') { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'content-type': 'text/html' });
      // slow responses so cancellation lands mid-crawl
      setTimeout(() => res.end(`<a href="/next">n</a>`), 40).unref();
    });

    const controller = new AbortController();
    const promise = crawl(port, { signal: controller.signal, maxConcurrency: 1 });
    setTimeout(() => controller.abort(), 30);

    const result = await promise;
    expect(result.status).toBe('cancelled');
    expect(Array.isArray(result.pages)).toBe(true);
  });

  it('stops at the total audit timeout', async () => {
    const port = await startServer((req, res) => {
      if (req.url === '/robots.txt') { res.writeHead(404); res.end(); return; }
      setTimeout(() => { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<a href="/x">x</a>'); }, 100).unref();
    });

    const result = await crawl(port, { maxAuditDurationMs: 40 });
    expect(result.status).toBe('timeout');
  });

  it('caps query-parameter loops via maxPages', async () => {
    const port = await startServer((req, res) => {
      if (req.url === '/robots.txt') { res.writeHead(404); res.end(); return; }
      const n = Number(new URL(req.url ?? '/', 'http://x').searchParams.get('n') ?? '0');
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end(`<a href="/?n=${n + 1}">next</a>`);
    });

    const result = await crawl(port, { maxPages: 4, maxDepth: 20 });
    expect(result.pagesVisited).toBeLessThanOrEqual(4);
    expect(result.status).toBe('maxPages');
  });
});
