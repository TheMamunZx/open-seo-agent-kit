/**
 * HTTP/TLS integration tests using local servers and injected DNS.
 *
 * Loopback targets are permitted only through exact, test-only authorization
 * ({ hostname, addresses }). Production defaults remain deny-by-default.
 */
import { describe, it, expect, afterEach } from 'vitest';
import * as http from 'node:http';
import * as https from 'node:https';
import type { AddressInfo } from 'node:net';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { SafeHttpClient } from '../src/http.js';
import {
  ForbiddenAddressError,
  RedirectError,
  RequestTimeoutError,
  RequestCancelledError,
} from '../src/errors.js';

const fixture = (name: string): Buffer =>
  readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url)));

const serverCert = fixture('server.crt');
const serverKey = fixture('server.key');
const wrongCert = fixture('wrong.crt');
const wrongKey = fixture('wrong.key');

interface TestServer {
  readonly port: number;
  readonly close: () => Promise<void>;
}

const closers: Array<() => Promise<void>> = [];

afterEach(async () => {
  while (closers.length > 0) await closers.pop()!();
});

function startHttp(
  handler: http.RequestListener
): Promise<TestServer> {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, '127.0.0.1', () => {
      const port = (server.address() as AddressInfo).port;
      const close = () => new Promise<void>((r) => server.close(() => r()));
      closers.push(close);
      resolve({ port, close });
    });
  });
}

function startHttps(
  handler: http.RequestListener,
  opts: { cert: Buffer; key: Buffer },
  onServername?: (name: string) => void
): Promise<TestServer> {
  return new Promise((resolve) => {
    const server = https.createServer(
      {
        cert: opts.cert,
        key: opts.key,
        SNICallback: (servername, cb) => {
          onServername?.(servername);
          cb(null, undefined as never);
        },
      },
      handler
    );
    server.listen(0, '127.0.0.1', () => {
      const port = (server.address() as AddressInfo).port;
      const close = () => new Promise<void>((r) => server.close(() => r()));
      closers.push(close);
      resolve({ port, close });
    });
  });
}

const authorizeLocalhost = (port: number) => ({
  authorizedTargets: [{ hostname: 'localhost', addresses: ['127.0.0.1'] }],
  urlPolicy: { allowedPorts: new Set([port]) },
  resolver: async () => ['127.0.0.1'],
});

describe('HTTP responses', () => {
  it('performs a successful HTTP GET', async () => {
    const server = await startHttp((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('hello from server');
    });

    const client = new SafeHttpClient(authorizeLocalhost(server.port));
    const response = await client.get(`http://localhost:${server.port}/`);

    expect(response.status).toBe(200);
    expect(response.body.toString()).toBe('hello from server');
    expect(response.finalUrl).toBe(`http://localhost:${server.port}/`);
  });

  it('decompresses a gzip response', async () => {
    const { gzipSync } = await import('node:zlib');
    const server = await startHttp((_req, res) => {
      res.writeHead(200, { 'content-encoding': 'gzip' });
      res.end(gzipSync(Buffer.from('compressed hello')));
    });

    const client = new SafeHttpClient(authorizeLocalhost(server.port));
    const response = await client.get(`http://localhost:${server.port}/`);
    expect(response.body.toString()).toBe('compressed hello');
  });
});

describe('DNS policy at connection time', () => {
  it('rejects a loopback target without authorization', async () => {
    const server = await startHttp((_req, res) => res.end('should not reach'));

    const client = new SafeHttpClient({
      urlPolicy: { allowedPorts: new Set([server.port]) },
      resolver: async () => ['127.0.0.1'],
    });

    await expect(client.get(`http://localhost:${server.port}/`)).rejects.toBeInstanceOf(
      ForbiddenAddressError
    );
  });

  it('pins the connection to the resolved, validated IP', async () => {
    // Hostname is pinned.test, but it must connect to 127.0.0.1 (the resolved IP).
    const server = await startHttp((_req, res) => res.end('pinned'));

    const client = new SafeHttpClient({
      urlPolicy: { allowedPorts: new Set([server.port]) },
      authorizedTargets: [{ hostname: 'pinned.test', addresses: ['127.0.0.1'] }],
      resolver: async () => ['127.0.0.1'],
    });

    const response = await client.get(`http://pinned.test:${server.port}/`);
    expect(response.body.toString()).toBe('pinned');
  });

  it('rejects a hostname that mixes public and private answers', async () => {
    const server = await startHttp((_req, res) => res.end('x'));
    const client = new SafeHttpClient({
      urlPolicy: { allowedPorts: new Set([server.port]) },
      // No authorization: the private answer is forbidden, so the whole host rejects.
      resolver: async () => ['93.184.216.34', '127.0.0.1'],
    });

    await expect(client.get(`http://localhost:${server.port}/`)).rejects.toBeInstanceOf(
      ForbiddenAddressError
    );
  });
});

describe('HTTPS / TLS', () => {
  it('performs a successful HTTPS GET with hostname verification', async () => {
    const server = await startHttps(
      (_req, res) => res.end('secure hello'),
      { cert: serverCert, key: serverKey }
    );

    const client = new SafeHttpClient({
      ...authorizeLocalhost(server.port),
      ca: serverCert,
    });

    const response = await client.get(`https://localhost:${server.port}/`);
    expect(response.status).toBe(200);
    expect(response.body.toString()).toBe('secure hello');
  });

  it('rejects an invalid certificate', async () => {
    const server = await startHttps(
      (_req, res) => res.end('bad'),
      { cert: wrongCert, key: wrongKey }
    );

    const client = new SafeHttpClient({
      ...authorizeLocalhost(server.port),
      ca: serverCert, // trusts a different cert than the server presents
    });

    await expect(client.get(`https://localhost:${server.port}/`)).rejects.toThrow();
  });

  it('sends SNI with the original hostname', async () => {
    let seen: string | undefined;
    const server = await startHttps(
      (_req, res) => res.end('sni'),
      { cert: serverCert, key: serverKey },
      (name) => {
        seen = name;
      }
    );

    const client = new SafeHttpClient({
      ...authorizeLocalhost(server.port),
      ca: serverCert,
    });
    await client.get(`https://localhost:${server.port}/`);
    expect(seen).toBe('localhost');
  });
});

describe('Redirects', () => {
  it('follows a 301 redirect and records history', async () => {
    const server = await startHttp((req, res) => {
      if (req.url === '/old') {
        res.writeHead(301, { location: '/new' });
        res.end();
      } else {
        res.writeHead(200);
        res.end('landed');
      }
    });

    const client = new SafeHttpClient(authorizeLocalhost(server.port));
    const response = await client.get(`http://localhost:${server.port}/old`);

    expect(response.status).toBe(200);
    expect(response.body.toString()).toBe('landed');
    expect(response.redirectHistory).toHaveLength(1);
    expect(response.finalUrl).toBe(`http://localhost:${server.port}/new`);
  });

  it('follows 302, 303, 307 and 308', async () => {
    for (const status of [302, 303, 307, 308]) {
      const server = await startHttp((req, res) => {
        if (req.url === '/a') {
          res.writeHead(status, { location: '/b' });
          res.end();
        } else {
          res.writeHead(200);
          res.end(`ok-${status}`);
        }
      });
      const client = new SafeHttpClient(authorizeLocalhost(server.port));
      const response = await client.get(`http://localhost:${server.port}/a`);
      expect(response.body.toString()).toBe(`ok-${status}`);
    }
  });

  it('detects redirect loops', async () => {
    const server = await startHttp((req, res) => {
      if (req.url === '/a') {
        res.writeHead(302, { location: '/b' });
      } else {
        res.writeHead(302, { location: '/a' });
      }
      res.end();
    });

    const client = new SafeHttpClient(authorizeLocalhost(server.port));
    await expect(client.get(`http://localhost:${server.port}/a`)).rejects.toBeInstanceOf(
      RedirectError
    );
  });

  it('rejects a redirect to a forbidden destination', async () => {
    const server = await startHttp((_req, res) => {
      res.writeHead(302, { location: 'http://169.254.169.254/latest/meta-data/' });
      res.end();
    });

    const client = new SafeHttpClient(authorizeLocalhost(server.port));
    await expect(client.get(`http://localhost:${server.port}/`)).rejects.toThrow();
  });

  it('enforces the maximum redirect count', async () => {
    let n = 0;
    const server = await startHttp((_req, res) => {
      n += 1;
      res.writeHead(302, { location: `/hop-${n}` });
      res.end();
    });

    const client = new SafeHttpClient({ ...authorizeLocalhost(server.port), maxRedirects: 2 });
    await expect(client.get(`http://localhost:${server.port}/start`)).rejects.toBeInstanceOf(
      RedirectError
    );
  });
});

describe('Timeout and cancellation', () => {
  it('times out a slow response', async () => {
    const server = await startHttp((_req, res) => {
      // never respond within the timeout
      setTimeout(() => res.end('late'), 1000).unref();
    });

    const client = new SafeHttpClient({ ...authorizeLocalhost(server.port), timeoutMs: 100 });
    await expect(client.get(`http://localhost:${server.port}/`)).rejects.toBeInstanceOf(
      RequestTimeoutError
    );
  });

  it('cancels an in-flight request via AbortSignal', async () => {
    const server = await startHttp((_req, res) => {
      setTimeout(() => res.end('late'), 1000).unref();
    });

    const controller = new AbortController();
    const client = new SafeHttpClient(authorizeLocalhost(server.port));
    const promise = client.get(`http://localhost:${server.port}/`, {
      signal: controller.signal,
    });
    setTimeout(() => controller.abort(), 30);
    await expect(promise).rejects.toBeInstanceOf(RequestCancelledError);
  });

  it('rejects immediately when the signal is already aborted', async () => {
    const server = await startHttp((_req, res) => res.end('x'));
    const controller = new AbortController();
    controller.abort();

    const client = new SafeHttpClient(authorizeLocalhost(server.port));
    await expect(
      client.get(`http://localhost:${server.port}/`, { signal: controller.signal })
    ).rejects.toBeInstanceOf(RequestCancelledError);
  });

  it('makes no connection when cancelled before the request', async () => {
    let connections = 0;
    const server = await startHttp((_req, res) => {
      connections += 1;
      res.end('x');
    });

    const controller = new AbortController();
    controller.abort();

    const client = new SafeHttpClient(authorizeLocalhost(server.port));
    await expect(
      client.get(`http://localhost:${server.port}/`, { signal: controller.signal })
    ).rejects.toBeInstanceOf(RequestCancelledError);

    // Give the event loop a chance to process any (buggy) pending connection.
    await new Promise((r) => setTimeout(r, 30));
    expect(connections).toBe(0);
  });
});

describe('Observations', () => {
  it('captures TLS metadata from the established connection', async () => {
    const server = await startHttps((_req, res) => res.end('x'), { cert: serverCert, key: serverKey });
    const client = new SafeHttpClient({ ...authorizeLocalhost(server.port), ca: serverCert });
    const response = await client.get(`https://localhost:${server.port}/`);

    expect(response.tls).toBeDefined();
    expect(response.tls!.protocol).toMatch(/^TLSv1\.[23]$/);
    expect(response.tls!.cipher).toBeTruthy();
    expect(response.tls!.validTo).toBeTruthy();
    expect(response.tls!.authorized).toBe(true);
  });

  it('captures security headers preserving multiple values', async () => {
    const server = await startHttp((_req, res) => {
      res.setHeader('content-security-policy', ["default-src 'none'", 'img-src *']);
      res.setHeader('x-content-type-options', 'nosniff');
      res.end('x');
    });
    const client = new SafeHttpClient(authorizeLocalhost(server.port));
    const response = await client.get(`http://localhost:${server.port}/`);

    expect(response.securityHeaders!.values['content-security-policy']).toEqual([
      "default-src 'none'",
      'img-src *',
    ]);
    expect(response.securityHeaders!.values['x-content-type-options']).toEqual(['nosniff']);
  });
});
