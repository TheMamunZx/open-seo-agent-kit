/**
 * Open SEO Crawler — URL validation and normalization.
 *
 * Validates and canonicalizes URLs before any network connection is made.
 * Accepts only http/https, rejects credentials, validates ports, handles
 * IDN hostnames, and rejects IP literals that are not globally routable.
 */

import { classifyAddress, parseIPv4, parseIPv6 } from './ip.js';
import { UrlValidationError } from './errors.js';

/** Options controlling URL acceptance. */
export interface UrlPolicyOptions {
  /**
   * Explicitly permitted non-default ports. By default only 80 (http) and
   * 443 (https) are allowed.
   */
  readonly allowedPorts?: ReadonlySet<number>;
}

/** A validated, normalized URL. */
export interface ValidatedUrl {
  /** The normalized absolute URL string. */
  readonly href: string;
  /** Lowercased hostname (punycoded IDN). IPv6 literals keep brackets. */
  readonly hostname: string;
  /** The effective port. */
  readonly port: number;
  /** 'http:' or 'https:'. */
  readonly protocol: 'http:' | 'https:';
}

const DEFAULT_PORTS: Record<string, number> = { 'http:': 80, 'https:': 443 };

/** A structurally normalized URL (no SSRF classification). */
export interface NormalizedUrl {
  readonly href: string;
  readonly hostname: string;
  readonly port: number;
  readonly protocol: 'http:' | 'https:';
  readonly origin: string;
}

/**
 * Structurally normalize a URL: require http/https, reject credentials,
 * strip the fragment, lowercase the host, apply default ports.
 *
 * This performs NO address classification. SSRF/private-network enforcement
 * happens at fetch time (SafeHttpClient + pinned DNS lookup). Returns null if
 * the URL is not a usable http(s) URL.
 */
export function normalizeUrl(input: string): NormalizedUrl | null {
  if (typeof input !== 'string' || input.trim() === '') return null;
  let parsed: URL;
  try {
    parsed = new URL(input);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  if (parsed.username !== '' || parsed.password !== '') return null;
  if (parsed.hostname === '') return null;
  parsed.hash = '';
  const port = parsed.port === '' ? DEFAULT_PORTS[parsed.protocol]! : Number(parsed.port);
  return {
    href: parsed.href,
    hostname: parsed.hostname.toLowerCase(),
    port,
    protocol: parsed.protocol as 'http:' | 'https:',
    origin: parsed.origin,
  };
}

/**
 * Strip surrounding brackets from an IPv6 hostname as returned by URL.
 */
export function unbracketHost(hostname: string): string {
  if (hostname.startsWith('[') && hostname.endsWith(']')) {
    return hostname.slice(1, -1);
  }
  return hostname;
}

/**
 * Validate and normalize a URL. Throws UrlValidationError on rejection.
 *
 * This performs no DNS resolution. Forbidden IP *literals* are rejected here;
 * hostnames are validated at connection time by the DNS-pinning lookup.
 */
export function validateUrl(input: string, options: UrlPolicyOptions = {}): ValidatedUrl {
  if (typeof input !== 'string' || input.trim() === '') {
    throw new UrlValidationError('URL must be a non-empty string.');
  }

  let parsed: URL;
  try {
    parsed = new URL(input);
  } catch {
    throw new UrlValidationError(`Malformed URL: ${redact(input)}`);
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new UrlValidationError(
      `Unsupported protocol "${parsed.protocol}". Only http: and https: are allowed.`
    );
  }

  if (parsed.username !== '' || parsed.password !== '') {
    throw new UrlValidationError('URLs with embedded credentials are not allowed.');
  }

  const effectivePort = parsed.port === '' ? DEFAULT_PORTS[parsed.protocol]! : Number(parsed.port);
  const defaultPort = DEFAULT_PORTS[parsed.protocol]!;
  const allowedPorts = options.allowedPorts ?? new Set<number>();
  if (effectivePort !== defaultPort && !allowedPorts.has(effectivePort)) {
    throw new UrlValidationError(
      `Port ${effectivePort} is not allowed. Only ${defaultPort} is permitted by default; custom ports require explicit configuration.`
    );
  }

  const hostname = parsed.hostname.toLowerCase();
  if (hostname === '') {
    throw new UrlValidationError('URL must include a hostname.');
  }

  // Reject IP literals that are not globally routable.
  const bare = unbracketHost(hostname);
  if (parseIPv4(bare) !== null || parseIPv6(bare) !== null) {
    const classification = classifyAddress(bare);
    if (classification === null || !classification.allowed) {
      throw new UrlValidationError(
        `IP literal "${bare}" is not permitted: ${classification?.reason ?? 'invalid address'}.`
      );
    }
  }

  return {
    href: parsed.href,
    hostname,
    port: effectivePort,
    protocol: parsed.protocol as 'http:' | 'https:',
  };
}

/** Redact credentials from a URL string for safe error messages. */
export function redact(input: string): string {
  try {
    const parsed = new URL(input);
    if (parsed.username !== '' || parsed.password !== '') {
      parsed.username = 'redacted';
      parsed.password = 'redacted';
    }
    return parsed.href;
  } catch {
    return '<unparseable url>';
  }
}
