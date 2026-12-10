/**
 * HTML link discovery tests (parse5).
 */
import { describe, it, expect } from 'vitest';
import { extractLinks } from '../src/html.js';

const BASE = 'https://example.com/dir/page.html';

describe('HTML link extraction', () => {
  it('extracts a[href] and area[href]', () => {
    const html = `
      <a href="/a">A</a>
      <a href="/b">B</a>
      <area href="/c" />
    `;
    const links = extractLinks(html, BASE).links.map((l) => l.url);
    expect(links).toEqual([
      'https://example.com/a',
      'https://example.com/b',
      'https://example.com/c',
    ]);
  });

  it('resolves relative URLs against the base', () => {
    const html = `<a href="../up">up</a><a href="sibling">sib</a><a href="//cdn.example.com/x">proto</a>`;
    const links = extractLinks(html, BASE).links.map((l) => l.url);
    expect(links).toContain('https://example.com/up');
    expect(links).toContain('https://example.com/dir/sibling');
    expect(links).toContain('https://cdn.example.com/x');
  });

  it('removes fragments', () => {
    const html = `<a href="/page#section">x</a>`;
    expect(extractLinks(html, BASE).links[0]!.url).toBe('https://example.com/page');
  });

  it('preserves meaningful query parameters', () => {
    const html = `<a href="/search?q=open+seo&page=2">x</a>`;
    expect(extractLinks(html, BASE).links[0]!.url).toBe(
      'https://example.com/search?q=open+seo&page=2'
    );
  });

  it('deduplicates URLs', () => {
    const html = `<a href="/same">1</a><a href="/same">2</a><a href="/same#frag">3</a>`;
    expect(extractLinks(html, BASE).links).toHaveLength(1);
  });

  it('rejects unsafe protocols', () => {
    const html = `
      <a href="mailto:x@example.com">m</a>
      <a href="javascript:alert(1)">j</a>
      <a href="tel:+123">t</a>
      <a href="ftp://example.com/file">f</a>
      <a href="/ok">ok</a>
    `;
    const result = extractLinks(html, BASE);
    expect(result.links.map((l) => l.url)).toEqual(['https://example.com/ok']);
    expect(result.rejected.length).toBe(4);
  });

  it('rejects credentialed URLs', () => {
    const html = `<a href="https://user:pass@example.com/x">x</a>`;
    const result = extractLinks(html, BASE);
    expect(result.links).toHaveLength(0);
    expect(result.rejected[0]!.reason).toContain('credentials');
  });

  it('extracts canonical and alternate links', () => {
    const html = `
      <link rel="canonical" href="https://example.com/canonical" />
      <link rel="alternate" hreflang="fr" href="https://example.com/fr" />
    `;
    const result = extractLinks(html, BASE);
    expect(result.canonical).toBe('https://example.com/canonical');
    expect(result.alternates).toEqual([{ url: 'https://example.com/fr', hreflang: 'fr' }]);
  });

  it('handles empty and malformed HTML gracefully', () => {
    expect(extractLinks('', BASE).links).toEqual([]);
    expect(extractLinks('<a href=', BASE).links).toEqual([]);
  });
});
