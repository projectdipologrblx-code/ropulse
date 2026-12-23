export async function api(path, options = {}) {
  const response = await fetch(path, { ...options, headers: { Accept: 'application/json', ...(options.headers || {}) }, cache: 'no-store' });
  let body;
  try { body = await response.json(); } catch { throw new Error(`RoPulse API returned invalid JSON (${response.status}).`); }
  if (!response.ok || body?.error) {
    throw Object.assign(new Error(body?.error || `RoPulse API request failed (${response.status}).`),
      { status: response.status, code: body?.code, retryAfter: Number(response.headers.get('retry-after')) || 0 });
  }
  return body;
}
const REUSE_MS = 20_000; // below the 30 s poll, so polling still fetches
const recent = new Map(); // memory only: at most one chart per region

export async function getCharts(region = 'all', { signal, force = false } = {}) {
  const hit = recent.get(region);
  if (!force && hit && Date.now() - hit.at < REUSE_MS) return hit.body;
  const body = await api(`/api/charts?region=${encodeURIComponent(region)}`, { signal });
  recent.set(region, { at: Date.now(), body });
  return body;
}
export const getServers = (placeId, { order = 'Desc', cursor = '', signal } = {}) =>
  api(`/api/servers?${new URLSearchParams({ placeId, order, ...(cursor && { cursor }) })}`, { signal });
