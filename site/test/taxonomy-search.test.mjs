import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  buildTaxonomyIndex,
  getParentRollup,
  groupByDomain,
  resolveSameOriginUrl,
  searchTaxonomy,
} from '../assets/js/taxonomy-search.mjs';
import { mountExplorer } from '../assets/js/explorer.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');
const taxonomyJsonPath = path.join(repoRoot, 'site/data/taxonomy.json');
const taxonomyYamlPath = path.join(repoRoot, 'taxonomy/taxonomy.yaml');
const explorerCssPath = path.join(repoRoot, 'site/assets/css/explorer.css');
const GITHUB_YAML_URL = 'https://github.com/jduncan-rva/openwarnings/blob/main/taxonomy/taxonomy.yaml';

function unquoteYamlScalar(raw) {
  const trimmed = raw.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return JSON.parse(trimmed);
  }
  if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
    return JSON.parse(trimmed);
  }
  return trimmed;
}

function loadRealTaxonomy() {
  if (fs.existsSync(taxonomyJsonPath)) {
    return JSON.parse(fs.readFileSync(taxonomyJsonPath, 'utf8'));
  }

  const lines = fs.readFileSync(taxonomyYamlPath, 'utf8').split(/\r?\n/);
  const data = { version: '', domains: [], warnings: [] };
  let section = null;
  let current = null;

  for (const line of lines) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    if (line.startsWith('version:')) {
      data.version = unquoteYamlScalar(line.slice('version:'.length));
      continue;
    }
    if (line === 'domains:') {
      section = 'domains';
      current = null;
      continue;
    }
    if (line === 'warnings:') {
      section = 'warnings';
      current = null;
      continue;
    }
    const itemStart = line.match(/^  - id:\s*(.+)$/);
    if (itemStart && section) {
      current = { id: unquoteYamlScalar(itemStart[1]) };
      data[section].push(current);
      continue;
    }
    const field = line.match(/^    ([a-z_]+):\s*(.+)$/);
    if (field && current) {
      current[field[1]] = unquoteYamlScalar(field[2]);
    }
  }

  return data;
}

function createFakeElement(tag) {
  const node = {
    tagName: tag.toUpperCase(),
    className: '',
    textContent: '',
    dataset: {},
    attributes: {},
    children: [],
    listeners: {},
    open: false,
    hidden: false,
    tabIndex: 0,
    href: '',
    type: '',
    value: '',
    placeholder: '',
    htmlFor: '',
    id: '',
    get childNodes() {
      return this.children;
    },
    setAttribute(name, value) {
      this.attributes[name] = String(value);
    },
    getAttribute(name) {
      return this.attributes[name] ?? null;
    },
    append(...items) {
      for (const item of items) {
        if (typeof item === 'string') {
          this.children.push({ tagName: '#TEXT', textContent: item, children: [] });
        } else {
          this.children.push(item);
        }
      }
    },
    replaceChildren(...items) {
      this.children = [];
      this.append(...items);
    },
    addEventListener(type, fn) {
      (this.listeners[type] ??= []).push(fn);
    },
    classList: {
      classes: new Set(),
      add(name) { this.classes.add(name); },
      contains(name) { return this.classes.has(name); },
    },
    focus() {},
    scrollIntoView() {},
    querySelector(selector) {
      const match = selector.match(/^\[data-warning-id="(.+)"\]$/);
      if (!match) return null;
      return findNodes(this, (n) => n.dataset?.warningId === match[1])[0] ?? null;
    },
  };
  return node;
}

function findNodes(root, predicate, out = []) {
  if (!root || typeof root !== 'object') return out;
  if (predicate(root)) out.push(root);
  for (const child of root.children ?? []) {
    findNodes(child, predicate, out);
  }
  return out;
}

function withFakeDocument(fn) {
  const prevDocument = globalThis.document;
  globalThis.document = {
    readyState: 'complete',
    createElement: createFakeElement,
    querySelectorAll: () => [],
    addEventListener: () => {},
  };
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      if (prevDocument === undefined) delete globalThis.document;
      else globalThis.document = prevDocument;
    });
}

const realTaxonomy = loadRealTaxonomy();
const realIndex = buildTaxonomyIndex(realTaxonomy);

test('domain grouping yields 12 domains covering all warnings', () => {
  const groups = groupByDomain(realIndex);
  assert.equal(groups.length, 12);
  const total = groups.reduce((sum, g) => sum + g.count, 0);
  assert.equal(total, realTaxonomy.warnings.length);
  assert.equal(total, 193);
  for (const group of groups) {
    assert.ok(group.id);
    assert.ok(group.label);
    assert.ok(group.count > 0);
    assert.equal(group.warnings.length, group.count);
  }
});

test('"dog dies" resolves to animals.dog-death with parent animals.death', () => {
  const res = searchTaxonomy(realIndex, 'dog dies');
  assert.ok(res.total >= 1);
  assert.equal(res.results[0].id, 'animals.dog-death');
  assert.equal(res.results[0].parent, 'animals.death');
  assert.deepEqual(res.results[0].parentRef, {
    id: 'animals.death',
    label: 'Animal death',
  });
  assert.equal(res.results[0].matchedAlias, 'dog dies');

  const rollup = getParentRollup(realIndex, 'animals.dog-death');
  assert.deepEqual(rollup, [{ id: 'animals.death', label: 'Animal death' }]);
});

test('spiders query resolves to the spider phobia warning', () => {
  for (const query of ['spiders', 'Spiders', 'arachnophobia']) {
    const res = searchTaxonomy(realIndex, query);
    assert.ok(res.total >= 1, `expected match for "${query}"`);
    assert.equal(res.results[0].id, 'disasters-phobias.arachnids-insects');
    assert.equal(res.results[0].domain, 'disasters-phobias');
  }
});

test('exact ID, ampersand normalization, empty query, no-match, and alias-less warnings work cleanly', () => {
  const exact = searchTaxonomy(realIndex, 'animals.death');
  assert.equal(exact.results[0].id, 'animals.death');
  assert.ok(exact.results[0].children.some((c) => c.id === 'animals.dog-death'));

  const amp = searchTaxonomy(realIndex, 'blood & gore');
  assert.equal(amp.results[0].id, 'violence.blood-gore');

  const blank = searchTaxonomy(realIndex, '   ');
  assert.equal(blank.query, '');
  assert.equal(blank.results.length, 0);
  assert.equal(blank.groups.length, 12);

  const missing = searchTaxonomy(realIndex, 'zzzznonexistentterm');
  assert.equal(missing.total, 0);
  assert.deepEqual(missing.results, []);
  assert.deepEqual(missing.groups, []);

  const aliasLess = searchTaxonomy(realIndex, 'physical abuse');
  assert.equal(aliasLess.results[0].id, 'abuse.physical');
  assert.deepEqual(aliasLess.results[0].parentRef, {
    id: 'abuse.general',
    label: 'Abuse',
  });
});

test('getParentRollup guards against parent cycles and buildTaxonomyIndex rejects invalid data', () => {
  const cyclic = buildTaxonomyIndex({
    domains: [{ id: 'd', label: 'D', description: '' }],
    warnings: [
      { id: 'd.a', domain: 'd', parent: 'd.b', label: 'A', description: '' },
      { id: 'd.b', domain: 'd', parent: 'd.a', label: 'B', description: '' },
    ],
  });
  assert.deepEqual(getParentRollup(cyclic, 'd.a'), [{ id: 'd.b', label: 'B' }]);

  assert.throws(() => buildTaxonomyIndex(null), TypeError);
  assert.throws(() => buildTaxonomyIndex({ domains: [] }), TypeError);
});

test('resolveSameOriginUrl allows same-origin paths and blocks external or unsafe URLs', () => {
  assert.equal(
    resolveSameOriginUrl('/data/taxonomy.json', 'https://openwarnings.cc/'),
    'https://openwarnings.cc/data/taxonomy.json'
  );
  assert.equal(
    resolveSameOriginUrl('https://openwarnings.cc/data/taxonomy.json', 'https://openwarnings.cc/docs/'),
    'https://openwarnings.cc/data/taxonomy.json'
  );
  assert.throws(
    () => resolveSameOriginUrl('https://evil.example/taxonomy.json', 'https://openwarnings.cc/'),
    /Cross-origin/
  );
  assert.throws(
    () => resolveSameOriginUrl('javascript:alert(1)', 'https://openwarnings.cc/'),
    /protocol/
  );
  assert.throws(
    () => resolveSameOriginUrl('data:application/json,{}', 'https://openwarnings.cc/'),
    /protocol/
  );
});

test('mountExplorer fetches same-origin only and mounts 12 domains', async () => {
  await withFakeDocument(async () => {
    const container = createFakeElement('div');
    container.setAttribute('data-src', '/data/taxonomy.json');

    const calls = [];
    const fetchStub = async (url, init) => {
      calls.push({ url, init });
      return {
        ok: true,
        status: 200,
        json: async () => realTaxonomy,
      };
    };

    const outcome = await mountExplorer(container, {
      baseUrl: 'https://openwarnings.cc/',
      fetch: fetchStub,
    });

    assert.equal(outcome.status, 'ready');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'https://openwarnings.cc/data/taxonomy.json');
    assert.equal(calls[0].init.credentials, 'same-origin');

    const domainPanels = findNodes(container, (n) => n.tagName === 'DETAILS' && n.className === 'ow-explorer-domain');
    assert.equal(domainPanels.length, 12);

    const statusNode = findNodes(container, (n) => n.className === 'ow-explorer-status')[0];
    assert.ok(statusNode);
    assert.equal(statusNode.getAttribute('aria-live'), 'polite');
    assert.match(statusNode.textContent, /12 domains/);
    assert.match(statusNode.textContent, /193 warnings/);

    const searchInput = findNodes(container, (n) => n.tagName === 'INPUT')[0];
    const labelNode = findNodes(container, (n) => n.tagName === 'LABEL')[0];
    assert.ok(searchInput && labelNode);
    assert.equal(labelNode.htmlFor, searchInput.id);

    searchInput.value = 'dog dies';
    for (const listener of searchInput.listeners.input ?? []) listener();
    assert.match(statusNode.textContent, /matching “dog dies”/);
    const dogItem = findNodes(container, (n) => n.dataset?.warningId === 'animals.dog-death')[0];
    assert.ok(dogItem);
    const parentBtn = findNodes(dogItem, (n) => n.className === 'ow-explorer-parent-link')[0];
    assert.equal(parentBtn.textContent, 'animals.death');
  });
});

test('mountExplorer rejects cross-origin data-src without fetching and renders GitHub fallback', async () => {
  await withFakeDocument(async () => {
    const container = createFakeElement('div');
    container.setAttribute('data-src', 'https://cdn.example.com/taxonomy.json');

    let fetched = false;
    const outcome = await mountExplorer(container, {
      baseUrl: 'https://openwarnings.cc/',
      fetch: async () => {
        fetched = true;
        throw new Error('must not fetch external URL');
      },
    });

    assert.equal(outcome.status, 'error');
    assert.equal(fetched, false);
    const link = findNodes(container, (n) => n.tagName === 'A')[0];
    assert.ok(link);
    assert.equal(link.href, GITHUB_YAML_URL);
  });
});

test('mountExplorer renders honest fallback on HTTP failure, bad JSON, or invalid payload', async () => {
  const cases = [
    { name: 'http 500', fetch: async () => ({ ok: false, status: 500 }) },
    { name: 'bad json', fetch: async () => ({ ok: true, status: 200, json: async () => { throw new SyntaxError('Unexpected token'); } }) },
    { name: 'invalid shape', fetch: async () => ({ ok: true, status: 200, json: async () => ({ hello: 'world' }) }) },
  ];

  for (const tc of cases) {
    await withFakeDocument(async () => {
      const container = createFakeElement('div');
      const outcome = await mountExplorer(container, {
        baseUrl: 'https://openwarnings.cc/',
        fetch: tc.fetch,
      });
      assert.equal(outcome.status, 'error', tc.name);
      const fallback = findNodes(container, (n) => n.className === 'ow-explorer-fallback')[0];
      assert.ok(fallback, `${tc.name} should render fallback`);
      const link = findNodes(fallback, (n) => n.tagName === 'A')[0];
      assert.equal(link.href, GITHUB_YAML_URL, `${tc.name} should link to taxonomy.yaml`);
    });
  }
});

test('explorer.css uses --ow-* tokens with no hard-coded colors', () => {
  const css = fs.readFileSync(explorerCssPath, 'utf8');
  assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}\b/);
  assert.doesNotMatch(css, /\brgba?\s*\(/i);
  assert.doesNotMatch(css, /\bhsla?\s*\(/i);
  assert.match(css, /var\(--ow-/);
});
