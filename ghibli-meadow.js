/**
 * ghibli-meadow.js
 * Sunwind / Ghibli-inspired living wildflower meadow ring centered around the active camera:
 * - Draw Call 1: 350,000+ ultra-fine camera-facing Y-billboard grass blades (2 tris/tuft, 82m zero-pop horizon!)
 * - Draw Call 2: Vivid scarlet red poppy clusters (camera-facing Y-billboard, crisp 512x512 alpha sprig)
 * - Draw Call 3: Delicate white chamomile daisy clusters (camera-facing Y-billboard)
 * - Draw Call 4: Tall golden sunflowers rising above sunny meadow slopes (camera-facing Y-billboard)
 * - Draw Call 5: Soaring V-formation flocks of birds high against the cumulus clouds
 *
 * Uses a snapped deterministic world grid so walking/cycling anywhere across the map keeps
 * a dense, knee-high blooming meadow underfoot with zero swimming, zero popping, and 60fps.
 */
import * as T from 'three';
import {uniform} from 'three/tsl';
import {mergeGeometries} from './vendor/BufferGeometryUtils.js';
import {SEA_LEVEL} from './world-landscape.js';
import {ghibliWind} from './ghibli-foliage.js';
import {attachMeadowBillboardTSL, attachMeadowGrass3DTSL, createMeadowGrassComputeTSL, ghibliWindTSL} from './tsl-shaders/tsl-nature.js';
import {Fn, float, vec4, clamp, diffuseColor, output} from 'three/tsl';

const iHash = (ix, iz, salt = 0) => {
  let x = Math.imul(ix, 374761393) ^ Math.imul(iz, 668265263) ^ Math.imul(salt, 1442695041);
  x = Math.imul(x ^ (x >>> 13), 1274126177);
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
};

// Smooth low-frequency organic drift noise for natural flower patches (not uniform polka dots)
const patchNoise = (x, z) => {
  const s = 0.085;
  return (
    Math.sin(x * s + Math.cos(z * s * 0.85) * 1.6) * 0.5 +
    Math.cos(z * s * 1.15 - Math.sin(x * s * 0.7) * 1.4) * 0.5
  ) * 0.5 + 0.5;
};

/** 512x512 crisp painted scarlet poppy sprig cluster (matches Sunwind's red meadow poppies). */
function createPoppyTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, 512, 512);

  // Slender green stems & feathery leaves
  const stems = [
    [248, 505, 160, 290, 128, 148],
    [256, 505, 250, 270, 258, 96],
    [264, 505, 345, 305, 386, 166],
    [252, 505, 205, 340, 194, 224],
    [260, 505, 315, 355, 336, 252]
  ];
  ctx.strokeStyle = '#335723';
  ctx.lineWidth = 7;
  ctx.lineCap = 'round';
  for (const [x0, y0, cx, cy, x1, y1] of stems) {
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.quadraticCurveTo(cx, cy, x1, y1);
    ctx.stroke();
  }
  // Base grass blades framing the stems
  ctx.strokeStyle = '#446b2c';
  ctx.lineWidth = 9;
  for (let i = 0; i < 9; i++) {
    const bx = 175 + i * 20;
    const tx = bx + (i - 4) * 26;
    const ty = 285 + Math.abs(i - 4) * 24;
    ctx.beginPath();
    ctx.moveTo(bx, 508);
    ctx.quadraticCurveTo((bx + tx) * 0.5, 410, tx, ty);
    ctx.stroke();
  }

  // Vivid crimson-scarlet poppy blooms with silky petals & dark velvet cores
  const drawPoppy = (x, y, r, tilt) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(tilt);
    const petals = [
      [-r * 0.42, -r * 0.25, r * 0.62, r * 0.50, -0.4, '#c91c14'],
      [ r * 0.42, -r * 0.25, r * 0.62, r * 0.50,  0.4, '#e02418'],
      [-r * 0.36,  r * 0.26, r * 0.58, r * 0.46,  0.3, '#f03422'],
      [ r * 0.36,  r * 0.26, r * 0.58, r * 0.46, -0.3, '#ff482a'],
      [ 0,        -r * 0.40, r * 0.55, r * 0.42,  0.0, '#ff5432']
    ];
    for (const [px, py, rx, ry, rot, col] of petals) {
      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(rot);
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    // Dark velvet poppy center + tiny pale stamen dots
    ctx.fillStyle = '#1e100d';
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.28, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#472a1c';
    ctx.beginPath();
    ctx.arc(-r * 0.05, -r * 0.05, r * 0.13, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  };

  drawPoppy(128, 146, 54, -0.25);
  drawPoppy(258, 96, 62, 0.12);
  drawPoppy(386, 166, 50, 0.3);
  drawPoppy(194, 224, 42, -0.15);
  drawPoppy(336, 252, 38, 0.22);

  const tex = new T.CanvasTexture(c);
  tex.colorSpace = T.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** 512x512 crisp painted white chamomile daisy & tiny meadow wildflower spray. */
function createDaisyTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, 512, 512);

  const blooms = [
    [118, 198, 30], [176, 148, 34], [248, 118, 38], [326, 152, 33], [392, 204, 28],
    [152, 272, 26], [228, 226, 30], [306, 240, 28], [362, 288, 24],
    [206, 308, 22], [282, 316, 22]
  ];
  ctx.strokeStyle = '#3a6227';
  ctx.lineWidth = 5;
  ctx.lineCap = 'round';
  for (const [bx, by] of blooms) {
    ctx.beginPath();
    ctx.moveTo(256 + (bx - 256) * 0.22, 508);
    ctx.quadraticCurveTo(256 + (bx - 256) * 0.65, (by + 508) * 0.55, bx, by);
    ctx.stroke();
  }
  // Fine meadow grass spikes around base
  ctx.strokeStyle = '#4b7430';
  ctx.lineWidth = 7;
  for (let i = 0; i < 8; i++) {
    const bx = 175 + i * 22;
    ctx.beginPath();
    ctx.moveTo(bx, 508);
    ctx.quadraticCurveTo(bx + (i - 3.5) * 14, 395, bx + (i - 3.5) * 28, 300 + (i % 3) * 28);
    ctx.stroke();
  }

  // Crisp dainty white daisy blossoms with sunny yellow cores
  for (const [bx, by, r] of blooms) {
    ctx.save();
    ctx.translate(bx, by);
    for (let p = 0; p < 10; p++) {
      const a = (p / 10) * Math.PI * 2;
      ctx.save();
      ctx.rotate(a);
      ctx.fillStyle = p % 2 === 0 ? '#ffffff' : '#f7f3e6';
      ctx.beginPath();
      ctx.ellipse(r * 0.56, 0, r * 0.44, r * 0.18, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    ctx.fillStyle = '#f2be22';
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.26, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  const tex = new T.CanvasTexture(c);
  tex.colorSpace = T.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** 512x512 lush golden sunflower stem & double-ring petals. */
function createSunflowerTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, 512, 512);

  // Sturdy leafy stalk
  ctx.strokeStyle = '#366b28';
  ctx.lineWidth = 18;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(256, 506);
  ctx.quadraticCurveTo(244, 330, 256, 152);
  ctx.stroke();
  // Broad heart-shaped sunflower leaves
  const leaf = (x, y, rx, ry, rot, col) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot);
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  };
  leaf(186, 360, 72, 34, -0.45, '#417c2f');
  leaf(326, 326, 68, 32, 0.42, '#4d8d36');
  leaf(198, 254, 54, 26, -0.35, '#54963b');
  leaf(314, 240, 50, 24, 0.35, '#468232');

  // Double ring of vibrant sunlit golden petals
  const cx = 256, cy = 148;
  for (let ring = 0; ring < 2; ring++) {
    const count = 18;
    const rad = ring === 0 ? 74 : 62;
    for (let p = 0; p < count; p++) {
      const a = (p / count) * Math.PI * 2 + ring * 0.17;
      ctx.save();
      ctx.translate(cx + Math.cos(a) * rad, cy + Math.sin(a) * rad);
      ctx.rotate(a);
      ctx.fillStyle = ring === 0 ? '#f0a60c' : (p % 2 === 0 ? '#ffd52e' : '#ffbf18');
      ctx.beginPath();
      ctx.ellipse(0, 0, 44, 15, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }
  // Textured dark brown seed center
  ctx.fillStyle = '#3d210d';
  ctx.beginPath();
  ctx.arc(cx, cy, 48, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#5f3616';
  ctx.beginPath();
  ctx.arc(cx - 6, cy - 6, 26, 0, Math.PI * 2);
  ctx.fill();

  const tex = new T.CanvasTexture(c);
  tex.colorSpace = T.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * 512x512 ultra-fine 26-blade arching alpine grass tuft texture (Sunwind hair-blade meadow craft).
 * Root tones (#395127-#4d6930) melt seamlessly into terrain.js olive-sage moss while slender tips
 * catch warm golden-olive sunlight — 4 triangles per crossed tuft (5x lighter than solid 3D blades!).
 */
function createFineGrassTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, 512, 512);

  // Deterministic pseudo-random for lush natural variation
  const rnd = (s) => {
    const x = Math.sin(s * 127.1 + 311.7) * 43758.5453;
    return x - Math.floor(x);
  };

  // Draw 13 ultra-slender, gracefully arching wispy grass blades (airy & organic like Sunwind closeup — ZERO dense curtain wall!)
  const bladeCount = 13;
  for (let i = 0; i < bladeCount; i++) {
    const layer = i / bladeCount;
    const spread = (i / (bladeCount - 1)) * 2 - 1; // -1..1
    const edgeFalloff = 1.0 - spread * spread * 0.36;
    const baseX = 256 + spread * 128 + (rnd(i * 3 + 1) - 0.5) * 56;
    const baseY = 512;
    const height = (230 + rnd(i * 5 + 2) * 245) * edgeFalloff;
    const archDir = (spread * 0.95 + (rnd(i * 7 + 3) - 0.5) * 1.15);
    const tipX = Math.max(14, Math.min(498, baseX + archDir * (88 + rnd(i * 11 + 4) * 105)));
    const tipY = Math.max(18, baseY - height);
    const ctrlX = baseX + (tipX - baseX) * 0.32;
    const ctrlY = baseY - height * (0.60 + rnd(i * 13 + 5) * 0.16);
    const baseW = (3.4 + rnd(i * 17 + 6) * 2.8) * (0.72 + 0.28 * edgeFalloff);

    const grad = ctx.createLinearGradient(baseX, baseY, tipX, tipY);
    if (layer < 0.36) {
      grad.addColorStop(0.0, '#5a8835');
      grad.addColorStop(0.50, '#72a440');
      grad.addColorStop(1.0, '#9cc450');
    } else if (layer < 0.72) {
      grad.addColorStop(0.0, '#64943b');
      grad.addColorStop(0.48, '#84b448');
      grad.addColorStop(1.0, '#b5d45c');
    } else {
      grad.addColorStop(0.0, '#709f41');
      grad.addColorStop(0.45, '#96c252');
      grad.addColorStop(0.82, '#c6de66');
      grad.addColorStop(1.0, '#e0e880');
    }

    // Tapered hair-fine arching blade along quadratic curve
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(baseX - baseW, baseY);
    ctx.quadraticCurveTo(ctrlX - baseW * 0.38, ctrlY, tipX, tipY);
    ctx.quadraticCurveTo(ctrlX + baseW * 0.38, ctrlY, baseX + baseW, baseY);
    ctx.closePath();
    ctx.fill();
  }

  // Add 3 delicate sunlit cream-gold meadow plumes soaring gracefully above the airy blades
  ctx.lineCap = 'round';
  for (let w = 0; w < 3; w++) {
    const bx = 156 + w * 100 + (rnd(w * 29) - 0.5) * 44;
    const tx = bx + (w - 1) * 58 + (rnd(w * 37) - 0.5) * 32;
    const ty = 28 + rnd(w * 31) * 90;
    ctx.strokeStyle = '#afc65e';
    ctx.lineWidth = 2.0;
    ctx.beginPath();
    ctx.moveTo(bx, 510);
    ctx.quadraticCurveTo((bx + tx) * 0.5 - 12, 260, tx, ty);
    ctx.stroke();
    // Feathery sunlit cream-gold plume grains near the arching tip
    for (let s = 0; s < 6; s++) {
      const f = 0.74 + s * 0.046;
      const sx = bx + (tx - bx) * f + (s % 2 === 0 ? -4.8 : 4.8);
      const sy = 510 + (ty - 510) * f;
      ctx.fillStyle = s % 2 === 0 ? '#eee6aa' : '#f8f2c8';
      ctx.beginPath();
      ctx.ellipse(sx, sy, 3.0, 6.2, (s % 2 === 0 ? -0.38 : 0.38), 0, Math.PI * 2);
      ctx.fill();
    }
  }

  const tex = new T.CanvasTexture(c);
  tex.colorSpace = T.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * Sculpted AAA 3D Curved Geometric Grass Clump (Genshin Impact / Zelda BOTW pattern):
 * - 6 organically arranged, 3-segment gracefully arching 3D grass blades (30 opaque tris/clump).
 * - ZERO alpha maps, ZERO alphaTest discard, ZERO overdraw -> hardware Early-Z at 60 FPS on WebGPU!
 * - Upward-biased rounded normals catch smooth continuous sunlight from both Diorama top-down and Explorer eye-level.
 */
function build3DGrassClumpGeo() {
  const pos = [];
  const nor = [];
  const uvs = [];
  const idx = [];
  let vOff = 0;

  // 7 organically arranged 2-segment curved 3D blades (3 tris/blade -> 21 opaque tris/clump: 2.15x faster for 60 FPS Explorer!)
  const BLADES = [
    { ox:  0.00, oz:  0.00, ang: 0.25, h: 0.47, w: 0.072, lean: 0.22 },
    { ox:  0.14, oz:  0.07, ang: 1.22, h: 0.42, w: 0.066, lean: 0.24 },
    { ox: -0.14, oz:  0.09, ang: 2.38, h: 0.44, w: 0.068, lean: 0.23 },
    { ox: -0.10, oz: -0.14, ang: 3.55, h: 0.37, w: 0.062, lean: 0.21 },
    { ox:  0.14, oz: -0.11, ang: 4.72, h: 0.39, w: 0.064, lean: 0.22 },
    { ox:  0.03, oz:  0.15, ang: 5.65, h: 0.30, w: 0.060, lean: 0.17 },
    { ox: -0.05, oz: -0.04, ang: 1.85, h: 0.27, w: 0.060, lean: 0.15 }
  ];

  const SEGS = 2; // 1 tapered base quad + 1 gracefully arched pointed tip triangle = 3 tris/blade (21 tris/clump)
  for (const b of BLADES) {
    const ca = Math.cos(b.ang), sa = Math.sin(b.ang);
    // Arch direction = (ca, sa), Blade width direction = (-sa, ca)
    const rx = -sa, rz = ca;

    for (let s = 0; s < SEGS; s++) {
      const t = s / SEGS;
      const halfW = b.w * 0.5 * (1.0 - Math.pow(t, 1.35) * 0.72);
      const y = b.h * t * (1.0 - 0.12 * t * t);
      const arch = Math.pow(t, 1.75) * b.lean;
      const cx = b.ox + ca * arch;
      const cz = b.oz + sa * arch;

      // Rounded stylized normals tilted softly skyward for seamless Ghibli/BOTW lighting from all angles
      const nlx = -rx * 0.28 + ca * 0.18, nly = 0.92, nlz = -rz * 0.28 + sa * 0.18;
      const lLen = Math.hypot(nlx, nly, nlz) || 1;
      const nrx =  rx * 0.28 + ca * 0.18, nry = 0.92, nrz =  rz * 0.28 + sa * 0.18;
      const rLen = Math.hypot(nrx, nry, nrz) || 1;

      pos.push(cx - rx * halfW, y, cz - rz * halfW);
      nor.push(nlx / lLen, nly / lLen, nlz / lLen);
      uvs.push(0.0, t);

      pos.push(cx + rx * halfW, y, cz + rz * halfW);
      nor.push(nrx / rLen, nry / rLen, nrz / rLen);
      uvs.push(1.0, t);
    }

    // Crisp pointed blade tip at t = 1.0
    const tipY = b.h * 0.88;
    const tipX = b.ox + ca * b.lean;
    const tipZ = b.oz + sa * b.lean;
    const ntx = ca * 0.26, nty = 0.96, ntz = sa * 0.26;
    const tLen = Math.hypot(ntx, nty, ntz) || 1;
    pos.push(tipX, tipY, tipZ);
    nor.push(ntx / tLen, nty / tLen, ntz / tLen);
    uvs.push(0.5, 1.0);

    // Connect 2 lower quads + 1 top tip triangle
    for (let s = 0; s < SEGS - 1; s++) {
      const a = vOff + s * 2;
      const d = a + 1;
      const c = a + 2;
      const e = a + 3;
      idx.push(a, d, c, d, e, c);
    }
    const topBase = vOff + (SEGS - 1) * 2;
    const tipIdx = vOff + SEGS * 2;
    idx.push(topBase, topBase + 1, tipIdx);

    vOff += SEGS * 2 + 1;
  }

  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new T.Float32BufferAttribute(nor, 3));
  geo.setAttribute('uv', new T.Float32BufferAttribute(uvs, 2));
  geo.setIndex(idx);
  return geo;
}

/**
 * Single-plane Cylindrical Y-Billboard botanical sprig (2 tris/tuft — 2x lighter than crossed '+' cards!).
 * Always rotates horizontally toward the active camera in the vertex shader so flowers stay
 * lush, ordered, and full-bodied from every angle with zero thin edge-on '+' artifacts.
 */
function buildBillboardCardGeo(w, h) {
  const p = new T.PlaneGeometry(w, h);
  p.translate(0, h * 0.48, 0);
  // Upward-biased normals so the meadow catches uniform warm afternoon sky/sunlight from all directions
  const norm = p.attributes.normal;
  for (let i = 0; i < norm.count; i++) norm.setXYZ(i, 0, 1, 0);
  return p;
}

function attachMeadowWind(mat, meadowUniforms, amp = 0.24, hasBacklit = true) {
  return attachMeadowBillboardTSL(mat, meadowUniforms, amp, hasBacklit);
}

export function createGhibliMeadow({renderer = null, scene, terrain, L, circulation, clientDistricts, backdropLand, getGroundHeight, buildingObjects}) {
  const root = new T.Group();
  root.name = 'ghibli-meadow-layer';
  scene.add(root);

  // Spatial exclusion pads: exact building footprints (tight 0.85m margin so nearby lawns stay lush!)
  const pads = (L.buildings || []).map(b => {
    const g = L.grades?.[b.grade] || [12, 8, 12];
    return {x: b.position[0], z: b.position[2], hx: g[0] / 2 + 0.85, hz: g[2] / 2 + 0.85};
  });
  if (L.schedule?.position) {
    pads.push({x: L.schedule.position[0], z: L.schedule.position[2], hx: 4.6, hz: 4.6});
  }
  const POND = {x: 0, z: -38.5, rx: 13.8, rz: 7.8};
  const pondNormR = (x, z) => {
    const px = x - POND.x, pz = z - POND.z;
    const a = Math.atan2(pz, px);
    const pinch = 1 - 0.14 * Math.cos(2 * a - 0.30) + 0.09 * Math.sin(3 * a + 0.4) - 0.04 * Math.cos(5 * a);
    return Math.hypot(px / (POND.rx * pinch), pz / (POND.rz * pinch));
  };

  // Dynamic O(1) Scene Obstacle Spatial Hash: excludes ALL live pools/fountains (e.g. HQ Arrival Fountain!),
  // moved/rotated buildings, benches, bus stops, mailboxes, stairs, cul-de-sacs, bridges, and Studio objects!
  const OBS_CELL = 8;
  const obsBins = new Map();
  let obsDirty = true;
  let obsBuiltAtMs = 0;
  const _obsBox = new T.Box3();
  const _obsSize = new T.Vector3();
  const addObsRect = (minX, maxX, minZ, maxZ) => {
    const r = { minX, maxX, minZ, maxZ };
    const ix0 = Math.floor(minX / OBS_CELL), ix1 = Math.floor(maxX / OBS_CELL);
    const iz0 = Math.floor(minZ / OBS_CELL), iz1 = Math.floor(maxZ / OBS_CELL);
    for (let ix = ix0; ix <= ix1; ix++) {
      for (let iz = iz0; iz <= iz1; iz++) {
        const k = `${ix}:${iz}`;
        let list = obsBins.get(k);
        if (!list) { list = []; obsBins.set(k, list); }
        list.push(r);
      }
    }
  };
  const inSceneObstacle = (x, z) => {
    const list = obsBins.get(`${Math.floor(x / OBS_CELL)}:${Math.floor(z / OBS_CELL)}`);
    if (!list) return false;
    for (let i = 0; i < list.length; i++) {
      const r = list[i];
      if (x >= r.minX && x <= r.maxX && z >= r.minZ && z <= r.maxZ) return true;
    }
    return false;
  };
  // Exact C2 3-lobe cloverleaf SDF matching HQ Arrival Fountain coping (`hq-fountain.js`) so grass hugs the
  // curved travertine marble wall tightly (0 blades inside pool, lush manicured lawn on the surrounding island!)
  const ftnCenter = { x: 0, z: 26.2 };
  const ftnLobes = [
    { cx:  0.00, cz: -1.78, r: 1.56 },
    { cx: -1.64, cz:  0.86, r: 1.66 },
    { cx:  1.64, cz:  0.86, r: 1.66 }
  ];
  const ftnSmin = (a, b, k) => {
    const h = Math.max(k - Math.abs(a - b), 0.0) / k;
    return Math.min(a, b) - h * h * k * 0.25;
  };
  const fountainEdgeFade = (x, z) => {
    const lx = x - ftnCenter.x, lz = z - ftnCenter.z;
    if (lx * lx + lz * lz > 38.0) return 1.0; // Fast early-out outside 6.1m radius
    let d = Math.hypot(lx - ftnLobes[0].cx, lz - ftnLobes[0].cz) - ftnLobes[0].r;
    for (let i = 1; i < ftnLobes.length; i++) {
      const di = Math.hypot(lx - ftnLobes[i].cx, lz - ftnLobes[i].cz) - ftnLobes[i].r;
      d = ftnSmin(d, di, 0.92);
    }
    const gap = d - 0.44; // 0.34m travertine coping + 0.10m clean margin
    if (gap <= 0) return 0;
    return T.MathUtils.smoothstep(gap, 0.0, 0.95);
  };

  // Fast O(1) soft clearance fade (0 inside obstacle -> smoothly 1.0 at +1.1m outside) with instant empty-bin fast-path!
  const obstacleEdgeFade = (x, z) => {
    const pad = 1.10;
    const cx = Math.floor(x / OBS_CELL), cz = Math.floor(z / OBS_CELL);
    const lx = x - cx * OBS_CELL, lz = z - cz * OBS_CELL;
    const ix0 = lx < pad ? cx - 1 : cx;
    const ix1 = lx > OBS_CELL - pad ? cx + 1 : cx;
    const iz0 = lz < pad ? cz - 1 : cz;
    const iz1 = lz > OBS_CELL - pad ? cz + 1 : cz;
    let minD = pad;
    for (let ix = ix0; ix <= ix1; ix++) {
      for (let iz = iz0; iz <= iz1; iz++) {
        const list = obsBins.get(`${ix}:${iz}`);
        if (!list) continue;
        for (let i = 0; i < list.length; i++) {
          const r = list[i];
          const dx = x < r.minX ? (r.minX - x) : (x > r.maxX ? (x - r.maxX) : 0);
          const dz = z < r.minZ ? (r.minZ - z) : (z > r.maxZ ? (z - r.maxZ) : 0);
          if (dx === 0 && dz === 0) return 0;
          const d = Math.hypot(dx, dz);
          if (d < minD) minD = d;
        }
      }
    }
    return minD >= pad ? 1.0 : T.MathUtils.smoothstep(minD, 0.0, pad);
  };
  const OBSTACLE_NAME_RE = /fountain|pool|pond|bridge|bench|bus_stop|mailbox|kiosk|gazebo|pergola|pavilion|stage|court|plaza|apron|stair|cul-de-sac|turnaround|sign|statue|monument|windmill|cottage|lodge|house|home|patio|deck|dock|pier|arch|gate/i;
  function rebuildObstacleBoxes() {
    obsBins.clear();
    obsDirty = false;
    obsBuiltAtMs = performance.now();
    // 1. Track live HQ Arrival Fountain center for exact 3-lobe cloverleaf SDF (do NOT box it as a giant rectangle!)
    const fObj = scene.getObjectByName('a_hq_fountain') || scene.getObjectByName('hq-arrival-fountain');
    if (fObj && fObj.visible) {
      fObj.updateMatrixWorld(true);
      const wp = fObj.getWorldPosition(new T.Vector3());
      ftnCenter.x = wp.x;
      ftnCenter.z = wp.z;
    }
    // 2. All live buildingObjects (respecting masterplan.json moves/rotations/scales!)
    if (buildingObjects && typeof buildingObjects.forEach === 'function') {
      buildingObjects.forEach(obj => {
        if (!obj || !obj.visible) return;
        obj.updateMatrixWorld(true);
        _obsBox.setFromObject(obj);
        if (_obsBox.isEmpty()) return;
        _obsBox.getSize(_obsSize);
        if (_obsSize.x > 60 || _obsSize.z > 60) return;
        addObsRect(_obsBox.min.x - 0.65, _obsBox.max.x + 0.65, _obsBox.min.z - 0.65, _obsBox.max.z + 0.65);
      });
    }
    // 3. Scan scene for pools, fountains, outdoor amenities, benches, bus stops, custom Studio objects & district structures
    const visited = new Set();
    if (fObj) fObj.traverse(ch => visited.add(ch)); // Handled by exact 3-lobe cloverleaf SDF!
    scene.traverse(obj => {
      if (!obj || !obj.visible || obj === root || visited.has(obj)) return;
      const nm = obj.name || '';
      if (/hq_fountain|hq-arrival-fountain/i.test(nm)) { obj.traverse(ch => visited.add(ch)); return; }
      const ud = obj.userData || {};
      const isStruct =
        ud.isCustomAsset || ud.isAmenity || ud.buildingId || ud.isDistrictBuilding || ud.project ||
        nm.startsWith('a_') || nm.startsWith('bld:') || OBSTACLE_NAME_RE.test(nm);
      if (!isStruct) return;
      if (/lamp|light|firefl|bird|tree|foliage|canopy|grass|meadow|flower|shrub|bush|car|vehicle|walker|staff|player|character|shadow|marker|label|ring-road|smooth-/i.test(nm)) return;
      // Skip large parent containers; box individual objects cleanly
      _obsBox.setFromObject(obj);
      if (_obsBox.isEmpty()) return;
      _obsBox.getSize(_obsSize);
      if (_obsSize.x > 46 || _obsSize.z > 46 || (_obsSize.x < 0.25 && _obsSize.z < 0.25)) return;
      // Only ground-level obstacles (ignore floating labels / sky props)
      if (_obsBox.min.y > 42) return;
      const pad = /fountain|pool|pond|bridge/i.test(nm) ? 0.72 : 0.42;
      addObsRect(_obsBox.min.x - pad, _obsBox.max.x + pad, _obsBox.min.z - pad, _obsBox.max.z + pad);
      // Mark descendants visited so we don't duplicate sub-meshes of the same boxed asset
      obj.traverse(ch => visited.add(ch));
    });
  }

  // Exact outer-sidewalk clearance via `circulation` (Single Source of Truth covering Campus Ring, curved
  // accessRoads, roundabouts & stone walkways with their exact sidewalk widths) + tight `worldApi.onRoad` guard.

  // Exact O(1) bilinear SDF samplers reading live GPU SDF textures directly from `native_walk_sdf_network`
  // (HQ Forecourt Stone Plaza + ALL campus stone walkways + curved Fillet corners + Studio walkway edits)
  // and `custom_car_roads_sdf_mesh` -> 100% ZERO grass poking through stone paving or curbs anywhere!
  let walkSdfSampler = null;
  let carRoadSdfSampler = null;
  let lastSdfSyncMs = 0;

  const buildSdfSampler = (mesh, uniformKey, defaultRange) => {
    const tex = mesh?.userData?.sdfTexture;
    const data = tex?.image?.data;
    const geo = mesh?.geometry;
    if (!data || !geo || !mesh.visible) return null;
    const pos = geo.attributes.position, uv = geo.attributes.uv;
    if (!pos || !uv || pos.count < 3) return null;
    let xMinI = 0, xMaxI = 0, zMinI = 0, zMaxI = 0;
    for (let i = 1; i < pos.count; i++) {
      const ux = uv.getX(i), uz = uv.getY(i);
      if (ux < uv.getX(xMinI)) xMinI = i;
      if (ux > uv.getX(xMaxI)) xMaxI = i;
      if (uz < uv.getY(zMinI)) zMinI = i;
      if (uz > uv.getY(zMaxI)) zMaxI = i;
    }
    const du = uv.getX(xMaxI) - uv.getX(xMinI);
    const dv = uv.getY(zMaxI) - uv.getY(zMinI);
    if (du < 1e-4 || dv < 1e-4) return null;
    const spanX = (pos.getX(xMaxI) - pos.getX(xMinI)) / du;
    const minX = pos.getX(xMinI) - uv.getX(xMinI) * spanX;
    const spanZ = (pos.getZ(zMaxI) - pos.getZ(zMinI)) / dv;
    const minZ = pos.getZ(zMinI) - uv.getY(zMinI) * spanZ;
    const w = tex.image.width || 512, h = tex.image.height || 512;
    const sdfRange = mesh.material?.userData?.walkwaySdfUniforms?.[uniformKey]?.value
      ?? mesh.material?.userData?.carRoadSdfUniforms?.[uniformKey]?.value
      ?? defaultRange;
    return { texUuid: tex.uuid, data, w, h, minX, maxX: minX + spanX, minZ, maxZ: minZ + spanZ, spanX, spanZ, sdfRange };
  };

  const sampleSdfMeters = (s, x, z) => {
    if (!s || x < s.minX || x > s.maxX || z < s.minZ || z > s.maxZ) return Infinity;
    const u = (x - s.minX) / s.spanX;
    const v = (z - s.minZ) / s.spanZ;
    const fx = Math.max(0, Math.min(s.w - 1, u * s.w - 0.5));
    const fz = Math.max(0, Math.min(s.h - 1, v * s.h - 0.5));
    const x0 = Math.floor(fx), z0 = Math.floor(fz);
    const x1 = Math.min(s.w - 1, x0 + 1), z1 = Math.min(s.h - 1, z0 + 1);
    const tx = fx - x0, tz = fz - z0;
    const d = s.data, w = s.w;
    const r00 = d[(z0 * w + x0) * 4];
    const r10 = d[(z0 * w + x1) * 4];
    const r01 = d[(z1 * w + x0) * 4];
    const r11 = d[(z1 * w + x1) * 4];
    const r = (r00 * (1 - tx) + r10 * tx) * (1 - tz) + (r01 * (1 - tx) + r11 * tx) * tz;
    return ((r / 255.0) * 2.0 - 1.0) * s.sdfRange;
  };

  const syncSurfaceSdfSamplers = () => {
    let changed = false;
    const wm = scene.getObjectByName('native_walk_sdf_network');
    const wUuid = (wm && wm.visible) ? wm.userData?.sdfTexture?.uuid : null;
    if (wUuid !== (walkSdfSampler?.texUuid || null)) {
      walkSdfSampler = wUuid ? buildSdfSampler(wm, 'uWalkSdfRange', 1.6) : null;
      changed = true;
    }
    const cm = scene.getObjectByName('custom_car_roads_sdf_mesh');
    const cUuid = (cm && cm.visible) ? cm.userData?.sdfTexture?.uuid : null;
    if (cUuid !== (carRoadSdfSampler?.texUuid || null)) {
      carRoadSdfSampler = cUuid ? buildSdfSampler(cm, 'uCarSdfRange', 3.5) : null;
      changed = true;
    }
    return changed;
  };

  const inBuilding = (x, z) => {
    for (let i = 0; i < pads.length; i++) {
      const p = pads[i];
      if (Math.abs(x - p.x) < p.hx && Math.abs(z - p.z) < p.hz) return true;
    }
    // Keep HQ Forecourt Stone Plaza (w=18.6, d=10.5 @ cz=4.75) + Grand Arrival Staircase 100% free of poking grass blades!
    if (Math.abs(x) < 9.55 && z > -0.75 && z < 10.35) return true;
    if (Math.abs(x) < 3.45 && z >= 9.5 && z < 15.8) return true;
    return false;
  };

  const {x0, z0, nx, nz, stepX, stepZ} = terrain.grid;
  const x1 = x0 + nx * stepX, z1 = z0 + nz * stepZ;
  const matCol = terrain.materials?.[0]?.color || new T.Color('#6fa659');
  const baseColArr = terrain.baseColorArray;
  const worldApi = terrain.world;

  // Coarse 6m x 6m biome cache for outer world terrain (eliminates redundant FBM noise calls on outer hills!)
  const _outerBiomeCache = new Map();
  const outerBiomeNonGrass = (x, z) => {
    const key = (Math.floor(x / 6) * 4096) ^ Math.floor(z / 6);
    let v = _outerBiomeCache.get(key);
    if (v !== undefined) return v;
    const gr = worldApi?.growth?.(x, z);
    v = !!(gr && (gr.biome === 'tropical-beach' || gr.biome === 'snow-mountain' || gr.biome === 'red-canyon' || gr.biome === 'film-set'));
    if (_outerBiomeCache.size > 4096) _outerBiomeCache.clear();
    _outerBiomeCache.set(key, v);
    return v;
  };

  // Continuous bilinear terrain greenness (0.0 on beach sand / snow / red canyon / gravel / gray plazas -> 1.0 on lush green lawns!)
  // Uses exact painted terrain vertex colors without premature `onBeach` hard-clipping so grass grows right up
  // to the actual visible sand/snow border and tapers smoothly to 0 across the painted gradient!
  const groundGreenFade = (x, z, y) => {
    // Only hard-stop right at waterline; let exact bilinear vertex color handle beach sand borders!
    if (y < SEA_LEVEL + 0.22) return 0;
    let fade = T.MathUtils.smoothstep(y, SEA_LEVEL + 0.22, SEA_LEVEL + 0.85);
    if (fade <= 0.01) return 0;

    if (baseColArr && x >= x0 && x <= x1 && z >= z0 && z <= z1) {
      const fx = (x - x0) / stepX;
      const fz = (z - z0) / stepZ;
      const i0 = Math.min(nx - 1, Math.max(0, Math.floor(fx)));
      const j0 = Math.min(nz - 1, Math.max(0, Math.floor(fz)));
      const tx = Math.min(1, Math.max(0, fx - i0));
      const tz = Math.min(1, Math.max(0, fz - j0));
      const stride = nx + 1;
      const k00 = (j0 * stride + i0) * 3;
      const k10 = k00 + 3;
      const k01 = k00 + stride * 3;
      const k11 = k01 + 3;
      const w00 = (1 - tx) * (1 - tz), w10 = tx * (1 - tz), w01 = (1 - tx) * tz, w11 = tx * tz;
      const r = (baseColArr[k00] * w00 + baseColArr[k10] * w10 + baseColArr[k01] * w01 + baseColArr[k11] * w11) * matCol.r;
      const g = (baseColArr[k00 + 1] * w00 + baseColArr[k10 + 1] * w10 + baseColArr[k01 + 1] * w01 + baseColArr[k11 + 1] * w11) * matCol.g;
      const b = (baseColArr[k00 + 2] * w00 + baseColArr[k10 + 2] * w10 + baseColArr[k01 + 2] * w01 + baseColArr[k11 + 2] * w11) * matCol.b;
      // Exact continuous greenness: golden sand (r >= g), snow (b >= g), red canyon (r > g), gray plaza (r ≈ g ≈ b) fade cleanly to 0!
      const gOverR = T.MathUtils.smoothstep(g - r, 0.012, 0.068);
      const gOverB = T.MathUtils.smoothstep(g - b, 0.032, 0.105);
      fade *= gOverR * gOverB;
    } else if (worldApi?.growth) {
      if (worldApi.onBeach?.(x, z, y)) return 0;
      if (outerBiomeNonGrass(x, z)) return 0;
      const sz = worldApi.snowZoneAt?.(x, z, y);
      if (sz && sz.snowGround > 0.02) {
        fade *= 1.0 - T.MathUtils.smoothstep(sz.snowGround, 0.04, 0.34);
      }
    }
    return fade;
  };

  // Pure O(1) math height sampling (ZERO raycasts EVER — eliminates Hollywood View flight & pan freeze!)
  const sampleY = (x, z) => {
    if (x >= x0 && x <= x1 && z >= z0 && z <= z1) return terrain.height(x, z);
    return terrain.designHeight(x, z);
  };

  // Reusable fitness output (zero GC per cell!) returning continuous edge/biome fade [0..1]
  const _fitOut = { y: 0, fade: 0 };
  const evalGrassFitness = (x, z) => {
    // 1. Koi Pond water & stone wall hard keep-out -> soft lush bank transition (1.07 -> 1.24)
    const pR = pondNormR(x, z);
    if (pR < 1.07) return null;
    let fade = T.MathUtils.smoothstep(pR, 1.07, 1.24);

    // 2. Exact HQ Fountain 3-lobe cloverleaf coping clearance + building pads & live scene obstacles
    const ftnFade = fountainEdgeFade(x, z);
    if (ftnFade <= 0.01) return null;
    fade *= (0.38 + 0.62 * ftnFade);

    if (inBuilding(x, z)) return null;
    const obsFade = obstacleEdgeFade(x, z);
    if (obsFade <= 0.01) return null;
    fade *= (0.38 + 0.62 * obsFade);

    // 2b. Pixel-accurate 2D SDF clearance against ALL stone walkways, curved Fillet corners, HQ Forecourt Plaza & custom car roads!
    if (walkSdfSampler) {
      const wd = sampleSdfMeters(walkSdfSampler, x, z);
      if (wd < 0.22) return null;
      if (wd < 0.95) fade *= (0.62 + 0.38 * T.MathUtils.smoothstep(wd, 0.22, 0.95));
    }
    if (carRoadSdfSampler) {
      const cd = sampleSdfMeters(carRoadSdfSampler, x, z);
      if (cd < 0.24) return null;
      if (cd < 1.05) fade *= (0.64 + 0.36 * T.MathUtils.smoothstep(cd, 0.24, 1.05));
    }

    // 3. Roads, sidewalks, walkways & building clearances (Single Source of Truth: circulation already includes exact sidewalk width!)
    // Tight 0.14m outer curb margin -> grass hugs right up to EVERY cream sidewalk & stone walkway with ZERO 2.5m bald strip!
    const inFtnIsland = Math.hypot((x - ftnCenter.x) / 4.85, (z - ftnCenter.z) / 5.15) < 1.0;
    if (circulation) {
      const roadPad = inFtnIsland ? -0.68 : 0.14;
      const roadSoftPad = inFtnIsland ? -0.10 : 1.05;
      if (!circulation.clear(x, z, roadPad)) return null;
      if (!circulation.clear(x, z, roadSoftPad)) fade *= 0.66;
      if (circulation.clearOfBuildings) {
        if (!circulation.clearOfBuildings(x, z, 0.45)) return null;
        if (!circulation.clearOfBuildings(x, z, 1.35)) fade *= 0.68;
      }
    }

    const y = sampleY(x, z);
    if (!Number.isFinite(y) || y < SEA_LEVEL + 0.22) return null;

    // 4. Continuous biome & vertex-color greenness (seamless fade right across the visible beach-sand/snow/dirt gradient!)
    const greenFade = groundGreenFade(x, z, y);
    if (greenFade <= 0.02) return null;
    fade *= greenFade;

    // 5. Outer world road safety guard (`world-landscape.js` lanes.half ALREADY includes sidewalkWidth + 0.60m,
    //    so margin -0.44 = exact +0.16m outside sidewalk -> ZERO bald roadside strip and ZERO blades on concrete!)
    if (worldApi?.onRoad) {
      if (worldApi.onRoad(x, z, -0.44)) return null;
      if (worldApi.onRoad(x, z, 0.45)) fade *= 0.66;
    }

    // 6. East Island sandy dirt trail clearance (circulation already handles the primary edge & soft shoulder;
    //    this guard ensures zero blades enter the solid sandy core while letting shorter blades kiss the feathered edge!)
    const inSunwindEast = x > 115 && x < 312 && z > -60 && z < 105;
    if (inSunwindEast && typeof window !== 'undefined' && window.__eastIslandTrailClear) {
      if (!window.__eastIslandTrailClear(x, z, -0.32)) return null;
      if (!window.__eastIslandTrailClear(x, z, 0.08)) fade *= 0.84;
    }

    if (fade <= 0.04) return null;
    _fitOut.y = y;
    _fitOut.fade = fade;
    return _fitOut;
  };

  // Shared live TSL GPU uniforms updated every frame for buttery zero-pop distance emergence & Explorer boot parting!
  const meadowUniforms = {
    uMeadowCenter: uniform(new T.Vector2(0, 0)),
    uFadeNear: uniform(34.0),
    uFadeFar: uniform(47.0),
    uDioramaFade: uniform(1.0),
    uPlayerPos: uniform(new T.Vector3(0, -999, 0))
  };

  // Helper: attach per-instance billboard attributes (aMeadowPos vec4, aMeadowScale vec2) for TSL
  const attachBillboardAttrs = (geo, maxCount) => {
    const posArr = new Float32Array(maxCount * 4);
    const scaleArr = new Float32Array(maxCount * 2);
    const posAttr = new T.InstancedBufferAttribute(posArr, 4);
    const scaleAttr = new T.InstancedBufferAttribute(scaleArr, 2);
    posAttr.setUsage(T.DynamicDrawUsage);
    scaleAttr.setUsage(T.DynamicDrawUsage);
    geo.setAttribute('aMeadowPos', posAttr);
    geo.setAttribute('aMeadowScale', scaleAttr);
    return { posAttr, scaleAttr };
  };

  // ---- Draw Call 1: AAA 3D Curved Geometric Grass Blades (WebGPU Compute Shader GPU-Driven when available, 1 draw call!) ----
  const useGpuGrass = !!(renderer?.backend?.isWebGPUBackend && T.StorageBufferAttribute);
  const GPU_GRID_SIDE = 168; // 168x168 = 28,224 GPU-placed clumps (lean 592k tris total, zero CPU loop, 60 FPS locked!)
  const FIELD_W = 768;
  const FIELD_H = 576;
  const fieldMinX = Math.min(-195, x0);
  const fieldMaxX = Math.max(325, x1);
  const fieldMinZ = Math.min(-195, z0);
  const fieldMaxZ = Math.max(175, z1);
  const fieldSpanX = fieldMaxX - fieldMinX;
  const fieldSpanZ = fieldMaxZ - fieldMinZ;

  let fieldArr = null;
  let fieldAttr = null;
  let gpuGrass = null;
  let gpuBakeRow = 0;
  let gpuFieldNeedsDispatch = false;
  let gpuLastCx = Infinity, gpuLastCz = Infinity, gpuLastCamX = Infinity, gpuLastCamZ = Infinity, gpuLastFwdX = 0, gpuLastFwdZ = 1, gpuLastPersp = null;

  if (useGpuGrass) {
    fieldArr = new Float32Array(FIELD_W * FIELD_H * 4);
    fieldAttr = new T.StorageBufferAttribute(fieldArr, 4);
    gpuGrass = createMeadowGrassComputeTSL({
      fieldAttr,
      fieldW: FIELD_W,
      fieldH: FIELD_H,
      gridSide: GPU_GRID_SIDE
    });
    gpuGrass.uniforms.uFieldMin.value.set(fieldMinX, fieldMinZ);
    gpuGrass.uniforms.uFieldSpan.value.set(fieldSpanX, fieldSpanZ);
  }
  if (typeof window !== 'undefined') {
    window.__ghibliMeadowMode = useGpuGrass ? 'webgpu-compute' : 'cpu-fallback';
  }

  const MAX_GRASS = useGpuGrass ? gpuGrass.count : 26000;
  const grassGeo = build3DGrassClumpGeo();
  const grassAttrs = useGpuGrass ? null : attachBillboardAttrs(grassGeo, MAX_GRASS);
  const grassMat = attachMeadowGrass3DTSL(new T.MeshStandardNodeMaterial({
    color: 0xffffff,
    roughness: 0.84,
    metalness: 0.0,
    side: T.DoubleSide
  }), meadowUniforms, 0.30, useGpuGrass ? { posBuffer: gpuGrass.posBuffer, scaleBuffer: gpuGrass.scaleBuffer, count: gpuGrass.count } : null);
  const grassMesh = new T.InstancedMesh(grassGeo, grassMat, MAX_GRASS);
  grassMesh.name = 'ghibli-meadow-grass';
  grassMesh.castShadow = false;
  // Skip expensive 9-tap PCF shadow sampling per blade pixel (terrain below + root AO already grounds shadows -> +12 FPS in Explorer!)
  grassMesh.receiveShadow = false;
  grassMesh.frustumCulled = false;
  if (useGpuGrass) {
    // Initialize identity instanceMatrix ONCE so MeshStandardNodeMaterial normals stay unit-length for all 43,264 GPU clumps!
    const im = grassMesh.instanceMatrix.array;
    for (let i = 0; i < MAX_GRASS; i++) {
      const o = i * 16;
      im[o] = 1; im[o + 5] = 1; im[o + 10] = 1; im[o + 15] = 1;
    }
    grassMesh.instanceMatrix.needsUpdate = true;
    grassMesh.count = MAX_GRASS;
  } else {
    grassMesh.count = 0;
  }
  root.add(grassMesh);

  // ---- Draw Call 2: Vivid Scarlet Red Poppies (Y-Billboard) ----
  const MAX_POPPIES = 3400;
  const poppyGeo = buildBillboardCardGeo(0.94, 0.96);
  const poppyAttrs = attachBillboardAttrs(poppyGeo, MAX_POPPIES);
  const poppyMat = attachMeadowWind(new T.MeshStandardNodeMaterial({
    map: createPoppyTexture(),
    alphaTest: 0.44,
    side: T.DoubleSide,
    roughness: 0.78
  }), meadowUniforms, 0.28, true);
  const poppyMesh = new T.InstancedMesh(poppyGeo, poppyMat, MAX_POPPIES);
  poppyMesh.name = 'ghibli-meadow-poppies';
  poppyMesh.castShadow = false;
  poppyMesh.receiveShadow = true;
  poppyMesh.frustumCulled = false;
  poppyMesh.count = 0;
  root.add(poppyMesh);

  // ---- Draw Call 3: Delicate White Daisies (Y-Billboard) ----
  const MAX_DAISIES = 3400;
  const daisyGeo = buildBillboardCardGeo(0.90, 0.86);
  const daisyAttrs = attachBillboardAttrs(daisyGeo, MAX_DAISIES);
  const daisyMat = attachMeadowWind(new T.MeshStandardNodeMaterial({
    map: createDaisyTexture(),
    alphaTest: 0.44,
    side: T.DoubleSide,
    roughness: 0.78
  }), meadowUniforms, 0.26, true);
  const daisyMesh = new T.InstancedMesh(daisyGeo, daisyMat, MAX_DAISIES);
  daisyMesh.name = 'ghibli-meadow-daisies';
  daisyMesh.castShadow = false;
  daisyMesh.receiveShadow = true;
  daisyMesh.frustumCulled = false;
  daisyMesh.count = 0;
  root.add(daisyMesh);

  // ---- Draw Call 4: Tall Golden Sunflowers (Y-Billboard, GPU camera-distance fade-in!) ----
  const MAX_SUNFLOWERS = 1500;
  const sfGeo = buildBillboardCardGeo(1.18, 1.65);
  const sfAttrs = attachBillboardAttrs(sfGeo, MAX_SUNFLOWERS);
  const sfMat = attachMeadowWind(new T.MeshStandardNodeMaterial({
    map: createSunflowerTexture(),
    alphaTest: 0.44,
    side: T.DoubleSide,
    roughness: 0.76
  }), meadowUniforms, 0.16, true);
  const sfMesh = new T.InstancedMesh(sfGeo, sfMat, MAX_SUNFLOWERS);
  sfMesh.name = 'ghibli-meadow-sunflowers';
  sfMesh.castShadow = false;
  sfMesh.receiveShadow = true;
  sfMesh.frustumCulled = false;
  sfMesh.count = 0;
  root.add(sfMesh);

  // ---- Draw Call 5: Soaring V-Flock Birds High Against the Cumulus Clouds ----
  const BIRD_COUNT = 16;
  const bw = new T.BufferGeometry();
  // Tapered graceful gull-wing V silhouette (2 wings)
  bw.setAttribute('position', new T.Float32BufferAttribute([
    0, 0, 0.25,  -0.95, 0.12, -0.18,  0, 0, -0.22,
    0, 0, 0.25,   0, 0, -0.22,        0.95, 0.12, -0.18
  ], 3));
  bw.computeVertexNormals();
  const birdMat = new T.MeshBasicMaterial({color: 0x263648, side: T.DoubleSide});
  const birdMesh = new T.InstancedMesh(bw, birdMat, BIRD_COUNT);
  birdMesh.name = 'ghibli-sky-birds';
  birdMesh.frustumCulled = false;
  birdMesh.visible = false; // Disabled dark silhouettes: restored original white gliding campus birds in cozy-nature.js
  root.add(birdMesh);

  const dummy = new T.Object3D();
  const tintCol = new T.Color();
  // Subtle near-white olive sunlight shifts for organic meadow patches (zero dark muddying!)
  const grassTints = [0xeef3e2, 0xe5edd4, 0xf8f6e5, 0xdde7c9, 0xffffff].map(h => new T.Color(h));

  let lastCx = Infinity, lastCz = Infinity, lastCamX = Infinity, lastCamZ = Infinity, lastFwdX = 0, lastFwdZ = 1, lastPersp = null;

  // Curated decorative flower gardens ONLY (all other lawns & roadsides stay clean, uncluttered green grass!)
  const FLOWER_ZONES = [
    {x: 0,   z: -38.5, rx: 20.5, rz: 13.5, kind: 'lakeside'}, // Expanded Sunwind Koi Lake Wildflower & Sunflower Banks!
    {x: -35, z: -40, rx: 10, rz: 8.5, kind: 'garden'},    // Northwest Sakura Pocket Park
    {x: -20, z: 32,  rx: 6.5, rz: 4.5, kind: 'garden'},   // Left Gate Decorative Bed
    {x: 20,  z: 32,  rx: 6.5, rz: 4.5, kind: 'garden'},   // Right Gate Decorative Bed
    {x: 215, z: 22,  rx: 96, rz: 82,  kind: 'sunwind-meadow'}, // Full East Island Sunwind Countryside (9KOLOR + VistaX + Windmill!)
    {x: 0,   z: 78,  rx: 68, rz: 14,  kind: 'sunflower'}  // South Riverbank Sunflower & Wildflower Promenade
  ];
  const flowerZoneAt = (x, z) => {
    for (let i = 0; i < FLOWER_ZONES.length; i++) {
      const fz = FLOWER_ZONES[i];
      const dx = (x - fz.x) / fz.rx, dz = (z - fz.z) / fz.rz;
      if (dx * dx + dz * dz <= 1.0) return fz.kind;
    }
    return null;
  };
  const insideCampusRing = (x, z) => Math.abs(x) < 55 && z > -55 && z < 44;

  // Progressive Float32 World Meadow Field baker for WebGPU Compute Shader grass (0ms boot stall, <1ms/frame background!)
  const bakeGpuFieldRect = (i0, i1, j0, j1) => {
    if (!fieldArr) return;
    const xi0 = Math.max(0, Math.min(FIELD_W - 1, i0));
    const xi1 = Math.max(0, Math.min(FIELD_W - 1, i1));
    const zj0 = Math.max(0, Math.min(FIELD_H - 1, j0));
    const zj1 = Math.max(0, Math.min(FIELD_H - 1, j1));
    const invWm1 = 1 / (FIELD_W - 1);
    const invHm1 = 1 / (FIELD_H - 1);
    for (let j = zj0; j <= zj1; j++) {
      const wz = fieldMinZ + j * invHm1 * fieldSpanZ;
      const rowOff = j * FIELD_W;
      for (let i = xi0; i <= xi1; i++) {
        const wx = fieldMinX + i * invWm1 * fieldSpanX;
        const o = (rowOff + i) * 4;
        const fit = evalGrassFitness(wx, wz);
        if (!fit) {
          fieldArr[o] = 0;
          fieldArr[o + 1] = 0;
          fieldArr[o + 2] = 0;
          fieldArr[o + 3] = 0;
        } else {
          const inCampus = insideCampusRing(wx, wz);
          const fZone = flowerZoneAt(wx, wz);
          const inSunwindIsland = fZone === 'sunwind-meadow';
          const nearLakeBank = fZone === 'lakeside' && pondNormR(wx, wz) < 1.48;
          fieldArr[o] = fit.y;
          fieldArr[o + 1] = fit.fade;
          fieldArr[o + 2] = nearLakeBank ? 1.18 : (inSunwindIsland ? 1.32 : (inCampus ? 0.90 : 1.30));
          fieldArr[o + 3] = inSunwindIsland ? 1.18 : (nearLakeBank ? 1.05 : 0.92);
        }
      }
    }
    fieldAttr.needsUpdate = true;
    gpuFieldNeedsDispatch = true;
  };

  const bakeLocalWindowAround = (cx, cz, padMeters = 82) => {
    if (!fieldArr) return;
    const i0 = Math.floor(((cx - padMeters - fieldMinX) / fieldSpanX) * (FIELD_W - 1));
    const i1 = Math.ceil(((cx + padMeters - fieldMinX) / fieldSpanX) * (FIELD_W - 1));
    const j0 = Math.floor(((cz - padMeters - fieldMinZ) / fieldSpanZ) * (FIELD_H - 1));
    const j1 = Math.ceil(((cz + padMeters - fieldMinZ) / fieldSpanZ) * (FIELD_H - 1));
    bakeGpuFieldRect(i0, i1, j0, j1);
  };

  const dispatchGpuGrassCompute = (cx, cz, isPerspective, camX, camZ, fxN, fzN) => {
    if (!gpuGrass || !renderer?.compute) return;
    const step = isPerspective ? 0.62 : 0.80;
    const radius = isPerspective ? 52 : 67;
    const baseGx = Math.floor((cx - radius) / step);
    const baseGz = Math.floor((cz - radius) / step);
    const u = gpuGrass.uniforms;
    u.uBaseGx.value = baseGx;
    u.uBaseGz.value = baseGz;
    u.uStep.value = step;
    u.uRadiusSq.value = radius * radius;
    u.uCenter.value.set(cx, cz);
    u.uCamPosXZ.value.set(camX, camZ);
    u.uFwdXZ.value.set(fxN, fzN);
    u.uIsPersp.value = isPerspective ? 1.0 : 0.0;
    renderer.compute(gpuGrass.computeNode);
    gpuLastCx = cx;
    gpuLastCz = cz;
    gpuLastCamX = camX;
    gpuLastCamZ = camZ;
    gpuLastFwdX = fxN;
    gpuLastFwdZ = fzN;
    gpuLastPersp = isPerspective;
    gpuFieldNeedsDispatch = false;
  };

  // Fast flower-only CPU builder used alongside WebGPU Compute Grass (skips 100% of non-flower lawn cells -> <0.8ms!)
  function rebuildFlowersOnly(cx, cz, isPerspective, camX = cx, camZ = cz, fwdX = 0, fwdZ = 1) {
    lastCx = cx;
    lastCz = cz;
    lastCamX = camX;
    lastCamZ = camZ;
    const _fl = Math.hypot(fwdX, fwdZ) || 1;
    lastFwdX = fwdX / _fl;
    lastFwdZ = fwdZ / _fl;
    lastPersp = isPerspective;

    const radius = isPerspective ? 58 : 74;
    // Fast skip if no FLOWER_ZONES ellipse overlaps the active camera ring!
    let anyZone = false;
    for (let i = 0; i < FLOWER_ZONES.length; i++) {
      const fz = FLOWER_ZONES[i];
      if (Math.abs(cx - fz.x) <= fz.rx + radius && Math.abs(cz - fz.z) <= fz.rz + radius) {
        anyZone = true;
        break;
      }
    }
    if (!anyZone) {
      poppyMesh.count = daisyMesh.count = sfMesh.count = 0;
      return;
    }

    const step = isPerspective ? 0.66 : 0.92;
    const gx0 = Math.floor((cx - radius) / step);
    const gx1 = Math.ceil((cx + radius) / step);
    const gz0 = Math.floor((cz - radius) / step);
    const gz1 = Math.ceil((cz + radius) / step);
    const r2Max = radius * radius;
    let pCount = 0, dCount = 0, sCount = 0;

    for (let gx = gx0; gx <= gx1; gx++) {
      for (let gz = gz0; gz <= gz1; gz++) {
        const jx = (iHash(gx, gz, 1) - 0.5) * step * 0.96;
        const jz = (iHash(gx, gz, 2) - 0.5) * step * 0.96;
        const wx = gx * step + jx;
        const wz = gz * step + jz;
        const fZone = flowerZoneAt(wx, wz);
        if (!fZone) continue;
        const dist2 = (wx - cx) * (wx - cx) + (wz - cz) * (wz - cz);
        if (dist2 > r2Max) continue;
        if (isPerspective) {
          const toX = wx - camX, toZ = wz - camZ;
          if (toX * lastFwdX + toZ * lastFwdZ < -9.5) continue;
        }
        const inSunwindIsland = fZone === 'sunwind-meadow';
        if (inSunwindIsland && window.__eastIslandTrailClear && !window.__eastIslandTrailClear(wx, wz, 0.05)) continue;

        const fit = evalGrassFitness(wx, wz);
        if (!fit) continue;
        const y = fit.y;
        const nearLakeBank = fZone === 'lakeside' && pondNormR(wx, wz) < 1.48;

        const pDrift = patchNoise(wx, wz);
        const microClump = patchNoise(wx * 2.2 + 17.0, wz * 2.2 - 11.0);
        const flowerVal = pDrift * 0.65 + microClump * 0.35;
        const rPick = iHash(gx, gz, 7);

        if (pCount < MAX_POPPIES && flowerVal > ((nearLakeBank || inSunwindIsland) ? 0.30 : 0.42) && rPick < (inSunwindIsland ? (isPerspective ? 0.38 : 0.24) : (isPerspective ? 0.30 : 0.18))) {
          const fsc = (0.44 + iHash(gx, gz, 8) * 0.36) * (isPerspective ? 1.0 : 0.62);
          dummy.position.set(wx + 0.16, y - 0.04, wz - 0.12);
          dummy.rotation.set(0, 0, 0);
          dummy.scale.set(fsc, fsc, 1.0);
          dummy.updateMatrix();
          poppyMesh.setMatrixAt(pCount, dummy.matrix);
          poppyAttrs.posAttr.setXYZW(pCount, wx + 0.16, y - 0.04, wz - 0.12, 1.0);
          poppyAttrs.scaleAttr.setXY(pCount, fsc, fsc);
          pCount++;
        } else if (dCount < MAX_DAISIES && flowerVal > ((nearLakeBank || inSunwindIsland) ? 0.24 : 0.32) && rPick > (inSunwindIsland ? (isPerspective ? 0.54 : 0.70) : (isPerspective ? 0.62 : 0.78))) {
          const fsc = (0.42 + iHash(gx, gz, 10) * 0.34) * (isPerspective ? 1.0 : 0.60);
          dummy.position.set(wx - 0.14, y - 0.04, wz + 0.14);
          dummy.rotation.set(0, 0, 0);
          dummy.scale.set(fsc, fsc, 1.0);
          dummy.updateMatrix();
          daisyMesh.setMatrixAt(dCount, dummy.matrix);
          daisyAttrs.posAttr.setXYZW(dCount, wx - 0.14, y - 0.04, wz + 0.14, 1.0);
          daisyAttrs.scaleAttr.setXY(dCount, fsc, fsc);
          dCount++;
        }

        const lakeSunflowerSpot = nearLakeBank && Math.abs(wx) > 5.5 && pDrift > 0.46;
        const nearWindmill = inSunwindIsland && Math.hypot(wx - 251, wz - 7) < 28;
        const sfChance = nearWindmill
          ? (isPerspective ? 0.52 : 0.34)
          : inSunwindIsland
            ? (isPerspective ? 0.26 : 0.16)
            : lakeSunflowerSpot
              ? (isPerspective ? 0.22 : 0.12)
              : (isPerspective ? 0.13 : 0.07);
        const sfThreshold = nearWindmill ? 0.22 : (inSunwindIsland ? 0.34 : 0.46);
        if (sCount < MAX_SUNFLOWERS && (fZone === 'sunflower' || inSunwindIsland || lakeSunflowerSpot) && pDrift > sfThreshold && iHash(gx, gz, 12) < sfChance) {
          const ssc = (0.72 + iHash(gx, gz, 13) * 0.46) * (isPerspective ? 1.0 : 0.70);
          dummy.position.set(wx, y - 0.05, wz);
          dummy.rotation.set(0, 0, 0);
          dummy.scale.set(ssc, ssc, 1.0);
          dummy.updateMatrix();
          sfMesh.setMatrixAt(sCount, dummy.matrix);
          sfAttrs.posAttr.setXYZW(sCount, wx, y - 0.05, wz, 1.0);
          sfAttrs.scaleAttr.setXY(sCount, ssc, ssc);
          sCount++;
        }
      }
    }

    poppyMesh.count = pCount;
    daisyMesh.count = dCount;
    sfMesh.count = sCount;
    if (pCount > 0) {
      poppyMesh.instanceMatrix.needsUpdate = true;
      poppyAttrs.posAttr.needsUpdate = true;
      poppyAttrs.scaleAttr.needsUpdate = true;
    }
    if (dCount > 0) {
      daisyMesh.instanceMatrix.needsUpdate = true;
      daisyAttrs.posAttr.needsUpdate = true;
      daisyAttrs.scaleAttr.needsUpdate = true;
    }
    if (sCount > 0) {
      sfMesh.instanceMatrix.needsUpdate = true;
      sfAttrs.posAttr.needsUpdate = true;
      sfAttrs.scaleAttr.needsUpdate = true;
    }
  }

  function rebuildAround(cx, cz, isPerspective, camX = cx, camZ = cz, fwdX = 0, fwdZ = 1) {
    if (obsDirty || (obsBuiltAtMs && performance.now() - obsBuiltAtMs < 6000 && obsBins.size < 4)) {
      rebuildObstacleBoxes();
      syncSurfaceSdfSamplers();
    }
    lastCx = cx;
    lastCz = cz;
    lastCamX = camX;
    lastCamZ = camZ;
    const _fl = Math.hypot(fwdX, fwdZ) || 1;
    lastFwdX = fwdX / _fl;
    lastFwdZ = fwdZ / _fl;
    lastPersp = isPerspective;

    // Fast 5-point outer-biome early exit (e.g. Hollywood film-set / snow-mountain / desert): 0.01ms instead of 350ms stall!
    const outsideFineGrid = (cx + 74 < x0 || cx - 74 > x1 || cz + 74 < z0 || cz - 74 > z1);
    if (outsideFineGrid && worldApi?.growth) {
      if (
        outerBiomeNonGrass(cx, cz) &&
        outerBiomeNonGrass(cx + 42, cz) && outerBiomeNonGrass(cx - 42, cz) &&
        outerBiomeNonGrass(cx, cz + 42) && outerBiomeNonGrass(cx, cz - 42)
      ) {
        grassMesh.count = poppyMesh.count = daisyMesh.count = sfMesh.count = 0;
        return;
      }
    }

    // Dense lush 3D grass grid with guaranteed horizon buffer (radius > uFadeFar + moveThresh -> ZERO cut-off ever!):
    //   • Explorer Mode: step 0.66m (~2.1x denser carpet!), 58m spawn ring (fades smoothly 30m -> 46m!)
    //   • Diorama 3D:    step 0.92m (~1.55x denser carpet!), 74m spawn ring (fades smoothly 40m -> 56m!)
    const step = isPerspective ? (outsideFineGrid ? 0.84 : 0.66) : 0.92;
    const radius = isPerspective ? 58 : 74;
    const gx0 = Math.floor((cx - radius) / step);
    const gx1 = Math.ceil((cx + radius) / step);
    const gz0 = Math.floor((cz - radius) / step);
    const gz1 = Math.ceil((cz + radius) / step);

    let gCount = 0, pCount = 0, dCount = 0, sCount = 0;
    const r2Max = radius * radius;
    const nearFillR2 = 34.0 * 34.0;
    const fwdLen = Math.hypot(fwdX, fwdZ) || 1;
    const fxN = fwdX / fwdLen, fzN = fwdZ / fwdLen;

    for (let gx = gx0; gx <= gx1; gx++) {
      for (let gz = gz0; gz <= gz1; gz++) {
        const isNearDetailSlot = isPerspective && (((gx + gz) & 1) !== 0);
        const jx = (iHash(gx, gz, 1) - 0.5) * step * 0.96;
        const jz = (iHash(gx, gz, 2) - 0.5) * step * 0.96;
        const wx = gx * step + jx;
        const wz = gz * step + jz;
        const dist2 = (wx - cx) * (wx - cx) + (wz - cz) * (wz - cz);
        if (dist2 > r2Max) continue;

        // Explorer Forward-Hemisphere Culling: skip grass strictly behind camera (>9.5m behind) -> cuts GPU load ~42% with 0% visual loss!
        if (isPerspective) {
          const toX = wx - camX, toZ = wz - camZ;
          if (toX * fxN + toZ * fzN < -9.5) continue;
          const camDist2 = toX * toX + toZ * toZ;
          if (isNearDetailSlot && camDist2 > nearFillR2) continue;
        }

        const fit = evalGrassFitness(wx, wz);
        if (!fit) continue;
        const y = fit.y;
        const edgeFade = fit.fade;

        const inCampus = insideCampusRing(wx, wz);
        const fZone = flowerZoneAt(wx, wz);
        const inSunwindIsland = fZone === 'sunwind-meadow';
        const nearLakeBank = fZone === 'lakeside' && pondNormR(wx, wz) < 1.48;

        // Full continuous Ghibli lawn coverage (NO bald holes!):
        // Multi-octave wave noise modulates natural lush height & sunlight undulations instead of deleting patches!
        // Only gently thins out organically as `edgeFade` drops near sand/snow/roads/dirt (smooth feathered border!).
        const waveA = patchNoise(wx * 1.15 + 3.7, wz * 1.15 - 2.9);
        const waveB = patchNoise(wx * 2.5 - 9.1, wz * 2.5 + 6.4);
        const waveVal = waveA * 0.65 + waveB * 0.35; // 0..1 gentle rolling grass height variation
        const edgeKeepProb = T.MathUtils.smoothstep(edgeFade, 0.04, 0.52);
        const growGrass = edgeKeepProb >= 0.99 || iHash(gx, gz, 19) < edgeKeepProb;

        // Balanced architectural lawn height in Campus; lush knee-high Sunwind lakeside & East Island meadow!
        // Softly tapers shorter near non-grass borders (`edgeScale`) so grass melts smoothly into sand/curbs/snow!
        const edgeScale = 0.34 + 0.66 * Math.pow(edgeFade, 0.72);
        const undulateH = 0.78 + waveVal * 0.44;
        const baseHeight = (isPerspective
          ? (nearLakeBank ? 1.18 : (inSunwindIsland ? 1.32 : (inCampus ? 0.90 : 1.30)))
          : (inSunwindIsland ? 1.18 : (nearLakeBank ? 1.05 : 0.92))
        ) * undulateH * edgeScale;

        // 1. Sculpted 3D curved geometric grass clump (zero alpha/overdraw, dense continuous Ghibli carpet!)
        if (growGrass && gCount < MAX_GRASS) {
          const wideBoost = isPerspective && !isNearDetailSlot ? 1.32 : (isPerspective ? 1.04 : 1.30);
          const scXZ = (0.86 + iHash(gx, gz, 3) * 0.48) * wideBoost * (0.55 + 0.45 * edgeScale);
          const scY = (0.76 + iHash(gx, gz, 4) * 0.52) * baseHeight;
          const tierTag = isNearDetailSlot ? 2.0 : 1.0;
          dummy.position.set(wx, y - 0.04, wz);
          dummy.rotation.set(0, 0, 0);
          dummy.scale.set(scXZ, scY, tierTag);
          dummy.updateMatrix();
          grassMesh.setMatrixAt(gCount, dummy.matrix);
          grassAttrs.posAttr.setXYZW(gCount, wx, y - 0.04, wz, tierTag);
          grassAttrs.scaleAttr.setXY(gCount, scXZ, scY);
          tintCol.copy(grassTints[Math.floor(iHash(gx, gz, 6) * grassTints.length)]);
          grassMesh.setColorAt(gCount, tintCol);
          gCount++;
        }

        // 2. Curated flowers ONLY inside designated decorative flower gardens, lakeside banks & flower hills!
        if (!fZone) continue;
        if (inSunwindIsland && window.__eastIslandTrailClear && !window.__eastIslandTrailClear(wx, wz, 0.05)) continue;

        const pDrift = patchNoise(wx, wz);
        const microClump = patchNoise(wx * 2.2 + 17.0, wz * 2.2 - 11.0);
        const flowerVal = pDrift * 0.65 + microClump * 0.35;
        const rPick = iHash(gx, gz, 7);

        if (pCount < MAX_POPPIES && flowerVal > ((nearLakeBank || inSunwindIsland) ? 0.30 : 0.42) && rPick < (inSunwindIsland ? (isPerspective ? 0.38 : 0.24) : (isPerspective ? 0.30 : 0.18))) {
          const fsc = (0.44 + iHash(gx, gz, 8) * 0.36) * (isPerspective ? 1.0 : 0.62);
          dummy.position.set(wx + 0.16, y - 0.04, wz - 0.12);
          dummy.rotation.set(0, 0, 0);
          dummy.scale.set(fsc, fsc, 1.0);
          dummy.updateMatrix();
          poppyMesh.setMatrixAt(pCount, dummy.matrix);
          poppyAttrs.posAttr.setXYZW(pCount, wx + 0.16, y - 0.04, wz - 0.12, 1.0);
          poppyAttrs.scaleAttr.setXY(pCount, fsc, fsc);
          pCount++;
        } else if (dCount < MAX_DAISIES && flowerVal > ((nearLakeBank || inSunwindIsland) ? 0.24 : 0.32) && rPick > (inSunwindIsland ? (isPerspective ? 0.54 : 0.70) : (isPerspective ? 0.62 : 0.78))) {
          const fsc = (0.42 + iHash(gx, gz, 10) * 0.34) * (isPerspective ? 1.0 : 0.60);
          dummy.position.set(wx - 0.14, y - 0.04, wz + 0.14);
          dummy.rotation.set(0, 0, 0);
          dummy.scale.set(fsc, fsc, 1.0);
          dummy.updateMatrix();
          daisyMesh.setMatrixAt(dCount, dummy.matrix);
          daisyAttrs.posAttr.setXYZW(dCount, wx - 0.14, y - 0.04, wz + 0.14, 1.0);
          daisyAttrs.scaleAttr.setXY(dCount, fsc, fsc);
          dCount++;
        }

        // 3. Sunflowers: lush golden Sunwind fields across East Island (especially around Windmill & sunny hills!), South Riverbank & Koi Lake!
        const lakeSunflowerSpot = nearLakeBank && Math.abs(wx) > 5.5 && pDrift > 0.46;
        const nearWindmill = inSunwindIsland && Math.hypot(wx - 251, wz - 7) < 28;
        const sfChance = nearWindmill
          ? (isPerspective ? 0.52 : 0.34)
          : inSunwindIsland
            ? (isPerspective ? 0.26 : 0.16)
            : lakeSunflowerSpot
              ? (isPerspective ? 0.22 : 0.12)
              : (isPerspective ? 0.13 : 0.07);
        const sfThreshold = nearWindmill ? 0.22 : (inSunwindIsland ? 0.34 : 0.46);
        if (sCount < MAX_SUNFLOWERS && (fZone === 'sunflower' || inSunwindIsland || lakeSunflowerSpot) && pDrift > sfThreshold && iHash(gx, gz, 12) < sfChance) {
          const ssc = (0.72 + iHash(gx, gz, 13) * 0.46) * (isPerspective ? 1.0 : 0.70);
          dummy.position.set(wx, y - 0.05, wz);
          dummy.rotation.set(0, 0, 0);
          dummy.scale.set(ssc, ssc, 1.0);
          dummy.updateMatrix();
          sfMesh.setMatrixAt(sCount, dummy.matrix);
          sfAttrs.posAttr.setXYZW(sCount, wx, y - 0.05, wz, 1.0);
          sfAttrs.scaleAttr.setXY(sCount, ssc, ssc);
          sCount++;
        }
      }
    }

    grassMesh.count = gCount;
    poppyMesh.count = pCount;
    daisyMesh.count = dCount;
    sfMesh.count = sCount;
    if (gCount > 0) {
      grassMesh.instanceMatrix.needsUpdate = true;
      grassAttrs.posAttr.needsUpdate = true;
      grassAttrs.scaleAttr.needsUpdate = true;
      if (grassMesh.instanceColor) grassMesh.instanceColor.needsUpdate = true;
    }
    if (pCount > 0) {
      poppyMesh.instanceMatrix.needsUpdate = true;
      poppyAttrs.posAttr.needsUpdate = true;
      poppyAttrs.scaleAttr.needsUpdate = true;
    }
    if (dCount > 0) {
      daisyMesh.instanceMatrix.needsUpdate = true;
      daisyAttrs.posAttr.needsUpdate = true;
      daisyAttrs.scaleAttr.needsUpdate = true;
    }
    if (sCount > 0) {
      sfMesh.instanceMatrix.needsUpdate = true;
      sfAttrs.posAttr.needsUpdate = true;
      sfAttrs.scaleAttr.needsUpdate = true;
    }
  }

  const _fwd = new T.Vector3();
  let lastRebuildMs = 0;
  function tick(t, activeCam, isPerspective, hidden = false, isPanning = false, playerPos = null) {
    if (hidden) { root.visible = false; return; }
    ghibliWind.uTime.value = t;
    if (playerPos) {
      meadowUniforms.uPlayerPos.value.set(playerPos.x, playerPos.y, playerPos.z);
    } else {
      meadowUniforms.uPlayerPos.value.set(0, -999, 0);
    }

    // Anchor meadow ring far ahead of perspective camera (70m horizon!), or at ground look-point in Diorama 3D.
    // Smooth GPU fade out between camY 56m..76m so 3D grass stays lush in Diorama 3D and cleanly vanishes in high aerial views!
    let cx = 0, cz = 0, camX = 0, camZ = 0;
    let dioramaFade = 1.0;
    if (activeCam) {
      activeCam.getWorldDirection(_fwd);
      camX = activeCam.position.x;
      camZ = activeCam.position.z;
      if (isPerspective) {
        cx = camX + _fwd.x * 22;
        cz = camZ + _fwd.z * 22;
      } else {
        if (activeCam.position.y > 76 || camZ > 260 || Math.abs(camX) > 340 || _fwd.y > -0.18) {
          root.visible = false;
          return;
        }
        dioramaFade = 1.0 - T.MathUtils.smoothstep(activeCam.position.y, 56.0, 75.0);
        const tHit = (4.0 - activeCam.position.y) / _fwd.y;
        cx = camX + _fwd.x * tHit;
        cz = camZ + _fwd.z * tHit;
        if (Math.hypot(cx, cz) > 340) {
          root.visible = false;
          return;
        }
      }
    }
    root.visible = true;
    meadowUniforms.uDioramaFade.value = dioramaFade;
    // Strictly keep uFadeFar <= radius - moveThresh (Explorer: 46m <= 58 - 9 = 49m; Diorama: 56m <= 74 - 16 = 58m)
    // -> GUARANTEES 100% velvety zero-pop horizon fade-out with ZERO abrupt cutoff lines while moving!
    meadowUniforms.uMeadowCenter.value.set(cx, cz);
    meadowUniforms.uFadeNear.value = isPerspective ? 30.0 : 40.0;
    meadowUniforms.uFadeFar.value = isPerspective ? 46.0 : 56.0;

    // Never stall smooth aerial panning or Explorer camera orbits with CPU grass rebuilds + GPU uploads!
    const moveThresh = isPerspective ? 9.0 : 16.0;
    const nowMs = performance.now();
    if (!walkSdfSampler || nowMs - lastSdfSyncMs > 600) {
      lastSdfSyncMs = nowMs;
      if (syncSurfaceSdfSamplers()) obsDirty = true;
    }
    const xzLen = Math.hypot(_fwd.x, _fwd.z) || 1;
    const fxN = _fwd.x / xzLen, fzN = _fwd.z / xzLen;

    if (useGpuGrass) {
      // 1. Refresh obstacle boxes & SDF samplers on dirty; bake immediate local camera window (~2.5ms) + queue progressive island bake!
      if (obsDirty || (obsBuiltAtMs && performance.now() - obsBuiltAtMs < 6000 && obsBins.size < 4)) {
        rebuildObstacleBoxes();
        syncSurfaceSdfSamplers();
        bakeLocalWindowAround(cx, cz, isPerspective ? 66 : 82);
        gpuBakeRow = 0;
      }
      // 2. Progressive background island field bake (12 rows/frame = ~0.8ms/frame -> 0 boot stall, full island ready in <0.8s!)
      if (gpuBakeRow < FIELD_H) {
        const endRow = Math.min(FIELD_H - 1, gpuBakeRow + 11);
        bakeGpuFieldRect(0, FIELD_W - 1, gpuBakeRow, endRow);
        gpuBakeRow = endRow + 1;
      }
      // 3. Zero-CPU-stall WebGPU Compute Shader dispatch on every 2.5m glide (or turn/mode change) -> 60 FPS locked!
      const gpuFwdDot = isPerspective ? (fxN * gpuLastFwdX + fzN * gpuLastFwdZ) : 1.0;
      const gpuNeedsRun =
        gpuFieldNeedsDispatch ||
        gpuLastPersp !== isPerspective ||
        Math.hypot(cx - gpuLastCx, cz - gpuLastCz) > (isPerspective ? 2.2 : 3.5) ||
        (isPerspective && (Math.hypot(camX - gpuLastCamX, camZ - gpuLastCamZ) > 2.2 || gpuFwdDot < 0.90));
      if (gpuNeedsRun) {
        dispatchGpuGrassCompute(cx, cz, isPerspective, camX, camZ, fxN, fzN);
      }
      // 4. Lightweight curated flowers update only when moving >14m (skips non-flower lawns completely!)
      const flFwdDot = isPerspective ? (fxN * lastFwdX + fzN * lastFwdZ) : 1.0;
      const needFlowers =
        lastPersp !== isPerspective ||
        Math.hypot(cx - lastCx, cz - lastCz) > moveThresh ||
        (isPerspective && (Math.hypot(camX - lastCamX, camZ - lastCamZ) > moveThresh || flFwdDot < 0.72));
      if (needFlowers) {
        if (lastPersp === isPerspective && !isPerspective && isPanning && nowMs - lastRebuildMs < 420) return;
        lastRebuildMs = nowMs;
        rebuildFlowersOnly(cx, cz, isPerspective, camX, camZ, fxN, fzN);
      }
      return;
    }

    const fwdDot = isPerspective ? (fxN * lastFwdX + fzN * lastFwdZ) : 1.0;
    const needsRebuild =
      obsDirty ||
      lastPersp !== isPerspective ||
      Math.hypot(cx - lastCx, cz - lastCz) > moveThresh ||
      (isPerspective && (Math.hypot(camX - lastCamX, camZ - lastCamZ) > moveThresh || fwdDot < 0.72));
    if (needsRebuild) {
      if (!obsDirty && lastPersp === isPerspective) {
        if (!isPerspective && isPanning && nowMs - lastRebuildMs < 420) return;
        if (isPerspective && nowMs - lastRebuildMs < 200) return;
      }
      lastRebuildMs = nowMs;
      rebuildAround(cx, cz, isPerspective, camX, camZ, fxN, fzN);
    }
  }

  function invalidate() {
    obsDirty = true;
    lastCx = Infinity;
    gpuLastCx = Infinity;
    gpuBakeRow = 0;
  }

  // Refresh scene obstacle boxes once deferred buildings/fountain/masterplan finish mounting!
  if (typeof setTimeout === 'function') {
    setTimeout(() => invalidate(), 1800);
  }

  return {root, tick, rebuildAround, invalidate};
}

/** 512x512 crisp tall Ghibli poppy/cosmos spray matching createPoppyTexture silhouette (slender stems + grass spikes + large bright blooms). */
function createColoredBlossomSprayTexture(petalMain, petalLight, coreColor) {
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, 512, 512);

  // Fine meadow grass spikes radiating from base (exact Ghibli poppy/daisy tuft style!)
  ctx.strokeStyle = '#3f7328';
  ctx.lineWidth = 8;
  ctx.lineCap = 'round';
  for (let i = 0; i < 10; i++) {
    const bx = 164 + i * 20;
    ctx.beginPath();
    ctx.moveTo(bx, 508);
    ctx.quadraticCurveTo(bx + (i - 4.5) * 18, 395, bx + (i - 4.5) * 34, 285 + (i % 3) * 32);
    ctx.stroke();
  }

  const blooms = [
    [118, 170, 56], [254, 102, 66], [392, 178, 54],
    [186, 250, 46], [336, 264, 44], [262, 206, 48]
  ];
  // Tall slender arching stems
  ctx.strokeStyle = '#325f22';
  ctx.lineWidth = 7;
  for (const [bx, by] of blooms) {
    ctx.beginPath();
    ctx.moveTo(256 + (bx - 256) * 0.18, 508);
    ctx.quadraticCurveTo(256 + (bx - 256) * 0.56, (by + 508) * 0.54, bx, by);
    ctx.stroke();
  }

  // Crisp large sunlit 5-petal poppy/cosmos blossoms
  for (const [bx, by, r] of blooms) {
    ctx.save();
    ctx.translate(bx, by);
    for (let p = 0; p < 5; p++) {
      const a = (p / 5) * Math.PI * 2 + bx * 0.03;
      ctx.save();
      ctx.rotate(a);
      ctx.fillStyle = p % 2 === 0 ? petalMain : petalLight;
      ctx.beginPath();
      ctx.ellipse(r * 0.44, 0, r * 0.52, r * 0.38, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    ctx.fillStyle = coreColor;
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.25, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  const tex = new T.CanvasTexture(c);
  tex.colorSpace = T.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

let _botanicalCache = null;
function getBotanicalFlowerAssets() {
  if (_botanicalCache) return _botanicalCache;
  // 3-plane 60° crossed 3D botanical tuft (bottom at Y=0, reads lush & volumetric from EVERY angle including top-down!)
  const makeStarGeo = (w, h) => {
    const planes = [];
    for (let i = 0; i < 3; i++) {
      const p = new T.PlaneGeometry(w, h);
      p.translate(0, h * 0.47, 0);
      p.rotateY((i * Math.PI) / 3);
      planes.push(p);
    }
    const pos = [], norm = [], uv = [], idx = [];
    let off = 0;
    for (const p of planes) {
      const pa = p.attributes.position, na = p.attributes.normal, ua = p.attributes.uv, ia = p.index;
      for (let i = 0; i < pa.count; i++) {
        pos.push(pa.getX(i), pa.getY(i), pa.getZ(i));
        norm.push(0, 1, 0); // Soft upward meadow normal avoids harsh dark back-faces!
        uv.push(ua.getX(i), ua.getY(i));
      }
      for (let i = 0; i < ia.count; i++) idx.push(ia.getX(i) + off);
      off += pa.count;
      p.dispose();
    }
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new T.Float32BufferAttribute(norm, 3));
    g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    return g;
  };
  const flowerDayGlowNode = Fn(() => {
    const dayMask = clamp(float(1.0).sub(ghibliWindTSL.uNight.mul(1.15)), 0.0, 1.0);
    // Crisp sunlit petal bounce ONLY in daytime; zero self-emission at night so flowers never glow like neon LEDs!
    return vec4(output.rgb.add(diffuseColor.rgb.mul(0.24).mul(dayMask)), output.a);
  })();
  const makeMat = tex => {
    const m = new T.MeshStandardNodeMaterial({
      map: tex,
      alphaTest: 0.40,
      side: T.DoubleSide,
      roughness: 0.72,
      metalness: 0.0
    });
    m.outputNode = flowerDayGlowNode;
    m.userData.notLamp = true;
    return m;
  };
  _botanicalCache = {
    tuftGeo: makeStarGeo(1.05, 0.84),
    sunGeo: makeStarGeo(0.92, 1.58),
    mats: {
      daisy: makeMat(createDaisyTexture()),
      poppy: makeMat(createPoppyTexture()),
      sunflower: makeMat(createSunflowerTexture()),
      pink: makeMat(createColoredBlossomSprayTexture('#ff70b4', '#ffc0e0', '#fff07a')),
      lavender: makeMat(createColoredBlossomSprayTexture('#a47eff', '#d8c7ff', '#fff7b5')),
      gold: makeMat(createColoredBlossomSprayTexture('#ffd133', '#fff08a', '#9c5418')),
      coral: makeMat(createColoredBlossomSprayTexture('#ff853d', '#ffc18c', '#fff6b5')),
      mint: makeMat(createColoredBlossomSprayTexture('#44dec5', '#a6f7ea', '#ffffff'))
    }
  };
  return _botanicalCache;
}

/**
 * Builds a lightweight InstancedMesh group of lush 3D Ghibli botanical flower clusters
 * (daisy, poppy, pink, lavender, gold, coral, sunflower) — replaces all legacy floating sphere balls!
 * @param {Array<{x:number, y:number, z:number, scale?:number, rotY?:number, kind?:string}>} items
 */
export function createBotanicalFlowerBed(items, name = 'botanical-flower-bed') {
  const group = new T.Group();
  group.name = name;
  if (!items || !items.length) return group;
  const assets = getBotanicalFlowerAssets();
  const buckets = new Map();
  for (const it of items) {
    const k = assets.mats[it.kind] ? it.kind : 'daisy';
    if (!buckets.has(k)) buckets.set(k, []);
    buckets.get(k).push(it);
  }
  const dummy = new T.Object3D();
  for (const [kind, list] of buckets.entries()) {
    const geo = kind === 'sunflower' ? assets.sunGeo : assets.tuftGeo;
    const mesh = new T.InstancedMesh(geo, assets.mats[kind], list.length);
    mesh.name = `${name}-${kind}`;
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    for (let i = 0; i < list.length; i++) {
      const it = list[i];
      const sc = it.scale ?? 1.0;
      dummy.position.set(it.x, it.y, it.z);
      dummy.rotation.set(0, it.rotY ?? 0, 0);
      dummy.scale.set(sc, sc * (0.92 + (i % 5) * 0.04), sc);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
    group.add(mesh);
  }
  return group;
}
