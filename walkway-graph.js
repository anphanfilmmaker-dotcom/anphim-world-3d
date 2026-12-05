import * as T from 'three';

/**
 * Unified 2D Smooth-Min SDF Walkway & HQ Plaza Engine
 * - Combines all campus walkways + HQ Forecourt Plaza into a single 2D Signed Distance Field.
 * - Exact min() within each polyline preserves exact walkway width; polynomial smin() between
 *   different polylines & the HQ Plaza produces automatic, mathematically seamless Fillet corners
 *   at every T-junction, 4-way cross, acute fork, and plaza entry.
 * - Single terrain-draped 0.5m grid mesh => ZERO overlapping triangles, ZERO z-fighting,
 *   ZERO internal curb lines, ZERO grass poke-through on slopes.
 */
export function buildWalkwaySDFNetwork(walkPaths, options = {}) {
  const {
    sampleY = (x, z) => 0.08,
    sampleNormal = () => [0, 1, 0],
    hqStairClip = null,
    plaza = { cx: 0, cz: 6.55, w: 14.0, d: 6.9, r: 1.4 },
    roadYOffset = 0.095,
    texSize = 512,
    filletK = 0.58,
    sdfRange = 1.6
  } = options;

  if (!walkPaths || walkPaths.length === 0) return null;

  // --- 1. Sample each walk path into polylines with cumulative arc length ---
  const polys = [];
  let minX = plaza ? plaza.cx - plaza.w * 0.5 : Infinity;
  let maxX = plaza ? plaza.cx + plaza.w * 0.5 : -Infinity;
  let minZ = plaza ? plaza.cz - plaza.d * 0.5 : Infinity;
  let maxZ = plaza ? plaza.cz + plaza.d * 0.5 : -Infinity;

  for (const wp of walkPaths) {
    if (!wp.points || wp.points.length < 2) continue;
    const clean = [wp.points[0]];
    for (let i = 1; i < wp.points.length; i++) {
      const prev = clean[clean.length - 1];
      if (Math.hypot(wp.points[i][0] - prev[0], wp.points[i][1] - prev[1]) >= 0.12) {
        clean.push(wp.points[i]);
      }
    }
    if (clean.length < 2) continue;

    const curve = new T.CatmullRomCurve3(clean.map(p => new T.Vector3(p[0], 0, p[1])), false, 'centripetal');
    const len = curve.getLength();
    if (len < 0.15) continue;

    const steps = Math.max(8, Math.ceil(len / 0.45));
    const pts = [];
    for (let i = 0; i <= steps; i++) {
      const v = curve.getPointAt(i / steps);
      pts.push({ x: v.x, z: v.z });
    }
    const isClosed = Math.hypot(pts[0].x - pts[pts.length - 1].x, pts[0].z - pts[pts.length - 1].z) < 0.7;
    const halfW = Math.max(0.45, (wp.width || 2.0) * 0.5);
    polys.push({ id: wp.id || `w_${polys.length}`, halfW, pts, isClosed, segs: [] });
  }
  if (polys.length === 0) return null;

  // Helper: point-to-segment distance
  const distToSeg = (px, pz, ax, az, bx, bz) => {
    const dx = bx - ax, dz = bz - az;
    const l2 = dx * dx + dz * dz;
    if (l2 < 1e-8) return { t: 0, dist: Math.hypot(px - ax, pz - az) };
    const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / l2));
    return { t, dist: Math.hypot(px - (ax + t * dx), pz - (az + t * dz)) };
  };

  // Detect true free terminal endpoints (building thresholds) & extend +0.35m so they meet steps cleanly
  const openCaps = [];
  for (let p1 = 0; p1 < polys.length; p1++) {
    const poly = polys[p1];
    if (poly.isClosed || poly.id === 'walk:commons-ring') continue;
    const pts = poly.pts;
    for (const endIdx of [0, pts.length - 1]) {
      const ep = pts[endIdx];
      let nearOther = false;
      for (let p2 = 0; p2 < polys.length; p2++) {
        if (p1 === p2) continue;
        const pts2 = polys[p2].pts;
        for (let j = 0; j < pts2.length - 1; j++) {
          if (distToSeg(ep.x, ep.z, pts2[j].x, pts2[j].z, pts2[j + 1].x, pts2[j + 1].z).dist < 1.35) {
            nearOther = true;
            break;
          }
        }
        if (nearOther) break;
      }
      if (!nearOther && plaza) {
        if (Math.abs(ep.x - plaza.cx) < plaza.w * 0.5 + 1.0 && Math.abs(ep.z - plaza.cz) < plaza.d * 0.5 + 1.0) {
          nearOther = true;
        }
      }
      if (!nearOther) {
        const nb = endIdx === 0 ? pts[1] : pts[pts.length - 2];
        const dx = ep.x - nb.x, dz = ep.z - nb.z;
        const l = Math.hypot(dx, dz);
        if (l > 1e-4) {
          const ex = ep.x + (dx / l) * 0.35;
          const ez = ep.z + (dz / l) * 0.35;
          pts[endIdx] = { x: ex, z: ez };
          // Record tip for open curb mask at building steps
          openCaps.push({ x: ex, z: ez, r: poly.halfW + 0.15 });
        }
      }
    }
  }

  // Build segment arrays + compute world bounds
  for (let pIdx = 0; pIdx < polys.length; pIdx++) {
    const poly = polys[pIdx];
    let acc = 0;
    for (let i = 0; i < poly.pts.length - 1; i++) {
      const a = poly.pts[i], b = poly.pts[i + 1];
      const dx = b.x - a.x, dz = b.z - a.z;
      const len = Math.hypot(dx, dz);
      if (len < 1e-4) continue;
      poly.segs.push({ pIdx, ax: a.x, az: a.z, bx: b.x, bz: b.z, dx, dz, l2: len * len, len, halfW: poly.halfW, arc0: acc });
      acc += len;
      minX = Math.min(minX, a.x - poly.halfW, b.x - poly.halfW);
      maxX = Math.max(maxX, a.x + poly.halfW, b.x + poly.halfW);
      minZ = Math.min(minZ, a.z - poly.halfW, b.z - poly.halfW);
      maxZ = Math.max(maxZ, a.z + poly.halfW, b.z + poly.halfW);
    }
  }

  const pad = 2.6;
  minX -= pad; maxX += pad; minZ -= pad; maxZ += pad;
  const spanX = maxX - minX;
  const spanZ = maxZ - minZ;

  // --- 2. Build spatial acceleration grid (4m cells) for fast SDF rasterization ---
  const cellSize = 4.0;
  const gxCols = Math.ceil(spanX / cellSize);
  const gzRows = Math.ceil(spanZ / cellSize);
  const spatialGrid = new Array(gxCols * gzRows);
  const margin = sdfRange + filletK + 1.2;

  for (const poly of polys) {
    for (const seg of poly.segs) {
      const r = seg.halfW + margin;
      const x0 = Math.max(0, Math.floor((Math.min(seg.ax, seg.bx) - r - minX) / cellSize));
      const x1 = Math.min(gxCols - 1, Math.floor((Math.max(seg.ax, seg.bx) + r - minX) / cellSize));
      const z0 = Math.max(0, Math.floor((Math.min(seg.az, seg.bz) - r - minZ) / cellSize));
      const z1 = Math.min(gzRows - 1, Math.floor((Math.max(seg.az, seg.bz) + r - minZ) / cellSize));
      for (let gz = z0; gz <= z1; gz++) {
        for (let gx = x0; gx <= x1; gx++) {
          const idx = gz * gxCols + gx;
          if (!spatialGrid[idx]) spatialGrid[idx] = [];
          spatialGrid[idx].push(seg);
        }
      }
    }
  }

  // Smooth polynomial minimum (creates seamless concave Fillet corners!)
  const smin = (a, b, k) => {
    const h = Math.max(k - Math.abs(a - b), 0.0) / k;
    return Math.min(a, b) - h * h * k * 0.25;
  };

  // Rounded box SDF + perimeter arc-length for HQ Plaza
  const evalPlaza = (x, z) => {
    const hw = plaza.w * 0.5 - plaza.r;
    const hd = plaza.d * 0.5 - plaza.r;
    const lx = x - plaza.cx;
    const lz = z - plaza.cz;
    const qx = Math.abs(lx) - hw;
    const qz = Math.abs(lz) - hd;
    const out = Math.hypot(Math.max(qx, 0), Math.max(qz, 0));
    const inn = Math.min(Math.max(qx, qz), 0);
    const d = out + inn - plaza.r;
    // Continuous perimeter coordinate for curb stone tiling
    const arc = Math.abs(lx) > Math.abs(lz) ? lz : lx;
    return { d, arc };
  };

  // --- 3. Rasterize 512x512 RGBA8 SDF Texture ---
  const texData = new Uint8Array(texSize * texSize * 4);
  const sdfField = new Float32Array(texSize * texSize);
  const polyMinD = new Float32Array(polys.length).fill(1e9);
  const polyMinArc = new Float32Array(polys.length);
  const touchedPolys = [];
  const twoPiOverStone = (Math.PI * 2) / 0.42;

  for (let iz = 0; iz < texSize; iz++) {
    const wz = minZ + ((iz + 0.5) / texSize) * spanZ;
    const gz = Math.min(gzRows - 1, Math.max(0, Math.floor((wz - minZ) / cellSize)));
    for (let ix = 0; ix < texSize; ix++) {
      const wx = minX + ((ix + 0.5) / texSize) * spanX;
      const gx = Math.min(gxCols - 1, Math.max(0, Math.floor((wx - minX) / cellSize)));

      let dTotal = sdfRange + 1.0;
      let bestHardD = sdfRange + 1.0;
      let bestArc = 0.0;

      if (plaza) {
        const pl = evalPlaza(wx, wz);
        dTotal = pl.d;
        bestHardD = pl.d;
        bestArc = pl.arc;
      }

      const cellSegs = spatialGrid[gz * gxCols + gx];
      if (cellSegs) {
        touchedPolys.length = 0;
        for (let s = 0; s < cellSegs.length; s++) {
          const seg = cellSegs[s];
          const px = wx - seg.ax, pz = wz - seg.az;
          const t = Math.max(0, Math.min(1, (px * seg.dx + pz * seg.dz) / seg.l2));
          const dist = Math.hypot(px - t * seg.dx, pz - t * seg.dz) - seg.halfW;
          const pIdx = seg.pIdx;
          if (polyMinD[pIdx] > 1e8) {
            touchedPolys.push(pIdx);
            polyMinD[pIdx] = dist;
            polyMinArc[pIdx] = seg.arc0 + t * seg.len;
          } else if (dist < polyMinD[pIdx]) {
            polyMinD[pIdx] = dist;
            polyMinArc[pIdx] = seg.arc0 + t * seg.len;
          }
        }
        for (let k = 0; k < touchedPolys.length; k++) {
          const pIdx = touchedPolys[k];
          const dp = polyMinD[pIdx];
          if (dp < bestHardD) {
            bestHardD = dp;
            bestArc = polyMinArc[pIdx];
          }
          dTotal = smin(dTotal, dp, filletK);
          polyMinD[pIdx] = 1e9;
        }
      }

      // HQ Stair mouth openMask (no curb blocking HQ arrival stair)
      let openMask = 0.0;
      if (hqStairClip && Math.abs(wx - hqStairClip.cross) < hqStairClip.width * 0.5 + 0.15 && wz > hqStairClip.start - 0.65 && wz < hqStairClip.end + 0.3) {
        openMask = 1.0;
      }
      if (openMask < 1.0 && dTotal < 0.35) {
        for (let c = 0; c < openCaps.length; c++) {
          const cap = openCaps[c];
          if (Math.hypot(wx - cap.x, wz - cap.z) < 0.45) {
            openMask = 1.0;
            break;
          }
        }
      }

      const pOffset = iz * texSize + ix;
      sdfField[pOffset] = dTotal;

      const normSdf = Math.max(0, Math.min(1, (dTotal / sdfRange) * 0.5 + 0.5));
      const ang = bestArc * twoPiOverStone;
      const o4 = pOffset * 4;
      texData[o4] = Math.round(normSdf * 255);
      texData[o4 + 1] = Math.round((Math.sin(ang) * 0.5 + 0.5) * 255);
      texData[o4 + 2] = Math.round((Math.cos(ang) * 0.5 + 0.5) * 255);
      texData[o4 + 3] = Math.round(openMask * 255);
    }
  }

  const sdfTexture = new T.DataTexture(texData, texSize, texSize, T.RGBAFormat, T.UnsignedByteType);
  sdfTexture.minFilter = T.LinearFilter;
  sdfTexture.magFilter = T.LinearFilter;
  sdfTexture.wrapS = T.ClampToEdgeWrapping;
  sdfTexture.wrapT = T.ClampToEdgeWrapping;
  sdfTexture.generateMipmaps = false;
  sdfTexture.needsUpdate = true;

  // --- 4. Build Single Terrain-Draped Grid Mesh (0.5m cells where sdf < 0.55m) ---
  const step = 0.50;
  const nx = Math.ceil(spanX / step);
  const nz = Math.ceil(spanZ / step);

  const sampleField = (wx, wz) => {
    const u = Math.max(0, Math.min(1, (wx - minX) / spanX));
    const v = Math.max(0, Math.min(1, (wz - minZ) / spanZ));
    const ix = Math.min(texSize - 1, Math.floor(u * texSize));
    const iz = Math.min(texSize - 1, Math.floor(v * texSize));
    return sdfField[iz * texSize + ix];
  };

  const isClippedByHQStair = (x, z) => {
    if (!hqStairClip) return false;
    return Math.abs(x - hqStairClip.cross) < hqStairClip.width * 0.5 && z >= hqStairClip.start && z <= hqStairClip.end;
  };

  const vertMap = new Int32Array((nx + 1) * (nz + 1)).fill(-1);
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];

  const getVert = (ix, iz) => {
    const key = iz * (nx + 1) + ix;
    if (vertMap[key] !== -1) return vertMap[key];
    const wx = minX + ix * step;
    const wz = minZ + iz * step;
    const wy = sampleY(wx, wz) + roadYOffset;
    const [nmx, nmy, nmz] = sampleNormal(wx, wz);
    const idx = positions.length / 3;
    positions.push(wx, wy, wz);
    normals.push(nmx, nmy, nmz);
    uvs.push((wx - minX) / spanX, (wz - minZ) / spanZ);
    vertMap[key] = idx;
    return idx;
  };

  for (let iz = 0; iz < nz; iz++) {
    const cz = minZ + (iz + 0.5) * step;
    for (let ix = 0; ix < nx; ix++) {
      const cx = minX + (ix + 0.5) * step;
      if (isClippedByHQStair(cx, cz)) continue;
      if (sampleField(cx, cz) > 0.55) continue;

      const a = getVert(ix, iz);
      const b = getVert(ix + 1, iz);
      const c = getVert(ix, iz + 1);
      const d = getVert(ix + 1, iz + 1);
      indices.push(a, c, b);
      indices.push(b, c, d);
    }
  }

  if (indices.length === 0) {
    sdfTexture.dispose();
    return null;
  }

  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new T.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new T.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);

  return { geometry, sdfTexture, sdfRange };
}
