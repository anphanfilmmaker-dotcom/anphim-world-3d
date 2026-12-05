/**
 * build-animator.js
 * Deterministic, reversible 3D construction assembly animator (animate-3d-construction skill).
 * Drives both New Project building assembly and New Client district construction from a single
 * normalized build clock p in [0, 1], with dependency-ordered structural stages, temporary
 * scaffolding/crane/dust effects, forward-only audio markers, reduced-motion support, and exact
 * restoration of authored transforms, geometries, instance matrices, shadows and picking at p = 1.
 */
import * as T from 'three';

const clamp01 = v => (v < 0 ? 0 : v > 1 ? 1 : v);
const span = (p, a, b) => clamp01((p - a) / Math.max(1e-4, b - a));
const easeOutCubic = t => 1 - Math.pow(1 - t, 3);
const easeInOutCubic = t => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const easeOutBack = t => {
  const c1 = 1.45, c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
};
/** Volume-preserving Squash & Stretch pop for planted trees, lamps, and signboards. */
function squashStretch(t) {
  const k = clamp01(t);
  if (k <= 0) return [0.001, 0.001];
  if (k >= 1) return [1, 1];
  if (k < 0.45) {
    const u = k / 0.45;
    return [0.001 + u * 0.88, 0.001 + u * 1.22];
  }
  if (k < 0.75) {
    const u = (k - 0.45) / 0.30;
    return [0.88 + u * 0.28, 1.22 - u * 0.38];
  }
  const u = easeOutCubic((k - 0.75) / 0.25);
  return [1.16 - u * 0.16, 0.84 + u * 0.16];
}

function isReducedMotion() {
  return typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
}

/**
 * Clone an indexed or non-indexed BufferGeometry and reorder its triangles by an ascending scalar
 * key `keyOf(ax, ay, az)` so setDrawRange(0, count) progressively sweeps the mesh along the build.
 * Preserves multi-material groups cleanly (groups are split into sub-ranges or handled per-mesh).
 */
function buildSweepGeometry(origGeo, keyOf) {
  if (!origGeo?.attributes?.position) return null;
  // Multi-material geometries (like approach surfaces) sweep per group via non-indexed single copy
  // OR preserve material groups by sorting triangles within each group independently.
  const src = origGeo.index ? origGeo.toNonIndexed() : origGeo.clone();
  const pos = src.attributes.position;
  const triCount = Math.floor(pos.count / 3);
  if (triCount < 2) { src.dispose(); return null; }

  const groups = src.groups?.length
    ? src.groups.map(g => ({start: g.start, count: g.count, materialIndex: g.materialIndex}))
    : [{start: 0, count: triCount * 3, materialIndex: 0}];

  const attrNames = Object.keys(src.attributes);
  const perGroup = [];

  for (const g of groups) {
    const startTri = Math.floor(g.start / 3);
    const gTris = Math.floor(g.count / 3);
    if (gTris <= 0) continue;
    const order = new Array(gTris);
    for (let i = 0; i < gTris; i++) {
      const v0 = (startTri + i) * 3;
      const cx = (pos.getX(v0) + pos.getX(v0 + 1) + pos.getX(v0 + 2)) / 3;
      const cy = (pos.getY(v0) + pos.getY(v0 + 1) + pos.getY(v0 + 2)) / 3;
      const cz = (pos.getZ(v0) + pos.getZ(v0 + 1) + pos.getZ(v0 + 2)) / 3;
      order[i] = {i: startTri + i, k: keyOf(cx, cy, cz)};
    }
    order.sort((a, b) => a.k - b.k);
    for (const name of attrNames) {
      const attr = src.attributes[name];
      const item = attr.itemSize;
      const copy = new attr.array.constructor(gTris * 3 * item);
      for (let i = 0; i < gTris; i++) {
        const srcBase = order[i].i * 3 * item;
        const dstBase = i * 3 * item;
        copy.set(attr.array.subarray(srcBase, srcBase + 3 * item), dstBase);
      }
      attr.array.set(copy, startTri * 3 * item);
      attr.needsUpdate = true;
    }
    perGroup.push({start: startTri * 3, total: gTris * 3, materialIndex: g.materialIndex});
  }

  return {
    geo: src,
    isMultiGroup: src.groups?.length > 0,
    perGroup,
    totalVerts: triCount * 3,
    setProgress(t) {
      const k = clamp01(t);
      if (!this.isMultiGroup) {
        const verts = Math.floor(triCount * k) * 3;
        src.setDrawRange(0, verts);
      } else {
        src.clearGroups();
        for (const pg of perGroup) {
          const verts = Math.floor((pg.total / 3) * k) * 3;
          if (verts > 0) src.addGroup(pg.start, verts, pg.materialIndex);
        }
        src.setDrawRange(0, Infinity);
      }
    }
  };
}

/** Temporary 3D construction scaffolding, rotating mini tower crane, completion ring, and dust puffs. */
function createProjectRig(bounds, centerWorld) {
  const rig = new T.Group();
  rig.name = 'temp-build-rig';
  rig.position.set(centerWorld.x, bounds.min.y, centerWorld.z);

  const hx = Math.max(3.6, (bounds.max.x - bounds.min.x) * 0.5 + 0.75);
  const hz = Math.max(3.6, (bounds.max.z - bounds.min.z) * 0.5 + 0.75);
  const h = Math.max(4.5, (bounds.max.y - bounds.min.y) + 1.2);

  const steelMat = new T.MeshStandardMaterial({color: 0xe6a12e, roughness: 0.45, metalness: 0.45});
  const railMat = new T.MeshStandardMaterial({color: 0xd97b18, roughness: 0.55, metalness: 0.25});
  const craneMat = new T.MeshStandardMaterial({color: 0xf4b41a, roughness: 0.4, metalness: 0.35});
  const dustMat = new T.MeshStandardMaterial({color: 0xefe5cf, roughness: 0.95, transparent: true, opacity: 0.72, depthWrite: false});
  const ringMat = new T.MeshBasicMaterial({color: 0x5eead4, transparent: true, opacity: 0, side: T.DoubleSide, depthWrite: false});

  const scaffold = new T.Group();
  const postGeo = new T.CylinderGeometry(0.09, 0.09, h, 6);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const post = new T.Mesh(postGeo, steelMat);
    post.position.set(sx * hx, h / 2, sz * hz);
    scaffold.add(post);
  }
  const railXGeo = new T.BoxGeometry(hx * 2 + 0.18, 0.1, 0.1);
  const railZGeo = new T.BoxGeometry(0.1, 0.1, hz * 2 + 0.18);
  const levels = Math.max(2, Math.round(h / 2.2));
  for (let i = 1; i <= levels; i++) {
    const y = (i / levels) * (h - 0.35);
    for (const sz of [-1, 1]) {
      const r = new T.Mesh(railXGeo, railMat);
      r.position.set(0, y, sz * hz);
      scaffold.add(r);
    }
    for (const sx of [-1, 1]) {
      const r = new T.Mesh(railZGeo, railMat);
      r.position.set(sx * hx, y, 0);
      scaffold.add(r);
    }
  }
  rig.add(scaffold);

  // Mini tower crane on one rear corner
  const crane = new T.Group();
  crane.position.set(-hx - 0.55, 0, -hz - 0.55);
  const mastH = h + 2.8;
  const mast = new T.Mesh(new T.BoxGeometry(0.42, mastH, 0.42), craneMat);
  mast.position.y = mastH / 2;
  crane.add(mast);
  const jibGroup = new T.Group();
  jibGroup.position.y = mastH - 0.25;
  const jibLen = Math.hypot(hx * 2, hz * 2) * 0.72;
  const jib = new T.Mesh(new T.BoxGeometry(jibLen, 0.26, 0.26), craneMat);
  jib.position.x = jibLen * 0.35;
  const counter = new T.Mesh(new T.BoxGeometry(1.1, 0.52, 0.52), steelMat);
  counter.position.x = -jibLen * 0.18;
  const cable = new T.Mesh(new T.CylinderGeometry(0.03, 0.03, 2.2, 5), steelMat);
  cable.position.set(jibLen * 0.48, -1.1, 0);
  jibGroup.add(jib, counter, cable);
  crane.add(jibGroup);
  rig.add(crane);

  // Dust puffs around perimeter (deterministic positions driven by normalized progress)
  const dustCount = 16;
  const dustGeo = new T.DodecahedronGeometry(0.55, 0);
  const dust = new T.InstancedMesh(dustGeo, dustMat, dustCount);
  dust.frustumCulled = false;
  rig.add(dust);

  // Handover completion ring on ground
  const ringGeo = new T.RingGeometry(Math.max(hx, hz) * 0.85, Math.max(hx, hz) * 1.05, 36).rotateX(-Math.PI / 2);
  const ring = new T.Mesh(ringGeo, ringMat);
  ring.position.y = 0.12;
  rig.add(ring);

  const dummy = new T.Object3D();
  function update(p) {
    // Scaffold rises 0.00->0.16, holds steady, retracts cleanly 0.86->0.98
    const rise = easeOutCubic(span(p, 0.0, 0.16));
    const drop = 1 - easeInOutCubic(span(p, 0.86, 0.98));
    const scY = Math.max(0.001, rise * drop);
    scaffold.visible = scY > 0.01;
    scaffold.scale.set(1, scY, 1);

    const craneRise = easeOutCubic(span(p, 0.04, 0.20));
    const craneDrop = 1 - easeInOutCubic(span(p, 0.84, 0.96));
    const cY = Math.max(0.001, craneRise * craneDrop);
    crane.visible = cY > 0.01;
    crane.scale.set(1, cY, 1);
    jibGroup.rotation.y = -0.55 + Math.sin(p * Math.PI * 3.2) * 0.65;
    cable.scale.y = 0.4 + 0.6 * Math.abs(Math.cos(p * Math.PI * 4.5));

    // Three deterministic dust bursts at foundation (0.12), walls (0.44), roof seat (0.78)
    const burst = (center, width) => {
      const k = (p - center) / width;
      return k >= 0 && k <= 1 ? k : -1;
    };
    const b0 = burst(0.06, 0.24), b1 = burst(0.40, 0.24), b2 = burst(0.74, 0.22);
    const activeK = b2 >= 0 ? b2 : b1 >= 0 ? b1 : b0;
    dust.visible = activeK >= 0;
    if (dust.visible) {
      const fade = Math.sin(activeK * Math.PI);
      dustMat.opacity = 0.65 * fade;
      for (let i = 0; i < dustCount; i++) {
        const ang = (i / dustCount) * Math.PI * 2 + (b2 >= 0 ? 0.5 : 0);
        const rad = 0.72 + activeK * 0.55;
        const px = Math.cos(ang) * hx * rad;
        const pz = Math.sin(ang) * hz * rad;
        const py = (b2 >= 0 ? h * 0.65 : 0.35) + activeK * 1.45 + (i % 3) * 0.18;
        const s = (0.45 + (i % 4) * 0.16) * (0.4 + activeK * 0.85) * fade;
        dummy.position.set(px, py, pz);
        dummy.rotation.set(ang, activeK * 2, i);
        dummy.scale.setScalar(Math.max(0.001, s));
        dummy.updateMatrix();
        dust.setMatrixAt(i, dummy.matrix);
      }
      dust.instanceMatrix.needsUpdate = true;
    }

    // 3b. Hot-asphalt reveal glow bar right along leading paving front (0.46 -> 0.78)
    const pk = span(p, 0.46, 0.78);
    hotEdge.visible = pk > 0.01 && pk < 0.99;
    if (hotEdge.visible) {
      placeAlongRoad(hotEdge, easeOutCubic(pk) * roadEnd, 0, 0.22);
      hotEdgeMat.opacity = Math.sin(pk * Math.PI) * 0.82;
    }

    // 3c. Post-paving inspection cars driving both lanes (0.78 -> 1.00)
    const ck = span(p, 0.78, 1.0);
    carA.visible = ck > 0.01 && ck < 0.99;
    carB.visible = ck > 0.12 && ck < 0.99;
    if (carA.visible) placeAlongRoad(carA, ck * roadEnd * 0.92, 1.35, 0.08);
    if (carB.visible) {
      placeAlongRoad(carB, (1 - span(p, 0.80, 1.0)) * roadEnd * 0.92, -1.35, 0.08);
      carB.rotation.y += Math.PI;
    }

    // Completion shimmer ring 0.88->1.00
    const rk = span(p, 0.88, 1.0);
    ring.visible = rk > 0.005 && rk < 0.995;
    if (ring.visible) {
      ring.scale.setScalar(0.85 + easeOutCubic(rk) * 0.55);
      ringMat.opacity = (1 - rk) * 0.75;
    }
  }

  function dispose() {
    rig.parent?.remove(rig);
    rig.traverse(o => { if (o.geometry) o.geometry.dispose(); });
    steelMat.dispose();
    railMat.dispose();
    craneMat.dispose();
    dustMat.dispose();
    ringMat.dispose();
  }

  return {rig, update, dispose};
}

/** Temporary 20s 5-stage construction FX: survey stakes, falling trees with leaf/dust puffs, excavator + bulldozer grading, gravel roadbed, paving dust, and launch celebration particles. */
function createDistrictFx(slotFrameObj, roadEnd) {
  const fx = new T.Group();
  fx.name = 'temp-district-build-fx';
  const disposables = [];
  const track = o => { disposables.push(o); return o; };

  // 0. Survey stakes & orange caution tape posts along both sides (Stage 0: 0.00 -> 0.55)
  const stakeCount = 12;
  const stakeGeo = track(new T.CylinderGeometry(0.08, 0.08, 1.35, 6));
  stakeGeo.translate(0, 0.675, 0);
  const stakeMat = track(new T.MeshStandardMaterial({color: 0xf97316, roughness: 0.6, transparent: true, opacity: 1}));
  const stakes = new T.InstancedMesh(stakeGeo, stakeMat, stakeCount);
  stakes.frustumCulled = false;
  fx.add(stakes);

  // 1. Clearing trees that wobble, fall 88 deg, and puff leaves/dust on impact (Stage 0: 0.02 -> 0.24)
  const treeCount = 16;
  const trunkMat = track(new T.MeshStandardMaterial({color: 0x6b4c35, roughness: 0.92}));
  const crownMat = track(new T.MeshStandardMaterial({color: 0x4b8f44, roughness: 0.88}));
  const trunkGeo = track(new T.CylinderGeometry(0.18, 0.28, 1.8, 7));
  trunkGeo.translate(0, 0.9, 0);
  const crownGeo = track(new T.ConeGeometry(1.35, 3.1, 7));
  crownGeo.translate(0, 3.0, 0);

  const clearingTrees = [];
  for (let i = 0; i < treeCount; i++) {
    const s = ((i + 0.4) / treeCount) * Math.max(24, roadEnd * 0.96);
    const [u, v, tu, tv] = slotFrameObj.road.at(s);
    const side = (i % 2 === 0 ? 1 : -1) * (3.0 + (i % 3) * 2.2);
    const lu = u + tu * 0.5;
    const lv = v + tv * 0.5 + side;
    const [wx, wz] = slotFrameObj.toWorld(lu, lv);
    const wy = slotFrameObj.y + slotFrameObj.localHeight(lu, lv);

    const tg = new T.Group();
    tg.position.set(wx, wy, wz);
    const tr = new T.Mesh(trunkGeo, trunkMat);
    const cr = new T.Mesh(crownGeo, crownMat);
    const sc = 0.82 + (i % 4) * 0.18;
    tg.scale.setScalar(sc);
    tg.add(tr, cr);
    fx.add(tg);
    clearingTrees.push({
      group: tg,
      wx, wy, wz,
      origScale: sc,
      start: 0.01 + (i / treeCount) * 0.13,
      dir: (i % 2 === 0 ? 1 : -1),
      yaw: (i * 1.15) % (Math.PI * 2)
    });
  }

  // Impact leaf/dust puffs at falling tree sites
  const impactPuffs = new T.InstancedMesh(
    track(new T.DodecahedronGeometry(0.65, 0)),
    track(new T.MeshStandardMaterial({color: 0xb89f74, roughness: 0.95, transparent: true, opacity: 0.75, depthWrite: false})),
    treeCount * 2
  );
  impactPuffs.frustumCulled = false;
  fx.add(impactPuffs);

  // 2. Dirt excavation mounds & gravel roadbed patches (Stage 1: 0.20 -> 0.54)
  const moundCount = 18;
  const dirtMat = track(new T.MeshStandardMaterial({color: 0x8c6239, roughness: 0.96, transparent: true, opacity: 0.95}));
  const moundGeo = track(new T.DodecahedronGeometry(1.15, 0));
  const mounds = new T.InstancedMesh(moundGeo, dirtMat, moundCount);
  mounds.frustumCulled = false;
  fx.add(mounds);

  // 2a. Yellow Excavator (leads the grading crew, swinging boom & bucket)
  const excavator = new T.Group();
  const excBodyMat = track(new T.MeshStandardMaterial({color: 0xeab308, roughness: 0.5}));
  const darkMat = track(new T.MeshStandardMaterial({color: 0x1e293b, roughness: 0.75}));
  const metalMat = track(new T.MeshStandardMaterial({color: 0x94a3b8, roughness: 0.45, metalness: 0.35}));
  const excTracks = new T.Mesh(track(new T.BoxGeometry(2.6, 0.55, 2.0)), darkMat);
  excTracks.position.y = 0.28;
  const excTurret = new T.Group();
  excTurret.position.y = 0.75;
  const excCab = new T.Mesh(track(new T.BoxGeometry(1.7, 1.15, 1.55)), excBodyMat);
  excCab.position.set(-0.2, 0.45, 0);
  const excGlass = new T.Mesh(track(new T.BoxGeometry(0.75, 0.7, 1.25)), darkMat);
  excGlass.position.set(0.32, 0.55, 0);
  const boomPivot = new T.Group();
  boomPivot.position.set(0.65, 0.4, 0);
  const boomArm = new T.Mesh(track(new T.BoxGeometry(2.1, 0.32, 0.32)), excBodyMat);
  boomArm.position.set(0.95, 0.65, 0);
  boomArm.rotation.z = 0.45;
  const bucket = new T.Mesh(track(new T.BoxGeometry(0.75, 0.55, 0.85)), metalMat);
  bucket.position.set(2.05, 0.15, 0);
  boomPivot.add(boomArm, bucket);
  excTurret.add(excCab, excGlass, boomPivot);
  excavator.add(excTracks, excTurret);
  excavator.visible = false;
  fx.add(excavator);

  // 2b. Orange Bulldozer / Road Paver (trails excavator, levels mounds & leads asphalt paving)
  const dozer = new T.Group();
  const bodyMat = track(new T.MeshStandardMaterial({color: 0xf97316, roughness: 0.55}));
  const dozerBody = new T.Mesh(track(new T.BoxGeometry(2.6, 1.05, 1.8)), bodyMat);
  dozerBody.position.y = 0.75;
  const dozerCab = new T.Mesh(track(new T.BoxGeometry(1.2, 0.95, 1.35)), darkMat);
  dozerCab.position.set(-0.3, 1.6, 0);
  const dozerBlade = new T.Mesh(track(new T.BoxGeometry(0.35, 1.0, 2.45)), metalMat);
  dozerBlade.position.set(1.65, 0.52, 0);
  dozer.add(dozerBody, dozerCab, dozerBlade);
  dozer.visible = false;
  fx.add(dozer);

  // 3. Travelling earth/paving dust cloud
  const dustCount = 24;
  const dustMat = track(new T.MeshStandardMaterial({color: 0xe6d4b3, roughness: 0.95, transparent: true, opacity: 0.68, depthWrite: false}));
  const dustGeo = track(new T.DodecahedronGeometry(0.95, 0));
  const dust = new T.InstancedMesh(dustGeo, dustMat, dustCount);
  dust.frustumCulled = false;
  fx.add(dust);

  // 4. Completion beacon rings & celebratory sparkles (Stage 4: 0.92 -> 1.00)
  const ringMat = track(new T.MeshBasicMaterial({color: 0x2dd4bf, transparent: true, opacity: 0, side: T.DoubleSide, depthWrite: false}));
  const ringGeo = track(new T.RingGeometry(4.2, 5.6, 36).rotateX(-Math.PI / 2));
  const ring = new T.Mesh(ringGeo, ringMat);
  fx.add(ring);

  const ring2Mat = track(new T.MeshBasicMaterial({color: 0xfbbf24, transparent: true, opacity: 0, side: T.DoubleSide, depthWrite: false}));
  const ring2 = new T.Mesh(ringGeo, ring2Mat);
  fx.add(ring2);

  // 4b. Hot-asphalt reveal glow bar right along the leading paving edge (0.46 -> 0.78)
  const hotEdgeMat = track(new T.MeshBasicMaterial({color: 0xffb84d, transparent: true, opacity: 0, side: T.DoubleSide, depthWrite: false}));
  const hotEdge = new T.Mesh(track(new T.PlaneGeometry(0.95, 7.2).rotateX(-Math.PI / 2)), hotEdgeMat);
  hotEdge.visible = false;
  fx.add(hotEdge);

  // 4c. Two inspection cars driving the newly paved boulevard (0.78 -> 1.00)
  function makeCar(hex) {
    const g = new T.Group();
    const carMat = track(new T.MeshStandardMaterial({color: hex, roughness: 0.35}));
    const glassMat = track(new T.MeshStandardMaterial({color: 0x1e293b, roughness: 0.2}));
    const body = new T.Mesh(track(new T.BoxGeometry(2.1, 0.55, 1.1)), carMat);
    body.position.y = 0.42;
    const cabin = new T.Mesh(track(new T.BoxGeometry(1.15, 0.45, 0.92)), glassMat);
    cabin.position.set(-0.1, 0.88, 0);
    g.add(body, cabin);
    g.visible = false;
    fx.add(g);
    return g;
  }
  const carA = makeCar(0xf8fafc);
  const carB = makeCar(0x38bdf8);

  const sparkCount = 24;
  const sparkMat = track(new T.MeshBasicMaterial({color: 0xfcd34d, transparent: true, opacity: 0, depthWrite: false}));
  const sparkGeo = track(new T.OctahedronGeometry(0.42, 0));
  const sparks = new T.InstancedMesh(sparkGeo, sparkMat, sparkCount);
  sparks.frustumCulled = false;
  fx.add(sparks);

  const dummy = new T.Object3D();
  function placeAlongRoad(obj, s, sideOffset = 0, bob = 0) {
    const [u, v, tu, tv] = slotFrameObj.road.at(Math.max(0, Math.min(roadEnd, s)));
    const [wx, wz] = slotFrameObj.toWorld(u, v + sideOffset);
    const wy = slotFrameObj.y + slotFrameObj.localHeight(u, v + sideOffset);
    const [wx2, wz2] = slotFrameObj.toWorld(u + tu, v + tv + sideOffset);
    obj.position.set(wx, wy + bob, wz);
    obj.rotation.y = Math.atan2(-(wz2 - wz), wx2 - wx);
  }

  function update(p) {
    // 0. Survey stakes pop up early (0.00 -> 0.08) and fade out during Stage 3 (0.64 -> 0.74)
    const stakeFade = 1 - span(p, 0.64, 0.74);
    stakes.visible = stakeFade > 0.01;
    if (stakes.visible) {
      stakeMat.opacity = stakeFade;
      for (let i = 0; i < stakeCount; i++) {
        const s = ((i + 0.5) / stakeCount) * roadEnd;
        const [u, v] = slotFrameObj.road.at(s);
        const side = (i % 2 === 0 ? 1 : -1) * 5.6;
        const [wx, wz] = slotFrameObj.toWorld(u, v + side);
        const wy = slotFrameObj.y + slotFrameObj.localHeight(u, v + side);
        const pop = easeOutBack(span(p, (i / stakeCount) * 0.06, (i / stakeCount) * 0.06 + 0.05));
        dummy.position.set(wx, wy, wz);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, Math.max(0.001, pop * stakeFade), 1);
        dummy.updateMatrix();
        stakes.setMatrixAt(i, dummy.matrix);
      }
      stakes.instanceMatrix.needsUpdate = true;
    }

    // 1. Clearing trees wobble, fall, and trigger impact puffs (p = 0.00 -> 0.25)
    let anyPuff = false;
    for (let i = 0; i < treeCount; i++) {
      const ct = clearingTrees[i];
      const fk = span(p, ct.start, ct.start + 0.085);
      if (p > ct.start + 0.135) {
        ct.group.visible = false;
      } else {
        ct.group.visible = true;
        ct.group.rotation.y = ct.yaw;
        if (fk <= 0) {
          ct.group.rotation.z = 0;
          ct.group.scale.setScalar(ct.origScale);
        } else {
          const wobble = fk < 0.24 ? Math.sin(fk * 48) * 0.09 : 0;
          const fall = fk < 0.22 ? 0 : Math.pow((fk - 0.22) / 0.78, 1.85);
          ct.group.rotation.z = ct.dir * (wobble + fall * (Math.PI * 0.48));
          const shrink = span(p, ct.start + 0.085, ct.start + 0.135);
          ct.group.scale.setScalar(ct.origScale * Math.max(0.001, 1 - shrink));
        }
      }
      // Impact puff right as tree hits ground
      const pk = span(p, ct.start + 0.065, ct.start + 0.13);
      for (let j = 0; j < 2; j++) {
        const idx = i * 2 + j;
        if (pk > 0.01 && pk < 0.99) {
          anyPuff = true;
          const sc = Math.sin(pk * Math.PI) * (0.7 + j * 0.4);
          dummy.position.set(ct.wx + ct.dir * (1.2 + j * 0.9), ct.wy + 0.35 + pk * 1.1, ct.wz + (j - 0.5) * 0.8);
          dummy.rotation.set(pk * 3, i, j);
          dummy.scale.setScalar(Math.max(0.001, sc));
        } else {
          dummy.position.set(0, -100, 0);
          dummy.scale.setScalar(0.001);
        }
        dummy.updateMatrix();
        impactPuffs.setMatrixAt(idx, dummy.matrix);
      }
    }
    impactPuffs.visible = anyPuff;
    if (anyPuff) impactPuffs.instanceMatrix.needsUpdate = true;

    // 2. Excavator (0.19 -> 0.50) & Bulldozer/Paver (0.24 -> 0.78)
    const ek = span(p, 0.19, 0.50);
    excavator.visible = ek > 0.01 && ek < 0.99;
    if (excavator.visible) {
      placeAlongRoad(excavator, easeOutCubic(ek) * roadEnd, 1.5, Math.abs(Math.sin(p * 60)) * 0.04);
      excTurret.rotation.y = Math.sin(p * 26) * 0.48;
      boomPivot.rotation.z = -0.18 + Math.sin(p * 34) * 0.24;
    }

    const dkVehicle = p < 0.50 ? span(p, 0.24, 0.50) : span(p, 0.48, 0.78);
    dozer.visible = (p >= 0.24 && p <= 0.78) && dkVehicle > 0.01 && dkVehicle < 0.99;
    if (dozer.visible) {
      const sPos = p < 0.50 ? easeOutCubic(span(p, 0.24, 0.50)) * roadEnd : easeOutCubic(span(p, 0.48, 0.78)) * roadEnd;
      placeAlongRoad(dozer, sPos, p < 0.50 ? -1.4 : 0, Math.abs(Math.sin(p * 70)) * 0.05);
      dozerBlade.position.y = 0.52 + Math.sin(p * 30) * 0.12;
    }

    // Excavation dirt mounds appear under excavator & flatten under bulldozer
    mounds.visible = p >= 0.18 && p <= 0.54;
    if (mounds.visible) {
      const fadeOut = 1 - span(p, 0.44, 0.54);
      dirtMat.opacity = 0.92 * fadeOut;
      for (let i = 0; i < moundCount; i++) {
        const s = ((i + 0.4) / moundCount) * roadEnd;
        const [u, v] = slotFrameObj.road.at(s);
        const side = (i % 2 === 0 ? 1 : -1) * (2.4 + (i % 3) * 1.5);
        const [wx, wz] = slotFrameObj.toWorld(u, v + side);
        const wy = slotFrameObj.y + slotFrameObj.localHeight(u, v + side);
        const appear = easeOutBack(span(p, 0.18 + (i / moundCount) * 0.15, 0.24 + (i / moundCount) * 0.15));
        const sc = Math.max(0.001, (0.75 + (i % 3) * 0.25) * appear * fadeOut);
        dummy.position.set(wx, wy + 0.18 * sc, wz);
        dummy.rotation.set(0, i * 0.9, 0);
        dummy.scale.set(sc * 1.45, sc * 0.55, sc * 1.25);
        dummy.updateMatrix();
        mounds.setMatrixAt(i, dummy.matrix);
      }
      mounds.instanceMatrix.needsUpdate = true;
    }

    // 3. Travelling earth/paving dust follows active work front
    const dk = p < 0.22 ? span(p, 0.04, 0.22) : p < 0.50 ? span(p, 0.22, 0.50) : span(p, 0.48, 0.78);
    dust.visible = dk > 0.01 && dk < 0.99 && p < 0.80;
    if (dust.visible) {
      const s = easeOutCubic(dk) * roadEnd;
      const [u, v, tu, tv] = slotFrameObj.road.at(s);
      const [wx, wz] = slotFrameObj.toWorld(u, v);
      const wy = slotFrameObj.y + slotFrameObj.localHeight(u, v);
      const fade = Math.sin(dk * Math.PI);
      dustMat.color.setHex(p < 0.50 ? 0xc29b6c : 0xf0e4c8);
      dustMat.opacity = 0.65 * fade;
      for (let i = 0; i < dustCount; i++) {
        const side = (i / (dustCount - 1) - 0.5) * 11.5;
        const trail = -((i * 1.37) % 5.5);
        const px = wx + (-tv * side + tu * trail);
        const pz = wz + (tu * side + tv * trail);
        const py = wy + 0.55 + Math.sin(p * 32 + i) * 0.45 + ((i % 3) * 0.3);
        const sc = (0.55 + (i % 4) * 0.24) * fade;
        dummy.position.set(px, py, pz);
        dummy.rotation.set(i, p * 6, i * 0.5);
        dummy.scale.setScalar(Math.max(0.001, sc));
        dummy.updateMatrix();
        dust.setMatrixAt(i, dummy.matrix);
      }
      dust.instanceMatrix.needsUpdate = true;
    }

    // 3b. Hot-asphalt reveal glow bar right along leading paving front (0.46 -> 0.78)
    const pk = span(p, 0.46, 0.78);
    hotEdge.visible = pk > 0.01 && pk < 0.99;
    if (hotEdge.visible) {
      placeAlongRoad(hotEdge, easeOutCubic(pk) * roadEnd, 0, 0.22);
      hotEdgeMat.opacity = Math.sin(pk * Math.PI) * 0.82;
    }

    // 3c. Post-paving inspection cars driving both lanes (0.78 -> 1.00)
    const ck = span(p, 0.78, 1.0);
    carA.visible = ck > 0.01 && ck < 0.99;
    carB.visible = ck > 0.12 && ck < 0.99;
    if (carA.visible) placeAlongRoad(carA, ck * roadEnd * 0.92, 1.35, 0.08);
    if (carB.visible) {
      placeAlongRoad(carB, (1 - span(p, 0.80, 1.0)) * roadEnd * 0.92, -1.35, 0.08);
      carB.rotation.y += Math.PI;
    }

    // 4. Completion waves + celebratory golden sparkles (0.92 -> 1.00)
    const rk = span(p, 0.92, 1.0);
    ring.visible = rk > 0.005 && rk < 0.995;
    ring2.visible = rk > 0.15 && rk < 0.995;
    sparks.visible = rk > 0.02 && rk < 0.99;
    const [cx, cz] = slotFrameObj.center;
    if (ring.visible) {
      ring.position.set(cx, slotFrameObj.y + 0.35, cz);
      ring.scale.setScalar(1.2 + easeOutCubic(rk) * 6.8);
      ringMat.opacity = (1 - rk) * 0.72;
    }
    if (ring2.visible) {
      const rk2 = span(p, 0.935, 1.0);
      ring2.position.set(cx, slotFrameObj.y + 0.42, cz);
      ring2.scale.setScalar(0.8 + easeOutCubic(rk2) * 5.2);
      ring2Mat.opacity = (1 - rk2) * 0.65;
    }
    if (sparks.visible) {
      sparkMat.opacity = Math.sin(rk * Math.PI);
      for (let i = 0; i < sparkCount; i++) {
        const ang = (i / sparkCount) * Math.PI * 2 + rk * 1.4;
        const rad = 3.5 + rk * (8 + (i % 4) * 3.5);
        const height = rk * (12 + (i % 5) * 2.5) - rk * rk * 6.5;
        dummy.position.set(cx + Math.cos(ang) * rad, slotFrameObj.y + 1.2 + Math.max(0, height), cz + Math.sin(ang) * rad);
        dummy.rotation.set(rk * 8 + i, ang, rk * 5);
        dummy.scale.setScalar(Math.max(0.001, (1 - rk * 0.5) * (0.7 + (i % 3) * 0.25)));
        dummy.updateMatrix();
        sparks.setMatrixAt(i, dummy.matrix);
      }
      sparks.instanceMatrix.needsUpdate = true;
    }
  }

  function dispose() {
    fx.parent?.remove(fx);
    for (const d of disposables) d.dispose?.();
  }

  return {fx, update, dispose};
}

export function createBuildAnimator({scene, audio = null, onProgress = null, onShadowDirty = null} = {}) {
  const jobs = new Map();
  let seq = 0;

  function fireMarkers(job, prevP, nextP) {
    if (nextP <= prevP || !audio) return;
    for (const m of job.markers) {
      if (prevP < m && nextP >= m) {
        if (m >= 0.999) audio.playChime?.();
        else audio.playClick?.();
      }
    }
  }

  /**
   * Animate a newly placed project building from foundation -> lower -> upper -> roof -> handover.
   * Restores every mesh's exact authored transform and disposes all temporary scaffolding at p = 1.
   */
  function animateProject({group, sign = null, post = null, stateOverlayName = null, label = 'Dự án mới', duration = 4.0, onComplete = null} = {}) {
    if (!group) return null;
    const id = 'proj-build-' + (++seq);
    const reduced = isReducedMotion();
    const totalDur = reduced ? 0.55 : duration;

    group.updateMatrixWorld(true);
    const bounds = new T.Box3().setFromObject(group);
    const centerWorld = new T.Vector3();
    bounds.getCenter(centerWorld);

    // Collect named stage groups emitted by buildProjectBuilding (fallback: whole group meshes)
    const stageNames = ['stage:foundation', 'stage:lower', 'stage:upper', 'stage:roof'];
    const stageObjs = {};
    for (const name of stageNames) {
      const found = group.getObjectByName(name);
      if (found) {
        stageObjs[name] = {
          obj: found,
          origPos: found.position.clone(),
          origScale: found.scale.clone(),
          origVis: found.visible
        };
      }
    }
    const hasStages = Object.keys(stageObjs).length > 0;
    const fallbackState = !hasStages ? {
      obj: group,
      origPos: group.position.clone(),
      origScale: group.scale.clone(),
      origVis: group.visible
    } : null;

    const signState = sign ? {obj: sign, origPos: sign.position.clone(), origScale: sign.scale.clone(), origVis: sign.visible} : null;
    const postState = post ? {obj: post, origPos: post.position.clone(), origScale: post.scale.clone(), origVis: post.visible} : null;

    const rig = createProjectRig(bounds, centerWorld);
    scene.add(rig.rig);

    const STAGES = [
      [0.00, 0.20, 'Đổ móng & Dựng giàn giáo'],
      [0.20, 0.48, 'Lên khung & Khối tầng dưới'],
      [0.48, 0.74, 'Hoàn thiện tầng trên & Kính'],
      [0.74, 0.88, 'Lợp mái & Cắm biển dự án'],
      [0.88, 1.00, 'Tháo giàn giáo & Bàn giao']
    ];
    const stageLabelFor = p => (STAGES.find(([a, b]) => p >= a && p <= b) || STAGES[STAGES.length - 1])[2];

    let finished = false;
    function restoreExact() {
      delete group.userData.buildAnimating;
      if (stateOverlayName) {
        const ov = scene.getObjectByName(stateOverlayName);
        if (ov) ov.visible = true;
      }
      for (const s of Object.values(stageObjs)) {
        s.obj.position.copy(s.origPos);
        s.obj.scale.copy(s.origScale);
        s.obj.visible = s.origVis;
      }
      if (fallbackState) {
        fallbackState.obj.position.copy(fallbackState.origPos);
        fallbackState.obj.scale.copy(fallbackState.origScale);
        fallbackState.obj.visible = fallbackState.origVis;
      }
      for (const s of [signState, postState]) if (s) {
        s.obj.position.copy(s.origPos);
        s.obj.scale.copy(s.origScale);
        s.obj.visible = s.origVis;
      }
    }

    function apply(p) {
      const k = clamp01(p);
      group.userData.buildAnimating = k < 1;
      if (stateOverlayName && k < 1) {
        const ov = scene.getObjectByName(stateOverlayName);
        if (ov) ov.visible = false;
      }
      rig.update(k);
      if (hasStages) {
        // Stage 0: Foundation settles cleanly
        const f = stageObjs['stage:foundation'];
        if (f) {
          const t = easeOutCubic(span(k, 0.02, 0.20));
          f.obj.visible = t > 0.005;
          f.obj.scale.set(f.origScale.x, Math.max(0.001, f.origScale.y * t), f.origScale.z);
          f.obj.position.copy(f.origPos);
        }
        // Stage 1: Lower storeys rise from foundation
        const lo = stageObjs['stage:lower'];
        if (lo) {
          const t = easeOutCubic(span(k, 0.16, 0.48));
          lo.obj.visible = t > 0.005;
          lo.obj.scale.set(lo.origScale.x, Math.max(0.001, lo.origScale.y * t), lo.origScale.z);
          lo.obj.position.copy(lo.origPos);
        }
        // Stage 2: Upper storeys + facade glazing + canopy rise from their seam
        const up = stageObjs['stage:upper'];
        if (up) {
          const t = easeOutCubic(span(k, 0.44, 0.74));
          up.obj.visible = t > 0.005;
          const baseY = up.obj.userData.stageBaseY ?? 0;
          const sy = Math.max(0.001, t);
          up.obj.scale.set(up.origScale.x, up.origScale.y * sy, up.origScale.z);
          up.obj.position.set(up.origPos.x, up.origPos.y + baseY * (1 - sy), up.origPos.z);
        }
        // Stage 3: Roof slabs & crown drop cleanly onto walls from above
        const rf = stageObjs['stage:roof'];
        if (rf) {
          const t = easeOutCubic(span(k, 0.70, 0.88));
          rf.obj.visible = t > 0.005;
          const sc = 0.94 + 0.06 * t;
          rf.obj.scale.set(rf.origScale.x * sc, rf.origScale.y * sc, rf.origScale.z * sc);
          rf.obj.position.set(rf.origPos.x, rf.origPos.y + (1 - t) * 1.5, rf.origPos.z);
        }
      } else if (fallbackState) {
        const t = easeOutCubic(span(k, 0.1, 0.86));
        fallbackState.obj.visible = t > 0.005;
        fallbackState.obj.scale.set(fallbackState.origScale.x, Math.max(0.001, fallbackState.origScale.y * t), fallbackState.origScale.z);
      }
      // Curb signboard pops up cleanly at roof completion
      const st = easeOutBack(span(k, 0.76, 0.90));
      for (const s of [signState, postState]) if (s) {
        s.obj.visible = st > 0.01;
        s.obj.scale.setScalar(Math.max(0.001, st));
      }
      if (k >= 1) restoreExact();
    }

    const job = {
      id,
      kind: 'project',
      label,
      duration: totalDur,
      elapsed: 0,
      p: 0,
      paused: false,
      markers: [0.16, 0.44, 0.72, 0.88, 1.0],
      seek(targetP) {
        const nextP = clamp01(targetP);
        job.p = nextP;
        job.elapsed = nextP * job.duration;
        apply(nextP);
        onShadowDirty?.();
        onProgress?.({id, kind: 'project', label, stageLabel: stageLabelFor(nextP), progress: nextP, done: nextP >= 1});
      },
      step(dt) {
        if (finished || job.paused) return false;
        const prevP = job.p;
        job.elapsed = Math.min(job.duration, job.elapsed + dt);
        job.p = clamp01(job.elapsed / job.duration);
        apply(job.p);
        fireMarkers(job, prevP, job.p);
        onProgress?.({id, kind: 'project', label, stageLabel: stageLabelFor(job.p), progress: job.p, done: job.p >= 1});
        if (job.p >= 1) {
          finish();
          return false;
        }
        return true;
      },
      cancel() {
        if (finished) return;
        finished = true;
        restoreExact();
        rig.dispose();
        jobs.delete(id);
        onShadowDirty?.();
        onProgress?.({id, kind: 'project', label, stageLabel: 'Hoàn tất', progress: 1, done: true});
      }
    };

    function finish() {
      if (finished) return;
      finished = true;
      restoreExact();
      rig.dispose();
      jobs.delete(id);
      onShadowDirty?.();
      onComplete?.();
    }

    apply(0);
    jobs.set(id, job);
    onProgress?.({id, kind: 'project', label, stageLabel: STAGES[0][2], progress: 0, done: false});
    return job;
  }

  /**
   * Animate a newly claimed Client District assembling in dependency order:
   * 0. Road & Sidewalk paving sweep -> 1. Ready pads & +NEW plots -> 2. Lamps & sprouting trees -> 3. Landmarks -> 4. Handover.
   */
  function animateDistrict({group, road = null, marks = null, frame = null, roadEnd = 70, label = 'Quận mới', duration = 20.0, onComplete = null} = {}) {
    if (!group) return null;
    const id = 'dist-build-' + (++seq);
    const reduced = isReducedMotion();
    const totalDur = reduced ? 0.6 : duration;

    const sweepMeshes = [];   // {mesh, origGeo, sweep}
    const propObjects = [];   // {obj, origPos, origScale, origVis, orderKey, stage}
    const instancedTrees = []; // {mesh, count, origMatrices, order}

    const box = new T.Box3();
    const m4 = new T.Matrix4(), pos = new T.Vector3(), quat = new T.Quaternion(), sc = new T.Vector3();

    // Helper: inspect a root (group or gate road) and categorize meshes for staged reveal
    function collectFrom(rootObj, isGateRoad = false) {
      if (!rootObj) return;
      rootObj.updateMatrixWorld(true);
      for (const child of rootObj.children) {
        // Never hide invisible picking volumes or hover overlays
        if (child.name?.startsWith('new-lot-hit:') || child.name?.startsWith('plot-hover:')) continue;
        if (child.isInstancedMesh) {
          const count = child.count;
          const origMatrices = new Array(count);
          const order = new Array(count);
          for (let i = 0; i < count; i++) {
            const mat = new T.Matrix4();
            child.getMatrixAt(i, mat);
            origMatrices[i] = mat;
            mat.decompose(pos, quat, sc);
            order[i] = {i, u: pos.x};
          }
          order.sort((a, b) => a.u - b.u);
          instancedTrees.push({mesh: child, count, origMatrices, order, isLamp: child.name === 'district-lamp-heads'});
          continue;
        }
        if (child.isMesh && child.geometry) {
          child.geometry.computeBoundingBox();
          const bb = child.geometry.boundingBox;
          const spanU = bb ? (bb.max.x - bb.min.x) : 0;
          const maxY = bb ? bb.max.y : 0;
          // Road / sidewalk / curb / merged strip meshes sweep progressively outward along u
          if (isGateRoad || spanU > 14 || child.name === 'district-approach-surface') {
            const sweep = buildSweepGeometry(child.geometry, (x, y, z) => {
              if (isGateRoad && frame) return frame.toLocal(x, z)[0];
              return x;
            });
            if (sweep) {
              sweepMeshes.push({mesh: child, origGeo: child.geometry, sweep, isGateRoad, isTall: maxY > 1.8});
              child.geometry = sweep.geo;
              continue;
            }
          }
          propObjects.push({
            obj: child,
            origPos: child.position.clone(),
            origScale: child.scale.clone(),
            origVis: child.visible,
            u: child.position.x,
            stage: maxY > 1.5 ? 2 : 1
          });
        } else if (child.isGroup) {
          // +NEW signboard groups
          propObjects.push({
            obj: child,
            origPos: child.position.clone(),
            origScale: child.scale.clone(),
            origVis: child.visible,
            u: child.position.x,
            stage: 1
          });
        }
      }
    }

    collectFrom(road, true);
    collectFrom(group, false);

    // Normalize prop u range for staggered reveal
    const uMin = Math.min(0, ...propObjects.map(o => o.u));
    const uMax = Math.max(roadEnd || 60, ...propObjects.map(o => o.u));
    const uSpan = Math.max(1, uMax - uMin);

    const marksState = marks ? {obj: marks, origPos: marks.position.clone(), origScale: marks.scale.clone(), origVis: marks.visible} : null;
    const fx = frame ? createDistrictFx(frame, roadEnd || 70) : null;
    if (fx) scene.add(fx.fx);

    const STAGES = [
      [0.00, 0.22, 'Giải phóng mặt bằng & Đốn cây'],
      [0.22, 0.48, 'Đào đất & San nền hạ tầng'],
      [0.48, 0.78, 'Trải nhựa & Xây dựng đường'],
      [0.78, 0.94, 'Dựng đèn, Trồng cây & Cắm mốc +NEW'],
      [0.94, 1.00, 'Hoàn thiện & Bàn giao quận mới']
    ];
    const stageLabelFor = p => (STAGES.find(([a, b]) => p >= a && p <= b) || STAGES[STAGES.length - 1])[2];

    let finished = false;
    function restoreExact() {
      for (const sm of sweepMeshes) {
        sm.mesh.geometry = sm.origGeo;
        sm.mesh.visible = true;
      }
      for (const po of propObjects) {
        po.obj.position.copy(po.origPos);
        po.obj.scale.copy(po.origScale);
        po.obj.visible = po.origVis;
      }
      for (const it of instancedTrees) {
        for (let i = 0; i < it.count; i++) it.mesh.setMatrixAt(i, it.origMatrices[i]);
        it.mesh.instanceMatrix.needsUpdate = true;
        it.mesh.visible = true;
      }
      if (marksState) {
        marksState.obj.position.copy(marksState.origPos);
        marksState.obj.scale.copy(marksState.origScale);
        marksState.obj.visible = marksState.origVis;
      }
    }

    function disposeTemps() {
      for (const sm of sweepMeshes) sm.sweep.geo.dispose();
      fx?.dispose();
    }

    function apply(p) {
      const k = clamp01(p);
      fx?.update(k);

      // Stage 2 (0.46 -> 0.80): Road, curbs, sidewalks & low pads sweep smoothly outward after grading
      // Tall merged meshes (lamp poles / lot bollards) reveal during Stage 3 (0.64 -> 0.86)
      const roadT = easeOutCubic(span(k, 0.46, 0.78));
      const tallT = easeOutCubic(span(k, 0.64, 0.86));
      for (const sm of sweepMeshes) {
        const t = sm.isGateRoad ? easeOutCubic(span(k, 0.36, 0.54)) : (sm.isTall ? tallT : roadT);
        sm.mesh.visible = t > 0.004;
        sm.sweep.setProgress(t);
      }

      // Stage 3 (0.68 -> 0.90): Lot number plates & +NEW signboards pop with Squash & Stretch
      for (const po of propObjects) {
        const frac = clamp01((po.u - uMin) / uSpan);
        const start = po.stage === 1 ? 0.68 + frac * 0.14 : 0.74 + frac * 0.14;
        const t = span(k, start, start + 0.085);
        const [xz, yy] = squashStretch(t);
        po.obj.visible = t > 0.01;
        po.obj.scale.set(po.origScale.x * xz, po.origScale.y * yy, po.origScale.z * xz);
      }

      // Stage 3b (0.74 -> 0.94): Trees & lamp heads sprout wave-by-wave with Squash & Stretch
      for (const it of instancedTrees) {
        const baseStart = it.isLamp ? 0.68 : 0.76;
        const n = it.count;
        for (let rank = 0; rank < n; rank++) {
          const idx = it.order[rank].i;
          const frac = n > 1 ? rank / (n - 1) : 0;
          const t = span(k, baseStart + frac * 0.14, baseStart + frac * 0.14 + 0.085);
          const [xz, yy] = squashStretch(t);
          it.origMatrices[idx].decompose(pos, quat, sc);
          sc.x *= xz; sc.y *= yy; sc.z *= xz;
          m4.compose(pos, quat, sc);
          it.mesh.setMatrixAt(idx, m4);
        }
        it.mesh.instanceMatrix.needsUpdate = true;
      }

      // Stage 4 (0.82 -> 0.96): District landmarks seat onto terrain with Squash & Stretch
      if (marksState) {
        const mt = span(k, 0.82, 0.96);
        const [xz, yy] = squashStretch(mt);
        marksState.obj.visible = mt > 0.01;
        marksState.obj.scale.set(marksState.origScale.x * xz, marksState.origScale.y * yy, marksState.origScale.z * xz);
      }

      if (k >= 1) restoreExact();
    }

    const job = {
      id,
      kind: 'district',
      label,
      duration: totalDur,
      elapsed: 0,
      p: 0,
      paused: false,
      markers: [0.22, 0.48, 0.78, 0.94, 1.0],
      seek(targetP) {
        const nextP = clamp01(targetP);
        job.p = nextP;
        job.elapsed = nextP * job.duration;
        apply(nextP);
        onShadowDirty?.();
        onProgress?.({id, kind: 'district', label, stageLabel: stageLabelFor(nextP), progress: nextP, done: nextP >= 1});
      },
      step(dt) {
        if (finished || job.paused) return false;
        const prevP = job.p;
        job.elapsed = Math.min(job.duration, job.elapsed + dt);
        job.p = clamp01(job.elapsed / job.duration);
        apply(job.p);
        fireMarkers(job, prevP, job.p);
        onProgress?.({id, kind: 'district', label, stageLabel: stageLabelFor(job.p), progress: job.p, done: job.p >= 1});
        if (job.p >= 1) {
          finish();
          return false;
        }
        return true;
      },
      cancel() {
        if (finished) return;
        finished = true;
        restoreExact();
        disposeTemps();
        jobs.delete(id);
        onShadowDirty?.();
        onProgress?.({id, kind: 'district', label, stageLabel: 'Hoàn tất', progress: 1, done: true});
      }
    };

    function finish() {
      if (finished) return;
      finished = true;
      restoreExact();
      disposeTemps();
      jobs.delete(id);
      onShadowDirty?.();
      onComplete?.();
    }

    apply(0);
    jobs.set(id, job);
    onProgress?.({id, kind: 'district', label, stageLabel: STAGES[0][2], progress: 0, done: false});
    return job;
  }

  let lastSec = null;
  function tick(nowSec) {
    if (!jobs.size) { lastSec = nowSec; return false; }
    const dt = lastSec == null ? 0.016 : Math.min(0.08, Math.max(0.001, nowSec - lastSec));
    lastSec = nowSec;
    let active = false;
    for (const job of [...jobs.values()]) {
      if (job.step(dt)) active = true;
    }
    return active || jobs.size > 0;
  }

  return {
    animateProject,
    animateDistrict,
    tick,
    hasActive: () => jobs.size > 0,
    getJobs: () => [...jobs.values()],
    cancelAll: () => { for (const j of [...jobs.values()]) j.cancel(); }
  };
}
