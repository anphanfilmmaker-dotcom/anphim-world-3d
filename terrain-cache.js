/**
 * terrain-cache.js
 * Deterministic IndexedDB binary cache for AN PHIM 3D Campus terrain, splatmap,
 * world-backdrop mesh, ocean depth/wave maps, and forest/boulder scatter arrays.
 *
 * - Keyed by a 64-bit FNV-1a fingerprint of layout revision, building footprints,
 *   district slots/access roads, sun direction, and schema version -> auto-invalidates
 *   whenever campus geometry or layout changes.
 * - Pass `?nocache=1` in the URL to force a cold rebuild & refresh the cache.
 * - Always fails gracefully (e.g. private browsing / Node scripts) with zero impact.
 */

const DB_NAME = 'anphim_campus_binary_cache_v1';
const STORE_NAME = 'blobs';
export const TERRAIN_CACHE_SCHEMA = 'v3.33-20261231-unified-lake-river-no-sw-stream';

function fnv1a(str, seed) {
  let h = seed >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

export function isCacheBypassed() {
  if (typeof location === 'undefined') return true;
  try {
    return new URLSearchParams(location.search).get('nocache') === '1';
  } catch {
    return false;
  }
}

export function computeCampusCacheFingerprint(L, P) {
  const parts = [
    TERRAIN_CACHE_SCHEMA,
    L?.layoutRevision || '',
    JSON.stringify(P?.lighting?.sunPosition || null),
    JSON.stringify((L?.buildings || []).map(b => [b.id, b.position, b.gridFootprint, b.size, b.rotation])),
    JSON.stringify(L?.schedule ? [L.schedule.position, L.schedule.size] : null),
    JSON.stringify(L?.clientDistricts || null)
  ];
  const payload = parts.join('|');
  return fnv1a(payload, 0x811c9dc5) + fnv1a(payload, 0x9e3779b9);
}

let _dbPromise = null;
function openDB() {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (_dbPromise) return _dbPromise;
  _dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return _dbPromise;
}

export async function idbGetBlob(key, timeoutMs = 450) {
  if (isCacheBypassed()) return null;
  const db = await openDB();
  if (!db) return null;
  return new Promise((resolve) => {
    let settled = false;
    const done = (val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(val);
    };
    const timer = setTimeout(() => done(null), timeoutMs);
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(key);
      req.onsuccess = () => done(req.result || null);
      req.onerror = () => done(null);
    } catch {
      done(null);
    }
  });
}

export function idbPutBlob(key, value) {
  openDB().then(db => {
    if (!db) return;
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(value, key);
    } catch {
      // Ignore quota / private-mode write errors silently
    }
  }).catch(() => {});
}

/**
 * Prefetches terrain, backdrop, and scatter cache entries concurrently during Step 1.
 * Returns `{ fingerprint, terrain, backdrop, scatter }` with nulls on miss/bypass.
 */
export async function preloadCampusBinaryCache(L, P) {
  const fingerprint = computeCampusCacheFingerprint(L, P);
  if (isCacheBypassed()) {
    return { fingerprint, terrain: null, backdrop: null, scatter: null, walkSdf: null, juncSdf: null, bypassed: true };
  }
  const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
  const terrainKey = globalThis.__ANPHIM_MOBILE__ ? `terrain:mob:${fingerprint}` : `terrain:${fingerprint}`;
  const [terrain, backdrop, scatter, walkSdf, juncSdf] = await Promise.all([
    idbGetBlob(terrainKey, 450),
    idbGetBlob(`backdrop:${fingerprint}`, 450),
    idbGetBlob(`scatter:${fingerprint}`, 450),
    idbGetBlob(`walkSdf:${fingerprint}`, 450),
    idbGetBlob(`juncSdf:${fingerprint}`, 450)
  ]);
  const ms = typeof performance !== 'undefined' ? Math.round(performance.now() - t0) : 0;
  if (terrain || backdrop || scatter || walkSdf || juncSdf) {
    console.log(
      `[TerrainCache] Preloaded (${ms}ms): terrain=${!!terrain}, backdrop=${!!backdrop}, scatter=${!!scatter}, walkSdf=${!!walkSdf}, juncSdf=${!!juncSdf} [fp=${fingerprint.slice(0, 8)}]`
    );
  }
  return { fingerprint, terrain, backdrop, scatter, walkSdf, juncSdf, bypassed: false, preloadMs: ms };
}
