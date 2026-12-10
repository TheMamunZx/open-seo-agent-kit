/**
 * Performance intelligence exports.
 */

export {
  rateLcp,
  rateInp,
  rateCls,
  assessCwv,
  type VitalRating,
  type CwvAssessment,
  type CwvInputs,
  type CwvAssessmentResult,
} from './thresholds.js';

export {
  compareFieldLab,
  type FormFactor,
  type DataScope,
  type FieldMeasurement,
  type LabMeasurement,
  type ComparisonOutcome,
} from './comparison.js';

export {
  ALLOWED_PROVIDER_ORIGINS,
  ProviderError,
  redactSecrets,
  assertProviderUrl,
  safeParseJson,
  createFetchTransport,
  type ProviderRequest,
  type ProviderResponse,
  type ProviderTransport,
} from './performance-provider.js';

export {
  CRUX_ENDPOINT,
  parseCruxResponse,
  queryCrux,
  type CruxMetric,
  type CruxRecord,
  type CruxConfig,
  type CruxTargets,
} from './providers/crux-provider.js';

export {
  PSI_ENDPOINT,
  parsePsiResponse,
  queryPsi,
  type LabMetrics,
  type PsiResult,
  type PsiConfig,
} from './providers/pagespeed-provider.js';

export {
  fieldVitalsFindings,
  labVitalsFindings,
  performanceComparisonFindings,
  createPerformanceSiteRules,
  type PerformanceConfig,
} from './rules/performance-rules.js';
