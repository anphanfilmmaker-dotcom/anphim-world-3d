/**
 * district-buildings.js
 * District-specific architectural house & studio models for AN PHIM World 3D Campus.
 * Organized strictly by District (Quận) for Xưởng Tòa Nhà 3D (`building-studio.html`)
 * so each district has its own distinct architectural vocabulary, roof forms, and materials!
 */
import * as T from 'three';
import { applyArchSurface } from './architecture.js';
import { getGhibliCottageMaterials } from './sunwind-craft.js';

export const DISTRICT_CATALOG = [
  {
    id: 'campus',
    label: '🏛️ Khu Trung Tâm (Campus AN PHIM)',
    badge: '11 tòa',
    buildings: [
      { id: 'hq',        tab: '🏢 HQ',       title: 'AN PHIM Headquarter (Trụ Sở Chính)' },
      { id: 'bank',      tab: '🏦 Bank',     title: 'Ngân Hàng Tài Chính (Finance Bank)' },
      { id: 'vault',     tab: '🔐 Vault',    title: 'Kho Bạc Dự Trữ (Central Vault)' },
      { id: 'hermes',    tab: '🔬 Hermes',   title: 'Viện Nghiên Cứu Hermes (Hermes Lab)' },
      { id: 'telegram',  tab: '📡 Telecom',  title: 'Trạm Phát Thanh & Vệ Tinh Telecom' },
      { id: 'oracle',    tab: '☁️ Oracle',   title: 'Trung Tâm Dữ Liệu Oracle Cloud' },
      { id: 'database',  tab: '🗄️ Supabase', title: 'Trụ Sở Thung Lũng Silicon (Supabase)' },
      { id: 'documents', tab: '📄 Giấy tờ',  title: 'Tòa Lưu Trữ & Giấy Tờ (Documents)' },
      { id: 'drive',     tab: '💾 Drive',    title: 'Kho Lưu Trữ Drive (Cloud Drive)' },
      { id: 'google',    tab: '☁️ Google',   title: 'Trạm Google Cloud (Google Services)' },
      { id: 'ai',        tab: '🤖 AI Team',  title: 'Viện Đội Ngũ AI (AI Innovation Hub)' }
    ]
  },
  {
    id: 'flower-hills',
    label: '🌸 Quận Đồi Hoa (9KOLOR · VistaX)',
    badge: '3 mẫu',
    buildings: [
      { id: 'd_cottage_stone', tab: '🏠 Nhà Đá Kem',  title: 'Nhà Đá Kem 1 Tầng (Sunwind Cottage)' },
      { id: 'd_cottage_barn',  tab: '🪵 Nhà Gỗ Barn', title: 'Nhà Gỗ Tuyết Tùng (Cedar Barn Studio)' },
      { id: 'd_cottage_villa', tab: '🏡 Biệt Thự Gỗ', title: 'Biệt Thự 2 Tầng Khung Gỗ (Ghibli Villa)' }
    ]
  },
  {
    id: 'snow-mountain',
    label: '❄️ Quận Núi Tuyết (K87K Winterland)',
    badge: '2 mẫu',
    buildings: [
      { id: 'd_snow_chalet', tab: '🏔️ Chalet Tuyết', title: 'Nhà Studio Mái Tuyết K87K (Alpine Chalet)' },
      { id: 'd_snow_villa',  tab: '❄️ Biệt Thự Tuyết', title: 'Biệt Thự Gỗ Tuyết 2 Tầng (Winterland Lodge)' }
    ]
  },
  {
    id: 'film-set',
    label: '🎬 Quận Phố Phim Trường (Film Studio)',
    badge: '2 mẫu',
    buildings: [
      { id: 'd_film_stage', tab: '🎬 Soundstage', title: 'Nhà Phim Trường Hiện Đại (Film Soundstage)' },
      { id: 'd_film_loft',  tab: '🧱 Studio Loft', title: 'Studio Gạch Đỏ Loft (Hollywood Backlot)' }
    ]
  },
  {
    id: 'tropical-beach',
    label: '🏖️ Quận Bãi Biển & Inverse',
    badge: '2 mẫu',
    buildings: [
      { id: 'd_beach_villa',    tab: '🏖️ Biệt Thự Biển', title: 'Biệt Thự Biển Mái Ngói (Coastal Villa)' },
      { id: 'd_beach_bungalow', tab: '🌴 Bungalow Biển', title: 'Bungalow Nghỉ Dưỡng Biển (Inverse Resort)' }
    ]
  },
  {
    id: 'red-canyon',
    label: '🏜️ Quận Hẻm Núi Đá Đỏ (F35STORY)',
    badge: '2 mẫu',
    buildings: [
      { id: 'd_canyon_adobe',  tab: '🏜️ Nhà Adobe',  title: 'Nhà Đá Đỏ Adobe (Canyon Hacienda)' },
      { id: 'd_canyon_studio', tab: '🧱 Studio Sa Mạc', title: 'Studio Sa Mạc Mái Bằng (Mesa Studio)' }
    ]
  }
];

export const DISTRICT_BUILDING_IDS = DISTRICT_CATALOG
  .filter(d => d.id !== 'campus')
  .flatMap(d => d.buildings.map(b => b.id));

function makeHelpers() {
  const mat = (hex, roughness = 0.78, metalness = 0.04, surface = null) => {
    const m = new T.MeshStandardNodeMaterial({ color: hex, roughness, metalness });
    return surface ? applyArchSurface(m, surface) : m;
  };
  const box = (g, w, h, d, x, y, z, m, ry = 0) => {
    const mesh = new T.Mesh(new T.BoxGeometry(w, h, d), m);
    mesh.position.set(x, y + h * 0.5, z);
    if (ry) mesh.rotation.y = ry;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    g.add(mesh);
    return mesh;
  };
  const gableRoof = (g, w, d, h, y, m, overhang = 0.55) => {
    const rw = w + overhang * 2, rd = d + overhang * 2;
    const shape = new T.Shape();
    shape.moveTo(-rw / 2, 0);
    shape.lineTo(0, h);
    shape.lineTo(rw / 2, 0);
    shape.closePath();
    const geo = new T.ExtrudeGeometry(shape, { depth: rd, bevelEnabled: false });
    geo.translate(0, 0, -rd / 2);
    const mesh = new T.Mesh(geo, m);
    mesh.position.set(0, y, 0);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    g.add(mesh);
    return mesh;
  };
  return { mat, box, gableRoof };
}

export function buildDistrictBuilding(id) {
  const g = new T.Group();
  g.name = `district-building-${id}`;
  const { mat, box, gableRoof } = makeHelpers();
  const cm = getGhibliCottageMaterials();
  const glassM = applyArchSurface(new T.MeshStandardNodeMaterial({ color: '#2F847C', roughness: 0.08, metalness: 0.22 }), 'glass');
  const darkMetal = mat(0x28323c, 0.42, 0.55);
  const warmWood = mat(0x8a5836, 0.72, 0.04);
  const creamTrim = mat(0xf7f1e3, 0.75, 0.02);

  if (id === 'd_cottage_stone') {
    // 1-Story Cream Stone Ghibli Cottage (9KOLOR / VistaX — real Sunwind PBR textures!)
    box(g, 8.6, 0.55, 6.8, 0, 0, 0, cm.stoneQuoin);
    box(g, 8.0, 3.1, 6.2, 0, 0.55, 0, cm.creamPlaster);
    gableRoof(g, 8.0, 6.2, 2.35, 3.65, cm.terracottaRoof, 0.65);
    // Stone chimney
    box(g, 0.95, 2.8, 0.95, 2.4, 3.9, -1.3, cm.stoneQuoin);
    // Front wooden door & porch canopy
    box(g, 1.35, 2.25, 0.16, 0, 0.55, 3.14, cm.cedarBeam);
    box(g, 2.5, 0.22, 1.35, 0, 2.95, 3.65, cm.terracottaRoof);
    for (const sx of [-1.05, 1.05]) box(g, 0.16, 2.45, 0.16, sx, 0.55, 4.15, cm.cedarBeam);
    // Shuttered windows
    for (const sx of [-2.45, 2.45]) {
      box(g, 1.35, 1.35, 0.14, sx, 1.45, 3.12, glassM);
      box(g, 0.36, 1.38, 0.16, sx - 0.86, 1.44, 3.14, cm.tealShutter);
      box(g, 0.36, 1.38, 0.16, sx + 0.86, 1.44, 3.14, cm.tealShutter);
    }
    return g;
  }

  if (id === 'd_cottage_barn') {
    // Weathered Cedar Timber Barn Studio
    box(g, 9.2, 0.5, 7.2, 0, 0, 0, cm.stoneQuoin);
    box(g, 8.6, 3.8, 6.6, 0, 0.5, 0, cm.cedarPlanks);
    gableRoof(g, 8.6, 6.6, 2.8, 4.3, cm.terracottaRoof, 0.6);
    // Large double barn studio doors + upper hayloft glass window
    box(g, 2.6, 2.8, 0.18, 0, 0.5, 3.35, cm.tealShutter);
    box(g, 2.1, 1.5, 0.16, 0, 4.45, 3.35, glassM);
    // Side horizontal timber beams & studio windows
    for (const sx of [-4.34, 4.34]) {
      for (const sz of [-1.8, 1.6]) {
        box(g, 0.14, 1.6, 1.8, sx, 1.65, sz, glassM);
      }
    }
    return g;
  }

  if (id === 'd_cottage_villa') {
    // 2-Story Half-Timbered Ghibli Villa
    box(g, 9.8, 0.55, 7.6, 0, 0, 0, cm.stoneQuoin);
    box(g, 9.2, 3.2, 7.0, 0, 0.55, 0, cm.warmPlaster);
    box(g, 9.6, 0.28, 7.4, 0, 3.75, 0, cm.cedarBeam);
    box(g, 8.6, 2.9, 6.4, 0, 4.03, -0.2, cm.creamPlaster);
    gableRoof(g, 8.6, 6.4, 2.5, 6.93, cm.terracottaRoof, 0.7);
    // Front wooden balcony on Floor 2
    box(g, 4.4, 0.22, 1.5, 0, 3.85, 3.65, cm.cedarBeam);
    box(g, 4.4, 0.95, 0.12, 0, 4.07, 4.34, cm.cedarBeam);
    // Glass doors & windows
    box(g, 2.6, 2.3, 0.16, 0, 4.1, 3.04, glassM);
    box(g, 1.5, 2.3, 0.16, 0, 0.55, 3.54, cm.cedarBeam);
    for (const sx of [-2.8, 2.8]) {
      box(g, 1.6, 1.45, 0.14, sx, 1.45, 3.52, glassM);
      box(g, 1.4, 1.35, 0.14, sx, 4.7, 3.02, glassM);
    }
    return g;
  }

  if (id === 'd_snow_chalet') {
    // K87K Alpine Snow Chalet
    const snowRoof = mat(0xf0f6fa, 0.85, 0.02);
    const alpineWood = mat(0x9b6b43, 0.76, 0.04);
    const stoneBase = mat(0x8d9aa4, 0.88, 0.04, 'stone');
    box(g, 9.4, 0.8, 7.4, 0, 0, 0, stoneBase);
    box(g, 8.6, 3.4, 6.6, 0, 0.8, 0, alpineWood);
    gableRoof(g, 8.6, 6.6, 3.1, 4.2, snowRoof, 0.95);
    box(g, 1.05, 3.2, 1.05, -2.4, 4.5, -1.2, stoneBase);
    // Covered snow-veranda front porch
    box(g, 8.8, 0.22, 2.0, 0, 0.8, 4.2, alpineWood);
    for (const sx of [-3.9, 0, 3.9]) box(g, 0.22, 3.1, 0.22, sx, 1.02, 5.0, alpineWood);
    box(g, 3.2, 2.3, 0.16, 0, 1.2, 3.34, glassM);
    for (const sx of [-2.7, 2.7]) box(g, 1.4, 1.45, 0.16, sx, 1.75, 3.34, glassM);
    return g;
  }

  if (id === 'd_snow_villa') {
    // 2-Story K87K Winterland Lodge
    const snowRoof = mat(0xeef5fa, 0.84, 0.02);
    const timberWall = mat(0x885b3a, 0.78, 0.04);
    const icePlaster = mat(0xdfeaf3, 0.76, 0.02, 'plaster');
    const stoneBase = mat(0x8594a0, 0.88, 0.04, 'stone');
    box(g, 10.6, 0.9, 8.2, 0, 0, 0, stoneBase);
    box(g, 10.0, 3.3, 7.6, 0, 0.9, 0, icePlaster);
    box(g, 9.2, 3.0, 6.8, 0, 4.2, -0.2, timberWall);
    gableRoof(g, 9.2, 6.8, 2.9, 7.2, snowRoof, 1.0);
    // Panoramic double-height A-frame front glass
    box(g, 4.4, 5.4, 0.18, 0, 1.3, 3.84, glassM);
    box(g, 0.18, 5.5, 0.24, 0, 1.25, 3.88, darkMetal);
    box(g, 4.5, 0.18, 0.24, 0, 4.15, 3.88, darkMetal);
    return g;
  }

  if (id === 'd_film_stage') {
    // Film Studio Modern Soundstage
    const concrete = mat(0xd8d2c6, 0.82, 0.04, 'concrete');
    const studioRed = mat(0xc0392b, 0.62, 0.08);
    box(g, 12.0, 0.5, 9.0, 0, 0, 0, darkMetal);
    box(g, 11.4, 6.2, 8.4, 0, 0.5, 0, concrete);
    // Signature red film fascia band + canopy
    box(g, 11.8, 0.72, 8.8, 0, 6.3, 0, studioRed);
    box(g, 5.4, 0.35, 2.2, 0, 3.6, 5.1, studioRed);
    // Wide glass reception + acoustic ribs
    box(g, 5.0, 3.1, 0.16, 0, 0.5, 4.24, glassM);
    for (let x = -5.0; x <= 5.0; x += 1.25) {
      box(g, 0.22, 5.8, 0.25, x, 0.5, -4.25, darkMetal);
    }
    // Rooftop skylight & rigging box
    box(g, 6.2, 0.9, 3.2, 0, 7.02, 0, darkMetal);
    box(g, 5.6, 0.7, 2.6, 0, 7.12, 0, glassM);
    return g;
  }

  if (id === 'd_film_loft') {
    // Hollywood Backlot Red-Brick Loft
    const brick = mat(0xb2543a, 0.84, 0.04, 'terracotta');
    const plaster = mat(0xf2e6d0, 0.78, 0.02, 'plaster');
    box(g, 9.6, 0.45, 7.6, 0, 0, 0, darkMetal);
    box(g, 9.0, 3.4, 7.0, 0, 0.45, 0, brick);
    box(g, 8.6, 3.2, 6.6, 0, 3.85, 0, plaster);
    box(g, 9.2, 0.45, 7.2, 0, 7.05, 0, darkMetal);
    for (const sx of [-2.6, 0, 2.6]) {
      box(g, 1.85, 2.2, 0.16, sx, 1.1, 3.54, glassM);
      box(g, 1.85, 2.1, 0.16, sx, 4.4, 3.34, glassM);
    }
    return g;
  }

  if (id === 'd_beach_villa') {
    // Coastal White Stucco & Turquoise Villa (Inverse / Tropical Beach)
    const stucco = mat(0xfaf8f2, 0.74, 0.02, 'plaster');
    const aqua = mat(0x1596a8, 0.55, 0.08);
    const tileRoof = mat(0xc96b45, 0.78, 0.04, 'rooftiles');
    box(g, 10.4, 0.5, 8.0, 0, 0, 0, warmWood);
    box(g, 9.4, 3.3, 7.0, 0, 0.5, 0, stucco);
    box(g, 7.4, 2.8, 5.6, -0.6, 3.8, -0.4, stucco);
    gableRoof(g, 7.4, 5.6, 1.9, 6.6, tileRoof, 0.65);
    // Breezy timber pergola over terrace
    box(g, 9.6, 0.16, 2.2, 0, 3.65, 4.4, warmWood);
    for (const sx of [-4.4, -1.5, 1.5, 4.4]) box(g, 0.18, 3.15, 0.18, sx, 0.5, 5.3, warmWood);
    // Wide resort sliding glass + aqua accent louvers
    box(g, 6.0, 2.6, 0.16, 0, 0.6, 3.54, glassM);
    box(g, 4.2, 2.0, 0.16, -0.6, 4.1, 2.44, glassM);
    box(g, 0.4, 2.8, 5.7, 3.25, 3.8, -0.4, aqua);
    return g;
  }

  if (id === 'd_beach_bungalow') {
    // Elevated Tropical Beach Bungalow
    const thatch = mat(0xcaa560, 0.90, 0.0);
    const stucco = mat(0xfdf5e6, 0.76, 0.02, 'plaster');
    box(g, 8.8, 0.75, 7.4, 0, 0, 0, warmWood);
    box(g, 7.2, 3.0, 5.8, 0, 0.75, -0.3, stucco);
    const hipRoof = new T.Mesh(new T.ConeGeometry(5.9, 2.6, 4), thatch);
    hipRoof.rotation.y = Math.PI / 4;
    hipRoof.position.set(0, 5.0, -0.3);
    hipRoof.castShadow = true;
    hipRoof.receiveShadow = true;
    g.add(hipRoof);
    box(g, 4.4, 2.4, 0.16, 0, 0.85, 2.64, glassM);
    for (const sx of [-3.8, 3.8]) box(g, 0.2, 2.9, 0.2, sx, 0.75, 3.3, warmWood);
    return g;
  }

  if (id === 'd_canyon_adobe') {
    // F35STORY Red Canyon Adobe Hacienda
    const adobe = mat(0xe3a878, 0.88, 0.02, 'plaster');
    const canyonRed = mat(0xb5482a, 0.84, 0.04, 'terracotta');
    box(g, 10.2, 0.55, 8.0, 0, 0, 0, canyonRed);
    box(g, 9.4, 3.5, 7.2, 0, 0.55, 0, adobe);
    box(g, 5.2, 2.5, 5.2, 1.8, 4.05, -0.8, adobe);
    // Parapet trim + protruding timber viga beams
    box(g, 9.6, 0.32, 7.4, 0, 4.05, 0, canyonRed);
    box(g, 5.4, 0.30, 5.4, 1.8, 6.55, -0.8, canyonRed);
    for (let x = -3.8; x <= 3.8; x += 1.25) {
      box(g, 0.18, 0.18, 0.9, x, 3.75, 3.7, warmWood);
    }
    box(g, 3.6, 2.4, 0.16, -1.6, 0.8, 3.64, glassM);
    box(g, 2.4, 1.7, 0.16, 1.8, 4.45, 1.84, glassM);
    return g;
  }

  // d_canyon_studio — Modernist Mesa Studio
  const sandStone = mat(0xeccba2, 0.84, 0.03, 'travertine');
  const mesaAccent = mat(0xb5482a, 0.75, 0.08);
  box(g, 10.8, 0.5, 8.0, 0, 0, 0, mesaAccent);
  box(g, 10.2, 4.4, 7.4, 0, 0.5, 0, sandStone);
  box(g, 11.2, 0.45, 8.4, 0, 4.9, 0, mesaAccent);
  box(g, 6.8, 3.3, 0.18, 0, 0.8, 3.74, glassM);
  for (const sx of [-4.2, -2.1, 2.1, 4.2]) {
    box(g, 0.32, 4.4, 0.85, sx, 0.5, 3.9, sandStone);
  }
  return g;
}
