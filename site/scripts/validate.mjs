#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_SITE_DIR = path.resolve(SCRIPT_DIR, '..');
const REPO_ROOT = path.resolve(DEFAULT_SITE_DIR, '..');

const BINARY_EXTS = new Set([
  '.woff2', '.woff', '.ttf', '.otf', '.eot',
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif', '.ico', '.bmp',
  '.pdf', '.zip', '.gz', '.tar', '.mp3', '.mp4', '.webm',
]);

const SKIP_ROOT_DIRS = new Set(['test', 'scripts', 'node_modules', '.git']);
const LICENSE_NAME_RE = /(?:^|[-_.])(?:license|ofl|copying|notice)(?:[-_.]|$)/i;
const LICENSE_EXTS = new Set(['', '.txt', '.md']);

const EXTERNAL_URL_RE = /^(?:https?:)?\/\//i;
const IGNORED_SCHEME_RE = /^(?:mailto:|tel:|javascript:|data:|blob:|about:)/i;
const FONT_HOST_RE = /^https?:\/\/(?:fonts\.googleapis\.com|fonts\.gstatic\.com)(?:\/|$)|^\/\/(?:fonts\.googleapis\.com|fonts\.gstatic\.com)(?:\/|$)/i;
const CDN_HOST_RE = /^(?:https?:)?\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|esm\.sh|fonts\.googleapis\.com|fonts\.gstatic\.com)(?:\/|$)/i;

const PURE_HEX_RE = /(?<![0-9a-zA-Z_-])#(?:000|000000|000f|000000ff|fff|ffffff|ffff|ffffffff)(?![0-9a-zA-Z_-])/gi;
const RGB_FUNC_RE = /rgba?\(\s*([0-9.]+%?)\s*[,\s]\s*([0-9.]+%?)\s*[,\s]\s*([0-9.]+%?)(?:\s*[,/]\s*([0-9.]+%?))?\s*\)/gi;
const NAMED_BW_RE = /(?<![a-zA-Z0-9_-])(?:black|white)(?![a-zA-Z0-9_-])/gi;

const COLOR_ATTRS = new Set([
  'fill', 'stroke', 'color', 'bgcolor',
  'stop-color', 'flood-color', 'lighting-color',
]);

const LINK_ATTRS = new Map([
  ['a', ['href']],
  ['area', ['href']],
  ['link', ['href']],
  ['img', ['src']],
  ['script', ['src']],
  ['source', ['src']],
  ['iframe', ['src']],
  ['audio', ['src']],
  ['video', ['src', 'poster']],
  ['embed', ['src']],
  ['track', ['src']],
  ['object', ['data']],
]);

const LEAK_RULES = [
  { label: 'localhost', re: /\blocalhost\b/i },
  { label: '127.0.0.1', re: /\b127\.0\.0\.1\b/ },
  { label: 'RFC1918 IP', re: /\b10(?:\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}\b/ },
  { label: 'RFC1918 IP', re: /\b172\.(?:1[6-9]|2\d|3[01])(?:\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){2}\b/ },
  { label: 'RFC1918 IP', re: /\b192\.168(?:\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){2}\b/ },
  { label: '*.internal/*.local', re: /\b[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*\.(?:internal|local)\b/i },
  { label: 'duncanfamily.cc', re: /\bduncanfamily\.cc\b/i },
  { label: '/workspace', re: /(?<![a-zA-Z0-9:/._-])\/workspace(?:\/|\b)/ },
  { label: '/home/', re: /\/home\// },
  { label: 'file://', re: /\bfile:\/\//i },
];

const TAG_RE = /<(\/?)([a-zA-Z][a-zA-Z0-9:-]*)((?:"[^"]*"|'[^']*'|[^>"'])*)(\/?)>/g;
const ATTR_RE = /([a-zA-Z_:][a-zA-Z0-9_.:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
const CSS_IMPORT_RE = /@import\s+(?:url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s'"]+))\s*\)|"([^"]*)"|'([^']*)')/gi;
const CSS_URL_RE = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s'"]+))\s*\)/gi;
const CSS_DECL_RE = /(?:^|[;{])\s*([a-zA-Z-]+)\s*:\s*([^;{}]+)/g;
const RAW_BLOCK_RE = /<(script|style)\b((?:"[^"]*"|'[^']*'|[^>"'])*)>([\s\S]*?)<\/\1\s*>/gi;

function isLicenseFile(filename) {
  const ext = path.extname(filename).toLowerCase();
  return LICENSE_EXTS.has(ext) && LICENSE_NAME_RE.test(filename);
}

function lineAt(text, index) {
  let line = 1;
  for (let i = 0; i < index; i += 1) {
    if (text.charCodeAt(i) === 10) line += 1;
  }
  return line;
}

function blankPreservingNewlines(match) {
  return match.replace(/[^\n]/g, ' ');
}

function walkTextFiles(dir, rootDir = dir, results = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    const rel = path.relative(rootDir, full);
    if (entry.isDirectory()) {
      const top = rel.split(path.sep)[0];
      if (dir === rootDir && SKIP_ROOT_DIRS.has(top)) continue;
      if (entry.name === 'node_modules' || entry.name === '.git') continue;
      walkTextFiles(full, rootDir, results);
      continue;
    }
    if (!entry.isFile()) continue;
    if (BINARY_EXTS.has(path.extname(entry.name).toLowerCase())) continue;
    if (isLicenseFile(entry.name)) continue;
    results.push({ full, rel: rel.split(path.sep).join('/') });
  }
  return results.sort((a, b) => a.rel.localeCompare(b.rel));
}

function parseAttributes(attrText) {
  const attrs = {};
  ATTR_RE.lastIndex = 0;
  let m;
  while ((m = ATTR_RE.exec(attrText)) !== null) {
    const name = m[1].toLowerCase();
    attrs[name] = m[2] ?? m[3] ?? m[4] ?? '';
  }
  return attrs;
}

function extractHtmlIds(filePath, cache) {
  if (cache.has(filePath)) return cache.get(filePath);
  const raw = fs.readFileSync(filePath, 'utf8');
  const noComments = raw.replace(/<!--[\s\S]*?-->/g, blankPreservingNewlines);
  const noRaw = noComments.replace(RAW_BLOCK_RE, (full, tag, attrs) => `<${tag}${attrs}></${tag}>`);
  const ids = new Set();
  TAG_RE.lastIndex = 0;
  let m;
  while ((m = TAG_RE.exec(noRaw)) !== null) {
    if (m[1] === '/') continue;
    const attrs = parseAttributes(m[3]);
    if (attrs.id) ids.add(attrs.id);
  }
  cache.set(filePath, ids);
  return ids;
}

function parseRgbComponent(token) {
  const isPct = token.endsWith('%');
  const num = Number.parseFloat(token);
  if (Number.isNaN(num)) return null;
  return isPct ? (num / 100) * 255 : num;
}

function parseAlpha(token) {
  if (token === undefined) return 1;
  const isPct = token.endsWith('%');
  const num = Number.parseFloat(token);
  if (Number.isNaN(num)) return 1;
  return isPct ? num / 100 : num;
}

function isPureRgbMatch(rTok, gTok, bTok, aTok) {
  const alpha = parseAlpha(aTok);
  if (alpha <= 0) return false;
  const r = parseRgbComponent(rTok);
  const g = parseRgbComponent(gTok);
  const b = parseRgbComponent(bTok);
  if (r === null || g === null || b === null) return false;
  return (r === 0 && g === 0 && b === 0) || (r === 255 && g === 255 && b === 255);
}

function reportPureColorsInValue(relFile, value, line, ctx) {
  const stripped = value
    .replace(/url\([^)]*\)/gi, '')
    .replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, '');

  const hexMatches = stripped.match(PURE_HEX_RE);
  if (hexMatches) {
    for (const hex of hexMatches) {
      ctx.add(relFile, line, 'pure-color', `Disallowed pure black/white color: ${hex}`);
    }
  }

  RGB_FUNC_RE.lastIndex = 0;
  let m;
  while ((m = RGB_FUNC_RE.exec(stripped)) !== null) {
    if (isPureRgbMatch(m[1], m[2], m[3], m[4])) {
      ctx.add(relFile, line, 'pure-color', `Disallowed pure black/white color: ${m[0]}`);
    }
  }

  const namedMatches = stripped.match(NAMED_BW_RE);
  if (namedMatches) {
    for (const name of namedMatches) {
      ctx.add(relFile, line, 'pure-color', `Disallowed pure black/white color: ${name}`);
    }
  }
}

function checkInternalRef(relFile, rawRef, sourceFile, line, rule, ctx) {
  const ref = rawRef.trim();
  if (!ref || ref === '#' || IGNORED_SCHEME_RE.test(ref) || EXTERNAL_URL_RE.test(ref)) return;

  const hashIdx = ref.indexOf('#');
  const beforeHash = hashIdx === -1 ? ref : ref.slice(0, hashIdx);
  const fragment = hashIdx === -1 ? '' : ref.slice(hashIdx + 1);
  const qIdx = beforeHash.indexOf('?');
  const rawPath = qIdx === -1 ? beforeHash : beforeHash.slice(0, qIdx);

  let decodedPath = rawPath;
  let decodedFragment = fragment;
  try {
    decodedPath = decodeURIComponent(rawPath);
    decodedFragment = fragment ? decodeURIComponent(fragment) : '';
  } catch {
    ctx.add(relFile, line, rule, `Malformed URL encoding in "${ref}"`);
    return;
  }

  const target = resolveInternalPath(decodedPath, sourceFile, ctx.targetDir);
  if (!target) {
    ctx.add(relFile, line, rule, `Reference escapes site directory: "${ref}"`);
    return;
  }

  const finalTarget = resolveExistingFile(target);
  if (!finalTarget) {
    ctx.add(relFile, line, rule, `Missing target for "${ref}"`);
    return;
  }

  if (decodedFragment && isAnchorTargetExt(finalTarget)) {
    const ids = extractHtmlIds(finalTarget, ctx.idsCache);
    if (!ids.has(decodedFragment)) {
      ctx.add(relFile, line, 'broken-anchor', `Missing anchor "#${decodedFragment}" in "${ref}"`);
    }
  }
}

function resolveInternalPath(decodedPath, sourceFile, targetDir) {
  if (!decodedPath) return sourceFile;
  const candidate = decodedPath.startsWith('/')
    ? path.resolve(targetDir, decodedPath.slice(1))
    : path.resolve(path.dirname(sourceFile), decodedPath);
  const rel = path.relative(targetDir, candidate);
  if (rel.startsWith('..') || path.isAbsolute(rel)) return null;
  return candidate;
}

function resolveExistingFile(candidate) {
  if (!fs.existsSync(candidate)) return null;
  const stat = fs.statSync(candidate);
  if (!stat.isDirectory()) return candidate;
  const indexFile = path.join(candidate, 'index.html');
  return fs.existsSync(indexFile) && fs.statSync(indexFile).isFile() ? indexFile : null;
}

function isAnchorTargetExt(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  return ext === '.html' || ext === '.htm' || ext === '.svg';
}

function isExternalLinkDisallowed(attrs) {
  const href = (attrs.href ?? '').trim();
  if (!EXTERNAL_URL_RE.test(href)) return false;
  if (FONT_HOST_RE.test(href) || CDN_HOST_RE.test(href)) return true;
  const rels = (attrs.rel ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  if (rels.includes('stylesheet') || rels.includes('modulepreload')) return true;
  const asVal = (attrs.as ?? '').toLowerCase();
  return rels.includes('preload') && (asVal === 'style' || asVal === 'script' || asVal === 'font');
}

function checkCss(relFile, css, sourceFile, baseLine, ctx) {
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, blankPreservingNewlines);

  CSS_IMPORT_RE.lastIndex = 0;
  let m;
  while ((m = CSS_IMPORT_RE.exec(clean)) !== null) {
    const url = (m[1] ?? m[2] ?? m[3] ?? m[4] ?? m[5] ?? '').trim();
    const line = baseLine + lineAt(clean, m.index) - 1;
    if (EXTERNAL_URL_RE.test(url)) {
      ctx.add(relFile, line, 'external-cdn', `Disallowed external @import URL: ${url}`);
    } else if (url) {
      checkInternalRef(relFile, url, sourceFile, line, 'missing-asset', ctx);
    }
  }

  CSS_URL_RE.lastIndex = 0;
  while ((m = CSS_URL_RE.exec(clean)) !== null) {
    const url = (m[1] ?? m[2] ?? m[3] ?? '').trim();
    const line = baseLine + lineAt(clean, m.index) - 1;
    if (!url || url.startsWith('#') || IGNORED_SCHEME_RE.test(url)) continue;
    if (EXTERNAL_URL_RE.test(url)) {
      ctx.add(relFile, line, 'external-cdn', `Disallowed external CSS url(): ${url}`);
    } else {
      checkInternalRef(relFile, url, sourceFile, line, 'missing-asset', ctx);
    }
  }

  CSS_DECL_RE.lastIndex = 0;
  while ((m = CSS_DECL_RE.exec(clean)) !== null) {
    const propOffset = m.index + m[0].indexOf(m[1]);
    const line = baseLine + lineAt(clean, propOffset) - 1;
    reportPureColorsInValue(relFile, m[2], line, ctx);
  }
}

function checkTagColorsAndStyle(relFile, attrs, sourceFile, line, ctx) {
  if (attrs.style) {
    checkCss(relFile, attrs.style, sourceFile, line, ctx);
  }
  for (const attr of COLOR_ATTRS) {
    if (attrs[attr] !== undefined) {
      reportPureColorsInValue(relFile, attrs[attr], line, ctx);
    }
  }
}

function checkHtmlTag(relFile, tag, attrs, sourceFile, line, ctx) {
  if (tag === 'meta' && (attrs.name ?? '').toLowerCase() === 'theme-color' && attrs.content) {
    reportPureColorsInValue(relFile, attrs.content, line, ctx);
  }

  checkTagColorsAndStyle(relFile, attrs, sourceFile, line, ctx);

  if (tag === 'script' && attrs.src && EXTERNAL_URL_RE.test(attrs.src.trim())) {
    ctx.add(relFile, line, 'external-cdn', `Disallowed external script src: ${attrs.src.trim()}`);
  } else if (tag === 'link' && isExternalLinkDisallowed(attrs)) {
    ctx.add(relFile, line, 'external-cdn', `Disallowed external link href: ${attrs.href.trim()}`);
  }

  const refAttrs = LINK_ATTRS.get(tag);
  if (refAttrs) {
    const rule = tag === 'a' || tag === 'area' ? 'broken-link' : 'missing-asset';
    for (const attr of refAttrs) {
      if (attrs[attr]) checkInternalRef(relFile, attrs[attr], sourceFile, line, rule, ctx);
    }
  }

  if ((tag === 'img' || tag === 'source') && attrs.srcset) {
    for (const candidate of attrs.srcset.split(',')) {
      const url = candidate.trim().split(/\s+/)[0];
      if (url) checkInternalRef(relFile, url, sourceFile, line, 'missing-asset', ctx);
    }
  }
}

function checkHtmlOrSvg(relFile, raw, sourceFile, isSvg, ctx) {
  const noComments = raw.replace(/<!--[\s\S]*?-->/g, blankPreservingNewlines);
  const stripped = noComments.replace(RAW_BLOCK_RE, (full, tag, attrText, body, offset) => {
    const openLine = lineAt(noComments, offset);
    const attrs = parseAttributes(attrText);
    const lowerTag = tag.toLowerCase();
    checkHtmlTag(relFile, lowerTag, attrs, sourceFile, openLine, ctx);
    if (lowerTag === 'style') {
      const bodyOffset = full.indexOf('>') + 1;
      const bodyLine = lineAt(noComments, offset + bodyOffset);
      checkCss(relFile, body, sourceFile, bodyLine, ctx);
    }
    return blankPreservingNewlines(full);
  });

  TAG_RE.lastIndex = 0;
  let m;
  while ((m = TAG_RE.exec(stripped)) !== null) {
    if (m[1] === '/') continue;
    const tag = m[2].toLowerCase();
    const attrs = parseAttributes(m[3]);
    const line = lineAt(stripped, m.index);
    if (isSvg) {
      checkTagColorsAndStyle(relFile, attrs, sourceFile, line, ctx);
    } else {
      checkHtmlTag(relFile, tag, attrs, sourceFile, line, ctx);
    }
  }
}

function checkPrivateLeaks(relFile, raw, ctx) {
  const lines = raw.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const lineText = lines[i];
    for (const rule of LEAK_RULES) {
      const match = lineText.match(rule.re);
      if (match) {
        ctx.add(relFile, i + 1, 'private-leak', `Disallowed ${rule.label} reference: "${match[0]}"`);
      }
    }
  }
}

function checkTaxonomySync(targetDir, ctx) {
  const syncScript = path.join(targetDir, 'scripts', 'sync-taxonomy.mjs');
  const isDefault = path.resolve(targetDir) === DEFAULT_SITE_DIR;
  if (!fs.existsSync(syncScript)) {
    if (isDefault) {
      ctx.add('scripts/sync-taxonomy.mjs', 1, 'taxonomy-drift', 'Missing site/scripts/sync-taxonomy.mjs required for taxonomy drift check');
    }
    return;
  }

  const res = spawnSync(process.execPath, [syncScript, '--check'], {
    cwd: isDefault ? REPO_ROOT : targetDir,
    encoding: 'utf8',
  });
  if (res.error) {
    ctx.add('scripts/sync-taxonomy.mjs', 1, 'taxonomy-drift', `Failed to run sync-taxonomy.mjs --check: ${res.error.message}`);
    return;
  }
  if (res.status !== 0) {
    const detail = (res.stderr || res.stdout || `exit code ${res.status}`).trim().split(/\r?\n/)[0];
    ctx.add('scripts/sync-taxonomy.mjs', 1, 'taxonomy-drift', `Taxonomy drift check failed: ${detail}`);
  }
}

export function validateSite(targetDir) {
  const absDir = path.resolve(targetDir);
  if (!fs.existsSync(absDir) || !fs.statSync(absDir).isDirectory()) {
    return [{ file: absDir, line: 1, rule: 'io', message: `Directory not found: ${absDir}` }];
  }

  const findings = [];
  const ctx = {
    targetDir: absDir,
    idsCache: new Map(),
    add(file, line, rule, message) {
      findings.push({ file, line, rule, message });
    },
  };

  for (const { full, rel } of walkTextFiles(absDir)) {
    const raw = fs.readFileSync(full, 'utf8');
    const ext = path.extname(full).toLowerCase();
    checkPrivateLeaks(rel, raw, ctx);
    if (ext === '.html' || ext === '.htm') {
      checkHtmlOrSvg(rel, raw, full, false, ctx);
    } else if (ext === '.css') {
      checkCss(rel, raw, full, 1, ctx);
    } else if (ext === '.svg') {
      checkHtmlOrSvg(rel, raw, full, true, ctx);
    }
  }

  checkTaxonomySync(absDir, ctx);
  return findings;
}

function main() {
  const targetDir = process.argv[2] ? path.resolve(process.argv[2]) : DEFAULT_SITE_DIR;
  const findings = validateSite(targetDir);
  if (findings.length > 0) {
    for (const f of findings) {
      console.error(`${f.file}:${f.line}: [${f.rule}] ${f.message}`);
    }
    console.error(`\nValidation failed with ${findings.length} finding(s).`);
    process.exit(1);
  }
  console.log(`Validation passed for ${path.relative(REPO_ROOT, targetDir) || '.'}.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
