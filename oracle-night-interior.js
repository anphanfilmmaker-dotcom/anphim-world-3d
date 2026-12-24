/**
 * oracle-night-interior.js
 * Bespoke 3-Story Architectural Interior Showcase for AN PHIM's Oracle Cloud Building
 * (built with the EXACT same HDR pre-baked radiosity engine, subdivided smooth light-pool meshes,
 *  EMITTER_BOOST intensities, and live single-shell auto-cutout technique as hq-night-interior.js!):
 *   - Floor 1 (Y: 0.43..2.26m): Grand Sandstone Colonnade Lobby + Reception Desk (aligned to Orange Canopy Door
 *                                at X=-3.2) + West Glass Corner VIP Lounge + Center Elevator Core + East Glass Wing
 *                                Campus Fiber-Optic Connection Patch Bay.
 *   - Floor 2 (Y: 2.40..4.18m): Dual Cloud Server Halls matching floor-plans.js — West Hermes AI Compute Cluster
 *                                (Cyan/Gold HDR rails) + East Telegram Bot Cloud Cluster (Sky-Cyan/Coral rails)
 *                                + Front Diagnostic & Bot-Traffic Monitoring Consoles behind F2 Ribbon Windows.
 *   - Floor 3 (Y: 4.34..6.16m): Panoramic Oracle Cloud NOC Command Center (curved ops deck + giant 3-panel HDR
 *                                telemetry wall behind F3 Ribbon Windows) + West Executive Glass Lounge + East
 *                                Exadata High-Availability Server Monoliths behind rounded glass wings.
 *
 * Performance: 1 static draw call, 0 real-time PointLights, 0 extra WebGPU pipelines (reuses shared
 * `glass-campus` & `applyCampusNightShellCutoutTSL`!).
 */
import * as T from 'three';
import { mergeGeometries } from './vendor/BufferGeometryUtils.js';

// Linear surface albedos matched 1:1 to hq-night-interior.js
const ALBEDO = {
  wall:        [0.95, 0.88, 0.76],
  wallWarm:    [0.88, 0.78, 0.65],
  ceiling:     [0.96, 0.92, 0.84],
  stoneFloor:  [0.86, 0.79, 0.67],
  woodFloor:   [0.64, 0.42, 0.22],
  slateFloor:  [0.24, 0.28, 0.34],
  darkWood:    [0.34, 0.19, 0.10],
  oakDesk:     [0.72, 0.50, 0.28],
  whiteDesk:   [0.93, 0.90, 0.85],
  fabric:      [0.92, 0.84, 0.70],
  coral:       [0.95, 0.34, 0.14],
  oracleRed:   [0.92, 0.22, 0.14],
  emerald:     [0.16, 0.50, 0.38],
  skyBlue:     [0.24, 0.56, 0.86],
  brass:       [0.88, 0.68, 0.34],
  steelDoor:   [0.64, 0.70, 0.76],
  metal:       [0.15, 0.18, 0.22],
  rackBody:    [0.12, 0.15, 0.20],
  screenBg:    [0.06, 0.10, 0.14],
  rugWarm:     [0.52, 0.42, 0.34],
  rugTeal:     [0.20, 0.42, 0.44],
  plant:       [0.14, 0.48, 0.20],
  pot:         [0.78, 0.68, 0.56],
};

// Exact HQ HDR emitter boost so fixtures, screens & server racks shine crisply through dark emerald night glass!
const EMITTER = {
  ledWarm:    [4.4, 3.6, 2.2],
  amberGlow:  [3.7, 2.1, 0.78],
  cyanScreen: [1.3, 2.9, 3.5],
  coralLed:   [4.1, 1.5, 0.68],
  goldLed:    [4.1, 2.8, 1.15],
  liftLed:    [1.4, 3.5, 2.8],
};

// Real 3D Architectural Lighting Plot across all 3 Oracle floors (warm hospitality + dramatic tech contrast!)
const ORACLE_LIGHTS = [
  // --- FLOOR 1: GRAND LOBBY + RECEPTION + VIP LOUNGE + FIBER PATCH BAY ---
  { floor: 1, x: -5.15, y: 2.16, z:  1.4, r: 4.8, col: [1.00, 0.74, 0.38], int: 3.1, cone: 0.48 }, // West Wing VIP Lounge Warm Key
  { floor: 1, x: -5.15, y: 2.16, z: -2.4, r: 4.5, col: [1.00, 0.78, 0.44], int: 2.6, cone: 0.45 }, // West Wing Rear Seating
  { floor: 1, x: -3.00, y: 2.18, z:  1.8, r: 5.5, col: [1.00, 0.80, 0.46], int: 3.4, cone: 0.52 }, // Reception Golden Key Spot
  { floor: 1, x:  0.00, y: 2.18, z:  1.6, r: 5.8, col: [1.00, 0.82, 0.52], int: 3.0, cone: 0.50 }, // Central Colonnade Lobby Pool
  { floor: 1, x:  0.00, y: 2.16, z: -2.4, r: 4.8, col: [1.00, 0.84, 0.58], int: 2.6, cone: 0.45 }, // Elevator Lobby Champagne Wash
  { floor: 1, x:  3.00, y: 2.18, z:  1.6, r: 5.2, col: [1.00, 0.76, 0.42], int: 3.0, cone: 0.48 }, // East Visitor Counter Warm Key
  { floor: 1, x:  5.15, y: 2.16, z:  1.2, r: 4.8, col: [1.00, 0.62, 0.28], int: 3.0, cone: 0.42 }, // East Glass Wing Patch-Bay Amber
  { floor: 1, x:  5.15, y: 2.16, z: -2.4, r: 4.8, col: [0.42, 0.86, 0.98], int: 2.2, cone: 0.00 }, // East Wing Fiber Rack Cyan Bounce

  // --- FLOOR 2: HERMES AI CLUSTER (WEST) + TELEGRAM BOT CLUSTER (EAST) ---
  { floor: 2, x: -5.10, y: 4.08, z:  1.4, r: 4.8, col: [1.00, 0.80, 0.46], int: 3.0, cone: 0.46 }, // West Wing Hermes Diagnostic Spot
  { floor: 2, x: -5.10, y: 4.08, z: -2.2, r: 4.6, col: [0.40, 0.86, 0.98], int: 2.4, cone: 0.00 }, // West Wing AI Rack Cyan Glow
  { floor: 2, x: -2.80, y: 4.10, z:  1.6, r: 5.4, col: [0.96, 0.90, 0.76], int: 3.1, cone: 0.50 }, // West Ribbon Window Warm Linear
  { floor: 2, x:  0.00, y: 4.08, z:  1.4, r: 5.0, col: [1.00, 0.78, 0.44], int: 2.8, cone: 0.48 }, // Center Bridge Corridor Warm Glow
  { floor: 2, x:  2.80, y: 4.10, z:  1.6, r: 5.4, col: [0.94, 0.92, 0.82], int: 3.1, cone: 0.50 }, // East Ribbon Window Warm Linear
  { floor: 2, x:  5.10, y: 4.08, z:  1.4, r: 4.8, col: [1.00, 0.72, 0.36], int: 3.0, cone: 0.46 }, // East Wing Telegram Console Warm
  { floor: 2, x:  5.10, y: 4.08, z: -2.2, r: 4.6, col: [1.00, 0.48, 0.24], int: 2.3, cone: 0.00 }, // East Wing Coral Rack Glow

  // --- FLOOR 3: PANORAMIC ORACLE CLOUD NOC COMMAND + EXECUTIVE LOUNGE + EXADATA VAULT ---
  { floor: 3, x: -5.10, y: 6.04, z:  1.2, r: 4.8, col: [1.00, 0.72, 0.34], int: 3.2, cone: 0.46 }, // West Wing Executive Lounge Golden
  { floor: 3, x: -5.10, y: 6.04, z: -2.4, r: 4.6, col: [1.00, 0.74, 0.38], int: 2.8, cone: 0.45 }, // West Wing Rear Meeting Table
  { floor: 3, x: -2.60, y: 6.06, z:  1.5, r: 5.4, col: [1.00, 0.82, 0.52], int: 3.2, cone: 0.52 }, // NOC West Deck Key
  { floor: 3, x:  0.00, y: 5.45, z: -0.6, r: 6.2, col: [0.42, 0.86, 1.00], int: 2.3, cone: 0.00 }, // Giant 3-Panel NOC Wall Screen Bounce
  { floor: 3, x:  0.00, y: 6.06, z:  1.8, r: 5.6, col: [1.00, 0.80, 0.46], int: 3.3, cone: 0.50 }, // NOC Center Command Beam
  { floor: 3, x:  2.60, y: 6.06, z:  1.5, r: 5.4, col: [1.00, 0.82, 0.52], int: 3.2, cone: 0.52 }, // NOC East Deck Key
  { floor: 3, x:  5.10, y: 6.04, z:  1.2, r: 4.8, col: [1.00, 0.52, 0.22], int: 3.2, cone: 0.42 }, // East Wing Exadata Monolith Coral Glow
  { floor: 3, x:  5.10, y: 6.04, z: -2.4, r: 4.8, col: [1.00, 0.56, 0.24], int: 2.8, cone: 0.42 }, // East Wing Rear Exadata Glow
];

const FLOOR_ZONES = {
  1: { y0: 0.43, y1: 2.26, amb: [0.19, 0.16, 0.12] },
  2: { y0: 2.40, y1: 4.18, amb: [0.15, 0.15, 0.15] },
  3: { y0: 4.34, y1: 6.16, amb: [0.17, 0.14, 0.12] },
};

function createOracleBaker() {
  const parts = [];

  function bakeGeo(rawGeo, alb, floorNum, emit = null) {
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
      const zone = FLOOR_ZONES[floorNum];
      const floorH = Math.max(0.5, zone.y1 - zone.y0);
      const lights = ORACLE_LIGHTS.filter(l => l.floor === floorNum);

      for (let i = 0; i < pos.count; i++) {
        const vx = pos.getX(i), vy = pos.getY(i), vz = pos.getZ(i);
        const nx = nor.getX(i), ny = nor.getY(i), nz = nor.getZ(i);

        const hNorm = Math.max(0, Math.min(1, (vy - zone.y0) / floorH));
        const contactAO = 0.56 + 0.44 * Math.min(1, hNorm / 0.22);
        const orientShade = ny > 0.4 ? 1.08 : ny < -0.4 ? 0.70 : 0.92;

        let lr = zone.amb[0] * contactAO * orientShade;
        let lg = zone.amb[1] * contactAO * orientShade;
        let lb = zone.amb[2] * contactAO * orientShade;

        for (let li = 0; li < lights.length; li++) {
          const L = lights[li];
          const dx = L.x - vx, dy = L.y - vy, dz = L.z - vz;
          const d2 = dx * dx + dy * dy + dz * dz;
          const r2 = L.r * L.r;
          if (d2 >= r2) continue;
          const d = Math.sqrt(d2) + 0.001;
          const t = 1.0 - d / L.r;
          const atten = t * t * (L.int / (1.0 + d2 * 0.11));

          let spotF = 1.0;
          if (L.cone > 0.01) {
            const downCos = Math.max(0, (L.y - vy) / d);
            const span = Math.max(0.15, (1.0 - L.cone) * 1.45);
            const edge = Math.max(0, (downCos - (1.0 - span)) / span);
            spotF = 0.15 + 0.85 * (edge * edge);
          }

          const ndl = (nx * dx + ny * dy + nz * dz) / d;
          const wrapDiff = Math.max(0.12, ndl * 0.62 + 0.38);
          const contrib = atten * spotF * wrapDiff;
          lr += L.col[0] * contrib;
          lg += L.col[1] * contrib;
          lb += L.col[2] * contrib;
        }

        cols[i * 3]     = Math.min(3.0, alb[0] * lr * 1.52);
        cols[i * 3 + 1] = Math.min(3.0, alb[1] * lg * 1.52);
        cols[i * 3 + 2] = Math.min(3.0, alb[2] * lb * 1.52);
      }
    }

    g.setAttribute('color', new T.BufferAttribute(cols, 3));
    parts.push(g);
  }

  return {
    box(alb, w, h, d, cx, yBottom, cz, floorNum, emit = null, ry = 0) {
      if (w < 0.01 || h < 0.01 || d < 0.01) return;
      const isSubdiv = !emit && (w > 1.8 || h > 1.8 || d > 1.8);
      const sx = isSubdiv ? Math.min(10, Math.max(1, Math.round(w / 1.05))) : 1;
      const sy = isSubdiv ? Math.min(4,  Math.max(1, Math.round(h / 1.05))) : 1;
      const sz = isSubdiv ? Math.min(10, Math.max(1, Math.round(d / 1.05))) : 1;
      const g = new T.BoxGeometry(w, h, d, sx, sy, sz);
      if (ry) g.rotateY(ry);
      g.translate(cx, yBottom + h * 0.5, cz);
      bakeGeo(g, alb, floorNum, emit);
    },
    cyl(alb, rt, rb, h, cx, yBottom, cz, floorNum, segs = 10, emit = null) {
      if (h < 0.01) return;
      const g = new T.CylinderGeometry(rt, rb, h, segs);
      g.translate(cx, yBottom + h * 0.5, cz);
      bakeGeo(g, alb, floorNum, emit);
    },
    build() {
      if (!parts.length) return null;
      const merged = mergeGeometries(parts, false);
      parts.forEach(p => p.dispose());
      if (!merged) return null;
      const MatCtor = T.MeshBasicNodeMaterial || T.MeshBasicMaterial;
      const mat = new MatCtor({ vertexColors: true, color: 0xffffff, fog: true });
      mat.userData = { preserveVertexColors: true, isSharedArchPalette: true };
      const mesh = new T.Mesh(merged, mat);
      mesh.name = 'oracle-night-showcase';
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

function addPendant(b, x, yCeil, z, floorNum, drop = 0.28) {
  b.cyl(ALBEDO.metal, 0.015, 0.015, drop, x, yCeil - drop, z, floorNum, 6);
  b.cyl(ALBEDO.brass, 0.11, 0.17, 0.08, x, yCeil - drop - 0.04, z, floorNum, 8);
  b.cyl(ALBEDO.ceiling, 0.09, 0.09, 0.10, x, yCeil - drop - 0.12, z, floorNum, 8, EMITTER.amberGlow);
}

function addServerRack(b, x, yFloor, z, h, floorNum, ledEmit, accentEmit, faceDir = 1) {
  // High-density Oracle / Cloud Server Rack facing +/-Z (or side wings!)
  b.box(ALBEDO.rackBody, 0.68, h, 0.62, x, yFloor, z, floorNum);
  b.box(ALBEDO.metal, 0.72, 0.06, 0.66, x, yFloor + h, z, floorNum);
  const fz = z + faceDir * 0.32;
  // Twin glowing vertical LED rails (visible crisply through dark emerald glass!)
  for (const sx of [-0.25, 0.25]) {
    b.box(ALBEDO.ceiling, 0.045, h * 0.86, 0.03, x + sx, yFloor + h * 0.07, fz, floorNum, ledEmit);
  }
  // Horizontal glowing blade activity bars
  for (let r = 0; r < 5; r++) {
    const by = yFloor + 0.18 + r * (h - 0.28) / 5;
    b.box(ALBEDO.ceiling, 0.38, 0.04, 0.03, x, by, fz, floorNum, r % 2 === 0 ? accentEmit : ledEmit);
  }
}

function addSideFacingRack(b, x, yFloor, z, h, floorNum, ledEmit, accentEmit, faceXDir = 1) {
  // Server rack rotated 90° so its glowing LED face looks DIRECTLY out through the West/East full-height glass wings!
  b.box(ALBEDO.rackBody, 0.62, h, 0.72, x, yFloor, z, floorNum);
  b.box(ALBEDO.metal, 0.66, 0.06, 0.76, x, yFloor + h, z, floorNum);
  const fx = x + faceXDir * 0.32;
  for (const sz of [-0.27, 0.27]) {
    b.box(ALBEDO.ceiling, 0.03, h * 0.86, 0.045, fx, yFloor + h * 0.07, z + sz, floorNum, ledEmit);
  }
  for (let r = 0; r < 5; r++) {
    const by = yFloor + 0.18 + r * (h - 0.28) / 5;
    b.box(ALBEDO.ceiling, 0.03, 0.04, 0.42, fx, by, z, floorNum, r % 2 === 0 ? accentEmit : ledEmit);
  }
}

function addWorkstation(b, x, yFloor, z, w, floorNum, screenEmit, chairAlb, faceZ = 1) {
  const deskH = 0.72;
  b.box(ALBEDO.oakDesk, w, 0.06, 0.68, x, yFloor + deskH, z, floorNum);
  b.box(ALBEDO.metal, 0.05, deskH, 0.58, x - w * 0.42, yFloor, z, floorNum);
  b.box(ALBEDO.metal, 0.05, deskH, 0.58, x + w * 0.42, yFloor, z, floorNum);
  // Dual glowing monitors (oriented outward so they shine brightly through the ribbon glass!)
  const mw = Math.min(0.68, w * 0.44);
  for (const mx of (w > 1.35 ? [-w * 0.24, w * 0.24] : [0])) {
    b.box(ALBEDO.screenBg, mw, 0.36, 0.04, x + mx, yFloor + deskH + 0.10, z - faceZ * 0.14, floorNum);
    b.box(ALBEDO.ceiling, mw * 0.88, 0.28, 0.03, x + mx, yFloor + deskH + 0.14, z - faceZ * 0.11, floorNum, screenEmit);
  }
  // Ergonomic chair
  b.box(chairAlb, 0.44, 0.08, 0.42, x, yFloor + 0.42, z + faceZ * 0.42, floorNum);
  b.box(chairAlb, 0.44, 0.40, 0.08, x, yFloor + 0.46, z + faceZ * 0.60, floorNum);
}

function addPlant(b, x, yFloor, z, floorNum, scale = 1.0) {
  b.cyl(ALBEDO.pot, 0.18 * scale, 0.14 * scale, 0.30 * scale, x, yFloor, z, floorNum, 8);
  b.cyl(ALBEDO.plant, 0.08 * scale, 0.32 * scale, 0.68 * scale, x, yFloor + 0.28 * scale, z, floorNum, 8);
}

function addFloorLamp(b, x, yFloor, z, floorNum, h = 1.32) {
  b.cyl(ALBEDO.brass, 0.02, 0.10, h, x, yFloor, z, floorNum, 6);
  b.cyl(ALBEDO.ceiling, 0.14, 0.19, 0.22, x, yFloor + h - 0.06, z, floorNum, 8, EMITTER.amberGlow);
}

function addElevatorCore(b, yFloor, yCeil, floorNum) {
  const h = yCeil - yFloor;
  // Exact elevator core location from floor-plans.js: x=0.09, z=-4.0
  b.box(ALBEDO.wallWarm, 2.10, h, 1.45, 0.05, yFloor, -3.55, floorNum);
  // Brushed steel twin elevator doors facing +Z lobby
  b.box(ALBEDO.steelDoor, 0.62, Math.min(1.62, h - 0.20), 0.06, -0.35, yFloor, -2.81, floorNum);
  b.box(ALBEDO.steelDoor, 0.62, Math.min(1.62, h - 0.20), 0.06,  0.45, yFloor, -2.81, floorNum);
  // Glowing horizontal champagne/emerald header above elevator doors
  b.box(ALBEDO.ceiling, 1.56, 0.07, 0.05, 0.05, yFloor + Math.min(1.68, h - 0.14), -2.79, floorNum, EMITTER.liftLed);
}

function addFloorShell(b, floorNum, floorAlb, yFloor, yCeil) {
  // Inset safely from Oracle's rounded glass wing corners (FL/BL r=0.45m, FR/BR r=0.35m) so 0 verts poke out!
  // Main center slab: X [-4.65..+4.65], Z [-4.45..+3.24]
  b.box(floorAlb, 9.30, 0.07, 7.68, 0.0, yFloor - 0.04, -0.60, floorNum);
  b.box(ALBEDO.ceiling, 9.30, 0.06, 7.68, 0.0, yCeil - 0.03, -0.60, floorNum);
  // West & East glass wing slabs (recessed 0.34m from Z ends to clear rounded r=0.45m corners cleanly!)
  for (const sx of [-5.22, 5.22]) {
    b.box(floorAlb, 1.28, 0.07, 7.06, sx, yFloor - 0.04, -0.66, floorNum);
    b.box(ALBEDO.ceiling, 1.28, 0.06, 7.06, sx, yCeil - 0.03, -0.66, floorNum);
  }

  // Timber ceiling acoustic slats spanning across center hall
  for (let x = -4.0; x <= 4.01; x += 1.0) {
    b.box(ALBEDO.darkWood, 0.09, 0.07, 6.8, x, yCeil - 0.09, -0.50, floorNum);
  }

  // Bright HDR Perimeter Ceiling LED Coves right behind Front Ribbon/Colonnade Glass AND both Side Glass Wings!
  b.box(ALBEDO.ceiling, 8.60, 0.06, 0.08,  0.0, yCeil - 0.09,  3.12, floorNum, EMITTER.ledWarm); // Front glass cove
  b.box(ALBEDO.ceiling, 0.08, 0.06, 6.50, -5.72, yCeil - 0.09, -0.66, floorNum, EMITTER.ledWarm); // West glass wing cove
  b.box(ALBEDO.ceiling, 0.08, 0.06, 6.50,  5.72, yCeil - 0.09, -0.66, floorNum, EMITTER.ledWarm); // East glass wing cove

  // Warm rear interior plaster wall (at Z=-4.42, behind elevator core — leaves glass wings 100% open!)
  const h = yCeil - yFloor;
  b.box(ALBEDO.wall, 9.10, h - 0.06, 0.14, 0.0, yFloor + 0.03, -4.38, floorNum);
  addElevatorCore(b, yFloor, yCeil, floorNum);
}

/**
 * Builds Oracle Cloud's bespoke 1-draw-call HDR pre-baked 3-story 3D interior mesh.
 */
export function buildOracleNightShowcaseMesh() {
  const b = createOracleBaker();

  // =========================================================================
  // FLOOR 1 (Y: 0.43 .. 2.26m) — GRAND COLONNADE LOBBY, RECEPTION & FIBER HUB
  // =========================================================================
  {
    const y0 = 0.43, y1 = 2.26;
    addFloorShell(b, 1, ALBEDO.stoneFloor, y0, y1);

    // Sculptural Reception Counter aligned directly inside the Orange Entrance Canopy (X=-3.2, Z=+3.46)
    b.box(ALBEDO.rugWarm, 3.6, 0.02, 2.2, -2.6, y0 + 0.03, 1.35, 1);
    b.box(ALBEDO.whiteDesk, 2.65, 0.92, 0.68, -2.75, y0 + 0.03, 1.25, 1);
    b.box(ALBEDO.darkWood, 2.72, 0.07, 0.76, -2.75, y0 + 0.95, 1.25, 1);
    // Glowing Oracle Coral-Amber LED under-counter hospitality strip facing front glass!
    b.box(ALBEDO.ceiling, 2.48, 0.07, 0.04, -2.75, y0 + 0.84, 1.60, 1, EMITTER.coralLed);
    // Glowing reception monitors
    b.box(ALBEDO.screenBg, 0.56, 0.32, 0.04, -3.25, y0 + 1.04, 1.15, 1);
    b.box(ALBEDO.ceiling,  0.48, 0.24, 0.03, -3.25, y0 + 1.08, 1.18, 1, EMITTER.cyanScreen);
    b.box(ALBEDO.screenBg, 0.56, 0.32, 0.04, -2.25, y0 + 1.04, 1.15, 1);
    b.box(ALBEDO.ceiling,  0.48, 0.24, 0.03, -2.25, y0 + 1.08, 1.18, 1, EMITTER.cyanScreen);

    // Backlit Walnut Acoustic Feature Wall behind Reception with glowing Oracle Brand Stripe
    b.box(ALBEDO.darkWood, 3.2, 1.65, 0.12, -2.75, y0 + 0.05, -0.55, 1);
    b.box(ALBEDO.ceiling,  2.4, 0.16, 0.05, -2.75, y0 + 1.15, -0.47, 1, EMITTER.coralLed);

    // Center Lobby Display Island + Visitor Seating visible through front sandstone colonnade
    b.box(ALBEDO.rugTeal, 2.8, 0.02, 2.2, 0.3, y0 + 0.03, 1.55, 1);
    b.box(ALBEDO.coral,   1.85, 0.36, 0.68, 0.3, y0 + 0.05, 1.10, 1);
    b.box(ALBEDO.coral,   1.85, 0.38, 0.14, 0.3, y0 + 0.36, 0.80, 1);
    b.box(ALBEDO.oakDesk, 1.15, 0.34, 0.62, 0.3, y0 + 0.05, 2.05, 1);

    // West Full-Height Glass Wing (X: -5.65..-4.70) — Warm VIP Corner Lounge & Café Bar
    b.box(ALBEDO.rugWarm, 1.05, 0.02, 4.6, -5.20, y0 + 0.03, -0.4, 1);
    b.box(ALBEDO.fabric,  0.62, 0.36, 1.85, -5.05, y0 + 0.05,  1.2, 1);
    b.box(ALBEDO.fabric,  0.14, 0.38, 1.85, -4.78, y0 + 0.34,  1.2, 1);
    b.box(ALBEDO.oakDesk, 0.56, 0.34, 1.05, -5.50, y0 + 0.05,  1.2, 1);
    addFloorLamp(b, -5.42, y0 + 0.04, 2.35, 1, 1.38);
    addPlant(b, -5.32, y0 + 0.04, -0.25, 1, 1.05);
    // West Wing rear hospitality cafe counter
    b.box(ALBEDO.darkWood, 0.62, 0.90, 2.10, -5.12, y0 + 0.04, -2.15, 1);
    b.box(ALBEDO.ceiling,  0.04, 0.07, 1.90, -5.44, y0 + 0.82, -2.15, 1, EMITTER.amberGlow);

    // East Wing & East Lobby (X: +2.2..+5.65) — Campus Backbone Fiber-Optic Patch Cabinets
    b.box(ALBEDO.whiteDesk, 2.20, 0.72, 0.72, 2.85, y0 + 0.04, 1.65, 1);
    b.box(ALBEDO.screenBg,  1.25, 0.42, 0.05, 2.85, y0 + 0.82, 1.50, 1);
    b.box(ALBEDO.ceiling,   1.15, 0.34, 0.04, 2.85, y0 + 0.86, 1.54, 1, EMITTER.coralLed);
    for (const rz of [-2.8, -1.6, -0.4, 0.8, 2.0]) {
      addSideFacingRack(b, 5.12, y0 + 0.04, rz, 1.55, 1, EMITTER.coralLed, EMITTER.cyanScreen, 1);
    }

    // Hanging warm copper pendants along Front Colonnade & both Glass Wings
    for (const [px, pz] of [[-5.2, 1.4], [-5.2, -1.8], [-2.75, 1.4], [0.3, 1.6], [2.85, 1.6], [5.2, 1.2], [5.2, -1.8]]) {
      addPendant(b, px, y1 - 0.04, pz, 1, 0.26);
    }
  }

  // =========================================================================
  // FLOOR 2 (Y: 2.40 .. 4.18m) — HERMES AI CLUSTER (W) & TELEGRAM BOT CLOUD (E)
  // =========================================================================
  {
    const y0 = 2.40, y1 = 4.18;
    addFloorShell(b, 2, ALBEDO.slateFloor, y0, y1);

    // Bright backlit divider columns flanking the center corridor
    for (const cx of [-1.12, 1.12]) {
      b.box(ALBEDO.wallWarm, 0.16, 1.72, 4.4, cx, y0 + 0.03, -1.1, 2);
      b.box(ALBEDO.ceiling,  0.04, 0.06, 4.1, cx + (cx < 0 ? -0.09 : 0.09), y1 - 0.18, -1.1, 2, EMITTER.amberGlow);
    }

    // WEST HALL (Hermes AI Server Cluster): 2 rows of Compute Racks + Front Engineer Console
    for (const rx of [-3.9, -2.9, -1.9]) {
      addServerRack(b, rx, y0 + 0.04, -1.85, 1.52, 2, EMITTER.cyanScreen, EMITTER.goldLed, 1);
      addServerRack(b, rx, y0 + 0.04, -0.15, 1.52, 2, EMITTER.goldLed, EMITTER.cyanScreen, 1);
    }
    addWorkstation(b, -2.85, y0 + 0.04, 1.95, 2.20, 2, EMITTER.cyanScreen, ALBEDO.emerald, 1);

    // West Glass Wing (X: -5.15): Side-facing Hermes GPU Racks shining directly out West glass!
    for (const rz of [-2.8, -1.5, -0.2, 1.1]) {
      addSideFacingRack(b, -5.12, y0 + 0.04, rz, 1.52, 2, EMITTER.cyanScreen, EMITTER.goldLed, -1);
    }
    addFloorLamp(b, -5.35, y0 + 0.04, 2.30, 2, 1.28);

    // EAST HALL (Telegram Bot Cloud Cluster): 2 rows of Cloud Racks + Front Bot-Traffic Console
    for (const rx of [1.9, 2.9, 3.9]) {
      addServerRack(b, rx, y0 + 0.04, -1.85, 1.52, 2, EMITTER.cyanScreen, EMITTER.coralLed, 1);
      addServerRack(b, rx, y0 + 0.04, -0.15, 1.52, 2, EMITTER.coralLed, EMITTER.cyanScreen, 1);
    }
    addWorkstation(b, 2.85, y0 + 0.04, 1.95, 2.20, 2, EMITTER.coralLed, ALBEDO.skyBlue, 1);

    // East Glass Wing (X: +5.15): Side-facing Telegram Cloud Racks shining directly out East glass!
    for (const rz of [-2.8, -1.5, -0.2, 1.1]) {
      addSideFacingRack(b, 5.12, y0 + 0.04, rz, 1.52, 2, EMITTER.coralLed, EMITTER.cyanScreen, 1);
    }
    addPlant(b, 5.25, y0 + 0.04, 2.30, 2, 0.95);

    // Overhead bright linear LED studio light bars aligned to F2 Ribbon Windows!
    for (const lx of [-3.0, 0.0, 3.0]) {
      b.box(ALBEDO.metal,   2.10, 0.06, 0.22, lx, y1 - 0.12, 1.85, 2);
      b.box(ALBEDO.ceiling, 1.96, 0.05, 0.16, lx, y1 - 0.15, 1.85, 2, EMITTER.ledWarm);
    }
    for (const [px, pz] of [[-5.2, 1.5], [-5.2, -1.8], [5.2, 1.5], [5.2, -1.8]]) {
      addPendant(b, px, y1 - 0.04, pz, 2, 0.22);
    }
  }

  // =========================================================================
  // FLOOR 3 (Y: 4.34 .. 6.16m) — PANORAMIC ORACLE NOC COMMAND & EXADATA VAULT
  // =========================================================================
  {
    const y0 = 4.34, y1 = 6.16;
    addFloorShell(b, 3, ALBEDO.woodFloor, y0, y1);

    // Giant 3-Panel HDR Cloud Topology Wall-of-Screens right behind the NOC deck (visible through F3 Ribbon Windows!)
    b.box(ALBEDO.metal, 6.40, 1.18, 0.10, 0.0, y0 + 0.42, -1.45, 3);
    b.box(ALBEDO.ceiling, 1.85, 0.98, 0.05, -2.05, y0 + 0.52, -1.39, 3, EMITTER.coralLed);
    b.box(ALBEDO.ceiling, 2.10, 0.98, 0.05,  0.00, y0 + 0.52, -1.39, 3, EMITTER.cyanScreen);
    b.box(ALBEDO.ceiling, 1.85, 0.98, 0.05,  2.05, y0 + 0.52, -1.39, 3, EMITTER.goldLed);

    // Panoramic Tiered NOC Command Desks facing F3 Ribbon Windows
    b.box(ALBEDO.rugTeal, 7.6, 0.02, 2.4, 0.0, y0 + 0.03, 1.45, 3);
    addWorkstation(b, -2.55, y0 + 0.04, 1.55, 1.90, 3, EMITTER.coralLed,   ALBEDO.coral,   1);
    addWorkstation(b,  0.00, y0 + 0.04, 1.80, 2.10, 3, EMITTER.cyanScreen, ALBEDO.emerald, 1);
    addWorkstation(b,  2.55, y0 + 0.04, 1.55, 1.90, 3, EMITTER.goldLed,    ALBEDO.skyBlue, 1);

    // West Glass Wing (X: -5.20) — Executive Sky Lounge & Strategy Table (warm amber hospitality contrast!)
    b.box(ALBEDO.rugWarm, 1.10, 0.02, 4.8, -5.20, y0 + 0.03, -0.4, 3);
    b.box(ALBEDO.coral,   0.62, 0.36, 1.85, -5.02, y0 + 0.04,  1.1, 3);
    b.box(ALBEDO.coral,   0.14, 0.38, 1.85, -4.74, y0 + 0.34,  1.1, 3);
    b.box(ALBEDO.oakDesk, 0.58, 0.72, 1.65, -5.20, y0 + 0.04, -1.75, 3);
    // Warm glowing brass banker lamp on Executive Table
    b.cyl(ALBEDO.brass,   0.04, 0.10, 0.24, -5.20, y0 + 0.76, -1.75, 3, 8);
    b.cyl(ALBEDO.ceiling, 0.15, 0.20, 0.14, -5.20, y0 + 0.98, -1.75, 3, 8, EMITTER.amberGlow);
    addFloorLamp(b, -5.42, y0 + 0.04, 2.32, 3, 1.36);
    addPlant(b, -5.32, y0 + 0.04, -0.25, 3, 1.0);

    // East Glass Wing (X: +5.15) — Flagship Oracle Exadata Coral-Red Monolith Racks!
    for (const rz of [-2.8, -1.4, 0.0, 1.4]) {
      addSideFacingRack(b, 5.12, y0 + 0.04, rz, 1.56, 3, EMITTER.coralLed, EMITTER.goldLed, 1);
    }

    // Hanging Golden Copper Pendants along F3 Ribbon Bay & both Glass Wings
    for (const [px, pz] of [[-5.2, 1.2], [-5.2, -1.8], [-2.55, 1.55], [0.0, 1.75], [2.55, 1.55], [5.2, 1.2], [5.2, -1.8]]) {
      addPendant(b, px, y1 - 0.04, pz, 3, 0.25);
    }
  }

  return b.build();
}

/**
 * Exact hand-tuned window cutout apertures for Oracle Cloud's sandstone Main Body
 * (`box(12.2, 6.6, 8.2)` at `Y: 0.35..6.95`, `Z: -4.76..+3.44`) so:
 *  - All 3 front ribbon/colonnade glass bands open cleanly BEHIND the 9 sandstone pillars & mullions
 *  - BOTH full-height rounded glass wings (West X: -6.10..-4.60 & East X: +4.60..+6.10) open cleanly
 *    on Front (+Z), Rear (-Z), Left (-X), and Right (+X) between the 4 crisp white spandrel bands!
 *  - Zero Z-fighting with the sandstone shell, while keeping all 9 front pillars & spandrels 100% solid!
 */
export function getOracleLocalCutoutBoxes() {
  const boxes = [
    // 1. Front F1 Colonnade Glass (Z=3.32..3.44, behind the 9 sandstone columns)
    { cx: 0.0, cy: 1.34, cz: 3.16, hx: 4.56, hy: 0.94, hz: 0.42, isZFace: true },
    // 2. Front F2 Ribbon Window (Y: 2.95..4.00)
    { cx: 0.0, cy: 3.475, cz: 3.16, hx: 4.48, hy: 0.51, hz: 0.42, isZFace: true },
    // 3. Front F3 Ribbon Window (Y: 4.65..5.70)
    { cx: 0.0, cy: 5.175, cz: 3.16, hx: 4.48, hy: 0.51, hz: 0.42, isZFace: true },
  ];

  // 4..15. West & East Full-Height Glass Curtain Wings (3 clear window tiers between the 4 white spandrels!)
  // Spandrels sit at Y = 0.35..0.51, 2.30..2.46, 4.25..4.41, 6.20..6.36
  const wingTiers = [
    [0.52, 2.28], // Floor 1 wing glass
    [2.47, 4.23], // Floor 2 wing glass
    [4.42, 6.18], // Floor 3 wing glass
  ];
  for (const wx of [-5.36, 5.36]) {
    for (const [yLo, yHi] of wingTiers) {
      const cy = (yLo + yHi) * 0.5;
      const hy = (yHi - yLo) * 0.5;
      // Cut Z faces (Front +3.44 & Rear -4.76) of Main Body overlapping this glass wing
      boxes.push({ cx: wx, cy, cz: -0.66, hx: 0.80, hy, hz: 4.22, isZFace: true });
      // Cut X faces (Outer ±6.10 & inner face) of Main Body overlapping this glass wing
      boxes.push({ cx: wx, cy, cz: -0.66, hx: 0.82, hy, hz: 4.18, isZFace: false });
    }
  }
  return boxes;
}
