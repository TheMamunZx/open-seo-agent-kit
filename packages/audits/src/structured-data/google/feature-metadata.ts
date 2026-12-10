/**
 * Google Feature Registry metadata (Phase 5B.2.1).
 *
 * Offline snapshot derived from the Google Search Central Search Gallery.
 * Google documentation is authoritative; this registry is used only for
 * technical validation and is never fetched at runtime.
 */

import type { GoogleFeatureMetadata } from './feature-types.js';

export const GOOGLE_FEATURE_METADATA: GoogleFeatureMetadata = {
  version: '2026-12-07',
  verificationDate: '2026-12-07',
  source: 'https://developers.google.com/search/docs/appearance/structured-data/search-gallery',
  totalFeatures: 25,
  implementedValidators: 8,
  notImplementedFeatures: [
    'carousel',
    'course-list',
    'dataset',
    'discussion-forum',
    'education-qa',
    'employer-aggregate-rating',
    'image-metadata',
    'local-business',
    'math-solver',
    'movie',
    'organization',
    'profile-page',
    'qa',
    'software-app',
    'speakable',
    'subscription-paywalled',
    'vacation-rental',
  ],
  attribution:
    'Google Search Central structured data documentation (developers.google.com/search). ' +
    'Google feature names, documentation URLs and requirements are the property of Google LLC. ' +
    'This registry is an independent snapshot and is not endorsed or operated by Google.',
};
