const DB_NAME = 'ropulse-static-assets';
const DB_VERSION = 1;
const STORE = 'experiences';
let dbPromise;

function openDB() {
  if (!('indexedDB' in globalThis)) return Promise.reject(new Error('IndexedDB is unavailable in this browser.'));
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'universeId' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Unable to open asset cache.'));
    request.onblocked = () => reject(new Error('Asset cache upgrade is blocked by another tab.'));
  });
  return dbPromise;
}

export async function ready() { const db = await openDB(); return db.objectStoreNames.contains(STORE); }
export async function get(universeId) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readonly');
    const req = tx.objectStore(STORE).get(String(universeId));
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}
/** Read-modify-write in one transaction, so concurrent writes cannot drop fields. */
async function update(universeId, change) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite'), store = tx.objectStore(STORE);
    let value;
    const req = store.get(String(universeId));
    req.onsuccess = () => { value = change(req.result || null); store.put(value); };
    tx.oncomplete = () => resolve(value);
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
}
export async function putMetadata(record) {
  if (!record?.universeId) return;
  return update(record.universeId, previous => ({
    universeId: String(record.universeId), name: String(record.name || previous?.name || 'Unknown experience').slice(0, 120),
    creator: String(record.creator || previous?.creator || 'Unknown creator').slice(0, 100),
    created: record.created || previous?.created || null,
    iconBlob: previous?.iconBlob || null
  }));
}
export async function putIcon(universeId, blob) {
  if (!universeId || !(blob instanceof Blob) || blob.size > 30_000) return;
  await update(universeId, current => ({ universeId: String(universeId), name: current?.name || '', creator: current?.creator || '', created: current?.created || null, iconBlob: blob }));
  return true;
}
export async function getIcon(universeId) { const item = await get(universeId); return item?.iconBlob || null; }
export async function getOrFetchIcon(universeId, fallbackUrl) {
  const cached = await getIcon(universeId).catch(() => null);
  if (cached) return URL.createObjectURL(cached);
  if (!fallbackUrl) return '';
  try {
    const response = await fetch(fallbackUrl, { mode: 'cors', credentials: 'omit' });
    if (!response.ok) return fallbackUrl;
    const blob = await response.blob();
    if (blob.type === 'image/webp' && blob.size <= 30_000) await putIcon(universeId, blob).catch(() => {});
    return URL.createObjectURL(blob);
  } catch { return fallbackUrl; }
}
