/**
 * Structured data extraction tests (JSON-LD, Microdata, RDFa).
 */
import { describe, it, expect } from 'vitest';
import { extractStructuredData } from '../src/structured-data.js';

const URL = 'https://example.com/page';
const obs = (html: string, limits = {}) => extractStructuredData(html, URL, new Date('2026-01-01'), limits).observations;
const ld = (json: string) => `<script type="application/ld+json">${json}</script>`;

describe('JSON-LD', () => {
  it('parses a single object with nested entity', () => {
    const o = obs(ld('{"@context":"https://schema.org","@type":"Article","headline":"Hi","author":{"@type":"Person","name":"Jane"}}'));
    expect(o.some((x) => x.types.includes('Article'))).toBe(true);
    expect(o.some((x) => x.types.includes('Person'))).toBe(true);
    const article = o.find((x) => x.types.includes('Article'))!;
    expect(article.propertyNames).toContain('headline');
    expect(article.context).toContain('schema.org');
  });

  it('resolves anonymous nested entities with deterministic internal ids', () => {
    const o = obs(ld('{"@type":"Article","author":{"@type":"Person","name":"Jane"}}'));
    const article = o.find((x) => x.types.includes('Article'))!;
    const authorProp = article.properties.find((p) => p.name === 'author')!;
    expect(authorProp.valueKind).toBe('nested');
    expect(authorProp.nestedEntityId).toBeDefined();
    expect(authorProp.nestedEntityId).not.toMatch(/^#/);
    const person = o.find((x) => x.id === authorProp.nestedEntityId)!;
    expect(person).toBeDefined();
    expect(person.types).toEqual(['Person']);
    expect(person.itemId).toBeNull();
    expect(person.identityKind).toBe('generated-anonymous');
  });

  it('distinguishes generated anonymous ids from explicit blank-node @id values', () => {
    const o = obs(ld('{"@type":"Article","author":{"@type":"Person","name":"Jane"}}'));
    const article = o.find((x) => x.types.includes('Article'))!;
    const authorProp = article.properties.find((p) => p.name === 'author')!;
    expect(authorProp.nestedEntityId).not.toMatch(/^_:b/);
    expect(authorProp.nestedEntityId).not.toMatch(/^#/);
  });

  it('references nested entities by internal id, preserving source @id in itemId', () => {
    const o = obs(ld('{"@type":"Article","author":{"@id":"#jane","@type":"Person","name":"Jane"}}'));
    const article = o.find((x) => x.types.includes('Article'))!;
    const authorProp = article.properties.find((p) => p.name === 'author')!;
    expect(authorProp.nestedEntityId).toBeDefined();
    expect(authorProp.nestedEntityId).not.toBe('#jane');
    const person = o.find((x) => x.id === authorProp.nestedEntityId)!;
    expect(person).toBeDefined();
    expect(person.itemId).toBe('#jane');
    expect(person.identityKind).toBe('iri');
    expect(person.relationships).toContain('@id=#jane');
  });

  it('collision: explicit @id "_:b0n0" does not collide with generated anonymous id', () => {
    const o = obs(ld('{"@type":"Article","author":{"@id":"_:b0n0","@type":"Person","name":"Jane"}}'));
    const article = o.find((x) => x.types.includes('Article'))!;
    const authorProp = article.properties.find((p) => p.name === 'author')!;
    expect(authorProp.nestedEntityId).toBeDefined();
    expect(authorProp.nestedEntityId).not.toBe('_:b0n0');
    const person = o.find((x) => x.id === authorProp.nestedEntityId)!;
    expect(person.itemId).toBe('_:b0n0');
    expect(person.identityKind).toBe('source-blank-node');
  });

  it('generates stable internal identifiers', () => {
    const json = '{"@type":"Article","author":{"@type":"Person","name":"Jane"}}';
    const a = obs(ld(json));
    const b = obs(ld(json));
    const aa = a.find((x) => x.types.includes('Article'))!;
    const bb = b.find((x) => x.types.includes('Article'))!;
    const ap = aa.properties.find((p) => p.name === 'author')!;
    const bp = bb.properties.find((p) => p.name === 'author')!;
    expect(ap.nestedEntityId).toBe(bp.nestedEntityId);
    expect(ap.nestedEntityId).not.toMatch(/^_:b/);
  });

  it('resolves multiple anonymous nested authors', () => {
    const o = obs(ld('{"@type":"Article","author":[{"@type":"Person","name":"Jane"},{"@type":"Person","name":"John"}]}'));
    const article = o.find((x) => x.types.includes('Article'))!;
    const authorProps = article.properties.filter((p) => p.name === 'author');
    expect(authorProps).toHaveLength(2);
    const ids = authorProps.map((p) => p.nestedEntityId).sort();
    expect(ids[0]).toBeDefined();
    expect(ids[1]).toBeDefined();
    expect(ids[0]).not.toBe(ids[1]);
    expect(ids[0]).not.toMatch(/^#/);
    expect(ids[1]).not.toMatch(/^#/);
    for (const id of ids) {
      const found = o.find((x) => x.id === id);
      expect(found).toBeDefined();
      expect(found!.identityKind).toBe('generated-anonymous');
    }
  });

  it('marks extraction partial when a nested entity hits the entity limit', () => {
    const result = extractStructuredData(ld('{"@type":"Article","author":{"@type":"Person","name":"Jane"}}'), URL, new Date('2026-01-01'), { maxEntities: 1 });
    expect(result.limitsReached).toBe(true);
    expect(result.observations.length).toBe(1);
    expect(result.observations.some((x) => x.types.includes('Person'))).toBe(false);
  });

  it('parses multiple script blocks with distinct block indices', () => {
    const o = obs(ld('{"@type":"A"}') + ld('{"@type":"B"}'));
    const indices = new Set(o.map((x) => x.sourceBlockIndex));
    expect(indices.has(0)).toBe(true);
    expect(indices.has(1)).toBe(true);
  });

  it('preserves graph scope per block', () => {
    const o = obs(ld('{"@id":"#x","@type":"Thing"}') + ld('{"@id":"#x","@type":"Thing"}'));
    const scopes = new Set(o.map((x) => x.graphScope));
    expect(scopes.size).toBe(2);
  });

  it('treats root-level @graph as the default graph', () => {
    const o = obs(ld('{"@graph":[{"@type":"A"}]}'));
    expect(o[0]!.graphScope.endsWith(':default')).toBe(true);
  });

  it('preserves the named graph @id', () => {
    const o = obs(ld('{"@id":"https://example.com/g1","@graph":[{"@type":"A","@id":"#x"}]}'));
    expect(o[0]!.graphScope).toContain('https://example.com/g1');
  });

  it('distinguishes separate named graphs inside one block', () => {
    const o = obs(
      ld('{"@graph":[{"@id":"https://example.com/g1","@graph":[{"@type":"A","@id":"#x"}]},{"@id":"https://example.com/g2","@graph":[{"@type":"A","@id":"#x"}]}]}')
    );
    const xScopes = o.filter((x) => x.itemId === '#x').map((x) => x.graphScope);
    expect(new Set(xScopes).size).toBe(2);
  });

  it('handles an unnamed nested graph conservatively (partial)', () => {
    const o = obs(ld('{"@type":"Container","mainEntity":{"@type":"B","@graph":[{"@type":"C"}]}}'));
    const unnamed = o.find((x) => x.truncationReason === 'unnamed-graph-scope');
    expect(unnamed).toBeDefined();
    expect(unnamed!.extractionStatus).toBe('partial');
  });

  it('parses a top-level array', () => {
    const o = obs(ld('[{"@type":"A"},{"@type":"B"}]'));
    expect(o.map((x) => x.types[0])).toEqual(expect.arrayContaining(['A', 'B']));
  });

  it('expands @graph', () => {
    const o = obs(ld('{"@context":"https://schema.org","@graph":[{"@type":"WebSite"},{"@type":"Organization"}]}'));
    const types = o.flatMap((x) => x.types);
    expect(types).toContain('WebSite');
    expect(types).toContain('Organization');
  });

  it('supports multiple @type values', () => {
    const o = obs(ld('{"@type":["Article","NewsArticle"]}'));
    expect(o[0]!.types).toEqual(['Article', 'NewsArticle']);
  });

  it('records @id references as relationships', () => {
    const o = obs(ld('{"@id":"#thing","@type":"Thing"}'));
    expect(o[0]!.itemId).toBe('#thing');
    expect(o[0]!.relationships).toContain('@id=#thing');
  });

  it('preserves a custom context as identifiable but unresolved', () => {
    const o = obs(ld('{"@context":"https://custom.example/ctx","@type":"Foo"}'));
    expect(o[0]!.context).toContain('custom.example');
  });

  it('handles an inline @vocab context', () => {
    const o = obs(ld('{"@context":{"@vocab":"https://schema.org/"},"@type":"Thing"}'));
    expect(o[0]!.context).toContain('@vocab');
  });

  it('one invalid block does not discard another valid block', () => {
    const o = obs(ld('{bad json') + ld('{"@type":"Good"}'));
    expect(o.some((x) => x.extractionStatus === 'invalid')).toBe(true);
    expect(o.some((x) => x.types.includes('Good'))).toBe(true);
  });

  it('empty script is invalid', () => {
    const o = obs(ld('   '));
    expect(o[0]!.extractionStatus).toBe('invalid');
    expect(o[0]!.truncationReason).toBe('empty-block');
  });

  it('oversized block is marked partial, not silently dropped', () => {
    const big = JSON.stringify({ '@type': 'A', filler: 'x'.repeat(200) });
    const o = obs(ld(big), { maxBlockBytes: 20 });
    expect(o).toHaveLength(1);
    expect(o[0]!.extractionStatus).toBe('partial');
    expect(o[0]!.truncationReason).toContain('size');
  });

  it('excessive nesting is bounded', () => {
    const deep = '{"@type":"A","child":'.repeat(30) + '{"@type":"Z"}' + '}'.repeat(30);
    const o = obs(ld(deep), { maxDepth: 2 });
    expect(o.length).toBeGreaterThan(0);
  });

  it('enforces the entity count limit', () => {
    const graph = JSON.stringify({ '@graph': Array.from({ length: 10 }, (_, i) => ({ '@type': `T${i}` })) });
    const result = extractStructuredData(ld(graph), URL, new Date(), { maxEntities: 2 });
    expect(result.observations.length).toBeLessThanOrEqual(2);
    expect(result.limitsReached).toBe(true);
  });

  it('enforces the property count limit', () => {
    const props = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`p${i}`, i]));
    const o = obs(ld(JSON.stringify({ '@type': 'A', ...props })), { maxPropertiesPerEntity: 3 });
    expect(o[0]!.properties.length).toBeLessThanOrEqual(3);
  });

  it('repeated explicit blank-node reference resolves consistently within scope', () => {
    const o = obs(ld('{"@type":"Article","author":{"@id":"_:bn1","@type":"Person","name":"Jane"},"editor":{"@id":"_:bn1","@type":"Person","name":"Jane"}}'));
    const article = o.find((x) => x.types.includes('Article'))!;
    const authorProp = article.properties.find((p) => p.name === 'author')!;
    const editorProp = article.properties.find((p) => p.name === 'editor')!;
    const authorEntity = o.find((x) => x.id === authorProp.nestedEntityId)!;
    const editorEntity = o.find((x) => x.id === editorProp.nestedEntityId)!;
    // Same source blank-node id -> same itemId, distinct internal observations
    expect(authorEntity.itemId).toBe('_:bn1');
    expect(editorEntity.itemId).toBe('_:bn1');
    expect(authorEntity.identityKind).toBe('source-blank-node');
    expect(editorEntity.identityKind).toBe('source-blank-node');
    expect(authorEntity.id).not.toBe(editorEntity.id);
    expect(authorProp.nestedEntityId).toBe(authorEntity.id);
    expect(editorProp.nestedEntityId).toBe(editorEntity.id);
  });

  it('two distinct generated anonymous entities get distinct internal ids', () => {
    const o = obs(ld('{"@type":"Article","author":{"@type":"Person","name":"Jane"},"publisher":{"@type":"Organization","name":"Acme"}}'));
    const article = o.find((x) => x.types.includes('Article'))!;
    const authorProp = article.properties.find((p) => p.name === 'author')!;
    const pubProp = article.properties.find((p) => p.name === 'publisher')!;
    expect(authorProp.nestedEntityId).toBeDefined();
    expect(pubProp.nestedEntityId).toBeDefined();
    expect(authorProp.nestedEntityId).not.toBe(pubProp.nestedEntityId);
    expect(o.find((x) => x.id === authorProp.nestedEntityId)!.identityKind).toBe('generated-anonymous');
    expect(o.find((x) => x.id === pubProp.nestedEntityId)!.identityKind).toBe('generated-anonymous');
  });

  it('same source blank-node id in different graph scopes remains separate', () => {
    const o = obs(
      ld('{"@graph":[{"@id":"https://example.com/g1","@graph":[{"@type":"Person","@id":"_:bn1","name":"Jane"}]},{"@id":"https://example.com/g2","@graph":[{"@type":"Person","@id":"_:bn1","name":"Bob"}]}]}')
    );
    const bnEntities = o.filter((x) => x.itemId === '_:bn1');
    expect(bnEntities).toHaveLength(2);
    const scopes = new Set(bnEntities.map((x) => x.graphScope));
    expect(scopes.size).toBe(2);
    for (const e of bnEntities) {
      expect(e.identityKind).toBe('source-blank-node');
    }
  });

  it('explicit IRI reference is classified as iri', () => {
    const o = obs(ld('{"@type":"Article","author":{"@id":"https://example.com/person/jane","@type":"Person","name":"Jane"}}'));
    const article = o.find((x) => x.types.includes('Article'))!;
    const authorProp = article.properties.find((p) => p.name === 'author')!;
    const person = o.find((x) => x.id === authorProp.nestedEntityId)!;
    expect(person.identityKind).toBe('iri');
    expect(person.itemId).toBe('https://example.com/person/jane');
  });

  it('parent-to-generated-child relationship resolves via internal id', () => {
    const o = obs(ld('{"@type":"Article","author":{"@type":"Person","name":"Jane"}}'));
    const article = o.find((x) => x.types.includes('Article'))!;
    const authorProp = article.properties.find((p) => p.name === 'author')!;
    expect(authorProp.nestedEntityId).toBeDefined();
    const person = o.find((x) => x.id === authorProp.nestedEntityId)!;
    expect(person).toBeDefined();
    expect(person.types).toEqual(['Person']);
    // The nested entity's internal id is not a source @id
    expect(person.itemId).toBeNull();
  });

  it('stores blank-node relationship in relationships array', () => {
    const o = obs(ld('{"@type":"Article","author":{"@id":"_:bn1","@type":"Person","name":"Jane"}}'));
    const person = o.find((x) => x.itemId === '_:bn1')!;
    expect(person.relationships).toContain('@id=_:bn1');
  });
});

describe('Microdata', () => {
  it('extracts itemscope/itemtype/itemprop/itemid', () => {
    const html = '<div itemscope itemtype="https://schema.org/Product" itemid="#p"><span itemprop="name">Widget</span><a itemprop="url" href="/w">link</a></div>';
    const o = obs(html);
    const item = o.find((x) => x.format === 'microdata')!;
    expect(item.types).toEqual(['https://schema.org/Product']);
    expect(item.itemId).toBe('#p');
    expect(item.propertyNames).toContain('name');
    expect(item.properties.find((p) => p.name === 'url')?.valueKind).toBe('url');
  });

  it('keeps nested item scopes distinguishable', () => {
    const html = '<div itemscope itemtype="https://schema.org/Article"><div itemprop="author" itemscope itemtype="https://schema.org/Person"><span itemprop="name">Jane</span></div></div>';
    const o = obs(html).filter((x) => x.format === 'microdata');
    expect(o.length).toBe(2);
    expect(o.some((x) => x.types.includes('https://schema.org/Person'))).toBe(true);
  });

  it('missing itemtype is marked partial', () => {
    const o = obs('<div itemscope><span itemprop="name">x</span></div>');
    const item = o.find((x) => x.format === 'microdata')!;
    expect(item.extractionStatus).toBe('partial');
    expect(item.truncationReason).toBe('missing-itemtype');
  });

  it('itemref is marked unsupported/partial, not silently complete', () => {
    const o = obs('<div itemscope itemtype="https://schema.org/Thing" itemref="x"><span itemprop="name">x</span></div>');
    const item = o.find((x) => x.format === 'microdata')!;
    expect(item.extractionStatus).toBe('partial');
    expect(item.truncationReason).toBe('itemref-unsupported');
  });
});

describe('RDFa', () => {
  it('extracts vocab/typeof/property', () => {
    const o = obs('<div vocab="https://schema.org/" typeof="Article"><span property="headline">Hi</span></div>');
    const item = o.find((x) => x.format === 'rdfa')!;
    expect(item.types[0]).toMatch(/schema\.org\/Article/);
    expect(item.propertyNames).toContain('headline');
    expect(item.context).toMatch(/schema\.org/);
  });

  it('resolves explicitly declared prefixes', () => {
    const o = obs('<div prefix="ex: https://ex.example/" typeof="ex:Widget"></div>');
    const item = o.find((x) => x.format === 'rdfa')!;
    expect(item.types[0]).toBe('https://ex.example/Widget');
  });

  it('preserves unknown prefixes as unresolved and marks partial', () => {
    const o = obs('<div typeof="unk:Widget"></div>');
    const item = o.find((x) => x.format === 'rdfa')!;
    expect(item.types[0]).toBe('unk:Widget');
    expect(item.extractionStatus).toBe('partial');
  });
});
