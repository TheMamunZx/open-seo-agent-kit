/**
 * Open SEO Crawler — IP address parsing and classification.
 *
 * Deny-by-default: an address is permitted only if it is globally routable
 * and not in any IANA special-purpose range. IPv4-mapped IPv6 addresses are
 * normalized to IPv4 before classification.
 *
 * Reference: IANA IPv4 and IPv6 Special-Purpose Address Registries.
 * https://www.iana.org/assignments/iana-ipv4-special-registry/
 * https://www.iana.org/assignments/iana-ipv6-special-registry/
 */

/** Result of classifying a literal IP address. */
export interface AddressClassification {
  /** The normalized textual address (IPv4-mapped IPv6 normalized to IPv4). */
  readonly address: string;
  /** Address family after normalization. */
  readonly family: 4 | 6;
  /** Whether the address is permitted (globally routable, not special-purpose). */
  readonly allowed: boolean;
  /** Human-readable reason when not allowed. */
  readonly reason?: string;
}

/* ---------------------------- IPv4 parsing ---------------------------- */

/**
 * Parse a dotted-quad IPv4 address to a 32-bit unsigned integer.
 * Rejects ambiguous representations: leading zeros, hex, octal, shorthand.
 */
export function parseIPv4(input: string): number | null {
  const parts = input.split('.');
  if (parts.length !== 4) return null;

  let value = 0;
  for (const part of parts) {
    if (!/^(0|[1-9]\d{0,2})$/.test(part)) return null; // no leading zeros, decimal only
    const octet = Number(part);
    if (octet > 255) return null;
    value = value * 256 + octet;
  }
  return value >>> 0;
}

/* ---------------------------- IPv6 parsing ---------------------------- */

/**
 * Parse an IPv6 address to its 16-byte representation.
 * Supports "::" compression and an embedded IPv4 tail.
 */
export function parseIPv6(input: string): Uint8Array | null {
  // Strip zone id (e.g. fe80::1%eth0) — never accepted for public targets.
  const zoneIndex = input.indexOf('%');
  const text = zoneIndex >= 0 ? input.slice(0, zoneIndex) : input;

  if (text === '') return null;
  const hasDoubleColon = text.includes('::');
  if (text.split('::').length > 2) return null; // more than one "::"

  const [leftRaw, rightRaw] = text.split('::');
  const left = leftRaw === undefined || leftRaw === '' ? [] : leftRaw.split(':');
  const right = rightRaw === undefined || rightRaw === '' ? [] : rightRaw.split(':');

  // Handle embedded IPv4 in the final group.
  const expandTail = (groups: string[]): string[] | null => {
    if (groups.length === 0) return groups;
    const last = groups[groups.length - 1]!;
    if (last.includes('.')) {
      const v4 = parseIPv4(last);
      if (v4 === null) return null;
      const hi = (v4 >>> 16) & 0xffff;
      const lo = v4 & 0xffff;
      return [...groups.slice(0, -1), hi.toString(16), lo.toString(16)];
    }
    return groups;
  };

  const leftGroups = expandTail(left);
  const rightGroups = expandTail(right);
  if (leftGroups === null || rightGroups === null) return null;

  const validate = (groups: string[]): boolean =>
    groups.every((g) => /^[0-9a-fA-F]{1,4}$/.test(g));
  if (!validate(leftGroups) || !validate(rightGroups)) return null;

  let groups: string[];
  if (hasDoubleColon) {
    const missing = 8 - (leftGroups.length + rightGroups.length);
    if (missing < 1) return null;
    groups = [...leftGroups, ...Array<string>(missing).fill('0'), ...rightGroups];
  } else {
    if (leftGroups.length !== 8) return null;
    groups = leftGroups;
  }

  if (groups.length !== 8) return null;

  const bytes = new Uint8Array(16);
  for (let i = 0; i < 8; i++) {
    const value = parseInt(groups[i]!, 16);
    bytes[i * 2] = (value >>> 8) & 0xff;
    bytes[i * 2 + 1] = value & 0xff;
  }
  return bytes;
}

/* --------------------------- Prefix helpers --------------------------- */

interface V4Range {
  readonly network: number;
  readonly prefix: number;
  readonly reason: string;
}

const V4_BLOCKED: readonly V4Range[] = [
  { network: 0x00000000, prefix: 8, reason: 'this-network (0.0.0.0/8)' },
  { network: 0x0a000000, prefix: 8, reason: 'private (10.0.0.0/8)' },
  { network: 0x64400000, prefix: 10, reason: 'carrier-grade NAT (100.64.0.0/10)' },
  { network: 0x7f000000, prefix: 8, reason: 'loopback (127.0.0.0/8)' },
  { network: 0xa9fe0000, prefix: 16, reason: 'link-local / cloud metadata (169.254.0.0/16)' },
  { network: 0xac100000, prefix: 12, reason: 'private (172.16.0.0/12)' },
  { network: 0xc0000000, prefix: 24, reason: 'IETF protocol assignments (192.0.0.0/24)' },
  { network: 0xc0000200, prefix: 24, reason: 'documentation TEST-NET-1 (192.0.2.0/24)' },
  { network: 0xc0586300, prefix: 24, reason: '6to4 relay anycast (192.88.99.0/24)' },
  { network: 0xc0a80000, prefix: 16, reason: 'private (192.168.0.0/16)' },
  { network: 0xc6120000, prefix: 15, reason: 'benchmarking (198.18.0.0/15)' },
  { network: 0xc6336400, prefix: 24, reason: 'documentation TEST-NET-2 (198.51.100.0/24)' },
  { network: 0xcb007100, prefix: 24, reason: 'documentation TEST-NET-3 (203.0.113.0/24)' },
  { network: 0xe0000000, prefix: 4, reason: 'multicast (224.0.0.0/4)' },
  { network: 0xf0000000, prefix: 4, reason: 'reserved / broadcast (240.0.0.0/4)' },
];

function v4Mask(prefix: number): number {
  return prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
}

function classifyV4(value: number): { allowed: boolean; reason?: string } {
  for (const range of V4_BLOCKED) {
    if (((value & v4Mask(range.prefix)) >>> 0) === (range.network & v4Mask(range.prefix)) >>> 0) {
      return { allowed: false, reason: range.reason };
    }
  }
  return { allowed: true };
}

interface V6Range {
  readonly bytes: string;
  readonly prefix: number;
  readonly reason: string;
}

// Deny-by-default: only 2000::/3 is considered global unicast, then these
// special-purpose ranges inside/outside it are blocked.
const V6_BLOCKED: readonly V6Range[] = [
  { bytes: '0000:0000:0000:0000:0000:0000:0000:0000', prefix: 128, reason: 'unspecified (::/128)' },
  { bytes: '0000:0000:0000:0000:0000:0000:0000:0001', prefix: 128, reason: 'loopback (::1/128)' },
  { bytes: '0064:ff9b:0000:0000:0000:0000:0000:0000', prefix: 96, reason: 'NAT64 (64:ff9b::/96)' },
  { bytes: '0064:ff9b:0001:0000:0000:0000:0000:0000', prefix: 48, reason: 'NAT64 (64:ff9b:1::/48)' },
  { bytes: '0100:0000:0000:0000:0000:0000:0000:0000', prefix: 64, reason: 'discard-only (100::/64)' },
  { bytes: '2001:0000:0000:0000:0000:0000:0000:0000', prefix: 32, reason: 'Teredo (2001::/32)' },
  { bytes: '2001:0002:0000:0000:0000:0000:0000:0000', prefix: 48, reason: 'benchmarking (2001:2::/48)' },
  { bytes: '2001:0010:0000:0000:0000:0000:0000:0000', prefix: 28, reason: 'ORCHID (2001:10::/28)' },
  { bytes: '2001:0db8:0000:0000:0000:0000:0000:0000', prefix: 32, reason: 'documentation (2001:db8::/32)' },
  { bytes: '2002:0000:0000:0000:0000:0000:0000:0000', prefix: 16, reason: '6to4 (2002::/16)' },
  { bytes: 'fc00:0000:0000:0000:0000:0000:0000:0000', prefix: 7, reason: 'unique-local (fc00::/7)' },
  { bytes: 'fe80:0000:0000:0000:0000:0000:0000:0000', prefix: 10, reason: 'link-local (fe80::/10)' },
  { bytes: 'ff00:0000:0000:0000:0000:0000:0000:0000', prefix: 8, reason: 'multicast (ff00::/8)' },
];

const V6_GLOBAL_UNICAST = parseIPv6('2000::')!;

function inPrefix(bytes: Uint8Array, network: Uint8Array, prefix: number): boolean {
  const fullBytes = Math.floor(prefix / 8);
  for (let i = 0; i < fullBytes; i++) {
    if (bytes[i] !== network[i]) return false;
  }
  const remainder = prefix % 8;
  if (remainder === 0) return true;
  const mask = (0xff << (8 - remainder)) & 0xff;
  return (bytes[fullBytes]! & mask) === (network[fullBytes]! & mask);
}

function classifyV6(bytes: Uint8Array): { allowed: boolean; reason?: string } {
  // IPv4-mapped ::ffff:0:0/96 → normalize to IPv4.
  const isMapped =
    bytes.slice(0, 10).every((b) => b === 0) && bytes[10] === 0xff && bytes[11] === 0xff;
  if (isMapped) {
    const v4 = ((bytes[12]! << 24) | (bytes[13]! << 16) | (bytes[14]! << 8) | bytes[15]!) >>> 0;
    const result = classifyV4(v4);
    return result.allowed
      ? result
      : { allowed: false, reason: `IPv4-mapped IPv6 → ${result.reason}` };
  }

  for (const range of V6_BLOCKED) {
    const network = parseIPv6(range.bytes)!;
    if (inPrefix(bytes, network, range.prefix)) {
      return { allowed: false, reason: range.reason };
    }
  }

  // Deny-by-default: only global unicast 2000::/3 is permitted.
  if (!inPrefix(bytes, V6_GLOBAL_UNICAST, 3)) {
    return { allowed: false, reason: 'not global unicast (outside 2000::/3)' };
  }

  return { allowed: true };
}

/* ----------------------------- Public API ----------------------------- */

export function formatIPv6(bytes: Uint8Array): string {
  const groups: string[] = [];
  for (let i = 0; i < 16; i += 2) {
    groups.push(((bytes[i]! << 8) | bytes[i + 1]!).toString(16));
  }
  return groups.join(':');
}

/**
 * Classify a literal IP address. Returns null if the input is not a valid
 * IPv4 or IPv6 literal.
 */
export function classifyAddress(input: string): AddressClassification | null {
  const v4 = parseIPv4(input);
  if (v4 !== null) {
    const result = classifyV4(v4);
    return {
      address: input,
      family: 4,
      allowed: result.allowed,
      ...(result.reason !== undefined ? { reason: result.reason } : {}),
    };
  }

  const v6 = parseIPv6(input);
  if (v6 !== null) {
    const isMapped =
      v6.slice(0, 10).every((b) => b === 0) && v6[10] === 0xff && v6[11] === 0xff;
    const result = classifyV6(v6);
    const normalized = isMapped
      ? `${v6[12]}.${v6[13]}.${v6[14]}.${v6[15]}`
      : formatIPv6(v6);
    return {
      address: normalized,
      family: isMapped ? 4 : 6,
      allowed: result.allowed,
      ...(result.reason !== undefined ? { reason: result.reason } : {}),
    };
  }

  return null;
}

/** Whether the literal IP address is permitted (globally routable). */
export function isAllowedAddress(input: string): boolean {
  const result = classifyAddress(input);
  return result !== null && result.allowed;
}

/** Whether the literal IP address is forbidden or unparseable. */
export function isForbiddenAddress(input: string): boolean {
  return !isAllowedAddress(input);
}
