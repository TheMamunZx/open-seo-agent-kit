/**
 * Open SEO Crawler — streaming response resource limits.
 *
 * Counts actual compressed and decompressed bytes as they stream. Never
 * trusts Content-Length. Aborts oversized responses immediately and maps
 * malformed compressed data to a typed encoding error.
 */

import { Readable, Transform } from 'node:stream';
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';
import {
  RequestCancelledError,
  ResourceLimitError,
  ResponseEncodingError,
} from './errors.js';

/** Configurable limits, clamped to safe hard maximums. */
export interface BodyLimitOptions {
  /** Max compressed bytes on the wire. Default 2 MiB. */
  readonly compressedLimit?: number;
  /** Max decompressed bytes. Default 2 MiB. */
  readonly decompressedLimit?: number;
  /** Hard ceiling for compressedLimit. Default 16 MiB. */
  readonly maxCompressedHard?: number;
  /** Hard ceiling for decompressedLimit. Default 16 MiB. */
  readonly maxDecompressedHard?: number;
}

const DEFAULTS = {
  compressedLimit: 2 * 1024 * 1024,
  decompressedLimit: 2 * 1024 * 1024,
  maxCompressedHard: 16 * 1024 * 1024,
  maxDecompressedHard: 16 * 1024 * 1024,
} as const;

/** Effective, clamped limits. */
export interface EffectiveLimits {
  readonly compressedLimit: number;
  readonly decompressedLimit: number;
}

export function resolveLimits(options: BodyLimitOptions = {}): EffectiveLimits {
  const maxC = options.maxCompressedHard ?? DEFAULTS.maxCompressedHard;
  const maxD = options.maxDecompressedHard ?? DEFAULTS.maxDecompressedHard;
  return {
    compressedLimit: Math.min(options.compressedLimit ?? DEFAULTS.compressedLimit, maxC),
    decompressedLimit: Math.min(options.decompressedLimit ?? DEFAULTS.decompressedLimit, maxD),
  };
}

function createDecompressor(encoding: string): Transform | null {
  switch (encoding) {
    case '':
    case 'identity':
      return null;
    case 'gzip':
    case 'x-gzip':
      return createGunzip();
    case 'deflate':
      return createInflate();
    case 'br':
      return createBrotliDecompress();
    default:
      throw new ResponseEncodingError(`Unsupported content-encoding: "${encoding}".`);
  }
}

/**
 * Determine the single decompressor for a Content-Encoding header value.
 * "identity" tokens are ignored. Multiple real encodings are rejected.
 */
function decompressorFor(contentEncoding: string | undefined): Transform | null {
  if (!contentEncoding) return null;
  const tokens = contentEncoding
    .split(',')
    .map((t) => t.trim().toLowerCase())
    .filter((t) => t !== '' && t !== 'identity');
  if (tokens.length === 0) return null;
  if (tokens.length > 1) {
    throw new ResponseEncodingError(
      `Multiple content-encodings are not supported: "${contentEncoding}".`
    );
  }
  return createDecompressor(tokens[0]!);
}

/**
 * Read a response stream into a bounded Buffer, enforcing compressed and
 * decompressed limits with streaming counts.
 */
export async function readBoundedBody(
  source: Readable,
  contentEncoding: string | undefined,
  options: BodyLimitOptions & { signal?: AbortSignal } = {}
): Promise<Buffer> {
  const { compressedLimit, decompressedLimit } = resolveLimits(options);
  const signal = options.signal;

  if (signal?.aborted) {
    source.destroy();
    throw new RequestCancelledError('Request was cancelled before body read.', {
      cause: signal.reason,
    });
  }

  const decompressor = decompressorFor(contentEncoding);
  const chunks: Buffer[] = [];
  let compressedTotal = 0;
  let decompressedTotal = 0;

  const onAbort = (): void => {
    source.destroy(new RequestCancelledError('Request cancelled during body read.', {
      cause: signal?.reason,
    }));
  };
  signal?.addEventListener('abort', onAbort, { once: true });

  // Count compressed bytes on the wire as they arrive.
  const onData = (chunk: Buffer): void => {
    compressedTotal += chunk.length;
    if (compressedTotal > compressedLimit) {
      source.destroy(
        new ResourceLimitError(
          `Compressed transfer exceeded ${compressedLimit} bytes.`
        )
      );
    }
  };
  source.on('data', onData);

  const stream: AsyncIterable<Buffer> = decompressor
    ? (source.pipe(decompressor) as unknown as AsyncIterable<Buffer>)
    : (source as unknown as AsyncIterable<Buffer>);

  try {
    for await (const chunk of stream) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
      decompressedTotal += buf.length;
      if (decompressedTotal > decompressedLimit) {
        source.destroy();
        decompressor?.destroy();
        throw new ResourceLimitError(
          `Decompressed body exceeded ${decompressedLimit} bytes.`
        );
      }
      chunks.push(buf);
    }
  } catch (error) {
    source.destroy();
    decompressor?.destroy();
    if (error instanceof ResourceLimitError || error instanceof RequestCancelledError) {
      throw error;
    }
    if (error instanceof ResponseEncodingError) {
      throw error;
    }
    // zlib data/stream errors (malformed or truncated payload).
    throw new ResponseEncodingError(
      'Failed to decode response body (malformed or truncated compressed data).',
      { cause: error }
    );
  } finally {
    source.off('data', onData);
    signal?.removeEventListener('abort', onAbort);
  }

  return Buffer.concat(chunks);
}
