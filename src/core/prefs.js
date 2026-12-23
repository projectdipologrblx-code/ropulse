const KEY = 'ropulse_preferences_v1';
const REGIONS = new Set(['all', 'PH', 'US', 'BR', 'JP', 'GB']);
const PANELS = new Set(['charts', 'trends', 'telemetry', 'pulse']);
const SORTS = new Set(['playing', 'visits', 'change']);
const DEFAULTS = Object.freeze({ region: 'all', panel: 'charts', sort: 'playing', ropulse_booted: false });

function read() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw || raw.length > 10_000) return { ...DEFAULTS };
    const value = JSON.parse(raw);
    return {
      region: REGIONS.has(value.region) ? value.region : DEFAULTS.region,
      panel: PANELS.has(value.panel) ? value.panel : DEFAULTS.panel,
      sort: SORTS.has(value.sort) ? value.sort : DEFAULTS.sort,
      ropulse_booted: value.ropulse_booted === true
    };
  } catch { return { ...DEFAULTS }; }
}

let state = read();
function write() {
  try { localStorage.setItem(KEY, JSON.stringify(state)); }
  catch (error) { console.warn('RoPulse preferences could not be saved.', error); }
}
export const prefs = {
  get() { return { ...state }; },
  setRegion(region) { if (REGIONS.has(region)) { state.region = region; write(); } return state.region; },
  setPanel(panel) { if (PANELS.has(panel)) { state.panel = panel; write(); } return state.panel; },
  setSort(sort) { state.sort = SORTS.has(sort) ? sort : 'playing'; write(); return state.sort; },
  hasBooted() { return state.ropulse_booted; },
  markBooted() { state.ropulse_booted = true; write(); },
  readiness() { try { const probe = '__ropulse_probe__'; localStorage.setItem(probe, '1'); localStorage.removeItem(probe); return true; } catch { return false; } }
};
