/**
 * studio-building-groups.js
 * Smart architectural component-group recognition and unified group pivot helpers
 * for Xưởng Tòa Nhà 3D (`building-studio.html`).
 *
 * Groups meshes cleanly WITHOUT modifying geometry order or `partId` indices,
 * keeping 100% backward compatibility with `buildings_config/*.json` and Campus `main.js`.
 */
import * as THREE from 'three';

const TOGGLE_GROUP_META = {
  hq: {
    canopy:   { icon: '🟧', label: 'Mái Đón Sảnh Chữ U' },
    solar:    { icon: '☀️', label: 'Cụm Pin Mặt Trời Mái' },
    fins:     { icon: '🪵', label: 'Cụm Lam Đứng Cam' },
    shoulder: { icon: '📐', label: 'Khối Vai Dốc Tầng 3' }
  },
  bank: {
    portico:       { icon: '🏛️', label: 'Cổng Sảnh 4 Cột & Mái Đón' },
    sign:          { icon: '💳', label: 'Bảng Hiệu 3D BANK' },
    atm:           { icon: '🏧', label: 'Trạm Kiosk ATM Góc' },
    patio:         { icon: '☕', label: 'Bàn Cà Phê & Dù Ngoài Trời' },
    bushes:        { icon: '🌲', label: 'Cụm Cây Tiểu Cảnh' },
    roofEquipment: { icon: '☀️', label: 'Pin Mặt Trời & HVAC Nóc' },
    executiveWing: { icon: '🏢', label: 'Khối Văn Phòng Phụ' }
  },
  oracle: {
    canopy:        { icon: '🟧', label: 'Cổng Sảnh Đón & Mái Cam' },
    oracleSign:    { icon: '🔴', label: 'Bộ Chữ 3D ORACLE' },
    ribbonWindows: { icon: '🪟', label: 'Dải Cửa Sổ Băng Ngang' },
    trees:         { icon: '🌿', label: 'Hàng Rào Cây Bụi & Đèn' },
    orangeRoof:    { icon: '🟠', label: 'Diềm & Sàn Mái Cam' },
    penthouse:     { icon: '🏭', label: 'Penthouse Kỹ Thuật & HVAC' },
    roofEquipment: { icon: '☀️', label: 'Pin Mặt Trời & Sân Mái' }
  },
  telegram: {
    dish:            { icon: '📡', label: 'Cụm Chảo Parabol Khổng Lồ' },
    portal:          { icon: '🚪', label: 'Vòm Kính Cam Lối Vào' },
    roofEquipment:   { icon: '🏛️', label: 'Tháp Tròn Đế Chảo Mái' },
    controlBuilding: { icon: '🏢', label: 'Khối Thân Đài & Chữ Nổi' }
  },
  vault: {
    blastDoor: { icon: '🔐', label: 'Cửa Kính Bảo Mật Hầm' },
    sign:      { icon: '🏷️', label: 'Bảng Hiệu KHO DỰ TRỮ' }
  },
  hermes: {
    glassDome:  { icon: '🔮', label: 'Mái Vòm Kính Nghiên Cứu' },
    roboticArm: { icon: '🦾', label: 'Cánh Tay Robot 3 Khớp' },
    sensorDish: { icon: '🛰️', label: 'Chảo Cảm Biến Viễn Thám' },
    portal:     { icon: '🚪', label: 'Cổng Đón Sảnh & Mái Cam' },
    sign:       { icon: '🏷️', label: 'Bảng Hiệu HERMES LAB' }
  },
  database: {
    supabaseLogo:  { icon: '⚡', label: 'Logo 3D Supabase Lục Bảo' },
    portal:        { icon: '🏛️', label: 'Cổng Đón Sảnh & Bậc Thềm' },
    curtainWall:   { icon: '🪟', label: 'Vách Kính Tràn Viền & Nan' },
    bollards:      { icon: '🛡️', label: 'Cột An Ninh & Bồn Cây' },
    roofEquipment: { icon: '❄️', label: 'Cụm HVAC & Pin Nóc' }
  }
};

function findAncestorToggleKey(mesh) {
  for (let cur = mesh; cur; cur = cur.parent) {
    if (cur.userData?.toggleKey) return cur.userData.toggleKey;
  }
  return null;
}

function isHiddenTemplateMesh(mesh) {
  for (let cur = mesh; cur; cur = cur.parent) {
    if (cur.name === 'hq-f1-hollow' || cur.name === 'hq-night-showcase' || cur.name === 'hq-entrance-doors') return true;
  }
  // Ignore HQ's 4 permanently hidden legacy stairs that stay invisible for partId preservation
  if (mesh.userData?.noBatch && mesh.visible === false && !findAncestorToggleKey(mesh) && !mesh.userData?.hqNightHideSolid) {
    return true;
  }
  return false;
}

function isAnPhimLogoMesh(mesh) {
  for (let cur = mesh; cur; cur = cur.parent) {
    if (cur.name === 'hq-anphim-3d-logo' || cur.userData?.isAnPhimLogo) return true;
  }
  return false;
}

function getMeshLocalBox(mesh, buildingInv) {
  mesh.updateWorldMatrix(true, false);
  if (!mesh.geometry) return null;
  if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
  const bb = mesh.geometry.boundingBox.clone();
  const mat = buildingInv.clone().multiply(mesh.matrixWorld);
  bb.applyMatrix4(mat);
  return bb;
}

function isBushMesh(mesh) {
  if (!mesh?.geometry) return false;
  const gType = mesh.geometry.type || '';
  if (gType === 'IcosahedronGeometry' || gType === 'DodecahedronGeometry') return true;
  if (mesh.material?.userData?.isGhibliFoliage || mesh.userData?.isShrubHedge) return true;
  // Detect merged bush geometry from getArchBushGeo (no type name, vertex color or ghibli canopy material)
  const matName = String(mesh.material?.name || '').toLowerCase();
  if (matName.includes('canopy') || matName.includes('foliage') || matName.includes('leaf')) return true;
  if (mesh.material?.isMeshStandardNodeMaterial && mesh.geometry.getAttribute?.('color')) return true;
  return false;
}

function isGlassLike(mesh) {
  if (mesh.userData?.glazedShell || mesh.userData?.windowPane) return true;
  const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
  if (!mat) return false;
  return !!(mat.transparent && (mat.opacity === undefined || mat.opacity < 0.92));
}

function isSignLike(mesh) {
  const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
  if (!mat) return false;
  if (mat.map && mat.map.isCanvasTexture) return true;
  return false;
}

/**
 * Classifies an untagged mesh on HQ into an intuitive architectural cluster
 * using building-local coordinates (before Studio turntable centering).
 */
function classifyHqMesh(mesh, bb) {
  const c = bb.getCenter(new THREE.Vector3());
  const sz = bb.getSize(new THREE.Vector3());
  const minY = bb.min.y;
  const maxY = bb.max.y;

  // 1. Entrance door glass & metal columns right under/behind canopy
  if (c.z >= 8.9 && c.x >= -5.2 && c.x <= 4.0 && maxY <= 4.9 && minY >= 0.3) {
    return { id: 'canopy', icon: '🟧', label: 'Mái Đón Sảnh Chữ U', toggleKey: 'canopy' };
  }

  // 2. Vertical Iron Ladder connecting T1 Balcony (y=5.55) to T2 Terrace (y=7.30)
  if (c.x >= 1.35 && c.x <= 2.10 && c.z >= 5.30 && c.z <= 6.20 && minY >= 5.4 && maxY <= 8.5) {
    return { id: 'hq_railings', icon: '🛡️', label: 'Lan Can Kính & Thang Sắt' };
  }

  // 3. Planters & Potted Trees on terraces (bushes, pots, planter boxes)
  if (isBushMesh(mesh)) {
    return { id: 'hq_planters', icon: '🌿', label: 'Bồn Cây & Chậu Xanh Sân Thượng' };
  }
  if (mesh.geometry?.type === 'CylinderGeometry') {
    // Cafe table pedestal/top on T2 South terrace (x~9.15, z~4.2, y~7.3..8.2)
    if (c.x >= 8.2 && c.x <= 10.1 && c.z >= 3.2 && c.z <= 5.2 && minY >= 7.2 && maxY <= 8.4) {
      return { id: 'hq_cafe_t2', icon: '☕', label: 'Bộ Bàn Café Sân Thượng T2' };
    }
    // Bollard lights along T2/T3 terrace edges
    if (sz.x <= 0.22 && sz.z <= 0.22 && maxY <= 14.2 && minY >= 7.2) {
      return { id: 'hq_planters', icon: '🌿', label: 'Bồn Cây & Chậu Xanh Sân Thượng' };
    }
    return { id: 'hq_planters', icon: '🌿', label: 'Bồn Cây & Chậu Xanh Sân Thượng' };
  }

  // 4. Tier-3 Sky Balcony overhang slab & 2 corner support pillars (part of Shoulder)
  if (c.x >= 2.6 && c.x <= 6.7 && minY >= 12.9 && maxY <= 17.9) {
    // Check if it's the overhang roof or rear pillars
    if (minY >= 17.3 || (sz.y >= 4.0 && sz.x <= 0.35 && sz.z <= 0.35 && c.x >= 6.0)) {
      return { id: 'shoulder', icon: '📐', label: 'Khối Vai Dốc & Mái Tầng 3', toggleKey: 'shoulder' };
    }
    // Sliding glass balcony door on T3 (x ~ 2.75..3.05, z ~ -1.7..1.7)
    if (c.x <= 3.15 && c.z >= -1.75 && c.z <= 1.75 && maxY <= 16.45) {
      return { id: 'hq_balcony_doors', icon: '🚪', label: 'Cửa Kính Trượt Ban Công' };
    }
    // T3 CEO Sofa Lounge (z ~ -6.2..-3.2, y ~ 13.05..14.3)
    if (c.z >= -6.3 && c.z <= -3.2 && maxY <= 14.35 && c.x >= 3.1 && c.x <= 5.6) {
      return { id: 'hq_lounge_t3', icon: '🛋️', label: 'Sofa Ban Công CEO Tầng 3' };
    }
    // T3 Planter boxes near edges
    if (maxY <= 13.8 && ((c.x >= 5.2 && c.z <= -6.0) || (c.z <= -8.8 && c.x >= 3.0))) {
      return { id: 'hq_planters', icon: '🌿', label: 'Bồn Cây & Chậu Xanh Sân Thượng' };
    }
    // T3 Glass railings along right (x~6.38) or rear (z~-9.96)
    if ((c.x >= 6.20 || c.z <= -9.80) && maxY <= 14.35) {
      return { id: 'hq_railings', icon: '🛡️', label: 'Lan Can Kính & Thang Sắt' };
    }
  }

  // 5. Tier-2 Wide Rooftop Terrace (y ~ 7.30..10.60, x >= 6.30)
  if (minY >= 7.22 && maxY <= 10.65 && c.x >= 6.25) {
    // T2 Sliding door (x ~ 6.35..6.65, z ~ -1.7..1.7)
    if (c.x <= 6.72 && c.z >= -1.75 && c.z <= 1.75) {
      return { id: 'hq_balcony_doors', icon: '🚪', label: 'Cửa Kính Trượt Ban Công' };
    }
    // T2 Pergola Wood Louvers + Sofa Lounge (North zone: z in [-8.5..-2.3], x in [6.8..11.4])
    if (c.z >= -8.6 && c.z <= -2.2 && c.x >= 6.8 && c.x <= 11.4 && sz.z < 10.0) {
      // Planter along x~11.25 excluded -> planter group
      if (c.x >= 10.8 && maxY <= 8.0 && sz.x <= 0.9) {
        return { id: 'hq_planters', icon: '🌿', label: 'Bồn Cây & Chậu Xanh Sân Thượng' };
      }
      return { id: 'hq_pergola', icon: '🪵', label: 'Giàn Pergola & Sofa Tầng 2' };
    }
    // T2 Cafe Table + 4 chairs (South zone: z in [2.6..5.8], x in [7.7..10.6], y <= 8.4)
    if (c.z >= 2.8 && c.z <= 5.6 && c.x >= 7.7 && c.x <= 10.6 && maxY <= 8.4 && sz.z < 4.0) {
      return { id: 'hq_cafe_t2', icon: '☕', label: 'Bộ Bàn Café Sân Thượng T2' };
    }
    // T2 Planter boxes
    if (maxY <= 8.05 && ((c.x >= 10.75 && c.x <= 11.75 && sz.x <= 0.9) || (c.z <= -8.8 && sz.z <= 0.9))) {
      return { id: 'hq_planters', icon: '🌿', label: 'Bồn Cây & Chậu Xanh Sân Thượng' };
    }
    // T2 Glass Railings along perimeter
    if (maxY <= 8.65 && (c.x >= 11.72 || c.z >= 6.90 || c.z <= -9.82)) {
      return { id: 'hq_railings', icon: '🛡️', label: 'Lan Can Kính & Thang Sắt' };
    }
  }

  // 6. T2 Front edge glass railings (z ~ 7.08 or x ~ 1.72, y ~ 7.3..8.5)
  if (minY >= 7.22 && maxY <= 8.65 && (c.z >= 6.95 || (c.x >= 1.60 && c.x <= 1.85 && c.z >= 4.65))) {
    return { id: 'hq_railings', icon: '🛡️', label: 'Lan Can Kính & Thang Sắt' };
  }

  // 7. T1 Balcony glass railings & planter (y ~ 5.50..6.70, x <= 1.75, z >= 7.0 or x <= -11.0)
  if (minY >= 5.45 && maxY <= 6.75) {
    if (c.x <= -10.3 && c.z >= 6.3 && c.z <= 7.5 && maxY <= 6.2) {
      return { id: 'hq_planters', icon: '🌿', label: 'Bồn Cây & Chậu Xanh Sân Thượng' };
    }
    if (c.z >= 7.72 || c.x <= -12.35 || (c.x >= 1.50 && c.x <= 1.75 && c.z >= 7.0)) {
      return { id: 'hq_railings', icon: '🛡️', label: 'Lan Can Kính & Thang Sắt' };
    }
  }

  // 8. Slanted Glass Tower & Upper Mullions (y >= 5.5 && x <= 3.1)
  if (maxY >= 13.0 || (minY >= 5.50 && c.x <= 3.1 && c.z <= 2.45)) {
    return { id: 'hq_tower', icon: '🏢', label: 'Tháp Kính Nghiêng & Khung' };
  }

  // 9. Floor 2 Shoulder & Right Stepped Terrace Body (y >= 3.6 && maxY <= 13.2)
  if (minY >= 5.40 && maxY <= 13.2) {
    return { id: 'hq_mid_body', icon: '🧱', label: 'Khối Tầng 2 & Sàn Sân Thượng' };
  }

  // 10. Ground Plinth & Floor 1 Podium
  return { id: 'hq_podium', icon: '🏛️', label: 'Khối Đế Tầng 1 & Nền Móng' };
}

/**
 * Classifies untagged meshes on Vault (`reserve`) into clear architectural clusters.
 */
function classifyVaultMesh(mesh, bb) {
  const c = bb.getCenter(new THREE.Vector3());
  const minY = bb.min.y;
  const maxY = bb.max.y;
  const gType = mesh.geometry?.type || '';

  // Round orange metro emblem discs high on front arch
  if (gType === 'CylinderGeometry' && c.z >= 3.8 && minY >= 3.0) {
    return { id: 'vault_emblem', icon: '🟠', label: 'Biểu Tượng Tròn Metro' };
  }
  // Barrel glass arch + curved steel ribs + LED strips (above podiumH ~ 0.38)
  if (gType === 'TubeGeometry' || (isGlassLike(mesh) && maxY >= 2.2) || (minY >= 0.40 && maxY >= 2.0)) {
    return { id: 'vault_canopy', icon: '🔮', label: 'Mái Vòm Kính & Khung Thép' };
  }
  // Left & Right Escalators (below ground / sloped stairs)
  if (minY < 0.05 && Math.abs(c.x) >= 1.1 && c.z >= -1.4 && c.z <= 3.6) {
    return { id: 'vault_escalators', icon: '🪜', label: 'Cặp Thang Cuốn & Lan Can' };
  }
  return { id: 'vault_base', icon: '🏛️', label: 'Bệ Đá & Kết Cấu Hầm' };
}

/**
 * Classifies untagged meshes on small Campus buildings (documents, drive, google) & AI Team (officeBuilding).
 */
function classifyStandardBuildingMesh(mesh, bb, buildingBox, buildingType) {
  const c = bb.getCenter(new THREE.Vector3());
  const sz = bb.getSize(new THREE.Vector3());
  const minY = bb.min.y;
  const maxY = bb.max.y;
  const bMaxY = buildingBox.max.y;
  const bMaxZ = buildingBox.max.z;

  // 1. Building Sign
  if (isSignLike(mesh)) {
    return { id: 'std_sign', icon: '🏷️', label: 'Bảng Hiệu Tòa Nhà' };
  }
  // 2. Entrance Bushes & Planters
  if (isBushMesh(mesh)) {
    return { id: 'std_landscape', icon: '🌿', label: 'Bồn Cây & Bụi Xanh' };
  }
  // Front twin planter boxes next to entrance
  if (c.z >= bMaxZ - 1.35 && maxY <= 1.35 && sz.x <= 1.2 && sz.z <= 1.2 && Math.abs(c.x) >= 1.0) {
    return { id: 'std_landscape', icon: '🌿', label: 'Bồn Cây & Bụi Xanh' };
  }
  // 3. Entrance Canopy, Pillars & Entry Step (front edge)
  if (c.z >= bMaxZ - 1.35 && maxY <= 3.3 && Math.abs(c.x) <= 2.4) {
    return { id: 'std_entrance', icon: '🟧', label: 'Mái Hiên Lối Vào & Cột Cổng' };
  }
  // 4. Rooftop equipment / Penthouse / HVAC / Solar / Garden (top ~25% of building)
  const roofThreshold = buildingType === 'ai' ? 6.50 : Math.max(2.0, bMaxY - Math.min(2.4, (bMaxY - buildingBox.min.y) * 0.28));
  if (minY >= roofThreshold - 0.05) {
    return { id: 'std_roof', icon: '❄️', label: 'Thiết Bị Mái, Tum & Sân Thượng' };
  }
  // 5. Glass Windows & Curtain Frames
  if (isGlassLike(mesh)) {
    return { id: 'std_windows', icon: '🪟', label: 'Hệ Cửa Sổ & Vách Kính' };
  }
  // 6. Main Structure & Plinth
  return { id: 'std_body', icon: '🏛️', label: 'Khối Thân Chính & Đế Nền' };
}

/**
 * Analyzes `buildingGroup` and returns an ordered array of architectural component groups:
 *   [{ id, icon, label, toggleKey: string|null, isCustom?: boolean, isAdded?: boolean, meshes: Mesh[] }]
 */
export function detectBuildingGroups(buildingGroup, buildingType, customGroups = []) {
  if (!buildingGroup) return [];
  buildingGroup.updateWorldMatrix(true, false);
  const buildingInv = buildingGroup.matrixWorld.clone().invert();

  // Collect visible/editable meshes & compute building-local overall bounding box
  const allMeshes = [];
  const buildingBox = new THREE.Box3();
  const meshBoxes = new Map();

  buildingGroup.traverse(c => {
    if (!c.isMesh || !c.userData?.partId) return;
    if (isHiddenTemplateMesh(c)) return;
    const bb = getMeshLocalBox(c, buildingInv);
    if (!bb || bb.isEmpty()) return;
    allMeshes.push(c);
    meshBoxes.set(c, bb);
    if (!c.userData.isAddedPart) buildingBox.union(bb);
  });

  if (buildingBox.isEmpty() && allMeshes.length > 0) {
    allMeshes.forEach(m => buildingBox.union(meshBoxes.get(m)));
  }

  // Map user-created custom groups first (takes precedence over auto-clusters)
  const customOwner = new Map();
  const validCustomGroups = [];
  (customGroups || []).forEach(cg => {
    const members = (cg.partIds || [])
      .map(pid => allMeshes.find(m => m.userData.partId === pid))
      .filter(Boolean);
    if (members.length > 0) {
      validCustomGroups.push({
        id: cg.id,
        icon: '🔗',
        label: cg.label,
        toggleKey: null,
        isCustom: true,
        meshes: members
      });
      members.forEach(m => customOwner.set(m, cg.id));
    }
  });

  const groupMap = new Map();
  const ensureGroup = (id, icon, label, toggleKey = null, extra = {}) => {
    if (!groupMap.has(id)) {
      groupMap.set(id, { id, icon, label, toggleKey, meshes: [], ...extra });
    }
    return groupMap.get(id);
  };

  const metaForBld = TOGGLE_GROUP_META[buildingType] || {};

  allMeshes.forEach(mesh => {
    if (customOwner.has(mesh)) return;

    // 0. User-added architectural night lights (dedicated top group for Night Edition tuning!)
    if (mesh.userData.isStudioLight) {
      ensureGroup('studio_lights', '💡', 'Hệ Thống Đèn Kiến Trúc (Ban Đêm)', null, { isLightGroup: true }).meshes.push(mesh);
      return;
    }

    // 0b. User-added / duplicated / mirrored geometric parts
    if (mesh.userData.isAddedPart) {
      ensureGroup('studio_added', '➕', 'Chi Tiết Mới Thêm / Nhân Bản', null, { isAdded: true }).meshes.push(mesh);
      return;
    }

    // 1. HQ AN PHIM 3D Logo separated cleanly from Shoulder so sếp can move/resize/hide Logo independently!
    if (buildingType === 'hq' && isAnPhimLogoMesh(mesh)) {
      ensureGroup('hq_logo', '🎬', 'Logo Nổi 3D AN PHIM', null).meshes.push(mesh);
      return;
    }

    // 2. Explicit `toggleKey` clusters from architecture.js
    const tKey = findAncestorToggleKey(mesh);
    if (tKey) {
      const info = metaForBld[tKey] || { icon: '🧩', label: tKey };
      ensureGroup(`toggle_${tKey}`, info.icon, info.label, tKey).meshes.push(mesh);
      return;
    }

    // 3. Smart semantic & spatial clusters for untagged parts
    const bb = meshBoxes.get(mesh);
    let cls;
    if (buildingType === 'hq') {
      cls = classifyHqMesh(mesh, bb);
    } else if (buildingType === 'vault') {
      cls = classifyVaultMesh(mesh, bb);
    } else {
      cls = classifyStandardBuildingMesh(mesh, bb, buildingBox, buildingType);
    }
    const gid = cls.toggleKey ? `toggle_${cls.toggleKey}` : cls.id;
    ensureGroup(gid, cls.icon, cls.label, cls.toggleKey || null).meshes.push(mesh);
  });

  // Order nicely: Custom groups -> Toggle / Hero accent groups -> Secondary structural groups -> Added parts
  const priorityOrder = [
    'studio_lights',
    'toggle_canopy', 'hq_logo', 'toggle_shoulder', 'toggle_solar', 'toggle_fins',
    'toggle_portico', 'toggle_sign', 'toggle_oracleSign', 'toggle_supabaseLogo',
    'toggle_dish', 'toggle_glassDome', 'toggle_roboticArm', 'toggle_sensorDish',
    'toggle_portal', 'toggle_blastDoor', 'toggle_atm', 'toggle_patio',
    'hq_pergola', 'hq_cafe_t2', 'hq_lounge_t3', 'hq_balcony_doors', 'hq_railings', 'hq_planters',
    'vault_emblem', 'vault_canopy', 'vault_escalators',
    'std_entrance', 'std_sign', 'std_roof', 'std_landscape',
    'toggle_ribbonWindows', 'toggle_curtainWall', 'toggle_orangeRoof', 'toggle_penthouse',
    'toggle_roofEquipment', 'toggle_trees', 'toggle_bushes', 'toggle_bollards', 'toggle_executiveWing',
    'toggle_controlBuilding',
    'hq_tower', 'hq_mid_body', 'hq_podium', 'vault_base', 'std_windows', 'std_body',
    'studio_added'
  ];

  const autoGroups = Array.from(groupMap.values()).sort((a, b) => {
    const ia = priorityOrder.indexOf(a.id);
    const ib = priorityOrder.indexOf(b.id);
    if (ia !== -1 && ib !== -1) return ia - ib;
    if (ia !== -1) return -1;
    if (ib !== -1) return 1;
    return b.meshes.length - a.meshes.length;
  });

  return [...validCustomGroups, ...autoGroups];
}

/**
 * Finds the architectural group containing `mesh`.
 */
export function findGroupForMesh(mesh, groups) {
  if (!mesh || !Array.isArray(groups)) return null;
  return groups.find(g => g.meshes.includes(mesh)) || null;
}

/**
 * Computes the world-space Bounding Box and Anchor Point for a collection of meshes.
 */
export function computeGroupBoundsAndAnchor(meshes, anchor = 'bottom') {
  const box = new THREE.Box3();
  const valid = (meshes || []).filter(m => m && m.isMesh);
  valid.forEach(m => {
    m.updateWorldMatrix(true, false);
    box.expandByObject(m);
  });
  if (box.isEmpty()) {
    return { box, anchorPos: new THREE.Vector3(), center: new THREE.Vector3(), size: new THREE.Vector3() };
  }
  const center = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  const anchorPos = center.clone();
  if (anchor === 'bottom') anchorPos.y = box.min.y;
  else if (anchor === 'left') anchorPos.x = box.min.x;
  else if (anchor === 'right') anchorPos.x = box.max.x;
  else if (anchor === 'front') anchorPos.z = box.max.z;
  else if (anchor === 'back') anchorPos.z = box.min.z;
  return { box, anchorPos, center, size };
}
