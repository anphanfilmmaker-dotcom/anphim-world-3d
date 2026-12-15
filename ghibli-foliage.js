/**
 * ghibli-foliage.js (Sunwind Botanical Edition)
 * Real-scale curved multi-branch trees & airy sunlit leaf sprays matching Sunwind reference:
 * - Curved fluted trunks & 6-8 upward-sweeping limbs (CatmullRomCurve3 TubeGeometry) visible through foliage
 * - Airy 512x512 painted botanical leaf-twig clusters (pointed lance leaves with sky-peeking gaps, never opaque blobs!)
 * - Real-world proportions relative to a 1.75m person & campus buildings
 * - Includes broad-leaf ('lush'/'oak'), weeping ('willow'), tall slender 'poplar', 'pine', 'blossom', 'golden', 'bush'
 */
import * as T from 'three';
import {mergeGeometries} from './vendor/BufferGeometryUtils.js';

export const ghibliWind = {
  uTime: {value: 0},
  uSunDir: {value: new T.Vector3(-0.42, 0.78, 0.46).normalize()}
};

const hash = n => {
  let x = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b);
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35);
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
};

let _leafTex = null;
let _pineTex = null;
let _snowPineTex = null;
let _palmTex = null;
let _leafMat = null;
let _pineMat = null;
let _snowPineMat = null;
let _palmMat = null;
let _barkMat = null;

/**
 * 512x512 AIRY botanical twig & pointed leaf spray texture (45% open sky gaps!).
 * Individual lance-shaped leaves radiate off fine dark twigs so sky & branches peek naturally through the crown.
 */
export function getLeafClusterTexture() {
  if (_leafTex) return _leafTex;
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, 512, 512);

  // Fine branching woody twigs inside the leaf spray
  const twigs = [
    [256, 460, 240, 290, 256, 85],
    [248, 330, 175, 255, 92, 195],
    [258, 315, 338, 245, 422, 185],
    [245, 225, 165, 165, 115, 105],
    [260, 215, 345, 155, 405, 98],
    [250, 395, 165, 360, 108, 318],
    [262, 385, 345, 355, 408, 310]
  ];
  ctx.strokeStyle = '#5a422c';
  ctx.lineWidth = 4.5;
  ctx.lineCap = 'round';
  for (const [x0, y0, cx, cy, x1, y1] of twigs) {
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.quadraticCurveTo(cx, cy, x1, y1);
    ctx.stroke();
  }

  const drawPointedLeaf = (x, y, len, wid, rot, fill) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot);
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.bezierCurveTo(len * 0.28, -wid, len * 0.72, -wid * 0.72, len, 0);
    ctx.bezierCurveTo(len * 0.72, wid * 0.72, len * 0.28, wid, 0, 0);
    ctx.closePath();
    ctx.fill();
    // Crisp sunlit mid-rib
    ctx.strokeStyle = 'rgba(255,255,220,0.22)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(len * 0.08, 0);
    ctx.lineTo(len * 0.82, 0);
    ctx.stroke();
    ctx.restore();
  };

  // Scatter crisp pointed leaves along each twig with generous airy negative space between clusters
  const shades = ['#8aa36b', '#a8bf84', '#c5d89e', '#dceab7', '#eef6cf'];
  let seed = 10;
  for (const [x0, y0, cx, cy, x1, y1] of twigs) {
    const steps = 11;
    for (let s = 1; s <= steps; s++) {
      seed++;
      const t = s / steps;
      const mt = 1 - t;
      const px = mt * mt * x0 + 2 * mt * t * cx + t * t * x1;
      const py = mt * mt * y0 + 2 * mt * t * cy + t * t * y1;
      const dx = 2 * mt * (cx - x0) + 2 * t * (x1 - cx);
      const dy = 2 * mt * (cy - y0) + 2 * t * (y1 - cy);
      const baseAng = Math.atan2(dy, dx);
      for (const side of [-1, 1]) {
        if (hash(seed * 17 + side * 7) < 0.20) continue; // preserve airy gaps!
        const ang = baseAng + side * (0.45 + hash(seed * 23 + side) * 0.65);
        const len = 34 + hash(seed * 29 + side) * 26;
        const wid = 10 + hash(seed * 31 + side) * 7;
        const shadeIdx = Math.min(shades.length - 1, Math.floor((1 - py / 512) * 3.4 + hash(seed * 37) * 1.8));
        drawPointedLeaf(px, py, len, wid, ang, shades[shadeIdx]);
      }
    }
    // Terminal tip leaf at twig end
    const endAng = Math.atan2(y1 - cy, x1 - cx);
    drawPointedLeaf(x1, y1, 44, 14, endAng, '#eef6cf');
  }

  _leafTex = new T.CanvasTexture(c);
  _leafTex.colorSpace = T.SRGBColorSpace;
  _leafTex.anisotropy = 4;
  _leafTex.needsUpdate = true;
  return _leafTex;
}

/** 512x512 airy botanical pine-needle branch spray (crisp needles with sky gaps). */
export function getPineBoughTexture() {
  if (_pineTex) return _pineTex;
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, 512, 512);

  const drawSpray = (cx, cy, radius, count, col, width) => {
    ctx.strokeStyle = col;
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + (hash(i * 17 + cx) - 0.5) * 0.18;
      if (hash(i * 31 + cy) < 0.16) continue;
      const len = radius * (0.62 + hash(i * 23 + cy) * 0.42);
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * 10, cy + Math.sin(a) * 10);
      ctx.lineTo(cx + Math.cos(a) * len, cy + Math.sin(a) * len);
      ctx.stroke();
    }
  };

  const hubs = [
    [256, 256, 140], [162, 224, 108], [350, 224, 108],
    [192, 332, 105], [322, 332, 105], [256, 152, 105]
  ];
  // Bright sunlit evergreen pine needles (lush & crisp, never dark/black!)
  for (const [hx, hy, hr] of hubs) drawSpray(hx, hy, hr, 30, '#84b876', 6.5);
  for (const [hx, hy, hr] of hubs) drawSpray(hx, hy - 6, hr * 0.88, 24, '#b5da9f', 4.5);
  for (const [hx, hy, hr] of hubs) drawSpray(hx, hy - 12, hr * 0.76, 18, '#e3f4cb', 3.0);

  _pineTex = new T.CanvasTexture(c);
  _pineTex.colorSpace = T.SRGBColorSpace;
  _pineTex.anisotropy = 4;
  _pineTex.needsUpdate = true;
  return _pineTex;
}

/** 512x512 snow-laden alpine pine bough spray (thick white snow pillows blanketing ~70% of emerald needles). */
export function getSnowPineBoughTexture() {
  if (_snowPineTex) return _snowPineTex;
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, 512, 512);

  const drawSpray = (cx, cy, radius, count, col, width) => {
    ctx.strokeStyle = col;
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + (hash(i * 19 + cx) - 0.5) * 0.16;
      if (hash(i * 37 + cy) < 0.14) continue;
      const len = radius * (0.64 + hash(i * 23 + cy) * 0.40);
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * 8, cy + Math.sin(a) * 8);
      ctx.lineTo(cx + Math.cos(a) * len, cy + Math.sin(a) * len);
      ctx.stroke();
    }
  };

  const hubs = [
    [256, 256, 142], [162, 224, 110], [350, 224, 110],
    [192, 332, 108], [322, 332, 108], [256, 152, 108]
  ];
  // Deep frosted pine needles peeking around the underside edges
  for (const [hx, hy, hr] of hubs) drawSpray(hx, hy + 10, hr, 28, '#588a68', 6.5);
  for (const [hx, hy, hr] of hubs) drawSpray(hx, hy + 4, hr * 0.90, 22, '#9ec4b8', 5.0);
  // Heavy alpine snow blanket over 65–75% of the boughs (cool shadow blue-white -> crisp sunlit white)
  for (const [hx, hy, hr] of hubs) drawSpray(hx, hy - 2, hr * 0.88, 26, '#d8ebf7', 9.0);
  for (const [hx, hy, hr] of hubs) {
    ctx.fillStyle = '#e6f2fa';
    ctx.beginPath();
    ctx.arc(hx, hy - 4, hr * 0.50, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(hx - 6, hy - 12, hr * 0.36, 0, Math.PI * 2);
    ctx.fill();
  }
  for (const [hx, hy, hr] of hubs) drawSpray(hx, hy - 10, hr * 0.78, 22, '#ffffff', 6.5);

  _snowPineTex = new T.CanvasTexture(c);
  _snowPineTex.colorSpace = T.SRGBColorSpace;
  _snowPineTex.anisotropy = 4;
  _snowPineTex.needsUpdate = true;
  return _snowPineTex;
}

/** 512x512 lush tropical pinnate palm frond texture (curved central stem + 36 individual feathered leaflets). */
export function getPalmFrondTexture() {
  if (_palmTex) return _palmTex;
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, 512, 512);

  // Tapered warm lime-green central frond spine (rachis) running vertically from bottom (y=504) to tip (y=16)
  const spineGrad = ctx.createLinearGradient(256, 504, 256, 16);
  spineGrad.addColorStop(0, '#6c9c38');
  spineGrad.addColorStop(0.5, '#8bc444');
  spineGrad.addColorStop(1, '#b5e363');
  ctx.strokeStyle = spineGrad;
  ctx.lineWidth = 10;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(256, 504);
  ctx.lineTo(256, 22);
  ctx.stroke();

  // Individual feathered pinnate palm leaflets fanning gracefully along both sides
  const pairs = 20;
  for (let i = 0; i < pairs; i++) {
    const t = i / (pairs - 1); // 0 = base near trunk, 1 = frond tip
    const y = 474 - t * 444;
    const env = Math.sin(Math.pow(t, 0.78) * Math.PI * 0.94 + 0.14);
    const len = 36 + env * 204;
    const sweepUp = 18 + t * 52;
    const droop = 16 + (1 - t) * 14;
    const wid = 7 + env * 7;

    for (const side of [-1, 1]) {
      const tipX = 256 + side * len;
      const tipY = y - sweepUp + droop * 0.6;
      const ctrlX = 256 + side * len * 0.56;
      const ctrlY = y - sweepUp * 0.92;
      const shade = i % 3 === 0 ? '#4d9b3b' : (i % 3 === 1 ? '#64b545' : '#7ec950');
      const tipCol = t > 0.65 ? '#a8de5e' : '#74c24a';
      const g = ctx.createLinearGradient(256, y, tipX, tipY);
      g.addColorStop(0, shade);
      g.addColorStop(1, tipCol);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(256, y + wid * 0.35);
      ctx.quadraticCurveTo(ctrlX, ctrlY - wid * 0.65, tipX, tipY);
      ctx.quadraticCurveTo(ctrlX, ctrlY + wid * 0.75, 256, y - wid * 0.35);
      ctx.closePath();
      ctx.fill();
    }
  }

  _palmTex = new T.CanvasTexture(c);
  _palmTex.colorSpace = T.SRGBColorSpace;
  _palmTex.anisotropy = 4;
  _palmTex.needsUpdate = true;
  return _palmTex;
}

function attachGhibliLeafShader(mat, swayStrength = 0.065) {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = ghibliWind.uTime;
    shader.uniforms.uSunDir = ghibliWind.uSunDir;
    shader.vertexShader = 'uniform float uTime;\nvarying vec3 vLeafWPos;\n' + shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
       float wPhase = position.x * 0.7 + position.z * 0.6 + position.y * 0.75;
       #ifdef USE_INSTANCING
         wPhase += instanceMatrix[3].x * 0.21 + instanceMatrix[3].z * 0.17;
       #endif
       float hMask = clamp((position.y - 1.2) * 0.30, 0.0, 1.2);
       float gust = sin(uTime * 1.65 + wPhase) + 0.45 * sin(uTime * 3.0 + wPhase * 1.6);
       transformed.x += gust * ${swayStrength.toFixed(4)} * hMask;
       transformed.z += cos(uTime * 1.35 + wPhase * 1.1) * ${(swayStrength * 0.65).toFixed(4)} * hMask;`
    );
    shader.vertexShader = shader.vertexShader.replace(
      '#include <worldpos_vertex>',
      '#include <worldpos_vertex>\n vLeafWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;'
    );
    shader.fragmentShader = 'uniform vec3 uSunDir;\nvarying vec3 vLeafWPos;\n' + shader.fragmentShader;
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <dithering_fragment>',
      `vec3 viewDirW = normalize(cameraPosition - vLeafWPos);
       float backLit = pow(clamp(dot(-viewDirW, normalize(uSunDir)), 0.0, 1.0), 2.8);
       gl_FragColor.rgb += diffuseColor.rgb * vec3(0.45, 0.48, 0.14) * backLit * 0.42;
       #include <dithering_fragment>`
    );
  };
  return mat;
}

export function getGhibliCanopyMaterial() {
  if (_leafMat) return _leafMat;
  _leafMat = attachGhibliLeafShader(new T.MeshStandardMaterial({
    map: getLeafClusterTexture(),
    alphaTest: 0.42,
    side: T.DoubleSide,
    vertexColors: true,
    roughness: 0.84,
    metalness: 0.0
  }), 0.062);
  return _leafMat;
}

export function getGhibliPineMaterial() {
  if (_pineMat) return _pineMat;
  _pineMat = attachGhibliLeafShader(new T.MeshStandardMaterial({
    map: getPineBoughTexture(),
    alphaTest: 0.38,
    side: T.DoubleSide,
    vertexColors: true,
    roughness: 0.84,
    metalness: 0.0
  }), 0.042);
  return _pineMat;
}

export function getGhibliSnowPineMaterial() {
  if (_snowPineMat) return _snowPineMat;
  _snowPineMat = attachGhibliLeafShader(new T.MeshStandardMaterial({
    map: getSnowPineBoughTexture(),
    alphaTest: 0.36,
    side: T.DoubleSide,
    vertexColors: true,
    roughness: 0.78,
    metalness: 0.0
  }), 0.032);
  return _snowPineMat;
}

export function getGhibliPalmMaterial() {
  if (_palmMat) return _palmMat;
  _palmMat = attachGhibliLeafShader(new T.MeshStandardMaterial({
    map: getPalmFrondTexture(),
    alphaTest: 0.36,
    side: T.DoubleSide,
    vertexColors: true,
    roughness: 0.76,
    metalness: 0.0
  }), 0.085);
  return _palmMat;
}

export function getGhibliBarkMaterial() {
  if (_barkMat) return _barkMat;
  _barkMat = new T.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.94,
    metalness: 0.0,
    flatShading: true
  });
  return _barkMat;
}

/** Builds a smoothly tapered curved branch/trunk tube along a CatmullRomCurve3 with fluted bark shading. */
function buildTaperedBranch(points, rBase, rTip, radialSegs, tubularSegs, hexBase, hexTip, flute = 0) {
  const curve = new T.CatmullRomCurve3(points.map(p => new T.Vector3(...p)));
  const frames = curve.computeFrenetFrames(tubularSegs, false);
  const pos = [], col = [], idx = [];
  const c0 = new T.Color(hexBase), c1 = new T.Color(hexTip), tmp = new T.Color();
  const pt = new T.Vector3(), nrm = new T.Vector3(), bin = new T.Vector3();

  for (let i = 0; i <= tubularSegs; i++) {
    const t = i / tubularSegs;
    curve.getPointAt(t, pt);
    // Subtle root flare right near ground (t < 0.14)
    const flare = t < 0.14 ? (1 - t / 0.14) * 0.42 : 0;
    const rad = T.MathUtils.lerp(rBase, rTip, t) * (1 + flare);
    nrm.copy(frames.normals[i]);
    bin.copy(frames.binormals[i]);
    tmp.lerpColors(c0, c1, t);

    for (let j = 0; j <= radialSegs; j++) {
      const a = (j / radialSegs) * Math.PI * 2;
      const groove = flute ? 1 + Math.sin(a * 5 + t * 2.0) * flute * (1 - t * 0.7) : 1;
      const ca = Math.cos(a) * rad * groove;
      const sa = Math.sin(a) * rad * groove;
      pos.push(
        pt.x + nrm.x * ca + bin.x * sa,
        pt.y + nrm.y * ca + bin.y * sa,
        pt.z + nrm.z * ca + bin.z * sa
      );
      const shade = 0.88 + 0.16 * (0.5 + 0.5 * Math.cos(a * 5));
      col.push(tmp.r * shade, tmp.g * shade, tmp.b * shade);
    }
  }
  const stride = radialSegs + 1;
  for (let i = 0; i < tubularSegs; i++) {
    for (let j = 0; j < radialSegs; j++) {
      const a = i * stride + j, b = a + stride, c = b + 1, d = a + 1;
      idx.push(a, b, d, b, c, d);
    }
  }
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new T.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  const ng = g.toNonIndexed();
  g.dispose();
  ng.computeVertexNormals();
  return ng;
}

/**
 * Builds a real-scale botanical Ghibli tree with:
 * - Curved fluted trunk + 6-8 upward-sweeping limbs (visible through airy foliage!)
 * - Airy sunlit olive-gold leaf sprays clustered at the branch tips (ZERO solid blobs!)
 * Returns { trunk: BufferGeometry | null, canopy: BufferGeometry, isPine: boolean }.
 */
export function createGhibliTreeParts(kind = 'lush', opts = {}) {
  const distant = !!opts?.distant;
  const isSnowPine = kind === 'snowpine';
  const isPine = kind === 'pine' || kind === 'conifer' || isSnowPine;
  const isPalm = kind === 'palm';
  const isPoplar = kind === 'poplar';
  const isBush = kind === 'bush';
  const isWillow = kind === 'willow';
  const isSakura = kind === 'blossom' || kind === 'sakura';
  const isGolden = kind === 'golden' || kind === 'autumn';

  const barkDark = isPalm ? 0x7c5f42 : isSakura ? 0x4b352c : isPine ? 0x4a3423 : 0x563c27;
  const barkMid  = isPalm ? 0x9e7d58 : isSakura ? 0x62463a : isPine ? 0x5d432e : 0x6b4d33;

  // ---- 1. Real-Scale Curved Multi-Branch Trunk (optimized low-poly geometry, ~3-8x fewer tris!) ----
  let trunkGeo = null;
  const branchTips = [];
  const palmCrown = [0.64, 4.18, 0.16];

  if (!isBush) {
    const tParts = [];
    if (isPalm) {
      // Gracefully curving coastal palm trunk + 4 coconuts under the crown
      tParts.push(buildTaperedBranch(
        [[0, 0, 0], [0.16, 1.35, 0.05], [0.44, 2.75, 0.12], palmCrown],
        0.20, 0.095, 6, 7, barkDark, barkMid, 0.04
      ));
      const nutCol = new T.Color(0x5d3d22);
      const greenNutCol = new T.Color(0x6b7a2e);
      for (let i = 0; i < 4; i++) {
        const na = (i / 4) * Math.PI * 2 + 0.4;
        const ng = new T.SphereGeometry(0.115, 6, 4).toNonIndexed();
        ng.scale(0.95, 1.12, 0.95);
        ng.translate(palmCrown[0] + Math.cos(na) * 0.14, palmCrown[1] - 0.16, palmCrown[2] + Math.sin(na) * 0.14);
        const nc = i % 2 === 0 ? nutCol : greenNutCol;
        const nCols = new Float32Array(ng.attributes.position.count * 3);
        for (let k = 0; k < ng.attributes.position.count; k++) {
          nCols[k * 3] = nc.r; nCols[k * 3 + 1] = nc.g; nCols[k * 3 + 2] = nc.b;
        }
        ng.setAttribute('color', new T.BufferAttribute(nCols, 3));
        ng.deleteAttribute('uv');
        tParts.push(ng);
      }
    } else if (isPine) {
      tParts.push(buildTaperedBranch(
        [[0, 0, 0], [0.04, 1.8, -0.03], [0, 4.5, 0]],
        0.15, 0.032, distant ? 4 : 5, distant ? 3 : 5, barkDark, barkMid, distant ? 0 : 0.07
      ));
    } else if (isPoplar) {
      // Tall slender Italian poplar (Sunwind Photo 3!)
      tParts.push(buildTaperedBranch([[0, 0, 0], [0.05, 2.2, 0.04], [-0.03, 4.4, -0.03], [0.02, 6.2, 0.02]], 0.16, 0.038, 5, 6, barkDark, barkMid, 0.08));
      for (let i = 0; i < 4; i++) {
        const a = i * 1.55;
        const y0 = 1.6 + i * 0.9;
        const r = 0.50 - i * 0.05;
        tParts.push(buildTaperedBranch([
          [0, y0, 0],
          [Math.cos(a) * r, y0 + 0.95, Math.sin(a) * r]
        ], 0.05, 0.018, 4, 2, barkDark, barkMid));
      }
    } else if (distant) {
      // Ultra-light LOD for thousands of distant world-landscape forest trees (~75 tris total vs 780 tris!)
      tParts.push(buildTaperedBranch([[0, 0, 0], [0.06, 1.6, 0.03], [0.02, 3.4, -0.02]], 0.18, 0.06, 4, 3, barkDark, barkMid, 0));
      const dLimbs = [[1.7, 0.3, 1.45, 1.35], [2.0, 2.4, 1.45, 1.35], [2.2, 4.5, 1.40, 1.40]];
      for (const [y0, ang, reach, rise] of dLimbs) {
        const ex = Math.cos(ang) * reach, ey = y0 + rise, ez = Math.sin(ang) * reach;
        tParts.push(buildTaperedBranch([[0, y0, 0], [ex, ey, ez]], 0.08, 0.028, 3, 2, barkDark, barkMid));
        branchTips.push([ex, ey, ez, 1.85]);
      }
      branchTips.push([0.04, 4.25, 0.02, 1.95]);
    } else {
      // Natural curved oak/deciduous trunk with fluted bark & 5 sweeping upward limbs (clean, fast ~185 tris!)
      tParts.push(buildTaperedBranch(
        [[0, 0, 0], [0.08, 1.15, 0.04], [-0.05, 2.35, -0.05], [0.04, 3.55, 0.02]],
        0.18, 0.06, 6, 6, barkDark, barkMid, 0.09
      ));
      const limbSpecs = [
        [1.55, 0.25, 1.58, 1.35, 0.086],
        [1.82, 1.52, 1.50, 1.44, 0.082],
        [2.05, 2.82, 1.62, 1.38, 0.082],
        [2.25, 4.10, 1.48, 1.46, 0.078],
        [2.55, 5.38, 1.36, 1.48, 0.072]
      ];
      for (const [y0, ang, reach, rise, r0] of limbSpecs) {
        const ca = Math.cos(ang), sa = Math.sin(ang);
        const mx = ca * reach * 0.56, my = y0 + rise * 0.34, mz = sa * reach * 0.56;
        const ex = ca * reach, ey = y0 + rise, ez = sa * reach;
        tParts.push(buildTaperedBranch([[0, y0, 0], [mx, my, mz], [ex, ey, ez]], r0, 0.026, 4, 3, barkDark, barkMid));
        const sa2 = ang + 0.58;
        const tx = mx + Math.cos(sa2) * reach * 0.45, ty = my + rise * 0.60, tz = mz + Math.sin(sa2) * reach * 0.45;
        branchTips.push([ex, ey, ez, 1.62]);
        branchTips.push([tx, ty, tz, 1.40]);
      }
      branchTips.push([0.05, 4.42, 0.02, 1.72], [0.55, 4.12, -0.42, 1.46], [-0.52, 4.08, 0.45, 1.46]);
    }
    trunkGeo = mergeGeometries(tParts, false);
    tParts.forEach(p => p.dispose());
  }

  // ---- 2. Airy Sunlit Botanical Leaf Sprays (Sunwind olive-warm foliage palette!) ----
  const pal = isSakura
    ? [0xc7648a, 0xe88eb2, 0xf8bad4, 0xffe4ef]
    : isGolden
    ? [0x9e641c, 0xcf8e2b, 0xeab646, 0xffe07d]
    : isSnowPine
    ? [0x9ec0d4, 0xd8ebf7, 0xf2f8fd, 0xffffff]
    : isPine
    ? [0x428c48, 0x58ab54, 0x74c462, 0x99de78]
    : isPalm
    ? [0x5ea844, 0x7bc250, 0x9cd85f, 0xc2ec76]
    : isWillow
    ? [0x385e24, 0x587e30, 0x7a9c3c, 0xa2ba4d]
    : isBush
    ? [0x315722, 0x527a2d, 0x74983a, 0x99b64c]
    : [0x33541f, 0x557729, 0x7b9838, 0xa8be4e];

  const cShadow = new T.Color(pal[0]);
  const cMid = new T.Color(pal[1]);
  const cLit = new T.Color(pal[2]);
  const cTip = new T.Color(pal[3]);

  const crownCenter = new T.Vector3(0, isBush ? 0.45 : isPoplar ? 3.8 : isPine ? 2.8 : 3.45, 0);
  const cards = [];
  const tmpV = new T.Vector3();
  const tmpN = new T.Vector3();
  const tmpC = new T.Color();

  const addLeafCard = (cx, cy, cz, size, rx, ry, rz, seedIdx) => {
    const g = new T.PlaneGeometry(size, size);
    g.rotateX(rx); g.rotateY(ry); g.rotateZ(rz);
    g.translate(cx, cy, cz);
    const ng = g.toNonIndexed();
    g.dispose();

    const pos = ng.attributes.position;
    const norm = ng.attributes.normal;
    const colArr = new Float32Array(pos.count * 3);

    for (let i = 0; i < pos.count; i++) {
      tmpV.fromBufferAttribute(pos, i);
      tmpN.subVectors(tmpV, crownCenter);
      const dist = tmpN.length();
      if (dist < 1e-4) tmpN.set(0, 1, 0);
      else tmpN.divideScalar(dist);
      tmpN.y += 0.38;
      tmpN.normalize();
      norm.setXYZ(i, tmpN.x, tmpN.y, tmpN.z);

      const hMin = isBush ? 0.0 : isPoplar ? 1.4 : isPine ? 1.0 : 2.1;
      const hSpan = isBush ? 0.95 : isPoplar ? 5.2 : isPine ? 3.8 : 2.8;
      const hFrac = T.MathUtils.clamp((tmpV.y - hMin) / hSpan, 0, 1);
      const rAO = T.MathUtils.clamp(dist / (isBush ? 0.75 : isPoplar ? 1.15 : 1.95), 0.30, 1.0);
      const sunBias = T.MathUtils.clamp(tmpN.dot(ghibliWind.uSunDir.value) * 0.5 + 0.5, 0, 1);
      const tone = T.MathUtils.clamp(hFrac * 0.52 + sunBias * 0.30 + rAO * 0.20 + (hash(seedIdx * 13 + i) - 0.5) * 0.10, 0, 1);

      if (tone < 0.35) tmpC.lerpColors(cShadow, cMid, tone / 0.35);
      else if (tone < 0.72) tmpC.lerpColors(cMid, cLit, (tone - 0.35) / 0.37);
      else tmpC.lerpColors(cLit, cTip, (tone - 0.72) / 0.28);

      colArr[i * 3] = tmpC.r;
      colArr[i * 3 + 1] = tmpC.g;
      colArr[i * 3 + 2] = tmpC.b;
    }
    ng.setAttribute('color', new T.BufferAttribute(colArr, 3));
    cards.push(ng);
  };

  if (isPalm) {
    // 11 gracefully arched 3D V-folded pinnate palm fronds radiating from the curved trunk crown
    const buildArchedFrond = (yaw, len, wid, rise, droop, seedIdx) => {
      const segs = 4;
      const pos = [], uvs = [], norm = [], colArr = [], idx = [];
      const ca = Math.cos(yaw), sa = Math.sin(yaw);
      const sx = -sa, sz = ca;
      const fc0 = new T.Color(pal[0]), fc1 = new T.Color(pal[2]), fc2 = new T.Color(pal[3]);
      for (let i = 0; i <= segs; i++) {
        const t = i / segs;
        const dist = t * len;
        const archY = Math.sin(t * Math.PI * 0.78) * rise - t * t * droop;
        const cx = palmCrown[0] + ca * dist;
        const cy = palmCrown[1] + archY;
        const cz = palmCrown[2] + sa * dist;
        const hw = wid * 0.5;
        const vFold = wid * 0.11;
        pos.push(
          cx - sx * hw, cy - vFold, cz - sz * hw,
          cx,           cy + vFold * 0.35, cz,
          cx + sx * hw, cy - vFold, cz + sz * hw
        );
        uvs.push(0, t, 0.5, t, 1, t);
        norm.push(
          -sx * 0.25, 0.96, -sz * 0.25,
          0, 1, 0,
          sx * 0.25, 0.96, sz * 0.25
        );
        const shade = t < 0.5 ? tmpC.lerpColors(fc0, fc1, t * 2) : tmpC.lerpColors(fc1, fc2, (t - 0.5) * 2);
        const varJ = 0.94 + hash(seedIdx * 17 + i) * 0.12;
        for (let k = 0; k < 3; k++) colArr.push(shade.r * varJ, shade.g * varJ, shade.b * varJ);
        if (i < segs) {
          const r0 = i * 3, r1 = r0 + 3;
          idx.push(r0, r0 + 1, r1, r0 + 1, r1 + 1, r1);
          idx.push(r0 + 1, r0 + 2, r1 + 1, r0 + 2, r1 + 2, r1 + 1);
        }
      }
      const g = new T.BufferGeometry();
      g.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
      g.setAttribute('uv', new T.Float32BufferAttribute(uvs, 2));
      g.setAttribute('normal', new T.Float32BufferAttribute(norm, 3));
      g.setAttribute('color', new T.Float32BufferAttribute(colArr, 3));
      g.setIndex(idx);
      const ng = g.toNonIndexed();
      g.dispose();
      cards.push(ng);
    };
    // Lower sweeping coastal fronds (7 fronds)
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2 + 0.18 + (hash(i * 19) - 0.5) * 0.16;
      buildArchedFrond(a, 2.55 + hash(i * 23) * 0.35, 1.18, 0.62, 1.18, i + 1);
    }
    // Upper sun-catching young crown fronds (4 fronds)
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + 0.62;
      buildArchedFrond(a, 1.95 + hash(i * 31) * 0.25, 0.96, 1.05, 0.55, i + 20);
    }
  } else if (isPine) {
    const tiers = distant
      ? [
          {y: 1.70, r: 0.90, n: 4, s: 1.75},
          {y: 2.85, r: 0.62, n: 4, s: 1.52},
          {y: 3.90, r: 0.30, n: 3, s: 1.22}
        ]
      : [
          {y: 1.55, r: 0.95, n: 6, s: 1.58},
          {y: 2.50, r: 0.74, n: 5, s: 1.40},
          {y: 3.40, r: 0.50, n: 4, s: 1.20},
          {y: 4.20, r: 0.24, n: 3, s: 0.98}
        ];
    let idx = 1;
    for (const tier of tiers) {
      for (let i = 0; i < tier.n; i++) {
        idx++;
        const a = (i / tier.n) * Math.PI * 2 + tier.y * 0.9;
        const px = Math.cos(a) * tier.r, pz = Math.sin(a) * tier.r;
        const py = tier.y + (hash(idx * 19) - 0.5) * 0.22;
        addLeafCard(px, py, pz, tier.s, -Math.PI / 2 + 0.45, a, 0.12, idx);
        if (!distant) addLeafCard(px * 0.85, py + 0.12, pz * 0.85, tier.s * 0.85, 0.20, a + 0.5, -0.1, idx + 100);
      }
    }
    addLeafCard(0, 4.78, 0, 0.96, 0.08, 0.4, 0, 901);
    addLeafCard(0, 4.78, 0, 0.96, -0.08, 1.97, 0, 902);
  } else if (isPoplar) {
    let idx = 1;
    for (let ring = 0; ring < 10; ring++) {
      const t = ring / 9;
      const y = 1.7 + t * 4.7;
      const r = (0.62 - Math.abs(t - 0.42) * 0.55) * 1.15;
      const count = ring > 7 ? 3 : 5;
      for (let j = 0; j < count; j++) {
        idx++;
        const a = (j / count) * Math.PI * 2 + ring * 0.85;
        const px = Math.cos(a) * r, pz = Math.sin(a) * r;
        const s = 1.25 - t * 0.35;
        addLeafCard(px, y, pz, s, 0.22, a, 0.08, idx);
        addLeafCard(px * 0.8, y + 0.15, pz * 0.8, s * 0.9, -0.25, a + 1.1, -0.06, idx + 200);
      }
    }
    addLeafCard(0, 6.65, 0, 0.95, 0.1, 0.5, 0, 801);
    addLeafCard(0, 6.65, 0, 0.95, -0.1, 2.0, 0, 802);
  } else if (isBush) {
    const blobs = [
      [0, 0.46, 0, 1.05], [0.42, 0.36, 0.20, 0.88], [-0.40, 0.35, -0.18, 0.86],
      [0.20, 0.40, -0.38, 0.82], [-0.22, 0.38, 0.38, 0.80]
    ];
    blobs.forEach(([bx, by, bz, bs], i) => {
      addLeafCard(bx, by, bz, bs, 0.22, i * 1.1, 0.08, i * 3 + 1);
      addLeafCard(bx, by, bz, bs, -0.20, i * 1.1 + 1.05, -0.06, i * 3 + 2);
      addLeafCard(bx, by + bs * 0.14, bz, bs * 0.88, -Math.PI / 2 + 0.24, i * 0.8, 0, i * 3 + 3);
    });
  } else {
    branchTips.forEach(([lx, ly, lz, s], i) => {
      const yaw = i * 1.23 + hash(i * 17) * 0.7;
      addLeafCard(lx, ly, lz, s, 0.26, yaw, 0.08, i * 3 + 1);
      addLeafCard(lx, ly, lz, s * 0.94, -0.24, yaw + Math.PI / 3, -0.08, i * 3 + 2);
      addLeafCard(lx, ly + s * 0.12, lz, s * 0.88, -Math.PI / 2 + 0.28, yaw + 0.4, 0, i * 3 + 3);
    });
    if (isWillow) {
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        addLeafCard(Math.cos(a) * 1.55, 2.05, Math.sin(a) * 1.55, 1.35, 0.12, a, 0, 700 + i);
      }
    }
  }

  const canopyGeo = mergeGeometries(cards, false);
  cards.forEach(c => c.dispose());
  return {trunk: trunkGeo, canopy: canopyGeo, isPine, isSnowPine, isPalm};
}

export function buildGhibliTreeGroup(kind = 'lush') {
  const {trunk, canopy, isPine, isSnowPine, isPalm} = createGhibliTreeParts(kind);
  const g = new T.Group();
  if (trunk) {
    const tm = new T.Mesh(trunk, getGhibliBarkMaterial());
    tm.castShadow = true;
    tm.receiveShadow = true;
    g.add(tm);
  }
  const cMat = isSnowPine ? getGhibliSnowPineMaterial()
    : isPalm ? getGhibliPalmMaterial()
    : isPine ? getGhibliPineMaterial()
    : getGhibliCanopyMaterial();
  const cm = new T.Mesh(canopy, cMat);
  cm.castShadow = true;
  cm.receiveShadow = true;
  g.add(cm);
  return g;
}
