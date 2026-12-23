import * as THREE from 'three';

const ZERO_RADII = Object.freeze({ fl: 0, fr: 0, bl: 0, br: 0 });

const NON_ROUNDABLE_GEO_TYPES = new Set([
  'CylinderGeometry',
  'SphereGeometry',
  'TorusGeometry',
  'LatheGeometry',
  'ConeGeometry',
  'IcosahedronGeometry',
  'OctahedronGeometry',
  'DodecahedronGeometry',
  'TubeGeometry',
  'PlaneGeometry',
  'CircleGeometry',
  'RingGeometry'
]);

/**
 * Returns false for curved/non-box primitives (cylinders, domes, dishes, planes) and
 * internal night-showcase/hollow parts so corner rounding can never crush them into an AABB box.
 */
export function canRoundMeshCorners(mesh) {
  if (!mesh || !mesh.isMesh) return false;
  if (mesh.userData?.noCornerRound || mesh.userData?.hqNightShowcase || mesh.parent?.name === 'hq-f1-hollow') {
    return false;
  }
  const srcGeo = mesh.userData.origGeometry || mesh.geometry;
  if (!srcGeo) return false;
  if (NON_ROUNDABLE_GEO_TYPES.has(srcGeo.type)) return false;
  return true;
}

/**
 * Returns the mesh's active corner radii, automatically inheriting chunkyBoxRadius on
 * auto-rounded building bodies so editing one corner never wipes the other 3 corners to sharp 0.
 */
export function getEffectiveCornerRadii(mesh) {
  if (!mesh || !mesh.isMesh) return { ...ZERO_RADII };
  if (mesh.userData?.cornerRadii) {
    return normalizeCornerRadii(mesh.userData.cornerRadii);
  }
  const srcGeo = mesh.userData?.origGeometry || mesh.geometry;
  const baseR = srcGeo?.userData?.chunkyBoxRadius;
  if (Number.isFinite(baseR) && baseR > 0.0005) {
    const r = +baseR.toFixed(3);
    return { fl: r, fr: r, bl: r, br: r };
  }
  return { ...ZERO_RADII };
}

export function normalizeCornerRadii(r) {
  if (!r || typeof r !== 'object') return { fl: 0, fr: 0, bl: 0, br: 0 };
  const clean = v => (Number.isFinite(v) && v > 0.0005 ? +v.toFixed(3) : 0);
  return {
    fl: clean(r.fl),
    fr: clean(r.fr),
    bl: clean(r.bl),
    br: clean(r.br)
  };
}

export function hasCornerRounding(r) {
  if (!r) return false;
  return (r.fl || 0) > 0.0005 || (r.fr || 0) > 0.0005 || (r.bl || 0) > 0.0005 || (r.br || 0) > 0.0005;
}

/**
 * Compute local original bounding box of a mesh (preserving pre-rounding bounds).
 */
export function getMeshOrigBounds(mesh) {
  if (!mesh || !mesh.isMesh) return null;
  if (!mesh.userData.origGeometry) {
    mesh.userData.origGeometry = mesh.geometry;
  }
  const srcGeo = mesh.userData.origGeometry;
  if (!srcGeo.boundingBox) srcGeo.computeBoundingBox();
  return srcGeo.boundingBox ? srcGeo.boundingBox.clone() : null;
}

/**
 * Inspect original geometry vertices to extract exact bottom & top XZ footprints.
 * Detects slanted / trapezoidal / tapered wedges (e.g. HQ AN PHIM logo shoulder, slanted glass tower)
 * so corner rounding preserves their exact sloped walls instead of squaring them to their AABB.
 */
export function getMeshVerticalProfile(mesh) {
  const bb = getMeshOrigBounds(mesh);
  if (!bb) return null;
  const srcGeo = mesh.userData.origGeometry;
  const minY = bb.min.y, maxY = bb.max.y;
  const h = maxY - minY;
  const fallback = {
    bb,
    minY, maxY,
    botMinX: bb.min.x, botMaxX: bb.max.x, botMinZ: bb.min.z, botMaxZ: bb.max.z,
    topMinX: bb.min.x, topMaxX: bb.max.x, topMinZ: bb.min.z, topMaxZ: bb.max.z,
    isSlanted: false
  };
  const pos = srcGeo?.attributes?.position;
  if (!pos || h < 0.004) return fallback;

  const tolY = Math.max(0.002, h * 0.015);
  let botMinX = Infinity, botMaxX = -Infinity, botMinZ = Infinity, botMaxZ = -Infinity, botCount = 0;
  let topMinX = Infinity, topMaxX = -Infinity, topMinZ = Infinity, topMaxZ = -Infinity, topCount = 0;

  const idx = srcGeo.index;
  const total = idx ? idx.count : pos.count;
  for (let i = 0; i < total; i++) {
    const vi = idx ? idx.getX(i) : i;
    const x = pos.getX(vi);
    const y = pos.getY(vi);
    const z = pos.getZ(vi);
    if (y <= minY + tolY) {
      if (x < botMinX) botMinX = x;
      if (x > botMaxX) botMaxX = x;
      if (z < botMinZ) botMinZ = z;
      if (z > botMaxZ) botMaxZ = z;
      botCount++;
    }
    if (y >= maxY - tolY) {
      if (x < topMinX) topMinX = x;
      if (x > topMaxX) topMaxX = x;
      if (z < topMinZ) topMinZ = z;
      if (z > topMaxZ) topMaxZ = z;
      topCount++;
    }
  }

  if (
    botCount < 3 || topCount < 3 ||
    botMaxX - botMinX < 0.004 || topMaxX - topMinX < 0.004 ||
    botMaxZ - botMinZ < 0.004 || topMaxZ - topMinZ < 0.004
  ) {
    return fallback;
  }

  const slantEps = 0.02;
  const isSlanted =
    Math.abs(topMinX - botMinX) > slantEps ||
    Math.abs(topMaxX - botMaxX) > slantEps ||
    Math.abs(topMinZ - botMinZ) > slantEps ||
    Math.abs(topMaxZ - botMaxZ) > slantEps;

  return {
    bb,
    minY, maxY,
    botMinX, botMaxX, botMinZ, botMaxZ,
    topMinX, topMaxX, topMinZ, topMaxZ,
    isSlanted
  };
}

/**
 * Maximum safe single-corner radius for a mesh in physical (scaled) world units.
 */
export function getMaxCornerRadius(mesh) {
  const prof = getMeshVerticalProfile(mesh);
  if (!prof) return 2.0;
  const sx = Math.max(0.01, Math.abs(mesh.scale?.x ?? 1));
  const sz = Math.max(0.01, Math.abs(mesh.scale?.z ?? 1));
  const botW = Math.max(0.05, (prof.botMaxX - prof.botMinX) * sx);
  const topW = Math.max(0.05, (prof.topMaxX - prof.topMinX) * sx);
  const botD = Math.max(0.05, (prof.botMaxZ - prof.botMinZ) * sz);
  const topD = Math.max(0.05, (prof.topMaxZ - prof.topMinZ) * sz);
  return Math.max(0.05, +(Math.min(botW, topW, botD, topD) * 0.5).toFixed(2));
}

function clampCornerRadiiForSpan(rawRadii, w, d) {
  let fl = Math.max(0, rawRadii.fl || 0);
  let fr = Math.max(0, rawRadii.fr || 0);
  let bl = Math.max(0, rawRadii.bl || 0);
  let br = Math.max(0, rawRadii.br || 0);

  const maxW = Math.max(0.002, w - 0.002);
  const maxD = Math.max(0.002, d - 0.002);
  const clampPair = (a, b, limit) => {
    const sum = a + b;
    if (sum > limit && sum > 0) {
      const k = limit / sum;
      return [a * k, b * k];
    }
    return [a, b];
  };
  [fl, fr] = clampPair(fl, fr, maxW);
  [bl, br] = clampPair(bl, br, maxW);
  [fl, bl] = clampPair(fl, bl, maxD);
  [fr, br] = clampPair(fr, br, maxD);
  [fl, fr] = clampPair(fl, fr, maxW);
  [bl, br] = clampPair(bl, br, maxW);
  return { fl, fr, bl, br };
}

/**
 * Build a clean 3D lofted rounded-corner rectangular OR slanted/trapezoidal prism geometry matching `prof`
 * with silky-smooth analytical normals, scale-compensated true circular arcs (never squashed ellipses under
 * non-uniform scale.x / scale.z), and clean world-metric UVs.
 * Outputs non-indexed BufferGeometry with position, normal, and uv attributes (100% compatible with mergeGeometries).
 */
export function buildRoundedLoftedGeometry(prof, rawRadii, curveSegments = 10, scaleXZ = null) {
  const minY = prof.minY, maxY = prof.maxY;
  const h = Math.max(0.004, maxY - minY);
  const sx = Math.max(0.01, Math.abs(scaleXZ?.sx ?? 1));
  const sz = Math.max(0.01, Math.abs(scaleXZ?.sz ?? 1));
  const minWWorld = Math.min(prof.botMaxX - prof.botMinX, prof.topMaxX - prof.topMinX) * sx;
  const minDWorld = Math.min(prof.botMaxZ - prof.botMinZ, prof.topMaxZ - prof.topMinZ) * sz;
  const { fl, fr, bl, br } = clampCornerRadiiForSpan(rawRadii, minWWorld, minDWorld);
  const eps = 0.0005;

  // Convert physical circular radii into scale-compensated local radii so mesh.scale renders a true circle!
  const flX = fl / sx, flZ = fl / sz;
  const frX = fr / sx, frZ = fr / sz;
  const blX = bl / sx, blZ = bl / sz;
  const brX = br / sx, brZ = br / sz;

  const positions = [];
  const normals = [];
  const uvs = [];

  const pushVert = (x, y, z, nx, ny, nz, u, v) => {
    positions.push(x, y, z);
    normals.push(nx, ny, nz);
    uvs.push(u, v);
  };

  // Sample ordered perimeter points for one XZ slice (Front L->R, FR arc, Right F->B, BR arc, Back R->L, BL arc, Left B->F, FL arc)
  // Always emits identical slot structure for bottom & top so botSegs[i] and topSegs[i] always correspond 1:1.
  const sampleSlice = (x0, x1, z0, z1) => {
    const segs = [];
    const addFlat = (ax, az, bx, bz, tx, tz) => {
      segs.push({ kind: 'flat', ax, az, bx, bz, tx, tz });
    };
    const addArc = (cx, cz, rx, rz, a0, a1) => {
      if (rx > eps || rz > eps) {
        const pts = [];
        for (let k = 0; k <= curveSegments; k++) {
          const t = k / curveSegments;
          const a = a0 + (a1 - a0) * t;
          pts.push({
            x: cx + rx * Math.cos(a),
            z: cz + rz * Math.sin(a),
            // Local tangent along decreasing angle -> cross with vertical produces exact world-circular normal after normalMatrix!
            tx: rx * Math.sin(a),
            tz: -rz * Math.cos(a)
          });
        }
        segs.push({ kind: 'arc', pts });
      }
    };

    addFlat(x0 + flX, z1, x1 - frX, z1, 1, 0);                            // Front (+Z)
    addArc(x1 - frX, z1 - frZ, frX, frZ, Math.PI * 0.5, 0);               // FR
    addFlat(x1, z1 - frZ, x1, z0 + brZ, 0, -1);                           // Right (+X)
    addArc(x1 - brX, z0 + brZ, brX, brZ, 0, -Math.PI * 0.5);              // BR
    addFlat(x1 - brX, z0, x0 + blX, z0, -1, 0);                           // Back (-Z)
    addArc(x0 + blX, z0 + blZ, blX, blZ, -Math.PI * 0.5, -Math.PI);       // BL
    addFlat(x0, z0 + blZ, x0, z1 - flZ, 0, 1);                            // Left (-X)
    addArc(x0 + flX, z1 - flZ, flX, flZ, Math.PI, Math.PI * 0.5);         // FL
    return segs;
  };

  const botSegs = sampleSlice(prof.botMinX, prof.botMaxX, prof.botMinZ, prof.botMaxZ);
  const topSegs = sampleSlice(prof.topMinX, prof.topMaxX, prof.topMinZ, prof.topMaxZ);

  const crossNorm = (tx, tz, gx, gy, gz) => {
    // T = (tx, 0, tz), G = (gx, gy, gz) -> T x G = (-tz*gy, tz*gx - tx*gz, tx*gy)
    const nx = -tz * gy;
    const ny = tz * gx - tx * gz;
    const nz = tx * gy;
    const len = Math.hypot(nx, ny, nz) || 1;
    return [nx / len, ny / len, nz / len];
  };

  // 1. Emit side walls (sharp flat walls + silky-smooth analytical-normal rounded corner sweeps)
  let uCursor = 0;
  for (let i = 0; i < botSegs.length && i < topSegs.length; i++) {
    const b = botSegs[i];
    const t = topSegs[i];
    if (b.kind === 'flat' && t.kind === 'flat') {
      const bLen = Math.hypot(b.bx - b.ax, b.bz - b.az);
      const tLen = Math.hypot(t.bx - t.ax, t.bz - t.az);
      if (bLen < 1e-6 && tLen < 1e-6) continue;
      const gx = t.ax - b.ax, gy = h, gz = t.az - b.az;
      const [nx, ny, nz] = crossNorm(b.tx, b.tz, gx, gy, gz);
      const segLen = 0.5 * (bLen + tLen);
      const u0 = uCursor, u1 = uCursor + segLen;
      uCursor = u1;

      // Quad (B0, B1, T1) + (B0, T1, T0) — outward facing
      pushVert(b.ax, minY, b.az, nx, ny, nz, u0, 0);
      pushVert(b.bx, minY, b.bz, nx, ny, nz, u1, 0);
      pushVert(t.bx, maxY, t.bz, nx, ny, nz, u1, h);

      pushVert(b.ax, minY, b.az, nx, ny, nz, u0, 0);
      pushVert(t.bx, maxY, t.bz, nx, ny, nz, u1, h);
      pushVert(t.ax, maxY, t.az, nx, ny, nz, u0, h);
    } else if (b.kind === 'arc' && t.kind === 'arc') {
      const bPts = b.pts, tPts = t.pts;
      for (let k = 0; k < bPts.length - 1; k++) {
        const bp0 = bPts[k], bp1 = bPts[k + 1];
        const tp0 = tPts[k], tp1 = tPts[k + 1];
        const [n0x, n0y, n0z] = crossNorm(bp0.tx, bp0.tz, tp0.x - bp0.x, h, tp0.z - bp0.z);
        const [n1x, n1y, n1z] = crossNorm(bp1.tx, bp1.tz, tp1.x - bp1.x, h, tp1.z - bp1.z);
        const stepLen = 0.5 * (Math.hypot(bp1.x - bp0.x, bp1.z - bp0.z) + Math.hypot(tp1.x - tp0.x, tp1.z - tp0.z));
        const u0 = uCursor, u1 = uCursor + stepLen;
        uCursor = u1;

        pushVert(bp0.x, minY, bp0.z, n0x, n0y, n0z, u0, 0);
        pushVert(bp1.x, minY, bp1.z, n1x, n1y, n1z, u1, 0);
        pushVert(tp1.x, maxY, tp1.z, n1x, n1y, n1z, u1, h);

        pushVert(bp0.x, minY, bp0.z, n0x, n0y, n0z, u0, 0);
        pushVert(tp1.x, maxY, tp1.z, n1x, n1y, n1z, u1, h);
        pushVert(tp0.x, maxY, tp0.z, n0x, n0y, n0z, u0, h);
      }
    }
  }

  // Flatten perimeter ring for convex fan caps
  const collectRing = (segs) => {
    const ring = [];
    for (const s of segs) {
      if (s.kind === 'flat') {
        ring.push([s.ax, s.az]);
        ring.push([s.bx, s.bz]);
      } else {
        for (const p of s.pts) ring.push([p.x, p.z]);
      }
    }
    // Deduplicate adjacent identical vertices
    const clean = [];
    for (const p of ring) {
      const prev = clean[clean.length - 1];
      if (!prev || Math.hypot(p[0] - prev[0], p[1] - prev[1]) > 1e-5) clean.push(p);
    }
    if (clean.length > 1) {
      const f = clean[0], l = clean[clean.length - 1];
      if (Math.hypot(f[0] - l[0], f[1] - l[1]) <= 1e-5) clean.pop();
    }
    return clean;
  };

  // 2. Emit Top Cap (+Y normal, CCW from above: C -> P_i -> P_{i+1})
  const topRing = collectRing(topSegs);
  const topCx = (prof.topMinX + prof.topMaxX) * 0.5;
  const topCz = (prof.topMinZ + prof.topMaxZ) * 0.5;
  for (let i = 0; i < topRing.length; i++) {
    const p0 = topRing[i];
    const p1 = topRing[(i + 1) % topRing.length];
    pushVert(topCx, maxY, topCz, 0, 1, 0, topCx - prof.bb.min.x, topCz - prof.bb.min.z);
    pushVert(p0[0], maxY, p0[1], 0, 1, 0, p0[0] - prof.bb.min.x, p0[1] - prof.bb.min.z);
    pushVert(p1[0], maxY, p1[1], 0, 1, 0, p1[0] - prof.bb.min.x, p1[1] - prof.bb.min.z);
  }

  // 3. Emit Bottom Cap (-Y normal, reversed winding: C -> P_{i+1} -> P_i)
  const botRing = collectRing(botSegs);
  const botCx = (prof.botMinX + prof.botMaxX) * 0.5;
  const botCz = (prof.botMinZ + prof.botMaxZ) * 0.5;
  for (let i = 0; i < botRing.length; i++) {
    const p0 = botRing[i];
    const p1 = botRing[(i + 1) % botRing.length];
    pushVert(botCx, minY, botCz, 0, -1, 0, botCx - prof.bb.min.x, botCz - prof.bb.min.z);
    pushVert(p1[0], minY, p1[1], 0, -1, 0, p1[0] - prof.bb.min.x, p1[1] - prof.bb.min.z);
    pushVert(p0[0], minY, p0[1], 0, -1, 0, p0[0] - prof.bb.min.x, p0[1] - prof.bb.min.z);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Build a clean 3D rounded-corner box geometry matching `bb` with 4 independent corner radii:
 *   fl = Front-Left  (minX, maxZ)
 *   fr = Front-Right (maxX, maxZ)
 *   bl = Back-Left   (minX, minZ)
 *   br = Back-Right  (maxX, minZ)
 * Unified onto buildRoundedLoftedGeometry so box corners share smooth analytical normals,
 * clean metric UVs, scale compensation, and ~70% lower vertex count than ExtrudeGeometry!
 */
export function buildRoundedBoxGeometry(bb, rawRadii, curveSegments = 10, scaleXZ = null) {
  const flatProf = {
    bb,
    minY: bb.min.y,
    maxY: bb.max.y,
    botMinX: bb.min.x,
    botMaxX: bb.max.x,
    botMinZ: bb.min.z,
    botMaxZ: bb.max.z,
    topMinX: bb.min.x,
    topMaxX: bb.max.x,
    topMinZ: bb.min.z,
    topMaxZ: bb.max.z,
    isSlanted: false
  };
  return buildRoundedLoftedGeometry(flatProf, rawRadii, curveSegments, scaleXZ);
}

/**
 * Apply per-corner rounding to a mesh non-destructively (keeps mesh.userData.origGeometry intact!).
 * Automatically preserves slanted / trapezoidal profiles, compensates non-uniform XZ scale,
 * and protects curved/non-box primitives (cylinders, domes, spheres, dishes) from AABB squaring.
 * Passing all zeros restores the exact original geometry.
 */
export function applyPartCornerRounding(mesh, radii) {
  if (!canRoundMeshCorners(mesh)) return false;
  const prof = getMeshVerticalProfile(mesh);
  if (!prof) return false;

  const clean = normalizeCornerRadii(radii);
  const prevGeo = mesh.geometry;
  const origGeo = mesh.userData.origGeometry;

  if (!hasCornerRounding(clean)) {
    mesh.userData.cornerRadii = { ...ZERO_RADII };
    if (prevGeo !== origGeo) {
      mesh.geometry = origGeo;
      if (prevGeo && prevGeo.userData?.isRoundedPartGeo) prevGeo.dispose();
    }
    return true;
  }

  const scaleXZ = {
    sx: Math.max(0.01, Math.abs(mesh.scale?.x ?? 1)),
    sz: Math.max(0.01, Math.abs(mesh.scale?.z ?? 1))
  };
  const newGeo = prof.isSlanted
    ? buildRoundedLoftedGeometry(prof, clean, 10, scaleXZ)
    : buildRoundedBoxGeometry(prof.bb, clean, 10, scaleXZ);
  newGeo.userData.isRoundedPartGeo = true;
  mesh.geometry = newGeo;
  mesh.userData.cornerRadii = clean;
  if (prevGeo && prevGeo !== origGeo && prevGeo.userData?.isRoundedPartGeo) {
    prevGeo.dispose();
  }
  return true;
}

/**
 * Get the 4 corner world positions of a mesh (for Studio 3D corner highlight dots).
 * Places markers on the exact top corners of slanted/trapezoidal meshes.
 */
export function getMeshCornerWorldPoints(mesh) {
  const prof = getMeshVerticalProfile(mesh);
  if (!prof) return null;
  mesh.updateMatrixWorld(true);
  const cy = (prof.minY + prof.maxY) * 0.5;
  const topY = prof.maxY;
  const midMinX = (prof.botMinX + prof.topMinX) * 0.5;
  const midMaxX = (prof.botMaxX + prof.topMaxX) * 0.5;
  const midMinZ = (prof.botMinZ + prof.topMinZ) * 0.5;
  const midMaxZ = (prof.botMaxZ + prof.topMaxZ) * 0.5;
  const toW = (x, y, z) => new THREE.Vector3(x, y, z).applyMatrix4(mesh.matrixWorld);
  return {
    fl: toW(prof.topMinX, topY, prof.topMaxZ),
    fr: toW(prof.topMaxX, topY, prof.topMaxZ),
    bl: toW(prof.topMinX, topY, prof.topMinZ),
    br: toW(prof.topMaxX, topY, prof.topMinZ),
    mid: {
      fl: toW(midMinX, cy, midMaxZ),
      fr: toW(midMaxX, cy, midMaxZ),
      bl: toW(midMinX, cy, midMinZ),
      br: toW(midMaxX, cy, midMinZ)
    }
  };
}
