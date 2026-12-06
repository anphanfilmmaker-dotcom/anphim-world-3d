/**
 * build-animator.js
 * Deterministic, reversible 3D construction assembly animator (animate-3d-construction skill).
 * Drives both New Project building assembly and New Client district construction from a single
 * normalized build clock p in [0, 1], with dependency-ordered structural stages, temporary
 * scaffolding/crane/dust effects, forward-only audio markers, reduced-motion support, and exact
 * restoration of authored transforms, geometries, instance matrices, shadows and picking at p = 1.
 */
import * as T from 'three';
import {GLTFLoader} from './vendor/GLTFLoader.js';
import {getStudioModelById} from './asset-pack-extractor.js?rev=146';

// Preloaded & normalized real GLB construction site assets (cached once for 60fps realtime playback)
const _glbLoader = new GLTFLoader();
const _siteAssets = {
  loaded: false, loading: false,
  fence: null, cone: null, oak: null, pine: null,
  concreteBarrier: null, stripedBarrier: null, barrel: null, crate: null,
  tractor: null, truck: null, sedan: null, suv: null
};
const _siteAssetListeners = [];

function normalizeGlbTemplate(root, targetSize, byLength = false, yawOffset = 0, castShadow = true) {
  root.updateMatrixWorld(true);
  const b = new T.Box3().setFromObject(root);
  const sz = b.getSize(new T.Vector3());
  const c = b.getCenter(new T.Vector3());
  const refDim = byLength ? Math.max(0.01, sz.x, sz.z) : Math.max(0.01, sz.y);
  const scale = targetSize / refDim;
  const wrapper = new T.Group();
  root.position.set(-c.x * scale, -b.min.y * scale, -c.z * scale);
  root.scale.setScalar(scale);
  root.traverse(o => {
    if (o.isMesh) {
      o.castShadow = castShadow;
      o.receiveShadow = true;
    }
  });
  const outer = new T.Group();
  wrapper.add(root);
  wrapper.rotation.y = yawOffset;
  outer.add(wrapper);
  return outer;
}

export function preloadConstructionAssets() {
  if (_siteAssets.loaded || _siteAssets.loading) return;
  _siteAssets.loading = true;
  const loadOne = (url, targetSize, byLength = false, yawOffset = 0, castShadow = true) => _glbLoader.loadAsync(url)
    .then(gltf => normalizeGlbTemplate(gltf.scene, targetSize, byLength, yawOffset, castShadow))
    .catch(() => null);
  Promise.all([
    loadOne('./models/kit/road_barier_2a.glb', 1.30, false, 0, false),
    loadOne('./models/kit/hazzard_cone_1.glb', 0.85, false, 0, false),
    loadOne('./assets/v23/kenney_nature-kit/tree_oak.glb', 4.6, false, 0, true),
    loadOne('./assets/v23/kenney_nature-kit/tree_pineTallA.glb', 5.2, false, 0, true),
    loadOne('./models/kit/road_barrier_1.glb', 1.10, false, 0, false),
    loadOne('./models/kit/road_barier_2a.glb', 1.25, false, 0, false),
    loadOne('./models/kit/traffic_barell_1.glb', 1.05, false, 0, false),
    loadOne('./models/kit/box.glb', 1.10, false, 0, false),
    loadOne('./models/kit/tractor-shovel.glb', 4.3, true, Math.PI / 2, true),
    loadOne('./models/kit/truck.glb', 5.4, true, Math.PI / 2, true),
    loadOne('./models/kit/sedan.glb', 3.5, true, Math.PI / 2, true),
    loadOne('./models/kit/suv-luxury.glb', 3.7, true, Math.PI / 2, true)
  ]).then(([fence, cone, oak, pine, concreteBarrier, stripedBarrier, barrel, crate, tractor, truck, sedan, suv]) => {
    Object.assign(_siteAssets, {
      fence, cone, oak, pine, concreteBarrier, stripedBarrier, barrel, crate, tractor, truck, sedan, suv,
      loaded: true, loading: false
    });
    while (_siteAssetListeners.length) _siteAssetListeners.shift()?.();
  });
}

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

/** Smooth organic timelapse rise (no cartoonish bounce) for district trees, lamps, and landmarks. */
function timelapseGrow(t) {
  const k = clamp01(t);
  if (k <= 0) return [0.001, 0.001];
  if (k >= 1) return [1, 1];
  const e = easeOutCubic(k);
  return [0.28 + e * 0.72, 0.001 + e * 0.999];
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

  // Real GLB perimeter barriers, corner cones & side supply crates around the building lot
  const lotProps = new T.Group();
  rig.add(lotProps);
  let rigDisposed = false;
  function mountLotProps() {
    if (rigDisposed || lotProps.children.length > 0) return;
    const bx = hx + 1.15, bz = hz + 1.15;
    if (_siteAssets.cone) {
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
        const cn = _siteAssets.cone.clone(true);
        cn.position.set(sx * bx, 0, sz * bz);
        lotProps.add(cn);
      }
    }
    if (_siteAssets.stripedBarrier) {
      for (const sz of [-1, 1]) {
        const sb = _siteAssets.stripedBarrier.clone(true);
        sb.position.set(0, 0, sz * bz);
        lotProps.add(sb);
      }
    }
    if (_siteAssets.concreteBarrier) {
      for (const sx of [-1, 1]) {
        const cb = _siteAssets.concreteBarrier.clone(true);
        cb.position.set(sx * bx, 0, 0);
        cb.rotation.y = Math.PI / 2;
        lotProps.add(cb);
      }
    }
    if (_siteAssets.crate) {
      for (const [cx0, cy0, cz0] of [[-bx - 0.9, 0, -1.0], [-bx - 0.9, 0, 0.2], [-bx - 0.9, 1.05, -0.4]]) {
        const cr = _siteAssets.crate.clone(true);
        cr.position.set(cx0, cy0, cz0);
        lotProps.add(cr);
      }
    }
  }
  if (_siteAssets.loaded) mountLotProps();
  else _siteAssetListeners.push(mountLotProps);

  const dummy = new T.Object3D();
  function update(p) {
    // Perimeter barriers & crates appear 0.00->0.10, retract 0.84->0.92
    const propSc = easeOutCubic(span(p, 0.0, 0.10)) * (1 - easeInOutCubic(span(p, 0.84, 0.92)));
    lotProps.visible = propSc > 0.01;
    if (lotProps.visible) lotProps.scale.set(1, propSc, 1);

    // Scaffold rises 0.12->0.26, holds steady, retracts cleanly 0.80->0.92
    const rise = easeOutCubic(span(p, 0.12, 0.26));
    const drop = 1 - easeInOutCubic(span(p, 0.80, 0.92));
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

    // Completion shimmer ring 0.90->1.00
    const rk = span(p, 0.90, 1.0);
    ring.visible = rk > 0.005 && rk < 0.995;
    if (ring.visible) {
      ring.scale.setScalar(0.85 + easeOutCubic(rk) * 0.55);
      ringMat.opacity = (1 - rk) * 0.75;
    }
  }

  function dispose() {
    rigDisposed = true;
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
  preloadConstructionAssets();
  const fx = new T.Group();
  fx.name = 'temp-district-build-fx';
  const disposables = [];
  const track = o => { disposables.push(o); return o; };
  let disposed = false;

  const excBodyMat = track(new T.MeshStandardMaterial({color: 0xf5b800, roughness: 0.42, metalness: 0.15}));
  const orangeMat = track(new T.MeshStandardMaterial({color: 0xf97316, roughness: 0.48, metalness: 0.1}));
  const darkMat = track(new T.MeshStandardMaterial({color: 0x1e293b, roughness: 0.72}));
  const glassMat = track(new T.MeshStandardMaterial({color: 0x0f172a, roughness: 0.18, metalness: 0.45}));
  const metalMat = track(new T.MeshStandardMaterial({color: 0x94a3b8, roughness: 0.38, metalness: 0.55}));
  const concreteMat = track(new T.MeshStandardMaterial({color: 0x64748b, roughness: 0.9}));
  const beaconMat = track(new T.MeshStandardMaterial({color: 0xfbbf24, emissive: 0xf59e0b, emissiveIntensity: 1.6, roughness: 0.3}));
  const redBeaconMat = track(new T.MeshStandardMaterial({color: 0xef4444, emissive: 0xdc2626, emissiveIntensity: 1.8, roughness: 0.3}));

  // Helper: place any object aligned along the district road centerline
  function placeAlongRoad(obj, s, sideOffset = 0, bob = 0) {
    const [u, v, tu, tv] = slotFrameObj.road.at(Math.max(0, Math.min(roadEnd, s)));
    const [wx, wz] = slotFrameObj.toWorld(u, v + sideOffset);
    const wy = slotFrameObj.y + slotFrameObj.localHeight(u, v + sideOffset);
    const [wx2, wz2] = slotFrameObj.toWorld(u + tu, v + tv + sideOffset);
    obj.position.set(wx, wy + bob, wz);
    obj.rotation.y = Math.atan2(-(wz2 - wz), wx2 - wx);
  }

  // 0. Full-District Perimeter Fencing (encloses BOTH the road AND all side lots!)
  const fenceGroup = new T.Group();
  const coneGroup = new T.Group();
  const clearingTreeGroup = new T.Group();
  fx.add(fenceGroup, coneGroup, clearingTreeGroup);

  const parcelHalfW = 17.5;
  const fenceSlots = [];
  // Left & Right outer district boundaries (full length)
  const sideFenceN = 6;
  for (const sideSign of [-1, 1]) {
    for (let i = 0; i < sideFenceN; i++) {
      const s = ((i + 0.5) / sideFenceN) * roadEnd;
      const holder = new T.Group();
      placeAlongRoad(holder, s, sideSign * parcelHalfW, 0);
      fenceGroup.add(holder);
      fenceSlots.push({holder, frac: i / sideFenceN, useConcrete: i % 2 === 0});
    }
  }
  // Back boundary (across end of district) & Front wings (flanking the road entrance)
  for (const off of [-14, -8.5, -3, 3, 8.5, 14]) {
    const backH = new T.Group();
    placeAlongRoad(backH, roadEnd + 1.2, off, 0);
    backH.rotation.y += Math.PI / 2;
    fenceGroup.add(backH);
    fenceSlots.push({holder: backH, frac: 0.85, useConcrete: Math.abs(off) > 5});
  }
  for (const off of [-14.5, -9.5, 9.5, 14.5]) {
    const frontH = new T.Group();
    placeAlongRoad(frontH, 0.8, off, 0);
    frontH.rotation.y += Math.PI / 2;
    fenceGroup.add(frontH);
    fenceSlots.push({holder: frontH, frac: 0.05, useConcrete: true});
  }

  // Hazard cones at outer corners + along road shoulders
  const coneSlots = [];
  for (const [s, off] of [
    [0.8, -parcelHalfW], [0.8, parcelHalfW], [roadEnd + 1.2, -parcelHalfW], [roadEnd + 1.2, parcelHalfW]
  ]) {
    const h = new T.Group();
    placeAlongRoad(h, s, off, 0);
    coneGroup.add(h);
    coneSlots.push({holder: h, frac: 0.05});
  }
  const roadConeN = 8;
  for (let i = 0; i < roadConeN; i++) {
    const s = ((i + 0.5) / roadConeN) * roadEnd;
    const side = (i % 2 === 0 ? 1 : -1) * 4.55;
    const holder = new T.Group();
    placeAlongRoad(holder, s, side, 0);
    coneGroup.add(holder);
    coneSlots.push({holder, frac: i / roadConeN});
  }

  const clearingTrees = [];
  const treeCount = 16;
  for (let i = 0; i < treeCount; i++) {
    const s = ((i + 0.35) / treeCount) * Math.max(24, roadEnd * 0.96);
    const [u, v, tu, tv] = slotFrameObj.road.at(s);
    const side = (i % 2 === 0 ? 1 : -1) * (2.6 + (i % 3) * 2.4);
    const lu = u + tu * 0.4;
    const lv = v + tv * 0.4 + side;
    const [wx, wz] = slotFrameObj.toWorld(lu, lv);
    const wy = slotFrameObj.y + slotFrameObj.localHeight(lu, lv);
    const holder = new T.Group();
    holder.position.set(wx, wy, wz);
    clearingTreeGroup.add(holder);
    clearingTrees.push({
      group: holder,
      wx, wy, wz,
      origScale: 0.85 + (i % 4) * 0.14,
      start: (i / treeCount) * 0.14,
      dir: (i % 2 === 0 ? 1 : -1),
      yaw: (i * 1.37) % (Math.PI * 2),
      isPine: i % 2 === 1
    });
  }

  // Populate real GLB models (immediately if cached, or as soon as preloader resolves)
  let populatedGlbs = false;
  function populateGlbProps() {
    if (disposed || populatedGlbs) return;
    const fbFenceGeo = !_siteAssets.fence ? track(new T.BoxGeometry(2.8, 1.15, 0.16)) : null;
    if (fbFenceGeo) fbFenceGeo.translate(0, 0.575, 0);
    const fbConeGeo = !_siteAssets.cone ? track(new T.ConeGeometry(0.28, 0.82, 8)) : null;
    if (fbConeGeo) fbConeGeo.translate(0, 0.41, 0);
    const fbTrunkGeo = (!_siteAssets.oak || !_siteAssets.pine) ? track(new T.CylinderGeometry(0.18, 0.28, 1.8, 7)) : null;
    if (fbTrunkGeo) fbTrunkGeo.translate(0, 0.9, 0);
    const fbCrownGeo = (!_siteAssets.oak || !_siteAssets.pine) ? track(new T.ConeGeometry(1.35, 3.1, 7)) : null;
    if (fbCrownGeo) fbCrownGeo.translate(0, 3.0, 0);
    const fbTrunkMat = fbTrunkGeo ? track(new T.MeshStandardMaterial({color: 0x6b4c35, roughness: 0.92})) : null;
    const fbCrownMat = fbCrownGeo ? track(new T.MeshStandardMaterial({color: 0x4b8f44, roughness: 0.88})) : null;

    for (const fs of fenceSlots) {
      fs.holder.clear();
      const proto = (fs.useConcrete && _siteAssets.concreteBarrier) ? _siteAssets.concreteBarrier : _siteAssets.fence;
      fs.holder.add(proto ? proto.clone(true) : new T.Mesh(fbFenceGeo, orangeMat));
    }
    for (const cs of coneSlots) {
      cs.holder.clear();
      cs.holder.add(_siteAssets.cone ? _siteAssets.cone.clone(true) : new T.Mesh(fbConeGeo, orangeMat));
    }
    for (const ct of clearingTrees) {
      ct.group.clear();
      const tpl = ct.isPine ? _siteAssets.pine : _siteAssets.oak;
      if (tpl) {
        ct.group.add(tpl.clone(true));
      } else {
        ct.group.add(new T.Mesh(fbTrunkGeo, fbTrunkMat), new T.Mesh(fbCrownGeo, fbCrownMat));
      }
    }
    if (_siteAssets.loaded) populatedGlbs = true;
  }
  populateGlbProps();
  if (!_siteAssets.loaded) _siteAssetListeners.push(populateGlbProps);

  // 1. Graded Earth Pad & Utility Trench Segments (signature of Gravity CGI timelapse 0:04-0:10)
  const padSegCount = 16;
  const dirtPadMat = track(new T.MeshStandardMaterial({color: 0xa68256, roughness: 0.96, transparent: true, opacity: 0.92}));
  const dirtPadGeo = track(new T.BoxGeometry(roadEnd / padSegCount + 0.8, 0.14, 9.2));
  const dirtPads = new T.InstancedMesh(dirtPadGeo, dirtPadMat, padSegCount);
  dirtPads.receiveShadow = true;
  dirtPads.frustumCulled = false;
  fx.add(dirtPads);

  const trenchMat = track(new T.MeshStandardMaterial({color: 0x5c4328, roughness: 0.98, transparent: true, opacity: 0.95}));
  const trenchGeo = track(new T.BoxGeometry(roadEnd / padSegCount + 0.3, 0.18, 1.15));
  const trenches = new T.InstancedMesh(trenchGeo, trenchMat, padSegCount);
  trenches.frustumCulled = false;
  fx.add(trenches);

  const moundCount = 16;
  const moundMat = track(new T.MeshStandardMaterial({color: 0x8c6239, roughness: 0.96, transparent: true, opacity: 0.95}));
  const moundGeo = track(new T.DodecahedronGeometry(1.05, 0));
  const mounds = new T.InstancedMesh(moundGeo, moundMat, moundCount);
  mounds.frustumCulled = false;
  fx.add(mounds);

  // 2a. Detailed Yellow Excavator (dual tracks, tilted cab, flashing beacon, 2-stage boom + stick + bucket)
  const excavator = new T.Group();
  const trackGeo = track(new T.BoxGeometry(2.9, 0.55, 0.52));
  const trL = new T.Mesh(trackGeo, darkMat); trL.position.set(0, 0.28, 0.82);
  const trR = new T.Mesh(trackGeo, darkMat); trR.position.set(0, 0.28, -0.82);
  const chassis = new T.Mesh(track(new T.BoxGeometry(2.1, 0.35, 1.4)), darkMat); chassis.position.y = 0.55;
  const excTurret = new T.Group();
  excTurret.position.y = 0.78;
  const excEngine = new T.Mesh(track(new T.BoxGeometry(2.1, 0.95, 1.65)), excBodyMat); excEngine.position.set(-0.35, 0.48, 0);
  const excCounter = new T.Mesh(track(new T.BoxGeometry(0.55, 0.88, 1.7)), darkMat); excCounter.position.set(-1.35, 0.48, 0);
  const excCab = new T.Mesh(track(new T.BoxGeometry(1.15, 1.15, 0.88)), excBodyMat); excCab.position.set(0.32, 0.72, 0.42);
  const excWindow = new T.Mesh(track(new T.BoxGeometry(0.85, 0.72, 0.92)), glassMat); excWindow.position.set(0.45, 0.82, 0.42);
  const excBeacon = new T.Mesh(track(new T.CylinderGeometry(0.11, 0.13, 0.22, 8)), beaconMat); excBeacon.position.set(0.15, 1.4, 0.42);
  const boomPivot = new T.Group();
  boomPivot.position.set(0.75, 0.55, -0.22);
  const boomArm = new T.Mesh(track(new T.BoxGeometry(2.2, 0.34, 0.34)), excBodyMat);
  boomArm.position.set(0.95, 0.78, 0); boomArm.rotation.z = 0.58;
  const stickPivot = new T.Group();
  stickPivot.position.set(1.85, 1.48, 0);
  const stickArm = new T.Mesh(track(new T.BoxGeometry(0.28, 1.85, 0.28)), excBodyMat);
  stickArm.position.set(0.25, -0.78, 0); stickArm.rotation.z = 0.32;
  const bucket = new T.Mesh(track(new T.BoxGeometry(0.85, 0.62, 0.92)), metalMat);
  bucket.position.set(0.65, -1.68, 0); bucket.rotation.z = -0.35;
  stickPivot.add(stickArm, bucket);
  boomPivot.add(boomArm, stickPivot);
  excTurret.add(excEngine, excCounter, excCab, excWindow, excBeacon, boomPivot);
  excavator.add(trL, trR, chassis, excTurret);
  excavator.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  excavator.visible = false;
  fx.add(excavator);

  // 2b. Detailed Orange Road Roller / Asphalt Paver (spinning steel drum, cab, beacon)
  const paver = new T.Group();
  const paverBody = new T.Mesh(track(new T.BoxGeometry(2.5, 0.92, 1.85)), orangeMat); paverBody.position.set(-0.4, 0.88, 0);
  const paverCab = new T.Mesh(track(new T.BoxGeometry(1.15, 0.98, 1.38)), glassMat); paverCab.position.set(-0.55, 1.72, 0);
  const paverRoof = new T.Mesh(track(new T.BoxGeometry(1.32, 0.14, 1.52)), orangeMat); paverRoof.position.set(-0.55, 2.25, 0);
  const paverBeacon = new T.Mesh(track(new T.CylinderGeometry(0.11, 0.13, 0.22, 8)), beaconMat); paverBeacon.position.set(-0.55, 2.42, 0);
  const drum = new T.Mesh(track(new T.CylinderGeometry(0.62, 0.62, 2.25, 14).rotateX(Math.PI / 2)), metalMat);
  drum.position.set(1.25, 0.62, 0);
  const wheelGeo = track(new T.CylinderGeometry(0.48, 0.48, 0.42, 12).rotateX(Math.PI / 2));
  const wRearL = new T.Mesh(wheelGeo, darkMat); wRearL.position.set(-1.15, 0.48, 0.92);
  const wRearR = new T.Mesh(wheelGeo, darkMat); wRearR.position.set(-1.15, 0.48, -0.92);
  paver.add(paverBody, paverCab, paverRoof, paverBeacon, drum, wRearL, wRearR);
  paver.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  paver.visible = false;
  fx.add(paver);

  // 2c. Detailed Yellow Lattice Tower Crane (4-leg open mast, jib, moving trolley, hook, red aviation beacon)
  const towerCrane = new T.Group();
  const craneBase = new T.Mesh(track(new T.BoxGeometry(2.6, 0.6, 2.6)), concreteMat); craneBase.position.y = 0.3;
  const mastH = 15.0;
  const legGeo = track(new T.BoxGeometry(0.16, mastH, 0.16));
  const mastGroup = new T.Group();
  for (const sx of [-0.45, 0.45]) for (const sz of [-0.45, 0.45]) {
    const leg = new T.Mesh(legGeo, excBodyMat);
    leg.position.set(sx, mastH * 0.5 + 0.5, sz);
    mastGroup.add(leg);
  }
  const rungGeoX = track(new T.BoxGeometry(0.95, 0.11, 0.11));
  const rungGeoZ = track(new T.BoxGeometry(0.11, 0.11, 0.95));
  for (let y = 1.8; y < mastH; y += 1.65) {
    const r1 = new T.Mesh(rungGeoX, excBodyMat); r1.position.set(0, y, 0.45);
    const r2 = new T.Mesh(rungGeoX, excBodyMat); r2.position.set(0, y, -0.45);
    const r3 = new T.Mesh(rungGeoZ, excBodyMat); r3.position.set(0.45, y, 0);
    const r4 = new T.Mesh(rungGeoZ, excBodyMat); r4.position.set(-0.45, y, 0);
    mastGroup.add(r1, r2, r3, r4);
  }
  const craneJibGroup = new T.Group();
  craneJibGroup.position.y = mastH + 0.5;
  const craneTopSpire = new T.Mesh(track(new T.ConeGeometry(0.55, 2.6, 4)), excBodyMat); craneTopSpire.position.y = 1.5;
  const craneTopLight = new T.Mesh(track(new T.SphereGeometry(0.18, 8, 8)), redBeaconMat); craneTopLight.position.y = 2.9;
  const jibLen = 15.5;
  const jibBottomL = new T.Mesh(track(new T.BoxGeometry(jibLen, 0.14, 0.14)), excBodyMat); jibBottomL.position.set(3.2, 0.15, 0.36);
  const jibBottomR = new T.Mesh(track(new T.BoxGeometry(jibLen, 0.14, 0.14)), excBodyMat); jibBottomR.position.set(3.2, 0.15, -0.36);
  const jibTop = new T.Mesh(track(new T.BoxGeometry(jibLen - 1.2, 0.14, 0.14)), excBodyMat); jibTop.position.set(3.2, 0.85, 0);
  const craneCab = new T.Mesh(track(new T.BoxGeometry(1.35, 1.25, 1.15)), glassMat); craneCab.position.set(0.75, -0.45, 0.72);
  const craneWeight = new T.Mesh(track(new T.BoxGeometry(2.1, 1.05, 1.15)), concreteMat); craneWeight.position.set(-4.1, 0.25, 0);
  const trolley = new T.Group();
  trolley.position.set(6.5, 0, 0);
  const trolleyBox = new T.Mesh(track(new T.BoxGeometry(0.85, 0.35, 0.85)), darkMat);
  const craneCable = new T.Mesh(track(new T.CylinderGeometry(0.04, 0.04, 5.5, 5)), darkMat); craneCable.position.y = -2.75;
  const craneLoad = new T.Mesh(track(new T.BoxGeometry(1.15, 0.55, 0.85)), orangeMat); craneLoad.position.y = -5.65;
  trolley.add(trolleyBox, craneCable, craneLoad);
  craneJibGroup.add(craneTopSpire, craneTopLight, jibBottomL, jibBottomR, jibTop, craneCab, craneWeight, trolley);
  towerCrane.add(craneBase, mastGroup, craneJibGroup);
  towerCrane.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  towerCrane.visible = false;
  fx.add(towerCrane);

  // 3. Soft Volumetric Stylized Cloud-Puff Dust Sprites (locked directly to active vehicle!)
  const dustCount = 24;
  const dustCanvas = document.createElement('canvas');
  dustCanvas.width = dustCanvas.height = 128;
  const dCtx = dustCanvas.getContext('2d');
  const radGrad = dCtx.createRadialGradient(64, 64, 6, 64, 64, 60);
  radGrad.addColorStop(0.0, 'rgba(255,255,255,0.92)');
  radGrad.addColorStop(0.45, 'rgba(255,255,255,0.52)');
  radGrad.addColorStop(0.80, 'rgba(255,255,255,0.14)');
  radGrad.addColorStop(1.0, 'rgba(255,255,255,0.0)');
  dCtx.fillStyle = radGrad;
  dCtx.fillRect(0, 0, 128, 128);
  const dustTex = track(new T.CanvasTexture(dustCanvas));
  const dustGroup = new T.Group();
  const dustSprites = [];
  for (let i = 0; i < dustCount; i++) {
    const sm = track(new T.SpriteMaterial({map: dustTex, color: 0xd6b585, transparent: true, opacity: 0, depthWrite: false}));
    const sp = new T.Sprite(sm);
    sp.visible = false;
    dustGroup.add(sp);
    dustSprites.push({sprite: sp, mat: sm, seed: i * 1.6180339});
  }
  fx.add(dustGroup);

  // 4. Completion Beacon Wave (subtle teal ground ripple, zero cartoonish sparkles)
  const ringMat = track(new T.MeshBasicMaterial({color: 0x2dd4bf, transparent: true, opacity: 0, side: T.DoubleSide, depthWrite: false}));
  const ringGeo = track(new T.RingGeometry(4.2, 5.4, 40).rotateX(-Math.PI / 2));
  const ring = new T.Mesh(ringGeo, ringMat);
  fx.add(ring);

  // 4b. Detailed Handover Cars (4 wheels, headlights, cabin glass)
  function makeCar(hex) {
    const g = new T.Group();
    const carMat = track(new T.MeshStandardMaterial({color: hex, roughness: 0.32, metalness: 0.15}));
    const body = new T.Mesh(track(new T.BoxGeometry(2.35, 0.54, 1.18)), carMat); body.position.y = 0.46;
    const cabin = new T.Mesh(track(new T.BoxGeometry(1.22, 0.46, 0.98)), glassMat); cabin.position.set(-0.12, 0.92, 0);
    const roof = new T.Mesh(track(new T.BoxGeometry(1.05, 0.08, 0.94)), carMat); roof.position.set(-0.12, 1.16, 0);
    const cWheelGeo = track(new T.CylinderGeometry(0.24, 0.24, 0.18, 10).rotateX(Math.PI / 2));
    for (const wx of [-0.72, 0.72]) for (const wz of [-0.56, 0.56]) {
      const wh = new T.Mesh(cWheelGeo, darkMat); wh.position.set(wx, 0.24, wz); g.add(wh);
    }
    const headLight = new T.Mesh(track(new T.BoxGeometry(0.08, 0.14, 0.92)), beaconMat); headLight.position.set(1.18, 0.48, 0);
    g.add(body, cabin, roof, headLight);
    g.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    g.visible = false;
    fx.add(g);
    return g;
  }
  const carA = makeCar(0xf8fafc);
  const carB = makeCar(0x38bdf8);

  // Instant mount of cached GLB vehicles + Entrance Roadblock + Roadside Staging Yard (OFF the road!)
  const roadblockGroup = new T.Group();
  const stagingGroup = new T.Group();
  const barrelGroup = new T.Group();
  fx.add(roadblockGroup, stagingGroup, barrelGroup);

  function mountCachedDistrictKit() {
    if (disposed) return;
    if (_siteAssets.sedan) {
      while (carA.children.length) carA.remove(carA.children[0]);
      carA.add(_siteAssets.sedan.clone(true));
    }
    if (_siteAssets.suv) {
      while (carB.children.length) carB.remove(carB.children[0]);
      carB.add(_siteAssets.suv.clone(true));
    }
    if (_siteAssets.tractor) {
      while (excavator.children.length) excavator.remove(excavator.children[0]);
      excavator.add(_siteAssets.tractor.clone(true));
    }
    // 1. Entrance Roadblock across district entry (2 Concrete Barriers + 1 Striped Barrier)
    if (roadblockGroup.children.length === 0 && (_siteAssets.concreteBarrier || _siteAssets.stripedBarrier)) {
      const [u0, v0, tu0, tv0] = slotFrameObj.road.at(1.4);
      const roadAngle = Math.atan2(-tv0, tu0);
      const entries = [
        { off: -2.2, proto: _siteAssets.concreteBarrier || _siteAssets.stripedBarrier },
        { off:  0.0, proto: _siteAssets.stripedBarrier || _siteAssets.concreteBarrier },
        { off:  2.2, proto: _siteAssets.concreteBarrier || _siteAssets.stripedBarrier }
      ];
      for (const e of entries) {
        if (!e.proto) continue;
        const m = e.proto.clone(true);
        const [wx, wz] = slotFrameObj.toWorld(u0, v0 + e.off);
        const wy = slotFrameObj.y + slotFrameObj.localHeight(u0, v0 + e.off);
        m.position.set(wx, wy, wz);
        m.rotation.y = roadAngle + Math.PI / 2;
        roadblockGroup.add(m);
      }
    }
    // 2. Corridor Warning Barrels along both sides of road
    if (barrelGroup.children.length === 0 && _siteAssets.barrel) {
      for (let i = 0; i < 8; i++) {
        const s = 4.5 + (i / 7) * Math.max(10, roadEnd - 8);
        const [u, v] = slotFrameObj.road.at(s);
        const side = (i % 2 === 0 ? 1 : -1) * 4.85;
        const [wx, wz] = slotFrameObj.toWorld(u, v + side);
        const wy = slotFrameObj.y + slotFrameObj.localHeight(u, v + side);
        const b = _siteAssets.barrel.clone(true);
        b.position.set(wx, wy, wz);
        barrelGroup.add(b);
      }
    }
    // 3. Roadside Staging Yard (Lot 1 side — OFF the road: Truck + Supply Crates + Barrels + Concrete Barriers)
    if (stagingGroup.children.length === 0) {
      const [us, vs, tus, tvs] = slotFrameObj.road.at(Math.min(12.0, roadEnd * 0.25));
      const ang = Math.atan2(-tvs, tus);
      const [sx, sz] = slotFrameObj.toWorld(us, vs + 10.5);
      const sy = slotFrameObj.y + slotFrameObj.localHeight(us, vs + 10.5);
      stagingGroup.position.set(sx, sy, sz);
      stagingGroup.rotation.y = ang;
      if (_siteAssets.truck) {
        const tr = _siteAssets.truck.clone(true);
        tr.position.set(0, 0, 0);
        stagingGroup.add(tr);
      }
      if (_siteAssets.crate) {
        for (const [cx0, cy0, cz0] of [[-3.4, 0, -1.2], [-3.4, 0, 0.2], [-3.4, 1.05, -0.5]]) {
          const cr = _siteAssets.crate.clone(true);
          cr.position.set(cx0, cy0, cz0);
          stagingGroup.add(cr);
        }
      }
      if (_siteAssets.barrel) {
        for (const [bx0, bz0] of [[3.2, -1.8], [3.2, 1.8]]) {
          const br = _siteAssets.barrel.clone(true);
          br.position.set(bx0, 0, bz0);
          stagingGroup.add(br);
        }
      }
    }
  }
  if (_siteAssets.loaded) mountCachedDistrictKit();
  else _siteAssetListeners.push(mountCachedDistrictKit);

  const dummy = new T.Object3D();

  function update(p) {
    const [cx, cz] = slotFrameObj.center;
    const pulseBeacon = 1.0 + Math.sin(p * 85) * 0.9;
    beaconMat.emissiveIntensity = pulseBeacon;
    redBeaconMat.emissiveIntensity = 1.0 + Math.sin(p * 55) * 1.1;

    // 0. Real GLB Construction Fences (0.00 -> 0.86) & Traffic Cones (0.06 -> 0.82)
    const fenceOut = 1 - easeOutCubic(span(p, 0.78, 0.86));
    fenceGroup.visible = fenceOut > 0.01;
    if (fenceGroup.visible) {
      for (const fs of fenceSlots) {
        const fin = easeOutCubic(span(p, fs.frac * 0.07, fs.frac * 0.07 + 0.05));
        const s = Math.max(0.001, fin * fenceOut);
        fs.holder.visible = s > 0.01;
        fs.holder.scale.set(s, s, s);
      }
    }

    const coneOut = 1 - easeOutCubic(span(p, 0.75, 0.83));
    coneGroup.visible = p >= 0.05 && coneOut > 0.01;
    if (coneGroup.visible) {
      for (const cs of coneSlots) {
        const cin = easeOutCubic(span(p, 0.05 + cs.frac * 0.10, 0.10 + cs.frac * 0.10));
        const s = Math.max(0.001, cin * coneOut);
        cs.holder.visible = s > 0.01;
        cs.holder.scale.set(s, s, s);
      }
    }

    // 1. Raw Forest Clearing (p = 0.00 -> 0.22): real GLB oak/pine trees smoothly thin & clear outward
    clearingTreeGroup.visible = p < 0.24;
    if (clearingTreeGroup.visible) {
      for (const ct of clearingTrees) {
        const clearT = span(p, ct.start, ct.start + 0.09);
        if (clearT >= 1) {
          ct.group.visible = false;
        } else {
          ct.group.visible = true;
          ct.group.rotation.y = ct.yaw;
          const sc = ct.origScale * Math.max(0.001, 1 - easeInOutCubic(clearT));
          ct.group.scale.set(sc, sc, sc);
        }
      }
    }

    // 1b. Graded Dirt Pad & Utility Trenches (appear 0.08 -> 0.30, covered by asphalt 0.28 -> 0.58)
    const roadSweepFront = easeOutCubic(span(p, 0.28, 0.58)) * roadEnd;
    const gradingFront = easeOutCubic(span(p, 0.08, 0.34)) * roadEnd;
    dirtPads.visible = p >= 0.08 && p <= 0.62;
    trenches.visible = p >= 0.12 && p <= 0.56;
    if (dirtPads.visible || trenches.visible) {
      const globalFade = 1 - span(p, 0.54, 0.62);
      dirtPadMat.opacity = 0.90 * globalFade;
      trenchMat.opacity = 0.92 * (1 - span(p, 0.48, 0.56));
      for (let i = 0; i < padSegCount; i++) {
        const s = ((i + 0.5) / padSegCount) * roadEnd;
        const [u, v, tu, tv] = slotFrameObj.road.at(s);
        const [wx, wz] = slotFrameObj.toWorld(u, v);
        const wy = slotFrameObj.y + slotFrameObj.localHeight(u, v);
        const [wx2, wz2] = slotFrameObj.toWorld(u + tu, v + tv);
        const yaw = Math.atan2(-(wz2 - wz), wx2 - wx);

        const padIn = clamp01((gradingFront - s + 5) / 6);
        const padCovered = 1 - clamp01((roadSweepFront - s + 2) / 5);
        const padSc = Math.max(0.001, padIn * padCovered * globalFade);
        dummy.position.set(wx, wy + 0.04, wz);
        dummy.rotation.set(0, yaw, 0);
        dummy.scale.set(1, padSc, padSc > 0.01 ? 1 : 0.001);
        dummy.updateMatrix();
        dirtPads.setMatrixAt(i, dummy.matrix);

        const trSc = Math.max(0.001, clamp01((gradingFront - s + 2) / 5) * padCovered * (1 - span(p, 0.42, 0.54)));
        dummy.position.set(wx, wy + 0.06, wz);
        dummy.scale.set(1, trSc, trSc > 0.01 ? 1 : 0.001);
        dummy.updateMatrix();
        trenches.setMatrixAt(i, dummy.matrix);
      }
      dirtPads.instanceMatrix.needsUpdate = true;
      trenches.instanceMatrix.needsUpdate = true;
    }

    // 1c. Soil Mounds alongside trenches (0.10 -> 0.38)
    mounds.visible = p >= 0.10 && p <= 0.38;
    if (mounds.visible) {
      const fadeOut = 1 - span(p, 0.28, 0.38);
      moundMat.opacity = 0.92 * fadeOut;
      for (let i = 0; i < moundCount; i++) {
        const s = ((i + 0.4) / moundCount) * roadEnd;
        const [u, v] = slotFrameObj.road.at(s);
        const side = (i % 2 === 0 ? 1 : -1) * (2.6 + (i % 3) * 1.4);
        const [wx, wz] = slotFrameObj.toWorld(u, v + side);
        const wy = slotFrameObj.y + slotFrameObj.localHeight(u, v + side);
        const appear = easeOutCubic(span(p, 0.10 + (i / moundCount) * 0.10, 0.16 + (i / moundCount) * 0.10));
        const sc = Math.max(0.001, (0.72 + (i % 3) * 0.22) * appear * fadeOut);
        dummy.position.set(wx, wy + 0.16 * sc, wz);
        dummy.rotation.set(0, i * 0.9, 0);
        dummy.scale.set(sc * 1.4, sc * 0.52, sc * 1.2);
        dummy.updateMatrix();
        mounds.setMatrixAt(i, dummy.matrix);
      }
      mounds.instanceMatrix.needsUpdate = true;
    }

    // 2a. Real GLB Tractor-Shovel (0.16 -> 0.42): grades dirt roadbed
    const ek = span(p, 0.16, 0.42);
    excavator.visible = ek > 0.01 && ek < 0.99;
    if (excavator.visible) {
      placeAlongRoad(excavator, easeInOutCubic(ek) * roadEnd, 1.1, Math.abs(Math.sin(p * 52)) * 0.025);
    }

    // 2b. Orange Road Roller / Paver (0.38 -> 0.68): leads hot-asphalt paving front
    const pk = span(p, 0.38, 0.68);
    paver.visible = pk > 0.01 && pk < 0.99;
    if (paver.visible) {
      placeAlongRoad(paver, easeInOutCubic(pk) * roadEnd, 0, Math.abs(Math.sin(p * 60)) * 0.02);
      drum.rotation.z = -p * 42;
    }

    // 2c. Entrance Roadblock (0.00 -> 0.84), Corridor Barrels (0.04 -> 0.84), & Roadside Staging Yard (0.12 -> 0.82)
    // (Tower crane removed from road center — cranes belong ONLY to building lots in animateProject!)
    towerCrane.visible = false;
    const rbIn = easeOutCubic(span(p, 0.0, 0.07));
    const rbOut = 1 - easeOutCubic(span(p, 0.78, 0.84));
    const rbSc = rbIn * rbOut;
    roadblockGroup.visible = rbSc > 0.01;
    if (roadblockGroup.visible) roadblockGroup.scale.set(1, rbSc, 1);

    const brSc = easeOutCubic(span(p, 0.04, 0.12)) * rbOut;
    barrelGroup.visible = brSc > 0.01;
    if (barrelGroup.visible) barrelGroup.scale.set(1, brSc, 1);

    const stSc = easeOutCubic(span(p, 0.12, 0.22)) * (1 - easeOutCubic(span(p, 0.76, 0.83)));
    stagingGroup.visible = stSc > 0.01;
    if (stagingGroup.visible) stagingGroup.scale.setScalar(stSc);

    // 3. Soft Cloud-Puff Dust locked 100% to Tractor-Shovel (0.16->0.42) & Road Roller (0.38->0.68)
    const activeExc = ek > 0.01 && ek < 0.99;
    const activePav = pk > 0.01 && pk < 0.99;
    dustGroup.visible = activeExc || activePav;
    if (dustGroup.visible) {
      const srcPos = activePav ? paver.position : excavator.position;
      const srcS = easeInOutCubic(activePav ? pk : ek) * roadEnd;
      const [, , tu, tv] = slotFrameObj.road.at(Math.max(0, Math.min(roadEnd, srcS)));
      const [wx0, wz0] = slotFrameObj.toWorld(0, 0);
      const [wx1, wz1] = slotFrameObj.toWorld(tu, tv);
      const fLen = Math.hypot(wx1 - wx0, wz1 - wz0) || 1;
      const fxDir = (wx1 - wx0) / fLen, fzDir = (wz1 - wz0) / fLen;
      const rxDir = -fzDir, rzDir = fxDir;
      const tint = activePav ? 0xebe6db : 0xd5b382;
      const envFade = Math.sin((activePav ? pk : ek) * Math.PI);

      for (let i = 0; i < dustSprites.length; i++) {
        const d = dustSprites[i];
        const age = (p * 11.5 + d.seed) % 1.0; // Continuous deterministic puff lifecycle 0->1
        const trail = -1.2 - age * 4.4;
        const spread = (Math.sin(d.seed * 7.3) * 1.45) * (0.45 + age * 1.15);
        const rise = 0.45 + easeOutCubic(age) * 2.4 + Math.sin(d.seed * 3.1) * 0.25;
        d.sprite.visible = true;
        d.sprite.position.set(
          srcPos.x + fxDir * trail + rxDir * spread,
          srcPos.y + rise,
          srcPos.z + fzDir * trail + rzDir * spread
        );
        const sc = (0.95 + easeOutCubic(age) * 2.35) * (0.85 + (i % 3) * 0.18);
        d.sprite.scale.set(sc, sc, 1);
        d.mat.color.setHex(tint);
        d.mat.opacity = Math.sin(age * Math.PI) * 0.42 * envFade;
      }
    }

    // 4. Handover Cars driving finished boulevard (0.84 -> 1.00, after roadblock clears!)
    const ck = span(p, 0.84, 1.0);
    carA.visible = ck > 0.01 && ck < 0.99;
    carB.visible = ck > 0.14 && ck < 0.99;
    if (carA.visible) placeAlongRoad(carA, easeInOutCubic(ck) * roadEnd * 0.92, 1.35, 0.04);
    if (carB.visible) {
      placeAlongRoad(carB, (1 - easeInOutCubic(span(p, 0.86, 1.0))) * roadEnd * 0.92, -1.35, 0.04);
      carB.rotation.y += Math.PI;
    }

    // 5. Handover ring disabled (clean realistic finish without neon cyan disc)
    ring.visible = false;
  }

  function dispose() {
    disposed = true;
    fx.parent?.remove(fx);
    for (const d of disposables) d.dispose?.();
  }

  return {fx, update, dispose};
}

export function createBuildAnimator({scene, audio = null, onProgress = null, onShadowDirty = null} = {}) {
  preloadConstructionAssets();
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
  function animateProject({group, sign = null, post = null, stateOverlayName = null, label = 'Dự án mới', duration = 8.0, onComplete = null} = {}) {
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
  function animateDistrict({group, road = null, marks = null, frame = null, roadEnd = 70, label = 'Quận mới', duration = 15.0, onComplete = null} = {}) {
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
      [0.00, 0.24, 'Giải phóng mặt bằng & San nền'],
      [0.24, 0.58, 'Trải nhựa, Bó vỉa & Vỉa hè'],
      [0.58, 0.84, 'Dựng tháp cẩu, Đèn & Cây xanh'],
      [0.84, 1.00, 'Thu cẩu, Thông xe & Bàn giao']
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

      // Stage 2 (0.20 -> 0.58): Road, curbs, sidewalks & low pads sweep smoothly outward
      // Tall merged meshes (lamp poles / lot bollards) grow smoothly during Stage 3 (0.48 -> 0.78)
      const roadT = easeOutCubic(span(k, 0.28, 0.58));
      const tallT = easeOutCubic(span(k, 0.48, 0.78));
      for (const sm of sweepMeshes) {
        const t = sm.isGateRoad ? easeOutCubic(span(k, 0.20, 0.38)) : (sm.isTall ? tallT : roadT);
        sm.mesh.visible = t > 0.004;
        sm.sweep.setProgress(t);
      }

      // Stage 3 (0.50 -> 0.80): Lot number plates & +NEW signboards rise smoothly (timelapseGrow)
      for (const po of propObjects) {
        const frac = clamp01((po.u - uMin) / uSpan);
        const start = po.stage === 1 ? 0.50 + frac * 0.16 : 0.56 + frac * 0.16;
        const t = span(k, start, start + 0.10);
        const [xz, yy] = timelapseGrow(t);
        po.obj.visible = t > 0.01;
        po.obj.scale.set(po.origScale.x * xz, po.origScale.y * yy, po.origScale.z * xz);
      }

      // Stage 3b (0.54 -> 0.84): Trees & lamp heads grow organically along the boulevard
      for (const it of instancedTrees) {
        const baseStart = it.isLamp ? 0.50 : 0.56;
        const n = it.count;
        for (let rank = 0; rank < n; rank++) {
          const idx = it.order[rank].i;
          const frac = n > 1 ? rank / (n - 1) : 0;
          const t = span(k, baseStart + frac * 0.16, baseStart + frac * 0.16 + 0.10);
          const [xz, yy] = timelapseGrow(t);
          it.origMatrices[idx].decompose(pos, quat, sc);
          sc.x *= xz; sc.y *= yy; sc.z *= xz;
          m4.compose(pos, quat, sc);
          it.mesh.setMatrixAt(idx, m4);
        }
        it.mesh.instanceMatrix.needsUpdate = true;
      }

      // Stage 4 (0.72 -> 0.88): District landmarks rise cleanly onto terrain
      if (marksState) {
        const mt = span(k, 0.72, 0.88);
        const [xz, yy] = timelapseGrow(mt);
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
      markers: [0.24, 0.58, 0.84, 1.0],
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
    const dt = lastSec == null ? 0.016 : Math.min(0.5, Math.max(0, nowSec - lastSec));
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
