/**
 * sonic-flash-vfx.js
 * Anime / Cyberpunk Layered Geometric Blue Speed-Bar Sonic Trail (1 Draw Call, Pure TSL, WebGPU + WebGL2):
 *  - Modeled directly after the high-velocity layered horizontal speed-bar reference:
 *      • Dual-layer crisp stacked horizontal speed bars (broad cobalt/cyan hero bars + fine overlapping laser stripes)
 *      • Forward-slanted aerodynamic bevel cuts & staggered kinetic bar lengths (no boxy outer edges, no wavy noodles!)
 *      • Intense ice-white kinetic core flash erupting directly off Sonic's torso/quills
 *      • Razor-sharp white-tipped horizontal shooting speed-needles streaming backward in world space
 *  - Crossed 3D tangent-space ribbons (horizontal torso + vertical dorsal quills + twin red-sneaker speed-bars)
 *    anchored directly inside Sonic's body (`back: -0.02m`) and locked to exact physical world arc-length
 *    (`maxLen = 1.65m` body / `1.05m` shoes) so Explorer Mode and Normal Mode look 100% identical with zero twisting!
 */
import * as T from 'three';
import {
  Fn, uv, vec2, vec3, vec4, float, attribute,
  positionLocal,
  abs, max, length, clamp, smoothstep, mix, cross, sin, pow, exp, floor, fract, step
} from 'three/tsl';

const MAX_EMITTERS = 4;
// 0 = horizontal torso/quills speed-bar fan, 1 = vertical dorsal quills speed-bar fin, 2 = left shoe, 3 = right shoe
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
  const vfx = createSonicSpeedBarTrails(scene);
  _scenePool.set(scene, vfx);
  return vfx;
}

function createSonicSpeedBarTrails(scene) {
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

  // Pure TSL Stacked Geometric Speed-Bars + Ice-White Core Flash + White Shooting Needles
  const _trailOut = Fn(() => {
    const meta = attribute('aTrailMeta', 'vec4'); // (side -1..+1, u 0..1, halfW, alpha)
    const flow = attribute('aTrailFlow', 'vec2'); // (worldArcDist, ribbonMode)
    const v    = meta.x;
    const u    = meta.y;
    const arc  = flow.x;
    const mode = flow.y;
    const isHeel = smoothstep(1.4, 1.8, mode);

    const v01 = v.mul(0.5).add(0.5); // 0..1 across ribbon width
    const radialCenter = clamp(float(1.0).sub(abs(v)), 0.0, 1.0); // 1 at spine, 0 at outer edge

    // Helper deterministic hash
    const hash1 = (n) => fract(sin(n.mul(127.1).add(311.7)).mul(43758.5453));

    // =========================================================================
    // LAYER 1: Broad Stacked Geometric Speed-Bars (11 crisp horizontal lanes)
    // =========================================================================
    const lanes1 = float(11.0);
    const lc1    = v01.mul(lanes1);
    const id1    = floor(lc1);
    const lf1    = fract(lc1);
    const h1a    = hash1(id1.add(mode.mul(19.3)));
    const h1b    = hash1(id1.mul(2.37).add(7.1).add(mode.mul(11.7)));
    const h1c    = hash1(id1.mul(5.13).add(3.9).add(mode.mul(23.1)));

    // Crisp anti-aliased bar height with razor-sharp parallel separation
    const barBand1 = smoothstep(0.05, 0.14, lf1).mul(smoothstep(0.95, 0.86, lf1));

    // Forward-slanted aerodynamic parallelogram edge + swept chevron start (tucked cleanly into Sonic's silhouette!)
    const slantU1 = u.sub(lf1.sub(0.5).mul(0.06));
    const pulse1  = sin(arc.mul(float(2.4).add(h1a.mul(2.2))).add(h1b.mul(18.0))).mul(0.5).add(0.5);
    const maxLen1 = clamp(
      float(0.28).add(pow(clamp(radialCenter, 0.0001, 1.0), 0.72).mul(0.66)).mul(float(0.62).add(h1a.mul(0.24)).add(pulse1.mul(0.24))),
      0.14,
      1.0
    );
    // Sliding kinetic sub-bar packet rushing backward along the lane
    const segPhase1 = fract(slantU1.mul(1.25).add(arc.mul(float(0.85).add(h1c.mul(0.65)))).add(h1b));
    const segBoost1 = float(0.65).add(smoothstep(0.08, 0.22, segPhase1).mul(smoothstep(0.96, 0.55, segPhase1)).mul(0.55));
    const barLenMask1 = float(1.0).sub(smoothstep(maxLen1.mul(0.32), maxLen1, slantU1));
    // Swept arrow leading edge: center lanes ignite right on Sonic's back, outer lanes stagger backward smoothly!
    const uStart1     = abs(v).mul(0.24).add(h1c.mul(0.06));
    const barStart1   = smoothstep(uStart1, uStart1.add(0.075), slantU1);
    // Gate out outermost sparse lanes slightly so silhouette steps cleanly (no rectangular box!)
    const outerGate1  = smoothstep(0.04, 0.26, radialCenter.add(h1a.mul(0.18)));
    const barMask1    = barBand1.mul(barLenMask1).mul(barStart1).mul(outerGate1).mul(segBoost1);

    // =========================================================================
    // LAYER 2: Fine Sleek Laser Speed-Stripes (24 crisp overlapping thin lanes)
    // =========================================================================
    const lanes2 = float(24.0);
    const lc2    = v01.mul(lanes2).add(0.37);
    const id2    = floor(lc2);
    const lf2    = fract(lc2);
    const h2a    = hash1(id2.add(41.7).add(mode.mul(13.1)));
    const h2b    = hash1(id2.mul(3.19).add(17.3).add(mode.mul(7.9)));

    const barBand2 = smoothstep(0.12, 0.24, lf2).mul(smoothstep(0.88, 0.76, lf2));
    const slantU2  = u.sub(lf2.sub(0.5).mul(0.05));
    const maxLen2  = clamp(float(0.22).add(radialCenter.mul(0.76)).mul(float(0.55).add(h2a.mul(0.50))), 0.12, 1.0);
    const seg2     = fract(slantU2.mul(1.85).add(arc.mul(float(1.4).add(h2b.mul(1.1)))).add(h2a.mul(6.0)));
    const segMask2 = smoothstep(0.06, 0.16, seg2).mul(smoothstep(0.82, 0.32, seg2));
    const gate2    = step(0.38, h2a);
    const uStart2  = abs(v).mul(0.22).add(h2b.mul(0.05));
    const barStart2 = smoothstep(uStart2, uStart2.add(0.065), slantU2);
    const barMask2 = barBand2.mul(float(1.0).sub(smoothstep(maxLen2.mul(0.25), maxLen2, slantU2))).mul(barStart2).mul(segMask2).mul(gate2);

    // =========================================================================
    // LAYER 3: Razor-Sharp White-Tipped Shooting Speed-Needles (•━━━)
    // =========================================================================
    const nCoord = vec2(u.mul(2.1).add(arc.mul(1.65)), v01.mul(19.0).add(mode.mul(6.3)));
    const nCell  = floor(nCoord);
    const nFrac  = fract(nCoord);
    const nrA    = hash1(nCell.x.mul(13.7).add(nCell.y.mul(57.3)));
    const nrB    = hash1(nCell.x.mul(31.1).add(nCell.y.mul(19.7)));
    const ny     = float(0.22).add(nrB.mul(0.56));
    const nx     = float(0.14).add(nrA.mul(0.38));
    // Crisp razor-thin vertical needle thickness + pinpoint head + sleek backward tail
    const nvD    = abs(nFrac.y.sub(ny)).div(0.075);
    const nVert  = exp(nvD.mul(nvD).negate());
    const nHead  = smoothstep(nx.sub(0.045), nx, nFrac.x);
    const nTail  = smoothstep(nx.add(0.42), nx, nFrac.x);
    const nGate  = step(0.62, nrA).mul(smoothstep(0.05, 0.25, radialCenter)).mul(float(1.0).sub(smoothstep(0.55, 0.96, u)));
    const needles = nVert.mul(nHead).mul(nTail).mul(nGate).mul(float(1.0).sub(isHeel.mul(0.45)));

    // =========================================================================
    // LAYER 4: Blazing Ice-White Kinetic Core Flare right off Sonic's Body
    // =========================================================================
    const uCore = u.div(0.26);
    const vCore = v.div(0.44);
    const coreGlow = exp(uCore.mul(uCore).add(vCore.mul(vCore)).negate());
    const coreFlare = coreGlow.mul(float(0.52).add(clamp(barMask1.add(barMask2), 0.0, 1.0).mul(0.65)));

    // =========================================================================
    // COLOR PALETTE (Exact Layered Multi-Tone Cobalt -> Cyan -> Ice-White!)
    // =========================================================================
    const deepRoyal = vec3(0.03, 0.14, 0.94); // Rich saturated royal-cobalt bars
    const midCobalt = vec3(0.04, 0.44, 0.98); // Electric mid-blue bars
    const neonCyan  = vec3(0.10, 0.88, 1.00); // Vivid neon-cyan hero bars
    const iceSky    = vec3(0.58, 0.97, 1.00); // Bright icy-cyan accent stripes
    const pureWhite = vec3(1.00, 1.00, 1.00); // Core flash & needle tips

    // Assign each broad lane its own layered blue-to-cyan hue tier (matching the multi-tone reference!)
    const bar1ColA = mix(deepRoyal, midCobalt, smoothstep(0.15, 0.55, h1b));
    const bar1Col  = mix(bar1ColA, neonCyan, smoothstep(0.42, 0.88, h1b.add(radialCenter.mul(0.28))));
    const bar2Col  = mix(neonCyan, iceSky, h2b);

    // Subtle deep-blue kinetic glow bed binding the front half of the stacked bars
    const backBed  = pow(clamp(radialCenter, 0.0001, 1.0), 1.65).mul(pow(clamp(float(1.0).sub(u), 0.0001, 1.0), 1.75)).mul(0.32);

    const w1 = clamp(barMask1, 0.0, 1.2);
    const w2 = clamp(barMask2, 0.0, 1.0);
    let col  = mix(deepRoyal, bar1Col, clamp(w1.mul(0.95), 0.0, 1.0));
    col      = mix(col, bar2Col, clamp(w2.mul(0.82), 0.0, 1.0));
    col      = mix(col, pureWhite, clamp(coreFlare.mul(0.92).add(needles.mul(1.35)), 0.0, 1.0));

    const headAttach = smoothstep(abs(v).mul(0.14), abs(v).mul(0.14).add(0.06), u);
    const heelScale  = mix(float(1.0), float(0.82), isHeel);
    const rawAlpha   = backBed.add(w1.mul(0.76)).add(w2.mul(0.68)).add(coreFlare.mul(0.72)).add(needles.mul(1.15));
    const alpha      = clamp(rawAlpha.mul(headAttach).mul(meta.w).mul(heelScale), 0.0, 0.96);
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

  // Crisp bright white-cyan kinetic core burst aura hugging Sonic's torso while running
  const auraGeo = new T.PlaneGeometry(1.15, 0.92);
  const auraMat = new T.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    blending: T.AdditiveBlending,
    toneMapped: false,
    side: T.DoubleSide
  });
  const _auraOut = Fn(() => {
    const p = uv().sub(vec2(0.5, 0.5)).mul(vec2(2.0, 2.3));
    const d = length(p);
    const glow = pow(clamp(float(1.0).sub(d), 0.0001, 1.0), 2.3);
    const col = mix(vec3(0.06, 0.62, 1.0), vec3(0.92, 1.0, 1.0), pow(clamp(glow, 0.0001, 1.0), 1.4));
    return vec4(col, glow.mul(0.36));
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

  // Compact exact world arc-length (`maxLen = 1.65m` body / `1.05m` shoes):
  // Tightly tucked at Sonic's hips (`baseHalfW: 0.28m`) -> fans sleekly behind (`midHalfW: 0.44m`) so ZERO straight corner pokes out!
  const RIBBON_SPECS = [
    // 0: Horizontal torso/quills stacked blue speed-bar fan
    { lat:  0.00, yOff: 0.54, back: -0.02, baseHalfW: 0.28, midHalfW: 0.44, tailHalfW: 0.34, life: 0.30, maxLen: 1.65 },
    // 1: Vertical dorsal quills stacked blue speed-bar fin
    { lat:  0.00, yOff: 0.54, back: -0.02, baseHalfW: 0.30, midHalfW: 0.42, tailHalfW: 0.30, life: 0.28, maxLen: 1.56 },
    // 2: Left red-sneaker crisp cyan speed-bar streak
    { lat:  0.14, yOff: 0.14, back:  0.02, baseHalfW: 0.11, midHalfW: 0.15, tailHalfW: 0.10, life: 0.24, maxLen: 1.05 },
    // 3: Right red-sneaker crisp cyan speed-bar streak
    { lat: -0.14, yOff: 0.14, back:  0.02, baseHalfW: 0.11, midHalfW: 0.15, tailHalfW: 0.10, life: 0.24, maxLen: 1.05 }
  ];

  function emit(token, dt, { active, x, y, z, yaw, speed = 0, intensity = 1.0 }) {
    const sl = getSlot(token);
    sl.lastTouch = clock;
    const clampDt = Math.min(Math.max(dt || 0, 0), 0.05);
    const fx = Math.sin(yaw), fz = Math.cos(yaw);
    const rx = fz, rz = -fx;
    const emitStrength = (active && speed >= 2.0)
      ? T.MathUtils.clamp((speed - 1.8) / 2.0, 0.82, 1.0) * intensity
      : 0;

    // Fine 0.068m spacing keeps parallel speed bars sleek & continuous around curves
    const shiftDist = 0.068;

    if (emitStrength > 0.05) {
      sl.aura.visible = true;
      sl.aura.position.set(x - fx * 0.05, y + 0.54, z - fz * 0.05);
      sl.aura.scale.setScalar(0.86 + 0.22 * emitStrength);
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
        const lenFade = lenFrac < 0.78 ? 1.0 : Math.max(0, (1.0 - lenFrac) / 0.22);
        const ageFade = Math.max(0, 1.0 - n.age / effLife);
        const a = n.strength * lenFade * Math.min(1.0, ageFade * 1.45);
        if (a > 0.008) ribbonAlive = true;

        // Tightly tucked at Sonic's silhouette (`baseHalfW`) then sleekly flared behind (`midHalfW -> tailHalfW`)
        const halfW = (lenFrac < 0.28
          ? T.MathUtils.lerp(sp.baseHalfW, sp.midHalfW, lenFrac / 0.28)
          : T.MathUtils.lerp(sp.midHalfW, sp.tailHalfW, (lenFrac - 0.28) / 0.72)
        ) * (0.86 + 0.14 * n.strength);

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
