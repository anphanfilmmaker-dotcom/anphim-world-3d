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
import { getGhibliCottageMaterials } from './sunwind-craft.js';
import { createCozyNature } from './cozy-nature.js';
import { batchStaticGroup } from './batch-static.js';
import { buildEzTreeVariant, EZ_TREE_STUDIO_SPECS } from './ez-tree-hybrid.js';
import { getGhibliBarkMaterial, getGhibliPalmMaterial } from './ghibli-foliage.js';
import { OUTDOOR_AMENITY_IDS, buildRawOutdoorAmenity } from './outdoor-amenities.js';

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
    label: '⚙️ Cối Xay Gió & Hồ Cá Koi (2)',
    buildings: [
      { id: 'a_windmill', tab: '⚙️ Cối Xay Gió', title: 'Cối Xay Gió Sunwind (Đảo Đông)' },
      { id: 'a_koi_pond', tab: '🐟 Hồ Cá Koi',   title: 'Hồ Cá Koi Nhật Bản & Cầu Gỗ (Campus)' }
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
  }
];

export const AMENITY_BUILDING_IDS = AMENITY_STUDIO_GROUPS.flatMap(g => g.buildings.map(b => b.id));

export function buildEditableAmenity(id, nightUniform = null) {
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
function buildWindmillModel(editable = false) {
  const cm = getGhibliCottageMaterials();
  const canvasSailMat = new T.MeshStandardNodeMaterial({ color: 0xf4ecda, roughness: 0.86, side: T.DoubleSide });
  const ironMat = new T.MeshStandardNodeMaterial({ color: 0x3a3e44, roughness: 0.55, metalness: 0.55 });
  const brassMat = new T.MeshStandardNodeMaterial({ color: 0xd8b25a, roughness: 0.38, metalness: 0.65 });
  const darkWindowGlass = new T.MeshStandardNodeMaterial({ color: 0x26323a, roughness: 0.22, metalness: 0.18 });

  const millGroup = new T.Group();
  millGroup.name = 'sunwind-windmill-rigid';
  millGroup.rotation.y = Math.PI * 0.5; // Face sails toward studio front camera (+Z)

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

  // 3. Flush tilted Sunwind windows with 2x3 dark walnut mullions & deep teal shutters
  const wallSlope = Math.atan2(2.04 - 1.64, 5.24);
  const addMillWindow = (ang, wy) => {
    const wallR = 2.04 - ((wy - 2.26) / 5.24) * 0.40;
    const winMount = new T.Group();
    winMount.position.set(Math.cos(ang) * (wallR - 0.02), wy, Math.sin(ang) * (wallR - 0.02));
    winMount.rotation.y = -ang + Math.PI / 2;
    const winG = new T.Group();
    winG.rotation.x = -wallSlope;
    winMount.add(winG);
    const wPart = (material, w, h, d, lx, ly, lz, ry = 0) => {
      const m = new T.Mesh(new T.BoxGeometry(w, h, d).rotateY(ry), material);
      m.position.set(lx, ly, lz);
      m.castShadow = m.receiveShadow = true;
      winG.add(m);
    };
    wPart(darkWindowGlass, 0.80, 1.06, 0.14, 0, 0, -0.02);
    wPart(cm.cedarBeam, 0.88, 0.08, 0.18, 0, 0.54, 0.01);
    wPart(cm.cedarBeam, 0.88, 0.08, 0.18, 0, -0.54, 0.01);
    wPart(cm.cedarBeam, 0.08, 1.12, 0.18, -0.41, 0, 0.01);
    wPart(cm.cedarBeam, 0.08, 1.12, 0.18, 0.41, 0, 0.01);
    wPart(cm.cedarBeam, 0.045, 1.04, 0.17, 0, 0, 0.015);
    wPart(cm.cedarBeam, 0.80, 0.045, 0.17, 0, 0.18, 0.015);
    wPart(cm.cedarBeam, 0.80, 0.045, 0.17, 0, -0.18, 0.015);
    wPart(cm.stoneQuoin, 1.02, 0.13, 0.28, 0, -0.61, 0.04);
    wPart(cm.stoneQuoin, 0.98, 0.11, 0.22, 0, 0.61, 0.02);
    for (const s of [-1, 1]) {
      wPart(cm.tealShutter, 0.34, 1.08, 0.07, s * 0.62, 0, -0.02, -s * 0.24);
    }
    millStatic.add(winMount);
  };
  for (const ang of [0.95, -0.95, 2.35]) addMillWindow(ang, 3.18);
  for (const ang of [0.55, -0.55, 2.65]) addMillWindow(ang, 6.22);

  // 4. Stone bench with 3 tied canvas flour sacks beside the doorway
  mAdd(cm.stoneQuoin, new T.BoxGeometry(1.55, 0.58, 0.72).rotateY(0.55), 1.55, 0.29, -1.55);
  for (const off of [-0.42, 0.0, 0.42]) {
    const sx = 1.55 + Math.cos(0.55) * off, sz = -1.55 - Math.sin(0.55) * off;
    mAdd(canvasSailMat, new T.SphereGeometry(0.27, 10, 8).scale(0.95, 1.32, 0.95), sx, 0.86, sz);
    mAdd(cm.cedarBeam, new T.TorusGeometry(0.11, 0.025, 6, 10).rotateX(Math.PI / 2), sx, 1.16, sz);
  }

  // 5. Rigid wrap-around rustic wooden balcony with 14 corbels, 14 posts & X-braced railing
  const balY = 4.68, balR = 2.48;
  mAdd(cm.cedarBeam, new T.CylinderGeometry(balR + 0.08, balR, 0.26, 28), 0, balY, 0);
  mAdd(cm.cedarBeam, new T.TorusGeometry(balR - 0.02, 0.07, 8, 32).rotateX(Math.PI / 2), 0, balY + 0.98, 0);
  mAdd(cm.cedarBeam, new T.TorusGeometry(balR - 0.02, 0.055, 8, 32).rotateX(Math.PI / 2), 0, balY + 0.18, 0);
  const postN = 14;
  for (let i = 0; i < postN; i++) {
    const a0 = (i / postN) * Math.PI * 2;
    const a1 = ((i + 1) / postN) * Math.PI * 2;
    const aMid = (a0 + a1) * 0.5;
    mAdd(cm.cedarBeam, new T.BoxGeometry(1.18, 0.16, 0.16).rotateZ(0.68).rotateY(-a0), Math.cos(a0) * 1.94, balY - 0.42, Math.sin(a0) * 1.94);
    mAdd(cm.cedarBeam, new T.BoxGeometry(0.11, 0.98, 0.11).rotateY(-a0), Math.cos(a0) * (balR - 0.02), balY + 0.50, Math.sin(a0) * (balR - 0.02));
    const chord = 2 * (balR - 0.03) * Math.sin(Math.PI / postN);
    const diagLen = Math.hypot(chord, 0.78);
    const diagAng = Math.atan2(0.78, chord);
    const midR = (balR - 0.03) * Math.cos(Math.PI / postN);
    for (const s of [-1, 1]) {
      mAdd(cm.cedarBeam, new T.BoxGeometry(diagLen, 0.06, 0.055).rotateZ(s * diagAng).rotateY(-aMid + Math.PI / 2), Math.cos(aMid) * midR, balY + 0.58, Math.sin(aMid) * midR);
    }
  }

  // 6. Solid cedar-shingle cupola dome roof + soffit + 16 rafters + brass weathervane
  const domePts = [];
  for (let i = 0; i <= 12; i++) {
    const t = i / 12;
    domePts.push(new T.Vector2(2.28 * Math.pow(1 - t, 0.72), 2.15 * Math.sin(t * Math.PI * 0.5)));
  }
  mAdd(cm.cedarShingles, new T.LatheGeometry(domePts, 28), 0, 7.38, 0);
  mAdd(cm.cedarBeam, new T.CylinderGeometry(2.26, 2.26, 0.16, 28), 0, 7.36, 0);
  mAdd(cm.cedarBeam, new T.TorusGeometry(2.26, 0.09, 8, 28).rotateX(Math.PI / 2), 0, 7.38, 0);
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    mAdd(cm.cedarBeam, new T.BoxGeometry(0.95, 0.16, 0.15).rotateY(-a), Math.cos(a) * 1.82, 7.22, Math.sin(a) * 1.82);
  }
  mAdd(ironMat, new T.CylinderGeometry(0.04, 0.07, 0.95, 8), 0, 9.85, 0);
  mAdd(brassMat, new T.BoxGeometry(0.05, 0.08, 0.92), 0, 10.18, 0);
  mAdd(brassMat, new T.ConeGeometry(0.14, 0.30, 4).rotateX(Math.PI / 2), 0, 10.18, 0.45);

  // 7. Extended horizontal cedar windshaft + animated 4-sail lattice rotor
  const shaftTipX = -3.05, hubY = 7.28;
  mAdd(cm.cedarBeam, new T.CylinderGeometry(0.28, 0.40, 2.30, 14).rotateZ(Math.PI / 2), -1.96, hubY, 0);
  mAdd(ironMat, new T.CylinderGeometry(0.36, 0.36, 0.24, 14).rotateZ(Math.PI / 2), shaftTipX + 0.16, hubY, 0);
  if (!editable) batchStaticGroup(millStatic);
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
  const cozy = createCozyNature(tempScene, flatTerrain, minimalL, null, null);

  const root = new T.Group();
  root.name = 'studio-real-koi-pond';

  const pondGroup = tempScene.getObjectByName('cozy-campus-koi-pond');
  const koiMesh = tempScene.getObjectByName('cozy-koi-fish');
  if (pondGroup) {
    // Center pond from Campus (0, 0.2, -38.5) to Studio origin (0, 0.32, 0)
    pondGroup.position.set(0, 0.32, 0);
    // Add matching dark submerged lakebed directly underneath water so studio platform never shows through clear TSL water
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
    pondGroup.add(bedMesh);
    root.add(pondGroup);
  }
  if (koiMesh) {
    // Keep strictly the 18 pond Koi (drop the 20 river Koi at riverZ=999 so Box3 stays exact ~28m x 17m!)
    koiMesh.count = Math.min(18, koiMesh.count);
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
    batch: createStudioBatch,
    mat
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
    glass: mat(0x286454, { roughness: 0.12, metalness: 0.25 }),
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
      if (built.tGeo) g.add(new T.Mesh(built.tGeo.clone(), tMat));
      if (built.lGeo && built.lGeo.attributes?.position?.count > 0) g.add(new T.Mesh(built.lGeo.clone(), lMat));
      parent.add(g);
    }
  };
  const landmarks = createLandmarks({
    batch: createStudioBatch,
    mat,
    M,
    signTexture: () => null,
    plantTrees,
    ground: () => 0,
    circulation: null,
    lampHead
  });
  const mark = { kind, at: [0, 0], turn: 0, width: 26, height: 4.5, radius: 11 };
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
  if (id === 'hillside-villa') return buildHillsideHouseModel(false);
  if (id === 'hillside-snow') return buildHillsideHouseModel(true);
  if (id === 'beach-resort') return buildDistrictLandmarkModel('beach');
  return buildDistrictLandmarkModel(id);
}
