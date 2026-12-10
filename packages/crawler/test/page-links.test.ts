/**
 * Crawler link-observation model: bounded storage and completeness flag.
 */
import { describe, it, expect, afterEach } from 'vitest';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { WebsiteCrawler } from '../src/crawler.js';
import { MAX_LINKS_PER_PAGE } from '../src/crawl-types.js';

const closers: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (closers.length) await closers.pop()!();
});

function startServer(htmlBody: string): Promise<number> {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      if (req.url === '/robots.txt') { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end(req.url === '/' ? htmlBody : 'leaf');
    });
    server.listen(0, '127.0.0.1', () => {
      const port = (server.address() as AddressInfo).port;
      closers.push(() => new Promise<void>((r) => server.close(() => r())));
      resolve(port);
    });
  });
}

const crawl = (port: number) =>
  new WebsiteCrawler().crawl(`http://localhost:${port}/`, {
    minRequestIntervalMs: 0,
    maxPages: 1,
    followSitemaps: false,
    clientOptions: {
      urlPolicy: { allowedPorts: new Set([port]) },
      authorizedTargets: [{ hostname: 'localhost', addresses: ['127.0.0.1'] }],
      resolver: async () => ['127.0.0.1'],
    },
  });

describe('crawler link observations', () => {
  it('stores discovered links with target, element and internal flag', async () => {
    const port = await startServer(`<a href="/a">a</a><a href="https://ext.example/x">e</a>`);
    const result = await crawl(port);
    const seed = result.pages[0]!;
    expect(seed.links?.length).toBe(2);
    expect(seed.linksComplete).toBe(true);
    const internal = seed.links!.find((l) => l.targetUrl.includes('/a'));
    expect(internal?.internal).toBe(true);
    expect(internal?.element).toBe('a');
    const external = seed.links!.find((l) => l.targetUrl.includes('ext.example'));
    expect(external?.internal).toBe(false);
  });

  it(`bounds links to MAX_LINKS_PER_PAGE (${MAX_LINKS_PER_PAGE}) and marks incomplete`, async () => {
    const anchors = Array.from({ length: MAX_LINKS_PER_PAGE + 5 }, (_, i) => `<a href="/p${i}">x</a>`).join('');
    const port = await startServer(anchors);
    const result = await crawl(port);
    const seed = result.pages[0]!;
    expect(seed.links?.length).toBe(MAX_LINKS_PER_PAGE);
    expect(seed.linksComplete).toBe(false);
  });
});
