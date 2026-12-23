import { createLookupRoutes } from './lookup.js';

const API = 'https://apis.roblox.com';
const GAMES = 'https://games.roblox.com';
const THUMBNAILS = 'https://thumbnails.roblox.com';
const HOSTS = new Set([API, GAMES, THUMBNAILS]);
const REGIONS = new Set(['all', 'PH', 'US', 'BR', 'JP', 'GB']);
const LIMITS = new Set(['10', '25', '50', '100']);
const TTL = 60, TIMEOUT_MS = 8000, MAX_BYTES = 2_000_000, MAX_IDS = 40;

class ApiError extends Error {
  constructor(status, code, message, headers = {}) { super(message); Object.assign(this, { status, code, headers }); }
}
function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers } });
}
const count = v => typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null;
const text = (v, max = 120) => typeof v === 'string' && v ? v.slice(0, max) : null;
const isId = v => /^[1-9]\d{0,19}$/.test(v);
const hasList = key => body => Array.isArray(body?.[key]);
const now = () => new Date().toISOString();

/** Fetches allowlisted Roblox JSON. Only responses that pass `valid` are cached; `fetchOnly` skips the cache both ways. */
async function roblox(base, path, params, valid, extra = {}, { fetchOnly = false } = {}) {
  if (!HOSTS.has(base)) throw new ApiError(500, 'blocked_host', 'Upstream host is not allowed.');
  const url = new URL(path, base);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const key = new Request(url.toString()); // excludes per-request `extra` values
  const hit = fetchOnly ? null : await caches.default.match(key);
  if (hit) return hit.json();
  for (const [k, v] of Object.entries(extra)) url.searchParams.set(k, v);

  let response, raw;
  try {
    response = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(TIMEOUT_MS), ...(fetchOnly && { cache: 'no-store' }) });
    if (response.ok) raw = await response.text();
  } catch (error) {
    if (error?.name === 'TimeoutError' || error?.name === 'AbortError') throw new ApiError(504, 'upstream_timeout', 'Roblox did not respond in time.');
    throw new ApiError(502, 'upstream_network', 'Could not reach Roblox.');
  }
  if (response.status === 429) {
    const wait = response.headers.get('retry-after');
    throw new ApiError(429, 'rate_limited', 'Roblox rate limit reached. Try again shortly.', { 'retry-after': /^\d{1,4}$/.test(wait) ? wait : '60' });
  }
  if (!response.ok) throw Object.assign(new ApiError(502, 'upstream_status', `Roblox returned status ${response.status}.`), { upstream: response.status });
  if (raw.length > MAX_BYTES) throw new ApiError(502, 'upstream_too_large', 'Roblox response was too large.');
  let body;
  try { body = JSON.parse(raw); } catch { throw new ApiError(502, 'upstream_invalid_json', 'Roblox returned invalid JSON.'); }
  if (!valid(body)) throw new ApiError(502, 'upstream_unexpected', 'Roblox returned an unexpected response.');
  if (fetchOnly) return body;
  try { await caches.default.put(key, new Response(raw, { headers: { 'content-type': 'application/json', 'cache-control': `public, max-age=${TTL}` } })); }
  catch { /* caching is best effort */ }
  return body;
}

async function details(ids) {
  const body = await roblox(GAMES, '/v1/games', { universeIds: ids.join(',') }, hasList('data'));
  return body.data.filter(Boolean).map(g => ({
    universeId: String(g.id), rootPlaceId: g.rootPlaceId ? String(g.rootPlaceId) : null,
    name: text(g.name), creator: text(g.creator?.name, 100), created: text(g.created, 40), updated: text(g.updated, 40),
    playing: count(g.playing), visits: count(g.visits), favoritedCount: count(g.favoritedCount)
  }));
}
async function votes(ids) {
  const body = await roblox(GAMES, '/v1/games/votes', { universeIds: ids.join(',') }, hasList('data'));
  return body.data.filter(Boolean).map(v => ({ universeId: String(v.id), upVotes: count(v.upVotes), downVotes: count(v.downVotes) }));
}
async function thumbnails(ids) {
  const body = await roblox(THUMBNAILS, '/v1/games/icons', { universeIds: ids.join(','), size: '150x150', format: 'Webp', isCircular: 'false' }, hasList('data'));
  return body.data.filter(Boolean).map(i => ({ universeId: String(i.targetId), iconUrl: i.state === 'Completed' && /^https:\/\/[a-z0-9.-]+\.rbxcdn\.com\//i.test(i.imageUrl) ? i.imageUrl : null }));
}

async function charts(region) {
  // Explore requires a sessionId; a random one is sent and kept out of the cache key.
  const session = { sessionId: crypto.randomUUID() };
  const country = region === 'all' ? 'all' : region.toLowerCase();
  const { sorts } = await roblox(API, '/explore-api/v1/get-sorts', { country }, hasList('sorts'), session);
  const usable = sorts.filter(s => typeof s?.sortId === 'string');
  const sort = usable.find(s => s.sortId === 'top-playing-now') || usable.find(s => s.contentType === 'Games');
  if (!sort) throw new ApiError(502, 'upstream_unexpected', 'Roblox returned no game chart.');
  const content = await roblox(API, '/explore-api/v1/get-sort-content', { sortId: sort.sortId, country }, hasList('games'), session);
  const raw = content.games.filter(g => isId(String(g?.universeId))).slice(0, MAX_IDS);
  const base = { region, sortId: sort.sortId, updated: now(), cacheTtlSeconds: TTL };
  if (!raw.length) return { ...base, games: [], warnings: [] };

  const ids = raw.map(g => String(g.universeId)).sort();
  const warnings = [];
  const byId = async (name, load) => {
    try { return new Map((await load(ids)).map(x => [x.universeId, x])); }
    catch { warnings.push(`${name}_unavailable`); return new Map(); }
  };
  const [info, rating, icon] = await Promise.all([byId('details', details), byId('votes', votes), byId('thumbnails', thumbnails)]);
  const games = raw.map(g => {
    const id = String(g.universeId), d = info.get(id), v = rating.get(id);
    return {
      universeId: id,
      rootPlaceId: d?.rootPlaceId || (g.rootPlaceId ? String(g.rootPlaceId) : null),
      name: d?.name || text(g.name) || 'Unknown experience',
      creator: d?.creator || 'Unknown creator',
      created: d?.created || null, updated: d?.updated || null,
      playing: d?.playing ?? count(g.playerCount),
      visits: d?.visits ?? null, favoritedCount: d?.favoritedCount ?? null,
      upVotes: v?.upVotes ?? count(g.totalUpVotes), downVotes: v?.downVotes ?? count(g.totalDownVotes),
      iconUrl: icon.get(id)?.iconUrl || null
    };
  });
  return { ...base, games, warnings };
}

async function servers(placeId, limit, cursor, order) {
  const params = { limit, sortOrder: order, ...(cursor && { cursor }) };
  const body = await roblox(GAMES, `/v1/games/${placeId}/servers/Public`, params, hasList('data'));
  const list = body.data.filter(Boolean).slice(0, 100).map(s => ({
    // Only a short prefix leaves the Worker: enough to de-duplicate, not to identify a join target.
    key: typeof s.id === 'string' ? s.id.slice(0, 8) : '', playing: count(s.playing), maxPlayers: count(s.maxPlayers), fps: count(s.fps), ping: count(s.ping)
  }));
  return { placeId, servers: list, count: list.length, nextCursor: body.nextPageCursor || null, updated: now() };
}

function universeIds(query) {
  const ids = [...new Set((query.get('universeIds') || '').split(','))];
  if (ids.length > MAX_IDS || !ids.every(isId)) throw new ApiError(400, 'invalid_ids', `universeIds must be 1-${MAX_IDS} numeric IDs.`);
  return ids.sort();
}

const ROUTES = {
  ...createLookupRoutes({ roblox, ApiError, API, GAMES, THUMBNAILS }),
  '/api/health': () => ({ ok: true, service: 'RoPulse', version: '1.0.0', database: false }),
  '/api/charts': query => {
    const value = query.get('region') || 'all';
    const region = value.toLowerCase() === 'all' ? 'all' : value.toUpperCase();
    if (!REGIONS.has(region)) throw new ApiError(400, 'invalid_region', 'Unsupported region.');
    return charts(region);
  },
  '/api/games': async query => ({ games: await details(universeIds(query)) }),
  '/api/votes': async query => ({ votes: await votes(universeIds(query)) }),
  '/api/thumbnails': async query => ({ thumbnails: await thumbnails(universeIds(query)) }),
  '/api/servers': query => {
    const placeId = query.get('placeId') || '', limit = query.get('limit') || '100', cursor = query.get('cursor') || '', order = query.get('order') || 'Desc';
    if (!isId(placeId)) throw new ApiError(400, 'invalid_place_id', 'A valid numeric placeId is required.');
    if (!LIMITS.has(limit)) throw new ApiError(400, 'invalid_limit', 'limit must be 10, 25, 50 or 100.');
    if (!/^[\w=+/.-]{0,1000}$/.test(cursor)) throw new ApiError(400, 'invalid_cursor', 'Invalid cursor.');
    if (order !== 'Asc' && order !== 'Desc') throw new ApiError(400, 'invalid_order', 'order must be Asc or Desc.');
    return servers(placeId, limit, cursor, order);
  }
};

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    if (request.method !== 'GET') return json({ error: 'Method not allowed.' }, 405, { allow: 'GET' });
    if (!Object.hasOwn(ROUTES, url.pathname)) return json({ error: 'Not found.' }, 404);
    try { return json(await ROUTES[url.pathname](url.searchParams)); }
    catch (error) {
      if (error instanceof ApiError) return json({ error: error.message, code: error.code }, error.status, error.headers);
      console.error(error);
      return json({ error: 'Unexpected server error.', code: 'internal' }, 500);
    }
  }
};
