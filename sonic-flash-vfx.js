/**
 * sonic-flash-vfx.js
 * Ghibli Painterly Dry-Brush Sonic Wind & Energy Wakes (1 SINGLE Draw Call, Pure TSL, WebGPU + WebGL2):
 *  - Built on the exact painterly dry-brush stipple-erosion architecture as the campus car tire wakes
 *    (`buildCarSmokeTrails`), tailored to Sonic's iconic electric-blue wind & speed identity:
 *      • 3 harmonious organic ribbons per Sonic (NO rigid cardboard `+` cross!):
 *          0: Hero dorsal/quills painterly sky-cobalt & ice-white wind wake (soft flip-free camera tilt)
 *          1 & 2: Twin ground-hugging left/right red-sneaker painterly wakes (`y = 0.08m`) weaving behind his shoes!
 *      • 100% STATIONARY world-locked brush texture (`worldArcDist`): strokes stay pinned to the exact spot
 *        Sonic just ran through, gently drifting upward, blooming wider on turns (`turnBoost`), and eroding
 *        via dry-brush stipple dissolve into hand-painted cyan-white gouache flecks!
 *      • ACES `toneMapped: true` Ghibli color harmony (vibrant Sonic cobalt -> sky cyan -> crisp painted white
 *        crests) that blends naturally into both sunlit grass and moonlit asphalt with ZERO neon plastic burn
 *        and ZERO GTAO dark shadow corruption (`isGpuParticles: true`).
 */
import * as T from 'three';
import {
  Fn, vec2, vec3, vec4, float, attribute, uniform,
  positionLocal, cameraPosition,
  abs, max, length, normalize, dot, clamp, smoothstep, mix, cross, pow, step
} from 'three/tsl';
import { tslNoise2, tslFbm3 } from './tsl-shaders/tsl-utils.js';

const MAX_EMITTERS = 4;
// 0 = Hero torso/quills painterly wind-energy wake, 1 = Left red-sneaker wake, 2 = Right red-sneaker wake
const RIBBONS_PER_EMITTER = 3;
const MAX_RIBBONS = MAX_EMITTERS * RIBBONS_PER_EMITTER;
const SEGMENTS = 32; // Smooth sweeping curves up to ~6.5m–7.5m on full sprint!
const VERTS_PER_RIBBON = SEGMENTS * 2;
const TOTAL_VERTS = MAX_RIBBONS * VERTS_PER_RIBBON;
const QUADS_PER_RIBBON = SEGMENTS - 1;
const TOTAL_INDICES = MAX_RIBBONS * QUADS_PER_RIBBON * 6;

const _scenePool = new WeakMap();

export function getSharedSonicFlashVfx(scene) {
  if (!scene) return null;
  if (_scenePool.has(scene)) return _scenePool.get(scene);
  const vfx = createPainterlySonicWakes(scene);
  _scenePool.set(scene, vfx);
  return vfx;
}

function createPainterlySonicWakes(scene) {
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
  const flowArr = new Float32Array(TOTAL_VERTS * 4); // (worldArcDist, ribbonSeed, tiltWeight, isShoe)
  const idxArr  = new Uint16Array(TOTAL_INDICES);

  let ptr = 0;
  for (let r = 0; r < MAX_RIBBONS; r++) {
    const base = r * VERTS_PER_RIBBON;
    const localIdx = r % RIBBONS_PER_EMITTER;
    const seed = ((r * 0.6180339887) % 1.0);
    const isShoe = localIdx > 0 ? 1.0 : 0.0;
    // Soft organic camera tilt: ground shoe wakes hug the road (30% cam tilt, matching cars!),
    // hero body wind wake tilts gently (48% cam tilt) so it reads lush & painterly from every angle!
    const tiltWeight = isShoe > 0.5 ? 0.30 : 0.48;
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
      flowArr[vi0 * 4 + 1] = seed;
      flowArr[vi1 * 4 + 1] = seed;
      flowArr[vi0 * 4 + 2] = tiltWeight;
      flowArr[vi1 * 4 + 2] = tiltWeight;
      flowArr[vi0 * 4 + 3] = isShoe;
      flowArr[vi1 * 4 + 3] = isShoe;
    }
  }

  const geo = new T.BufferGeometry();
  const posAttr  = new T.BufferAttribute(posArr, 3);
  const tanAttr  = new T.BufferAttribute(tanArr, 3);
  const metaAttr = new T.BufferAttribute(metaArr, 4);
  const flowAttr = new T.BufferAttribute(flowArr, 4);
  posAttr.setUsage(T.DynamicDrawUsage);
  tanAttr.setUsage(T.DynamicDrawUsage);
  metaAttr.setUsage(T.DynamicDrawUsage);
  flowAttr.setUsage(T.DynamicDrawUsage);
  geo.setAttribute('position', posAttr);
  geo.setAttribute('aTrailTan', tanAttr);
  geo.setAttribute('aTrailMeta', metaAttr);
  geo.setAttribute('aTrailFlow', flowAttr);
  geo.setIndex(new T.BufferAttribute(idxArr, 1));

  const uNightDim = uniform(0.0);

  const mat = new T.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
    blending: T.NormalBlending,
    fog: false,
    toneMapped: true, // Harmonizes naturally with ACES Filmic & Ghibli Day/Night lighting!
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2
  });
  mat.userData = { notLamp: true, noDedup: true, dynamicMaterial: true, isGpuParticles: true };

  // Flip-free ground/trajectory ribbon with soft camera tilt (same organic feel as car tire wakes,
  // with sign-alignment guard so looking straight down Sonic's back in Explorer NEVER twists!)
  mat.positionNode = Fn(() => {
    const lp   = positionLocal;
    const tan  = attribute('aTrailTan', 'vec3');
    const meta = attribute('aTrailMeta', 'vec4'); // (side, u, halfW, alpha)
    const flow = attribute('aTrailFlow', 'vec4'); // (arcDist, seed, tiltWeight, isShoe)

    const horizRaw = cross(vec3(0.0, 1.0, 0.0), tan);
    const horizDir = horizRaw.div(max(length(horizRaw), 0.0001));

    const toCam    = normalize(cameraPosition.sub(lp));
    const camRaw   = cross(toCam, tan);
    const camLen   = length(camRaw);
    const camUnit  = camRaw.div(max(camLen, 0.0001));
    // Always keep camUnit on the same handedness as horizDir + smoothly zero out near-parallel chase view!
    const align    = mix(float(-1.0), float(1.0), step(0.0, dot(camUnit, horizDir)));
    const camSafe  = camUnit.mul(align);
    const camValid = smoothstep(0.10, 0.38, camLen);

    const blended  = mix(horizDir, camSafe, flow.z.mul(camValid));
    const sideDir  = blended.div(max(length(blended), 0.0001));
    return lp.add(sideDir.mul(meta.x.mul(meta.z)));
  })();

  // Ghibli Painterly Dry-Brush & Gouache Stipple-Erosion Shader anchored in STATIONARY world arc-length!
  const _trailOut = Fn(() => {
    const meta   = attribute('aTrailMeta', 'vec4'); // (side -1..+1, u 0..1, halfW, alpha)
    const flow   = attribute('aTrailFlow', 'vec4'); // (worldArcDist, seed, tiltWeight, isShoe)
    const v      = meta.x;
    const u      = meta.y;
    const arc    = flow.x;
    const seed   = flow.y;
    const isShoe = flow.w;

    // Stationary world-pinned painterly brush strokes (never slides like a conveyor belt!)
    const macroCloud   = tslFbm3(vec2(arc.mul(0.88).add(seed.mul(17.3)), v.mul(1.55).add(seed.mul(9.1))));
    const brushSpeckle = tslNoise2(vec2(arc.mul(3.10).add(seed.mul(6.7)), v.mul(4.20).sub(u.mul(0.9))));
    const painterly    = macroCloud.mul(0.60).add(brushSpeckle.mul(0.40));

    // Organic hand-painted edge wobble + feathered cross-width profile (ZERO rigid straight borders!)
    const wobble   = macroCloud.sub(0.5).mul(0.56).mul(smoothstep(0.03, 0.38, u));
    const edgeDist = abs(v.add(wobble));
    const radial   = float(1.0).sub(smoothstep(0.14, 0.96, edgeDist));

    // Dry-brush stipple erosion: lush & cohesive behind Sonic -> breaks into hand-painted blue-white flecks!
    const erodeThresh = mix(float(0.14), float(0.76), pow(clamp(u, 0.0001, 1.0), 0.78));
    const stippleMask = smoothstep(erodeThresh, erodeThresh.add(0.24), painterly.mul(radial.add(0.24)));

    // Crisp subtle wind-streak gouache accent running organically along the brush spine
    const spineBrush = smoothstep(0.52, 0.88, radial).mul(smoothstep(0.28, 0.74, macroCloud)).mul(float(1.0).sub(u));

    const headFade = smoothstep(0.0, 0.045, u);
    const tailFade = float(1.0).sub(smoothstep(0.68, 1.0, u));

    // Calibrated ACES linear-RGB Ghibli Sonic palette:
    //   • Body wind wake: painterly Sonic Cobalt -> luminous Sky Cyan -> crisp Painted Ice-White gouache crests
    //   • Sneaker ground wakes: slightly airier ice-blue / sunlit wind-dust tint so shoes feel grounded on road & grass!
    const crestMix  = smoothstep(0.36, 0.78, painterly.add(spineBrush.mul(0.28)));
    const bodyDeep  = vec3(0.05, 0.28, 0.82); // Rich Ghibli Sonic cobalt (never harsh plastic neon!)
    const bodySky   = vec3(0.18, 0.66, 0.96); // Airy painterly sky-cyan
    const bodyCrest = vec3(0.84, 0.97, 1.00); // Crisp hand-painted white-ice gouache highlight

    const shoeMid   = vec3(0.14, 0.48, 0.84); // Soft sky-blue sneaker breeze
    const shoeCrest = vec3(0.76, 0.94, 1.00); // Airy wind-fleck white-cyan

    const bodyColA  = mix(bodyDeep, bodySky, smoothstep(0.16, 0.60, painterly.add(float(1.0).sub(u).mul(0.25))));
    const bodyDay   = mix(bodyColA, bodyCrest, crestMix.mul(0.82));
    const shoeDay   = mix(shoeMid, shoeCrest, crestMix.mul(0.75));
    const dayCol    = mix(bodyDay, shoeDay, isShoe);

    // At night, keep Sonic's painted wind wake softly luminous cyan-cobalt (unlike dark road dust!)
    const nightCol  = dayCol.mul(vec3(0.72, 0.88, 1.08));
    const col       = mix(dayCol, nightCol, uNightDim);

    const baseOpacity = mix(float(0.76), float(0.66), isShoe);
    const alpha = stippleMask.mul(radial).mul(headFade).mul(tailFade).mul(meta.w).mul(baseOpacity);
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
  mesh.renderOrder = 5;
  root.add(mesh);

  // =========================================================================
  // PER-EMITTER CONTINUOUS PAINTERLY TRACK STATE (ZERO GC)
  // =========================================================================
  function makeTrack() {
    return {
      initialized: false,
      arcDist: 0,
      nodes: Array.from({ length: SEGMENTS }, () => ({
        x: 0, y: -200, z: 0, age: 99, strength: 0, flare: 0, arc: 0
      }))
    };
  }

  const slots = Array.from({ length: MAX_EMITTERS }, (_, idx) => ({
    idx,
    token: null,
    lastTouch: 0,
    prevYaw: null,
    smoothTurn: 0,
    tracks: Array.from({ length: RIBBONS_PER_EMITTER }, makeTrack),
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
    let oldest = slots[0];
    for (const sl of slots) if (sl.lastTouch < oldest.lastTouch) oldest = sl;
    oldest.token = token;
    oldest.prevYaw = null;
    oldest.smoothTurn = 0;
    for (let r = 0; r < RIBBONS_PER_EMITTER; r++) {
      oldest.tracks[r].initialized = false;
      clearRibbon(oldest.idx * RIBBONS_PER_EMITTER + r);
    }
    return oldest;
  }

  let clock = 0;
  let needsUpload = false;

  // 3 organic painterly streams modeled directly after `buildCarSmokeTrails()`:
  //   • Tight at Sonic's back & red sneakers -> blooms organically wider behind him (and flares wider on turns!)
  //   • `stepSpacing`: 31 * 0.22m ≈ 6.8m sweeping painterly curve in sprint, dissolving cleanly over ~0.95s!
  const RIBBON_SPECS = [
    // 0: Hero dorsal/quills painterly sky-blue wind wake
    { lat:  0.00, yOff: 0.48, back:  0.04, startW: 0.16, bloomW: 0.30, turnW: 0.22, riseBase: 0.08, riseTail: 0.12, stepSpacing: 0.22, maxAge: 0.96 },
    // 1: Left red-sneaker ground-hugging painterly energy wake
    { lat:  0.14, yOff: 0.08, back:  0.06, startW: 0.10, bloomW: 0.20, turnW: 0.16, riseBase: 0.07, riseTail: 0.08, stepSpacing: 0.19, maxAge: 0.84 },
    // 2: Right red-sneaker ground-hugging painterly energy wake
    { lat: -0.14, yOff: 0.08, back:  0.06, startW: 0.10, bloomW: 0.20, turnW: 0.16, riseBase: 0.07, riseTail: 0.08, stepSpacing: 0.19, maxAge: 0.84 }
  ];

  function emit(token, dt, { active, x, y, z, yaw, speed = 0, intensity = 1.0 }) {
    const sl = getSlot(token);
    sl.lastTouch = clock;
    const clampDt = Math.min(Math.max(dt || 0, 0), 0.05);
    const fx = Math.sin(yaw), fz = Math.cos(yaw);
    const rx = fz, rz = -fx;

    // Measure turning rate cleanly for authentic painterly cornering bloom (just like car drift flare!)
    let yawRate = 0;
    if (sl.prevYaw !== null && clampDt > 1e-4) {
      let dy = yaw - sl.prevYaw;
      while (dy > Math.PI) dy -= Math.PI * 2;
      while (dy < -Math.PI) dy += Math.PI * 2;
      yawRate = Math.abs(dy) / clampDt;
    }
    sl.prevYaw = yaw;
    const rawTurn = T.MathUtils.clamp(yawRate * 0.45, 0, 1);
    sl.smoothTurn += (rawTurn - sl.smoothTurn) * Math.min(1, clampDt * 8.0);
    const turnBoost = sl.smoothTurn;

    const moving = active && speed >= 2.0;
    const speedNorm = T.MathUtils.clamp((speed - 2.0) / 7.5, 0, 1);
    const rawStrength = moving
      ? T.MathUtils.clamp(0.55 + speedNorm * 0.35 + turnBoost * 0.25, 0, 1.0) * intensity
      : 0;

    let anyAlive = false;
    for (let r = 0; r < RIBBONS_PER_EMITTER; r++) {
      const tr = sl.tracks[r];
      const sp = RIBBON_SPECS[r];
      const nodes = tr.nodes;
      const wx = x - fx * sp.back + rx * sp.lat;
      const wy = y + sp.yOff;
      const wz = z - fz * sp.back + rz * sp.lat;

      const jumpDist = tr.initialized ? Math.hypot(wx - nodes[0].x, wz - nodes[0].z) : 999;
      if (!tr.initialized || jumpDist > 4.5) {
        if (!moving && !tr.initialized) continue;
        for (let k = 0; k < SEGMENTS; k++) {
          nodes[k].x = wx; nodes[k].y = wy; nodes[k].z = wz;
          nodes[k].age = sp.maxAge;
          nodes[k].strength = 0;
          nodes[k].flare = 0;
          nodes[k].arc = tr.arcDist;
        }
        tr.initialized = true;
      }

      // Age existing nodes + ultra-gentle painterly upward drift (identical craft to car tire wakes!)
      for (let k = 1; k < SEGMENTS; k++) {
        const nd = nodes[k];
        nd.age += clampDt;
        nd.y += (sp.riseBase + (k / SEGMENTS) * sp.riseTail) * clampDt;
      }

      // Stationary world-pinned ring advance: nodes[0] tracks Sonic smoothly, nodes[1..] stamp in world space!
      const headGap = Math.hypot(wx - nodes[1].x, wz - nodes[1].z);
      if (moving && headGap >= sp.stepSpacing) {
        tr.arcDist += headGap;
        for (let k = SEGMENTS - 1; k >= 2; k--) {
          const dst = nodes[k], src = nodes[k - 1];
          dst.x = src.x; dst.y = src.y; dst.z = src.z;
          dst.age = src.age;
          dst.strength = src.strength;
          dst.flare = src.flare;
          dst.arc = src.arc;
        }
        nodes[1].x = nodes[0].x;
        nodes[1].y = nodes[0].y;
        nodes[1].z = nodes[0].z;
        nodes[1].age = 0;
        nodes[1].strength = rawStrength;
        nodes[1].flare = turnBoost;
        nodes[1].arc = tr.arcDist - headGap;
      }

      nodes[0].x = wx; nodes[0].y = wy; nodes[0].z = wz;
      nodes[0].age = moving ? 0 : (nodes[0].age + clampDt);
      nodes[0].strength = moving ? rawStrength : Math.max(0, nodes[0].strength - clampDt * 2.6);
      nodes[0].flare = turnBoost;
      nodes[0].arc = tr.arcDist + headGap;

      const ribbonIdx = sl.idx * RIBBONS_PER_EMITTER + r;
      const base = ribbonIdx * VERTS_PER_RIBBON;
      let ribbonAlive = false;

      for (let k = 0; k < SEGMENTS; k++) {
        const nd = nodes[k];
        const u = k / (SEGMENTS - 1);
        const life = T.MathUtils.clamp(1.0 - nd.age / sp.maxAge, 0, 1);
        const alpha = nd.strength * life;
        if (alpha > 0.005) ribbonAlive = true;

        // Organic painterly bloom: tight at Sonic's shoes/back -> blooms wider behind & on corners!
        const bloom = sp.startW + Math.pow(u, 0.72) * (sp.bloomW + nd.flare * sp.turnW);
        const halfW = alpha > 0.005 ? bloom : 0;

        let dtx, dty, dtz;
        if (k === 0) {
          dtx = nodes[0].x - nodes[1].x; dty = nodes[0].y - nodes[1].y; dtz = nodes[0].z - nodes[1].z;
        } else if (k === SEGMENTS - 1) {
          dtx = nodes[k - 1].x - nodes[k].x; dty = nodes[k - 1].y - nodes[k].y; dtz = nodes[k - 1].z - nodes[k].z;
        } else {
          dtx = nodes[k - 1].x - nodes[k + 1].x; dty = nodes[k - 1].y - nodes[k + 1].y; dtz = nodes[k - 1].z - nodes[k + 1].z;
        }
        const tl = Math.hypot(dtx, dty, dtz);
        if (tl > 1e-4) {
          dtx /= tl; dty /= tl; dtz /= tl;
        } else {
          dtx = fx; dty = 0; dtz = fz;
        }

        const vi0 = base + k * 2;
        const vi1 = vi0 + 1;
        const p0 = vi0 * 3, p1 = vi1 * 3;
        posArr[p0]     = nd.x; posArr[p0 + 1] = nd.y; posArr[p0 + 2] = nd.z;
        posArr[p1]     = nd.x; posArr[p1 + 1] = nd.y; posArr[p1 + 2] = nd.z;
        tanArr[p0]     = dtx;  tanArr[p0 + 1] = dty;  tanArr[p0 + 2] = dtz;
        tanArr[p1]     = dtx;  tanArr[p1 + 1] = dty;  tanArr[p1 + 2] = dtz;

        const m0 = vi0 * 4, m1 = vi1 * 4;
        metaArr[m0 + 2] = halfW; metaArr[m0 + 3] = alpha;
        metaArr[m1 + 2] = halfW; metaArr[m1 + 3] = alpha;

        flowArr[vi0 * 4] = nd.arc;
        flowArr[vi1 * 4] = nd.arc;
      }

      if (!ribbonAlive && !moving) {
        tr.initialized = false;
        clearRibbon(ribbonIdx);
      } else {
        anyAlive = true;
      }
      needsUpload = true;
    }
    sl.dirty = anyAlive;
  }

  function update(dt, _viewCam = null, nightAmount = null) {
    clock += Math.min(Math.max(dt || 0, 0), 0.05);
    if (typeof nightAmount === 'number') {
      uNightDim.value = T.MathUtils.smoothstep(nightAmount, 0.28, 0.80);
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
      sl.prevYaw = null;
      sl.smoothTurn = 0;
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
