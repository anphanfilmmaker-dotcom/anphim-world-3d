/**
 * ez-tree-hybrid.js
 * Procedural Botanical Hero Specimen Groves powered by `@dgreenheck/ez-tree` (MIT)
 * integrated in Unified 6-Archetype `THREE.InstancedMesh` + AN PHIM Ghibli-Sunwind TSL mode:
 *
 * - Generates exactly 6 shared botanical archetypes (`oak-a`, `oak-b`, `oak-sakura`, `oak-golden`,
 *   `pine-snow`, `pine-green`) reused across Campus, Client Districts, Film Studio hill, and Near-District Forests.
 * - Immediately strips & disposes `ez-tree`'s legacy WebGL `onBeforeCompile` / photoreal materials & maps.
 * - Normalizes heights to real Campus meters (7.6–8.6m), bakes Sunwind sunlit crown & root-flare vertex colors,
 *   and renders all instances via hardware `THREE.InstancedMesh` + 20-tri Opaque Shadow Proxy.
 */
import * as T from 'three';
import { Tree, TreePreset } from '@dgreenheck/ez-tree';
import { mergeGeometries } from './vendor/BufferGeometryUtils.js';
import {
  getGhibliBarkMaterial,
  getLeafClusterTexture,
  getPineNeedleClusterTexture
} from './ghibli-foliage.js';
import { attachGhibliLeafTSL, attachLodDitherTSL } from './tsl-shaders/tsl-nature.js';
import { SEA_LEVEL } from './world-landscape.js';
import { accessRoadAlignment, roadSegmentIndex } from './access-roads.js';
import { districtPlan, districtGroundPads } from './district-layout.js';

let _ezLeafMat = null;
let _ezPineLeafMat = null;
let _worldLodMatCache = null;
let _archetypeCache = null;

// Shared complementary dithered LOD cross-fade bands (meters from camera XZ):
// LOD0 fades out 76..108m while LOD1 fades in 76..108m; LOD1 fades out 170..215m while LOD2 fades in 170..215m!
// Slashes Explorer horizon triangle count by ~45% with zero visible quality loss past atmospheric haze.
export const WORLD_TREE_LOD_BANDS = {
  lod0OutStart: 76,
  lod0OutEnd: 108,
  lod1OutStart: 170,
  lod1OutEnd: 215
};

function getWorldLodMaterials() {
  if (_worldLodMatCache) return _worldLodMatCache;
  if (globalThis.__ANPHIM_MOBILE__) {
    const leaf = getEzTreeGhibliLeafMaterial();
    const pine = getEzTreeGhibliPineMaterial();
    const bark = getGhibliBarkMaterial();
    _worldLodMatCache = {
      broadleaf: [leaf, leaf, leaf],
      pine: [pine, pine, pine],
      bark: [bark, bark, bark],
      farBroadleaf: leaf,
      farPine: pine,
      farBark: bark
    };
    return _worldLodMatCache;
  }
  const { lod0OutStart, lod0OutEnd, lod1OutStart, lod1OutEnd } = WORLD_TREE_LOD_BANDS;
  const configs = [
    { inStart: -1, inEnd: -1, outStart: lod0OutStart, outEnd: lod0OutEnd },            // LOD 0
    { inStart: lod0OutStart, inEnd: lod0OutEnd, outStart: lod1OutStart, outEnd: lod1OutEnd }, // LOD 1
    { inStart: lod1OutStart, inEnd: lod1OutEnd, outStart: 1e6, outEnd: 1e6 }           // LOD 2 (full-LOD cells)
  ];
  const makeLeafClone = (isPine, cfg) => {
    const base = isPine
      ? attachGhibliLeafTSL(new T.MeshStandardNodeMaterial({
          map: getPineNeedleClusterTexture(),
          alphaTest: 0.28,
          color: 0xffffff,
          side: T.DoubleSide,
          vertexColors: true,
          roughness: 0.78,
          metalness: 0.0
        }), {
          sway: 0.032,
          domeY: 5.2,
          domeR: 2.8,
          sssStrength: 0.24,
          sssTint: [0.80, 0.92, 0.72],
          unflippedCrownNormals: true,
          sunSculptBoost: 0.88
        })
      : attachGhibliLeafTSL(new T.MeshStandardNodeMaterial({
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
          sssStrength: 0.42,
          sssTint: [0.98, 0.98, 0.78],
          unflippedCrownNormals: true,
          sunSculptBoost: 0.96
        });
    base.userData.preserveVertexColors = true;
    base.userData.foliageSelfShadow = true;
    return cfg ? attachLodDitherTSL(base, cfg) : base;
  };
  const baseBark = getGhibliBarkMaterial();
  const makeBarkClone = (cfg) => {
    const m = baseBark.clone();
    return cfg ? attachLodDitherTSL(m, cfg) : m;
  };

  _worldLodMatCache = {
    broadleaf: configs.map(cfg => makeLeafClone(false, cfg)),
    pine: configs.map(cfg => makeLeafClone(true, cfg)),
    bark: configs.map(cfg => makeBarkClone(cfg)),
    // Far horizon cells (>360m, LOD2-only, always beyond 285m): reuse clean non-dithered base materials!
    farBroadleaf: getEzTreeGhibliLeafMaterial(),
    farPine: getEzTreeGhibliPineMaterial(),
    farBark: baseBark
  };
  return _worldLodMatCache;
}

function getEzTreeGhibliLeafMaterial() {
  if (_ezLeafMat) return _ezLeafMat;
  if (globalThis.__ANPHIM_MOBILE__) {
    // 100% Opaque TBDR-native Stylized Diorama Foliage for iPhone/Android (ZERO alphaTest/discard overdraw!)
    _ezLeafMat = new T.MeshStandardNodeMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.78,
      metalness: 0.0,
      side: T.FrontSide
    });
    _ezLeafMat.userData.preserveVertexColors = true;
    return _ezLeafMat;
  }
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
    sssStrength: 0.42,
    sssTint: [0.98, 0.98, 0.78],
    unflippedCrownNormals: true,
    sunSculptBoost: 0.96
  });
  _ezLeafMat.userData.preserveVertexColors = true;
  _ezLeafMat.userData.foliageSelfShadow = true;
  return _ezLeafMat;
}

/**
 * Dedicated Ghibli-Sunwind Conifer Pine Needle material for 3D `ez-tree` pines (`pine-green` & `pine-snow`).
 * Uses feathery conifer needle fronds (`getPineNeedleClusterTexture()`) instead of broadleaf oak leaves!
 */
function getEzTreeGhibliPineMaterial() {
  if (_ezPineLeafMat) return _ezPineLeafMat;
  if (globalThis.__ANPHIM_MOBILE__) {
    // Share the exact same opaque stylized foliage pipeline on mobile (0 alphaTest, 0 extra shader compile!)
    _ezPineLeafMat = getEzTreeGhibliLeafMaterial();
    return _ezPineLeafMat;
  }
  _ezPineLeafMat = attachGhibliLeafTSL(new T.MeshStandardNodeMaterial({
    map: getPineNeedleClusterTexture(),
    alphaTest: 0.28,
    color: 0xffffff,
    side: T.DoubleSide,
    vertexColors: true,
    roughness: 0.78,
    metalness: 0.0
  }), {
    sway: 0.032,
    domeY: 5.2,
    domeR: 2.8,
    sssStrength: 0.24,
    sssTint: [0.80, 0.92, 0.72],
    unflippedCrownNormals: true,
    sunSculptBoost: 0.88
  });
  _ezPineLeafMat.userData.preserveVertexColors = true;
  _ezPineLeafMat.userData.foliageSelfShadow = true;
  return _ezPineLeafMat;
}

/**
 * Full Lush Botanical Catalog (6 Campus & World Species synced 1:1 with `buildings_config/trees.json`)
 * for interactive review & tuning in `building-studio.html` AND live 3-tier 3D LOD rollout across Campus & Island.
 */
export const EZ_TREE_STUDIO_SPECS = [
  {
    id: 'oak-a',
    label: '🌳 Sồi Xanh Tươi',
    zone: 'Nội khu Campus, Đồng cỏ & các Quận xanh',
    foliageKind: 'broadleaf',
    upliftCanopy: true,
    preset: 'Oak Medium',
    seed: 10417,
    targetHeight: 8.0,
    leafSizeMult: 1.44,
    leafCountCap: 18,
    sectionsCap: [6, 4, 3, 2],
    segmentsCap: [6, 4, 3, 2],
    childrenCap: [6, 4, 3],
    branchSpread: 1.08,
    branchAngle: 44,
    palette: { core: 0x347c32, mid: 0x58a63c, sun: 0xa4da56, highlight: 0xf0fad4 }
  },
  {
    id: 'oak-b',
    label: '🌳 Sồi Ngọc Lục Bảo',
    zone: 'Nội khu Campus & Quận (tán cao rộng hơn)',
    foliageKind: 'broadleaf',
    upliftCanopy: true,
    preset: 'Oak Medium',
    seed: 24133,
    targetHeight: 8.8,
    leafSizeMult: 1.46,
    leafCountCap: 18,
    sectionsCap: [6, 4, 3, 2],
    segmentsCap: [6, 4, 3, 2],
    childrenCap: [6, 4, 3],
    branchSpread: 1.12,
    branchAngle: 42,
    palette: { core: 0x2f7d40, mid: 0x4ea34c, sun: 0x94d862, highlight: 0xe8fae0 }
  },
  {
    id: 'oak-sakura',
    label: '🌸 Anh Đào / Hoa Tím',
    zone: 'Điểm nhấn Campus, 9KOLOR & Đảo Đông',
    foliageKind: 'broadleaf',
    upliftCanopy: true,
    preset: 'Oak Medium',
    seed: 73419,
    targetHeight: 7.8,
    leafSizeMult: 1.44,
    leafCountCap: 18,
    sectionsCap: [6, 4, 3, 2],
    segmentsCap: [6, 4, 3, 2],
    childrenCap: [6, 4, 3],
    branchSpread: 1.10,
    branchAngle: 45,
    palette: { core: 0x824c94, mid: 0xba78c6, sun: 0xecb8f0, highlight: 0xfff2fc }
  },
  {
    id: 'oak-golden',
    label: '🍂 Sồi Lá Vàng Thu',
    zone: 'Công viên & Điểm nhấn mùa thu Campus',
    foliageKind: 'broadleaf',
    upliftCanopy: true,
    preset: 'Oak Medium',
    seed: 82907,
    targetHeight: 8.0,
    leafSizeMult: 1.44,
    leafCountCap: 18,
    sectionsCap: [6, 4, 3, 2],
    segmentsCap: [6, 4, 3, 2],
    childrenCap: [6, 4, 3],
    branchSpread: 1.08,
    branchAngle: 44,
    palette: { core: 0x7e8a2e, mid: 0xb8ba3c, sun: 0xecde64, highlight: 0xfffad0 }
  },
  {
    id: 'pine-green',
    label: '🌲 Thông Xanh Alpine',
    zone: 'Đồi Film Studio, Rừng Thông & Núi Xanh',
    foliageKind: 'pine',
    preset: 'Pine Medium',
    seed: 44109,
    targetHeight: 8.2,
    snowCap: false,
    pineLush: { children0: 44, length1: 20.43, start1: 0.2, radius0: 0.72, radius1: 0.24, angle1: 88 },
    leafSizeMult: 1.55,
    leafCountCap: 11,
    sectionsCap: [8, 3, 2, 2],
    segmentsCap: [6, 4, 2, 2],
    childrenCap: [44, 4, 3],
    palette: { core: 0x16381c, mid: 0x2c6429, sun: 0x529b36, highlight: 0x86c84e }
  },
  {
    id: 'pine-snow',
    label: '❄️ Thông Tuyết Winterland',
    zone: 'Quận K87K Winterland & Núi Tuyết',
    foliageKind: 'pine',
    preset: 'Pine Medium',
    seed: 65614,
    targetHeight: 7.6,
    snowCap: true,
    pineLush: { children0: 56, length1: 11.83, start1: 0.2, radius0: 0.72, radius1: 0.24, angle1: 88 },
    leafSizeMult: 1.35,
    leafCountCap: 12,
    sectionsCap: [8, 3, 2, 2],
    segmentsCap: [6, 4, 2, 2],
    childrenCap: [56, 4, 3],
    palette: { core: 0x163e2d, mid: 0x2a6448, sun: 0xd0eafc, highlight: 0xffffff }
  },
  {
    id: 'pine-frost',
    label: '🌲 Thông Ven Tuyết',
    zone: 'Vành đai chuyển tiếp sát khu tuyết K87K (không phủ tuyết)',
    foliageKind: 'pine',
    preset: 'Pine Medium',
    seed: 65614,
    targetHeight: 7.6,
    snowCap: false,
    pineLush: { children0: 56, length1: 11.83, start1: 0.2, radius0: 0.72, radius1: 0.24, angle1: 88 },
    leafSizeMult: 1.35,
    leafCountCap: 12,
    sectionsCap: [8, 3, 2, 2],
    segmentsCap: [6, 4, 2, 2],
    childrenCap: [56, 4, 3],
    palette: { core: 0x163e2d, mid: 0x2a6448, sun: 0x529b68, highlight: 0x8ad09c }
  },
  {
    id: 'palm-coconut',
    label: '🌴 Dừa Bãi Biển Nhiệt Đới',
    zone: 'Bãi biển cát vàng, Resort Inverse & Vịnh Đông Nam',
    foliageKind: 'palm',
    preset: 'Coconut Palm',
    seed: 51823,
    targetHeight: 6.4,
    leafSizeMult: 0.96,
    leafCountCap: 16,
    sectionsCap: [16, 3, 2, 1],
    segmentsCap: [10, 4, 2, 2],
    childrenCap: [18, 3, 2],
    branchSpread: 1.12,
    branchAngle: 48,
    palette: { core: 0x1e5c22, mid: 0x3b862c, sun: 0x86ba38, highlight: 0xdce464 }
  },
  {
    id: 'cactus-saguaro',
    label: '🌵 Xương Rồng Sa Mạc',
    zone: 'Quận F35STORY Hẻm Núi Đá Đỏ & Sa Mạc',
    foliageKind: 'cactus',
    preset: 'Saguaro Cactus',
    seed: 93107,
    targetHeight: 4.8,
    leafSizeMult: 1.0,
    leafCountCap: 3,
    sectionsCap: [8, 3, 2, 1],
    segmentsCap: [10, 6, 4, 2],
    childrenCap: [3, 2, 1],
    branchSpread: 1.0,
    branchAngle: 52,
    palette: { core: 0x2f5e2c, mid: 0x4e8a42, sun: 0x82b858, highlight: 0xf4d87a }
  }
];

/**
 * Unified 7-Archetype 3D `ez-tree` Library (synced 1:1 with `EZ_TREE_STUDIO_SPECS` / `trees.json`):
 *  - 0: oak-a      (Lush spring-green Oak Medium)
 *  - 1: oak-b      (Lush emerald-green Oak Medium)
 *  - 2: oak-sakura (Blossom pink/lavender Oak Medium)
 *  - 3: oak-golden (Warm golden-autumn Oak Medium)
 *  - 4: pine-snow  (Snow-capped Winterland Pine for K87K & snowy slopes)
 *  - 5: pine-green (Lush Alpine Pine for Film Studio hill & green pine forests)
 *  - 6: pine-frost (Exact `pine-snow` silhouette & cold alpine palette with `snowCap: false` for near-snow foothills!)
 */
const _studioById = Object.fromEntries(EZ_TREE_STUDIO_SPECS.map(s => [s.id, s]));
const ARCHETYPE_SPECS = [
  { ..._studioById['oak-a'], name: 'oak-a' },
  { ..._studioById['oak-b'], name: 'oak-b' },
  { ..._studioById['oak-sakura'], name: 'oak-sakura' },
  { ..._studioById['oak-golden'], name: 'oak-golden' },
  { ..._studioById['pine-snow'], name: 'pine-snow' },
  { ..._studioById['pine-green'], name: 'pine-green' },
  {
    ..._studioById['pine-snow'],
    id: 'pine-frost',
    name: 'pine-frost',
    label: '🌲 Thông Ven Tuyết',
    snowCap: false,
    pineLush: { ..._studioById['pine-snow'].pineLush },
    palette: { ..._studioById['pine-snow'].palette }
  }
];

/**
 * Applies saved Tree Studio configuration (`buildings_config/trees.json`) at boot
 * so any parameter saved in `tree-studio.html` immediately updates all Campus, District & World trees.
 */
export function applyTreeStudioConfig(cfg) {
  if (!cfg || !Array.isArray(cfg.species) || !cfg.species.length) return false;
  let updated = 0;
  for (const incoming of cfg.species) {
    if (!incoming?.id) continue;
    const base = _studioById[incoming.id];
    if (!base) continue;
    Object.assign(base, incoming);
    if (incoming.palette) base.palette = { ...base.palette, ...incoming.palette };
    if (incoming.pineLush) base.pineLush = { ...(base.pineLush || {}), ...incoming.pineLush };
    updated++;
  }
  if (!updated) return false;
  const order = ['oak-a', 'oak-b', 'oak-sakura', 'oak-golden', 'pine-snow', 'pine-green'];
  for (let i = 0; i < order.length; i++) {
    const src = _studioById[order[i]];
    if (src) ARCHETYPE_SPECS[i] = { ...src, name: order[i] };
  }
  const snow = _studioById['pine-snow'];
  if (snow) {
    ARCHETYPE_SPECS[6] = {
      ...snow,
      id: 'pine-frost',
      name: 'pine-frost',
      label: '🌲 Thông Ven Tuyết',
      snowCap: false,
      pineLush: snow.pineLush ? { ...snow.pineLush } : undefined,
      palette: snow.palette ? { ...snow.palette } : undefined
    };
  }
  _archetypeCache = null;
  return true;
}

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

function buildSpecGeometry(spec) {
  const tree = new Tree();
  if (TreePreset && TreePreset[spec.preset]) {
    tree.loadPreset(spec.preset);
  }
  tree.options.seed = spec.seed;
  // Skip generating ez-tree's bundled base64 bark textures completely (we use AN PHIM Ghibli bark!)
  tree.options.bark.textured = false;
  tree.options.bark.flatShading = false;

  // Balanced airy-lush foliage density with sculptural multi-tier twigs
  const br = tree.options.branch;
  br.levels = Math.min(br.levels ?? 3, 3);
  if (spec.weeping && br.force) {
    br.force.direction = { x: 0, y: -1, z: 0 };
    br.force.strength = 0.042;
  }
  if (spec.pineLush) {
    br.children[0] = spec.pineLush.children0;
    br.length[1] = spec.pineLush.length1;
    br.start[1] = spec.pineLush.start1;
    br.radius[0] = spec.pineLush.radius0;
    br.radius[1] = spec.pineLush.radius1;
    if (spec.pineLush.angle1 != null && br.angle) br.angle[1] = spec.pineLush.angle1;
  } else {
    if (spec.upliftCanopy) {
      // Positive upward phototropism + uplifted fork angles + clean high trunk clearance:
      // eliminates downward-plunging twigs & low hanging leaves near the grass!
      if (br.force) {
        br.force.direction = { x: 0, y: 1, z: 0 };
        br.force.strength = 0.028;
      }
      if (br.angle) {
        br.angle[1] = spec.branchAngle ?? 44;
        br.angle[2] = Math.min(br.angle[2] ?? 40, 36);
        br.angle[3] = Math.min(br.angle[3] ?? 30, 28);
      }
      if (br.start) {
        br.start[1] = Math.max(br.start[1] ?? 0.50, 0.50);
        br.start[2] = Math.max(br.start[2] ?? 0.30, 0.30);
        br.start[3] = Math.max(br.start[3] ?? 0.24, 0.24);
      }
      if (br.gnarliness) {
        br.gnarliness[0] = 0.02;
        br.gnarliness[1] = 0.06;
        br.gnarliness[2] = 0.07;
        br.gnarliness[3] = 0.05;
      }
      if (br.twist) {
        br.twist[0] = 0;
        br.twist[1] = 0.06;
        br.twist[2] = 0;
        br.twist[3] = 0;
      }
    } else if (spec.branchAngle != null && br.angle && br.angle[1] != null) {
      br.angle[1] = spec.branchAngle;
    }
    if (spec.branchSpread != null && br.length && br.length[1] != null) {
      br.length[1] = br.length[1] * spec.branchSpread;
    }
  }
  const isMobileLite = !!globalThis.__ANPHIM_MOBILE__;
  for (let lvl = 0; lvl <= 3; lvl++) {
    if (br.sections && br.sections[lvl] != null) {
      br.sections[lvl] = Math.min(br.sections[lvl], isMobileLite ? Math.min(spec.sectionsCap[lvl] ?? 3, 2) : (spec.sectionsCap[lvl] ?? 3));
    }
    if (br.segments && br.segments[lvl] != null) {
      br.segments[lvl] = Math.min(br.segments[lvl], isMobileLite ? Math.min(spec.segmentsCap[lvl] ?? 2, 2) : (spec.segmentsCap[lvl] ?? 2));
    }
    if (br.children && br.children[lvl] != null && spec.childrenCap[lvl] != null) {
      const cap = isMobileLite ? Math.max(2, Math.round(spec.childrenCap[lvl] * (lvl === 0 ? 0.55 : 0.65))) : spec.childrenCap[lvl];
      br.children[lvl] = Math.min(br.children[lvl], cap);
    }
  }
  const lv = tree.options.leaves;
  const effLeafCap = isMobileLite ? Math.max(4, Math.min(spec.leafCountCap ?? 12, 8)) : (spec.leafCountCap ?? 14);
  if (spec.pineLush) {
    lv.start = 0.0;
    lv.count = Math.max(1, Math.round(effLeafCap));
  } else {
    lv.count = Math.min(Math.max(Math.round((lv.count ?? 10) * (isMobileLite ? 0.85 : 1.24)), Math.max(3, effLeafCap - 3)), effLeafCap);
  }
  lv.size = (lv.size ?? 2.2) * spec.leafSizeMult * (isMobileLite ? 1.22 : 1.0);
  lv.billboard = 'double';

  tree.generate();

  const rawTrunk = tree.branchesMesh?.geometry;
  const rawLeaf = tree.leavesMesh?.geometry;

  // Compute combined bounding box to normalize height to real Campus meters
  // Always ground-align to trunk base (rawTrunk.min.y) so lush low pine boughs never lift the trunk off the ground!
  const box = new T.Box3();
  if (rawTrunk?.attributes?.position) {
    rawTrunk.computeBoundingBox();
    box.union(rawTrunk.boundingBox);
  }
  if (rawLeaf?.attributes?.position) {
    rawLeaf.computeBoundingBox();
    box.union(rawLeaf.boundingBox);
  }
  const trunkMinY = rawTrunk?.boundingBox ? rawTrunk.boundingBox.min.y : box.min.y;
  const rawH = Math.max(0.5, box.max.y - trunkMinY);
  const scale = spec.targetHeight / rawH;
  const yOffset = -trunkMinY;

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
    // Guarantee clean walk-under trunk clearance for uplifted park Oaks (no stray leaf quads hanging near the grass!)
    if (spec.upliftCanopy && scaledLeaf.index) {
      const minClearY = (spec.targetHeight || 7.8) * 0.28;
      const lp = scaledLeaf.attributes.position;
      const lIdx = scaledLeaf.index.array;
      const keptIdx = [];
      for (let ti = 0; ti < lIdx.length; ti += 3) {
        const a = lIdx[ti], b = lIdx[ti + 1], c = lIdx[ti + 2];
        const minY = Math.min(lp.getY(a), lp.getY(b), lp.getY(c));
        if (minY >= minClearY) {
          keptIdx.push(a, b, c);
        }
      }
      if (keptIdx.length >= 12) {
        scaledLeaf.setIndex(keptIdx);
      }
    }
    scaledLeaf.computeBoundingBox();
    const lBox = scaledLeaf.boundingBox;
    const lSpanY = Math.max(1.0, lBox.max.y - lBox.min.y);
    const lCoreY = lBox.min.y + lSpanY * 0.38;
    const lRadX = Math.max(1.0, (lBox.max.x - lBox.min.x) * 0.5);
    const lRadZ = Math.max(1.0, (lBox.max.z - lBox.min.z) * 0.5);
    const lRad = Math.max(lRadX, lRadZ);
    const cHighlight = new T.Color(spec.palette.highlight ?? 0xf0fad4);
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
        const coreDist = T.MathUtils.clamp(Math.hypot(dx, dy * 0.85, dz), 0, 1.25);
        const shellT = T.MathUtils.clamp(coreDist * 0.78, 0, 1);
        const crownGrad = T.MathUtils.clamp(yNorm * 0.56 + shellT * 0.44, 0, 1);

        // Per-leaf-card (4 verts/quad) organic variation with crisp luminous pale-white highlight sparkles
        const quadId = i >> 2;
        const qRandA = hashQuad(quadId);
        const qRandB = hashQuad(quadId + 1931);
        const gVal = T.MathUtils.clamp(crownGrad + (qRandA - 0.5) * 0.24, 0, 1);

        if (spec.snowCap) {
          // Crisp alpine snow-covered pine boughs: rich evergreen undersides + luminous snow blanket on upper/outer needles!
          const snowNoise = T.MathUtils.clamp(yNorm * 0.72 + shellT * 0.28 + (qRandA - 0.42) * 0.36, 0, 1);
          if (snowNoise < 0.40) {
            out.lerpColors(cCore, cMid, snowNoise / 0.40);
          } else if (snowNoise < 0.62) {
            out.lerpColors(cMid, cSun, (snowNoise - 0.40) / 0.22);
          } else {
            out.lerpColors(cSun, cHighlight, (snowNoise - 0.62) / 0.38);
          }
          if (yNorm > 0.56 || (yNorm > 0.22 && qRandB > 0.54)) {
            out.lerp(cHighlight, yNorm > 0.72 ? 0.88 : 0.62);
          }
          const aoMul = T.MathUtils.lerp(0.88, 1.15, T.MathUtils.clamp(shellT * 0.50 + yNorm * 0.50, 0, 1));
          out.multiplyScalar(aoMul);
        } else {
          if (gVal < 0.45) {
            out.lerpColors(cCore, cMid, gVal / 0.45);
          } else {
            out.lerpColors(cMid, cSun, (gVal - 0.45) / 0.55);
          }
          // Scatter bright sun-kissed pale-white highlight leaf clusters across upper/outer canopy (no black mud!)
          if (yNorm > 0.36 && shellT > 0.40 && qRandB > 0.72) {
            const hlW = T.MathUtils.clamp((qRandB - 0.72) / 0.28, 0, 1);
            out.lerp(cHighlight, 0.38 + hlW * 0.46);
          }
          // Gentle, luminous AO depth multiplier (clean shaded core ~0.84x -> sunlit outer rim ~1.12x)
          const aoMul = T.MathUtils.lerp(0.84, 1.12, T.MathUtils.clamp(shellT * 0.58 + yNorm * 0.42, 0, 1));
          const cardVar = 0.92 + qRandB * 0.18;
          out.multiplyScalar(aoMul * cardVar);
        }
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

  if (!tGeo || !lGeo) return null;
  const tTris = (tGeo.index ? tGeo.index.count : tGeo.attributes.position.count) / 3;
  const lTris = (lGeo.index ? lGeo.index.count : lGeo.attributes.position.count) / 3;
  return { tGeo, lGeo, tris: Math.round(tTris + lTris) };
}

/**
 * Dedicated Mobile Stylized Diorama Tree Builder (Nintendo / Animal Crossing / Monument Valley style):
 *  - 100% OPAQUE sculpted multi-puff clouds & tiered conifer silhouettes (ZERO alphaTest/discard overdraw!)
 *  - Rich baked 3-tone sunlit-crown -> lush-mid -> soft-teal-underside vertex colors
 *  - ~220–420 triangles per tree (50x lighter than desktop alpha leaf cards, 10x cleaner on iPhone Retina!)
 */
function buildMobileStylizedTree(spec) {
  const rng = makeSeededRng((spec.seed || 10417) ^ 0x51a7);
  const H = spec.targetH || 9.0;
  const isPine = !!spec.pineLush || /pine/i.test(spec.id || '');
  const isSnow = /snow|frost/i.test(spec.id || '');
  const isBlossom = /blossom/i.test(spec.id || '');
  const isAutumn = /autumn/i.test(spec.id || '');

  const normForMerge = (g) => {
    const ng = g.index ? g.toNonIndexed() : g.clone();
    if (!ng.attributes.normal) ng.computeVertexNormals();
    if (!ng.attributes.uv) {
      ng.setAttribute('uv', new T.Float32BufferAttribute(new Float32Array(ng.attributes.position.count * 2), 2));
    }
    return ng;
  };

  // Paint directional sunlit diorama gradient onto any canopy geometry (warm top-sun -> vivid mid -> cool bounce underside)
  const paintStylizedCanopy = (geo, baseHex, topHex, botHex, centerY, spanY) => {
    const pos = geo.attributes.position;
    const nor = geo.attributes.normal;
    const cols = new Float32Array(pos.count * 3);
    const cBase = new T.Color(baseHex);
    const cTop = new T.Color(topHex);
    const cBot = new T.Color(botHex);
    const cTmp = new T.Color();
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i);
      const nx = nor.getX(i), ny = nor.getY(i), nz = nor.getZ(i);
      const hT = T.MathUtils.clamp((y - (centerY - spanY * 0.5)) / Math.max(0.1, spanY), 0, 1);
      const sunDot = T.MathUtils.clamp(-nx * 0.52 + ny * 0.72 + nz * 0.45, -1, 1);
      const lit = T.MathUtils.clamp(hT * 0.62 + (sunDot * 0.5 + 0.5) * 0.38, 0, 1);
      if (lit >= 0.52) {
        cTmp.copy(cBase).lerp(cTop, (lit - 0.52) / 0.48);
      } else {
        cTmp.copy(cBot).lerp(cBase, lit / 0.52);
      }
      cols[i * 3] = cTmp.r;
      cols[i * 3 + 1] = cTmp.g;
      cols[i * 3 + 2] = cTmp.b;
    }
    geo.setAttribute('color', new T.Float32BufferAttribute(cols, 3));
  };

  const trunkParts = [];
  const leafParts = [];

  if (isPine) {
    // Clean tapered trunk + 4 lush sculpted stylized pine tiers (~200 tris total!)
    const trunkH = H * 0.42;
    const tr = new T.CylinderGeometry(H * 0.022, H * 0.044, trunkH, 6, 1);
    tr.translate(0, trunkH * 0.5, 0);
    trunkParts.push(normForMerge(tr));

    const tiers = [
      { y: H * 0.34, r: H * 0.25, h: H * 0.30 },
      { y: H * 0.52, r: H * 0.21, h: H * 0.28 },
      { y: H * 0.69, r: H * 0.16, h: H * 0.25 },
      { y: H * 0.85, r: H * 0.10, h: H * 0.22 }
    ];
    const baseCol = isSnow ? 0x3b6e58 : 0x377346;
    const topCol  = isSnow ? 0xf2f8ff : 0x76b856;
    const botCol  = isSnow ? 0x24463d : 0x214a32;
    for (let ti = 0; ti < tiers.length; ti++) {
      const td = tiers[ti];
      const cone = new T.ConeGeometry(td.r, td.h, 7, 1);
      cone.rotateY((ti * 0.52) + rng() * 0.3);
      cone.translate(0, td.y + td.h * 0.35, 0);
      const ng = normForMerge(cone);
      paintStylizedCanopy(ng, baseCol, topCol, botCol, td.y + td.h * 0.35, td.h);
      leafParts.push(ng);
    }
  } else {
    // Broadleaf / Oak / Sakura / Autumn: warm forked wooden trunk + 5 sculpted organic cloud puffs (~420 tris!)
    const trunkH = H * 0.48;
    const tr = new T.CylinderGeometry(H * 0.028, H * 0.056, trunkH, 6, 1);
    tr.translate(0, trunkH * 0.5, 0);
    trunkParts.push(normForMerge(tr));

    for (let bi = 0; bi < 2; bi++) {
      const bLen = H * 0.22;
      const br = new T.CylinderGeometry(H * 0.014, H * 0.024, bLen, 5, 1);
      br.translate(0, bLen * 0.5, 0);
      br.rotateZ(bi === 0 ? 0.52 : -0.48);
      br.rotateY(bi * 2.1 + rng() * 0.6);
      br.translate(0, trunkH * 0.78, 0);
      trunkParts.push(normForMerge(br));
    }

    const baseCol = isBlossom ? 0xf28db8 : (isAutumn ? 0xe87d2e : 0x56a846);
    const topCol  = isBlossom ? 0xffe4f0 : (isAutumn ? 0xffcf56 : 0xaee056);
    const botCol  = isBlossom ? 0xb5537c : (isAutumn ? 0x993e1a : 0x2d6644);

    const puffs = [
      { x: 0.0,  y: H * 0.68, z: 0.0,  rx: H * 0.28, ry: H * 0.22, rz: H * 0.27 },
      { x: -H * 0.16, y: H * 0.59, z: H * 0.08,  rx: H * 0.20, ry: H * 0.16, rz: H * 0.19 },
      { x:  H * 0.17, y: H * 0.61, z: -H * 0.06, rx: H * 0.21, ry: H * 0.17, rz: H * 0.20 },
      { x:  H * 0.02, y: H * 0.58, z: -H * 0.16, rx: H * 0.19, ry: H * 0.15, rz: H * 0.18 },
      { x: -H * 0.04, y: H * 0.81, z: H * 0.03,  rx: H * 0.18, ry: H * 0.15, rz: H * 0.18 }
    ];
    for (const pf of puffs) {
      const ico = new T.IcosahedronGeometry(1.0, 1);
      const pAttr = ico.attributes.position;
      for (let i = 0; i < pAttr.count; i++) {
        const vx = pAttr.getX(i), vy = pAttr.getY(i), vz = pAttr.getZ(i);
        const lump = 1.0 + 0.08 * Math.sin(vx * 4.2 + vy * 3.1 + rng() * 0.5);
        pAttr.setXYZ(i, vx * pf.rx * lump + pf.x, vy * pf.ry * lump + pf.y, vz * pf.rz * lump + pf.z);
      }
      ico.computeVertexNormals();
      const ng = normForMerge(ico);
      paintStylizedCanopy(ng, baseCol, topCol, botCol, H * 0.66, H * 0.44);
      leafParts.push(ng);
    }
  }

  const tGeo = mergeGeometries(trunkParts, false);
  const lGeo = mergeGeometries(leafParts, false);
  const tCount = tGeo.attributes.position.count;
  const tCols = new Float32Array(tCount * 3);
  tCols.fill(1.0);
  tGeo.setAttribute('color', new T.Float32BufferAttribute(tCols, 3));
  tGeo.computeBoundingBox();
  tGeo.computeBoundingSphere();
  lGeo.computeBoundingBox();
  lGeo.computeBoundingSphere();
  for (const g of trunkParts) g.dispose();
  for (const g of leafParts) g.dispose();

  const tris = Math.round((tGeo.attributes.position.count + lGeo.attributes.position.count) / 3);
  return { tGeo, lGeo, tris };
}

function buildArchetypes() {
  if (_archetypeCache) return _archetypeCache;

  const t0 = performance.now();
  const trunkGeos = [];
  const leafGeos = [];
  const lodBanks = []; // per-archetype [ { trunk, leaf }, { trunk, leaf }, { trunk, leaf } ]
  let archetypeTris = 0;

  if (globalThis.__ANPHIM_MOBILE__) {
    for (const spec of ARCHETYPE_SPECS) {
      const mob = buildMobileStylizedTree(spec);
      archetypeTris += mob.tris;
      trunkGeos.push(mob.tGeo);
      leafGeos.push(mob.lGeo);
      lodBanks.push([
        { trunk: mob.tGeo, leaf: mob.lGeo },
        { trunk: mob.tGeo, leaf: mob.lGeo },
        { trunk: mob.tGeo, leaf: mob.lGeo }
      ]);
    }
    _archetypeCache = {
      trunkGeos,
      leafGeos,
      lodBanks,
      archetypeTris,
      buildMs: Math.round(performance.now() - t0)
    };
    return _archetypeCache;
  }

  for (const spec of ARCHETYPE_SPECS) {
    const lod0 = buildEzTreeVariant(spec, 0);
    const lod1 = buildEzTreeVariant(spec, 1);
    const lod2 = buildEzTreeVariant(spec, 2);
    if (lod0) {
      archetypeTris += lod0.tris;
      trunkGeos.push(lod0.tGeo);
      leafGeos.push(lod0.lGeo);
      lodBanks.push([
        { trunk: lod0.tGeo, leaf: lod0.lGeo },
        { trunk: lod1 ? lod1.tGeo : lod0.tGeo, leaf: lod1 ? lod1.lGeo : lod0.lGeo },
        { trunk: lod2 ? lod2.tGeo : (lod1 ? lod1.tGeo : lod0.tGeo), leaf: lod2 ? lod2.lGeo : (lod1 ? lod1.lGeo : lod0.lGeo) }
      ]);
    }
  }

  _archetypeCache = {
    trunkGeos,
    leafGeos,
    lodBanks,
    archetypeTris,
    buildMs: Math.round(performance.now() - t0)
  };
  return _archetypeCache;
}

/**
 * Exposes the 7 cached 3D `ez-tree` archetype geometries + shared bark/leaf/pine materials.
 */
export function getEzTreeArchetypeBank() {
  const { trunkGeos, leafGeos, lodBanks } = buildArchetypes();
  return {
    trunkGeos,
    leafGeos,
    lodBanks,
    barkMat: getGhibliBarkMaterial(),
    leafMat: getEzTreeGhibliLeafMaterial(),
    pineMat: getEzTreeGhibliPineMaterial()
  };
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
    return { x: b.position[0], z: b.position[2], hx: g[0] / 2 + 4.8, hz: g[2] / 2 + 4.8 };
  });
  if (L.schedule?.position) {
    pads.push({ x: L.schedule.position[0], z: L.schedule.position[2], hx: 9.8, hz: 9.8 });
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
        hx: (bBox.max.x - bBox.min.x) * 0.5 + 4.8,
        hz: (bBox.max.z - bBox.min.z) * 0.5 + 4.8
      });
    }
  }
  // Vùng đệm gọn (+2.5m quanh tường nhà) dành riêng cho việc trồng cây điểm nhấn trong bãi cỏ nội khu Campus
  const tightPads = [];
  if (buildingObjects) {
    const bBox = new T.Box3();
    for (const bObj of buildingObjects.values()) {
      if (!bObj) continue;
      bObj.updateMatrixWorld(true);
      bBox.setFromObject(bObj);
      if (!isFinite(bBox.min.x)) continue;
      tightPads.push({
        x: (bBox.min.x + bBox.max.x) * 0.5,
        z: (bBox.min.z + bBox.max.z) * 0.5,
        hx: (bBox.max.x - bBox.min.x) * 0.5 + 2.5,
        hz: (bBox.max.z - bBox.min.z) * 0.5 + 2.5
      });
    }
  } else {
    for (const b of (L.buildings || [])) {
      const g = L.grades?.[b.grade] || [12, 8, 12];
      tightPads.push({ x: b.position[0], z: b.position[2], hx: g[0] / 2 + 2.6, hz: g[2] / 2 + 2.6 });
    }
  }
  if (L.schedule?.position) {
    tightPads.push({ x: L.schedule.position[0], z: L.schedule.position[2], hx: 6.2, hz: 6.2 });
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
    [-28.5, -39.5, 5, 1.05, 0.7, 0xf2fae8],
    [29.0, -39.0, 5, 1.02, 2.2, 0xf0f8e5],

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
    [-36.5, 28.5, 5, 1.06, 4.5, 0xf2fae8],
    [43.0, -34.5, 3, 1.10, 2.0, 0xf3fae2],
    [41.5, -21.0, 0, 1.02, 4.8, 0xf0f8df],
    [47.5, -5.0, 1, 1.05, 1.6, 0xf5fbe4],
    [45.5, 17.0, 2, 1.00, 3.1, 0xf9fce7],
    [38.5, 29.0, 5, 1.04, 0.5, 0xf1f9e6],

    // South Park & Riverbank Framing (Hero canopy silhouettes near boardwalk)
    [-32.0, -54.0, 0, 1.08, 1.9, 0xf4fae3],
    [32.5, -53.5, 1, 1.06, 3.7, 0xf1f9e0],
    [-16.0, -56.5, 3, 1.04, 0.2, 0xf6fce6],
    [16.5, -56.0, 2, 1.02, 2.4, 0xf8fce8],
    [-48.0, -47.0, 5, 1.12, 5.1, 0xf0f8e5],
    [49.0, -46.5, 5, 1.10, 1.3, 0xf3fae8],

    // North-West & North-East Scenic Perimeter
    [-34.0, 41.0, 0, 1.06, 2.8, 0xf2f9e0],
    [34.5, 41.5, 3, 1.08, 0.9, 0xf5fbe4],
    [-51.0, 28.0, 1, 1.08, 4.2, 0xf0f8df],
    [52.0, 27.5, 0, 1.06, 1.7, 0xf4fae3],
    [-52.0, -18.0, 5, 1.14, 3.0, 0xf1f9e6],
    [53.5, -17.5, 5, 1.12, 5.4, 0xf2fae8]
  ];

  // Deterministic spatial hash so every green campus tree picks a distinct species, height & subtle tint
  const hash01 = (n) => {
    let x = Math.imul((n | 0) ^ 0x9e3779b9, 0x85ebca6b);
    x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35);
    return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
  };
  const variantForKind = (kind, x, z) => {
    if (kind === 'blossom' || kind === 'sakura') return 2;
    if (kind === 'golden' || kind === 'autumn') return 3;
    // Unified Oak Medium architectural form across 2 distinct green seeds (0..1)
    const h = hash01(Math.round(x * 13.7) * 92821 + Math.round(z * 7.3) * 68917);
    return Math.floor(h * 2) % 2;
  };

  const placements = [];

  // 1. Ingest ALL unified Campus trees from cozy-nature.js & campus-greenery.js with strict building wall clearance (+4.8m)!
  const extOffsets = [[0, 0], [2.6, 0], [-2.6, 0], [0, 2.6], [0, -2.6], [3.8, 3.8], [-3.8, 3.8], [3.8, -3.8], [-3.8, -3.8]];
  for (const ext of (externalPlacements || [])) {
    if (!ext || !isFinite(ext.x) || !isFinite(ext.z)) continue;
    let chosenX = null, chosenZ = null, chosenY = null;
    for (const [ox, oz] of extOffsets) {
      const tx = ext.x + ox;
      const tz = ext.z + oz;
      if (insidePond(tx, tz)) continue;
      if (!clearRects(tx, tz, pads)) continue;
      if ((ox !== 0 || oz !== 0) && (!clearOfRoads(tx, tz) || (circulation && !circulation.clear(tx, tz, 2.2)))) continue;
      if (placements.some(p => Math.hypot(p.x - tx, p.z - tz) < 4.6)) continue;
      const ty = (ox === 0 && oz === 0 && isFinite(ext.y)) ? ext.y : terrain.height(tx, tz);
      if (!isFinite(ty) || ty < SEA_LEVEL + 0.15) continue;
      chosenX = tx;
      chosenZ = tz;
      chosenY = ty;
      break;
    }
    if (chosenX === null) continue;
    const x = chosenX;
    const z = chosenZ;
    const y = chosenY;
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

      // All Campus candidates share the unified lush green Oak Medium form (variants 0..1)
      const v = variant % 2;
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

  // 3A. Trồng EZ-Tree rải đều vào các bãi cỏ trống TRONG NỘI KHU CAMPUS (quanh HQ, Supabase, Oracle, Telegram, Vault, Google Cloud, Drive)
  // Dùng vùng đệm tightPads (+2.5m quanh tường nhà) + giãn cách 6.8m để cây đứng thoáng tự nhiên, không chạm nhà hay đường đi bộ!
  const lawnTints = [0xffffff, 0xf2fce8, 0xe8f7dc, 0xfff5e4, 0xf8d7e4, 0xf5c8db];
  let innerAdded = 0;
  for (let gx = -44; gx <= 44; gx += 4.2) {
    for (let gz = -34; gz <= 30; gz += 4.2) {
      if (innerAdded >= 40) break;
      const seed = (Math.round((gx + 120) * 41.3) * 19349663) ^ (Math.round((gz + 120) * 59.7) * 83492791);
      const x = gx + (hash01(seed + 1) - 0.5) * 2.6;
      const z = gz + (hash01(seed + 2) - 0.5) * 2.6;
      // Giữ thoáng trục bậc thang & lối vào chính HQ
      if (Math.abs(x) < 7.8 && z > 4.5 && z < 27.5) continue;
      if (insidePond(x, z)) continue;
      const y = terrain.height(x, z);
      if (!isFinite(y) || y < SEA_LEVEL + 0.35) continue;
      if (!clearRects(x, z, tightPads) || !clearRects(x, z, courts) || !clearRects(x, z, stairs) || !clearRects(x, z, districtRects)) continue;
      if (circulation && !circulation.clear(x, z, 2.0)) continue;
      if (!clearOfRoads(x, z)) continue;
      if (placements.some(p => Math.hypot(p.x - x, p.z - z) < 6.8)) continue;

      const v = Math.floor(hash01(seed + 3) * 2) % 2;
      const sc = 0.78 + hash01(seed + 4) * 0.28;
      const tint = lawnTints[Math.floor(hash01(seed + 5) * lawnTints.length) % lawnTints.length];
      placements.push({
        x,
        y: y - 0.08,
        z,
        variant: v,
        scale: sc,
        ry: hash01(seed + 6) * Math.PI * 2,
        rx: (hash01(seed + 7) - 0.5) * 0.04,
        rz: (hash01(seed + 8) - 0.5) * 0.04,
        color: tint
      });
      innerAdded++;
    }
  }

  // 3B. Rải thưa và rộng ra khu cỏ rộng phía Nam đường vành đai (z = 38..74, giãn cách 11.5m — không còn dính thành hàng dày sát đường!)
  let outerAdded = 0;
  for (let gx = -64; gx <= 64; gx += 12.0) {
    for (let gz = 39; gz <= 74; gz += 11.5) {
      if (outerAdded >= 28) break;
      const seed = (Math.round((gx + 200) * 37.3) * 19349663) ^ (Math.round((gz + 200) * 53.7) * 83492791);
      const x = gx + (hash01(seed + 1) - 0.5) * 6.5;
      const z = gz + (hash01(seed + 2) - 0.5) * 6.0;
      if (insidePond(x, z)) continue;
      const y = terrain.height(x, z);
      if (!isFinite(y) || y < SEA_LEVEL + 0.35) continue;
      if (!clearRects(x, z, pads) || !clearRects(x, z, courts) || !clearRects(x, z, stairs) || !clearRects(x, z, districtRects)) continue;
      if (circulation && !circulation.clear(x, z, 2.8)) continue;
      if (!clearOfRoads(x, z)) continue;
      if (placements.some(p => Math.hypot(p.x - x, p.z - z) < 11.5)) continue;

      const v = Math.floor(hash01(seed + 3) * 2) % 2;
      const sc = 0.88 + hash01(seed + 4) * 0.34;
      const tint = lawnTints[Math.floor(hash01(seed + 5) * lawnTints.length) % lawnTints.length];
      placements.push({
        x,
        y: y - 0.08,
        z,
        variant: v,
        scale: sc,
        ry: hash01(seed + 6) * Math.PI * 2,
        rx: (hash01(seed + 7) - 0.5) * 0.04,
        rz: (hash01(seed + 8) - 0.5) * 0.04,
        color: tint
      });
      outerAdded++;
    }
  }

  if (!placements.length) {
    return { root, placements: [], stats: { variants: trunkGeos.length, instances: 0, drawCalls: 0, totalTris: 0, buildMs } };
  }

  // Hardware-instanced `THREE.InstancedMesh` per active species (real-leaf shadows are baked ONCE at boot in `ez-tree-baker.js` -> 0 shadow-proxy meshes, 0ms runtime shadow cost!)
  const barkMat = getGhibliBarkMaterial();
  const leafMat = getEzTreeGhibliLeafMaterial();
  const pineMat = getEzTreeGhibliPineMaterial();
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
    const spec = ARCHETYPE_SPECS[v];
    const specName = spec?.name || `v${v}`;
    const isPineSpecies = spec?.foliageKind === 'pine';

    const tm = new T.InstancedMesh(tGeo, barkMat, list.length);
    tm.name = `ez-tree-${specName}-trunks`;
    tm.castShadow = false; // Real trunk + canopy shadows are baked once into static tree shadow maps!
    tm.receiveShadow = true;
    tm.userData.campusGreenery = true;

    const lm = new T.InstancedMesh(lGeo, isPineSpecies ? pineMat : leafMat, list.length);
    lm.name = `ez-tree-${specName}-canopies`;
    lm.castShadow = false;
    lm.receiveShadow = true;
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

/**
 * Exposes cached 7-archetype ez-tree geometries + dedicated broadleaf/pine Ghibli TSL materials
 * for zero-lag hardware InstancedMesh planting across ALL client districts (real-leaf shadows baked once at boot!).
 */
export function getDistrictEzTreeVariants(kind, colors = []) {
  const { trunkGeos, leafGeos } = buildArchetypes();
  if (kind === 'snowpine' || kind === 'frostpine' || kind === 'pine') {
    const idx = kind === 'snowpine' ? 4 : (kind === 'frostpine' ? 6 : 5);
    return {
      variants: [{ idx, trunk: trunkGeos[idx], leaf: leafGeos[idx] }],
      leafMat: getEzTreeGhibliPineMaterial()
    };
  }
  const leafMat = getEzTreeGhibliLeafMaterial();
  const isPink = Array.isArray(colors) && colors.some(hex => {
    const r = (hex >> 16) & 255, g = (hex >> 8) & 255;
    return r > g * 1.15 && r > 180;
  });
  // 9KOLOR keeps 50% sakura + 50% green oak distribution while sharing only 3 unique InstancedMesh slots (2, 0, 1)
  const indices = isPink ? [2, 2, 0, 1] : [0, 1];
  return {
    variants: indices.map(idx => ({ idx, trunk: trunkGeos[idx], leaf: leafGeos[idx] })),
    leafMat
  };
}

/**
 * Exposes the exact same 7 shared 3D ez-tree archetypes WITH ALL 3 TRUE-3D LOD TIERS (LOD0/LOD1/LOD2)
 * for 100% 3D world-landscape Spatial Grid forests (ZERO 2D billboards, dedicated pine-needle material!).
 */
export function getWorldEzTreeVariants(kind) {
  const { trunkGeos, leafGeos, lodBanks } = buildArchetypes();
  const lodMats = getWorldLodMaterials();
  if (kind === 'snowpine' || kind === 'frostpine' || kind === 'pine') {
    const idx = kind === 'snowpine' ? 4 : (kind === 'frostpine' ? 6 : 5);
    return {
      variants: [{ idx: 0, trunk: trunkGeos[idx], leaf: leafGeos[idx], lods: lodBanks[idx] }],
      leafMat: getEzTreeGhibliPineMaterial(),
      lodLeafMats: lodMats.pine,
      lodBarkMats: lodMats.bark,
      farLeafMat: lodMats.farPine,
      farBarkMat: lodMats.farBark
    };
  }
  const leafMat = getEzTreeGhibliLeafMaterial();
  return {
    greenVariants: [0, 1].map(i => ({ idx: i, trunk: trunkGeos[i], leaf: leafGeos[i], lods: lodBanks[i] })),
    blossomVariant: { idx: 2, trunk: trunkGeos[2], leaf: leafGeos[2], lods: lodBanks[2] },
    leafMat,
    lodLeafMats: lodMats.broadleaf,
    lodBarkMats: lodMats.bark,
    farLeafMat: lodMats.farBroadleaf,
    farBarkMat: lodMats.farBark
  };
}

/**
 * Available `@dgreenheck/ez-tree` presets exposed in Xưởng Cây 3D (`building-studio.html`).
 */
export const EZ_TREE_PRESETS_LIST = [
  'Oak Medium',
  'Oak Large',
  'Oak Small',
  'Pine Medium',
  'Pine Large',
  'Pine Small',
  'Ash Medium',
  'Aspen Medium',
  'Bush 1'
];

export function getEzTreeStudioMaterials() {
  return {
    barkMat: getGhibliBarkMaterial(),
    broadleafMat: getEzTreeGhibliLeafMaterial(),
    pineMat: getEzTreeGhibliPineMaterial()
  };
}

function buildLod2SculpturalTree(spec) {
  const isPine = spec.foliageKind === 'pine' || !!spec.pineLush || /pine/i.test(spec.preset || '');
  const H = Math.max(3.5, spec.targetHeight || 8.0);
  const seed = Number(spec.seed) || 10417;
  const rng = (k) => {
    const s = Math.sin((seed * 0.17 + k * 78.233)) * 43758.5453;
    return s - Math.floor(s);
  };

  const cRoot = new T.Color(0x6e5945);
  const cBark = new T.Color(0xb49f84);
  const cCore = new T.Color(spec.palette?.core ?? 0x347c32);
  const cMid = new T.Color(spec.palette?.mid ?? 0x58a63c);
  const cSun = new T.Color(spec.palette?.sun ?? 0xa4da56);
  const cHi = new T.Color(spec.palette?.highlight ?? 0xf0fad4);

  // 1. Lightweight true-3D woody trunk (20–36 tris) matching LOD0/LOD1 slender trunk proportion
  const trunkParts = [];
  const trunkH = isPine ? H * 0.78 : H * 0.46;
  const rBot = isPine ? H * 0.030 : H * 0.025;
  const rTop = isPine ? H * 0.007 : H * 0.011;
  const mainStem = new T.CylinderGeometry(rTop, rBot, trunkH, 5, 1);
  mainStem.translate(0, trunkH * 0.5, 0);
  trunkParts.push(mainStem);
  if (!isPine) {
    // 2 subtle forked upper limbs so distant Oak still reads with real woody Y-structure
    for (let f = 0; f < 2; f++) {
      const ang = (f * Math.PI) + rng(f + 3) * 0.8;
      const limb = new T.CylinderGeometry(rTop * 0.45, rTop * 0.85, H * 0.24, 4, 1);
      limb.translate(0, H * 0.12, 0);
      limb.rotateZ(0.46);
      limb.rotateY(ang);
      limb.translate(0, trunkH * 0.74, 0);
      trunkParts.push(limb);
    }
  }
  const mergedTrunk = mergeGeometries(trunkParts, false);
  trunkParts.forEach(g => g.dispose());
  const tGeo = ensureGeometryAttributes(mergedTrunk, (_x, y, _z, _i, out) => {
    const ht = T.MathUtils.clamp(y / Math.max(1, trunkH), 0, 1);
    const rootAO = y < 1.1 ? (0.68 + 0.32 * (y / 1.1)) : 1.0;
    out.lerpColors(cRoot, cBark, Math.pow(ht, 0.55)).multiplyScalar(rootAO);
  });
  mergedTrunk.dispose();

  // 2. Lightweight true-3D volumetric crossed-frond canopy (~84–120 tris — ZERO 2D rotating billboard!)
  const leafParts = [];
  const dummy = new T.Object3D();
  const baseCard = new T.PlaneGeometry(1, 1);
  baseCard.translate(0, 0.5, 0);

  if (isPine) {
    // 5 stacked radial tiers of outward-drooping 3D conifer frond cards + top spire cross
    const tiers = [
      { yFrac: 0.16, count: 6, r: H * 0.24, tilt: 1.12, cardW: H * 0.24, cardH: H * 0.26 },
      { yFrac: 0.33, count: 6, r: H * 0.20, tilt: 1.06, cardW: H * 0.21, cardH: H * 0.24 },
      { yFrac: 0.51, count: 5, r: H * 0.15, tilt: 0.96, cardW: H * 0.18, cardH: H * 0.22 },
      { yFrac: 0.69, count: 4, r: H * 0.10, tilt: 0.82, cardW: H * 0.14, cardH: H * 0.19 },
      { yFrac: 0.84, count: 3, r: H * 0.05, tilt: 0.56, cardW: H * 0.11, cardH: H * 0.16 }
    ];
    let idx = 0;
    for (let ti = 0; ti < tiers.length; ti++) {
      const tr = tiers[ti];
      const phase = ti * 0.62 + rng(ti + 11) * 0.5;
      for (let b = 0; b < tr.count; b++) {
        idx++;
        const yaw = phase + (b / tr.count) * Math.PI * 2 + (rng(idx * 7) - 0.5) * 0.25;
        const g1 = baseCard.clone();
        dummy.position.set(Math.sin(yaw) * tr.r * 0.22, tr.yFrac * H, Math.cos(yaw) * tr.r * 0.22);
        dummy.rotation.set(tr.tilt + (rng(idx * 13) - 0.5) * 0.14, yaw, (rng(idx * 19) - 0.5) * 0.18, 'YXZ');
        dummy.scale.set(tr.cardW * (0.9 + rng(idx * 23) * 0.22), tr.cardH * (0.9 + rng(idx * 29) * 0.22), 1);
        dummy.updateMatrix();
        g1.applyMatrix4(dummy.matrix);
        leafParts.push(g1);
      }
    }
    // Crossed vertical apex spire fronds for a crisp alpine tip from every angle
    for (let k = 0; k < 2; k++) {
      const gTop = baseCard.clone();
      dummy.position.set(0, H * 0.84, 0);
      dummy.rotation.set(0, k * Math.PI * 0.5, 0, 'YXZ');
      dummy.scale.set(H * 0.12, H * 0.18, 1);
      dummy.updateMatrix();
      gTop.applyMatrix4(dummy.matrix);
      leafParts.push(gTop);
    }
  } else {
    // 14 volumetric 3D multi-axis leaf spray rosettes sculpting a true 3D dome crown matching LOD0/LOD1 silhouette!
    const spread = (spec.branchSpread ?? 1.0) * H * 0.28;
    const crownCenterY = H * 0.57;
    const crownR = H * 0.33;
    const lobes = [
      [0.0, 0.72, 0.0, 1.12, 0.22],
      [0.36, 0.52, 0.24, 1.04, 0.36],
      [-0.38, 0.50, -0.22, 1.04, 0.38],
      [0.82, 0.14, 0.18, 1.08, 0.55],
      [-0.80, 0.16, 0.22, 1.08, 0.58],
      [0.20, 0.12, 0.82, 1.06, 0.56],
      [-0.22, 0.10, -0.80, 1.06, 0.55],
      [0.62, 0.26, -0.58, 1.02, 0.44],
      [-0.62, 0.24, -0.54, 1.02, 0.46],
      [0.58, -0.26, 0.54, 1.02, 0.76],
      [-0.58, -0.28, 0.50, 1.02, 0.78],
      [0.48, -0.34, -0.48, 0.98, 0.82],
      [-0.48, -0.32, -0.46, 0.98, 0.82],
      [0.0, -0.04, 0.0, 1.18, 0.88]
    ];
    for (let li = 0; li < lobes.length; li++) {
      const [lx, ly, lz, sc, tilt] = lobes[li];
      const cx = lx * spread;
      const cy = crownCenterY + ly * crownR;
      const cz = lz * spread;
      const yaw = Math.atan2(cx, cz) + rng(li * 17) * 0.9;
      // Crossed double card per lobe (4 tris/lobe -> 56 tris total, plump rounded 3D crown matching LOD0/1!)
      for (let cross = 0; cross < 2; cross++) {
        const gc = baseCard.clone();
        gc.translate(0, -0.5, 0);
        const s = H * 0.45 * sc * (0.90 + rng(li * 31 + cross * 7) * 0.20);
        dummy.position.set(cx, cy, cz);
        dummy.rotation.set(
          cross === 0 ? tilt : (0.95 - tilt * 0.45),
          yaw + cross * (Math.PI * 0.5),
          (rng(li * 19 + cross) - 0.5) * 0.35,
          'YXZ'
        );
        dummy.scale.set(s, s, 1);
        dummy.updateMatrix();
        gc.applyMatrix4(dummy.matrix);
        leafParts.push(gc);
      }
    }
  }
  baseCard.dispose();

  const mergedLeaf = mergeGeometries(leafParts, false);
  leafParts.forEach(g => g.dispose());
  mergedLeaf.computeBoundingBox();
  const lBox = mergedLeaf.boundingBox;
  const lSpanY = Math.max(1.0, lBox.max.y - lBox.min.y);
  const lCoreY = lBox.min.y + lSpanY * 0.38;
  const lRadX = Math.max(1.0, (lBox.max.x - lBox.min.x) * 0.5);
  const lRadZ = Math.max(1.0, (lBox.max.z - lBox.min.z) * 0.5);
  const lRad = Math.max(lRadX, lRadZ);
  const sphN = new T.Vector3();

  const lGeo = ensureGeometryAttributes(
    mergedLeaf,
    (x, y, z, i, out) => {
      const yNorm = T.MathUtils.clamp((y - lBox.min.y) / lSpanY, 0, 1);
      const coreDist = T.MathUtils.clamp(Math.hypot(x / lRadX, (y - lCoreY) / (lSpanY * 0.58) * 0.85, z / lRadZ), 0, 1.25);
      const shellT = T.MathUtils.clamp(coreDist * 0.78, 0, 1);
      const qRand = rng((i >> 2) * 19 + 5);
      const qRandB = rng((i >> 2) * 37 + 1931);
      if (spec.snowCap) {
        const sn = T.MathUtils.clamp(yNorm * 0.72 + shellT * 0.28 + (qRand - 0.42) * 0.30, 0, 1);
        if (sn < 0.40) out.lerpColors(cCore, cMid, sn / 0.40);
        else if (sn < 0.62) out.lerpColors(cMid, cSun, (sn - 0.40) / 0.22);
        else out.lerpColors(cSun, cHi, (sn - 0.62) / 0.38);
        if (yNorm > 0.54) out.lerp(cHi, yNorm > 0.72 ? 0.88 : 0.58);
        const aoMul = T.MathUtils.lerp(0.86, 1.12, T.MathUtils.clamp(shellT * 0.50 + yNorm * 0.50, 0, 1));
        out.multiplyScalar(aoMul);
      } else {
        const gVal = T.MathUtils.clamp(yNorm * 0.56 + shellT * 0.44 + (qRand - 0.5) * 0.24, 0, 1);
        if (gVal < 0.45) out.lerpColors(cCore, cMid, gVal / 0.45);
        else out.lerpColors(cMid, cSun, (gVal - 0.45) / 0.55);
        if (yNorm > 0.36 && shellT > 0.40 && qRandB > 0.72) {
          const hlW = T.MathUtils.clamp((qRandB - 0.72) / 0.28, 0, 1);
          out.lerp(cHi, 0.38 + hlW * 0.46);
        }
        // Match exact LOD0/LOD1 crown AO multiplier so LOD1 <-> LOD2 cross-fade has ZERO brightness jump!
        const aoMul = T.MathUtils.lerp(0.84, 1.12, T.MathUtils.clamp(shellT * 0.58 + yNorm * 0.42, 0, 1));
        out.multiplyScalar(aoMul * (0.92 + qRandB * 0.18));
      }
    },
    (x, y, z, _i, outN) => {
      sphN.set(x / lRad, (y - lCoreY) / (lSpanY * 0.52) + 0.42, z / lRad);
      if (sphN.lengthSq() < 1e-5) sphN.set(0, 1, 0);
      else sphN.normalize();
      outN.normalize().multiplyScalar(0.18).addScaledVector(sphN, 0.82).normalize();
    }
  );
  mergedLeaf.dispose();

  const tTris = Math.round((tGeo.index ? tGeo.index.count : tGeo.attributes.position.count) / 3);
  const lTris = Math.round((lGeo.index ? lGeo.index.count : lGeo.attributes.position.count) / 3);
  return { tGeo, lGeo, tTris, lTris, tris: tTris + lTris, foliageKind: isPine ? 'pine' : 'broadleaf' };
}

/**
 * True Multi-Whorl Botanical Pine Builder (Eastern White / Scots Pine silhouette — LOD 0 / LOD 1 / LOD 2):
 * - Clean uncluttered bare lower trunk (~20% of height) — zero drooping branches dragging onto grass!
 * - Multi-segment J-curved 3D woody limbs sweeping horizontally outward and curling gracefully UPWARD at every tip
 * - Airy sky windows peeking through sturdy dark horizontal limbs + clustered 3D bottlebrush needle tufts
 * - Slender upright terminal candle-shoots at outer tips & sharp vertical spire apex!
 */
function buildBotanicalPineVariant(spec, lodLevel = 0) {
  const H = Math.max(4.0, Number(spec.targetHeight) || 9.6);
  const seed = Number(spec.seed) || 44109;
  const rng = (k) => {
    const s = Math.sin(seed * 0.137 + k * 91.733) * 43758.5453;
    return s - Math.floor(s);
  };

  const cRoot = new T.Color(0x523f30);
  const cBark = new T.Color(0x887058);
  const cCore = new T.Color(spec.palette?.core ?? 0x143b1a);
  const cMid = new T.Color(spec.palette?.mid ?? 0x2b6b29);
  const cSun = new T.Color(spec.palette?.sun ?? 0x5ab836);
  const cHi = new T.Color(spec.palette?.highlight ?? 0xa2e658);

  const spreadMult = (spec.pineLush?.length1 ?? 21.5) / 21.5;
  const angleDeg = spec.pineLush?.angle1 ?? 86;
  // Convert user angle slider (60..115) into initial outward limb slope: ~86° sweeps gently out & curves UP at tip!
  const baseTiltSlope = T.MathUtils.clamp((90 - angleDeg) / 48, -0.28, 0.55);
  const startFrac = T.MathUtils.clamp(spec.pineLush?.start1 ?? 0.20, 0.16, 0.34);
  const baseBranchCount = Math.max(18, Math.round(spec.pineLush?.children0 ?? spec.childrenCap?.[0] ?? 54));
  const baseLeafPerBough = Math.max(3, Math.round(spec.leafCountCap ?? 12));
  const leafSizeMult = Math.max(0.5, Number(spec.leafSizeMult) || 1.28);

  // Broad majestic pine pyramid (~72% width-to-height like reference photo!)
  const baseR = H * 0.37 * spreadMult;
  const trunkH = H * 0.90;
  const rBot = H * 0.030;
  const rTop = H * 0.005;

  // 1. Sturdy clean bare lower trunk rising straight with subtle organic character & gentle root flare
  const trunkParts = [];
  const trunkSegs = lodLevel === 0 ? 7 : (lodLevel === 1 ? 5 : 4);
  const trunkRings = lodLevel === 0 ? 6 : (lodLevel === 1 ? 4 : 2);
  const leanX = (rng(1) - 0.5) * H * 0.018;
  const leanZ = (rng(2) - 0.5) * H * 0.018;
  const trunkGeoRaw = new T.CylinderGeometry(rTop, rBot, trunkH, trunkSegs, trunkRings);
  trunkGeoRaw.translate(0, trunkH * 0.5, 0);
  const tp = trunkGeoRaw.attributes.position;
  for (let i = 0; i < tp.count; i++) {
    const y = tp.getY(i);
    const t = T.MathUtils.clamp(y / trunkH, 0, 1);
    const flare = t < 0.10 ? (1.0 + 0.26 * Math.pow(1 - t / 0.10, 2)) : 1.0;
    tp.setXYZ(
      i,
      tp.getX(i) * flare + leanX * t * t,
      y,
      tp.getZ(i) * flare + leanZ * t * t
    );
  }
  trunkGeoRaw.computeVertexNormals();
  trunkParts.push(trunkGeoRaw);

  // Helper: add a tapered 3D woody branch segment between 2 world points (for true curved J-boughs!)
  const unitSeg = lodLevel < 2 ? new T.CylinderGeometry(0.62, 1.0, 1.0, lodLevel === 0 ? 4 : 3, 1) : null;
  if (unitSeg) unitSeg.translate(0, 0.5, 0);
  const _vA = new T.Vector3();
  const _vB = new T.Vector3();
  const _vDir = new T.Vector3();
  const _up = new T.Vector3(0, 1, 0);
  const _qSeg = new T.Quaternion();
  const _mSeg = new T.Matrix4();
  const _sSeg = new T.Vector3();

  const addWoodSegment = (ax, ay, az, bx, by, bz, radius) => {
    if (!unitSeg) return;
    _vA.set(ax, ay, az);
    _vB.set(bx, by, bz);
    _vDir.subVectors(_vB, _vA);
    const len = _vDir.length();
    if (len < 0.05) return;
    _vDir.divideScalar(len);
    _qSeg.setFromUnitVectors(_up, _vDir);
    _sSeg.set(radius, len, radius);
    _mSeg.compose(_vA, _qSeg, _sSeg);
    const g = unitSeg.clone();
    g.applyMatrix4(_mSeg);
    trunkParts.push(g);
  };

  // 2. Curved J-Boughs + Sculpted 3D Arched V-Cupped Directional Pine Bough Fronds!
  const leafParts = [];
  const frondUpBias = [];
  const dummy = new T.Object3D();

  // Build an arched 3D V-cupped pine bough frond (base at y=0, tip at y=1):
  //  - Gentle upward curl toward the outer tip (z curves forward/up cleanly along bough!)
  //  - Subtle V-dihedral cross-section so viewing edge-on NEVER collapses to a 0px flat line!
  const buildArchedPineFrondGeo = (segsX, segsY) => {
    const g = new T.PlaneGeometry(1, 1, segsX, segsY);
    g.translate(0, 0.5, 0); // anchor base at y = 0, tip at y = 1 (matches texture stem base at bottom!)
    const pos = g.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const px = pos.getX(i); // [-0.5 .. +0.5]
      const py = pos.getY(i); // [0 .. 1]
      // Slight gentle V-trough dihedral along wings + upward tip arch
      const vCup = -Math.abs(px) * 0.22 * (0.4 + 0.6 * py);
      const arch = -0.14 * py * py;
      pos.setXYZ(i, px, py, vCup + arch);
    }
    g.computeVertexNormals();
    return g;
  };
  const baseCard = lodLevel === 0
    ? buildArchedPineFrondGeo(2, 2)
    : (lodLevel === 1 ? buildArchedPineFrondGeo(2, 1) : buildArchedPineFrondGeo(1, 1));
  const vertsPerFrond = Math.max(4, baseCard.attributes.position.count);

  const addTuftCard = (px, py, pz, rx, ry, rz, w, h, upExposure) => {
    const g = baseCard.clone();
    dummy.position.set(px, py, pz);
    dummy.rotation.set(rx, ry, rz, 'YXZ');
    dummy.scale.set(w, h, w);
    dummy.updateMatrix();
    g.applyMatrix4(dummy.matrix);
    leafParts.push(g);
    const vc = g.attributes.position.count;
    for (let k = 0; k < vc; k++) frondUpBias.push(upExposure);
  };

  // Add a sculpted 3D directional pine bough spray fanning outward along the limb (primary arched frond + subtle tilted flank)
  const addBottlebrushPuff = (px, py, pz, yaw, pitchOut, sizeW, sizeH, seedK, isCrossed, upExp) => {
    const rRoll = (rng(seedK + 3) - 0.5) * 0.24;
    addTuftCard(px, py, pz, pitchOut, yaw, rRoll, sizeW, sizeH, upExp);
    if (isCrossed) {
      // Secondary slightly-angled lateral spray for lush 3D volume from low & high angles (never rigid X-cross!)
      const sideSign = rng(seedK + 7) > 0.5 ? 1 : -1;
      addTuftCard(
        px, py + sizeH * 0.03, pz,
        T.MathUtils.clamp(pitchOut * 0.78, 0.26, 1.32),
        yaw + sideSign * (0.34 + rng(seedK + 11) * 0.24),
        rRoll + sideSign * 0.36,
        sizeW * 0.90, sizeH * 0.92,
        upExp * 0.82
      );
    }
  };

  const boughCount = lodLevel === 0
    ? baseBranchCount
    : (lodLevel === 1 ? Math.max(26, Math.round(baseBranchCount * 0.50)) : Math.max(24, Math.round(baseBranchCount * 0.45)));
  const puffsPerBough = lodLevel === 0
    ? Math.max(4, Math.round(baseLeafPerBough * 0.50))
    : (lodLevel === 1 ? Math.max(2, Math.round(baseLeafPerBough * 0.28)) : 1);
  const lodScaleBoost = lodLevel === 0 ? 1.0 : (lodLevel === 1 ? 1.48 : 2.15);

  const goldenAngle = 2.39996323;

  for (let b = 0; b < boughCount; b++) {
    const uBase = (b + 0.5) / boughCount;
    const jitterT = (rng(b * 17 + 5) - 0.5) * (0.55 / boughCount);
    const t = T.MathUtils.clamp(uBase + jitterT, 0, 0.985);
    const yAttach = H * (startFrac + t * (0.91 - startFrac));

    // Organic irregular conifer silhouette matching reference photo (wide asymmetric flaring lower limbs -> slender spire)
    const asymJitter = 0.78 + rng(b * 23 + 11) * 0.42;
    const envelope = Math.pow(1 - t, 0.94) * (t < 0.26 ? (1.12 - t * 0.40) : 1.0);
    const boughLen = Math.max(H * 0.055, baseR * envelope * asymJitter);

    const yaw = b * goldenAngle + (rng(b * 31 + 3) - 0.5) * 0.38;
    const cosY = Math.cos(yaw), sinY = Math.sin(yaw);
    const tLean = Math.min(1, yAttach / trunkH);
    const ox = leanX * tLean * tLean;
    const oz = leanZ * tLean * tLean;

    // 3-segment J-CURVE along branch s in [0..1]:
    //  - Sweeps wide & nearly horizontally outward, curls UPWARD in outer 35% (matching reference photo!)
    //  - Strictly clamps height >= H * (startFrac - 0.01) so ZERO limbs ever sag near the ground!
    const minLimbY = H * Math.max(0.17, startFrac - 0.012);
    const midDip = T.MathUtils.lerp(-0.08, 0.12, Math.pow(t, 0.85)) + baseTiltSlope * 0.30;
    const tipUplift = T.MathUtils.lerp(0.18, 0.50, Math.pow(t, 0.90)) + baseTiltSlope * 0.40;
    const lateralCurve = (rng(b * 37 + 13) - 0.5) * 0.16;

    const evalBough = (s) => {
      const rOut = boughLen * s;
      const dy = boughLen * (midDip * Math.sin(s * Math.PI * 0.85) + tipUplift * Math.pow(s, 1.9));
      const sideOff = boughLen * lateralCurve * s * s;
      const px = ox + sinY * rOut + cosY * sideOff;
      const py = Math.max(minLimbY, yAttach + dy);
      const pz = oz + cosY * rOut - sinY * sideOff;
      return [px, py, pz];
    };

    // Build real 3D curved woody limb terminating cleanly INSIDE the outer needle sheath (s <= 0.80)
    // and tapering smoothly down to a slender twig -> ZERO bare brown sticks poking past the needles!
    if (lodLevel < 2 && boughLen > H * 0.09) {
      const nSeg = lodLevel === 0 ? 3 : 2;
      const baseRad = (0.015 + (1 - t) * 0.036) * (H / 9.6);
      const maxWoodS = 0.78;
      let prev = [ox, yAttach, oz];
      for (let sg = 1; sg <= nSeg; sg++) {
        const cur = evalBough((sg / nSeg) * maxWoodS);
        const segRad = baseRad * (1 - ((sg - 1) / nSeg) * 0.74);
        addWoodSegment(prev[0], prev[1], prev[2], cur[0], cur[1], cur[2], segRad);
        prev = cur;
      }
    }

    // Place directional feathered pine bough sprays smoothly along each limb (base anchored on twig, tip fanning outward!)
    const fCount = t > 0.80 ? Math.max(1, Math.ceil(puffsPerBough * 0.5)) : puffsPerBough;
    const startS = lodLevel === 2 ? 0.18 : (t < 0.45 ? 0.22 : 0.12);

    for (let f = 0; f < fCount; f++) {
      const u = fCount === 1 ? 0.46 : (f / (fCount - 1));
      const s = startS + u * (0.86 - startS);
      const [px, py, pz] = evalBough(s);
      const sideSign = (f % 2 === 0 ? 1 : -1);
      const sideJitter = sideSign * boughLen * (0.04 + u * 0.07) * (0.6 + rng(b * 47 + f * 11) * 0.5);
      const tx = px + cosY * sideJitter;
      const tz = pz - sinY * sideJitter;
      const ty = Math.max(minLimbY, py + (rng(b * 53 + f * 7) - 0.45) * H * 0.018);

      // Authentic pine bough proportions: slightly elongated feathered spray fanning outward along the limb
      const sizeProfile = (0.54 + (1 - t) * 0.48) * (1.02 - u * 0.18);
      const sw = H * 0.145 * leafSizeMult * lodScaleBoost * sizeProfile * (0.88 + rng(b * 59 + f * 13) * 0.24);
      const sh = sw * (1.12 + rng(b * 61 + f * 17) * 0.16);

      const isOuterTip = (f === fCount - 1);
      // Lower limbs sweep outward nearly horizontally (~68°–78°); outer tips curl gracefully upward (~46°–58°)!
      const pitchOut = isOuterTip
        ? T.MathUtils.lerp(0.98, 0.34, t)
        : T.MathUtils.lerp(1.30, 0.58, t) + (rng(b * 67 + f * 19) - 0.5) * 0.16;
      const sprayYaw = yaw + (isOuterTip ? 0 : sideSign * 0.36) + (rng(b * 71 + f * 23) - 0.5) * 0.24;
      const crossPair = lodLevel === 0 || (lodLevel === 1 && (f % 2 === 0 || isOuterTip));

      addBottlebrushPuff(tx, ty, tz, sprayYaw, pitchOut, sw, sh, b * 131 + f * 19, crossPair, isOuterTip ? 0.94 : 0.78);

      // Upturned feathery pine candle-shoot clothing every outer limb tip (zero bare wood!)
      if (lodLevel === 0 && isOuterTip && t < 0.76) {
        addTuftCard(
          tx + sinY * sw * 0.22, ty + sh * 0.05, tz + cosY * sw * 0.22,
          T.MathUtils.lerp(0.62, 0.24, t),
          yaw + (rng(b * 83) - 0.5) * 0.28,
          0,
          sw * 0.62, sh * 0.78,
          0.96
        );
      }
    }
  }

  // 3. Slender Sharp Upright Pine Candle-Spire Tip (matches the delicate vertical needle spire in reference photo!)
  const spireLayers = lodLevel === 0 ? 5 : (lodLevel === 1 ? 3 : 2);
  for (let s = 0; s < spireLayers; s++) {
    const st = s / Math.max(1, spireLayers - 1);
    const ySpire = H * T.MathUtils.lerp(0.81, 0.94, st);
    const wSpire = H * T.MathUtils.lerp(0.11, 0.044, st) * leafSizeMult * (lodLevel === 2 ? 1.35 : 1.0);
    const hSpire = H * T.MathUtils.lerp(0.15, 0.125, st);
    const yaw = s * 1.15 + rng(s * 17 + 901) * 0.5;
    addBottlebrushPuff(leanX, ySpire, leanZ, yaw, 0.12 + (1 - st) * 0.34, wSpire, hSpire, 950 + s * 29, true, 0.99);
  }

  baseCard.dispose();
  if (unitSeg) unitSeg.dispose();

  const mergedTrunk = mergeGeometries(trunkParts, false);
  trunkParts.forEach(g => g.dispose());
  const tGeo = ensureGeometryAttributes(mergedTrunk, (_x, y, _z, _i, out) => {
    const ht = T.MathUtils.clamp(y / Math.max(1, trunkH), 0, 1);
    const rootAO = y < 1.1 ? (0.72 + 0.28 * (y / 1.1)) : 1.0;
    out.lerpColors(cRoot, cBark, Math.pow(ht, 0.55)).multiplyScalar(rootAO);
  });
  mergedTrunk.dispose();

  const mergedLeaf = mergeGeometries(leafParts, false);
  leafParts.forEach(g => g.dispose());
  mergedLeaf.computeBoundingBox();
  const lBox = mergedLeaf.boundingBox;
  const lSpanY = Math.max(1.0, lBox.max.y - lBox.min.y);
  const lCoreY = lBox.min.y + lSpanY * 0.36;
  const lRadX = Math.max(1.0, (lBox.max.x - lBox.min.x) * 0.5);
  const lRadZ = Math.max(1.0, (lBox.max.z - lBox.min.z) * 0.5);
  const lRad = Math.max(lRadX, lRadZ);
  const sphN = new T.Vector3();

  const lGeo = ensureGeometryAttributes(
    mergedLeaf,
    (x, y, z, i, out) => {
      const yNorm = T.MathUtils.clamp((y - lBox.min.y) / lSpanY, 0, 1);
      const expectedR = Math.max(0.35, lRad * Math.pow(1 - yNorm * 0.88, 0.90));
      const rDist = Math.hypot(x, z);
      const shellT = T.MathUtils.clamp(rDist / expectedR, 0, 1.15);
      const frondId = Math.floor(i / vertsPerFrond);
      const qRandA = rng(frondId * 13 + 7);
      const qRandB = rng(frondId * 29 + 19);
      const upExp = frondUpBias[i] ?? 0.65;

      if (spec.snowCap) {
        const snowScore = T.MathUtils.clamp(
          upExp * 0.54 + shellT * 0.24 + yNorm * 0.28 + (qRandA - 0.45) * 0.26,
          0, 1
        );
        if (snowScore < 0.44) out.lerpColors(cCore, cMid, snowScore / 0.44);
        else if (snowScore < 0.64) out.lerpColors(cMid, cSun, (snowScore - 0.44) / 0.20);
        else out.lerpColors(cSun, cHi, (snowScore - 0.64) / 0.36);
        if (yNorm > 0.80 && upExp > 0.55) out.lerp(cHi, 0.72);
        const aoMul = T.MathUtils.lerp(0.84, 1.14, T.MathUtils.clamp(shellT * 0.55 + yNorm * 0.45, 0, 1));
        out.multiplyScalar(aoMul);
      } else {
        // Cohesive natural conifer canopy lighting (smooth radial depth + directional sun bias — ZERO random neon patches!)
        const dirSun = T.MathUtils.clamp((-x * 0.48 + (y - lCoreY) * 0.55 + z * 0.42) / (lRad * 1.45) * 0.5 + 0.5, 0, 1);
        const gVal = T.MathUtils.clamp(shellT * 0.46 + yNorm * 0.26 + dirSun * 0.26 + (qRandA - 0.5) * 0.10, 0, 1);
        if (gVal < 0.48) out.lerpColors(cCore, cMid, gVal / 0.48);
        else out.lerpColors(cMid, cSun, (gVal - 0.48) / 0.52);
        if (shellT > 0.68 && dirSun > 0.64 && upExp > 0.72) {
          const tipAmt = T.MathUtils.clamp((shellT - 0.68) * 1.35 * (dirSun - 0.55), 0, 0.42);
          out.lerp(cHi, tipAmt);
        }
        const aoMul = T.MathUtils.lerp(0.76, 1.08, T.MathUtils.clamp(shellT * 0.60 + yNorm * 0.40, 0, 1));
        out.multiplyScalar(aoMul * (0.95 + qRandB * 0.10));
      }
    },
    (x, y, z, _i, outN) => {
      sphN.set(x / lRad, 0.55 + (y - lCoreY) / (lSpanY * 0.75) * 0.35, z / lRad);
      if (sphN.lengthSq() < 1e-5) sphN.set(0, 1, 0);
      else sphN.normalize();
      outN.normalize().multiplyScalar(0.18).addScaledVector(sphN, 0.82).normalize();
    }
  );
  mergedLeaf.dispose();

  const tTris = Math.round((tGeo.index ? tGeo.index.count : tGeo.attributes.position.count) / 3);
  const lTris = Math.round((lGeo.index ? lGeo.index.count : lGeo.attributes.position.count) / 3);
  return { tGeo, lGeo, tTris, lTris, tris: tTris + lTris, foliageKind: 'pine' };
}

function makeSeededRng(seed) {
  let s = (Number(seed) || 1337) >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/**
 * Builds a photoreal coastal Coconut Palm (`palm-coconut`, Cocos nucifera) matching the beach reference photo:
 * - Sweeping coastal J-curve trunk with fibrous root-ball flare at sand base & closely-spaced 3D horizontal leaf-scar rings
 * - Weathered coastal grey-brown bark + clustered green/golden coconuts tucked beneath the crownshaft
 * - 18 deeply-arched, V-folded drooping feathery coconut fronds (3 lush tiers: upper spiky crown, wide sweeping arch, hanging lower fronds)
 */
function buildBotanicalPalmVariant(spec, lodLevel = 0) {
  const seed = Number(spec.seed) || 51823;
  const rand = makeSeededRng(seed);
  const H = Math.max(4.5, Number(spec.targetHeight) || 8.6);
  // Sweeping beach J-curve driven by branchAngle (default 48 deg -> graceful coastal lean!)
  const leanAmt = ((spec.branchAngle ?? 48) / 48) * 0.34 * H;
  const leanAng = rand() * Math.PI * 2;
  const lx = Math.cos(leanAng) * leanAmt;
  const lz = Math.sin(leanAng) * leanAmt;

  const trunkSegs = lodLevel >= 2 ? 7 : lodLevel === 1 ? 12 : 20;
  const radSegs = lodLevel >= 2 ? 6 : lodLevel === 1 ? 8 : 10;
  const frondCount = lodLevel >= 2
    ? Math.max(7, Math.round((spec.leafCountCap ?? 18) * 0.45))
    : lodLevel === 1
      ? Math.max(12, Math.round((spec.leafCountCap ?? 18) * 0.72))
      : Math.max(12, Math.min(24, Math.round(spec.leafCountCap ?? 18)));
  const frondScale = (spec.leafSizeMult ?? 1.24) * (spec.branchSpread ?? 1.12);

  // Authentic coastal J-curve: starts sweeping diagonally out of the sand, then curves smoothly upward toward sky!
  const curvePts = [
    new T.Vector3(-lx * 0.22, -0.35, -lz * 0.22),
    new T.Vector3(lx * 0.28, H * 0.18, lz * 0.28),
    new T.Vector3(lx * 0.66, H * 0.46, lz * 0.66),
    new T.Vector3(lx * 0.88, H * 0.74, lz * 0.88),
    new T.Vector3(lx * 0.96, H * 0.95, lz * 0.96)
  ];
  const trunkCurve = new T.CatmullRomCurve3(curvePts);
  const crown = curvePts[4];

  const trunkParts = [];
  const baseR = H * 0.046;
  const topR = H * 0.017;
  const rawTrunk = new T.TubeGeometry(trunkCurve, trunkSegs, 1.0, radSegs, false);
  const tp = rawTrunk.attributes.position;
  const uv = rawTrunk.attributes.uv;
  const centerPt = new T.Vector3();
  const dirVec = new T.Vector3();
  for (let i = 0; i < tp.count; i++) {
    const t = T.MathUtils.clamp(uv.getX(i), 0, 1);
    trunkCurve.getPointAt(t, centerPt);
    dirVec.set(tp.getX(i) - centerPt.x, tp.getY(i) - centerPt.y, tp.getZ(i) - centerPt.z);
    // Flared fibrous root bole at sand base + closely-spaced horizontal coconut leaf-scar rings
    const rootFlare = t < 0.14 ? 1.0 + Math.pow(1.0 - t / 0.14, 1.8) * 0.82 : 1.0;
    const crownSwell = t > 0.90 ? 1.0 + ((t - 0.90) / 0.10) * 0.28 : 1.0;
    const ring = 1.0 + 0.075 * Math.sin(t * Math.PI * 44.0);
    const r = T.MathUtils.lerp(baseR, topR, Math.pow(t, 0.72)) * rootFlare * crownSwell * ring;
    tp.setXYZ(i, centerPt.x + dirVec.x * r, centerPt.y + dirVec.y * r, centerPt.z + dirVec.z * r);
    // Align UV.y along trunk length so horizontal palm-bark texture rings wrap cleanly around the cylinder!
    const aroundU = uv.getY(i);
    uv.setXY(i, aroundU, t * 2.4);
  }
  rawTrunk.computeVertexNormals();
  trunkParts.push(rawTrunk.index ? rawTrunk.toNonIndexed() : rawTrunk);

  // Clustered green-gold coconuts nestled directly beneath the crownshaft (LOD0 & LOD1)
  const nutCount = lodLevel >= 2 ? 0 : lodLevel === 1 ? 4 : 7;
  for (let n = 0; n < nutCount; n++) {
    const na = (n / nutCount) * Math.PI * 2 + rand() * 0.35;
    const nutR = H * 0.024;
    const nut = new T.SphereGeometry(nutR, 7, 6);
    nut.scale(0.95, 1.22, 0.95);
    const tierDrop = (n % 2) * nutR * 0.85;
    nut.translate(
      crown.x + Math.cos(na) * (topR * 1.55),
      crown.y - nutR * 1.6 - tierDrop,
      crown.z + Math.sin(na) * (topR * 1.55)
    );
    trunkParts.push(nut.index ? nut.toNonIndexed() : nut);
  }

  const mergedTrunk = mergeGeometries(trunkParts, false);
  trunkParts.forEach(p => p.dispose());

  // Weathered coastal grey-brown bark (bright neutral vertex multiplier so horizontal bark-ring texture stays crisp!)
  const barkRoot = new T.Color(0x8c7b68);
  const barkMid = new T.Color(0xf4eee4);
  const barkTop = new T.Color(0xe5dccb);
  const tGeo = ensureGeometryAttributes(mergedTrunk, (x, y, z, _i, out) => {
    const hT = T.MathUtils.clamp(y / (H * 0.95), 0, 1);
    const ringShade = 0.92 + 0.08 * Math.sin(hT * Math.PI * 44.0);
    if (hT < 0.16) out.lerpColors(barkRoot, barkMid, hT / 0.16);
    else out.lerpColors(barkMid, barkTop, (hT - 0.16) / 0.84);
    if (y > H * 0.84 && Math.hypot(x - crown.x, z - crown.z) > topR * 1.15) {
      out.setHex(0x887436); // Natural olive-amber tropical coconut cluster
    } else {
      out.multiplyScalar(ringShade);
    }
  });
  mergedTrunk.dispose();

  // 18 deeply-arched, V-folded drooping feathery coconut fronds (3 lush tiers matching real Cocos nucifera!)
  const frondSegs = lodLevel >= 2 ? 4 : lodLevel === 1 ? 6 : 8;
  const fLenBase = H * 0.44 * frondScale;
  const fWidBase = H * 0.165 * frondScale;
  const posArr = [];
  const uvArr = [];
  const normArr = [];

  for (let f = 0; f < frondCount; f++) {
    const tier = f < frondCount * 0.28 ? 0 : (f < frondCount * 0.68 ? 1 : 2);
    const az = (f / frondCount) * Math.PI * 2 + (tier * 0.41) + (rand() - 0.5) * 0.22;
    const ca = Math.cos(az), sa = Math.sin(az);
    const px = -sa, pz = ca;
    const fLen = fLenBase * (tier === 0 ? 0.78 : tier === 1 ? 1.08 : 0.98) * (0.90 + rand() * 0.20);
    const fWid = fWidBase * (tier === 0 ? 0.86 : 1.05);
    // Dramatic sweeping upward arch then graceful gravity droop at outer tip!
    const liftY = tier === 0 ? 0.64 * fLen : tier === 1 ? 0.36 * fLen : 0.14 * fLen;
    const droopY = tier === 0 ? 0.32 * fLen : tier === 1 ? 0.72 * fLen : 0.96 * fLen;
    const twistRoll = (rand() - 0.5) * 0.28;

    const ringPts = [];
    for (let s = 0; s <= frondSegs; s++) {
      const t = s / frondSegs;
      const dist = t * fLen;
      const archY = Math.sin(t * Math.PI * 0.66) * liftY - Math.pow(t, 2.05) * droopY;
      const hw = Math.sin(Math.pow(t, 0.72) * Math.PI) * fWid * 0.56 + 0.03;
      // Deep hanging V-fold so feathery leaflets drape downward like curtains (just like the beach photo!)
      const vFold = hw * (0.48 + t * 0.36);
      const cx = crown.x + ca * dist;
      const cy = crown.y + archY;
      const cz = crown.z + sa * dist;
      const roll = twistRoll * t;
      const rCos = Math.cos(roll), rSin = Math.sin(roll);
      ringPts.push({
        L: [cx + px * hw * rCos, cy - vFold + hw * rSin * 0.4, cz + pz * hw * rCos],
        M: [cx, cy + vFold * 0.14, cz],
        R: [cx - px * hw * rCos, cy - vFold - hw * rSin * 0.4, cz - pz * hw * rCos],
        v: t
      });
    }
    const pushTri = (a, b, c, ua, va, ub, vb, uc, vc) => {
      posArr.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
      uvArr.push(ua, va, ub, vb, uc, vc);
      normArr.push(0, 1, 0, 0, 1, 0, 0, 1, 0);
    };
    for (let s = 0; s < frondSegs; s++) {
      const r0 = ringPts[s], r1 = ringPts[s + 1];
      pushTri(r0.M, r0.L, r1.L, 0.5, r0.v, 0.0, r0.v, 0.0, r1.v);
      pushTri(r0.M, r1.L, r1.M, 0.5, r0.v, 0.0, r1.v, 0.5, r1.v);
      pushTri(r0.M, r1.R, r0.R, 0.5, r0.v, 1.0, r1.v, 1.0, r0.v);
      pushTri(r0.M, r1.M, r1.R, 0.5, r0.v, 0.5, r1.v, 1.0, r1.v);
    }
  }
  const rawLeaf = new T.BufferGeometry();
  rawLeaf.setAttribute('position', new T.Float32BufferAttribute(posArr, 3));
  rawLeaf.setAttribute('uv', new T.Float32BufferAttribute(uvArr, 2));
  rawLeaf.setAttribute('normal', new T.Float32BufferAttribute(normArr, 3));
  rawLeaf.computeVertexNormals();

  const pal = spec.palette || { core: 0x1e5c22, mid: 0x3b862c, sun: 0x86ba38, highlight: 0xdce464 };
  const cCore = new T.Color(pal.core);
  const cMid = new T.Color(pal.mid);
  const cSun = new T.Color(pal.sun);
  const cHi = new T.Color(pal.highlight);
  const sphN = new T.Vector3();
  const lGeo = ensureGeometryAttributes(
    rawLeaf,
    (x, y, z, _i, out) => {
      const dist = Math.hypot(x - crown.x, z - crown.z) / Math.max(0.5, fLenBase);
      const yT = T.MathUtils.clamp((y - (crown.y - fLenBase * 0.65)) / Math.max(0.5, fLenBase * 1.15), 0, 1);
      const g = T.MathUtils.clamp(dist * 0.42 + yT * 0.58, 0, 1);
      if (g < 0.40) out.lerpColors(cCore, cMid, g / 0.40);
      else if (g < 0.80) out.lerpColors(cMid, cSun, (g - 0.40) / 0.40);
      else out.lerpColors(cSun, cHi, (g - 0.80) / 0.20);
    },
    (x, y, z, _i, outN) => {
      sphN.set(x - crown.x, (y - crown.y) + fLenBase * 0.6, z - crown.z).normalize();
      outN.normalize().multiplyScalar(0.22).addScaledVector(sphN, 0.78).normalize();
    }
  );
  rawLeaf.dispose();

  const tTris = Math.round(tGeo.attributes.position.count / 3);
  const lTris = Math.round(lGeo.attributes.position.count / 3);
  return { tGeo, lGeo, tTris, lTris, tris: tTris + lTris, foliageKind: 'palm' };
}

/**
 * Builds a high-craft ribbed organic Desert Saguaro Cactus (`cactus-saguaro`) with fluted vertical ribs,
 * organically curved asymmetric arms, and tiny golden desert crown blooms at LOD0 / LOD1 / LOD2.
 */
function buildBotanicalCactusVariant(spec, lodLevel = 0) {
  const seed = Number(spec.seed) || 93107;
  const rand = makeSeededRng(seed);
  const H = Math.max(2.2, Number(spec.targetHeight) || 4.8);
  const spread = spec.branchSpread ?? 1.0;
  const ribs = lodLevel >= 2 ? 6 : lodLevel === 1 ? 8 : 12;
  const hSegs = lodLevel >= 2 ? 4 : lodLevel === 1 ? 6 : 10;
  const armCount = lodLevel >= 2
    ? Math.min(2, Math.max(1, Math.round(spec.leafCountCap ?? 3) - 1))
    : Math.max(1, Math.min(4, Math.round(spec.leafCountCap ?? 3)));

  const pal = spec.palette || { core: 0x2f5e2c, mid: 0x4e8a42, sun: 0x82b858, highlight: 0xf4d87a };
  const cCore = new T.Color(pal.core);
  const cMid = new T.Color(pal.mid);
  const cSun = new T.Color(pal.sun);
  const cHi = new T.Color(pal.highlight);

  const parts = [];
  const mainRBot = H * 0.068;
  const mainRTop = H * 0.078;

  const makeFlutedStem = (rBot, rTop, h, ribCount) => {
    const g = new T.CylinderGeometry(rTop, rBot, h, ribCount * 2, hSegs, false);
    const p = g.attributes.position;
    const cols = new Float32Array(p.count * 3);
    const tmp = new T.Color();
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      const ang = Math.atan2(z, x);
      const rad = Math.hypot(x, z);
      const wave = Math.cos(ang * ribCount); // +1 on rib crest, -1 in rib trough
      if (rad > 0.005) {
        const yT = (y + h * 0.5) / h;
        const topRound = yT > 0.90 ? Math.cos(((yT - 0.90) / 0.10) * Math.PI * 0.45) : 1.0;
        const flute = (1.0 + 0.12 * wave) * Math.max(0.28, topRound);
        p.setX(i, x * flute);
        p.setZ(i, z * flute);
      }
      const shade = T.MathUtils.clamp(wave * 0.5 + 0.5, 0, 1);
      const yFrac = T.MathUtils.clamp((y + h * 0.5) / h, 0, 1);
      if (shade < 0.5) tmp.lerpColors(cCore, cMid, shade * 2.0);
      else tmp.lerpColors(cMid, cSun, (shade - 0.5) * 2.0);
      tmp.multiplyScalar(0.84 + yFrac * 0.24);
      cols[i * 3] = tmp.r; cols[i * 3 + 1] = tmp.g; cols[i * 3 + 2] = tmp.b;
    }
    g.setAttribute('color', new T.BufferAttribute(cols, 3));
    g.computeVertexNormals();
    return g.index ? g.toNonIndexed() : g;
  };

  const colorSimpleGeo = (raw, colA, colB) => {
    const g = raw.index ? raw.toNonIndexed() : raw;
    if (g !== raw) raw.dispose();
    const p = g.attributes.position;
    const cols = new Float32Array(p.count * 3);
    const tmp = new T.Color();
    for (let i = 0; i < p.count; i++) {
      const yT = T.MathUtils.clamp(p.getY(i) / H, 0, 1);
      tmp.lerpColors(colA, colB, yT);
      cols[i * 3] = tmp.r; cols[i * 3 + 1] = tmp.g; cols[i * 3 + 2] = tmp.b;
    }
    g.setAttribute('color', new T.BufferAttribute(cols, 3));
    return g;
  };

  // Main fluted Saguaro trunk + rounded dome crown
  const stem = makeFlutedStem(mainRBot, mainRTop, H * 0.94, ribs);
  stem.translate(0, H * 0.47 - 0.15, 0);
  parts.push(stem);

  const cap = new T.SphereGeometry(mainRTop * 0.96, Math.max(8, ribs), 6);
  cap.scale(1, 0.72, 1);
  cap.translate(0, H * 0.94 - 0.15, 0);
  parts.push(colorSimpleGeo(cap, cMid, cSun));

  // Subtle desert flower crown buds at the apex (LOD0 & LOD1)
  if (lodLevel <= 1) {
    for (let b = 0; b < 4; b++) {
      const ba = (b / 4) * Math.PI * 2 + rand() * 0.5;
      const bud = new T.SphereGeometry(mainRTop * 0.22, 6, 5);
      bud.translate(Math.cos(ba) * mainRTop * 0.42, H * 0.985 - 0.15, Math.sin(ba) * mainRTop * 0.42);
      parts.push(colorSimpleGeo(bud, cHi, cHi));
    }
  }

  // Asymmetric curved Saguaro arms
  const armTubular = lodLevel >= 2 ? 6 : lodLevel === 1 ? 10 : 14;
  const armRadial = lodLevel >= 2 ? 6 : lodLevel === 1 ? 8 : 10;
  for (let a = 0; a < armCount; a++) {
    const az = (a / armCount) * Math.PI * 2 + (rand() - 0.5) * 0.55;
    const dx = Math.cos(az), dz = Math.sin(az);
    const yStart = H * (0.34 + (a / Math.max(1, armCount)) * 0.24 + (rand() - 0.5) * 0.06);
    const reach = H * (0.20 + rand() * 0.08) * spread;
    const upH = H * (0.24 + rand() * 0.14);
    const armR = mainRTop * (0.64 + rand() * 0.12);
    const curve = new T.CatmullRomCurve3([
      new T.Vector3(dx * mainRTop * 0.4, yStart, dz * mainRTop * 0.4),
      new T.Vector3(dx * reach * 0.78, yStart + H * 0.015, dz * reach * 0.78),
      new T.Vector3(dx * reach, yStart + H * 0.095, dz * reach),
      new T.Vector3(dx * reach * 0.96, yStart + upH, dz * reach * 0.96)
    ]);
    const armTube = new T.TubeGeometry(curve, armTubular, armR, armRadial, false);
    parts.push(colorSimpleGeo(armTube, cCore, cSun));
    const armCap = new T.SphereGeometry(armR * 0.96, armRadial, 6);
    armCap.scale(1, 0.78, 1);
    armCap.translate(dx * reach * 0.96, yStart + upH, dz * reach * 0.96);
    parts.push(colorSimpleGeo(armCap, cMid, cSun));
  }

  const tGeo = mergeGeometries(parts, false);
  parts.forEach(p => p.dispose());
  // Cactus is solid fluted geometry (empty leaf geometry)
  const lGeo = new T.BufferGeometry();
  lGeo.setAttribute('position', new T.Float32BufferAttribute([], 3));
  lGeo.setAttribute('normal', new T.Float32BufferAttribute([], 3));
  lGeo.setAttribute('uv', new T.Float32BufferAttribute([], 2));
  lGeo.setAttribute('color', new T.Float32BufferAttribute([], 3));

  const tTris = Math.round(tGeo.attributes.position.count / 3);
  return { tGeo, lGeo, tTris, lTris: 0, tris: tTris, foliageKind: 'cactus' };
}

/**
 * Builds any custom `ez-tree` species at a chosen True-3D LOD tier (`0 = Hero`, `1 = Mid 3D`, `2 = Distant 3D`).
 * Used by Xưởng Cây Cối 3D (`tree-studio.html`) for live tuning & 3-tier LOD visual inspection before Campus rollout.
 */
export function buildEzTreeVariant(spec, lodLevel = 0) {
  if (spec.foliageKind === 'palm' || /palm/i.test(spec.preset || '')) {
    return buildBotanicalPalmVariant(spec, lodLevel);
  }
  if (spec.foliageKind === 'cactus' || /cactus/i.test(spec.preset || '')) {
    return buildBotanicalCactusVariant(spec, lodLevel);
  }
  const isPine = spec.foliageKind === 'pine' || !!spec.pineLush || /pine/i.test(spec.preset || '');
  if (isPine) {
    return buildBotanicalPineVariant(spec, lodLevel);
  }
  if (lodLevel >= 2) {
    return buildLod2SculpturalTree(spec);
  }
  let tunedSpec = spec;
  if (lodLevel === 1) {
    const baseC0 = spec.childrenCap?.[0] ?? 6;
    const baseC1 = spec.childrenCap?.[1] ?? 4;
    const baseL = spec.leafCountCap ?? 18;
    tunedSpec = {
      ...spec,
      leafCountCap: Math.max(7, Math.round(baseL * 0.44)),
      leafSizeMult: (spec.leafSizeMult ?? 1.44) * 1.54,
      sectionsCap: [4, 2, 2, 1],
      segmentsCap: [4, 3, 2, 2],
      childrenCap: [Math.max(5, Math.round(baseC0 * 0.84)), Math.max(3, Math.round(baseC1 * 0.75)), 1]
    };
  }
  const built = buildSpecGeometry(tunedSpec);
  if (!built) return null;
  const tTris = Math.round((built.tGeo.index ? built.tGeo.index.count : built.tGeo.attributes.position.count) / 3);
  const lTris = Math.round((built.lGeo.index ? built.lGeo.index.count : built.lGeo.attributes.position.count) / 3);
  return {
    tGeo: built.tGeo,
    lGeo: built.lGeo,
    tTris,
    lTris,
    tris: tTris + lTris,
    foliageKind: 'broadleaf'
  };
}
