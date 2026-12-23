/** Presentation helpers: formatting, filtering and ordering. Metrics come from trendEngine.js. */
export const MISSING = '—';
const full = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });

export const count = v => v == null ? MISSING : full.format(v);
export const short = v => v == null ? MISSING : compact.format(v);
export const percent = (v, digits = 1) => v == null ? MISSING : `${v.toFixed(digits)}%`;
export const signed = (v, format) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${format(Math.abs(v))}`;

export function age(hours) {
  if (hours == null) return MISSING;
  if (hours < 1) return '<1 h ago';
  return hours < 48 ? `${Math.floor(hours)} h ago` : `${Math.floor(hours / 24)} d ago`;
}

export const CHART_SORTS = {
  playing: { label: 'Current players', value: g => g.metrics.playing },
  visits: { label: 'Total visits', value: g => g.metrics.totalVisits },
  change: { label: 'Player change', value: g => g.change?.percent ?? null }
};
export const TREND_SORTS = {
  score: { label: 'Pulse Score', value: g => g.pulse.score },
  momentum: { label: 'Player momentum', value: g => g.change?.percent ?? null },
  pace: { label: 'Visits per day', value: g => g.metrics.visitsPerDay },
  visits: { label: 'Total visits', value: g => g.metrics.totalVisits },
  favorites: { label: 'Favorite conversion', value: g => g.metrics.favoriteConversion },
  approval: { label: 'Approval ratio', value: g => g.metrics.approvalRatio },
  updated: { label: 'Recently updated', value: g => g.metrics.hoursSinceUpdate, ascending: true }
};

/** Highest first (unless ascending). Unavailable values go last and get no rank. */
export function rank(experiences, { value, ascending = false }) {
  const known = experiences.filter(g => value(g) !== null);
  known.sort((a, b) => (ascending ? value(a) - value(b) : value(b) - value(a)) || a.universeId.localeCompare(b.universeId));
  return [
    ...known.map((game, i) => ({ game, rank: i + 1 })),
    ...experiences.filter(g => value(g) === null).map(game => ({ game, rank: null }))
  ];
}

/** Filtering keeps each experience's rank within the whole chart. */
export function search(ranked, query) {
  const needle = query.trim().toLowerCase();
  return needle ? ranked.filter(({ game }) => [game.name, game.creator].some(v => String(v ?? '').toLowerCase().includes(needle))) : ranked;
}

/** Community Pulse rules. Thresholds keep tiny samples from topping a list. */
export const PULSE = Object.freeze({ minVotes: 100, minVisits: 10_000, recentHours: 72, rows: 8 });
export function communitySections(experiences) {
  const list = (keep, value, ascending = false) => rank(experiences.filter(keep), { value, ascending }).slice(0, PULSE.rows).map(r => r.game);
  const m = g => g.metrics;
  return [
    { key: 'approval', title: 'Highest approval', rule: `Upvotes ÷ all votes, at least ${PULSE.minVotes} votes.`,
      games: list(g => m(g).approvalRatio !== null && m(g).totalVotes >= PULSE.minVotes, g => m(g).approvalRatio),
      metric: g => `${percent(m(g).approvalRatio)} · ${short(m(g).totalVotes)} votes` },
    { key: 'conversion', title: 'Favorite conversion', rule: `Favorites ÷ visits × 100, at least ${short(PULSE.minVisits)} visits.`,
      games: list(g => m(g).favoriteConversion !== null && m(g).totalVisits >= PULSE.minVisits, g => m(g).favoriteConversion),
      metric: g => `${percent(m(g).favoriteConversion, 3)} · ${short(m(g).totalVisits)} visits` },
    { key: 'recent', title: 'Recently updated', rule: `Updated in the last ${PULSE.recentHours} hours. ${experiences.filter(g => m(g).hoursSinceUpdate === null).length} with unknown update time are left out.`,
      games: list(g => m(g).hoursSinceUpdate !== null && m(g).hoursSinceUpdate <= PULSE.recentHours, g => m(g).hoursSinceUpdate, true),
      metric: g => age(m(g).hoursSinceUpdate) }
  ];
}
