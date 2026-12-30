/**
 * outdoor-amenities.js
 * Single Source of Truth for ALL outdoor lighting, benches, planters, gate pillars, traffic lights & signs
 * used across AN PHIM Campus & Client Districts, editable 1:1 in Xưởng Tiện Ích (`building-studio.html?mode=amenities`)
 * and persisted via `buildings_config/a_*.json`!
 */
import * as T from 'three';
import { mergeGeometries } from './vendor/BufferGeometryUtils.js';
import { createAddedStudioPart, applyPartAppearance, applyStudioLightState } from './studio-building-ops.js';
import { applyPartCornerRounding, hasCornerRounding } from './part-corner-round.js';
import { VEHICLE_AMENITY_IDS } from './vehicle-models.js';

export const OUTDOOR_AMENITY_IDS = [
  'a_lamp_boulevard',
  'a_lamp_park',
  'a_lamp_bollard',
  'a_lantern_stone',
  'a_traffic_light',
  'a_bench_park',
  'a_planter_court',
  'a_planter_walk',
  'a_gate_pillar',
  'a_sign_reserve'
];

export const LARGE_AMENITY_IDS = [
  'a_windmill',
  'a_koi_pond',
  'a_hq_fountain',
  'a_hillside_villa',
  'a_hillside_snow',
  'a_lagoon_club',
  'a_beach_resort',
  'a_flower_hill',
  'a_alpine_lodge',
  'a_rock_arch',
  'a_lookout'
];

export const ALL_AMENITY_IDS = [...OUTDOOR_AMENITY_IDS, ...LARGE_AMENITY_IDS, ...VEHICLE_AMENITY_IDS];

export const LANDMARK_KIND_TO_AMENITY_ID = Object.freeze({
  'lagoon-club': 'a_lagoon_club',
  'beach': 'a_beach_resort',
  'flower-hill': 'a_flower_hill',
  'alpine-lodge': 'a_alpine_lodge',
  'rock-arch': 'a_rock_arch',
  'lookout': 'a_lookout'
});

// Runtime registry populated by main.js Step 1 (`buildings_config/a_*.json`)
const _savedConfigs = {};
const _protoCache = new Map();
let _studioLightsSink = null;
let _getNightFactor = () => 0;

export function bindOutdoorStudioLightsSink(targetArray, getNightFactorFn = () => 0) {
  _studioLightsSink = Array.isArray(targetArray) ? targetArray : null;
  _getNightFactor = typeof getNightFactorFn === 'function' ? getNightFactorFn : () => 0;
}

export function setOutdoorAmenityConfigs(configMap) {
  if (!configMap || typeof configMap !== 'object') return;
  for (const id of ALL_AMENITY_IDS) {
    if (configMap[id] && configMap[id].version >= 3) {
      _savedConfigs[id] = configMap[id];
    }
  }
  _protoCache.clear();
}

export function getOutdoorAmenityConfig(id) {
  return _savedConfigs[id] || null;
}

export function hasSavedAmenityConfig(id) {
  return Boolean(_savedConfigs[id] && _savedConfigs[id].version >= 3);
}

/**
 * Unmerged editable geometry builder (drop-in replacement for `batch()`) used identically by BOTH
 * Xưởng Tiện Ích 3D and live Campus builders BEFORE applying saved JSON configs, so every single
 * wall/pillar/roof/railing/umbrella is individually selectable in Studio and gets identical `partId`s!
 */
export function createEditableBatch() {
  const items = [];
  return {
    box(material, w, h, d, x = 0, y = 0, z = 0, ry = 0) {
      const m = new T.Mesh(new T.BoxGeometry(w, h, d), material);
      m.position.set(x, y + h * 0.5, z);
      if (ry) m.rotation.y = ry;
      m.castShadow = m.receiveShadow = true;
      items.push(m);
      return m;
    },
    cyl(material, rt, rb, h, x = 0, y = 0, z = 0, segs = 12) {
      const m = new T.Mesh(new T.CylinderGeometry(rt, rb, h, segs), material);
      m.position.set(x, y + h * 0.5, z);
      m.castShadow = m.receiveShadow = true;
      items.push(m);
      return m;
    },
    disc(material, r, x = 0, y = 0, z = 0, segs = 16) {
      const m = new T.Mesh(new T.CircleGeometry(r, segs).rotateX(-Math.PI / 2), material);
      m.position.set(x, y, z);
      m.receiveShadow = true;
      items.push(m);
      return m;
    },
    solid(material, geo, x = 0, y = 0, z = 0, ry = 0) {
      const g = geo.clone();
      const m = new T.Mesh(g, material);
      m.position.set(x, y, z);
      if (ry) m.rotation.y = ry;
      m.castShadow = m.receiveShadow = true;
      items.push(m);
      return m;
    },
    build(parent, opts = {}) {
      for (const m of items) {
        if (opts?.studioPassThrough) m.userData.studioPassThrough = true;
        if (opts?.noShadow) { m.castShadow = false; m.receiveShadow = false; }
        parent.add(m);
      }
      return items;
    }
  };
}

function makeMat(hex, roughness = 0.72, metalness = 0.08, extras = {}) {
  const m = new T.MeshStandardNodeMaterial({ color: hex, roughness, metalness, ...extras });
  return m;
}

function makeGlowMat(hex = 0xfff4d6, emissive = 0xffcf78, intensity = 1.6) {
  const m = new T.MeshStandardNodeMaterial({
    color: hex,
    emissive,
    emissiveIntensity: intensity,
    roughness: 0.22,
    metalness: 0.05
  });
  m.userData.nightLamp = true;
  return m;
}

function addPart(parent, geo, mat, x, y, z, { rx = 0, ry = 0, rz = 0, name = '', nightLamp = false, castShadow = true } = {}) {
  const mesh = new T.Mesh(geo, mat);
  mesh.position.set(x, y, z);
  if (rx || ry || rz) mesh.rotation.set(rx, ry, rz);
  if (name) mesh.name = name;
  mesh.castShadow = castShadow;
  mesh.receiveShadow = true;
  if (nightLamp) {
    mesh.userData.nightLamp = true;
    mesh.userData.noBatch = true;
  }
  parent.add(mesh);
  return mesh;
}

/**
 * Raw editable builders (y = 0 sits cleanly on ground; front faces +Z).
 * Every sub-part is an individual mesh so Xưởng Tiện Ích can select, move, scale, recolor, round or delete it!
 */
export function buildRawOutdoorAmenity(id) {
  const g = new T.Group();
  g.name = id;

  const darkIron   = makeMat(0x232b34, 0.42, 0.72);
  const slateMetal = makeMat(0x3a4654, 0.46, 0.62);
  const warmWood   = makeMat(0xb6743d, 0.78, 0.04);
  const darkWood   = makeMat(0x7c4b28, 0.82, 0.04);
  const creamStone = makeMat(0xe5dcc9, 0.86, 0.02);
  const lightStone = makeMat(0xc8c2b5, 0.88, 0.02);
  const accentOrg  = makeMat(0xed8038, 0.68, 0.08);
  const soilMat    = makeMat(0x554332, 0.96, 0.0);
  const leafDark   = makeMat(0x3f843b, 0.88, 0.0);
  const leafBright = makeMat(0x5da446, 0.86, 0.0);
  const lampGlow   = makeGlowMat(0xfff6dd, 0xffcc70, 1.8);

  switch (id) {
    // 1. Đèn Đường Đại Lộ (Campus Boulevard Ring + ALL Client District Roads!)
    case 'a_lamp_boulevard': {
      addPart(g, new T.CylinderGeometry(0.14, 0.20, 0.24, 12), darkIron, 0, 0.12, 0, { name: 'Chân đế gang' });
      addPart(g, new T.CylinderGeometry(0.085, 0.115, 0.55, 12), darkIron, 0, 0.50, 0, { name: 'Cổ đế trụ' });
      addPart(g, new T.CylinderGeometry(0.055, 0.075, 3.65, 12), darkIron, 0, 2.55, 0, { name: 'Thân cột đèn' });
      // Tapered modern cantilever arm reaching forward (+Z)
      addPart(g, new T.BoxGeometry(0.09, 0.09, 1.18), darkIron, 0, 4.34, 0.54, { name: 'Cần vươn đèn' });
      addPart(g, new T.BoxGeometry(0.06, 0.06, 0.52), slateMetal, 0, 4.10, 0.22, { rx: -0.62, name: 'Thanh giằng cần' });
      // Sleek architectural luminaire housing + downward warm LED diffuser
      addPart(g, new T.BoxGeometry(0.32, 0.10, 0.56), slateMetal, 0, 4.38, 1.04, { name: 'Chao đèn trên' });
      addPart(g, new T.BoxGeometry(0.24, 0.06, 0.44), lampGlow, 0, 4.31, 1.04, { name: 'Bóng LED ấm', nightLamp: true, castShadow: false });
      break;
    }

    // 2. Đèn Công Viên HQ (HQ Gate & Inner Park Promenades — classic curved crook + warm globe!)
    case 'a_lamp_park': {
      addPart(g, new T.CylinderGeometry(0.15, 0.22, 0.26, 12), darkIron, 0, 0.13, 0, { name: 'Đế cột công viên' });
      addPart(g, new T.CylinderGeometry(0.09, 0.12, 0.52, 12), darkIron, 0, 0.50, 0, { name: 'Bầu chân cột' });
      addPart(g, new T.CylinderGeometry(0.05, 0.07, 2.75, 12), darkIron, 0, 2.12, 0, { name: 'Thân trụ đứng' });
      // Decorative ring collar + arched neck
      addPart(g, new T.TorusGeometry(0.10, 0.025, 8, 16).rotateX(Math.PI / 2), slateMetal, 0, 3.45, 0, { name: 'Vòng cổ trụ' });
      addPart(g, new T.CylinderGeometry(0.04, 0.045, 0.52, 10), darkIron, 0, 3.66, 0.18, { rx: 0.72, name: 'Cần cong đèn' });
      // Classic domed cap + warm hanging glass globe
      addPart(g, new T.ConeGeometry(0.24, 0.14, 14), darkIron, 0, 3.82, 0.36, { name: 'Chụp mái đèn' });
      addPart(g, new T.SphereGeometry(0.18, 14, 10), lampGlow, 0, 3.62, 0.36, { name: 'Bóng cầu vàng', nightLamp: true, castShadow: false });
      break;
    }

    // 3. Đèn Trụ Lối Đi & Quảng Trường (Walkway Bollard / Courtyard Lamp)
    case 'a_lamp_bollard': {
      addPart(g, new T.CylinderGeometry(0.12, 0.15, 0.14, 12), darkIron, 0, 0.07, 0, { name: 'Chân đế trụ' });
      addPart(g, new T.CylinderGeometry(0.055, 0.068, 1.32, 12), slateMetal, 0, 0.80, 0, { name: 'Thân đèn trụ' });
      addPart(g, new T.CylinderGeometry(0.105, 0.105, 0.28, 12), lampGlow, 0, 1.58, 0, { name: 'Chụp đèn sáng', nightLamp: true, castShadow: false });
      addPart(g, new T.ConeGeometry(0.18, 0.10, 12), darkIron, 0, 1.76, 0, { name: 'Nắp chóp đèn' });
      break;
    }

    // 4. Đèn Đá Nhật Bản (Hồ Cá Koi Toro Lantern)
    case 'a_lantern_stone': {
      addPart(g, new T.CylinderGeometry(0.38, 0.46, 0.20, 14), lightStone, 0, 0.10, 0, { name: 'Đế đá bát giác' });
      addPart(g, new T.CylinderGeometry(0.18, 0.24, 0.72, 14), creamStone, 0, 0.56, 0, { name: 'Trụ đá đứng' });
      addPart(g, new T.CylinderGeometry(0.40, 0.26, 0.14, 14), lightStone, 0, 0.99, 0, { name: 'Khay đỡ lồng' });
      addPart(g, new T.CylinderGeometry(0.21, 0.21, 0.42, 12), lampGlow, 0, 1.27, 0, { name: 'Lồng đèn ấm', nightLamp: true, castShadow: false });
      addPart(g, new T.ConeGeometry(0.62, 0.26, 14), lightStone, 0, 1.60, 0, { name: 'Mái nón đá' });
      addPart(g, new T.SphereGeometry(0.085, 12, 8), creamStone, 0, 1.77, 0, { name: 'Núm chóp đá' });
      break;
    }

    // 5. Đèn Giao Thông (Campus Main Ring Gateways)
    case 'a_traffic_light': {
      addPart(g, new T.CylinderGeometry(0.18, 0.24, 0.30, 12), darkIron, 0, 0.15, 0, { name: 'Đế cột giao thông' });
      addPart(g, new T.CylinderGeometry(0.08, 0.11, 4.35, 12), darkIron, 0, 2.45, 0, { name: 'Trụ đứng thép' });
      addPart(g, new T.BoxGeometry(0.36, 0.96, 0.28), slateMetal, 0, 4.10, 0.18, { name: 'Hộp đèn 3 màu' });
      addPart(g, new T.SphereGeometry(0.095, 10, 8), makeGlowMat(0xf87171, 0xef4444, 1.5), 0, 4.38, 0.31, { name: 'Đèn đỏ', castShadow: false });
      addPart(g, new T.SphereGeometry(0.095, 10, 8), makeGlowMat(0xfbbf24, 0xf59e0b, 1.3), 0, 4.10, 0.31, { name: 'Đèn vàng', castShadow: false });
      addPart(g, new T.SphereGeometry(0.095, 10, 8), makeGlowMat(0x34d399, 0x10b981, 1.8), 0, 3.82, 0.31, { name: 'Đèn xanh', castShadow: false });
      break;
    }

    // 6. Ghế Công Viên (Dùng thống nhất cho Sân Gạch + Ven Hồ Cá Koi + Công Viên Campus!)
    case 'a_bench_park': {
      // 3 warm timber seat slats + 2 slightly tilted backrest slats
      addPart(g, new T.BoxGeometry(1.75, 0.06, 0.15), warmWood, 0, 0.45,  0.14, { name: 'Nan ghế trước' });
      addPart(g, new T.BoxGeometry(1.75, 0.06, 0.15), warmWood, 0, 0.45, -0.02, { name: 'Nan ghế giữa' });
      addPart(g, new T.BoxGeometry(1.75, 0.06, 0.14), warmWood, 0, 0.45, -0.17, { name: 'Nan ghế sau' });
      addPart(g, new T.BoxGeometry(1.75, 0.14, 0.055), warmWood, 0, 0.67, -0.24, { rx: -0.16, name: 'Tựa lưng dưới' });
      addPart(g, new T.BoxGeometry(1.75, 0.14, 0.055), warmWood, 0, 0.85, -0.27, { rx: -0.16, name: 'Tựa lưng trên' });
      // Cast-iron legs + armrests
      addPart(g, new T.BoxGeometry(0.08, 0.44, 0.46), darkIron, -0.72, 0.22, -0.02, { name: 'Chân gang trái' });
      addPart(g, new T.BoxGeometry(0.08, 0.44, 0.46), darkIron,  0.72, 0.22, -0.02, { name: 'Chân gang phải' });
      addPart(g, new T.BoxGeometry(0.06, 0.48, 0.07), darkIron, -0.72, 0.68, -0.24, { rx: -0.16, name: 'Khung tựa trái' });
      addPart(g, new T.BoxGeometry(0.06, 0.48, 0.07), darkIron,  0.72, 0.68, -0.24, { rx: -0.16, name: 'Khung tựa phải' });
      addPart(g, new T.BoxGeometry(0.07, 0.05, 0.42), darkWood, -0.72, 0.62,  0.00, { name: 'Tay vịn trái' });
      addPart(g, new T.BoxGeometry(0.07, 0.05, 0.42), darkWood,  0.72, 0.62,  0.00, { name: 'Tay vịn phải' });
      break;
    }

    // 7. Bồn Cây Sân Gạch (Square Courtyard Stone Planter)
    case 'a_planter_court': {
      addPart(g, new T.BoxGeometry(1.18, 0.42, 1.18), creamStone, 0, 0.21, 0, { name: 'Thân bồn đá vuông' });
      addPart(g, new T.BoxGeometry(1.26, 0.07, 1.26), lightStone, 0, 0.43, 0, { name: 'Viền miệng bồn' });
      addPart(g, new T.BoxGeometry(0.98, 0.06, 0.98), soilMat, 0, 0.44, 0, { name: 'Lớp đất trồng' });
      addPart(g, new T.IcosahedronGeometry(0.48, 1), leafDark, 0, 0.80, 0, { name: 'Tán bụi chính' });
      addPart(g, new T.IcosahedronGeometry(0.30, 1), leafBright, 0.26, 0.64, 0.20, { name: 'Tán bụi phụ' });
      break;
    }

    // 8. Bồn Hoa Lối Đi (Rectangular Walkway Stone Planter)
    case 'a_planter_walk': {
      addPart(g, new T.BoxGeometry(1.36, 0.40, 0.60), creamStone, 0, 0.20, 0, { name: 'Thân bồn dài' });
      addPart(g, new T.BoxGeometry(1.44, 0.06, 0.68), lightStone, 0, 0.41, 0, { name: 'Viền đá trên' });
      addPart(g, new T.BoxGeometry(1.20, 0.06, 0.46), soilMat, 0, 0.42, 0, { name: 'Đất trồng hoa' });
      addPart(g, new T.IcosahedronGeometry(0.30, 1), leafDark, -0.32, 0.64, 0, { name: 'Bụi lá trái' });
      addPart(g, new T.IcosahedronGeometry(0.34, 1), leafBright, 0.04, 0.68, 0.02, { name: 'Bụi lá giữa' });
      addPart(g, new T.IcosahedronGeometry(0.28, 1), leafDark, 0.36, 0.62, -0.02, { name: 'Bụi lá phải' });
      break;
    }

    // 9. Trụ Cổng Campus AN PHIM (Stone Gate Pillar + Orange Accent + Top Lantern)
    case 'a_gate_pillar': {
      addPart(g, new T.BoxGeometry(1.18, 0.30, 1.18), lightStone, 0, 0.15, 0, { name: 'Đế trụ đá' });
      addPart(g, new T.BoxGeometry(0.86, 2.10, 0.86), creamStone, 0, 1.35, 0, { name: 'Thân trụ chính' });
      addPart(g, new T.BoxGeometry(0.90, 0.28, 0.90), accentOrg, 0, 1.18, 0, { name: 'Đai cam AN PHIM' });
      addPart(g, new T.BoxGeometry(1.12, 0.20, 1.12), lightStone, 0, 2.50, 0, { name: 'Mũ đỉnh trụ' });
      addPart(g, new T.BoxGeometry(0.42, 0.42, 0.42), lampGlow, 0, 2.81, 0, { name: 'Đèn hộp đỉnh trụ', nightLamp: true, castShadow: false });
      break;
    }

    // 10. Biển Khu Đất Dự Trữ NEW CLIENT (4.6m Rustic 2-Post 3-Plank Cedar Signboard + Stone Footings — 1:1 with Reserve Parcels!)
    case 'a_sign_reserve': {
      // 2 weathered stone footings grounding the signboard cleanly into terrain
      addPart(g, new T.BoxGeometry(0.68, 0.72, 0.68), lightStone, -1.28, 0.36, 0, { name: 'Đế đá cột trái' });
      addPart(g, new T.BoxGeometry(0.68, 0.72, 0.68), lightStone,  1.28, 0.36, 0, { name: 'Đế đá cột phải' });
      // 2 sturdy carved timber posts + decorative caps
      addPart(g, new T.BoxGeometry(0.28, 4.10, 0.28), darkWood, -1.28, 2.38, 0, { name: 'Trụ gỗ trái' });
      addPart(g, new T.BoxGeometry(0.28, 4.10, 0.28), darkWood,  1.28, 2.38, 0, { name: 'Trụ gỗ phải' });
      addPart(g, new T.BoxGeometry(0.38, 0.14, 0.38), creamStone, -1.28, 4.50, 0, { name: 'Mũ trụ trái' });
      addPart(g, new T.BoxGeometry(0.38, 0.14, 0.38), creamStone,  1.28, 4.50, 0, { name: 'Mũ trụ phải' });
      // 3 wide rustic cedar sign planks (upper / middle / lower — matching the 3-line NEW CLIENT layout!)
      addPart(g, new T.BoxGeometry(3.45, 0.68, 0.16), warmWood, 0, 3.68, 0, { rz:  0.025, name: 'Bảng gỗ trên (Lô)' });
      addPart(g, new T.BoxGeometry(3.62, 0.78, 0.18), warmWood, 0, 2.86, 0, { name: 'Bảng gỗ giữa (NEW CLIENT)' });
      addPart(g, new T.BoxGeometry(3.38, 0.64, 0.16), warmWood, 0, 2.04, 0, { rz: -0.020, name: 'Bảng gỗ dưới (Ghi chú)' });
      // Top wooden crossbeam & iron corner straps
      addPart(g, new T.BoxGeometry(3.25, 0.16, 0.20), darkWood, 0, 4.24, 0, { name: 'Xà ngang đỉnh biển' });
      addPart(g, new T.BoxGeometry(0.34, 0.18, 0.34), darkIron, -1.28, 0.78, 0, { name: 'Đai sắt chân trái' });
      addPart(g, new T.BoxGeometry(0.34, 0.18, 0.34), darkIron,  1.28, 0.78, 0, { name: 'Đai sắt chân phải' });
      break;
    }

    default:
      addPart(g, new T.BoxGeometry(1, 1, 1), creamStone, 0, 0.5, 0, { name: 'Khối mặc định' });
  }

  // Deterministic partId tagging matching building-studio.html & main.js!
  let idx = 0;
  g.traverse(c => {
    if (c.isMesh) c.userData.partId = `${id}_part_${idx++}`;
  });
  return g;
}

/**
 * Applies saved Xưởng Tiện Ích JSON config (`buildings_config/a_*.json`) onto a freshly built amenity group.
 */
export function applyOutdoorAmenityConfig(group, config) {
  if (!config || config.version < 3) return group;
  const meshMap = new Map();
  group.traverse(c => {
    if (c.isMesh && c.userData.partId) meshMap.set(c.userData.partId, c);
  });

  if (Array.isArray(config.addedParts) && config.addedParts.length) {
    for (const ap of config.addedParts) {
      const added = createAddedStudioPart(ap, meshMap, { nightFactor: 0.0, buildingRoot: group });
      if (added) {
        group.add(added);
        if (added.userData?.partId) meshMap.set(added.userData.partId, added);
      }
    }
  }

  if (Array.isArray(config.deletedPartIds) && config.deletedPartIds.length) {
    const toRemove = [];
    group.traverse(c => {
      if (c.isMesh && config.deletedPartIds.includes(c.userData.partId)) toRemove.push(c);
    });
    for (const c of toRemove) if (c.parent) c.parent.remove(c);
  }

  if (Array.isArray(config.modifiedParts) && config.modifiedParts.length) {
    for (const p of config.modifiedParts) {
      if (!p.partId) continue;
      const mesh = meshMap.get(p.partId);
      if (!mesh || !mesh.isMesh) continue;
      if (p.position) mesh.position.set(p.position.x, p.position.y, p.position.z);
      if (p.scale) mesh.scale.set(p.scale.x, p.scale.y, p.scale.z);
      if (p.rotation) mesh.rotation.set(p.rotation.x, p.rotation.y, p.rotation.z);
      if (p.visible !== undefined) mesh.visible = p.visible;
      if (p.cornerRadii && hasCornerRounding(p.cornerRadii)) {
        applyPartCornerRounding(mesh, p.cornerRadii);
      }
      if (p.color || p.materialPreset || p.materialScale != null || p.materialRotation != null) {
        applyPartAppearance(mesh, {
          color: p.color || null,
          materialPreset: p.materialPreset || null,
          materialScale: p.materialScale ?? null,
          materialRotation: p.materialRotation ?? null,
          buildingRoot: group
        });
      }
      mesh.updateMatrix();
    }
  }
  group.updateMatrixWorld(true);
  return group;
}

/**
 * Registers any built-in or Studio-added `isStudioLight` meshes inside `root` with the live Campus
 * day-night controller (`campusStudioLights`) and syncs their current day/night state immediately.
 */
export function registerOutdoorStudioLights(root, { castPointLight = true } = {}) {
  if (!root || typeof root.traverse !== 'function') return 0;
  const allowPt = castPointLight && !globalThis.__ANPHIM_MOBILE__;
  const nf = _getNightFactor();
  let count = 0;
  root.traverse(c => {
    if (!c.isMesh || !c.userData?.isStudioLight || !c.userData?.studioLight) return;
    c.userData.noBatch = true;
    c.userData.noDedup = true;
    c.userData.nightLamp = true;
    if (c.material && !Array.isArray(c.material)) {
      c.material.userData = { ...(c.material.userData || {}), noDedup: true, dynamicMaterial: true, isStudioLightMat: true };
    }
    if (!allowPt) c.userData.studioLight.castRadius = 0;
    applyStudioLightState(c, nf);
    if (_studioLightsSink && !_studioLightsSink.includes(c)) {
      _studioLightsSink.push(c);
    }
    count++;
  });
  return count;
}

/**
 * Tags deterministic `partId`s matching `building-studio.html:tagBuildingParts` and applies any saved
 * `buildings_config/<amenityId>.json` (deleted/modified/added parts, corner rounding, PBR materials,
 * texture UV scale/rotation, and live night-synced Studio Lights) onto any large amenity or landmark group!
 */
export function applySavedAmenityConfig(group, amenityId, { castPointLight = true, skipPredicate = null } = {}) {
  const cfg = _savedConfigs[amenityId];
  if (!group || !cfg || cfg.version < 3) return false;

  let counter = 0;
  group.traverse(c => {
    if (!c.isMesh || c.isInstancedMesh) return;
    if (c.userData?.hqNightShowcase || c.userData?.isLandmarkTree) return;
    if (skipPredicate && skipPredicate(c)) return;
    if (!c.userData.partId) c.userData.partId = `${amenityId}_part_${counter++}`;
  });

  applyOutdoorAmenityConfig(group, cfg);
  ensureAmenityLocalUvMaterials(group);
  registerOutdoorStudioLights(group, { castPointLight });
  return true;
}

const _localUvMatCache = new Map();
function ensureAmenityLocalUvMaterials(root) {
  if (!root || typeof root.traverse !== 'function') return;
  root.traverse(o => {
    if (!o.isMesh || !o.material || Array.isArray(o.material)) return;
    const m = o.material;
    if (!m.userData?.archSurfaceApplied || m.userData.archUvLocal > 0.5) return;
    let localMat = _localUvMatCache.get(m.uuid);
    if (!localMat) {
      localMat = m.clone();
      localMat.userData = { ...(m.userData || {}), archUvLocal: 1.0, isCachedStudioMat: true, isSharedArchPalette: false };
      _localUvMatCache.set(m.uuid, localMat);
    }
    o.material = localMat;
  });
}

/**
 * Returns a cached configured prototype group for an outdoor amenity (`id`).
 * Clone it via `cloneOutdoorAmenity(id)` when placing instances in Campus or Districts!
 */
export function getConfiguredOutdoorAmenity(id) {
  if (_protoCache.has(id)) return _protoCache.get(id);
  const g = buildRawOutdoorAmenity(id);
  const cfg = _savedConfigs[id];
  if (cfg) applyOutdoorAmenityConfig(g, cfg);
  // Lock directional PBR textures (wood grain, plaster, burlap, travertine) to each prop's local rotation!
  ensureAmenityLocalUvMaterials(g);
  _protoCache.set(id, g);
  return g;
}

const _sharedStudioLampMats = new Map();
export function cloneOutdoorAmenity(id, { castPointLight = true } = {}) {
  const allowPt = castPointLight && !globalThis.__ANPHIM_MOBILE__;
  const proto = getConfiguredOutdoorAmenity(id);
  const clone = proto.clone(true);
  clone.userData = {
    ...(clone.userData || {}),
    selectableGroup: true,
    amenityId: id,
    isProp: true,
    assetType: id
  };
  const nf = _getNightFactor();
  // Preserve `userData.nightLamp`, `noBatch`, and share lamp bulb materials across identical fixtures to slash unique materials & pipelines!
  clone.traverse(c => {
    if (!c.isMesh) return;
    if (c.userData?.isStudioLight && c.userData?.studioLight) {
      c.userData = {
        ...c.userData,
        studioLight: { ...c.userData.studioLight },
        noBatch: true,
        nightLamp: true
      };
      if (c.material && !Array.isArray(c.material)) {
        const sl = c.userData.studioLight;
        const mKey = `${sl.color || '#ffe4b5'}|${sl.intensity ?? 1.8}|${sl.nightOnly !== false ? 1 : 0}|${c.material.type}`;
        let sharedM = _sharedStudioLampMats.get(mKey);
        if (!sharedM) {
          sharedM = c.material.clone();
          sharedM.userData = { ...(sharedM.userData || {}), noDedup: true, dynamicMaterial: true, isStudioLightMat: true };
          _sharedStudioLampMats.set(mKey, sharedM);
        }
        c.material = sharedM;
      }
      const childLight = c.children.find(ch => ch.isPointLight) || null;
      if (allowPt) {
        c.userData.fixturePointLight = childLight;
      } else {
        if (childLight) c.remove(childLight);
        c.userData.fixturePointLight = null;
        c.userData.studioLight.castRadius = 0;
      }
      applyStudioLightState(c, nf);
      if (_studioLightsSink) _studioLightsSink.push(c);
    } else if (c.material?.userData?.nightLamp) {
      c.userData.nightLamp = true;
      c.userData.noBatch = true;
    }
  });
  return clone;
}

/**
 * Bakes a configured outdoor amenity (with all Xưởng Tiện Ích color/scale/edit changes applied!)
 * into a single vertex-colored BufferGeometry for ultra-fast merged rendering (`court-furniture.js` / `campus-greenery.js`).
 */
export function bakeOutdoorAmenityVertexColorGeo(id, { omitGlow = false, scale = 1 } = {}) {
  const proto = getConfiguredOutdoorAmenity(id);
  proto.updateMatrixWorld(true);
  const parts = [];
  const tmpColor = new T.Color();
  proto.traverse(c => {
    if (!c.isMesh || !c.visible || !c.geometry) return;
    const isGlow = !!(c.userData?.nightLamp || c.material?.userData?.nightLamp);
    if (omitGlow && isGlow) return;
    let geo = c.geometry.index ? c.geometry.toNonIndexed() : c.geometry.clone();
    geo.applyMatrix4(c.matrixWorld);
    if (scale !== 1) geo.scale(scale, scale, scale);
    const count = geo.attributes.position.count;
    const colArr = new Float32Array(count * 3);
    const mat = Array.isArray(c.material) ? c.material[0] : c.material;
    tmpColor.copy(mat?.color || new T.Color(0xffffff));
    const gain = isGlow ? 1.35 : 1.0;
    for (let i = 0; i < count; i++) {
      colArr[i * 3] = tmpColor.r * gain;
      colArr[i * 3 + 1] = tmpColor.g * gain;
      colArr[i * 3 + 2] = tmpColor.b * gain;
    }
    geo.setAttribute('color', new T.BufferAttribute(colArr, 3));
    if (geo.attributes.uv) geo.deleteAttribute('uv');
    geo.computeVertexNormals();
    parts.push(geo);
  });
  if (!parts.length) return new T.BoxGeometry(0.1, 0.1, 0.1);
  const merged = mergeGeometries(parts, false);
  parts.forEach(p => p.dispose());
  return merged;
}
