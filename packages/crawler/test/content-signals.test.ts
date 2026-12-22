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

describe('DOM-ordered content sections', () => {
  it('associates interleaved headings, paragraphs, lists, and tables with the correct section', () => {
    const c = extractContentSignals(`
      <main>
        <h1>Overview</h1>
        <p>Lead intro.</p>
        <h2>What is it?</h2>
        <p></p>
        <p>It is a tool.</p>
        <ul><li>One</li><li>Two</li></ul>
        <h2>Comparison</h2>
        <table><tr><td>A</td></tr></table>
      </main>
    `);

    expect(c.sections).toHaveLength(3);
    expect(c.sections![0]).toMatchObject({
      order: 0,
      headingLevel: 1,
      headingText: 'Overview',
      paragraphCount: 1,
      listCount: 0,
      tableCount: 0,
      wordCount: 2,
      leadParagraphSnippet: 'Lead intro.',
      leadParagraphWordCount: 2,
      hasFollowingContent: true,
    });
    expect(c.sections![1]).toMatchObject({
      order: 1,
      headingLevel: 2,
      headingText: 'What is it?',
      paragraphCount: 2,
      listCount: 1,
      tableCount: 0,
      leadParagraphSnippet: 'It is a tool.', // skips empty <p>
      leadParagraphWordCount: 4,
      hasFollowingContent: true,
    });
    expect(c.sections![2]).toMatchObject({
      order: 2,
      headingLevel: 2,
      headingText: 'Comparison',
      paragraphCount: 0,
      listCount: 0,
      tableCount: 1,
      leadParagraphSnippet: null,
      leadParagraphWordCount: 0,
      hasFollowingContent: true,
    });
  });

  it('marks heading immediately followed by another heading as having no following content', () => {
    const c = extractContentSignals('<main><h2>Parent</h2><h3>Child</h3><p>Body.</p></main>');
    expect(c.sections).toHaveLength(2);
    expect(c.sections![0]).toMatchObject({
      headingText: 'Parent',
      paragraphCount: 0,
      listCount: 0,
      tableCount: 0,
      wordCount: 0,
      leadParagraphSnippet: null,
      hasFollowingContent: false,
    });
    expect(c.sections![1]).toMatchObject({
      headingText: 'Child',
      paragraphCount: 1,
      hasFollowingContent: true,
    });
  });

  it('does not duplicate nested lists or tables inside a section', () => {
    const c = extractContentSignals(`
      <main>
        <h2>Nested</h2>
        <ul><li>Outer<ul><li>Inner</li></ul></li></ul>
        <table><tr><td><table><tr><td>Nested</td></tr></table></td></tr></table>
      </main>
    `);
    expect(c.sections).toHaveLength(1);
    expect(c.sections![0]!.listCount).toBe(1);
    expect(c.sections![0]!.tableCount).toBe(1);
    // Existing global counts remain unchanged.
    expect(c.listCount).toBe(2);
    expect(c.tableCount).toBe(2);
  });

  it('excludes nav, header, footer, script, style, template, and noscript from sections', () => {
    const c = extractContentSignals(`
      <main>
        <header><h2>Header</h2><p>Ignored header</p></header>
        <h2>Real</h2>
        <nav><p>Ignored nav</p></nav>
        <script>var a = 1;</script>
        <style>.x{}</style>
        <template><p>Ignored tpl</p></template>
        <noscript><p>Ignored noscript</p></noscript>
        <p>Visible answer.</p>
        <footer><p>Ignored footer</p></footer>
      </main>
    `);
    expect(c.sections).toHaveLength(1);
    expect(c.sections![0]).toMatchObject({
      headingText: 'Real',
      paragraphCount: 1,
      wordCount: 2,
      leadParagraphSnippet: 'Visible answer.',
    });
  });

  it('truncates headingText to 256 chars and leadParagraphSnippet to 512 chars', () => {
    const longHeading = 'H'.repeat(300);
    const longPara = 'p '.repeat(300);
    const c = extractContentSignals(`<main><h2>${longHeading}</h2><p>${longPara}</p></main>`);
    expect(c.sections![0]!.headingText.length).toBe(256);
    expect(c.sections![0]!.leadParagraphSnippet!.length).toBe(512);
  });

  it('caps sections at 100, marks extractionComplete false, and does not leak later content', () => {
    const many = Array.from({ length: 105 }, (_, i) => `<h2>S${i}</h2><p>P${i}</p>`).join('');
    const c = extractContentSignals(`<main>${many}</main>`);
    expect(c.sections).toHaveLength(100);
    expect(c.extractionComplete).toBe(false);
    // Content after heading #100 must NOT leak into section #99.
    expect(c.sections![99]!.paragraphCount).toBe(1);
    expect(c.sections![99]!.leadParagraphSnippet).toBe('P99');
  });
});

describe('disclosure observations (<details>/<summary>)', () => {
  it('extracts summary text and a bounded answer snippet while keeping paragraphs intact', () => {
    const c = extractContentSignals(
      '<main><details><summary>What is it?</summary><p>It is a tool.</p><p>More detail.</p></details></main>'
    );
    expect(c.disclosures).toHaveLength(1);
    expect(c.disclosures![0]).toMatchObject({
      summaryText: 'What is it?',
      answerSnippet: 'It is a tool. More detail.',
      hasOpenAttribute: false,
      order: 0,
      ambiguous: false,
    });
    // Existing paragraph behavior is unchanged; disclosure text is not re-counted.
    expect(c.paragraphCount).toBe(2);
    expect(c.paragraphs).toHaveLength(2);
  });

  it('records a missing summary as null without inventing a question', () => {
    const c = extractContentSignals('<main><details><p>Only answer.</p></details></main>');
    expect(c.disclosures![0]!.summaryText).toBeNull();
    expect(c.disclosures![0]!.answerSnippet).toBe('Only answer.');
    expect(c.disclosures![0]!.ambiguous).toBe(false);
  });

  it('extracts multiple details in DOM order and records the static open attribute', () => {
    const c = extractContentSignals(
      '<main><details><summary>A?</summary><p>1</p></details><details open><summary>B?</summary><p>2</p></details></main>'
    );
    expect(c.disclosures).toHaveLength(2);
    expect(c.disclosures![0]).toMatchObject({ order: 0, hasOpenAttribute: false });
    expect(c.disclosures![1]).toMatchObject({ order: 1, hasOpenAttribute: true });
    expect(c.disclosures!.map((d) => d.summaryText)).toEqual(['A?', 'B?']);
  });

  it('does not fold nested details content into the outer answer', () => {
    const c = extractContentSignals(`
      <main><details><summary>Outer?</summary><p>Outer answer.</p>
        <details><summary>Inner?</summary><p>Inner answer.</p></details>
      </details></main>
    `);
    expect(c.disclosures).toHaveLength(2);
    expect(c.disclosures![0]!.answerSnippet).toBe('Outer answer.');
    expect(c.disclosures![1]!.answerSnippet).toBe('Inner answer.');
    expect(c.paragraphCount).toBe(2);
    expect(c.paragraphs).toHaveLength(2);
  });

  it('excludes nav, header, and footer disclosures', () => {
    const c = extractContentSignals(`
      <main>
        <nav><details><summary>NavQ?</summary><p>NavA</p></details></nav>
        <header><details><summary>HeadQ?</summary><p>HeadA</p></details></header>
        <footer><details><summary>FootQ?</summary><p>FootA</p></details></footer>
        <details><summary>Keep?</summary><p>KeepA</p></details>
      </main>
    `);
    expect(c.disclosures).toHaveLength(1);
    expect(c.disclosures![0]!.summaryText).toBe('Keep?');
  });

  it('caps disclosures at 100 and marks extractionComplete false', () => {
    const many = Array.from({ length: 105 }, (_, i) => `<details><summary>Q${i}?</summary><p>A${i}</p></details>`).join('');
    const c = extractContentSignals(`<main>${many}</main>`);
    expect(c.disclosures).toHaveLength(100);
    expect(c.extractionComplete).toBe(false);
  });

  it('truncates over-long summary and answer text and marks extractionComplete false', () => {
    const c = extractContentSignals(
      `<main><details><summary>${'S'.repeat(300)}</summary><p>${'A'.repeat(600)}</p></details></main>`
    );
    expect(c.disclosures![0]!.summaryText!.length).toBe(256);
    expect(c.disclosures![0]!.answerSnippet!.length).toBe(512);
    expect(c.extractionComplete).toBe(false);
  });
});

describe('definition group observations (<dl>/<dt>/<dd>)', () => {
  it('preserves multiple terms with their associated definitions in DOM order', () => {
    const c = extractContentSignals(`
      <main><dl>
        <dt>Alpha</dt><dt>Beta</dt><dd>First definition.</dd><dd>Second definition.</dd>
        <dt>Gamma</dt><dd>Third definition.</dd>
      </dl></main>
    `);
    expect(c.definitionGroups).toHaveLength(2);
    expect(c.definitionGroups![0]).toMatchObject({
      terms: ['Alpha', 'Beta'],
      definitions: ['First definition.', 'Second definition.'],
      order: 0,
      ambiguous: false,
    });
    expect(c.definitionGroups![1]).toMatchObject({
      terms: ['Gamma'],
      definitions: ['Third definition.'],
      order: 1,
      ambiguous: false,
    });
  });

  it('handles implicit end tags without inventing pairs', () => {
    const c = extractContentSignals('<main><dl><dt>A<dd>Def A<dt>B<dd>Def B</dl></main>');
    expect(c.definitionGroups).toHaveLength(2);
    expect(c.definitionGroups![0]!.terms).toEqual(['A']);
    expect(c.definitionGroups![0]!.definitions).toEqual(['Def A']);
    expect(c.definitionGroups![1]!.terms).toEqual(['B']);
    expect(c.definitionGroups![1]!.definitions).toEqual(['Def B']);
  });

  it('flags orphan definitions and stray content as ambiguous, never auto-paired', () => {
    const c = extractContentSignals(
      '<main><dl><dd>Orphan definition.</dd><dt>Term</dt><p>Stray</p></dl></main>'
    );
    expect(c.definitionGroups).toHaveLength(2);
    expect(c.definitionGroups![0]).toMatchObject({ terms: [], definitions: ['Orphan definition.'], ambiguous: true });
    expect(c.definitionGroups![1]).toMatchObject({ terms: ['Term'], ambiguous: true });
  });

  it('uses HTML5 <div> grouping wrappers without duplicating groups', () => {
    const c = extractContentSignals(
      '<main><dl><div><dt>A</dt><dd>One</dd></div><div><dt>B</dt><dd>Two</dd></div></dl></main>'
    );
    expect(c.definitionGroups).toHaveLength(2);
    expect(c.definitionGroups![0]!.terms).toEqual(['A']);
    expect(c.definitionGroups![1]!.terms).toEqual(['B']);
  });

  it('does not pair definitions across separate <div> group wrappers', () => {
    const c = extractContentSignals(
      '<main><dl><div><dt>A</dt></div><div><dd>Orphan.</dd></div></dl></main>'
    );
    expect(c.definitionGroups).toHaveLength(2);
    expect(c.definitionGroups![0]).toMatchObject({ terms: ['A'], definitions: [], ambiguous: false });
    expect(c.definitionGroups![1]).toMatchObject({ terms: [], definitions: ['Orphan.'], ambiguous: true });
  });

  it('preserves shared DOM order across disclosures and definition groups', () => {
    const c = extractContentSignals(`
      <main>
        <details open><summary>A?</summary><p>a</p></details>
        <dl><dt>T</dt><dd>D</dd></dl>
        <details><summary>B?</summary><p>b</p></details>
      </main>
    `);
    expect(c.disclosures!.map((d) => d.order)).toEqual([0, 2]);
    expect(c.definitionGroups!.map((g) => g.order)).toEqual([1]);
    expect(c.disclosures![0]!.order).toBeLessThan(c.definitionGroups![0]!.order);
    expect(c.definitionGroups![0]!.order).toBeLessThan(c.disclosures![1]!.order);
  });

  it('excludes nav, header, and footer definition lists', () => {
    const c = extractContentSignals(`
      <main>
        <nav><dl><dt>NavT</dt><dd>NavD</dd></dl></nav>
        <header><dl><dt>HeadT</dt><dd>HeadD</dd></dl></header>
        <footer><dl><dt>FootT</dt><dd>FootD</dd></dl></footer>
        <dl><dt>KeepT</dt><dd>KeepD</dd></dl>
      </main>
    `);
    expect(c.definitionGroups).toHaveLength(1);
    expect(c.definitionGroups![0]!.terms).toEqual(['KeepT']);
  });

  it('caps groups at 100 and marks extractionComplete false', () => {
    const many = Array.from({ length: 105 }, (_, i) => `<dl><dt>T${i}</dt><dd>D${i}</dd></dl>`).join('');
    const c = extractContentSignals(`<main>${many}</main>`);
    expect(c.definitionGroups).toHaveLength(100);
    expect(c.extractionComplete).toBe(false);
  });

  it('truncates over-long term/definition text and marks extractionComplete false', () => {
    const c = extractContentSignals(
      `<main><dl><dt>${'T'.repeat(300)}</dt><dd>${'D'.repeat(600)}</dd></dl></main>`
    );
    expect(c.definitionGroups![0]!.terms[0]!.length).toBe(256);
    expect(c.definitionGroups![0]!.definitions[0]!.length).toBe(512);
    expect(c.extractionComplete).toBe(false);
  });

  it('does not duplicate nested paragraphs, lists, or tables in existing counts', () => {
    const c = extractContentSignals(`
      <main>
        <details><summary>Q?</summary><p>A</p><ul><li>x</li></ul></details>
        <dl><dt>T</dt><dd><p>D</p><table><tr><td>c</td></tr></table></dd></dl>
      </main>
    `);
    expect(c.paragraphCount).toBe(2);
    expect(c.paragraphs).toHaveLength(2);
    expect(c.listCount).toBe(1);
    expect(c.tableCount).toBe(1);
    expect(c.disclosures).toHaveLength(1);
    expect(c.definitionGroups).toHaveLength(1);
  });
});

describe('scoped extraction completeness', () => {
  it('keeps the aggregate flag but limits an image-cap overflow to images', () => {
    const many = Array.from({ length: 205 }, (_, i) => `<img src="${i}.png" alt="x">`).join('');
    const c = extractContentSignals(
      `<main><h1>Title</h1><p>Answer.</p><details><summary>Q?</summary><p>A</p></details><dl><dt>T</dt><dd>D</dd></dl>${many}</main>`
    );
    expect(c.extractionComplete).toBe(false);
    expect(c.extractionCompleteness).toMatchObject({
      headings: true,
      paragraphs: true,
      sections: true,
      disclosures: true,
      definitionGroups: true,
      images: false,
      text: true,
    });
  });

  it('marks only paragraph observations incomplete when the paragraph cap is reached', () => {
    const many = Array.from({ length: 105 }, (_, i) => `<p>Paragraph ${i}.</p>`).join('');
    const c = extractContentSignals(`<main>${many}</main>`);
    expect(c.extractionComplete).toBe(false);
    expect(c.extractionCompleteness).toMatchObject({ paragraphs: false, headings: true, sections: true });
  });

  it('marks headings and sections incomplete when the item caps are reached', () => {
    const many = Array.from({ length: 105 }, (_, i) => `<h2>S${i}</h2>`).join('');
    const c = extractContentSignals(`<main>${many}</main>`);
    expect(c.extractionComplete).toBe(false);
    expect(c.extractionCompleteness).toMatchObject({
      headings: false,
      sections: false,
      paragraphs: true,
      disclosures: true,
    });
  });

  it('limits disclosure truncation to disclosures', () => {
    const c = extractContentSignals(
      `<main><h2>Questions</h2><p>Answer.</p><dl><dt>T</dt><dd>D</dd></dl><details><summary>${'S'.repeat(300)}</summary><p>A</p></details></main>`
    );
    expect(c.extractionComplete).toBe(false);
    expect(c.extractionCompleteness).toMatchObject({
      disclosures: false,
      headings: true,
      paragraphs: true,
      sections: true,
      definitionGroups: true,
      text: true,
    });
  });

  it('limits definition-group truncation to definition groups', () => {
    const c = extractContentSignals(
      `<main><details><summary>Q?</summary><p>A</p></details><dl><dt>${'T'.repeat(300)}</dt><dd>D</dd></dl></main>`
    );
    expect(c.extractionComplete).toBe(false);
    expect(c.extractionCompleteness).toMatchObject({
      definitionGroups: false,
      disclosures: true,
      headings: true,
      paragraphs: true,
      sections: true,
      text: true,
    });
  });

  it('marks text and section word counts incomplete on budget exhaustion, not earlier signals', () => {
    const huge = 'word '.repeat(60_000); // ~300 KiB
    const c = extractContentSignals(
      `<main><h2>Section</h2><details><summary>Q?</summary><p>A</p></details><dl><dt>T</dt><dd>D</dd></dl><p>${huge}</p></main>`
    );
    expect(c.extractionComplete).toBe(false);
    expect(c.extractionCompleteness).toMatchObject({
      text: false,
      sections: false,
      headings: true,
      paragraphs: true,
      disclosures: true,
      definitionGroups: true,
      images: true,
    });
  });

  it('leaves all scoped flags true when no limit is reached', () => {
    const c = extractContentSignals('<main><h1>Title</h1><p>A short answer.</p></main>');
    expect(c.extractionComplete).toBe(true);
    expect(c.extractionCompleteness).toEqual({
      headings: true,
      paragraphs: true,
      sections: true,
      disclosures: true,
      definitionGroups: true,
      images: true,
      text: true,
    });
  });
});
