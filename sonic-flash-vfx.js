/**
 * sonic-flash-vfx.js
 * Body-Attached Volumetric Crossed-Ribbon Sonic Speed Trail (1 SINGLE Draw Call, WebGPU + WebGL2 TSL):
 *  - Physically originates INSIDE Sonic's blue torso/quills (`back = -0.02m`) & red sneakers (`back = 0.00m`)
 *    with ZERO empty air gap (`headFade` removed at origin — full contact bleed off his quills & heels!).
 *  - Uses a **crossed 3D volumetric stream** (0: horizontal torso/quills wake, 1: vertical dorsal quills fin,
 *    2 & 3: twin left/right sneaker heel streaks) with deterministic tangent-space axes so it NEVER twists,
 *    flips, or pinches when viewed directly from behind by the Explorer chase camera OR from 60° above in Overview!
 *  - Adds a synchronized soft royal-blue/cyan body speed-envelope aura hugging Sonic's silhouette while running
 *    so the energy visibly radiates directly off Sonic himself.
 */
import * as T from 'three';
import {
  Fn, uv, vec2, vec3, vec4, float, attribute,
  positionLocal,
  abs, max, length, clamp, smoothstep, mix, cross, sin, pow
} from 'three/tsl';
import { tslFbm3 } from './tsl-shaders/tsl-utils.js';

const MAX_EMITTERS = 4;
// 0 = horizontal torso/quills stream, 1 = vertical dorsal quills stream, 2 = left shoe, 3 = right shoe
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
  const metaArr = new Float32Array(TOTAL_VERTS * 4); // (side -1/+1, u 0..1, halfWidth, alpha)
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
    toneMapped: true,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2
  });
  mat.userData = { notLamp: true, noDedup: true, dynamicMaterial: true, isGpuParticles: true };

  // Deterministic tangent-space crossed 3D expansion (ZERO camera-billboard flipping/twisting in Explorer!):
  //  - Mode 0 & 2 (horizontal body + sneaker wakes): expand strictly along right-hand horizontal vector `cross(UP, tan)`
  //  - Mode 1 (vertical dorsal quills fin): expand strictly perpendicular vertically `cross(tan, horizDir)`
  // Together, Modes 0 + 1 form a true 3D crossed "+" speed envelope that looks identically full & rich
  // from BOTH Overview (60° top-down) AND Explorer (chase cam directly behind Sonic)!
  mat.positionNode = Fn(() => {
    const lp   = positionLocal;
    const tan  = attribute('aTrailTan', 'vec3');
    const meta = attribute('aTrailMeta', 'vec4'); // (side, u, halfW, alpha)
    const flow = attribute('aTrailFlow', 'vec2'); // (arcDist, ribbonMode)
    const horizRaw = cross(vec3(0.0, 1.0, 0.0), tan);
    const horizDir = horizRaw.div(max(length(horizRaw), 0.0001));
    const vertRaw  = cross(tan, horizDir);
    const vertDir  = vertRaw.div(max(length(vertRaw), 0.0001));
    const isVert   = smoothstep(0.5, 0.9, flow.y).mul(float(1.0).sub(smoothstep(1.1, 1.5, flow.y)));
    const sideDir  = mix(horizDir, vertDir, isVert);
    return lp.add(sideDir.mul(meta.x.mul(meta.z)));
  })();

  // Silky Sonic Cobalt-Blue -> Electric-Cyan translucent speed-wake shader!
  // Zero artificial air-gap at head (`u = 0` starts right inside Sonic's torso/quills with smooth organic bleed!)
  const _trailOut = Fn(() => {
    const meta = attribute('aTrailMeta', 'vec4'); // (side -1..+1, u 0..1, halfW, alpha)
    const flow = attribute('aTrailFlow', 'vec2'); // (worldArcDist, ribbonMode)
    const v    = meta.x;
    const u    = meta.y;
    const arc  = flow.x;
    const isHeel = smoothstep(1.4, 1.8, flow.y);

    // Aerodynamic wind-stream wisps + subtle ghost-echo cadence anchored in world distance
    const wisp = tslFbm3(vec2(arc.mul(0.95), v.mul(1.9).add(flow.y.mul(3.7))));
    const echoWave = float(0.82).add(sin(arc.mul(4.8)).mul(0.18));
    const edgeWobble = wisp.sub(0.5).mul(0.24).mul(smoothstep(0.05, 0.45, u));
    const radial = float(1.0).sub(smoothstep(0.08, 0.98, abs(v.add(edgeWobble))));
    const core = float(1.0).sub(smoothstep(0.0, 0.48, abs(v)));

    // Immediate attachment right off Sonic's body (tiny 0.015 anti-alias feather, ZERO floating gap!)
    const headAttach = smoothstep(0.0, 0.015, u);
    const tailFade = float(1.0).sub(pow(smoothstep(0.12, 1.0, u), 1.35));

    // Rich Sonic Royal-Blue outer slipstream -> vivid Sky-Cyan mid -> luminous cyan speed core near Sonic's quills
    const deepSonicBlue = vec3(0.04, 0.34, 1.00);
    const brightCyan    = vec3(0.16, 0.80, 1.00);
    const ghostCore     = vec3(0.80, 0.96, 1.00);
    const bodyCol = mix(deepSonicBlue, brightCyan, smoothstep(0.12, 0.78, radial.mul(0.72).add(wisp.mul(0.28))));
    const col = mix(bodyCol, ghostCore, core.mul(float(1.0).sub(u.mul(0.55))).mul(0.65));

    const maxOp = mix(float(0.76), float(0.64), isHeel);
    const alpha = clamp(radial.mul(headAttach).mul(tailFade).mul(echoWave).mul(meta.w).mul(maxOp), 0.0, 0.84);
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

  // Soft body speed-aura billboard hugging Sonic's torso/quills while running so the blue slipstream
  // visibly radiates straight out of his silhouette (shared 1 geometry + 1 material!)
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
    const glow = pow(clamp(float(1.0).sub(d), 0.0001, 1.0), 2.3);
    const col = mix(vec3(0.08, 0.48, 1.0), vec3(0.55, 0.92, 1.0), glow);
    return vec4(col, glow.mul(0.32));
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

  // All 4 streams anchor directly INSIDE Sonic's quills/torso & sneakers (`back <= 0.02`) -> ZERO detached air gap!
  // Locked by exact world `maxLen` (meters) so Normal Mode (4.8 m/s) & Explorer Mode (6.4–11.5 m/s) produce
  // the EXACT SAME crisp, compact ~1.35m speed wake (never an over-long noodle tail!).
  const RIBBON_SPECS = [
    // 0: Horizontal torso/quills blue slipstream
    { lat:  0.00, yOff: 0.54, back: -0.02, baseHalfW: 0.34, tailHalfW: 0.04, life: 0.28, maxLen: 1.35 },
    // 1: Vertical dorsal quills stream (full 3D thickness from behind in Explorer chase cam & side views!)
    { lat:  0.00, yOff: 0.54, back: -0.02, baseHalfW: 0.30, tailHalfW: 0.04, life: 0.27, maxLen: 1.30 },
    // 2: Left red-sneaker heel streak anchored right on the shoe
    { lat:  0.14, yOff: 0.14, back:  0.02, baseHalfW: 0.10, tailHalfW: 0.02, life: 0.22, maxLen: 0.95 },
    // 3: Right red-sneaker heel streak anchored right on the shoe
    { lat: -0.14, yOff: 0.14, back:  0.02, baseHalfW: 0.10, tailHalfW: 0.02, life: 0.22, maxLen: 0.95 }
  ];

  function emit(token, dt, { active, x, y, z, yaw, speed = 0, intensity = 1.0 }) {
    const sl = getSlot(token);
    sl.lastTouch = clock;
    const clampDt = Math.min(Math.max(dt || 0, 0), 0.05);
    const fx = Math.sin(yaw), fz = Math.cos(yaw);
    const rx = fz, rz = -fx;
    const emitStrength = (active && speed >= 2.0)
      ? T.MathUtils.clamp((speed - 1.8) / 2.0, 0.78, 1.0) * intensity
      : 0;

    // Fine node spacing (~0.065m) so the compact 1.35m trail stays butter-smooth around tight curves in BOTH modes!
    const shiftDist = 0.065;

    // Update body speed-aura halo right on Sonic's torso/quills
    if (emitStrength > 0.05) {
      sl.aura.visible = true;
      sl.aura.position.set(x - fx * 0.04, y + 0.54, z - fz * 0.04);
      const aScale = 0.85 + 0.22 * emitStrength;
      sl.aura.scale.setScalar(aScale);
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
        // Continuously glue node 0 directly onto Sonic's live body every single frame (0px lag!)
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
        const a = n.strength * lenFade * lenFade * ageFade;
        if (a > 0.008) ribbonAlive = true;

        const halfW = T.MathUtils.lerp(sp.baseHalfW, sp.tailHalfW, Math.pow(lenFrac, 0.8)) * (0.76 + 0.24 * n.strength);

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
