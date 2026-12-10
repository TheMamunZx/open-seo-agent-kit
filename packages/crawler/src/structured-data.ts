/**
 * Open SEO Crawler — bounded structured data extraction (parse5).
 *
 * Formats: JSON-LD, Microdata, RDFa. This is a BOUNDED SUBSET, not a claim of
 * full standards conformance. Remote @context / vocabularies are never fetched.
 * JSON is parsed with JSON.parse only (no eval/Function). No JavaScript runs.
 */

import { parse } from 'parse5';

/** Supported structured data formats. */
export type StructuredDataFormat = 'json-ld' | 'microdata' | 'rdfa';

/** Extraction status of one observation. */
export type ExtractionStatus = 'complete' | 'partial' | 'invalid';

/** A bounded structured data property. */
export interface StructuredDataProperty {
  readonly name: string;
  readonly valueKind: 'string' | 'url' | 'number' | 'boolean' | 'nested' | 'unknown';
  readonly boundedValue: string | null;
  readonly nestedEntityId: string | null;
  readonly occurrenceCount: number;
}

/** A unified structured data observation. */
export interface StructuredDataObservation {
  readonly id: string;
  readonly format: StructuredDataFormat;
  readonly sourcePageUrl: string;
  readonly sourceBlockIndex: number;
  /** Graph scope: entities are only merged within the same scope. */
  readonly graphScope: string;
  readonly types: readonly string[];
  /** Source-provided JSON-LD @id (IRI, _: blank node, or null). Preserved unchanged. */
  readonly itemId: string | null;
  /** Identity classification of the source-provided identifier. */
  readonly identityKind: 'iri' | 'source-blank-node' | 'generated-anonymous';
  readonly context: string | null;
  readonly properties: readonly StructuredDataProperty[];
  readonly propertyNames: readonly string[];
  readonly relationships: readonly string[];
  readonly extractionStatus: ExtractionStatus;
  readonly extractionMethod: string;
  readonly truncationReason?: string;
}

/** Aggregate extraction result for a page. */
export interface StructuredDataResult {
  readonly observations: readonly StructuredDataObservation[];
  readonly counts: Readonly<Record<StructuredDataFormat, number>>;
  readonly limitsReached: boolean;
  readonly retrievedAt: Date;
}

/** Configurable limits. */
export interface StructuredDataLimits {
  readonly maxJsonLdBlocks?: number;
  readonly maxBlockBytes?: number;
  readonly maxAggregateBytes?: number;
  readonly maxEntities?: number;
  readonly maxDepth?: number;
  readonly maxPropertiesPerEntity?: number;
  readonly maxValueLength?: number;
  readonly maxObservations?: number;
}

export const SD_DEFAULTS: Required<StructuredDataLimits> = {
  maxJsonLdBlocks: 20,
  maxBlockBytes: 128 * 1024,
  maxAggregateBytes: 512 * 1024,
  maxEntities: 200,
  maxDepth: 20,
  maxPropertiesPerEntity: 100,
  maxValueLength: 2_048,
  maxObservations: 200,
};

export const SD_HARD_LIMITS: Required<StructuredDataLimits> = {
  maxJsonLdBlocks: 50,
  maxBlockBytes: 512 * 1024,
  maxAggregateBytes: 2 * 1024 * 1024,
  maxEntities: 1_000,
  maxDepth: 50,
  maxPropertiesPerEntity: 500,
  maxValueLength: 8_192,
  maxObservations: 1_000,
};

function resolveLimits(limits: StructuredDataLimits = {}): Required<StructuredDataLimits> {
  const out = { ...SD_DEFAULTS };
  for (const key of Object.keys(SD_DEFAULTS) as Array<keyof StructuredDataLimits>) {
    const requested = limits[key];
    if (requested === undefined || !Number.isFinite(requested)) continue;
    out[key] = Math.max(1, Math.min(requested, SD_HARD_LIMITS[key]));
  }
  return out;
}

/* ------------------------------- parse5 helpers ------------------------------- */

interface P5Node {
  nodeName: string;
  tagName?: string;
  attrs?: Array<{ name: string; value: string }>;
  childNodes?: P5Node[];
  value?: string;
}

function attr(node: P5Node, name: string): string | undefined {
  return node.attrs?.find((a) => a.name === name)?.value;
}

function textOf(node: P5Node, budget = { n: 0 }): string {
  if (node.nodeName === '#text' && node.value) {
    budget.n += node.value.length;
    return node.value;
  }
  if (!node.childNodes) return '';
  let out = '';
  for (const child of node.childNodes) out += textOf(child, budget);
  return out;
}

/* --------------------------------- JSON-LD --------------------------------- */

function normalizeSchemaContext(context: unknown): { value: string | null; isSchemaOrg: boolean } {
  const values = Array.isArray(context) ? context : [context];
  let isSchemaOrg = false;
  const strs: string[] = [];
  for (const v of values) {
    if (typeof v === 'string') {
      strs.push(v);
      const norm = v.trim().toLowerCase().replace(/\/+$/, '');
      if (norm === 'https://schema.org' || norm === 'http://schema.org') isSchemaOrg = true;
    } else if (v && typeof v === 'object' && '@vocab' in (v as object)) {
      const vocab = String((v as { '@vocab': unknown })['@vocab']);
      strs.push(`@vocab:${vocab}`);
      const norm = vocab.trim().toLowerCase().replace(/\/+$/, '');
      if (norm === 'https://schema.org' || norm === 'http://schema.org') isSchemaOrg = true;
    } else if (v && typeof v === 'object') {
      strs.push('[inline-context]');
    }
  }
  return { value: strs.length > 0 ? strs.join(', ') : null, isSchemaOrg };
}

function typeList(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.filter((v): v is string => typeof v === 'string');
  return [];
}

function boundedValue(value: unknown, maxLen: number): { kind: StructuredDataProperty['valueKind']; text: string | null } {
  if (typeof value === 'string') {
    return { kind: /^https?:\/\//i.test(value) ? 'url' : 'string', text: value.slice(0, maxLen) };
  }
  if (typeof value === 'number') return { kind: 'number', text: String(value).slice(0, maxLen) };
  if (typeof value === 'boolean') return { kind: 'boolean', text: String(value) };
  if (value === null) return { kind: 'unknown', text: 'null' };
  if (typeof value === 'object') return { kind: 'nested', text: null };
  return { kind: 'unknown', text: null };
}

/* ---------------------------------- Microdata ---------------------------------- */

/* ------------------------------------ RDFa ------------------------------------- */

/* ----------------------------------- Public ----------------------------------- */

/**
 * Extract bounded structured data from HTML.
 */
export function extractStructuredData(
  html: string,
  pageUrl: string,
  retrievedAt: Date = new Date(),
  limits: StructuredDataLimits = {}
): StructuredDataResult {
  const l = resolveLimits(limits);
  const observations: StructuredDataObservation[] = [];
  const counts = { 'json-ld': 0, microdata: 0, rdfa: 0 };
  let limitsReached = false;

  let document: P5Node;
  try {
    document = parse(html) as unknown as P5Node;
  } catch {
    return { observations: [], counts, limitsReached: true, retrievedAt };
  }

  // Collect JSON-LD script blocks in document order.
  const scriptBlocks: string[] = [];
  const collect = (node: P5Node, depth: number): void => {
    if (depth > 10_000) return;
    if (node.tagName === 'script') {
      const type = (attr(node, 'type') ?? '').toLowerCase().trim();
      if (type === 'application/ld+json') scriptBlocks.push(textOf(node));
    }
    if (node.childNodes) for (const child of node.childNodes) collect(child, depth + 1);
  };
  collect(document, 0);

  let aggregateBytes = 0;
  let entityBudget = l.maxEntities;

  const pushObservation = (obs: StructuredDataObservation): void => {
    if (observations.length >= l.maxObservations) {
      limitsReached = true;
      return;
    }
    observations.push(obs);
    counts[obs.format] += 1;
  };

  for (let blockIndex = 0; blockIndex < scriptBlocks.length; blockIndex++) {
    if (blockIndex >= l.maxJsonLdBlocks) {
      limitsReached = true;
      break;
    }
    const raw = scriptBlocks[blockIndex]!;
    aggregateBytes += raw.length;
    const id = `json-ld:${pageUrl}:${blockIndex}`;

    if (raw.length > l.maxBlockBytes || aggregateBytes > l.maxAggregateBytes) {
      limitsReached = true;
      pushObservation({
        id, format: 'json-ld', sourcePageUrl: pageUrl, sourceBlockIndex: blockIndex, graphScope: `block${blockIndex}`,
        types: [], itemId: null, identityKind: 'generated-anonymous', context: null, properties: [], propertyNames: [], relationships: [],
        extractionStatus: 'partial', extractionMethod: 'json-ld-json-parse',
        truncationReason: 'block-size-limit',
      });
      continue;
    }

    if (raw.trim() === '') {
      pushObservation({
        id, format: 'json-ld', sourcePageUrl: pageUrl, sourceBlockIndex: blockIndex, graphScope: `block${blockIndex}`,
        types: [], itemId: null, identityKind: 'generated-anonymous', context: null, properties: [], propertyNames: [], relationships: [],
        extractionStatus: 'invalid', extractionMethod: 'json-ld-json-parse',
        truncationReason: 'empty-block',
      });
      continue;
    }

    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch {
      pushObservation({
        id, format: 'json-ld', sourcePageUrl: pageUrl, sourceBlockIndex: blockIndex, graphScope: `block${blockIndex}`,
        types: [], itemId: null, identityKind: 'generated-anonymous', context: null, properties: [], propertyNames: [], relationships: [],
        extractionStatus: 'invalid', extractionMethod: 'json-ld-json-parse',
        truncationReason: 'invalid-json',
      });
      continue;
    }

    // Graph-aware top-level seeding (JSON-LD 1.1 named graphs, bounded).
    // Default graph identity is preserved; root-level @graph is the default graph.
    const defaultScope = `block${blockIndex}:default`;
    const topEntities: Array<{ value: unknown; scope: string; unnamed: boolean }> = [];
    if (Array.isArray(json)) {
      for (const e of json) topEntities.push({ value: e, scope: defaultScope, unnamed: false });
    } else if (json && typeof json === 'object') {
      const obj = json as Record<string, unknown>;
      if ('@graph' in obj && Array.isArray(obj['@graph'])) {
        const scope =
          typeof obj['@id'] === 'string'
            ? `block${blockIndex}:graph:${obj['@id']}`
            : defaultScope;
        for (const e of obj['@graph']) topEntities.push({ value: e, scope, unnamed: false });
      } else {
        topEntities.push({ value: obj, scope: defaultScope, unnamed: false });
      }
    }

    let entityIndex = 0;
    let unnamedCounter = 0;
    const walkEntity = (
      value: unknown,
      depth: number,
      graphPath: string,
      scope: string,
      unnamed: boolean,
      linkId: string | null = null
    ): void => {
      if (entityBudget <= 0) { limitsReached = true; return; }
      if (depth > l.maxDepth) { limitsReached = true; return; }
      if (!value || typeof value !== 'object' || Array.isArray(value)) return;

      const obj = value as Record<string, unknown>;
      const types = typeList(obj['@type']);
      const itemId = typeof obj['@id'] === 'string' ? obj['@id'] : null;
      const ctx = '@context' in obj ? normalizeSchemaContext(obj['@context']) : { value: null, isSchemaOrg: false };

      // Deterministic internal observation ID, independent of the source @id.
      // linkId is pre-computed by the parent for nested entities; top-level
      // entities use a path-based ID.
      const observationId = linkId ?? `${id}#${graphPath}${entityIndex}`;
      entityIndex += 1;
      entityBudget -= 1;

      // Classify the source-provided identifier without prefix inference.
      let identityKind: 'iri' | 'source-blank-node' | 'generated-anonymous';
      if (itemId === null) {
        identityKind = 'generated-anonymous';
      } else if (itemId.startsWith('_:') && itemId.length > 2) {
        identityKind = 'source-blank-node';
      } else {
        identityKind = 'iri';
      }

      const props: StructuredDataProperty[] = [];
      const propCounts = new Map<string, number>();
      const nested: Array<{
        value: unknown;
        scope: string;
        unnamed: boolean;
        linkId: string | null;
      }> = [];
      let propCount = 0;

      // Child observation IDs are pre-computed so that parent properties can
      // reference the child's internal ID via nestedEntityId. Children are
      // walked immediately after this entity, so entityIndex is stable here.
      let childSeq = 0;

      for (const key of Object.keys(obj)) {
        if (key === '@context') continue;
        const v = obj[key];
        if (key === '@graph' && Array.isArray(v)) {
          // Named graph if this node has @id; otherwise conservative unnamed scope.
          const namedScope =
            typeof obj['@id'] === 'string' ? `${scope}:graph:${obj['@id']}` : null;
          for (const member of v) {
            if (propCount >= l.maxPropertiesPerEntity) { limitsReached = true; break; }
            propCount += 1;
            const childId = `${id}#${graphPath}${entityIndex}.${entityIndex + childSeq}`;
            childSeq += 1;
            if (namedScope) {
              nested.push({ value: member, scope: namedScope, unnamed: false, linkId: childId });
            } else {
              unnamedCounter += 1;
              nested.push({
                value: member,
                scope: `${scope}:unnamed:${unnamedCounter}`,
                unnamed: true,
                linkId: childId,
              });
            }
            props.push({
              name: key,
              valueKind: 'nested',
              boundedValue: null,
              nestedEntityId: childId,
              occurrenceCount: 1,
            });
          }
          continue;
        }
        if (key === '@type' || key === '@id') {
          if (propCount >= l.maxPropertiesPerEntity) { limitsReached = true; break; }
          propCount += 1;
          props.push({ name: key, valueKind: 'string', boundedValue: Array.isArray(v) ? v.join(', ').slice(0, l.maxValueLength) : String(v).slice(0, l.maxValueLength), nestedEntityId: null, occurrenceCount: 1 });
          continue;
        }
        if (Array.isArray(v)) {
          for (const element of v) {
            if (propCount >= l.maxPropertiesPerEntity) { limitsReached = true; break; }
            propCount += 1;
            if (element && typeof element === 'object') {
              const rec = element as Record<string, unknown>;
              const childId = `${id}#${graphPath}${entityIndex}.${entityIndex + childSeq}`;
              childSeq += 1;
              nested.push({ value: element, scope, unnamed, linkId: childId });
              props.push({
                name: key,
                valueKind: 'nested',
                boundedValue: null,
                nestedEntityId: childId,
                occurrenceCount: 1,
              });
            } else {
              const b = boundedValue(element, l.maxValueLength);
              props.push({ name: key, valueKind: b.kind, boundedValue: b.text, nestedEntityId: null, occurrenceCount: 1 });
            }
          }
          const count = propCounts.get(key) ?? 0;
          propCounts.set(key, count + v.length);
          continue;
        }
        if (v && typeof v === 'object') {
          if (propCount >= l.maxPropertiesPerEntity) { limitsReached = true; break; }
          propCount += 1;
          const rec = v as Record<string, unknown>;
          const childId = `${id}#${graphPath}${entityIndex}.${entityIndex + childSeq}`;
          childSeq += 1;
          nested.push({ value: v, scope, unnamed, linkId: childId });
          props.push({
            name: key,
            valueKind: 'nested',
            boundedValue: null,
            nestedEntityId: childId,
            occurrenceCount: 1,
          });
          continue;
        }
        if (propCount >= l.maxPropertiesPerEntity) { limitsReached = true; break; }
        propCount += 1;
        const b = boundedValue(v, l.maxValueLength);
        props.push({ name: key, valueKind: b.kind, boundedValue: b.text, nestedEntityId: null, occurrenceCount: 1 });
      }

      pushObservation({
        id: observationId,
        format: 'json-ld',
        sourcePageUrl: pageUrl,
        sourceBlockIndex: blockIndex,
        graphScope: scope,
        types,
        itemId,
        identityKind,
        context: ctx.value,
        properties: props,
        propertyNames: props.map((p) => p.name),
        relationships: itemId ? [`@id=${itemId}`] : [],
        extractionStatus: limitsReached || unnamed ? 'partial' : 'complete',
        extractionMethod: 'json-ld-json-parse',
        ...(limitsReached
          ? { truncationReason: 'entity/property limit' }
          : unnamed
            ? { truncationReason: 'unnamed-graph-scope' }
            : {}),
      });

      for (const n of nested) walkEntity(n.value, depth + 1, `${graphPath}${entityIndex}.`, n.scope, n.unnamed, n.linkId);
    };

    for (const entity of topEntities) walkEntity(entity.value, 0, '', entity.scope, entity.unnamed);
  }

  // Microdata and RDFa are extracted from the same parsed document.
  extractMicrodata(document, pageUrl, l, pushObservation, () => { limitsReached = true; });
  extractRdfa(document, pageUrl, l, pushObservation, () => { limitsReached = true; });

  return { observations, counts, limitsReached, retrievedAt };
}

function extractMicrodata(
  document: P5Node,
  pageUrl: string,
  l: Required<StructuredDataLimits>,
  push: (o: StructuredDataObservation) => void,
  onLimit: () => void
): void {
  let index = 0;
  const walk = (node: P5Node, depth: number): void => {
    if (depth > 10_000) return;
    if (node.tagName !== undefined && attr(node, 'itemscope') !== undefined) {
      if (index >= l.maxEntities) { onLimit(); return; }
      const itemtypes = (attr(node, 'itemtype') ?? '').split(/\s+/).filter(Boolean);
      const itemid = attr(node, 'itemid') ?? null;
      const itemref = attr(node, 'itemref');
      const props: StructuredDataProperty[] = [];
      const propNames = new Map<string, number>();
      let nestedCount = 0;

      const collectProps = (n: P5Node, d: number): void => {
        if (d > l.maxDepth) { onLimit(); return; }
        const isScope = n.tagName !== undefined && attr(n, 'itemscope') !== undefined;
        const itemprop = n.tagName !== undefined ? attr(n, 'itemprop') : undefined;
        if (itemprop !== undefined) {
          for (const name of itemprop.split(/\s+/).filter(Boolean)) {
            if (props.length >= l.maxPropertiesPerEntity) { onLimit(); return; }
            let value: string | null;
            let kind: StructuredDataProperty['valueKind'] = 'string';
            if (isScope) { kind = 'nested'; value = null; nestedCount += 1; }
            else {
              const raw = attr(n, 'content') ?? attr(n, 'href') ?? attr(n, 'src') ?? attr(n, 'datetime') ?? textOf(n);
              value = raw.replace(/\s+/g, ' ').trim().slice(0, l.maxValueLength);
              if (attr(n, 'href') !== undefined || attr(n, 'src') !== undefined) kind = 'url';
            }
            const count = (propNames.get(name) ?? 0) + 1;
            propNames.set(name, count);
            props.push({ name, valueKind: kind, boundedValue: value, nestedEntityId: isScope ? `${pageUrl}#micro-${index}-${nestedCount}` : null, occurrenceCount: count });
          }
        }
        // Do not descend into a nested itemscope (kept as its own observation).
        if (!isScope && n.childNodes) for (const c of n.childNodes) collectProps(c, d + 1);
      };
      if (node.childNodes) for (const c of node.childNodes) collectProps(c, 1);

      push({
        id: `${pageUrl}#microdata-${index}`,
        format: 'microdata',
        sourcePageUrl: pageUrl,
        sourceBlockIndex: index,
        graphScope: 'document',
        types: itemtypes,
        itemId: itemid,
        identityKind: itemid === null ? 'generated-anonymous' : (itemid.startsWith('_:') && itemid.length > 2 ? 'source-blank-node' : 'iri'),
        context: itemtypes.some((t) => /schema\.org/i.test(t)) ? 'schema.org' : null,
        properties: props,
        propertyNames: [...propNames.keys()],
        relationships: itemid ? [`itemid=${itemid}`] : [],
        extractionStatus:
          itemtypes.length === 0 || itemref !== undefined ? 'partial' : 'complete',
        extractionMethod: 'microdata-dom',
        ...(itemtypes.length === 0
          ? { truncationReason: 'missing-itemtype' }
          : itemref !== undefined
            ? { truncationReason: 'itemref-unsupported' }
            : {}),
      });
      index += 1;
    }
    if (node.childNodes) for (const c of node.childNodes) walk(c, depth + 1);
  };
  walk(document, 0);
}

function extractRdfa(
  document: P5Node,
  pageUrl: string,
  l: Required<StructuredDataLimits>,
  push: (o: StructuredDataObservation) => void,
  onLimit: () => void
): void {
  let index = 0;
  let baseVocab: string | null = null;
  const prefixes = new Map<string, string>();

  const walk = (node: P5Node, depth: number): void => {
    if (depth > 10_000) return;

    const vocab = attr(node, 'vocab');
    if (vocab) baseVocab = vocab;
    const prefix = attr(node, 'prefix');
    if (prefix) {
      // Format: "prefix: IRI [prefix: IRI ...]" (IRIs contain colons).
      for (const m of prefix.matchAll(/([A-Za-z][\w.-]*):\s+(\S+)/g)) {
        prefixes.set(m[1]!, m[2]!.replace(/^\/\//, 'https://'));
      }
    }

    if (node.tagName !== undefined && attr(node, 'typeof') !== undefined) {
      if (index >= l.maxEntities) { onLimit(); return; }
      const typeofRaw = (attr(node, 'typeof') ?? '').split(/\s+/).filter(Boolean);
      const about = attr(node, 'about') ?? null;
      const resource = attr(node, 'resource') ?? null;

      const resolveToken = (token: string): string => {
        const idx = token.indexOf(':');
        if (idx >= 0) {
          const pfx = token.slice(0, idx);
          const local = token.slice(idx + 1);
          if (prefixes.has(pfx)) return `${prefixes.get(pfx)!}${local}`;
          if (pfx === 'schema') return `https://schema.org/${local}`;
          return token; // unresolved
        }
        if (baseVocab) return `${baseVocab.replace(/\/+$/, '')}/${token}`;
        return token;
      };

      const resolvedTypes = typeofRaw.map(resolveToken);

      // Gather property attributes from the entity and its descendants
      // (stopping at nested typeof entities, which are separate observations).
      const props: StructuredDataProperty[] = [];
      const propNames = new Set<string>();
      const addProp = (el: P5Node): void => {
        const prop = attr(el, 'property');
        if (prop === undefined) return;
        for (const name of prop.split(/\s+/).filter(Boolean)) {
          if (props.length >= l.maxPropertiesPerEntity) { onLimit(); return; }
          const res = attr(el, 'resource') ?? attr(el, 'href') ?? attr(el, 'src');
          props.push({
            name,
            valueKind: res ? 'url' : 'string',
            boundedValue: (res ?? textOf(el)).replace(/\s+/g, ' ').trim().slice(0, l.maxValueLength) || null,
            nestedEntityId: null,
            occurrenceCount: 1,
          });
          propNames.add(name);
        }
      };
      addProp(node);
      const gather = (n: P5Node, d: number): void => {
        if (d > l.maxDepth) { onLimit(); return; }
        if (n.tagName !== undefined) {
          if (attr(n, 'typeof') !== undefined) return; // nested entity
          addProp(n);
        }
        if (n.childNodes) for (const c of n.childNodes) gather(c, d + 1);
      };
      if (node.childNodes) for (const c of node.childNodes) gather(c, 1);

      const unresolved = resolvedTypes.some((t) => !/^https?:\/\//.test(t));

      push({
        id: `${pageUrl}#rdfa-${index}`,
        format: 'rdfa',
        sourcePageUrl: pageUrl,
        sourceBlockIndex: index,
        graphScope: 'document',
        types: resolvedTypes,
        itemId: about,
        identityKind: about === null ? 'generated-anonymous' : (about.startsWith('_:') && about.length > 2 ? 'source-blank-node' : 'iri'),
        context: baseVocab,
        properties: props,
        propertyNames: [...propNames],
        relationships: [about ? `about=${about}` : '', resource ? `resource=${resource}` : ''].filter(Boolean),
        extractionStatus: unresolved ? 'partial' : 'complete',
        extractionMethod: 'rdfa-dom',
        ...(unresolved ? { truncationReason: 'unresolved-prefix-or-vocabulary' } : {}),
      });
      index += 1;
    }

    if (node.childNodes) for (const c of node.childNodes) walk(c, depth + 1);
  };
  walk(document, 0);
}
