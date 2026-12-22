/**
 * Shared helpers for technical audit rules: evidence and finding construction,
 * directive parsing, and measurement-state helpers.
 */

import type {
  CrawlPageResult,
} from '@open-seo-agent-kit/crawler';
import type {
  Finding,
  FindingEvidence,
  FindingImpact,
  FindingSeverity,
  MeasurementState,
} from '@open-seo-agent-kit/core';

export const MODULE_ID = 'technical-seo';

/** Evidence derived from an observed page fact. */
export function evidenceFor(
  page: CrawlPageResult,
  content: string,
  selector?: string
): FindingEvidence {
  return {
    ...(selector !== undefined ? { selector } : {}),
    content,
    sourceUrl: page.finalUrl,
    retrievedAt: page.documentSignals?.retrievedAt ?? new Date(),
  };
}

/** Input for building a finding. */
export interface FindingInput {
  /** Module identifier (defaults to technical-seo). */
  readonly module?: string;
  readonly rule: string;
  readonly title: string;
  readonly description: string;
  readonly severity: FindingSeverity;
  readonly impact: FindingImpact;
  readonly page: CrawlPageResult;
  readonly url?: string;
  readonly selector?: string;
  /** Observed evidence content. When set (and no measurementState), state is measured. */
  readonly evidenceContent?: string;
  readonly measurementState?: MeasurementState;
  readonly recommendation: string;
  /** Optional discriminator to guarantee unique deterministic IDs. */
  readonly suffix?: string;
}

/** Build a Finding with a deterministic id and valid measurement state. */
export function makeFinding(input: FindingInput): Finding {
  const url = input.url ?? input.page.finalUrl;
  const id = [input.rule, url, input.suffix].filter((p) => p !== undefined && p !== '').join(':');

  let measurementState: MeasurementState;
  if (input.measurementState) {
    measurementState = input.measurementState;
  } else if (input.evidenceContent !== undefined) {
    measurementState = {
      kind: 'measured',
      evidence: evidenceFor(input.page, input.evidenceContent, input.selector),
    };
  } else {
    measurementState = {
      kind: 'notMeasured',
      reason: 'No observable evidence was available for this check.',
    };
  }

  const evidence =
    measurementState.kind === 'measured' ? measurementState.evidence : null;

  return {
    id,
    module: input.module ?? MODULE_ID,
    rule: input.rule,
    title: input.title,
    description: input.description,
    severity: input.severity,
    impact: input.impact,
    url,
    ...(input.selector !== undefined ? { selector: input.selector } : {}),
    evidence,
    recommendation: input.recommendation,
    measurementState,
  };
}

/** Parse a robots directive string ("noindex, nofollow") into lowercase tokens. */
export function parseDirectives(values: readonly string[]): Set<string> {
  const tokens = new Set<string>();
  for (const value of values) {
    for (const raw of value.split(/[,]/)) {
      for (const token of raw.trim().toLowerCase().split(/\s+/)) {
        if (token !== '') tokens.add(token);
      }
    }
  }
  return tokens;
}

/** Known X-Robots-Tag directives that take a value (not bot names). */
export const VALUED_DIRECTIVES = new Set([
  'unavailable_after',
  'max-snippet',
  'max-image-preview',
  'max-video-preview',
]);

/** One X-Robots-Tag rule group (a user-agent scope and its directives). */
export interface XRobotsSource {
  /** Applicable user-agent token: 'all' or a bot name (e.g. 'googlebot'). */
  readonly userAgent: string;
  /** Lowercase directives, e.g. ['noindex', 'nofollow']. */
  readonly tokens: string[];
}

/** Parsed X-Robots-Tag header. */
export interface XRobotsTag {
  readonly general: Set<string>;
  readonly byBot: Map<string, Set<string>>;
}

/**
 * Parse X-Robots-Tag header value(s) into source-preserving rule groups.
 * Handles multiple headers (already joined), comma-separated directives,
 * user-agent prefixes, and whitespace/case variations.
 */
export function parseXRobotsTagSources(value: string | undefined): XRobotsSource[] {
  if (!value) return [];
  const sources: XRobotsSource[] = [];

  for (const rawSegment of value.split(',')) {
    const segment = rawSegment.trim().toLowerCase().replace(/\s+/g, ' ');
    if (segment === '') continue;

    const match = segment.match(/^([a-z0-9_-]+)\s*:\s*(.+)$/);
    if (match && !VALUED_DIRECTIVES.has(match[1]!)) {
      const tokens = match[2]!.split(/\s+/).filter((t) => t !== '');
      sources.push({ userAgent: match[1]!, tokens });
    } else {
      const tokens = segment.split(/\s+/).filter((t) => t !== '');
      sources.push({ userAgent: 'all', tokens });
    }
  }

  return sources;
}

/** Parse X-Robots-Tag header(s) into general and bot-specific directive sets. */
export function parseXRobotsTag(value: string | undefined): XRobotsTag {
  const general = new Set<string>();
  const byBot = new Map<string, Set<string>>();
  for (const source of parseXRobotsTagSources(value)) {
    if (source.userAgent === 'all') {
      for (const token of source.tokens) general.add(token);
    } else {
      const set = byBot.get(source.userAgent) ?? new Set<string>();
      for (const token of source.tokens) set.add(token);
      byBot.set(source.userAgent, set);
    }
  }
  return { general, byBot };
}

/** True if a directive set requests no indexing. */
export function isNoindex(tokens: Set<string>): boolean {
  return tokens.has('noindex') || tokens.has('none');
}

/** True if a directive set requests no link following. */
export function isNofollow(tokens: Set<string>): boolean {
  return tokens.has('nofollow') || tokens.has('none');
}
