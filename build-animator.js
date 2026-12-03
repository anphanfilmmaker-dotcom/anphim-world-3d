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

/** Temporary travelling dust cloud & glowing beacon ring for district assembly. */
function createDistrictFx(slotFrameObj, roadEnd) {
  const fx = new T.Group();
  fx.name = 'temp-district-build-fx';
  const dustCount = 18;
  const dustMat = new T.MeshStandardMaterial({color: 0xf0e4c8, roughness: 0.95, transparent: true, opacity: 0.68, depthWrite: false});
  const dustGeo = new T.DodecahedronGeometry(0.85, 0);
  const dust = new T.InstancedMesh(dustGeo, dustMat, dustCount);
  dust.frustumCulled = false;
  fx.add(dust);

  const ringMat = new T.MeshBasicMaterial({color: 0x2dd4bf, transparent: true, opacity: 0, side: T.DoubleSide, depthWrite: false});
  const ringGeo = new T.RingGeometry(4.2, 5.4, 36).rotateX(-Math.PI / 2);
  const ring = new T.Mesh(ringGeo, ringMat);
  fx.add(ring);

  const dummy = new T.Object3D();
  function update(p) {
    // Paving dust follows leading road edge from p = 0.0 -> 0.34
    const pk = span(p, 0.0, 0.34);
    dust.visible = pk > 0.01 && pk < 0.99;
    if (dust.visible) {
      const s = easeOutCubic(pk) * roadEnd;
      const [u, v, tu, tv] = slotFrameObj.road.at(s);
      const [wx, wz] = slotFrameObj.toWorld(u, v);
      const wy = slotFrameObj.y + slotFrameObj.localHeight(u, v);
      const fade = Math.sin(pk * Math.PI);
      dustMat.opacity = 0.62 * fade;
      for (let i = 0; i < dustCount; i++) {
        const side = (i / (dustCount - 1) - 0.5) * 9.5;
        const trail = -((i * 1.37) % 4.5);
        const px = wx + (-tv * side + tu * trail);
        const pz = wz + (tu * side + tv * trail);
        const py = wy + 0.55 + Math.sin(p * 18 + i) * 0.4 + ((i % 3) * 0.3);
        const sc = (0.55 + (i % 4) * 0.22) * fade;
        dummy.position.set(px, py, pz);
        dummy.rotation.set(i, p * 4, i * 0.5);
        dummy.scale.setScalar(Math.max(0.001, sc));
        dummy.updateMatrix();
        dust.setMatrixAt(i, dummy.matrix);
      }
      dust.instanceMatrix.needsUpdate = true;
    }

    // Completion wave ring at district center from p = 0.90 -> 1.00
    const rk = span(p, 0.90, 1.0);
    ring.visible = rk > 0.005 && rk < 0.995;
    if (ring.visible) {
      const [cx, cz] = slotFrameObj.center;
      ring.position.set(cx, slotFrameObj.y + 0.35, cz);
      ring.scale.setScalar(1.2 + easeOutCubic(rk) * 6.5);
      ringMat.opacity = (1 - rk) * 0.68;
    }
  }

  function dispose() {
    fx.parent?.remove(fx);
    dustGeo.dispose();
    dustMat.dispose();
    ringGeo.dispose();
    ringMat.dispose();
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
  function animateDistrict({group, road = null, marks = null, frame = null, roadEnd = 70, label = 'Quận mới', duration = 4.6, onComplete = null} = {}) {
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
      [0.00, 0.32, 'Trải đường & Vỉa hè'],
      [0.32, 0.58, 'San nền lô đất & Cắm mốc +NEW'],
      [0.58, 0.82, 'Dựng đèn đường & Trồng cây xanh'],
      [0.82, 0.94, 'Hoàn thiện cảnh quan quận'],
      [0.94, 1.00, 'Bàn giao quận khách hàng mới']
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

      // Stage 0 (0.00 -> 0.34): Road, curbs, sidewalks & low pads sweep smoothly outward
      // Tall merged meshes (lamp poles / lot bollards) reveal during Stage 1/2 (0.28 -> 0.68)
      const roadT = easeOutCubic(span(k, 0.0, 0.34));
      const tallT = easeOutCubic(span(k, 0.28, 0.68));
      for (const sm of sweepMeshes) {
        const t = sm.isGateRoad ? easeOutCubic(span(k, 0.0, 0.14)) : (sm.isTall ? tallT : roadT);
        sm.mesh.visible = t > 0.004;
        sm.sweep.setProgress(t);
      }

      // Stage 1 (0.28 -> 0.60): Lot number plates & +NEW signboards pop sequentially down the boulevard
      for (const po of propObjects) {
        const frac = clamp01((po.u - uMin) / uSpan);
        const start = po.stage === 1 ? 0.28 + frac * 0.22 : 0.54 + frac * 0.18;
        const t = easeOutBack(span(k, start, start + 0.12));
        po.obj.visible = t > 0.01;
        po.obj.scale.set(po.origScale.x * Math.max(0.001, t), po.origScale.y * Math.max(0.001, t), po.origScale.z * Math.max(0.001, t));
      }

      // Stage 2 (0.50 -> 0.84): Trees & lamp heads sprout wave-by-wave along the district
      for (const it of instancedTrees) {
        const baseStart = it.isLamp ? 0.48 : 0.52;
        const n = it.count;
        for (let rank = 0; rank < n; rank++) {
          const idx = it.order[rank].i;
          const frac = n > 1 ? rank / (n - 1) : 0;
          const t = easeOutBack(span(k, baseStart + frac * 0.22, baseStart + frac * 0.22 + 0.12));
          it.origMatrices[idx].decompose(pos, quat, sc);
          const f = Math.max(0.0001, t);
          sc.multiplyScalar(f);
          m4.compose(pos, quat, sc);
          it.mesh.setMatrixAt(idx, m4);
        }
        it.mesh.instanceMatrix.needsUpdate = true;
      }

      // Stage 3 (0.76 -> 0.94): District landmarks seat onto terrain
      if (marksState) {
        const mt = easeOutCubic(span(k, 0.76, 0.94));
        marksState.obj.visible = mt > 0.01;
        marksState.obj.scale.set(marksState.origScale.x, Math.max(0.001, marksState.origScale.y * mt), marksState.origScale.z);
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
      markers: [0.18, 0.44, 0.70, 0.90, 1.0],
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
