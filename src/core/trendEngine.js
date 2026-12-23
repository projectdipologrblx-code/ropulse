/** RoPulse analytics engine: pure calculations, no DOM, no persistence. Scores are estimates, not Roblox statistics. */
export const CONFIG = Object.freeze({
  weights: Object.freeze({ momentum: .34, visits: .12, favorites: .18, approval: .21, freshness: .15 }),
  minCoverage: .5,          // share of total weight needed to publish a score
  momentumCapPercent: 20,   // -20% scores 0, no change 50, +20% scores 100
  visitsPerDayCap: 2_000_000,
  favoriteCapPercent: .8,
  minVotesForScore: 10,
  freshnessDecayHours: 72,
  recentHours: 72,
  staleHours: 720,
  minGapMs: 60_000,         // Worker cache TTL: closer reads may be the same data
  maxGapMs: 900_000,        // older observations are not compared
  observationStaleMs: 120_000
});

const HOUR = 3_600_000, DAY = 24 * HOUR, SKEW = 300_000;
const num = v => typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null;
const clamp = n => Math.min(100, Math.max(0, n));
const time = (v, now) => { const t = typeof v === 'string' ? Date.parse(v) : NaN; return t <= now + SKEW ? t : null; };

/** Metrics for one experience. Anything that cannot be calculated is null. */
export function computeMetrics(game, now = Date.now()) {
  const playing = num(game.playing), visits = num(game.visits), favorites = num(game.favoritedCount);
  const up = num(game.upVotes), down = num(game.downVotes);
  const created = time(game.created, now), updated = time(game.updated, now);
  const ageDays = created === null ? null : (now - created) / DAY;
  const totalVotes = up === null || down === null ? null : up + down;
  const hoursSinceUpdate = updated === null ? null : Math.max(0, now - updated) / HOUR;
  return {
    playing, totalVisits: visits,
    visitsPerDay: visits !== null && ageDays >= 1 ? visits / ageDays : null,
    favoriteConversion: favorites !== null && visits > 0 ? favorites / visits * 100 : null,
    approvalRatio: totalVotes > 0 ? up / totalVotes * 100 : null,
    totalVotes, hoursSinceUpdate,
    updateStatus: hoursSinceUpdate === null ? 'unknown' : hoursSinceUpdate <= CONFIG.recentHours ? 'recent' : hoursSinceUpdate <= CONFIG.staleHours ? 'aging' : 'stale'
  };
}

/** Player change between two observations ({ playing, at }). */
export function playerChange(previous, current) {
  if (!previous || !current) return null;
  const elapsed = current.at - previous.at;
  if (!(elapsed >= CONFIG.minGapMs && elapsed <= CONFIG.maxGapMs)) return null;
  const delta = current.playing - previous.playing;
  return {
    delta,
    percent: previous.playing > 0 ? delta / previous.playing * 100 : null,
    elapsedSeconds: elapsed / 1000,
    direction: delta > 0 ? 'up' : delta < 0 ? 'down' : 'flat'
  };
}

/** In-memory only: at most two observations per experience, separated by region and chart. */
export function createTracker() {
  const seen = new Map();
  return {
    observe(key, playing, at) {
      let entry = seen.get(key);
      const gap = entry ? at - entry.last.at : null;
      if (!entry || gap > CONFIG.maxGapMs) seen.set(key, entry = { previous: null, last: { playing, at } });
      else if (gap >= CONFIG.minGapMs) { entry.previous = entry.last; entry.last = { playing, at }; }
      for (const [k, e] of seen) if (at - e.last.at > CONFIG.maxGapMs) seen.delete(k);
      return playerChange(entry.previous, entry.last);
    }
  };
}
export const sharedTracker = createTracker();

/** Weighted mean of the available components; missing ones are excluded, not zeroed. */
export function pulseScore(metrics, change = null, weights = CONFIG.weights) {
  const components = {
    momentum: change?.percent == null ? null : clamp(50 + change.percent / CONFIG.momentumCapPercent * 50),
    visits: metrics.visitsPerDay === null ? null : clamp(Math.log1p(metrics.visitsPerDay) / Math.log1p(CONFIG.visitsPerDayCap) * 100),
    favorites: metrics.favoriteConversion === null ? null : clamp(metrics.favoriteConversion / CONFIG.favoriteCapPercent * 100),
    approval: metrics.totalVotes >= CONFIG.minVotesForScore ? clamp(metrics.approvalRatio) : null,
    freshness: metrics.hoursSinceUpdate === null ? null : clamp(Math.exp(-metrics.hoursSinceUpdate / CONFIG.freshnessDecayHours) * 100)
  };
  let sum = 0, used = 0, total = 0;
  for (const [name, weight] of Object.entries(weights)) {
    total += weight;
    if (components[name] !== null) { sum += components[name] * weight; used += weight; }
  }
  const coverage = total > 0 ? used / total : 0;
  const score = used > 0 && coverage >= CONFIG.minCoverage - 1e-9 ? Math.round(sum / used * 10) / 10 : null;
  return { score, coverage, components };
}

/** Percentile (0-100) and ratio to median within one response. */
function compare(rows, field) {
  const values = rows.map(r => r.metrics[field]).filter(v => v !== null).sort((a, b) => a - b);
  const mid = values.length >> 1;
  const median = values.length % 2 ? values[mid] : (values[mid - 1] + values[mid]) / 2;
  for (const r of rows) {
    const v = r.metrics[field], usable = v !== null && values.length > 1;
    r.comparison[field] = {
      percentile: usable ? (values.indexOf(v) + values.lastIndexOf(v)) / 2 / (values.length - 1) * 100 : null,
      vsMedian: usable && median > 0 ? v / median : null
    };
  }
}

/** Analyze an /api/charts response. Results are sorted by score, unscored last. */
export function analyze(response, { tracker = null, now = Date.now() } = {}) {
  // Server time: not checked against the device clock, which may be wrong.
  const parsed = Date.parse(response?.updated);
  const observedAt = Number.isFinite(parsed) ? parsed : null;
  // Without details, player counts come from a different source and are not comparable.
  const comparable = observedAt !== null && !response.warnings?.includes('details_unavailable');
  const ids = new Set(), rows = [];
  for (const game of Array.isArray(response?.games) ? response.games : []) {
    const id = String(game?.universeId ?? '');
    if (!id || ids.has(id)) continue;
    ids.add(id);
    const metrics = computeMetrics(game, now);
    const change = tracker && comparable && metrics.playing !== null
      ? tracker.observe(`${response.region}|${response.sortId}|${id}`, metrics.playing, observedAt) : null;
    const pulse = pulseScore(metrics, change);
    rows.push({ ...game, universeId: id, metrics, change, comparison: {}, pulse });
  }
  compare(rows, 'totalVisits');
  compare(rows, 'visitsPerDay');
  rows.sort((a, b) => (b.pulse.score ?? -1) - (a.pulse.score ?? -1) || a.universeId.localeCompare(b.universeId));
  const observationStatus = observedAt === null ? 'unknown' : now - observedAt <= CONFIG.observationStaleMs ? 'current' : 'stale';
  return { observedAt, observationStatus, experiences: rows };
}
