/**
 * Streaming resource-limit tests: compressed and decompressed byte counting,
 * zip-bomb protection, unsupported encodings, and malformed payloads.
 */
import { describe, it, expect } from 'vitest';
import { Readable } from 'node:stream';
import { gzipSync, deflateSync, brotliCompressSync } from 'node:zlib';
import { readBoundedBody } from '../src/limits.js';
import { ResourceLimitError, ResponseEncodingError } from '../src/errors.js';

function streamOf(...chunks: Buffer[]): Readable {
  return Readable.from(chunks);
}

describe('readBoundedBody', () => {
  it('reads an identity body under the limit', async () => {
    const body = await readBoundedBody(streamOf(Buffer.from('hello world')), undefined);
    expect(body.toString()).toBe('hello world');
  });

  it('decompresses gzip', async () => {
    const payload = Buffer.from('gzip content '.repeat(50));
    const body = await readBoundedBody(streamOf(gzipSync(payload)), 'gzip');
    expect(body.equals(payload)).toBe(true);
  });

  it('decompresses deflate', async () => {
    const payload = Buffer.from('deflate content '.repeat(50));
    const body = await readBoundedBody(streamOf(deflateSync(payload)), 'deflate');
    expect(body.equals(payload)).toBe(true);
  });

  it('decompresses brotli', async () => {
    const payload = Buffer.from('brotli content '.repeat(50));
    const body = await readBoundedBody(streamOf(brotliCompressSync(payload)), 'br');
    expect(body.equals(payload)).toBe(true);
  });

  it('enforces the compressed transfer limit', async () => {
    const big = Buffer.alloc(4096, 0x61);
    await expect(
      readBoundedBody(streamOf(big), undefined, { compressedLimit: 1024 })
    ).rejects.toBeInstanceOf(ResourceLimitError);
  });

  it('enforces the decompressed body limit (zip bomb)', async () => {
    // Highly compressible: small compressed, large decompressed.
    const bomb = gzipSync(Buffer.alloc(1024 * 1024, 0));
    expect(bomb.length).toBeLessThan(4096); // tiny on the wire

    await expect(
      readBoundedBody(streamOf(bomb), 'gzip', {
        compressedLimit: 64 * 1024,
        decompressedLimit: 4096,
      })
    ).rejects.toBeInstanceOf(ResourceLimitError);
  });

  it('counts actual bytes regardless of any presumed length', async () => {
    // No Content-Length is available to the reader; it counts real streamed bytes.
    const chunks = [Buffer.alloc(600), Buffer.alloc(600)];
    await expect(
      readBoundedBody(streamOf(...chunks), undefined, { compressedLimit: 1000 })
    ).rejects.toBeInstanceOf(ResourceLimitError);
  });

  it('clamps limits to hard maximums', async () => {
    // Requested limit above the hard max is clamped down.
    const big = Buffer.alloc(2048, 0x61);
    await expect(
      readBoundedBody(streamOf(big), undefined, {
        compressedLimit: 10_000_000,
        maxCompressedHard: 1024,
      })
    ).rejects.toBeInstanceOf(ResourceLimitError);
  });

  it('rejects an unsupported content encoding', async () => {
    await expect(
      readBoundedBody(streamOf(Buffer.from('x')), 'compress')
    ).rejects.toBeInstanceOf(ResponseEncodingError);
  });

  it('rejects multiple content encodings', async () => {
    await expect(
      readBoundedBody(streamOf(Buffer.from('x')), 'gzip, br')
    ).rejects.toBeInstanceOf(ResponseEncodingError);
  });

  it('rejects malformed compressed data', async () => {
    await expect(
      readBoundedBody(streamOf(Buffer.from('not gzip at all')), 'gzip')
    ).rejects.toBeInstanceOf(ResponseEncodingError);
  });

  it('rejects truncated compressed data', async () => {
    const full = gzipSync(Buffer.from('truncated payload '.repeat(100)));
    const truncated = full.subarray(0, full.length - 8);
    await expect(
      readBoundedBody(streamOf(truncated), 'gzip')
    ).rejects.toBeInstanceOf(ResponseEncodingError);
  });

  it('stops immediately when the signal is already aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      readBoundedBody(streamOf(Buffer.from('x')), undefined, {
        signal: controller.signal,
      })
    ).rejects.toThrow();
  });
});
