/** Data feed, keyed list and icon lifecycle shared by the Charts and Trends panels. */
import { getCharts } from '../core/api.js';
import { getOrFetchIcon, putMetadata } from '../core/assetCache.js';
import { analyze, sharedTracker } from '../core/trendEngine.js';

// Blank until the icon arrives; an <img> without src is drawn with a border.
const BLANK = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
const WARNINGS = { details_unavailable: 'game details', votes_unavailable: 'votes', thumbnails_unavailable: 'icons' };

export function el(tag, className, content) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (content !== undefined) node.textContent = content;
  return node;
}
/** Write only when something changed. */
export function set(node, content, className) {
  if (node.textContent !== content) node.textContent = content;
  if (className !== undefined && node.className !== className) node.className = className;
}

/** Loads the selected region's chart, analyzes it and reports state. Superseded requests are dropped. */
export function createFeed({ prefs, status, onData, onClear }) {
  let disposed = false, request = null, shown = null;
  const report = (tone, message) => { status.dataset.tone = tone; status.textContent = message; };
  const clock = ms => ms === null ? 'unknown time' : new Date(ms).toLocaleTimeString();

  function refresh({ force = false } = {}) {
    if (disposed) return Promise.resolve();
    const region = prefs.get().region;
    if (request?.region === region && !force) return request.promise;
    request?.controller.abort();
    const controller = new AbortController();
    const current = request = { region, controller };
    if (shown?.region !== region) { shown = null; onClear('loading'); report('', ''); }
    const timer = setTimeout(() => controller.abort(), 30_000);
    current.promise = (async () => {
      try {
        const response = await getCharts(region, { signal: controller.signal, force });
        if (disposed || request !== current) return;
        // The selector can change while a panel is still mounting.
        if (prefs.get().region !== region) { request = null; return await refresh(); }
        const result = analyze(response, { tracker: sharedTracker });
        shown = { region, observedAt: result.observedAt };
        onData(result, response);
        const missing = (response.warnings || []).map(w => WARNINGS[w] || w);
        const stale = result.observationStatus !== 'current';
        report(missing.length || stale ? 'warn' : '', [
          `${result.experiences.length} experiences`,
          `fetched ${clock(result.observedAt)}${stale ? ' (may be stale)' : ''}`,
          missing.length ? `unavailable: ${missing.join(', ')}` : '',
          region === 'all' ? '' : `${region} requested; Roblox may return the same chart for every region`
        ].filter(Boolean).join(' · '));
      } catch (error) {
        if (disposed || request !== current) return;
        const message = controller.signal.aborted ? 'The request timed out.' : error.message;
        if (shown) report('error', `Refresh failed: ${message} Showing data fetched ${clock(shown.observedAt)}.`);
        else { report('error', 'Could not load this chart.'); onClear('error', message); }
        throw new Error(message);
      } finally {
        clearTimeout(timer);
        if (request === current) request = null;
      }
    })();
    return current.promise;
  }
  return { refresh, stop() { disposed = true; request?.controller.abort(); request = null; } };
}

/** A list whose rows are reused by experience ID, so refreshes and search only patch the DOM. */
export function createList(list, { create, update, signal, retry }) {
  const rows = new Map(), icons = new Map(); // id -> object or CDN URL, null while loading
  let disposed = false;

  function message(text, canRetry = false) {
    const item = el('li', 'entry-state', text);
    if (canRetry) {
      const button = el('button', 'control', 'Retry');
      button.type = 'button';
      button.addEventListener('click', () => retry().catch(() => {}), { signal });
      item.append(el('br'), button);
    }
    list.replaceChildren(item);
  }

  function showIcon(row, url) {
    if (row.icon.getAttribute('src') !== url) row.icon.src = url;
    row.icon.className = '';
  }
  function loadIcon(game) {
    const id = game.universeId;
    if (icons.has(id)) return;
    icons.set(id, null);
    getOrFetchIcon(id, game.iconUrl).then(url => {
      if (disposed) { if (url.startsWith('blob:')) URL.revokeObjectURL(url); return; }
      if (!url) { icons.delete(id); return; }
      icons.set(id, url);
      const row = rows.get(id);
      if (row) showIcon(row, url);
    }).catch(() => icons.delete(id));
  }

  function identity() {
    const box = el('div', 'identity'), icon = el('img', 'icon-empty'), words = el('div');
    icon.src = BLANK; icon.alt = ''; icon.width = icon.height = 40;
    const name = el('h3'), creator = el('p');
    words.append(name, creator); box.append(icon, words);
    return { box, icon, name, creator };
  }

  return {
    message,
    render(items, emptyText) {
      if (!items.length) { message(emptyText); return; }
      const nodes = items.map(item => {
        const id = item.game.universeId;
        let row = rows.get(id);
        if (!row) {
          const parts = identity();
          rows.set(id, row = create(parts));
          Object.assign(row, parts);
          if (icons.get(id)) showIcon(row, icons.get(id));
        }
        set(row.name, item.game.name || 'Unknown experience');
        set(row.creator, item.game.creator || 'Unknown creator');
        row.name.title = row.name.textContent;
        update(row, item);
        return row.node;
      });
      nodes.forEach((node, i) => { if (list.children[i] !== node) list.insertBefore(node, list.children[i] || null); });
      while (list.children.length > nodes.length) list.lastElementChild.remove();
    },
    /** Call with each new response: caches static metadata once and drops departed experiences. */
    sync(experiences) {
      const present = new Set(experiences.map(g => g.universeId));
      for (const id of rows.keys()) if (!present.has(id)) rows.delete(id);
      for (const game of experiences) {
        if (!icons.has(game.universeId)) putMetadata({ universeId: game.universeId, name: game.name, creator: game.creator, created: game.created }).catch(() => {});
        loadIcon(game);
      }
    },
    destroy() {
      disposed = true;
      for (const url of icons.values()) if (url?.startsWith('blob:')) URL.revokeObjectURL(url);
      icons.clear(); rows.clear();
    }
  };
}
