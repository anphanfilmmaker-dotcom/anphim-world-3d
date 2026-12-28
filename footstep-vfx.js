/**
 * footstep-vfx.js
 * Pure WebGPU TSL 2D Stylized Footstep & Running VFX System (Three.js r186):
 *  1. 2D Stylized Sand Footprints (1 draw call, 72 pooled slope-aligned decals):
 *     Crisp alternating Left/Right 2D SDF shoe impressions with recessed warm-tan shade
 *     and sunlit sand rim, stamped cleanly along beach sand & fading softly over 10s.
 *  2. 2D Stylized Running Step Dust Puffs & Anime Kick-Burst Arcs (1 draw call, 72 pooled 2D billboards):
 *     Ghibli/Zelda-style scalloped 2D dust clouds + kinetic speed-step kick bursts synced
 *     rhythmically to each running stride, auto-tinted to sand / grass / road / snow!
 */
import * as T from 'three';
import {
  Fn, uv, vec2, vec3, vec4, float, attribute,
  length, clamp, smoothstep, mix, max, min, abs, sin, cos, atan, pow
} from 'three/tsl';

const MAX_PRINTS = 72;
const MAX_PUFFS  = 72;

export function createFootstepVfxTSL(scene) {
  const root = new T.Group();
  root.name = 'player-footstep-vfx-2d';
  root.userData.keepInArrivalZone = true;
  root.userData.notLamp = true;
  root.userData.studioPassThrough = true;
  scene.add(root);

  // =========================================================================
  // 1. 2D STYLIZED SAND FOOTPRINTS (1 Draw Call, Pure Vector TSL SDF!)
  // =========================================================================
  const printGeo = new T.PlaneGeometry(1, 1);
  printGeo.rotateX(-Math.PI / 2); // Local +Z = forward (toe), +X = right, +Y = terrain normal

  const printMetaArr = new Float32Array(MAX_PRINTS * 4); // (ageNorm 0..1, side -1/+1, wetness 0..1, active 0/1)
  const printMetaAttr = new T.InstancedBufferAttribute(printMetaArr, 4);
  printMetaAttr.setUsage(T.DynamicDrawUsage);
  printGeo.setAttribute('aPrintMeta', printMetaAttr);

  const printMat = new T.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4
  });
  printMat.userData = { notLamp: true, noDedup: true, dynamicMaterial: true };

  const evalFootprint2D = Fn(() => {
    const meta = attribute('aPrintMeta', 'vec4');
    const age = clamp(meta.x, 0.0, 1.0);
    const side = meta.y;       // -1 = left foot, +1 = right foot
    const wet = meta.z;        // 0 = dry golden sand, 1 = damp shoreline sand
    const alive = meta.w;

    // uv.y = 0 -> +Z (toe forward in rotated PlaneGeometry? Wait: PlaneGeometry.rotateX(-PI/2):
    // top (uv.y=1) maps to -Z, bottom (uv.y=0) maps to +Z -> flip v so +v = forward toe!)
    const px = uv().x.sub(0.5).mul(2.0).mul(side); // mirror arch cleanly for Left vs Right foot!
    const py = float(0.5).sub(uv().y).mul(2.0);    // +1 = toe (+Z), -1 = heel (-Z)

    // Stylized 2D shoe sole SDF: smooth forefoot oval + pinched inner arch + rounded heel cup
    const foreP = vec2(px.sub(0.03).div(0.46), py.sub(0.30).div(0.52));
    const dFore = length(foreP).sub(1.0);

    const heelP = vec2(px.add(0.02).div(0.36), py.add(0.46).div(0.38));
    const dHeel = length(heelP).sub(1.0);

    // Bridge arch connecting forefoot & heel (indented cleanly on the inner edge px < 0)
    const archX = px.sub(0.08).div(0.30);
    const archY = py.add(0.08).div(0.42);
    const dArch = length(vec2(archX, archY)).sub(1.0);

    // Smooth union (k = 0.22) for an organic, super-readable 2D footprint silhouette!
    const k = float(0.24);
    const h1 = clamp(float(0.5).add(dHeel.sub(dFore).mul(0.5).div(k)), 0.0, 1.0);
    const dFH = mix(dHeel, dFore, h1).sub(k.mul(h1).mul(float(1.0).sub(h1)));
    const h2 = clamp(float(0.5).add(dArch.sub(dFH).mul(0.5).div(k)), 0.0, 1.0);
    const sdf = mix(dArch, dFH, h2).sub(k.mul(h2).mul(float(1.0).sub(h2)));

    // Crisp 2D pressed interior + soft sunlit raised sand rim around the sole edge
    const inside = float(1.0).sub(smoothstep(-0.08, 0.08, sdf));
    const innerDepth = float(1.0).sub(smoothstep(-0.55, 0.04, sdf));
    const rimBand = smoothstep(-0.02, 0.14, sdf).mul(float(1.0).sub(smoothstep(0.14, 0.34, sdf)));

    // Warm recessed sand shadow color (darker on damp shoreline sand) + sunlit rim highlight
    const dryShade = vec3(0.55, 0.42, 0.24);
    const wetShade = vec3(0.36, 0.27, 0.16);
    const soleDeep = mix(dryShade, wetShade, wet);
    const soleEdge = mix(vec3(0.70, 0.56, 0.35), vec3(0.48, 0.37, 0.23), wet);
    const rimCol   = mix(vec3(1.00, 0.94, 0.78), vec3(0.84, 0.75, 0.56), wet);

    const col = mix(mix(soleEdge, soleDeep, innerDepth), rimCol, rimBand.mul(0.85));

    // Lifecycle fade: snappy stamp-in (0..0.06), steady crisp hold, smooth fade-out (0.62..1.0)
    const fadeIn = smoothstep(0.0, 0.05, age);
    const fadeOut = float(1.0).sub(smoothstep(0.58, 1.0, age));
    const alpha = inside.mul(0.68).add(rimBand.mul(0.36)).mul(fadeIn).mul(fadeOut).mul(alive);

    return vec4(col, clamp(alpha, 0.0, 0.85));
  })();

  printMat.colorNode = evalFootprint2D.xyz;
  printMat.opacityNode = evalFootprint2D.w;

  const printMesh = new T.InstancedMesh(printGeo, printMat, MAX_PRINTS);
  printMesh.name = 'sand-footprints-2d';
  printMesh.frustumCulled = false;
  printMesh.renderOrder = 4;
  printMesh.castShadow = false;
  printMesh.receiveShadow = false;
  printMesh.userData.keepInArrivalZone = true;
  printMesh.userData.notLamp = true;
  printMesh.userData.studioPassThrough = true;
  root.add(printMesh);

  // =========================================================================
  // 2. 2D STYLIZED RUNNING STEP DUST PUFFS & SPEED-BURST ARCS (1 Draw Call!)
  // =========================================================================
  const puffGeo = new T.PlaneGeometry(1, 1);

  const puffMetaArr = new Float32Array(MAX_PUFFS * 4); // (ageNorm 0..1, kind 0=cloud/1=arc, seed 0..1, intensity 0..1)
  const puffMetaAttr = new T.InstancedBufferAttribute(puffMetaArr, 4);
  puffMetaAttr.setUsage(T.DynamicDrawUsage);
  puffGeo.setAttribute('aPuffMeta', puffMetaAttr);

  const puffColArr = new Float32Array(MAX_PUFFS * 3); // surface-matched earthy tint RGB
  const puffColAttr = new T.InstancedBufferAttribute(puffColArr, 3);
  puffColAttr.setUsage(T.DynamicDrawUsage);
  puffGeo.setAttribute('aPuffCol', puffColAttr);

  const puffMat = new T.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide
  });
  puffMat.userData = { notLamp: true, noDedup: true, dynamicMaterial: true };

  const evalRunPuff2D = Fn(() => {
    const meta = attribute('aPuffMeta', 'vec4');
    const tint = attribute('aPuffCol', 'vec3');
    const age = clamp(meta.x, 0.0, 1.0);
    const kind = meta.y;      // 0 = 2D painterly Ghibli dust cloud puff, 1 = 2D stylized speed-kick crescent + motes
    const seed = meta.z;
    const inten = meta.w;

    const p = uv().sub(0.5).mul(2.0); // [-1, 1]
    const r = length(p);
    const ang = atan(p.y, p.x);

    // --- Kind 0: Stylized 2D Scalloped Painterly Dust Puff (Zelda Wind Waker / Ghibli 2D cloud!) ---
    const lobeAngle = ang.mul(5.0).add(seed.mul(6.28318)).add(age.mul(1.4));
    const lobe2 = ang.mul(3.0).sub(seed.mul(4.1)).sub(age.mul(0.9));
    const radiusMod = float(0.68)
      .add(sin(lobeAngle).mul(0.11))
      .add(cos(lobe2).mul(0.08));
    // Soft hollowing center as puff dissipates (classic 2D anime smoke dissipation!)
    const outerMask = float(1.0).sub(smoothstep(radiusMod.sub(0.22), radiusMod.add(0.08), r));
    const dissolveHole = smoothstep(age.mul(0.58).sub(0.18), age.mul(0.75).add(0.05), r);
    const cloudAlpha = outerMask.mul(mix(float(1.0), dissolveHole, smoothstep(0.32, 0.92, age)));

    // Crisp 2D top-lit / bottom-shaded cel gradient inside the cloud puff!
    const topLit = clamp(p.y.mul(0.45).add(0.58), 0.0, 1.0);
    const cloudCol = mix(tint.mul(0.76), tint.mul(1.12), topLit);

    // --- Kind 1: Stylized 2D Speed-Kick Crescent Burst + Kicked Motes (anime sprint kick!) ---
    const ringR = mix(float(0.22), float(0.78), pow(age, 0.65));
    const ringW = mix(float(0.18), float(0.06), age);
    const ring = float(1.0).sub(smoothstep(0.0, ringW, abs(r.sub(ringR))));
    // Taper into an energetic upper-backward 2D crescent arc (not a closed circle!)
    const arcMask = smoothstep(-0.25, 0.35, p.y.add(0.20));
    const arcAlpha = ring.mul(arcMask).mul(0.90);
    // 2 tiny 2D pebble/sand kick specks flying outward
    const m1 = float(1.0).sub(smoothstep(0.06, 0.13, length(p.sub(vec2(mix(0.15, 0.65, age), mix(0.05, 0.42, age))))));
    const m2 = float(1.0).sub(smoothstep(0.05, 0.11, length(p.sub(vec2(mix(-0.18, -0.58, age), mix(0.10, 0.52, age))))));
    const kickAlpha = clamp(arcAlpha.add(m1.mul(0.85)).add(m2.mul(0.75)), 0.0, 1.0);
    const kickCol = tint.mul(1.16);

    const isKick = smoothstep(0.4, 0.6, kind);
    const finalCol = mix(cloudCol, kickCol, isKick);
    const rawAlpha = mix(cloudAlpha, kickAlpha, isKick);

    const fadeIn = smoothstep(0.0, 0.12, age);
    const fadeOut = float(1.0).sub(smoothstep(0.38, 1.0, age));
    const finalAlpha = clamp(rawAlpha.mul(fadeIn).mul(fadeOut).mul(inten), 0.0, 0.88);

    return vec4(finalCol, finalAlpha);
  })();

  puffMat.colorNode = evalRunPuff2D.xyz;
  puffMat.opacityNode = evalRunPuff2D.w;

  const puffMesh = new T.InstancedMesh(puffGeo, puffMat, MAX_PUFFS);
  puffMesh.name = 'run-step-vfx-2d';
  puffMesh.frustumCulled = false;
  puffMesh.renderOrder = 6;
  puffMesh.castShadow = false;
  puffMesh.receiveShadow = false;
  puffMesh.userData.keepInArrivalZone = true;
  puffMesh.userData.notLamp = true;
  puffMesh.userData.studioPassThrough = true;
  root.add(puffMesh);

  // =========================================================================
  // 3. ZERO-GC POOLED RING BUFFERS & FOOTSTEP RHYTHM TRACKER
  // =========================================================================
  const zeroMat = new T.Matrix4().makeScale(0, 0, 0);
  const dummy = new T.Object3D();
  const _n = new T.Vector3();
  const _fwd = new T.Vector3();
  const _right = new T.Vector3();
  const _basis = new T.Matrix4();
  const _q = new T.Quaternion();
  const _qRoll = new T.Quaternion();
  const _zAxis = new T.Vector3(0, 0, 1);
  const _pos = new T.Vector3();
  const _scl = new T.Vector3();

  const prints = Array.from({ length: MAX_PRINTS }, () => ({
    alive: false, age: 0, life: 10.0, side: 1, wet: 0, mat: new T.Matrix4()
  }));
  const puffs = Array.from({ length: MAX_PUFFS }, () => ({
    alive: false, age: 0, life: 0.52, kind: 0, seed: 0, inten: 0.6,
    x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0,
    s0: 0.25, s1: 0.65, roll: 0, spin: 0,
    r: 0.85, g: 0.80, b: 0.68
  }));

  for (let i = 0; i < MAX_PRINTS; i++) printMesh.setMatrixAt(i, zeroMat);
  for (let i = 0; i < MAX_PUFFS; i++) puffMesh.setMatrixAt(i, zeroMat);
  printMesh.instanceMatrix.needsUpdate = true;
  puffMesh.instanceMatrix.needsUpdate = true;

  let printCursor = 0;
  let puffCursor = 0;
  let stepDistAcc = 0;
  let stepSide = 1; // alternates +1 (right) / -1 (left)
  let prevX = NaN, prevZ = NaN;
  let activePrints = 0;
  let activePuffs = 0;

  function clear() {
    for (let i = 0; i < MAX_PRINTS; i++) {
      prints[i].alive = false;
      printMetaArr[i * 4 + 3] = 0;
      printMesh.setMatrixAt(i, zeroMat);
    }
    for (let i = 0; i < MAX_PUFFS; i++) {
      puffs[i].alive = false;
      puffMetaArr[i * 4 + 3] = 0;
      puffMesh.setMatrixAt(i, zeroMat);
    }
    printMetaAttr.needsUpdate = true;
    puffMetaAttr.needsUpdate = true;
    printMesh.instanceMatrix.needsUpdate = true;
    puffMesh.instanceMatrix.needsUpdate = true;
    stepDistAcc = 0;
    prevX = NaN;
    prevZ = NaN;
    activePrints = 0;
    activePuffs = 0;
  }

  function stampSandFootprint(x, z, yaw, side, wet, charScale, sampleHeight) {
    const sinY = Math.sin(yaw);
    const cosY = Math.cos(yaw);
    // Lateral offset perpendicular to facing (+right = (-cosY, sinY) when +Z is forward & yaw=0)
    const lat = 0.135 * charScale * side;
    const fx = x - cosY * lat - sinY * 0.04;
    const fz = z + sinY * lat - cosY * 0.04;
    const fy = sampleHeight(fx, fz);
    if (!Number.isFinite(fy)) return;

    // Measure local beach dune slope normal so the 2D print sits flush on sloped sand!
    const eps = 0.20;
    const hL = sampleHeight(fx - eps, fz);
    const hR = sampleHeight(fx + eps, fz);
    const hB = sampleHeight(fx, fz - eps);
    const hF = sampleHeight(fx, fz + eps);
    if (Number.isFinite(hL) && Number.isFinite(hR) && Number.isFinite(hB) && Number.isFinite(hF)) {
      _n.set(hL - hR, eps * 2.0, hB - hF).normalize();
    } else {
      _n.set(0, 1, 0);
    }

    // Build orthonormal basis aligned with player forward projected onto beach tangent plane
    _fwd.set(sinY, 0, cosY);
    _fwd.addScaledVector(_n, -_fwd.dot(_n));
    if (_fwd.lengthSq() < 1e-4) _fwd.set(0, 0, 1);
    else _fwd.normalize();
    _right.crossVectors(_n, _fwd).normalize();
    _basis.makeBasis(_right, _n, _fwd);
    _q.setFromRotationMatrix(_basis);

    const w = 0.24 * charScale;
    const l = 0.38 * charScale;
    _pos.set(fx + _n.x * 0.026, fy + _n.y * 0.026, fz + _n.z * 0.026);
    _scl.set(w, 1, l);

    const slot = prints[printCursor];
    printCursor = (printCursor + 1) % MAX_PRINTS;
    slot.alive = true;
    slot.age = 0;
    slot.life = 9.5 + Math.random() * 1.5;
    slot.side = side;
    slot.wet = wet;
    slot.mat.compose(_pos, _q, _scl);
    printMesh.setMatrixAt((printCursor + MAX_PRINTS - 1) % MAX_PRINTS, slot.mat);
    printMesh.instanceMatrix.needsUpdate = true;
  }

  function spawnPuff(opts) {
    const idx = puffCursor;
    puffCursor = (puffCursor + 1) % MAX_PUFFS;
    const s = puffs[idx];
    s.alive = true;
    s.age = 0;
    s.life = opts.life;
    s.kind = opts.kind;
    s.seed = Math.random();
    s.inten = opts.inten;
    s.x = opts.x; s.y = opts.y; s.z = opts.z;
    s.vx = opts.vx; s.vy = opts.vy; s.vz = opts.vz;
    s.s0 = opts.s0; s.s1 = opts.s1;
    s.roll = opts.roll ?? (Math.random() * Math.PI * 2);
    s.spin = opts.spin ?? ((Math.random() - 0.5) * 2.2);
    s.r = opts.r; s.g = opts.g; s.b = opts.b;
    puffColArr[idx * 3]     = s.r;
    puffColArr[idx * 3 + 1] = s.g;
    puffColArr[idx * 3 + 2] = s.b;
    puffColAttr.needsUpdate = true;
  }

  function spawnRunningStepBurst(x, y, z, yaw, side, charScale, surface, sprinting) {
    const sinY = Math.sin(yaw);
    const cosY = Math.cos(yaw);
    const lat = 0.14 * charScale * side;
    // Foot push-off sits slightly behind center of mass
    const bx = x - cosY * lat - sinY * (0.16 * charScale);
    const bz = z + sinY * lat - cosY * (0.16 * charScale);
    const by = y + 0.08 * charScale;

    // Subtle earthy surface-matched 2D palette (brownish-silver on road, warm golden sand on beach, dusty cream on grass!)
    let cr = 0.78, cg = 0.74, cb = 0.67; // road: warm brownish-silver
    if (surface === 'sand') {
      cr = 0.90; cg = 0.80; cb = 0.59;   // beach: warm golden sand
    } else if (surface === 'snow') {
      cr = 0.90; cg = 0.94; cb = 0.99;   // snow: frosty white-blue
    } else if (surface === 'grass') {
      cr = 0.84; cg = 0.81; cb = 0.68;   // grass: warm dusty cream-olive
    }

    const boost = sprinting ? 1.24 : 0.94;
    const kickBack = (sprinting ? 0.95 : 0.65) * charScale;

    // 1. Main stylized 2D painterly cloud puff drifting up & backward from pushing heel
    spawnPuff({
      kind: 0,
      life: sprinting ? 0.54 : 0.46,
      inten: sprinting ? 0.76 : 0.58,
      x: bx, y: by + 0.04, z: bz,
      vx: -sinY * kickBack + (Math.random() - 0.5) * 0.28,
      vy: (sprinting ? 0.58 : 0.42) * charScale,
      vz: -cosY * kickBack + (Math.random() - 0.5) * 0.28,
      s0: 0.22 * charScale * boost,
      s1: 0.64 * charScale * boost,
      r: cr, g: cg, b: cb
    });

    // 2. Secondary trailing mini-puff slightly offset outward for rich layered 2D comic motion!
    spawnPuff({
      kind: 0,
      life: sprinting ? 0.44 : 0.38,
      inten: sprinting ? 0.62 : 0.46,
      x: bx - cosY * (0.09 * side) - sinY * 0.10,
      y: by + 0.02,
      z: bz + sinY * (0.09 * side) - cosY * 0.10,
      vx: -sinY * (kickBack * 1.25) - cosY * (0.28 * side),
      vy: (sprinting ? 0.38 : 0.28) * charScale,
      vz: -cosY * (kickBack * 1.25) + sinY * (0.28 * side),
      s0: 0.14 * charScale * boost,
      s1: 0.42 * charScale * boost,
      r: cr * 0.94, g: cg * 0.93, b: cb * 0.91
    });

    // 3. On Sprint (or energetic beach run): crisp 2D anime kick-burst crescent arc + kicked motes!
    if (sprinting || surface === 'sand') {
      spawnPuff({
        kind: 1,
        life: 0.30,
        inten: sprinting ? 0.80 : 0.55,
        x: bx - sinY * 0.06,
        y: by + 0.07 * charScale,
        z: bz - cosY * 0.06,
        vx: -sinY * (kickBack * 0.7),
        vy: 0.22 * charScale,
        vz: -cosY * (kickBack * 0.7),
        s0: 0.24 * charScale * boost,
        s1: 0.68 * charScale * boost,
        roll: (Math.random() - 0.5) * 0.55,
        spin: side * 0.9,
        r: Math.min(1, cr * 1.05), g: Math.min(1, cg * 1.04), b: Math.min(1, cb * 1.02)
      });
    }
  }

  function update(dt, state) {
    const d = Math.min(dt, 0.06);
    if (state && state.active && Number.isFinite(state.x) && Number.isFinite(state.z)) {
      if (Number.isFinite(prevX) && Number.isFinite(prevZ)) {
        const moved = Math.hypot(state.x - prevX, state.z - prevZ);
        // Ignore teleports / spawns > 3.5m in 1 frame
        if (moved < 3.5 && state.speed > 0.25) {
          stepDistAcc += moved;
          const cs = state.charScale || 1.0;
          const strideStep = (state.sprinting ? 0.86 : state.running ? 0.74 : 0.54) * Math.max(0.68, cs);
          if (stepDistAcc >= strideStep) {
            stepDistAcc = stepDistAcc % strideStep;
            stepSide = -stepSide;

            // 1. Stamp 2D Sand Footprint whenever walking or running on beach sand!
            if (state.onSand && !state.onRoad) {
              stampSandFootprint(state.x, state.z, state.yaw, stepSide, state.wetSand || 0, cs, state.sampleHeight);
            }

            // 2. Spawn 2D Running Step Dust Puffs & Speed-Burst Arcs when running (or brisk sand walk!)
            const surface = state.onSand && !state.onRoad
              ? 'sand'
              : state.onSnow
                ? 'snow'
                : state.onRoad
                  ? 'road'
                  : 'grass';
            if (state.running || state.sprinting || state.speed >= 2.2) {
              spawnRunningStepBurst(state.x, state.y, state.z, state.yaw, stepSide, cs, surface, !!state.sprinting);
            } else if (surface === 'sand' && state.speed >= 0.85) {
              // Subtle tiny 2D sand-kick puff when walking on soft beach sand
              const sinY = Math.sin(state.yaw), cosY = Math.cos(state.yaw);
              const lat = 0.13 * cs * stepSide;
              spawnPuff({
                kind: 0,
                life: 0.36,
                inten: 0.34,
                x: state.x - cosY * lat - sinY * 0.10,
                y: state.y + 0.05 * cs,
                z: state.z + sinY * lat - cosY * 0.10,
                vx: -sinY * 0.32,
                vy: 0.24 * cs,
                vz: -cosY * 0.32,
                s0: 0.12 * cs,
                s1: 0.32 * cs,
                r: 0.90, g: 0.80, b: 0.59
              });
            }
          }
        } else if (moved >= 3.5) {
          stepDistAcc = 0;
        }
      }
      prevX = state.x;
      prevZ = state.z;
    } else {
      prevX = NaN;
      prevZ = NaN;
      stepDistAcc = 0;
    }

    // Update 2D Sand Footprints ring buffer (0 CPU matrix work when none active!)
    let pCount = 0;
    let printDirty = false;
    for (let i = 0; i < MAX_PRINTS; i++) {
      const s = prints[i];
      if (!s.alive) continue;
      s.age += d;
      if (s.age >= s.life) {
        s.alive = false;
        printMetaArr[i * 4 + 3] = 0;
        printMesh.setMatrixAt(i, zeroMat);
        printMesh.instanceMatrix.needsUpdate = true;
        printDirty = true;
        continue;
      }
      pCount++;
      printMetaArr[i * 4]     = s.age / s.life;
      printMetaArr[i * 4 + 1] = s.side;
      printMetaArr[i * 4 + 2] = s.wet;
      printMetaArr[i * 4 + 3] = 1.0;
      printDirty = true;
    }
    if (printDirty) printMetaAttr.needsUpdate = true;
    activePrints = pCount;
    printMesh.visible = pCount > 0;

    // Update 2D Running Step Dust Billboards
    let fCount = 0;
    let puffDirty = false;
    const camQ = state?.camera?.quaternion || null;
    for (let i = 0; i < MAX_PUFFS; i++) {
      const s = puffs[i];
      if (!s.alive) continue;
      s.age += d;
      if (s.age >= s.life) {
        s.alive = false;
        puffMetaArr[i * 4 + 3] = 0;
        puffMesh.setMatrixAt(i, zeroMat);
        puffDirty = true;
        continue;
      }
      fCount++;
      const t = s.age / s.life;
      // Exponential air drag so dust kicks sharply then hangs softly like 2D hand-drawn FX!
      const drag = Math.exp(-3.4 * d);
      s.x += s.vx * d;
      s.y += s.vy * d;
      s.z += s.vz * d;
      s.vx *= drag;
      s.vy *= Math.exp(-2.2 * d);
      s.vz *= drag;
      s.roll += s.spin * d;

      const sc = T.MathUtils.lerp(s.s0, s.s1, 1.0 - Math.pow(1.0 - t, 2.2));
      dummy.position.set(s.x, s.y, s.z);
      if (camQ) {
        _qRoll.setFromAxisAngle(_zAxis, s.roll);
        dummy.quaternion.copy(camQ).multiply(_qRoll);
      } else {
        dummy.rotation.set(0, 0, s.roll);
      }
      dummy.scale.set(sc, sc, sc);
      dummy.updateMatrix();
      puffMesh.setMatrixAt(i, dummy.matrix);

      puffMetaArr[i * 4]     = t;
      puffMetaArr[i * 4 + 1] = s.kind;
      puffMetaArr[i * 4 + 2] = s.seed;
      puffMetaArr[i * 4 + 3] = s.inten;
      puffDirty = true;
    }
    if (puffDirty) {
      puffMesh.instanceMatrix.needsUpdate = true;
      puffMetaAttr.needsUpdate = true;
    }
    activePuffs = fCount;
    puffMesh.visible = fCount > 0;
  }

  return {
    root,
    update,
    clear,
    getStats: () => ({ activePrints, activePuffs })
  };
}
