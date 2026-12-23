/** Experience Search and Experience Details. A view over lookupSession: unmounting never ends tracking. */
import { COOLDOWN_MS, delta, lookupSession as session } from '../core/lookupSession.js';
import { MODES } from '../core/lookupInput.js';
import { MISSING, count, percent, short, signed } from '../core/view.js';
import { el, set } from './shared.js';

const SECTIONS = [['overview', 'Overview'], ['activity', 'Player Activity'], ['engagement', 'Engagement Statistics'], ['game', 'Game Information'], ['creator', 'Creator Information'], ['tracking', 'Tracking Information']];
const WARNINGS = { icons_unavailable: 'Icons are unavailable right now.', votes_unavailable: 'Votes are unavailable for this reading.', place_lookup_unavailable: 'The Place ID lookup failed, so only Universe ID matches are shown.' };
const MATCH = { place: 'Matched as Place ID', universe: 'Matched as Universe ID' };
const time = at => new Date(at).toLocaleTimeString();
const date = v => Number.isFinite(Date.parse(v)) ? new Date(v).toLocaleDateString(undefined, { dateStyle: 'medium' }) : null;
const yesNo = v => v === null || v === undefined ? null : v ? 'Yes' : 'No';
const clock = seconds => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

function button(label, onClick, signal, className = 'control') {
  const node = el('button', className, label);
  node.type = 'button';
  node.addEventListener('click', onClick, { signal });
  return node;
}
/** <dl> of label/value cards. A third item is the change line. */
function stats(rows, className = 'lk-stats') {
  const list = el('dl', className);
  for (const [label, value, change] of rows) {
    const box = el('div', 'lk-stat');
    box.append(el('dt', 'label', label), el('dd', `value${value === MISSING ? ' na' : ''}`, value));
    if (change) box.append(el('dd', `lk-change ${change.tone || ''}`, change.text));
    list.append(box);
  }
  return list;
}
function facts(rows) {
  const list = el('dl', 'lk-facts');
  for (const [label, value] of rows) list.append(el('dt', '', label), el('dd', value == null ? 'na' : '', value ?? 'Not available'));
  return list;
}
function link(label, href) {
  const a = el('a', 'control lk-link', label);
  a.href = href; a.target = '_blank'; a.rel = 'noopener noreferrer';
  return a;
}
function icon(url, size) {
  const img = el('img', 'lk-icon');
  img.alt = ''; img.width = img.height = size; img.referrerPolicy = 'no-referrer';
  if (url) img.src = url; else img.classList.add('lk-blank');
  return img;
}
function change(from, to, key, since) {
  const d = delta(from, to, key);
  if (d === null) return { text: from && to && from !== to ? 'Change unavailable' : 'Change pending' };
  return { text: `${d ? signed(d, count) : 'No change'} ${since}`, tone: d > 0 ? 'up' : d < 0 ? 'down' : '' };
}

/** Line of player readings, spaced by time. */
function chart(snaps) {
  const points = snaps.filter(s => s.playing !== null);
  if (points.length < 2) return el('p', 'note', 'The chart appears after a second reading, about 3 minutes after the first.');
  const values = points.map(p => p.playing), high = Math.max(...values), low = Math.min(...values);
  const t0 = points[0].at, span = points.at(-1).at - t0 || 1;
  const coords = points.map(p => `${((p.at - t0) / span * 300).toFixed(1)},${(high === low ? 50 : 92 - (p.playing - low) / (high - low) * 84).toFixed(1)}`).join(' ');
  const figure = el('figure', 'lk-chart');
  const ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg'), line = document.createElementNS(ns, 'polyline');
  for (const [k, v] of Object.entries({ viewBox: '0 0 300 100', preserveAspectRatio: 'none', role: 'img', 'aria-label': `Players from ${count(values[0])} at ${time(t0)} to ${count(values.at(-1))} at ${time(points.at(-1).at)}` })) svg.setAttribute(k, v);
  for (const [k, v] of Object.entries({ points: coords, fill: 'none', stroke: '#00D8FF', 'stroke-width': '2', 'vector-effect': 'non-scaling-stroke', 'stroke-linejoin': 'round' })) line.setAttribute(k, v);
  svg.append(line);
  const range = el('div', 'lk-axis');
  range.append(el('span', '', `High ${count(high)}`), el('span', '', `Low ${count(low)}`));
  const axis = el('figcaption', 'lk-axis');
  axis.append(el('span', '', time(t0)), el('span', '', time(points.at(-1).at)));
  figure.append(range, svg, axis);
  return figure;
}

function sectionBodies(L) {
  const d = L.data, latest = L.snaps.at(-1), previous = L.snaps.at(-2), base = L.baseline;
  const votes = d.upVotes === null || d.downVotes === null ? null : d.upVotes + d.downVotes;
  const approval = votes > 0 ? d.upVotes / votes * 100 : null;
  const conversion = d.favorites !== null && d.visits > 0 ? d.favorites / d.visits * 100 : null;

  const head = el('div', 'lk-hero'), words = el('div');
  words.append(el('h3', '', d.name || 'Unnamed experience'), el('p', 'note', d.creator.name ? `By ${d.creator.name}` : 'Creator not available'));
  head.append(icon(d.iconUrl, 72), words);
  const overview = [head, stats([['Players now', count(d.playing), change(previous, latest, 'playing', 'since last reading')], ['Total visits', short(d.visits)], ['Favorites', short(d.favorites)], ['Approval', percent(approval)]])];
  if (d.rootPlaceId) overview.push(link('Open on Roblox', `https://www.roblox.com/games/${d.rootPlaceId}`));

  const creatorPath = !d.creator.id ? null : d.creator.type === 'Group' ? `communities/${d.creator.id}` : d.creator.type === 'User' ? `users/${d.creator.id}/profile` : null;
  const creator = [facts([['Name', d.creator.name], ['Type', d.creator.type], ['ID', d.creator.id], ['Verified badge', yesNo(d.creator.verified)]])];
  if (creatorPath) creator.push(link('Open creator on Roblox', `https://www.roblox.com/${creatorPath}`));

  return {
    overview,
    activity: [stats([
      ['Players now', count(d.playing)],
      ['Since last reading', delta(previous, latest, 'playing') === null ? MISSING : signed(delta(previous, latest, 'playing'), count)],
      ['Since tracking began', L.snaps.length < 2 || delta(base, latest, 'playing') === null ? MISSING : signed(delta(base, latest, 'playing'), count)],
      ['Highest reading', count(L.peak)], ['Lowest reading', count(L.low)]
    ]), chart(L.snaps)],
    engagement: [stats([
      ['Visits', count(d.visits), change(base, latest, 'visits', 'since start')],
      ['Favorites', count(d.favorites), change(base, latest, 'favorites', 'since start')],
      ['Upvotes', count(d.upVotes), change(base, latest, 'upVotes', 'since start')],
      ['Downvotes', count(d.downVotes), change(base, latest, 'downVotes', 'since start')],
      ['Approval', percent(approval)], ['Favorites per visit', percent(conversion, 3)]
    ])],
    game: [el('p', `lk-description${d.description ? '' : ' note'}`, d.description || 'No description available.'), facts([
      ['Genre', d.genre], ['Subgenre', d.subgenre], ['Max players per server', d.maxPlayers === null ? null : count(d.maxPlayers)],
      ['Paid access', d.price === null ? null : `${count(d.price)} Robux`], ['Created', date(d.created)], ['Last updated', date(d.updated)],
      ['Avatar type', d.avatarType], ['Private servers allowed', yesNo(d.privateServers)], ['Copying allowed', yesNo(d.copyingAllowed)],
      ['Universe ID', d.universeId], ['Root Place ID', d.rootPlaceId]
    ])],
    creator
  };
}

export async function mount(root) {
  const abort = new AbortController(), { signal } = abort;
  root.innerHTML = `
    <p id="lk-live" class="sr-only" role="status"></p>
    <p id="lk-notice" class="feed-status"></p>
    <div id="lk-search-view">
      <form id="lk-form" class="panel-card lk-form" novalidate>
        <label class="lk-field"><span class="label">Name, game link or ID</span>
          <input id="lk-query" class="control" type="search" maxlength="300" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="search" aria-describedby="lk-hint lk-error"></label>
        <label class="lk-mode"><span class="label">Search as</span><select id="lk-mode" class="control">${Object.entries(MODES).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></label>
        <button id="lk-submit" class="control lk-primary" type="submit">Search</button>
        <p id="lk-error" class="lk-error" role="alert"></p>
        <p id="lk-hint" class="note">One search every 30 seconds. Nothing is saved: searches are cleared when you close the tab or leave it for 3 minutes.</p>
      </form>
      <div id="lk-active" class="panel-card lk-active" hidden></div>
      <div id="lk-history" class="lk-history" hidden></div>
      <div id="lk-results"></div>
    </div>
    <div id="lk-details" hidden></div>`;
  const $ = id => root.querySelector(`#lk-${id}`);
  const announce = message => { set($('live'), ''); set($('live'), message); };
  let built = '', drawn = '', listDrawn = '', activeDrawn = '', historyDrawn = '', noticed = '', wasCooling = session.cooldownLeft() > 0;
  const bodies = new Map();
  let status, actions, retryButton;

  function buildDetails(universeId) {
    built = universeId; drawn = ''; bodies.clear();
    const bar = el('div', 'lk-bar');
    bar.append(button('Back to search', () => { session.showSearch(); $('query').focus(); }, signal), button('End lookup', () => { session.end(); $('query').focus(); }, signal, 'control lk-danger'));
    const title = el('h2', 'lk-title', 'Experience Details');
    title.tabIndex = -1;
    status = el('p', 'feed-status'); status.setAttribute('role', 'status');
    retryButton = button('Try again', () => { session.retry(); }, signal);
    actions = el('div', 'lk-retry'); actions.append(retryButton);
    const sections = SECTIONS.map(([key, label]) => {
      const box = el('details', 'panel-card lk-section'), body = el('div', 'lk-body');
      box.open = key === 'overview';
      box.append(el('summary', '', label), body);
      bodies.set(key, body);
      return box;
    });
    $('details').replaceChildren(bar, title, status, actions, ...sections);
    title.focus({ preventScroll: true });
  }

  function renderDetails(L) {
    if (built !== L.universeId) buildDetails(L.universeId);
    const latest = L.snaps.at(-1);
    const message = L.error ? `${L.error} ${latest ? `Showing the reading from ${time(latest.at)}.` : ''}${L.nextAt ? ' RoPulse will try again at the next check.' : ''}`
      : L.loading ? (latest ? 'Checking for new numbers…' : 'Loading experience…')
      : [latest ? `Updated ${time(latest.at)}` : '', ...L.warnings.map(w => WARNINGS[w] || w)].filter(Boolean).join('. ');
    status.dataset.tone = L.error ? 'error' : L.warnings.length ? 'warn' : '';
    set(status, message);
    actions.hidden = !L.error;
    const key = `${latest?.at || 0}|${L.snaps.length}`;
    if (key !== drawn || !L.data) {
      drawn = key;
      const content = L.data ? sectionBodies(L) : null;
      for (const [name] of SECTIONS) if (name !== 'tracking') {
        bodies.get(name).replaceChildren(...(content ? content[name] : [el('p', 'note', L.loading ? 'Loading…' : 'No data was received for this experience.')]));
      }
    }
    tick();
  }

  function renderTracking(L) {
    const body = bodies.get('tracking');
    if (!body) return;
    const left = L.nextAt ? Math.max(0, Math.ceil((L.nextAt - Date.now()) / 1000)) : null;
    body.replaceChildren(facts([
      ['Tracking since', time(L.startedAt)], ['Last successful reading', L.snaps.length ? time(L.snaps.at(-1).at) : 'None yet'],
      ['Next check', L.loading ? 'Checking now' : left === null ? 'Stopped' : `In ${clock(left)}`],
      ['Readings held', String(L.snaps.length)], ['Check interval', 'Every 3 minutes'], ['Kept', 'In this tab only; cleared after 3 minutes away']
    ]));
  }

  function renderResults(s) {
    const key = JSON.stringify([s.searching, s.searchError, s.results, s.warnings]);
    if (key === listDrawn) return;
    listDrawn = key;
    const out = $('results');
    const note = text => el('div', 'panel-card entry-state', text);
    if (s.searching) return out.replaceChildren(note('Searching Roblox…'));
    if (s.searchError) return out.replaceChildren(note(`${s.searchError} Search again when the countdown ends.`));
    if (!s.results) return out.replaceChildren(note('Search for an experience to see its live numbers.'));
    if (!s.results.length) return out.replaceChildren(note('No public experience matched. Check the spelling or ID, or try another search type.'));
    const list = el('ul', 'entries panel-card');
    for (const r of s.results) {
      const item = el('li'), row = button('', () => session.open(r), signal, 'entry lk-result');
      const words = el('span', 'lk-words');
      words.append(el('span', 'lk-name', r.name || 'Unnamed experience'),
        el('span', 'note', [r.creator || 'Creator not available', MATCH[r.matchedBy]].filter(Boolean).join(' · ')),
        el('span', 'value', r.playing === null ? 'Player count unavailable' : `${count(r.playing)} playing`));
      row.append(icon(r.iconUrl, 48), words);
      item.append(row); list.append(item);
    }
    out.replaceChildren(...s.warnings.map(w => el('p', 'feed-status', WARNINGS[w] || w)), list);
  }

  function tick() {
    const s = session.get(), left = session.cooldownLeft(), submit = $('submit');
    set(submit, left ? `Wait ${left} s` : 'Search');
    submit.setAttribute('aria-disabled', String(left > 0));
    if (wasCooling && !left) announce('You can search again.');
    wasCooling = left > 0;
    if (s.lookup) {
      renderTracking(s.lookup);
      if (retryButton) retryButton.disabled = s.lookup.loading || Date.now() - s.lookup.attemptAt < COOLDOWN_MS;
    }
  }

  function render() {
    const s = session.get(), details = s.view === 'details' && s.lookup;
    set($('notice'), s.notice);
    if (s.notice && s.notice !== noticed) announce(s.notice);
    noticed = s.notice;
    $('search-view').hidden = !!details;
    $('details').hidden = !details;
    if (!s.lookup && built) { built = ''; bodies.clear(); $('details').replaceChildren(); status = actions = retryButton = null; }
    // Wiped or expired data must also leave the screen.
    if (!s.query && $('query').dataset.saved) $('query').value = '';
    $('query').dataset.saved = s.query;

    // Rebuild buttons only when their content changes, so a focus event cannot swallow a tap.
    const activeKey = s.lookup ? s.lookup.data?.name || s.lookup.name || 'an experience' : '';
    $('active').hidden = !s.lookup;
    if (activeKey !== activeDrawn) {
      activeDrawn = activeKey;
      $('active').replaceChildren(...(activeKey ? [el('span', 'lk-words', `Tracking ${activeKey}`),
        button('Open details', () => session.showDetails(), signal), button('End lookup', () => session.end(), signal, 'control lk-danger')] : []));
    }
    const historyKey = JSON.stringify(s.history);
    $('history').hidden = !s.history.length;
    if (historyKey !== historyDrawn) {
      historyDrawn = historyKey;
      $('history').replaceChildren(...(s.history.length ? [el('span', 'note', 'Recent'),
        ...s.history.map(h => button(h.q, () => { $('query').value = h.q; $('mode').value = h.mode; $('query').focus(); }, signal, 'control lk-chip')),
        button('Clear all', () => { session.clear(); $('query').focus(); }, signal, 'control lk-danger')] : []));
    }
    renderResults(s);
    if (details) renderDetails(s.lookup); else tick();
  }

  const initial = session.get();
  $('query').value = initial.query; $('mode').value = initial.mode;
  $('form').addEventListener('submit', async event => {
    event.preventDefault();
    set($('error'), '');
    const pending = session.search($('query').value, $('mode').value);
    if (session.get().searching) announce('Searching. The next search is available in 30 seconds.');
    const outcome = await pending;
    if (signal.aborted) return;
    if (outcome.ok) announce(`${outcome.count} ${outcome.count === 1 ? 'result' : 'results'} found.`);
    else if (outcome.reason === 'input' || outcome.reason === 'cooldown') set($('error'), outcome.message);
    else if (outcome.reason === 'error') announce(outcome.message);
  }, { signal });
  $('query').addEventListener('input', () => set($('error'), ''), { signal });
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    if (!$('details').hidden) { session.showSearch(); $('query').focus(); }
    else if (document.activeElement === $('query')) { $('query').value = ''; set($('error'), ''); }
  }, { signal });

  session.setShown(true);
  const unsubscribe = session.subscribe(render);
  const timer = setInterval(tick, 1000);
  render();
  // No `refresh`: the app's chart polling and force-sync never touch this session.
  return { unmount() { session.setShown(false); unsubscribe(); clearInterval(timer); abort.abort(); root.replaceChildren(); } };
}
