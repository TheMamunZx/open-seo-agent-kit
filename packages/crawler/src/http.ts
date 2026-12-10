/**
 * Open SEO Crawler — Safe HTTP client.
 *
 * GET-only client over node:http / node:https with:
 * - DNS resolution + validation inside the socket lookup (rebinding-safe)
 * - TLS certificate verification and SNI preserved (never disabled)
 * - automatic redirects disabled; each target manually validated
 * - streaming response-size enforcement
 * - AbortSignal across the whole lifecycle
 * - connection reuse disabled (agent: false)
 */

import * as http from 'node:http';
import * as https from 'node:https';
import type { IncomingMessage } from 'node:http';
import { createPinnedLookup, type AuthorizedTarget } from './dns.js';
import { validateUrl, unbracketHost, type UrlPolicyOptions, type ValidatedUrl } from './url.js';
import { parseIPv4, parseIPv6 } from './ip.js';
import { readBoundedBody, type BodyLimitOptions } from './limits.js';
import { extractSecurityHeaders, type SecurityHeaders } from './security-headers.js';
import { extractTlsInfo, type TlsInfo } from './tls-info.js';
import type { TLSSocket } from 'node:tls';
import {
  RedirectError,
  RequestCancelledError,
  RequestTimeoutError,
} from './errors.js';

/** Client configuration. */
export interface SafeHttpClientOptions {
  readonly urlPolicy?: UrlPolicyOptions;
  /** Exact private-target authorizations (tests / controlled use only). */
  readonly authorizedTargets?: readonly AuthorizedTarget[];
  readonly limits?: BodyLimitOptions;
  /** Overall per-attempt timeout in ms. Default 10_000. */
  readonly timeoutMs?: number;
  /** Max redirects followed. Default 5. */
  readonly maxRedirects?: number;
  /** Max response header size in bytes. Default 16 KiB. */
  readonly maxHeaderSize?: number;
  readonly userAgent?: string;
  /** Injectable resolver for tests (A/AAAA answers). */
  readonly resolver?: (hostname: string) => Promise<string[]>;
  /** Additional trusted CA certificate(s) (PEM). Verification stays enabled. */
  readonly ca?: string | Buffer;
}

/** Options for a single GET. */
export interface GetOptions {
  readonly signal?: AbortSignal;
}

/** Bounded HTTP response. */
export interface HttpResponse {
  readonly url: string;
  readonly status: number;
  readonly headers: http.IncomingHttpHeaders;
  readonly finalUrl: string;
  readonly redirectHistory: readonly string[];
  readonly body: Buffer;
  /** Bounded security header observations (final response only). */
  readonly securityHeaders?: SecurityHeaders;
  /** TLS connection metadata (HTTPS final response only). */
  readonly tls?: TlsInfo;
}

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

const DEFAULTS = {
  timeoutMs: 10_000,
  maxRedirects: 5,
  maxHeaderSize: 16 * 1024,
  userAgent: 'OpenSEO-Crawler/0.1 (+https://github.com/open-seo)',
} as const;

function isIpLiteral(host: string): boolean {
  const bare = unbracketHost(host);
  return parseIPv4(bare) !== null || parseIPv6(bare) !== null;
}

interface SingleResponse {
  readonly status: number;
  readonly headers: http.IncomingHttpHeaders;
  readonly body: Buffer;
  readonly securityHeaders?: SecurityHeaders;
  readonly tls?: TlsInfo;
}

export class SafeHttpClient {
  private readonly options: SafeHttpClientOptions;
  private readonly limits: BodyLimitOptions;
  private readonly timeoutMs: number;
  private readonly maxRedirects: number;
  private readonly maxHeaderSize: number;
  private readonly userAgent: string;

  constructor(options: SafeHttpClientOptions = {}) {
    this.options = options;
    this.limits = options.limits ?? {};
    this.timeoutMs = options.timeoutMs ?? DEFAULTS.timeoutMs;
    this.maxRedirects = options.maxRedirects ?? DEFAULTS.maxRedirects;
    this.maxHeaderSize = options.maxHeaderSize ?? DEFAULTS.maxHeaderSize;
    this.userAgent = options.userAgent ?? DEFAULTS.userAgent;
  }

  /**
   * Perform a GET, following validated redirects. Resolves to a bounded
   * response. Throws typed crawler errors on policy, network, limit, or
   * cancellation failures.
   */
  async get(input: string, getOptions: GetOptions = {}): Promise<HttpResponse> {
    const externalSignal = getOptions.signal;
    const redirectHistory: string[] = [];

    let current = validateUrl(input, this.options.urlPolicy ?? {});
    const seen = new Set<string>([current.href]);

    for (let hop = 0; hop <= this.maxRedirects; hop++) {
      if (externalSignal?.aborted) {
        throw new RequestCancelledError('Request cancelled before hop.', {
          cause: externalSignal.reason,
        });
      }

      const response = await this.requestOnce(current, externalSignal);

      if (REDIRECT_STATUSES.has(response.status)) {
        const location = response.headers.location;
        if (typeof location !== 'string' || location === '') {
          throw new RedirectError(
            `Redirect (${response.status}) without a Location header from ${current.href}.`
          );
        }

        let nextUrl: URL;
        try {
          nextUrl = new URL(location, current.href);
        } catch {
          throw new RedirectError(`Malformed redirect Location "${location}".`);
        }

        // Validate the redirect target through the full URL policy.
        const validated = validateUrl(nextUrl.href, this.options.urlPolicy ?? {});

        if (seen.has(validated.href)) {
          throw new RedirectError(`Redirect loop detected at ${validated.href}.`);
        }
        seen.add(validated.href);
        redirectHistory.push(current.href);
        current = validated;
        continue;
      }

      return {
        url: input,
        status: response.status,
        headers: response.headers,
        finalUrl: current.href,
        redirectHistory,
        body: response.body,
        ...(response.securityHeaders ? { securityHeaders: response.securityHeaders } : {}),
        ...(response.tls ? { tls: response.tls } : {}),
      };
    }

    throw new RedirectError(`Exceeded maximum of ${this.maxRedirects} redirects.`);
  }

  /**
   * One validated request/response. DNS + validation happen in the socket
   * lookup; the connection is pinned to the validated address.
   */
  private requestOnce(target: ValidatedUrl, externalSignal?: AbortSignal): Promise<SingleResponse> {
    const controller = new AbortController();
    let abortReason: Error | null = null;

    const onExternalAbort = (): void => {
      abortReason = new RequestCancelledError('Request cancelled.', {
        cause: externalSignal?.reason,
      });
      controller.abort();
    };
    if (externalSignal) {
      if (externalSignal.aborted) onExternalAbort();
      else externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }

    const timer = setTimeout(() => {
      abortReason = new RequestTimeoutError(`Request timed out after ${this.timeoutMs} ms.`);
      controller.abort();
    }, this.timeoutMs);
    if (typeof timer.unref === 'function') timer.unref();

    const lookup = createPinnedLookup({
      ...(this.options.authorizedTargets !== undefined
        ? { authorizedTargets: this.options.authorizedTargets }
        : {}),
      ...(this.options.resolver !== undefined ? { resolve: this.options.resolver } : {}),
      signal: controller.signal,
    });

    const urlObj = new URL(target.href);
    const isHttps = target.protocol === 'https:';
    const transport = isHttps ? https : http;

    const headers: http.OutgoingHttpHeaders = {
      'user-agent': this.userAgent,
      accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'accept-encoding': 'gzip, deflate, br',
    };

    return new Promise<SingleResponse>((resolve, reject) => {
      const requestOptions: https.RequestOptions = {
        method: 'GET',
        lookup,
        agent: false, // no connection reuse
        headers,
        maxHeaderSize: this.maxHeaderSize,
        ...(isHttps && !isIpLiteral(target.hostname)
          ? { servername: unbracketHost(target.hostname) }
          : {}),
        ...(this.options.ca !== undefined ? { ca: this.options.ca } : {}),
      };

      const req = transport.request(urlObj, requestOptions);

      const onAbort = (): void => {
        req.destroy(abortReason ?? new RequestCancelledError('Request cancelled.'));
      };
      controller.signal.addEventListener('abort', onAbort, { once: true });

      const cleanup = (): void => {
        clearTimeout(timer);
        controller.signal.removeEventListener('abort', onAbort);
        if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort);
      };

      req.on('error', (error: Error) => {
        cleanup();
        reject(abortReason ?? error);
      });

      req.on('response', (res: IncomingMessage) => {
        const status = res.statusCode ?? 0;

        // For redirects, do not buffer the body: free the socket immediately.
        if (REDIRECT_STATUSES.has(status)) {
          res.resume();
          cleanup();
          resolve({ status, headers: res.headers, body: Buffer.alloc(0) });
          return;
        }

        const retrievedAt = new Date();
        // Capture observations while the socket is still open.
        const distinct =
          (res as IncomingMessage & { headersDistinct?: Record<string, string[]> })
            .headersDistinct ?? {};
        const securityHeaders = extractSecurityHeaders(distinct, retrievedAt);
        const tls =
          isHttps && res.socket
            ? extractTlsInfo(res.socket as TLSSocket, retrievedAt)
            : undefined;

        readBoundedBody(res, res.headers['content-encoding'], {
          ...this.limits,
          signal: controller.signal,
        }).then(
          (body) => {
            cleanup();
            resolve({
              status,
              headers: res.headers,
              body,
              securityHeaders,
              ...(tls ? { tls } : {}),
            });
          },
          (error: unknown) => {
            cleanup();
            req.destroy();
            reject(abortReason ?? error);
          }
        );
      });

      req.end();
    });
  }
}
