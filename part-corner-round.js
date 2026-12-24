import * as THREE from 'three';

const ZERO_RADII = Object.freeze({ fl: 0, fr: 0, bl: 0, br: 0, top: 0, bottom: 0 });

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
    return { fl: r, fr: r, bl: r, br: r, top: 0, bottom: 0 };
  }
  return { ...ZERO_RADII };
}

export function normalizeCornerRadii(r) {
  if (!r || typeof r !== 'object') return { fl: 0, fr: 0, bl: 0, br: 0, top: 0, bottom: 0 };
  const clean = v => (Number.isFinite(v) && v > 0.0005 ? +v.toFixed(3) : 0);
  return {
    fl: clean(r.fl),
    fr: clean(r.fr),
    bl: clean(r.bl),
    br: clean(r.br),
    top: clean(r.top),
    bottom: clean(r.bottom)
  };
}

export function hasCornerRounding(r) {
  if (!r) return false;
  return (r.fl || 0) > 0.0005 || (r.fr || 0) > 0.0005 || (r.bl || 0) > 0.0005 || (r.br || 0) > 0.0005
    || (r.top || 0) > 0.0005 || (r.bottom || 0) > 0.0005;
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

/**
 * Maximum safe top/bottom horizontal edge bevel radius for a mesh in physical world units.
 */
export function getMaxCapRoundRadius(mesh) {
  const prof = getMeshVerticalProfile(mesh);
  if (!prof) return 1.0;
  const sx = Math.max(0.01, Math.abs(mesh.scale?.x ?? 1));
  const sy = Math.max(0.01, Math.abs(mesh.scale?.y ?? 1));
  const sz = Math.max(0.01, Math.abs(mesh.scale?.z ?? 1));
  const botW = Math.max(0.04, (prof.botMaxX - prof.botMinX) * sx);
  const topW = Math.max(0.04, (prof.topMaxX - prof.topMinX) * sx);
  const botD = Math.max(0.04, (prof.botMaxZ - prof.botMinZ) * sz);
  const topD = Math.max(0.04, (prof.topMaxZ - prof.topMinZ) * sz);
  const hWorld = Math.max(0.04, (prof.maxY - prof.minY) * sy);
  return Math.max(0.02, +(Math.min(botW * 0.5, topW * 0.5, botD * 0.5, topD * 0.5, hWorld)).toFixed(2));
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
 * with silky-smooth analytical normals, scale-compensated true circular arcs in X/Y/Z (including optional
 * Top & Bottom horizontal edge rounding `top` / `bottom`), and clean world-metric UVs.
 * Outputs non-indexed BufferGeometry with position, normal, and uv attributes (100% compatible with mergeGeometries).
 */
export function buildRoundedLoftedGeometry(prof, rawRadii, curveSegments = 10, scaleXYZ = null) {
  const minY = prof.minY, maxY = prof.maxY;
  const h = Math.max(0.004, maxY - minY);
  const sx = Math.max(0.01, Math.abs(scaleXYZ?.sx ?? 1));
  const sy = Math.max(0.01, Math.abs(scaleXYZ?.sy ?? 1));
  const sz = Math.max(0.01, Math.abs(scaleXYZ?.sz ?? 1));
  const minWWorld = Math.min(prof.botMaxX - prof.botMinX, prof.topMaxX - prof.topMinX) * sx;
  const minDWorld = Math.min(prof.botMaxZ - prof.botMinZ, prof.topMaxZ - prof.topMinZ) * sz;
  const hWorld = h * sy;
  const { fl, fr, bl, br } = clampCornerRadiiForSpan(rawRadii, minWWorld, minDWorld);
  const eps = 0.0005;

  // Clamp top & bottom cap bevel radii safely in physical world units so rings never invert
  const maxCapInset = Math.max(0.001, Math.min(minWWorld, minDWorld) * 0.495);
  let topR = Math.min(Math.max(0, rawRadii.top || 0), maxCapInset, hWorld * 0.995);
  let botR = Math.min(Math.max(0, rawRadii.bottom || 0), maxCapInset, hWorld * 0.995);
  if (topR + botR > hWorld * 0.995 && topR + botR > 0) {
    const k = (hWorld * 0.995) / (topR + botR);
    topR *= k;
    botR *= k;
  }
  const hasCapRounding = topR > eps || botR > eps;

  const positions = [];
  const normals = [];
  const uvs = [];

  const pushVert = (x, y, z, nx, ny, nz, u, v) => {
    positions.push(x, y, z);
    normals.push(nx, ny, nz);
    uvs.push(u, v);
  };

  // Fixed corner-arc presence flags across ALL vertical rings so ring[s] and ring[s+1] always align 1:1
  const hasFL = fl > eps;
  const hasFR = fr > eps;
  const hasBL = bl > eps;
  const hasBR = br > eps;

  // Sample ordered perimeter segments for one horizontal slice at height `y` with physical horizontal inset `insetW`.
  const sampleSliceAt = (vFrac, insetW) => {
    const x0Base = prof.botMinX + (prof.topMinX - prof.botMinX) * vFrac;
    const x1Base = prof.botMaxX + (prof.topMaxX - prof.botMaxX) * vFrac;
    const z0Base = prof.botMinZ + (prof.topMinZ - prof.botMinZ) * vFrac;
    const z1Base = prof.botMaxZ + (prof.topMaxZ - prof.botMaxZ) * vFrac;

    const insetX = insetW / sx;
    const insetZ = insetW / sz;
    const x0 = Math.min((x0Base + x1Base) * 0.5 - 1e-4, x0Base + insetX);
    const x1 = Math.max((x0Base + x1Base) * 0.5 + 1e-4, x1Base - insetX);
    const z0 = Math.min((z0Base + z1Base) * 0.5 - 1e-4, z0Base + insetZ);
    const z1 = Math.max((z0Base + z1Base) * 0.5 + 1e-4, z1Base - insetZ);

    const spanW = Math.max(0.002, (x1 - x0) * sx);
    const spanD = Math.max(0.002, (z1 - z0) * sz);
    const rEff = clampCornerRadiiForSpan({
      fl: hasFL ? Math.max(0, fl - insetW) : 0,
      fr: hasFR ? Math.max(0, fr - insetW) : 0,
      bl: hasBL ? Math.max(0, bl - insetW) : 0,
      br: hasBR ? Math.max(0, br - insetW) : 0
    }, spanW, spanD);

    const flX = rEff.fl / sx, flZ = rEff.fl / sz;
    const frX = rEff.fr / sx, frZ = rEff.fr / sz;
    const blX = rEff.bl / sx, blZ = rEff.bl / sz;
    const brX = rEff.br / sx, brZ = rEff.br / sz;

    const segs = [];
    const addFlat = (ax, az, bx, bz, tx, tz, wx, wz) => {
      segs.push({ kind: 'flat', ax, az, bx, bz, tx, tz, wx, wz });
    };
    const addArc = (enabled, cx, cz, rx, rz, a0, a1) => {
      if (!enabled) return;
      const pts = [];
      for (let k = 0; k <= curveSegments; k++) {
        const t = k / curveSegments;
        const a = a0 + (a1 - a0) * t;
        const ca = Math.cos(a), sa = Math.sin(a);
        pts.push({
          x: cx + rx * ca,
          z: cz + rz * sa,
          tx: (rx > 1e-6 ? rx : 1 / sx) * sa,
          tz: -(rz > 1e-6 ? rz : 1 / sz) * ca,
          wx: ca,
          wz: sa
        });
      }
      segs.push({ kind: 'arc', pts });
    };

    addFlat(x0 + flX, z1, x1 - frX, z1, 1, 0, 0, 1);                             // Front (+Z)
    addArc(hasFR, x1 - frX, z1 - frZ, frX, frZ, Math.PI * 0.5, 0);               // FR
    addFlat(x1, z1 - frZ, x1, z0 + brZ, 0, -1, 1, 0);                            // Right (+X)
    addArc(hasBR, x1 - brX, z0 + brZ, brX, brZ, 0, -Math.PI * 0.5);              // BR
    addFlat(x1 - brX, z0, x0 + blX, z0, -1, 0, 0, -1);                           // Back (-Z)
    addArc(hasBL, x0 + blX, z0 + blZ, blX, blZ, -Math.PI * 0.5, -Math.PI);       // BL
    addFlat(x0, z0 + blZ, x0, z1 - flZ, 0, 1, -1, 0);                            // Left (-X)
    addArc(hasFL, x0 + flX, z1 - flZ, flX, flZ, Math.PI, Math.PI * 0.5);         // FL
    return { segs, cx: (x0 + x1) * 0.5, cz: (z0 + z1) * 0.5 };
  };

  // Build vertical profile rings (2 rings when top=bottom=0; smooth quarter-circle cap rings when top/bottom > 0)
  const capSteps = 6;
  const levels = [];
  if (botR > eps) {
    for (let k = 0; k <= capSteps; k++) {
      const th = (k / capSteps) * Math.PI * 0.5;
      levels.push({
        y: minY + (botR * (1 - Math.cos(th))) / sy,
        insetW: botR * (1 - Math.sin(th)),
        radialN: Math.sin(th),
        upN: -Math.cos(th)
      });
    }
  } else {
    levels.push({ y: minY, insetW: 0, radialN: 1, upN: 0 });
  }

  if (topR > eps) {
    for (let k = 0; k <= capSteps; k++) {
      const th = (k / capSteps) * Math.PI * 0.5;
      const y = maxY - (topR * (1 - Math.sin(th))) / sy;
      const insetW = topR * (1 - Math.cos(th));
      const prev = levels[levels.length - 1];
      if (k === 0 && prev && Math.abs(y - prev.y) < 1e-6 && Math.abs(insetW - prev.insetW) < 1e-6) continue;
      levels.push({
        y,
        insetW,
        radialN: Math.cos(th),
        upN: Math.sin(th)
      });
    }
  } else {
    levels.push({ y: maxY, insetW: 0, radialN: 1, upN: 0 });
  }

  const slices = levels.map(lv => {
    const vFrac = Math.max(0, Math.min(1, (lv.y - minY) / h));
    return { ...lv, ...sampleSliceAt(vFrac, lv.insetW) };
  });

  const crossNorm = (tx, tz, gx, gy, gz) => {
    const nx = -tz * gy;
    const ny = tz * gx - tx * gz;
    const nz = tx * gy;
    const len = Math.hypot(nx, ny, nz) || 1;
    return [nx / len, ny / len, nz / len];
  };

  // Scale-compensated local normal matching world normal (wx * radialN, upN, wz * radialN)
  const localNormForWorld = (wx, wz, radialN, upN) => {
    const lx = wx * radialN * sx;
    const ly = upN * sy;
    const lz = wz * radialN * sz;
    const len = Math.hypot(lx, ly, lz) || 1;
    return [lx / len, ly / len, lz / len];
  };

  // 1. Emit side walls + smooth top/bottom fillet strips across all consecutive vertical rings
  let vCursor = 0;
  for (let s = 0; s < slices.length - 1; s++) {
    const low = slices[s];
    const hi = slices[s + 1];
    const dY = hi.y - low.y;
    const dInset = hi.insetW - low.insetW;
    const bandLen = Math.hypot(dY * sy, dInset);
    const v0 = vCursor;
    const v1 = vCursor + bandLen;
    vCursor = v1;

    let uCursor = 0;
    for (let i = 0; i < low.segs.length && i < hi.segs.length; i++) {
      const b = low.segs[i];
      const t = hi.segs[i];
      if (b.kind === 'flat' && t.kind === 'flat') {
        const bLen = Math.hypot((b.bx - b.ax) * sx, (b.bz - b.az) * sz);
        const tLen = Math.hypot((t.bx - t.ax) * sx, (t.bz - t.az) * sz);
        if (bLen < 1e-6 && tLen < 1e-6) continue;
        let nb, nt;
        if (!hasCapRounding && prof.isSlanted) {
          nb = crossNorm(b.tx, b.tz, t.ax - b.ax, dY, t.az - b.az);
          nt = nb;
        } else {
          nb = localNormForWorld(b.wx, b.wz, low.radialN, low.upN);
          nt = localNormForWorld(t.wx, t.wz, hi.radialN, hi.upN);
        }
        const segLen = 0.5 * (bLen + tLen);
        const u0 = uCursor, u1 = uCursor + segLen;
        uCursor = u1;

        // Quad (B0, B1, T1) + (B0, T1, T0) — always outward facing
        pushVert(b.ax, low.y, b.az, nb[0], nb[1], nb[2], u0, v0);
        pushVert(b.bx, low.y, b.bz, nb[0], nb[1], nb[2], u1, v0);
        pushVert(t.bx, hi.y,  t.bz, nt[0], nt[1], nt[2], u1, v1);

        pushVert(b.ax, low.y, b.az, nb[0], nb[1], nb[2], u0, v0);
        pushVert(t.bx, hi.y,  t.bz, nt[0], nt[1], nt[2], u1, v1);
        pushVert(t.ax, hi.y,  t.az, nt[0], nt[1], nt[2], u0, v1);
      } else if (b.kind === 'arc' && t.kind === 'arc') {
        const bPts = b.pts, tPts = t.pts;
        for (let k = 0; k < bPts.length - 1; k++) {
          const bp0 = bPts[k], bp1 = bPts[k + 1];
          const tp0 = tPts[k], tp1 = tPts[k + 1];
          let nb0, nb1, nt0, nt1;
          if (!hasCapRounding && prof.isSlanted) {
            nb0 = crossNorm(bp0.tx, bp0.tz, tp0.x - bp0.x, dY, tp0.z - bp0.z);
            nb1 = crossNorm(bp1.tx, bp1.tz, tp1.x - bp1.x, dY, tp1.z - bp1.z);
            nt0 = nb0;
            nt1 = nb1;
          } else {
            nb0 = localNormForWorld(bp0.wx, bp0.wz, low.radialN, low.upN);
            nb1 = localNormForWorld(bp1.wx, bp1.wz, low.radialN, low.upN);
            nt0 = localNormForWorld(tp0.wx, tp0.wz, hi.radialN, hi.upN);
            nt1 = localNormForWorld(tp1.wx, tp1.wz, hi.radialN, hi.upN);
          }
          const stepLen = 0.5 * (
            Math.hypot((bp1.x - bp0.x) * sx, (bp1.z - bp0.z) * sz) +
            Math.hypot((tp1.x - tp0.x) * sx, (tp1.z - tp0.z) * sz)
          );
          const u0 = uCursor, u1 = uCursor + stepLen;
          uCursor = u1;

          pushVert(bp0.x, low.y, bp0.z, nb0[0], nb0[1], nb0[2], u0, v0);
          pushVert(bp1.x, low.y, bp1.z, nb1[0], nb1[1], nb1[2], u1, v0);
          pushVert(tp1.x, hi.y,  tp1.z, nt1[0], nt1[1], nt1[2], u1, v1);

          pushVert(bp0.x, low.y, bp0.z, nb0[0], nb0[1], nb0[2], u0, v0);
          pushVert(tp1.x, hi.y,  tp1.z, nt1[0], nt1[1], nt1[2], u1, v1);
          pushVert(tp0.x, hi.y,  tp0.z, nt0[0], nt0[1], nt0[2], u0, v1);
        }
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

  // 2. Emit Top Cap (+Y normal, CCW from above: C -> P_i -> P_{i+1}) on innermost top ring
  const topSlice = slices[slices.length - 1];
  const topRing = collectRing(topSlice.segs);
  for (let i = 0; i < topRing.length; i++) {
    const p0 = topRing[i];
    const p1 = topRing[(i + 1) % topRing.length];
    pushVert(topSlice.cx, maxY, topSlice.cz, 0, 1, 0, topSlice.cx - prof.bb.min.x, topSlice.cz - prof.bb.min.z);
    pushVert(p0[0], maxY, p0[1], 0, 1, 0, p0[0] - prof.bb.min.x, p0[1] - prof.bb.min.z);
    pushVert(p1[0], maxY, p1[1], 0, 1, 0, p1[0] - prof.bb.min.x, p1[1] - prof.bb.min.z);
  }

  // 3. Emit Bottom Cap (-Y normal, reversed winding: C -> P_{i+1} -> P_i) on innermost bottom ring
  const botSlice = slices[0];
  const botRing = collectRing(botSlice.segs);
  for (let i = 0; i < botRing.length; i++) {
    const p0 = botRing[i];
    const p1 = botRing[(i + 1) % botRing.length];
    pushVert(botSlice.cx, minY, botSlice.cz, 0, -1, 0, botSlice.cx - prof.bb.min.x, botSlice.cz - prof.bb.min.z);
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

  const scaleXYZ = {
    sx: Math.max(0.01, Math.abs(mesh.scale?.x ?? 1)),
    sy: Math.max(0.01, Math.abs(mesh.scale?.y ?? 1)),
    sz: Math.max(0.01, Math.abs(mesh.scale?.z ?? 1))
  };
  const newGeo = prof.isSlanted
    ? buildRoundedLoftedGeometry(prof, clean, 10, scaleXYZ)
    : buildRoundedBoxGeometry(prof.bb, clean, 10, scaleXYZ);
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
