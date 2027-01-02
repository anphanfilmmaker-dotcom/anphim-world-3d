/**
 * world-landscape.js
 * The land around the campus as one continuous world. Every client district
 * (physical-topology.json, expansion.clientDistricts) sits in real terrain of
 * its own landscape: a valley among snow mountains, a canyon between mesas,
 * forest hills, a beach on the sea. The same shape runs on past the edge of
 * the campus ground into far mountains and the sea, so the map has no edge.
 *
 * createWorldLandform gives the terrain its shape and ground colours.
 * createWorldBackdrop draws the land beyond the campus ground, the sea and
 * the forests.
 */
import * as T from 'three';
import {mergeGeometries, mergeVertices} from './vendor/BufferGeometryUtils.js';
import {districtPlan, slotFrame} from './district-layout.js';
import {accessRoadAlignment, roadSegmentIndex} from './access-roads.js';
import {createSculptedLandforms} from './sculpted-landforms.js';
import {buildBackdropGrid} from './backdrop-grid.js';
import {getGhibliBarkMaterial, getGhibliPalmMaterial, getGhibliPalmBarkMaterial} from './ghibli-foliage.js';
import {getWorldEzTreeVariants, buildEzTreeVariant, EZ_TREE_STUDIO_SPECS, WORLD_TREE_LOD_BANDS} from './ez-tree-hybrid.js';
import {uniform} from 'three/tsl';
import {createOceanRiverWaterTSL, createWaterfallTSL, createHorizonPanoramaTSL} from './tsl-shaders/tsl-water.js';
import {attachSimpleWindTSL, attachWetRockTSL} from './tsl-shaders/tsl-nature.js';
import {idbPutBlob} from './terrain-cache.js';

const smooth = t => { t = Math.min(1, Math.max(0, t)); return t * t * (3 - 2 * t); };
const hash = (i, j) => {
  let h = Math.imul(i, 374761393) ^ Math.imul(j, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};
function noise(x, z) {
  const i = Math.floor(x), j = Math.floor(z), fx = x - i, fz = z - j, u = fx * fx * (3 - 2 * fx), v = fz * fz * (3 - 2 * fz);
  const a = hash(i, j), b = hash(i + 1, j), c = hash(i, j + 1), d = hash(i + 1, j + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function fbm(x, z, octaves = 3) {
  let sum = 0, amp = 0.5, total = 0;
  for (let o = 0; o < octaves; o++, x = x * 2.03 + 17.1, z = z * 2.03 - 9.7, amp *= 0.5) { sum += amp * noise(x, z); total += amp; }
  return sum / total;
}
function domainWarpFbm(x, z, strength = 0.45, octaves = 4) {
  const qx = fbm(x, z, 2) - 0.5;
  const qz = fbm(x + 5.2, z + 1.3, 2) - 0.5;
  return fbm(x + strength * qx, z + strength * qz, octaves);
}
function ridged(x, z, octaves = 4, rounding = 0) {
  let sum = 0, amp = 0.5, total = 0, prev = 1;
  for (let o = 0; o < octaves; o++, x = x * 2.07 + 31.3, z = z * 2.07 + 5.9, amp *= 0.5) {
    const d = 2 * noise(x, z) - 1, r = rounding ? Math.max(0, 1 - Math.hypot(d, rounding)) : 1 - Math.abs(d);
    const n = r * r * (0.42 + 0.58 * prev);
    sum += amp * n;
    prev = r;
    total += amp;
  }
  return sum / total;
}
// Inigo Quilez Analytic-Derivative Erosion FBM (zero-allocation inlined noised -> 4x faster on 353k+ vertices!)
function erodedFbm(x, z, octaves = 5, slopeDamp = 1.55) {
  let sum = 0, amp = 0.5, total = 0, dx = 0, dz = 0;
  let px = x, pz = z;
  for (let o = 0; o < octaves; o++) {
    const i = Math.floor(px), j = Math.floor(pz);
    const fx = px - i, fz = pz - j;
    const fx2 = fx * fx, fz2 = fz * fz;
    const u = fx2 * fx * (fx * (fx * 6 - 15) + 10);
    const v = fz2 * fz * (fz * (fz * 6 - 15) + 10);
    const du = 30 * fx2 * (fx * (fx - 2) + 1);
    const dv = 30 * fz2 * (fz * (fz - 2) + 1);
    const a = hash(i, j), b = hash(i + 1, j), c = hash(i, j + 1), d = hash(i + 1, j + 1);
    const k1 = b - a, k2 = c - a, k3 = a - b - c + d;
    dx += du * (k1 + k3 * v);
    dz += dv * (k2 + k3 * u);
    sum += amp * (a + k1 * u + k2 * v + k3 * u * v) / (1 + slopeDamp * (dx * dx + dz * dz));
    total += amp;
    const nx = (0.8 * px - 0.6 * pz) * 2.02 + 13.7;
    const nz = (0.6 * px + 0.8 * pz) * 2.02 - 9.3;
    px = nx; pz = nz;
    amp *= 0.5;
  }
  return sum / total;
}
const rectGap = (x, z, r) => {
  const dx = x < r[0] ? r[0] - x : (x > r[2] ? x - r[2] : 0);
  const dz = z < r[1] ? r[1] - z : (z > r[3] ? z - r[3] : 0);
  return Math.sqrt(dx * dx + dz * dz);
};

export const SEA_LEVEL = 0.18;

// The far land is drawn on a grid of about this size where it meets the campus ground.
const SEAM_STEP = 4;

/**
 * Where the campus ground (a fine grid over `rect` [x0, z0, x1, z1]) meets the far land (a coarse grid).
 * Within `band` of the border both take their height and their shading from one shared lattice of
 * SEAM_STEP, so a slope or a cliff crosses the border without teeth, a gap or a line of light.
 */
export function createSeam(height, rect, band = 14, precise = () => false) {
  const [x0, z0, x1, z1] = rect, nx = Math.round((x1 - x0) / SEAM_STEP), nz = Math.round((z1 - z0) / SEAM_STEP), sx = (x1 - x0) / nx, sz = (z1 - z0) / nz;
  const cache = new Map();
  const node = (i, j) => {
    const key = (i + 2048) * 8192 + j + 2048;
    let h = cache.get(key);
    if (h === undefined) cache.set(key, h = height(x0 + i * sx, z0 + j * sz));
    return h;
  };
  // Distance inside the border; negative outside it.
  const inside = (x, z) => Math.min(x - x0, x1 - x, z - z0, z1 - z);
  const cell = (x, z) => { const i = Math.floor((x - x0) / sx + 1e-6), j = Math.floor((z - z0) / sz + 1e-6); return [i, j, (x - x0) / sx - i, (z - z0) / sz - j]; };
  /** Height of the campus ground: `height` inside, the lattice on the border. */
  function heightAt(x, z) {
    const d = inside(x, z);
    if (d >= band || precise(x,z)) return height(x, z);
    const [i, j, u, v] = cell(x, z), coarse = (node(i, j) * (1 - u) + node(i + 1, j) * u) * (1 - v) + (node(i, j + 1) * (1 - u) + node(i + 1, j + 1) * u) * v, k = smooth(d / band);
    return k > 0 ? coarse + (height(x, z) - coarse) * k : coarse;
  }
  const slopeX = (i, j) => (node(i + 1, j) - node(i - 1, j)) / (2 * sx), slopeZ = (i, j) => (node(i, j + 1) - node(i, j - 1)) / (2 * sz);
  /** Turn the normals of a mesh towards the lattice's own as its vertices near the border, from either side. */
  function shade(position, normal) {
    for (let n = 0; n < position.count; n++) {
      const x = position.getX(n), z = position.getZ(n), w = 1 - smooth(Math.abs(inside(x, z)) / band);
      if(precise(x,z))continue;
      if (w <= 0) continue;
      const [i, j, u, v] = cell(x, z);
      const gx = (slopeX(i, j) * (1 - u) + slopeX(i + 1, j) * u) * (1 - v) + (slopeX(i, j + 1) * (1 - u) + slopeX(i + 1, j + 1) * u) * v;
      const gz = (slopeZ(i, j) * (1 - u) + slopeZ(i + 1, j) * u) * (1 - v) + (slopeZ(i, j + 1) * (1 - u) + slopeZ(i + 1, j + 1) * u) * v;
      const len = Math.hypot(gx, 1, gz), ax = normal.getX(n) * (1 - w) - gx / len * w, ay = normal.getY(n) * (1 - w) + w / len, az = normal.getZ(n) * (1 - w) - gz / len * w, l = Math.hypot(ax, ay, az) || 1;
      normal.setXYZ(n, ax / l, ay / l, az / l);
    }
    normal.needsUpdate = true;
  }
  const line = (lo, step, count) => Array.from({length: count + 1}, (_, k) => lo + step * k);
  return {height: heightAt, shade, precise, xs: line(x0, sx, nx), zs: line(z0, sz, nz)};
}

const SUN = [-0.476, 0.774, 0.417];

/**
 * Landscapes by the `landscape` id of a topology slot. `pad` is the ground inside the district,
 * `wild` the land around it, `rise(x, z)` its height above the plain, `rim` a ridge closing the
 * district in on the sides away from its gate (`closed`: on every side, the road comes in over a pass;
 * `back`: one hill behind its far end only),
 * `trees` what grows there.
 */
const LAND = {
  plain: {rise: () => 0, trees: ['round', 0.24, [0x58a04c, 0x6db553, 0x4d9244]]},
  meadow: {rise: (x, z) => 1 + 4 * fbm(x / 70, z / 70), trees: ['round', 0.30, [0x58a04c, 0x6db553, 0x4d9244]]},
  grassland: {pad: 0x9ccb6b, wild: 0x8fcc5f, rise: (x, z) => 1 + 6 * fbm(x / 85, z / 85), trees: ['round', 0.22, [0x5aa64a, 0x77b955]], blossom: 0.2},
  'flower-hills': {pad: 0xc9dd9c, wild: 0xb4d28a, rise: (x, z) => 1.5 + 11 * Math.pow(fbm(x / 34, z / 34, 2), 1.4), trees: ['round', 0.16, [0xf3a6c4, 0xf7c1d6, 0xe98bb2]]},
  'snow-mountain': {pad: 0xeef4f9, wild: 0xeef4f9, rise: (x, z, distant) => {
    const near = ridged(x / 72, z / 72, 3, 0.24) * 0.68 + erodedFbm(x / 58, z / 58, 4, 1.6) * 0.32;
    const ridge = distant ? T.MathUtils.lerp(near, ridged(x / 68, z / 68, 4, 0.22) * 0.62 + erodedFbm(x / 54, z / 54, 5, 1.8) * 0.38, distant) : near;
    return 2 + (8 + 52 * distant) * Math.pow(ridge, 1.12);
  }, trees: ['conifer', 0.28, [0x2f5d4a, 0x3b6b58, 0xdfeaf0]]},
  'film-set': {pad: 0x92bd69, wild: 0x78ae52, rise: (x, z) => 1 + 4.8 * erodedFbm(x / 52, z / 52, 4, 1.45), trees: ['conifer', 0.32, [0x2f7045, 0x3d8350]]},
  'pine-forest': {pad: 0x6a9f58, wild: 0x528a4c, rise: (x, z) => 4 + 17.5 * (erodedFbm(x / 56, z / 56, 5, 1.65) * 0.68 + ridged(x / 84, z / 84, 3, 0.28) * 0.32), trees: ['conifer', 0.44, [0x2e6140, 0x3a7049, 0x285538]]},
  'red-canyon': {pad: 0xd8ad82, wild: 0xc27d52, rise: (x, z, distant) => {
    const t = (5 + 30 * domainWarpFbm(x / 68, z / 68, 0.35, 3)) / 7;
    return T.MathUtils.lerp(2 + 3 * fbm(x / 68, z / 68), 7 * Math.max(0, t - 0.65), distant);
  }, trees: ['cactus', 0.044, [0x668646, 0x769450, 0x5a7840]]},
  'tropical-beach': {pad: 0xf0deb0, wild: 0x8ccb62, rise: (x, z) => 0.4 + 1.2 * fbm(x / 30, z / 30), trees: ['round', 0.18, [0x3fa05a, 0x4fb267]]},
  // Inigo Quilez eroded foothills rising into sharp dendritic alpine spines towards the horizon.
  highland: {wild: 0x5aa052, rise: (x, z) => {
    const eroded = erodedFbm(x / 108, z / 108, 5, 1.75);
    const peaks = ridged(x / 170, z / 170, 4, 0.16);
    return 4 + (24 * eroded + 28 * peaks * (0.42 + 0.58 * eroded)) * smooth((Math.hypot(x, z) - 165) / 250);
  }, trees: ['conifer', 0.38, [0x2f6b45, 0x3d7c4f]]},
  sea: {rise: () => -7}
};
// Beyond the campus ground: [landscape, x0, z0, x1, z1].
const FAR = [
  ['snow-mountain', -3000, -3000, -210, -190],
  ['pine-forest', -140, -3000, 140, -260],
  ['red-canyon', 210, -3000, 3000, -190],
  ['sea', 104, -90, 3000, 3000],
  ['highland', -3000, 270, 150, 3000],
  ['meadow', -40, 178, 92, 270],
  ['highland', -3000, -130, -270, 3000]
];
// The one island in the sea: open water stops at this rectangle, and the districts inside it are its land.
const ISLAND = [122, -66, 290, 98];
// Raised floor plateau for the east island (VistaX & 9KOLOR) so the whole island sits proudly above sea level.
const EAST_ISLAND_LIFT = 2.2;
function eastIslandLift(x, z) {
  if (x <= ISLAND[0] - 8 || x >= ISLAND[2] + 22 || z <= ISLAND[1] - 8 || z >= ISLAND[3] + 10) return 0;
  const wx = smooth((x - (ISLAND[0] - 6)) / 18) * (1 - smooth((x - (ISLAND[2] - 6)) / 24));
  const wz = smooth((z - (ISLAND[1] - 4)) / 20) * (1 - smooth((z - (ISLAND[3] - 12)) / 20));
  return EAST_ISLAND_LIFT * wx * wz;
}
// East of VistaX, give the headland a broad natural sandy cove slope tapering gracefully into turquoise shallows
// using a smooth elliptical falloff (ZERO rectangular L-shaped underwater shelf corners!).
function eastIslandShore(x, z, y) {
  const east = x - ISLAND[2];
  if (east <= -14 || east >= 64 || z <= -58 || z >= 54) return y;
  const rx = (east - 16) / 38;
  const rz = (z + 6) / 48;
  const ell = Math.hypot(rx, rz);
  const mask = 1 - smooth((ell - 0.55) / 0.55);
  if (mask <= 0.001) return y;
  const shore = 14 + 4.5 * Math.cos((z + 8) / 19) + 2.5 * Math.sin(z / 11);
  const slope = SEA_LEVEL + 4.2 * Math.tanh((shore - east) / 15.5);
  return T.MathUtils.lerp(y, slope, mask);
}
// The strait that keeps the island off the mainland, along its west and north shores: [x, z] points and half its width.
// Widened slightly (9.6m half-width) & deepened to -6.2m so boats/yachts cruise easily beneath the Campus–VistaX/9KOLOR bridge!
const STRAIT = {half: 9.6, points: [[112, 122], [106, 90], [104, 56], [106, 24], [104, -8], [107, -42], [120, -68], [150, -78], [200, -79], [250, -80], [300, -74]]};
const CAMPUS = [-66, -66, 66, 52];
const FLOWERS = [0xf3a6c4, 0xffe08a, 0xc9b8f5];
const BLOSSOM = [0xf7a9c9, 0xf48fb9, 0xfbc4da];
const STONE = [0xa89f8e, 0x938c7e, 0xb8ae9c, 0x868a89, 0x9f9685];
const RED_STONE = [0xb9633d, 0xd1824e, 0xe7a369, 0xc37348];
const lin = hex => new T.Color(hex);

/** `fine` is the rectangle [x0, z0, x1, z1] whose ground mesh is fine enough to carry small patterns. */
export function createWorldLandform(L, {riverZ = () => 1e9, fine = null} = {}) {
  const sculpted = createSculptedLandforms();
  const detail = (x, z) => fine ? smooth(Math.min(x - fine[0], fine[2] - x, z - fine[1], fine[3] - z) / 30) : 0;
  const plan = districtPlan(L), tpl = plan?.template;
  const beaches = [
    ...(plan?.landmarks || []),
    ...(plan?.slots || []).flatMap(s => s.landmarks || [])
  ].filter(m => m.kind === 'beach' && m.at).map(m => {
    const a = (m.turn || 0) * Math.PI / 180;
    const half = (m.width || 34) / 2;
    return { ...m, cosA: Math.cos(a), sinA: Math.sin(a), half, reach: half * 1.38 + 30 };
  });
  // Continuous sweeping South-East Campus golden beach belt (from the south river mouth, wrapping broadly around the beach cove & tapering smoothly up the East shore toward the bridge!)
  // Each control point: [worldX, worldZ, landwardSandDepth, seawardShallowReach]
  const SOUTH_BEACH_BELT = [
    [6, 145, 30.0, 12.0],
    [28, 142, 30.0, 13.0],
    [52, 132, 26.0, 15.0],
    [74, 110, 20.0, 16.0],
    [89, 89, 14.0, 13.0],
    [96, 70, 9.0, 10.0],
    [101, 52, 4.0, 6.0]
  ];
  // South-West sandy bay belt (broad, dreamy, silky-smooth golden beach mirroring the North beach across the river mouth!)
  const SOUTH_WEST_BEACH_BELT = [
    [22, 160, 20.0, 14.0],
    [46, 166, 25.0, 20.0],
    [59, 180, 26.0, 23.0],
    [68, 198, 26.0, 24.0],
    [78, 216, 24.0, 22.0],
    [92, 234, 18.0, 18.0],
    [106, 252, 10.0, 12.0]
  ];
  const _sbOut = {signed: 0, dist: 0, landW: 0, seaW: 0, t: 0, endFade: 0};
  function evalBeachBelt(pts, x, z, flipNormal, endFadeFn) {
    let bestD2 = Infinity, bestSigned = 0, bestLandW = 0, bestSeaW = 0, bestT = 0;
    const totalSegs = pts.length - 1;
    for (let i = 0; i < totalSegs; i++) {
      const a = pts[i], b = pts[i + 1];
      const dx = b[0] - a[0], dz = b[1] - a[1], l2 = dx * dx + dz * dz || 1;
      const t = T.MathUtils.clamp(((x - a[0]) * dx + (z - a[1]) * dz) / l2, 0, 1);
      const px = a[0] + dx * t, pz = a[1] + dz * t;
      const vx = x - px, vz = z - pz;
      const d2 = vx * vx + vz * vz;
      if (d2 < bestD2) {
        bestD2 = d2;
        const len = Math.sqrt(l2);
        const nx = flipNormal ? (dz / len) : (-dz / len);
        const nz = flipNormal ? (-dx / len) : (dx / len);
        bestSigned = vx * nx + vz * nz; // > 0 = seaward, < 0 = landward
        bestLandW = a[2] + (b[2] - a[2]) * t;
        bestSeaW = a[3] + (b[3] - a[3]) * t;
        bestT = (i + t) / totalSegs;
      }
    }
    const dist = Math.sqrt(bestD2);
    const endFade = endFadeFn(bestT, x, z);
    if (endFade <= 0 || dist > Math.max(bestLandW, bestSeaW) + 14) return null;
    return { signed: bestSigned, dist, landW: bestLandW, seaW: bestSeaW, t: bestT, endFade };
  }
  function southBeachBeltInfo(x, z) {
    if (x < -18 || x > 136 || z < 38 || z > 272) return null;
    const north = z <= 185
      ? evalBeachBelt(SOUTH_BEACH_BELT, x, z, false, (t, wx) => (1 - smooth((t - 0.80) / 0.20)) * smooth((wx + 8) / 22))
      : null;
    const south = z >= 134
      ? evalBeachBelt(SOUTH_WEST_BEACH_BELT, x, z, true, (t, wx) => (1 - smooth((t - 0.82) / 0.18)) * smooth((wx + 4) / 26))
      : null;
    const pick = (north && south) ? (north.dist <= south.dist ? north : south) : (north || south);
    if (!pick) return null;
    _sbOut.signed = pick.signed; _sbOut.dist = pick.dist; _sbOut.landW = pick.landW;
    _sbOut.seaW = pick.seaW; _sbOut.t = pick.t; _sbOut.endFade = pick.endFade;
    return _sbOut;
  }
  const slots = (plan?.slots || []).map(slot => {
    const f = slotFrame(slot, tpl), [cx, cz] = f.center, [hx, hz] = f.halfExtent;
    const land = LAND[slot.landscape] ? slot.landscape : 'meadow';
    const occupied = Boolean(slot.clientId);
    // `core` is how far a point lies outside the district's land (the strip along its road), `pad` the same for its level ground.
    return {land, named: !!LAND[slot.landscape], occupied, gate: slot.gateXZ, core: f.gap, gap: f.gap, pad: (x,z) => Math.max(0,f.gap(x,z)-4), box: [cx-hx-4,cz-hz-4,cx+hx+4,cz+hz+4], y:f.y, height:f.height, tier:slot.road?.tierRise||0};
  });
  const anchors = [{land: 'plain', rect: CAMPUS}, ...slots.filter(s => s.occupied), ...FAR.map(([land, ...rect]) => ({land, rect}))];
  // How far a point is from open sea: inside the island's rectangle the sea is as far as the nearest side.
  const seaGap = (x, z) => Math.max(rectGap(x, z, anchors[seaAnchor].rect), Math.min(x - ISLAND[0], ISLAND[2] - x, z - ISLAND[1], ISLAND[3] - z));
  // Water on the land. A lagoon is a basin below the water line, with a shore that is not an ellipse.
  // A stream is the same cut along a line of points, narrowing from its mouth (the first point) to its source.
  const waters = (plan?.waters || []).map(w => w.points
    ? {points: w.points, half: w.width / 2, taper: w.taper ?? 1, box: [Math.min(...w.points.map(p => p[0])) - w.width * 3.5, Math.min(...w.points.map(p => p[1])) - w.width * 3.5, Math.max(...w.points.map(p => p[0])) + w.width * 3.5, Math.max(...w.points.map(p => p[1])) + w.width * 3.5]}
    : {x: w.center[0], z: w.center[1], rx: w.radii[0], rz: w.radii[1]});
  const basin = (x, z, w) => {
    if (!w.points) return Math.hypot((x - w.x) / w.rx, (z - w.z) / w.rz) + 0.5 * (fbm(x / 17 + 11, z / 17 + 23, 2) - 0.5);
    if (x < w.box[0] || z < w.box[1] || x > w.box[2] || z > w.box[3]) return 9;
    let q = 9;
    for (let i = 0, n = w.points.length - 1; i < n; i++) {
      const [ax, az] = w.points[i], [bx, bz] = w.points[i + 1], dx = bx - ax, dz = bz - az, t = T.MathUtils.clamp(((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz), 0, 1);
      q = Math.min(q, Math.hypot(x - ax - t * dx, z - az - t * dz) / (w.half * (1 + (w.taper - 1) * (i + t) / n)));
    }
    return q + 0.3 * (fbm(x / 9 + 5, z / 9 + 17, 2) - 0.5);
  };
  // Roads that climb: points given as [x, z, y] set the grade the ground is cut to.
  const grades = [], lanes = [], decks = [];
  for (const road of plan?.accessRoads || []) {
    // Deck height follows the full physical slab, not the small grading samples.
    for (const [a,b] of road.bridges || []) decks.push({a: road.points[a], b: road.points[b], half: road.width / 2 + (tpl?.sidewalkWidth || 2) + 0.4});
    for (const segment of accessRoadAlignment(road).segments) {
      const {a,b} = segment;
      lanes.push({a, b, half: road.width / 2 + (tpl?.sidewalkWidth || 2) + 0.6});
      // Leave the channel's ground intact; a bridge carries the road over it.
      if (!segment.bridge && a[2] != null && b[2] != null) grades.push({...segment, half: road.width / 2 + (tpl?.sidewalkWidth || 2) + 0.6});
    }
  }
  // A roundabout is level ground, wide enough for its ring of road.
  for (const r of plan?.roundabouts || []) {
    const c = [...r.center, r.y];
    lanes.push({a: c, b: c, half: r.radius + 2});
    grades.push({a: c, b: c, first: 1, half: r.radius + 1.5});
  }
  const nearbyGrades = roadSegmentIndex(grades, 26);
  const nearbyLanes = roadSegmentIndex(lanes, 26);
  const roadGap = (x,z) => {
    let gap = Infinity;
    for (const g of nearbyLanes(x,z)) {
      const dx=g.b[0]-g.a[0], dz=g.b[1]-g.a[1];
      const t=T.MathUtils.clamp(((x-g.a[0])*dx+(z-g.a[1])*dz)/(dx*dx+dz*dz||1),0,1);
      gap=Math.min(gap,Math.hypot(x-g.a[0]-t*dx,z-g.a[1]-t*dz)-g.half);
    }
    return gap;
  };

  const beds = [], near = new Float64Array(slots.length), weights = new Float64Array(anchors.length), seaAnchor = anchors.findIndex(a => a.land === 'sea');
  /** Share of each anchor at a point; returns the index of the strongest. */
  function blend(x, z) {
    // Borders between landscapes wander instead of following the straight sides of the plots.
    const wx = x + 140 * (fbm(x / 130 + 3.1, z / 130, 2) - 0.5), wz = z + 140 * (fbm(x / 130, z / 130 + 7.7, 2) - 0.5);
    let total = 0, best = 0;
    for (let k = 0; k < anchors.length; k++) {
      const a = anchors[k], d = (k === seaAnchor ? seaGap(wx, wz) : a.gap ? a.gap(wx, wz) : rectGap(wx, wz, a.rect)) + 9;
      let w = 1 / (d * d * d * d);
      // Prevent red-canyon (±70m domain warp) from bleeding west across reserve E2 into the Film Studio hillside.
      if (a.land === 'red-canyon') w *= smooth((x - 56) / 22);
      weights[k] = w;
      total += w;
      if (w > weights[best]) best = k;
    }
    for (let k = 0; k < anchors.length; k++) weights[k] /= total;
    return best;
  }
  // The level ground of a district runs a little past its plot, by a different amount all round, so no valley is a rectangle.
  const edge = (x, z) => 11 * fbm(x / 21 + 5, z / 21 + 9, 2);

  /** Height of the land once the landscapes are added to the ground `y` the terrain already has. */
  function shape(x, z, y) {
    const open = smooth((rectGap(x, z, CAMPUS) - 4) / 22);
    if (open > 0) {
      // Leave the Studio grid and its shared seam at their original heights.
      const y0 = y, distant = fine ? smooth((rectGap(x, z, fine) - 16) / 45) : 0;
      blend(x, z);
      // Hills stand back from the river, which keeps a flat valley; the sea bed does not, so the river runs out into open water.
      let hills = 0, deep = 0;
      for (let k = 0; k < anchors.length; k++) {
        if (weights[k] <= 0.01) continue;
        const rise = weights[k] * LAND[anchors[k].land].rise(x, z, distant);
        if (rise > 0) hills += rise; else deep += rise;
      }
      const valleyOpen = Math.max(smooth((Math.abs(z - riverZ(x)) - 9) / 60), 1 - smooth((x + 545) / 68));
      y += open * (hills * (1 + 1.5 * smooth((Math.hypot(x, z) - 260) / 380)) * valleyOpen + deep);
      // Geomorphologically accurate Western Highland Lake (y = 18m) -> Horseshoe Waterfall Cliff -> Lower Plunge Basin (y = 0.18m)!
      // Sculpted directly into real world-land (refined to ~3m grid via landformDetail -> zero jagged edges or patched meshes!)
      if (x < -420 && x > -780) {
        const wfCenterZ = riverZ(-540);
        const rz = z - wfCenterZ;
        const dzHead = Math.abs(rz);
        // Horseshoe waterfall brink: center recessed west (-552), two curved rock wings projecting east (-531), clamped cleanly past |rz|>34!
        const crz = Math.min(dzHead, 34.0);
        const brinkX = -552.0 + 0.0185 * crz * crz + 2.6 * Math.sin(rz * 0.12 + 0.5);
        const zoneMask = smooth((-420 - x) / 48) * (1 - smooth((-730 - x) / 50)) * (1 - smooth((dzHead - 105) / 75));
        if (zoneMask > 0) {
          // 1. Upper Highland Lake Plateau (x < brinkX, water level = 18.0m) nestled inside surrounding 26-42m green hills
          const plateauStep = 1 - smooth((x - brinkX) / 11.5); // crisp ~11m rock cliff drop at horseshoe brink!
          const lakeShapeNoise = (fbm(x / 36 + 4.1, z / 36 - 2.3, 2) - 0.5) * 0.28;
          const lakeDist = Math.hypot((x + 622) / 74.0, rz / 62.0) + lakeShapeNoise;
          const inUpperLake = 1 - smooth((lakeDist - 0.84) / 0.34);
          // Spillway channel connecting the upper lake cleanly across the horseshoe waterfall brink (|rz| < 32)
          const spillChannel = (1 - smooth((dzHead - 27.0) / 9.0)) * smooth((x + 625) / 22.0) * (1 - smooth((x - (brinkX + 2.0)) / 6.0));
          const upperWaterMask = Math.max(inUpperLake, spillChannel);

          // Surrounding hills framing the highland lake (24m..42m) vs submerged lakebed (13.2m) & brink lip (16.8m -> 1.2m water depth over brink!)
          const surroundingHills = 22.5 + 16.0 * smooth((lakeDist - 0.88) / 0.50) + 9.0 * fbm(x / 58 + 1.3, z / 58 - 2.9, 3);
          const lakeBedY = T.MathUtils.lerp(13.2, 16.80, smooth((x - (brinkX - 18.0)) / 18.0));
          let upperY = T.MathUtils.lerp(surroundingHills, lakeBedY, upperWaterMask);

          // Two small natural mossy rock islets perched on the waterfall brink + two scenic shallow islets in the upper lake (like real Iguazu!)
          const islA = 1 - smooth((Math.hypot((x - (brinkX - 3.5)) / 5.5, (rz + 11.5) / 4.2) - 0.5) / 0.65);
          const islB = 1 - smooth((Math.hypot((x - (brinkX - 4.0)) / 5.5, (rz - 13.5) / 4.4) - 0.5) / 0.65);
          const lakeIsl1 = 1 - smooth((Math.hypot((x + 615) / 14.0, (rz + 22) / 11.0) - 0.55) / 0.55);
          const lakeIsl2 = 1 - smooth((Math.hypot((x + 648) / 12.0, (rz - 18) / 10.0) - 0.55) / 0.55);
          if (islA > 0) upperY = Math.max(upperY, T.MathUtils.lerp(upperY, 19.5, islA));
          if (islB > 0) upperY = Math.max(upperY, T.MathUtils.lerp(upperY, 19.7, islB));
          if (lakeIsl1 > 0) upperY = Math.max(upperY, T.MathUtils.lerp(upperY, 19.4, lakeIsl1));
          if (lakeIsl2 > 0) upperY = Math.max(upperY, T.MathUtils.lerp(upperY, 19.2, lakeIsl2));

          // 2. Lower Plunge Basin & Gorge Banks (x > brinkX) smoothly rising into lush river valley hillsides
          const lowerBanks = 1.6 + 16.5 * smooth((dzHead - 32.0) / 44.0) + 5.5 * fbm(x / 46, z / 46, 2);
          const targetY = T.MathUtils.lerp(lowerBanks, upperY, plateauStep);
          y = T.MathUtils.lerp(y, targetY, zoneMask);
        }
      }
      y = sculpted.height(x,z,y);
      y += eastIslandLift(x, z);
      // Preserve the existing working pads, not an inflated wall around them.
      const e = edge(x, z);
      let wild = 1, level = 0, share = 0;
      for (let i = 0; i < slots.length; i++) {
        const d = slots[i].pad(x, z);
        // An irregular grassy shoulder, a steeper rock face, then a lower
        // planted shelf: not the same broad, inflated slope around every plot.
        const rim = d - 2 - e*.4;
        const tier=slots[i].tier, wideBlend=(!slots[i].occupied && !slots[i].named) || slots[i].land==='red-canyon';
        const limit=tier?38:(wideBlend?28:16);
        // Blend hillside districts smoothly into the natural surrounding hills without carving a rectangular cliff wall or harsh stair moat.
        near[i] = d < limit ? (tier?smooth((d-4-e*.55)/30):(wideBlend?smooth((d-1-e*.35)/22):smooth(rim/10))) : 1;
        if (d >= limit) continue;
        // The nearer a district, the more its level counts: on its own ground it is the only one, whatever lies next door.
        const w = (1 - near[i]) / (d * d + 9);
        wild *= near[i];
        const baseTarget = slots[i].height(x, z);
        const drops = tier ? 2.2 * tier * smooth((d - 4) / 52) : 0;
        // Never dip below the natural surrounding hill y (prevents a bowl/trench between the summit road and the HOLLYWOOD ridge behind it).
        const targetH = y >= baseTarget
          ? baseTarget
          : Math.max(tier ? slots[i].y : -Infinity, Math.max(y, baseTarget - drops));
        level += w * targetH;
        share += w;
      }
      if (share > 0) y = wild * y + (1 - wild) * level / share;
      // Natural horizontal Mount Lee hillside bench for the HOLLYWOOD sign (x: -78..-30, z: -338..-336):
      // applied AFTER district-pad blending (strictly north of Film Studio pad z < -313) so all 9 letters H-O-L-L-Y-W-O-O-D
      // sit horizontally across a natural ~41.8m Mount Lee ridge with a lush crest behind (-Z) and smooth front slope to Film Studio (+Z)!
      if (x > -108 && x < -2 && z > -374 && z < -313) {
        const signXMask = 1 - smooth((Math.abs(x + 54) - 27) / 24);
        const dzBench = z + 337; // 0 = sign line, < 0 = behind crest, > 0 = front slope toward Film Studio (pad starts at z >= -312)
        const signZMask = dzBench < 0
          ? 1 - smooth((-dzBench - 7) / 26)
          : 1 - smooth((dzBench - 6) / 18);
        const signMask = signXMask * signZMask;
        if (signMask > 0) {
          const gentleWave = 0.40 * Math.sin((x + 54) * 0.085) + 0.20 * Math.cos((x + 54) * 0.16);
          const zSlope = dzBench < 0
            ? 4.2 * smooth(-dzBench / 18)   // soft green Mount Lee backdrop crest behind the letters
            : -6.2 * smooth(dzBench / 20);  // smooth grassy front slope meeting Film Studio pad (~35.2m) naturally
          const benchY = 41.8 + gentleWave + zSlope;
          y = T.MathUtils.lerp(y, benchY, signMask);
        }
      }
      // Smooth the former lagoon meadow between Inverse and Clevergroup into a gentle rolling green lawn (no sudden rocky hump!)
      if (x > -136 && x < -78 && z > 8 && z < 46) {
        const gDist = Math.hypot((x + 108) / 22, (z - 27) / 14);
        if (gDist < 1.35) y = T.MathUtils.lerp(y, Math.min(y, 2.15), 1 - smooth((gDist - 0.55) / 0.8));
      }
      if (x > 60 && x < 344 && z > -124 && z < 166) {
        let dSq = Infinity;
        for (let i = 0; i < STRAIT.points.length - 1; i++) {
          const [ax, az] = STRAIT.points[i], [bx, bz] = STRAIT.points[i + 1], dx = bx - ax, dz = bz - az, t = T.MathUtils.clamp(((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz), 0, 1);
          const rx = x - ax - t * dx, rz = z - az - t * dz;
          const sq = rx * rx + rz * rz;
          if (sq < dSq) dSq = sq;
        }
        const d = Math.sqrt(dSq);
        if (d < 44) y += (Math.min(y, -6.2) - y) * (1 - smooth((d - STRAIT.half - 4.2 * (fbm(x / 23 + 31, z / 23 + 3, 2) - 0.5)) / 10.5));
      }
      for (const w of waters) {
        const q = basin(x, z, w);
        // A stream runs in a shallow valley of its own, so it never cuts a trench through a hill.
        if (w.points && q < 6) y += (Math.min(y, 1.3) - y) * (1 - smooth((q - 1.4) / 4.6)) * 0.85;
        if (q < 1.45) y += (Math.min(y, -1.3) - y) * (1 - smooth((q - 0.72) / 0.5)) + (0.9 - y) * (1 - smooth(Math.abs(q - 1.22) / 0.45)) * 0.8;
      }
      y = eastIslandShore(x, z, y);
      // Sculpt each authored beach smoothly along the natural coastline contour (ZERO sharp kinks or boxy sand shelves!):
      // Long ultra-smooth longitudinal feather so the beach melts seamlessly into the island's natural curve at both ends.
      for (const beach of beaches) {
        const dx = x - beach.at[0], dz = z - beach.at[1];
        if (Math.abs(dx) > beach.reach || Math.abs(dz) > beach.reach) continue;
        const u = dx * beach.cosA - dz * beach.sinA, v0 = dx * beach.sinA + dz * beach.cosA;
        const half = beach.half;
        const uNorm = Math.abs(u) / Math.max(half, 1);
        if (uNorm >= 1.38) continue;
        const arcDepth = half >= 38 ? 5.8 : 3.6;
        // Soft cosine-like coastal arc that blends gently into surrounding shore with zero inflection kink
        const clampedU = Math.min(1, uNorm);
        const coveCurve = arcDepth * Math.cos(clampedU * Math.PI * 0.5);
        // Ultra-smooth bell curve along the shore (full strength in belly, gradual zero-derivative feather out to 1.38*half!)
        const along = smooth((1.38 - uNorm) / 0.82);
        const taper = Math.pow(along, 0.72);
        const v = v0 + coveCurve;
        const backEdge = -7.6 * (0.40 + 0.60 * taper);
        const rampStart = backEdge - 11.5;
        const shoreEdge = 4.6 * (0.35 + 0.65 * taper);
        const across = smooth((v - rampStart) / 10.5) * (1 - smooth((v - (shoreEdge + 16.0)) / 12.5));
        const w = along * across;
        if (w <= 0) continue;
        let targetY;
        if (v < backEdge) {
          const t = smooth((v - rampStart) / Math.max(1, backEdge - rampStart));
          targetY = T.MathUtils.lerp(y, 1.55, t);
        } else if (v < shoreEdge) {
          const t = (v - backEdge) / Math.max(1, shoreEdge - backEdge);
          targetY = 1.55 - 1.25 * (t * 0.68 + t * t * 0.32);
        } else {
          const t = smooth((v - shoreEdge) / 18.0);
          targetY = 0.30 - 2.25 * t;
        }
        y = T.MathUtils.lerp(y, targetY, w);
      }
      // Continuous broad South-East Campus sandy beach belt (smoothly joins river mouth -> south beach -> eastern shore up toward bridge!)
      // Smoothly yields inside the river-mouth corridor (`riverClear`) so north & south beach belts NEVER pinch or seam across the estuary!
      {
        const sb = southBeachBeltInfo(x, z);
        if (sb) {
          const rDist = Math.abs(z - riverZ(x));
          const riverClear = smooth((rDist - 7.5) / 16.0);
          const s = sb.signed; // < 0 landward, 0 = upper waterline crest, > 0 seaward
          const landEdge = -sb.landW;
          const rampOuter = landEdge - 10.0;
          const shoreEdge = 4.2;
          const across = smooth((s - rampOuter) / 9.5) * (1 - smooth((s - (shoreEdge + sb.seaW)) / 10.0));
          const w = sb.endFade * across * riverClear;
          if (w > 0) {
            let targetY;
            if (s < landEdge) {
              targetY = T.MathUtils.lerp(y, 1.52, smooth((s - rampOuter) / Math.max(1, landEdge - rampOuter)));
            } else if (s < shoreEdge) {
              const t = (s - landEdge) / Math.max(1, shoreEdge - landEdge);
              targetY = 1.52 - 1.24 * (t * 0.68 + t * t * 0.32);
            } else {
              const t = smooth((s - shoreEdge) / Math.max(6, sb.seaW));
              targetY = 0.28 - 2.25 * t;
            }
            y = T.MathUtils.lerp(y, targetY, w);
          }
        }
      }
      // Beside the campus the ground stays as the campus has it; the landscapes take over within a few metres.
      y = y0 + (y - y0) * smooth(open * 8);
    }
    // The road bed: the grade of the nearest stretch of road, passing smoothly from one stretch to the next.
    let cut = 0, nearest = Infinity;
    beds.length = 0;
    for (const g of nearbyGrades(x,z)) {
      const dx = g.b[0] - g.a[0], dz = g.b[1] - g.a[1], raw = ((x - g.a[0]) * dx + (z - g.a[1]) * dz) / (dx * dx + dz * dz || 1), t = T.MathUtils.clamp(raw, 0, 1);
      const d = Math.hypot(x - g.a[0] - t * dx, z - g.a[1] - t * dz);
      if (d > g.half + 10) continue;
      // Where the road goes on over a bridge the bank ends with the road, so the water passes under the span.
      const past = Math.max(0,
        g.bankA ? -(x-g.bankA[0])*g.bankA[2]-(z-g.bankA[1])*g.bankA[3] : 0,
        g.bankB ? (x-g.bankB[0])*g.bankB[2]+(z-g.bankB[1])*g.bankB[3] : 0);
      const bank = 1 - smooth(past / 2.5);
      if (!bank) continue;
      cut = Math.max(cut, (1 - smooth((d - g.half) / 10)) * (g.first < 1 ? smooth(g.first * 1.6) : 1) * bank);
      nearest = Math.min(nearest, d);
      beds.push(d, g.a[2] + (g.b[2] - g.a[2]) * t);
    }
    if (!cut) return y;
    let level = 0, total = 0;
    for (let i = 0; i < beds.length; i += 2) {
      const k = Math.exp((nearest - beds[i]) / 1.5);
      level += k * beds[i + 1];
      total += k;
    }
    const bedY = level / total;
    // A district's own ground is level right up to its gate: the road bed stops only at a same-level gate approach,
    // NEVER letting a lower neighboring plot's side flank bite into a passing hillside highway's sidewalk!
    for (const s of slots) {
      if (Math.abs(bedY - s.y) > 0.9) continue;
      if (s.gate && Math.hypot(x - s.gate[0], z - s.gate[1]) > 14) continue;
      const d = s.core(x, z);
      if (d < 4) cut *= smooth(d / 4);
    }
    if (!cut) return y;
    return y + (bedY - y) * cut;
  }

  const isSea = (x, z) => seaGap(x, z) < 40 || waters.some(w => basin(x, z, w) < 1.3);
  // Only open ocean & natural lagoons create coastal sandy beaches — freshwater forest streams keep lush green grassy banks!
  const coastInfluence = (x, z) => waters.reduce(
    (m, w) => w.points ? m : Math.max(m, 1 - smooth((basin(x, z, w) - 1.10) / 0.28)),
    1 - smooth((seaGap(x, z) - 15) / 14)
  );
  const sandCover = (x, z, depth, coast) => {
    if (depth <= -1.05 || coast === 0) return 0;
    const fringe = 0.22 * (noise(x * 0.08, z * 0.08) - 0.5);
    return (1 - smooth((-depth - 0.18 - fringe) / 0.78)) * coast;
  };
  const onAuthoredBeach = (x, z, padU = 2, minV = -9.5, maxV = 22) => {
    const sb = southBeachBeltInfo(x, z);
    if (sb && sb.endFade > 0.15 && sb.signed >= -(sb.landW + 1.5) && sb.signed <= sb.seaW + 4) return true;
    return beaches.some(beach => {
      const dx = x - beach.at[0], dz = z - beach.at[1], a = (beach.turn || 0) * Math.PI / 180;
      const u = dx * Math.cos(a) - dz * Math.sin(a), v0 = dx * Math.sin(a) + dz * Math.cos(a);
      const half = (beach.width || 34) / 2;
      if (Math.abs(u) > half + padU) return false;
      const uNorm = Math.min(1, Math.abs(u) / Math.max(half, 1));
      const arcDepth = half >= 38 ? 5.8 : 3.6;
      const v = v0 + arcDepth * Math.cos(uNorm * Math.PI * 0.5);
      return v >= minV && v <= maxV;
    });
  };
  const onBeach = (x, z, y) => onAuthoredBeach(x, z, 3, -10.5, 22) || (y < SEA_LEVEL + 1.15 && coastInfluence(x, z) > 0.45) || sandCover(x, z, SEA_LEVEL - y, coastInfluence(x, z)) >= 0.40;
  /** Height of the bridge deck over a point, or null where no bridge passes. */
  function deck(x, z) {
    for (const g of decks) {
      const dx = g.b[0] - g.a[0], dz = g.b[1] - g.a[1], t = ((x - g.a[0]) * dx + (z - g.a[1]) * dz) / (dx * dx + dz * dz || 1);
      // The asphalt is tessellated at ~0.32 m. Support its samples slightly
      // beyond each slab end, so a triangle straddling the end cannot dip through
      // the concrete. This extends only the height field, not the slab or bank.
      const overlap = 0.8 / Math.hypot(dx,dz);
      if (t < -overlap || t > 1 + overlap || Math.hypot(x - g.a[0] - t * dx, z - g.a[1] - t * dz) > g.half) continue;
      return g.a[2] + (g.b[2] - g.a[2]) * t;
    }
    return null;
  }

  /**
   * Paint each vertex from its height and surface normal. `col` holds multipliers of the grass
   * colour `base` and is updated in place.
   */
  function paint(pos, col, normal, base) {
    const n = pos.length / 3, c = new T.Color(), t = new T.Color(), s1 = new T.Color(), b = lin(base);
    const geologyPaint = {canyon: 0, snow: 0};
    const colour = Object.fromEntries(Object.entries(LAND).map(([k, v]) => [k, {pad: v.pad != null ? lin(v.pad) : null, wild: v.wild != null ? lin(v.wild) : null}]));
    const rock = lin(0x758e9c), snow = lin(0xf1f8ff), ice = lin(0x94c6d8), sand = lin(0xf3e2b4), seabed = lin(0xd9cf9c), abyss = lin(0x14508f), cliff = lin(0x9d8a72), clay = lin(0x8e4228), sandstone = lin(0xbe7446), gold = lin(0xd8d27a), mesaTop = lin(0xd6a675);
    const filmSunCol = lin(0x88b856), filmSlopeCol = lin(0x528240), moistWetCol = lin(0x4b8944), moistDryCol = lin(0xa2c45e);
    const applySnow = (into, frost, slope, drift) => into.copy(snow).lerp(ice, frost).lerp(rock, smooth((slope - 0.88 + drift * 0.22) / 0.85) * 0.72);
    for (let i = 0; i < n; i++) {
      const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2];
      const open = smooth(rectGap(x, z, CAMPUS) / 22);
      if (open <= 0) continue;
      const nx = normal[i * 3], ny = normal[i * 3 + 1], nz = normal[i * 3 + 2], slope = Math.sqrt(nx * nx + nz * nz) / Math.max(ny, 0.05);
      const lit = nx * SUN[0] + ny * SUN[1] + nz * SUN[2];
      const drift = fbm(x / 42, z / 42, 2) - 0.5;
      const frost = smooth((0.65 - lit) / 0.65) * 0.38;
      blend(x, z);
      c.setRGB(0, 0, 0);
      let cover = 0;
      let moistureVal = -1;
      for (let k = 0; k < anchors.length; k++) {
        const w = weights[k];
        if (w < 0.01) continue;
        const a = anchors[k], name = a.land, set = colour[name];
        const inside = a.pad && a.named && a.occupied ? 1 - smooth(a.core(x, z) / 9) : 0;
        if (!set.wild && !(set.pad && inside)) continue;
        t.copy(set.wild || set.pad);
        if (name === 'snow-mountain') applySnow(t, frost, slope, drift);
        else if (name === 'red-canyon') {
          // Organic sun-weathered Utah sandstone (ZERO periodic horizontal zebra rings!)
          const weather = fbm(x / 36 + 11.4, z / 36 - 8.2, 3);
          const sunWarm = smooth((lit - 0.18) / 0.72);
          t.lerp(mesaTop, smooth((y - 10) / 16) * (1 - smooth((slope - 0.35) / 0.45)));
          t.lerp(s1.copy(clay).lerp(sandstone, 0.25 + 0.55 * weather * (0.65 + 0.35 * sunWarm)), smooth((slope - 0.28) / 0.75) * 0.78);
        } else if (name === 'flower-hills') {
          // Smooth sunlit spring meadow on 9KOLOR hills (real 3D terraced flower beds sit on top — no coarse jagged vertex stripes!).
          t.multiplyScalar(0.95 + 0.12 * fbm(x / 34 + 40, z / 34, 2));
        } else if (name === 'grassland') t.lerp(gold, smooth((fbm(x / 32, z / 32 + 60, 2) - 0.58) / 0.18) * 0.24);
        else if (name === 'pine-forest') t.multiplyScalar(0.86 + 0.28 * fbm(x / 20, z / 20, 2));
        else if (name === 'highland') {
          if (slope > 0.95) t.lerp(cliff, smooth((slope - 0.95) / 0.4));
          if (y > 104) t.lerp(snow, smooth((y - 104) / 14));
        }
        // Exposed mineral strata on steep banks; level lawns & Hollywood Hills / E2 hillside stay green.
        const inFilmHills = (x > -138 && x < 75 && z < -145 && z > -430) || (x > -55 && x < 65 && z <= -70 && z >= -155);
        if (name !== 'snow-mountain' && name !== 'red-canyon' && name !== 'sea' && name !== 'film-set' && !inFilmHills) {
          const strata = 0.5 + 0.5*Math.sin(y*1.15 + drift*2.8);
          t.lerp(s1.copy(cliff).lerp(sandstone,0.22+0.22*strata), smooth((slope-0.45)/0.8)*0.78);
        } else if (name === 'film-set' || inFilmHills) {
          // Natural sunlit ridge warmth + cool lush valley depth on Hollywood Hills.
          const ridgeSun = smooth((lit - 0.22) / 0.65);
          const hollowShade = (1 - smooth((y - 8) / 26)) * (1 - ridgeSun) * 0.14;
          t.multiplyScalar(0.91 + 0.15 * ridgeSun - hollowShade);
          t.lerp(filmSunCol, ridgeSun * smooth((y - 14) / 24) * 0.18);
          t.lerp(filmSlopeCol, smooth((slope - 0.82) / 0.9) * 0.34);
        }
        // Independent moisture biome field (CK42BB procedural-landscapes): lush emerald in moist hollows, warm golden-olive on sun-exposed crests.
        if (name === 'meadow' || name === 'highland' || name === 'pine-forest' || name === 'grassland' || name === 'film-set' || name === 'flower-hills') {
          if (moistureVal < 0) moistureVal = fbm(x / 88 + 19.3, z / 88 - 27.1, 3);
          const moisture = moistureVal;
          const hillSun = smooth((lit - 0.25) / 0.65);
          t.multiplyScalar(0.92 + 0.12 * hillSun);
          t.lerp(moistWetCol, smooth((moisture - 0.56) / 0.28) * 0.22);
          t.lerp(moistDryCol, smooth((0.44 - moisture) / 0.28) * hillSun * 0.18);
        }
        if (set.pad && inside) t.lerp(set.pad, inside);
        c.r += w * t.r; c.g += w * t.g; c.b += w * t.b;
        cover += w;
      }
      if (cover > 0) c.multiplyScalar(1 / cover);
      // Blend named tropical-beach districts (e.g. Clevergroup) organically into surrounding grass with wavy noise warp & stop before mountain slopes!
      for (const s of slots) {
        if (s.land === 'tropical-beach' && s.named) {
          const fringe = 5.5 * (noise(x * 0.048, z * 0.048) - 0.5) + 2.5 * (noise(x * 0.12, z * 0.12) - 0.5);
          const slopeStop = 1 - smooth((y - 1.55) / 0.85);
          const beach = (1 - smooth((s.core(x, z) + 2.0 + fringe) / 13.5)) * slopeStop;
          if (beach > 0) {
            if (!cover) c.copy(b);
            c.lerp(colour['tropical-beach'].pad, beach);
            cover = Math.max(cover, beach);
          }
        } else if (!s.named && s.y <= 2.0) {
          // Unopened plain reserves (like E2 north of HQ) keep clean natural meadow green without red-canyon bleed.
          const plainKeep = 1 - smooth((s.core(x, z) - 2) / 14);
          if (plainKeep > 0) {
            if (!cover) c.copy(b);
            c.lerp(colour.grassland.wild, plainKeep);
            cover = Math.max(cover, plainKeep);
          }
        }
      }
      const geology = sculpted.biome(x,z,geologyPaint), face = smooth((slope-.4)/.7);
      if (geology && geology !== 'snow-mountain' && geology !== 'film-set' && geology !== 'red-canyon' && geology !== 'flower-hills' && geology !== 'grassland' && face > 0) {
        // Coastal geology may have no paintable biome beneath it. Blend its
        // exposed strata from the base lawn, never the black accumulator.
        if (!cover) c.copy(b);
        c.lerp(s1.copy(cliff).lerp(sandstone,.12),face*.92);
        cover = 1;
      }
      if (geologyPaint.canyon > 0) {
        if (!cover) c.copy(b);
        // Natural weathered sandstone cliff faces + warm plateau tabletop (NO periodic sin(y) zebra cake stripes!)
        const weather = fbm(x / 28 + 5.7, z / 28 + 13.1, 3);
        const sunWarm = smooth((lit - 0.15) / 0.75);
        c.lerp(t.copy(mesaTop).lerp(s1.copy(clay).lerp(sandstone, 0.22 + 0.52 * weather + 0.18 * sunWarm), face), geologyPaint.canyon);
        cover = Math.max(cover, geologyPaint.canyon);
      }
      if (geologyPaint.snow > 0) {
        if (!cover) c.copy(b);
        c.lerp(applySnow(t, frost, slope, drift), geologyPaint.snow);
        cover = Math.max(cover, geologyPaint.snow);
      }
      // The snow line: high ground beside the snow mountains is snow too, whatever grows lower down.
      let snowy = 0;
      for (let k = 0; k < anchors.length; k++) if (anchors[k].land === 'snow-mountain') snowy += weights[k];
      const white = smooth((y - 7 + drift * 4) / 15) * smooth(snowy / 0.2);
      if (white > 0) {
        c.lerp(applySnow(t, frost, slope, drift), white);
        cover = Math.max(cover, white);
      }
      // Every coastal & lagoon shoreline with waves gets a warm golden sandy beach rim transitioning into wet sand & shallows.
      const depth = SEA_LEVEL - y;
      const coast = coastInfluence(x, z);
      let shore = sandCover(x, z, depth, coast);
      // Paint authored swimmable beaches with a wide, organic grass-to-sand feather following the natural coastal curve (ZERO abrupt color cut!)
      for (const beach of beaches) {
        const dx = x - beach.at[0], dz = z - beach.at[1];
        if (Math.abs(dx) > beach.reach || Math.abs(dz) > beach.reach) continue;
        const u = dx * beach.cosA - dz * beach.sinA, v0 = dx * beach.sinA + dz * beach.cosA;
        const half = beach.half;
        const uNorm = Math.abs(u) / Math.max(half, 1);
        if (uNorm >= 1.38) continue;
        const clampedU = Math.min(1, uNorm);
        const arcDepth = half >= 38 ? 5.8 : 3.6;
        const along = smooth((1.38 - uNorm) / 0.82);
        const taper = Math.pow(along, 0.72);
        const v = v0 + arcDepth * Math.cos(clampedU * Math.PI * 0.5);
        const fringe = 5.2 * (noise(x * 0.052, z * 0.052) - 0.5) + 2.6 * (noise(x * 0.13, z * 0.13) - 0.5);
        // Wide 13.5m organic grass-to-sand transition so grass tongues naturally spread onto the beach!
        const sandStart = -13.5 * (0.28 + 0.72 * taper);
        const across = smooth((v - sandStart + fringe) / 13.5) * (1 - smooth((v - 16.5) / 8.0));
        shore = Math.max(shore, along * across);
      }
      // Paint the continuous broad South-East Campus sandy beach belt with wide, wavy organic grass-spreading-onto-sand transition!
      {
        const sb = southBeachBeltInfo(x, z);
        if (sb) {
          const fringe = 5.6 * (noise(x * 0.050, z * 0.050) - 0.5) + 2.8 * (noise(x * 0.125, z * 0.125) - 0.5);
          const sandStart = -(sb.landW + 6.5);
          const across = smooth((sb.signed - sandStart + fringe) / 14.5) * (1 - smooth((sb.signed - (sb.seaW + 2.0)) / 8.0));
          shore = Math.max(shore, sb.endFade * across);
        }
      }
      if (shore > 0) {
        if (!cover) c.copy(b);
        const damp = (1 - smooth((Math.abs(depth) - 0.08) / 0.52)) * 0.54;
        c.lerp(s1.copy(sand).lerp(seabed, Math.max(damp, smooth((depth - 0.38) / 1.15))).lerp(abyss, smooth((depth - 1.6) / 3.5)), shore);
        cover = Math.max(cover, shore);
      }
      // Keep riverbed sand strictly inside the submerged channel (and stop cleanly at the far western waterfall plunge pool!)
      const river = Math.abs(z - riverZ(x));
      if (x > -536 && depth > -0.15 && river < 12) {
        const bed = (1 - coast) * (1 - smooth((river - 4.2) / 3.8)) * (1 - smooth((-depth + 0.02) / 0.28)) * (1 - smooth((depth - 0.65) / 0.65));
        if (!cover) c.copy(b);
        c.lerp(s1.copy(sand).lerp(seabed, 0.42 + 0.45 * (1 - smooth(depth / 0.4))), bed);
        cover = Math.max(cover, bed);
      }
      const k = open * Math.min(1, cover * 1.25);
      if (k <= 0) c.copy(b);
      col[i * 3] *= 1 + (c.r / b.r - 1) * k;
      col[i * 3 + 1] *= 1 + (c.g / b.g - 1) * k;
      col[i * 3 + 2] *= 1 + (c.b / b.b - 1) * k;
    }
  }

  /** What grows at a point: {kind, density, colors} of the strongest landscape there, or null. */
  const onPinkIsland = (x, z) => x >= ISLAND[0] - 4 && x <= ISLAND[2] + 16 && z >= ISLAND[1] - 4 && z <= ISLAND[3] + 4;
  function growth(x, z) {
    // Domain-warp the biome transition so forest edges curve & feather organically (ZERO straight-line cutoffs!)
    const wx = x + (fbm(x / 40 + 5.2, z / 40 - 3.1, 2) - 0.5) * 32;
    const wz = z + (fbm(x / 40 - 7.4, z / 40 + 9.3, 2) - 0.5) * 32;
    const kind = sculpted.biome(x, z) || anchors[blend(wx, wz)].land;
    const land = LAND[kind];
    if (!land.trees) return null;
    // Feather green tree density gently as it approaches red-canyon desert sand so groves taper naturally instead of hitting a wall
    let canyonFeather = 1.0;
    if (kind !== 'red-canyon') {
      let cW = 0;
      for (let k = 0; k < anchors.length; k++) {
        if (anchors[k].land === 'red-canyon') cW += weights[k];
      }
      if (cW > 0.10) canyonFeather = 1.0 - smooth((cW - 0.10) / 0.36) * 0.72;
    }
    const roadside = (1 - smooth((roadGap(x, z) - 5) / 17)) * (land === LAND['snow-mountain'] || land === LAND['red-canyon'] ? 0 : 1);
    const grove = smooth((fbm(wx / 32 + 22, wz / 32 + 6, 2) - 0.24) / 0.48);
    // Keep pink blossom trees strictly on the east VistaX / 9Kolor island; mainland trees stay green.
    const allowPink = onPinkIsland(x, z);
    const colors = !allowPink && kind === 'flower-hills' ? [0x5aa64a, 0x77b955] : land.trees[2];
    const blossom = allowPink ? Math.max(land.blossom || 0, roadside * 0.26) : 0;
    const maxCap = kind === 'red-canyon' ? 0.12 : 0.48;
    const baseDensity = (land.trees[1] * (0.42 + 0.88 * grove) + roadside * 0.16) * canyonFeather;
    return {kind: land.trees[0], biome: kind, density: Math.min(maxCap, baseDensity), colors, blossom, rocky: ['snow-mountain', 'red-canyon', 'highland'].includes(kind)};
  }
  /**
   * Bake a dedicated 4-channel RGBA World Splatmap DataTexture (R=Sand, G=RedCanyon, B=Snow, A=EcologicalMoisture)
   * covering [-range..range] in world XZ. Eliminates fragile vertex-color RGB heuristics in terrain.js forever!
   */
  function bakeSplatmap(heightFn, { size = 512, range = 480 } = {}) {
    const data = new Uint8Array(size * size * 4);
    const geologyPaint = { canyon: 0, snow: 0 };
    const span = range * 2;
    const inv = span / (size - 1);
    for (let j = 0; j < size; j++) {
      const z = -range + j * inv;
      for (let i = 0; i < size; i++) {
        const x = -range + i * inv;
        const y = heightFn(x, z);
        const open = smooth(rectGap(x, z, CAMPUS) / 22);
        const drift = fbm(x / 42, z / 42, 2) - 0.5;

        // 1. Canyon & Snow semantic weights from anchors + sculpted geology
        let canyonW = 0, snowW = 0, pineW = 0;
        if (open > 0) {
          blend(x, z);
          for (let k = 0; k < anchors.length; k++) {
            const w = weights[k];
            if (w <= 0.005) continue;
            const landName = anchors[k].land;
            if (landName === 'red-canyon') canyonW += w;
            else if (landName === 'snow-mountain') snowW += w;
            else if (landName === 'pine-forest') pineW += w;
          }
          sculpted.biome(x, z, geologyPaint);
          // Unopened lowland reserves (like E2) stay clean meadow green without canyon bleed
          let plainKeep = 0;
          for (const s of slots) {
            if (!s.named && s.y <= 2.0) {
              plainKeep = Math.max(plainKeep, 1 - smooth((s.core(x, z) - 2) / 14));
            }
          }
          canyonW = Math.max(canyonW * (1 - plainKeep), geologyPaint.canyon) * open;
          const snowLine = smooth((y - 7 + drift * 4) / 15) * smooth(snowW / 0.2);
          const alpineSnow = smooth((y - 104) / 14);
          // Keep K87K lower snow shelf snowy too via geologyPaint.snow & anchor snowW
          snowW = Math.max(geologyPaint.snow, snowLine, snowW * smooth((y - 4.8) / 2.6), alpineSnow) * open;
        }

        // 2. Authored Sand weight (Clevergroup + VistaX crescent beach + South Campus belt + coastal/lagoon shorelines)
        let sandW = 0;
        const depth = SEA_LEVEL - y;
        const coast = coastInfluence(x, z);
        if (open > 0) {
          sandW = Math.max(sandW, sandCover(x, z, depth, coast));
          for (const s of slots) {
            if (s.land === 'tropical-beach' && s.named) {
              const fringe = 5.5 * (noise(x * 0.048, z * 0.048) - 0.5) + 2.5 * (noise(x * 0.12, z * 0.12) - 0.5);
              const slopeStop = 1 - smooth((y - 1.55) / 0.85);
              const beach = (1 - smooth((s.core(x, z) + 2.0 + fringe) / 13.5)) * slopeStop;
              if (beach > sandW) sandW = beach;
            }
          }
          for (const beach of beaches) {
            const dx = x - beach.at[0], dz = z - beach.at[1], a = (beach.turn || 0) * Math.PI / 180;
            const u = dx * Math.cos(a) - dz * Math.sin(a), v0 = dx * Math.sin(a) + dz * Math.cos(a);
            const half = (beach.width || 34) / 2;
            const uNorm = Math.abs(u) / Math.max(half, 1);
            if (uNorm >= 1.38) continue;
            const clampedU = Math.min(1, uNorm);
            const arcDepth = half >= 38 ? 5.8 : 3.6;
            const along = smooth((1.38 - uNorm) / 0.82);
            const taper = Math.pow(along, 0.72);
            const v = v0 + arcDepth * Math.cos(clampedU * Math.PI * 0.5);
            const fringe = 5.2 * (noise(x * 0.052, z * 0.052) - 0.5) + 2.6 * (noise(x * 0.13, z * 0.13) - 0.5);
            const sandStart = -13.5 * (0.28 + 0.72 * taper);
            const across = smooth((v - sandStart + fringe) / 13.5) * (1 - smooth((v - 16.5) / 8.0));
            const bw = along * across;
            if (bw > sandW) sandW = bw;
          }
          const sb = southBeachBeltInfo(x, z);
          if (sb) {
            const fringe = 5.6 * (noise(x * 0.050, z * 0.050) - 0.5) + 2.8 * (noise(x * 0.125, z * 0.125) - 0.5);
            const sandStart = -(sb.landW + 6.5);
            const across = smooth((sb.signed - sandStart + fringe) / 14.5) * (1 - smooth((sb.signed - (sb.seaW + 2.0)) / 8.0));
            const sw = sb.endFade * across;
            if (sw > sandW) sandW = sw;
          }
          sandW *= open * (1 - Math.min(1, snowW + canyonW * 0.9));
        }

        // 3. Ecological Moisture / Forest Humus channel (moist valleys, near rivers/ponds & pine shade -> rich emerald; sunny ridges -> bright spring)
        const riverNear = 1 - smooth((Math.abs(z - riverZ(x)) - 5) / 22);
        const rawMoist = fbm(x / 72 + 19.3, z / 72 - 27.1, 3);
        const moist = T.MathUtils.clamp(rawMoist * 0.65 + riverNear * 0.30 + pineW * 0.22 - smooth((y - 10) / 28) * 0.25, 0, 1);

        const idx = (j * size + i) * 4;
        data[idx]     = Math.round(T.MathUtils.clamp(sandW, 0, 1) * 255);
        data[idx + 1] = Math.round(T.MathUtils.clamp(canyonW, 0, 1) * 255);
        data[idx + 2] = Math.round(T.MathUtils.clamp(snowW, 0, 1) * 255);
        data[idx + 3] = Math.round(moist * 255);
      }
    }
    const tex = new T.DataTexture(data, size, size, T.RGBAFormat);
    tex.colorSpace = T.NoColorSpace;
    tex.wrapS = T.ClampToEdgeWrapping;
    tex.wrapT = T.ClampToEdgeWrapping;
    tex.minFilter = T.LinearFilter;
    tex.magFilter = T.LinearFilter;
    tex.generateMipmaps = false;
    tex.flipY = false;
    tex.needsUpdate = true;
    return { texture: tex, range };
  }

  /**
   * Evaluates exact ground snow coverage (`snowGround` in [0..1]) and whether a non-snow spot sits
   * strictly on the narrow immediate snow-edge transition fringe (`snowGround` in [0.04..0.32) ->
   * sparse `pine-frost`: exact `pine-snow` shape/palette with `snowCap: false`).
   */
  const _snowGeoPaint = { canyon: 0, snow: 0 };
  function snowZoneAt(x, z, y) {
    const open = smooth(rectGap(x, z, CAMPUS) / 22);
    if (open <= 0) return { snowGround: 0, nearSnow: false };
    const drift = fbm(x / 42, z / 42, 2) - 0.5;
    let snowAnchorW = 0;
    blend(x, z);
    for (let k = 0; k < anchors.length; k++) {
      const w = weights[k];
      if (w > 0.005 && anchors[k].land === 'snow-mountain') snowAnchorW += w;
    }
    sculpted.biome(x, z, _snowGeoPaint);
    const snowLine = smooth((y - 7 + drift * 4) / 15) * smooth(snowAnchorW / 0.2);
    const alpineSnow = smooth((y - 104) / 14);
    const snowGround = Math.max(_snowGeoPaint.snow, snowLine, snowAnchorW * smooth((y - 4.8) / 2.6), alpineSnow) * open;
    if (snowGround >= 0.32) return { snowGround, nearSnow: false };
    // Keep frost-pine belt tight & sparse strictly along the immediate snow-fade fringe (never spilling onto green valleys!)
    const nearSnow = snowGround >= 0.045;
    return { snowGround, nearSnow };
  }

  const wfCenterZ = riverZ(-540);
  const landformDetail = (x, z) => sculpted.detail(x, z) || (x >= -705 && x <= -430 && Math.abs(z - wfCenterZ) <= 95);
  const onPad = (x, z, margin = 0, includeReserve = true) => slots.some(s => (includeReserve || s.occupied) && s.pad(x, z) <= margin);
  const onRoad = (x, z, margin = 0) => roadGap(x,z) < margin;
  return {shape, paint, bakeSplatmap, growth, snowZoneAt, isSea, onBeach, deck, onPad, onRoad, landformDetail, campus: CAMPUS};
}

/** The land past the campus ground, the sea, the river's upper course and the forests. */
export function createWorldBackdrop({scene, terrain, camera, controls, circulation, reach = 2000, cacheBundle = null, deferScatter = false, onScatterReady = null}) {
  const world = terrain.world, group = new T.Group();
  group.name = 'world-backdrop';
  scene.add(group);
  if (!world || !terrain.seam) return group;
  const box = new T.Box3().setFromBufferAttribute(new T.BufferAttribute(terrain.basePosArray, 3)), x0 = box.min.x, x1 = box.max.x, z0 = box.min.z, z1 = box.max.z;
  const within=(x,z,m)=>x>x0+m&&x<x1-m&&z>z0+m&&z<z1-m;
  const ground = (x, z) => within(x, z, 0) ? terrain.height(x, z) : terrain.designHeight(x, z);

  const DEPTH_RES = 384, DEPTH_MIN_X = -580, DEPTH_MAX_X = 360, DEPTH_MIN_Z = -340, DEPTH_MAX_Z = 360;
  const DEPTH_MIN_VAL = -2.0, DEPTH_MAX_VAL = 12.0;
  const WAVE_RES = 128;

  const cachedB = cacheBundle?.backdrop;
  const backdropCacheHit = !!(
    cachedB &&
    cachedB.landPos?.length > 0 &&
    cachedB.landNor?.length === cachedB.landPos.length &&
    cachedB.landCol?.length === cachedB.landPos.length &&
    cachedB.landUv?.length > 0 &&
    cachedB.landIdx?.length > 0 &&
    cachedB.depthBytes?.length === DEPTH_RES * DEPTH_RES * 4 &&
    cachedB.waveBytes?.length === WAVE_RES * WAVE_RES * 4
  );

  let geo, depthBytes, waveBytes;
  if (backdropCacheHit) {
    geo = new T.BufferGeometry();
    geo.setAttribute('position', new T.Float32BufferAttribute(new Float32Array(cachedB.landPos), 3));
    geo.setAttribute('normal', new T.Float32BufferAttribute(new Float32Array(cachedB.landNor), 3));
    geo.setAttribute('color', new T.Float32BufferAttribute(new Float32Array(cachedB.landCol), 3));
    geo.setAttribute('uv', new T.Float32BufferAttribute(new Float32Array(cachedB.landUv), 2));
    geo.setIndex(new T.BufferAttribute(new Uint32Array(cachedB.landIdx), 1));
    depthBytes = new Uint8Array(cachedB.depthBytes);
    waveBytes = new Uint8Array(cachedB.waveBytes);
  } else {
    geo = buildBackdropGrid(terrain, reach, hash);
    const pos = geo.attributes.position.array, col = geo.attributes.color.array;
    terrain.seam.shade(geo.attributes.position, geo.attributes.normal);
    world.paint(pos, col, geo.attributes.normal.array, terrain.materials[0].color);

    // Pre-bake ultra-lightweight 192x192 shoreline depth map (144KB VRAM)
    depthBytes = new Uint8Array(DEPTH_RES * DEPTH_RES * 4);
    for (let j = 0; j < DEPTH_RES; j++) {
      const wz = DEPTH_MIN_Z + (j + 0.5) / DEPTH_RES * (DEPTH_MAX_Z - DEPTH_MIN_Z);
      for (let i = 0; i < DEPTH_RES; i++) {
        const wx = DEPTH_MIN_X + (i + 0.5) / DEPTH_RES * (DEPTH_MAX_X - DEPTH_MIN_X);
        const d = SEA_LEVEL - ground(wx, wz);
        const norm = Math.max(0, Math.min(1, (d - DEPTH_MIN_VAL) / (DEPTH_MAX_VAL - DEPTH_MIN_VAL)));
        const bVal = Math.round(norm * 255);
        const idx = (j * DEPTH_RES + i) * 4;
        depthBytes[idx] = depthBytes[idx + 1] = depthBytes[idx + 2] = bVal;
        depthBytes[idx + 3] = 255;
      }
    }

    // Bake seamless tileable 128x128 multi-directional Phillips/Gerstner ocean wave map
    const WAVE_MASK = WAVE_RES - 1;
    const waveH = new Float32Array(WAVE_RES * WAVE_RES);
    const WAVE_SPECTRUM = [
      [1, 0, 0.22, 0.4], [0, 1, 0.19, 2.1], [1, 1, 0.17, 4.3], [1, -1, 0.16, 1.2],
      [2, 1, 0.14, 5.1], [-1, 2, 0.13, 3.0], [2, -1, 0.12, 0.8], [3, 1, 0.095, 2.7],
      [-2, 3, 0.090, 4.9], [3, -2, 0.085, 1.6], [1, 3, 0.082, 5.8], [-3, 2, 0.075, 3.6],
      [4, 1, 0.060, 0.5], [-1, 4, 0.058, 2.4], [4, -3, 0.052, 4.1], [3, 4, 0.048, 1.9],
      [-5, 2, 0.040, 3.3], [2, -5, 0.038, 5.5]
    ];
    const TWO_PI = Math.PI * 2;
    let wMin = Infinity, wMax = -Infinity;
    for (let j = 0; j < WAVE_RES; j++) {
      const v = j / WAVE_RES;
      for (let i = 0; i < WAVE_RES; i++) {
        const u = i / WAVE_RES;
        let h = 0;
        for (let k = 0; k < WAVE_SPECTRUM.length; k++) {
          const [kx, kz, amp, ph] = WAVE_SPECTRUM[k];
          const s = 0.5 + 0.5 * Math.sin(TWO_PI * (kx * u + kz * v) + ph);
          h += amp * s * Math.sqrt(s);
        }
        waveH[j * WAVE_RES + i] = h;
        if (h < wMin) wMin = h;
        if (h > wMax) wMax = h;
      }
    }
    const wSpan = Math.max(1e-4, wMax - wMin);
    for (let idx = 0; idx < waveH.length; idx++) waveH[idx] = (waveH[idx] - wMin) / wSpan;
    waveBytes = new Uint8Array(WAVE_RES * WAVE_RES * 4);
    for (let j = 0; j < WAVE_RES; j++) {
      const jm = (j - 1 + WAVE_RES) & WAVE_MASK, jp = (j + 1) & WAVE_MASK;
      for (let i = 0; i < WAVE_RES; i++) {
        const im = (i - 1 + WAVE_RES) & WAVE_MASK, ip = (i + 1) & WAVE_MASK;
        const hC = waveH[j * WAVE_RES + i];
        const dx = (waveH[j * WAVE_RES + ip] - waveH[j * WAVE_RES + im]) * 4.75;
        const dz = (waveH[jp * WAVE_RES + i] - waveH[jm * WAVE_RES + i]) * 4.75;
        const ridge = Math.pow(Math.max(0, (hC - 0.36) / 0.64), 1.85);
        const o = (j * WAVE_RES + i) * 4;
        waveBytes[o]     = Math.max(0, Math.min(255, Math.round((dx * 0.5 + 0.5) * 255)));
        waveBytes[o + 1] = Math.max(0, Math.min(255, Math.round((dz * 0.5 + 0.5) * 255)));
        waveBytes[o + 2] = Math.max(0, Math.min(255, Math.round(hC * 255)));
        waveBytes[o + 3] = Math.max(0, Math.min(255, Math.round(ridge * 255)));
      }
    }

    if (cacheBundle?.fingerprint) {
      const snapPos = new Float32Array(geo.attributes.position.array);
      const snapNor = new Float32Array(geo.attributes.normal.array);
      const snapCol = new Float32Array(geo.attributes.color.array);
      const snapUv = new Float32Array(geo.attributes.uv.array);
      const snapIdx = new Uint32Array(geo.index.array);
      const snapDepth = new Uint8Array(depthBytes);
      const snapWave = new Uint8Array(waveBytes);
      setTimeout(() => {
        idbPutBlob(`backdrop:${cacheBundle.fingerprint}`, {
          landPos: snapPos,
          landNor: snapNor,
          landCol: snapCol,
          landUv: snapUv,
          landIdx: snapIdx,
          depthBytes: snapDepth,
          waveBytes: snapWave
        });
      }, 280);
    }
  }

  // Pure Index-Split 4x4 Frustum-Culled Outer World-Land Chunks (0.000% visual change, 0 extra vertex VRAM!):
  // Exposes `.geometry` & `.material` on the parent `world-land` Group so `ground-height.js` BVH raycasting stays 100% O(log N)!
  const land = new T.Group();
  land.name = 'world-land';
  land.geometry = geo;
  land.material = terrain.materials[0];
  {
    const WL_GRID = 4;
    const numBuckets = WL_GRID * WL_GRID;
    const posArr = geo.attributes.position.array;
    const idxArr = geo.index ? geo.index.array : null;
    let gMinX = Infinity, gMaxX = -Infinity, gMinZ = Infinity, gMaxZ = -Infinity;
    for (let i = 0; i < posArr.length; i += 3) {
      const px = posArr[i], pz = posArr[i + 2];
      if (px < gMinX) gMinX = px; if (px > gMaxX) gMaxX = px;
      if (pz < gMinZ) gMinZ = pz; if (pz > gMaxZ) gMaxZ = pz;
    }
    const spanX = Math.max(1, gMaxX - gMinX), spanZ = Math.max(1, gMaxZ - gMinZ);
    const buckets = Array.from({ length: numBuckets }, () => []);
    const bMinX = new Float32Array(numBuckets).fill(Infinity);
    const bMaxX = new Float32Array(numBuckets).fill(-Infinity);
    const bMinY = new Float32Array(numBuckets).fill(Infinity);
    const bMaxY = new Float32Array(numBuckets).fill(-Infinity);
    const bMinZ = new Float32Array(numBuckets).fill(Infinity);
    const bMaxZ = new Float32Array(numBuckets).fill(-Infinity);
    const triTotal = idxArr ? Math.floor(idxArr.length / 3) : Math.floor(posArr.length / 9);
    for (let t = 0; t < triTotal; t++) {
      const a = idxArr ? idxArr[t * 3] : t * 3;
      const b = idxArr ? idxArr[t * 3 + 1] : t * 3 + 1;
      const c = idxArr ? idxArr[t * 3 + 2] : t * 3 + 2;
      const cx = (posArr[a * 3] + posArr[b * 3] + posArr[c * 3]) / 3;
      const cz = (posArr[a * 3 + 2] + posArr[b * 3 + 2] + posArr[c * 3 + 2]) / 3;
      const bx = Math.max(0, Math.min(WL_GRID - 1, Math.floor(((cx - gMinX) / spanX) * WL_GRID)));
      const bz = Math.max(0, Math.min(WL_GRID - 1, Math.floor(((cz - gMinZ) / spanZ) * WL_GRID)));
      const bi = bz * WL_GRID + bx;
      buckets[bi].push(a, b, c);
      for (const vi of [a, b, c]) {
        const px = posArr[vi * 3], py = posArr[vi * 3 + 1], pz = posArr[vi * 3 + 2];
        if (px < bMinX[bi]) bMinX[bi] = px; if (px > bMaxX[bi]) bMaxX[bi] = px;
        if (py < bMinY[bi]) bMinY[bi] = py; if (py > bMaxY[bi]) bMaxY[bi] = py;
        if (pz < bMinZ[bi]) bMinZ[bi] = pz; if (pz > bMaxZ[bi]) bMaxZ[bi] = pz;
      }
    }
    for (let bi = 0; bi < numBuckets; bi++) {
      const arr = buckets[bi];
      if (!arr.length) continue;
      const cGeo = new T.BufferGeometry();
      cGeo.setAttribute('position', geo.attributes.position);
      cGeo.setAttribute('normal', geo.attributes.normal);
      cGeo.setAttribute('color', geo.attributes.color);
      cGeo.setAttribute('uv', geo.attributes.uv);
      cGeo.setIndex(new T.BufferAttribute(new Uint32Array(arr), 1));
      cGeo.boundingBox = new T.Box3(
        new T.Vector3(bMinX[bi], bMinY[bi] - 1, bMinZ[bi]),
        new T.Vector3(bMaxX[bi], bMaxY[bi] + 1, bMaxZ[bi])
      );
      cGeo.boundingSphere = cGeo.boundingBox.getBoundingSphere(new T.Sphere());
      const ch = new T.Mesh(cGeo, terrain.materials[0]);
      ch.name = 'world-land';
      ch.castShadow = false;
      ch.receiveShadow = true;
      ch.frustumCulled = true;
      ch.raycast = () => {};
      land.add(ch);
    }
  }
  group.add(land);

  const depthTex = new T.DataTexture(depthBytes, DEPTH_RES, DEPTH_RES, T.RGBAFormat);
  depthTex.minFilter = T.LinearFilter;
  depthTex.magFilter = T.LinearFilter;
  depthTex.wrapS = T.ClampToEdgeWrapping;
  depthTex.wrapT = T.ClampToEdgeWrapping;
  depthTex.needsUpdate = true;

  // Dynamic Terrain Sculpt <-> Ocean Depth, World-Land Seam & Scatter Synchronization:
  // Keeps ocean waves/foam, border seam stitching, and coastal trees/palms/rocks 100% synced
  // whenever masterplan.json loads or the user sculpts terrain live in Campus Editor!
  const fineRect = [x0, z0, x1, z1];
  const borderLandVerts = [];
  {
    const lPos = geo.attributes.position.array;
    const vCount = lPos.length / 3;
    for (let vi = 0; vi < vCount; vi++) {
      const vx = lPos[vi * 3], vy = lPos[vi * 3 + 1], vz = lPos[vi * 3 + 2];
      const gap = rectGap(vx, vz, fineRect);
      if (gap <= 14.5) {
        const cx = T.MathUtils.clamp(vx, x0, x1);
        const cz = T.MathUtils.clamp(vz, z0, z1);
        borderLandVerts.push({
          vi, x: vx, z: vz, origY: vy, cx, cz,
          designAtBorder: terrain.designHeight(cx, cz),
          blend: 1.0 - smooth(gap / 14.0)
        });
      }
    }
  }
  const sculptSyncForestChunks = [];
  let sculptSyncPalms = null;
  let sculptSyncRocks = null;
  let shadowRebakeTimer = 0;
  const _syncDummy = new T.Object3D();

  function updateDepthMapRegion(brush = null) {
    const spanX = DEPTH_MAX_X - DEPTH_MIN_X;
    const spanZ = DEPTH_MAX_Z - DEPTH_MIN_Z;
    let bx0 = x0 - 18, bx1 = x1 + 18, bz0 = z0 - 18, bz1 = z1 + 18;
    if (brush && Number.isFinite(brush.x) && Number.isFinite(brush.z) && Number.isFinite(brush.radius)) {
      const pad = Math.max(brush.radius, 2.0) + 14.0;
      bx0 = brush.x - pad; bx1 = brush.x + pad;
      bz0 = brush.z - pad; bz1 = brush.z + pad;
    }
    const i0 = Math.max(0, Math.floor(((bx0 - DEPTH_MIN_X) / spanX) * DEPTH_RES));
    const i1 = Math.min(DEPTH_RES - 1, Math.ceil(((bx1 - DEPTH_MIN_X) / spanX) * DEPTH_RES));
    const j0 = Math.max(0, Math.floor(((bz0 - DEPTH_MIN_Z) / spanZ) * DEPTH_RES));
    const j1 = Math.min(DEPTH_RES - 1, Math.ceil(((bz1 - DEPTH_MIN_Z) / spanZ) * DEPTH_RES));
    let changed = false;
    for (let j = j0; j <= j1; j++) {
      const wz = DEPTH_MIN_Z + ((j + 0.5) / DEPTH_RES) * spanZ;
      for (let i = i0; i <= i1; i++) {
        const wx = DEPTH_MIN_X + ((i + 0.5) / DEPTH_RES) * spanX;
        const d = SEA_LEVEL - ground(wx, wz);
        const norm = Math.max(0, Math.min(1, (d - DEPTH_MIN_VAL) / (DEPTH_MAX_VAL - DEPTH_MIN_VAL)));
        const bVal = Math.round(norm * 255);
        const idx = (j * DEPTH_RES + i) * 4;
        if (depthBytes[idx] !== bVal) {
          depthBytes[idx] = depthBytes[idx + 1] = depthBytes[idx + 2] = bVal;
          changed = true;
        }
      }
    }
    if (changed) {
      depthTex.needsUpdate = true;
      if (typeof window !== 'undefined') window.requestRender?.();
    }
  }

  function stitchWorldLandBorder(brush = null) {
    if (!borderLandVerts.length) return;
    const hasBrush = !!(brush && Number.isFinite(brush.x) && Number.isFinite(brush.z) && Number.isFinite(brush.radius));
    if (hasBrush) {
      const pad = Math.max(brush.radius, 2.0) + 18.0;
      if (rectGap(brush.x, brush.z, fineRect) > pad &&
          brush.x > x0 + pad && brush.x < x1 - pad && brush.z > z0 + pad && brush.z < z1 - pad) {
        return;
      }
    }
    const lPosAttr = geo.attributes.position;
    const lPos = lPosAttr.array;
    const padR = hasBrush ? (Math.max(brush.radius, 2.0) + 18.0) : Infinity;
    let changed = false;
    for (let k = 0; k < borderLandVerts.length; k++) {
      const bv = borderLandVerts[k];
      if (hasBrush && Math.hypot(bv.x - brush.x, bv.z - brush.z) > padR) continue;
      const delta = terrain.height(bv.cx, bv.cz) - bv.designAtBorder;
      const targetY = bv.origY + delta * bv.blend;
      const o = bv.vi * 3 + 1;
      if (Math.abs(lPos[o] - targetY) > 1e-4) {
        lPos[o] = targetY;
        changed = true;
      }
    }
    if (changed) {
      lPosAttr.needsUpdate = true;
      terrain.seam.shade(lPosAttr, geo.attributes.normal);
      if (typeof window !== 'undefined') window.requestRender?.();
    }
  }

  function syncScatterToTerrain(brush = null) {
    const hasBrush = !!(brush && Number.isFinite(brush.x) && Number.isFinite(brush.z) && Number.isFinite(brush.radius));
    const bx = hasBrush ? brush.x : 0;
    const bz = hasBrush ? brush.z : 0;
    const padR = hasBrush ? (Math.max(brush.radius, 2.0) + 6.0) : Infinity;
    let treeMoved = false;

    for (let ci = 0; ci < sculptSyncForestChunks.length; ci++) {
      const ch = sculptSyncForestChunks[ci];
      if (hasBrush && (bx + padR < ch.minX || bx - padR > ch.maxX || bz + padR < ch.minZ || bz - padR > ch.maxZ)) continue;
      let dirty = false;
      for (let i = 0; i < ch.spots.length; i++) {
        const s = ch.spots[i];
        if (!within(s.x, s.z, 0)) continue;
        if (hasBrush && Math.hypot(s.x - bx, s.z - bz) > padR) continue;
        const y = ground(s.x, s.z);
        // Hide any tree submerged in water or wet surf swash (< SEA_LEVEL + 0.65m); re-ground dry trees cleanly!
        const submerged = (y < SEA_LEVEL + 0.65) ? 1 : 0;
        const prevY = ch.liveY[i];
        const prevSub = ch.liveSub[i];
        if (submerged === prevSub && (submerged || Math.abs(y - prevY) < 0.015)) continue;
        ch.liveY[i] = y;
        ch.liveSub[i] = submerged;
        if (submerged) {
          _syncDummy.position.set(s.x, -999, s.z);
          _syncDummy.rotation.set(0, 0, 0);
          _syncDummy.scale.set(0, 0, 0);
        } else {
          const sc = s.s * ch.scaleMult;
          _syncDummy.position.set(s.x, y - ch.yDrop, s.z);
          _syncDummy.rotation.set(0, s.r * Math.PI * 2, 0);
          _syncDummy.scale.set(sc, sc * (0.92 + ((s.r * 7.13) % 1) * 0.20), sc);
        }
        _syncDummy.updateMatrix();
        ch.tm.setMatrixAt(i, _syncDummy.matrix);
        ch.lm.setMatrixAt(i, _syncDummy.matrix);
        dirty = true;
      }
      if (dirty) {
        ch.tm.instanceMatrix.needsUpdate = true;
        ch.lm.instanceMatrix.needsUpdate = true;
        treeMoved = true;
      }
    }

    if (sculptSyncPalms) {
      const { spots: pSpots, trunk: pTrunk, leaf: pLeaf } = sculptSyncPalms;
      let dirty = false;
      for (let i = 0; i < pSpots.length; i++) {
        const p = pSpots[i];
        if (hasBrush && Math.hypot(p.x - bx, p.z - bz) > padR) continue;
        const y = ground(p.x, p.z);
        const submerged = y < SEA_LEVEL + 0.50;
        if (submerged === p.liveSub && (submerged || Math.abs(y - p.liveY) < 0.015)) continue;
        p.liveY = y;
        p.liveSub = submerged;
        if (submerged) {
          _syncDummy.position.set(p.x, -999, p.z);
          _syncDummy.rotation.set(0, 0, 0);
          _syncDummy.scale.set(0, 0, 0);
        } else {
          _syncDummy.position.set(p.x, y - 0.08, p.z);
          _syncDummy.rotation.set(0, p.rot, 0);
          _syncDummy.scale.set(p.s, p.s * (0.94 + (i % 3) * 0.07), p.s);
        }
        _syncDummy.updateMatrix();
        pTrunk.setMatrixAt(i, _syncDummy.matrix);
        pLeaf.setMatrixAt(i, _syncDummy.matrix);
        dirty = true;
      }
      if (dirty) {
        pTrunk.instanceMatrix.needsUpdate = true;
        pLeaf.instanceMatrix.needsUpdate = true;
        treeMoved = true;
      }
    }

    if (sculptSyncRocks) {
      const { rocks: rSpots, mesh: rMesh } = sculptSyncRocks;
      let dirty = false;
      for (let i = 0; i < rSpots.length; i++) {
        const s = rSpots[i];
        if (!within(s.x, s.z, 0)) continue;
        if (hasBrush && Math.hypot(s.x - bx, s.z - bz) > padR) continue;
        const y = ground(s.x, s.z);
        const hidden = y < -2.4;
        const targetY = Math.max(y, -0.45);
        if (hidden === s.liveHid && (hidden || Math.abs(targetY - s.liveY) < 0.02)) continue;
        s.liveY = targetY;
        s.liveHid = hidden;
        if (hidden) {
          _syncDummy.position.set(s.x, -999, s.z);
          _syncDummy.scale.set(0, 0, 0);
        } else {
          _syncDummy.position.set(s.x, targetY - 0.14, s.z);
          _syncDummy.rotation.set((s.tone - 0.5) * 0.28, s.r * Math.PI * 2, (s.r - 0.5) * 0.28);
          _syncDummy.scale.set(s.s * (0.85 + s.tone * 0.42), s.s * (0.65 + s.r * 0.38), s.s * (0.88 + (1 - s.tone) * 0.35));
        }
        _syncDummy.updateMatrix();
        rMesh.setMatrixAt(i, _syncDummy.matrix);
        dirty = true;
      }
      if (dirty) rMesh.instanceMatrix.needsUpdate = true;
    }

    if (treeMoved && typeof window !== 'undefined' && typeof window.rebakeTreeShadows === 'function') {
      if (shadowRebakeTimer) clearTimeout(shadowRebakeTimer);
      shadowRebakeTimer = setTimeout(() => {
        shadowRebakeTimer = 0;
        try { window.rebakeTreeShadows?.(); } catch {}
      }, 280);
    }
  }

  function syncBackdropToTerrain(brush = null) {
    updateDepthMapRegion(brush);
    stitchWorldLandBorder(brush);
    if (scatterMounted) syncScatterToTerrain(brush);
  }
  terrain.onHeightSync?.(syncBackdropToTerrain);
  // If masterplan.json already patched terrain heights before createWorldBackdrop ran (or depthBytes came from IndexedDB cache), sync immediately!
  if (backdropCacheHit) {
    updateDepthMapRegion(null);
    stitchWorldLandBorder(null);
  }

  const waveTex = new T.DataTexture(waveBytes, WAVE_RES, WAVE_RES, T.RGBAFormat);
  waveTex.wrapS = T.RepeatWrapping;
  waveTex.wrapT = T.RepeatWrapping;
  waveTex.minFilter = T.LinearMipmapLinearFilter;
  waveTex.magFilter = T.LinearFilter;
  waveTex.anisotropy = 4;
  waveTex.generateMipmaps = true;
  waveTex.needsUpdate = true;

  // One animated stylized water surface for the sea and river (3-scale physical wave normals, depth-aware shallows & surf foam).
  const stream = terrain.terrain.parent?.getObjectByName('river-only');
  const { seaMat, waterUniforms } = createOceanRiverWaterTSL({
    uTime: 0,
    uNight: 0,
    uSunDir: new T.Vector3(-80, 130, 70).normalize(),
    uSkyTint: new T.Color(0x9bd8f5),
    uDeepTint: new T.Color(0x105b9c),
    uDepthMap: depthTex,
    uWaveTex: waveTex,
    uDepthBounds: new T.Vector4(DEPTH_MIN_X, DEPTH_MIN_Z, 1 / (DEPTH_MAX_X - DEPTH_MIN_X), 1 / (DEPTH_MAX_Z - DEPTH_MIN_Z))
  }, DEPTH_MIN_VAL, DEPTH_MAX_VAL);
  window.__waterUniforms = waterUniforms;
  // Hot-swap procedural fallback with real 1024px seamless Three.js ocean normal map (`assets/textures/waternormals.jpg`)
  if (typeof document !== 'undefined') {
    new T.TextureLoader().load('./assets/textures/waternormals.jpg', (realNormTex) => {
      realNormTex.wrapS = T.RepeatWrapping;
      realNormTex.wrapT = T.RepeatWrapping;
      realNormTex.minFilter = T.LinearMipmapLinearFilter;
      realNormTex.magFilter = T.LinearFilter;
      realNormTex.anisotropy = 4;
      realNormTex.colorSpace = T.NoColorSpace;
      realNormTex.needsUpdate = true;
      waterUniforms.uWaveTex.value = realNormTex;
    });
  }
  // Boundless Ocean Surface spanning cleanly past the horizon haze into the 3200m sky dome (ZERO hard ocean edge!)
  const sea = new T.Mesh(new T.PlaneGeometry(6200, 6200, 64, 64).rotateX(-Math.PI / 2), seaMat);
  sea.position.y = SEA_LEVEL;
  sea.receiveShadow = true;
  sea.name = 'world-sea';
  sea.raycast = () => {};
  group.add(sea);
  if (stream) stream.visible = false;

  // 360° Lightweight 2D Atmospheric Horizon Panorama Ring (layered misty mountains behind inland + 3 faint distant sea islands!)
  const horizonRing = createHorizonPanoramaTSL(waterUniforms.uNight, waterUniforms.uGolden, waterUniforms.uSunDir);
  group.add(horizonRing);

  // Geomorphologically Accurate Highland Lake (y = 18.0m) -> Horseshoe Waterfall -> Lower Plunge Basin (y = 0.18m)!
  // TRUE LAZY-LOAD + 3-TIER DISTANCE LOD (saves 5 WGSL shader pipelines & 1,052 GPU particles at boot!):
  //   - Far (> 460m, ALL HQ Campus / Overview / Beach views): NOT built / hidden (0 pipelines, 0 draw calls!)
  //   - Mid (230m..460m): Lazy-builds once, shows LOD1 (Upper Lake + 3 Cascades + Rapid Foam, particles hidden)
  //   - Near (<= 230m): Full LOD0 (+ 1,000 ballistic splash arcs + 52 rising vapor mist clouds)
  const wfTreeAnchors = [];
  const wfZ = terrain.riverZ(-540);
  const UPPER_LAKE_Y = 18.0;
  const brinkXAt = (rz) => {
    const crz = Math.min(Math.abs(rz), 34.0);
    return -552.0 + 0.0185 * crz * crz + 2.6 * Math.sin(rz * 0.12 + 0.5);
  };
  // Compute brink shrub anchors immediately (0 GPU cost) so forest scatter stays deterministic
  for (const [rx, rz, sc] of [
    [brinkXAt(-11.5) - 3.2, -11.5, 0.42],
    [brinkXAt(13.5) - 3.6, 13.5, 0.46],
    [-615.0, -22.0, 0.55],
    [-611.0, -25.0, 0.40],
    [-648.0, 18.0, 0.52]
  ]) {
    const wy = ground(rx, wfZ + rz);
    if (wy > UPPER_LAKE_Y + 0.30) wfTreeAnchors.push({ x: rx, y: wy, z: wfZ + rz, s: sc, r: hash(rx, rz) });
  }

  let wfGroup = null;
  let wfSplashInst = null;
  let wfMistInst = null;
  let wfLodState = -1; // -1 = unbuilt, 0 = hidden (>460m), 1 = mid LOD1 (230..460m), 2 = near LOD0 (<=230m)

  function ensureWaterfallBuilt() {
    if (wfGroup) return wfGroup;
    wfGroup = new T.Group();
    wfGroup.name = 'world-headwater-waterfall';
    const { cascadeMat, rapidFoamMat, mistParticleMat, splashParticleMat, upperLakeMat } = createWaterfallTSL(
      waterUniforms.uTime,
      waterUniforms.uNight,
      waterUniforms.uWaveTex,
      waterUniforms.uSunDir,
      SEA_LEVEL,
      waterUniforms.uGolden
    );

    // 1. Upper Highland Lake Water Sheet (y = 18.0m) tucked cleanly INSIDE the flanking cliffs
    {
      const ulGeo = new T.PlaneGeometry(1.0, 144.0, 34, 42);
      ulGeo.rotateX(-Math.PI / 2);
      const up = ulGeo.attributes.position, uuv = ulGeo.attributes.uv;
      const westEdge = -708.0;
      for (let i = 0; i < up.count; i++) {
        const u = uuv.getX(i);
        const rz = up.getZ(i);
        const ar = Math.abs(rz);
        const eastBrink = ar <= 26.5
          ? (brinkXAt(rz) + 0.3)
          : T.MathUtils.lerp(brinkXAt(rz) + 0.3, -596.0, smooth((ar - 26.5) / 7.5));
        const wx = westEdge + u * (eastBrink - westEdge);
        up.setXYZ(i, wx, UPPER_LAKE_Y, wfZ + rz);
      }
      ulGeo.computeVertexNormals();
      const upperLakeMesh = new T.Mesh(ulGeo, upperLakeMat);
      upperLakeMesh.name = 'waterfall-upper-highland-lake';
      upperLakeMesh.renderOrder = 3;
      upperLakeMesh.raycast = () => {};
      wfGroup.add(upperLakeMesh);
    }

    // 2. Three Grand Horseshoe Waterfall Curtains pouring directly from Upper Highland Lake (18.0m) into Lower River Basin (0.18m)
    const cascadeGeos = [];
    const pushLakeCascade = (zCenter, width, dropReach = 12.0, bulge = 1.6) => {
      const g = new T.PlaneGeometry(width, 1.0, 14, 22);
      const p = g.attributes.position, uvA = g.attributes.uv;
      for (let i = 0; i < p.count; i++) {
        const u = uvA.getX(i), v = uvA.getY(i);
        const pz = zCenter + (u - 0.5) * width * (0.92 + 0.16 * (1.0 - v));
        const rz = pz - wfZ;
        const ex = brinkXAt(rz);
        const arch = Math.sin(u * Math.PI) * bulge;
        let px, py;
        if (v >= 0.82) {
          const kt = (v - 0.82) / 0.18;
          px = ex + 0.6 - kt * 4.2;
          py = UPPER_LAKE_Y + 0.03 - (1.0 - Math.sin(kt * Math.PI * 0.5)) * 1.15;
        } else {
          const fall = 1.0 - v / 0.82;
          px = ex + 0.6 + dropReach * Math.pow(fall, 0.72) + arch * Math.sin(fall * Math.PI);
          py = (UPPER_LAKE_Y - 1.12) + ((SEA_LEVEL - 0.45) - (UPPER_LAKE_Y - 1.12)) * Math.pow(fall, 1.38);
        }
        p.setXYZ(i, px, py, pz);
      }
      g.computeVertexNormals();
      cascadeGeos.push(g);
    };

    const mainCurtains = [
      [-21.0, 16.5, 11.5, 1.4],
      [0.8,   21.5, 12.8, 1.9],
      [22.5,  15.5, 11.5, 1.4]
    ];
    for (const [zc, w, reachD, bulge] of mainCurtains) pushLakeCascade(wfZ + zc, w, reachD, bulge);

    const mergedCascades = mergeGeometries(cascadeGeos, false);
    for (const g of cascadeGeos) g.dispose();
    const cascadeMesh = new T.Mesh(mergedCascades, cascadeMat);
    cascadeMesh.name = 'waterfall-horseshoe-cascades';
    cascadeMesh.renderOrder = 4;
    cascadeMesh.raycast = () => {};
    wfGroup.add(cascadeMesh);

    // 3. Spreading River Rapids & Plunge Foam Ribbon following the real river channel 155m downstream
    {
      const segX = 48, segZ = 16;
      const rfGeo = new T.PlaneGeometry(1.0, 1.0, segX, segZ);
      rfGeo.rotateX(-Math.PI / 2);
      const rp = rfGeo.attributes.position, ruv = rfGeo.attributes.uv;
      const xStart = -544.0, xEnd = -384.0;
      for (let i = 0; i < rp.count; i++) {
        const u = ruv.getX(i);
        const v = ruv.getY(i);
        const wx = xStart + u * (xEnd - xStart);
        const basinW = 64.0 * (1.0 - smooth((wx + 518.0) / 56.0)) + 19.0 * smooth((wx + 518.0) / 56.0);
        const cz = terrain.riverZ(wx);
        const wz = cz + (v - 0.5) * basinW;
        const rz0 = wz - wfZ;
        const splashX = brinkXAt(rz0) + 10.5;
        const fx = T.MathUtils.lerp(splashX, wx, smooth(u / 0.18));
        rp.setXYZ(i, fx, SEA_LEVEL + 0.14, wz);
      }
      rfGeo.computeVertexNormals();
      const rapidMesh = new T.Mesh(rfGeo, rapidFoamMat);
      rapidMesh.name = 'waterfall-spreading-rapid-foam';
      rapidMesh.renderOrder = 4;
      rapidMesh.raycast = () => {};
      wfGroup.add(rapidMesh);
    }

    // 4. LOD0-only Ballistic Splash Arcs (1,000 GPU particles) & Volumetric Rising Mist (52 particles)
    {
      const curtainCounts = [300, 400, 300];
      const SPLASH_COUNT = curtainCounts.reduce((a, b) => a + b, 0);
      const sGeo = new T.PlaneGeometry(1.0, 1.0);
      const emArr = new Float32Array(SPLASH_COUNT * 4);
      const moArr = new Float32Array(SPLASH_COUNT * 4);
      let si = 0;
      for (let ci = 0; ci < mainCurtains.length; ci++) {
        const [zc, width, reachD, bulge] = mainCurtains[ci];
        const count = curtainCounts[ci];
        for (let k = 0; k < count; k++) {
          const id = si + 1;
          const r1 = hash(id * 17 + 3, ci * 31 + 11);
          const r2 = hash(id * 29 + 5, ci * 47 + 19);
          const r3 = hash(id * 43 + 7, ci * 61 + 23);
          const r4 = hash(id * 59 + 11, ci * 73 + 37);
          const r5 = hash(id * 71 + 13, ci * 89 + 41);

          const uSpan = r1;
          const rz = zc + (uSpan - 0.5) * width * 0.98;
          const archFront = Math.sin(uSpan * Math.PI) * bulge;
          const impactX = brinkXAt(rz) + 0.6 + reachD;
          const role = k % 20;
          let ox, oy, oz, vx, vy, vz, signedRadius;

          if (role >= 14) {
            ox = impactX - 0.6 + r2 * 3.8;
            oy = SEA_LEVEL + 0.25 + r3 * 0.85;
            oz = wfZ + rz + (r4 - 0.5) * 1.6;
            vx = 1.0 + r3 * 2.6;
            vy = 2.8 + r4 * 3.2;
            vz = (r5 - 0.5) * 2.6;
            signedRadius = -(0.65 + r2 * 0.70);
          } else if (role >= 11) {
            const fallFrac = 0.25 + r2 * 0.60;
            ox = brinkXAt(rz) + 1.4 + reachD * Math.pow(fallFrac, 0.72) + archFront * Math.sin(fallFrac * Math.PI) + r3 * 0.8;
            oy = (UPPER_LAKE_Y - 0.8) + ((SEA_LEVEL + 1.5) - (UPPER_LAKE_Y - 0.8)) * Math.pow(fallFrac, 1.35);
            oz = wfZ + rz;
            vx = 1.8 + r3 * 2.8;
            vy = 0.4 + r4 * 2.0;
            vz = (r5 - 0.5) * 2.2;
            signedRadius = 0.08 + r2 * 0.09;
          } else {
            ox = impactX - 0.3 + r2 * 3.2;
            oy = SEA_LEVEL + 0.20 + r3 * 0.75;
            oz = wfZ + rz + (r4 - 0.5) * 1.5;
            vx = 2.2 + r3 * 5.2;
            vy = 5.4 + r4 * 5.8;
            vz = (r5 - 0.5) * 4.4;
            signedRadius = 0.09 + r2 * 0.11;
          }

          emArr[si * 4]     = ox;
          emArr[si * 4 + 1] = oy;
          emArr[si * 4 + 2] = oz;
          emArr[si * 4 + 3] = signedRadius;

          moArr[si * 4]     = vx;
          moArr[si * 4 + 1] = vy;
          moArr[si * 4 + 2] = vz;
          moArr[si * 4 + 3] = hash(id * 97 + 19, ci * 103 + 7);
          si++;
        }
      }
      sGeo.setAttribute('aEmitter', new T.InstancedBufferAttribute(emArr, 4));
      sGeo.setAttribute('aMotion', new T.InstancedBufferAttribute(moArr, 4));
      wfSplashInst = new T.InstancedMesh(sGeo, splashParticleMat, SPLASH_COUNT);
      const idS = new T.Matrix4();
      for (let i = 0; i < SPLASH_COUNT; i++) wfSplashInst.setMatrixAt(i, idS);
      wfSplashInst.instanceMatrix.needsUpdate = true;
      wfSplashInst.frustumCulled = false;
      wfSplashInst.castShadow = false;
      wfSplashInst.receiveShadow = false;
      wfSplashInst.name = 'waterfall-gpu-splash-arcs';
      wfSplashInst.userData.isGpuParticles = true;
      wfSplashInst.renderOrder = 5;
      wfSplashInst.raycast = () => {};
      wfGroup.add(wfSplashInst);
    }

    {
      const MIST_COUNT = 52;
      const mGeo = new T.PlaneGeometry(1.0, 1.0);
      const emArr = new Float32Array(MIST_COUNT * 4);
      const moArr = new Float32Array(MIST_COUNT * 4);
      for (let i = 0; i < MIST_COUNT; i++) {
        const seed = hash(i * 13 + 7, 41);
        const rz = -28.0 + (i / (MIST_COUNT - 1)) * 56.0 + (hash(i, 9) - 0.5) * 4.0;
        const ox = brinkXAt(rz) + 12.0 + hash(i, 17) * 8.0;
        const oy = SEA_LEVEL + 1.0 + hash(i, 29) * 2.5;
        const oz = wfZ + rz;
        const sz = 10.0 + hash(i, 31) * 8.0;
        emArr[i * 4] = ox; emArr[i * 4 + 1] = oy; emArr[i * 4 + 2] = oz; emArr[i * 4 + 3] = sz;
        moArr[i * 4] = 0.85 + hash(i, 43) * 1.1;
        moArr[i * 4 + 1] = 0.45 + hash(i, 47) * 0.65;
        moArr[i * 4 + 2] = (hash(i, 59) - 0.5) * 1.0;
        moArr[i * 4 + 3] = seed;
      }
      mGeo.setAttribute('aEmitter', new T.InstancedBufferAttribute(emArr, 4));
      mGeo.setAttribute('aMotion', new T.InstancedBufferAttribute(moArr, 4));
      wfMistInst = new T.InstancedMesh(mGeo, mistParticleMat, MIST_COUNT);
      const idM = new T.Matrix4();
      for (let i = 0; i < MIST_COUNT; i++) wfMistInst.setMatrixAt(i, idM);
      wfMistInst.instanceMatrix.needsUpdate = true;
      wfMistInst.frustumCulled = false;
      wfMistInst.name = 'waterfall-gpu-mist-cloud';
      wfMistInst.userData.isGpuParticles = true;
      wfMistInst.renderOrder = 6;
      wfMistInst.raycast = () => {};
      wfGroup.add(wfMistInst);
    }

    group.add(wfGroup);
    return wfGroup;
  }

  function updateWaterfallLOD(camPos) {
    if (!camPos) return;
    const d = Math.hypot(camPos.x - (-545), camPos.z - wfZ);
    const nextLod = d > 460 ? 0 : (d > 230 ? 1 : 2);
    if (nextLod === wfLodState) return;
    if (nextLod === 0) {
      if (wfGroup) wfGroup.visible = false;
      wfLodState = 0;
      return;
    }
    const wg = ensureWaterfallBuilt();
    wg.visible = true;
    const showParticles = nextLod === 2;
    if (wfSplashInst) wfSplashInst.visible = showParticles;
    if (wfMistInst) wfMistInst.visible = showParticles;
    wfLodState = nextLod;
  }

  // Forests & Coastal Boulders: supports IndexedDB binary cache + non-blocking progressive post-frame streaming!
  const tint = (g, hex) => {
    const c = new T.Color(hex);
    g = g.index ? g.toNonIndexed() : g;
    g.deleteAttribute('uv');
    g.setAttribute('color', new T.BufferAttribute(new Float32Array(g.attributes.position.count * 3).map((_, i) => [c.r, c.g, c.b][i % 3]), 3));
    return g;
  };

  let scatterMounted = false;
  let scatterStarted = false;
  const farCullChunks = [];
  const forestRoot = new T.Group();
  forestRoot.name = 'world-forest-3d-root';
  group.add(forestRoot);

  let lastCullX = 1e9, lastCullZ = 1e9, lastCullDist = -1, lastCullFx = 0, lastCullFz = 0;
  const { lod0OutStart, lod0OutEnd, lod1OutStart, lod1OutEnd } = WORLD_TREE_LOD_BANDS;
  const runUpdateCull = (camPos, maxDist = 1180, force = false, camFwd = null) => {
    if (!camPos) return;
    updateWaterfallLOD(camPos);
    if (!farCullChunks.length) return;
    let fx = 0, fz = 0, useFwd = false;
    if (camFwd) {
      const fl = Math.hypot(camFwd.x, camFwd.z);
      if (fl > 0.15) { fx = camFwd.x / fl; fz = camFwd.z / fl; useFwd = true; }
    }
    if (!force) {
      const dxC = camPos.x - lastCullX, dzC = camPos.z - lastCullZ;
      const fwdDot = useFwd ? (fx * lastCullFx + fz * lastCullFz) : 1.0;
      if (dxC * dxC + dzC * dzC < 12 && Math.abs(maxDist - lastCullDist) < 20 && fwdDot > 0.94) return;
    }
    lastCullX = camPos.x; lastCullZ = camPos.z; lastCullDist = maxDist;
    lastCullFx = useFwd ? fx : 0; lastCullFz = useFwd ? fz : 0;
    const farPad = useFwd ? 20 : 60;
    for (let i = 0; i < farCullChunks.length; i++) {
      const ch = farCullChunks[i];
      const dx = ch.cx - camPos.x, dz = ch.cz - camPos.z;
      const dist = Math.hypot(dx, dz);
      const pad = ch.radius + 12;
      const minD = Math.max(0, dist - pad);
      const maxD = dist + pad;
      const behindCam = useFwd && (dx * fx + dz * fz) < -(ch.radius + 18);
      if (behindCam || minD > maxDist + farPad) {
        if (ch.visMask !== 0) {
          ch.visMask = 0;
          if (ch.hasFullLod) {
            for (const m of ch.lod0Meshes) m.visible = false;
            for (const m of ch.lod1Meshes) m.visible = false;
          }
          for (const m of ch.lod2Meshes) m.visible = false;
        }
        continue;
      }
      if (!ch.hasFullLod) {
        if (ch.visMask !== 4) {
          ch.visMask = 4;
          for (const m of ch.lod2Meshes) m.visible = true;
        }
        continue;
      }
      // Smooth per-tree GPU Screen-Door Dithered Cross-Fade LOD:
      // Enable overlapping tiers ONLY when a cell straddles a transition band (105..148m or 235..285m);
      // everywhere else ONLY 1 single LOD tier is drawn!
      const show0 = minD < lod0OutEnd;
      const show1 = maxD > lod0OutStart && minD < lod1OutEnd;
      const show2 = maxD > lod1OutStart;
      const nextMask = (show0 ? 1 : 0) | (show1 ? 2 : 0) | (show2 ? 4 : 0);
      if (ch.visMask !== nextMask) {
        ch.visMask = nextMask;
        for (const m of ch.lod0Meshes) m.visible = show0;
        for (const m of ch.lod1Meshes) m.visible = show1;
        for (const m of ch.lod2Meshes) m.visible = show2;
      }
    }
  };

  const packSpots = (list) => {
    const arr = new Float32Array(list.length * 6);
    for (let i = 0; i < list.length; i++) {
      const s = list[i], o = i * 6;
      arr[o] = s.x; arr[o + 1] = s.y; arr[o + 2] = s.z;
      arr[o + 3] = s.s; arr[o + 4] = s.r; arr[o + 5] = s.color;
    }
    return arr;
  };
  const unpackSpots = (arr) => {
    const n = (arr.length / 6) | 0, out = new Array(n);
    for (let i = 0; i < n; i++) {
      const o = i * 6;
      out[i] = { x: arr[o], y: arr[o + 1], z: arr[o + 2], s: arr[o + 3], r: arr[o + 4], color: arr[o + 5] | 0 };
    }
    return out;
  };
  const packRocks = (list) => {
    const arr = new Float32Array(list.length * 7);
    for (let i = 0; i < list.length; i++) {
      const s = list[i], o = i * 7;
      arr[o] = s.x; arr[o + 1] = s.y; arr[o + 2] = s.z;
      arr[o + 3] = s.s; arr[o + 4] = s.r; arr[o + 5] = s.tone;
      arr[o + 6] = s.colors === RED_STONE ? 1 : 0;
    }
    return arr;
  };
  const unpackRocks = (arr) => {
    const n = (arr.length / 7) | 0, out = new Array(n);
    for (let i = 0; i < n; i++) {
      const o = i * 7;
      out[i] = { x: arr[o], y: arr[o + 1], z: arr[o + 2], s: arr[o + 3], r: arr[o + 4], tone: arr[o + 5], colors: arr[o + 6] > 0.5 ? RED_STONE : STONE };
    }
    return out;
  };

  const mountForestAndRocks = (spots, rocks) => {
    if (scatterMounted) return;
    scatterMounted = true;
    // Mobile RAM & GPU guard: thin distant background mountain forests to 10% density so iPhone/Android stays well under Safari's WebGL VRAM cap!
    if (globalThis.__ANPHIM_MOBILE__ && spots && typeof spots === 'object') {
      const liteSpots = {};
      for (const [k, arr] of Object.entries(spots)) {
        liteSpots[k] = Array.isArray(arr) ? arr.filter((_, idx) => idx % 10 === 0) : arr;
      }
      spots = liteSpots;
      if (Array.isArray(rocks)) rocks = rocks.filter((_, idx) => idx % 4 === 0);
    }
    const dummy = new T.Object3D(), c = new T.Color();
    const barkMat = getGhibliBarkMaterial();
    const whiteCol = new T.Color(0xffffff);

    // Spatial Grid Chunking helper (Anno 1800 pattern): groups instanced trees into tight cells
    // so WebGPU frustum-culls 70–85% of off-screen island forests & switches 3-tier True-3D LOD per cell!
    const chunkByCell = (items, cellSize) => {
      const cells = new Map();
      for (const s of items) {
        const key = `${Math.floor(s.x / cellSize)}_${Math.floor(s.z / cellSize)}`;
        let arr = cells.get(key);
        if (!arr) { arr = []; cells.set(key, arr); }
        arr.push(s);
      }
      return cells;
    };

    // Mounts a 100% True-3D `ez-tree` Spatial Grid Cell with 3-Tier LOD (LOD0 / LOD1 / LOD2 — ZERO 2D billboards!).
    // All 3 LOD tiers share the exact same precomputed `instanceMatrix`, `instanceColor`, and bounding volumes
    // so switching LODs per cell takes ~0ms CPU and zero extra matrix VRAM!
    const mount3DLodChunk = (cellSpots, kindName, cellKey, fv, variant, matPack, scaleMult, yDrop, isNeutralWhite, allowFullLod) => {
      const lods = variant?.lods;
      if (!cellSpots.length || !lods?.length) return;
      const n = cellSpots.length;
      const g2 = lods[2] || lods[0];
      const g1 = lods[1] || g2;
      const g0 = lods[0] || g2;
      if (!g2?.trunk || !g2?.leaf) return;

      const bark2Mat = allowFullLod ? matPack.lodBarkMats[2] : matPack.farBarkMat;
      const leaf2Mat = allowFullLod ? matPack.lodLeafMats[2] : matPack.farLeafMat;

      // Build shared instanceMatrix + instanceColor ONCE on LOD2 pair and reuse directly on LOD1/LOD0!
      const tm2 = new T.InstancedMesh(g2.trunk, bark2Mat, n);
      const lm2 = new T.InstancedMesh(g2.leaf, leaf2Mat, n);
      let sumX = 0, sumZ = 0;
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
      const liveY = new Float32Array(n);
      const liveSub = new Uint8Array(n);
      for (let i = 0; i < n; i++) {
        const s = cellSpots[i];
        const yLive = within(s.x, s.z, 0) ? ground(s.x, s.z) : s.y;
        const submerged = within(s.x, s.z, 0) && yLive < SEA_LEVEL + 0.65;
        liveY[i] = yLive;
        liveSub[i] = submerged ? 1 : 0;
        if (submerged) {
          dummy.position.set(s.x, -999, s.z);
          dummy.rotation.set(0, 0, 0);
          dummy.scale.set(0, 0, 0);
        } else {
          const sc = s.s * scaleMult;
          dummy.position.set(s.x, yLive - yDrop, s.z);
          dummy.rotation.set(0, s.r * Math.PI * 2, 0);
          dummy.scale.set(sc, sc * (0.92 + ((s.r * 7.13) % 1) * 0.20), sc);
        }
        dummy.updateMatrix();
        tm2.setMatrixAt(i, dummy.matrix);
        lm2.setMatrixAt(i, dummy.matrix);
        if (isNeutralWhite) {
          lm2.setColorAt(i, whiteCol);
        } else {
          const shade = 0.94 + (s.r - 0.5) * 0.12;
          lm2.setColorAt(i, c.setRGB(shade, shade, shade));
        }
        sumX += s.x;
        sumZ += s.z;
        if (s.x < minX) minX = s.x; if (s.x > maxX) maxX = s.x;
        if (s.z < minZ) minZ = s.z; if (s.z > maxZ) maxZ = s.z;
      }
      sculptSyncForestChunks.push({ spots: cellSpots, tm: tm2, lm: lm2, scaleMult, yDrop, minX, maxX, minZ, maxZ, liveY, liveSub });
      tm2.instanceMatrix.needsUpdate = true;
      lm2.instanceMatrix.needsUpdate = true;
      if (lm2.instanceColor) lm2.instanceColor.needsUpdate = true;
      tm2.computeBoundingBox();
      tm2.computeBoundingSphere();
      lm2.computeBoundingBox();
      lm2.computeBoundingSphere();

      const setupPair = (tm, lm, lodIdx, receiveSh) => {
        tm.name = `world-forest-${kindName}-trunks-l${lodIdx}-c${cellKey}-v${fv}`;
        lm.name = `world-forest-${kindName}-l${lodIdx}-c${cellKey}-v${fv}`;
        tm.castShadow = false; // Real trunk + leaf shadows are baked ONCE at boot into static depth shadow maps!
        lm.castShadow = false;
        tm.receiveShadow = receiveSh;
        lm.receiveShadow = receiveSh;
        tm.raycast = () => {};
        lm.raycast = () => {};
        tm.visible = false;
        lm.visible = false;
        forestRoot.add(tm, lm);
      };

      const cloneSharedPair = (tGeo, lGeo, bMat, lMat, lodIdx, receiveSh) => {
        const tm = new T.InstancedMesh(tGeo, bMat, n);
        const lm = new T.InstancedMesh(lGeo, lMat, n);
        tm.instanceMatrix = tm2.instanceMatrix;
        lm.instanceMatrix = lm2.instanceMatrix;
        lm.instanceColor = lm2.instanceColor;
        tm.boundingBox = tm2.boundingBox;
        tm.boundingSphere = tm2.boundingSphere;
        lm.boundingBox = lm2.boundingBox;
        lm.boundingSphere = lm2.boundingSphere;
        setupPair(tm, lm, lodIdx, receiveSh);
        return [tm, lm];
      };

      // Keep receiveShadow = true on LOD2 inside full-LOD island region (<=360m) so LOD1 <-> LOD2 has ZERO brightness jump!
      setupPair(tm2, lm2, 2, allowFullLod);
      const lod2Meshes = [tm2, lm2];
      let lod1Meshes = lod2Meshes;
      let lod0Meshes = lod2Meshes;
      if (allowFullLod) {
        lod1Meshes = cloneSharedPair(g1.trunk, g1.leaf, matPack.lodBarkMats[1], matPack.lodLeafMats[1], 1, true);
        lod0Meshes = cloneSharedPair(g0.trunk, g0.leaf, matPack.lodBarkMats[0], matPack.lodLeafMats[0], 0, true);
      }

      const cx = sumX / n;
      const cz = sumZ / n;
      farCullChunks.push({
        cx,
        cz,
        radius: lm2.boundingSphere ? lm2.boundingSphere.radius : 70,
        hasFullLod: allowFullLod,
        lod0Meshes,
        lod1Meshes,
        lod2Meshes,
        visMask: -1
      });
    };

    // Stylized Sonoran Desert flora for Red Canyon mesas (3 ultra-light InstancedMesh draw calls: Saguaro + Dry Grass + Desert Scrub!)
    const buildCactusGeo = () => {
      const parts = [];
      const addSeg = (g, hex) => parts.push(tint(g, hex));
      // Tall slender ribbed Saguaro trunk + rounded dome cap (dusty desert olive-sage like Sonoran reference!)
      addSeg(new T.CylinderGeometry(0.20, 0.27, 4.1, 8).translate(0, 2.05, 0), 0x628244);
      addSeg(new T.SphereGeometry(0.20, 8, 6).translate(0, 4.1, 0), 0x7e9e56);
      // Left graceful curved arm
      addSeg(new T.CylinderGeometry(0.14, 0.16, 0.68, 7).rotateZ(Math.PI / 2).translate(-0.42, 1.85, 0), 0x58783e);
      addSeg(new T.SphereGeometry(0.15, 7, 5).translate(-0.74, 1.85, 0), 0x58783e);
      addSeg(new T.CylinderGeometry(0.13, 0.15, 1.45, 7).translate(-0.74, 2.58, 0), 0x6b8c4a);
      addSeg(new T.SphereGeometry(0.13, 7, 5).translate(-0.74, 3.30, 0), 0x86a85c);
      // Right higher curved arm
      addSeg(new T.CylinderGeometry(0.13, 0.15, 0.60, 7).rotateZ(-Math.PI / 2).translate(0.38, 2.38, 0.06), 0x5d7d41);
      addSeg(new T.SphereGeometry(0.14, 7, 5).translate(0.66, 2.38, 0.06), 0x5d7d41);
      addSeg(new T.CylinderGeometry(0.12, 0.14, 1.18, 7).translate(0.66, 2.97, 0.06), 0x70924e);
      addSeg(new T.SphereGeometry(0.12, 7, 5).translate(0.66, 3.56, 0.06), 0x8cae60);
      const merged = mergeGeometries(parts, false);
      parts.forEach(p => p.dispose());
      return merged;
    };

    const buildDryGrassGeo = () => {
      const parts = [];
      const shades = [0xb68a44, 0xc99f54, 0x9e773a, 0xd4ae62];
      for (let k = 0; k < 7; k++) {
        const a = (k / 7) * Math.PI * 2 + (k % 2) * 0.25;
        const h = 0.72 + (k % 3) * 0.22;
        const tilt = 0.34 + (k % 2) * 0.18;
        const blade = new T.ConeGeometry(0.13, h, 4);
        blade.translate(0, h * 0.45, 0);
        blade.rotateZ(tilt);
        blade.rotateY(a);
        blade.translate(Math.cos(a) * 0.16, 0, Math.sin(a) * 0.16);
        parts.push(tint(blade, shades[k % shades.length]));
      }
      const merged = mergeGeometries(parts, false);
      parts.forEach(p => p.dispose());
      return merged;
    };

    const buildDesertScrubGeo = () => {
      const parts = [];
      const blobs = [
        [0, 0.36, 0, 0.78, 0.56, 0.76, 0x7c864e],
        [0.52, 0.28, 0.24, 0.56, 0.44, 0.52, 0x948d54],
        [-0.48, 0.26, -0.22, 0.54, 0.42, 0.54, 0x6b7745],
        [0.16, 0.54, -0.28, 0.44, 0.36, 0.44, 0xa8985c],
        [-0.22, 0.48, 0.36, 0.42, 0.34, 0.42, 0x898c52]
      ];
      for (const [bx, by, bz, sx, sy, sz, hex] of blobs) {
        const g = new T.IcosahedronGeometry(1, 1);
        g.scale(sx, sy, sz);
        g.translate(bx, by, bz);
        parts.push(tint(g, hex));
      }
      const merged = mergeGeometries(parts, false);
      parts.forEach(p => p.dispose());
      return merged;
    };

    for (const [kind, fullList] of Object.entries(spots)) {
      if (!fullList.length) continue;
      if (kind === 'cactus') {
        const cactusGeo = buildCactusGeo();
        const cactusMat = new T.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.80, metalness: 0.0 });
        const mesh = new T.InstancedMesh(cactusGeo, cactusMat, fullList.length);
        for (let i = 0; i < fullList.length; i++) {
          const s = fullList[i];
          dummy.position.set(s.x, s.y - 0.12, s.z);
          dummy.rotation.set(0, s.r * Math.PI * 2, 0);
          const sc = s.s * 0.88;
          dummy.scale.set(sc, sc * (0.82 + (s.r * 5.31 % 1) * 0.48), sc);
          dummy.updateMatrix();
          mesh.setMatrixAt(i, dummy.matrix);
          c.setHex(s.color).lerp(whiteCol, 0.58);
          mesh.setColorAt(i, c);
        }
        mesh.name = 'world-forest-cactus';
        mesh.userData.worldShadowCaster = true;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        mesh.raycast = () => {};
        group.add(mesh);
        continue;
      }
      if (kind === 'desertgrass' || kind === 'desertscrub') {
        const isScrub = kind === 'desertscrub';
        const dGeo = isScrub ? buildDesertScrubGeo() : buildDryGrassGeo();
        const dMat = new T.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.90, metalness: 0.0 });
        const mesh = new T.InstancedMesh(dGeo, dMat, fullList.length);
        for (let i = 0; i < fullList.length; i++) {
          const s = fullList[i];
          dummy.position.set(s.x, s.y - 0.06, s.z);
          dummy.rotation.set(0, s.r * Math.PI * 2, 0);
          const sc = s.s;
          dummy.scale.set(sc, sc * (0.82 + (s.r * 4.17 % 1) * 0.36), sc);
          dummy.updateMatrix();
          mesh.setMatrixAt(i, dummy.matrix);
          c.setHex(s.color).lerp(whiteCol, 0.60);
          mesh.setColorAt(i, c);
        }
        mesh.name = 'world-forest-' + kind;
        mesh.castShadow = isScrub;
        mesh.receiveShadow = true;
        mesh.raycast = () => {};
        group.add(mesh);
        continue;
      }
      const isSnowConifer = kind === 'snowconifer';
      const isFrostConifer = kind === 'frostconifer';
      const isPine = kind === 'conifer';

      // Split into walkable/flyable inner island (|x|,|z| <= 360 -> 96m Spatial Grid Cells with full 3-tier LOD0/1/2)
      // and far horizon mountain ridges (> 360m -> 160m cells with lightweight 100% 3D LOD2, ZERO 2D billboards!)
      const innerSpots = [];
      const outerSpots = [];
      for (const s of fullList) {
        if (Math.abs(s.x) <= 360 && Math.abs(s.z) <= 360) innerSpots.push(s);
        else outerSpots.push(s);
      }

      // 1. Broadleaf groves ('round'): 100% 3D ez-tree Oak & Sakura across the entire island via 3-tier Spatial Grid LOD!
      if (!isPine && !isSnowConifer && !isFrostConifer) {
        const matPack = getWorldEzTreeVariants('round');
        const variantsAll = [...matPack.greenVariants, matPack.blossomVariant];
        // Mount real lush `ez-tree` forest framing the 3-tier Ban Gioc waterfall crown, wings & mossy islets!
        if (wfTreeAnchors.length) {
          const wfPack = variantsAll[0];
          const wfLod = wfPack?.lods?.[1] || wfPack?.lods?.[0];
          if (wfLod?.trunk && wfLod?.leaf) {
            const nWf = wfTreeAnchors.length;
            const wfT = new T.InstancedMesh(wfLod.trunk, matPack.farBarkMat, nWf);
            const wfL = new T.InstancedMesh(wfLod.leaf, matPack.farLeafMat, nWf);
            for (let i = 0; i < nWf; i++) {
              const s = wfTreeAnchors[i];
              const sc = s.s * 0.82;
              dummy.position.set(s.x, s.y - 0.16, s.z);
              dummy.rotation.set(0, s.r * Math.PI * 2, 0);
              dummy.scale.set(sc, sc * (0.90 + ((s.r * 5.3) % 1) * 0.22), sc);
              dummy.updateMatrix();
              wfT.setMatrixAt(i, dummy.matrix);
              wfL.setMatrixAt(i, dummy.matrix);
              const shade = 0.90 + (s.r - 0.5) * 0.16;
              wfL.setColorAt(i, c.setRGB(shade, shade * 1.03, shade * 0.92));
            }
            wfT.instanceMatrix.needsUpdate = true;
            wfL.instanceMatrix.needsUpdate = true;
            if (wfL.instanceColor) wfL.instanceColor.needsUpdate = true;
            wfT.receiveShadow = true;
            wfL.receiveShadow = true;
            wfT.name = 'waterfall-ez-trees-trunks';
            wfL.name = 'waterfall-ez-trees-leaves';
            wfT.raycast = () => {};
            wfL.raycast = () => {};
            group.add(wfT, wfL);
          }
        }
        const mountBroadleafGroup = (listIn, cellSize, allowFullLod, keyTag) => {
          if (!listIn.length) return;
          for (const [cellKey, cellSpots] of chunkByCell(listIn, cellSize)) {
            const buckets = [[], [], []]; // v0..v1 lush green oaks, v2 sakura blossom oaks
            for (const s of cellSpots) {
              c.setHex(s.color);
              const isPink = c.r > c.g * 1.15;
              if (isPink) buckets[2].push(s);
              else buckets[Math.floor(s.r * 977) % 2].push(s);
            }
            for (let fv = 0; fv < variantsAll.length; fv++) {
              if (!buckets[fv].length) continue;
              mount3DLodChunk(
                buckets[fv], kind, `${keyTag}${cellKey}`, fv,
                variantsAll[fv], matPack, 0.78, 0.10, fv === 2, allowFullLod
              );
            }
          }
        };
        mountBroadleafGroup(innerSpots, 96, true, 'i');
        mountBroadleafGroup(outerSpots, 160, false, 'o');
        continue;
      }

      // 2. Alpine Pines ('conifer'), Near-Snow Frost Pines ('frostconifer'), and Winterland Snow Pines ('snowconifer'):
      //    100% True-3D tapered pine-needle conifers across the entire island via 3-tier Spatial Grid LOD!
      const ezKind = isSnowConifer ? 'snowpine' : (isFrostConifer ? 'frostpine' : 'pine');
      const matPack = getWorldEzTreeVariants(ezKind);
      const { variants } = matPack;
      const isNeutralTint = isSnowConifer || isFrostConifer;
      const mountConiferGroup = (listIn, cellSize, allowFullLod, keyTag) => {
        if (!listIn.length) return;
        for (const [cellKey, cellSpots] of chunkByCell(listIn, cellSize)) {
          for (let fv = 0; fv < variants.length; fv++) {
            const list = variants.length === 1
              ? cellSpots
              : cellSpots.filter(s => Math.floor(s.r * 977) % variants.length === fv);
            if (!list.length) continue;
            mount3DLodChunk(
              list, kind, `${keyTag}${cellKey}`, fv,
              variants[fv], matPack, 0.76, 0.12, isNeutralTint, allowFullLod
            );
          }
        }
      };
      mountConiferGroup(innerSpots, 96, true, 'i');
      mountConiferGroup(outerSpots, 160, false, 'o');
    }

    // 3. Coastal Coconut Palms (`palm-coconut`) spaced airily along the South & East golden sandy beach belt (2 InstancedMeshes total!)
    {
      const beachPalmPts = [
        // Wide airy sweep from south-west sandy edge -> south beach -> south-east bay curve -> east cove
        [-28, 118], [-14, 117], [0, 116], [13, 115], [27, 111], [41, 106],
        [55, 101], [68, 95], [79, 87], [87, 77], [92, 65], [95, 52],
        [-20, 125], [-6, 123], [8, 121], [22, 118], [36, 113], [50, 107],
        [64, 102], [75, 95], [85, 86], [92, 74], [97, 60]
      ];
      const palmSpots = [];
      for (let i = 0; i < beachPalmPts.length; i++) {
        const [bx, bz] = beachPalmPts[i];
        const r1 = hash(i * 17 + 3, 91);
        const r2 = hash(i * 29 + 7, 137);
        const px = bx + (r1 - 0.5) * 4.6;
        const pz = bz + (r2 - 0.5) * 4.6;
        const py = ground(px, pz);
        if (py < SEA_LEVEL + 0.55 || py > 5.8) continue;
        // Airy coastal spacing (>= 11.5m apart so palms never clump into a dense wall!)
        if (palmSpots.some(o => Math.hypot(o.x - px, o.z - pz) < 11.5)) continue;
        palmSpots.push({ x: px, y: py, z: pz, s: 0.72 + r1 * 0.24, rot: r2 * Math.PI * 2 });
      }
      if (palmSpots.length) {
        const palmSpec = EZ_TREE_STUDIO_SPECS.find(s => s.id === 'palm-coconut');
        const builtPalm = palmSpec ? buildEzTreeVariant(palmSpec, 0) : null;
        if (builtPalm?.tGeo && builtPalm?.lGeo) {
          const palmBarkMat = getGhibliPalmBarkMaterial();
          const palmLeafMat = getGhibliPalmMaterial();
          const pTrunk = new T.InstancedMesh(builtPalm.tGeo, palmBarkMat, palmSpots.length);
          const pLeaf = new T.InstancedMesh(builtPalm.lGeo, palmLeafMat, palmSpots.length);
          for (let i = 0; i < palmSpots.length; i++) {
            const p = palmSpots[i];
            p.liveY = p.y;
            p.liveSub = p.y < SEA_LEVEL + 0.50;
            dummy.position.set(p.x, p.y - 0.08, p.z);
            dummy.rotation.set(0, p.rot, 0);
            dummy.scale.set(p.s, p.s * (0.94 + (i % 3) * 0.07), p.s);
            dummy.updateMatrix();
            pTrunk.setMatrixAt(i, dummy.matrix);
            pLeaf.setMatrixAt(i, dummy.matrix);
          }
          pTrunk.instanceMatrix.needsUpdate = true;
          pLeaf.instanceMatrix.needsUpdate = true;
          pTrunk.castShadow = true;
          pTrunk.receiveShadow = true;
          pLeaf.castShadow = true;
          pLeaf.receiveShadow = true;
          pTrunk.name = 'world-beach-palms-trunk';
          pLeaf.name = 'world-beach-palms-fronds';
          sculptSyncPalms = { spots: palmSpots, trunk: pTrunk, leaf: pLeaf };
          group.add(pTrunk, pLeaf);
        }
      }
    }

    if (rocks.length) {
      const rockMat = attachWetRockTSL(
        new T.MeshStandardNodeMaterial({roughness: 0.86, metalness: 0.04, vertexColors: true, flatShading: false}),
        SEA_LEVEL,
        { coastalBoulders: true }
      );
      const rawRock = mergeVertices(new T.IcosahedronGeometry(1, 1));
      const rp = rawRock.attributes.position;
      for (let i = 0; i < rp.count; i++) {
        let vx = rp.getX(i), vy = rp.getY(i), vz = rp.getZ(i);
        const lump = 1.0
          + 0.14 * Math.sin(vx * 3.1 + vy * 2.4 + 0.6)
          + 0.11 * Math.cos(vz * 3.5 - vx * 2.2 + 1.4)
          + 0.07 * Math.sin((vx + vz) * 4.8 + vy * 3.2);
        vx *= lump * 1.06;
        vz *= lump * 0.90;
        vy *= lump * (vy < 0 ? 0.44 : 0.64);
        rp.setXYZ(i, vx, vy + 0.22, vz);
      }
      rawRock.computeVertexNormals();
      const rockGeo = tint(rawRock, 0xffffff);

      const allRocks = [];
      for (let idx = 0; idx < rocks.length; idx++) {
        const s = rocks[idx];
        allRocks.push(s);
        if (s.s > 1.05 && s.y < 1.2) {
          const ang = s.r * Math.PI * 2;
          const dist = s.s * 0.82;
          const cx = s.x + Math.cos(ang) * dist, cz = s.z + Math.sin(ang) * dist;
          allRocks.push({
            x: cx, y: Math.max(ground(cx, cz), -0.45), z: cz,
            s: s.s * (0.42 + s.tone * 0.22),
            r: (s.r + 0.37) % 1, tone: (s.tone + 0.43) % 1, colors: s.colors
          });
        }
      }

      const mesh = new T.InstancedMesh(rockGeo, rockMat, allRocks.length);
      for (let i = 0; i < allRocks.length; i++) {
        const s = allRocks[i];
        const yLive = within(s.x, s.z, 0) ? ground(s.x, s.z) : s.y;
        const hidden = within(s.x, s.z, 0) && yLive < -2.4;
        const targetY = Math.max(yLive, -0.45);
        s.liveY = targetY;
        s.liveHid = hidden;
        if (hidden) {
          dummy.position.set(s.x, -999, s.z);
          dummy.scale.set(0, 0, 0);
        } else {
          dummy.position.set(s.x, targetY - 0.14, s.z);
          dummy.rotation.set((s.tone - 0.5) * 0.28, s.r * Math.PI * 2, (s.r - 0.5) * 0.28);
          dummy.scale.set(s.s * (0.85 + s.tone * 0.42), s.s * (0.65 + s.r * 0.38), s.s * (0.88 + (1 - s.tone) * 0.35));
        }
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
        mesh.setColorAt(i, c.setHex(s.colors[Math.floor(s.tone * s.colors.length)]));
      }
      mesh.name = 'world-rocks';
      mesh.userData.shoreline = true;
      mesh.userData.worldShadowCaster = false;
      mesh.castShadow = false;
      mesh.receiveShadow = true;
      mesh.raycast = () => {};
      sculptSyncRocks = { rocks: allRocks, mesh };
      group.add(mesh);
    }
    // Activate initial 1-LOD-per-cell visibility BEFORE shadow baking & first frame!
    runUpdateCull(camera?.position || new T.Vector3(0, 60, 80), 1180, true);
    onScatterReady?.();
  };

  const computeAndMountScatter = (asyncChunked = false) => {
    if (scatterStarted) return;
    scatterStarted = true;
    const cachedS = cacheBundle?.scatter;
    if (cachedS?.conifer && cachedS?.frostconifer && cachedS?.snowconifer && cachedS?.round && cachedS?.cactus && cachedS?.desertgrass && cachedS?.desertscrub && cachedS?.rocks) {
      const mountCached = () => {
        const t0 = performance.now();
        mountForestAndRocks({
          conifer: unpackSpots(cachedS.conifer),
          frostconifer: unpackSpots(cachedS.frostconifer),
          snowconifer: unpackSpots(cachedS.snowconifer),
          round: unpackSpots(cachedS.round),
          cactus: unpackSpots(cachedS.cactus),
          desertgrass: unpackSpots(cachedS.desertgrass),
          desertscrub: unpackSpots(cachedS.desertscrub)
        }, unpackRocks(cachedS.rocks));
        console.log(`[WorldBackdrop] Restored cached 100% 3D LOD forests & boulders in ${Math.round(performance.now() - t0)}ms`);
      };
      if (asyncChunked && typeof requestAnimationFrame === 'function') requestAnimationFrame(mountCached);
      else mountCached();
      return;
    }

    const spots = {conifer: [], frostconifer: [], snowconifer: [], round: [], cactus: [], desertgrass: [], desertscrub: []};
    const rocks = [];
    const tScatter0 = performance.now();

    const plantRow = (x, lo, hi, step, skip) => {
      for (let z = -hi; z <= hi; z += step) {
        if (Math.max(Math.abs(x), Math.abs(z)) < lo) continue;
        const i = Math.round(x / step), j = Math.round(z / step);
        // Stronger organic jitter (0.94 * step) so scattered trees never align into visible straight rows
        const px = x + (hash(i, j + 91) - 0.5) * step * 0.94 + (hash(i * 3 + 7, j * 5 + 13) - 0.5) * step * 0.36;
        const pz = z + (hash(i + 57, j) - 0.5) * step * 0.94 + (hash(i * 5 + 19, j * 3 + 29) - 0.5) * step * 0.36;
        if (skip(px, pz) || rectGap(px, pz, world.campus) < 14 || world.onPad(px, pz, 2, false) || world.onRoad(px, pz, 4) || Math.abs(pz - terrain.riverZ(px)) < 11) continue;
        // Keep natural forest trees out of the Upper Highland Lake water & lower waterfall plunge basin (allow organic trees on dry hills around lake!)
        if (px > -710 && px < -472 && Math.abs(pz - terrain.riverZ(-540)) < 78) {
          const yChk = ground(px, pz);
          if (px < -532 ? yChk < 19.2 : Math.abs(pz - terrain.riverZ(-540)) < 42) continue;
        }
        const g = world.growth(px, pz);
        if (!g) continue;
        // Organic radial density feathering near the 300m inner-grid border (eliminates straight density cliff lines on distant hills!)
        let effDensity = g.density;
        if (lo === 0) {
          const edgeR = Math.max(Math.abs(px), Math.abs(pz)) + (fbm(px / 55, pz / 55, 2) - 0.5) * 44;
          if (edgeR > 235) {
            const fade = 1.0 - smooth((edgeR - 235) / 72) * 0.68;
            effDensity *= fade;
          }
        }
        if (hash(i + 13, j + 29) > effDensity) continue;
        const scale = 0.8 + hash(i + 3, j + 71) * 0.7 + (lo >= 420 ? 0.5 : (lo >= 300 ? 0.25 : 0));
        if (circulation && !circulation.clear(px, pz, scale * 1.8)) continue;
        const y = ground(px, pz);
        if (y < 1.2 || y > 60 || Math.abs(ground(px + 2, pz) - y) > 2.6 || Math.abs(ground(px, pz + 2) - y) > 2.6) continue;
        const radius = 1.5 * scale;
        if (world.onBeach(px, pz, y) || [[radius, 0], [-radius, 0], [0, radius], [0, -radius]].some(([dx, dz]) =>
          world.onBeach(px + dx, pz + dz, ground(px + dx, pz + dz)))) continue;
        if (g.kind === 'conifer' && rectGap(px, pz, world.campus) < 78 && pz > -88 && g.biome !== 'snow-mountain') continue;
        const pink = hash(i + 77, j + 19) < g.blossom;
        let bucket = pink ? 'round' : g.kind;
        if (!pink && g.kind === 'conifer') {
          const sz = world.snowZoneAt ? world.snowZoneAt(px, pz, y) : { snowGround: g.biome === 'snow-mountain' ? 1 : 0, nearSnow: false };
          if (sz.snowGround >= 0.32) {
            bucket = 'snowconifer';
          } else if (sz.nearSnow) {
            // Narrow sparse frost-pine border strictly hugging the snow edge
            bucket = 'frostconifer';
          } else if (
            (g.biome === 'snow-mountain' && pz > -165) ||
            (pz > -198 && px > -235 && y < 9.2 && g.biome !== 'red-canyon')
          ) {
            // Low green grassy meadows & access-road valley around Campus / Inverse / Film Studio / foot of K87K -> lush Oak trees!
            bucket = 'round';
          } else {
            bucket = 'conifer';
          }
        }
        const treeR = (bucket === 'cactus' ? 1.4 : bucket === 'round' ? 2.85 : 2.15) * scale;
        if (circulation?.claimTree && !circulation.claimTree(px, pz, treeR, 'world-forest')) continue;
        spots[bucket].push({x: px, y, z: pz, s: scale, r: hash(i + 7, j + 5), color: pink ? BLOSSOM[Math.floor(hash(i + 41, j + 2) * BLOSSOM.length)] : g.colors[Math.floor(hash(i + 41, j + 2) * g.colors.length)]});
        // Add Sonoran dry grass tufts & sagebrush scrub bushes around every Red Canyon cactus!
        if (bucket === 'cactus') {
          const grassColors = [0xc49a4e, 0xd4ad5e, 0xb08642];
          const scrubColors = [0x828c52, 0x999056, 0x717d48];
          const nGrass = 3 + Math.floor(hash(i + 101, j + 17) * 3);
          for (let k = 0; k < nGrass; k++) {
            const ang = hash(i * 13 + k, j * 7 + 3) * Math.PI * 2;
            const dist = 1.4 + hash(i * 5 + k, j * 11 + 9) * 5.2;
            const gx = px + Math.cos(ang) * dist, gz = pz + Math.sin(ang) * dist;
            const gy = ground(gx, gz);
            if (gy < 1.2 || world.onRoad(gx, gz, 3.0) || world.onPad(gx, gz, 2.0, true)) continue;
            spots.desertgrass.push({x: gx, y: gy, z: gz, s: 0.75 + hash(i + k * 7, j + 31) * 0.75, r: hash(i + k, j + 53), color: grassColors[(i + j + k) % grassColors.length]});
          }
          const nScrub = 1 + Math.floor(hash(i + 211, j + 43) * 2);
          for (let k = 0; k < nScrub; k++) {
            const ang = hash(i * 19 + k, j * 3 + 17) * Math.PI * 2;
            const dist = 2.0 + hash(i * 7 + k, j * 13 + 23) * 5.8;
            const sx = px + Math.cos(ang) * dist, sz = pz + Math.sin(ang) * dist;
            const sy = ground(sx, sz);
            if (sy < 1.2 || world.onRoad(sx, sz, 3.2) || world.onPad(sx, sz, 2.2, true)) continue;
            spots.desertscrub.push({x: sx, y: sy, z: sz, s: 0.70 + hash(i + k * 11, j + 67) * 0.70, r: hash(i + k * 3, j + 89), color: scrubColors[(i + j + k) % scrubColors.length]});
          }
        }
      }
    };

    const rockRow = (x) => {
      const i = Math.round(x / 4.5);
      for (let z = -300; z <= 300; z += 4.5) {
        const j = Math.round(z / 4.5);
        // Fast pre-reject: both shore (<0.34) and rocky (<0.08) require chance < 0.34 (skips 66% of terrain queries, 100% bit-identical!)
        const chance = hash(i + 15, j + 37);
        if (chance >= 0.34) continue;
        const px = x + (hash(i + 9, j + 61) - 0.5) * 4.5, pz = z + (hash(i + 83, j + 4) - 0.5) * 4.5;
        if (rectGap(px, pz, world.campus) < 16 || world.onPad(px, pz, 3, false) || world.onRoad(px, pz, 3.5) || world.onBeach(px, pz, 1.5)) continue;
        const y = ground(px, pz), river = Math.abs(pz - terrain.riverZ(px));
        if (Math.abs(ground(px + 2, pz) - y) > 2.0 || Math.abs(ground(px, pz + 2) - y) > 2.0) continue;
        const shore = y > -1.3 && y < 1.1 && (river < 9 ? chance < 0.2 : world.isSea(px, pz) && chance < 0.34), g = !shore && y > 4 && y < 70 ? world.growth(px, pz) : null;
        if (!shore && !(g?.rocky && chance < 0.08)) continue;
        if (!shore && g?.biome === 'red-canyon') {
          if (chance > 0.018 || Math.abs(ground(px + 2, pz) - y) > 0.55 || Math.abs(ground(px, pz + 2) - y) > 0.55) continue;
        }
        const big = hash(i + 51, j + 8);
        const scale = shore ? 0.7 + big * big * 2.2 : 0.7 + big * 1.8;
        if (circulation && !circulation.clear(px, pz, scale * 1.2)) continue;
        rocks.push({x: px, y: Math.max(y, shore ? -0.5 : y), z: pz, s: scale, r: hash(i + 2, j + 67), tone: hash(i + 19, j + 73), colors: g?.biome === 'red-canyon' ? RED_STONE : STONE});
      }
    };

    const finishScatter = () => {
      mountForestAndRocks(spots, rocks);
      console.log(`[WorldBackdrop] Streamed ${spots.conifer.length + spots.frostconifer.length + spots.snowconifer.length + spots.round.length} trees (conifer:${spots.conifer.length}, frostpine:${spots.frostconifer.length}, snowpine:${spots.snowconifer.length}, round:${spots.round.length}) & ${rocks.length} rocks in ${Math.round(performance.now() - tScatter0)}ms`);
      if (cacheBundle?.fingerprint) {
        const packed = {
          conifer: packSpots(spots.conifer),
          frostconifer: packSpots(spots.frostconifer),
          snowconifer: packSpots(spots.snowconifer),
          round: packSpots(spots.round),
          cactus: packSpots(spots.cactus),
          desertgrass: packSpots(spots.desertgrass),
          desertscrub: packSpots(spots.desertscrub),
          rocks: packRocks(rocks)
        };
        setTimeout(() => idbPutBlob(`scatter:${cacheBundle.fingerprint}`, packed), 200);
      }
    };

    const skipInner = (x, z) => Math.abs(x) < 70 && z > -70 && z < 56;
    const skipNone = () => false;

    if (!asyncChunked || typeof requestAnimationFrame !== 'function') {
      for (let x = -300; x <= 300; x += 4.5) plantRow(x, 0, 300, 4.5, skipInner);
      for (let x = -430; x <= 430; x += 9.5) plantRow(x, 300, 430, 9.5, skipNone);
      for (let x = -640; x <= 640; x += 17) plantRow(x, 430, 640, 17, skipNone);
      for (let x = -300; x <= 330; x += 4.5) rockRow(x);
      finishScatter();
      return;
    }

    // Progressive chunked scatter across animation frames (14ms budget/frame -> 0 UI stall!)
    const phases = [
      { kind: 'plant', x: -300, end: 300, step: 4.5, lo: 0, hi: 300, skip: skipInner },
      { kind: 'plant', x: -430, end: 430, step: 9.5, lo: 300, hi: 430, skip: skipNone },
      { kind: 'plant', x: -640, end: 640, step: 17, lo: 430, hi: 640, skip: skipNone },
      { kind: 'rock', x: -300, end: 330, step: 4.5 }
    ];
    let pIdx = 0;
    const stepChunk = () => {
      const budgetEnd = performance.now() + 14;
      while (pIdx < phases.length && performance.now() < budgetEnd) {
        const ph = phases[pIdx];
        if (ph.x > ph.end) { pIdx++; continue; }
        if (ph.kind === 'plant') plantRow(ph.x, ph.lo, ph.hi, ph.step, ph.skip);
        else rockRow(ph.x);
        ph.x += ph.step;
      }
      if (pIdx < phases.length) {
        requestAnimationFrame(stepChunk);
      } else {
        finishScatter();
      }
    };
    requestAnimationFrame(stepChunk);
  };

  if (!deferScatter) {
    computeAndMountScatter(false);
  }
  group.userData.startScatterStream = () => computeAndMountScatter(true);
  group.userData.isScatterReady = () => scatterMounted;

  // The view reaches the far mountains, and the camera stays over the land that is drawn in full.
  if (camera) {
    camera.far = Math.max(camera.far, reach * 2);
    if (camera.isOrthographicCamera) camera.near = -reach * 1.5;
    camera.updateProjectionMatrix();
  }
  if (controls) {
    const lim = [x0 - 60, Math.min(z0 - 60, -300), x1 + 60, Math.max(z1 + 60, 720)], d = new T.Vector3();
    controls.addEventListener('change', () => {
      d.set(T.MathUtils.clamp(controls.target.x, lim[0], lim[2]) - controls.target.x, 0, T.MathUtils.clamp(controls.target.z, lim[1], lim[3]) - controls.target.z);
      if (d.lengthSq() === 0) return;
      controls.target.add(d);
      controls.object.position.add(d);
    });
  }
  group.userData.setSunDir = (dir) => {
    if (dir) waterUniforms.uSunDir.value.copy(dir).normalize();
  };
  group.userData.tick = (t, nightAmt = 0, goldenAmt = 0) => {
    waterUniforms.uTime.value = t;
    waterUniforms.uNight.value = nightAmt;
    if (waterUniforms.uGolden) waterUniforms.uGolden.value = goldenAmt;
  };
  group.userData.updateCull = runUpdateCull;
  group.userData.syncTerrain = syncBackdropToTerrain;
  return group;
}
