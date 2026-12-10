#!/usr/bin/env node
/**
 * Reproducible Schema.org vocabulary registry generator.
 *
 * Input : official machine-readable Schema.org JSON-LD exports, downloaded
 *         locally into data/schemaorg/<version>/ . No network access is
 *         performed by this script.
 * Output: packages/audits/src/structured-data/vocabulary/registry-data.json
 *         packages/audits/src/structured-data/vocabulary/registry-metadata.json
 *
 * Schema.org vocabulary data is licensed CC BY-SA 3.0. The generated files
 * carry attribution and license metadata; this script's own code is covered by
 * the project license.
 *
 * Usage:
 *   node scripts/generate-vocabulary.mjs \
 *     --current data/schemaorg/30.1/schemaorg-current-https.jsonld \
 *     --all data/schemaorg/30.1/schemaorg-all-https.jsonld \
 *     --version 30.1 --release-date 2026-09-16 \
 *     --source-archive https://schema.org/version/30.1/schemaorg-current-https.jsonld \
 *     --generated-at 2026-12-06T00:00:00Z
 *
 * Update procedure:
 *   1. Read https://schema.org/docs/releases.html for the latest stable release.
 *   2. Download the current and all JSON-LD exports for that version into
 *      data/schemaorg/<version>/ and record their SHA-256 checksums.
 *   3. Run this script with --current and --all pointing at the snapshots,
 *      --version and --release-date set to the release, and --generated-at set.
 *   4. Run `npm run typecheck && npm run test && npm run build`.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_OUT_DIR = join(HERE, '..', 'packages', 'audits', 'src', 'structured-data', 'vocabulary');

/** Strip schema: prefix or full Schema.org URI to a local term. */
export function localTerm(value) {
  if (typeof value !== 'string') return null;
  const v = value.trim();
  if (v === '') return null;
  const stripped = v
    .replace(/^https?:\/\/schema\.org\//i, '')
    .replace(/^schema:/i, '');
  const local = stripped.replace(/^\/+|\/+$/g, '');
  return local === '' ? null : local;
}

function asArray(value) {
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? value : [value];
}

function refId(value) {
  if (typeof value === 'string') return localTerm(value);
  if (value && typeof value === 'object' && typeof value['@id'] === 'string') {
    return localTerm(value['@id']);
  }
  return null;
}

function typesOf(node) {
  return asArray(node['@type']).map((t) => refId(t)).filter((t) => t !== null);
}

/** Parse an official Schema.org JSON-LD export and validate its shape. */
export function parseVocabularyJsonLd(text, label = 'vocabulary') {
  let json;
  try {
    json = JSON.parse(text);
  } catch (error) {
    throw new Error(`${label}: invalid JSON (${error instanceof Error ? error.message : String(error)})`);
  }
  if (!json || typeof json !== 'object') throw new Error(`${label}: root must be an object`);
  const graph = json['@graph'];
  if (!Array.isArray(graph)) throw new Error(`${label}: missing "@graph" array`);
  if (graph.length === 0) throw new Error(`${label}: "@graph" is empty`);

  const classes = new Map();    // term -> { parents: Set<string>, supersededBy: string|null }
  const properties = new Map(); // term -> { domainIncludes, rangeIncludes, supersededBy }
  const instances = [];         // { id, types: string[] }

  for (const node of graph) {
    if (!node || typeof node !== 'object') continue;
    const id = refId(node);
    if (!id) continue;
    const types = typesOf(node);

    const isClass = types.some((t) => t === 'rdfs:Class');
    const isProperty = types.some((t) => t === 'rdf:Property');

    if (isClass) {
      const parents = new Set();
      for (const p of asArray(node['rdfs:subClassOf']).map(refId).filter(Boolean)) {
        // refId already returns the schema:-stripped local term.
        parents.add(p);
      }
      classes.set(id, {
        parents: [...parents].sort(),
        supersededBy: refId(node['schema:supersededBy']) ?? null,
      });
    } else if (isProperty) {
      properties.set(id, {
        domainIncludes: asArray(node['schema:domainIncludes']).map(refId).filter(Boolean).map(local => local.startsWith('schema:') ? local.slice('schema:'.length) : local),
        rangeIncludes: asArray(node['schema:rangeIncludes']).map(refId).filter(Boolean).map(local => local.startsWith('schema:') ? local.slice('schema:'.length) : local),
        supersededBy: refId(node['schema:supersededBy']) ?? null,
      });
    } else if (types.length > 0) {
      instances.push({ id, types });
    } else {
      // Node with an id but no recognizable type: unsupported by the registry model.
      instances.push({ id, types: [], unsupported: true });
    }
  }

  return { classes, properties, instances };
}

/** Whether name is Enumeration or a (transitive) subclass of Enumeration. */
function isEnumeration(name, parentsByType, cache = new Map(), seen = new Set()) {
  if (cache.has(name)) return cache.get(name);
  if (seen.has(name)) return false; // cycle guard
  seen.add(name);
  const parents = parentsByType.get(name) ?? [];
  const result = parents.includes('Enumeration') || parents.some((p) => isEnumeration(p, parentsByType, cache, seen));
  cache.set(name, result);
  return result;
}

/** Build a deterministic registry object from parsed datasets. */
export function buildRegistry({ current, all, version, releaseDate, source, sourceArchive, sourceChecksums, generatedAt }) {
  if (!current) throw new Error('current dataset is required');
  if (current.classes.size === 0) throw new Error('current dataset contains no classes');
  if (current.properties.size === 0) throw new Error('current dataset contains no properties');

  // Mark enumerations: direct or inherited subclass of Enumeration.
  const enumCache = new Map();
  const typeNames = new Set(current.classes.keys());
  const parentsByType = new Map();
  let externalParentReferences = 0;
  for (const [name, def] of current.classes.entries()) {
    // Keep only parents that are registered Schema.org types; external
    // ontology references (e.g. cmns-cls:Classifier) are not Schema.org terms.
    const schemaParents = def.parents.filter((p) => typeNames.has(p));
    externalParentReferences += def.parents.length - schemaParents.length;
    parentsByType.set(name, schemaParents);
  }
  const types = {};
  for (const [name, def] of [...current.classes.entries()].sort()) {
    const schemaParents = parentsByType.get(name) ?? [];
    const enumeration = isEnumeration(name, parentsByType, enumCache);
    types[name] = {
      parents: schemaParents,
      ...(def.supersededBy ? { supersededBy: def.supersededBy } : {}),
      ...(enumeration ? { enumeration: true } : {}),
    };
  }

  // Enumeration values: instances typed as an enumeration class.
  const enumerations = {};
  for (const inst of current.instances) {
    if (inst.unsupported) continue;
    for (const t of inst.types) {
      if (types[t] && types[t].enumeration) {
        const list = enumerations[t] ?? (enumerations[t] = []);
        if (!list.includes(inst.id)) list.push(inst.id);
      }
    }
  }
  for (const key of Object.keys(enumerations)) enumerations[key].sort();
  const sortedEnumerations = {};
  for (const key of Object.keys(enumerations).sort()) sortedEnumerations[key] = enumerations[key];

  const properties = {};
  for (const [name, def] of [...current.properties.entries()].sort()) {
    properties[name] = {
      domainIncludes: [...new Set(def.domainIncludes)].sort(),
      rangeIncludes: [...new Set(def.rangeIncludes)].sort(),
      ...(def.supersededBy ? { supersededBy: def.supersededBy } : {}),
    };
  }

  // Retired terms: present in the "all" archive but absent from "current".
  const retiredTypes = [];
  const retiredProperties = [];
  if (all) {
    for (const key of [...all.classes.keys()].sort()) if (!current.classes.has(key)) retiredTypes.push(key);
    for (const key of [...all.properties.keys()].sort()) if (!current.properties.has(key)) retiredProperties.push(key);
  }

  // Unsupported source terms: nodes with an id but no recognizable type.
  const unsupportedSourceTerms = current.instances.filter((i) => i.unsupported).length;

  const totalEnumerationValues = Object.values(sortedEnumerations).reduce((sum, v) => sum + v.length, 0);

  const data = {
    types,
    properties,
    enumerations: sortedEnumerations,
    retiredTypes,
    retiredProperties,
  };
  const metadata = {
    version,
    releaseDate,
    source,
    ...(sourceArchive ? { sourceArchive } : {}),
    ...(sourceChecksums ? { sourceChecksums } : {}),
    formatVersion: 1,
    license: 'CC BY-SA 3.0',
    licenseUrl: 'https://creativecommons.org/licenses/by-sa/3.0/',
    attribution:
      'Schema.org vocabulary data, copyright Schema.org contributors, licensed under Creative Commons Attribution-ShareAlike 3.0.',
    generatedAt: generatedAt ?? new Date().toISOString(),
    coverage: 'full',
    generator: 'scripts/generate-vocabulary.mjs',
    totalCurrentTypes: Object.keys(types).length,
    totalCurrentProperties: Object.keys(properties).length,
    totalEnumerationTypes: Object.keys(sortedEnumerations).length,
    totalEnumerationValues,
    totalRetiredTerms: retiredTypes.length + retiredProperties.length,
    unsupportedSourceTerms,
    externalParentReferences,
  };
  return { data, metadata };
}

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith('--')) continue;
    const key = arg.slice(2);
    const value = argv[i + 1];
    if (value === undefined || value.startsWith('--')) {
      out[key] = true; // boolean flag (e.g. --verify)
      continue;
    }
    out[key] = value;
    i += 1;
  }
  return out;
}

/**
 * Verify that an already-generated registry matches the pinned sources exactly.
 * Returns a list of problems; an empty list means the registry is in sync.
 */
export function verifyRegistry({ current, all, registryData, registryMetadata }) {
  const problems = [];
  if (!registryData || !registryMetadata) {
    problems.push('registry data or metadata is missing');
    return problems;
  }
  const { data, metadata } = buildRegistry({
    current,
    all,
    version: registryMetadata.version,
    releaseDate: registryMetadata.releaseDate,
    source: registryMetadata.source,
    sourceArchive: registryMetadata.sourceArchive,
    sourceChecksums: registryMetadata.sourceChecksums,
    generatedAt: registryMetadata.generatedAt,
  });

  if (JSON.stringify(data) !== JSON.stringify(registryData)) {
    problems.push('registry-data.json does not match the pinned sources');
  }
  const comparable = { ...metadata };
  for (const key of Object.keys(comparable)) {
    if (JSON.stringify(comparable[key]) !== JSON.stringify(registryMetadata[key])) {
      problems.push(`registry-metadata.json field "${key}" does not match (${JSON.stringify(registryMetadata[key])} != ${JSON.stringify(comparable[key])})`);
    }
  }
  if (metadata.coverage !== 'full') problems.push('coverage is not "full"');
  if (metadata.unsupportedSourceTerms > 0) {
    problems.push(`${metadata.unsupportedSourceTerms} source term(s) were unsupported`);
  }
  return problems;
}

function main(argv) {
  const args = parseArgs(argv);
  for (const required of ['current', 'version', 'release-date']) {
    if (!args[required]) throw new Error(`Missing required --${required}`);
  }

  const current = parseVocabularyJsonLd(readFileSync(args.current, 'utf8'), args.current);
  const all = args.all ? parseVocabularyJsonLd(readFileSync(args.all, 'utf8'), args.all) : null;
  const outDir = args['out-dir'] ? resolve(args['out-dir']) : DEFAULT_OUT_DIR;

  if (args.verify) {
    const registryData = JSON.parse(readFileSync(join(outDir, 'registry-data.json'), 'utf8'));
    const registryMetadata = JSON.parse(readFileSync(join(outDir, 'registry-metadata.json'), 'utf8'));
    const problems = verifyRegistry({ current, all, registryData, registryMetadata });
    if (problems.length > 0) {
      for (const p of problems) process.stderr.write(`verify: ${p}\n`);
      throw new Error(`registry verification failed (${problems.length} problem(s))`);
    }
    process.stdout.write(
      `Verified Schema.org ${registryMetadata.version} registry against pinned sources: ` +
        `${registryMetadata.totalCurrentTypes} types, ${registryMetadata.totalCurrentProperties} properties, ` +
        `${registryMetadata.totalEnumerationTypes} enumeration types, ${registryMetadata.totalEnumerationValues} enumeration values. ` +
        `Coverage: ${registryMetadata.coverage}.\n`
    );
    return;
  }

  const { data, metadata } = buildRegistry({
    current,
    all,
    version: args.version,
    releaseDate: args['release-date'],
    source: args.source ?? 'https://schema.org/version/latest',
    sourceArchive: args['source-archive'],
    sourceChecksums: args['source-checksums-file']
      ? JSON.parse(readFileSync(args['source-checksums-file'], 'utf8'))
      : args['source-checksums']
        ? JSON.parse(args['source-checksums'])
        : undefined,
    generatedAt: args['generated-at'],
  });

  writeFileSync(join(outDir, 'registry-data.json'), `${JSON.stringify(data, null, 2)}\n`);
  writeFileSync(join(outDir, 'registry-metadata.json'), `${JSON.stringify(metadata, null, 2)}\n`);
  process.stdout.write(
    `Wrote Schema.org ${metadata.version} registry: ${metadata.totalCurrentTypes} types, ` +
      `${metadata.totalCurrentProperties} properties, ${metadata.totalEnumerationTypes} enumeration types, ` +
      `${metadata.totalEnumerationValues} enumeration values, ${metadata.totalRetiredTerms} retired terms. ` +
      `Coverage: ${metadata.coverage}.\n`
  );
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`generate-vocabulary: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
