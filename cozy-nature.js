import * as T from 'three';
import {mergeGeometries, mergeVertices} from './vendor/BufferGeometryUtils.js';
import {SEA_LEVEL} from './world-landscape.js';
import {slotFrame, slotLots} from './district-layout.js';
import {accessRoadAlignment, roadSegmentIndex} from './access-roads.js';
import {createGhibliTreeParts, GHIBLI_TREE_VARIANTS, getGhibliBarkMaterial, getGhibliCanopyMaterial, getGhibliPineMaterial} from './ghibli-foliage.js';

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

  // Deep Excavated Japanese Koi Lake & Zen Garden (27.6m x 15.6m, water recessed 72cm below stacked stone embankment, ~2.95m deep basin!)
  const POND = {x: 0, z: -38.5, rx: 13.8, rz: 7.8};
  const pondPinch = (a) => 1 - 0.14 * Math.cos(2 * a - 0.30) + 0.09 * Math.sin(3 * a + 0.4) - 0.04 * Math.cos(5 * a);
  const pondNormR = (x, z) => {
    const px = x - POND.x, pz = z - POND.z;
    const p = pondPinch(Math.atan2(pz, px));
    return Math.hypot(px / (POND.rx * p), pz / (POND.rz * p));
  };
  const insidePond = (x, z, pad = 0.8) => {
    const px = x - POND.x, pz = z - POND.z;
    const p = pondPinch(Math.atan2(pz, px));
    return Math.hypot(px / (POND.rx * p + pad), pz / (POND.rz * p + pad)) < 1.0;
  };
  // Water surface sits a full 72cm BELOW the surrounding garden lawn & stacked stone embankment (true sunken artificial Koi lake, NEVER a flat puddle!)
  const pondRimY = terrain.height(POND.x + POND.rx * 1.18, POND.z);
  const pondY = pondRimY - 0.72;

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
    // NEVER allow any tree (even forced hero trees) to grow inside or clip into a building footprint!
    if (!isBush && !clearOfBuildings(x, z, 3.0)) return false;
    if (!force) {
      const bPad = isBush ? 0.8 : 3.2;
      const cPad = isBush ? 1.05 : 2.1;
      if (y < SEA_LEVEL + 0.18 || insidePond(x, z, isBush ? 0.8 : 1.4) || nearBridge(x, z) || nearAccessRoad(x, z, isBush ? 0.9 : 1.8)) return false;
      if (!clearOfBuildings(x, z, bPad) || !clearOfCirculation(x, z, cPad)) return false;
      if (!isBush && placedHeroTrees.some(t => Math.hypot(t.x - x, t.z - z) < 4.2)) return false;
    }
    // Sunwind-style per-tree individuality: seeded silhouette variant + wider size range + slight non-uniform stretch & lean + leaf tint
    const vSeed = hash(Math.round(x * 13.7) * 92821 + Math.round(z * 7.3) * 68917);
    const variant = Math.floor(vSeed * GHIBLI_TREE_VARIANTS) % GHIBLI_TREE_VARIANTS;
    const sizeJ = isBush ? 1.0 : 0.82 + hash(Math.round(x * 3.1) + Math.round(z * 5.7) * 131) * 0.40;
    const stretch = isBush ? 1.0 : 0.90 + hash(Math.round(x * 5.3) * 17 + Math.round(z * 2.9)) * 0.24;
    const tiltX = isBush ? 0 : (hash(Math.round(x * 9.1) + 7) - 0.5) * 0.07;
    const tiltZ = isBush ? 0 : (hash(Math.round(z * 8.3) + 11) - 0.5) * 0.07;
    dummy.position.set(x, y - 0.06, z);
    dummy.rotation.set(tiltX, yaw, tiltZ, 'YXZ');
    // Real-world architectural proportion (~5.5–6.5m tall shade trees relative to 1.66m person & 25m HQ)
    const s = sc * (isBush ? 0.80 : 1.06) * sizeJ;
    dummy.scale.set(s, s * stretch, s);
    dummy.updateMatrix();
    const tone = new T.Color(
      0.90 + hash(Math.round(x * 2.3) + 3) * 0.20,
      0.92 + hash(Math.round(z * 2.7) + 5) * 0.16,
      0.88 + hash(Math.round((x + z) * 1.9) + 9) * 0.18
    );
    const bucket = type === 'willow' ? willowTransforms
      : type === 'blossom' ? blossomTransforms
      : type === 'golden' ? goldenTransforms
      : type === 'pine' ? pineTransforms
      : isBush ? campusBushTransforms
      : lushTransforms;
    bucket.push({m: dummy.matrix.clone(), v: variant, tone});
    if (!isBush) placedHeroTrees.push({x, z});
    return true;
  }

  // Hero lush green & weeping willow trees + sculpted Japanese garden bushes framing the Koi Pond (well clear of AI Team & Drive buildings!)
  queueCozyTree(POND.x - 16.6, POND.z - 2.6, 'lush', 1.12, 0.6, true);
  queueCozyTree(POND.x + 16.8, POND.z - 3.8, 'willow', 1.10, 2.2, true);
  queueCozyTree(POND.x + 10.6, POND.z + 9.2, 'willow', 1.04, 1.4, true);
  queueCozyTree(POND.x - 10.8, POND.z + 9.0, 'lush', 1.04, 3.8, true);
  // Lush botanical Japanese garden shrubs hugging the outer stone coping wall (matching real Koi garden photos!)
  for (let i = 0; i < 28; i++) {
    const a = (i / 28) * Math.PI * 2 + (hash(i * 61 + 3) - 0.5) * 0.08;
    // Keep the 2 bridge landing paths open (bridge axis at rotY=0.22 -> angles near +-PI/2 - 0.22)
    const bx = Math.cos(a) * POND.rx * pondPinch(a);
    const bz = Math.sin(a) * POND.rz * pondPinch(a);
    const bLx = bx * Math.cos(0.22) - bz * Math.sin(0.22);
    if (Math.abs(bLx) < 2.6) continue;
    const rr = 1.08 + hash(i * 67 + 5) * 0.10;
    const sc = 0.62 + hash(i * 71 + 9) * 0.56;
    queueCozyTree(POND.x + bx * rr, POND.z + bz * rr, 'bush', sc, hash(i * 73) * Math.PI * 2, true);
  }

  // ---- ARCHITECTURAL CAMPUS SIGNATURE LANDSCAPE PLAN (Clean, Balanced, Uncluttered, Zero Pines!) ----
  // 1. Symmetric Signature Accents framing AN PHIM HQ & Arrival Lawns (keeps Schedule Dome & HQ sightlines 100% open!)
  [
    [-14.2, 4.2, 'blossom', 1.04],
    [14.2, 4.2, 'blossom', 1.04],
    [-15.8, 22.8, 'lush', 0.96],
    [14.6, 23.2, 'lush', 0.92]
  ].forEach(([tx, tz, type, sc], i) => queueCozyTree(tx, tz, type, sc, i * 1.45, true));

  // 2. Curated Pocket-Park Accent Trees (Northwest Sakura Corner, Northeast Golden Corner, West & East Courtyard Balance)
  [
    [-37.5, -39.5, 'blossom', 1.10],
    [-42.5, -31.5, 'golden', 1.02],
    [43.5, -37.5, 'golden', 1.04],
    [15.2, -31.5, 'blossom', 1.00],
    [-14.8, -31.2, 'blossom', 1.00]
  ].forEach(([tx, tz, type, sc], i) => queueCozyTree(tx, tz, type, sc, i * 1.27));

  // 3. South Outer Foreground Parkland (outside south ring road, framing the grand approach without cluttering Campus!)
  [
    [-46.0, 48.0, 'lush', 1.04], [-32.5, 47.5, 'lush', 0.98], [-20.5, 48.5, 'blossom', 0.96],
    [20.5, 48.5, 'blossom', 0.96], [33.5, 47.5, 'lush', 1.00], [46.5, 48.0, 'golden', 1.02]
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
    // Broadleaf species are split across seeded silhouette variants (1 instanced draw per variant)
    const multi = kind === 'lush' || kind === 'willow' || kind === 'blossom' || kind === 'golden';
    const groups = new Map();
    for (const it of list) {
      const v = multi ? it.v : 0;
      if (!groups.has(v)) groups.set(v, []);
      groups.get(v).push(it);
    }
    for (const [v, items] of groups) {
      const {trunk, canopy, isPine} = createGhibliTreeParts(kind, {variant: v});
      if (trunk) {
        const tm = new T.InstancedMesh(trunk, barkMat, items.length);
        tm.name = 'cozy-trunks-' + kind + (multi ? '-v' + v : '');
        tm.castShadow = true;
        tm.receiveShadow = true;
        items.forEach((it, i) => tm.setMatrixAt(i, it.m));
        tm.instanceMatrix.needsUpdate = true;
        root.add(tm);
      }
      const cim = new T.InstancedMesh(canopy, isPine ? pineMat : leafMat, items.length);
      cim.name = multi ? name + '-v' + v : name;
      cim.castShadow = kind !== 'bush';
      cim.receiveShadow = true;
      items.forEach((it, i) => { cim.setMatrixAt(i, it.m); cim.setColorAt(i, it.tone); });
      cim.instanceMatrix.needsUpdate = true;
      if (cim.instanceColor) cim.instanceColor.needsUpdate = true;
      root.add(cim);
    }
  }

  // ---- 2. FOREGROUND COZY KOI POND & PARK (Merged into ~6 Draw Calls Total!) ----
  const pondGroup = new T.Group();
  pondGroup.name = 'cozy-campus-koi-pond';
  pondGroup.position.set(POND.x, pondY, POND.z);
  root.add(pondGroup);

  const makePondShape = (rx, rz) => {
    const shape = new T.Shape();
    const steps = 72;
    for (let i = 0; i <= steps; i++) {
      const a = (i / steps) * Math.PI * 2;
      const pinch = pondPinch(a);
      const px = Math.cos(a) * rx * pinch;
      // Negate Shape Y so after rotateX(-PI/2), world Z = -py = +sin(a)*rz*pinch (EXACT 1:1 match with terrain & stone bank!)
      const py = -Math.sin(a) * rz * pinch;
      if (i === 0) shape.moveTo(px, py); else shape.lineTo(px, py);
    }
    return shape;
  };

  // Deep Authentic Japanese Koi Pond Water Surface: rich dark emerald-jade depth, retaining-wall & bridge-arch shadows,
  // glassy sky/cloud/foliage reflections, and high-contrast jewel-like Koi visibility (NO bright pool-blue or beach foam!)
  const waterGeo = new T.ShapeGeometry(makePondShape(POND.rx * 1.07, POND.rz * 1.07), 64);
  waterGeo.rotateX(-Math.PI / 2);
  const pondWaterMat = new T.MeshStandardMaterial({
    color: 0x0e3b32, emissive: 0x02120e, emissiveIntensity: 0.06, roughness: 0.03, metalness: 0.18, transparent: true, opacity: 0.90, depthWrite: false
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
      float pNoise(vec2 p){
        vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(pHash(i), pHash(i + vec2(1.0, 0.0)), f.x), mix(pHash(i + vec2(0.0, 1.0)), pHash(i + vec2(1.0, 1.0)), f.x), f.y);
      }
      float pFbm(vec2 p){
        float a = 0.52, v = 0.0; mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
        for(int i = 0; i < 4; i++){ v += a * pNoise(p); p = rot * p * 2.05 + vec2(5.1, 9.7); a *= 0.5; }
        return v;
      }\n` + shader.fragmentShader.replace(
      '#include <dithering_fragment>',
      `float ang = atan(vPondPos.z, vPondPos.x);
       float pinch = 1.0 - 0.14 * cos(2.0 * ang - 0.30) + 0.09 * sin(3.0 * ang + 0.4) - 0.04 * cos(5.0 * ang);
       float edgeDist = length(vec2(vPondPos.x / (13.8 * pinch), vPondPos.z / (7.8 * pinch)));
       float nSlow = pNoise(vPondPos.xz * 0.48 + vec2(uTime * 0.06, -uTime * 0.05));
       float r1 = sin(vPondPos.x * 1.9 + uTime * 1.05 + nSlow * 3.8);
       float r2 = cos(vPondPos.z * 2.1 - uTime * 0.92 + vPondPos.x * 0.7 + nSlow * 2.9);
       float wave = (r1 + r2) * 0.5;

       // Deep authentic Japanese Koi pond palette: dark jade-emerald abyss -> lush mossy teal-green -> shaded stone rim!
       vec3 deepJade  = vec3(0.018, 0.115, 0.095);
       vec3 midJade   = vec3(0.042, 0.215, 0.175);
       vec3 edgeJade  = vec3(0.068, 0.260, 0.200);
       vec3 waterBase = mix(deepJade, midJade, smoothstep(0.28, 0.82, edgeDist));
       waterBase      = mix(waterBase, edgeJade, smoothstep(0.74, 0.94, edgeDist) * 0.55);

       // Deep natural shadow cast by the 75cm tall 3D stone retaining wall around 360° & under the arched wooden bridge!
       float bankAO = 1.0 - smoothstep(0.84, 0.995, edgeDist) * 0.62;
       float brLx = vPondPos.x * 0.9759 - vPondPos.z * 0.2182;
       float brLz = vPondPos.x * 0.2182 + vPondPos.z * 0.9759;
       float bridgeShadow = (1.0 - smoothstep(0.95, 2.35, abs(brLx))) * (1.0 - smoothstep(6.2, 8.0, abs(brLz)));
       float underBridgeAO = 1.0 - bridgeShadow * 0.65;

       // Calm mirror-glass reflection of sky, soft white clouds, and overhanging garden trees (real Koi garden look!)
       vec3 vDirW = normalize(cameraPosition - vPondWPos);
       vec3 wNorm = normalize(vec3(r1 * 0.028 + (nSlow - 0.5) * 0.032, 1.0, r2 * 0.028));
       vec3 rDir = reflect(-vDirW, wNorm);
       float fres = pow(max(0.0001, 1.0 - clamp(dot(wNorm, vDirW), 0.0, 1.0)), 2.2);
       vec2 cUV = rDir.xz / (max(0.18, abs(rDir.y)) + 0.34) * 0.72 + vec2(uTime * 0.006, wave * 0.018);
       float cFbm = pFbm(cUV);
       float cloudMask = smoothstep(0.49, 0.66, cFbm);
       vec3 reflSky = mix(vec3(0.20, 0.52, 0.78), vec3(0.92, 0.96, 0.99), cloudMask * 0.86);
       // Lush dark-emerald overhanging canopy reflection along the banked perimeter
       float treeRefl = smoothstep(0.45, 0.92, edgeDist) * smoothstep(0.32, 0.68, pFbm(vPondPos.xz * 0.26 + vec2(wave * 0.10, 2.1)));
       reflSky = mix(reflSky, vec3(0.08, 0.26, 0.15), treeRefl * 0.72);
       reflSky *= (1.0 - bridgeShadow * 0.55);

       // Subtle calm ripple specular glints (no artificial cyan stripes or beach foam!)
       float glint = pow(clamp(0.5 + 0.5 * sin(vPondPos.x * 2.6 - vPondPos.z * 2.1 + uTime * 1.1 + nSlow * 4.5), 0.0, 1.0), 10.0);
       glint *= (1.0 - bridgeShadow) * (1.0 - smoothstep(0.86, 0.98, edgeDist));

       float reflAmt = clamp(0.14 + fres * 0.56, 0.0, 0.68) * (0.55 + 0.45 * bankAO);
       gl_FragColor.rgb = mix(waterBase * bankAO * underBridgeAO, reflSky, reflAmt);
       gl_FragColor.rgb += vec3(0.65, 0.88, 0.82) * glint * 0.14;
       // Semi-translucent deep jade so orange/white/gold Koi glow vividly right underneath!
       gl_FragColor.a = clamp(mix(0.82, 0.74, smoothstep(0.55, 0.96, edgeDist)), 0.0, 0.92);
       #include <dithering_fragment>`
    );
  };
  const pondWater = new T.Mesh(waterGeo, pondWaterMat);
  pondWater.position.y = 0.0;
  pondWater.renderOrder = 2;
  pondWater.receiveShadow = true;
  pondGroup.add(pondWater);

  // Continuous 360° Two-Tier Stacked Natural Stone Retaining Wall (168 interlocking smooth organic boulders in 1 draw call!)
  // Tier 1: submerged-to-waterline rock foundation; Tier 2: upper garden coping boulders rising 72-92cm above water!
  const rawStoneGeo = new T.IcosahedronGeometry(0.52, 3);
  const stoneGeo = mergeVertices(rawStoneGeo);
  rawStoneGeo.dispose();
  {
    const sp = stoneGeo.attributes.position;
    for (let i = 0; i < sp.count; i++) {
      const vx = sp.getX(i), vy = sp.getY(i), vz = sp.getZ(i);
      const n = 1.0
        + 0.16 * Math.sin(vx * 4.8 + vz * 3.5)
        + 0.11 * Math.cos(vy * 5.8 - vx * 4.2)
        + 0.07 * Math.sin(vz * 7.2 + vy * 3.9);
      // Slightly flatter top & bottom like real stacked landscape retaining boulders
      const flatY = vy > 0.25 ? 0.78 : (vy < -0.2 ? 0.68 : 1.0);
      sp.setXYZ(i, vx * n, vy * n * flatY, vz * n);
    }
    stoneGeo.computeVertexNormals();
  }
  const stoneMat = new T.MeshStandardMaterial({color: 0xffffff, roughness: 0.88, metalness: 0.03});
  const stonePalette = [0x78756d, 0x64655f, 0x8b8579, 0x595d56, 0x999081, 0x6d7265].map(c => new T.Color(c));
  const pondStoneMatrices = [], pondStoneCols = [];
  const pushBoulder = (x, y, z, sx, sy, sz, rx, ry, rz, colIdx) => {
    dummy.position.set(x, y, z);
    dummy.rotation.set(rx, ry, rz);
    dummy.scale.set(sx, sy, sz);
    dummy.updateMatrix();
    pondStoneMatrices.push(dummy.matrix.clone());
    pondStoneCols.push(stonePalette[colIdx % stonePalette.length]);
  };
  const COS_BR = Math.cos(0.22), SIN_BR = Math.sin(0.22);
  // Tier 1: 92 interlocking submerged-to-waterline retaining wall boulders around full 360° perimeter
  for (let i = 0; i < 92; i++) {
    const a = (i / 92) * Math.PI * 2 + (hash(i * 11 + 1) - 0.5) * 0.025;
    const pinch = pondPinch(a);
    const rr = 0.945 + (hash(i * 13 + 3) - 0.5) * 0.04;
    const bx = Math.cos(a) * POND.rx * pinch * rr;
    const bz = Math.sin(a) * POND.rz * pinch * rr;
    const sx = 1.15 + hash(i * 17) * 0.75;
    const sy = 0.72 + hash(i * 19) * 0.45;
    const sz = 1.05 + hash(i * 23) * 0.65;
    // Seated half-submerged so rock face plunges deep into the dark emerald water & rises up the embankment
    pushBoulder(bx, 0.14 + (hash(i * 29) - 0.5) * 0.16, bz, sx, sy, sz,
      (hash(i * 31) - 0.5) * 0.18, a + (hash(i * 37) - 0.5) * 0.6, (hash(i * 41) - 0.5) * 0.18, i);
  }
  // Tier 2: 76 upper coping boulders & flat garden edge rocks framing the grass rim (72-95cm above water!)
  for (let i = 0; i < 76; i++) {
    const a = (i / 76) * Math.PI * 2 + (hash(i * 43 + 7) - 0.5) * 0.03;
    const pinch = pondPinch(a);
    const bx = Math.cos(a) * POND.rx * pinch * (1.02 + hash(i * 47) * 0.05);
    const bz = Math.sin(a) * POND.rz * pinch * (1.02 + hash(i * 47) * 0.05);
    // Keep bridge landing mouth flat & clear for the wooden bridge deck!
    const bLx = bx * COS_BR - bz * SIN_BR;
    if (Math.abs(bLx) < 1.55) continue;
    const heroRock = (i % 7 === 0);
    const sx = (heroRock ? 1.55 : 1.05) + hash(i * 53) * 0.68;
    const sy = (heroRock ? 0.85 : 0.48) + hash(i * 59) * 0.34;
    const sz = (heroRock ? 1.35 : 0.92) + hash(i * 61) * 0.58;
    // Upper stone top sits cleanly at garden lawn rim (+0.72m) with occasional taller accent boulders (+0.95m)
    pushBoulder(bx, 0.58 + (heroRock ? 0.16 : 0.0) + (hash(i * 67) - 0.5) * 0.12, bz, sx, sy, sz,
      (hash(i * 71) - 0.5) * 0.16, a + Math.PI * 0.5 + (hash(i * 73) - 0.5) * 0.5, (hash(i * 79) - 0.5) * 0.16, i + 2);
  }
  // Decorative flat stepping stones leading smoothly to both ends of the wooden bridge
  for (const side of [-1, 1]) {
    for (let s = 0; s < 3; s++) {
      const dist = 8.4 + s * 1.18;
      const lx = (s % 2 === 0 ? 0.18 : -0.18) * side;
      const lz = side * dist;
      const wx = lx * COS_BR + lz * SIN_BR;
      const wz = -lx * SIN_BR + lz * COS_BR;
      const wy = terrain.height(POND.x + wx, POND.z + wz) - pondY;
      pushBoulder(wx, wy + 0.03, wz, 0.88, 0.16, 0.66, 0, 0.22 + (s - 1) * 0.15, 0, s + 1);
    }
  }
  const pondStones = new T.InstancedMesh(stoneGeo, stoneMat, pondStoneMatrices.length);
  pondStones.name = 'cozy-pond-stone-embankment';
  for (let i = 0; i < pondStoneMatrices.length; i++) {
    pondStones.setMatrixAt(i, pondStoneMatrices[i]);
    pondStones.setColorAt(i, pondStoneCols[i]);
  }
  pondStones.castShadow = true;
  pondStones.receiveShadow = true;
  pondStones.instanceMatrix.needsUpdate = true;
  if (pondStones.instanceColor) pondStones.instanceColor.needsUpdate = true;
  pondGroup.add(pondStones);

  // Graceful slender arching lakeside sedge & reed tufts tucked into rock crevices along the stone bank
  const reedParts = [];
  const makeArchBlade = (h, lean, rotY, offR, hex) => {
    const segs = 4;
    const pts = [];
    for (let s = 0; s <= segs; s++) {
      const t = s / segs;
      pts.push(new T.Vector3(Math.pow(t, 1.8) * lean, t * h, 0));
    }
    const g = new T.TubeGeometry(new T.CatmullRomCurve3(pts), 5, 0.011, 4, false);
    const pos = g.attributes.position;
    for (let k = 0; k < pos.count; k++) {
      const py = pos.getY(k);
      const t = Math.max(0, Math.min(1, py / h));
      const taper = 1.0 - t * 0.72;
      const cx = Math.pow(t, 1.8) * lean;
      pos.setX(k, cx + (pos.getX(k) - cx) * taper);
      pos.setZ(k, pos.getZ(k) * taper);
    }
    g.rotateY(rotY);
    g.translate(Math.cos(rotY) * offR, 0, Math.sin(rotY) * offR);
    return colorPart(g, hex);
  };
  for (let b = 0; b < 8; b++) {
    const ra = (b / 8) * Math.PI * 2 + 0.25;
    const rh = 0.65 + (b % 3) * 0.22;
    const lean = 0.22 + (b % 3) * 0.14;
    reedParts.push(makeArchBlade(rh, lean, ra, 0.07 + (b % 2) * 0.06, b % 2 ? 0x3e6c2a : 0x578936));
    if (b === 1 || b === 5) {
      const cat = new T.CapsuleGeometry(0.020, 0.14, 4, 7);
      const tipX = Math.cos(ra) * (0.07 + (b % 2) * 0.06 + lean * 0.62);
      const tipZ = Math.sin(ra) * (0.07 + (b % 2) * 0.06 + lean * 0.62);
      cat.translate(tipX, rh * 0.78, tipZ);
      reedParts.push(colorPart(cat, 0x5c361c));
    }
  }
  const reedGeo = mergeGeometries(reedParts, false);
  reedParts.forEach(p => p.dispose());
  const reedMat = new T.MeshStandardMaterial({vertexColors: true, roughness: 0.82});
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
       float bend = position.y * position.y * 0.11;
       transformed.x += sin(uTime * 1.75 + ph) * bend;
       transformed.z += cos(uTime * 1.35 + ph * 1.2) * bend * 0.7;`
    );
  };
  const pondReeds = new T.InstancedMesh(reedGeo, reedMat, 36);
  pondReeds.name = 'cozy-pond-reeds';
  const reedClusterAngles = [0.06, 0.48, 0.88, 2.24, 2.76, 3.18, 3.70, 4.18, 5.44, 5.96];
  let reedIdx = 0;
  for (let c = 0; c < reedClusterAngles.length && reedIdx < 36; c++) {
    const clusterN = 3 + (c % 2);
    for (let k = 0; k < clusterN && reedIdx < 36; k++) {
      const a = reedClusterAngles[c] + (k - 1.2) * 0.075 + (hash(c * 31 + k * 7) - 0.5) * 0.05;
      const pinch = pondPinch(a);
      const rx = Math.cos(a) * POND.rx * pinch * (1.01 + hash(c * 43 + k * 11) * 0.07);
      const rz = Math.sin(a) * POND.rz * pinch * (1.01 + hash(c * 43 + k * 11) * 0.07);
      const bLx = rx * COS_BR - rz * SIN_BR;
      if (Math.abs(bLx) < 2.2) continue;
      const sc = 0.72 + hash(c * 47 + k * 13) * 0.48;
      dummy.position.set(rx, 0.48 + (hash(c * 59 + k) - 0.5) * 0.18, rz);
      dummy.rotation.set(0, hash(c * 53 + k * 17) * Math.PI * 2, 0);
      dummy.scale.set(sc * 0.92, sc, sc * 0.92);
      dummy.updateMatrix();
      pondReeds.setMatrixAt(reedIdx++, dummy.matrix);
    }
  }
  pondReeds.count = reedIdx;
  pondReeds.castShadow = false;
  pondReeds.receiveShadow = true;
  pondReeds.instanceMatrix.needsUpdate = true;
  pondGroup.add(pondReeds);

  // Merge ALL static pond props (authentic Japanese arched wooden bridge with thick curved under-beams & stone abutments,
  // benches, smooth turned Japanese stone lanterns, sculpted lily pads & 11-petal lotus!)
  const pondPropParts = [];
  const bridgeRot = new T.Matrix4().makeRotationY(0.22);
  const BRIDGE_LEN = 15.6;
  const BRIDGE_BASE_Y = 0.72; // Matches garden lawn rim (72cm above sunken water surface -> deep airy arch over water!)
  const BRIDGE_ARCH_H = 1.24;
  const bridgeY = (u) => BRIDGE_BASE_Y + Math.cos(u * Math.PI) * BRIDGE_ARCH_H;
  const plankCount = 23;
  for (let i = 0; i < plankCount; i++) {
    const u = i / (plankCount - 1) - 0.5;
    const bz = u * BRIDGE_LEN;
    const archY = bridgeY(u);
    const pitch = Math.sin(u * Math.PI) * 0.25;
    const plank = new T.BoxGeometry(2.26, 0.14, 0.62);
    plank.rotateX(pitch); plank.translate(0, archY, bz); plank.applyMatrix4(bridgeRot);
    pondPropParts.push(colorPart(plank, i % 2 ? 0x9e5e36 : 0x8f542f));
    if (i % 4 === 0 || i === plankCount - 1) {
      for (const side of [-1, 1]) {
        const post = new T.CylinderGeometry(0.082, 0.095, 1.02, 12);
        post.translate(side * 1.04, archY + 0.48, bz); post.applyMatrix4(bridgeRot);
        pondPropParts.push(colorPart(post, 0x6f3b1e));
        const cap = new T.SphereGeometry(0.115, 12, 10);
        cap.translate(side * 1.04, archY + 1.02, bz); cap.applyMatrix4(bridgeRot);
        pondPropParts.push(colorPart(cap, 0xd9a85b));
      }
    } else if (i % 2 === 0) {
      // Vertical timber balusters between main posts (just like real Japanese garden bridges!)
      for (const side of [-1, 1]) {
        const bal = new T.CylinderGeometry(0.036, 0.040, 0.82, 8);
        bal.translate(side * 1.04, archY + 0.40, bz); bal.applyMatrix4(bridgeRot);
        pondPropParts.push(colorPart(bal, 0x7e4626));
      }
    }
  }
  // Thick curved timber side-arch stringer beams underneath the deck + solid arched soffit + curved rails!
  for (const side of [-1, 1]) {
    const railPts = [], midPts = [], beamPts = [];
    for (let i = 0; i <= 24; i++) {
      const u = i / 24 - 0.5;
      const ay = bridgeY(u);
      const bz = u * BRIDGE_LEN;
      railPts.push(new T.Vector3(side * 1.04, ay + 0.86, bz));
      midPts.push(new T.Vector3(side * 1.04, ay + 0.44, bz));
      beamPts.push(new T.Vector3(side * 0.96, ay - 0.24, bz));
    }
    const rail = new T.TubeGeometry(new T.CatmullRomCurve3(railPts), 28, 0.068, 10, false);
    rail.applyMatrix4(bridgeRot);
    pondPropParts.push(colorPart(rail, 0x6f3b1e));
    const midRail = new T.TubeGeometry(new T.CatmullRomCurve3(midPts), 28, 0.036, 8, false);
    midRail.applyMatrix4(bridgeRot);
    pondPropParts.push(colorPart(midRail, 0x864c29));
    // Heavy curved timber arch beam visibly supporting the bridge from the side!
    const archBeam = new T.TubeGeometry(new T.CatmullRomCurve3(beamPts), 28, 0.18, 10, false);
    archBeam.applyMatrix4(bridgeRot);
    pondPropParts.push(colorPart(archBeam, 0x5c3018));
  }
  // Carved flat stone bridge abutment blocks anchoring both ends cleanly into the stacked stone embankment
  for (const side of [-1, 1]) {
    const abut = new T.BoxGeometry(2.85, 1.08, 1.35);
    abut.translate(0, 0.24, side * (BRIDGE_LEN * 0.5 + 0.35));
    abut.applyMatrix4(bridgeRot);
    pondPropParts.push(colorPart(abut, 0x8a8478));
  }

  // Smooth sculpted lily pads & multi-petal lotus blooms (NO low-poly pink Icosahedron blobs!)
  [
    [-7.8, -2.6, 0.66], [-6.4, -3.4, 0.52], [-8.6, 1.4, 0.58], [-5.8, 3.1, 0.54], [-4.2, 3.6, 0.44],
    [6.4, -3.0, 0.64], [8.0, -1.8, 0.54], [8.8, 1.5, 0.60], [6.6, 2.9, 0.48], [4.6, -3.8, 0.46],
    [-10.2, -0.5, 0.50], [9.8, -0.3, 0.48], [-9.4, 2.8, 0.44], [9.2, -3.2, 0.45]
  ].forEach(([lx, lz, lr], idx) => {
    const pad = new T.CylinderGeometry(lr, lr * 0.96, 0.03, 18, 1, false, 0.22, Math.PI * 1.88);
    pad.rotateY(idx * 1.4); pad.translate(lx, 0.014, lz);
    pondPropParts.push(colorPart(pad, idx % 2 ? 0x3b8438 : 0x4d9944));
    if (idx % 2 === 0) {
      // Sculpted 2-tier 11-petal open water-lily blossom + warm golden stamen center!
      const core = new T.SphereGeometry(0.065, 10, 8);
      core.scale(1.1, 0.65, 1.1); core.translate(lx, 0.065, lz);
      pondPropParts.push(colorPart(core, 0xf8d24c));
      for (let tier = 0; tier < 2; tier++) {
        const count = tier === 0 ? 6 : 5;
        const tilt = tier === 0 ? 0.95 : 0.48;
        const len = tier === 0 ? 0.21 : 0.16;
        const pCol = tier === 0 ? 0xf7b6d0 : 0xfde0ec;
        for (let p = 0; p < count; p++) {
          const pa = (p / count) * Math.PI * 2 + tier * 0.5 + idx;
          const petal = new T.SphereGeometry(0.08, 8, 6);
          petal.scale(0.62, len / 0.08 * 0.52, 0.26);
          petal.translate(0, len * 0.42, 0);
          petal.rotateZ(tilt);
          petal.rotateY(pa);
          petal.translate(lx, 0.03, lz);
          pondPropParts.push(colorPart(petal, pCol));
        }
      }
    }
  });

  // Two refined smooth Japanese stone lanterns seated cleanly at full garden lawn height beside each bridge abutment!
  const lanternGlowMat = new T.MeshStandardMaterial({color: 0xfff5d6, emissive: 0xffd073, emissiveIntensity: 1.5, roughness: 0.3});
  lanternGlowMat.userData.nightLamp = true;
  [[-2.55, -9.35], [2.55, 9.35]].forEach(([blx, blz]) => {
    const lx = blx * COS_BR + blz * SIN_BR;
    const lz = -blx * SIN_BR + blz * COS_BR;
    // Always seat full plinth cleanly at level garden lawn height (pondRimY = pondY + 0.72), NEVER sinking into pond pit!
    const ly = Math.max(0.72, terrain.height(POND.x + lx, POND.z + lz) - pondY);
    const plinth = new T.CylinderGeometry(0.38, 0.46, 0.20, 16); plinth.translate(lx, ly + 0.10, lz);
    const stem = new T.CylinderGeometry(0.18, 0.24, 0.72, 16); stem.translate(lx, ly + 0.56, lz);
    const tray = new T.CylinderGeometry(0.40, 0.26, 0.14, 16); tray.translate(lx, ly + 0.96, lz);
    const eaves = new T.ConeGeometry(0.62, 0.26, 16); eaves.translate(lx, ly + 1.54, lz);
    const finial = new T.SphereGeometry(0.085, 12, 8); finial.translate(lx, ly + 1.70, lz);
    pondPropParts.push(
      colorPart(plinth, 0xbab4a6), colorPart(stem, 0xc8c2b5), colorPart(tray, 0xbab4a6),
      colorPart(eaves, 0xbdb7a8), colorPart(finial, 0xc8c2b5)
    );
    const lamp = new T.Mesh(new T.CylinderGeometry(0.22, 0.22, 0.42, 12), lanternGlowMat);
    lamp.position.set(lx, ly + 1.24, lz);
    pondGroup.add(lamp);
  });

  // Two warm wooden park benches grounded cleanly on the wider lakeside lawn
  [[-11.2, -9.2, 0.24], [11.6, -8.8, -0.26]].forEach(([bx, bz, rot]) => {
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
  const pondPropsMesh = new T.Mesh(mergedPondProps, new T.MeshStandardMaterial({vertexColors: true, roughness: 0.78, flatShading: false}));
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

  // ---- 5. SMOOTH RIVER PEBBLES (South River, 1 InstancedMesh Draw Call + Wet Waterline Shader) ----
  const pebbleGeo = new T.DodecahedronGeometry(0.45, 1);
  const pebbleMat = new T.MeshStandardMaterial({color: 0xffffff, roughness: 0.86, metalness: 0.04, flatShading: true});
  pebbleMat.onBeforeCompile = (shader) => {
    shader.vertexShader = 'varying vec3 vPebWPos;\n' + shader.vertexShader.replace(
      '#include <worldpos_vertex>',
      `#include <worldpos_vertex>
       {
         vec4 pwp = vec4(transformed, 1.0);
         #ifdef USE_INSTANCING
           pwp = instanceMatrix * pwp;
         #endif
         vPebWPos = (modelMatrix * pwp).xyz;
       }`
    );
    shader.fragmentShader = 'varying vec3 vPebWPos;\n' + shader.fragmentShader
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
         {
           float wetPeb = 1.0 - smoothstep(${(SEA_LEVEL + 0.02).toFixed(2)}, ${(SEA_LEVEL + 0.36).toFixed(2)}, vPebWPos.y);
           diffuseColor.rgb *= mix(1.0, 0.56, wetPeb);
         }`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
         {
           float wetPebR = 1.0 - smoothstep(${(SEA_LEVEL + 0.02).toFixed(2)}, ${(SEA_LEVEL + 0.34).toFixed(2)}, vPebWPos.y);
           roughnessFactor = mix(roughnessFactor, 0.22, wetPebR);
         }`
      );
  };
  pebbleMat.customProgramCacheKey = () => 'anphim-wet-river-pebbles-v1';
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

  const pondKoiCount = 18;
  const riverKoiCount = 20;
  const totalKoi = pondKoiCount + riverKoiCount;
  const koiGeo = buildSculptedKoiGeo();
  const koiMat = new T.MeshStandardMaterial({
    vertexColors: true,
    color: 0xffffff,
    emissive: 0x3b1806,
    emissiveIntensity: 0.28,
    roughness: 0.22,
    metalness: 0.06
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
  // Vivid Japanese Koi varieties (Kohaku orange-red/white, Yamabuki bright gold, Sanke calico) popping against deep emerald water!
  const koiColors = [0xffffff, 0xffd266, 0xfff8ee, 0xffb36b, 0xffe8a6].map(c => new T.Color(c));
  const pondKoiData = [];
  for (let i = 0; i < pondKoiCount; i++) {
    pondKoiData.push({
      phase: (i / pondKoiCount) * Math.PI * 2,
      speed: 0.16 + hash(i * 11 + 5) * 0.15,
      rx: 2.8 + hash(i * 13 + 7) * 6.0,
      rz: 1.6 + hash(i * 17 + 3) * 2.9,
      depth: 0.05 + hash(i * 23 + 9) * 0.12,
      fig8: i % 2 === 0,
      scale: 1.05 + hash(i * 31 + 2) * 0.45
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

  // ---- 8. ORGANIC TREE-BASE WORN EARTH & CONTACT AO DISCS (1 InstancedMesh Draw Call Total!) ----
  let treeGroundMesh = null;
  function createTreeBaseGroundTexture() {
    if (typeof document === 'undefined') return null;
    const size = 256;
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const ctx = c.getContext('2d');
    const img = ctx.createImageData(size, size);
    const d = img.data;
    const half = size * 0.5;
    const h2 = (x, y) => {
      const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
      return s - Math.floor(s);
    };
    const vNoise = (x, y) => {
      const ix = Math.floor(x), iy = Math.floor(y);
      const fx = x - ix, fy = y - iy;
      const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
      const a = h2(ix, iy), b = h2(ix + 1, iy), e = h2(ix, iy + 1), f = h2(ix + 1, iy + 1);
      return a + (b - a) * ux + (e - a) * uy + (a - b - e + f) * ux * uy;
    };
    for (let py = 0; py < size; py++) {
      for (let px = 0; px < size; px++) {
        const nx = (px - half) / half;
        const ny = (py - half) / half;
        const ang = Math.atan2(ny, nx);
        const rawR = Math.hypot(nx, ny);
        // Irregular organic soil/leaf-litter silhouette (never a geometric circle!)
        const lobe = 1.0 + 0.13 * Math.sin(ang * 3 + 0.7) + 0.09 * Math.cos(ang * 5 - 1.1) + 0.05 * Math.sin(ang * 7 + 2.2);
        const nBroad = vNoise(px * 0.055 + 3.1, py * 0.055 - 1.7);
        const nFine = vNoise(px * 0.24 - 4.3, py * 0.24 + 8.9);
        const nSpec = h2(px * 0.7, py * 0.7);
        const r = rawR / lobe + (nBroad - 0.5) * 0.14;
        if (r >= 1.0) continue;
        // Core Contact AO shadow right around trunk root flare -> warm soil & dry leaf litter skirt -> smooth edge feather
        const coreAO = Math.max(0, 1.0 - r / 0.42);
        const midSoil = Math.max(0, 1.0 - Math.max(0, r - 0.16) / 0.84);
        const fade = Math.pow(midSoil, 1.55);
        // Humus dark brown core transitioning to warm weathered ochre-brown leaf litter
        let R = 98 + (nFine - 0.5) * 34 + (nSpec > 0.86 ? 26 : 0);
        let G = 76 + (nFine - 0.5) * 26 + (nSpec > 0.86 ? 18 : 0);
        let B = 48 + (nFine - 0.5) * 18 + (nSpec > 0.86 ? 8 : 0);
        const dark = 1.0 - coreAO * coreAO * 0.62;
        R *= dark; G *= dark; B *= dark;
        const alpha = Math.min(1, (fade * 0.64 + coreAO * coreAO * 0.46) * (0.82 + nFine * 0.30));
        const idx = (py * size + px) * 4;
        d[idx] = Math.max(0, Math.min(255, Math.round(R)));
        d[idx + 1] = Math.max(0, Math.min(255, Math.round(G)));
        d[idx + 2] = Math.max(0, Math.min(255, Math.round(B)));
        d[idx + 3] = Math.max(0, Math.min(255, Math.round(alpha * 255)));
      }
    }
    ctx.putImageData(img, 0, 0);
    const tex = new T.CanvasTexture(c);
    tex.colorSpace = T.SRGBColorSpace;
    tex.anisotropy = 4;
    tex.needsUpdate = true;
    return tex;
  }

  function mountTreeGroundRings(campusGreenery = null) {
    if (treeGroundMesh) {
      root.remove(treeGroundMesh);
      treeGroundMesh.geometry.dispose();
      treeGroundMesh.material.dispose();
      treeGroundMesh = null;
    }
    const tex = createTreeBaseGroundTexture();
    if (!tex) return;

    const entries = [];
    const seen = new Set();
    const m4 = new T.Matrix4(), posV = new T.Vector3(), sclV = new T.Vector3(), quatV = new T.Quaternion();
    const upV = new T.Vector3(0, 1, 0), normV = new T.Vector3(), yawQ = new T.Quaternion(), tiltQ = new T.Quaternion();

    const tryAdd = (x, z, radius) => {
      const k = Math.round(x * 1.5) + ',' + Math.round(z * 1.5);
      if (seen.has(k)) return;
      const y = terrain.height(x, z);
      if (!Number.isFinite(y) || y < SEA_LEVEL + 0.55) return;
      if (insidePond(x, z, 1.3)) return;
      if (!clearOfCirculation(x, z, 0.72) || nearAccessRoad(x, z, 0.6) || nearBridge(x, z)) return;
      seen.add(k);
      entries.push({x, y, z, r: radius});
    };

    const collectList = (list, baseRadius) => {
      for (const entry of list) {
        const m = entry.m || entry;
        m.decompose(posV, quatV, sclV);
        const s = Math.max(sclV.x, sclV.z);
        if (s < 0.05) continue;
        tryAdd(posV.x, posV.z, baseRadius * T.MathUtils.clamp(s, 0.65, 1.55));
      }
    };
    collectList(lushTransforms, 3.0);
    collectList(willowTransforms, 3.1);
    collectList(blossomTransforms, 2.9);
    collectList(goldenTransforms, 2.9);
    collectList(pineTransforms, 2.6);
    collectList(campusBushTransforms, 1.45);

    if (campusGreenery) {
      const groups = [campusGreenery.canopy, campusGreenery.shrubs].filter(Boolean);
      for (const g of groups) {
        g.updateMatrixWorld(true);
        g.traverse(obj => {
          if (!obj.isInstancedMesh || !obj.visible) return;
          if (!obj.name.startsWith('greenery:')) return;
          if (obj.name.includes('planter') || obj.name.includes('lamp') || obj.name.includes('gate') || obj.name.includes('foliage')) return;
          const isShrub = g === campusGreenery.shrubs || obj.name.includes('bush') || obj.name.includes('flower') || obj.name.includes('hedge');
          const baseR = isShrub ? 1.35 : 2.85;
          for (let i = 0; i < obj.count; i++) {
            obj.getMatrixAt(i, m4);
            m4.decompose(posV, quatV, sclV);
            const s = Math.max(sclV.x, sclV.z);
            if (s < 0.05) continue;
            posV.applyMatrix4(obj.matrixWorld);
            tryAdd(posV.x, posV.z, baseR * T.MathUtils.clamp(s, 0.65, 1.45));
          }
        });
      }
    }

    if (!entries.length) return;
    const discGeo = new T.PlaneGeometry(1, 1);
    discGeo.rotateX(-Math.PI / 2);
    const discMat = new T.MeshStandardMaterial({
      map: tex,
      transparent: true,
      depthWrite: false,
      roughness: 0.96,
      metalness: 0.0,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2
    });
    const inst = new T.InstancedMesh(discGeo, discMat, entries.length);
    inst.name = 'cozy-tree-ground-ao';
    inst.castShadow = false;
    inst.receiveShadow = true;
    inst.renderOrder = 1;
    inst.raycast = () => {};

    const eps = 0.65;
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      const hL = terrain.height(e.x - eps, e.z);
      const hR = terrain.height(e.x + eps, e.z);
      const hB = terrain.height(e.x, e.z - eps);
      const hF = terrain.height(e.x, e.z + eps);
      normV.set(hL - hR, 2 * eps, hB - hF).normalize();
      tiltQ.setFromUnitVectors(upV, normV);
      yawQ.setFromAxisAngle(upV, hash(i * 37 + 11) * Math.PI * 2);
      tiltQ.multiply(yawQ);
      dummy.position.set(e.x + normV.x * 0.042, e.y + normV.y * 0.042, e.z + normV.z * 0.042);
      dummy.quaternion.copy(tiltQ);
      dummy.scale.set(e.r, 1, e.r);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
    }
    inst.instanceMatrix.needsUpdate = true;
    root.add(inst);
    treeGroundMesh = inst;
  }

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
      // Swim gracefully beneath the translucent Sunwind lake surface at varied natural depths
      dummy.position.set(POND.x + lx, pondY - (k.depth || 0.18) + Math.sin(t * 1.6 + k.phase) * 0.04, POND.z + lz);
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

  return {group: root, tick, mountTreeGroundRings};
}
