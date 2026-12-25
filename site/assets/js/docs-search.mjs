/**
 * Pure client-side documentation indexing, parsing, and search ranking helpers.
 * Zero dependencies; importable in both Node and browser ES modules.
 */

const NAMED_ENTITIES = new Map([
  ['amp', '&'],
  ['lt', '<'],
  ['gt', '>'],
  ['quot', '"'],
  ['apos', "'"],
  ['nbsp', ' '],
  ['ndash', '–'],
  ['mdash', '—'],
  ['hellip', '…'],
  ['rsquo', '’'],
  ['lsquo', '‘'],
  ['rdquo', '”'],
  ['ldquo', '“'],
  ['middot', '·'],
  ['times', '×'],
  ['ne', '≠'],
]);

const ENTITY_RE = /&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g;
const ARTICLE_OPEN_RE = /<article\b[^>]*\bdata-docs-content\b[^>]*>/i;
const ARTICLE_TAG_RE = /<(\/?)article\b[^>]*>/gi;
const H1_RE = /<h1\b[^>]*>([\s\S]*?)<\/h1>/i;
const TITLE_RE = /<title\b[^>]*>([\s\S]*?)<\/title>/i;
const H2_RE = /<h2\b([^>]*)>([\s\S]*?)<\/h2>/gi;
const ID_ATTR_RE = /\bid\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i;

export function decodeHtmlEntities(input) {
  return String(input ?? '').replace(ENTITY_RE, (match, entity) => {
    if (entity.startsWith('#x') || entity.startsWith('#X')) {
      const code = Number.parseInt(entity.slice(2), 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    if (entity.startsWith('#')) {
      const code = Number.parseInt(entity.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    return NAMED_ENTITIES.get(entity.toLowerCase()) ?? match;
  });
}

export function stripHtml(html) {
  const cleaned = String(html ?? '')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<[^>]+>/g, ' ');
  return decodeHtmlEntities(cleaned).replace(/\s+/g, ' ').trim();
}

export function normalizeText(value) {
  return String(value ?? '')
    .toLowerCase()
    .replaceAll('&', ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function tokenize(value) {
  const normalized = normalizeText(value);
  return normalized ? normalized.split(' ') : [];
}

export function normalizePagePath(pathname) {
  let clean = String(pathname ?? '').split('#')[0].split('?')[0].trim();
  if (!clean) return '/';
  if (clean.endsWith('/index.html')) {
    clean = clean.slice(0, -'index.html'.length);
  }
  if (!clean.startsWith('/')) {
    clean = `/${clean}`;
  }
  if (!clean.endsWith('/')) {
    clean = `${clean}/`;
  }
  return clean;
}

export function resolveSameOriginUrl(src, baseUrl) {
  const raw = String(src ?? '').trim();
  if (!raw) {
    throw new Error('Documentation URL is empty.');
  }
  const base = new URL(baseUrl);
  const resolved = new URL(raw, base);
  if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') {
    throw new Error(`Unsupported documentation URL protocol: ${resolved.protocol}`);
  }
  if (resolved.origin !== base.origin) {
    throw new Error(`Cross-origin documentation URL rejected: ${resolved.origin}`);
  }
  return resolved.toString();
}

export function extractArticleHtml(html) {
  const source = String(html ?? '');
  const openMatch = ARTICLE_OPEN_RE.exec(source);
  if (!openMatch) return '';

  const contentStart = openMatch.index + openMatch[0].length;
  ARTICLE_TAG_RE.lastIndex = contentStart;
  let depth = 1;
  let match;
  while ((match = ARTICLE_TAG_RE.exec(source)) !== null) {
    depth += match[1] === '/' ? -1 : 1;
    if (depth === 0) {
      return source.slice(contentStart, match.index);
    }
  }
  return source.slice(contentStart);
}

function extractPageTitle(articleHtml, fullHtml, fallbackUrl) {
  const h1 = H1_RE.exec(articleHtml);
  if (h1) {
    const text = stripHtml(h1[1]);
    if (text) return text;
  }
  const title = TITLE_RE.exec(fullHtml);
  if (title) {
    const cleaned = stripHtml(title[1]).split(/\s+[—–-]\s+/)[0].trim();
    if (cleaned) return cleaned;
  }
  return fallbackUrl;
}

function parseIdAttr(attrText) {
  const match = ID_ATTR_RE.exec(attrText);
  return match ? decodeHtmlEntities(match[1] ?? match[2] ?? match[3] ?? '').trim() : '';
}

export function extractSections(html, options = {}) {
  const fullHtml = String(html ?? '');
  const pageUrl = normalizePagePath(options.url ?? '/docs/');
  const articleHtml = extractArticleHtml(fullHtml) || fullHtml;
  const pageTitle = options.pageTitle
    ? String(options.pageTitle).trim()
    : extractPageTitle(articleHtml, fullHtml, pageUrl);

  const headings = [];
  H2_RE.lastIndex = 0;
  let match;
  while ((match = H2_RE.exec(articleHtml)) !== null) {
    headings.push({
      start: match.index,
      end: match.index + match[0].length,
      id: parseIdAttr(match[1]),
      heading: stripHtml(match[2]),
    });
  }

  const sections = [];
  const introEnd = headings.length > 0 ? headings[0].start : articleHtml.length;
  const introRaw = articleHtml.slice(0, introEnd).replace(H1_RE, ' ');
  const introText = stripHtml(introRaw);

  if (pageTitle || introText) {
    sections.push({
      id: '',
      url: pageUrl,
      pageUrl,
      pageTitle,
      heading: pageTitle,
      text: introText,
      isIntro: true,
    });
  }

  for (let i = 0; i < headings.length; i += 1) {
    const current = headings[i];
    const bodyEnd = i + 1 < headings.length ? headings[i + 1].start : articleHtml.length;
    const text = stripHtml(articleHtml.slice(current.end, bodyEnd));
    const url = current.id ? `${pageUrl}#${encodeURIComponent(current.id)}` : pageUrl;
    sections.push({
      id: current.id,
      url,
      pageUrl,
      pageTitle,
      heading: current.heading || pageTitle,
      text,
      isIntro: false,
    });
  }

  return sections;
}

function buildEntry(section) {
  const normTitle = normalizeText(section.pageTitle);
  const normHeading = normalizeText(section.heading);
  const normText = normalizeText(section.text);
  const titleWords = normTitle ? normTitle.split(' ') : [];
  const headingWords = normHeading ? normHeading.split(' ') : [];
  const textWords = normText ? normText.split(' ') : [];

  return {
    section,
    normTitle,
    normHeading,
    normText,
    titleWordSet: new Set(titleWords),
    headingWordSet: new Set(headingWords),
    textWords,
    textWordSet: new Set(textWords),
  };
}

export function buildSearchIndex(pagesOrSections) {
  const items = Array.isArray(pagesOrSections) ? pagesOrSections : [];
  const sections = [];
  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    if (typeof item.html === 'string') {
      sections.push(...extractSections(item.html, { url: item.url, pageTitle: item.pageTitle }));
    } else if (typeof item.pageUrl === 'string' || typeof item.url === 'string') {
      const pageUrl = normalizePagePath(item.pageUrl ?? item.url);
      sections.push({
        id: String(item.id ?? ''),
        url: String(item.url ?? pageUrl),
        pageUrl,
        pageTitle: String(item.pageTitle ?? ''),
        heading: String(item.heading ?? item.pageTitle ?? ''),
        text: String(item.text ?? ''),
        isIntro: Boolean(item.isIntro),
      });
    }
  }
  return {
    sections,
    entries: sections.map(buildEntry),
  };
}

function hasPrefix(words, token) {
  for (const word of words) {
    if (word.startsWith(token)) return true;
  }
  return false;
}

function scoreToken(entry, token) {
  let score = 0;
  let matched = false;

  if (entry.headingWordSet.has(token)) {
    score += 35;
    matched = true;
  } else if (hasPrefix(entry.headingWordSet, token)) {
    score += 20;
    matched = true;
  }

  if (entry.titleWordSet.has(token)) {
    score += 25;
    matched = true;
  } else if (hasPrefix(entry.titleWordSet, token)) {
    score += 14;
    matched = true;
  }

  if (entry.textWordSet.has(token)) {
    score += 10;
    matched = true;
    let count = 0;
    for (const word of entry.textWords) {
      if (word === token) count += 1;
    }
    score += Math.min(count - 1, 8);
  } else if (hasPrefix(entry.textWordSet, token)) {
    score += 5;
    matched = true;
  }

  return matched ? score : -1;
}

function scoreEntry(entry, normQuery, tokens) {
  let score = 0;
  for (const token of tokens) {
    const tokenScore = scoreToken(entry, token);
    if (tokenScore < 0) return -1;
    score += tokenScore;
  }

  if (normQuery.length > 1) {
    if (entry.normHeading.includes(normQuery)) score += 120;
    if (entry.normTitle.includes(normQuery)) score += 80;
    if (entry.normText.includes(normQuery)) score += 40;
  }

  if (entry.section.isIntro && tokens.some((t) => entry.titleWordSet.has(t))) {
    score += 6;
  }

  return score;
}

export function makeSnippet(text, tokens, maxLength = 150) {
  const clean = String(text ?? '').trim();
  if (!clean) return '';
  if (clean.length <= maxLength) return clean;

  const lower = clean.toLowerCase();
  let matchIndex = -1;
  for (const token of tokens) {
    const idx = lower.indexOf(token);
    if (idx !== -1 && (matchIndex === -1 || idx < matchIndex)) {
      matchIndex = idx;
    }
  }

  if (matchIndex === -1) {
    return `${clean.slice(0, maxLength).replace(/\s+\S*$/, '')}…`;
  }

  const contextBefore = Math.floor(maxLength * 0.35);
  let start = Math.max(0, matchIndex - contextBefore);
  if (start > 0) {
    const spaceIdx = clean.indexOf(' ', start);
    if (spaceIdx !== -1 && spaceIdx < matchIndex) start = spaceIdx + 1;
  }

  let end = Math.min(clean.length, start + maxLength);
  if (end < clean.length) {
    const spaceIdx = clean.lastIndexOf(' ', end);
    if (spaceIdx > start) end = spaceIdx;
  }

  const prefix = start > 0 ? '…' : '';
  const suffix = end < clean.length ? '…' : '';
  return `${prefix}${clean.slice(start, end).trim()}${suffix}`;
}

function compareResults(a, b) {
  if (b.score !== a.score) return b.score - a.score;
  if (a.isIntro !== b.isIntro) return a.isIntro ? -1 : 1;
  const pageCmp = a.pageTitle.localeCompare(b.pageTitle);
  if (pageCmp !== 0) return pageCmp;
  return a.heading.localeCompare(b.heading);
}

export function searchDocs(indexOrInput, rawQuery, options = {}) {
  const index = Array.isArray(indexOrInput) ? buildSearchIndex(indexOrInput) : indexOrInput;
  if (!index || !Array.isArray(index.entries)) return [];

  const normQuery = normalizeText(rawQuery);
  if (!normQuery) return [];

  const tokens = Array.from(new Set(tokenize(normQuery)));
  const limit = Number.isInteger(options.limit) && options.limit > 0 ? options.limit : 12;
  const hits = [];

  for (const entry of index.entries) {
    const score = scoreEntry(entry, normQuery, tokens);
    if (score < 0) continue;
    hits.push({
      id: entry.section.id,
      url: entry.section.url,
      pageUrl: entry.section.pageUrl,
      pageTitle: entry.section.pageTitle,
      heading: entry.section.heading,
      snippet: makeSnippet(entry.section.text, tokens),
      score,
      isIntro: entry.section.isIntro,
    });
  }

  hits.sort(compareResults);
  return hits.slice(0, limit);
}
