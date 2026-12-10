/**
 * Rule: heading observation.
 *
 * Records H1 count/text. Multiple H1s are NOT flagged as an SEO violation.
 * Missing H1 is a low-severity structural observation.
 */

import { makeFinding } from '../finding.js';
import type { RuleContext, TechnicalRule } from '../rule-context.js';

export const headingsRule: TechnicalRule = (page, _ctx: RuleContext) => {
  if (page.crawlStatus !== 'fetched') return [];
  const signals = page.documentSignals;
  if (!signals) return [];

  const findings = [];

  if (signals.h1Count === 0) {
    findings.push(
      makeFinding({
        rule: 'missing-h1',
        title: 'Missing H1 heading',
        description: 'The page has no <h1> element.',
        severity: 'low',
        impact: 'low',
        page,
        evidenceContent: 'No <h1> found',
        selector: 'h1',
        recommendation: 'Add a single descriptive H1 that reflects the page topic.',
      })
    );
  } else if (signals.h1Count > 1) {
    findings.push(
      makeFinding({
        rule: 'multiple-h1',
        title: 'Multiple H1 headings (informational)',
        description: `The page has ${signals.h1Count} <h1> elements. Multiple H1s are not an SEO violation in modern HTML5; this is informational only.`,
        severity: 'info',
        impact: 'low',
        page,
        evidenceContent: signals.h1Texts.join(' | ') || `${signals.h1Count} H1 elements`,
        selector: 'h1',
        recommendation: 'No action required. Consider a clear single primary heading for readability.',
      })
    );
  } else {
    // exactly one H1: if empty, note it
    const text = signals.h1Texts[0] ?? '';
    if (text === '') {
      findings.push(
        makeFinding({
          rule: 'empty-h1',
          title: 'Empty H1 heading',
          description: 'The single H1 element has no text content.',
          severity: 'low',
          impact: 'low',
          page,
          evidenceContent: '<h1></h1>',
          selector: 'h1',
          recommendation: 'Give the H1 meaningful text.',
        })
      );
    }
  }

  return findings;
};
