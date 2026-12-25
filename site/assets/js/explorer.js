import {
  buildTaxonomyIndex,
  getParentRollup,
  resolveSameOriginUrl,
  searchTaxonomy,
} from './taxonomy-search.mjs';

const TAXONOMY_YAML_URL = 'https://github.com/jduncan-rva/openwarnings/blob/main/taxonomy/taxonomy.yaml';
const PROPOSE_TAXONOMY_URL = 'https://github.com/jduncan-rva/openwarnings/issues/new?template=propose-taxonomy.yml';

let mountCounter = 0;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function pluralize(count, singular, plural = `${singular}s`) {
  return count === 1 ? singular : plural;
}

function prefersReducedMotion() {
  return Boolean(
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

function buildFallback(detail) {
  const box = el('div', 'ow-explorer-fallback');
  box.setAttribute('role', 'status');

  box.append(el('p', 'ow-explorer-fallback-title', 'Taxonomy explorer could not be loaded'));

  const body = el('p', 'ow-explorer-fallback-body');
  body.append(detail ? `${detail} ` : 'The taxonomy data file is currently unavailable. ');
  body.append('You can browse the full canonical source directly in ');

  const link = el('a', '', 'taxonomy/taxonomy.yaml on GitHub');
  link.href = TAXONOMY_YAML_URL;
  body.append(link, '.');

  box.append(body);
  return box;
}

function buildParentRollupRow(index, warning, onJumpToWarning) {
  const chain = getParentRollup(index, warning);
  if (chain.length === 0) return null;

  const wrap = el('span', 'ow-explorer-rollup');
  wrap.append(el('span', '', 'Rolls up to'));

  chain.forEach((ancestor, idx) => {
    if (idx > 0) wrap.append(el('span', '', '→'));
    const btn = el('button', 'ow-explorer-parent-link', ancestor.id);
    btn.type = 'button';
    btn.setAttribute('aria-label', `Jump to parent warning ${ancestor.label} (${ancestor.id})`);
    btn.addEventListener('click', () => onJumpToWarning(ancestor.id));
    wrap.append(btn);
  });

  return wrap;
}

function buildWarningItem(warning, index, options) {
  const { showDomain, highlightedId, onJumpToWarning } = options;
  const item = el('li', 'ow-explorer-item');
  item.dataset.warningId = warning.id;
  item.tabIndex = -1;
  if (highlightedId === warning.id) {
    item.classList.add('ow-explorer-item-highlight');
  }

  const head = el('div', 'ow-explorer-item-head');
  const titleGroup = el('div', 'ow-explorer-item-title-group');
  titleGroup.append(
    el('span', 'ow-explorer-item-label', warning.label),
    el('code', 'ow-explorer-id', warning.id)
  );
  head.append(titleGroup);

  if (showDomain) {
    head.append(el('span', 'ow-explorer-domain-tag', warning.domainLabel));
  }
  item.append(head);

  if (warning.description) {
    item.append(el('p', 'ow-explorer-item-desc', warning.description));
  }

  const meta = el('div', 'ow-explorer-item-meta');
  const rollup = buildParentRollupRow(index, warning, onJumpToWarning);
  if (rollup) meta.append(rollup);

  if (warning.matchedAlias) {
    meta.append(el('span', 'ow-explorer-match-note', `Matched alias: “${warning.matchedAlias}”`));
  }
  if (warning.media_types && warning.media_types.length > 0) {
    meta.append(el('span', '', `Media: ${warning.media_types.join(', ')}`));
  }
  if (meta.childNodes.length > 0) {
    item.append(meta);
  }

  if (warning.aliases && warning.aliases.length > 0) {
    item.append(el('p', 'ow-explorer-aliases', `Also known as: ${warning.aliases.join(', ')}`));
  }

  return item;
}

function buildDomainPanel(group, index, openDomains, highlightedId, onJumpToWarning) {
  const details = el('details', 'ow-explorer-domain');
  details.dataset.domainId = group.id;
  if (openDomains.has(group.id)) {
    details.open = true;
  }
  details.addEventListener('toggle', () => {
    if (details.open) openDomains.add(group.id);
    else openDomains.delete(group.id);
  });

  const summary = el('summary', 'ow-explorer-domain-summary');
  const head = el('div', 'ow-explorer-domain-head');

  const titleRow = el('div', 'ow-explorer-domain-title-row');
  const chevron = el('span', 'ow-explorer-domain-chevron');
  chevron.setAttribute('aria-hidden', 'true');
  titleRow.append(
    chevron,
    el('span', 'ow-explorer-domain-label', group.label),
    el('code', 'ow-explorer-domain-id', group.id)
  );
  head.append(titleRow);

  if (group.description) {
    head.append(el('p', 'ow-explorer-domain-desc', group.description));
  }

  const countLabel = `${group.count} ${pluralize(group.count, 'warning')}`;
  summary.append(head, el('span', 'ow-explorer-count', countLabel));
  details.append(summary);

  const list = el('ul', 'ow-explorer-list');
  for (const warning of group.warnings) {
    list.append(buildWarningItem(warning, index, {
      showDomain: false,
      highlightedId,
      onJumpToWarning,
    }));
  }
  details.append(list);

  return details;
}

function buildEmptyState(query) {
  const box = el('div', 'ow-explorer-empty');
  box.append(el('p', 'ow-explorer-empty-title', `No canonical warnings match “${query}”`));

  const body = el('p', 'ow-explorer-empty-body');
  body.append('Try a broader term or browse the domain list by clearing your search. Missing a term? ');
  const link = el('a', '', 'Propose a taxonomy addition on GitHub');
  link.href = PROPOSE_TAXONOMY_URL;
  body.append(link, '.');
  box.append(body);

  return box;
}

function formatStatusText(index, result) {
  if (!result.query) {
    const dCount = index.domains.length;
    const wCount = index.warnings.length;
    const versionNote = index.version ? ` (v${index.version})` : '';
    return `Showing ${dCount} ${pluralize(dCount, 'domain')} · ${wCount} ${pluralize(wCount, 'warning')}${versionNote}`;
  }
  if (result.total === 0) {
    return `0 warnings matching “${result.query}”`;
  }
  const dCount = result.groups.length;
  return `${result.total} ${pluralize(result.total, 'warning')} matching “${result.query}” across ${dCount} ${pluralize(dCount, 'domain')}`;
}

function createControls(inputId, hintId, handlers) {
  const controls = el('div', 'ow-explorer-controls');
  const label = el('label', 'ow-explorer-label', 'Search warnings by everyday term, alias, or canonical ID');
  label.htmlFor = inputId;

  const searchRow = el('div', 'ow-explorer-search-row');
  const input = el('input', 'ow-explorer-input');
  input.type = 'search';
  input.id = inputId;
  input.placeholder = 'Try “dog dies”, “spiders”, or “animals.death”';
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.setAttribute('aria-describedby', hintId);

  const clearBtn = el('button', 'ow-explorer-btn', 'Clear');
  clearBtn.type = 'button';
  clearBtn.hidden = true;

  searchRow.append(input, clearBtn);

  const hint = el(
    'p',
    'ow-explorer-hint',
    'Matches canonical IDs, labels, everyday aliases, and descriptions locally — no external requests.'
  );
  hint.id = hintId;

  const meta = el('div', 'ow-explorer-meta');
  const status = el('p', 'ow-explorer-status');
  status.setAttribute('aria-live', 'polite');
  status.setAttribute('role', 'status');

  const bulkActions = el('div', 'ow-explorer-bulk-actions');
  const expandBtn = el('button', 'ow-explorer-btn ow-explorer-btn-subtle', 'Expand all');
  expandBtn.type = 'button';
  const collapseBtn = el('button', 'ow-explorer-btn ow-explorer-btn-subtle', 'Collapse all');
  collapseBtn.type = 'button';
  bulkActions.append(expandBtn, collapseBtn);

  meta.append(status, bulkActions);
  controls.append(label, searchRow, hint, meta);

  input.addEventListener('input', () => handlers.onInput(input.value));
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && input.value) {
      event.preventDefault();
      handlers.onClear();
    }
  });
  clearBtn.addEventListener('click', handlers.onClear);
  expandBtn.addEventListener('click', handlers.onExpandAll);
  collapseBtn.addEventListener('click', handlers.onCollapseAll);

  return { controls, input, clearBtn, status, bulkActions };
}

function renderExplorerUI(container, index) {
  mountCounter += 1;
  const inputId = `ow-explorer-search-${mountCounter}`;
  const hintId = `ow-explorer-hint-${mountCounter}`;
  const openDomains = new Set();
  let highlightedId = null;
  let currentQuery = '';

  const root = el('div', 'ow-explorer');
  const view = el('div');

  let ui;

  function render() {
    const result = searchTaxonomy(index, currentQuery);
    ui.clearBtn.hidden = !currentQuery;
    ui.bulkActions.hidden = Boolean(result.query);
    ui.status.textContent = formatStatusText(index, result);

    view.replaceChildren();

    if (!result.query) {
      const domainList = el('div', 'ow-explorer-domains');
      for (const group of result.groups) {
        domainList.append(
          buildDomainPanel(group, index, openDomains, highlightedId, jumpToWarning)
        );
      }
      view.append(domainList);
      return;
    }

    if (result.total === 0) {
      view.append(buildEmptyState(result.query));
      return;
    }

    const panel = el('div', 'ow-explorer-results');
    const list = el('ul', 'ow-explorer-list');
    for (const warning of result.results) {
      list.append(buildWarningItem(warning, index, {
        showDomain: true,
        highlightedId,
        onJumpToWarning: jumpToWarning,
      }));
    }
    panel.append(list);
    view.append(panel);
  }

  function jumpToWarning(warningId) {
    const target = index.warningById.get(warningId);
    if (!target) return;

    currentQuery = '';
    ui.input.value = '';
    highlightedId = target.id;
    openDomains.add(target.domain);
    render();

    const escaped = typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
      ? CSS.escape(target.id)
      : target.id;
    const node = view.querySelector(`[data-warning-id="${escaped}"]`);
    if (node) {
      node.focus({ preventScroll: true });
      node.scrollIntoView({
        behavior: prefersReducedMotion() ? 'auto' : 'smooth',
        block: 'center',
      });
    }
  }

  ui = createControls(inputId, hintId, {
    onInput(value) {
      highlightedId = null;
      currentQuery = value;
      render();
    },
    onClear() {
      highlightedId = null;
      currentQuery = '';
      ui.input.value = '';
      render();
      ui.input.focus();
    },
    onExpandAll() {
      for (const domain of index.domains) openDomains.add(domain.id);
      render();
    },
    onCollapseAll() {
      openDomains.clear();
      render();
    },
  });

  root.append(ui.controls, view);
  container.replaceChildren(root);
  render();
}

export async function mountExplorer(container, options = {}) {
  if (!container) return { status: 'skipped' };

  const rawSrc = options.src || container.getAttribute('data-src') || '/data/taxonomy.json';
  const baseUrl = options.baseUrl || (typeof window !== 'undefined' ? window.location.href : 'https://openwarnings.cc/');
  const fetchImpl = options.fetch || (typeof fetch === 'function' ? fetch.bind(globalThis) : null);

  const loading = el('div', 'ow-explorer');
  loading.append(el('p', 'ow-explorer-loading', 'Loading canonical taxonomy…'));
  container.replaceChildren(loading);

  let url;
  try {
    url = resolveSameOriginUrl(rawSrc, baseUrl);
  } catch (err) {
    const fallback = el('div', 'ow-explorer');
    fallback.append(buildFallback('Blocked a non-same-origin taxonomy data URL.'));
    container.replaceChildren(fallback);
    return { status: 'error', error: err };
  }

  if (!fetchImpl) {
    const fallback = el('div', 'ow-explorer');
    fallback.append(buildFallback('This browser cannot fetch the taxonomy data file.'));
    container.replaceChildren(fallback);
    return { status: 'error', error: new Error('fetch is unavailable') };
  }

  try {
    const response = await fetchImpl(url, { credentials: 'same-origin' });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    const data = await response.json();
    const index = buildTaxonomyIndex(data);
    renderExplorerUI(container, index);
    return { status: 'ready', index };
  } catch (err) {
    const fallback = el('div', 'ow-explorer');
    fallback.append(buildFallback('Unable to load or parse the taxonomy data file.'));
    container.replaceChildren(fallback);
    return { status: 'error', error: err };
  }
}

export function mountAllExplorers(root = typeof document !== 'undefined' ? document : null) {
  if (!root) return [];
  const targets = Array.from(root.querySelectorAll('[data-taxonomy-explorer]'));
  return targets.map((node) => mountExplorer(node));
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      mountAllExplorers(document);
    }, { once: true });
  } else {
    mountAllExplorers(document);
  }
}
