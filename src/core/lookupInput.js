/** Turns what the visitor typed into a search request. Pure: no network, no storage. */
export const MODES = { auto: 'Auto-detect', name: 'Name', place: 'Place ID', universe: 'Universe ID' };
const isId = v => /^[1-9]\d{0,15}$/.test(v) && Number.isSafeInteger(Number(v));
const fail = error => ({ error });

function fromUrl(text) {
  let url;
  try { url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`); } catch { return fail('That link could not be read.'); }
  if (!/(^|\.)roblox\.com$/i.test(url.hostname)) return fail('Only roblox.com game links are supported.');
  const fromPath = url.pathname.match(/^(?:\/[a-z]{2}(?:-[a-z]{2})?)?\/games\/(\d+)(?:\/|$)/i)?.[1];
  const value = fromPath || url.searchParams.get('placeId') || '';
  if (isId(value)) return { type: 'place', q: value };
  return fail('No Place ID in that link. Copy the game page link (roblox.com/games/…). Share links need a Roblox sign-in, so RoPulse cannot open them.');
}

export function parseQuery(input, mode = 'auto') {
  const text = String(input ?? '').trim();
  if (!text) return fail('Enter a name, game link or ID.');
  if (/^https?:\/\//i.test(text) || /^([a-z0-9-]+\.)*roblox\.com\//i.test(text)) return fromUrl(text);
  if (mode === 'place' || mode === 'universe') return isId(text) ? { type: mode, q: text } : fail('That ID must be a positive number.');
  if (mode === 'auto' && /^\d+$/.test(text)) return isId(text) ? { type: 'id', q: text } : fail('That is not a valid ID.');
  if (text.length < 2 || text.length > 80) return fail('Names must be 2 to 80 characters.');
  return { type: 'name', q: text };
}
