/**
 * sonic-flash-vfx.js
 * Iconic 2D Anime / Sonic Frontiers / Sonic Generations Electric-Blue Flash VFX (WebGPU + WebGL2 TSL):
 *  - Layer 1 (`sonic-flash-bolts-2d`): Camera-facing 2D cel-shaded electric zigzag lightning bolts &
 *    4-point manga flash sparks popping around Sonic's body & shoes as he runs (1 InstancedMesh).
 *  - Layer 2 (`sonic-flash-streaks-2d`): Velocity-aligned 2D tapered electric-blue speed-flash blades
 *    & periodic sonic-boom rings trailing behind Sonic's stride (1 InstancedMesh).
 *  - Shared singleton pool per Scene (`getSharedSonicFlashVfx(scene)`) -> ONLY 2 draw calls total for
 *    BOTH Explorer Sonic (`player-controller.js`) and Campus NPC Sonic (`campus-life.js`), 0 textures!
 */
import * as T from 'three';
import {
  Fn, uv, vec2, vec3, vec4, float, attribute,
  abs, max, min, length, clamp, smoothstep, mix, sin, floor, fract, select
} from 'three/tsl';

const MAX_BOLTS = 48;
const MAX_STREAKS = 40;

const _scenePool = new WeakMap();

export function getSharedSonicFlashVfx(scene) {
  if (!scene) return null;
  if (_scenePool.has(scene)) return _scenePool.get(scene);
  const vfx = createSonicFlashVfx(scene);
  _scenePool.set(scene, vfx);
  return vfx;
}

function createSonicFlashVfx(scene) {
  const root = new T.Group();
  root.name = 'sonic-2d-flash-vfx';
  root.userData.keepInArrivalZone = true;
  root.userData.notLamp = true;
  root.userData.studioPassThrough = true;
  root.userData.isGpuParticles = true;
  scene.add(root);

  // =========================================================================
  // LAYER 1: 2D ANIME ELECTRIC LIGHTNING BOLTS & FLASH STARS (1 InstancedMesh)
  // =========================================================================
  const boltGeo = new T.PlaneGeometry(1, 1);
  // aBoltMeta: (ageNorm 0..1, variant 0..3, seed 0..1, alive 0/1)
  const boltMetaArr = new Float32Array(MAX_BOLTS * 4);
  const boltMetaAttr = new T.InstancedBufferAttribute(boltMetaArr, 4);
  boltMetaAttr.setUsage(T.DynamicDrawUsage);
  boltGeo.setAttribute('aBoltMeta', boltMetaAttr);

  const boltMat = new T.MeshBasicNodeMaterial({
    transparent: true,
    blending: T.AdditiveBlending,
    depthWrite: false,
    side: T.DoubleSide
  });
  boltMat.userData = { notLamp: true, noDedup: true, dynamicMaterial: true, isGpuParticles: true };

  // Distance to 2D line segment (a -> b)
  const segDist = (p, a, b) => {
    const pa = p.sub(a);
    const ba = b.sub(a);
    const h = clamp(pa.dot(ba).div(max(ba.dot(ba), float(1e-4))), 0.0, 1.0);
    return length(pa.sub(ba.mul(h)));
  };

  const evalBolt2D = Fn(() => {
    const meta = attribute('aBoltMeta', 'vec4');
    const age = clamp(meta.x, 0.0, 1.0);
    const variant = meta.y;
    const seed = meta.z;
    const alive = meta.w;

    const p = uv().sub(0.5).mul(2.0); // [-1..1] x [-1..1]

    // Variant A (< 1.5): Crisp 3-segment jagged 2D electric lightning bolt with branch fork
    const j1 = sin(seed.mul(37.1)).mul(0.28);
    const j2 = sin(seed.mul(71.3).add(2.1)).mul(0.32);
    const p0 = vec2(float(-0.88), j1.mul(0.35));
    const p1 = vec2(float(-0.26), float(0.28).add(j1));
    const p2 = vec2(float(0.24), float(-0.26).add(j2));
    const p3 = vec2(float(0.88), j2.mul(0.25));
    const pFork = vec2(float(0.62), float(0.56).add(j1.mul(0.3)));

    const dBolt = min(
      min(segDist(p, p0, p1), segDist(p, p1, p2)),
      min(segDist(p, p2, p3), segDist(p, p1, pFork).mul(1.25))
    );

    // Taper width near tips & snap thinner as flash expires
    const endFade = float(1.0).sub(smoothstep(0.68, 0.96, abs(p.x)));
    const boltW = mix(float(0.115), float(0.032), age).mul(mix(0.45, 1.0, endFade));
    const boltCore = float(1.0).sub(smoothstep(boltW.mul(0.32), boltW.mul(0.75), dBolt));
    const boltEdge = float(1.0).sub(smoothstep(boltW.mul(0.75), boltW.mul(1.95), dBolt));

    // Variant B (>= 1.5): Crisp 4-point anime 2D flash star / spark burst!
    const ax = abs(p.x);
    const ay = abs(p.y);
    const starLong = min(
      ax.add(ay.mul(4.8)),
      ay.add(ax.mul(4.8))
    );
    const starDiag = min(
      abs(p.x.add(p.y)).mul(0.707).add(abs(p.x.sub(p.y)).mul(2.8)),
      abs(p.x.sub(p.y)).mul(0.707).add(abs(p.x.add(p.y)).mul(2.8))
    );
    const dStar = min(starLong, starDiag.mul(1.35));
    const starR = mix(float(0.92), float(0.28), age);
    const starCore = float(1.0).sub(smoothstep(starR.mul(0.18), starR.mul(0.36), dStar));
    const starEdge = float(1.0).sub(smoothstep(starR.mul(0.34), starR.mul(0.82), dStar));

    const isStar = variant.greaterThan(1.5);
    const core = select(isStar, starCore, boltCore);
    const edge = select(isStar, starEdge, boltEdge);

    // Rapid 2D flash pop-in + electric flicker + snappy dissolve
    const popIn = smoothstep(0.0, 0.06, age);
    const fadeOut = float(1.0).sub(smoothstep(0.52, 1.0, age));
    const flicker = float(0.78).add(sin(age.mul(42.0).add(seed.mul(25.0))).mul(0.22));
    const alpha = clamp(edge.mul(popIn).mul(fadeOut).mul(flicker).mul(alive), 0.0, 1.0);

    // Sonic Electric Palette: cobalt blue aura -> bright electric cyan -> blazing white-cyan core
    const blueOuter = vec3(0.05, 0.48, 1.0);
    const cyanMid = vec3(0.16, 0.86, 1.0);
    const whiteCore = vec3(0.95, 0.99, 1.0);
    const col = mix(blueOuter, cyanMid, smoothstep(0.12, 0.72, edge))
      .add(whiteCore.mul(core).mul(0.92));

    return vec4(col.mul(1.35), alpha);
  })();

  boltMat.colorNode = evalBolt2D.xyz;
  boltMat.opacityNode = evalBolt2D.w;

  const boltMesh = new T.InstancedMesh(boltGeo, boltMat, MAX_BOLTS);
  boltMesh.name = 'sonic-flash-bolts-2d';
  boltMesh.frustumCulled = false;
  boltMesh.renderOrder = 14;
  boltMesh.castShadow = false;
  boltMesh.receiveShadow = false;
  boltMesh.userData.keepInArrivalZone = true;
  boltMesh.userData.notLamp = true;
  boltMesh.userData.studioPassThrough = true;
  boltMesh.userData.isGpuParticles = true;
  root.add(boltMesh);

  // =========================================================================
  // LAYER 2: 2D VELOCITY SPEED-FLASH SLASHES & SONIC-BOOM RINGS (1 InstancedMesh)
  // =========================================================================
  const streakGeo = new T.PlaneGeometry(1, 1);
  // aStreakMeta: (ageNorm 0..1, isRing 0/1, intensity 0..1, alive 0/1)
  const streakMetaArr = new Float32Array(MAX_STREAKS * 4);
  const streakMetaAttr = new T.InstancedBufferAttribute(streakMetaArr, 4);
  streakMetaAttr.setUsage(T.DynamicDrawUsage);
  streakGeo.setAttribute('aStreakMeta', streakMetaAttr);

  const streakMat = new T.MeshBasicNodeMaterial({
    transparent: true,
    blending: T.AdditiveBlending,
    depthWrite: false,
    side: T.DoubleSide
  });
  streakMat.userData = { notLamp: true, noDedup: true, dynamicMaterial: true, isGpuParticles: true };

  const evalStreak2D = Fn(() => {
    const meta = attribute('aStreakMeta', 'vec4');
    const age = clamp(meta.x, 0.0, 1.0);
    const isRing = meta.y;
    const intensity = meta.z;
    const alive = meta.w;

    const u = uv();
    const px = u.x.sub(0.5).mul(2.0); // along velocity (-1 tail -> +1 head)
    const py = u.y.sub(0.5).mul(2.0); // cross width

    // Mode 0: Razor-sharp 2D tapered anime speed-flash blade
    const headTaper = float(1.0).sub(smoothstep(0.15, 0.98, px));
    const tailTaper = smoothstep(-1.0, 0.35, px);
    const halfW = mix(float(0.08), float(0.62), tailTaper.mul(headTaper)).mul(float(1.0).sub(age.mul(0.45)));
    const sCore = float(1.0).sub(smoothstep(halfW.mul(0.20), halfW.mul(0.55), abs(py)));
    const sEdge = float(1.0).sub(smoothstep(halfW.mul(0.55), max(halfW, float(0.05)), abs(py)));
    const slashMask = sEdge.mul(tailTaper).mul(headTaper);

    // Mode 1: Expanding 2D Sonic-Boom Electric Ring (crisp hollow halo!)
    const r = length(vec2(px, py));
    const ringR = mix(float(0.28), float(0.92), smoothstep(0.0, 0.85, age));
    const ringThick = mix(float(0.16), float(0.04), age);
    const dRing = abs(r.sub(ringR));
    const rCore = float(1.0).sub(smoothstep(ringThick.mul(0.22), ringThick.mul(0.55), dRing));
    const rEdge = float(1.0).sub(smoothstep(ringThick.mul(0.55), ringThick.mul(1.35), dRing));

    const ringSel = isRing.greaterThan(0.5);
    const core = select(ringSel, rCore, sCore.mul(tailTaper).mul(headTaper));
    const mask = select(ringSel, rEdge, slashMask);

    const fadeIn = smoothstep(0.0, 0.07, age);
    const fadeOut = float(1.0).sub(smoothstep(0.38, 1.0, age));
    const alpha = clamp(mask.mul(fadeIn).mul(fadeOut).mul(intensity).mul(alive), 0.0, 0.92);

    const col = mix(vec3(0.02, 0.45, 1.0), vec3(0.18, 0.88, 1.0), smoothstep(0.1, 0.75, mask))
      .add(vec3(0.92, 0.99, 1.0).mul(core).mul(0.88));

    return vec4(col.mul(1.25), alpha);
  })();

  streakMat.colorNode = evalStreak2D.xyz;
  streakMat.opacityNode = evalStreak2D.w;

  const streakMesh = new T.InstancedMesh(streakGeo, streakMat, MAX_STREAKS);
  streakMesh.name = 'sonic-flash-streaks-2d';
  streakMesh.frustumCulled = false;
  streakMesh.renderOrder = 13;
  streakMesh.castShadow = false;
  streakMesh.receiveShadow = false;
  streakMesh.userData.keepInArrivalZone = true;
  streakMesh.userData.notLamp = true;
  streakMesh.userData.studioPassThrough = true;
  streakMesh.userData.isGpuParticles = true;
  root.add(streakMesh);

  // =========================================================================
  // ZERO-GC POOLED RING BUFFERS
  // =========================================================================
  const zeroMat = new T.Matrix4().makeScale(0, 0, 0);
  const bolts = Array.from({ length: MAX_BOLTS }, () => ({
    alive: false, age: 0, life: 0.22, variant: 0, seed: 0,
    x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, sx: 0.5, sy: 0.5, roll: 0
  }));
  const streaks = Array.from({ length: MAX_STREAKS }, () => ({
    alive: false, age: 0, life: 0.28, isRing: 0, intensity: 1,
    x: 0, y: 0, z: 0, dx: 0, dz: 1, len: 1.6, wid: 0.28, vx: 0, vz: 0
  }));

  for (let i = 0; i < MAX_BOLTS; i++) boltMesh.setMatrixAt(i, zeroMat);
  for (let i = 0; i < MAX_STREAKS; i++) streakMesh.setMatrixAt(i, zeroMat);
  boltMesh.instanceMatrix.needsUpdate = true;
  streakMesh.instanceMatrix.needsUpdate = true;

  let boltCursor = 0;
  let streakCursor = 0;
  let lastTickFrame = -1;
  let frameCounter = 0;
  let activeCount = 0;

  const _m = new T.Matrix4();
  const _q = new T.Quaternion();
  const _qRoll = new T.Quaternion();
  const _pos = new T.Vector3();
  const _scl = new T.Vector3();
  const _camZ = new T.Vector3();
  const _xAxis = new T.Vector3();
  const _yAxis = new T.Vector3();
  const _zAxis = new T.Vector3();
  const _basis = new T.Matrix4();

  function spawnBolt({ x, y, z, vx = 0, vy = 0, vz = 0, size = 0.52, life = 0.20, variant = 0, roll = 0 }) {
    const b = bolts[boltCursor];
    boltCursor = (boltCursor + 1) % MAX_BOLTS;
    b.alive = true;
    b.age = 0;
    b.life = life;
    b.variant = variant;
    b.seed = Math.random();
    b.x = x; b.y = y; b.z = z;
    b.vx = vx; b.vy = vy; b.vz = vz;
    b.sx = size * (variant > 1.5 ? 0.92 : 1.38);
    b.sy = size * (variant > 1.5 ? 0.92 : 0.72);
    b.roll = roll;
    activeCount++;
  }

  function spawnStreak({ x, y, z, dx, dz, len = 1.8, wid = 0.28, life = 0.24, isRing = 0, intensity = 0.92, vx = 0, vz = 0 }) {
    const s = streaks[streakCursor];
    streakCursor = (streakCursor + 1) % MAX_STREAKS;
    s.alive = true;
    s.age = 0;
    s.life = life;
    s.isRing = isRing;
    s.intensity = intensity;
    s.x = x; s.y = y; s.z = z;
    const dl = Math.hypot(dx, dz) || 1;
    s.dx = dx / dl;
    s.dz = dz / dl;
    s.len = len;
    s.wid = wid;
    s.vx = vx;
    s.vz = vz;
    activeCount++;
  }

  // Per-emitter cadence accumulators (WeakMap keyed by emitter token)
  const _emitters = new WeakMap();

  /**
   * Emits Sonic's 2D electric-blue flash bolts, velocity speed slashes & sonic-boom rings!
   * @param {object} token - unique emitter key (e.g. playerRoot or walker w)
   * @param {number} dt
   * @param {{ active: boolean, x: number, y: number, z: number, yaw: number, speed: number, intensity?: number }} opts
   */
  function emit(token, dt, { active, x, y, z, yaw, speed = 0, intensity = 1.0 }) {
    let st = _emitters.get(token);
    if (!st) {
      st = { boltAcc: 0, streakAcc: 0, ringAcc: 0, side: 1 };
      _emitters.set(token, st);
    }
    if (!active || speed < 2.4 || intensity < 0.15) {
      st.boltAcc = 0;
      st.streakAcc = 0;
      return;
    }
    const clampDt = Math.min(Math.max(dt || 0, 0), 0.05);
    const fx = Math.sin(yaw), fz = Math.cos(yaw);
    const rx = fz, rz = -fx; // right vector
    const spdNorm = T.MathUtils.clamp((speed - 2.4) / 8.5, 0.2, 1.0) * intensity;

    // 1. Electric 2D lightning flash bolts & anime 4-point flash stars crackling around Sonic
    st.boltAcc += clampDt * T.MathUtils.lerp(13, 28, spdNorm);
    while (st.boltAcc >= 1.0) {
      st.boltAcc -= 1.0;
      st.side *= -1;
      const lat = (0.14 + Math.random() * 0.34) * st.side;
      const back = -(0.12 + Math.random() * 0.65);
      const hOff = 0.18 + Math.random() * 0.72;
      const isStar = Math.random() < 0.34 ? 2.0 : 0.0;
      spawnBolt({
        x: x + fx * back + rx * lat,
        y: y + hOff,
        z: z + fz * back + rz * lat,
        vx: -fx * speed * 0.12 + rx * st.side * 0.5,
        vy: 0.25 + Math.random() * 0.45,
        vz: -fz * speed * 0.12 + rz * st.side * 0.5,
        size: T.MathUtils.lerp(0.36, 0.68, spdNorm) * (0.85 + Math.random() * 0.35),
        life: 0.14 + Math.random() * 0.12,
        variant: isStar,
        roll: (Math.random() - 0.5) * 1.4
      });
    }

    // 2. Razor-sharp 2D horizontal speed-flash blades trailing behind Sonic's heels & torso
    st.streakAcc += clampDt * T.MathUtils.lerp(10, 22, spdNorm);
    while (st.streakAcc >= 1.0) {
      st.streakAcc -= 1.0;
      const lat = (Math.random() - 0.5) * 0.52;
      const hOff = 0.22 + Math.random() * 0.62;
      const len = T.MathUtils.lerp(1.05, 2.35, spdNorm) * (0.8 + Math.random() * 0.4);
      spawnStreak({
        x: x - fx * (len * 0.36 + 0.18) + rx * lat,
        y: y + hOff,
        z: z - fz * (len * 0.36 + 0.18) + rz * lat,
        dx: fx,
        dz: fz,
        len,
        wid: T.MathUtils.lerp(0.16, 0.30, spdNorm),
        life: 0.16 + Math.random() * 0.10,
        isRing: 0,
        intensity: T.MathUtils.lerp(0.65, 1.0, spdNorm),
        vx: -fx * speed * 0.08,
        vz: -fz * speed * 0.08
      });
    }

    // 3. Periodic 2D Sonic-Boom Electric Ring burst every ~2.4m at high sprint speed!
    if (speed >= 3.8) {
      st.ringAcc += speed * clampDt;
      if (st.ringAcc >= 2.4) {
        st.ringAcc = 0;
        spawnStreak({
          x: x - fx * 0.32,
          y: y + 0.52,
          z: z - fz * 0.32,
          dx: fx,
          dz: fz,
          len: T.MathUtils.lerp(0.95, 1.45, spdNorm),
          wid: T.MathUtils.lerp(0.95, 1.45, spdNorm),
          life: 0.24,
          isRing: 1,
          intensity: T.MathUtils.lerp(0.75, 1.0, spdNorm)
        });
      }
    }
  }

  /**
   * Advances and renders all pooled 2D flashes (safe to call from multiple ticks — deduplicates per frame!).
   */
  function update(dt, camera = null, frameTag = null) {
    const tag = frameTag ?? (++frameCounter);
    if (frameTag !== null && tag === lastTickFrame) return;
    lastTickFrame = tag;

    if (activeCount <= 0) return;
    const clampDt = Math.min(Math.max(dt || 0, 0), 0.05);

    const camQ = camera ? camera.quaternion : null;
    const camPos = camera ? camera.position : null;

    let anyBolts = false;
    let liveCount = 0;
    for (let i = 0; i < MAX_BOLTS; i++) {
      const b = bolts[i];
      const o4 = i * 4;
      if (!b.alive) {
        boltMetaArr[o4 + 3] = 0;
        continue;
      }
      b.age += clampDt;
      if (b.age >= b.life) {
        b.alive = false;
        boltMetaArr[o4 + 3] = 0;
        boltMesh.setMatrixAt(i, zeroMat);
        anyBolts = true;
        continue;
      }
      liveCount++;
      anyBolts = true;
      const t = b.age / b.life;
      b.x += b.vx * clampDt;
      b.y += b.vy * clampDt;
      b.z += b.vz * clampDt;

      _pos.set(b.x, b.y, b.z);
      if (camQ) {
        _q.copy(camQ);
      } else {
        _q.identity();
      }
      _qRoll.setFromAxisAngle(_camZ.set(0, 0, 1), b.roll);
      _q.multiply(_qRoll);
      const grow = 0.80 + t * 0.42;
      _scl.set(b.sx * grow, b.sy * grow, 1);
      _m.compose(_pos, _q, _scl);
      boltMesh.setMatrixAt(i, _m);

      boltMetaArr[o4] = t;
      boltMetaArr[o4 + 1] = b.variant;
      boltMetaArr[o4 + 2] = b.seed;
      boltMetaArr[o4 + 3] = 1;
    }
    if (anyBolts) {
      boltMesh.instanceMatrix.needsUpdate = true;
      boltMetaAttr.needsUpdate = true;
    }

    let anyStreaks = false;
    for (let i = 0; i < MAX_STREAKS; i++) {
      const s = streaks[i];
      const o4 = i * 4;
      if (!s.alive) {
        streakMetaArr[o4 + 3] = 0;
        continue;
      }
      s.age += clampDt;
      if (s.age >= s.life) {
        s.alive = false;
        streakMetaArr[o4 + 3] = 0;
        streakMesh.setMatrixAt(i, zeroMat);
        anyStreaks = true;
        continue;
      }
      liveCount++;
      anyStreaks = true;
      const t = s.age / s.life;
      s.x += s.vx * clampDt;
      s.z += s.vz * clampDt;
      _pos.set(s.x, s.y, s.z);

      if (s.isRing > 0.5) {
        // Vertical 2D ring perpendicular to Sonic's travel direction!
        _zAxis.set(s.dx, 0, s.dz).normalize();
        _yAxis.set(0, 1, 0);
        _xAxis.crossVectors(_yAxis, _zAxis).normalize();
        _basis.makeBasis(_xAxis, _yAxis, _zAxis);
        _q.setFromRotationMatrix(_basis);
        const rScale = 0.65 + t * 0.65;
        _scl.set(s.len * rScale, s.wid * rScale, 1);
      } else {
        // Velocity-aligned ribbon billboarded toward camera so it reads razor-sharp from BOTH low chase cam & high isometric view!
        _xAxis.set(s.dx, 0, s.dz).normalize();
        if (camPos) {
          _zAxis.set(camPos.x - s.x, camPos.y - s.y, camPos.z - s.z);
          if (_zAxis.lengthSq() < 1e-4) _zAxis.set(0, 1, 0);
          else _zAxis.normalize();
        } else {
          _zAxis.set(0, 1, 0);
        }
        _yAxis.crossVectors(_zAxis, _xAxis);
        if (_yAxis.lengthSq() < 1e-4) _yAxis.set(0, 1, 0);
        else _yAxis.normalize();
        _zAxis.crossVectors(_xAxis, _yAxis).normalize();
        _basis.makeBasis(_xAxis, _yAxis, _zAxis);
        _q.setFromRotationMatrix(_basis);
        _scl.set(s.len * (1.0 - t * 0.25), s.wid, 1);
      }

      _m.compose(_pos, _q, _scl);
      streakMesh.setMatrixAt(i, _m);

      streakMetaArr[o4] = t;
      streakMetaArr[o4 + 1] = s.isRing;
      streakMetaArr[o4 + 2] = s.intensity;
      streakMetaArr[o4 + 3] = 1;
    }
    if (anyStreaks) {
      streakMesh.instanceMatrix.needsUpdate = true;
      streakMetaAttr.needsUpdate = true;
    }
    activeCount = liveCount;
  }

  function clear() {
    for (let i = 0; i < MAX_BOLTS; i++) {
      bolts[i].alive = false;
      boltMetaArr[i * 4 + 3] = 0;
      boltMesh.setMatrixAt(i, zeroMat);
    }
    for (let i = 0; i < MAX_STREAKS; i++) {
      streaks[i].alive = false;
      streakMetaArr[i * 4 + 3] = 0;
      streakMesh.setMatrixAt(i, zeroMat);
    }
    boltMesh.instanceMatrix.needsUpdate = true;
    boltMetaAttr.needsUpdate = true;
    streakMesh.instanceMatrix.needsUpdate = true;
    streakMetaAttr.needsUpdate = true;
    activeCount = 0;
  }

  return { root, emit, update, clear };
}
