/**
 * The one temporary lookup session of this tab: cooldown, recent searches, the active
 * experience, its 3-minute polling and snapshots. Kept in memory, mirrored only to
 * sessionStorage (to survive reloads and tab discards) and wiped after 3 idle minutes.
 * "Idle" means the tab is hidden, closed, discarded or the device is asleep.
 * Independent of the chart feeds: it shares no state or timers with them.
 */
import { api } from './api.js';
import { parseQuery } from './lookupInput.js';

export const COOLDOWN_MS = 30_000, POLL_MS = 180_000, IDLE_MS = 180_000;
export const STORE_KEY = 'ropulse_lookup_tmp_v1';
const HEARTBEAT_MS = 10_000, TIMEOUT_MS = 20_000, MAX_SNAPSHOTS = 40, MAX_HISTORY = 5;
export const METRICS = ['playing', 'visits', 'favorites', 'upVotes', 'downVotes'];

const blank = () => ({ lastActive: 0, cooldownUntil: 0, history: [], query: '', mode: 'auto', results: null, warnings: [], view: 'search', shown: false, lookup: null });
const snapshot = (experience, at) => ({ at, ...Object.fromEntries(METRICS.map(k => [k, experience[k] ?? null])) });

/** Change in one metric between two snapshots; null if either side is unknown. */
export function delta(from, to, key) {
  if (!from || !to || from === to || from[key] == null || to[key] == null) return null;
  return to[key] - from[key];
}

export function createLookupSession({
  request = api, storage = safeStorage(), now = () => Date.now(), doc = globalThis.document, win = globalThis.window,
  setTimer = (f, ms) => setTimeout(f, ms), clearTimer = t => clearTimeout(t)
} = {}) {
  let state = blank(), notice = '', searching = false, searchError = '', started = false;
  let searchRequest = null, pollRequest = null, pollTimer = null, beatTimer = null;
  const listeners = new Set();
  const hidden = () => doc?.visibilityState === 'hidden';
  const hasData = () => !!(state.lookup || state.results || state.history.length || state.query || searching);

  function save() {
    try {
      if (hasData() || state.cooldownUntil > now()) storage?.setItem(STORE_KEY, JSON.stringify(state));
      else storage?.removeItem(STORE_KEY);
    } catch { /* storage full or blocked: memory still works */ }
  }
  const emit = () => { for (const f of listeners) f(); };
  const commit = () => { save(); schedule(); emit(); };

  function stopRequests() {
    searchRequest?.abort(); pollRequest?.abort();
    searchRequest = pollRequest = null; searching = false;
  }

  /** Removes everything temporary. A running cooldown is all that stays. */
  function wipe(message = '') {
    stopRequests();
    state = { ...blank(), cooldownUntil: state.cooldownUntil };
    searchError = ''; notice = message;
    commit();
  }

  function expired() {
    if (!hasData() || now() - state.lastActive < IDLE_MS) return false;
    wipe('Your temporary search data was cleared after 3 minutes of inactivity.');
    return true;
  }

  function schedule() {
    clearTimer(pollTimer); clearTimer(beatTimer); pollTimer = beatTimer = null;
    if (!started || !hasData()) return;
    // Hidden: one timer to purge on time. Visible: heartbeat plus the next poll.
    if (hidden()) { beatTimer = setTimer(() => { if (!expired()) schedule(); }, Math.max(0, state.lastActive + IDLE_MS - now())); return; }
    beatTimer = setTimer(beat, HEARTBEAT_MS);
    const next = state.lookup?.nextAt;
    if (next != null && !pollRequest) pollTimer = setTimer(() => { pollTimer = null; if (!expired()) poll(); }, Math.max(0, next - now()));
  }

  /** A long gap between beats means the device slept, so check before refreshing the stamp. */
  function beat() {
    if (!hidden() && !expired()) { state.lastActive = now(); save(); }
    schedule();
  }

  async function timed(controller, path) {
    const timer = setTimer(() => controller.abort(), TIMEOUT_MS);
    try { return await request(path, { signal: controller.signal }); }
    catch (error) { throw controller.signal.aborted ? Object.assign(new Error('The request timed out.'), { status: 504 }) : error; }
    finally { clearTimer(timer); }
  }

  async function poll() {
    const lookup = state.lookup;
    if (!lookup || pollRequest) return;
    const controller = pollRequest = new AbortController();
    lookup.attemptAt = now(); lookup.nextAt = null; lookup.loading = true;
    emit();
    let wait = POLL_MS;
    try {
      const body = await timed(controller, `/api/lookup/experience?universeId=${lookup.universeId}`);
      if (pollRequest !== controller || state.lookup !== lookup) return;
      if (body?.experience?.universeId !== lookup.universeId) throw new Error('The response did not match this experience.');
      const snap = snapshot(body.experience, now());
      lookup.data = body.experience;
      lookup.warnings = body.warnings || [];
      lookup.baseline ||= snap;
      lookup.snaps = [...lookup.snaps, snap].slice(-MAX_SNAPSHOTS);
      lookup.peak = max(lookup.peak, snap.playing); lookup.low = min(lookup.low, snap.playing);
      lookup.error = '';
    } catch (error) {
      if (pollRequest !== controller || state.lookup !== lookup) return;
      lookup.error = error.message || 'Could not reach RoPulse.';
      if (error.code === 'not_found') wait = null;
      else if (error.status === 429) wait = Math.max(POLL_MS, (error.retryAfter || 0) * 1000);
    }
    pollRequest = null;
    lookup.loading = false;
    lookup.nextAt = wait === null ? null : now() + wait;
    commit();
  }

  const cooldownLeft = () => Math.max(0, Math.ceil((state.cooldownUntil - now()) / 1000));

  async function search(input, mode = 'auto') {
    expired();
    const left = cooldownLeft();
    if (left) return { ok: false, reason: 'cooldown', message: `Please wait ${left} seconds before searching again.` };
    const parsed = parseQuery(input, mode);
    if (parsed.error) return { ok: false, reason: 'input', message: parsed.error };
    searchRequest?.abort();
    const controller = searchRequest = new AbortController();
    const q = String(input).trim();
    searching = true; searchError = ''; notice = '';
    Object.assign(state, { query: q, mode, results: null, warnings: [], view: 'search', lastActive: now(), cooldownUntil: now() + COOLDOWN_MS });
    state.history = [{ q, mode }, ...state.history.filter(h => h.q !== q)].slice(0, MAX_HISTORY);
    commit();
    try {
      const body = await timed(controller, `/api/lookup/search?${new URLSearchParams(parsed)}`);
      if (searchRequest !== controller) return { ok: false, reason: 'superseded' };
      state.results = Array.isArray(body.results) ? body.results : [];
      state.warnings = body.warnings || [];
    } catch (error) {
      if (searchRequest !== controller) return { ok: false, reason: 'superseded' };
      searchError = error.message;
      if (error.status === 429) state.cooldownUntil = Math.max(state.cooldownUntil, now() + (error.retryAfter || 0) * 1000);
    }
    searching = false; searchRequest = null;
    commit();
    return searchError ? { ok: false, reason: 'error', message: searchError } : { ok: true, count: state.results.length };
  }

  /** Opens an experience. A different one replaces the active lookup completely. */
  function open({ universeId, name, iconUrl }) {
    if (expired()) return;
    state.view = 'details'; state.lastActive = now(); notice = '';
    if (state.lookup?.universeId !== universeId) {
      pollRequest?.abort(); pollRequest = null;
      state.lookup = { universeId, name, iconUrl, startedAt: now(), data: null, warnings: [], baseline: null, snaps: [], peak: null, low: null, error: '', loading: false, attemptAt: 0, nextAt: null };
      poll();
    }
    commit();
  }

  function end() {
    pollRequest?.abort(); pollRequest = null;
    state.lookup = null; state.view = 'search';
    notice = 'Lookup ended. Tracking stopped and its readings were discarded.';
    commit();
  }

  /** Manual retry after a failure, never within 30 s of the previous attempt. */
  function retry() {
    const lookup = state.lookup;
    if (!lookup || !lookup.error || pollRequest || expired() || now() - lookup.attemptAt < COOLDOWN_MS) return false;
    poll();
    return true;
  }

  function restore() {
    let saved = null;
    try { saved = JSON.parse(storage?.getItem(STORE_KEY) || 'null'); } catch { /* unreadable: discard below */ }
    const valid = saved && Array.isArray(saved.history) && Number.isFinite(saved.lastActive) && (!saved.lookup || Array.isArray(saved.lookup.snaps));
    if (!valid) { try { storage?.removeItem(STORE_KEY); } catch { /* blocked */ } return; }
    state = { ...blank(), ...saved };
    state.cooldownUntil = Math.min(Number(state.cooldownUntil) || 0, now() + 3_600_000);
    if (expired()) return;
    if (state.lookup) {
      // A request cut off by the reload is retried after the cooldown window, not at once.
      if (state.lookup.loading) { state.lookup.loading = false; state.lookup.nextAt = state.lookup.attemptAt + COOLDOWN_MS; }
    }
    if (!hidden()) state.lastActive = now();
  }

  function visibility() {
    if (expired()) return;
    // Leaving or returning both mark the moment; expiry above has already judged the gap.
    state.lastActive = now();
    save(); schedule(); emit();
  }
  function resume() { if (!hidden() && !expired()) { state.lastActive = now(); save(); schedule(); emit(); } }
  function leave() { if (!hidden() && !expired()) { state.lastActive = now(); save(); } }

  return {
    start() {
      if (started) return;
      started = true;
      restore();
      doc?.addEventListener('visibilitychange', visibility);
      win?.addEventListener('focus', resume); win?.addEventListener('pageshow', resume); win?.addEventListener('pagehide', leave);
      commit();
    },
    stop() {
      started = false; stopRequests(); clearTimer(pollTimer); clearTimer(beatTimer);
      doc?.removeEventListener('visibilitychange', visibility);
      win?.removeEventListener('focus', resume); win?.removeEventListener('pageshow', resume); win?.removeEventListener('pagehide', leave);
    },
    subscribe(f) { listeners.add(f); return () => listeners.delete(f); },
    get: () => ({ ...state, searching, searchError, notice }),
    search, open, end, retry, cooldownLeft,
    clear: () => wipe('Temporary search data cleared.'),
    /** Whether the lookup panel is on screen, so a reload can return to it. */
    setShown(shown) { state.shown = shown; save(); },
    showSearch() { state.view = 'search'; commit(); },
    showDetails() { if (state.lookup) { state.view = 'details'; commit(); } }
  };
}

const max = (a, b) => b === null ? a : a === null ? b : Math.max(a, b);
const min = (a, b) => b === null ? a : a === null ? b : Math.min(a, b);
function safeStorage() { try { return globalThis.sessionStorage; } catch { return null; } }

export const lookupSession = createLookupSession();
