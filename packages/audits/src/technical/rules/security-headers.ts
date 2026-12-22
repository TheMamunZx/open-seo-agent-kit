/**
 * Rule: HTTP security headers (Browser Security Hygiene).
 *
 * These are browser security hygiene observations, NOT Google ranking
 * factors. CSP requires application-specific review; no weakness score is
 * produced and a policy is not labeled insecure merely for lacking a directive.
 */

import type { Finding } from '@open-seo-agent-kit/core';
import { makeFinding } from '../finding.js';
import type { RuleContext, TechnicalRule } from '../rule-context.js';

function parseHsts(value: string): {
  maxAge: number | null;
  includeSubDomains: boolean;
  preload: boolean;
  invalidMaxAge: boolean;
  missingMaxAge: boolean;
} {
  let maxAge: number | null = null;
  let includeSubDomains = false;
  let preload = false;
  let invalidMaxAge = false;
  let sawMaxAge = false;

  for (const part of value.split(';').map((s) => s.trim()).filter(Boolean)) {
    const eq = part.indexOf('=');
    const key = (eq >= 0 ? part.slice(0, eq) : part).trim().toLowerCase();
    const val = eq >= 0 ? part.slice(eq + 1).trim() : '';
    if (key === 'max-age') {
      sawMaxAge = true;
      if (/^\d+$/.test(val)) maxAge = Number(val);
      else invalidMaxAge = true;
    } else if (key === 'includesubdomains') includeSubDomains = true;
    else if (key === 'preload') preload = true;
  }
  return { maxAge, includeSubDomains, preload, invalidMaxAge, missingMaxAge: !sawMaxAge };
}

const KNOWN_REFERRER = new Set([
  'no-referrer',
  'no-referrer-when-downgrade',
  'origin',
  'origin-when-cross-origin',
  'same-origin',
  'strict-origin',
  'strict-origin-when-cross-origin',
  'unsafe-url',
]);

export const securityHeadersRule: TechnicalRule = (page, _ctx: RuleContext): Finding[] => {
  if (page.crawlStatus !== 'fetched') return [];
  const sh = page.securityHeaders;
  if (!sh) return [];

  const findings: Finding[] = [];
  if (sh.complete === false) {
    findings.push(
      makeFinding({
        rule: 'security-headers-incomplete',
        title: 'Browser Security Hygiene: header observations incomplete',
        description:
          'Header value or count limits were reached; some security header values may be missing.',
        severity: 'info',
        impact: 'low',
        page,
        measurementState: {
          kind: 'notMeasured',
          reason: 'Header value/count limit reached during observation.',
        },
        recommendation: 'Increase limits if complete header capture is required.',
      })
    );
  }
  const isHttps = page.finalUrl.startsWith('https://');
  const get = (name: string): readonly string[] => sh.values[name as keyof typeof sh.values] ?? [];

  const hsts = get('strict-transport-security');
  if (!isHttps && hsts.length > 0) {
    findings.push(
      makeFinding({
        rule: 'security-hsts-over-http',
        title: 'Browser Security Hygiene: HSTS received over HTTP (ignored)',
        description:
          'Strict-Transport-Security was received over an insecure connection. Browsers ignore HSTS over HTTP, so it is not effective policy here.',
        severity: 'info',
        impact: 'low',
        page,
        evidenceContent: `Strict-Transport-Security: ${hsts.join(' | ')}`,
        recommendation: 'Serve HSTS only over HTTPS.',
      })
    );
  } else if (isHttps) {
    if (hsts.length === 0) {
      findings.push(
        makeFinding({
          rule: 'security-hsts-missing',
          title: 'Browser Security Hygiene: HSTS missing',
          description:
            'No Strict-Transport-Security header on an HTTPS response. This is browser security hygiene, not a direct ranking factor.',
          severity: 'low',
          impact: 'low',
          page,
          evidenceContent: 'No Strict-Transport-Security header',
          recommendation:
            'Consider `Strict-Transport-Security: max-age=...; includeSubDomains` once all subdomains support HTTPS.',
        })
      );
    } else {
      const parsed = parseHsts(hsts[0]!);
      if (parsed.maxAge === 0) {
        findings.push(
          makeFinding({
            rule: 'security-hsts-max-age-zero',
            title: 'Browser Security Hygiene: HSTS max-age=0',
            description: 'max-age=0 disables HSTS (tells browsers to forget it).',
            severity: 'low',
            impact: 'low',
            page,
            evidenceContent: hsts[0]!,
            recommendation: 'Set a positive max-age once HTTPS is fully deployed.',
          })
        );
      } else if (parsed.invalidMaxAge) {
        findings.push(
          makeFinding({
            rule: 'security-hsts-invalid-max-age',
            title: 'Browser Security Hygiene: HSTS invalid max-age',
            description: 'The max-age value is not a valid integer number of seconds.',
            severity: 'low',
            impact: 'low',
            page,
            evidenceContent: hsts[0]!,
            recommendation: 'Use a numeric max-age in seconds.',
          })
        );
      } else if (parsed.missingMaxAge) {
        findings.push(
          makeFinding({
            rule: 'security-hsts-missing-max-age',
            title: 'Browser Security Hygiene: HSTS missing max-age',
            description: 'HSTS without max-age has no effect.',
            severity: 'low',
            impact: 'low',
            page,
            evidenceContent: hsts[0]!,
            recommendation: 'Include max-age (seconds).',
          })
        );
      }
      if (parsed.includeSubDomains) {
        findings.push(
          makeFinding({
            rule: 'security-hsts-include-subdomains',
            title: 'Browser Security Hygiene: HSTS includeSubDomains declared',
            description:
              'includeSubDomains affects every subdomain and should only be used when all subdomains are HTTPS-ready.',
            severity: 'info',
            impact: 'low',
            page,
            evidenceContent: hsts[0]!,
            recommendation: 'Confirm all subdomains support HTTPS before enabling includeSubDomains.',
          })
        );
      }
      if (parsed.preload) {
        findings.push(
          makeFinding({
            rule: 'security-hsts-preload-declared',
            title: 'Browser Security Hygiene: HSTS preload directive declared',
            description:
              'The preload directive is declared, but this does NOT mean the site is included in any browser preload list.',
            severity: 'info',
            impact: 'low',
            page,
            evidenceContent: hsts[0]!,
            recommendation: 'Preload eligibility requires an explicit submission; verify before relying on it.',
          })
        );
      }
    }
  }

  // CSP
  const csp = get('content-security-policy');
  const cspReportOnly = get('content-security-policy-report-only');
  if (csp.length === 0 && cspReportOnly.length > 0) {
    findings.push(
      makeFinding({
        rule: 'security-csp-report-only',
        title: 'Browser Security Hygiene: CSP is report-only',
        description:
          'Only Content-Security-Policy-Report-Only is present. Report-only does NOT enforce a policy.',
        severity: 'info',
        impact: 'low',
        page,
        evidenceContent: cspReportOnly.join(' | '),
        recommendation: 'Move to enforced Content-Security-Policy after validating reports.',
      })
    );
  } else if (csp.length === 0) {
    findings.push(
      makeFinding({
        rule: 'security-csp-missing',
        title: 'Browser Security Hygiene: no Content-Security-Policy',
        description:
          'No enforced CSP. CSP requires application-specific review; its absence is not a confirmed exploit.',
        severity: 'low',
        impact: 'low',
        page,
        evidenceContent: 'No Content-Security-Policy header',
        recommendation: 'Consider an enforced CSP appropriate to the application.',
      })
    );
  }
  if (csp.length > 1) {
    findings.push(
      makeFinding({
        rule: 'security-csp-multiple',
        title: 'Browser Security Hygiene: multiple CSP headers',
        description:
          'Multiple Content-Security-Policy headers were observed. Each policy is kept separate; browsers intersect enforced policies.',
        severity: 'info',
        impact: 'low',
        page,
        evidenceContent: csp.join(' || '),
        recommendation: 'Consolidate into a single, intentional policy where possible.',
      })
    );
  }
  if (csp.some((v) => /frame-ancestors/i.test(v))) {
    findings.push(
      makeFinding({
        rule: 'security-csp-frame-ancestors',
        title: 'Browser Security Hygiene: CSP frame-ancestors present',
        description: 'The CSP declares frame-ancestors, which controls embedding.',
        severity: 'info',
        impact: 'low',
        page,
        evidenceContent: csp.find((v) => /frame-ancestors/i.test(v))!,
        recommendation: 'No action required; review the allowed ancestors.',
      })
    );
  }

  // X-Content-Type-Options
  const xcto = get('x-content-type-options');
  if (xcto.length === 0) {
    findings.push(
      makeFinding({
        rule: 'security-xcto-missing',
        title: 'Browser Security Hygiene: X-Content-Type-Options missing',
        description: 'Missing `X-Content-Type-Options: nosniff`.',
        severity: 'low',
        impact: 'low',
        page,
        evidenceContent: 'No X-Content-Type-Options header',
        recommendation: 'Add `X-Content-Type-Options: nosniff`.',
      })
    );
  } else if (!xcto.some((v) => v.trim().toLowerCase() === 'nosniff')) {
    findings.push(
      makeFinding({
        rule: 'security-xcto-not-nosniff',
        title: 'Browser Security Hygiene: X-Content-Type-Options is not nosniff',
        description: 'The value is not `nosniff`. This is not necessarily a confirmed exploit.',
        severity: 'info',
        impact: 'low',
        page,
        evidenceContent: xcto.join(' | '),
        recommendation: 'Use the value `nosniff`.',
      })
    );
  }

  // Referrer-Policy
  const referrer = get('referrer-policy');
  if (referrer.length === 0) {
    findings.push(
      makeFinding({
        rule: 'security-referrer-policy-missing',
        title: 'Browser Security Hygiene: Referrer-Policy missing',
        description: 'No Referrer-Policy header.',
        severity: 'info',
        impact: 'low',
        page,
        evidenceContent: 'No Referrer-Policy header',
        recommendation: 'Consider a policy appropriate to your site (e.g., strict-origin-when-cross-origin).',
      })
    );
  } else {
    const tokens = referrer.flatMap((v) => v.split(',').map((t) => t.trim().toLowerCase()));
    const unknown = tokens.filter((t) => t !== '' && !KNOWN_REFERRER.has(t));
    if (unknown.length > 0) {
      findings.push(
        makeFinding({
          rule: 'security-referrer-policy-unrecognized',
          title: 'Browser Security Hygiene: unrecognized Referrer-Policy value',
          description: `Unrecognized referrer policy value(s): ${unknown.join(', ')}.`,
          severity: 'info',
          impact: 'low',
          page,
          evidenceContent: referrer.join(' | '),
          recommendation: 'Use a standard policy token.',
        })
      );
    }
  }

  // Permissions-Policy (presence + declaration only)
  const permissions = get('permissions-policy');
  if (permissions.length > 0) {
    findings.push(
      makeFinding({
        rule: 'security-permissions-policy-present',
        title: 'Browser Security Hygiene: Permissions-Policy present',
        description:
          'Permissions-Policy is declared. This does not mean every browser feature is restricted; only the listed directives apply.',
        severity: 'info',
        impact: 'low',
        page,
        evidenceContent: permissions.join(' | '),
        recommendation: 'No action; review listed directives as needed.',
      })
    );
  }

  // Frame embedding protection (XFO or CSP frame-ancestors)
  const xfo = get('x-frame-options');
  const hasFrameAncestors = csp.some((v) => /frame-ancestors/i.test(v));
  if (xfo.length === 0 && !hasFrameAncestors) {
    findings.push(
      makeFinding({
        rule: 'security-frame-protection-missing',
        title: 'Browser Security Hygiene: no frame embedding protection',
        description:
          'Neither X-Frame-Options nor CSP frame-ancestors is present. Embedding protection is optional and depends on whether the site intends to be framed.',
        severity: 'low',
        impact: 'low',
        page,
        evidenceContent: 'No X-Frame-Options and no CSP frame-ancestors',
        recommendation: 'If framing is not intended, add frame-ancestors or X-Frame-Options.',
      })
    );
  }
  if (xfo.some((v) => /allow-from/i.test(v))) {
    findings.push(
      makeFinding({
        rule: 'security-xfo-allow-from',
        title: 'Browser Security Hygiene: X-Frame-Options ALLOW-FROM is deprecated',
        description: 'ALLOW-FROM is not supported by modern browsers as framing protection.',
        severity: 'info',
        impact: 'low',
        page,
        evidenceContent: xfo.join(' | '),
        recommendation: 'Use CSP frame-ancestors instead.',
      })
    );
  }

  return findings;
};
