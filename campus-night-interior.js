/**
 * campus-night-interior.js
 * Builds HQ-identical Cinematic Pre-Baked HDR 3D Architectural Interiors + Live Single-Shell
 * Window Auto-Cutout for ALL Campus buildings (AI Team, Telegram, Hermes, Supabase Database,
 * Oracle Cloud, Documents, Drive, Google & Project Studios):
 *   - Uses the EXACT same HDR radiosity lighting engine, subdivided smooth light-pool meshes,
 *     EMITTER_BOOST intensities, dark emerald night glass & daytime walk-peek glass as HQ!
 *   - Performance: 1 static draw call per building, 0 real-time PointLights, castShadow=false,
 *     receiveShadow=false, visible=false by Day (0 daytime GPU cost), 2 shared WebGPU pipelines total.
 */
import * as T from 'three';
import { mergeGeometries } from './vendor/BufferGeometryUtils.js';
import {
  applyArchSurfaceTSL,
  applyCampusNightShellCutoutTSL,
  campusNightShellUniformsTSL,
  MAX_CAMPUS_CUT_WINS
} from './tsl-shaders/tsl-architecture.js';
import {
  buildOracleNightShowcaseMesh,
  getOracleLocalCutoutBoxes
} from './oracle-night-interior.js';

// Linear surface albedos matched 1:1 to hq-night-interior.js for rich contrast behind 75-85% night glass
const ALBEDO = {
  wall:        [0.95, 0.88, 0.76],
  wallWarm:    [0.90, 0.80, 0.66],
  ceiling:     [0.96, 0.92, 0.84],
  woodFloor:   [0.64, 0.42, 0.22],
  stoneFloor:  [0.85, 0.77, 0.64],
  slateFloor:  [0.26, 0.30, 0.35],
  darkWood:    [0.34, 0.19, 0.10],
  oakDesk:     [0.72, 0.50, 0.28],
  whiteDesk:   [0.92, 0.89, 0.84],
  fabric:      [0.92, 0.84, 0.70],
  accent:      [0.95, 0.38, 0.14],
  emerald:     [0.16, 0.52, 0.38],
  skyBlue:     [0.26, 0.58, 0.86],
  mustard:     [0.88, 0.68, 0.24],
  brass:       [0.88, 0.68, 0.34],
  rugWarm:     [0.54, 0.44, 0.36],
  rugTeal:     [0.22, 0.46, 0.46],
  plant:       [0.14, 0.48, 0.20],
  pot:         [0.78, 0.68, 0.56],
  metal:       [0.16, 0.19, 0.23],
  rackBody:    [0.14, 0.17, 0.22],
  screenBg:    [0.08, 0.12, 0.16],
};

// Self-luminous HDR emitter multipliers — IDENTICAL brightness scale to HQ so interiors shine crisply through dark emerald glass!
const EMITTER = {
  ledWarm:    [4.4, 3.6, 2.2],
  amberGlow:  [3.6, 2.0, 0.75],
  screen:     [1.3, 2.8, 3.3],
  emeraldLed: [1.1, 3.8, 2.4],
  coralLed:   [3.8, 1.5, 0.72],
  goldLed:    [4.0, 2.7, 1.1],
};

const THEME_PROFILES = {
  ai: {
    floor: ALBEDO.woodFloor,
    wall: ALBEDO.wall,
    accent: ALBEDO.accent,
    chair: ALBEDO.emerald,
    screen: EMITTER.screen,
    rackLed: EMITTER.amberGlow,
    lightCol: [1.00, 0.78, 0.44],
    amb: [0.20, 0.16, 0.12],
    style: 'ai'
  },
  telegram: {
    floor: ALBEDO.stoneFloor,
    wall: ALBEDO.wall,
    accent: ALBEDO.skyBlue,
    chair: ALBEDO.skyBlue,
    screen: EMITTER.screen,
    rackLed: EMITTER.screen,
    lightCol: [1.00, 0.84, 0.56],
    amb: [0.18, 0.17, 0.15],
    style: 'comms'
  },
  database: {
    floor: ALBEDO.slateFloor,
    wall: ALBEDO.wallWarm,
    accent: ALBEDO.emerald,
    chair: ALBEDO.emerald,
    screen: EMITTER.emeraldLed,
    rackLed: EMITTER.emeraldLed,
    lightCol: [0.96, 0.88, 0.62],
    amb: [0.16, 0.17, 0.15],
    style: 'datacenter'
  },
  supabase: {
    floor: ALBEDO.slateFloor,
    wall: ALBEDO.wallWarm,
    accent: ALBEDO.emerald,
    chair: ALBEDO.emerald,
    screen: EMITTER.emeraldLed,
    rackLed: EMITTER.emeraldLed,
    lightCol: [0.96, 0.88, 0.62],
    amb: [0.16, 0.17, 0.15],
    style: 'datacenter'
  },
  oracle: {
    floor: ALBEDO.stoneFloor,
    wall: ALBEDO.wall,
    accent: ALBEDO.accent,
    chair: ALBEDO.accent,
    screen: EMITTER.coralLed,
    rackLed: EMITTER.amberGlow,
    lightCol: [1.00, 0.76, 0.44],
    amb: [0.18, 0.15, 0.12],
    style: 'datacenter'
  },
  hermes: {
    floor: ALBEDO.woodFloor,
    wall: ALBEDO.wall,
    accent: ALBEDO.mustard,
    chair: ALBEDO.emerald,
    screen: EMITTER.screen,
    rackLed: EMITTER.goldLed,
    lightCol: [1.00, 0.80, 0.48],
    amb: [0.20, 0.16, 0.12],
    style: 'lab'
  },
  documents: {
    floor: ALBEDO.woodFloor,
    wall: ALBEDO.wall,
    accent: ALBEDO.darkWood,
    chair: ALBEDO.emerald,
    screen: EMITTER.amberGlow,
    rackLed: EMITTER.ledWarm,
    lightCol: [1.00, 0.76, 0.40],
    amb: [0.20, 0.15, 0.10],
    style: 'library'
  },
  drive: {
    floor: ALBEDO.woodFloor,
    wall: ALBEDO.wallWarm,
    accent: ALBEDO.skyBlue,
    chair: ALBEDO.mustard,
    screen: EMITTER.screen,
    rackLed: EMITTER.amberGlow,
    lightCol: [1.00, 0.80, 0.48],
    amb: [0.20, 0.16, 0.12],
    style: 'studio'
  },
  google: {
    floor: ALBEDO.woodFloor,
    wall: ALBEDO.wall,
    accent: ALBEDO.mustard,
    chair: ALBEDO.skyBlue,
    screen: EMITTER.screen,
    rackLed: EMITTER.emeraldLed,
    lightCol: [1.00, 0.82, 0.52],
    amb: [0.20, 0.17, 0.13],
    style: 'collab'
  },
  project: {
    floor: ALBEDO.woodFloor,
    wall: ALBEDO.wall,
    accent: ALBEDO.accent,
    chair: ALBEDO.mustard,
    screen: EMITTER.amberGlow,
    rackLed: EMITTER.screen,
    lightCol: [1.00, 0.78, 0.44],
    amb: [0.20, 0.16, 0.12],
    style: 'studio'
  }
};

/**
 * HQ-identical Pre-Baked HDR Radiosity Builder:
 *  - Subdivides floors, ceilings & walls (~1.05m grid) for silky smooth radial light pools & shadow pockets
 *  - Accumulates inverse-square fixtures + downward spotlight cones + contact AO + half-Lambert volume
 *  - Outputs 1 single MeshBasicNodeMaterial draw call with HDR vertex colors matching HQ 1:1
 */
function createBakedBuilder() {
  const parts = [];

  function bakeGeo(rawGeo, alb, zone, emit = null) {
    const g = rawGeo.index ? rawGeo.toNonIndexed() : rawGeo;
    if (g !== rawGeo) rawGeo.dispose();
    if (!g.attributes.normal) g.computeVertexNormals();
    if (g.attributes.uv) g.deleteAttribute('uv');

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
      const floorH = Math.max(0.5, y1 - y0);
      const amb = zone.amb;
      const lights = zone.lights;
      for (let i = 0; i < pos.count; i++) {
        const vx = pos.getX(i), vy = pos.getY(i), vz = pos.getZ(i);
        const nx = nor.getX(i), ny = nor.getY(i), nz = nor.getZ(i);

        // HQ vertical ambient gradient + floor contact AO + orientation bounce
        const hNorm = Math.max(0, Math.min(1, (vy - y0) / floorH));
        const contactAO = 0.58 + 0.42 * Math.min(1, hNorm / 0.22);
        const orientShade = ny > 0.4 ? 1.08 : ny < -0.4 ? 0.72 : 0.92;

        let lr = amb[0] * contactAO * orientShade;
        let lg = amb[1] * contactAO * orientShade;
        let lb = amb[2] * contactAO * orientShade;

        for (let li = 0; li < lights.length; li++) {
          const L = lights[li];
          const dx = L.x - vx, dy = L.y - vy, dz = L.z - vz;
          const d2 = dx * dx + dy * dy + dz * dz;
          const r2 = L.r * L.r;
          if (d2 >= r2) continue;
          const d = Math.sqrt(d2) + 0.001;
          const t = 1.0 - d / L.r;
          const atten = t * t * (L.int / (1.0 + d2 * 0.10));

          let spotF = 1.0;
          if (L.cone > 0.01) {
            const downCos = Math.max(0, (L.y - vy) / d);
            const span = Math.max(0.15, (1.0 - L.cone) * 1.45);
            const edge = Math.max(0, (downCos - (1.0 - span)) / span);
            spotF = 0.16 + 0.84 * (edge * edge);
          }

          const ndl = (nx * dx + ny * dy + nz * dz) / d;
          const wrapDiff = Math.max(0.14, ndl * 0.62 + 0.38);
          const contrib = atten * spotF * wrapDiff;
          lr += L.col[0] * contrib;
          lg += L.col[1] * contrib;
          lb += L.col[2] * contrib;
        }

        // Exact HQ HDR highlight headroom (shines warmly & vividly through 73-86% dark emerald glass!)
        cols[i * 3]     = Math.min(3.0, alb[0] * lr * 1.56);
        cols[i * 3 + 1] = Math.min(3.0, alb[1] * lg * 1.56);
        cols[i * 3 + 2] = Math.min(3.0, alb[2] * lb * 1.56);
      }
    }

    g.setAttribute('color', new T.BufferAttribute(cols, 3));
    parts.push(g);
  }

  return {
    box(rgb, w, h, d, cx, cy, cz, zone, emit = null, ry = 0) {
      if (w < 0.01 || h < 0.01 || d < 0.01) return;
      // Subdivide large architectural surfaces (~1.05m grid) exactly like hq-night-interior.js!
      const isSubdiv = !emit && (w > 1.8 || h > 1.8 || d > 1.8);
      const sx = isSubdiv ? Math.min(10, Math.max(1, Math.round(w / 1.05))) : 1;
      const sy = isSubdiv ? Math.min(5,  Math.max(1, Math.round(h / 1.05))) : 1;
      const sz = isSubdiv ? Math.min(10, Math.max(1, Math.round(d / 1.05))) : 1;
      const g = new T.BoxGeometry(w, h, d, sx, sy, sz);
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
      const mat = new MatCtor({ vertexColors: true, color: 0xffffff, fog: true });
      mat.userData = { preserveVertexColors: true, isSharedArchPalette: true };
      const mesh = new T.Mesh(merged, mat);
      mesh.name = name || 'campus-night-showcase';
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      mesh.frustumCulled = true;
      mesh.raycast = () => {};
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
  if (o.userData?.windowPane || o.userData?.glazedShell) return true;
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
  if (surf === 'rooftiles' || surf === 'fabric' || surf === 'burlap') return false;
  return true;
}

/**
 * Generates HQ-grade furnished 1-draw-call HDR pre-baked 3D interior rooms for every floor band!
 * Designed so warm ceiling beams, hanging copper pendants, acoustic walls, glowing workstations,
 * server racks, bookshelves & lounges read crisply right behind the dark emerald night glass.
 */
function buildThemedInteriorMesh(floorEnvelopes, themeKey) {
  const theme = THEME_PROFILES[themeKey] || THEME_PROFILES.project;
  const b = createBakedBuilder();

  for (let fi = 0; fi < floorEnvelopes.length; fi++) {
    const env = floorEnvelopes[fi];
    const isRound = themeKey === 'hermes' || !!env.isRound;
    const rawW = env.x1 - env.x0, rawD = env.z1 - env.z0;
    const y0 = env.y0, y1 = env.y1;
    const H = y1 - y0;
    if (rawW < 1.0 || rawD < 1.0 || H < 0.72) continue;
    const cx = (env.x0 + env.x1) * 0.5;
    const cz = (env.z0 + env.z1) * 0.5;
    // For cylindrical buildings (Hermes Lab): build circular floor/ceiling discs & inscribe all interior props cleanly inside the cylinder!
    const cylRad = isRound ? Math.max(0.65, Math.min(rawW, rawD) * 0.5 - 0.14) : 0;
    const inHalf = isRound ? cylRad * 0.66 : 0;
    const x0 = isRound ? cx - inHalf : env.x0;
    const x1 = isRound ? cx + inHalf : env.x1;
    const z0 = isRound ? cz - inHalf : env.z0;
    const z1 = isRound ? cz + inHalf : env.z1;
    const W = x1 - x0, D = z1 - z0;

    // Real 3D Architectural Lighting Plot per room (focused overhead pools + warm/cool screen bounce!)
    const nxL = W > 5.0 ? 3 : (W > 2.2 ? 2 : 1);
    const nzL = D > 3.8 ? 2 : 1;
    const lights = [];
    for (let ix = 0; ix < nxL; ix++) {
      for (let iz = 0; iz < nzL; iz++) {
        const lx = nxL === 1 ? cx : T.MathUtils.lerp(x0 + W * 0.22, x1 - W * 0.22, ix / (nxL - 1));
        const lz = nzL === 1 ? cz : T.MathUtils.lerp(z0 + D * 0.25, z1 - D * 0.25, iz / (nzL - 1));
        lights.push({
          x: lx, y: y1 - 0.10, z: lz,
          r: Math.max(W, D) * 0.95 + 2.4,
          int: 3.15,
          col: theme.lightCol,
          cone: 0.45
        });
      }
    }
    // Cool cyan / emerald / coral screen bounce light matching HQ's warm-vs-cool cinematic contrast!
    lights.push({
      x: cx, y: y0 + H * 0.46, z: cz + (env.hasFrontWin ? D * 0.12 : -D * 0.12),
      r: Math.max(W, D) * 0.78 + 1.6,
      int: 1.50,
      col: theme.style === 'datacenter'
        ? (themeKey === 'oracle' ? [1.0, 0.52, 0.24] : [0.35, 0.96, 0.68])
        : (theme.style === 'library' ? [1.0, 0.68, 0.28] : [0.40, 0.86, 0.98]),
      cone: 0.0
    });

    const zone = { y0, y1, amb: theme.amb, lights };

    // 1. Subdivided warm floor slab & luminous ceiling slab (circular disc for round Hermes cylinders!)
    if (isRound) {
      b.cyl(theme.floor, cylRad, cylRad, 0.07, cx, y0 + 0.035, cz, zone, 24);
      b.cyl(ALBEDO.ceiling, cylRad * 0.96, cylRad * 0.96, 0.05, cx, y1 - 0.025, cz, zone, 24);
    } else {
      b.box(theme.floor, W, 0.07, D, cx, y0 + 0.035, cz, zone);
      b.box(ALBEDO.ceiling, W, 0.05, D, cx, y1 - 0.025, cz, zone);
    }

    // 2. Architectural timber ceiling slats + recessed backlit LED coves + hanging warm pendants
    const slatCount = Math.min(7, Math.max(2, Math.floor(W / 1.05)));
    for (let s = 0; s < slatCount; s++) {
      const sx = slatCount === 1 ? cx : T.MathUtils.lerp(x0 + 0.32, x1 - 0.32, s / (slatCount - 1));
      b.box(ALBEDO.darkWood, 0.08, 0.06, D * 0.84, sx, y1 - 0.08, cz, zone);
    }
    for (const L of lights) {
      if (L.cone <= 0.01) continue;
      const stripW = Math.min(W * 0.32, 1.35);
      const stripD = Math.min(D * 0.18, 0.18);
      b.box(ALBEDO.metal, stripW + 0.08, 0.05, stripD + 0.08, L.x, y1 - 0.08, L.z, zone);
      b.box(ALBEDO.ceiling, stripW, 0.04, stripD, L.x, y1 - 0.11, L.z, zone, EMITTER.ledWarm);
      if (H >= 1.55) {
        const dropH = Math.min(0.36, H * 0.16);
        b.cyl(ALBEDO.metal, 0.015, 0.015, dropH, L.x, y1 - 0.08 - dropH * 0.5, L.z, zone, 6);
        b.cyl(ALBEDO.brass, 0.11, 0.16, 0.09, L.x, y1 - 0.08 - dropH, L.z, zone, 8);
        b.cyl(ALBEDO.ceiling, 0.09, 0.09, 0.11, L.x, y1 - 0.14 - dropH, L.z, zone, 8, EMITTER.amberGlow);
      }
    }
    // Bright warm perimeter ceiling coves right behind EVERY windowed wall!
    if (W > 1.5) {
      if (env.hasFrontWin || !env.hasBackWin) {
        b.box(ALBEDO.ceiling, W * 0.84, 0.05, 0.08, cx, y1 - 0.09, z1 - 0.14, zone, EMITTER.ledWarm);
      }
      if (env.hasBackWin) {
        b.box(ALBEDO.ceiling, W * 0.84, 0.05, 0.08, cx, y1 - 0.09, z0 + 0.14, zone, EMITTER.ledWarm);
      }
    }
    if (D > 1.6 && env.hasSideWin) {
      b.box(ALBEDO.ceiling, 0.08, 0.05, D * 0.80, x0 + 0.14, y1 - 0.09, cz, zone, EMITTER.ledWarm);
      b.box(ALBEDO.ceiling, 0.08, 0.05, D * 0.80, x1 - 0.14, y1 - 0.09, cz, zone, EMITTER.ledWarm);
    }

    // Compact rooftop penthouse (e.g. AI Team S1 H=1.1m): low sky-studio bar + glowing horizontal monitor bank
    if (H < 1.25) {
      const bW = Math.min(W * 0.72, 3.2);
      b.box(ALBEDO.oakDesk, bW, 0.06, 0.62, cx, y0 + H * 0.42, cz + D * 0.12, zone);
      b.box(ALBEDO.ceiling, bW * 0.76, H * 0.34, 0.05, cx, y0 + H * 0.66, cz - D * 0.12, zone, theme.screen);
      b.box(theme.accent, Math.min(W * 0.45, 1.4), 0.26, 0.48, cx, y0 + 0.18, cz + D * 0.30, zone);
      continue;
    }

    // 3. Warm architectural interior back/core partition wall (never blocks open window faces!)
    const spineThick = Math.min(0.16, Math.min(W, D) * 0.07);
    if (!env.hasBackWin) {
      b.box(theme.wall, W, H - 0.12, spineThick, cx, y0 + H * 0.5, z0 + spineThick * 0.5, zone);
      const panelW = Math.min(W * 0.46, 3.2);
      const nSlats = Math.max(4, Math.floor(panelW / 0.24));
      for (let i = 0; i < nSlats; i++) {
        const ax = cx - panelW * 0.5 + (i + 0.5) * (panelW / nSlats);
        b.box(ALBEDO.darkWood, 0.08, H * 0.76, 0.06, ax, y0 + H * 0.46, z0 + spineThick + 0.04, zone);
      }
    } else if (!env.hasFrontWin) {
      b.box(theme.wall, W, H - 0.12, spineThick, cx, y0 + H * 0.5, z1 - spineThick * 0.5, zone);
    } else if (D > 2.8) {
      // Open 360° or dual-sided glass room: sleek central backlit architectural core spine!
      const coreW = W * 0.42;
      b.box(theme.wall, coreW, H * 0.66, spineThick, cx, y0 + H * 0.36, cz, zone);
      b.box(ALBEDO.ceiling, coreW * 0.88, 0.05, spineThick + 0.04, cx, y0 + H * 0.72, cz, zone, EMITTER.amberGlow);
    }

    // Scale furniture proportions smoothly to floor height
    const fScale = T.MathUtils.clamp(H / 2.45, 0.60, 1.10);
    const deskH = 0.72 * fScale;
    const chairH = 0.44 * fScale;

    // 4. Thematic HQ-grade interior furnishings — filling BOTH front & rear/side bays so ZERO rooms feel half-empty!
    if (theme.style === 'datacenter') {
      // Glowing rows of glass-front server racks + bright front NOC console + side-facing wing racks!
      const rackCols = Math.max(2, Math.min(6, Math.floor((W - 0.5) / 1.05)));
      const rackH = Math.min(H - 0.30, 1.85 * fScale);
      const rackZ = env.hasBackWin ? cz - D * 0.16 : z0 + Math.min(D * 0.30, 1.10);
      for (let i = 0; i < rackCols; i++) {
        const rx = rackCols === 1 ? cx : T.MathUtils.lerp(x0 + 0.58, x1 - 0.58, i / (rackCols - 1));
        b.box(ALBEDO.rackBody, 0.64, rackH, 0.56, rx, y0 + 0.07 + rackH * 0.5, rackZ, zone);
        for (const sx of [-0.23, 0.23]) {
          b.box(ALBEDO.ceiling, 0.05, rackH * 0.86, 0.04, rx + sx, y0 + 0.07 + rackH * 0.5, rackZ + 0.29, zone, theme.rackLed);
        }
        for (let bRow = 0; bRow < 4; bRow++) {
          const by = y0 + 0.24 + (bRow + 0.5) * (rackH - 0.32) / 4;
          b.box(ALBEDO.ceiling, 0.36, 0.045, 0.04, rx, by, rackZ + 0.29, zone, bRow % 2 ? theme.screen : EMITTER.ledWarm);
        }
      }
      // Second middle row of server racks in deep rooms (e.g. Supabase 7m deep!) facing left & right glass!
      if (D > 4.6) {
        const sideRackZ = [cz - 1.1, cz + 0.4];
        for (const rz of sideRackZ) {
          for (const [rx, fxOff] of [[x0 + 0.58, -0.30], [x1 - 0.58, 0.30]]) {
            b.box(ALBEDO.rackBody, 0.56, rackH, 0.68, rx, y0 + 0.07 + rackH * 0.5, rz, zone);
            b.box(ALBEDO.ceiling, 0.04, rackH * 0.84, 0.05, rx + fxOff, y0 + 0.07 + rackH * 0.5, rz - 0.22, zone, theme.rackLed);
            b.box(ALBEDO.ceiling, 0.04, rackH * 0.84, 0.05, rx + fxOff, y0 + 0.07 + rackH * 0.5, rz + 0.22, zone, theme.screen);
          }
        }
      }
      // Front NOC monitoring console close to front windows
      if (D > 1.8) {
        const dW = Math.min(W * 0.72, 3.8);
        const dz = z1 - Math.min(D * 0.26, 1.05);
        b.box(ALBEDO.rugTeal, dW + 0.6, 0.02, Math.min(D * 0.40, 1.5), cx, y0 + 0.08, dz, zone);
        b.box(ALBEDO.whiteDesk, dW, 0.07, 0.66, cx, y0 + deskH, dz, zone);
        b.box(ALBEDO.metal, 0.06, deskH - 0.05, 0.56, cx - dW * 0.44, y0 + deskH * 0.5, dz, zone);
        b.box(ALBEDO.metal, 0.06, deskH - 0.05, 0.56, cx + dW * 0.44, y0 + deskH * 0.5, dz, zone);
        b.box(ALBEDO.screenBg, dW * 0.66, 0.48 * fScale, 0.05, cx, y0 + deskH + 0.32 * fScale, dz - 0.14, zone);
        b.box(ALBEDO.ceiling, dW * 0.60, 0.38 * fScale, 0.04, cx, y0 + deskH + 0.32 * fScale, dz - 0.10, zone, theme.screen);
        for (const cxOff of [-dW * 0.26, 0, dW * 0.26]) {
          b.box(theme.chair, 0.42, 0.07, 0.40, cx + cxOff, y0 + chairH, dz + 0.40, zone);
          b.box(theme.chair, 0.42, 0.38 * fScale, 0.07, cx + cxOff, y0 + chairH + 0.22 * fScale, dz + 0.58, zone);
        }
      }
    } else if (theme.style === 'library') {
      // Backlit oak bookshelves + warm library reading tables + glowing brass banker lamps on BOTH front & back bays!
      const shelfH = Math.min(H - 0.24, 2.05 * fScale);
      const shelfZ = env.hasBackWin ? cz - 0.10 : z0 + 0.34;
      const shelfW = Math.min(W - 0.42, 4.6);
      b.box(ALBEDO.darkWood, shelfW, shelfH, 0.34, cx, y0 + 0.07 + shelfH * 0.5, shelfZ, zone);
      b.box(ALBEDO.ceiling, shelfW * 0.92, 0.05, 0.05, cx, y0 + 0.07 + shelfH - 0.05, shelfZ + 0.17, zone, EMITTER.ledWarm);
      if (env.hasBackWin) {
        b.box(ALBEDO.ceiling, shelfW * 0.92, 0.05, 0.05, cx, y0 + 0.07 + shelfH - 0.05, shelfZ - 0.17, zone, EMITTER.ledWarm);
      }
      const bookCols = [ALBEDO.accent, ALBEDO.emerald, ALBEDO.mustard, ALBEDO.skyBlue, ALBEDO.fabric];
      const rows = Math.max(3, Math.floor(shelfH / 0.42));
      for (let r = 0; r < rows; r++) {
        const by = y0 + 0.20 + r * (shelfH - 0.26) / rows;
        const spanW = shelfW - 0.22;
        const segs = 5;
        for (let s = 0; s < segs; s++) {
          const bx = cx + ((s + 0.5) / segs - 0.5) * spanW;
          b.box(bookCols[(r + s) % bookCols.length], spanW / segs - 0.06, 0.22 * fScale, 0.24, bx, by + 0.11 * fScale, shelfZ + 0.06, zone);
        }
      }
      // Front reading table + glowing banker's lamps
      const tW = Math.min(W * 0.68, 3.2);
      const tz = z1 - Math.min(D * 0.28, 1.00);
      b.box(ALBEDO.rugWarm, tW + 0.6, 0.02, Math.min(D * 0.42, 1.5), cx, y0 + 0.08, tz, zone);
      b.box(ALBEDO.oakDesk, tW, 0.07, 0.80, cx, y0 + deskH, tz, zone);
      for (const sx of [-tW * 0.42, tW * 0.42]) {
        b.box(ALBEDO.darkWood, 0.08, deskH - 0.05, 0.68, cx + sx, y0 + deskH * 0.5, tz, zone);
      }
      const lampOffsets = tW > 1.8 ? [-tW * 0.26, tW * 0.26] : [0];
      for (const lx of lampOffsets) {
        b.cyl(ALBEDO.brass, 0.04, 0.10, 0.26 * fScale, cx + lx, y0 + deskH + 0.14 * fScale, tz, zone, 8);
        b.cyl(ALBEDO.ceiling, 0.15, 0.22, 0.14 * fScale, cx + lx, y0 + deskH + 0.30 * fScale, tz, zone, 10, EMITTER.amberGlow);
      }
      // Rear lounge armchairs + floor lamp when room has rear windows!
      if (env.hasBackWin && D > 3.0) {
        const rz = z0 + 0.78;
        b.box(ALBEDO.emerald, Math.min(W * 0.45, 1.45), 0.32 * fScale, 0.56, cx, y0 + 0.07 + 0.16 * fScale, rz, zone);
        const flH = Math.min(H - 0.42, 1.32 * fScale);
        b.cyl(ALBEDO.brass, 0.02, 0.09, flH, cx + Math.min(W * 0.32, 1.1), y0 + 0.07 + flH * 0.5, rz, zone, 6);
        b.cyl(ALBEDO.ceiling, 0.13, 0.18, 0.20 * fScale, cx + Math.min(W * 0.32, 1.1), y0 + 0.07 + flH, rz, zone, 8, EMITTER.amberGlow);
      }
    } else {
      // HQ-Style Creative Studio / AI Team / Telegram Comms / Hermes 360° Lab / Google / Drive / Project Studios:
      // 1. Giant backlit HDR feature wall / Cinema & Storyboard Monitor (double-sided for 360° glass rooms!)
      const boardW = Math.min(W * 0.56, 3.6);
      const boardH = Math.min(H * 0.46, 1.25 * fScale);
      const boardZ = env.hasBackWin ? cz - 0.10 : z0 + 0.34;
      b.box(ALBEDO.metal, boardW + 0.14, boardH + 0.14, 0.09, cx, y0 + H * 0.54, boardZ, zone);
      b.box(ALBEDO.ceiling, boardW, boardH, 0.05, cx, y0 + H * 0.54, boardZ + 0.05, zone, theme.screen);
      if (env.hasBackWin) {
        b.box(ALBEDO.ceiling, boardW, boardH, 0.05, cx, y0 + H * 0.54, boardZ - 0.05, zone, theme.rackLed);
      }

      // 2. Front-bay window-facing creative workstations + bright dual HDR screens + desk lamps + chairs
      const deskCount = Math.max(1, Math.min(3, Math.floor((W - 0.4) / 1.65)));
      const dZ = z1 - Math.min(D * 0.28, 1.18);
      const dW = Math.min(1.42, (W - 0.5) / deskCount - 0.18);
      b.box(ALBEDO.rugWarm, Math.min(W * 0.82, deskCount * 1.80), 0.02, Math.min(D * 0.40, 1.75), cx, y0 + 0.08, dZ, zone);
      for (let i = 0; i < deskCount; i++) {
        const dx = deskCount === 1 ? cx : T.MathUtils.lerp(x0 + dW * 0.5 + 0.34, x1 - dW * 0.5 - 0.34, i / (deskCount - 1));
        b.box(theme.style === 'collab' ? ALBEDO.whiteDesk : ALBEDO.oakDesk, dW, 0.06, 0.70, dx, y0 + deskH, dZ, zone);
        b.box(ALBEDO.metal, 0.05, deskH - 0.05, 0.60, dx - dW * 0.42, y0 + deskH * 0.5, dZ, zone);
        b.box(ALBEDO.metal, 0.05, deskH - 0.05, 0.60, dx + dW * 0.42, y0 + deskH * 0.5, dZ, zone);
        const monW = Math.min(0.72, dW * 0.58);
        b.box(ALBEDO.screenBg, monW, 0.40 * fScale, 0.05, dx, y0 + deskH + 0.26 * fScale, dZ - 0.14, zone);
        b.box(ALBEDO.ceiling, monW * 0.90, 0.32 * fScale, 0.04, dx, y0 + deskH + 0.26 * fScale, dZ - 0.10, zone, i % 2 ? theme.rackLed : theme.screen);
        if (i === 0 || i === deskCount - 1) {
          b.cyl(ALBEDO.brass, 0.03, 0.07, 0.20 * fScale, dx + dW * 0.32, y0 + deskH + 0.12 * fScale, dZ + 0.10, zone, 6);
          b.cyl(ALBEDO.ceiling, 0.09, 0.13, 0.10 * fScale, dx + dW * 0.32, y0 + deskH + 0.24 * fScale, dZ + 0.10, zone, 8, EMITTER.amberGlow);
        }
        const cCol = theme.style === 'collab'
          ? [ALBEDO.accent, ALBEDO.mustard, ALBEDO.skyBlue][i % 3]
          : theme.chair;
        b.box(cCol, 0.42, 0.07, 0.40, dx, y0 + chairH, dZ + 0.40, zone);
        b.box(cCol, 0.42, 0.40 * fScale, 0.07, dx, y0 + chairH + 0.23 * fScale, dZ + 0.58, zone);
      }

      // 3. Rear-bay furnishings for deep / 360° glass rooms (so rear & side windows are NEVER empty!)
      if (D > 3.4 && (env.hasBackWin || env.hasSideWin)) {
        const rz = z0 + Math.min(D * 0.24, 1.05);
        const mtW = Math.min(W * 0.58, 2.8);
        b.box(ALBEDO.rugTeal, mtW + 0.6, 0.02, 1.35, cx, y0 + 0.08, rz, zone);
        b.box(ALBEDO.oakDesk, mtW, 0.07, 0.78, cx, y0 + deskH, rz, zone);
        b.box(ALBEDO.darkWood, 0.08, deskH - 0.05, 0.64, cx - mtW * 0.38, y0 + deskH * 0.5, rz, zone);
        b.box(ALBEDO.darkWood, 0.08, deskH - 0.05, 0.64, cx + mtW * 0.38, y0 + deskH * 0.5, rz, zone);
        b.cyl(ALBEDO.brass, 0.04, 0.09, 0.24 * fScale, cx, y0 + deskH + 0.14 * fScale, rz, zone, 8);
        b.cyl(ALBEDO.ceiling, 0.14, 0.20, 0.12 * fScale, cx, y0 + deskH + 0.28 * fScale, rz, zone, 8, EMITTER.amberGlow);
      }

      // 4. Corner VIP lounge sofa + warm standing floor lamp + indoor potted ficus tree
      if (W > 2.6 && D > 2.4) {
        const px = x1 - 0.42, pz = z1 - 0.42;
        b.cyl(ALBEDO.pot, 0.18, 0.14, 0.30 * fScale, px, y0 + 0.07 + 0.15 * fScale, pz, zone, 8);
        b.cyl(ALBEDO.plant, 0.09, 0.32, 0.72 * fScale, px, y0 + 0.07 + 0.64 * fScale, pz, zone, 8);
      }
      if (W > 3.2 && D > 2.8) {
        const sx = x0 + 0.88, sz = z1 - 0.66;
        b.box(ALBEDO.rugTeal, 1.60, 0.02, 1.05, sx, y0 + 0.08, sz, zone);
        b.box(theme.accent, 1.28, 0.32 * fScale, 0.58, sx, y0 + 0.07 + 0.16 * fScale, sz - 0.08, zone);
        b.box(theme.accent, 1.28, 0.34 * fScale, 0.13, sx, y0 + 0.07 + 0.40 * fScale, sz - 0.32, zone);
        const flx = sx - 0.68, flz = sz - 0.18;
        const flH = Math.min(H - 0.45, 1.38 * fScale);
        b.cyl(ALBEDO.brass, 0.02, 0.09, flH, flx, y0 + 0.07 + flH * 0.5, flz, zone, 6);
        b.cyl(ALBEDO.ceiling, 0.14, 0.19, 0.22 * fScale, flx, y0 + 0.07 + flH, flz, zone, 8, EMITTER.amberGlow);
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
 *  - Builds & attaches the building's 1-draw-call HQ-grade pre-baked HDR 3D interior showcase!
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
      // Skip thin colonnade pillars / vertical mullions (e.g. Oracle 0.36x0.32 sandstone piers) so only real solid walls get cut!
      const isThinColumn = size.x < 0.65 && size.z < 0.65;
      if (!isThinColumn && size.y >= 0.7 && (size.x >= 0.7 || size.z >= 0.7)) {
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

  // Bespoke handcrafted HQ-grade interior & exact cutout override for Oracle Cloud!
  const isOracleBespoke = themeKey === 'oracle';

  // Expand 4-sided glass wraps (e.g. Hermes glazedShell) into BOTH Z-face & X-face cutout boxes;
  // extend inward by 0.56m so thick exterior Travertine / rounded walls behind glass are 100% cleanly cut!
  const rawCutBoxes = isOracleBespoke ? getOracleLocalCutoutBoxes() : [];
  if (!isOracleBespoke) for (const w of localWins) {
    const b = w.box;
    if (w.isWrapShell) {
      rawCutBoxes.push({
        cx: w.center.x, cy: w.center.y, cz: w.center.z,
        hx: Math.max(0.05, w.size.x * 0.5 - 0.04),
        hy: Math.max(0.05, w.size.y * 0.5 - 0.02),
        hz: w.size.z * 0.5 + 0.24,
        isZFace: true
      });
      rawCutBoxes.push({
        cx: w.center.x, cy: w.center.y, cz: w.center.z,
        hx: w.size.x * 0.5 + 0.24,
        hy: Math.max(0.05, w.size.y * 0.5 - 0.02),
        hz: Math.max(0.05, w.size.z * 0.5 - 0.04),
        isZFace: false
      });
    } else if (w.isZFace) {
      const outSign = w.center.z >= totalCenter.z ? 1 : -1;
      const zLo = outSign > 0 ? b.min.z - 0.56 : b.min.z - 0.08;
      const zHi = outSign > 0 ? b.max.z + 0.08 : b.max.z + 0.56;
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
      const xLo = outSign > 0 ? b.min.x - 0.56 : b.min.x - 0.08;
      const xHi = outSign > 0 ? b.max.x + 0.08 : b.max.x + 0.56;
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

  // Allocate contiguous window slots in the shared global Campus Cutout uniform array (max 32 per building)
  const avail = MAX_CAMPUS_CUT_WINS - campusNightShellUniformsTSL.allocatedCount;
  if (avail <= 0) return null;
  const maxForThis = Math.min(rawCutBoxes.length, avail, 32);
  const startIdx = campusNightShellUniformsTSL.allocatedCount;
  const endIdx = startIdx + maxForThis;
  campusNightShellUniformsTSL.allocatedCount = endIdx;
  const localCutBoxes = rawCutBoxes.slice(0, maxForThis);

  // Build room envelopes PER SOLID BLOCK (every main wing, L-wing & penthouse!) AND per freestanding glass crown
  // so ZERO rooms, wings, or floors are ever left empty!
  const floorEnvelopes = [];
  if (!isOracleBespoke) {
    const coveredWinSet = new Set();

    for (const sb of solidBoxes) {
      const envBox = sb.box;
      const bW = envBox.max.x - envBox.min.x;
      const bH = envBox.max.y - envBox.min.y;
      const bD = envBox.max.z - envBox.min.z;
      if (bW < 1.2 || bD < 1.2 || bH < 0.9) continue;

      // Gather all windows with real vertical overlap (>= 0.25m) touching this specific solid room/wing block
      const sbWins = localWins.filter(w =>
        w.box.max.x >= envBox.min.x - 0.55 && w.box.min.x <= envBox.max.x + 0.55 &&
        w.box.max.z >= envBox.min.z - 0.55 && w.box.min.z <= envBox.max.z + 0.55 &&
        (Math.min(w.box.max.y, envBox.max.y) - Math.max(w.box.min.y, envBox.min.y)) >= 0.25
      );
      if (!sbWins.length) continue;

      // Skip rooftop equipment boxes that only graze a wider 360° glass crown (e.g. Hermes S2 grazing W2!)
      const onlyGrazesLargerWrap = sbWins.every(w =>
        w.isWrapShell && (w.size.x > bW * 1.25 || w.size.z > bD * 1.25)
      );
      if (onlyGrazesLargerWrap) continue;

      sbWins.forEach(w => coveredWinSet.add(w));
      const inset = Math.min(0.22, Math.min(bW, bD) * 0.08);
      const midZ = (envBox.min.z + envBox.max.z) * 0.5;

      // Separate regular punched floor windows (< 3.0m tall) from full-height curtain walls (>= 3.0m tall)
      const punchedWins = sbWins.filter(w => w.size.y < 3.0);
      const bands = [];

      if (punchedWins.length && bH > 3.4) {
        // Cluster punched floor windows vertically -> yields exact 4 stories on Supabase, 3 stories on AI Team!
        const sortedP = [...punchedWins].sort((a, b) => a.center.y - b.center.y);
        const cls = [];
        for (const w of sortedP) {
          const last = cls[cls.length - 1];
          if (last && Math.abs(w.center.y - last.avgY) < 1.35) {
            last.wins.push(w);
            last.minY = Math.min(last.minY, w.box.min.y);
            last.maxY = Math.max(last.maxY, w.box.max.y);
            last.avgY = last.wins.reduce((s, it) => s + it.center.y, 0) / last.wins.length;
          } else {
            cls.push({ wins: [w], minY: w.box.min.y, maxY: w.box.max.y, avgY: w.center.y });
          }
        }
        for (let ci = 0; ci < cls.length; ci++) {
          const cl = cls[ci], prev = cls[ci - 1], next = cls[ci + 1];
          const y0 = prev ? (prev.maxY + cl.minY) * 0.5 : envBox.min.y + 0.08;
          const y1 = next ? (cl.maxY + next.minY) * 0.5 : envBox.max.y - 0.08;
          if (y1 - y0 >= 0.85) bands.push({ y0, y1, wins: [...cl.wins, ...sbWins.filter(w => w.size.y >= 3.0)] });
        }
      }

      if (!bands.length) {
        // Single-floor room block (Documents S0..S4, Drive S0..S2, Google S0..S4, Project S0..S1, AI S1)
        // OR tall curtain-wall-only hall (Telegram S0 5.0m -> 2 stories)
        const nSub = bH > 3.95 ? Math.max(2, Math.min(4, Math.round(bH / 2.35))) : 1;
        const innerY0 = envBox.min.y + 0.08;
        const innerY1 = envBox.max.y - 0.08;
        const subH = (innerY1 - innerY0) / nSub;
        for (let si = 0; si < nSub; si++) {
          const y0 = innerY0 + si * subH + (si > 0 ? 0.05 : 0);
          const y1 = innerY0 + (si + 1) * subH - (si < nSub - 1 ? 0.05 : 0);
          if (y1 - y0 >= 0.72) bands.push({ y0, y1, wins: sbWins });
        }
      }

      for (const band of bands) {
        const hasWrap = band.wins.some(w => w.isWrapShell);
        const hasFrontWin = hasWrap || band.wins.some(w => w.isZFace && w.center.z > midZ);
        const hasBackWin = hasWrap || band.wins.some(w => w.isZFace && w.center.z < midZ);
        const hasSideWin = hasWrap || band.wins.some(w => !w.isZFace);
        floorEnvelopes.push({
          x0: envBox.min.x + inset,
          x1: envBox.max.x - inset,
          z0: envBox.min.z + inset,
          z1: envBox.max.z - inset,
          y0: band.y0,
          y1: band.y1,
          hasFrontWin,
          hasBackWin,
          hasSideWin
        });
      }
    }

    // Also furnish any freestanding 360° glass crowns not enclosed by a solid shell (e.g. Hermes top glass crown W2!)
    for (const w of localWins) {
      if (coveredWinSet.has(w)) continue;
      if (w.isWrapShell && w.size.x >= 1.8 && w.size.z >= 1.8 && w.size.y >= 1.2) {
        const inset = Math.min(0.20, Math.min(w.size.x, w.size.z) * 0.08);
        floorEnvelopes.push({
          x0: w.box.min.x + inset,
          x1: w.box.max.x - inset,
          z0: w.box.min.z + inset,
          z1: w.box.max.z - inset,
          y0: w.box.min.y + 0.08,
          y1: w.box.max.y - 0.08,
          hasFrontWin: true,
          hasBackWin: true,
          hasSideWin: true
        });
      }
    }
  }

  const showcaseMesh = isOracleBespoke
    ? buildOracleNightShowcaseMesh()
    : buildThemedInteriorMesh(floorEnvelopes, themeKey);
  if (!showcaseMesh) return null;
  showcaseMesh.visible = false;
  rawBuilding.add(showcaseMesh);

  // For Oracle bespoke cutout, ONLY apply cutout shader to large solid body walls (keep parapet/penthouse/columns crisp!)
  const activeWallCandidates = isOracleBespoke
    ? wallCandidates.filter(wc => wc.size.x >= 4.0 && wc.size.z >= 4.0 && wc.size.y >= 3.0)
    : wallCandidates;

  // Swap glass meshes onto a per-building cloned `glass-campus` material (1 shared WebGPU pipeline!)
  const glassMatCache = new Map();
  const glassMats = [];
  for (const gm of glassMeshes) {
    const orig = gm.material;
    let cMat = glassMatCache.get(orig.uuid);
    if (!cMat) {
      cMat = orig.clone();
      cMat.userData = { ...(orig.userData || {}), archSurfaceApplied: null, noDedup: true, campusInteriorParallax: true, glassWalkFade: 0.0 };
      cMat = applyArchSurfaceTSL(cMat, 'glass-campus');
      glassMatCache.set(orig.uuid, cMat);
      glassMats.push(cMat);
    }
    gm.material = cMat;
  }

  // Swap exterior wall meshes onto per-building cached cutout wall materials (1 shared WebGPU pipeline!)
  const wallMatCache = new Map();
  const cutoutMats = [];
  for (const wc of activeWallCandidates) {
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
 * Syncs world-space cutout window boxes for one Campus building from its LIVE `matrixWorld`.
 * Mirrors `updateHqNightShellTransform` & `updateBankNightShellTransform` so `masterplan.json`
 * relocations (Step 7) and live Campus Editor drags/rotations ALWAYS align cutouts 1:1!
 */
export function updateCampusBuildingNightShellTransform(entry) {
  const meta = entry?.meta;
  const buildingRoot = entry?.root;
  if (!buildingRoot || !meta) return;
  buildingRoot.updateMatrixWorld(true);
  const frameRef = meta.showcaseMesh || buildingRoot;
  frameRef.updateMatrixWorld(true);
  entry.frameRef = frameRef;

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
}

/**
 * Call AFTER `A.fit(...)`, `g.position`, `g.rotation.y`, `batchStaticGroup`, and `g.updateMatrixWorld(true)`!
 * Gathers FINAL rendered glass & cutout wall materials post-mergeBuilding/batchStaticGroup and syncs
 * initial world-space cutout coordinates.
 */
export function finalizeCampusBuildingNightShowcase(buildingRoot, meta) {
  if (!buildingRoot || !meta) return null;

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

  const entry = {
    root: buildingRoot,
    frameRef: meta.showcaseMesh || buildingRoot,
    meta,
    nightNear: false,
    walkAlpha: 0,
    walkOn: false
  };
  updateCampusBuildingNightShellTransform(entry);
  return entry;
}

/**
 * Toggles a Campus building's see-through 3D interior showcase (Night LOD near OR Daytime Walk proximity).
 */
export function setCampusNightShowcaseState(entry, showInterior) {
  if (!entry || !entry.meta) return;
  const { meta } = entry;
  const show = !!showInterior;

  if (show) {
    // Re-sync live world transform identically to HQ & Bank (picks up Step-7 masterplan.json moves & live edits!)
    updateCampusBuildingNightShellTransform(entry);
  }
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
