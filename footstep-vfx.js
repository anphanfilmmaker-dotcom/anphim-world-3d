/**
 * footstep-vfx.js
 * AAA Multiplicative Cavity AO Sand Footprint System for WebGPU + TSL (Three.js r186):
 *  - Modeled after Zelda BotW / Genshin Impact / Unreal DBuffer AO Decals:
 *    Uses `MeshBasicNodeMaterial` with `MultiplyBlending` + `premultipliedAlpha: true`.
 *    Hardware blend: `OutRGB = DstRGB * mix(1.0, cavityTint, cavityAlpha)`.
 *  - Because it multiplies directly against the already-lit linear HDR terrain pixel:
 *      • Daytime golden sand -> warm recessed tan-gold depression
 *      • Sunset sand        -> warm recessed amber-ochre depression
 *      • Night moonlit sand -> cool dark slate-blue depression (ZERO yellow glow!)
 *      • Tree/char shadows  -> scales proportionally with zero bright popping
 *  - Running streaks removed completely per Art Direction.
 *  - 1 draw call (72 pooled slope-aligned instances, zero GC).
 */
import * as T from 'three';
import {
  Fn, uv, vec2, vec3, vec4, float, attribute,
  length, clamp, smoothstep, mix
} from 'three/tsl';

const MAX_PRINTS = 72;

export function createFootstepVfxTSL(scene) {
  const root = new T.Group();
  root.name = 'player-footstep-vfx-2d';
  root.userData.keepInArrivalZone = true;
  root.userData.notLamp = true;
  root.userData.studioPassThrough = true;
  scene.add(root);

  // =========================================================================
  // AAA MULTIPLICATIVE CAVITY AO SAND FOOTPRINTS (1 Draw Call, Slope-Aligned)
  // =========================================================================
  const printGeo = new T.PlaneGeometry(1, 1);
  printGeo.rotateX(-Math.PI / 2); // Local +Z = forward (toe), +X = right, +Y = terrain normal

  const printMetaArr = new Float32Array(MAX_PRINTS * 4); // (ageNorm 0..1, side -1/+1, wetness 0..1, active 0/1)
  const printMetaAttr = new T.InstancedBufferAttribute(printMetaArr, 4);
  printMetaAttr.setUsage(T.DynamicDrawUsage);
  printGeo.setAttribute('aPrintMeta', printMetaAttr);

  // Hardware MultiplyBlending (premultipliedAlpha: true required by WebGPURenderer r186):
  //   GPU executes: Out = Dst * (1 - alpha + color * alpha) = Dst * mix(1, color, alpha)
  //   Guaranteed to inherit exact Day / Sunset / Night / Shadow lighting from the sand below!
  const printMat = new T.MeshBasicNodeMaterial({
    transparent: true,
    blending: T.MultiplyBlending,
    premultipliedAlpha: true,
    depthWrite: false,
    side: T.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4
  });
  printMat.userData = { notLamp: true, noDedup: true, dynamicMaterial: true };

  // Analytical 2D shoe-sole SDF (forefoot pad + anatomical arch + heel strike, mirrored per L/R foot)
  const evalSandSdf = (p) => {
    const px = p.x;
    const py = p.y;
    const dFore = length(vec2(px.sub(0.03).div(0.44), py.sub(0.30).div(0.48))).sub(1.0);
    const dHeel = length(vec2(px.add(0.02).div(0.34), py.add(0.46).div(0.36))).sub(1.0);
    const dArch = length(vec2(px.sub(0.08).div(0.28), py.add(0.08).div(0.38))).sub(1.0);

    const k = float(0.24);
    const h1 = clamp(float(0.5).add(dHeel.sub(dFore).mul(0.5).div(k)), 0.0, 1.0);
    const dFH = mix(dHeel, dFore, h1).sub(k.mul(h1).mul(float(1.0).sub(h1)));
    const h2 = clamp(float(0.5).add(dArch.sub(dFH).mul(0.5).div(k)), 0.0, 1.0);
    return mix(dArch, dFH, h2).sub(k.mul(h2).mul(float(1.0).sub(h2)));
  };

  const evalPrintMultiply = Fn(() => {
    const meta = attribute('aPrintMeta', 'vec4');
    const age = clamp(meta.x, 0.0, 1.0);
    const side = meta.y;
    const wet = meta.z;
    const alive = meta.w;

    const p = vec2(uv().x.sub(0.5).mul(2.0).mul(side), float(0.5).sub(uv().y).mul(2.0));
    const sdf = evalSandSdf(p);

    // Soft pressed-sand mask (feathered sandy walls, slightly crisper on damp shoreline sand)
    const edgeSoft = mix(float(0.14), float(0.08), wet);
    const inside = float(1.0).sub(smoothstep(edgeSoft.negate(), edgeSoft, sdf));

    // Pressure-weighted cavity depth: ball of foot & heel sink deeper than midfoot arch
    const ballPress = float(1.0).sub(smoothstep(0.0, 0.72, length(vec2(p.x.sub(0.03).div(0.42), p.y.sub(0.32).div(0.44)))));
    const heelPress = float(1.0).sub(smoothstep(0.0, 0.65, length(vec2(p.x.add(0.02).div(0.32), p.y.add(0.46).div(0.34)))));
    const coreDepth = clamp(ballPress.mul(0.85).add(heelPress.mul(0.95)), 0.0, 1.0);

    // Directional recessed wall gradient so the carved depression reads with 3D bowl depth
    // (purely multiplicative AO — ZERO bright highlight so it can NEVER glow at night!)
    const wallGrad = clamp(p.y.mul(0.28).add(p.x.mul(0.16)).add(0.5), 0.0, 1.0);

    // Subtle outer settled-sand collar ring (gentle shadow crease around displaced sand rim)
    const outerRing = smoothstep(0.0, 0.16, sdf).mul(float(1.0).sub(smoothstep(0.16, 0.34, sdf)));

    // Linear HDR cavity darkening factor:
    //   Dry sand cavity: ~0.46..0.64 (deep warm shaded sand by day, cool deep slate-blue by night)
    //   Wet shoreline sand: ~0.34..0.52 (darker damp impression near water)
    const dryShade = mix(float(0.62), float(0.40), coreDepth).mul(mix(float(0.88), float(1.06), wallGrad));
    const wetShade = dryShade.mul(0.76);
    const shadeScalar = clamp(mix(dryShade, wetShade, wet), 0.28, 0.78);

    // Pure achromatic cavity AO multiplier (1.0, 0.99, 0.98) — strictly inherits underlying sand lighting!
    const cavityTint = vec3(shadeScalar, shadeScalar.mul(0.99), shadeScalar.mul(0.98));
    const ringTint = vec3(0.84, 0.84, 0.84);
    const finalTint = mix(cavityTint, ringTint, outerRing.mul(float(1.0).sub(inside)));

    // Lifecycle fade: crisp stamp-in (0..0.05), steady hold, graceful wind-blown fade-out (0.58..1.0)
    const fadeIn = smoothstep(0.0, 0.05, age);
    const fadeOut = float(1.0).sub(smoothstep(0.58, 1.0, age));
    const mask = clamp(inside.mul(0.92).add(outerRing.mul(0.28)), 0.0, 0.95);
    const alpha = clamp(mask.mul(fadeIn).mul(fadeOut).mul(alive), 0.0, 0.95);

    return vec4(finalTint, alpha);
  })();

  printMat.colorNode = evalPrintMultiply.xyz;
  printMat.opacityNode = evalPrintMultiply.w;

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
  // ZERO-GC POOLED RING BUFFER & FOOTSTEP TRACKER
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

  for (let i = 0; i < MAX_PRINTS; i++) printMesh.setMatrixAt(i, zeroMat);
  printMesh.instanceMatrix.needsUpdate = true;

  let printCursor = 0;
  let stepDistAcc = 0;
  let stepSide = 1; // alternates +1 (right) / -1 (left)
  let prevX = NaN, prevZ = NaN;
  let activePrints = 0;

  function clear() {
    for (let i = 0; i < MAX_PRINTS; i++) {
      prints[i].alive = false;
      printMetaArr[i * 4 + 3] = 0;
      printMesh.setMatrixAt(i, zeroMat);
    }
    printMetaAttr.needsUpdate = true;
    printMesh.instanceMatrix.needsUpdate = true;
    stepDistAcc = 0;
    prevX = NaN;
    prevZ = NaN;
    activePrints = 0;
  }

  function stampSandFootprint(x, z, yaw, side, wet, charScale, sampleHeight) {
    const sinY = Math.sin(yaw);
    const cosY = Math.cos(yaw);
    const lat = 0.135 * charScale * side;
    const fx = x - cosY * lat - sinY * 0.04;
    const fz = z + sinY * lat - cosY * 0.04;
    const fy = sampleHeight(fx, fz);
    if (!Number.isFinite(fy)) return;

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
    _fwd.set(sinY, 0, cosY);
    _fwd.addScaledVector(_n, -_fwd.dot(_n));
    if (_fwd.lengthSq() < 1e-4) _fwd.set(0, 0, 1);
    else _fwd.normalize();
    _right.crossVectors(_n, _fwd).normalize();
    _basis.makeBasis(_right, _n, _fwd);
    _q.setFromRotationMatrix(_basis);

    const w = 0.25 * charScale;
    const l = 0.39 * charScale;
    _pos.set(fx + _n.x * 0.028, fy + _n.y * 0.028, fz + _n.z * 0.028);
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

  function update(dt, state) {
    const d = Math.min(dt, 0.06);
    if (state && state.active && Number.isFinite(state.x) && Number.isFinite(state.z)) {
      if (Number.isFinite(prevX) && Number.isFinite(prevZ)) {
        const moved = Math.hypot(state.x - prevX, state.z - prevZ);
        if (moved < 3.5 && state.speed > 0.25) {
          stepDistAcc += moved;
          const cs = state.charScale || 1.0;
          const strideStep = (state.sprinting ? 0.88 : state.running ? 0.74 : 0.54) * Math.max(0.70, cs);
          if (stepDistAcc >= strideStep) {
            stepDistAcc = stepDistAcc % strideStep;
            stepSide = -stepSide;
            if (state.onSand && !state.onRoad) {
              stampSandFootprint(state.x, state.z, state.yaw, stepSide, state.wetSand || 0, cs, state.sampleHeight);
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
  }

  return {
    root,
    update,
    clear,
    getStats: () => ({ activePrints })
  };
}
