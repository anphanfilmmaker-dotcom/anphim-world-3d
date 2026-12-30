/**
 * studio-amenities.js
 * Shared builder for Xưởng Tiện Ích 3D (`amenity-studio.html`) so every Campus & District
 * amenity / landmark / hillside house renders 1:1 from the real production generators:
 *  - Cối xay gió Sunwind (with live spinning sails!)
 *  - Hồ cá Koi Nhật Bản & cầu gỗ
 *  - Nhà Studio trên đồi (Film Studio Villa & K87K Snow Cabin from `hillside-homes.js`)
 *  - Khu Resort Lagoon Inverse & Bãi biển Resort Tiki Bar (`district-landmarks.js`)
 *  - Đồi Hoa 9KOLOR, Nhà Gỗ Đỉnh Tuyết K87K, Cổng Đá Đỏ F35STORY, Đài Quan Sát (`district-landmarks.js`)
 */
import * as T from 'three';
import { mergeGeometries } from './vendor/BufferGeometryUtils.js';
import { createLandmarks } from './district-landmarks.js';
import { buildHillsideHomes } from './hillside-homes.js';
import { getGhibliCottageMaterials, buildSunwindWindmill } from './sunwind-craft.js';
import { createCozyNature } from './cozy-nature.js';
import { createHqFountain } from './hq-fountain.js';
import { batchStaticGroup } from './batch-static.js';
import { buildEzTreeVariant, EZ_TREE_STUDIO_SPECS } from './ez-tree-hybrid.js';
import { getGhibliBarkMaterial, getGhibliPalmMaterial } from './ghibli-foliage.js';
import { OUTDOOR_AMENITY_IDS, buildRawOutdoorAmenity, createEditableBatch } from './outdoor-amenities.js';
import { VEHICLE_STUDIO_ITEMS, VEHICLE_AMENITY_IDS, buildEditableVehicle } from './vehicle-models.js';
import { applyArchSurfaceTSL } from './tsl-shaders/tsl-architecture.js';

export const AMENITY_STUDIO_GROUPS = [
  {
    id: 'lighting',
    label: '💡 Đèn Chiếu Sáng Ngoài Trời (5)',
    buildings: [
      { id: 'a_lamp_boulevard', tab: '🛣️ Đèn Đại Lộ',    title: 'Đèn Đường Đại Lộ (Campus & Các Quận)' },
      { id: 'a_lamp_park',      tab: '🏮 Đèn Công Viên',  title: 'Đèn Công Viên Cần Cong (Sảnh HQ)' },
      { id: 'a_lamp_bollard',   tab: '🕯️ Đèn Trụ Lối Đi', title: 'Đèn Trụ Lối Đi & Quảng Trường' },
      { id: 'a_lantern_stone',  tab: '⛩️ Đèn Đá Nhật',    title: 'Đèn Đá Toro Nhật Bản (Hồ Cá Koi)' },
      { id: 'a_traffic_light',  tab: '🚦 Đèn Giao Thông', title: 'Cột Đèn Giao Thông Cổng Campus' }
    ]
  },
  {
    id: 'street-furniture',
    label: '🪑 Ghế, Bồn Cây & Tiện Ích Sân (5)',
    buildings: [
      { id: 'a_bench_park',     tab: '🪑 Ghế Công Viên',  title: 'Ghế Băng Gỗ & Gang (Sân & Hồ Koi)' },
      { id: 'a_planter_court',  tab: '🪴 Bồn Cây Sân',    title: 'Bồn Cây Vuông Sân Gạch Campus' },
      { id: 'a_planter_walk',   tab: '🌿 Bồn Hoa Lối Đi', title: 'Bồn Hoa Đá Chữ Nhật Dọc Lối Đi' },
      { id: 'a_gate_pillar',    tab: '🏛️ Trụ Cổng',       title: 'Trụ Cổng Đá AN PHIM Có Đèn Đỉnh' },
      { id: 'a_sign_reserve',   tab: '🪧 Biển Khu Đất',   title: 'Biển Gỗ Khu Dự Trữ & Chỉ Dẫn' }
    ]
  },
  {
    id: 'farm-water',
    label: '⚙️ Cối Xay Gió, Hồ Koi & Đài Phun (3)',
    buildings: [
      { id: 'a_windmill',    tab: '⚙️ Cối Xay Gió',      title: 'Cối Xay Gió Sunwind (Đảo Đông)' },
      { id: 'a_koi_pond',    tab: '🐟 Hồ Cá Koi',        title: 'Hồ Cá Koi Nhật Bản & Cầu Gỗ (Campus)' },
      { id: 'a_hq_fountain', tab: '⛲ Đài Phun Nước HQ', title: 'Đài Phun Nước 3 Thùy Sảnh Đón AN PHIM HQ' }
    ]
  },
  {
    id: 'hillside',
    label: '🏡 Nhà Studio Trên Đồi (2)',
    buildings: [
      { id: 'a_hillside_villa', tab: '🏡 Nhà Đồi Studio', title: 'Nhà Studio Trên Đồi (Film Studio)' },
      { id: 'a_hillside_snow',  tab: '❄️ Cabin Đồi Tuyết', title: 'Cabin Gỗ Trên Đồi Tuyết (K87K)' }
    ]
  },
  {
    id: 'resort',
    label: '🏖️ Khu Resort & Bãi Biển Inverse (2)',
    buildings: [
      { id: 'a_lagoon_club',  tab: '🏖️ Resort Lagoon',  title: 'Khu Resort Hồ Lagoon (Inverse)' },
      { id: 'a_beach_resort', tab: '🌴 Bãi Biển Tiki',  title: 'Bãi Biển Resort & Tiki Bar' }
    ]
  },
  {
    id: 'landmarks',
    label: '🌸 Điểm Nhấn Các Quận (4)',
    buildings: [
      { id: 'a_flower_hill',  tab: '🌸 Đồi Hoa 9KOLOR', title: 'Đồi Hoa 9KOLOR & Chòi Ngắm Cảnh' },
      { id: 'a_alpine_lodge', tab: '🏔️ Lodge Tuyết',    title: 'Nhà Gỗ Đỉnh Tuyết K87K' },
      { id: 'a_rock_arch',    tab: '🏜️ Cổng Đá Đỏ',     title: 'Cổng Đá Đỏ F35STORY' },
      { id: 'a_lookout',      tab: '🔭 Đài Quan Sát',   title: 'Đài Quan Sát Film Studio' }
    ]
  },
  {
    id: 'vehicles',
    label: '🚗 Phương Tiện & Ô Tô (8)',
    buildings: VEHICLE_STUDIO_ITEMS
  }
];

export const AMENITY_BUILDING_IDS = AMENITY_STUDIO_GROUPS.flatMap(g => g.buildings.map(b => b.id));

export function buildEditableAmenity(id, nightUniform = null) {
  if (VEHICLE_AMENITY_IDS.includes(id)) return buildEditableVehicle(id);
  if (OUTDOOR_AMENITY_IDS.includes(id)) return buildRawOutdoorAmenity(id);
  const rawId = String(id || '').replace(/^a_/, '').replace(/_/g, '-');
  if (rawId === 'windmill') return buildWindmillModel(true).root;
  return buildAmenityPreview(rawId, nightUniform).root;
}

export const AMENITY_CATALOG = [
  {
    id: 'windmill',
    group: '⚙️ Nông Trại & Biểu Tượng',
    label: '⚙️ Cối Xay Gió Sunwind',
    zone: 'Đảo Đông (9KOLOR · VistaX)',
    ground: 'grass',
    desc: 'Tháp cối xay gió tường đá vữa kem, mái ngói đỏ đất nung và 4 cánh quạt gỗ quay thực.'
  },
  {
    id: 'koi-pond',
    group: '🐟 Vườn Nhật & Hồ Nước',
    label: '🐟 Hồ Cá Koi & Cầu Gỗ',
    zone: 'Công viên trung tâm Campus AN PHIM',
    ground: 'grass',
    desc: 'Hồ đá xếp âm đất, cầu gỗ vòm đỏ, đèn đá Nhật, lá sen và đàn cá Koi bơi vòng.'
  },
  {
    id: 'hq-fountain',
    group: '🐟 Vườn Nhật & Hồ Nước',
    label: '⛲ Đài Phun Nước Sảnh HQ',
    zone: 'Đảo cỏ sảnh đón AN PHIM HQ',
    ground: 'grass',
    desc: 'Bể đá Travertine 3 thùy hữu cơ, 5 cột nước phun TSL có gợn sóng & hạt nước GPU, 4 đèn trụ đồng và khóm cẩm tú cầu.'
  },
  {
    id: 'hillside-villa',
    group: '🏡 Nhà Studio Trên Đồi',
    label: '🏡 Nhà Studio Trên Đồi',
    zone: 'Quận Film Studio · Sườn đồi Bắc',
    ground: 'grass',
    desc: 'Mẫu nhà studio 2 tầng sườn đồi có ban công, kính lớn và bồn hoa trước cửa.'
  },
  {
    id: 'hillside-snow',
    group: '🏡 Nhà Studio Trên Đồi',
    label: '❄️ Cabin Gỗ Trên Đồi Tuyết',
    zone: 'Quận K87K Winterland',
    ground: 'snow',
    desc: 'Nhà gỗ mái dốc phủ tuyết, hiên lan can gỗ và ống khói đá ấm áp.'
  },
  {
    id: 'lagoon-club',
    group: '🏖️ Khu Resort & Bãi Biển',
    label: '🏖️ Khu Resort Inverse Lagoon',
    zone: 'Quận Inverse · Hồ Lagoon',
    ground: 'sand',
    desc: 'Sàn gỗ nổi trên mặt hồ, chòi nghỉ dưỡng, ghế tắm nắng, dù bãi biển và đèn lồng đêm.'
  },
  {
    id: 'beach-resort',
    group: '🏖️ Khu Resort & Bãi Biển',
    label: '🌴 Bãi Biển Resort & Tiki Bar',
    zone: 'Vịnh Cát Vàng Đông Nam',
    ground: 'sand',
    desc: 'Tiki Bar mái lá, lều cabana, sân bóng chuyền bãi biển, tháp cứu hộ, cầu tàu và hàng dừa.'
  },
  {
    id: 'flower-hill',
    group: '🌸 Điểm Nhấn Các Quận',
    label: '🌸 Đồi Hoa 9KOLOR & Chòi Gỗ',
    zone: 'Quận 9KOLOR Đồi Hoa',
    ground: 'grass',
    desc: 'Đồi hoa dại đa sắc, cầu thang gỗ có tay vịn dẫn lên chòi ngắm cảnh trên đỉnh.'
  },
  {
    id: 'alpine-lodge',
    group: '🌸 Điểm Nhấn Các Quận',
    label: '🏔️ Nhà Gỗ Đỉnh Tuyết K87K',
    zone: 'Đỉnh Núi Tuyết K87K',
    ground: 'snow',
    desc: 'Nhà gỗ Alpine 2 tầng quy mô lớn trên đỉnh núi tuyết với sảnh đón và đèn ấm.'
  },
  {
    id: 'rock-arch',
    group: '🌸 Điểm Nhấn Các Quận',
    label: '🏜️ Cổng Đá Đỏ F35STORY',
    zone: 'Quận Hẻm Núi Đá Đỏ F35STORY',
    ground: 'canyon',
    desc: 'Vòm đá sa thạch đỏ tự nhiên với sàn gỗ quan sát hướng ra biển.'
  },
  {
    id: 'lookout',
    group: '🌸 Điểm Nhấn Các Quận',
    label: '🔭 Đài Quan Sát Film Studio',
    zone: 'Đồi Hollywood · Film Studio',
    ground: 'grass',
    desc: 'Sàn đài quan sát khung gỗ thép nhìn toàn cảnh vịnh và Campus.'
  }
];

function createStudioBatch() {
  const byMat = new Map();
  const push = (m, g) => {
    if (!byMat.has(m)) byMat.set(m, []);
    byMat.get(m).push(g.index ? g.toNonIndexed() : g);
  };
  return {
    box(m, w, h, d, x, y, z, ry = 0) {
      const g = new T.BoxGeometry(w, h, d);
      if (ry) g.rotateY(ry);
      g.translate(x, y + h / 2, z);
      push(m, g);
    },
    cyl(m, rt, rb, h, x, y, z, segs = 12) {
      const g = new T.CylinderGeometry(rt, rb, h, segs);
      g.translate(x, y + h / 2, z);
      push(m, g);
    },
    solid(m, geo, x = 0, y = 0, z = 0, ry = 0) {
      const g = geo.clone();
      if (ry) g.rotateY(ry);
      g.translate(x, y, z);
      push(m, g);
    },
    build(parent) {
      for (const [m, list] of byMat.entries()) {
        if (!list.length) continue;
        const merged = mergeGeometries(list, false);
        list.forEach(g => g.dispose());
        if (!merged) continue;
        const mesh = new T.Mesh(merged, m);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        parent.add(mesh);
      }
    }
  };
}

/**
 * Exact 1:1 production Sunwind / Studio Ghibli Windmill Tower (`sunwind-windmill-rigid` from `client-districts.js`)
 * with real procedural stone masonry, weathered limestone plaster, cedar shingles, teal shutters, flour sacks,
 * X-braced timber balcony, brass weathervane, and animated 4-sail lattice rotor!
 */
function buildWindmillModel(editable = true) {
  const { root: millGroup, staticGroup: millStatic, spinHub } = buildSunwindWindmill();
  millGroup.rotation.y = Math.PI * 0.5; // Face sails toward studio front camera (+Z)
  if (!editable) batchStaticGroup(millStatic);
  return { root: millGroup, update: (dt) => { spinHub.rotation.x += dt * 0.55; } };
}

/**
 * Exact 1:1 production Campus Japanese Koi Pond (`cozy-campus-koi-pond` + 18 sculpted swimming Koi
 * directly from `cozy-nature.js` — 168 stacked natural boulders, arched wooden bridge, 2-tier sculpted lotus,
 * stone lanterns, lakeside sedge reeds, park benches, and optical TSL Koi water!).
 */
function buildKoiPondModel(nightUniform) {
  const tempScene = new T.Scene();
  const flatTerrain = { height: () => 0.92, riverZ: () => 999, riverR: () => 8, courts: [], stairDefs: [] };
  const minimalL = { buildings: [], courts: [], stairs: [], expansion: {} };
  const cozy = createCozyNature(tempScene, flatTerrain, minimalL, null, { editable: true });

  const root = new T.Group();
  root.name = 'studio-real-koi-pond';

  const pondGroup = tempScene.getObjectByName('cozy-campus-koi-pond');
  const koiMesh = tempScene.getObjectByName('cozy-koi-fish');
  if (pondGroup) {
    // Center pond from Campus (0, 0.2, -38.5) to Studio origin (0, 0.32, 0)
    pondGroup.position.set(0, 0.32, 0);
    // Add matching dark submerged lakebed directly underneath water (tagged hqNightShowcase so it doesn't shift partIds!)
    const bedShape = new T.Shape();
    const steps = 64;
    const pondPinch = (a) => 1 - 0.14 * Math.cos(2 * a - 0.30) + 0.09 * Math.sin(3 * a + 0.4) - 0.04 * Math.cos(5 * a);
    for (let i = 0; i <= steps; i++) {
      const a = (i / steps) * Math.PI * 2;
      const p = pondPinch(a);
      const px = Math.cos(a) * 13.4 * p;
      const py = -Math.sin(a) * 7.5 * p;
      if (i === 0) bedShape.moveTo(px, py); else bedShape.lineTo(px, py);
    }
    const bedGeo = new T.ShapeGeometry(bedShape, 48);
    bedGeo.rotateX(-Math.PI / 2);
    const bedMat = new T.MeshStandardNodeMaterial({ color: 0x162e29, roughness: 0.96 });
    const bedMesh = new T.Mesh(bedGeo, bedMat);
    bedMesh.position.y = -0.26;
    bedMesh.userData.hqNightShowcase = true; // Studio-only backdrop: skip partId tagging so Campus & Studio match 1:1!
    pondGroup.add(bedMesh);
    root.add(pondGroup);
  }
  if (koiMesh) {
    // Keep strictly the 18 pond Koi (drop the 20 river Koi at riverZ=999 so Box3 stays exact ~28m x 17m!)
    koiMesh.count = Math.min(18, koiMesh.count);
    koiMesh.userData.hqNightShowcase = true; // Animated InstancedMesh fish: skip partId tagging
    const koiHolder = new T.Group();
    koiHolder.position.set(0, 0.12, 38.5);
    koiHolder.add(koiMesh);
    root.add(koiHolder);
  }

  let t = 0;
  if (cozy?.update) cozy.update(0.01, nightUniform?.value || 0);
  if (koiMesh) {
    koiMesh.instanceMatrix.needsUpdate = true;
    koiMesh.computeBoundingBox();
    koiMesh.computeBoundingSphere();
  }
  return {
    root,
    update: (dt) => {
      t += dt;
      if (cozy?.update) cozy.update(t, nightUniform?.value || 0);
    }
  };
}

function buildHqFountainModel(nightUniform) {
  const f = createHqFountain(null, null, { editable: true, nightUniform });
  let t = 0.65;
  f.tick(t, nightUniform?.value || 0);
  f.group.userData.tickAmenity = (elapsed, nightAmt) => f.tick(elapsed, nightAmt);
  return {
    root: f.group,
    update: (dt) => {
      t += dt;
      f.tick(t, nightUniform?.value || 0);
    }
  };
}

function buildHillsideHouseModel(snow = false) {
  const root = new T.Group();
  const matCache = new Map();
  const mat = (hex) => {
    if (!matCache.has(hex)) matCache.set(hex, new T.MeshStandardNodeMaterial({ color: hex, roughness: 0.78 }));
    return matCache.get(hex);
  };
  const fakeFrame = {
    homes: () => [{ u: 0, v: 0, s: 0, w: 6.4, d: 5.2, side: 1 }],
    road: { elevation: () => 0, heading: () => 0 }
  };
  buildHillsideHomes({
    frame: fakeFrame,
    slot: { id: snow ? 'studio-snow' : 'studio-hill', landscape: snow ? 'snow-mountain' : 'film-set' },
    parent: root,
    batch: createEditableBatch,
    mat,
    editable: true
  });
  // Shift up so foundation sits cleanly on y = 0
  root.position.y = 3.05;
  return { root, update: null };
}

function buildDistrictLandmarkModel(kind) {
  const root = new T.Group();
  const matCache = new Map();
  const mat = (hex, opts = {}) => {
    const key = `${hex}|${opts.roughness ?? 0.82}|${opts.side ?? 0}`;
    if (!matCache.has(key)) matCache.set(key, new T.MeshStandardNodeMaterial({ color: hex, roughness: opts.roughness ?? 0.82, ...opts }));
    return matCache.get(key);
  };
  const M = {
    pole: mat(0x2a333c, { roughness: 0.5 }),
    plaza: mat(0xe9c9a0, { roughness: 0.86 }),
    curb: mat(0xb9bec4, { roughness: 0.84 }),
    glass: applyArchSurfaceTSL(mat(0x286454, { roughness: 0.12, metalness: 0.25 }), 'glass'),
    lampHead: new T.MeshStandardNodeMaterial({ color: 0xfff5d6, emissive: 0xffc66e, emissiveIntensity: 2.0, roughness: 0.2 })
  };
  const lampHead = new T.BoxGeometry(0.34, 0.12, 0.5);
  const plantTrees = (parent, treeKind, _colors, spots) => {
    if (!spots?.length) return;
    const specId = treeKind === 'palm' ? 'palm-coconut' : treeKind === 'snowpine' ? 'pine-snow' : 'oak-a';
    const spec = EZ_TREE_STUDIO_SPECS.find(s => s.id === specId) || EZ_TREE_STUDIO_SPECS[0];
    const built = buildEzTreeVariant(spec, 1);
    if (!built) return;
    const tMat = getGhibliBarkMaterial();
    const lMat = treeKind === 'palm' ? getGhibliPalmMaterial() : new T.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.85 });
    for (const s of spots) {
      const px = Number.isFinite(s.x) ? s.x : (Number.isFinite(s.u) ? s.u : 0);
      const pz = Number.isFinite(s.z) ? s.z : (Number.isFinite(s.v) ? s.v : 0);
      const py = Number.isFinite(s.y) ? s.y : 0;
      const sc = Number.isFinite(s.scale) ? s.scale : (Number.isFinite(s.s) ? s.s : 0.9);
      const g = new T.Group();
      g.position.set(px, py, pz);
      g.scale.setScalar(sc);
      g.rotation.y = (s.r || 0) * Math.PI * 2;
      if (built.tGeo) { const tm = new T.Mesh(built.tGeo.clone(), tMat); tm.userData.isLandmarkTree = true; g.add(tm); }
      if (built.lGeo && built.lGeo.attributes?.position?.count > 0) { const lm = new T.Mesh(built.lGeo.clone(), lMat); lm.userData.isLandmarkTree = true; g.add(lm); }
      parent.add(g);
    }
  };
  const landmarks = createLandmarks({
    batch: createEditableBatch,
    mat,
    M,
    signTexture: () => null,
    plantTrees,
    ground: () => 0,
    circulation: null,
    lampHead,
    editable: true
  });
  // Match physical-topology.json exact dimensions (e.g. flower-hill radius=14, height=5) so Studio & Campus coordinates align 1:1!
  const mark = kind === 'flower-hill'
    ? { kind, at: [0, 0], turn: 0, radius: 14, height: 5 }
    : { kind, at: [0, 0], turn: 0, width: 26, height: 4.5, radius: 11 };
  const accentHex = kind === 'flower-hill' ? 0xd9488f : kind === 'alpine-lodge' ? 0x2f6fb5 : kind === 'rock-arch' ? 0xb5482a : 0x1596a8;
  const built = landmarks.build(
    { id: `studio-${kind}`, landmarks: [mark] },
    { name: 'AN PHIM' },
    { accent: accentHex, tree: kind === 'beach' ? 'palm' : 'round', canopy: [0x4f9c46] },
    mat(accentHex)
  );
  if (built) root.add(built);
  return { root, update: null };
}

export function buildAmenityPreview(id, nightUniform) {
  const aKey = id.startsWith('a_') ? id : ('a_' + id.replace(/-/g, '_'));
  if (OUTDOOR_AMENITY_IDS.includes(aKey)) return { root: buildRawOutdoorAmenity(aKey), update: null };
  if (id === 'windmill') return buildWindmillModel();
  if (id === 'koi-pond') return buildKoiPondModel(nightUniform);
  if (id === 'hq-fountain') return buildHqFountainModel(nightUniform);
  if (id === 'hillside-villa') return buildHillsideHouseModel(false);
  if (id === 'hillside-snow') return buildHillsideHouseModel(true);
  if (id === 'beach-resort') return buildDistrictLandmarkModel('beach');
  return buildDistrictLandmarkModel(id);
}
