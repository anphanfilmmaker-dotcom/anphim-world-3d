/**
 * sonic-flash-vfx.js
 * Silky Luminous Wind-Filament & Stardust Sparkle Sonic Speed Trail (1 Draw Call, WebGPU + WebGL2 TSL):
 *  - Crafted directly after the wispy luminous wind-strand reference:
 *      • 5 staggered, domain-warped hair-thin white-cyan luminous speed filaments with feathered multi-tip tails
 *      • Soft airy cobalt-to-ice-blue translucent wind mist wrapping the filaments (never a flat solid tube!)
 *      • Procedural world-anchored micro cyan-white stardust sparkles dancing inside the wake (0 extra draw calls)
 *      • Soft body speed-aura envelope hugging Sonic's torso/quills while running
 *  - Crossed 3D tangent-space ribbons (horizontal + vertical + twin sneaker streaks) anchored directly inside
 *    Sonic's body (`back: -0.02m`) and locked to exact physical arc-length (`maxLen = 1.45m`) so Explorer Mode
 *    and Normal Mode look 100% identical from every angle with zero chase-cam twisting!
 */
import * as T from 'three';
import {
  Fn, uv, vec2, vec3, vec4, float, attribute,
  positionLocal,
  abs, max, length, clamp, smoothstep, mix, cross, sin, pow, exp, floor, fract, dot, step
} from 'three/tsl';
import { tslFbm3 } from './tsl-shaders/tsl-utils.js';

const MAX_EMITTERS = 4;
// 0 = horizontal torso/quills filament stream, 1 = vertical dorsal quills filament stream, 2 = left shoe, 3 = right shoe
const RIBBONS_PER_EMITTER = 4;
const MAX_RIBBONS = MAX_EMITTERS * RIBBONS_PER_EMITTER;
const SEGMENTS = 26;
const VERTS_PER_RIBBON = SEGMENTS * 2;
const TOTAL_VERTS = MAX_RIBBONS * VERTS_PER_RIBBON;
const QUADS_PER_RIBBON = SEGMENTS - 1;
const TOTAL_INDICES = MAX_RIBBONS * QUADS_PER_RIBBON * 6;

const _scenePool = new WeakMap();

export function getSharedSonicFlashVfx(scene) {
  if (!scene) return null;
  if (_scenePool.has(scene)) return _scenePool.get(scene);
  const vfx = createSonicAfterimageTrails(scene);
  _scenePool.set(scene, vfx);
  return vfx;
}

function createSonicAfterimageTrails(scene) {
  const root = new T.Group();
  root.name = 'sonic-blue-afterimage-trail';
  root.userData.keepInArrivalZone = true;
  root.userData.notLamp = true;
  root.userData.studioPassThrough = true;
  root.userData.isGpuParticles = true;
  scene.add(root);

  const posArr  = new Float32Array(TOTAL_VERTS * 3);
  const tanArr  = new Float32Array(TOTAL_VERTS * 3);
  const metaArr = new Float32Array(TOTAL_VERTS * 4); // (side -1/+1, lenFrac 0..1, halfWidth, alpha)
  const flowArr = new Float32Array(TOTAL_VERTS * 2); // (worldArcDist, ribbonMode: 0=horiz body, 1=vert body, 2=heel)
  const idxArr  = new Uint16Array(TOTAL_INDICES);

  let ptr = 0;
  for (let r = 0; r < MAX_RIBBONS; r++) {
    const base = r * VERTS_PER_RIBBON;
    const localIdx = r % RIBBONS_PER_EMITTER;
    const ribbonMode = localIdx === 0 ? 0.0 : (localIdx === 1 ? 1.0 : 2.0);
    for (let k = 0; k < SEGMENTS - 1; k++) {
      const v0 = base + k * 2;
      const v1 = v0 + 1;
      const v2 = v0 + 2;
      const v3 = v0 + 3;
      idxArr[ptr++] = v0; idxArr[ptr++] = v2; idxArr[ptr++] = v1;
      idxArr[ptr++] = v1; idxArr[ptr++] = v2; idxArr[ptr++] = v3;
    }
    for (let k = 0; k < SEGMENTS; k++) {
      const vi0 = base + k * 2;
      const vi1 = vi0 + 1;
      posArr[vi0 * 3 + 1] = -200;
      posArr[vi1 * 3 + 1] = -200;
      tanArr[vi0 * 3 + 2] = 1;
      tanArr[vi1 * 3 + 2] = 1;
      metaArr[vi0 * 4] = -1;
      metaArr[vi1 * 4] =  1;
      metaArr[vi0 * 4 + 1] = k / (SEGMENTS - 1);
      metaArr[vi1 * 4 + 1] = k / (SEGMENTS - 1);
      flowArr[vi0 * 2 + 1] = ribbonMode;
      flowArr[vi1 * 2 + 1] = ribbonMode;
    }
  }

  const geo = new T.BufferGeometry();
  const posAttr  = new T.BufferAttribute(posArr, 3);
  const tanAttr  = new T.BufferAttribute(tanArr, 3);
  const metaAttr = new T.BufferAttribute(metaArr, 4);
  const flowAttr = new T.BufferAttribute(flowArr, 2);
  posAttr.setUsage(T.DynamicDrawUsage);
  tanAttr.setUsage(T.DynamicDrawUsage);
  metaAttr.setUsage(T.DynamicDrawUsage);
  flowAttr.setUsage(T.DynamicDrawUsage);
  geo.setAttribute('position', posAttr);
  geo.setAttribute('aTrailTan', tanAttr);
  geo.setAttribute('aTrailMeta', metaAttr);
  geo.setAttribute('aTrailFlow', flowAttr);
  geo.setIndex(new T.BufferAttribute(idxArr, 1));

  const mat = new T.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
    blending: T.NormalBlending,
    fog: false,
    toneMapped: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2
  });
  mat.userData = { notLamp: true, noDedup: true, dynamicMaterial: true, isGpuParticles: true };

  // Deterministic tangent-space crossed 3D expansion (ZERO camera-billboard flipping/twisting in Explorer!)
  mat.positionNode = Fn(() => {
    const lp   = positionLocal;
    const tan  = attribute('aTrailTan', 'vec3');
    const meta = attribute('aTrailMeta', 'vec4'); // (side, lenFrac, halfW, alpha)
    const flow = attribute('aTrailFlow', 'vec2'); // (arcDist, ribbonMode)
    const horizRaw = cross(vec3(0.0, 1.0, 0.0), tan);
    const horizDir = horizRaw.div(max(length(horizRaw), 0.0001));
    const vertRaw  = cross(tan, horizDir);
    const vertDir  = vertRaw.div(max(length(vertRaw), 0.0001));
    const isVert   = smoothstep(0.5, 0.9, flow.y).mul(float(1.0).sub(smoothstep(1.1, 1.5, flow.y)));
    const sideDir  = mix(horizDir, vertDir, isVert);
    return lp.add(sideDir.mul(meta.x.mul(meta.z)));
  })();

  // Silky Luminous Wind-Filaments + Soft Ice-Blue Mist + Shimmering Stardust Sparkles (pure TSL!)
  const _trailOut = Fn(() => {
    const meta = attribute('aTrailMeta', 'vec4'); // (side -1..+1, u 0..1, halfW, alpha)
    const flow = attribute('aTrailFlow', 'vec2'); // (worldArcDist, ribbonMode)
    const v    = meta.x;
    const u    = meta.y;
    const arc  = flow.x;
    const mode = flow.y;
    const isHeel = smoothstep(1.4, 1.8, mode);

    // Smooth sweeping aerodynamic wind S-curve (silky painted air-stream flow, zero jagged zigzags!)
    const fbm = tslFbm3(vec2(arc.mul(0.58), v.mul(1.15).add(mode.mul(2.7))));
    const warp = fbm.sub(0.5).mul(0.18).mul(smoothstep(0.0, 0.65, u));
    const vw = v.add(warp);

    // Helper for one crisp luminous wind-filament with soft glow halo & staggered wispy feathered tip
    const evalStrand = (centerPos, width, maxU, brightness) => {
      const d = abs(vw.sub(centerPos));
      const invW = d.div(width);
      const coreLine = exp(invW.mul(invW).negate());
      const invHalo = d.div(width.mul(2.9));
      const glowHalo = exp(invHalo.mul(invHalo).negate()).mul(0.42);
      // Tapered wispy tip (each filament ends at its own staggered maxU -> feathered multi-tip silhouette!)
      const tipFade = float(1.0).sub(pow(smoothstep(maxU.mul(0.12), maxU, u), 1.4));
      return coreLine.add(glowHalo).mul(tipFade).mul(brightness);
    };

    // 5 smooth woven aerodynamic speed filaments (gentle flaring curves matching the silky wind reference)
    const flare = pow(clamp(u, 0.0001, 1.0), 1.25);
    const s0 = evalStrand(sin(arc.mul(1.45).add(mode)).mul(0.05).mul(u),                           float(0.048), float(1.00), float(1.05));
    const s1 = evalStrand(float( 0.24).add(flare.mul(0.08)).add(sin(arc.mul(1.75).add(1.3)).mul(0.05).mul(u)), float(0.040), float(0.88), float(0.90));
    const s2 = evalStrand(float(-0.24).sub(flare.mul(0.08)).add(sin(arc.mul(1.65).add(2.7)).mul(0.05).mul(u)), float(0.040), float(0.84), float(0.90));
    const s3 = evalStrand(float( 0.50).add(flare.mul(0.14)).add(sin(arc.mul(1.95).add(4.1)).mul(0.04).mul(u)), float(0.034), float(0.68), float(0.68));
    const s4 = evalStrand(float(-0.50).sub(flare.mul(0.14)).add(sin(arc.mul(1.85).add(5.3)).mul(0.04).mul(u)), float(0.034), float(0.64), float(0.68));
    const strands = clamp(s0.add(s1).add(s2).add(s3).add(s4), 0.0, 1.40);

    // Soft airy electric-blue atmospheric mist bed wrapping the filaments (never a heavy solid block!)
    const mistRadial = pow(clamp(float(1.0).sub(abs(vw)), 0.0001, 1.0), 1.65);
    const mistTail   = pow(clamp(float(1.0).sub(u), 0.0001, 1.0), 1.45);
    const mist       = mistRadial.mul(mistTail).mul(float(0.48).add(fbm.mul(0.36)));

    // World-anchored shimmering micro stardust sparkles dancing gently inside the blue wind wake
    const spCoord = vec2(arc.mul(5.4), vw.mul(4.5).add(mode.mul(3.1)));
    const spCell  = floor(spCoord);
    const spFrac  = fract(spCoord);
    const rndA    = fract(sin(dot(spCell, vec2(127.1, 311.7))).mul(43758.5453));
    const rndB    = fract(sin(dot(spCell, vec2(269.5, 183.3))).mul(43758.5453));
    const spPos   = vec2(float(0.20).add(rndA.mul(0.60)), float(0.20).add(rndB.mul(0.60)));
    const spDist  = length(spFrac.sub(spPos));
    const spDot   = exp(spDist.mul(spDist).negate().mul(30.0));
    const spGate  = step(0.50, rndA);
    const spTwink = float(0.60).add(sin(arc.mul(7.0).add(rndB.mul(24.0))).mul(0.40));
    const sparkles = spDot.mul(spGate).mul(spTwink).mul(mistRadial).mul(mistTail).mul(float(1.0).sub(isHeel.mul(0.45)));

    // Immediate zero-gap attachment right off Sonic's torso/quills & heels
    const headAttach = smoothstep(0.0, 0.015, u);

    // Reference palette: Deep Electric Cobalt Mist -> Luminous Sky Cyan -> Pure Ice-White Filament Cores & Sparkles
    const deepCobalt = vec3(0.06, 0.38, 0.98);
    const skyCyan    = vec3(0.28, 0.84, 1.00);
    const iceWhite   = vec3(0.95, 0.995, 1.00);

    const mistCol  = mix(deepCobalt, skyCyan, clamp(mistRadial.mul(0.65).add(fbm.mul(0.35)), 0.0, 1.0));
    const withGlow = mix(mistCol, skyCyan, clamp(strands.mul(0.88), 0.0, 1.0));
    const coreHot  = clamp(pow(clamp(strands, 0.0001, 1.40), 1.50).mul(0.78).add(sparkles.mul(1.35)), 0.0, 1.0);
    const col      = mix(withGlow, iceWhite, coreHot);

    const layerAlpha = mist.mul(0.50).add(strands.mul(0.76)).add(sparkles.mul(1.15));
    const heelScale  = mix(float(1.0), float(0.78), isHeel);
    const alpha      = clamp(layerAlpha.mul(headAttach).mul(meta.w).mul(heelScale), 0.0, 0.95);
    return vec4(col, alpha);
  })();

  mat.colorNode = _trailOut.xyz;
  mat.opacityNode = _trailOut.w;

  const mesh = new T.Mesh(geo, mat);
  mesh.name = 'sonic-blue-afterimage-mesh';
  mesh.userData.keepInArrivalZone = true;
  mesh.userData.notLamp = true;
  mesh.userData.studioPassThrough = true;
  mesh.userData.isGpuParticles = true;
  mesh.frustumCulled = false;
  mesh.raycast = () => {};
  mesh.renderOrder = 6;
  root.add(mesh);

  // Soft icy-blue body speed-aura billboard hugging Sonic's torso/quills while running
  const auraGeo = new T.PlaneGeometry(1.05, 1.05);
  const auraMat = new T.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    blending: T.AdditiveBlending,
    toneMapped: false,
    side: T.DoubleSide
  });
  const _auraOut = Fn(() => {
    const d = length(uv().sub(vec2(0.5, 0.5))).mul(2.0);
    const glow = pow(clamp(float(1.0).sub(d), 0.0001, 1.0), 2.5);
    const col = mix(vec3(0.08, 0.52, 1.0), vec3(0.72, 0.96, 1.0), glow);
    return vec4(col, glow.mul(0.28));
  })();
  auraMat.colorNode = _auraOut.rgb;
  auraMat.opacityNode = _auraOut.a;
  auraMat.userData = { notLamp: true, noDedup: true, dynamicMaterial: true, isGpuParticles: true };

  // =========================================================================
  // PER-EMITTER CONTINUOUS RIBBON STATE (ZERO GC)
  // =========================================================================
  function makeTrack() {
    return {
      initialized: false,
      arcDist: 0,
      nodes: Array.from({ length: SEGMENTS }, () => ({
        x: 0, y: -200, z: 0, age: 99, strength: 0, arc: 0
      }))
    };
  }

  const slots = Array.from({ length: MAX_EMITTERS }, (_, idx) => {
    const aura = new T.Mesh(auraGeo, auraMat);
    aura.name = `sonic-body-speed-aura-${idx}`;
    aura.visible = false;
    aura.renderOrder = 5;
    aura.frustumCulled = false;
    aura.raycast = () => {};
    aura.userData.keepInArrivalZone = true;
    aura.userData.notLamp = true;
    aura.userData.studioPassThrough = true;
    aura.userData.isGpuParticles = true;
    root.add(aura);
    return {
      idx,
      token: null,
      lastTouch: 0,
      aura,
      tracks: Array.from({ length: RIBBONS_PER_EMITTER }, makeTrack),
      dirty: false
    };
  });

  function clearRibbon(ribbonIdx) {
    const base = ribbonIdx * VERTS_PER_RIBBON;
    for (let k = 0; k < SEGMENTS; k++) {
      const vi0 = base + k * 2;
      const vi1 = vi0 + 1;
      posArr[vi0 * 3 + 1] = -200;
      posArr[vi1 * 3 + 1] = -200;
      metaArr[vi0 * 4 + 2] = 0;
      metaArr[vi1 * 4 + 2] = 0;
      metaArr[vi0 * 4 + 3] = 0;
      metaArr[vi1 * 4 + 3] = 0;
    }
  }

  function getSlot(token) {
    for (const sl of slots) if (sl.token === token) return sl;
    for (const sl of slots) {
      if (!sl.token) {
        sl.token = token;
        return sl;
      }
    }
    let oldest = slots[0];
    for (const sl of slots) if (sl.lastTouch < oldest.lastTouch) oldest = sl;
    oldest.token = token;
    oldest.aura.visible = false;
    for (let r = 0; r < RIBBONS_PER_EMITTER; r++) {
      oldest.tracks[r].initialized = false;
      clearRibbon(oldest.idx * RIBBONS_PER_EMITTER + r);
    }
    return oldest;
  }

  let clock = 0;
  let needsUpload = false;

  // Slightly fanned out width (baseHalfW 0.32 -> mid fan 0.44 -> feathered tail 0.14) matching the
  // silky flared wind-wisp silhouette from the reference, locked to exact world `maxLen = 1.45m`!
  const RIBBON_SPECS = [
    // 0: Horizontal torso/quills silky wind-filament fan
    { lat:  0.00, yOff: 0.54, back: -0.02, baseHalfW: 0.30, midHalfW: 0.44, tailHalfW: 0.18, life: 0.30, maxLen: 1.45 },
    // 1: Vertical dorsal quills silky wind-filament fin (full 3D richness from behind in Explorer!)
    { lat:  0.00, yOff: 0.54, back: -0.02, baseHalfW: 0.28, midHalfW: 0.38, tailHalfW: 0.14, life: 0.28, maxLen: 1.38 },
    // 2: Left red-sneaker fine luminous wind wisp
    { lat:  0.14, yOff: 0.14, back:  0.02, baseHalfW: 0.10, midHalfW: 0.13, tailHalfW: 0.04, life: 0.24, maxLen: 1.00 },
    // 3: Right red-sneaker fine luminous wind wisp
    { lat: -0.14, yOff: 0.14, back:  0.02, baseHalfW: 0.10, midHalfW: 0.13, tailHalfW: 0.04, life: 0.24, maxLen: 1.00 }
  ];

  function emit(token, dt, { active, x, y, z, yaw, speed = 0, intensity = 1.0 }) {
    const sl = getSlot(token);
    sl.lastTouch = clock;
    const clampDt = Math.min(Math.max(dt || 0, 0), 0.05);
    const fx = Math.sin(yaw), fz = Math.cos(yaw);
    const rx = fz, rz = -fx;
    const emitStrength = (active && speed >= 2.0)
      ? T.MathUtils.clamp((speed - 1.8) / 2.0, 0.80, 1.0) * intensity
      : 0;

    // Fine 0.065m node spacing for butter-smooth curved wind wisps
    const shiftDist = 0.065;

    if (emitStrength > 0.05) {
      sl.aura.visible = true;
      sl.aura.position.set(x - fx * 0.04, y + 0.54, z - fz * 0.04);
      sl.aura.scale.setScalar(0.84 + 0.22 * emitStrength);
    } else {
      sl.aura.visible = false;
    }

    let anyAlive = false;
    for (let r = 0; r < RIBBONS_PER_EMITTER; r++) {
      const tr = sl.tracks[r];
      const sp = RIBBON_SPECS[r];
      const effLife = sp.life;
      const ex = x - fx * sp.back + rx * sp.lat;
      const ey = y + sp.yOff;
      const ez = z - fz * sp.back + rz * sp.lat;

      if (!tr.initialized) {
        if (emitStrength <= 0.01) continue;
        tr.initialized = true;
        tr.arcDist = 0;
        for (let k = 0; k < SEGMENTS; k++) {
          const n = tr.nodes[k];
          n.x = ex; n.y = ey; n.z = ez;
          n.age = k === 0 ? 0 : (effLife + 1);
          n.strength = k === 0 ? emitStrength : 0;
          n.arc = 0;
        }
      }

      const head = tr.nodes[0];
      const moved = Math.hypot(ex - head.x, ez - head.z);
      if (moved > 4.5) {
        for (let k = 0; k < SEGMENTS; k++) {
          const n = tr.nodes[k];
          n.x = ex; n.y = ey; n.z = ez;
          n.age = effLife + 1;
          n.strength = 0;
          n.arc = tr.arcDist;
        }
        clearRibbon(sl.idx * RIBBONS_PER_EMITTER + r);
        needsUpload = true;
        continue;
      }

      for (let k = 0; k < SEGMENTS; k++) {
        tr.nodes[k].age += clampDt;
      }

      if (moved >= shiftDist || (emitStrength <= 0.01 && head.age >= 0.032)) {
        tr.arcDist += moved;
        for (let k = SEGMENTS - 1; k >= 1; k--) {
          const dst = tr.nodes[k];
          const src = tr.nodes[k - 1];
          dst.x = src.x; dst.y = src.y; dst.z = src.z;
          dst.age = src.age;
          dst.strength = src.strength;
          dst.arc = src.arc;
        }
        head.x = ex; head.y = ey; head.z = ez;
        head.age = 0;
        head.strength = emitStrength;
        head.arc = tr.arcDist;
      } else if (emitStrength > 0.01) {
        head.x = ex; head.y = ey; head.z = ez;
        head.age = 0;
        head.strength = Math.max(head.strength, emitStrength);
      }

      const ribbonIdx = sl.idx * RIBBONS_PER_EMITTER + r;
      const base = ribbonIdx * VERTS_PER_RIBBON;
      let ribbonAlive = false;
      for (let k = 0; k < SEGMENTS; k++) {
        const n = tr.nodes[k];
        const prev = tr.nodes[Math.max(0, k - 1)];
        const next = tr.nodes[Math.min(SEGMENTS - 1, k + 1)];
        let tx = prev.x - next.x;
        let ty = prev.y - next.y;
        let tz = prev.z - next.z;
        const tl = Math.hypot(tx, ty, tz);
        if (tl > 1e-4) {
          tx /= tl; ty /= tl; tz /= tl;
        } else {
          tx = fx; ty = 0; tz = fz;
        }

        const distBehind = Math.max(0, tr.arcDist - n.arc);
        const lenFrac = Math.min(1.0, distBehind / sp.maxLen);
        const lenFade = Math.max(0, 1.0 - lenFrac);
        const ageFade = Math.max(0, 1.0 - n.age / effLife);
        const a = n.strength * lenFade * ageFade;
        if (a > 0.008) ribbonAlive = true;

        // Slight aerodynamic fan-out behind Sonic then silky taper to feathered tips (matches reference!)
        const halfW = (lenFrac < 0.42
          ? T.MathUtils.lerp(sp.baseHalfW, sp.midHalfW, lenFrac / 0.42)
          : T.MathUtils.lerp(sp.midHalfW, sp.tailHalfW, (lenFrac - 0.42) / 0.58)
        ) * (0.78 + 0.22 * n.strength);

        const vi0 = base + k * 2;
        const vi1 = vi0 + 1;
        const p0 = vi0 * 3, p1 = vi1 * 3;
        posArr[p0]     = n.x; posArr[p0 + 1] = n.y; posArr[p0 + 2] = n.z;
        posArr[p1]     = n.x; posArr[p1 + 1] = n.y; posArr[p1 + 2] = n.z;
        tanArr[p0]     = tx;  tanArr[p0 + 1] = ty;  tanArr[p0 + 2] = tz;
        tanArr[p1]     = tx;  tanArr[p1 + 1] = ty;  tanArr[p1 + 2] = tz;
        metaArr[vi0 * 4 + 1] = lenFrac;
        metaArr[vi1 * 4 + 1] = lenFrac;
        metaArr[vi0 * 4 + 2] = halfW;
        metaArr[vi1 * 4 + 2] = halfW;
        metaArr[vi0 * 4 + 3] = a;
        metaArr[vi1 * 4 + 3] = a;
        flowArr[vi0 * 2] = n.arc;
        flowArr[vi1 * 2] = n.arc;
      }

      if (!ribbonAlive) {
        tr.initialized = false;
        clearRibbon(ribbonIdx);
      } else {
        anyAlive = true;
      }
      needsUpload = true;
    }
    sl.dirty = anyAlive;
  }

  function update(dt, viewCam = null) {
    clock += Math.min(Math.max(dt || 0, 0), 0.05);
    if (viewCam) {
      for (const sl of slots) {
        if (sl.aura.visible) sl.aura.quaternion.copy(viewCam.quaternion);
      }
    }
    if (!needsUpload) return;
    posAttr.needsUpdate = true;
    tanAttr.needsUpdate = true;
    metaAttr.needsUpdate = true;
    flowAttr.needsUpdate = true;
    needsUpload = false;
  }

  function clear() {
    for (const sl of slots) {
      sl.dirty = false;
      sl.aura.visible = false;
      for (let r = 0; r < RIBBONS_PER_EMITTER; r++) {
        sl.tracks[r].initialized = false;
        clearRibbon(sl.idx * RIBBONS_PER_EMITTER + r);
      }
    }
    posAttr.needsUpdate = true;
    tanAttr.needsUpdate = true;
    metaAttr.needsUpdate = true;
    flowAttr.needsUpdate = true;
    needsUpload = false;
  }

  return { root, emit, update, clear };
}
