/**
 * Temporary Experience Search routes. Every upstream read is uncached (`fetchOnly`),
 * and nothing about a lookup is kept in the Worker after the response is sent.
 */
const RESULT_LIMIT = 12;

export function createLookupRoutes({ roblox, ApiError, API, GAMES, THUMBNAILS }) {
  const isId = v => /^[1-9]\d{0,15}$/.test(v) && Number.isSafeInteger(Number(v));
  const id = v => isId(String(v ?? '')) ? String(v) : null;
  const num = v => typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null;
  const str = (v, max) => typeof v === 'string' && v.trim() ? v.slice(0, max) : null;
  const flag = v => typeof v === 'boolean' ? v : null;
  const list = key => body => Array.isArray(body?.[key]);
  const get = (base, path, params, valid) => roblox(base, path, params, valid, {}, { fetchOnly: true });

  async function games(ids) {
    const body = await get(GAMES, '/v1/games', { universeIds: ids.join(',') }, list('data'));
    return body.data.filter(g => g && id(g.id));
  }

  /** Icons are decoration: a failure only adds a warning. */
  async function icons(ids, warnings) {
    try {
      const body = await get(THUMBNAILS, '/v1/games/icons', { universeIds: ids.join(','), size: '150x150', format: 'Webp', isCircular: 'false' }, list('data'));
      return new Map(body.data.filter(Boolean).map(i => [String(i.targetId),
        i.state === 'Completed' && /^https:\/\/[a-z0-9.-]+\.rbxcdn\.com\//i.test(i.imageUrl) ? i.imageUrl : null]));
    } catch { warnings.push('icons_unavailable'); return new Map(); }
  }

  /** null when the Place ID does not exist. Other failures are thrown. */
  async function universeOfPlace(placeId) {
    try {
      const body = await get(API, `/universes/v1/places/${placeId}/universe`, {}, b => b !== null && typeof b === 'object' && 'universeId' in b);
      return id(body.universeId);
    } catch (error) {
      if (error.upstream === 400 || error.upstream === 404) return null;
      throw error;
    }
  }

  async function byName(term) {
    const body = await get(API, '/search-api/omni-search',
      { searchQuery: term, sessionId: crypto.randomUUID(), pageType: 'all' }, list('searchResults'));
    const seen = new Set(), results = [];
    for (const group of body.searchResults) {
      for (const item of Array.isArray(group?.contents) ? group.contents : []) {
        const universeId = id(item?.universeId);
        if (!universeId || item.isSponsored === true || !str(item.name, 120) || seen.has(universeId)) continue;
        seen.add(universeId);
        results.push({ universeId, rootPlaceId: id(item.rootPlaceId), name: str(item.name, 120), creator: str(item.creatorName, 100), playing: num(item.playerCount), matchedBy: 'name' });
      }
    }
    return results.slice(0, RESULT_LIMIT);
  }

  /** Resolves a number as a Place ID, a Universe ID, or both. */
  async function byId(value, type, warnings) {
    const wanted = new Map(); // universeId -> how it matched
    let placeError = null;
    if (type !== 'universe') {
      try {
        const universeId = await universeOfPlace(value);
        if (universeId) wanted.set(universeId, 'place');
      } catch (error) {
        if (type === 'place' || error.status === 429) throw error;
        placeError = error;
        warnings.push('place_lookup_unavailable');
      }
    }
    if (type !== 'place' && !wanted.has(value)) wanted.set(value, 'universe');
    if (!wanted.size) return [];
    const found = new Map((await games([...wanted.keys()])).map(g => [String(g.id), g]));
    // An unanswered Place ID lookup must not be reported as "nothing found".
    if (!found.size && placeError) throw placeError;
    return [...wanted].filter(([key]) => found.has(key)).map(([key, matchedBy]) => {
      const g = found.get(key);
      return { universeId: key, rootPlaceId: id(g.rootPlaceId), name: str(g.name, 120), creator: str(g.creator?.name, 100), playing: num(g.playing), matchedBy };
    });
  }

  async function search(query) {
    const type = query.get('type') || 'name', q = (query.get('q') || '').trim();
    if (!['name', 'id', 'place', 'universe'].includes(type)) throw new ApiError(400, 'invalid_type', 'Unsupported search type.');
    if (type === 'name' ? q.length < 2 || q.length > 80 : !isId(q)) {
      throw new ApiError(400, 'invalid_query', type === 'name' ? 'Enter 2 to 80 characters.' : 'Enter a valid numeric ID.');
    }
    const warnings = [];
    const results = type === 'name' ? await byName(q) : await byId(q, type, warnings);
    const art = results.length ? await icons(results.map(r => r.universeId), warnings) : new Map();
    return { results: results.map(r => ({ ...r, iconUrl: art.get(r.universeId) || null })), warnings };
  }

  async function experience(query) {
    const universeId = query.get('universeId') || '';
    if (!isId(universeId)) throw new ApiError(400, 'invalid_universe_id', 'A valid numeric universeId is required.');
    const warnings = [];
    const votes = get(GAMES, '/v1/games/votes', { universeIds: universeId }, list('data'))
      .then(b => b.data.find(v => String(v?.id) === universeId) || null)
      .catch(() => { warnings.push('votes_unavailable'); return null; });
    const [rows, vote, art] = await Promise.all([games([universeId]), votes, icons([universeId], warnings)]);
    const g = rows.find(row => String(row.id) === universeId);
    if (!g) throw new ApiError(404, 'not_found', 'Roblox returned no public experience for this ID. It may be private or removed.');
    return {
      observedAt: new Date().toISOString(),
      warnings,
      experience: {
        universeId, rootPlaceId: id(g.rootPlaceId), name: str(g.name, 120), description: str(g.description, 4000), iconUrl: art.get(universeId) || null,
        playing: num(g.playing), visits: num(g.visits), favorites: num(g.favoritedCount),
        upVotes: num(vote?.upVotes), downVotes: num(vote?.downVotes),
        maxPlayers: num(g.maxPlayers), created: str(g.created, 40), updated: str(g.updated, 40),
        genre: str(g.genre_l1, 60) || str(g.genre, 60), subgenre: str(g.genre_l2, 60),
        price: num(g.price), avatarType: str(g.universeAvatarType, 40),
        copyingAllowed: flag(g.copyingAllowed), privateServers: flag(g.createVipServersAllowed),
        creator: { id: id(g.creator?.id), name: str(g.creator?.name, 100), type: str(g.creator?.type, 20), verified: flag(g.creator?.hasVerifiedBadge) }
      }
    };
  }

  return { '/api/lookup/search': search, '/api/lookup/experience': experience };
}
