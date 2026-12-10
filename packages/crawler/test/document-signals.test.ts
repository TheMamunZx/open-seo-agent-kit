/**
 * Document signal extraction tests (bounded, normalized).
 */
import { describe, it, expect } from 'vitest';
import { extractDocumentSignals } from '../src/document-signals.js';

const BASE = 'https://example.com/dir/page';

describe('extractDocumentSignals', () => {
  it('extracts title, description, robots, googlebot, lang', () => {
    const html = `
      <html lang="en-GB">
      <head>
        <title>  My   Title  </title>
        <meta name="description" content="A description.">
        <meta name="robots" content="noindex, nofollow">
        <meta name="googlebot" content="noindex">
      </head></html>`;
    const s = extractDocumentSignals(html, BASE);
    expect(s.title).toBe('My Title');
    expect(s.metaDescription).toBe('A description.');
    expect(s.metaRobots).toEqual(['noindex, nofollow']);
    expect(s.metaGooglebot).toEqual(['noindex']);
    expect(s.lang).toBe('en-GB');
    expect(s.parseError).toBeNull();
  });

  it('resolves canonical URLs and records invalid ones', () => {
    const html = `
      <link rel="canonical" href="../other">
      <link rel="canonical" href="javascript:void(0)">`;
    const s = extractDocumentSignals(html, BASE);
    expect(s.canonical).toHaveLength(2);
    expect(s.canonical[0]!.resolved).toBe('https://example.com/other');
    expect(s.canonical[1]!.resolved).toBeNull();
  });

  it('counts H1 elements and captures text', () => {
    const s = extractDocumentSignals('<h1>One</h1><h1>Two</h1><h2>x</h2>', BASE);
    expect(s.h1Count).toBe(2);
    expect(s.h1Texts).toEqual(['One', 'Two']);
  });

  it('is bounded and marks incomplete when limits are exceeded', () => {
    const manyH1 = Array.from({ length: 50 }, (_, i) => `<h1>H${i}</h1>`).join('');
    const s = extractDocumentSignals(manyH1, BASE);
    expect(s.h1Count).toBe(50);
    expect(s.h1Texts.length).toBeLessThanOrEqual(20);
    expect(s.complete).toBe(false);
  });

  it('does not expose raw HTML', () => {
    const s = extractDocumentSignals('<html><title>x</title><body>raw</body></html>', BASE);
    expect(Object.keys(s)).not.toContain('html');
    expect(JSON.stringify(s)).not.toContain('<body>');
  });

  it('handles malformed HTML without throwing', () => {
    const s = extractDocumentSignals('<title>unclosed <h1>no end', BASE);
    expect(s.parseError).toBeNull(); // parse5 is lenient
    expect(s.title).not.toBeNull();
  });

  it('extracts viewport declarations with parsed properties', () => {
    const html = `<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="viewport" content="width=1024">`;
    const s = extractDocumentSignals(html, BASE);
    expect(s.viewport).toHaveLength(2);
    expect(s.viewport[0]!.properties.width).toBe('device-width');
    expect(s.viewport[0]!.properties['initial-scale']).toBe('1');
    expect(s.viewport[1]!.properties.width).toBe('1024');
  });

  it('uses the provided retrieval timestamp', () => {
    const when = new Date('2026-05-05T00:00:00Z');
    expect(extractDocumentSignals('<title>x</title>', BASE, when).retrievedAt).toBe(when);
  });
});
