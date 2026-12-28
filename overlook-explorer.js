/**
 * overlook-explorer.js
 * Low-poly 3D Explorer / Film Director standing on a scenic rocky outcrop
 * on the southern mountain ridge, with a graded hiking trail & human-scale grove
 * overlooking AN PHIM HQ, the campus bay, and the HOLLYWOOD ridge.
 */
import * as T from 'three';
import { batchStaticGroup } from './batch-static.js';
import {GLTFLoader} from './vendor/GLTFLoader.js';
import {createGhibliTreeParts, getGhibliCanopyMaterial} from './ghibli-foliage.js';
// auto-rig-character.js (28 KB) is lazy-loaded only if a static GLB without animation clips is loaded
let _autoRigMod = null;

export function createOverlookExplorer({scene, terrain}) {
  // Far southern mountain ridge shifted slightly right so Explorer sits 3/4 right & HOLLYWOOD on left
  const x = 8, z = 636;
  const targetX = -42, targetZ = -336;

  // Winding hiking trail behind the Explorer (rising from bottom screen edge z=845 up to the overlook z=640)
  const trailControlPts = [
    [14, 845],
    [-4, 800],
    [14, 755],
    [-6, 722],
    [16, 690],
    [-2, 662],
    [8, 640]
  ];
  const trailCurve = new T.CatmullRomCurve3(
    trailControlPts.map(([px, pz]) => new T.Vector3(px, 0, pz))
  );
  const trailSamples = trailCurve.getSpacedPoints(96);

  // Ultra-fast local triangle sampler restricted strictly to the overlook/trail bounding box [x:-75..55, z:610..880]
  // (~250 triangles vs 280,000+ triangles on full world-land -> 1,000x faster than brute-force Mesh.prototype.raycast!)
  let localTris = null;
  const buildLocalTris = () => {
    const land = scene.getObjectByName('world-land');
    if (!land || !land.isMesh || !land.geometry?.attributes?.position) return [];
    const pos = land.geometry.attributes.position;
    const idx = land.geometry.index;
    const tris = [];
    const triCount = idx ? (idx.count / 3) : (pos.count / 3);
    for (let t = 0; t < triCount; t++) {
      const a = idx ? idx.getX(t * 3) : t * 3;
      const b = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
      const c = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
      const ax = pos.getX(a), az = pos.getZ(a);
      const bx = pos.getX(b), bz = pos.getZ(b);
      const cx = pos.getX(c), cz = pos.getZ(c);
      const maxX = Math.max(ax, bx, cx), minX = Math.min(ax, bx, cx);
      const maxZ = Math.max(az, bz, cz), minZ = Math.min(az, bz, cz);
      if (maxX < -78 || minX > 58 || maxZ < 606 || minZ > 884) continue;
      tris.push(ax, pos.getY(a), az, bx, pos.getY(b), bz, cx, pos.getY(c), cz, minX, maxX, minZ, maxZ);
    }
    return tris;
  };
  const sampleMeshY = (px, pz) => {
    if (!localTris) localTris = buildLocalTris();
    for (let i = 0; i < localTris.length; i += 13) {
      if (px < localTris[i + 9] || px > localTris[i + 10] || pz < localTris[i + 11] || pz > localTris[i + 12]) continue;
      const ax = localTris[i], ay = localTris[i + 1], az = localTris[i + 2];
      const bx = localTris[i + 3], by = localTris[i + 4], bz = localTris[i + 5];
      const cx = localTris[i + 6], cy = localTris[i + 7], cz = localTris[i + 8];
      const v0x = cx - ax, v0z = cz - az;
      const v1x = bx - ax, v1z = bz - az;
      const v2x = px - ax, v2z = pz - az;
      const det = v0x * v1z - v1x * v0z;
      if (Math.abs(det) < 1e-8) continue;
      const invDet = 1 / det;
      const u = (v2x * v1z - v1x * v2z) * invDet;
      const v = (v0x * v2z - v2x * v0z) * invDet;
      if (u >= -1e-4 && v >= -1e-4 && u + v <= 1.0001) {
        return ay + u * (cy - ay) + v * (by - ay);
      }
    }
    return terrain ? (terrain.designHeight ? terrain.designHeight(px, pz) : terrain.height(px, pz)) : null;
  };

  // Sculpt a summit overlook terrace & graded dirt hiking trail corridor into world-land
  function sculptOverlookAndTrail() {
    const land = scene.getObjectByName('world-land');
    if (!land || !land.isMesh || !land.geometry) return;
    const posAttr = land.geometry.attributes.position;
    const colAttr = land.geometry.attributes.color;
    if (!posAttr) return;

    // Sample baseline heights along the trail before modifying vertices
    const trailHeights = trailSamples.map(pt => sampleMeshY(pt.x, pt.z) ?? 48);
    // Smooth the trail height profile gently so switchbacks climb evenly from z=845 to z=640
    for (let i = 0; i < trailSamples.length; i++) {
      const t = i / (trailSamples.length - 1);
      const targetH = 44.0 * (1 - t) + 56.7 * t;
      trailHeights[i] = trailHeights[i] * 0.3 + targetH * 0.7;
    }
    const plateauY = sampleMeshY(x, z) ?? 56.7;
    const pathR = 0.76, pathG = 0.63, pathB = 0.44;
    const rockR = 0.62, rockG = 0.58, rockB = 0.47;

    for (let i = 0; i < posAttr.count; i++) {
      const vx = posAttr.getX(i);
      const vy = posAttr.getY(i);
      const vz = posAttr.getZ(i);
      if (vz < 610 || vz > 880 || vx < -75 || vx > 55) continue;

      const dOverlook = Math.hypot(vx - x, vz - z);
      let newY = vy;

      if (dOverlook < 26) {
        const w = 1 - Math.min(1, dOverlook / 26);
        const smooth = w * w * (3 - 2 * w);
        newY = vy * (1 - smooth * 0.85) + plateauY * (smooth * 0.85);
        if (colAttr && dOverlook < 14) {
          const cw = (1 - dOverlook / 14) * 0.65;
          colAttr.setXYZ(
            i,
            colAttr.getX(i) * (1 - cw) + rockR * cw,
            colAttr.getY(i) * (1 - cw) + rockG * cw,
            colAttr.getZ(i) * (1 - cw) + rockB * cw
          );
        }
      }

      // Nearest distance to trail polyline
      let minD2 = Infinity;
      let nearestIdx = 0;
      for (let j = 0; j < trailSamples.length; j++) {
        const dx = vx - trailSamples[j].x;
        const dz = vz - trailSamples[j].z;
        const d2 = dx * dx + dz * dz;
        if (d2 < minD2) { minD2 = d2; nearestIdx = j; }
      }
      const dTrail = Math.sqrt(minD2);
      if (dTrail < 14) {
        const w = 1 - dTrail / 14;
        const smooth = w * w * (3 - 2 * w);
        const ty = trailHeights[nearestIdx];
        newY = newY * (1 - smooth * 0.72) + ty * (smooth * 0.72);
        if (colAttr && dTrail < 10.5) {
          const cw = (1 - dTrail / 10.5) * 0.78;
          colAttr.setXYZ(
            i,
            colAttr.getX(i) * (1 - cw) + pathR * cw,
            colAttr.getY(i) * (1 - cw) + pathG * cw,
            colAttr.getZ(i) * (1 - cw) + pathB * cw
          );
        }
      }

      // Gently lower any tall hills behind z=745 so the rear hiking trail stays cleanly visible
      if (vz > 745 && newY > 47.5) {
        const bw = Math.min(1, (vz - 745) / 35);
        newY = newY * (1 - bw * 0.75) + 46.0 * (bw * 0.75);
      }

      if (newY !== vy) posAttr.setY(i, newY);
    }

    posAttr.needsUpdate = true;
    if (colAttr) colAttr.needsUpdate = true;
    land.geometry.computeVertexNormals();
    localTris = null; // Rebuild local triangle cache with freshly sculpted trail elevations
  }

  sculptOverlookAndTrail();

  const groundY = sampleMeshY(x, z) ?? (terrain ? terrain.height(x, z) : 56.7);

  const root = new T.Group();
  root.name = 'hollywood-overlook-explorer';
  root.userData.isCustomAsset = true;
  root.position.set(x, groundY, z);

  // Orient root +Z forward towards the HOLLYWOOD sign & Film Studio valley
  const lookYaw = Math.atan2(targetX - x, targetZ - z);
  root.rotation.y = lookYaw;

  const mat = (hex, opts = {}) => new T.MeshStandardMaterial({
    color: hex,
    roughness: 0.78,
    metalness: 0.05,
    flatShading: true,
    ...opts
  });

  const M = {
    rock: mat(0x90969c, {roughness: 0.92}),
    rockDark: mat(0x72787f, {roughness: 0.95}),
    grass: mat(0x6cae4a, {roughness: 0.9}),
    pineA: mat(0x2f6b45, {roughness: 0.88}),
    pineB: mat(0x3a7c50, {roughness: 0.88}),
    pineC: mat(0x275738, {roughness: 0.9}),
    trunk: mat(0x6b472d, {roughness: 0.9}),
    trail: mat(0xc7a372, {roughness: 0.92}),
    trailEdge: mat(0x9a896e, {roughness: 0.94}),
    post: mat(0x6e4a2e, {roughness: 0.86}),
    lantern: mat(0xffe19c, {roughness: 0.4, emissive: 0xffb84d, emissiveIntensity: 0.35}),
    flower: mat(0xfff6dc, {roughness: 0.7}),
    flowerCore: mat(0xf6c445, {roughness: 0.7}),
    skin: mat(0xf1b894, {roughness: 0.68}),
    hair: mat(0x4b2f21, {roughness: 0.75}),
    shirt: mat(0xc93b34, {roughness: 0.75}),
    shirtDark: mat(0x9f2924, {roughness: 0.8}),
    pants: mat(0xc8a46e, {roughness: 0.85}),
    boots: mat(0x5b3722, {roughness: 0.72}),
    sole: mat(0x282625, {roughness: 0.9}),
    pack: mat(0xa67943, {roughness: 0.82}),
    packStrap: mat(0x6b4527, {roughness: 0.85}),
    roll: mat(0x2f8f8d, {roughness: 0.8}),
    buckle: mat(0xdab45c, {roughness: 0.4, metalness: 0.45})
  };

  const cast = m => { m.castShadow = true; m.receiveShadow = true; return m; };
  const box = (w, h, d, m, px = 0, py = 0, pz = 0, rx = 0, ry = 0, rz = 0) => {
    const mesh = cast(new T.Mesh(new T.BoxGeometry(w, h, d), m));
    mesh.position.set(px, py, pz);
    mesh.rotation.set(rx, ry, rz);
    return mesh;
  };

  // --- Scenic rocky outcrop & foreground nature ---
  const rocks = new T.Group();
  rocks.scale.setScalar(3.4);
  const mainRock = cast(new T.Mesh(new T.DodecahedronGeometry(1.15, 0), M.rock));
  mainRock.scale.set(1.35, 0.72, 1.15);
  mainRock.position.set(0.18, 0.24, 0.35);
  mainRock.rotation.set(0.12, 0.45, -0.08);
  rocks.add(mainRock);

  const subRockL = cast(new T.Mesh(new T.DodecahedronGeometry(0.75, 0), M.rockDark));
  subRockL.scale.set(1.2, 0.65, 1.0);
  subRockL.position.set(-1.1, 0.12, 0.15);
  subRockL.rotation.set(-0.2, 0.9, 0.1);
  rocks.add(subRockL);

  const subRockR = cast(new T.Mesh(new T.DodecahedronGeometry(0.85, 0), M.rock));
  subRockR.scale.set(1.15, 0.62, 1.1);
  subRockR.position.set(1.35, 0.14, -0.35);
  subRockR.rotation.set(0.15, -0.6, 0.2);
  rocks.add(subRockR);

  for (const [gx, gz, sc] of [[-1.5, -0.5, 1.0], [-0.8, 0.9, 0.85], [1.0, 0.85, 0.95], [1.7, 0.3, 0.8]]) {
    const tuft = new T.Group();
    tuft.position.set(gx, 0, gz);
    for (let i = 0; i < 4; i++) {
      const blade = cast(new T.Mesh(new T.ConeGeometry(0.08 * sc, 0.38 * sc, 4), M.grass));
      blade.position.set(Math.cos(i * 1.6) * 0.12, 0.16 * sc, Math.sin(i * 1.6) * 0.12);
      blade.rotation.set((i % 2 ? 0.25 : -0.25), i * 0.8, 0.2);
      tuft.add(blade);
    }
    rocks.add(tuft);
  }
  for (const [fx, fz] of [[-0.55, -0.45], [-0.35, -0.55], [0.75, -0.6]]) {
    const fl = new T.Group();
    fl.position.set(fx, 0.14, fz);
    fl.add(cast(new T.Mesh(new T.CylinderGeometry(0.02, 0.02, 0.22, 5), M.grass)));
    const head = cast(new T.Mesh(new T.CylinderGeometry(0.1, 0.08, 0.05, 6), M.flower));
    head.position.y = 0.12;
    const core = cast(new T.Mesh(new T.SphereGeometry(0.045, 5, 4), M.flowerCore));
    core.position.y = 0.14;
    fl.add(head, core);
    rocks.add(fl);
  }
  root.add(rocks);

  // --- Explorer / Director Character (~12m tall in diorama scale) ---
  const char = new T.Group();
  char.scale.setScalar(6.8);
  char.position.set(0, 0.06, -0.3);

  const leftLeg = new T.Group();
  leftLeg.position.set(-0.15, 0.88, 0);
  leftLeg.add(box(0.22, 0.42, 0.22, M.pants, 0, -0.20, 0, 0.06, 0, 0));
  leftLeg.add(box(0.20, 0.36, 0.20, M.pants, 0, -0.52, -0.02, -0.04, 0, 0));
  leftLeg.add(box(0.22, 0.18, 0.30, M.boots, 0, -0.76, 0.03));
  leftLeg.add(box(0.23, 0.06, 0.32, M.sole, 0, -0.84, 0.03));
  char.add(leftLeg);

  const rightLeg = new T.Group();
  rightLeg.position.set(0.15, 0.88, 0.02);
  rightLeg.add(box(0.22, 0.42, 0.22, M.pants, 0, -0.10, 0.22, -1.05, 0, 0));
  rightLeg.add(box(0.20, 0.38, 0.20, M.pants, 0, -0.24, 0.46, 0.15, 0, 0));
  rightLeg.add(box(0.22, 0.18, 0.30, M.boots, 0, -0.44, 0.50));
  rightLeg.add(box(0.23, 0.06, 0.32, M.sole, 0, -0.52, 0.50));
  char.add(rightLeg);

  const torsoPivot = new T.Group();
  torsoPivot.position.set(0, 0.90, 0.02);
  torsoPivot.rotation.x = 0.08;
  torsoPivot.add(box(0.50, 0.14, 0.30, M.pants, 0, 0.02, 0));
  torsoPivot.add(box(0.52, 0.07, 0.32, M.packStrap, 0, 0.08, 0));
  torsoPivot.add(box(0.10, 0.08, 0.04, M.buckle, 0, 0.08, 0.16));
  torsoPivot.add(box(0.52, 0.60, 0.30, M.shirt, 0, 0.38, 0));
  torsoPivot.add(box(0.14, 0.50, 0.06, M.shirtDark, 0, 0.38, 0.14));
  torsoPivot.add(box(0.24, 0.12, 0.26, M.shirtDark, 0, 0.68, 0.01));

  const pack = new T.Group();
  pack.position.set(0, 0.42, -0.24);
  pack.add(box(0.42, 0.48, 0.22, M.pack, 0, 0, 0));
  pack.add(box(0.44, 0.12, 0.24, M.packStrap, 0, 0.20, 0.01));
  pack.add(box(0.14, 0.34, 0.10, M.packStrap, -0.24, -0.04, 0));
  pack.add(box(0.14, 0.34, 0.10, M.packStrap, 0.24, -0.04, 0));
  pack.add(box(0.08, 0.06, 0.04, M.buckle, -0.10, 0.14, -0.12));
  pack.add(box(0.08, 0.06, 0.04, M.buckle, 0.10, 0.14, -0.12));
  const roll = cast(new T.Mesh(new T.CylinderGeometry(0.10, 0.10, 0.46, 8), M.roll));
  roll.rotation.z = Math.PI / 2;
  roll.position.set(0, 0.30, 0);
  pack.add(roll);
  torsoPivot.add(pack);

  torsoPivot.add(box(0.08, 0.52, 0.34, M.packStrap, -0.16, 0.40, 0.01));
  torsoPivot.add(box(0.08, 0.52, 0.34, M.packStrap, 0.16, 0.40, 0.01));

  const leftArm = new T.Group();
  leftArm.position.set(-0.33, 0.62, 0);
  leftArm.rotation.set(-0.18, 0, 0.16);
  leftArm.add(box(0.16, 0.30, 0.16, M.shirt, 0, -0.13, 0));
  leftArm.add(box(0.14, 0.26, 0.14, M.skin, 0, -0.37, 0.04, -0.32, 0, 0));
  leftArm.add(box(0.13, 0.12, 0.13, M.skin, 0, -0.52, 0.10));
  torsoPivot.add(leftArm);

  const rightArm = new T.Group();
  rightArm.position.set(0.33, 0.62, 0.04);
  rightArm.rotation.set(-0.55, 0.12, -0.15);
  rightArm.add(box(0.16, 0.30, 0.16, M.shirt, 0, -0.13, 0));
  rightArm.add(box(0.14, 0.26, 0.14, M.skin, -0.04, -0.34, 0.14, -0.68, 0, 0.22));
  rightArm.add(box(0.13, 0.12, 0.13, M.skin, -0.10, -0.46, 0.26));
  torsoPivot.add(rightArm);

  const headPivot = new T.Group();
  headPivot.position.set(0, 0.74, 0.02);
  headPivot.add(box(0.14, 0.12, 0.14, M.skin, 0, 0.04, 0));
  headPivot.add(box(0.34, 0.34, 0.34, M.skin, 0, 0.24, 0.02));
  headPivot.add(box(0.37, 0.14, 0.37, M.hair, 0, 0.40, -0.01));
  headPivot.add(box(0.37, 0.26, 0.12, M.hair, 0, 0.28, -0.14));
  headPivot.add(box(0.22, 0.12, 0.16, M.hair, 0.04, 0.46, 0.12, -0.28, 0.18, 0));
  torsoPivot.add(headPivot);

  char.add(torsoPivot);
  char.visible = false;
  root.add(char);
  root.visible = false;
  scene.add(root);

  let mixer = null, autoRig = null, lastT = 0, glbModel = null, currentModelUrl = './assets/hiker_anphim_mocap.glb?v=3', loadedModelUrl = '', pendingTint = null;
  const jacketMaterials = [];
  function ensureModelLoaded(url = currentModelUrl) {
    if (loadedModelUrl === url && glbModel) return;
    loadedModelUrl = url;
    if (glbModel) {
      root.remove(glbModel);
      glbModel = null;
      mixer = null;
      autoRig = null;
      jacketMaterials.length = 0;
    }
    new GLTFLoader().load(url, gltf => {
      if (loadedModelUrl !== url) return;
      const model = gltf.scene;
      glbModel = model;
      const isBespokeChar = /chi_hai_sonic|quoc_bao_robot|tram_anh_ch03/i.test(url);
      model.traverse(o => {
        if (!o.isMesh) return;
        o.castShadow = true;
        o.receiveShadow = true;
        o.userData.worldShadowCaster = true;
        const matList = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of matList) {
          if (!m || isBespokeChar) continue;
          if (!m.roughnessMap) {
            m.roughness = Math.max(m.roughness ?? 0.85, 0.78);
            m.metalness = Math.min(m.metalness ?? 0.0, 0.05);
          }
          if (!m.color) continue;
          // Identify reddish jacket/shirt material so character selection tints the outfit
          if (m.color.r > 0.35 && m.color.r > m.color.g * 1.6 && m.color.r > m.color.b * 1.6) {
            jacketMaterials.push(m);
          }
        }
      });
      model.updateMatrixWorld(true);
      const box = new T.Box3().setFromObject(model);
      const size = box.getSize(new T.Vector3());
      const center = box.getCenter(new T.Vector3());
      const targetH = /chi_hai_sonic/i.test(url) ? 5.4 : ((size.x / (size.y || 1)) > 0.50 ? 7.2 : 8.5);
      const scale = targetH / (size.y || 1.75);
      model.scale.setScalar(scale);
      model.position.set(-center.x * scale, -box.min.y * scale + 0.06, -center.z * scale - 0.3);
      root.add(model);
      if (pendingTint != null) {
        for (const m of jacketMaterials) m.color.set(pendingTint);
      }
      const realClips = (gltf.animations || []).filter(a => /idle|walk|run/i.test(a.name));
      if (realClips.length) {
        mixer = new T.AnimationMixer(model);
        const idleClip = realClips.find(a => /idle/i.test(a.name)) || realClips[0];
        mixer.clipAction(idleClip).play();
      } else {
        import('./auto-rig-character.js').then(mod => {
          _autoRigMod = mod;
          if (glbModel === model) {
            autoRig = mod.mapExistingRiggedCharacter(model) || mod.autoRigStaticCharacter(model);
            window.requestRender?.();
          }
        }).catch(() => {});
      }
      window.requestRender?.();
    }, undefined, () => {
      char.visible = true;
    });
  }

  // --- Visible winding hiking trail & human-scale mountain grove ---
  const envGroup = new T.Group();
  envGroup.name = 'hollywood-overlook-trail-grove';
  envGroup.userData.isCustomAsset = true;

  // 1) Stepped earth & stone hiking trail hugging the sculpted slope
  const ribbonPts = trailSamples.map(pt => new T.Vector3(pt.x, (sampleMeshY(pt.x, pt.z) ?? 48) + 0.22, pt.z));
  for (let i = 0; i < ribbonPts.length - 1; i++) {
    const a = ribbonPts[i], b = ribbonPts[i + 1];
    const mid = a.clone().add(b).multiplyScalar(0.5);
    const seg = b.clone().sub(a);
    const len = seg.length();
    if (len < 0.01) continue;
    const yaw = Math.atan2(seg.x, seg.z);
    const pitch = -Math.asin(T.MathUtils.clamp(seg.y / len, -0.9, 0.9));

    const plank = cast(new T.Mesh(new T.BoxGeometry(4.8, 0.45, len + 0.9), M.trail));
    plank.position.copy(mid);
    plank.rotation.order = 'YXZ';
    plank.rotation.set(pitch, yaw, 0);
    envGroup.add(plank);

    // Stepping stone & trail edge rocks every 2nd segment
    if (i % 2 === 0) {
      const side = (i % 4 === 0) ? 1 : -1;
      const nx = Math.cos(yaw) * 2.85 * side;
      const nz = -Math.sin(yaw) * 2.85 * side;
      const rock = cast(new T.Mesh(new T.DodecahedronGeometry(0.85, 0), M.trailEdge));
      rock.scale.set(1.2, 0.55, 1.0);
      rock.position.set(mid.x + nx, mid.y + 0.05, mid.z + nz);
      rock.rotation.y = i * 0.7;
      envGroup.add(rock);
    }

    // Wooden trail marker posts with warm lantern caps every ~20m
    if (i % 7 === 3) {
      const side = (i % 14 === 3) ? -1 : 1;
      const nx = Math.cos(yaw) * 3.1 * side;
      const nz = -Math.sin(yaw) * 3.1 * side;
      const post = new T.Group();
      post.position.set(mid.x + nx, mid.y, mid.z + nz);
      post.add(cast(box(0.55, 2.8, 0.55, M.post, 0, 1.3, 0)));
      post.add(cast(box(0.82, 0.65, 0.82, M.lantern, 0, 2.85, 0)));
      envGroup.add(post);
    }
  }

  batchStaticGroup(envGroup);
  // Add airy botanical bushes AFTER batchStaticGroup so getGhibliCanopyMaterial() shader stays intact!
  const overlookBushGeo = createGhibliTreeParts('bush').canopy;
  const overlookLeafMat = getGhibliCanopyMaterial();
  const addBush = (bx, bz, radius) => {
    const by = sampleMeshY(bx, bz);
    if (by === null) return;
    const bush = new T.Mesh(overlookBushGeo, overlookLeafMat);
    bush.scale.set(radius * 0.95, radius * 0.85, radius * 0.95);
    bush.position.set(bx, by - 0.05, bz);
    bush.rotation.y = (bx * 0.7 + bz) % 6.28;
    bush.castShadow = false;
    bush.receiveShadow = true;
    envGroup.add(bush);
  };

  const bushSpecs = [
    [x - 10, z + 2, 2.0], [x + 11, z + 4, 2.2], [x - 9, z - 10, 1.8], [x + 10, z - 10, 1.9],
    [x - 14, z + 32, 1.9], [x + 14, z + 36, 2.0], [x - 12, z + 64, 1.8], [x + 16, z + 68, 2.0]
  ];
  for (const [bx, bz, br] of bushSpecs) addBush(bx, bz, br);

  envGroup.visible = false;
  scene.add(envGroup);

  const viewpoint = {
    // Exact user-pinned view from HUD pin tool
    target: [-37.3, 81.3, 635.8],
    position: [-39.4, 88, 741],
    span: 85.1
  };

  /** Hide stray tiny instanced trees overlapping the rock outcrop and rear trail corridor. */
  function clearOverlappingTrees() {
    const m = new T.Matrix4(), w = new T.Matrix4(), gone = new T.Matrix4().makeScale(0, 0, 0);
    scene.updateMatrixWorld(true);
    scene.traverse(o => {
      if (!o.isInstancedMesh) return;
      let own = false;
      for (let q = o; q; q = q.parent) if (q === root || q === envGroup) { own = true; break; }
      if (own) return;
      let dirty = false;
      for (let i = 0; i < o.count; i++) {
        o.getMatrixAt(i, m);
        w.multiplyMatrices(o.matrixWorld, m);
        const tx = w.elements[12], tz = w.elements[14];
        let clear = Math.hypot(tx - x, tz - z) < 15.0;
        if (!clear && tz > 628 && tz < 860 && tx > -40 && tx < 45) {
          for (let j = 0; j < trailSamples.length; j += 2) {
            if (Math.hypot(tx - trailSamples[j].x, tz - trailSamples[j].z) < 8.0) {
              clear = true;
              break;
            }
          }
        }
        if (clear) {
          o.setMatrixAt(i, gone);
          dirty = true;
        }
      }
      if (dirty) o.instanceMatrix.needsUpdate = true;
    });
  }

  function setVisible(visible) {
    const v = !!visible;
    if (v) ensureModelLoaded();
    root.visible = v;
    envGroup.visible = v;
    window.requestRender?.();
  }

  function tick(t) {
    if (!root.visible) { lastT = 0; return; }
    const dt = lastT ? Math.min(t - lastT, 0.05) : 0;
    lastT = t;
    if (mixer) mixer.update(dt);
    else if (autoRig && _autoRigMod) _autoRigMod.animateAutoRiggedCharacter(autoRig, dt, { moving: false });
    if (char.visible) {
      torsoPivot.position.y = 0.90 + Math.sin(t * 1.7) * 0.012;
      torsoPivot.rotation.x = 0.08 + Math.sin(t * 1.7) * 0.012;
      headPivot.rotation.y = 0.08 + Math.sin(t * 0.65) * 0.14;
      headPivot.rotation.x = -0.05 + Math.sin(t * 0.9) * 0.03;
    }
  }

  function setCharacterTint(hex) {
    if (hex == null) return;
    pendingTint = hex;
    M.shirt.color.set(hex);
    for (const m of jacketMaterials) m.color.set(hex);
    window.requestRender?.();
  }

  function setCharacterModel(url) {
    if (!url || url === currentModelUrl) return;
    currentModelUrl = url;
    if (root.visible) ensureModelLoaded(url);
  }

  return {root, viewpoint, clearOverlappingTrees, tick, setCharacterTint, setCharacterModel, setVisible};
}
