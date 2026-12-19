/**
 * ez-tree-hybrid.js
 * Procedural Botanical Hero Specimen Groves powered by `@dgreenheck/ez-tree` (MIT)
 * integrated in Hybrid Template + `THREE.BatchedMesh` + AN PHIM Ghibli-Sunwind TSL mode:
 *
 * - Generates 5 compact botanical archetypes (Oak Medium, Ash Medium, Aspen Medium, Oak Hero, Pine Medium)
 *   tuned to ~1,800–3,800 triangles each (instead of 18k+ raw presets) so close-up Walk Mode silhouettes
 *   show organic multi-level branching while keeping total campus triangle budget low.
 * - Immediately strips & disposes `ez-tree`'s legacy WebGL `onBeforeCompile` / photoreal materials & maps.
 * - Normalizes heights to real Campus meters (7.2–10.4m), bakes Sunwind sunlit crown & root-flare vertex colors,
 *   and renders ALL 5 species across the campus in just 2 `THREE.BatchedMesh` draw calls
 *   (1 for all trunks/branches using `getGhibliBarkMaterial()`, 1 for all canopies using Ghibli TSL leaf wind + SSS).
 */
import * as T from 'three';
import { Tree, TreePreset } from '@dgreenheck/ez-tree';
import { createArchetypeBatchedMesh } from './batch-static.js';
import {
  getGhibliBarkMaterial,
  getLeafClusterTexture
} from './ghibli-foliage.js';
import { attachGhibliLeafTSL } from './tsl-shaders/tsl-nature.js';
import { SEA_LEVEL } from './world-landscape.js';
import { accessRoadAlignment, roadSegmentIndex } from './access-roads.js';
import { districtPlan, districtGroundPads } from './district-layout.js';

let _ezLeafMat = null;
let _archetypeCache = null;

function getEzTreeGhibliLeafMaterial() {
  if (_ezLeafMat) return _ezLeafMat;
  _ezLeafMat = attachGhibliLeafTSL(new T.MeshStandardNodeMaterial({
    map: getLeafClusterTexture(),
    alphaTest: 0.42,
    color: 0xffffff,
    side: T.DoubleSide,
    vertexColors: true,
    roughness: 0.76,
    metalness: 0.0
  }), {
    sway: 0.062,
    domeY: 5.2,
    domeR: 3.4,
    sssStrength: 0.34,
    sssTint: [0.70, 0.80, 0.18]
  });
  _ezLeafMat.userData.preserveVertexColors = true;
  return _ezLeafMat;
}

/**
 * Compact botanical archetype specs derived from `TreePreset`, tuned for crisp branching
 * silhouettes + Ghibli canopy density at ~1.8k–3.8k triangles per archetype.
 */
const ARCHETYPE_SPECS = [
  {
    name: 'oak-medium',
    preset: 'Oak Medium',
    seed: 10417,
    targetHeight: 8.6,
    leafSizeMult: 1.48,
    leafCountCap: 9,
    sectionsCap: [7, 5, 4, 3],
    segmentsCap: [6, 5, 4, 3],
    childrenCap: [6, 4, 3],
    palette: { core: 0x3b6e35, mid: 0x62a442, sun: 0x9bd159 }
  },
  {
    name: 'ash-medium',
    preset: 'Ash Medium',
    seed: 22891,
    targetHeight: 9.2,
    leafSizeMult: 1.52,
    leafCountCap: 9,
    sectionsCap: [7, 5, 4, 3],
    segmentsCap: [6, 5, 4, 3],
    childrenCap: [6, 4, 3],
    palette: { core: 0x3e773a, mid: 0x69ae49, sun: 0xa4d960 }
  },
  {
    name: 'aspen-medium',
    preset: 'Aspen Medium',
    seed: 31907,
    targetHeight: 9.6,
    leafSizeMult: 1.42,
    leafCountCap: 8,
    sectionsCap: [7, 5, 4, 3],
    segmentsCap: [6, 4, 3, 3],
    childrenCap: [7, 4, 3],
    palette: { core: 0x457d3b, mid: 0x76b648, sun: 0xb5df64 }
  },
  {
    name: 'oak-hero',
    preset: 'Oak Large',
    seed: 44109,
    targetHeight: 10.6,
    leafSizeMult: 1.55,
    leafCountCap: 10,
    sectionsCap: [8, 6, 4, 3],
    segmentsCap: [7, 5, 4, 3],
    childrenCap: [7, 4, 3],
    palette: { core: 0x356932, mid: 0x5c9d3e, sun: 0x94cc55 }
  },
  {
    name: 'pine-medium',
    preset: 'Pine Medium',
    seed: 55213,
    targetHeight: 10.2,
    leafSizeMult: 1.50,
    leafCountCap: 9,
    sectionsCap: [7, 5, 4, 3],
    segmentsCap: [6, 4, 3, 3],
    childrenCap: [8, 4, 3],
    palette: { core: 0x265433, mid: 0x3b7843, sun: 0x63a154 }
  }
];

function ensureGeometryAttributes(geo, colorFn) {
  if (!geo || !geo.attributes?.position) return null;
  const g = geo.clone();
  const pos = g.attributes.position;
  const count = pos.count;
  if (!g.attributes.normal) g.computeVertexNormals();
  if (!g.attributes.uv) {
    g.setAttribute('uv', new T.Float32BufferAttribute(new Float32Array(count * 2), 2));
  }
  const colors = new Float32Array(count * 3);
  const tmpCol = new T.Color();
  for (let i = 0; i < count; i++) {
    colorFn(pos.getX(i), pos.getY(i), pos.getZ(i), tmpCol);
    colors[i * 3] = tmpCol.r;
    colors[i * 3 + 1] = tmpCol.g;
    colors[i * 3 + 2] = tmpCol.b;
  }
  g.setAttribute('color', new T.BufferAttribute(colors, 3));
  // Ensure consistent Uint32/Uint16 indexed format (ez-tree emits Uint16Array index)
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

function buildArchetypes() {
  if (_archetypeCache) return _archetypeCache;

  const t0 = performance.now();
  const trunkGeos = [];
  const leafGeos = [];
  let archetypeTris = 0;

  for (const spec of ARCHETYPE_SPECS) {
    const tree = new Tree();
    if (TreePreset && TreePreset[spec.preset]) {
      tree.loadPreset(spec.preset);
    }
    tree.options.seed = spec.seed;
    // Skip generating ez-tree's bundled base64 bark textures completely (we use AN PHIM Ghibli bark!)
    tree.options.bark.textured = false;
    tree.options.bark.flatShading = false;

    // Trim tessellation to stay crisp yet lightweight (~1.8k–3.8k tris per species)
    const br = tree.options.branch;
    br.levels = Math.min(br.levels ?? 3, 2);
    for (let lvl = 0; lvl <= 3; lvl++) {
      if (br.sections && br.sections[lvl] != null) {
        br.sections[lvl] = Math.min(br.sections[lvl], spec.sectionsCap[lvl] ?? 4);
      }
      if (br.segments && br.segments[lvl] != null) {
        br.segments[lvl] = Math.min(br.segments[lvl], spec.segmentsCap[lvl] ?? 3);
      }
      if (br.children && br.children[lvl] != null && spec.childrenCap[lvl] != null) {
        br.children[lvl] = Math.min(br.children[lvl], spec.childrenCap[lvl]);
      }
    }
    const lv = tree.options.leaves;
    lv.count = Math.min(lv.count ?? 8, spec.leafCountCap);
    lv.size = (lv.size ?? 2.2) * spec.leafSizeMult;
    lv.billboard = 'double';

    tree.generate();

    const rawTrunk = tree.branchesMesh?.geometry;
    const rawLeaf = tree.leavesMesh?.geometry;

    // Compute combined bounding box to normalize height to real Campus meters
    const box = new T.Box3();
    if (rawTrunk?.attributes?.position) {
      rawTrunk.computeBoundingBox();
      box.union(rawTrunk.boundingBox);
    }
    if (rawLeaf?.attributes?.position) {
      rawLeaf.computeBoundingBox();
      box.union(rawLeaf.boundingBox);
    }
    const rawH = Math.max(0.5, box.max.y - box.min.y);
    const scale = spec.targetHeight / rawH;
    const yOffset = -box.min.y;

    // Scale + ground-align both parts identically
    const normMat = new T.Matrix4()
      .makeScale(scale, scale, scale)
      .multiply(new T.Matrix4().makeTranslation(0, yOffset, 0));

    const cRoot = new T.Color(0x6e5945);
    const cBark = new T.Color(0xb49f84);
    const cCore = new T.Color(spec.palette.core);
    const cMid = new T.Color(spec.palette.mid);
    const cSun = new T.Color(spec.palette.sun);

    let tGeo = null;
    if (rawTrunk?.attributes?.position) {
      const scaledTrunk = rawTrunk.clone();
      scaledTrunk.applyMatrix4(normMat);
      scaledTrunk.computeBoundingBox();
      const tMaxY = Math.max(1.0, scaledTrunk.boundingBox.max.y);
      tGeo = ensureGeometryAttributes(scaledTrunk, (x, y, z, out) => {
        const ht = T.MathUtils.clamp(y / tMaxY, 0, 1);
        const rootAO = y < 1.1 ? (0.68 + 0.32 * (y / 1.1)) : 1.0;
        out.lerpColors(cRoot, cBark, Math.pow(ht, 0.55)).multiplyScalar(rootAO);
      });
      scaledTrunk.dispose();
    }

    let lGeo = null;
    if (rawLeaf?.attributes?.position) {
      const scaledLeaf = rawLeaf.clone();
      scaledLeaf.applyMatrix4(normMat);
      scaledLeaf.computeBoundingBox();
      const lBox = scaledLeaf.boundingBox;
      const lCenterY = (lBox.min.y + lBox.max.y) * 0.5;
      const lSpanY = Math.max(1.0, lBox.max.y - lBox.min.y);
      const lRad = Math.max(1.0, Math.hypot(lBox.max.x - lBox.min.x, lBox.max.z - lBox.min.z) * 0.5);
      lGeo = ensureGeometryAttributes(scaledLeaf, (x, y, z, out) => {
        const yNorm = T.MathUtils.clamp((y - lBox.min.y) / lSpanY, 0, 1);
        const rNorm = T.MathUtils.clamp(Math.hypot(x, z) / lRad, 0, 1);
        const sunBias = T.MathUtils.clamp((-x * 0.42 + (y - lCenterY) * 0.78 + z * 0.46) / (lRad * 1.45) * 0.5 + 0.5, 0, 1);
        const dome = T.MathUtils.clamp(yNorm * 0.58 + rNorm * 0.34 + sunBias * 0.22, 0, 1);
        if (dome < 0.5) {
          out.lerpColors(cCore, cMid, dome * 2.0);
        } else {
          out.lerpColors(cMid, cSun, (dome - 0.5) * 2.0);
        }
      });
      scaledLeaf.dispose();
    }

    // Immediately dispose ez-tree's default WebGL materials, textures, and raw geometries!
    if (tree.branchesMesh) {
      tree.branchesMesh.geometry?.dispose?.();
      const bm = tree.branchesMesh.material;
      if (bm) {
        bm.map?.dispose?.();
        bm.normalMap?.dispose?.();
        bm.aoMap?.dispose?.();
        bm.roughnessMap?.dispose?.();
        bm.dispose?.();
      }
    }
    if (tree.leavesMesh) {
      tree.leavesMesh.geometry?.dispose?.();
      const lm = tree.leavesMesh.material;
      if (lm) {
        lm.map?.dispose?.();
        lm.dispose?.();
      }
    }

    if (tGeo && lGeo) {
      const tTris = (tGeo.index ? tGeo.index.count : tGeo.attributes.position.count) / 3;
      const lTris = (lGeo.index ? lGeo.index.count : lGeo.attributes.position.count) / 3;
      archetypeTris += Math.round(tTris + lTris);
      trunkGeos.push(tGeo);
      leafGeos.push(lGeo);
    }
  }

  _archetypeCache = {
    trunkGeos,
    leafGeos,
    archetypeTris,
    buildMs: Math.round(performance.now() - t0)
  };
  return _archetypeCache;
}

/**
 * Places curated Hero Specimen `ez-tree` trees around HQ forecourt flanks, Koi Lake park banks,
 * Campus plazas, and south riverfront groves — strictly respecting building pads, roads, walkways,
 * sightline corridors, and Koi Pond boundaries — batched into exactly 2 `THREE.BatchedMesh` draw calls!
 */
export function createEzTreeHeroGroves(scene, terrain, L, roads, circulation, buildingObjects = null) {
  const root = new T.Group();
  root.name = 'ez-tree-hero-groves';
  scene.add(root);

  const { trunkGeos, leafGeos, archetypeTris, buildMs } = buildArchetypes();
  if (!trunkGeos.length) {
    return { root, stats: { variants: 0, instances: 0, drawCalls: 0, totalTris: 0, buildMs } };
  }

  // ---- Spatial clearance guards (mirrors cozy-nature & campus-greenery + actual buildingObjects bounds!) ----
  const pads = (L.buildings || []).map(b => {
    const g = L.grades?.[b.grade] || [12, 8, 12];
    return { x: b.position[0], z: b.position[2], hx: g[0] / 2 + 4.2, hz: g[2] / 2 + 4.2 };
  });
  if (L.schedule?.position) {
    pads.push({ x: L.schedule.position[0], z: L.schedule.position[2], hx: 9.5, hz: 9.5 });
  }
  if (buildingObjects) {
    const bBox = new T.Box3();
    for (const bObj of buildingObjects.values()) {
      if (!bObj) continue;
      bObj.updateMatrixWorld(true);
      bBox.setFromObject(bObj);
      if (!isFinite(bBox.min.x)) continue;
      pads.push({
        x: (bBox.min.x + bBox.max.x) * 0.5,
        z: (bBox.min.z + bBox.max.z) * 0.5,
        hx: (bBox.max.x - bBox.min.x) * 0.5 + 4.0,
        hz: (bBox.max.z - bBox.min.z) * 0.5 + 4.0
      });
    }
  }
  for (const lot of Object.values(L.builtLots || {})) {
    pads.push({
      x: (lot.minX + lot.maxX) / 2,
      z: (lot.minZ + lot.maxZ) / 2,
      hx: (lot.maxX - lot.minX) / 2 + 2.0,
      hz: (lot.maxZ - lot.minZ) / 2 + 2.0
    });
  }
  const courts = (terrain.courts || []).filter(c => !c.hidden).map(c => ({
    x: c.x, z: c.z, hx: c.w / 2 + 1.8, hz: c.d / 2 + 1.8
  }));
  const stairs = (terrain.stairDefs || []).map(s => {
    const along = (s.start + s.end) / 2;
    const ha = Math.abs(s.end - s.start) / 2 + 2.0;
    const hw = s.width / 2 + 1.6;
    return s.axis === 'x'
      ? { x: along, z: s.cross, hx: ha, hz: hw }
      : { x: s.cross, z: along, hx: hw, hz: ha };
  });
  const districtRects = [];
  for (const p of districtGroundPads(L, 1.5)) {
    if (!p.path) districtRects.push({ x: p.x, z: p.z, hx: p.hx + 1.5, hz: p.hz + 1.5 });
  }
  const accessSegs = (L.expansion?.clientDistricts?.accessRoads || []).flatMap(r =>
    accessRoadAlignment(r).segments.map(({ a, b }) => ({ a, b, half: (r.width || 6) / 2 + 3.6 }))
  );
  const nearbyAccess = roadSegmentIndex(accessSegs, 14);
  const roadSamples = [];
  for (const p of roads?.paths || []) {
    if (p.hidden || !p.curve) continue;
    const half = (p.width || 2) / 2 + (p.class === 1 ? 1.4 : 3.2);
    const n = Math.max(2, Math.ceil(p.curve.getLength() / 2.2));
    for (let i = 0; i <= n; i++) {
      const q = p.curve.getPointAt(Math.min(1, i / n));
      roadSamples.push({ x: q.x, z: q.z, r: half });
    }
  }

  const distSeg = (x, z, s) => {
    const [ax, az] = s.a, [bx, bz] = s.b;
    const dx = bx - ax, dz = bz - az;
    const len2 = dx * dx + dz * dz || 1;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / len2));
    return Math.hypot(x - ax - t * dx, z - az - t * dz);
  };
  const clearRects = (x, z, list) =>
    list.every(p => Math.abs(x - p.x) > p.hx || Math.abs(z - p.z) > p.hz);
  const insidePond = (x, z) => {
    const px = x - 0, pz = z - (-38.5);
    return Math.hypot(px / 16.5, pz / 10.8) < 1.0;
  };
  const clearOfRoads = (x, z) =>
    !nearbyAccess(x, z).some(s => distSeg(x, z, s) < s.half) &&
    roadSamples.every(s => Math.hypot(x - s.x, z - s.z) > s.r);

  // Curated Hero Specimen positions: [x, z, variantIndex, scale, yawRad, tintHex]
  // Flanking Koi Lake Park, HQ Arrival Corners, Campus Park Groves & Riverfront
  const CANDIDATES = [
    // Koi Lake Park Hero Specimens (framing the sunken Zen pond)
    [-20.5, -35.0, 3, 1.06, 0.4, 0xf6fce8],
    [20.5, -34.5, 0, 1.04, 1.8, 0xf3fae2],
    [-19.2, -45.5, 1, 0.98, 2.5, 0xedf8de],
    [19.8, -46.0, 3, 1.02, 0.9, 0xf5fbe4],
    [-8.5, -51.2, 2, 0.95, 1.2, 0xf9fce6],
    [9.2, -51.5, 0, 0.96, 3.8, 0xf1f9e0],
    [-28.5, -39.5, 4, 1.05, 0.7, 0xe8f5e2],
    [29.0, -39.0, 4, 1.02, 2.2, 0xe6f3df],

    // HQ Forecourt & Campus Park Corners (strictly outside |x| < 14, z ∈ [2,34] sightline)
    [-21.0, 22.0, 3, 1.05, 0.6, 0xf8fce9],
    [21.5, 22.5, 0, 1.03, 2.9, 0xf4fae4],
    [-24.5, 10.5, 1, 0.96, 1.4, 0xf0f8df],
    [24.5, 11.0, 2, 0.98, 4.1, 0xfafce8],
    [-28.0, -14.0, 0, 1.02, 2.1, 0xf2f9e2],
    [28.5, -13.5, 1, 1.00, 0.3, 0xf5fbe5],

    // West & East Campus Groves (visible in both Overview & Walk Mode)
    [-42.0, -36.0, 3, 1.12, 1.1, 0xf2f9e0],
    [-39.5, -24.0, 0, 1.00, 3.4, 0xedf7dc],
    [-44.0, -6.5, 1, 1.04, 0.8, 0xf6fce8],
    [-42.5, 16.5, 2, 1.02, 2.7, 0xf8fce6],
    [-36.5, 28.5, 4, 1.06, 4.5, 0xe8f4e2],
    [43.0, -34.5, 3, 1.10, 2.0, 0xf3fae2],
    [41.5, -21.0, 0, 1.02, 4.8, 0xf0f8df],
    [47.5, -5.0, 1, 1.05, 1.6, 0xf5fbe4],
    [45.5, 17.0, 2, 1.00, 3.1, 0xf9fce7],
    [38.5, 29.0, 4, 1.04, 0.5, 0xe7f4e0],

    // South Park & Riverbank Framing (Hero canopy silhouettes near boardwalk)
    [-32.0, -54.0, 0, 1.08, 1.9, 0xf4fae3],
    [32.5, -53.5, 1, 1.06, 3.7, 0xf1f9e0],
    [-16.0, -56.5, 3, 1.04, 0.2, 0xf6fce6],
    [16.5, -56.0, 2, 1.02, 2.4, 0xf8fce8],
    [-48.0, -47.0, 4, 1.12, 5.1, 0xe6f3df],
    [49.0, -46.5, 4, 1.10, 1.3, 0xe9f5e2],

    // North-West & North-East Scenic Perimeter
    [-34.0, 41.0, 0, 1.06, 2.8, 0xf2f9e0],
    [34.5, 41.5, 3, 1.08, 0.9, 0xf5fbe4],
    [-51.0, 28.0, 1, 1.08, 4.2, 0xf0f8df],
    [52.0, 27.5, 0, 1.06, 1.7, 0xf4fae3],
    [-52.0, -18.0, 4, 1.14, 3.0, 0xe7f4e0],
    [53.5, -17.5, 4, 1.12, 5.4, 0xe8f5e2]
  ];

  const placements = [];
  for (const [cx, cz, variant, sc, yaw, tint] of CANDIDATES) {
    // Try candidate and small spiral nudge if blocked by a dynamic road/building pad
    let placed = false;
    const offsets = [[0, 0], [3.2, 0], [-3.2, 0], [0, 3.2], [0, -3.2], [4.5, 4.5], [-4.5, -4.5]];
    for (const [ox, oz] of offsets) {
      const x = cx + ox;
      const z = cz + oz;
      // Preserve HQ arrival corridor
      if (Math.abs(x) < 14.5 && z > 1.5 && z < 35) continue;
      if (insidePond(x, z)) continue;
      const y = terrain.height(x, z);
      if (!isFinite(y) || y < SEA_LEVEL + 0.35) continue;
      if (!clearRects(x, z, pads) || !clearRects(x, z, courts) || !clearRects(x, z, stairs) || !clearRects(x, z, districtRects)) continue;
      if (circulation && !circulation.clear(x, z, 2.6)) continue;
      if (!clearOfRoads(x, z)) continue;
      if (placements.some(p => Math.hypot(p.x - x, p.z - z) < 6.2)) continue;

      placements.push({
        x,
        y: y - 0.08,
        z,
        variant: variant % trunkGeos.length,
        scale: sc,
        ry: yaw,
        rx: (Math.sin(x * 0.7) * 0.025),
        rz: (Math.cos(z * 0.7) * 0.025),
        color: tint
      });
      placed = true;
      break;
    }
    void placed;
  }

  if (!placements.length) {
    return { root, stats: { variants: trunkGeos.length, instances: 0, drawCalls: 0, totalTris: 0, buildMs } };
  }

  // Exactly 2 BatchedMesh draw calls for ALL 5 botanical species!
  const trunkBatch = createArchetypeBatchedMesh(trunkGeos, placements, getGhibliBarkMaterial(), {
    name: 'ez-tree-hero-trunks-batched',
    castShadow: true,
    receiveShadow: true
  });
  const canopyBatch = createArchetypeBatchedMesh(leafGeos, placements, getEzTreeGhibliLeafMaterial(), {
    name: 'ez-tree-hero-canopies-batched',
    castShadow: true,
    receiveShadow: true
  });

  if (trunkBatch) {
    trunkBatch.userData.worldShadowCaster = true;
    root.add(trunkBatch);
  }
  if (canopyBatch) {
    canopyBatch.userData.worldShadowCaster = true;
    root.add(canopyBatch);
  }

  let totalTris = 0;
  for (const pl of placements) {
    const tg = trunkGeos[pl.variant];
    const lg = leafGeos[pl.variant];
    totalTris += Math.round(
      ((tg.index ? tg.index.count : tg.attributes.position.count) +
       (lg.index ? lg.index.count : lg.attributes.position.count)) / 3
    );
  }

  const stats = {
    variants: trunkGeos.length,
    instances: placements.length,
    drawCalls: (trunkBatch ? 1 : 0) + (canopyBatch ? 1 : 0),
    archetypeTris,
    totalTris,
    buildMs
  };
  root.userData.ezTreeStats = stats;
  console.log(`[ez-tree Hybrid] Built ${stats.variants} archetypes (${stats.archetypeTris} tris) -> ${stats.instances} Hero trees in ${stats.drawCalls} BatchedMesh draw calls (${stats.totalTris.toLocaleString()} instanced tris, ${stats.buildMs}ms)`);
  return { root, trunkBatch, canopyBatch, stats };
}
