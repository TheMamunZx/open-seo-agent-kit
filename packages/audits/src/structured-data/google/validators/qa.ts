/**
 * Google Q&A (QAPage) structured data validator (Phase 5B.2.8).
 *
 * Documentation:
 * https://developers.google.com/search/docs/appearance/structured-data/qapage
 *
 * Validates standard Q&A (`QAPage`) structured data only:
 *   - QAPage: expects one QAPage per scope, with mainEntity resolving to one Question.
 *   - Question: requires `name` (non-empty text), `answerCount` (non-negative integer),
 *     and at least one `acceptedAnswer` or `suggestedAnswer` when `answerCount > 0`.
 *     `answerCount: 0` with no answers is structurally valid (unanswered) but not eligible
 *     for Q&A rich results.
 *   - Answer: requires `text` (non-empty text); recommended properties (`author`,
 *     `author.url`, `comment`, `commentCount`, `dateModified`, `datePublished`,
 *     `digitalSourceType`, `image`, `upvoteCount`, `url`, `video`) are advisory only.
 *   - Comment: requires `text` (non-empty text); supports nested/threaded comments with
 *     cycle-safe traversal; recommended properties (`author`, `author.url`, `comment`,
 *     `commentCount`, `dateModified`, `datePublished`, `digitalSourceType`, `image`, `video`)
 *     are advisory only.
 *
 * Out of scope:
 *   - Education Q&A (`education-qa`) remains unimplemented.
 *   - Discussion Forum (`discussion-forum` / `DiscussionForumPosting` / `SocialMediaPosting`)
 *     remains unimplemented and is not matched here.
 *
 * Everything here is derived from bounded structured-data observations. No
 * external URLs, author profiles, images, or videos are fetched, and technical
 * validation never implies Google Search eligibility or appearance.
 */

import type { CrawlPageResult, StructuredDataObservation } from '@open-seo-agent-kit/crawler';
import type { Finding } from '@open-seo-agent-kit/core';
import {
  computeStatus,
  getEntityTypeNames,
  getFirstProperty,
  getPropertyValues,
  makeGoogleFeatureFinding,
} from './shared.js';
import { parseIsoDate } from './event.js';
import type { FeatureValidator } from './shared.js';
import type { FeatureValidationContext, GoogleFeatureResult } from '../feature-types.js';
import type { VocabularyRegistry } from '../../vocabulary/registry.js';

const FEATURE_ID = 'qa';

const APPLICABLE_TYPES = ['QAPage'];

const DIGITAL_SOURCE_TYPES = new Set([
  'TrainedAlgorithmicMediaDigitalSource',
  'AlgorithmicMediaDigitalSource',
]);

const QUESTION_RECOMMENDED = ['text', 'author', 'datePublished', 'upvoteCount'] as const;
const ANSWER_RECOMMENDED = ['author', 'datePublished', 'upvoteCount', 'url'] as const;

function firstType(obs: StructuredDataObservation): string | null {
  const names = getEntityTypeNames(obs);
  return names.length ? names[0] ?? null : null;
}

/** Read a bounded property as trimmed text, or null when absent/empty. */
function textOf(obs: StructuredDataObservation, name: string): string | null {
  const p = getFirstProperty(obs, name);
  if (!p || p.boundedValue === null) return null;
  const v = String(p.boundedValue).trim();
  return v === '' ? null : v;
}

/** True if typeName equals target or is reliably established as its active subtype in registry. */
function isTypeOrEstablishedSubtype(
  typeName: string,
  target: string,
  registry: VocabularyRegistry
): boolean {
  if (typeName === target) return true;
  if (registry.lookupType(typeName).status !== 'active') return false;
  return registry.isSubtypeOf(typeName, target) === true;
}

/** True if the observation is a QAPage (does not match DiscussionForumPosting or standalone Question). */
function isQaPageEntity(obs: StructuredDataObservation, registry: VocabularyRegistry): boolean {
  const types = getEntityTypeNames(obs);
  return types.some((t) => isTypeOrEstablishedSubtype(t, 'QAPage', registry));
}

/** Resolve a nested entity by ID strictly within the owner's format and graph scope. */
function resolveInScope(
  owner: StructuredDataObservation,
  nestedEntityId: string | null,
  ctx: FeatureValidationContext
): StructuredDataObservation | undefined {
  if (!nestedEntityId) return undefined;
  const target = ctx.byId.get(nestedEntityId);
  if (!target) return undefined;
  if (target.format !== owner.format || target.graphScope !== owner.graphScope) {
    return undefined;
  }
  return target;
}

/** Parse a non-negative safe integer from trimmed decimal digits. */
function parseNonNegativeInt(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const n = Number(trimmed);
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
}

/** True for a valid absolute HTTP(S) URL (never fetched). */
function isValidHttpUrl(value: string): boolean {
  try {
    const u = new URL(value);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

/** Normalize a Schema.org term value (full URL or schema: prefix) without changing casing. */
function localTerm(raw: string): string {
  return raw
    .trim()
    .replace(/^https?:\/\/schema\.org\//i, '')
    .replace(/^schema:/i, '');
}

/** Validate supplied ISO 8601 datePublished / dateModified without assuming UTC. */
function validateDates(
  obs: StructuredDataObservation,
  ctx: FeatureValidationContext,
  prefix: string
): Finding[] {
  const findings: Finding[] = [];
  for (const field of ['datePublished', 'dateModified'] as const) {
    const prop = getFirstProperty(obs, field);
    if (!prop) continue;
    const raw = prop.boundedValue !== null ? String(prop.boundedValue).trim() : '';
    if (raw === '' || !parseIsoDate(raw).valid) {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'invalid-date',
            pageUrl: ctx.page.finalUrl,
            format: obs.format,
            entityType: firstType(obs),
            entityId: obs.id,
            graphScope: obs.graphScope,
            propertyPath: `${prefix}.${field}`,
            observedValue: prop.boundedValue,
            expected: 'ISO 8601 date (YYYY-MM-DD) or date-time',
            severity: 'info',
            recommendation: `Provide a valid ISO 8601 ${field} value.`,
            measurementState: {
              kind: 'measured',
              evidence: { content: `${field}=${raw || 'empty'}`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
    }
  }
  return findings;
}

/** Validate optional digitalSourceType against Google's documented values. */
function validateDigitalSourceType(
  obs: StructuredDataObservation,
  ctx: FeatureValidationContext,
  prefix: string
): { findings: Finding[]; partial: boolean } {
  const findings: Finding[] = [];
  let partial = false;

  for (const prop of getPropertyValues(obs, 'digitalSourceType')) {
    if (prop.valueKind === 'nested') {
      const target = resolveInScope(obs, prop.nestedEntityId, ctx);
      if (!target) {
        partial = true;
        findings.push(
          makeGoogleFeatureFinding(
            {
              featureId: FEATURE_ID,
              ruleId: 'digital-source-type-nested-unresolvable',
              pageUrl: ctx.page.finalUrl,
              format: obs.format,
              entityType: firstType(obs),
              entityId: obs.id,
              graphScope: obs.graphScope,
              propertyPath: `${prefix}.digitalSourceType`,
              observedValue: null,
              expected: 'TrainedAlgorithmicMediaDigitalSource or AlgorithmicMediaDigitalSource',
              severity: 'info',
              recommendation:
                'The digitalSourceType nested-entity relationship could not be resolved from the bounded extraction.',
              measurementState: {
                kind: 'notMeasured',
                reason: 'digitalSourceType nested-entity relationship is not resolvable from the current extraction.',
              },
            },
            ctx.page as unknown as CrawlPageResult
          )
        );
        continue;
      }

      const candidates = [
        ...(target.itemId ? [localTerm(target.itemId)] : []),
        ...getEntityTypeNames(target),
      ];
      if (!candidates.some((c) => DIGITAL_SOURCE_TYPES.has(c))) {
        findings.push(
          makeGoogleFeatureFinding(
            {
              featureId: FEATURE_ID,
              ruleId: 'invalid-digital-source-type',
              pageUrl: ctx.page.finalUrl,
              format: target.format,
              entityType: firstType(target),
              entityId: target.id,
              graphScope: target.graphScope,
              propertyPath: `${prefix}.digitalSourceType`,
              observedValue: candidates.join(', ') || 'none',
              expected: [...DIGITAL_SOURCE_TYPES].join(' or '),
              severity: 'info',
              recommendation:
                'Use TrainedAlgorithmicMediaDigitalSource or AlgorithmicMediaDigitalSource for digitalSourceType.',
              measurementState: {
                kind: 'measured',
                evidence: {
                  content: `digitalSourceType=${candidates.join(', ') || 'none'}`,
                  sourceUrl: ctx.page.finalUrl,
                  retrievedAt: new Date(),
                },
              },
            },
            ctx.page as unknown as CrawlPageResult
          )
        );
      }
      continue;
    }

    const raw = prop.boundedValue !== null ? String(prop.boundedValue).trim() : '';
    const normalized = localTerm(raw);
    if (raw === '' || !DIGITAL_SOURCE_TYPES.has(normalized)) {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'invalid-digital-source-type',
            pageUrl: ctx.page.finalUrl,
            format: obs.format,
            entityType: firstType(obs),
            entityId: obs.id,
            graphScope: obs.graphScope,
            propertyPath: `${prefix}.digitalSourceType`,
            observedValue: prop.boundedValue,
            expected: [...DIGITAL_SOURCE_TYPES].join(' or '),
            severity: 'info',
            recommendation:
              'Use TrainedAlgorithmicMediaDigitalSource or AlgorithmicMediaDigitalSource for digitalSourceType.',
            measurementState: {
              kind: 'measured',
              evidence: {
                content: `digitalSourceType=${raw || 'empty'}`,
                sourceUrl: ctx.page.finalUrl,
                retrievedAt: new Date(),
              },
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
    }
  }

  return { findings, partial };
}

/** Validate optional author (Person/Organization with name and optional url). */
function validateAuthors(
  obs: StructuredDataObservation,
  ctx: FeatureValidationContext,
  prefix: string
): { findings: Finding[]; partial: boolean } {
  const findings: Finding[] = [];
  let partial = false;

  for (const prop of getPropertyValues(obs, 'author')) {
    if (prop.valueKind === 'nested') {
      const author = resolveInScope(obs, prop.nestedEntityId, ctx);
      if (!author) {
        partial = true;
        findings.push(
          makeGoogleFeatureFinding(
            {
              featureId: FEATURE_ID,
              ruleId: 'author-nested-unresolvable',
              pageUrl: ctx.page.finalUrl,
              format: obs.format,
              entityType: firstType(obs),
              entityId: obs.id,
              graphScope: obs.graphScope,
              propertyPath: `${prefix}.author`,
              observedValue: null,
              expected: 'resolvable Person or Organization entity',
              severity: 'info',
              recommendation: 'The author nested-entity relationship could not be resolved from the bounded extraction.',
              measurementState: {
                kind: 'notMeasured',
                reason: 'Author nested-entity relationship is not resolvable from the current extraction.',
              },
            },
            ctx.page as unknown as CrawlPageResult
          )
        );
        continue;
      }

      const types = getEntityTypeNames(author);
      if (
        !types.some(
          (t) =>
            isTypeOrEstablishedSubtype(t, 'Person', ctx.registry) ||
            isTypeOrEstablishedSubtype(t, 'Organization', ctx.registry)
        )
      ) {
        findings.push(
          makeGoogleFeatureFinding(
            {
              featureId: FEATURE_ID,
              ruleId: 'invalid-author-type',
              pageUrl: ctx.page.finalUrl,
              format: author.format,
              entityType: firstType(author),
              entityId: author.id,
              graphScope: author.graphScope,
              propertyPath: `${prefix}.author`,
              observedValue: types.join(', ') || 'none',
              expected: 'Person or Organization',
              severity: 'info',
              recommendation: 'Use a Person or Organization entity for author.',
              measurementState: {
                kind: 'measured',
                evidence: {
                  content: `author types=${types.join(', ') || 'none'}`,
                  sourceUrl: ctx.page.finalUrl,
                  retrievedAt: new Date(),
                },
              },
            },
            ctx.page as unknown as CrawlPageResult
          )
        );
      }

      if (textOf(author, 'name') === null) {
        findings.push(
          makeGoogleFeatureFinding(
            {
              featureId: FEATURE_ID,
              ruleId: 'missing-author-name',
              pageUrl: ctx.page.finalUrl,
              format: author.format,
              entityType: firstType(author),
              entityId: author.id,
              graphScope: author.graphScope,
              propertyPath: `${prefix}.author.name`,
              observedValue: null,
              expected: 'non-empty author name',
              severity: 'info',
              recommendation: 'Provide a non-empty name for the author entity.',
              measurementState: {
                kind: 'measured',
                evidence: { content: 'author.name not observed or empty', sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
              },
            },
            ctx.page as unknown as CrawlPageResult
          )
        );
      }

      for (const urlProp of getPropertyValues(author, 'url')) {
        const rawUrl = urlProp.boundedValue !== null ? String(urlProp.boundedValue).trim() : '';
        if (rawUrl === '' || !isValidHttpUrl(rawUrl)) {
          findings.push(
            makeGoogleFeatureFinding(
              {
                featureId: FEATURE_ID,
                ruleId: 'invalid-author-url',
                pageUrl: ctx.page.finalUrl,
                format: author.format,
                entityType: firstType(author),
                entityId: author.id,
                graphScope: author.graphScope,
                propertyPath: `${prefix}.author.url`,
                observedValue: urlProp.boundedValue,
                expected: 'absolute http(s) URL',
                severity: 'info',
                recommendation: 'Provide a valid absolute http(s) URL for author.url.',
                measurementState: {
                  kind: 'measured',
                  evidence: {
                    content: `author.url=${rawUrl || 'empty'}`,
                    sourceUrl: ctx.page.finalUrl,
                    retrievedAt: new Date(),
                  },
                },
              },
              ctx.page as unknown as CrawlPageResult
            )
          );
        }
      }
    } else {
      const raw = prop.boundedValue !== null ? String(prop.boundedValue).trim() : '';
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'author-not-measured',
            pageUrl: ctx.page.finalUrl,
            format: obs.format,
            entityType: firstType(obs),
            entityId: obs.id,
            graphScope: obs.graphScope,
            propertyPath: `${prefix}.author`,
            observedValue: raw || prop.boundedValue,
            expected: 'Person or Organization entity',
            severity: 'info',
            recommendation: 'Represent author as a Person or Organization entity.',
            measurementState: {
              kind: 'notMeasured',
              reason: 'Author is not a resolvable entity; author type and name cannot be validated.',
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
    }
  }

  return { findings, partial };
}

/** Validate an optional non-negative integer count property (upvoteCount or commentCount). */
function validateOptionalCount(
  obs: StructuredDataObservation,
  field: 'upvoteCount' | 'commentCount',
  ctx: FeatureValidationContext,
  prefix: string
): { findings: Finding[]; value: number | null } {
  const findings: Finding[] = [];
  const prop = getFirstProperty(obs, field);
  if (!prop) return { findings, value: null };

  const raw = prop.boundedValue !== null ? String(prop.boundedValue).trim() : '';
  const parsed = raw === '' ? null : parseNonNegativeInt(raw);
  if (parsed === null) {
    findings.push(
      makeGoogleFeatureFinding(
        {
          featureId: FEATURE_ID,
          ruleId: field === 'upvoteCount' ? 'invalid-upvote-count' : 'invalid-comment-count',
          pageUrl: ctx.page.finalUrl,
          format: obs.format,
          entityType: firstType(obs),
          entityId: obs.id,
          graphScope: obs.graphScope,
          propertyPath: `${prefix}.${field}`,
          observedValue: prop.boundedValue,
          expected: 'non-negative integer',
          severity: 'info',
          recommendation: `Provide a valid non-negative integer for ${field}.`,
          measurementState: {
            kind: 'measured',
            evidence: { content: `${field}=${raw || 'empty'}`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
          },
        },
        ctx.page as unknown as CrawlPageResult
      )
    );
  }
  return { findings, value: parsed };
}

/** Validate optional image or video property on Question, Answer, or Comment (URL or nested ImageObject/VideoObject; never fetched). */
function validateMediaProperty(
  obs: StructuredDataObservation,
  propName: 'image' | 'video',
  expectedType: 'ImageObject' | 'VideoObject',
  ctx: FeatureValidationContext,
  prefix: string
): { findings: Finding[]; partial: boolean } {
  const findings: Finding[] = [];
  let partial = false;

  for (const prop of getPropertyValues(obs, propName)) {
    if (prop.valueKind === 'nested') {
      const target = resolveInScope(obs, prop.nestedEntityId, ctx);
      if (!target) {
        partial = true;
        findings.push(
          makeGoogleFeatureFinding(
            {
              featureId: FEATURE_ID,
              ruleId: `${propName}-nested-unresolvable`,
              pageUrl: ctx.page.finalUrl,
              format: obs.format,
              entityType: firstType(obs),
              entityId: obs.id,
              graphScope: obs.graphScope,
              propertyPath: `${prefix}.${propName}`,
              observedValue: null,
              expected: `resolvable ${expectedType} entity`,
              severity: 'info',
              recommendation:
                `The ${propName} nested-entity relationship could not be resolved from the bounded extraction.`,
              measurementState: {
                kind: 'notMeasured',
                reason: `${propName} nested-entity relationship is not resolvable from the current extraction.`,
              },
            },
            ctx.page as unknown as CrawlPageResult
          )
        );
        continue;
      }

      const types = getEntityTypeNames(target);
      if (!types.some((t) => isTypeOrEstablishedSubtype(t, expectedType, ctx.registry))) {
        findings.push(
          makeGoogleFeatureFinding(
            {
              featureId: FEATURE_ID,
              ruleId: `invalid-${propName}-type`,
              pageUrl: ctx.page.finalUrl,
              format: target.format,
              entityType: firstType(target),
              entityId: target.id,
              graphScope: target.graphScope,
              propertyPath: `${prefix}.${propName}`,
              observedValue: types.join(', ') || 'none',
              expected: expectedType,
              severity: 'info',
              recommendation: `Use a ${expectedType} entity or URL for ${propName}.`,
              measurementState: {
                kind: 'measured',
                evidence: {
                  content: `${propName} types=${types.join(', ') || 'none'}`,
                  sourceUrl: ctx.page.finalUrl,
                  retrievedAt: new Date(),
                },
              },
            },
            ctx.page as unknown as CrawlPageResult
          )
        );
      }
    } else {
      const raw = prop.boundedValue !== null ? String(prop.boundedValue).trim() : '';
      if (raw === '' || !isValidHttpUrl(raw)) {
        findings.push(
          makeGoogleFeatureFinding(
            {
              featureId: FEATURE_ID,
              ruleId: `invalid-${propName}-url`,
              pageUrl: ctx.page.finalUrl,
              format: obs.format,
              entityType: firstType(obs),
              entityId: obs.id,
              graphScope: obs.graphScope,
              propertyPath: `${prefix}.${propName}`,
              observedValue: prop.boundedValue,
              expected: `absolute http(s) URL or ${expectedType}`,
              severity: 'info',
              recommendation: `Provide a valid absolute http(s) URL or ${expectedType} for ${propName}.`,
              measurementState: {
                kind: 'measured',
                evidence: {
                  content: `${propName}=${raw || 'empty'}`,
                  sourceUrl: ctx.page.finalUrl,
                  retrievedAt: new Date(),
                },
              },
            },
            ctx.page as unknown as CrawlPageResult
          )
        );
      }
    }
  }

  return { findings, partial };
}

/**
 * Validate Comment entities and nested/threaded replies with cycle-safe traversal.
 */
function validateComments(
  owner: StructuredDataObservation,
  ctx: FeatureValidationContext,
  prefix: string,
  visitedComments: Set<string>
): { findings: Finding[]; partial: boolean; resolvedCount: number; hasUnresolved: boolean } {
  const findings: Finding[] = [];
  let partial = false;
  let resolvedCount = 0;
  let hasUnresolved = false;

  for (const prop of getPropertyValues(owner, 'comment')) {
    if (prop.valueKind !== 'nested') {
      hasUnresolved = true;
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'comment-not-entity',
            pageUrl: ctx.page.finalUrl,
            format: owner.format,
            entityType: firstType(owner),
            entityId: owner.id,
            graphScope: owner.graphScope,
            propertyPath: `${prefix}.comment`,
            observedValue: prop.boundedValue,
            expected: 'Comment entity',
            severity: 'info',
            recommendation: 'Represent each comment as a nested Comment entity.',
            measurementState: {
              kind: 'notMeasured',
              reason: 'comment is not a resolvable entity; Comment fields cannot be validated.',
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
      continue;
    }

    const comment = resolveInScope(owner, prop.nestedEntityId, ctx);
    if (!comment) {
      partial = true;
      hasUnresolved = true;
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'comment-nested-unresolvable',
            pageUrl: ctx.page.finalUrl,
            format: owner.format,
            entityType: firstType(owner),
            entityId: owner.id,
            graphScope: owner.graphScope,
            propertyPath: `${prefix}.comment`,
            observedValue: null,
            expected: 'resolvable Comment entity',
            severity: 'info',
            recommendation: 'The comment nested-entity relationship could not be resolved from the bounded extraction.',
            measurementState: {
              kind: 'notMeasured',
              reason: 'Comment nested-entity relationship is not resolvable from the current extraction.',
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
      continue;
    }

    const commentTypes = getEntityTypeNames(comment);
    if (!commentTypes.some((t) => isTypeOrEstablishedSubtype(t, 'Comment', ctx.registry))) {
      hasUnresolved = true;
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'comment-unexpected-type',
            pageUrl: ctx.page.finalUrl,
            format: comment.format,
            entityType: firstType(comment),
            entityId: comment.id,
            graphScope: comment.graphScope,
            propertyPath: `${prefix}.comment`,
            observedValue: commentTypes.join(', ') || 'none',
            expected: 'Comment',
            severity: 'info',
            recommendation: 'Use a Comment entity for comment properties.',
            measurementState: {
              kind: 'measured',
              evidence: {
                content: `comment types=${commentTypes.join(', ') || 'none'}`,
                sourceUrl: ctx.page.finalUrl,
                retrievedAt: new Date(),
              },
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
      continue;
    }

    resolvedCount += 1;

    // Cycle-safe traversal & repeated-reference guard
    if (visitedComments.has(comment.id)) {
      continue;
    }
    visitedComments.add(comment.id);

    const commentPath = `${prefix}.comment`;

    // Required: Comment.text
    if (textOf(comment, 'text') === null) {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'missing-comment-text',
            pageUrl: ctx.page.finalUrl,
            format: comment.format,
            entityType: firstType(comment),
            entityId: comment.id,
            graphScope: comment.graphScope,
            propertyPath: `${commentPath}.text`,
            observedValue: getFirstProperty(comment, 'text')?.boundedValue ?? null,
            expected: 'non-empty comment text',
            severity: 'low',
            recommendation: 'Provide non-empty text for the Comment entity.',
            measurementState: {
              kind: 'measured',
              evidence: { content: 'Comment.text not observed or empty', sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
    }

    const authorRes = validateAuthors(comment, ctx, commentPath);
    findings.push(...authorRes.findings);
    if (authorRes.partial) partial = true;

    findings.push(...validateDates(comment, ctx, commentPath));

    const dstRes = validateDigitalSourceType(comment, ctx, commentPath);
    findings.push(...dstRes.findings);
    if (dstRes.partial) partial = true;

    const countRes = validateOptionalCount(comment, 'commentCount', ctx, commentPath);
    findings.push(...countRes.findings);

    const imgRes = validateMediaProperty(comment, 'image', 'ImageObject', ctx, commentPath);
    findings.push(...imgRes.findings);
    if (imgRes.partial) partial = true;

    const vidRes = validateMediaProperty(comment, 'video', 'VideoObject', ctx, commentPath);
    findings.push(...vidRes.findings);
    if (vidRes.partial) partial = true;

    const nestedRes = validateComments(comment, ctx, commentPath, visitedComments);
    findings.push(...nestedRes.findings);
    if (nestedRes.partial) partial = true;

    if (countRes.value !== null) {
      if (!nestedRes.hasUnresolved && nestedRes.resolvedCount > countRes.value) {
        findings.push(
          makeGoogleFeatureFinding(
            {
              featureId: FEATURE_ID,
              ruleId: 'comment-count-below-marked-up-comments',
              pageUrl: ctx.page.finalUrl,
              format: comment.format,
              entityType: firstType(comment),
              entityId: comment.id,
              graphScope: comment.graphScope,
              propertyPath: `${commentPath}.commentCount`,
              observedValue: String(countRes.value),
              expected: `commentCount >= ${nestedRes.resolvedCount} (marked-up nested comments)`,
              severity: 'info',
              recommendation: 'Ensure commentCount reflects at least the number of marked-up comments.',
              measurementState: {
                kind: 'measured',
                evidence: {
                  content: `commentCount=${countRes.value}; markedUpComments=${nestedRes.resolvedCount}`,
                  sourceUrl: ctx.page.finalUrl,
                  retrievedAt: new Date(),
                },
              },
            },
            ctx.page as unknown as CrawlPageResult
          )
        );
      } else if (countRes.value > nestedRes.resolvedCount || nestedRes.hasUnresolved) {
        findings.push(
          makeGoogleFeatureFinding(
            {
              featureId: FEATURE_ID,
              ruleId: 'count-semantics-not-measured',
              pageUrl: ctx.page.finalUrl,
              format: comment.format,
              entityType: firstType(comment),
              entityId: comment.id,
              graphScope: comment.graphScope,
              propertyPath: `${commentPath}.commentCount`,
              observedValue: String(countRes.value),
              expected: 'total comment count matching site replies',
              severity: 'info',
              recommendation:
                'No action; total commentCount cannot be verified against paginated or hidden comments.',
              measurementState: {
                kind: 'notMeasured',
                reason: 'Pagination or hidden replies may leave some comments out of bounded markup.',
              },
            },
            ctx.page as unknown as CrawlPageResult
          )
        );
      }
    }
  }

  return { findings, partial, resolvedCount, hasUnresolved };
}

/** Validate a single Answer entity (required text + optional recommended properties). */
function validateAnswer(
  answer: StructuredDataObservation,
  ctx: FeatureValidationContext,
  answerPath: string,
  visitedAnswers: Set<string>,
  visitedComments: Set<string>
): { findings: Finding[]; partial: boolean } {
  const findings: Finding[] = [];
  let partial = false;

  if (visitedAnswers.has(answer.id)) {
    return { findings, partial };
  }
  visitedAnswers.add(answer.id);

  // Required: Answer.text
  if (textOf(answer, 'text') === null) {
    findings.push(
      makeGoogleFeatureFinding(
        {
          featureId: FEATURE_ID,
          ruleId: 'missing-answer-text',
          pageUrl: ctx.page.finalUrl,
          format: answer.format,
          entityType: firstType(answer),
          entityId: answer.id,
          graphScope: answer.graphScope,
          propertyPath: `${answerPath}.text`,
          observedValue: getFirstProperty(answer, 'text')?.boundedValue ?? null,
          expected: 'non-empty answer text',
          severity: 'low',
          recommendation: 'Provide non-empty text for the Answer entity.',
          measurementState: {
            kind: 'measured',
            evidence: { content: 'Answer.text not observed or empty', sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
          },
        },
        ctx.page as unknown as CrawlPageResult
      )
    );
  }

  // Advisory omitted recommended properties
  const present = new Set(answer.propertyNames);
  for (const rec of ANSWER_RECOMMENDED) {
    if (!present.has(rec)) {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'recommended-property-missing',
            pageUrl: ctx.page.finalUrl,
            format: answer.format,
            entityType: firstType(answer),
            entityId: answer.id,
            graphScope: answer.graphScope,
            propertyPath: `${answerPath}.${rec}`,
            observedValue: null,
            expected: `${rec} (recommended)`,
            severity: 'info',
            recommendation: `Consider adding the recommended "${rec}" property to the Answer entity.`,
            measurementState: {
              kind: 'notMeasured',
              reason: `Recommended property "${rec}" is not observed; it is advisory, not required.`,
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
    }
  }

  // Optional URL syntax (never fetched)
  for (const urlProp of getPropertyValues(answer, 'url')) {
    const rawUrl = urlProp.boundedValue !== null ? String(urlProp.boundedValue).trim() : '';
    if (rawUrl === '' || !isValidHttpUrl(rawUrl)) {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'invalid-answer-url',
            pageUrl: ctx.page.finalUrl,
            format: answer.format,
            entityType: firstType(answer),
            entityId: answer.id,
            graphScope: answer.graphScope,
            propertyPath: `${answerPath}.url`,
            observedValue: urlProp.boundedValue,
            expected: 'absolute http(s) URL',
            severity: 'info',
            recommendation: 'Provide a valid absolute http(s) URL linking directly to the answer.',
            measurementState: {
              kind: 'measured',
              evidence: { content: `Answer.url=${rawUrl || 'empty'}`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
    }
  }

  const authorRes = validateAuthors(answer, ctx, answerPath);
  findings.push(...authorRes.findings);
  if (authorRes.partial) partial = true;

  findings.push(...validateDates(answer, ctx, answerPath));

  const dstRes = validateDigitalSourceType(answer, ctx, answerPath);
  findings.push(...dstRes.findings);
  if (dstRes.partial) partial = true;

  const upvoteRes = validateOptionalCount(answer, 'upvoteCount', ctx, answerPath);
  findings.push(...upvoteRes.findings);

  const commentCountRes = validateOptionalCount(answer, 'commentCount', ctx, answerPath);
  findings.push(...commentCountRes.findings);

  const imgRes = validateMediaProperty(answer, 'image', 'ImageObject', ctx, answerPath);
  findings.push(...imgRes.findings);
  if (imgRes.partial) partial = true;

  const vidRes = validateMediaProperty(answer, 'video', 'VideoObject', ctx, answerPath);
  findings.push(...vidRes.findings);
  if (vidRes.partial) partial = true;

  const commentRes = validateComments(answer, ctx, answerPath, visitedComments);
  findings.push(...commentRes.findings);
  if (commentRes.partial) partial = true;

  if (commentCountRes.value !== null) {
    if (!commentRes.hasUnresolved && commentRes.resolvedCount > commentCountRes.value) {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'comment-count-below-marked-up-comments',
            pageUrl: ctx.page.finalUrl,
            format: answer.format,
            entityType: firstType(answer),
            entityId: answer.id,
            graphScope: answer.graphScope,
            propertyPath: `${answerPath}.commentCount`,
            observedValue: String(commentCountRes.value),
            expected: `commentCount >= ${commentRes.resolvedCount} (marked-up comments)`,
            severity: 'info',
            recommendation: 'Ensure commentCount reflects at least the number of marked-up comments.',
            measurementState: {
              kind: 'measured',
              evidence: {
                content: `commentCount=${commentCountRes.value}; markedUpComments=${commentRes.resolvedCount}`,
                sourceUrl: ctx.page.finalUrl,
                retrievedAt: new Date(),
              },
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
    } else if (commentCountRes.value > commentRes.resolvedCount || commentRes.hasUnresolved) {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'count-semantics-not-measured',
            pageUrl: ctx.page.finalUrl,
            format: answer.format,
            entityType: firstType(answer),
            entityId: answer.id,
            graphScope: answer.graphScope,
            propertyPath: `${answerPath}.commentCount`,
            observedValue: String(commentCountRes.value),
            expected: 'total comment count matching site replies',
            severity: 'info',
            recommendation: 'No action; total commentCount cannot be verified against paginated or hidden comments.',
            measurementState: {
              kind: 'notMeasured',
              reason: 'Pagination or hidden replies may leave some comments out of bounded markup.',
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
    }
  }

  return { findings, partial };
}

/** Validate a Question entity under QAPage.mainEntity. */
function validateQuestion(
  question: StructuredDataObservation,
  ctx: FeatureValidationContext,
  visitedAnswers: Set<string>,
  visitedComments: Set<string>
): { findings: Finding[]; partial: boolean } {
  const findings: Finding[] = [];
  let partial = false;
  const qPath = 'mainEntity';

  // Required: Question.name
  if (textOf(question, 'name') === null) {
    findings.push(
      makeGoogleFeatureFinding(
        {
          featureId: FEATURE_ID,
          ruleId: 'missing-question-name',
          pageUrl: ctx.page.finalUrl,
          format: question.format,
          entityType: firstType(question),
          entityId: question.id,
          graphScope: question.graphScope,
          propertyPath: `${qPath}.name`,
          observedValue: getFirstProperty(question, 'name')?.boundedValue ?? null,
          expected: 'non-empty Question.name',
          severity: 'low',
          recommendation: 'Provide a non-empty name describing the question.',
          measurementState: {
            kind: 'measured',
            evidence: { content: 'Question.name not observed or empty', sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
          },
        },
        ctx.page as unknown as CrawlPageResult
      )
    );
  }

  // Required: Question.answerCount (non-negative integer)
  const answerCountProp = getFirstProperty(question, 'answerCount');
  let answerCount: number | null = null;
  if (!answerCountProp || (answerCountProp.boundedValue ?? '').trim() === '') {
    findings.push(
      makeGoogleFeatureFinding(
        {
          featureId: FEATURE_ID,
          ruleId: 'missing-answer-count',
          pageUrl: ctx.page.finalUrl,
          format: question.format,
          entityType: firstType(question),
          entityId: question.id,
          graphScope: question.graphScope,
          propertyPath: `${qPath}.answerCount`,
          observedValue: null,
          expected: 'non-negative integer answerCount',
          severity: 'low',
          recommendation: 'Provide answerCount (0 or greater) on the Question entity.',
          measurementState: {
            kind: 'measured',
            evidence: { content: 'Question.answerCount not observed', sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
          },
        },
        ctx.page as unknown as CrawlPageResult
      )
    );
  } else {
    const rawCount = String(answerCountProp.boundedValue).trim();
    answerCount = parseNonNegativeInt(rawCount);
    if (answerCount === null) {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'invalid-answer-count',
            pageUrl: ctx.page.finalUrl,
            format: question.format,
            entityType: firstType(question),
            entityId: question.id,
            graphScope: question.graphScope,
            propertyPath: `${qPath}.answerCount`,
            observedValue: answerCountProp.boundedValue,
            expected: 'non-negative integer',
            severity: 'low',
            recommendation: 'Provide a valid non-negative integer for answerCount.',
            measurementState: {
              kind: 'measured',
              evidence: { content: `answerCount=${rawCount}`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
    }
  }

  // Validate acceptedAnswer and suggestedAnswer entities
  const acceptedProps = getPropertyValues(question, 'acceptedAnswer');
  const suggestedProps = getPropertyValues(question, 'suggestedAnswer');
  const totalDeclaredAnswerProps = acceptedProps.length + suggestedProps.length;
  let resolvedAnswersCount = 0;
  let hasUnresolvedAnswer = false;

  for (const [propName, props] of [
    ['acceptedAnswer', acceptedProps],
    ['suggestedAnswer', suggestedProps],
  ] as const) {
    const answerPath = `${qPath}.${propName}`;
    for (const prop of props) {
      if (prop.valueKind !== 'nested') {
        hasUnresolvedAnswer = true;
        findings.push(
          makeGoogleFeatureFinding(
            {
              featureId: FEATURE_ID,
              ruleId: 'answer-not-entity',
              pageUrl: ctx.page.finalUrl,
              format: question.format,
              entityType: firstType(question),
              entityId: question.id,
              graphScope: question.graphScope,
              propertyPath: answerPath,
              observedValue: prop.boundedValue,
              expected: 'Answer entity',
              severity: 'low',
              recommendation: `Represent ${propName} as an Answer entity.`,
              measurementState: {
                kind: 'measured',
                evidence: {
                  content: `${propName}=${prop.boundedValue ?? 'none'}`,
                  sourceUrl: ctx.page.finalUrl,
                  retrievedAt: new Date(),
                },
              },
            },
            ctx.page as unknown as CrawlPageResult
          )
        );
        continue;
      }

      const answer = resolveInScope(question, prop.nestedEntityId, ctx);
      if (!answer) {
        partial = true;
        hasUnresolvedAnswer = true;
        findings.push(
          makeGoogleFeatureFinding(
            {
              featureId: FEATURE_ID,
              ruleId: 'answer-nested-unresolvable',
              pageUrl: ctx.page.finalUrl,
              format: question.format,
              entityType: firstType(question),
              entityId: question.id,
              graphScope: question.graphScope,
              propertyPath: answerPath,
              observedValue: null,
              expected: 'resolvable Answer entity',
              severity: 'info',
              recommendation: `The ${propName} nested-entity relationship could not be resolved from the bounded extraction.`,
              measurementState: {
                kind: 'notMeasured',
                reason: `${propName} nested-entity relationship is not resolvable from the current extraction.`,
              },
            },
            ctx.page as unknown as CrawlPageResult
          )
        );
        continue;
      }

      const ansTypes = getEntityTypeNames(answer);
      if (!ansTypes.some((t) => isTypeOrEstablishedSubtype(t, 'Answer', ctx.registry))) {
        hasUnresolvedAnswer = true;
        findings.push(
          makeGoogleFeatureFinding(
            {
              featureId: FEATURE_ID,
              ruleId: 'answer-unexpected-type',
              pageUrl: ctx.page.finalUrl,
              format: answer.format,
              entityType: firstType(answer),
              entityId: answer.id,
              graphScope: answer.graphScope,
              propertyPath: answerPath,
              observedValue: ansTypes.join(', ') || 'none',
              expected: 'Answer',
              severity: 'low',
              recommendation: `Use an Answer entity for ${propName}.`,
              measurementState: {
                kind: 'measured',
                evidence: {
                  content: `${propName} types=${ansTypes.join(', ') || 'none'}`,
                  sourceUrl: ctx.page.finalUrl,
                  retrievedAt: new Date(),
                },
              },
            },
            ctx.page as unknown as CrawlPageResult
          )
        );
        continue;
      }

      resolvedAnswersCount += 1;
      const ansRes = validateAnswer(answer, ctx, answerPath, visitedAnswers, visitedComments);
      findings.push(...ansRes.findings);
      if (ansRes.partial) partial = true;
    }
  }

  // Answer count vs acceptedAnswer/suggestedAnswer presence & eligibility semantics
  if (answerCount === 0) {
    if (totalDeclaredAnswerProps === 0) {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'unanswered-question-not-eligible',
            pageUrl: ctx.page.finalUrl,
            format: question.format,
            entityType: firstType(question),
            entityId: question.id,
            graphScope: question.graphScope,
            propertyPath: `${qPath}.answerCount`,
            observedValue: '0',
            expected: 'at least one answer for Q&A rich result eligibility',
            severity: 'info',
            recommendation:
              'Unanswered questions with answerCount=0 are valid markup but are not eligible for Q&A rich results until answered.',
            measurementState: {
              kind: 'notMeasured',
              reason:
                'Question has answerCount=0 and no answers; structurally valid for an unanswered question, not eligible for Q&A rich results.',
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
    } else {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'answer-count-below-marked-up-answers',
            pageUrl: ctx.page.finalUrl,
            format: question.format,
            entityType: firstType(question),
            entityId: question.id,
            graphScope: question.graphScope,
            propertyPath: `${qPath}.answerCount`,
            observedValue: '0',
            expected: `answerCount >= ${totalDeclaredAnswerProps}`,
            severity: 'low',
            recommendation: 'Update answerCount to reflect all answers including those marked up on the page.',
            measurementState: {
              kind: 'measured',
              evidence: {
                content: `answerCount=0; markedUpAnswers=${totalDeclaredAnswerProps}`,
                sourceUrl: ctx.page.finalUrl,
                retrievedAt: new Date(),
              },
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
    }
  } else if (answerCount !== null && answerCount > 0) {
    if (totalDeclaredAnswerProps === 0) {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'missing-answer',
            pageUrl: ctx.page.finalUrl,
            format: question.format,
            entityType: firstType(question),
            entityId: question.id,
            graphScope: question.graphScope,
            propertyPath: `${qPath}.acceptedAnswer|suggestedAnswer`,
            observedValue: null,
            expected: 'at least one acceptedAnswer or suggestedAnswer when answerCount > 0',
            severity: 'low',
            recommendation: 'Provide at least one acceptedAnswer or suggestedAnswer for an answered question.',
            measurementState: {
              kind: 'measured',
              evidence: {
                content: `answerCount=${answerCount}; no acceptedAnswer or suggestedAnswer observed`,
                sourceUrl: ctx.page.finalUrl,
                retrievedAt: new Date(),
              },
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
    } else if (totalDeclaredAnswerProps > answerCount) {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'answer-count-below-marked-up-answers',
            pageUrl: ctx.page.finalUrl,
            format: question.format,
            entityType: firstType(question),
            entityId: question.id,
            graphScope: question.graphScope,
            propertyPath: `${qPath}.answerCount`,
            observedValue: String(answerCount),
            expected: `answerCount >= ${totalDeclaredAnswerProps}`,
            severity: 'low',
            recommendation: 'Ensure answerCount is at least the number of answers marked up on the page.',
            measurementState: {
              kind: 'measured',
              evidence: {
                content: `answerCount=${answerCount}; markedUpAnswers=${totalDeclaredAnswerProps}`,
                sourceUrl: ctx.page.finalUrl,
                retrievedAt: new Date(),
              },
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
    } else if (answerCount > totalDeclaredAnswerProps || hasUnresolvedAnswer) {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'count-semantics-not-measured',
            pageUrl: ctx.page.finalUrl,
            format: question.format,
            entityType: firstType(question),
            entityId: question.id,
            graphScope: question.graphScope,
            propertyPath: `${qPath}.answerCount`,
            observedValue: String(answerCount),
            expected: 'total answer count matching site answers',
            severity: 'info',
            recommendation:
              'No action; answerCount exceeding marked-up answers is valid with pagination and cannot be verified statically.',
            measurementState: {
              kind: 'notMeasured',
              reason: 'Pagination or hidden replies may leave additional answers out of bounded markup.',
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
    }
  } else if (totalDeclaredAnswerProps === 0) {
    // Missing/invalid answerCount and no answers observed
    findings.push(
      makeGoogleFeatureFinding(
        {
          featureId: FEATURE_ID,
          ruleId: 'missing-answer',
          pageUrl: ctx.page.finalUrl,
          format: question.format,
          entityType: firstType(question),
          entityId: question.id,
          graphScope: question.graphScope,
          propertyPath: `${qPath}.acceptedAnswer|suggestedAnswer`,
          observedValue: null,
          expected: 'acceptedAnswer or suggestedAnswer (unless unanswered with answerCount=0)',
          severity: 'low',
          recommendation: 'Provide at least one acceptedAnswer or suggestedAnswer, or set answerCount=0 if unanswered.',
          measurementState: {
            kind: 'measured',
            evidence: { content: 'no acceptedAnswer or suggestedAnswer observed', sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
          },
        },
        ctx.page as unknown as CrawlPageResult
      )
    );
  }

  // acceptedAnswer external acceptance mechanism cannot be verified from static markup
  if (acceptedProps.length > 0) {
    findings.push(
      makeGoogleFeatureFinding(
        {
          featureId: FEATURE_ID,
          ruleId: 'accepted-answer-verification-not-measured',
          pageUrl: ctx.page.finalUrl,
          format: question.format,
          entityType: firstType(question),
          entityId: question.id,
          graphScope: question.graphScope,
          propertyPath: `${qPath}.acceptedAnswer`,
          observedValue: String(acceptedProps.length),
          expected: 'acceptedAnswer genuinely accepted by site mechanism',
          severity: 'info',
          recommendation:
            'No action; whether acceptedAnswer represents an answer genuinely accepted by the site cannot be confirmed from markup.',
          measurementState: {
            kind: 'notMeasured',
            reason: 'External answer-acceptance mechanism cannot be verified from static structured data.',
          },
        },
        ctx.page as unknown as CrawlPageResult
      )
    );
  }

  // Advisory omitted recommended properties on Question
  const present = new Set(question.propertyNames);
  for (const rec of QUESTION_RECOMMENDED) {
    if (!present.has(rec)) {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'recommended-property-missing',
            pageUrl: ctx.page.finalUrl,
            format: question.format,
            entityType: firstType(question),
            entityId: question.id,
            graphScope: question.graphScope,
            propertyPath: `${qPath}.${rec}`,
            observedValue: null,
            expected: `${rec} (recommended)`,
            severity: 'info',
            recommendation: `Consider adding the recommended "${rec}" property to the Question entity.`,
            measurementState: {
              kind: 'notMeasured',
              reason: `Recommended property "${rec}" is not observed; it is advisory, not required.`,
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
    }
  }

  // Optional Question fields: author, dates, digitalSourceType, upvoteCount, commentCount, image, video, comment
  const authorRes = validateAuthors(question, ctx, qPath);
  findings.push(...authorRes.findings);
  if (authorRes.partial) partial = true;

  findings.push(...validateDates(question, ctx, qPath));

  const dstRes = validateDigitalSourceType(question, ctx, qPath);
  findings.push(...dstRes.findings);
  if (dstRes.partial) partial = true;

  const upvoteRes = validateOptionalCount(question, 'upvoteCount', ctx, qPath);
  findings.push(...upvoteRes.findings);

  const commentCountRes = validateOptionalCount(question, 'commentCount', ctx, qPath);
  findings.push(...commentCountRes.findings);

  const imgRes = validateMediaProperty(question, 'image', 'ImageObject', ctx, qPath);
  findings.push(...imgRes.findings);
  if (imgRes.partial) partial = true;

  const vidRes = validateMediaProperty(question, 'video', 'VideoObject', ctx, qPath);
  findings.push(...vidRes.findings);
  if (vidRes.partial) partial = true;

  const commentRes = validateComments(question, ctx, qPath, visitedComments);
  findings.push(...commentRes.findings);
  if (commentRes.partial) partial = true;

  // Check Question.commentCount and answerCount + commentCount total-replies relationship
  if (commentCountRes.value !== null) {
    if (!commentRes.hasUnresolved && commentRes.resolvedCount > commentCountRes.value) {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'comment-count-below-marked-up-comments',
            pageUrl: ctx.page.finalUrl,
            format: question.format,
            entityType: firstType(question),
            entityId: question.id,
            graphScope: question.graphScope,
            propertyPath: `${qPath}.commentCount`,
            observedValue: String(commentCountRes.value),
            expected: `commentCount >= ${commentRes.resolvedCount} (marked-up comments)`,
            severity: 'info',
            recommendation: 'Ensure commentCount reflects at least the number of marked-up comments on the Question.',
            measurementState: {
              kind: 'measured',
              evidence: {
                content: `commentCount=${commentCountRes.value}; markedUpComments=${commentRes.resolvedCount}`,
                sourceUrl: ctx.page.finalUrl,
                retrievedAt: new Date(),
              },
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
    } else if (
      answerCount !== null &&
      !hasUnresolvedAnswer &&
      !commentRes.hasUnresolved &&
      resolvedAnswersCount + commentRes.resolvedCount > answerCount + commentCountRes.value
    ) {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'answer-plus-comment-count-inconsistent',
            pageUrl: ctx.page.finalUrl,
            format: question.format,
            entityType: firstType(question),
            entityId: question.id,
            graphScope: question.graphScope,
            propertyPath: `${qPath}.answerCount/commentCount`,
            observedValue: `answerCount=${answerCount}, commentCount=${commentCountRes.value}`,
            expected: `answerCount + commentCount >= ${resolvedAnswersCount + commentRes.resolvedCount}`,
            severity: 'info',
            recommendation: 'Ensure answerCount + commentCount reflects total replies (answers plus comments).',
            measurementState: {
              kind: 'measured',
              evidence: {
                content: `answerCount+commentCount=${answerCount + commentCountRes.value}; markedUpReplies=${resolvedAnswersCount + commentRes.resolvedCount}`,
                sourceUrl: ctx.page.finalUrl,
                retrievedAt: new Date(),
              },
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
    } else if (
      commentCountRes.value > commentRes.resolvedCount ||
      commentRes.hasUnresolved ||
      (answerCount !== null && answerCount + commentCountRes.value > resolvedAnswersCount + commentRes.resolvedCount)
    ) {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'count-semantics-not-measured',
            pageUrl: ctx.page.finalUrl,
            format: question.format,
            entityType: firstType(question),
            entityId: question.id,
            graphScope: question.graphScope,
            propertyPath: `${qPath}.commentCount`,
            observedValue: String(commentCountRes.value),
            expected: 'answerCount + commentCount matching total replies on the site',
            severity: 'info',
            recommendation:
              'No action; total reply counts (answerCount + commentCount) cannot be verified against paginated or hidden replies.',
            measurementState: {
              kind: 'notMeasured',
              reason: 'Pagination or hidden replies may leave additional replies out of bounded markup.',
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
    }
  }

  return { findings, partial };
}

export const qaValidator: FeatureValidator = {
  featureId: FEATURE_ID,
  applicableTypes: APPLICABLE_TYPES,
  matches: isQaPageEntity,

  validate(ctx: FeatureValidationContext): GoogleFeatureResult {
    const qaPages = ctx.observations.filter((o) => isQaPageEntity(o, ctx.registry));
    const findings: Finding[] = [];
    let partial = false;

    // Detect duplicate QAPage definitions across distinct structured-data formats on the same page
    // without merging unrelated graph scopes for entity resolution.
    const distinctFormats = [...new Set(qaPages.map((p) => p.format))];
    if (distinctFormats.length > 1) {
      const primary = qaPages[0]!;
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'cross-format-duplicate-qa-page',
            pageUrl: ctx.page.finalUrl,
            format: primary.format,
            entityType: firstType(primary),
            entityId: primary.id,
            graphScope: primary.graphScope,
            propertyPath: 'QAPage',
            observedValue: `${qaPages.length} (${distinctFormats.join(', ')})`,
            expected: 'only one QAPage definition per page across structured data formats',
            severity: 'low',
            recommendation:
              'Keep only one QAPage definition per page rather than duplicating QAPage across multiple structured-data formats.',
            measurementState: {
              kind: 'measured',
              evidence: {
                content: `${qaPages.length} QAPage entities observed across formats: ${distinctFormats.join(', ')}`,
                sourceUrl: ctx.page.finalUrl,
                retrievedAt: new Date(),
              },
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
    }

    // Group QAPage definitions by format + graphScope so unrelated graphs are never merged.
    const byScope = new Map<string, StructuredDataObservation[]>();
    for (const qaPage of qaPages) {
      const key = `${qaPage.format}:${qaPage.graphScope}`;
      const list = byScope.get(key) ?? [];
      list.push(qaPage);
      byScope.set(key, list);
    }

    for (const scopePages of byScope.values()) {
      for (let i = 0; i < scopePages.length; i++) {
        const qaPage = scopePages[i]!;
        const visitedAnswers = new Set<string>();
        const visitedComments = new Set<string>();

        if (i > 0) {
          findings.push(
            makeGoogleFeatureFinding(
              {
                featureId: FEATURE_ID,
                ruleId: 'duplicate-qa-page',
                pageUrl: ctx.page.finalUrl,
                format: qaPage.format,
                entityType: firstType(qaPage),
                entityId: qaPage.id,
                graphScope: qaPage.graphScope,
                propertyPath: 'QAPage',
                observedValue: String(scopePages.length),
                expected: 'exactly one QAPage definition per page scope',
                severity: 'low',
                recommendation: 'Define only one QAPage entity per page.',
                measurementState: {
                  kind: 'measured',
                  evidence: {
                    content: `${scopePages.length} QAPage entities observed in ${qaPage.format}:${qaPage.graphScope}`,
                    sourceUrl: ctx.page.finalUrl,
                    retrievedAt: new Date(),
                  },
                },
              },
              ctx.page as unknown as CrawlPageResult
            )
          );
        }

        const mainEntityProps = getPropertyValues(qaPage, 'mainEntity');
        if (mainEntityProps.length === 0) {
          findings.push(
            makeGoogleFeatureFinding(
              {
                featureId: FEATURE_ID,
                ruleId: 'missing-main-entity',
                pageUrl: ctx.page.finalUrl,
                format: qaPage.format,
                entityType: firstType(qaPage),
                entityId: qaPage.id,
                graphScope: qaPage.graphScope,
                propertyPath: 'mainEntity',
                observedValue: null,
                expected: 'mainEntity (Question)',
                severity: 'low',
                recommendation: 'Provide a mainEntity resolving to a single Question entity.',
                measurementState: {
                  kind: 'measured',
                  evidence: { content: 'QAPage.mainEntity not observed', sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
                },
              },
              ctx.page as unknown as CrawlPageResult
            )
          );
        } else {
          if (mainEntityProps.length > 1) {
            findings.push(
              makeGoogleFeatureFinding(
                {
                  featureId: FEATURE_ID,
                  ruleId: 'multiple-main-entity-questions',
                  pageUrl: ctx.page.finalUrl,
                  format: qaPage.format,
                  entityType: firstType(qaPage),
                  entityId: qaPage.id,
                  graphScope: qaPage.graphScope,
                  propertyPath: 'mainEntity',
                  observedValue: String(mainEntityProps.length),
                  expected: 'exactly one Question under QAPage.mainEntity',
                  severity: 'low',
                  recommendation: 'Use QAPage for a single primary question; do not mark up multiple questions under mainEntity.',
                  measurementState: {
                    kind: 'measured',
                    evidence: {
                      content: `${mainEntityProps.length} mainEntity values observed on QAPage`,
                      sourceUrl: ctx.page.finalUrl,
                      retrievedAt: new Date(),
                    },
                  },
                },
                ctx.page as unknown as CrawlPageResult
              )
            );
          }

          // Detect multiple distinct Question entities within the same format + graphScope
          if (mainEntityProps.length === 1 && i === 0) {
            const sameScopeQuestions: StructuredDataObservation[] = [];
            for (const candidate of ctx.byId.values()) {
              if (candidate.format !== qaPage.format || candidate.graphScope !== qaPage.graphScope) continue;
              if (getEntityTypeNames(candidate).some((t) => isTypeOrEstablishedSubtype(t, 'Question', ctx.registry))) {
                sameScopeQuestions.push(candidate);
              }
            }
            if (sameScopeQuestions.length > 1) {
              findings.push(
                makeGoogleFeatureFinding(
                  {
                    featureId: FEATURE_ID,
                    ruleId: 'multiple-questions-in-qa-scope',
                    pageUrl: ctx.page.finalUrl,
                    format: qaPage.format,
                    entityType: firstType(qaPage),
                    entityId: qaPage.id,
                    graphScope: qaPage.graphScope,
                    propertyPath: 'mainEntity',
                    observedValue: String(sameScopeQuestions.length),
                    expected: 'a single Question entity per QAPage scope',
                    severity: 'low',
                    recommendation: 'Ensure the QAPage describes a single Question rather than multiple questions.',
                    measurementState: {
                      kind: 'measured',
                      evidence: {
                        content: `${sameScopeQuestions.length} Question entities observed in ${qaPage.format}:${qaPage.graphScope}`,
                        sourceUrl: ctx.page.finalUrl,
                        retrievedAt: new Date(),
                      },
                    },
                  },
                  ctx.page as unknown as CrawlPageResult
                )
              );
            }
          }

          for (const prop of mainEntityProps) {
            if (prop.valueKind !== 'nested') {
              findings.push(
                makeGoogleFeatureFinding(
                  {
                    featureId: FEATURE_ID,
                    ruleId: 'main-entity-not-question',
                    pageUrl: ctx.page.finalUrl,
                    format: qaPage.format,
                    entityType: firstType(qaPage),
                    entityId: qaPage.id,
                    graphScope: qaPage.graphScope,
                    propertyPath: 'mainEntity',
                    observedValue: prop.boundedValue,
                    expected: 'Question entity',
                    severity: 'low',
                    recommendation: 'Represent QAPage.mainEntity as a nested Question entity.',
                    measurementState: {
                      kind: 'measured',
                      evidence: {
                        content: `mainEntity=${prop.boundedValue ?? 'none'}`,
                        sourceUrl: ctx.page.finalUrl,
                        retrievedAt: new Date(),
                      },
                    },
                  },
                  ctx.page as unknown as CrawlPageResult
                )
              );
              continue;
            }

            const question = resolveInScope(qaPage, prop.nestedEntityId, ctx);
            if (!question) {
              partial = true;
              findings.push(
                makeGoogleFeatureFinding(
                  {
                    featureId: FEATURE_ID,
                    ruleId: 'main-entity-nested-unresolvable',
                    pageUrl: ctx.page.finalUrl,
                    format: qaPage.format,
                    entityType: firstType(qaPage),
                    entityId: qaPage.id,
                    graphScope: qaPage.graphScope,
                    propertyPath: 'mainEntity',
                    observedValue: null,
                    expected: 'resolvable Question entity',
                    severity: 'info',
                    recommendation:
                      'The mainEntity nested-entity relationship could not be resolved from the bounded extraction.',
                    measurementState: {
                      kind: 'notMeasured',
                      reason: 'mainEntity nested-entity relationship is not resolvable from the current extraction.',
                    },
                  },
                  ctx.page as unknown as CrawlPageResult
                )
              );
              continue;
            }

            const qTypes = getEntityTypeNames(question);
            if (!qTypes.some((t) => isTypeOrEstablishedSubtype(t, 'Question', ctx.registry))) {
              findings.push(
                makeGoogleFeatureFinding(
                  {
                    featureId: FEATURE_ID,
                    ruleId: 'main-entity-unexpected-type',
                    pageUrl: ctx.page.finalUrl,
                    format: question.format,
                    entityType: firstType(question),
                    entityId: question.id,
                    graphScope: question.graphScope,
                    propertyPath: 'mainEntity',
                    observedValue: qTypes.join(', ') || 'none',
                    expected: 'Question',
                    severity: 'low',
                    recommendation: 'Use a Question entity for QAPage.mainEntity.',
                    measurementState: {
                      kind: 'measured',
                      evidence: {
                        content: `mainEntity types=${qTypes.join(', ') || 'none'}`,
                        sourceUrl: ctx.page.finalUrl,
                        retrievedAt: new Date(),
                      },
                    },
                  },
                  ctx.page as unknown as CrawlPageResult
                )
              );
              continue;
            }

            const qRes = validateQuestion(question, ctx, visitedAnswers, visitedComments);
            findings.push(...qRes.findings);
            if (qRes.partial) partial = true;
          }
        }

        // Unverifiable page-intent & visible-content eligibility boundary
        findings.push(
          makeGoogleFeatureFinding(
            {
              featureId: FEATURE_ID,
              ruleId: 'page-eligibility-not-measured',
              pageUrl: ctx.page.finalUrl,
              format: qaPage.format,
              entityType: firstType(qaPage),
              entityId: qaPage.id,
              graphScope: qaPage.graphScope,
              propertyPath: 'QAPage',
              observedValue: null,
              expected: 'single-question page focus, user answer submission, and visible content match',
              severity: 'info',
              recommendation:
                'No action; whether the visible page focuses on one question and allows user answers cannot be confirmed from markup.',
              measurementState: {
                kind: 'notMeasured',
                reason:
                  'Page intent, visible content parity, and user answer-submission capability cannot be verified from static structured data.',
              },
            },
            ctx.page as unknown as CrawlPageResult
          )
        );
      }
    }

    return {
      featureId: FEATURE_ID,
      status: computeStatus(findings, partial),
      label: 'Google documented technical checks passed',
      findings,
    };
  },
};
