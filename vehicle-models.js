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
import {
  Fn, uv, vec3, vec4, float, uniform, normalWorldGeometry, positionWorld, positionLocal, cameraPosition,
  abs, clamp, dot, normalize, pow, smoothstep
} from 'three/tsl';
import { GLTFLoader } from './vendor/GLTFLoader.js';
import { createAddedStudioPart, applyPartAppearance } from './studio-building-ops.js';
import { applyPartCornerRounding, hasCornerRounding } from './part-corner-round.js';

export const STUDIO_SYNC_CHANNEL = 'anphim-studio-live-sync';
export const STUDIO_SYNC_STORAGE_KEY = 'anphim_studio_live_sync_ping';

export const VEHICLE_LAMP_GEO_DIMS = Object.freeze([0.24, 0.11, 0.05]);

// Shared SpotLight & Volumetric Beam optics (Studio + Campus 1:1):
// Closer road projection (targetGroundZ = 2.15m) + wider volumetric fan (0.30 rad) matching the road SpotLight 1:1!
export const VEHICLE_SPOTLIGHT_PARAMS = Object.freeze({
  color: 0xfff3d4,
  distance: 14,
  angle: 0.44,
  penumbra: 0.84,
  decay: 1.3,
  studioIntensity: 16.0,
  campusIntensity: 22.0,
  mountOffsetZ: 0.015,
  targetGroundZ: 2.15,
  coneHalfAngle: 0.30
});

let _sharedBeamGeo = null;
const _beamFwdZ = new T.Vector3(0, 0, 1);
const _beamDir = new T.Vector3();

function getSharedVehicleBeamGeometry() {
  if (_sharedBeamGeo) return _sharedBeamGeo;
  // Unit-length (1.0m) open tapered cone along +Z (`uv.y = 0` at lens z=0 -> `uv.y = 1` at far tip z=1).
  // Scaled dynamically per headlight by `beamDist` (~2.15m) so rNear stays ~0.082m right on the glass
  // and rFar widens to ~0.75m matching the road SpotLight pool width 1:1!
  const rNear = 0.038;
  const rFar = rNear + Math.tan(VEHICLE_SPOTLIGHT_PARAMS.coneHalfAngle);
  const geo = new T.CylinderGeometry(rFar, rNear, 1.0, 28, 1, true);
  geo.rotateX(Math.PI / 2);
  geo.translate(0, 0, 0.5);
  geo.computeVertexNormals();
  _sharedBeamGeo = geo;
  return _sharedBeamGeo;
}

function getHeadlightFrontOffsetZ(lens) {
  const isUnitBox = lens?.userData?.isStudioLight && lens?.userData?.addedShape === 'car_headlight';
  const baseDepth = isUnitBox ? 1.0 : VEHICLE_LAMP_GEO_DIMS[2];
  const halfDepth = baseDepth * 0.5 * Math.abs(lens?.scale?.z ?? 1);
  return halfDepth + VEHICLE_SPOTLIGHT_PARAMS.mountOffsetZ;
}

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

/**
 * Creates N whisper-soft TSL Fresnel-edged additive volumetric headlight beams
 * oriented along the exact SpotLight (origin -> roadTarget) ray so mid-air beam & road pool match 1:1.
 */
export function createVehicleBeamCones(count = 2) {
  const geo = getSharedVehicleBeamGeometry();
  const uBeamGain = uniform(0.0);
  const MatCtor = typeof T.MeshBasicNodeMaterial === 'function'
    ? T.MeshBasicNodeMaterial
    : T.MeshBasicMaterial;
  const mat = new MatCtor({
    color: 0xfff3d4,
    transparent: true,
    opacity: 1.0,
    blending: T.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
    side: T.FrontSide
  });
  if (typeof T.MeshBasicNodeMaterial === 'function') {
    const beamFn = Fn(() => {
      const t = uv().y; // 0 right at headlight lens -> 1 at road landing center
      const nearRamp = smoothstep(0.0, 0.05, t);
      const farFade = pow(clamp(float(1.0).sub(t), 0.0001, 1.0), 1.75);
      // Soft FrontSide-only Fresnel completely melts silhouette edges into the night air
      const viewDir = normalize(cameraPosition.sub(positionWorld));
      const nW = normalize(normalWorldGeometry);
      const ndv = clamp(abs(dot(nW, viewDir)), 0.0001, 1.0);
      const fresnel = pow(ndv, 2.0);
      // Fade bottom rim softly as the cone approaches the road surface (zero hard floor-cut line!)
      const bottomFade = smoothstep(-0.34, -0.05, positionLocal.y);
      const alpha = nearRamp.mul(farFade).mul(fresnel).mul(bottomFade).mul(uBeamGain);
      return vec4(vec3(1.0, 0.94, 0.78), alpha);
    })();
    mat.colorNode = beamFn.rgb;
    mat.opacityNode = beamFn.a;
  }
  mat.userData = { notLamp: true, noDedup: true, dynamicMaterial: true, isCachedStudioMat: true, uBeamGain };

  const names = ['left', 'right'];
  return Array.from({ length: count }, (_, idx) => {
    const m = new T.Mesh(geo, mat);
    m.name = idx < 2 ? `campus-ev-beam-${names[idx]}` : `campus-ev-beam-extra-${idx - 1}`;
    m.visible = false;
    m.renderOrder = 6;
    m.frustumCulled = false;
    m.raycast = () => {};
    m.userData.isVehicleBeamFx = true;
    m.userData.keepInArrivalZone = true;
    m.userData.isTrafficVehicle = true;
    m.userData.notLamp = true;
    m.userData.noDedup = true;
    m.userData.sharedMaterial = true;
    m.userData.uBeamGain = uBeamGain;
    return m;
  });
}

export function setVehicleBeamConesGain(beamCones, gain) {
  if (!Array.isArray(beamCones)) return;
  const g = Math.max(0, Number(gain) || 0);
  let anyActive = false;
  let sharedU = null;
  for (const cn of beamCones) {
    if (!cn) continue;
    const active = g > 0.01 && !cn.userData?.disabledByStudio;
    cn.visible = active;
    if (active) anyActive = true;
    const u = cn.userData?.uBeamGain || cn.material?.userData?.uBeamGain;
    if (u) sharedU = u;
    else if (cn.material) cn.material.opacity = active ? g : 0;
  }
  if (sharedU) sharedU.value = anyActive ? g : 0;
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
export function syncVehicleSpotLights(root, spotLights, beamCones = null) {
  if (!root) return;
  const activeLenses = collectHeadlightLenses(root);
  const P = VEHICLE_SPOTLIGHT_PARAMS;
  const fwdLocal = new T.Vector3();

  // Compute exact (origin, target) pair for any headlight lens (respecting yaw rotation if rotated!)
  const getLensRay = (lens) => {
    const frontOff = getHeadlightFrontOffsetZ(lens);
    fwdLocal.set(0, 0, 1).applyEuler(lens.rotation);
    const dirX = fwdLocal.x;
    const dirZ = fwdLocal.z;
    const horizLen = Math.hypot(dirX, dirZ) || 1;
    const ux = dirX / horizLen;
    const uz = dirZ / horizLen;
    const sx = lens.position.x + ux * frontOff;
    const sy = lens.position.y;
    const sz = lens.position.z + uz * frontOff;
    const tx = sx + ux * P.targetGroundZ;
    const ty = 0.0;
    const tz = sz + uz * P.targetGroundZ;
    return { sx, sy, sz, tx, ty, tz, ux, uz };
  };

  if (Array.isArray(spotLights)) {
    // Match named left/right slots cleanly first, then assign any user-added `car_headlight` lenses!
    const byRole = new Map();
    const extras = [];
    for (const l of activeLenses) {
      const r = l.userData?.vehicleLampRole;
      if (r === 'hl-left' || r === 'hl-right') byRole.set(r, l);
      else extras.push(l);
    }
    let extraIdx = 0;
    for (const spot of spotLights) {
      if (!spot) continue;
      let lens = null;
      if (spot.name === 'campus-ev-spot-left') lens = byRole.get('hl-left') || null;
      else if (spot.name === 'campus-ev-spot-right') lens = byRole.get('hl-right') || null;
      else lens = extras[extraIdx++] || null;

      if (!lens) {
        spot.userData.disabledByStudio = true;
        spot.intensity = 0;
        continue;
      }
      spot.userData.disabledByStudio = false;
      const { sx, sy, sz, tx, ty, tz } = getLensRay(lens);
      spot.position.set(sx, sy, sz);
      if (spot.target) spot.target.position.set(tx, ty, tz);
    }
  }

  if (Array.isArray(beamCones)) {
    for (let i = 0; i < beamCones.length; i++) {
      const cone = beamCones[i];
      if (!cone) continue;
      const lens = activeLenses[i] || null;
      if (!lens) {
        cone.userData.disabledByStudio = true;
        cone.visible = false;
        continue;
      }
      cone.userData.disabledByStudio = false;
      const { sx, sy, sz, tx, ty, tz, ux, uz } = getLensRay(lens);
      const bx = sx - ux * 0.01;
      const bz = sz - uz * 0.01;
      _beamDir.set(tx - bx, ty - sy, tz - bz);
      const beamDist = Math.max(0.5, _beamDir.length());
      _beamDir.divideScalar(beamDist);
      cone.position.set(bx, sy, bz);
      cone.quaternion.setFromUnitVectors(_beamFwdZ, _beamDir);
      cone.scale.set(beamDist * 0.96, beamDist * 0.96, beamDist * 0.96);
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
export function syncVehicleStudioWorldSpotLights(root, spotLights, isNight, beamCones = null) {
  if (!root) {
    if (Array.isArray(spotLights)) for (const sp of spotLights) if (sp) sp.intensity = 0;
    if (Array.isArray(beamCones)) for (const cn of beamCones) if (cn) cn.visible = false;
    return;
  }
  root.updateMatrixWorld(true);
  const activeLenses = collectHeadlightLenses(root);

  const P = VEHICLE_SPOTLIGHT_PARAMS;
  const wp = new T.Vector3();
  const wq = new T.Quaternion();
  const fwdW = new T.Vector3();

  const getWorldLensRay = (lens) => {
    lens.getWorldPosition(wp);
    lens.getWorldQuaternion(wq);
    fwdW.set(0, 0, 1).applyQuaternion(wq);
    const horizLen = Math.hypot(fwdW.x, fwdW.z) || 1;
    const ux = fwdW.x / horizLen;
    const uz = fwdW.z / horizLen;
    const frontOff = getHeadlightFrontOffsetZ(lens);
    const sx = wp.x + ux * frontOff;
    const sy = wp.y;
    const sz = wp.z + uz * frontOff;
    const tx = sx + ux * P.targetGroundZ;
    const ty = 0.0;
    const tz = sz + uz * P.targetGroundZ;
    return { sx, sy, sz, tx, ty, tz, ux, uz };
  };

  if (Array.isArray(spotLights)) {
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
      const { sx, sy, sz, tx, ty, tz } = getWorldLensRay(lens);
      spot.position.set(sx, sy, sz);
      if (spot.target) {
        spot.target.position.set(tx, ty, tz);
        spot.target.updateMatrixWorld(true);
      }
      spot.updateMatrixWorld(true);
      spot.intensity = isNight ? P.studioIntensity : 0;
    }
  }

  if (Array.isArray(beamCones)) {
    for (let i = 0; i < beamCones.length; i++) {
      const cone = beamCones[i];
      if (!cone) continue;
      const lens = activeLenses[i] || null;
      if (!lens || !isNight) {
        cone.userData.disabledByStudio = !lens;
        cone.visible = false;
        continue;
      }
      cone.userData.disabledByStudio = false;
      const { sx, sy, sz, tx, ty, tz, ux, uz } = getWorldLensRay(lens);
      const bx = sx - ux * 0.01;
      const bz = sz - uz * 0.01;
      _beamDir.set(tx - bx, ty - sy, tz - bz);
      const beamDist = Math.max(0.5, _beamDir.length());
      _beamDir.divideScalar(beamDist);
      cone.position.set(bx, sy, bz);
      cone.quaternion.setFromUnitVectors(_beamFwdZ, _beamDir);
      cone.scale.set(beamDist * 0.96, beamDist * 0.96, beamDist * 0.96);
      cone.updateMatrixWorld(true);
    }
    setVehicleBeamConesGain(beamCones, isNight ? 0.18 : 0.0);
    if (typeof document !== 'undefined') {
      document.body.dataset.vehicleBeamDiag = JSON.stringify({
        isNight: !!isNight,
        activeHeadlights: activeLenses.length,
        cones: beamCones.filter(c => c.visible).map(c => ({
          name: c.name,
          vis: c.visible,
          pos: c.position.toArray().map(v => +v.toFixed(2)),
          gain: c.userData?.uBeamGain?.value ?? null
        }))
      });
    }
  }
}

/**
 * Updates Studio vehicle headlight/taillight emissive glow & dual SpotLight beams for Day/Night mode.
 */
export function setVehicleStudioNightState(root, isNight, studioSpotLights = null, studioBeamCones = null) {
  const spots = Array.isArray(studioSpotLights) ? studioSpotLights : root?.userData?.vehicleSpotLights;
  if (Array.isArray(studioSpotLights)) {
    syncVehicleStudioWorldSpotLights(root, studioSpotLights, isNight, studioBeamCones);
  } else if (Array.isArray(spots) && root) {
    syncVehicleSpotLights(root, spots, studioBeamCones);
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
export function applyVehicleStudioConfig(root, amenityId, config, { spotLights = null, beamCones = null, keepTrafficTags = true } = {}) {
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

  // 6. Keep night-time SpotLights & volumetric beam cones aligned to the latest headlight lens coordinates
  syncVehicleSpotLights(root, spotLights, beamCones);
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
