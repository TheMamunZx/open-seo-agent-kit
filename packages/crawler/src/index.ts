/**
 * Open SEO Crawler — Public API
 *
 * Secure HTTP transport foundation: URL validation, IP classification,
 * DNS-pinned lookup, and a bounded Safe HTTP client.
 */

export {
  CrawlerError,
  UrlValidationError,
  ForbiddenAddressError,
  DnsResolutionError,
  ResourceLimitError,
  ResponseEncodingError,
  RedirectError,
  RequestTimeoutError,
  RequestCancelledError,
} from './errors.js';

export {
  parseIPv4,
  parseIPv6,
  formatIPv6,
  classifyAddress,
  isAllowedAddress,
  isForbiddenAddress,
  type AddressClassification,
} from './ip.js';

export {
  validateUrl,
  normalizeUrl,
  unbracketHost,
  redact,
  type UrlPolicyOptions,
  type ValidatedUrl,
  type NormalizedUrl,
} from './url.js';

export {
  resolveAndValidate,
  createPinnedLookup,
  type AuthorizedTarget,
  type ResolveOptions,
  type ResolvedAddress,
} from './dns.js';

export {
  readBoundedBody,
  resolveLimits,
  type BodyLimitOptions,
  type EffectiveLimits,
} from './limits.js';

export {
  SafeHttpClient,
  type SafeHttpClientOptions,
  type GetOptions,
  type HttpResponse,
} from './http.js';

export {
  parseRobots,
  policyFor,
  fetchRobots,
  fetchRobotsResult,
  evaluateRobotsToken,
  RobotsPolicy,
  OPEN_SEO_USER_AGENT,
  ROBOTS_MAX_BYTES,
  ROBOTS_CACHE_TTL_MS,
  MAX_ROBOTS_PATTERN_EVIDENCE,
  type ParsedRobots,
  type RobotsRule,
  type RobotsFetchResult,
} from './robots.js';

export {
  parseSitemapXml,
  fetchSitemaps,
  SitemapParseError,
  SITEMAP_DEFAULTS,
  SITEMAP_HARD_LIMITS,
  type ParsedSitemap,
  type SitemapLimits,
  type SitemapFetchResult,
  type FetchSitemapsOptions,
} from './sitemap.js';

export {
  extractLinks,
  type HtmlLinks,
  type DiscoveredLink,
  type AlternateLink,
} from './html.js';

export {
  extractDocumentSignals,
  type DocumentSignals,
  type CanonicalRef,
  type ViewportDeclaration,
} from './document-signals.js';

export {
  extractStructuredData,
  SD_DEFAULTS,
  SD_HARD_LIMITS,
  type StructuredDataResult,
  type StructuredDataObservation,
  type StructuredDataProperty,
  type StructuredDataFormat,
  type StructuredDataLimits,
  type ExtractionStatus,
} from './structured-data.js';

export {
  extractEditorialSignals,
  type EditorialSignals,
  type AuthorObservation,
  type AuthorMethod,
  type PublisherObservation,
  type DateObservation,
} from './editorial-signals.js';

export {
  extractContentSignals,
  type ContentSignals,
  type HeadingObservation,
  type ImageObservation,
  type ParagraphObservation,
  type ContentSectionSummary,
  type ContentExtractionCompleteness,
  type DisclosureObservation,
  type DefinitionGroupObservation,
  type RegionSelectionMethod,
} from './content-signals.js';

export {
  SECURITY_HEADER_NAMES,
  extractSecurityHeaders,
  type SecurityHeaders,
  type SecurityHeaderName,
} from './security-headers.js';

export { extractTlsInfo, type TlsInfo } from './tls-info.js';

export { OriginScheduler, type SchedulerOptions } from './scheduler.js';

export { WebsiteCrawler } from './crawler.js';

export {
  CRAWL_DEFAULTS,
  CRAWL_HARD_LIMITS,
  MAX_LINKS_PER_PAGE,
  type PageLink,
  type SitemapDuplicate,
  type CrawlOptions,
  type CrawlResult,
  type CrawlPageResult,
  type CrawlPageStatus,
  type CrawlCompletion,
  type CrawlStats,
  type DiscoverySource,
  type RobotsInfo,
  type RobotsTokenOutcome,
  type RobotsRuleMatch,
  type RobotsTokenPolicy,
  type SitemapInfo,
} from './crawl-types.js';
