/**
 * Provider transport security tests: origin allow-list, key redaction, JSON.
 */
import { describe, it, expect } from 'vitest';
import {
  ALLOWED_PROVIDER_ORIGINS,
  assertProviderUrl,
  redactSecrets,
  safeParseJson,
  ProviderError,
} from '../../src/performance/performance-provider.js';

describe('redactSecrets', () => {
  it('redacts key query parameters', () => {
    expect(redactSecrets('https://x/api?key=SECRET&a=1')).not.toContain('SECRET');
    expect(redactSecrets('https://x/api?key=SECRET&a=1')).toContain('REDACTED');
  });
  it('redacts the literal key anywhere', () => {
    expect(redactSecrets('error with MYKEY inside', 'MYKEY')).toBe('error with REDACTED inside');
  });
  it('leaves clean text unchanged', () => {
    expect(redactSecrets('nothing to hide')).toBe('nothing to hide');
  });
});

describe('assertProviderUrl', () => {
  it('accepts the fixed provider origins', () => {
    for (const origin of ALLOWED_PROVIDER_ORIGINS) {
      expect(() => assertProviderUrl(`${origin}/some/path?x=1`)).not.toThrow();
    }
  });
  it('rejects other origins', () => {
    expect(() => assertProviderUrl('https://evil.example/x')).toThrow(ProviderError);
    expect(() => assertProviderUrl('https://google.com/x')).toThrow(ProviderError);
  });
  it('rejects non-HTTPS', () => {
    expect(() => assertProviderUrl('http://chromeuxreport.googleapis.com/x')).toThrow(ProviderError);
  });
  it('rejects malformed URLs', () => {
    expect(() => assertProviderUrl('not a url')).toThrow(ProviderError);
  });
});

describe('safeParseJson', () => {
  it('parses valid JSON', () => {
    expect(safeParseJson('{"a":1}')).toEqual({ a: 1 });
  });
  it('returns null for malformed JSON', () => {
    expect(safeParseJson('{bad')).toBeNull();
  });
});
