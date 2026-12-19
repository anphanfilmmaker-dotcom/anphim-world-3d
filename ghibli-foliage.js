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
let _barkTex = null;
let _barkNorTex = null;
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

  // Fine branching woody twigs inside the airy leaf spray (delicate natural branches peeking through!)
  const twigs = [
    [256, 468, 244, 290, 256, 68],
    [250, 355, 168, 285, 76, 222],
    [260, 342, 346, 275, 434, 212],
    [246, 248, 158, 182, 92, 118],
    [260, 236, 352, 174, 420, 108],
    [252, 412, 165, 382, 102, 342],
    [260, 404, 348, 376, 414, 336],
    [172, 282, 134, 224, 112, 168],
    [340, 272, 378, 214, 400, 158]
  ];
  ctx.strokeStyle = '#73644a';
  ctx.lineWidth = 2.6;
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
    ctx.strokeStyle = 'rgba(255,255,232,0.34)';
    ctx.lineWidth = 1.0;
    ctx.beginPath();
    ctx.moveTo(len * 0.08, 0);
    ctx.lineTo(len * 0.84, 0);
    ctx.stroke();
    ctx.restore();
  };

  // Scatter ~65 smaller crisp pointed leaves with ~58% open sky gaps (bright neutral-warm tints so fresh AN PHIM green stays vivid!)
  const shades = ['#b4cc8a', '#c9de9e', '#dcebb2', '#ebf5c8', '#f6fce0'];
  let seed = 10;
  for (const [x0, y0, cx, cy, x1, y1] of twigs) {
    const steps = 9;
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
        if (hash(seed * 17 + side * 7) < 0.20) continue; // ~44% airy sky gaps: lush in Overview & crisp up close!
        const ang = baseAng + side * (0.38 + hash(seed * 23 + side) * 0.78);
        const len = 29 + hash(seed * 29 + side) * 20;
        const wid = 9.5 + hash(seed * 31 + side) * 5.8;
        const shadeIdx = Math.min(shades.length - 1, Math.floor((1 - py / 512) * 3.5 + hash(seed * 37) * 1.6));
        drawPointedLeaf(px, py, len, wid, ang, shades[shadeIdx]);
      }
    }
    // Delicate 3-leaf terminal spray at each twig tip
    const endAng = Math.atan2(y1 - cy, x1 - cx);
    drawPointedLeaf(x1, y1, 32, 10, endAng, '#f6fce0');
    drawPointedLeaf(x1, y1, 25, 8.2, endAng - 0.52, '#ebf5c8');
    drawPointedLeaf(x1, y1, 25, 8.2, endAng + 0.52, '#dcebb2');
  }

  _leafTex = new T.CanvasTexture(c);
  _leafTex.colorSpace = T.SRGBColorSpace;
  _leafTex.anisotropy = 8;
  _leafTex.needsUpdate = true;
  return _leafTex;
}

/** 256x512 seamless warm light grey-brown grooved wood bark texture (bright readable ridges like Sunwind Photo 2, never black!). */
export function getBarkTexture() {
  if (_barkTex) return _barkTex;
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 512;
  const ctx = c.getContext('2d');

  // Warm sun-weathered light taupe-brown bark base (matches Sunwind's sculptural bright wood trunks!)
  ctx.fillStyle = '#97846c';
  ctx.fillRect(0, 0, 256, 512);

  // Broad vertical weathered bark ridges
  for (let i = 0; i < 42; i++) {
    const x = hash(i * 11 + 3) * 256;
    const w = 7 + hash(i * 13 + 7) * 16;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(192, 176, 154, 0.48)' : 'rgba(116, 100, 82, 0.42)';
    ctx.fillRect(x, 0, w, 512);
    if (x + w > 256) ctx.fillRect(x - 256, 0, w, 512);
  }

  // Crisp readable vertical bark grooves (warm umber, NEVER pitch black!)
  ctx.lineCap = 'round';
  for (let f = 0; f < 30; f++) {
    const bx = (f / 30) * 256 + (hash(f * 19) - 0.5) * 6;
    const amp = 4 + hash(f * 23) * 6.5;
    const phase = hash(f * 29) * Math.PI * 2;
    const drawSeam = (ox) => {
      ctx.strokeStyle = f % 3 === 0 ? '#574636' : '#685543';
      ctx.lineWidth = 2.0 + hash(f * 31) * 3.0;
      ctx.beginPath();
      for (let y = 0; y <= 512; y += 32) {
        const sx = ox + Math.sin((y / 512) * Math.PI * 2 + phase) * amp;
        if (y === 0) ctx.moveTo(sx, y);
        else ctx.lineTo(sx, y);
      }
      ctx.stroke();
      // Sun-bleached ridge highlight right beside each groove
      ctx.strokeStyle = 'rgba(198, 184, 164, 0.34)';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      for (let y = 0; y <= 512; y += 32) {
        const sx = ox + 3.4 + Math.sin((y / 512) * Math.PI * 2 + phase) * amp;
        if (y === 0) ctx.moveTo(sx, y);
        else ctx.lineTo(sx, y);
      }
      ctx.stroke();
    };
    drawSeam(bx);
    if (bx < 16) drawSeam(bx + 256);
    if (bx > 240) drawSeam(bx - 256);
  }

  // Subtle horizontal bark plates
  for (let k = 0; k < 100; k++) {
    const rx = hash(k * 41) * 256;
    const ry = hash(k * 43) * 512;
    const rw = 6 + hash(k * 47) * 18;
    ctx.fillStyle = k % 5 === 0 ? 'rgba(130, 140, 102, 0.20)' : 'rgba(66, 53, 40, 0.24)';
    ctx.fillRect(rx, ry, rw, 2 + hash(k * 53) * 2.2);
  }

  _barkTex = new T.CanvasTexture(c);
  _barkTex.colorSpace = T.SRGBColorSpace;
  _barkTex.wrapS = T.RepeatWrapping;
  _barkTex.wrapT = T.RepeatWrapping;
  _barkTex.anisotropy = 8;
  _barkTex.needsUpdate = true;
  return _barkTex;
}

/** 256x512 Sobel tangent-space normal map derived from getBarkTexture() (NoColorSpace per threejs-textures). */
export function getBarkNormalTexture() {
  if (_barkNorTex) return _barkNorTex;
  const barkTex = getBarkTexture();
  if (!barkTex || !barkTex.image) return null;
  const src = barkTex.image;
  const w = src.width, h = src.height;
  const srcCtx = src.getContext('2d');
  const px = srcCtx.getImageData(0, 0, w, h).data;
  const out = new Uint8Array(w * h * 4);
  const lum = (x, y) => {
    const wx = ((x % w) + w) % w;
    const wy = ((y % h) + h) % h;
    const i = (wy * w + wx) * 4;
    return (px[i] * 0.299 + px[i + 1] * 0.587 + px[i + 2] * 0.114) / 255;
  };
  const strength = 2.4;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = (lum(x + 1, y) - lum(x - 1, y)) * strength;
      const dy = (lum(x, y + 1) - lum(x, y - 1)) * strength;
      const nx = -dx, ny = -dy, nz = 1.0;
      const len = Math.hypot(nx, ny, nz) || 1;
      const o = (y * w + x) * 4;
      out[o]     = Math.round(((nx / len) * 0.5 + 0.5) * 255);
      out[o + 1] = Math.round(((ny / len) * 0.5 + 0.5) * 255);
      out[o + 2] = Math.round(((nz / len) * 0.5 + 0.5) * 255);
      out[o + 3] = 255;
    }
  }
  _barkNorTex = new T.DataTexture(out, w, h, T.RGBAFormat);
  _barkNorTex.colorSpace = T.NoColorSpace;
  _barkNorTex.wrapS = T.RepeatWrapping;
  _barkNorTex.wrapT = T.RepeatWrapping;
  _barkNorTex.minFilter = T.LinearMipmapLinearFilter;
  _barkNorTex.magFilter = T.LinearFilter;
  _barkNorTex.generateMipmaps = true;
  _barkNorTex.anisotropy = 8;
  _barkNorTex.needsUpdate = true;
  return _barkNorTex;
}

/**
 * 512x512 seamless wrap-around drooping alpine spruce/pine bough skirt texture (v=1 top collar -> v=0 feathery tips).
 * Replaces old round pom-pom starbursts with layered downward-sweeping feathered evergreen branches!
 */
export function getPineBoughTexture() {
  if (_pineTex) return _pineTex;
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, 512, 512);

  // Draw one feathered drooping spruce branch cluster (wrapping horizontally across x=0/512)
  const drawBough = (cx, yStart, len, spread, seed, isSnow = false) => {
    const paint = (ox) => {
      const tipY = Math.min(504, yStart + len);
      // 3 passes: deep inner shaded needles -> rich spruce mid -> sunlit feathery needle tips
      const passes = isSnow
        ? [
            {col: '#3b6c4e', lw: 5.2, scale: 1.04, yOff: 8},
            {col: '#5f946f', lw: 4.0, scale: 0.96, yOff: 3},
            {col: '#d2e7f5', lw: 6.2, scale: 0.84, yOff: -6, cap: 0.72},
            {col: '#ffffff', lw: 4.8, scale: 0.72, yOff: -12, cap: 0.64}
          ]
        : [
            {col: '#386c36', lw: 5.2, scale: 1.03, yOff: 6},
            {col: '#599648', lw: 4.0, scale: 0.95, yOff: 0},
            {col: '#88c25c', lw: 2.8, scale: 0.84, yOff: -5},
            {col: '#b8e07c', lw: 1.9, scale: 0.70, yOff: -9, cap: 0.85}
          ];
      ctx.lineCap = 'round';
      for (const p of passes) {
        ctx.strokeStyle = p.col;
        ctx.lineWidth = p.lw;
        const maxT = p.cap || 1.0;
        const rows = 15;
        for (let r = 0; r <= rows; r++) {
          const t = (r / rows) * maxT;
          const ry = yStart + (tipY - yStart) * t + p.yOff;
          if (ry < 0 || ry > 508) continue;
          // Broad upper collar tapering organically to feathery tip
          const halfW = spread * (0.28 + 0.72 * Math.sin(t * Math.PI * 0.85 + 0.25)) * p.scale * (1.0 - t * 0.42);
          for (const side of [-1, 1]) {
            const j = (hash(seed * 41 + r * 13 + side * 7) - 0.5) * 14;
            const droop = 16 + t * 24 + hash(seed * 29 + r * 11 + side) * 12;
            ctx.beginPath();
            ctx.moveTo(ox + j * 0.25, ry);
            ctx.lineTo(ox + side * (halfW + j), Math.min(508, ry + droop));
            ctx.stroke();
          }
        }
        // Central terminal shoot needles at bough tip
        if (!p.cap) {
          ctx.beginPath();
          ctx.moveTo(ox, yStart + Math.max(0, p.yOff));
          ctx.lineTo(ox + (hash(seed * 71) - 0.5) * 10, Math.min(508, tipY + p.yOff));
          ctx.stroke();
        }
      }
    };
    paint(cx);
    if (cx < 140) paint(cx + 512);
    if (cx > 372) paint(cx - 512);
  };

  // Solid lush top evergreen collar (so no hollow gaps appear inside the tree crown!)
  const collarGrad = ctx.createLinearGradient(0, 0, 0, 190);
  collarGrad.addColorStop(0, '#3e7338');
  collarGrad.addColorStop(0.65, '#599648');
  collarGrad.addColorStop(1, 'rgba(89,150,72,0)');
  ctx.fillStyle = collarGrad;
  ctx.fillRect(0, 0, 512, 185);

  // 8 staggered drooping spruce boughs wrapping seamlessly around the full skirt
  for (let i = 0; i < 8; i++) {
    const cx = (i / 8) * 512 + 32 + (hash(i * 19) - 0.5) * 18;
    const len = 340 + (i % 2) * 78 + hash(i * 23) * 62;
    const spread = 56 + hash(i * 29) * 20;
    drawBough(cx, 12 + (i % 3) * 16, len, spread, i + 1, false);
  }

  _pineTex = new T.CanvasTexture(c);
  _pineTex.colorSpace = T.SRGBColorSpace;
  _pineTex.wrapS = T.RepeatWrapping;
  _pineTex.wrapT = T.ClampToEdgeWrapping;
  _pineTex.anisotropy = 8;
  _pineTex.needsUpdate = true;
  return _pineTex;
}

/** 512x512 snow-laden alpine spruce skirt (frosted emerald drooping tips blanketed under thick white snow pillows). */
export function getSnowPineBoughTexture() {
  if (_snowPineTex) return _snowPineTex;
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, 512, 512);

  // Snow-blanketed upper collar
  const collarGrad = ctx.createLinearGradient(0, 0, 0, 210);
  collarGrad.addColorStop(0, '#eef7fd');
  collarGrad.addColorStop(0.60, '#d6eaf8');
  collarGrad.addColorStop(1, 'rgba(214,234,248,0)');
  ctx.fillStyle = collarGrad;
  ctx.fillRect(0, 0, 512, 205);

  ctx.lineCap = 'round';
  for (let i = 0; i < 8; i++) {
    const cx = (i / 8) * 512 + 32 + (hash(i * 19 + 5) - 0.5) * 18;
    const len = 340 + (i % 2) * 76 + hash(i * 23 + 5) * 62;
    const spread = 58 + hash(i * 29 + 5) * 20;
    const yStart = 12 + (i % 3) * 14;
    const tipY = Math.min(504, yStart + len);

    const paint = (ox) => {
      const passes = [
        {col: '#3b6c4e', lw: 5.5, scale: 1.05, yOff: 10},
        {col: '#6da280', lw: 4.2, scale: 0.96, yOff: 4},
        {col: '#cde4f5', lw: 8.0, scale: 0.86, yOff: -4, cap: 0.76},
        {col: '#f2f9fe', lw: 6.5, scale: 0.76, yOff: -10, cap: 0.68},
        {col: '#ffffff', lw: 5.0, scale: 0.64, yOff: -14, cap: 0.58}
      ];
      for (const p of passes) {
        ctx.strokeStyle = p.col;
        ctx.lineWidth = p.lw;
        const maxT = p.cap || 1.0;
        for (let r = 0; r <= 14; r++) {
          const t = (r / 14) * maxT;
          const ry = yStart + (tipY - yStart) * t + p.yOff;
          if (ry < 0 || ry > 508) continue;
          const halfW = spread * (0.30 + 0.70 * Math.sin(t * Math.PI * 0.85 + 0.25)) * p.scale * (1.0 - t * 0.40);
          for (const side of [-1, 1]) {
            const j = (hash((i + 1) * 41 + r * 13 + side * 7) - 0.5) * 12;
            const droop = 16 + t * 24;
            ctx.beginPath();
            ctx.moveTo(ox + j * 0.2, ry);
            ctx.lineTo(ox + side * (halfW + j), Math.min(508, ry + droop));
            ctx.stroke();
          }
        }
      }
    };
    paint(cx);
    if (cx < 140) paint(cx + 512);
    if (cx > 372) paint(cx - 512);
  }

  _snowPineTex = new T.CanvasTexture(c);
  _snowPineTex.colorSpace = T.SRGBColorSpace;
  _snowPineTex.wrapS = T.RepeatWrapping;
  _snowPineTex.wrapT = T.ClampToEdgeWrapping;
  _snowPineTex.anisotropy = 8;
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
  _palmTex.anisotropy = 8;
  _palmTex.needsUpdate = true;
  return _palmTex;
}

/**
 * AAA Botanical Foliage Shader (threejs-shaders + vegetation-artist):
 * - Unique customProgramCacheKey per species variant
 * - True world-space instanced position (instanceMatrix applied!)
 * - Two-layer forest wind hierarchy (macro travelling grove gust + tip flutter, trunk=0 -> tips=1)
 * - Spherical dome-blended canopy normals + inner-crown AO (eliminates harsh flat crossed-card seams!)
 * - Linear HDR backlit & wrap subsurface translucency injected BEFORE <opaque_fragment> (proper ACES tone-mapping!)
 */
function attachGhibliLeafShader(mat, {
  sway = 0.065,
  key = 'canopy',
  domeY = 3.2,
  domeR = 2.4,
  normalBlend = 0.52,
  sssStrength = 0.34,
  sssTint = [0.68, 0.76, 0.18]
} = {}) {
  mat.customProgramCacheKey = () => `anphim-foliage-aaa-v2-${key}`;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = ghibliWind.uTime;
    shader.uniforms.uSunDir = ghibliWind.uSunDir;
    shader.vertexShader = 'uniform float uTime;\nvarying vec3 vLeafWPos;\nvarying vec3 vLeafWNorm;\nvarying float vCanopyGrad;\n' + shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace(
      '#include <beginnormal_vertex>',
      `#include <beginnormal_vertex>
       vec3 domeVec = vec3(position.x, (position.y - ${domeY.toFixed(2)}) * 0.92 + 0.42, position.z);
       float domeLen = length(domeVec);
       vec3 domeNorm = domeLen > 0.001 ? domeVec / domeLen : vec3(0.0, 1.0, 0.0);
       objectNormal = normalize(mix(objectNormal, domeNorm, ${(normalBlend * 0.55).toFixed(3)}));`
    );
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
       vec2 instXZ = vec2(0.0);
       #ifdef USE_INSTANCING
         instXZ = vec2(instanceMatrix[3].x, instanceMatrix[3].z);
       #endif
       // VC_Wind hierarchy: trunk/base = 0 -> outer/upper crown tips = 1
       float radialDist = length(vec2(position.x, position.z));
       float hMask = clamp((position.y - 0.95) * 0.32, 0.0, 1.25);
       float tipMask = clamp(0.35 + radialDist / ${Math.max(domeR, 0.5).toFixed(2)} * 0.85, 0.35, 1.25);
       vCanopyGrad = clamp((radialDist / ${Math.max(domeR, 0.5).toFixed(2)}) * 0.55 + clamp((position.y - ${(domeY - domeR * 0.7).toFixed(2)}) / ${(domeR * 1.5).toFixed(2)}, 0.0, 1.0) * 0.55, 0.0, 1.0);
       // Layer 1: Slow travelling wind wave rippling across whole forest groves
       float groveWave = sin(instXZ.x * 0.042 + instXZ.y * 0.031 + uTime * 1.15);
       // Layer 2: Delicate branch & leaf-tip flutter
       float wPhase = position.x * 0.72 + position.z * 0.64 + position.y * 0.75 + instXZ.x * 0.21 + instXZ.y * 0.17;
       float flutter = sin(uTime * 1.85 + wPhase) * 0.65 + 0.35 * sin(uTime * 3.25 + wPhase * 1.65);
       float totalSway = (groveWave * 0.62 + flutter * 0.52) * ${sway.toFixed(4)} * hMask * tipMask;
       transformed.x += totalSway;
       transformed.z += (cos(uTime * 1.35 + wPhase * 1.05 + groveWave * 0.6) * ${(sway * 0.62).toFixed(4)}) * hMask * tipMask;`
    );
    shader.vertexShader = shader.vertexShader.replace(
      '#include <worldpos_vertex>',
      `#include <worldpos_vertex>
       vec4 _leafW = vec4(transformed, 1.0);
       vec3 _leafN = objectNormal;
       #ifdef USE_INSTANCING
         _leafW = instanceMatrix * _leafW;
         _leafN = mat3(instanceMatrix) * _leafN;
       #endif
       vLeafWPos = (modelMatrix * _leafW).xyz;
       vLeafWNorm = normalize(mat3(modelMatrix) * _leafN);`
    );
    shader.fragmentShader = 'uniform vec3 uSunDir;\nvarying vec3 vLeafWPos;\nvarying vec3 vLeafWNorm;\nvarying float vCanopyGrad;\n' + shader.fragmentShader;
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <color_fragment>',
      `#include <color_fragment>
       // Sunwind/Ghibli sculptural lobe depth: cool shaded crevices <-> warm sun-facing upper foliage pillows (works equally from ABOVE & BELOW!)
       float _pGrain = sin(vLeafWPos.x * 7.3 + vLeafWPos.z * 5.9) * cos(vLeafWPos.y * 8.1 - vLeafWPos.x * 4.3);
       float _sunFace = clamp(dot(normalize(vLeafWNorm), normalize(uSunDir)) * 0.5 + 0.5, 0.0, 1.0);
       float _aoDepth = mix(0.56, 1.12, smoothstep(0.06, 0.90, vCanopyGrad));
       float _lobeSculpt = mix(0.76, 1.18, smoothstep(0.18, 0.88, _sunFace));
       vec3 _tempShift = mix(vec3(0.80, 0.94, 1.08), vec3(1.10, 1.04, 0.86), _sunFace * (0.45 + 0.55 * vCanopyGrad));
       diffuseColor.rgb *= _aoDepth * _lobeSculpt * _tempShift * (1.0 + _pGrain * 0.045);`
    );
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      `{
         vec3 _vDir = normalize(cameraPosition - vLeafWPos);
         vec3 _sDir = normalize(uSunDir);
         vec3 _wN   = normalize(vLeafWNorm);
         // 1. Backlit golden translucency when looking UP through leaves toward the sky
         float _backLit = pow(clamp(dot(-_vDir, _sDir), 0.0, 1.0), 2.3);
         // 2. Front-lit warm golden canopy pillow crest glow when looking DOWN from above!
         float _topSun  = pow(clamp(dot(_wN, _sDir), 0.0, 1.0), 1.9) * smoothstep(0.32, 0.95, vCanopyGrad);
         float _rimSun  = (0.35 + 0.65 * vCanopyGrad) * (0.22 + 0.78 * _backLit) + _topSun * 0.82;
         outgoingLight += diffuseColor.rgb * vec3(${sssTint[0].toFixed(3)}, ${sssTint[1].toFixed(3)}, ${sssTint[2].toFixed(3)}) * _rimSun * ${sssStrength.toFixed(3)};
       }
       #include <opaque_fragment>`
    );
  };
  return mat;
}

export function getGhibliCanopyMaterial() {
  if (_leafMat) return _leafMat;
  // Sunwind-grade 100% SOLID OPAQUE 3D individual-leaf material (ZERO flat paper alpha-cutout cards, FULL Early-Z GPU speed!)
  _leafMat = attachGhibliLeafShader(new T.MeshStandardMaterial({
    color: 0xffffff,
    side: T.DoubleSide,
    vertexColors: true,
    roughness: 0.78,
    metalness: 0.0
  }), { sway: 0.068, key: 'broadleaf-3d-solid', domeY: 3.25, domeR: 2.45, normalBlend: 0.44, sssStrength: 0.34, sssTint: [0.70, 0.80, 0.18] });
  _leafMat.userData.preserveVertexColors = true;
  return _leafMat;
}

export function getGhibliPineMaterial() {
  if (_pineMat) return _pineMat;
  // 100% SOLID OPAQUE 3D layered volumetric spruce boughs (ZERO hollow fishbone cones, FULL Early-Z 60 FPS!)
  _pineMat = attachGhibliLeafShader(new T.MeshStandardMaterial({
    color: 0xffffff,
    side: T.DoubleSide,
    vertexColors: true,
    roughness: 0.80,
    metalness: 0.0
  }), { sway: 0.042, key: 'pine-3d-solid', domeY: 2.9, domeR: 1.85, normalBlend: 0.34, sssStrength: 0.26, sssTint: [0.48, 0.72, 0.20] });
  _pineMat.userData.preserveVertexColors = true;
  return _pineMat;
}

export function getGhibliSnowPineMaterial() {
  if (_snowPineMat) return _snowPineMat;
  // 100% SOLID OPAQUE 3D alpine snow-blanketed spruce boughs (ZERO paper cones!)
  _snowPineMat = attachGhibliLeafShader(new T.MeshStandardMaterial({
    color: 0xffffff,
    side: T.DoubleSide,
    vertexColors: true,
    roughness: 0.76,
    metalness: 0.0
  }), { sway: 0.030, key: 'snowpine-3d-solid', domeY: 2.9, domeR: 1.85, normalBlend: 0.34, sssStrength: 0.18, sssTint: [0.74, 0.86, 0.96] });
  _snowPineMat.userData.preserveVertexColors = true;
  return _snowPineMat;
}

export function getGhibliPalmMaterial() {
  if (_palmMat) return _palmMat;
  _palmMat = attachGhibliLeafShader(new T.MeshStandardMaterial({
    map: getPalmFrondTexture(),
    alphaTest: 0.36,
    side: T.DoubleSide,
    vertexColors: true,
    roughness: 0.74,
    metalness: 0.0
  }), { sway: 0.088, key: 'palm', domeY: 4.1, domeR: 2.2, normalBlend: 0.48, sssStrength: 0.42, sssTint: [0.74, 0.86, 0.20] });
  return _palmMat;
}

export function getGhibliBarkMaterial() {
  if (_barkMat) return _barkMat;
  _barkMat = new T.MeshStandardMaterial({
    map: getBarkTexture(),
    normalMap: getBarkNormalTexture(),
    normalScale: new T.Vector2(0.85, 0.85),
    vertexColors: true,
    roughness: 0.94,
    metalness: 0.0,
    flatShading: false
  });
  return _barkMat;
}

/** Builds a smoothly tapered curved branch/trunk tube along a CatmullRomCurve3 with UV-mapped grooved bark. */
function buildTaperedBranch(points, rBase, rTip, radialSegs, tubularSegs, hexBase, hexTip, flute = 0) {
  const curve = new T.CatmullRomCurve3(points.map(p => new T.Vector3(...p)));
  const frames = curve.computeFrenetFrames(tubularSegs, false);
  const pos = [], uvs = [], col = [], idx = [];
  const c0 = new T.Color(hexBase), c1 = new T.Color(hexTip), tmp = new T.Color();
  const pt = new T.Vector3(), nrm = new T.Vector3(), bin = new T.Vector3();

  for (let i = 0; i <= tubularSegs; i++) {
    const t = i / tubularSegs;
    curve.getPointAt(t, pt);
    // Pronounced root flare & humus contact shading near ground (t < 0.18) so every trunk roots naturally into soil
    const flare = t < 0.16 ? Math.pow(1 - t / 0.16, 1.35) * 0.62 : 0;
    const rad = T.MathUtils.lerp(rBase, rTip, t) * (1 + flare);
    nrm.copy(frames.normals[i]);
    bin.copy(frames.binormals[i]);
    tmp.lerpColors(c0, c1, t);
    const rootAO = t < 0.18 ? 0.72 + 0.28 * (t / 0.18) : 1.0;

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
      uvs.push((j / radialSegs) * 2.0, t * 2.4);
      const shade = (0.86 + 0.18 * (0.5 + 0.5 * Math.cos(a * 5))) * rootAO;
      col.push(tmp.r * shade, tmp.g * shade, tmp.b * shade);
    }
  }
  const stride = radialSegs + 1;
  for (let i = 0; i < tubularSegs; i++) {
    for (let j = 0; j < radialSegs; j++) {
      const a = i * stride + j, b = a + stride, c = b + 1, d = a + 1;
      // Right-handed Frenet frame (T x N = B => B x T = +N outward): CCW outward winding is (a, d, b) & (b, d, c)!
      idx.push(a, d, b, b, d, c);
    }
  }
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new T.Float32BufferAttribute(uvs, 2));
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
  const variant = Math.max(0, Math.floor(opts?.variant || 0));
  const cacheKey = kind + '|' + (distant ? 1 : 0) + '|' + variant;
  const cached = _treePartsCache.get(cacheKey);
  if (cached) {
    return { ...cached, trunk: cached.trunk ? cached.trunk.clone() : null, canopy: cached.canopy.clone() };
  }
  const built = buildGhibliTreePartsUncached(kind, distant, variant);
  _treePartsCache.set(cacheKey, built);
  return { ...built, trunk: built.trunk ? built.trunk.clone() : null, canopy: built.canopy.clone() };
}

/** Number of seeded silhouette variants generated per broadleaf species (callers bucket instances by variant). */
export const GHIBLI_TREE_VARIANTS = 4;

const _treePartsCache = new Map();

function seededRandom(seed) {
  let a = (seed >>> 0) || 1;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildGhibliTreePartsUncached(kind, distant, variant) {
  const isSnowPine = kind === 'snowpine';
  const isPine = kind === 'pine' || kind === 'conifer' || isSnowPine;
  const isPalm = kind === 'palm';
  const isPoplar = kind === 'poplar';
  const isBush = kind === 'bush';
  const isWillow = kind === 'willow';
  const isSakura = kind === 'blossom' || kind === 'sakura';
  const isGolden = kind === 'golden' || kind === 'autumn';

  // Bright warm grey-brown vertex tints multiplying getBarkTexture() (light sculptural trunks like Photo 2, never black!)
  const barkDark = isPalm ? 0xd6c2a4 : isSakura ? 0xb8a39b : isPine ? 0xbaa894 : 0xd0c6b9;
  const barkMid  = isPalm ? 0xefe0c0 : isSakura ? 0xd8c3ba : isPine ? 0xd8c6b0 : 0xeae0d3;

  // ---- 1. Real-Scale Curved Multi-Branch Trunk (optimized low-poly geometry, ~3-8x fewer tris!) ----
  let trunkGeo = null;
  const branchTips = [];
  const palmCrown = [0.64, 4.18, 0.16];

  if (!isBush) {
    const tParts = [];
    if (isPalm) {
      // Gracefully curving coastal palm trunk (deep-rooted y=-0.30 so slopes never expose base!) + 4 coconuts
      tParts.push(buildTaperedBranch(
        [[0, -0.30, 0], [0.16, 1.35, 0.05], [0.44, 2.75, 0.12], palmCrown],
        0.21, 0.095, 6, 7, barkDark, barkMid, 0.04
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
        // Keep SphereGeometry's 'uv' attribute so mergeGeometries matches buildTaperedBranch UVs!
        tParts.push(ng);
      }
    } else if (isPine) {
      // Solid warm cedar trunk stopping cleanly inside the upper spire (y=4.45) so bare pole NEVER pokes through the crown tip!
      tParts.push(buildTaperedBranch(
        [[0, -0.35, 0], [0.03, 1.8, -0.02], [0, 4.45, 0]],
        0.20, 0.042, distant ? 5 : 7, distant ? 4 : 6, barkDark, barkMid, distant ? 0.03 : 0.08
      ));
    } else if (isPoplar) {
      // Tall slender Italian poplar (deep-rooted y=-0.32 matching Sunwind Poplar!)
      tParts.push(buildTaperedBranch([[0, -0.32, 0], [0.05, 2.2, 0.04], [-0.03, 4.4, -0.03], [0.02, 6.2, 0.02]], 0.18, 0.038, 5, 6, barkDark, barkMid, 0.08));
      for (let i = 0; i < 4; i++) {
        const a = i * 1.55;
        const y0 = 1.6 + i * 0.9;
        const r = 0.50 - i * 0.05;
        tParts.push(buildTaperedBranch([
          [0, y0, 0],
          [Math.cos(a) * r, y0 + 0.95, Math.sin(a) * r]
        ], 0.05, 0.018, 4, 2, barkDark, barkMid));
      }
    } else {
      // ===== SEEDED TREE ARCHETYPES (Sunwind study: big size range + asymmetric silhouettes so every tree reads differently) =====
      //  arch 0: broad spreading oak (single trunk, wide low dome)
      //  arch 1: twin / triple-leader tree (2–3 trunks splitting low, like the Sunwind multi-stem trees)
      //  arch 2: tall upright tree (high clear trunk, narrow raised crown)
      //  arch 3: leaning windswept tree (trunk leans, crown pushed to one side)
      // Same seeded archetypes for the light forest LOD (fewer segments, no root flares, no twigs)
      const lo = distant;
      const R = seededRandom(variant * 7919 + (isSakura ? 101 : isGolden ? 211 : isWillow ? 307 : 13));
      const arch = variant % 4;
      const trunkH = arch === 2 ? 4.55 + R() * 0.45 : 3.6 + R() * 0.45;
      const leanA = R() * Math.PI * 2;
      const leanAmt = arch === 3 ? 0.70 + R() * 0.30 : R() * 0.22;
      const reachK = arch === 2 ? 0.70 : arch === 0 ? 1.16 : arch === 3 ? 1.05 : 0.95;
      const riseK = arch === 2 ? 1.30 : arch === 0 ? 0.85 : 1.0;

      // Leaders: [base, top] pairs the limbs grow out of
      const leaders = [];
      if (arch === 1) {
        const ySplit = 0.95 + R() * 0.35;
        tParts.push(buildTaperedBranch([[0, -0.38, 0], [0.03, ySplit * 0.5, 0.02], [0, ySplit, 0]], 0.33, 0.22, lo ? 6 : 10, lo ? 3 : 4, barkDark, barkMid, 0.12));
        const n = R() > 0.45 ? 3 : 2;
        for (let i = 0; i < n; i++) {
          const a = leanA + (i / n) * Math.PI * 2 + (R() - 0.5) * 0.6;
          const spread = 0.75 + R() * 0.45;
          const top = [Math.cos(a) * spread, trunkH - 0.2 + R() * 0.5, Math.sin(a) * spread];
          const mid = [Math.cos(a) * spread * 0.45, ySplit + (top[1] - ySplit) * 0.45, Math.sin(a) * spread * 0.45];
          tParts.push(buildTaperedBranch([[0, ySplit - 0.18, 0], mid, top], 0.19, 0.055, lo ? 5 : 8, lo ? 4 : 6, barkDark, barkMid, 0.08));
          leaders.push({ base: [0, ySplit, 0], mid, top, a, limbs: 3 + Math.floor(R() * 2) });
        }
      } else {
        const lx = Math.cos(leanA) * leanAmt, lz = Math.sin(leanA) * leanAmt;
        const top = [lx, trunkH, lz];
        const mid = [lx * 0.35 + (R() - 0.5) * 0.12, trunkH * 0.42, lz * 0.35 + (R() - 0.5) * 0.12];
        tParts.push(buildTaperedBranch(
          [[0, -0.38, 0], [lx * 0.08, 0.55, lz * 0.08], mid, [lx * 0.75, trunkH * 0.72, lz * 0.75], top],
          arch === 2 ? 0.25 : 0.30, 0.062, lo ? 6 : 10, lo ? 5 : 9, barkDark, barkMid, 0.11
        ));
        leaders.push({ base: [0, 0, 0], mid, top, a: leanA, limbs: arch === 2 ? 5 + Math.floor(R() * 2) : 5 + Math.floor(R() * 3) });
      }

      // 4 grounded root flares (seeded rotation & length)
      const rootPhase = R() * Math.PI * 2;
      for (let r = 0; r < (lo ? 0 : 4); r++) {
        const ra = rootPhase + r * (Math.PI * 0.5) + (R() - 0.5) * 0.5;
        const rLen = 0.30 + R() * 0.14;
        const ca = Math.cos(ra), sa = Math.sin(ra);
        tParts.push(buildTaperedBranch(
          [[ca * 0.04, 0.34, sa * 0.04], [ca * (rLen * 0.62), 0.04, sa * (rLen * 0.62)], [ca * rLen, -0.38, sa * rLen]],
          0.135, 0.068, 6, 4, barkDark, barkMid, 0.03
        ));
      }

      const onLeader = (L, t) => {
        const it = 1 - t;
        return [
          it * it * L.base[0] + 2 * it * t * L.mid[0] + t * t * L.top[0],
          it * it * L.base[1] + 2 * it * t * L.mid[1] + t * t * L.top[1],
          it * it * L.base[2] + 2 * it * t * L.mid[2] + t * t * L.top[2]
        ];
      };

      for (const L of leaders) {
        const phase = R() * Math.PI * 2;
        for (let j = 0; j < L.limbs; j++) {
          const t = (arch === 2 ? 0.52 : 0.36) + (j / Math.max(1, L.limbs - 1)) * (arch === 2 ? 0.40 : 0.50) + (R() - 0.5) * 0.06;
          const [bx, by, bz] = onLeader(L, Math.min(0.95, t));
          let ang = arch === 1
            ? L.a + (R() - 0.5) * 2.2
            : phase + (j / L.limbs) * Math.PI * 2 + (R() - 0.5) * 0.75;
          if (arch === 3 && R() < 0.65) ang = leanA + (R() - 0.5) * 1.9; // crown pushed toward the lean
          const reach = (1.35 + R() * 0.70) * reachK * (1 - 0.30 * t) * (arch === 1 ? 0.82 : 1.0);
          const rise = (0.95 + R() * 0.55) * riseK;
          const r0 = (0.118 - 0.035 * t) * (arch === 1 ? 0.85 : 1.0);
          const ca = Math.cos(ang), sa = Math.sin(ang);
          const mx = bx + ca * reach * 0.58, my = by + rise * 0.22, mz = bz + sa * reach * 0.58;
          const ex = bx + ca * reach, ey = by + rise, ez = bz + sa * reach;
          tParts.push(buildTaperedBranch([[bx, by - 0.10, bz], [mx, my, mz], [ex, ey, ez]], r0, 0.030, lo ? 4 : 6, lo ? 3 : 5, barkDark, barkMid, 0.05));

          const sa1 = ang + 0.45 + R() * 0.3, sa2 = ang - 0.45 - R() * 0.3;
          const s1x = mx + Math.cos(sa1) * reach * (0.36 + R() * 0.18), s1y = my + rise * (0.50 + R() * 0.15), s1z = mz + Math.sin(sa1) * reach * (0.36 + R() * 0.18);
          const s2x = mx * 0.72 + bx * 0.28 + Math.cos(sa2) * reach * (0.34 + R() * 0.18), s2y = my + rise * (0.58 + R() * 0.15), s2z = mz * 0.72 + bz * 0.28 + Math.sin(sa2) * reach * (0.34 + R() * 0.18);
          tParts.push(buildTaperedBranch([[mx, my, mz], [s1x, s1y, s1z]], r0 * 0.58, 0.018, lo ? 3 : 5, lo ? 2 : 3, barkDark, barkMid));
          if (!lo) tParts.push(buildTaperedBranch([[mx * 0.72 + bx * 0.28, my + 0.06, mz * 0.72 + bz * 0.28], [s2x, s2y, s2z]], r0 * 0.54, 0.016, 5, 3, barkDark, barkMid));

          branchTips.push([ex, ey + 0.12, ez, 1.06 + R() * 0.26]);
          branchTips.push([s1x, s1y + 0.10, s1z, 0.92 + R() * 0.24]);
          if (R() > 0.22) branchTips.push([s2x, s2y + 0.10, s2z, 0.90 + R() * 0.22]);
        }
        // Crown cap clusters around each leader top (seeded asymmetric dome)
        const caps = arch === 1 ? 2 : 4 + Math.floor(R() * 2);
        branchTips.push([L.top[0], L.top[1] + 0.95 + R() * 0.3, L.top[2], 1.22 + R() * 0.2]);
        for (let c = 0; c < caps; c++) {
          const a = R() * Math.PI * 2, rr = (0.55 + R() * 0.55) * reachK;
          branchTips.push([L.top[0] + Math.cos(a) * rr, L.top[1] + 0.25 + R() * 0.45, L.top[2] + Math.sin(a) * rr, 0.98 + R() * 0.22]);
        }
      }
    }
    trunkGeo = mergeGeometries(tParts, false);
    tParts.forEach(p => p.dispose());
  }

  // ---- 2. Sunwind-Style 3D Solid Individual-Leaf Botanical Geometry (Deep Interior Shadow -> Sunlit Crown Depth!) ----
  const pal = isSakura
    ? [0x9e3f66, 0xd8769f, 0xf6b2d0, 0xffe8f2]
    : isGolden
    ? [0x74420e, 0xb8761c, 0xe8b240, 0xffe686]
    : isSnowPine
    ? [0x9ec0d4, 0xd8ebf7, 0xf2f8fd, 0xffffff]
    : isPine
    ? [0x4a944a, 0x62b358, 0x7fcd68, 0xa4e680]
    : isPalm
    ? [0x5ea844, 0x7bc250, 0x9cd85f, 0xc2ec76]
    : isWillow
    ? [0x264c1a, 0x4b802a, 0x7db33f, 0xc0de62]
    : isBush
    ? [0x244a18, 0x497d28, 0x78af3c, 0xb8da5c]
    : [0x254b19, 0x4d842c, 0x80b741, 0xc4e264];

  const cShadow = new T.Color(pal[0]);
  const cMid = new T.Color(pal[1]);
  const cLit = new T.Color(pal[2]);
  const cTip = new T.Color(pal[3]);

  const crownCenter = new T.Vector3(0, isBush ? 0.44 : isPoplar ? 3.85 : isPine ? 2.8 : 3.45, 0);
  // Seeded archetypes move their crowns around: shade each tree around its OWN crown centroid
  if (!isBush && !isPine && !isPalm && !isPoplar && branchTips.length) {
    let sx = 0, sy = 0, sz = 0;
    for (const [bx, by, bz] of branchTips) { sx += bx; sy += by; sz += bz; }
    crownCenter.set(sx / branchTips.length, sy / branchTips.length - 0.25, sz / branchTips.length);
  }
  const cards = [];
  const tmpV = new T.Vector3();
  const tmpN = new T.Vector3();
  const tmpC = new T.Color();

  // Direct flat-array buffers for ultra-fast solid 3D individual bent leaf blades (2 tris / leaf, zero GC churn!)
  const leafPos = [];
  const leafNorm = [];
  const leafUv = [];
  const leafCol = [];
  const _u = new T.Vector3(), _r = new T.Vector3(), _f = new T.Vector3();
  const _p0 = new T.Vector3(), _p1 = new T.Vector3(), _p2 = new T.Vector3(), _p3 = new T.Vector3();
  const _p4 = new T.Vector3(), _p5 = new T.Vector3();
  const _nA = new T.Vector3(), _nB = new T.Vector3(), _e1 = new T.Vector3(), _e2 = new T.Vector3();
  const _sunDir = ghibliWind.uSunDir.value;

  const _lobeN = new T.Vector3();
  const emit3DLeafBlade = (bx, by, bz, len, halfW, yaw, pitch, roll, seedIdx, rounded = false, clusterDepth = 1.0, clusterUp = 0.5, lcx = 0, lcy = 3.4, lcz = 0) => {
    const cy = Math.cos(yaw), sy = Math.sin(yaw);
    const cp = Math.cos(pitch), sp = Math.sin(pitch);
    const cr = Math.cos(roll), sr = Math.sin(roll);

    // Forward axis along leaf blade
    _f.set(cy * cp, sp, sy * cp);
    // Right axis perpendicular to forward + roll
    const rx0 = -sy, rz0 = cy;
    const ux0 = -cy * sp, uy0 = cp, uz0 = -sy * sp;
    _r.set(rx0 * cr + ux0 * sr, uy0 * sr, rz0 * cr + uz0 * sr);
    _u.set(ux0 * cr - rx0 * sr, uy0 * cr, uz0 * cr - rz0 * sr);

    // Genuine 3D V-folded arched ovate leaf blade (soft 6-vertex rounded botanical silhouette on hero trees, 4-vertex on distant LOD!)
    const wingCup = halfW * 0.24;
    const tipDroop = -len * 0.10;
    const ptAt = (out, fFrac, rScale, uOff) => out.set(
      bx + _f.x * (len * fFrac) + _r.x * (halfW * rScale) + _u.x * uOff,
      by + _f.y * (len * fFrac) + _r.y * (halfW * rScale) + _u.y * uOff,
      bz + _f.z * (len * fFrac) + _r.z * (halfW * rScale) + _u.z * uOff
    );

    _p0.set(bx, by, bz);
    ptAt(_p3, 1.0, 0.0, tipDroop);
    if (rounded) {
      ptAt(_p1, 0.34, -0.96, len * 0.12 + wingCup);
      ptAt(_p2, 0.34,  0.96, len * 0.12 + wingCup);
      ptAt(_p4, 0.72, -0.82, len * 0.07 + wingCup * 0.72);
      ptAt(_p5, 0.72,  0.82, len * 0.07 + wingCup * 0.72);
    } else {
      ptAt(_p1, 0.46, -1.0, len * 0.14 + wingCup);
      ptAt(_p2, 0.46,  1.0, len * 0.14 + wingCup);
    }

    // Compute per-half geometric normals + blend with PER-LOBE spherical pillow normal (sculpts billowing 3D clouds from ABOVE!)
    _e1.subVectors(_p1, _p0); _e2.subVectors(_p3, _p0); _nA.crossVectors(_e1, _e2).normalize();
    if (_nA.dot(_u) < 0) _nA.negate();
    _e1.subVectors(_p3, _p0); _e2.subVectors(_p2, _p0); _nB.crossVectors(_e1, _e2).normalize();
    if (_nB.dot(_u) < 0) _nB.negate();

    const mx = (_p0.x + _p3.x) * 0.5, my = (_p0.y + _p3.y) * 0.5, mz = (_p0.z + _p3.z) * 0.5;
    // Global crown outward vector
    tmpN.set(mx - crownCenter.x, my - crownCenter.y, mz - crownCenter.z);
    const dist = tmpN.length();
    if (dist < 1e-4) tmpN.set(0, 1, 0);
    else tmpN.divideScalar(dist);
    tmpN.y += 0.24;
    tmpN.normalize();

    // Local foliage pillow outward vector (makes EVERY branch cloud catch sun on its NW crest and fall into shadow on its SE valley!)
    _lobeN.set(mx - lcx, (my - lcy) * 1.15 + 0.12, mz - lcz);
    if (_lobeN.lengthSq() < 1e-5) _lobeN.copy(tmpN);
    else _lobeN.normalize();

    // Combined sculpted normal: 52% local cloud pillow + 24% global crown + 24% crisp individual leaf facet
    _lobeN.lerp(tmpN, 0.32).normalize();
    _nA.lerp(_lobeN, 0.74).normalize();
    _nB.lerp(_lobeN, 0.74).normalize();

    const hMin = isBush ? 0.0 : isPoplar ? 1.35 : 1.75;
    const hSpan = isBush ? 0.92 : isPoplar ? 5.25 : 3.55;
    const hFrac = T.MathUtils.clamp((my - hMin) / hSpan, 0, 1);
    const rAO = T.MathUtils.clamp(dist / (isBush ? 0.72 : isPoplar ? 1.15 : 2.15), 0.22, 1.0);
    // Use per-lobe sculpted sunBias so each foliage pillow shows crisp bright sunlit crest vs shaded valley from ABOVE!
    const lobeSun = T.MathUtils.clamp(_lobeN.dot(_sunDir) * 0.5 + 0.5, 0, 1);
    const leafVar = (hash(seedIdx * 31 + 7) - 0.5) * 0.18;
    const tone = T.MathUtils.clamp(
      hFrac * 0.28 + lobeSun * 0.34 + rAO * 0.16 + clusterDepth * 0.16 + clusterUp * 0.16 + leafVar - 0.10,
      0, 1
    );

    if (tone < 0.34) tmpC.lerpColors(cShadow, cMid, tone / 0.34);
    else if (tone < 0.72) tmpC.lerpColors(cMid, cLit, (tone - 0.34) / 0.38);
    else tmpC.lerpColors(cLit, cTip, (tone - 0.72) / 0.28);

    // Subtle per-leaf warm/cool hue micro-shift + inner-cavity darkening for sculptural 3D volume
    const cavityAO = 0.72 + 0.28 * clusterDepth;
    const warmShift = (hash(seedIdx * 47 + 13) - 0.5) * 0.09;
    const rBase = T.MathUtils.clamp(tmpC.r * (1 + warmShift) * cavityAO, 0, 1);
    const gBase = T.MathUtils.clamp(tmpC.g * (1 + warmShift * 0.35) * cavityAO, 0, 1);
    const bBase = T.MathUtils.clamp(tmpC.b * (1 - warmShift * 0.55) * (0.78 + 0.22 * clusterDepth), 0, 1);

    const pushV = (p, n, u, v, shade) => {
      leafPos.push(p.x, p.y, p.z);
      leafNorm.push(n.x, n.y, n.z);
      leafUv.push(u, v);
      leafCol.push(rBase * shade, gBase * shade, bBase * shade);
    };

    if (rounded) {
      // Soft rounded botanical ovate leaf (4 tris: organic rounded shoulders & gentle curved tip!)
      pushV(_p0, _nA, 0.5, 0.0, 0.84); pushV(_p1, _nA, 0.0, 0.35, 0.98); pushV(_p4, _nA, 0.1, 0.72, 1.04);
      pushV(_p0, _nA, 0.5, 0.0, 0.84); pushV(_p4, _nA, 0.1, 0.72, 1.04); pushV(_p3, _nA, 0.5, 1.0,  1.08);
      pushV(_p0, _nB, 0.5, 0.0, 0.84); pushV(_p3, _nB, 0.5, 1.0,  1.08); pushV(_p5, _nB, 0.9, 0.72, 0.99);
      pushV(_p0, _nB, 0.5, 0.0, 0.84); pushV(_p5, _nB, 0.9, 0.72, 0.99); pushV(_p2, _nB, 1.0, 0.35, 0.92);
    } else {
      // Tri 1: stem -> left shoulder -> sunlit tip
      pushV(_p0, _nA, 0.5, 0.0, 0.85); pushV(_p1, _nA, 0.0, 0.45, 0.99); pushV(_p3, _nA, 0.5, 1.0, 1.08);
      // Tri 2: stem -> sunlit tip -> right shoulder
      pushV(_p0, _nB, 0.5, 0.0, 0.85); pushV(_p3, _nB, 0.5, 1.0, 1.08); pushV(_p2, _nB, 1.0, 0.45, 0.94);
    }
  };

  // Thin woody twigs (Sunwind-style: every leaf hangs off a visible slender twig instead of floating in the air!)
  const twigParts = [];
  const _tc = new T.Vector3();

  // Builds a rich 2-shell 3D botanical foliage puff (dark inner core leaves + bright sculpted outer sunlit canopy leaves!)
  // twigs > 0: grows that many slender 3D twigs radiating out of the branch tip, and threads the outer leaves along them.
  const addLeafSpray3D = (cx, cy, cz, rad, count, leafLenMin, leafLenMax, seedBase, rounded = false, twigs = 0) => {
    const golden = 2.399963229728653;
    const twigList = [];
    if (twigs > 0) {
      // Outward bias away from crown centre so twigs fan out toward the sunlit shell
      _tc.set(cx - crownCenter.x, (cy - crownCenter.y) * 0.6 + 0.35, cz - crownCenter.z);
      if (_tc.lengthSq() < 1e-4) _tc.set(0, 1, 0);
      _tc.normalize();
      for (let j = 0; j < twigs; j++) {
        const s = seedBase * 977 + j * 31;
        const fy = 0.92 - 1.40 * ((j + 0.5) / twigs);            // +0.92 (up) .. -0.48 (slightly drooping)
        const fr = Math.sqrt(Math.max(0, 1 - fy * fy));
        const fa = j * golden + hash(s) * 0.6;
        let dx = Math.cos(fa) * fr, dy = fy, dz = Math.sin(fa) * fr;
        dx += _tc.x * 0.55; dy += _tc.y * 0.40; dz += _tc.z * 0.55;
        const dl = Math.hypot(dx, dy, dz) || 1;
        dx /= dl; dy /= dl; dz /= dl;
        const tl = rad * (0.78 + hash(s + 1) * 0.26);
        const ex = cx + dx * tl, ey = cy + dy * tl - tl * 0.10, ez = cz + dz * tl;
        // Gentle natural arch: rises a touch near the base, droops slightly toward the tip
        const mx = cx + dx * tl * 0.5, my = cy + dy * tl * 0.5 + tl * 0.06, mz = cz + dz * tl * 0.5;
        twigParts.push(buildTaperedBranch([[cx, cy - 0.04, cz], [mx, my, mz], [ex, ey, ez]], 0.026, 0.007, 3, 2, 0xc8bdb0, 0xe2d6c6));
        twigList.push({ sx: cx, sy: cy, sz: cz, mx, my, mz, ex, ey, ez, dx, dy, dz });
      }
    }
    for (let k = 0; k < count; k++) {
      const s = seedBase * 131 + k * 17;
      const t = (k + 0.5) / count;
      // 30% inner shaded core leaves (deep 3D backing!) + 70% crisp sculpted outer sunlit foliage shell!
      const isInner = (k % 10) < 3;
      const len = (leafLenMin + hash(s + 6) * (leafLenMax - leafLenMin)) * (isInner ? 1.15 : 1.0);
      const halfW = len * (0.33 + hash(s + 7) * 0.12);

      if (twigList.length && !isInner) {
        // Thread this leaf onto a twig: base sits ON the twig, blade splays sideways & droops like a real petiole
        const tw = twigList[k % twigList.length];
        const u = 0.32 + 0.68 * hash(s + 11);
        const iu = 1 - u;
        // Quadratic bezier point along the twig
        const bx = iu * iu * tw.sx + 2 * iu * u * tw.mx + u * u * tw.ex;
        const by = iu * iu * tw.sy + 2 * iu * u * tw.my + u * u * tw.ey;
        const bz = iu * iu * tw.sz + 2 * iu * u * tw.mz + u * u * tw.ez;
        const side = (k & 1) ? 1 : -1;
        const twigYaw = Math.atan2(tw.dz, tw.dx);
        const yaw = twigYaw + side * (0.55 + hash(s + 3) * 0.55);
        const pitch = Math.asin(T.MathUtils.clamp(tw.dy, -1, 1)) * 0.45 - 0.22 + (hash(s + 4) - 0.5) * 0.55;
        const roll = side * (0.25 + hash(s + 5) * 0.55);
        const rN = 0.58 + 0.42 * u;
        emit3DLeafBlade(bx, by, bz, len, halfW, yaw, pitch, roll, s, rounded, rN, T.MathUtils.clamp(tw.dy * 0.5 + 0.5, 0, 1), cx, cy, cz);
        continue;
      }

      const rNorm = isInner ? (0.14 + 0.42 * hash(s + 1)) : (0.58 + 0.42 * Math.pow(hash(s + 1), 0.55));
      const rShell = rad * rNorm;
      const yUnit = 1.0 - 2.0 * t; // +1 top -> -1 bottom
      const rRing = Math.sqrt(Math.max(0.0, 1.0 - yUnit * yUnit));
      const theta = k * golden + (hash(s + 2) - 0.5) * 0.52;

      const ox = Math.cos(theta) * rRing * rShell;
      const oy = yUnit * rShell * 0.72;
      const oz = Math.sin(theta) * rRing * rShell;

      // Natural outward radiating leaf direction + organic droop & twist
      const yaw = Math.atan2(oz, ox) + (hash(s + 3) - 0.5) * 0.95;
      const pitch = yUnit * 0.46 - 0.14 + (hash(s + 4) - 0.5) * 0.58;
      const roll = (hash(s + 5) - 0.5) * 1.08;

      emit3DLeafBlade(
        cx + ox, cy + oy, cz + oz, len, halfW, yaw, pitch, roll, s, rounded,
        rNorm, yUnit * 0.5 + 0.5, cx, cy, cz
      );
    }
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
    // True 3D SOLID VOLUMETRIC ALPINE SPRUCE & SNOW PINE (densely overlapping drooping 3D bough whorls — lush full silhouette, ZERO bare pole gaps & ZERO fishbone cones!)
    const pineDark = new T.Color(isSnowPine ? 0x1e4437 : 0x153e23);
    const pineMid  = new T.Color(isSnowPine ? 0x356854 : 0x296832);
    const pineLit  = new T.Color(isSnowPine ? 0x569274 : 0x4e963f);
    const pineTip  = new T.Color(isSnowPine ? 0x86bea0 : 0x80c254);
    const snowColA = new T.Color(0xcde2f2);
    const snowColB = new T.Color(0xffffff);

    // Sculpted 3D drooping spruce bough frond (deeply arched volume with shaded underside + flared feathery silhouette)
    const emitPinePad3D = (ox, oy, oz, yaw, len, wid, thick, droop, hFrac, seedIdx, isSnowCap = false) => {
      const ca = Math.cos(yaw), sa = Math.sin(yaw);
      const sx = -sa, sz = ca;
      const midL = len * 0.50;
      const tipY = oy - droop;
      const midY = oy - droop * 0.32 + thick * 0.52;
      const sideY = oy - droop * 0.54 - thick * 0.12;

      const v0 = [ox, oy + thick * 0.30, oz];
      const v1 = [ox + ca * midL, midY, oz + sa * midL];
      const v2 = [ox + ca * (len * 0.62) - sx * wid, sideY, oz + sa * (len * 0.62) - sz * wid];
      const v3 = [ox + ca * (len * 0.62) + sx * wid, sideY, oz + sa * (len * 0.62) + sz * wid];
      const v4 = [ox + ca * len, tipY, oz + sa * len];
      const vBot = [ox + ca * (len * 0.45), oy - droop * 0.56 - thick * 0.68, oz + sa * (len * 0.45)];

      // Outward-and-upward volumetric spruce normals so sunlit side glows bright emerald/snow while shaded flank stays deep forest green!
      const nL = new T.Vector3(ca * 0.54 - sx * 0.46, 0.70, sa * 0.54 - sz * 0.46).normalize();
      const nR = new T.Vector3(ca * 0.54 + sx * 0.46, 0.70, sa * 0.54 + sz * 0.46).normalize();
      const nTop = new T.Vector3(ca * 0.46, 0.86, sa * 0.46).normalize();
      const nUnder = new T.Vector3(ca * 0.35, -0.82, sa * 0.35).normalize();

      const sunDot = T.MathUtils.clamp(nTop.dot(_sunDir) * 0.5 + 0.5, 0, 1);
      const j = (hash(seedIdx * 29 + 11) - 0.5) * 0.14;
      const tone = T.MathUtils.clamp(hFrac * 0.38 + sunDot * 0.46 + j, 0, 1);

      if (isSnowCap) {
        tmpC.lerpColors(snowColA, snowColB, T.MathUtils.clamp(sunDot * 0.65 + hFrac * 0.35, 0, 1));
      } else {
        if (tone < 0.34) tmpC.lerpColors(pineDark, pineMid, tone / 0.34);
        else if (tone < 0.72) tmpC.lerpColors(pineMid, pineLit, (tone - 0.34) / 0.38);
        else tmpC.lerpColors(pineLit, pineTip, (tone - 0.72) / 0.28);
      }
      const cr = tmpC.r, cg = tmpC.g, cb = tmpC.b;

      const pushP = (p, n, shade) => {
        leafPos.push(p[0], p[1], p[2]);
        leafNorm.push(n.x, n.y, n.z);
        leafUv.push(0.5, 0.5);
        leafCol.push(cr * shade, cg * shade, cb * shade);
      };

      // Top left & right arched sunlit bough faces (4 tris)
      pushP(v0, nL, 0.78); pushP(v2, nL, 0.96); pushP(v1, nTop, 1.04);
      pushP(v1, nTop, 1.04); pushP(v2, nL, 0.96); pushP(v4, nL, 1.10);
      pushP(v0, nR, 0.76); pushP(v1, nTop, 1.04); pushP(v3, nR, 0.92);
      pushP(v1, nTop, 1.04); pushP(v4, nR, 1.08); pushP(v3, nR, 0.92);
      // Shaded lower bough underside belly (2 tris -> solid closed 3D bough volume from below!)
      if (!isSnowCap) {
        pushP(v0, nUnder, 0.54); pushP(vBot, nUnder, 0.48); pushP(v2, nUnder, 0.68);
        pushP(v0, nUnder, 0.54); pushP(v3, nUnder, 0.66); pushP(vBot, nUnder, 0.48);
      }
    };

    // 10 densely overlapping drooping whorls (hero) / 8 whorls (distant) — deep overlap eliminates ALL bare pole gaps!
    const tierSpecs = distant
      ? [
          [1.55, 1.72, 6, 0.62, 0.78, 0.00],
          [2.05, 1.54, 6, 0.56, 0.72, 0.52],
          [2.54, 1.35, 6, 0.50, 0.64, 1.05],
          [3.02, 1.15, 5, 0.45, 0.56, 1.58],
          [3.48, 0.95, 5, 0.40, 0.48, 2.10],
          [3.92, 0.74, 5, 0.34, 0.42, 2.62],
          [4.34, 0.54, 4, 0.28, 0.34, 3.15],
          [4.74, 0.36, 4, 0.22, 0.26, 3.68]
        ]
      : [
          [1.48, 1.78, 7, 0.60, 0.80, 0.00],
          [1.92, 1.62, 7, 0.56, 0.74, 0.44],
          [2.36, 1.44, 7, 0.52, 0.68, 0.88],
          [2.78, 1.26, 6, 0.48, 0.60, 1.32],
          [3.20, 1.08, 6, 0.43, 0.54, 1.78],
          [3.60, 0.90, 6, 0.38, 0.46, 2.24],
          [3.98, 0.72, 5, 0.34, 0.40, 2.70],
          [4.34, 0.54, 5, 0.28, 0.32, 3.16],
          [4.68, 0.38, 4, 0.23, 0.26, 3.62],
          [4.98, 0.24, 4, 0.17, 0.20, 4.08]
        ];

    tierSpecs.forEach(([yTier, reach, count, wid, droop, phase], ti) => {
      const hFrac = T.MathUtils.clamp((yTier - 1.0) / 4.4, 0, 1);
      for (let b = 0; b < count; b++) {
        const s = ti * 53 + b * 19 + 11;
        const a = phase + (b / count) * Math.PI * 2 + (hash(s) - 0.5) * 0.24;
        const lenJ = reach * (0.88 + hash(s + 1) * 0.24);
        const yJ = yTier + (hash(s + 2) - 0.5) * 0.12;
        const thick = 0.28 - hFrac * 0.12;
        const wJ = wid * (0.90 + hash(s + 3) * 0.20);
        emitPinePad3D(0, yJ, 0, a, lenJ, wJ, thick, droop, hFrac, s, false);
        if (isSnowPine) {
          // Generous thick 3D alpine snow blanket resting seamlessly on top of each overlapping bough!
          emitPinePad3D(0, yJ + thick * 0.26, 0, a, lenJ * 0.90, wJ * 0.86, thick * 0.68, droop * 0.88, hFrac, s + 500, true);
        }
      }
    });
    // Seamless conical evergreen crown spire blending color-matched right into the upper spruce whorl
    const spireTop = [0, 5.32, 0];
    const spireBaseY = 4.62, spireR = 0.28;
    const spireC = isSnowPine ? snowColB : pineLit;
    const spireC2 = isSnowPine ? snowColA : pineMid;
    for (let k = 0; k < 5; k++) {
      const a0 = (k / 5) * Math.PI * 2 + 0.2;
      const a1 = ((k + 1) / 5) * Math.PI * 2 + 0.2;
      const p0 = [Math.cos(a0) * spireR, spireBaseY, Math.sin(a0) * spireR];
      const p1 = [Math.cos(a1) * spireR, spireBaseY, Math.sin(a1) * spireR];
      const am = (a0 + a1) * 0.5;
      const sn = new T.Vector3(Math.cos(am) * 0.72, 0.69, Math.sin(am) * 0.72).normalize();
      const sLit = 0.78 + 0.28 * T.MathUtils.clamp(sn.dot(_sunDir) * 0.5 + 0.5, 0, 1);
      // Outward CCW: spireTop -> p1 -> p0
      leafPos.push(...spireTop, ...p1, ...p0);
      leafNorm.push(sn.x, sn.y, sn.z, sn.x, sn.y, sn.z, sn.x, sn.y, sn.z);
      leafUv.push(0.5, 1, 1, 0, 0, 0);
      leafCol.push(
        spireC.r * sLit, spireC.g * sLit, spireC.b * sLit,
        spireC2.r * sLit, spireC2.g * sLit, spireC2.b * sLit,
        spireC2.r * sLit, spireC2.g * sLit, spireC2.b * sLit
      );
    }
  } else if (isPoplar) {
    // Tall slender Sunwind Italian Poplar built from real 3D rounded ovate leaf blades!
    for (let ring = 0; ring < 9; ring++) {
      const t = ring / 8;
      const y = 1.85 + t * 4.55;
      const rad = (0.78 - Math.abs(t - 0.40) * 0.62) * 1.12;
      const cnt = distant ? 10 : (ring > 7 ? 42 : 76);
      addLeafSpray3D(0, y, 0, rad, cnt, distant ? 0.48 : 0.20, distant ? 0.72 : 0.32, 100 + ring, !distant);
    }
    addLeafSpray3D(0, 6.55, 0, 0.45, distant ? 8 : 34, distant ? 0.42 : 0.18, distant ? 0.62 : 0.28, 299, !distant);
  } else if (isBush) {
    // Lush 3D solid rounded-leaf botanical shrub (ZERO paper cards on building hedges & campus gardens!)
    const blobs = [
      [0, 0.44, 0, 0.64], [0.36, 0.36, 0.18, 0.52], [-0.35, 0.35, -0.16, 0.50],
      [0.18, 0.38, -0.34, 0.48], [-0.18, 0.36, 0.34, 0.46]
    ];
    blobs.forEach(([bx, by, bz, br], i) => {
      addLeafSpray3D(bx, by, bz, br, 24, 0.15, 0.24, 300 + i, true);
    });
  } else if (distant) {
    // Full lush sculpted 3D multi-lobe meadow/hillside oak (unified style with Campus oaks, ZERO sparse jagged origami triangles!)
    branchTips.forEach(([lx, ly, lz, s], i) => {
      addLeafSpray3D(lx, ly, lz, s * 0.95, 30, 0.30, 0.48, 500 + i + variant * 89, true);
    });
  } else {
    // Hero Sunwind-style 3D deciduous oak / sakura / golden / willow crown: 7 slender woody twigs per branch tip carrying the leaves!
    branchTips.forEach(([lx, ly, lz, s], i) => {
      addLeafSpray3D(lx, ly, lz, s * 0.92, 50, 0.23, 0.37, 600 + i + variant * 97, true, 7);
    });
    if (isWillow) {
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        addLeafSpray3D(Math.cos(a) * 1.55, 2.05, Math.sin(a) * 1.55, 0.78, 30, 0.22, 0.34, 700 + i, true, 4);
      }
    }
  }

  // Merge the slender twigs into the bark trunk mesh (same bark material, still 1 draw call per species)
  if (twigParts.length) {
    const parts = trunkGeo ? [trunkGeo, ...twigParts] : twigParts;
    const merged = mergeGeometries(parts, false);
    if (merged) {
      if (trunkGeo) trunkGeo.dispose();
      trunkGeo = merged;
    }
    twigParts.forEach(p => p.dispose());
  }

  let canopyGeo;
  if (leafPos.length > 0) {
    canopyGeo = new T.BufferGeometry();
    canopyGeo.setAttribute('position', new T.Float32BufferAttribute(leafPos, 3));
    canopyGeo.setAttribute('normal', new T.Float32BufferAttribute(leafNorm, 3));
    canopyGeo.setAttribute('uv', new T.Float32BufferAttribute(leafUv, 2));
    canopyGeo.setAttribute('color', new T.Float32BufferAttribute(leafCol, 3));
  } else {
    canopyGeo = mergeGeometries(cards, false);
    cards.forEach(c => c.dispose());
  }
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
