/**
 * URL validation and normalization tests.
 */
import { describe, it, expect } from 'vitest';
import { validateUrl, unbracketHost } from '../src/url.js';
import { UrlValidationError } from '../src/errors.js';

describe('Valid URLs', () => {
  it('accepts http and https', () => {
    expect(validateUrl('http://example.com/').protocol).toBe('http:');
    expect(validateUrl('https://example.com/').protocol).toBe('https:');
  });

  it('defaults ports to 80 (http) and 443 (https)', () => {
    expect(validateUrl('http://example.com/').port).toBe(80);
    expect(validateUrl('https://example.com/').port).toBe(443);
  });

  it('normalizes the URL', () => {
    expect(validateUrl('HTTPS://Example.COM/Path').hostname).toBe('example.com');
  });

  it('accepts public IPv4 and IPv6 literals', () => {
    expect(validateUrl('http://8.8.8.8/').hostname).toBe('8.8.8.8');
    expect(validateUrl('http://[2606:4700:4700::1111]/').protocol).toBe('http:');
  });
});

describe('Invalid schemes', () => {
  for (const url of [
    'file:///etc/passwd',
    'ftp://example.com/',
    'data:text/html,hi',
    'javascript:alert(1)',
    'ws://example.com/',
  ]) {
    it(`rejects ${url}`, () => {
      expect(() => validateUrl(url)).toThrow(UrlValidationError);
    });
  }
});

describe('Credentials', () => {
  it('rejects username/password', () => {
    expect(() => validateUrl('http://user:pass@example.com/')).toThrow(UrlValidationError);
    expect(() => validateUrl('http://user@example.com/')).toThrow(UrlValidationError);
  });

  it('does not leak credentials in the error message', () => {
    try {
      validateUrl('http://secret:token@example.com/');
      expect.unreachable();
    } catch (error) {
      const message = (error as Error).message;
      expect(message).not.toContain('secret');
      expect(message).not.toContain('token');
    }
  });
});

describe('Ports', () => {
  it('rejects custom ports by default', () => {
    expect(() => validateUrl('http://example.com:8080/')).toThrow(UrlValidationError);
    expect(() => validateUrl('https://example.com:8443/')).toThrow(UrlValidationError);
  });

  it('allows explicitly configured ports', () => {
    const v = validateUrl('http://example.com:8080/', {
      allowedPorts: new Set([8080]),
    });
    expect(v.port).toBe(8080);
  });

  it('rejects a port that is allowed for the wrong scheme default', () => {
    // 443 is not the http default and not in the allowed set here.
    expect(() => validateUrl('http://example.com:443/')).toThrow(UrlValidationError);
  });
});

describe('IP literals', () => {
  it('rejects private IPv4 literals', () => {
    expect(() => validateUrl('http://127.0.0.1/')).toThrow(UrlValidationError);
    expect(() => validateUrl('http://10.0.0.1/')).toThrow(UrlValidationError);
    expect(() => validateUrl('http://169.254.169.254/')).toThrow(UrlValidationError);
  });

  it('rejects loopback / private IPv6 literals', () => {
    expect(() => validateUrl('http://[::1]/')).toThrow(UrlValidationError);
    expect(() => validateUrl('http://[fe80::1]/')).toThrow(UrlValidationError);
    expect(() => validateUrl('http://[fc00::1]/')).toThrow(UrlValidationError);
  });

  it('rejects IPv4-mapped IPv6 literals of forbidden addresses', () => {
    expect(() => validateUrl('http://[::ffff:127.0.0.1]/')).toThrow(UrlValidationError);
  });
});

describe('IDN hostnames', () => {
  it('punycodes internationalized domain names', () => {
    const v = validateUrl('https://bücher.example/');
    expect(v.hostname).toBe('xn--bcher-kva.example');
  });

  it('handles Arabic and Cyrillic IDNs', () => {
    expect(validateUrl('https://مثال.إختبار/').hostname.startsWith('xn--')).toBe(true);
    expect(validateUrl('https://пример.испытание/').hostname.startsWith('xn--')).toBe(true);
  });
});

describe('Obfuscated IP representations', () => {
  it('rejects malformed / ambiguous inputs', () => {
    expect(() => validateUrl('http://2130706433/')).toThrow();
    expect(() => validateUrl('http://0x7f.0.0.1/')).toThrow();
    expect(() => validateUrl('not a url')).toThrow(UrlValidationError);
    expect(() => validateUrl('')).toThrow(UrlValidationError);
  });
});

describe('unbracketHost', () => {
  it('strips IPv6 brackets', () => {
    expect(unbracketHost('[::1]')).toBe('::1');
    expect(unbracketHost('example.com')).toBe('example.com');
  });
});
