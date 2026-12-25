import {
  buildSearchIndex,
  normalizePagePath,
  resolveSameOriginUrl,
  searchDocs,
} from './docs-search.mjs';

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function highlightCurrentNav(nav) {
  if (!nav) return;
  const current = normalizePagePath(window.location.pathname);
  for (const link of nav.querySelectorAll('a[href]')) {
    const target = normalizePagePath(new URL(link.getAttribute('href'), window.location.href).pathname);
    if (target === current) {
      link.setAttribute('aria-current', 'page');
    } else {
      link.removeAttribute('aria-current');
    }
  }
}

function initMobileNav(sidebar) {
  if (!sidebar) return;
  const toggle = sidebar.querySelector('[data-docs-nav-toggle]');
  const panel = sidebar.querySelector('[data-docs-sidebar-panel]');
  if (!toggle || !panel) return;

  sidebar.setAttribute('data-docs-enhanced', '');

  function setOpen(open) {
    toggle.setAttribute('aria-expanded', String(open));
    panel.toggleAttribute('data-open', open);
  }

  toggle.addEventListener('click', () => {
    setOpen(toggle.getAttribute('aria-expanded') !== 'true');
  });

  sidebar.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && toggle.getAttribute('aria-expanded') === 'true') {
      setOpen(false);
      toggle.focus();
    }
  });

  for (const link of panel.querySelectorAll('[data-docs-nav] a[href]')) {
    link.addEventListener('click', () => setOpen(false));
  }
}

function createTocItem(heading) {
  const id = heading.getAttribute('id');
  const text = heading.textContent.trim();
  if (!id || !text) return null;

  const className = heading.tagName === 'H3' ? 'ow-docs-toc-item ow-docs-toc-item-h3' : 'ow-docs-toc-item';
  const item = el('li', className);
  const link = el('a', 'ow-docs-toc-link', text);
  link.href = `#${encodeURIComponent(id)}`;
  item.append(link);
  return { id, item, link };
}

function observeTocHeadings(headings, linkById) {
  if (typeof IntersectionObserver !== 'function') return;

  let activeId = null;
  function setActive(id) {
    if (activeId === id) return;
    linkById.get(activeId)?.removeAttribute('aria-current');
    activeId = id;
    linkById.get(activeId)?.setAttribute('aria-current', 'location');
  }

  const observer = new IntersectionObserver(
    (entries) => {
      const visible = entries
        .filter((entry) => entry.isIntersecting)
        .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
      if (visible.length > 0) setActive(visible[0].target.id);
    },
    { rootMargin: '-12% 0px -72% 0px', threshold: 0 }
  );

  for (const heading of headings) {
    if (linkById.has(heading.id)) observer.observe(heading);
  }
}

function buildToc(article, tocContainer) {
  const list = tocContainer?.querySelector('[data-docs-toc-list]');
  if (!article || !list) return;

  const headings = Array.from(article.querySelectorAll('h2[id], h3[id]'));
  const linkById = new Map();
  list.replaceChildren();

  for (const heading of headings) {
    const entry = createTocItem(heading);
    if (!entry) continue;
    list.append(entry.item);
    linkById.set(entry.id, entry.link);
  }

  tocContainer.hidden = linkById.size === 0;
  if (linkById.size > 0) observeTocHeadings(headings, linkById);
}

function collectNavPages(nav) {
  if (!nav) return [];
  const seen = new Set();
  const pages = [];
  for (const link of nav.querySelectorAll('a[href]')) {
    const rawHref = link.getAttribute('href');
    if (!rawHref) continue;
    let resolved;
    try {
      resolved = resolveSameOriginUrl(rawHref, window.location.href);
    } catch {
      continue;
    }
    const pageUrl = normalizePagePath(new URL(resolved).pathname);
    if (seen.has(pageUrl)) continue;
    seen.add(pageUrl);
    pages.push({ url: pageUrl, fetchUrl: resolved, pageTitle: link.textContent.trim() });
  }
  return pages;
}

async function fetchPageForSearch(page) {
  try {
    const response = await fetch(page.fetchUrl, { credentials: 'same-origin' });
    if (!response.ok) return null;
    return { url: page.url, html: await response.text(), pageTitle: page.pageTitle };
  } catch {
    return null;
  }
}

function createSearchLoader(pages) {
  let indexPromise = null;

  return function loadIndex() {
    if (indexPromise) return indexPromise;
    indexPromise = Promise.all(pages.map(fetchPageForSearch)).then((loaded) => {
      const valid = loaded.filter(Boolean);
      if (valid.length === 0) {
        indexPromise = null;
        throw new Error('No documentation pages could be indexed.');
      }
      return {
        index: buildSearchIndex(valid),
        partialFailure: valid.length < pages.length,
      };
    });
    return indexPromise;
  };
}

function isEditableTarget(target) {
  if (!target || !(target instanceof Element)) return false;
  return ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable;
}

function createResultItem(hit, idx, onSelect) {
  const item = el('li', 'ow-docs-search-item');
  item.setAttribute('role', 'presentation');

  const link = el('a', 'ow-docs-search-result');
  link.id = `ow-docs-result-${idx}`;
  link.href = hit.url;
  link.setAttribute('role', 'option');
  link.setAttribute('aria-selected', 'false');
  link.append(el('span', 'ow-docs-search-result-title', hit.heading));

  if (!hit.isIntro && hit.pageTitle) {
    link.append(el('span', 'ow-docs-search-result-page', hit.pageTitle));
  }
  if (hit.snippet) {
    link.append(el('span', 'ow-docs-search-result-snippet', hit.snippet));
  }

  link.addEventListener('click', onSelect);
  item.append(link);
  return { item, link };
}

function setActiveResultLink(resultLinks, prevIndex, nextIndex, input) {
  if (resultLinks.length === 0) return -1;
  const prev = resultLinks[prevIndex];
  if (prev) {
    prev.removeAttribute('data-active');
    prev.setAttribute('aria-selected', 'false');
  }
  const activeIndex = (nextIndex + resultLinks.length) % resultLinks.length;
  const active = resultLinks[activeIndex];
  active.setAttribute('data-active', '');
  active.setAttribute('aria-selected', 'true');
  input.setAttribute('aria-activedescendant', active.id);
  active.scrollIntoView?.({ block: 'nearest' });
  return activeIndex;
}

function buildSearchResultsFragment(hits, partialFailure, onSelect) {
  const list = el('ul', 'ow-docs-search-list');
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', 'Documentation search results');

  const resultLinks = [];
  hits.forEach((hit, idx) => {
    const { item, link } = createResultItem(hit, idx, onSelect);
    list.append(item);
    resultLinks.push(link);
  });

  const nodes = [list];
  if (partialFailure) {
    nodes.push(el('p', 'ow-docs-search-note', 'Some pages could not be loaded into search.'));
  }
  return { nodes, resultLinks };
}

async function executeDocsSearch(query, loadIndex, seq, getSeq, onRender, onMessage) {
  onMessage('Searching documentation…');
  try {
    const { index, partialFailure } = await loadIndex();
    if (seq === getSeq()) onRender(query, searchDocs(index, query), partialFailure);
  } catch {
    if (seq === getSeq()) onMessage('Search index could not be loaded.');
  }
}

function createSearchController(elements, loadIndex) {
  const { input, clearBtn, resultsEl, statusEl } = elements;
  let activeIndex = -1;
  let resultLinks = [];
  let requestSeq = 0;

  function setExpanded(open) {
    resultsEl.hidden = !open;
    input.setAttribute('aria-expanded', String(open));
    if (!open) {
      input.removeAttribute('aria-activedescendant');
      activeIndex = -1;
    }
  }

  function renderMessage(text) {
    resultLinks = [];
    resultsEl.replaceChildren(el('p', 'ow-docs-search-message', text));
    statusEl.textContent = text;
    setExpanded(true);
  }

  function renderResults(query, hits, partialFailure) {
    activeIndex = -1;
    input.removeAttribute('aria-activedescendant');

    if (hits.length === 0) {
      renderMessage(`No sections matching “${query}”${partialFailure ? ' (some pages could not be loaded).' : '.'}`);
      return;
    }

    const built = buildSearchResultsFragment(hits, partialFailure, () => setExpanded(false));
    resultLinks = built.resultLinks;
    resultsEl.replaceChildren(...built.nodes);
    statusEl.textContent = `${hits.length} ${hits.length === 1 ? 'result' : 'results'} for “${query}”`;
    setExpanded(true);
  }

  function runSearch() {
    const query = input.value.trim();
    if (clearBtn) clearBtn.hidden = !query;
    const seq = ++requestSeq;

    if (!query) {
      resultsEl.replaceChildren();
      resultLinks = [];
      statusEl.textContent = '';
      setExpanded(false);
      return;
    }

    executeDocsSearch(query, loadIndex, seq, () => requestSeq, renderResults, renderMessage);
  }

  return {
    runSearch,
    setExpanded,
    hasResults: () => resultLinks.length > 0,
    moveSelection(delta) {
      if (resultLinks.length === 0) return;
      if (resultsEl.hidden) setExpanded(true);
      const base = delta < 0 && activeIndex <= 0 ? resultLinks.length : activeIndex;
      activeIndex = setActiveResultLink(resultLinks, activeIndex, base + delta, input);
    },
    openActiveResult() {
      if (resultsEl.hidden || resultLinks.length === 0) return false;
      window.location.href = (resultLinks[activeIndex] ?? resultLinks[0]).href;
      setExpanded(false);
      return true;
    },
    handleEscape() {
      if (!resultsEl.hidden) {
        setExpanded(false);
        return true;
      }
      if (input.value) {
        input.value = '';
        runSearch();
        return true;
      }
      return false;
    },
  };
}

function handleSearchKeydown(event, ctrl) {
  if (event.key === 'ArrowDown' && ctrl.hasResults()) {
    event.preventDefault();
    ctrl.moveSelection(1);
  } else if (event.key === 'ArrowUp' && ctrl.hasResults()) {
    event.preventDefault();
    ctrl.moveSelection(-1);
  } else if (event.key === 'Enter' && ctrl.openActiveResult()) {
    event.preventDefault();
  } else if (event.key === 'Escape' && ctrl.handleEscape()) {
    event.preventDefault();
  }
}

function focusSearchShortcut(event, searchRoot, input) {
  if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey || isEditableTarget(event.target)) {
    return;
  }
  event.preventDefault();
  const sidebar = searchRoot.closest('.ow-docs-sidebar');
  const toggle = sidebar?.querySelector('[data-docs-nav-toggle]');
  const panel = sidebar?.querySelector('[data-docs-sidebar-panel]');
  if (toggle && panel && !panel.hasAttribute('data-open') && window.getComputedStyle(toggle).display !== 'none') {
    toggle.setAttribute('aria-expanded', 'true');
    panel.setAttribute('data-open', '');
  }
  input.focus();
}

function initDocsSearch(searchRoot, nav) {
  if (!searchRoot || !nav) return;
  const input = searchRoot.querySelector('[data-docs-search-input]');
  const clearBtn = searchRoot.querySelector('[data-docs-search-clear]');
  const resultsEl = searchRoot.querySelector('[data-docs-search-results]');
  const statusEl = searchRoot.querySelector('[data-docs-search-status]');
  if (!input || !resultsEl || !statusEl) return;

  const loadIndex = createSearchLoader(collectNavPages(nav));
  const ctrl = createSearchController({ input, clearBtn, resultsEl, statusEl }, loadIndex);

  input.addEventListener('input', ctrl.runSearch);
  input.addEventListener('keydown', (event) => handleSearchKeydown(event, ctrl));
  input.addEventListener('focus', () => {
    if (input.value.trim() && ctrl.hasResults()) ctrl.setExpanded(true);
  });

  clearBtn?.addEventListener('click', () => {
    input.value = '';
    ctrl.runSearch();
    input.focus();
  });

  document.addEventListener('click', (event) => {
    if (!searchRoot.contains(event.target)) ctrl.setExpanded(false);
  });
  document.addEventListener('keydown', (event) => focusSearchShortcut(event, searchRoot, input));
}

function init() {
  const sidebar = document.querySelector('.ow-docs-sidebar');
  const nav = document.querySelector('[data-docs-nav]');
  const article = document.querySelector('[data-docs-content]');
  const toc = document.querySelector('[data-docs-toc]');
  const search = document.querySelector('[data-docs-search]');

  highlightCurrentNav(nav);
  initMobileNav(sidebar);
  buildToc(article, toc);
  initDocsSearch(search, nav);
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
}
