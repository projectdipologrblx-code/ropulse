import { CONFIG } from '../core/trendEngine.js';
import { MISSING, TREND_SORTS, age, count, percent, rank, short, signed } from '../core/view.js';
import { createFeed, createList, el, set } from './shared.js';

let sort = 'score'; // kept while the page is open
const PARTS = { momentum: 'Player momentum', visits: 'Visit pace', favorites: 'Favorite conversion', approval: 'Approval', freshness: 'Update freshness' };
const METRICS = [['momentum', 'Momentum'], ['pace', 'Visits / day'], ['favorites', 'Favorite conversion'], ['approval', 'Approval'], ['updated', 'Last update']];
const weight = name => `${Math.round(CONFIG.weights[name] * 100)}%`;

export async function mount(root, context) {
  const abort = new AbortController(), { signal } = abort;
  let experiences = [], loaded = false;

  root.innerHTML = `
    <div class="panel-head">
      <div><h2>Smart Trends</h2><p id="trend-caption"></p></div>
      <div class="tools"><select id="trend-sort" class="control" aria-label="Sort trends">${Object.entries(TREND_SORTS).map(([key, s]) => `<option value="${key}">${s.label}</option>`).join('')}</select></div>
    </div>
    <details class="panel-card explain">
      <summary>What is Pulse Score?</summary>
      <p>A 0–100 estimate made by RoPulse from public data. It is not an official Roblox ranking and does not predict popularity.</p>
      <p>Weights: ${Object.entries(PARTS).map(([key, label]) => `${label} ${weight(key)}`).join(', ')}. A missing input is left out rather than counted as zero, and “data” shows how much of the weight was available. Below ${CONFIG.minCoverage * 100}% no score is given. Approval counts toward the score only with ${CONFIG.minVotesForScore} or more votes.</p>
      <p>Momentum is the change in current players between two readings 1–15 minutes apart, so it appears after about a minute on Charts or Trends. Scores built from different amounts of data are not strictly comparable.</p>
    </details>
    <p id="trend-status" class="feed-status" role="status"></p>
    <div class="panel-card"><ol id="trend-list" class="entries"></ol></div>`;
  const $ = selector => root.querySelector(selector);

  const list = createList($('#trend-list'), {
    signal,
    retry: () => feed.refresh({ force: true }),
    create({ box }) {
      const node = el('li', 'entry trend-grid'), position = el('span', 'rank value');
      const score = el('div', 'score'), scoreValue = el('b', 'value'), coverage = el('span', 'label');
      score.append(el('span', 'label', 'Pulse Score'), scoreValue, coverage);
      const metrics = el('dl', 'trend-metrics'), values = {};
      for (const [key, label] of METRICS) {
        const wrap = el('div'), value = el('span', 'value'), note = el('span', 'label'), dd = el('dd');
        dd.append(value, note);
        wrap.append(el('dt', 'label', label), dd);
        metrics.append(wrap);
        values[key] = { value, note };
      }
      const more = el('details', 'more'), breakdown = el('p');
      more.append(el('summary', '', 'Score breakdown'), breakdown);
      node.append(position, box, score, metrics, more);
      return { node, position, scoreValue, coverage, values, breakdown };
    },
    update(row, { game, rank: place }) {
      const { metrics: m, change, pulse, comparison } = game;
      set(row.position, place === null ? MISSING : `#${place}`);
      set(row.scoreValue, pulse.score === null ? 'No score' : pulse.score.toFixed(1), `value${pulse.score === null ? ' na' : ''}`);
      set(row.coverage, `${Math.round(pulse.coverage * 100)}% data`);
      const show = (key, value, note = '', tone = '') => {
        set(row.values[key].value, value, `value${value === MISSING || value === 'Pending' ? ' na' : ''}${tone}`);
        set(row.values[key].note, note);
      };
      show('momentum',
        change ? change.percent === null ? signed(change.delta, count) : signed(change.percent, percent) : 'Pending',
        change ? `${signed(change.delta, count)} players` : `${count(m.playing)} playing`,
        change?.direction === 'up' ? ' up' : change?.direction === 'down' ? ' down' : '');
      const median = comparison.visitsPerDay?.vsMedian;
      show('pace', short(m.visitsPerDay), median == null ? m.totalVisits === null ? 'total unavailable' : `${short(m.totalVisits)} total` : `${median.toFixed(1)}× chart median`);
      show('favorites', percent(m.favoriteConversion, 3), 'of visits');
      show('approval', percent(m.approvalRatio), m.totalVotes === null ? 'votes unavailable' : `${short(m.totalVotes)} votes`);
      show('updated', age(m.hoursSinceUpdate), m.updateStatus === 'unknown' ? 'unavailable' : m.updateStatus);
      set(row.breakdown, Object.entries(PARTS).map(([key, label]) => `${label} ${pulse.components[key] === null ? 'not used' : `${Math.round(pulse.components[key])}/100`} (weight ${weight(key)})`).join(' · '));
    }
  });

  function render() {
    set($('#trend-caption'), `Sorted by ${TREND_SORTS[sort].label}. Estimates from public data, not an official Roblox ranking.`);
    list.render(rank(experiences, TREND_SORTS[sort]), 'No trend data is available for this region.');
  }

  const feed = createFeed({
    prefs: context.prefs,
    status: $('#trend-status'),
    onClear(state, message) {
      experiences = []; loaded = false;
      list.message(state === 'loading' ? 'Calculating trends…' : message, state === 'error');
    },
    onData(result) {
      experiences = result.experiences; loaded = true;
      list.sync(experiences);
      render();
    }
  });

  $('#trend-sort').value = sort;
  $('#trend-sort').addEventListener('change', event => { sort = event.target.value; if (loaded) render(); }, { signal });

  let failed = false;
  await feed.refresh().catch(() => { failed = true; });
  return { refresh: feed.refresh, failed, unmount() { feed.stop(); abort.abort(); list.destroy(); root.replaceChildren(); } };
}
