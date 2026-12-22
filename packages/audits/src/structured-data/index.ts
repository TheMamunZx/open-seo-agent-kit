/**
 * Structured data diagnostics (Phase 5A).
 *
 * These report OBSERVED markup structure only. Google Rich Results eligibility
 * is a SEPARATE question and is NOT evaluated here. No aggregate schema score.
 */

import type { Finding } from '@open-seo-agent-kit/core';
import type { CrawlPageResult, StructuredDataObservation } from '@open-seo-agent-kit/crawler';
import { makeFinding } from '../technical/finding.js';
import type { RuleContext, SiteRule } from '../technical/rule-context.js';
import { validateSchemaVocabulary } from './vocabulary/schema-validator.js';
import { googleFeatureRule } from './google/index.js';

const MODULE = 'structured-data';

const sdPages = (ctx: RuleContext): CrawlPageResult[] =>
  ctx.crawl.pages.filter((p) => p.crawlStatus === 'fetched' && p.structuredData !== undefined);

const allObservations = (ctx: RuleContext): Array<{ page: CrawlPageResult; obs: StructuredDataObservation }> => {
  const out: Array<{ page: CrawlPageResult; obs: StructuredDataObservation }> = [];
  for (const page of sdPages(ctx)) for (const obs of page.structuredData!.observations) out.push({ page, obs });
  return out;
};

const hasSchemaOrg = (types: readonly string[]): boolean => types.some((t) => /schema\.org/i.test(t));
const hasLegacy = (types: readonly string[], context: string | null): boolean =>
  types.some((t) => /data-vocabulary\.org/i.test(t)) || (context !== null && /data-vocabulary\.org/i.test(context));

/* ------------------------------ inventory ------------------------------ */

export const structuredDataInventoryRule: SiteRule = (ctx: RuleContext): Finding[] => {
  const findings: Finding[] = [];
  for (const page of sdPages(ctx)) {
    const sd = page.structuredData!;
    const total = sd.observations.length;
    const types = new Set<string>();
    for (const o of sd.observations) for (const t of o.types) types.add(t);
    if (total === 0) {
      findings.push(
        makeFinding({
          module: MODULE,
          rule: 'no-structured-data',
          title: 'No structured data observed',
          description: 'No JSON-LD, Microdata or RDFa was extracted. This is not automatically an SEO error.',
          severity: 'info',
          impact: 'low',
          page,
          evidenceContent: 'observations=0',
          recommendation: 'Add relevant Schema.org markup where it benefits users and rich results.',
        })
      );
    } else {
      findings.push(
        makeFinding({
          module: MODULE,
          rule: 'structured-data-inventory',
          title: 'Structured data inventory',
          description: 'Formats and entity types observed on this page.',
          severity: 'info',
          impact: 'low',
          page,
          evidenceContent: `json-ld=${sd.counts['json-ld']}; microdata=${sd.counts.microdata}; rdfa=${sd.counts.rdfa}; entities=${total}; types=${[...types].slice(0, 15).join(', ') || 'none'}; limitsReached=${sd.limitsReached}`,
          recommendation: 'No action; informational.',
        })
      );
    }
  }
  return findings;
};

/* ----------------------------- JSON-LD syntax ----------------------------- */

export const jsonLdSyntaxRule: SiteRule = (ctx: RuleContext): Finding[] => {
  const findings: Finding[] = [];
  for (const { page, obs } of allObservations(ctx)) {
    if (obs.format !== 'json-ld') continue;
    if (obs.extractionStatus === 'invalid') {
      findings.push(
        makeFinding({
          module: MODULE,
          rule: 'invalid-json-ld',
          title: 'Invalid JSON-LD block',
          description: `A JSON-LD block could not be parsed (${obs.truncationReason ?? 'invalid'}). Other blocks on the page are unaffected.`,
          severity: 'low',
          impact: 'low',
          page,
          evidenceContent: `block#${obs.sourceBlockIndex}: ${obs.truncationReason ?? 'invalid'}`,
          recommendation: 'Fix the JSON syntax in this block.',
          suffix: String(obs.sourceBlockIndex),
        })
      );
    } else if (obs.extractionStatus === 'partial' && obs.truncationReason?.includes('size')) {
      findings.push(
        makeFinding({
          module: MODULE,
          rule: 'json-ld-limit',
          title: 'JSON-LD block exceeded limits',
          description: 'A JSON-LD block was not fully parsed because it exceeded size limits.',
          severity: 'info',
          impact: 'low',
          page,
          evidenceContent: `block#${obs.sourceBlockIndex}`,
          measurementState: { kind: 'notMeasured', reason: obs.truncationReason },
          recommendation: 'Reduce the block size if full extraction is required.',
          suffix: String(obs.sourceBlockIndex),
        })
      );
    }
  }
  return findings;
};

/* ----------------------------- entity structure ----------------------------- */

export const entityStructureRule: SiteRule = (ctx: RuleContext): Finding[] => {
  const findings: Finding[] = [];
  for (const { page, obs } of allObservations(ctx)) {
    if (obs.types.length === 0 && obs.extractionStatus !== 'invalid') {
      findings.push(
        makeFinding({
          module: MODULE,
          rule: 'missing-type',
          title: 'Entity missing type',
          description: `An ${obs.format} entity has no @type/itemtype/typeof.`,
          severity: 'low',
          impact: 'low',
          page,
          evidenceContent: `${obs.format} block#${obs.sourceBlockIndex}`,
          recommendation: 'Add a Schema.org type to describe the entity.',
          suffix: obs.id,
        })
      );
    }
    if (obs.types.some((t) => t.trim() === '')) {
      findings.push(
        makeFinding({
          module: MODULE,
          rule: 'empty-type',
          title: 'Empty type value',
          description: 'An entity declares an empty type.',
          severity: 'low',
          impact: 'low',
          page,
          evidenceContent: `${obs.format} block#${obs.sourceBlockIndex}`,
          recommendation: 'Remove the empty type or provide a valid one.',
          suffix: obs.id,
        })
      );
    }
    if (obs.extractionStatus === 'partial' && obs.truncationReason) {
      findings.push(
        makeFinding({
          module: MODULE,
          rule: 'extraction-partial',
          title: 'Structured data extraction incomplete',
          description: `Extraction was bounded (${obs.truncationReason}).`,
          severity: 'info',
          impact: 'low',
          page,
          measurementState: { kind: 'notMeasured', reason: obs.truncationReason },
          recommendation: 'Raise limits if complete extraction is needed.',
          suffix: obs.id,
        })
      );
    }
  }
  return findings;
};

/* ----------------------------- duplicate identity ----------------------------- */

function propertySignature(obs: StructuredDataObservation): string {
  return [...obs.properties]
    .map((p) => `${p.name}=${p.boundedValue ?? '<nested>'}x${p.occurrenceCount}`)
    .sort()
    .join('|');
}

export const duplicateIdentityRule: SiteRule = (ctx: RuleContext): Finding[] => {
  const findings: Finding[] = [];
  const groups = new Map<string, StructuredDataObservation[]>();
  for (const { obs } of allObservations(ctx)) {
    if (obs.itemId === null) continue;
    // Never merge across formats or graph scopes automatically.
    const key = `${obs.format}:${obs.graphScope}:${obs.itemId}`;
    const list = groups.get(key) ?? [];
    list.push(obs);
    groups.set(key, list);
  }

  for (const key of [...groups.keys()].sort()) {
    const list = groups.get(key)!;
    if (list.length < 2) continue;
    const format = list[0]!.format;
    const itemId = list[0]!.itemId!;
    const references = list.filter((o) => o.properties.length === 0);
    const descriptions = list.filter((o) => o.properties.length > 0);

    // Properties of one node may be distributed across multiple node objects;
    // they are combined to describe the logical entity (JSON-LD 1.1).
    const combined = new Set<string>();
    for (const d of descriptions) for (const name of d.propertyNames) combined.add(name);

    const unresolvedContext = descriptions.some(
      (d) => d.context !== null && !/schema\.org/i.test(d.context)
    );

    if (descriptions.length > 0 && (descriptions.length > 1 || references.length > 0)) {
      findings.push(
        makeFinding({
          module: MODULE,
          rule: 'merged-node-descriptions',
          title: 'Distributed node descriptions',
          description: `${descriptions.length} description(s) and ${references.length} reference(s) share ${itemId} within graph scope "${list[0]!.graphScope}" (${format}). Their properties describe one logical node and are combined, not conflicting.`,
          severity: 'info',
          impact: 'low',
          page: ctx.crawl.pages[0]!,
          url: itemId,
          evidenceContent: `combined properties=${[...combined].join(', ') || 'none'}`,
          ...(unresolvedContext
            ? {
                measurementState: {
                  kind: 'notMeasured' as const,
                  reason: 'Compact IRIs may require context expansion; equivalence not established.',
                },
              }
            : {}),
          recommendation: 'No action; distributed descriptions are valid.',
          suffix: key,
        })
      );
    } else if (references.length > 1) {
      findings.push(
        makeFinding({
          module: MODULE,
          rule: 'node-reference',
          title: 'Repeated node reference',
          description: `The identifier ${itemId} is referenced multiple times without a description (${format}).`,
          severity: 'info',
          impact: 'low',
          page: ctx.crawl.pages[0]!,
          url: itemId,
          evidenceContent: `${format}: ${references.length} references`,
          recommendation: 'No action; references are expected.',
          suffix: key,
        })
      );
    }
  }
  // Cross-scope references: same format + id in different graph scopes are
  // NOT merged (no full dataset processing).
  const byFormatId = new Map<string, StructuredDataObservation[]>();
  for (const { obs } of allObservations(ctx)) {
    if (obs.itemId === null) continue;
    const k = `${obs.format}:${obs.itemId}`;
    const l = byFormatId.get(k) ?? [];
    l.push(obs);
    byFormatId.set(k, l);
  }
  for (const k of [...byFormatId.keys()].sort()) {
    const l = byFormatId.get(k)!;
    const scopes = new Set(l.map((o) => o.graphScope));
    if (scopes.size > 1) {
      const unresolved = l.some((o) => o.context !== null && !/schema\.org/i.test(o.context));
      findings.push(
        makeFinding({
          module: MODULE,
          rule: 'cross-scope-entity-reference',
          title: 'Entity across graph scopes',
          description: `The identifier ${l[0]!.itemId} appears in ${scopes.size} graph scopes (${[...scopes].join(', ')}). Descriptions are not merged without full dataset processing.`,
          severity: 'info',
          impact: 'low',
          page: ctx.crawl.pages[0]!,
          url: l[0]!.itemId!,
          evidenceContent: `scopes=${[...scopes].join(', ')}`,
          measurementState: unresolved
            ? { kind: 'notMeasured', reason: 'Compact IRIs require context expansion; equivalence not established.' }
            : { kind: 'notMeasured', reason: 'Descriptions across distinct graph scopes are not merged.' },
          recommendation: 'No action; interpretation is partial.',
          suffix: k,
        })
      );
    }
  }

  return findings;
};

/* ----------------------------- legacy vocabulary ----------------------------- */

export const legacyVocabularyRule: SiteRule = (ctx: RuleContext): Finding[] => {
  const findings: Finding[] = [];
  const seen = new Set<string>();
  for (const { page, obs } of allObservations(ctx)) {
    if (!hasLegacy(obs.types, obs.context)) continue;
    const key = `${page.finalUrl}`;
    if (seen.has(key)) continue;
    seen.add(key);
    findings.push(
      makeFinding({
        module: MODULE,
        rule: 'legacy-data-vocabulary',
        title: 'Legacy data-vocabulary.org markup',
        description:
          'data-vocabulary.org is a legacy vocabulary no longer eligible for Google rich-result features. It is not invalid JSON or invalid HTML, and it does not prevent normal indexing.',
        severity: 'info',
        impact: 'low',
        page,
        evidenceContent: obs.types.join(', ') || obs.context || 'data-vocabulary.org',
        recommendation: 'Migrate to Schema.org markup.',
      })
    );
  }

  // Custom (non-schema.org) vocabularies are identified, not declared invalid.
  for (const { page, obs } of allObservations(ctx)) {
    if (obs.types.length > 0 && !hasSchemaOrg(obs.types) && !hasLegacy(obs.types, obs.context)) {
      findings.push(
        makeFinding({
          module: MODULE,
          rule: 'custom-vocabulary',
          title: 'Non-Schema.org vocabulary observed',
          description: `Types not recognized as Schema.org: ${obs.types.slice(0, 5).join(', ')}. This is not automatically invalid.`,
          severity: 'info',
          impact: 'low',
          page,
          evidenceContent: obs.types.slice(0, 5).join(', '),
          recommendation: 'Use Schema.org if Google rich results are intended.',
          suffix: obs.id,
        })
      );
    }
  }
  return findings;
};

/* ----------------------------- vocabulary validation ----------------------------- */

/**
 * Pinned Schema.org vocabulary validation. Runs on the existing crawl result:
 * no second crawl, no network access. Findings are advisory and deterministic.
 */
export const schemaVocabularyRule: SiteRule = (ctx: RuleContext): Finding[] => {
  const findings: Finding[] = [];
  for (const page of sdPages(ctx)) {
    findings.push(...validateSchemaVocabulary(page).findings);
  }
  return findings;
};

/** All structured data rules in deterministic order. */
export const STRUCTURED_DATA_SITE_RULES: readonly SiteRule[] = [
  structuredDataInventoryRule,
  jsonLdSyntaxRule,
  entityStructureRule,
  duplicateIdentityRule,
  legacyVocabularyRule,
  schemaVocabularyRule,
  googleFeatureRule,
];
