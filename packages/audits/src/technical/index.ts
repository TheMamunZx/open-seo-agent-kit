/**
 * Technical SEO audit exports.
 */

export {
  TechnicalSeoAuditModule,
  type TechnicalSeoAuditOptions,
  type CrawlProvider,
} from './technical-audit.js';

export type { RuleContext, TechnicalRule, SiteRule } from './rule-context.js';

export {
  SITE_RULES,
  sitemapConsistencyRule,
  internalLinkHealthRule,
  urlVariantRule,
} from './site-rules/index.js';

export {
  MODULE_ID,
  makeFinding,
  evidenceFor,
  parseDirectives,
  parseXRobotsTag,
  parseXRobotsTagSources,
  isNoindex,
  isNofollow,
  type FindingInput,
  type XRobotsTag,
  type XRobotsSource,
} from './finding.js';

export { TECHNICAL_RULES } from './rules/index.js';
export { availabilityRule } from './rules/availability.js';
export { indexabilityRule } from './rules/indexability.js';
export { canonicalRule } from './rules/canonical.js';
export { metadataRule } from './rules/metadata.js';
export { headingsRule } from './rules/headings.js';
export { redirectsRule } from './rules/redirects.js';
export { httpsRule } from './rules/https.js';
export { securityHeadersRule } from './rules/security-headers.js';
export { tlsRule } from './rules/tls.js';
export { mobileSignalsRule } from './rules/mobile.js';
