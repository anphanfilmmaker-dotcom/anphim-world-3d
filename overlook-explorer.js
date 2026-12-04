/**
 * overlook-explorer.js
 * Low-poly 3D Explorer / Film Director standing on a scenic rocky outcrop
 * overlooking the HOLLYWOOD ridge & Film Studio valley.
 */
import * as T from 'three';

export function createOverlookExplorer({scene, terrain}) {
  // Distant southern mountain promontory well in front of HQ (south across the bay), overlooking the entire campus & HOLLYWOOD ridge
  const x = 87, z = 403;
  const targetX = -42, targetZ = -336;
  const sampleMeshY = (px, pz) => {
    const ray = new T.Raycaster(new T.Vector3(px, 250, pz), new T.Vector3(0, -1, 0));
    const hits = [];
    scene.updateMatrixWorld(true);
    const land = scene.getObjectByName('world-land');
    if (land && land.isMesh) {
      T.Mesh.prototype.raycast.call(land, ray, hits);
    }
    if (!hits.length) {
      scene.traverse(o => {
        if (!o.isMesh) return;
        if (o.name === 'world-sea' || o.userData?.isWater || o.name.includes('cloud')) return;
        T.Mesh.prototype.raycast.call(o, ray, hits);
      });
    }
    hits.sort((a, b) => a.distance - b.distance);
    return hits.length ? hits[0].point.y : null;
  };
  const groundY = sampleMeshY(x, z) ?? (terrain ? terrain.height(x, z) : 16.0);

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
  rocks.scale.setScalar(2.6);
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

  // Foreground grass tufts & wildflowers around the outcrop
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

  // --- Explorer / Director Character (scaled cleanly for diorama readability in distant telephoto overlook framing) ---
  const char = new T.Group();
  char.scale.setScalar(5.0);
  char.position.set(0, 0.06, -0.3);

  // Left leg: planted firmly on the ground behind rock
  const legL = new T.Group();
  legL.position.set(-0.18, 0.88, -0.05);
  legL.add(box(0.22, 0.44, 0.24, M.pants, 0, -0.22, 0, -0.06));
  legL.add(box(0.20, 0.42, 0.22, M.pants, 0, -0.60, -0.02, 0.04));
  legL.add(box(0.22, 0.16, 0.30, M.boots, 0, -0.80, 0.03));
  legL.add(box(0.23, 0.05, 0.32, M.sole, 0, -0.87, 0.03));
  char.add(legL);

  // Right leg: raised and resting heroically on the foreground rock
  const legR = new T.Group();
  legR.position.set(0.18, 0.88, 0.04);
  // Thigh angled forward/up (~55 deg)
  legR.add(box(0.22, 0.46, 0.24, M.pants, 0, -0.12, 0.18, -1.02));
  // Shin dropping straight onto rock top
  legR.add(box(0.20, 0.42, 0.22, M.pants, 0, -0.22, 0.38, 0.12));
  legR.add(box(0.22, 0.16, 0.30, M.boots, 0, -0.40, 0.41));
  legR.add(box(0.23, 0.05, 0.32, M.sole, 0, -0.47, 0.41));
  char.add(legR);

  // Upper body pivot (for subtle breathing)
  const torsoPivot = new T.Group();
  torsoPivot.position.set(0, 0.90, 0);
  torsoPivot.rotation.x = 0.08; // slight heroic lean forward

  // Belt + Torso shirt
  torsoPivot.add(box(0.50, 0.10, 0.32, M.boots, 0, 0.03, 0));
  torsoPivot.add(box(0.10, 0.09, 0.04, M.buckle, 0, 0.03, 0.17));
  torsoPivot.add(box(0.54, 0.60, 0.34, M.shirt, 0, 0.36, 0));
  // Collar
  torsoPivot.add(box(0.28, 0.08, 0.26, M.shirtDark, 0, 0.67, 0));

  // Rolled-sleeve Arms (left hand on hip, right hand resting near raised knee)
  const armL = new T.Group();
  armL.position.set(-0.34, 0.58, 0);
  armL.add(box(0.17, 0.30, 0.17, M.shirt, -0.04, -0.12, 0, 0, 0, -0.25));
  armL.add(box(0.13, 0.26, 0.13, M.skin, -0.02, -0.34, 0.06, -0.45, 0, 0.32));
  torsoPivot.add(armL);

  const armR = new T.Group();
  armR.position.set(0.34, 0.58, 0);
  armR.add(box(0.17, 0.30, 0.17, M.shirt, 0.04, -0.12, 0.04, -0.25, 0, 0.18));
  armR.add(box(0.13, 0.26, 0.13, M.skin, 0.02, -0.34, 0.14, -0.65, 0, -0.16));
  torsoPivot.add(armR);

  // Explorer Backpack + Teal Sleeping Roll on top
  const pack = new T.Group();
  pack.position.set(0, 0.36, -0.27);
  pack.add(box(0.46, 0.54, 0.24, M.pack, 0, 0, 0));
  pack.add(box(0.38, 0.22, 0.08, M.packStrap, 0, -0.10, -0.14)); // rear pocket
  pack.add(box(0.48, 0.12, 0.26, M.packStrap, 0, 0.24, 0));     // top flap
  pack.add(box(0.08, 0.08, 0.04, M.buckle, -0.11, 0.18, -0.14));
  pack.add(box(0.08, 0.08, 0.04, M.buckle, 0.11, 0.18, -0.14));
  // Shoulder straps wrapping torso
  for (const sx of [-0.15, 0.15]) {
    pack.add(box(0.07, 0.50, 0.36, M.packStrap, sx, 0.02, 0.24));
  }
  // Teal sleeping roll
  const roll = cast(new T.Mesh(new T.CylinderGeometry(0.12, 0.12, 0.52, 8).rotateZ(Math.PI / 2), M.roll));
  roll.position.set(0, 0.36, 0.01);
  pack.add(roll);
  torsoPivot.add(pack);

  // Head + Stylized Hair
  const headPivot = new T.Group();
  headPivot.position.set(0, 0.72, 0.02);
  headPivot.add(box(0.16, 0.12, 0.16, M.skin, 0, 0.03, 0)); // neck
  headPivot.add(box(0.34, 0.34, 0.34, M.skin, 0, 0.24, 0)); // head
  // Hair cap + swept front tuft
  headPivot.add(box(0.37, 0.14, 0.37, M.hair, 0, 0.40, -0.01));
  headPivot.add(box(0.37, 0.26, 0.12, M.hair, 0, 0.28, -0.14));
  headPivot.add(box(0.22, 0.12, 0.16, M.hair, 0.04, 0.46, 0.12, -0.28, 0.18, 0));
  torsoPivot.add(headPivot);

  char.add(torsoPivot);
  root.add(char);
  scene.add(root);

  const viewpoint = {
    // High-vantage telephoto framing from behind the distant southern mountain peak (in front of HQ) looking across bay + campus to HOLLYWOOD
    target: [8, 28, 5],
    position: [110, groundY + 82.5, 428],
    span: 210
  };

  /** Hide stray instanced trees overlapping the mountain overlook rock outcrop. */
  function clearOverlappingTrees() {
    const m = new T.Matrix4(), w = new T.Matrix4(), gone = new T.Matrix4().makeScale(0, 0, 0);
    scene.updateMatrixWorld(true);
    scene.traverse(o => {
      if (!o.isInstancedMesh) return;
      let own = false;
      for (let q = o; q; q = q.parent) if (q === root) { own = true; break; }
      if (own) return;
      let dirty = false;
      for (let i = 0; i < o.count; i++) {
        o.getMatrixAt(i, m);
        w.multiplyMatrices(o.matrixWorld, m);
        const tx = w.elements[12], tz = w.elements[14];
        if (Math.hypot(tx - x, tz - z) < 12.0 || Math.hypot(tx - (x - 4), tz - (z - 14)) < 9.0) {
          o.setMatrixAt(i, gone);
          dirty = true;
        }
      }
      if (dirty) o.instanceMatrix.needsUpdate = true;
    });
  }

  function tick(t) {
    torsoPivot.position.y = 0.90 + Math.sin(t * 1.7) * 0.012;
    torsoPivot.rotation.x = 0.08 + Math.sin(t * 1.7) * 0.012;
    headPivot.rotation.y = 0.08 + Math.sin(t * 0.65) * 0.14;
    headPivot.rotation.x = -0.05 + Math.sin(t * 0.9) * 0.03;
  }

  return {root, viewpoint, clearOverlappingTrees, tick};
}
