/**
 * footstep-vfx.js
 * Pure WebGPU TSL 2D Stylized Footstep & Running VFX System (Three.js r186):
 *  1. 2D Stylized Sand Footprints (1 draw call, 72 pooled slope-aligned decals):
 *     Crisp alternating Left/Right 2D SDF shoe impressions stamped cleanly along beach sand
 *     & fading softly over ~10s.
 *  2. 2D Stylized Cel-Shaded Ground Running Streaks (1 draw call, 64 pooled slope-aligned 2D strokes):
 *     Every planted running foot leaves 1 crisp, flat 2D hand-drawn ground push-off streak
 *     (tapered cel brush stroke + twin mini 2D side-flicks, hard-edge 2D graphic silhouette,
 *     animated heel-to-tail wipe dissipation, ZERO blurry floating 3D smoke!).
 */
import * as T from 'three';
import {
  Fn, uv, vec2, vec3, vec4, float, attribute,
  length, clamp, smoothstep, mix, max, min, abs, sin, cos, pow
} from 'three/tsl';

const MAX_PRINTS  = 72;
const MAX_STREAKS = 64;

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

    const px = uv().x.sub(0.5).mul(2.0).mul(side);
    const py = float(0.5).sub(uv().y).mul(2.0); // +1 = toe (+Z), -1 = heel (-Z)

    const foreP = vec2(px.sub(0.03).div(0.46), py.sub(0.30).div(0.52));
    const dFore = length(foreP).sub(1.0);

    const heelP = vec2(px.add(0.02).div(0.36), py.add(0.46).div(0.38));
    const dHeel = length(heelP).sub(1.0);

    const archX = px.sub(0.08).div(0.30);
    const archY = py.add(0.08).div(0.42);
    const dArch = length(vec2(archX, archY)).sub(1.0);

    const k = float(0.24);
    const h1 = clamp(float(0.5).add(dHeel.sub(dFore).mul(0.5).div(k)), 0.0, 1.0);
    const dFH = mix(dHeel, dFore, h1).sub(k.mul(h1).mul(float(1.0).sub(h1)));
    const h2 = clamp(float(0.5).add(dArch.sub(dFH).mul(0.5).div(k)), 0.0, 1.0);
    const sdf = mix(dArch, dFH, h2).sub(k.mul(h2).mul(float(1.0).sub(h2)));

    const inside = float(1.0).sub(smoothstep(-0.08, 0.08, sdf));
    const innerDepth = float(1.0).sub(smoothstep(-0.55, 0.04, sdf));
    const rimBand = smoothstep(-0.02, 0.14, sdf).mul(float(1.0).sub(smoothstep(0.14, 0.34, sdf)));

    const dryShade = vec3(0.55, 0.42, 0.24);
    const wetShade = vec3(0.36, 0.27, 0.16);
    const soleDeep = mix(dryShade, wetShade, wet);
    const soleEdge = mix(vec3(0.70, 0.56, 0.35), vec3(0.48, 0.37, 0.23), wet);
    const rimCol   = mix(vec3(1.00, 0.94, 0.78), vec3(0.84, 0.75, 0.56), wet);

    const col = mix(mix(soleEdge, soleDeep, innerDepth), rimCol, rimBand.mul(0.85));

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
  // 2. 2D CEL-SHADED GROUND RUNNING PUSH-OFF STREAKS (1 Draw Call!)
  //    Each planted running foot leaves 1 crisp flat 2D anime/Ghibli skid stroke
  //    hugging the ground: tapered brush wedge + twin tiny 2D side-flicks,
  //    hard-edge 2D graphic cut + animated front-to-tail wipe dissolve!
  // =========================================================================
  const streakGeo = new T.PlaneGeometry(1, 1);
  streakGeo.rotateX(-Math.PI / 2); // Local +Z = forward (foot contact), -Z = backward streak tail!

  const streakMetaArr = new Float32Array(MAX_STREAKS * 4); // (ageNorm 0..1, side -1/+1, sprintBoost 0..1, intensity 0..1)
  const streakMetaAttr = new T.InstancedBufferAttribute(streakMetaArr, 4);
  streakMetaAttr.setUsage(T.DynamicDrawUsage);
  streakGeo.setAttribute('aStreakMeta', streakMetaAttr);

  const streakColArr = new Float32Array(MAX_STREAKS * 3); // surface-matched 2D cel fill RGB
  const streakColAttr = new T.InstancedBufferAttribute(streakColArr, 3);
  streakColAttr.setUsage(T.DynamicDrawUsage);
  streakGeo.setAttribute('aStreakCol', streakColAttr);

  const streakMat = new T.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -5,
    polygonOffsetUnits: -5
  });
  streakMat.userData = { notLamp: true, noDedup: true, dynamicMaterial: true };

  const evalRunStreak2D = Fn(() => {
    const meta = attribute('aStreakMeta', 'vec4');
    const tint = attribute('aStreakCol', 'vec3');
    const age = clamp(meta.x, 0.0, 1.0);
    const side = meta.y;       // -1 = left foot, +1 = right foot (slight organic outward curve!)
    const sprint = meta.z;     // 0 = jog, 1 = sprint (longer sharper stroke!)
    const inten = meta.w;

    // uv.x: [-1, 1] across width; v: 0 = front heel contact (+Z), 1 = rear tail (-Z)!
    // PlaneGeometry.rotateX(-PI/2): uv.y=0 -> +Z (front), uv.y=1 -> -Z (back)!
    const uRaw = uv().x.sub(0.5).mul(2.0);
    const v = uv().y; // 0 = front (under foot), 1 = back (tail tip)

    // Subtle natural outward sweep curve of the push-off stroke
    const curveShift = side.mul(v.mul(v).mul(0.14));
    const u = uRaw.sub(curveShift);

    // Animated 2D cel-FX draw-in (0..0.14) & front-to-tail wipe-out (0.28..1.0)!
    const headCut = smoothstep(0.24, 0.96, age).mul(0.88);
    const tailReach = mix(float(0.32), float(0.96), smoothstep(0.0, 0.16, age));
    const spanNorm = clamp(v.sub(headCut).div(max(float(0.08), tailReach.sub(headCut))), 0.0, 1.0);

    // Main crisp 2D tapered brush streak: rounded heel impact near headCut, razor-tapered tail toward tailReach!
    const widthProfile = sin(pow(spanNorm, 0.65).mul(3.14159))
      .mul(mix(float(0.42), float(0.36), sprint))
      .mul(float(1.0).sub(age.mul(0.35)));
    // Slight organic hand-drawn brush edge wobble along length
    const brushWobble = sin(v.mul(14.0).add(side.mul(2.1))).mul(0.025);
    const inSpan = smoothstep(headCut.sub(0.03), headCut.add(0.03), v)
      .mul(float(1.0).sub(smoothstep(tailReach.sub(0.04), tailReach.add(0.03), v)));
    // Hard-edge crisp 2D cel cut (NO blurry smoke halo!)
    const mainStroke = float(1.0).sub(smoothstep(widthProfile.add(brushWobble).sub(0.035), widthProfile.add(brushWobble).add(0.025), abs(u)))
      .mul(inSpan);

    // Inner bright 2D highlight rib (2-tone flat cel shading!)
    const coreRib = float(1.0).sub(smoothstep(widthProfile.mul(0.45).sub(0.02), widthProfile.mul(0.45).add(0.02), abs(u)))
      .mul(inSpan);

    // Twin crisp 2D anime side-flick streaks fanning outward from the heel push-off (looks SO clean in 2D!)
    const fSpread = mix(float(0.28), float(0.68), smoothstep(0.0, 0.45, age));
    const fV = clamp(v.sub(headCut.mul(0.75)).sub(0.18).div(0.48), 0.0, 1.0);
    const fW = sin(fV.mul(3.14159)).mul(0.095).mul(float(1.0).sub(age.mul(0.45)));
    const fInV = smoothstep(0.0, 0.08, fV).mul(float(1.0).sub(smoothstep(0.88, 1.0, fV)));
    const flickL = float(1.0).sub(smoothstep(fW.sub(0.02), fW.add(0.02), abs(u.add(fSpread.mul(float(0.55).add(fV.mul(0.65))))))).mul(fInV);
    const flickR = float(1.0).sub(smoothstep(fW.sub(0.02), fW.add(0.02), abs(u.sub(fSpread.mul(float(0.55).add(fV.mul(0.65))))))).mul(fInV);
    const sideFlicks = max(flickL, flickR).mul(mix(float(0.65), float(1.0), sprint));

    // Tiny flat 2D graphic dot/pebble behind tail on sprint
    const dotPos = vec2(u.sub(side.mul(0.26)), v.sub(mix(0.45, 0.88, age)));
    const dotR = mix(float(0.085), float(0.025), age);
    const dot = float(1.0).sub(smoothstep(dotR.sub(0.015), dotR.add(0.015), length(dotPos))).mul(sprint);

    const shape = clamp(max(max(mainStroke, sideFlicks), dot), 0.0, 1.0);

    // Flat crisp 2-tone 2D cel color (darker rim/edge + clean bright core)
    const celCol = mix(tint.mul(0.80), tint.mul(1.08), clamp(coreRib.add(sideFlicks.mul(0.4)), 0.0, 1.0));

    const fadeIn = smoothstep(0.0, 0.06, age);
    const fadeOut = float(1.0).sub(smoothstep(0.62, 1.0, age));
    const alpha = clamp(shape.mul(fadeIn).mul(fadeOut).mul(inten), 0.0, 0.82);

    return vec4(celCol, alpha);
  })();

  streakMat.colorNode = evalRunStreak2D.xyz;
  streakMat.opacityNode = evalRunStreak2D.w;

  const streakMesh = new T.InstancedMesh(streakGeo, streakMat, MAX_STREAKS);
  streakMesh.name = 'run-step-streaks-2d';
  streakMesh.frustumCulled = false;
  streakMesh.renderOrder = 5;
  streakMesh.castShadow = false;
  streakMesh.receiveShadow = false;
  streakMesh.userData.keepInArrivalZone = true;
  streakMesh.userData.notLamp = true;
  streakMesh.userData.studioPassThrough = true;
  root.add(streakMesh);

  // =========================================================================
  // 3. ZERO-GC POOLED RING BUFFERS & PLANTED-FOOT STEP RHYTHM TRACKER
  // =========================================================================
  const zeroMat = new T.Matrix4().makeScale(0, 0, 0);
  const _n = new T.Vector3();
  const _fwd = new T.Vector3();
  const _right = new T.Vector3();
  const _basis = new T.Matrix4();
  const _q = new T.Quaternion();
  const _pos = new T.Vector3();
  const _scl = new T.Vector3();

  const prints = Array.from({ length: MAX_PRINTS }, () => ({
    alive: false, age: 0, life: 10.0, side: 1, wet: 0, mat: new T.Matrix4()
  }));
  const streaks = Array.from({ length: MAX_STREAKS }, () => ({
    alive: false, age: 0, life: 0.48, side: 1, sprint: 0, inten: 0.72, mat: new T.Matrix4()
  }));

  for (let i = 0; i < MAX_PRINTS; i++) printMesh.setMatrixAt(i, zeroMat);
  for (let i = 0; i < MAX_STREAKS; i++) streakMesh.setMatrixAt(i, zeroMat);
  printMesh.instanceMatrix.needsUpdate = true;
  streakMesh.instanceMatrix.needsUpdate = true;

  let printCursor = 0;
  let streakCursor = 0;
  let stepDistAcc = 0;
  let stepSide = 1; // alternates +1 (right planted foot) / -1 (left planted foot)
  let prevX = NaN, prevZ = NaN;
  let activePrints = 0;
  let activeStreaks = 0;

  function clear() {
    for (let i = 0; i < MAX_PRINTS; i++) {
      prints[i].alive = false;
      printMetaArr[i * 4 + 3] = 0;
      printMesh.setMatrixAt(i, zeroMat);
    }
    for (let i = 0; i < MAX_STREAKS; i++) {
      streaks[i].alive = false;
      streakMetaArr[i * 4 + 3] = 0;
      streakMesh.setMatrixAt(i, zeroMat);
    }
    printMetaAttr.needsUpdate = true;
    streakMetaAttr.needsUpdate = true;
    printMesh.instanceMatrix.needsUpdate = true;
    streakMesh.instanceMatrix.needsUpdate = true;
    stepDistAcc = 0;
    prevX = NaN;
    prevZ = NaN;
    activePrints = 0;
    activeStreaks = 0;
  }

  function computeSlopeBasis(fx, fz, yaw, sampleHeight) {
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
    const sinY = Math.sin(yaw);
    const cosY = Math.cos(yaw);
    _fwd.set(sinY, 0, cosY);
    _fwd.addScaledVector(_n, -_fwd.dot(_n));
    if (_fwd.lengthSq() < 1e-4) _fwd.set(0, 0, 1);
    else _fwd.normalize();
    _right.crossVectors(_n, _fwd).normalize();
    _basis.makeBasis(_right, _n, _fwd);
    _q.setFromRotationMatrix(_basis);
  }

  function stampSandFootprint(x, z, yaw, side, wet, charScale, sampleHeight) {
    const sinY = Math.sin(yaw);
    const cosY = Math.cos(yaw);
    const lat = 0.135 * charScale * side;
    const fx = x - cosY * lat - sinY * 0.04;
    const fz = z + sinY * lat - cosY * 0.04;
    const fy = sampleHeight(fx, fz);
    if (!Number.isFinite(fy)) return;

    computeSlopeBasis(fx, fz, yaw, sampleHeight);

    const w = 0.24 * charScale;
    const l = 0.38 * charScale;
    _pos.set(fx + _n.x * 0.026, fy + _n.y * 0.026, fz + _n.z * 0.026);
    _scl.set(w, 1, l);

    const idx = printCursor;
    printCursor = (printCursor + 1) % MAX_PRINTS;
    const slot = prints[idx];
    slot.alive = true;
    slot.age = 0;
    slot.life = 9.5 + Math.random() * 1.5;
    slot.side = side;
    slot.wet = wet;
    slot.mat.compose(_pos, _q, _scl);
    printMesh.setMatrixAt(idx, slot.mat);
    printMesh.instanceMatrix.needsUpdate = true;
  }

  /** Stamps 1 crisp flat 2D ground streak right under the planted pushing-off foot! */
  function stampRunningStepStreak(x, z, yaw, side, charScale, surface, sprinting, sampleHeight) {
    const sinY = Math.sin(yaw);
    const cosY = Math.cos(yaw);
    const lat = 0.145 * charScale * side;
    const streakLen = (sprinting ? 1.28 : 0.92) * Math.max(0.75, charScale);
    const streakW   = (sprinting ? 0.56 : 0.44) * Math.max(0.75, charScale);

    // Center quad slightly behind the planted foot so v=0 starts right under the sole and tapers cleanly behind!
    const backOff = streakLen * 0.46;
    const fx = x - cosY * lat - sinY * backOff;
    const fz = z + sinY * lat - cosY * backOff;
    const fy = sampleHeight(fx, fz);
    if (!Number.isFinite(fy)) return;

    computeSlopeBasis(fx, fz, yaw, sampleHeight);

    // Slight organic lift (+0.036m) so the 2D cel ground streak stays razor-crisp above pavement, grass, and sand!
    _pos.set(fx + _n.x * 0.036, fy + _n.y * 0.036, fz + _n.z * 0.036);
    _scl.set(streakW, 1, streakLen);

    // Crisp earthy 2D cel palette matched to surface (warm brownish-silver on road, golden sand on beach, cream-olive on grass!)
    let cr = 0.80, cg = 0.76, cb = 0.70; // road / stone: brownish-silver
    if (surface === 'sand') {
      cr = 0.95; cg = 0.86; cb = 0.65;   // golden beach sand
    } else if (surface === 'snow') {
      cr = 0.92; cg = 0.96; cb = 1.00;   // frosty snow
    } else if (surface === 'grass') {
      cr = 0.89; cg = 0.87; cb = 0.74;   // soft straw-cream on green lawn
    }

    const idx = streakCursor;
    streakCursor = (streakCursor + 1) % MAX_STREAKS;
    const slot = streaks[idx];
    slot.alive = true;
    slot.age = 0;
    slot.life = sprinting ? 0.52 : 0.44;
    slot.side = side;
    slot.sprint = sprinting ? 1.0 : 0.0;
    slot.inten = sprinting ? 0.78 : 0.64;
    slot.mat.compose(_pos, _q, _scl);

    streakMesh.setMatrixAt(idx, slot.mat);
    streakMesh.instanceMatrix.needsUpdate = true;

    streakColArr[idx * 3]     = cr;
    streakColArr[idx * 3 + 1] = cg;
    streakColArr[idx * 3 + 2] = cb;
    streakColAttr.needsUpdate = true;
  }

  function update(dt, state) {
    const d = Math.min(dt, 0.06);
    if (state && state.active && Number.isFinite(state.x) && Number.isFinite(state.z)) {
      if (Number.isFinite(prevX) && Number.isFinite(prevZ)) {
        const moved = Math.hypot(state.x - prevX, state.z - prevZ);
        if (moved < 3.5 && state.speed > 0.25) {
          stepDistAcc += moved;
          const cs = state.charScale || 1.0;
          const strideStep = (state.sprinting ? 0.92 : state.running ? 0.78 : 0.54) * Math.max(0.70, cs);
          if (stepDistAcc >= strideStep) {
            stepDistAcc = stepDistAcc % strideStep;
            stepSide = -stepSide;

            // 1. Stamp 2D Sand Footprint on every step across beach sand!
            if (state.onSand && !state.onRoad) {
              stampSandFootprint(state.x, state.z, state.yaw, stepSide, state.wetSand || 0, cs, state.sampleHeight);
            }

            // 2. Stamp 1 crisp 2D ground push-off streak under the planted foot whenever running!
            if (state.running || state.sprinting || state.speed >= 2.2) {
              const surface = state.onSand && !state.onRoad
                ? 'sand'
                : state.onSnow
                  ? 'snow'
                  : state.onRoad
                    ? 'road'
                    : 'grass';
              stampRunningStepStreak(state.x, state.z, state.yaw, stepSide, cs, surface, !!state.sprinting, state.sampleHeight);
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

    // Update 2D Sand Footprints ring buffer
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

    // Update 2D Running Ground Streaks ring buffer
    let stCount = 0;
    let streakDirty = false;
    for (let i = 0; i < MAX_STREAKS; i++) {
      const s = streaks[i];
      if (!s.alive) continue;
      s.age += d;
      if (s.age >= s.life) {
        s.alive = false;
        streakMetaArr[i * 4 + 3] = 0;
        streakMesh.setMatrixAt(i, zeroMat);
        streakMesh.instanceMatrix.needsUpdate = true;
        streakDirty = true;
        continue;
      }
      stCount++;
      streakMetaArr[i * 4]     = s.age / s.life;
      streakMetaArr[i * 4 + 1] = s.side;
      streakMetaArr[i * 4 + 2] = s.sprint;
      streakMetaArr[i * 4 + 3] = s.inten;
      streakDirty = true;
    }
    if (streakDirty) streakMetaAttr.needsUpdate = true;
    activeStreaks = stCount;
    streakMesh.visible = stCount > 0;
  }

  return {
    root,
    update,
    clear,
    getStats: () => ({ activePrints, activeStreaks })
  };
}
