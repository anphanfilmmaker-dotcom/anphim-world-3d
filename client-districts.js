/**
 * client-districts.js
 * One district per client around the campus ring road: gate, internal road
 * with its own walking routes, numbered lots and
 * a landscape of its own. The land comes from physical-topology.json
 * (expansion.clientDistricts); clients and their projects come from
 * dataConnector, so no client or project is named in this file.
 *
 * A project takes the lowest free lot of its client's district and keeps it.
 * A new client takes the first slot nobody holds. Projects that already have
 * a building in the topology (AN PHIM's internal ones) stay where they are.
 */
import * as T from 'three';
import {createBotanicalFlowerBed} from './ghibli-meadow.js';
import {getDistrictEzTreeVariants} from './ez-tree-hybrid.js';
import {getSunwindDirtMaterials, getGhibliCottageMaterials, createSunwindDirtTrailMesh} from './sunwind-craft.js';
import {buildHillsideHomes} from './hillside-homes.js';
import {districtRoadCurve,campusRingCurve} from './road-surfaces.js?rev=1';
import {accessRoadAlignment} from './access-roads.js';
import {APPROACH_LIFT, APPROACH_STEP, DISTRICT_PAVING, approachGeometry} from './district-approach.js';
import {createCampusCirculation, sampleCirculationCurve} from './circulation.js';
import {mergeGeometries, mergeVertices} from './vendor/BufferGeometryUtils.js';
import {MeshBVH} from './vendor/three-mesh-bvh.module.js';
import {districtPlan, slotFrame, slotLots, openLotCount, spineEnd, invalidateSlotFrame} from './district-layout.js';
import {createLandmarks, landmarkClearings} from './district-landmarks.js?rev=8';
import {buildDistrictJunctionsSDF} from './walkway-graph.js?rev=9';
import {applyDistrictJunctionSDFMaterial, applyStoneGrain} from './paving-pattern.js?rev=11';
import {applyLandingWalkBlendTSL} from './tsl-shaders/tsl-paving.js';
import {getStudioModelById} from './asset-pack-extractor.js';
import {batchStaticGroup} from './batch-static.js';
import {cloneOutdoorAmenity} from './outdoor-amenities.js';
import {createGhibliTreeParts, getGhibliBarkMaterial, getGhibliPalmBarkMaterial, getGhibliCanopyMaterial, getGhibliPineMaterial, getGhibliSnowPineMaterial, getGhibliPalmMaterial} from './ghibli-foliage.js';
import {applyArchSurface} from './architecture.js';
import {idbPutBlob} from './terrain-cache.js';

/** Procedural 512x512 rustic carved cedar wood-grain PBR texture + Sobel normal map + weathered stone base for Reserve Signposts. */
function buildReserveSignWoodMat() {
  if (typeof document === 'undefined') {
    const f = new T.MeshStandardMaterial({ color: 0x7c4825, roughness: 0.82 });
    return { woodMat: f, stoneMat: f };
  }
  const W = 256, H = 256;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const ctx = c.getContext('2d');
  // Warm rich cedar wood base
  ctx.fillStyle = '#8b5128';
  ctx.fillRect(0, 0, W, H);
  // Horizontal organic wood grain fibers + subtle darker growth rings
  for (let y = 0; y < H; y += 2) {
    const n = Math.sin(y * 0.17) * 0.5 + Math.sin(y * 0.46 + 1.4) * 0.3 + Math.sin(y * 1.02) * 0.2;
    const tone = Math.round(n * 22);
    ctx.fillStyle = tone > 0 ? `rgba(196, 134, 78, ${(tone / 85).toFixed(3)})` : `rgba(52, 26, 10, ${(-tone / 72).toFixed(3)})`;
    ctx.fillRect(0, y, W, 2);
  }
  // Fine brushed cedar streaks & subtle knots
  ctx.lineCap = 'round';
  for (let i = 0; i < 48; i++) {
    const y0 = (i / 48) * H + ((i * 37) % 5) - 2;
    const amp = 1.5 + ((i * 17) % 4);
    const freq = 0.024 + ((i * 13) % 7) * 0.004;
    ctx.strokeStyle = i % 3 === 0 ? 'rgba(42, 20, 8, 0.36)' : 'rgba(182, 118, 66, 0.24)';
    ctx.lineWidth = 0.9 + (i % 3) * 0.5;
    ctx.beginPath();
    for (let x = 0; x <= W; x += 8) {
      const yy = y0 + Math.sin(x * freq + i * 1.7) * amp;
      if (x === 0) ctx.moveTo(x, yy); else ctx.lineTo(x, yy);
    }
    ctx.stroke();
  }
  // 2 subtle wood knots
  for (const [kx, ky, rx, ry] of [[74, 85, 13, 5.5], [186, 172, 11, 4.5]]) {
    for (let r = 1.0; r > 0.15; r -= 0.22) {
      ctx.strokeStyle = `rgba(48, 22, 8, ${(0.35 * (1.1 - r)).toFixed(2)})`;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.ellipse(kx, ky, rx * r, ry * r, 0.08, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
  const woodTex = new T.CanvasTexture(c);
  woodTex.colorSpace = T.SRGBColorSpace;
  woodTex.wrapS = T.RepeatWrapping;
  woodTex.wrapT = T.RepeatWrapping;
  woodTex.anisotropy = 4;
  woodTex.needsUpdate = true;

  // Derive Sobel tangent-space normal map from wood luminance
  const px = ctx.getImageData(0, 0, W, H).data;
  const norData = new Uint8Array(W * H * 4);
  const lumAt = (x, y) => {
    const i = ((((y % H) + H) % H) * W + (((x % W) + W) % W)) * 4;
    return (px[i] * 0.299 + px[i + 1] * 0.587 + px[i + 2] * 0.114) / 255;
  };
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const dx = (lumAt(x + 1, y) - lumAt(x - 1, y)) * 2.8;
      const dy = (lumAt(x, y + 1) - lumAt(x, y - 1)) * 2.8;
      const nx = -dx, ny = -dy, nz = 1.0, l = Math.hypot(nx, ny, nz) || 1;
      const o = (y * W + x) * 4;
      norData[o] = Math.round(((nx / l) * 0.5 + 0.5) * 255);
      norData[o + 1] = Math.round(((ny / l) * 0.5 + 0.5) * 255);
      norData[o + 2] = Math.round(((nz / l) * 0.5 + 0.5) * 255);
      norData[o + 3] = 255;
    }
  }
  const woodNor = new T.DataTexture(norData, W, H, T.RGBAFormat);
  woodNor.colorSpace = T.NoColorSpace;
  woodNor.wrapS = T.RepeatWrapping;
  woodNor.wrapT = T.RepeatWrapping;
  woodNor.minFilter = T.LinearMipmapLinearFilter;
  woodNor.magFilter = T.LinearFilter;
  woodNor.generateMipmaps = true;
  woodNor.anisotropy = 4;
  woodNor.needsUpdate = true;

  const woodMat = new T.MeshStandardMaterial({
    map: woodTex,
    normalMap: woodNor,
    normalScale: new T.Vector2(0.85, 0.85),
    roughness: 0.78,
    metalness: 0.04,
    vertexColors: true
  });
  const stoneMat = applyArchSurface(new T.MeshStandardMaterial({
    color: 0xc2b8a3,
    roughness: 0.88,
    metalness: 0.04
  }), 'stone');
  return { woodMat, stoneMat };
}

/** Landscape of the land, keyed by `landscape` on the topology slot. */
const LAMP_HEAD = new T.BoxGeometry(0.34, 0.12, 0.5);
const LANDSCAPES = {
  grassland: {label: 'Đồng cỏ', ground: 0x9ccb6b, verge: 0x7fb659, lot: 0xe4dcc4, accent: 0x2f8f4e, walls: [0xf4efe2, 0xe6edd8, 0xfbf6ea], tree: 'round', canopy: [0x4f9c46, 0x6bb04f]},
  'flower-hills': {label: 'Đồi hoa', ground: 0xc9dd9c, verge: 0xb4d28a, lot: 0xf3e3da, accent: 0xd9488f, walls: [0xfff1f4, 0xfdf3d7, 0xeaf3ff], tree: 'round', canopy: [0xf3a6c4, 0xf7c1d6, 0xe98bb2]},
  'snow-mountain': {label: 'Núi tuyết', ground: 0xeef4f9, verge: 0xdbe7f0, lot: 0xc9d6e2, accent: 0x2f6fb5, walls: [0xf7fafc, 0xdfeaf3, 0xcfdcea], tree: 'snowpine', canopy: [0x2f5d4a, 0x3b6b58]},
  'film-set': {label: 'Phố phim trường', ground: 0xb9b2a6, verge: 0xa39c90, lot: 0xd8d2c6, accent: 0xc0392b, walls: [0xf2e6d0, 0xe9d3b4, 0xd9dde2], tree: 'round', canopy: [0x4c9448, 0x62aa4c]},
  'pine-forest': {label: 'Rừng thông', ground: 0x5f8f57, verge: 0x4c7a48, lot: 0xd6ceb6, accent: 0x7a4b2a, walls: [0xefe6d2, 0xd9c7a6, 0xe7ead9], tree: 'pine', canopy: [0x2e6140, 0x3a7049, 0x285538]},
  'red-canyon': {label: 'Hẻm núi đá đỏ', ground: 0xdfa46e, verge: 0xcf8e58, lot: 0xf0d6b4, accent: 0xb5482a, walls: [0xf6e2c6, 0xeccba2, 0xf9efdd], tree: 'cactus', canopy: [0x5f9150]},
  'tropical-beach': {label: 'Bãi biển', ground: 0xf0deb0, verge: 0xe6cf98, lot: 0xfaf0d8, accent: 0x1596a8, walls: [0xffffff, 0xfdeccf, 0xdff3f4], tree: 'palm', canopy: [0x3fa05a, 0x4fb267]},
  meadow: {label: 'Đồng cỏ', ground: 0xa9cf7a, verge: 0x8cbc62, lot: 0xe4dcc4, accent: 0x5b6b7a, walls: [0xf4efe2, 0xe9e9e2], tree: 'round', canopy: [0x58a04c]}
};
const DISTRICT_FORM = {
  grassland: {end: 'round', groves: [[0.16, 19, 3], [0.52, -21, 4], [0.86, 21, 3]]},
  'flower-hills': {end: 'round', groves: [[0.18, 21, 4], [0.65, 21, 5], [0.88, -21, 4]]},
  'snow-mountain': {end: 'court', groves: [[0.24, 20, 6], [0.68, -20, 6], [0.89, 21, 7]]},
  'film-set': {end: 'court', groves: [[0.09, 20, 2], [0.39, 20, 3], [0.92, 21, 3]]},
  'pine-forest': {groves: [[0.13, 20, 9], [0.41, 20, 13], [0.61, 20, 9], [0.84, 20, 12]]},
  'red-canyon': {end: 'court', groves: [[0.22, -21, 4], [0.69, 21, 6], [0.87, -18, 3]]},
  'tropical-beach': {end: 'round', promenade: -1, groves: [[0.18, -21, 3], [0.37, 20, 4], [0.75, -21, 5]]}
};

const HEX = n => '#' + n.toString(16).padStart(6, '0');
const CLEVERGROUP_SLOT = 'district:N2';
const PALM_RADIUS = 2.4;

/** Small deterministic generator, so a district looks the same on every load. */
function seeded(text) {
  let s = 2166136261;
  for (const ch of String(text)) s = Math.imul(s ^ ch.charCodeAt(0), 16777619);
  return () => {
    s = Math.imul(s ^ (s >>> 15), 2246822507) ^ Math.imul(s ^ (s >>> 13), 3266489909);
    return ((s ^= s >>> 16) >>> 0) / 4294967296;
  };
}

const projectNumber = id => {
  const m = String(id).match(/(\d+)\s*$/);
  return m ? parseInt(m[1], 10) : null;
};

const ACCESS_ROAD_STORE_KEY = 'anphim_access_road_nodes_v1';
const DISTRICT_ROAD_STORE_KEY = 'anphim_district_road_nodes_v1';

/** Remove collapsed or 180-degree folded-back control points right after the gate node [0,0]. */
function sanitizeDistrictRoadPoints(localPts) {
  if (!Array.isArray(localPts) || localPts.length < 3) return localPts;
  const pts = localPts.map(p => [p[0], p[1]]);
  while (pts.length > 2) {
    const p0 = pts[0], p1 = pts[1], p2 = pts[2];
    const dx1 = p1[0] - p0[0], dz1 = p1[1] - p0[1];
    const dx2 = p2[0] - p0[0], dz2 = p2[1] - p0[1];
    const d01 = Math.hypot(dx1, dz1);
    const d02 = Math.hypot(dx2, dz2);
    const dot = dx1 * dx2 + dz1 * dz2;
    if (d01 < 3.0 || dot <= 0 || (d01 > 0 && d02 > 0 && dot / (d01 * d02) < 0.25 && d01 < d02)) {
      pts.splice(1, 1);
    } else {
      break;
    }
  }
  return pts;
}

function restoreDistrictRoadNodes(L, storage) {
  const slots = districtPlan(L)?.slots || [];
  const baseline = new Map();
  for (const s of slots) {
    if (Array.isArray(s.road?.points) && s.road.points.length >= 2) {
      baseline.set(s.id, {
        points: s.road.points.map(p => [Number(p[0]), Number(p[1])]),
        gateXZ: Array.isArray(s.gateXZ) ? [Number(s.gateXZ[0]), Number(s.gateXZ[1])] : null
      });
    }
  }
  try {
    const savedRaw = (storage ?? globalThis.localStorage)?.getItem(DISTRICT_ROAD_STORE_KEY);
    if (savedRaw) {
      const savedMap = JSON.parse(savedRaw);
      for (const s of slots) {
        const entry = savedMap?.[s.id];
        const pts = Array.isArray(entry) ? entry : entry?.points;
        if (!Array.isArray(pts) || pts.length < 2) continue;
        const clean = pts.map(p => Array.isArray(p) && p.length >= 2 ? [Number(p[0]), Number(p[1])] : null);
        if (clean.some(p => !p || !Number.isFinite(p[0]) || !Number.isFinite(p[1]))) continue;
        if (!Array.isArray(entry) && Array.isArray(entry?.gateXZ) && entry.gateXZ.length >= 2 &&
            Number.isFinite(Number(entry.gateXZ[0])) && Number.isFinite(Number(entry.gateXZ[1]))) {
          s.gateXZ = [Number(entry.gateXZ[0]), Number(entry.gateXZ[1])];
        }
        s.road = s.road || {};
        s.road.points = sanitizeDistrictRoadPoints(clean);
        invalidateSlotFrame(s);
      }
    }
  } catch (e) {
    console.warn('[client-districts] Could not restore saved district road nodes:', e);
  }
  return baseline;
}

export function restoreAccessRoadNodes(L, storage) {
  const districtBaseline = restoreDistrictRoadNodes(L, storage);
  const roads = districtPlan(L)?.accessRoads || [];
  const baseline = new Map(roads.map(r => [r.id, {
    points: r.points.map(p => [...p]),
    bridges: r.bridges?.map(span => [...span])
  }]));
  try {
    const savedRaw = (storage ?? globalThis.localStorage)?.getItem(ACCESS_ROAD_STORE_KEY);
    if (savedRaw) {
      const savedMap = JSON.parse(savedRaw);
      for (const r of roads) {
        const saved = savedMap?.[r.id];
        const legacy = Array.isArray(saved);
        const pts = legacy ? saved : saved?.points;
        if (!Array.isArray(pts) || pts.length < 2 || !pts.every(p => Array.isArray(p) && p.length >= 2)) continue;
        const points = pts.map(p => p.slice(0, 3).map(Number));
        if (!points.every(p => p.every(Number.isFinite))) continue;
        // Skip stale saved road heights when the topology endpoint elevation was updated (e.g. island floor raised).
        const baseStartY = r.points[0]?.[2], baseEndY = r.points[r.points.length - 1]?.[2];
        const savedStartY = points[0]?.[2], savedEndY = points[points.length - 1]?.[2];
        if ((Number.isFinite(baseStartY) && Number.isFinite(savedStartY) && Math.abs(savedStartY - baseStartY) > 0.15) ||
            (Number.isFinite(baseEndY) && Number.isFinite(savedEndY) && Math.abs(savedEndY - baseEndY) > 0.15)) continue;
        if (r.bridges) {
          const spans = !legacy ? saved.bridges : points.length === r.points.length ? r.bridges
            : r.bridges.map(span => span.map(index => {
              const anchor = r.points[index];
              return points.findIndex(p => anchor.every((v, axis) => p[axis] === v));
            }));
          if (!Array.isArray(spans) || spans.length !== r.bridges.length || !spans.every(span =>
            Array.isArray(span) && span.length === 2 && span[0] < span[1] &&
            span.every(index => Number.isInteger(index) && points[index]?.length === 3)
          )) continue;
          r.bridges = spans;
        }
        r.points = points;
      }
    }
  } catch (e) {
    console.warn('[client-districts] Could not restore saved access road nodes:', e);
  }
  baseline.districtRoads = districtBaseline;
  return baseline;
}

export function createClientDistricts({scene, terrain, L, dataConnector, buildingObjects, clickable, initialAccessRoads = restoreAccessRoadNodes(L), circulation = createCampusCirculation({paths: []}, L), cacheBundle = null, deferBuild = false, onDistrictsReady = null}) {
  const plan = districtPlan(L);
  const root = new T.Group();
  root.name = 'client-districts';
  scene.add(root);
  // onChange is called after districts or project buildings change.
  const api = {root, districts: [], buildings: [], streetSpines: [], onChange: null, refresh: () => {}, clearLand: () => {}, dispose: () => scene.remove(root)};
  if (!plan) return api;
  const tpl = plan.template;
  let backdropGeometry, backdropSampler;
  const prepareStreetGround = (geometry = scene.getObjectByName('world-land')?.geometry) => {
    if (geometry !== backdropGeometry) {
      backdropGeometry = geometry;
      if (!geometry?.attributes?.position) { backdropSampler = null; return; }
      // Fast 8m local spatial-grid sampler restricted strictly to district bounds outside `fine`
      // (~12ms instead of ~1,100ms building a full 280k-triangle MeshBVH over the 4km ocean/mountain backdrop!).
      const pos = geometry.attributes.position.array;
      const idx = geometry.index?.array;
      const triCount = idx ? (idx.length / 3) | 0 : (pos.length / 9) | 0;
      const CELL = 8, MIN_X = -340, MAX_X = 360, MIN_Z = -340, MAX_Z = 340;
      const fx0 = fine.min.x, fx1 = fine.max.x, fz0 = fine.min.z, fz1 = fine.max.z;
      const grid = new Map();
      for (let t = 0; t < triCount; t++) {
        const i0 = (idx ? idx[t * 3] : t * 3) * 3;
        const i1 = (idx ? idx[t * 3 + 1] : t * 3 + 1) * 3;
        const i2 = (idx ? idx[t * 3 + 2] : t * 3 + 2) * 3;
        const ax = pos[i0], az = pos[i0 + 2];
        const bx = pos[i1], bz = pos[i1 + 2];
        const cx = pos[i2], cz = pos[i2 + 2];
        const tMaxX = Math.max(ax, bx, cx), tMinX = Math.min(ax, bx, cx);
        if (tMaxX < MIN_X || tMinX > MAX_X) continue;
        const tMaxZ = Math.max(az, bz, cz), tMinZ = Math.min(az, bz, cz);
        if (tMaxZ < MIN_Z || tMinZ > MAX_Z) continue;
        // Skip triangles strictly inside the fine Studio grid (already handled by terrain.height in O(1))
        if (tMinX >= fx0 && tMaxX <= fx1 && tMinZ >= fz0 && tMaxZ <= fz1) continue;
        const gx0 = Math.floor(tMinX / CELL), gx1 = Math.floor(tMaxX / CELL);
        const gz0 = Math.floor(tMinZ / CELL), gz1 = Math.floor(tMaxZ / CELL);
        for (let gz = gz0; gz <= gz1; gz++) {
          for (let gx = gx0; gx <= gx1; gx++) {
            const k = (gx + 512) * 1024 + (gz + 512);
            let bucket = grid.get(k);
            if (!bucket) { bucket = []; grid.set(k, bucket); }
            bucket.push(i0, i1, i2);
          }
        }
      }
      backdropSampler = (x, z) => {
        const k = (Math.floor(x / CELL) + 512) * 1024 + (Math.floor(z / CELL) + 512);
        const bucket = grid.get(k);
        if (!bucket) return undefined;
        for (let b = 0; b < bucket.length; b += 3) {
          const i0 = bucket[b], i1 = bucket[b + 1], i2 = bucket[b + 2];
          const ax = pos[i0], az = pos[i0 + 2];
          const v0x = pos[i2] - ax, v0z = pos[i2 + 2] - az;
          const v1x = pos[i1] - ax, v1z = pos[i1 + 2] - az;
          const v2x = x - ax, v2z = z - az;
          const d00 = v0x * v0x + v0z * v0z;
          const d01 = v0x * v1x + v0z * v1z;
          const d02 = v0x * v2x + v0z * v2z;
          const d11 = v1x * v1x + v1z * v1z;
          const d12 = v1x * v2x + v1z * v2z;
          const denom = d00 * d11 - d01 * d01;
          if (Math.abs(denom) < 1e-9) continue;
          const inv = 1 / denom;
          const u = (d11 * d02 - d01 * d12) * inv;
          const v = (d00 * d12 - d01 * d02) * inv;
          if (u >= -1e-4 && v >= -1e-4 && u + v <= 1.0001) {
            return pos[i0 + 1] + u * (pos[i2 + 1] - pos[i0 + 1]) + v * (pos[i1 + 1] - pos[i0 + 1]);
          }
        }
        return undefined;
      };
    }
  };
  const streetGround = (x, z) => {
    if (backdropSampler && (x < fine.min.x || z < fine.min.z || x > fine.max.x || z > fine.max.z)) {
      const y = backdropSampler(x, z);
      if (y !== undefined) return y;
    }
    return terrain.height(x, z);
  };

  const mats = new Map();
  const mat = (color, opts = {}) => {
    const key = color + JSON.stringify(opts);
    if (!mats.has(key)) mats.set(key, new T.MeshStandardNodeMaterial({color, roughness: 0.9, ...opts}));
    return mats.get(key);
  };
  const M = {
    asphalt: applyStoneGrain(mat(terrain.materials?.[1]?.color?.getHex?.() ?? 0x383f44, {roughness: 0.86}), 0.75),
    walk: mat(terrain.materials?.[2]?.color?.getHex?.() ?? 0xdca658),
    plaza: applyArchSurface(mat(0xe9c9a0), 'stone'),
    curb: applyArchSurface(mat(0xb9bec4), 'stone'),
    line: mat(0xf8fafc, {roughness: 0.7}),
    glass: applyArchSurface(mat(0x2c4a66, {roughness: 0.16, metalness: 0.30}), 'glass'),
    roof: Object.assign(applyArchSurface(mat(0x5d646c), 'roof'), {userData: {cutawayShadowSide: T.FrontSide}}),
    terraceRoof: Object.assign(applyArchSurface(mat(0x5d646c).clone(), 'roof'), {userData: {cutawayShadowSide: T.BackSide}}),
    trunk: mat(0x7a5a3c),
    rock: mat(0x8a9198, {roughness: 0.9}),
    pole: mat(0x39424e, {roughness: 0.5, metalness: 0.5}),
    glow: new T.MeshBasicMaterial({color: 0xfff0a6}),
    // Street lamp heads: one instance per lamp, so day-night.js can put a pool of light under each at night.
    lampHead: Object.assign(new T.MeshStandardMaterial({color: 0xfff6dc, emissive: 0xfff0a6, emissiveIntensity: 0.9, roughness: 0.6}), {userData: {nightLamp: true}}),
    snow: mat(0xf6fafe, {roughness: 0.85}),
    water: mat(0x4fb7d6, {roughness: 0.12, metalness: 0.2, transparent: true, opacity: 0.9})
  };
  // Dashes of a street running on through a junction sort after its see-through collar (renderOrder 2), which would otherwise cut them up.
  const dashLine = Object.assign(M.line.clone(), {transparent: true});

  // ---- geometry helpers: collect by material, merge once per district ----
  function batch(grade=null) {
    const byMat = new Map();
    const add = (material, geo, pane, streetGrade, walkable = !!streetGrade) => {
      const surfaceGrade = streetGrade ?? grade;
      if(surfaceGrade) {
        const p=geo.attributes.position;
        for(let i=0;i<p.count;i++)p.setY(i,p.getY(i)+surfaceGrade(p.getX(i),p.getZ(i)));
        geo.computeVertexNormals();
      }
      if (!byMat.has(material)) byMat.set(material, {geos: [], panes: [], streetRanges: [], count: 0});
      const bucket = byMat.get(material), geometry = geo.index ? geo.toNonIndexed() : geo;
      const count = geometry.attributes.position.count;
      if (pane) bucket.panes.push({...pane, start: bucket.count, count});
      if (walkable) bucket.streetRanges.push([bucket.count / 3, (bucket.count + count) / 3]);
      bucket.geos.push(geometry);
      bucket.count += count;
    };
    const box = (material, w, h, d, x, y, z, ry = 0, surfaceGrade) => {
      const g = new T.BoxGeometry(w, h, d);
      if (ry) g.rotateY(ry);
      g.translate(x, y + h / 2, z);
      const alongX = w >= d;
      const pane = material === M.glass ? {
        axis: alongX ? [Math.cos(ry), 0, -Math.sin(ry)] : [Math.sin(ry), 0, Math.cos(ry)],
        rows: 1, cols: Math.max(1, Math.round(Math.max(w, d) / 0.9))
      } : undefined;
      add(material, g, pane, surfaceGrade);
    };
    const flat = (material, shape, y) => {
      const g = new T.ShapeGeometry(shape, 10);
      g.rotateX(-Math.PI / 2);
      g.translate(0, y, 0);
      add(material, g);
    };
    const disc = (material, r, x, y, z, seg = 28) => {
      const g = new T.CircleGeometry(r, seg);
      g.rotateX(-Math.PI / 2);
      g.translate(x, y, z);
      add(material, g);
    };
    const solid = (material, g, x, y, z) => {
      g.translate(x, y, z);
      add(material, g);
    };
    const build = (parent, {shadow = true, studioPassThrough = false} = {}) => {
      for (const [material, {geos, panes, streetRanges}] of byMat) {
        for (const g of geos) for (const name of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(name)) g.deleteAttribute(name);
        const mesh = new T.Mesh(mergeGeometries(geos, false), material);
        mesh.castShadow = shadow;
        mesh.receiveShadow = true;
        if (panes.length) mesh.userData.windowPanes = panes;
        if (streetRanges.length) {
          const street = new Uint8Array(mesh.geometry.attributes.position.count);
          for (const [a, b] of streetRanges) street.fill(1, a * 3, b * 3);
          mesh.geometry.setAttribute('walkableStreet', new T.BufferAttribute(street, 1));
          mesh.geometry.computeBoundingBox();
        }
        if (studioPassThrough) mesh.userData.studioPassThrough = true;
        parent.add(mesh);
        geos.forEach(g => g.dispose());
      }
      byMat.clear();
    };
    return {add, box, flat, disc, solid, build};
  }

  /**
   * A batch for one district, placed along its road: x is s, the distance along the road from the gate, and z is o,
   * the offset to its side, so a piece keeps its place and turns with the road on a bend. `strip` lays a band along
   * the road from s0 to s1; `raw` is the same batch in the district's plain (u, v).
   */
  function along(road, streetHeight) {
    const raw = batch(streetHeight ? null : road.grade);
    const box = (material, w, h, d, s, y, o, ry = 0) => {
      if (!road.clear(s, o)) return;
      const [u, v] = road.map(s, o);
      raw.box(material, w, h, d, u, y, v, ry + road.heading(s));
    };
    const solid = (material, g, s, y, o) => {
      if (!road.clear(s, o)) return;
      const [u, v] = road.map(s, o), turn = road.heading(s);
      if (turn) g.rotateY(turn);
      raw.solid(material, g, u, y, v);
    };
    const disc = (material, r, s, y, o, seg) => { const [u, v] = road.map(s, o); raw.disc(material, r, u, y, v, seg); };
    const strip = (material, s0, s1, o, width, y, h, surfaceGrade, flushStart = false) => {
      if (s1 <= s0) return;
      if (!road.curved) return raw.box(material, s1 - s0, h, width, (s0 + s1) / 2, y, o, 0, surfaceGrade);
      const step = streetHeight ? 0.25 : 1;
      const n = Math.ceil((s1 - s0) / step);
      const across = streetHeight ? Math.ceil(width / step) : flushStart && material === M.asphalt ? Math.ceil(width / APPROACH_STEP) : 1;
      const pos = [], nor = [], top = y + h;
      const tri = (a, b, c) => {
        const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
        const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, l = Math.hypot(nx, ny, nz) || 1;
        pos.push(...a, ...b, ...c);
        for (let i = 0; i < 3; i++) nor.push(nx / l, ny / l, nz / l);
      };
      const cut = i => {
        const at = s0 + (s1 - s0) * i / n;
        return Array.from({length: across + 1}, (_, j) => {
          const [u, v] = road.map(at, o + width * (j / across - 0.5));
          return {base: [u, y, v], top: [u, top, v]};
        });
      };
      const cap = (a, flip) => {
        for (let j = 0; j < across; j++) {
          const l = a[j], r = a[j + 1];
          if (flip) { tri(l.base, l.top, r.base); tri(r.base, l.top, r.top); }
          else { tri(l.base, r.base, l.top); tri(r.base, r.top, l.top); }
        }
      };
      let a = cut(0);
      if (!flushStart) cap(a, false);
      for (let i = 1; i <= n; i++) {
        const b = cut(i);
        for (let j = 0; j < across; j++) {
          tri(a[j].top, a[j + 1].top, b[j].top);
          tri(a[j + 1].top, b[j + 1].top, b[j].top);
        }
        const l = a[0], nextL = b[0], r = a[across], nextR = b[across];
        tri(l.base, l.top, nextL.base); tri(l.top, nextL.top, nextL.base);
        tri(r.base, nextR.base, r.top); tri(r.top, nextR.base, nextR.top);
        a = b;
      }
      cap(a, true);
      const g = new T.BufferGeometry();
      g.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
      g.setAttribute('normal', new T.Float32BufferAttribute(nor, 3));
      const uvs = new Float32Array(pos.length / 3 * 2);
      for (let k = 0, vi = 0; k < pos.length; k += 3, vi += 2) {
        uvs[vi] = pos[k] * 0.28;
        uvs[vi + 1] = pos[k + 2] * 0.28;
      }
      g.setAttribute('uv', new T.Float32BufferAttribute(uvs, 2));
      raw.add(material, g, undefined, streetHeight ? null : surfaceGrade, !!surfaceGrade);
    };
    const build = (parent, options) => {
      if (!streetHeight) return raw.build(parent, options);
      const first = parent.children.length;
      raw.build(parent, options);
      for (const mesh of parent.children.slice(first)) {
        if (mesh.material === options?.smoothMaterial) {
          const geometry = mesh.geometry;
          mesh.geometry = mergeVertices(geometry);
          geometry.dispose();
        }
        const pos = mesh.geometry.attributes.position;
        const offsets = Array.from({length: pos.count}, (_, i) => pos.getY(i));
        const sync = () => {
          const heights = new Map();
          for (let i = 0; i < pos.count; i++) {
            const u = pos.getX(i), v = pos.getZ(i), key = u + ',' + v;
            let grade = heights.get(key);
            if (grade === undefined) heights.set(key, grade = streetHeight(u, v));
            pos.setY(i, offsets[i] + grade);
          }
          pos.needsUpdate = true;
          mesh.geometry.computeVertexNormals();
          mesh.geometry.computeBoundingBox();
          mesh.geometry.computeBoundingSphere();
        };
        mesh.userData.syncRoadHeight = sync;
        sync();
      }
    };
    return {raw, box, solid, disc, strip, flat: raw.flat, build};
  }

  const roundedRect = (u0, v0, u1, v1, r) => {
    const s = new T.Shape();
    // Shape y becomes -z once laid flat, so v is negated here.
    const y0 = -v1, y1 = -v0;
    s.moveTo(u0 + r, y0);
    s.lineTo(u1 - r, y0);
    s.quadraticCurveTo(u1, y0, u1, y0 + r);
    s.lineTo(u1, y1 - r);
    s.quadraticCurveTo(u1, y1, u1 - r, y1);
    s.lineTo(u0 + r, y1);
    s.quadraticCurveTo(u0, y1, u0, y1 - r);
    s.lineTo(u0, y0 + r);
    s.quadraticCurveTo(u0, y0, u0 + r, y0);
    return s;
  };

  const textures = new Map();
  function signTexture(key, w, h, draw) {
    if (!textures.has(key)) {
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      draw(c.getContext('2d'), w, h);
      const t = new T.CanvasTexture(c);
      t.colorSpace = T.SRGBColorSpace;
      t.anisotropy = 4;
      textures.set(key, t);
    }
    return textures.get(key);
  }
  function fitText(ctx, text, maxW, size, weight = 800) {
    do ctx.font = `${weight} ${size}px "Be Vietnam Pro", "Segoe UI", Arial, sans-serif`;
    while (ctx.measureText(text).width > maxW && (size -= 2) > 10);
  }
  function board(key, w, h, pxPerM, draw) {
    const tex = signTexture(key, Math.round(w * pxPerM), Math.round(h * pxPerM), draw);
    return new T.Mesh(new T.PlaneGeometry(w, h), new T.MeshBasicMaterial({map: tex, toneMapped: false}));
  }

  /** Height a road runs at: the ground, or the deck of a bridge where one carries it over water. */
  const roadHeight = (x, z) => Math.max(terrain.height(x, z), terrain.world?.deck?.(x, z) ?? -Infinity);
  const approachMaterials = [M.asphalt, M.curb, M.walk, mat(0xffffff, {vertexColors: true, transparent: true, depthWrite: false})];
  const sunwindApproachWalk = getSunwindDirtMaterials().stepDirt;
  const sunwindApproachMaterials = [M.asphalt, sunwindApproachWalk, sunwindApproachWalk, approachMaterials[3]];
  const landingWalk = applyLandingWalkBlendTSL(M.walk.clone(), M.walk.color);
  const landingMaterials = [M.asphalt, M.curb, landingWalk, approachMaterials[3]];
  function approach(curve, width, shoulder, verge, endJoin, useSunwindWalk = false) {
    const {geometry, syncHeight, at} = approachGeometry(curve, {width, sidewalk: tpl.sidewalkWidth, surface: roadHeight, shoulder, verge, endJoin});
    const materials = useSunwindWalk ? sunwindApproachMaterials : (endJoin?.blendWalk ? landingMaterials : approachMaterials);
    const mesh = new T.Mesh(geometry, materials);
    mesh.name = 'district-approach-surface';
    mesh.receiveShadow = true;
    mesh.userData.studioPassThrough = true;
    mesh.userData.syncRoadHeight = syncHeight;
    mesh.userData.approachAt = at;
    return mesh;
  }

  /** A ribbon laid on the natural ground along world points, for roads outside the level pads. */
  function drapedRibbon(points, width, material, lift = 0.07, closed = false) {
    const curve = districtRoadCurve(points, closed);
    const n = Math.max(2, Math.ceil(curve.getLength() / 0.4)), across = Math.max(2, Math.ceil(width / 0.4)), pos = [], idx = [];
    for (let i = 0; i <= n; i++) {
      const u = closed && i === n ? 0 : i / n;
      const p = curve.getPointAt(u), t = curve.getTangentAt(u), nx = -t.z, nz = t.x;
      for (let j = 0; j <= across; j++) {
        const o = (j / across - 0.5) * width, x = p.x + nx * o, z = p.z + nz * o;
        pos.push(x, roadHeight(x, z) + lift, z);
      }
    }
    for (let i = 0; i < n; i++) for (let j = 0; j < across; j++) {
      const a = i * (across + 1) + j, b = a + 1, c = a + across + 1, d = c + 1;
      idx.push(a, b, c, b, d, c);
    }
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    const mesh = new T.Mesh(g, material);
    mesh.receiveShadow = true;
    mesh.userData.syncRoadHeight = () => {
      const p = g.attributes.position;
      for (let i = 0; i < p.count; i++) p.setY(i, roadHeight(p.getX(i), p.getZ(i)) + lift);
      p.needsUpdate = true;
      g.computeVertexNormals();
      g.computeBoundingSphere();
    };
    return mesh;
  }

  // ---- trees, instanced per district ----
  const treeParts = {};
  function treeGeometry(kind) {
    if (treeParts[kind]) return treeParts[kind];
    const cyl = (r0, r1, h, y, seg = 6) => new T.CylinderGeometry(r0, r1, h, seg).translate(0, y + h / 2, 0);
    const cone = (r, h, y, seg = 7) => new T.ConeGeometry(r, h, seg).translate(0, y + h / 2, 0);
    let parts;
    if (kind === 'snowpine') {
      const g = createGhibliTreeParts('snowpine');
      parts = [
        {m: 'ghibliTrunk', g: g.trunk},
        {m: 'ghibliSnowPine', g: g.canopy}
      ];
    } else if (kind === 'pine') {
      const g = createGhibliTreeParts('pine');
      parts = [
        {m: 'ghibliTrunk', g: g.trunk},
        {m: 'ghibliPine', g: g.canopy}
      ];
    } else if (kind === 'palm') {
      const g = createGhibliTreeParts('palm');
      parts = [
        {m: 'ghibliTrunk', g: g.trunk},
        {m: 'ghibliPalm', g: g.canopy}
      ];
    } else if (kind === 'cactus') {
      // Smoothly ribbed organic Saguaro cactus (replaces faceted 8-sided low-poly capsules!)
      const makeFlutedStem = (rBot, rTop, h, ribs = 10) => {
        const g = new T.CylinderGeometry(rTop, rBot, h, ribs * 2, 8, false);
        const p = g.attributes.position;
        for (let i = 0; i < p.count; i++) {
          const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
          const ang = Math.atan2(z, x);
          const rad = Math.hypot(x, z);
          if (rad > 0.01) {
            const topRound = y > h * 0.42 ? Math.cos(((y - h * 0.42) / (h * 0.08 + 1e-4)) * Math.PI * 0.45) : 1.0;
            const flute = (1 + 0.11 * Math.cos(ang * ribs)) * Math.max(0.25, topRound);
            p.setX(i, x * flute);
            p.setZ(i, z * flute);
          }
        }
        g.computeVertexNormals();
        return g;
      };
      const makeArm = (dir, yStart, reach, upH) => {
        const curve = new T.CatmullRomCurve3([
          new T.Vector3(0, yStart, 0),
          new T.Vector3(dir * reach * 0.72, yStart + 0.06, 0),
          new T.Vector3(dir * reach, yStart + 0.34, 0),
          new T.Vector3(dir * reach * 0.96, yStart + upH, 0)
        ]);
        const arm = new T.TubeGeometry(curve, 14, 0.17, 12, false);
        const cap = new T.SphereGeometry(0.17, 10, 8).translate(dir * reach * 0.96, yStart + upH, 0);
        return [arm, cap];
      };
      const mainCap = new T.SphereGeometry(0.29, 12, 8).scale(1, 0.72, 1).translate(0, 2.55, 0);
      const body = [
        makeFlutedStem(0.26, 0.31, 2.6, 10).translate(0, 1.3, 0),
        mainCap,
        ...makeArm(1, 1.25, 0.64, 0.98),
        ...makeArm(-1, 0.95, 0.58, 0.85)
      ];
      parts = [{m: 'canopy', g: mergeGeometries(body.map(g => g.toNonIndexed()))}];
    } else {
      const g = createGhibliTreeParts('lush');
      parts = [
        {m: 'ghibliTrunk', g: g.trunk},
        {m: 'ghibliLeaf', g: g.canopy}
      ];
    }
    return (treeParts[kind] = parts);
  }
  const _treeWorldPos = new T.Vector3();
  function plantTrees(parent, kind, colors, spots) {
    if (!spots.length) return;
    // Enforce global canopy-to-canopy collision clearance across ALL districts, East Island park & World Forest
    if (circulation?.claimTree) {
      parent.updateMatrixWorld(true);
      const scope = parent.name || 'district-trees';
      const rBase = kind === 'palm' ? 3.2 : kind === 'cactus' ? 1.4 : (kind === 'pine' || kind === 'snowpine') ? 2.15 : 2.85;
      spots = spots.filter(s => {
        _treeWorldPos.set(s.u, 0, s.v).applyMatrix4(parent.matrixWorld);
        return circulation.claimTree(_treeWorldPos.x, _treeWorldPos.z, rBase * (s.s || 1), scope);
      });
      if (!spots.length) return;
    }
    const dummy = new T.Object3D(), tint = new T.Color(), whiteCol = new T.Color(0xffffff);
    // Unify ALL walkable district trees ('round', 'pine', 'snowpine' — VistaX, 9KOLOR, Inverse, Film Studio, K87K...) onto hardware-instanced ez-tree!
    // Keep only sandy-beach coconut 'palm' (CleverGroup / coastal beach landmarks) and desert 'cactus' (F35STORY canyon) on their biome silhouettes.
    if (kind === 'round' || kind === 'pine' || kind === 'snowpine') {
      const { variants, leafMat } = getDistrictEzTreeVariants(kind, colors);
      const barkMat = getGhibliBarkMaterial();
      const buckets = new Map();
      spots.forEach((s, i) => {
        const v = variants[Math.floor((s.r * 97 + i) % variants.length)];
        if (!buckets.has(v.idx)) buckets.set(v.idx, { v, list: [] });
        buckets.get(v.idx).list.push(s);
      });
      const baseScale = kind === 'snowpine' ? 0.90 : kind === 'pine' ? 0.88 : 0.84;
      for (const { v, list } of buckets.values()) {
        if (!v.trunk || !v.leaf || !list.length) continue;
        const tm = new T.InstancedMesh(v.trunk, barkMat, list.length);
        const lm = new T.InstancedMesh(v.leaf, leafMat, list.length);
        tm.name = `ez-district-${kind}-trunk-${v.idx}`;
        lm.name = `ez-district-${kind}-leaf-${v.idx}`;
        tm.castShadow = false; // Real trunk + dappled leaf shadows are baked ONCE at boot (0ms runtime cost!)
        tm.receiveShadow = true;
        lm.castShadow = false;
        lm.receiveShadow = true;
        for (let i = 0; i < list.length; i++) {
          const s = list[i];
          dummy.position.set(s.u, (parent.userData.groundLift?.(s.u, s.v) || 0) - 0.08, s.v);
          dummy.rotation.y = s.r * Math.PI * 2;
          dummy.scale.setScalar(s.s * baseScale);
          dummy.updateMatrix();
          tm.setMatrixAt(i, dummy.matrix);
          lm.setMatrixAt(i, dummy.matrix);
          if (kind === 'snowpine') {
            lm.setColorAt(i, whiteCol);
          } else {
            const shade = 0.96 + (s.r - 0.5) * 0.08;
            lm.setColorAt(i, tint.setRGB(shade, shade, shade));
          }
        }
        tm.instanceMatrix.needsUpdate = true;
        lm.instanceMatrix.needsUpdate = true;
        if (lm.instanceColor) lm.instanceColor.needsUpdate = true;
        tm.computeBoundingBox();
        tm.computeBoundingSphere();
        lm.computeBoundingBox();
        lm.computeBoundingSphere();
        parent.add(tm, lm);
      }
      return;
    }
    for (const part of treeGeometry(kind)) {
      const material = part.m === 'trunk' ? M.trunk
        : part.m === 'ghibliTrunk' ? (kind === 'palm' ? getGhibliPalmBarkMaterial() : getGhibliBarkMaterial())
        : part.m === 'ghibliSnowPine' ? getGhibliSnowPineMaterial()
        : part.m === 'ghibliPine' ? getGhibliPineMaterial()
        : part.m === 'ghibliPalm' ? getGhibliPalmMaterial()
        : part.m === 'ghibliLeaf' ? getGhibliCanopyMaterial()
        : part.m === 'snow' ? M.snow
        : mat(0xffffff, {roughness: 0.82});
      const mesh = new T.InstancedMesh(part.g, material, spots.length);
      mesh.name = `district-tree:${kind}:${part.m}`;
      spots.forEach((s, i) => {
        dummy.position.set(s.u, parent.userData.groundLift?.(s.u,s.v)||0, s.v);
        dummy.rotation.y = s.r * Math.PI * 2;
        const gScale = (part.m === 'ghibliPalm') ? 0.82
          : (part.m === 'ghibliSnowPine') ? 1.02
          : (part.m === 'ghibliTrunk' || part.m === 'ghibliLeaf' || part.m === 'ghibliPine') ? (kind === 'palm' ? 0.82 : kind === 'snowpine' ? 1.02 : 1.02)
          : 1.0;
        dummy.scale.setScalar(s.s * gScale);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
        if (part.m === 'canopy') {
          mesh.setColorAt(i, tint.setHex(colors[Math.floor(s.r * 97) % colors.length]));
        } else if (part.m === 'ghibliSnowPine') {
          // Keep crisp white alpine snow blanket bright and pure
          mesh.setColorAt(i, whiteCol);
        } else if (part.m === 'ghibliPalm') {
          tint.setHex(0xeefae2).lerp(whiteCol, 0.55);
          mesh.setColorAt(i, tint);
        } else if (part.m === 'ghibliLeaf' || part.m === 'ghibliPine') {
          tint.setHex(colors[Math.floor(s.r * 97) % colors.length]);
          if (tint.r > tint.g * 1.15) tint.setRGB(1.45, 0.92, 1.15); // vibrant sakura blossoms
          else tint.lerp(whiteCol, 0.80);
          mesh.setColorAt(i, tint);
        }
      });
      // Opaque trunks & coastal coconut palm fronds cast crisp grounded shadows
      mesh.castShadow = (part.m === 'ghibliTrunk' || part.m === 'trunk' || part.m === 'canopy' || part.m === 'ghibliPalm');
      mesh.receiveShadow = true;
      parent.add(mesh);
    }
  }

  // Gracefully S-curved Sunwind inter-district dirt trails on the East Island (9KOLOR <-> VistaX <-> Windmill <-> Flower Hill)
  // Pre-sampled before district build so BOTH trees, wildflowers AND unplanned +NEW lots strictly avoid every curved dirt path!
  // Compute exact world turnaround centers for 9KOLOR & VistaX so curved dirt trails weld seamlessly to their outer dirt rings!
  const sunwindTurnCenters = [];
  let k9Turn = [198, 62], vxTurn = [227, -27];
  for (const sl of plan.slots || []) {
    if (sl.clientId !== '9kolor' && sl.clientId !== 'vistax') continue;
    const f = slotFrame(sl, tpl);
    const re = spineEnd(sl, tpl, openLotCount(sl, tpl, 0));
    const tc = f.toWorld(...f.road.map(re, 0));
    sunwindTurnCenters.push([tc[0], tc[1], 7.6]);
    if (sl.clientId === '9kolor') k9Turn = tc;
    if (sl.clientId === 'vistax') vxTurn = tc;
  }
  if (typeof window !== 'undefined') window.__sunwindTurnarounds = sunwindTurnCenters;

  const EAST_TRAIL_SPECS = [
    { name: 'trail-9kolor-flowerhill', w: 3.1, pts: [[k9Turn[0] + 9.0, k9Turn[1] - 0.8], [218, 56], [231, 64], [242, 59], [250, 64]] },
    { name: 'trail-vistax-9kolor-mid', w: 3.2, pts: [[187.5, -12.8], [192, -1], [181, 14], [194, 30], [186, 46.8]] },
    { name: 'trail-windmill-flowerhill', w: 3.2, pts: [[vxTurn[0] + 1.8, vxTurn[1] + 9.0], [236, -11], [246, 2], [244, 16], [260, 32], [264, 48]] },
    { name: 'trail-vistax-9kolor-west', w: 3.0, pts: [[158, -8.2], [151, 5], [163, 22], [158, 38.2]] }
  ];
  // Parametric weld: snap every inter-district dirt trail endpoint directly onto the exact centerline
  // of the nearest VistaX/9KOLOR sandy sidewalk, turnaround dirt ring, or Flower Hill loop (ZERO grass gaps!)
  {
    const snapTargets = [];
    const rw0 = tpl.roadWidth / 2, sw0 = tpl.sidewalkWidth;
    const dirtMidOff0 = rw0 + 0.58 + sw0 * 0.5;
    for (const sl of plan.slots || []) {
      if (sl.clientId !== '9kolor' && sl.clientId !== 'vistax') continue;
      const f = slotFrame(sl, tpl);
      const re = spineEnd(sl, tpl, openLotCount(sl, tpl, 0));
      const [tcx, tcz] = f.toWorld(...f.road.map(re, 0));
      const ringMidR = 7.6 + 0.58 + 2.45 * 0.5;
      // Turnaround dirt ring centerline samples
      for (let i = 0; i < 48; i++) {
        const a = (i / 48) * Math.PI * 2;
        snapTargets.push([tcx + Math.cos(a) * ringMidR, tcz + Math.sin(a) * ringMidR]);
      }
      // Left & right sandy sidewalk centerline samples
      const sMax = Math.max(4, re - tpl.turnaroundRadius);
      for (const side of [-1, 1]) {
        for (let s = 0; s <= sMax; s += 1.2) {
          snapTargets.push(f.toWorld(...f.road.map(s, side * dirtMidOff0)));
        }
      }
      // Flower Hill 360° dirt walking loop centerline
      for (const m of sl.landmarks || []) {
        if (m.kind === 'flower-hill' && m.at) {
          for (let i = 0; i < 48; i++) {
            const a = (i / 48) * Math.PI * 2;
            snapTargets.push([m.at[0] + Math.cos(a) * 16.5, m.at[1] + Math.sin(a) * 16.5]);
          }
        }
      }
    }
    const snapEndpoint = (pt) => {
      let best = null, bestD2 = 7.0 * 7.0;
      for (let i = 0; i < snapTargets.length; i++) {
        const dx = pt[0] - snapTargets[i][0], dz = pt[1] - snapTargets[i][1];
        const d2 = dx * dx + dz * dz;
        if (d2 < bestD2) { bestD2 = d2; best = snapTargets[i]; }
      }
      return best ? [best[0], best[1]] : pt;
    };
    for (const ts of EAST_TRAIL_SPECS) {
      ts.pts[0] = snapEndpoint(ts.pts[0]);
      ts.pts[ts.pts.length - 1] = snapEndpoint(ts.pts[ts.pts.length - 1]);
    }
  }
  const eastTrailSamples = [];
  const eastTrailZone = circulation ? circulation.zone('east-island-trails') : null;
  for (const ts of EAST_TRAIL_SPECS) {
    const curve = new T.CatmullRomCurve3(ts.pts.map(([x, z]) => new T.Vector3(x, 0, z)));
    const count = Math.max(16, Math.round(curve.getLength() / 1.6));
    const halfW = ts.w * 0.5;
    const poly = [];
    for (let i = 0; i <= count; i++) {
      const p = curve.getPointAt(i / count);
      eastTrailSamples.push({ x: p.x, z: p.z, r: halfW });
      poly.push([p.x, p.z]);
    }
    // Register every curved dirt trail into the unified global circulation exclusion grid
    // so NO tree, bush, grass blade, or wildflower anywhere in the engine can ever grow on a footpath!
    eastTrailZone?.path(poly, ts.w + 0.8);
  }
  // Also register Sunwind turnarounds, Flower Hill perimeter dirt loop, and landmark footpaths (e.g. beach-dirt-trail)
  if (eastTrailZone) {
    for (const [tcx, tcz, tR] of sunwindTurnCenters) eastTrailZone.disk(tcx, tcz, tR + 2.8);
    for (const sl of plan.slots || []) {
      for (const m of sl.landmarks || []) {
        if (m.path?.length > 1 && m.kind !== 'hill-sign') {
          const curve = new T.CatmullRomCurve3(m.path.map(([x, z]) => new T.Vector3(x, 0, z)));
          const n = Math.max(12, Math.round(curve.getLength() / 1.6));
          const pts = [];
          for (let i = 0; i <= n; i++) { const p = curve.getPointAt(i / n); pts.push([p.x, p.z]); }
          eastTrailZone.path(pts, 3.6);
        }
        if (m.kind === 'flower-hill' && m.at) eastTrailZone.disk(m.at[0], m.at[1], 19.2);
      }
    }
  }
  const eastIslandTrailClear = (wx, wz, pad = 2.0) => {
    if (wx < 142 || wx > 276 || wz < -24 || wz > 76) return true;
    for (let i = 0; i < eastTrailSamples.length; i++) {
      const s = eastTrailSamples[i];
      const d = s.r + pad;
      const dx = wx - s.x, dz = wz - s.z;
      if (dx * dx + dz * dz < d * d) return false;
    }
    return true;
  };
  window.__eastIslandTrailClear = eastIslandTrailClear;

  // Ground under a point of the world: the campus ground, and the far land past its edge.
  const fine = new T.Box3().setFromBufferAttribute(new T.BufferAttribute(terrain.basePosArray, 3));
  const ground = (x, z) => x >= fine.min.x && x <= fine.max.x && z >= fine.min.z && z <= fine.max.z ? terrain.height(x, z) : terrain.designHeight(x, z);
  const landmarks = createLandmarks({batch, mat, M, signTexture, plantTrees, ground, circulation, lampHead: LAMP_HEAD});

  /** Smoothly sculpted organic rock boulder (replaces faceted low-poly DodecahedronGeometry dice!). */
  function organicRockGeo(r, sy = 0.68, seed = 1.0) {
    const geo = mergeVertices(new T.IcosahedronGeometry(r, 2));
    const p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      const nx = x / (r || 1), ny = y / (r || 1), nz = z / (r || 1);
      const lump = 1.0
        + 0.13 * Math.sin(nx * 3.1 + ny * 2.4 + seed)
        + 0.10 * Math.cos(nz * 3.5 - nx * 2.2 + seed * 1.6);
      p.setXYZ(i, x * 1.08 * lump, y * sy * lump * (ny < 0 ? 0.50 : 0.95), z * 0.92 * lump);
    }
    geo.computeVertexNormals();
    return geo;
  }

  // ---- landscape dressing; every function works in the slot's own (u, v) ----
  const windmillRotors = [];
  const DRESS = {
    grassland(b, ctx) {
      const {rand, depth, map, gy, group, clear} = ctx;
      // Abundant dreamy Sunwind wildflower meadows & roadside poppy/daisy/sunflower drifts!
      const items = [];
      const kinds = ['daisy', 'poppy', 'gold', 'lavender', 'pink', 'daisy'];
      // Sweeping meadow flower clusters
      for (const [at, offset] of [[0.14, 18.8], [0.26, -19.8], [0.40, 20.2], [0.54, -20.8], [0.68, 19.6], [0.80, -20.5], [0.90, 18.4]]) {
        for (let c = 0; c < 4; c++) {
          const cu = at * depth + (c - 1.5) * 3.0 + (rand() - 0.5) * 1.4;
          const cv = offset + (rand() - 0.5) * 2.4;
          if (!clear(cu, cv, 1.3)) continue;
          const baseKind = kinds[(c + Math.floor(at * 13)) % kinds.length];
          for (let k = 0; k < 14; k++) {
            const ang = rand() * Math.PI * 2, rad = Math.sqrt(rand()) * 2.15;
            const s = cu + Math.cos(ang) * rad, o = cv + Math.sin(ang) * rad;
            const [u, v] = map(s, o);
            if (ctx.toWorld && !eastIslandTrailClear(...ctx.toWorld(u, v), 1.8)) continue;
            const y = gy(u, v);
            if (!Number.isFinite(y)) continue;
            const kind = (k === 0 && rand() < 0.50) ? 'sunflower' : (rand() < 0.65 ? baseKind : 'daisy');
            items.push({ x: u, y: y - 0.04, z: v, scale: (kind === 'sunflower' ? 0.90 : 0.85) + rand() * 0.36, rotY: rand() * Math.PI * 2, kind });
          }
        }
      }
      // Romantic wildflower verges bordering both sides of the winding Sunwind dirt road!
      for (let s = 8; s < Math.min(depth - 6, (ctx.roadEnd ?? depth) - 10.5); s += 2.6) {
        for (const side of [-1, 1]) {
          if (rand() < 0.25) continue;
          const o = side * (6.6 + rand() * 1.6);
          if (!clear(s, o, 0.9)) continue;
          const [u, v] = map(s, o);
          if (ctx.toWorld && !eastIslandTrailClear(...ctx.toWorld(u, v), 1.8)) continue;
          const y = gy(u, v);
          if (!Number.isFinite(y)) continue;
          const k = kinds[Math.floor(s * 0.35 + (side > 0 ? 2 : 0)) % kinds.length];
          for (let j = 0; j < 3; j++) {
            const fx = u + (rand() - 0.5) * 0.9, fz = v + (rand() - 0.5) * 0.9;
            if (ctx.toWorld && !eastIslandTrailClear(...ctx.toWorld(fx, fz), 1.6)) continue;
            items.push({
              x: fx, y: y - 0.04, z: fz,
              scale: 0.78 + rand() * 0.34, rotY: rand() * Math.PI * 2,
              kind: j === 0 ? 'daisy' : k
            });
          }
        }
      }
      if (group && items.length) group.add(createBotanicalFlowerBed(items, 'grassland-flowers'));
      // Authentic Sunwind / Studio Ghibli Windmill Tower built in TRUE rigid local 3D space (ZERO curved-road warping, ZERO floating parts, solid roof soffit!)
      const u = depth - 9, v = 20;
      if (!ctx.clear(u, v, 4.6) || !group) return;
      const cm = getGhibliCottageMaterials();
      const canvasSailMat = mat(0xf4ecda, {roughness: 0.86, side: T.DoubleSide});
      const ironMat = mat(0x3a3e44, {roughness: 0.55, metalness: 0.55});
      const brassMat = mat(0xd8b25a, {roughness: 0.38, metalness: 0.65});

      const [wu, wv] = map(u, v);
      const [wuNext, wvNext] = map(u + 1.0, v);
      const millYaw = Math.atan2(-(wvNext - wv), wuNext - wu);
      const millGroup = new T.Group();
      millGroup.name = 'sunwind-windmill-rigid';
      millGroup.position.set(wu, 0, wv);
      millGroup.rotation.y = millYaw;

      const millStatic = new T.Group();
      const mAdd = (material, geo, x, y, z) => {
        const mesh = new T.Mesh(geo, material);
        mesh.position.set(x, y, z);
        mesh.castShadow = mesh.receiveShadow = true;
        millStatic.add(mesh);
      };

      // 1. Cut-stone ashlar masonry base + projecting stone cornice ledge + tapered weathered-plaster 2-story tower
      mAdd(cm.stoneQuoin, new T.CylinderGeometry(2.08, 2.24, 2.18, 24), 0, 1.08, 0);
      mAdd(cm.stoneQuoin, new T.CylinderGeometry(2.22, 2.14, 0.24, 24), 0, 2.22, 0);
      mAdd(cm.creamPlaster, new T.CylinderGeometry(1.64, 2.04, 5.24, 24), 0, 4.88, 0);

      // 2. Arched wooden front door with cut-stone arch surround & stone steps facing west (-X)
      mAdd(cm.stoneQuoin, new T.CylinderGeometry(0.68, 0.68, 0.44, 16).rotateZ(Math.PI / 2), -1.96, 1.62, 0);
      mAdd(cm.stoneQuoin, new T.BoxGeometry(0.44, 1.62, 1.36), -1.96, 0.81, 0);
      mAdd(cm.cedarBeam, new T.CylinderGeometry(0.52, 0.52, 0.48, 16).rotateZ(Math.PI / 2), -2.00, 1.56, 0);
      mAdd(cm.cedarBeam, new T.BoxGeometry(0.48, 1.56, 1.04), -2.00, 0.78, 0);
      mAdd(cm.stoneQuoin, new T.BoxGeometry(0.65, 0.24, 1.55), -2.36, 0.12, 0);

      // 3. Authentic Sunwind windows tilted to the EXACT 4.4-deg taper of the tower wall so frame, sill & shutters hug the curved wall 100% flush!
      const darkWindowGlass = mat(0x26323a, {roughness: 0.22, metalness: 0.18});
      const wallSlope = Math.atan2(2.04 - 1.64, 5.24);
      const addMillWindow = (ang, wy) => {
        const wallR = 2.04 - ((wy - 2.26) / 5.24) * 0.40;
        const winMount = new T.Group();
        winMount.position.set(Math.cos(ang) * (wallR - 0.02), wy, Math.sin(ang) * (wallR - 0.02));
        winMount.rotation.y = -ang + Math.PI / 2;
        // Tilt back by wallSlope so the entire window & shutters lie 100% flush along the tapered cylinder!
        const winG = new T.Group();
        winG.rotation.x = -wallSlope;
        winMount.add(winG);
        const wPart = (material, w, h, d, lx, ly, lz, ry = 0) => {
          const m = new T.Mesh(new T.BoxGeometry(w, h, d).rotateY(ry), material);
          m.position.set(lx, ly, lz);
          m.castShadow = m.receiveShadow = true;
          winG.add(m);
        };
        // Deep recessed dark-slate glass pane + dark walnut 2x3 wooden mullions (matches Sunwind reference!)
        wPart(darkWindowGlass, 0.80, 1.06, 0.14, 0, 0, -0.02);
        wPart(cm.cedarBeam, 0.88, 0.08, 0.18, 0, 0.54, 0.01);
        wPart(cm.cedarBeam, 0.88, 0.08, 0.18, 0, -0.54, 0.01);
        wPart(cm.cedarBeam, 0.08, 1.12, 0.18, -0.41, 0, 0.01);
        wPart(cm.cedarBeam, 0.08, 1.12, 0.18, 0.41, 0, 0.01);
        // 2x3 crisp mullions (1 vertical + 2 horizontal)
        wPart(cm.cedarBeam, 0.045, 1.04, 0.17, 0, 0, 0.015);
        wPart(cm.cedarBeam, 0.80, 0.045, 0.17, 0, 0.18, 0.015);
        wPart(cm.cedarBeam, 0.80, 0.045, 0.17, 0, -0.18, 0.015);
        // Matching warm limestone sill & subtle top lintel (unified with stone base!)
        wPart(cm.stoneQuoin, 1.02, 0.13, 0.28, 0, -0.61, 0.04);
        wPart(cm.stoneQuoin, 0.98, 0.11, 0.22, 0, 0.61, 0.02);
        // Deep teal shutters curved inward slightly (+-14 deg) to hug the cylindrical tower wall flush!
        for (const s of [-1, 1]) {
          wPart(cm.tealShutter, 0.34, 1.08, 0.07, s * 0.62, 0, -0.02, -s * 0.24);
        }
        millStatic.add(winMount);
      };
      for (const ang of [0.95, -0.95, 2.35]) addMillWindow(ang, 3.18);
      for (const ang of [0.55, -0.55, 2.65]) addMillWindow(ang, 6.22);

      // 4. Stone bench with 3 tied canvas flour sacks beside the doorway (no fake low-poly ivy spheres!)
      mAdd(cm.stoneQuoin, new T.BoxGeometry(1.55, 0.58, 0.72).rotateY(0.55), 1.55, 0.29, -1.55);
      for (const off of [-0.42, 0.0, 0.42]) {
        const sx = 1.55 + Math.cos(0.55) * off, sz = -1.55 - Math.sin(0.55) * off;
        mAdd(canvasSailMat, new T.SphereGeometry(0.27, 10, 8).scale(0.95, 1.32, 0.95), sx, 0.86, sz);
        mAdd(cm.cedarBeam, new T.TorusGeometry(0.11, 0.025, 6, 10).rotateX(Math.PI / 2), sx, 1.16, sz);
      }

      // 5. Rigid wrap-around rustic wooden balcony: solid deck, 14 wall-anchored timber corbels, 14 seated posts & tight X-braced railing!
      const balY = 4.68, balR = 2.48;
      mAdd(cm.cedarBeam, new T.CylinderGeometry(balR + 0.08, balR, 0.26, 28), 0, balY, 0);
      mAdd(cm.cedarBeam, new T.TorusGeometry(balR - 0.02, 0.07, 8, 32).rotateX(Math.PI / 2), 0, balY + 0.98, 0);
      mAdd(cm.cedarBeam, new T.TorusGeometry(balR - 0.02, 0.055, 8, 32).rotateX(Math.PI / 2), 0, balY + 0.18, 0);
      const postN = 14;
      for (let i = 0; i < postN; i++) {
        const a0 = (i / postN) * Math.PI * 2;
        const a1 = ((i + 1) / postN) * Math.PI * 2;
        const aMid = (a0 + a1) * 0.5;
        // Angled timber corbel firmly anchored from the plaster wall (r=1.65) out to the balcony rim (r=2.40)
        const brk = new T.BoxGeometry(1.18, 0.16, 0.16).rotateZ(0.68).rotateY(-a0);
        mAdd(cm.cedarBeam, brk, Math.cos(a0) * 1.94, balY - 0.42, Math.sin(a0) * 1.94);
        // Vertical railing post seated solidly into balcony deck & top rail
        mAdd(cm.cedarBeam, new T.BoxGeometry(0.11, 0.98, 0.11).rotateY(-a0), Math.cos(a0) * (balR - 0.02), balY + 0.50, Math.sin(a0) * (balR - 0.02));
        // Tight X-braced wooden diagonals meeting cleanly at the adjacent posts
        const chord = 2 * (balR - 0.03) * Math.sin(Math.PI / postN);
        const diagLen = Math.hypot(chord, 0.78);
        const diagAng = Math.atan2(0.78, chord);
        const midR = (balR - 0.03) * Math.cos(Math.PI / postN);
        for (const s of [-1, 1]) {
          const xBar = new T.BoxGeometry(diagLen, 0.06, 0.055).rotateZ(s * diagAng).rotateY(-aMid + Math.PI / 2);
          mAdd(cm.cedarBeam, xBar, Math.cos(aMid) * midR, balY + 0.58, Math.sin(aMid) * midR);
        }
      }

      // 6. Solid cedar-shingle cupola dome roof + SOLID wooden soffit cap underneath (NEVER see-through sky!) + 16 socketed roof rafters + brass weathervane!
      const domePts = [];
      for (let i = 0; i <= 12; i++) {
        const t = i / 12;
        const dr = 2.28 * Math.pow(1 - t, 0.72);
        const dy = 2.15 * Math.sin(t * Math.PI * 0.5);
        domePts.push(new T.Vector2(dr, dy));
      }
      mAdd(cm.cedarShingles, new T.LatheGeometry(domePts, 28), 0, 7.38, 0);
      // Solid underside roof soffit disc sealing the eaves completely from below
      mAdd(cm.cedarBeam, new T.CylinderGeometry(2.26, 2.26, 0.16, 28), 0, 7.36, 0);
      mAdd(cm.cedarBeam, new T.TorusGeometry(2.26, 0.09, 8, 28).rotateX(Math.PI / 2), 0, 7.38, 0);
      for (let i = 0; i < 16; i++) {
        const a = (i / 16) * Math.PI * 2;
        const rafter = new T.BoxGeometry(0.95, 0.16, 0.15).rotateY(-a);
        mAdd(cm.cedarBeam, rafter, Math.cos(a) * 1.82, 7.22, Math.sin(a) * 1.82);
      }
      // Brass spire & arrow weathervane at cupola apex
      mAdd(ironMat, new T.CylinderGeometry(0.04, 0.07, 0.95, 8), 0, 9.85, 0);
      mAdd(brassMat, new T.BoxGeometry(0.05, 0.08, 0.92), 0, 10.18, 0);
      mAdd(brassMat, new T.ConeGeometry(0.14, 0.30, 4).rotateX(Math.PI / 2), 0, 10.18, 0.45);

      // 7. Extended horizontal cedar windshaft (-3.05m -> 57cm CLEAR of 2.48m balcony!) + animated 4-sail rotor
      const shaftTipX = -3.05, hubY = 7.28;
      mAdd(cm.cedarBeam, new T.CylinderGeometry(0.28, 0.40, 2.30, 14).rotateZ(Math.PI / 2), -1.96, hubY, 0);
      mAdd(ironMat, new T.CylinderGeometry(0.36, 0.36, 0.24, 14).rotateZ(Math.PI / 2), shaftTipX + 0.16, hubY, 0);
      batchStaticGroup(millStatic);
      millGroup.add(millStatic);

      const spinHub = new T.Group();
      spinHub.name = 'sunwind-windmill-sails';
      spinHub.position.set(shaftTipX, hubY, 0);
      const woodParts = [], clothParts = [];
      woodParts.push(new T.CylinderGeometry(0.38, 0.38, 0.32, 14).rotateZ(Math.PI / 2));
      for (let i = 0; i < 4; i++) {
        const ang = i * Math.PI / 2 + 0.42;
        woodParts.push(new T.BoxGeometry(0.14, 5.40, 0.16).translate(0, 2.78, 0).rotateX(ang));
        woodParts.push(new T.BoxGeometry(0.07, 4.45, 0.08).translate(0, 3.16, 1.16).rotateX(ang));
        woodParts.push(new T.BoxGeometry(0.06, 4.45, 0.06).translate(0, 3.16, 0.58).rotateX(ang));
        for (let r = 0; r < 10; r++) {
          woodParts.push(new T.BoxGeometry(0.06, 0.055, 1.22).translate(0, 1.12 + r * 0.45, 0.59).rotateX(ang));
        }
        clothParts.push(new T.BoxGeometry(0.025, 4.08, 0.94).translate(-0.04, 3.14, 0.56).rotateX(ang));
      }
      const woodGeo = mergeGeometries(woodParts, false);
      const clothGeo = mergeGeometries(clothParts, false);
      woodParts.forEach(g => g.dispose());
      clothParts.forEach(g => g.dispose());
      if (woodGeo) {
        const wm = new T.Mesh(woodGeo, cm.cedarBeam);
        wm.castShadow = wm.receiveShadow = true;
        spinHub.add(wm);
      }
      if (clothGeo) {
        const cmMesh = new T.Mesh(clothGeo, canvasSailMat);
        cmMesh.castShadow = cmMesh.receiveShadow = true;
        spinHub.add(cmMesh);
      }
      millGroup.add(spinHub);
      group.add(millGroup);
      windmillRotors.push(spinHub);
    },
    'flower-hills'(b, ctx) {
      const {rand, depth, map, gy, group, clear, toWorld} = ctx;
      // Natural airy Sunwind wildflower meadow clusters (strictly clear of ALL dirt trails, roads & turnarounds!)
      const rowKinds = ['pink', 'gold', 'lavender', 'poppy', 'mint'];
      const items = [];
      for (let c = 0; c < 14; c++) {
        const cs = 12 + rand() * Math.max(20, (ctx.roadEnd ?? depth) - 20);
        const co = (c % 2 ? 1 : -1) * (10.5 + rand() * 14.0);
        if (!clear(cs, co, 1.4)) continue;
        const baseKind = rowKinds[c % rowKinds.length];
        for (let k = 0; k < 10; k++) {
          const ang = rand() * Math.PI * 2, rad = Math.sqrt(rand()) * 2.2;
          const s = cs + Math.cos(ang) * rad, o = co + Math.sin(ang) * rad;
          if (!clear(s, o, 0.9)) continue;
          const [u, v] = map(s, o);
          if (toWorld && !eastIslandTrailClear(...toWorld(u, v), 1.9)) continue;
          const y = gy(u, v);
          if (!Number.isFinite(y)) continue;
          const kind = (k === 0 && rand() < 0.45) ? 'sunflower' : (rand() < 0.62 ? baseKind : 'daisy');
          items.push({ x: u, y: y - 0.04, z: v, scale: 0.82 + rand() * 0.34, rotY: rand() * Math.PI * 2, kind });
        }
      }
      // Subtle wildflower tufts outside the flanking dirt footpaths (strictly clear of trails & turnaround!)
      for (let s = 8; s < Math.min(depth - 6, (ctx.roadEnd ?? depth) - 10.5); s += 2.8) {
        for (const side of [-1, 1]) {
          if (rand() < 0.30) continue;
          const o = side * (6.8 + rand() * 1.6);
          if (!clear(s, o, 0.95)) continue;
          const [u, v] = map(s, o);
          if (toWorld && !eastIslandTrailClear(...toWorld(u, v), 1.8)) continue;
          const y = gy(u, v);
          if (!Number.isFinite(y)) continue;
          const k = rowKinds[Math.floor(s * 0.4 + (side > 0 ? 1 : 3)) % rowKinds.length];
          for (let j = 0; j < 2; j++) {
            const fx = u + (rand() - 0.5) * 0.8, fz = v + (rand() - 0.5) * 0.8;
            if (toWorld && !eastIslandTrailClear(...toWorld(fx, fz), 1.6)) continue;
            items.push({
              x: fx, y: y - 0.04, z: fz,
              scale: 0.78 + rand() * 0.32, rotY: rand() * Math.PI * 2,
              kind: j === 0 ? 'daisy' : k
            });
          }
        }
      }
      if (group && items.length) group.add(createBotanicalFlowerBed(items, 'flower-hills-beds'));
    },
    'snow-mountain'(b, ctx) {
      const {rand, depth, roadEnd} = ctx;
      for (let i = 0; i < 16; i++) {
        const r = 0.7 + rand() * 1.1;
        b.solid(M.snow, new T.SphereGeometry(r, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.5, 1), 4 + rand() * (depth - 8), 0, (rand() < 0.5 ? -1 : 1) * (20 + rand() * 3));
      }
      const u = roadEnd + 13;
      if (roadEnd + 20 < depth && ctx.clear(u, -1, 6.2)) {
        const rings = [
          [0, 0.15, 0x6aa1bb], [3.7, 0.15, 0x83b4c9], [4.7, 0.16, 0xb9d9e3],
          [5.25, 0.21, 0xd4e7ed], [5.62, 0.25, 0xecf5f8], [6, 0.02, 0xf5f7fa]
        ];
        const positions = [], indices = [], segments = 42;
        for (const [r, y] of rings) for (let i = 0; i < segments; i++) {
          const a = i * Math.PI * 2 / segments;
          const k = r * (1 + 0.055 * Math.cos(3 * a) + 0.025 * Math.sin(5 * a));
          positions.push(k * Math.cos(a), y, 0.82 * k * Math.sin(a));
        }
        for (let j = 0; j < rings.length - 1; j++) {
          indices.length = 0;
          for (let i = 0; i < segments; i++) {
            const a = j * segments + i, n = j * segments + (i + 1) % segments, c = a + segments, d = n + segments;
            indices.push(a, n, c, n, d, c);
          }
          const g = new T.BufferGeometry();
          g.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
          g.setAttribute('uv', new T.Float32BufferAttribute(new Float32Array(positions.length / 3 * 2), 2));
          g.setIndex(indices);
          g.computeVertexNormals();
          b.solid(mat(rings[j][2], {roughness: j < 2 ? 0.27 : 0.84}), g, u, 0, -1);
        }
      }
    },
    'film-set'(b, ctx) {
      const {depth} = ctx;
      // Clapperboard billboard on the upper hillside.
      const u = depth - 9;
      if (ctx.clear(u, -21, 2.7)) {
        b.box(M.pole, 0.3, 4, 0.3, u, 0, -21);
        b.box(mat(0x20242a), 0.3, 3.4, 5, u, 4, -21);
        for (let i = 0; i < 5; i++) b.box(M.line, 0.34, 0.7, 0.5, u, 6.7, -23 + i);
      }
    },
    'pine-forest'(b, ctx) {
      const {rand, depth} = ctx;
      for (let i = 0; i < 16; i++) {
        const r = 0.48 + rand() * 0.85;
        b.solid(M.rock, organicRockGeo(r, 0.68, i * 1.9), 4 + rand() * (depth - 8), r * 0.24, (rand() < 0.5 ? -1 : 1) * (19.8 + rand() * 3.4));
      }
      for (const v of [-20.6, 20.6]) for (let i = 0; i < 3; i++) for (let j = 0; j < 3 - i; j++) {
        b.solid(M.trunk, new T.CylinderGeometry(0.26, 0.26, 3.4, 10).rotateZ(Math.PI / 2), 8, 0.28 + i * 0.46, v + (j - (2 - i) / 2) * 0.56);
      }
    },
    'red-canyon'(b, ctx) {
      const {rand, depth} = ctx;
      const stone = mat(0xb56d45, {roughness: 0.92});
      for (let i = 0; i < 10; i++) {
        const r = 0.45 + rand() * 0.85;
        b.solid(stone, organicRockGeo(r, 0.62, i * 2.7), 6 + rand() * (depth - 12), r * 0.22, (rand() < 0.5 ? -1 : 1) * (20.2 + rand() * 3.2));
      }
    },
    'tropical-beach'(b, ctx) {
      const {rand, depth} = ctx, stripes = [0xf2545b, 0xffffff, 0xf7b32b, 0x2bb3c0];
      const radius = 1.35, parasols = Array.from({length: 6}, (_, i) => ({
        u: 3.2 + (i % 3) * 3.2, v: (i < 3 ? -1 : 1) * 9.6, color: stripes[i % stripes.length]
      }));
      const placed = [], blocked = [];
      const place = (u, v, color) => {
        if (!ctx.clear(u, v, radius) || !ctx.treeClear(u, v, radius + 0.25)) return false;
        const [x, z] = ctx.map(u, v);
        if (placed.some(p => Math.hypot(x - p.x, z - p.z) < 2 * radius + 0.25)) return false;
        placed.push({x, z});
        b.box(M.pole, 0.1, 2.3, 0.1, u, 0, v);
        b.solid(mat(color), new T.ConeGeometry(radius, 0.6, 14), u, 2.5, v);
        return true;
      };
      for (const p of parasols) if (ctx.clear(p.u, p.v, radius) && !place(p.u, p.v, p.color)) blocked.push(p);
      for (const {u, v, color} of blocked) {
        for (let d = 1; d <= 5; d++) if (place(u, v + Math.sign(v) * d, color)) break;
      }
      for (let i = 0; i < 10; i++) {
        const r = 0.28 + rand() * 0.48;
        b.solid(mat(0xd4c096, {roughness: 0.9}), organicRockGeo(r, 0.55, i * 3.1), 4 + rand() * (depth - 8), r * 0.16, (rand() < 0.5 ? -1 : 1) * (20 + rand() * 3));
      }
    }
  };

  const hoverOverlays = new Map(); // plotId -> {group, fillMat, ringMat, signGroup, signBaseY, target, cur, fillMax, ringMax}
  const reservePlanRules = new Map();
  const reservePlanTrees = new Map();
  let hoveredPlotId = null;

  /** Builds a soft rounded-corner 3D terrain-hugging hover highlight (glowing translucent fill + bright perimeter ring). */
  function organicParcelShape(u0, v0, u1, v1, seed, offset = 0, flipY = false, segments = 64) {
    const cu = (u0 + u1) / 2, cv = (v0 + v1) / 2;
    const rx = Math.max(4, (u1 - u0) / 2), ry = Math.max(4, (v1 - v0) / 2);
    const p1 = (seed * 1.73) % (Math.PI * 2), p2 = (seed * 3.19 + 1.1) % (Math.PI * 2), p3 = (seed * 5.41 + 2.4) % (Math.PI * 2);
    const pts = [];
    for (let i = 0; i < segments; i++) {
      const a = (i / segments) * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a);
      // Soft superellipse base + multi-harmonic organic wave: no straight 90° edges or boxy corners.
      const superR = Math.pow(Math.pow(Math.abs(ca), 2.35) + Math.pow(Math.abs(sa), 2.35), -1 / 2.35);
      const wave = 0.88 + 0.095 * Math.sin(2 * a + p1) + 0.065 * Math.cos(3 * a + p2) + 0.038 * Math.sin(5 * a + p3);
      const rScale = superR * wave;
      const px = ca * rx * rScale, py = sa * ry * rScale;
      const len = Math.hypot(px, py) || 1;
      const x = cu + px + (px / len) * offset;
      const y = cv + py + (py / len) * offset;
      pts.push(new T.Vector2(x, flipY ? -y : y));
    }
    if (flipY) pts.reverse();
    const shape = new T.Shape();
    shape.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) shape.lineTo(pts[i].x, pts[i].y);
    shape.closePath();
    return shape;
  }

  function createPlotHighlight(parent, {id, x0, z0, x1, z1, radius, ringWidth, fillHex, borderHex, yAt, rotY = 0, center = [0, 0], signGroup = null, customShapes = null}) {
    const w = x1 - x0, d = z1 - z0, r = Math.min(radius, w * 0.44, d * 0.44);
    const outer = customShapes ? customShapes.fill : roundedRect(-w / 2, -d / 2, w / 2, d / 2, r);
    const fillGeo = new T.ShapeGeometry(outer, customShapes ? 1 : 14);
    fillGeo.rotateX(-Math.PI / 2);
    const ringShape = customShapes ? customShapes.ringOuter : roundedRect(-w / 2 - ringWidth * 0.4, -d / 2 - ringWidth * 0.4, w / 2 + ringWidth * 0.4, d / 2 + ringWidth * 0.4, r + ringWidth * 0.35);
    const innerHole = customShapes ? customShapes.ringInner : roundedRect(-w / 2 + ringWidth * 0.6, -d / 2 + ringWidth * 0.6, w / 2 - ringWidth * 0.6, d / 2 - ringWidth * 0.6, Math.max(0.2, r - ringWidth * 0.55));
    ringShape.holes.push(innerHole);
    const ringGeo = new T.ShapeGeometry(ringShape, customShapes ? 1 : 14);
    ringGeo.rotateX(-Math.PI / 2);

    const cos = Math.cos(rotY), sin = Math.sin(rotY);
    const drape = (geo, lift) => {
      const p = geo.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const lx = p.getX(i), lz = p.getZ(i);
        const u = center[0] + lx * cos + lz * sin;
        const v = center[1] - lx * sin + lz * cos;
        p.setY(i, yAt(u, v) + lift);
      }
      p.needsUpdate = true;
    };
    drape(fillGeo, 0.14);
    drape(ringGeo, 0.19);

    const fillMat = new T.MeshBasicMaterial({color: fillHex, transparent: true, opacity: 0, depthWrite: false, side: T.DoubleSide, forceSinglePass: true, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3});
    const ringMat = new T.MeshBasicMaterial({color: borderHex, transparent: true, opacity: 0, depthWrite: false, side: T.DoubleSide, forceSinglePass: true, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4});
    const hlGroup = new T.Group();
    hlGroup.name = 'plot-hover:' + id;
    hlGroup.position.set(center[0], 0, center[1]);
    hlGroup.rotation.y = rotY;
    hlGroup.visible = false;
    const fillMesh = new T.Mesh(fillGeo, fillMat);
    const ringMesh = new T.Mesh(ringGeo, ringMat);
    fillMesh.raycast = () => {};
    ringMesh.raycast = () => {};
    fillMesh.renderOrder = 14;
    ringMesh.renderOrder = 15;
    hlGroup.add(fillMesh, ringMesh);
    parent.add(hlGroup);
    const entry = {
      id,
      group: hlGroup,
      fillMat,
      ringMat,
      signGroup,
      signBaseY: signGroup ? signGroup.position.y : 0,
      target: 0,
      cur: 0,
      fillMax: 0.28,
      ringMax: 0.92
    };
    hoverOverlays.set(id, entry);
    return entry;
  }

  // ---- one district ----
  function buildDistrict(slot, client, used, defer, occupiedLots = null) {
    const MAX_READY_PADS = 4;
    const occ = occupiedLots || new Set();
    const lotsAll = slotLots(slot, tpl);
    const pavedLots = new Set(occ);
    const extraReady = Math.max(0, Math.min(MAX_READY_PADS, slot.lots) - pavedLots.size);
    if (extraReady > 0) {
      const anchor = occ.size ? Math.min(...occ) : 1;
      const empty = lotsAll.filter(l => !pavedLots.has(l.n))
        .sort((a, b) => Math.abs(a.n - anchor) - Math.abs(b.n - anchor) || a.n - b.n);
      for (let i = 0; i < Math.min(extraReady, empty.length); i++) pavedLots.add(empty[i].n);
    }
    const isPaved = lot => pavedLots.has(lot.n);
    const newPlotHits = [];
    const frame = slotFrame(slot, tpl), land = LANDSCAPES[slot.landscape] || LANDSCAPES.meadow;
    const group = new T.Group();
    group.name = slot.id;
    group.position.set(slot.gateXZ[0], frame.y, slot.gateXZ[1]);
    group.rotation.y = frame.rotY;
    group.userData.groundLift=frame.localHeight;
    const {depth, road} = frame, b = along(road), flatB = along(road);
    const street = road.curved && road.grade ? along(road, (u, v) => streetGround(...frame.toWorld(u, v)) - frame.y) : b;
    const hasJoinedAccess = !!slot.road?.joinAccessPaving || (plan.accessRoads || []).some(r => {
      const end = r.points?.[r.points.length - 1];
      return end && r.width === tpl.roadWidth && Math.hypot(slot.gateXZ[0] - end[0], slot.gateXZ[1] - end[1]) <= 0.5;
    });
    const streetTop = DISTRICT_PAVING.asphalt, streetStart = hasJoinedAccess ? 0 : -1.5;
    const flushStart = streetStart === 0;
    const isSunwindCountry = slot.clientId === '9kolor' || slot.clientId === 'vistax' || slot.landscape === 'flower-hills';
    const sunwindMats = isSunwindCountry ? getSunwindDirtMaterials() : null;
    const paint = (s, o, length, width, thickness) => {
      if (street === b) flatB.box(M.line, length, thickness, width, s, 0.125, o);
      else if (road.clear(s, o)) street.strip(M.line, s - length / 2, s + length / 2, o, width, streetTop + 0.03, thickness);
    };
    const open = openLotCount(slot, tpl, used), roadEnd = spineEnd(slot, tpl, slot.road?.tierRise?slot.lots:open);
    const rw = tpl.roadWidth / 2, sw = tpl.sidewalkWidth, loop = tpl.walkLoopOffset, lots = slotLots(slot, tpl);
    const form = DISTRICT_FORM[slot.landscape];
    // Keep crisp asphalt on the main driving roads, while ALL pedestrian walkways & garden paths in 9KOLOR & VistaX are sunlit Sunwind dirt trails!
    const surface = form?.surface ? mat(form.surface) : M.asphalt;
    const walk = sunwindMats ? sunwindMats.walk : (form?.walk ? mat(form.walk) : M.walk), boardwalk = mat(0xbd966f);
    const walkWidth = side => side === form?.promenade ? 3.5 : sw;
    const sides = road.lotSide ? [road.lotSide] : [-1, 1];
    const [lotW, lotD] = tpl.lotSize, accent = mat(land.accent), rand = seeded(slot.id);
    const zone = circulation.zone(slot.id);
    // Register every lot/cottage & landmark footprint of this district in Layer 2 (Buildings) BEFORE Pass 2 plants any trees,
    // so NO tree from ANY district, East Island park, or World Forest can ever clip a house wall or roof!
    circulation.removeBuildings?.(slot.id);
    const bldZone = circulation.buildingZone?.(slot.id);
    if (bldZone) {
      for (const lot of lots) {
        const [lwx, lwz] = frame.toWorld(lot.u, lot.v);
        const turn = Math.atan2(-lot.tv, lot.tu);
        const hasBuilding = occ.has(lot.n) || (!isSunwindCountry && isPaved(lot));
        const bw = hasBuilding ? (lotW + 1.6) : (isSunwindCountry ? lotW * 0.52 : lotW + 0.8);
        const bd = hasBuilding ? (lotD + 1.6) : (isSunwindCountry ? lotD * 0.52 : lotD + 0.8);
        bldZone.box(lwx, lwz, bw, bd, frame.rotY + turn);
      }
      if (slot.landscape === 'grassland') {
        const [wwx, wwz] = frame.toWorld(...road.map(depth - 9, 20));
        bldZone.disk(wwx, wwz, 5.2);
      }
    }
    const free = (u, v, r) => circulation.clear(...frame.toWorld(u, v), r);
    const path = (points, width) => zone.path(points.map(p => frame.toWorld(...p)), width);
    const disk = (u, v, r) => zone.disk(...frame.toWorld(u, v), r);
    const box = (s, o, w, d) => zone.box(...frame.toWorld(...road.map(s, o)), w, d, frame.rotY + road.heading(s));
    const strip = (from, to, o, width) => {
      if (to <= from) return;
      const n = Math.ceil(to - from);
      const points = Array.from({length: n + 1}, (_, i) => frame.toWorld(...road.map(from + (to - from) * i / n, o)));
      zone.path(points, width);
      return points;
    };
    const footprint = (s, o, r) => road.clear(s, o) && free(...road.map(s, o), r);
    for (const mark of slot.landmarks || []) if (mark.path?.length > 1 && mark.kind !== 'hill-sign') zone.path(mark.path, 2.3);

    const rows = [...new Set(lots.slice(0, open).map(lot => lot.s))];
    const gaps = rows.flatMap((s, i) => i && s - rows[i - 1] >= 15 ? [(s + rows[i - 1]) / 2] : []);
    const link = (material, s, from, to, width = 1.8, y = 0.14) => {
      if (!road.clear(s, (from + to) / 2) || to === from) return;
      flatB.box(material, width, 0.05, Math.abs(to - from), s, y, (from + to) / 2);
      box(s, (from + to) / 2, width, Math.abs(to - from));
    };
    const spokes = [], service = slot.landscape === 'film-set' ? (rows[0]+rows[1])/2 : null;
    const backlot = service != null && !road.grade;
    const parkAccess = road.joins && rows.length > 2 ? (rows[1] + rows[2]) / 2 : null;
    if (!form) {
      const ring = roundedRect(5 - 0.8, -loop - 0.8, depth - 3 + 0.8, loop + 0.8, 5);
      ring.holes.push(roundedRect(5 + 0.8, -loop + 0.8, depth - 3 - 0.8, loop - 0.8, 4.2));
      flatB.flat(walk, ring, 0.07);
      path(roundedRect(5, -loop, depth - 3, loop, 4.6).getPoints().map(p => [p.x, -p.y]), 1.6);
      for (let s = tpl.firstLotAt; s <= depth - 6; s += 2 * tpl.lotPitch) {
        spokes.push(s);
        for (const side of sides) link(walk, s, side * (rw + sw), side * loop, 1.3);
      }
    } else if (slot.landscape === 'film-set') {
      if (backlot) {
        const alley = -20, width = 4.4, alleyEdge = alley - width / 2, serviceRoad = along(road);
        serviceRoad.strip(surface, 8 + width / 2, service - width / 2, alley, width, 0.071, 0.05);
        strip(8 + width / 2, service - width / 2, alley, width);
        for (const s of [8, service]) {
          serviceRoad.box(surface, width, 0.05, -rw - alleyEdge, s, 0.071, (alleyEdge - rw) / 2);
          if (road.clear(s, (alleyEdge - rw) / 2)) box(s, (alleyEdge - rw) / 2, width, -rw - alleyEdge);
        }
        serviceRoad.build(group, {shadow: false, studioPassThrough: true});
        flatB.box(walk, 8.4, 0.05, 12, service, 0.14, 11);
        box(service, 11, 8.4, 12);
      } else if (!slot.road?.tierRise) {
        // The old flat backlot loop folds inside the new bend and cuts across
        // terrace risers. Hillside lots use the main street and this short spur.
        link(walk, service, rw + sw, 11, 2.4);
        spokes.push(service);
      }
      if (backlot) spokes.push(service);
    } else if (slot.landscape === 'flower-hills') {
      // 9KOLOR Sunwind countryside: NO straight 90-deg box walkways — only central asphalt + flanking dirt + organic curved dirt trails!
      if (gaps[0] != null) spokes.push(gaps[0]);
    } else if (slot.landscape === 'grassland' && gaps.length) {
      // VistaX Sunwind countryside: NO straight rectangular stub or stone plaza disc — only central asphalt + flanking dirt + curved dirt trails!
      spokes.push(gaps[0]);
    } else if (slot.landscape === 'red-canyon' && gaps.length) {
      const s = gaps[0];
      link(walk, s, rw + sw, 18.4);
      flatB.box(walk, 5.8, 0.05, 3.8, s, 0.07, 19);
      box(s, 19, 5.8, 3.8);
      spokes.push(s);
    } else if (slot.landscape === 'snow-mountain' && gaps.length) {
      spokes.push(gaps[0]);
    } else if (form.promenade && gaps.length) {
      spokes.push(gaps[0]);
    }
    if (parkAccess != null) spokes.push(parkAccess);

    street.strip(surface, streetStart, roadEnd, 0, tpl.roadWidth, 0, streetTop, road.streetGrade, flushStart);
    const streetSpine = {id: `road:${slot.id}:spine`, points: strip(streetStart, roadEnd, 0, tpl.roadWidth), halfW: rw};
    const turnR = isSunwindCountry ? 7.6 : tpl.turnaroundRadius;
    const sunwindSideAttach = {};
    if (!road.joins) {
      if (form?.end === 'court' && !slot.road?.tierRise) {
        flatB.box(surface, 4, 0.025, 10.4, roadEnd, 0.103, 0);
        box(roadEnd, 0, 4, 10.4);
      } else {
        flatB.disc(surface, turnR, roadEnd, 0.125, 0, isSunwindCountry ? 48 : 36);
        const turnSwW = sides.length ? Math.max(...sides.map(s => walkWidth(s))) : 0;
        disk(...road.map(roadEnd, 0), isSunwindCountry ? turnR + 3.2 : turnR + turnSwW + 0.5);
        const islandR = isSunwindCountry ? 2.45 : 1.8;
        b.solid(mat(land.verge), new T.CylinderGeometry(islandR, islandR, 0.3, 32), roadEnd, 0.2, 0);
        if (isSunwindCountry && sunwindMats) {
          // Exact geometric weld between curved left/right sandy sidewalks and the turnaround dirt ring:
          // Find each side's exact intersection with the ring centerline so curved roads NEVER leave a grass gap or overlap flap!
          const [tcx, tcz] = frame.toWorld(...road.map(roadEnd, 0));
      const [px0, pz0] = frame.toWorld(...road.map(Math.max(0, roadEnd - 2.2), 0));
      const inAng = Math.atan2(pz0 - tcz, px0 - tcx);
      const vergeGap = 0.58;
      const rIn = turnR + vergeGap;
      const rOut = rIn + 2.45;
      const midR = (rIn + rOut) * 0.5;
      const rWidth = rOut - rIn;

      for (const side of [-1, 1]) {
        const dirtOff = side * (rw + vergeGap + walkWidth(side) * 0.5);
        let prevS = roadEnd, [prevX, prevZ] = frame.toWorld(...road.map(roadEnd, dirtOff));
        let prevD = Math.hypot(prevX - tcx, prevZ - tcz);
        let hit = null;
        const sStop = Math.max(0, roadEnd - turnR - 16);
        for (let s = roadEnd - 0.15; s >= sStop; s -= 0.15) {
          const [wx, wz] = frame.toWorld(...road.map(s, dirtOff));
          const d = Math.hypot(wx - tcx, wz - tcz);
          if (d >= midR) {
            const frac = (midR - prevD) / Math.max(1e-5, d - prevD);
            const sHit = prevS + (s - prevS) * frac;
            const xHit = prevX + (wx - prevX) * frac;
            const zHit = prevZ + (wz - prevZ) * frac;
            hit = { s: sHit, wx: xHit, wz: zHit, ang: Math.atan2(zHit - tcz, xHit - tcx) };
            break;
          }
          prevS = s; prevX = wx; prevZ = wz; prevD = d;
        }
        if (hit) sunwindSideAttach[side] = hit;
      }

      const normPos = a => ((a % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
      let aStart, aSpan;
      if (sunwindSideAttach[-1] && sunwindSideAttach[1]) {
        const aL = sunwindSideAttach[-1].ang;
        const aR = sunwindSideAttach[1].ang;
        const spanLR = normPos(aR - aL);
        const spanRL = normPos(aL - aR);
        // Pick the outer turnaround arc (> PI, wrapping away from incoming road) and overlap slightly by 0.04 rad for a seamless weld
        if (spanLR >= spanRL) {
          aStart = aL - 0.04;
          aSpan = spanLR + 0.08;
        } else {
          aStart = aR - 0.04;
          aSpan = spanRL + 0.08;
        }
      } else {
        const mouthHalf = Math.asin(Math.min(0.95, (rw + vergeGap + 0.12) / rIn));
        aStart = inAng + mouthHalf;
        aSpan = Math.PI * 2 - mouthHalf * 2;
      }
      const ringSeg = 56;
      const rPos = [], rUv = [], rIdx = [];
      for (let i = 0; i <= ringSeg; i++) {
        const ang = aStart + (i / ringSeg) * aSpan;
        const ca = Math.cos(ang), sa = Math.sin(ang);
        const uCoord = ((i / ringSeg) * aSpan * midR) / rWidth;
        for (let j = 0; j <= 2; j++) {
          const frac = j / 2;
          const rr = rIn + frac * rWidth;
          const wx = tcx + ca * rr;
          const wz = tcz + sa * rr;
          const wy = ground(wx, wz) + 0.082;
          const dx = wx - slot.gateXZ[0], dz = wz - slot.gateXZ[1];
          const cRot = Math.cos(-frame.rotY), sRot = Math.sin(-frame.rotY);
          const lx = dx * cRot + dz * sRot;
          const lz = -dx * sRot + dz * cRot;
          rPos.push(lx, wy - frame.y, lz);
          rUv.push(uCoord, frac);
        }
      }
      for (let i = 0; i < ringSeg; i++) {
        for (let j = 0; j < 2; j++) {
          const a = i * 3 + j;
          const c = (i + 1) * 3 + j;
          rIdx.push(a, c, a + 1, a + 1, c, c + 1);
        }
      }
      const ringGeo = new T.BufferGeometry();
      ringGeo.setAttribute('position', new T.Float32BufferAttribute(rPos, 3));
      ringGeo.setAttribute('uv', new T.Float32BufferAttribute(rUv, 2));
      ringGeo.setIndex(rIdx);
      ringGeo.computeVertexNormals();
      const ringMesh = new T.Mesh(ringGeo, sunwindMats.trailRibbon);
      ringMesh.name = 'sunwind-turnaround-dirt-ring';
      ringMesh.receiveShadow = true;
      ringMesh.userData.studioPassThrough = true;
      group.add(ringMesh);
        } else {
          // Seamless raised stone curb + matching sidewalk C-arc wrapping the outer perimeter of standard district turnarounds (e.g. Inverse) + inner island curb!
          const [tu, tv] = road.map(roadEnd, 0);
          const [pu, pv] = road.map(Math.max(0, roadEnd - 2.2), 0);
          const inAng = Math.atan2(pv - tv, pu - tu);
          const turnGroundY = ground(...frame.toWorld(tu, tv)) - frame.y;
          const curbW = DISTRICT_PAVING.curbWidth;
          const mouthHalf = Math.asin(Math.min(0.95, (rw + 0.02) / turnR));
          const a0 = inAng + mouthHalf;
          const a1 = inAng + Math.PI * 2 - mouthHalf;
          const makeArcShape = (r0, r1, startA, endA, seg = 36) => {
            const s = new T.Shape();
            for (let i = 0; i <= seg; i++) {
              const a = startA + (endA - startA) * (i / seg);
              const px = Math.cos(a) * r1, py = -Math.sin(a) * r1;
              if (i === 0) s.moveTo(px, py); else s.lineTo(px, py);
            }
            for (let i = seg; i >= 0; i--) {
              const a = startA + (endA - startA) * (i / seg);
              s.lineTo(Math.cos(a) * r0, -Math.sin(a) * r0);
            }
            s.closePath();
            return s;
          };
          const curbGeo = new T.ExtrudeGeometry(makeArcShape(turnR - 0.02, turnR + curbW, a0, a1, 36), {depth: 0.42, bevelEnabled: false}).rotateX(-Math.PI / 2);
          const curbRing = new T.Mesh(curbGeo, M.curb);
          curbRing.name = 'district-turnaround-curb';
          curbRing.position.set(tu, turnGroundY + DISTRICT_PAVING.curb - 0.42, tv);
          curbRing.receiveShadow = true;
          curbRing.userData.studioPassThrough = true;
          group.add(curbRing);

          if (turnSwW > curbW) {
            const swGeo = new T.ExtrudeGeometry(makeArcShape(turnR + curbW - 0.02, turnR + turnSwW, a0, a1, 36), {depth: 0.38, bevelEnabled: false}).rotateX(-Math.PI / 2);
            const swRing = new T.Mesh(swGeo, walk);
            swRing.name = 'district-turnaround-sidewalk';
            swRing.position.set(tu, turnGroundY + DISTRICT_PAVING.sidewalk - 0.38, tv);
            swRing.receiveShadow = true;
            swRing.userData.studioPassThrough = true;
            group.add(swRing);
          }

          // Crisp raised stone curb framing the center green island
          const islShape = new T.Shape();
          islShape.absarc(0, 0, islandR + 0.18, 0, Math.PI * 2, false);
          const islHole = new T.Path();
          islHole.absarc(0, 0, Math.max(0.2, islandR - 0.06), 0, Math.PI * 2, true);
          islShape.holes.push(islHole);
          const islCurbGeo = new T.ExtrudeGeometry(islShape, {depth: 0.36, bevelEnabled: false, curveSegments: 28}).rotateX(-Math.PI / 2);
          const islCurb = new T.Mesh(islCurbGeo, M.curb);
          islCurb.name = 'district-turnaround-island-curb';
          islCurb.position.set(tu, turnGroundY + 0.24 - 0.36, tv);
          islCurb.receiveShadow = true;
          islCurb.userData.studioPassThrough = true;
          group.add(islCurb);
        }
      }
    }
    if (!form?.unmarked) for (let u = 0.2; u < roadEnd - turnR - 1; u += 3.2) {
      if (!spokes.some(c => Math.abs(u + 0.8 - c) < 2.2)) paint(u + 0.8, 0, 1.6, 0.16, 0.01);
    }
    const turnAttachS = isSunwindCountry
      ? (roadEnd - Math.sqrt(Math.max(1, (turnR + 0.58) ** 2 - (rw + 0.58) ** 2)) - 0.25)
      : (roadEnd - Math.sqrt(Math.max(1, turnR * turnR - rw * rw)) + 0.12);
    for (const side of [-1, 1]) {
      const outside = sides.includes(side), width = walkWidth(side);
      const end = road.joins && !outside
        ? roadEnd - tpl.roadWidth
        : (isSunwindCountry && sunwindSideAttach[side] ? sunwindSideAttach[side].s : turnAttachS);
      const cut = side < 0 && backlot ? [service - 2.2, service + 2.2] : !outside && parkAccess != null ? [parkAccess - 1.2, parkAccess + 1.2] : null;
      const bands = start => cut ? [[start, cut[0]], [cut[1], end]] : [[start, end]];
      if (outside) for (const [from, to] of bands(streetStart)) {
        if (isSunwindCountry && sunwindMats && to > from + 0.5) {
          // Crisp 1:1 textured Sunwind dirt footpath with a UNIFORM ~0.65m green grass verge beside BOTH edges of the central asphalt road!
          const steps = Math.max(4, Math.ceil((to - from) / 3.5));
          const ptsW = [];
          for (let i = 0; i <= steps; i++) {
            const s = from + (to - from) * (i / steps);
            ptsW.push(frame.toWorld(...road.map(s, side * (rw + 0.58 + width * 0.5))));
          }
          if (sunwindSideAttach[side] && Math.abs(to - sunwindSideAttach[side].s) < 0.05) {
            ptsW[ptsW.length - 1] = [sunwindSideAttach[side].wx, sunwindSideAttach[side].wz];
          }
          const sideTrail = createSunwindDirtTrailMesh(ptsW, width + 0.42, ground, `sunwind-sidewalk-${side > 0 ? 'r' : 'l'}`).mesh;
          // Place world-space ribbon into root-aligned space via local inverse transform
          sideTrail.position.set(0, 0, 0);
          const invPos = new T.Vector3(-slot.gateXZ[0], -frame.y, -slot.gateXZ[1]);
          sideTrail.geometry.translate(invPos.x, invPos.y, invPos.z);
          sideTrail.geometry.rotateY(-frame.rotY);
          sideTrail.geometry.computeBoundingSphere();
          sideTrail.userData.studioPassThrough = true;
          group.add(sideTrail);
        } else {
          street.strip(walk, from, to, side * (rw + width / 2), width, 0, DISTRICT_PAVING.sidewalk, road.streetGrade, flushStart && from === 0);
        }
        strip(from, to, side * (isSunwindCountry ? (rw + 0.58 + width * 0.5) : (rw + width / 2)), isSunwindCountry ? (width + 0.65) : width);
      }
      if (!isSunwindCountry) {
        const curbWidth = DISTRICT_PAVING.curbWidth;
        const curbStart = road.joins && !outside ? tpl.gatePlaza[1] + tpl.roadWidth : side < 0 && backlot ? 10.2 : streetStart;
        for (const [from, to] of bands(curbStart)) street.strip(M.curb, from, to, side * (rw + curbWidth / 2), curbWidth, 0, DISTRICT_PAVING.curb, road.streetGrade, flushStart && from === 0);
      }
    }
    for (const u of spokes.filter(u => u < roadEnd - turnR)) for (let i = -2; i <= 2; i++) paint(u, i * 1.1, 2.2, 0.55, 0.012);

    if (!isSunwindCountry) for (const lot of lots.slice(0, open)) {
      if (!isPaved(lot)) continue;
      const curb = rw + walkWidth(lot.side);
      link(walk, lot.s, lot.side * curb, lot.side * (lot.setback + 0.1), 1.4, 0.12);
    }
    const park = road.joins ? landmarks.park(road, b, flatB, {accent, rand, path, disk, free, defer, group, gy: (u, v) => ground(...frame.toWorld(u, v)) - frame.y, entry: parkAccess == null ? null : road.map(parkAccess, -rw)}) : null;
    const built = {group, open, roadEnd, marks: null, newPlotHits, streetSpine};
    defer(() => {

      // Unified Street Lamps along every Client District road (`a_lamp_boulevard` from Xưởng Tiện Ích!)
      const districtLampGroup = new T.Group();
      districtLampGroup.name = 'district-unified-street-lamps';
      for (let u = 16, k = 0; u < roadEnd - 4; u += 12, k++) {
        const s = road.lotSide || (k % 2 ? 1 : -1), v = s * (rw + walkWidth(s) + 0.38);
        if (!footprint(u, v, 0.75)) continue;
        const [lu, lv] = road.map(u, v);
        const ly = frame.localHeight(lu, lv);
        const lamp = cloneOutdoorAmenity('a_lamp_boulevard', { castPointLight: false });
        lamp.position.set(lu, ly, lv);
        // Aim the cantilever arm inward toward the road centerline!
        lamp.rotation.y = road.heading(u) + (s > 0 ? Math.PI : 0);
        districtLampGroup.add(lamp);
      }
      if (districtLampGroup.children.length) {
        batchStaticGroup(districtLampGroup);
        group.add(districtLampGroup);
      }
      const lampHeads = [];

      // Lots: max 4 paved ready pads per district (+ any additional occupied projects);
      // all remaining empty lots stay as pegged plots on natural terrain with a clickable NEW sign.
      const peg = mat(0xf28c28);
      const signPostMat = mat(0x28363e);
      if(slot.road?.tierRise) {
        const walls=batch(),stone=mat(slot.landscape==='snow-mountain'?0x98a8b0:0xc9b99e),coping=mat(0xe9e2d2),hedge=mat(0x668e40);
        for(const lot of lots) {
          if (!isPaved(lot)) continue;
          const turn=Math.atan2(-lot.tv,lot.tu),top=road.elevation(lot.s),h=5.2;
          const plinth=(w,d,depth,y,material)=>{
            const shape=roundedRect(-w/2,-d/2,w/2,d/2,1.3);
            walls.solid(material,new T.ExtrudeGeometry(shape,{depth,bevelEnabled:false,curveSegments:6}).rotateX(-Math.PI/2).rotateY(turn),lot.u,y,lot.v);
          };
          plinth(lotW+2,lotD+1.8,h,top-h,stone);
          plinth(lotW+2.15,lotD+1.95,.14,top-.1,coping);
          if(lot.n<=open) {
            const v=lot.side*(lotD/2+.5),u=lot.u-v*lot.tv,z=lot.v+v*lot.tu;
            walls.box(hedge,lotW-1,.5,.45,u,top+.1,z,turn);
          }
        }
        // Walkers climb via the continuous roadside sidewalks and lot links.
        // A distant Frenet-offset stair run folds back inside tight bends.
        walls.build(group);
        buildHillsideHomes({frame,slot,parent:group,batch,mat});
        for(const home of frame.homes()) {
          zone.box(...frame.toWorld(home.u,home.v),home.w,home.d,frame.rotY+road.heading(home.s));
          const from=home.side*(rw+sw),to=home.side*(12.3-home.d/2);
          b.strip(walk,home.s-.7,home.s+.7,(from+to)/2,Math.abs(to-from),.1,.06);
          strip(home.s-.7,home.s+.7,(from+to)/2,Math.abs(to-from));
        }
      }
      const invisibleHitMat = new T.MeshBasicMaterial({visible: false});
      const allYardFlowers = [];
      const newSignQueue = [];
      for (const lot of lots) {
        // A lot is a rectangle beside the road: `on(a, c)` is the point a metres along it and c metres across from its centre.
        const turn = Math.atan2(-lot.tv, lot.tu), on = (a, c) => [lot.u + a * lot.tu - c * lot.tv, lot.v + a * lot.tv + c * lot.tu];
        const raw = (batchOf, material, w, h, d, a, y, c) => { const [u, v] = on(a, c); batchOf.raw.box(material, w, h, d, u, y, v, turn); };
        const paved = isPaved(lot);
        const occupied = occ.has(lot.n);
        // On hillside districts (Film Studio & K87K), keep the lower entrance area open & airy:
        // hide empty unplanned plots near the gate (lots 1..6) so planned +NEW lots sit cleanly on the upper hill.
        const hideLowerUnplanned = !!slot.road?.tierRise && !paved && !occupied && lot.n <= 6;
        // Keep winding East Island Sunwind dirt trails 100% free of overlapping empty +NEW plots!
        const [lotWx, lotWz] = frame.toWorld(lot.u, lot.v);
        const blockedByTrail = isSunwindCountry && !paved && !occupied && !eastIslandTrailClear(lotWx, lotWz, 4.8);
        if (hideLowerUnplanned || blockedByTrail) continue;
        if (paved) {
          // On Sunwind countryside districts (9KOLOR & VistaX), NO concrete lot slab! Cottages sit directly on lush green grass surrounded by flowers!
          if (!isSunwindCountry) {
            raw(b, mat(land.lot), lotW, 0.16, lotD, 0, 0.02, 0);
          } else {
            // Collect wildflower clusters across ALL cottages in the district into 1 single batched BotanicalFlowerBed (-18 draw calls/district!)
            const yardKinds = ['poppy', 'daisy', 'lavender', 'gold', 'pink', 'sunflower'];
            for (let k = 0; k < 14; k++) {
              const ang = (k / 14) * Math.PI * 2 + rand() * 0.35;
              const rx = lotW * 0.44 + (rand() - 0.5) * 0.9;
              const rz = lotD * 0.44 + (rand() - 0.5) * 0.9;
              const [fu, fv] = on(Math.cos(ang) * rx, Math.sin(ang) * rz);
              if (!eastIslandTrailClear(...frame.toWorld(fu, fv), 1.4)) continue;
              const fy = frame.localHeight(fu, fv);
              const kind = (k % 6 === 0) ? 'sunflower' : yardKinds[(k + lot.n) % 5];
              allYardFlowers.push({ x: fu, y: fy - 0.04, z: fv, scale: (kind === 'sunflower' ? 0.85 : 0.82) + rand() * 0.30, rotY: rand() * Math.PI * 2, kind });
            }
          }
          const plate = board('lot:' + lot.n, 1.5, 0.9, 80, (ctx, w, h) => {
            ctx.fillStyle = '#20262d';
            ctx.fillRect(0, 0, w, h);
            ctx.fillStyle = '#ffffff';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.font = '800 50px "Be Vietnam Pro", Arial, sans-serif';
            ctx.fillText(String(lot.n).padStart(2, '0'), w / 2, h / 2 + 3);
          });
          plate.rotation.x = -Math.PI / 2;
          plate.rotation.z = turn + (lot.side > 0 ? Math.PI : 0);
          const [pu, pv] = on(-lotW / 2 + 1.1, -lot.side * (lotD / 2 - 0.75));
          plate.position.set(pu, .195+frame.localHeight(pu,pv), pv);
          group.add(plate);
        } else {
          // Softly rounded organic plot perimeter (no boxy 90-degree corners)
          const rLot = Math.min(2.4, lotW * 0.3, lotD * 0.3);
          const loopPts = roundedRect(-lotW / 2, -lotD / 2, lotW / 2, lotD / 2, rLot).getSpacedPoints(36);
          for (let i = 0; i < loopPts.length - 1; i += 2) {
            const p0 = loopPts[i], p1 = loopPts[i + 1];
            const mx = (p0.x + p1.x) / 2, mz = (p0.y + p1.y) / 2;
            const segLen = Math.hypot(p1.x - p0.x, p1.y - p0.y) * 0.72;
            const ang = Math.atan2(-(p1.y - p0.y), p1.x - p0.x);
            const [du, dv] = on(mx, mz);
            const dy = isSunwindCountry ? (ground(...frame.toWorld(du, dv)) - frame.y) + 0.085 : 0.065;
            flatB.raw.box(M.line, segLen, 0.016, 0.16, du, dy, dv, turn + ang);
          }
          // 4 soft cylindrical corner bollards inset along the smooth rounded corner arcs
          const pegGeo = new T.CylinderGeometry(0.11, 0.14, 0.76, 8);
          for (const du of [-1, 1]) for (const dv of [-1, 1]) {
            const [pu, pv] = on(du * (lotW / 2 - rLot * 0.28), dv * (lotD / 2 - rLot * 0.28));
            const py = isSunwindCountry ? (ground(...frame.toWorld(pu, pv)) - frame.y) + 0.38 : 0.40;
            b.raw.solid(peg, pegGeo.clone(), pu, py, pv, 0);
          }
          pegGeo.dispose();
        }
        // Any empty lot (especially pegged NEW plots) gets an instanced clickable NEW signboard + rounded 3D hover highlight!
        if (!occupied) {
          const [su, sv] = on(0, -lot.side * (paved ? lotD / 2 - 1.1 : 0));
          const sy = frame.localHeight(su, sv);
          const [wx, wz] = frame.toWorld(lot.u, lot.v);
          const wy = frame.y + frame.localHeight(lot.u, lot.v);
          const plotId = 'newlot:' + lot.id;
          const hlEntry = createPlotHighlight(group, {
            id: plotId,
            x0: -lotW / 2 - 0.3, z0: -lotD / 2 - 0.3,
            x1: lotW / 2 + 0.3, z1: lotD / 2 + 0.3,
            radius: 2.5,
            ringWidth: 0.38,
            fillHex: 0xf7941d,
            borderHex: 0xffc864,
            yAt: (u, v) => frame.localHeight(u, v),
            rotY: turn,
            center: [lot.u, lot.v],
            signGroup: null
          });
          if (!paved) {
            raw(b, signPostMat, 0.16, 1.85, 0.16, 0, 0.02, 0);
            newSignQueue.push({
              x: su,
              y: sy + 2.05,
              z: sv,
              ry: turn + (lot.side > 0 ? Math.PI : 0),
              hlEntry
            });
          }
          const hit = new T.Mesh(new T.BoxGeometry(lotW, 2.6, lotD), invisibleHitMat);
          hit.position.set(lot.u, frame.localHeight(lot.u, lot.v) + 1.3, lot.v);
          hit.rotation.y = turn;
          hit.name = 'new-lot-hit:' + lot.id;
          hit.userData.newLotSlot = {
            id: plotId,
            slotId: slot.id,
            slotLabel: slot.label,
            clientId: client.id,
            clientName: client.name,
            lotNumber: lot.n,
            lotId: lot.id,
            paved,
            worldPos: [wx, wy + 2.8, wz]
          };
          group.add(hit);
          newPlotHits.push(hit);
          clickable?.push(hit);
        }
      }
      if (allYardFlowers.length) {
        group.add(createBotanicalFlowerBed(allYardFlowers, 'cottage-yard-flowers'));
      }
      if (newSignQueue.length) {
        // Hardware-instance ALL +NEW lot signboards in the district into 2 draw calls instead of ~26 separate meshes!
        if (!buildDistrict._newSignAssets) {
          const sample = board('new-lot-sign', 3.1, 1.25, 84, (ctx, w, h) => {
            ctx.fillStyle = '#18242c';
            ctx.fillRect(0, 0, w, h);
            ctx.strokeStyle = '#f7941d';
            ctx.lineWidth = 10;
            ctx.strokeRect(5, 5, w - 10, h - 10);
            ctx.fillStyle = '#f7941d';
            ctx.fillRect(14, 14, 62, h - 28);
            ctx.fillStyle = '#18242c';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.font = '900 54px "Be Vietnam Pro", Arial, sans-serif';
            ctx.fillText('+', 45, h / 2 + 2);
            ctx.fillStyle = '#ffffff';
            ctx.font = '900 52px "Be Vietnam Pro", Arial, sans-serif';
            ctx.fillText('NEW', 164, h / 2 + 3);
          });
          sample.material.side = T.FrontSide;
          const frontGeo = sample.geometry.clone().translate(0, 0, 0.04);
          const backGeo = sample.geometry.clone().rotateY(Math.PI).translate(0, 0, -0.04);
          const dualGeo = mergeGeometries([frontGeo, backGeo], false);
          frontGeo.dispose(); backGeo.dispose(); sample.geometry.dispose();
          buildDistrict._newSignAssets = {
            dualGeo,
            faceMat: sample.material,
            coreGeo: new T.BoxGeometry(3.12, 1.27, 0.06)
          };
        }
        const { dualGeo, faceMat, coreGeo } = buildDistrict._newSignAssets;
        const coresInst = new T.InstancedMesh(coreGeo, signPostMat, newSignQueue.length);
        const facesInst = new T.InstancedMesh(dualGeo, faceMat, newSignQueue.length);
        coresInst.name = 'district-new-lot-sign-cores';
        facesInst.name = 'district-new-lot-sign-faces';
        coresInst.castShadow = false;
        facesInst.castShadow = false;
        const sDummy = new T.Object3D();
        newSignQueue.forEach((sq, i) => {
          sDummy.position.set(sq.x, sq.y, sq.z);
          sDummy.rotation.set(0, sq.ry, 0);
          sDummy.scale.set(1, 1, 1);
          sDummy.updateMatrix();
          coresInst.setMatrixAt(i, sDummy.matrix);
          facesInst.setMatrixAt(i, sDummy.matrix);
          if (sq.hlEntry) {
            sq.hlEntry.signInst = { idx: i, x: sq.x, y: sq.y, z: sq.z, ry: sq.ry, parentRotY: frame.rotY || 0, meshes: [coresInst, facesInst] };
          }
        });
        coresInst.instanceMatrix.needsUpdate = true;
        facesInst.instanceMatrix.needsUpdate = true;
        coresInst.computeBoundingBox();
        coresInst.computeBoundingSphere();
        facesInst.computeBoundingBox();
        facesInst.computeBoundingSphere();
        group.add(coresInst, facesInst);
      }

      const spots = [];
      const spot = (u, v, s = 1) => {
        const [pu, pv] = road.map(u, v), jitter = [(rand() - 0.5) * 0.9, (rand() - 0.5) * 0.9, rand(), s * (0.82 + rand() * 0.4)];
        const x = pu + jitter[0], z = pv + jitter[1];
        const radius = jitter[3] * (land.tree === 'palm' ? PALM_RADIUS : 1.8);
        if (!road.clear(u, v) || road.land(x, z) > 0 || !free(x, z, radius) || spots.some(t => Math.hypot(t.u - x, t.v - z) < 4.6)) return;
        if (isSunwindCountry && !eastIslandTrailClear(...frame.toWorld(x, z), 3.4)) return;
        if (lots.some(l => {
          const dx = x - l.u, dz = z - l.v;
          return Math.abs(dx * l.tu + dz * l.tv) < lotW / 2 + 1.1 && Math.abs(dz * l.tu - dx * l.tv) < lotD / 2 + 1.1;
        })) return;
        if (spokes.some(s => Math.abs(s - u) < 2.3) || (slot.landscape === 'flower-hills' && v < 0 && u < gaps[0] + 2)) return;
        spots.push({u: x, v: z, r: jitter[2], s: jitter[3]});
      };
      if (park) for (const [u, v] of road.inside(7.5, 4.6)) for (let i = 0; i < 5; i++) {
        const a = i * 2.4, x = u + Math.cos(a) * 2.2, z = v + Math.sin(a) * 2.2, s = 0.75 + rand() * 0.5;
        if (park.keep(x, z) && free(x, z, s * 1.8)) spots.push({u: x, v: z, r: rand(), s});
      }
      for (const [at, offset, count] of form?.groves || []) for (let i = 0, phase = rand() * Math.PI * 2; i < count; i++) {
        const a = phase + i * 2.4, r = 1.65 * Math.sqrt(i);
        spot(depth * at + Math.cos(a) * r * 1.35, offset + Math.sin(a) * r);
      }
      // Extra lush Sunwind-style tree groves & romantic shade trees across 9KOLOR & VistaX meadows & dirt roads!
      if (isSunwindCountry) {
        for (let s = 8; s < depth - 4; s += 7.5) {
          for (const side of [-1, 1]) {
            if (rand() < 0.16) continue;
            spot(s + (rand() - 0.5) * 3.5, side * (14.5 + rand() * 8.5), 0.86 + rand() * 0.28);
          }
        }
        // Scenic meadow-park clusters filling open green lawns & slopes (strictly respecting roads, paths & lots via free())
        for (const [at, offset, count] of [
          [0.10, -24, 6], [0.22, 22, 6], [0.34, -20, 7], [0.46, 26, 7],
          [0.58, -26, 7], [0.70, 22, 7], [0.82, -22, 6], [0.92, 20, 6],
          [0.30, -34, 6], [0.55, 35, 7], [0.76, -34, 6]
        ]) {
          for (let i = 0, phase = rand() * Math.PI * 2; i < count; i++) {
            const a = phase + i * 2.35, r = 2.4 * Math.sqrt(i);
            spot(depth * at + Math.cos(a) * r * 1.45, offset + Math.sin(a) * r * 1.25, 0.84 + rand() * 0.32);
          }
        }
        // Broad airy meadow grid scatter across the open grassy peninsula between roads & walkways
        for (let u = 8; u < depth - 4; u += 11.5) {
          for (let v = -42; v <= 42; v += 11.5) {
            if (rand() < 0.48) continue;
            const tu = u + (rand() - 0.5) * 8.2;
            const tv = v + (rand() - 0.5) * 8.2;
            const sc = 0.80 + rand() * 0.34;
            if (road.land(tu, tv) > 0) continue;
            if (!free(tu, tv, 4.4)) continue;
            if (!eastIslandTrailClear(...frame.toWorld(tu, tv), 3.6)) continue;
            if (lots.some(l => {
              const dx = tu - l.u, dz = tv - l.v;
              return Math.abs(dx * l.tu + dz * l.tv) < lotW / 2 + 2.2 && Math.abs(dz * l.tu - dx * l.tv) < lotD / 2 + 2.2;
            })) continue;
            if (spots.every(t => Math.hypot(t.u - tu, t.v - tv) > 7.4)) {
              spots.push({u: tu, v: tv, r: rand(), s: sc});
            }
          }
        }
      }
      for (const s of [-1, 1]) spot(6.2, s * 10, 0.85);
      // No tree of the district stands on its landmark, Windmill, scattered cottages, or in front of the letters on its hill.
      const marked = (slot.landmarks || []).flatMap(m => landmarkClearings(m).map(([x, z, r]) => [...frame.toLocal(x, z), r + (m.kind === 'hill-sign' ? 6 : 2)]));
      if (slot.landscape === 'grassland') marked.push([...road.map(depth - 9, 20), 9.5]);
      if (isSunwindCountry) for (const l of lots) marked.push([l.u, l.v, 8.6]);
      const planted = spots.filter(t => marked.every(([u, v, r]) => Math.hypot(t.u - u, t.v - v) > r));
      plantTrees(group, land.tree, land.canopy, planted);
      const treeClear = (s, o, r) => {
        const [u, v] = road.map(s, o);
        return planted.every(t => Math.hypot(t.u - u, t.v - v) >= r + t.s * PALM_RADIUS);
      };

      DRESS[slot.landscape]?.({
        box(material, w, h, d, s, y, o) { if (footprint(s, o, Math.hypot(w, d) / 2)) b.box(material, w, h, d, s, y, o); },
        disc(material, r, s, y, o, n) { if (footprint(s, o, r)) b.disc(material, r, s, y, o, n); },
        solid(material, geometry, s, y, o) {
          geometry.computeBoundingBox();
          const {min, max} = geometry.boundingBox;
          const r = Math.hypot(Math.max(Math.abs(min.x), Math.abs(max.x)), Math.max(Math.abs(min.z), Math.abs(max.z)));
          if (footprint(s, o, r)) b.solid(material, geometry, s, y, o); else geometry.dispose();
        },
        strip(material, from, to, o, width, y, h) {
          let start = from;
          for (let s = from; s < to; s++) if (!footprint(s, o, width / 2 + 0.5)) {
            b.strip(material, start, s, o, width, y, h);
            start = s + 1;
          }
          b.strip(material, start, to, o, width, y, h);
        }
      }, {rand, depth, roadEnd, accent, clear: footprint, treeClear, map: road.map, toWorld: frame.toWorld, group, gy: (u, v) => ground(...frame.toWorld(u, v)) - frame.y});

      flatB.build(group, {shadow: false});
      b.build(group);
      if (street !== b) {
        prepareStreetGround();
        street.build(group, {smoothMaterial: slot.landscape === 'snow-mountain' ? walk : undefined});
      }
      if (lampHeads.length) {
        const heads = new T.InstancedMesh(LAMP_HEAD, M.lampHead, lampHeads.length), m = new T.Matrix4();
        lampHeads.forEach(([u, v, turn], i) => heads.setMatrixAt(i, m.makeRotationY(turn).setPosition(u, 4.26+frame.localHeight(u,v), v)));
        heads.name = 'district-lamp-heads';
        group.add(heads);
      }
      if (park?.lamps.length) {
        const heads = new T.InstancedMesh(LAMP_HEAD, M.lampHead, park.lamps.length), m = new T.Matrix4();
        park.lamps.forEach(([u, y, v], i) => heads.setMatrixAt(i, m.makeTranslation(u, y, v)));
        heads.name = 'district-lamp-heads';
        group.add(heads);
      }
      // The district's landmarks stand in the world, on the ground as it is, beside the level land of the district.
      built.marks = landmarks.build(slot, client, land, accent);
      group.userData.districtInfo = {slotId: slot.id, clientId: client?.id || null, open};
    });
    return built;
  }

  /** A slot nobody holds yet: softly rounded organic boundary, terrain-hugging hover highlight and clickable New Client board. */
  function buildReserve(slot) {
    const frame = slotFrame(slot, tpl), group = new T.Group(), b = batch();
    group.name = slot.id;
    group.position.set(slot.gateXZ[0], frame.y, slot.gateXZ[1]);
    group.rotation.y = frame.rotY;
    const hasEndCulDeSac = (plan.accessRoads || []).some(r => {
      const e = r.points[r.points.length - 1];
      return e[0] === slot.gateXZ[0] && e[1] === slot.gateXZ[1];
    });
    const {depth, half} = frame, peg = mat(0xf28c28);
    const insetU0 = hasEndCulDeSac ? 8.2 : 4, insetU1 = depth - 4, halfW = half - 2.5, rCorner = 12;
    const cu = (insetU0 + insetU1) / 2;
    const seed = [...slot.id].reduce((acc, ch) => acc * 31 + ch.charCodeAt(0), 7);
    const loopPts = organicParcelShape(insetU0, -halfW, insetU1, halfW, seed, 0, false, 64).getSpacedPoints(60);
    const pegGeo = new T.CylinderGeometry(0.14, 0.18, 0.92, 8);
    for (let i = 0; i < loopPts.length - 1; i++) {
      const p0 = loopPts[i], p1 = loopPts[i + 1];
      if (i % 3 === 0) {
        const py = frame.localHeight(p0.x, p0.y);
        b.solid(peg, pegGeo.clone(), p0.x, py + 0.44, p0.y, 0);
      }
      if (i % 2 === 0) {
        const mx = (p0.x + p1.x) / 2, mz = (p0.y + p1.y) / 2;
        const segLen = Math.hypot(p1.x - p0.x, p1.y - p0.y) * 0.72;
        const ang = Math.atan2(-(p1.y - p0.y), p1.x - p0.x);
        const my = frame.localHeight(mx, mz);
        b.box(M.line, segLen, 0.025, 0.24, mx, my + 0.09, mz, ang);
      }
    }
    pegGeo.dispose();
    b.build(group);

    // Rustic 3-plank wooden signboard (#0621 kenney_platformer-kit/sign.glb) placed right at the center of the organic reserve land
    const y0 = frame.localHeight(cu, 0);
    const signGroup = new T.Group();
    signGroup.name = 'reserve-signpost:' + slot.id;
    signGroup.position.set(cu, y0, 0);
    // Cancel slot rotation so every reserve signboard (E2, S1, S2, S3) faces directly toward the default campus camera (SSE, ~+0.62 rad).
    signGroup.rotation.y = -frame.rotY + 0.62;
    group.add(signGroup);

    // Shared high-res carved rustic cedar wood PBR texture + bump map for reserve signposts (replaces flat Kenney solid brown!)
    if (!buildReserveSignWoodMat._cache) {
      buildReserveSignWoodMat._cache = buildReserveSignWoodMat();
    }
    const { woodMat: reserveWoodMat, stoneMat: reserveBaseMat } = buildReserveSignWoodMat._cache;

    getStudioModelById('#0621').then(model => {
      if (!model) return;
      model.updateMatrixWorld(true);
      const rawBox = new T.Box3().setFromObject(model);
      const rawSize = rawBox.getSize(new T.Vector3());
      const targetH = 4.6;
      const scale = targetH / Math.max(0.2, rawSize.y);
      model.scale.multiplyScalar(scale);
      model.updateMatrixWorld(true);
      const box = new T.Box3().setFromObject(model);
      const size = box.getSize(new T.Vector3());

      // Project crisp real-scale box UVs & apply rich carved cedar wood + weathered stone footing (eliminates flat plastic look!)
      const baseCutY = box.min.y + size.y * 0.21;
      const vTmpUv = new T.Vector3();
      const nTmpUv = new T.Vector3();
      model.traverse(o => {
        if (!o.isMesh || !o.geometry?.attributes?.position) return;
        const g = o.geometry.clone();
        if (!g.attributes.normal) g.computeVertexNormals();
        const pos = g.attributes.position;
        const nor = g.attributes.normal;
        const uvArr = new Float32Array(pos.count * 2);
        const colArr = new Float32Array(pos.count * 3);
        let avgY = 0;
        for (let i = 0; i < pos.count; i++) {
          vTmpUv.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
          nTmpUv.fromBufferAttribute(nor, i).transformDirection(o.matrixWorld);
          avgY += vTmpUv.y;
          const ax = Math.abs(nTmpUv.x), ay = Math.abs(nTmpUv.y), az = Math.abs(nTmpUv.z);
          if (ay >= ax && ay >= az) {
            uvArr[i * 2] = vTmpUv.x * 0.55;
            uvArr[i * 2 + 1] = vTmpUv.z * 0.55;
          } else if (ax >= az) {
            uvArr[i * 2] = vTmpUv.z * 0.55;
            uvArr[i * 2 + 1] = vTmpUv.y * 0.55;
          } else {
            uvArr[i * 2] = vTmpUv.x * 0.55;
            uvArr[i * 2 + 1] = vTmpUv.y * 0.55;
          }
          // Subtle natural plank darkening at base & slight warm sunlit crown highlight
          const hT = T.MathUtils.clamp((vTmpUv.y - box.min.y) / Math.max(0.1, size.y), 0, 1);
          const isFoot = vTmpUv.y < baseCutY;
          if (isFoot) {
            colArr[i * 3] = 0.72; colArr[i * 3 + 1] = 0.68; colArr[i * 3 + 2] = 0.64;
          } else {
            const k = 0.88 + 0.16 * hT;
            colArr[i * 3] = k; colArr[i * 3 + 1] = k * 0.96; colArr[i * 3 + 2] = k * 0.90;
          }
        }
        g.setAttribute('uv', new T.BufferAttribute(uvArr, 2));
        g.setAttribute('color', new T.BufferAttribute(colArr, 3));
        o.geometry = g;
        avgY /= Math.max(1, pos.count);
        o.material = avgY < baseCutY ? reserveBaseMat : reserveWoodMat;
        o.castShadow = true;
        o.receiveShadow = true;
      });
      signGroup.add(model);

      // Measure the exact 3-plank board bounds (middle-upper 36%..90% of model height) so text decals sit 100% flush on both faces.
      const yMinCut = box.min.y + size.y * 0.36, yMaxCut = box.max.y - size.y * 0.08;
      const pBox = new T.Box3();
      const vTmp = new T.Vector3();
      model.traverse(o => {
        if (!o.isMesh || !o.geometry?.attributes?.position) return;
        const posAttr = o.geometry.attributes.position;
        for (let vi = 0; vi < posAttr.count; vi++) {
          vTmp.fromBufferAttribute(posAttr, vi).applyMatrix4(o.matrixWorld);
          if (vTmp.y >= yMinCut && vTmp.y <= yMaxCut) pBox.expandByPoint(vTmp);
        }
      });
      const pSize = pBox.isEmpty() ? new T.Vector3(size.x, size.y * 0.52, 0.28) : pBox.getSize(new T.Vector3());
      const pCenter = pBox.isEmpty() ? new T.Vector3(0, box.min.y + size.y * 0.62, 0) : pBox.getCenter(new T.Vector3());
      const plankWideX = pSize.x >= pSize.z;
      const plankW = (plankWideX ? pSize.x : pSize.z) * 0.86;
      const plankH = Math.max(0.9, pSize.y * 0.94);
      const plankHalfThick = (plankWideX ? pSize.z : pSize.x) * 0.5;
      for (const s of [-1, 1]) {
        const labelMesh = board('reserve-wood:' + slot.label, plankW, plankH, 128, (ctx, w, h) => {
          ctx.clearRect(0, 0, w, h);
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';

          // Bảng 1 (trên): Số lô đất — căn chính giữa bảng trên
          ctx.save();
          ctx.translate(w * 0.5, h * 0.175);
          ctx.rotate(s * 0.035);
          ctx.fillStyle = '#fef3c7';
          ctx.font = '800 ' + Math.round(h * 0.175) + 'px "Be Vietnam Pro", Arial, sans-serif';
          ctx.fillText('LÔ ' + slot.label, 0, 0, w * 0.86);
          ctx.restore();

          // Bảng 2 (giữa): NEW CLIENT — căn chính giữa bảng giữa
          ctx.save();
          ctx.translate(w * 0.5, h * 0.505);
          ctx.fillStyle = '#ffffff';
          ctx.font = '900 ' + Math.round(h * 0.205) + 'px "Be Vietnam Pro", Arial, sans-serif';
          ctx.fillText('NEW CLIENT', 0, 0, w * 0.88);
          ctx.restore();

          // Bảng 3 (dưới): chữ thường nghiêng — căn chính giữa bảng dưới
          ctx.save();
          ctx.translate(w * 0.5, h * 0.835);
          ctx.rotate(s * -0.025);
          ctx.fillStyle = '#fef3c7';
          ctx.font = 'italic 500 ' + Math.round(h * 0.145) + 'px "Be Vietnam Pro", Arial, sans-serif';
          ctx.fillText('bấm để mở quận mới', 0, 0, w * 0.86);
          ctx.restore();
        });
        labelMesh.material.transparent = true;
        labelMesh.material.alphaTest = 0.05;
        labelMesh.material.polygonOffset = true;
        labelMesh.material.polygonOffsetFactor = -2;
        if (plankWideX) {
          labelMesh.position.set(pCenter.x, pCenter.y, pCenter.z + s * (plankHalfThick + 0.03));
          labelMesh.rotation.y = s > 0 ? 0 : Math.PI;
        } else {
          labelMesh.position.set(pCenter.x + s * (plankHalfThick + 0.03), pCenter.y, pCenter.z);
          labelMesh.rotation.y = s * Math.PI / 2;
        }
        signGroup.userData.frontYawOffset = plankWideX ? 0 : -Math.PI / 2;
        signGroup.userData.parentRotY = frame.rotY || 0;
        signGroup.add(labelMesh);
        _lastSignCamX = 1e9;
      }
    }).catch(err => console.warn('[ReserveSignpost] Failed loading #0621:', err));

    // Terrain-hugging organic 3D hover highlight & clickable hit volume for New Client reserve
    const plotId = 'newclient:' + slot.id;
    const relU0 = insetU0 - cu, relU1 = insetU1 - cu;
    const hlEntry = createPlotHighlight(group, {
      id: plotId,
      x0: insetU0, z0: -halfW,
      x1: insetU1, z1: halfW,
      radius: rCorner,
      ringWidth: 1.05,
      fillHex: 0x2dd4bf,
      borderHex: 0x5eead4,
      yAt: (u, v) => frame.localHeight(u, v),
      rotY: 0,
      center: [cu, 0],
      signGroup,
      customShapes: {
        fill: organicParcelShape(relU0, -halfW, relU1, halfW, seed, 0, true, 64),
        ringOuter: organicParcelShape(relU0, -halfW, relU1, halfW, seed, 0.45, true, 64),
        ringInner: organicParcelShape(relU0, -halfW, relU1, halfW, seed, -0.65, true, 64)
      }
    });

    // Translucent blueprint preview of planned road & buildings shown on hover
    const previewGroup = new T.Group();
    previewGroup.name = 'reserve-blueprint:' + slot.id;
    previewGroup.visible = false;
    const roadGhostMat = new T.MeshBasicMaterial({color: 0x5eead4, transparent: true, opacity: 0, depthWrite: false, side: T.DoubleSide, forceSinglePass: true, polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -5});
    const lineGhostMat = new T.MeshBasicMaterial({color: 0xe0fdfa, transparent: true, opacity: 0, depthWrite: false, side: T.DoubleSide, forceSinglePass: true, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6});
    const bldGhostMat = new T.MeshBasicMaterial({color: 0x2dd4bf, transparent: true, opacity: 0, depthWrite: false, side: T.DoubleSide, forceSinglePass: true});
    const edgeGhostMat = new T.LineBasicMaterial({color: 0x99f6e4, transparent: true, opacity: 0, depthWrite: false});

    const roadEndS = spineEnd(slot, tpl, slot.lots || 8);
    const stepS = 2.5, nSeg = Math.max(4, Math.ceil(roadEndS / stepS));
    const rwHalf = tpl.roadWidth / 2;
    const roadPos = [], roadIdx = [];
    for (let i = 0; i <= nSeg; i++) {
      const s = Math.min(roadEndS, i * (roadEndS / nSeg));
      const [ru, rv] = frame.road.map(s, 0);
      const hdg = frame.road.heading(s);
      const nx = -Math.sin(hdg) * rwHalf, nz = Math.cos(hdg) * rwHalf;
      const yL = frame.localHeight(ru + nx, rv + nz) + 0.24;
      const yR = frame.localHeight(ru - nx, rv - nz) + 0.24;
      roadPos.push(ru + nx, yL, rv + nz, ru - nx, yR, rv - nz);
      if (i > 0) {
        const b0 = (i - 1) * 2;
        roadIdx.push(b0, b0 + 1, b0 + 2, b0 + 1, b0 + 3, b0 + 2);
      }
      if (i % 2 === 1 && i < nSeg) {
        const dash = new T.Mesh(new T.BoxGeometry(1.5, 0.04, 0.28), lineGhostMat);
        dash.position.set(ru, frame.localHeight(ru, rv) + 0.28, rv);
        dash.rotation.y = hdg;
        dash.raycast = () => {};
        previewGroup.add(dash);
      }
    }
    const roadGeo = new T.BufferGeometry();
    roadGeo.setAttribute('position', new T.Float32BufferAttribute(roadPos, 3));
    roadGeo.setIndex(roadIdx);
    const roadMesh = new T.Mesh(roadGeo, roadGhostMat);
    roadMesh.raycast = () => {};
    roadMesh.renderOrder = 16;
    previewGroup.add(roadMesh);

    // Translucent building massing silhouettes on planned lots
    const lots = slotLots(slot, tpl);
    const [lotW, lotD] = tpl.lotSize;
    for (let i = 0; i < lots.length; i++) {
      const lot = lots[i];
      const turn = Math.atan2(-lot.tv, lot.tu);
      const ly = frame.localHeight(lot.u, lot.v) + 0.22;
      const bw = lotW * 0.72, bd = lotD * 0.64, bh = 2.6 + (i % 3) * 1.15;
      const bGeo = new T.BoxGeometry(bw, bh, bd);
      const bMesh = new T.Mesh(bGeo, bldGhostMat);
      bMesh.position.set(lot.u, ly + bh / 2, lot.v);
      bMesh.rotation.y = turn;
      bMesh.raycast = () => {};
      bMesh.renderOrder = 17;
      const edges = new T.LineSegments(new T.EdgesGeometry(bGeo), edgeGhostMat);
      edges.position.copy(bMesh.position);
      edges.rotation.copy(bMesh.rotation);
      edges.raycast = () => {};
      edges.renderOrder = 18;
      previewGroup.add(bMesh, edges);
    }
    group.add(previewGroup);

    // Unclaimed reserve parcels inherit the continuous world forest seamlessly (clearLand() keeps a 7.5m clearing around the NEW CLIENT sign, and reservePlanTrees hides overlapping trees on hover).
    hlEntry.previewGroup = previewGroup;
    hlEntry.ghostMats = [
      {mat: roadGhostMat, max: 0.44},
      {mat: lineGhostMat, max: 0.72},
      {mat: bldGhostMat, max: 0.26},
      {mat: edgeGhostMat, max: 0.78}
    ];

    // Register spatial rule so trees overlapping planned road or lots hide while hovering this reserve
    const roadPtsLocal = [];
    for (let s = 0; s <= roadEndS + 2; s += 3) roadPtsLocal.push(frame.road.map(Math.min(roadEndS, s), 0));
    const roadHitR = tpl.roadWidth / 2 + tpl.sidewalkWidth + 1.6;
    const lotHitHW = lotW / 2 + 1.8, lotHitHD = lotD / 2 + 1.8;
    reservePlanRules.set(plotId, (wx, wz) => {
      if (frame.gap(wx, wz) > 6) return false;
      const [u, v] = frame.toLocal(wx, wz);
      for (let i = 0; i < roadPtsLocal.length; i++) {
        if (Math.hypot(u - roadPtsLocal[i][0], v - roadPtsLocal[i][1]) <= roadHitR) return true;
      }
      for (let i = 0; i < lots.length; i++) {
        const lot = lots[i];
        const du = u - lot.u, dv = v - lot.v;
        const along = Math.abs(du * lot.tu + dv * lot.tv);
        const across = Math.abs(-du * lot.tv + dv * lot.tu);
        if (along <= lotHitHW && across <= lotHitHD) return true;
      }
      return false;
    });
    const [wx, wz] = frame.toWorld(cu, 0);
    const wy = frame.y + frame.localHeight(cu, 0);
    const hit = new T.Mesh(new T.BoxGeometry(insetU1 - insetU0, 5.0, halfW * 2), new T.MeshBasicMaterial({visible: false}));
    hit.position.set(cu, frame.localHeight(cu, 0) + 2.5, 0);
    hit.name = 'new-client-hit:' + slot.id;
    hit.userData.newClientSlot = {
      id: plotId,
      kind: 'new-client',
      slotId: slot.id,
      slotLabel: slot.label,
      worldPos: [wx, wy + 5.5, wz]
    };
    group.add(hit);
    clickable?.push(hit);
    return {group, open: 0, roadEnd: 0, newPlotHits: [hit]};
  }

  // ---- project buildings ----
  function buildProjectBuilding(project, land, seed, { sunwindGhibli = false } = {}) {
    if (sunwindGhibli) {
      // Authentic Sunwind / Studio Ghibli Countryside Cottages & Weathered Cedar Barns for 9KOLOR & VistaX!
      const g = new T.Group(), rand = seeded(seed);
      const bLower = batch(), bUpper = batch(), bRoof = batch();
      const cm = getGhibliCottageMaterials();
      const variant = Math.floor(rand() * 3); // 0: Cream Stone Cottage, 1: Cedar Timber Barn, 2: 2-Story Half-Timber Villa
      const w = variant === 2 ? 6.6 : (variant === 1 ? 6.4 : 6.2);
      const d = variant === 2 ? 5.8 : 5.4;
      const wallH = variant === 2 ? 4.3 : (variant === 1 ? 3.2 : 3.0);
      const roofH = variant === 2 ? 2.4 : 2.2;
      const cz = -0.6;
      g.userData.storeyBlocks = [{ x: 0, z: cz, w, d, y: 0, count: variant === 2 ? 2 : 1, height: wallH / (variant === 2 ? 2 : 1) }];

      // Helper: extruded pitched gable roof (2 sloping terracotta clay-tile planes + ridge cap + triangular gable walls!)
      const addPitchedGableRoof = (rw, rd, rx, ry, rz, rh, gableMat) => {
        const halfD = rd * 0.5 + 0.55;
        const slopeLen = Math.hypot(halfD, rh);
        const pitch = Math.atan2(rh, halfD);
        const roofW = rw + 0.85;
        for (const side of [-1, 1]) {
          const planeG = new T.BoxGeometry(roofW, 0.16, slopeLen);
          planeG.rotateX(side * pitch);
          bRoof.solid(cm.terracottaRoof, planeG, rx, ry + rh * 0.5 + 0.04, rz + side * halfD * 0.5);
        }
        // Terracotta ridge cap along roof peak
        bRoof.box(cm.terracottaTrim, roofW + 0.08, 0.22, 0.28, rx, ry + rh - 0.02, rz);
        // Triangular gable end walls (left & right +-X ends)
        const tri = new T.Shape();
        tri.moveTo(-rd * 0.5, 0);
        tri.lineTo(rd * 0.5, 0);
        tri.lineTo(0, rh);
        tri.closePath();
        const gableGeo = new T.ExtrudeGeometry(tri, { depth: 0.24, bevelEnabled: false });
        gableGeo.rotateY(Math.PI / 2);
        bRoof.solid(gableMat, gableGeo.clone(), rx - rw * 0.5, ry, rz);
        bRoof.solid(gableMat, gableGeo, rx + rw * 0.5 - 0.24, ry, rz);
        // Round attic louver vent on both gable ends (signature Sunwind/Ghibli cottage detail!)
        const ventRing = new T.CylinderGeometry(0.46, 0.46, 0.14, 16).rotateZ(Math.PI / 2);
        const ventInner = new T.CylinderGeometry(0.34, 0.34, 0.18, 16).rotateZ(Math.PI / 2);
        for (const sx of [-1, 1]) {
          bRoof.solid(cm.terracottaTrim, ventRing.clone(), rx + sx * (rw * 0.5 + 0.02), ry + rh * 0.48, rz);
          bRoof.solid(cm.cedarBeam, ventInner.clone(), rx + sx * (rw * 0.5 + 0.03), ry + rh * 0.48, rz);
        }
      };

      // Helper: Ghibli cottage window with white cross-muntins & deep teal-slate wooden shutters!
      const addShutteredWindow = (target, wx, wy, wz, rotY = 0) => {
        const frameW = 1.05, frameH = 1.15;
        const cos = Math.cos(rotY), sin = Math.sin(rotY);
        const put = (matUse, bw, bh, bd, lx, ly, lz) => {
          const bx = wx + lx * cos + lz * sin;
          const bz = wz - lx * sin + lz * cos;
          target.box(matUse, rotY ? bd : bw, bh, rotY ? bw : bd, bx, wy + ly, bz);
        };
        put(cm.windowTrim, frameW, frameH, 0.10, 0, 0, 0);
        put(cm.warmGlass, frameW - 0.16, frameH - 0.16, 0.12, 0, 0.08, 0);
        put(cm.windowTrim, 0.07, frameH - 0.12, 0.14, 0, 0.06, 0);
        put(cm.windowTrim, frameW - 0.12, 0.07, 0.14, 0, frameH * 0.48, 0);
        // Twin deep teal-slate wooden shutters flanking the window
        for (const s of [-1, 1]) {
          put(cm.tealShutter, 0.38, frameH, 0.08, s * (frameW * 0.5 + 0.21), 0, 0.03);
        }
        // Stone windowsill
        put(cm.stoneQuoin, frameW + 0.24, 0.12, 0.22, 0, -0.06, 0.04);
      };

      // Stone foundation plinth for all 3 Ghibli cottage variants
      bLower.box(cm.stoneQuoin, w + 0.24, 0.48, d + 0.24, 0, 0, cz);

      if (variant === 1) {
        // Variant 1: Sunwind Weathered Cedar Timber Barn / Studio (matches Reference Photo 5!)
        bLower.box(cm.cedarPlanks, w, wallH, d, 0, 0.44, cz);
        // Exposed horizontal & corner cedar timber framing beams
        bUpper.box(cm.cedarBeam, w + 0.18, 0.22, d + 0.18, 0, wallH + 0.24, cz);
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
          bUpper.box(cm.cedarBeam, 0.24, wallH + 0.2, 0.24, sx * (w * 0.5 - 0.04), 0.44, cz + sz * (d * 0.5 - 0.04));
        }
        // Woven terracotta lattice shutters on the front facade + leaning wooden ladder!
        for (const sx of [-1.75, 1.75]) {
          bUpper.box(cm.terracottaTrim, 1.65, 1.55, 0.12, sx, 1.15, cz + d * 0.5 + 0.04);
          bUpper.box(cm.cedarBeam, 1.82, 0.14, 0.18, sx, 2.72, cz + d * 0.5 + 0.06);
          bUpper.box(cm.cedarBeam, 1.82, 0.14, 0.18, sx, 1.06, cz + d * 0.5 + 0.06);
        }
        // Cozy leaning wooden ladder between the two barn windows
        for (const lx of [-0.30, 0.30]) {
          const rail = new T.BoxGeometry(0.08, 2.95, 0.08).rotateX(-0.16);
          bUpper.solid(cm.cedarBeam, rail, lx, 1.55, cz + d * 0.5 + 0.28);
        }
        for (let r = 0; r < 7; r++) {
          bUpper.box(cm.cedarBeam, 0.66, 0.06, 0.07, 0, 0.45 + r * 0.38, cz + d * 0.5 + 0.44 - r * 0.055);
        }
        // Climbing green ivy on right corner wall
        bUpper.box(cm.ivyGreen, 0.16, 2.5, 0.85, w * 0.5 + 0.06, 0.45, cz + 0.9);
        addPitchedGableRoof(w, d, 0, wallH + 0.42, cz, roofH, cm.cedarPlanks);
      } else {
        // Variant 0 (1-Story Cream-Stone Cottage) & Variant 2 (2-Story Ghibli Half-Timbered Villa)
        const wallMat = variant === 0 ? cm.warmPlaster : cm.creamPlaster;
        bLower.box(wallMat, w, wallH, d, 0, 0.44, cz);
        // Rustic stone corner quoins alternating up all 4 corners (exact detail from Reference Photo 4!)
        const qCount = Math.floor(wallH / 0.44);
        for (let q = 0; q < qCount; q++) {
          const qy = 0.50 + q * 0.44;
          const wideX = q % 2 === 0;
          for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
            bUpper.box(cm.stoneQuoin, wideX ? 0.46 : 0.28, 0.36, wideX ? 0.28 : 0.46,
              sx * (w * 0.5 - (wideX ? 0.14 : 0.05)), qy, cz + sz * (d * 0.5 - (wideX ? 0.05 : 0.14)));
          }
        }
        if (variant === 2) {
          // Half-timber mid-floor cedar belt + vertical timber posts on upper story
          bUpper.box(cm.cedarBeam, w + 0.16, 0.20, d + 0.16, 0, 2.45, cz);
          for (const sx of [-2.2, 0, 2.2]) {
            bUpper.box(cm.cedarBeam, 0.16, 2.1, 0.14, sx, 2.60, cz + d * 0.5 + 0.03);
            bUpper.box(cm.cedarBeam, 0.16, 2.1, 0.14, sx, 2.60, cz - d * 0.5 - 0.03);
          }
          addShutteredWindow(bUpper, -1.65, 2.95, cz + d * 0.5 + 0.04, 0);
          addShutteredWindow(bUpper,  1.65, 2.95, cz + d * 0.5 + 0.04, 0);
        }
        // Ground-floor shuttered cottage windows (front & sides)
        addShutteredWindow(bUpper, -1.75, 1.15, cz + d * 0.5 + 0.04, 0);
        addShutteredWindow(bUpper,  1.75, 1.15, cz + d * 0.5 + 0.04, 0);
        addShutteredWindow(bUpper, w * 0.5 + 0.04, 1.15, cz, Math.PI / 2);
        addShutteredWindow(bUpper, -w * 0.5 - 0.04, 1.15, cz, Math.PI / 2);
        // Cozy wooden cottage front door + rustic timber porch awning
        bUpper.box(cm.cedarBeam, 1.18, 2.05, 0.14, 0, 0.46, cz + d * 0.5 + 0.04);
        const awning = new T.BoxGeometry(2.15, 0.14, 1.25).rotateX(0.28);
        bUpper.solid(cm.terracottaRoof, awning, 0, 2.70, cz + d * 0.5 + 0.55);
        for (const px of [-0.92, 0.92]) {
          bUpper.box(cm.cedarBeam, 0.12, 2.25, 0.12, px, 0.44, cz + d * 0.5 + 1.02);
        }
        // Cozy brick/stone chimney rising through the terracotta roof + climbing ivy!
        bRoof.box(cm.stoneQuoin, 0.72, roofH + 1.15, 0.72, w * 0.28, wallH + 0.2, cz - d * 0.22);
        bRoof.box(cm.terracottaTrim, 0.86, 0.18, 0.86, w * 0.28, wallH + roofH + 1.32, cz - d * 0.22);
        bUpper.box(cm.ivyGreen, 0.75, 2.35, 0.16, -w * 0.38, 0.46, cz + d * 0.5 + 0.06);
        addPitchedGableRoof(w, d, 0, wallH + 0.42, cz, roofH, wallMat);
      }

      const lowerGrp = new T.Group(); lowerGrp.name = 'stage:lower';
      const upperGrp = new T.Group(); upperGrp.name = 'stage:upper'; upperGrp.userData.stageBaseY = 0;
      const roofGrp = new T.Group(); roofGrp.name = 'stage:roof';
      bLower.build(lowerGrp);
      bUpper.build(upperGrp);
      bRoof.build(roofGrp);
      g.add(lowerGrp, upperGrp, roofGrp);
      return g;
    }

    const g = new T.Group(), rand = seeded(seed);
    const bLower = batch(), bUpper = batch(), bRoof = batch();
    g.userData.storeyBlocks = [];
    const floors = T.MathUtils.clamp(Math.round((Number(project.budget) || 0) / 35e6), 2, 6), fh = 1.45;
    const wall = applyArchSurface(mat(land.walls[Math.floor(rand() * land.walls.length)]), 'plaster');
    const accent = applyArchSurface(mat(land.accent), 'terracotta');
    const style = Math.floor(rand() * 4);
    const bands = (targetBatch, w, d, x, y0, z, n) => {
      for (let i = 0; i < n; i++) {
        const y = y0 + i * fh + 0.5;
        targetBatch.box(M.glass, w * 0.84, 0.72, 0.08, x, y, z + d / 2);
        targetBatch.box(M.glass, w * 0.84, 0.72, 0.08, x, y, z - d / 2);
        targetBatch.box(M.glass, 0.08, 0.72, d * 0.78, x + w / 2, y, z);
        targetBatch.box(M.glass, 0.08, 0.72, d * 0.78, x - w / 2, y, z);
      }
    };
    let upperBaseY = 0;
    const block = (w, d, x, y0, z, n, {terrace = false, onTerrace = false} = {}) => {
      const roofBase = y0 + n * fh, roofInset = 0.01;
      const baseOverlap = onTerrace ? 2 * roofInset : 0;
      g.userData.storeyBlocks.push({x, z, w, d, y: y0, count: n, height: fh});
      const wallBatch = onTerrace ? bUpper : bLower;
      if (onTerrace && upperBaseY === 0) upperBaseY = y0;
      wallBatch.box(wall, w, n * fh + roofInset + baseOverlap, d, x, y0 - baseOverlap, z);
      bands(bUpper, w, d, x, y0, z, n);
      bRoof.box(terrace ? M.terraceRoof : M.roof, w + 0.3, terrace ? 0.22 : 0.22 + roofInset, d + 0.3, x, roofBase - roofInset, z);
      return roofBase + 0.22;
    };
    let top, entranceX = 0, doorZ = 2.24, canopyZ = 2.7;
    if (style === 0) {
      top = block(6.4, 6.0, 0, 0, -0.8, floors);
      bRoof.box(accent, 1.8, 0.9, 1.4, 1.4, top, -1.4);
    } else if (style === 1) {
      top = block(6.8, 6.2, 0, 0, -0.8, 2, {terrace: true});
      top = block(4.4, 4.2, -0.9, top, -1.4, Math.max(1, floors - 2), {onTerrace: true});
      bRoof.box(accent, 4.7, 0.3, 4.5, -0.9, top, -1.4);
    } else if (style === 2) {
      top = block(3.6, 6.0, -1.5, 0, -0.8, floors);
      block(3.0, 5.0, 1.8, 0, -0.9, Math.max(1, floors - 1));
      bUpper.box(accent, 0.5, floors * fh + 0.6, 0.5, -3.3, 0, 2.2);
    } else {
      top = block(6.6, 5.6, 0, 0, -1.0, Math.min(2, floors));
      const roofG = new T.CylinderGeometry(2.8, 2.8, 6.6, 14, 1, false, 0, Math.PI).rotateZ(Math.PI / 2).rotateX(-Math.PI / 2).scale(1, 0.55, 1);
      bRoof.solid(accent, roofG, 0, top - 0.05, -1.0);
      if (floors > 2) block(2.6, 2.6, 2.0, 0, 2.3, floors - 2);
      const [hall, wing] = g.userData.storeyBlocks;
      const front = hall.z + hall.d / 2;
      if (wing) entranceX = (hall.x - hall.w / 2 + wing.x - wing.w / 2) / 2;
      doorZ = front - 0.02;
      canopyZ = front + 0.45;
    }
    bUpper.box(accent, 1.5, 2.0, 0.14, entranceX, 0, doorZ);
    bUpper.box(M.roof, 2.3, 0.14, 1.1, entranceX, 2.1, canopyZ);

    const lowerGrp = new T.Group(); lowerGrp.name = 'stage:lower';
    const upperGrp = new T.Group(); upperGrp.name = 'stage:upper'; upperGrp.userData.stageBaseY = upperBaseY;
    const roofGrp = new T.Group(); roofGrp.name = 'stage:roof';
    bLower.build(lowerGrp);
    bUpper.build(upperGrp);
    bRoof.build(roofGrp);
    g.add(lowerGrp, upperGrp, roofGrp);
    return g;
  }

  const byProject = new Map();   // project number -> {group, binding, lot, slotId}
  const districts = new Map();   // slot id -> {slot, client, group, open, key}
  let walkableStreets = [];
  const footRay = new T.Raycaster(new T.Vector3(), new T.Vector3(0, -1, 0));
  const _footBox = new T.Box3();
  api.streetSurfaceHeight = (x, z) => {
    if (!root.parent || !walkableStreets.length) return undefined;
    let bestY;
    for (let i = 0; i < walkableStreets.length; i++) {
      const mesh = walkableStreets[i];
      if (!mesh.visible || !mesh.parent?.visible) continue;
      let wb = mesh.userData._streetWorldXZ;
      if (!wb) {
        if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
        mesh.updateWorldMatrix(true, false);
        _footBox.copy(mesh.geometry.boundingBox).applyMatrix4(mesh.matrixWorld);
        wb = mesh.userData._streetWorldXZ = {
          minX: _footBox.min.x - 1, maxX: _footBox.max.x + 1,
          minZ: _footBox.min.z - 1, maxZ: _footBox.max.z + 1
        };
      }
      if (x < wb.minX || x > wb.maxX || z < wb.minZ || z > wb.maxZ) continue;
      footRay.ray.origin.set(x, 1000, z);
      const hits = footRay.intersectObject(mesh, false);
      const hit = hits.find(({face}) => mesh.geometry.getAttribute('walkableStreet').getX(face.a) === 1);
      if (hit && (bestY == null || hit.point.y > bestY)) bestY = hit.point.y;
    }
    return bestY;
  };
  const signs = new T.Group();
  signs.name = 'client-district-signs';
  root.add(signs);

  const claimed = new Map();     // slot id -> client id, for clients that took a free slot
  // A free slot can be given out once a road reaches its gate: from the ring, a passing boulevard, or a branch road.
  const served = slot => !!slot.ringXZ || !!slot.roadJoinXZ || (plan.accessRoads || []).some(r => {
    const end = r.points[r.points.length - 1];
    return end[0] === slot.gateXZ[0] && end[1] === slot.gateXZ[1];
  });

  function assignSlots(clients) {
    const held = new Map();
    for (const slot of plan.slots) {
      const c = slot.clientId && clients.find(x => x.id === slot.clientId);
      if (c) held.set(slot.id, c);
    }
    // A client keeps the free slot it took for as long as it is in the data.
    for (const [slotId, clientId] of claimed) {
      const c = clients.find(x => x.id === clientId);
      if (c) held.set(slotId, c);
      else claimed.delete(slotId);
    }
    for (const c of clients) {
      if (c.kind !== 'client' || [...held.values()].some(x => x.id === c.id)) continue;
      const requested = c.slotId && plan.slots.find(s => s.id === c.slotId && !s.clientId && !held.has(s.id));
      const slot = requested || plan.slots.find(s => !s.clientId && !held.has(s.id) && served(s));
      if (slot) {
        if (c.landscape && !slot.landscape) slot.landscape = c.landscape;
        held.set(slot.id, c);
        claimed.set(slot.id, c.id);
      } else console.warn('[client-districts] No free district slot with road access for client', c.name);
    }
    return held;
  }

  // Frees what a removed object owns. Cached materials, sign textures and tree geometry are shared and stay.
  function release(...objects) {
    for (const obj of objects) obj?.traverse(o => {
      if (o.isInstancedMesh) return o.dispose();
      o.geometry?.dispose?.();
      if (o.material && !Array.isArray(o.material) && o.material.map && typeof o.material.dispose === 'function') o.material.dispose();
    });
  }

  function dropBuilding(num) {
    const e = byProject.get(num);
    root.remove(e.group);
    if (e.sign) signs.remove(e.sign, e.post);
    release(e.group, e.sign, e.post);
    if (buildingObjects?.get(e.binding.id) === e.group) buildingObjects.delete(e.binding.id);
    for (const list of [clickable, api.buildings]) {
      const i = list ? list.indexOf(list === clickable ? e.group : e.binding) : -1;
      if (i >= 0) list.splice(i, 1);
    }
    byProject.delete(num);
  }

  function refresh() {
    const clients = dataConnector.getClients(), held = assignSlots(clients);
    const dressing = [], defer = fn => dressing.push(fn);
    const gateScope = 'district-gates';
    circulation.remove(gateScope);
    const gates = circulation.zone(gateScope);
    for (const slot of plan.slots) if ((slot.ringXZ || slot.roadJoinXZ) && held.has(slot.id)) {
      const f = slotFrame(slot, tpl);
      const curve = districtRoadCurve([slot.ringXZ || slot.roadJoinXZ, f.toWorld(tpl.gatePlaza[0], 0)]);
      gates.path(sampleCirculationCurve(curve), tpl.roadWidth + 2 * tpl.sidewalkWidth);
    }
    const fixed = new Set((L.buildings || []).filter(x => x.kind === 'project').map(x => projectNumber(x.projectId ?? x.id)));
    const wanted = new Map(), home = new Map();
    for (const slot of plan.slots) {
      const client = held.get(slot.id) || null;
      const projects = client ? dataConnector.getClientProjects(client.id).filter(p => !fixed.has(projectNumber(p.id))) : [];
      wanted.set(slot.id, projects);
      for (const p of projects) home.set(projectNumber(p.id), slot.id);
    }
    // A project that left the data, or now belongs to another client, gives its lot back.
    let changed = false;
    for (const [num, e] of [...byProject]) {
      if (home.get(num) === e.slotId) continue;
      dropBuilding(num);
      changed = true;
    }
    for (const slot of plan.slots) {
      const client = held.get(slot.id) || null, frame = slotFrame(slot, tpl), lots = slotLots(slot, tpl);
      const projects = wanted.get(slot.id);
      // Lots already given stay; a lot number sent with the project wins; the rest take the lowest free lot.
      const taken = new Map();
      for (const p of projects) {
        const had = byProject.get(projectNumber(p.id));
        if (had && had.slotId === slot.id) taken.set(had.lot, p);
      }
      for (const p of projects) {
        const n = Number(p.lot);
        if ([...taken.values()].includes(p) || !(n >= 1 && n <= slot.lots) || taken.has(n)) continue;
        taken.set(n, p);
      }
      for (const p of projects) {
        if ([...taken.values()].includes(p)) continue;
        const lot = lots.find(l => !taken.has(l.n));
        if (lot) taken.set(lot.n, p);
        else console.warn('[client-districts] District', slot.label, 'has no lot left for', p.name);
      }
      const used = Math.max(0, ...taken.keys());
      const occupiedLots = new Set(taken.keys());
      const occKey = '|' + [...occupiedLots].sort((a, b) => a - b).join(',');
      const key = (client?.id || '') + '|' + (client?.name || '') + '|' + openLotCount(slot, tpl, used) + occKey;
      let d = districts.get(slot.id);
      if (!d || d.key !== key) {
        circulation.remove(slot.id);
        circulation.removeBuildings?.(slot.id);
        circulation.releaseTrees?.('district:' + slot.id);
        if (d) {
          for (const hit of d.newPlotHits || []) {
            const idx = clickable ? clickable.indexOf(hit) : -1;
            if (idx >= 0) clickable.splice(idx, 1);
            const pid = hit.userData.newLotSlot?.id || hit.userData.newClientSlot?.id;
            if (pid) hoverOverlays.delete(pid);
          }
          root.remove(d.group);
          if (d.road) access.remove(d.road);
          if (d.marks) root.remove(d.marks);
          release(d.group, d.road, d.marks);
        }
        const built = client ? buildDistrict(slot, client, used, defer, occupiedLots) : buildReserve(slot);
        d = {slot, client, key, road: client ? gateRoad(slot) : null, ...built};
        districts.set(slot.id, d);
        changed = true;
        root.add(d.group);
        if (d.road) access.add(d.road);
        defer(() => {
            d.marks = built.marks;
            if (d.marks) root.add(d.marks);
        });
      }
      d.projects = projects.length;
      const land = LANDSCAPES[slot.landscape] || LANDSCAPES.meadow;
      for (const [n, p] of taken) {
        const num = projectNumber(p.id);
        if (byProject.has(num)) continue;
        const lot = lots.find(l => l.n === n);
        if (!lot) continue;
        const [x, z] = frame.toWorld(lot.u, lot.v);
        const isSunwindSlot = slot.clientId === '9kolor' || slot.clientId === 'vistax' || slot.landscape === 'flower-hills';
        const g = buildProjectBuilding(p, land, p.id, { sunwindGhibli: isSunwindSlot });
        const lotY = isSunwindSlot ? ground(x, z) : (frame.y + frame.road.elevation(lot.s));
        g.position.set(x, lotY + (isSunwindSlot ? 0.02 : 0.18), z);
        g.rotation.y = frame.rotY + Math.atan2(-lot.tv, lot.tu) + (lot.side > 0 ? Math.PI : 0);
        const id = 'bld:project:proj_' + String(num).padStart(2, '0');
        const binding = {id, legacyId: 'proj_' + String(num).padStart(2, '0'), projectId: p.id, kind: 'project', name: p.name, clientLabel: client.name, department: slot.id, lotId: lot.id, grade: 'B', position: [x, lotY + 0.18, z], front: '+Z', level: 0};
        g.name = id;
        g.userData.binding = binding;
        g.userData.clientDistrict = slot.id;
        root.add(g);
        g.updateMatrixWorld(true);
        const entry = {group: g, binding, lot: n, slotId: slot.id};
        // Name board at the front of the lot, facing the road.
        defer(() => {
          const across = -lot.side * (tpl.lotSize[1] / 2 - 0.5);
          const anchor = [2.75, -2.75, 3.35, -3.35].map(a => frame.toWorld(lot.u + a * lot.tu - across * lot.tv, lot.v + a * lot.tv + across * lot.tu))
            .find(p => circulation.clear(...p, 0.3));
          const sign = anchor && board('project:' + p.name, 3.4, 0.8, 72, (ctx, w, h) => {
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, w, h);
            ctx.fillStyle = HEX(land.accent);
            ctx.fillRect(0, 0, 10, h);
            ctx.fillStyle = '#1d2228';
            ctx.textAlign = 'left';
            ctx.textBaseline = 'middle';
            fitText(ctx, p.name, w - 34, 30, 700);
            ctx.fillText(p.name, 22, h / 2 + 1);
        });
        let post;
        if (sign) {
          const [sx, sz] = anchor;
          sign.position.set(sx, lotY + 1.25, sz);
          sign.rotation.y = frame.rotY + Math.atan2(-lot.tv, lot.tu) + (lot.side > 0 ? 0 : Math.PI);
          sign.castShadow = false;
          sign.userData.districtSlotId = slot.id;
          post = new T.Mesh(new T.BoxGeometry(0.12, 0.9, 0.12), M.pole);
          post.position.set(sx, lotY + 0.62, sz);
          post.castShadow = false;
          post.userData.districtSlotId = slot.id;
          signs.add(sign, post);
        }
        Object.assign(entry, {sign, post});
        });
        byProject.set(num, entry);
        changed = true;
        buildingObjects?.set(id, g);
        clickable?.push(g);
        api.buildings.push(binding);
      }
    }
    for (const dress of dressing) dress();
    walkableStreets = [...districts.values()].flatMap(d => d.group.children.filter(mesh => mesh.geometry?.hasAttribute('walkableStreet')));
    root.updateMatrixWorld(true);
    api.streetSpines = [...districts.values()].flatMap(d => d.streetSpine ? [d.streetSpine] : []);
    api.districts = [...districts.values()].map(d => {
      const f = slotFrame(d.slot, tpl);
      return {id: d.slot.id, label: d.slot.label, client: d.client, landscape: d.client ? (LANDSCAPES[d.slot.landscape] || LANDSCAPES.meadow).label : null, lots: d.slot.lots, depth: d.slot.depth, open: d.open, projects: d.projects, center: [f.center[0], f.y, f.center[1]], gate: [d.slot.gateXZ[0], f.y, d.slot.gateXZ[1]]};
    });
    if (changed) api.onChange?.();
  }

  // The branch roads to the corner districts, and under each district in use its road from the ring.
  const access = new T.Group();
  access.name = 'client-district-access';
  root.add(access);

  // Sunwind Inter-District Curved Dirt-Trail Network & Blooming Meadow connecting 9KOLOR & VistaX across the East Island!
  {
    const trailNet = new T.Group();
    trailNet.name = 'east-island-sunwind-trails';
    const trailRand = seeded('east-island-sunwind-meadow');
    const trailKinds = ['poppy', 'daisy', 'lavender', 'gold', 'pink', 'mint'];
    const meadowFlowers = [];
    for (const ts of EAST_TRAIL_SPECS) {
      const { mesh, curve, totalLen } = createSunwindDirtTrailMesh(ts.pts, ts.w, ground, ts.name);
      trailNet.add(mesh);
      // Plant wildflowers bordering both sides of every inter-district dirt trail!
      const steps = Math.max(8, Math.round(totalLen / 2.2));
      for (let i = 1; i < steps; i++) {
        const t = i / steps;
        const p = curve.getPointAt(t);
        const tan = curve.getTangentAt(t);
        const nx = -tan.z, nz = tan.x;
        for (const side of [-1, 1]) {
          if (trailRand() < 0.25) continue;
          const off = side * (ts.w * 0.5 + 0.95 + trailRand() * 1.25);
          const fx = p.x + nx * off, fz = p.z + nz * off;
          if (!circulation.clear(fx, fz, 1.0) || !eastIslandTrailClear(fx, fz, 0.85) || sunwindTurnCenters.some(([tx, tz]) => Math.hypot(fx - tx, fz - tz) < 10.6)) continue;
          const fy = ground(fx, fz);
          if (!Number.isFinite(fy) || fy < 0.8) continue;
          const k = trailKinds[Math.floor(i * 0.6 + (side > 0 ? 0 : 3)) % trailKinds.length];
          for (let j = 0; j < 2; j++) {
            const jx = fx + (trailRand() - 0.5) * 0.65, jz = fz + (trailRand() - 0.5) * 0.65;
            if (!eastIslandTrailClear(jx, jz, 0.65)) continue;
            meadowFlowers.push({
              x: jx, y: fy - 0.04, z: jz,
              scale: 0.82 + trailRand() * 0.34, rotY: trailRand() * Math.PI * 2,
              kind: j === 0 ? 'daisy' : k
            });
          }
        }
      }
    }
    // Lush wildflower meadow drifts blooming across the open green park between VistaX & 9KOLOR
    for (let c = 0; c < 18; c++) {
      const cx = 166 + trailRand() * 84;
      const cz = 4 + trailRand() * 32;
      const baseKind = trailKinds[c % trailKinds.length];
      for (let k = 0; k < 12; k++) {
        const ang = trailRand() * Math.PI * 2, rad = Math.sqrt(trailRand()) * 2.6;
        const fx = cx + Math.cos(ang) * rad, fz = cz + Math.sin(ang) * rad;
        if (!circulation.clear(fx, fz, 1.0) || !eastIslandTrailClear(fx, fz, 1.45)) continue;
        const fy = ground(fx, fz);
        if (!Number.isFinite(fy) || fy < 1.0) continue;
        const kind = (k === 0 && trailRand() < 0.45) ? 'sunflower' : (trailRand() < 0.60 ? baseKind : 'daisy');
        meadowFlowers.push({
          x: fx, y: fy - 0.04, z: fz,
          scale: (kind === 'sunflower' ? 0.90 : 0.84) + trailRand() * 0.34,
          rotY: trailRand() * Math.PI * 2,
          kind
        });
      }
    }
    if (meadowFlowers.length) trailNet.add(createBotanicalFlowerBed(meadowFlowers, 'east-island-meadow-flowers'));
    root.add(trailNet);
  }
  // Bridges: a deck under the road and its sidewalks, parapets, and piers down to the bed of the water.
  for (const road of plan.accessRoads || []) for (const [from, to] of road.bridges || []) {
    const a = road.points[from], b = road.points[to], len = Math.hypot(b[0] - a[0], b[1] - a[1]), wide = road.width + 2 * tpl.sidewalkWidth + 0.8;
    const span = new T.Group();
    span.name = 'bridge:' + road.id;
    span.position.set((a[0] + b[0]) / 2, (a[2] + b[2]) / 2, (a[1] + b[1]) / 2);
    span.rotation.set(0, Math.atan2(-(b[1] - a[1]), b[0] - a[0]), Math.atan2(b[2] - a[2], len), 'YZX');
    const part = (m, w, h, d, x, y, z) => {
      const mesh = new T.Mesh(new T.BoxGeometry(w, h, d), m);
      mesh.position.set(x, y, z);
      mesh.castShadow = mesh.receiveShadow = true;
      span.add(mesh);
    };
    // The deck ends where the bridge does and sits just under the road: past its ends the road slopes down to the ground,
    // and a longer or higher slab would stand up through it.
    part(M.curb, len, 0.6, wide, 0, -0.34, 0);
    for (const s of [-1, 1]) {
      part(M.plaza, len + 0.5, 0.22, 0.3, 0, 1.0, s * (wide / 2 - 0.15));
      for (let i = 0, n = Math.round(len / 2.4); i <= n; i++) part(M.curb, 0.24, 0.9, 0.24, (i / n - 0.5) * len, 0.47, s * (wide / 2 - 0.15));
    }
    const piers = Math.max(1, Math.round(len / 9) - 1);
    for (let i = 1; i <= piers; i++) {
      const t = i / (piers + 1), x = a[0] + (b[0] - a[0]) * t, z = a[1] + (b[1] - a[1]) * t, top = a[2] + (b[2] - a[2]) * t - 0.55, foot = Math.min(terrain.height(x, z), 0) - 0.6;
      part(M.curb, 1.1, top - foot, wide - 1.6, (t - 0.5) * len, (top + foot) / 2 - span.position.y, 0);
    }
    batchStaticGroup(span); // ~34 khối rời của mỗi cây cầu gộp còn 2 lượt vẽ
    access.add(span);
  }
  const segGap = (x, z, [ax, az], [bx, bz]) => {
    const dx = bx - ax, dz = bz - az, t = T.MathUtils.clamp(((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1), 0, 1);
    return Math.hypot(x - ax - t * dx, z - az - t * dz);
  };
  // A roundabout: a ring of road around a planted island, its sidewalk left open where a road comes in.
  for (const r of plan.roundabouts || []) {
    const [cx, cz] = r.center, circle = (radius, n = 40) => Array.from({length: n}, (_, i) => [cx + radius * Math.cos(i / n * Math.PI * 2), cz + radius * Math.sin(i / n * Math.PI * 2)]);
    const mid = (r.radius + r.islandRadius) / 2;
    access.add(drapedRibbon(circle(mid), r.radius - r.islandRadius + 0.6, M.asphalt, 0.075, true));
    const onRoad = ([x, z]) => (plan.accessRoads || []).some(road => accessRoadAlignment(road).segments.some(({a,b}) => segGap(x, z, a, b) < road.width / 2 + 0.3));
    const sidewalk = circle(r.radius + tpl.sidewalkWidth / 2, 144).map(p => onRoad(p) ? null : p);
    const opening = sidewalk.indexOf(null);
    if (opening === -1) {
      access.add(drapedRibbon(sidewalk, tpl.sidewalkWidth, M.walk, 0.06, true));
    } else {
      let arc = [];
      for (let i = 1; i <= sidewalk.length; i++) {
        const p = sidewalk[(opening + i) % sidewalk.length];
        if (p) { arc.push(p); continue; }
        if (arc.length > 1) access.add(drapedRibbon(arc, tpl.sidewalkWidth, M.walk, 0.06));
        arc = [];
      }
    }
    access.add(drapedRibbon(circle(r.islandRadius / 2, 20), r.islandRadius, M.curb, 0.2, true));
    const green = new T.Mesh(new T.CylinderGeometry(r.islandRadius - 0.35, r.islandRadius - 0.35, 0.3, 28), mat(0x6fa659));
    green.position.set(cx, roadHeight(cx, cz) + 0.2, cz);
    green.receiveShadow = true;
    access.add(green);
  }
  // Public coastal landmarks (e.g. Campus South Swimmable Beach) & boats on the sea.
  if (plan.landmarks?.length) {
    const pub = landmarks.build({id: 'public-coast', landmarks: plan.landmarks}, null, LANDSCAPES['tropical-beach'], mat(0x2ba8a2));
    if (pub) root.add(pub);
  }
  let seaBoatsGroup = null;
  if (plan.boats?.length) {
    seaBoatsGroup = landmarks.boats(plan.boats);
    root.add(seaBoatsGroup);
  }
  // Sidewalks and a dashed centre line along the branch roads, left open where the ring or a gate road crosses.
  const branchDress = new T.Group();
  access.add(branchDress);
  const ringHalf = (L.roadWidths?.[3] || 8) / 2;
  const ringGap = (() => {
    if (!L.roadPlan?.ringCorners) return () => Infinity;
    const curve=campusRingCurve(L.roadPlan),points=curve.getSpacedPoints(Math.ceil(curve.getLength()/.5));
    return (x, z) => {
      let d=Infinity;
      for(let i=1;i<points.length;i++) {
        const a=points[i-1],b=points[i],dx=b.x-a.x,dz=b.z-a.z,t=T.MathUtils.clamp(((x-a.x)*dx+(z-a.z)*dz)/(dx*dx+dz*dz||1),0,1);
        d=Math.min(d,Math.hypot(x-a.x-t*dx,z-a.z-t*dz));
      }
      return d;
    };
  })();
  /** The top of a bridge's parapet rail at (x, z), which is where a lamp on the bridge stands; null off the bridges. */
  function railTop(road, [x, z]) {
    for (const [from, to] of road.bridges || []) {
      const a = road.points[from], b = road.points[to], dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz);
      const along = ((x - a[0]) * dx + (z - a[1]) * dz) / len, off = Math.abs((x - a[0]) * dz - (z - a[1]) * dx) / len;
      // The rail runs a little past each end of the bridge.
      if (along > -0.6 && along < len + 0.6 && off < road.width / 2 + tpl.sidewalkWidth + 0.8) return a[2] + (b[2] - a[2]) * T.MathUtils.clamp(along / len, 0, 1) + 1.11;
    }
    return null;
  }
  /** Rounded cul-de-sac turnaround bulb with open road mouth, continuous curved curb/sidewalk, and landscaped green island. */
  function buildCulDeSac(cx, cz, inDx, inDz, {radius = 5.4, roadHalf = 3.0} = {}) {
    const g = new T.Group();
    g.name = 'road-cul-de-sac';
    const y = roadHeight(cx, cz);
    const arcShape = (r0, r1, a0, a1, seg = 32) => {
      const s = new T.Shape();
      for (let i = 0; i <= seg; i++) {
        const a = a0 + (a1 - a0) * (i / seg);
        const px = Math.cos(a) * r1, py = -Math.sin(a) * r1;
        if (i === 0) s.moveTo(px, py); else s.lineTo(px, py);
      }
      for (let i = seg; i >= 0; i--) {
        const a = a0 + (a1 - a0) * (i / seg);
        s.lineTo(Math.cos(a) * r0, -Math.sin(a) * r0);
      }
      s.closePath();
      return s;
    };
    const mouthAng = Math.atan2(inDz, inDx);
    const mouthHalf = Math.asin(Math.min(0.95, (roadHalf + 0.04) / radius));
    const a0 = mouthAng + mouthHalf, a1 = mouthAng + Math.PI * 2 - mouthHalf;

    const asphalt = new T.Mesh(new T.CylinderGeometry(radius, radius, 0.42, 36), M.asphalt);
    asphalt.position.set(cx, y + APPROACH_LIFT + 0.006 - 0.21, cz);
    asphalt.receiveShadow = true;
    g.add(asphalt);

    const curbGeo = new T.ExtrudeGeometry(arcShape(radius - 0.02, radius + 0.20, a0, a1, 32), {depth: 0.40, bevelEnabled: false}).rotateX(-Math.PI / 2);
    const curb = new T.Mesh(curbGeo, M.curb);
    curb.position.set(cx, y + 0.155 - 0.40, cz);
    curb.receiveShadow = true;
    g.add(curb);

    const walkGeo = new T.ExtrudeGeometry(arcShape(radius + 0.18, radius + tpl.sidewalkWidth, a0, a1, 32), {depth: 0.36, bevelEnabled: false}).rotateX(-Math.PI / 2);
    const walkMesh = new T.Mesh(walkGeo, approachMaterials[2]);
    walkMesh.position.set(cx, y + 0.105 - 0.36, cz);
    walkMesh.receiveShadow = true;
    g.add(walkMesh);

    const islandCurb = new T.Mesh(new T.CylinderGeometry(2.15, 2.22, 0.34, 24), M.curb);
    islandCurb.position.set(cx, y + 0.24 - 0.17, cz);
    islandCurb.castShadow = islandCurb.receiveShadow = true;
    g.add(islandCurb);

    const islandGrass = new T.Mesh(new T.CylinderGeometry(1.88, 1.92, 0.12, 24), mat(0x74b252));
    islandGrass.position.set(cx, y + 0.25, cz);
    islandGrass.receiveShadow = true;
    g.add(islandGrass);

    const shrubMat = mat(0x4b9445), shrubHi = mat(0x63ad51);
    for (const [ox, oz, sr, m] of [[0, 0, 0.85, shrubHi], [0.62, 0.36, 0.56, shrubMat], [-0.55, -0.32, 0.62, shrubMat], [0.22, -0.58, 0.48, shrubHi]]) {
      const bush = new T.Mesh(organicRockGeo(sr, 0.85, sr * 11), m);
      bush.scale.set(1, 0.78, 1);
      bush.position.set(cx + ox, y + 0.28 + sr * 0.55, cz + oz);
      bush.castShadow = bush.receiveShadow = true;
      g.add(bush);
    }
    g.userData.syncRoadHeight = () => {
      const ny = roadHeight(cx, cz), dy = ny - y;
      g.position.y = dy;
    };
    batchStaticGroup(g);
    return g;
  }
  function syncJoinedRoadTangents() {
    const roadList = plan.accessRoads || [];
    for (const r of roadList) r._endTangent = null;
    for (const s of plan.slots || []) {
      if (s.road) s.road._inPoint = null;
    }
    for (const r of roadList) {
      if (!r.points || r.points.length < 2 || r.width !== tpl.roadWidth) continue;
      const end = r.points[r.points.length - 1];
      const prev = r.points[r.points.length - 2];
      const dInX = end[0] - prev[0], dInZ = end[1] - prev[1];
      const dInLen = Math.hypot(dInX, dInZ);
      if (dInLen < 0.5) continue;
      const uInX = dInX / dInLen, uInZ = dInZ / dInLen;

      const joinedSlot = (plan.slots || []).find(s =>
        Array.isArray(s.gateXZ) && Math.hypot(s.gateXZ[0] - end[0], s.gateXZ[1] - end[1]) <= 0.5);
      if (!joinedSlot || !Array.isArray(joinedSlot.road?.points) || joinedSlot.road.points.length < 2) continue;

      // Compute world direction of district's first segment (gate -> points[1])
      const f0 = slotFrame(joinedSlot, tpl);
      const [wx1, wz1] = f0.toWorld(joinedSlot.road.points[1][0], joinedSlot.road.points[1][1]);
      const dOutX = wx1 - joinedSlot.gateXZ[0], dOutZ = wz1 - joinedSlot.gateXZ[1];
      const dOutLen = Math.hypot(dOutX, dOutZ);
      if (dOutLen < 0.5) continue;
      const uOutX = dOutX / dOutLen, uOutZ = dOutZ / dOutLen;

      // Only apply smooth C1 bisector when roads meet flowing forward (not a 180-deg foldback)
      if (uInX * uOutX + uInZ * uOutZ <= -0.35) continue;
      let bx = uInX + uOutX, bz = uInZ + uOutZ;
      const bLen = Math.hypot(bx, bz);
      if (bLen < 1e-4) continue;
      bx /= bLen; bz /= bLen;

      // Set C1 tangent on the outer access road's Cubic Bezier end
      r._endTangent = [bx, bz];
      // Set matching virtual incoming Catmull-Rom point on the district road's start
      const [lu, lv] = f0.toLocal(joinedSlot.gateXZ[0] - bx * dOutLen, joinedSlot.gateXZ[1] - bz * dOutLen);
      const prevIn = joinedSlot.road._inPoint;
      const nextIn = [Math.round(lu * 100) / 100, Math.round(lv * 100) / 100];
      joinedSlot.road._inPoint = nextIn;
      if (!prevIn || Math.abs(prevIn[0] - nextIn[0]) > 0.05 || Math.abs(prevIn[1] - nextIn[1]) > 0.05) {
        invalidateSlotFrame(joinedSlot);
      }
    }
  }

  function dressBranches() {
    syncJoinedRoadTangents();
    release(branchDress);
    branchDress.clear();
    const posts = batch(), heads = [];
    const gates = [...districts.values()].filter(d => d.road).map(d => [d.slot.ringXZ || d.slot.roadJoinXZ, d.slot.gateXZ]);
    const alignments = new Map((plan.accessRoads || []).map(road => [road, accessRoadAlignment(road)]));
    const northwest = (plan.accessRoads || []).find(r => r.id === 'road:district-branch-northwest');
    const northwestCurve = alignments.get(northwest)?.curve;
    const start = northwestCurve?.getPointAt(0), tangent = northwestCurve?.getTangentAt(0);
    const northwestStart = start && ((x, z) => (start.x - x) * tangent.x + (start.z - z) * tangent.z);
    // Each end's point and outward direction; two roads leaving one point in opposite directions are one street.
    const endsOf = new Map([...alignments].map(([road, {curve}]) => [road,
      [[curve.getPointAt(0), curve.getTangentAt(0).negate()], [curve.getPointAt(1), curve.getTangentAt(1)]]]));
    const continues = (a, b, p) => a !== b && endsOf.get(b).some(([q, v]) => q.distanceTo(p) < 0.05 &&
      endsOf.get(a).some(([o, u]) => o.distanceTo(p) < 0.05 && u.dot(v) < -0.8));
    const roadList = plan.accessRoads || [];
    // An end that stops inside a street running on through it (a T-junction stub) is cut flat there,
    // so it does not reach past that street's centre into its far sidewalk.
    const capsOf = new Map(roadList.map(road => [road, endsOf.get(road).map(([p, u]) => {
      const through = roadList.some(o => o !== road && !continues(road, o, p) && !endsOf.get(o).some(([q]) => q.distanceTo(p) < o.width / 2) &&
        alignments.get(o).segments.some(({a, b}) => segGap(p.x, p.z, a, b) < o.width / 2)) ||
        roadList.some(a => a !== road && roadList.some(b => b !== road && continues(a, b, p)));
      return through ? (x, z) => (x - p.x) * u.x + (z - p.z) * u.z : undefined;
    })]));
    const clearOf = (other, x, z, r) => (other === northwest && northwestStart?.(x, z) >= r) ||
      capsOf.get(other).some(cap => cap?.(x, z) >= r) ||
      alignments.get(other).segments.every(({a,b}) => segGap(x, z, a, b) >= other.width / 2 + r);
    const streetOf = new Map();
    for (const road of roadList) {
      const partner = roadList.find(o => streetOf.has(o) && endsOf.get(road).some(([p]) => continues(road, o, p)));
      streetOf.set(road, partner ? streetOf.get(partner) : road.id);
    }
    const base = ([x, z], r) => ringGap(x, z) >= ringHalf + r && gates.every(([a, b]) => segGap(x, z, a, b) >= tpl.roadWidth / 2 + r)
      && (plan.roundabouts || []).every(c => Math.hypot(x - c.center[0], z - c.center[1]) >= c.radius + r);
    // Identify finished cul-de-sac turnarounds: explicit road turnarounds + unopened reserves where an access road terminates.
    const culDeSacs = [];
    for (const road of plan.accessRoads || []) {
      const end = road.points[road.points.length - 1];
      const reserveEnd = [...districts.values()].some(d => !d.client && d.slot.gateXZ[0] === end[0] && d.slot.gateXZ[1] === end[1]);
      if (road.turnaround || reserveEnd) {
        const {curve} = alignments.get(road);
        const len = curve.getLength();
        const tEnd = curve.getTangentAt(1);
        const radius = 5.4;
        // Center the turnaround bulb slightly ahead of or right at the road end so asphalt meets cleanly.
        const cx = end[0], cz = end[1];
        culDeSacs.push({road, cx, cz, radius, inDx: -tEnd.x, inDz: -tEnd.z, roadHalf: road.width / 2, len});
      }
    }
    const plainDashGeos = [], throughDashGeos = [];
    for (const road of plan.accessRoads || []) {
      // Sidewalks and centre lines also stop where another branch road joins or leaves this one, or inside a cul-de-sac bulb.
      const myCul = culDeSacs.find(c => c.road === road);
      const others = roadList.filter(o => o !== road && streetOf.get(o) !== streetOf.get(road));
      const throughStreet = others.length < roadList.length - 1;
      const clearCul = (p, pad = 0) => culDeSacs.every(c => Math.hypot(p[0] - c.cx, p[1] - c.cz) >= c.radius + pad);
      const free = (p, r) => base(p, r) && others.every(o => clearOf(o, p[0], p[1], r));
      const {curve} = alignments.get(road);
      const len = curve.getLength();
      const reach = road.width / 2 + tpl.sidewalkWidth;
      const [endX, endZ] = road.points.at(-1);
      const joinedSlot = !myCul && road.width === tpl.roadWidth && [...districts.values()].find(({slot, client}) =>
        client && Math.hypot(slot.gateXZ[0] - endX, slot.gateXZ[1] - endZ) <= 0.5)?.slot;
      let endJoin;
      if (joinedSlot) {
        const f = slotFrame(joinedSlot, tpl);
        const [, , tu, tv] = f.road.at(0);
        const [x, z] = f.toWorld(tu, tv);
        endJoin = {height: f.y, tangent: new T.Vector3(x - joinedSlot.gateXZ[0], 0, z - joinedSlot.gateXZ[1]).normalize(), blendWalk: false};
      }
      const isEastIslandRoad = road.id === 'road:district-island-north' || road.id === 'road:district-island-south';
      const isEastBridge = road.id === 'road:district-bridge-east';
      const mesh = approach(curve, road.width,
        (d, s, at) => !isEastIslandRoad && (!isEastBridge || at(d, 0)[0] <= 122.1) && free(at(d, s * (reach - tpl.sidewalkWidth / 2)), tpl.sidewalkWidth / 2 + 0.2) && (!myCul || d < len - myCul.radius + 0.7),
        (d, s, at) => !isEastIslandRoad && (!isEastBridge || at(d, 0)[0] <= 122.1) && free(at(d, s * reach), 1.05) && railTop(road, at(d, s * reach)) == null && (!myCul || d < len - myCul.radius + 0.7),
        endJoin);
      const at = mesh.userData.approachAt;
      branchDress.add(mesh);
      // Unified Sunwind dirt footpaths (EXACT same createSunwindDirtTrailMesh + trailRibbon material as inside 9KOLOR & VistaX!)
      if (isEastIslandRoad) {
        const dirtGround = (wx, wz) => roadHeight(wx, wz) + 0.012;
        for (const side of [-1, 1]) {
          const ptsW = [];
          const steps = Math.max(8, Math.ceil(len / 2.2));
          for (let i = 0; i <= steps; i++) {
            const d = (i / steps) * len;
            const p = at(d, side * (road.width * 0.5 + 0.58 + tpl.sidewalkWidth * 0.5));
            if (d < 4.5 && !free(p, tpl.sidewalkWidth * 0.35)) continue;
            ptsW.push(p);
          }
          if (ptsW.length >= 2) {
            const branchDirt = createSunwindDirtTrailMesh(ptsW, tpl.sidewalkWidth + 0.42, dirtGround, `east-branch-dirt-${road.id}-${side > 0 ? 'r' : 'l'}`).mesh;
            branchDirt.userData.studioPassThrough = true;
            branchDress.add(branchDirt);
          }
        }
      }
      // Right after exiting the East Bridge (x > 122), immediately transition BOTH sidewalks to unified sunlit Sunwind dirt with matching grass verge!
      if (isEastBridge) {
        const dirtGround = (wx, wz) => roadHeight(wx, wz) + 0.012;
        for (const side of [-1, 1]) {
          const zOff = 15 + side * (road.width * 0.5 + 0.58 + tpl.sidewalkWidth * 0.5);
          const dirtExit = createSunwindDirtTrailMesh([[122.0, zOff], [124.8, zOff], [127.6, zOff]], tpl.sidewalkWidth + 0.42, dirtGround, `east-bridge-exit-dirt-${side > 0 ? 's' : 'n'}`).mesh;
          dirtExit.userData.studioPassThrough = true;
          branchDress.add(dirtExit);
        }
      }
      const dashEnd = myCul ? len - myCul.radius - 1.2 : len - 3.5;
      for (let d = 2; d < dashEnd; d += 3.2) {
        const dash = [at(d, 0), at(d + 0.8, 0), at(d + 1.6, 0)];
        if (dash.every(p => free(p, 0.6))) {
          const dm = drapedRibbon(dash, 0.16, throughStreet ? dashLine : M.line, APPROACH_LIFT + 0.055);
          (throughStreet ? throughDashGeos : plainDashGeos).push(dm.geometry);
        }
      }
      // Street lamps, on alternate sides, behind the sidewalk; on a bridge they stand on its parapet.
      const lampEnd = myCul ? len - myCul.radius - 2.5 : len - 6;
      for (let d = 9, k = 0; d < lampEnd; d += 18, k++) {
        const s = k % 2 ? 1 : -1, p = at(d, s * (reach + 0.25));
        if (!free(p, 0.6) || !clearCul(p, tpl.sidewalkWidth + 0.4) || !circulation.clear(...p, 0.14)) continue;
        const rail = railTop(road, p), foot = rail ?? terrain.height(...p) - 0.1, tall = rail == null ? 4.4 : 3.6;
        const arm = at(d, s * (reach - 0.65)), turn = Math.atan2(-(arm[1] - p[1]), arm[0] - p[0]);
        posts.box(M.pole, 0.14, tall, 0.14, p[0], foot, p[1]);
        posts.box(M.pole, 1.1, 0.1, 0.1, (p[0] + arm[0]) / 2, foot + tall - 0.1, (p[1] + arm[1]) / 2, turn);
        heads.push([arm[0], foot + tall - 0.14, arm[1], turn + Math.PI / 2]);
      }
    }
    if (plainDashGeos.length) {
      const merged = mergeGeometries(plainDashGeos, false);
      plainDashGeos.forEach(g => g.dispose());
      if (merged) {
        const m = new T.Mesh(merged, M.line);
        m.name = 'access-road-dashes';
        m.receiveShadow = true;
        branchDress.add(m);
      }
    }
    if (throughDashGeos.length) {
      const merged = mergeGeometries(throughDashGeos, false);
      throughDashGeos.forEach(g => g.dispose());
      if (merged) {
        const m = new T.Mesh(merged, dashLine);
        m.name = 'access-road-dashes-through';
        m.receiveShadow = true;
        m.renderOrder = 3;
        branchDress.add(m);
      }
    }
    for (const c of culDeSacs) branchDress.add(buildCulDeSac(c.cx, c.cz, c.inDx, c.inDz, {radius: c.radius, roadHalf: c.roadHalf}));
    // Automatic Smooth-Min SDF junction collars: seal all missing Y-junction, 4-way, and bridge-landing sidewalk corners
    const juncRoadDefs = [
      ...(plan.accessRoads || []).map(r => ({
        id: r.id,
        curve: alignments.get(r).curve,
        width: r.width,
        sidewalk: tpl.sidewalkWidth,
        junctionPatchHalf: r === northwest ? 12.5 : undefined,
        startDistance: r === northwest ? northwestStart : capsOf.get(r)[0],
        endDistance: capsOf.get(r)[1],
        group: streetOf.get(r),
        junctionShoulderLift: r === northwest ? 0.18 : undefined
      })),
      ...gates.map(([a, b], idx) => ({
        id: `gate_${idx}`,
        points: [a, b],
        width: tpl.roadWidth,
        sidewalk: tpl.sidewalkWidth
      }))
    ];
    const bridgeRects = [];
    for (const r of plan.accessRoads || []) {
      for (const [from, to] of r.bridges || []) {
        const a = r.points[from], b = r.points[to];
        const dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz) || 1;
        bridgeRects.push({ ax: a[0], az: a[1], ux: dx / len, uz: dz / len, len, halfW: r.width / 2 + tpl.sidewalkWidth + 0.5 });
      }
    }
    const juncSig = JSON.stringify({ r: juncRoadDefs.map(d => [d.id, d.points, d.width]), b: bridgeRects });
    const cachedJ = cacheBundle?.juncSdf;
    let juncPatches;
    if (cachedJ && cachedJ.juncSig === juncSig && Array.isArray(cachedJ.patches)) {
      juncPatches = cachedJ.patches.map(p => {
        const sdfTexture = new T.DataTexture(new Uint8Array(p.sdfBytes), p.texSize, p.texSize, T.RGBAFormat, T.UnsignedByteType);
        sdfTexture.minFilter = T.LinearFilter;
        sdfTexture.magFilter = T.LinearFilter;
        sdfTexture.wrapS = T.ClampToEdgeWrapping;
        sdfTexture.wrapT = T.ClampToEdgeWrapping;
        sdfTexture.generateMipmaps = false;
        sdfTexture.flipY = false;
        sdfTexture.needsUpdate = true;
        const geometry = new T.BufferGeometry();
        geometry.setAttribute('position', new T.Float32BufferAttribute(new Float32Array(p.pos), 3));
        geometry.setAttribute('normal', new T.Float32BufferAttribute(new Float32Array(p.nor), 3));
        geometry.setAttribute('uv', new T.Float32BufferAttribute(new Float32Array(p.uv), 2));
        geometry.setIndex(new T.BufferAttribute(new Uint32Array(p.idx), 1));
        return { geometry, sdfTexture, sdfRange: p.sdfRange };
      });
    } else {
      juncPatches = buildDistrictJunctionsSDF(juncRoadDefs, {
        sampleY: roadHeight,
        sidewalkW: tpl.sidewalkWidth,
        lift: APPROACH_LIFT + 0.014,
        filletK: 1.85,
        patchHalf: 10.5,
        bridgeRects
      });
      if (cacheBundle?.fingerprint && juncPatches.length) {
        const snapPatches = juncPatches.map(p => ({
          texSize: p.sdfTexture.image.width,
          sdfRange: p.sdfRange,
          sdfBytes: new Uint8Array(p.sdfTexture.image.data),
          pos: new Float32Array(p.geometry.attributes.position.array),
          nor: new Float32Array(p.geometry.attributes.normal.array),
          uv: new Float32Array(p.geometry.attributes.uv.array),
          idx: new Uint32Array(p.geometry.index.array)
        }));
        setTimeout(() => idbPutBlob(`juncSdf:${cacheBundle.fingerprint}`, { juncSig, patches: snapPatches }), 350);
      }
    }
    for (const patch of juncPatches) {
      patch.geometry.computeBoundingBox();
      const patchCx = patch.geometry.boundingBox ? (patch.geometry.boundingBox.min.x + patch.geometry.boundingBox.max.x) * 0.5 : 0;
      const isEastIslandJunc = patchCx > 120;
      const jMat = M.asphalt.clone();
      applyDistrictJunctionSDFMaterial(jMat, patch.sdfTexture, patch.sdfRange, isEastIslandJunc ? 0xdec79b : M.walk.color.getHex(), isEastIslandJunc ? 0xdec79b : 0xb9bec4);
      const jm = new T.Mesh(patch.geometry, jMat);
      jm.name = 'district-junction-sdf';
      jm.receiveShadow = true;
      jm.renderOrder = 2;
      jm.userData.studioPassThrough = true;
      branchDress.add(jm);
    }
    posts.build(branchDress);
    if (heads.length) {
      const mesh = new T.InstancedMesh(LAMP_HEAD, M.lampHead, heads.length), m = new T.Matrix4();
      heads.forEach(([x, y, z, turn], i) => mesh.setMatrixAt(i, m.makeRotationY(turn).setPosition(x, y, z)));
      mesh.name = 'district-lamp-heads';
      branchDress.add(mesh);
    }
  }
  function gateRoad(slot) {
    const startXZ = slot.ringXZ || slot.roadJoinXZ;
    if (!startXZ) return null;
    const g = new T.Group(), f = slotFrame(slot, tpl);
    const curve = districtRoadCurve([startXZ, f.toWorld(tpl.gatePlaza[0], 0)]);
    const joinHalf = slot.ringXZ ? ringHalf : tpl.roadWidth / 2;
    g.add(approach(curve, tpl.roadWidth, d => d >= joinHalf + 0.2, d => d >= joinHalf + 1.25 && d < curve.getLength() - 0.8));
    return g;
  }

  /**
   * The campus scatters trees and props over the whole map. Whatever stands on a district that
   * is in use, on its backdrop or on an access road is taken away; empty slots keep their trees.
   */
  function clearLand() {
    const geometry = scene.getObjectByName('world-land')?.geometry;
    if (geometry !== backdropGeometry) {
      prepareStreetGround(geometry);
      syncDistrictStreetHeights();
    }
    const zones = [...districts.values()].filter(d => d.client).map(d => {
      // The district's land, and the ground past the far end of its road, which is its backdrop.
      const f = slotFrame(d.slot, tpl), [eu, ev, tu, tv] = f.road.at(f.depth);
      return (x, z) => {
        if (f.gap(x, z) <= 4) return true;
        const [u, v] = f.toLocal(x, z), past = (u - eu) * tu + (v - ev) * tv;
        return !f.road.joins && past > 0 && past <= 36 && Math.abs((u - eu) * tv - (v - ev) * tu) <= f.half + 14;
      };
    });
    const lines = [...(plan.accessRoads || []).map(r => [accessRoadAlignment(r).points, r.width / 2 + tpl.sidewalkWidth + 1])];
    for (const d of districts.values()) if (d.client && (d.slot.ringXZ || d.slot.roadJoinXZ)) lines.push([[d.slot.ringXZ || d.slot.roadJoinXZ, d.slot.gateXZ], tpl.roadWidth / 2 + tpl.sidewalkWidth + 1.5]);
    const onRoad = (x, z) => lines.some(([pts, r]) => {
      for (let i = 0; i < pts.length - 1; i++) {
        const [ax, az] = pts[i], [bx, bz] = pts[i + 1], dx = bx - ax, dz = bz - az;
        const t = T.MathUtils.clamp(((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1), 0, 1);
        if (Math.hypot(x - ax - t * dx, z - az - t * dz) <= r) return true;
      }
      return false;
    });
    // Clear a tidy circle around each empty slot's center signpost so trees never clip into it.
    const signs = [...districts.values()].filter(d => !d.client).map(d => {
      const f = slotFrame(d.slot, tpl);
      const hasEndCulDeSac = (plan.accessRoads || []).some(r => {
        const e = r.points[r.points.length - 1];
        return e[0] === d.slot.gateXZ[0] && e[1] === d.slot.gateXZ[1];
      });
      const cu = ((hasEndCulDeSac ? 8.2 : 4) + (f.depth - 4)) / 2;
      return (x, z) => { const [u, v] = f.toLocal(x, z); return Math.hypot(u - cu, v) <= 7.5; };
    });
    // Round each landmark too (occupied districts + public coastal landmarks), and along the path that leads to it.
    for (const mark of plan.landmarks || []) {
      const rings = landmarkClearings(mark);
      zones.push((x, z) => rings.some(([px, pz, r]) => Math.hypot(x - px, z - pz) <= r));
    }
    for (const d of districts.values()) for (const mark of d.client && d.slot.landmarks || []) {
      const rings = landmarkClearings(mark);
      zones.push((x, z) => rings.some(([px, pz, r]) => Math.hypot(x - px, z - pz) <= r));
    }
    const onCulDeSac = (x, z) => (plan.accessRoads || []).some(r => {
      if (!r.turnaround) return false;
      const e = r.points[r.points.length - 1];
      return Math.hypot(x - e[0], z - e[1]) <= 8.5;
    });
    const taken = (x, z, wet = false, placed = false) => zones.some(inside => inside(x, z)) || (!placed && signs.some(inside => inside(x, z))) || (!placed && !wet && circulation?.clearOfBuildings && !circulation.clearOfBuildings(x, z, 3.6)) || onRoad(x, z) || onCulDeSac(x, z) || (!wet && terrain.world?.isSea(x, z) && terrain.height(x, z) < 0.6);
    const m = new T.Matrix4(), w = new T.Matrix4(), p = new T.Vector3(), gone = new T.Matrix4().makeScale(0, 0, 0);
    const mine = o => {
      for (let q = o; q; q = q.parent) if (q === root || q.name === 'state-visuals' || q.userData.binding) return true;
      return false;
    };
    const placed = o => {
      for (let q = o; q; q = q.parent) if (q.userData.isCustomAsset) return true;
      return false;
    };
    scene.updateMatrixWorld(true);
    reservePlanTrees.clear();
    for (const pid of reservePlanRules.keys()) reservePlanTrees.set(pid, {instanced: [], meshes: []});
    scene.traverse(o => {
      if (!o.isMesh || mine(o)) return;
      if (o.isInstancedMesh) {
        let changed = false;
        for (let i = 0; i < o.count; i++) {
          o.getMatrixAt(i, m);
          w.multiplyMatrices(o.matrixWorld, m);
          const wx = w.elements[12], wz = w.elements[14];
          if (taken(wx, wz, o.userData.shoreline)) {
            o.setMatrixAt(i, gone);
            changed = true;
            continue;
          }
          // Track surviving sparse trees inside reserve planned footprints
          if (m.elements[0] !== 0 || m.elements[5] !== 0 || m.elements[10] !== 0) {
            for (const [pid, hitFn] of reservePlanRules) {
              if (hitFn(wx, wz)) {
                reservePlanTrees.get(pid).instanced.push({mesh: o, index: i, origMatrix: m.clone()});
                break;
              }
            }
          }
        }
        if (changed) o.instanceMatrix.needsUpdate = true;
        return;
      }
      if (!o.visible) return;
      if (!o.geometry.boundingSphere) o.geometry.computeBoundingSphere();
      if (o.geometry.boundingSphere.radius * o.getWorldScale(p).x > 12) return;
      o.getWorldPosition(p);
      if (taken(p.x, p.z, false, placed(o))) {
        o.visible = false;
      } else {
        for (const [pid, hitFn] of reservePlanRules) {
          if (hitFn(p.x, p.z)) {
            reservePlanTrees.get(pid).meshes.push(o);
            break;
          }
        }
      }
    });
  }

  function applyReserveTreeVisibility(pid, visible) {
    const bucket = pid && reservePlanTrees.get(pid);
    if (!bucket) return;
    const gone = new T.Matrix4().makeScale(0, 0, 0);
    const dirtyMeshes = new Set();
    for (const item of bucket.instanced) {
      item.mesh.setMatrixAt(item.index, visible ? item.origMatrix : gone);
      dirtyMeshes.add(item.mesh);
    }
    for (const mesh of dirtyMeshes) mesh.instanceMatrix.needsUpdate = true;
    for (const mesh of bucket.meshes) mesh.visible = visible;
  }

  api.setHoveredPlot = id => {
    const next = id || null;
    if (next === hoveredPlotId) return;
    if (hoveredPlotId) {
      if (hoverOverlays.has(hoveredPlotId)) hoverOverlays.get(hoveredPlotId).target = 0;
      applyReserveTreeVisibility(hoveredPlotId, true);
    }
    hoveredPlotId = next;
    if (hoveredPlotId) {
      if (hoverOverlays.has(hoveredPlotId)) hoverOverlays.get(hoveredPlotId).target = 1;
      applyReserveTreeVisibility(hoveredPlotId, false);
    }
  };
  const _hoverSignDummy = new T.Object3D();
  const _signWorldPos = new T.Vector3();
  let _lastSignCamX = 1e9, _lastSignCamZ = 1e9;
  api.tickHover = (t = 0, camPos = null) => {
    let moving = false;
    const pulse = 0.88 + 0.12 * Math.sin(t * 4.5);
    const camMoved = !!(camPos && (Math.abs(camPos.x - _lastSignCamX) > 0.12 || Math.abs(camPos.z - _lastSignCamZ) > 0.12));
    if (camMoved) {
      _lastSignCamX = camPos.x;
      _lastSignCamZ = camPos.z;
    }
    for (const o of hoverOverlays.values()) {
      const diff = o.target - o.cur;
      if (Math.abs(diff) > 0.005) {
        o.cur += diff * 0.22;
        moving = true;
      } else {
        o.cur = o.target;
      }
      const vis = o.cur > 0.01;
      o.group.visible = vis;
      if (o.previewGroup) o.previewGroup.visible = vis;
      if (vis) {
        o.fillMat.opacity = o.cur * o.fillMax * pulse;
        o.ringMat.opacity = o.cur * o.ringMax;
        if (o.ghostMats) {
          for (const gm of o.ghostMats) gm.mat.opacity = o.cur * gm.max * pulse;
        }
        if (o.target > 0) moving = true;
      }
      if (o.signGroup) {
        o.signGroup.position.y = o.signBaseY + o.cur * 0.22;
        if (camMoved) {
          o.signGroup.getWorldPosition(_signWorldPos);
          const worldYaw = Math.atan2(camPos.x - _signWorldPos.x, camPos.z - _signWorldPos.z);
          const parentRotY = o.signGroup.userData.parentRotY ?? o.signGroup.parent?.rotation?.y ?? 0;
          const frontOff = o.signGroup.userData.frontYawOffset || 0;
          o.signGroup.rotation.y = worldYaw - parentRotY + frontOff;
        }
      }
      if (o.signInst && (camMoved || vis || Math.abs(diff) > 0.005)) {
        if (camMoved && o.signInst.meshes?.[0]) {
          _signWorldPos.set(o.signInst.x, o.signInst.y, o.signInst.z).applyMatrix4(o.signInst.meshes[0].matrixWorld);
          const worldYaw = Math.atan2(camPos.x - _signWorldPos.x, camPos.z - _signWorldPos.z);
          o.signInst.ry = worldYaw - (o.signInst.parentRotY || 0);
        }
        _hoverSignDummy.position.set(o.signInst.x, o.signInst.y + o.cur * 0.22, o.signInst.z);
        _hoverSignDummy.rotation.set(0, o.signInst.ry, 0);
        _hoverSignDummy.scale.set(1, 1, 1);
        _hoverSignDummy.updateMatrix();
        for (const im of o.signInst.meshes) {
          im.setMatrixAt(o.signInst.idx, _hoverSignDummy.matrix);
          im.instanceMatrix.needsUpdate = true;
        }
      }
    }
    return moving;
  };
  api.getDistrictBuildTarget = slotId => {
    if (!hydrated) hydrateDistrictsNow();
    const d = districts.get(slotId) || [...districts.values()].find(x => x.client?.id === slotId);
    if (!d) return null;
    return {group: d.group, road: d.road, marks: d.marks, frame: slotFrame(d.slot, tpl), roadEnd: d.roadEnd, slot: d.slot, client: d.client};
  };
  api.getProjectBuildTarget = projectId => {
    if (!hydrated) hydrateDistrictsNow();
    const num = projectNumber(projectId);
    const e = byProject.get(num);
    if (!e) return null;
    return {group: e.group, sign: e.sign, post: e.post, binding: e.binding, lot: e.lot, slotId: e.slotId};
  };
  let hydrated = !deferBuild;
  let streamScheduled = false;
  function populateLightweightDistrictMeta() {
    const clients = dataConnector.getClients(), held = assignSlots(clients);
    const fixed = new Set((L.buildings || []).filter(x => x.kind === 'project').map(x => projectNumber(x.projectId ?? x.id)));
    api.districts = plan.slots.map(slot => {
      const client = held.get(slot.id) || null;
      const projects = client ? dataConnector.getClientProjects(client.id).filter(p => !fixed.has(projectNumber(p.id))) : [];
      const f = slotFrame(slot, tpl);
      return {id: slot.id, label: slot.label, client, landscape: client ? (LANDSCAPES[slot.landscape] || LANDSCAPES.meadow).label : null, lots: slot.lots, depth: slot.depth, open: 0, projects, center: [f.center[0], f.y, f.center[1]], gate: [slot.gateXZ[0], f.y, slot.gateXZ[1]]};
    });
  }
  let eastIslandParkGroup = null;
  function buildEastIslandParkTrees() {
    if (eastIslandParkGroup) {
      circulation?.releaseTrees?.('east-island-park-trees');
      release(eastIslandParkGroup);
      root.remove(eastIslandParkGroup);
      eastIslandParkGroup = null;
    }
    const g = new T.Group();
    g.name = 'east-island-park-trees';
    g.userData.groundLift = (u, v) => ground(u, v);

    // Collect Windmill and landmark clearings on the East Island (buildings & lots are already enforced by Layer 2 `circulation.buildingZone`!)
    const excl = [];
    for (const sl of plan.slots || []) {
      const isEast = sl.clientId === '9kolor' || sl.clientId === 'vistax' || sl.landscape === 'flower-hills';
      if (!isEast) continue;
      const f = slotFrame(sl, tpl);
      if (sl.landscape === 'grassland') {
        const [wx, wz] = f.toWorld(...f.road.map(f.depth - 9, 20));
        excl.push([wx, wz, 9.2]);
      }
      for (const m of sl.landmarks || []) {
        for (const [mx, mz, mr] of landmarkClearings(m)) excl.push([mx, mz, mr + 2.2]);
      }
    }
    for (const m of plan.landmarks || []) {
      for (const [mx, mz, mr] of landmarkClearings(m)) excl.push([mx, mz, mr + 2.2]);
    }

    const parkRand = seeded('east-island-organic-groves-v2');
    const parkSpots = [];
    const canPlant = (wx, wz, minGap = 5.6) => {
      if (wx < 128 || wx > 284 || wz < -58 || wz > 88) return false;
      const y = ground(wx, wz);
      if (!Number.isFinite(y) || y < 2.1) return false;
      // Stay cleanly back from steep sea cliffs & shoreline edges
      if (Math.abs(ground(wx + 2.8, wz) - y) > 1.35 || Math.abs(ground(wx - 2.8, wz) - y) > 1.35) return false;
      if (Math.abs(ground(wx, wz + 2.8) - y) > 1.35 || Math.abs(ground(wx, wz - 2.8) - y) > 1.35) return false;
      if (ground(wx + 4.5, wz) < 1.2 || ground(wx - 4.5, wz) < 1.2 || ground(wx, wz + 4.5) < 1.2 || ground(wx, wz - 4.5) < 1.2) return false;
      // Unified circulation + curved dirt trails exclusion (ZERO trees on roads, paths, or buildings!)
      if (circulation && !circulation.clear(wx, wz, 3.2)) return false;
      if (circulation?.clearOfBuildings && !circulation.clearOfBuildings(wx, wz, 3.8)) return false;
      if (!eastIslandTrailClear(wx, wz, 2.8)) return false;
      if (excl.some(([ex, ez, er]) => Math.hypot(wx - ex, wz - ez) < er)) return false;
      if (parkSpots.some(t => Math.hypot(t.u - wx, t.v - wz) < minGap)) return false;
      return true;
    };

    // 1. Lush organic groves of 2-6 trees across ALL open rolling meadows of the East Island
    // (west lawn near bridge, central park between VistaX & 9KOLOR, windmill meadows, NE hillside, south slopes)
    for (let c = 0; c < 84; c++) {
      const cx = 132 + parkRand() * 148;
      const cz = -54 + parkRand() * 138;
      const count = 2 + Math.floor(parkRand() * 5);
      const phase = parkRand() * Math.PI * 2;
      for (let k = 0; k < count; k++) {
        const ang = phase + k * 2.399 + (parkRand() - 0.5) * 0.65;
        const rad = k === 0 ? parkRand() * 2.2 : (4.2 + Math.sqrt(k) * 4.0 + parkRand() * 2.6);
        const wx = cx + Math.cos(ang) * rad;
        const wz = cz + Math.sin(ang) * rad;
        if (!canPlant(wx, wz, 5.8)) continue;
        parkSpots.push({ u: wx, v: wz, r: parkRand(), s: 0.78 + parkRand() * 0.40, pink: parkRand() < 0.16 });
      }
    }

    // 2. Airy solo/paired accent trees filling remaining open grassy clearings for natural Sunwind rhythm
    for (let tries = 0; tries < 360 && parkSpots.length < 185; tries++) {
      const wx = 130 + parkRand() * 150;
      const wz = -54 + parkRand() * 140;
      if (!canPlant(wx, wz, 6.4)) continue;
      parkSpots.push({ u: wx, v: wz, r: parkRand(), s: 0.80 + parkRand() * 0.38, pink: parkRand() < 0.16 });
    }

    const greenSpots = parkSpots.filter(s => !s.pink);
    const pinkSpots = parkSpots.filter(s => s.pink);
    if (greenSpots.length) plantTrees(g, 'round', LANDSCAPES.grassland.canopy, greenSpots);
    if (pinkSpots.length) plantTrees(g, 'round', LANDSCAPES['flower-hills'].canopy, pinkSpots);
    if (greenSpots.length || pinkSpots.length) {
      root.add(g);
      eastIslandParkGroup = g;
    }
  }

  function hydrateDistrictsNow() {
    if (hydrated) return;
    hydrated = true;
    const t0 = performance.now();
    refresh();
    dressBranches();
    buildEastIslandParkTrees();
    clearLand();
    const ms = Math.round(performance.now() - t0);
    console.log(`[client-districts] Progressive stream hydrated ${districts.size} districts in ${ms}ms`);
    onDistrictsReady?.(ms);
  }
  api.ensureHydrated = hydrateDistrictsNow;
  api.startDistrictStream = () => {
    if (hydrated || streamScheduled) return;
    streamScheduled = true;
    const kick = () => requestAnimationFrame(() => setTimeout(hydrateDistrictsNow, 24));
    if (typeof requestIdleCallback === 'function') requestIdleCallback(kick, { timeout: 220 });
    else kick();
  };
  api.refresh = () => {
    if (!hydrated) { hydrateDistrictsNow(); return; }
    const before = [...districts.values()].map(d => d.key).join();
    refresh();
    if (before === [...districts.values()].map(d => d.key).join()) return;
    clearLand();
    dressBranches();
  };
  api.clearLand = clearLand;
  const baselineDistrictRoads = initialAccessRoads?.districtRoads instanceof Map
    ? initialAccessRoads.districtRoads
    : new Map((plan.slots || []).filter(s => Array.isArray(s.road?.points) && s.road.points.length >= 2).map(s => [s.id, {
        points: s.road.points.map(p => [Number(p[0]), Number(p[1])]),
        gateXZ: Array.isArray(s.gateXZ) ? [Number(s.gateXZ[0]), Number(s.gateXZ[1])] : null
      }]));
  api.getDistrictRoads = () => {
    const out = [];
    for (const d of districts.values()) {
      const slot = d.slot;
      if (!d.client || !Array.isArray(slot.road?.points) || slot.road.points.length < 2) continue;
      const f = slotFrame(slot, tpl);
      const pts = slot.road.points.map(([u, v], idx) => {
        const [wx, wz] = f.toWorld(u, v);
        // Estimate s along road for elevation on hillside districts
        let sApprox = 0;
        for (let k = 1; k <= idx; k++) {
          const [pu, pv] = slot.road.points[k - 1], [cu, cv] = slot.road.points[k];
          sApprox += Math.hypot(cu - pu, cv - pv);
        }
        const wy = f.y + f.road.elevation(Math.min(f.road.len, sApprox));
        return [wx, wz, wy];
      });
      out.push({
        id: slot.id,
        label: d.client.name || slot.label,
        slot,
        points: pts,
        __isDistrictRoad: true,
        lockedCount: 2
      });
    }
    return out;
  };
  api.updateDistrictRoad = (slotId, worldPoints) => {
    const d = districts.get(slotId);
    if (!d || !Array.isArray(worldPoints) || worldPoints.length < 2) return false;
    const slot = d.slot;
    const newGateX = Math.round(Number(worldPoints[0][0]) * 100) / 100;
    const newGateZ = Math.round(Number(worldPoints[0][1]) * 100) / 100;
    if (Number.isFinite(newGateX) && Number.isFinite(newGateZ)) {
      slot.gateXZ = [newGateX, newGateZ];
    }
    invalidateSlotFrame(slot);
    const f = slotFrame(slot, tpl);
    const localPts = worldPoints.map((pt, idx) => {
      if (idx === 0) return [0, 0];
      const [u, v] = f.toLocal(pt[0], pt[1]);
      return [Math.round(u * 100) / 100, Math.round(v * 100) / 100];
    });
    slot.road = slot.road || {};
    slot.road.points = sanitizeDistrictRoadPoints(localPts);
    invalidateSlotFrame(slot);
    syncJoinedRoadTangents();
    // Drop project buildings in this slot so refresh() rebuilds & repositions every building + sign along the new road!
    for (const [num, entry] of [...byProject]) {
      if (entry.slotId === slotId) dropBuilding(num);
    }
    d.key = '';
    refresh();
    dressBranches();
    buildEastIslandParkTrees();
    clearLand();
    api.onAccessRoadsRebuilt?.();
    return true;
  };
  api.saveDistrictRoads = () => {
    try {
      if (typeof localStorage === 'undefined') return;
      const payload = {};
      for (const s of plan.slots || []) {
        if (!Array.isArray(s.road?.points)) continue;
        const base = baselineDistrictRoads.get(s.id);
        const cur = {points: s.road.points, gateXZ: s.gateXZ};
        if (base && JSON.stringify(cur) === JSON.stringify(base)) continue;
        payload[s.id] = cur;
      }
      if (Object.keys(payload).length) localStorage.setItem(DISTRICT_ROAD_STORE_KEY, JSON.stringify(payload));
      else localStorage.removeItem(DISTRICT_ROAD_STORE_KEY);
    } catch (e) {
      console.warn('[client-districts] Save district road nodes failed:', e);
    }
  };
  api.resetDistrictRoad = (slotId = null) => {
    let touched = false;
    for (const s of plan.slots || []) {
      if (slotId && s.id !== slotId) continue;
      const orig = baselineDistrictRoads.get(s.id);
      if (!orig) continue;
      const pts = Array.isArray(orig) ? orig : orig.points;
      s.road.points = pts.map(p => [...p]);
      if (!Array.isArray(orig) && Array.isArray(orig.gateXZ)) s.gateXZ = [...orig.gateXZ];
      invalidateSlotFrame(s);
      for (const [num, entry] of [...byProject]) {
        if (entry.slotId === s.id) dropBuilding(num);
      }
      const d = districts.get(s.id);
      if (d) d.key = '';
      touched = true;
    }
    if (!touched) return;
    if (!slotId) {
      try { if (typeof localStorage !== 'undefined') localStorage.removeItem(DISTRICT_ROAD_STORE_KEY); } catch {}
    } else {
      api.saveDistrictRoads();
    }
    refresh();
    dressBranches();
    api.onAccessRoadsRebuilt?.();
  };
  api.exportRoadTopology = () => ({
    accessRoads: (plan.accessRoads || []).map(r => ({
      id: r.id,
      width: r.width,
      points: r.points.map(p => [...p]),
      ...(r.bridges ? {bridges: r.bridges.map(b => [...b])} : {})
    })),
    districtRoads: (plan.slots || [])
      .filter(s => Array.isArray(s.road?.points) && s.road.points.length >= 2)
      .map(s => ({
        id: s.id,
        gateXZ: Array.isArray(s.gateXZ) ? [...s.gateXZ] : null,
        points: s.road.points.map(p => [Number(p[0]), Number(p[1])])
      }))
  });
  api.clearRoadStorage = () => {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(ACCESS_ROAD_STORE_KEY);
        localStorage.removeItem(DISTRICT_ROAD_STORE_KEY);
      }
    } catch {}
  };
  api.getAccessRoads = () => plan.accessRoads || [];
  api.saveAccessRoads = () => {
    try {
      if (typeof localStorage === 'undefined') return;
      const payload = {};
      for (const r of plan.accessRoads || []) {
        const orig = initialAccessRoads.get(r.id);
        const cur = r.bridges ? {points: r.points, bridges: r.bridges} : r.points;
        const base = orig ? (orig.bridges ? {points: orig.points, bridges: orig.bridges} : orig.points) : null;
        if (base && JSON.stringify(cur) === JSON.stringify(base)) continue;
        payload[r.id] = cur;
      }
      if (Object.keys(payload).length) localStorage.setItem(ACCESS_ROAD_STORE_KEY, JSON.stringify(payload));
      else localStorage.removeItem(ACCESS_ROAD_STORE_KEY);
    } catch (e) {
      console.warn('[client-districts] Save access road nodes failed:', e);
    }
  };
  api.rebuildAccessRoads = () => {
    syncJoinedRoadTangents();
    // If any district road shares a joined gate with a modified access road, rebuild its mesh smoothly too
    let touchedDistrict = false;
    for (const d of districts.values()) {
      if (d.slot.road?._inPoint) {
        for (const [num, entry] of [...byProject]) {
          if (entry.slotId === d.slot.id) dropBuilding(num);
        }
        d.key = '';
        touchedDistrict = true;
      }
    }
    if (touchedDistrict) refresh();
    dressBranches();
    api.onAccessRoadsRebuilt?.();
  };
  api.resetAccessRoads = (roadId = null) => {
    for (const r of plan.accessRoads || []) {
      if (roadId && r.id !== roadId) continue;
      const orig = initialAccessRoads.get(r.id);
      if (!orig) continue;
      r.points = orig.points.map(p => [...p]);
      if (orig.bridges) r.bridges = orig.bridges.map(span => [...span]);
    }
    if (!roadId) {
      try { if (typeof localStorage !== 'undefined') localStorage.removeItem(ACCESS_ROAD_STORE_KEY); } catch {}
    } else {
      api.saveAccessRoads();
    }
    api.rebuildAccessRoads();
  };
  api.tickBoats = (t, dt) => {
    seaBoatsGroup?.userData?.tick?.(t, dt);
    for (let i = 0; i < windmillRotors.length; i++) {
      windmillRotors[i].rotation.x = t * 0.28 + i * 1.1;
    }
  };

  // Distance-based LOD cho 11 quận xa: ẩn tiểu tiết nhỏ (cọc rào, bảng lô nhỏ, hoa bụi, đèn nhỏ) khi camera > 155m,
  // giữ nguyên 100% tòa nhà chính, đường xá và cây lớn; hiện lại mượt ngay khi kéo camera tới gần (< 138m)!
  const LOD_HIDE_DIST = 155;
  const LOD_SHOW_DIST = 138;
  const LOD_DETAIL_RE = /sign|fence|flower|shrub|meadow|grass|stake|post|lamp|prop|marker|new-lot|empty|bench|bush|decal|flowerbed/i;
  let _lastLodAt = 0;
  const _lodBox = new T.Box3();
  const _lodSize = new T.Vector3();
  api.updateLOD = (camPos, force = false) => {
    if (!camPos || !hydrated) return;
    const now = performance.now();
    if (!force && now - _lastLodAt < 250) return;
    _lastLodAt = now;
    for (const d of districts.values()) {
      const grp = d?.group;
      if (!grp || !grp.parent) continue;
      // Lazy-collect fine-detail children and shadow casters once per hydrated district
      if (!d._lodDetails || d._lodChildCount !== grp.children.length) {
        const list = [];
        const casters = [];
        grp.updateWorldMatrix(true, false);
        grp.traverse(o => {
          if (o.isMesh && o.castShadow) casters.push(o);
        });
        for (const ch of grp.children) {
          if (ch.userData?.project || ch.userData?.isDistrictBuilding || ch.userData?.syncRoadHeight) continue;
          const nm = ch.name || '';
          if (/building|house|lodge|studio|road|street|bridge|tree|canopy|landmark|windmill/i.test(nm)) continue;
          let isDetail = LOD_DETAIL_RE.test(nm) || !!ch.userData?.newLotSlot;
          if (!isDetail && (ch.isMesh || ch.isGroup)) {
            _lodBox.setFromObject(ch);
            if (!_lodBox.isEmpty()) {
              _lodBox.getSize(_lodSize);
              if (_lodSize.y < 2.2 && Math.max(_lodSize.x, _lodSize.z) < 3.2) isDetail = true;
            }
          }
          if (isDetail) list.push(ch);
        }
        d._lodDetails = list;
        d._lodCasters = casters;
        d._lodChildCount = grp.children.length;
        d._lodHidden = false;
        d._lodShadowCulled = false;
      }
      const ctr = d._worldCenter || (d._worldCenter = (() => {
        if (d.slot?.center) return d.slot.center;
        if (d.center) return d.center;
        if (d.slot) {
          const f = slotFrame(d.slot, tpl);
          return [f.center[0], f.y, f.center[1]];
        }
        return null;
      })());
      if (!ctr) continue;
      const dist = Math.hypot(camPos.x - ctr[0], camPos.z - (ctr.length === 3 ? ctr[2] : ctr[1]));
      // Disable dynamic shadow casting on far off-frustum districts (> 285m) to slash shadow-rebuild cost during pans!
      if (d._lodCasters?.length) {
        if (!d._lodShadowCulled && dist > 285) {
          for (const m of d._lodCasters) m.castShadow = false;
          d._lodShadowCulled = true;
        } else if (d._lodShadowCulled && dist < 255) {
          for (const m of d._lodCasters) m.castShadow = true;
          d._lodShadowCulled = false;
        }
      }
      if (!d._lodDetails.length) continue;
      if (!d._lodHidden && dist > LOD_HIDE_DIST) {
        for (const ch of d._lodDetails) ch.visible = false;
        for (const sObj of signs.children) {
          if (sObj.userData?.districtSlotId === d.slot?.id) sObj.visible = false;
        }
        d._lodHidden = true;
      } else if (d._lodHidden && dist < LOD_SHOW_DIST) {
        for (const ch of d._lodDetails) ch.visible = true;
        for (const sObj of signs.children) {
          if (sObj.userData?.districtSlotId === d.slot?.id) sObj.visible = true;
        }
        d._lodHidden = false;
      }
    }
  };
  if (typeof window !== 'undefined') window.__ANPHIM_DISTRICTS__ = api;
  syncJoinedRoadTangents();
  if (deferBuild) {
    populateLightweightDistrictMeta();
  } else {
    refresh();
    dressBranches();
    buildEastIslandParkTrees();
  }
  function syncDistrictStreetHeights(brush) {
    const radius = brush && brush.radius + Math.hypot(terrain.grid.stepX, terrain.grid.stepZ);
    for (const {group, slot} of districts.values()) {
      const [u, v] = brush ? slotFrame(slot, tpl).toLocal(brush.x, brush.z) : [];
      for (const mesh of group.children) {
        const sync = mesh.userData.syncRoadHeight;
        if (!sync) continue;
        if (brush) {
          const {min, max} = mesh.geometry.boundingBox;
          if (u + radius < min.x || u - radius > max.x || v + radius < min.z || v - radius > max.z) continue;
        }
        sync();
      }
    }
  }
  terrain.onHeightSync?.(brush => {
    if (!root.parent) return;
    access.traverse(o => o.userData.syncRoadHeight?.());
    prepareStreetGround();
    syncDistrictStreetHeights(brush);
  });
  dataConnector.subscribe?.(api.refresh);
  return api;
}
