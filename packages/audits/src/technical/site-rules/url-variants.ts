/**
 * Site rule: URL variants and canonical clusters.
 *
 * Uses observed crawl data only. Preserves query parameters and case-sensitive
 * paths. Does not infer duplicate content from URL similarity or shared titles.
 * Distinguishes observed equivalence (redirects) from estimated candidates
 * (shared canonical declarations).
 */

import type { Finding } from '@open-seo-agent-kit/core';
import { makeFinding } from '../finding.js';
import type { RuleContext, SiteRule } from '../rule-context.js';
import { pageCanonical, stableHash, syntheticPage } from './util.js';

export const urlVariantRule: SiteRule = (ctx: RuleContext): Finding[] => {
  const findings: Finding[] = [];

  // 1. Multiple requested URLs resolving to the same final URL (observed).
  const byFinal = new Map<string, Set<string>>();
  for (const p of ctx.crawl.pages) {
    const set = byFinal.get(p.finalUrl) ?? new Set<string>();
    set.add(p.requestedUrl);
    byFinal.set(p.finalUrl, set);
  }
  for (const finalUrl of [...byFinal.keys()].sort()) {
    const requested = [...byFinal.get(finalUrl)!].sort();
    if (requested.length < 2) continue;
    const members = [...requested, finalUrl];
    const clusterId = `observed-url-equivalence:${stableHash([...members].sort().join('|'))}`;
    findings.push(
      makeFinding({
        rule: 'observed-url-equivalence',
        title: 'Multiple URLs resolve to one final URL',
        description: `${requested.length} requested URLs redirect to the same final URL ${finalUrl}.`,
        severity: 'low',
        impact: 'low',
        page: syntheticPage(finalUrl),
        url: finalUrl,
        evidenceContent: `requested: ${requested.join(', ')} → final: ${finalUrl}`,
        recommendation: 'Link to the final URL directly to avoid redundant redirects.',
        suffix: clusterId,
      })
    );
  }

  // 2. Multiple pages declaring the same canonical target (estimated candidate).
  const byCanonical = new Map<string, Set<string>>();
  for (const p of ctx.crawl.pages) {
    const canonical = pageCanonical(p);
    if (canonical === null) continue;
    if (canonical === p.finalUrl) continue; // self-referential, not a cluster
    const set = byCanonical.get(canonical) ?? new Set<string>();
    set.add(p.finalUrl);
    byCanonical.set(canonical, set);
  }
  for (const canonical of [...byCanonical.keys()].sort()) {
    const sources = [...byCanonical.get(canonical)!].sort();
    if (sources.length < 2) continue;
    const clusterId = `canonical-cluster:${stableHash(canonical)}`;
    findings.push(
      makeFinding({
        rule: 'canonical-cluster',
        title: 'Multiple pages declare one canonical target',
        description: `${sources.length} pages declare ${canonical} as canonical. This is a declared consolidation, not proof of duplicate content or that Google selected it.`,
        severity: 'info',
        impact: 'low',
        page: syntheticPage(canonical),
        url: canonical,
        measurementState: {
          kind: 'estimated',
          method: 'shared canonical declaration across crawled pages',
        },
        recommendation: 'Confirm the consolidation is intended; ensure the target is indexable.',
        suffix: clusterId,
      })
    );
  }

  // 3. Sitemap entry conflicting with observed canonical declaration.
  const sitemapSet = new Set(ctx.crawl.sitemap.discoveredUrls);
  for (const entry of [...sitemapSet].sort()) {
    const page = ctx.pageByUrl.get(entry);
    if (!page) continue;
    const canonical = pageCanonical(page);
    if (canonical !== null && canonical !== entry && canonical !== page.finalUrl) {
      findings.push(
        makeFinding({
          rule: 'url-variant-sitemap-canonical',
          title: 'Sitemap entry conflicts with canonical',
          description: `The sitemap lists ${entry}, but the page declares canonical ${canonical}.`,
          severity: 'medium',
          impact: 'medium',
          page,
          url: entry,
          evidenceContent: `sitemap: ${entry}; canonical: ${canonical}`,
          recommendation: 'Align the sitemap entry with the declared canonical.',
        })
      );
    }
  }

  return findings;
};
