/**
 * campus-night-interior.js
 * Unified Pre-Baked 3D Architectural Interior Showcase + Live Window Auto-Cutout for ALL
 * Campus buildings (AI Team, Telegram, Hermes, Supabase Database, Oracle Cloud, Documents,
 * Drive, Google & Project Studios) — matching HQ & Bank's see-through emerald night glass
 * & daytime walk-peek glass at 0.0ms GPU light cost and 1 draw call per building!
 */
import * as T from 'three';
import { mergeGeometries } from './vendor/BufferGeometryUtils.js';
import {
  applyArchSurfaceTSL,
  applyCampusNightShellCutoutTSL,
  campusNightShellUniformsTSL,
  MAX_CAMPUS_CUT_WINS
} from './tsl-shaders/tsl-architecture.js';

const ALBEDO = {
  oakFloor:     [0.52, 0.36, 0.22],
  marbleFloor:  [0.84, 0.80, 0.74],
  slateFloor:   [0.22, 0.26, 0.30],
  wallCream:    [0.88, 0.84, 0.77],
  wallWarm:     [0.82, 0.76, 0.68],
  wallSlate:    [0.28, 0.33, 0.38],
  ceiling:      [0.93, 0.90, 0.85],
  walnut:       [0.36, 0.22, 0.13],
  oakDesk:      [0.64, 0.46, 0.29],
  whiteDesk:    [0.90, 0.88, 0.84],
  darkSteel:    [0.16, 0.20, 0.24],
  rackBody:     [0.14, 0.18, 0.22],
  emerald:      [0.16, 0.48, 0.36],
  coral:        [0.84, 0.38, 0.24],
  skyBlue:      [0.24, 0.56, 0.82],
  mustard:      [0.84, 0.66, 0.24],
  brass:        [0.82, 0.64, 0.32],
  rugWarm:      [0.44, 0.38, 0.34],
  rugTeal:      [0.24, 0.44, 0.44],
  plant:        [0.20, 0.48, 0.24],
  pot:          [0.74, 0.66, 0.56],
  screenBg:     [0.08, 0.13, 0.16]
};

const EMITTER = {
  lampWarm:   [2.85, 2.26, 1.42],
  lampSoft:   [2.25, 1.76, 1.08],
  ledEmerald: [0.68, 2.35, 1.52],
  ledCyan:    [0.76, 1.98, 2.48],
  ledOrange:  [2.55, 1.48, 0.58],
  ledAmber:   [2.45, 1.88, 0.82],
  ledCoral:   [2.45, 1.15, 0.68],
  ledScreen:  [1.20, 1.82, 2.05]
};

const THEME_PROFILES = {
  ai: {
    floor: ALBEDO.oakFloor,
    wall: ALBEDO.wallCream,
    accent: ALBEDO.coral,
    chair: ALBEDO.emerald,
    screen: EMITTER.ledOrange,
    rackLed: EMITTER.ledCyan,
    lightCol: [1.00, 0.82, 0.54],
    style: 'ai'
  },
  telegram: {
    floor: ALBEDO.marbleFloor,
    wall: ALBEDO.wallCream,
    accent: ALBEDO.skyBlue,
    chair: ALBEDO.skyBlue,
    screen: EMITTER.ledCyan,
    rackLed: EMITTER.ledCyan,
    lightCol: [0.96, 0.88, 0.72],
    style: 'comms'
  },
  database: {
    floor: ALBEDO.slateFloor,
    wall: ALBEDO.wallWarm,
    accent: ALBEDO.emerald,
    chair: ALBEDO.emerald,
    screen: EMITTER.ledEmerald,
    rackLed: EMITTER.ledEmerald,
    lightCol: [0.94, 0.90, 0.70],
    style: 'datacenter'
  },
  supabase: {
    floor: ALBEDO.slateFloor,
    wall: ALBEDO.wallWarm,
    accent: ALBEDO.emerald,
    chair: ALBEDO.emerald,
    screen: EMITTER.ledEmerald,
    rackLed: EMITTER.ledEmerald,
    lightCol: [0.94, 0.90, 0.70],
    style: 'datacenter'
  },
  oracle: {
    floor: ALBEDO.marbleFloor,
    wall: ALBEDO.wallCream,
    accent: ALBEDO.coral,
    chair: ALBEDO.coral,
    screen: EMITTER.ledCoral,
    rackLed: EMITTER.ledOrange,
    lightCol: [1.00, 0.82, 0.56],
    style: 'datacenter'
  },
  hermes: {
    floor: ALBEDO.oakFloor,
    wall: ALBEDO.wallCream,
    accent: ALBEDO.mustard,
    chair: ALBEDO.emerald,
    screen: EMITTER.ledAmber,
    rackLed: EMITTER.ledCyan,
    lightCol: [1.00, 0.84, 0.56],
    style: 'lab'
  },
  documents: {
    floor: ALBEDO.oakFloor,
    wall: ALBEDO.wallCream,
    accent: ALBEDO.walnut,
    chair: ALBEDO.emerald,
    screen: EMITTER.ledAmber,
    rackLed: EMITTER.lampSoft,
    lightCol: [1.00, 0.80, 0.48],
    style: 'library'
  },
  drive: {
    floor: ALBEDO.oakFloor,
    wall: ALBEDO.wallWarm,
    accent: ALBEDO.skyBlue,
    chair: ALBEDO.mustard,
    screen: EMITTER.ledScreen,
    rackLed: EMITTER.ledAmber,
    lightCol: [1.00, 0.82, 0.54],
    style: 'studio'
  },
  google: {
    floor: ALBEDO.oakFloor,
    wall: ALBEDO.wallCream,
    accent: ALBEDO.mustard,
    chair: ALBEDO.skyBlue,
    screen: EMITTER.ledScreen,
    rackLed: EMITTER.ledEmerald,
    lightCol: [1.00, 0.86, 0.62],
    style: 'collab'
  },
  project: {
    floor: ALBEDO.oakFloor,
    wall: ALBEDO.wallCream,
    accent: ALBEDO.coral,
    chair: ALBEDO.mustard,
    screen: EMITTER.ledOrange,
    rackLed: EMITTER.ledAmber,
    lightCol: [1.00, 0.82, 0.54],
    style: 'studio'
  }
};

function createBakedBuilder() {
  const parts = [];

  function bakeGeo(geo, rgb, zone, emit = null) {
    const g = geo.index ? geo.toNonIndexed() : geo;
    if (!g.attributes.normal) g.computeVertexNormals();
    const pos = g.attributes.position;
    const nor = g.attributes.normal;
    const cols = new Float32Array(pos.count * 3);

    if (emit) {
      for (let i = 0; i < pos.count; i++) {
        cols[i * 3]     = emit[0];
        cols[i * 3 + 1] = emit[1];
        cols[i * 3 + 2] = emit[2];
      }
    } else {
      const y0 = zone.y0, y1 = zone.y1;
      const h = Math.max(0.2, y1 - y0);
      const amb = zone.amb;
      const lights = zone.lights;
      for (let i = 0; i < pos.count; i++) {
        const vx = pos.getX(i), vy = pos.getY(i), vz = pos.getZ(i);
        const nx = nor.getX(i), ny = nor.getY(i), nz = nor.getZ(i);
        const tH = T.MathUtils.clamp((vy - y0) / h, 0, 1);
        const hemi = 0.82 + 0.18 * (0.5 + 0.5 * ny) + 0.10 * tH;
        const ao = 0.86 + 0.14 * Math.min(1, tH * 4.0);
        let lr = amb[0] * hemi * ao;
        let lg = amb[1] * hemi * ao;
        let lb = amb[2] * hemi * ao;
        for (let li = 0; li < lights.length; li++) {
          const L = lights[li];
          const dx = L.x - vx, dy = L.y - vy, dz = L.z - vz;
          const d2 = dx * dx + dy * dy + dz * dz + 0.12;
          const dist = Math.sqrt(d2);
          if (dist >= L.r) continue;
          const att = Math.pow(Math.max(0, 1 - dist / L.r), 1.55);
          const invD = 1 / dist;
          const ndl = nx * dx * invD + ny * dy * invD + nz * dz * invD;
          const wrap = T.MathUtils.clamp((ndl + 0.42) / 1.42, 0.14, 1.0);
          const downBias = L.cone ? T.MathUtils.clamp((-dy * invD + 0.35) / 1.2, 0.25, 1.0) : 1.0;
          const gain = L.int * att * wrap * downBias;
          lr += L.col[0] * gain;
          lg += L.col[1] * gain;
          lb += L.col[2] * gain;
        }
        cols[i * 3]     = Math.min(1.85, rgb[0] * lr);
        cols[i * 3 + 1] = Math.min(1.85, rgb[1] * lg);
        cols[i * 3 + 2] = Math.min(1.85, rgb[2] * lb);
      }
    }

    g.setAttribute('color', new T.BufferAttribute(cols, 3));
    if (g.attributes.uv) g.deleteAttribute('uv');
    parts.push(g);
  }

  return {
    box(rgb, w, h, d, cx, cy, cz, zone, emit = null, ry = 0) {
      if (w < 0.01 || h < 0.01 || d < 0.01) return;
      const g = new T.BoxGeometry(w, h, d);
      if (ry) g.rotateY(ry);
      g.translate(cx, cy, cz);
      bakeGeo(g, rgb, zone, emit);
    },
    cyl(rgb, rt, rb, h, cx, cy, cz, zone, segs = 10, emit = null) {
      if (h < 0.01) return;
      const g = new T.CylinderGeometry(rt, rb, h, segs);
      g.translate(cx, cy, cz);
      bakeGeo(g, rgb, zone, emit);
    },
    build(name) {
      if (!parts.length) return null;
      const merged = mergeGeometries(parts, false);
      parts.forEach(p => p.dispose());
      if (!merged) return null;
      const MatCtor = T.MeshBasicNodeMaterial || T.MeshBasicMaterial;
      const mat = new MatCtor({ vertexColors: true, fog: true });
      const mesh = new T.Mesh(merged, mat);
      mesh.name = name || 'campus-night-showcase';
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      mesh.frustumCulled = true;
      mesh.userData.campusNightShowcase = true;
      mesh.userData.hqNightShowcase = true;
      mesh.userData.noBatch = true;
      mesh.userData.exteriorOnly = true;
      return mesh;
    }
  };
}

function isGlassMesh(o) {
  const m = o.material;
  if (!m || Array.isArray(m)) return false;
  const surf = m.userData?.archSurfaceApplied;
  if (surf === 'glass' || surf === 'glass-campus') return true;
  if (o.userData?.materialPreset === 'glass' || m.userData?.studioPresetKey === 'glass') return true;
  if (o.userData?.windowPane) return true;
  return false;
}

function isCutoutEligibleWallMesh(o) {
  const m = o.material;
  if (!m || Array.isArray(m)) return false;
  if (o.userData?.isStudioLight || o.userData?.hqNightShowcase || o.userData?.campusNightShowcase) return false;
  const hasGlow = m.emissive && (m.emissive.r + m.emissive.g + m.emissive.b) > 0.05 && (m.emissiveIntensity ?? 1) > 0.35;
  if (m.transparent || hasGlow) return false;
  if (isGlassMesh(o)) return false;
  const surf = m.userData?.archSurfaceApplied;
  // Architectural walls/shells (travertine, plaster, stucco, rock, stone, roof/slate, anodized panels, concrete)
  if (surf === 'rooftiles' || surf === 'fabric' || surf === 'burlap') return false;
  return true;
}

/**
 * Generates furnished 1-draw-call pre-baked 3D interior rooms matched to each floor band's exact envelope
 * and window openings, so every single glass pane looks into a warm, authentic architectural space!
 */
function buildThemedInteriorMesh(floorEnvelopes, themeKey) {
  const theme = THEME_PROFILES[themeKey] || THEME_PROFILES.project;
  const b = createBakedBuilder();

  for (let fi = 0; fi < floorEnvelopes.length; fi++) {
    const env = floorEnvelopes[fi];
    const x0 = env.x0, x1 = env.x1, z0 = env.z0, z1 = env.z1;
    const y0 = env.y0, y1 = env.y1;
    const W = x1 - x0, D = z1 - z0, H = y1 - y0;
    if (W < 1.2 || D < 1.2 || H < 1.1) continue;
    const cx = (x0 + x1) * 0.5;
    const cz = (z0 + z1) * 0.5;

    // 2 to 4 warm ceiling downlights evenly spaced across this floor
    const nxL = W > 5.5 ? 3 : (W > 2.6 ? 2 : 1);
    const nzL = D > 5.5 ? 2 : 1;
    const lights = [];
    for (let ix = 0; ix < nxL; ix++) {
      for (let iz = 0; iz < nzL; iz++) {
        const lx = nxL === 1 ? cx : T.MathUtils.lerp(x0 + W * 0.24, x1 - W * 0.24, ix / (nxL - 1));
        const lz = nzL === 1 ? cz : T.MathUtils.lerp(z0 + D * 0.28, z1 - D * 0.28, iz / (nzL - 1));
        lights.push({
          x: lx, y: y1 - 0.14, z: lz,
          r: Math.max(W, D) * 0.95 + 1.8,
          int: 2.35,
          col: theme.lightCol,
          cone: 0.28
        });
      }
    }
    const zone = { y0, y1, amb: [0.40, 0.33, 0.24], lights };

    // 1. Floor slab & luminous ceiling slab
    b.box(theme.floor, W, 0.08, D, cx, y0 + 0.04, cz, zone);
    b.box(ALBEDO.ceiling, W, 0.06, D, cx, y1 - 0.03, cz, zone);

    // 2. Interior warm back-core / partition wall (ONLY on faces without windows, or recessed central spine!)
    const spineThick = Math.min(0.18, Math.min(W, D) * 0.08);
    if (!env.hasBackWin) {
      b.box(theme.wall, W, H - 0.12, spineThick, cx, y0 + H * 0.5, z0 + spineThick * 0.5, zone);
    } else if (!env.hasFrontWin) {
      b.box(theme.wall, W, H - 0.12, spineThick, cx, y0 + H * 0.5, z1 - spineThick * 0.5, zone);
    } else if (D > 3.2) {
      // Open-plan building with windows on BOTH front & back: add a sleek low architectural spine wall in the center
      b.box(theme.wall, W * 0.52, H * 0.62, spineThick, cx, y0 + H * 0.34, cz - D * 0.08, zone);
    }

    // 3. Glowing ceiling linear LED pendants / recessed fixtures (immediately visible from street & orbit!)
    for (const L of lights) {
      const stripW = Math.min(W * 0.34, 1.45);
      const stripD = Math.min(D * 0.22, 0.22);
      b.box(ALBEDO.darkSteel, stripW + 0.08, 0.05, stripD + 0.08, L.x, y1 - 0.09, L.z, zone);
      b.box(ALBEDO.ceiling, stripW, 0.04, stripD, L.x, y1 - 0.12, L.z, zone, EMITTER.lampWarm);
    }
    // Subtle warm ceiling perimeter cove strip facing front & side windows
    if (W > 2.2) {
      b.box(ALBEDO.ceiling, W * 0.78, 0.05, 0.06, cx, y1 - 0.12, z1 - 0.18, zone, EMITTER.lampSoft);
    }

    // Scale furniture proportions smoothly to the room height (handles both compact 2.0m floors & tall 3.2m halls!)
    const fScale = T.MathUtils.clamp(H / 2.65, 0.68, 1.12);
    const deskH = 0.74 * fScale;
    const chairH = 0.46 * fScale;

    // 4. Thematic interior furnishings based on building identity
    if (theme.style === 'datacenter') {
      // Rows of illuminated server racks (Supabase Emerald / Oracle Coral-Amber) + glowing front NOC console
      const rackCols = Math.max(2, Math.min(5, Math.floor((W - 0.8) / 1.15)));
      const rackH = Math.min(H - 0.38, 2.05 * fScale);
      const rackZ = z0 + Math.min(D * 0.34, 1.15);
      for (let i = 0; i < rackCols; i++) {
        const rx = rackCols === 1 ? cx : T.MathUtils.lerp(x0 + 0.65, x1 - 0.65, i / (rackCols - 1));
        b.box(ALBEDO.rackBody, 0.64, rackH, 0.56, rx, y0 + 0.08 + rackH * 0.5, rackZ, zone);
        // Glowing vertical LED status strips on front of each server rack
        for (const sx of [-0.22, 0.22]) {
          b.box(ALBEDO.ceiling, 0.04, rackH * 0.82, 0.03, rx + sx, y0 + 0.08 + rackH * 0.5, rackZ + 0.29, zone, theme.rackLed);
        }
        // Horizontal server blade LED bars
        for (let bRow = 0; bRow < 4; bRow++) {
          const by = y0 + 0.35 + (bRow + 0.5) * (rackH - 0.45) / 4;
          b.box(ALBEDO.ceiling, 0.34, 0.04, 0.03, rx, by, rackZ + 0.29, zone, theme.screen);
        }
      }
      // Front monitoring desk + glowing wide NOC dashboard screen
      if (D > 2.2) {
        const dW = Math.min(W * 0.62, 2.8);
        const dz = z1 - Math.min(D * 0.30, 1.05);
        b.box(ALBEDO.whiteDesk, dW, 0.06, 0.65, cx, y0 + deskH, dz, zone);
        b.box(ALBEDO.darkSteel, 0.06, deskH - 0.06, 0.55, cx - dW * 0.44, y0 + deskH * 0.5, dz, zone);
        b.box(ALBEDO.darkSteel, 0.06, deskH - 0.06, 0.55, cx + dW * 0.44, y0 + deskH * 0.5, dz, zone);
        b.box(ALBEDO.screenBg, dW * 0.58, 0.48 * fScale, 0.05, cx, y0 + deskH + 0.34 * fScale, dz - 0.14, zone);
        b.box(ALBEDO.ceiling, dW * 0.52, 0.38 * fScale, 0.03, cx, y0 + deskH + 0.34 * fScale, dz - 0.11, zone, theme.screen);
      }
    } else if (theme.style === 'library') {
      // Floor-to-ceiling illuminated oak bookshelves + warm library reading table + glowing brass desk lamps
      const shelfH = Math.min(H - 0.32, 2.20 * fScale);
      const shelfZ = z0 + 0.34;
      b.box(ALBEDO.walnut, Math.min(W - 0.5, 4.8), shelfH, 0.34, cx, y0 + 0.08 + shelfH * 0.5, shelfZ, zone);
      const bookCols = [ALBEDO.coral, ALBEDO.emerald, ALBEDO.mustard, ALBEDO.skyBlue, ALBEDO.wallCream];
      const rows = Math.max(3, Math.floor(shelfH / 0.46));
      for (let r = 0; r < rows; r++) {
        const by = y0 + 0.24 + r * (shelfH - 0.28) / rows;
        const spanW = Math.min(W - 0.72, 4.4);
        const segs = 5;
        for (let s = 0; s < segs; s++) {
          const bx = cx + ((s + 0.5) / segs - 0.5) * spanW;
          b.box(bookCols[(r + s) % bookCols.length], spanW / segs - 0.08, 0.24 * fScale, 0.22, bx, by + 0.12 * fScale, shelfZ + 0.07, zone);
        }
      }
      // Reading table + glowing banker's lamp + cozy rug
      const tW = Math.min(W * 0.64, 3.0);
      const tz = cz + D * 0.14;
      b.box(ALBEDO.rugWarm, tW + 0.7, 0.02, Math.min(D * 0.48, 1.8), cx, y0 + 0.09, tz, zone);
      b.box(ALBEDO.oakDesk, tW, 0.07, 0.85, cx, y0 + deskH, tz, zone);
      for (const sx of [-tW * 0.42, tW * 0.42]) {
        b.box(ALBEDO.walnut, 0.08, deskH - 0.06, 0.72, cx + sx, y0 + deskH * 0.5, tz, zone);
      }
      b.cyl(ALBEDO.brass, 0.05, 0.10, 0.28 * fScale, cx, y0 + deskH + 0.16 * fScale, tz, zone, 8);
      b.cyl(ALBEDO.ceiling, 0.16, 0.22, 0.14 * fScale, cx, y0 + deskH + 0.34 * fScale, tz, zone, 10, EMITTER.lampWarm);
    } else {
      // Open-plan Modern Creative / AI / Comms / Studio Office:
      // 1. Rear feature glowing display wall / AI cluster / storyboard screen
      const boardW = Math.min(W * 0.54, 3.4);
      const boardH = Math.min(H * 0.46, 1.25 * fScale);
      const boardZ = z0 + 0.38;
      b.box(ALBEDO.darkSteel, boardW + 0.12, boardH + 0.12, 0.08, cx, y0 + H * 0.54, boardZ, zone);
      b.box(ALBEDO.ceiling, boardW, boardH, 0.04, cx, y0 + H * 0.54, boardZ + 0.04, zone, theme.screen);

      // 2. Rows of architectural workstations + glowing dual monitors + ergonomic chairs
      const deskCount = Math.max(1, Math.min(3, Math.floor((W - 0.6) / 1.85)));
      const dZ = cz + D * 0.08;
      const dW = Math.min(1.42, (W - 0.7) / deskCount - 0.24);
      for (let i = 0; i < deskCount; i++) {
        const dx = deskCount === 1 ? cx : T.MathUtils.lerp(x0 + dW * 0.5 + 0.42, x1 - dW * 0.5 - 0.42, i / (deskCount - 1));
        b.box(theme.style === 'collab' ? ALBEDO.whiteDesk : ALBEDO.oakDesk, dW, 0.06, 0.72, dx, y0 + deskH, dZ, zone);
        b.box(ALBEDO.darkSteel, 0.05, deskH - 0.06, 0.62, dx - dW * 0.42, y0 + deskH * 0.5, dZ, zone);
        b.box(ALBEDO.darkSteel, 0.05, deskH - 0.06, 0.62, dx + dW * 0.42, y0 + deskH * 0.5, dZ, zone);
        // Glowing monitor on desk
        const monW = Math.min(0.68, dW * 0.56);
        b.box(ALBEDO.screenBg, monW, 0.38 * fScale, 0.04, dx, y0 + deskH + 0.26 * fScale, dZ - 0.14, zone);
        b.box(ALBEDO.ceiling, monW * 0.88, 0.30 * fScale, 0.03, dx, y0 + deskH + 0.26 * fScale, dZ - 0.11, zone, i % 2 ? theme.rackLed : theme.screen);
        // Chair behind/in front of desk
        const cCol = theme.style === 'collab'
          ? [ALBEDO.coral, ALBEDO.mustard, ALBEDO.skyBlue][i % 3]
          : theme.chair;
        b.box(cCol, 0.44, 0.08, 0.42, dx, y0 + chairH, dZ + 0.48, zone);
        b.box(cCol, 0.44, 0.42 * fScale, 0.08, dx, y0 + chairH + 0.24 * fScale, dZ + 0.66, zone);
      }

      // 3. Cozy corner lounge sofa + indoor potted ficus plant (when room has space)
      if (W > 3.6 && D > 3.2) {
        const px = x1 - 0.52, pz = z1 - 0.52;
        b.cyl(ALBEDO.pot, 0.20, 0.16, 0.34 * fScale, px, y0 + 0.08 + 0.17 * fScale, pz, zone, 8);
        b.cyl(ALBEDO.plant, 0.10, 0.34, 0.72 * fScale, px, y0 + 0.08 + 0.68 * fScale, pz, zone, 8);
      }
      if (W > 4.2 && D > 3.8 && fi === 0) {
        const sx = x0 + 1.05, sz = z1 - 0.75;
        b.box(ALBEDO.rugTeal, 1.85, 0.02, 1.15, sx, y0 + 0.09, sz, zone);
        b.box(theme.accent, 1.45, 0.34 * fScale, 0.62, sx, y0 + 0.08 + 0.17 * fScale, sz - 0.12, zone);
        b.box(theme.accent, 1.45, 0.36 * fScale, 0.14, sx, y0 + 0.08 + 0.44 * fScale, sz - 0.38, zone);
      }
    }
  }

  return b.build('campus-night-showcase');
}

/**
 * Prepares a Campus building BEFORE `mergeBuilding()` & `A.fit()`:
 *  - Harvests all live glass window panes (respecting Studio `buildings_config/*.json` edits!)
 *  - Upgrades glass panes to shared `glass-campus` TSL material (1 pipeline across all Campus buildings!)
 *  - Upgrades exterior wall blocks behind windows to shared `applyCampusNightShellCutoutTSL` (1 pipeline!)
 *  - Builds & attaches the building's 1-draw-call themed pre-baked 3D architectural interior showcase!
 */
export function prepareCampusBuildingNightShowcase(rawBuilding, themeKey = 'project') {
  if (!rawBuilding) return null;
  rawBuilding.updateMatrixWorld(true);
  const rootInv = rawBuilding.matrixWorld.clone().invert();
  const tmpMat4 = new T.Matrix4();
  const tmpCorner = new T.Vector3();

  const computeLocalBox = (mesh) => {
    const geo = mesh.geometry;
    if (!geo) return null;
    if (!geo.boundingBox) geo.computeBoundingBox();
    if (!geo.boundingBox || geo.boundingBox.isEmpty()) return null;
    tmpMat4.multiplyMatrices(rootInv, mesh.matrixWorld);
    const box = new T.Box3();
    const mn = geo.boundingBox.min, mx = geo.boundingBox.max;
    for (let ix = 0; ix < 2; ix++) {
      for (let iy = 0; iy < 2; iy++) {
        for (let iz = 0; iz < 2; iz++) {
          tmpCorner.set(ix ? mx.x : mn.x, iy ? mx.y : mn.y, iz ? mx.z : mn.z).applyMatrix4(tmpMat4);
          box.expandByPoint(tmpCorner);
        }
      }
    }
    return box;
  };

  const glassMeshes = [];
  const localWins = [];
  const wallCandidates = [];
  const solidBoxes = [];

  rawBuilding.traverse(o => {
    if (!o.isMesh || !o.visible || !o.geometry) return;
    if (o.userData?.hqNightShowcase || o.userData?.campusNightShowcase || o.userData?.isStudioLight) return;

    const b = computeLocalBox(o);
    if (!b || b.isEmpty()) return;
    const size = b.getSize(new T.Vector3());
    const center = b.getCenter(new T.Vector3());

    if (isGlassMesh(o)) {
      if (size.y < 0.22) return;
      const isWrapShell = !!(o.userData?.glazedShell || (size.x > 1.2 && size.z > 1.2));
      const isZFace = size.z <= size.x;
      if (!isWrapShell && ((isZFace && size.x < 0.24) || (!isZFace && size.z < 0.24))) return;
      glassMeshes.push(o);
      localWins.push({ box: b, size, center, isZFace, isWrapShell });
    } else if (isCutoutEligibleWallMesh(o)) {
      if (size.y >= 0.9 && (size.x >= 0.9 || size.z >= 0.9)) {
        wallCandidates.push({ mesh: o, box: b, size });
        if (size.x >= 1.4 && size.z >= 1.4 && size.y >= 1.2) {
          solidBoxes.push({ box: b, size });
        }
      }
    }
  });

  if (!localWins.length || !solidBoxes.length) return null;

  // Measure overall solid building bounds to determine inward punch direction & floor envelopes
  const totalSolidBox = new T.Box3();
  for (const sb of solidBoxes) totalSolidBox.union(sb.box);
  const totalCenter = totalSolidBox.getCenter(new T.Vector3());
  const totalSize = totalSolidBox.getSize(new T.Vector3());

  // Expand 4-sided glass wraps (e.g. Hermes glazedShell) into BOTH Z-face & X-face cutout boxes
  const rawCutBoxes = [];
  for (const w of localWins) {
    const b = w.box;
    if (w.isWrapShell) {
      rawCutBoxes.push({
        cx: w.center.x, cy: w.center.y, cz: w.center.z,
        hx: Math.max(0.05, w.size.x * 0.5 - 0.04),
        hy: Math.max(0.05, w.size.y * 0.5 - 0.02),
        hz: w.size.z * 0.5 + 0.16,
        isZFace: true
      });
      rawCutBoxes.push({
        cx: w.center.x, cy: w.center.y, cz: w.center.z,
        hx: w.size.x * 0.5 + 0.16,
        hy: Math.max(0.05, w.size.y * 0.5 - 0.02),
        hz: Math.max(0.05, w.size.z * 0.5 - 0.04),
        isZFace: false
      });
    } else if (w.isZFace) {
      const outSign = w.center.z >= totalCenter.z ? 1 : -1;
      const zLo = outSign > 0 ? b.min.z - 0.42 : b.min.z - 0.06;
      const zHi = outSign > 0 ? b.max.z + 0.06 : b.max.z + 0.42;
      rawCutBoxes.push({
        cx: w.center.x,
        cy: w.center.y,
        cz: (zLo + zHi) * 0.5,
        hx: Math.max(0.05, w.size.x * 0.5 - 0.02),
        hy: Math.max(0.05, w.size.y * 0.5 - 0.02),
        hz: (zHi - zLo) * 0.5,
        isZFace: true
      });
    } else {
      const outSign = w.center.x >= totalCenter.x ? 1 : -1;
      const xLo = outSign > 0 ? b.min.x - 0.42 : b.min.x - 0.06;
      const xHi = outSign > 0 ? b.max.x + 0.06 : b.max.x + 0.42;
      rawCutBoxes.push({
        cx: (xLo + xHi) * 0.5,
        cy: w.center.y,
        cz: w.center.z,
        hx: (xHi - xLo) * 0.5,
        hy: Math.max(0.05, w.size.y * 0.5 - 0.02),
        hz: Math.max(0.05, w.size.z * 0.5 - 0.02),
        isZFace: false
      });
    }
  }

  // Allocate contiguous window slots in the shared global Campus Cutout uniform array
  const avail = MAX_CAMPUS_CUT_WINS - campusNightShellUniformsTSL.allocatedCount;
  if (avail <= 0) return null;
  const maxForThis = Math.min(rawCutBoxes.length, avail, 30);
  const startIdx = campusNightShellUniformsTSL.allocatedCount;
  const endIdx = startIdx + maxForThis;
  campusNightShellUniformsTSL.allocatedCount = endIdx;
  const localCutBoxes = rawCutBoxes.slice(0, maxForThis);

  // Compute exact floor bands from window vertical clusters
  const sortedWins = [...localWins].sort((a, b) => a.center.y - b.center.y);
  const clusters = [];
  for (const w of sortedWins) {
    const last = clusters[clusters.length - 1];
    // Keep tall curtain walls (> 3.4m) in their own band so they subdivide cleanly into multi-story floors!
    const sameBand = last && w.size.y < 3.2 && Math.abs(w.center.y - last.avgY) < 1.55 && (last.maxY - last.minY) < 3.2;
    if (sameBand) {
      last.wins.push(w);
      last.minY = Math.min(last.minY, w.box.min.y);
      last.maxY = Math.max(last.maxY, w.box.max.y);
      last.avgY = last.wins.reduce((s, it) => s + it.center.y, 0) / last.wins.length;
    } else {
      clusters.push({ wins: [w], minY: w.box.min.y, maxY: w.box.max.y, avgY: w.center.y });
    }
  }

  const floorEnvelopes = [];
  for (let ci = 0; ci < clusters.length; ci++) {
    const cl = clusters[ci];
    const nextCl = clusters[ci + 1];
    const prevCl = clusters[ci - 1];
    const prevTop = floorEnvelopes.length ? (floorEnvelopes[floorEnvelopes.length - 1].y1 + 0.08) : (totalSolidBox.min.y + 0.14);
    const rawY0 = prevCl ? Math.max(totalSolidBox.min.y + 0.14, (prevCl.maxY + cl.minY) * 0.5) : Math.max(totalSolidBox.min.y + 0.14, cl.minY - 0.72);
    const bandY0 = Math.max(prevTop, rawY0);
    const bandY1 = nextCl ? Math.min(totalSolidBox.max.y - 0.14, Math.max(cl.maxY, (cl.maxY + nextCl.minY) * 0.5)) : Math.min(totalSolidBox.max.y - 0.14, cl.maxY + 0.55);
    const bandH = bandY1 - bandY0;
    if (bandH < 1.0) continue;

    // Auto-subdivide tall curtain walls (e.g. Telegram 4.35m, Supabase 7.5m, Oracle 6.6m) into crisp architectural floors!
    const nSub = bandH > 3.85 ? Math.max(2, Math.min(4, Math.round(bandH / 2.45))) : 1;
    const subH = bandH / nSub;
    for (let si = 0; si < nSub; si++) {
      const y0 = bandY0 + si * subH + (si > 0 ? 0.06 : 0);
      const y1 = bandY0 + (si + 1) * subH - (si < nSub - 1 ? 0.06 : 0);
      if (y1 - y0 < 1.0) continue;

      const midY = (y0 + y1) * 0.5;
      let bestSolid = null;
      let bestArea = 0;
      for (const sb of solidBoxes) {
        if (sb.box.min.y <= midY + 0.4 && sb.box.max.y >= midY - 0.4) {
          const area = sb.size.x * sb.size.z;
          if (area > bestArea) {
            bestArea = area;
            bestSolid = sb.box;
          }
        }
      }
      const envBox = bestSolid || totalSolidBox;
      const inset = Math.min(0.28, Math.min(envBox.max.x - envBox.min.x, envBox.max.z - envBox.min.z) * 0.10);
      const hasWrap = cl.wins.some(w => w.isWrapShell);
      const hasFrontWin = hasWrap || cl.wins.some(w => w.isZFace && w.center.z > (envBox.min.z + envBox.max.z) * 0.5);
      const hasBackWin = hasWrap || cl.wins.some(w => w.isZFace && w.center.z < (envBox.min.z + envBox.max.z) * 0.5);
      floorEnvelopes.push({
        x0: envBox.min.x + inset,
        x1: envBox.max.x - inset,
        z0: envBox.min.z + inset,
        z1: envBox.max.z - inset,
        y0,
        y1,
        hasFrontWin,
        hasBackWin
      });
    }
  }

  const showcaseMesh = buildThemedInteriorMesh(floorEnvelopes, themeKey);
  if (!showcaseMesh) return null;
  showcaseMesh.visible = false;
  rawBuilding.add(showcaseMesh);

  // Swap glass meshes onto a per-building cloned `glass-campus` material (shared 1 WebGPU pipeline!)
  const glassMatCache = new Map();
  const glassMats = [];
  for (const gm of glassMeshes) {
    const orig = gm.material;
    let cMat = glassMatCache.get(orig.uuid);
    if (!cMat) {
      cMat = orig.clone();
      cMat.userData = { ...(orig.userData || {}), archSurfaceApplied: null, campusInteriorParallax: true, glassWalkFade: 0.0 };
      cMat = applyArchSurfaceTSL(cMat, 'glass-campus');
      glassMatCache.set(orig.uuid, cMat);
      glassMats.push(cMat);
    }
    gm.material = cMat;
  }

  // Swap overlapping exterior wall meshes onto per-building cached cutout wall materials (shared 1 WebGPU pipeline!)
  const wallMatCache = new Map();
  const cutoutMats = [];
  for (const wc of wallCandidates) {
    const orig = wc.mesh.material;
    let cutMat = wallMatCache.get(orig.uuid);
    if (!cutMat) {
      cutMat = orig.clone();
      cutMat.userData = { ...(orig.userData || {}), isSharedArchPalette: false };
      cutMat = applyCampusNightShellCutoutTSL(cutMat, startIdx, endIdx);
      wallMatCache.set(orig.uuid, cutMat);
      cutoutMats.push(cutMat);
    }
    wc.mesh.material = cutMat;
  }

  const meta = {
    themeKey,
    startIdx,
    endIdx,
    localCutBoxes,
    floorCount: floorEnvelopes.length,
    glassMats,
    cutoutMats,
    showcaseMesh,
    localSolidBox: totalSolidBox,
    totalSize
  };
  rawBuilding.userData._campusNightMeta = meta;
  return meta;
}

/**
 * Call AFTER `A.fit(...)`, `g.position`, `g.rotation.y`, `batchStaticGroup`, and `g.updateMatrixWorld(true)`!
 * Transforms harvested local window cutout boxes into FINAL WORLD SPACE and uploads them into
 * `campusNightShellUniformsTSL[startIdx .. endIdx]`.
 */
export function finalizeCampusBuildingNightShowcase(buildingRoot, meta) {
  if (!buildingRoot || !meta) return null;
  buildingRoot.updateMatrixWorld(true);
  const frameRef = meta.showcaseMesh?.parent || buildingRoot;
  frameRef.updateMatrixWorld(true);

  const worldPos = new T.Vector3();
  const worldQuat = new T.Quaternion();
  const worldScale = new T.Vector3();
  frameRef.matrixWorld.decompose(worldPos, worldQuat, worldScale);

  const euler = new T.Euler().setFromQuaternion(worldQuat, 'YXZ');
  const rotY = euler.y;
  const cosY = Math.cos(rotY);
  const sinY = Math.sin(rotY);
  const sx = Math.abs(worldScale.x) || 1;
  const sy = Math.abs(worldScale.y) || 1;
  const sz = Math.abs(worldScale.z) || 1;

  const tmp = new T.Vector3();
  for (let i = 0; i < meta.localCutBoxes.length; i++) {
    const slot = meta.startIdx + i;
    if (slot >= MAX_CAMPUS_CUT_WINS) break;
    const cb = meta.localCutBoxes[i];
    tmp.set(cb.cx, cb.cy, cb.cz).applyMatrix4(frameRef.matrixWorld);
    campusNightShellUniformsTSL.winCenters[slot].set(tmp.x, tmp.y, tmp.z, cosY);
    const signedHy = (cb.hy * sy) * (cb.isZFace ? 1.0 : -1.0);
    campusNightShellUniformsTSL.winHalfs[slot].set(cb.hx * sx, signedHy, cb.hz * sz, sinY);
  }

  // Gather FINAL rendered glass & cutout wall materials post-mergeBuilding / post-gradientMaterial / post-batchStaticGroup!
  const glassMeshes = [];
  const glassSet = new Set(meta.glassMats);
  const cutoutSet = new Set(meta.cutoutMats);
  buildingRoot.traverse(o => {
    if (!o.isMesh || !o.material || Array.isArray(o.material)) return;
    const m = o.material;
    if (glassSet.has(m) || m.userData?.archSurfaceApplied === 'glass-campus' || m.userData?.campusInteriorParallax) {
      glassMeshes.push(o);
      if (!glassSet.has(m)) {
        glassSet.add(m);
        meta.glassMats.push(m);
      }
    }
    if (cutoutSet.has(m) || m.userData?.campusNightShellCutoutApplied) {
      if (!cutoutSet.has(m)) {
        cutoutSet.add(m);
        meta.cutoutMats.push(m);
      }
    }
  });
  meta.glassMeshes = glassMeshes;

  return {
    root: buildingRoot,
    frameRef,
    meta,
    nightNear: false,
    walkAlpha: 0,
    walkOn: false
  };
}

/**
 * Toggles a Campus building's see-through 3D interior showcase (Night LOD near OR Daytime Walk proximity).
 */
export function setCampusNightShowcaseState(entry, showInterior) {
  if (!entry || !entry.meta) return;
  const { meta } = entry;
  const show = !!showInterior;

  if (meta.showcaseMesh) meta.showcaseMesh.visible = show;
  const cutVal = show ? 1.0 : 0.0;
  for (const cm of meta.cutoutMats) {
    if (cm && cm.userData) cm.userData.campusCutActive = cutVal;
  }
  for (const gm of meta.glassMats) {
    if (gm && (gm.transparent !== show || gm.depthWrite !== !show)) {
      gm.transparent = show;
      gm.depthWrite = !show;
      gm.needsUpdate = true;
    }
  }
  if (meta.glassMeshes) {
    for (const o of meta.glassMeshes) o.renderOrder = show ? 4 : 0;
  }
}

/**
 * Sets Daytime Walk glass clearing fade (0 = opaque reflective, 1 = clear walk-peek) on one Campus building.
 */
export function setCampusBuildingWalkFade(entry, alpha) {
  if (!entry || !entry.meta) return;
  const v = alpha > 0.004 ? Math.pow(T.MathUtils.clamp(alpha, 0, 1), 1.85) : 0;
  for (const gm of entry.meta.glassMats) {
    if (gm && gm.userData) gm.userData.glassWalkFade = v;
  }
}
