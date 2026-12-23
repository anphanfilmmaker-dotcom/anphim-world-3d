/**
 * sunwind-craft.js
 * Shared Sunwind / Studio Ghibli procedural PBR materials (512x512 seamless CanvasTextures + BumpMaps):
 *  1. Packed-earth country dirt road & trail loop (multi-octave FBM soil, wheel-track ruts, fine gravel, mossy edges)
 *  2. Warm cedar timber planks & rustic logs (for Flower Hill stairs, handrails, barn siding & cottage beams)
 *  3. Terracotta overlapping Mediterranean/Ghibli clay roof tiles (with bump depth)
 */
import * as T from 'three';
import { getArchPalette } from './shared-materials.js';

function hash2(ix, iy, seed = 17) {
  const n = Math.sin(ix * 127.1 + iy * 311.7 + seed * 74.7) * 43758.5453123;
  return n - Math.floor(n);
}

/** Seamlessly tileable periodic 2D value noise in [0, 1]. */
function tileNoise(u, v, periodX, periodY, seed = 17) {
  const x = u * periodX, y = v * periodY;
  const x0 = Math.floor(x), y0 = Math.floor(y);
  const fx = x - x0, fy = y - y0;
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const ix0 = ((x0 % periodX) + periodX) % periodX;
  const ix1 = (ix0 + 1) % periodX;
  const iy0 = ((y0 % periodY) + periodY) % periodY;
  const iy1 = (iy0 + 1) % periodY;
  const a = hash2(ix0, iy0, seed);
  const b = hash2(ix1, iy0, seed);
  const c = hash2(ix0, iy1, seed);
  const d = hash2(ix1, iy1, seed);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

function tileFbm(u, v, px, py, seed = 17) {
  return (
    tileNoise(u, v, px, py, seed) * 0.50 +
    tileNoise(u, v, px * 2, py * 2, seed + 31) * 0.28 +
    tileNoise(u, v, px * 4, py * 4, seed + 67) * 0.14 +
    tileNoise(u, v, px * 8, py * 8, seed + 113) * 0.08
  );
}

let _dirtCache = null;

/**
 * Generates seamless 512x512 Sunwind packed-earth dirt road textures (Color + BumpMap)
 * with rich brown-ochre FBM soil, depressed tire/wheel ruts, fine irregular pebbles, and soft edge feathering.
 */
export function getSunwindDirtMaterials() {
  if (_dirtCache) return _dirtCache;

  const buildDirtPair = ({ withTracks = true, edgeAlphaFade = false, repeatX = 1, repeatY = 1, seed = 19 }) => {
    const W = 512, H = 512;
    const colC = document.createElement('canvas');
    colC.width = W; colC.height = H;
    const cCtx = colC.getContext('2d');
    const cImg = cCtx.createImageData(W, H);

    const bmpC = document.createElement('canvas');
    bmpC.width = W; bmpC.height = H;
    const bCtx = bmpC.getContext('2d');
    const bImg = bCtx.createImageData(W, H);

    const cd = cImg.data, bd = bImg.data;

    for (let y = 0; y < H; y++) {
      const v = y / H; // Across road width (0 = edge, 0.5 = center, 1 = edge)
      // Two realistic depressed bicycle/cart wheel-track ruts at v=0.28 and v=0.72
      const rutL = Math.exp(-Math.pow((v - 0.28) / 0.075, 2));
      const rutR = Math.exp(-Math.pow((v - 0.72) / 0.075, 2));
      const rutMask = withTracks ? Math.min(1, rutL + rutR) : 0;
      const vergeMask = Math.pow(Math.abs(v - 0.5) * 2, 2.8);

      for (let x = 0; x < W; x++) {
        const u = x / W; // Along road length
        const fMacro = tileFbm(u, v, 4, 4, seed);
        const fMid = tileFbm(u, v, 12, 12, seed + 53);
        const fMicro = tileNoise(u, v, 64, 64, seed + 97);
        const fGrit = tileNoise(u, v, 128, 128, seed + 149);

        // Subtle cross-tread imprint inside wheel ruts (like Sunwind bicycle/cart dirt lanes!)
        const treadWave = withTracks ? (0.5 + 0.5 * Math.sin((u * 38 + Math.sin(v * 20) * 0.25) * Math.PI * 2)) : 0;
        const treadDent = rutMask * (0.35 + 0.65 * treadWave);

        // Bright, natural sunlit Sunwind sandy country earth (#d9c39c <-> #c4a97d <-> #ebd9b8) — clean organic soil, NO wheel ruts!
        let r = 216 + (fMacro - 0.5) * 34 + (fMid - 0.5) * 24 + (fMicro - 0.5) * 14;
        let g = 194 + (fMacro - 0.5) * 30 + (fMid - 0.5) * 20 + (fMicro - 0.5) * 12;
        let b = 154 + (fMacro - 0.5) * 24 + (fMid - 0.5) * 16 + (fMicro - 0.5) * 10;

        // Subtle fine irregular pebbles (natural sandy grit, never dark mud)
        if (fGrit > 0.86 && fMid > 0.44) {
          const st = (fGrit - 0.86) / 0.14;
          r += st * 28; g += st * 26; b += st * 22;
        } else if (fGrit < 0.08 && fMicro < 0.34) {
          r -= 16; g -= 14; b -= 11;
        }

        // Gentle earthy-mossy edge tint blending seamlessly into sunny green grass
        if (vergeMask > 0.38) {
          const mv = Math.min(1, (vergeMask - 0.38) / 0.62) * (0.45 + 0.55 * fMid);
          r = r * (1 - mv * 0.24) + 134 * mv * 0.24;
          g = g * (1 - mv * 0.14) + 162 * mv * 0.14;
          b = b * (1 - mv * 0.26) + 74  * mv * 0.26;
        }

        // Crisp irregular ragged grass-encroaching edge (organic country path border, NOT a blurry spray-paint fade!)
        let alpha = 255;
        if (edgeAlphaFade) {
          const edgeDist = Math.min(v, 1 - v);
          const jagged = 0.045 + fMid * 0.075 + fMicro * 0.025;
          const fade = Math.max(0, Math.min(1, (edgeDist - jagged) / 0.045));
          alpha = Math.round(fade * fade * (3 - 2 * fade) * 255);
        }

        const idx = (y * W + x) * 4;
        cd[idx]     = Math.max(0, Math.min(255, Math.round(r)));
        cd[idx + 1] = Math.max(0, Math.min(255, Math.round(g)));
        cd[idx + 2] = Math.max(0, Math.min(255, Math.round(b)));
        cd[idx + 3] = alpha;

        // Height/bump value: depressed ruts + gritty pebbles + soil undulations
        const hVal = Math.max(0, Math.min(255, Math.round(
          128 + (fMacro - 0.5) * 60 + (fMid - 0.5) * 55 + (fMicro - 0.5) * 40 - treadDent * 52 + (fGrit > 0.87 ? 55 : 0)
        )));
        bd[idx] = bd[idx + 1] = bd[idx + 2] = hVal;
        bd[idx + 3] = 255;
      }
    }

    cCtx.putImageData(cImg, 0, 0);
    bCtx.putImageData(bImg, 0, 0);

    const map = new T.CanvasTexture(colC);
    map.colorSpace = T.SRGBColorSpace;
    map.wrapS = T.RepeatWrapping;
    map.wrapT = edgeAlphaFade ? T.ClampToEdgeWrapping : T.RepeatWrapping;
    map.repeat.set(repeatX, repeatY);
    map.anisotropy = 4;

    const bumpMap = new T.CanvasTexture(bmpC);
    bumpMap.wrapS = map.wrapS;
    bumpMap.wrapT = map.wrapT;
    bumpMap.repeat.set(repeatX, repeatY);
    bumpMap.anisotropy = 4;

    return { map, bumpMap };
  };

  const roadPair = buildDirtPair({ withTracks: false, edgeAlphaFade: false, repeatX: 1, repeatY: 1, seed: 19 });
  const loopPair = buildDirtPair({ withTracks: false, edgeAlphaFade: true, repeatX: 10, repeatY: 1, seed: 47 });
  const trailPair = buildDirtPair({ withTracks: false, edgeAlphaFade: true, repeatX: 1, repeatY: 1, seed: 61 });
  const stepPair = buildDirtPair({ withTracks: false, edgeAlphaFade: false, repeatX: 1, repeatY: 1, seed: 83 });

  _dirtCache = {
    road: new T.MeshStandardMaterial({
      map: roadPair.map,
      bumpMap: roadPair.bumpMap,
      bumpScale: 0.11,
      roughness: 0.94,
      metalness: 0.0
    }),
    walk: new T.MeshStandardMaterial({
      map: stepPair.map,
      bumpMap: stepPair.bumpMap,
      bumpScale: 0.09,
      color: 0xf7efe0,
      roughness: 0.93,
      metalness: 0.0
    }),
    trailLoop: new T.MeshStandardMaterial({
      map: loopPair.map,
      bumpMap: loopPair.bumpMap,
      bumpScale: 0.10,
      transparent: true,
      depthWrite: false,
      side: T.DoubleSide,
      roughness: 0.94,
      metalness: 0.0,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2
    }),
    trailRibbon: new T.MeshStandardMaterial({
      map: trailPair.map,
      bumpMap: trailPair.bumpMap,
      bumpScale: 0.11,
      transparent: true,
      depthWrite: false,
      side: T.DoubleSide,
      roughness: 0.94,
      metalness: 0.0,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2
    }),
    stepDirt: new T.MeshStandardMaterial({
      map: stepPair.map,
      bumpMap: stepPair.bumpMap,
      bumpScale: 0.09,
      roughness: 0.95,
      metalness: 0.0
    })
  };
  return _dirtCache;
}

/**
 * Builds a terrain-draped smooth Catmull-Rom Sunwind dirt footpath ribbon in world coordinates
 * with 1:1 unstretched metric UVs, crisp pebbles & organic ragged grass edges!
 */
export function createSunwindDirtTrailMesh(ctrlPts, width = 3.2, groundFn, name = 'sunwind-dirt-trail') {
  const dirtMats = getSunwindDirtMaterials();
  const curve = new T.CatmullRomCurve3(ctrlPts.map(([x, z]) => new T.Vector3(x, 0, z)));
  const totalLen = curve.getLength();
  const segs = Math.max(24, Math.round(totalLen / 1.2));
  const across = 4;
  const pos = [], uv = [], idx = [];
  let accDist = 0;
  let prev = null;
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const p = curve.getPointAt(t);
    const tan = curve.getTangentAt(t);
    if (prev) accDist += Math.hypot(p.x - prev.x, p.z - prev.z);
    prev = p;
    const nx = -tan.z, nz = tan.x;
    // Exact 1:1 metric UV aspect ratio (u = distance / width) -> ZERO texture stretching!
    const u = accDist / width;
    for (let j = 0; j <= across; j++) {
      const v = j / across;
      const off = (v - 0.5) * width;
      const wx = p.x + nx * off, wz = p.z + nz * off;
      const wy = (groundFn ? groundFn(wx, wz) : 0) + 0.085;
      pos.push(wx, wy, wz);
      uv.push(u, v);
    }
  }
  for (let i = 0; i < segs; i++) {
    for (let j = 0; j < across; j++) {
      const a = i * (across + 1) + j, c = a + (across + 1);
      idx.push(a, c, a + 1, c, c + 1, a + 1);
    }
  }
  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const mesh = new T.Mesh(geo, dirtMats.trailRibbon);
  mesh.name = name;
  mesh.receiveShadow = true;
  return { mesh, curve, totalLen };
}

let _cottageCache = null;

/**
 * Cached Sunwind / Studio Ghibli architectural materials:
 *  - Overlapping terracotta clay roof tiles (512x512 + bumpMap)
 *  - Weathered vertical cedar barn planks (512x512 + bumpMap)
 *  - Warm sunlit limestone-plaster stucco + corner quoins
 *  - Deep teal-slate Ghibli cottage shutters + rustic cedar timber beams
 */
export function getGhibliCottageMaterials() {
  if (_cottageCache) return _cottageCache;

  // Tận dụng Master Material Palette dùng chung (cắt 12 WebGPU pipelines bumpMap/map & bỏ tạo 8 canvas 512x512 lúc boot!)
  const arch = getArchPalette();
  if (arch) {
    _cottageCache = {
      terracottaRoof: arch.terracotta,
      cedarShingles: arch.walk,
      cedarPlanks: arch.walk,
      cedarBeam: arch.walk,
      warmPlaster: arch.travertine,
      creamPlaster: arch.travertine,
      stoneQuoin: arch.travertine,
      tealShutter: arch.tealRoof,
      windowTrim: arch.travertine,
      warmGlass: arch.glass,
      ivyGreen: arch.moss,
      terracottaTrim: arch.orange
    };
    return _cottageCache;
  }

  // 1. Overlapping Mediterranean / Ghibli Terracotta Clay Roof Tiles (512x512 + bump)
  const tileC = document.createElement('canvas'); tileC.width = 512; tileC.height = 512;
  const tCtx = tileC.getContext('2d');
  const tileB = document.createElement('canvas'); tileB.width = 512; tileB.height = 512;
  const tbCtx = tileB.getContext('2d');
  tCtx.fillStyle = '#9e3e24'; tCtx.fillRect(0, 0, 512, 512);
  tbCtx.fillStyle = '#555'; tbCtx.fillRect(0, 0, 512, 512);
  const rows = 10, cols = 12, rw = 512 / cols, rh = 512 / rows;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = c * rw + (r % 2 ? rw * 0.25 : 0);
      const y = r * rh;
      const v = hash2(c, r, 11);
      const cr = Math.round(166 + (v - 0.5) * 34);
      const cg = Math.round(70 + (v - 0.5) * 20);
      const cb = Math.round(42 + (v - 0.5) * 14);
      const grad = tCtx.createLinearGradient(x, y, x + rw, y);
      grad.addColorStop(0.0, `rgb(${cr - 32},${cg - 18},${cb - 12})`);
      grad.addColorStop(0.45, `rgb(${cr + 16},${cg + 10},${cb + 6})`);
      grad.addColorStop(1.0, `rgb(${cr - 28},${cg - 16},${cb - 10})`);
      tCtx.fillStyle = grad;
      tCtx.fillRect(x, y + 2, rw - 1.5, rh - 3);
      // Dark overlap shadow along bottom lip of each clay tile row
      tCtx.fillStyle = 'rgba(42, 16, 10, 0.45)';
      tCtx.fillRect(x, y + rh - 5, rw, 5);

      const bGrad = tbCtx.createLinearGradient(x, y, x + rw, y);
      bGrad.addColorStop(0.0, '#3a3a3a');
      bGrad.addColorStop(0.5, '#eaeaea');
      bGrad.addColorStop(1.0, '#3a3a3a');
      tbCtx.fillStyle = bGrad;
      tbCtx.fillRect(x, y + 2, rw - 1, rh - 4);
    }
  }
  const tileTex = new T.CanvasTexture(tileC);
  tileTex.colorSpace = T.SRGBColorSpace;
  tileTex.wrapS = tileTex.wrapT = T.RepeatWrapping;
  tileTex.repeat.set(2.5, 2.0);
  tileTex.anisotropy = 4;
  const tileBump = new T.CanvasTexture(tileB);
  tileBump.wrapS = tileBump.wrapT = T.RepeatWrapping;
  tileBump.repeat.set(2.5, 2.0);

  // 2. Weathered Vertical Cedar Barn Planks (512x512 + bump)
  const woodC = document.createElement('canvas'); woodC.width = 512; woodC.height = 512;
  const wCtx = woodC.getContext('2d');
  const woodB = document.createElement('canvas'); woodB.width = 512; woodB.height = 512;
  const wbCtx = woodB.getContext('2d');
  const planks = 12, pw = 512 / planks;
  for (let i = 0; i < planks; i++) {
    const x = i * pw;
    const hv = hash2(i, 3, 29);
    const wr = Math.round(112 + (hv - 0.5) * 26);
    const wg = Math.round(82 + (hv - 0.5) * 20);
    const wb = Math.round(56 + (hv - 0.5) * 14);
    wCtx.fillStyle = `rgb(${wr},${wg},${wb})`;
    wCtx.fillRect(x, 0, pw, 512);
    // Fine vertical wood grain streaks
    for (let s = 0; s < 14; s++) {
      wCtx.fillStyle = s % 2 ? 'rgba(48,32,18,0.12)' : 'rgba(180,145,104,0.10)';
      wCtx.fillRect(x + hash2(i, s, 71) * (pw - 3), 0, 2.2, 512);
    }
    // Crisp dark plank groove
    wCtx.fillStyle = 'rgba(34, 22, 12, 0.65)';
    wCtx.fillRect(x, 0, 3, 512);

    wbCtx.fillStyle = '#c8c8c8'; wbCtx.fillRect(x + 3, 0, pw - 3, 512);
    wbCtx.fillStyle = '#252525'; wbCtx.fillRect(x, 0, 3, 512);
  }
  const woodTex = new T.CanvasTexture(woodC);
  woodTex.colorSpace = T.SRGBColorSpace;
  woodTex.wrapS = woodTex.wrapT = T.RepeatWrapping;
  woodTex.repeat.set(2, 1.5);
  woodTex.anisotropy = 4;
  const woodBump = new T.CanvasTexture(woodB);
  woodBump.wrapS = woodBump.wrapT = T.RepeatWrapping;
  woodBump.repeat.set(2, 1.5);

  // 3. Cut-Stone Ashlar Masonry Blocks (512x512 + bumpMap — exact Sunwind windmill & cottage stone base!)
  const stC = document.createElement('canvas'); stC.width = 512; stC.height = 512;
  const sCtx = stC.getContext('2d');
  const stB = document.createElement('canvas'); stB.width = 512; stB.height = 512;
  const sbCtx = stB.getContext('2d');
  sCtx.fillStyle = '#736a5c'; sCtx.fillRect(0, 0, 512, 512);
  sbCtx.fillStyle = '#2c2c2c'; sbCtx.fillRect(0, 0, 512, 512);
  const sRows = 8, sCols = 5, srh = 512 / sRows, srw = 512 / sCols;
  for (let r = 0; r < sRows; r++) {
    const offX = (r % 2) * (srw * 0.5);
    for (let c = -1; c <= sCols; c++) {
      const x = c * srw + offX, y = r * srh;
      const v = hash2(c + 9, r + 3, 41);
      const cr = Math.round(168 + (v - 0.5) * 34);
      const cg = Math.round(158 + (v - 0.5) * 32);
      const cb = Math.round(140 + (v - 0.5) * 26);
      sCtx.fillStyle = `rgb(${cr},${cg},${cb})`;
      sCtx.fillRect(x + 3, y + 3, srw - 6, srh - 6);
      sCtx.fillStyle = 'rgba(255,250,238,0.16)';
      sCtx.fillRect(x + 3, y + 3, srw - 6, 5);
      sCtx.fillStyle = 'rgba(40,32,24,0.20)';
      sCtx.fillRect(x + 3, y + srh - 7, srw - 6, 4);
      sbCtx.fillStyle = `rgb(${Math.round(180 + v * 55)},${Math.round(180 + v * 55)},${Math.round(180 + v * 55)})`;
      sbCtx.fillRect(x + 3, y + 3, srw - 6, srh - 6);
    }
  }
  const stoneTex = new T.CanvasTexture(stC); stoneTex.colorSpace = T.SRGBColorSpace;
  stoneTex.wrapS = stoneTex.wrapT = T.RepeatWrapping; stoneTex.repeat.set(3, 1.2); stoneTex.anisotropy = 4;
  const stoneBump = new T.CanvasTexture(stB);
  stoneBump.wrapS = stoneBump.wrapT = T.RepeatWrapping; stoneBump.repeat.set(3, 1.2);

  // 4. Weathered Ghibli Stucco Plaster with subtle exposed brick accents (512x512 + bumpMap)
  const plC = document.createElement('canvas'); plC.width = 512; plC.height = 512;
  const pCtx = plC.getContext('2d');
  const pImg = pCtx.createImageData(512, 512);
  for (let y = 0; y < 512; y++) {
    for (let x = 0; x < 512; x++) {
      const f = tileFbm(x / 512, y / 512, 6, 6, 73);
      const m = tileNoise(x / 512, y / 512, 32, 32, 91);
      const idx = (y * 512 + x) * 4;
      pImg.data[idx]     = Math.round(234 + (f - 0.5) * 24 + (m - 0.5) * 10);
      pImg.data[idx + 1] = Math.round(224 + (f - 0.5) * 22 + (m - 0.5) * 10);
      pImg.data[idx + 2] = Math.round(198 + (f - 0.5) * 20 + (m - 0.5) * 8);
      pImg.data[idx + 3] = 255;
    }
  }
  pCtx.putImageData(pImg, 0, 0);
  // Subtle exposed weathered stone bricks peeking through the plaster (signature Sunwind detail!)
  for (let i = 0; i < 18; i++) {
    const bx = hash2(i, 1, 55) * 460, by = hash2(i, 2, 55) * 460;
    pCtx.fillStyle = 'rgba(176, 162, 138, 0.52)';
    pCtx.fillRect(bx, by, 34, 14);
    pCtx.fillRect(bx + 18, by + 16, 30, 14);
  }
  const plasterTex = new T.CanvasTexture(plC); plasterTex.colorSpace = T.SRGBColorSpace;
  plasterTex.wrapS = plasterTex.wrapT = T.RepeatWrapping; plasterTex.repeat.set(2, 1.5); plasterTex.anisotropy = 4;

  // 5. Layered Cedar Roof Shingles (512x512 + bumpMap for Windmill cupola dome!)
  const shC = document.createElement('canvas'); shC.width = 512; shC.height = 512;
  const shCtx = shC.getContext('2d');
  const shB = document.createElement('canvas'); shB.width = 512; shB.height = 512;
  const shbCtx = shB.getContext('2d');
  shCtx.fillStyle = '#4e3522'; shCtx.fillRect(0, 0, 512, 512);
  shbCtx.fillStyle = '#333'; shbCtx.fillRect(0, 0, 512, 512);
  for (let r = 0; r < 14; r++) {
    const rh2 = 512 / 14, rw2 = 512 / 12;
    for (let c = 0; c < 12; c++) {
      const x = c * rw2 + (r % 2 ? rw2 * 0.5 : 0), y = r * rh2;
      const hv = hash2(c, r, 89);
      shCtx.fillStyle = `rgb(${Math.round(108 + (hv - 0.5) * 28)},${Math.round(74 + (hv - 0.5) * 20)},${Math.round(48 + (hv - 0.5) * 14)})`;
      shCtx.fillRect(x + 1, y + 1, rw2 - 2, rh2 - 3);
      shCtx.fillStyle = 'rgba(28,16,8,0.48)';
      shCtx.fillRect(x, y + rh2 - 4, rw2, 4);
      shbCtx.fillStyle = `rgb(${Math.round(170 + hv * 60)},${Math.round(170 + hv * 60)},${Math.round(170 + hv * 60)})`;
      shbCtx.fillRect(x + 1, y + 1, rw2 - 2, rh2 - 4);
    }
  }
  const shingleTex = new T.CanvasTexture(shC); shingleTex.colorSpace = T.SRGBColorSpace;
  shingleTex.wrapS = shingleTex.wrapT = T.RepeatWrapping; shingleTex.repeat.set(3, 2); shingleTex.anisotropy = 4;
  const shingleBump = new T.CanvasTexture(shB);
  shingleBump.wrapS = shingleBump.wrapT = T.RepeatWrapping; shingleBump.repeat.set(3, 2);

  _cottageCache = {
    terracottaRoof: new T.MeshStandardMaterial({
      map: tileTex,
      bumpMap: tileBump,
      bumpScale: 0.10,
      roughness: 0.80,
      metalness: 0.02
    }),
    cedarShingles: new T.MeshStandardMaterial({
      map: shingleTex,
      bumpMap: shingleBump,
      bumpScale: 0.09,
      roughness: 0.84,
      metalness: 0.0
    }),
    cedarPlanks: new T.MeshStandardMaterial({
      map: woodTex,
      bumpMap: woodBump,
      bumpScale: 0.06,
      roughness: 0.86,
      metalness: 0.0
    }),
    cedarBeam: new T.MeshStandardMaterial({ color: 0x674226, roughness: 0.82, metalness: 0.0 }),
    warmPlaster: new T.MeshStandardMaterial({ map: plasterTex, color: 0xf7efe0, roughness: 0.88, metalness: 0.0 }),
    creamPlaster: new T.MeshStandardMaterial({ map: plasterTex, color: 0xffffff, roughness: 0.88, metalness: 0.0 }),
    stoneQuoin: new T.MeshStandardMaterial({ map: stoneTex, bumpMap: stoneBump, bumpScale: 0.08, roughness: 0.90, metalness: 0.02 }),
    tealShutter: new T.MeshStandardMaterial({ color: 0x2c4e50, roughness: 0.72, metalness: 0.04 }),
    windowTrim: new T.MeshStandardMaterial({ color: 0xf4efe2, roughness: 0.75, metalness: 0.0 }),
    warmGlass: new T.MeshStandardMaterial({ color: 0x263842, emissive: 0xffcf82, emissiveIntensity: 0.14, roughness: 0.18, metalness: 0.22 }),
    ivyGreen: new T.MeshStandardMaterial({ color: 0x3b6a2c, roughness: 0.84, metalness: 0.0 }),
    terracottaTrim: new T.MeshStandardMaterial({ color: 0x9b442c, roughness: 0.82, metalness: 0.02 })
  };
  return _cottageCache;
}
