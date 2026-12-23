import { getCharts, getServers } from '../core/api.js';
import { BANDS, SERVER_SORTS, merge, sortServers, summarize } from '../core/serverStats.js';
import { MISSING, count, percent } from '../core/view.js';
import { el } from './shared.js';

const MAX_PAGES = 5, STALE_MS = 60_000, TIMEOUT_MS = 20_000;
let chosen = ''; // runtime memory only; survives panel switches

export async function mount(root, context) {
  const abort = new AbortController(), { signal } = abort;
  let games = [], region = '', servers = [], cursor = null, pages = 0, fetched = 0, attempted = 0;
  let request = null, disposed = false, sort = 'most', order = 'Desc';

  root.innerHTML = `
    <div class="panel-head">
      <div><h2>Public servers</h2><p>How players are spread across a sample of public servers. RoPulse cannot join or control them.</p></div>
    </div>
    <div class="tools srv-tools">
      <select id="srv-game" class="control" aria-label="Experience"></select>
      <select id="srv-order" class="control" aria-label="Which servers to request"><option value="Desc">Request fullest first</option><option value="Asc">Request emptiest first</option></select>
      <button id="srv-refresh" class="control" type="button">Refresh servers</button>
    </div>
    <p id="srv-status" class="feed-status" role="status"></p>
    <div id="srv-game-card" class="panel-card srv-game" hidden><img alt="" width="48" height="48"><div><h3></h3><p></p></div></div>
    <dl id="srv-summary" class="srv-summary" hidden></dl>
    <section id="srv-bands" class="panel-card srv-bands" hidden aria-label="Fill rate distribution"></section>
    <div class="panel-card">
      <div class="srv-list-head"><h3>Server sample</h3><select id="srv-sort" class="control" aria-label="Sort servers">${Object.entries(SERVER_SORTS).map(([k, s]) => `<option value="${k}">${s.label}</option>`).join('')}</select></div>
      <ul id="srv-list" class="entries"></ul>
      <div class="srv-more"><button id="srv-more" class="control" type="button" hidden>Load more servers</button></div>
    </div>
    <p class="note">Fill rate is current players ÷ maximum players. It measures occupancy, not performance. FPS and ping appear inside a server's details only when Roblox reports them; ping is not your connection's latency. The sample is not every server Roblox is running.</p>`;

  const $ = id => root.querySelector(`#srv-${id}`);
  const game = () => games.find(g => g.rootPlaceId === chosen);
  const status = (message, tone = '') => { $('status').dataset.tone = tone; $('status').textContent = message; };

  function renderGame() {
    const g = game(), card = $('game-card');
    card.hidden = !g;
    if (!g) return;
    const img = card.querySelector('img');
    img.hidden = !g.iconUrl;
    if (g.iconUrl) img.src = g.iconUrl;
    card.querySelector('h3').textContent = g.name;
    card.querySelector('p').textContent = g.playing == null ? 'Total players unavailable' : `${count(g.playing)} players in the whole experience`;
  }

  function row(s, i) {
    const item = el('li', 'entry'), details = el('details', 'srv-row'), head = el('summary');
    const bar = el('span', 'srv-bar'), level = el('i');
    level.style.width = `${Math.min(100, s.fill ?? 0)}%`;
    bar.append(level);
    head.append(el('span', 'note', `Server ${i + 1}`), el('span', 'value', `${s.playing ?? MISSING} / ${s.max ?? MISSING}`), bar, el('span', 'value', percent(s.fill, 0)));
    const extra = [
      s.open === null ? 'Capacity data incomplete' : `${s.open} open slots`,
      s.key ? `short ID ${s.key}` : '',
      s.fps === null ? '' : `${s.fps.toFixed(1)} server FPS (reported by Roblox)`,
      s.ping === null ? '' : `${Math.round(s.ping)} ms ping (reported by Roblox)`
    ];
    details.append(head, el('p', 'note', extra.filter(Boolean).join(' · ')));
    item.append(details);
    return item;
  }

  function render(message) {
    const s = summarize(servers), loaded = fetched > 0;
    $('summary').hidden = $('bands').hidden = !s.retrieved;
    $('summary').replaceChildren(...[
      ['Servers retrieved', count(s.retrieved)], ['Players in sample', count(s.players)], ['Average fill', percent(s.average)],
      ['Highest fill', percent(s.highest)], ['Lowest fill', percent(s.lowest)]
    ].map(([label, value]) => { const box = el('div', 'panel-card'); box.append(el('dt', 'label', label), el('dd', 'value', value)); return box; }));
    $('bands').replaceChildren(...BANDS.map((label, i) => {
      const line = el('div', 'srv-band'), bar = el('span', 'srv-bar'), level = el('i');
      level.style.width = `${s.valid ? s.bands[i] / s.valid * 100 : 0}%`;
      bar.append(level);
      line.append(el('span', 'note', label), bar, el('span', 'value', count(s.bands[i])));
      return line;
    }));
    if (servers.length) $('list').replaceChildren(...sortServers(servers, SERVER_SORTS[sort]).map(row));
    else $('list').replaceChildren(el('li', 'entry-state', message || (loaded ? 'Roblox returned no public servers for this experience.' : 'No server data yet.')));
    $('more').hidden = !cursor || pages >= MAX_PAGES;
  }

  function reset() { servers = []; cursor = null; pages = 0; fetched = 0; attempted = 0; }

  /** One request at a time; a new one supersedes the old. */
  async function run(work) {
    request?.abort();
    const current = request = new AbortController();
    const timer = setTimeout(() => current.abort(), TIMEOUT_MS);
    $('more').disabled = $('refresh').disabled = true;
    try { await work(current.signal, () => !disposed && request === current); }
    catch (error) {
      if (disposed || request !== current) return;
      const message = current.signal.aborted ? 'The request timed out.' : error.message;
      status(fetched ? `${message} Showing the sample fetched earlier.` : `${message} Use Refresh servers to retry.`, 'error');
      render();
      throw new Error(message);
    } finally {
      clearTimeout(timer);
      if (request === current) { request = null; $('more').disabled = $('refresh').disabled = false; }
    }
  }

  async function loadPage(more, live, alive) {
    attempted = Date.now();
    status(more ? 'Loading more servers…' : 'Fetching public servers…');
    if (!more) render('Fetching public servers…');
    const data = await getServers(chosen, { order, cursor: more ? cursor : '', signal: live });
    if (!alive()) return;
    if (!Array.isArray(data.servers)) throw new Error('Server response was malformed.');
    servers = merge(more ? servers : [], data.servers);
    pages = more ? pages + 1 : 1;
    cursor = data.nextCursor || null;
    // The age shown is that of the first page, the oldest data on screen.
    if (!more) fetched = Date.now();
    const { excluded } = summarize(servers);
    const notes = [
      `${pages} of up to ${MAX_PAGES} pages, fetched ${new Date(fetched).toLocaleTimeString()}`,
      cursor ? 'partial list: more servers exist' : 'end of the list Roblox returned',
      excluded ? `${excluded} with invalid player data left out of summaries` : ''
    ];
    status(notes.filter(Boolean).join(' · '), excluded ? 'warn' : '');
    render();
  }

  function loadAll(force) {
    return run(async (live, alive) => {
      const wanted = context.prefs.get().region;
      if (!games.length) status('Loading experiences…');
      const response = await getCharts(wanted, { signal: live, force });
      if (!alive()) return;
      region = wanted;
      games = (response.games || []).filter(g => /^[1-9]\d{0,19}$/.test(g.rootPlaceId || ''));
      const previous = chosen;
      if (!game()) chosen = games[0]?.rootPlaceId || '';
      if (chosen !== previous) reset();
      $('game').replaceChildren(...games.map(g => new Option(g.name, g.rootPlaceId)));
      $('game').value = chosen;
      renderGame();
      if (chosen) await loadPage(false, live, alive);
      else { status('No experiences with a valid place ID were returned for this region.', 'warn'); render(); }
    });
  }

  const quietly = promise => promise.catch(() => {});
  const restart = () => { reset(); renderGame(); quietly(run((live, alive) => loadPage(false, live, alive))); };
  $('game').addEventListener('change', e => { chosen = e.target.value; restart(); }, { signal });
  $('order').addEventListener('change', e => { order = e.target.value; if (chosen) restart(); }, { signal });
  $('sort').addEventListener('change', e => { sort = e.target.value; if (servers.length) render(); }, { signal });
  $('refresh').addEventListener('click', () => quietly(loadAll(true)), { signal });
  $('more').addEventListener('click', () => { if (cursor && pages < MAX_PAGES) quietly(run((live, alive) => loadPage(true, live, alive))); }, { signal });

  let failed = false;
  await loadAll(false).catch(() => { failed = true; });

  return {
    failed,
    /** Polling leaves a fresh or manually extended sample alone. */
    refresh({ force = false } = {}) {
      if (disposed) return Promise.resolve();
      const changed = context.prefs.get().region !== region;
      if (!force && !changed && (request || pages > 1 || Date.now() - attempted < STALE_MS)) return Promise.resolve();
      return loadAll(force);
    },
    unmount() { disposed = true; request?.abort(); abort.abort(); root.replaceChildren(); }
  };
}
