/**
 * Backward-compatible access to per-signal content extraction completeness.
 *
 * Older or externally constructed ContentSignals objects have no scoped flags;
 * in that case the existing aggregate `extractionComplete` is the only
 * available evidence and is used unchanged (never silently upgraded to true).
 */

import type { ContentExtractionCompleteness, ContentSignals } from '@open-seo-agent-kit/crawler';

export type ContentSignalName = keyof ContentExtractionCompleteness;

export function isContentSignalComplete(c: ContentSignals, signal: ContentSignalName): boolean {
  const scoped = c.extractionCompleteness?.[signal];
  if (typeof scoped === 'boolean') return scoped;
  return c.extractionComplete;
}

/** List of named signals whose scoped evidence is incomplete. */
export function incompleteContentSignals(
  c: ContentSignals,
  signals: readonly ContentSignalName[]
): string[] {
  return signals.filter((signal) => !isContentSignalComplete(c, signal));
}
