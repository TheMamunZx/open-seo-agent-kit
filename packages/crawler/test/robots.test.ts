/**
 * robots.txt parser and policy tests (RFC 9309) + fetch status handling.
 */
import { describe, it, expect, afterEach } from 'vitest';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  parseRobots,
  policyFor,
  fetchRobots,
  OPEN_SEO_USER_AGENT,
} from '../src/robots.js';
import { SafeHttpClient } from '../src/http.js';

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

describe('robots parsing', () => {
  it('parses user-agent groups and rules', () => {
    const parsed = parseRobots(`
User-agent: *
Disallow: /private/
Allow: /private/ok
`);
    expect(parsed.groups).toHaveLength(1);
    expect(parsed.groups[0]!.agents).toEqual(['*']);
    expect(parsed.groups[0]!.rules).toEqual([
      { type: 'disallow', pattern: '/private/' },
      { type: 'allow', pattern: '/private/ok' },
    ]);
  });

  it('handles multiple user-agent groups', () => {
    const parsed = parseRobots(`
User-agent: OpenSEO
Disallow: /a/

User-agent: Googlebot
Disallow: /b/
`);
    expect(parsed.groups).toHaveLength(2);
  });

  it('supports multiple user-agent lines sharing one group', () => {
    const parsed = parseRobots(`
User-agent: OpenSEO
User-agent: OtherBot
Disallow: /shared/
`);
    expect(parsed.groups[0]!.agents).toEqual(['openseo', 'otherbot']);
    expect(parsed.groups[0]!.rules).toHaveLength(1);
  });

  it('ignores comments and blank lines', () => {
    const parsed = parseRobots(`
# a comment
User-agent: *   # inline comment

Disallow: /x/   # another
`);
    expect(parsed.groups[0]!.rules).toEqual([{ type: 'disallow', pattern: '/x/' }]);
  });

  it('tolerates malformed lines', () => {
    const parsed = parseRobots(`
this is not valid
User-agent: *
garbage line without colon
Disallow: /ok/
`);
    expect(parsed.groups[0]!.rules).toEqual([{ type: 'disallow', pattern: '/ok/' }]);
  });

  it('collects sitemap directives', () => {
    const parsed = parseRobots(`
Sitemap: https://example.com/sitemap.xml
Sitemap: https://example.com/news.xml
`);
    expect(parsed.sitemaps).toEqual([
      'https://example.com/sitemap.xml',
      'https://example.com/news.xml',
    ]);
  });

  it('handles UTF-8 content', () => {
    const parsed = parseRobots('User-agent: *\nDisallow: /café/\n');
    expect(parsed.groups[0]!.rules[0]!.pattern).toBe('/café/');
  });
});

describe('robots policy matching', () => {
  const policy = (content: string) => policyFor(parseRobots(content), OPEN_SEO_USER_AGENT);

  it('matches the specific user-agent group over *', () => {
    const p = policy(`
User-agent: *
Disallow: /

User-agent: OpenSEO
Disallow: /only-this/
`);
    expect(p.isAllowed('/other/')).toBe(true);
    expect(p.isAllowed('/only-this/page')).toBe(false);
  });

  it('falls back to * when no specific group matches', () => {
    const p = policy(`
User-agent: *
Disallow: /blocked/
`);
    expect(p.isAllowed('/blocked/page')).toBe(false);
    expect(p.isAllowed('/open/')).toBe(true);
  });

  it('merges multiple matching groups', () => {
    const p = policy(`
User-agent: OpenSEO
Disallow: /a/

User-agent: OpenSEO
Disallow: /b/
`);
    expect(p.isAllowed('/a/')).toBe(false);
    expect(p.isAllowed('/b/')).toBe(false);
  });

  it('uses longest match precedence', () => {
    const p = policy(`
User-agent: *
Disallow: /dir/
Allow: /dir/page
`);
    expect(p.isAllowed('/dir/other')).toBe(false);
    expect(p.isAllowed('/dir/page')).toBe(true);
  });

  it('allow wins on equal-length match', () => {
    const p = policy(`
User-agent: *
Disallow: /x/
Allow: /x/
`);
    expect(p.isAllowed('/x/')).toBe(true);
  });

  it('supports wildcards', () => {
    const p = policy(`
User-agent: *
Disallow: /*.pdf$
`);
    expect(p.isAllowed('/file.pdf')).toBe(false);
    expect(p.isAllowed('/file.pdf?x=1')).toBe(true); // $ anchors end
    expect(p.isAllowed('/file.html')).toBe(true);
  });

  it('supports end-of-pattern $', () => {
    const p = policy(`
User-agent: *
Disallow: /*/secret$
`);
    expect(p.isAllowed('/a/secret')).toBe(false);
    expect(p.isAllowed('/a/secret/more')).toBe(true);
  });

  it('matches paths case-sensitively', () => {
    const p = policy(`
User-agent: *
Disallow: /Case/
`);
    expect(p.isAllowed('/Case/x')).toBe(false);
    expect(p.isAllowed('/case/x')).toBe(true);
  });

  it('parses crawl-delay as a non-standard extension', () => {
    const p = policy(`
User-agent: *
Crawl-delay: 2
`);
    expect(p.crawlDelay).toBe(2);
  });
});

describe('robots fetch status handling', () => {
  it('parses 2xx robots', async () => {
    const port = await startServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('User-agent: *\nDisallow: /private/\nSitemap: https://example.com/sitemap.xml\n');
    });
    const policy = await fetchRobots(clientFor(port), `http://localhost:${port}`);
    expect(policy.status).toBe('parsed');
    expect(policy.isAllowed('/private/x')).toBe(false);
    expect(policy.sitemaps).toEqual(['https://example.com/sitemap.xml']);
  });

  it('treats 404 as unavailable (allow all)', async () => {
    const port = await startServer((_req, res) => {
      res.writeHead(404);
      res.end('not found');
    });
    const policy = await fetchRobots(clientFor(port), `http://localhost:${port}`);
    expect(policy.status).toBe('unavailable');
    expect(policy.isAllowed('/anything')).toBe(true);
  });

  it('treats 500 as fail-closed (disallow all)', async () => {
    const port = await startServer((_req, res) => {
      res.writeHead(500);
      res.end('error');
    });
    const policy = await fetchRobots(clientFor(port), `http://localhost:${port}`);
    expect(policy.status).toBe('failClosed');
    expect(policy.isAllowed('/anything')).toBe(false);
  });

  it('reports 429 as rate-limited with retry-after', async () => {
    const port = await startServer((_req, res) => {
      res.writeHead(429, { 'retry-after': '3' });
      res.end('slow down');
    });
    const policy = await fetchRobots(clientFor(port), `http://localhost:${port}`);
    expect(policy.status).toBe('rateLimited');
    expect(policy.retryAfterMs).toBe(3000);
  });

  it('follows a robots redirect and interprets rules for the original authority', async () => {
    const port = await startServer((req, res) => {
      if (req.url === '/robots.txt') {
        res.writeHead(302, { location: '/moved-robots.txt' });
        res.end();
      } else {
        res.writeHead(200, { 'content-type': 'text/plain' });
        res.end('User-agent: *\nDisallow: /no/\n');
      }
    });
    const policy = await fetchRobots(clientFor(port), `http://localhost:${port}`);
    expect(policy.status).toBe('parsed');
    expect(policy.isAllowed('/no/x')).toBe(false);
  });

  it('parses UTF-8 robots content', async () => {
    const port = await startServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('User-agent: *\nDisallow: /naïve/\n');
    });
    const policy = await fetchRobots(clientFor(port), `http://localhost:${port}`);
    expect(policy.isAllowed('/naïve/x')).toBe(false);
  });

  it('truncates oversized robots to the parser limit', async () => {
    const port = await startServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/plain' });
      const big = 'User-agent: *\nDisallow: /big/\n' + '#'.repeat(600 * 1024);
      res.end(big);
    });
    const policy = await fetchRobots(clientFor(port), `http://localhost:${port}`);
    expect(policy.status).toBe('parsed');
    expect(policy.isAllowed('/big/x')).toBe(false);
  });
});
