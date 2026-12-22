/**
 * GEO rule: attribution signal observations (authorship, publisher, dates).
 *
 * Uses only actual EditorialSignals extracted from static HTML during the crawl.
 * - Separates explicit metadata, rel-author, semantic attributes, and heuristic selectors.
 * - Never presents heuristic-selector matches as confirmed authorship.
 * - Never treats site/application names as proof of a legal publisher entity.
 * - Never presents contextual/ambiguous dates as confirmed publication dates.
 * - Does not compute E-E-A-T or credibility scores.
 * - Does not claim external author profiles were verified.
 */

import type { Finding } from '@open-seo-agent-kit/core';
import type { AuthorObservation, DateObservation } from '@open-seo-agent-kit/crawler';
import { makeFinding } from '../../technical/finding.js';
import type { RuleContext, SiteRule } from '../../technical/rule-context.js';

const GEO_MODULE_ID = 'geo';
const RULE_ID = 'geo-attribution-signals';

function summarizeAuthor(a: AuthorObservation): string {
  const value = a.text !== '' ? a.text : a.profileUrl ?? '?';
  return `${a.method}=${value.slice(0, 80)}`;
}

function summarizeDate(d: DateObservation): string {
  return `${d.kind}:${d.source}=${d.raw.slice(0, 60)}`;
}

export const attributionSignalsRule: SiteRule = (ctx: RuleContext): Finding[] => {
  const findings: Finding[] = [];

  for (const page of ctx.crawl.pages) {
    if (page.crawlStatus !== 'fetched') continue;

    const es = page.editorialSignals;
    if (es === undefined) {
      findings.push(
        makeFinding({
          module: GEO_MODULE_ID,
          rule: RULE_ID,
          title: 'Attribution signals not measured (missing signals)',
          description:
            'No EditorialSignals were available for this fetched page (for example, a non-HTML response or skipped editorial extraction). ' +
            'No E-E-A-T or credibility score is computed.',
          severity: 'info',
          impact: 'low',
          page,
          measurementState: {
            kind: 'notMeasured',
            reason: 'Editorial signals were not extracted for this fetched page.',
          },
          recommendation: 'Ensure the page is served as HTML if attribution signal inspection is needed.',
          suffix: 'signals-missing',
        })
      );
      continue;
    }

    const explicitMetadata = es.authors.filter((a) => a.method === 'explicit-metadata');
    const relAuthor = es.authors.filter((a) => a.method === 'rel-author');
    const semanticAttribute = es.authors.filter((a) => a.method === 'semantic-attribute');
    const heuristic = es.authors.filter((a) => a.method === 'heuristic-selector');
    const directAuthors = [...explicitMetadata, ...relAuthor, ...semanticAttribute];

    const pub = es.publisher;
    const hasPublisher = pub.publisher !== null && pub.publisher !== '';
    const hasSiteName = pub.siteName !== null && pub.siteName !== '';
    const hasApplicationName = pub.applicationName !== null && pub.applicationName !== '';
    const hasAnyPublisher = hasPublisher || hasSiteName || hasApplicationName;

    const publishedDates = es.dates.filter((d) => d.kind === 'published');
    const modifiedDates = es.dates.filter((d) => d.kind === 'modified');
    const contextualDates = es.dates.filter((d) => d.kind === 'contextual');
    const ambiguousDates = es.dates.filter((d) => d.kind === 'ambiguous');
    const directDates = [...publishedDates, ...modifiedDates];
    const unconfirmedDates = [...contextualDates, ...ambiguousDates];

    if (!es.extractionComplete) {
      findings.push(
        makeFinding({
          module: GEO_MODULE_ID,
          rule: RULE_ID,
          title: 'Attribution signals not fully measured (extraction incomplete)',
          description:
            'Editorial extraction limits were reached; author, publisher, and date observations may be partial. ' +
            `Partial counts: explicit-metadata=${explicitMetadata.length}, rel-author=${relAuthor.length}, ` +
            `semantic-attribute=${semanticAttribute.length}, heuristic-selector=${heuristic.length}, ` +
            `publisher=${hasPublisher ? 'present' : 'absent'}, siteName=${hasSiteName ? 'present' : 'absent'}, ` +
            `applicationName=${hasApplicationName ? 'present' : 'absent'}, publishedDates=${publishedDates.length}, ` +
            `modifiedDates=${modifiedDates.length}, contextualDates=${contextualDates.length}, ambiguousDates=${ambiguousDates.length}. ` +
            'Absence cannot be confirmed when extraction is incomplete. No E-E-A-T or credibility score is computed.',
          severity: 'info',
          impact: 'low',
          page,
          measurementState: {
            kind: 'notMeasured',
            reason: 'Editorial extraction limits were reached; attribution observations may be partial.',
          },
          recommendation: 'Raise extraction limits if complete attribution signal inspection is required.',
          suffix: 'incomplete',
        })
      );
      continue;
    }

    /* ----------------------------- authorship ----------------------------- */
    if (directAuthors.length > 0) {
      const hasProfileUrl = directAuthors.some((a) => a.profileUrl !== null);
      findings.push(
        makeFinding({
          module: GEO_MODULE_ID,
          rule: RULE_ID,
          title: 'Explicit author signal(s) observed',
          description:
            `Directly observed author markup in static HTML (explicit-metadata=${explicitMetadata.length}, ` +
            `rel-author=${relAuthor.length}, semantic-attribute=${semanticAttribute.length}).` +
            (hasProfileUrl
              ? ' Author profile URL(s) were not fetched or verified.'
              : '') +
            ' This reports observed markup only and does not verify identity or compute an E-E-A-T or credibility score.',
          severity: 'info',
          impact: 'low',
          page,
          measurementState: {
            kind: 'measured',
            evidence: {
              content:
                `explicit-metadata=${explicitMetadata.length}; rel-author=${relAuthor.length}; ` +
                `semantic-attribute=${semanticAttribute.length}; ` +
                `values=${directAuthors.slice(0, 10).map(summarizeAuthor).join(' | ')}`,
              sourceUrl: page.finalUrl,
              retrievedAt: es.retrievedAt,
            },
          },
          recommendation: 'No action required.',
          suffix: 'authors-direct',
        })
      );
    }

    if (heuristic.length > 0) {
      const heuristicValues = heuristic.slice(0, 5).map(summarizeAuthor).join(' | ');
      findings.push(
        makeFinding({
          module: GEO_MODULE_ID,
          rule: RULE_ID,
          title:
            directAuthors.length === 0
              ? 'Author inferred from heuristic selector only (not confirmed)'
              : 'Additional heuristic author observation (not confirmed)',
          description:
            `Matched ${heuristic.length} heuristic class/id selector observation(s) (${heuristicValues}). ` +
            'Heuristic-selector matches are NOT confirmed authorship and do not verify author identity or credibility. ' +
            'No E-E-A-T or credibility score is computed.',
          severity: 'info',
          impact: 'low',
          page,
          measurementState: {
            kind: 'estimated',
            method: 'heuristic class/id selector match (author/byline/writer)',
          },
          recommendation:
            'Prefer explicit author metadata (<meta name="author">, article:author), rel="author", or itemprop="author" where authorship applies.',
          suffix: 'authors-heuristic',
        })
      );
    }

    if (directAuthors.length === 0 && heuristic.length === 0) {
      findings.push(
        makeFinding({
          module: GEO_MODULE_ID,
          rule: RULE_ID,
          title: 'No author signals observed in inspected markup',
          description:
            'No author signals were observed in the inspected static HTML markup ' +
            '(meta[name="author"], meta[property="article:author"], rel="author", itemprop="author", or heuristic author/byline/writer selectors). ' +
            'This is not automatically a violation and does not compute an E-E-A-T or credibility score.',
          severity: 'info',
          impact: 'low',
          page,
          measurementState: {
            kind: 'measured',
            evidence: {
              content:
                'explicit-metadata=0; rel-author=0; semantic-attribute=0; heuristic-selector=0',
              sourceUrl: page.finalUrl,
              retrievedAt: es.retrievedAt,
            },
          },
          recommendation: 'Add explicit author metadata or rel="author" where clear authorship is appropriate.',
          suffix: 'authors-none',
        })
      );
    }

    /* ------------------------------ publisher ----------------------------- */
    if (hasAnyPublisher) {
      findings.push(
        makeFinding({
          module: GEO_MODULE_ID,
          rule: RULE_ID,
          title: 'Publisher or site/application metadata observed',
          description:
            `Observed static HTML metadata: publisher=${hasPublisher ? pub.publisher : 'absent'}, ` +
            `siteName=${hasSiteName ? pub.siteName : 'absent'}, ` +
            `applicationName=${hasApplicationName ? pub.applicationName : 'absent'}. ` +
            'A site name (og:site_name) or application name (application-name) is NOT proof of a legal publisher entity. ' +
            'No E-E-A-T or credibility score is computed.',
          severity: 'info',
          impact: 'low',
          page,
          measurementState: {
            kind: 'measured',
            evidence: {
              content:
                `publisher=${pub.publisher ?? 'none'}; siteName=${pub.siteName ?? 'none'}; ` +
                `applicationName=${pub.applicationName ?? 'none'}`,
              sourceUrl: page.finalUrl,
              retrievedAt: es.retrievedAt,
            },
          },
          recommendation: 'No action required.',
          suffix: 'publisher',
        })
      );
    } else {
      findings.push(
        makeFinding({
          module: GEO_MODULE_ID,
          rule: RULE_ID,
          title: 'No publisher metadata observed in inspected markup',
          description:
            'No publisher, og:site_name, or application-name meta tags were observed in the inspected static HTML markup. ' +
            'This is not automatically a violation and does not compute an E-E-A-T or credibility score.',
          severity: 'info',
          impact: 'low',
          page,
          measurementState: {
            kind: 'measured',
            evidence: {
              content: 'publisher=none; siteName=none; applicationName=none',
              sourceUrl: page.finalUrl,
              retrievedAt: es.retrievedAt,
            },
          },
          recommendation: 'Provide publisher or site-name metadata where appropriate.',
          suffix: 'publisher-none',
        })
      );
    }

    /* -------------------------------- dates ------------------------------- */
    if (directDates.length > 0) {
      findings.push(
        makeFinding({
          module: GEO_MODULE_ID,
          rule: RULE_ID,
          title: 'Publication or modification date signal(s) observed',
          description:
            `Directly observed publication/modification date signals in static HTML ` +
            `(published=${publishedDates.length}, modified=${modifiedDates.length}). ` +
            'No E-E-A-T, freshness, or credibility score is computed.',
          severity: 'info',
          impact: 'low',
          page,
          measurementState: {
            kind: 'measured',
            evidence: {
              content:
                `published=${publishedDates.length}; modified=${modifiedDates.length}; ` +
                `values=${directDates.slice(0, 10).map(summarizeDate).join(' | ')}`,
              sourceUrl: page.finalUrl,
              retrievedAt: es.retrievedAt,
            },
          },
          recommendation: 'No action required.',
          suffix: 'dates-direct',
        })
      );
    }

    if (unconfirmedDates.length > 0) {
      const dateValues = unconfirmedDates.slice(0, 10).map(summarizeDate).join(' | ');
      findings.push(
        makeFinding({
          module: GEO_MODULE_ID,
          rule: RULE_ID,
          title:
            directDates.length === 0
              ? 'Only ambiguous or contextual date signals observed'
              : 'Additional ambiguous or contextual date signals observed',
          description:
            `Observed ${contextualDates.length} contextual and ${ambiguousDates.length} ambiguous date observation(s) (${dateValues}). ` +
            'These are NOT confirmed publication or modification dates (for example, they may be event/deadline dates, unlabeled <time> elements, or generic meta[name="date"]). ' +
            'No E-E-A-T or credibility score is computed.',
          severity: 'info',
          impact: 'low',
          page,
          measurementState: {
            kind: 'estimated',
            method: 'nearby-label date classification (contextual/ambiguous)',
          },
          recommendation: 'Use explicit publication/modification metadata or clearly label <time datetime> elements where dates matter.',
          suffix: 'dates-unconfirmed',
        })
      );
    }

    if (directDates.length === 0 && unconfirmedDates.length === 0) {
      findings.push(
        makeFinding({
          module: GEO_MODULE_ID,
          rule: RULE_ID,
          title: 'No date signals observed in inspected markup',
          description:
            'No publication, modification, contextual, or ambiguous date signals were observed in the inspected static HTML metadata or <time datetime> elements. ' +
            'This is not automatically a violation and does not compute an E-E-A-T or credibility score.',
          severity: 'info',
          impact: 'low',
          page,
          measurementState: {
            kind: 'measured',
            evidence: {
              content: 'published=0; modified=0; contextual=0; ambiguous=0',
              sourceUrl: page.finalUrl,
              retrievedAt: es.retrievedAt,
            },
          },
          recommendation: 'Add clear publication or modification dates where readers expect them.',
          suffix: 'dates-none',
        })
      );
    }
  }

  return findings;
};
