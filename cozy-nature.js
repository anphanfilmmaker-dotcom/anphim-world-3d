import * as T from 'three';
import {mergeGeometries} from './vendor/BufferGeometryUtils.js';
import {SEA_LEVEL} from './world-landscape.js';
import {slotFrame, slotLots} from './district-layout.js';
import {accessRoadAlignment, roadSegmentIndex} from './access-roads.js';
import {createGhibliTreeParts, getGhibliBarkMaterial, getGhibliCanopyMaterial, getGhibliPineMaterial} from './ghibli-foliage.js';

/**
 * cozy-nature.js (GPU-Batched High-FPS Edition)
 * Meng To-inspired cozy diorama nature layer for AN PHIM World 3D Campus:
 * - Foreground Koi Pond & Park (shimmering pond, pebble shore, arched wooden footbridge,
 *   lily pads & lotus flowers, stone lanterns, wooden benches, 9 swimming Koi)
 * - Batched hero lush & weeping willow trees (2 InstancedMesh draw calls instead of ~180 meshes)
 * - GPU wind-swaying grass tufts & wildflower carpets (2 InstancedMesh draw calls)
 * - South riverbank smooth pebbles & 22 swimming river Koi + 3 gentle soaring white birds
 */
export function createCozyNature(scene, terrain, L, circulation) {
  const root = new T.Group();
  root.name = 'cozy-nature-layer';
  scene.add(root);
  const windUniforms = {uTime: {value: 0}};

  const hash = (n) => {
    let x = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b);
    x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35);
    return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
  };

  // Helper: colorize & normalize a BufferGeometry for clean vertex-colored merging (1 draw call)
  const colorPart = (geo, hex) => {
    const g = geo.index ? geo.toNonIndexed() : geo;
    if (g !== geo) geo.dispose();
    const c = new T.Color(hex);
    const n = g.attributes.position.count;
    const arr = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
    g.setAttribute('color', new T.BufferAttribute(arr, 3));
    if (g.attributes.uv) g.deleteAttribute('uv');
    g.computeVertexNormals();
    return g;
  };

  // ---- Spatial Clearance Helpers ----
  const pads = (L.buildings || []).map(b => {
    const g = L.grades?.[b.grade] || [12, 8, 12];
    return {x: b.position[0], z: b.position[2], hx: g[0] / 2 + 2.4, hz: g[2] / 2 + 2.4};
  });
  const courts = (terrain.courts || []).filter(c => !c.hidden).map(c => ({
    x: c.x, z: c.z, hx: c.w / 2 + 1.0, hz: c.d / 2 + 1.0
  }));
  const stairs = (terrain.stairDefs || []).map(s => {
    const along = (s.start + s.end) / 2;
    const ha = Math.abs(s.end - s.start) / 2 + 1.6;
    const hw = s.width / 2 + 1.2;
    return s.axis === 'x' ? {x: along, z: s.cross, hx: ha, hz: hw} : {x: s.cross, z: along, hx: hw, hz: ha};
  });
  const accessSegs = (L.expansion?.clientDistricts?.accessRoads || []).flatMap(r =>
    accessRoadAlignment(r).segments.map(({a,b}) => ({a,b,half: (r.width || 6) / 2 + 3.2})));
  const nearbyAccess = roadSegmentIndex(accessSegs, 12);
  const bridges = (L.expansion?.clientDistricts?.accessRoads || []).flatMap(r => {
    const pts = r.points || [];
    return (r.bridges || []).map(([i]) => ({
      x0: Math.min(pts[i]?.[0] ?? 0, pts[i + 1]?.[0] ?? 0) - 6,
      x1: Math.max(pts[i]?.[0] ?? 0, pts[i + 1]?.[0] ?? 0) + 6,
      z0: Math.min(pts[i]?.[1] ?? 0, pts[i + 1]?.[1] ?? 0) - 6,
      z1: Math.max(pts[i]?.[1] ?? 0, pts[i + 1]?.[1] ?? 0) + 6
    }));
  });

  const distSeg = (x, z, s) => {
    const [ax,az] = s.a, [bx,bz] = s.b;
    const dx = bx - ax, dz = bz - az;
    const len2 = dx * dx + dz * dz || 1;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / len2));
    return Math.hypot(x - ax - t * dx, z - az - t * dz);
  };
  const nearAccessRoad = (x, z, pad = 0) => nearbyAccess(x,z).some(s => distSeg(x, z, s) < s.half + pad);
  const nearBridge = (x, z) => bridges.some(b => x >= b.x0 && x <= b.x1 && z >= b.z0 && z <= b.z1);
  const clearOfRects = (x, z, rects, pad = 0) =>
    rects.every(p => Math.abs(x - p.x) > p.hx + pad || Math.abs(z - p.z) > p.hz + pad);
  const clearOfBuildings = (x, z, pad = 0) =>
    clearOfRects(x, z, pads, pad) && clearOfRects(x, z, courts, pad * 0.5) && clearOfRects(x, z, stairs, pad * 0.5);
  const clearOfCirculation = (x, z, r = 0.9) => !circulation || circulation.clear(x, z, r);

  // HQ Backyard Koi Pond & Zen Park: open green lawn directly behind HQ (clear of z=-20 walkway, z=-56 north ring, drive & ai buildings)
  const POND = {x: 0, z: -38, rx: 8.4, rz: 4.8};
  const insidePond = (x, z, pad = 0.8) => {
    const dx = (x - POND.x) / (POND.rx + pad);
    const dz = (z - POND.z) / (POND.rz + pad);
    return dx * dx + dz * dz < 1.0;
  };
  // Water surface sits naturally recessed ~14cm BELOW the level grassy rim carved in terrain.js (no raised bathtub!)
  const pondRimY = terrain.height(POND.x + POND.rx * 1.12, POND.z);
  const pondY = pondRimY - 0.16;

  // Clear any pre-existing scattered instanced trees inside the Koi Pond basin
  {
    const m4 = new T.Matrix4(), v3 = new T.Vector3(), zeroM = new T.Matrix4().makeScale(0, 0, 0);
    scene.updateMatrixWorld(true);
    scene.traverse(obj => {
      if (!obj.isInstancedMesh) return;
      let changed = false;
      for (let i = 0; i < obj.count; i++) {
        obj.getMatrixAt(i, m4);
        v3.setFromMatrixPosition(m4).applyMatrix4(obj.matrixWorld);
        if (insidePond(v3.x, v3.z, 2.4)) {
          obj.setMatrixAt(i, zeroM);
          changed = true;
        }
      }
      if (changed) obj.instanceMatrix.needsUpdate = true;
    });
  }

  const dummy = new T.Object3D();

  // ---- 1. BATCHED HERO LUSH & WEEPING WILLOW TREES (2 InstancedMesh Draw Calls Total!) ----
  function buildHeroTreeGeo(type) {
    const parts = [];
    if (type === 'pine') {
      const pt = new T.CylinderGeometry(0.16, 0.28, 1.35, 6);
      pt.translate(0, 0.68, 0);
      parts.push(colorPart(pt, 0x6b4b34));
      const pc1 = new T.ConeGeometry(1.55, 2.55, 7); pc1.translate(0, 2.15, 0);
      parts.push(colorPart(pc1, 0x2e7545));
      const pc2 = new T.ConeGeometry(1.20, 2.20, 7); pc2.translate(0, 3.55, 0);
      parts.push(colorPart(pc2, 0x3b8a52));
      const pc3 = new T.ConeGeometry(0.80, 1.70, 7); pc3.translate(0, 4.75, 0);
      parts.push(colorPart(pc3, 0x4ca062));
      const merged = mergeGeometries(parts, false);
      parts.forEach(p => p.dispose());
      return merged;
    }
    if (type === 'bush') {
      const b1 = new T.IcosahedronGeometry(0.82, 1); b1.scale(1.15, 0.78, 1.08); b1.translate(0, 0.46, 0);
      parts.push(colorPart(b1, 0x52a148));
      const b2 = new T.IcosahedronGeometry(0.58, 1); b2.scale(1.05, 0.82, 1.0); b2.translate(0.58, 0.36, 0.22);
      parts.push(colorPart(b2, 0x6cba57));
      const b3 = new T.IcosahedronGeometry(0.52, 1); b3.scale(1.0, 0.80, 1.05); b3.translate(-0.52, 0.32, -0.20);
      parts.push(colorPart(b3, 0x418a3d));
      const f1 = new T.IcosahedronGeometry(0.15, 0); f1.translate(0.28, 0.92, 0.14);
      parts.push(colorPart(f1, 0xffe066));
      const f2 = new T.IcosahedronGeometry(0.13, 0); f2.translate(-0.24, 0.82, -0.18);
      parts.push(colorPart(f2, 0xf9b2cf));
      const merged = mergeGeometries(parts, false);
      parts.forEach(p => p.dispose());
      return merged;
    }

    const trunk = new T.CylinderGeometry(0.18, 0.32, 2.5, 7);
    trunk.rotateZ(0.08); trunk.translate(0, 1.25, 0);
    parts.push(colorPart(trunk, 0x6c4c36));

    const b1 = new T.CylinderGeometry(0.09, 0.16, 1.65, 6);
    b1.rotateZ(-0.58); b1.translate(0.46, 2.5, 0.15);
    parts.push(colorPart(b1, 0x6c4c36));

    const b2 = new T.CylinderGeometry(0.08, 0.15, 1.5, 6);
    b2.rotateZ(0.52); b2.translate(-0.44, 2.4, -0.18);
    parts.push(colorPart(b2, 0x6c4c36));

    const palette = type === 'willow' ? [0x5da550, 0x74bc61, 0x4c8d43]
      : type === 'blossom' ? [0x619b45, 0x75ad50, 0x51873b]
      : type === 'golden' ? [0x519743, 0x67ae50, 0x3c833c]
      : [0x6bb84f, 0x82c75c, 0x549e43];
    const puffs = type === 'willow'
      ? [[0, 3.35, 0, 1.45, 1.0], [1.15, 2.9, 0.4, 1.08, 1.15], [-1.1, 2.85, -0.35, 1.08, 1.15],
         [0.42, 2.75, -0.98, 0.98, 1.1], [-0.46, 2.7, 0.98, 0.98, 1.1]]
      : [[0, 3.45, 0, 1.55, 1.05], [1.22, 3.1, 0.38, 1.22, 0.92], [-1.18, 3.0, -0.32, 1.22, 0.90],
         [0.38, 2.95, -1.05, 1.12, 0.86], [-0.42, 2.9, 1.05, 1.08, 0.84], [0.22, 4.2, 0.1, 1.05, 0.80]];

    puffs.forEach(([px, py, pz, r, sy], i) => {
      const p = new T.IcosahedronGeometry(1, 1);
      p.rotateX(i * 0.7); p.rotateY(i * 1.1);
      p.scale(r, r * sy, r); p.translate(px, py, pz);
      parts.push(colorPart(p, palette[i % palette.length]));
    });

    if (type === 'willow') {
      for (let i = 0; i < 9; i++) {
        const a = (i / 9) * Math.PI * 2;
        const fr = new T.CylinderGeometry(0.055, 0.15, 1.9, 5);
        fr.translate(Math.cos(a) * 1.5, 1.65 + (i % 2) * 0.22, Math.sin(a) * 1.5);
        parts.push(colorPart(fr, palette[i % palette.length]));
      }
    }
    const merged = mergeGeometries(parts, false);
    parts.forEach(p => p.dispose());
    return merged;
  }

  const lushTreeGeo = buildHeroTreeGeo('lush');
  const willowTreeGeo = buildHeroTreeGeo('willow');
  const blossomTreeGeo = buildHeroTreeGeo('blossom');
  const goldenTreeGeo = buildHeroTreeGeo('golden');
  const pineTreeGeo = buildHeroTreeGeo('pine');
  const campusBushGeo = buildHeroTreeGeo('bush');
  const heroTreeMat = new T.MeshStandardMaterial({vertexColors: true, roughness: 0.86, flatShading: true});
  const lushTransforms = [], willowTransforms = [], blossomTransforms = [], goldenTransforms = [], pineTransforms = [], campusBushTransforms = [];
  const placedHeroTrees = [];

  function queueCozyTree(x, z, type = 'lush', sc = 1.0, yaw = 0, force = false) {
    const y = terrain.height(x, z);
    const isBush = type === 'bush';
    // Keep the hero sightline corridor from the AN PHIM WORLD U-turn gate to HQ facade 100% open for tall trees
    if (!force && !isBush && Math.abs(x) < 13.5 && z > 2 && z < 34) return false;
    if (!force) {
      const bPad = isBush ? 0.6 : 1.7;
      const cPad = isBush ? 1.05 : 2.1;
      if (y < SEA_LEVEL + 0.18 || insidePond(x, z, isBush ? 0.8 : 1.4) || nearBridge(x, z) || nearAccessRoad(x, z, isBush ? 0.9 : 1.8)) return false;
      if (!clearOfBuildings(x, z, bPad) || !clearOfCirculation(x, z, cPad)) return false;
      if (!isBush && placedHeroTrees.some(t => Math.hypot(t.x - x, t.z - z) < 4.2)) return false;
    }
    dummy.position.set(x, y - 0.06, z);
    dummy.rotation.set(0, yaw, 0);
    // Real-world architectural proportion (~5.5–6.5m tall shade trees relative to 1.66m person & 25m HQ)
    dummy.scale.setScalar(sc * (isBush ? 0.80 : 1.06));
    dummy.updateMatrix();
    const bucket = type === 'willow' ? willowTransforms
      : type === 'blossom' ? blossomTransforms
      : type === 'golden' ? goldenTransforms
      : type === 'pine' ? pineTransforms
      : isBush ? campusBushTransforms
      : lushTransforms;
    bucket.push(dummy.matrix.clone());
    if (!isBush) placedHeroTrees.push({x, z});
    return true;
  }

  // Hero lush green & weeping willow trees framing the outer rim of the HQ Backyard Koi Pond
  queueCozyTree(POND.x - 11.4, POND.z - 1.2, 'lush', 1.08, 0.6, true);
  queueCozyTree(POND.x + 11.4, POND.z - 1.8, 'willow', 1.06, 2.2, true);
  queueCozyTree(POND.x + 9.8, POND.z + 5.8, 'willow', 1.04, 1.4, true);
  queueCozyTree(POND.x - 9.6, POND.z + 5.8, 'lush', 1.02, 3.8, true);

  // ---- 5-ZONE CAMPUS GREENERY MASTERPLAN ----
  // Zone 1: Perimeter Avenue inside the Campus Ring (West, North, East-North)
  [
    // West Perimeter (behind Admin, BANK, Reserve)
    [-46.2, -32.0, 'lush', 0.96], [-46.5, -21.5, 'pine', 0.98], [-46.5, -11.0, 'lush', 0.94],
    [-46.5, 0.0, 'lush', 0.92], [-46.5, 11.5, 'pine', 0.95], [-46.0, 22.0, 'lush', 0.96],
    [-43.5, 29.5, 'lush', 0.90],
    // North Perimeter (along inside of North Ring Road, clear of road junctions)
    [-39.5, -48.2, 'pine', 1.02], [-31.5, -48.5, 'lush', 0.96], [-14.0, -48.5, 'lush', 0.98],
    [-4.5, -48.5, 'pine', 0.96], [6.5, -48.5, 'lush', 0.95], [16.5, -48.5, 'lush', 0.98],
    [26.5, -48.5, 'pine', 1.00], [38.5, -47.5, 'lush', 0.96], [47.5, -44.5, 'pine', 0.98],
    // East-North Corner (connecting into existing East sidewalk tree row)
    [51.5, -35.0, 'lush', 0.94], [51.5, -24.5, 'lush', 0.92]
  ].forEach(([tx, tz, type, sc], i) => queueCozyTree(tx, tz, type, sc, i * 1.17));

  // Zone 2: Hero Sightline Framing at AN PHIM WORLD Gate (low bushes in center, lush trees on outer wings)
  [
    [-10.4, 11.8, 'bush', 0.68], [10.4, 11.8, 'bush', 0.68],
    [-10.4, 15.2, 'bush', 0.64], [10.4, 15.2, 'bush', 0.64],
    [-14.8, 22.8, 'bush', 0.72], [14.8, 22.8, 'bush', 0.72],
    [-15.2, 27.6, 'bush', 0.74], [15.2, 27.6, 'bush', 0.74],
    [-18.2, 30.2, 'lush', 0.92], [-36.0, 30.2, 'lush', 0.94],
    [18.2, 29.8, 'lush', 0.92], [29.2, 30.2, 'lush', 0.90]
  ].forEach(([tx, tz, type, sc], i) => queueCozyTree(tx, tz, type, sc, i * 0.9));

  // Zone 3: Northwest Pocket Park & West Finance Buffer
  [
    [-36.5, -39.0, 'blossom', 1.16],
    [-43.2, -34.5, 'golden', 1.06],
    [-43.5, -42.8, 'pine', 1.08],
    [-30.5, -41.5, 'lush', 1.02],
    [-37.5, -44.8, 'lush', 0.96],
    [-38.8, -35.8, 'bush', 0.84], [-34.0, -36.5, 'bush', 0.76], [-41.2, -38.5, 'bush', 0.82],
    // West Finance Buffer (around BANK, Documents, Reserve)
    [-41.5, -6.0, 'lush', 0.98], [-39.0, -13.5, 'bush', 0.80],
    [-20.5, -7.5, 'lush', 0.92], [-18.5, -13.0, 'bush', 0.75],
    [-40.5, 19.5, 'lush', 0.95], [-36.5, 22.5, 'bush', 0.78],
    [-17.5, 14.5, 'bush', 0.74], [-17.0, 4.5, 'bush', 0.72]
  ].forEach(([tx, tz, type, sc], i) => queueCozyTree(tx, tz, type, sc, i * 1.35));

  // Zone 4: Koi Pond Expansion & Northeast Buffer
  [
    [11.2, -41.8, 'blossom', 1.12],
    [45.8, -36.5, 'golden', 1.08],
    [22.5, -42.5, 'lush', 1.00],
    [32.5, -42.0, 'lush', 0.96],
    [44.5, -24.5, 'lush', 0.98],
    [47.5, -14.5, 'pine', 0.95],
    [13.5, -36.5, 'bush', 0.82], [17.5, -39.5, 'bush', 0.76],
    [42.0, -33.0, 'bush', 0.80], [29.5, -37.5, 'bush', 0.76]
  ].forEach(([tx, tz, type, sc], i) => queueCozyTree(tx, tz, type, sc, i * 1.23));

  // Zone 5: Interior Courtyard Cushions (low bushes only) & South Foreground Lawn (sparse scenic framing)
  [
    // Courtyard low bushes
    [14.5, -14.5, 'bush', 0.76], [15.5, -4.5, 'bush', 0.74], [16.5, 13.5, 'bush', 0.76],
    [32.5, -7.5, 'bush', 0.78], [32.5, 13.5, 'bush', 0.76], [-13.5, -24.5, 'bush', 0.78],
    // South Foreground Lawn (outside south ring road, keeping |x| < 17 open for gate view)
    [-49.0, 46.5, 'pine', 1.08], [-42.5, 49.5, 'lush', 1.05], [-34.5, 46.0, 'lush', 0.96],
    [-25.0, 50.5, 'pine', 1.02], [-19.5, 47.0, 'lush', 0.94],
    [20.5, 46.5, 'lush', 0.96], [28.5, 50.0, 'pine', 1.04], [37.5, 46.5, 'lush', 1.02],
    [46.5, 49.5, 'pine', 1.06], [53.5, 46.0, 'lush', 0.98]
  ].forEach(([tx, tz, type, sc], i) => queueCozyTree(tx, tz, type, sc, i * 1.41));

  // Scenic riverside lush trees & weeping willows along the south river
  const riverTreeXs = [-118, -94, -74, -46, -24, -4, 18, 42, 66, 92, 114];
  riverTreeXs.forEach((tx, idx) => {
    const side = idx % 2 === 0 ? -1 : 1;
    const rz = terrain.riverZ(tx), rr = terrain.riverR(tx);
    queueCozyTree(tx, rz + side * (rr + 2.4), idx % 2 === 0 ? 'willow' : 'lush', 1.05 + (idx % 3) * 0.18, idx * 1.3);
  });

  // Mount 100% botanical Ghibli leaf-cluster trees (woody branching trunks + layered alpha foliage, ZERO plastic balls!)
  const barkMat = getGhibliBarkMaterial();
  const leafMat = getGhibliCanopyMaterial();
  const pineMat = getGhibliPineMaterial();
  for (const [name, list, kind] of [
    ['cozy-hero-lush-trees', lushTransforms, 'lush'],
    ['cozy-hero-willow-trees', willowTransforms, 'willow'],
    ['cozy-hero-blossom-trees', blossomTransforms, 'blossom'],
    ['cozy-hero-golden-trees', goldenTransforms, 'golden'],
    ['cozy-hero-pine-trees', pineTransforms, 'poplar'],
    ['cozy-campus-shrubs', campusBushTransforms, 'bush']
  ]) {
    if (!list.length) continue;
    const {trunk, canopy, isPine} = createGhibliTreeParts(kind);
    if (trunk) {
      const tm = new T.InstancedMesh(trunk, barkMat, list.length);
      tm.name = 'cozy-trunks-' + kind;
      tm.castShadow = true;
      tm.receiveShadow = true;
      list.forEach((m, i) => tm.setMatrixAt(i, m));
      tm.instanceMatrix.needsUpdate = true;
      root.add(tm);
    }
    const cim = new T.InstancedMesh(canopy, isPine ? pineMat : leafMat, list.length);
    cim.name = name;
    cim.castShadow = kind !== 'bush';
    cim.receiveShadow = true;
    list.forEach((m, i) => cim.setMatrixAt(i, m));
    cim.instanceMatrix.needsUpdate = true;
    root.add(cim);
  }

  // ---- 2. FOREGROUND COZY KOI POND & PARK (Merged into ~6 Draw Calls Total!) ----
  const pondGroup = new T.Group();
  pondGroup.name = 'cozy-campus-koi-pond';
  pondGroup.position.set(POND.x, pondY, POND.z);
  root.add(pondGroup);

  const makePondShape = (rx, rz) => {
    const shape = new T.Shape();
    const steps = 36;
    for (let i = 0; i <= steps; i++) {
      const a = (i / steps) * Math.PI * 2;
      const pinch = 1 - 0.16 * Math.cos(2 * a - 0.35) + 0.08 * Math.sin(3 * a);
      const px = Math.cos(a) * rx * pinch;
      const py = Math.sin(a) * rz * pinch;
      if (i === 0) shape.moveTo(px, py); else shape.lineTo(px, py);
    }
    return shape;
  };

  // Natural sunken pond basin is carved directly into terrain.js (ZERO raised bathtub plinth or artificial sand rim!)
  // Water surface tucks seamlessly into the gently sloping grassy earthen bank around all 360°.
  const waterGeo = new T.ShapeGeometry(makePondShape(POND.rx * 1.06, POND.rz * 1.06), 36);
  waterGeo.rotateX(-Math.PI / 2);
  const pondWaterMat = new T.MeshStandardMaterial({
    color: 0x1e8fa6, emissive: 0x083847, emissiveIntensity: 0.10, roughness: 0.05, metalness: 0.22, transparent: true, opacity: 0.82, depthWrite: false
  });
  pondWaterMat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = windUniforms.uTime;
    shader.vertexShader = 'varying vec3 vPondPos;\nvarying vec3 vPondWPos;\n' + shader.vertexShader.replace(
      '#include <worldpos_vertex>',
      '#include <worldpos_vertex>\n vPondPos = position;\n vPondWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;'
    );
    shader.fragmentShader = `uniform float uTime;
      varying vec3 vPondPos;
      varying vec3 vPondWPos;
      float pHash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
      vec2 pHash2(vec2 p){
        vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
        p3 += dot(p3, p3.yzx + 33.33);
        return fract((p3.xx + p3.yz) * p3.zy);
      }
      float pNoise(vec2 p){
        vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(pHash(i), pHash(i + vec2(1.0, 0.0)), f.x), mix(pHash(i + vec2(0.0, 1.0)), pHash(i + vec2(1.0, 1.0)), f.x), f.y);
      }
      float pFbm(vec2 p){
        float a = 0.52, v = 0.0; mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
        for(int i = 0; i < 3; i++){ v += a * pNoise(p); p = rot * p * 2.1 + vec2(5.1, 9.7); a *= 0.5; }
        return v;
      }
      // True thin Voronoi edge caustic web (Sunwind lakeside ribbons — ZERO polka dots!)
      float pVoronoiCaustic(vec2 p, float t){
        vec2 ip = floor(p), fp = fract(p);
        float d1 = 8.0, d2 = 8.0;
        for(int j = -1; j <= 1; j++){
          for(int i = -1; i <= 1; i++){
            vec2 g = vec2(float(i), float(j));
            vec2 o = pHash2(ip + g);
            o = 0.5 + 0.42 * sin(t * 0.95 + 6.2831 * o);
            vec2 r = g + o - fp;
            float d = dot(r, r);
            if(d < d1){ d2 = d1; d1 = d; }
            else if(d < d2){ d2 = d; }
          }
        }
        float edge = sqrt(d2) - sqrt(d1);
        return pow(1.0 - smoothstep(0.0, 0.15, edge), 2.5);
      }\n` + shader.fragmentShader.replace(
      '#include <dithering_fragment>',
      `float ang = atan(vPondPos.z, vPondPos.x);
       float pinch = 1.0 - 0.16 * cos(2.0 * ang - 0.35) + 0.08 * sin(3.0 * ang);
       float edgeDist = length(vec2(vPondPos.x / (8.4 * pinch), vPondPos.z / (4.8 * pinch)));
       float r1 = sin(vPondPos.x * 2.2 + uTime * 1.45 + pNoise(vPondPos.xz * 0.85) * 3.0);
       float r2 = cos(vPondPos.z * 2.5 - uTime * 1.25 + vPondPos.x * 0.9);
       float wave = (r1 + r2) * 0.5;
       // Deep emerald-lagoon center transitioning smoothly into clear translucent shallows
       vec3 deepCol = vec3(0.05, 0.36, 0.48);
       vec3 midCol  = vec3(0.13, 0.60, 0.72);
       vec3 shallowCol = vec3(0.32, 0.78, 0.78);
       vec3 waterBase = mix(deepCol, midCol, smoothstep(0.18, 0.72, edgeDist));
       waterBase = mix(waterBase, shallowCol, smoothstep(0.68, 0.98, edgeDist) * 0.65);
       // Crisp sky & painted cumulus cloud reflection
       vec3 vDirW = normalize(cameraPosition - vPondWPos);
       vec3 wNorm = normalize(vec3(r1 * 0.045, 1.0, r2 * 0.045));
       vec3 rDir = reflect(-vDirW, wNorm);
       float fres = pow(max(0.0001, 1.0 - clamp(dot(wNorm, vDirW), 0.0, 1.0)), 2.2);
       vec2 cUV = rDir.xz / (max(0.22, abs(rDir.y)) + 0.30) * 1.15 + vec2(uTime * 0.008, wave * 0.04);
       float cloudRefl = smoothstep(0.45, 0.60, pFbm(cUV));
       vec3 skyRefl = mix(vec3(0.17, 0.62, 0.88), vec3(0.95, 0.98, 1.0), cloudRefl * 0.88);
       // Delicate thin Voronoi caustic filament webs visible through the clear shallows
       vec2 cPos = vPondPos.xz * 0.62 + vec2(wave * 0.08, -wave * 0.06);
       float caustic = pVoronoiCaustic(cPos, uTime) * 0.72 + pVoronoiCaustic(cPos * 1.45 + vec2(4.2, -2.7), uTime * 1.15) * 0.38;
       caustic *= (0.40 + 0.55 * smoothstep(0.22, 0.88, edgeDist));
       // Subtle shimmering white shoreline ripple right where water meets the carved grassy bank
       float foam = smoothstep(0.91, 0.985, edgeDist + wave * 0.015) * (1.0 - smoothstep(0.985, 1.03, edgeDist));
       gl_FragColor.rgb = mix(waterBase, skyRefl, clamp(0.26 + fres * 0.50, 0.0, 0.74));
       gl_FragColor.rgb += vec3(0.55, 0.92, 0.96) * caustic * 0.28;
       gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(0.94, 0.98, 0.99), foam * 0.52);
       // Clear enough to see Koi fish swimming underneath, softly feathering to zero at the bank
       gl_FragColor.a = mix(0.78, 0.25, smoothstep(0.76, 1.02, edgeDist));
       #include <dithering_fragment>`
    );
  };
  const pondWater = new T.Mesh(waterGeo, pondWaterMat);
  pondWater.position.y = 0.0;
  pondWater.renderOrder = 2;
  pondWater.receiveShadow = true;
  pondGroup.add(pondWater);

  // Natural half-submerged dark river rocks & mossy pebbles seated directly onto the sloping terrain shoreline
  const stoneGeo = new T.IcosahedronGeometry(0.42, 2);
  const stoneMat = new T.MeshStandardMaterial({color: 0xffffff, roughness: 0.78, metalness: 0.04});
  const stonePalette = [0x5d6558, 0x4f5950, 0x707566, 0x626b5c, 0x828172].map(c => new T.Color(c));
  const pondStones = new T.InstancedMesh(stoneGeo, stoneMat, 30);
  const rockClusterAngles = [0.22, 0.78, 1.92, 2.55, 3.45, 4.35, 5.55];
  for (let i = 0; i < 30; i++) {
    const baseA = rockClusterAngles[i % rockClusterAngles.length];
    const subIdx = Math.floor(i / rockClusterAngles.length);
    const a = baseA + (subIdx - 1.5) * 0.14 + (hash(i * 13) - 0.5) * 0.09;
    const pinch = 1 - 0.16 * Math.cos(2 * a - 0.35) + 0.08 * Math.sin(3 * a);
    const rr = 0.95 + hash(i * 17) * 0.12;
    const sc = (subIdx === 0 ? 0.62 : 0.36) + hash(i * 19) * 0.42;
    const sx = Math.cos(a) * POND.rx * pinch * rr;
    const sz = Math.sin(a) * POND.rz * pinch * rr;
    const sy = terrain.height(POND.x + sx, POND.z + sz) - pondY;
    dummy.position.set(sx, sy + sc * 0.05, sz);
    dummy.rotation.set(hash(i * 23) * 0.35, hash(i * 29) * Math.PI * 2, hash(i * 31) * 0.35);
    dummy.scale.set(sc * 1.18, sc * 0.42, sc * 0.92);
    dummy.updateMatrix();
    pondStones.setMatrixAt(i, dummy.matrix);
    pondStones.setColorAt(i, stonePalette[i % stonePalette.length]);
  }
  pondStones.castShadow = false;
  pondStones.receiveShadow = true;
  pondStones.instanceMatrix.needsUpdate = true;
  if (pondStones.instanceColor) pondStones.instanceColor.needsUpdate = true;
  pondGroup.add(pondStones);

  // Slender swaying lakeside reeds & velvet cattails rooted naturally along the sunken shoreline (1 InstancedMesh Draw Call!)
  const reedParts = [];
  for (let b = 0; b < 5; b++) {
    const ra = (b / 5) * Math.PI * 2 + 0.3;
    const rh = 0.85 + (b % 3) * 0.28;
    const blade = new T.CylinderGeometry(0.008, 0.026, rh, 4);
    blade.translate(0, rh / 2, 0);
    blade.rotateZ((b % 2 ? 1 : -1) * 0.16);
    blade.rotateY(ra);
    blade.translate(Math.cos(ra) * 0.12, 0, Math.sin(ra) * 0.12);
    reedParts.push(colorPart(blade, b % 2 ? 0x4f7832 : 0x678f3c));
    if (b === 1 || b === 3) {
      const cat = new T.CylinderGeometry(0.036, 0.036, 0.22, 5);
      cat.translate(Math.cos(ra) * 0.20, rh * 0.82, Math.sin(ra) * 0.20);
      reedParts.push(colorPart(cat, 0x5c361d));
    }
  }
  const reedGeo = mergeGeometries(reedParts, false);
  reedParts.forEach(p => p.dispose());
  const reedMat = new T.MeshStandardMaterial({vertexColors: true, roughness: 0.84});
  reedMat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = windUniforms.uTime;
    shader.vertexShader = 'uniform float uTime;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
       #ifdef USE_INSTANCING
         float ph = instanceMatrix[3].x * 0.35 + instanceMatrix[3].z * 0.28;
       #else
         float ph = 0.0;
       #endif
       float bend = position.y * position.y * 0.12;
       transformed.x += sin(uTime * 1.85 + ph) * bend;
       transformed.z += cos(uTime * 1.45 + ph * 1.2) * bend * 0.7;`
    );
  };
  const pondReeds = new T.InstancedMesh(reedGeo, reedMat, 48);
  pondReeds.name = 'cozy-pond-reeds';
  let reedIdx = 0;
  for (let i = 0; i < 60 && reedIdx < 48; i++) {
    const a = (i / 60) * Math.PI * 2 + (hash(i * 41) - 0.5) * 0.09;
    if (Math.abs(Math.cos(a)) < 0.22) continue;
    const pinch = 1 - 0.16 * Math.cos(2 * a - 0.35) + 0.08 * Math.sin(3 * a);
    const rr = 0.94 + hash(i * 43) * 0.14;
    const sc = 0.78 + hash(i * 47) * 0.55;
    const rx = Math.cos(a) * POND.rx * pinch * rr;
    const rz = Math.sin(a) * POND.rz * pinch * rr;
    const ry = terrain.height(POND.x + rx, POND.z + rz) - pondY;
    dummy.position.set(rx, ry - 0.06, rz);
    dummy.rotation.set(0, hash(i * 53) * Math.PI * 2, 0);
    dummy.scale.set(sc * 0.9, sc, sc * 0.9);
    dummy.updateMatrix();
    pondReeds.setMatrixAt(reedIdx++, dummy.matrix);
  }
  pondReeds.count = reedIdx;
  pondReeds.castShadow = false;
  pondReeds.receiveShadow = true;
  pondReeds.instanceMatrix.needsUpdate = true;
  pondGroup.add(pondReeds);

  // Merge ALL static pond props (curved wooden bridge, benches, stone lantern frames, lily pads, lotus) into 1 vertex-colored Mesh!
  const pondPropParts = [];
  const bridgeRot = new T.Matrix4().makeRotationY(0.22);
  const plankCount = 13;
  for (let i = 0; i < plankCount; i++) {
    const u = i / (plankCount - 1) - 0.5;
    const bz = u * 9.2;
    const archY = 0.18 + Math.cos(u * Math.PI) * 1.05;
    const pitch = Math.sin(u * Math.PI) * 0.32;
    const plank = new T.BoxGeometry(2.15, 0.14, 0.62);
    plank.rotateX(pitch); plank.translate(0, archY, bz); plank.applyMatrix4(bridgeRot);
    pondPropParts.push(colorPart(plank, 0xa6663d));
    if (i % 3 === 0) {
      for (const side of [-1, 1]) {
        const post = new T.CylinderGeometry(0.08, 0.09, 0.95, 6);
        post.translate(side * 0.98, archY + 0.45, bz); post.applyMatrix4(bridgeRot);
        pondPropParts.push(colorPart(post, 0x874c2a));
        const cap = new T.SphereGeometry(0.11, 6, 5);
        cap.translate(side * 0.98, archY + 0.95, bz); cap.applyMatrix4(bridgeRot);
        pondPropParts.push(colorPart(cap, 0xe6b56c));
      }
    }
  }
  for (const side of [-1, 1]) {
    const pts = [];
    for (let i = 0; i <= 12; i++) {
      const u = i / 12 - 0.5;
      pts.push(new T.Vector3(side * 0.98, 0.18 + Math.cos(u * Math.PI) * 1.05 + 0.82, u * 9.2));
    }
    const rail = new T.TubeGeometry(new T.CatmullRomCurve3(pts), 14, 0.065, 5, false);
    rail.applyMatrix4(bridgeRot);
    pondPropParts.push(colorPart(rail, 0x874c2a));
  }

  // Lily pads & pink lotus flowers
  [
    [-4.8, -1.6, 0.62], [-3.8, -2.2, 0.48], [-5.2, 0.8, 0.56], [-3.5, 1.9, 0.52], [-2.5, 2.2, 0.42],
    [3.8, -1.9, 0.60], [4.9, -1.2, 0.50], [5.4, 0.9, 0.58], [4.1, 1.8, 0.46], [2.9, -2.5, 0.44],
    [-6.1, -0.4, 0.48], [6.0, -0.2, 0.46]
  ].forEach(([lx, lz, lr], idx) => {
    const pad = new T.CylinderGeometry(lr, lr, 0.035, 9, 1, false, 0.25, Math.PI * 1.85);
    pad.rotateY(idx * 1.4); pad.translate(lx, 0.015, lz);
    pondPropParts.push(colorPart(pad, 0x4ca24c));
    if (idx % 2 === 0) {
      const lotus = new T.IcosahedronGeometry(0.22, 0);
      lotus.scale(1.15, 0.72, 1.15); lotus.translate(lx, 0.115, lz);
      pondPropParts.push(colorPart(lotus, 0xf9b7d2));
    }
  });

  // Two stone lanterns grounded cleanly on the backyard terrain slope
  const lanternGlowMat = new T.MeshStandardMaterial({color: 0xfff5d6, emissive: 0xffd073, emissiveIntensity: 1.5, roughness: 0.3});
  lanternGlowMat.userData.nightLamp = true;
  [[-2.2, -5.4], [2.4, 5.4]].forEach(([lx, lz]) => {
    const ly = terrain.height(POND.x + lx, POND.z + lz) - pondY;
    const base = new T.CylinderGeometry(0.32, 0.45, 0.95, 6);
    base.translate(lx, ly + 0.48, lz);
    pondPropParts.push(colorPart(base, 0xc8c2b5));
    const roof = new T.ConeGeometry(0.64, 0.44, 6);
    roof.translate(lx, ly + 1.58, lz);
    pondPropParts.push(colorPart(roof, 0xc8c2b5));
    const lamp = new T.Mesh(new T.BoxGeometry(0.40, 0.46, 0.40), lanternGlowMat);
    lamp.position.set(lx, ly + 1.18, lz);
    pondGroup.add(lamp);
  });

  // Two warm wooden park benches grounded cleanly on the backyard terrain slope
  [[-6.4, -5.8, 0.25], [6.6, -5.6, -0.28]].forEach(([bx, bz, rot]) => {
    const by = terrain.height(POND.x + bx, POND.z + bz) - pondY;
    const m = new T.Matrix4().makeTranslation(bx, by, bz).multiply(new T.Matrix4().makeRotationY(rot));
    const seat = new T.BoxGeometry(2.1, 0.14, 0.62); seat.translate(0, 0.48, 0); seat.applyMatrix4(m);
    pondPropParts.push(colorPart(seat, 0xa6663d));
    const back = new T.BoxGeometry(2.1, 0.46, 0.10); back.rotateX(-0.15); back.translate(0, 0.78, -0.26); back.applyMatrix4(m);
    pondPropParts.push(colorPart(back, 0xa6663d));
    for (const sx of [-0.82, 0.82]) {
      const leg = new T.BoxGeometry(0.14, 0.48, 0.56); leg.translate(sx, 0.24, 0); leg.applyMatrix4(m);
      pondPropParts.push(colorPart(leg, 0x874c2a));
    }
  });

  const mergedPondProps = mergeGeometries(pondPropParts, false);
  pondPropParts.forEach(p => p.dispose());
  const pondPropsMesh = new T.Mesh(mergedPondProps, new T.MeshStandardMaterial({vertexColors: true, roughness: 0.82, flatShading: true}));
  pondPropsMesh.name = 'cozy-pond-props-merged';
  pondPropsMesh.castShadow = true;
  pondPropsMesh.receiveShadow = true;
  pondGroup.add(pondPropsMesh);

  // ---- 3. GPU WIND-SWAYING GRASS TUFTS (1 InstancedMesh Draw Call) ----
  const bladeGeos = [];
  for (let i = 0; i < 4; i++) {
    const angle = (i / 4) * Math.PI * 2 + 0.35;
    const h = 0.64 + (i % 2) * 0.22;
    const g = new T.ConeGeometry(0.11, h, 3, 1);
    g.translate(0, h / 2, 0);
    g.rotateZ((i % 2 ? 1 : -1) * 0.25);
    g.rotateY(angle);
    g.translate(Math.cos(angle) * 0.14, 0, Math.sin(angle) * 0.14);
    bladeGeos.push(g);
  }
  const tuftGeo = mergeGeometries(bladeGeos, false);
  bladeGeos.forEach(g => g.dispose());

  // Uses shared windUniforms declared at top of createCozyNature
  const grassMat = new T.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.86,
    metalness: 0.0,
    side: T.DoubleSide
  });
  grassMat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = windUniforms.uTime;
    shader.vertexShader = 'uniform float uTime;\n' + shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
       #ifdef USE_INSTANCING
       vec4 instWorld = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
       float sway = sin(uTime * 1.9 + instWorld.x * 0.20 + instWorld.z * 0.18) * 0.16
                  + cos(uTime * 1.2 - instWorld.z * 0.28) * 0.07;
       transformed.x += sway * position.y;
       transformed.z += sway * 0.55 * position.y;
       #endif`
    );
  };

  const grassTransforms = [];
  const grassColors = [];
  const grassPalette = [0x6bb048, 0x82c157, 0x57983e, 0x99cc62, 0x74b54d].map(c => new T.Color(c));

  const pushGrass = (x, z, seed, scaleBoost = 1) => {
    const y = terrain.height(x, z);
    if (y < SEA_LEVEL + 0.08 || y > 16) return;
    if (insidePond(x, z, 0.35) || nearBridge(x, z) || nearAccessRoad(x, z, 0.6)) return;
    if (!clearOfBuildings(x, z, 0.5) || !clearOfCirculation(x, z, 0.95)) return;
    const sc = (0.85 + hash(seed * 7 + 1) * 0.95) * scaleBoost;
    dummy.position.set(x, y - 0.04, z);
    dummy.rotation.set(0, hash(seed * 7 + 2) * Math.PI * 2, 0);
    dummy.scale.set(sc, sc * (0.85 + hash(seed * 7 + 3) * 0.45), sc);
    dummy.updateMatrix();
    grassTransforms.push(dummy.matrix.clone());
    grassColors.push(grassPalette[Math.floor(hash(seed * 7 + 4) * grassPalette.length)]);
  };

  let seed = 101;
  for (let i = 0; i < 1200; i++) {
    seed++;
    const gx = -68 + hash(seed * 11) * 138;
    const gz = -58 + hash(seed * 13) * 136;
    const nearPond = Math.hypot(gx - POND.x, gz - POND.z) < 16;
    pushGrass(gx, gz, seed, nearPond ? 1.25 : 1.0);
  }
  for (let i = 0; i < 64; i++) {
    seed++;
    const a = (i / 64) * Math.PI * 2 + hash(seed * 3) * 0.1;
    const pinch = 1 - 0.16 * Math.cos(2 * a - 0.35) + 0.08 * Math.sin(3 * a);
    const rr = 1.08 + hash(seed * 5) * 0.35;
    pushGrass(POND.x + Math.cos(a) * POND.rx * pinch * rr, POND.z + Math.sin(a) * POND.rz * pinch * rr, seed, 1.38);
  }
  for (let x = -148; x <= 148; x += 2.2) {
    const rz = terrain.riverZ(x), rr = terrain.riverR(x);
    for (const side of [-1, 1]) {
      for (let k = 0; k < 2; k++) {
        seed++;
        const offset = rr + 0.35 + hash(seed * 3) * 4.2;
        const gx = x + (hash(seed * 5) - 0.5) * 1.4;
        const gz = rz + side * offset;
        pushGrass(gx, gz, seed, offset < rr + 1.8 ? 1.25 : 0.95);
      }
    }
  }

  const grassMesh = new T.InstancedMesh(tuftGeo, grassMat, grassTransforms.length);
  grassMesh.name = 'cozy-swaying-grass';
  grassMesh.receiveShadow = true;
  grassMesh.castShadow = false;
  grassMesh.frustumCulled = false;
  for (let i = 0; i < grassTransforms.length; i++) {
    grassMesh.setMatrixAt(i, grassTransforms[i]);
    grassMesh.setColorAt(i, grassColors[i]);
  }
  grassMesh.instanceMatrix.needsUpdate = true;
  if (grassMesh.instanceColor) grassMesh.instanceColor.needsUpdate = true;
  // Disabled old chunky bright-green cone grass spikes: ghibli-meadow.js now renders fine color-matched swaying blades!
  grassMesh.visible = false;
  root.add(grassMesh);

  // ---- 4. VIBRANT WILDFLOWER CARPETS (1 InstancedMesh Draw Call) ----
  const wfGeos = [];
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2;
    const b = new T.IcosahedronGeometry(0.14, 0);
    b.scale(1.1, 0.72, 1.1);
    b.translate(Math.cos(a) * 0.16, 0.22 + (i % 2) * 0.08, Math.sin(a) * 0.16);
    wfGeos.push(b);
  }
  const wfGeo = mergeGeometries(wfGeos, false);
  wfGeos.forEach(g => g.dispose());

  const wfMat = new T.MeshStandardMaterial({color: 0xffffff, roughness: 0.72, flatShading: true});
  const wfPalette = [0xffe066, 0xfff7e6, 0xf9b2cf, 0xf6986d, 0xd0bbf6].map(c => new T.Color(c));
  const wfMatrices = [], wfColors = [];

  for (let i = 0; i < 1100; i++) {
    seed++;
    const patchIdx = Math.floor(i / 5);
    const px = -64 + hash(patchIdx * 37 + 1) * 130;
    const pz = -54 + hash(patchIdx * 41 + 2) * 128;
    const fx = px + (hash(seed * 19) - 0.5) * 3.8;
    const fz = pz + (hash(seed * 23) - 0.5) * 3.8;
    const fy = terrain.height(fx, fz);
    if (fy < SEA_LEVEL + 0.15 || fy > 14) continue;
    if (insidePond(fx, fz, 0.5) || nearBridge(fx, fz) || nearAccessRoad(fx, fz, 0.8)) continue;
    if (!clearOfBuildings(fx, fz, 0.6) || !clearOfCirculation(fx, fz, 1.0)) continue;
    const sc = 0.85 + hash(seed * 29) * 0.85;
    dummy.position.set(fx, fy + 0.02, fz);
    dummy.rotation.set(0, hash(seed * 31) * Math.PI * 2, 0);
    dummy.scale.setScalar(sc);
    dummy.updateMatrix();
    wfMatrices.push(dummy.matrix.clone());
    wfColors.push(wfPalette[(patchIdx + (i % 2)) % wfPalette.length]);
  }
  const wfMesh = new T.InstancedMesh(wfGeo, wfMat, wfMatrices.length);
  wfMesh.name = 'cozy-campus-wildflowers';
  wfMesh.castShadow = false;
  wfMesh.frustumCulled = false;
  for (let i = 0; i < wfMatrices.length; i++) {
    wfMesh.setMatrixAt(i, wfMatrices[i]);
    wfMesh.setColorAt(i, wfColors[i]);
  }
  wfMesh.instanceMatrix.needsUpdate = true;
  if (wfMesh.instanceColor) wfMesh.instanceColor.needsUpdate = true;
  // Disabled old scattered poly-flowers: curated decorative flower beds are now managed cleanly in ghibli-meadow.js
  wfMesh.visible = false;
  root.add(wfMesh);

  // ---- 5. SMOOTH RIVER PEBBLES (South River, 1 InstancedMesh Draw Call) ----
  const pebbleGeo = new T.DodecahedronGeometry(0.45, 1);
  const pebbleMat = new T.MeshStandardMaterial({color: 0xffffff, roughness: 0.86, metalness: 0.04, flatShading: true});
  const pebblePalette = [0xa19b8e, 0x8e897d, 0xb5afa1, 0x7d7a72, 0x99958b].map(c => new T.Color(c));
  const pebbleMatrices = [], pebbleCols = [];

  for (let x = -142; x <= 142; x += 2.8) {
    const rz = terrain.riverZ(x), rr = terrain.riverR(x);
    for (const side of [-1, 1]) {
      seed++;
      if (hash(seed * 17) < 0.28) continue;
      const px = x + (hash(seed * 19) - 0.5) * 1.8;
      const pz = rz + side * (rr - 0.15 + hash(seed * 23) * 1.25);
      if (nearBridge(px, pz) || !clearOfCirculation(px, pz, 1.0)) continue;
      const py = terrain.height(px, pz);
      if (py > SEA_LEVEL + 0.95 || py < SEA_LEVEL - 0.45) continue;
      const sx = 0.65 + hash(seed * 29) * 1.35;
      const sy = 0.35 + hash(seed * 31) * 0.55;
      const sz = 0.65 + hash(seed * 37) * 1.25;
      dummy.position.set(px, py + sy * 0.14, pz);
      dummy.rotation.set(hash(seed * 41) * 0.4, hash(seed * 43) * Math.PI * 2, hash(seed * 47) * 0.4);
      dummy.scale.set(sx, sy, sz);
      dummy.updateMatrix();
      pebbleMatrices.push(dummy.matrix.clone());
      pebbleCols.push(pebblePalette[Math.floor(hash(seed * 53) * pebblePalette.length)]);
    }
  }
  const pebbleMesh = new T.InstancedMesh(pebbleGeo, pebbleMat, pebbleMatrices.length);
  pebbleMesh.name = 'cozy-river-pebbles';
  pebbleMesh.castShadow = false;
  pebbleMesh.receiveShadow = true;
  for (let i = 0; i < pebbleMatrices.length; i++) {
    pebbleMesh.setMatrixAt(i, pebbleMatrices[i]);
    pebbleMesh.setColorAt(i, pebbleCols[i]);
  }
  pebbleMesh.instanceMatrix.needsUpdate = true;
  if (pebbleMesh.instanceColor) pebbleMesh.instanceColor.needsUpdate = true;
  root.add(pebbleMesh);

  // ---- 6. DETAILED SCULPTED 3D JAPANESE KOI FISH (11 in Koi Pond + 20 in South River, GPU S-wave swimming!) ----
  function buildSculptedKoiGeo() {
    const parts = [];
    // 1. Streamlined multi-ring fusiform carp body along +Z (snout at +0.46 -> tail peduncle at -0.38)
    const rings = [
      // [z, halfWidth, halfHeight, yOffset]
      [ 0.46, 0.025, 0.024,  0.000],
      [ 0.38, 0.082, 0.064,  0.005],
      [ 0.24, 0.128, 0.098,  0.010],
      [ 0.08, 0.132, 0.104,  0.010],
      [-0.08, 0.104, 0.088,  0.006],
      [-0.22, 0.064, 0.062,  0.002],
      [-0.36, 0.028, 0.036,  0.000]
    ];
    const segs = 12;
    const pos = [], col = [], idx = [];
    const cWhite = new T.Color(0xfffaf2);
    const cOrange = new T.Color(0xff5a1f);
    const cDeepRed = new T.Color(0xe63214);
    const cBlack = new T.Color(0x1e2026);
    const tmp = new T.Color();

    for (let r = 0; r < rings.length; r++) {
      const [z, hw, hh, yo] = rings[r];
      for (let s = 0; s <= segs; s++) {
        const a = (s / segs) * Math.PI * 2;
        const px = Math.cos(a) * hw;
        const py = Math.sin(a) * hh + yo;
        pos.push(px, py, z);
        // Authentic Japanese Kohaku / Sanke dorsal markings (vivid orange-red crown & saddle patches on pearl white!)
        const isTop = Math.sin(a) > -0.15;
        if (isTop && ((z > 0.25 && z < 0.43) || (z > -0.06 && z < 0.16) || (z > -0.28 && z < -0.16))) {
          tmp.copy(z > 0.25 ? cDeepRed : cOrange);
        } else if (isTop && Math.cos(a) > 0.45 && z > -0.18 && z < 0.02) {
          tmp.copy(cBlack); // subtle Sanke sumi ink spot
        } else {
          tmp.copy(cWhite);
        }
        col.push(tmp.r, tmp.g, tmp.b);
      }
    }
    const stride = segs + 1;
    for (let r = 0; r < rings.length - 1; r++) {
      for (let s = 0; s < segs; s++) {
        const a = r * stride + s, b = a + stride, c = b + 1, d = a + 1;
        idx.push(a, b, d, b, c, d);
      }
    }
    const bodyG = new T.BufferGeometry();
    bodyG.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
    bodyG.setAttribute('color', new T.Float32BufferAttribute(col, 3));
    bodyG.setIndex(idx);
    const bodyNG = bodyG.toNonIndexed();
    bodyG.dispose();
    bodyNG.computeVertexNormals();
    parts.push(bodyNG);

    // 2. Flowing forked caudal (tail) fin sweeping gracefully behind peduncle
    const tailShape = new T.Shape();
    tailShape.moveTo(0, 0.02);
    tailShape.quadraticCurveTo(-0.14, 0.14, -0.26, 0.15);
    tailShape.quadraticCurveTo(-0.18, 0.04, -0.16, 0.0);
    tailShape.quadraticCurveTo(-0.18, -0.04, -0.26, -0.15);
    tailShape.quadraticCurveTo(-0.14, -0.14, 0, -0.02);
    tailShape.closePath();
    const tailG = new T.ExtrudeGeometry(tailShape, {depth: 0.012, bevelEnabled: false, curveSegments: 6});
    tailG.translate(0, 0, -0.006);
    tailG.rotateY(Math.PI / 2); // vertical tail fin aligned along Z, fanning out in Y
    tailG.translate(0, 0.005, -0.35);
    // Rotate slightly horizontal-fan too so forked tail reads cleanly from BOTH top-down & low angles!
    const tailFlat = new T.ExtrudeGeometry(tailShape, {depth: 0.010, bevelEnabled: false, curveSegments: 6});
    tailFlat.translate(0, 0, -0.005);
    tailFlat.rotateX(Math.PI / 2);
    tailFlat.rotateY(-Math.PI / 2);
    tailFlat.scale(0.85, 1.0, 0.92);
    tailFlat.translate(0, 0.004, -0.35);
    parts.push(colorPart(tailG, 0xfff5e6));
    parts.push(colorPart(tailFlat, 0xffe4cc));

    // 3. Paired fanned pectoral fins (left & right graceful wing-like koi fins!)
    const pecShape = new T.Shape();
    pecShape.moveTo(0, 0);
    pecShape.quadraticCurveTo(0.11, 0.06, 0.19, -0.04);
    pecShape.quadraticCurveTo(0.12, -0.13, 0.01, -0.09);
    pecShape.closePath();
    for (const side of [-1, 1]) {
      const fg = new T.ExtrudeGeometry(pecShape, {depth: 0.008, bevelEnabled: false, curveSegments: 5});
      fg.rotateX(Math.PI / 2);
      if (side < 0) fg.scale(-1, 1, 1);
      fg.rotateZ(side * -0.18);
      fg.translate(side * 0.10, -0.02, 0.20);
      parts.push(colorPart(fg, 0xfff4e6));
    }

    // 4. Dorsal fin crest along top of back
    const dorsalShape = new T.Shape();
    dorsalShape.moveTo(0.14, 0);
    dorsalShape.quadraticCurveTo(0.02, 0.12, -0.14, 0.09);
    dorsalShape.lineTo(-0.10, 0);
    dorsalShape.closePath();
    const dorsalG = new T.ExtrudeGeometry(dorsalShape, {depth: 0.010, bevelEnabled: false, curveSegments: 5});
    dorsalG.translate(0, 0, -0.005);
    dorsalG.rotateY(Math.PI / 2);
    dorsalG.translate(0, 0.088, 0.02);
    parts.push(colorPart(dorsalG, 0xffd6b3));

    // 5. Crisp dark glossy eyes on each side of snout
    for (const side of [-1, 1]) {
      const eye = new T.SphereGeometry(0.020, 6, 5);
      eye.translate(side * 0.072, 0.028, 0.35);
      parts.push(colorPart(eye, 0x111318));
    }

    const merged = mergeGeometries(parts, false);
    parts.forEach(p => p.dispose());
    return merged;
  }

  const pondKoiCount = 11;
  const riverKoiCount = 20;
  const totalKoi = pondKoiCount + riverKoiCount;
  const koiGeo = buildSculptedKoiGeo();
  const koiMat = new T.MeshStandardMaterial({
    vertexColors: true,
    color: 0xffffff,
    emissive: 0x261005,
    emissiveIntensity: 0.16,
    roughness: 0.24,
    metalness: 0.08
  });
  // Living S-curve spine & forked-tail undulation shader so every Koi swims organically!
  koiMat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = windUniforms.uTime;
    shader.vertexShader = 'uniform float uTime;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
       #ifdef USE_INSTANCING
         float kPhase = instanceMatrix[3].x * 1.3 + instanceMatrix[3].z * 1.1;
       #else
         float kPhase = 0.0;
       #endif
       float tailWeight = smoothstep(0.32, -0.58, position.z);
       float waveX = sin(uTime * 7.2 + kPhase - position.z * 7.5) * (0.018 + tailWeight * tailWeight * 0.14);
       transformed.x += waveX;`
    );
  };
  const koiMesh = new T.InstancedMesh(koiGeo, koiMat, totalKoi);
  koiMesh.name = 'cozy-koi-fish';
  koiMesh.frustumCulled = false;
  // Subtle per-fish variety tints: Kohaku (white/red), Yamabuki Ogon (gold), Sanke (bright calico), Showa (warm vermilion)
  const koiColors = [0xffffff, 0xffe4a3, 0xfff5eb, 0xffd0a8, 0xfff0d4].map(c => new T.Color(c));
  const pondKoiData = [];
  for (let i = 0; i < pondKoiCount; i++) {
    pondKoiData.push({
      phase: (i / pondKoiCount) * Math.PI * 2,
      speed: 0.22 + hash(i * 11 + 5) * 0.18,
      rx: 2.0 + hash(i * 13 + 7) * 3.8,
      rz: 1.3 + hash(i * 17 + 3) * 1.9,
      fig8: i % 2 === 0,
      scale: 0.95 + hash(i * 31 + 2) * 0.42
    });
    koiMesh.setColorAt(i, koiColors[i % koiColors.length]);
  }
  const riverKoiData = [];
  for (let i = 0; i < riverKoiCount; i++) {
    const startX = -115 + (i / riverKoiCount) * 230;
    riverKoiData.push({
      x0: startX,
      lane: (hash(i * 19 + 3) - 0.5) * 2.2,
      speed: 0.65 + hash(i * 23 + 7) * 0.65,
      dir: i % 2 ? 1 : -1,
      phase: hash(i * 29 + 11) * Math.PI * 2
    });
    koiMesh.setColorAt(pondKoiCount + i, koiColors[i % koiColors.length]);
  }
  if (koiMesh.instanceColor) koiMesh.instanceColor.needsUpdate = true;
  root.add(koiMesh);

  // ---- 6b. FILM STUDIO HOLLYWOOD HILLS SCULPTED ROCK OUTCROPS, BUSHES & PINE GROVES (3 InstancedMesh Draw Calls) ----
  {
    const rockParts = [];
    const r1 = new T.DodecahedronGeometry(1.1, 1); r1.scale(1.3, 0.72, 1.05); r1.translate(0, 0.35, 0);
    rockParts.push(colorPart(r1, 0x9fa399));
    const r2 = new T.DodecahedronGeometry(0.75, 1); r2.scale(1.1, 0.65, 0.9); r2.translate(0.95, 0.22, 0.35);
    rockParts.push(colorPart(r2, 0x8a8f85));
    const r3 = new T.DodecahedronGeometry(0.55, 0); r3.scale(1.0, 0.6, 1.0); r3.translate(-0.75, 0.18, -0.35);
    rockParts.push(colorPart(r3, 0xb1b4aa));
    const hillRockGeo = mergeGeometries(rockParts, false);
    rockParts.forEach(p => p.dispose());

    const bushParts = [];
    const b1 = new T.IcosahedronGeometry(0.9, 1); b1.scale(1.1, 0.8, 1.05); b1.translate(0, 0.55, 0);
    bushParts.push(colorPart(b1, 0x4f9c46));
    const b2 = new T.IcosahedronGeometry(0.65, 1); b2.translate(0.65, 0.42, 0.25);
    bushParts.push(colorPart(b2, 0x67b354));
    const b3 = new T.IcosahedronGeometry(0.60, 1); b3.translate(-0.58, 0.38, -0.22);
    bushParts.push(colorPart(b3, 0x3f843b));
    const hillBushGeo = mergeGeometries(bushParts, false);
    bushParts.forEach(p => p.dispose());

    const pineParts = [];
    const pt = new T.CylinderGeometry(0.16, 0.26, 1.2, 6); pt.translate(0, 0.6, 0);
    pineParts.push(colorPart(pt, 0x6b4b34));
    const pc1 = new T.ConeGeometry(1.55, 2.7, 7); pc1.translate(0, 2.2, 0);
    pineParts.push(colorPart(pc1, 0x2c6f42));
    const pc2 = new T.ConeGeometry(1.22, 2.3, 7); pc2.translate(0, 3.65, 0);
    pineParts.push(colorPart(pc2, 0x35804c));
    const pc3 = new T.ConeGeometry(0.82, 1.8, 7); pc3.translate(0, 4.95, 0);
    pineParts.push(colorPart(pc3, 0x429157));
    const hillPineGeo = mergeGeometries(pineParts, false);
    pineParts.forEach(p => p.dispose());

    const hillMat = new T.MeshStandardMaterial({vertexColors: true, roughness: 0.88, flatShading: true});
    const rockM = [], bushM = [], pineM = [];
    // Exact mathematical clearance against Film Studio road, sidewalks, lots, villas & hillside sign
    const cdPlan = L.expansion?.clientDistricts;
    const n1Slot = (cdPlan?.slots || []).find(s => s.id === 'district:N1');
    const n1Frame = n1Slot && cdPlan?.template ? slotFrame(n1Slot, cdPlan.template) : null;
    const n1Lots = n1Slot && cdPlan?.template ? slotLots(n1Slot, cdPlan.template) : [];
    const n1Homes = n1Frame ? n1Frame.homes() : [];
    const clearN1 = (x, z, pad = 0) => {
      if (!n1Frame) return true;
      const [u, v] = n1Frame.toLocal(x, z);
      if (n1Frame.road.gapTo(u, v) < 6.8 + pad) return false;
      for (const l of n1Lots) if (l.n >= 7 && Math.hypot(u - l.u, v - l.v) < 7.6 + pad) return false;
      for (const h of n1Homes) if (Math.hypot(u - h.u, v - h.v) < 6.4 + pad) return false;
      return true;
    };
    const clearSign = (x, z) => !(x > -84 && x < -24 && z < -324 && z > -350);
    for (let i = 0; i < 820; i++) {
      seed++;
      const hx = -86 + hash(seed * 13 + 3) * 124;
      const hz = -158 - hash(seed * 17 + 7) * 185;
      if (!clearSign(hx, hz) || nearAccessRoad(hx, hz, 3.8)) continue;
      if (!clearOfCirculation(hx, hz, 3.6) || !clearN1(hx, hz, 0.5)) continue;
      const hy = terrain.height(hx, hz);
      if (hy < 5.5 || hy > 54) continue;
      const slope = Math.max(Math.abs(terrain.height(hx + 2, hz) - hy), Math.abs(terrain.height(hx, hz + 2) - hy));
      const pick = hash(seed * 23 + 11);
      if (pick < 0.22 && rockM.length < 52 && slope > 0.35 && slope < 3.5) {
        const sc = 0.75 + hash(seed * 29) * 1.15;
        dummy.position.set(hx, hy - 0.15, hz);
        dummy.rotation.set(0, hash(seed * 31) * Math.PI * 2, 0);
        dummy.scale.set(sc, sc * 0.85, sc);
        dummy.updateMatrix();
        rockM.push(dummy.matrix.clone());
      } else if (pick < 0.68 && bushM.length < 115 && slope < 3.0) {
        const sc = 0.7 + hash(seed * 37) * 0.85;
        dummy.position.set(hx, hy - 0.08, hz);
        dummy.rotation.set(0, hash(seed * 41) * Math.PI * 2, 0);
        dummy.scale.setScalar(sc);
        dummy.updateMatrix();
        bushM.push(dummy.matrix.clone());
      } else if (pineM.length < 78 && slope < 2.6 && clearN1(hx, hz, 1.5) && (!n1Slot || hz < -168)) {
        const sc = 0.85 + hash(seed * 43) * 0.7;
        dummy.position.set(hx, hy - 0.1, hz);
        dummy.rotation.set(0, hash(seed * 47) * Math.PI * 2, 0);
        dummy.scale.set(sc, sc * (0.92 + hash(seed * 53) * 0.28), sc);
        dummy.updateMatrix();
        pineM.push(dummy.matrix.clone());
      }
    }
    const hillWindMat = hillMat.clone();
    hillWindMat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = windUniforms.uTime;
      shader.vertexShader =
        'uniform float uTime;\n' +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
           #ifdef USE_INSTANCING
             float ph = instanceMatrix[3].x * 0.18 + instanceMatrix[3].z * 0.15;
           #else
             float ph = 0.0;
           #endif
           float swayH = max(position.y - 0.35, 0.0);
           transformed.x += sin(uTime * 1.45 + ph) * 0.036 * swayH;
           transformed.z += cos(uTime * 1.15 + ph * 1.2) * 0.024 * swayH;`
        );
    };
    hillWindMat.customProgramCacheKey = () => 'anphim-hill-foliage-wind';

    if (rockM.length) {
      const im = new T.InstancedMesh(hillRockGeo, hillMat, rockM.length);
      im.name = 'cozy-film-hill-rocks';
      im.castShadow = false;
      im.receiveShadow = true;
      rockM.forEach((m, i) => im.setMatrixAt(i, m));
      im.instanceMatrix.needsUpdate = true;
      root.add(im);
    }
    if (bushM.length) {
      const {canopy} = createGhibliTreeParts('bush');
      const im = new T.InstancedMesh(canopy, leafMat, bushM.length);
      im.name = 'cozy-film-hill-bushes';
      im.castShadow = false;
      im.receiveShadow = true;
      bushM.forEach((m, i) => im.setMatrixAt(i, m));
      im.instanceMatrix.needsUpdate = true;
      root.add(im);
    }
    if (pineM.length) {
      const {trunk, canopy} = createGhibliTreeParts('pine');
      if (trunk) {
        const tm = new T.InstancedMesh(trunk, barkMat, pineM.length);
        tm.name = 'cozy-film-hill-pine-trunks';
        tm.castShadow = true;
        tm.receiveShadow = true;
        pineM.forEach((m, i) => tm.setMatrixAt(i, m));
        tm.instanceMatrix.needsUpdate = true;
        root.add(tm);
      }
      const im = new T.InstancedMesh(canopy, pineMat, pineM.length);
      im.name = 'cozy-film-hill-pines';
      im.castShadow = true;
      im.receiveShadow = true;
      pineM.forEach((m, i) => im.setMatrixAt(i, m));
      im.instanceMatrix.needsUpdate = true;
      root.add(im);
    }

    // ---- 6c. LAYERED GROUND-COVER WORLD KIT (Low-poly wind-swaying wild grass tufts & meadow wildflowers — 2 draw calls) ----
    const tuftParts = [];
    for (let k = 0; k < 4; k++) {
      const a = (k / 4) * Math.PI * 2 + 0.35;
      const blade = new T.ConeGeometry(0.16, 0.58 + (k % 2) * 0.16, 3);
      blade.translate(0, 0.28, 0);
      blade.rotateZ(0.28);
      blade.rotateY(a);
      blade.translate(Math.cos(a) * 0.1, 0, Math.sin(a) * 0.1);
      tuftParts.push(colorPart(blade, k % 2 ? 0x6ea847 : 0x568d3a));
    }
    const tuftGeo = mergeGeometries(tuftParts, false);
    tuftParts.forEach(p => p.dispose());

    const flwParts = [];
    for (let k = 0; k < 3; k++) {
      const a = (k / 3) * Math.PI * 2;
      const stem = new T.CylinderGeometry(0.03, 0.04, 0.38, 4);
      stem.translate(Math.cos(a) * 0.16, 0.19, Math.sin(a) * 0.16);
      flwParts.push(colorPart(stem, 0x4f8638));
      const head = new T.DodecahedronGeometry(0.14, 0);
      head.scale(1, 0.65, 1);
      head.translate(Math.cos(a) * 0.16, 0.41, Math.sin(a) * 0.16);
      flwParts.push(colorPart(head, 0xffffff));
    }
    const flwGeo = mergeGeometries(flwParts, false);
    flwParts.forEach(p => p.dispose());

    const tuftM = [], flwM = [], flwCols = [];
    const flowerPalette = [0xfff4c2, 0xffd978, 0xd8c6f7, 0xfffaf0];
    const worldApi = terrain.world;
    for (let i = 0; i < 640; i++) {
      seed++;
      // Sample across Film Studio green hills & nearby green campus hillside shoulders
      const region = i % 3;
      let gx, gz;
      if (region < 2) {
        gx = -82 + hash(seed * 19 + 5) * 118;
        gz = -152 - hash(seed * 23 + 9) * 172;
      } else {
        gx = -95 + hash(seed * 29 + 3) * 190;
        gz = 46 + hash(seed * 31 + 11) * 90;
      }
      if (!clearSign(gx, gz) || nearAccessRoad(gx, gz, 3.2)) continue;
      if (!clearOfCirculation(gx, gz, 2.4) || !clearN1(gx, gz, 0.4)) continue;
      if (worldApi?.onRoad?.(gx, gz, 3.6) || worldApi?.isSea?.(gx, gz)) continue;
      const gy = terrain.height(gx, gz);
      if (gy < 1.8 || gy > 46) continue;
      const sl = Math.max(Math.abs(terrain.height(gx + 1.5, gz) - gy), Math.abs(terrain.height(gx, gz + 1.5) - gy));
      if (sl > 2.2) continue;
      const pick = hash(seed * 37 + 13);
      if (pick < 0.68 && tuftM.length < 240) {
        const sc = 0.75 + hash(seed * 41) * 0.75;
        dummy.position.set(gx, gy - 0.05, gz);
        dummy.rotation.set(0, hash(seed * 43) * Math.PI * 2, 0);
        dummy.scale.set(sc, sc * (0.85 + hash(seed * 47) * 0.35), sc);
        dummy.updateMatrix();
        tuftM.push(dummy.matrix.clone());
      } else if (flwM.length < 130) {
        const sc = 0.75 + hash(seed * 53) * 0.6;
        dummy.position.set(gx, gy - 0.04, gz);
        dummy.rotation.set(0, hash(seed * 59) * Math.PI * 2, 0);
        dummy.scale.setScalar(sc);
        dummy.updateMatrix();
        flwM.push(dummy.matrix.clone());
        flwCols.push(flowerPalette[Math.floor(hash(seed * 61) * flowerPalette.length)]);
      }
    }
    if (tuftM.length) {
      const im = new T.InstancedMesh(tuftGeo, hillWindMat, tuftM.length);
      im.name = 'cozy-wild-grass-tufts';
      im.receiveShadow = true;
      tuftM.forEach((m, i) => im.setMatrixAt(i, m));
      im.instanceMatrix.needsUpdate = true;
      im.visible = false; // Replaced by fine ghibli-meadow.js grass blades
      root.add(im);
    }
    if (flwM.length) {
      const flwMat = hillWindMat.clone();
      flwMat.customProgramCacheKey = () => 'anphim-hill-foliage-wind';
      const im = new T.InstancedMesh(flwGeo, flwMat, flwM.length);
      im.name = 'cozy-wild-flowers';
      im.receiveShadow = true;
      const col = new T.Color();
      flwM.forEach((m, i) => {
        im.setMatrixAt(i, m);
        im.setColorAt(i, col.setHex(flwCols[i]));
      });
      im.instanceMatrix.needsUpdate = true;
      im.instanceColor.needsUpdate = true;
      im.visible = false; // Replaced by curated ghibli-meadow.js flower gardens
      root.add(im);
    }
  }

  // ---- 7. Restored graceful white soaring campus birds ----
  const birdCount = 4;
  const birdMat = new T.MeshStandardMaterial({color: 0xffffff, roughness: 0.55, side: T.DoubleSide});
  const makeWing = (sign) => {
    const s = new T.Shape();
    s.moveTo(0, 0.12);
    s.quadraticCurveTo(sign * 0.35, 0.18, sign * 0.85, -0.06);
    s.quadraticCurveTo(sign * 0.42, -0.10, 0, -0.10);
    s.closePath();
    const g = new T.ShapeGeometry(s, 6);
    g.rotateX(-Math.PI / 2);
    return g;
  };
  const leftWingGeo = makeWing(-1);
  const rightWingGeo = makeWing(1);
  const birdBodyGeo = new T.ConeGeometry(0.09, 0.56, 5);
  birdBodyGeo.rotateX(Math.PI / 2);
  const birds = [];
  for (let i = 0; i < birdCount; i++) {
    const group = new T.Group();
    const body = new T.Mesh(birdBodyGeo, birdMat);
    const leftW = new T.Mesh(leftWingGeo, birdMat);
    const rightW = new T.Mesh(rightWingGeo, birdMat);
    group.add(body, leftW, rightW);
    group.raycast = () => {};
    root.add(group);
    birds.push({
      group, leftW, rightW,
      cx: (i - 1) * 18,
      cz: (i === 1 ? 4 : 26),
      rx: 26 + i * 7,
      rz: 20 + i * 5,
      y: 26 + i * 3.5,
      speed: 0.12 + i * 0.03,
      dir: i % 2 ? 1 : -1,
      phase: i * 2.1
    });
  }

  // ---- 8. Ducks removed per user request (clean Koi Pond with sculpted swimming Japanese Koi!) ----

  function tick(t) {
    windUniforms.uTime.value = t;

    for (let i = 0; i < pondKoiCount; i++) {
      const k = pondKoiData[i];
      const a = t * k.speed + k.phase;
      const lx = Math.cos(a) * k.rx;
      const lz = (k.fig8 ? Math.sin(a * 2) * 0.55 : Math.sin(a)) * k.rz;
      const dx = -Math.sin(a) * k.rx * k.speed;
      const dz = (k.fig8 ? Math.cos(a * 2) * 1.1 : Math.cos(a)) * k.rz * k.speed;
      const yaw = Math.atan2(dx, dz);
      // Swim gracefully just beneath the translucent pond surface so dorsal markings & fins read vividly
      dummy.position.set(POND.x + lx, pondY - 0.08 + Math.sin(t * 1.8 + k.phase) * 0.03, POND.z + lz);
      dummy.rotation.set(0, yaw, 0);
      const ks = k.scale || 1.08;
      dummy.scale.set(ks, ks, ks);
      dummy.updateMatrix();
      koiMesh.setMatrixAt(i, dummy.matrix);
    }

    for (let i = 0; i < riverKoiCount; i++) {
      const k = riverKoiData[i];
      const span = 230;
      const kx = ((k.x0 + k.dir * t * k.speed + 115) % span + span) % span - 115;
      const kz = terrain.riverZ(kx) + k.lane + Math.sin(t * 2.4 + k.phase) * 0.18;
      const dz = terrain.riverZ(kx + 0.5) - terrain.riverZ(kx - 0.5);
      const yaw = Math.atan2(k.dir, k.dir * dz) + Math.sin(t * 5.2 + k.phase) * 0.14;
      dummy.position.set(kx, SEA_LEVEL - 0.08, kz);
      dummy.rotation.set(0, yaw, 0);
      dummy.scale.set(0.95, 0.65, 0.95);
      dummy.updateMatrix();
      koiMesh.setMatrixAt(pondKoiCount + i, dummy.matrix);
    }
    koiMesh.instanceMatrix.needsUpdate = true;

    for (const b of birds) {
      const a = t * b.speed * b.dir + b.phase;
      const bx = b.cx + Math.cos(a) * b.rx;
      const bz = b.cz + Math.sin(a) * b.rz;
      const dx = -Math.sin(a) * b.rx * b.dir;
      const dz = Math.cos(a) * b.rz * b.dir;
      b.group.position.set(bx, b.y + Math.sin(t * 1.1 + b.phase) * 1.1, bz);
      b.group.rotation.y = Math.atan2(dx, dz);
      const flap = Math.sin(t * 6.8 + b.phase) * 0.48;
      b.leftW.rotation.z = flap;
      b.rightW.rotation.z = -flap;
    }
  }

  tick(0);

  return {group: root, tick};
}
