/**
 * Sitemap fetching tests: gzip, dedupe, recursion protection, cross-origin,
 * and decompressed-size limits (local server + injected DNS).
 */
import { describe, it, expect, afterEach } from 'vitest';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { gzipSync } from 'node:zlib';
import { SafeHttpClient } from '../src/http.js';
import { fetchSitemaps } from '../src/sitemap.js';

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

const clientFor = (port: number): SafeHttpClient =>
  new SafeHttpClient({
    urlPolicy: { allowedPorts: new Set([port]) },
    authorizedTargets: [{ hostname: 'localhost', addresses: ['127.0.0.1'] }],
    resolver: async () => ['127.0.0.1'],
  });

const urlset = (...locs: string[]): string =>
  `<urlset>${locs.map((l) => `<url><loc>${l}</loc></url>`).join('')}</urlset>`;

describe('fetchSitemaps', () => {
  it('decompresses gzip sitemaps', async () => {
    const body = gzipSync(Buffer.from(urlset('https://example.com/a', 'https://example.com/b')));
    const port = await startServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/gzip' });
      res.end(body);
    });

    const result = await fetchSitemaps(
      clientFor(port),
      `http://localhost:${port}/sitemap.xml`,
      `http://localhost:${port}`
    );
    expect(result.urls.map((u) => u.url)).toEqual([
      'https://example.com/a',
      'https://example.com/b',
    ]);
  });

  it('deduplicates URLs across sitemaps', async () => {
    const port = await startServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/xml' });
      res.end(urlset('https://example.com/dup', 'https://example.com/dup', 'https://example.com/x'));
    });

    const result = await fetchSitemaps(
      clientFor(port),
      `http://localhost:${port}/sitemap.xml`,
      `http://localhost:${port}`
    );
    expect(result.urls.map((u) => u.url)).toEqual(['https://example.com/dup', 'https://example.com/x']);
  });

  it('preserves duplicate observations while returning unique URLs', async () => {
    const loc = 'https://example.com/dup';
    const port = await startServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/xml' });
      res.end(urlset(loc, loc, loc, 'https://example.com/x'));
    });

    const result = await fetchSitemaps(
      clientFor(port),
      `http://localhost:${port}/sitemap.xml`,
      `http://localhost:${port}`
    );

    // Unique URLs for crawling.
    expect(result.urls.map((u) => u.url)).toEqual([loc, 'https://example.com/x']);
    // Duplicate evidence preserved with accurate count and source.
    expect(result.duplicates).toHaveLength(1);
    expect(result.duplicates[0]!.url).toBe(loc);
    expect(result.duplicates[0]!.count).toBe(3);
    expect(result.duplicates[0]!.sourceSitemapUrl).toBe(`http://localhost:${port}/sitemap.xml`);
  });

  it('protects against recursive sitemap index cycles', async () => {
    const port = await startServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/xml' });
      res.end(`<sitemapindex><sitemap><loc>http://localhost:${port}/loop.xml</loc></sitemap></sitemapindex>`);
    });

    const result = await fetchSitemaps(
      clientFor(port),
      `http://localhost:${port}/loop.xml`,
      `http://localhost:${port}`
    );
    // Visited set prevents infinite recursion; exactly one fetch recorded.
    expect(result.sitemaps.length).toBe(1);
  });

  it('rejects cross-origin sitemaps by default', async () => {
    const port = await startServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/xml' });
      res.end(`<sitemapindex><sitemap><loc>http://evil.example/sitemap.xml</loc></sitemap></sitemapindex>`);
    });

    const result = await fetchSitemaps(
      clientFor(port),
      `http://localhost:${port}/index.xml`,
      `http://localhost:${port}`
    );
    const rejected = result.sitemaps.find((s) => s.url.includes('evil.example'));
    expect(rejected?.error).toContain('cross-origin');
  });

  it('enforces decompressed-size limits', async () => {
    const huge = gzipSync(Buffer.from(urlset(...Array.from({ length: 5000 }, (_, i) => `https://example.com/${i}`))));
    const port = await startServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/gzip' });
      res.end(huge);
    });

    const result = await fetchSitemaps(
      clientFor(port),
      `http://localhost:${port}/sitemap.xml`,
      `http://localhost:${port}`,
      { maxDecompressedBytes: 1024 }
    );
    const failed = result.sitemaps.find((s) => s.error?.includes('gzip'));
    expect(failed).toBeDefined();
  });
});
