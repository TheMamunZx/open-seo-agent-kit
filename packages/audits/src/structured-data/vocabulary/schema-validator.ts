/**
 * Schema.org vocabulary validation (Phase 5B.1).
 *
 * Compares OBSERVED structured data against a PINNED, OFFLINE vocabulary
 * registry. This is not Google Rich Results validation: it does not apply
 * required/recommended property matrices and never fetches contexts or remote
 * vocabularies.
 *
 * Schema.org vocabulary data is licensed CC BY-SA 3.0 (see NOTICE-vocabulary.md).
 */

import type { Finding } from '@open-seo-agent-kit/core';
import type {
  CrawlPageResult,
  StructuredDataObservation,
  StructuredDataProperty,
} from '@open-seo-agent-kit/crawler';
import { makeFinding } from '../../technical/finding.js';
import { contextIsSchemaOrg, resolveTerm } from './vocabulary-types.js';
import { DEFAULT_REGISTRY, type VocabularyRegistry } from './registry.js';

const MODULE = 'structured-data-vocabulary';

/** Validation outcome for one page. */
export type SchemaValidationStatus = 'valid' | 'issues' | 'partial' | 'notMeasured';

/** Unified Schema.org validation result. */
export interface SchemaValidationResult {
  readonly sourcePageUrl: string;
  readonly vocabularyVersion: string;
  readonly validationStatus: SchemaValidationStatus;
  readonly entitiesChecked: number;
  readonly termsChecked: number;
  readonly findings: readonly Finding[];
  readonly incompleteReasons: readonly string[];
  readonly validatedAt: Date;
}

/** Options for {@link validateSchemaVocabulary}. */
export interface SchemaValidationOptions {
  readonly registry?: VocabularyRegistry;
  readonly now?: Date;
}

/** Range names that accept broadly reusable / textual values. */
const BROAD_RANGES = new Set(['Thing', 'URL', 'Role', 'Text', 'DataType']);

/** Schema.org literal data types (not entity classes). */
const LITERAL_TYPES = new Set([
  'Text',
  'URL',
  'Date',
  'DateTime',
  'Time',
  'Number',
  'Integer',
  'Float',
  'Boolean',
  'DataType',
]);

/** Literal value kinds mapped to their acceptable Schema.org range names. */
const LITERAL_RANGES: Record<string, readonly string[]> = {
  url: ['URL', 'Text'],
  number: ['Number', 'Integer', 'Float', 'Text'],
  boolean: ['Boolean', 'Text'],
};

interface TypeToken {
  readonly raw: string;
  readonly name: string | null;
  readonly status: 'active' | 'retired' | 'unknown' | 'custom' | 'unresolved';
}

function classifyType(raw: string, contextSchema: boolean, registry: VocabularyRegistry): TypeToken {
  const res = resolveTerm(raw, contextSchema);
  if (res.status === 'custom') return { raw, name: null, status: 'custom' };
  if (res.status === 'unresolved') return { raw, name: res.term, status: 'unresolved' };
  if (res.term === null) return { raw, name: null, status: 'unknown' };
  const lookup = registry.lookupType(res.term);
  return { raw, name: res.term, status: lookup.status === 'active' ? 'active' : lookup.status };
}

function classifyProperty(raw: string, contextSchema: boolean, registry: VocabularyRegistry): TypeToken {
  const res = resolveTerm(raw, contextSchema);
  if (res.status === 'custom') return { raw, name: null, status: 'custom' };
  if (res.status === 'unresolved') return { raw, name: res.term, status: 'unresolved' };
  if (res.term === null) return { raw, name: null, status: 'unknown' };
  const lookup = registry.lookupProperty(res.term);
  return { raw, name: res.term, status: lookup.status === 'active' ? 'active' : lookup.status };
}

/** Validate the structured data on one crawled page. */
export function validateSchemaVocabulary(
  page: CrawlPageResult,
  options: SchemaValidationOptions = {}
): SchemaValidationResult {
  const registry = options.registry ?? DEFAULT_REGISTRY;
  const validatedAt = options.now ?? new Date();
  const observations = page.structuredData?.observations ?? [];
  const findings: Finding[] = [];
  const incompleteReasons: string[] = [];
  const seen = new Set<string>();

  const add = (finding: Finding): void => {
    if (seen.has(finding.id)) return;
    seen.add(finding.id);
    findings.push(finding);
  };

  const byId = new Map<string, StructuredDataObservation>();
  for (const o of observations) byId.set(o.id, o);

  let entitiesChecked = 0;
  let termsChecked = 0;

  for (const obs of observations) {
    const contextSchema = contextIsSchemaOrg(obs.context);
    if (obs.extractionStatus === 'partial') {
      incompleteReasons.push(`partial structured-data extraction in ${obs.id}`);
    }

    const types: TypeToken[] = obs.types.map((t) => classifyType(t, contextSchema, registry));
    const activeTypes = types.filter((t) => t.status === 'active').map((t) => t.name!);
    termsChecked += types.length;
    if (types.length > 0) entitiesChecked += 1;

    for (const t of types) {
      if (t.status === 'custom' || t.name === null) continue;
      const suffix = `${obs.id}:type:${t.name}`;
      if (t.status === 'unknown') {
        add(
          makeFinding({
            module: MODULE,
            rule: 'unknown-schema-type',
            title: 'Unknown Schema.org type',
            description: `Type "${t.name}" was not found in the pinned Schema.org ${registry.version} vocabulary. It may be a newer term, a typo, or a valid extension; this is not proof that it does not exist.`,
            severity: 'low',
            impact: 'low',
            page,
            url: obs.sourcePageUrl,
            evidenceContent: `format=${obs.format}; entity=${obs.id}; observed type=${t.raw}; pinned vocabulary=${registry.version}`,
            recommendation: `Verify the term against Schema.org ${registry.version} or confirm it is a custom extension.`,
            suffix,
          })
        );
      } else if (t.status === 'retired') {
        add(
          makeFinding({
            module: MODULE,
            rule: 'retired-schema-type',
            title: 'Retired Schema.org type',
            description: `Type "${t.name}" is retired in Schema.org ${registry.version}. Retired terms keep their historical identity; no replacement is assumed unless officially declared.`,
            severity: 'info',
            impact: 'low',
            page,
            url: obs.sourcePageUrl,
            evidenceContent: `format=${obs.format}; entity=${obs.id}; observed type=${t.raw}; status=retired`,
            recommendation: 'Consider migrating to an active type when a suitable one exists.',
            suffix,
          })
        );
      } else if (t.status === 'unresolved') {
        add(
          makeFinding({
            module: MODULE,
            rule: 'unresolved-context',
            title: 'Unresolved type context',
            description: `The compact type "${t.raw}" has no unambiguous Schema.org context, so it was not interpreted as Schema.org. Remote contexts are never fetched.`,
            severity: 'info',
            impact: 'low',
            page,
            url: obs.sourcePageUrl,
            evidenceContent: `format=${obs.format}; entity=${obs.id}; observed type=${t.raw}; context=${obs.context ?? 'none'}`,
            measurementState: {
              kind: 'notMeasured',
              reason: 'Term resolution is incomplete without an applicable context.',
            },
            recommendation: 'Declare a Schema.org @context/vocab if the term is intended to be Schema.org.',
            suffix,
          })
        );
        incompleteReasons.push(`unresolved type ${t.raw} in ${obs.id}`);
      }
    }

    const props = obs.properties.map((property) => {
      const c = classifyProperty(property.name, contextSchema, registry);
      return { property, raw: c.raw, name: c.name, status: c.status };
    });
    termsChecked += props.length;

    for (const p of props) {
      if (p.status === 'unresolved') {
        add(
          makeFinding({
            module: MODULE,
            rule: 'unresolved-context',
            title: 'Unresolved property context',
            description: `The compact property "${p.raw}" has no unambiguous Schema.org context and was not interpreted as Schema.org.`,
            severity: 'info',
            impact: 'low',
            page,
            url: obs.sourcePageUrl,
            evidenceContent: `format=${obs.format}; entity=${obs.id}; observed property=${p.raw}; context=${obs.context ?? 'none'}`,
            measurementState: {
              kind: 'notMeasured',
              reason: 'Term resolution is incomplete without an applicable context.',
            },
            recommendation: 'Declare a Schema.org @context/vocab if the term is intended to be Schema.org.',
            suffix: `${obs.id}:property:${p.raw}`,
          })
        );
        incompleteReasons.push(`unresolved property ${p.raw} in ${obs.id}`);
        continue;
      }
      if (p.name === null) continue;
      const suffix = `${obs.id}:property:${p.name}`;
      if (p.status === 'unknown') {
        add(
          makeFinding({
            module: MODULE,
            rule: 'unknown-schema-property',
            title: 'Unknown Schema.org property',
            description: `Property "${p.name}" was not found in the pinned Schema.org ${registry.version} vocabulary under a confirmed Schema.org context. Custom properties remain valid extensions.`,
            severity: 'low',
            impact: 'low',
            page,
            url: obs.sourcePageUrl,
            evidenceContent: `format=${obs.format}; entity=${obs.id}; observed property=${p.raw}; pinned vocabulary=${registry.version}`,
            recommendation: `Verify the property against Schema.org ${registry.version} or declare it as a custom extension.`,
            suffix,
          })
        );
      } else if (p.status === 'retired') {
        add(
          makeFinding({
            module: MODULE,
            rule: 'retired-schema-property',
            title: 'Retired Schema.org property',
            description: `Property "${p.name}" is retired in Schema.org ${registry.version}.`,
            severity: 'info',
            impact: 'low',
            page,
            url: obs.sourcePageUrl,
            evidenceContent: `format=${obs.format}; entity=${obs.id}; observed property=${p.raw}; status=retired`,
            recommendation: 'Consider migrating to an active property when a suitable one exists.',
            suffix,
          })
        );
      }
    }

    // DomainIncludes: advisory only, never a hard invalid-markup claim.
    for (const p of props) {
      if (p.status !== 'active' || p.name === null) continue;
      const def = registry.lookupProperty(p.name);
      if (def.status !== 'active' || !('domainIncludes' in def.def)) continue;
      const domains = def.def.domainIncludes;
      if (domains.length === 0 || activeTypes.length === 0) continue;

      let compatible = false;
      let undetermined = false;
      for (const observed of activeTypes) {
        for (const domain of domains) {
          const r = registry.isSubtypeOf(observed, domain);
          if (r === true) compatible = true;
          else if (r === null) undetermined = true;
        }
      }
      if (compatible) continue;

      if (undetermined) {
        add(
          makeFinding({
            module: MODULE,
            rule: 'unresolved-inheritance',
            title: 'Inheritance could not be resolved',
            description: `Could not determine whether "${p.name}" is allowed on ${activeTypes.join(', ')} because inheritance data is incomplete or cyclic.`,
            severity: 'info',
            impact: 'low',
            page,
            url: obs.sourcePageUrl,
            evidenceContent: `observed type(s)=${activeTypes.join(', ')}; expected domain=${domains.join(' | ')}`,
            measurementState: {
              kind: 'notMeasured',
              reason: 'Type ancestry is unresolved for the pinned registry.',
            },
            recommendation: 'No action; interpretation is partial.',
            suffix: `${obs.id}:domain:${p.name}`,
          })
        );
        incompleteReasons.push(`unresolved inheritance for ${p.name} in ${obs.id}`);
      } else {
        add(
          makeFinding({
            module: MODULE,
            rule: 'domain-includes-mismatch',
            title: 'Property outside its usual domain',
            description: `"${p.name}" is observed on ${activeTypes.join(', ')}. Schema.org domainIncludes suggests ${domains.join(' | ')}. This is usage guidance, not a strict validity constraint.`,
            severity: 'info',
            impact: 'low',
            page,
            url: obs.sourcePageUrl,
            evidenceContent: `observed type(s)=${activeTypes.join(', ')}; expected domain=${domains.join(' | ')}; property=${p.name}`,
            recommendation: 'Confirm the property is appropriate for this entity; markup remains syntactically valid.',
            suffix: `${obs.id}:domain:${p.name}`,
          })
        );
      }
    }

    // RangeIncludes: only advisory, and only when evidence is strong.
    for (const p of props) {
      if (p.status !== 'active' || p.name === null) continue;
      const def = registry.lookupProperty(p.name);
      if (def.status !== 'active' || !('rangeIncludes' in def.def)) continue;
      const ranges = def.def.rangeIncludes;
      if (ranges.length === 0) continue;

      const value = p.property;
      if (value.valueKind !== 'nested' && ranges.some((r) => BROAD_RANGES.has(r))) continue;

      if (value.valueKind === 'string' || value.valueKind === 'unknown') {
        continue; // textual flexibility
      }
      if (value.valueKind === 'boolean' && ranges.some((r) => LITERAL_RANGES.boolean!.includes(r))) {
        continue;
      }

      if (value.valueKind === 'nested') {
        if (value.nestedEntityId === null) continue;
        const nested = byId.get(value.nestedEntityId);
        if (!nested) continue;
        const nestedTypes = nested.types
          .map((t) => resolveTerm(t, contextIsSchemaOrg(nested.context)))
          .filter((r): r is typeof r & { term: string } => r.status === 'schema-org' && r.term !== null)
          .map((r) => r.term);
        if (nestedTypes.length === 0) continue;
        let ok = false;
        let undetermined = false;
        for (const nt of nestedTypes) {
          for (const range of ranges) {
            if (LITERAL_TYPES.has(range)) continue;
            const r = registry.isSubtypeOf(nt, range);
            if (r === true) ok = true;
            else if (r === null) undetermined = true;
          }
        }
        if (ok) continue;
        add(
          makeFinding({
            module: MODULE,
            rule: undetermined ? 'unresolved-inheritance' : 'range-includes-mismatch',
            title: undetermined ? 'Range inheritance could not be resolved' : 'Nested value outside its usual range',
            description: undetermined
              ? `Could not determine whether nested ${nestedTypes.join(', ')} is an allowed range for "${p.name}".`
              : `Nested ${nestedTypes.join(', ')} is not listed in rangeIncludes for "${p.name}" (${ranges.join(' | ')}). This is advisory only.`,
            severity: 'info',
            impact: 'low',
            page,
            url: obs.sourcePageUrl,
            evidenceContent: `property=${p.name}; observed nested type(s)=${nestedTypes.join(', ')}; expected range=${ranges.join(' | ')}`,
            ...(undetermined
              ? { measurementState: { kind: 'notMeasured' as const, reason: 'Range inheritance is unresolved.' } }
              : {}),
            recommendation: 'Confirm the nested type; Schema.org ranges are flexible guidance.',
            suffix: `${obs.id}:range:${p.name}`,
          })
        );
        if (undetermined) incompleteReasons.push(`unresolved range inheritance for ${p.name} in ${obs.id}`);
        continue;
      }

      const allowed = LITERAL_RANGES[value.valueKind];
      if (!allowed) continue;
      if (allowed.some((r) => ranges.includes(r))) continue;

      // Only strong literal evidence: an explicit numeric/boolean/url value.
      add(
        makeFinding({
          module: MODULE,
          rule: 'range-includes-mismatch',
          title: 'Value type outside its usual range',
          description: `"${p.name}" has a ${allowed[0]} value, but rangeIncludes is ${ranges.join(' | ')}. This is advisory only; Schema.org allows flexible representations.`,
          severity: 'info',
          impact: 'low',
          page,
          url: obs.sourcePageUrl,
          evidenceContent: `property=${p.name}; observed value kind=${value.valueKind}; sample=${value.boundedValue ?? 'n/a'}; expected range=${ranges.join(' | ')}`,
          recommendation: 'Confirm the value representation; markup remains valid.',
          suffix: `${obs.id}:range:${p.name}`,
        })
      );
    }
  }

  if (observations.length === 0) {
    incompleteReasons.push('No structured data observations to validate.');
  }

  const registryIncomplete =
    registry.metadata.coverage !== 'full' || (registry.metadata.unsupportedSourceTerms ?? 0) > 0;
  if (observations.length > 0 && registryIncomplete) {
    add(
      makeFinding({
        module: MODULE,
        rule: 'vocabulary-data-incomplete',
        title: 'Pinned vocabulary is incomplete',
        description: `The bundled registry is "${registry.metadata.coverage}" for Schema.org ${registry.version} (${registry.metadata.unsupportedSourceTerms ?? 0} unsupported source term(s)). Unknown-term findings reflect this registry, not necessarily the full published vocabulary.`,
        severity: 'info',
        impact: 'low',
        page,
        url: page.finalUrl,
        measurementState: {
          kind: 'notMeasured',
          reason: `Registry coverage: ${registry.metadata.coverage}.`,
        },
        recommendation: 'Run the registry generator against the official full vocabulary.',
        suffix: `page:coverage`,
      })
    );
    incompleteReasons.push(`registry coverage is ${registry.metadata.coverage}`);
  }

  const hasSubstantive = findings.some(
    (f) => f.rule !== 'vocabulary-data-incomplete' && f.severity !== 'info'
  );
  const validationStatus: SchemaValidationStatus =
    observations.length === 0
      ? 'notMeasured'
      : incompleteReasons.length > 0
        ? 'partial'
        : hasSubstantive
          ? 'issues'
          : 'valid';

  return {
    sourcePageUrl: page.finalUrl,
    vocabularyVersion: registry.version,
    validationStatus,
    entitiesChecked,
    termsChecked,
    findings,
    incompleteReasons,
    validatedAt,
  };
}
