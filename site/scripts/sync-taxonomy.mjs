#!/usr/bin/env node
// Syncs taxonomy/taxonomy.yaml into site/data/taxonomy.json.
//
// Usage:
//   node site/scripts/sync-taxonomy.mjs           # write site/data/taxonomy.json
//   node site/scripts/sync-taxonomy.mjs --check   # exit 1 if the JSON is stale
//
// Parses the minimal YAML subset used by taxonomy.yaml (no dependencies, no
// worker/ or Go CLI involvement). Scalars are plain or double-quoted; lists are
// block lists of maps or inline flow lists of scalars.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, '..', '..');
export const DEFAULT_YAML = join(REPO_ROOT, 'taxonomy', 'taxonomy.yaml');
export const DEFAULT_JSON = join(REPO_ROOT, 'site', 'data', 'taxonomy.json');

function fail(lineNo, message) {
  throw new Error(`taxonomy.yaml line ${lineNo}: ${message}`);
}

// Index of a '#' that starts a comment (outside double quotes), or -1.
function commentIndex(line) {
  let inQuote = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (inQuote) {
      if (c === '\\') i++;
      else if (c === '"') inQuote = false;
    } else if (c === '"') {
      inQuote = true;
    } else if (c === '#' && (i === 0 || /\s/.test(line[i - 1]))) {
      return i;
    }
  }
  return -1;
}

// Split a flow-list body on commas that sit outside double quotes.
function splitFlow(body) {
  const parts = [];
  let cur = '';
  let inQuote = false;
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (inQuote) {
      cur += c;
      if (c === '\\' && i + 1 < body.length) cur += body[++i];
      else if (c === '"') inQuote = false;
    } else if (c === ',') {
      parts.push(cur);
      cur = '';
    } else {
      if (c === '"') inQuote = true;
      cur += c;
    }
  }
  parts.push(cur);
  return parts.map((p) => p.trim()).filter((p) => p !== '');
}

function parseScalar(raw, lineNo) {
  const value = raw.trim();
  if (value.startsWith('"')) {
    try {
      return JSON.parse(value);
    } catch {
      fail(lineNo, `malformed quoted string ${value}`);
    }
  }
  if (value.startsWith('[')) {
    if (!value.endsWith(']')) fail(lineNo, `unterminated flow list ${value}`);
    return splitFlow(value.slice(1, -1)).map((item) => parseScalar(item, lineNo));
  }
  if (/^['&*{|>!%@`]/.test(value)) fail(lineNo, `unsupported YAML syntax: ${value}`);
  return value;
}

function splitKey(body, lineNo) {
  const match = /^([A-Za-z_][\w-]*):(?:\s+(.*))?$/.exec(body);
  if (!match) fail(lineNo, `expected "key: value", got: ${body}`);
  return [match[1], (match[2] ?? '').trim()];
}

// Parses the taxonomy.yaml subset into plain JS. Top-level keys are scalars or
// block lists; list items are flat maps of scalar or flow-list values.
export function parseTaxonomyYaml(text) {
  const root = {};
  let list = null;
  let item = null;
  text.split(/\r?\n/).forEach((raw, index) => {
    const lineNo = index + 1;
    const ci = commentIndex(raw);
    const line = (ci === -1 ? raw : raw.slice(0, ci)).trimEnd();
    if (line.trim() === '') return;
    const indent = line.length - line.trimStart().length;
    const body = line.trim();

    if (indent === 0) {
      const [key, value] = splitKey(body, lineNo);
      list = value === '' ? (root[key] = []) : null;
      if (list === null) root[key] = parseScalar(value, lineNo);
      item = null;
      return;
    }

    let kv = body;
    if (body === '-' || body.startsWith('- ')) {
      if (!list) fail(lineNo, 'list item outside a top-level list');
      item = {};
      list.push(item);
      kv = body.slice(1).trim();
    }
    if (!item) fail(lineNo, 'expected a list item');
    const [key, value] = splitKey(kv, lineNo);
    if (value === '') fail(lineNo, `empty value for ${key}`);
    item[key] = parseScalar(value, lineNo);
  });
  return root;
}

function requireStrings(entry, fields, where) {
  for (const field of fields) {
    if (typeof entry[field] !== 'string' || entry[field] === '') {
      throw new Error(`${where}: missing ${field}`);
    }
  }
}

function requireAliases(aliases, where) {
  if (aliases === undefined) return [];
  if (!Array.isArray(aliases)) throw new Error(`${where}: aliases must be a list`);
  return aliases;
}

// Builds the exact JSON text that site/data/taxonomy.json must contain.
export function buildTaxonomy(text) {
  const doc = parseTaxonomyYaml(text);
  requireStrings(doc, ['version'], 'taxonomy');

  const domains = (doc.domains ?? []).map((d) => {
    requireStrings(d, ['id', 'label', 'description'], `domain ${d.id}`);
    return { id: d.id, label: d.label, description: d.description };
  });
  const domainIds = new Set(domains.map((d) => d.id));
  const warningIds = new Set((doc.warnings ?? []).map((w) => w.id));

  const warnings = (doc.warnings ?? []).map((w) => {
    const where = `warning ${w.id}`;
    requireStrings(w, ['id', 'domain', 'label', 'description'], where);
    if (!domainIds.has(w.domain)) throw new Error(`${where}: unknown domain ${w.domain}`);
    const out = {
      id: w.id,
      domain: w.domain,
      label: w.label,
      description: w.description,
      aliases: requireAliases(w.aliases, where),
    };
    if (w.parent !== undefined) {
      if (!warningIds.has(w.parent)) throw new Error(`${where}: unknown parent ${w.parent}`);
      out.parent = w.parent;
    }
    if (w.media_types !== undefined) out.media_types = w.media_types;
    return out;
  });

  return `${JSON.stringify({ version: doc.version, domains, warnings }, null, 2)}\n`;
}

// Writes the JSON, or with check=true compares it byte-for-byte without writing.
export function syncTaxonomy({ yamlPath = DEFAULT_YAML, jsonPath = DEFAULT_JSON, check = false } = {}) {
  const expected = buildTaxonomy(readFileSync(yamlPath, 'utf8'));
  if (check) {
    let actual = null;
    try {
      actual = readFileSync(jsonPath, 'utf8');
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
    }
    if (actual !== expected) {
      return {
        ok: false,
        message: `${jsonPath} is out of date with ${yamlPath}; run: node site/scripts/sync-taxonomy.mjs`,
      };
    }
    return { ok: true, message: `${jsonPath} is up to date` };
  }
  mkdirSync(dirname(jsonPath), { recursive: true });
  writeFileSync(jsonPath, expected);
  return { ok: true, message: `wrote ${jsonPath}` };
}

function main(argv) {
  const unknown = argv.filter((arg) => arg !== '--check');
  if (unknown.length > 0) throw new Error(`unknown argument: ${unknown[0]}`);
  const { ok, message } = syncTaxonomy({ check: argv.includes('--check') });
  (ok ? console.log : console.error)(message);
  process.exitCode = ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    main(process.argv.slice(2));
  } catch (err) {
    console.error(`sync-taxonomy: ${err.message}`);
    process.exitCode = 1;
  }
}
