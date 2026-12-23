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
import {ghibliWindTSL, attachGhibliLeafTSL, attachTreeBillboardTSL} from './tsl-shaders/tsl-nature.js';

export const ghibliWind = ghibliWindTSL;

const hash = n => {
  let x = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b);
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35);
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
};

let _leafTex = null;
let _pineNeedleTex = null;
let _barkTex = null;
let _barkNorTex = null;
let _pineTex = null;
let _snowPineTex = null;
let _palmTex = null;
let _palmBarkMat = null;
let _leafMat = null;
let _pineMat = null;
let _snowPineMat = null;
let _palmMat = null;
let _barkMat = null;
const _treeBillboardMats = new Map();
const _bakedImpostorTex = new Map();
const _bakedImpostorAspect = new Map();

/**
 * Registers a live GPU-photographed 3D `ez-tree` RenderTarget texture + exact physical aspect ratio
 * for distant 2D tree billboards (called once at boot by `ez-tree-baker.js`).
 */
export function setBakedTreeImpostor(kind, texture, aspect) {
  if (!kind || !texture) return;
  _bakedImpostorTex.set(kind, texture);
  if (Number.isFinite(aspect) && aspect > 0.2 && aspect < 2.5) {
    _bakedImpostorAspect.set(kind, aspect);
  }
  const existing = _treeBillboardMats.get(kind);
  if (existing) {
    existing.map = texture;
    existing.needsUpdate = true;
  }
}

export function getBakedTreeImpostorAspect(kind, fallback = 0.72) {
  return _bakedImpostorAspect.get(kind) ?? fallback;
}

/**
 * 256x256 painted Ghibli-Sunwind 2D Tree Billboard textures ('pine' | 'snowpine' | 'oak' | 'sakura')
 * for ultra-lightweight distant forests (2 triangles / tree via GPU camera-facing TSL billboarding).
 */
function createTreeBillboardTexture(kind = 'pine') {
  if (typeof document === 'undefined') return null;
  const S = 256;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, S, S);

  if (kind === 'pine' || kind === 'snowpine') {
    const isSnow = kind === 'snowpine';
    // Woody spruce trunk anchored cleanly at bottom center (y=252)
    ctx.fillStyle = '#5c4938';
    ctx.beginPath();
    ctx.moveTo(118, 252);
    ctx.lineTo(138, 252);
    ctx.lineTo(133, 180);
    ctx.lineTo(123, 180);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#8a735c';
    ctx.fillRect(122, 184, 5, 67);

    // Organic painterly drooping spruce boughs (asymmetrical feathery clusters — ZERO even horizontal zebra bars!)
    const deepC = isSnow ? '#1b4a36' : '#1b4f2b';
    const midC  = isSnow ? '#2d6d4d' : '#31793c';
    const litC  = isSnow ? '#4a8e68' : '#56a446';
    const tipC  = isSnow ? '#d4eaf8' : '#8bc958';
    const hiC   = isSnow ? '#f8fcff' : '#bae484';

    const drawCluster = (cx, cy, r, ang, col, seedIdx) => {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(ang);
      ctx.fillStyle = col;
      // Paint 5 feathery needle leaflets fanning organically downward/outward
      for (let k = 0; k < 5; k++) {
        const a = (k - 2) * 0.28 + (hash(seedIdx * 17 + k) - 0.5) * 0.16;
        const len = r * (0.78 + hash(seedIdx * 23 + k) * 0.42);
        const wid = r * (0.34 + hash(seedIdx * 31 + k) * 0.16);
        ctx.save();
        ctx.rotate(a);
        ctx.beginPath();
        ctx.moveTo(0, -wid * 0.7);
        ctx.quadraticCurveTo(len * 0.65, -wid * 0.4, len, wid * 0.25);
        ctx.quadraticCurveTo(len * 0.45, wid * 0.85, 0, wid * 0.5);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
      ctx.restore();
    };

    // 1. Solid organic evergreen inner mass (irregular jagged conifer silhouette, no hollow gaps)
    const levels = 14;
    for (let lv = 0; lv < levels; lv++) {
      const t = lv / (levels - 1); // 0 = base (y=218), 1 = apex (y=22)
      const y = 218 - t * 194;
      const halfSpan = (84 * Math.pow(1 - t, 0.86) + 8) * (0.90 + hash(lv * 41) * 0.20);
      const boughR = 18 + (1 - t) * 16;
      const count = Math.max(3, Math.round(7 - t * 4));
      for (let b = 0; b < count; b++) {
        const u = count > 1 ? (b / (count - 1)) * 2 - 1 : 0; // -1..+1
        const jx = (hash(lv * 53 + b * 19) - 0.5) * 14;
        const jy = (hash(lv * 29 + b * 37) - 0.5) * 10;
        const px = 128 + u * halfSpan * 0.85 + jx;
        const py = y + Math.abs(u) * (10 + (1 - t) * 10) + jy;
        const dirAng = u >= 0 ? (0.35 + u * 0.45) : (Math.PI - 0.35 + u * 0.45);
        drawCluster(px, py + 4, boughR * 1.05, dirAng, deepC, lv * 100 + b * 11);
        drawCluster(px, py, boughR * 0.92, dirAng, midC, lv * 100 + b * 11 + 3);
      }
    }

    // 2. Painterly sunlit bough highlights (or dappled alpine snow pillows on upper-outer branches!)
    for (let lv = 0; lv < levels; lv++) {
      const t = lv / (levels - 1);
      const y = 215 - t * 194;
      const halfSpan = (80 * Math.pow(1 - t, 0.88) + 6) * (0.90 + hash(lv * 41) * 0.20);
      const boughR = 13 + (1 - t) * 12;
      const count = Math.max(2, Math.round(6 - t * 3.5));
      for (let b = 0; b < count; b++) {
        const u = count > 1 ? (b / (count - 1)) * 2 - 1 : 0;
        const rSkip = hash(lv * 73 + b * 23);
        if (isSnow && t < 0.22 && rSkip < 0.42) continue; // Keep deep green lower skirt peeking under snow!
        const jx = (hash(lv * 61 + b * 13) - 0.5) * 13;
        const jy = (hash(lv * 47 + b * 31) - 0.5) * 9;
        const px = 128 + u * halfSpan * 0.80 + jx;
        const py = y + Math.abs(u) * (8 + (1 - t) * 8) + jy;
        const dirAng = u >= 0 ? (0.28 + u * 0.42) : (Math.PI - 0.28 + u * 0.42);
        if (!isSnow) {
          drawCluster(px, py - 2, boughR * 0.85, dirAng, t > 0.35 || rSkip > 0.45 ? litC : midC, lv * 200 + b * 17);
          if (t > 0.48 || (rSkip > 0.62 && t > 0.18)) {
            drawCluster(px, py - 5, boughR * 0.58, dirAng, t > 0.72 ? hiC : tipC, lv * 300 + b * 19);
          }
        } else {
          // Soft organic snow tufts resting asymmetrically on sunlit upper bough faces (like ez-tree pine-snow!)
          drawCluster(px, py - 3, boughR * 0.76, dirAng, tipC, lv * 200 + b * 17);
          if (t > 0.28 || rSkip > 0.45) {
            drawCluster(px, py - 6, boughR * 0.54, dirAng, hiC, lv * 300 + b * 19);
          }
        }
      }
    }
    // Natural slender pine spire tip
    drawCluster(128, 17, 13, -Math.PI * 0.5, isSnow ? '#e4f3ff' : litC, 901);
    drawCluster(128, 12, 9, -Math.PI * 0.5, hiC, 907);
  } else {
    // Lush multi-lobe Ghibli Oak / Sakura silhouette matching ez-tree Oak Medium proportions!
    const isSakura = kind === 'sakura';
    const pal = isSakura
      ? { core: '#79468c', mid: '#b674c2', sun: '#eab4ee', hi: '#fff0fb' }
      : { core: '#2d7232', mid: '#509e3c', sun: '#9cd454', hi: '#eefad0' };

    // Forked warm bark trunk anchored cleanly at bottom center (y=252)
    ctx.strokeStyle = '#6c5642';
    ctx.lineCap = 'round';
    ctx.lineWidth = 17;
    ctx.beginPath(); ctx.moveTo(128, 250); ctx.lineTo(128, 162); ctx.stroke();
    ctx.lineWidth = 10;
    ctx.beginPath(); ctx.moveTo(128, 182); ctx.lineTo(94, 138); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(128, 178); ctx.lineTo(164, 136); ctx.stroke();
    ctx.strokeStyle = '#9e886e';
    ctx.lineWidth = 5;
    ctx.beginPath(); ctx.moveTo(125, 248); ctx.lineTo(125, 166); ctx.stroke();

    // Organic sculpted crown puffs (back deep layer -> mid canopy -> sunlit upper clusters -> pale leaf sparkles)
    const lobes = [
      [128, 132, 62], [82, 136, 48], [174, 134, 48], [62, 108, 42], [194, 106, 42],
      [96, 86, 48], [160, 84, 48], [128, 62, 50], [82, 64, 34], [174, 64, 34],
      [128, 106, 54], [108, 44, 30], [148, 44, 30]
    ];
    const paintSpray = (cx, cy, r, count, col, seedBase) => {
      ctx.fillStyle = col;
      for (let i = 0; i < count; i++) {
        const a = hash(seedBase + i * 17) * Math.PI * 2;
        const d = Math.sqrt(hash(seedBase + i * 29)) * r;
        const px = cx + Math.cos(a) * d;
        const py = cy + Math.sin(a) * d * 0.88;
        const lr = 7 + hash(seedBase + i * 43) * 11;
        ctx.beginPath();
        ctx.ellipse(px, py, lr, lr * 0.74, a, 0, Math.PI * 2);
        ctx.fill();
      }
    };
    lobes.forEach(([lx, ly, lr], idx) => paintSpray(lx, ly + 8, lr * 0.96, 16, pal.core, 100 + idx * 97));
    lobes.forEach(([lx, ly, lr], idx) => paintSpray(lx, ly, lr * 0.92, 18, pal.mid, 500 + idx * 83));
    lobes.forEach(([lx, ly, lr], idx) => {
      if (ly < 130) paintSpray(lx, ly - 8, lr * 0.78, 14, pal.sun, 900 + idx * 71);
    });
    lobes.forEach(([lx, ly, lr], idx) => {
      if (ly < 100) paintSpray(lx, ly - 14, lr * 0.56, 8, pal.hi, 1400 + idx * 59);
    });
  }

  const tex = new T.CanvasTexture(c);
  tex.colorSpace = T.SRGBColorSpace;
  tex.minFilter = T.LinearMipmapLinearFilter;
  tex.magFilter = T.LinearFilter;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Shared GPU Camera-Facing 2D Billboard Material for distant world forests (`pine` | `snowpine` | `oak` | `sakura`).
 * Uses 2 triangles/tree, respects scene.fog + Day/Night lighting + directional sun shading + breeze sway!
 */
export function getTreeBillboardMaterial(kind = 'pine') {
  if (_treeBillboardMats.has(kind)) return _treeBillboardMats.get(kind);
  const mapTex = _bakedImpostorTex.get(kind) || createTreeBillboardTexture(kind);
  const mat = attachTreeBillboardTSL(new T.MeshStandardNodeMaterial({
    map: mapTex,
    alphaTest: 0.34,
    color: 0xffffff,
    side: T.DoubleSide,
    roughness: 0.82,
    metalness: 0.0
  }), {
    sway: (kind === 'pine' || kind === 'snowpine') ? 0.18 : 0.24,
    tiltMax: (kind === 'pine' || kind === 'snowpine') ? 0.36 : 0.44,
    kindKey: kind
  });
  mat.name = `ghibli-tree-billboard-${kind}`;
  mat.userData.noDedup = true;
  _treeBillboardMats.set(kind, mat);
  return mat;
}

/**
 * Builds a base-anchored 1x1 unit quad (2 triangles) with upward dome normals (0, 1, 0)
 * for camera-facing 2D tree billboard `InstancedMesh`es.
 */
export function createTreeBillboardQuadGeo() {
  const g = new T.PlaneGeometry(1, 1);
  g.translate(0, 0.5, 0);
  const n = g.attributes.normal;
  for (let i = 0; i < n.count; i++) n.setXYZ(i, 0, 1, 0);
  n.needsUpdate = true;
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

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
  _leafTex.anisotropy = 4;
  _leafTex.needsUpdate = true;
  return _leafTex;
}

/**
 * 512x512 lacy airy Pine bough needle-cluster texture (UV v=0 inner twig stem -> v=1 outer upturned branch tip).
 * Fine radiating needle tufts with ~50% open sky gaps along branching woody sub-shoots (matches Eastern White / Scots Pine
 * reference photo: airy lacy needle tufts, ZERO flat fern combs and ZERO opaque green flame blobs!).
/**
 * High-resolution 1024x1024 Authentic Botanical Pine Bough Spray Texture (`getPineNeedleClusterTexture`).
 * Replaces circular starburst tufts with true directional forward-swept conifer needle fascicles
 * branching asymmetrically along curved woody shoots (herringbone/chevron feathery pine boughs),
 * matching Eastern White / Scots Pine foliage both up close and across mipmap distances.
 */
export function getPineNeedleClusterTexture() {
  if (_pineNeedleTex) return _pineNeedleTex;
  if (typeof document === 'undefined') return null;
  const S = 1024;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, S, S);

  // Evaluate quadratic Bezier point & normalized forward tangent at t in [0..1]
  const evalQuad = (p0, p1, p2, t) => {
    const mt = 1 - t;
    const x = mt * mt * p0[0] + 2 * mt * t * p1[0] + t * t * p2[0];
    const y = mt * mt * p0[1] + 2 * mt * t * p1[1] + t * t * p2[1];
    let dx = 2 * mt * (p1[0] - p0[0]) + 2 * t * (p2[0] - p1[0]);
    let dy = 2 * mt * (p1[1] - p0[1]) + 2 * t * (p2[1] - p1[1]);
    const len = Math.hypot(dx, dy) || 1;
    return { x, y, tx: dx / len, ty: dy / len };
  };

  // Asymmetric, naturally curved conifer bough skeleton (base at bottom-center (512, 978) -> tip at (508, 72))
  const shoots = [
    // Main central woody leader shoot
    { p0: [512, 978], p1: [506, 560], p2: [510, 82],  w0: 11.5, w1: 2.6, nLen: 74, dens: 78, seed: 101, startT: 0.08 },
    // Lower alternating primary lateral shoots (wide feathery pine bough fan)
    { p0: [510, 868], p1: [345, 795], p2: [148, 668], w0: 7.4,  w1: 2.0, nLen: 68, dens: 62, seed: 211, startT: 0.04 },
    { p0: [511, 838], p1: [678, 762], p2: [872, 628], w0: 7.2,  w1: 2.0, nLen: 68, dens: 62, seed: 307, startT: 0.04 },
    // Sub-branchlets forking forward off lower lateral shoots (realistic branching silhouette!)
    { p0: [358, 792], p1: [272, 712], p2: [188, 565], w0: 4.5,  w1: 1.6, nLen: 56, dens: 44, seed: 401, startT: 0.05 },
    { p0: [305, 760], p1: [204, 744], p2: [108, 720], w0: 4.0,  w1: 1.5, nLen: 52, dens: 36, seed: 449, startT: 0.06 },
    { p0: [662, 760], p1: [754, 678], p2: [842, 535], w0: 4.5,  w1: 1.6, nLen: 56, dens: 44, seed: 503, startT: 0.05 },
    { p0: [718, 726], p1: [818, 712], p2: [912, 686], w0: 4.0,  w1: 1.5, nLen: 52, dens: 36, seed: 557, startT: 0.06 },
    // Mid-height alternating lateral shoots
    { p0: [508, 688], p1: [348, 608], p2: [165, 458], w0: 6.4,  w1: 1.8, nLen: 64, dens: 56, seed: 607, startT: 0.04 },
    { p0: [509, 646], p1: [672, 568], p2: [856, 422], w0: 6.2,  w1: 1.8, nLen: 64, dens: 56, seed: 709, startT: 0.04 },
    // Sub-twigs off mid lateral shoots
    { p0: [358, 602], p1: [298, 502], p2: [248, 376], w0: 3.8,  w1: 1.4, nLen: 50, dens: 38, seed: 811, startT: 0.05 },
    { p0: [664, 562], p1: [726, 464], p2: [778, 344], w0: 3.8,  w1: 1.4, nLen: 50, dens: 38, seed: 907, startT: 0.05 },
    // Upper alternating lateral shoots tapering into pointed pine candle-tip
    { p0: [507, 492], p1: [386, 412], p2: [256, 286], w0: 5.0,  w1: 1.6, nLen: 56, dens: 46, seed: 1013, startT: 0.04 },
    { p0: [509, 448], p1: [634, 370], p2: [762, 248], w0: 5.0,  w1: 1.6, nLen: 56, dens: 46, seed: 1109, startT: 0.04 },
    { p0: [508, 318], p1: [430, 250], p2: [356, 162], w0: 3.8,  w1: 1.4, nLen: 48, dens: 34, seed: 1217, startT: 0.04 },
    { p0: [510, 286], p1: [586, 222], p2: [656, 138], w0: 3.8,  w1: 1.4, nLen: 48, dens: 34, seed: 1307, startT: 0.04 }
  ];

  // Draw directional forward-swept tapered pine needle fascicles (pointed needle tips + zero outer dark halo!)
  const drawTaperedNeedle = (sx, sy, mx, my, ex, ey, halfW, fillCol) => {
    const dx = ex - sx, dy = ey - sy;
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len, ny = dx / len;
    const midW = halfW * 0.62;
    const tipW = Math.max(0.22, halfW * 0.14);
    ctx.fillStyle = fillCol;
    ctx.beginPath();
    ctx.moveTo(sx + nx * halfW, sy + ny * halfW);
    ctx.quadraticCurveTo(mx + nx * midW, my + ny * midW, ex + nx * tipW, ey + ny * tipW);
    ctx.lineTo(ex - nx * tipW, ey - ny * tipW);
    ctx.quadraticCurveTo(mx - nx * midW, my - ny * midW, sx - nx * halfW, sy - ny * halfW);
    ctx.closePath();
    ctx.fill();
  };

  const drawShootNeedles = (sh, pass) => {
    const count = Math.round(sh.dens * pass.densityMult);
    for (let i = 0; i < count; i++) {
      const u = i / Math.max(1, count - 1);
      const t = sh.startT + u * (1.0 - sh.startT);
      const pt = evalQuad(sh.p0, sh.p1, sh.p2, t);
      const baseAng = Math.atan2(pt.ty, pt.tx);

      // Taper needle length & sweep angle tightly toward the pointed shoot tip (classic conifer silhouette!)
      const tipFactor = u > 0.72 ? (1.0 - ((u - 0.72) / 0.28) * 0.46) : (0.82 + 0.18 * Math.sin(u * Math.PI));
      const tipAngleNarrow = u > 0.70 ? (1.0 - ((u - 0.70) / 0.30) * 0.56) : 1.0;

      // Alternate left (-1) and right (+1) needle fascicles
      for (const side of [-1, 1]) {
        const sKey = sh.seed * 17 + i * 31 + (side > 0 ? 7 : 19) + pass.seedOff;
        const h1 = hash(sKey);
        const h2 = hash(sKey + 13);
        const h3 = hash(sKey + 29);

        const bundleCount = pass.bundle;
        for (let b = 0; b < bundleCount; b++) {
          const hb = hash(sKey + b * 47 + 5);
          const spreadRad = (pass.angMin + (pass.angMax - pass.angMin) * (0.25 * h1 + 0.75 * hb)) * tipAngleNarrow;
          const ang = baseAng + side * spreadRad;
          const len = sh.nLen * tipFactor * pass.lenMult * (0.76 + h2 * 0.40) * (b === 0 ? 1.0 : 0.90);

          const offR = (h3 - 0.5) * 3.2;
          const sx = pt.x - pt.ty * offR + pt.tx * (b * 2.2);
          const sy = pt.y + pt.tx * offR + pt.ty * (b * 2.2);
          const ex = sx + Math.cos(ang) * len;
          const ey = sy + Math.sin(ang) * len;
          const bend = side * len * (0.09 + (h1 - 0.5) * 0.07);
          const mx = (sx + ex) * 0.5 - Math.sin(ang) * bend;
          const my = (sy + ey) * 0.5 + Math.cos(ang) * bend;

          const pIdx = Math.min(pass.pal.length - 1, Math.floor(u * 0.85 + h3 * (pass.pal.length - 0.4)));
          const halfW = pass.lw * 0.5 * (0.78 + h2 * 0.38) * (0.85 + 0.15 * tipFactor);
          drawTaperedNeedle(sx, sy, mx, my, ex, ey, halfW, pass.pal[Math.max(0, pIdx)]);
        }
      }

      // Terminal apical needle cluster pointing forward at the very tip of each shoot
      if (i === count - 1) {
        for (let k = -2; k <= 2; k++) {
          const hk = hash(sh.seed * 53 + k * 19 + pass.seedOff);
          const ang = baseAng + k * 0.12 + (hk - 0.5) * 0.07;
          const len = sh.nLen * pass.lenMult * (0.60 - Math.abs(k) * 0.05 + hk * 0.18);
          const ex = pt.x + Math.cos(ang) * len;
          const ey = pt.y + Math.sin(ang) * len;
          drawTaperedNeedle(pt.x, pt.y, (pt.x + ex) * 0.5, (pt.y + ey) * 0.5, ex, ey, pass.lw * 0.44, pass.pal[pass.pal.length - 1]);
        }
      }
    }
  };

  // Pass 1: Compact shadowed inner needle bed tucked tightly along the woody core (SHORTER so it NEVER forms an outer dark/green outline!)
  const passCore = {
    densityMult: 0.92, bundle: 2, lenMult: 0.72, angMin: 0.24, angMax: 0.74, lw: 4.0, seedOff: 0,
    pal: ['#939b91', '#a0a89d', '#adb4aa']
  };
  for (const sh of shoots) drawShootNeedles(sh, passCore);

  // Draw crisp woody pine branchlets nestled subtly inside the inner needle core
  ctx.lineCap = 'round';
  for (const sh of shoots) {
    const steps = 10;
    for (let s = 0; s < steps; s++) {
      const t0 = s / steps, t1 = (s + 1) / steps;
      const a = evalQuad(sh.p0, sh.p1, sh.p2, t0);
      const b = evalQuad(sh.p0, sh.p1, sh.p2, t1);
      ctx.strokeStyle = s < 4 ? '#6b5746' : '#7d6855';
      ctx.lineWidth = sh.w0 + (sh.w1 - sh.w0) * ((t0 + t1) * 0.5);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
  }

  // Pass 2: Main lush tapered pine needle body (neutral light sage-white so species vertex colors control green vs snow cleanly!)
  const passMid = {
    densityMult: 1.05, bundle: 2, lenMult: 0.96, angMin: 0.24, angMax: 0.88, lw: 3.0, seedOff: 4000,
    pal: ['#c6cfc3', '#d2dbd0', '#dce4da', '#e5ede3']
  };
  for (const sh of shoots) drawShootNeedles(sh, passMid);

  // Pass 3: LONGEST fine sunlit outer needle tips extending cleanly past the inner core (zero dark/green outer border!)
  const passTip = {
    densityMult: 0.86, bundle: 2, lenMult: 1.12, angMin: 0.18, angMax: 0.94, lw: 2.15, seedOff: 8000,
    pal: ['#e7eee5', '#eff5ed', '#f7fbf6']
  };
  for (const sh of shoots) drawShootNeedles(sh, passTip);

  // 4-pass RGB alpha-edge color bleeding (dilation into alpha=0 border pixels)
  // Eliminates dark/green mipmap & bilinear edge halos on WebGPU alphaTest cutouts!
  const img = ctx.getImageData(0, 0, S, S);
  const data = img.data;
  const totalPx = S * S;
  let mask = new Uint8Array(totalPx);
  for (let p = 0; p < totalPx; p++) {
    if (data[p * 4 + 3] >= 24) mask[p] = 1;
  }
  for (let iter = 0; iter < 4; iter++) {
    const nextMask = new Uint8Array(mask);
    for (let y = 1; y < S - 1; y++) {
      const row = y * S;
      for (let x = 1; x < S - 1; x++) {
        const p = row + x;
        if (mask[p]) continue;
        let r = 0, g = 0, b = 0, cnt = 0;
        const n0 = p - 1, n1 = p + 1, n2 = p - S, n3 = p + S;
        if (mask[n0]) { r += data[n0 * 4]; g += data[n0 * 4 + 1]; b += data[n0 * 4 + 2]; cnt++; }
        if (mask[n1]) { r += data[n1 * 4]; g += data[n1 * 4 + 1]; b += data[n1 * 4 + 2]; cnt++; }
        if (mask[n2]) { r += data[n2 * 4]; g += data[n2 * 4 + 1]; b += data[n2 * 4 + 2]; cnt++; }
        if (mask[n3]) { r += data[n3 * 4]; g += data[n3 * 4 + 1]; b += data[n3 * 4 + 2]; cnt++; }
        if (cnt > 0) {
          const i4 = p * 4;
          data[i4] = Math.round(r / cnt);
          data[i4 + 1] = Math.round(g / cnt);
          data[i4 + 2] = Math.round(b / cnt);
          nextMask[p] = 1;
        }
      }
    }
    mask = nextMask;
  }
  ctx.putImageData(img, 0, 0);

  _pineNeedleTex = new T.CanvasTexture(c);
  _pineNeedleTex.colorSpace = T.SRGBColorSpace;
  _pineNeedleTex.anisotropy = 4;
  _pineNeedleTex.needsUpdate = true;
  return _pineNeedleTex;
}

/** 256x512 seamless warm light grey-brown grooved wood bark texture (bright readable ridges like Sunwind Photo 2, never black!). */
function getBarkTexture() {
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
  _barkTex.anisotropy = 4;
  _barkTex.needsUpdate = true;
  return _barkTex;
}

/** 256x512 Sobel tangent-space normal map derived from getBarkTexture() (NoColorSpace per threejs-textures). */
function getBarkNormalTexture() {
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
  _barkNorTex.anisotropy = 4;
  _barkNorTex.needsUpdate = true;
  return _barkNorTex;
}

/**
 * 512x512 seamless wrap-around drooping alpine spruce/pine bough skirt texture (v=1 top collar -> v=0 feathery tips).
 * Replaces old round pom-pom starbursts with layered downward-sweeping feathered evergreen branches!
 */
function getPineBoughTexture() {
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
  _pineTex.anisotropy = 4;
  _pineTex.needsUpdate = true;
  return _pineTex;
}

/** 512x512 snow-laden alpine spruce skirt (frosted emerald drooping tips blanketed under thick white snow pillows). */
function getSnowPineBoughTexture() {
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
  _snowPineTex.anisotropy = 4;
  _snowPineTex.needsUpdate = true;
  return _snowPineTex;
}

/**
 * 1024x1024 Photoreal Botanical Coconut Palm Frond Texture (matches real coastal Cocos nucifera!):
 * - Tapered warm yellow-green central rachis spine
 * - 54 pairs of long, slender, pointed ribbon leaflets with realistic sky gaps, subtle natural irregularity & central midribs
 * - 4-pass RGB alpha-edge color bleeding dilation to eliminate dark/green mipmap halos
 */
function getPalmFrondTexture() {
  if (_palmTex) return _palmTex;
  if (typeof document === 'undefined') return null;
  const W = 1024, H = 1024;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, W, H);

  // Bold sunlit yellow-green central rachis spine (matches real Cocos nucifera petiole!)
  for (let s = 0; s < 32; s++) {
    const t0 = s / 32, t1 = (s + 1) / 32;
    const y0 = 1014 - t0 * 994, y1 = 1014 - t1 * 994;
    const w = 24 * (1 - t0 * 0.78);
    ctx.strokeStyle = t0 < 0.25 ? '#c8d63e' : (t0 < 0.65 ? '#a8cc38' : '#c4e052');
    ctx.lineWidth = Math.max(4.0, w);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(W * 0.5, y0);
    ctx.lineTo(W * 0.5, y1);
    ctx.stroke();
  }

  // 36 bold, lush, feathery coconut palm leaflet pairs (wide enough to stay crisp & lush at all mipmap distances!)
  const pairs = 36;
  for (let i = 0; i < pairs; i++) {
    const t = i / (pairs - 1); // 0 = base near crownshaft, 1 = frond tip
    const y = 932 - t * 892;
    const env = Math.sin(Math.pow(t, 0.66) * Math.PI * 0.94 + 0.12);
    const jitter = ((Math.sin(i * 19.7) * 0.5 + 0.5) - 0.5) * 0.12;
    const len = (95 + env * 395) * (1.0 + jitter);
    // Natural sweeping V-angle along the rachis with drooping outer tips
    const fwd = 44 + t * 115 + (1 - env) * 22;
    const baseW = 14.5 + env * 8.5; // lush, readable coconut leaflet ribbons!

    for (const side of [-1, 1]) {
      const sideVar = (Math.sin(i * 13.3 + side * 2.1) * 0.5 + 0.5);
      const l = len * (0.94 + sideVar * 0.12);
      const tipX = W * 0.5 + side * l;
      const tipY = y - fwd * (0.72 + sideVar * 0.26);
      const ctrlX = W * 0.5 + side * l * 0.52;
      const ctrlY = y - fwd * 1.02;

      // Rich sunlit coconut palm emerald -> warm sunlit lime tips
      const g = ctx.createLinearGradient(W * 0.5, y, tipX, tipY);
      if (i % 3 === 0) {
        g.addColorStop(0, '#72ab36');
        g.addColorStop(0.55, '#8ec944');
        g.addColorStop(1, '#c2e868');
      } else {
        g.addColorStop(0, '#5a9932');
        g.addColorStop(0.55, '#78ba3c');
        g.addColorStop(1, '#a8dc58');
      }
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(W * 0.5, y + baseW * 0.54);
      ctx.quadraticCurveTo(ctrlX, ctrlY - baseW * 0.58, tipX, tipY);
      ctx.quadraticCurveTo(ctrlX, ctrlY + baseW * 0.62, W * 0.5, y - baseW * 0.44);
      ctx.closePath();
      ctx.fill();

      // Crisp pale yellow-green central leaflet midrib
      ctx.strokeStyle = 'rgba(232, 248, 155, 0.72)';
      ctx.lineWidth = 2.0;
      ctx.beginPath();
      ctx.moveTo(W * 0.5, y);
      ctx.quadraticCurveTo(ctrlX, ctrlY, tipX, tipY);
      ctx.stroke();
    }
  }

  // 4-pass RGB alpha-edge bleeding dilation to prevent dark/green mipmap halo on transparent edges
  const img = ctx.getImageData(0, 0, W, H);
  const d = img.data;
  for (let pass = 0; pass < 4; pass++) {
    const src = new Uint8ClampedArray(d);
    for (let y = 1; y < H - 1; y++) {
      for (let x = 1; x < W - 1; x++) {
        const idx = (y * W + x) * 4;
        if (src[idx + 3] > 20) continue;
        let r = 0, g = 0, b = 0, n = 0;
        const nbs = [idx - 4, idx + 4, idx - W * 4, idx + W * 4];
        for (const ni of nbs) {
          if (src[ni + 3] > 20) { r += src[ni]; g += src[ni + 1]; b += src[ni + 2]; n++; }
        }
        if (n > 0) { d[idx] = r / n; d[idx + 1] = g / n; d[idx + 2] = b / n; }
      }
    }
  }
  ctx.putImageData(img, 0, 0);

  _palmTex = new T.CanvasTexture(c);
  _palmTex.colorSpace = T.SRGBColorSpace;
  _palmTex.anisotropy = 4;
  _palmTex.needsUpdate = true;
  return _palmTex;
}

/**
 * Dedicated Horizontal-Ringed Coconut Palm Bark Material (weathered coastal grey-brown with crisp leaf-scar rings,
 * completely distinct from vertical oak/pine bark!).
 */
export function getGhibliPalmBarkMaterial() {
  if (_palmBarkMat) return _palmBarkMat;
  if (typeof document === 'undefined') {
    _palmBarkMat = new T.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.90, metalness: 0.0 });
    return _palmBarkMat;
  }
  const W = 256, H = 512;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#d4c9b8';
  ctx.fillRect(0, 0, W, H);

  // Horizontal closely-spaced coconut leaf-scar rings (đốt dừa ngang rõ nét)
  const rings = 34;
  const step = H / rings;
  for (let i = 0; i < rings; i++) {
    const y = i * step;
    const shade = ((i * 37) % 15) - 7;
    ctx.fillStyle = `rgb(${208 + shade}, ${196 + shade}, ${178 + shade})`;
    ctx.fillRect(0, y, W, step);
    // Crisp recessed scar crease at the bottom of each ring
    ctx.beginPath();
    for (let x = 0; x <= W; x += 16) {
      const wy = y + step * 0.82 + Math.sin((x / W) * Math.PI * 2 + i * 0.7) * 1.6;
      if (x === 0) ctx.moveTo(x, wy); else ctx.lineTo(x, wy);
    }
    ctx.lineWidth = 3.0;
    ctx.strokeStyle = 'rgba(72, 58, 44, 0.72)';
    ctx.stroke();
    // Sunlit pale rim ridge just above the scar crease
    ctx.beginPath();
    for (let x = 0; x <= W; x += 16) {
      const wy = y + step * 0.60 + Math.sin((x / W) * Math.PI * 2 + i * 0.7) * 1.6;
      if (x === 0) ctx.moveTo(x, wy); else ctx.lineTo(x, wy);
    }
    ctx.lineWidth = 2.0;
    ctx.strokeStyle = 'rgba(244, 238, 226, 0.62)';
    ctx.stroke();
  }
  // Fine vertical coastal fibrous striations
  for (let i = 0; i < 90; i++) {
    const x = (i * 29) % W;
    ctx.fillStyle = i % 2 ? 'rgba(65,55,44,0.12)' : 'rgba(220,210,196,0.10)';
    ctx.fillRect(x, 0, 1.5, H);
  }

  const tex = new T.CanvasTexture(c);
  tex.colorSpace = T.SRGBColorSpace;
  tex.wrapS = T.RepeatWrapping;
  tex.wrapT = T.RepeatWrapping;
  tex.repeat.set(1, 3.0);
  tex.anisotropy = 4;
  tex.needsUpdate = true;

  _palmBarkMat = new T.MeshStandardNodeMaterial({
    map: tex,
    vertexColors: true,
    roughness: 0.90,
    metalness: 0.0
  });
  return _palmBarkMat;
}

/**
 * AAA Botanical Foliage Shader (threejs-shaders + vegetation-artist):
 * - Unique customProgramCacheKey per species variant
 * - True world-space instanced position (instanceMatrix applied!)
 * - Two-layer forest wind hierarchy (macro travelling grove gust + tip flutter, trunk=0 -> tips=1)
 * - Spherical dome-blended canopy normals + inner-crown AO (eliminates harsh flat crossed-card seams!)
 * - Linear HDR backlit & wrap subsurface translucency injected BEFORE <opaque_fragment> (proper ACES tone-mapping!)
 */
function attachGhibliLeafShader(mat, opts = {}) {
  return attachGhibliLeafTSL(mat, opts);
}

export function getGhibliCanopyMaterial() {
  if (_leafMat) return _leafMat;
  // Sunwind-grade 100% SOLID OPAQUE 3D individual-leaf material (ZERO flat paper alpha-cutout cards, FULL Early-Z GPU speed!)
  _leafMat = attachGhibliLeafShader(new T.MeshStandardNodeMaterial({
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
  _pineMat = attachGhibliLeafShader(new T.MeshStandardNodeMaterial({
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
  _snowPineMat = attachGhibliLeafShader(new T.MeshStandardNodeMaterial({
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
  _palmMat = attachGhibliLeafShader(new T.MeshStandardNodeMaterial({
    map: getPalmFrondTexture(),
    alphaTest: 0.28,
    side: T.DoubleSide,
    vertexColors: true,
    roughness: 0.64,
    metalness: 0.0
  }), { sway: 0.078, key: 'palm', domeY: 3.6, domeR: 2.4, normalBlend: 0.42, sssStrength: 0.48, sssTint: [0.88, 0.94, 0.28] });
  return _palmMat;
}

export function getGhibliBarkMaterial() {
  if (_barkMat) return _barkMat;
  _barkMat = new T.MeshStandardNodeMaterial({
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
  const palmCrown = [0.46, 3.52, 0.12];

  if (!isBush) {
    const tParts = [];
    if (isPalm) {
      // Gracefully curving coastal coconut palm trunk (natural ~5.5-6.5m scaled height matching campus trees!) + fibrous crownshaft + coconuts
      tParts.push(buildTaperedBranch(
        [[0, -0.30, 0], [0.14, 1.15, 0.04], [0.34, 2.35, 0.09], palmCrown],
        0.22, 0.115, 6, 7, barkDark, barkMid, 0.04
      ));
      // Fibrous tan/brown palm crownshaft collar right beneath the emerging yellow-green petioles
      const sheathGeo = new T.CylinderGeometry(0.22, 0.15, 0.42, 7).toNonIndexed();
      sheathGeo.translate(palmCrown[0], palmCrown[1] - 0.10, palmCrown[2]);
      const sc = new T.Color(0x9a8262);
      const sCols = new Float32Array(sheathGeo.attributes.position.count * 3);
      for (let k = 0; k < sheathGeo.attributes.position.count; k++) {
        sCols[k * 3] = sc.r; sCols[k * 3 + 1] = sc.g; sCols[k * 3 + 2] = sc.b;
      }
      sheathGeo.setAttribute('color', new T.BufferAttribute(sCols, 3));
      tParts.push(sheathGeo);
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

  // ---- 2. Sunwind-Style 3D Solid Individual-Leaf Botanical Geometry (Harmonized 1:1 with Campus ez-tree luminous palette!) ----
  const pal = isSakura
    ? [0x824c94, 0xba78c6, 0xecb8f0, 0xfff2fc]
    : isGolden
    ? [0x7e8a2e, 0xb8ba3c, 0xecde64, 0xfffad0]
    : isSnowPine
    ? [0xb8d4e8, 0xdff0fb, 0xf4faff, 0xffffff]
    : isPine
    ? [0x2f7636, 0x4b9940, 0x82c852, 0xc8eb7e]
    : isPalm
    ? [0x4c963c, 0x72bc4c, 0xa2dc5e, 0xdcf492]
    : isWillow
    ? [0x327c38, 0x54a446, 0x9cd85c, 0xeaf8ce]
    : isBush
    ? [0x347c32, 0x58a63c, 0xa2d854, 0xedf9cf]
    : [0x347c32, 0x58a63c, 0xa4da56, 0xf0fad4];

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
    // 14 gracefully arched 3D V-folded pinnate coconut palm fronds (matches real coastal Cocos nucifera!)
    const buildArchedFrond = (yaw, len, wid, rise, droop, seedIdx) => {
      const segs = 6;
      const pos = [], uvs = [], norm = [], colArr = [], idx = [];
      const ca = Math.cos(yaw), sa = Math.sin(yaw);
      const sx = -sa, sz = ca;
      const fc0 = new T.Color(0x92c44c), fc1 = new T.Color(0xbce26a), fc2 = new T.Color(0xebf7b0);
      for (let i = 0; i <= segs; i++) {
        const t = i / segs;
        const dist = t * len;
        const archY = Math.sin(t * Math.PI * 0.74) * rise - Math.pow(t, 1.85) * droop;
        const cx = palmCrown[0] + ca * dist;
        const cy = palmCrown[1] + archY;
        const cz = palmCrown[2] + sa * dist;
        const hw = wid * 0.5;
        const vFold = wid * 0.16;
        pos.push(
          cx - sx * hw, cy - vFold, cz - sz * hw,
          cx,           cy + vFold * 0.42, cz,
          cx + sx * hw, cy - vFold, cz + sz * hw
        );
        uvs.push(0, t, 0.5, t, 1, t);
        norm.push(
          -sx * 0.30, 0.95, -sz * 0.30,
          0, 1, 0,
          sx * 0.30, 0.95, sz * 0.30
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
    // Lower sweeping coastal fronds (8 lush arched fronds)
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + 0.14 + (hash(i * 19) - 0.5) * 0.16;
      buildArchedFrond(a, 2.45 + hash(i * 23) * 0.32, 1.56, 0.58, 1.12, i + 1);
    }
    // Upper sun-catching young crown fronds (6 lively upward-sweeping fronds)
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + 0.48 + (hash(i * 29) - 0.5) * 0.14;
      buildArchedFrond(a, 1.92 + hash(i * 31) * 0.24, 1.32, 1.12, 0.50, i + 20);
    }
  } else if (isPine) {
    // Unified 3D SOLID VOLUMETRIC ALPINE SPRUCE & SNOW PINE (exact same lush green spruce species & lifted luminous lighting as ez-tree;
    // snowpine adds a soft frosted snow blanket cleanly on top of each bough!)
    const pineDark = new T.Color(0x2d7236);
    const pineMid  = new T.Color(0x4b9940);
    const pineLit  = new T.Color(0x82c852);
    const pineTip  = new T.Color(0xd2f08a);
    const snowColA = new T.Color(0xdcecf8);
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
      pushP(v0, nL, 0.88); pushP(v2, nL, 1.00); pushP(v1, nTop, 1.08);
      pushP(v1, nTop, 1.08); pushP(v2, nL, 1.00); pushP(v4, nL, 1.14);
      pushP(v0, nR, 0.86); pushP(v1, nTop, 1.08); pushP(v3, nR, 0.98);
      pushP(v1, nTop, 1.08); pushP(v4, nR, 1.12); pushP(v3, nR, 0.98);
      // Soft luminous lower bough underside (never pitch black!)
      if (!isSnowCap) {
        pushP(v0, nUnder, 0.80); pushP(vBot, nUnder, 0.76); pushP(v2, nUnder, 0.86);
        pushP(v0, nUnder, 0.80); pushP(v3, nUnder, 0.84); pushP(vBot, nUnder, 0.76);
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
          // Soft frosted snow blanket resting cleanly ABOVE each overlapping bough!
          emitPinePad3D(0, yJ + thick * 0.42, 0, a, lenJ * 0.86, wJ * 0.84, thick * 0.62, droop * 0.84, hFrac, s + 500, true);
        }
      }
    });
    // Soft tucked evergreen crown tuft (color-matched to upper whorl — no bright neon cap!)
    const spireTop = [0, 5.10, 0];
    const spireBaseY = 4.34, spireR = 0.32;
    const spireC = isSnowPine ? snowColB : pineMid;
    const spireC2 = isSnowPine ? snowColA : pineDark;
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
