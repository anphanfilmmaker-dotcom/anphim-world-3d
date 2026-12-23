/**
 * hq-night-interior.js
 * Builds AN PHIM HQ's 6-level real 3D architectural interior with true Cinematic Architectural
 * Lighting Design (baked inverse-square light pools, spotlight cones, warm/cool Kelvin contrast,
 * screen light bounce, and moody corner shadows directly into HDR vertex colors) shown behind
 * ~85% dark midnight-jade architectural glass at Night:
 *   - Level 1 (Tầng 1, y: 0.44..5.25m):    Hospitality Lobby — Golden Reception spot, warm VIP Lounge
 *                                          chandelier, amber Café glow, cool-crisp Briefing Screen, museum spots.
 *   - Level 2 (Tầng Lửng, y: 3.88..6.76m): Post-Prod Mezzanine — Moody cyan Color-Grading darkroom on West,
 *                                          rich 2700K amber copper pendants over Espresso Bar & Script Library on East.
 *   - Level 3 (Tầng 2, y: 7.06..12.36m):   Production Studio — Focused studio linear pools over Breakdown Table
 *                                          & desks, terracotta Story Beats graze, warm cozy front Café lounge.
 *   - Level 4 (Tầng 3, y: 12.90..17.32m):  CEO An's Penthouse — Dramatic high-contrast spotlight on Emerald
 *                                          Billiards Table, warm CEO desk & reading lamps, amber CEO Bar, moody corners.
 *   - Level 5 (Tầng 4, y: 17.54..21.20m):  Cinema Screening & VFX — Dim theater darkroom with cyan-blue 4K Cinema
 *                                          Screen bounce, focused War Room table beam, 3 localized VFX monitor pools.
 *   - Level 6 (Tầng 5, y: 21.40..24.94m):  Crown Sky Lounge & Podcast — Golden-hour 2800K timber ceiling wash,
 *                                          glowing amber Sky Bar, warm VIP L-Sofa pool & backlit AN PHIM Podcast stage.
 *
 * Performance: Entire 6-level interior bakes into ONLY 3 static draw calls (F1 + Upper + Hollow Exterior Frame),
 * 0 real-time PointLights, castShadow=false, receiveShadow=false, visible=false by Day (0 daytime GPU cost).
 */
import * as T from 'three';
import { mergeGeometries } from './vendor/BufferGeometryUtils.js';
import {
  hqNightShellUniformsTSL,
  MAX_HQ_CUT_WINS,
  MAX_HQ_CUT_SOLIDS
} from './tsl-shaders/tsl-architecture.js';

// Exact horizontal coordinate of HQ's slanted West glass wall at height y (mirrors architecture.js HQ())
const xWestAt = y => -9.3 + (y - 5.55) * 3.7 / 19.95;

// Approved floor plan scale -> raw HQ() local meters (3.84 -> 6.40 => 1.66)
const AP_SCALE = 1.66;

// Base linear surface albedos (multiplied by baked cinematic lighting + HDR emitter boost)
const ALBEDO = {
  wall:       [0.95, 0.88, 0.76],
  woodFloor:  [0.64, 0.42, 0.22],
  stoneFloor: [0.85, 0.77, 0.64],
  darkWood:   [0.34, 0.19, 0.10],
  fabric:     [0.92, 0.84, 0.70],
  accent:     [0.95, 0.36, 0.10],
  plant:      [0.14, 0.46, 0.20],
  metal:      [0.16, 0.19, 0.23],
  steelDoor:  [0.64, 0.70, 0.76],
  steelFrame: [0.86, 0.89, 0.92],
  ledWarm:    [1.00, 0.86, 0.58],
  screen:     [0.42, 0.88, 0.98],
  amberGlow:  [1.00, 0.62, 0.24],
  liftLed:    [0.52, 0.96, 0.84],
};

// Self-luminous HDR emitter multipliers (shine crisply even through 85% tinted midnight-jade glass!)
const EMITTER_BOOST = {
  ledWarm:   [4.4, 3.6, 2.2],
  screen:    [1.3, 2.8, 3.3],
  amberGlow: [3.6, 2.0, 0.75],
  liftLed:   [1.4, 3.5, 2.8],
};

// Architectural Lighting Plot — real 3D virtual light fixtures per level!
// type: 'spot' (focused cone downward), 'omni' (soft pool), 'wallWash' (grazing upward/side), 'screen' (soft directional bounce)
const HQ_LIGHT_PLOT = [
  // --- LEVEL 1: TẦNG 1 (Hospitality Lobby + VIP Sofa + Briefing + Gallery) ---
  { level: 1, x: -5.6,  y: 4.55, z: 6.0,  r: 7.5,  col: [1.00, 0.78, 0.46], int: 2.8, cone: 0.65 }, // Reception Golden Key Spot
  { level: 1, x: 6.6,   y: 3.25, z: 3.0,  r: 8.2,  col: [1.00, 0.74, 0.40], int: 2.9, cone: 0.50 }, // VIP Guest Sofa Chandelier
  { level: 1, x: 11.4,  y: 2.65, z: 1.5,  r: 5.5,  col: [1.00, 0.66, 0.28], int: 2.6, cone: 0.45 }, // Café Counter Amber Glow
  { level: 1, x: 7.2,   y: 4.60, z: -6.4, r: 7.8,  col: [0.88, 0.94, 1.00], int: 2.3, cone: 0.55 }, // Briefing Room Crisp 4000K
  { level: 1, x: 6.9,   y: 2.60, z: -9.0, r: 5.5,  col: [0.40, 0.85, 0.96], int: 1.4, cone: 0.00 }, // Briefing 85" Screen Bounce
  { level: 1, x: -5.5,  y: 4.30, z: -6.8, r: 5.2,  col: [1.00, 0.76, 0.42], int: 2.5, cone: 0.78 }, // Award Plinth Museum Spot
  { level: 1, x: -8.6,  y: 4.10, z: -1.6, r: 5.8,  col: [0.95, 0.86, 0.68], int: 1.8, cone: 0.55 }, // Left Work Table Accent
  { level: 1, x: -1.02, y: 3.70, z: -8.1, r: 5.8,  col: [1.00, 0.86, 0.62], int: 2.4, cone: 0.45 }, // Elevator Lobby Warm Champagne Wash

  // --- LEVEL 2: TẦNG LỬNG / MEZZANINE (Moody Cyan Color-Grading West + Warm 2700K Espresso Bar East) ---
  { level: 2, x: 4.1,   y: 5.20, z: 2.6,  r: 4.5,  col: [0.36, 0.84, 0.98], int: 1.8, cone: 0.00 }, // Color-Grading Monitor Cyan Glow
  { level: 2, x: 4.4,   y: 6.10, z: -2.1, r: 4.4,  col: [1.00, 0.56, 0.22], int: 1.7, cone: 0.00 }, // Acoustic Accent Wall Cove
  { level: 2, x: 9.8,   y: 5.90, z: 2.6,  r: 6.2,  col: [1.00, 0.66, 0.26], int: 3.1, cone: 0.58 }, // Espresso Bar 3 Copper Pendants
  { level: 2, x: 9.2,   y: 5.80, z: -2.0, r: 5.0,  col: [1.00, 0.72, 0.34], int: 2.3, cone: 0.00 }, // Backlit Script Library Warmth
  { level: 2, x: 6.4,   y: 6.20, z: 5.2,  r: 5.2,  col: [1.00, 0.78, 0.46], int: 2.2, cone: 0.60 }, // Front Brainstorm Round Spot

  // --- LEVEL 3: TẦNG 2 (Crisp Studio Work Linear Wash + Warm Pergola Café Lounge) ---
  { level: 3, x: -5.8,  y: 11.4, z: -3.8, r: 8.2,  col: [0.96, 0.90, 0.78], int: 2.5, cone: 0.52 }, // Long Breakdown Table Studio Beam
  { level: 3, x: -7.6,  y: 8.40, z: -4.2, r: 4.2,  col: [0.42, 0.86, 0.96], int: 1.3, cone: 0.00 }, // Dual Review Monitor Bounce
  { level: 3, x: -1.02, y: 10.4, z: -8.1, r: 5.8,  col: [1.00, 0.86, 0.62], int: 2.4, cone: 0.45 }, // Elevator Lobby Warm Champagne Wash
  { level: 3, x: 3.2,   y: 11.2, z: -5.6, r: 7.4,  col: [0.92, 0.92, 0.88], int: 2.0, cone: 0.50 }, // AI Production Team Bay
  { level: 3, x: 2.8,   y: 11.0, z: 3.0,  r: 6.8,  col: [1.00, 0.74, 0.38], int: 2.8, cone: 0.55 }, // Front Lounge & Café Warmth

  // --- LEVEL 4: TẦNG 3 CEO AN (Dramatic Chiaroscuro Luxury Lounge + Focused Pool Table Beam!) ---
  { level: 4, x: -4.05, y: 15.9, z: -4.6, r: 5.4,  col: [1.00, 0.84, 0.50], int: 3.4, cone: 0.76 }, // Iconic Billiards Pool Lamp Spot!
  { level: 4, x: -3.0,  y: 14.6, z: 0.1,  r: 5.2,  col: [1.00, 0.72, 0.36], int: 2.6, cone: 0.55 }, // CEO Private Desk Warm Key
  { level: 4, x: -4.3,  y: 14.8, z: -8.0, r: 4.5,  col: [1.00, 0.64, 0.26], int: 2.4, cone: 0.25 }, // Reading Corner Floor Lamp
  { level: 4, x: 1.1,   y: 15.4, z: 1.1,  r: 4.8,  col: [1.00, 0.60, 0.22], int: 2.7, cone: 0.45 }, // CEO Amber Bar Glow
  { level: 4, x: 1.6,   y: 14.8, z: -5.4, r: 4.6,  col: [0.46, 0.86, 0.98], int: 1.5, cone: 0.00 }, // Chill Sofa Game TV Bounce
  { level: 4, x: -1.02, y: 16.4, z: -8.1, r: 5.2,  col: [1.00, 0.84, 0.60], int: 2.3, cone: 0.48 }, // CEO Elevator Lobby Champagne Wash

  // --- LEVEL 5: TẦNG 4 (Theatrical Dark Screening Room + Cinema Screen Bounce + VFX Desk Pools) ---
  { level: 5, x: -4.7,  y: 19.4, z: -8.2, r: 6.8,  col: [0.38, 0.84, 1.00], int: 2.5, cone: 0.00 }, // 4K Cinema Screen Theatrical Bounce!
  { level: 5, x: -1.02, y: 20.5, z: -8.1, r: 4.8,  col: [1.00, 0.84, 0.62], int: 2.2, cone: 0.45 }, // Elevator Lobby Wash
  { level: 5, x: -0.15, y: 20.5, z: -3.1, r: 5.6,  col: [1.00, 0.78, 0.44], int: 2.6, cone: 0.72 }, // Focused War Room Table Beam
  { level: 5, x: -5.3,  y: 18.8, z: -6.4, r: 3.0,  col: [0.45, 0.88, 0.98], int: 1.5, cone: 0.00 }, // VFX Station 1 Screen Glow
  { level: 5, x: -5.3,  y: 18.8, z: -3.6, r: 3.0,  col: [0.45, 0.88, 0.98], int: 1.5, cone: 0.00 }, // VFX Station 2 Screen Glow
  { level: 5, x: -5.3,  y: 18.8, z: -0.8, r: 3.0,  col: [0.45, 0.88, 0.98], int: 1.5, cone: 0.00 }, // VFX Station 3 Screen Glow

  // --- LEVEL 6: TẦNG 5 CROWN SKY LOUNGE & PODCAST (Iconic Golden-Amber Flagship Beacon!) ---
  { level: 6, x: -1.4,  y: 24.4, z: 0.0,  r: 6.8,  col: [1.00, 0.74, 0.36], int: 3.0, cone: 0.50 }, // VIP Sky Lounge Golden Key
  { level: 6, x: 1.4,   y: 23.6, z: -5.3, r: 5.4,  col: [1.00, 0.58, 0.20], int: 3.2, cone: 0.40 }, // Crown Sky Bar Rich Amber Glow
  { level: 6, x: -3.7,  y: 24.2, z: -6.0, r: 5.2,  col: [1.00, 0.84, 0.56], int: 2.7, cone: 0.65 }, // Podcast Studio Key Spotlight
  { level: 6, x: -1.02, y: 24.1, z: -8.1, r: 5.4,  col: [1.00, 0.84, 0.58], int: 2.4, cone: 0.45 }, // Sky Lounge Elevator Lobby Wash
];

// Floor vertical bounds [yFloor, yCeil, ambientMood] for realistic moody contrast per floor!
const FLOOR_ZONES = [
  { level: 1, y0: 0.35,  y1: 5.35,  amb: [0.16, 0.13, 0.10] }, // Hospitality Lobby
  { level: 2, y0: 3.78,  y1: 6.86,  amb: [0.10, 0.10, 0.11] }, // Moody Mezzanine (dark West, warm East)
  { level: 3, y0: 6.95,  y1: 12.48, amb: [0.15, 0.14, 0.12] }, // Production Studio
  { level: 4, y0: 12.78, y1: 17.44, amb: [0.09, 0.08, 0.08] }, // Moody Luxury CEO Penthouse!
  { level: 5, y0: 17.44, y1: 21.30, amb: [0.08, 0.09, 0.11] }, // Theatrical Screening Darkroom!
  { level: 6, y0: 21.30, y1: 25.05, amb: [0.15, 0.11, 0.08] }, // Golden Crown Sky Lounge
];

function createBakedBuilder(levelTag) {
  const bakedGeos = [];
  const frameGeos = [];
  const zone = FLOOR_ZONES.find(z => z.level === levelTag) || FLOOR_ZONES[0];
  const levelLights = HQ_LIGHT_PLOT.filter(l => l.level === levelTag);

  const bakeAndPush = (matKey, rawGeo) => {
    const g = rawGeo.index ? rawGeo.toNonIndexed() : rawGeo;
    if (g !== rawGeo) rawGeo.dispose();
    if (!g.attributes.normal) g.computeVertexNormals();

    if (matKey === 'frame') {
      // Preserve UVs on exterior travertine frames so hqWall shader & shadow maps match Daytime 1:1!
      if (!g.attributes.uv) {
        const count = g.attributes.position.count;
        g.setAttribute('uv', new T.BufferAttribute(new Float32Array(count * 2), 2));
      }
      frameGeos.push(g);
      return;
    }
    if (g.attributes.uv) g.deleteAttribute('uv');

    const pos = g.attributes.position;
    const norm = g.attributes.normal;
    const colors = new Float32Array(pos.count * 3);
    const alb = ALBEDO[matKey] || ALBEDO.wall;
    const emit = EMITTER_BOOST[matKey] || null;
    const floorH = Math.max(0.5, zone.y1 - zone.y0);

    for (let i = 0; i < pos.count; i++) {
      if (emit) {
        colors[i * 3]     = emit[0];
        colors[i * 3 + 1] = emit[1];
        colors[i * 3 + 2] = emit[2];
        continue;
      }

      const vx = pos.getX(i), vy = pos.getY(i), vz = pos.getZ(i);
      const nx = norm.getX(i), ny = norm.getY(i), nz = norm.getZ(i);

      // Subtle architectural vertical ambient gradient + floor contact AO
      const hNorm = Math.max(0, Math.min(1, (vy - zone.y0) / floorH));
      const contactAO = 0.56 + 0.44 * Math.min(1, hNorm / 0.22);
      // Downward-facing undersides sit deeper in shadow; upward tops catch overhead bounce
      const orientShade = ny > 0.4 ? 1.06 : ny < -0.4 ? 0.68 : 0.90;

      let lr = zone.amb[0] * contactAO * orientShade;
      let lg = zone.amb[1] * contactAO * orientShade;
      let lb = zone.amb[2] * contactAO * orientShade;

      // Accumulate real 3D architectural fixtures (inverse-square falloff + spotlight cone + Lambert bounce)
      for (let k = 0; k < levelLights.length; k++) {
        const L = levelLights[k];
        const dx = L.x - vx, dy = L.y - vy, dz = L.z - vz;
        const d2 = dx * dx + dy * dy + dz * dz;
        const r2 = L.r * L.r;
        if (d2 >= r2) continue;
        const d = Math.sqrt(d2) + 0.001;
        const t = 1.0 - d / L.r;
        const atten = t * t * (L.int / (1.0 + d2 * 0.11));

        // Spotlight cone focusing light tightly downward onto tables, bars & billiard felt!
        let spotF = 1.0;
        if (L.cone > 0.01) {
          const downCos = Math.max(0, (L.y - vy) / d);
          const edge = Math.max(0, (downCos - (1.0 - (1.0 - L.cone) * 1.45)) / Math.max(0.15, (1.0 - L.cone) * 1.45));
          spotF = 0.14 + 0.86 * (edge * edge);
        }

        // Half-Lambert directional shading so walls & furniture have rich 3D volume (never flat!)
        const ndl = (nx * dx + ny * dy + nz * dz) / d;
        const wrapDiff = Math.max(0.12, ndl * 0.62 + 0.38);
        const contrib = atten * spotF * wrapDiff;

        lr += L.col[0] * contrib;
        lg += L.col[1] * contrib;
        lb += L.col[2] * contrib;
      }

      // Multiply by material albedo & apply gentle highlight headroom (bright hotspots shine softly through 85% glass!)
      colors[i * 3]     = Math.min(3.0, alb[0] * lr * 1.48);
      colors[i * 3 + 1] = Math.min(3.0, alb[1] * lg * 1.48);
      colors[i * 3 + 2] = Math.min(3.0, alb[2] * lb * 1.48);
    }

    g.setAttribute('color', new T.BufferAttribute(colors, 3));
    bakedGeos.push(g);
  };

  // Subdivide larger floors, walls & ceilings (~1.1m grid) so radial light pools & shadow pockets look silky smooth!
  const addBox = (matKey, w, h, d, x, yBottom, z, rotY = 0) => {
    if (w <= 0.001 || h <= 0.001 || d <= 0.001) return;
    const isSubdiv = matKey !== 'frame' && !EMITTER_BOOST[matKey] && (w > 2.0 || h > 2.0 || d > 2.0);
    const sx = isSubdiv ? Math.min(12, Math.max(1, Math.round(w / 1.15))) : 1;
    const sy = isSubdiv ? Math.min(6,  Math.max(1, Math.round(h / 1.15))) : 1;
    const sz = isSubdiv ? Math.min(12, Math.max(1, Math.round(d / 1.15))) : 1;
    const g = new T.BoxGeometry(w, h, d, sx, sy, sz);
    if (rotY) g.rotateY(rotY);
    g.translate(x, yBottom + h * 0.5, z);
    bakeAndPush(matKey, g);
  };

  const addBoxBounds = (matKey, x0, x1, yBottom, h, z0, z1) => {
    const w = x1 - x0, d = z1 - z0;
    if (w <= 0.005 || d <= 0.005 || h <= 0.005) return;
    addBox(matKey, w, h, d, (x0 + x1) * 0.5, yBottom, (z0 + z1) * 0.5);
  };

  // Vertical-corner-rounded architectural pier matching architecture.js chunkyBox() 1:1 (fl/fr/br/bl in world XZ)!
  const addRoundedBoxBounds = (matKey, x0, x1, yBottom, h, z0, z1, radii = {}) => {
    const w = x1 - x0, d = z1 - z0;
    if (w <= 0.005 || d <= 0.005 || h <= 0.005) return;
    // Pairwise clamp allows a single rounded corner on a corner pier to reach full r=0.45m matching chunkyBox 1:1!
    let rFL = Math.max(0, radii.fl || 0); // (x0, z1) Front-West
    let rFR = Math.max(0, radii.fr || 0); // (x1, z1) Front-East
    let rBR = Math.max(0, radii.br || 0); // (x1, z0) Rear-East
    let rBL = Math.max(0, radii.bl || 0); // (x0, z0) Rear-West
    const limW = Math.max(0.002, w - 0.004), limD = Math.max(0.002, d - 0.004);
    const clampPair = (a, b, lim) => (a + b > lim && a + b > 0 ? [a * lim / (a + b), b * lim / (a + b)] : [a, b]);
    [rFL, rFR] = clampPair(rFL, rFR, limW); [rBL, rBR] = clampPair(rBL, rBR, limW);
    [rFL, rBL] = clampPair(rFL, rBL, limD); [rFR, rBR] = clampPair(rFR, rBR, limD);
    // Shape XY before rotateX(-PI/2): X'=X, Y'=Z_extrude, Z'=-Y_shape -> syMin=-z1, syMax=-z0
    const sx0 = x0, sx1 = x1, sy0 = -z1, sy1 = -z0;
    const shape = new T.Shape();
    shape.moveTo(sx0 + rFL, sy0);
    shape.lineTo(sx1 - rFR, sy0);
    if (rFR > 0.002) shape.absarc(sx1 - rFR, sy0 + rFR, rFR, -Math.PI / 2, 0, false);
    shape.lineTo(sx1, sy1 - rBR);
    if (rBR > 0.002) shape.absarc(sx1 - rBR, sy1 - rBR, rBR, 0, Math.PI / 2, false);
    shape.lineTo(sx0 + rBL, sy1);
    if (rBL > 0.002) shape.absarc(sx0 + rBL, sy1 - rBL, rBL, Math.PI / 2, Math.PI, false);
    shape.lineTo(sx0, sy0 + rFL);
    if (rFL > 0.002) shape.absarc(sx0 + rFL, sy0 + rFL, rFL, Math.PI, Math.PI * 1.5, false);
    shape.closePath();
    const g = new T.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false, curveSegments: 3 });
    g.rotateX(-Math.PI / 2);
    g.translate(0, yBottom, 0);
    bakeAndPush(matKey, g);
  };

  const addCyl = (matKey, rTop, rBot, h, x, yBottom, z, segs = 10) => {
    const g = new T.CylinderGeometry(rTop, rBot, h, segs);
    g.translate(x, yBottom + h * 0.5, z);
    bakeAndPush(matKey, g);
  };

  const addSlantedSlab = (matKey, xRight, yBottom, h, z0, z1, insetLeft = 0.24) => {
    const xL = xWestAt(yBottom + h * 0.5) + insetLeft;
    addBoxBounds(matKey, xL, xRight, yBottom, h, z0, z1);
  };

  const addPlant = (x, y, z, scale = 1.0) => {
    addCyl('stoneFloor', 0.26 * scale, 0.20 * scale, 0.44 * scale, x, y, z, 8);
    addCyl('darkWood', 0.05 * scale, 0.06 * scale, 0.55 * scale, x, y + 0.36 * scale, z, 6);
    addCyl('plant', 0.16 * scale, 0.42 * scale, 0.72 * scale, x, y + 0.72 * scale, z, 8);
    addCyl('plant', 0.06 * scale, 0.30 * scale, 0.46 * scale, x, y + 1.24 * scale, z, 8);
  };

  const addChair = (x, y, z, facing = 'z+', seatMat = 'fabric') => {
    addBox('darkWood', 0.52, 0.44, 0.52, x, y, z);
    addBox(seatMat, 0.48, 0.10, 0.48, x, y + 0.44, z);
    const bx = facing === 'x+' ? x - 0.21 : facing === 'x-' ? x + 0.21 : x;
    const bz = facing === 'z+' ? z - 0.21 : facing === 'z-' ? z + 0.21 : z;
    const bw = (facing === 'x+' || facing === 'x-') ? 0.10 : 0.48;
    const bd = (facing === 'z+' || facing === 'z-') ? 0.10 : 0.48;
    addBox(seatMat, bw, 0.44, bd, bx, y + 0.46, bz);
  };

  const addSofa = (x0, x1, y, z0, z1, backSide = 'z-') => {
    const cx = (x0 + x1) * 0.5, cz = (z0 + z1) * 0.5;
    const w = x1 - x0, d = z1 - z0;
    addBox('darkWood', w, 0.22, d, cx, y, cz);
    addBox('fabric', w - 0.06, 0.26, d - 0.06, cx, y + 0.22, cz);
    if (backSide === 'z-') addBox('fabric', w, 0.52, 0.24, cx, y + 0.36, z0 + 0.12);
    else if (backSide === 'z+') addBox('fabric', w, 0.52, 0.24, cx, y + 0.36, z1 - 0.12);
    else if (backSide === 'x-') addBox('fabric', 0.24, 0.52, d, x0 + 0.12, y + 0.36, cz);
    else if (backSide === 'x+') addBox('fabric', 0.24, 0.52, d, x1 - 0.12, y + 0.36, cz);
    if (w >= d) {
      addBox('accent', 0.36, 0.28, 0.14, x0 + 0.45, y + 0.48, cz);
      addBox('accent', 0.36, 0.28, 0.14, x1 - 0.45, y + 0.48, cz);
    } else {
      addBox('accent', 0.14, 0.28, 0.36, cx, y + 0.48, z0 + 0.45);
      addBox('accent', 0.14, 0.28, 0.36, cx, y + 0.48, z1 - 0.45);
    }
  };

  const addTable = (x0, x1, y, z0, z1, h = 0.76, topMat = 'darkWood') => {
    const cx = (x0 + x1) * 0.5, cz = (z0 + z1) * 0.5;
    const w = x1 - x0, d = z1 - z0;
    addBox(topMat, w, 0.09, d, cx, y + h - 0.09, cz);
    const ix = Math.max(0.08, w * 0.5 - 0.14), iz = Math.max(0.08, d * 0.5 - 0.14);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      addBox('metal', 0.08, h - 0.09, 0.08, cx + sx * ix, y, cz + sz * iz);
    }
  };

  const addMonitor = (x, y, z, w = 0.95, h = 0.54, alongZ = false) => {
    addBox('metal', 0.12, 0.16, 0.12, x, y, z);
    if (alongZ) {
      addBox('metal', 0.07, h + 0.06, w + 0.06, x, y + 0.14, z);
      addBox('screen', 0.09, h, w, x, y + 0.17, z);
    } else {
      addBox('metal', w + 0.06, h + 0.06, 0.07, x, y + 0.14, z);
      addBox('screen', w, h, 0.09, x, y + 0.17, z);
    }
  };

  const addPendantLedBar = (x, yCeil, z, len, alongZ = false, drop = 0.28) => {
    const ly = yCeil - drop;
    if (alongZ) {
      addBox('ledWarm', 0.16, 0.07, len, x, ly, z);
      for (const dz of [-len * 0.36, len * 0.36]) addBox('metal', 0.03, drop, 0.03, x, ly + 0.07, z + dz);
    } else {
      addBox('ledWarm', len, 0.07, 0.16, x, ly, z);
      for (const dx of [-len * 0.36, len * 0.36]) addBox('metal', 0.03, drop, 0.03, x + dx, ly + 0.07, z);
    }
  };

  // Architectural Double-Sliding Brushed Steel Elevator Core (x: -3.05..+1.00, aligned vertically across Floors 1..5!)
  const addElevatorCore = (yFloor, yCeil, zFront = -9.22) => {
    const cx = -1.025;
    const wallH = Math.max(2.6, yCeil - yFloor);
    // Solid elevator shaft core wall
    addBoxBounds('wall', -3.05, 1.00, yFloor, wallH, -9.82, zFront);

    const doorW = 2.04;
    const doorH = Math.min(2.75, wallH - 0.52);
    const jambW = 0.14;
    const sillH = 0.06;
    const seam = 0.065; // crisp dark vertical center gap readable even through 75% facade glass!
    const leafW = (doorW - seam) * 0.5 - 0.015;
    const leafH = doorH - sillH - 0.02;

    // Dark recessed reveal backing behind the sliding stainless leaves
    addBox('metal', doorW, doorH - sillH, 0.02, cx, yFloor + sillH, zFront + 0.015);
    // Two brushed stainless steel sliding leaves with crisp inner vertical highlight trim
    for (const side of [-1, 1]) {
      const lx = cx + side * (seam * 0.5 + leafW * 0.5);
      addBox('steelDoor', leafW, leafH, 0.045, lx, yFloor + sillH, zFront + 0.04);
      // Slim metallic edge trim along the center meeting seam so the split catches light cleanly
      addBox('steelFrame', 0.025, leafH, 0.052, cx + side * (seam * 0.5 + 0.015), yFloor + sillH, zFront + 0.042);
      // Outer portal vertical jambs
      addBox('steelFrame', jambW, doorH, 0.10, cx + side * (doorW * 0.5 + jambW * 0.5), yFloor, zFront + 0.055);
    }
    // Portal header lintel & flush floor threshold sill
    addBox('steelFrame', doorW + jambW * 2, 0.16, 0.10, cx, yFloor + doorH, zFront + 0.055);
    addBox('steelFrame', doorW + jambW * 2, sillH, 0.14, cx, yFloor, zFront + 0.065);
    // Subtle warm soffit cove strip tucked under the portal header
    addBox('amberGlow', doorW - 0.08, 0.04, 0.045, cx, yFloor + doorH - 0.02, zFront + 0.085);

    // Digital LED Floor Indicator centered above the elevator door
    const indY = Math.min(yFloor + doorH + 0.24, yCeil - 0.26);
    addBox('metal', 0.68, 0.22, 0.045, cx, indY, zFront + 0.028);
    addBox('liftLed', 0.38, 0.08, 0.028, cx, indY + 0.07, zFront + 0.052);

    // Hall Call Button Panel to the right of the elevator portal
    const btnX = cx + doorW * 0.5 + jambW + 0.26;
    addBox('metal', 0.16, 0.42, 0.036, btnX, yFloor + 1.06, zFront + 0.022);
    addBox('amberGlow', 0.055, 0.055, 0.024, btnX, yFloor + 1.17, zFront + 0.042);
    addBox('amberGlow', 0.055, 0.055, 0.024, btnX, yFloor + 1.30, zFront + 0.042);
  };

  return { addBox, addBoxBounds, addRoundedBoxBounds, addCyl, addSlantedSlab, addPlant, addChair, addSofa, addTable, addMonitor, addPendantLedBar, addElevatorCore, bakedGeos, frameGeos };
}

/**
 * LEVEL 1 — TẦNG 1 (y: 0.44 .. 5.25m)
 * Hospitality Lobby: Golden Reception spot, warm VIP Sofa chandelier, Café amber counter, Briefing 4K Room, Museum Plinths.
 */
function buildLevel1Floor(b) {
  const y = 0.44;
  b.addBoxBounds('stoneFloor', -12.35, 1.15, y - 0.06, 0.08, -9.85, 7.68);
  b.addBoxBounds('stoneFloor', -4.70, 3.40, y - 0.06, 0.08, 2.20, 9.04);
  b.addBoxBounds('stoneFloor', 1.15, 12.45, y - 0.06, 0.08, -9.85, 10.68);

  // Baked warm architectural interior ceilings for Floor 1 (replaces old f1Hollow ceiling so Walk & Night views stay sealed overhead!)
  b.addBoxBounds('wall', -12.35, 1.78, 5.20, 0.08, -9.85, 7.68);   // Left Wing + Central Lobby high ceiling
  b.addBoxBounds('wall', 1.78, 12.45, 5.20, 0.08, -9.85, -3.12);   // Rear-Right Briefing Room high ceiling
  b.addBoxBounds('wall', -4.70, 3.40, 4.64, 0.08, 7.45, 9.04);     // Entrance Lobby projection ceiling
  b.addBoxBounds('wall', 1.78, 12.45, 3.44, 0.08, -3.12, 10.68);   // Right-Front VIP Lounge ceiling (under Mezzanine & front awning!)

  // Focal Architectural Ceiling Light Fixtures (purposeful focal placement, NOT wall-to-wall fluorescent grid!)
  b.addBox('ledWarm', 3.4, 0.08, 0.22, -5.6, 5.10, 6.0);  // Reception key fixture
  b.addBox('ledWarm', 4.2, 0.08, 0.22, -0.65, 4.58, 7.4); // Entrance canopy welcome bar
  b.addBox('ledWarm', 0.22, 0.08, 4.6, 6.6, 3.38, 3.2);   // VIP Guest Sofa chandelier strip
  b.addBox('amberGlow', 0.14, 0.08, 3.4, 11.4, 3.36, 1.5);// Café Counter warm cove
  b.addBox('ledWarm', 5.6, 0.08, 0.20, 7.2, 5.10, -6.4);  // Briefing Table linear fixture
  b.addBox('ledWarm', 2.6, 0.08, 0.18, -5.5, 5.10, -6.8); // Award Showcase museum track

  // Central Elevator Core — Real Double-Sliding Stainless Elevator Doors (aligned vertically Floors 1..5!)
  b.addElevatorCore(y, y + 4.78, -9.22);

  // 1. Sảnh điều phối: Reception Desk (with under-counter amber strip!) + Guest Lockers
  b.addBoxBounds('darkWood', -3.75 * AP_SCALE, -3.05 * AP_SCALE, y, 1.08, 2.83 * AP_SCALE, 4.43 * AP_SCALE);
  b.addBoxBounds('stoneFloor', -3.82 * AP_SCALE, -3.00 * AP_SCALE, y + 1.08, 0.08, 2.80 * AP_SCALE, 4.46 * AP_SCALE);
  b.addBoxBounds('amberGlow', -3.82 * AP_SCALE, -3.72 * AP_SCALE, y + 0.18, 0.10, 2.95 * AP_SCALE, 4.30 * AP_SCALE);
  b.addBoxBounds('darkWood', -7.02 * AP_SCALE, -4.96 * AP_SCALE, y, 1.65, 4.05 * AP_SCALE, 4.45 * AP_SCALE);

  // 2. Khu Tiếp Khách VIP (Right-Front Wing)
  b.addBoxBounds('fabric', 1.83 * AP_SCALE, 5.99 * AP_SCALE, y + 0.01, 0.04, -0.03 * AP_SCALE, 3.65 * AP_SCALE);
  b.addSofa(2.65 * AP_SCALE, 5.22 * AP_SCALE, y + 0.04, 0.13 * AP_SCALE, 1.08 * AP_SCALE, 'z-');
  b.addChair(2.46 * AP_SCALE, y + 0.04, 1.83 * AP_SCALE, 'x+');
  b.addChair(5.40 * AP_SCALE, y + 0.04, 1.83 * AP_SCALE, 'x-');
  b.addChair(3.94 * AP_SCALE, y + 0.04, 3.02 * AP_SCALE, 'z-');
  b.addTable(3.31 * AP_SCALE, 4.60 * AP_SCALE, y + 0.04, 1.46 * AP_SCALE, 2.16 * AP_SCALE, 0.46, 'stoneFloor');
  b.addBoxBounds('darkWood', 2.28 * AP_SCALE, 6.25 * AP_SCALE, y, 0.95, 5.68 * AP_SCALE, 6.18 * AP_SCALE);
  b.addBoxBounds('darkWood', 6.72 * AP_SCALE, 7.36 * AP_SCALE, y, 1.05, -0.20 * AP_SCALE, 2.00 * AP_SCALE);
  b.addBoxBounds('stoneFloor', 6.68 * AP_SCALE, 7.38 * AP_SCALE, y + 1.05, 0.07, -0.22 * AP_SCALE, 2.02 * AP_SCALE);
  b.addBox('amberGlow', 0.08, 0.08, 3.4, 6.68 * AP_SCALE, y + 0.92, 0.90 * AP_SCALE);

  // 3. Khu Họp Bàn Giao (Rear-Right Wing)
  b.addBoxBounds('metal', 1.20 * AP_SCALE, 1.28 * AP_SCALE, y, 4.70, -5.90 * AP_SCALE, -3.25 * AP_SCALE);
  b.addBoxBounds('metal', 1.20 * AP_SCALE, 7.38 * AP_SCALE, y + 3.20, 0.10, -1.42 * AP_SCALE, -1.34 * AP_SCALE);
  b.addTable(2.55 * AP_SCALE, 6.15 * AP_SCALE, y, -4.55 * AP_SCALE, -3.25 * AP_SCALE, 0.78, 'darkWood');
  for (let i = 0; i < 4; i++) {
    const cx = (2.95 + i * 0.92) * AP_SCALE;
    b.addChair(cx, y, -4.85 * AP_SCALE, 'z+');
    b.addChair(cx, y, -2.95 * AP_SCALE, 'z-');
  }
  b.addBoxBounds('metal', 2.00 * AP_SCALE, 6.38 * AP_SCALE, y + 1.35, 1.75, -5.85 * AP_SCALE, -5.75 * AP_SCALE);
  b.addBoxBounds('screen', 2.12 * AP_SCALE, 6.26 * AP_SCALE, y + 1.45, 1.55, -5.78 * AP_SCALE, -5.68 * AP_SCALE);
  b.addBoxBounds('darkWood', 1.83 * AP_SCALE, 4.12 * AP_SCALE, y, 0.88, -2.11 * AP_SCALE, -1.68 * AP_SCALE);

  // 4. Khu Showcase & Bàn Điều Hành (Left Wing)
  b.addBoxBounds('darkWood', -7.15 * AP_SCALE, -2.13 * AP_SCALE, y, 2.65, -5.85 * AP_SCALE, -5.42 * AP_SCALE);
  b.addBox('amberGlow', 7.8, 0.07, 0.12, -4.64 * AP_SCALE, y + 2.55, -5.36 * AP_SCALE);
  b.addBoxBounds('stoneFloor', -3.55 * AP_SCALE, -3.00 * AP_SCALE, y, 1.15, -4.67 * AP_SCALE, -4.12 * AP_SCALE);
  b.addBoxBounds('stoneFloor', -3.55 * AP_SCALE, -3.00 * AP_SCALE, y, 1.05, -3.99 * AP_SCALE, -3.44 * AP_SCALE);
  b.addBoxBounds('accent', -3.42 * AP_SCALE, -3.14 * AP_SCALE, y + 1.15, 0.45, -4.52 * AP_SCALE, -4.25 * AP_SCALE);
  b.addBoxBounds('darkWood', -6.56 * AP_SCALE, -4.10 * AP_SCALE, y, 0.48, -3.81 * AP_SCALE, -3.42 * AP_SCALE);
  b.addTable(-5.98 * AP_SCALE, -4.66 * AP_SCALE, y, -2.30 * AP_SCALE, 0.08 * AP_SCALE, 0.78, 'darkWood');
  b.addMonitor(-5.32 * AP_SCALE, y + 0.78, -1.45 * AP_SCALE, 1.05, 0.56, true);
  b.addMonitor(-5.32 * AP_SCALE, y + 0.78, -0.45 * AP_SCALE, 1.05, 0.56, true);
  b.addChair(-4.20 * AP_SCALE, y, -1.45 * AP_SCALE, 'x-');
  b.addChair(-4.20 * AP_SCALE, y, -0.45 * AP_SCALE, 'x-');

  for (const [px, pz] of [[-6.52, 1.20], [-3.46, 1.88], [-2.33, -5.25], [0.83, -5.25], [6.92, -5.45], [6.54, 3.06], [6.92, 5.46]]) {
    b.addPlant(px * AP_SCALE, y, pz * AP_SCALE, 1.25);
  }
}

/**
 * LEVEL 2 — TẦNG LỬNG / MEZZANINE (y: 3.88 .. 6.76m)
 * Dramatic contrast: Dim cyan Color-Grading bay on West vs Glowing Amber Espresso Bar & Script Library on East!
 */
function buildLevelMezzanine(b) {
  const y = 3.88;
  const ceilY = 6.76;
  b.addBoxBounds('woodFloor', 2.02, 11.58, y - 0.10, 0.12, -3.12, 6.78);
  b.addBoxBounds('wall', 2.02, 11.58, ceilY, 0.12, -9.84, 6.78);
  b.addBoxBounds('wall', 2.04, 11.56, y, ceilY - y, -3.14, -2.92);

  // Focal lounge pendant bar only over front round lounge (keeps Color-Grading West moody!)
  b.addBox('ledWarm', 2.6, 0.06, 0.18, 6.4, ceilY - 0.07, 5.2);

  // 1. Color Grading Suite (Moody West zone lit mainly by glowing reference monitors + rear amber cove!)
  b.addTable(2.6, 5.9, y, 2.2, 3.6, 0.78, 'darkWood');
  b.addMonitor(3.35, y + 0.78, 2.55, 1.15, 0.62, false);
  b.addMonitor(4.75, y + 0.78, 2.55, 1.15, 0.62, false);
  b.addChair(3.45, y, 3.95, 'z-');
  b.addChair(4.75, y, 3.95, 'z-');
  b.addBox('accent', 4.6, 1.35, 0.12, 4.4, y + 1.05, -2.84);
  b.addBox('amberGlow', 4.4, 0.06, 0.08, 4.4, y + 2.46, -2.82);

  // 2. Mezzanine Espresso Bar (3 Glowing Amber Copper Pendants + Under-bar Glow!)
  b.addBoxBounds('darkWood', 9.2, 10.6, y, 1.02, 0.4, 4.8);
  b.addBoxBounds('stoneFloor', 9.1, 10.7, y + 1.02, 0.07, 0.35, 4.85);
  b.addBox('amberGlow', 0.08, 0.08, 4.2, 9.14, y + 0.90, 2.6);
  for (const bz of [1.2, 2.6, 4.0]) {
    b.addCyl('metal', 0.22, 0.22, 0.72, 8.45, y, bz, 8);
    b.addCyl('accent', 0.24, 0.24, 0.08, 8.45, y + 0.72, bz, 8);
    b.addCyl('amberGlow', 0.15, 0.20, 0.22, 9.85, ceilY - 0.96, bz, 8);
    b.addCyl('metal', 0.02, 0.02, 0.74, 9.85, ceilY - 0.75, bz, 6);
  }
  // Backlit Script Library Shelving
  b.addBoxBounds('darkWood', 7.4, 11.1, y, 2.45, -2.88, -2.30);
  for (const sy of [0.65, 1.25, 1.85]) {
    b.addBox('amberGlow', 3.4, 0.05, 0.08, 9.25, y + sy + 0.42, -2.34);
    b.addBox('fabric', 1.4, 0.28, 0.22, 8.4, y + sy, -2.52);
    b.addBox('accent', 1.2, 0.32, 0.22, 10.1, y + sy, -2.52);
  }

  // 3. Creative Round Lounge (Front Mezzanine)
  b.addBoxBounds('fabric', 4.6, 8.2, y + 0.01, 0.04, 4.2, 6.4);
  b.addCyl('stoneFloor', 0.95, 0.95, 0.08, 6.4, y + 0.62, 5.2, 14);
  b.addCyl('metal', 0.14, 0.26, 0.62, 6.4, y, 5.2, 10);
  b.addChair(5.1, y, 5.2, 'x+');
  b.addChair(7.7, y, 5.2, 'x-');
  b.addPlant(2.6, y, 6.0, 1.0);
  b.addPlant(10.8, y, 5.9, 1.05);
}

/**
 * LEVEL 3 — TẦNG 2 (y: 7.06 .. 12.36m)
 * Production & AI Studio: Crisp linear beam over Breakdown Table, warm terracotta Story Beats graze, cozy amber front Café!
 */
function buildLevel2Floor(b) {
  const y = 7.06;
  const ceilY = 12.36;
  b.addSlantedSlab('woodFloor', 6.16, y - 0.10, 0.12, -9.82, 2.06);
  b.addBoxBounds('woodFloor', -3.96, 6.16, y - 0.10, 0.12, 2.06, 4.38);
  b.addSlantedSlab('wall', 6.16, ceilY, 0.12, -9.82, 2.06);
  b.addBoxBounds('wall', -3.96, 6.16, ceilY, 0.12, 2.06, 4.38);
  b.addElevatorCore(y, ceilY, -9.22);

  // Purposeful Suspended Studio Fixtures (focused over Breakdown Table, AI Production Bay & Front Café!)
  b.addPendantLedBar(-5.8, ceilY, -3.8, 5.8, true, 0.72);  // Long beam strictly over Breakdown Table
  b.addPendantLedBar(3.1, ceilY, -5.6, 3.6, false, 0.68);  // AI Production Desk beam
  b.addPendantLedBar(2.6, ceilY, 3.0, 4.2, false, 0.62);   // Warm Front Lounge & Café beam

  // 1. Left Slanted Media Zone: Low sleek credenza + dual review monitors
  b.addBoxBounds('darkWood', -8.35, -7.75, y, 0.82, -7.8, -1.2);
  b.addMonitor(-8.00, y + 0.82, -5.8, 1.45, 0.74, true);
  b.addMonitor(-8.00, y + 0.82, -2.6, 1.45, 0.74, true);
  b.addTable(-4.10 * AP_SCALE, -3.00 * AP_SCALE, y, -4.65 * AP_SCALE, 0.00, 0.78, 'darkWood');
  for (let i = 0; i < 4; i++) {
    const cz = (-4.10 + i * 1.25) * AP_SCALE;
    b.addChair(-4.45 * AP_SCALE, y, cz, 'x+');
    b.addChair(-2.65 * AP_SCALE, y, cz, 'x-');
  }

  // 2. Right Production & AI Team Zone
  b.addTable(0.85 * AP_SCALE, 2.50 * AP_SCALE, y, -5.78 * AP_SCALE, -5.18 * AP_SCALE, 0.78, 'darkWood');
  b.addMonitor(1.35 * AP_SCALE, y + 0.78, -5.45 * AP_SCALE, 0.85, 0.48);
  b.addMonitor(2.05 * AP_SCALE, y + 0.78, -5.45 * AP_SCALE, 0.85, 0.48);
  b.addBoxBounds('stoneFloor', 2.76 * AP_SCALE, 3.41 * AP_SCALE, y, 1.15, -5.78 * AP_SCALE, -4.93 * AP_SCALE);
  b.addTable(0.85 * AP_SCALE, 2.91 * AP_SCALE, y, -4.18 * AP_SCALE, -3.61 * AP_SCALE, 0.78, 'stoneFloor');
  b.addTable(0.85 * AP_SCALE, 2.93 * AP_SCALE, y, -2.72 * AP_SCALE, -2.12 * AP_SCALE, 0.96, 'darkWood');
  b.addBoxBounds('darkWood', 3.30 * AP_SCALE, 3.64 * AP_SCALE, y, 2.45, -4.20 * AP_SCALE, -2.96 * AP_SCALE);

  // 3. Front Break Lounge & Café Corner
  b.addBoxBounds('darkWood', -1.95 * AP_SCALE, -0.60 * AP_SCALE, y, 0.95, 2.02 * AP_SCALE, 2.46 * AP_SCALE);
  b.addBoxBounds('fabric', 0.45 * AP_SCALE, 2.75 * AP_SCALE, y + 0.01, 0.04, 1.32 * AP_SCALE, 2.46 * AP_SCALE);
  b.addChair(0.90 * AP_SCALE, y + 0.04, 1.88 * AP_SCALE, 'x+');
  b.addChair(2.30 * AP_SCALE, y + 0.04, 1.88 * AP_SCALE, 'x-');
  b.addTable(1.36 * AP_SCALE, 1.84 * AP_SCALE, y + 0.04, 1.62 * AP_SCALE, 2.14 * AP_SCALE, 0.48, 'stoneFloor');
  b.addBoxBounds('darkWood', 3.24 * AP_SCALE, 3.64 * AP_SCALE, y, 1.04, 1.15 * AP_SCALE, 2.40 * AP_SCALE);
  b.addBoxBounds('stoneFloor', 3.20 * AP_SCALE, 3.66 * AP_SCALE, y + 1.04, 0.06, 1.13 * AP_SCALE, 2.42 * AP_SCALE);
  b.addBox('amberGlow', 0.08, 0.07, 2.0, 3.22 * AP_SCALE, y + 0.92, 1.78 * AP_SCALE);

  b.addPlant(-2.15 * AP_SCALE, y, -5.45 * AP_SCALE, 1.2);
  b.addPlant(3.38 * AP_SCALE, y, -1.48 * AP_SCALE, 1.15);
  b.addPlant(-3.2, y, 3.5, 1.15);
}

/**
 * LEVEL 4 — TẦNG 3 CEO AN (y: 12.90 .. 17.32m)
 * High-contrast moody luxury penthouse: Focused Billiards Pool Lamp, warm CEO Desk Lamp, Reading Floor Lamp & Amber CEO Bar!
 */
function buildLevel3CeoFloor(b) {
  const y = 12.90;
  const ceilY = 17.32;
  b.addSlantedSlab('woodFloor', 2.58, y - 0.10, 0.12, -9.85, 2.06);
  b.addSlantedSlab('wall', 2.58, ceilY, 0.12, -9.85, 2.06);
  b.addElevatorCore(y, ceilY, -9.22);

  // 1. CEO Private Desk facing front glass + intimate warm Desk Lamp
  b.addTable(-5.35, -1.65, y, -0.80, 0.65, 0.80, 'darkWood');
  b.addBox('stoneFloor', 3.74, 0.05, 1.48, -3.50, y + 0.80, -0.08);
  b.addMonitor(-3.50, y + 0.85, 0.25, 1.10, 0.56, false);
  b.addChair(-3.50, y, -1.20, 'z+', 'accent');
  b.addCyl('amberGlow', 0.16, 0.22, 0.30, -2.25, y + 0.85, 0.15, 8);
  b.addPendantLedBar(-3.5, ceilY, 0.0, 2.6, false, 0.55);

  // 2. Emerald Billiards Table + Iconic Focused Pool Table Pendant!
  b.addBoxBounds('darkWood', -5.85, -2.25, y, 0.78, -5.55, -3.65);
  b.addBoxBounds('plant', -5.65, -2.45, y + 0.78, 0.08, -5.35, -3.85);
  b.addPendantLedBar(-4.05, ceilY, -4.60, 2.8, false, 1.42);

  // 3. Intimate Reading Corner + Warm Glowing Floor Lamp
  b.addBoxBounds('darkWood', -7.05, -4.40, y, 2.75, -9.55, -8.95);
  b.addBox('amberGlow', 2.4, 0.06, 0.08, -5.72, y + 2.65, -8.90);
  b.addChair(-6.45, y, -7.85, 'z+');
  b.addChair(-5.15, y, -7.85, 'z+');
  b.addCyl('metal', 0.04, 0.05, 1.65, -4.25, y, -8.05, 6);
  b.addCyl('amberGlow', 0.22, 0.28, 0.34, -4.25, y + 1.55, -8.05, 8);

  // 4. Chill Sofa Lounge + Glowing Game TV + Beanbags
  b.addBoxBounds('fabric', -0.40, 2.35, y + 0.01, 0.04, -7.10, -3.35);
  b.addSofa(-0.25, 0.85, y + 0.04, -6.75, -3.55, 'x-');
  b.addTable(1.15, 1.85, y + 0.04, -5.80, -4.25, 0.45, 'stoneFloor');
  b.addBoxBounds('metal', 2.30, 2.46, y + 1.05, 1.45, -6.60, -4.50);
  b.addBoxBounds('screen', 2.24, 2.34, y + 1.15, 1.25, -6.45, -4.65);
  b.addCyl('accent', 0.38, 0.48, 0.42, 0.75, y, -7.85, 10);
  b.addCyl('accent', 0.38, 0.48, 0.42, 1.75, y, -7.85, 10);

  // 5. CEO Bar Counter (Glowing Amber Accent near Sky Loggia!)
  b.addBoxBounds('darkWood', -0.10, 2.25, y, 1.08, 0.85, 1.75);
  b.addBoxBounds('stoneFloor', -0.15, 2.30, y + 1.08, 0.07, 0.82, 1.78);
  b.addBox('amberGlow', 2.1, 0.08, 0.08, 1.08, y + 0.94, 0.80);

  b.addPlant(-3.45, y, -8.4, 1.2);
  b.addPlant(1.25, y, -8.4, 1.2);
  b.addPlant(-1.1, y, 0.9, 1.15);
}

/**
 * LEVEL 5 — TẦNG 4 (y: 17.54 .. 21.20m)
 * Theatrical Screening Room & VFX War Room: Moody dark theater with luminous 4K Cinema Screen + single focused War Room beam!
 */
function buildLevel4ScreeningFloor(b) {
  const y = 17.54;
  const ceilY = 21.20;
  b.addSlantedSlab('woodFloor', 2.58, y - 0.10, 0.12, -9.85, 2.06);
  b.addSlantedSlab('wall', 2.58, ceilY, 0.12, -9.85, 2.06);
  b.addElevatorCore(y, ceilY, -9.22);

  // 1. 4K Cinema Screening Display Wall (placed cleanly in Rear-Left bay flanking the Elevator Core!)
  b.addBoxBounds('metal', -6.10, -3.35, y + 0.95, 1.85, -9.62, -9.48);
  b.addBoxBounds('screen', -5.94, -3.51, y + 1.08, 1.58, -9.52, -9.40);

  // 2. Strategic 10-Seat Walnut War Room Table + Single Focused Sculptural Linear Beam
  b.addTable(-1.75, 1.45, y, -5.80, -0.40, 0.78, 'darkWood');
  b.addPendantLedBar(-0.15, ceilY, -3.10, 4.8, true, 0.62);
  for (let i = 0; i < 4; i++) {
    const cz = -5.0 + i * 1.28;
    b.addChair(-2.15, y, cz, 'x+');
    b.addChair(1.85, y, cz, 'x-');
  }
  b.addChair(-0.15, y, 0.05, 'z-', 'accent');

  // 3. VFX & Post-Production Dual-Monitor Editing Row along Slanted West Glass (localized screen pools!)
  for (const ez of [-6.4, -3.6, -0.8]) {
    b.addTable(-6.25, -4.45, y, ez - 0.75, ez + 0.75, 0.76, 'darkWood');
    b.addMonitor(-5.55, y + 0.76, ez - 0.32, 0.78, 0.44, true);
    b.addMonitor(-5.55, y + 0.76, ez + 0.32, 0.78, 0.44, true);
    b.addChair(-4.05, y, ez, 'x-');
  }

  b.addBoxBounds('darkWood', -5.4, -2.8, y, 1.10, 1.05, 1.72);
  b.addPlant(-6.0, y, 1.25, 1.15);
  b.addPlant(1.95, y, 1.25, 1.15);
}

/**
 * LEVEL 6 — TẦNG 5 (y: 21.40 .. 24.94m)
 * Iconic Golden-Amber Crown Sky Lounge, Glowing Sky Bar & Backlit AN PHIM Podcast Studio!
 */
function buildLevel5SkyLoungeFloor(b) {
  const y = 21.40;
  const ceilY = 24.94;
  b.addSlantedSlab('stoneFloor', 2.58, y - 0.10, 0.12, -9.85, 2.06);
  b.addSlantedSlab('wall', 2.58, ceilY, 0.12, -9.85, 2.06);
  b.addElevatorCore(y, ceilY, -9.22);

  // Sculptural Timber Ceiling Baffles with Warm Cove Strips (only on key focal bays!)
  for (const lz of [-6.0, -2.6, 0.0]) {
    b.addBox('darkWood', 7.2, 0.18, 0.14, -1.6, ceilY - 0.18, lz);
    b.addBox('amberGlow', 5.8, 0.06, 0.12, -1.6, ceilY - 0.24, lz + 0.16);
  }

  // 1. VIP Sky Lounge L-Shaped Sofa + Marble Coffee Table
  b.addBoxBounds('fabric', -4.2, 1.6, y + 0.01, 0.04, -2.6, 1.5);
  b.addSofa(-3.8, 0.2, y + 0.04, -2.3, -1.3, 'z-');
  b.addSofa(-3.8, -2.8, y + 0.04, -1.3, 1.1, 'x-');
  b.addCyl('stoneFloor', 0.92, 0.92, 0.08, -1.4, y + 0.44, 0.05, 14);
  b.addCyl('metal', 0.16, 0.26, 0.44, -1.4, y, 0.05, 10);
  b.addChair(0.65, y + 0.04, 0.25, 'x-', 'accent');

  // 2. Amber-Backlit Crown Sky Bar (East Panorama)
  b.addBoxBounds('darkWood', 1.15, 2.25, y, 1.08, -7.2, -3.4);
  b.addBoxBounds('stoneFloor', 1.08, 2.30, y + 1.08, 0.07, -7.25, -3.35);
  b.addBox('amberGlow', 0.10, 0.10, 3.6, 1.10, y + 0.92, -5.3);
  for (const sz of [-6.4, -5.3, -4.2]) {
    b.addCyl('metal', 0.20, 0.20, 0.74, 0.45, y, sz, 8);
    b.addCyl('accent', 0.23, 0.23, 0.08, 0.45, y + 0.74, sz, 8);
  }

  // 3. Round Podcast Studio + Backlit AN PHIM Feature Wall
  b.addCyl('darkWood', 1.15, 1.15, 0.09, -3.7, y + 0.72, -6.0, 16);
  b.addCyl('metal', 0.16, 0.30, 0.72, -3.7, y, -6.0, 10);
  b.addChair(-3.7, y, -7.55, 'z+');
  b.addChair(-3.7, y, -4.45, 'z-');
  b.addChair(-5.15, y, -6.0, 'x+');
  b.addChair(-2.25, y, -6.0, 'x-');

  b.addPlant(-5.2, y, 1.15, 1.25);
  b.addPlant(1.85, y, 1.15, 1.25);
  b.addPlant(1.85, y, -8.55, 1.15);
}

function finalizeMesh(geos, mat, name, { shadow = false } = {}) {
  if (!geos.length) return null;
  const merged = mergeGeometries(geos, false);
  for (const g of geos) g.dispose();
  if (!merged) return null;
  const mesh = new T.Mesh(merged, mat);
  mesh.name = name;
  mesh.castShadow = shadow;
  mesh.receiveShadow = shadow;
  mesh.raycast = () => {};
  mesh.userData = {
    exteriorOnly: true,
    noBatch: true,
    interior: true,
    hqNightShowcase: true
  };
  return mesh;
}

/**
 * Creates the full 6-level HQ Night Interior Showcase group (`hq-night-showcase`).
 * Collapses all 6 levels into ONLY 3 draw calls total (F1 baked + Upper baked + Exterior hollow frame)!
 */
export function buildHqNightInteriorShowcase(frameMatSource) {
  const root = new T.Group();
  root.name = 'hq-night-showcase';
  root.visible = false;
  root.userData = {
    exteriorOnly: true,
    noBatch: true,
    interior: true,
    hqNightShowcase: true
  };

  // Unlit vertex-colored HDR baked lighting material -> true dark moody corners + bright warm hotspots!
  const bakedMat = new T.MeshBasicMaterial({ vertexColors: true });
  bakedMat.userData = { hqNightInteriorMat: true, preserveVertexColors: true };

  const frameMat = frameMatSource
    ? frameMatSource
    : new T.MeshStandardMaterial({ color: 0xe8e0d2, roughness: 0.85, metalness: 0.04 });

  // Sub-group 1: Floor 1 (1 single draw call!)
  const f1Group = new T.Group();
  f1Group.name = 'hq-night-f1-interior';
  f1Group.userData = { exteriorOnly: true, noBatch: true, interior: true, hqNightShowcase: true };
  const b1 = createBakedBuilder(1);
  buildLevel1Floor(b1);
  const f1Mesh = finalizeMesh(b1.bakedGeos, bakedMat, 'hq-night-f1-baked');
  if (f1Mesh) f1Group.add(f1Mesh);
  root.add(f1Group);

  // Sub-group 2: Levels 2..6 (ONLY 1 baked interior draw call — exterior shell uses HQ's original solids + TSL Auto-Cutout!)
  const upperGroup = new T.Group();
  upperGroup.name = 'hq-night-upper-interior';
  upperGroup.userData = { exteriorOnly: true, noBatch: true, interior: true, hqNightShowcase: true };

  const allUpperBaked = [];
  const runLevel = (lvl, fn) => {
    const b = createBakedBuilder(lvl);
    fn(b);
    allUpperBaked.push(...b.bakedGeos);
  };
  runLevel(2, buildLevelMezzanine);
  runLevel(3, buildLevel2Floor);
  runLevel(4, buildLevel3CeoFloor);
  runLevel(5, buildLevel4ScreeningFloor);
  runLevel(6, buildLevel5SkyLoungeFloor);

  const upperMesh = finalizeMesh(allUpperBaked, bakedMat, 'hq-night-upper-baked');
  if (upperMesh) upperGroup.add(upperMesh);
  root.add(upperGroup);

  return root;
}

const _tmpBox = new T.Box3();
const _tmpSize = new T.Vector3();
const _tmpCenter = new T.Vector3();
const _tmpMat4 = new T.Matrix4();
const _tmpRootInv = new T.Matrix4();
const _tmpCorner = new T.Vector3();

/**
 * Harvests live window aperture boxes & CSG-union solid block boxes from HQ's actual meshes
 * (AFTER hq.json overrides!) so TSL Auto-Cutout always matches every window & rounded corner 1:1.
 */
export function syncHqNightShellCutout(hqRoot) {
  if (!hqRoot) return;
  hqRoot.updateMatrixWorld(true);
  const frameRef = hqRoot.getObjectByName('hq-f1-solid') || hqRoot;
  _tmpRootInv.copy(frameRef.matrixWorld).invert();

  const computeLocalBox = (mesh) => {
    const geo = mesh.geometry;
    if (!geo) return null;
    if (!geo.boundingBox) geo.computeBoundingBox();
    if (!geo.boundingBox || geo.boundingBox.isEmpty()) return null;
    _tmpMat4.multiplyMatrices(_tmpRootInv, mesh.matrixWorld);
    _tmpBox.makeEmpty();
    const mn = geo.boundingBox.min, mx = geo.boundingBox.max;
    for (let ix = 0; ix < 2; ix++) {
      for (let iy = 0; iy < 2; iy++) {
        for (let iz = 0; iz < 2; iz++) {
          _tmpCorner.set(ix ? mx.x : mn.x, iy ? mx.y : mn.y, iz ? mx.z : mn.z).applyMatrix4(_tmpMat4);
          _tmpBox.expandByPoint(_tmpCorner);
        }
      }
    }
    return _tmpBox;
  };

  let winIdx = 0;
  let solidIdx = 0;

  hqRoot.traverse(o => {
    if (!o.isMesh || !o.visible || !o.geometry) return;
    if (o.userData?.hqNightShowcase || o.parent?.userData?.hqNightShowcase) return;
    if (o.parent?.name === 'hq-f1-hollow' || o.name === 'hq-entrance-doors') return;

    // 1. Harvest solid envelope blocks (including exact chunkyBoxRadius in .w!) for Rounded-Box CSG Union
    if (o.userData?.hqCutoutSolid && solidIdx < MAX_HQ_CUT_SOLIDS - 1) {
      const b = computeLocalBox(o);
      if (b) {
        const baseR = o.geometry?.userData?.chunkyBoxRadius || 0;
        const scaleR = Math.min(Math.abs(o.scale?.x || 1), Math.abs(o.scale?.z || 1));
        const r = baseR > 0 ? Math.max(0, baseR * scaleR - 0.005) : 0;
        hqNightShellUniformsTSL.solidMins[solidIdx].set(b.min.x + 0.008, b.min.y + 0.008, b.min.z + 0.008, r);
        hqNightShellUniformsTSL.solidMaxs[solidIdx].set(b.max.x - 0.008, b.max.y - 0.008, b.max.z - 0.008, 0);
        solidIdx++;
      }
      return;
    }

    // 2. Harvest live planar HQ glass windows & balcony doors for automatic aperture punching
    const m = o.material;
    const isHqGlass = m && !Array.isArray(m) && (
      m.userData?.hqInteriorParallax || m.userData?.archSurfaceApplied === 'glass-hq'
    );
    if (!isHqGlass) return;
    // Skip non-planar slanted Tower wedge & rear extruded panes (no solid box behind them)
    if (o.userData?.glazedShell || o.geometry.type === 'ExtrudeGeometry') return;
    if (winIdx >= MAX_HQ_CUT_WINS) return;

    const b = computeLocalBox(o);
    if (!b) return;
    b.getSize(_tmpSize);
    b.getCenter(_tmpCenter);
    if (_tmpSize.y < 0.25) return;

    const isZFace = _tmpSize.z < _tmpSize.x;
    if (isZFace) {
      if (_tmpSize.x < 0.25) return;
      const outSign = _tmpCenter.z >= 0 ? 1 : -1;
      const zLo = outSign > 0 ? b.min.z - 0.38 : b.min.z - 0.03;
      const zHi = outSign > 0 ? b.max.z + 0.03 : b.max.z + 0.38;
      hqNightShellUniformsTSL.winCenters[winIdx].set(_tmpCenter.x, _tmpCenter.y, (zLo + zHi) * 0.5, 1.0);
      hqNightShellUniformsTSL.winHalfs[winIdx].set(
        Math.max(0.05, _tmpSize.x * 0.5 - 0.02),
        Math.max(0.05, _tmpSize.y * 0.5 - 0.02),
        (zHi - zLo) * 0.5,
        0
      );
      winIdx++;
    } else {
      if (_tmpSize.z < 0.25) return;
      const outSign = _tmpCenter.x >= 0 ? 1 : -1;
      const xLo = outSign > 0 ? b.min.x - 0.38 : b.min.x - 0.03;
      const xHi = outSign > 0 ? b.max.x + 0.03 : b.max.x + 0.38;
      hqNightShellUniformsTSL.winCenters[winIdx].set((xLo + xHi) * 0.5, _tmpCenter.y, _tmpCenter.z, 0.0);
      hqNightShellUniformsTSL.winHalfs[winIdx].set(
        (xHi - xLo) * 0.5,
        Math.max(0.05, _tmpSize.y * 0.5 - 0.02),
        Math.max(0.05, _tmpSize.z * 0.5 - 0.02),
        0
      );
      winIdx++;
    }
  });

  // Bridge the 10cm interior construction seam between Central Core (x=1.70) & Mezzanine Lower (x=1.80) strictly behind z<=4.55!
  if (solidIdx < MAX_HQ_CUT_SOLIDS) {
    hqNightShellUniformsTSL.solidMins[solidIdx].set(1.66, 3.76, -3.10, 0);
    hqNightShellUniformsTSL.solidMaxs[solidIdx].set(1.84, 5.54, 4.55, 0);
    solidIdx++;
  }

  hqNightShellUniformsTSL.uHqWinCount.value = winIdx;
  hqNightShellUniformsTSL.uHqSolidCount.value = solidIdx;
}

/**
 * Syncs world -> raw-HQ-local inverse matrix & upper-Y compression scale for TSL Auto-Cutout.
 */
export function updateHqNightShellTransform(hqRoot, upperYScale = 1.0) {
  if (!hqRoot) return;
  hqRoot.updateMatrixWorld(true);
  const frameRef = hqRoot.getObjectByName('hq-f1-solid') || hqRoot;
  hqNightShellUniformsTSL.uHqInvMatrix.value.copy(frameRef.matrixWorld).invert();
  hqNightShellUniformsTSL.uHqUpperYScale.value = upperYScale;
}

/**
 * Single-shell showcase toggle for HQ's 6-level Real 3D Interior (active at Night OR Daytime Walk proximity).
 * Keeps HQ's original chunkyBox exterior solids visible 100% of the time and activates TSL Auto-Cutout!
 */
export function setHqNightShowcaseState(hqRoot, showInterior, upperYScale = null) {
  if (!hqRoot) return;
  const showcase = hqRoot.getObjectByName('hq-night-showcase');
  const f1Solid = hqRoot.getObjectByName('hq-f1-solid');
  const f1Hollow = hqRoot.getObjectByName('hq-f1-hollow');
  const f1Sub = showcase?.getObjectByName('hq-night-f1-interior');

  const show = !!showInterior;

  // Single-shell architecture: ALWAYS keep original f1Solid visible & keep legacy f1Hollow hidden!
  if (f1Solid) f1Solid.visible = true;
  if (f1Hollow) f1Hollow.visible = false;

  hqNightShellUniformsTSL.uHqNightCutout.value = show ? 1.0 : 0.0;
  if (show) {
    const validScale = (typeof upperYScale === 'number' && upperYScale > 0)
      ? upperYScale
      : hqNightShellUniformsTSL.uHqUpperYScale.value;
    updateHqNightShellTransform(hqRoot, validScale);
  }

  if (showcase) {
    showcase.visible = show;
    if (f1Sub) f1Sub.visible = show;
  }

  hqRoot.traverse(o => {
    if (o.userData?.hqNightHideSolid) {
      o.visible = !show;
    }
    if (o.isMesh && o.material && !Array.isArray(o.material)) {
      const m = o.material;
      if (m.userData?.hqInteriorParallax || m.userData?.archSurfaceApplied === 'glass-hq') {
        if (m.transparent !== show || m.depthWrite !== !show) {
          m.transparent = show;
          m.depthWrite = !show;
          m.needsUpdate = true;
        }
        o.renderOrder = show ? 4 : 0;
      }
    }
  });
}
