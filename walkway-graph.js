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

  // Pre-merge collinear end-to-end polylines (same width, endpoints within 0.5m, |dot| > 0.80)
  // so continuous avenues like commons-finance + commons-ring + commons-IT share ONE polyline
  // and NEVER bloat into smin() bulges at their join points!
  const filteredPaths = [];
  for (const wp of walkPaths) {
    if (!wp.points || wp.points.length < 2) continue;
    // Skip walk:HQ-entrance-axis when HQ Plaza + HQ Grand Staircase already span z=2..13.5,
    // preventing its (0,14.5) tip from bloating the south curb of walk:commons-ring!
    if (hqStairClip && wp.id === 'walk:HQ-entrance-axis') continue;
    const clean = [wp.points[0]];
    for (let i = 1; i < wp.points.length; i++) {
      const prev = clean[clean.length - 1];
      if (Math.hypot(wp.points[i][0] - prev[0], wp.points[i][1] - prev[1]) >= 0.12) {
        clean.push(wp.points[i]);
      }
    }
    if (clean.length < 2) continue;
    filteredPaths.push({
      id: wp.id || `w_${filteredPaths.length}`,
      width: wp.width || 2.0,
      points: clean.map(p => [p[0], p[1]])
    });
  }

  const endDir = (pts, atStart) => {
    const a = atStart ? pts[1] : pts[pts.length - 2];
    const b = atStart ? pts[0] : pts[pts.length - 1];
    const dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz) || 1;
    return [dx / l, dz / l];
  };
  let mergedAny = true;
  while (mergedAny) {
    mergedAny = false;
    for (let i = 0; i < filteredPaths.length && !mergedAny; i++) {
      const A = filteredPaths[i];
      if (Math.hypot(A.points[0][0] - A.points[A.points.length - 1][0], A.points[0][1] - A.points[A.points.length - 1][1]) < 0.7) continue;
      for (let j = i + 1; j < filteredPaths.length && !mergedAny; j++) {
        const B = filteredPaths[j];
        if (Math.abs(A.width - B.width) > 0.15) continue;
        if (Math.hypot(B.points[0][0] - B.points[B.points.length - 1][0], B.points[0][1] - B.points[B.points.length - 1][1]) < 0.7) continue;
        const combos = [
          [false, true],  // A.end <-> B.start
          [false, false], // A.end <-> B.end
          [true, true],   // A.start <-> B.start
          [true, false]   // A.start <-> B.end
        ];
        for (const [aStart, bStart] of combos) {
          const pa = aStart ? A.points[0] : A.points[A.points.length - 1];
          const pb = bStart ? B.points[0] : B.points[B.points.length - 1];
          if (Math.hypot(pa[0] - pb[0], pa[1] - pb[1]) > 0.5) continue;
          const da = endDir(A.points, aStart);
          const db = endDir(B.points, bStart);
          // Smooth continuation means outward directions point opposite each other (dot < -0.78)
          if (da[0] * db[0] + da[1] * db[1] < -0.78) {
            const aPts = aStart ? [...A.points].reverse() : [...A.points];
            const bPts = bStart ? [...B.points] : [...B.points].reverse();
            A.points = [...aPts, ...bPts.slice(1)];
            filteredPaths.splice(j, 1);
            mergedAny = true;
            break;
          }
        }
      }
    }
  }

  for (const wp of filteredPaths) {
    const clean = wp.points;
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

      // HQ Stair mouth openMask: opens plaza south curb (z=10) and lower walkway north curb (z=13.5) neatly between the cheek walls,
      // while keeping the entire lower pedestrian walkway (z=13.5..15.5) 100% intact and unobstructed!
      let openMask = 0.0;
      if (hqStairClip && Math.abs(wx - hqStairClip.cross) < hqStairClip.width * 0.5 + 0.34 && wz > hqStairClip.start - 0.55 && wz < hqStairClip.end + 0.55) {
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

  // --- 4. Build Single Terrain-Draped 3D Grounded Grid Mesh (0.35m cells, beveled curb plunges into soil = ZERO floating gap!) ---
  const step = 0.35;
  const nx = Math.ceil(spanX / step);
  const nz = Math.ceil(spanZ / step);

  const sampleBilinear = (field, wx, wz) => {
    const u = Math.max(0, Math.min(1, (wx - minX) / spanX)) * (texSize - 1);
    const v = Math.max(0, Math.min(1, (wz - minZ) / spanZ)) * (texSize - 1);
    const x0 = Math.floor(u), z0 = Math.floor(v);
    const x1 = Math.min(texSize - 1, x0 + 1), z1 = Math.min(texSize - 1, z0 + 1);
    const fx = u - x0, fz = v - z0;
    const a = field[z0 * texSize + x0], b = field[z0 * texSize + x1];
    const c = field[z1 * texSize + x0], d = field[z1 * texSize + x1];
    return (a * (1 - fx) + b * fx) * (1 - fz) + (c * (1 - fx) + d * fx) * fz;
  };
  const sampleField = (wx, wz) => sampleBilinear(sdfField, wx, wz);
  const sampleOpenMask = (wx, wz) => {
    const u = Math.max(0, Math.min(1, (wx - minX) / spanX));
    const v = Math.max(0, Math.min(1, (wz - minZ) / spanZ));
    const ix = Math.min(texSize - 1, Math.floor(u * texSize));
    const iz = Math.min(texSize - 1, Math.floor(v * texSize));
    return texData[(iz * texSize + ix) * 4 + 3] / 255;
  };

  const isClippedByHQStair = (x, z) => {
    if (!hqStairClip) return false;
    return Math.abs(x - hqStairClip.cross) < hqStairClip.width * 0.5 && z >= hqStairClip.start && z <= hqStairClip.end;
  };

  const vertMap = new Int32Array((nx + 1) * (nz + 1)).fill(-1);
  const positions = [];
  const uvs = [];
  const indices = [];

  const getVert = (ix, iz) => {
    const key = iz * (nx + 1) + ix;
    if (vertMap[key] !== -1) return vertMap[key];
    const wx = minX + ix * step;
    const wz = minZ + iz * step;
    const d = sampleField(wx, wz);
    const open = sampleOpenMask(wx, wz);
    // Keep the entire visible paving + curb strictly above the terrain triangle plane (>= +0.045m)
    // so coarse terrain triangles NEVER poke up and chew wavy scallops into straight walkway borders!
    let lift = roadYOffset;
    if (open < 0.5 && d > -0.16) {
      const t = Math.max(0, Math.min(1, (d + 0.16) / 0.28));
      const s = t * t * (3 - 2 * t);
      lift = roadYOffset * (1 - s) + 0.045 * s;
    }
    const wy = sampleY(wx, wz) + lift;
    const idx = positions.length / 3;
    positions.push(wx, wy, wz);
    uvs.push((wx - minX) / spanX, (wz - minZ) / spanZ);
    vertMap[key] = idx;
    return idx;
  };

  for (let iz = 0; iz < nz; iz++) {
    const cz = minZ + (iz + 0.5) * step;
    for (let ix = 0; ix < nx; ix++) {
      const cx = minX + (ix + 0.5) * step;
      if (isClippedByHQStair(cx, cz)) continue;
      if (sampleField(cx, cz) > 0.45) continue;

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
  geometry.setAttribute('uv', new T.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();

  return { geometry, sdfTexture, sdfRange };
}

/**
 * Unified 2D Smooth-Min SDF Car Road Engine (Asphalt + Sidewalks + Curbs + Auto-Dashed Lanes)
 * - Merges all custom car roads (road_asphalt / road_car) with smooth-min (k = 1.55m) Fillet
 *   junctions and automatically flares into existing boulevard reference curves (campus-ring).
 * - Single terrain-draped 0.65m grid mesh => ZERO overlapping triangles, ZERO z-fighting.
 * - Auto-hides dashed center stripes inside T-junctions & 4-way intersections.
 */
export function buildCarRoadSDFNetwork(carRoads, options = {}) {
  const {
    referenceCurves = [],
    sampleY = (x, z) => 0.08,
    sampleNormal = () => [0, 1, 0],
    roadYOffset = 0.088,
    sidewalkW = 0.95,
    texSize = 512,
    filletK = 1.55,
    sdfRange = 3.5
  } = options;

  if (!carRoads || carRoads.length === 0) return null;

  const polys = [];
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;

  // 1. Sample custom car roads
  for (const cr of carRoads) {
    if (!cr.points || cr.points.length < 2) continue;
    const clean = [cr.points[0]];
    for (let i = 1; i < cr.points.length; i++) {
      const prev = clean[clean.length - 1];
      if (Math.hypot(cr.points[i][0] - prev[0], cr.points[i][1] - prev[1]) >= 0.25) {
        clean.push(cr.points[i]);
      }
    }
    if (clean.length < 2) continue;
    const curve = new T.CatmullRomCurve3(clean.map(p => new T.Vector3(p[0], 0, p[1])), false, 'centripetal');
    const len = curve.getLength();
    if (len < 0.3) continue;
    const steps = Math.max(8, Math.ceil(len / 0.75));
    const pts = [];
    for (let i = 0; i <= steps; i++) {
      const v = curve.getPointAt(i / steps);
      pts.push({ x: v.x, z: v.z });
    }
    const halfW = Math.max(2.0, (cr.width || 6.0) * 0.5) + sidewalkW;
    polys.push({ isRef: false, halfW, totalLen: len, pts, segs: [] });
  }
  if (polys.length === 0) return null;

  // Compute tight bounds around custom car roads first
  for (const poly of polys) {
    for (const p of poly.pts) {
      minX = Math.min(minX, p.x - poly.halfW);
      maxX = Math.max(maxX, p.x + poly.halfW);
      minZ = Math.min(minZ, p.z - poly.halfW);
      maxZ = Math.max(maxZ, p.z + poly.halfW);
    }
  }
  const pad = 5.5;
  minX -= pad; maxX += pad; minZ -= pad; maxZ += pad;
  const spanX = maxX - minX;
  const spanZ = maxZ - minZ;

  // 2. Sample nearby reference boulevard curves (e.g. campus-ring) for smooth junction flares
  for (const rc of referenceCurves) {
    if (!rc || !rc.curve) continue;
    const len = rc.curve.getLength();
    if (len < 1) continue;
    const steps = Math.max(24, Math.ceil(len / 1.0));
    const pts = [];
    for (let i = 0; i <= steps; i++) {
      const v = rc.curve.getPointAt(i / steps);
      pts.push({ x: v.x, z: v.z });
    }
    const halfW = Math.max(2.0, (rc.width || 8.0) * 0.5) + sidewalkW;
    polys.push({ isRef: true, halfW, totalLen: len, pts, segs: [] });
  }

  // Build segment arrays
  for (let pIdx = 0; pIdx < polys.length; pIdx++) {
    const poly = polys[pIdx];
    let acc = 0;
    for (let i = 0; i < poly.pts.length - 1; i++) {
      const a = poly.pts[i], b = poly.pts[i + 1];
      const dx = b.x - a.x, dz = b.z - a.z;
      const len = Math.hypot(dx, dz);
      if (len < 1e-4) continue;
      // Skip reference segments far outside custom bounding box
      if (poly.isRef) {
        if (Math.max(a.x, b.x) < minX - 6 || Math.min(a.x, b.x) > maxX + 6 ||
            Math.max(a.z, b.z) < minZ - 6 || Math.min(a.z, b.z) > maxZ + 6) {
          acc += len;
          continue;
        }
      }
      poly.segs.push({ pIdx, isRef: poly.isRef, ax: a.x, az: a.z, bx: b.x, bz: b.z, dx, dz, l2: len * len, len, halfW: poly.halfW, totalLen: poly.totalLen, arc0: acc });
      acc += len;
    }
  }

  // 3. Spatial acceleration grid (6m cells)
  const cellSize = 6.0;
  const gxCols = Math.max(1, Math.ceil(spanX / cellSize));
  const gzRows = Math.max(1, Math.ceil(spanZ / cellSize));
  const spatialGrid = new Array(gxCols * gzRows);
  const margin = sdfRange + filletK + 1.5;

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

  const smin = (a, b, k) => {
    const h = Math.max(k - Math.abs(a - b), 0.0) / k;
    return Math.min(a, b) - h * h * k * 0.25;
  };

  // 4. Rasterize 512x512 RGBA8 SDF Texture
  const texData = new Uint8Array(texSize * texSize * 4);
  const customSdfField = new Float32Array(texSize * texSize);
  const polyMinD = new Float32Array(polys.length).fill(1e9);
  const polyCenterD = new Float32Array(polys.length).fill(1e9);
  const polyMinArc = new Float32Array(polys.length);
  const touchedPolys = [];
  const twoPiOverDash = (Math.PI * 2) / 2.6; // 2.6m lane dash period (4x = 0.65m sidewalk slabs!)

  for (let iz = 0; iz < texSize; iz++) {
    const wz = minZ + ((iz + 0.5) / texSize) * spanZ;
    const gz = Math.min(gzRows - 1, Math.max(0, Math.floor((wz - minZ) / cellSize)));
    for (let ix = 0; ix < texSize; ix++) {
      const wx = minX + ((ix + 0.5) / texSize) * spanX;
      const gx = Math.min(gxCols - 1, Math.max(0, Math.floor((wx - minX) / cellSize)));

      let dTotal = sdfRange + 1.0;
      let dCustomOnly = sdfRange + 1.0;
      let bestHardD = sdfRange + 1.0;
      let secondHardD = sdfRange + 1.0;
      let bestArc = 0.0;
      let bestCenterD = 1e9;
      let bestIsRef = false;
      let bestTotalLen = 0.0;

      const cellSegs = spatialGrid[gz * gxCols + gx];
      if (cellSegs) {
        touchedPolys.length = 0;
        for (let s = 0; s < cellSegs.length; s++) {
          const seg = cellSegs[s];
          const px = wx - seg.ax, pz = wz - seg.az;
          const t = Math.max(0, Math.min(1, (px * seg.dx + pz * seg.dz) / seg.l2));
          const cDist = Math.hypot(px - t * seg.dx, pz - t * seg.dz);
          const dist = cDist - seg.halfW;
          const pIdx = seg.pIdx;
          if (polyMinD[pIdx] > 1e8) {
            touchedPolys.push(pIdx);
            polyMinD[pIdx] = dist;
            polyCenterD[pIdx] = cDist;
            polyMinArc[pIdx] = seg.arc0 + t * seg.len;
          } else if (dist < polyMinD[pIdx]) {
            polyMinD[pIdx] = dist;
            polyCenterD[pIdx] = cDist;
            polyMinArc[pIdx] = seg.arc0 + t * seg.len;
          }
        }
        for (let k = 0; k < touchedPolys.length; k++) {
          const pIdx = touchedPolys[k];
          const dp = polyMinD[pIdx];
          const isRef = polys[pIdx].isRef;
          if (!isRef) dCustomOnly = smin(dCustomOnly, dp, filletK);
          if (dp < bestHardD) {
            secondHardD = bestHardD;
            bestHardD = dp;
            bestArc = polyMinArc[pIdx];
            bestCenterD = polyCenterD[pIdx];
            bestIsRef = isRef;
            bestTotalLen = polys[pIdx].totalLen;
          } else if (dp < secondHardD) {
            secondHardD = dp;
          }
          dTotal = smin(dTotal, dp, filletK);
          polyMinD[pIdx] = 1e9;
        }
      }

      // Dashed center stripe mask (1.0 along centerline, 0.0 inside junctions & near road ends)
      let laneMask = 0.0;
      if (!bestIsRef && dTotal < -sidewalkW - 0.5 && secondHardD > 1.2) {
        const nearEnd = bestArc < 1.1 || (bestTotalLen - bestArc) < 1.1;
        if (!nearEnd && bestCenterD < 0.24) {
          laneMask = Math.max(0, Math.min(1, 1.0 - (bestCenterD - 0.07) / 0.14));
        }
      }

      const pOffset = iz * texSize + ix;
      customSdfField[pOffset] = dCustomOnly;

      const normSdf = Math.max(0, Math.min(1, (dTotal / sdfRange) * 0.5 + 0.5));
      const ang = bestArc * twoPiOverDash;
      const o4 = pOffset * 4;
      texData[o4] = Math.round(normSdf * 255);
      texData[o4 + 1] = Math.round((Math.sin(ang) * 0.5 + 0.5) * 255);
      texData[o4 + 2] = Math.round((Math.cos(ang) * 0.5 + 0.5) * 255);
      texData[o4 + 3] = Math.round(laneMask * 255);
    }
  }

  const sdfTexture = new T.DataTexture(texData, texSize, texSize, T.RGBAFormat, T.UnsignedByteType);
  sdfTexture.minFilter = T.LinearFilter;
  sdfTexture.magFilter = T.LinearFilter;
  sdfTexture.wrapS = T.ClampToEdgeWrapping;
  sdfTexture.wrapT = T.ClampToEdgeWrapping;
  sdfTexture.generateMipmaps = false;
  sdfTexture.needsUpdate = true;

  // 5. Build Single Terrain-Draped Grid Mesh (0.65m cells only around custom car roads & their flares)
  const step = 0.65;
  const nx = Math.ceil(spanX / step);
  const nz = Math.ceil(spanZ / step);

  const sampleCustomField = (wx, wz) => {
    const u = Math.max(0, Math.min(1, (wx - minX) / spanX));
    const v = Math.max(0, Math.min(1, (wz - minZ) / spanZ));
    const ix = Math.min(texSize - 1, Math.floor(u * texSize));
    const iz = Math.min(texSize - 1, Math.floor(v * texSize));
    return customSdfField[iz * texSize + ix];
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
      if (sampleCustomField(cx, cz) > 1.8) continue;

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

  return { geometry, sdfTexture, sdfRange, sidewalkW };
}

/**
 * Automatic 2D Smooth-Min SDF Junction Patches for District & Access Roads
 * - Detects every road-road, road-gate, and bridge-landing junction automatically.
 * - Generates a local 128x128 Smooth-Min SDF collar per junction (k = 1.85m) that fills every
 *   missing corner triangle/square with silky-smooth Fillet sidewalks, curbs, and asphalt.
 */
export function buildDistrictJunctionsSDF(roadDefs, options = {}) {
  const {
    sampleY = (x, z) => 0,
    sidewalkW = 2.0,
    lift = 0.085,
    filletK = 1.85,
    patchHalf = 10.5,
    texSize = 128,
    sdfRange = 3.5,
    bridgeRects = []
  } = options;

  if (!roadDefs || roadDefs.length < 2) return [];

  // 1. Sample every road into segments
  const polys = [];
  for (let rIdx = 0; rIdx < roadDefs.length; rIdx++) {
    const rd = roadDefs[rIdx];
    let pts = [];
    if (rd.curve) {
      const len = rd.curve.getLength();
      if (len < 0.5) continue;
      const n = Math.max(4, Math.ceil(len / 1.2));
      for (let i = 0; i <= n; i++) {
        const p = rd.curve.getPointAt(i / n);
        pts.push({ x: p.x, z: p.z });
      }
    } else if (rd.points && rd.points.length >= 2) {
      pts = rd.points.map(p => ({ x: p[0], z: p[1] }));
    }
    if (pts.length < 2) continue;
    const halfAsphalt = (rd.width || 6.0) * 0.5;
    const halfOuter = halfAsphalt + (rd.sidewalk ?? sidewalkW);
    const segs = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1];
      const dx = b.x - a.x, dz = b.z - a.z;
      const l2 = dx * dx + dz * dz;
      if (l2 < 1e-4) continue;
      segs.push({ ax: a.x, az: a.z, bx: b.x, bz: b.z, dx, dz, l2 });
    }
    if (segs.length) polys.push({ id: rd.id || `r_${rIdx}`, halfAsphalt, halfOuter, segs,
      junctionPatchHalf: rd.junctionPatchHalf ?? patchHalf, startDistance: rd.startDistance, endDistance: rd.endDistance,
      group: rd.group, junctionShoulderLift: rd.junctionShoulderLift ?? lift });
  }

  const ptSegDist = (px, pz, s) => {
    const t = Math.max(0, Math.min(1, ((px - s.ax) * s.dx + (pz - s.az) * s.dz) / s.l2));
    return Math.hypot(px - (s.ax + t * s.dx), pz - (s.az + t * s.dz));
  };

  // 2. Auto-detect all junction centers where two different roads meet/cross
  const junctions = [];
  const addJunction = (x, z, half, shoulderLift) => {
    for (const j of junctions) {
      if (Math.hypot(j.x - x, j.z - z) < 9.5) {
        j.x = (j.x * j.n + x) / (j.n + 1);
        j.z = (j.z * j.n + z) / (j.n + 1);
        j.half = Math.max(j.half, half);
        j.shoulderLift = Math.max(j.shoulderLift, shoulderLift);
        j.n++;
        return;
      }
    }
    junctions.push({ x, z, n: 1, half, shoulderLift });
  };

  for (let i = 0; i < polys.length; i++) {
    const pA = polys[i];
    for (let j = i + 1; j < polys.length; j++) {
      const pB = polys[j];
      if (pA.group != null && pA.group === pB.group) continue;
      const thresh = pA.halfAsphalt + pB.halfAsphalt + 1.2;
      for (const sA of pA.segs) {
        const mx = (sA.ax + sA.bx) * 0.5, mz = (sA.az + sA.bz) * 0.5;
        for (const sB of pB.segs) {
          if (ptSegDist(mx, mz, sB) < thresh) {
            addJunction(mx, mz, Math.max(pA.junctionPatchHalf, pB.junctionPatchHalf),
              Math.max(pA.junctionShoulderLift, pB.junctionShoulderLift));
            break;
          }
        }
      }
    }
  }

  if (junctions.length === 0) return [];

  const smin = (a, b, k) => {
    const h = Math.max(k - Math.abs(a - b), 0.0) / k;
    return Math.min(a, b) - h * h * k * 0.25;
  };

  const inBridgeDeck = (x, z) => {
    for (const br of bridgeRects) {
      const dx = x - br.ax, dz = z - br.az;
      const along = dx * br.ux + dz * br.uz;
      const across = Math.abs(-dx * br.uz + dz * br.ux);
      if (along > 0.3 && along < br.len - 0.3 && across < br.halfW) return true;
    }
    return false;
  };

  // 3. Build one local SDF patch per junction
  const patches = [];
  for (const junc of junctions) {
    const {half} = junc;
    const reachSq = (half + 8) * (half + 8);
    const localPolys = polys.filter(p =>
      p.segs.some(s => ((s.ax - junc.x) ** 2 + (s.az - junc.z) ** 2) < reachSq || ((s.bx - junc.x) ** 2 + (s.bz - junc.z) ** 2) < reachSq)
    ).sort((a, b) => (a.group == null) - (b.group == null) || String(a.group ?? '').localeCompare(String(b.group ?? '')));
    if (localPolys.length < 2) continue;

    const minX = junc.x - half;
    const minZ = junc.z - half;
    const span = half * 2;
    const texData = new Uint8Array(texSize * texSize * 4);
    const outerField = new Float32Array(texSize * texSize);

    for (let iz = 0; iz < texSize; iz++) {
      const wz = minZ + ((iz + 0.5) / texSize) * span;
      for (let ix = 0; ix < texSize; ix++) {
        const wx = minX + ((ix + 0.5) / texSize) * span;
        let dOuter = sdfRange + 1.0;
        let dAsphalt = sdfRange + 1.0;

        // Roads of one street (sharing a group) join with a hard union; only different streets get the fillet.
        let gOuter = Infinity, gAsphalt = Infinity, gKey;
        const flush = () => {
          if (gOuter === Infinity) return;
          dOuter = smin(dOuter, gOuter, filletK);
          dAsphalt = smin(dAsphalt, gAsphalt, filletK);
          gOuter = gAsphalt = Infinity;
        };
        for (let p = 0; p < localPolys.length; p++) {
          const poly = localPolys[p];
          if (poly.group == null || poly.group !== gKey) { flush(); gKey = poly.group; }
          let minC = 1e9;
          for (let s = 0; s < poly.segs.length; s++) {
            const d = ptSegDist(wx, wz, poly.segs[s]);
            if (d < minC) minC = d;
          }
          const cap = Math.max(poly.startDistance?.(wx, wz) ?? -Infinity, poly.endDistance?.(wx, wz) ?? -Infinity);
          gOuter = Math.min(gOuter, Math.max(minC - poly.halfOuter, cap));
          gAsphalt = Math.min(gAsphalt, Math.max(minC - poly.halfAsphalt, cap));
        }
        flush();

        const radial = Math.hypot(wx - junc.x, wz - junc.z);
        const feather = Math.max(0, Math.min(1, (half - 0.8 - radial) / 2.2));
        const pOff = iz * texSize + ix;
        outerField[pOff] = dOuter;

        const o4 = pOff * 4;
        texData[o4] = Math.round(Math.max(0, Math.min(1, (dOuter / sdfRange) * 0.5 + 0.5)) * 255);
        texData[o4 + 1] = Math.round(Math.max(0, Math.min(1, (dAsphalt / sdfRange) * 0.5 + 0.5)) * 255);
        texData[o4 + 2] = Math.round(feather * 255);
        texData[o4 + 3] = 255;
      }
    }

    const sdfTexture = new T.DataTexture(texData, texSize, texSize, T.RGBAFormat, T.UnsignedByteType);
    sdfTexture.minFilter = T.LinearFilter;
    sdfTexture.magFilter = T.LinearFilter;
    sdfTexture.wrapS = T.ClampToEdgeWrapping;
    sdfTexture.wrapT = T.ClampToEdgeWrapping;
    sdfTexture.generateMipmaps = false;
    sdfTexture.needsUpdate = true;

    const step = 0.60;
    const nGrid = Math.ceil(span / step);
    const vertMap = new Int32Array((nGrid + 1) * (nGrid + 1)).fill(-1);
    const positions = [], normals = [], uvs = [], indices = [];

    const getV = (ix, iz) => {
      const key = iz * (nGrid + 1) + ix;
      if (vertMap[key] !== -1) return vertMap[key];
      const wx = minX + ix * step;
      const wz = minZ + iz * step;
      let surfaceLift = lift;
      if (junc.shoulderLift > lift) {
        const tx = Math.min(texSize - 1, Math.floor(ix * step * texSize / span));
        const tz = Math.min(texSize - 1, Math.floor(iz * step * texSize / span));
        const asphalt = (texData[4 * (tz * texSize + tx) + 1] / 255 * 2 - 1) * sdfRange;
        surfaceLift = T.MathUtils.lerp(lift, junc.shoulderLift, T.MathUtils.smoothstep(asphalt, -1.25, -0.4));
      }
      const wy = sampleY(wx, wz) + surfaceLift;
      const idx = positions.length / 3;
      positions.push(wx, wy, wz);
      normals.push(0, 1, 0);
      uvs.push((wx - minX) / span, (wz - minZ) / span);
      vertMap[key] = idx;
      return idx;
    };

    for (let iz = 0; iz < nGrid; iz++) {
      const cz = minZ + (iz + 0.5) * step;
      for (let ix = 0; ix < nGrid; ix++) {
        const cx = minX + (ix + 0.5) * step;
        if (Math.hypot(cx - junc.x, cz - junc.z) > half - 0.4) continue;
        if (inBridgeDeck(cx, cz)) continue;
        const tx = Math.min(texSize - 1, Math.max(0, Math.floor(((cx - minX) / span) * texSize)));
        const tz = Math.min(texSize - 1, Math.max(0, Math.floor(((cz - minZ) / span) * texSize)));
        if (outerField[tz * texSize + tx] > 0.65) continue;

        const a = getV(ix, iz);
        const b = getV(ix + 1, iz);
        const c = getV(ix, iz + 1);
        const d = getV(ix + 1, iz + 1);
        indices.push(a, c, b);
        indices.push(b, c, d);
      }
    }

    if (indices.length === 0) {
      sdfTexture.dispose();
      continue;
    }

    const geometry = new T.BufferGeometry();
    geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('normal', new T.Float32BufferAttribute(normals, 3));
    geometry.setAttribute('uv', new T.Float32BufferAttribute(uvs, 2));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    patches.push({ geometry, sdfTexture, sdfRange, center: junc });
  }

  return patches;
}
