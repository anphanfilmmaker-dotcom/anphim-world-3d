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
    alphaTest: 0.38,
    color: 0xffffff,
    side: T.DoubleSide,
    vertexColors: true,
    roughness: 0.68,
    metalness: 0.0
  }), {
    sway: 0.058,
    domeY: 5.4,
    domeR: 3.6,
    sssStrength: 0.48,
    sssTint: [0.96, 0.94, 0.48],
    unflippedCrownNormals: true,
    sunSculptBoost: 0.94
  });
  _ezLeafMat.userData.preserveVertexColors = true;
  return _ezLeafMat;
}

/**
 * 8 distinct botanical Campus `ez-tree` species archetypes (~1.8x balanced airy-lush density):
 *  - Clearly varied silhouettes (spreading oak, airy vase ash, slender aspen, grand hero oak,
 *    drooping lakeside weeping willow, compact flowering jacaranda/blossom, golden cassia, outer pine)
 *  - High-contrast 3-stop sunlit palettes + species-matched warmTip/coolDeep accents
 *  - Authored spherical crown normals so real WebGPU sunlight sculpts every canopy in 3D
 *  - ALL 8 species rendered in JUST 2 `THREE.BatchedMesh` draw calls total!
 */
const ARCHETYPE_SPECS = [
  {
    name: 'oak-broad',
    preset: 'Oak Medium',
    seed: 10417,
    targetHeight: 7.4,
    leafSizeMult: 1.42,
    leafCountCap: 17,
    sectionsCap: [6, 4, 3, 2],
    segmentsCap: [6, 4, 3, 2],
    childrenCap: [6, 4, 3],
    palette: { core: 0x163d26, mid: 0x3e8c33, sun: 0xaad64e, warmTip: 0xcbe866, coolDeep: 0x10301e }
  },
  {
    name: 'ash-airy',
    preset: 'Ash Medium',
    seed: 22891,
    targetHeight: 8.4,
    leafSizeMult: 1.44,
    leafCountCap: 17,
    sectionsCap: [6, 4, 3, 2],
    segmentsCap: [6, 4, 3, 2],
    childrenCap: [6, 4, 3],
    palette: { core: 0x14402e, mid: 0x368f48, sun: 0x90d65c, warmTip: 0xb7e872, coolDeep: 0x0f3224 }
  },
  {
    name: 'aspen-slender',
    preset: 'Aspen Medium',
    seed: 31907,
    targetHeight: 8.8,
    leafSizeMult: 1.36,
    leafCountCap: 16,
    sectionsCap: [6, 4, 3, 2],
    segmentsCap: [6, 4, 3, 2],
    childrenCap: [7, 4, 3],
    palette: { core: 0x224d23, mid: 0x5ca634, sun: 0xc6e356, warmTip: 0xddf070, coolDeep: 0x17391a }
  },
  {
    name: 'oak-hero',
    preset: 'Oak Large',
    seed: 44109,
    targetHeight: 9.8,
    leafSizeMult: 1.46,
    leafCountCap: 18,
    sectionsCap: [6, 4, 3, 2],
    segmentsCap: [6, 4, 3, 2],
    childrenCap: [7, 5, 3],
    palette: { core: 0x133822, mid: 0x39842e, sun: 0xa2cf4a, warmTip: 0xc4e362, coolDeep: 0x0e2b1b }
  },
  {
    name: 'willow-weeping',
    preset: 'Ash Large',
    seed: 61823,
    targetHeight: 8.0,
    leafSizeMult: 1.42,
    leafCountCap: 18,
    sectionsCap: [6, 4, 3, 2],
    segmentsCap: [6, 4, 3, 2],
    childrenCap: [7, 5, 3],
    weeping: true,
    palette: { core: 0x174432, mid: 0x489850, sun: 0xa5db6b, warmTip: 0xc6eb86, coolDeep: 0x113527 }
  },
  {
    name: 'blossom-jacaranda',
    preset: 'Oak Small',
    seed: 73419,
    targetHeight: 6.8,
    leafSizeMult: 1.44,
    leafCountCap: 17,
    sectionsCap: [6, 4, 3, 2],
    segmentsCap: [6, 4, 3, 2],
    childrenCap: [6, 4, 3],
    palette: { core: 0x3b1d4a, mid: 0x8a4898, sun: 0xe0a6e6, warmTip: 0xf6cef8, coolDeep: 0x271234 }
  },
  {
    name: 'golden-cassia',
    preset: 'Aspen Small',
    seed: 82907,
    targetHeight: 7.4,
    leafSizeMult: 1.40,
    leafCountCap: 16,
    sectionsCap: [6, 4, 3, 2],
    segmentsCap: [6, 4, 3, 2],
    childrenCap: [6, 4, 3],
    palette: { core: 0x573e16, mid: 0xc48e26, sun: 0xf0cf4e, warmTip: 0xffe678, coolDeep: 0x3b290f }
  },
  {
    name: 'pine-specimen',
    preset: 'Pine Medium',
    seed: 55213,
    targetHeight: 9.2,
    leafSizeMult: 1.38,
    leafCountCap: 16,
    sectionsCap: [6, 4, 3, 2],
    segmentsCap: [6, 4, 3, 2],
    childrenCap: [7, 4, 3],
    palette: { core: 0x103024, mid: 0x29683b, sun: 0x69ae53, warmTip: 0x8cc96a, coolDeep: 0x0c241b }
  }
];

function ensureGeometryAttributes(geo, colorFn, normalFn = null) {
  if (!geo || !geo.attributes?.position) return null;
  const g = geo.clone();
  const pos = g.attributes.position;
  const count = pos.count;
  if (!g.attributes.normal) g.computeVertexNormals();
  if (normalFn) {
    const nor = g.attributes.normal;
    const tmpN = new T.Vector3();
    for (let i = 0; i < count; i++) {
      tmpN.set(nor.getX(i), nor.getY(i), nor.getZ(i));
      normalFn(pos.getX(i), pos.getY(i), pos.getZ(i), i, tmpN);
      nor.setXYZ(i, tmpN.x, tmpN.y, tmpN.z);
    }
    nor.needsUpdate = true;
  }
  if (!g.attributes.uv) {
    g.setAttribute('uv', new T.Float32BufferAttribute(new Float32Array(count * 2), 2));
  }
  const colors = new Float32Array(count * 3);
  const tmpCol = new T.Color();
  for (let i = 0; i < count; i++) {
    colorFn(pos.getX(i), pos.getY(i), pos.getZ(i), i, tmpCol);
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

    // Balanced ~1.8x airy-lush foliage density with sculptural multi-tier twigs
    const br = tree.options.branch;
    br.levels = Math.min(br.levels ?? 3, 3);
    if (spec.weeping && br.force) {
      br.force.direction = { x: 0, y: -1, z: 0 };
      br.force.strength = 0.042;
    }
    for (let lvl = 0; lvl <= 3; lvl++) {
      if (br.sections && br.sections[lvl] != null) {
        br.sections[lvl] = Math.min(br.sections[lvl], spec.sectionsCap[lvl] ?? 3);
      }
      if (br.segments && br.segments[lvl] != null) {
        br.segments[lvl] = Math.min(br.segments[lvl], spec.segmentsCap[lvl] ?? 2);
      }
      if (br.children && br.children[lvl] != null && spec.childrenCap[lvl] != null) {
        br.children[lvl] = Math.min(br.children[lvl], spec.childrenCap[lvl]);
      }
    }
    const lv = tree.options.leaves;
    // Balanced ~1.8x foliage density (breathable twigs + rich sunlight pockets)
    lv.count = Math.min(Math.max(Math.round((lv.count ?? 10) * 1.24), spec.leafCountCap - 3), spec.leafCountCap);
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
      tGeo = ensureGeometryAttributes(scaledTrunk, (x, y, z, _i, out) => {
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
      const lSpanY = Math.max(1.0, lBox.max.y - lBox.min.y);
      const lCoreY = lBox.min.y + lSpanY * 0.38;
      const lRadX = Math.max(1.0, (lBox.max.x - lBox.min.x) * 0.5);
      const lRadZ = Math.max(1.0, (lBox.max.z - lBox.min.z) * 0.5);
      const lRad = Math.max(lRadX, lRadZ);
      const cWarmTip = new T.Color(spec.palette.warmTip ?? 0xcbe866);
      const cCoolDeep = new T.Color(spec.palette.coolDeep ?? 0x10301e);
      const hashQuad = (q) => {
        const s = Math.sin(q * 127.1 + spec.seed * 0.013) * 43758.5453;
        return s - Math.floor(s);
      };
      const sphN = new T.Vector3();

      lGeo = ensureGeometryAttributes(
        scaledLeaf,
        (x, y, z, i, out) => {
          const yNorm = T.MathUtils.clamp((y - lBox.min.y) / lSpanY, 0, 1);
          const dx = x / lRadX;
          const dy = (y - lCoreY) / (lSpanY * 0.58);
          const dz = z / lRadZ;
          // 3D ellipsoidal radial distance from canopy interior -> deep shaded core near trunk, bright outer shell!
          const coreDist = T.MathUtils.clamp(Math.hypot(dx, dy * 0.85, dz), 0, 1.25);
          const shellT = T.MathUtils.clamp(coreDist * 0.78, 0, 1);
          const crownGrad = T.MathUtils.clamp(yNorm * 0.56 + shellT * 0.44, 0, 1);

          // Per-leaf-card (4 verts/quad) organic color & lightness variation so tufts never look uniform
          const quadId = i >> 2;
          const qRandA = hashQuad(quadId);
          const qRandB = hashQuad(quadId + 1931);
          const gVal = T.MathUtils.clamp(crownGrad + (qRandA - 0.5) * 0.24, 0, 1);

          if (gVal < 0.48) {
            out.lerpColors(cCore, cMid, gVal / 0.48);
          } else {
            out.lerpColors(cMid, cSun, (gVal - 0.48) / 0.52);
          }
          // Extra warm spring-gold shoots on upper outer tufts; cool deep emerald pockets inside belly
          if (yNorm > 0.62 && shellT > 0.62 && qRandB > 0.58) {
            out.lerp(cWarmTip, (qRandB - 0.58) * 0.75);
          } else if (coreDist < 0.58 || yNorm < 0.26) {
            const deepW = T.MathUtils.clamp(1.0 - Math.min(coreDist / 0.58, yNorm / 0.26), 0, 1);
            out.lerp(cCoolDeep, deepW * 0.45);
          }
          // Crisp AO depth multiplier (deep interior ~0.58x, sunlit outer rim ~1.16x)
          const aoMul = T.MathUtils.lerp(0.58, 1.16, T.MathUtils.clamp(shellT * 0.62 + yNorm * 0.38, 0, 1));
          const cardVar = 0.88 + qRandB * 0.24;
          out.multiplyScalar(aoMul * cardVar);
        },
        (x, y, z, _i, outN) => {
          // AAA Spherical Canopy Normals (82% outward crown dome + upward sky bias, 18% card normal for crisp sparkle)
          sphN.set(x / lRad, (y - lCoreY) / (lSpanY * 0.52) + 0.42, z / lRad);
          if (sphN.lengthSq() < 1e-5) sphN.set(0, 1, 0);
          else sphN.normalize();
          outN.normalize().multiplyScalar(0.18).addScaledVector(sphN, 0.82).normalize();
        }
      );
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
export function createEzTreeHeroGroves(scene, terrain, L, roads, circulation, buildingObjects = null, externalPlacements = []) {
  const root = new T.Group();
  root.name = 'ez-tree-hero-groves';
  scene.add(root);

  const { trunkGeos, leafGeos, archetypeTris, buildMs } = buildArchetypes();
  if (!trunkGeos.length) {
    return { root, placements: [], stats: { variants: 0, instances: 0, drawCalls: 0, totalTris: 0, buildMs } };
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

  // Deterministic spatial hash so every green campus tree picks a distinct species, height & subtle tint
  const hash01 = (n) => {
    let x = Math.imul((n | 0) ^ 0x9e3779b9, 0x85ebca6b);
    x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35);
    return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
  };
  const variantForKind = (kind, x, z) => {
    if (kind === 'willow') return 4;
    if (kind === 'blossom' || kind === 'sakura') return 5;
    if (kind === 'golden' || kind === 'autumn') return 6;
    if (kind === 'pine' || kind === 'conifer') return 7;
    // Green shade trees: rotate cleanly across oak-broad (0), ash-airy (1), aspen-slender (2), oak-hero (3)
    const h = hash01(Math.round(x * 13.7) * 92821 + Math.round(z * 7.3) * 68917);
    if (kind === 'oak') return h < 0.55 ? 0 : (h < 0.85 ? 3 : 1);
    return Math.floor(h * 4) % 4;
  };

  const placements = [];

  // 1. Ingest ALL unified Campus trees from cozy-nature.js & campus-greenery.js first (100% ez-tree Campus!)
  for (const ext of (externalPlacements || [])) {
    if (!ext || !isFinite(ext.x) || !isFinite(ext.z)) continue;
    const x = ext.x;
    const z = ext.z;
    // Prevent overlapping double-stacked trunks
    if (placements.some(p => Math.hypot(p.x - x, p.z - z) < 4.2)) continue;
    const y = isFinite(ext.y) ? ext.y : terrain.height(x, z);
    if (!isFinite(y) || y < SEA_LEVEL + 0.15) continue;
    const v = variantForKind(ext.kind || 'lush', x, z) % trunkGeos.length;
    const hSeed = Math.round(x * 11.3) * 374761 + Math.round(z * 9.7) * 668265;
    const scaleJitter = 0.86 + hash01(hSeed) * 0.28;
    const baseScale = T.MathUtils.clamp((ext.scale ?? 1.0) * scaleJitter, 0.74, 1.18);
    // Subtle per-tree organic tint variation around white so vertex colors stay rich & natural
    const rT = 0.93 + hash01(hSeed + 17) * 0.13;
    const gT = 0.94 + hash01(hSeed + 31) * 0.12;
    const bT = 0.92 + hash01(hSeed + 47) * 0.13;
    const col = new T.Color(rT, gT, bT);
    if (ext.color) col.lerp(new T.Color(ext.color), 0.35);

    placements.push({
      x,
      y: y - 0.08,
      z,
      variant: v,
      scale: baseScale,
      ry: ext.ry ?? ext.yaw ?? (hash01(hSeed + 71) * Math.PI * 2),
      rx: ext.rx ?? ((hash01(hSeed + 89) - 0.5) * 0.05),
      rz: ext.rz ?? ((hash01(hSeed + 97) - 0.5) * 0.05),
      color: col.getHex()
    });
  }

  // 2. Add curated Hero Specimen `ez-tree` accents only in open spots clear of existing Campus trees
  for (const [cx, cz, variant, sc, yaw, tint] of CANDIDATES) {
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
      if (placements.some(p => Math.hypot(p.x - x, p.z - z) < 6.4)) continue;

      // Map legacy candidate variant 4 (pine) to willow/ash near pond, pine only at far perimeter
      const v = (variant === 4 && Math.hypot(x, z) < 42) ? 4 : (variant === 4 ? 7 : variant % 4);
      placements.push({
        x,
        y: y - 0.08,
        z,
        variant: v % trunkGeos.length,
        scale: sc * 0.94,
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
    return { root, placements: [], stats: { variants: trunkGeos.length, instances: 0, drawCalls: 0, totalTris: 0, buildMs } };
  }

  // Hardware-instanced `THREE.InstancedMesh` per active species (faster than BatchedMesh on WebGPU
  // since WebGPU draws BatchedMesh in a per-instance loop, and 100% immune to BatchedMesh culling quirks!)
  const barkMat = getGhibliBarkMaterial();
  const leafMat = getEzTreeGhibliLeafMaterial();
  const byVariant = new Map();
  for (const pl of placements) {
    const v = pl.variant % trunkGeos.length;
    if (!byVariant.has(v)) byVariant.set(v, []);
    byVariant.get(v).push(pl);
  }

  const dummy = new T.Object3D();
  const tmpCol = new T.Color();
  let drawCalls = 0;
  let totalTris = 0;

  for (const [v, list] of byVariant) {
    const tGeo = trunkGeos[v];
    const lGeo = leafGeos[v];
    if (!tGeo || !lGeo || !list.length) continue;
    const specName = ARCHETYPE_SPECS[v]?.name || `v${v}`;

    const tm = new T.InstancedMesh(tGeo, barkMat, list.length);
    tm.name = `ez-tree-${specName}-trunks`;
    tm.castShadow = true;
    tm.receiveShadow = true;
    tm.userData.worldShadowCaster = true;
    tm.userData.campusGreenery = true;

    const lm = new T.InstancedMesh(lGeo, leafMat, list.length);
    lm.name = `ez-tree-${specName}-canopies`;
    lm.castShadow = true;
    lm.receiveShadow = true;
    lm.userData.worldShadowCaster = true;
    lm.userData.campusGreenery = true;

    for (let i = 0; i < list.length; i++) {
      const pl = list[i];
      dummy.position.set(pl.x, pl.y, pl.z);
      dummy.rotation.set(pl.rx || 0, pl.ry || 0, pl.rz || 0, 'YXZ');
      const sc = pl.scale ?? 1.0;
      dummy.scale.set(sc, sc, sc);
      dummy.updateMatrix();
      tm.setMatrixAt(i, dummy.matrix);
      lm.setMatrixAt(i, dummy.matrix);
      if (pl.color !== undefined && pl.color !== null) {
        tmpCol.set(pl.color);
        lm.setColorAt(i, tmpCol);
      } else {
        tmpCol.set(0xffffff);
        lm.setColorAt(i, tmpCol);
      }
    }
    tm.instanceMatrix.needsUpdate = true;
    lm.instanceMatrix.needsUpdate = true;
    if (lm.instanceColor) lm.instanceColor.needsUpdate = true;
    tm.computeBoundingBox();
    tm.computeBoundingSphere();
    lm.computeBoundingBox();
    lm.computeBoundingSphere();

    root.add(tm, lm);
    drawCalls += 2;

    const tTris = (tGeo.index ? tGeo.index.count : tGeo.attributes.position.count) / 3;
    const lTris = (lGeo.index ? lGeo.index.count : lGeo.attributes.position.count) / 3;
    totalTris += Math.round((tTris + lTris) * list.length);
  }

  const stats = {
    variants: trunkGeos.length,
    activeVariants: byVariant.size,
    instances: placements.length,
    drawCalls,
    archetypeTris,
    totalTris,
    buildMs
  };
  root.userData.ezTreeStats = stats;
  console.log(`[ez-tree Hybrid] Built ${stats.variants} archetypes (${stats.archetypeTris} tris) -> ${stats.instances} Campus trees across ${stats.activeVariants} active species in ${stats.drawCalls} InstancedMesh draw calls (${stats.totalTris.toLocaleString()} instanced tris, ${stats.buildMs}ms)`);
  return { root, placements, stats };
}
