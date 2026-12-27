/**
 * hq-fountain.js
 * AAA AN PHIM HQ Arrival Plaza Fountain (`a_hq_fountain`) — Single Source of Truth used 1:1
 * by BOTH the live Campus HQ Horseshoe Island (`[0, 5.22, 26.2]`) AND Xưởng Tiện Ích (`a_hq_fountain`)!
 *
 * Architecture (AAA luxury 3-lobe clover plaza fountain):
 *  - Organic C2-smooth 3-lobe travertine stone basin with wet-stone waterline TSL, under-lip shadow & deep skirt
 *  - Terrain-conforming stepped architectural basalt-travertine base plinth collar anchoring the south slope
 *  - Overhanging rounded travertine coping rim + submerged cerulean ceramic mosaic tile floor with day/night caustics
 *  - 5 choreographed volumetric TSL water plumes (flush nozzle launch, fluted falling water ribbons) + 560 GPU pearls/mist
 *  - Crystal TSL animated pool water with crisp per-jet underwater LED halos (zero center blowout!)
 *  - 4 warm bronze garden bollard lamps with zero-cost warm-amber radial ground light pools at night
 */
import * as T from 'three';
import { uniform, renderGroup } from 'three/tsl';
import { mergeGeometries } from './vendor/BufferGeometryUtils.js';
import { applyArchSurfaceTSL } from './tsl-shaders/tsl-architecture.js';
import {
  FOUNTAIN_JETS,
  createFountainWaterTSL,
  createFountainPlumeTSL,
  createFountainSprayTSL,
  createFountainPoolFloorTSL,
  applyFountainWetStoneTSL,
  createBollardLightPoolTSL
} from './tsl-shaders/tsl-fountain.js';
import { applySavedAmenityConfig, registerOutdoorStudioLights } from './outdoor-amenities.js';

// World anchor strictly above max HQ island lawn height (5.20m) so basin floor (+0.06 = 5.28m)
// is 100% clear of grass underneath (ZERO horizontal terrain-cut line across the pool!).
export const HQ_FOUNTAIN_WORLD_POS = Object.freeze([0, 5.22, 26.2]);

/**
 * Generates a smooth C2 organic 3-lobe (trefoil / clover) closed 2D contour via smooth-min union
 * of 3 circles (top north lobe + two broader south lobes) matching the teardrop HQ horseshoe island!
 * Returns array of `[x, z]` points in fountain local space.
 */
function sampleThreeLobeContour(radialOffset = 0, segments = 96) {
  const lobes = [
    { cx:  0.00, cz: -1.78, r: 1.56 },
    { cx: -1.64, cz:  0.86, r: 1.66 },
    { cx:  1.64, cz:  0.86, r: 1.66 }
  ];
  const smin = (a, b, k) => {
    const h = Math.max(k - Math.abs(a - b), 0.0) / k;
    return Math.min(a, b) - h * h * k * 0.25;
  };
  const sdf = (x, z) => {
    let d = Math.hypot(x - lobes[0].cx, z - lobes[0].cz) - lobes[0].r;
    for (let i = 1; i < lobes.length; i++) {
      const di = Math.hypot(x - lobes[i].cx, z - lobes[i].cz) - lobes[i].r;
      d = smin(d, di, 0.92);
    }
    return d - radialOffset;
  };

  const pts = [];
  const oy = 0.05;
  for (let i = 0; i < segments; i++) {
    const ang = (i / segments) * Math.PI * 2;
    const dx = Math.cos(ang), dz = Math.sin(ang);
    let lo = 0.2, hi = 4.6;
    for (let it = 0; it < 18; it++) {
      const mid = (lo + hi) * 0.5;
      if (sdf(dx * mid, oy + dz * mid) < 0) lo = mid;
      else hi = mid;
    }
    const r = (lo + hi) * 0.5;
    pts.push([dx * r, oy + dz * r]);
  }
  return pts;
}

/** Converts `[x, z]` contour into a THREE.Shape in XY plane ready for `ExtrudeGeometry` + `rotateX(-PI/2)`. */
function contourToShape(pts) {
  const shape = new T.Shape();
  for (let i = 0; i < pts.length; i++) {
    const [x, z] = pts[i];
    if (i === 0) shape.moveTo(x, -z);
    else shape.lineTo(x, -z);
  }
  shape.closePath();
  return shape;
}

function contourToPath(pts) {
  const path = new T.Path();
  for (let i = pts.length - 1; i >= 0; i--) {
    const [x, z] = pts[i];
    if (i === pts.length - 1) path.moveTo(x, -z);
    else path.lineTo(x, -z);
  }
  path.closePath();
  return path;
}

/**
 * Builds a sculpted terrain-conforming stepped architectural stone base plinth collar wrapping
 * seamlessly around the 3-lobe basin wall so the tall south face anchors naturally into the grass!
 * In Studio (`editable = true`), sits flush at y = 0.00 (keeping Box3.min.y === 0.000).
 */
function buildSteppedPlinthCollarGeo(innerPts, outerPts, groundLocalY, editable) {
  const n = innerPts.length;
  // 4-point cross-section around the perimeter:
  // 0: inner top (tucked slightly inside basin outer wall), 1: chamfer shoulder, 2: outer top bevel, 3: outer bottom skirt
  const positions = [];
  const uvs = [];
  const indices = [];
  const skirtDrop = editable ? 0.0 : 0.26;
  const ringProfile = [
    { t: 0.00, dy:  0.14, v: 0.0 },
    { t: 0.72, dy:  0.14, v: 0.45 },
    { t: 1.00, dy:  0.09, v: 0.65 },
    { t: 1.00, dy: -skirtDrop, v: 1.0 }
  ];

  const ringCount = ringProfile.length;
  let uAcc = 0;
  for (let i = 0; i <= n; i++) {
    const idx = i % n;
    const prevIdx = (idx - 1 + n) % n;
    const [ix, iz] = innerPts[idx];
    const [ox, oz] = outerPts[idx];
    if (i > 0) {
      const [pox, poz] = outerPts[prevIdx];
      uAcc += Math.hypot(ox - pox, oz - poz) * 0.4;
    }
    const gy = groundLocalY(ox, oz);
    for (let r = 0; r < ringCount; r++) {
      const rp = ringProfile[r];
      const px = ix + (ox - ix) * rp.t;
      const pz = iz + (oz - iz) * rp.t;
      const py = gy + rp.dy;
      positions.push(px, py, pz);
      uvs.push(uAcc, rp.v);
    }
  }

  for (let i = 0; i < n; i++) {
    const a0 = i * ringCount;
    const b0 = (i + 1) * ringCount;
    for (let r = 0; r < ringCount - 1; r++) {
      const v00 = a0 + r;
      const v01 = a0 + r + 1;
      const v10 = b0 + r;
      const v11 = b0 + r + 1;
      // Outward/upward winding
      indices.push(v00, v10, v11);
      indices.push(v00, v11, v01);
    }
  }

  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new T.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a terrain-conforming radial disc centered at `(bx, bz)` for zero-cost bollard ground light pools.
 */
function buildBollardLightPoolGeo(bx, bz, radius, groundLocalY) {
  const rings = 3;
  const segs = 24;
  const positions = [bx, groundLocalY(bx, bz) + 0.028, bz];
  const uvs = [0.5, 0.5];
  const indices = [];

  for (let r = 1; r <= rings; r++) {
    const frac = r / rings;
    const rad = radius * frac;
    for (let s = 0; s < segs; s++) {
      const ang = (s / segs) * Math.PI * 2;
      const dx = Math.cos(ang) * rad;
      const dz = Math.sin(ang) * rad;
      const wx = bx + dx;
      const wz = bz + dz;
      positions.push(wx, groundLocalY(wx, wz) + 0.028, wz);
      uvs.push(0.5 + Math.cos(ang) * 0.5 * frac, 0.5 + Math.sin(ang) * 0.5 * frac);
    }
  }

  // Center fan (upward facing +Y)
  for (let s = 0; s < segs; s++) {
    const next = (s + 1) % segs;
    indices.push(0, 1 + next, 1 + s);
  }
  // Outer rings
  for (let r = 1; r < rings; r++) {
    const innerStart = 1 + (r - 1) * segs;
    const outerStart = 1 + r * segs;
    for (let s = 0; s < segs; s++) {
      const next = (s + 1) % segs;
      const i0 = innerStart + s;
      const i1 = innerStart + next;
      const o0 = outerStart + s;
      const o1 = outerStart + next;
      indices.push(i0, i1, o1);
      indices.push(i0, o1, o0);
    }
  }

  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new T.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a single multi-shell volumetric water plume BufferGeometry using real fluid continuity:
 *  - Narrow, straight pressurized shaft at the nozzle (`t = 0`)
 *  - Water slows under gravity & SWELLS into a plump, rounded frothy dome crown near the apex (`t = 0.76..1.00`)
 *    (ZERO pointy candle/flame tip!)
 *  - Outer cascading foam veil curls smoothly off the upper turnover crown and falls back into the basin.
 */
function buildSinglePlumeGeometry(jet) {
  const parts = [];

  // Helper: builds a smoothly dome-capped revolution shell with exact `v = 0..1` along height
  // and `u = 0..1` around circumference, guaranteeing a plump rounded apex!
  const buildDomeShell = ({ rBase, rApex, h, y0, shell, segs, vSteps, domeStart, flareBot = 0.0 }) => {
    const pts = [];
    for (let i = 0; i <= vSteps; i++) {
      const t = i / vSteps;
      let r;
      if (t <= domeStart) {
        // Continuity swell: narrow at nozzle, gently broadening into plump water head as velocity slows!
        const u = t / domeStart;
        const swell = Math.sin(u * Math.PI * 0.5);
        const baseCurve = Math.pow(1.0 - u, 3.0) * flareBot;
        r = T.MathUtils.lerp(rBase, rApex, swell) * (1.0 + baseCurve);
      } else {
        // Smooth hemispherical rounded dome cap at apex (t = domeStart .. 1.0)
        const s = (t - domeStart) / Math.max(0.001, 1.0 - domeStart);
        // Subtle 1.06x crown overhang before curling smoothly to r = 0.004 at pole
        const hemi = Math.sqrt(Math.max(0.0, 1.0 - s * s));
        r = Math.max(0.004, rApex * (0.96 + 0.08 * Math.sin(s * Math.PI)) * hemi);
      }
      pts.push(new T.Vector2(r, y0 + t * h));
    }

    const g = new T.LatheGeometry(pts, segs);
    g.computeVertexNormals();
    const nonIdx = g.index ? g.toNonIndexed() : g;
    if (nonIdx !== g) g.dispose();
    const vCount = nonIdx.attributes.position.count;
    const phaseArr = new Float32Array(vCount).fill(jet.phase);
    const shellArr = new Float32Array(vCount).fill(shell);
    nonIdx.setAttribute('aJetPhase', new T.BufferAttribute(phaseArr, 1));
    nonIdx.setAttribute('aJetShell', new T.BufferAttribute(shellArr, 1));
    return nonIdx;
  };

  // Shell 0: Dense pressurized core swelling into a solid rounded snowy-white water crown at the top!
  parts.push(buildDomeShell({
    rBase: jet.r * 0.34,
    rApex: jet.r * 0.50,
    h: jet.h,
    y0: -0.02,
    shell: 0.0,
    segs: 18,
    vSteps: 16,
    domeStart: 0.80,
    flareBot: 0.04
  }));

  // Shell 1: Billowing aerated middle foam column with a full, plump mushroom-rounded head!
  parts.push(buildDomeShell({
    rBase: jet.r * 0.54,
    rApex: jet.r * 0.72,
    h: jet.h * 0.96,
    y0: 0.0,
    shell: 0.5,
    segs: 20,
    vSteps: 16,
    domeStart: 0.76,
    flareBot: 0.10
  }));

  // Shell 2: Outer falling frothy water veil curling gently down from the rounded upper crown!
  parts.push(buildDomeShell({
    rBase: jet.r * 0.92,
    rApex: jet.r * 0.86,
    h: jet.h * 0.86,
    y0: 0.0,
    shell: 1.0,
    segs: 20,
    vSteps: 16,
    domeStart: 0.72,
    flareBot: 0.14
  }));

  const merged = mergeGeometries(parts, false);
  parts.forEach(p => p.dispose());
  return merged;
}

/**
 * Builds the 640-particle soft-circular GPU water pearl & frothy crown-bloom mist (`InstancedMesh`, 1 draw call, 0ms CPU!).
 * Combines full-arc jet droplets with dense churning white foam puffs right around each jet's rounded top dome!
 */
function buildFountainSprayMesh(sprayMat, waterY) {
  const baseGeo = new T.PlaneGeometry(0.1, 0.1);
  baseGeo.translate(0, 0.05, 0);
  const counts = [210, 125, 125, 90, 90];
  const total = counts.reduce((a, b) => a + b, 0);

  const originArr = new Float32Array(total * 4);
  const velPhaseArr = new Float32Array(total * 4);

  let seed = 0x51a7f00d;
  const rng = () => {
    seed = (seed + 0x6d2b79f5) >>> 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  let idx = 0;
  for (let ji = 0; ji < FOUNTAIN_JETS.length; ji++) {
    const j = FOUNTAIN_JETS[ji];
    const n = counts[ji];
    const baseVy = Math.sqrt(2 * 9.4 * j.h);
    for (let k = 0; k < n; k++) {
      const isCrownPuff = (k % 5 === 0); // 20% churning frothy white crown-bloom puffs right around the rounded apex!
      const isMist = !isCrownPuff && (k % 7 === 0);
      const ang = rng() * Math.PI * 2;
      let ox, oy, oz, vx, vy, vz, radius;

      if (isCrownPuff) {
        // Spawn near the upper rounded head (72-96% height) & roll outward/downward like boiling foam!
        const rSpawn = (0.15 + rng() * 0.55) * j.r;
        ox = j.x + Math.cos(ang) * rSpawn;
        oy = waterY + j.h * (0.72 + rng() * 0.24);
        oz = j.z + Math.sin(ang) * rSpawn;
        const spread = (0.14 + rng() * 0.36) * (0.55 + j.strength * 0.45);
        vx = Math.cos(ang) * spread;
        vy = 0.65 + rng() * 1.45; // short rounded hop at apex before cascading down!
        vz = Math.sin(ang) * spread;
        // Negative radius = soft frothy cloud/foam puff (11-21cm) giving organic billowy rounded top!
        radius = -(0.11 + rng() * 0.10) * (0.70 + j.strength * 0.35);
      } else {
        const radialStart = rng() * j.r * 0.42;
        ox = j.x + Math.cos(ang) * radialStart;
        oy = waterY + 0.03;
        oz = j.z + Math.sin(ang) * radialStart;
        vy = isMist
          ? baseVy * (0.55 + rng() * 0.40)
          : baseVy * (0.74 + rng() * 0.30);
        const spread = isMist
          ? (0.14 + rng() * 0.32) * (0.55 + j.strength * 0.45)
          : (0.10 + rng() * 0.38) * (0.52 + j.strength * 0.48);
        vx = Math.cos(ang) * spread;
        vz = Math.sin(ang) * spread;
        radius = isMist
          ? -(0.13 + rng() * 0.09)
          :  (0.017 + rng() * 0.024);
      }
      const phase0 = rng();

      originArr[idx * 4]     = ox;
      originArr[idx * 4 + 1] = oy;
      originArr[idx * 4 + 2] = oz;
      originArr[idx * 4 + 3] = radius;

      velPhaseArr[idx * 4]     = vx;
      velPhaseArr[idx * 4 + 1] = vy;
      velPhaseArr[idx * 4 + 2] = vz;
      velPhaseArr[idx * 4 + 3] = phase0;
      idx++;
    }
  }

  baseGeo.setAttribute('aOrigin', new T.InstancedBufferAttribute(originArr, 4));
  baseGeo.setAttribute('aVelPhase', new T.InstancedBufferAttribute(velPhaseArr, 4));

  const mesh = new T.InstancedMesh(baseGeo, sprayMat, total);
  mesh.name = 'Màn hạt nước bắn GPU';
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.renderOrder = 5;
  const dummy = new T.Matrix4();
  for (let i = 0; i < total; i++) mesh.setMatrixAt(i, dummy);
  mesh.instanceMatrix.needsUpdate = true;
  mesh.userData.keepInArrivalZone = true;
  mesh.userData.notLamp = true;
  return mesh;
}

/** Helper: merges several non-indexed primitives into one crisp sculpted mesh. */
function makeMergedMesh(geos, mat, name, pos, castShadow = true) {
  const norm = geos.map(g => {
    const ni = g.index ? g.toNonIndexed() : g;
    if (ni !== g) g.dispose();
    for (const k of Object.keys(ni.attributes)) {
      if (k !== 'position' && k !== 'normal' && k !== 'uv') ni.deleteAttribute(k);
    }
    return ni;
  });
  const merged = mergeGeometries(norm, false);
  norm.forEach(g => g.dispose());
  const mesh = new T.Mesh(merged, mat);
  mesh.name = name;
  mesh.position.set(pos[0], pos[1], pos[2]);
  mesh.castShadow = castShadow;
  mesh.receiveShadow = true;
  return mesh;
}

/**
 * Creates the complete AAA AN PHIM HQ Arrival Fountain (`a_hq_fountain`).
 */
export function createHqFountain(scene, terrain = null, { editable = false, nightUniform = null } = {}) {
  const group = new T.Group();
  group.name = 'hq-arrival-fountain';
  group.userData.keepInArrivalZone = true;
  group.userData.selectableGroup = true;
  group.userData.amenityId = 'a_hq_fountain';
  group.userData.isProp = true;
  group.userData.assetType = 'a_hq_fountain';

  const baseX = editable ? 0 : HQ_FOUNTAIN_WORLD_POS[0];
  const baseY = editable ? 0 : HQ_FOUNTAIN_WORLD_POS[1];
  const baseZ = editable ? 0 : HQ_FOUNTAIN_WORLD_POS[2];
  group.position.set(baseX, baseY, baseZ);

  const groundLocalY = (lx, lz) => {
    if (editable || !terrain?.height) return 0;
    return terrain.height(baseX + lx, baseZ + lz) - baseY;
  };

  // Water & rim levels (dead horizontal — identical in Studio & Campus so partIds & heights match 1:1!)
  // Campus `baseY = 5.22` -> `FLOOR_Y = 0.06` sits at 5.28m (+8cm strictly above max 5.20m island grass!)
  const RIM_TOP_Y = 0.46;
  const WATER_Y = 0.34;
  const FLOOR_Y = 0.06;
  const WALL_BOTTOM_Y = 0.0;

  const uTime = uniform(0.0).setGroup(renderGroup);
  const uNight = nightUniform || uniform(0.0).setGroup(renderGroup);

  // --- Shared Architectural Materials (TSL PBR) ---
  const travertineWallMat = applyFountainWetStoneTSL(
    applyArchSurfaceTSL(
      new T.MeshStandardNodeMaterial({ color: 0xe8dfd0, roughness: 0.56, metalness: 0.0 }),
      'travertine'
    ),
    uNight,
    WATER_Y,
    RIM_TOP_Y
  );
  const travertineCapMat = applyArchSurfaceTSL(
    new T.MeshStandardNodeMaterial({ color: 0xf2ebe0, roughness: 0.48, metalness: 0.0 }),
    'travertine'
  );
  const plinthCollarMat = applyArchSurfaceTSL(
    new T.MeshStandardNodeMaterial({ color: 0x8a8277, roughness: 0.72, metalness: 0.0 }),
    'travertine'
  );
  const poolFloorMat = createFountainPoolFloorTSL(uTime, uNight);
  const bronzeMat = new T.MeshStandardNodeMaterial({
    color: 0x2f373f,
    roughness: 0.38,
    metalness: 0.68
  });
  const ledRingMat = new T.MeshStandardNodeMaterial({
    color: 0xfff4d8,
    emissive: 0xffc666,
    emissiveIntensity: 0.35,
    roughness: 0.18
  });
  ledRingMat.userData = { noDedup: true, dynamicMaterial: true, nightLamp: true };

  // --- 1. Sculpted 3-Lobe Travertine Stone Basin Wall ---
  const outerPts = sampleThreeLobeContour(0.28, 96);
  const innerPts = sampleThreeLobeContour(-0.02, 96);
  const capOuterPts = sampleThreeLobeContour(0.34, 96);
  const capInnerPts = sampleThreeLobeContour(-0.06, 96);
  const plinthInnerPts = sampleThreeLobeContour(0.24, 96);
  const plinthOuterPts = sampleThreeLobeContour(0.50, 96);

  const wallShape = contourToShape(outerPts);
  wallShape.holes.push(contourToPath(innerPts));
  const wallHeight = RIM_TOP_Y - 0.08 - WALL_BOTTOM_Y;
  const wallGeo = new T.ExtrudeGeometry(wallShape, { depth: wallHeight, bevelEnabled: false, curveSegments: 1 });
  wallGeo.rotateX(-Math.PI / 2);
  wallGeo.translate(0, WALL_BOTTOM_Y, 0);
  const wallMesh = new T.Mesh(wallGeo, travertineWallMat);
  wallMesh.name = 'Thành đá bể phun nước';
  wallMesh.castShadow = true;
  wallMesh.receiveShadow = true;
  group.add(wallMesh);

  // --- 1B. Stepped Architectural Stone Base Plinth Collar (anchors basin cleanly into sloped lawn!) ---
  const plinthGeo = buildSteppedPlinthCollarGeo(plinthInnerPts, plinthOuterPts, groundLocalY, editable);
  const plinthMesh = new T.Mesh(plinthGeo, plinthCollarMat);
  plinthMesh.name = 'Chân đế đá giật cấp';
  plinthMesh.castShadow = true;
  plinthMesh.receiveShadow = true;
  group.add(plinthMesh);

  // --- 2. Overhanging Rounded Travertine Coping Rim ---
  const capShape = contourToShape(capOuterPts);
  capShape.holes.push(contourToPath(capInnerPts));
  const capGeo = new T.ExtrudeGeometry(capShape, {
    depth: 0.09,
    bevelEnabled: true,
    bevelThickness: 0.025,
    bevelSize: 0.025,
    bevelSegments: 2,
    curveSegments: 1
  });
  capGeo.rotateX(-Math.PI / 2);
  capGeo.translate(0, RIM_TOP_Y - 0.09, 0);
  const capMesh = new T.Mesh(capGeo, travertineCapMat);
  capMesh.name = 'Viền mũ đá bo tròn';
  capMesh.castShadow = true;
  capMesh.receiveShadow = true;
  group.add(capMesh);

  // --- 3. Submerged Cerulean Ceramic Mosaic Pool Floor (with live day/night caustics!) ---
  const floorShape = contourToShape(sampleThreeLobeContour(0.05, 72));
  const floorGeo = new T.ExtrudeGeometry(floorShape, { depth: 0.04, bevelEnabled: false, curveSegments: 1 });
  floorGeo.rotateX(-Math.PI / 2);
  floorGeo.translate(0, FLOOR_Y - 0.04, 0);
  const floorMesh = new T.Mesh(floorGeo, poolFloorMat);
  floorMesh.name = 'Đáy bể gạch mosaic';
  floorMesh.receiveShadow = true;
  group.add(floorMesh);

  // Underground retaining skirt on live sloped HQ lawn ONLY (tagged hqNightShowcase so Studio & Campus partIds stay 1:1!)
  if (!editable) {
    const skirtGeo = new T.ExtrudeGeometry(contourToShape(outerPts), { depth: 1.16, bevelEnabled: false, curveSegments: 1 });
    skirtGeo.rotateX(-Math.PI / 2);
    skirtGeo.translate(0, -1.14, 0);
    const skirtMesh = new T.Mesh(skirtGeo, travertineWallMat);
    skirtMesh.name = 'Móng đá âm nền sảnh HQ';
    skirtMesh.castShadow = true;
    skirtMesh.receiveShadow = true;
    skirtMesh.userData.hqNightShowcase = true;
    group.add(skirtMesh);
  }

  // --- 4. 5 Machined Bronze Jet Nozzles + Glowing Underwater LED Halo Rings ---
  const nozzleGeos = [];
  const ledRingGeos = [];
  for (const j of FOUNTAIN_JETS) {
    const base = new T.CylinderGeometry(j.r * 0.42, j.r * 0.65, 0.24, 12);
    base.translate(j.x, FLOOR_Y + 0.12, j.z);
    nozzleGeos.push(base);

    const tip = new T.CylinderGeometry(j.r * 0.20, j.r * 0.34, 0.14, 12);
    tip.translate(j.x, WATER_Y - 0.02, j.z);
    nozzleGeos.push(tip);

    const ring = new T.TorusGeometry(j.r * 0.82, 0.042, 8, 20);
    ring.rotateX(Math.PI / 2);
    ring.translate(j.x, WATER_Y - 0.10, j.z);
    ledRingGeos.push(ring);
  }
  const nozzlesMesh = makeMergedMesh(nozzleGeos, bronzeMat, 'Cụm 5 vòi phun đồng', [0, 0, 0], false);
  const ledRingsMesh = makeMergedMesh(ledRingGeos, ledRingMat, 'Vòng đèn LED âm nước', [0, 0, 0], false);
  ledRingsMesh.userData.nightLamp = true;
  group.add(nozzlesMesh, ledRingsMesh);

  // --- 5. Crystal TSL Animated Pool Water Surface ---
  const waterShape = contourToShape(sampleThreeLobeContour(0.02, 84));
  const waterGeo = new T.ShapeGeometry(waterShape, 1);
  waterGeo.rotateX(-Math.PI / 2);
  const waterMat = createFountainWaterTSL(uTime, uNight);
  const waterMesh = new T.Mesh(waterGeo, waterMat);
  waterMesh.name = 'Mặt nước đài phun';
  waterMesh.position.y = WATER_Y;
  waterMesh.renderOrder = 3;
  waterMesh.receiveShadow = true;
  group.add(waterMesh);

  // --- 6. 5 Choreographed Volumetric TSL Water Plumes (flush nozzle launch, zero conical skirt!) ---
  const plumeMat = createFountainPlumeTSL(uTime, uNight);
  for (const j of FOUNTAIN_JETS) {
    const pGeo = buildSinglePlumeGeometry(j);
    const pMesh = new T.Mesh(pGeo, plumeMat);
    pMesh.name = j.label;
    pMesh.position.set(j.x, WATER_Y - 0.03, j.z);
    pMesh.renderOrder = 4;
    pMesh.castShadow = false;
    pMesh.receiveShadow = false;
    group.add(pMesh);
  }

  // --- 7. 560 GPU Soft-Circular Water Pearls & Feathery Mist Curtain (`InstancedMesh`, 1 draw call!) ---
  const sprayMat = createFountainSprayTSL(uTime, uNight);
  const sprayMesh = buildFountainSprayMesh(sprayMat, WATER_Y);
  group.add(sprayMesh);

  // --- 8. 4 Warm Bronze Garden Bollard Lamps + Zero-Cost Radial Night Ground Light Pools ---
  const bollardSpots = [
    [-2.35, -2.55, 'Đèn trụ vườn Bắc-Trái'],
    [ 2.35, -2.55, 'Đèn trụ vườn Đông-Bắc'],
    [-3.68,  2.82, 'Đèn trụ vườn Tây-Nam'],
    [ 3.68,  2.82, 'Đèn trụ vườn Đông-Nam']
  ];
  const bollardPoolMat = createBollardLightPoolTSL(uNight);
  const bollardLights = [];
  for (const [bx, bz, label] of bollardSpots) {
    const by = groundLocalY(bx, bz);
    const post = new T.Mesh(new T.CylinderGeometry(0.085, 0.105, 0.62, 10), bronzeMat);
    post.name = `${label} (Thân)`;
    post.position.set(bx, by + 0.31, bz);
    post.castShadow = true;
    post.receiveShadow = true;
    group.add(post);

    const glowMat = new T.MeshStandardNodeMaterial({
      color: 0xfff5dc,
      emissive: 0xffcb74,
      emissiveIntensity: 0.35,
      roughness: 0.18
    });
    glowMat.userData = { noDedup: true, dynamicMaterial: true, nightLamp: true, isStudioLightMat: true };
    const head = new T.Mesh(new T.CylinderGeometry(0.09, 0.09, 0.24, 10), glowMat);
    head.name = `${label} (Bóng LED)`;
    head.position.set(bx, by + 0.72, bz);
    head.userData.isStudioLight = true;
    head.userData.nightLamp = true;
    head.userData.studioLight = {
      color: '#ffd28a',
      intensity: 3.1,
      castRadius: 0,
      nightOnly: true
    };
    group.add(head);
    bollardLights.push(head);

    const cap = new T.Mesh(new T.CylinderGeometry(0.115, 0.115, 0.055, 10), bronzeMat);
    cap.name = `${label} (Mũ đèn)`;
    cap.position.set(bx, by + 0.86, bz);
    cap.castShadow = true;
    group.add(cap);

    // Zero-cost additive warm ground light pool on grass beneath each bollard at night!
    const poolGeo = buildBollardLightPoolGeo(bx, bz, 1.48, groundLocalY);
    const poolMesh = new T.Mesh(poolGeo, bollardPoolMat);
    poolMesh.name = `${label} (Vầng sáng mặt cỏ)`;
    poolMesh.renderOrder = 2;
    poolMesh.castShadow = false;
    poolMesh.receiveShadow = false;
    poolMesh.userData.hqNightShowcase = true;
    poolMesh.userData.notLamp = true;
    group.add(poolMesh);
  }

  // --- 9. Single Balanced Hero Underwater Night PointLight (illuminates coping & plumes without hotspotting water!) ---
  const heroLight = new T.PointLight(0xffdaa0, 0, 15.5, 1.45);
  heroLight.name = 'hq-fountain-night-uplight';
  heroLight.position.set(0, WATER_Y + 1.25, -0.05);
  heroLight.castShadow = false;
  group.add(heroLight);

  group.traverse(o => {
    o.userData.keepInArrivalZone = true;
  });

  if (!editable) {
    applySavedAmenityConfig(group, 'a_hq_fountain', { castPointLight: true });
    registerOutdoorStudioLights(group, { castPointLight: true });
    if (scene) scene.add(group);
  }

  function tick(elapsedSec, nightAmount = 0) {
    uTime.value = elapsedSec;
    const n = T.MathUtils.clamp(Number(nightAmount) || 0, 0, 1);
    uNight.value = n;
    const nightOn = T.MathUtils.smoothstep(n, 0.25, 0.78);
    ledRingMat.emissiveIntensity = 0.20 + nightOn * 2.4;
    heroLight.intensity = nightOn * 9.5;
    heroLight.visible = nightOn > 0.01;
    if (editable) {
      for (const h of bollardLights) {
        if (h.material?.emissive) {
          h.material.emissiveIntensity = 0.12 + nightOn * 3.0;
        }
      }
    }
  }

  return { group, tick, uTime, uNight };
}
