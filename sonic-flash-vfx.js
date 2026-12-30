/**
 * sonic-flash-vfx.js
 * 2D Hand-Drawn Cartoon Electric Shock Flipbook Sonic Speed Trail (1 Draw Call, WebGPU + WebGL2 TSL):
 *  - Uses the 7-frame cel-shaded anime electric shock sprite sheet (`public/assets/vfx/sonic-cartoon-shock.png`)
 *    extracted directly from `D:\Download\cartoon-shock-animation-frames\5398536.jpg` with analytical
 *    background decontamination (zero dark fringe in Daylight, crisp luminous pop at Night).
 *  - Crossed 3D tangent-space ribbons (horizontal torso + vertical dorsal quills + twin red-sneaker crackles)
 *    anchored directly inside Sonic's body (`back: -0.02m`) and locked to exact physical world arc-length
 *    (`maxLen = 1.65m` body / `1.05m` shoes) so Explorer Mode and Normal Mode look 100% identical!
 *  - Authentic 14 FPS anime flipbook cadence:
 *      • While sprinting: cycles through active crackling shock frames [0, 1, 2, 3] (+ mirrored variants) with
 *        per-ribbon phase offsets so horizontal & vertical planes always form rich 3D crossed lightning bolts.
 *      • While braking/stopping: transitions cleanly into dissipation frames [4 -> 5 -> 6] so bolts snap apart
 *        into cel-shaded cartoon spark shards and vanish cleanly!
 */
import * as T from 'three';
import {
  Fn, uv, vec2, vec3, vec4, float, attribute, texture,
  positionLocal,
  max, length, clamp, smoothstep, mix, cross, pow
} from 'three/tsl';

const MAX_EMITTERS = 4;
// 0 = horizontal torso/quills shock stream, 1 = vertical dorsal quills shock stream, 2 = left shoe, 3 = right shoe
const RIBBONS_PER_EMITTER = 4;
const MAX_RIBBONS = MAX_EMITTERS * RIBBONS_PER_EMITTER;
const SEGMENTS = 26;
const VERTS_PER_RIBBON = SEGMENTS * 2;
const TOTAL_VERTS = MAX_RIBBONS * VERTS_PER_RIBBON;
const QUADS_PER_RIBBON = SEGMENTS - 1;
const TOTAL_INDICES = MAX_RIBBONS * QUADS_PER_RIBBON * 6;

const ATLAS_COLS = 8.0; // 2048x512 sprite sheet: slots 0..6 = 7 original shock frames, slot 7 = mirrored frame 1

// 8-step active sprint animation loop (frames 0..3 + mirrored variants for rich hand-drawn variety)
const SPRINT_LOOP = [
  { f: 0, flip: 0 },
  { f: 2, flip: 0 },
  { f: 3, flip: 0 },
  { f: 1, flip: 1 },
  { f: 2, flip: 1 },
  { f: 3, flip: 1 },
  { f: 0, flip: 1 },
  { f: 1, flip: 0 }
];

// Snappy sneaker crackle loop (favors sharper compact bolts + break-up shards)
const SHOE_LOOP = [
  { f: 0, flip: 0 },
  { f: 1, flip: 0 },
  { f: 4, flip: 0 },
  { f: 0, flip: 1 },
  { f: 1, flip: 1 },
  { f: 4, flip: 1 }
];

const _scenePool = new WeakMap();
let _sharedShockTex = null;

function getShockAtlasTexture() {
  if (_sharedShockTex) return _sharedShockTex;
  const loader = new T.TextureLoader();
  const tex = loader.load('./assets/vfx/sonic-cartoon-shock.png');
  tex.colorSpace = T.SRGBColorSpace;
  tex.wrapS = T.ClampToEdgeWrapping;
  tex.wrapT = T.ClampToEdgeWrapping;
  tex.flipY = true; // Bottom of PNG (lightning origin) -> uv.y = 0 (Sonic's body); top tip -> uv.y = 1
  tex.generateMipmaps = false; // Zero adjacent-cell bleed & razor-sharp anime cel edges
  tex.minFilter = T.LinearFilter;
  tex.magFilter = T.LinearFilter;
  _sharedShockTex = tex;
  return tex;
}

export function getSharedSonicFlashVfx(scene) {
  if (!scene) return null;
  if (_scenePool.has(scene)) return _scenePool.get(scene);
  const vfx = createSonicCartoonShockTrails(scene);
  _scenePool.set(scene, vfx);
  return vfx;
}

function createSonicCartoonShockTrails(scene) {
  const root = new T.Group();
  root.name = 'sonic-blue-afterimage-trail';
  root.userData.keepInArrivalZone = true;
  root.userData.notLamp = true;
  root.userData.studioPassThrough = true;
  root.userData.isGpuParticles = true;
  scene.add(root);

  const shockTex = getShockAtlasTexture();

  const posArr  = new Float32Array(TOTAL_VERTS * 3);
  const tanArr  = new Float32Array(TOTAL_VERTS * 3);
  const metaArr = new Float32Array(TOTAL_VERTS * 4); // (side -1/+1, lenFrac 0..1, halfWidth, alpha)
  const flowArr = new Float32Array(TOTAL_VERTS * 4); // (frameIdx 0..7, flipX 0/1, ribbonMode 0/1/2, intensity)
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
      flowArr[vi0 * 4 + 2] = ribbonMode;
      flowArr[vi1 * 4 + 2] = ribbonMode;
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
    const flow = attribute('aTrailFlow', 'vec4'); // (frameIdx, flipX, ribbonMode, intensity)
    const horizRaw = cross(vec3(0.0, 1.0, 0.0), tan);
    const horizDir = horizRaw.div(max(length(horizRaw), 0.0001));
    const vertRaw  = cross(tan, horizDir);
    const vertDir  = vertRaw.div(max(length(vertRaw), 0.0001));
    const isVert   = smoothstep(0.5, 0.9, flow.z).mul(float(1.0).sub(smoothstep(1.1, 1.5, flow.z)));
    const sideDir  = mix(horizDir, vertDir, isVert);
    return lp.add(sideDir.mul(meta.x.mul(meta.z)));
  })();

  // Crisp 2D Hand-Drawn Cartoon Shock Sprite-Sheet Sampler (pure TSL, WebGPU + WebGL2)
  const _trailOut = Fn(() => {
    const meta = attribute('aTrailMeta', 'vec4'); // (side -1..+1, u 0..1, halfW, alpha)
    const flow = attribute('aTrailFlow', 'vec4'); // (frameIdx 0..7, flipX 0/1, ribbonMode, intensity)
    const v        = meta.x;
    const u        = meta.y;
    const frameIdx = flow.x;
    const flipX    = flow.y;
    const mode     = flow.z;
    const isHeel   = smoothstep(1.4, 1.8, mode);

    // Map ribbon across-width [-1..+1] -> cell local X [0.01..0.99] (with optional horizontal mirror)
    const rawX   = v.mul(0.5).add(0.5);
    const localX = clamp(mix(rawX, float(1.0).sub(rawX), flipX), 0.015, 0.985);
    const atlasU = frameIdx.add(localX).div(float(ATLAS_COLS));
    // Map u=0 (Sonic's body) -> bottom of frame (uv.y=0.005, lightning origin), u=1 -> top tip (uv.y=0.995)
    const atlasV = clamp(u, 0.005, 0.995);

    const texel = texture(shockTex, vec2(atlasU, atlasV));

    // Enhance cel-shaded cyan vibrancy & luminous white-cyan inner bolts so it pops in BOTH bright Day & dark Night
    const softTeal   = vec3(0.16, 0.86, 1.00);
    const neonCyan   = vec3(0.32, 0.97, 1.00);
    const boltWhite  = vec3(0.88, 1.00, 1.00);
    const coreMask   = smoothstep(0.62, 0.96, texel.a);
    const baseCol    = mix(softTeal, neonCyan, smoothstep(0.12, 0.70, texel.a));
    // Blend original hand-drawn cel-shaded color with vibrant electric boost (zero muddy grey over green grass)
    const celCol     = mix(texel.rgb, baseCol, 0.45);
    const finalCol   = mix(celCol, boltWhite, coreMask.mul(0.42));

    // Gentle visibility lift on semi-transparent wispy sections while keeping crisp silhouette
    const boostedA   = clamp(pow(clamp(texel.a, 0.0001, 1.0), 0.82).mul(1.12), 0.0, 1.0);
    const headAttach = smoothstep(0.0, 0.012, u);
    const heelScale  = mix(float(1.0), float(0.88), isHeel);
    const alpha      = clamp(boostedA.mul(headAttach).mul(meta.w).mul(heelScale), 0.0, 0.98);
    return vec4(finalCol, alpha);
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

  // Subtle icy-cyan electric body spark halo hugging Sonic's torso/quills while sprinting
  const auraGeo = new T.PlaneGeometry(1.02, 1.02);
  const auraMat = new T.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    blending: T.AdditiveBlending,
    toneMapped: false,
    side: T.DoubleSide
  });
  const _auraOut = Fn(() => {
    const d = length(uv().sub(vec2(0.5, 0.5))).mul(2.0);
    const glow = pow(clamp(float(1.0).sub(d), 0.0001, 1.0), 2.6);
    const col = mix(vec3(0.08, 0.72, 1.0), vec3(0.76, 1.0, 1.0), glow);
    return vec4(col, glow.mul(0.24));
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
      stopAge: 0,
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
      oldest.tracks[r].stopAge = 0;
      clearRibbon(oldest.idx * RIBBONS_PER_EMITTER + r);
    }
    return oldest;
  }

  let clock = 0;
  let needsUpload = false;

  // Proportioned to match the 1:2 cell aspect of the 7-frame cartoon shock sprite sheet
  // (drawn shock fills ~58% of cell width, so halfW 0.56m yields ~0.65m crisp visual lightning span!)
  const RIBBON_SPECS = [
    // 0: Horizontal torso/quills cartoon electric shock stream
    { lat:  0.00, yOff: 0.54, back: -0.02, halfW: 0.56, life: 0.30, maxLen: 1.68, phase: 0, isShoe: false },
    // 1: Vertical dorsal quills cartoon electric shock fin (crossed 90 deg -> full 3D volume from chase cam!)
    { lat:  0.00, yOff: 0.54, back: -0.02, halfW: 0.50, life: 0.28, maxLen: 1.60, phase: 3, isShoe: false },
    // 2: Left red-sneaker crisp cartoon shock crackle
    { lat:  0.14, yOff: 0.14, back:  0.02, halfW: 0.24, life: 0.24, maxLen: 1.05, phase: 1, isShoe: true  },
    // 3: Right red-sneaker crisp cartoon shock crackle
    { lat: -0.14, yOff: 0.14, back:  0.02, halfW: 0.24, life: 0.24, maxLen: 1.05, phase: 4, isShoe: true  }
  ];

  function pickFrame(sp, stopAge, effLife) {
    // When Sonic stops running, transition cleanly through authentic dissipation frames 4 -> 5 -> 6!
    if (stopAge > 0.02) {
      const p = stopAge / Math.max(0.08, effLife);
      const f = p < 0.38 ? 4 : (p < 0.72 ? 5 : 6);
      return { f, flip: sp.phase % 2 };
    }
    const fps = sp.isShoe ? 16 : 14;
    const seq = sp.isShoe ? SHOE_LOOP : SPRINT_LOOP;
    const step = (Math.floor(clock * fps) + sp.phase) % seq.length;
    return seq[step];
  }

  function emit(token, dt, { active, x, y, z, yaw, speed = 0, intensity = 1.0 }) {
    const sl = getSlot(token);
    sl.lastTouch = clock;
    const clampDt = Math.min(Math.max(dt || 0, 0), 0.05);
    const fx = Math.sin(yaw), fz = Math.cos(yaw);
    const rx = fz, rz = -fx;
    const emitStrength = (active && speed >= 2.0)
      ? T.MathUtils.clamp((speed - 1.8) / 2.0, 0.82, 1.0) * intensity
      : 0;

    // Fine 0.068m node spacing so the cartoon shock ribbon bends smoothly along tight turns
    const shiftDist = 0.068;

    if (emitStrength > 0.05) {
      sl.aura.visible = true;
      sl.aura.position.set(x - fx * 0.04, y + 0.54, z - fz * 0.04);
      sl.aura.scale.setScalar(0.84 + 0.20 * emitStrength);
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
        tr.stopAge = 0;
        for (let k = 0; k < SEGMENTS; k++) {
          const n = tr.nodes[k];
          n.x = ex; n.y = ey; n.z = ez;
          n.age = k === 0 ? 0 : (effLife + 1);
          n.strength = k === 0 ? emitStrength : 0;
          n.arc = 0;
        }
      }

      if (emitStrength > 0.01) {
        tr.stopAge = 0;
      } else {
        tr.stopAge += clampDt;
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

      const { f: frameIdx, flip: flipX } = pickFrame(sp, tr.stopAge, effLife);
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
        // Keep full vibrant hand-drawn cartoon shock brightness across 0..85% of length, then smooth end fade
        const lenFade = lenFrac < 0.82 ? 1.0 : Math.max(0, (1.0 - lenFrac) / 0.18);
        const ageFade = Math.max(0, 1.0 - n.age / effLife);
        const a = n.strength * lenFade * Math.min(1.0, ageFade * 1.45);
        if (a > 0.008) ribbonAlive = true;

        // Uniform physical ribbon width so the hand-drawn cartoon proportions stay 100% faithful to the sprite!
        const halfW = sp.halfW * (0.85 + 0.15 * n.strength);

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
        flowArr[vi0 * 4]     = frameIdx;
        flowArr[vi1 * 4]     = frameIdx;
        flowArr[vi0 * 4 + 1] = flipX;
        flowArr[vi1 * 4 + 1] = flipX;
        flowArr[vi0 * 4 + 3] = n.strength;
        flowArr[vi1 * 4 + 3] = n.strength;
      }

      if (!ribbonAlive) {
        tr.initialized = false;
        tr.stopAge = 0;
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
        sl.tracks[r].stopAge = 0;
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
