import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const PACKS_DIR = path.join(ROOT, 'models', 'packs');
const OUT_FILE = path.join(ROOT, 'catalog-extra.json');

// 6 pack đã được bóc tách chi tiết thành 146 model trong catalogData gốc
const ALREADY_EXTRACTED_FILES = new Set([
  'korean_bakery.glb',
  'city_props_collection_volume_1.glb',
  'neighbourhood_city_modular_lowpoly.glb',
  'neighbourhood_city_modular_lowpoly (1).glb',
  'free_lowpoly_city_props_pack__by_maha.glb',
  'lowpoly_city_street_pack_buildings_stylized.glb',
  'road_modular.glb',
]);

// Các thư mục trong V2 bị trùng y hệt thư mục gốc
const SKIP_REL_PREFIXES = [
  'V2/kenney_city-kit-commercial_2.1/',
  'V2/kenney_city-kit-industrial_2.0/',
  'V2/kenney_mini-characters/',
];

const PACK_META = {
  'kenney_car-kit':                 { name: 'Kenney Car Kit (Xe cộ)',             icon: '🚗', color: '#7c3aed', defaultCat: 'vehicle', frontRotY: 0 },
  'kenney_toy-car-kit':             { name: 'Kenney Toy Car & Track',             icon: '🏎️', color: '#9333ea', defaultCat: 'vehicle', frontRotY: 0 },
  'kenney_city-kit-commercial_2.1': { name: 'Kenney City Commercial (Cao ốc)',    icon: '🏙️', color: '#b45309', defaultCat: 'shop_building', frontRotY: Math.PI },
  'kenney_city-kit-industrial_2.0': { name: 'Kenney City Industrial (Nhà máy)',   icon: '🏭', color: '#475569', defaultCat: 'shop_building', frontRotY: Math.PI },
  'kenney_city-kit-suburban_20':    { name: 'Kenney City Suburban (Nhà phố)',     icon: '🏡', color: '#d97706', defaultCat: 'shop_building', frontRotY: Math.PI },
  'kenney_city-kit-roads':          { name: 'Kenney City Roads (Đường & Đèn)',    icon: '🛣️', color: '#334155', defaultCat: 'road', frontRotY: 0 },
  'kenney_mini-characters':         { name: 'Kenney Mini Characters (Nhân vật)',  icon: '🧑', color: '#0d9488', defaultCat: 'street_prop', frontRotY: 0 },
  'kenney_platformer-kit':          { name: 'Kenney Platformer Kit',              icon: '🧱', color: '#2563eb', defaultCat: 'street_prop', frontRotY: 0 },
  'V2/kenney_building-kit':         { name: 'Kenney Building Kit (Module nhà)',   icon: '🏗️', color: '#c2410c', defaultCat: 'building_parts', frontRotY: Math.PI / 2 },
  'V2/kenney_modular-buildings':    { name: 'Kenney Modular Buildings',           icon: '🏢', color: '#b91c1c', defaultCat: 'building_parts', frontRotY: 0 },
  'V2/Terrain':                     { name: 'V2 Terrain & Nature (Cây & Địa hình)', icon: '🌲', color: '#15803d', defaultCat: 'landscape', frontRotY: 0 },
  'standalone_packs':               { name: 'Gói Scene & Model Lẻ (Kho D:)',      icon: '📦', color: '#0369a1', defaultCat: 'shop_building', frontRotY: 0 },
  'campus_kit':                     { name: 'An Phim Kit (Công trường & Props)',  icon: '🚧', color: '#dc2626', defaultCat: 'traffic_safety', frontRotY: 0 },
};

function inferCategory(packKey, fileName, relPath) {
  const fn = fileName.replace(/\.glb$/i, '').toLowerCase();
  const norm = fn.replace(/[-_]+/g, ' ');

  // 1. Bộ lắp ghép nhà (giữ 7 mẫu nhà hoàn chỉnh building-sample-* ở shop_building, toàn bộ mảnh ghép rời vào building_parts)
  if (packKey === 'V2/kenney_building-kit') return 'building_parts';
  if (packKey === 'V2/kenney_modular-buildings') {
    return /\bsample\b/.test(norm) ? 'shop_building' : 'building_parts';
  }

  // 2. Phụ kiện y tế & xe lăn
  if (/\bwheelchair\b/.test(norm)) return 'vehicle';
  if (/\baid\b/.test(norm)) return 'interior';

  // 3. Đường bộ bắt đầu bằng road- (kể cả road-*-barrier là đoạn đường có lan can)
  if (/^road\b/.test(norm) && !/\bsign\b/.test(norm)) return 'road';

  // 4. An toàn thi công (cọc tiêu, rào chắn công trường, thùng phuy cảnh báo, biển báo — loại trừ cây thông "tree cone")
  if (/\b(construction|barrel|hazard|hazzard|warning|pylon|bollard)\b/.test(norm)) return 'traffic_safety';
  if (/\bcone\b/.test(norm) && !/\btree\b/.test(norm)) return 'traffic_safety';
  if (/\b(barrier|barier)\b/.test(norm) && !/^road\b/.test(norm)) return 'traffic_safety';
  if (/\bfence\b/.test(norm) && packKey === 'campus_kit') return 'traffic_safety';
  if (/\bfence\b/.test(norm)) return 'street_prop';

  // 5. Thiên nhiên & cảnh quan (check trước interior để tránh mushroom dính "room" hay riverbed dính "bed")
  if (/\b(tree|pine|bush|plant|flower|grass|rock|stone|cliff|mountain|water|river|riverbed|lake|pond|forest|log|stump|mushroom|mushrooms|cactus|palm|hedge|terrain|ground|hill|snow|sand|dirt|island)\b/.test(norm)) return 'landscape';

  // 6. Nội thất & đạo cụ
  if (/\b(office|room|rooms|interior|desk|chair|sofa|bed|table|furniture)\b/.test(norm)) return 'interior';

  // 7. Đèn & kỹ thuật
  if (/\b(light|lamp|signal|traffic|pole|lantern)\b/.test(norm)) return 'lighting';

  // 8. Phương tiện & xe
  if (/\b(car|truck|van|taxi|police|ambulance|firetruck|tractor|suv|sedan|hatchback|delivery|bus|race|garbage|wheel|bulldozer|excavator|forklift|scooter|bike)\b/.test(norm)) return 'vehicle';

  // 9. Đường & cầu
  if (/\b(road|street|highway|bridge|tile|intersection|crossroad|bend|curve|roundabout|track|curb|sidewalk|asphalt|path)\b/.test(norm)) return 'road';

  // 10. Chi tiết lắp ghép nhà rời (cửa, cửa sổ, mái, tường, ống khói, ban công, bậc thang, cột, mái hiên, detail-*)
  if (/\b(roof|wall|door|window|windows|balcony|chimney|awning|pillar|stairs|steps|gutter|overhang|porch|trim|shutter|arch|frame)\b/.test(norm)) return 'building_parts';
  if (/^detail\b/.test(norm) && /city-kit/.test(packKey)) return 'building_parts';

  // 11. Kiến trúc & tòa nhà hoàn chỉnh
  if (/\b(building|house|skyscraper|apartment|store|shop|factory|warehouse|garage|tower|city)\b/.test(norm)) return 'shop_building';

  return PACK_META[packKey]?.defaultCat || 'street_prop';
}

function prettyName(stem) {
  return stem
    .replace(/[-_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\b\w/g, c => c.toUpperCase());
}

function walkGlbs(dir, baseDir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkGlbs(full, baseDir, out);
    } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.glb')) {
      const rel = path.relative(baseDir, full).replace(/\\/g, '/');
      out.push({ full, rel, name: entry.name, size: fs.statSync(full).size });
    }
  }
  return out;
}

function inspectGlbStats(fullPath) {
  try {
    const b = fs.readFileSync(fullPath);
    if (b.length < 24 || b.slice(0, 4).toString('utf8') !== 'glTF') return null;
    const jLen = b.readUInt32LE(12);
    const j = JSON.parse(b.slice(20, 20 + jLen).toString('utf8'));
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    let meshCount = 0;
    let triCount = 0;
    for (const m of (j.meshes || [])) {
      const prims = m.primitives || [];
      meshCount += Math.max(1, prims.length);
      for (const p of prims) {
        const idxAcc = p.indices != null ? j.accessors?.[p.indices] : null;
        const posAcc = j.accessors?.[p.attributes?.POSITION];
        if (idxAcc?.count) triCount += Math.round(idxAcc.count / 3);
        else if (posAcc?.count) triCount += Math.round(posAcc.count / 3);
        if (posAcc?.min && posAcc?.max) {
          minX = Math.min(minX, posAcc.min[0]); maxX = Math.max(maxX, posAcc.max[0]);
          minZ = Math.min(minZ, posAcc.min[2]); maxZ = Math.max(maxZ, posAcc.max[2]);
        }
      }
    }
    return {
      sx: Number.isFinite(minX) ? maxX - minX : 0,
      sz: Number.isFinite(minZ) ? maxZ - minZ : 0,
      meshCount: Math.max(1, meshCount),
      triCount,
    };
  } catch { return null; }
}

const allPackGlbs = walkGlbs(PACKS_DIR, PACKS_DIR);
const items = [];
const usedPacks = new Set();
let seq = 147; // Bắt đầu ngay sau #146 của catalog gốc

for (const file of allPackGlbs) {
  if (SKIP_REL_PREFIXES.some(p => file.rel.startsWith(p))) continue;
  if (!file.rel.includes('/') && ALREADY_EXTRACTED_FILES.has(file.name)) continue;

  const parts = file.rel.split('/');
  let packKey = 'standalone_packs';
  if (parts.length > 1) {
    packKey = parts[0] === 'V2' && parts.length > 2 ? `V2/${parts[1]}` : parts[0];
  }
  usedPacks.add(packKey);

  const stem = file.name.replace(/\.glb$/i, '');
  const title = prettyName(stem);
  const catKey = inferCategory(packKey, file.name, file.rel);
  const kb = file.size >= 1024 * 1024
    ? `${(file.size / (1024 * 1024)).toFixed(1)} MB`
    : `${Math.max(1, Math.round(file.size / 1024))} KB`;

  const encodedRel = file.rel.split('/').map(encodeURIComponent).join('/');
  const stats = inspectGlbStats(file.full);
  let frontRotY = PACK_META[packKey]?.frontRotY ?? 0;
  if (catKey === 'building_parts' && frontRotY === 0 && stats && stats.sz > stats.sx * 1.35) {
    frontRotY = Math.PI / 2;
  }
  items.push({
    id: `#${String(seq++).padStart(4, '0')}`,
    title,
    shortTitle: title.toUpperCase().slice(0, 22),
    catKey,
    desc: `File GLB gốc từ kho D:\\Download\\3D model (${file.rel}) • Dung lượng: ${kb}.`,
    source: packKey,
    dims: kb,
    meshCount: stats?.meshCount ?? 1,
    triCount: stats?.triCount ?? Math.round(file.size / 40),
    type: 'glb_url',
    frontRotY,
    url: `./models/packs/${encodedRel}`,
  });
}

// Thêm các file lẻ ở models/ (ví dụ construction-cone.glb, construction-fence.glb)
for (const loose of ['construction-cone.glb', 'construction-fence.glb']) {
  const full = path.join(ROOT, 'models', loose);
  if (fs.existsSync(full)) {
    const size = fs.statSync(full).size;
    const kb = `${Math.max(1, Math.round(size / 1024))} KB`;
    const stem = loose.replace(/\.glb$/i, '');
    const title = prettyName(stem);
    usedPacks.add('campus_kit');
    items.push({
      id: `#${String(seq++).padStart(4, '0')}`,
      title,
      shortTitle: title.toUpperCase().slice(0, 22),
      catKey: 'traffic_safety',
      desc: `Model công trường An Phim (models/${loose}) • Dung lượng: ${kb}.`,
      source: 'campus_kit',
      dims: kb,
      type: 'glb_url',
      frontRotY: 0,
      url: `./models/${loose}`,
    });
  }
}

const packs = {};
for (const k of usedPacks) {
  packs[k] = PACK_META[k] || { name: k, icon: '📦', color: '#475569' };
}

const payload = {
  generatedAt: new Date().toISOString(),
  totalExtra: items.length,
  packs,
  items,
};

fs.writeFileSync(OUT_FILE, JSON.stringify(payload, null, 2), 'utf8');
console.log(`Generated ${OUT_FILE}: ${items.length} extra GLB models across ${Object.keys(packs).length} packs.`);
for (const k of Object.keys(packs)) {
  const cnt = items.filter(i => i.source === k).length;
  console.log(`  - ${k}: ${cnt} models`);
}
