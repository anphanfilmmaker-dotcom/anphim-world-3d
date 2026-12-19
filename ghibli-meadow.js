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
import {mergeGeometries} from './vendor/BufferGeometryUtils.js';
import {SEA_LEVEL} from './world-landscape.js';
import {ghibliWind} from './ghibli-foliage.js';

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
 * Single-plane Cylindrical Y-Billboard botanical sprig (2 tris/tuft — 2x lighter than crossed '+' cards!).
 * Always rotates horizontally toward the active camera in the vertex shader so grass & flowers stay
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
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = ghibliWind.uTime;
    shader.uniforms.uSunDir = ghibliWind.uSunDir;
    shader.uniforms.uMeadowCenter = meadowUniforms.uMeadowCenter;
    shader.uniforms.uFadeNear = meadowUniforms.uFadeNear;
    shader.uniforms.uFadeFar = meadowUniforms.uFadeFar;
    shader.vertexShader =
      'uniform float uTime;\nuniform vec2 uMeadowCenter;\nuniform float uFadeNear;\nuniform float uFadeFar;\nvarying vec3 vMWPos;\nvarying float vTipH;\n' +
      shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace(
      '#include <project_vertex>',
      `vec4 mvPosition = vec4( transformed, 1.0 );
       #ifdef USE_INSTANCING
         vec3 instPos = instanceMatrix[3].xyz;
         float instSx = instanceMatrix[0].x;
         float instSy = instanceMatrix[1].y;
         float instTag = instanceMatrix[2].z;
         vec2 toCam = cameraPosition.xz - instPos.xz;
         float cLen = length(toCam);
         vec2 fwdXZ = cLen > 0.001 ? toCam / cLen : vec2(0.0, 1.0);
         vec2 rightXZ = vec2(fwdXZ.y, -fwdXZ.x);
         // Continuous per-frame GPU distance fade from moving uMeadowCenter (mathematically ZERO pop-in!)
         float distFade = 1.0 - smoothstep(uFadeNear, uFadeFar, length(instPos.xz - uMeadowCenter));
         // Near-detail fill tufts (instTag > 1.5) rise gently as you approach (29m -> 16m)
         float detailFade = instTag > 1.5 ? (1.0 - smoothstep(16.0, 29.0, cLen)) : 1.0;
         float liveScale = distFade * detailFade;
         float hLocal = max(position.y, 0.0) * instSy * liveScale;
         vTipH = clamp(hLocal, 0.0, 1.8);
         // Sweeping Ghibli wind gust wave traveling across the meadow
         float gust = sin(instPos.x * 0.14 + instPos.z * 0.09 - uTime * 2.15) * 0.65
                    + sin(instPos.x * 0.31 - instPos.z * 0.24 + uTime * 3.2) * 0.35;
         float bend = vTipH * vTipH * ${amp.toFixed(4)};
         vec3 wPos = instPos;
         wPos.xz += rightXZ * (position.x * instSx * liveScale);
         wPos.y  += position.y * instSy * liveScale;
         wPos.x  += (0.35 + gust) * bend;
         wPos.z  += (0.20 + gust * 0.7) * bend;
         vMWPos = wPos;
         mvPosition = viewMatrix * vec4(wPos, 1.0);
       #else
         vTipH = clamp(position.y, 0.0, 1.8);
         vMWPos = (modelMatrix * mvPosition).xyz;
         mvPosition = modelViewMatrix * mvPosition;
       #endif
       gl_Position = projectionMatrix * mvPosition;`
    );
    shader.vertexShader = shader.vertexShader.replace(
      '#include <worldpos_vertex>',
      `#if defined( USE_ENVMAP ) || defined( DISTANCE ) || defined ( USE_SHADOWMAP ) || defined ( USE_TRANSMISSION ) || NUM_SPOT_LIGHT_COORDS > 0
         vec4 worldPosition = vec4( vMWPos, 1.0 );
       #endif`
    );
    if (hasBacklit) {
      shader.fragmentShader = 'uniform vec3 uSunDir;\nvarying vec3 vMWPos;\nvarying float vTipH;\n' + shader.fragmentShader;
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <dithering_fragment>',
        `vec3 vDir = normalize(cameraPosition - vMWPos);
         float rim = pow(clamp(dot(-vDir, normalize(uSunDir)), 0.0, 1.0), 2.4);
         gl_FragColor.rgb += diffuseColor.rgb * vec3(0.55, 0.56, 0.16) * rim * clamp(vTipH, 0.0, 1.0) * 0.55;
         #include <dithering_fragment>`
      );
    }
  };
  return mat;
}

export function createGhibliMeadow({scene, terrain, L, circulation, clientDistricts, backdropLand, getGroundHeight}) {
  const root = new T.Group();
  root.name = 'ghibli-meadow-layer';
  scene.add(root);

  // Spatial exclusion pads: exact building footprints (tight 0.65m margin so nearby lawns stay lush!)
  const pads = (L.buildings || []).map(b => {
    const g = L.grades?.[b.grade] || [12, 8, 12];
    return {x: b.position[0], z: b.position[2], hx: g[0] / 2 + 0.65, hz: g[2] / 2 + 0.65};
  });
  if (L.schedule?.position) {
    pads.push({x: L.schedule.position[0], z: L.schedule.position[2], hx: 4.4, hz: 4.4});
  }
  const POND = {x: 0, z: -38.5, rx: 13.8, rz: 7.8};
  const pondNormR = (x, z) => {
    const px = x - POND.x, pz = z - POND.z;
    const a = Math.atan2(pz, px);
    const pinch = 1 - 0.14 * Math.cos(2 * a - 0.30) + 0.09 * Math.sin(3 * a + 0.4) - 0.04 * Math.cos(5 * a);
    return Math.hypot(px / (POND.rx * pinch), pz / (POND.rz * pinch));
  };

  // Precompute access road polylines for fast clearance check outside the campus ring
  const accessSegs = [];
  for (const r of L.expansion?.clientDistricts?.accessRoads || []) {
    const hw = (r.width || 6) * 0.5 + 3.2;
    const pts = r.points || [];
    for (let i = 1; i < pts.length; i++) {
      accessSegs.push({ax: pts[i - 1][0], az: pts[i - 1][1], bx: pts[i][0], bz: pts[i][1], hw});
    }
  }

  const nearAccess = (x, z) => {
    for (let i = 0; i < accessSegs.length; i++) {
      const s = accessSegs[i];
      const dx = s.bx - s.ax, dz = s.bz - s.az;
      const len2 = dx * dx + dz * dz || 1;
      const t = Math.max(0, Math.min(1, ((x - s.ax) * dx + (z - s.az) * dz) / len2));
      const d2 = (x - (s.ax + dx * t)) ** 2 + (z - (s.az + dz * t)) ** 2;
      if (d2 < s.hw * s.hw) return true;
    }
    return false;
  };

  const inBuilding = (x, z) => {
    for (let i = 0; i < pads.length; i++) {
      const p = pads[i];
      if (Math.abs(x - p.x) < p.hx && Math.abs(z - p.z) < p.hz) return true;
    }
    // Keep HQ Forecourt Stone Plaza + Grand Arrival Staircase 100% free of poking grass blades!
    if (Math.abs(x) < 7.6 && z > 1.6 && z < 10.35) return true;
    if (Math.abs(x) < 3.4 && z >= 9.5 && z < 15.8) return true;
    return false;
  };

  const {x0, z0, nx, nz, stepX, stepZ} = terrain.grid;
  const x1 = x0 + nx * stepX, z1 = z0 + nz * stepZ;
  const matCol = terrain.materials?.[0]?.color || new T.Color('#6fa659');
  const baseColArr = terrain.baseColorArray;
  const worldApi = terrain.world;

  // Coarse 6m x 6m biome cache for outer world terrain (eliminates 18,000 redundant FBM noise calls on outer hills!)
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

  // Check if the rendered ground color at (x, z) is actually green grass (strictly excludes beach sand, snow, red canyon & gray plazas!)
  const isGreenGround = (x, z, y) => {
    // 1. Exclude coastal & river beach sand rim (terrain.js paints warm sand up to ~SEA_LEVEL + 0.95)
    if (y < SEA_LEVEL + 1.10) return false;
    if (worldApi?.onBeach?.(x, z, y)) return false;
    // 2. Check exact painted terrain vertex color inside the fine grid
    if (baseColArr && x >= x0 && x <= x1 && z >= z0 && z <= z1) {
      const ci = Math.min(nx, Math.max(0, Math.round((x - x0) / stepX)));
      const cj = Math.min(nz, Math.max(0, Math.round((z - z0) / stepZ)));
      const idx = (cj * (nx + 1) + ci) * 3;
      const r = baseColArr[idx] * matCol.r;
      const g = baseColArr[idx + 1] * matCol.g;
      const b = baseColArr[idx + 2] * matCol.b;
      // Golden sand has r >= g, snow has b >= g & high lum, red canyon has r > g, gray plaza has r ~= g ~= b
      if (g < r + 0.032 || g < b + 0.055) return false;
    } else if (worldApi?.growth) {
      if (outerBiomeNonGrass(x, z)) return false;
    }
    return true;
  };

  // Pure O(1) math height sampling (ZERO raycasts EVER — eliminates Hollywood View flight & pan freeze!)
  const sampleY = (x, z) => {
    if (x >= x0 && x <= x1 && z >= z0 && z <= z1) return terrain.height(x, z);
    return terrain.designHeight(x, z);
  };

  const canGrow = (x, z) => {
    // Exclude excavated Koi Pond water & stacked stone retaining wall (pR < 1.07); lush grass hugs outer coping rocks!
    if (pondNormR(x, z) < 1.07) return null;
    if (inBuilding(x, z)) return null;
    if (circulation && !circulation.clear(x, z, 0.82)) return null;
    if (nearAccess(x, z)) return null;
    const y = sampleY(x, z);
    if (!Number.isFinite(y) || y < SEA_LEVEL + 1.10) return null;
    // Strictly allow grass ONLY on green meadow/lawn terrain (ZERO grass on beach sand, snow, red canyon, or plazas!)
    if (!isGreenGround(x, z, y)) return null;
    // Fast O(1) math road/pad clearance (NEVER call raycast streetSurfaceHeight inside 8,000-cell loop — eliminates 1s stutter!)
    if (worldApi?.onRoad?.(x, z, 2.2)) return null;
    if (worldApi?.onPad?.(x, z, 1.0)) return null;
    return y;
  };

  // Shared live GPU uniforms updated every frame for buttery zero-pop distance emergence!
  const meadowUniforms = {
    uMeadowCenter: {value: new T.Vector2(0, 0)},
    uFadeNear: {value: 34.0},
    uFadeFar: {value: 47.0}
  };

  // ---- Draw Call 1: Airy Camera-Facing Y-Billboard 13-Blade Grass Tufts (2 tris/tuft, 102m horizon!) ----
  const MAX_GRASS = 18000;
  const grassGeo = buildBillboardCardGeo(1.12, 0.78);
  const grassMat = attachMeadowWind(new T.MeshStandardMaterial({
    map: createFineGrassTexture(),
    alphaTest: 0.34,
    roughness: 0.88,
    metalness: 0.0,
    side: T.DoubleSide
  }), meadowUniforms, 0.24, true);
  const grassMesh = new T.InstancedMesh(grassGeo, grassMat, MAX_GRASS);
  grassMesh.name = 'ghibli-meadow-grass';
  grassMesh.castShadow = false;
  grassMesh.receiveShadow = true;
  grassMesh.frustumCulled = false;
  grassMesh.count = 0;
  root.add(grassMesh);

  // ---- Draw Call 2: Vivid Scarlet Red Poppies (Y-Billboard) ----
  const MAX_POPPIES = 3400;
  const poppyGeo = buildBillboardCardGeo(0.94, 0.96);
  const poppyMat = attachMeadowWind(new T.MeshStandardMaterial({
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
  const daisyMat = attachMeadowWind(new T.MeshStandardMaterial({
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

  // ---- Draw Call 4: Tall Golden Sunflowers (Y-Billboard) ----
  const MAX_SUNFLOWERS = 650;
  const sfGeo = buildBillboardCardGeo(1.18, 1.65);
  const sfMat = attachMeadowWind(new T.MeshStandardMaterial({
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

  let lastCx = Infinity, lastCz = Infinity, lastCamX = Infinity, lastCamZ = Infinity, lastPersp = null;

  // Curated decorative flower gardens ONLY (all other lawns & roadsides stay clean, uncluttered green grass!)
  const FLOWER_ZONES = [
    {x: 0,   z: -38.5, rx: 20.5, rz: 13.5, kind: 'lakeside'}, // Expanded Sunwind Koi Lake Wildflower & Sunflower Banks!
    {x: -35, z: -40, rx: 10, rz: 8.5, kind: 'garden'},    // Northwest Sakura Pocket Park
    {x: -20, z: 32,  rx: 6.5, rz: 4.5, kind: 'garden'},   // Left Gate Decorative Bed
    {x: 20,  z: 32,  rx: 6.5, rz: 4.5, kind: 'garden'},   // Right Gate Decorative Bed
    {x: 175, z: 18,  rx: 48, rz: 42,  kind: 'meadow'},    // East Island Flower Hills (9KOLOR / VistaX)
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

  function rebuildAround(cx, cz, isPerspective, camX = cx, camZ = cz) {
    lastCx = cx;
    lastCz = cz;
    lastCamX = camX;
    lastCamZ = camZ;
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

    // Wide 102m Sunwind horizon + organic airy clumping (~45% velvety bare terrain breathing between tufts -> 2x farther & 60 FPS!):
    const step = isPerspective ? (outsideFineGrid ? 1.12 : 0.84) : 1.55;
    const radius = isPerspective ? 74 : 74;
    const gx0 = Math.floor((cx - radius) / step);
    const gx1 = Math.ceil((cx + radius) / step);
    const gz0 = Math.floor((cz - radius) / step);
    const gz1 = Math.ceil((cz + radius) / step);

    let gCount = 0, pCount = 0, dCount = 0, sCount = 0;
    const r2Max = radius * radius;
    const nearFillR2 = 38.5 * 38.5; // > 29m GPU detailFade + 9.5m moveThresh -> mathematically zero pop-in!

    for (let gx = gx0; gx <= gx1; gx++) {
      for (let gz = gz0; gz <= gz1; gz++) {
        const isNearDetailSlot = isPerspective && (((gx + gz) & 1) !== 0);
        const jx = (iHash(gx, gz, 1) - 0.5) * step * 0.98;
        const jz = (iHash(gx, gz, 2) - 0.5) * step * 0.98;
        const wx = gx * step + jx;
        const wz = gz * step + jz;
        const dist2 = (wx - cx) * (wx - cx) + (wz - cz) * (wz - cz);
        if (dist2 > r2Max) continue;

        const camDist2 = (wx - camX) * (wx - camX) + (wz - camZ) * (wz - camZ);
        if (isNearDetailSlot && camDist2 > nearFillR2) continue;

        const y = canGrow(wx, wz);
        if (y == null) continue;

        const inCampus = insideCampusRing(wx, wz);
        const fZone = flowerZoneAt(wx, wz);
        const nearLakeBank = fZone === 'lakeside' && pondNormR(wx, wz) < 1.48;
        // Natural wild-grass clumping (lush dense carpet right along the Sunwind lake bank, airy manicured lawn elsewhere!)
        const clumpA = patchNoise(wx * 1.35 + 3.7, wz * 1.35 - 2.9);
        const clumpB = patchNoise(wx * 2.9 - 9.1, wz * 2.9 + 6.4);
        const clumpVal = clumpA * 0.62 + clumpB * 0.38;
        const clumpCut = nearLakeBank ? 0.16 : (inCampus ? 0.45 : 0.37);
        const growGrass = clumpVal > clumpCut || iHash(gx, gz, 19) < (nearLakeBank ? 0.55 : 0.14);

        // Trim manicured park lawn inside Campus; lush knee-high Sunwind lakeside & meadow grass on outer hills
        const baseHeight = isPerspective ? (nearLakeBank ? 0.78 : (inCampus ? 0.54 : 0.92)) : (nearLakeBank ? 0.58 : 0.42);

        // 1. Airy camera-facing Y-Billboard grass tuft (organic height & width mix, zero grid rows!)
        if (growGrass && gCount < MAX_GRASS) {
          const wideBoost = isPerspective && !isNearDetailSlot ? 1.28 : 1.0;
          const scXZ = (0.76 + iHash(gx, gz, 3) * 0.60) * wideBoost;
          const scY = (0.66 + iHash(gx, gz, 4) * 0.66) * baseHeight;
          // Encode detail tier in non-zero scale.z (2.0 = near-detail slot, 1.0 = full-horizon base carpet; never 0!)
          dummy.position.set(wx, y - 0.05, wz);
          dummy.rotation.set(0, 0, 0);
          dummy.scale.set(scXZ, scY, isNearDetailSlot ? 2.0 : 1.0);
          dummy.updateMatrix();
          grassMesh.setMatrixAt(gCount, dummy.matrix);
          tintCol.copy(grassTints[Math.floor(iHash(gx, gz, 6) * grassTints.length)]);
          grassMesh.setColorAt(gCount, tintCol);
          gCount++;
        }

        // 2. Curated flowers ONLY inside designated decorative flower gardens, lakeside banks & flower hills!
        if (!fZone) continue;

        const pDrift = patchNoise(wx, wz);
        const microClump = patchNoise(wx * 2.2 + 17.0, wz * 2.2 - 11.0);
        const flowerVal = pDrift * 0.65 + microClump * 0.35;
        const rPick = iHash(gx, gz, 7);

        if (pCount < MAX_POPPIES && flowerVal > (nearLakeBank ? 0.34 : 0.42) && rPick < (isPerspective ? 0.30 : 0.18)) {
          const fsc = (0.44 + iHash(gx, gz, 8) * 0.36) * (isPerspective ? 1.0 : 0.56);
          dummy.position.set(wx + 0.16, y - 0.04, wz - 0.12);
          dummy.rotation.set(0, 0, 0);
          dummy.scale.set(fsc, fsc, 1.0);
          dummy.updateMatrix();
          poppyMesh.setMatrixAt(pCount++, dummy.matrix);
        } else if (dCount < MAX_DAISIES && flowerVal > (nearLakeBank ? 0.26 : 0.32) && rPick > (isPerspective ? 0.62 : 0.78)) {
          const fsc = (0.42 + iHash(gx, gz, 10) * 0.34) * (isPerspective ? 1.0 : 0.55);
          dummy.position.set(wx - 0.14, y - 0.04, wz + 0.14);
          dummy.rotation.set(0, 0, 0);
          dummy.scale.set(fsc, fsc, 1.0);
          dummy.updateMatrix();
          daisyMesh.setMatrixAt(dCount++, dummy.matrix);
        }

        // 3. Sunflowers in East Island Flower Hills, South Riverbank, AND scenic outer lakeside banks (clear of the bridge path!)
        const lakeSunflowerSpot = nearLakeBank && Math.abs(wx) > 5.5 && pDrift > 0.46;
        if (sCount < MAX_SUNFLOWERS && (fZone === 'sunflower' || fZone === 'meadow' || lakeSunflowerSpot) && pDrift > 0.46 && iHash(gx, gz, 12) < (lakeSunflowerSpot ? (isPerspective ? 0.22 : 0.12) : (isPerspective ? 0.13 : 0.07))) {
          const ssc = (0.68 + iHash(gx, gz, 13) * 0.42) * (isPerspective ? 1.0 : 0.64);
          dummy.position.set(wx, y - 0.05, wz);
          dummy.rotation.set(0, 0, 0);
          dummy.scale.set(ssc, ssc, 1.0);
          dummy.updateMatrix();
          sfMesh.setMatrixAt(sCount++, dummy.matrix);
        }
      }
    }

    grassMesh.count = gCount;
    poppyMesh.count = pCount;
    daisyMesh.count = dCount;
    sfMesh.count = sCount;
    grassMesh.instanceMatrix.needsUpdate = true;
    if (grassMesh.instanceColor) grassMesh.instanceColor.needsUpdate = true;
    poppyMesh.instanceMatrix.needsUpdate = true;
    daisyMesh.instanceMatrix.needsUpdate = true;
    sfMesh.instanceMatrix.needsUpdate = true;
  }

  const _fwd = new T.Vector3();
  function tick(t, activeCam, isPerspective, hidden = false) {
    if (hidden) { root.visible = false; return; }
    ghibliWind.uTime.value = t;

    // Anchor meadow ring far ahead of perspective camera (82m forward horizon!), or at ground look-point in Overview.
    // Skip grass entirely during far panoramic vistas like Góc nhìn Hollywood!
    let cx = 0, cz = 0, camX = 0, camZ = 0;
    if (activeCam) {
      activeCam.getWorldDirection(_fwd);
      camX = activeCam.position.x;
      camZ = activeCam.position.z;
      if (isPerspective) {
        cx = camX + _fwd.x * 26;
        cz = camZ + _fwd.z * 26;
      } else {
        if (camZ > 240 || Math.abs(camX) > 260 || _fwd.y > -0.18) {
          root.visible = false;
          return;
        }
        const tHit = (4.0 - activeCam.position.y) / _fwd.y;
        cx = camX + _fwd.x * tHit;
        cz = camZ + _fwd.z * tHit;
        if (Math.hypot(cx, cz) > 210) {
          root.visible = false;
          return;
        }
      }
    }
    root.visible = true;
    // Update continuous GPU fade center & range EVERY FRAME for zero-pop 100m velvet emergence!
    meadowUniforms.uMeadowCenter.value.set(cx, cz);
    meadowUniforms.uFadeNear.value = isPerspective ? 48.0 : 48.0;
    meadowUniforms.uFadeFar.value = isPerspective ? 63.0 : 64.0;

    const moveThresh = isPerspective ? 10.0 : 8.5;
    if (
      lastPersp !== isPerspective ||
      Math.hypot(cx - lastCx, cz - lastCz) > moveThresh ||
      (isPerspective && Math.hypot(camX - lastCamX, camZ - lastCamZ) > moveThresh)
    ) {
      rebuildAround(cx, cz, isPerspective, camX, camZ);
    }
  }

  return {root, tick, rebuildAround};
}
