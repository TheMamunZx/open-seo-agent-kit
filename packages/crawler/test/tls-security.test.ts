/**
 * TLS authorization integration tests using local HTTPS servers.
 *
 * Verifies: valid cert metadata captured; unauthorized certs abort before any
 * HTTP response; the typed error code is preserved; no insecure retry; no
 * HTTP handler is invoked after failed verification.
 */
import { describe, it, expect, afterEach } from 'vitest';
import * as https from 'node:https';
import type { AddressInfo } from 'node:net';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { SafeHttpClient } from '../src/http.js';

const fixture = (name: string): Buffer =>
  readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url)));
const serverCert = fixture('server.crt');
const serverKey = fixture('server.key');

const closers: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (closers.length) await closers.pop()!();
});

interface TlsServer {
  port: number;
  handlerCalls: () => number;
  connections: () => number;
}

function startHttps(): Promise<TlsServer> {
  return new Promise((resolve) => {
    let handlerCalls = 0;
    let connections = 0;
    const server = https.createServer({ cert: serverCert, key: serverKey }, (_req, res) => {
      handlerCalls += 1;
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end('ok');
    });
    server.on('connection', () => {
      connections += 1;
    });
    server.listen(0, '127.0.0.1', () => {
      const port = (server.address() as AddressInfo).port;
      closers.push(() => new Promise<void>((r) => server.close(() => r())));
      resolve({ port, handlerCalls: () => handlerCalls, connections: () => connections });
    });
  });
}

const authorize = (port: number, hostname = 'localhost') => ({
  urlPolicy: { allowedPorts: new Set([port]) },
  authorizedTargets: [{ hostname, addresses: ['127.0.0.1'] }],
  resolver: async () => ['127.0.0.1'],
});

function errorCode(err: unknown): string {
  const e = err as NodeJS.ErrnoException;
  return e.code ?? '';
}

describe('TLS security', () => {
  it('captures metadata for a trusted, valid certificate', async () => {
    const server = await startHttps();
    const client = new SafeHttpClient({ ...authorize(server.port), ca: serverCert });
    const res = await client.get(`https://localhost:${server.port}/`);

    expect(res.status).toBe(200);
    expect(res.tls?.protocol).toMatch(/^TLSv1\.[23]$/);
    expect(res.tls?.cipher).toBeTruthy();
    expect(res.tls?.validFrom).toBeTruthy();
    expect(res.tls?.validTo).toBeTruthy();
    expect(res.tls?.authorized).toBe(true);
  });

  it('rejects an untrusted self-signed certificate, preserving the error code, with no HTTP response', async () => {
    const server = await startHttps();
    // No ca → the self-signed cert is untrusted.
    const client = new SafeHttpClient(authorize(server.port));

    let caught: unknown;
    try {
      await client.get(`https://localhost:${server.port}/`);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeDefined();
    expect(['DEPTH_ZERO_SELF_SIGNED_CERT', 'SELF_SIGNED_CERT_IN_CHAIN', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'ERR_TLS_CERT_ALTNAME_INVALID']).toContain(errorCode(caught));
    // No HTTP response consumed.
    expect(server.handlerCalls()).toBe(0);
    // No insecure retry: exactly one TCP connection attempt.
    expect(server.connections()).toBe(1);
  });

  it('rejects a hostname-mismatched certificate', async () => {
    const server = await startHttps();
    // Trusts the cert (ca), but connects as mismatch.test while SAN is localhost.
    const client = new SafeHttpClient({ ...authorize(server.port, 'mismatch.test'), ca: serverCert });

    let caught: unknown;
    try {
      await client.get(`https://mismatch.test:${server.port}/`);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeDefined();
    expect(errorCode(caught)).toBe('ERR_TLS_CERT_ALTNAME_INVALID');
    expect(server.handlerCalls()).toBe(0);
    expect(server.connections()).toBe(1);
  });
});
