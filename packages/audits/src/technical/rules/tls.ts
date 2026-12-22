/**
 * Rule: TLS connection observations (security hygiene, not a ranking signal).
 *
 * Uses TLS metadata captured from the actual established connection. Does not
 * claim browser-wide trust just because Node.js accepted the certificate.
 * Never bypasses verification to inspect an invalid certificate.
 */

import type { Finding } from '@open-seo-agent-kit/core';
import { makeFinding } from '../finding.js';
import type { RuleContext, TechnicalRule } from '../rule-context.js';

const LEGACY_PROTOCOLS = new Set(['TLSv1', 'TLSv1.1']);

function daysUntil(dateString: string | null, now: Date): number | null {
  if (!dateString) return null;
  const expiry = Date.parse(dateString);
  if (Number.isNaN(expiry)) return null;
  return (expiry - now.getTime()) / (1000 * 60 * 60 * 24);
}

export const tlsRule: TechnicalRule = (page, _ctx: RuleContext): Finding[] => {
  if (page.crawlStatus !== 'fetched') return [];
  if (!page.finalUrl.startsWith('https://')) return [];

  const tls = page.tls;
  if (!tls) {
    return [
      makeFinding({
        rule: 'tls-observation-unavailable',
        title: 'TLS metadata unavailable',
        description: 'The HTTPS connection succeeded but TLS metadata could not be observed.',
        severity: 'info',
        impact: 'low',
        page,
        measurementState: {
          kind: 'notMeasured',
          reason: 'TLS metadata was not available for this connection.',
        },
        recommendation: 'No action required; this is a measurement limitation.',
      }),
    ];
  }

  const findings: Finding[] = [];
  const now = new Date();
  const evidence = `protocol=${tls.protocol ?? 'unknown'}; cipher=${tls.cipher ?? 'unknown'}; validTo=${tls.validTo ?? 'unknown'}`;

  // NOTE: an unauthorized certificate aborts the handshake before any HTTP
  // response, so it never produces a page with TLS metadata. Those failures
  // are surfaced by the availability rule with the typed connection error.
  // No `tls-not-authorized` finding is generated from an unreachable state.

  const days = daysUntil(tls.validTo, now);
  if (days !== null) {
    if (days <= 7) {
      findings.push(
        makeFinding({
          rule: 'tls-expiring-7',
          title: 'TLS certificate expires within 7 days',
          description: `Certificate validTo is ${tls.validTo} (≈${days.toFixed(1)} days).`,
          severity: 'high',
          impact: 'high',
          page,
          evidenceContent: evidence,
          recommendation: 'Renew the certificate immediately.',
        })
      );
    } else if (days <= 30) {
      findings.push(
        makeFinding({
          rule: 'tls-expiring-30',
          title: 'TLS certificate expires within 30 days',
          description: `Certificate validTo is ${tls.validTo} (≈${days.toFixed(1)} days).`,
          severity: 'medium',
          impact: 'medium',
          page,
          evidenceContent: evidence,
          recommendation: 'Renew the certificate soon.',
        })
      );
    }
  }

  if (tls.protocol && LEGACY_PROTOCOLS.has(tls.protocol)) {
    findings.push(
      makeFinding({
        rule: 'tls-legacy-version',
        title: `Legacy TLS version negotiated (${tls.protocol})`,
        description: 'A deprecated TLS version was actually negotiated for this connection.',
        severity: 'medium',
        impact: 'medium',
        page,
        evidenceContent: evidence,
        recommendation: 'Require TLS 1.2+ (preferably TLS 1.3) on the server.',
      })
    );
  }

  return findings;
};
