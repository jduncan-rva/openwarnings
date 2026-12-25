import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const SITE_DIR = path.resolve(TEST_DIR, '..');
const REPO_ROOT = path.resolve(SITE_DIR, '..');

const ROOT_DOCS = ['README.md', 'SPEC.md', 'USAGE.md', 'CONTRIBUTING.md', 'BRAND.md'];
const SITE_SKIP_ROOT_DIRS = new Set(['test', 'scripts', 'node_modules', '.git']);
const TEXT_EXTS = new Set(['.html', '.htm', '.md', '.txt', '.xml', '.js', '.mjs', '.css', '.json', '.svg']);

const OW_URL_RE = /https:\/\/openwarnings\.cc(\/[^\s"'<>)\]`]*)/g;
const GH_BLOB_RE = /https:\/\/github\.com\/jduncan-rva\/openwarnings\/blob\/main\/([^\s"'<>)\]`#]+)/g;
const ID_ATTR_RE = /\bid\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi;

function walkSiteTextFiles(dir = SITE_DIR, results = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (dir === SITE_DIR && SITE_SKIP_ROOT_DIRS.has(entry.name)) continue;
      walkSiteTextFiles(full, results);
      continue;
    }
    if (!entry.isFile()) continue;
    if (!TEXT_EXTS.has(path.extname(entry.name).toLowerCase())) continue;
    results.push({ full, rel: path.relative(REPO_ROOT, full).split(path.sep).join('/') });
  }
  return results.sort((a, b) => a.rel.localeCompare(b.rel));
}

function collectSources() {
  const rootEntries = ROOT_DOCS.map((rel) => ({
    full: path.join(REPO_ROOT, rel),
    rel,
  }));
  return [...rootEntries, ...walkSiteTextFiles()];
}

function stripTrailingPunct(raw) {
  return raw.replace(/[.,;:!?]+$/, '');
}

function resolveSiteTarget(rawUrlPath) {
  const cleaned = stripTrailingPunct(rawUrlPath);
  const hashIdx = cleaned.indexOf('#');
  const beforeHash = hashIdx === -1 ? cleaned : cleaned.slice(0, hashIdx);
  const fragment = hashIdx === -1 ? '' : cleaned.slice(hashIdx + 1);
  const qIdx = beforeHash.indexOf('?');
  const pathOnly = qIdx === -1 ? beforeHash : beforeHash.slice(0, qIdx);

  const decodedPath = decodeURIComponent(pathOnly);
  const candidate = path.resolve(SITE_DIR, decodedPath.replace(/^\/+/, ''));
  const rel = path.relative(SITE_DIR, candidate);
  if (rel.startsWith('..') || path.isAbsolute(rel)) return null;

  if (!fs.existsSync(candidate)) return null;
  const stat = fs.statSync(candidate);
  const file = stat.isDirectory() ? path.join(candidate, 'index.html') : candidate;
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return null;

  return { file, fragment: fragment ? decodeURIComponent(fragment) : '' };
}

function extractIds(filePath, cache) {
  if (cache.has(filePath)) return cache.get(filePath);
  const html = fs.readFileSync(filePath, 'utf8');
  const ids = new Set();
  ID_ATTR_RE.lastIndex = 0;
  let match;
  while ((match = ID_ATTR_RE.exec(html)) !== null) {
    const id = (match[1] ?? match[2] ?? match[3] ?? '').trim();
    if (id) ids.add(id);
  }
  cache.set(filePath, ids);
  return ids;
}

test('every https://openwarnings.cc route in root docs and site/ resolves under site/', () => {
  const idsCache = new Map();
  const broken = [];

  for (const source of collectSources()) {
    const content = fs.readFileSync(source.full, 'utf8');
    OW_URL_RE.lastIndex = 0;
    let match;
    while ((match = OW_URL_RE.exec(content)) !== null) {
      const target = resolveSiteTarget(match[1]);
      if (!target) {
        broken.push(`${source.rel}: missing target for https://openwarnings.cc${stripTrailingPunct(match[1])}`);
        continue;
      }
      if (target.fragment && /\.(?:html?|svg)$/i.test(target.file)) {
        const ids = extractIds(target.file, idsCache);
        if (!ids.has(target.fragment)) {
          broken.push(`${source.rel}: missing anchor #${target.fragment} in https://openwarnings.cc${stripTrailingPunct(match[1])}`);
        }
      }
    }
  }

  assert.deepEqual(broken, []);
});

test('every GitHub blob/main link in root docs and site/ points to an existing repo file', () => {
  const broken = [];

  for (const source of collectSources()) {
    const content = fs.readFileSync(source.full, 'utf8');
    GH_BLOB_RE.lastIndex = 0;
    let match;
    while ((match = GH_BLOB_RE.exec(content)) !== null) {
      const relPath = decodeURIComponent(stripTrailingPunct(match[1]));
      const fullPath = path.resolve(REPO_ROOT, relPath);
      const relFromRoot = path.relative(REPO_ROOT, fullPath);
      if (relFromRoot.startsWith('..') || path.isAbsolute(relFromRoot) || !fs.existsSync(fullPath)) {
        broken.push(`${source.rel}: missing repo path for blob/main/${relPath}`);
      }
    }
  }

  assert.deepEqual(broken, []);
});

test('no blob/main/.github/ISSUE_TEMPLATE/ links remain in root docs or site/', () => {
  const stale = [];

  for (const source of collectSources()) {
    const content = fs.readFileSync(source.full, 'utf8');
    if (content.includes('blob/main/.github/ISSUE_TEMPLATE/')) {
      stale.push(source.rel);
    }
  }

  assert.deepEqual(stale, []);
});

test('all five root docs include canonical cross-references', () => {
  const expected = {
    'README.md': [
      'https://openwarnings.cc/',
      'https://openwarnings.cc/docs/',
      'https://openwarnings.cc/data/taxonomy.json',
      'https://openwarnings.cc/index.md',
      'https://openwarnings.cc/llms.txt',
      'https://contribute.openwarnings.cc',
      'https://onshelf.cc',
      'https://github.com/jduncan-rva/onshelf',
      'https://github.com/jduncan-rva/openwarnings/issues/new?template=submit-warning.yml',
      'https://github.com/jduncan-rva/openwarnings/issues/new?template=propose-taxonomy.yml',
    ],
    'SPEC.md': [
      'https://openwarnings.cc/',
      'https://openwarnings.cc/docs/',
      'https://openwarnings.cc/data/taxonomy.json',
      'https://contribute.openwarnings.cc',
      'https://onshelf.cc',
      'https://github.com/jduncan-rva/onshelf',
    ],
    'USAGE.md': [
      'https://openwarnings.cc/docs/integrators/',
      'https://openwarnings.cc/docs/maintainers/',
      'https://openwarnings.cc/data/taxonomy.json',
      'https://contribute.openwarnings.cc',
    ],
    'CONTRIBUTING.md': [
      'https://openwarnings.cc/docs/contributors/',
      'https://contribute.openwarnings.cc',
      'https://github.com/jduncan-rva/openwarnings/issues/new?template=submit-warning.yml',
      'https://github.com/jduncan-rva/openwarnings/issues/new?template=propose-taxonomy.yml',
      'node --test site/test/*.test.mjs && node site/scripts/validate.mjs',
    ],
    'BRAND.md': [
      'https://openwarnings.cc/',
      'https://openwarnings.cc/docs/',
      'https://onshelf.cc',
      'https://github.com/jduncan-rva/onshelf',
    ],
  };

  for (const [rel, needles] of Object.entries(expected)) {
    const content = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
    for (const needle of needles) {
      assert.ok(content.includes(needle), `${rel} missing canonical reference: ${needle}`);
    }
  }

  const usage = fs.readFileSync(path.join(REPO_ROOT, 'USAGE.md'), 'utf8');
  assert.ok(!usage.includes('https://<domain>'), 'USAGE.md must not contain https://<domain> placeholder');
});

test('aligned site links point to canonical destinations', () => {
  const indexHtml = fs.readFileSync(path.join(SITE_DIR, 'index.html'), 'utf8');
  assert.match(indexHtml, /<a class="ow-role-link" href="\/docs\/integrators\/">/);

  const docsIndex = fs.readFileSync(path.join(SITE_DIR, 'docs/index.html'), 'utf8');
  assert.ok(docsIndex.includes('<a href="https://onshelf.cc">OnShelf</a>'));

  const contributors = fs.readFileSync(path.join(SITE_DIR, 'docs/contributors/index.html'), 'utf8');
  assert.ok(contributors.includes('https://github.com/jduncan-rva/openwarnings/issues/new?template=submit-warning.yml'));
  assert.ok(contributors.includes('https://github.com/jduncan-rva/openwarnings/issues/new?template=propose-taxonomy.yml'));

  const maintainers = fs.readFileSync(path.join(SITE_DIR, 'docs/maintainers/index.html'), 'utf8');
  assert.ok(maintainers.includes('https://contribute.openwarnings.cc'));
});
