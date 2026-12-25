import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const SITE_DIR = path.resolve(TEST_DIR, '..');

const DOCS_ORDER = [
  { url: '/docs/', file: 'docs/index.html' },
  { url: '/docs/readers/', file: 'docs/readers/index.html' },
  { url: '/docs/authors/', file: 'docs/authors/index.html' },
  { url: '/docs/contributors/', file: 'docs/contributors/index.html' },
  { url: '/docs/integrators/', file: 'docs/integrators/index.html' },
  { url: '/docs/taxonomy/', file: 'docs/taxonomy/index.html' },
  { url: '/docs/maintainers/', file: 'docs/maintainers/index.html' },
];

const ID_ATTR_RE = /\bid\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i;
const HREF_ATTR_RE = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i;
const REL_ATTR_RE = /\brel\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i;

function readAttr(attrText, re) {
  const m = re.exec(attrText);
  return m ? (m[1] ?? m[2] ?? m[3] ?? '').trim() : null;
}

function extractElement(html, tag, attrMarker) {
  const openRe = new RegExp(`<${tag}\\b[^>]*\\b${attrMarker}\\b[^>]*>`, 'i');
  const openMatch = openRe.exec(html);
  if (!openMatch) return null;

  const tagRe = new RegExp(`<(\\/?)${tag}\\b[^>]*>`, 'gi');
  tagRe.lastIndex = openMatch.index + openMatch[0].length;
  let depth = 1;
  let match;
  while ((match = tagRe.exec(html)) !== null) {
    depth += match[1] === '/' ? -1 : 1;
    if (depth === 0) {
      const end = match.index + match[0].length;
      return {
        outer: html.slice(openMatch.index, end),
        inner: html.slice(openMatch.index + openMatch[0].length, match.index),
      };
    }
  }
  return null;
}

function normalizeMarkup(markup) {
  return markup.replace(/\s+/g, ' ').trim();
}

function extractLinks(html) {
  const links = [];
  const re = /<a\b([^>]*)>/gi;
  let match;
  while ((match = re.exec(html)) !== null) {
    links.push({
      href: readAttr(match[1], HREF_ATTR_RE),
      rel: readAttr(match[1], REL_ATTR_RE),
    });
  }
  return links;
}

test('all seven canonical docs pages exist with article[data-docs-content], h1, TOC, and search hooks', () => {
  for (const page of DOCS_ORDER) {
    const fullPath = path.join(SITE_DIR, page.file);
    assert.ok(fs.existsSync(fullPath), `missing docs page: ${page.file}`);
    const html = fs.readFileSync(fullPath, 'utf8');

    const articleMatches = html.match(/<article\b[^>]*\bdata-docs-content\b[^>]*>/gi) ?? [];
    assert.equal(articleMatches.length, 1, `${page.file} must have exactly one article[data-docs-content]`);

    const article = extractElement(html, 'article', 'data-docs-content');
    assert.ok(article, `${page.file} article[data-docs-content] must be properly closed`);
    assert.match(article.inner, /<h1\b[^>]*>[\s\S]+?<\/h1>/i, `${page.file} must contain an h1 inside article[data-docs-content]`);

    assert.match(html, /\bdata-docs-toc\b/, `${page.file} must include TOC container`);
    assert.match(html, /\bdata-docs-search\b/, `${page.file} must include search container`);
  }
});

test('all docs pages share identical nav[data-docs-nav] markup in the exact contract order', () => {
  let expectedNav = null;
  const expectedUrls = DOCS_ORDER.map((p) => p.url);

  for (const page of DOCS_ORDER) {
    const html = fs.readFileSync(path.join(SITE_DIR, page.file), 'utf8');
    const nav = extractElement(html, 'nav', 'data-docs-nav');
    assert.ok(nav, `${page.file} missing nav[data-docs-nav]`);

    const normalized = normalizeMarkup(nav.outer);
    if (expectedNav === null) {
      expectedNav = normalized;
    } else {
      assert.equal(normalized, expectedNav, `${page.file} nav[data-docs-nav] differs from ${DOCS_ORDER[0].file}`);
    }

    const hrefs = extractLinks(nav.inner).map((l) => l.href);
    assert.deepEqual(hrefs, expectedUrls, `${page.file} sidebar order mismatch`);
  }
});

test('prev/next pager links match canonical order on every docs page', () => {
  for (let i = 0; i < DOCS_ORDER.length; i += 1) {
    const page = DOCS_ORDER[i];
    const html = fs.readFileSync(path.join(SITE_DIR, page.file), 'utf8');
    const pager = extractElement(html, 'nav', 'data-docs-pager');
    assert.ok(pager, `${page.file} missing nav[data-docs-pager]`);

    const links = extractLinks(pager.inner);
    const prev = links.find((l) => l.rel === 'prev') ?? null;
    const next = links.find((l) => l.rel === 'next') ?? null;

    if (i === 0) {
      assert.equal(prev, null, `${page.file} must not have a prev pager link`);
    } else {
      assert.ok(prev, `${page.file} missing prev pager link`);
      assert.equal(prev.href, DOCS_ORDER[i - 1].url, `${page.file} prev pager link mismatch`);
    }

    if (i === DOCS_ORDER.length - 1) {
      assert.equal(next, null, `${page.file} must not have a next pager link`);
    } else {
      assert.ok(next, `${page.file} missing next pager link`);
      assert.equal(next.href, DOCS_ORDER[i + 1].url, `${page.file} next pager link mismatch`);
    }
  }
});

test('every h2 inside article[data-docs-content] has a unique non-empty id', () => {
  for (const page of DOCS_ORDER) {
    const html = fs.readFileSync(path.join(SITE_DIR, page.file), 'utf8');
    const article = extractElement(html, 'article', 'data-docs-content');
    assert.ok(article, `${page.file} missing article[data-docs-content]`);

    const seen = new Set();
    const h2Re = /<h2\b([^>]*)>/gi;
    let match;
    while ((match = h2Re.exec(article.inner)) !== null) {
      const id = readAttr(match[1], ID_ATTR_RE);
      assert.ok(id, `${page.file} has an h2 without a non-empty id`);
      assert.ok(!seen.has(id), `${page.file} has duplicate h2 id "${id}"`);
      seen.add(id);
    }

    const h3Re = /<h3\b([^>]*)>/gi;
    while ((match = h3Re.exec(article.inner)) !== null) {
      const id = readAttr(match[1], ID_ATTR_RE);
      if (id) {
        assert.ok(!seen.has(id), `${page.file} has duplicate heading id "${id}"`);
        seen.add(id);
      }
    }
  }
});

test('sitemap.xml and llms.txt include all seven canonical docs URLs', () => {
  const sitemap = fs.readFileSync(path.join(SITE_DIR, 'sitemap.xml'), 'utf8');
  const llms = fs.readFileSync(path.join(SITE_DIR, 'llms.txt'), 'utf8');

  for (const page of DOCS_ORDER) {
    const fullUrl = `https://openwarnings.cc${page.url}`;
    assert.ok(sitemap.includes(`<loc>${fullUrl}</loc>`), `sitemap.xml missing ${fullUrl}`);
    assert.ok(llms.includes(fullUrl), `llms.txt missing ${fullUrl}`);
  }
});
