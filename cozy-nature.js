import * as T from 'three';
import {mergeGeometries} from './vendor/BufferGeometryUtils.js';
import {SEA_LEVEL} from './world-landscape.js';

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
  const accessSegs = (L.expansion?.clientDistricts?.accessRoads || []).flatMap(r => {
    const pts = r.points || [];
    const half = (r.width || 6) / 2 + 3.2;
    const segs = [];
    for (let i = 0; i < pts.length - 1; i++) {
      segs.push({ax: pts[i][0], az: pts[i][1], bx: pts[i + 1][0], bz: pts[i + 1][1], half});
    }
    return segs;
  });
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
    const dx = s.bx - s.ax, dz = s.bz - s.az;
    const len2 = dx * dx + dz * dz || 1;
    const t = Math.max(0, Math.min(1, ((x - s.ax) * dx + (z - s.az) * dz) / len2));
    return Math.hypot(x - s.ax - t * dx, z - s.az - t * dz);
  };
  const nearAccessRoad = (x, z, pad = 0) => accessSegs.some(s => distSeg(x, z, s) < s.half + pad);
  const nearBridge = (x, z) => bridges.some(b => x >= b.x0 && x <= b.x1 && z >= b.z0 && z <= b.z1);
  const clearOfRects = (x, z, rects, pad = 0) =>
    rects.every(p => Math.abs(x - p.x) > p.hx + pad || Math.abs(z - p.z) > p.hz + pad);
  const clearOfBuildings = (x, z, pad = 0) =>
    clearOfRects(x, z, pads, pad) && clearOfRects(x, z, courts, pad * 0.5) && clearOfRects(x, z, stairs, pad * 0.5);
  const clearOfCirculation = (x, z, r = 0.9) => !circulation || circulation.clear(x, z, r);

  // Foreground Koi Pond location: open south-front meadow visible in default overview
  const POND = {x: 8, z: 57, rx: 9.2, rz: 5.4};
  const insidePond = (x, z, pad = 0.8) => {
    const dx = (x - POND.x) / (POND.rx + pad);
    const dz = (z - POND.z) / (POND.rz + pad);
    return dx * dx + dz * dz < 1.0;
  };
  const pondY = terrain.height(POND.x, POND.z);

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
    const trunk = new T.CylinderGeometry(0.18, 0.32, 2.5, 7);
    trunk.rotateZ(0.08); trunk.translate(0, 1.25, 0);
    parts.push(colorPart(trunk, 0x6c4c36));

    const b1 = new T.CylinderGeometry(0.09, 0.16, 1.65, 6);
    b1.rotateZ(-0.58); b1.translate(0.46, 2.5, 0.15);
    parts.push(colorPart(b1, 0x6c4c36));

    const b2 = new T.CylinderGeometry(0.08, 0.15, 1.5, 6);
    b2.rotateZ(0.52); b2.translate(-0.44, 2.4, -0.18);
    parts.push(colorPart(b2, 0x6c4c36));

    const palette = type === 'willow' ? [0x5da550, 0x74bc61, 0x4c8d43] : [0x6bb84f, 0x82c75c, 0x549e43];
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
  const heroTreeMat = new T.MeshStandardMaterial({vertexColors: true, roughness: 0.86, flatShading: true});
  const lushTransforms = [], willowTransforms = [];

  function queueCozyTree(x, z, type = 'lush', sc = 1.0, yaw = 0, force = false) {
    const y = terrain.height(x, z);
    if (!force && (y < SEA_LEVEL + 0.18 || nearBridge(x, z) || nearAccessRoad(x, z, 1.4) || !clearOfBuildings(x, z, 1.5) || !clearOfCirculation(x, z, 1.8))) return;
    dummy.position.set(x, y - 0.06, z);
    dummy.rotation.set(0, yaw, 0);
    dummy.scale.setScalar(sc);
    dummy.updateMatrix();
    (type === 'willow' ? willowTransforms : lushTransforms).push(dummy.matrix.clone());
  }

  // Hero lush green & weeping willow trees framing the outer rim of the Koi Pond
  queueCozyTree(POND.x - 12.2, POND.z - 1.4, 'lush', 1.32, 0.6, true);
  queueCozyTree(POND.x + 12.0, POND.z - 2.2, 'willow', 1.26, 2.2, true);
  queueCozyTree(POND.x + 10.6, POND.z + 6.4, 'willow', 1.28, 1.4, true);
  queueCozyTree(POND.x - 10.2, POND.z + 6.4, 'lush', 1.20, 3.8, true);

  // Scenic riverside lush trees & weeping willows along the south river
  const riverTreeXs = [-118, -94, -74, -46, -24, -4, 18, 42, 66, 92, 114];
  riverTreeXs.forEach((tx, idx) => {
    const side = idx % 2 === 0 ? -1 : 1;
    const rz = terrain.riverZ(tx), rr = terrain.riverR(tx);
    queueCozyTree(tx, rz + side * (rr + 2.4), idx % 2 === 0 ? 'willow' : 'lush', 1.05 + (idx % 3) * 0.18, idx * 1.3);
  });

  for (const [name, geo, list] of [['cozy-hero-lush-trees', lushTreeGeo, lushTransforms], ['cozy-hero-willow-trees', willowTreeGeo, willowTransforms]]) {
    if (!list.length) continue;
    const im = new T.InstancedMesh(geo, heroTreeMat, list.length);
    im.name = name;
    im.castShadow = true;
    im.receiveShadow = true;
    list.forEach((m, i) => im.setMatrixAt(i, m));
    im.instanceMatrix.needsUpdate = true;
    root.add(im);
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

  const sandRimGeo = new T.ShapeGeometry(makePondShape(POND.rx + 0.85, POND.rz + 0.72), 24);
  sandRimGeo.rotateX(-Math.PI / 2);
  const sandRim = new T.Mesh(sandRimGeo, new T.MeshStandardMaterial({color: 0xe6d9b3, roughness: 0.92}));
  sandRim.position.y = 0.05;
  sandRim.receiveShadow = true;
  pondGroup.add(sandRim);

  const waterGeo = new T.ShapeGeometry(makePondShape(POND.rx, POND.rz), 24);
  waterGeo.rotateX(-Math.PI / 2);
  const pondWater = new T.Mesh(waterGeo, new T.MeshStandardMaterial({
    color: 0x48b9cf, emissive: 0x134a5c, emissiveIntensity: 0.16, roughness: 0.12, metalness: 0.22, transparent: true, opacity: 0.90
  }));
  pondWater.position.y = 0.095;
  pondWater.receiveShadow = true;
  pondGroup.add(pondWater);

  const deepGeo = new T.ShapeGeometry(makePondShape(POND.rx * 0.64, POND.rz * 0.60), 20);
  deepGeo.rotateX(-Math.PI / 2);
  const deepWater = new T.Mesh(deepGeo, new T.MeshStandardMaterial({color: 0x2a86a1, roughness: 0.25, transparent: true, opacity: 0.65}));
  deepWater.position.y = 0.075;
  pondGroup.add(deepWater);

  // Smooth shoreline stones around Koi Pond (1 InstancedMesh, receiveShadow only for fast shadow passes)
  const stoneGeo = new T.DodecahedronGeometry(0.5, 1);
  const stoneMat = new T.MeshStandardMaterial({color: 0xffffff, roughness: 0.85, flatShading: true});
  const stonePalette = [0xa8a192, 0x908c81, 0xbdb7a8, 0x7e8777, 0x9d988c].map(c => new T.Color(c));
  const pondStones = new T.InstancedMesh(stoneGeo, stoneMat, 42);
  for (let i = 0; i < 42; i++) {
    const a = (i / 42) * Math.PI * 2 + (hash(i * 13) - 0.5) * 0.12;
    const pinch = 1 - 0.16 * Math.cos(2 * a - 0.35) + 0.08 * Math.sin(3 * a);
    const rr = 0.96 + hash(i * 17) * 0.16;
    const sc = 0.65 + hash(i * 19) * 1.15;
    dummy.position.set(Math.cos(a) * POND.rx * pinch * rr, 0.14 + sc * 0.12, Math.sin(a) * POND.rz * pinch * rr);
    dummy.rotation.set(hash(i * 23) * 0.5, hash(i * 29) * Math.PI * 2, hash(i * 31) * 0.5);
    dummy.scale.set(sc * 1.1, sc * 0.52, sc * 0.95);
    dummy.updateMatrix();
    pondStones.setMatrixAt(i, dummy.matrix);
    pondStones.setColorAt(i, stonePalette[i % stonePalette.length]);
  }
  pondStones.castShadow = false;
  pondStones.receiveShadow = true;
  pondStones.instanceMatrix.needsUpdate = true;
  if (pondStones.instanceColor) pondStones.instanceColor.needsUpdate = true;
  pondGroup.add(pondStones);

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
    const pad = new T.CylinderGeometry(lr, lr, 0.04, 9, 1, false, 0.25, Math.PI * 1.85);
    pad.rotateY(idx * 1.4); pad.translate(lx, 0.13, lz);
    pondPropParts.push(colorPart(pad, 0x4ca24c));
    if (idx % 2 === 0) {
      const lotus = new T.IcosahedronGeometry(0.22, 0);
      lotus.scale(1.15, 0.72, 1.15); lotus.translate(lx, 0.24, lz);
      pondPropParts.push(colorPart(lotus, 0xf9b7d2));
    }
  });

  // Two stone lanterns (stone parts merged; glowing cores separate so day-night.js lights them up!)
  const lanternGlowMat = new T.MeshStandardMaterial({color: 0xfff5d6, emissive: 0xffd073, emissiveIntensity: 1.5, roughness: 0.3});
  lanternGlowMat.userData.nightLamp = true;
  [[-2.2, -5.6], [2.4, 5.6]].forEach(([lx, lz]) => {
    const base = new T.CylinderGeometry(0.32, 0.45, 0.95, 6);
    base.translate(lx, 0.48, lz);
    pondPropParts.push(colorPart(base, 0xc8c2b5));
    const roof = new T.ConeGeometry(0.64, 0.44, 6);
    roof.translate(lx, 1.58, lz);
    pondPropParts.push(colorPart(roof, 0xc8c2b5));
    const lamp = new T.Mesh(new T.BoxGeometry(0.40, 0.46, 0.40), lanternGlowMat);
    lamp.position.set(lx, 1.18, lz);
    pondGroup.add(lamp);
  });

  // Two warm wooden park benches merged into pondPropParts
  [[-6.8, -6.4, 0.25], [7.2, -6.2, -0.28]].forEach(([bx, bz, rot]) => {
    const m = new T.Matrix4().makeTranslation(bx, 0, bz).multiply(new T.Matrix4().makeRotationY(rot));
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

  const windUniforms = {uTime: {value: 0}};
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

  // ---- 6. SWIMMING KOI FISH (9 in Campus Koi Pond + 22 in South River, 1 InstancedMesh Draw Call) ----
  const pondKoiCount = 9;
  const riverKoiCount = 22;
  const totalKoi = pondKoiCount + riverKoiCount;
  const koiGeo = new T.ConeGeometry(0.18, 0.72, 5);
  koiGeo.rotateX(Math.PI / 2);
  const koiMat = new T.MeshStandardMaterial({color: 0xffffff, emissive: 0x331405, emissiveIntensity: 0.22, roughness: 0.3});
  const koiMesh = new T.InstancedMesh(koiGeo, koiMat, totalKoi);
  koiMesh.name = 'cozy-koi-fish';
  koiMesh.frustumCulled = false;
  const koiColors = [0xff6b2b, 0xffaa38, 0xfff4e6, 0xef492e].map(c => new T.Color(c));
  const pondKoiData = [];
  for (let i = 0; i < pondKoiCount; i++) {
    pondKoiData.push({
      phase: (i / pondKoiCount) * Math.PI * 2,
      speed: 0.28 + hash(i * 11 + 5) * 0.22,
      rx: 2.2 + hash(i * 13 + 7) * 3.8,
      rz: 1.4 + hash(i * 17 + 3) * 1.9,
      fig8: i % 2 === 0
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

  // ---- 7. 3 GENTLE SOARING WHITE BIRDS ----
  const birdCount = 3;
  const birdMat = new T.MeshStandardMaterial({color: 0xf7f7f4, roughness: 0.72, side: T.DoubleSide});
  const birdWingGeo = new T.PlaneGeometry(0.88, 0.32);
  const birdBodyGeo = new T.ConeGeometry(0.13, 0.68, 5);
  birdBodyGeo.rotateX(Math.PI / 2);
  const birds = [];
  for (let i = 0; i < birdCount; i++) {
    const group = new T.Group();
    const body = new T.Mesh(birdBodyGeo, birdMat);
    const leftW = new T.Mesh(birdWingGeo, birdMat);
    leftW.position.x = -0.42;
    const rightW = new T.Mesh(birdWingGeo, birdMat);
    rightW.position.x = 0.42;
    group.add(body, leftW, rightW);
    group.raycast = () => {};
    root.add(group);
    birds.push({
      group, leftW, rightW,
      cx: (i - 1) * 16,
      cz: (i === 1 ? -6 : 10),
      rx: 24 + i * 7,
      rz: 18 + i * 5,
      y: 22 + i * 3.2,
      speed: 0.13 + i * 0.03,
      dir: i % 2 ? 1 : -1,
      phase: i * 2.1
    });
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
      const yaw = Math.atan2(dx, dz) + Math.sin(t * 6.0 + k.phase) * 0.16;
      dummy.position.set(POND.x + lx, pondY + 0.085, POND.z + lz);
      dummy.rotation.set(0, yaw, 0);
      dummy.scale.set(1.15, 0.72, 1.15);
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
