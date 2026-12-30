/**
 * studio-building-ops.js
 * Shared per-part appearance (color & PBR material presets), custom/cloned added parts,
 * and Night Architectural Light Fixtures (Line LED, Ceiling Light, Wall Uplight, Glow Panel)
 * used identically by BOTH Xưởng Tòa Nhà 3D (`building-studio.html`) and main Campus (`main.js` + `day-night.js`).
 */
import * as T from 'three';
import { applyPartCornerRounding, hasCornerRounding } from './part-corner-round.js';
import { getArchPalette } from './shared-materials.js';
import { applyArchSurfaceTSL } from './tsl-shaders/tsl-architecture.js';

/**
 * Building-only architectural material registry mapped 1:1 to Campus Master Palette (`architecture.js` M).
 * Strictly excludes lights (`Đèn Hắt Ấm`), terrain/road/district materials, and duplicate flat materials
 * so Building Studio never spawns unnecessary materials or WebGPU shader pipelines.
 */
export const STUDIO_MATERIAL_PRESETS = {
  travertine:     { label: 'Đá Travertine',  paletteKey: 'travertine',     archSurface: 'travertine', color: '#f6f4ef', roughness: 0.50, metalness: 0.00 },
  glass:          { label: 'Kính Teal',      paletteKey: 'glass',          archSurface: 'glass',      color: '#2f847c', roughness: 0.08, metalness: 0.16, preferHqGlass: true },
  darkMetal:      { label: 'Thép Đen',       paletteKey: 'dark',           color: '#1f2428', roughness: 0.42, metalness: 0.58, aliasKeys: ['metal'] },
  orange:         { label: 'Cam AN PHIM',    paletteKey: 'orange',         archSurface: 'anodized',   color: '#f27c38', roughness: 0.28, metalness: 0.34 },
  wood:           { label: 'Gỗ Tuyết Tùng',  paletteKey: 'walk',           archSurface: 'wood',       color: '#9a6b46', roughness: 0.65, metalness: 0.00 },
  metal:          { label: 'Thép Sáng',      paletteKey: 'hvacMetal',      color: '#d8dfe5', roughness: 0.42, metalness: 0.32, aliasKeys: ['solarFrame'] },
  gold:           { label: 'Đồng Thau',      paletteKey: 'gold',           color: '#c4a469', roughness: 0.30, metalness: 0.75 },
  frostedGlass:   { label: 'Kính Mờ',        paletteKey: 'frostedGlass',   color: '#78b8a8', roughness: 0.14, metalness: 0.15, transparent: true, opacity: 0.44 },
  terracotta:     { label: 'Ngói Đất Nung',  paletteKey: 'terracotta',     archSurface: 'rooftiles',  color: '#ea9e74', roughness: 0.78, metalness: 0.00 },
  roofDark:       { label: 'Mái Xám Phiến',  paletteKey: 'roofDark',       color: '#3f484e', roughness: 0.58, metalness: 0.22 },
  tealRoof:       { label: 'Mái Xanh Đậm',   paletteKey: 'tealRoof',       color: '#2b6e63', roughness: 0.55, metalness: 0.08, aliasKeys: ['bankGreen', 'supabaseDark'] },
  umbrellaFabric: { label: 'Vải Dù Kem',     paletteKey: 'umbrellaFabric', archSurface: 'fabric',     color: '#f5ecd9', roughness: 0.88, metalness: 0.00 },
  supabaseGreen:  { label: 'Xanh Supabase',  paletteKey: 'supabaseGreen',  color: '#3ecf8e', roughness: 0.20, metalness: 0.20 },
  plaster:        { label: 'Vữa Plaster PBR', paletteKey: 'plasterPbr',    archSurface: 'stucco',     color: '#e6e3dd', roughness: 0.86, metalness: 0.00, alwaysAvailable: true },
  rock:           { label: 'Đá Rock PBR',     paletteKey: 'rockPbr',       archSurface: 'rock',       color: '#9c9284', roughness: 0.84, metalness: 0.00, alwaysAvailable: true },
  burlap:         { label: 'Vải Bố PBR',      paletteKey: 'burlapPbr',     archSurface: 'burlap',     color: '#b99b72', roughness: 0.92, metalness: 0.00, doubleSide: true, alwaysAvailable: true }
};

// Backwards-compatible aliases if an older JSON config ever referenced removed presets
const LEGACY_PRESET_ALIAS = {
  concrete: 'travertine'
};

const _fallbackPresetCache = new Map();
const _tintedMatCache = new Map();

export function normalizeMaterialPresetKey(key) {
  if (!key || typeof key !== 'string') return null;
  if (Object.prototype.hasOwnProperty.call(STUDIO_MATERIAL_PRESETS, key)) return key;
  if (Object.prototype.hasOwnProperty.call(LEGACY_PRESET_ALIAS, key)) return LEGACY_PRESET_ALIAS[key];
  return null;
}

function findBuildingCustomGlassMaterial(buildingRoot) {
  if (!buildingRoot || typeof buildingRoot.traverse !== 'function') return null;
  let found = null;
  buildingRoot.traverse(o => {
    if (found || !o.isMesh || !o.material) return;
    const m = Array.isArray(o.material) ? o.material[0] : o.material;
    if (m && (
      m.userData?.hqInteriorParallax || m.userData?.archSurfaceApplied === 'glass-hq' ||
      m.userData?.bankInteriorParallax || m.userData?.archSurfaceApplied === 'glass-bank'
    )) {
      found = m;
    }
  });
  return found;
}

/**
 * Resolves a building-only preset directly to the shared Campus Master Material instance
 * (`getArchPalette()` / building's native `glass-hq`) — spawning ZERO extra materials or pipelines!
 */
export function resolveStudioPresetMaterial(presetKey, buildingRoot = null) {
  const M = getArchPalette();
  // Legacy safety if an old JSON saved `emissive`
  if (presetKey === 'emissive' && M?.warmLamp) return M.warmLamp;

  const normKey = normalizeMaterialPresetKey(presetKey);
  if (!normKey) return null;
  const preset = STUDIO_MATERIAL_PRESETS[normKey];

  if (preset.preferHqGlass) {
    const customGlass = findBuildingCustomGlassMaterial(buildingRoot);
    if (customGlass) return customGlass;
  }

  if (M) {
    const direct = M[preset.paletteKey];
    if (direct) return direct;
    if (Array.isArray(preset.aliasKeys)) {
      for (const ak of preset.aliasKeys) {
        if (M[ak]) return M[ak];
      }
    }
  }

  // Fallback if createArchitecture() has not run yet (e.g. isolated unit tests or early outdoor-amenity load)
  let fb = _fallbackPresetCache.get(normKey);
  if (!fb) {
    const MatCtor = T.MeshStandardNodeMaterial || T.MeshStandardMaterial;
    fb = new MatCtor({
      color: new T.Color(preset.color),
      roughness: preset.roughness,
      metalness: preset.metalness,
      transparent: !!preset.transparent,
      opacity: preset.opacity ?? 1.0,
      side: preset.doubleSide ? T.DoubleSide : T.FrontSide
    });
    if (preset.archSurface && T.MeshStandardNodeMaterial) {
      fb = applyArchSurfaceTSL(fb, preset.archSurface);
    }
    fb.userData = { ...(fb.userData || {}), isCachedStudioMat: true, studioPresetKey: normKey };
    _fallbackPresetCache.set(normKey, fb);
  }
  return fb;
}

/**
 * Identifies which STUDIO_MATERIAL_PRESETS key a mesh's current material matches
 * (supports exact Master Palette reference matching + HQ cloned surface matching).
 */
export function detectMeshMaterialPreset(mesh) {
  if (!mesh || !mesh.isMesh) return null;
  const explicit = normalizeMaterialPresetKey(mesh.userData?.materialPreset);
  if (explicit) return explicit;
  const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
  if (!mat) return null;
  if (mat.userData?.studioPresetKey) return normalizeMaterialPresetKey(mat.userData.studioPresetKey);

  const M = getArchPalette();
  for (const [key, preset] of Object.entries(STUDIO_MATERIAL_PRESETS)) {
    if (M) {
      if (M[preset.paletteKey] && mat === M[preset.paletteKey]) return key;
      if (Array.isArray(preset.aliasKeys) && preset.aliasKeys.some(ak => M[ak] && mat === M[ak])) return key;
    }
  }
  const surf = mat.userData?.archSurfaceApplied;
  if (surf === 'glass-hq' || surf === 'glass-bank' || surf === 'glass' || mat.userData?.hqInteriorParallax || mat.userData?.bankInteriorParallax) return 'glass';
  if (surf === 'travertine') return 'travertine';
  if (surf === 'anodized') return 'orange';
  if (surf === 'wood') return 'wood';
  if (surf === 'rooftiles') return 'terracotta';
  if (surf === 'fabric') return 'umbrellaFabric';
  if (surf === 'stucco') return 'plaster';
  if (surf === 'rock') return 'rock';
  if (surf === 'burlap') return 'burlap';
  return null;
}

/**
 * Returns architectural material preset keys used on `buildingRoot` PLUS universal PBR Studio presets
 * (`plaster`, `rock`, `burlap`) so they are immediately selectable on every building & outdoor amenity!
 */
export function getBuildingMaterialPresetKeys(buildingRoot) {
  const allKeys = Object.keys(STUDIO_MATERIAL_PRESETS);
  if (!buildingRoot || typeof buildingRoot.traverse !== 'function') {
    return ['travertine', 'glass', 'darkMetal', 'orange', 'wood', 'metal', 'plaster', 'rock', 'burlap'];
  }
  const present = new Set();
  buildingRoot.traverse(o => {
    if (!o.isMesh || !o.material) return;
    if (o.userData?.isStudioLight || o.userData?.hqNightShowcase || o.parent?.userData?.hqNightShowcase) return;
    if (o.parent?.name === 'hq-f1-hollow') return;
    const key = detectMeshMaterialPreset(o);
    if (key) present.add(key);
  });
  if (present.size === 0) {
    ['travertine', 'darkMetal', 'orange', 'wood', 'gold'].forEach(k => present.add(k));
  }
  for (const [key, preset] of Object.entries(STUDIO_MATERIAL_PRESETS)) {
    if (preset.alwaysAvailable) present.add(key);
  }
  const ordered = allKeys.filter(k => present.has(k));
  return ordered.length > 0 ? ordered : ['travertine', 'glass', 'darkMetal', 'orange', 'plaster', 'rock', 'burlap'];
}

function normalizeMaterialScale(val) {
  const n = Number(val);
  if (!Number.isFinite(n) || n <= 0) return 1.0;
  return +T.MathUtils.clamp(n, 0.2, 5.0).toFixed(2);
}

function normalizeMaterialRotation(val) {
  const n = Number(val);
  if (!Number.isFinite(n)) return 0;
  const wrapped = ((Math.round(n) % 360) + 360) % 360;
  return wrapped === 360 ? 0 : wrapped;
}

function getCachedVariantMaterial(baseMat, colorHex = null, presetKey = null, materialScale = 1.0, materialRotation = 0) {
  const hex = colorHex ? String(colorHex).trim().toLowerCase() : '';
  const scale = normalizeMaterialScale(materialScale);
  const rotDeg = normalizeMaterialRotation(materialRotation);
  const baseId = presetKey || baseMat?.uuid || 'std';
  const cacheKey = `${baseId}|${hex}|s${scale.toFixed(2)}|r${rotDeg}`;
  let cached = _tintedMatCache.get(cacheKey);
  if (cached) return cached;

  if (baseMat && typeof baseMat.clone === 'function') {
    cached = baseMat.clone();
    cached.userData = { ...(baseMat.userData || {}), isCachedStudioMat: true, isSharedArchPalette: false };
    if (hex && cached.color) cached.color.set(hex);
  } else {
    cached = new T.MeshStandardMaterial({ color: new T.Color(hex || '#cccccc'), roughness: 0.65, metalness: 0.08 });
    cached.userData = { isCachedStudioMat: true };
  }
  cached.userData.archUvScale = 1.0 / scale;
  cached.userData.archUvRot = (rotDeg * Math.PI) / 180;
  if (presetKey) cached.userData.studioPresetKey = presetKey;
  _tintedMatCache.set(cacheKey, cached);
  return cached;
}

export const STUDIO_LIGHT_COLORS = [
  { id: 'warm2700', label: 'Vàng Ấm 2700K',  hex: '#ffd28a' },
  { id: 'amber',    label: 'Hổ Phách Cam',   hex: '#ff9442' },
  { id: 'neutral',  label: 'Trắng Ấm 4000K', hex: '#fff6e5' },
  { id: 'cool6500', label: 'Trắng Lạnh',     hex: '#d6f2ff' },
  { id: 'teal',     label: 'Xanh Teal',      hex: '#34e8d4' }
];

export const STUDIO_LIGHT_SHAPES = {
  led_strip: {
    name: '💡 Line Đèn LED',
    defaultScale: { x: 4.0, y: 0.08, z: 0.08 },
    defaultColor: '#ffd28a',
    defaultIntensity: 3.2,
    defaultCastRadius: 0.0,
    lightOffset: [0, 0, 0.8],
    spawnY: 4.45
  },
  ceiling_light: {
    name: '🔆 Đèn Trần Ốp/Âm',
    defaultScale: { x: 0.65, y: 0.08, z: 0.65 },
    defaultColor: '#fff3d6',
    defaultIntensity: 2.8,
    defaultCastRadius: 7.5,
    lightOffset: [0, -2.2, 0],
    spawnY: 4.20
  },
  wall_uplight: {
    name: '🔦 Đèn Hắt Tường',
    defaultScale: { x: 0.36, y: 0.24, z: 0.22 },
    defaultColor: '#ffd28a',
    defaultIntensity: 3.4,
    defaultCastRadius: 9.0,
    lightOffset: [0, 1.4, 1.3],
    spawnY: 1.20
  },
  glow_panel: {
    name: '✨ Hộp Đèn / Khe Hắt',
    defaultScale: { x: 2.2, y: 0.50, z: 0.08 },
    defaultColor: '#ff9442',
    defaultIntensity: 2.6,
    defaultCastRadius: 5.5,
    lightOffset: [0, 0, 1.8],
    spawnY: 3.00
  },
  globe_lamp: {
    name: '🔮 Đèn Cầu Tròn',
    defaultScale: { x: 0.42, y: 0.42, z: 0.42 },
    defaultColor: '#ffd28a',
    defaultIntensity: 3.0,
    defaultCastRadius: 9.0,
    lightOffset: [0, 0, 0],
    spawnY: 2.20
  },
  car_headlight: {
    name: '🚗 Đèn Pha Xe',
    defaultScale: { x: 0.24, y: 0.11, z: 0.05 },
    defaultColor: '#fff4d6',
    defaultIntensity: 4.2,
    defaultCastRadius: 0.0,
    lightOffset: [0, 0, 0.05],
    spawnY: 0.68,
    spawnZ: 1.45
  }
};

export function isStudioLightShape(shape) {
  return Boolean(shape && Object.prototype.hasOwnProperty.call(STUDIO_LIGHT_SHAPES, shape));
}

const _offHousingColor = new T.Color('#e2e8f0');
const _tmpLightColor = new T.Color();

/**
 * Updates a single studio architectural light mesh (and its optional PointLight)
 * for a given `nightFactor` in [0..1] (0 = daytime, 1 = full night).
 */
export function applyStudioLightState(mesh, nightFactor = 1.0) {
  if (!mesh || !mesh.isMesh || !mesh.userData?.studioLight) return;
  const cfg = mesh.userData.studioLight;
  const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
  const shapeInfo = STUDIO_LIGHT_SHAPES[mesh.userData.addedShape] || STUDIO_LIGHT_SHAPES.led_strip;
  const nf = T.MathUtils.clamp(Number(nightFactor) || 0, 0, 1);
  const activeFactor = cfg.nightOnly === false ? 1.0 : nf;
  const baseIntensity = Number.isFinite(cfg.intensity) ? cfg.intensity : shapeInfo.defaultIntensity;
  const castRadius = Number.isFinite(cfg.castRadius) ? cfg.castRadius : shapeInfo.defaultCastRadius;

  _tmpLightColor.set(cfg.color || shapeInfo.defaultColor);

  if (mat && mat.color && mat.emissive) {
    mat.color.lerpColors(_offHousingColor, _tmpLightColor, Math.min(1, activeFactor * 1.15));
    mat.emissive.copy(_tmpLightColor);
    // By day when nightOnly is enabled, keep clean matte housing (0.04) instead of glowing harshly
    mat.emissiveIntensity = activeFactor > 0.005 ? (0.06 + baseIntensity * activeFactor) : 0.04;
  }

  let ptLight = mesh.userData.fixturePointLight || null;
  if (!globalThis.__ANPHIM_MOBILE__ && castRadius > 0.1) {
    if (!ptLight) {
      ptLight = new T.PointLight(_tmpLightColor.getHex(), 0, castRadius, 1.45);
      ptLight.name = 'studio-fixture-light';
      ptLight.castShadow = false;
      const off = shapeInfo.lightOffset || [0, 0, 0];
      ptLight.position.set(off[0], off[1], off[2]);
      mesh.add(ptLight);
      mesh.userData.fixturePointLight = ptLight;
    }
    ptLight.color.copy(_tmpLightColor);
    ptLight.distance = castRadius;
    const power = baseIntensity * (castRadius * 0.55) * activeFactor;
    ptLight.intensity = power;
    ptLight.visible = activeFactor > 0.01 && mesh.visible !== false;
  } else if (ptLight) {
    ptLight.intensity = 0;
    ptLight.visible = false;
  }
}

/**
 * Updates light fixture properties on a mesh and refreshes visuals immediately.
 */
export function updateStudioLightConfig(mesh, patch = {}, nightFactor = 1.0) {
  if (!mesh || !mesh.isMesh || !mesh.userData?.studioLight) return;
  const cfg = mesh.userData.studioLight;
  if (patch.color !== undefined && patch.color) cfg.color = patch.color;
  if (patch.intensity !== undefined && Number.isFinite(patch.intensity)) cfg.intensity = T.MathUtils.clamp(patch.intensity, 0.2, 8.0);
  if (patch.castRadius !== undefined && Number.isFinite(patch.castRadius)) cfg.castRadius = T.MathUtils.clamp(patch.castRadius, 0, 16);
  if (patch.nightOnly !== undefined) cfg.nightOnly = !!patch.nightOnly;
  applyStudioLightState(mesh, nightFactor);
}

/**
 * Traverses a root Object3D (or flat array of light meshes) and updates all studio architectural lights
 * for the given `nightFactor` in [0..1].
 */
export function updateStudioLightsInRoot(rootOrList, nightFactor = 1.0) {
  if (!rootOrList) return;
  if (Array.isArray(rootOrList)) {
    for (const m of rootOrList) applyStudioLightState(m, nightFactor);
    return;
  }
  if (typeof rootOrList.traverse === 'function') {
    rootOrList.traverse(c => {
      if (c.isMesh && c.userData?.isStudioLight) {
        applyStudioLightState(c, nightFactor);
      }
    });
  }
}

/**
 * Applies a per-part building material preset and/or custom hex tint safely.
 * Reuses the exact shared Campus Master Material (`getArchPalette()`) whenever a preset is chosen
 * without a custom color override — spawning ZERO extra materials or WebGPU shader pipelines!
 * Preserves `mesh.userData.origMaterial` so Undo & Reset restore the exact original material.
 */
export function applyPartAppearance(mesh, { color = null, materialPreset = null, materialScale = null, materialRotation = null, buildingRoot = null } = {}) {
  if (!mesh || !mesh.isMesh) return;
  if (mesh.userData?.isStudioLight) {
    if (color) {
      mesh.userData.studioLight.color = color;
      mesh.userData.customColor = color;
    }
    return;
  }
  if (!mesh.userData.origMaterial) {
    mesh.userData.origMaterial = mesh.material;
  }

  const disposeOwnedIfNeeded = () => {
    if (mesh.userData.customMatOwned && mesh.material && mesh.material !== mesh.userData.origMaterial) {
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      mats.forEach(m => {
        if (m && !m.userData?.isSharedArchPalette && !m.userData?.isCachedStudioMat) {
          m.dispose?.();
        }
      });
    }
  };

  const normScale = normalizeMaterialScale(materialScale ?? 1.0);
  const normRot = normalizeMaterialRotation(materialRotation ?? 0);
  const hasUvOverride = Math.abs(normScale - 1.0) > 0.005 || normRot !== 0;

  // Restore original material when all overrides are cleared
  if (!color && !materialPreset && !hasUvOverride) {
    disposeOwnedIfNeeded();
    mesh.material = mesh.userData.origMaterial;
    mesh.userData.customMatOwned = false;
    delete mesh.userData.customColor;
    delete mesh.userData.materialPreset;
    delete mesh.userData.materialScale;
    delete mesh.userData.materialRotation;
    return;
  }

  const normPreset = normalizeMaterialPresetKey(materialPreset);
  const preset = normPreset ? STUDIO_MATERIAL_PRESETS[normPreset] : null;
  const resolvedPresetMat = (normPreset || materialPreset === 'emissive')
    ? resolveStudioPresetMaterial(normPreset || materialPreset, buildingRoot)
    : null;

  // Treat color matching the preset's own default swatch as "no custom tint" so we reuse the exact shared material!
  const effectiveColor = color && (!preset || String(color).trim().toLowerCase() !== preset.color.toLowerCase())
    ? String(color).trim()
    : null;

  let mat;
  if (resolvedPresetMat && !effectiveColor && !hasUvOverride) {
    mat = resolvedPresetMat;
  } else if (resolvedPresetMat) {
    mat = getCachedVariantMaterial(resolvedPresetMat, effectiveColor, normPreset || materialPreset, normScale, normRot);
  } else {
    const base = Array.isArray(mesh.userData.origMaterial) ? mesh.userData.origMaterial[0] : mesh.userData.origMaterial;
    mat = getCachedVariantMaterial(base, effectiveColor, null, normScale, normRot);
  }

  disposeOwnedIfNeeded();

  mesh.material = mat;
  mesh.userData.customMatOwned = false;
  mesh.userData.sharedMaterial = true;
  if (effectiveColor) mesh.userData.customColor = effectiveColor;
  else delete mesh.userData.customColor;
  if (normPreset) mesh.userData.materialPreset = normPreset;
  else if (materialPreset === 'emissive') mesh.userData.materialPreset = 'emissive';
  else delete mesh.userData.materialPreset;
  if (Math.abs(normScale - 1.0) > 0.005) mesh.userData.materialScale = normScale;
  else delete mesh.userData.materialScale;
  if (normRot !== 0) mesh.userData.materialRotation = normRot;
  else delete mesh.userData.materialRotation;
}

/**
 * Reconstructs a custom/duplicated/mirrored studio part OR architectural light fixture from saved `addedParts` JSON
 * identically in both Xưởng Tòa Nhà 3D and the main Campus.
 */
export function createAddedStudioPart(spec, sourceMeshMap, { nightFactor = 1.0, buildingRoot = null } = {}) {
  if (!spec || !spec.partId) return null;
  let mesh = null;
  const isLight = Boolean(spec.isLight || isStudioLightShape(spec.shape));

  if (isLight) {
    const shape = isStudioLightShape(spec.shape) ? spec.shape : 'led_strip';
    const info = STUDIO_LIGHT_SHAPES[shape];
    const geo = shape === 'ceiling_light'
      ? new T.CylinderGeometry(0.5, 0.5, 1.0, 24)
      : shape === 'globe_lamp'
        ? new T.SphereGeometry(0.5, 24, 18)
        : new T.BoxGeometry(1.0, 1.0, 1.0);
    const lightColor = spec.lightColor || spec.color || info.defaultColor;
    const mat = new T.MeshStandardMaterial({
      color: new T.Color(lightColor),
      emissive: new T.Color(lightColor),
      emissiveIntensity: info.defaultIntensity,
      roughness: 0.24,
      metalness: 0.12
    });
    mat.userData = { ...(mat.userData || {}), noDedup: true, dynamicMaterial: true, isStudioLightMat: true };
    mesh = new T.Mesh(geo, mat);
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.userData.origMaterial = mat;
    mesh.userData.customMatOwned = true;
    mesh.userData.isStudioLight = true;
    mesh.userData.noBatch = true;
    mesh.userData.noDedup = true;
    mesh.userData.studioLight = {
      color: lightColor,
      intensity: Number.isFinite(spec.lightIntensity) ? spec.lightIntensity : info.defaultIntensity,
      castRadius: Number.isFinite(spec.lightCastRadius) ? spec.lightCastRadius : info.defaultCastRadius,
      nightOnly: spec.nightOnly !== false
    };
  } else if (spec.kind === 'clone' && spec.sourcePartId && sourceMeshMap?.has(spec.sourcePartId)) {
    const src = sourceMeshMap.get(spec.sourcePartId);
    if (src && src.isMesh && src.geometry) {
      const srcGeo = src.userData?.cornerBaseGeo ? src.userData.cornerBaseGeo.clone() : src.geometry.clone();
      // Reuse source mesh's shared material directly (0 extra materials created!)
      const baseMat = src.userData?.origMaterial || src.material;
      mesh = new T.Mesh(srcGeo, baseMat);
      mesh.castShadow = src.castShadow !== false;
      mesh.receiveShadow = src.receiveShadow !== false;
      mesh.userData.origMaterial = baseMat;
      mesh.userData.customMatOwned = false;
      mesh.userData.sharedMaterial = true;
    }
  }

  if (!mesh) {
    const shape = spec.shape || 'box';
    const geo = shape === 'cylinder'
      ? new T.CylinderGeometry(0.5, 0.5, 1.0, 20)
      : new T.BoxGeometry(1.0, 1.0, 1.0);
    const defaultPreset = shape === 'glass' ? 'glass' : 'travertine';
    const presetKey = normalizeMaterialPresetKey(spec.materialPreset) || defaultPreset;
    const baseMat = resolveStudioPresetMaterial(presetKey, buildingRoot);
    mesh = new T.Mesh(geo, baseMat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData.origMaterial = baseMat;
    mesh.userData.customMatOwned = false;
    mesh.userData.sharedMaterial = true;
    mesh.userData.materialPreset = presetKey;
  }

  mesh.name = spec.name || spec.partId;
  mesh.userData.partId = spec.partId;
  mesh.userData.isAddedPart = true;
  mesh.userData.addedKind = isLight ? 'light' : (spec.kind || 'primitive');
  if (spec.sourcePartId) mesh.userData.sourcePartId = spec.sourcePartId;
  if (spec.shape) mesh.userData.addedShape = spec.shape;
  if (spec.name) mesh.userData.customName = spec.name;

  if (spec.position) mesh.position.set(spec.position.x, spec.position.y, spec.position.z);
  if (spec.scale) mesh.scale.set(spec.scale.x, spec.scale.y, spec.scale.z);
  if (spec.rotation) mesh.rotation.set(spec.rotation.x, spec.rotation.y, spec.rotation.z);
  if (spec.visible !== undefined) mesh.visible = spec.visible !== false;

  mesh.userData.origPos = mesh.position.clone();
  mesh.userData.origScale = mesh.scale.clone();
  mesh.userData.origRot = mesh.rotation.clone();

  if (isLight) {
    applyStudioLightState(mesh, nightFactor);
  } else {
    if (spec.cornerRadii && hasCornerRounding(spec.cornerRadii)) {
      applyPartCornerRounding(mesh, spec.cornerRadii);
    }
    if (spec.color || spec.materialPreset || spec.materialScale != null || spec.materialRotation != null) {
      applyPartAppearance(mesh, {
        color: spec.color || null,
        materialPreset: spec.materialPreset || null,
        materialScale: spec.materialScale ?? null,
        materialRotation: spec.materialRotation ?? null,
        buildingRoot
      });
    }
  }
  return mesh;
}
