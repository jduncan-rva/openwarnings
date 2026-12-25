import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  buildSearchIndex,
  extractArticleHtml,
  extractSections,
  makeSnippet,
  normalizePagePath,
  resolveSameOriginUrl,
  searchDocs,
  tokenize,
} from '../assets/js/docs-search.mjs';

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const DOCS_CSS_PATH = path.resolve(TEST_DIR, '../assets/css/docs.css');

const SAMPLE_PAGES = [
  {
    url: '/docs/',
    html: `
      <html>
        <head><title>Overview &amp; core concepts — OpenWarnings Docs</title></head>
        <body>
          <nav data-docs-nav><a href="/docs/maintainers/">secret-sidebar-word</a></nav>
          <article data-docs-content>
            <h1>Overview &amp; core concepts</h1>
            <p class="ow-lead">OpenWarnings defines calm, spoiler-free content warnings with honest provenance.</p>
            <h2 id="review-statuses">Review statuses</h2>
            <p>Works use has_warnings, verified_none, or unreviewed. Absence does not mean safe.</p>
            <h2 id="severity-levels">Severity levels</h2>
            <p>Four levels: graphic, moderate, minor, and unknown. Blood &amp; gore uses moderate or graphic.</p>
          </article>
          <footer><footer>ignored-footer-word</footer></footer>
        </body>
      </html>
    `,
  },
  {
    url: '/docs/integrators/',
    html: `
      <html>
        <head><title>App builders &amp; integrators — OpenWarnings Docs</title></head>
        <body>
          <article data-docs-content>
            <h1>App builders &amp; integrators</h1>
            <p class="ow-lead">Verify SHA-256 checksums before importing release artifacts.</p>
            <h2 id="matching-works">Matching works</h2>
            <p>Use the identifier cascade: isbn13, Open Library work ID, then match keys.</p>
            <h2 id="status-display">Status display</h2>
            <p>Never label an unreviewed book as safe. Render verified_none strictly scoped to the taxonomy.</p>
            <script>const secretScriptToken = "should-not-index";</script>
            <style>.hidden { content: "should-not-index-css"; }</style>
          </article>
        </body>
      </html>
    `,
  },
];

test('extractArticleHtml isolates article[data-docs-content] and ignores chrome', () => {
  const html = extractArticleHtml(SAMPLE_PAGES[0].html);
  assert.match(html, /Review statuses/);
  assert.doesNotMatch(html, /secret-sidebar-word/);
  assert.doesNotMatch(html, /ignored-footer-word/);
  assert.equal(extractArticleHtml('<div>no article here</div>'), '');
});

test('extractSections splits article into intro and per-h2 records with decoded entities and stripped tags', () => {
  const sections = extractSections(SAMPLE_PAGES[1].html, { url: '/docs/integrators' });
  assert.equal(sections.length, 3);

  assert.equal(sections[0].isIntro, true);
  assert.equal(sections[0].url, '/docs/integrators/');
  assert.equal(sections[0].pageTitle, 'App builders & integrators');
  assert.match(sections[0].text, /SHA-256 checksums/);

  assert.equal(sections[1].id, 'matching-works');
  assert.equal(sections[1].url, '/docs/integrators/#matching-works');
  assert.equal(sections[1].heading, 'Matching works');
  assert.match(sections[1].text, /isbn13/);

  assert.equal(sections[2].id, 'status-display');
  assert.equal(sections[2].url, '/docs/integrators/#status-display');
  assert.doesNotMatch(sections[2].text, /should-not-index/);
});

test('searchDocs indexes sections, normalizes punctuation/ampersands, and supports prefix matching', () => {
  const index = buildSearchIndex(SAMPLE_PAGES);

  assert.deepEqual(searchDocs(index, ''), []);
  assert.deepEqual(searchDocs(index, '   '), []);
  assert.deepEqual(searchDocs(index, 'secret-sidebar-word'), []);
  assert.deepEqual(searchDocs(index, 'zzzznonexistent'), []);

  const severity = searchDocs(index, 'blood & gore');
  assert.equal(severity.length, 1);
  assert.equal(severity[0].url, '/docs/#severity-levels');

  const prefix = searchDocs(index, 'verif');
  assert.ok(prefix.some((hit) => hit.url === '/docs/#review-statuses'));
  assert.ok(prefix.some((hit) => hit.url === '/docs/integrators/#status-display'));
  assert.ok(prefix.some((hit) => hit.url === '/docs/integrators/'));

  const tokens = tokenize('verified_none & isbn-13');
  assert.deepEqual(tokens, ['verified', 'none', 'and', 'isbn', '13']);
});

test('searchDocs ranks heading matches above body-only matches and enforces multi-token AND', () => {
  const index = buildSearchIndex([
    {
      url: '/docs/a/',
      html: `
        <article data-docs-content>
          <h1>Guide A</h1>
          <h2 id="other">Other topic</h2>
          <p>This paragraph mentions taxonomy rollups once in body text.</p>
        </article>
      `,
    },
    {
      url: '/docs/b/',
      html: `
        <article data-docs-content>
          <h1>Guide B</h1>
          <h2 id="taxonomy-rollups">Taxonomy rollups</h2>
          <p>How parent relationships work.</p>
        </article>
      `,
    },
  ]);

  const ranked = searchDocs(index, 'taxonomy rollups');
  assert.equal(ranked.length, 2);
  assert.equal(ranked[0].url, '/docs/b/#taxonomy-rollups');
  assert.equal(ranked[1].url, '/docs/a/#other');
  assert.ok(ranked[0].score > ranked[1].score);

  assert.deepEqual(searchDocs(index, 'taxonomy nonexistent'), []);
});

test('makeSnippet centers excerpt around the matched token', () => {
  const longText = 'Alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho sigma tau upsilon phi chi psi omega verified_none appears right here near the end of this sample paragraph.';
  const snippet = makeSnippet(longText, ['verified'], 70);
  assert.ok(snippet.includes('verified_none'));
  assert.ok(snippet.startsWith('…'));
  assert.ok(snippet.length <= 80);
});

test('normalizePagePath and resolveSameOriginUrl enforce canonical paths and same-origin fetches', () => {
  assert.equal(normalizePagePath('/docs'), '/docs/');
  assert.equal(normalizePagePath('/docs/'), '/docs/');
  assert.equal(normalizePagePath('/docs/readers/index.html'), '/docs/readers/');
  assert.equal(normalizePagePath('/docs/readers#top'), '/docs/readers/');

  assert.equal(
    resolveSameOriginUrl('/docs/readers/', 'https://openwarnings.cc/docs/'),
    'https://openwarnings.cc/docs/readers/'
  );
  assert.throws(
    () => resolveSameOriginUrl('https://evil.example/docs/', 'https://openwarnings.cc/docs/'),
    /Cross-origin/
  );
  assert.throws(
    () => resolveSameOriginUrl('javascript:alert(1)', 'https://openwarnings.cc/docs/'),
    /protocol/
  );
});

test('docs.css uses --ow-* tokens with no hard-coded colors', () => {
  const css = fs.readFileSync(DOCS_CSS_PATH, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}\b/);
  assert.doesNotMatch(css, /\brgba?\s*\(/i);
  assert.doesNotMatch(css, /\bhsla?\s*\(/i);
  assert.doesNotMatch(css, /(?<![a-zA-Z0-9_-])(?:black|white)(?![a-zA-Z0-9_-])/i);
  assert.match(css, /var\(--ow-/);
});
