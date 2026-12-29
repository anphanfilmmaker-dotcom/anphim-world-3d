/**
 * sonic-flash-vfx.js
 * Silky Continuous Sonic Blue Afterimage / Motion-Blur Ribbon Trail (1 SINGLE Draw Call, WebGPU + WebGL2 TSL):
 *  - Uses the exact same continuous world-space 3D triangle-strip ribbon architecture as our car trails
 *    (`buildCarSmokeTrails` in campus-life.js) — ZERO jagged lightning bolts, ZERO floating comic stars!
 *  - Emits 3 synchronized silky blue slipstream ribbons per Sonic (Explorer + Campus NPC):
 *      0: Center torso/quills royal-blue -> electric-cyan translucent ghost afterimage stream
 *      1 & 2: Twin left/right sneaker heel speed-wake ribbons curving seamlessly around turns
 *  - Soft rhythmic afterimage ghost-echo waves anchored in world arc-length so the trail reads like
 *    Sonic's iconic translucent blue speed afterimage on both bright daytime asphalt/sand and night streets!
 */
import * as T from 'three';
import {
  Fn, vec2, vec3, vec4, float, attribute,
  positionLocal, cameraPosition,
  abs, max, length, clamp, smoothstep, mix, normalize, cross, sin, pow
} from 'three/tsl';
import { tslFbm3 } from './tsl-shaders/tsl-utils.js';

const MAX_EMITTERS = 4;
const RIBBONS_PER_EMITTER = 3; // 0 = center body ghost ribbon, 1 = left shoe ribbon, 2 = right shoe ribbon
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
  const metaArr = new Float32Array(TOTAL_VERTS * 4); // (side -1/+1, u 0..1, halfWidth, alpha)
  const flowArr = new Float32Array(TOTAL_VERTS * 2); // (worldArcDist, ribbonKind 0=body / 1=heel)
  const idxArr  = new Uint16Array(TOTAL_INDICES);

  let ptr = 0;
  for (let r = 0; r < MAX_RIBBONS; r++) {
    const base = r * VERTS_PER_RIBBON;
    const isHeel = (r % RIBBONS_PER_EMITTER) > 0 ? 1.0 : 0.0;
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
      flowArr[vi0 * 2 + 1] = isHeel;
      flowArr[vi1 * 2 + 1] = isHeel;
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
    toneMapped: true,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2
  });
  mat.userData = { notLamp: true, noDedup: true, dynamicMaterial: true, isGpuParticles: true };

  // Camera-facing ribbon expansion around velocity tangent (center body stream tilts vertically to read like a silhouette wake;
  // twin heel wakes stay 55% road-hugging + 45% camera-facing like car tire ribbons!)
  mat.positionNode = Fn(() => {
    const lp   = positionLocal;
    const tan  = attribute('aTrailTan', 'vec3');
    const meta = attribute('aTrailMeta', 'vec4'); // (side, u, halfW, alpha)
    const flow = attribute('aTrailFlow', 'vec2'); // (arcDist, isHeel)
    const toCam = normalize(cameraPosition.sub(lp));
    const camRaw = cross(toCam, tan);
    const camDir = camRaw.div(max(length(camRaw), 0.0001));
    const horizRaw = cross(vec3(0.0, 1.0, 0.0), tan);
    const horizDir = horizRaw.div(max(length(horizRaw), 0.0001));
    // Body afterimage faces camera cleanly; heel wake hugs ground smoothly like car trails
    const camBlend = mix(float(0.88), float(0.45), flow.y);
    const blended = mix(horizDir, camDir, camBlend);
    const sideDir = blended.div(max(length(blended), 0.0001));
    return lp.add(sideDir.mul(meta.x.mul(meta.z)));
  })();

  // Silky Sonic Royal-Blue -> Sky-Cyan translucent ghost-afterimage shader!
  const _trailOut = Fn(() => {
    const meta   = attribute('aTrailMeta', 'vec4'); // (side -1..+1, u 0..1, halfW, alpha)
    const flow   = attribute('aTrailFlow', 'vec2'); // (worldArcDist, isHeel)
    const v      = meta.x;
    const u      = meta.y;
    const arc    = flow.x;
    const isHeel = flow.y;

    // Soft organic aerodynamic wind-stream wisps + rhythmic translucent ghost-afterimage echo bands
    const wisp = tslFbm3(vec2(arc.mul(0.85), v.mul(1.85).add(isHeel.mul(4.1))));
    const echoWave = float(0.76).add(sin(arc.mul(4.6)).mul(0.24));
    const edgeWobble = wisp.sub(0.5).mul(0.26).mul(smoothstep(0.08, 0.55, u));
    const radial = float(1.0).sub(smoothstep(0.10, 0.98, abs(v.add(edgeWobble))));
    const core = float(1.0).sub(smoothstep(0.0, 0.52, abs(v)));

    // Smooth entry right behind Sonic -> silky fade-out toward tail
    const headFade = smoothstep(0.0, 0.065, u);
    const tailFade = float(1.0).sub(pow(smoothstep(0.18, 1.0, u), 1.35));

    // Iconic Sonic Cobalt-Blue outer slipstream -> vivid Sky-Cyan mid -> luminous pale-cyan ghost core
    const deepSonicBlue = vec3(0.04, 0.34, 1.00);
    const brightCyan    = vec3(0.14, 0.80, 1.00);
    const ghostCore     = vec3(0.76, 0.96, 1.00);
    const bodyCol = mix(deepSonicBlue, brightCyan, smoothstep(0.10, 0.76, radial.mul(0.72).add(wisp.mul(0.28))));
    const col = mix(bodyCol, ghostCore, core.mul(float(1.0).sub(u.mul(0.60))).mul(0.62));

    const maxOp = mix(float(0.84), float(0.68), isHeel);
    const alpha = clamp(radial.mul(headFade).mul(tailFade).mul(echoWave).mul(meta.w).mul(maxOp), 0.0, 0.88);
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

  const slots = Array.from({ length: MAX_EMITTERS }, (_, idx) => ({
    idx,
    token: null,
    lastTouch: 0,
    tracks: [makeTrack(), makeTrack(), makeTrack()],
    dirty: false
  }));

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
    // Evict oldest unused slot
    let oldest = slots[0];
    for (const sl of slots) if (sl.lastTouch < oldest.lastTouch) oldest = sl;
    oldest.token = token;
    for (let r = 0; r < RIBBONS_PER_EMITTER; r++) {
      oldest.tracks[r].initialized = false;
      clearRibbon(oldest.idx * RIBBONS_PER_EMITTER + r);
    }
    return oldest;
  }

  let clock = 0;
  let needsUpload = false;

  const RIBBON_SPECS = [
    // 0: Center body/quills translucent blue ghost-afterimage stream (reads crisply in BOTH Overview & Explorer!)
    { lat:  0.00, yOff: 0.56, back: 0.22, baseHalfW: 0.44, tailHalfW: 0.10, life: 0.50 },
    // 1: Left red-sneaker heel slipstream wake
    { lat:  0.16, yOff: 0.18, back: 0.16, baseHalfW: 0.13, tailHalfW: 0.03, life: 0.42 },
    // 2: Right red-sneaker heel slipstream wake
    { lat: -0.16, yOff: 0.18, back: 0.16, baseHalfW: 0.13, tailHalfW: 0.03, life: 0.42 }
  ];

  function emit(token, dt, { active, x, y, z, yaw, speed = 0, intensity = 1.0 }) {
    const sl = getSlot(token);
    sl.lastTouch = clock;
    const clampDt = Math.min(Math.max(dt || 0, 0), 0.05);
    const fx = Math.sin(yaw), fz = Math.cos(yaw);
    const rx = fz, rz = -fx; // Sonic's right vector
    const emitStrength = (active && speed >= 2.0)
      ? T.MathUtils.clamp((speed - 1.8) / 2.2, 0.62, 1.0) * intensity
      : 0;

    let anyAlive = false;
    for (let r = 0; r < RIBBONS_PER_EMITTER; r++) {
      const tr = sl.tracks[r];
      const sp = RIBBON_SPECS[r];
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
          n.age = k === 0 ? 0 : (sp.life + 1);
          n.strength = k === 0 ? emitStrength : 0;
          n.arc = 0;
        }
      }

      // Guard against teleport/respawn jumps (> 4.5m in 1 tick)
      const head = tr.nodes[0];
      const moved = Math.hypot(ex - head.x, ez - head.z);
      if (moved > 4.5) {
        for (let k = 0; k < SEGMENTS; k++) {
          const n = tr.nodes[k];
          n.x = ex; n.y = ey; n.z = ez;
          n.age = sp.life + 1;
          n.strength = 0;
          n.arc = tr.arcDist;
        }
        clearRibbon(sl.idx * RIBBONS_PER_EMITTER + r);
        needsUpload = true;
        continue;
      }

      // Age existing nodes smoothly
      for (let k = 0; k < SEGMENTS; k++) {
        tr.nodes[k].age += clampDt;
      }

      // Shift ribbon forward smoothly whenever Sonic advances >= 0.14m (curved continuous strip, zero stepping!)
      if (moved >= 0.14 || (emitStrength <= 0.01 && head.age >= 0.035)) {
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
        // Keep head tightly anchored & fresh right behind Sonic between shifts
        head.x = ex; head.y = ey; head.z = ez;
        head.age = 0;
        head.strength = Math.max(head.strength, emitStrength);
      }

      // Write vertex buffers for this ribbon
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

        const u = k / (SEGMENTS - 1);
        const ageFade = Math.max(0, 1.0 - n.age / sp.life);
        const a = n.strength * ageFade;
        if (a > 0.008) ribbonAlive = true;

        const halfW = T.MathUtils.lerp(sp.baseHalfW, sp.tailHalfW, Math.pow(u, 0.85)) * (0.65 + 0.35 * n.strength);

        const vi0 = base + k * 2;
        const vi1 = vi0 + 1;
        const p0 = vi0 * 3, p1 = vi1 * 3;
        posArr[p0]     = n.x; posArr[p0 + 1] = n.y; posArr[p0 + 2] = n.z;
        posArr[p1]     = n.x; posArr[p1 + 1] = n.y; posArr[p1 + 2] = n.z;
        tanArr[p0]     = tx;  tanArr[p0 + 1] = ty;  tanArr[p0 + 2] = tz;
        tanArr[p1]     = tx;  tanArr[p1 + 1] = ty;  tanArr[p1 + 2] = tz;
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

  function update(dt) {
    clock += Math.min(Math.max(dt || 0, 0), 0.05);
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
