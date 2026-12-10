/**
 * Schema.org vocabulary registry: loading, validation, inheritance resolution.
 *
 * Vocabulary data is from Schema.org (CC BY-SA 3.0). The bundled JSON is a
 * pinned fixture subset for tests; production generation reads the full
 * official dataset (see scripts/generate-vocabulary.mjs).
 */

import registryMetadataJson from './registry-metadata.json' with { type: 'json' };
import registryDataJson from './registry-data.json' with { type: 'json' };
import type {
  PropertyDef,
  RegistryData,
  RegistryFile,
  RegistryMetadata,
  TypeDef,
} from './vocabulary-types.js';

/** Error raised for malformed registry data. */
export class VocabularyRegistryError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'VocabularyRegistryError';
  }
}

/** Ancestry resolution result. */
export interface AncestryResult {
  readonly ancestors: ReadonlySet<string>;
  /** True if a cycle was detected in the type hierarchy. */
  readonly cycle: boolean;
  /** Parent types referenced but absent from the registry. */
  readonly unknownParents: readonly string[];
}

/** Status of a type or property lookup. */
export type TermLookup =
  | { readonly status: 'active'; readonly def: TypeDef | PropertyDef }
  | { readonly status: 'retired' }
  | { readonly status: 'unknown' };

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null;
}

/** Validate the structural shape of combined registry data. */
export function validateRegistryData(data: unknown): asserts data is RegistryFile {
  if (!isObject(data)) throw new VocabularyRegistryError('Registry data must be an object.');
  const meta = data.metadata;
  if (!isObject(meta)) throw new VocabularyRegistryError('Registry metadata missing.');
  for (const key of ['version', 'releaseDate', 'source', 'license', 'attribution']) {
    if (typeof meta[key] !== 'string') {
      throw new VocabularyRegistryError(`Registry metadata.${key} must be a string.`);
    }
  }
  if (typeof meta.formatVersion !== 'number') {
    throw new VocabularyRegistryError('Registry metadata.formatVersion must be a number.');
  }
  if (!isObject(data.types)) throw new VocabularyRegistryError('Registry types must be an object.');
  if (!isObject(data.properties)) throw new VocabularyRegistryError('Registry properties must be an object.');
  if (!Array.isArray(data.retiredTypes) || !Array.isArray(data.retiredProperties)) {
    throw new VocabularyRegistryError('Registry retired lists must be arrays.');
  }
  for (const [name, def] of Object.entries(data.types)) {
    if (!isObject(def) || !Array.isArray((def as unknown as TypeDef).parents)) {
      throw new VocabularyRegistryError(`Type "${name}" is malformed (missing parents array).`);
    }
  }
  for (const [name, def] of Object.entries(data.properties)) {
    const d = def as PropertyDef;
    if (!isObject(def) || !Array.isArray(d.domainIncludes) || !Array.isArray(d.rangeIncludes)) {
      throw new VocabularyRegistryError(`Property "${name}" is malformed.`);
    }
  }
}

/** Immutable Schema.org vocabulary registry. */
export class VocabularyRegistry {
  readonly metadata: RegistryMetadata;
  private readonly types: Map<string, TypeDef>;
  private readonly properties: Map<string, PropertyDef>;
  private readonly enumerations: Map<string, readonly string[]>;
  /** Enumeration member -> enumeration type(s) it belongs to. */
  private readonly enumerationMembers: Map<string, string[]>;
  private readonly retiredTypes: Set<string>;
  private readonly retiredProperties: Set<string>;
  private readonly ancestryCache = new Map<string, AncestryResult>();

  constructor(data: RegistryFile) {
    validateRegistryData(data);
    this.metadata = data.metadata;
    this.types = new Map(Object.entries(data.types));
    this.properties = new Map(Object.entries(data.properties));
    this.enumerations = new Map(Object.entries(data.enumerations ?? {}));
    this.enumerationMembers = new Map();
    for (const [enumType, values] of this.enumerations) {
      for (const value of values) {
        const list = this.enumerationMembers.get(value) ?? [];
        list.push(enumType);
        this.enumerationMembers.set(value, list);
      }
    }
    this.retiredTypes = new Set(data.retiredTypes);
    this.retiredProperties = new Set(data.retiredProperties);
  }

  static fromJson(json: unknown): VocabularyRegistry {
    validateRegistryData(json);
    return new VocabularyRegistry(json);
  }

  get version(): string {
    return this.metadata.version;
  }

  lookupType(name: string): TermLookup {
    const def = this.types.get(name);
    if (def) return { status: 'active', def };
    // Enumeration members (e.g. InStock) are valid Schema.org terms even though
    // they are instances of an enumeration rather than rdfs:Class nodes.
    const enumTypes = this.enumerationMembers.get(name);
    if (enumTypes) {
      return { status: 'active', def: { parents: [...enumTypes].sort(), enumeration: false } };
    }
    if (this.retiredTypes.has(name)) return { status: 'retired' };
    return { status: 'unknown' };
  }

  lookupProperty(name: string): TermLookup {
    const def = this.properties.get(name);
    if (def) return { status: 'active', def };
    if (this.retiredProperties.has(name)) return { status: 'retired' };
    return { status: 'unknown' };
  }

  getEnumerationValues(type: string): readonly string[] | undefined {
    return this.enumerations.get(type);
  }

  /** Parents of a type, including enumeration members (whose parents are enumerations). */
  private parentsOf(name: string): readonly string[] | null {
    const def = this.types.get(name);
    if (def) return def.parents;
    return this.enumerationMembers.get(name) ?? null;
  }

  /** Resolve all ancestors of a type, detecting cycles and unknown parents. */
  ancestors(type: string): AncestryResult {
    const cached = this.ancestryCache.get(type);
    if (cached) return cached;

    const ancestors = new Set<string>();
    const unknownParents = new Set<string>();
    let cycle = false;

    // Iterative DFS with path tracking for cycle detection.
    const visit = (name: string, path: ReadonlySet<string>): void => {
      const parents = this.parentsOf(name);
      if (parents === null) {
        if (name !== type) unknownParents.add(name);
        return;
      }
      for (const parent of parents) {
        if (path.has(parent)) {
          cycle = true;
          continue;
        }
        if (ancestors.has(parent)) continue;
        ancestors.add(parent);
        visit(parent, new Set([...path, parent]));
      }
    };
    visit(type, new Set([type]));

    const result: AncestryResult = {
      ancestors,
      cycle,
      unknownParents: [...unknownParents],
    };
    this.ancestryCache.set(type, result);
    return result;
  }

  /**
   * Whether child is parent or a subtype of parent.
   * Returns null when the relationship cannot be determined (unknown type or cycle).
   */
  isSubtypeOf(child: string, parent: string): boolean | null {
    if (child === parent) return true;
    if (this.parentsOf(child) === null || this.parentsOf(parent) === null) return null;
    const result = this.ancestors(child);
    if (result.cycle) return null;
    if (result.ancestors.has(parent)) return true;
    // An unknown parent means the chain is incomplete; do not claim false.
    if (result.unknownParents.length > 0) return null;
    return false;
  }
}

/** The bundled pinned registry (metadata + fixture term subset). */
export const DEFAULT_REGISTRY = new VocabularyRegistry({
  ...(registryDataJson as unknown as RegistryData),
  metadata: registryMetadataJson as unknown as RegistryMetadata,
});
