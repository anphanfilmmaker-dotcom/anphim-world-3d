/**
 * vehicle-models.js
 * Single Source of Truth for AN PHIM Campus 3D traffic vehicles (8 Kenney Car Kit GLBs),
 * shared 1:1 between:
 *   1. Xưởng Tiện Ích 3D (`building-studio.html?mode=amenities&type=a_car_*`)
 *   2. Live Campus Traffic (`campus-life.js`)
 *
 * Guarantees identical local coordinate space, deterministic `partId`s for every GLB sub-mesh
 * and all 4 LED headlight / taillight lenses, idempotent live config application, and automatic
 * night SpotLight alignment whenever headlights are moved in Studio!
 */
import * as T from 'three';
import { GLTFLoader } from './vendor/GLTFLoader.js';
import { createAddedStudioPart, applyPartAppearance } from './studio-building-ops.js';
import { applyPartCornerRounding, hasCornerRounding } from './part-corner-round.js';

export const STUDIO_SYNC_CHANNEL = 'anphim-studio-live-sync';
export const STUDIO_SYNC_STORAGE_KEY = 'anphim_studio_live_sync_ping';

export const VEHICLE_LAMP_GEO_DIMS = Object.freeze([0.24, 0.11, 0.05]);

// Original clean Campus SpotLight optics (no mid-air volumetric cones!)
export const VEHICLE_SPOTLIGHT_PARAMS = Object.freeze({
  color: 0xfff4d6,
  distance: 22,
  angle: 0.68,
  penumbra: 0.76,
  decay: 1.45,
  studioIntensity: 26.0,
  campusIntensity: 26.0,
  mountOffsetZ: 0.08,
  targetSpreadX: 1.15,
  targetY: -0.55,
  targetOffsetZ: 5.8
});

export function isCarHeadlightMesh(c) {
  if (!c || !c.isMesh) return false;
  const role = c.userData?.vehicleLampRole;
  return role === 'hl-left' || role === 'hl-right' || c.userData?.addedShape === 'car_headlight';
}

function collectHeadlightLenses(root) {
  const builtIn = [];
  const added = [];
  if (!root) return [];
  root.traverse(c => {
    if (!isCarHeadlightMesh(c)) return;
    if (c.visible === false || c.userData?.studioDeleted) return;
    if (c.userData?.vehicleLampRole === 'hl-left' || c.userData?.vehicleLampRole === 'hl-right') {
      builtIn.push(c);
    } else {
      added.push(c);
    }
  });
  builtIn.sort((a, b) => (a.userData.vehicleLampRole === 'hl-left' ? -1 : 1));
  return [...builtIn, ...added];
}

// Exact front/rear bumper, rear wheel contact, and default headlight/taillight coordinates
// measured from Kenney GLB vertices (+Z forward, minY = 0)
export const VEHICLE_SPECS = {
  'sedan':            { scale: 1.06, hl: [0.42, 0.64, 1.24], tl: [0.42, 0.60, -1.29], rw: [0.46, -0.66], spotZ: 1.35, shadow: [1.92, 3.05] },
  'sedan-sports':     { scale: 1.12, hl: [0.42, 0.58, 1.24], tl: [0.46, 0.55, -1.29], rw: [0.46, -0.66], spotZ: 1.34, shadow: [1.84, 3.15] },
  'suv':              { scale: 1.06, hl: [0.42, 0.64, 1.34], tl: [0.48, 0.60, -1.22], rw: [0.46, -0.56], spotZ: 1.44, shadow: [1.94, 3.20] },
  'suv-luxury':       { scale: 1.06, hl: [0.40, 0.50, 1.44], tl: [0.44, 0.74, -1.41], rw: [0.46, -0.71], spotZ: 1.54, shadow: [1.94, 3.35] },
  'hatchback-sports': { scale: 1.12, hl: [0.44, 0.54, 1.39], tl: [0.46, 0.78, -1.40], rw: [0.46, -0.81], spotZ: 1.49, shadow: [1.84, 3.45] },
  'taxi':             { scale: 1.06, hl: [0.42, 0.64, 1.34], tl: [0.42, 0.64, -1.40], rw: [0.46, -0.76], spotZ: 1.44, shadow: [1.94, 3.25] },
  'delivery':         { scale: 1.04, hl: [0.42, 0.64, 1.59], tl: [0.54, 0.45, -1.65], rw: [0.46, -0.61], spotZ: 1.69, shadow: [1.96, 3.70] },
  'van':              { scale: 1.06, hl: [0.44, 0.64, 1.34], tl: [0.42, 0.64, -1.40], rw: [0.46, -0.76], spotZ: 1.44, shadow: [1.94, 3.25] }
};

export const VEHICLE_STUDIO_ITEMS = [
  { id: 'a_car_sedan',            modelKey: 'sedan',            tab: '🚗 Sedan',            title: 'Ô Tô Sedan Gia Đình (Campus Traffic)' },
  { id: 'a_car_sedan_sports',     modelKey: 'sedan-sports',     tab: '🏎️ Sedan Thể Thao',  title: 'Ô Tô Sedan Thể Thao (Campus Traffic)' },
  { id: 'a_car_suv',              modelKey: 'suv',              tab: '🚙 SUV Địa Hình',     title: 'Ô Tô SUV 7 Chỗ (Campus Traffic)' },
  { id: 'a_car_suv_luxury',       modelKey: 'suv-luxury',       tab: '🚘 SUV Hạng Sang',    title: 'Ô Tô SUV Hạng Sang (Campus Traffic)' },
  { id: 'a_car_hatchback_sports', modelKey: 'hatchback-sports', tab: '🏁 Hatchback Sport',  title: 'Ô Tô Hatchback Thể Thao (Campus Traffic)' },
  { id: 'a_car_taxi',             modelKey: 'taxi',             tab: '🚕 Xe Taxi',          title: 'Ô Tô Taxi Campus (Campus Traffic)' },
  { id: 'a_car_delivery',         modelKey: 'delivery',         tab: '🚚 Xe Tải Giao Hàng', title: 'Xe Tải Giao Hàng Thiết Bị (Campus Traffic)' },
  { id: 'a_car_van',              modelKey: 'van',              tab: '🚐 Xe Van Đoàn Phim', title: 'Xe Van Chở Đoàn Phim (Campus Traffic)' }
];

export const VEHICLE_AMENITY_IDS = VEHICLE_STUDIO_ITEMS.map(item => item.id);

export const VEHICLE_KEY_TO_AMENITY_ID = Object.freeze(
  Object.fromEntries(VEHICLE_STUDIO_ITEMS.map(item => [item.modelKey, item.id]))
);

export const AMENITY_ID_TO_VEHICLE_KEY = Object.freeze(
  Object.fromEntries(VEHICLE_STUDIO_ITEMS.map(item => [item.id, item.modelKey]))
);

export const DRIVING_WHEEL_NAMES = new Set([
  'wheel-front-left',
  'wheel-front-right',
  'wheel-back-left',
  'wheel-back-right'
]);

const GLB_FRIENDLY_NAMES = Object.freeze({
  'body': '🚗 Thân Xe Chính',
  'spoiler': '🏁 Cánh Lướt Gió Sau',
  'wheel-front-left': '🛞 Bánh Trước (Trái)',
  'wheel-front-right': '🛞 Bánh Trước (Phải)',
  'wheel-back-left': '🛞 Bánh Sau (Trái)',
  'wheel-back-right': '🛞 Bánh Sau (Phải)'
});

const _vehicleLoader = new GLTFLoader();
const _vehicleProtoPromiseCache = new Map();
const _vehicleProtoResolvedCache = new Map();
let _sharedKenneyCarMat = null;

export function isVehicleAmenityId(id) {
  return Boolean(id && AMENITY_ID_TO_VEHICLE_KEY[id]);
}

export function getSharedKenneyCarMaterial() {
  return _sharedKenneyCarMat;
}

export function getCachedVehicleProto(modelKeyOrAmenityId) {
  const modelKey = AMENITY_ID_TO_VEHICLE_KEY[modelKeyOrAmenityId] || modelKeyOrAmenityId;
  return _vehicleProtoResolvedCache.get(modelKey) || null;
}

/**
 * Loads and caches a Kenney Car Kit GLB model with 1 shared WebGPU-ready PBR node material.
 */
export function loadVehicleProto(modelKeyOrAmenityId) {
  const modelKey = AMENITY_ID_TO_VEHICLE_KEY[modelKeyOrAmenityId] || modelKeyOrAmenityId;
  if (!modelKey) return Promise.resolve(null);
  if (_vehicleProtoPromiseCache.has(modelKey)) return _vehicleProtoPromiseCache.get(modelKey);

  const url = `./assets/models/vehicles/${modelKey}.glb`;
  const p = new Promise(resolve => {
    _vehicleLoader.load(url, gltf => {
      const scene = gltf?.scene;
      if (!scene) { resolve(null); return; }
      scene.updateMatrixWorld(true);
      const disposed = new Set();
      scene.traverse(o => {
        if (!o.isMesh) return;
        o.castShadow = false;
        o.receiveShadow = true;
        const srcMat = Array.isArray(o.material) ? o.material[0] : o.material;
        if (!_sharedKenneyCarMat) {
          const map = srcMat?.map || null;
          if (map) {
            map.colorSpace = T.SRGBColorSpace;
            map.needsUpdate = true;
          }
          const MatCtor = typeof T.MeshStandardNodeMaterial === 'function'
            ? T.MeshStandardNodeMaterial
            : T.MeshStandardMaterial;
          _sharedKenneyCarMat = new MatCtor({
            color: 0xffffff,
            map,
            roughness: 0.44,
            metalness: 0.12,
            side: T.DoubleSide
          });
          // Protect shared car material from scene material deduplicators & Studio model-switch disposal!
          _sharedKenneyCarMat.userData = {
            notLamp: true,
            noDedup: true,
            dynamicMaterial: true,
            isCachedStudioMat: true
          };
          if (srcMat && srcMat !== _sharedKenneyCarMat) disposed.add(srcMat);
        } else if (srcMat && srcMat !== _sharedKenneyCarMat && !disposed.has(srcMat)) {
          if (srcMat.map && srcMat.map !== _sharedKenneyCarMat.map) srcMat.map.dispose();
          disposed.add(srcMat);
        }
        o.material = _sharedKenneyCarMat;
        o.visible = true;
        o.frustumCulled = false;
      });
      for (const m of disposed) m.dispose?.();
      _vehicleProtoResolvedCache.set(modelKey, scene);
      resolve(scene);
    }, undefined, err => {
      console.warn(`[vehicle-models] Failed to load vehicle GLB ${url}:`, err);
      resolve(null);
    });
  });

  _vehicleProtoPromiseCache.set(modelKey, p);
  return p;
}

export function preloadVehicleAmenity(amenityId) {
  const modelKey = AMENITY_ID_TO_VEHICLE_KEY[amenityId];
  if (!modelKey) return Promise.resolve(null);
  return loadVehicleProto(modelKey);
}

function recordBaselineTransform(mesh) {
  if (!mesh || mesh.userData.baseLocalPos) return;
  mesh.userData.baseLocalPos = mesh.position.clone();
  mesh.userData.baseLocalRot = mesh.rotation.clone();
  mesh.userData.baseLocalScale = mesh.scale.clone();
  mesh.userData.baseMaterial = mesh.material;
}

/**
 * Builds the 4 editable LED Headlight & Taillight lenses directly inside `root`
 * with deterministic semantic `partId`s shared identically by Studio & Campus.
 */
export function buildVehicleLampParts(root, modelKey, { lampGeo, headMat, tailMat, visible = true } = {}) {
  const spec = VEHICLE_SPECS[modelKey] || VEHICLE_SPECS.sedan;
  const amenityId = VEHICLE_KEY_TO_AMENITY_ID[modelKey] || `a_car_${String(modelKey).replace(/-/g, '_')}`;
  const s = spec.scale;
  const [hlX, hlY, hlZ] = spec.hl;
  const [tlX, tlY, tlZ] = spec.tl;
  const geo = lampGeo || new T.BoxGeometry(...VEHICLE_LAMP_GEO_DIMS);

  const lensMeshes = [];
  for (const sign of [-1, 1]) {
    const sideKey = sign < 0 ? 'left' : 'right';
    const sideLabel = sign < 0 ? 'Trái' : 'Phải';

    const hl = new T.Mesh(geo, headMat);
    hl.name = `vehicle-headlight-${sideKey}`;
    hl.position.set(sign * hlX * s, hlY * s, hlZ * s + 0.015);
    hl.visible = visible;
    hl.userData.partId = `${amenityId}_headlight_${sideKey}`;
    hl.userData.customName = `💡 Đèn Pha Trước (${sideLabel})`;
    hl.userData.vehicleLampRole = `hl-${sideKey}`;
    hl.userData.keepInArrivalZone = true;
    hl.userData.isTrafficVehicle = true;
    hl.userData.notLamp = true;
    recordBaselineTransform(hl);
    root.add(hl);
    lensMeshes.push(hl);

    const tl = new T.Mesh(geo, tailMat);
    tl.name = `vehicle-taillight-${sideKey}`;
    tl.position.set(sign * tlX * s, tlY * s, tlZ * s - 0.015);
    tl.visible = visible;
    tl.userData.partId = `${amenityId}_taillight_${sideKey}`;
    tl.userData.customName = `🔴 Đèn Hậu Sau (${sideLabel})`;
    tl.userData.vehicleLampRole = `tl-${sideKey}`;
    tl.userData.keepInArrivalZone = true;
    tl.userData.isTrafficVehicle = true;
    tl.userData.notLamp = true;
    recordBaselineTransform(tl);
    root.add(tl);
    lensMeshes.push(tl);
  }
  return lensMeshes;
}

/**
 * Assigns deterministic `partId`s and friendly Vietnamese names to every mesh inside a cloned Kenney GLB.
 */
export function tagVehicleGlbParts(clone, modelKeyOrAmenityId) {
  const amenityId = AMENITY_ID_TO_VEHICLE_KEY[modelKeyOrAmenityId]
    ? modelKeyOrAmenityId
    : (VEHICLE_KEY_TO_AMENITY_ID[modelKeyOrAmenityId] || `a_car_${String(modelKeyOrAmenityId).replace(/-/g, '_')}`);
  const usedIds = new Set();
  let idx = 0;

  clone.traverse(o => {
    if (!o.isMesh || o.isInstancedMesh) return;
    const rawName = String(o.name || o.parent?.name || `mesh_${idx}`).trim().replace(/[^a-zA-Z0-9_-]+/g, '_');
    let partId = `${amenityId}_glb_${rawName}`;
    if (usedIds.has(partId)) partId = `${partId}_${idx}`;
    usedIds.add(partId);
    idx++;

    o.userData.partId = partId;
    const cleanKey = String(o.name || o.parent?.name || '').toLowerCase();
    o.userData.customName = GLB_FRIENDLY_NAMES[cleanKey] || `🚗 Chi Tiết Xe (${o.name || idx})`;
    o.userData.isVehicleGlbMesh = true;
    recordBaselineTransform(o);
  });
}

/**
 * Syncs night-time car SpotLights (`campus-ev-spot-left`, `campus-ev-spot-right`)
 * to match the live position & visibility of the left/right headlight lenses!
 */
export function syncVehicleSpotLights(root, spotLights) {
  if (!root || !Array.isArray(spotLights) || !spotLights.length) return;
  const activeLenses = collectHeadlightLenses(root);
  const P = VEHICLE_SPOTLIGHT_PARAMS;
  const byRole = new Map();
  const extras = [];
  for (const l of activeLenses) {
    const r = l.userData?.vehicleLampRole;
    if (r === 'hl-left' || r === 'hl-right') byRole.set(r, l);
    else extras.push(l);
  }
  // Sort added `car_headlight` meshes left-to-right so left SpotLight gets left lamp & right SpotLight gets right lamp!
  extras.sort((a, b) => a.position.x - b.position.x);
  let extraIdx = 0;
  for (const spot of spotLights) {
    if (!spot) continue;
    let lens = null;
    if (spot.name === 'campus-ev-spot-left') lens = byRole.get('hl-left') || extras[extraIdx++] || null;
    else if (spot.name === 'campus-ev-spot-right') lens = byRole.get('hl-right') || extras[extraIdx++] || null;
    else lens = extras[extraIdx++] || null;

    if (!lens) {
      spot.userData.disabledByStudio = true;
      spot.intensity = 0;
      continue;
    }
    spot.userData.disabledByStudio = false;
    const sx = lens.position.x;
    const sy = lens.position.y;
    const sz = lens.position.z + P.mountOffsetZ;
    spot.position.set(sx, sy, sz);
    if (spot.target) {
      spot.target.position.set(sx * P.targetSpreadX, P.targetY, sz + P.targetOffsetZ);
    }
  }
}

/**
 * Syncs ALL headlight & taillight lens materials on a live Campus car rig (built-in lenses +
 * user-added `🚗 + Đèn Xe` Studio light parts + appearance-edited lenses) for Day/Night & braking!
 */
export function syncVehicleRigNightMaterials(root, headMat, tailMat, activeNight, braking = 0) {
  const headEm = 0.28 + activeNight * 4.2;
  const tailEm = 0.30 + activeNight * 1.85 + braking * 2.4;
  if (headMat) headMat.emissiveIntensity = headEm;
  if (tailMat) tailMat.emissiveIntensity = tailEm;
  const extraMats = root?.userData?.vehicleDynamicLampMats;
  if (Array.isArray(extraMats)) {
    for (const entry of extraMats) {
      if (!entry?.mat) continue;
      if (entry.kind === 'tail') {
        entry.mat.emissiveIntensity = tailEm;
      } else {
        const gain = Number.isFinite(entry.intensityScale) ? entry.intensityScale : 1.0;
        entry.mat.emissiveIntensity = (0.32 + activeNight * 4.2) * gain;
      }
    }
  }
}

/**
 * Attaches the exact same dual night-time headlight SpotLights used on Campus directly
 * onto a Studio vehicle group so sếp can preview & align real headlight beams in 🌙 Đêm mode!
 */
export function attachVehicleStudioLights(root) {
  if (!root) return [];
  const prev = root.userData?.vehicleSpotLights;
  if (Array.isArray(prev)) {
    for (const sp of prev) {
      if (sp?.target?.parent) sp.target.parent.remove(sp.target);
      if (sp?.parent) sp.parent.remove(sp);
    }
  }
  const P = VEHICLE_SPOTLIGHT_PARAMS;
  const spotLights = [];
  for (const sideKey of ['left', 'right']) {
    const spot = new T.SpotLight(P.color, 0, P.distance, P.angle, P.penumbra, P.decay);
    spot.name = `campus-ev-spot-${sideKey}`;
    spot.castShadow = false;
    spot.userData.isVehicleStudioSpot = true;
    root.add(spot, spot.target);
    spotLights.push(spot);
  }
  root.userData.vehicleSpotLights = spotLights;
  syncVehicleSpotLights(root, spotLights);
  return spotLights;
}

/**
 * Syncs persistent scene-level Studio SpotLights & volumetric beam cones to the live WORLD
 * positions & visibility of the left/right headlight lenses on `root` (avoids WebGPU LightsNode rebuilds!).
 */
export function syncVehicleStudioWorldSpotLights(root, spotLights, isNight) {
  if (!Array.isArray(spotLights) || !spotLights.length) return;
  if (!root) {
    for (const sp of spotLights) if (sp) sp.intensity = 0;
    return;
  }
  root.updateMatrixWorld(true);
  const activeLenses = collectHeadlightLenses(root);
  const P = VEHICLE_SPOTLIGHT_PARAMS;
  const wp = new T.Vector3();

  for (let i = 0; i < spotLights.length; i++) {
    const spot = spotLights[i];
    if (!spot) continue;
    const lens = activeLenses[i] || null;
    if (!lens) {
      spot.userData.disabledByStudio = true;
      spot.intensity = 0;
      continue;
    }
    spot.userData.disabledByStudio = false;
    lens.getWorldPosition(wp);
    const sz = wp.z + P.mountOffsetZ;
    spot.position.set(wp.x, wp.y, sz);
    if (spot.target) {
      spot.target.position.set(wp.x * P.targetSpreadX, P.targetY, sz + P.targetOffsetZ);
      spot.target.updateMatrixWorld(true);
    }
    spot.updateMatrixWorld(true);
    spot.intensity = isNight ? P.studioIntensity : 0;
  }
}

/**
 * Updates Studio vehicle headlight/taillight emissive glow & dual SpotLight beams for Day/Night mode.
 */
export function setVehicleStudioNightState(root, isNight, studioSpotLights = null) {
  const spots = Array.isArray(studioSpotLights) ? studioSpotLights : root?.userData?.vehicleSpotLights;
  if (Array.isArray(studioSpotLights)) {
    syncVehicleStudioWorldSpotLights(root, studioSpotLights, isNight);
  } else if (Array.isArray(spots) && root) {
    syncVehicleSpotLights(root, spots);
    for (const sp of spots) {
      sp.intensity = (isNight && !sp.userData?.disabledByStudio) ? VEHICLE_SPOTLIGHT_PARAMS.studioIntensity : 0;
    }
  }
  if (!root) return;
  root.traverse(c => {
    if (!c.isMesh || !c.material) return;
    const mat = Array.isArray(c.material) ? c.material[0] : c.material;
    if (!mat) return;
    if (c.userData?.vehicleLampRole === 'hl-left' || c.userData?.vehicleLampRole === 'hl-right') {
      if ('emissiveIntensity' in mat) mat.emissiveIntensity = isNight ? 4.4 : 0.95;
    } else if (c.userData?.vehicleLampRole === 'tl-left' || c.userData?.vehicleLampRole === 'tl-right') {
      if ('emissiveIntensity' in mat) mat.emissiveIntensity = isNight ? 2.6 : 0.95;
    }
  });
}

/**
 * Idempotently applies a saved/live Xưởng Tiện Ích config (`buildings_config/a_car_*.json`)
 * onto a live Campus vehicle rig (or any vehicle root). Safe to call repeatedly during live drag!
 */
export function applyVehicleStudioConfig(root, amenityId, config, { spotLights = null, keepTrafficTags = true } = {}) {
  if (!root) return root;

  // 1. Remove any previously studio-added meshes so repeated live syncs stay 100% clean
  const prevAdded = [];
  root.traverse(c => {
    if (c.userData?.isAddedPart || c.userData?.isVehicleStudioAdded) prevAdded.push(c);
  });
  for (const c of prevAdded) {
    if (c.parent) c.parent.remove(c);
  }

  // 2. Reset all original tagged parts back to their baseline transforms, visibility & base material
  const meshMap = new Map();
  root.traverse(c => {
    if (!c.isMesh || !c.userData?.partId) return;
    meshMap.set(c.userData.partId, c);
    c.userData.studioDeleted = false;
    c.visible = true;
    if (c.userData.baseLocalPos) c.position.copy(c.userData.baseLocalPos);
    if (c.userData.baseLocalRot) c.rotation.copy(c.userData.baseLocalRot);
    if (c.userData.baseLocalScale) c.scale.copy(c.userData.baseLocalScale);
    if (c.userData.baseMaterial && c.material !== c.userData.baseMaterial) {
      c.material = c.userData.baseMaterial;
    }
    delete c.userData.customColor;
    delete c.userData.materialPreset;
    delete c.userData.materialScale;
    delete c.userData.materialRotation;
  });

  const validConfig = config && config.version >= 3;
  if (validConfig) {
    // 3. Recreate addedParts (cloned/mirrored lamps, spoilers, extra lights, etc.)
    if (Array.isArray(config.addedParts) && config.addedParts.length) {
      for (const ap of config.addedParts) {
        const added = createAddedStudioPart(ap, meshMap, { nightFactor: 0.0, buildingRoot: root });
        if (added) {
          added.userData.isVehicleStudioAdded = true;
          if (keepTrafficTags) {
            added.traverse(o => {
              o.userData.keepInArrivalZone = true;
              o.userData.isTrafficVehicle = true;
              o.userData.notLamp = true;
              o.userData.noDedup = true;
              o.userData.dynamicMaterial = true;
            });
          }
          root.add(added);
          if (added.userData?.partId) meshMap.set(added.userData.partId, added);
        }
      }
    }

    // 4. Hide deleted parts (do NOT permanently remove so Undo / Reset in Studio live-sync restores them cleanly!)
    if (Array.isArray(config.deletedPartIds) && config.deletedPartIds.length) {
      for (const delId of config.deletedPartIds) {
        const mesh = meshMap.get(delId);
        if (mesh) {
          mesh.visible = false;
          mesh.userData.studioDeleted = true;
        }
      }
    }

    // 5. Apply modifiedParts transforms, visibility, corner rounding, and appearance
    if (Array.isArray(config.modifiedParts) && config.modifiedParts.length) {
      for (const p of config.modifiedParts) {
        if (!p?.partId) continue;
        const mesh = meshMap.get(p.partId);
        if (!mesh || !mesh.isMesh) continue;
        if (p.position) mesh.position.set(p.position.x, p.position.y, p.position.z);
        if (p.scale) mesh.scale.set(p.scale.x, p.scale.y, p.scale.z);
        if (p.rotation) mesh.rotation.set(p.rotation.x, p.rotation.y, p.rotation.z);
        if (p.visible !== undefined && !mesh.userData.studioDeleted) mesh.visible = p.visible;
        if (p.cornerRadii && hasCornerRounding(p.cornerRadii)) {
          applyPartCornerRounding(mesh, p.cornerRadii);
        }
        if (p.color || p.materialPreset || p.materialScale != null || p.materialRotation != null) {
          applyPartAppearance(mesh, {
            color: p.color || null,
            materialPreset: p.materialPreset || null,
            materialScale: p.materialScale ?? null,
            materialRotation: p.materialRotation ?? null,
            buildingRoot: root
          });
        }
        mesh.updateMatrix();
      }
    }
  }

  // 6. Collect any added/customized lamp materials (`car_headlight` or edited lenses) so Campus day/night
  //    smoothly drives their emissive glow identically to built-in headlights & taillights!
  const dynamicLampMats = [];
  const seenMats = new Set();
  root.traverse(c => {
    if (!c.isMesh || !c.material || c.visible === false || c.userData?.studioDeleted) return;
    const isAddedLight = Boolean(c.userData?.isStudioLight || c.userData?.addedShape === 'car_headlight');
    const role = c.userData?.vehicleLampRole || '';
    if (!isAddedLight && !role) return;
    const mat = Array.isArray(c.material) ? c.material[0] : c.material;
    if (!mat || !('emissiveIntensity' in mat) || seenMats.has(mat)) return;
    // Skip default base headMat/tailMat since syncVehicleRigNightMaterials already drives them directly
    if (mat === c.userData?.baseMaterial && (role === 'hl-left' || role === 'hl-right' || role === 'tl-left' || role === 'tl-right')) return;
    seenMats.add(mat);
    const baseInt = Number(c.userData?.studioLight?.intensity);
    dynamicLampMats.push({
      mat,
      kind: role.startsWith('tl-') ? 'tail' : 'head',
      intensityScale: Number.isFinite(baseInt) && baseInt > 0 ? Math.min(2.0, baseInt / 4.2) : 1.0
    });
    // Ensure light emissive color is restored even when created with nightFactor = 0.0
    if (c.userData?.studioLight?.color && mat.emissive) {
      mat.emissive.set(c.userData.studioLight.color);
    }
  });
  root.userData.vehicleDynamicLampMats = dynamicLampMats;

  // 7. Keep night-time SpotLights aligned to the latest headlight lens coordinates
  syncVehicleSpotLights(root, spotLights);
  root.updateMatrixWorld(true);
  return root;
}

/**
 * Builds the 1:1 editable vehicle model for Xưởng Tiện Ích 3D (`building-studio.html?mode=amenities`).
 * Requires `preloadVehicleAmenity(amenityId)` to have resolved first for the real GLB body;
 * gracefully includes the 4 headlight/taillight lenses in the exact Campus local coordinate space.
 */
export function buildEditableVehicle(amenityId) {
  const modelKey = AMENITY_ID_TO_VEHICLE_KEY[amenityId] || 'sedan';
  const spec = VEHICLE_SPECS[modelKey] || VEHICLE_SPECS.sedan;
  const s = spec.scale;

  const root = new T.Group();
  root.name = `studio-vehicle-${modelKey}`;
  root.userData.vehicleModelKey = modelKey;
  root.userData.vehicleAmenityId = amenityId;

  const modelSlot = new T.Group();
  modelSlot.name = 'vehicle-glb-slot';
  root.add(modelSlot);

  const proto = getCachedVehicleProto(modelKey);
  if (proto) {
    const clone = proto.clone(true);
    clone.scale.setScalar(s);
    clone.updateMatrixWorld(true);
    const box = new T.Box3().setFromObject(clone);
    if (!box.isEmpty()) clone.position.y -= box.min.y;
    tagVehicleGlbParts(clone, amenityId);
    clone.traverse(o => {
      if (o.isMesh) {
        o.castShadow = true;
        o.receiveShadow = true;
        o.visible = true;
        o.userData.sharedMaterial = true;
      }
    });
    modelSlot.add(clone);
  }

  // Bright, unmistakably visible LED lenses in Studio (both day & night) so aligning headlights is effortless
  const headMat = new T.MeshStandardMaterial({
    color: 0xffffff,
    emissive: 0xfff3c4,
    emissiveIntensity: 0.95,
    roughness: 0.14,
    metalness: 0.05
  });
  headMat.userData = { notLamp: true, vehicleStudioHeadMat: true };

  const tailMat = new T.MeshStandardMaterial({
    color: 0xdc2626,
    emissive: 0xff2828,
    emissiveIntensity: 0.95,
    roughness: 0.2,
    metalness: 0.05
  });
  tailMat.userData = { notLamp: true, vehicleStudioTailMat: true };

  buildVehicleLampParts(root, modelKey, {
    lampGeo: new T.BoxGeometry(...VEHICLE_LAMP_GEO_DIMS),
    headMat,
    tailMat,
    visible: true
  });

  return root;
}
