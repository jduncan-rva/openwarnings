/**
 * Pure taxonomy indexing, search, and parent-rollup helpers.
 * Zero dependencies; importable in both Node and browser ES modules.
 */

export function normalizeText(value) {
  return String(value ?? '')
    .toLowerCase()
    .replaceAll('&', ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function tokenize(normalized) {
  return normalized ? normalized.split(' ') : [];
}

function isPrebuiltIndex(input) {
  return Boolean(
    input &&
    typeof input === 'object' &&
    input.domainById instanceof Map &&
    input.warningById instanceof Map &&
    Array.isArray(input.groups)
  );
}

function validateTaxonomy(taxonomy) {
  if (!taxonomy || typeof taxonomy !== 'object') {
    throw new TypeError('Taxonomy data must be an object.');
  }
  if (!Array.isArray(taxonomy.domains) || !Array.isArray(taxonomy.warnings)) {
    throw new TypeError('Taxonomy data must include domains and warnings arrays.');
  }
}

function normalizeWarning(raw, domainById) {
  const aliases = Array.isArray(raw.aliases) ? raw.aliases.map(String) : [];
  const mediaTypes = Array.isArray(raw.media_types) ? raw.media_types.map(String) : [];
  const domain = domainById.get(raw.domain);
  return {
    id: String(raw.id),
    domain: String(raw.domain),
    domainLabel: domain ? domain.label : String(raw.domain),
    parent: raw.parent ? String(raw.parent) : null,
    label: String(raw.label),
    description: String(raw.description ?? ''),
    aliases,
    media_types: mediaTypes,
  };
}

function buildSearchEntry(warning, domain) {
  const normId = normalizeText(warning.id);
  const normLabel = normalizeText(warning.label);
  const normAliases = warning.aliases.map((alias) => ({
    raw: alias,
    norm: normalizeText(alias),
  }));
  const normDesc = normalizeText(warning.description);
  const normDomain = normalizeText(domain ? `${domain.id} ${domain.label}` : warning.domain);
  const primaryText = [normId, normLabel, ...normAliases.map((a) => a.norm)].join(' ');
  const fullText = `${primaryText} ${normDomain} ${normDesc}`;
  return {
    warning,
    rawId: warning.id.toLowerCase(),
    normId,
    normLabel,
    normAliases,
    normDesc,
    normDomain,
    primaryText,
    fullText,
  };
}

export function buildTaxonomyIndex(taxonomy) {
  if (isPrebuiltIndex(taxonomy)) {
    return taxonomy;
  }
  validateTaxonomy(taxonomy);

  const domains = taxonomy.domains.map((d) => ({
    id: String(d.id),
    label: String(d.label),
    description: String(d.description ?? ''),
  }));
  const domainById = new Map(domains.map((d) => [d.id, d]));

  const warnings = taxonomy.warnings.map((w) => normalizeWarning(w, domainById));
  const warningById = new Map(warnings.map((w) => [w.id, w]));

  const childrenByParent = new Map();
  for (const w of warnings) {
    if (!w.parent) continue;
    const list = childrenByParent.get(w.parent) ?? [];
    list.push({ id: w.id, label: w.label });
    childrenByParent.set(w.parent, list);
  }

  const enrichedWarnings = warnings.map((w) => {
    const parentWarning = w.parent ? warningById.get(w.parent) : null;
    return {
      ...w,
      parentRef: w.parent
        ? { id: w.parent, label: parentWarning ? parentWarning.label : w.parent }
        : null,
      children: childrenByParent.get(w.id) ?? [],
    };
  });

  const enrichedById = new Map(enrichedWarnings.map((w) => [w.id, w]));
  const warningsByDomain = new Map(domains.map((d) => [d.id, []]));
  for (const w of enrichedWarnings) {
    const bucket = warningsByDomain.get(w.domain);
    if (bucket) bucket.push(w);
  }

  const groups = domains.map((d) => {
    const items = warningsByDomain.get(d.id) ?? [];
    return {
      id: d.id,
      label: d.label,
      description: d.description,
      count: items.length,
      warnings: items,
    };
  });

  const entries = enrichedWarnings.map((w) => buildSearchEntry(w, domainById.get(w.domain)));

  return {
    version: taxonomy.version ? String(taxonomy.version) : '',
    domains,
    domainById,
    warnings: enrichedWarnings,
    warningById: enrichedById,
    groups,
    entries,
  };
}

export function groupByDomain(indexOrTaxonomy) {
  const index = buildTaxonomyIndex(indexOrTaxonomy);
  return index.groups;
}

export function getParentRollup(indexOrTaxonomy, warningOrId) {
  const index = buildTaxonomyIndex(indexOrTaxonomy);
  const startId = typeof warningOrId === 'string' ? warningOrId : warningOrId?.id;
  const start = startId ? index.warningById.get(startId) : null;
  if (!start) return [];

  const chain = [];
  const visited = new Set([start.id]);
  let currentParent = start.parent;
  while (currentParent && !visited.has(currentParent)) {
    visited.add(currentParent);
    const parent = index.warningById.get(currentParent);
    if (!parent) {
      chain.push({ id: currentParent, label: currentParent });
      break;
    }
    chain.push({ id: parent.id, label: parent.label });
    currentParent = parent.parent;
  }
  return chain;
}

function matchExactOrPrefix(entry, rawQuery, normQuery) {
  if (entry.rawId === rawQuery) {
    return { score: 1000, matchKind: 'id', matchedAlias: null };
  }
  if (entry.normLabel === normQuery) {
    return { score: 900, matchKind: 'label', matchedAlias: null };
  }
  const exactAlias = entry.normAliases.find((a) => a.norm === normQuery);
  if (exactAlias) {
    return { score: 850, matchKind: 'alias', matchedAlias: exactAlias.raw };
  }
  if (entry.rawId.startsWith(rawQuery) || entry.normId.startsWith(normQuery)) {
    return { score: 720, matchKind: 'id', matchedAlias: null };
  }
  if (entry.normLabel.startsWith(normQuery)) {
    return { score: 680, matchKind: 'label', matchedAlias: null };
  }
  const prefixAlias = entry.normAliases.find((a) => a.norm.startsWith(normQuery));
  if (prefixAlias) {
    return { score: 640, matchKind: 'alias', matchedAlias: prefixAlias.raw };
  }
  return null;
}

function matchPhraseOrTokens(entry, normQuery, tokens) {
  if (entry.normLabel.includes(normQuery)) {
    return { score: 520, matchKind: 'label', matchedAlias: null };
  }
  const phraseAlias = entry.normAliases.find((a) => a.norm.includes(normQuery));
  if (phraseAlias) {
    return { score: 480, matchKind: 'alias', matchedAlias: phraseAlias.raw };
  }
  if (entry.normId.includes(normQuery)) {
    return { score: 440, matchKind: 'id', matchedAlias: null };
  }
  if (!tokens.every((t) => entry.fullText.includes(t))) {
    return null;
  }
  const inPrimary = tokens.every((t) => entry.primaryText.includes(t));
  if (inPrimary) {
    return { score: 320, matchKind: 'token', matchedAlias: null };
  }
  const inDesc = entry.normDesc.includes(normQuery);
  return { score: inDesc ? 260 : 180, matchKind: 'description', matchedAlias: null };
}

function scoreEntry(entry, rawQuery, normQuery, tokens) {
  return (
    matchExactOrPrefix(entry, rawQuery, normQuery) ??
    matchPhraseOrTokens(entry, normQuery, tokens)
  );
}

function compareMatches(a, b) {
  if (b.score !== a.score) return b.score - a.score;
  return a.label.localeCompare(b.label);
}

export function searchTaxonomy(indexOrTaxonomy, rawInput) {
  const index = buildTaxonomyIndex(indexOrTaxonomy);
  const query = String(rawInput ?? '').trim();
  const rawQuery = query.toLowerCase();
  const normQuery = normalizeText(query);

  if (!normQuery) {
    return {
      query: '',
      total: index.warnings.length,
      results: [],
      groups: index.groups,
    };
  }

  const tokens = tokenize(normQuery);
  const results = [];
  for (const entry of index.entries) {
    const hit = scoreEntry(entry, rawQuery, normQuery, tokens);
    if (!hit) continue;
    results.push({
      ...entry.warning,
      score: hit.score,
      matchKind: hit.matchKind,
      matchedAlias: hit.matchedAlias,
    });
  }

  results.sort(compareMatches);

  const byDomain = new Map();
  for (const item of results) {
    const list = byDomain.get(item.domain) ?? [];
    list.push(item);
    byDomain.set(item.domain, list);
  }

  const groups = index.domains
    .map((d) => {
      const items = byDomain.get(d.id) ?? [];
      return {
        id: d.id,
        label: d.label,
        description: d.description,
        count: items.length,
        warnings: items,
      };
    })
    .filter((g) => g.count > 0);

  return {
    query,
    total: results.length,
    results,
    groups,
  };
}

export function resolveSameOriginUrl(src, baseUrl) {
  const raw = String(src ?? '').trim();
  if (!raw) {
    throw new Error('Taxonomy data URL is empty.');
  }
  const base = new URL(baseUrl);
  const resolved = new URL(raw, base);
  if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') {
    throw new Error(`Unsupported taxonomy URL protocol: ${resolved.protocol}`);
  }
  if (resolved.origin !== base.origin) {
    throw new Error(`Cross-origin taxonomy URL rejected: ${resolved.origin}`);
  }
  return resolved.toString();
}
