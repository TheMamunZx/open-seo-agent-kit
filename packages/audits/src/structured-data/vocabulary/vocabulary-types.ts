/**
 * Schema.org vocabulary registry types and term resolution.
 *
 * The registry is generated from the official Schema.org dataset and covers the
 * complete published vocabulary (Schema.org 30.1).
 *
 * Schema.org vocabulary data is licensed CC BY-SA 3.0 (see NOTICE-vocabulary.md).
 */

/** A type definition. */
export interface TypeDef {
  readonly parents: readonly string[];
  readonly enumeration?: boolean;
  /** Local term that officially supersedes this type, if any. */
  readonly supersededBy?: string | null;
}

/** A property definition. */
export interface PropertyDef {
  readonly domainIncludes: readonly string[];
  readonly rangeIncludes: readonly string[];
  /** Local term that officially supersedes this property, if any. */
  readonly supersededBy?: string | null;
}

/** Registry metadata (from the generated metadata file). */
export interface RegistryMetadata {
  readonly version: string;
  readonly releaseDate: string;
  readonly source: string;
  readonly sourceArchive?: string;
  readonly sourceChecksums?: Record<string, string>;
  readonly formatVersion: number;
  readonly license: string;
  readonly licenseUrl?: string;
  readonly attribution: string;
  readonly generatedAt: string;
  readonly generator?: string;
  /** e.g. "fixture-subset" or "full". */
  readonly coverage: string;
  /** Counts computed from the actual input sources. */
  readonly totalCurrentTypes: number;
  readonly totalCurrentProperties: number;
  readonly totalEnumerationTypes: number;
  readonly totalEnumerationValues: number;
  readonly totalRetiredTerms: number;
  readonly unsupportedSourceTerms: number;
  /** External (non-Schema.org) parent references dropped from inheritance. */
  readonly externalParentReferences?: number;
}

/** Registry term data file shape. */
export interface RegistryData {
  readonly types: Record<string, TypeDef>;
  readonly properties: Record<string, PropertyDef>;
  readonly enumerations: Record<string, readonly string[]>;
  readonly retiredTypes: readonly string[];
  readonly retiredProperties: readonly string[];
}

/** Combined registry file (metadata + terms). */
export interface RegistryFile extends RegistryData {
  readonly metadata: RegistryMetadata;
}

/** Combined registry file (metadata + terms). */
export interface RegistryFile extends RegistryData {
  readonly metadata: RegistryMetadata;
}

/** Resolution status of a term token. */
export type TermStatus =
  | 'schema-org' // resolved to the Schema.org namespace
  | 'custom' // a non-Schema.org namespace/prefix
  | 'unresolved'; // compact token with no context

/** A resolved term token. */
export interface TermResolution {
  readonly raw: string;
  readonly status: TermStatus;
  /** Local term name (e.g. "Person"), if extractable. */
  readonly term: string | null;
  /** Absolute URI when namespaced. */
  readonly uri: string | null;
}

const SCHEMA_HOST = /^https?:\/\/schema\.org\/?/i;

/** Normalize an http/https Schema.org URI to its local term (or null if root). */
function schemaLocalName(value: string): string | null {
  const stripped = value.replace(SCHEMA_HOST, '');
  const local = stripped.replace(/^\/+|\/+$/g, '');
  return local === '' ? null : local;
}

/**
 * Resolve a term token.
 * @param raw - e.g. "Person", "https://schema.org/Person", "schema:Person", "ex:Thing"
 * @param contextIsSchemaOrg - whether the parsed context unambiguously maps compact
 *   terms to Schema.org.
 */
export function resolveTerm(raw: string, contextIsSchemaOrg: boolean): TermResolution {
  const token = raw.trim();
  if (token === '') return { raw, status: 'unresolved', term: null, uri: null };

  // Full Schema.org URI (http or https, with or without trailing slash).
  if (SCHEMA_HOST.test(token)) {
    const local = schemaLocalName(token);
    return {
      raw,
      status: 'schema-org',
      term: local,
      uri: local ? `https://schema.org/${local}` : 'https://schema.org/',
    };
  }

  // Prefixed forms.
  const prefixed = token.match(/^([A-Za-z][\w.-]*):(.+)$/);
  if (prefixed) {
    const prefix = prefixed[1]!.toLowerCase();
    const local = prefixed[2]!;
    if (prefix === 'schema' || prefix === 'schema.org') {
      return { raw, status: 'schema-org', term: local, uri: `https://schema.org/${local}` };
    }
    return { raw, status: 'custom', term: token, uri: null };
  }

  // Compact term: only Schema.org when context is unambiguously Schema.org.
  if (contextIsSchemaOrg) {
    return { raw, status: 'schema-org', term: token, uri: `https://schema.org/${token}` };
  }

  return { raw, status: 'unresolved', term: token, uri: null };
}

/** True if a context string unambiguously indicates Schema.org. */
export function contextIsSchemaOrg(context: string | null): boolean {
  if (context === null) return false;
  return /(^|[\s,])https?:\/\/schema\.org\/?($|[\s,])/i.test(context) || /@vocab:https?:\/\/schema\.org\/?/i.test(context);
}
