/**
 * Rule: title and meta description.
 *
 * Distinguishes high-priority technical issues (missing title) from
 * search-appearance improvements (length, duplicates). Does not enforce
 * arbitrary character limits as Google requirements. Missing meta
 * description is not treated as a ranking penalty.
 */

import { makeFinding } from '../finding.js';
import type { RuleContext, TechnicalRule } from '../rule-context.js';

// Search-appearance guidance only, NOT a Google requirement.
const TITLE_DISPLAY_GUIDANCE = 60;

export const metadataRule: TechnicalRule = (page, ctx: RuleContext) => {
  if (page.crawlStatus !== 'fetched') return [];
  const signals = page.documentSignals;
  if (!signals) return [];

  const findings = [];
  const title = signals.title;
  const description = signals.metaDescription;

  if (title === null) {
    findings.push(
      makeFinding({
        rule: 'missing-title',
        title: 'Missing document title',
        description: 'The page has no <title> element.',
        severity: 'medium',
        impact: 'medium',
        page,
        evidenceContent: 'No <title> element found',
        selector: 'head > title',
        recommendation: 'Add a unique, descriptive <title> to every page.',
      })
    );
  } else if (title === '') {
    findings.push(
      makeFinding({
        rule: 'empty-title',
        title: 'Empty document title',
        description: 'The <title> element is present but empty.',
        severity: 'medium',
        impact: 'medium',
        page,
        evidenceContent: '<title></title>',
        selector: 'head > title',
        recommendation: 'Provide meaningful title text.',
      })
    );
  } else {
    if (ctx.duplicateTitles.has(title)) {
      findings.push(
        makeFinding({
          rule: 'duplicate-title',
          title: 'Duplicate document title',
          description: 'The same title appears on more than one crawled page.',
          severity: 'low',
          impact: 'low',
          page,
          evidenceContent: title,
          selector: 'head > title',
          recommendation: 'Use unique, page-specific titles to help users and search engines.',
        })
      );
    }
    if (title.length > TITLE_DISPLAY_GUIDANCE) {
      findings.push(
        makeFinding({
          rule: 'title-length-appearance',
          title: 'Title is long (search appearance)',
          description: `The title is ${title.length} characters. Search engines may truncate it in results. This is a display consideration, not a confirmed ranking factor.`,
          severity: 'info',
          impact: 'low',
          page,
          evidenceContent: title,
          selector: 'head > title',
          recommendation: 'Consider a concise title; there is no hard Google limit.',
        })
      );
    }
  }

  if (description === null) {
    findings.push(
      makeFinding({
        rule: 'missing-description',
        title: 'Missing meta description',
        description:
          'The page has no meta description. This affects search snippet appearance; it is not a ranking penalty.',
        severity: 'low',
        impact: 'low',
        page,
        evidenceContent: 'No meta[name=description] found',
        selector: 'meta[name=description]',
        recommendation: 'Add a useful, page-specific meta description.',
      })
    );
  } else if (description === '') {
    findings.push(
      makeFinding({
        rule: 'empty-description',
        title: 'Empty meta description',
        description: 'The meta description is present but empty.',
        severity: 'low',
        impact: 'low',
        page,
        evidenceContent: '<meta name="description" content="">',
        selector: 'meta[name=description]',
        recommendation: 'Provide a meaningful description.',
      })
    );
  } else if (ctx.duplicateDescriptions.has(description)) {
    findings.push(
      makeFinding({
        rule: 'duplicate-description',
        title: 'Duplicate meta description',
        description: 'The same meta description appears on more than one crawled page.',
        severity: 'info',
        impact: 'low',
        page,
        evidenceContent: description,
        selector: 'meta[name=description]',
        recommendation: 'Write page-specific descriptions.',
      })
    );
  }

  return findings;
};
