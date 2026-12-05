import * as T from 'three';

/**
 * Cities: Skylines-style Planar Graph Walkway Mesh Generator
 * 1. Resamples Catmull-Rom walkways and auto-snaps/splits intersections & T-junctions.
 * 2. Computes Trim-Back (setback) distances at every junction node based on incident angles & widths.
 * 3. Generates flat, zero-overlap Junction Polygons with Quadratic Bezier Fillet curb corners.
 * 4. Emits single unified BufferGeometry with continuous arc-length UVs & curb borders.
 */
export function buildWalkwayGraphGeometry(walkPaths, options = {}) {
  const {
    sampleY = (x, z) => 0.08,
    sampleNormal = () => [0, 1, 0],
    hqStairClip = null,
    hqPlazaClip = null,
    roadYOffset = 0.095
  } = options;

  if (!walkPaths || walkPaths.length === 0) return null;

  // --- Step 1: Sample each input path into dense polylines ---
  const rawPolys = [];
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
    if (isClosed && pts.length > 2) {
      pts[pts.length - 1] = { x: pts[0].x, z: pts[0].z };
    }
    rawPolys.push({
      id: wp.id || `walk_${rawPolys.length}`,
      width: Math.max(0.8, wp.width || 2.0),
      pts,
      isClosed
    });
  }
  if (rawPolys.length === 0) return null;

  // --- Helper: 2D segment intersection & point-to-segment projection ---
  const segIntersect = (ax, az, bx, bz, cx, cz, dx, dz) => {
    const rX = bx - ax, rZ = bz - az;
    const sX = dx - cx, sZ = dz - cz;
    const denom = rX * sZ - rZ * sX;
    if (Math.abs(denom) < 1e-6) return null;
    const qpx = cx - ax, qpz = cz - az;
    const t = (qpx * sZ - qpz * sX) / denom;
    const u = (qpx * rZ - qpz * rX) / denom;
    if (t > 0.01 && t < 0.99 && u > 0.01 && u < 0.99) {
      return { t, u, x: ax + t * rX, z: az + t * rZ };
    }
    return null;
  };

  const projPointOnSeg = (px, pz, ax, az, bx, bz) => {
    const dx = bx - ax, dz = bz - az;
    const l2 = dx * dx + dz * dz;
    if (l2 < 1e-8) return { t: 0, x: ax, z: az, dist: Math.hypot(px - ax, pz - az) };
    const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / l2));
    const qx = ax + t * dx, qz = az + t * dz;
    return { t, x: qx, z: qz, dist: Math.hypot(px - qx, pz - qz) };
  };

  // --- Step 2: Planarization (collect splits at crossings & T-snaps) ---
  // For each poly, store split parameters: { segIdx, t, x, z }
  const polySplits = rawPolys.map(() => []);

  // 2a. Segment-segment crossings between different polylines
  for (let p1 = 0; p1 < rawPolys.length; p1++) {
    const pts1 = rawPolys[p1].pts;
    for (let p2 = p1 + 1; p2 < rawPolys.length; p2++) {
      const pts2 = rawPolys[p2].pts;
      for (let i = 0; i < pts1.length - 1; i++) {
        for (let j = 0; j < pts2.length - 1; j++) {
          const hit = segIntersect(
            pts1[i].x, pts1[i].z, pts1[i + 1].x, pts1[i + 1].z,
            pts2[j].x, pts2[j].z, pts2[j + 1].x, pts2[j + 1].z
          );
          if (hit) {
            polySplits[p1].push({ segIdx: i, t: hit.t, x: hit.x, z: hit.z });
            polySplits[p2].push({ segIdx: j, t: hit.u, x: hit.x, z: hit.z });
          }
        }
      }
    }
  }

  // 2b. Endpoint-to-other-polyline T-snaps (snapRadius = 1.05m)
  const snapRadius = 1.05;
  for (let p1 = 0; p1 < rawPolys.length; p1++) {
    if (rawPolys[p1].isClosed) continue;
    const pts1 = rawPolys[p1].pts;
    for (const endIdx of [0, pts1.length - 1]) {
      const ep = pts1[endIdx];
      let best = null;
      for (let p2 = 0; p2 < rawPolys.length; p2++) {
        if (p1 === p2) continue;
        const pts2 = rawPolys[p2].pts;
        for (let j = 0; j < pts2.length - 1; j++) {
          const pr = projPointOnSeg(ep.x, ep.z, pts2[j].x, pts2[j].z, pts2[j + 1].x, pts2[j + 1].z);
          if (pr.dist < snapRadius && (!best || pr.dist < best.dist)) {
            best = { p2, segIdx: j, t: pr.t, x: pr.x, z: pr.z, dist: pr.dist };
          }
        }
      }
      if (best) {
        pts1[endIdx] = { x: best.x, z: best.z };
        if (best.t > 0.02 && best.t < 0.98) {
          polySplits[best.p2].push({ segIdx: best.segIdx, t: best.t, x: best.x, z: best.z });
        }
      } else if (rawPolys[p1].id !== 'walk:commons-ring') {
        // Free terminal endpoint (e.g. building threshold): extend +0.42m so it tucks cleanly under building steps
        const neighbor = endIdx === 0 ? pts1[1] : pts1[pts1.length - 2];
        const dx = ep.x - neighbor.x, dz = ep.z - neighbor.z;
        const l = Math.hypot(dx, dz);
        if (l > 1e-4) {
          pts1[endIdx] = { x: ep.x + (dx / l) * 0.42, z: ep.z + (dz / l) * 0.42 };
        }
      }
    }
  }

  // 2b-bis. Interior Merge/Divergence Split: detect where two paths share a corridor and then diverge
  const overlapRadius = 0.72;
  const distToPoly = (x, z, pts2) => {
    let best = null;
    for (let j = 0; j < pts2.length - 1; j++) {
      const pr = projPointOnSeg(x, z, pts2[j].x, pts2[j].z, pts2[j + 1].x, pts2[j + 1].z);
      if (!best || pr.dist < best.dist) best = { segIdx: j, t: pr.t, x: pr.x, z: pr.z, dist: pr.dist };
    }
    return best;
  };
  for (let p1 = 0; p1 < rawPolys.length; p1++) {
    const pts1 = rawPolys[p1].pts;
    if (pts1.length < 3) continue;
    for (let p2 = 0; p2 < rawPolys.length; p2++) {
      if (p1 === p2) continue;
      const pts2 = rawPolys[p2].pts;
      const near = pts1.map(pt => distToPoly(pt.x, pt.z, pts2));
      for (let k = 1; k < pts1.length - 1; k++) {
        if (!near[k] || near[k].dist >= overlapRadius) continue;
        const prevFar = !near[k - 1] || near[k - 1].dist >= overlapRadius + 0.12;
        const nextFar = !near[k + 1] || near[k + 1].dist >= overlapRadius + 0.12;
        if (prevFar || nextFar) {
          const hit = near[k];
          polySplits[p1].push({ segIdx: k - 1, t: 1.0, x: hit.x, z: hit.z });
          if (hit.t > 0.02 && hit.t < 0.98) {
            polySplits[p2].push({ segIdx: hit.segIdx, t: hit.t, x: hit.x, z: hit.z });
          }
        }
      }
    }
  }

  // 2c. Break polylines at all split points into graph chains
  const splitChains = [];
  for (let p = 0; p < rawPolys.length; p++) {
    const poly = rawPolys[p];
    const pts = poly.pts;
    const splits = polySplits[p].sort((a, b) => (a.segIdx - b.segIdx) || (a.t - b.t));

    let curChain = [{ x: pts[0].x, z: pts[0].z }];
    let spIdx = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      while (spIdx < splits.length && splits[spIdx].segIdx === i) {
        const sp = splits[spIdx++];
        const last = curChain[curChain.length - 1];
        if (Math.hypot(sp.x - last.x, sp.z - last.z) > 0.05) {
          curChain.push({ x: sp.x, z: sp.z });
        }
        if (curChain.length >= 2) {
          splitChains.push({ id: poly.id, width: poly.width, pts: curChain });
        }
        curChain = [{ x: sp.x, z: sp.z }];
      }
      const nxt = pts[i + 1];
      const last = curChain[curChain.length - 1];
      if (Math.hypot(nxt.x - last.x, nxt.z - last.z) > 0.05) {
        curChain.push({ x: nxt.x, z: nxt.z });
      }
    }
    if (curChain.length >= 2) {
      splitChains.push({ id: poly.id, width: poly.width, pts: curChain });
    }
  }

  // --- Step 3: Build NetNodes (merge nearby endpoints within 0.45m) & NetSegments ---
  const nodes = [];
  const mergeRadius = 0.45;
  const getOrCreateNode = (x, z) => {
    for (const n of nodes) {
      if (Math.hypot(n.x - x, n.z - z) < mergeRadius) return n;
    }
    const n = { id: nodes.length, x, z, stubs: [] };
    nodes.push(n);
    return n;
  };

  const segments = [];
  for (const ch of splitChains) {
    const startNode = getOrCreateNode(ch.pts[0].x, ch.pts[0].z);
    const endNode = getOrCreateNode(ch.pts[ch.pts.length - 1].x, ch.pts[ch.pts.length - 1].z);
    if (startNode === endNode && ch.pts.length < 4) continue;

    // Snap endpoints exactly to node coordinates
    const pts = ch.pts.map(p => ({ x: p.x, z: p.z }));
    pts[0] = { x: startNode.x, z: startNode.z };
    pts[pts.length - 1] = { x: endNode.x, z: endNode.z };

    // Resample smoothly so segment has ~0.22m point density for curved draping
    const totalLen = pts.reduce((acc, p, idx) => idx === 0 ? 0 : acc + Math.hypot(p.x - pts[idx - 1].x, p.z - pts[idx - 1].z), 0);
    if (totalLen < 0.25) continue;

    const curve = new T.CatmullRomCurve3(pts.map(p => new T.Vector3(p.x, 0, p.z)), false, 'centripetal');
    const denseCount = Math.max(8, Math.ceil(curve.getLength() / 0.22));
    const densePts = [];
    for (let i = 0; i <= denseCount; i++) {
      const v = curve.getPointAt(i / denseCount);
      densePts.push({ x: v.x, z: v.z });
    }
    densePts[0] = { x: startNode.x, z: startNode.z };
    densePts[densePts.length - 1] = { x: endNode.x, z: endNode.z };

    const seg = {
      id: ch.id,
      width: ch.width,
      halfW: ch.width * 0.5,
      startNode,
      endNode,
      pts: densePts,
      trimStart: 0,
      trimEnd: 0
    };
    const segIdx = segments.length;
    segments.push(seg);

    // Compute outgoing direction from startNode and endNode
    const dirFrom = (arr, fromStart) => {
      const origin = fromStart ? arr[0] : arr[arr.length - 1];
      let target = fromStart ? arr[1] : arr[arr.length - 2];
      // Look ~0.6m ahead for stable tangent direction
      let acc = 0;
      if (fromStart) {
        for (let i = 1; i < arr.length; i++) {
          acc += Math.hypot(arr[i].x - arr[i - 1].x, arr[i].z - arr[i - 1].z);
          target = arr[i];
          if (acc >= 0.65) break;
        }
      } else {
        for (let i = arr.length - 2; i >= 0; i--) {
          acc += Math.hypot(arr[i + 1].x - arr[i].x, arr[i + 1].z - arr[i].z);
          target = arr[i];
          if (acc >= 0.65) break;
        }
      }
      const dx = target.x - origin.x, dz = target.z - origin.z;
      const l = Math.hypot(dx, dz) || 1;
      return { dx: dx / l, dz: dz / l, angle: Math.atan2(dz, dx) };
    };

    const dStart = dirFrom(densePts, true);
    const dEnd = dirFrom(densePts, false);
    startNode.stubs.push({ segIdx, isStart: true, ...dStart, halfW: seg.halfW });
    endNode.stubs.push({ segIdx, isStart: false, ...dEnd, halfW: seg.halfW });
  }

  // --- Step 3b: Merge degree-2 nodes into continuous smooth segments (eliminates 90-deg corner boxes) ---
  let mergedAny = true;
  while (mergedAny) {
    mergedAny = false;
    for (const node of nodes) {
      if (node.stubs.length !== 2) continue;
      const stA = node.stubs[0], stB = node.stubs[1];
      if (stA.segIdx === stB.segIdx) continue;
      const segA = segments[stA.segIdx];
      const segB = segments[stB.segIdx];
      if (!segA || !segB || segA.removed || segB.removed) continue;

      // Orient segA to end at node, and segB to start at node
      const ptsA = stA.isStart ? [...segA.pts].reverse() : [...segA.pts];
      const ptsB = stB.isStart ? [...segB.pts] : [...segB.pts].reverse();
      const combined = [...ptsA, ...ptsB.slice(1)];

      const otherA = stA.isStart ? segA.endNode : segA.startNode;
      const otherB = stB.isStart ? segB.endNode : segB.startNode;
      if (otherA === node || otherB === node) continue;

      const curve = new T.CatmullRomCurve3(combined.map(p => new T.Vector3(p.x, 0, p.z)), false, 'centripetal');
      const denseCount = Math.max(8, Math.ceil(curve.getLength() / 0.22));
      const densePts = [];
      for (let i = 0; i <= denseCount; i++) {
        const v = curve.getPointAt(i / denseCount);
        densePts.push({ x: v.x, z: v.z });
      }
      densePts[0] = { x: otherA.x, z: otherA.z };
      densePts[densePts.length - 1] = { x: otherB.x, z: otherB.z };

      const newSegIdx = segments.length;
      const newSeg = {
        id: segA.id,
        width: (segA.width + segB.width) * 0.5,
        halfW: (segA.halfW + segB.halfW) * 0.5,
        startNode: otherA,
        endNode: otherB,
        pts: densePts,
        trimStart: 0,
        trimEnd: 0
      };
      segments.push(newSeg);
      segA.removed = true;
      segB.removed = true;
      node.stubs = [];

      const dirFromNew = (arr, fromStart) => {
        const origin = fromStart ? arr[0] : arr[arr.length - 1];
        let target = fromStart ? arr[1] : arr[arr.length - 2];
        let acc = 0;
        if (fromStart) {
          for (let i = 1; i < arr.length; i++) {
            acc += Math.hypot(arr[i].x - arr[i - 1].x, arr[i].z - arr[i - 1].z);
            target = arr[i];
            if (acc >= 0.65) break;
          }
        } else {
          for (let i = arr.length - 2; i >= 0; i--) {
            acc += Math.hypot(arr[i + 1].x - arr[i].x, arr[i + 1].z - arr[i].z);
            target = arr[i];
            if (acc >= 0.65) break;
          }
        }
        const dx = target.x - origin.x, dz = target.z - origin.z;
        const l = Math.hypot(dx, dz) || 1;
        return { dx: dx / l, dz: dz / l, angle: Math.atan2(dz, dx) };
      };

      const replaceStub = (targetNode, oldIdx, isStart, dir) => {
        const idx = targetNode.stubs.findIndex(s => s.segIdx === oldIdx);
        const stub = { segIdx: newSegIdx, isStart, ...dir, halfW: newSeg.halfW };
        if (idx >= 0) targetNode.stubs[idx] = stub;
        else targetNode.stubs.push(stub);
      };
      replaceStub(otherA, stA.segIdx, true, dirFromNew(densePts, true));
      replaceStub(otherB, stB.segIdx, false, dirFromNew(densePts, false));
      mergedAny = true;
      break;
    }
  }

  // --- Step 3c: Remove Duplicate / Overlapping Segments (eliminates parallel z-fighting) ---
  const segDistToSeg = (px, pz, targetPts) => {
    let minD = Infinity;
    for (let j = 0; j < targetPts.length - 1; j++) {
      const pr = projPointOnSeg(px, pz, targetPts[j].x, targetPts[j].z, targetPts[j + 1].x, targetPts[j + 1].z);
      if (pr.dist < minD) minD = pr.dist;
    }
    return minD;
  };
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (seg.removed || seg.pts.length < 3) continue;
    const step = Math.max(1, Math.floor(seg.pts.length / 10));
    let totalSamples = 0;
    const samples = [];
    for (let k = 1; k < seg.pts.length - 1; k += step) {
      const p = seg.pts[k];
      if (Math.hypot(p.x - seg.startNode.x, p.z - seg.startNode.z) < seg.halfW * 1.1) continue;
      if (Math.hypot(p.x - seg.endNode.x, p.z - seg.endNode.z) < seg.halfW * 1.1) continue;
      samples.push(p);
      totalSamples++;
    }
    if (totalSamples === 0) continue;

    let isDup = false;
    for (let j = 0; j < i; j++) {
      const other = segments[j];
      if (other.removed) continue;
      let hitCount = 0;
      for (const sp of samples) {
        if (segDistToSeg(sp.x, sp.z, other.pts) < 0.95) hitCount++;
      }
      if (hitCount / totalSamples >= 0.55) {
        isDup = true;
        break;
      }
    }
    if (isDup) {
      seg.removed = true;
      seg.startNode.stubs = seg.startNode.stubs.filter(s => s.segIdx !== i);
      seg.endNode.stubs = seg.endNode.stubs.filter(s => s.segIdx !== i);
    }
  }

  // --- Step 4: Trim Back (Setback) at Junction Nodes (degree >= 3 ONLY) ---
  for (const node of nodes) {
    if (node.stubs.length < 3) continue;
    // Sort stubs counter-clockwise by polar angle
    node.stubs.sort((a, b) => a.angle - b.angle);

    // Deduplicate near-identical overlapping stubs? Keep all, handle small angles safely
    const m = node.stubs.length;
    for (let i = 0; i < m; i++) {
      const sA = node.stubs[i];
      const sPrev = node.stubs[(i - 1 + m) % m];
      const sNext = node.stubs[(i + 1) % m];

      const calcSetback = (s1, s2, dTheta) => {
        if (dTheta <= 0.15) return s1.halfW * 1.8;
        if (dTheta >= Math.PI - 0.08) return s1.halfW * 0.35; // Nearly straight 180 deg pass-through
        const sinD = Math.sin(dTheta);
        const raw = (s2.halfW + s1.halfW * Math.cos(dTheta)) / Math.max(0.22, sinD);
        // Add fillet margin (0.45m) for smooth rounded junction corners
        return Math.max(s1.halfW * 0.55, raw + 0.45);
      };

      const dPrev = (sA.angle - sPrev.angle + Math.PI * 2) % (Math.PI * 2);
      const dNext = (sNext.angle - sA.angle + Math.PI * 2) % (Math.PI * 2);
      const trim = Math.max(calcSetback(sA, sPrev, dPrev), calcSetback(sA, sNext, dNext));

      const seg = segments[sA.segIdx];
      const segLen = seg.pts.reduce((a, p, idx) => idx === 0 ? 0 : a + Math.hypot(p.x - seg.pts[idx - 1].x, p.z - seg.pts[idx - 1].z), 0);
      const clampedTrim = Math.min(trim, segLen * 0.38, sA.halfW * 3.2);
      sA.trim = clampedTrim;
      if (sA.isStart) seg.trimStart = clampedTrim;
      else seg.trimEnd = clampedTrim;
    }
  }

  // --- Geometry Buffers ---
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];

  const isClippedByHQStair = (x, z) => {
    if (hqStairClip && Math.abs(x - hqStairClip.cross) < hqStairClip.width / 2 && z >= hqStairClip.start && z <= hqStairClip.end) {
      return true;
    }
    if (hqPlazaClip && x > hqPlazaClip.minX && x < hqPlazaClip.maxX && z > hqPlazaClip.minZ && z < hqPlazaClip.maxZ) {
      return true;
    }
    return false;
  };

  const pushVert = (x, z, u, v) => {
    const y = sampleY(x, z) + roadYOffset;
    const [nx, ny, nz] = sampleNormal(x, z);
    const idx = positions.length / 3;
    positions.push(x, y, z);
    normals.push(nx, ny, nz);
    uvs.push(u, v);
    return idx;
  };

  const pushTri = (a, b, c) => {
    const cx = (positions[a * 3] + positions[b * 3] + positions[c * 3]) / 3;
    const cz = (positions[a * 3 + 2] + positions[b * 3 + 2] + positions[c * 3 + 2]) / 3;
    if (isClippedByHQStair(cx, cz)) return;
    indices.push(a, b, c);
  };

  // --- Helper: Extract trimmed polyline from a segment ---
  const trimPolyline = (pts, trimStart, trimEnd) => {
    const cum = [0];
    for (let i = 1; i < pts.length; i++) {
      cum.push(cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z));
    }
    const total = cum[cum.length - 1];
    const s0 = Math.min(trimStart, total * 0.45);
    const s1 = Math.max(s0 + 0.05, total - Math.min(trimEnd, total * 0.45));

    const sampleAtDist = (d) => {
      for (let i = 0; i < cum.length - 1; i++) {
        if (d >= cum[i] - 1e-6 && d <= cum[i + 1] + 1e-6) {
          const span = cum[i + 1] - cum[i];
          const t = span > 1e-6 ? (d - cum[i]) / span : 0;
          return {
            x: pts[i].x + (pts[i + 1].x - pts[i].x) * t,
            z: pts[i].z + (pts[i + 1].z - pts[i].z) * t
          };
        }
      }
      return pts[pts.length - 1];
    };

    const out = [sampleAtDist(s0)];
    for (let i = 1; i < pts.length - 1; i++) {
      if (cum[i] > s0 + 0.04 && cum[i] < s1 - 0.04) out.push(pts[i]);
    }
    out.push(sampleAtDist(s1));
    return out;
  };

  // --- Step 5: Emit Trimmed Segment Ribbons ---
  const cols = 6;
  for (const seg of segments) {
    if (seg.removed) continue;
    const tPts = trimPolyline(seg.pts, seg.trimStart, seg.trimEnd);
    if (tPts.length < 2) continue;

    // Compute smooth tangents & cumulative arc length
    const rawTans = [];
    const accLens = [0];
    for (let i = 0; i < tPts.length; i++) {
      if (i > 0) accLens.push(accLens[i - 1] + Math.hypot(tPts[i].x - tPts[i - 1].x, tPts[i].z - tPts[i - 1].z));
      const pPrev = tPts[Math.max(0, i - 1)];
      const pNext = tPts[Math.min(tPts.length - 1, i + 1)];
      const dx = pNext.x - pPrev.x, dz = pNext.z - pPrev.z;
      const l = Math.hypot(dx, dz) || 1;
      rawTans.push({ x: dx / l, z: dz / l });
    }
    const smoothTans = rawTans.map((_, i) => {
      let sx = 0, sz = 0;
      for (let k = -2; k <= 2; k++) {
        const idx = Math.max(0, Math.min(rawTans.length - 1, i + k));
        sx += rawTans[idx].x;
        sz += rawTans[idx].z;
      }
      const l = Math.hypot(sx, sz) || 1;
      return { x: sx / l, z: sz / l };
    });

    // Save exact cut cross-section endpoints for junction stitching
    seg.cutStart = {
      pt: tPts[0],
      tanOut: { x: smoothTans[0].x, z: smoothTans[0].z } // pointing into segment (away from startNode)
    };
    const lastI = tPts.length - 1;
    seg.cutEnd = {
      pt: tPts[lastI],
      tanOut: { x: -smoothTans[lastI].x, z: -smoothTans[lastI].z } // pointing into segment (away from endNode)
    };

    const baseV = positions.length / 3;
    for (let i = 0; i < tPts.length; i++) {
      const pt = tPts[i];
      const tan = smoothTans[i];
      const nx = -tan.z, nz = tan.x;
      for (let j = 0; j <= cols; j++) {
        const frac = j / cols;
        const w = -seg.halfW + seg.width * frac;
        pushVert(pt.x + nx * w, pt.z + nz * w, frac, accLens[i]);
      }
    }

    for (let i = 0; i < tPts.length - 1; i++) {
      const r0 = baseV + i * (cols + 1);
      const r1 = baseV + (i + 1) * (cols + 1);
      for (let j = 0; j < cols; j++) {
        const p00 = r0 + j, p01 = r0 + j + 1;
        const p10 = r1 + j, p11 = r1 + j + 1;
        pushTri(p00, p01, p10);
        pushTri(p01, p11, p10);
      }
    }
  }

  // --- Step 6: Emit Junction Polygons with Quadratic Bezier Fillet Curb Corners (degree >= 3 ONLY) ---
  for (const node of nodes) {
    if (node.stubs.length < 3) continue;

    // Gather valid cut frames for each stub (CCW sorted by polar angle)
    const stubFrames = [];
    for (const st of node.stubs) {
      const seg = segments[st.segIdx];
      const cut = st.isStart ? seg.cutStart : seg.cutEnd;
      if (!cut) continue;
      // tanOut points away from node into the segment
      // Right-hand normal (-tanOut.z, tanOut.x) points in +90 deg CCW direction around node?
      // Check: if tanOut = (1,0) (+X), CCW (+90 deg) is (0, -1) in X-Z? Wait:
      // Standard atan2(z, x): +X is 0, +Z is +PI/2!
      // Let's use atan2(z, x) consistently:
      // In (x, z) plane, increasing angle (0 -> +PI/2) rotates (1, 0) to (0, 1):
      // So +90 deg in angle = (-tan.z, tan.x)! Wait: for (1,0), (-0, 1) = (0, 1) (+Z, which IS +PI/2!).
      // And -90 deg in angle = (tan.z, -tan.x)!
      // Therefore, as we walk around node in INCREASING angle (stubs sorted by atan2(z,x)):
      // The CW edge (smaller angle, facing previous stub) is at + (tan.z, -tan.x) * halfW!
      // The CCW edge (larger angle, facing next stub) is at + (-tan.z, tan.x) * halfW!
      const pt = cut.pt;
      const t = cut.tanOut;
      const cwEdge = { x: pt.x + t.z * st.halfW, z: pt.z - t.x * st.halfW };
      const ccwEdge = { x: pt.x - t.z * st.halfW, z: pt.z + t.x * st.halfW };
      stubFrames.push({ pt, tanOut: t, cwEdge, ccwEdge, halfW: st.halfW });
    }
    if (stubFrames.length < 2) continue;

    // Build closed boundary ring of { x, z, u, v }
    const ring = [];
    const filletSegs = 6;
    const m = stubFrames.length;
    for (let i = 0; i < m; i++) {
      const cur = stubFrames[i];
      const nxt = stubFrames[(i + 1) % m];

      // Cut-seam across stub: cwEdge (curb u=0) -> center pt (u=0.5) -> ccwEdge (curb u=0)
      ring.push({ x: cur.cwEdge.x, z: cur.cwEdge.z, u: 0.0, v: 0.0 });
      ring.push({ x: cur.pt.x, z: cur.pt.z, u: 0.5, v: 0.0 });
      ring.push({ x: cur.ccwEdge.x, z: cur.ccwEdge.z, u: 0.0, v: 0.0 });

      // Fillet corner from cur.ccwEdge to nxt.cwEdge
      // Intersect ray(cur.ccwEdge, -cur.tanOut) with ray(nxt.cwEdge, -nxt.tanOut)
      const r1x = -cur.tanOut.x, r1z = -cur.tanOut.z;
      const r2x = -nxt.tanOut.x, r2z = -nxt.tanOut.z;
      const denom = r1x * r2z - r1z * r2x;
      let ctrlX = (cur.ccwEdge.x + nxt.cwEdge.x) * 0.5;
      let ctrlZ = (cur.ccwEdge.z + nxt.cwEdge.z) * 0.5;
      if (Math.abs(denom) > 0.12) {
        const dx = nxt.cwEdge.x - cur.ccwEdge.x;
        const dz = nxt.cwEdge.z - cur.ccwEdge.z;
        const t1 = (dx * r2z - dz * r2x) / denom;
        const maxReach = Math.max(cur.halfW, nxt.halfW) * 3.0;
        if (t1 > 0 && t1 < maxReach) {
          ctrlX = cur.ccwEdge.x + r1x * t1;
          ctrlZ = cur.ccwEdge.z + r1z * t1;
        }
      }

      let arcAcc = 0;
      let prevFx = cur.ccwEdge.x, prevFz = cur.ccwEdge.z;
      for (let k = 1; k < filletSegs; k++) {
        const s = k / filletSegs;
        const oms = 1 - s;
        const fx = oms * oms * cur.ccwEdge.x + 2 * oms * s * ctrlX + s * s * nxt.cwEdge.x;
        const fz = oms * oms * cur.ccwEdge.z + 2 * oms * s * ctrlZ + s * s * nxt.cwEdge.z;
        arcAcc += Math.hypot(fx - prevFx, fz - prevFz);
        prevFx = fx; prevFz = fz;
        ring.push({ x: fx, z: fz, u: 0.0, v: arcAcc });
      }
    }

    // Triangulate fan from node center (u=0.5) to ring (verify CCW upward normal in X-Z -> +Y)
    const centerIdx = pushVert(node.x, node.z, 0.5, 0.0);
    const ringIndices = ring.map(rp => pushVert(rp.x, rp.z, rp.u, rp.v));
    for (let i = 0; i < ringIndices.length; i++) {
      const a = ringIndices[i];
      const b = ringIndices[(i + 1) % ringIndices.length];
      // Check signed cross product in X-Z so normal points +Y:
      // (a - c) x (b - c) has Y = (az - cz)*(bx - cx) - (ax - cx)*(bz - cz)
      const ax = positions[a * 3] - node.x;
      const az = positions[a * 3 + 2] - node.z;
      const bx = positions[b * 3] - node.x;
      const bz = positions[b * 3 + 2] - node.z;
      const crossY = az * bx - ax * bz;
      if (crossY >= 0) pushTri(centerIdx, a, b);
      else pushTri(centerIdx, b, a);
    }
  }

  if (indices.length === 0) return null;

  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new T.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new T.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

/**
 * Builds the expanded HQ Forecourt Plaza using the exact same World-XZ stone grain +
 * outer 0.42m curb stones, with open curb-free thresholds at HQ door, stair, and E/W walkways.
 */
export function buildHQPlazaGeometry(options = {}) {
  const {
    cx = 0,
    cz = 6.55,
    w = 14.0,
    d = 6.9,
    r = 1.4,
    sampleY = (x, z) => 0.08,
    sampleNormal = () => [0, 1, 0],
    roadYOffset = 0.095
  } = options;

  const hw = w * 0.5;
  const hd = d * 0.5;
  const cr = Math.min(r, hw - 0.2, hd - 0.2);

  // Sample outer rounded-rectangle perimeter densely in CCW order
  const perimeter = [];
  const pushArc = (acx, acz, startA, endA, segs) => {
    for (let i = 0; i <= segs; i++) {
      const a = startA + (i / segs) * (endA - startA);
      perimeter.push({ x: cx + acx + Math.cos(a) * cr, z: cz + acz + Math.sin(a) * cr });
    }
  };
  const pushLine = (x0, z0, x1, z1, segs) => {
    for (let i = 1; i < segs; i++) {
      const t = i / segs;
      perimeter.push({ x: cx + x0 + (x1 - x0) * t, z: cz + z0 + (z1 - z0) * t });
    }
  };

  pushArc(hw - cr, hd - cr, 0, Math.PI * 0.5, 10);
  pushLine(hw - cr, hd, -(hw - cr), hd, 24);
  pushArc(-(hw - cr), hd - cr, Math.PI * 0.5, Math.PI, 10);
  pushLine(-hw, hd - cr, -hw, -(hd - cr), 14);
  pushArc(-(hw - cr), -(hd - cr), Math.PI, Math.PI * 1.5, 10);
  pushLine(-(hw - cr), -hd, hw - cr, -hd, 24);
  pushArc(hw - cr, -(hd - cr), Math.PI * 1.5, Math.PI * 2, 10);
  pushLine(hw, -(hd - cr), hw, hd - cr, 14);

  const isOpenMouth = (wx, wz) => {
    if (Math.abs(wx) < 1.30 && wz < cz - hd + 0.45) return true; // North HQ door
    if (Math.abs(wx) < 2.65 && wz > cz + hd - 0.45) return true; // South HQ arrival stair
    if (wx < cx - hw + 0.45 && wz > 4.65 && wz < 6.35) return true; // West walkway
    if (wx > cx + hw - 0.45 && wz > 4.65 && wz < 6.35) return true; // East walkway
    return false;
  };

  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];

  const pushV = (x, z, u, v) => {
    const y = sampleY(x, z) + roadYOffset;
    const [nx, ny, nz] = sampleNormal(x, z);
    const idx = positions.length / 3;
    positions.push(x, y, z);
    normals.push(nx, ny, nz);
    uvs.push(u, v);
    return idx;
  };

  const curbBand = 0.28;
  const outerRing = [];
  const innerRing = [];
  let arcAcc = 0;

  for (let i = 0; i < perimeter.length; i++) {
    const p = perimeter[i];
    if (i > 0) arcAcc += Math.hypot(p.x - perimeter[i - 1].x, p.z - perimeter[i - 1].z);
    const dx = cx - p.x, dz = cz - p.z;
    const l = Math.hypot(dx, dz) || 1;
    const inX = dx / l, inZ = dz / l;

    const open = isOpenMouth(p.x, p.z);
    outerRing.push(pushV(p.x, p.z, open ? 0.5 : 0.0, arcAcc));
    innerRing.push(pushV(p.x + inX * curbBand, p.z + inZ * curbBand, open ? 0.5 : 0.145, arcAcc));
  }

  // Dense interior terrain-draping grid (eliminates grass poke-through on slopes)
  const gxN = 14, gzN = 8;
  const innerMargin = curbBand + 0.15;
  const inHW = hw - innerMargin;
  const inHD = hd - innerMargin;
  const gridIdx = [];
  for (let iz = 0; iz <= gzN; iz++) {
    const row = [];
    const wz = cz - inHD + (iz / gzN) * (2 * inHD);
    for (let ix = 0; ix <= gxN; ix++) {
      const wx = cx - inHW + (ix / gxN) * (2 * inHW);
      // Clamp corners inside rounded inner boundary
      const lx = wx - cx, lz = wz - cz;
      const inR = Math.max(0.2, cr - innerMargin);
      const ax = Math.abs(lx) - (inHW - inR);
      const az = Math.abs(lz) - (inHD - inR);
      let px = wx, pz = wz;
      if (ax > 0 && az > 0) {
        const dCorner = Math.hypot(ax, az);
        if (dCorner > inR) {
          const s = inR / dCorner;
          px = cx + Math.sign(lx) * (inHW - inR + ax * s);
          pz = cz + Math.sign(lz) * (inHD - inR + az * s);
        }
      }
      row.push(pushV(px, pz, 0.5, 0.0));
    }
    gridIdx.push(row);
  }

  // Triangulate interior grid (CCW upward +Y)
  for (let iz = 0; iz < gzN; iz++) {
    for (let ix = 0; ix < gxN; ix++) {
      const a = gridIdx[iz][ix];
      const b = gridIdx[iz][ix + 1];
      const c = gridIdx[iz + 1][ix];
      const dIdx = gridIdx[iz + 1][ix + 1];
      indices.push(a, c, b);
      indices.push(b, c, dIdx);
    }
  }

  // Stitch outer curb ring & connect innerRing to nearest grid border vertex
  const borderVerts = [
    ...gridIdx[0],
    ...gridIdx.slice(1).map(r => r[gxN]),
    ...gridIdx[gzN].slice(0, -1).reverse(),
    ...gridIdx.slice(1, -1).reverse().map(r => r[0])
  ];
  const nearestBorder = (vx, vz) => {
    let best = borderVerts[0], bestD = Infinity;
    for (const bi of borderVerts) {
      const dd = Math.hypot(positions[bi * 3] - vx, positions[bi * 3 + 2] - vz);
      if (dd < bestD) { bestD = dd; best = bi; }
    }
    return best;
  };

  const n = perimeter.length;
  for (let i = 0; i < n; i++) {
    const nxt = (i + 1) % n;
    const o0 = outerRing[i], o1 = outerRing[nxt];
    const i0 = innerRing[i], i1 = innerRing[nxt];
    const ax = positions[o0 * 3] - cx, az = positions[o0 * 3 + 2] - cz;
    const bx = positions[o1 * 3] - cx, bz = positions[o1 * 3 + 2] - cz;
    const crossY = az * bx - ax * bz;
    const b0 = nearestBorder(positions[i0 * 3], positions[i0 * 3 + 2]);
    const b1 = nearestBorder(positions[i1 * 3], positions[i1 * 3 + 2]);
    if (crossY >= 0) {
      indices.push(o0, o1, i0);
      indices.push(o1, i1, i0);
      if (b0 === b1) {
        indices.push(b0, i0, i1);
      } else {
        indices.push(b0, i0, i1);
        indices.push(b0, i1, b1);
      }
    } else {
      indices.push(o0, i0, o1);
      indices.push(o1, i0, i1);
      if (b0 === b1) {
        indices.push(b0, i1, i0);
      } else {
        indices.push(b0, i1, i0);
        indices.push(b0, b1, i1);
      }
    }
  }

  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new T.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new T.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}
