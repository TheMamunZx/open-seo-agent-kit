/**
 * Ordered technical rules (deterministic execution order).
 */

import type { TechnicalRule } from '../rule-context.js';
import { availabilityRule } from './availability.js';
import { indexabilityRule } from './indexability.js';
import { canonicalRule } from './canonical.js';
import { metadataRule } from './metadata.js';
import { headingsRule } from './headings.js';
import { redirectsRule } from './redirects.js';
import { httpsRule } from './https.js';
import { securityHeadersRule } from './security-headers.js';
import { tlsRule } from './tls.js';
import { mobileSignalsRule } from './mobile.js';

export const TECHNICAL_RULES: readonly TechnicalRule[] = [
  availabilityRule,
  indexabilityRule,
  canonicalRule,
  metadataRule,
  headingsRule,
  redirectsRule,
  httpsRule,
  securityHeadersRule,
  tlsRule,
  mobileSignalsRule,
];
