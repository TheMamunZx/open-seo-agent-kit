/**
 * Editorial signal extraction tests.
 */
import { describe, it, expect } from 'vitest';
import { extractEditorialSignals } from '../src/editorial-signals.js';

const BASE = 'https://example.com/post';

describe('extractEditorialSignals', () => {
  it('extracts explicit author metadata', () => {
    const s = extractEditorialSignals('<meta name="author" content="Jane Doe">', BASE);
    expect(s.authors).toContainEqual(expect.objectContaining({ text: 'Jane Doe', method: 'explicit-metadata', confidence: 'explicit' }));
  });

  it('extracts article:author metadata', () => {
    const s = extractEditorialSignals('<meta property="article:author" content="https://example.com/authors/jane">', BASE);
    expect(s.authors[0]!.method).toBe('explicit-metadata');
    expect(s.authors[0]!.profileUrl).toBe('https://example.com/authors/jane');
  });

  it('extracts rel=author links', () => {
    const s = extractEditorialSignals('<a rel="author" href="/authors/jane">Jane</a>', BASE);
    expect(s.authors[0]!.method).toBe('rel-author');
    expect(s.authors[0]!.profileUrl).toBe('https://example.com/authors/jane');
  });

  it('extracts semantic itemprop=author', () => {
    const s = extractEditorialSignals('<span itemprop="author">Jane Doe</span>', BASE);
    expect(s.authors[0]!.method).toBe('semantic-attribute');
    expect(s.authors[0]!.confidence).toBe('explicit');
  });

  it('marks heuristic byline selectors as heuristic', () => {
    const s = extractEditorialSignals('<div class="byline author">By Jane</div>', BASE);
    const h = s.authors.find((a) => a.method === 'heuristic-selector');
    expect(h?.confidence).toBe('heuristic');
  });

  it('extracts publisher metadata', () => {
    const s = extractEditorialSignals(
      '<meta name="publisher" content="Acme"><meta property="og:site_name" content="Acme Site"><meta name="application-name" content="AcmeApp">',
      BASE
    );
    expect(s.publisher).toEqual({ publisher: 'Acme', siteName: 'Acme Site', applicationName: 'AcmeApp' });
  });

  it('extracts publication and modification dates', () => {
    const s = extractEditorialSignals(
      '<meta property="article:published_time" content="2026-01-02T03:04:05Z"><meta property="article:modified_time" content="2026-02-03T00:00:00+02:00">',
      BASE
    );
    const pub = s.dates.find((d) => d.kind === 'published');
    const mod = s.dates.find((d) => d.kind === 'modified');
    expect(pub?.raw).toBe('2026-01-02T03:04:05Z');
    expect(pub?.parsedMs).not.toBeNull();
    // Timezone preserved in raw value.
    expect(mod?.raw).toBe('2026-02-03T00:00:00+02:00');
  });

  it('extracts time[datetime]', () => {
    const s = extractEditorialSignals('<time datetime="2026-03-04">March 4</time>', BASE);
    expect(s.dates.some((d) => d.source === 'time[datetime]')).toBe(true);
  });

  it('keeps invalid dates raw with null parsed value', () => {
    const s = extractEditorialSignals('<meta property="article:published_time" content="not-a-date">', BASE);
    expect(s.dates[0]!.raw).toBe('not-a-date');
    expect(s.dates[0]!.parsedMs).toBeNull();
  });

  it('classifies an explicitly Published time as published', () => {
    const s = extractEditorialSignals('<p>Published <time datetime="2026-01-01">Jan 1</time></p>', BASE);
    expect(s.dates.find((d) => d.source === 'time[datetime]')?.kind).toBe('published');
  });

  it('classifies an explicitly Updated time as modified', () => {
    const s = extractEditorialSignals('<p>Last updated <time datetime="2026-02-01">Feb 1</time></p>', BASE);
    expect(s.dates.find((d) => d.source === 'time[datetime]')?.kind).toBe('modified');
  });

  it('classifies an event date as contextual (not publication)', () => {
    const s = extractEditorialSignals('<div>Upcoming webinar <time datetime="2026-09-09">Sep 9</time></div>', BASE);
    expect(s.dates.find((d) => d.source === 'time[datetime]')?.kind).toBe('contextual');
  });

  it('classifies an unlabeled time as ambiguous', () => {
    const s = extractEditorialSignals('<time datetime="2026-03-03">Mar 3</time>', BASE);
    expect(s.dates.find((d) => d.source === 'time[datetime]')?.kind).toBe('ambiguous');
  });

  it('distinguishes a Published date and an upcoming event date in the same parent', () => {
    const html =
      '<p>Published <time datetime="2026-01-01">Jan 1</time> Upcoming event <time datetime="2026-09-09">Sep 9</time></p>';
    const s = extractEditorialSignals(html, BASE);
    const times = s.dates.filter((d) => d.source === 'time[datetime]');
    expect(times.find((t) => t.raw === '2026-01-01')?.kind).toBe('published');
    expect(times.find((t) => t.raw === '2026-09-09')?.kind).toBe('contextual');
  });

  it('explicit pubdate metadata is published', () => {
    const s = extractEditorialSignals('<meta name="pubdate" content="2026-01-01">', BASE);
    expect(s.dates[0]!.kind).toBe('published');
  });

  it('generic meta name=date is ambiguous', () => {
    const s = extractEditorialSignals('<meta name="date" content="2026-01-01">', BASE);
    expect(s.dates[0]!.kind).toBe('ambiguous');
  });

  it('preserves explicit Published and Updated labels', () => {
    const s = extractEditorialSignals(
      '<p>Published <time datetime="2026-01-01">a</time></p><p>Last updated <time datetime="2026-02-02">b</time></p>',
      BASE
    );
    const times = s.dates.filter((d) => d.source === 'time[datetime]');
    expect(times.find((t) => t.raw === '2026-01-01')?.kind).toBe('published');
    expect(times.find((t) => t.raw === '2026-02-02')?.kind).toBe('modified');
  });

  it('mixed ambiguous context is classified ambiguous', () => {
    const s = extractEditorialSignals('<p>Published event <time datetime="2026-01-01">a</time></p>', BASE);
    expect(s.dates.find((d) => d.source === 'time[datetime]')?.kind).toBe('ambiguous');
  });

  it('bounds author observations and marks incomplete', () => {
    const many = Array.from({ length: 15 }, (_, i) => `<meta name="author" content="Author ${i}">`).join('');
    const s = extractEditorialSignals(many, BASE);
    expect(s.authors.length).toBe(10);
    expect(s.extractionComplete).toBe(false);
  });
});
