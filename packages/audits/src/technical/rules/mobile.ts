/**
 * Rule: mobile readiness signals.
 *
 * Viewport metadata is directly measured. Mobile rendering and desktop/mobile
 * content parity are NOT tested (no browser rendering or device emulation in
 * this phase) and are reported as notMeasured. Viewport presence does not
 * prove mobile friendliness. initial-scale=1 is not required.
 */

import type { Finding } from '@open-seo-agent-kit/core';
import { makeFinding } from '../finding.js';
import type { RuleContext, TechnicalRule } from '../rule-context.js';

export const mobileSignalsRule: TechnicalRule = (page, _ctx: RuleContext): Finding[] => {
  if (page.crawlStatus !== 'fetched') return [];
  const signals = page.documentSignals;
  if (!signals) return [];

  const findings: Finding[] = [];
  const viewports = signals.viewport;

  if (viewports.length === 0) {
    findings.push(
      makeFinding({
        rule: 'mobile-viewport-missing',
        title: 'Viewport meta missing',
        description: 'No viewport meta declaration was found. Viewport metadata is a mobile signal, not proof of mobile friendliness.',
        severity: 'medium',
        impact: 'medium',
        page,
        evidenceContent: 'No <meta name="viewport"> found',
        selector: 'meta[name=viewport]',
        recommendation: 'Add `<meta name="viewport" content="width=device-width, initial-scale=1">` if appropriate.',
      })
    );
  } else {
    if (viewports.length > 1) {
      const distinct = new Set(viewports.map((v) => (v.content ?? '').toLowerCase()));
      findings.push(
        makeFinding({
          rule: distinct.size > 1 ? 'mobile-viewport-conflicting' : 'mobile-viewport-multiple',
          title: distinct.size > 1 ? 'Conflicting viewport declarations' : 'Multiple viewport declarations',
          description:
            distinct.size > 1
              ? 'Multiple viewport declarations with different content were observed.'
              : 'More than one viewport declaration was observed.',
          severity: 'info',
          impact: 'low',
          page,
          evidenceContent: viewports.map((v) => v.content ?? '').join(' | '),
          selector: 'meta[name=viewport]',
          recommendation: 'Use a single viewport declaration.',
        })
      );
    }

    const first = viewports[0]!;
    const content = (first.content ?? '').trim();
    if (content === '') {
      findings.push(
        makeFinding({
          rule: 'mobile-viewport-empty',
          title: 'Viewport meta is empty',
          description: 'The viewport meta declaration has no content.',
          severity: 'low',
          impact: 'low',
          page,
          evidenceContent: '<meta name="viewport" content="">',
          selector: 'meta[name=viewport]',
          recommendation: 'Provide a meaningful viewport content value.',
        })
      );
    }

    const width = first.properties['width'];
    if (width === undefined) {
      findings.push(
        makeFinding({
          rule: 'mobile-viewport-missing-width',
          title: 'Viewport missing width',
          description: 'The viewport declaration does not set width.',
          severity: 'low',
          impact: 'low',
          page,
          evidenceContent: content,
          selector: 'meta[name=viewport]',
          recommendation: 'Consider `width=device-width`.',
        })
      );
    } else if (width !== 'device-width') {
      findings.push(
        makeFinding({
          rule: /^\d+$/.test(width) ? 'mobile-viewport-fixed-width' : 'mobile-viewport-width-not-device',
          title: /^\d+$/.test(width) ? 'Fixed-width viewport' : 'Viewport width is not device-width',
          description: `The viewport sets width=${width}. Fixed widths can cause horizontal scrolling on small screens.`,
          severity: 'info',
          impact: 'low',
          page,
          evidenceContent: content,
          selector: 'meta[name=viewport]',
          recommendation: 'Consider `width=device-width` for responsive layouts.',
        })
      );
    }
  }

  // Dynamic serving / cache variation hint.
  const vary = page.headers['vary'];
  if (vary && /user-agent/i.test(vary)) {
    findings.push(
      makeFinding({
        rule: 'mobile-dynamic-serving-hint',
        title: 'Vary: User-Agent observed',
        description:
          'The response varies by User-Agent, suggesting dynamic serving or cache variation. This does not prove a separate mobile version is correctly implemented.',
        severity: 'info',
        impact: 'low',
        page,
        evidenceContent: `Vary: ${vary}`,
        recommendation: 'Ensure any UA-dependent variation is intentional and cached correctly.',
      })
    );
  }

  // Mobile rendering and parity are not tested in this phase (once per crawl).
  if (page.depth === 0) {
    findings.push(
      makeFinding({
        rule: 'mobile-rendering-not-measured',
        title: 'Mobile rendering and parity not measured',
        description:
          'No browser rendering or mobile device emulation is performed, so layout responsiveness, mobile rendering, and desktop/mobile content parity are not verified. Viewport presence does not prove mobile friendliness.',
        severity: 'info',
        impact: 'low',
        page,
        measurementState: {
          kind: 'notMeasured',
          reason: 'Requires browser rendering and mobile device emulation, out of scope for this phase.',
        },
        recommendation: 'Use a rendering/emulation tool or Search Console mobile usability checks for parity.',
      })
    );
  }

  return findings;
};
