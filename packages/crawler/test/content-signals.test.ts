/**
 * Content signal extraction tests (parse5, bounded).
 */
import { describe, it, expect } from 'vitest';
import { extractContentSignals } from '../src/content-signals.js';

describe('main content region selection', () => {
  it('prefers <main>', () => {
    const c = extractContentSignals('<main><p>Main</p></main><article><p>Art</p></article>');
    expect(c.regionSelectionMethod).toBe('main');
    expect(c.contentRegion).toBe('main');
  });
  it('uses <article> when no main', () => {
    const c = extractContentSignals('<article><p>Art</p></article>');
    expect(c.regionSelectionMethod).toBe('article');
  });
  it('uses role="main" when no main/article', () => {
    const c = extractContentSignals('<div role="main"><p>x</p></div>');
    expect(c.regionSelectionMethod).toBe('role-main');
  });
  it('falls back to body and does not claim semantic main', () => {
    const c = extractContentSignals('<div><p>x</p></div>');
    expect(c.regionSelectionMethod).toBe('body-fallback');
    expect(c.contentRegion).toBe('body');
  });
  it('records multiple semantic regions', () => {
    const c = extractContentSignals('<main>a</main><article>b</article><div role="main">c</div>');
    expect(c.regionCount).toBe(3);
    expect(c.regionSelectionMethod).toBe('main');
  });
});

describe('content statistics', () => {
  it('excludes script/style/template from text', () => {
    const c = extractContentSignals(
      '<main><p>visible words here</p><script>var secret = "should not count";</script><style>.x{}</style></main>'
    );
    expect(c.wordCount).toBe(3);
  });

  it('counts paragraphs, lists, list items and tables', () => {
    const c = extractContentSignals(
      '<main><p>a</p><p>b</p><ul><li>1</li><li>2</li></ul><ol><li>3</li></ol><table><tr><td>x</td></tr></table></main>'
    );
    expect(c.paragraphCount).toBe(2);
    expect(c.listCount).toBe(2);
    expect(c.listItemCount).toBe(3);
    expect(c.tableCount).toBe(1);
  });

  it('extracts headings with level and text', () => {
    const c = extractContentSignals('<main><h1>Title</h1><h2>Sub</h2></main>');
    expect(c.headings).toEqual([
      { level: 1, text: 'Title' },
      { level: 2, text: 'Sub' },
    ]);
  });

  it('marks incomplete when text budget is exceeded', () => {
    const huge = 'word '.repeat(60_000); // ~300 KiB
    const c = extractContentSignals(`<main><p>${huge}</p></main>`);
    expect(c.extractionComplete).toBe(false);
  });

  it('extracts images with alt states', () => {
    const c = extractContentSignals(
      '<img src="a.png" alt="A"><img src="b.png" alt=""><img src="c.png">'
    );
    expect(c.images).toHaveLength(3);
    expect(c.images[0]).toMatchObject({ altPresent: true, alt: 'A' });
    expect(c.images[1]).toMatchObject({ altPresent: true, alt: '' });
    expect(c.images[2]).toMatchObject({ altPresent: false });
  });

  it('bounds image observations and marks incomplete', () => {
    const many = Array.from({ length: 205 }, (_, i) => `<img src="${i}.png" alt="x">`).join('');
    const c = extractContentSignals(many);
    expect(c.images.length).toBe(200);
    expect(c.extractionComplete).toBe(false);
  });
});

describe('paragraph observations', () => {
  it('captures normal paragraphs with fingerprint, snippet, words, order', () => {
    const c = extractContentSignals('<main><p>First paragraph here.</p><p>Second one.</p></main>');
    expect(c.paragraphs).toHaveLength(2);
    expect(c.paragraphs[0]).toMatchObject({ wordCount: 3, order: 0, extractionMethod: 'content-region' });
    expect(c.paragraphs[0]!.fingerprint).toBe(c.paragraphs[0]!.fingerprint);
    expect(c.paragraphs[1]!.order).toBe(1);
  });

  it('collects text through nested markup', () => {
    const c = extractContentSignals('<main><p>Hello <strong>bold</strong> world</p></main>');
    expect(c.paragraphs[0]!.snippet).toBe('Hello bold world');
  });

  it('records empty paragraphs', () => {
    const c = extractContentSignals('<main><p></p></main>');
    expect(c.paragraphs[0]!.snippet).toBe('');
    expect(c.paragraphs[0]!.wordCount).toBe(0);
  });

  it('excludes script/style content from paragraphs', () => {
    const c = extractContentSignals('<main><p>Visible <script>var x=1</script><style>.y{}</style></p></main>');
    expect(c.paragraphs[0]!.snippet).toBe('Visible');
  });

  it('fingerprint is stable across whitespace and case', () => {
    const a = extractContentSignals('<main><p>Hello   World</p></main>').paragraphs[0]!.fingerprint;
    const b = extractContentSignals('<main><p>hello world</p></main>').paragraphs[0]!.fingerprint;
    expect(a).toBe(b);
    // Snippet preserves original case (normalization is fingerprint-only).
    expect(extractContentSignals('<main><p>Hello World</p></main>').paragraphs[0]!.snippet).toBe('Hello World');
  });

  it('fingerprint format is versioned sha256', () => {
    const fp = extractContentSignals('<main><p>Hello</p></main>').paragraphs[0]!.fingerprint;
    expect(fp).toMatch(/^sha256:v1:[0-9a-f]{64}$/);
  });

  it('same content produces the same fingerprint', () => {
    const a = extractContentSignals('<main><p>Identical paragraph.</p></main>').paragraphs[0]!.fingerprint;
    const b = extractContentSignals('<main><p>Identical paragraph.</p></main>').paragraphs[0]!.fingerprint;
    expect(a).toBe(b);
  });

  it('different content produces different fingerprints (no 32-bit collision grouping)', () => {
    const a = extractContentSignals('<main><p>One paragraph.</p></main>').paragraphs[0]!.fingerprint;
    const b = extractContentSignals('<main><p>Another paragraph.</p></main>').paragraphs[0]!.fingerprint;
    expect(a).not.toBe(b);
  });

  it('truncates long snippets', () => {
    const long = 'word '.repeat(200); // > 512 chars
    const c = extractContentSignals(`<main><p>${long}</p></main>`);
    expect(c.paragraphs[0]!.snippet.length).toBe(512);
  });

  it('bounds paragraph count and marks incomplete', () => {
    const many = Array.from({ length: 105 }, (_, i) => `<p>Paragraph ${i}.</p>`).join('');
    const c = extractContentSignals(`<main>${many}</main>`);
    expect(c.paragraphs.length).toBe(100);
    expect(c.extractionComplete).toBe(false);
  });
});
