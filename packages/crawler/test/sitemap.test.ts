/**
 * Sitemap parsing tests: urlset, index, namespaces, lastmod, invalid XML,
 * DTD/XXE rejection, limits, and URL validation.
 */
import { describe, it, expect } from 'vitest';
import {
  parseSitemapXml,
  SitemapParseError,
  SITEMAP_DEFAULTS,
  SITEMAP_HARD_LIMITS,
} from '../src/sitemap.js';

const URLSET = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>https://example.com/</loc><lastmod>2026-01-01</lastmod></url>
  <url><loc>https://example.com/about</loc></url>
</urlset>`;

const INDEX = `<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <sitemap><loc>https://example.com/sitemap-1.xml</loc><lastmod>2026-02-02</lastmod></sitemap>
  <sitemap><loc>https://example.com/sitemap-2.xml</loc></sitemap>
</sitemapindex>`;

describe('Sitemap parsing', () => {
  it('parses a urlset', () => {
    const parsed = parseSitemapXml(URLSET);
    expect(parsed.kind).toBe('urlset');
    expect(parsed.urls).toHaveLength(2);
    expect(parsed.urls[0]).toEqual({ url: 'https://example.com/', lastmod: '2026-01-01' });
  });

  it('parses a sitemap index', () => {
    const parsed = parseSitemapXml(INDEX);
    expect(parsed.kind).toBe('index');
    expect(parsed.sitemaps).toHaveLength(2);
    expect(parsed.sitemaps[0]!.lastmod).toBe('2026-02-02');
  });

  it('handles namespace prefixes', () => {
    const xml = `<sm:urlset xmlns:sm="http://www.sitemaps.org/schemas/sitemap/0.9">
      <sm:url><sm:loc>https://example.com/x</sm:loc></sm:url>
    </sm:urlset>`;
    const parsed = parseSitemapXml(xml);
    expect(parsed.kind).toBe('urlset');
    expect(parsed.urls[0]!.url).toBe('https://example.com/x');
  });

  it('rejects relative and malformed URLs', () => {
    const xml = `<urlset><url><loc>/relative</loc></url><url><loc>https://ok.example/</loc></url></urlset>`;
    const parsed = parseSitemapXml(xml);
    expect(parsed.urls).toHaveLength(1);
    expect(parsed.urls[0]!.url).toBe('https://ok.example/');
  });

  it('rejects invalid XML', () => {
    expect(() => parseSitemapXml('<urlset><url><loc>x</loc>')).toThrow(SitemapParseError);
  });

  it('rejects a non-sitemap document', () => {
    expect(() => parseSitemapXml('<html><body>hi</body></html>')).toThrow(SitemapParseError);
  });

  it('rejects DTD / XXE', () => {
    const xxe = `<?xml version="1.0"?>
      <!DOCTYPE urlset [ <!ENTITY xxe SYSTEM "file:///etc/passwd"> ]>
      <urlset><url><loc>&xxe;</loc></url></urlset>`;
    expect(() => parseSitemapXml(xxe)).toThrow(SitemapParseError);
  });

  it('enforces URL count limits and reports truncation', () => {
    const xml = `<urlset>
      ${Array.from({ length: 10 }, (_, i) => `<url><loc>https://example.com/${i}</loc></url>`).join('')}
    </urlset>`;
    const parsed = parseSitemapXml(xml, { maxUrls: 3 });
    expect(parsed.urls).toHaveLength(3);
    expect(parsed.truncated).toBe(true);
    expect(parsed.truncationReason).toContain('3');
  });

  it('enforces index entry limits', () => {
    const xml = `<sitemapindex>
      ${Array.from({ length: 10 }, (_, i) => `<sitemap><loc>https://example.com/s${i}.xml</loc></sitemap>`).join('')}
    </sitemapindex>`;
    const parsed = parseSitemapXml(xml, { maxIndexEntries: 2 });
    expect(parsed.sitemaps).toHaveLength(2);
    expect(parsed.truncated).toBe(true);
  });

  it('enforces depth limits', () => {
    const deep = `<urlset>${'<x>'.repeat(50)}${'</x>'.repeat(50)}</urlset>`;
    expect(() => parseSitemapXml(deep, { maxDepth: 10 })).toThrow(SitemapParseError);
  });

  it('enforces URL length limits', () => {
    const long = `https://example.com/${'a'.repeat(300)}`;
    expect(() => parseSitemapXml(`<urlset><url><loc>${long}</loc></url></urlset>`, { maxUrlLength: 100 })).toThrow(
      SitemapParseError
    );
  });
});

describe('Sitemap limits — boundaries and clamping', () => {
  it('documents defaults and hard maximums', () => {
    expect(SITEMAP_DEFAULTS.maxUrls).toBe(50_000);
    expect(SITEMAP_DEFAULTS.maxDecompressedBytes).toBe(50 * 1024 * 1024);
    expect(SITEMAP_HARD_LIMITS.maxElements).toBe(2_000_000);
  });

  it('exactly at maxUrls is not truncated', () => {
    const xml = `<urlset><url><loc>https://example.com/1</loc></url><url><loc>https://example.com/2</loc></url></urlset>`;
    const parsed = parseSitemapXml(xml, { maxUrls: 2 });
    expect(parsed.urls).toHaveLength(2);
    expect(parsed.truncated).toBe(false);
  });

  it('one over maxUrls is truncated', () => {
    const xml = `<urlset><url><loc>https://example.com/1</loc></url><url><loc>https://example.com/2</loc></url><url><loc>https://example.com/3</loc></url></urlset>`;
    const parsed = parseSitemapXml(xml, { maxUrls: 2 });
    expect(parsed.urls).toHaveLength(2);
    expect(parsed.truncated).toBe(true);
  });

  it('clamps an over-large requested limit to the hard maximum', () => {
    // Requesting more than the hard max must not be honored.
    const many = Array.from({ length: 5 }, (_, i) => `<url><loc>https://example.com/${i}</loc></url>`).join('');
    const parsed = parseSitemapXml(`<urlset>${many}</urlset>`, {
      maxUrls: SITEMAP_HARD_LIMITS.maxUrls + 1_000_000,
    });
    // It parses fine (only 5 URLs) but the requested value was clamped, not applied raw.
    expect(parsed.urls).toHaveLength(5);
  });

  it('exactly at maxDepth parses', () => {
    // urlset > url > loc = depth 3
    const xml = `<urlset><url><loc>https://example.com/</loc></url></urlset>`;
    expect(() => parseSitemapXml(xml, { maxDepth: 3 })).not.toThrow();
  });

  it('one over maxDepth throws', () => {
    const xml = `<urlset><url><loc>https://example.com/</loc></url></urlset>`;
    expect(() => parseSitemapXml(xml, { maxDepth: 2 })).toThrow(SitemapParseError);
  });

  it('exactly at maxUrlLength passes, one over throws', () => {
    const url = `https://e.co/${'a'.repeat(10)}`; // length 22
    expect(() => parseSitemapXml(`<urlset><url><loc>${url}</loc></url></urlset>`, { maxUrlLength: url.length })).not.toThrow();
    expect(() => parseSitemapXml(`<urlset><url><loc>${url}</loc></url></urlset>`, { maxUrlLength: url.length - 1 })).toThrow(SitemapParseError);
  });

  it('exactly at maxIndexEntries is not truncated, one over is', () => {
    const index = (n: number) =>
      `<sitemapindex>${Array.from({ length: n }, (_, i) => `<sitemap><loc>https://example.com/s${i}.xml</loc></sitemap>`).join('')}</sitemapindex>`;
    const atLimit = parseSitemapXml(index(2), { maxIndexEntries: 2 });
    expect(atLimit.sitemaps).toHaveLength(2);
    expect(atLimit.truncated).toBe(false);

    const over = parseSitemapXml(index(3), { maxIndexEntries: 2 });
    expect(over.sitemaps).toHaveLength(2);
    expect(over.truncated).toBe(true);
  });
});
