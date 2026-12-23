/**
 * bank-night-interior.js
 * Authentic 2-Story + Double-Height Atrium + Executive VIP Wing Architectural 3D Interior
 * for AN PHIM Bank (`bankBuilding()`), designed directly from `approved-floor-plans.js` ('bld:facility:bank'):
 *
 *  - Floor 1 (y = 0.62 .. 2.74, Double-Height Front Atrium to y = 5.45):
 *      * Polished marble banking hall + 3 warm-brass atrium ring chandeliers behind the grand glass loggia
 *      * 3-Bay Fluted Walnut & White Marble Disbursement/Teller Counter with brass dividers, glowing displays & monitors
 *      * Front-Left Waiting Lounge (emerald velvet sofa, marble table, brass velvet-rope stanchions, glowing Queue Kiosk)
 *      * Rear Wall: fluted walnut feature paneling, glowing gold-framed Cashflow LED Board, walnut credenza & stainless elevator
 *  - Floor 1 — Right Executive CFO VIP Wing (x = +5.15 .. +8.05, y = 0.62 .. 4.38):
 *      * Dark-bronze & brass glass partition with doorway opening seamlessly into Main Hall
 *      * CFO Walnut Desk with banker's lamp & dual monitors, illuminated walnut bookshelf, VIP Emerald Sofa Lounge & brass chandelier
 *  - Floor 2 — Mezzanine Gallery, Reconciliation Room & Treasury Vault (y = 2.96 .. 5.45):
 *      * Brass & glass mezzanine balustrade overlooking the double-height front atrium
 *      * Round Gold-Brass Bank Vault Safe Door + Glowing Gold Bullion Reserve Rack behind security glass
 *      * Glowing Emerald Exchange Rate / Revenue LED Board (visible directly through upper front glass)
 *      * Revenue Reconciliation Conference Table (8 emerald chairs + linear pendant lamp, visible through upper-left windows)
 *
 * Performance:
 *  - Pre-baked architectural radiosity & spotlight pools stored in vertex colors -> 1 SINGLE draw call!
 *  - 0 dynamic PointLights -> 0.0ms runtime GPU cost!
 *  - Single-Shell TSL Auto-Cutout keeps 100% of Bank's exterior Travertine walls, rounded corners & bank.json edits intact!
 */
import * as T from 'three';
import { mergeGeometries } from './vendor/BufferGeometryUtils.js';
import {
  bankNightShellUniformsTSL,
  MAX_BANK_CUT_WINS,
  MAX_BANK_CUT_SOLIDS
} from './tsl-shaders/tsl-architecture.js';

const ALBEDO = {
  marbleFloor:  [0.86, 0.82, 0.75],
  oakFloor:     [0.44, 0.28, 0.16],
  wallCream:    [0.88, 0.84, 0.77],
  ceiling:      [0.92, 0.89, 0.84],
  walnut:       [0.34, 0.21, 0.12],
  darkWood:     [0.20, 0.13, 0.08],
  marbleTop:    [0.94, 0.92, 0.88],
  emerald:      [0.14, 0.44, 0.34],
  emeraldDark:  [0.09, 0.30, 0.24],
  cognac:       [0.54, 0.28, 0.14],
  brass:        [0.82, 0.64, 0.30],
  goldBar:      [0.96, 0.78, 0.28],
  darkSteel:    [0.14, 0.17, 0.20],
  stainless:    [0.64, 0.68, 0.72],
  rug:          [0.36, 0.44, 0.39],
  plant:        [0.18, 0.44, 0.22],
  screenBg:     [0.08, 0.14, 0.16],
  glassTint:    [0.45, 0.68, 0.68]
};

const EMITTER_BOOST = {
  lampWarm:   [2.85, 2.24, 1.38],
  lampSoft:   [2.25, 1.72, 1.02],
  coveGold:   [2.10, 1.54, 0.82],
  ledEmerald: [0.68, 2.25, 1.48],
  ledAmber:   [2.45, 1.55, 0.56],
  ledScreen:  [1.15, 1.78, 1.88],
  goldGlow:   [2.35, 1.82, 0.65]
};

// Carefully designed 3D architectural lighting pools (chandeliers, teller task spots, vault rim, VIP warm lounge)
const ZONE_LIGHTS = {
  f1Main: {
    y0: 0.62, y1: 2.74,
    amb: [0.34, 0.27, 0.20],
    lights: [
      // 3 Grand Atrium Chandeliers (warm glowing pools across front marble floor & portico glass!)
      { x: -2.40, y: 3.95, z: 1.75, r: 5.4, int: 2.35, col: [1.00, 0.80, 0.52], cone: 0.22 },
      { x:  0.00, y: 3.95, z: 1.75, r: 5.8, int: 2.65, col: [1.00, 0.82, 0.54], cone: 0.22 },
      { x:  2.40, y: 3.95, z: 1.75, r: 5.4, int: 2.35, col: [1.00, 0.80, 0.52], cone: 0.22 },
      // Focused warm downlights over the 3-Bay Teller / Disbursement Counter
      { x: -2.65, y: 2.62, z: -0.18, r: 3.8, int: 2.15, col: [1.00, 0.84, 0.58], cone: 0.36 },
      { x: -1.05, y: 2.62, z: -0.18, r: 4.0, int: 2.25, col: [1.00, 0.84, 0.58], cone: 0.36 },
      { x:  0.55, y: 2.62, z: -0.18, r: 3.8, int: 2.15, col: [1.00, 0.84, 0.58], cone: 0.36 },
      // Rear Cashflow Board & Credenza wash + Elevator foyer accent
      { x: -0.10, y: 2.60, z: -2.75, r: 4.2, int: 1.65, col: [1.00, 0.78, 0.48], cone: 0.18 },
      { x:  2.85, y: 2.60, z: -2.70, r: 3.4, int: 1.45, col: [0.96, 0.86, 0.68], cone: 0.22 },
      // Front-left emerald waiting lounge warm floor-lamp glow
      { x: -3.65, y: 2.30, z:  1.80, r: 3.6, int: 1.75, col: [1.00, 0.76, 0.44], cone: 0.12 }
    ]
  },
  vipWing: {
    y0: 0.62, y1: 4.38,
    amb: [0.36, 0.27, 0.19],
    lights: [
      // Executive Wing Brass Pendant Chandelier (center of high vaulted ceiling)
      { x: 6.62, y: 3.72, z: -0.75, r: 5.2, int: 2.55, col: [1.00, 0.78, 0.46], cone: 0.20 },
      // CFO Banker's Desk Lamp warm spotlight pool
      { x: 6.60, y: 2.15, z: -1.45, r: 3.2, int: 1.95, col: [1.00, 0.82, 0.50], cone: 0.28 },
      // VIP Sofa Lounge warm accent (shines right out through front & right VIP windows!)
      { x: 6.62, y: 2.85, z:  1.05, r: 3.8, int: 2.10, col: [1.00, 0.79, 0.48], cone: 0.16 },
      // Illuminated Rear Walnut Bookshelf LED wash
      { x: 6.60, y: 2.55, z: -3.05, r: 2.8, int: 1.45, col: [1.00, 0.74, 0.38], cone: 0.0 }
    ]
  },
  f2Mezz: {
    y0: 2.96, y1: 5.45,
    amb: [0.34, 0.27, 0.20],
    lights: [
      // Dramatic Golden Rim Spotlight onto the Round Bank Vault Safe Door & Gold Bullion Rack!
      { x: -3.15, y: 5.22, z: -2.45, r: 4.2, int: 2.45, col: [1.00, 0.82, 0.46], cone: 0.32 },
      // Rear Exchange Rate Board + Upper Central Gallery Chandelier Glow
      { x:  0.25, y: 5.22, z: -1.95, r: 4.6, int: 2.25, col: [1.00, 0.84, 0.56], cone: 0.24 },
      // Linear Pendant over Reconciliation Conference Table (shines cleanly out of upper-left windows!)
      { x: -2.75, y: 4.95, z:  0.05, r: 4.2, int: 2.35, col: [1.00, 0.83, 0.54], cone: 0.30 },
      // Mezzanine Overlook & Elevator Foyer warm accent
      { x:  2.85, y: 5.15, z: -0.90, r: 4.2, int: 1.90, col: [1.00, 0.80, 0.50], cone: 0.20 }
    ]
  }
};

function createBakedZoneBuilder(zoneKey) {
  const zone = ZONE_LIGHTS[zoneKey];
  const levelLights = zone.lights;
  const bakedGeos = [];
  const floorH = Math.max(0.5, zone.y1 - zone.y0);

  const bakeAndPush = (matKey, rawGeo) => {
    const g = rawGeo.index ? rawGeo.toNonIndexed() : rawGeo;
    if (g !== rawGeo) rawGeo.dispose();
    if (g.attributes.uv) g.deleteAttribute('uv');

    const pos = g.attributes.position;
    const norm = g.attributes.normal;
    const colors = new Float32Array(pos.count * 3);
    const alb = ALBEDO[matKey] || ALBEDO.wallCream;
    const emit = EMITTER_BOOST[matKey] || null;

    for (let i = 0; i < pos.count; i++) {
      if (emit) {
        colors[i * 3]     = emit[0];
        colors[i * 3 + 1] = emit[1];
        colors[i * 3 + 2] = emit[2];
        continue;
      }

      const vx = pos.getX(i), vy = pos.getY(i), vz = pos.getZ(i);
      const nx = norm.getX(i), ny = norm.getY(i), nz = norm.getZ(i);

      const hNorm = Math.max(0, Math.min(1, (vy - zone.y0) / floorH));
      const contactAO = 0.58 + 0.42 * Math.min(1, hNorm / 0.24);
      const orientShade = ny > 0.4 ? 1.08 : ny < -0.4 ? 0.72 : 0.92;

      let lr = zone.amb[0] * contactAO * orientShade;
      let lg = zone.amb[1] * contactAO * orientShade;
      let lb = zone.amb[2] * contactAO * orientShade;

      for (let k = 0; k < levelLights.length; k++) {
        const L = levelLights[k];
        const dx = L.x - vx, dy = L.y - vy, dz = L.z - vz;
        const d2 = dx * dx + dy * dy + dz * dz;
        const r2 = L.r * L.r;
        if (d2 >= r2) continue;
        const d = Math.sqrt(d2) + 0.001;
        const t = 1.0 - d / L.r;
        const atten = t * t * (L.int / (1.0 + d2 * 0.12));

        let spotF = 1.0;
        if (L.cone > 0.01) {
          const downCos = Math.max(0, (L.y - vy) / d);
          const edge = Math.max(0, (downCos - (1.0 - (1.0 - L.cone) * 1.45)) / Math.max(0.15, (1.0 - L.cone) * 1.45));
          spotF = 0.18 + 0.82 * (edge * edge);
        }

        const ndl = (nx * dx + ny * dy + nz * dz) / d;
        const wrapDiff = Math.max(0.14, ndl * 0.62 + 0.38);
        const contrib = atten * spotF * wrapDiff;

        lr += L.col[0] * contrib;
        lg += L.col[1] * contrib;
        lb += L.col[2] * contrib;
      }

      colors[i * 3]     = Math.min(3.0, alb[0] * lr * 1.48);
      colors[i * 3 + 1] = Math.min(3.0, alb[1] * lg * 1.48);
      colors[i * 3 + 2] = Math.min(3.0, alb[2] * lb * 1.48);
    }

    g.setAttribute('color', new T.BufferAttribute(colors, 3));
    bakedGeos.push(g);
  };

  const addBox = (matKey, w, h, d, x, yBottom, z, rotY = 0) => {
    if (w <= 0.001 || h <= 0.001 || d <= 0.001) return;
    const isSubdiv = !EMITTER_BOOST[matKey] && (w > 1.8 || h > 1.8 || d > 1.8);
    const sx = isSubdiv ? Math.min(10, Math.max(1, Math.round(w / 1.05))) : 1;
    const sy = isSubdiv ? Math.min(5,  Math.max(1, Math.round(h / 1.05))) : 1;
    const sz = isSubdiv ? Math.min(10, Math.max(1, Math.round(d / 1.05))) : 1;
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

  const addCyl = (matKey, rTop, rBot, h, x, yBottom, z, segs = 12, rotX = 0, rotZ = 0) => {
    const g = new T.CylinderGeometry(rTop, rBot, h, segs);
    if (rotX) g.rotateX(rotX);
    if (rotZ) g.rotateZ(rotZ);
    g.translate(x, yBottom + h * 0.5, z);
    bakeAndPush(matKey, g);
  };

  const addRingChandelier = (x, yTop, z, radius = 0.62, drop = 1.15) => {
    // Slim ceiling canopy + 3 suspension rods + glowing brass chandelier ring
    addCyl('brass', 0.16, 0.18, 0.05, x, yTop - 0.05, z, 12);
    const yRing = yTop - drop;
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2;
      addCyl('darkSteel', 0.012, 0.012, drop, x + Math.cos(a) * radius * 0.85, yRing, z + Math.sin(a) * radius * 0.85, 6);
    }
    const segs = 12;
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const sx = x + Math.cos(a) * radius;
      const sz = z + Math.sin(a) * radius;
      const segLen = (2 * Math.PI * radius) / segs + 0.03;
      addBox('brass', segLen, 0.09, 0.07, sx, yRing + 0.03, sz, -a + Math.PI * 0.5);
      addBox('lampWarm', segLen * 0.92, 0.055, 0.055, sx, yRing, sz, -a + Math.PI * 0.5);
    }
  };

  const addChair = (x, y, z, facing = 'z+', seatMat = 'emerald') => {
    addBox('darkWood', 0.48, 0.40, 0.48, x, y, z);
    addBox(seatMat, 0.44, 0.09, 0.44, x, y + 0.40, z);
    const bx = facing === 'x+' ? x - 0.19 : facing === 'x-' ? x + 0.19 : x;
    const bz = facing === 'z+' ? z - 0.19 : facing === 'z-' ? z + 0.19 : z;
    const bw = (facing === 'x+' || facing === 'x-') ? 0.09 : 0.44;
    const bd = (facing === 'z+' || facing === 'z-') ? 0.09 : 0.44;
    addBox(seatMat, bw, 0.42, bd, bx, y + 0.43, bz);
  };

  const addSofa = (x0, x1, y, z0, z1, backSide = 'z-', matKey = 'emerald') => {
    const cx = (x0 + x1) * 0.5, cz = (z0 + z1) * 0.5;
    const w = x1 - x0, d = z1 - z0;
    addBox('darkWood', w, 0.18, d, cx, y, cz);
    addBox(matKey, w - 0.06, 0.24, d - 0.06, cx, y + 0.18, cz);
    if (backSide === 'z-') addBox(matKey, w, 0.48, 0.20, cx, y + 0.32, z0 + 0.10);
    else if (backSide === 'z+') addBox(matKey, w, 0.48, 0.20, cx, y + 0.32, z1 - 0.10);
    else if (backSide === 'x-') addBox(matKey, 0.20, 0.48, d, x0 + 0.10, y + 0.32, cz);
    else if (backSide === 'x+') addBox(matKey, 0.20, 0.48, d, x1 - 0.10, y + 0.32, cz);
    // Brass base accent trim
    addBox('brass', w + 0.01, 0.03, d + 0.01, cx, y + 0.02, cz);
  };

  const addPlant = (x, y, z, scale = 1.0) => {
    addCyl('marbleTop', 0.24 * scale, 0.19 * scale, 0.42 * scale, x, y, z, 10);
    addCyl('brass', 0.25 * scale, 0.25 * scale, 0.04 * scale, x, y + 0.38 * scale, z, 10);
    addCyl('darkWood', 0.045 * scale, 0.055 * scale, 0.48 * scale, x, y + 0.38 * scale, z, 6);
    addCyl('plant', 0.14 * scale, 0.38 * scale, 0.64 * scale, x, y + 0.68 * scale, z, 8);
    addCyl('plant', 0.06 * scale, 0.26 * scale, 0.42 * scale, x, y + 1.14 * scale, z, 8);
  };

  const addElevatorDoor = (cx, yFloor, zWall, h = 2.02) => {
    const w = 1.24;
    addBox('darkSteel', w + 0.20, h + 0.12, 0.08, cx, yFloor, zWall + 0.04);
    addBox('brass', w + 0.24, 0.04, 0.10, cx, yFloor + h + 0.10, zWall + 0.04);
    addBox('stainless', w * 0.48, h, 0.05, cx - w * 0.255, yFloor, zWall + 0.06);
    addBox('stainless', w * 0.48, h, 0.05, cx + w * 0.255, yFloor, zWall + 0.06);
    addBox('darkSteel', 0.024, h, 0.06, cx, yFloor, zWall + 0.065);
    // Illuminated brass/emerald floor display header
    addBox('darkSteel', 0.34, 0.10, 0.05, cx, yFloor + h + 0.16, zWall + 0.05);
    addBox('ledEmerald', 0.22, 0.04, 0.06, cx, yFloor + h + 0.19, zWall + 0.055);
    // Call button panel
    addBox('brass', 0.08, 0.22, 0.04, cx + w * 0.5 + 0.18, yFloor + 0.96, zWall + 0.05);
    addBox('lampWarm', 0.03, 0.03, 0.05, cx + w * 0.5 + 0.18, yFloor + 1.07, zWall + 0.055);
  };

  return { bakedGeos, addBox, addBoxBounds, addCyl, addRingChandelier, addChair, addSofa, addPlant, addElevatorDoor };
}

/**
 * FLOOR 1 — GRAND BANKING HALL & DOUBLE-HEIGHT ATRIUM (y = 0.62 .. 2.74, Atrium up to 5.45)
 */
function buildBankFloor1Main(b) {
  const y0 = 0.62;
  // 1. Polished Cream Marble Floor + Warm Walnut Perimeter Border Inlay
  b.addBoxBounds('marbleFloor', -5.12, 5.14, y0, 0.05, -3.86, 2.86);
  b.addBoxBounds('oakFloor', -4.70, 4.70, y0 + 0.045, 0.012, -3.45, -3.28);
  b.addBoxBounds('oakFloor', -4.70, 4.70, y0 + 0.045, 0.012, 2.38, 2.55);

  // Inner backing wall shell (inset slightly from exterior stone so zero exterior Z-fighting)
  b.addBoxBounds('wallCream', -5.12, 5.14, y0, 2.18, -3.86, -3.76); // Rear wall
  // Warm vertical walnut accent flutes along central rear feature wall
  for (let fx = -2.20; fx <= 1.80; fx += 0.28) {
    b.addBox('walnut', 0.08, 2.10, 0.05, fx, y0 + 0.05, -3.74);
  }
  // Golden LED cove trim along top of rear wall
  b.addBoxBounds('coveGold', -4.90, 4.90, 2.66, 0.05, -3.75, -3.69);

  // 2. 3 Sculptural Warm-Brass Ring Chandeliers suspended in the Double-Height Front Atrium!
  b.addRingChandelier(-2.45, 5.42, 1.85, 0.58, 1.48);
  b.addRingChandelier( 0.00, 5.42, 1.85, 0.72, 1.32);
  b.addRingChandelier( 2.45, 5.42, 1.85, 0.58, 1.48);

  // 3. 3-Bay Luxury Marble & Walnut Disbursement / Teller Counter (x: -3.75 .. +1.55, z: -0.62 .. +0.20)
  {
    const cx = -1.10, cz = -0.22, w = 5.30, d = 0.82;
    // Recessed dark plinth + glowing warm under-counter LED strip
    b.addBox('darkWood', w - 0.14, 0.14, d - 0.14, cx, y0 + 0.05, cz);
    b.addBox('coveGold', w - 0.08, 0.045, 0.04, cx, y0 + 0.07, cz + d * 0.5 - 0.03);
    // Fluted walnut body + 3 horizontal brass trim lines
    b.addBox('walnut', w, 0.88, d, cx, y0 + 0.18, cz);
    for (const fy of [0.34, 0.62, 0.88]) {
      b.addBox('brass', w + 0.02, 0.025, 0.04, cx, y0 + fy, cz + d * 0.5);
    }
    // White marble transaction top ledge + rear teller desk
    b.addBox('marbleTop', w + 0.08, 0.08, d * 0.52, cx, y0 + 1.04, cz + d * 0.24);
    b.addBox('oakFloor', w - 0.12, 0.06, d * 0.55, cx, y0 + 0.76, cz - d * 0.18);
    // 3 Teller bays with brass posts, glass dividers & glowing counter number beacons!
    const bays = 3;
    const bayW = w / bays;
    for (let i = 0; i <= bays; i++) {
      const px = cx - w * 0.5 + i * bayW;
      b.addBox('brass', 0.045, 0.78, 0.045, px, y0 + 1.12, cz + d * 0.22);
    }
    b.addBox('brass', w + 0.04, 0.045, 0.05, cx, y0 + 1.88, cz + d * 0.22);
    for (let i = 0; i < bays; i++) {
      const bx = cx - w * 0.5 + (i + 0.5) * bayW;
      // Glowing counter status header (amber CHI / emerald THU accent)
      b.addBox('darkSteel', 0.42, 0.13, 0.07, bx, y0 + 1.94, cz + d * 0.22);
      b.addBox(i === 1 ? 'ledEmerald' : 'ledAmber', 0.30, 0.06, 0.08, bx, y0 + 1.975, cz + d * 0.22);
      // Teller monitor & cash counter behind desk
      b.addBox('darkSteel', 0.38, 0.26, 0.04, bx - 0.22, y0 + 0.88, cz - 0.12);
      b.addBox('ledScreen', 0.32, 0.20, 0.02, bx - 0.22, y0 + 0.91, cz - 0.14);
      b.addBox('stainless', 0.20, 0.12, 0.18, bx + 0.28, y0 + 0.82, cz - 0.10);
      // Staff chair behind counter & guest chair in front
      b.addChair(bx, y0 + 0.05, cz - 0.76, 'z+', 'cognac');
      b.addChair(bx, y0 + 0.05, cz + 0.78, 'z-', 'emerald');
    }
  }

  // 4. Brass Velvet-Rope Stanchions + Glowing Touchscreen Queue Kiosk near front entrance
  for (let i = 0; i < 4; i++) {
    const sx = -2.85 + i * 1.35;
    b.addCyl('brass', 0.11, 0.12, 0.04, sx, y0 + 0.05, 1.48, 10);
    b.addCyl('brass', 0.022, 0.022, 0.80, sx, y0 + 0.09, 1.48, 8);
    b.addCyl('brass', 0.042, 0.042, 0.06, sx, y0 + 0.88, 1.48, 8);
    if (i < 3) {
      b.addBox('cognac', 1.30, 0.032, 0.032, sx + 0.675, y0 + 0.76, 1.48);
    }
  }
  // Queue Kiosk right inside main doors
  b.addBox('darkSteel', 0.42, 1.24, 0.28, -1.68, y0 + 0.05, 2.28);
  b.addBox('brass', 0.44, 0.04, 0.30, -1.68, y0 + 1.28, 2.28);
  b.addBox('ledEmerald', 0.30, 0.34, 0.03, -1.68, y0 + 0.88, 2.42);

  // 5. Front-Left Waiting Lounge (visible through front-left & side-left lower windows!)
  b.addBoxBounds('rug', -4.75, -2.55, y0 + 0.05, 0.02, 1.15, 2.65);
  b.addSofa(-4.65, -3.95, y0 + 0.07, 1.25, 2.55, 'x-', 'emerald');
  b.addBox('walnut', 0.56, 0.34, 0.88, -3.35, y0 + 0.07, 1.90);
  b.addBox('marbleTop', 0.62, 0.05, 0.94, -3.35, y0 + 0.41, 1.90);
  // Warm brass floor lamp beside waiting sofa
  b.addCyl('brass', 0.14, 0.14, 0.04, -4.45, y0 + 0.07, 2.68, 10);
  b.addCyl('brass', 0.02, 0.02, 1.48, -4.45, y0 + 0.11, 2.68, 8);
  b.addCyl('lampSoft', 0.18, 0.22, 0.26, -4.45, y0 + 1.54, 2.68, 10);

  // 6. Rear Wall: Cashflow LED Board, Walnut Credenza, Elevator Door & ATM Alcove
  // Glowing Gold-Framed Cashflow / Budget LED Board
  b.addBox('darkSteel', 2.95, 1.15, 0.08, -0.15, y0 + 0.92, -3.70);
  b.addBox('brass', 3.02, 0.04, 0.10, -0.15, y0 + 2.06, -3.70);
  b.addBox('brass', 3.02, 0.04, 0.10, -0.15, y0 + 0.90, -3.70);
  b.addBox('cognac', 2.82, 0.18, 0.04, -0.15, y0 + 1.84, -3.65);
  // Glowing bar chart indicators inside the Cashflow LED Board
  for (let i = 0; i < 6; i++) {
    const bh = 0.24 + ((i * 37) % 5) * 0.10;
    b.addBox(i % 2 === 0 ? 'ledEmerald' : 'ledAmber', 0.22, bh, 0.03, -1.18 + i * 0.42, y0 + 1.04, -3.64);
  }
  // Walnut filing credenza (rear-left)
  b.addBoxBounds('walnut', -4.82, -2.35, y0 + 0.05, 1.05, -3.72, -3.22);
  b.addBoxBounds('marbleTop', -4.85, -2.32, y0 + 1.10, 0.05, -3.74, -3.20);
  // Brushed stainless & brass Elevator Door (rear-right)
  b.addElevatorDoor(2.85, y0 + 0.05, -3.76, 1.96);
  // Indoor ATM / Self-Service Terminal bay (front-right near glass partition)
  b.addBoxBounds('walnut', 3.85, 4.65, y0 + 0.05, 1.72, 1.35, 2.55);
  b.addBox('ledScreen', 0.04, 0.34, 0.42, 3.83, y0 + 1.08, 1.72);
  b.addBox('ledScreen', 0.04, 0.34, 0.42, 3.83, y0 + 1.08, 2.24);
  // Plants
  b.addPlant(-4.65, y0 + 0.05, 0.62, 0.95);
  b.addPlant(4.35, y0 + 0.05, 0.65, 0.95);
  b.addPlant(4.35, y0 + 0.05, -3.35, 0.95);

  // Recessed warm ceiling downlights beneath the Floor-2 mezzanine overhang
  for (const lx of [-3.4, -1.2, 1.0, 3.2]) {
    for (const lz of [-2.4, -0.3]) {
      b.addCyl('lampWarm', 0.14, 0.14, 0.04, lx, 2.71, lz, 10);
    }
  }
}

/**
 * FLOOR 1 — RIGHT EXECUTIVE CFO VIP WING (x = +5.15 .. +8.05, z = -3.55 .. +1.96, y = 0.62 .. 4.38)
 */
function buildBankVipWing(b) {
  const y0 = 0.62;
  // 1. Rich Warm Oak & Cream Marble Executive Floor + Ceiling (y = 4.34)
  b.addBoxBounds('oakFloor', 5.14, 8.06, y0, 0.05, -3.55, 1.96);
  b.addBoxBounds('ceiling', 5.14, 8.06, 4.34, 0.06, -3.55, 1.96);
  // Warm golden ceiling cove strips running along the executive suite ceiling
  b.addBoxBounds('coveGold', 5.30, 7.90, 4.28, 0.05, -3.35, -3.27);
  b.addBoxBounds('coveGold', 5.30, 7.90, 4.28, 0.05,  1.72,  1.80);

  // Dark-bronze & brass glass partition dividing Main Hall <-> VIP Executive Suite (open doorway z: -0.85..+0.55)
  b.addBoxBounds('darkSteel', 5.14, 5.22, y0 + 0.05, 2.12, -3.55, -0.85);
  b.addBoxBounds('brass',     5.13, 5.23, y0 + 1.12, 0.035, -3.55, -0.85);
  b.addBoxBounds('darkSteel', 5.14, 5.22, y0 + 0.05, 2.12,  0.55,  1.96);
  b.addBoxBounds('brass',     5.13, 5.23, y0 + 1.12, 0.035,  0.55,  1.96);
  b.addBoxBounds('darkSteel', 5.14, 5.22, y0 + 2.16, 0.08, -3.55,  1.96);

  // 2. Sculptural Brass Pendant Chandelier in high executive ceiling
  b.addRingChandelier(6.62, 4.34, -0.65, 0.56, 0.88);

  // 3. Rear Illuminated Walnut Executive Bookshelf & Trophy Credenza (z = -3.48 .. -2.96)
  b.addBoxBounds('walnut', 5.45, 7.75, y0 + 0.05, 2.65, -3.50, -3.02);
  for (const sy of [1.15, 1.85, 2.55]) {
    b.addBoxBounds('coveGold', 5.58, 7.62, y0 + sy, 0.04, -3.04, -2.98);
    b.addBoxBounds('brass', 5.55, 7.65, y0 + sy - 0.04, 0.03, -3.05, -2.97);
  }
  b.addBoxBounds('marbleTop', 5.42, 7.78, y0 + 0.92, 0.05, -3.52, -2.92);

  // 4. CFO Executive Walnut Desk + Brass Banker's Lamp + Dual Displays + Leather Chairs
  b.addBoxBounds('walnut', 5.65, 7.50, y0 + 0.05, 0.74, -1.92, -1.05);
  b.addBoxBounds('marbleTop', 5.62, 7.53, y0 + 0.79, 0.05, -1.95, -1.02);
  b.addBoxBounds('brass', 5.64, 7.51, y0 + 0.44, 0.03, -1.04, -1.01);
  // Dual displays + glowing green-gold banker's lamp on CFO desk
  b.addBox('darkSteel', 0.46, 0.30, 0.04, 6.28, y0 + 0.88, -1.55);
  b.addBox('ledScreen', 0.40, 0.24, 0.02, 6.28, y0 + 0.91, -1.52);
  b.addCyl('brass', 0.08, 0.10, 0.04, 7.12, y0 + 0.84, -1.42, 8);
  b.addCyl('brass', 0.02, 0.02, 0.30, 7.12, y0 + 0.88, -1.42, 6);
  b.addBox('lampWarm', 0.24, 0.10, 0.14, 7.12, y0 + 1.14, -1.42);
  b.addChair(6.58, y0 + 0.05, -2.28, 'z+', 'cognac');
  b.addChair(6.10, y0 + 0.05, -0.62, 'z-', 'emerald');
  b.addChair(7.05, y0 + 0.05, -0.62, 'z-', 'emerald');

  // 5. VIP Client Sofa Lounge (front half of right wing — shines right through Front & East VIP windows!)
  b.addBoxBounds('rug', 5.45, 7.75, y0 + 0.05, 0.02, 0.25, 1.82);
  b.addSofa(5.65, 7.55, y0 + 0.07, 1.12, 1.76, 'z+', 'emerald');
  b.addBox('walnut', 1.15, 0.34, 0.54, 6.60, y0 + 0.07, 0.62);
  b.addBox('marbleTop', 1.22, 0.05, 0.60, 6.60, y0 + 0.41, 0.62);
  // Warm brass standing lamp & corner marble planter
  b.addCyl('brass', 0.14, 0.14, 0.04, 5.55, y0 + 0.07, 1.65, 10);
  b.addCyl('brass', 0.02, 0.02, 1.52, 5.55, y0 + 0.11, 1.65, 8);
  b.addCyl('lampSoft', 0.19, 0.24, 0.28, 5.55, y0 + 1.58, 1.65, 10);
  b.addPlant(7.58, y0 + 0.05, -0.10, 0.95);
}

/**
 * FLOOR 2 — MEZZANINE GALLERY, RECONCILIATION ROOM & TREASURY VAULT (y = 2.96 .. 5.45)
 */
function buildBankFloor2Mezzanine(b) {
  const y0 = 2.96;
  // 1. Mezzanine Slab (recessed at z = +1.42 to open the grand double-height front atrium!)
  //    Aligned cleanly right at the front facade horizontal mullion y = 2.72..2.96!
  b.addBoxBounds('ceiling',     -5.12, 5.14, 2.74, 0.18, -3.86, 1.44);
  b.addBoxBounds('marbleFloor', -5.12, 5.14, 2.92, 0.05, -3.86, 1.44);
  // Top Main Ceiling closing the upper hall neatly below roof eaves (y = 5.42)
  b.addBoxBounds('ceiling',     -5.12, 5.14, 5.42, 0.08, -3.86, 2.86);
  // Warm golden ceiling perimeter cove LED strips (visible right through upper windows!)
  b.addBoxBounds('coveGold', -4.92, 4.92, 5.34, 0.05, -3.72, -3.65);
  b.addBoxBounds('coveGold', -4.92, 4.92, 5.34, 0.05,  2.65,  2.72);
  b.addBoxBounds('coveGold', -5.02, -4.95, 5.34, 0.05, -3.68, 2.68);

  // Brass & Glass Mezzanine Overlook Balustrade along front balcony edge (z = +1.40)
  b.addBoxBounds('walnut', -5.08, 5.08, 2.76, 0.22, 1.38, 1.46);
  b.addBoxBounds('brass',  -5.08, 5.08, 2.96, 0.05, 1.41, 1.47);
  b.addBoxBounds('brass',  -5.02, 5.02, 3.88, 0.045, 1.38, 1.44);
  for (let bx = -4.95; bx <= 4.95; bx += 1.65) {
    b.addBox('darkSteel', 0.045, 0.92, 0.045, bx, 2.96, 1.41);
  }
  b.addBoxBounds('glassTint', -4.92, 4.92, 3.06, 0.76, 1.40, 1.42);

  // Rear backing wall for Floor 2
  b.addBoxBounds('wallCream', -5.12, 5.14, y0, 2.46, -3.86, -3.76);

  // 2. SIGNATURE FEATURE: ROUND GOLD-BRASS BANK VAULT SAFE DOOR + GOLD BULLION RACK (rear-left!)
  {
    const vx = -3.65, vy = y0 + 1.18, vz = -3.66;
    // Steel & brass vault bulkhead frame
    b.addBox('darkSteel', 2.25, 2.28, 0.20, vx, y0 + 0.04, vz);
    b.addBox('brass', 2.32, 0.06, 0.24, vx, y0 + 2.30, vz);
    // Heavy circular brushed-steel & gold-brass bank vault door (facing +Z straight toward the front glass!)
    b.addCyl('darkSteel', 0.92, 0.92, 0.16, vx, vy - 0.08, vz + 0.12, 20, Math.PI * 0.5);
    b.addCyl('brass',     0.84, 0.84, 0.18, vx, vy - 0.09, vz + 0.14, 20, Math.PI * 0.5);
    b.addCyl('stainless', 0.66, 0.66, 0.19, vx, vy - 0.095, vz + 0.16, 18, Math.PI * 0.5);
    // Central spoked brass combination wheel + warm rim highlight (real 8-spoke vault wheel!)
    b.addCyl('goldGlow',  0.22, 0.22, 0.24, vx, vy - 0.12, vz + 0.19, 12, Math.PI * 0.5);
    for (let s = 0; s < 4; s++) {
      b.addCyl('brass', 0.028, 0.028, 0.96, vx, vy - 0.48, vz + 0.27, 6, 0, (s * Math.PI) / 4);
    }
    // Glowing Gold Bullion Reserve Display Rack right beside the vault door (x: -2.35 .. -1.45)
    b.addBoxBounds('darkSteel', -2.42, -1.42, y0 + 0.04, 1.98, -3.70, -3.26);
    for (let row = 0; row < 4; row++) {
      const ry = y0 + 0.28 + row * 0.42;
      b.addBoxBounds('brass', -2.36, -1.48, ry, 0.04, -3.66, -3.28);
      // Stacked glowing gold bullion bars!
      for (let col = 0; col < 3; col++) {
        b.addBox('goldGlow', 0.22, 0.12, 0.22, -2.20 + col * 0.28, ry + 0.05, -3.46);
      }
    }
    // Security dark-steel vault divider frame
    b.addBoxBounds('darkSteel', -1.32, -1.26, y0 + 0.04, 2.36, -3.76, -2.02);
  }

  // 3. Glowing Emerald Exchange Rate & Revenue LED Board (rear-center, straight through upper front glass!)
  b.addBox('darkSteel', 2.85, 1.18, 0.08, 0.30, y0 + 0.72, -3.70);
  b.addBox('brass', 2.92, 0.045, 0.10, 0.30, y0 + 1.88, -3.70);
  b.addBox('brass', 2.92, 0.045, 0.10, 0.30, y0 + 0.70, -3.70);
  b.addBox('emerald', 2.72, 0.20, 0.04, 0.30, y0 + 1.66, -3.65);
  for (let r = 0; r < 4; r++) {
    const ry = y0 + 1.44 - r * 0.18;
    b.addBox('wallCream',  0.86, 0.055, 0.03, -0.45, ry, -3.64);
    b.addBox('ledEmerald', 0.56, 0.055, 0.03,  0.42, ry, -3.64);
    b.addBox('ledAmber',   0.52, 0.055, 0.03,  1.12, ry, -3.64);
  }

  // 4. Floor-2 Elevator Door (rear-right, aligned vertically with Floor-1 Elevator at x = +2.85!)
  b.addElevatorDoor(2.85, y0 + 0.04, -3.76, 1.98);

  // 5. Revenue Reconciliation Conference Table & Linear Brass Pendant (left-mid — visible through upper-left windows!)
  {
    const tx = -2.65, tz = -0.15;
    b.addBox('walnut', 3.15, 0.09, 1.16, tx, y0 + 0.72, tz);
    b.addBox('marbleTop', 2.55, 0.03, 0.62, tx, y0 + 0.81, tz);
    b.addBox('darkSteel', 0.16, 0.72, 0.72, tx - 1.05, y0 + 0.04, tz);
    b.addBox('darkSteel', 0.16, 0.72, 0.72, tx + 1.05, y0 + 0.04, tz);
    // 6 emerald chairs around the reconciliation table
    for (let i = 0; i < 3; i++) {
      const cx = tx - 0.95 + i * 0.95;
      b.addChair(cx, y0 + 0.04, tz - 0.82, 'z+', 'emerald');
      b.addChair(cx, y0 + 0.04, tz + 0.82, 'z-', 'emerald');
    }
    // Glowing linear brass suspension light directly above conference table
    b.addBox('brass', 2.40, 0.06, 0.14, tx, 4.86, tz);
    b.addBox('lampWarm', 2.32, 0.05, 0.10, tx, 4.82, tz);
    b.addCyl('darkSteel', 0.012, 0.012, 0.56, tx - 0.95, 4.86, tz, 6);
    b.addCyl('darkSteel', 0.012, 0.012, 0.56, tx + 0.95, 4.86, tz, 6);
  }

  // 6. Mezzanine Executive Reception Lounge (right side overlooking atrium)
  b.addBoxBounds('rug', 1.45, 4.55, y0 + 0.04, 0.02, -1.25, 0.95);
  b.addSofa(3.75, 4.45, y0 + 0.06, -1.05, 0.65, 'x+', 'cognac');
  b.addBox('walnut', 0.72, 0.34, 1.15, 2.75, y0 + 0.06, -0.20);
  b.addBox('marbleTop', 0.78, 0.05, 1.22, 2.75, y0 + 0.40, -0.20);
  b.addChair(1.90, y0 + 0.06, -0.58, 'x+', 'emerald');
  b.addChair(1.90, y0 + 0.06,  0.22, 'x+', 'emerald');
  b.addPlant(4.35, y0 + 0.04, -3.35, 0.90);
  b.addPlant(-4.65, y0 + 0.04, 0.95, 0.88);
}

/**
 * Builds Bank's complete 2-story + VIP Wing baked 3D interior showcase (1 single draw call!).
 */
export function buildBankNightInteriorShowcase() {
  const root = new T.Group();
  root.name = 'bank-night-showcase';
  root.userData = { hqNightShowcase: true, bankNightShowcase: true, noBatch: true };

  const allGeos = [];
  const runZone = (key, fn) => {
    const b = createBakedZoneBuilder(key);
    fn(b);
    allGeos.push(...b.bakedGeos);
  };

  runZone('f1Main', buildBankFloor1Main);
  runZone('vipWing', buildBankVipWing);
  runZone('f2Mezz', buildBankFloor2Mezzanine);

  if (allGeos.length) {
    const merged = mergeGeometries(allGeos, false);
    allGeos.forEach(g => g.dispose());
    if (merged) {
      const bakedMat = new T.MeshBasicNodeMaterial({
        vertexColors: true,
        color: 0xffffff
      });
      bakedMat.userData = { preserveVertexColors: true, isSharedArchPalette: true };
      const mesh = new T.Mesh(merged, bakedMat);
      mesh.name = 'bank-night-baked';
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      mesh.raycast = () => {};
      mesh.userData = { hqNightShowcase: true, bankNightShowcase: true, noBatch: true };
      root.add(mesh);
    }
  }

  return root;
}

const _tmpBox = new T.Box3();
const _tmpSize = new T.Vector3();
const _tmpCenter = new T.Vector3();
const _tmpMat4 = new T.Matrix4();
const _tmpRootInv = new T.Matrix4();
const _tmpCorner = new T.Vector3();

function getMeshCornerRadius(mesh) {
  const cr = mesh.userData?.cornerRadii;
  let r = 0;
  if (cr && typeof cr === 'object') {
    r = Math.max(cr.fl || 0, cr.fr || 0, cr.bl || 0, cr.br || 0);
  }
  if (r <= 0) {
    r = mesh.geometry?.userData?.chunkyBoxRadius || 0;
  }
  const scaleR = Math.min(Math.abs(mesh.scale?.x || 1), Math.abs(mesh.scale?.z || 1));
  return r > 0 ? Math.max(0, r * scaleR - 0.005) : 0;
}

/**
 * Harvests live Bank window aperture boxes & CSG-union solid blocks AFTER `bank.json` overrides
 * so TSL Auto-Cutout always matches every window, deleted/moved pane & rounded corner 1:1!
 */
export function syncBankNightShellCutout(bankRoot) {
  if (!bankRoot) return;
  bankRoot.updateMatrixWorld(true);
  const frameRef = bankRoot.getObjectByName('bank-night-showcase') || bankRoot;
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

  bankRoot.traverse(o => {
    if (!o.isMesh || !o.visible || !o.geometry) return;
    if (o.userData?.bankNightShowcase || o.parent?.userData?.bankNightShowcase) return;
    if (o.userData?.hqNightShowcase || o.parent?.userData?.hqNightShowcase) return;

    // 1. Harvest Bank solid shell blocks (Main Body & Executive Wing) with exact rounded-corner radius in .w!
    if (o.userData?.bankCutoutSolid && solidIdx < MAX_BANK_CUT_SOLIDS) {
      // Skip if parent group (e.g. executiveWing toggle) is hidden!
      let vis = true;
      for (let p = o.parent; p && p !== bankRoot; p = p.parent) {
        if (p.visible === false) { vis = false; break; }
      }
      if (!vis) return;
      const b = computeLocalBox(o);
      if (b) {
        const r = getMeshCornerRadius(o);
        // Inset Z by corner curve margin so CSG union cuts strictly the flat interior partition
        // between Main Body & VIP Wing and NEVER grazes the exterior rounded rear/front creases!
        const zInset = Math.max(0.008, r * 0.85);
        bankNightShellUniformsTSL.solidMins[solidIdx].set(b.min.x + 0.008, b.min.y + 0.008, b.min.z + zInset, r);
        bankNightShellUniformsTSL.solidMaxs[solidIdx].set(b.max.x - 0.008, b.max.y - 0.008, b.max.z - zInset, 0);
        solidIdx++;
      }
      return;
    }

    // 2. Harvest live planar Bank glass panes (automatically respects bank.json deleted/moved/added panes!)
    const m = o.material;
    const isBankGlass = m && !Array.isArray(m) && (
      m.userData?.bankInteriorParallax || m.userData?.archSurfaceApplied === 'glass-bank'
    );
    if (!isBankGlass) return;
    let vis = true;
    for (let p = o.parent; p && p !== bankRoot; p = p.parent) {
      if (p.visible === false) { vis = false; break; }
    }
    if (!vis) return;
    if (winIdx >= MAX_BANK_CUT_WINS) return;

    const b = computeLocalBox(o);
    if (!b) return;
    b.getSize(_tmpSize);
    b.getCenter(_tmpCenter);
    if (_tmpSize.y < 0.25) return;

    const isZFace = _tmpSize.z < _tmpSize.x;
    if (isZFace) {
      if (_tmpSize.x < 0.25) return;
      const outSign = _tmpCenter.z >= 0 ? 1 : -1;
      const zLo = outSign > 0 ? b.min.z - 0.36 : b.min.z - 0.04;
      const zHi = outSign > 0 ? b.max.z + 0.04 : b.max.z + 0.36;
      bankNightShellUniformsTSL.winCenters[winIdx].set(_tmpCenter.x, _tmpCenter.y, (zLo + zHi) * 0.5, 1.0);
      bankNightShellUniformsTSL.winHalfs[winIdx].set(
        Math.max(0.05, _tmpSize.x * 0.5 - 0.02),
        Math.max(0.05, _tmpSize.y * 0.5 - 0.02),
        (zHi - zLo) * 0.5,
        0
      );
      winIdx++;
    } else {
      if (_tmpSize.z < 0.25) return;
      const outSign = _tmpCenter.x >= 0 ? 1 : -1;
      const xLo = outSign > 0 ? b.min.x - 0.36 : b.min.x - 0.04;
      const xHi = outSign > 0 ? b.max.x + 0.04 : b.max.x + 0.36;
      bankNightShellUniformsTSL.winCenters[winIdx].set((xLo + xHi) * 0.5, _tmpCenter.y, _tmpCenter.z, 0.0);
      bankNightShellUniformsTSL.winHalfs[winIdx].set(
        (xHi - xLo) * 0.5,
        Math.max(0.05, _tmpSize.y * 0.5 - 0.02),
        Math.max(0.05, _tmpSize.z * 0.5 - 0.02),
        0
      );
      winIdx++;
    }
  });

  bankNightShellUniformsTSL.uBankWinCount.value = winIdx;
  bankNightShellUniformsTSL.uBankSolidCount.value = solidIdx;
}

/**
 * Syncs world -> raw-Bank-local inverse matrix for TSL Auto-Cutout (works identically on Campus & Studio!).
 */
export function updateBankNightShellTransform(bankRoot) {
  if (!bankRoot) return;
  bankRoot.updateMatrixWorld(true);
  const frameRef = bankRoot.getObjectByName('bank-night-showcase') || bankRoot;
  bankNightShellUniformsTSL.uBankInvMatrix.value.copy(frameRef.matrixWorld).invert();
}

/**
 * Single-shell showcase toggle for Bank's 2-Story + VIP Wing Real 3D Interior
 * (active at Night OR Daytime Walk proximity).
 */
export function setBankNightShowcaseState(bankRoot, showInterior) {
  if (!bankRoot) return;
  const showcase = bankRoot.getObjectByName('bank-night-showcase');
  const show = !!showInterior;

  bankNightShellUniformsTSL.uBankNightCutout.value = show ? 1.0 : 0.0;
  if (show) {
    updateBankNightShellTransform(bankRoot);
  }
  if (showcase) {
    showcase.visible = show;
  }

  bankRoot.traverse(o => {
    if (o.isMesh && o.material && !Array.isArray(o.material)) {
      const m = o.material;
      if (m.userData?.bankInteriorParallax || m.userData?.archSurfaceApplied === 'glass-bank') {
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
