/**
 * AEO rule: FAQPage / QAPage structured-data alignment with visible static HTML.
 *
 * Reuses property-resolution conventions from structured-data/google/validators/shared.ts:
 * - Resolves nested entities strictly within the same format and graphScope.
 * - Normalizes whitespace and case only (no semantic equivalence inference).
 * - Never labels a bounded static HTML mismatch as hidden, spam, or deceptive markup.
 */

import type { Finding } from '@open-seo-agent-kit/core';
import type { StructuredDataObservation } from '@open-seo-agent-kit/crawler';
import {
  isContentSignalComplete,
  type ContentSignalName,
} from '../../content-completeness.js';
import { makeFinding } from '../../technical/finding.js';
import type { RuleContext, SiteRule } from '../../technical/rule-context.js';
import {
  getEntityTypeNames,
  getPropertyValues,
} from '../../structured-data/google/validators/shared.js';

const AEO_MODULE_ID = 'aeo';
const RULE_ID = 'aeo-qa-content-alignment';

/** Matches ContentSignals.paragraphs / sections leadParagraphSnippet cap. */
const SNIPPET_LIMIT_CHARS = 512;

interface QaTextItem {
  readonly label: string;
  readonly text: string;
}

function normalizeForMatch(input: string): string {
  return input.replace(/\s+/g, ' ').trim().toLowerCase();
}

function resolveInScope(
  owner: StructuredDataObservation,
  nestedEntityId: string | null,
  byId: ReadonlyMap<string, StructuredDataObservation>
): StructuredDataObservation | undefined {
  if (!nestedEntityId) return undefined;
  const target = byId.get(nestedEntityId);
  if (!target) return undefined;
  if (target.format !== owner.format || target.graphScope !== owner.graphScope) {
    return undefined;
  }
  return target;
}

export const qaContentAlignmentRule: SiteRule = (ctx: RuleContext): Finding[] => {
  const findings: Finding[] = [];

  for (const page of ctx.crawl.pages) {
    if (page.crawlStatus !== 'fetched') continue;
    const sd = page.structuredData;
    if (!sd || sd.observations.length === 0) continue;

    const qaPages = sd.observations.filter((obs) => {
      const types = getEntityTypeNames(obs);
      return types.includes('FAQPage') || types.includes('QAPage');
    });
    if (qaPages.length === 0) continue;

    const byId = new Map<string, StructuredDataObservation>();
    for (const obs of sd.observations) {
      byId.set(obs.id, obs);
    }

    const items: QaTextItem[] = [];
    let unresolvedReferences = 0;
    let partialOrTruncatedSd = sd.limitsReached;
    const detectedTypes = new Set<string>();

    for (const root of qaPages) {
      const rootTypes = getEntityTypeNames(root);
      const isFaq = rootTypes.includes('FAQPage');
      const isQa = rootTypes.includes('QAPage');
      if (isFaq) detectedTypes.add('FAQPage');
      if (isQa) detectedTypes.add('QAPage');
      if (root.extractionStatus !== 'complete') partialOrTruncatedSd = true;

      const mainEntities = getPropertyValues(root, 'mainEntity');
      if (mainEntities.length === 0) {
        unresolvedReferences += 1;
        continue;
      }

      for (const mainProp of mainEntities) {
        const question = resolveInScope(root, mainProp.nestedEntityId, byId);
        if (!question) {
          unresolvedReferences += 1;
          continue;
        }
        if (question.extractionStatus !== 'complete') partialOrTruncatedSd = true;

        for (const nameProp of getPropertyValues(question, 'name')) {
          if (nameProp.boundedValue !== null && nameProp.boundedValue.trim() !== '') {
            items.push({ label: 'Question.name', text: nameProp.boundedValue });
          } else {
            unresolvedReferences += 1;
          }
        }

        const answerPropNames = isQa
          ? (['acceptedAnswer', 'suggestedAnswer'] as const)
          : (['acceptedAnswer'] as const);

        for (const answerPropName of answerPropNames) {
          for (const ansProp of getPropertyValues(question, answerPropName)) {
            const answer = resolveInScope(question, ansProp.nestedEntityId, byId);
            if (!answer) {
              unresolvedReferences += 1;
              continue;
            }
            if (answer.extractionStatus !== 'complete') partialOrTruncatedSd = true;

            const textProps = getPropertyValues(answer, 'text');
            if (textProps.length === 0) {
              unresolvedReferences += 1;
              continue;
            }
            for (const textProp of textProps) {
              if (textProp.boundedValue !== null && textProp.boundedValue.trim() !== '') {
                items.push({ label: `${answerPropName}.text`, text: textProp.boundedValue });
              } else {
                unresolvedReferences += 1;
              }
            }
          }
        }
      }
    }

    const typeList = [...detectedTypes].sort().join(', ');
    const c = page.contentSignals;

    if (c === undefined) {
      findings.push(
        makeFinding({
          module: AEO_MODULE_ID,
          rule: RULE_ID,
          title: 'FAQ/Q&A structured-data alignment not measured (missing content signals)',
          description:
            `Detected ${typeList} structured data (${items.length} extracted text item(s)), ` +
            'but no ContentSignals were available to compare against static HTML. ' +
            'This does not indicate hidden, spam, or deceptive markup.',
          severity: 'info',
          impact: 'low',
          page,
          measurementState: {
            kind: 'notMeasured',
            reason: 'Content signals were unavailable for static HTML alignment comparison.',
          },
          recommendation: 'Ensure the page returns crawlable HTML if alignment verification is desired.',
          suffix: 'alignment',
        })
      );
      continue;
    }

    const corpus: string[] = [];
    for (const h of c.headings) corpus.push(normalizeForMatch(h.text));
    for (const p of c.paragraphs) corpus.push(normalizeForMatch(p.snippet));
    for (const s of c.sections ?? []) {
      corpus.push(normalizeForMatch(s.headingText));
      if (s.leadParagraphSnippet !== null) {
        corpus.push(normalizeForMatch(s.leadParagraphSnippet));
      }
    }
    // Disclosure summaries/answers and definition groups are part of the same
    // bounded static HTML corpus (no second parse, no semantic inference).
    for (const d of c.disclosures ?? []) {
      if (d.summaryText !== null) corpus.push(normalizeForMatch(d.summaryText));
      if (d.answerSnippet !== null) corpus.push(normalizeForMatch(d.answerSnippet));
    }
    for (const g of c.definitionGroups ?? []) {
      for (const term of g.terms) corpus.push(normalizeForMatch(term));
      for (const definition of g.definitions) corpus.push(normalizeForMatch(definition));
    }

    const nonEmptyCorpus = corpus.filter((s) => s !== '');
    let matchedCount = 0;
    const unmatchedLabels: string[] = [];
    let exceedsSnippetLimit = false;

    for (const item of items) {
      const normalized = normalizeForMatch(item.text);
      if (normalized.length > SNIPPET_LIMIT_CHARS) {
        exceedsSnippetLimit = true;
      }
      if (normalized !== '' && nonEmptyCorpus.some((entry) => entry.includes(normalized))) {
        matchedCount += 1;
      } else {
        unmatchedLabels.push(`${item.label}:"${item.text.replace(/\s+/g, ' ').trim().slice(0, 60)}"`);
      }
    }

    // Only corpus sources actually used here can weaken an alignment result.
    // An image-only limit is deliberately not part of this evidence.
    const corpusSources: ReadonlyArray<{ name: ContentSignalName; present: boolean }> = [
      { name: 'headings', present: true },
      { name: 'paragraphs', present: true },
      { name: 'sections', present: c.sections !== undefined },
      { name: 'disclosures', present: c.disclosures !== undefined },
      { name: 'definitionGroups', present: c.definitionGroups !== undefined },
    ];
    const incompleteCorpus = corpusSources
      .filter((source) => source.present && !isContentSignalComplete(c, source.name))
      .map((source) => source.name);
    // Legacy signals have no scoped flags: the aggregate flag is the only
    // evidence available, so an incomplete aggregate stays conservative.
    const legacyGlobalIncomplete = c.extractionCompleteness === undefined && !c.extractionComplete;

    const reasons: string[] = [];
    if (partialOrTruncatedSd) reasons.push('structured-data extraction was partial or hit limits');
    if (legacyGlobalIncomplete) {
      reasons.push('content extraction hit limits (legacy completeness data; relevant corpus completeness unknown)');
    }
    const ambiguousDisclosures = (c.disclosures ?? []).filter((d) => d.ambiguous).length;
    const ambiguousGroups = (c.definitionGroups ?? []).filter((g) => g.ambiguous).length;
    if (ambiguousDisclosures > 0 || ambiguousGroups > 0) {
      reasons.push(
        `${ambiguousDisclosures} ambiguous disclosure(s) and ${ambiguousGroups} ambiguous definition group(s) were not pairable`
      );
    }
    if (unresolvedReferences > 0) {
      reasons.push(`${unresolvedReferences} nested reference(s) or value(s) could not be resolved within the same format and graphScope`);
    }
    if (items.length === 0) reasons.push('no question/answer text values were resolved');
    if (exceedsSnippetLimit) {
      reasons.push(`one or more text values exceeded the ${SNIPPET_LIMIT_CHARS}-character snippet limit`);
    }
    if (unmatchedLabels.length > 0) {
      reasons.push(`${unmatchedLabels.length} of ${items.length} item(s) did not match bounded static HTML snippets`);
      if (incompleteCorpus.length > 0) {
        // A non-match cannot be treated as a definite mismatch while relevant
        // corpus evidence was incomplete.
        reasons.push(`relevant static HTML corpus source(s) were incomplete: ${incompleteCorpus.join(', ')}`);
      }
    }

    if (reasons.length > 0) {
      findings.push(
        makeFinding({
          module: AEO_MODULE_ID,
          rule: RULE_ID,
          title: `FAQ/Q&A content alignment not fully measured (${matchedCount}/${items.length} matched)`,
          description:
            `Checked ${typeList} structured data against bounded static HTML extraction (matched ${matchedCount}/${items.length}). ` +
            `Limitations: ${reasons.join('; ')}. ` +
            (unmatchedLabels.length > 0
              ? `Unmatched sample: ${unmatchedLabels.slice(0, 5).join(' | ')}. `
              : '') +
            'A non-match in bounded static HTML does NOT prove hidden, spam, or deceptive markup (text may be collapsed in an interactive control, rendered client-side, or fall beyond extraction bounds).',
          severity: 'info',
          impact: 'low',
          page,
          measurementState: {
            kind: 'notMeasured',
            reason: reasons.join('; '),
          },
          recommendation:
            'Manually verify that visible FAQ/Q&A page content matches structured data where rich results or answer clarity matter.',
          suffix: 'alignment',
        })
      );
      continue;
    }

    findings.push(
      makeFinding({
        module: AEO_MODULE_ID,
        rule: RULE_ID,
        title: `FAQ/Q&A structured data matched extracted static HTML (${matchedCount}/${items.length})`,
        description:
          `All ${matchedCount} resolved question/answer text item(s) from ${typeList} structured data were found within available bounded static HTML headings, paragraphs, section snippets, <details>/<summary> observations, or <dl> definition groups (whitespace/case-normalized substring match; no semantic equivalence inference). ` +
          (incompleteCorpus.length > 0
            ? `Relevant corpus source(s) were incomplete (${incompleteCorpus.join(', ')}); these matches were established from the remaining available evidence only. `
            : '') +
          'Static HTML matching does not verify CSS visibility, interactive accordion state, or rich-result/AI-citation eligibility.',
        severity: 'info',
        impact: 'low',
        page,
        measurementState: {
          kind: 'measured',
          evidence: {
            content:
              `types=${typeList}; checked=${items.length}; matched=${matchedCount}; unmatched=0; unresolved=0; ` +
              `corpusIncomplete=${incompleteCorpus.join(',') || 'none'}`,
            sourceUrl: page.finalUrl,
            retrievedAt: sd.retrievedAt,
          },
        },
        recommendation: 'No action required.',
        suffix: 'alignment',
      })
    );
  }

  return findings;
};
