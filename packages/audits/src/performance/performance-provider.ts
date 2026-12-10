/**
 * Fixed external provider transport (Google CrUX / PageSpeed only).
 *
 * This is a narrowly scoped transport for two hardcoded official HTTPS
 * endpoints. It is NOT a general fetch proxy and does not touch SafeHttpClient
 * or its website URL protections. Origins are fixed and never configurable.
 */

/** The only origins reachable through this transport. */
export const ALLOWED_PROVIDER_ORIGINS: readonly string[] = [
  'https://chromeuxreport.googleapis.com',
  'https://pagespeedonline.googleapis.com',
];

/** Bounded provider error (never contains credentials). */
export class ProviderError extends Error {
  readonly code: string;
  constructor(code: string, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'ProviderError';
    this.code = code;
  }
}

/** Request shape for the provider transport. */
export interface ProviderRequest {
  readonly method: 'GET' | 'POST';
  readonly body?: string;
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
  readonly maxBodyBytes?: number;
}

/** Response shape from the provider transport. */
export interface ProviderResponse {
  readonly status: number;
  readonly body: string;
}

/** Injectable transport (tests supply a mock; production uses fetch). */
export type ProviderTransport = (url: string, request: ProviderRequest) => Promise<ProviderResponse>;

/** Redact API keys / tokens from a string (URLs or messages). */
export function redactSecrets(text: string, apiKey?: string): string {
  let out = text.replace(/([?&](?:key|api_key|apikey)=)[^&\s]+/gi, '$1REDACTED');
  if (apiKey && apiKey.length > 0) {
    out = out.split(apiKey).join('REDACTED');
  }
  return out;
}

/** Assert the URL targets one of the fixed provider origins. */
export function assertProviderUrl(url: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new ProviderError('invalid-url', 'Provider URL is malformed.');
  }
  if (parsed.protocol !== 'https:') {
    throw new ProviderError('invalid-url', 'Provider URL must use HTTPS.');
  }
  if (!ALLOWED_PROVIDER_ORIGINS.includes(parsed.origin)) {
    throw new ProviderError('forbidden-origin', `Origin ${parsed.origin} is not an allowed provider.`);
  }
  return parsed;
}

/** Safely parse JSON; returns null on malformed input. */
export function safeParseJson(text: string): unknown | null {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

const DEFAULTS = {
  timeoutMs: 10_000,
  maxBodyBytes: 5 * 1024 * 1024,
} as const;

/**
 * Default fetch-based transport for the fixed Google provider origins.
 * Enforces origin allow-list, timeout, AbortSignal, redirect rejection and a
 * bounded response body.
 */
export function createFetchTransport(): ProviderTransport {
  return async (url, request) => {
    assertProviderUrl(url);

    const timeoutMs = request.timeoutMs ?? DEFAULTS.timeoutMs;
    const maxBodyBytes = request.maxBodyBytes ?? DEFAULTS.maxBodyBytes;

    const signals: AbortSignal[] = [AbortSignal.timeout(timeoutMs)];
    if (request.signal) signals.push(request.signal);
    const signal = AbortSignal.any(signals);

    const response = await fetch(url, {
      method: request.method,
      ...(request.body !== undefined ? { body: request.body } : {}),
      headers: { 'content-type': 'application/json' },
      signal,
      redirect: 'error', // reject unexpected redirects
    });

    // Bounded body read.
    let body = '';
    if (response.body) {
      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          total += value.byteLength;
          if (total > maxBodyBytes) {
            await reader.cancel();
            throw new ProviderError('response-too-large', 'Provider response exceeded the size limit.');
          }
          chunks.push(value);
        }
      }
      body = Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf8');
    }

    return { status: response.status, body };
  };
}
