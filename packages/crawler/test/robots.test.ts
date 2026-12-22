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
  fetchRobotsResult,
  evaluateRobotsToken,
  OPEN_SEO_USER_AGENT,
  MAX_ROBOTS_PATTERN_EVIDENCE,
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

  it('fetchRobotsResult retains parsed document internally while keeping fetchRobots behavior', async () => {
    const port = await startServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('User-agent: ExampleBot\nDisallow: /no/\n');
    });
    const result = await fetchRobotsResult(clientFor(port), `http://localhost:${port}`);
    expect(result.policy.status).toBe('parsed');
    expect(result.policy.isAllowed('/no/')).toBe(true); // OpenSEO unaffected
    expect(result.parsed).toBeDefined();
    expect(evaluateRobotsToken(result.parsed!, 'ExampleBot', '/no/page').outcome).toBe(
      'disallowed-explicit'
    );
  });
});

describe('RFC 9309 evaluateRobotsToken', () => {
  const evalToken = (content: string, token: string, path: string) =>
    evaluateRobotsToken(parseRobots(content), token, path);

  it('matches exact product token case-insensitively without prefix collisions', () => {
    const content = `
User-agent: claude
Disallow: /prefix-only/

User-agent: claudebot
Disallow: /exact/
`;
    const exact = evalToken(content, 'ClaudeBot', '/exact/page');
    expect(exact.outcome).toBe('disallowed-explicit');
    expect(exact.matchedGroup).toBe('explicit');
    expect(exact.matchedAgent).toBe('claudebot');
    expect(exact.winningRule).toEqual({ type: 'disallow', pattern: '/exact/' });

    // Prefix group 'claude' must NOT match 'Claude-SearchBot'.
    const other = evalToken(content, 'Claude-SearchBot', '/prefix-only/page');
    expect(other.outcome).toBe('allowed-implicit');
    expect(other.matchedGroup).toBe('none');
  });

  it('merges multiple matching groups for the same token', () => {
    const content = `
User-agent: TokenA
Disallow: /one/

User-agent: tokena
Disallow: /two/
Allow: /two/ok
`;
    expect(evalToken(content, 'TokenA', '/one/x').outcome).toBe('disallowed-explicit');
    expect(evalToken(content, 'TokenA', '/two/x').outcome).toBe('disallowed-explicit');
    expect(evalToken(content, 'TokenA', '/two/ok').outcome).toBe('allowed-explicit');
  });

  it('falls back to wildcard only when no explicit group matches', () => {
    const content = `
User-agent: *
Disallow: /

User-agent: AllowedBot
Disallow: /private/
`;
    const wild = evalToken(content, 'OtherBot', '/public/');
    expect(wild.outcome).toBe('disallowed-wildcard');
    expect(wild.matchedGroup).toBe('wildcard');
    expect(wild.matchedAgent).toBe('*');

    const explicit = evalToken(content, 'AllowedBot', '/public/');
    expect(explicit.outcome).toBe('allowed-explicit');
    expect(explicit.matchedGroup).toBe('explicit');
    expect(explicit.winningRule).toBeNull();
  });

  it('returns allowed-implicit when no explicit or wildcard group exists', () => {
    const res = evalToken('User-agent: SomeOther\nDisallow: /\n', 'MyBot', '/anything');
    expect(res).toEqual({
      token: 'MyBot',
      path: '/anything',
      outcome: 'allowed-implicit',
      allowed: true,
      matchedGroup: 'none',
      matchedAgent: null,
      winningRule: null,
    });
  });

  it('ignores empty Allow and Disallow rules while keeping explicit group active', () => {
    const content = `
User-agent: *
Disallow: /

User-agent: EmptyGroupBot
Disallow:
Allow:
`;
    const res = evalToken(content, 'EmptyGroupBot', '/secret');
    expect(res.outcome).toBe('allowed-explicit');
    expect(res.matchedGroup).toBe('explicit');
    expect(res.winningRule).toBeNull();
  });

  it('uses longest normalized UTF-8 octet length and lets Allow win ties', () => {
    const content = `
User-agent: *
Disallow: /dir/
Allow: /dir/page
Disallow: /tie/
Allow: /tie/
`;
    const longest = evalToken(content, 'Bot', '/dir/page');
    expect(longest.outcome).toBe('allowed-wildcard');
    expect(longest.winningRule).toEqual({ type: 'allow', pattern: '/dir/page' });

    const tie = evalToken(content, 'Bot', '/tie/');
    expect(tie.outcome).toBe('allowed-wildcard');
    expect(tie.winningRule).toEqual({ type: 'allow', pattern: '/tie/' });
  });

  it('normalizes UTF-8 and unreserved percent-encoding while preserving reserved octets', () => {
    const content = `
User-agent: *
Disallow: /café/
Disallow: /%7euser/
Disallow: /a%2fb/
Disallow: /lit%2a/
Disallow: /end%24
`;
    // Raw UTF-8 pattern matches percent-encoded URL pathname (any hex case).
    const utf8 = evalToken(content, 'Bot', '/caf%c3%a9/post');
    expect(utf8.outcome).toBe('disallowed-wildcard');
    expect(utf8.path).toBe('/caf%C3%A9/post');

    // Unreserved %7e normalizes to '~'.
    const unreserved = evalToken(content, 'Bot', '/~user/profile');
    expect(unreserved.outcome).toBe('disallowed-wildcard');
    expect(unreserved.path).toBe('/~user/profile');

    // Reserved %2F must NOT match literal '/'.
    expect(evalToken(content, 'Bot', '/a/b/').outcome).toBe('allowed-wildcard');
    expect(evalToken(content, 'Bot', '/a%2Fb/').outcome).toBe('disallowed-wildcard');

    // Encoded %2A must NOT act as wildcard '*'.
    expect(evalToken(content, 'Bot', '/litxyz/').outcome).toBe('allowed-wildcard');
    expect(evalToken(content, 'Bot', '/lit%2a/').outcome).toBe('disallowed-wildcard');

    // Encoded %24 must NOT act as trailing '$' anchor.
    expect(evalToken(content, 'Bot', '/end').outcome).toBe('allowed-wildcard');
    expect(evalToken(content, 'Bot', '/end%24/more').outcome).toBe('disallowed-wildcard');
  });

  it('handles * and trailing $ safely including mid-pattern $ and repeated wildcards', () => {
    const content = `
User-agent: *
Disallow: /*.pdf$
Disallow: /price$5/
Disallow: /a*****b$
`;
    expect(evalToken(content, 'Bot', '/file.pdf').outcome).toBe('disallowed-wildcard');
    expect(evalToken(content, 'Bot', '/file.pdf?v=1').outcome).toBe('allowed-wildcard');
    expect(evalToken(content, 'Bot', '/price$5/item').outcome).toBe('disallowed-wildcard');
    expect(evalToken(content, 'Bot', '/axxxb').outcome).toBe('disallowed-wildcard');
    expect(evalToken(content, 'Bot', '/axxxb/c').outcome).toBe('allowed-wildcard');
  });

  it('caps winning-rule pattern evidence length at MAX_ROBOTS_PATTERN_EVIDENCE', () => {
    const longPattern = '/' + 'a'.repeat(MAX_ROBOTS_PATTERN_EVIDENCE + 50);
    const res = evalToken(`User-agent: *\nDisallow: ${longPattern}\n`, 'Bot', longPattern);
    expect(res.outcome).toBe('disallowed-wildcard');
    expect(res.winningRule?.pattern).toHaveLength(MAX_ROBOTS_PATTERN_EVIDENCE);
    expect(res.winningRule?.patternTruncated).toBe(true);
  });

  it('does not alter existing OpenSEO policyFor behavior', () => {
    const parsed = parseRobots(`
User-agent: *
Disallow: /all/

User-agent: OpenSEO
Disallow: /only-openseo/
`);
    const openseo = policyFor(parsed, OPEN_SEO_USER_AGENT);
    expect(openseo.isAllowed('/all/')).toBe(true);
    expect(openseo.isAllowed('/only-openseo/')).toBe(false);
  });
});
