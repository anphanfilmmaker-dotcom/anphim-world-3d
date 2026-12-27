/**
 * hq-fountain.js
 * AAA AN PHIM HQ Arrival Plaza Fountain (`a_hq_fountain`) — Single Source of Truth used 1:1
 * by BOTH the live Campus HQ Horseshoe Island (`[0, 5.20, 26.2]`) AND Xưởng Tiện Ích (`a_hq_fountain`)!
 *
 * Architecture (matching luxury 3-lobe clover plaza fountain reference):
 *  - Organic C2-smooth 3-lobe travertine stone basin with deep retaining skirt (zero gaps on sloped HQ lawn!)
 *  - Overhanging rounded travertine coping rim + recessed cerulean-teal mosaic pool floor
 *  - 5 choreographed volumetric TSL water plumes + 420 GPU ballistic droplets (`InstancedMesh`, 0ms CPU!)
 *  - Crystal TSL animated pool water with 5-source interference ripples, splash foam, caustics & night LED uplights
 *  - 4 warm bronze garden bollard lamps (real `isStudioLight` synced with `dayNight`)
 *  - Lush botanical border: boxwood domes, pink & white hydrangeas, ornamental fountain grasses & burgundy cordylines
 */
import * as T from 'three';
import { uniform, renderGroup } from 'three/tsl';
import { mergeGeometries } from './vendor/BufferGeometryUtils.js';
import { applyArchSurfaceTSL } from './tsl-shaders/tsl-architecture.js';
import {
  FOUNTAIN_JETS,
  createFountainWaterTSL,
  createFountainPlumeTSL,
  createFountainSprayTSL
} from './tsl-shaders/tsl-fountain.js';
import { applySavedAmenityConfig, registerOutdoorStudioLights } from './outdoor-amenities.js';

export const HQ_FOUNTAIN_WORLD_POS = Object.freeze([0, 5.05, 26.2]);

/**
 * Generates a smooth C2 organic 3-lobe (trefoil / clover) closed 2D contour via smooth-min union
 * of 3 circles (top north lobe + two broader south lobes) matching the teardrop HQ horseshoe island!
 * Returns array of `[x, z]` points in fountain local space.
 */
function sampleThreeLobeContour(radialOffset = 0, segments = 96) {
  // 3 lobes in local (x, z): North apex (-Z toward HQ stairs), South-Left (-X,+Z), South-Right (+X,+Z)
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

  // Raymarch outward from centroid (0, 0.05) at each angle to find exact smooth contour boundary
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
    // rotateX(-PI/2) maps (x, y, 0) -> (x, 0, -y), so y = -z reproduces exact +z!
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
 * Builds a single multi-shell volumetric water plume BufferGeometry (inner core + mid plume + outer mist curtain + top splash crown)
 * with custom attributes `aJetPhase` & `aJetShell` for GPU TSL animation.
 */
function buildSinglePlumeGeometry(jet) {
  const parts = [];
  const shells = [
    // Inner dense aerated column
    { rBot: jet.r * 0.52, rTop: jet.r * 0.26, h: jet.h, y0: 0.0, shell: 0.0, segs: 14, hSegs: 10, flare: 0.12 },
    // Middle frothy plume
    { rBot: jet.r * 0.92, rTop: jet.r * 0.54, h: jet.h * 0.95, y0: 0.0, shell: 0.5, segs: 16, hSegs: 10, flare: 0.30 },
    // Outer translucent cascading mist curtain (wider at base!)
    { rBot: jet.r * 1.65, rTop: jet.r * 0.42, h: jet.h * 0.84, y0: 0.0, shell: 1.0, segs: 16, hSegs: 10, flare: 0.48 }
  ];

  for (const sh of shells) {
    const g = new T.CylinderGeometry(sh.rTop, sh.rBot, sh.h, sh.segs, sh.hSegs, true);
    g.translate(0, sh.y0 + sh.h * 0.5, 0);
    // Sculpt organic parabolic plume silhouette (gentle bell flare near base & soft blossom near top!)
    const pos = g.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const px = pos.getX(i), py = pos.getY(i), pz = pos.getZ(i);
      const t = T.MathUtils.clamp(py / Math.max(0.01, sh.h), 0, 1);
      const baseBell = 1.0 + Math.pow(1.0 - t, 3.0) * sh.flare;
      const topPinch = 1.0 - Math.pow(Math.max(0, t - 0.72) / 0.28, 2.0) * 0.42;
      const mul = baseBell * topPinch;
      pos.setXYZ(i, px * mul, py, pz * mul);
    }
    g.computeVertexNormals();
    const nonIdx = g.index ? g.toNonIndexed() : g;
    if (nonIdx !== g) g.dispose();
    const vCount = nonIdx.attributes.position.count;
    const phaseArr = new Float32Array(vCount).fill(jet.phase);
    const shellArr = new Float32Array(vCount).fill(sh.shell);
    nonIdx.setAttribute('aJetPhase', new T.BufferAttribute(phaseArr, 1));
    nonIdx.setAttribute('aJetShell', new T.BufferAttribute(shellArr, 1));
    parts.push(nonIdx);
  }

  const merged = mergeGeometries(parts, false);
  parts.forEach(p => p.dispose());
  return merged;
}

/**
 * Builds the 420-droplet GPU ballistic spray curtain (`InstancedMesh`, 1 draw call, 0.00ms CPU!).
 */
function buildFountainSprayMesh(sprayMat, waterY) {
  // Keep unit geometry compact & strictly y >= 0 so Box3.setFromObject in Xưởng Tiện Ích grounds at exact y = 0.000!
  const baseGeo = new T.OctahedronGeometry(0.05, 0);
  baseGeo.translate(0, 0.05, 0);
  // Distribute droplets proportionally to each jet's visual prominence
  const counts = [140, 82, 82, 58, 58];
  const total = counts.reduce((a, b) => a + b, 0);

  const originArr = new Float32Array(total * 4);
  const velPhaseArr = new Float32Array(total * 4);

  // Deterministic PRNG so Studio & Campus look 100% identical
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
    // Target apex h = vy^2 / (2 * 9.2) => vy = sqrt(2 * 9.2 * h)
    const baseVy = Math.sqrt(2 * 9.2 * j.h);
    for (let k = 0; k < n; k++) {
      const ang = rng() * Math.PI * 2;
      const radialStart = rng() * j.r * 0.45;
      const ox = j.x + Math.cos(ang) * radialStart;
      const oz = j.z + Math.sin(ang) * radialStart;
      const vy = baseVy * (0.72 + rng() * 0.34);
      const spread = (0.35 + rng() * 0.85) * (0.55 + j.strength * 0.55);
      const vx = Math.cos(ang) * spread;
      const vz = Math.sin(ang) * spread;
      const radius = 0.032 + rng() * 0.044;
      const phase0 = rng();

      originArr[idx * 4]     = ox;
      originArr[idx * 4 + 1] = waterY + 0.04;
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

/** Helper: merges several non-indexed primitives into one crisp sculpted botanical cluster mesh. */
function makeMergedMesh(geos, mat, name, pos, castShadow = true) {
  const norm = geos.map(g => {
    const ni = g.index ? g.toNonIndexed() : g;
    if (ni !== g) g.dispose();
    // Keep only position, normal, uv so mergeGeometries never rejects mismatched attributes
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

function buildBoxwoodGeo(rx, ry, rz) {
  const parts = [];
  const main = new T.IcosahedronGeometry(1.0, 2);
  main.scale(rx, ry * 0.85, rz);
  main.translate(0, ry * 0.84, 0);
  parts.push(main);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + 0.4;
    const sub = new T.IcosahedronGeometry(0.52, 1);
    sub.scale(rx * 0.9, ry * 0.78, rz * 0.9);
    sub.translate(Math.cos(a) * rx * 0.48, ry * 0.56, Math.sin(a) * rz * 0.48);
    parts.push(sub);
  }
  return parts;
}

function buildHydrangeaGeos(scale = 1.0) {
  const leafGeos = [];
  const bloomGeos = [];
  // Lush dark-green leafy mound underneath
  const mound = new T.IcosahedronGeometry(0.68 * scale, 1);
  mound.scale(1.18, 0.56, 1.12);
  mound.translate(0, 0.28 * scale, 0);
  leafGeos.push(mound);
  // 7 clustered round hydrangea blossom puffs on top!
  const offsets = [
    [ 0.00, 0.56,  0.00, 0.30],
    [-0.36, 0.46,  0.18, 0.25],
    [ 0.36, 0.48,  0.14, 0.26],
    [-0.18, 0.44, -0.32, 0.24],
    [ 0.22, 0.45, -0.28, 0.25],
    [-0.42, 0.34, -0.14, 0.21],
    [ 0.06, 0.36,  0.38, 0.22]
  ];
  for (const [ox, oy, oz, r] of offsets) {
    const b = new T.IcosahedronGeometry(r * scale, 1);
    b.scale(1.06, 0.88, 1.06);
    b.translate(ox * scale, oy * scale, oz * scale);
    bloomGeos.push(b);
  }
  return { leafGeos, bloomGeos };
}

function buildFountainGrassGeos(scale = 1.0) {
  const blades = [];
  const count = 18;
  for (let i = 0; i < count; i++) {
    const ang = (i / count) * Math.PI * 2 + (i % 3) * 0.13;
    const h = (0.72 + (i % 4) * 0.14) * scale;
    const lean = 0.42 + (i % 3) * 0.16;
    const g = new T.ConeGeometry(0.055 * scale, h, 4);
    g.translate(0, h * 0.5, 0);
    g.rotateZ(lean);
    g.rotateY(ang);
    g.translate(Math.cos(ang) * 0.12 * scale, -0.02, Math.sin(ang) * 0.12 * scale);
    blades.push(g);
  }
  return blades;
}

function buildCordylineGeos(scale = 1.0) {
  const blades = [];
  const count = 12;
  for (let i = 0; i < count; i++) {
    const ang = (i / count) * Math.PI * 2 + (i % 2) * 0.22;
    const h = (0.64 + (i % 3) * 0.12) * scale;
    const lean = 0.55 + (i % 3) * 0.18;
    const g = new T.ConeGeometry(0.085 * scale, h, 4);
    g.scale(1.0, 1.0, 0.35);
    g.translate(0, h * 0.5, 0);
    g.rotateZ(lean);
    g.rotateY(ang);
    blades.push(g);
  }
  return blades;
}

/**
 * Creates the complete AAA AN PHIM HQ Arrival Fountain (`a_hq_fountain`).
 * - When `editable = false` (live Campus): grounds perimeter plants/lamps on real terrain slope,
 *   applies saved `buildings_config/a_hq_fountain.json`, and registers lights with `dayNight`.
 * - When `editable = true` (Xưởng Tiện Ích): centers at `(0, 0, 0)` on a flat preview lawn with
 *   100% identical `partId` ordering so every Studio edit maps 1:1 to Campus!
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

  // Local Y offset matching the gentle south slope of the HQ island on Campus (0 in Studio)
  const groundLocalY = (lx, lz) => {
    if (editable || !terrain?.height) return 0;
    return terrain.height(baseX + lx, baseZ + lz) - baseY;
  };

  // Water & rim levels (dead horizontal level — identical in Studio & Campus so partIds & heights match 1:1!)
  // Studio sits flush on y = 0; on Campus (`baseY = 5.05`) an underground retaining skirt extends to -0.95m
  // so there are ZERO floating corners across the gently sloped HQ horseshoe lawn (5.20m north -> 4.55m south)!
  const RIM_TOP_Y = 0.46;
  const WATER_Y = 0.34;
  const FLOOR_Y = 0.04;
  const WALL_BOTTOM_Y = 0.0;

  const uTime = uniform(0.0).setGroup(renderGroup);
  const uNight = nightUniform || uniform(0.0).setGroup(renderGroup);

  // --- Shared Architectural Materials (TSL PBR) ---
  const travertineWallMat = applyArchSurfaceTSL(
    new T.MeshStandardNodeMaterial({ color: 0xe8dfd0, roughness: 0.56, metalness: 0.0 }),
    'travertine'
  );
  const travertineCapMat = applyArchSurfaceTSL(
    new T.MeshStandardNodeMaterial({ color: 0xf2ebe0, roughness: 0.48, metalness: 0.0 }),
    'travertine'
  );
  const poolFloorMat = new T.MeshStandardNodeMaterial({
    color: 0x266580,
    roughness: 0.62,
    metalness: 0.04
  });
  const bronzeMat = new T.MeshStandardNodeMaterial({
    color: 0x2f373f,
    roughness: 0.38,
    metalness: 0.68
  });
  const ledRingMat = new T.MeshStandardNodeMaterial({
    color: 0xfff4d8,
    emissive: 0xffcc70,
    emissiveIntensity: 0.4,
    roughness: 0.18
  });
  ledRingMat.userData = { noDedup: true, dynamicMaterial: true, nightLamp: true };

  // Botanical materials
  const boxwoodMat = new T.MeshStandardNodeMaterial({ color: 0x4b8f38, roughness: 0.86, metalness: 0.0 });
  const leafDarkMat = new T.MeshStandardNodeMaterial({ color: 0x356d2c, roughness: 0.88, metalness: 0.0 });
  const grassLimeMat = new T.MeshStandardNodeMaterial({ color: 0x8db64b, roughness: 0.84, metalness: 0.0 });
  const cordylineMat = new T.MeshStandardNodeMaterial({ color: 0x8c3543, roughness: 0.74, metalness: 0.02 });
  const hydrangeaPinkMat = new T.MeshStandardNodeMaterial({ color: 0xf094b4, roughness: 0.78, metalness: 0.0 });
  const hydrangeaWhiteMat = new T.MeshStandardNodeMaterial({ color: 0xf7f5ec, roughness: 0.78, metalness: 0.0 });

  // --- 1. Sculpted 3-Lobe Travertine Stone Basin Wall (Extruded ring with deep retaining skirt) ---
  const outerPts = sampleThreeLobeContour(0.28, 96);
  const innerPts = sampleThreeLobeContour(-0.02, 96);
  const capOuterPts = sampleThreeLobeContour(0.34, 96);
  const capInnerPts = sampleThreeLobeContour(-0.06, 96);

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

  // --- 3. Submerged Cerulean-Teal Mosaic Pool Floor ---
  const floorShape = contourToShape(sampleThreeLobeContour(0.05, 72));
  const floorGeo = new T.ExtrudeGeometry(floorShape, { depth: 0.04, bevelEnabled: false, curveSegments: 1 });
  floorGeo.rotateX(-Math.PI / 2);
  floorGeo.translate(0, FLOOR_Y - 0.04, 0);
  const floorMesh = new T.Mesh(floorGeo, poolFloorMat);
  floorMesh.name = 'Đáy bể gạch xanh lam';
  floorMesh.receiveShadow = true;
  group.add(floorMesh);

  // Underground retaining plinth skirt on live sloped HQ lawn ONLY (tagged hqNightShowcase so Studio & Campus partIds stay 1:1!)
  if (!editable) {
    const skirtGeo = new T.ExtrudeGeometry(contourToShape(outerPts), { depth: 0.96, bevelEnabled: false, curveSegments: 1 });
    skirtGeo.rotateX(-Math.PI / 2);
    skirtGeo.translate(0, -0.94, 0);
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

    const ring = new T.TorusGeometry(j.r * 0.85, 0.045, 8, 20);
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
  // Subdivide water plane slightly via radial tessellation isn't needed for fragment ripples,
  // and ShapeGeometry already fans cleanly across all 3 lobes!
  const waterMat = createFountainWaterTSL(uTime, uNight);
  const waterMesh = new T.Mesh(waterGeo, waterMat);
  waterMesh.name = 'Mặt nước đài phun';
  waterMesh.position.y = WATER_Y;
  waterMesh.renderOrder = 3;
  waterMesh.receiveShadow = true;
  group.add(waterMesh);

  // --- 6. 5 Choreographed Volumetric TSL Water Plumes (each individually editable in Studio!) ---
  const plumeMat = createFountainPlumeTSL(uTime, uNight);
  for (const j of FOUNTAIN_JETS) {
    const pGeo = buildSinglePlumeGeometry(j);
    const pMesh = new T.Mesh(pGeo, plumeMat);
    pMesh.name = j.label;
    pMesh.position.set(j.x, WATER_Y - 0.04, j.z);
    pMesh.renderOrder = 4;
    pMesh.castShadow = false;
    pMesh.receiveShadow = false;
    group.add(pMesh);
  }

  // --- 7. 420 GPU Ballistic Water Droplets & Mist Curtain (`InstancedMesh`, 1 draw call!) ---
  const sprayMat = createFountainSprayTSL(uTime, uNight);
  const sprayMesh = buildFountainSprayMesh(sprayMat, WATER_Y);
  group.add(sprayMesh);

  // --- 8. 4 Warm Bronze Garden Bollard Lamps Framing the Fountain (real night-synced Studio Lights!) ---
  const bollardSpots = [
    [-1.65, -3.55, 'Đèn trụ vườn Bắc-Trái'],
    [ 2.05, -1.65, 'Đèn trụ vườn Đông-Bắc'],
    [-3.68,  2.82, 'Đèn trụ vườn Tây-Nam'],
    [ 3.68,  2.82, 'Đèn trụ vườn Đông-Nam']
  ];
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
      castRadius: 0, // Main fountain underwater PointLight + glowing emissive heads keep GPU budget ultra-lean!
      nightOnly: true
    };
    group.add(head);
    bollardLights.push(head);

    const cap = new T.Mesh(new T.CylinderGeometry(0.115, 0.115, 0.055, 10), bronzeMat);
    cap.name = `${label} (Mũ đèn)`;
    cap.position.set(bx, by + 0.86, bz);
    cap.castShadow = true;
    group.add(cap);
  }

  // --- 9. Luxury Surrounding Garden Beds (Boxwood domes, Pink/White Hydrangeas, Ornamental Grass & Burgundy Cordylines) ---
  // Exact composition matching Sếp's reference photo inside the teardrop horseshoe lawn!
  const boxwoods = [
    [-2.15, -2.85, 0.72, 0.56, 0.66, 'Bụi xanh Bắc-Trái'],
    [ 0.15, -4.15, 0.96, 0.48, 0.70, 'Bụi xanh Đỉnh Bắc'],
    [ 2.45, -0.82, 0.62, 0.48, 0.60, 'Bụi xanh Eo Đông'],
    [-0.22,  2.72, 0.66, 0.54, 0.62, 'Bụi xanh Eo Nam'],
    [-2.75,  2.96, 0.58, 0.42, 0.54, 'Bụi xanh Tây-Nam']
  ];
  for (const [px, pz, rx, ry, rz, label] of boxwoods) {
    const py = groundLocalY(px, pz);
    group.add(makeMergedMesh(buildBoxwoodGeo(rx, ry, rz), boxwoodMat, label, [px, py, pz]));
  }

  const hydrangeas = [
    [-2.18, -1.55, 1.15, hydrangeaPinkMat,  'Cẩm tú cầu hồng Tây-Bắc'],
    [ 1.25,  2.85, 1.12, hydrangeaPinkMat,  'Cẩm tú cầu hồng Nam'],
    [ 3.55,  1.88, 1.15, hydrangeaWhiteMat, 'Cẩm tú cầu trắng Đông-Nam']
  ];
  for (const [px, pz, sc, bMat, label] of hydrangeas) {
    const py = groundLocalY(px, pz);
    const { leafGeos, bloomGeos } = buildHydrangeaGeos(sc);
    group.add(makeMergedMesh(leafGeos, leafDarkMat, `${label} (Lá)`, [px, py, pz]));
    group.add(makeMergedMesh(bloomGeos, bMat, `${label} (Hoa)`, [px, py, pz]));
  }

  const grasses = [
    [ 1.55, -3.55, 1.28, 'Cỏ đuôi chồn Đông-Bắc'],
    [-2.85, -0.52, 1.12, 'Cỏ đuôi chồn Eo Tây']
  ];
  for (const [px, pz, sc, label] of grasses) {
    const py = groundLocalY(px, pz);
    group.add(makeMergedMesh(buildFountainGrassGeos(sc), grassLimeMat, label, [px, py, pz]));
  }

  const cordylines = [
    [ 2.15, -2.42, 1.05, 'Huyết dụ đỏ Đông-Bắc'],
    [-3.18,  2.65, 1.02, 'Huyết dụ đỏ Tây-Nam']
  ];
  for (const [px, pz, sc, label] of cordylines) {
    const py = groundLocalY(px, pz);
    group.add(makeMergedMesh(buildCordylineGeos(sc), cordylineMat, label, [px, py, pz]));
  }

  // --- 10. Single Hero Underwater Night PointLight (illuminates jets, basin & surrounding flowers at night!) ---
  const heroLight = new T.PointLight(0xffdca2, 0, 14.0, 1.45);
  heroLight.name = 'hq-fountain-night-uplight';
  heroLight.position.set(0, WATER_Y + 0.95, 0.15);
  heroLight.castShadow = false;
  group.add(heroLight);

  // Protect all meshes inside arrival zone
  group.traverse(o => {
    o.userData.keepInArrivalZone = true;
  });

  if (!editable) {
    // Apply any saved Xưởng Tiện Ích edits (`buildings_config/a_hq_fountain.json`) 1:1 on live Campus!
    applySavedAmenityConfig(group, 'a_hq_fountain', { castPointLight: true });
    registerOutdoorStudioLights(group, { castPointLight: true });
    if (scene) scene.add(group);
  }

  function tick(elapsedSec, nightAmount = 0) {
    uTime.value = elapsedSec;
    const n = T.MathUtils.clamp(Number(nightAmount) || 0, 0, 1);
    uNight.value = n;
    // Underwater LED ring glow + warm night uplight intensity
    const nightOn = T.MathUtils.smoothstep(n, 0.25, 0.78);
    ledRingMat.emissiveIntensity = 0.22 + nightOn * 3.4;
    heroLight.intensity = nightOn * 16.0;
    heroLight.visible = nightOn > 0.01;
    // In Studio preview (where dayNight isn't driving studioLights), sync the 4 garden bollards directly too
    if (editable) {
      for (const h of bollardLights) {
        if (h.material?.emissive) {
          h.material.emissiveIntensity = 0.12 + nightOn * 3.2;
        }
      }
    }
  }

  return { group, tick, uTime, uNight };
}
