/**
 * AEO audit rules (Step 7B).
 *
 * Each rule is a SiteRule reusing the shared CrawlResult inside
 * TechnicalSeoAuditModule. No second crawl, no extra network requests, and
 * individual findings use module: 'aeo'.
 */

import type { SiteRule } from '../technical/rule-context.js';
import { questionAnswerStructureRule } from './rules/question-answer-structure.js';
import { qaContentAlignmentRule } from './rules/qa-content-alignment.js';
import { directAnswerStructureRule } from './rules/direct-answer-structure.js';

export const AEO_MODULE_ID = 'aeo';

export { questionAnswerStructureRule } from './rules/question-answer-structure.js';
export { qaContentAlignmentRule } from './rules/qa-content-alignment.js';
export { directAnswerStructureRule } from './rules/direct-answer-structure.js';

/** All AEO rules in deterministic order. */
export const AEO_SITE_RULES: readonly SiteRule[] = [
  questionAnswerStructureRule,
  qaContentAlignmentRule,
  directAnswerStructureRule,
];
