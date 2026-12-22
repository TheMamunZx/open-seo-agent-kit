/**
 * Google Feature Registry public API (Phase 5B.2.1).
 *
 * Offline, versioned catalog of Google Search structured data features plus
 * the shared validation engine and the Article and Breadcrumb validators.
 * No runtime network access; validators run over the existing crawl result.
 */

import type { CrawlPageResult, StructuredDataObservation, StructuredDataResult } from '@open-seo-agent-kit/crawler';
import type { Finding } from '@open-seo-agent-kit/core';
import { GoogleFeatureValidator, type FeatureValidator } from './validators/shared.js';
import { articleValidator } from './validators/article.js';
import { breadcrumbValidator } from './validators/breadcrumb.js';
import { productSnippetValidator } from './validators/product-snippet.js';
import { merchantListingValidator } from './validators/merchant-listing.js';
import { productVariantsValidator } from './validators/product-variants.js';
import { recipeValidator } from './validators/recipe.js';
import { eventValidator } from './validators/event.js';
import { jobPostingValidator } from './validators/job-posting.js';
import { videoObjectValidator } from './validators/video-object.js';
import { reviewSnippetValidator } from './validators/review-snippet.js';
import { localBusinessValidator } from './validators/local-business.js';
import { qaValidator } from './validators/qa.js';
import { discussionForumValidator } from './validators/discussion-forum.js';
import { employerAggregateRatingValidator } from './validators/employer-aggregate-rating.js';
import { profilePageValidator } from './validators/profile-page.js';
import { softwareAppValidator } from './validators/software-app.js';
import type { RuleContext, SiteRule } from '../../technical/rule-context.js';
import type {
  FeatureValidationContext,
  GoogleFeature,
  GoogleFeatureMetadata,
  GoogleFeatureFindingInput,
  GoogleFeatureResult,
  GoogleValidationStatus,
  ValidatorStatus,
  GoogleSearchSurface,
  FeatureCategory,
} from './feature-types.js';
import {
  GOOGLE_FEATURE_REGISTRY,
  GOOGLE_FEATURE_METADATA,
  GOOGLE_FEATURE_MODULE_ID,
  getFeature,
  getImplementedFeatures,
  getStandardRichResults,
} from './feature-registry.js';
import { DEFAULT_REGISTRY } from '../vocabulary/registry.js';
import { makeFinding } from '../../technical/finding.js';

export type {
  GoogleFeature,
  GoogleFeatureMetadata,
  GoogleFeatureFindingInput,
  GoogleFeatureResult,
  GoogleValidationStatus,
  ValidatorStatus,
  GoogleSearchSurface,
  FeatureCategory,
  FeatureValidationContext,
  FeatureValidator,
};

export {
  GOOGLE_FEATURE_REGISTRY,
  GOOGLE_FEATURE_METADATA,
  GOOGLE_FEATURE_MODULE_ID,
  getFeature,
  getImplementedFeatures,
  getStandardRichResults,
  articleValidator,
  breadcrumbValidator,
  productSnippetValidator,
  merchantListingValidator,
  productVariantsValidator,
  recipeValidator,
  eventValidator,
  jobPostingValidator,
  videoObjectValidator,
  reviewSnippetValidator,
  localBusinessValidator,
  qaValidator,
  discussionForumValidator,
  employerAggregateRatingValidator,
  profilePageValidator,
  softwareAppValidator,
  GoogleFeatureValidator,
};

/**
 * Build the shared validation engine with all implemented validators.
 */
export function buildGoogleFeatureEngine(signal: AbortSignal): GoogleFeatureValidator {
  const engine = new GoogleFeatureValidator();
  engine.register(articleValidator);
  engine.register(breadcrumbValidator);
  engine.register(productSnippetValidator);
  engine.register(merchantListingValidator);
  engine.register(productVariantsValidator);
  engine.register(recipeValidator);
  engine.register(eventValidator);
  engine.register(jobPostingValidator);
  engine.register(videoObjectValidator);
  engine.register(reviewSnippetValidator);
  engine.register(localBusinessValidator);
  engine.register(qaValidator);
  engine.register(discussionForumValidator);
  engine.register(employerAggregateRatingValidator);
  engine.register(profilePageValidator);
  engine.register(softwareAppValidator);
  return engine;
}

/**
 * Site rule integrating Google feature validation into the structured data
 * audit. Runs once over the crawl, per page, reusing existing observations.
 */
export const googleFeatureRule: SiteRule = (ctx: RuleContext): Finding[] => {
  const findings: Finding[] = [];
  const signal = ctx.signal ?? new AbortController().signal;
  const engine = buildGoogleFeatureEngine(signal);

  const sdPages = ctx.crawl.pages.filter(
    (p) => p.crawlStatus === 'fetched' && p.structuredData !== undefined
  );

  for (const page of sdPages) {
    const sd = page.structuredData!;
    const observations = sd.observations;
    const byId = new Map(observations.map((o) => [o.id, o]));

    const gctx: FeatureValidationContext = {
      page: {
        finalUrl: page.finalUrl,
        documentSignals: page.documentSignals,
      },
      observations,
      byId,
      registry: DEFAULT_REGISTRY,
      signal,
    };

    let pagePartial = false;

    for (const result of engine.validatePage(gctx)) {
      if (result.status === 'partial') pagePartial = true;
      findings.push(...result.findings);
    }

    findings.push(...googlePolicyFindings(page, sd));

    if (sd.limitsReached && !pagePartial) {
      pagePartial = true;
    }
  }

  return findings;
};

/** Directly observable general policy checks supported by CrawlResult. */
function googlePolicyFindings(
  page: CrawlPageResult,
  sd: StructuredDataResult
): Finding[] {
  const findings: Finding[] = [];

  // Emit only when at least one structured data observation was extracted.
  if (sd.observations.length > 0) {
    findings.push(
      makeFinding({
        module: GOOGLE_FEATURE_MODULE_ID,
        rule: 'google-policy-structured-data-present',
        title: 'Structured data present on page',
        description: 'Structured data was observed on the audited page.',
        severity: 'info',
        impact: 'low',
        page,
        url: page.finalUrl,
        evidenceContent: `observations=${sd.observations.length}`,
        recommendation: 'No action; informational.',
        measurementState: {
          kind: 'measured',
          evidence: {
            content: `observations=${sd.observations.length}`,
            sourceUrl: page.finalUrl,
            retrievedAt: new Date(),
          },
        },
        suffix: `${page.finalUrl}:structured-data-present`,
      })
    );
  }

  // Page HTTP accessible.
  if (page.httpStatus !== null && page.httpStatus >= 200 && page.httpStatus < 300) {
    findings.push(
      makeFinding({
        module: GOOGLE_FEATURE_MODULE_ID,
        rule: 'google-policy-http-accessible',
        title: 'Page HTTP accessible',
        description: `The page returned HTTP ${page.httpStatus}.`,
        severity: 'info',
        impact: 'low',
        page,
        url: page.finalUrl,
        evidenceContent: `httpStatus=${page.httpStatus}`,
        recommendation: 'No action; informational.',
        measurementState: {
          kind: 'measured',
          evidence: {
            content: `httpStatus=${page.httpStatus}`,
            sourceUrl: page.finalUrl,
            retrievedAt: new Date(),
          },
        },
        suffix: `${page.finalUrl}:http-accessible`,
      })
    );
  } else if (page.httpStatus !== null) {
    findings.push(
      makeFinding({
        module: GOOGLE_FEATURE_MODULE_ID,
        rule: 'google-policy-http-accessible',
        title: 'Page not HTTP accessible',
        description: `The page returned HTTP ${page.httpStatus}; rich results require an accessible page.`,
        severity: 'medium',
        impact: 'medium',
        page,
        url: page.finalUrl,
        evidenceContent: `httpStatus=${page.httpStatus}`,
        recommendation: 'Ensure the page returns HTTP 200 and is accessible to Googlebot.',
        measurementState: {
          kind: 'measured',
          evidence: {
            content: `httpStatus=${page.httpStatus}`,
            sourceUrl: page.finalUrl,
            retrievedAt: new Date(),
          },
        },
        suffix: `${page.finalUrl}:http-not-accessible`,
      })
    );
  }

  // Page-level noindex conflict.
  const metaRobots = page.documentSignals?.metaRobots ?? [];
  const noindex = metaRobots.some((d) => d.toLowerCase().includes('noindex'));
  if (noindex) {
    findings.push(
      makeFinding({
        module: GOOGLE_FEATURE_MODULE_ID,
        rule: 'google-policy-noindex-conflict',
        title: 'Page-level noindex conflicts with rich results',
        description:
          'A noindex directive was observed on the page; pages with noindex are not eligible for rich results.',
        severity: 'medium',
        impact: 'medium',
        page,
        url: page.finalUrl,
        evidenceContent: `metaRobots=${metaRobots.join(', ')}`,
        recommendation: 'Remove the noindex directive if the page is intended for rich results.',
        measurementState: {
          kind: 'measured',
          evidence: {
            content: `metaRobots=${metaRobots.join(', ')}`,
            sourceUrl: page.finalUrl,
            retrievedAt: new Date(),
          },
        },
        suffix: `${page.finalUrl}:noindex`,
      })
    );
  }

  return findings;
}
