/**
 * Editorial transparency rules (Phase 4B.1).
 *
 * Authorship, publisher transparency, source attribution and publication dates.
 * These report OBSERVABLE signals only. They never verify expertise, identity,
 * reputation, experience or factual accuracy, and never compute an E-E-A-T or
 * trust score. Trust is the most important E-E-A-T component but cannot be
 * fully measured from static HTML.
 */

import type { Finding } from '@open-seo-agent-kit/core';
import type { EditorialSignals, CrawlPageResult } from '@open-seo-agent-kit/crawler';
import { makeFinding } from '../technical/finding.js';
import type { RuleContext, SiteRule } from '../technical/rule-context.js';
import { syntheticPage } from '../technical/site-rules/util.js';

const MOD_AUTHORS = 'onpage-authorship';
const MOD_PUBLISHER = 'onpage-publisher';
const MOD_SOURCES = 'onpage-sources';
const MOD_DATES = 'onpage-dates';

const pagesWithEditorial = (ctx: RuleContext): CrawlPageResult[] =>
  ctx.crawl.pages.filter((p) => p.crawlStatus === 'fetched' && p.editorialSignals !== undefined);

const editorial = (p: CrawlPageResult): EditorialSignals => p.editorialSignals as EditorialSignals;

/* ----------------------------- authorship ----------------------------- */

export const authorshipRule: SiteRule = (ctx: RuleContext): Finding[] => {
  const findings: Finding[] = [];
  const origin = (() => {
    try { return new URL(ctx.crawl.effectiveOrigin).origin; } catch { return ''; }
  })();

  for (const page of pagesWithEditorial(ctx)) {
    const es = editorial(page);
    const authors = es.authors;
    const explicit = authors.filter((a) => a.confidence === 'explicit');
    const heuristic = authors.filter((a) => a.confidence === 'heuristic');

    if (authors.length === 0) {
      findings.push(
        makeFinding({
          module: MOD_AUTHORS,
          rule: 'author-missing',
          title: 'No author signal observed',
          description: 'No author metadata, rel=author, semantic author, or byline pattern was observed. This is not automatically a violation.',
          severity: 'info',
          impact: 'low',
          page,
          evidenceContent: 'no author observations',
          recommendation: 'Consider visible authorship and author metadata where readers expect it.',
        })
      );
    } else {
      if (authors.length > 1) {
        findings.push(
          makeFinding({
            module: MOD_AUTHORS,
            rule: 'author-multiple',
            title: `${authors.length} author observations`,
            description: 'Multiple author observations were extracted (may include duplicates across methods).',
            severity: 'info',
            impact: 'low',
            page,
            evidenceContent: authors.map((a) => `${a.method}:${a.text || a.profileUrl || '?'}`).join(' | '),
            recommendation: 'Confirm which observations represent the real author(s).',
          })
        );
      }
      if (heuristic.length > 0 && explicit.length === 0) {
        findings.push(
          makeFinding({
            module: MOD_AUTHORS,
            rule: 'author-heuristic-only',
            title: 'Author inferred from heuristic selector only',
            description: 'A byline-like class/id matched, but this is a HEURISTIC, not confirmed authorship.',
            severity: 'info',
            impact: 'low',
            page,
            measurementState: {
              kind: 'estimated',
              method: 'heuristic class/id selector match',
            },
            recommendation: 'Prefer explicit author metadata or rel=author.',
          })
        );
      }
      if (heuristic.length > 0 && explicit.length > 0) {
        findings.push(
          makeFinding({
            module: MOD_AUTHORS,
            rule: 'author-conflicting-observations',
            title: 'Conflicting author observations',
            description: 'Explicit and heuristic author observations disagree; heuristic values are not confirmed.',
            severity: 'info',
            impact: 'low',
            page,
            evidenceContent: `explicit=${explicit.map((a) => a.text).join(', ') || '-'}; heuristic=${heuristic.map((a) => a.text).join(', ')}`,
            recommendation: 'Align visible byline with structured author metadata.',
          })
        );
      }

      for (const a of authors) {
        if (a.profileUrl === null) continue;
        const internal = origin !== '' && a.profileUrl.startsWith(origin);
        if (!internal) {
          findings.push(
            makeFinding({
              module: MOD_AUTHORS,
              rule: 'author-profile-external',
              title: 'Author profile link is external',
              description: 'The author profile link points outside this site; its content is not verified.',
              severity: 'info',
              impact: 'low',
              page,
              evidenceContent: a.profileUrl,
              measurementState: { kind: 'notMeasured', reason: 'External profile was not crawled.' },
              recommendation: 'No action; external profiles are not verified here.',
            })
          );
        } else if (!ctx.pageByUrl.has(a.profileUrl)) {
          findings.push(
            makeFinding({
              module: MOD_AUTHORS,
              rule: 'author-profile-unvisited',
              title: 'Author profile target not crawled',
              description: 'The internal author profile link target was not part of this crawl.',
              severity: 'info',
              impact: 'low',
              page,
              evidenceContent: a.profileUrl,
              measurementState: { kind: 'notMeasured', reason: 'Profile target not present in crawl results.' },
              recommendation: 'Increase crawl limits to verify the profile page.',
            })
          );
        }
      }
    }

    if (!es.extractionComplete) {
      findings.push(
        makeFinding({
          module: MOD_AUTHORS,
          rule: 'editorial-extraction-incomplete',
          title: 'Editorial extraction incomplete',
          description: 'An extraction limit was reached; author/date observations may be partial.',
          severity: 'info',
          impact: 'low',
          page,
          measurementState: { kind: 'notMeasured', reason: 'Editorial observation limits reached.' },
          recommendation: 'Raise limits if complete analysis is required.',
        })
      );
    }
  }
  return findings;
};

/* ------------------------- publisher transparency ------------------------- */

const CANDIDATE_PAGES: Array<{ type: string; test: RegExp }> = [
  { type: 'about', test: /^\/(about|about-us)\/?$/i },
  { type: 'contact', test: /^\/(contact|contact-us)\/?$/i },
  { type: 'editorial-policy', test: /^\/(editorial-policy|editorial-guidelines)\/?$/i },
  { type: 'corrections', test: /^\/corrections\/?$/i },
  { type: 'methodology', test: /^\/methodology\/?$/i },
  { type: 'our-team', test: /^\/(our-team|team)\/?$/i },
  { type: 'authors', test: /^\/authors\/?$/i },
];

export const publisherTransparencyRule: SiteRule = (ctx: RuleContext): Finding[] => {
  const findings: Finding[] = [];

  // Publisher metadata from any page that has it.
  for (const page of pagesWithEditorial(ctx)) {
    const pub = editorial(page).publisher;
    if (pub.publisher || pub.siteName || pub.applicationName) {
      findings.push(
        makeFinding({
          module: MOD_PUBLISHER,
          rule: 'publisher-metadata',
          title: 'Publisher metadata observed',
          description: 'Publisher/site-name metadata was found. A site name is not proof of a legal entity.',
          severity: 'info',
          impact: 'low',
          page,
          evidenceContent: `publisher=${pub.publisher ?? '-'}; siteName=${pub.siteName ?? '-'}; applicationName=${pub.applicationName ?? '-'}`,
          recommendation: 'No action required.',
        })
      );
      break; // once is enough
    }
  }

  // Candidate informational pages from internal links (never substring domain matching).
  const found = new Map<string, { target: string; crawled: boolean }>();
  for (const page of ctx.crawl.pages) {
    for (const link of page.links ?? []) {
      if (!link.internal) continue;
      let pathname: string;
      try { pathname = new URL(link.targetUrl).pathname; } catch { continue; }
      for (const candidate of CANDIDATE_PAGES) {
        if (candidate.test.test(pathname)) {
          const key = `${candidate.type}:${link.targetUrl}`;
          found.set(key, {
            target: link.targetUrl,
            crawled: ctx.pageByUrl.has(link.targetUrl),
          });
        }
      }
    }
  }

  // Deterministic order.
  for (const key of [...found.keys()].sort()) {
    const entry = found.get(key)!;
    const type = key.split(':')[0]!;
    if (entry.crawled) {
      findings.push(
        makeFinding({
          module: MOD_PUBLISHER,
          rule: 'publisher-page-present',
          title: `Publisher page present (${type})`,
          description: `A ${type} page was linked and crawled. This is evidence of an information resource, not proof of expertise or trustworthiness.`,
          severity: 'info',
          impact: 'low',
          page: syntheticPage(entry.target),
          url: entry.target,
          evidenceContent: `matched type=${type}; crawled=true`,
          recommendation: 'No action required.',
        })
      );
    } else {
      findings.push(
        makeFinding({
          module: MOD_PUBLISHER,
          rule: 'publisher-page-unvisited',
          title: `Publisher page target not crawled (${type})`,
          description: `A ${type} page was linked but not crawled, so its existence is unverified.`,
          severity: 'info',
          impact: 'low',
          page: syntheticPage(entry.target),
          url: entry.target,
          measurementState: { kind: 'notMeasured', reason: 'Candidate page not present in crawl results.' },
          recommendation: 'Increase crawl limits to verify the page.',
        })
      );
    }
  }

  return findings;
};

/* ------------------------- source attribution ------------------------- */

const GENERIC = new Set(['click here', 'here', 'read more', 'more', 'link', 'source', 'this']);

export const sourceAttributionRule: SiteRule = (ctx: RuleContext): Finding[] => {
  const findings: Finding[] = [];
  for (const page of ctx.crawl.pages.filter((p) => p.crawlStatus === 'fetched')) {
    const external = (page.links ?? []).filter((l) => !l.internal);
    if (external.length === 0) continue; // not mandatory

    const generic = external.filter((l) => {
      const name = (l.anchorText ?? '').trim().toLowerCase();
      return name === '' || GENERIC.has(name);
    });
    const nofollow = external.filter((l) => l.rel.includes('nofollow'));
    const methodology = external.filter((l) => /methodology|research|references|source|editorial/i.test(`${l.anchorText ?? ''} ${l.targetUrl}`));

    findings.push(
      makeFinding({
        module: MOD_SOURCES,
        rule: 'external-references',
        title: `${external.length} external reference(s)`,
        description:
          'External references were observed. Their accuracy or reliability is NOT verified here. Destination visit status: external links are not crawled.',
        severity: 'info',
        impact: 'low',
        page,
        evidenceContent: external.slice(0, 5).map((l) => `"${l.anchorText ?? ''}" → ${l.targetUrl}`).join(', '),
        measurementState: { kind: 'notMeasured', reason: 'External destinations are not crawled, so their content is unverified.' },
        recommendation: 'No action; review citations manually if accuracy matters.',
      })
    );

    if (generic.length > 0) {
      findings.push(
        makeFinding({
          module: MOD_SOURCES,
          rule: 'external-generic-anchor',
          title: `${generic.length} external link(s) with generic anchor`,
          description: 'Generic external anchors provide little context. Not a confirmed ranking penalty.',
          severity: 'low',
          impact: 'low',
          page,
          evidenceContent: generic.slice(0, 5).map((l) => `"${l.anchorText ?? ''}" → ${l.targetUrl}`).join(', '),
          recommendation: 'Use descriptive anchor text that names the source.',
        })
      );
    }

    if (nofollow.length > 0) {
      findings.push(
        makeFinding({
          module: MOD_SOURCES,
          rule: 'external-nofollow',
          title: `${nofollow.length} external link(s) with rel=nofollow`,
          description: 'nofollow is an attribution choice, NOT a trust failure.',
          severity: 'info',
          impact: 'low',
          page,
          evidenceContent: nofollow.slice(0, 5).map((l) => l.targetUrl).join(', '),
          recommendation: 'No action required.',
        })
      );
    }

    if (methodology.length > 0) {
      findings.push(
        makeFinding({
          module: MOD_SOURCES,
          rule: 'methodology-reference-candidate',
          title: 'Methodology/source reference candidate',
          description:
            'A link appears to reference methodology or supporting material. This is a CANDIDATE resource, not a verified claim about the editorial process.',
          severity: 'info',
          impact: 'low',
          page,
          evidenceContent: methodology.slice(0, 5).map((l) => l.targetUrl).join(', '),
          recommendation: 'No action; verify the referenced material manually.',
        })
      );
    }
  }
  return findings;
};

/* --------------------------- publication dates --------------------------- */

export const publicationDatesRule: SiteRule = (ctx: RuleContext): Finding[] => {
  const findings: Finding[] = [];
  const now = Date.now();

  for (const page of pagesWithEditorial(ctx)) {
    const dates = editorial(page).dates;
    const published = dates.filter((d) => d.kind === 'published');
    const modified = dates.filter((d) => d.kind === 'modified');
    // Contextual/ambiguous dates (events, deadlines, unlabeled time elements)
    // must never drive confirmed publication-date findings.
    const unconfirmed = dates.filter((d) => d.kind === 'contextual' || d.kind === 'ambiguous');
    const confirmedDates = dates.filter((d) => d.kind === 'published' || d.kind === 'modified');

    if (published.length === 0) {
      findings.push(
        makeFinding({
          module: MOD_DATES,
          rule: 'publication-date-missing',
          title: 'Publication date not observed',
          description: 'No publication date metadata was observed. Not automatically a violation.',
          severity: 'info',
          impact: 'low',
          page,
          evidenceContent: 'no published date',
          recommendation: 'Provide a clear publication date where appropriate.',
        })
      );
    }
    if (modified.length === 0) {
      findings.push(
        makeFinding({
          module: MOD_DATES,
          rule: 'modified-date-missing',
          title: 'Modified date not observed',
          description: 'No modification date metadata was observed.',
          severity: 'info',
          impact: 'low',
          page,
          evidenceContent: 'no modified date',
          recommendation: 'Provide dateModified if the content is updated.',
        })
      );
    }

    const invalid = confirmedDates.filter((d) => d.parsedMs === null);
    if (invalid.length > 0) {
      findings.push(
        makeFinding({
          module: MOD_DATES,
          rule: 'invalid-date',
          title: `${invalid.length} invalid date value(s)`,
          description: 'One or more date values could not be parsed and were left unchanged (never silently corrected).',
          severity: 'low',
          impact: 'low',
          page,
          evidenceContent: invalid.map((d) => `${d.source}=${d.raw}`).join(', '),
          recommendation: 'Use a valid ISO 8601 date with timezone.',
        })
      );
    }

    // A future EVENT date is not a future publication date.
    const future = confirmedDates.filter((d) => d.parsedMs !== null && d.parsedMs > now);
    if (future.length > 0) {
      findings.push(
        makeFinding({
          module: MOD_DATES,
          rule: 'future-date',
          title: `${future.length} future-dated publication/update value(s)`,
          description: 'A publication or modification date is in the future.',
          severity: 'low',
          impact: 'low',
          page,
          evidenceContent: future.map((d) => `${d.source}=${d.raw}`).join(', '),
          recommendation: 'Correct future-dated values.',
        })
      );
    }

    // Conflicting dates within the same kind.
    for (const group of [published, modified]) {
      const values = new Set(group.filter((d) => d.parsedMs !== null).map((d) => new Date(d.parsedMs!).toISOString().slice(0, 10)));
      if (values.size > 1) {
        findings.push(
          makeFinding({
            module: MOD_DATES,
            rule: 'conflicting-dates',
            title: 'Conflicting date values',
            description: `Multiple ${group[0]!.kind} dates disagree: ${[...values].join(', ')}.`,
            severity: 'low',
            impact: 'low',
            page,
            evidenceContent: group.map((d) => `${d.source}=${d.raw}`).join(', '),
            recommendation: 'Ensure metadata and visible dates agree.',
          })
        );
      }
    }

    // Unconfirmed dates are surfaced informationally only (never as confirmed
    // publication/update findings, and never compared against metadata).
    if (unconfirmed.length > 0) {
      findings.push(
        makeFinding({
          module: MOD_DATES,
          rule: 'unconfirmed-date',
          title: `${unconfirmed.length} unclassified date observation(s)`,
          description:
            'Date elements without clear publication/update context (possible event, deadline, or product dates). These are NOT treated as publication dates.',
          severity: 'info',
          impact: 'low',
          page,
          measurementState: {
            kind: 'estimated',
            method: 'nearby-label classification (contextual/ambiguous)',
          },
          evidenceContent: unconfirmed.map((d) => `${d.kind}:${d.source}=${d.raw}`).join(', '),
          recommendation: 'No action; label dates clearly if they are publication or update dates.',
        })
      );
    }

    // Note: old content is NOT labeled stale solely due to age.
  }
  return findings;
};

/** All editorial rules in deterministic order. */
export const EDITORIAL_SITE_RULES: readonly SiteRule[] = [
  authorshipRule,
  publisherTransparencyRule,
  sourceAttributionRule,
  publicationDatesRule,
];
