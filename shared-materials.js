import * as T from 'three';
import { applyStoneGrain } from './paving-pattern.js';

/**
 * Centralized Shared Materials Registry for AN PHIM World 3D Campus (WebGPU + TSL v3).
 * Reuses single material instances across architecture, roads, gardens, nature, and props
 * to minimize unique WebGPU DXC shader pipelines and Frame 1 compile time.
 */

const _cache = new Map();
let _archPalette = null;

export function registerArchPalette(M) {
  _archPalette = M;
  if (M && typeof M === 'object') {
    for (const mat of Object.values(M)) {
      if (mat && typeof mat === 'object' && mat.isMaterial) {
        mat.userData = { ...(mat.userData || {}), isSharedArchPalette: true };
      }
    }
  }
}

export function getArchPalette() {
  return _archPalette;
}

export function getSharedMat(key, factory) {
  let m = _cache.get(key);
  if (!m) {
    m = factory();
    _cache.set(key, m);
  }
  return m;
}

/**
 * Shared Road & Paving Materials (used by modular-roads.js, hq-gardens.js, ecosystem-design.js)
 */
export function getSharedRoadMaterials(asphaltHex = 0x59646a) {
  const protect = m => { m.userData = { ...(m.userData || {}), noDedup: true }; return m; };
  return {
    asphaltRoadMat: getSharedMat(`road:asphalt:${asphaltHex}`, () =>
      protect(applyStoneGrain(new T.MeshStandardNodeMaterial({ color: asphaltHex, roughness: 0.86 }), 0.75))
    ),
    curbMat: getSharedMat('road:curb', () =>
      protect(new T.MeshStandardNodeMaterial({ color: 0xb4bcc6, roughness: 0.78 }))
    ),
    sidewalkMat: getSharedMat('road:sidewalk', () =>
      protect(new T.MeshStandardNodeMaterial({ color: 0xd9d4c8, roughness: 0.85 }))
    ),
    whiteLineMat: getSharedMat('road:whiteLine', () =>
      protect(new T.MeshBasicNodeMaterial({ color: 0xf8fafc, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6 }))
    ),
    roadStripeMat: getSharedMat('road:stripe', () =>
      protect(new T.MeshStandardNodeMaterial({
        color: 0xf8fafc,
        roughness: 0.35,
        polygonOffset: true,
        polygonOffsetFactor: -4,
        polygonOffsetUnits: -4
      }))
    )
  };
}

/**
 * Shared Nature & Landscape Materials (used by cozy-nature.js, hq-gardens.js, landscape-polish.js)
 */
export function getSharedNatureMaterials() {
  return {
    vertexColorFlat: getSharedMat('nature:vcFlat', () =>
      new T.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.86, flatShading: true })
    ),
    vertexColorSmooth: getSharedMat('nature:vcSmooth', () =>
      new T.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.80, flatShading: false })
    ),
    whiteRockFlat: getSharedMat('nature:whiteRockFlat', () =>
      new T.MeshStandardNodeMaterial({ color: 0xffffff, roughness: 0.84, metalness: 0.03, flatShading: true })
    ),
    whiteStoneSmooth: getSharedMat('nature:whiteStoneSmooth', () =>
      new T.MeshStandardNodeMaterial({ color: 0xffffff, roughness: 0.88, metalness: 0.03 })
    ),
    warmLamp: getSharedMat('shared:warmLamp', () =>
      _archPalette?.warmLamp || new T.MeshStandardNodeMaterial({ color: '#FFF6E5', emissive: '#FFD993', emissiveIntensity: 1.8, roughness: 0.22 })
    ),
    soil: getSharedMat('nature:soil', () =>
      new T.MeshStandardNodeMaterial({ color: 0x3d352b, roughness: 0.96 })
    ),
    turf: getSharedMat('nature:turf', () =>
      new T.MeshStandardNodeMaterial({ color: '#729d50', roughness: 0.96 })
    ),
    bushGreen: getSharedMat('nature:bushGreen', () =>
      new T.MeshStandardNodeMaterial({ color: 0x5c9a3e, roughness: 0.86, metalness: 0.02 })
    ),
    bushDeep: getSharedMat('nature:bushDeep', () =>
      new T.MeshStandardNodeMaterial({ color: 0x3f7f3a, roughness: 0.88, metalness: 0.02 })
    )
  };
}
