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
import {createGhibliTreeParts, getGhibliBarkMaterial, getGhibliCanopyMaterial, getGhibliPineMaterial, getGhibliSnowPineMaterial} from './ghibli-foliage.js';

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
// Inigo Quilez Analytic Value Noise + Exact 2D Derivative [val, dx, dz] (iquilezles.org/articles/morenoise)
function noised(x, z) {
  const i = Math.floor(x), j = Math.floor(z);
  const fx = x - i, fz = z - j;
  const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const v = fz * fz * fz * (fz * (fz * 6 - 15) + 10);
  const du = 30 * fx * fx * (fx * (fx - 2) + 1);
  const dv = 30 * fz * fz * (fz * (fz - 2) + 1);
  const a = hash(i, j), b = hash(i + 1, j), c = hash(i, j + 1), d = hash(i + 1, j + 1);
  const k0 = a, k1 = b - a, k2 = c - a, k3 = a - b - c + d;
  return [k0 + k1 * u + k2 * v + k3 * u * v, du * (k1 + k3 * v), dv * (k2 + k3 * u)];
}
// Inigo Quilez Analytic-Derivative Erosion FBM: steep slopes damp higher octaves -> natural eroded scree chutes & sharp ridges!
function erodedFbm(x, z, octaves = 5, slopeDamp = 1.55) {
  let sum = 0, amp = 0.5, total = 0, dx = 0, dz = 0;
  let px = x, pz = z;
  for (let o = 0; o < octaves; o++) {
    const n = noised(px, pz);
    dx += n[1];
    dz += n[2];
    sum += amp * n[0] / (1 + slopeDamp * (dx * dx + dz * dz));
    total += amp;
    const nx = (0.8 * px - 0.6 * pz) * 2.02 + 13.7;
    const nz = (0.6 * px + 0.8 * pz) * 2.02 - 9.3;
    px = nx; pz = nz;
    amp *= 0.5;
  }
  return sum / total;
}
const rectGap = (x, z, r) => Math.hypot(Math.max(r[0] - x, 0, x - r[2]), Math.max(r[1] - z, 0, z - r[3]));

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
  plain: {rise: () => 0},
  meadow: {rise: (x, z) => 1 + 4 * fbm(x / 70, z / 70), trees: ['round', 0.22, [0x58a04c, 0x6db553, 0x4d9244]]},
  grassland: {pad: 0x9ccb6b, wild: 0x8fcc5f, rise: (x, z) => 1 + 6 * fbm(x / 85, z / 85), trees: ['round', 0.13, [0x5aa64a, 0x77b955]], blossom: 0.2},
  'flower-hills': {pad: 0xc9dd9c, wild: 0xb4d28a, rise: (x, z) => 1.5 + 11 * Math.pow(fbm(x / 34, z / 34, 2), 1.4), trees: ['round', 0.14, [0xf3a6c4, 0xf7c1d6, 0xe98bb2]]},
  'snow-mountain': {pad: 0xeef4f9, wild: 0xeef4f9, rise: (x, z, distant) => {
    const near = ridged(x / 72, z / 72, 3, 0.24) * 0.68 + erodedFbm(x / 58, z / 58, 4, 1.6) * 0.32;
    const ridge = distant ? T.MathUtils.lerp(near, ridged(x / 68, z / 68, 4, 0.22) * 0.62 + erodedFbm(x / 54, z / 54, 5, 1.8) * 0.38, distant) : near;
    return 2 + (8 + 52 * distant) * Math.pow(ridge, 1.12);
  }, trees: ['conifer', 0.3, [0x2f5d4a, 0x3b6b58, 0xdfeaf0]]},
  'film-set': {pad: 0x92bd69, wild: 0x78ae52, rise: (x, z) => 1 + 4.8 * erodedFbm(x / 52, z / 52, 4, 1.45), trees: ['conifer', 0.48, [0x2f7045, 0x3d8350]]},
  'pine-forest': {pad: 0x6a9f58, wild: 0x528a4c, rise: (x, z) => 4 + 17.5 * (erodedFbm(x / 56, z / 56, 5, 1.65) * 0.68 + ridged(x / 84, z / 84, 3, 0.28) * 0.32), trees: ['conifer', 0.85, [0x2e6140, 0x3a7049, 0x285538]]},
  'red-canyon': {pad: 0xd8ad82, wild: 0xc27d52, rise: (x, z, distant) => {
    const t = (5 + 30 * domainWarpFbm(x / 68, z / 68, 0.35, 3)) / 7;
    return T.MathUtils.lerp(2 + 3 * fbm(x / 68, z / 68), 7 * Math.max(0, t - 0.65), distant);
  }, trees: ['round', 0.03, [0x8a9a4c]]},
  'tropical-beach': {pad: 0xf0deb0, wild: 0x8ccb62, rise: (x, z) => 0.4 + 1.2 * fbm(x / 30, z / 30), trees: ['round', 0.16, [0x3fa05a, 0x4fb267]]},
  // Inigo Quilez eroded foothills rising into sharp dendritic alpine spines towards the horizon.
  highland: {wild: 0x5aa052, rise: (x, z) => {
    const eroded = erodedFbm(x / 108, z / 108, 5, 1.75);
    const peaks = ridged(x / 170, z / 170, 4, 0.16);
    return 4 + (24 * eroded + 28 * peaks * (0.42 + 0.58 * eroded)) * smooth((Math.hypot(x, z) - 165) / 250);
  }, trees: ['conifer', 0.55, [0x2f6b45, 0x3d7c4f]]},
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
// East of VistaX, give the headland a broad natural sandy cove slope tapering gracefully into turquoise shallows.
function eastIslandShore(x, z, y) {
  const east = x - ISLAND[2];
  if (east <= -8 || east >= 54 || z <= -50 || z >= 46) return y;
  const along = smooth((z + 50) / 14) * (1 - smooth((z - 28) / 18));
  const across = smooth((east + 8) / 10) * (1 - smooth((east - 42) / 12));
  const shore = 14 + 4.5 * Math.cos((z + 8) / 19) + 2.5 * Math.sin(z / 11);
  const slope = SEA_LEVEL + 4.2 * Math.tanh((shore - east) / 13.5);
  return T.MathUtils.lerp(y, slope, along * across);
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
  ].filter(m => m.kind === 'beach' && m.at);
  // Continuous sweeping South-East Campus golden beach belt (from the south river mouth, wrapping broadly around the beach cove & tapering smoothly up the East shore toward the bridge!)
  // Each control point: [worldX, worldZ, landwardSandDepth, seawardShallowReach]
  const SOUTH_BEACH_BELT = [
    [6, 126, 15.0, 14.0],
    [28, 122, 16.5, 15.0],
    [52, 115, 17.5, 16.0],
    [74, 104, 17.5, 16.0],
    [89, 88, 13.5, 13.0],
    [96, 70, 9.0, 10.0],
    [101, 52, 4.0, 6.0]
  ];
  function southBeachBeltInfo(x, z) {
    if (x < -14 || x > 128 || z < 38 || z > 152) return null;
    let bestD2 = Infinity, bestSigned = 0, bestLandW = 0, bestSeaW = 0, bestT = 0;
    const totalSegs = SOUTH_BEACH_BELT.length - 1;
    for (let i = 0; i < totalSegs; i++) {
      const a = SOUTH_BEACH_BELT[i], b = SOUTH_BEACH_BELT[i + 1];
      const dx = b[0] - a[0], dz = b[1] - a[1], l2 = dx * dx + dz * dz || 1;
      const t = T.MathUtils.clamp(((x - a[0]) * dx + (z - a[1]) * dz) / l2, 0, 1);
      const px = a[0] + dx * t, pz = a[1] + dz * t;
      const vx = x - px, vz = z - pz;
      const d2 = vx * vx + vz * vz;
      if (d2 < bestD2) {
        bestD2 = d2;
        const len = Math.sqrt(l2);
        // Outward seaward normal to the right of polyline direction (from West-South -> East-North): (-dz/len, +dx/len) -> points South-East into ocean!
        const nx = -dz / len, nz = dx / len;
        bestSigned = vx * nx + vz * nz; // > 0 = seaward, < 0 = landward
        bestLandW = a[2] + (b[2] - a[2]) * t;
        bestSeaW = a[3] + (b[3] - a[3]) * t;
        bestT = (i + t) / totalSegs;
      }
    }
    const dist = Math.sqrt(bestD2);
    // Longitudinal end taper: blends seamlessly into the river mouth (x~6) and tapers smoothly to 0 just south of bridge (t=1)
    const endFade = (1 - smooth((bestT - 0.80) / 0.20)) * smooth((x + 2) / 14);
    if (endFade <= 0 || dist > Math.max(bestLandW, bestSeaW) + 14) return null;
    return {signed: bestSigned, dist, landW: bestLandW, seaW: bestSeaW, t: bestT, endFade};
  }
  const slots = (plan?.slots || []).map(slot => {
    const f = slotFrame(slot, tpl), [cx, cz] = f.center, [hx, hz] = f.halfExtent;
    const land = LAND[slot.landscape] ? slot.landscape : 'meadow';
    const occupied = Boolean(slot.clientId);
    // `core` is how far a point lies outside the district's land (the strip along its road), `pad` the same for its level ground.
    return {land, named: !!LAND[slot.landscape], occupied, core: f.gap, gap: f.gap, pad: (x,z) => Math.max(0,f.gap(x,z)-4), box: [cx-hx-4,cz-hz-4,cx+hx+4,cz+hz+4], y:f.y, height:f.height, tier:slot.road?.tierRise||0};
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
      y += open * (hills * (1 + 1.5 * smooth((Math.hypot(x, z) - 260) / 380)) * smooth((Math.abs(z - riverZ(x)) - 9) / 60) + deep);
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
      {
        let d = Infinity;
        for (let i = 0; i < STRAIT.points.length - 1; i++) {
          const [ax, az] = STRAIT.points[i], [bx, bz] = STRAIT.points[i + 1], dx = bx - ax, dz = bz - az, t = T.MathUtils.clamp(((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz), 0, 1);
          d = Math.min(d, Math.hypot(x - ax - t * dx, z - az - t * dz));
        }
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
        const dx = x - beach.at[0], dz = z - beach.at[1], a = (beach.turn || 0) * Math.PI / 180;
        const u = dx * Math.cos(a) - dz * Math.sin(a), v0 = dx * Math.sin(a) + dz * Math.cos(a);
        const half = (beach.width || 34) / 2;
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
      {
        const sb = southBeachBeltInfo(x, z);
        if (sb) {
          const s = sb.signed; // < 0 landward, 0 = upper waterline crest, > 0 seaward
          const landEdge = -sb.landW;
          const rampOuter = landEdge - 10.0;
          const shoreEdge = 4.2;
          const across = smooth((s - rampOuter) / 9.5) * (1 - smooth((s - (shoreEdge + sb.seaW)) / 10.0));
          const w = sb.endFade * across;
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
    // A district's own ground is level right up to its gate: the road bed stops at the edge of the plot.
    if (cut) for (const s of slots) {
      const d = s.core(x, z);
      if (d < 4) cut *= smooth(d / 4);
    }
    if (!cut) return y;
    let level = 0, total = 0;
    for (let i = 0; i < beds.length; i += 2) {
      const k = Math.exp((nearest - beds[i]) / 1.5);
      level += k * beds[i + 1];
      total += k;
    }
    return y + (level / total - y) * cut;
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
    const rock = lin(0x758e9c), snow = lin(0xf1f8ff), ice = lin(0x94c6d8), sand = lin(0xf3e2b4), seabed = lin(0xd9cf9c), abyss = lin(0x14508f), cliff = lin(0x9d8a72), clay = lin(0x8e4228), sandstone = lin(0xbe7446), flowers = FLOWERS.map(lin), gold = lin(0xd8d27a), mesaTop = lin(0xd6a675);
    for (let i = 0; i < n; i++) {
      const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2];
      const open = smooth(rectGap(x, z, CAMPUS) / 22);
      if (open <= 0) continue;
      const nx = normal[i * 3], ny = normal[i * 3 + 1], nz = normal[i * 3 + 2], slope = Math.hypot(nx, nz) / Math.max(ny, 0.05);
      const lit = nx * SUN[0] + ny * SUN[1] + nz * SUN[2];
      const drift = fbm(x / 42, z / 42, 2) - 0.5;
      const frost = smooth((0.65 - lit) / 0.65) * 0.38;
      const snowAt = into => into.copy(snow).lerp(ice, frost).lerp(rock, smooth((slope - 0.88 + drift * 0.22) / 0.85) * 0.72);
      blend(x, z);
      c.setRGB(0, 0, 0);
      let cover = 0;
      for (let k = 0; k < anchors.length; k++) {
        const w = weights[k];
        if (w < 0.01) continue;
        const a = anchors[k], name = a.land, set = colour[name];
        const inside = a.pad && a.named && a.occupied ? 1 - smooth(a.core(x, z) / 9) : 0;
        if (!set.wild && !(set.pad && inside)) continue;
        t.copy(set.wild || set.pad);
        if (name === 'snow-mountain') snowAt(t);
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
          t.lerp(s1.setHex(0x88b856), ridgeSun * smooth((y - 14) / 24) * 0.18);
          t.lerp(s1.setHex(0x528240), smooth((slope - 0.82) / 0.9) * 0.34);
        }
        // Independent moisture biome field (CK42BB procedural-landscapes): lush emerald in moist hollows, warm golden-olive on sun-exposed crests.
        if (name === 'meadow' || name === 'highland' || name === 'pine-forest' || name === 'grassland' || name === 'film-set' || name === 'flower-hills') {
          const moisture = fbm(x / 88 + 19.3, z / 88 - 27.1, 3);
          const hillSun = smooth((lit - 0.25) / 0.65);
          t.multiplyScalar(0.92 + 0.12 * hillSun);
          t.lerp(s1.setHex(0x4b8944), smooth((moisture - 0.56) / 0.28) * 0.22);
          t.lerp(s1.setHex(0xa2c45e), smooth((0.44 - moisture) / 0.28) * hillSun * 0.18);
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
        c.lerp(snowAt(t), geologyPaint.snow);
        cover = Math.max(cover, geologyPaint.snow);
      }
      // The snow line: high ground beside the snow mountains is snow too, whatever grows lower down.
      let snowy = 0;
      for (let k = 0; k < anchors.length; k++) if (anchors[k].land === 'snow-mountain') snowy += weights[k];
      const white = smooth((y - 7 + drift * 4) / 15) * smooth(snowy / 0.2);
      if (white > 0) {
        c.lerp(snowAt(t), white);
        cover = Math.max(cover, white);
      }
      // Every coastal & lagoon shoreline with waves gets a warm golden sandy beach rim transitioning into wet sand & shallows.
      const depth = SEA_LEVEL - y;
      const coast = coastInfluence(x, z);
      let shore = sandCover(x, z, depth, coast);
      // Paint authored swimmable beaches with a wide, organic grass-to-sand feather following the natural coastal curve (ZERO abrupt color cut!)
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
      // Keep riverbed sand strictly inside the submerged channel (grassy banks beside the stream stay lush green!)
      const river = Math.abs(z - riverZ(x));
      if (depth > -0.15 && river < 8) {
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
    // Forest groves follow the authored geology rather than a rectangular rim.
    const kind = sculpted.biome(x,z) || anchors[blend(x,z)].land;
    const land = LAND[kind];
    if (!land.trees) return null;
    const roadside = (1-smooth((roadGap(x,z)-5)/17)) * (land === LAND['snow-mountain'] || land === LAND['red-canyon'] ? 0 : 1);
    const grove = smooth((fbm(x/26+22,z/26+6,2)-.28)/.4);
    // Keep pink blossom trees strictly on the east VistaX / 9Kolor island; mainland trees stay green.
    const allowPink = onPinkIsland(x, z);
    const colors = !allowPink && kind === 'flower-hills' ? [0x5aa64a, 0x77b955] : land.trees[2];
    const blossom = allowPink ? Math.max(land.blossom || 0, roadside * .26) : 0;
    return {kind: land.trees[0], biome:kind, density: Math.min(.95,land.trees[1]*(.3+1.35*grove)+roadside*.36), colors, blossom, rocky: ['snow-mountain','red-canyon','highland'].includes(kind)};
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

  const onPad = (x, z, margin = 0, includeReserve = true) => slots.some(s => (includeReserve || s.occupied) && s.pad(x, z) <= margin);
  const onRoad = (x, z, margin = 0) => roadGap(x,z) < margin;
  return {shape, paint, bakeSplatmap, growth, isSea, onBeach, deck, onPad, onRoad, landformDetail:sculpted.detail, campus: CAMPUS};
}

/** The land past the campus ground, the sea, the river's upper course and the forests. */
export function createWorldBackdrop({scene, terrain, camera, controls, circulation, reach = 2000}) {
  const world = terrain.world, group = new T.Group();
  group.name = 'world-backdrop';
  scene.add(group);
  if (!world || !terrain.seam) return group;
  const box = new T.Box3().setFromBufferAttribute(new T.BufferAttribute(terrain.basePosArray, 3)), x0 = box.min.x, x1 = box.max.x, z0 = box.min.z, z1 = box.max.z;
  const within=(x,z,m)=>x>x0+m&&x<x1-m&&z>z0+m&&z<z1-m;

  const geo=buildBackdropGrid(terrain,reach,hash),pos=geo.attributes.position.array,col=geo.attributes.color.array;
  terrain.seam.shade(geo.attributes.position, geo.attributes.normal);
  world.paint(pos, col, geo.attributes.normal.array, terrain.materials[0].color);
  const land = new T.Mesh(geo, terrain.materials[0]);
  land.name = 'world-land';
  land.userData.worldShadowCaster = true;
  land.castShadow = true;
  land.receiveShadow = true;
  group.add(land);

  // Pre-bake ultra-lightweight 256x256 shoreline depth map (256KB VRAM, ~5ms once at boot, 1 texture fetch/px = 60fps!)
  // Encodes waterDepth = SEA_LEVEL - ground(x, z) across [-340..360, -340..360] mapped from [-2.0m..+12.0m] -> [0..255].
  const ground = (x, z) => within(x, z, 0) ? terrain.height(x, z) : terrain.designHeight(x, z);
  const DEPTH_RES = 256, DEPTH_MIN_X = -340, DEPTH_MAX_X = 360, DEPTH_MIN_Z = -340, DEPTH_MAX_Z = 360;
  const DEPTH_MIN_VAL = -2.0, DEPTH_MAX_VAL = 12.0;
  const depthBytes = new Uint8Array(DEPTH_RES * DEPTH_RES * 4);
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
  const depthTex = new T.DataTexture(depthBytes, DEPTH_RES, DEPTH_RES, T.RGBAFormat);
  depthTex.minFilter = T.LinearFilter;
  depthTex.magFilter = T.LinearFilter;
  depthTex.wrapS = T.ClampToEdgeWrapping;
  depthTex.wrapT = T.ClampToEdgeWrapping;
  depthTex.needsUpdate = true;

  // Bake a 100% seamless tileable 256x256 multi-directional Phillips/Gerstner ocean wave map ONCE at boot (~8ms, 256KB VRAM!)
  // R,G = 3D wave slope normal (dH/dx, dH/dz), B = wave height, A = sharpened crest ridge mask (for organic broken whitecaps!).
  // Sampled at 3 irrational cross-rotated scales with hardware mipmaps -> rich tactile ocean waves at EVERY zoom with ZERO tiling & 60fps!
  const WAVE_RES = 256;
  const waveH = new Float32Array(WAVE_RES * WAVE_RES);
  // 18 non-aligned integer-frequency wave trains (broad swells + crossing chop + fine ripples -> zero grid/stripes!)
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
        // Trochoidal ocean profile: broad rounded troughs + sharper organic wave crests
        h += amp * Math.pow(s, 1.55);
      }
      waveH[j * WAVE_RES + i] = h;
      if (h < wMin) wMin = h;
      if (h > wMax) wMax = h;
    }
  }
  const wSpan = Math.max(1e-4, wMax - wMin);
  for (let idx = 0; idx < waveH.length; idx++) waveH[idx] = (waveH[idx] - wMin) / wSpan;
  const waveBytes = new Uint8Array(WAVE_RES * WAVE_RES * 4);
  for (let j = 0; j < WAVE_RES; j++) {
    const jm = (j - 1 + WAVE_RES) & 255, jp = (j + 1) & 255;
    for (let i = 0; i < WAVE_RES; i++) {
      const im = (i - 1 + WAVE_RES) & 255, ip = (i + 1) & 255;
      const hC = waveH[j * WAVE_RES + i];
      const dx = (waveH[j * WAVE_RES + ip] - waveH[j * WAVE_RES + im]) * 9.5;
      const dz = (waveH[jp * WAVE_RES + i] - waveH[jm * WAVE_RES + i]) * 9.5;
      const ridge = Math.pow(Math.max(0, (hC - 0.36) / 0.64), 1.85);
      const o = (j * WAVE_RES + i) * 4;
      waveBytes[o]     = Math.max(0, Math.min(255, Math.round((dx * 0.5 + 0.5) * 255)));
      waveBytes[o + 1] = Math.max(0, Math.min(255, Math.round((dz * 0.5 + 0.5) * 255)));
      waveBytes[o + 2] = Math.max(0, Math.min(255, Math.round(hC * 255)));
      waveBytes[o + 3] = Math.max(0, Math.min(255, Math.round(ridge * 255)));
    }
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
  const waterUniforms = {
    uTime: {value: 0},
    uNight: {value: 0},
    uSunDir: {value: new T.Vector3(-80, 130, 70).normalize()},
    uSkyTint: {value: new T.Color(0x9bd8f5)},
    uDeepTint: {value: new T.Color(0x105b9c)},
    uDepthMap: {value: depthTex},
    uWaveTex: {value: waveTex},
    uDepthBounds: {value: new T.Vector4(DEPTH_MIN_X, DEPTH_MIN_Z, 1 / (DEPTH_MAX_X - DEPTH_MIN_X), 1 / (DEPTH_MAX_Z - DEPTH_MIN_Z))}
  };
  const seaMat = new T.MeshStandardMaterial({
    color: 0x2095d8,
    roughness: 0.11,
    metalness: 0.16,
    envMapIntensity: 1.15,
    transparent: true,
    opacity: 0.94,
    depthWrite: false
  });
  seaMat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = waterUniforms.uTime;
    shader.uniforms.uNight = waterUniforms.uNight;
    shader.uniforms.uSunDir = waterUniforms.uSunDir;
    shader.uniforms.uSkyTint = waterUniforms.uSkyTint;
    shader.uniforms.uDeepTint = waterUniforms.uDeepTint;
    shader.uniforms.uDepthMap = waterUniforms.uDepthMap;
    shader.uniforms.uWaveTex = waterUniforms.uWaveTex;
    shader.uniforms.uDepthBounds = waterUniforms.uDepthBounds;
    shader.vertexShader =
      'varying vec3 vWaterWPos;\n' +
      shader.vertexShader.replace(
        '#include <worldpos_vertex>',
        '#include <worldpos_vertex>\n vWaterWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;'
      );
    shader.fragmentShader =
      `uniform float uTime, uNight;
       uniform vec3 uSunDir, uSkyTint, uDeepTint;
       uniform sampler2D uDepthMap, uWaveTex;
       uniform vec4 uDepthBounds;
       varying vec3 vWaterWPos;
       float sampleWaterDepth(vec2 wp){
         vec2 uv = (wp - uDepthBounds.xy) * uDepthBounds.zw;
         float inBounds = step(0.0, uv.x) * step(uv.x, 1.0) * step(0.0, uv.y) * step(uv.y, 1.0);
         float enc = texture2D(uDepthMap, clamp(uv, 0.002, 0.998)).r;
         float d = mix(${DEPTH_MIN_VAL.toFixed(1)}, ${DEPTH_MAX_VAL.toFixed(1)}, enc);
         // Smoothly transition into deep open sea outside the 700m x 700m baked island window
         float edgeFade = smoothstep(0.0, 0.04, min(min(uv.x, 1.0 - uv.x), min(uv.y, 1.0 - uv.y))) * inBounds;
         return mix(9.5, d, edgeFade);
       }
       float wRiverZ(float x){
         float t = clamp((x + 72.0) / 52.0, 0.0, 1.0);
         float s = t * t * (3.0 - 2.0 * t);
         return 126.0 + 22.0 * s + 6.0 * sin(x * 0.041 + 0.4) + 2.6 * sin(x * 0.093 + 1.1) + 1.1 * sin(x * 0.19);
       }
       float wRiverR(float x){
         return 3.2 + 0.55 * sin(x * 0.035) + 0.35 * cos(x * 0.083);
       }
       vec2 wHash2(vec2 p){
         vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
         p3 += dot(p3, p3.yzx + 33.33);
         return fract((p3.xx + p3.yz) * p3.zy);
       }
       // Fast 2D cloud-reflection value noise for Ghibli sky-cloud water reflections (matches skyDome!)
       float wHash1(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
       float wNoise(vec2 p){
         vec2 i = floor(p), f = fract(p);
         f = f * f * (3.0 - 2.0 * f);
         return mix(mix(wHash1(i), wHash1(i + vec2(1.0, 0.0)), f.x), mix(wHash1(i + vec2(0.0, 1.0)), wHash1(i + vec2(1.0, 1.0)), f.x), f.y);
       }
       float wCloudFbm(vec2 p){
         float a = 0.52, v = 0.0;
         mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
         for(int i = 0; i < 4; i++){ v += a * wNoise(p); p = rot * p * 2.08 + vec2(7.3, 13.1); a *= 0.48; }
         return v;
       }
       // Animated Voronoi cellular caustics for living sunlit water webs.
       float waterCaustic(vec2 p, float t){
         vec2 ip = floor(p), fp = fract(p);
         float md = 8.0;
         for (int j = -1; j <= 1; j++) {
           for (int i = -1; i <= 1; i++) {
             vec2 g = vec2(float(i), float(j));
             vec2 o = wHash2(ip + g);
             o = 0.5 + 0.42 * sin(t * 0.9 + 6.2831 * o);
             vec2 r = g + o - fp;
             md = min(md, dot(r, r));
           }
         }
         return sqrt(md);
       }\n` +
      shader.fragmentShader
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
           {
             vec2 wp = vWaterWPos.xz;
             float camDistW = length(vViewPosition);
             float detailW = 1.0 - smoothstep(220.0, 560.0, camDistW);
             float rz = wRiverZ(wp.x);
             float rr = wRiverR(wp.x);
             float bankFrac = clamp(abs(wp.y - rz) / (rr + 0.55), 0.0, 1.0);
             // Smoothly blend river shader into open coastal bay between x=30..64 so ZERO seam appears at the river mouth
             float riverMask = (1.0 - smoothstep(28.0, 62.0, wp.x))
               * smoothstep(-250.0, -210.0, wp.x)
               * (1.0 - smoothstep(rr + 0.8, rr + 4.8, abs(wp.y - rz)));

             // Exact pixel-perfect ocean depth from baked 256x256 heightmap
             float waterDepth = max(0.0, sampleWaterDepth(wp));
             float coastMask = 1.0 - riverMask;
             // Distance-adaptive LOD: far away = clean fine ocean chop texture (zero big blobs!); close-up = crisp 3D waves & glittering ripples!
             float nearDetail = 1.0 - smoothstep(75.0, 260.0, camDistW);
             float midDetail  = 1.0 - smoothstep(180.0, 620.0, camDistW);

             // REAL-SCALE 3-TIER CROSS-ROTATED OCEAN WAVE NORMALS (26m medium chop / 11.5m fine chop / 4.2m close ripples + anisotropy=4!)
             mat2 rot1 = mat2(0.970, -0.242, 0.242, 0.970);   // +14 deg (26m natural ocean chop)
             mat2 rot2 = mat2(0.656,  0.755, -0.755, 0.656);  // -49 deg (11.5m fine crossing sea texture — irrational ratio 2.26x!)
             mat2 rot3 = mat2(0.292, -0.956, 0.956, 0.292);   // +73 deg (4.2m crisp close-up wind ripples)
             vec2 uvW1 = rot1 * (wp / 26.0) + vec2(uTime * 0.032, -uTime * 0.021);
             vec2 uvW2 = rot2 * (wp / 11.5) + vec2(-uTime * 0.048, uTime * 0.039);
             vec2 uvW3 = rot3 * (wp / 4.2)  + vec2(uTime * 0.088, uTime * 0.064);
             vec4 wMacro = texture2D(uWaveTex, uvW1);
             vec4 wMid   = texture2D(uWaveTex, uvW2);
             vec4 wFine  = texture2D(uWaveTex, uvW3);

             // Subtle large-scale ocean current tone shift (150m smooth drift, ZERO giant wave blobs)
             float curTone = wNoise(wp * 0.0085 + vec2(uTime * 0.004, -uTime * 0.003));

             // Rotate each layer's local normal derivatives back into world XZ space (row-vector multiply = orthogonal transpose, WebGL1+2 safe!)
             vec2 n1 = (wMacro.rg * 2.0 - 1.0) * rot1;
             vec2 n2 = (wMid.rg   * 2.0 - 1.0) * rot2;
             vec2 n3 = (wFine.rg  * 2.0 - 1.0) * rot3;
             // Far away: subtle crisp micro-chop texture; close up: pronounced sculpted 3D waves & sharp sparkling ripples!
             vec2 oceanSlope = n1 * (0.20 + 0.26 * midDetail) + n2 * (0.22 + 0.22 * midDetail) + n3 * (0.34 * nearDetail);
             vec2 fineSlope  = n2 * 0.55 + n3 * (0.75 * (0.35 + 0.65 * nearDetail));
             float waveHeight = wMacro.b * 0.45 + wMid.b * 0.37 + wFine.b * (0.18 * nearDetail);
             float capNoise = wMid.b;
             float capFine  = wFine.b;

             // Flowing downstream ripples along the South River (+X current)
             float flowA = wNoise(wp * vec2(0.48, 0.92) - vec2(uTime * 0.65, 0.0));
             float flowB = wNoise(wp * vec2(1.18, 1.75) - vec2(uTime * 1.05, -uTime * 0.14));
             float flowWave = flowA * 0.62 + flowB * 0.38;

             // Crisp sunlit aqua caustics webs (vivid in shallow sandy water < 3.4m, fades out in deep ocean!)
             vec2 causticUV = mix(wp * 0.24 + vec2(uTime * 0.06, -uTime * 0.045) + (wMid.rg - 0.5) * 0.55, wp * vec2(0.32, 0.38) - vec2(uTime * 0.24, 0.0), riverMask);
             float cCell = waterCaustic(causticUV, uTime * (1.05 + riverMask * 0.35));
             float shallowCaustic = (1.0 - smoothstep(0.55, 3.4, waterDepth));
             float causticWeb = smoothstep(0.48, 0.86, cCell) * detailW * mix(shallowCaustic, 1.0, riverMask);

             // Physical 3D wave normal & fine sparkle normal
             vec3 viewDirW = normalize(cameraPosition - vWaterWPos);
             vec3 waveN = normalize(vec3(
               mix(oceanSlope.x * 0.54, (flowA - 0.5) * 0.18 + (flowB - 0.5) * 0.14, riverMask),
               1.0,
               mix(oceanSlope.y * 0.54, (flowB - 0.5) * 0.20 - (flowA - 0.5) * 0.10, riverMask)
             ));
             vec3 sparkWaveN = normalize(vec3(fineSlope.x * 0.68, 1.0, fineSlope.y * 0.68));
             vec3 reflDir = reflect(-viewDirW, waveN);
             float fres = pow(max(0.0001, 1.0 - clamp(dot(waveN, viewDirW), 0.0, 1.0)), 2.65);
             vec2 cloudUV = reflDir.xz / (max(0.38, abs(reflDir.y)) + 0.45) * 0.38 + vec2(uTime * 0.004, curTone * 0.04);
             float cloudSoft = smoothstep(0.44, 0.84, wNoise(cloudUV) * 0.65 + wNoise(cloudUV * 2.1 + 4.3) * 0.35) * (1.0 - uNight * 0.72);
             vec3 azureRefl = mix(vec3(0.20, 0.64, 0.94), vec3(0.07, 0.15, 0.30), uNight);
             vec3 cloudReflCol = mix(vec3(0.90, 0.96, 1.0), vec3(0.24, 0.30, 0.44), uNight);
             vec3 skyReflCol = mix(azureRefl, cloudReflCol, cloudSoft * mix(0.20, 0.58, riverMask));

             // Authentic Coastal-to-Ocean Color Contrast (matching real tropical aerial & deep sapphire open ocean!):
             // Crystal emerald-turquoise cove -> vibrant teal -> rich ocean cerulean -> deep marine sapphire-cobalt!
             vec3 mintShallow = mix(vec3(0.18, 0.82, 0.78), vec3(0.05, 0.17, 0.25), uNight);
             vec3 turqLagoon  = mix(vec3(0.04, 0.64, 0.74), vec3(0.035, 0.13, 0.24), uNight);
             vec3 azureBay    = mix(vec3(0.04, 0.42, 0.74), vec3(0.025, 0.10, 0.22), uNight);
             vec3 deepA       = mix(vec3(0.028, 0.255, 0.57), vec3(0.018, 0.06, 0.15), uNight);
             vec3 deepB       = mix(vec3(0.042, 0.325, 0.64), vec3(0.025, 0.08, 0.18), uNight);
             vec3 deepOcean   = mix(deepA, deepB, smoothstep(0.18, 0.82, curTone));
             float dShallow = smoothstep(0.08, 1.05, waterDepth);
             float dMid     = smoothstep(0.90, 2.85, waterDepth);
             float dDeep    = smoothstep(2.55, 5.80, waterDepth);
             vec3 oceanCol = mix(mintShallow, turqLagoon, dShallow);
             oceanCol = mix(oceanCol, azureBay, dMid);
             oceanCol = mix(oceanCol, deepOcean, dDeep);

             // Distance-adaptive wave contrast: crisp subtle ripple texture from far away, sculptural 3D wave light/shadow up close!
             float slopeDiff = dot(waveN.xz, uSunDir.xz);
             float chopStrength = mix(0.46, 0.92, midDetail);
             float waveShade = mix(0.80, 1.22, clamp(0.5 + slopeDiff * 1.40 + (waveHeight - 0.5) * 0.44, 0.0, 1.0));
             oceanCol *= mix(1.0, waveShade, chopStrength);
             // Translucent emerald-teal subsurface glow on sunlit wave crests (stronger up close & in coastal swells!)
             float sss = smoothstep(0.48, 0.88, waveHeight) * smoothstep(-0.12, 0.52, slopeDiff + 0.22) * (1.0 - uNight * 0.85);
             oceanCol += vec3(0.04, 0.19, 0.21) * sss * (0.28 + 0.72 * nearDetail);

             vec3 riverDeep = mix(vec3(0.06, 0.25, 0.23), vec3(0.03, 0.09, 0.14), uNight);
             vec3 riverMid = mix(vec3(0.12, 0.36, 0.31), vec3(0.05, 0.13, 0.19), uNight);
             vec3 riverShallow = mix(vec3(0.20, 0.42, 0.34), vec3(0.07, 0.16, 0.21), uNight);
             vec3 riverCol = mix(riverDeep, riverMid, smoothstep(0.22, 0.72, bankFrac));
             riverCol = mix(riverCol, riverShallow, smoothstep(0.68, 0.96, bankFrac) * 0.75);
             float bankShade = 1.0 - smoothstep(0.70, 0.99, bankFrac) * 0.42;
             riverCol *= bankShade;
             vec3 riverRefl = mix(skyReflCol, vec3(0.08, 0.22, 0.14) * (1.0 - uNight * 0.65), smoothstep(0.48, 0.94, bankFrac) * 0.58);

             vec3 baseWater = mix(oceanCol, riverCol, riverMask);
             vec3 activeRefl = mix(skyReflCol, riverRefl, riverMask);
             // Deep marine clarity from overhead, luminous sky reflection at grazing horizon angles (Photo 1 & 3!)
             float oceanReflW = clamp((0.05 + fres * 0.62) * mix(0.32, 1.0, smoothstep(0.15, 2.0, waterDepth)), 0.0, 0.68);
             float reflWeight = mix(oceanReflW, clamp(0.14 + fres * 0.44, 0.0, 0.58), riverMask);
             diffuseColor.rgb = mix(baseWater, activeRefl, reflWeight);
             diffuseColor.rgb += mix(vec3(0.38, 0.74, 0.70), vec3(0.08, 0.14, 0.24), uNight) * causticWeb * mix(0.45, 0.32 * (0.45 + 0.55 * bankFrac), riverMask);

             // Real sunlit ocean glitter path across fine crossing ripples (shimmering silver-white highlights like Photo 1!)
             vec3 halfOcean = normalize(uSunDir + viewDirW);
             float ndhFine = max(dot(sparkWaveN, halfOcean), 0.0);
             float ndhMain = max(dot(waveN, halfOcean), 0.0);
             float glitterBroad = pow(ndhMain, 22.0) * (0.14 + 0.18 * nearDetail);
             float glitterCrisp = pow(ndhFine, 96.0) * (0.55 + 0.65 * nearDetail) * smoothstep(0.38, 0.78, wFine.b * 0.55 + wMid.b * 0.45);
             diffuseColor.rgb += vec3(0.96, 0.985, 1.0) * (glitterBroad + glitterCrisp) * coastMask * (1.0 - uNight * 0.88) * smoothstep(0.10, 0.65, waterDepth);

             // Rich multi-ribbon frothy white coastal surf waves breaking onto the beach (like aerial reference Photo 2!)
             float surfZone = (1.0 - smoothstep(0.22, 2.35, waterDepth)) * smoothstep(0.0, 0.04, waterDepth) * coastMask;
             float shoreFoamAlpha = 0.0;
             if (surfZone > 0.005) {
               float nWarp = (wMacro.b - 0.5) * 1.6 + (wMid.b - 0.5) * 0.75;
               float surfPhase1 = sin(waterDepth * 5.2 - uTime * 1.85 + nWarp * 2.5);
               float surfPhase2 = sin(waterDepth * 7.8 - uTime * 1.35 + nWarp * 2.0 + 2.2);
               float lacyWeb = wNoise(wp * 1.65 + vec2(uTime * 0.16, -uTime * 0.12)) * 0.58 + wFine.b * 0.42;
               // 1. Frothy primary whitewater washing straight up onto the wet sand (0.04..0.58m depth)
               float shoreWash = (1.0 - smoothstep(0.08, 0.58, waterDepth)) * smoothstep(0.18, 0.66, lacyWeb + (surfPhase1 * 0.25 + 0.30));
               // 2. Crisp rolling outer breaking surf line (0.38..1.65m depth) with lacy foam trails behind the crest
               float outerSurf = smoothstep(0.46, 0.88, surfPhase1) * smoothstep(0.24, 0.64, lacyWeb) * (1.0 - smoothstep(0.65, 2.05, waterDepth)) * smoothstep(0.16, 0.45, waterDepth);
               // 3. Delicate trailing seafoam lace floating in the turquoise surf zone (0.25..1.85m)
               float foamTrails = smoothstep(0.58, 0.92, surfPhase2) * smoothstep(0.44, 0.78, lacyWeb) * (1.0 - smoothstep(0.35, 1.85, waterDepth)) * 0.52;
               float totalFoam = clamp((shoreWash * 0.96 + outerSurf * 0.88 + foamTrails) * surfZone, 0.0, 1.0);
               vec3 foamCol = mix(vec3(0.96, 0.99, 1.0), vec3(0.30, 0.38, 0.48), uNight);
               diffuseColor.rgb = mix(diffuseColor.rgb, foamCol, totalFoam * 0.92);
               shoreFoamAlpha = totalFoam;
             }

             // Subtle natural meniscus ripple hugging only the inland banks (fades out cleanly before river mouth)
             float bankFoam = smoothstep(0.87, 0.98, bankFrac) * smoothstep(0.55, 0.86, flowWave) * riverMask * (1.0 - smoothstep(26.0, 50.0, wp.x)) * (1.0 - uNight * 0.65);
             diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.88, 0.95, 0.92), bankFoam * 0.28);

             // Feather coastal water alpha seamlessly to 0.0 right at the wet waterline -> crystal shallows -> rich deep sea!
             float shoreFeather = smoothstep(0.0, 0.26, waterDepth);
             float oceanAlpha = mix(0.0, mix(0.46, 0.94, smoothstep(0.14, 3.6, waterDepth)), shoreFeather);
             oceanAlpha = max(oceanAlpha, shoreFoamAlpha * 0.86 * smoothstep(0.0, 0.06, waterDepth));
             float riverAlpha = mix(0.84, 0.44, smoothstep(0.58, 0.98, bankFrac));
             diffuseColor.a = mix(oceanAlpha, riverAlpha, riverMask);
           }`
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
           {
             vec2 wpR = vWaterWPos.xz;
             float rRip = sin(wpR.x * 0.27 - wpR.y * 0.21 + uTime * 1.35) * 0.5 + 0.5;
             roughnessFactor = clamp(roughnessFactor + (rRip - 0.5) * 0.12, 0.05, 0.30);
           }`
        )
        .replace(
          '#include <dithering_fragment>',
          `{
             // Crisp pinprick animated sun specular sparkles across ocean swells & river stream
             vec2 wpS = vWaterWPos.xz;
             float camDistS = length(vViewPosition);
             float glintFade = (1.0 - smoothstep(130.0, 380.0, camDistS)) * (1.0 - uNight * 0.88);
             if (glintFade > 0.01) {
               float rzS = wRiverZ(wpS.x);
               float rrS = wRiverR(wpS.x);
               float rivM = (1.0 - smoothstep(28.0, 62.0, wpS.x))
                 * smoothstep(-250.0, -210.0, wpS.x)
                 * (1.0 - smoothstep(rrS - 0.1, rrS + 2.4, abs(wpS.y - rzS)));
               vec3 vDirS = normalize(cameraPosition - vWaterWPos);
               vec3 halfV = normalize(uSunDir + vDirS);
               float f1 = wNoise(wpS * vec2(5.2, 6.8) - vec2(uTime * 1.9, uTime * 0.25));
               float f2 = wNoise(wpS * vec2(9.4, 11.2) - vec2(uTime * 2.6, -uTime * 0.38));
               float f3 = wNoise(wpS * vec2(2.8, 3.6) - vec2(uTime * 1.1, 0.18));
               vec3 sparkN = normalize(vec3((f1 - 0.5) * 0.65 + (f2 - 0.5) * 0.55, 1.0, (f2 - 0.5) * 0.65 - (f1 - 0.5) * 0.45));
               float ndh = max(dot(sparkN, halfV), 0.0);
               float pinprick = smoothstep(0.79, 0.96, f1 * f2 * 1.38 + f3 * 0.14);
               float diamond = pow(ndh, 52.0) * smoothstep(0.60, 0.92, f1 * 0.55 + f2 * 0.45);
               float riverSparkle = (pinprick * 1.15 + diamond * 0.85) * rivM;
               float oceanSparkle = pow(ndh, 54.0) * smoothstep(0.62, 0.94, f1 * 0.58 + f2 * 0.42) * 0.78 * (1.0 - rivM);
               vec3 sunSparkCol = vec3(1.0, 0.97, 0.88);
               gl_FragColor.rgb += sunSparkCol * (riverSparkle + oceanSparkle) * glintFade * smoothstep(0.08, 0.38, diffuseColor.a);
             }
           }
           #include <dithering_fragment>`
        );
  };
  seaMat.customProgramCacheKey = () => 'anphim-aaa-water-v8';
  const sea = new T.Mesh(new T.PlaneGeometry(reach * 2.4, reach * 2.4).rotateX(-Math.PI / 2), seaMat);
  sea.position.y = SEA_LEVEL;
  sea.receiveShadow = true;
  sea.name = 'world-sea';
  group.add(sea);
  if (stream) stream.visible = false;

  // Forests: one instanced mesh per tree shape, thinning out with distance.
  const tint = (g, hex) => {
    const c = new T.Color(hex);
    g = g.index ? g.toNonIndexed() : g;
    g.deleteAttribute('uv');
    g.setAttribute('color', new T.BufferAttribute(new Float32Array(g.attributes.position.count * 3).map((_, i) => [c.r, c.g, c.b][i % 3]), 3));
    return g;
  };
  const cone = (r, h, y) => new T.ConeGeometry(r, h, 6).translate(0, y + h / 2, 0), trunk = h => tint(new T.CylinderGeometry(0.16, 0.24, h, 5).translate(0, h / 2, 0), 0x6a4a30);
  const shapes = {
    conifer: mergeGeometries([trunk(1.2), tint(cone(1.4, 2.4, 0.9), 0xffffff), tint(cone(1.0, 2.0, 2.3), 0xffffff), tint(cone(0.6, 1.5, 3.5), 0xffffff)]),
    round: mergeGeometries([trunk(1.7), tint(new T.IcosahedronGeometry(1.5, 1).translate(0, 2.9, 0), 0xffffff), tint(new T.IcosahedronGeometry(1.0, 0).translate(0.8, 2.3, 0.3), 0xffffff)])
  };
  const spots = {conifer: [], snowconifer: [], round: []};
  const plant = (lo, hi, step, skip) => {
    for (let x = -hi; x <= hi; x += step) for (let z = -hi; z <= hi; z += step) {
      if (Math.max(Math.abs(x), Math.abs(z)) < lo) continue;
      const i = Math.round(x / step), j = Math.round(z / step), px = x + (hash(i, j + 91) - 0.5) * step, pz = z + (hash(i + 57, j) - 0.5) * step;
      if (skip(px, pz) || rectGap(px, pz, world.campus) < 14 || world.onPad(px, pz, 2, false) || world.onRoad(px, pz, 4) || Math.abs(pz - terrain.riverZ(px)) < 11) continue;
      // Keep ALL client district plots (including empty/fenced NEW CLIENT reserve lots!) 100% clean of stray forest trees!
      if (world.onPad(px, pz, 2.5, true)) continue;
      const g = world.growth(px, pz);
      if (!g || hash(i + 13, j + 29) > g.density) continue;
      const scale = 0.8 + hash(i + 3, j + 71) * 0.7 + (lo ? 0.5 : 0);
      if (circulation && !circulation.clear(px, pz, scale * 1.8)) continue;
      const y = ground(px, pz);
      if (y < 1.2 || y > 60 || Math.abs(ground(px + 2, pz) - y) > 2.6 || Math.abs(ground(px, pz + 2) - y) > 2.6) continue;
      const radius = 1.5 * scale;
      if (world.onBeach(px, pz, y) || [[radius, 0], [-radius, 0], [0, radius], [0, -radius]].some(([dx, dz]) =>
        world.onBeach(px + dx, pz + dz, ground(px + dx, pz + dz)))) continue;
      // Keep the entire Campus & its surrounding lowland perimeter 100% free of pine/conifer trees (pines stay on snow-mountain & northern hills!)
      if (g.kind === 'conifer' && rectGap(px, pz, world.campus) < 78 && pz > -88 && g.biome !== 'snow-mountain') continue;
      // Here and there a tree in blossom among the green ones; conifers in snow-mountain get heavy snow blanket!
      const pink = hash(i + 77, j + 19) < g.blossom;
      const isSnowZone = g.biome === 'snow-mountain';
      const bucket = pink ? 'round' : (isSnowZone && g.kind === 'conifer') ? 'snowconifer' : g.kind;
      spots[bucket].push({x: px, y, z: pz, s: scale, r: hash(i + 7, j + 5), color: pink ? BLOSSOM[Math.floor(hash(i + 41, j + 2) * BLOSSOM.length)] : g.colors[Math.floor(hash(i + 41, j + 2) * g.colors.length)]});
    }
  };
  // Boulders: along the sea shore, the lagoon and the river, out in the shallows, and loose on the mountains.
  const rocks = [];
  for (let x = -300; x <= 330; x += 4.5) for (let z = -300; z <= 300; z += 4.5) {
    const i = Math.round(x / 4.5), j = Math.round(z / 4.5), px = x + (hash(i + 9, j + 61) - 0.5) * 4.5, pz = z + (hash(i + 83, j + 4) - 0.5) * 4.5;
    if (rectGap(px, pz, world.campus) < 16 || world.onPad(px, pz, 3) || world.onRoad(px, pz, 3.5) || world.onBeach(px, pz, 1.5)) continue;
    const y = ground(px, pz), river = Math.abs(pz - terrain.riverZ(px)), chance = hash(i + 15, j + 37);
    if (Math.abs(ground(px + 2, pz) - y) > 2.0 || Math.abs(ground(px, pz + 2) - y) > 2.0) continue;
    const shore = y > -1.3 && y < 1.1 && (river < 9 ? chance < 0.2 : world.isSea(px, pz) && chance < 0.34), g = !shore && y > 4 && y < 70 ? world.growth(px, pz) : null;
    if (!shore && !(g?.rocky && chance < 0.08)) continue;
    // Keep steep Red Canyon mesa walls & flat valley clean of polka-dot orange pebbles (only sparse grounded rocks at flat foothills)
    if (!shore && g?.biome === 'red-canyon') {
      if (chance > 0.018 || Math.abs(ground(px + 2, pz) - y) > 0.55 || Math.abs(ground(px, pz + 2) - y) > 0.55) continue;
    }
    const big = hash(i + 51, j + 8);
    const scale = shore ? 0.7 + big * big * 2.2 : 0.7 + big * 1.8;
    if (circulation && !circulation.clear(px, pz, scale * 1.2)) continue;
    rocks.push({x: px, y: Math.max(y, shore ? -0.5 : y), z: pz, s: scale, r: hash(i + 2, j + 67), tone: hash(i + 19, j + 73), colors:g?.biome==='red-canyon'?RED_STONE:STONE});
  }
  // Outside the two ring-road corridors and off every road of the campus ground.
  plant(0, 300, 4.4, (x, z) => Math.abs(x) < 70 && z > -70 && z < 56);
  plant(300, 640, 17, () => false);
  const dummy = new T.Object3D(), c = new T.Color();
  const forestWindUniforms = {uTime: {value: 0}};
  const leaf = new T.MeshStandardMaterial({roughness: 0.88, vertexColors: true, flatShading: true});
  // GPU wind sway for instanced world forests (zero CPU overhead, base stays planted at y=0).
  const windLeaf = leaf.clone();
  windLeaf.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = forestWindUniforms.uTime;
    shader.vertexShader =
      'uniform float uTime;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         #ifdef USE_INSTANCING
           float wPhase = instanceMatrix[3].x * 0.14 + instanceMatrix[3].z * 0.11;
         #else
           float wPhase = 0.0;
         #endif
         float tipH = max(position.y - 0.9, 0.0);
         transformed.x += sin(uTime * 1.25 + wPhase) * 0.032 * tipH;
         transformed.z += cos(uTime * 0.95 + wPhase * 1.3) * 0.022 * tipH;`
      );
  };
  windLeaf.customProgramCacheKey = () => 'anphim-forest-wind';
  const barkMat = getGhibliBarkMaterial();
  const ghibliLeafMat = getGhibliCanopyMaterial();
  const ghibliPineMat = getGhibliPineMaterial();
  const ghibliSnowPineMat = getGhibliSnowPineMaterial();
  const whiteCol = new T.Color(0xffffff);
  for (const [kind, fullList] of Object.entries(spots)) {
    if (!fullList.length) continue;
    const isSnowConifer = kind === 'snowconifer';
    const isPine = kind === 'conifer';
    // Broadleaf forest trees are split across the 4 seeded silhouette archetypes so neighbouring trees never look cloned
    const nVar = isPine || isSnowConifer ? 1 : 4;
    for (let fv = 0; fv < nVar; fv++) {
    const list = nVar === 1 ? fullList : fullList.filter(s => Math.floor(s.r * 977) % nVar === fv);
    if (!list.length) continue;
    // Use ultra-light distant forest LOD + skip shadow pass on distant background woods (>70m)
    const {trunk, canopy} = createGhibliTreeParts(isSnowConifer ? 'snowpine' : isPine ? 'pine' : 'lush', {distant: true, variant: fv});
    if (trunk) {
      const tm = new T.InstancedMesh(trunk, barkMat, list.length);
      list.forEach((s, i) => {
        dummy.position.set(s.x, s.y - 0.1, s.z);
        dummy.rotation.y = s.r * Math.PI * 2;
        dummy.scale.set(s.s, s.s * (0.9 + (s.r * 7.13 % 1) * 0.25), s.s);
        dummy.updateMatrix();
        tm.setMatrixAt(i, dummy.matrix);
      });
      tm.name = 'world-forest-' + kind + '-trunks' + (nVar > 1 ? '-v' + fv : '');
      tm.castShadow = false;
      tm.receiveShadow = true;
      group.add(tm);
    }
    const cMat = isSnowConifer ? ghibliSnowPineMat : isPine ? ghibliPineMat : ghibliLeafMat;
    const mesh = new T.InstancedMesh(canopy, cMat, list.length);
    list.forEach((s, i) => {
      dummy.position.set(s.x, s.y - 0.1, s.z);
      dummy.rotation.y = s.r * Math.PI * 2;
      dummy.scale.set(s.s, s.s * (0.9 + (s.r * 7.13 % 1) * 0.25), s.s);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      c.setHex(s.color);
      // Keep pink blossoms & snowy alpine pines bright; lift green conifers so they stay fresh emerald
      const isPink = c.r > c.g * 1.15;
      if (isSnowConifer) c.copy(whiteCol);
      else if (isPink) c.lerp(whiteCol, 0.25);
      else c.lerp(whiteCol, isPine ? 0.84 : 0.72);
      mesh.setColorAt(i, c);
    });
    mesh.name = 'world-forest-' + kind + (nVar > 1 ? '-v' + fv : '');
    mesh.userData.worldShadowCaster = true;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    }
  }

  if (rocks.length) {
    // Smooth organically sculpted coastal boulders (replaces faceted low-poly dodecahedron dice!) — still 1 single InstancedMesh draw call!
    const rockMat = new T.MeshStandardMaterial({roughness: 0.86, metalness: 0.04, vertexColors: true, flatShading: false});
    rockMat.onBeforeCompile = (shader) => {
      shader.vertexShader = 'varying vec3 vRockWPos;\nvarying vec3 vRockWNorm;\n' + shader.vertexShader.replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
         {
           vec4 rwp = vec4(transformed, 1.0);
           vec3 rwn = objectNormal;
           #ifdef USE_INSTANCING
             rwp = instanceMatrix * rwp;
             rwn = mat3(instanceMatrix) * rwn;
           #endif
           vRockWPos = (modelMatrix * rwp).xyz;
           vRockWNorm = normalize(mat3(modelMatrix) * rwn);
         }`
      );
      shader.fragmentShader =
        `varying vec3 vRockWPos;
         varying vec3 vRockWNorm;
         float rkHash(vec2 p){ p = fract(p * vec2(127.1, 311.7)); p += dot(p, p + 34.23); return fract(p.x * p.y); }
         float rkNoise(vec2 p){
           vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
           return mix(mix(rkHash(i), rkHash(i + vec2(1.0, 0.0)), f.x), mix(rkHash(i + vec2(0.0, 1.0)), rkHash(i + vec2(1.0, 1.0)), f.x), f.y);
         }\n` +
        shader.fragmentShader
          .replace(
            '#include <color_fragment>',
            `#include <color_fragment>
             {
               float grain = (rkNoise(vRockWPos.xz * 2.2 + vRockWPos.y * 1.4) - 0.5) * 0.18;
               float upTop = smoothstep(0.35, 0.85, vRockWNorm.y);
               float wetRk = 1.0 - smoothstep(${(SEA_LEVEL + 0.04).toFixed(2)}, ${(SEA_LEVEL + 0.52).toFixed(2)}, vRockWPos.y);
               // Subtle sunlit warm stone crest + damp coastal moss tint + darkened glossy wet base
               diffuseColor.rgb *= (1.0 + grain + upTop * 0.08);
               diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.62, 0.66, 0.52), wetRk * 0.55);
               diffuseColor.rgb *= mix(1.0, 0.58, wetRk);
             }`
          )
          .replace(
            '#include <roughnessmap_fragment>',
            `#include <roughnessmap_fragment>
             {
               float wetRkR = 1.0 - smoothstep(${(SEA_LEVEL + 0.04).toFixed(2)}, ${(SEA_LEVEL + 0.46).toFixed(2)}, vRockWPos.y);
               roughnessFactor = mix(roughnessFactor, 0.22, wetRkR);
             }`
          );
    };
    rockMat.customProgramCacheKey = () => 'anphim-organic-coastal-boulders-v2';

    // Build smooth weathered river/coastal boulder geometry with flat stable seated base (0 faceted polygon edges!)
    const rawRock = mergeVertices(new T.IcosahedronGeometry(1, 2));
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

    // Add 1-2 smaller companion pebbles tucked snugly beside larger shore boulders for organic clusters!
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
    allRocks.forEach((s, i) => {
      dummy.position.set(s.x, s.y - 0.14, s.z);
      dummy.rotation.set((s.tone - 0.5) * 0.28, s.r * Math.PI * 2, (s.r - 0.5) * 0.28);
      dummy.scale.set(s.s * (0.85 + s.tone * 0.42), s.s * (0.65 + s.r * 0.38), s.s * (0.88 + (1 - s.tone) * 0.35));
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      mesh.setColorAt(i, c.setHex(s.colors[Math.floor(s.tone * s.colors.length)]));
    });
    mesh.name = 'world-rocks';
    // Boulders stand in the shallows, where client-districts.js clears the trees away.
    mesh.userData.shoreline = true;
    mesh.userData.worldShadowCaster = true;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }

  // A few low-poly clouds over the far mountains, the canyon rim, the open sea and the southern woods, each more
  // than 110 m from the campus and every district.
  const puffs = [];
  for (const [n, [cx, cz]] of [[-250, -250], [-150, -310], [215, -280], [330, -215], [415, 60], [330, 240], [130, 310], [20, 345], [-295, 255], [-305, 30]].entries()) {
    const size = 8 + hash(n + 29, 13) * 7, cy = 55 + hash(n + 41, 7) * 20;
    for (let k = 0; k < 5; k++) {
      const r = size * (k ? 0.45 + hash(n + 5, k + 53) * 0.35 : 1);
      puffs.push(new T.IcosahedronGeometry(r, 0).scale(1.25, 0.62, 1).rotateY(hash(n + 61, k + 3) * 6).translate(cx + (k ? (hash(n + 7, k + 31) - 0.5) * size * 2.6 : 0), cy + (k ? -size * 0.16 : 0), cz + (k ? (hash(n + 13, k + 71) - 0.5) * size * 1.3 : 0)));
    }
  }
  const clouds = new T.Mesh(mergeGeometries(puffs), new T.MeshStandardMaterial({color: 0xffffff, roughness: 1, flatShading: true, fog: false, transparent: true}));
  clouds.name = 'world-clouds';
  // Replaced by crisp Ghibli cumulus sky dome shader in main.js (avoid flat low-poly cloud blocks)
  clouds.visible = false;
  // Seen from low down a cloud would hang in front of the land behind it, so the clouds fade out as the camera drops below about 30 degrees.
  const look = new T.Vector3();
  // Drawn after the water, and with no depth once faded out, so that a faded cloud leaves no hole in what lies behind it.
  clouds.renderOrder = 2;
  clouds.onBeforeRender = (renderer, scene, cam) => {
    const k = smooth((-cam.getWorldDirection(look).y - 0.42) / 0.1);
    clouds.material.opacity = k;
    clouds.material.depthWrite = k > 0.02;
  };
  group.add(clouds);

  // Scenery only: nothing here can be picked, so the Studio never selects or bulldozes the far land.
  group.traverse(o => { o.raycast = () => {}; });

  // The view reaches the far mountains, and the camera stays over the land that is drawn in full.
  if (camera) {
    camera.far = Math.max(camera.far, reach * 2);
    // An orthographic view low over the land would otherwise cut away the hills behind the camera.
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
  group.userData.tick = (t, nightAmt = 0) => {
    waterUniforms.uTime.value = t;
    waterUniforms.uNight.value = nightAmt;
    forestWindUniforms.uTime.value = t;
    clouds.position.x = Math.sin(t * 0.018) * 28;
    clouds.position.z = Math.cos(t * 0.014) * 16;
  };
  return group;
}
