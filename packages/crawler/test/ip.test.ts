/**
 * IP classification tests (SSRF foundation).
 */
import { describe, it, expect } from 'vitest';
import {
  parseIPv4,
  parseIPv6,
  classifyAddress,
  isAllowedAddress,
  isForbiddenAddress,
} from '../src/ip.js';

describe('IPv4 parsing', () => {
  it('parses valid dotted quads', () => {
    expect(parseIPv4('0.0.0.0')).toBe(0);
    expect(parseIPv4('127.0.0.1')).toBe(0x7f000001);
    expect(parseIPv4('255.255.255.255')).toBe(0xffffffff);
    expect(parseIPv4('8.8.8.8')).toBe(0x08080808);
  });

  it('rejects ambiguous / malformed representations', () => {
    expect(parseIPv4('010.0.0.1')).toBeNull(); // leading zero (octal ambiguity)
    expect(parseIPv4('0x7f.0.0.1')).toBeNull(); // hex
    expect(parseIPv4('127.1')).toBeNull(); // shorthand
    expect(parseIPv4('256.0.0.1')).toBeNull(); // out of range
    expect(parseIPv4('1.2.3')).toBeNull();
    expect(parseIPv4('1.2.3.4.5')).toBeNull();
    expect(parseIPv4('')).toBeNull();
  });
});

describe('IPv6 parsing', () => {
  it('parses full and compressed forms', () => {
    expect(parseIPv6('::1')).toEqual(
      new Uint8Array(16).fill(0).map((_, i) => (i === 15 ? 1 : 0))
    );
    expect(parseIPv6('2001:db8::1')).not.toBeNull();
    expect(parseIPv6('::ffff:127.0.0.1')).not.toBeNull();
    expect(parseIPv6('2001:0db8:0000:0000:0000:0000:0000:0001')).not.toBeNull();
  });

  it('rejects malformed IPv6', () => {
    expect(parseIPv6('2001:db8:::1')).toBeNull();
    expect(parseIPv6('12345::1')).toBeNull();
    expect(parseIPv6('::1::2')).toBeNull();
    expect(parseIPv6('')).toBeNull();
  });
});

describe('IPv4 classification', () => {
  const forbidden: Array<[string, string]> = [
    ['10.0.0.1', 'RFC1918 10/8'],
    ['172.16.0.1', 'RFC1918 172.16/12'],
    ['192.168.1.1', 'RFC1918 192.168/16'],
    ['127.0.0.1', 'loopback'],
    ['169.254.1.1', 'link-local'],
    ['169.254.169.254', 'cloud metadata'],
    ['100.64.0.1', 'CGNAT'],
    ['0.0.0.0', 'unspecified/this-network'],
    ['192.0.2.1', 'documentation TEST-NET-1'],
    ['198.51.100.1', 'documentation TEST-NET-2'],
    ['203.0.113.1', 'documentation TEST-NET-3'],
    ['198.18.0.1', 'benchmarking'],
    ['224.0.0.1', 'multicast'],
    ['240.0.0.1', 'reserved'],
    ['255.255.255.255', 'broadcast'],
  ];

  for (const [address, label] of forbidden) {
    it(`rejects ${address} (${label})`, () => {
      expect(isForbiddenAddress(address)).toBe(true);
      expect(classifyAddress(address)?.allowed).toBe(false);
    });
  }

  const allowed = ['8.8.8.8', '1.1.1.1', '93.184.216.34', '172.32.0.1', '11.0.0.1'];
  for (const address of allowed) {
    it(`allows public ${address}`, () => {
      expect(isAllowedAddress(address)).toBe(true);
    });
  }
});

describe('IPv6 classification', () => {
  const forbidden: Array<[string, string]> = [
    ['::', 'unspecified'],
    ['::1', 'loopback'],
    ['fe80::1', 'link-local'],
    ['fc00::1', 'unique-local'],
    ['fd12:3456::1', 'unique-local (fd)'],
    ['ff02::1', 'multicast'],
    ['2001:db8::1', 'documentation'],
    ['2002::1', '6to4'],
    ['64:ff9b::1', 'NAT64'],
    ['100::1', 'discard-only'],
  ];

  for (const [address, label] of forbidden) {
    it(`rejects ${address} (${label})`, () => {
      expect(isForbiddenAddress(address)).toBe(true);
    });
  }

  it('allows global unicast', () => {
    expect(isAllowedAddress('2606:4700:4700::1111')).toBe(true);
    expect(isAllowedAddress('2a00:1450:4001::1')).toBe(true);
  });
});

describe('IPv4-mapped IPv6 normalization', () => {
  it('rejects ::ffff:127.0.0.1 (maps to loopback)', () => {
    const c = classifyAddress('::ffff:127.0.0.1');
    expect(c?.allowed).toBe(false);
    expect(c?.address).toBe('127.0.0.1');
    expect(c?.family).toBe(4);
  });

  it('rejects ::ffff:169.254.169.254 (maps to metadata)', () => {
    expect(isForbiddenAddress('::ffff:169.254.169.254')).toBe(true);
  });

  it('rejects ::ffff:10.0.0.1 (maps to private)', () => {
    expect(isForbiddenAddress('::ffff:10.0.0.1')).toBe(true);
  });

  it('allows ::ffff:8.8.8.8 (maps to public)', () => {
    expect(isAllowedAddress('::ffff:8.8.8.8')).toBe(true);
  });
});

describe('Boundary addresses', () => {
  it('handles subnet boundaries correctly', () => {
    // 172.16.0.0/12 spans 172.16.0.0 – 172.31.255.255
    expect(isForbiddenAddress('172.15.255.255')).toBe(false);
    expect(isForbiddenAddress('172.16.0.0')).toBe(true);
    expect(isForbiddenAddress('172.31.255.255')).toBe(true);
    expect(isForbiddenAddress('172.32.0.0')).toBe(false);

    // 10.0.0.0/8
    expect(isForbiddenAddress('9.255.255.255')).toBe(false);
    expect(isForbiddenAddress('10.0.0.0')).toBe(true);
    expect(isForbiddenAddress('10.255.255.255')).toBe(true);
    expect(isForbiddenAddress('11.0.0.0')).toBe(false);
  });
});

describe('Invalid input', () => {
  it('returns null / forbidden for non-IP strings', () => {
    expect(classifyAddress('example.com')).toBeNull();
    expect(isForbiddenAddress('not-an-ip')).toBe(true);
  });
});
