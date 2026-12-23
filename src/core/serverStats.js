/** Normalization and summaries for one retrieved sample of public servers. */
const whole = v => Number.isInteger(v) && v >= 0 ? v : null;
const positive = v => typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null;

export function normalize(raw) {
  const playing = whole(raw?.playing), max = whole(raw?.maxPlayers) || null;
  return {
    key: typeof raw?.key === 'string' ? raw.key : '',
    playing, max,
    fill: playing === null || max === null ? null : playing / max * 100,
    open: playing === null || max === null ? null : Math.max(0, max - playing),
    fps: positive(raw?.fps), ping: positive(raw?.ping)
  };
}

/** Appends a page. A server seen again (it moved between pages) is replaced, not counted twice. */
export function merge(current, page) {
  const out = [...current], at = new Map(out.flatMap((s, i) => s.key ? [[s.key, i]] : []));
  for (const s of page.map(normalize)) {
    if (s.key && at.has(s.key)) out[at.get(s.key)] = s;
    else { if (s.key) at.set(s.key, out.length); out.push(s); }
  }
  return out;
}

export const BANDS = ['0–24%', '25–49%', '50–74%', '75–99%', 'Full'];

export function summarize(servers) {
  const valid = servers.filter(s => s.fill !== null), fills = valid.map(s => s.fill);
  const bands = BANDS.map(() => 0);
  for (const fill of fills) bands[fill >= 100 ? 4 : Math.floor(fill / 25)]++;
  return {
    retrieved: servers.length, valid: valid.length, excluded: servers.length - valid.length,
    players: valid.length ? valid.reduce((sum, s) => sum + s.playing, 0) : null,
    average: valid.length ? fills.reduce((a, b) => a + b, 0) / valid.length : null,
    highest: valid.length ? Math.max(...fills) : null,
    lowest: valid.length ? Math.min(...fills) : null,
    bands
  };
}

export const SERVER_SORTS = {
  most: { label: 'Most players', value: s => s.playing, direction: -1 },
  least: { label: 'Fewest players', value: s => s.playing, direction: 1 },
  open: { label: 'Most open slots', value: s => s.open, direction: -1 }
};
export function sortServers(servers, { value, direction }) {
  return [...servers].sort((a, b) => (value(a) === null) - (value(b) === null) || (value(a) - value(b)) * direction);
}
