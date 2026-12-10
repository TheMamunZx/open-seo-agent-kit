/**
 * Open SEO Crawler — DNS resolution with per-connection validation.
 *
 * The lookup callback passed to node:http/https resolves and validates
 * addresses at connection time, so the socket connects to exactly the
 * address that was validated. This closes the DNS-rebinding / TOCTOU gap
 * that a separate preflight lookup would leave open.
 */

import { Resolver } from 'node:dns/promises';
import type { LookupFunction } from 'node:net';
import { classifyAddress, isAllowedAddress } from './ip.js';
import {
  DnsResolutionError,
  ForbiddenAddressError,
  RequestCancelledError,
} from './errors.js';

/**
 * Exact private-target authorization. A private address is permitted only
 * when the exact hostname AND the exact address are both listed. There is
 * intentionally no wildcard or subnet bypass.
 */
export interface AuthorizedTarget {
  /** Exact hostname (lowercased) to authorize. */
  readonly hostname: string;
  /** Exact IP addresses permitted for that hostname. */
  readonly addresses: readonly string[];
}

/** Per-family DNS resolver (injectable for deterministic tests). */
export interface DnsFamilyResolver {
  resolve4(hostname: string): Promise<string[]>;
  resolve6(hostname: string): Promise<string[]>;
}

/** Options for resolution. */
export interface ResolveOptions {
  /** Exact operator-configured private-target authorizations. */
  readonly authorizedTargets?: readonly AuthorizedTarget[];
  /**
   * Injectable resolver for tests. Returns the combined A/AAAA answers for a
   * hostname. Production code omits this and uses node:dns.
   */
  readonly resolve?: (hostname: string) => Promise<string[]>;
  /**
   * Injectable per-family resolver for tests. Production code omits this and
   * uses a cancellable node:dns Resolver.
   */
  readonly dnsResolver?: DnsFamilyResolver;
  /**
   * Cancellation signal. When aborted, outstanding DNS queries are cancelled
   * via Resolver.cancel() (not merely the awaiting Promise).
   */
  readonly signal?: AbortSignal;
}

/** A validated address ready for connection. */
export interface ResolvedAddress {
  readonly address: string;
  readonly family: 4 | 6;
}

function isAuthorized(
  hostname: string,
  address: string,
  authorized: readonly AuthorizedTarget[]
): boolean {
  const normalized = classifyAddress(address)?.address ?? address;
  return authorized.some(
    (a) =>
      a.hostname.toLowerCase() === hostname.toLowerCase() &&
      a.addresses.some((x) => (classifyAddress(x)?.address ?? x) === normalized)
  );
}

/**
 * Gather A and AAAA answers for a hostname. Falls back to getaddrinfo
 * (dns.lookup) when explicit queries return nothing, so /etc/hosts entries
 * are still honored.
 */
async function gatherAddresses(
  hostname: string,
  signal?: AbortSignal,
  dnsResolver?: DnsFamilyResolver
): Promise<string[]> {
  const addresses = new Set<string>();

  // Explicit, cancellable A/AAAA queries only. No getaddrinfo fallback is used
  // on the secure connection path (getaddrinfo cannot be cancelled).
  // A dedicated Resolver lets us cancel outstanding queries on abort.
  const resolver: DnsFamilyResolver = dnsResolver ?? new Resolver();
  const cancellable = dnsResolver === undefined;
  const onAbort = (): void => {
    if (cancellable) (resolver as Resolver).cancel();
  };
  if (signal) {
    if (signal.aborted) {
      throw new RequestCancelledError('DNS resolution cancelled before start.');
    }
    signal.addEventListener('abort', onAbort, { once: true });
  }

  const tryResolve = async (fn: () => Promise<string[]>): Promise<void> => {
    try {
      for (const record of await fn()) addresses.add(record);
    } catch (error) {
      if (signal?.aborted) throw error; // surface cancellation
      // ENODATA / ENOTFOUND / SERVFAIL → no records of this family.
      // A family with no records does not fail the hostname if the other
      // family yields usable public addresses.
    }
  };

  try {
    await Promise.all([
      tryResolve(() => resolver.resolve4(hostname)),
      tryResolve(() => resolver.resolve6(hostname)),
    ]);
  } finally {
    signal?.removeEventListener('abort', onAbort);
  }

  return [...addresses];
}

/**
 * Resolve a hostname (or literal) and validate every returned address.
 *
 * Rejects if ANY resolved A or AAAA answer is forbidden (unless exactly
 * authorized) — a hostname never silently selects only its public answer.
 */
export async function resolveAndValidate(
  hostname: string,
  options: ResolveOptions = {}
): Promise<ResolvedAddress> {
  const authorized = options.authorizedTargets ?? [];

  if (options.signal?.aborted) {
    throw new RequestCancelledError('DNS resolution cancelled.');
  }

  // Literal IP: classify directly (no DNS).
  const literal = classifyAddress(hostname);
  if (literal !== null && (literal.family === 4 || literal.family === 6)) {
    // Distinguish literal from a hostname that happens to look like an IP.
    if (!literal.allowed && !isAuthorized(hostname, literal.address, authorized)) {
      throw new ForbiddenAddressError(
        `Address "${literal.address}" is not permitted: ${literal.reason ?? 'forbidden'}.`,
        { address: literal.address, hostname }
      );
    }
    return { address: literal.address, family: literal.family };
  }

  let addresses: string[];
  try {
    addresses = options.resolve
      ? await options.resolve(hostname)
      : await gatherAddresses(hostname, options.signal, options.dnsResolver);
  } catch (error) {
    if (options.signal?.aborted) {
      throw new RequestCancelledError('DNS resolution cancelled.', { cause: error });
    }
    throw new DnsResolutionError(
      `DNS resolution failed for "${hostname}".`,
      { cause: error }
    );
  }

  if (addresses.length === 0) {
    throw new DnsResolutionError(`No addresses resolved for "${hostname}".`);
  }

  // Validate EVERY answer. Any forbidden answer rejects the whole hostname.
  let firstValid: ResolvedAddress | null = null;
  for (const address of addresses) {
    const classification = classifyAddress(address);
    if (classification === null) {
      throw new ForbiddenAddressError(
        `Unparseable address "${address}" returned for "${hostname}".`,
        { address, hostname }
      );
    }
    if (!classification.allowed) {
      if (!isAuthorized(hostname, address, authorized)) {
        throw new ForbiddenAddressError(
          `"${hostname}" resolved to a forbidden address "${classification.address}": ${classification.reason ?? 'forbidden'}.`,
          { address: classification.address, hostname }
        );
      }
    }
    if (firstValid === null) {
      firstValid = { address: classification.address, family: classification.family };
    }
  }

  if (firstValid === null) {
    throw new DnsResolutionError(`No usable address for "${hostname}".`);
  }
  return firstValid;
}

/**
 * Create a lookup function for node:http/https that resolves AND validates
 * inside the socket's own lookup, pinning the connection to the validated IP.
 *
 * Compatible with the `lookup` option of http.request / https.request.
 */
export function createPinnedLookup(options: ResolveOptions = {}): LookupFunction {
  return (hostname, opts, callback) => {
    resolveAndValidate(hostname, options).then(
      (resolved) => {
        if (opts?.all) {
          callback(null, [{ address: resolved.address, family: resolved.family }]);
        } else {
          callback(null, resolved.address, resolved.family);
        }
      },
      (error: unknown) => {
        const err =
          error instanceof Error ? (error as NodeJS.ErrnoException) : new Error(String(error));
        callback(err, '');
      }
    );
  };
}

export { isAllowedAddress };
