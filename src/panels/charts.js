import { CHART_SORTS, MISSING, age, count, percent, rank, search, short, signed } from '../core/view.js';
import { createFeed, createList, el, set } from './shared.js';

export async function mount(root, context) {
  const abort = new AbortController(), { signal } = abort;
  let experiences = [], detailsMissing = false, query = '';
  let sort = CHART_SORTS[context.prefs.get().sort] ? context.prefs.get().sort : 'playing';

  root.innerHTML = `
    <div class="panel-head">
      <div><h2>Top experiences</h2><p id="chart-caption"></p></div>
      <div class="tools">
        <input id="chart-search" class="control" type="search" placeholder="Search name or creator" aria-label="Search by experience name or creator" autocomplete="off">
        <select id="chart-sort" class="control" aria-label="Sort charts">${Object.entries(CHART_SORTS).map(([key, s]) => `<option value="${key}">${s.label}</option>`).join('')}</select>
      </div>
    </div>
    <p id="chart-status" class="feed-status" role="status"></p>
    <div class="panel-card">
      <div class="chart-grid chart-head" aria-hidden="true"><span>RANK</span><span>EXPERIENCE</span><span>PLAYERS NOW</span><span>PLAYER CHANGE</span><span>VISITS</span></div>
      <ol id="chart-list" class="entries"></ol>
    </div>`;
  const $ = selector => root.querySelector(selector);

  const list = createList($('#chart-list'), {
    signal,
    retry: () => feed.refresh({ force: true }),
    create({ box }) {
      const node = el('li', 'entry chart-grid'), position = el('span', 'rank value');
      const cell = (name, label) => {
        const wrap = el('div', `cell cell-${name}`), value = el('span', 'value'), note = el('span', 'note');
        wrap.append(el('span', 'label', label), value);
        node.append(wrap);
        return { wrap, value, note };
      };
      node.append(position, box);
      const ccu = cell('ccu', 'Players now'), change = cell('change', 'Change'), visits = cell('visits', 'Visits');
      const updated = el('span', 'label');
      change.wrap.append(change.note);
      return { node, position, ccu, change, visits, updated, playing: undefined };
    },
    update(row, { game, rank: place }) {
      if (!row.updated.isConnected) row.creator.after(row.updated);
      set(row.position, place === null ? MISSING : `#${place}`);
      const { playing, totalVisits, hoursSinceUpdate } = game.metrics;
      const flash = row.playing != null && playing != null && playing !== row.playing ? (playing > row.playing ? ' delta-up' : ' delta-down') : '';
      if (row.playing !== playing) set(row.ccu.value, count(playing), `value${playing === null ? ' na' : ''}${flash}`);
      row.playing = playing;
      const change = game.change;
      set(row.change.value,
        change ? `${signed(change.delta, count)}${change.percent === null ? '' : ` (${signed(change.percent, percent)})`}` : detailsMissing ? MISSING : 'Pending',
        `value${change ? change.direction === 'up' ? ' up' : change.direction === 'down' ? ' down' : '' : ' na'}`);
      set(row.change.note, change ? ` over ${Math.max(1, Math.round(change.elapsedSeconds / 60))} min` : '');
      row.change.wrap.title = change ? '' : 'Needs two readings at least 60 seconds apart';
      set(row.visits.value, short(totalVisits), `value${totalVisits === null ? ' na' : ''}`);
      row.visits.value.title = totalVisits === null ? 'Unavailable' : `${count(totalVisits)} visits`;
      set(row.updated, hoursSinceUpdate === null ? 'Update date unavailable' : `Updated ${age(hoursSinceUpdate)}`);
    }
  });

  function render() {
    set($('#chart-caption'), `Ranked by ${CHART_SORTS[sort].label.toLowerCase()} within the chart Roblox returned. ${MISSING} means unavailable.`);
    if (!experiences.length) return list.render([], 'Roblox returned no experiences for this region.');
    list.render(search(rank(experiences, CHART_SORTS[sort]), query), 'No experiences match your search.');
  }

  let loaded = false;
  const feed = createFeed({
    prefs: context.prefs,
    status: $('#chart-status'),
    onClear(state, message) {
      experiences = []; loaded = false;
      list.message(state === 'loading' ? 'Loading chart…' : message, state === 'error');
    },
    onData(result, response) {
      experiences = result.experiences; loaded = true;
      detailsMissing = !!response.warnings?.includes('details_unavailable');
      list.sync(experiences);
      render();
    }
  });

  $('#chart-sort').value = sort;
  $('#chart-search').addEventListener('input', event => { query = event.target.value; if (loaded) render(); }, { signal });
  $('#chart-sort').addEventListener('change', event => { sort = context.prefs.setSort(event.target.value); if (loaded) render(); }, { signal });

  let failed = false;
  await feed.refresh().catch(() => { failed = true; });
  return { refresh: feed.refresh, failed, unmount() { feed.stop(); abort.abort(); list.destroy(); root.replaceChildren(); } };
}
