/**
 * campus-life.js
 * P1 Living World Systems (WebGPU + TSL v3, 60 FPS):
 *  1. GPU Instanced Night Fireflies (1 draw call, 0 ms by day!) across:
 *     - Campus Koi Pond ([0, -38.5])
 *     - Flower Hill ([264, 64], hugging the 5m blooming mound!)
 *     - 9KOLOR countryside groves & wildflower trails
 *     - VistaX lush meadows & central park
 *  2. World-Wide Collision-Free Stylized EV Traffic (10 vehicles across ALL Campus & District highways):
 *     - Campus Ring Boulevard (4 cars, 2 separated right-hand lanes)
 *     - North Highway -> Film Studio / HOLLYWOOD (1 car)
 *     - Northwest Highway -> K87K Snow Mountain (1 car)
 *     - Northeast Highway -> F35STORY Red Canyon (1 car)
 *     - East Ocean Bridge -> VistaX & 9KOLOR (2 cars, sharing the bridge with global 3D anti-collision!)
 *     - South Riverfront Highway -> CleverGroup Beach (1 car)
 *     - Each car carries 2 REAL bright SpotLight headlights (`castShadow = false`, ZERO fake ground decals!)
 *     - Every mesh tagged `keepInArrivalZone = true` so urban clearance never deletes a car body!
 *     - Dual-layer anti-collision: same-route IDM hard clamp + global 3D junction/bridge yield braking!
 */
import * as T from 'three';
import {
  Fn, float, vec2, vec3, vec4, uniform, attribute,
  positionGeometry, positionLocal, uv, cameraViewMatrix, cameraProjectionMatrix, cameraPosition,
  sin, cos, exp, abs, pow, fract, cross, length, min, max, mix, normalize, smoothstep
} from 'three/tsl';
import { GLTFLoader } from './vendor/GLTFLoader.js';
import { clone as cloneSkinned } from './vendor/SkeletonUtils.js';
import { campusRingCurve } from './road-surfaces.js';
import { accessRoadAlignment } from './access-roads.js';
import { districtPlan, slotFrame, slotLots } from './district-layout.js';
import { ghibliWindTSL } from './tsl-shaders/tsl-nature.js';
import { tslNoise2, tslFbm3 } from './tsl-shaders/tsl-utils.js';
import { amplifyWalkClipStride, autoRigStaticCharacter, animateAutoRiggedCharacter, applySonicLocomotionPose, restoreSonicPrePose, fixSonicEyeMaterials } from './auto-rig-character.js';
import { getSharedSonicFlashVfx } from './sonic-flash-vfx.js';

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * 1. GPU Instanced Night Fireflies — 1 single draw call, 100% GPU animated in TSL, 0 ms by day.
 */
function buildFireflies(terrain) {
  const rng = mulberry32(9902026);
  const ZONES = [
    { name: 'koi-pond',      cx:   0, cz: -38.5, rx: 16.5, rz: 10.5, count: 12, minH: 0.55, maxH: 2.5 },
    { name: 'flower-hill',   cx: 264, cz:  64.0, rx: 17.5, rz: 17.5, count: 40, minH: 0.65, maxH: 2.8, moundR: 14, moundH: 5.0 },
    { name: '9kolor-west',   cx: 168, cz:  46.0, rx: 16.0, rz: 13.0, count: 22, minH: 0.60, maxH: 2.6 },
    { name: '9kolor-center', cx: 198, cz:  58.0, rx: 17.0, rz: 14.0, count: 26, minH: 0.60, maxH: 2.8 },
    { name: '9kolor-trail',  cx: 230, cz:  60.0, rx: 15.0, rz: 12.0, count: 20, minH: 0.60, maxH: 2.6 },
    { name: 'vistax-west',   cx: 172, cz: -16.0, rx: 16.0, rz: 13.0, count: 22, minH: 0.60, maxH: 2.6 },
    { name: 'vistax-center', cx: 208, cz: -24.0, rx: 18.0, rz: 14.0, count: 26, minH: 0.60, maxH: 2.8 },
    { name: 'vistax-park',   cx: 194, cz:  16.0, rx: 20.0, rz: 15.0, count: 24, minH: 0.60, maxH: 2.7 }
  ];

  const total = ZONES.reduce((s, z) => s + z.count, 0);
  const geo = new T.PlaneGeometry(1, 1);
  const basePosScale = new Float32Array(total * 4);
  const motionParams = new Float32Array(total * 4);
  const posAttr = new T.InstancedBufferAttribute(basePosScale, 4);
  const motAttr = new T.InstancedBufferAttribute(motionParams, 4);
  geo.setAttribute('aFireflyBase', posAttr);
  geo.setAttribute('aFireflyMotion', motAttr);

  const uNightAlpha = uniform(0.0);
  const uTime = ghibliWindTSL.uTime;

  const mat = new T.MeshBasicNodeMaterial({
    transparent: true,
    blending: T.AdditiveBlending,
    depthWrite: false,
    toneMapped: false
  });

  mat.vertexNode = Fn(() => {
    const base = attribute('aFireflyBase', 'vec4');
    const mot = attribute('aFireflyMotion', 'vec4');
    const ph = mot.x;
    const spd = mot.y;
    const t = uTime.mul(spd).add(ph);

    const drift = vec3(
      sin(t.mul(0.85)).mul(1.15).add(cos(t.mul(1.55).add(ph)).mul(0.45)),
      sin(t.mul(1.20).add(ph.mul(1.7))).mul(0.55),
      cos(t.mul(0.75).add(ph.mul(0.9))).mul(1.15).add(sin(t.mul(1.40)).mul(0.45))
    );
    const worldCenter = base.xyz.add(drift);
    const mvCenter = cameraViewMatrix.mul(vec4(worldCenter, 1.0));
    const pulse = float(0.55).add(sin(uTime.mul(mot.z).add(ph.mul(2.3))).mul(0.45));
    const scale = base.w.mul(float(0.65).add(pulse.mul(0.55)));
    const mvPos = vec4(
      mvCenter.x.add(positionGeometry.x.mul(scale)),
      mvCenter.y.add(positionGeometry.y.mul(scale)),
      mvCenter.z,
      1.0
    );
    return cameraProjectionMatrix.mul(mvPos);
  })();

  const fireflyColorFn = Fn(() => {
    const mot = attribute('aFireflyMotion', 'vec4');
    const r = length(uv().sub(0.5));
    const edge = float(1.0).sub(smoothstep(0.32, 0.50, r));
    const core = exp(r.mul(r).negate().mul(30.0));
    const halo = exp(r.negate().mul(7.5)).mul(0.42);
    const shape = core.add(halo).mul(edge);

    const wave = sin(uTime.mul(mot.z).add(mot.x.mul(2.3))).mul(0.5).add(0.5);
    const blink = smoothstep(0.18, 0.92, wave);
    const hueMix = mot.w;
    const colA = vec3(0.92, 1.00, 0.36);
    const colB = vec3(1.00, 0.78, 0.24);
    const tint = colA.mul(float(1.0).sub(hueMix)).add(colB.mul(hueMix));
    return tint.mul(shape).mul(float(0.18).add(blink.mul(1.55))).mul(uNightAlpha);
  });

  mat.colorNode = fireflyColorFn();
  mat.opacityNode = float(1.0);

  const mesh = new T.InstancedMesh(geo, mat, total);
  mesh.name = 'campus-night-fireflies';
  mesh.userData.keepInArrivalZone = true;
  mesh.userData.notLamp = true;
  mesh.frustumCulled = false;
  mesh.raycast = () => {};
  mesh.renderOrder = 5;
  mesh.visible = false;

  const dummy = new T.Object3D();
  let idx = 0;
  for (const z of ZONES) {
    for (let i = 0; i < z.count; i++) {
      const ang = rng() * Math.PI * 2;
      const rad = Math.sqrt(rng());
      const x = z.cx + Math.cos(ang) * z.rx * rad;
      const zPos = z.cz + Math.sin(ang) * z.rz * rad;
      let gy = terrain?.height ? terrain.height(x, zPos) : 0;
      if (z.moundR && z.moundH) {
        const d = Math.hypot(x - z.cx, zPos - z.cz);
        if (d < z.moundR) {
          const u = d / z.moundR;
          gy += z.moundH * Math.max(0, 1 - u * u);
        }
      }
      if (z.name === 'koi-pond') gy = Math.max(gy, 0.15);
      const y = gy + z.minH + rng() * (z.maxH - z.minH);
      const size = 0.28 + rng() * 0.24;

      basePosScale[idx * 4] = x;
      basePosScale[idx * 4 + 1] = y;
      basePosScale[idx * 4 + 2] = zPos;
      basePosScale[idx * 4 + 3] = size;

      motionParams[idx * 4] = rng() * Math.PI * 2;
      motionParams[idx * 4 + 1] = 0.45 + rng() * 0.55;
      motionParams[idx * 4 + 2] = 1.15 + rng() * 1.45;
      motionParams[idx * 4 + 3] = rng();

      dummy.position.set(x, y, zPos);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      mesh.setMatrixAt(idx, dummy.matrix);
      idx++;
    }
  }
  mesh.instanceMatrix.needsUpdate = true;
  posAttr.needsUpdate = true;
  motAttr.needsUpdate = true;

  return {
    mesh,
    setNight(nightAmount) {
      const a = T.MathUtils.smoothstep(nightAmount, 0.25, 0.78);
      uNightAlpha.value = a;
      mesh.visible = a > 0.01;
    }
  };
}

/**
 * 1b. GPU Twin Rear-Wheel Painterly Smoke/Dust Trails — 1 SINGLE draw call for the entire fleet!
 *     Inspired by painterly car-game wheel wakes: twin ground-hugging streams emit right under each
 *     car's LEFT and RIGHT rear tires, billowing outward on turns & dissolving into hand-painted flecks!
 */
function buildCarSmokeTrails() {
  const MAX_CARS = 28;
  const WHEELS_PER_CAR = 2; // 0 = Rear-Left, 1 = Rear-Right
  const MAX_RIBBONS = MAX_CARS * WHEELS_PER_CAR;
  const SEGMENTS = 22;
  const VERTS_PER_RIBBON = SEGMENTS * 2;
  const TOTAL_VERTS = MAX_RIBBONS * VERTS_PER_RIBBON;
  const QUADS_PER_RIBBON = SEGMENTS - 1;
  const TOTAL_INDICES = MAX_RIBBONS * QUADS_PER_RIBBON * 6;

  const posArr  = new Float32Array(TOTAL_VERTS * 3);
  const tanArr  = new Float32Array(TOTAL_VERTS * 3);
  const metaArr = new Float32Array(TOTAL_VERTS * 4); // (side -1/+1, u 0..1, halfWidth, alpha)
  const flowArr = new Float32Array(TOTAL_VERTS * 2); // (worldArcDist, wheelSeed) -> stationary painterly grain!
  const idxArr  = new Uint16Array(TOTAL_INDICES);

  let ptr = 0;
  for (let r = 0; r < MAX_RIBBONS; r++) {
    const base = r * VERTS_PER_RIBBON;
    const seed = ((r * 0.6180339887) % 1.0);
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
      flowArr[vi0 * 2 + 1] = seed;
      flowArr[vi1 * 2 + 1] = seed;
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

  const uNightDim = uniform(0.0);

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
  mat.userData = { notLamp: true, noDedup: true, dynamicMaterial: true };

  // Ground-hugging tire-wake ribbon (72% flat on asphalt + 28% camera tilt so it stays readable at eye-level too!)
  mat.positionNode = Fn(() => {
    const lp   = positionLocal;
    const tan  = attribute('aTrailTan', 'vec3');
    const meta = attribute('aTrailMeta', 'vec4'); // (side, u, halfW, alpha)
    const horizRaw = cross(vec3(0.0, 1.0, 0.0), tan);
    const horizDir = horizRaw.div(max(length(horizRaw), 0.0001));
    const toCam = normalize(cameraPosition.sub(lp));
    const camRaw = cross(toCam, tan);
    const camDir = camRaw.div(max(length(camRaw), 0.0001));
    const blended = mix(horizDir, camDir, 0.28);
    const sideDir = blended.div(max(length(blended), 0.0001));
    return lp.add(sideDir.mul(meta.x.mul(meta.z)));
  })();

  // Painterly dappled brush-stroke & dry-dust dissolve shader anchored in stationary world arc-length!
  const _trailOut = Fn(() => {
    const meta = attribute('aTrailMeta', 'vec4'); // (side -1..+1, u 0..1, halfW, alpha)
    const flow = attribute('aTrailFlow', 'vec2'); // (worldArcDist, wheelSeed)
    const v    = meta.x;
    const u    = meta.y;
    const arc  = flow.x;
    const seed = flow.y;

    const macroCloud   = tslFbm3(vec2(arc.mul(0.82).add(seed.mul(17.3)), v.mul(1.65).add(seed.mul(9.1))));
    const brushSpeckle = tslNoise2(vec2(arc.mul(2.90).add(seed.mul(6.7)), v.mul(4.40).sub(u.mul(1.1))));
    const painterly    = macroCloud.mul(0.60).add(brushSpeckle.mul(0.40));

    // Organic painterly edge wobble + feathered cross-width profile
    const wobble   = macroCloud.sub(0.5).mul(0.58).mul(smoothstep(0.04, 0.42, u));
    const edgeDist = abs(v.add(wobble));
    const radial   = float(1.0).sub(smoothstep(0.16, 0.96, edgeDist));

    // Dry-brush stipple erosion: dense behind tire contact -> breaks into hand-painted dust flecks toward tail!
    const erodeThresh = mix(float(0.15), float(0.75), pow(u, 0.80));
    const stippleMask = smoothstep(erodeThresh, erodeThresh.add(0.24), painterly.mul(radial.add(0.24)));

    const headFade = smoothstep(0.0, 0.055, u);
    const tailFade = float(1.0).sub(smoothstep(0.66, 1.0, u));

    // Warm brownish-silver taupe road dust (linear RGB calibrated for ACES + sRGB gamma so it never looks chalk-white!)
    const crestMix = smoothstep(0.34, 0.74, painterly);
    const midCol   = vec3(0.24, 0.20, 0.17); // sRGB ~#857A72 muted dusty brown-silver
    const litCol   = vec3(0.44, 0.39, 0.34); // sRGB ~#B0A69C sunlit warm silver-taupe
    const dayCol   = mix(midCol, litCol, crestMix);
    const nightCol = dayCol.mul(vec3(0.46, 0.48, 0.54));
    const col      = mix(dayCol, nightCol, uNightDim);

    const alpha = stippleMask.mul(radial).mul(headFade).mul(tailFade).mul(meta.w).mul(0.64);
    return vec4(col, alpha);
  })();

  mat.colorNode = _trailOut.xyz;
  mat.opacityNode = _trailOut.w;

  const mesh = new T.Mesh(geo, mat);
  mesh.name = 'campus-car-smoke-trails';
  mesh.userData.keepInArrivalZone = true;
  mesh.userData.isTrafficVehicle = true;
  mesh.userData.notLamp = true;
  mesh.frustumCulled = false;
  mesh.raycast = () => {};
  mesh.renderOrder = 5;

  function makeWheelTrack() {
    return {
      initialized: false,
      arcDist: 0,
      nodes: Array.from({ length: SEGMENTS }, () => ({ x: 0, y: -200, z: 0, age: 99, strength: 0, flare: 0, arc: 0 }))
    };
  }

  function clearRibbon(ribbonIdx) {
    const base = ribbonIdx * VERTS_PER_RIBBON;
    for (let k = 0; k < SEGMENTS; k++) {
      const vi0 = base + k * 2;
      const vi1 = vi0 + 1;
      metaArr[vi0 * 4 + 2] = 0;
      metaArr[vi0 * 4 + 3] = 0;
      metaArr[vi1 * 4 + 2] = 0;
      metaArr[vi1 * 4 + 3] = 0;
    }
  }

  function update(carsList, isReadyFn, dt, nightAmount = 0) {
    uNightDim.value = T.MathUtils.smoothstep(nightAmount, 0.28, 0.80);
    const count = Math.min(carsList.length, MAX_CARS);
    const stepSpacing = 0.42; // 21 segments * 0.42m ≈ 8.8m (~3 car lengths) painterly tire wake!
    const maxAge = 1.40;      // gently dissolves over ~1.4s after stopping or coasting!

    for (let c = 0; c < count; c++) {
      const car = carsList[c];
      const baseRibbon = c * WHEELS_PER_CAR;
      if (!isReadyFn(car) || !car.root.visible) {
        if (car.wheelTrails) {
          car.wheelTrails[0].initialized = false;
          car.wheelTrails[1].initialized = false;
        }
        clearRibbon(baseRibbon);
        clearRibbon(baseRibbon + 1);
        continue;
      }

      if (!car.wheelTrails) car.wheelTrails = [makeWheelTrack(), makeWheelTrack()];
      const [rwX, rwZ] = car.rearWheelLocal || [0.46, -0.72];
      const yaw = car.visualYaw ?? Math.atan2(car.fx, car.fz);
      const sY = Math.sin(yaw), cY = Math.cos(yaw);
      const moving = car.speed > 0.35 && car.reverseTimer <= 0;
      const speedNorm = T.MathUtils.clamp((car.speed - 0.30) / 9.5, 0, 1);
      // Cornering / turning boost: flares wider & denser around turns & launches (like Mosstower painterly drift!)
      const turnBoost = T.MathUtils.clamp(Math.abs(car.visualYawRate || 0) * 1.25, 0, 1);
      const launchBoost = (car.speed > 0.4 && car.speed < 3.4 && car.braking < 0.2) ? 0.32 : 0;
      const rawStrength = moving
        ? T.MathUtils.clamp(0.32 + speedNorm * 0.36 + turnBoost * 0.42 + launchBoost, 0, 1.0)
        : 0;

      for (let wIdx = 0; wIdx < 2; wIdx++) {
        const sign = wIdx === 0 ? -1 : 1; // Left & Right rear tires!
        const lx = sign * rwX;
        const ly = 0.085;                 // Ground-hugging tire contact patch!
        const lz = rwZ - 0.16;            // Starts right behind rear tire contact edge!
        const wx = car.root.position.x + lx * cY + lz * sY;
        const wy = car.root.position.y + ly;
        const wz = car.root.position.z - lx * sY + lz * cY;

        const tr = car.wheelTrails[wIdx];
        const nodes = tr.nodes;
        const jumpDist = tr.initialized ? Math.hypot(wx - nodes[0].x, wz - nodes[0].z) : 999;

        if (!tr.initialized || jumpDist > 4.5) {
          for (let k = 0; k < SEGMENTS; k++) {
            nodes[k].x = wx; nodes[k].y = wy; nodes[k].z = wz;
            nodes[k].age = maxAge; nodes[k].strength = 0; nodes[k].flare = 0; nodes[k].arc = tr.arcDist;
          }
          tr.initialized = true;
        }

        // Age existing trail nodes with ultra-gentle ground-hugging rise (+0.11 m/s) so wake hugs the asphalt!
        for (let k = 1; k < SEGMENTS; k++) {
          const nd = nodes[k];
          nd.age += dt;
          nd.y += (0.09 + (k / SEGMENTS) * 0.08) * dt;
        }

        const headGap = Math.hypot(wx - nodes[1].x, wz - nodes[1].z);
        if (moving && headGap >= stepSpacing) {
          tr.arcDist += headGap;
          for (let k = SEGMENTS - 1; k >= 2; k--) {
            const dst = nodes[k], src = nodes[k - 1];
            dst.x = src.x; dst.y = src.y; dst.z = src.z;
            dst.age = src.age; dst.strength = src.strength; dst.flare = src.flare; dst.arc = src.arc;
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
        nodes[0].age = moving ? 0 : (nodes[0].age + dt);
        nodes[0].strength = moving ? rawStrength : Math.max(0, nodes[0].strength - dt * 2.2);
        nodes[0].flare = turnBoost;
        nodes[0].arc = tr.arcDist + headGap;

        const base = (baseRibbon + wIdx) * VERTS_PER_RIBBON;
        for (let k = 0; k < SEGMENTS; k++) {
          const nd = nodes[k];
          const u = k / (SEGMENTS - 1);
          const life = T.MathUtils.clamp(1 - nd.age / maxAge, 0, 1);
          const alpha = nd.strength * life;
          // Tight at tire tread (0.17m) -> blooms wider behind car (0.44m straight, up to 0.68m on turns so twin trails weave!)
          const bloom = 0.17 + Math.pow(u, 0.72) * (0.30 + nd.flare * 0.24);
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
          if (tl > 1e-4) { dtx /= tl; dty /= tl; dtz /= tl; }
          else { dtx = sY; dty = 0; dtz = cY; }

          const vi0 = base + k * 2;
          const vi1 = vi0 + 1;
          const p0 = vi0 * 3, p1 = vi1 * 3;
          posArr[p0] = nd.x; posArr[p0 + 1] = nd.y; posArr[p0 + 2] = nd.z;
          posArr[p1] = nd.x; posArr[p1 + 1] = nd.y; posArr[p1 + 2] = nd.z;

          tanArr[p0] = dtx; tanArr[p0 + 1] = dty; tanArr[p0 + 2] = dtz;
          tanArr[p1] = dtx; tanArr[p1 + 1] = dty; tanArr[p1 + 2] = dtz;

          const m0 = vi0 * 4, m1 = vi1 * 4;
          metaArr[m0 + 2] = halfW; metaArr[m0 + 3] = alpha;
          metaArr[m1 + 2] = halfW; metaArr[m1 + 3] = alpha;

          flowArr[vi0 * 2] = nd.arc;
          flowArr[vi1 * 2] = nd.arc;
        }
      }
    }

    for (let r = count * WHEELS_PER_CAR; r < MAX_RIBBONS; r++) clearRibbon(r);
    posAttr.needsUpdate = true;
    tanAttr.needsUpdate = true;
    metaAttr.needsUpdate = true;
    flowAttr.needsUpdate = true;
  }

  return { mesh, update };
}

/**
 * 1c. AN PHIM HQ Nighttime Hero Centerpiece Beacon (0 daytime GPU cost!):
 *     Anchors warm architectural golden uplights + rooftop crown halo trim onto HQ's exact world Box3
 *     so AN PHIM HQ stands out unmistakably as the warm focal heart of the Campus skyline at night.
 */
function buildHqNightCenterpiece(scene, L) {
  const group = new T.Group();
  group.name = 'hq-night-centerpiece-beacon';
  group.userData.keepInArrivalZone = true;
  group.userData.notLamp = true;
  group.visible = false;

  const hqSpec = (L?.buildings || []).find(b => b.id === 'bld:facility:hq');
  const hx = hqSpec?.position?.[0] ?? 0;
  const hy = hqSpec?.position?.[1] ?? 6.8;
  const hz = hqSpec?.position?.[2] ?? -5;

  // 1. Warm golden architectural facade & grand marble steps hero wash (no shadow map cost!)
  const plazaWash = new T.PointLight(0xffc978, 0, 38, 1.5);
  plazaWash.castShadow = false;
  plazaWash.position.set(hx, hy + 4.8, hz + 11.5);
  group.add(plazaWash);

  // 2. Warm sky-tower crown uplight illuminating the iconic slanted glass crown & travertine fin
  const crownWash = new T.PointLight(0xffb454, 0, 32, 1.55);
  crownWash.castShadow = false;
  crownWash.position.set(hx - 1.2, hy + 16.5, hz + 2.5);
  group.add(crownWash);

  group.traverse(o => {
    o.userData.keepInArrivalZone = true;
    o.userData.notLamp = true;
    if (o.isMesh) { o.castShadow = false; o.receiveShadow = false; }
  });

  let calibrated = false;
  function calibrateToHq() {
    if (calibrated) return;
    const hqObj = scene.getObjectByName('bld:facility:hq') || scene.getObjectByName('HQ') || null;
    if (!hqObj) return;
    hqObj.updateMatrixWorld(true);
    const box = new T.Box3().setFromObject(hqObj);
    if (box.isEmpty()) return;
    calibrated = true;
    const cx = 0.5 * (box.min.x + box.max.x);
    const cz = 0.5 * (box.min.z + box.max.z);
    const topY = box.max.y;
    plazaWash.position.set(cx, box.min.y + 5.2, box.max.z + 3.2);
    crownWash.position.set(cx - 1.0, topY + 1.2, cz + 2.4);
  }

  return {
    group,
    setNight(nightAmount) {
      const a = T.MathUtils.smoothstep(nightAmount, 0.28, 0.82);
      if (a <= 0.01) {
        group.visible = false;
        plazaWash.intensity = 0;
        crownWash.intensity = 0;
        return;
      }
      calibrateToHq();
      group.visible = true;
      plazaWash.intensity = a * 26.0;
      crownWash.intensity = a * 20.0;
    }
  };
}

/**
 * 1d. GPU-Instanced Painterly Campus Wildflower Meadow Pockets (1 SINGLE draw call, wind-swayed in TSL!)
 *     Adds warm organic life & color accents across open Campus green lawns while strictly avoiding roads & pads.
 */
function buildCampusWildflowers(terrain, L) {
  const rng = mulberry32(20261226);
  const bldPads = (L?.buildings || []).map(b => {
    const gr = L?.grades?.[b.grade] || [14, 8, 12];
    return { x: b.position[0], z: b.position[2], hx: gr[0] * 0.5 + 3.4, hz: gr[2] * 0.5 + 3.4 };
  });

  // 16 curated meadow pockets on open green Campus lawns (away from roads, walkways, and HQ marble plaza)
  const POCKETS = [
    [-19,  14, 5.2, 26], [-16,  27, 4.4, 22], [ 17,  24, 5.0, 26], [ 20,  15, 4.2, 22],
    [-41, -4,  5.5, 28], [-42,  16, 4.8, 24], [-38, -28, 5.0, 26], [-12, -31, 4.6, 24],
    [ 11, -30, 4.6, 24], [ 30, -18, 4.2, 22], [ 46, -24, 5.0, 26], [ 47,  13, 4.4, 22],
    [ 31,  24, 4.8, 24], [-22,  31, 4.0, 20], [ 14,  31, 4.0, 20], [-14,  -14, 3.8, 20]
  ];

  const PALETTE = [
    new T.Color('#F7DC6F'), // warm buttercup yellow
    new T.Color('#FFF7E6'), // sunlit cream daisy
    new T.Color('#F4A6B8'), // soft cherry blossom pink
    new T.Color('#F5A26B')  // warm apricot-coral accent
  ];

  const placements = [];
  for (const [cx, cz, rad, count] of POCKETS) {
    for (let i = 0; i < count; i++) {
      const ang = rng() * Math.PI * 2;
      const dist = Math.sqrt(rng()) * rad;
      const x = cx + Math.cos(ang) * dist;
      const z = cz + Math.sin(ang) * dist;
      // Keep strictly clear of HQ arrival horseshoe & building pads
      if (Math.abs(x) < 12.5 && z > 10.5 && z < 39.5) continue;
      if (bldPads.some(p => Math.abs(x - p.x) < p.hx && Math.abs(z - p.z) < p.hz)) continue;
      const y = terrain?.height ? terrain.height(x, z) : 0;
      if (y < 0.35) continue;
      placements.push({
        x, y, z,
        scale: 0.22 + rng() * 0.22,
        rot: rng() * Math.PI * 2,
        col: PALETTE[Math.floor(rng() * PALETTE.length)]
      });
    }
  }

  const total = Math.max(1, placements.length);
  const geo = new T.DodecahedronGeometry(0.42, 0);
  geo.scale(1.25, 0.58, 1.25);
  geo.translate(0, 0.16, 0);

  const mat = new T.MeshStandardNodeMaterial({
    color: 0xffffff,
    roughness: 0.78,
    metalness: 0.0
  });
  mat.userData = { notLamp: true, noDedup: true };

  const mesh = new T.InstancedMesh(geo, mat, total);
  mesh.name = 'campus-lawn-wildflowers';
  mesh.userData.keepInArrivalZone = true;
  mesh.userData.notLamp = true;
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  mesh.raycast = () => {};

  const dummy = new T.Object3D();
  for (let i = 0; i < placements.length; i++) {
    const p = placements[i];
    dummy.position.set(p.x, p.y, p.z);
    dummy.rotation.set((rng() - 0.5) * 0.2, p.rot, (rng() - 0.5) * 0.2);
    dummy.scale.setScalar(p.scale);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
    mesh.setColorAt(i, p.col);
  }
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;

  return { mesh, count: placements.length };
}

/**
 * 1e. Operational-Network Campus Staff Walkers
 *     - Walks STRICTLY along the real Campus paved walkway graph (`roads.paths` class === 1 + `door:*` connectors)
 *       using Dijkstra shortest-path routing between actual collaborating departments (NEVER random wandering!).
 *     - Zero character duplication: bespoke GLB models (Trâm Anh, An Phan) are each used AT MOST ONCE for their
 *       exact owner; every staff member without a bespoke GLB loads the clean articulated 1.66m Default Staff Model.
 */
const _walkerCharCache = new Map();
function measureClipPlantedFootSpeed(sceneRoot, walkClip, normScale) {
  if (!sceneRoot || !walkClip || !(walkClip.duration > 0.25)) return 1.18;
  try {
    const probe = cloneSkinned(sceneRoot);
    probe.scale.setScalar(normScale);
    probe.updateMatrixWorld(true);
    const footBones = [];
    probe.traverse(o => {
      if (o.isBone && /foot|ankle|toe/i.test(o.name)) footBones.push(o);
    });
    const leftFoot = footBones.find(b => /left|_l\b|\.l\b|l_foot/i.test(b.name)) || footBones[0];
    const rightFoot = footBones.find(b => /right|_r\b|\.r\b|r_foot/i.test(b.name)) || footBones[1];
    const tracked = [leftFoot, rightFoot].filter(Boolean);
    if (!tracked.length) return 1.18;

    const mixer = new T.AnimationMixer(probe);
    mixer.clipAction(walkClip).play();
    const N = 48;
    const dur = walkClip.duration;
    const v = new T.Vector3();
    const tracks = tracked.map(() => []);
    for (let i = 0; i <= N; i++) {
      mixer.setTime((i / N) * dur);
      probe.updateMatrixWorld(true);
      for (let b = 0; b < tracked.length; b++) {
        tracked[b].getWorldPosition(v);
        tracks[b].push({ t: (i / N) * dur, y: v.y, z: v.z });
      }
    }
    const speeds = [];
    for (const samples of tracks) {
      const minY = Math.min(...samples.map(s => s.y));
      for (let i = 1; i < samples.length; i++) {
        const a = samples[i - 1], b = samples[i];
        if (a.y < minY + 0.042 && b.y < minY + 0.042) {
          const vz = (b.z - a.z) / Math.max(1e-4, b.t - a.t);
          if (vz < -0.15) speeds.push(-vz);
        }
      }
    }
    if (speeds.length >= 4) {
      // Trim extreme 15% outliers (heel-strike / toe-off) for pure flat-stance ground velocity!
      speeds.sort((a, b) => a - b);
      const lo = Math.floor(speeds.length * 0.15);
      const hi = Math.max(lo + 1, Math.ceil(speeds.length * 0.85));
      let sum = 0;
      for (let i = lo; i < hi; i++) sum += speeds[i];
      return T.MathUtils.clamp(sum / (hi - lo), 0.45, 2.20);
    }
  } catch {}
  return 1.18;
}

function loadWalkerCharProto(url) {
  if (_walkerCharCache.has(url)) return _walkerCharCache.get(url);
  const p = new Promise(resolve => {
    _vehicleLoader.load(url, gltf => {
      if (!gltf?.scene) { resolve(null); return; }
      gltf.scene.updateMatrixWorld(true);
      const box = new T.Box3().setFromObject(gltf.scene);
      const size = box.getSize(new T.Vector3());
      const center = box.getCenter(new T.Vector3());
      const targetH = /chi_hai_sonic/i.test(url) ? 1.10 : ((size.x / (size.y || 1)) > 0.50 ? 1.44 : 1.68);
      const normScale = targetH / (size.y || 1.72);
      const clips = (gltf.animations || []).filter(a => /idle|walk|jog|run|sprint/i.test(a.name));
      const idleClip = clips.find(a => /^idle_loop$/i.test(a.name)) || clips.find(a => /idle/i.test(a.name)) || clips[0] || null;
      let walkClip = clips.find(a => /^walk_loop$/i.test(a.name)) || clips.find(a => /walk/i.test(a.name)) || idleClip;
      const runClip = clips.find(a => /^jog_fwd_loop$/i.test(a.name)) || clips.find(a => /jog|run/i.test(a.name)) || null;
      // Collect all expressive UAL1 life clips (Dance, Talking, Interact, Fixing, PickUp, Roll, Formal Walk)
      const extraClips = {};
      for (const a of (gltf.animations || [])) {
        if (/^(Dance_Loop|Idle_Talking_Loop|Interact|Fixing_Kneeling|PickUp_Table|Roll|Walk_Formal_Loop)$/i.test(a.name)) {
          extraClips[a.name] = a;
        }
      }
      // Measure EXACT planted-foot backward velocity directly from the GLB skeleton (ZERO guessed constants, ZERO skating!)
      let walkNativeSpeed = measureClipPlantedFootSpeed(gltf.scene, walkClip, normScale);
      // If a mocap walk clip has a cramped baby-step stride (< 0.95 m/s normalized to adult 1.68m height),
      // amplify leg/arm swing cleanly into a confident stride (skip Sonic whose Walk_Loop is already stride-tuned in Blender!)
      const normFootSpeed = walkNativeSpeed / Math.max(0.35, targetH / 1.68);
      if (walkClip && walkClip !== idleClip && !/chi_hai_sonic/i.test(url) && normFootSpeed < 0.95) {
        walkClip = amplifyWalkClipStride(walkClip, { thighGain: 1.70, calfGain: 1.24, armGain: 1.38, pelvisGain: 1.18 });
        walkNativeSpeed = measureClipPlantedFootSpeed(gltf.scene, walkClip, normScale);
      }
      resolve({ scene: gltf.scene, normScale, minY: box.min.y, cx: center.x, cz: center.z, walkClip, idleClip, runClip, extraClips, walkNativeSpeed });
    }, undefined, () => resolve(null));
  });
  _walkerCharCache.set(url, p);
  return p;
}

const BUILDING_LABELS_VI = {
  'bld:facility:hq': 'AN PHIM HQ',
  'bld:facility:bank': 'Ngân hàng',
  'bld:facility:reserve': 'Kho dự trữ',
  'bld:facility:documents': 'Giấy tờ',
  'bld:facility:drive': 'Kho Drive',
  'bld:facility:ai': 'AI Team',
  'bld:facility:marketing': 'AI Team · Marketing',
  'bld:facility:hermes': 'Hermes Lab',
  'bld:facility:supabase': 'Database',
  'bld:facility:oracle': 'Oracle Cloud',
  'bld:facility:google': 'Google Cloud',
  'bld:facility:telegram': 'Telegram Tiếp Sóng',
  'bld:project:proj_24': 'Website AN PHIM'
};

// Map logical building IDs to actual physical door connectors on the paved Campus walkway network
const BUILDING_DOOR_ALIAS = {
  'bld:facility:marketing': 'bld:facility:ai',
  'bld:facility:schedule': 'bld:facility:supabase'
};

// Known bespoke GLB models (each model is bound strictly to ONE unique character — never duplicated!)
function resolveBespokeStaffModelUrl(agent) {
  if (agent?.modelUrl) return agent.modelUrl;
  const key = `${agent?.id || ''} ${agent?.name || ''}`
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase();
  if (key.includes('tramanh') || key.includes('tram anh')) return './assets/tram_anh_ch03.glb?v=6';
  if (key.includes('director') || key.includes('an phan') || key.includes('anphan')) return './assets/hiker_anphim_mocap.glb?v=4';
  if (key.includes('quocbao') || key.includes('quoc bao')) return './assets/quoc_bao_robot.glb?v=2';
  if (key.includes('chihai') || key.includes('chi hai')) return './assets/chi_hai_sonic.glb?v=6';
  return null; // No bespoke model yet -> cleanly uses Default Staff Model!
}

// Operational workflow networks per AN PHIM role (real department-to-department collaboration!)
const ROLE_WORKFLOW_PRESETS = {
  tramanh: {
    name: 'Trâm Anh',
    role: 'PM Agent',
    accent: 0xe67e22,
    speed: 1.72,
    stops: [
      { bld: 'bld:facility:hq',        action: 'nhận chỉ đạo tổng từ sếp' },
      { bld: 'bld:facility:documents', action: 'rà soát hợp đồng & BBTL' },
      { bld: 'bld:facility:ai',        action: 'phân bổ tiến độ cho AI Team' },
      { bld: 'bld:facility:telegram',  action: 'gửi báo cáo tiến độ qua Telegram' }
    ]
  },
  minhthu: {
    name: 'Minh Thư',
    role: 'Tài chính · Pháp lý',
    accent: 0x1f6e65,
    speed: 1.60,
    stops: [
      { bld: 'bld:facility:bank',      action: 'đối soát dòng tiền thu chi' },
      { bld: 'bld:facility:reserve',   action: 'kiểm kê quỹ dự trữ' },
      { bld: 'bld:facility:documents', action: 'lập báo giá, hợp đồng & xuất VAT' },
      { bld: 'bld:facility:drive',     action: 'lưu trữ hồ sơ chứng từ' },
      { bld: 'bld:facility:hq',        action: 'trình sếp duyệt thanh toán' }
    ]
  },
  minhdan: {
    name: 'Minh Đan',
    role: 'CMO · Social Manager',
    accent: 0xd96b27,
    speed: 1.68,
    stops: [
      { bld: 'bld:facility:ai',        action: 'lên kế hoạch nội dung Fanpage' },
      { bld: 'bld:project:proj_24',    action: 'duyệt nội dung Website AN PHIM' },
      { bld: 'bld:facility:drive',     action: 'lấy tư liệu hình ảnh & video' },
      { bld: 'bld:facility:hq',        action: 'họp chốt chiến dịch với sếp' },
      { bld: 'bld:facility:telegram',  action: 'đẩy lịch phát sóng truyền thông' }
    ]
  },
  chihai: {
    name: 'Chí Hải',
    role: 'Tech Agent',
    accent: 0x2c4b70,
    speed: 1.64,
    stops: [
      { bld: 'bld:facility:supabase',  action: 'kiểm tra Database & RLS' },
      { bld: 'bld:facility:oracle',    action: 'giám sát hạ tầng Oracle Cloud' },
      { bld: 'bld:facility:google',    action: 'đồng bộ API Google Cloud' },
      { bld: 'bld:facility:hermes',    action: 'kiểm tra tự động hóa Hermes Lab' },
      { bld: 'bld:facility:ai',        action: 'hỗ trợ kỹ thuật cho AI Team' }
    ]
  },
  quocbao: {
    name: 'Quốc Bảo',
    role: 'AI Video · Motion',
    accent: 0x7c3aed,
    speed: 1.48,
    stops: [
      { bld: 'bld:facility:ai',        action: 'dựng AI Video & Motion' },
      { bld: 'bld:facility:drive',     action: 'tải & nộp footage master' },
      { bld: 'bld:facility:hermes',    action: 'chạy pipeline render Hermes' },
      { bld: 'bld:project:proj_24',    action: 'cập nhật showreel lên Website' },
      { bld: 'bld:facility:hq',        action: 'trình duyệt bản cut với sếp' }
    ]
  },
  director: {
    name: 'An Phan',
    role: 'Đạo diễn · Điều hành',
    accent: 0x9e1c24,
    speed: 1.30,
    stops: [
      { bld: 'bld:facility:hq',        action: 'điều hành tại trụ sở chính' },
      { bld: 'bld:facility:ai',        action: 'duyệt sáng tạo & sản xuất' },
      { bld: 'bld:facility:supabase',  action: 'kiểm tra dữ liệu hệ thống' },
      { bld: 'bld:facility:bank',      action: 'rà soát tình hình tài chính' }
    ]
  }
};

const DEFAULT_STAFF_ACCENTS = [0x1f6e65, 0xd96b27, 0x2c4b70, 0x7c3aed, 0x0891b2, 0xb45309];

/**
 * Clean, real-proportion 1.66m articulated Default Staff Model for agents without a custom GLB yet.
 * Minimalist modern studio uniform (matte off-white top, slate trousers, neutral sculpted mannequin silhouette,
 * subtle department lanyard & shoulder badge) — cohesive alongside Trâm Anh & An Phan with ZERO character duplication!
 */
function createDefaultStaffAvatar(accentHex = 0x1f6e65) {
  const root = new T.Group();
  root.name = 'default-staff-avatar';

  const makeMat = (hex, roughness = 0.82, metalness = 0.04) => {
    const m = new T.MeshStandardNodeMaterial({ color: hex, roughness, metalness });
    m.userData = { notLamp: true, noDedup: true, dynamicMaterial: true };
    return m;
  };

  const skinMat   = makeMat(0xe8d5c4, 0.78, 0.02);
  const hairMat   = makeMat(0x2f3746, 0.86, 0.03);
  const shirtMat  = makeMat(0xf4f1ea, 0.84, 0.02);
  const accentMat = makeMat(accentHex, 0.68, 0.06);
  const pantsMat  = makeMat(0x334155, 0.88, 0.03);
  const shoeMat   = makeMat(0xe2e8f0, 0.80, 0.04);

  const tagMesh = (mesh) => {
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    mesh.userData.keepInArrivalZone = true;
    mesh.userData.notLamp = true;
    return mesh;
  };

  // Pelvis / Hips root (standing hip height ~0.85m, total height ~1.66m)
  const hips = new T.Group();
  hips.position.set(0, 0.85, 0);
  root.add(hips);

  const pelvis = tagMesh(new T.Mesh(new T.CapsuleGeometry(0.115, 0.07, 5, 10), pantsMat));
  pelvis.scale.set(1.12, 0.86, 0.82);
  hips.add(pelvis);

  // Torso (upper body)
  const torso = new T.Group();
  torso.position.set(0, 0.06, 0);
  hips.add(torso);

  const chest = tagMesh(new T.Mesh(new T.CapsuleGeometry(0.128, 0.24, 5, 12), shirtMat));
  chest.scale.set(1.10, 1.0, 0.74);
  chest.position.y = 0.21;
  torso.add(chest);

  // Subtle department collar & lanyard badge (minimalist corporate default cue)
  const collar = tagMesh(new T.Mesh(new T.CylinderGeometry(0.088, 0.128, 0.065, 12), accentMat));
  collar.scale.set(1.06, 1, 0.82);
  collar.position.y = 0.375;
  torso.add(collar);

  const badge = tagMesh(new T.Mesh(new T.BoxGeometry(0.068, 0.09, 0.016), accentMat));
  badge.position.set(0.045, 0.235, 0.102);
  torso.add(badge);

  // Head + minimalist hair cap
  const headGroup = new T.Group();
  headGroup.position.set(0, 0.43, 0.005);
  torso.add(headGroup);

  const neck = tagMesh(new T.Mesh(new T.CylinderGeometry(0.044, 0.052, 0.075, 10), skinMat));
  neck.position.y = 0.025;
  headGroup.add(neck);

  const head = tagMesh(new T.Mesh(new T.SphereGeometry(0.098, 12, 10), skinMat));
  head.scale.set(0.92, 1.06, 0.96);
  head.position.y = 0.14;
  headGroup.add(head);

  const hair = tagMesh(new T.Mesh(new T.SphereGeometry(0.104, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.62), hairMat));
  hair.scale.set(0.95, 1.04, 1.02);
  hair.position.set(0, 0.15, -0.01);
  headGroup.add(hair);

  // Articulated 2-bone Arms
  const makeArm = (side) => {
    const shoulder = new T.Group();
    shoulder.position.set(side * 0.175, 0.365, 0);
    torso.add(shoulder);
    const upper = tagMesh(new T.Mesh(new T.CapsuleGeometry(0.042, 0.16, 4, 8), shirtMat));
    upper.position.y = -0.105;
    shoulder.add(upper);
    const elbow = new T.Group();
    elbow.position.set(0, -0.23, 0);
    shoulder.add(elbow);
    const lower = tagMesh(new T.Mesh(new T.CapsuleGeometry(0.033, 0.155, 4, 8), skinMat));
    lower.position.y = -0.095;
    const hand = tagMesh(new T.Mesh(new T.SphereGeometry(0.034, 8, 8), skinMat));
    hand.position.y = -0.205;
    elbow.add(lower, hand);
    return { shoulder, elbow };
  };
  const leftArm = makeArm(-1);
  const rightArm = makeArm(1);

  // Articulated 2-bone Legs with dedicated ankle pivot so 2-bone analytical IK keeps planted shoe sole 100% FLAT on stone!
  const makeLeg = (side) => {
    const hip = new T.Group();
    hip.position.set(side * 0.088, -0.04, 0);
    hips.add(hip);
    const thigh = tagMesh(new T.Mesh(new T.CapsuleGeometry(0.056, 0.29, 4, 8), pantsMat));
    thigh.position.y = -0.185;
    hip.add(thigh);
    const knee = new T.Group();
    knee.position.set(0, -0.39, 0);
    hip.add(knee);
    const shin = tagMesh(new T.Mesh(new T.CapsuleGeometry(0.044, 0.275, 4, 8), pantsMat));
    shin.position.y = -0.175;
    const ankle = new T.Group();
    ankle.position.set(0, -0.37, 0);
    const shoe = tagMesh(new T.Mesh(new T.BoxGeometry(0.082, 0.085, 0.185), shoeMat));
    shoe.position.set(0, 0, 0.032);
    ankle.add(shoe);
    knee.add(shin, ankle);
    return { hip, knee, ankle };
  };
  const leftLeg = makeLeg(-1);
  const rightLeg = makeLeg(1);

  root.traverse(o => {
    o.userData.keepInArrivalZone = true;
    o.userData.notLamp = true;
  });

  return { root, hips, torso, headGroup, leftArm, rightArm, leftLeg, rightLeg, stepProgress: 0, walkPhase: 0, idleTime: 0, moveBlend: 1 };
}

/**
 * Analytical 2-Bone Leg IK (Law of Cosines):
 * Places the ankle/sole joint at EXACT local (dz, dyDown) relative to the hip joint so the planted foot
 * stays mathematically bolted at 0.000 m/s world velocity from heel-strike to toe-off (ZERO foot-skating!).
 */
function solveTwoBoneLegIK(leg, dz, dyDown, solePitch = 0) {
  const L1 = 0.39;
  const L2 = 0.37;
  const maxReach = L1 + L2 - 0.006;
  const minReach = Math.abs(L1 - L2) + 0.06;
  let d = Math.hypot(dz, dyDown);
  if (d > maxReach) {
    const scale = maxReach / d;
    dz *= scale;
    dyDown *= scale;
    d = maxReach;
  } else if (d < minReach) {
    d = minReach;
  }
  const beta = Math.atan2(dz, Math.max(0.05, dyDown));
  const cosAlpha = T.MathUtils.clamp((L1 * L1 + d * d - L2 * L2) / (2 * L1 * d), -1, 1);
  const alpha = Math.acos(cosAlpha);
  const cosKnee = T.MathUtils.clamp((d * d - L1 * L1 - L2 * L2) / (2 * L1 * L2), -1, 1);
  const kneeBend = Math.acos(cosKnee); // >= 0 (+X bends shin cleanly BACKWARD!)

  const hipX = -(beta + alpha);
  leg.hip.rotation.x = hipX;
  leg.knee.rotation.x = kneeBend;
  if (leg.ankle) {
    // Counter-rotate ankle so shoe sole stays 100% FLAT on stone during stance + gentle heel/toe roll at lift!
    leg.ankle.rotation.x = -(hipX + kneeBend) + solePitch;
  }
}

/**
 * Rich, non-repeating building-front action presets (real UAL1 mocap clips + procedural fallbacks)
 * with matching box-free floating 2D icon bursts!
 */
const MOCAP_ACTION_LIBRARY = {
  Dance_Loop: {
    clip: 'Dance_Loop',
    action: 'dance',
    loop: true,
    icons: [
      { glyph: '♪', color: '#ff6b35' },
      { glyph: '♫', color: '#f59e0b' },
      { glyph: '♬', color: '#0ea5e9' },
      { glyph: '♪', color: '#ec4899' }
    ]
  },
  Idle_Talking_Loop: {
    clip: 'Idle_Talking_Loop',
    action: 'direct',
    loop: true,
    icons: [
      { glyph: '✦', color: '#f59e0b' },
      { glyph: '★', color: '#ea580c' },
      { glyph: '✓', color: '#10b981' }
    ]
  },
  Interact: {
    clip: 'Interact',
    action: 'wave',
    loop: true,
    icons: [
      { glyph: '✓', color: '#10b981' },
      { glyph: '✦', color: '#0ea5e9' },
      { glyph: '★', color: '#f59e0b' }
    ]
  },
  Fixing_Kneeling: {
    clip: 'Fixing_Kneeling',
    action: 'sonic-tap',
    loop: true,
    icons: [
      { glyph: '</>', color: '#2563eb' },
      { glyph: '⚡', color: '#f59e0b' },
      { glyph: '✓', color: '#10b981' }
    ]
  },
  PickUp_Table: {
    clip: 'PickUp_Table',
    action: 'cheer',
    loop: true,
    icons: [
      { glyph: '✓', color: '#0d9488' },
      { glyph: '★', color: '#f59e0b' },
      { glyph: '✦', color: '#6366f1' }
    ]
  },
  Roll: {
    clip: 'Roll',
    action: 'sonic-tap',
    loop: true,
    icons: [
      { glyph: '⚡', color: '#f59e0b' },
      { glyph: '★', color: '#2563eb' },
      { glyph: '✦', color: '#0ea5e9' }
    ]
  }
};

function pickNextStaffPauseAction(w, bldId = '') {
  const key = `${w.id || ''} ${w.name || ''}`
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase();
  const r = String(w.role || '').toLowerCase();
  const b = String(bldId || '').toLowerCase();
  const isTechBld = /ai|hermes|supabase|oracle|google|telegram|schedule/.test(b);
  const isDocBld  = /documents|drive|bank|reserve/.test(b);

  // 1. Real 13-clip mocap characters (Sonic, An Phan, Trâm Anh) -> rotate real UAL1 clips, NEVER repeat twice in a row!
  const availClips = w.extraActs ? Object.keys(w.extraActs).filter(k => MOCAP_ACTION_LIBRARY[k]) : [];
  if (availClips.length > 0) {
    let pool;
    if (key.includes('chihai') || key.includes('chi hai')) {
      pool = isTechBld
        ? ['Fixing_Kneeling', 'Dance_Loop', 'Interact', 'Idle_Talking_Loop']
        : ['Dance_Loop', 'Idle_Talking_Loop', 'Interact', 'Fixing_Kneeling'];
    } else if (key.includes('director') || key.includes('an phan') || key.includes('anphan')) {
      pool = isDocBld
        ? ['PickUp_Table', 'Idle_Talking_Loop', 'Interact', 'Dance_Loop']
        : ['Idle_Talking_Loop', 'Interact', 'Dance_Loop', 'PickUp_Table', 'Fixing_Kneeling'];
    } else if (key.includes('tramanh') || key.includes('tram anh') || r.includes('pm')) {
      pool = isDocBld
        ? ['PickUp_Table', 'Interact', 'Idle_Talking_Loop', 'Dance_Loop']
        : ['Idle_Talking_Loop', 'PickUp_Table', 'Dance_Loop', 'Interact'];
    } else {
      pool = isTechBld
        ? ['Fixing_Kneeling', 'Interact', 'Idle_Talking_Loop', 'Dance_Loop']
        : isDocBld
          ? ['PickUp_Table', 'Interact', 'Idle_Talking_Loop', 'Dance_Loop']
          : ['Idle_Talking_Loop', 'Dance_Loop', 'Interact', 'PickUp_Table'];
    }
    const valid = pool.filter(c => w.extraActs[c]);
    const nonRepeat = valid.filter(c => c !== w.lastPauseClip);
    const choices = nonRepeat.length ? nonRepeat : valid;
    if (choices.length) {
      w.pauseCycleCount = (w.pauseCycleCount || 0) + 1;
      const picked = choices[Math.floor(Math.random() * choices.length)];
      w.lastPauseClip = picked;
      return MOCAP_ACTION_LIBRARY[picked];
    }
  }

  // 2. Procedural / Chibi characters (Quốc Bảo & Default Staff) -> rotate 4 distinct procedural gestures so nobody repeats!
  const procPool = (key.includes('quocbao') || key.includes('quoc bao'))
    ? [
        { action: 'dance', icons: [{ glyph: '♪', color: '#ff6b35' }, { glyph: '♫', color: '#f59e0b' }, { glyph: '♬', color: '#0ea5e9' }, { glyph: '♪', color: '#ec4899' }] },
        { action: 'cheer', icons: [{ glyph: '♬', color: '#f59e0b' }, { glyph: '★', color: '#ff6b35' }, { glyph: '♪', color: '#10b981' }] },
        { action: 'direct', icons: [{ glyph: '▶', color: '#ea580c' }, { glyph: '♫', color: '#0ea5e9' }, { glyph: '★', color: '#f59e0b' }] }
      ]
    : (key.includes('minhdan') || key.includes('minh dan') || r.includes('marketing'))
      ? [
          { action: 'wave',  icons: [{ glyph: '✦', color: '#f97316' }, { glyph: '♥', color: '#ec4899' }] },
          { action: 'cheer', icons: [{ glyph: '★', color: '#f59e0b' }, { glyph: '♥', color: '#ec4899' }] },
          { action: 'dance', icons: [{ glyph: '♪', color: '#ec4899' }, { glyph: '♫', color: '#f97316' }] },
          { action: 'direct', icons: [{ glyph: '▶', color: '#f97316' }, { glyph: '✦', color: '#0ea5e9' }] }
        ]
      : (key.includes('minhthu') || key.includes('minh thu') || r.includes('finance') || r.includes('ke toan'))
        ? [
            { action: 'direct', icons: [{ glyph: '₫', color: '#0d9488' }, { glyph: '✓', color: '#10b981' }] },
            { action: 'wave',   icons: [{ glyph: '✓', color: '#10b981' }, { glyph: '★', color: '#f59e0b' }] },
            { action: 'cheer',  icons: [{ glyph: '₫', color: '#0d9488' }, { glyph: '✦', color: '#f59e0b' }] }
          ]
        : [
            { action: 'wave',   icons: [{ glyph: '✦', color: '#f59e0b' }, { glyph: '✓', color: '#14b8a6' }] },
            { action: 'cheer',  icons: [{ glyph: '★', color: '#f59e0b' }, { glyph: '✓', color: '#10b981' }] },
            { action: 'direct', icons: [{ glyph: '▶', color: '#0ea5e9' }, { glyph: '✦', color: '#f59e0b' }] },
            { action: 'dance',  icons: [{ glyph: '♪', color: '#ff6b35' }, { glyph: '♫', color: '#14b8a6' }] }
          ];
  const nonRep = procPool.filter(p => p.action !== w.lastPauseClip);
  const picked = (nonRep.length ? nonRep : procPool)[Math.floor(Math.random() * (nonRep.length ? nonRep.length : procPool.length))];
  w.lastPauseClip = picked.action;
  return picked;
}

function resolveStaffPauseAction(id, name, role) {
  return pickNextStaffPauseAction({ id, name, role, extraActs: null, lastPauseClip: null });
}

const _actionIconTexCache = new Map();
function getActionIconTexture(glyph, color, bg) {
  const key = `${glyph}|${color}|${bg}`;
  if (_actionIconTexCache.has(key)) return _actionIconTexCache.get(key);
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, 128, 128);
  // Crisp flat-2D AN PHIM comic badge + bold glyph
  ctx.beginPath();
  ctx.arc(64, 66, 46, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(24, 34, 45, 0.24)';
  ctx.fill();

  ctx.beginPath();
  ctx.arc(64, 60, 46, 0, Math.PI * 2);
  ctx.fillStyle = bg || '#fffdf8';
  ctx.fill();
  ctx.lineWidth = 7;
  ctx.strokeStyle = '#18222d';
  ctx.stroke();

  ctx.font = glyph.length > 1 ? '900 40px "Segoe UI", system-ui, sans-serif' : '900 58px "Segoe UI Symbol", "Segoe UI", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = color || '#f59e0b';
  ctx.fillText(glyph, 64, 63);

  const tex = new T.CanvasTexture(c);
  tex.colorSpace = T.SRGBColorSpace;
  tex.needsUpdate = true;
  _actionIconTexCache.set(key, tex);
  return tex;
}

function updateDefaultStaffPose(rig, dt, actualSpeed, isIdle, yawErr = 0, yawRate = 0, specialAction = null, actionTime = 0, actionDuration = 3.6) {
  if (!rig) return;
  const turningInPlace = actualSpeed < 0.14 && Math.abs(yawRate) > 0.35;
  const speedBlend = T.MathUtils.clamp((actualSpeed - 0.05) / 0.35, 0, 1);
  const targetBlend = isIdle ? (turningInPlace ? 0.32 : 0) : Math.max(speedBlend, turningInPlace ? 0.34 : 0);
  rig.moveBlend += (targetBlend - rig.moveBlend) * (1 - Math.exp(-11.0 * dt));
  const mb = rig.moveBlend;
  rig.idleTime += dt;

  // Exact Ground-Locked Stride Cycle:
  // Step length S = 0.66m (2-step full cycle = 1.32m).
  // During stance half (u in [0, 0.5]), planted foot moves linearly from +S/2 to -S/2 in hip-local space:
  //   v_foot_local = -S / (0.5 * (2*S / actualSpeed)) = -actualSpeed  ==>  v_foot_world === 0.000 m/s!
  // Faster walking AUTOMATICALLY increases step cadence 1:1 with ZERO foot-skating!
  const STEP_LEN = 0.66;
  const FULL_CYCLE_DIST = STEP_LEN * 2.0; // 1.32m per full 2-step cycle
  if (actualSpeed > 0.025) {
    rig.stepProgress = (rig.stepProgress + (actualSpeed * dt) / FULL_CYCLE_DIST) % 1.0;
  } else if (turningInPlace) {
    rig.stepProgress = (rig.stepProgress + Math.abs(yawRate) * dt * 0.34) % 1.0;
  } else if (mb < 0.05) {
    // Gently settle to neutral mid-stance (u = 0.25 or 0.75) when standing still
    const targetNeutral = rig.stepProgress < 0.5 ? 0.25 : 0.75;
    rig.stepProgress += (targetNeutral - rig.stepProgress) * (1 - Math.exp(-7.0 * dt));
  }

  const uL = rig.stepProgress;
  const uR = (rig.stepProgress + 0.5) % 1.0;
  const phase = uL * Math.PI * 2;
  const breathe = Math.sin(rig.idleTime * 2.0);

  // Double-bounce pelvis height (hip joint is at hips.y - 0.04; L1+L2 = 0.76m reach -> NEVER clamps at wide stride!):
  // Highest at mid-stance (0.790m -> hipJoint 0.750m), dipping cleanly ~4.8cm at wide double-support (0.742m -> hipJoint 0.702m)!
  const midStancePeak = Math.abs(Math.sin(phase)); // 0 at u=0/0.5 (wide stride), 1 at u=0.25/0.75 (upright passing)
  const hipsY = 0.790 - (1 - midStancePeak) * 0.048 * mb + (1 - mb) * breathe * 0.006;
  const hipJointY = hipsY - 0.04;
  const ankleGroundY = 0.0425; // half of 0.085m shoe height so sole rests flush on y = 0!

  // AAA Anticipatory Gaze & Inward Curve Banking (RDR2 / Uncharted / TLOU body language):
  const targetHeadYaw = isIdle && !turningInPlace
    ? Math.sin(rig.idleTime * 0.85) * 0.14
    : T.MathUtils.clamp(yawErr * 0.52 + yawRate * 0.10, -0.44, 0.44);
  rig.smoothHeadYaw = (rig.smoothHeadYaw ?? 0) + (targetHeadYaw - (rig.smoothHeadYaw ?? 0)) * (1 - Math.exp(-9.0 * dt));
  const targetBank = T.MathUtils.clamp(-yawRate * actualSpeed * 0.032, -0.06, 0.06);
  rig.smoothBank = (rig.smoothBank ?? 0) + (targetBank - (rig.smoothBank ?? 0)) * (1 - Math.exp(-8.0 * dt));

  const strideWave = Math.cos(phase); // +1 when Left foot at front (+S/2), -1 when Left foot at back (-S/2)
  const pelvisYaw = mb * (-strideWave * 0.055);
  rig.hips.position.y = hipsY;
  rig.hips.rotation.y = pelvisYaw;
  rig.hips.rotation.z = mb * (Math.sin(phase) * 0.022) + rig.smoothBank;
  rig.torso.rotation.y = mb * (strideWave * 0.105) + rig.smoothHeadYaw * 0.28;
  rig.torso.rotation.x = mb * (0.048 + Math.min(actualSpeed, 1.8) * 0.015) + (1 - mb) * (0.012 + breathe * 0.012);
  rig.headGroup.rotation.y = rig.smoothHeadYaw * 0.72;
  rig.headGroup.rotation.x = (1 - mb) * Math.sin(rig.idleTime * 1.35) * 0.04;

  // Evaluate exact foot target (z, y, pitch) for each leg:
  // Compensate exact hip-socket Z shift caused by pelvisYaw (-side * 0.088 * sin(pelvisYaw)) so planted world Z = CONSTANT!
  const effStep = turningInPlace ? STEP_LEN * 0.14 : STEP_LEN * mb;
  const evalFoot = (u, side) => {
    const hipSocketZ = -side * 0.088 * Math.sin(pelvisYaw);
    if (u <= 0.5) {
      const t = u * 2.0; // 0 (heel strike) -> 1 (toe off)
      const dz = (0.5 - t) * effStep - hipSocketZ;
      const liftY = 0.0; // 100% bolted to the stone floor!
      const pitch = t < 0.12 ? -(1 - t / 0.12) * 0.14 * mb
        : t > 0.86 ? ((t - 0.86) / 0.14) * 0.20 * mb : 0;
      return { dz, dyDown: hipJointY - (ankleGroundY + liftY), pitch };
    } else {
      const t = (u - 0.5) * 2.0; // 0 (lift off back) -> 1 (land front)
      const st = t * t * (3 - 2 * t);
      const dz = (-0.5 + st) * effStep - hipSocketZ;
      const liftY = Math.pow(Math.sin(Math.PI * t), 0.85) * (turningInPlace ? 0.065 : 0.135) * mb;
      const pitch = Math.sin(Math.PI * t) * 0.22 * mb;
      return { dz, dyDown: hipJointY - (ankleGroundY + liftY), pitch };
    }
  };

  const fL = evalFoot(uL, -1);
  const fR = evalFoot(uR,  1);
  solveTwoBoneLegIK(rig.leftLeg, fL.dz, fL.dyDown, fL.pitch);
  solveTwoBoneLegIK(rig.rightLeg, fR.dz, fR.dyDown, fR.pitch);

  // Natural counter-swinging arms (+ cheerful building-front greeting wave during 3-4s pause!)
  const armAmp = 0.46 * mb;
  let actEnv = 0;
  if (specialAction && mb < 0.25 && actionDuration > 0.4) {
    const fIn = T.MathUtils.smoothstep(actionTime, 0, 0.28);
    const fOut = 1.0 - T.MathUtils.smoothstep(actionTime, Math.max(0.3, actionDuration - 0.35), actionDuration);
    actEnv = fIn * fOut * (1.0 - mb);
  }
  if (actEnv > 0.01) {
    const wave = Math.sin(actionTime * 9.5);
    const bob = Math.abs(Math.sin(actionTime * 5.2));
    rig.hips.position.y += bob * 0.032 * actEnv;
    rig.torso.rotation.z = Math.sin(actionTime * 4.5) * 0.08 * actEnv;
    rig.headGroup.rotation.z = -Math.sin(actionTime * 4.5) * 0.10 * actEnv;
    rig.headGroup.rotation.x += Math.sin(actionTime * 6.5) * 0.08 * actEnv;
    rig.leftArm.shoulder.rotation.x  =  strideWave * armAmp - 0.22 * actEnv;
    rig.rightArm.shoulder.rotation.x = -strideWave * armAmp - 2.35 * actEnv;
    rig.leftArm.shoulder.rotation.z  =  0.06 + 0.12 * actEnv;
    rig.rightArm.shoulder.rotation.z = -0.06 - (0.38 + wave * 0.30) * actEnv;
    rig.leftArm.elbow.rotation.x  = -0.14 - Math.max(0, -strideWave) * 0.36 * mb - 0.35 * actEnv;
    rig.rightArm.elbow.rotation.x = -0.14 - Math.max(0,  strideWave) * 0.36 * mb - (0.55 + wave * 0.22) * actEnv;
  } else {
    rig.torso.rotation.z = 0;
    rig.headGroup.rotation.z = 0;
    rig.leftArm.shoulder.rotation.x  =  strideWave * armAmp;
    rig.rightArm.shoulder.rotation.x = -strideWave * armAmp;
    rig.leftArm.shoulder.rotation.z  =  0.06;
    rig.rightArm.shoulder.rotation.z = -0.06;
    rig.leftArm.elbow.rotation.x  = -0.14 - Math.max(0, -strideWave) * 0.36 * mb;
    rig.rightArm.elbow.rotation.x = -0.14 - Math.max(0,  strideWave) * 0.36 * mb;
  }
}

/**
 * Builds an undirected weighted pedestrian graph from the LIVE rendered Campus paved walkways
 * (`roads.paths` class === 1, sampling each CatmullRomCurve3 centerline every ~1.0m!) and `door:bld:*` connectors.
 * Guarantees 100% paved-stone fidelity (ZERO chord-cutting across grass on curves or corners!).
 */
function buildCampusWalkwayGraph(L, roads) {
  const rawPolys = [];
  const walkPaths = Array.isArray(roads?.paths)
    ? roads.paths.filter(p => p && p.class === 1 && !p.hidden)
    : [];

  const sampleCurvePts = (curve, fallbackPts) => {
    if (curve && typeof curve.getLength === 'function' && typeof curve.getPointAt === 'function') {
      const len = curve.getLength();
      if (len > 0.05) {
        const steps = Math.max(2, Math.ceil(len / 1.0));
        const out = [];
        for (let i = 0; i <= steps; i++) {
          const v = curve.getPointAt(i / steps);
          out.push([Number(v.x), Number(v.z)]);
        }
        return out;
      }
    }
    if (Array.isArray(fallbackPts) && fallbackPts.length >= 2) {
      const pts = fallbackPts.map(pt => Array.isArray(pt) ? [Number(pt[0]), Number(pt[1])] : [Number(pt.x), Number(pt.z)]);
      if (pts.length >= 3) {
        const cr = new T.CatmullRomCurve3(pts.map(p => new T.Vector3(p[0], 0, p[1])), false, 'centripetal');
        return sampleCurvePts(cr, null);
      }
      return pts;
    }
    return null;
  };

  if (walkPaths.length) {
    for (const p of walkPaths) {
      const pts = sampleCurvePts(p.curve, p.points);
      if (pts && pts.length >= 2) rawPolys.push({ id: p.id || '', isDoor: String(p.id || '').startsWith('door:'), width: p.width || 2.0, pts });
    }
  } else {
    for (const [id, pts] of L?.roadPlan?.walks || []) {
      const sampled = sampleCurvePts(null, pts);
      if (sampled && sampled.length >= 2) rawPolys.push({ id, isDoor: false, width: 2.0, pts: sampled });
    }
    for (const dc of L?.doorConnectors || []) {
      const sampled = sampleCurvePts(null, dc.points);
      if (sampled && sampled.length >= 2) rawPolys.push({ id: dc.id, isDoor: true, width: 2.0, pts: sampled });
    }
  }

  const projSeg = (p, a, b) => {
    const dx = b[0] - a[0], dz = b[1] - a[1];
    const l2 = dx * dx + dz * dz;
    if (l2 < 1e-6) return { t: 0, d: Math.hypot(p[0] - a[0], p[1] - a[1]), q: a };
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / l2));
    const qx = a[0] + t * dx, qz = a[1] + t * dz;
    return { t, d: Math.hypot(p[0] - qx, p[1] - qz), q: [qx, qz] };
  };

  // Build graph nodes & edges strictly along sampled stone centerlines (tight 0.65m clustering -> ZERO grass shortcuts!)
  const nodes = [];
  const nodeIsWalk = []; // true if node belongs to a main walkway (not isolated door tip)
  const adj = [];
  const getNode = (pt, isMainWalk = false, mergeRadius = 0.65) => {
    let best = -1, bestD = mergeRadius;
    for (let i = 0; i < nodes.length; i++) {
      const d = Math.hypot(nodes[i][0] - pt[0], nodes[i][1] - pt[1]);
      if (d < bestD) { bestD = d; best = i; }
    }
    if (best >= 0) {
      if (isMainWalk) nodeIsWalk[best] = true;
      return best;
    }
    nodes.push([pt[0], pt[1]]);
    nodeIsWalk.push(isMainWalk);
    adj.push([]);
    return nodes.length - 1;
  };
  const addEdge = (u, v) => {
    if (u === v) return;
    const w = Math.hypot(nodes[u][0] - nodes[v][0], nodes[u][1] - nodes[v][1]);
    if (w < 1e-4) return;
    if (!adj[u].some(e => e.to === v)) adj[u].push({ to: v, w });
    if (!adj[v].some(e => e.to === u)) adj[v].push({ to: u, w });
  };

  // 1. Add all main walkway polylines first (exact Catmull-Rom centerline samples)
  const mainPolys = rawPolys.filter(p => !p.isDoor);
  const doorPolys = rawPolys.filter(p => p.isDoor);

  const mainNodeChains = [];
  for (const poly of mainPolys) {
    const chain = [];
    for (const pt of poly.pts) chain.push(getNode(pt, true, 0.62));
    for (let i = 0; i < chain.length - 1; i++) addEdge(chain[i], chain[i + 1]);
    mainNodeChains.push({ id: poly.id, chain });
  }

  // 2. Stitch main walkway T-junctions & crossings (within 1.05m -> exact stone intersection, NEVER grass!)
  for (let a = 0; a < mainNodeChains.length; a++) {
    for (let b = a + 1; b < mainNodeChains.length; b++) {
      const ca = mainNodeChains[a].chain;
      const cb = mainNodeChains[b].chain;
      for (const u of ca) {
        let bestV = -1, bestD = 1.15;
        for (const v of cb) {
          if (u === v) { bestV = -1; break; }
          const d = Math.hypot(nodes[u][0] - nodes[v][0], nodes[u][1] - nodes[v][1]);
          if (d < bestD) { bestD = d; bestV = v; }
        }
        if (bestV >= 0) addEdge(u, bestV);
      }
    }
  }

  // 3. Add building door connectors ONLY when physically touching the main stone walkway (<= 0.90m -> ZERO grass bridges!).
  //    If a building's door has a grass gap (e.g. shortened walk in masterplan.json), dock strictly on the nearest reachable stone walkway node!
  const bldPosById = new Map();
  for (const b of L?.buildings || []) {
    if (b?.id && Array.isArray(b.position)) bldPosById.set(b.id, [Number(b.position[0]), Number(b.position[2])]);
  }
  const doorByBld = new Map();
  const findNearestMainWalkNode = (pt) => {
    let best = -1, bestD = Infinity;
    for (let i = 0; i < nodes.length; i++) {
      if (!nodeIsWalk[i]) continue;
      const d = Math.hypot(nodes[i][0] - pt[0], nodes[i][1] - pt[1]);
      if (d < bestD) { bestD = d; best = i; }
    }
    return { nodeId: best, dist: bestD };
  };

  for (const poly of doorPolys) {
    const bldId = poly.id.slice(5);
    const doorPt = poly.pts[0];
    const outerPt = poly.pts[poly.pts.length - 1];
    const faceXZ = bldPosById.get(bldId) || doorPt;

    const nearOuter = findNearestMainWalkNode(outerPt);
    const nearInner = findNearestMainWalkNode(doorPt);
    const nearBest = nearOuter.dist <= nearInner.dist ? { ...nearOuter, endIdx: poly.pts.length - 1 } : { ...nearInner, endIdx: 0 };

    if (nearBest.nodeId >= 0 && nearBest.dist <= 0.90) {
      // Continuous stone apron -> walk right up to the paved doorway!
      const chain = [];
      for (const pt of poly.pts) chain.push(getNode(pt, false, 0.45));
      for (let i = 0; i < chain.length - 1; i++) addEdge(chain[i], chain[i + 1]);
      addEdge(chain[nearBest.endIdx], nearBest.nodeId);
      doorByBld.set(bldId, { nodeId: chain[0], doorPt, faceXZ });
    } else if (nearBest.nodeId >= 0) {
      // Grass gap exists -> NEVER step onto grass! Stop strictly on the nearest paved stone walkway node facing the building!
      doorByBld.set(bldId, { nodeId: nearBest.nodeId, doorPt: nodes[nearBest.nodeId], faceXZ });
    }
  }

  // Fallback door registration from L.buildings.doorXZ if any building lacked a door:* polyline
  for (const b of L?.buildings || []) {
    if (!b?.id || doorByBld.has(b.id) || !Array.isArray(b.doorXZ)) continue;
    const dp = [Number(b.doorXZ[0]), Number(b.doorXZ[1])];
    const near = findNearestMainWalkNode(dp);
    if (near.nodeId >= 0) {
      doorByBld.set(b.id, { nodeId: near.nodeId, doorPt: nodes[near.nodeId], faceXZ: bldPosById.get(b.id) || dp });
    }
  }

  const resolveDoor = (bldId) => {
    const mapped = BUILDING_DOOR_ALIAS[bldId] || bldId;
    return doorByBld.get(mapped) || doorByBld.get('bld:facility:hq') || null;
  };

  // Dijkstra shortest path strictly along paved stone walkway centerlines (ZERO grass cutting!)
  const pathCache = new Map();
  function shortestLegFromNode(start, fromBldId, toBldId) {
    const toDoor = resolveDoor(toBldId);
    if (start < 0 || !toDoor || !nodes.length) return null;

    const goal = toDoor.nodeId;
    const n = nodes.length;
    const dist = new Float64Array(n).fill(Infinity);
    const prev = new Int32Array(n).fill(-1);
    const used = new Uint8Array(n);
    dist[start] = 0;

    for (let iter = 0; iter < n; iter++) {
      let u = -1, best = Infinity;
      for (let i = 0; i < n; i++) {
        if (!used[i] && dist[i] < best) { best = dist[i]; u = i; }
      }
      if (u < 0 || u === goal) break;
      used[u] = 1;
      for (const e of adj[u]) {
        const nd = dist[u] + e.w;
        if (nd < dist[e.to]) { dist[e.to] = nd; prev[e.to] = u; }
      }
    }

    if (!Number.isFinite(dist[goal])) return null;
    const raw = [];
    for (let cur = goal; cur !== -1; cur = prev[cur]) raw.push(nodes[cur]);
    raw.reverse();
    if (raw.length < 2) return null;

    // Natural human anticipatory corner arcs (radius up to 1.05m -> stays 100% INSIDE the 2.0m paved stone
    // junction while eliminating sharp 90° vertices so nobody ever walks nose-first into a corner before turning!)
    // Strictly preserve sharp entry/exit framing at the HQ Grand Stair mouth (|x| <= 3.8, z in [9.2..14.8])
    // so arcs NEVER cut diagonally across the grass corner into the outer side of the stair cheek walls!
    let pts = raw;
    for (let pass = 0; pass < 2; pass++) {
      const nextPts = [pts[0]];
      const maxR = pass === 0 ? 1.05 : 0.45;
      for (let i = 1; i < pts.length - 1; i++) {
        const p0 = pts[i - 1], p1 = pts[i], p2 = pts[i + 1];
        const nearStairMouth = Math.abs(p1[0]) <= 3.8 && p1[1] >= 9.0 && p1[1] <= 15.2;
        const d1 = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
        const d2 = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
        if (d1 < 0.12 || d2 < 0.12) { nextPts.push(p1); continue; }
        const dot = ((p1[0] - p0[0]) * (p2[0] - p1[0]) + (p1[1] - p0[1]) * (p2[1] - p1[1])) / (d1 * d2);
        const capR = nearStairMouth ? Math.min(maxR, 0.36) : maxR;
        const r = dot < 0.90 ? Math.min(capR, d1 * 0.42, d2 * 0.42) : 0;
        if (r < 0.08) { nextPts.push(p1); continue; }
        const a = [p1[0] - (p1[0] - p0[0]) * (r / d1), p1[1] - (p1[1] - p0[1]) * (r / d1)];
        const b = [p1[0] + (p2[0] - p1[0]) * (r / d2), p1[1] + (p2[1] - p1[1]) * (r / d2)];
        const subSteps = pass === 0 ? 4 : 2;
        for (let k = 0; k <= subSteps; k++) {
          const u = k / subSteps;
          const om = 1 - u;
          nextPts.push([
            om * om * a[0] + 2 * om * u * p1[0] + u * u * b[0],
            om * om * a[1] + 2 * om * u * p1[1] + u * u * b[1]
          ]);
        }
      }
      nextPts.push(pts[pts.length - 1]);
      // Deduplicate near-coincident vertices
      const clean = [nextPts[0]];
      for (let i = 1; i < nextPts.length; i++) {
        if (Math.hypot(nextPts[i][0] - clean[clean.length - 1][0], nextPts[i][1] - clean[clean.length - 1][1]) > 0.08) {
          clean.push(nextPts[i]);
        }
      }
      pts = clean;
    }

    const legCum = [0];
    for (let i = 1; i < pts.length; i++) {
      legCum.push(legCum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    }
    const legLen = legCum[legCum.length - 1] || 1;
    // Smooth wide-window vertex tangents (averages ±2 vertices so tangents flow cleanly around arcs)
    const vTan = pts.map((_, i) => {
      const pPrev = pts[Math.max(0, i - 2)];
      const pNext = pts[Math.min(pts.length - 1, i + 2)];
      const dx = pNext[0] - pPrev[0], dz = pNext[1] - pPrev[1];
      const m = Math.hypot(dx, dz) || 1;
      return [dx / m, dz / m];
    });
    const faceDx = toDoor.faceXZ[0] - pts[pts.length - 1][0];
    const faceDz = toDoor.faceXZ[1] - pts[pts.length - 1][1];
    const doorYaw = Math.hypot(faceDx, faceDz) > 0.15 ? Math.atan2(faceDx, faceDz) : null;

    return {
      pts,
      cum: legCum,
      len: legLen,
      fromBldId,
      toBldId,
      doorYaw,
      sample(distAlong, outPos, outFwd) {
        const s = Math.max(0, Math.min(legLen, distAlong));
        let lo = 0, hi = pts.length - 1;
        while (lo + 1 < hi) {
          const mid = (lo + hi) >> 1;
          if (legCum[mid] <= s) lo = mid; else hi = mid;
        }
        const seg = (legCum[hi] - legCum[lo]) || 1;
        const f = Math.max(0, Math.min(1, (s - legCum[lo]) / seg));
        outPos.set(
          pts[lo][0] + (pts[hi][0] - pts[lo][0]) * f,
          0,
          pts[lo][1] + (pts[hi][1] - pts[lo][1]) * f
        );
        const tx = vTan[lo][0] + (vTan[hi][0] - vTan[lo][0]) * f;
        const tz = vTan[lo][1] + (vTan[hi][1] - vTan[lo][1]) * f;
        const m = Math.hypot(tx, tz) || 1;
        outFwd.set(tx / m, 0, tz / m);
      },
      // Windowed closest-point projection onto the stone centerline -> monotonic path progress + exact signed lateral offset!
      project(x, z, hintS, outRes) {
        const minS = Math.max(0, hintS - 1.2);
        const maxS = Math.min(legLen, hintS + 4.2);
        let bestD2 = Infinity;
        let bestS = hintS;
        let bestCx = pts[0][0], bestCz = pts[0][1];
        let bestTx = vTan[0][0], bestTz = vTan[0][1];
        for (let i = 0; i < pts.length - 1; i++) {
          if (legCum[i + 1] < minS) continue;
          if (legCum[i] > maxS) break;
          const ax = pts[i][0], az = pts[i][1];
          const bx = pts[i + 1][0], bz = pts[i + 1][1];
          const dx = bx - ax, dz = bz - az;
          const l2 = dx * dx + dz * dz;
          const t = l2 > 1e-6 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2)) : 0;
          const qx = ax + t * dx, qz = az + t * dz;
          const d2 = (x - qx) * (x - qx) + (z - qz) * (z - qz);
          if (d2 < bestD2) {
            bestD2 = d2;
            bestS = legCum[i] + t * (legCum[i + 1] - legCum[i]);
            bestCx = qx; bestCz = qz;
            const segLen = Math.sqrt(l2) || 1;
            bestTx = dx / segLen; bestTz = dz / segLen;
          }
        }
        // Signed lateral offset along path right vector (-tz, +tx)
        const rx = -bestTz, rz = bestTx;
        outRes.s = bestS;
        outRes.cx = bestCx;
        outRes.cz = bestCz;
        outRes.tx = bestTx;
        outRes.tz = bestTz;
        outRes.lat = (x - bestCx) * rx + (z - bestCz) * rz;
        return outRes;
      }
    };
  }

  function shortestLeg(fromBldId, toBldId) {
    const key = `${fromBldId}->${toBldId}`;
    if (pathCache.has(key)) return pathCache.get(key);
    const fromDoor = resolveDoor(fromBldId);
    if (!fromDoor) return null;
    const leg = shortestLegFromNode(fromDoor.nodeId, fromBldId, toBldId);
    if (leg) pathCache.set(key, leg);
    return leg;
  }

  function shortestLegFromPoint(x, z, toBldId) {
    const near = findNearestMainWalkNode([x, z]);
    if (near.nodeId < 0) return null;
    return shortestLegFromNode(near.nodeId, 'reroute', toBldId);
  }

  return { nodes, doorByBld, shortestLeg, shortestLegFromPoint };
}

function buildCampusWalkers(terrain, L, roads) {
  const group = new T.Group();
  group.name = 'campus-strolling-staff';
  group.userData.keepInArrivalZone = true;
  group.userData.notLamp = true;

  const groundY = (x, z) => (terrain?.height ? terrain.height(x, z) : 0) + 0.04;
  let walkGraph = buildCampusWalkwayGraph(L, roads);

  const shadowTex = makeCarShadowTexture();
  const shadowMat = shadowTex ? new T.MeshBasicNodeMaterial({
    map: shadowTex, transparent: true, opacity: 0.72, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3
  }) : null;
  if (shadowMat) shadowMat.userData = { notLamp: true, noDedup: true };
  const shadowGeo = new T.PlaneGeometry(0.92, 0.92);

  const walkers = [];
  const walkersById = new Map();
  const claimedBespokeUrls = new Set(); // Guarantees ZERO bespoke character model is ever duplicated!
  let hiddenAgentId = null;

  // Physical architectural obstacles on HQ Forecourt & Grand Stairs (exact 1:1 coordinates from ecosystem-design.js!):
  // Guarantees ZERO walker EVER clips through stair cheek walls, newel pillars, benches, or plaza lamps!
  const hqStairDef = terrain?.stairDefs?.find(s => s.id === 'HQ arrival stair') || null;
  const stairCross = hqStairDef?.cross ?? 0;
  const stairHalfClear = Math.max(1.5, ((hqStairDef?.width ?? 5.0) * 0.5) - 0.65); // 5.0m stair -> ±1.85m inner clear (pillars at ±2.71m!)
  const stairCheekX = ((hqStairDef?.width ?? 5.0) * 0.5) + 0.21; // exact 2.71m cheek wall & newel pier center
  const stairZTop = (hqStairDef?.start ?? 10.0) - 0.10;
  const stairZBot = (hqStairDef?.end ?? 13.5) + 0.08;

  const SOLID_CAPSULES = [
    // Left & Right HQ Grand Stair cheek walls + top/bottom stone lantern piers (width 0.58m + 0.42m body margin = 0.72m radius!)
    { ax: stairCross - stairCheekX, az: stairZTop, bx: stairCross - stairCheekX, bz: stairZBot, r: 0.76 },
    { ax: stairCross + stairCheekX, az: stairZTop, bx: stairCross + stairCheekX, bz: stairZBot, r: 0.76 },
    // Symmetric HQ Plaza benches ([-5.15, 8.45], [+5.15, 8.45])
    { ax: -5.15 - 0.55, az: 8.45, bx: -5.15 + 0.55, bz: 8.45, r: 0.88 },
    { ax:  5.15 - 0.55, az: 8.45, bx:  5.15 + 0.55, bz: 8.45, r: 0.88 },
    // Symmetric HQ Plaza outer corner park lamps ([-8.65, 8.95], [+8.65, 8.95])
    { ax: -8.65, az: 8.95, bx: -8.65, bz: 8.95, r: 0.68 },
    { ax:  8.65, az: 8.95, bx:  8.65, bz: 8.95, r: 0.68 }
  ];

  const pushOutOfSolidObstacles = (x, z, extraPad = 0) => {
    let px = x, pz = z;
    for (let pass = 0; pass < 2; pass++) {
      for (const c of SOLID_CAPSULES) {
        const rad = c.r + extraPad;
        const dx = c.bx - c.ax, dz = c.bz - c.az;
        const l2 = dx * dx + dz * dz;
        const t = l2 > 1e-6 ? T.MathUtils.clamp(((px - c.ax) * dx + (pz - c.az) * dz) / l2, 0, 1) : 0;
        const qx = c.ax + t * dx, qz = c.az + t * dz;
        const ox = px - qx, oz = pz - qz;
        const d = Math.hypot(ox, oz);
        if (d < rad) {
          // If inside stair pillar, always push cleanly inward toward the center of the open stairs!
          if (d < 1e-4) {
            px += (qx >= stairCross ? -1 : 1) * rad;
          } else {
            const push = (rad - d) + 0.02;
            px += (ox / d) * push;
            pz += (oz / d) * push;
          }
        }
      }
    }
    return [px, pz];
  };

  // Line-of-sight segment check against SOLID_CAPSULES: detects if a Pure-Pursuit lookahead ray cuts through
  // a stair cheek wall, bench, or lamp so the walker stays strictly on the paved stone mouth instead of cutting grass!
  const segmentBlockedBySolid = (ax, az, bx, bz, extraPad = 0.08) => {
    const steps = 6;
    for (let k = 1; k <= steps; k++) {
      const u = k / steps;
      const px = ax + (bx - ax) * u;
      const pz = az + (bz - az) * u;
      for (const c of SOLID_CAPSULES) {
        const rad = c.r + extraPad;
        const dx = c.bx - c.ax, dz = c.bz - c.az;
        const l2 = dx * dx + dz * dz;
        const t = l2 > 1e-6 ? T.MathUtils.clamp(((px - c.ax) * dx + (pz - c.az) * dz) / l2, 0, 1) : 0;
        const qx = c.ax + t * dx, qz = c.az + t * dz;
        if ((px - qx) * (px - qx) + (pz - qz) * (pz - qz) < rad * rad) return true;
      }
    }
    return false;
  };

  // Smooth C1 continuous usable stone half-width (ZERO step-function jumps that cause sudden sideways jerks!):
  const smooth01 = t => { const c = T.MathUtils.clamp(t, 0, 1); return c * c * (3 - 2 * c); };
  const localStoneHalfWidth = (x, z) => {
    // HQ Stone Plaza (x in [-7.8..7.8], z in [1.4..8.4]) -> smoothly opens up to 2.1m!
    const plazaX = 1.0 - smooth01((Math.abs(x) - 5.2) / 3.0);
    const plazaZ = smooth01((z - 1.0) / 1.4) * (1.0 - smooth01((z - 7.8) / 1.8));
    const plazaW = plazaX * plazaZ;

    // HQ Grand Stairs corridor (x near 0, z in [8.8..14.4]) -> strictly inside ±1.75m clear of the ±2.71m cheek pillars!
    const stairX = 1.0 - smooth01((Math.abs(x - stairCross) - 1.6) / 1.6);
    const stairZ = smooth01((z - 8.4) / 1.4) * (1.0 - smooth01((z - 13.8) / 1.4));
    const stairW = stairX * stairZ;

    // Central Commons south of stairs (|x| < 6.5, z in [13.8..15.8]) -> smooth 1.15m
    const commX = 1.0 - smooth01((Math.abs(x) - 5.0) / 2.2);
    const commZ = smooth01((z - 13.6) / 0.8) * (1.0 - smooth01((z - 15.6) / 1.0));
    const commW = commX * commZ;

    // Combine smoothly (never jumps discontinuously!)
    let hw = 0.74;
    hw = Math.max(hw, T.MathUtils.lerp(0.74, 2.05, plazaW));
    hw = Math.max(hw, T.MathUtils.lerp(0.74, Math.min(stairHalfClear, 1.72), stairW));
    hw = Math.max(hw, T.MathUtils.lerp(0.74, 1.12, commW));
    // Hard safety cap inside the stair cheek-wall zone so nobody ever reaches ±2.3m near the pillars!
    if (z >= 9.0 && z <= 14.1 && Math.abs(x - stairCross) <= 3.6) {
      hw = Math.min(hw, 1.72);
    }
    return hw;
  };

  // Natural right-hand sidewalk lane preference (like real pedestrians & Cities: Skylines II / GTA V):
  // Walkers heading opposite directions AUTOMATICALLY cruise on opposite halves of every 2.0m stone walkway
  // (~0.90-1.15m apart) with ZERO swerving, ZERO jitter, and ZERO head-on collisions!
  const NATURAL_LANE_FRACS = [0.46, 0.56, 0.42, 0.52, 0.48, 0.58];

  function buildStopsForAgent(agent) {
    const key = String(agent?.id || '').toLowerCase();
    if (ROLE_WORKFLOW_PRESETS[key]?.stops?.length >= 2) {
      return ROLE_WORKFLOW_PRESETS[key].stops;
    }
    const homeIds = (Array.isArray(agent?.buildingIds) && agent.buildingIds.length ? agent.buildingIds : [agent?.buildingId])
      .filter(Boolean)
      .map(id => BUILDING_DOOR_ALIAS[id] || id);
    const seq = [];
    for (const bld of homeIds) {
      if (!seq.some(s => s.bld === bld)) seq.push({ bld, action: agent?.task || 'xử lý công việc chuyên môn' });
    }
    if (!seq.some(s => s.bld === 'bld:facility:hq')) {
      seq.push({ bld: 'bld:facility:hq', action: 'báo cáo tiến độ tại HQ' });
    }
    if (seq.length < 2) {
      seq.push({ bld: 'bld:facility:drive', action: 'đồng bộ tài liệu Kho Drive' });
    }
    return seq;
  }

  function buildLegsFromStops(stops) {
    const legs = [];
    for (let i = 0; i < stops.length; i++) {
      const a = stops[i];
      const b = stops[(i + 1) % stops.length];
      const leg = walkGraph.shortestLeg(a.bld, b.bld);
      if (leg) legs.push({ leg, fromStop: a, toStop: b });
    }
    return legs;
  }

  function addWalker(agent, idx) {
    const id = String(agent.id || `staff_${idx}`).toLowerCase();
    if (walkersById.has(id)) {
      const existing = walkersById.get(id);
      if (agent.name) existing.name = agent.name;
      if (agent.role) existing.role = agent.role;
      if (agent.task) existing.liveTask = agent.task;
      if (agent.status) existing.status = agent.status;
      return existing;
    }

    const preset = ROLE_WORKFLOW_PRESETS[id] || null;
    const stops = buildStopsForAgent(agent);
    const legs = buildLegsFromStops(stops);
    if (!legs.length) return null;

    // Enforce unique bespoke GLB ownership: only 1 staff per custom model; everyone else gets Default Staff Model!
    let bespokeUrl = resolveBespokeStaffModelUrl(agent);
    if (bespokeUrl && claimedBespokeUrls.has(bespokeUrl)) {
      bespokeUrl = null;
    }
    if (bespokeUrl) claimedBespokeUrls.add(bespokeUrl);

    const accent = preset?.accent ?? DEFAULT_STAFF_ACCENTS[idx % DEFAULT_STAFF_ACCENTS.length];
    const root = new T.Group();
    root.name = `campus-walker-${id}`;
    root.userData.keepInArrivalZone = true;
    root.userData.notLamp = true;
    root.userData.agentId = id;

    if (shadowMat) {
      const sh = new T.Mesh(shadowGeo, shadowMat);
      sh.rotation.x = -Math.PI / 2;
      sh.position.y = 0.006;
      sh.renderOrder = 3;
      sh.userData.keepInArrivalZone = true;
      sh.userData.notLamp = true;
      root.add(sh);
      root.userData.shadow = sh;
    }
    group.add(root);

    // Spread agents across different legs & initial progress so the campus immediately looks alive along the network!
    const startLegIdx = idx % legs.length;
    const startLeg = legs[startLegIdx].leg;
    const startS = ((idx * 0.37 + 0.15) % 0.85) * startLeg.len;

    const preferredLaneFrac = NATURAL_LANE_FRACS[idx % NATURAL_LANE_FRACS.length];

    const isQuocBao = !!(bespokeUrl && /quoc_bao_robot/i.test(bespokeUrl));
    const isSonic = !!(bespokeUrl && /chi_hai_sonic/i.test(bespokeUrl));
    const pauseActionCfg = resolveStaffPauseAction(id, agent.name || preset?.name, agent.role || preset?.role);
    // Start hero staff (Quốc Bảo / Chí Hải) ~3.5m before their first doorway so Sếp sees their walk + 3.5-4s building action right away!
    const effStartS = (isQuocBao || isSonic)
      ? Math.max(0.2, startLeg.len - 3.6)
      : startS;

    const w = {
      id,
      name: agent.name || preset?.name || `Nhân sự ${idx + 1}`,
      role: agent.role || preset?.role || 'AN PHIM Team',
      liveTask: agent.task || '',
      status: agent.status || 'active',
      accent,
      isDefaultModel: !bespokeUrl,
      isSonic,
      modelUrl: bespokeUrl,
      model: null,
      worldHeight: isQuocBao ? 1.44 : (isSonic ? 1.10 : 1.68),
      pauseActionCfg,
      actionIcons: [],
      actionSpawnAcc: 0,
      actionIconIdx: 0,
      root,
      stops,
      legs,
      legIdx: startLegIdx,
      s: effStartS,
      // Sturdy pace for chibi Quốc Bảo (1.02 m/s), brisk walk (1.72 m/s) + supersonic 4.35 m/s dash for Sonic, natural pace for adult walkers
      speed: isQuocBao ? 1.02 : (isSonic ? 1.72 : (preset?.speed ?? (1.62 + (idx % 3) * 0.06))),
      sonicRunBlend: 0,
      sonicTime: 0,
      walkNativeSpeed: 1.25,
      curSpeed: 0,
      pauseTimer: 0,
      pauseDuration: 3.6,
      pauseElapsed: 0,
      yaw: 0,
      yawRate: 0,
      bodyBank: 0,
      wx: 0,
      wz: 0,
      wy: 0,
      fx: 0,
      fz: 1,
      preferredLaneFrac,
      latOffset: preferredLaneFrac * 0.65,
      avoidNudge: 0,
      passSide: 0,
      passHoldTimer: 0,
      yielding: false,
      yieldHoldTimer: 0,
      waitStuckTimer: 0,
      lastCheckS: startS,
      lastCheckX: 0,
      lastCheckZ: 0,
      mixer: null,
      walkAct: null,
      idleAct: null,
      defaultRig: null,
      curMode: 'walk',
      ready: false
    };

    // Initial placement strictly on the paved stone walkway (spread naturally across its width)
    const initP = new T.Vector3(), initF = new T.Vector3();
    startLeg.sample(w.s, initP, initF);
    const initHalfW = localStoneHalfWidth(initP.x, initP.z);
    const initFade = Math.min(1, w.s / 1.8, (startLeg.len - w.s) / 1.8);
    w.latOffset = T.MathUtils.clamp(w.preferredLaneFrac * Math.min(initHalfW, 1.85), -initHalfW, initHalfW);
    const initLat = w.latOffset * initFade;
    const [ix, iz] = pushOutOfSolidObstacles(initP.x + (-initF.z) * initLat, initP.z + ( initF.x) * initLat);
    w.wx = ix;
    w.wz = iz;
    w.lastCheckX = ix;
    w.lastCheckZ = iz;
    w.wy = groundY(w.wx, w.wz);
    w.fx = initF.x;
    w.fz = initF.z;
    w.yaw = Math.atan2(initF.x, initF.z);
    w.curSpeed = w.speed * 0.85;
    root.position.set(w.wx, w.wy, w.wz);
    root.rotation.y = w.yaw;

    if (bespokeUrl && typeof window !== 'undefined') {
      if (root.userData.shadow) root.userData.shadow.visible = false;
      loadWalkerCharProto(bespokeUrl).then(proto => {
        if (!proto) {
          // Graceful fallback to Default Staff Model if custom GLB fails
          w.defaultRig = createDefaultStaffAvatar(accent);
          w.isDefaultModel = true;
          root.add(w.defaultRig.root);
          if (root.userData.shadow) root.userData.shadow.visible = true;
          w.ready = true;
          return;
        }
        const clone = cloneSkinned(proto.scene);
        clone.scale.setScalar(proto.normScale);
        // Seat shoe soles dead-flush on top of the walkway surface (0 hover gap!)
        const isSonicModel = /chi_hai_sonic/i.test(bespokeUrl || '');
        if (isSonicModel) fixSonicEyeMaterials(clone);
        clone.position.set(-proto.cx * proto.normScale, -proto.minY * proto.normScale + (isSonicModel ? 0.0 : 0.008), -proto.cz * proto.normScale);
        if (root.userData.shadow && isSonicModel) {
          root.userData.shadow.scale.set(0.76, 0.76, 1);
        }
        clone.traverse(o => {
          o.userData.keepInArrivalZone = true;
          o.userData.notLamp = true;
          o.userData.noDedup = true;
          o.userData.dynamicMaterial = true;
          if (!o.isMesh) return;
          const isBespokePbr = /chi_hai_sonic|quoc_bao_robot/i.test(bespokeUrl || '');
          o.castShadow = isBespokePbr;
          o.receiveShadow = true;
          o.frustumCulled = false;
          const mats = Array.isArray(o.material) ? o.material : [o.material];
          const nextMats = mats.map(m => {
            if (!m) return m;
            m.userData = { ...(m.userData || {}), notLamp: true, noDedup: true, dynamicMaterial: true };
            if (!isBespokePbr && !m.roughnessMap) {
              m.roughness = Math.max(m.roughness ?? 0.85, 0.78);
              m.metalness = Math.min(m.metalness ?? 0.0, 0.05);
            }
            return m;
          });
          o.material = Array.isArray(o.material) ? nextMats : nextMats[0];
        });
        root.add(clone);
        w.model = clone;
        if (root.userData.shadow) root.userData.shadow.visible = true;

        if (proto.walkClip || proto.idleClip) {
          w.walkNativeSpeed = proto.walkNativeSpeed || 1.25;
          w.mixer = new T.AnimationMixer(clone);
          if (proto.walkClip) {
            w.walkAct = w.mixer.clipAction(proto.walkClip);
            w.walkAct.setEffectiveTimeScale(T.MathUtils.clamp(w.speed / w.walkNativeSpeed, 0.5, 2.55));
            w.walkAct.play();
          }
          if (proto.runClip && proto.runClip !== proto.walkClip) {
            w.runAct = w.mixer.clipAction(proto.runClip);
            w.runAct.setEffectiveWeight(0);
            w.runAct.play();
          }
          if (proto.idleClip && proto.idleClip !== proto.walkClip) {
            w.idleAct = w.mixer.clipAction(proto.idleClip);
            w.idleAct.setEffectiveWeight(0);
            w.idleAct.play();
          }
          // Pre-bind all UAL1 expressive life clips (Dance, Talking, Interact, Fixing, PickUp, Roll) at weight 0 for zero-stall blending!
          w.extraActs = {};
          if (proto.extraClips) {
            for (const [cname, clip] of Object.entries(proto.extraClips)) {
              const act = w.mixer.clipAction(clip);
              act.setLoop(T.LoopRepeat, Infinity);
              act.setEffectiveWeight(0);
              act.play();
              w.extraActs[cname] = act;
            }
          }
        } else {
          // Static bespoke GLB (e.g. Quốc Bảo PixelLabs robot) -> auto-rig into a real SkinnedMesh!
          w.autoRig = autoRigStaticCharacter(clone);
        }
        w.ready = true;
      });
    } else {
      // Staff without a custom GLB -> immediately instantiate clean 1.66m Default Staff Model!
      w.defaultRig = createDefaultStaffAvatar(accent);
      root.add(w.defaultRig.root);
      w.ready = true;
    }

    walkers.push(w);
    walkersById.set(id, w);
    return w;
  }

  // Rebuilds walkway graph live whenever masterplan.json loads or Sếp edits stone walkways in Studio!
  function rebuildWalkways() {
    walkGraph = buildCampusWalkwayGraph(L, roads);
    const tmpP = new T.Vector3(), tmpF = new T.Vector3();
    for (const w of walkers) {
      const newLegs = buildLegsFromStops(w.stops);
      if (!newLegs.length) continue;
      const oldProgress = w.legs[w.legIdx]?.leg?.len > 0 ? Math.min(0.99, w.s / w.legs[w.legIdx].leg.len) : 0;
      w.legs = newLegs;
      w.legIdx = w.legIdx % newLegs.length;
      const leg = w.legs[w.legIdx].leg;
      w.s = oldProgress * leg.len;
      leg.sample(w.s, tmpP, tmpF);
      const fade = Math.min(1, w.s / 1.8, (leg.len - w.s) / 1.8);
      const halfW = localStoneHalfWidth(tmpP.x, tmpP.z);
      const lat = T.MathUtils.clamp(w.latOffset, -halfW, halfW) * fade;
      const [rxp, rzp] = pushOutOfSolidObstacles(tmpP.x + (-tmpF.z) * lat, tmpP.z + ( tmpF.x) * lat);
      w.wx = rxp;
      w.wz = rzp;
      w.wy = groundY(w.wx, w.wz);
      w.fx = tmpF.x;
      w.fz = tmpF.z;
      w.root.position.set(w.wx, w.wy, w.wz);
    }
  }

  function syncAgents(agentList = []) {
    const incoming = Array.isArray(agentList) ? agentList : [];
    const roster = [
      { id: 'director', name: 'An Phan', role: 'Đạo diễn · Điều hành', status: 'active' },
      ...(incoming.length ? incoming : [
        { id: 'tramanh', name: 'Trâm Anh', role: 'PM Agent', status: 'active', buildingIds: ['bld:facility:hq'] },
        { id: 'minhthu', name: 'Minh Thư', role: 'Finance, Legal & Quotation', status: 'active', buildingIds: ['bld:facility:bank', 'bld:facility:documents'] },
        { id: 'minhdan', name: 'Minh Đan', role: 'Social Manager', status: 'active', buildingIds: ['bld:facility:marketing'] },
        { id: 'chihai',  name: 'Chí Hải',  role: 'Tech Agent', status: 'active', buildingIds: ['bld:facility:supabase'] },
        { id: 'quocbao', name: 'Quốc Bảo', role: 'Marketing Lead & AI Video Editor', status: 'active', buildingIds: ['bld:facility:ai'] }
      ])
    ];
    roster.forEach((a, idx) => addWalker(a, idx));
  }

  // Bootstrap default AN PHIM operational staff immediately (updated live once dataConnector syncs!)
  syncAgents([]);

  function setHiddenAgentId(agentId) {
    hiddenAgentId = agentId ? String(agentId).toLowerCase() : null;
    for (const w of walkers) {
      w.root.visible = !hiddenAgentId || w.id !== hiddenAgentId;
    }
  }

  const _wp = new T.Vector3();
  const _wf = new T.Vector3();
  const _lookP = new T.Vector3();
  const _lookF = new T.Vector3();
  const _projRes = { s: 0, cx: 0, cz: 0, tx: 0, tz: 1, lat: 0 };
  const walkSignature = () => {
    const wp = Array.isArray(roads?.paths) ? roads.paths.filter(p => p && p.class === 1 && !p.hidden) : [];
    return wp.map(p => `${p.id}:${p.points?.length || 0}:${p.points?.[0]?.[0] ?? ''},${p.points?.[p.points.length - 1]?.[1] ?? ''}`).join('|');
  };
  let lastWalkSig = walkSignature();
  let walkCheckAccum = 0;

  // AAA Non-Holonomic Pedestrian Locomotion (Pure-Pursuit Anticipatory Steering + TTC Anti-Overlap + Foot-Locked Cadence):
  // - Position ONLY advances along forward facing direction [sin(yaw), cos(yaw)] -> mathematically IMPOSSIBLE to crab-walk!
  // - Steers toward an anticipatory Pure-Pursuit carrot 1.5–2.5m ahead -> smoothly curves INTO corners early!
  // - Predictive TTC right-hand passing + close-range forward yield braking -> ZERO walking through other people!
  // - Auto-calibrated GLB walkNativeSpeed (1.42m / clip.duration) -> brisk walking speeds up legs 1:1 with ZERO foot-skating!

  // Lightweight pure-data floating 2D icon burst (rendered via razor-sharp pooled 2D overlay in updateStaffActionIcons!)
  function updateWalkerActionIcons(w, dt, spawning) {
    const cfg = w.pauseActionCfg;
    if (spawning && cfg?.icons?.length) {
      w.actionSpawnAcc += dt;
      const interval = cfg.action === 'dance' ? 0.42 : 0.62;
      if (w.actionSpawnAcc >= interval && w.pauseElapsed < Math.max(0.9, w.pauseDuration - 0.75)) {
        w.actionSpawnAcc = 0;
        const spec = cfg.icons[w.actionIconIdx % cfg.icons.length];
        w.actionIconIdx++;
        let slot = w.actionIcons.find(p => !p.alive);
        if (!slot && w.actionIcons.length < 6) {
          slot = { alive: false, age: 0, life: 1.35, glyph: '♪', color: '#ff6b35', bg: '#fff5ee', baseX: 0, baseY: 0, baseZ: 0, x: 0, y: 0, z: 0, swayPhase: 0, side: 1, scale: 1, opacity: 0, tilt: 0, isMusic: false };
          w.actionIcons.push(slot);
        }
        if (slot) {
          slot.alive = true;
          slot.age = 0;
          slot.life = cfg.action === 'dance' ? 1.28 : 1.35;
          slot.glyph = spec.glyph;
          slot.color = spec.color;
          slot.bg = spec.bg;
          slot.isMusic = cfg.action === 'dance';
          slot.side = (w.actionIconIdx % 2 === 0 ? 1 : -1);
          slot.swayPhase = w.actionIconIdx * 1.41;
          const ox = slot.side * (0.20 + (w.actionIconIdx % 3) * 0.12);
          const oz = ((w.actionIconIdx % 3) - 1) * 0.12;
          slot.baseX = w.wx + ox;
          slot.baseY = w.wy + (w.worldHeight || 1.6) + 0.30;
          slot.baseZ = w.wz + oz;
          slot.x = slot.baseX;
          slot.y = slot.baseY;
          slot.z = slot.baseZ;
          slot.scale = 0.01;
          slot.opacity = 0;
          slot.tilt = 0;
        }
      }
    }
    for (let i = 0; i < w.actionIcons.length; i++) {
      const p = w.actionIcons[i];
      if (!p.alive) continue;
      p.age += dt;
      const u = p.age / p.life;
      if (u >= 1.0) {
        p.alive = false;
        p.opacity = 0;
        continue;
      }
      const pop = u < 0.18
        ? T.MathUtils.smoothstep(u, 0, 0.18) * 1.18
        : T.MathUtils.lerp(1.18, 0.90, (u - 0.18) / 0.82);
      const fade = u < 0.14 ? (u / 0.14) : (u > 0.68 ? Math.max(0, (1.0 - u) / 0.32) : 1.0);
      const swayX = Math.sin(p.age * 5.6 + p.swayPhase) * 0.22 * p.side;
      p.x = p.baseX + swayX;
      p.y = p.baseY + u * 1.15;
      p.z = p.baseZ;
      p.scale = pop;
      p.opacity = fade * 0.98;
      p.tilt = Math.sin(p.age * 6.4 + p.swayPhase) * (p.isMusic ? 15 : 8);
    }
  }

  function tick(dt) {
    walkCheckAccum += dt;
    if (walkCheckAccum > 1.5) {
      walkCheckAccum = 0;
      const sig = walkSignature();
      if (sig && sig !== lastWalkSig) {
        lastWalkSig = sig;
        rebuildWalkways();
      }
    }
    const clampDt = Math.min(dt, 0.08);
    for (const w of walkers) {
      if (!w.ready || !w.root.visible) continue;
      if (w.isSonic && w.model) restoreSonicPrePose(w.model);
      if (w.mixer) w.mixer.update(clampDt);

      const cur = w.legs[w.legIdx];
      if (!cur) continue;
      const leg = w.rerouteLeg || cur.leg;
      const clipNativeSpeed = w.walkNativeSpeed || 1.25;

      if (w.pauseTimer > 0) {
        w.pauseTimer -= clampDt;
        w.pauseElapsed = (w.pauseElapsed || 0) + clampDt;
        w.curSpeed = Math.max(0, w.curSpeed - 5.2 * clampDt);
        w.bodyBank += (0 - w.bodyBank) * (1 - Math.exp(-8.0 * clampDt));

        // Gently turn to face the building doorway with damped angular velocity (never snaps!)
        let dy = 0;
        if (leg.doorYaw != null) {
          dy = leg.doorYaw - w.yaw;
          while (dy > Math.PI) dy -= Math.PI * 2;
          while (dy < -Math.PI) dy += Math.PI * 2;
          const wantRate = T.MathUtils.clamp(dy * 3.2, -2.4, 2.4);
          w.yawRate += (wantRate - w.yawRate) * (1 - Math.exp(-10.0 * clampDt));
          w.yaw += w.yawRate * clampDt;
          while (w.yaw > Math.PI) w.yaw -= Math.PI * 2;
          while (w.yaw < -Math.PI) w.yaw += Math.PI * 2;
        } else {
          w.yawRate *= Math.exp(-10.0 * clampDt);
        }

        const doingSpecial = w.curSpeed < 0.08;
        const actName = doingSpecial ? (w.pauseActionCfg?.action || null) : null;
        const hasRealPauseAct = Boolean(w.activePauseAct);

        // Still move gently forward during final coast-to-stop (zero instant brake!)
        if (w.curSpeed > 0.01) {
          w.wx += Math.sin(w.yaw) * w.curSpeed * clampDt;
          w.wz += Math.cos(w.yaw) * w.curSpeed * clampDt;
          w.wy = groundY(w.wx, w.wz);
        }
        w.root.position.set(w.wx, w.wy, w.wz);
        w.fx = Math.sin(w.yaw);
        w.fz = Math.cos(w.yaw);
        w.root.rotation.set(0, w.yaw, w.bodyBank, 'YXZ');

        const pivotSpin = w.curSpeed < 0.14 && Math.abs(w.yawRate) > 0.35;
        if (w.runAct) w.runAct.setEffectiveWeight(0);
        if (w.walkAct && w.idleAct) {
          const ww = Math.max(T.MathUtils.smoothstep(w.curSpeed, 0.05, 0.42), pivotSpin ? 0.28 : 0);
          w.walkAct.setEffectiveWeight(ww);
          if (hasRealPauseAct) {
            // Smoothly blend into the chosen UAL1 mocap clip (Dance / Talking / Interact / Fixing / PickUp / Roll!)
            const fadeIn = T.MathUtils.smoothstep(w.pauseElapsed, 0.0, 0.28);
            const fadeOut = 1.0 - T.MathUtils.smoothstep(w.pauseElapsed, Math.max(0.5, w.pauseDuration - 0.32), w.pauseDuration);
            const pw = (1 - ww) * fadeIn * fadeOut;
            w.activePauseAct.setEffectiveWeight(pw);
            w.idleAct.setEffectiveWeight((1 - ww) * (1 - fadeIn * fadeOut));
          } else {
            w.idleAct.setEffectiveWeight(1 - ww);
          }
          w.walkAct.setEffectiveTimeScale(T.MathUtils.clamp(Math.max(w.curSpeed, pivotSpin ? 0.58 : 0) / clipNativeSpeed, 0.35, 2.55));
        }
        if (w.isSonic && w.model) {
          w.sonicTime += clampDt;
          w.sonicRunBlend += (0 - w.sonicRunBlend) * Math.min(1, clampDt * 12);
          applySonicLocomotionPose(w.model, { runBlend: w.sonicRunBlend, emoteBlend: hasRealPauseAct ? 0.85 : 0, time: w.sonicTime });
          getSharedSonicFlashVfx(scene)?.emit(w, clampDt, { active: false, x: w.wx, y: w.wy, z: w.wz, yaw: w.yaw, speed: 0 });
        }
        if (w.defaultRig) updateDefaultStaffPose(w.defaultRig, clampDt, w.curSpeed, w.curSpeed < 0.06, dy, w.yawRate, actName, w.pauseElapsed, w.pauseDuration);
        if (w.autoRig) animateAutoRiggedCharacter(w.autoRig, clampDt, {
          moving: w.curSpeed >= 0.06 || pivotSpin,
          running: false,
          speed: Math.max(w.curSpeed, pivotSpin ? 0.55 : 0),
          worldHeight: w.worldHeight,
          specialAction: actName,
          actionTime: w.pauseElapsed,
          actionDuration: w.pauseDuration
        });
        updateWalkerActionIcons(w, clampDt, doingSpecial);

        if (w.pauseTimer <= 0) {
          if (w.activePauseAct) {
            w.activePauseAct.setEffectiveWeight(0);
            w.activePauseAct = null;
          }
          w.pauseElapsed = 0;
          w.actionSpawnAcc = 0;
          w.root.position.set(w.wx, w.wy, w.wz);
          w.rerouteLeg = null;
          w.legIdx = (w.legIdx + 1) % w.legs.length;
          w.s = 0;
          w.curSpeed = 0;
          w.avoidNudge = 0;
          w.latOffset = 0;
          w.passSide = 0;
          w.passHoldTimer = 0;
          w.yielding = false;
          w.yieldHoldTimer = 0;
          w.waitStuckTimer = 0;
          w.lastCheckS = 0;
          w.lastCheckX = w.wx;
          w.lastCheckZ = w.wz;
        }
        continue;
      }
      if (w.actionIcons?.length) updateWalkerActionIcons(w, clampDt, false);

      // 1. Project current world position onto the smoothed stone leg (advances progress monotonically without snapping!)
      leg.project(w.wx, w.wz, w.s, _projRes);
      if (_projRes.s > w.s) w.s = _projRes.s;
      const remain = Math.max(0, leg.len - w.s);

      // Arrival check (either arc-length reached, physically within 0.45m of doorway, OR queuing cleanly beside a colleague at the same doorway!)
      leg.sample(leg.len, _wp, _wf);
      const distToEnd = Math.hypot(_wp.x - w.wx, _wp.z - w.wz);
      let doorwayBusyWait = false;
      if (distToEnd < 1.30 && distToEnd >= 0.45) {
        for (const o of walkers) {
          if (o !== w && o.ready && o.root.visible && o.pauseTimer > 0 && Math.hypot(o.wx - _wp.x, o.wz - _wp.z) < 0.80 && Math.hypot(o.wx - w.wx, o.wz - w.wz) < 1.15) {
            doorwayBusyWait = true;
            break;
          }
        }
      }
      if (remain < 0.34 || distToEnd < 0.45 || doorwayBusyWait) {
        w.s = leg.len;
        w.waitStuckTimer = 0;
        w.passSide = 0;
        w.passHoldTimer = 0;
        w.yielding = false;
        w.yieldHoldTimer = 0;
        w.pauseDuration = 3.8 + ((w.legIdx * 0.35 + walkers.indexOf(w) * 0.25) % 0.8);
        w.pauseTimer = w.pauseDuration;
        w.pauseElapsed = 0;
        w.actionSpawnAcc = 0.28; // First icon pops right as character settles into their action!
        // Pick a fresh, context-aware non-repeating UAL1 action for this building stop!
        const destBldId = cur?.toStop?.bld || '';
        w.pauseActionCfg = pickNextStaffPauseAction(w, destBldId);
        if (w.extraActs) {
          for (const act of Object.values(w.extraActs)) act.setEffectiveWeight(0);
          const nextAct = w.pauseActionCfg?.clip ? w.extraActs[w.pauseActionCfg.clip] : null;
          if (nextAct) {
            nextAct.reset().play();
            w.activePauseAct = nextAct;
          } else {
            w.activePauseAct = null;
          }
        }
        continue;
      }

      // 1b. Calm Patient Waiting -> 20s Polite Reroute (NEVER teleports! Stands calmly in Idle if blocked; if >20s, walks to another department!)
      const progressed = (w.s - w.lastCheckS) > 0.25 || Math.hypot(w.wx - w.lastCheckX, w.wz - w.lastCheckZ) > 0.35;
      if (progressed) {
        w.waitStuckTimer = 0;
        w.lastCheckS = w.s;
        w.lastCheckX = w.wx;
        w.lastCheckZ = w.wz;
      } else {
        w.waitStuckTimer += clampDt;
      }
      if (w.waitStuckTimer >= 20.0) {
        // Waited > 20s -> calmly pick another destination & walk cleanly along the paved walkway from current position (ZERO teleport!)
        w.waitStuckTimer = 0;
        w.passSide = 0;
        w.passHoldTimer = 0;
        w.yielding = false;
        w.yieldHoldTimer = 0;
        const nextIdx = (w.legIdx + 1) % w.legs.length;
        const targetBld = w.legs[nextIdx]?.toStop?.bld;
        const altLeg = targetBld ? walkGraph.shortestLegFromPoint(w.wx, w.wz, targetBld) : null;
        if (altLeg) {
          w.legIdx = nextIdx;
          w.rerouteLeg = altLeg;
          w.s = 0;
          w.lastCheckS = 0;
          w.lastCheckX = w.wx;
          w.lastCheckZ = w.wz;
        }
        continue;
      }

      // 2. Anticipatory Pure-Pursuit Carrot Lookahead (tightens near HQ stair mouth so carrot NEVER cuts through stair walls!)
      const nearStairZone = Math.abs(w.wx - stairCross) <= 5.5 && w.wz >= 8.2 && w.wz <= 15.8;
      const maxLook = nearStairZone ? 1.10 : 2.35;
      let lookAhead = T.MathUtils.clamp(
        Math.min(remain, (nearStairZone ? 0.82 : 1.35) + w.curSpeed * (nearStairZone ? 0.22 : 0.58)),
        Math.min(remain, 0.50),
        maxLook
      );
      let carrotS = Math.min(leg.len, w.s + lookAhead);
      leg.sample(carrotS, _lookP, _lookF);
      leg.sample(w.s, _wp, _wf);

      // Line-of-sight guard: if lookahead ray cuts through a stair cheek wall/bench/lamp, shorten lookahead onto clear paved stone!
      let losBlocked = segmentBlockedBySolid(w.wx, w.wz, _lookP.x, _lookP.z, 0.08);
      if (losBlocked) {
        for (const tryLook of [0.90, 0.60, 0.35]) {
          carrotS = Math.min(leg.len, w.s + Math.min(remain, tryLook));
          leg.sample(carrotS, _lookP, _lookF);
          if (!segmentBlockedBySolid(w.wx, w.wz, _lookP.x, _lookP.z, 0.05)) {
            losBlocked = false;
            break;
          }
        }
      }

      const carrotHalfW = localStoneHalfWidth(_lookP.x, _lookP.z);
      const curHalfW = localStoneHalfWidth(_wp.x, _wp.z);
      const turnCos = _wf.x * _lookF.x + _wf.z * _lookF.z;
      const curveStraight = T.MathUtils.clamp((turnCos - 0.15) / 0.80, 0.45, 1.0);
      // Clean stone passing corridor inside 2.0m walkway (+-0.76m keeps feet 100% on stone without fighting edges!)
      const passHalfW = Math.min(Math.max(carrotHalfW, 0.78), 1.60);
      const safeCarrotHalfW = carrotHalfW * (0.68 + 0.32 * curveStraight);
      const doorFade = smooth01(carrotS / 1.8) * smooth01((leg.len - carrotS) / 1.6);
      const naturalLane = T.MathUtils.clamp(w.preferredLaneFrac * Math.min(safeCarrotHalfW, 1.45), -safeCarrotHalfW, safeCarrotHalfW);

      // 3. Silky Hysteresis-Locked Passing & Strict One-Sided Calm Yielding (ZERO jitter, ZERO overlap, ZERO deadlock!)
      const curFwdX = Math.sin(w.yaw), curFwdZ = Math.cos(w.yaw);
      const curRightX = -curFwdZ, curRightZ = curFwdX;

      let threatAhead = false;
      let threatAcross = 0;
      let threatDist = Infinity;
      let shouldStartYield = false;
      let stillBlocked = false;

      for (const o of walkers) {
        if (o === w || !o.ready || !o.root.visible) continue;
        const rx = o.wx - w.wx, rz = o.wz - w.wz;
        const d2 = rx * rx + rz * rz;
        if (d2 > 4.8 * 4.8 || d2 < 1e-6) continue;
        const d = Math.sqrt(d2);

        const along = rx * curFwdX + rz * curFwdZ;
        const across = rx * curRightX + rz * curRightZ;
        if (along < -0.15 || along > 4.6) continue;

        const dirDot = curFwdX * o.fx + curFwdZ * o.fz;
        const sameDir = dirDot > 0.35;
        const headOn = dirDot < -0.25;

        // Early passing lane commitment (engages gently at 4.5m -> smooth curved lane shift with ZERO jitter!)
        if (along > 0.05 && Math.abs(across) < 0.95 && d < threatDist) {
          threatAhead = true;
          threatDist = d;
          threatAcross = across;
        }

        // Strict One-Sided Calm Yielding:
        // - If colleague ALREADY yielded politely for us (`o.yielding`), NEVER yield back — smoothly curve wide around them!
        // - If colleague is paused at a doorway, walking slower right ahead, OR crossing/head-on with priority (`w.id > o.id`),
        //   brake crisply at d < 1.38m so we stop calmly ~0.95m away in Idle (ZERO bumping, ZERO overlapping!).
        const iShouldYield =
          !o.yielding && (
            o.pauseTimer > 0 ||
            (sameDir && along > 0.15) ||
            (!sameDir && w.id > o.id)
          );
        // Emergency hard chest-guard if someone (even a waiting colleague) is physically dead-ahead inside 0.78m!
        const chestBlocked = along > 0.10 && Math.abs(across) < 0.54 && d < 0.78 && !o.yielding;
        if ((iShouldYield && along > 0.10 && Math.abs(across) < 0.64 && d < 1.38) || chestBlocked) {
          shouldStartYield = true;
        }
        if ((iShouldYield || chestBlocked) && along > -0.05 && Math.abs(across) < 0.74 && d < 1.52) {
          stillBlocked = true;
        }
      }

      // Lock passing side ONCE per encounter (minimum 1.6s hold -> mathematically IMPOSSIBLE to flip-flop left/right!)
      if (w.passHoldTimer > 0) w.passHoldTimer = Math.max(0, w.passHoldTimer - clampDt);
      if (threatAhead) {
        if (w.passSide === 0) {
          let ps = Math.abs(threatAcross) < 0.30 ? 1 : (threatAcross >= 0 ? -1 : 1);
          const roomRight = passHalfW - _projRes.lat;
          const roomLeft  = passHalfW + _projRes.lat;
          if (ps > 0 && roomRight < 0.34 && roomLeft > roomRight + 0.18) ps = -1;
          if (ps < 0 && roomLeft < 0.34 && roomRight > roomLeft + 0.18) ps = 1;
          w.passSide = ps;
        }
        w.passHoldTimer = 1.6;
      } else if (w.passHoldTimer <= 0) {
        w.passSide = 0;
      }

      // Hysteresis-latched calm yield (minimum 0.65s hold -> ZERO start-stop lunging!)
      if (w.yieldHoldTimer > 0) w.yieldHoldTimer = Math.max(0, w.yieldHoldTimer - clampDt);
      if (shouldStartYield) {
        w.yielding = true;
        w.yieldHoldTimer = 0.65;
      } else if (w.yielding && w.yieldHoldTimer <= 0 && !stillBlocked) {
        w.yielding = false;
      }

      // Smooth single-stage lane target (wide +-0.80m clearance around any passing or waiting colleague!)
      const widePass = Math.max(passHalfW, 0.84);
      const desiredAvoid = w.passSide !== 0 ? w.passSide * Math.min(0.80, widePass * 0.96) : 0;
      const avoidRate = w.passSide !== 0 ? 4.8 : 1.4;
      w.avoidNudge += (desiredAvoid - w.avoidNudge) * (1 - Math.exp(-avoidRate * clampDt));
      const baseLane = naturalLane * doorFade;
      w.latOffset += (baseLane - w.latOffset) * (1 - Math.exp(-2.2 * clampDt));
      const effCarrotLat = T.MathUtils.clamp(w.passSide !== 0 ? w.avoidNudge : w.latOffset, -widePass, widePass);

      // Compute lookahead carrot world point (cleanly outside solid pillars/benches/lamps!)
      const lrx = -_lookF.z, lrz = _lookF.x;
      const useLat = (nearStairZone && losBlocked) ? 0 : effCarrotLat;
      let [carrotX, carrotZ] = pushOutOfSolidObstacles(
        _lookP.x + lrx * useLat,
        _lookP.z + lrz * useLat,
        0.28
      );

      // Gentle stone-corridor centering bias (soft steering only -> ZERO sideways snapping!)
      const softCorridor = Math.max(curHalfW, 0.78);
      if (Math.abs(_projRes.lat) > softCorridor * 0.78) {
        const pullSign = _projRes.lat > 0 ? -1 : 1;
        const pullAmt = Math.min(0.55, (Math.abs(_projRes.lat) - softCorridor * 0.72) * 1.3);
        carrotX += lrx * pullSign * pullAmt;
        carrotZ += lrz * pullSign * pullAmt;
      }

      // Gentle predictive obstacle feeler 0.9m ahead along current heading (curves around stair pillars BEFORE contact!)
      const fxPt = w.wx + curFwdX * 0.90;
      const fzPt = w.wz + curFwdZ * 0.90;
      const [safeFx, safeFz] = pushOutOfSolidObstacles(fxPt, fzPt, 0.28);
      if (Math.hypot(safeFx - fxPt, safeFz - fzPt) > 0.03) {
        carrotX += (safeFx - fxPt) * 1.8;
        carrotZ += (safeFz - fzPt) * 1.8;
      }

      // Stationary / yielding colleague curve-around: if a colleague is politely standing still ahead,
      // place a clean temporary detour carrot 0.92m to our locked passSide beside them so we arc smoothly AROUND them (never through them)!
      if (!w.yielding) {
        for (const o of walkers) {
          if (o === w || !o.ready || !o.root.visible) continue;
          if (!(o.yielding || o.pauseTimer > 0 || o.curSpeed < 0.25)) continue;
          const rx = o.wx - w.wx, rz = o.wz - w.wz;
          const d = Math.hypot(rx, rz);
          if (d < 0.1 || d > 2.4) continue;
          const along = rx * curFwdX + rz * curFwdZ;
          const across = rx * curRightX + rz * curRightZ;
          if (along > -0.15 && along < 2.2 && Math.abs(across) < 0.82) {
            const side = w.passSide || (across >= 0 ? -1 : 1);
            // Aim smoothly 0.92m to our locked passing side right beside & slightly past the stationary colleague
            carrotX = o.wx + curRightX * side * 0.92 + curFwdX * 0.65;
            carrotZ = o.wz + curRightZ * side * 0.92 + curFwdZ * 0.65;
            break;
          }
        }
      }

      // 4. Calm Critically-Damped Human Heading Controller (NO sudden yaw snaps, freezes smoothly while calmly yielding!)
      const desiredYaw = Math.atan2(carrotX - w.wx, carrotZ - w.wz);
      let yawErr = desiredYaw - w.yaw;
      while (yawErr > Math.PI) yawErr -= Math.PI * 2;
      while (yawErr < -Math.PI) yawErr += Math.PI * 2;

      if (w.yielding && w.curSpeed < 0.08) {
        // Standing politely in Idle waiting for colleague to pass -> stay calm & still (zero twitching!)
        w.yawRate *= Math.exp(-10.0 * clampDt);
      } else {
        const maxTurnRate = 2.95; // calm, graceful human turn speed (~169 deg/s)
        const targetYawRate = T.MathUtils.clamp(yawErr * 3.6, -maxTurnRate, maxTurnRate);
        w.yawRate += (targetYawRate - w.yawRate) * (1 - Math.exp(-9.5 * clampDt));
      }
      w.yaw += w.yawRate * clampDt;
      while (w.yaw > Math.PI) w.yaw -= Math.PI * 2;
      while (w.yaw < -Math.PI) w.yaw += Math.PI * 2;

      // 5. Biomechanical Speed Modulation (Two-Thirds Power Law + Calm Yield Wait + Doorway Alignment + Sonic Speed Dash!)
      const alignFactor = Math.abs(yawErr) > 1.10
        ? 0.08
        : smooth01((Math.cos(yawErr) + 0.14) / 0.94);
      const curveSlow = 1.0 / (1.0 + Math.abs(w.yawRate) * 0.18);
      const arriveSlow = remain < 1.65 ? Math.max(0.24, smooth01(remain / 1.65)) : 1.0;
      const sonicDash = !!(w.isSonic && !w.yielding && remain > 2.6 && leg.len > 4.5 && Math.abs(yawErr) < 0.45 && !threatAhead);
      const baseMaxSpd = sonicDash ? 4.35 : w.speed;
      const targetSpeed = w.yielding ? 0 : (baseMaxSpd * alignFactor * curveSlow * arriveSlow);
      const accelRate = targetSpeed > w.curSpeed ? (sonicDash ? 5.2 : 2.8) : (w.yielding ? 9.5 : 5.8);
      w.curSpeed += (targetSpeed - w.curSpeed) * (1 - Math.exp(-accelRate * clampDt));

      // 6. PURE NON-HOLONOMIC FORWARD INTEGRATION — Character ONLY moves along [sin(yaw), cos(yaw)] (0% sideways sliding!)
      const fwdX = Math.sin(w.yaw);
      const fwdZ = Math.cos(w.yaw);
      let nextX = w.wx + fwdX * w.curSpeed * clampDt;
      let nextZ = w.wz + fwdZ * w.curSpeed * clampDt;

      // Physical solid-obstacle clearance (stair walls/benches/lamps)
      const [clampedX, clampedZ] = pushOutOfSolidObstacles(nextX, nextZ);
      nextX = clampedX;
      nextZ = clampedZ;

      // Compute exact forward ground speed actually traveled (100% locked to animation — ZERO foot-skating!)
      const stepDx = nextX - w.wx, stepDz = nextZ - w.wz;
      const forwardTravel = Math.max(0, stepDx * fwdX + stepDz * fwdZ);
      const actualSpeed = clampDt > 1e-4 ? Math.min(baseMaxSpd * 1.35, forwardTravel / clampDt) : w.curSpeed;

      w.wx = nextX;
      w.wz = nextZ;
      const targetY = groundY(nextX, nextZ);
      w.wy = w.wy ? w.wy + (targetY - w.wy) * (1 - Math.exp(-16.0 * clampDt)) : targetY;
      w.fx = fwdX;
      w.fz = fwdZ;

      // Subtle AAA inward curve banking (glides into turns like a living person!)
      const targetBank = T.MathUtils.clamp(-w.yawRate * actualSpeed * 0.025, -0.05, 0.05);
      w.bodyBank += (targetBank - w.bodyBank) * (1 - Math.exp(-8.5 * clampDt));

      w.root.position.set(w.wx, w.wy, w.wz);
      w.root.rotation.set(0, w.yaw, w.bodyBank, 'YXZ');

      // 7. 100% Foot-Locked Animation Sync (Calm Idle when waiting, brisk Walk, or Sonic Supersonic Dash + 2D Flash!)
      const isCalmWait = w.yielding && actualSpeed < 0.08;
      const pivotSpin = !isCalmWait && actualSpeed < 0.14 && Math.abs(w.yawRate) > 0.35;
      if (w.isSonic) {
        w.sonicTime += clampDt;
        const wantRun = !isCalmWait && actualSpeed > 2.25;
        w.sonicRunBlend += ((wantRun ? 1 : 0) - w.sonicRunBlend) * Math.min(1, clampDt * 10.0);
      }
      if (w.walkAct && w.idleAct) {
        const moveW = isCalmWait ? 0 : Math.max(T.MathUtils.smoothstep(actualSpeed, 0.06, 0.42), pivotSpin ? 0.28 : 0);
        const runW = (w.isSonic && w.runAct) ? (moveW * w.sonicRunBlend) : 0;
        const walkW = Math.max(0, moveW - runW);
        w.walkAct.setEffectiveWeight(walkW);
        if (w.runAct) {
          w.runAct.setEffectiveWeight(runW);
          w.runAct.setEffectiveTimeScale(T.MathUtils.clamp(actualSpeed / 2.25, 1.35, 2.75));
        }
        w.idleAct.setEffectiveWeight(Math.max(0, 1 - moveW));
        w.walkAct.setEffectiveTimeScale(
          T.MathUtils.clamp(Math.max(actualSpeed, pivotSpin ? 0.60 : 0) / clipNativeSpeed, 0.35, 2.55)
        );
      } else if (w.walkAct) {
        w.walkAct.setEffectiveTimeScale(T.MathUtils.clamp(actualSpeed / clipNativeSpeed, 0.35, 2.55));
      }
      if (w.isSonic && w.model) {
        applySonicLocomotionPose(w.model, { runBlend: w.sonicRunBlend, emoteBlend: 0, time: w.sonicTime });
        getSharedSonicFlashVfx(scene)?.emit(w, clampDt, {
          active: !isCalmWait && w.sonicRunBlend > 0.25 && actualSpeed > 2.4,
          x: w.wx,
          y: w.wy,
          z: w.wz,
          yaw: w.yaw,
          speed: actualSpeed,
          intensity: 0.90
        });
      }
      if (w.defaultRig) updateDefaultStaffPose(w.defaultRig, clampDt, actualSpeed, isCalmWait, yawErr, w.yawRate);
      if (w.autoRig) animateAutoRiggedCharacter(w.autoRig, clampDt, {
        moving: !isCalmWait && (actualSpeed >= 0.06 || pivotSpin),
        running: false,
        speed: Math.max(actualSpeed, pivotSpin ? 0.55 : 0),
        worldHeight: w.worldHeight
      });
    }
  }

  return { group, walkers, syncAgents, rebuildWalkways, setHiddenAgentId, tick };
}

/**
 * Dense closed-loop polyline sampler with localized corner-fillet smoothing + wheelbase chord tangents.
 * Guarantees silky C1-continuous steering through every 90° junction, curve & U-turn with ZERO heading snaps!
 */
function createLoopSampler(ptsXZ) {
  let clean = [];
  for (const p of ptsXZ) {
    if (!clean.length || Math.hypot(p[0] - clean[clean.length - 1][0], p[1] - clean[clean.length - 1][1]) > 0.12) {
      clean.push(p);
    }
  }
  while (clean.length > 2 && Math.hypot(clean[0][0] - clean[clean.length - 1][0], clean[0][1] - clean[clean.length - 1][1]) < 0.12) {
    clean.pop();
  }

  // 2 localized corner-rounding passes ONLY on bent vertices (dot < 0.992):
  // straight road segments stay 100% razor-straight while every sharp corner becomes a smooth quadratic arc!
  for (let pass = 0; pass < 2; pass++) {
    const m = clean.length;
    if (m < 4) break;
    const rounded = [];
    for (let i = 0; i < m; i++) {
      const prev = clean[(i - 1 + m) % m];
      const curr = clean[i];
      const next = clean[(i + 1) % m];
      const v1x = curr[0] - prev[0], v1z = curr[1] - prev[1];
      const v2x = next[0] - curr[0], v2z = next[1] - curr[1];
      const l1 = Math.hypot(v1x, v1z);
      const l2 = Math.hypot(v2x, v2z);
      if (l1 < 0.25 || l2 < 0.25) {
        rounded.push(curr);
        continue;
      }
      const d1x = v1x / l1, d1z = v1z / l1;
      const d2x = v2x / l2, d2z = v2z / l2;
      const dot = d1x * d2x + d1z * d2z;
      if (dot < 0.992) {
        const pull = Math.min(l1 * 0.32, l2 * 0.32, 1.75);
        const q1x = curr[0] - d1x * pull, q1z = curr[1] - d1z * pull;
        const q2x = curr[0] + d2x * pull, q2z = curr[1] + d2z * pull;
        const mx = 0.25 * q1x + 0.5 * curr[0] + 0.25 * q2x;
        const mz = 0.25 * q1z + 0.5 * curr[1] + 0.25 * q2z;
        rounded.push([q1x, q1z], [mx, mz], [q2x, q2z]);
      } else {
        rounded.push(curr);
      }
    }
    const dedup = [];
    for (const p of rounded) {
      if (!dedup.length || Math.hypot(p[0] - dedup[dedup.length - 1][0], p[1] - dedup[dedup.length - 1][1]) > 0.10) {
        dedup.push(p);
      }
    }
    while (dedup.length > 2 && Math.hypot(dedup[0][0] - dedup[dedup.length - 1][0], dedup[0][1] - dedup[dedup.length - 1][1]) < 0.10) {
      dedup.pop();
    }
    clean = dedup;
  }

  const n = clean.length;
  const cum = new Float32Array(n + 1);
  let total = 0;
  for (let i = 0; i < n; i++) {
    const a = clean[i];
    const b = clean[(i + 1) % n];
    total += Math.hypot(b[0] - a[0], b[1] - a[1]);
    cum[i + 1] = total;
  }

  const sampleRawPos = (s, out) => {
    const d = ((s % total) + total) % total;
    let lo = 0, hi = n - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (cum[mid] <= d) lo = mid;
      else hi = mid - 1;
    }
    const a = clean[lo];
    const b = clean[(lo + 1) % n];
    const segLen = Math.max(1e-5, cum[lo + 1] - cum[lo]);
    const t = (d - cum[lo]) / segLen;
    out.set(a[0] + (b[0] - a[0]) * t, 0, a[1] + (b[1] - a[1]) * t);
  };

  const _pCenter = new T.Vector3();
  const _pFront  = new T.Vector3();
  const _pRear   = new T.Vector3();
  const HALF_WB  = 0.95; // Real car half-wheelbase: yields C1-smooth steering across every turn!

  return {
    pts: clean,
    cum,
    len: total,
    samplePos: sampleRawPos,
    sample(s, outPos, outFwd) {
      sampleRawPos(s, _pCenter);
      sampleRawPos(s + HALF_WB, _pFront);
      sampleRawPos(s - HALF_WB, _pRear);
      // Blended wheelbase position keeps cars dead-center on straights and glides naturally through tight bends
      outPos.set(
        _pCenter.x * 0.64 + (_pFront.x + _pRear.x) * 0.18,
        0,
        _pCenter.z * 0.64 + (_pFront.z + _pRear.z) * 0.18
      );
      const dx = _pFront.x - _pRear.x;
      const dz = _pFront.z - _pRear.z;
      const l = Math.hypot(dx, dz) || 1e-5;
      outFwd.set(dx / l, 0, dz / l);
    },
    closestS(x, z) {
      let bestDistSq = Infinity;
      let bestS = 0;
      for (let i = 0; i < n; i++) {
        const a = clean[i], b = clean[(i + 1) % n];
        const dx = b[0] - a[0], dz = b[1] - a[1];
        const l2 = dx * dx + dz * dz || 1e-8;
        const t = T.MathUtils.clamp(((x - a[0]) * dx + (z - a[1]) * dz) / l2, 0, 1);
        const px = a[0] + dx * t, pz = a[1] + dz * t;
        const d2 = (x - px) * (x - px) + (z - pz) * (z - pz);
        if (d2 < bestDistSq) {
          bestDistSq = d2;
          bestS = cum[i] + t * (cum[i + 1] - cum[i]);
        }
      }
      return bestS;
    },
    closestSAligned(x, z, prefFx, prefFz) {
      let bestDistSq = Infinity;
      let bestS = -1;
      for (let i = 0; i < n; i++) {
        const a = clean[i], b = clean[(i + 1) % n];
        const dx = b[0] - a[0], dz = b[1] - a[1];
        const l2 = dx * dx + dz * dz || 1e-8;
        const l = Math.sqrt(l2);
        if ((dx / l) * prefFx + (dz / l) * prefFz < 0.35) continue;
        const t = T.MathUtils.clamp(((x - a[0]) * dx + (z - a[1]) * dz) / l2, 0, 1);
        const px = a[0] + dx * t, pz = a[1] + dz * t;
        const d2 = (x - px) * (x - px) + (z - pz) * (z - pz);
        if (d2 < bestDistSq) {
          bestDistSq = d2;
          bestS = cum[i] + t * (cum[i + 1] - cum[i]);
        }
      }
      return bestS >= 0 ? bestS : this.closestS(x, z);
    }
  };
}

/**
 * Builds a closed single-lane loop along a closed center curve (`campusRingCurve`) with right-hand offset.
 * `dir = -1` goes COUNTER-CLOCKWISE (S->E->N->W->S) so `+right` = OUTER lane (zero crossing on every district exit/merge!).
 */
function buildClosedRingLane(curve, dir = -1, lateral = 1.95, step = 1.4) {
  const len = curve.getLength();
  const count = Math.max(48, Math.ceil(len / step));
  const pts = [];
  const p = new T.Vector3();
  const t = new T.Vector3();
  for (let i = 0; i < count; i++) {
    const u = dir > 0 ? (i / count) : (1 - i / count);
    curve.getPointAt(u % 1, p);
    curve.getTangentAt(u % 1, t).normalize();
    const rx = -t.z * dir;
    const rz =  t.x * dir;
    pts.push([p.x + rx * lateral, p.z + rz * lateral]);
  }
  return createLoopSampler(pts);
}

function sampleCurvePts(curve, step = 1.6, stopAtXZ = null) {
  if (!curve) return [];
  const len = curve.getLength();
  const n = Math.max(4, Math.ceil(len / step));
  const pts = [];
  const p = new T.Vector3();
  let bestIdx = n;
  let bestD2 = Infinity;
  for (let i = 0; i <= n; i++) {
    curve.getPointAt(i / n, p);
    pts.push([p.x, p.z]);
    if (stopAtXZ) {
      const d2 = (p.x - stopAtXZ[0]) ** 2 + (p.z - stopAtXZ[1]) ** 2;
      if (d2 < bestD2) { bestD2 = d2; bestIdx = i; }
    }
  }
  return stopAtXZ ? pts.slice(0, Math.max(2, bestIdx + 1)) : pts;
}

function appendPolyline(dst, src) {
  for (const pt of src) {
    if (!dst.length || Math.hypot(pt[0] - dst[dst.length - 1][0], pt[1] - dst[dst.length - 1][1]) > 0.25) {
      dst.push(pt);
    }
  }
}

function bezierFilletPts(p0, t0, p2, t2, steps = 6) {
  const det = t0[0] * (-t2[1]) - t0[1] * (-t2[0]);
  let c1x = 0.5 * (p0[0] + p2[0]);
  let c1z = 0.5 * (p0[1] + p2[1]);
  if (Math.abs(det) > 0.18) {
    const rx = p2[0] - p0[0], rz = p2[1] - p0[1];
    const a = (rx * (-t2[1]) - rz * (-t2[0])) / det;
    const maxReach = Math.hypot(rx, rz) * 1.15;
    if (a > 0 && a < maxReach) {
      c1x = p0[0] + t0[0] * a;
      c1z = p0[1] + t0[1] * a;
    }
  }
  const out = [];
  for (let k = 1; k < steps; k++) {
    const u = k / steps, iu = 1 - u;
    out.push([
      iu * iu * p0[0] + 2 * iu * u * c1x + u * u * p2[0],
      iu * iu * p0[1] + 2 * iu * u * c1z + u * u * p2[1]
    ]);
  }
  return out;
}

/**
 * Builds the Campus Ring two-way boulevard network (`ringCCW` outer lane, `ringCW` inner lane)
 * plus the exact AN PHIM HQ Arrival horseshoe drop-off curve (`road:HQ-arrival`) so every project
 * car automatically picks the SHORTEST two-way path between AN PHIM HQ and its project district!
 */
function buildCampusRingNetwork(roadPlan, lateral = 1.95, step = 1.4) {
  const ringCurve = campusRingCurve(roadPlan);
  const ringCCW = buildClosedRingLane(ringCurve, -1, lateral, step); // Outer lane: S(East) -> E(North) -> N(West) -> W(South)
  const ringCW  = buildClosedRingLane(ringCurve,  1, lateral, step); // Inner lane: S(West) -> W(North) -> N(East) -> E(South)

  const a = roadPlan?.arrival;
  if (!a || !a.turnRadius || !a.centerXZ) {
    return { ringCCW, ringCW, ringFullWithHq: ringCCW, hqPts: null, hqDropoffXZ: null, r: 7, lateral };
  }

  const r = a.turnRadius;
  const zc = a.centerXZ[1];
  const front = zc - r; // 17.5 (exact HQ dropoff apex!)
  const hqCurve = new T.CurvePath();
  if (roadPlan.flowingArrival) {
    hqCurve.add(new T.CubicBezierCurve3(new T.Vector3(-r, 0, 36), new T.Vector3(-r, 0, 27), new T.Vector3(-r, 0, front), new T.Vector3(0, 0, front)));
    hqCurve.add(new T.CubicBezierCurve3(new T.Vector3(0, 0, front), new T.Vector3(r, 0, front), new T.Vector3(r, 0, 27), new T.Vector3(r, 0, 36)));
  } else {
    const k = 0.5522847498;
    hqCurve.add(new T.LineCurve3(new T.Vector3(-r, 0, 36), new T.Vector3(-r, 0, zc)));
    hqCurve.add(new T.CubicBezierCurve3(new T.Vector3(-r, 0, zc), new T.Vector3(-r, 0, zc - k * r), new T.Vector3(-k * r, 0, front), new T.Vector3(0, 0, front)));
    hqCurve.add(new T.CubicBezierCurve3(new T.Vector3(0, 0, front), new T.Vector3(k * r, 0, front), new T.Vector3(r, 0, zc - k * r), new T.Vector3(r, 0, zc)));
    hqCurve.add(new T.LineCurve3(new T.Vector3(r, 0, zc), new T.Vector3(r, 0, 36)));
  }

  // Exact HQ horseshoe arch inside z <= 31.8 (passes cleanly through both gate pillars & apex [0, 17.5]!)
  const rawHq = sampleCurvePts(hqCurve, 1.0);
  const hqPts = rawHq.filter(p => p[1] <= 31.8);
  const hqDropoffXZ = a.dropoffXZ ? [a.dropoffXZ[0], a.dropoffXZ[1]] : [0, front];
  // Exact world XZ centers of the 3 painted HQ drop-off bays in true 1-way FIFO order:
  // Bay 0 = Frontmost (East, +6.1m) -> Bay 1 = Center (HQ Stairs, 0.0m) -> Bay 2 = Rear (West, -6.1m)
  const hqCurveLen = hqCurve.getLength();
  const hqMid = hqCurveLen * 0.5;
  const hqBayXZs = [hqMid + 6.1, hqMid, hqMid - 6.1].map(sBay => {
    const pt = hqCurve.getPointAt(T.MathUtils.clamp(sBay / hqCurveLen, 0.01, 0.99));
    return [pt.x, pt.z];
  });

  // Full Campus Ring loop through HQ (used ONLY for Internal AN PHIM projects!)
  let ringFullWithHq = ringCCW;
  if (hqPts.length >= 6) {
    const ringLen = ringCCW.len;
    const sEnter = ringCCW.closestS(-r - 5.6, 36 + lateral);
    const sLeave = ringCCW.closestS( r + 5.6, 36 + lateral);
    const mainSpan = ((sEnter - sLeave) % ringLen + ringLen) % ringLen;
    const loopPts = [];
    const tmpP = new T.Vector3(), tmpF = new T.Vector3();
    const mainSteps = Math.max(48, Math.ceil(mainSpan / step));
    for (let i = 0; i <= mainSteps; i++) {
      ringCCW.sample(sLeave + (i / mainSteps) * mainSpan, tmpP, tmpF);
      loopPts.push([tmpP.x, tmpP.z]);
    }
    ringCCW.sample(sEnter, tmpP, tmpF);
    appendPolyline(loopPts, bezierFilletPts([tmpP.x, tmpP.z], [tmpF.x, tmpF.z], hqPts[0], [0, -1], 6));
    appendPolyline(loopPts, hqPts);
    ringCCW.sample(sLeave, tmpP, tmpF);
    appendPolyline(loopPts, bezierFilletPts(hqPts[hqPts.length - 1], [0, 1], [tmpP.x, tmpP.z], [tmpF.x, tmpF.z], 6));
    ringFullWithHq = createLoopSampler(loopPts);
    ringFullWithHq.hqDropoffXZ = hqDropoffXZ;
    ringFullWithHq.hqStopS = ringFullWithHq.closestS(hqDropoffXZ[0], hqDropoffXZ[1]);
    ringFullWithHq.hqBayStopS = hqBayXZs.map(([bx, bz]) => ringFullWithHq.closestS(bx, bz));
  }

  return { ringCCW, ringCW, ringFullWithHq, hqPts, hqDropoffXZ, hqBayXZs, r, lateral };
}

function appendRingArc(dst, ring, sStart, sEnd, step = 1.6) {
  const len = ring.len;
  const span = ((sEnd - sStart) % len + len) % len;
  if (span < 0.5 || span > len - 0.5) return;
  const n = Math.max(4, Math.ceil(span / step));
  const p = new T.Vector3(), f = new T.Vector3();
  for (let i = 0; i <= n; i++) {
    ring.sample(sStart + (i / n) * span, p, f);
    appendPolyline(dst, [[p.x, p.z]]);
  }
}

/**
 * Stitches the TRUE SHORTEST-PATH two-way shuttle loop between AN PHIM HQ and a project's District & Lot!
 * - Automatically compares Eastbound (CCW outer) vs Westbound (CW inner) distance from HQ to the district's
 *   Campus Ring junction and uses ONLY the shortest side of Campus Ring (ZERO wasted laps around Campus!).
 * - Keeps the HQ Arrival horseshoe strictly one-way (Left Gate -> 2s stop at HQ steps -> Right Gate).
 */
function buildCampusToDistrictLoop(campusNet, spineCenterPts, { laneOffset = 1.40, beachLoopPts = null, projectStopXZ = null, projectStopDir = null } = {}) {
  if (!campusNet?.ringCCW || !spineCenterPts || spineCenterPts.length < 2) {
    return campusNet?.ringFullWithHq || campusNet?.ringCCW;
  }

  const { ringCCW, ringCW, hqPts, hqDropoffXZ, hqBayXZs, r, lateral } = campusNet;
  const jx = spineCenterPts[0][0], jz = spineCenterPts[0][1];

  // Compare shortest arc distance from HQ South Gate to Junction J along East (CCW) vs West (CW)
  const sHqEastStart = ringCCW.closestS( r + 5.4, 36 + lateral);
  const sHqWestStart = ringCW.closestS(  r - 5.2, 36 - lateral);
  const sJ_ccw = ringCCW.closestS(jx, jz);
  const sJ_cw  = ringCW.closestS(jx, jz);
  const distEast = ((sJ_ccw - sHqEastStart) % ringCCW.len + ringCCW.len) % ringCCW.len;
  const distWest = ((sJ_cw  - sHqWestStart) % ringCW.len  + ringCW.len)  % ringCW.len;
  const useEast = distEast <= distWest;

  const outRing = useEast ? ringCCW : ringCW;
  const retRing = useEast ? ringCW  : ringCCW;
  const sJ_out  = useEast ? sJ_ccw  : sJ_cw;
  const sJ_ret  = useEast ? sJ_cw   : sJ_ccw;

  // Trim start of highway spine cleanly outside Campus Ring curb (extra clearance for shallow tangential branches)
  const tmpP = new T.Vector3(), tmpF = new T.Vector3();
  outRing.sample(sJ_out, tmpP, tmpF);
  const sProbe = spineCenterPts[Math.min(4, spineCenterPts.length - 1)];
  const spDx = sProbe[0] - jx, spDz = sProbe[1] - jz;
  const spLen = Math.hypot(spDx, spDz) || 1;
  const isTangential = Math.abs(tmpF.x * (spDx / spLen) + tmpF.z * (spDz / spLen)) > 0.65;
  const trimDist = isTangential ? 9.5 : 4.8;

  let startIdx = 0;
  for (let i = 0; i < spineCenterPts.length - 1; i++) {
    if (Math.hypot(spineCenterPts[i][0] - jx, spineCenterPts[i][1] - jz) >= trimDist) {
      startIdx = i;
      break;
    }
  }
  const spine = spineCenterPts.slice(startIdx);
  if (spine.length < 2) return campusNet.ringFullWithHq;

  const m = spine.length;
  const fwd = new Array(m);
  for (let i = 0; i < m; i++) {
    const prev = spine[Math.max(0, i - 1)];
    const next = spine[Math.min(m - 1, i + 1)];
    const dx = next[0] - prev[0], dz = next[1] - prev[1];
    const l = Math.hypot(dx, dz) || 1;
    fwd[i] = [dx / l, dz / l];
  }

  const rawOut = new Array(m);
  const rawRet = new Array(m);
  for (let i = 0; i < m; i++) {
    const [fx, fz] = fwd[i];
    const rx = -fz, rz = fx;
    rawOut[i] = [spine[i][0] + rx * laneOffset, spine[i][1] + rz * laneOffset];
    rawRet[m - 1 - i] = [spine[i][0] - rx * laneOffset, spine[i][1] - rz * laneOffset];
  }

  // Eliminate inside-corner bowtie fold-backs at sharp 90° highway junctions (e.g. East Bridge [130, 15] Y-fork!)
  const cleanOffsetLane = (pts, dirFn) => {
    const out = [pts[0]];
    for (let i = 1; i < pts.length; i++) {
      const prev = out[out.length - 1];
      const dx = pts[i][0] - prev[0], dz = pts[i][1] - prev[1];
      const [rfx, rfz] = dirFn(i);
      if (dx * rfx + dz * rfz <= 0.05) continue; // skip folded-back inside-corner vertex!
      out.push(pts[i]);
    }
    return out.length >= 2 ? out : pts;
  };
  const outLane = cleanOffsetLane(rawOut, i => fwd[i]);
  const retLane = cleanOffsetLane(rawRet, i => {
    const k = m - 1 - i;
    return [-fwd[k][0], -fwd[k][1]];
  });

  const loopPts = [];

  // 1. HQ Arrival Horseshoe (Left Gate -> 2s stop at [0, 17.5] -> Right Gate)
  if (hqPts && hqPts.length >= 6) {
    appendPolyline(loopPts, hqPts);
  }

  // 2. Exit Right HQ Gate -> shortest-side Campus Ring outbound lane -> District junction J
  const sOutFromHq = useEast
    ? ringCCW.closestS( r + 5.4, 36 + lateral)  // Eastbound outer lane (+12.4, 37.95)
    : ringCW.closestS(  r - 5.4, 36 - lateral); // Westbound inner lane (+1.6, 34.05)
  const sExit = ((sJ_out - 4.6) % outRing.len + outRing.len) % outRing.len;

  if (hqPts && hqPts.length >= 6) {
    outRing.sample(sOutFromHq, tmpP, tmpF);
    appendPolyline(loopPts, bezierFilletPts(hqPts[hqPts.length - 1], [0, 1], [tmpP.x, tmpP.z], [tmpF.x, tmpF.z], 6));
  }
  appendRingArc(loopPts, outRing, sOutFromHq, sExit, 1.6);

  // 3. Smooth exit fillet from Campus Ring -> Highway Outbound Right Lane
  outRing.sample(sExit, tmpP, tmpF);
  appendPolyline(loopPts, bezierFilletPts([tmpP.x, tmpP.z], [tmpF.x, tmpF.z], outLane[0], fwd[0], 6));

  // 4. Outbound Highway + District Internal Road -> Project's exact Lot
  const outStartIdx = loopPts.length;
  appendPolyline(loopPts, outLane);

  // 5. Turnaround at Project Lot (or scenic beach loop for closed-loop districts like Clevergroup)
  const farTurnIdx = loopPts.length;
  if (beachLoopPts && beachLoopPts.length >= 6) {
    appendPolyline(loopPts, beachLoopPts);
  } else {
    const [ex, ez] = spine[m - 1];
    const [efx, efz] = fwd[m - 1];
    const erx = -efz, erz = efx;
    for (let k = 1; k < 10; k++) {
      const ang = (k / 10) * Math.PI;
      const cA = Math.cos(ang), sA = Math.sin(ang);
      loopPts.push([
        ex + (erx * cA + efx * sA) * laneOffset,
        ez + (erz * cA + efz * sA) * laneOffset
      ]);
    }
  }

  // 6. Return Highway back toward Campus Ring
  appendPolyline(loopPts, retLane);

  // 7. Smooth merge fillet onto shortest-side Campus Ring return lane (opposite lane of outbound!) -> straight back to HQ!
  const sMerge = ((sJ_ret + 4.8) % retRing.len + retRing.len) % retRing.len;
  const sRetToHq = useEast
    ? ringCW.closestS( -r + 5.4, 36 - lateral)  // Westbound inner lane arriving at (-1.6, 34.05) -> right turn into Left Gate!
    : ringCCW.closestS(-r - 5.4, 36 + lateral); // Eastbound outer lane arriving at (-12.4, 37.95) -> left turn into Left Gate!

  const retEndFwd = [-fwd[0][0], -fwd[0][1]];
  retRing.sample(sMerge, tmpP, tmpF);
  appendPolyline(loopPts, bezierFilletPts(retLane[retLane.length - 1], retEndFwd, [tmpP.x, tmpP.z], [tmpF.x, tmpF.z], 6));
  appendRingArc(loopPts, retRing, sMerge, sRetToHq, 1.6);

  // 8. Smooth entry fillet into Left HQ Gate Pillar
  if (hqPts && hqPts.length >= 6) {
    retRing.sample(sRetToHq, tmpP, tmpF);
    appendPolyline(loopPts, bezierFilletPts([tmpP.x, tmpP.z], [tmpF.x, tmpF.z], hqPts[0], [0, -1], 6));
  }

  const sampler = createLoopSampler(loopPts);
  const outPt = loopPts[Math.min(outStartIdx, loopPts.length - 1)];
  const farPt = loopPts[Math.min(farTurnIdx, loopPts.length - 1)];
  sampler.outStartS = sampler.closestS(outPt[0], outPt[1]);
  sampler.farTurnS  = sampler.closestS(farPt[0], farPt[1]);
  sampler.shortestSide = useEast ? 'east' : 'west';
  // Exact 5s project drop-off stop right in front of the project's exact lot (lane- & direction-aligned!)
  if (projectStopXZ) {
    sampler.projectStopS = projectStopDir
      ? sampler.closestSAligned(projectStopXZ[0], projectStopXZ[1], projectStopDir[0], projectStopDir[1])
      : sampler.closestS(projectStopXZ[0], projectStopXZ[1]);
  } else {
    sampler.projectStopS = ((sampler.farTurnS - 2.6) % sampler.len + sampler.len) % sampler.len;
  }
  if (hqDropoffXZ) {
    const [hx, hz] = hqDropoffXZ;
    const sHq = sampler.closestS(hx, hz);
    const hp = new T.Vector3(), hf = new T.Vector3();
    sampler.sample(sHq, hp, hf);
    if (Math.hypot(hp.x - hx, hp.z - hz) < 2.0) {
      sampler.hqDropoffXZ = [hx, hz];
      sampler.hqStopS = sHq;
      if (Array.isArray(hqBayXZs) && hqBayXZs.length === 3) {
        sampler.hqBayStopS = hqBayXZs.map(([bx, bz]) => sampler.closestS(bx, bz));
      }
    }
  }
  return sampler;
}

function makeCarShadowTexture() {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 128;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(32, 64, 6, 32, 64, 58);
  g.addColorStop(0.0, 'rgba(10,14,20,0.46)');
  g.addColorStop(0.55, 'rgba(10,14,20,0.28)');
  g.addColorStop(1.0, 'rgba(10,14,20,0.00)');
  ctx.save();
  ctx.scale(0.62, 1.0);
  ctx.translate(19.6, 0);
  ctx.fillStyle = g;
  ctx.fillRect(-30, 0, 128, 128);
  ctx.restore();
  const tex = new T.CanvasTexture(c);
  tex.colorSpace = T.SRGBColorSpace;
  return tex;
}

/**
 * 2. Kenney Car Kit GLB Fleet (8 curated real 3D models, 1 shared colormap material, spinning wheels,
 *    exact headlight/brake-light lenses, and 2 REAL SpotLight headlights with ZERO hood leak!)
 */
const _vehicleLoader = new GLTFLoader();
const _vehicleProtoCache = new Map();
let _sharedKenneyCarMat = null;

// Exact front/rear bumper, rear wheel contact, and headlight/taillight coordinates measured from Kenney GLB vertices (+Z forward, minY = 0)
const VEHICLE_SPECS = {
  'sedan':            { scale: 1.06, hl: [0.42, 0.64, 1.24], tl: [0.42, 0.60, -1.29], rw: [0.46, -0.66], spotZ: 1.35, shadow: [1.92, 3.05] },
  'sedan-sports':     { scale: 1.12, hl: [0.42, 0.58, 1.24], tl: [0.46, 0.55, -1.29], rw: [0.46, -0.66], spotZ: 1.34, shadow: [1.84, 3.15] },
  'suv':              { scale: 1.06, hl: [0.42, 0.64, 1.34], tl: [0.48, 0.60, -1.22], rw: [0.46, -0.56], spotZ: 1.44, shadow: [1.94, 3.20] },
  'suv-luxury':       { scale: 1.06, hl: [0.40, 0.50, 1.44], tl: [0.44, 0.74, -1.41], rw: [0.46, -0.71], spotZ: 1.54, shadow: [1.94, 3.35] },
  'hatchback-sports': { scale: 1.12, hl: [0.44, 0.54, 1.39], tl: [0.46, 0.78, -1.40], rw: [0.46, -0.81], spotZ: 1.49, shadow: [1.84, 3.45] },
  'taxi':             { scale: 1.06, hl: [0.42, 0.64, 1.34], tl: [0.42, 0.64, -1.40], rw: [0.46, -0.76], spotZ: 1.44, shadow: [1.94, 3.25] },
  'delivery':         { scale: 1.04, hl: [0.42, 0.64, 1.59], tl: [0.54, 0.45, -1.65], rw: [0.46, -0.61], spotZ: 1.69, shadow: [1.96, 3.70] },
  'van':              { scale: 1.06, hl: [0.44, 0.64, 1.34], tl: [0.42, 0.64, -1.40], rw: [0.46, -0.76], spotZ: 1.44, shadow: [1.94, 3.25] }
};

const DRIVING_WHEEL_NAMES = new Set([
  'wheel-front-left',
  'wheel-front-right',
  'wheel-back-left',
  'wheel-back-right'
]);

function loadVehicleProto(modelKey) {
  if (_vehicleProtoCache.has(modelKey)) return _vehicleProtoCache.get(modelKey);
  const url = `./assets/models/vehicles/${modelKey}.glb`;
  const p = new Promise(resolve => {
    _vehicleLoader.load(url, gltf => {
      const scene = gltf?.scene;
      if (!scene) { resolve(null); return; }
      scene.updateMatrixWorld(true);
      // Share ONE WebGPU-ready PBR node material across all 8 Kenney vehicles (1 shader pipeline, 1 texture copy!)
      const disposed = new Set();
      scene.traverse(o => {
        if (!o.isMesh) return;
        o.castShadow = false;
        o.receiveShadow = true;
        const srcMat = Array.isArray(o.material) ? o.material[0] : o.material;
        if (!_sharedKenneyCarMat) {
          const map = srcMat?.map || null;
          if (map) {
            map.colorSpace = T.SRGBColorSpace;
            map.needsUpdate = true;
          }
          _sharedKenneyCarMat = new T.MeshStandardNodeMaterial({
            color: 0xffffff,
            map,
            roughness: 0.44,
            metalness: 0.12,
            side: T.DoubleSide
          });
          // Protect shared car material from scene material deduplicators / orphan disposal!
          _sharedKenneyCarMat.userData = { notLamp: true, noDedup: true, dynamicMaterial: true };
          if (srcMat && srcMat !== _sharedKenneyCarMat) disposed.add(srcMat);
        } else if (srcMat && srcMat !== _sharedKenneyCarMat && !disposed.has(srcMat)) {
          if (srcMat.map && srcMat.map !== _sharedKenneyCarMat.map) srcMat.map.dispose();
          disposed.add(srcMat);
        }
        o.material = _sharedKenneyCarMat;
        o.visible = true;
        o.frustumCulled = false;
      });
      for (const m of disposed) m.dispose?.();
      resolve(scene);
    }, undefined, err => {
      console.warn(`[campus-life] Failed to load vehicle GLB ${url}:`, err);
      resolve(null);
    });
  });
  _vehicleProtoCache.set(modelKey, p);
  return p;
}

function buildTrafficVehicleRig(modelKey, sharedMats) {
  const spec = VEHICLE_SPECS[modelKey] || VEHICLE_SPECS.sedan;
  const s = spec.scale;

  const root = new T.Group();
  root.name = `campus-vehicle-${modelKey}`;
  root.userData.keepInArrivalZone = true;
  root.userData.isTrafficVehicle = true;
  root.userData.notLamp = true;

  // Slot that receives the cloned Kenney GLB once loaded (~15-30ms async, 0 Frame-1 stall!)
  const modelSlot = new T.Group();
  modelSlot.name = 'vehicle-glb-slot';
  root.add(modelSlot);

  // Soft grounded contact shadow sized to this vehicle's footprint
  let shadowMesh = null;
  if (sharedMats.shadowMat) {
    shadowMesh = new T.Mesh(sharedMats.shadowGeo, sharedMats.shadowMat);
    shadowMesh.scale.set(spec.shadow[0], spec.shadow[1], 1);
    shadowMesh.position.set(0, 0.025, 0);
    shadowMesh.rotation.x = -Math.PI / 2;
    shadowMesh.renderOrder = 2;
    shadowMesh.visible = false;
    root.add(shadowMesh);
  }

  // Per-car LED Headlight & Brake/Taillight lenses (`notLamp: true` keeps day-night static scanner away!)
  const headMat = new T.MeshStandardNodeMaterial({
    color: 0xffffff,
    emissive: 0xfff5d8,
    emissiveIntensity: 0.28,
    roughness: 0.14
  });
  headMat.userData = { noDedup: true, dynamicMaterial: true, notLamp: true };

  const tailMat = new T.MeshStandardNodeMaterial({
    color: 0xb91c1c,
    emissive: 0xff2828,
    emissiveIntensity: 0.35,
    roughness: 0.22
  });
  tailMat.userData = { noDedup: true, dynamicMaterial: true, notLamp: true };

  const [hlX, hlY, hlZ] = spec.hl;
  const [tlX, tlY, tlZ] = spec.tl;
  const lensMeshes = [];
  const spotLights = [];

  for (const sign of [-1, 1]) {
    const hl = new T.Mesh(sharedMats.lampGeo, headMat);
    hl.position.set(sign * hlX * s, hlY * s, hlZ * s + 0.015);
    hl.visible = false;
    root.add(hl);
    lensMeshes.push(hl);

    const tl = new T.Mesh(sharedMats.lampGeo, tailMat);
    tl.position.set(sign * tlX * s, tlY * s, tlZ * s - 0.015);
    tl.visible = false;
    root.add(tl);
    lensMeshes.push(tl);

    // Mount SpotLight strictly IN FRONT of the front bumper (spec.spotZ * s)
    // so light projects cleanly FORWARD onto the asphalt (ZERO light leaking onto hood, windshield, or underbody!).
    // Mobile Edition: skip 24+ per-car SpotLights to avoid WebGL2 unrolled shader bloat & 50s boot stalls (emissive lenses stay!).
    if (!globalThis.__ANPHIM_MOBILE__) {
      const sx = sign * hlX * s;
      const sz = spec.spotZ * s;
      const spot = new T.SpotLight(0xfff4d6, 0, 22, 0.68, 0.76, 1.45);
      spot.name = sign < 0 ? 'campus-ev-spot-left' : 'campus-ev-spot-right';
      spot.castShadow = false;
      spot.position.set(sx, hlY * s, sz);
      spot.target.position.set(sx * 1.15, -0.55, sz + 5.8);
      root.add(spot, spot.target);
      spotLights.push(spot);
    }
  }

  const rig = {
    root,
    modelSlot,
    wheels: [],
    frontWheels: [],
    wheelScale: s,
    rearWheelLocal: [(spec.rw?.[0] ?? 0.46) * s, (spec.rw?.[1] ?? -0.70) * s],
    ready: false,
    headMat,
    tailMat,
    spotLights
  };

  // Protect initial rig nodes
  root.traverse(o => {
    o.userData.keepInArrivalZone = true;
    o.userData.isTrafficVehicle = true;
    o.userData.notLamp = true;
  });

  // Async GLB hydrate
  loadVehicleProto(modelKey).then(proto => {
    if (!proto) return;
    const clone = proto.clone(true);
    clone.scale.setScalar(s);
    clone.updateMatrixWorld(true);
    const box = new T.Box3().setFromObject(clone);
    if (!box.isEmpty()) clone.position.y -= box.min.y;

    clone.traverse(o => {
      o.userData.keepInArrivalZone = true;
      o.userData.isTrafficVehicle = true;
      o.userData.notLamp = true;
      o.userData.noDedup = true;
      o.userData.dynamicMaterial = true;
      if (o.isMesh) {
        o.castShadow = false;
        o.receiveShadow = true;
        o.visible = true;
        o.frustumCulled = false;
        if (_sharedKenneyCarMat) o.material = _sharedKenneyCarMat;
      }
      if (DRIVING_WHEEL_NAMES.has(o.name)) {
        o.rotation.order = 'YXZ';
        rig.wheels.push(o);
        if (o.name === 'wheel-front-left' || o.name === 'wheel-front-right') {
          rig.frontWheels.push(o);
        }
      }
    });

    modelSlot.add(clone);
    if (shadowMesh) shadowMesh.visible = true;
    for (const lm of lensMeshes) lm.visible = true;
    rig.ready = true;
    root.userData.glbReady = true;
  });

  return rig;
}

const ALL_VEHICLE_MODELS = [
  'sedan-sports', 'suv-luxury', 'hatchback-sports', 'taxi',
  'delivery', 'suv', 'sedan', 'van'
];

// District-flavored model rotation so each client district gets realistic varied vehicles
const DISTRICT_MODEL_PALETTE = {
  'film-studio': ['delivery', 'van', 'sedan-sports', 'suv-luxury'],
  'k87k':        ['suv', 'suv-luxury', 'van', 'sedan'],
  'vistax':      ['sedan-sports', 'suv-luxury', 'van', 'hatchback-sports', 'taxi', 'sedan'],
  '9kolor':      ['hatchback-sports', 'sedan-sports', 'van', 'suv'],
  'clevergroup': ['suv-luxury', 'hatchback-sports', 'taxi', 'sedan'],
  'inverse':     ['sedan', 'taxi', 'van', 'sedan-sports'],
  'f35story':    ['sedan', 'suv', 'delivery', 'sedan-sports']
};

function hashString(str) {
  let h = 2166136261 >>> 0;
  const s = String(str || '');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function normClientKey(v) {
  return String(v || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '');
}

/**
 * Creates the full Living World system:
 *  1. GPU Instanced Night Fireflies (1 draw call, 0 ms by day)
 *  2. Project-Driven Commuter Traffic:
 *     - EXACTLY 1 Kenney GLB vehicle per active running project (`status === 'Đang làm'`)
 *     - Each vehicle commutes seamlessly from AN PHIM Campus Ring out to its project's Client District & exact Lot, then back!
 *     - Global 3D anti-collision + anti-deadlock roundabout priority + pooled rigs (0 WebGPU shader recompiles!).
 */
export function createCampusLife(scene, terrain, L, roads = null) {
  const root = new T.Group();
  root.name = 'anphim-campus-life';
  root.userData.keepInArrivalZone = true;
  root.userData.isTrafficVehicle = true;
  root.userData.notLamp = true;
  scene.add(root);

  // Exact road surface height including bridge decks (identical to client-districts.js:598!)
  const roadYAt = (x, z) => Math.max(
    terrain?.height ? terrain.height(x, z) : 0,
    terrain?.world?.deck ? terrain.world.deck(x, z) : -Infinity
  ) + 0.075;

  // --- 1. NIGHT FIREFLIES, TWIN REAR-WHEEL TRAILS, HQ NIGHT CENTERPIECE, WILDFLOWERS & WALKERS ---
  const fireflies = buildFireflies(terrain);
  root.add(fireflies.mesh);
  const smokeTrails = buildCarSmokeTrails();
  root.add(smokeTrails.mesh);
  const hqBeacon = buildHqNightCenterpiece(scene, L);
  root.add(hqBeacon.group);
  const wildflowers = buildCampusWildflowers(terrain, L);
  root.add(wildflowers.mesh);
  const walkers = buildCampusWalkers(terrain, L, roads);
  root.add(walkers.group);

  // --- 1f. INTERACTIVE 3D STAFF WORKFLOW ROUTE OVERLAY (Zero draw calls until clicked, zero shader recompiles!) ---
  const routeOverlay = (() => {
    const grp = new T.Group();
    grp.name = 'staff-workflow-route-overlay';
    grp.visible = false;
    grp.userData.keepInArrivalZone = true;
    grp.userData.notLamp = true;
    root.add(grp);

    const uFlowTime   = uniform(0);
    const uAccentCol  = uniform(new T.Color(0x1f6e65));
    const uFade       = uniform(0);

    // 1. Subtle dashed full-loop ribbon showing ALL legs of the staff member's operational circuit
    const loopMat = new T.MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      side: T.DoubleSide,
      toneMapped: false,
      polygonOffset: true,
      polygonOffsetFactor: -5,
      polygonOffsetUnits: -5
    });
    loopMat.userData = { notLamp: true, noDedup: true, dynamicMaterial: true };
    loopMat.colorNode = Fn(() => {
      const u = uv();
      const edge = smoothstep(0.0, 0.22, u.x).mul(smoothstep(1.0, 0.78, u.x));
      return mix(uAccentCol, vec3(0.98, 0.96, 0.91), float(0.28).mul(edge));
    })();
    loopMat.opacityNode = Fn(() => {
      const u = uv();
      const edge = smoothstep(0.0, 0.24, u.x).mul(smoothstep(1.0, 0.76, u.x));
      const dash = smoothstep(0.18, 0.30, fract(u.y.mul(0.85).sub(uFlowTime.mul(0.35))))
        .mul(smoothstep(0.86, 0.74, fract(u.y.mul(0.85).sub(uFlowTime.mul(0.35)))));
      return edge.mul(float(0.18).add(dash.mul(0.34))).mul(uFade);
    })();

    // 2. Bright animated flowing chevron ribbon on the staff member's CURRENT active leg (from -> to)
    const activeMat = new T.MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      side: T.DoubleSide,
      toneMapped: false,
      polygonOffset: true,
      polygonOffsetFactor: -6,
      polygonOffsetUnits: -6
    });
    activeMat.userData = { notLamp: true, noDedup: true, dynamicMaterial: true };
    activeMat.colorNode = Fn(() => {
      const u = uv();
      const cx = abs(u.x.sub(0.5)).mul(2.0); // 0 at center, 1 at edge
      // Forward-pointing chevron wave scrolling along +uv.y
      const chevPhase = fract(u.y.mul(0.68).sub(uFlowTime.mul(1.45)).add(cx.mul(0.38)));
      const chev = smoothstep(0.12, 0.28, chevPhase).mul(smoothstep(0.64, 0.44, chevPhase));
      const cream = vec3(0.99, 0.97, 0.92);
      return mix(uAccentCol.mul(1.18), cream, chev.mul(0.78));
    })();
    activeMat.opacityNode = Fn(() => {
      const u = uv();
      const edge = smoothstep(0.0, 0.16, u.x).mul(smoothstep(1.0, 0.84, u.x));
      const cx = abs(u.x.sub(0.5)).mul(2.0);
      const chevPhase = fract(u.y.mul(0.68).sub(uFlowTime.mul(1.45)).add(cx.mul(0.38)));
      const chev = smoothstep(0.10, 0.26, chevPhase).mul(smoothstep(0.68, 0.46, chevPhase));
      return edge.mul(float(0.46).add(chev.mul(0.46))).mul(uFade);
    })();

    // 3. Crisp ground waypoint rings at each department stop + tracking ring under the clicked staff member
    const ringGeo = new T.RingGeometry(0.62, 0.92, 28);
    ringGeo.rotateX(-Math.PI / 2);
    const destRingGeo = new T.RingGeometry(0.74, 1.12, 32);
    destRingGeo.rotateX(-Math.PI / 2);
    const selfRingGeo = new T.RingGeometry(0.52, 0.76, 28);
    selfRingGeo.rotateX(-Math.PI / 2);

    const makeRingMat = (bright = false) => {
      const m = new T.MeshBasicNodeMaterial({
        transparent: true,
        depthWrite: false,
        side: T.DoubleSide,
        toneMapped: false,
        polygonOffset: true,
        polygonOffsetFactor: -7,
        polygonOffsetUnits: -7
      });
      m.userData = { notLamp: true, noDedup: true, dynamicMaterial: true };
      m.colorNode = bright ? mix(uAccentCol.mul(1.25), vec3(0.99, 0.96, 0.88), float(0.42)) : uAccentCol;
      m.opacityNode = float(bright ? 0.92 : 0.56).mul(uFade);
      return m;
    };
    const stopRingMat = makeRingMat(false);
    const destRingMat = makeRingMat(true);

    const loopMesh = new T.Mesh(new T.BufferGeometry(), loopMat);
    const activeMesh = new T.Mesh(new T.BufferGeometry(), activeMat);
    const selfRing = new T.Mesh(selfRingGeo, destRingMat);
    for (const m of [loopMesh, activeMesh, selfRing]) {
      m.frustumCulled = false;
      m.renderOrder = 14;
      m.userData.keepInArrivalZone = true;
      m.userData.notLamp = true;
      grp.add(m);
    }
    activeMesh.renderOrder = 15;
    selfRing.renderOrder = 16;

    const MAX_STOP_RINGS = 10;
    const stopRings = [];
    for (let i = 0; i < MAX_STOP_RINGS; i++) {
      const rm = new T.Mesh(ringGeo, stopRingMat);
      rm.visible = false;
      rm.frustumCulled = false;
      rm.renderOrder = 15;
      rm.userData.keepInArrivalZone = true;
      rm.userData.notLamp = true;
      grp.add(rm);
      stopRings.push(rm);
    }
    const destRing = new T.Mesh(destRingGeo, destRingMat);
    destRing.visible = false;
    destRing.frustumCulled = false;
    destRing.renderOrder = 16;
    destRing.userData.keepInArrivalZone = true;
    destRing.userData.notLamp = true;
    grp.add(destRing);

    const sampleY = (x, z, lift) => (terrain?.height ? terrain.height(x, z) : 0) + lift;

    function buildRibbonGeometry(legList, halfW, yLift) {
      const pos = [];
      const uvs = [];
      const idx = [];
      let vBase = 0;
      for (const leg of legList) {
        const pts = leg?.pts;
        if (!pts || pts.length < 2) continue;
        // Resample densely every ~0.85m so ribbon hugs stairs & gentle slopes smoothly with zero clipping!
        const dense = [];
        const denseArc = [];
        let acc = 0;
        for (let i = 0; i < pts.length; i++) {
          const p = pts[i];
          if (i === 0) {
            dense.push(p); denseArc.push(0);
          } else {
            const prev = pts[i - 1];
            const d = Math.hypot(p[0] - prev[0], p[1] - prev[1]);
            const subs = Math.max(1, Math.ceil(d / 0.85));
            for (let k = 1; k <= subs; k++) {
              const t = k / subs;
              dense.push([prev[0] + (p[0] - prev[0]) * t, prev[1] + (p[1] - prev[1]) * t]);
              denseArc.push(acc + d * t);
            }
            acc += d;
          }
        }
        for (let i = 0; i < dense.length; i++) {
          const prev = dense[Math.max(0, i - 1)];
          const next = dense[Math.min(dense.length - 1, i + 1)];
          let tx = next[0] - prev[0], tz = next[1] - prev[1];
          const m = Math.hypot(tx, tz) || 1;
          tx /= m; tz /= m;
          const rx = -tz, rz = tx;
          const lx = dense[i][0] - rx * halfW, lz = dense[i][1] - rz * halfW;
          const rxp = dense[i][0] + rx * halfW, rzp = dense[i][1] + rz * halfW;
          const ly = sampleY(lx, lz, yLift);
          const ry = sampleY(rxp, rzp, yLift);
          pos.push(lx, ly, lz, rxp, ry, rzp);
          uvs.push(0, denseArc[i], 1, denseArc[i]);
          if (i > 0) {
            const a = vBase + (i - 1) * 2;
            const b = a + 1;
            const c = a + 2;
            const d = a + 3;
            idx.push(a, c, b, b, c, d);
          }
        }
        vBase += dense.length * 2;
      }
      const g = new T.BufferGeometry();
      g.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
      g.setAttribute('uv', new T.Float32BufferAttribute(uvs, 2));
      g.setIndex(idx);
      return g;
    }

    let currentWalker = null;
    let currentLegIdx = -1;
    let showUntil = 0;

    function rebuildForWalker(w) {
      if (!w || !w.legs?.length) return;
      currentWalker = w;
      currentLegIdx = w.legIdx;
      uAccentCol.value.setHex(w.accent || 0x1f6e65);

      const allLegs = w.legs.map(item => item.leg).filter(Boolean);
      const curLeg = w.legs[w.legIdx]?.leg || allLegs[0];

      loopMesh.geometry?.dispose?.();
      loopMesh.geometry = buildRibbonGeometry(allLegs, 0.24, 0.11);

      activeMesh.geometry?.dispose?.();
      activeMesh.geometry = curLeg ? buildRibbonGeometry([curLeg], 0.36, 0.145) : new T.BufferGeometry();

      // Position stop rings at every unique doorway/curb waypoint in the workflow circuit
      for (const rm of stopRings) rm.visible = false;
      destRing.visible = false;
      let ringCursor = 0;
      const seenPts = [];
      for (let i = 0; i < w.legs.length; i++) {
        const leg = w.legs[i]?.leg;
        const endPt = leg?.pts?.[leg.pts.length - 1];
        if (!endPt) continue;
        if (i === w.legIdx) {
          destRing.position.set(endPt[0], sampleY(endPt[0], endPt[1], 0.16), endPt[1]);
          destRing.visible = true;
          continue;
        }
        if (seenPts.some(p => Math.hypot(p[0] - endPt[0], p[1] - endPt[1]) < 1.0)) continue;
        seenPts.push(endPt);
        if (ringCursor < stopRings.length) {
          const rm = stopRings[ringCursor++];
          rm.position.set(endPt[0], sampleY(endPt[0], endPt[1], 0.15), endPt[1]);
          rm.visible = true;
        }
      }
      grp.visible = true;
    }

    function show(w, durationMs = 6200) {
      showUntil = performance.now() + durationMs;
      rebuildForWalker(w);
      uFade.value = 1.0;
    }

    function hide() {
      currentWalker = null;
      currentLegIdx = -1;
      showUntil = 0;
      uFade.value = 0;
      grp.visible = false;
    }

    function tick(elapsedSec) {
      if (!currentWalker || !grp.visible) return;
      const now = performance.now();
      if (!currentWalker.root.visible || now > showUntil) {
        hide();
        return;
      }
      // If walker transitioned to next operational leg while highlighted, update active chevron leg seamlessly!
      if (currentWalker.legIdx !== currentLegIdx) {
        rebuildForWalker(currentWalker);
      }
      uFlowTime.value = elapsedSec;
      const remMs = showUntil - now;
      uFade.value = remMs < 550 ? Math.max(0, remMs / 550) : 1.0;

      // Track glowing selection ring cleanly beneath the clicked walker + pulse destination ring
      const wy = sampleY(currentWalker.wx, currentWalker.wz, 0.14);
      selfRing.position.set(currentWalker.wx, wy, currentWalker.wz);
      const pulse = 1.0 + Math.sin(elapsedSec * 4.8) * 0.10;
      selfRing.scale.setScalar(pulse);
      if (destRing.visible) destRing.scale.setScalar(1.0 + Math.sin(elapsedSec * 4.2 + 1.1) * 0.13);
      window.requestRender?.();
    }

    return { show, hide, tick };
  })();

  // --- 2. PROJECT-DRIVEN CAMPUS -> DISTRICT COMMUTER TRAFFIC ---
  const plan = districtPlan(L);
  const tpl = plan?.template || { width: 42, roadWidth: 7.2, lotSize: [14, 14] };
  const slotsById = new Map((plan?.slots || []).map(s => [s.id, s]));

  // Campus Ring two-way boulevard network + HQ Arrival horseshoe drop-off!
  const campusNet = L?.roadPlan?.ringCorners
    ? buildCampusRingNetwork(L.roadPlan, 1.95, 1.4)
    : null;
  const ringCCW = campusNet?.ringCCW || null;

  // Access highway curves from physical-topology.json
  const accessList = plan?.accessRoads || [];
  const accessById = new Map(accessList.map(r => [r.id, r]));
  const curveOf = id => accessById.has(id) ? accessRoadAlignment(accessById.get(id)).curve : null;

  const studioC   = curveOf('road:district-studio-ascent');
  const k87kC     = curveOf('road:district-branch-northwest');
  const f35C      = curveOf('road:district-branch-northeast');
  const bridgeC   = curveOf('road:district-bridge-east');
  const vistaxC   = curveOf('road:district-island-north');
  const kolor9C   = curveOf('road:district-island-south');
  const southRivC = curveOf('road:district-river-south');
  const swBranchC = curveOf('road:district-branch-southwest');
  const filmHillC = curveOf('road:district-film-hill');

  /** Builds the centerline polyline from Campus Ring junction -> Access Highway(s) -> District Gate for any slotId. */
  function buildAccessSpineToSlot(slot) {
    const pts = [];
    const id = slot.id;
    const gx = slot.gateXZ[0], gz = slot.gateXZ[1];

    if (id === 'district:W1') {
      appendPolyline(pts, sampleCurvePts(bridgeC, 1.8));
      appendPolyline(pts, sampleCurvePts(vistaxC, 1.6));
    } else if (id === 'district:W2') {
      appendPolyline(pts, sampleCurvePts(bridgeC, 1.8));
      appendPolyline(pts, sampleCurvePts(kolor9C, 1.6));
    } else if (id === 'district:N1') {
      appendPolyline(pts, sampleCurvePts(studioC, 1.8));
    } else if (id === 'district:W3') {
      appendPolyline(pts, sampleCurvePts(studioC, 1.8, [-40, -96]));
      appendPolyline(pts, sampleCurvePts(k87kC, 1.8));
    } else if (id === 'district:E3') {
      appendPolyline(pts, sampleCurvePts(f35C, 1.8));
    } else if (id === 'district:N2') {
      appendPolyline(pts, sampleCurvePts(southRivC, 1.8, [-73, 78]));
      appendPolyline(pts, sampleCurvePts(swBranchC, 1.4));
    } else if (id === 'district:E1') {
      // Short straight west connector from Campus Ring West edge (-52, -24) to Inverse Gate (-70, -24)
      const c = new T.LineCurve3(new T.Vector3(-52, 0, gz), new T.Vector3(gx, 0, gz));
      appendPolyline(pts, sampleCurvePts(c, 1.6));
    } else if (id === 'district:S1') {
      appendPolyline(pts, sampleCurvePts(southRivC, 1.8, [-73, 78]));
      appendPolyline(pts, sampleCurvePts(filmHillC, 1.6));
    } else if (id === 'district:S2') {
      appendPolyline(pts, sampleCurvePts(southRivC, 1.8, [-145, 152.2]));
      appendPolyline(pts, sampleCurvePts(new T.LineCurve3(new T.Vector3(-145, 0, 152.2), new T.Vector3(gx, 0, gz)), 1.6));
    } else if (id === 'district:S3') {
      appendPolyline(pts, sampleCurvePts(southRivC, 1.8, [-82, 152.2]));
      appendPolyline(pts, sampleCurvePts(new T.LineCurve3(new T.Vector3(-82, 0, 152.2), new T.Vector3(gx, 0, gz)), 1.6));
    } else if (id === 'district:E2' || id === 'district:E4') {
      appendPolyline(pts, sampleCurvePts(new T.LineCurve3(new T.Vector3(gx, 0, -56), new T.Vector3(gx, 0, gz)), 1.6));
    } else if (ringCCW) {
      // Fallback: straight line from nearest Campus Ring edge to slot gate
      const sNearest = ringCCW.closestS(gx, gz);
      const rp = new T.Vector3(), rf = new T.Vector3();
      ringCCW.sample(sNearest, rp, rf);
      appendPolyline(pts, sampleCurvePts(new T.LineCurve3(new T.Vector3(rp.x, 0, rp.z), new T.Vector3(gx, 0, gz)), 1.8));
    }
    return pts;
  }

  const routeCache = new Map();

  /** Returns a cached seamless Campus -> Project District (& Lot) closed commuter loop sampler. */
  function getProjectCommuteRoute(slotId, lotNumber = null) {
    if (!slotId || !slotsById.has(slotId)) {
      return { routeKey: 'campus-ring', sampler: campusNet?.ringFullWithHq || ringCCW };
    }
    const slot = slotsById.get(slotId);
    const frame = slotFrame(slot, tpl);
    const road = frame?.road;

    // Resolve exact lot position & side along the district's internal road so EVERY project car stops right in front of its OWN lot!
    const lotHit = (road && lotNumber != null)
      ? (slotLots(slot, tpl).find(l => l.n === lotNumber) || null)
      : null;
    let targetS = road ? Math.max(22, road.len - 8) : 24;
    if (road && !road.joins && lotHit && Number.isFinite(lotHit.s)) {
      // Drive cleanly past the lot (+6.5m) before U-turning so BOTH right-side (outbound) and left-side (return) stops sit on straight curb!
      targetS = T.MathUtils.clamp(lotHit.s + 6.5, 22, Math.max(24, road.len - 4));
    }
    const lotKey = lotNumber != null ? `lot${lotNumber}` : (road?.joins ? 'loop' : String(Math.round(targetS / 4) * 4));
    const routeKey = `commute:${slotId}:${lotKey}`;
    if (routeCache.has(routeKey)) return { routeKey, sampler: routeCache.get(routeKey) };

    const spinePts = buildAccessSpineToSlot(slot);
    let beachLoopPts = null;
    let projectStopXZ = null;
    let projectStopDir = null;

    if (road && road.len > 4) {
      if (road.joins) {
        // Closed-loop district (e.g. Clevergroup Beach): drive stem up to loop entry (12.5m),
        // cruise the full scenic beach loop passing every villa, then exit back out!
        const stemEnd = Math.min(12.5, road.len * 0.25);
        for (let d = 1.6; d <= stemEnd; d += 1.6) {
          const [u, v] = road.at(d);
          appendPolyline(spinePts, [frame.toWorld(u, v)]);
        }
        beachLoopPts = [];
        for (let d = stemEnd + 1.6; d <= road.len - 1.5; d += 1.8) {
          const [u, v, tu, tv] = road.at(d);
          const w0 = frame.toWorld(u, v);
          const w1 = frame.toWorld(u + tu, v + tv);
          const fx = w1[0] - w0[0], fz = w1[1] - w0[1];
          const fl = Math.hypot(fx, fz) || 1;
          beachLoopPts.push([w0[0] + (-fz / fl) * 1.15, w0[1] + (fx / fl) * 1.15]);
        }
        if (lotHit && Number.isFinite(lotHit.s)) {
          const [lu, lv, ltu, ltv] = road.at(lotHit.s);
          const w0 = frame.toWorld(lu, lv);
          const w1 = frame.toWorld(lu + ltu, lv + ltv);
          const fx = w1[0] - w0[0], fz = w1[1] - w0[1];
          const fl = Math.hypot(fx, fz) || 1;
          projectStopXZ = [w0[0] + (-fz / fl) * 1.15, w0[1] + (fx / fl) * 1.15];
          projectStopDir = [fx / fl, fz / fl];
        }
        if (!projectStopXZ && beachLoopPts.length) {
          projectStopXZ = beachLoopPts[Math.floor(beachLoopPts.length * 0.5)];
        }
      } else {
        for (let d = 1.6; d <= targetS; d += 1.8) {
          const [u, v] = road.at(d);
          appendPolyline(spinePts, [frame.toWorld(u, v)]);
        }
        const [eu, ev] = road.at(targetS);
        appendPolyline(spinePts, [frame.toWorld(eu, ev)]);
        if (lotHit && Number.isFinite(lotHit.s)) {
          const [lu, lv, ltu, ltv] = road.at(lotHit.s);
          const w0 = frame.toWorld(lu, lv);
          const w1 = frame.toWorld(lu + ltu, lv + ltv);
          const fx = w1[0] - w0[0], fz = w1[1] - w0[1];
          const fl = Math.hypot(fx, fz) || 1;
          const ufx = fx / fl, ufz = fz / fl;
          const rx = -ufz, rz = ufx;
          // Right-side lots (side >= 0) stop curbside on outbound lane; left-side lots (side < 0) stop curbside on return lane after U-turn!
          if ((lotHit.side ?? 1) >= 0) {
            projectStopXZ = [w0[0] + rx * 1.40, w0[1] + rz * 1.40];
            projectStopDir = [ufx, ufz];
          } else {
            projectStopXZ = [w0[0] - rx * 1.40, w0[1] - rz * 1.40];
            projectStopDir = [-ufx, -ufz];
          }
        }
      }
    }

    const sampler = buildCampusToDistrictLoop(campusNet, spinePts, {
      laneOffset: 1.40,
      beachLoopPts,
      projectStopXZ,
      projectStopDir
    });
    routeCache.set(routeKey, sampler);
    return { routeKey, sampler };
  }

  /** Resolves a running project -> { slotId, clientKey, lotNumber } using live clientDistricts + topology fallback. */
  function resolveProjectDestination(proj, clientDistricts) {
    // 1. Exact built project plot target (knows exact slotId + lot number!)
    const target = clientDistricts?.getProjectBuildTarget?.(proj.id);
    if (target?.slotId && slotsById.has(target.slotId)) {
      const sl = slotsById.get(target.slotId);
      return { slotId: target.slotId, clientKey: sl.clientId || normClientKey(proj.client), lotNumber: target.lot ?? null };
    }

    const want = normClientKey(proj.client);
    // 2. Live district assignment (handles dynamically added clients!)
    if (want && Array.isArray(clientDistricts?.districts)) {
      for (const d of clientDistricts.districts) {
        if (!d?.client || !slotsById.has(d.id)) continue;
        const names = [d.client.id, d.client.name, ...(d.client.aliases || [])].map(normClientKey);
        if (names.includes(want)) {
          return { slotId: d.id, clientKey: d.client.id || want, lotNumber: null };
        }
      }
    }

    // 3. Static topology slot fallback (`slot.clientId`)
    if (want) {
      for (const sl of slotsById.values()) {
        if (sl.clientId && normClientKey(sl.clientId) === want) {
          return { slotId: sl.id, clientKey: sl.clientId, lotNumber: null };
        }
      }
    }

    // 4. Internal AN PHIM project (cruises right around Campus Ring past HQ!)
    return { slotId: null, clientKey: 'internal', lotNumber: null };
  }

  const shadowTex = makeCarShadowTexture();
  const shadowMat = shadowTex ? new T.MeshBasicNodeMaterial({
    map: shadowTex,
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3
  }) : null;

  const sharedMats = {
    lampGeo: new T.BoxGeometry(0.24, 0.11, 0.05),
    shadowGeo: new T.PlaneGeometry(1.0, 1.0),
    shadowMat
  };

  const carsGroup = new T.Group();
  carsGroup.name = 'campus-ev-traffic';
  carsGroup.userData.keepInArrivalZone = true;
  carsGroup.userData.isTrafficVehicle = true;
  carsGroup.userData.notLamp = true;
  root.add(carsGroup);

  const cars = [];
  const retiredPool = new Map(); // modelKey -> Array<rig> (keeps SpotLights alive -> 0 WebGPU shader recompiles!)
  let nextCarId = 1;
  let lastSyncSignature = null;

  function acquireRig(modelKey) {
    const bucket = retiredPool.get(modelKey);
    if (bucket && bucket.length) {
      const rig = bucket.pop();
      rig.root.visible = true;
      return rig;
    }
    const rig = buildTrafficVehicleRig(modelKey, sharedMats);
    carsGroup.add(rig.root);
    return rig;
  }

  function retireRig(car) {
    car.root.visible = false;
    car.root.position.set(0, -200, 0);
    for (const sp of car.spotLights) sp.intensity = 0;
    if (!retiredPool.has(car.modelKey)) retiredPool.set(car.modelKey, []);
    retiredPool.get(car.modelKey).push(car.rig || {
      root: car.root,
      modelSlot: car.modelSlot,
      wheels: car.wheels,
      frontWheels: car.frontWheels,
      wheelScale: car.wheelScale,
      rearWheelLocal: car.rearWheelLocal,
      ready: !!(car.rig?.ready || car.ready || car.root?.userData?.glbReady),
      headMat: car.headMat,
      tailMat: car.tailMat,
      spotLights: car.spotLights
    });
  }

  const _pos = new T.Vector3();
  const _fwd = new T.Vector3();
  const _probeP = new T.Vector3();
  const _probeF1 = new T.Vector3();
  const _probeF2 = new T.Vector3();

  function wrapAngle(a) {
    while (a > Math.PI) a -= Math.PI * 2;
    while (a < -Math.PI) a += Math.PI * 2;
    return a;
  }

  function placeCarOnRoad(car, dt = 0) {
    car.sampler.sample(car.s, _pos, _fwd);
    car.fx = _fwd.x;
    car.fz = _fwd.z;
    const lat = car.overtakeOffset || 0;
    // Right-hand normal (-fz, fx): +lat tucks right toward curb; -lat shifts smoothly left to overtake!
    car.wx = _pos.x + (-car.fz) * lat;
    car.wz = _pos.z + ( car.fx) * lat;

    const axleHalf = 0.95;
    const yFront = roadYAt(car.wx + car.fx * axleHalf, car.wz + car.fz * axleHalf);
    const yRear  = roadYAt(car.wx - car.fx * axleHalf, car.wz - car.fz * axleHalf);
    const wy = 0.5 * (yFront + yRear);

    const targetYaw = Math.atan2(car.fx, car.fz) + (car.overtakeYaw || 0);
    const targetPitch = -Math.atan2(yFront - yRear, axleHalf * 2);

    if (dt <= 0 || car.visualYaw == null) {
      car.visualYaw = targetYaw;
      car.visualPitch = targetPitch;
      car.bodyRoll = 0;
      car.bodyPitch = 0;
      car.steerAngle = 0;
    } else {
      const dyaw = wrapAngle(targetYaw - car.visualYaw);
      const isMoving = car.speed > 0.12 || car.reverseTimer > 0;
      const yawFollow = isMoving ? 11.5 : 5.5;
      const stepYaw = dyaw * (1 - Math.exp(-yawFollow * dt));
      car.visualYaw = wrapAngle(car.visualYaw + stepYaw);

      // Smooth slope pitch
      car.visualPitch += (targetPitch - car.visualPitch) * (1 - Math.exp(-10.0 * dt));

      // Front-wheel Ackermann visual steering + gentle suspension body roll & accel/brake pitch!
      const yawRate = stepYaw / Math.max(dt, 1e-4);
      car.visualYawRate = (car.visualYawRate || 0) + (yawRate - (car.visualYawRate || 0)) * (1 - Math.exp(-8.0 * dt));
      const desiredSteer = isMoving ? T.MathUtils.clamp(dyaw * 2.1, -0.38, 0.38) : 0;
      car.steerAngle += (desiredSteer - car.steerAngle) * (1 - Math.exp(-12.0 * dt));

      const desiredRoll = isMoving
        ? T.MathUtils.clamp(-yawRate * Math.min(car.speed, 7.5) * 0.0095, -0.065, 0.065)
        : 0;
      car.bodyRoll += (desiredRoll - car.bodyRoll) * (1 - Math.exp(-9.0 * dt));

      const accelDelta = (car.speed - (car.prevSpeed ?? car.speed)) / Math.max(dt, 1e-4);
      const desiredBodyPitch = T.MathUtils.clamp(-accelDelta * 0.0045 + car.braking * 0.018, -0.026, 0.032);
      car.bodyPitch += (desiredBodyPitch - car.bodyPitch) * (1 - Math.exp(-10.0 * dt));
      car.prevSpeed = car.speed;
    }

    car.root.position.set(car.wx, wy, car.wz);
    car.root.rotation.order = 'YXZ';
    car.root.rotation.y = car.visualYaw;
    car.root.rotation.x = car.visualPitch;

    if (car.modelSlot) {
      car.modelSlot.rotation.order = 'YXZ';
      car.modelSlot.rotation.z = car.bodyRoll || 0;
      car.modelSlot.rotation.x = car.bodyPitch || 0;
    }
    if (car.frontWheels && car.frontWheels.length) {
      const steer = car.steerAngle || 0;
      for (const fw of car.frontWheels) fw.rotation.y = steer;
    }
  }

  /**
   * Synchronizes the live traffic fleet 1-to-1 with currently running projects (`status === 'Đang làm'`).
   * - Exact count: N running projects === N active Kenney GLB cars.
   * - Each car commutes along a seamless route from AN PHIM Campus Ring -> its project's District & Lot -> back!
   */
  function syncProjects(runningProjects = [], clientDistricts = null) {
    const list = Array.isArray(runningProjects) ? runningProjects : [];
    // Pre-assign distinct models within each district so peers in the same district never duplicate models!
    const distModelCursor = new Map();
    const plans = list.map((proj, idx) => {
      const dest = resolveProjectDestination(proj, clientDistricts);
      const palette = DISTRICT_MODEL_PALETTE[dest.clientKey] || ALL_VEHICLE_MODELS;
      const dKey = dest.slotId || 'campus-ring';
      const rank = distModelCursor.get(dKey) || 0;
      distModelCursor.set(dKey, rank + 1);
      const h = hashString(proj.id || `${proj.client}:${proj.name}:${idx}`);
      const modelKey = palette[rank % palette.length];
      return {
        projectId: proj.id || `proj_${idx}`,
        projectName: proj.name || 'Dự án',
        clientName: proj.client || 'AN PHIM',
        slotId: dest.slotId,
        clientKey: dest.clientKey,
        lotNumber: dest.lotNumber,
        modelKey,
        cruise: 9.8 + ((h % 13) / 12) * 1.5 // 9.8 .. 11.3 m/s (~35..41 km/h, ~40 km/h max)
      };
    });

    const sig = plans.map(p => `${p.projectId}|${p.slotId || 'ring'}|${p.lotNumber ?? ''}|${p.modelKey}`).join(';');
    if (sig === lastSyncSignature) return cars.length;
    lastSyncSignature = sig;

    // Count peers per district so cars heading to the same district start evenly spaced along their full round trip!
    const distCounts = new Map();
    for (const p of plans) {
      const k = p.slotId || 'campus-ring';
      distCounts.set(k, (distCounts.get(k) || 0) + 1);
    }
    const distCursor = new Map();

    // Reuse existing active cars whose projectId is still running (zero jump on refresh!)
    const existingByProj = new Map(cars.map(c => [c.projectId, c]));
    const keptProjIds = new Set();
    const nextCars = [];

    for (let i = 0; i < plans.length; i++) {
      const p = plans[i];
      const { routeKey, sampler } = getProjectCommuteRoute(p.slotId, p.lotNumber);
      if (!sampler || sampler.len < 8) continue;

      const dKey = p.slotId || 'campus-ring';
      const idxInDist = distCursor.get(dKey) || 0;
      distCursor.set(dKey, idxInDist + 1);
      const countInDist = distCounts.get(dKey) || 1;

      const prev = existingByProj.get(p.projectId);
      if (prev && prev.modelKey === p.modelKey) {
        keptProjIds.add(p.projectId);
        if (prev.routeKey !== routeKey) {
          prev.routeKey = routeKey;
          prev.sampler = sampler;
          prev.s = prev.sampler.closestS(prev.wx, prev.wz);
        }
        prev.projectName = p.projectName;
        prev.clientName = p.clientName;
        prev.districtId = p.slotId || 'campus-ring';
        prev.root.userData.projectId = p.projectId;
        prev.root.userData.projectName = p.projectName;
        prev.root.userData.clientName = p.clientName;
        prev.root.userData.districtId = prev.districtId;
        nextCars.push(prev);
      } else {
        const rig = acquireRig(p.modelKey);
        const phaseOffset = (hashString(dKey) % 100) / 100;
        const sFrac = (phaseOffset + (idxInDist + 0.5) / countInDist) % 1;
        const car = {
          id: nextCarId++,
          rig,
          ...rig,
          modelKey: p.modelKey,
          projectId: p.projectId,
          projectName: p.projectName,
          clientName: p.clientName,
          districtId: p.slotId || 'campus-ring',
          routeKey,
          sampler,
          s: sFrac * sampler.len,
          cruise: p.cruise,
          speed: p.cruise,
          braking: 0,
          waitTime: 0,
          bumpStall: 0,
          reverseTimer: 0,
          reverseHold: 0,
          goThroughTimer: 0,
          phaseRecoverTimer: 0,
          clearanceTimer: 0,
          hqStopTimer: 0,
          hqDoneFlash: 0,
          hqStoppedLap: false,
          hqBayIdx: null,
          projectStopTimer: 0,
          projectDoneFlash: 0,
          projectStoppedLap: false,
          overtakeOffset: 0,
          overtakeTarget: 0,
          overtakeYaw: 0,
          overtakingCarId: null,
          visualYaw: null,
          visualPitch: 0,
          bodyRoll: 0,
          bodyPitch: 0,
          steerAngle: 0,
          prevSpeed: p.cruise,
          smokeCooldown: ((hashString(p.projectId) % 40) / 100),
          wheelAngle: 0,
          wx: 0,
          wz: 0,
          fx: 0,
          fz: 1
        };
        car.root.userData.projectId = p.projectId;
        car.root.userData.projectName = p.projectName;
        car.root.userData.clientName = p.clientName;
        car.root.userData.districtId = car.districtId;
        placeCarOnRoad(car);
        nextCars.push(car);
      }
    }

    // Retire cars whose projects finished or paused (pooled, never destroying SpotLights!)
    for (const old of cars) {
      if (!keptProjIds.has(old.projectId)) retireRig(old);
    }

    cars.length = 0;
    for (const c of nextCars) cars.push(c);

    // 1-pass initial separation check so no two newly spawned cars ever overlap on Frame 1!
    for (let pass = 0; pass < 3; pass++) {
      let moved = false;
      for (let i = 0; i < cars.length; i++) {
        const a = cars[i];
        for (let j = i + 1; j < cars.length; j++) {
          const b = cars[j];
          if (Math.hypot(a.wx - b.wx, a.wz - b.wz) < 11.0) {
            b.s = ((b.s + 14.0) % b.sampler.len + b.sampler.len) % b.sampler.len;
            placeCarOnRoad(b);
            moved = true;
          }
        }
      }
      if (!moved) break;
    }

    return cars.length;
  }

  const MAX_ACCEL = 4.2;
  const MAX_BRAKE = 10.5;
  const HQ_STOP_SECONDS = 2.0;
  const PROJECT_STOP_SECONDS = 5.0;

  const isCarReady = (car) => !!(car.rig?.ready || car.ready || car.root?.userData?.glbReady);

  let _lastViewCam = null;
  const sonicFlashVfx = getSharedSonicFlashVfx(scene);

  function tick(elapsedSec, dtSec, nightAmount = 0, playerPos = null) {
    fireflies.setNight(nightAmount);
    hqBeacon.setNight(nightAmount);
    const dt = Math.min(Math.max(dtSec || 0.016, 0), 0.05);
    walkers.tick(dt);
    sonicFlashVfx?.update(dt, _lastViewCam);
    routeOverlay.tick(elapsedSec);
    if (!cars.length) return false;
    const nightOn = T.MathUtils.smoothstep(nightAmount, 0.35, 0.80);

    // Helper: strict deterministic total-order priority at junctions (prevents mutual 2-car & N-car deadlocks!)
    const hasCrossingPriority = (a, b) => {
      if ((a.clearanceTimer || 0) > 0 && (b.clearanceTimer || 0) <= 0) return true;
      if ((b.clearanceTimer || 0) > 0 && (a.clearanceTimer || 0) <= 0) return false;
      if (Math.abs((a.waitTime || 0) - (b.waitTime || 0)) > 0.35) return (a.waitTime || 0) > (b.waitTime || 0);
      return a.id < b.id;
    };

    // Helper: checks if a car has clear space behind its rear bumper to reverse politely
    const hasRearSpace = (car) => {
      const crx = -car.fz, crz = car.fx;
      for (const o of cars) {
        if (o === car) continue;
        const dx = o.wx - car.wx, dz = o.wz - car.wz;
        if (dx * dx + dz * dz > 5.4 * 5.4) continue;
        const along = dx * car.fx + dz * car.fz;
        const across = Math.abs(dx * crx + dz * crz);
        if (along < -0.5 && along > -5.2 && across < 2.25) return false;
      }
      return true;
    };

    // --- BUMP & AUTO-REVERSE RECOVERY ("Đụng / khóa mũi -> Tự lùi nhường đường -> Tự chạy tiếp!") ---
    for (const c of cars) {
      if (c.reverseTimer > 0) c.reverseTimer = Math.max(0, c.reverseTimer - dt);
      else if (c.reverseHold > 0) c.reverseHold = Math.max(0, c.reverseHold - dt);
      if (c.goThroughTimer > 0) c.goThroughTimer = Math.max(0, c.goThroughTimer - dt);
      if (c.phaseRecoverTimer > 0) c.phaseRecoverTimer = Math.max(0, c.phaseRecoverTimer - dt);
    }

    // Helper: checks if the left passing lane is clear to overtake a same-direction car stopped at a project
    const isPassingLaneClear = (car, parkedOther) => {
      const crx = -car.fz, crz = car.fx;
      for (const o of cars) {
        if (o === car || o === parkedOther) continue;
        const dx = o.wx - car.wx, dz = o.wz - car.wz;
        if (dx * dx + dz * dz > 24.0 * 24.0) continue;
        const along = dx * car.fx + dz * car.fz;
        const signedLat = dx * crx + dz * crz; // negative = LEFT (passing lane!)
        if (along > -3.5 && along < 22.0 && signedLat < -0.35 && signedLat > -4.1) {
          return false;
        }
      }
      return true;
    };

    // Detect any nose-to-fender bump or tight junction lock (< 3.15m while both stopped/crawling)
    const bumpedNow = new Set();
    for (let i = 0; i < cars.length; i++) {
      const a = cars[i];
      if (a.hqStopTimer > 0 || a.projectStopTimer > 0 || a.reverseTimer > 0 || a.goThroughTimer > 0 || a.speed > 0.55) continue;
      for (let j = i + 1; j < cars.length; j++) {
        const b = cars[j];
        if (b.hqStopTimer > 0 || b.projectStopTimer > 0 || b.reverseTimer > 0 || b.goThroughTimer > 0 || b.speed > 0.55) continue;
        const dx = b.wx - a.wx, dz = b.wz - a.wz;
        const distSq = dx * dx + dz * dz;
        if (distSq > 3.15 * 3.15) continue;
        const dot = a.fx * b.fx + a.fz * b.fz;
        if (dot > 0.85 && distSq > 2.6 * 2.6) continue;
        bumpedNow.add(a);
        bumpedNow.add(b);
        a.bumpStall = (a.bumpStall || 0) + dt;
        b.bumpStall = (b.bumpStall || 0) + dt;
        if (Math.max(a.bumpStall, b.bumpStall) >= 0.60) {
          const aRear = hasRearSpace(a);
          const bRear = hasRearSpace(b);
          let yielder, winner;
          if (aRear && !bRear) { yielder = a; winner = b; }
          else if (bRear && !aRear) { yielder = b; winner = a; }
          else if (a.id > b.id) { yielder = a; winner = b; }
          else { yielder = b; winner = a; }

          if (aRear || bRear) {
            // Polite real-world reverse: yielder backs up ~3.6m, holds 0.65s while winner drives smoothly through!
            yielder.reverseTimer = 1.35;
            yielder.reverseHold = 0.65;
            yielder.bumpStall = 0;
            yielder.waitTime = 0;
            winner.goThroughTimer = 2.6;
            winner.bumpStall = 0;
            winner.waitTime = 0;
          } else {
            // Both boxed in from behind: winner smoothly slips out of the lock so traffic resumes immediately!
            winner.goThroughTimer = 2.6;
            winner.phaseRecoverTimer = 2.4;
            winner.bumpStall = 0;
            winner.waitTime = 0;
            yielder.reverseHold = 1.4;
            yielder.bumpStall = 0;
          }
        }
      }
    }
    for (const c of cars) {
      if (!bumpedNow.has(c)) c.bumpStall = Math.max(0, (c.bumpStall || 0) - dt * 2.0);
    }

    // Global anti-deadlock cycle breaker with automatic handoff + ultimate failsafe:
    // If any non-HQ-stopped car waits > 2.0s at a merge/fork, grant 1 car a 2.4s clearance token;
    // if still stalled > 4.5s anywhere, trigger gentle auto-reverse or phase recovery so NO car can ever stay stuck!
    let anyActiveClearance = false;
    for (const c of cars) {
      if (c.clearanceCooldown > 0) c.clearanceCooldown = Math.max(0, c.clearanceCooldown - dt);
      if (c.clearanceTimer > 0) {
        c.clearanceTimer = Math.max(0, c.clearanceTimer - dt);
        if (c.clearanceTimer > 0) anyActiveClearance = true;
      }
      if (c.hqStopTimer <= 0 && c.projectStopTimer <= 0 && !c.waitingForHqBox && c.waitTime > 4.5 && c.reverseTimer <= 0 && c.phaseRecoverTimer <= 0) {
        if (hasRearSpace(c)) {
          c.reverseTimer = 1.25;
          c.reverseHold = 0.55;
        } else {
          c.goThroughTimer = 2.4;
          c.phaseRecoverTimer = 2.2;
        }
        c.waitTime = 0;
      }
    }
    if (!anyActiveClearance) {
      let bestStuck = null;
      for (const c of cars) {
        if (c.hqStopTimer > 0 || c.projectStopTimer > 0 || c.waitingForHqBox || c.reverseTimer > 0 || c.clearanceCooldown > 0 || c.waitTime < 2.0) continue;
        // Skip cars simply queued right behind another same-lane car ahead of them
        let sameLaneBlocked = false;
        const crx = -c.fz, crz = c.fx;
        for (const o of cars) {
          if (o === c) continue;
          const dx = o.wx - c.wx, dz = o.wz - c.wz;
          if (dx * dx + dz * dz > 7.5 * 7.5) continue;
          const dot = c.fx * o.fx + c.fz * o.fz;
          const al = dx * c.fx + dz * c.fz;
          const ac = Math.abs(dx * crx + dz * crz);
          if (dot > 0.65 && al > 0.5 && al < 5.0 && ac < 2.15) {
            sameLaneBlocked = true;
            break;
          }
        }
        if (sameLaneBlocked) continue;
        if (!bestStuck || c.waitTime > bestStuck.waitTime + 0.1 || (Math.abs(c.waitTime - bestStuck.waitTime) <= 0.1 && c.id < bestStuck.id)) {
          bestStuck = c;
        }
      }
      if (bestStuck) {
        bestStuck.clearanceTimer = 2.6;
        bestStuck.waitTime = 0;
      }
    }

    // 1. Compute target speed for each project car (HQ 2s stop + global 3D IDM + deadlock-free junction priority + player yield)
    for (const car of cars) {
      let targetSpeed = car.cruise;
      const rx = -car.fz, rz = car.fx;
      let blockedAhead = false;
      const loopLen = car.sampler.len;
      const hasClearance = car.clearanceTimer > 0 || car.goThroughTimer > 0;

      // Natural curvature-aware cornering speed (cars glide smoothly through 90° turns, HQ arch & U-turns!)
      car.sampler.sample(car.s + 0.6, _probeP, _probeF1);
      car.sampler.sample(car.s + 8.4, _probeP, _probeF2);
      const bend = 1 - T.MathUtils.clamp(_probeF1.x * _probeF2.x + _probeF1.z * _probeF2.z, -1, 1);
      if (bend > 0.04) {
        const cornerCap = T.MathUtils.clamp(car.cruise * (1 - bend * 0.66), 3.0, car.cruise);
        targetSpeed = Math.min(targetSpeed, cornerCap);
      }

      // Skip forward speed planning while politely reversing or holding after reverse
      if (car.reverseTimer > 0 || car.reverseHold > 0) {
        car.speed = 0;
        car.braking = 1.0;
        car.waitTime = 0;
        continue;
      }

      // A. AN PHIM HQ Drop-off Pause — 3 exact-center FIFO drop-off bays (0=East/Front, 1=Center/HQ Stairs, 2=West/Rear)!
      // Always pulls forward to the frontmost unoccupied bay (East -> Center -> West) so cars NEVER skip the front bay or block trailing bays,
      // and stops dead-center inside its painted bay box for 2.0s with an animated circular progress ring!
      const baseHqStopS = car.sampler.hqStopS;
      const bayStops = car.sampler.hqBayStopS;
      if (car.hqDoneFlash > 0) car.hqDoneFlash = Math.max(0, car.hqDoneFlash - dt);
      if (Number.isFinite(baseHqStopS)) {
        const distToBaseHq = ((baseHqStopS - car.s) % loopLen + loopLen) % loopLen;
        const distPastBaseHq = loopLen - distToBaseHq;
        if (car.hqStoppedLap && distPastBaseHq > 26.0 && distToBaseHq > 26.0) {
          car.hqStoppedLap = false;
          car.hqBayIdx = null;
        }
        // Assign the frontmost unoccupied HQ bay once approaching the horseshoe entrance (within 24m of center)
        if (!car.hqStoppedLap && car.hqBayIdx == null && distToBaseHq < 24.0) {
          const isBayTaken = bIdx => cars.some(o => {
            if (o === car || !isCarReady(o) || o.hqBayIdx !== bIdx) return false;
            if (o.hqStopTimer > 0) return true;
            if (!o.hqStoppedLap && Array.isArray(o.sampler?.hqBayStopS)) {
              const oLen = o.sampler.len;
              const oDist = ((o.sampler.hqBayStopS[bIdx] - o.s) % oLen + oLen) % oLen;
              return oDist < 36.0;
            }
            return false;
          });
          // True 1-way FIFO fill: always pull all the way to the frontmost free bay (0=East -> 1=Center -> 2=West)!
          let chosen = null;
          const bayCount = Array.isArray(bayStops) ? bayStops.length : 1;
          for (let bIdx = 0; bIdx < bayCount; bIdx++) {
            const candS = Array.isArray(bayStops) ? bayStops[bIdx] : baseHqStopS;
            const candDist = ((candS - car.s) % loopLen + loopLen) % loopLen;
            if (candDist > 42.0) continue; // Already passed this bay (note: distToBaseHq < 24 + 6.1m East bay = up to 31m!)
            if (!isBayTaken(bIdx)) { chosen = bIdx; break; }
          }
          car.hqBayIdx = chosen != null ? chosen : (bayCount - 1);
        }
        const hqStopS = (Array.isArray(bayStops) && car.hqBayIdx != null)
          ? bayStops[car.hqBayIdx]
          : baseHqStopS;
        const distToHq = ((hqStopS - car.s) % loopLen + loopLen) % loopLen;
        if (car.hqStopTimer > 0) {
          car.hqStopTimer = Math.max(0, car.hqStopTimer - dt);
          if (car.hqStopTimer <= 0) car.hqDoneFlash = 0.28;
          targetSpeed = 0;
          car.speed = 0;
          car.braking = 1.0;
          blockedAhead = true;
        } else if (!car.hqStoppedLap) {
          if (distToHq <= 0.08) {
            car.s = hqStopS;
            car.hqStopTimer = HQ_STOP_SECONDS;
            car.hqStoppedLap = true;
            targetSpeed = 0;
            car.speed = 0;
            car.braking = 1.0;
            blockedAhead = true;
          } else if (distToHq < 15.0) {
            // Smooth cinematic braking right into the exact geometric center of the assigned bay!
            targetSpeed = Math.min(targetSpeed, Math.max(0.75, distToHq * 0.78));
          }
        }
      }

      // A1. Active Project Drop-off Pause (smoothly pull right toward curb while approaching, then stop 5.0s with ZERO sideways slip!)
      const projStopS = car.sampler.projectStopS;
      car.approachingProjStop = false;
      if (car.projectDoneFlash > 0) car.projectDoneFlash = Math.max(0, car.projectDoneFlash - dt);
      if (Number.isFinite(projStopS)) {
        const distToProj = ((projStopS - car.s) % loopLen + loopLen) % loopLen;
        const distPastProj = loopLen - distToProj;
        if (car.projectStoppedLap && distPastProj > 22.0 && distToProj > 22.0) {
          car.projectStoppedLap = false;
        }
        if (car.projectStopTimer > 0) {
          car.projectStopTimer = Math.max(0, car.projectStopTimer - dt);
          if (car.projectStopTimer <= 0) car.projectDoneFlash = 0.32;
          targetSpeed = 0;
          car.speed = 0;
          car.braking = 1.0;
          blockedAhead = true;
          car.overtakingCarId = null;
        } else if (!car.projectStoppedLap) {
          if (distToProj <= 0.45) {
            car.projectStopTimer = PROJECT_STOP_SECONDS;
            car.projectStoppedLap = true;
            targetSpeed = 0;
            car.speed = 0;
            car.braking = 1.0;
            blockedAhead = true;
            car.overtakingCarId = null;
          } else if (distToProj < 16.0) {
            if (distToProj < 14.0) car.approachingProjStop = true;
            targetSpeed = Math.min(targetSpeed, Math.max(0.85, (distToProj - 0.25) * 0.72));
          }
        }
      }

      // A1b. Maintain / finish active overtaking maneuver around a car stopped 5s at a project
      let overtakeTargetObj = null;
      if (car.overtakingCarId != null) {
        overtakeTargetObj = cars.find(o => o.id === car.overtakingCarId) || null;
        if (!overtakeTargetObj) {
          car.overtakingCarId = null;
        } else {
          const odx = overtakeTargetObj.wx - car.wx, odz = overtakeTargetObj.wz - car.wz;
          const oAlong = odx * car.fx + odz * car.fz;
          // Once cleanly 4.2m past the parked car (or it pulled away ahead), return smoothly to right lane!
          if (oAlong < -4.2 || oAlong > 18.0 || (overtakeTargetObj.projectStopTimer <= 0 && oAlong > 2.0)) {
            car.overtakingCarId = null;
            overtakeTargetObj = null;
          }
        }
      }

      // A2. Symmetrical HQ Gate Stop-Bar & Plaza Rules (strictly disjoint boxes -> ZERO mutual deadlock, stops cleanly behind white stop-bar!):
      car.waitingForHqBox = false;
      if (car.sampler.shortestSide === 'east' && car.fx < -0.7 && car.wz > 32.2 && car.wz < 36.2 && car.wx > 12.6 && car.wx < 21.0) {
        // 1. East-side returning Westbound on inner South lane (z=34): stop cleanly behind white stop-bar (x = 13.4, east of zebra crosswalk!)
        let plazaBusy = false;
        for (const other of cars) {
          if (other === car) continue;
          const descendingRightArm = other.wx > 2.5 && other.wx < 11.4 && other.wz > 21.2 && other.wz < 36.5;
          const inSouthPlaza = other.wx > -10.5 && other.wx < 11.4 && other.wz > 28.5 && other.wz < 36.5;
          const turningLeftGate = other.wx > -11.2 && other.wx < -4.2 && other.wz > 27.5 && other.wz < 39.2;
          if (descendingRightArm || inSouthPlaza || turningLeftGate) {
            plazaBusy = true;
            break;
          }
        }
        if (plazaBusy) {
          const distBar = Math.max(0, car.wx - 13.4);
          if (distBar <= 0.45) {
            targetSpeed = 0;
            blockedAhead = true;
          } else {
            targetSpeed = Math.min(targetSpeed, Math.sqrt(2 * 5.8 * distBar));
          }
          car.waitingForHqBox = true;
        }
      } else if (car.fz > 0.55 && car.wx > 4.2 && car.wx < 9.5 && car.wz > 24.0 && car.wz < 30.8) {
        // 2. Car descending Right HQ Gate (z ≈ 29.6): ONLY yield to a Westbound car ALREADY committed past the crosswalk (x < 10.5) & moving!
        //    Strictly disjoint from Rule 1's stop-bar (x >= 12.6) -> mathematically impossible for both queues to deadlock!
        let rightGateCrossBusy = false;
        for (const other of cars) {
          if (other === car || other.waitingForHqBox) continue;
          if (other.wx > 2.5 && other.wx < 10.5 && other.wz > 32.2 && other.wz < 36.5 && other.fx < -0.3) {
            rightGateCrossBusy = true;
            break;
          }
        }
        if (rightGateCrossBusy) {
          const distBar = Math.max(0, 29.6 - car.wz);
          if (distBar <= 0.45) {
            targetSpeed = 0;
            blockedAhead = true;
          } else {
            targetSpeed = Math.min(targetSpeed, Math.sqrt(2 * 5.8 * distBar));
          }
          car.waitingForHqBox = true;
        }
      } else if (car.sampler.shortestSide === 'west' && car.fx > 0.7 && car.wz > 36.2 && car.wz < 39.8 && car.wx < -12.6 && car.wx > -21.0) {
        // 3. West-side returning Eastbound on outer South lane (z=38): stop cleanly behind Left Gate white stop-bar (x = -13.4)
        let gateCrossBusy = false;
        for (const other of cars) {
          if (other === car || other.waitingForHqBox) continue;
          const westboundInPlaza = other.wx > -10.5 && other.wx < 10.5 && other.wz > 28.5 && other.wz < 36.4 && other.fx < -0.25;
          const insideLeftFunnel = other.wx > -11.2 && other.wx < -4.2 && other.wz > 27.5 && other.wz < 38.8;
          if (westboundInPlaza || insideLeftFunnel) {
            gateCrossBusy = true;
            break;
          }
        }
        if (gateCrossBusy) {
          const distBar = Math.max(0, -13.4 - car.wx);
          if (distBar <= 0.45) {
            targetSpeed = 0;
            blockedAhead = true;
          } else {
            targetSpeed = Math.min(targetSpeed, Math.sqrt(2 * 5.8 * distBar));
          }
          car.waitingForHqBox = true;
        }
      }

      // B. Global 3D anti-collision across ALL cars
      for (const other of cars) {
        if (other === car) continue;
        const dx = other.wx - car.wx;
        const dz = other.wz - car.wz;
        const distSq = dx * dx + dz * dz;
        if (distSq > 20.0 * 20.0) continue;

        const along = dx * car.fx + dz * car.fz;
        const across = Math.abs(dx * rx + dz * rz);
        const dirDot = car.fx * other.fx + car.fz * other.fz;

        if (dirDot < -0.92) {
          // Strictly parallel opposite-direction lanes (2.80m apart): only guard true head-on intrusion (< 1.75m)
          if (!hasClearance && along > 0.6 && along < 9.0 && across < 1.75) {
            if (!hasCrossingPriority(car, other)) { targetSpeed = 0; blockedAhead = true; }
          }
        } else if (dirDot > 0.65) {
          // Same-direction following — OR smooth LEFT overtake if the lead car is stopped 5s at its active project!
          const isParkedAtProject = other.projectStopTimer > 0;
          if (isParkedAtProject && car.projectStopTimer <= 0 && car.hqStopTimer <= 0 && along > -2.5 && along < 18.5 && across < 2.9) {
            if (car.overtakingCarId === other.id) {
              // Already overtaking this parked car: keep moving cleanly in the left passing lane!
              if (car.overtakeOffset > -1.35 && along > 0.6 && along < 6.2) {
                // Still swinging left out of its bumper shadow — ease speed until laterally clear!
                targetSpeed = Math.min(targetSpeed, 2.8);
              } else {
                targetSpeed = Math.min(targetSpeed, Math.min(car.cruise, 6.5));
              }
              continue;
            } else if (along > 0.8 && along < 18.0 && across < 2.25 && isPassingLaneClear(car, other)) {
              // Initiate smooth early left overtake (18m runway -> gentle ~14° non-holonomic S-curve, ZERO crabbing!)
              car.overtakingCarId = other.id;
              overtakeTargetObj = other;
              targetSpeed = Math.min(targetSpeed, 5.2);
              continue;
            }
          }
          // Tight realistic urban convoy queuing (~0.85m bumper-to-bumper -> 3.85m center-to-center!)
          // Uses exact kinematic stopping envelope vSafe = sqrt(vLead^2 + 2*a*gap) so cars roll right up into a tight queue!
          if (along > 0.5 && along < 15.5 && across < 2.20) {
            const stopGap = 3.85;
            const gap = Math.max(0, along - stopGap);
            const vLead = Math.max(0, other.speed);
            if (along < 3.95) {
              targetSpeed = vLead < 0.35 ? 0 : Math.min(targetSpeed, vLead * 0.85);
              if (vLead < 0.35) blockedAhead = true;
            } else {
              const vSafe = Math.sqrt(vLead * vLead + 2 * 5.2 * gap);
              targetSpeed = Math.min(targetSpeed, vSafe);
            }
          }
        } else {
          // Merging / Y-fork / Roundabout junction crossing: strict deadlock-free priority with tight 4.5m stop line!
          if (hasClearance) continue;
          // NEVER yield to a car that is explicitly holding at a stop-bar waiting for US to clear the HQ box!
          if (other.waitingForHqBox && other.speed < 0.4) continue;
          if (along > 0.6 && along < 15.0 && across < 3.8) {
            // If the other crossing car is ALREADY stopped waiting and WE have priority, DO NOT STOP — clear the junction!
            const otherStopped = other.speed < 0.35 && other.hqStopTimer <= 0;
            if (otherStopped && hasCrossingPriority(car, other)) continue;

            const otherAlong = (car.wx - other.wx) * other.fx + (car.wz - other.wz) * other.fz;
            const otherAcross = Math.abs((car.wx - other.wx) * (-other.fz) + (car.wz - other.wz) * other.fx);
            const otherSeesMe = otherAlong > 0.6 && otherAlong < 15.0 && otherAcross < 3.8;
            // Car actively clearing the junction (moving & not seeing us) keeps going; otherwise strict priority decides!
            const shouldYield = (!otherSeesMe && !otherStopped) || !hasCrossingPriority(car, other);
            if (shouldYield) {
              const yieldGap = Math.max(0, along - 4.45);
              if (along < 4.55) {
                targetSpeed = 0;
                blockedAhead = true;
              } else {
                targetSpeed = Math.min(targetSpeed, Math.sqrt(2 * 5.6 * yieldGap));
              }
            }
          }
        }
      }

      // Politely yield to player walking onto the road
      if (playerPos) {
        const dx = playerPos.x - car.wx;
        const dz = playerPos.z - car.wz;
        const along = dx * car.fx + dz * car.fz;
        const across = Math.abs(dx * rx + dz * rz);
        if (along > 0.5 && along < 8.5 && across < 2.1) {
          targetSpeed = 0;
          blockedAhead = true;
        }
      }

      if (targetSpeed < car.speed) {
        car.speed = Math.max(targetSpeed, car.speed - MAX_BRAKE * dt);
        car.braking = Math.min(1, car.braking + dt * 5.0);
      } else {
        car.speed = Math.min(targetSpeed, car.speed + MAX_ACCEL * dt);
        car.braking = Math.max(0, car.braking - dt * 3.5);
      }
      // Desired lateral target (+0.35m curb tuck begins WHILE approaching project stop; -2.15m left lane when overtaking).
      // Actual lateral motion is strictly applied in Phase 2 proportional to real forward travel `stepDist` -> ZERO sideways sliding!
      car.desiredLat = car.overtakingCarId != null
        ? -2.15
        : ((car.projectStopTimer > 0 || car.approachingProjStop) ? 0.35 : 0.0);

      car.waitTime = ((blockedAhead || car.stepBlocked) && car.hqStopTimer <= 0 && car.projectStopTimer <= 0 && car.speed < 0.25) ? (car.waitTime + dt) : 0;
    }

    // 2. Advance every active car (supports smooth REVERSE backing up + predictive bumper shield + HQ stop snap!)
    for (const car of cars) {
      car.stepBlocked = false;
      const loopLen = car.sampler.len;
      const rx = -car.fz, rz = car.fx;
      const hasClearance = car.clearanceTimer > 0 || car.goThroughTimer > 0;

      // Polite reverse movement: smoothly back up along the route with wheels spinning backwards!
      if (car.reverseTimer > 0) {
        let revStep = 2.75 * dt;
        // Stop backing up early if another car is right behind our rear bumper
        for (const other of cars) {
          if (other === car) continue;
          const dx = other.wx - car.wx, dz = other.wz - car.wz;
          if (dx * dx + dz * dz > 5.0 * 5.0) continue;
          const along = dx * car.fx + dz * car.fz;
          const across = Math.abs(dx * rx + dz * rz);
          if (along < -0.4 && along > -3.9 && across < 2.15) {
            revStep = 0;
            car.reverseTimer = 0;
            car.reverseHold = 0.5;
            break;
          }
        }
        car.s = ((car.s - revStep) % loopLen + loopLen) % loopLen;
        car.wheelAngle -= revStep / (0.30 * (car.wheelScale || 1));
        for (const wg of car.wheels) wg.rotation.x = car.wheelAngle;
        const activeNight = isCarReady(car) ? nightOn : 0;
        car.headMat.emissiveIntensity = 0.28 + activeNight * 4.2;
        car.tailMat.emissiveIntensity = 0.30 + activeNight * 1.85 + 2.4;
        for (const sp of car.spotLights) sp.intensity = activeNight * 26.0;
        placeCarOnRoad(car, dt);
        continue;
      }
      if (car.reverseHold > 0) {
        const activeNight = isCarReady(car) ? nightOn : 0;
        car.headMat.emissiveIntensity = 0.28 + activeNight * 4.2;
        car.tailMat.emissiveIntensity = 0.30 + activeNight * 1.85 + 2.4;
        for (const sp of car.spotLights) sp.intensity = activeNight * 26.0;
        placeCarOnRoad(car, dt);
        continue;
      }

      let stepDist = (car.hqStopTimer > 0 || car.projectStopTimer > 0) ? 0 : car.speed * dt;

      // Never overshoot the exact assigned HQ drop-off bay center in one frame
      const baseHqStopS = car.sampler.hqStopS;
      if (stepDist > 0 && Number.isFinite(baseHqStopS) && !car.hqStoppedLap) {
        const bayStops = car.sampler.hqBayStopS;
        const hqStopS = (Array.isArray(bayStops) && car.hqBayIdx != null)
          ? bayStops[car.hqBayIdx]
          : baseHqStopS;
        const distToHq = ((hqStopS - car.s) % loopLen + loopLen) % loopLen;
        if (distToHq > 0 && distToHq <= stepDist + 0.08) {
          stepDist = distToHq;
          car.hqStopTimer = HQ_STOP_SECONDS;
          car.hqStoppedLap = true;
          car.speed = 0;
          car.braking = 1.0;
        }
      }

      // Never overshoot the exact 5s Project drop-off stop point in one frame
      const projStopS = car.sampler.projectStopS;
      if (stepDist > 0 && Number.isFinite(projStopS) && !car.projectStoppedLap) {
        const distToProj = ((projStopS - car.s) % loopLen + loopLen) % loopLen;
        if (distToProj > 0 && distToProj <= stepDist + 0.35) {
          stepDist = distToProj;
          car.projectStopTimer = PROJECT_STOP_SECONDS;
          car.projectStoppedLap = true;
          car.speed = 0;
          car.braking = 1.0;
          car.overtakingCarId = null;
        }
      }

      for (const other of cars) {
        if (other === car) continue;
        const dx = other.wx - car.wx, dz = other.wz - car.wz;
        if (dx * dx + dz * dz > 7.5 * 7.5) continue;
        const along = dx * car.fx + dz * car.fz;
        const across = Math.abs(dx * rx + dz * rz);
        const dirDot = car.fx * other.fx + car.fz * other.fz;

        if (dirDot > 0.65) {
          // Skip rear-end lock against a parked project car we are actively steering left to overtake!
          if (car.overtakingCarId === other.id && other.projectStopTimer > 0 && (car.overtakeOffset < -1.15 || across > 1.75)) continue;
          // Same-lane hard rear-end clamp (always active, safely inside 3.85m smooth queue stop!)
          if (along > 0.55 && along < 3.55 && across < 2.05) {
            stepDist = 0;
            car.speed = 0;
            car.braking = 1.0;
            break;
          }
        } else if (hasClearance) {
          // Clearance token: still yield to MOVING crossing cars, while predictive 1.88m bumper shield below protects stopped cars!
          if (other.speed > 0.5 && along > 0.4 && along < 3.85 && across < 2.65) {
            stepDist = 0;
            car.speed = 0;
            car.braking = 1.0;
            car.stepBlocked = true;
            break;
          }
        } else {
          // Crossing / opposite-lane hard clamp: NEVER deadlock against a stopped crossing car if we have priority!
          const corridorW = dirDot < -0.92 ? 1.65 : 2.95;
          const minNose = 3.95;
          if (along > 0.65 && along < minNose && across < corridorW) {
            const otherStopped = other.speed < 0.35 && other.hqStopTimer <= 0;
            if (otherStopped && hasCrossingPriority(car, other)) continue;
            const otherAlong = (car.wx - other.wx) * other.fx + (car.wz - other.wz) * other.fz;
            const otherSeesMe = otherAlong > 0.65 && otherAlong < minNose;
            if ((!otherSeesMe && !otherStopped) || !hasCrossingPriority(car, other)) {
              stepDist = 0;
              car.speed = 0;
              car.braking = 1.0;
              break;
            }
          }
        }
      }

      // Predictive physical bumper shield: NEVER allow stepDist to T-bone or clip a car IN FRONT of our bumper!
      if (stepDist > 0 && car.phaseRecoverTimer <= 0) {
        const nx = car.wx + car.fx * stepDist;
        const nz = car.wz + car.fz * stepDist;
        for (const other of cars) {
          if (other === car) continue;
          const curDx = other.wx - car.wx, curDz = other.wz - car.wz;
          const curDistSq = curDx * curDx + curDz * curDz;
          if (curDistSq > 6.5 * 6.5) continue;
          const along = curDx * car.fx + curDz * car.fz;
          if (along <= 0.45) continue; // car is beside or behind us — moving forward pulls away cleanly!
          const nextDx = other.wx - nx, nextDz = other.wz - nz;
          const nextDistSq = nextDx * nextDx + nextDz * nextDz;
          if (nextDistSq >= curDistSq) continue;
          const dirDot = car.fx * other.fx + car.fz * other.fz;
          const across = Math.abs(curDx * rx + curDz * rz);
          // Smooth passing lane around a car stopped 5s at its project (2.5m lateral clearance)
          if (car.overtakingCarId === other.id && other.projectStopTimer > 0 && across > 1.72) continue;
          // Opposite parallel lanes pass cleanly; clearance token only guards direct nose-on (< 1.50m lateral)!
          if (hasClearance && other.speed < 0.25 && across > 1.48) continue;
          const minBody = (dirDot < -0.78 && across > 1.80) ? 1.82 : (hasClearance && other.speed < 0.25 ? 1.68 : 2.42);
          if (nextDistSq < minBody * minBody) {
            stepDist = 0;
            car.speed = 0;
            car.braking = 1.0;
            car.stepBlocked = true;
            if (hasClearance) {
              car.clearanceTimer = 0;
              car.clearanceCooldown = 2.8;
            }
            break;
          }
        }
      }

      // Non-holonomic Ackermann lane-change kinematics:
      // Lateral offset ONLY changes when the car is ACTUALLY rolling forward (`stepDist > 0`),
      // and the car's nose points along its exact 3D travel vector `atan2(-deltaLat, stepDist)` -> ZERO sideways slip!
      let deltaLat = 0;
      const prevLat = car.overtakeOffset || 0;
      const desiredLat = car.desiredLat ?? 0;
      if (stepDist > 1e-4) {
        const latErr = desiredLat - prevLat;
        const isPullingOut = car.overtakingCarId != null && latErr < -0.05;
        const maxSlope = isPullingOut ? 0.34 : 0.22; // ~18.8° max pull-out, ~12.4° gentle curb/return S-curve
        const maxStep = stepDist * maxSlope;
        const smoothMag = Math.min(Math.abs(latErr), maxStep, Math.abs(latErr) * 0.45 + stepDist * 0.05);
        deltaLat = Math.sign(latErr) * smoothMag;
        car.overtakeOffset = prevLat + deltaLat;
        const exactHeading = Math.atan2(-deltaLat, stepDist);
        car.overtakeYaw = (car.overtakeYaw || 0) + (exactHeading - (car.overtakeYaw || 0)) * (1 - Math.exp(-14.0 * dt));
      } else {
        // Stationary (5s stop or blocked): ZERO lateral shift, hold parked alignment smoothly without jerking!
        car.overtakeYaw = (car.overtakeYaw || 0) * Math.exp(-8.0 * dt);
      }

      car.s = ((car.s + stepDist) % loopLen + loopLen) % loopLen;
      car.wheelAngle += Math.hypot(stepDist, deltaLat) / (0.30 * (car.wheelScale || 1));
      for (const wg of car.wheels) wg.rotation.x = car.wheelAngle;

      // Crisp balanced dual SpotLight headlights (activated cleanly as soon as GLB resolves)
      const activeNight = isCarReady(car) ? nightOn : 0;
      car.headMat.emissiveIntensity = 0.28 + activeNight * 4.2;
      car.tailMat.emissiveIntensity = 0.30 + activeNight * 1.85 + car.braking * 2.4;
      const spotPower = activeNight * 26.0;
      for (const sp of car.spotLights) sp.intensity = spotPower;

      placeCarOnRoad(car, dt);
    }

    // 3. Update curving Smoke Trails behind every active moving car (1 single WebGPU draw call!)
    smokeTrails.update(cars, isCarReady, dt, nightAmount);

    // Self-heal + lightweight diagnostic ensuring NO car body mesh can ever be hidden/culled!
    if (typeof document !== 'undefined' && !tick._auditedAt) {
      const readyCount = cars.filter(isCarReady).length;
      if (readyCount === cars.length && readyCount > 0) {
        tick._auditedAt = elapsedSec;
        const summary = cars.map(c => {
          let bodyVis = false, wheelVis = 0, meshCount = 0;
          c.modelSlot?.traverse(o => {
            if (!o.isMesh) return;
            meshCount++;
            if (!o.visible) o.visible = true;
            if (o.scale.x === 0 || o.scale.y === 0 || o.scale.z === 0) o.scale.set(1, 1, 1);
            if (o.name === 'body') bodyVis = o.visible && o.scale.x > 0 && !!o.material;
            if (DRIVING_WHEEL_NAMES.has(o.name) && o.visible) wheelVis++;
          });
          return { k: c.modelKey, m: meshCount, b: bodyVis, w: wheelVis };
        });
        document.body.dataset.vehicleDiag = JSON.stringify({
          total: cars.length,
          missingBodies: summary.filter(s => !s.b).length,
          summary
        });
      }
    }

    return true;
  }

  // --- 3. INTERACTIVE CLICK-TO-TALK CAR SPEECH BUBBLE (Tracks moving car at 60 FPS!) ---
  const escHtml = s => String(s ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[ch]));

  const SPEECH_TEMPLATES = {
    'to-project': [
      (p, c) => `Dạ sếp, em đang chạy qua <strong>${p}</strong> (${c}) ngay đây ạ!`,
      (p, c) => `Em vừa nhận brief ở HQ xong, đang phi thẳng tới <strong>${p}</strong> ạ!`,
      (p, c) => `Em đang chở ekip qua khu <strong>${c}</strong> làm dự án <strong>${p}</strong> liền sếp ơi!`,
      (p, c) => `Em đang bám sát tiến độ <strong>${p}</strong>, hẹn sếp ở khu <strong>${c}</strong> nha!`,
      (p, c) => `Báo cáo sếp, em đang tăng tốc đến điểm quay <strong>${p}</strong> đây ạ!`
    ],
    'to-hq': [
      (p, c) => `Em từ <strong>${p}</strong> (${c}) đang chạy về báo cáo sếp ở HQ đây ạ!`,
      (p, c) => `Em vừa từ <strong>${c}</strong> về, mang file <strong>${p}</strong> qua HQ liền nè sếp!`,
      (p, c) => `Xong shot ở <strong>${p}</strong> rồi sếp ơi, em ghé AN PHIM HQ 2 giây nhé!`,
      (p, c) => `Em từ khu <strong>${c}</strong> đang tạt về HQ họp nhanh với team ạ!`,
      (p, c) => `Em từ <strong>${p}</strong> về sảnh HQ giao bản dựng cho sếp đây ạ!`
    ],
    'hq-stop': [
      (p, c) => `Em ghé sảnh HQ 2 giây nhận brief <strong>${p}</strong> rồi em đi liền sếp ơi!`,
      (p, c) => `Em từ <strong>${c}</strong> vừa tạt cửa HQ gửi file <strong>${p}</strong> cho sếp nè!`,
      (p, c) => `Em đang dừng trước nhà HQ đón ekip <strong>${p}</strong>, 2 giây thôi ạ!`,
      (p, c) => `Em check-in sảnh HQ xong là phi thẳng qua <strong>${p}</strong> ngay sếp nha!`,
      (p, c) => `Em dừng 2 giây ở HQ lấy thêm đồ rồi chạy tiếp <strong>${p}</strong> liền ạ!`
    ],
    'project-stop': [
      (p, c) => `Em đang dừng 5 giây ở <strong>${p}</strong> giao file cho team <strong>${c}</strong> ạ!`,
      (p, c) => `Em đang check tiến độ trực tiếp tại <strong>${p}</strong>, lát em về báo cáo sếp liền!`,
      (p, c) => `Vừa ghé tới <strong>${p}</strong> (${c}) lấy feedback, 5 giây nữa em chạy về HQ ạ!`,
      (p, c) => `Em dừng trước nhà <strong>${p}</strong> bàn giao bản dựng mới nhất nè sếp ơi!`,
      (p, c) => `Đang ghé <strong>${p}</strong> đón ekip quay xong rồi em quay về HQ ngay ạ!`
    ],
    'internal': [
      (p) => `Dạ sếp, em đang chạy dự án nội bộ <strong>${p}</strong> quanh Campus ạ!`,
      (p) => `Em đang vòng qua sảnh HQ cập nhật tiến độ <strong>${p}</strong> cho sếp nè!`,
      (p) => `Em đang lo việc nhà <strong>${p}</strong> cho AN PHIM mình đây sếp ơi!`,
      (p) => `Vừa ghé HQ xong, em tiếp tục vòng kiểm tra <strong>${p}</strong> ngay ạ!`,
      (p) => `Báo cáo sếp, dự án nội bộ <strong>${p}</strong> vẫn đang chạy rất mượt ạ!`
    ]
  };

  function getCarTripPhase(car) {
    if (car.hqStopTimer > 0) return 'hq-stop';
    if (car.projectStopTimer > 0) return 'project-stop';
    if (!car.districtId || car.districtId === 'campus-ring') return 'internal';
    const sm = car.sampler;
    if (Number.isFinite(sm?.farTurnS) && Number.isFinite(sm?.hqStopS)) {
      const len = sm.len;
      // Forward distance from HQ stop to current car position vs to the far project turnaround:
      // [hqStopS -> farTurnS] = heading OUT to project; [farTurnS -> hqStopS] = returning FROM project to HQ!
      const sinceHq = ((car.s - sm.hqStopS) % len + len) % len;
      const toFar   = ((sm.farTurnS - sm.hqStopS) % len + len) % len;
      return sinceHq <= toFar ? 'to-project' : 'to-hq';
    }
    return 'to-project';
  }

  let bubbleEl = null;
  let bubbleInner = null;
  let bubbleBadge = null;
  let bubbleText = null;
  let bubbleRoute = null;
  let activeBubbleCar = null;
  let activeBubbleUntil = 0;
  let bubbleFadeTimer = null;
  const _bubbleProj = new T.Vector3();
  const _pickSphere = new T.Sphere(new T.Vector3(), 2.35);
  const _pickHitPt = new T.Vector3();

  function ensureBubbleDom() {
    if (bubbleEl || typeof document === 'undefined') return;
    if (!document.getElementById('ap-car-bubble-style')) {
      const st = document.createElement('style');
      st.id = 'ap-car-bubble-style';
      st.textContent = `
        @keyframes apCarBubblePop2D {
          0%   { opacity: 0; transform: scale(0.42, 0.42) translateY(14px) rotate(-4deg); }
          55%  { opacity: 1; transform: scale(1.06, 0.95) translateY(-3px) rotate(1.1deg); }
          80%  { opacity: 1; transform: scale(0.98, 1.02) translateY(0px) rotate(-0.9deg); }
          100% { opacity: 1; transform: scale(1, 1) translateY(0px) rotate(-0.7deg); }
        }
        @keyframes apCarBubbleBob2D {
          0%, 100% { transform: translateY(0px) rotate(-0.7deg); }
          50%      { transform: translateY(-3.5px) rotate(-0.3deg); }
        }
        #ap-car-speech-wrap {
          position: fixed;
          left: 0; top: 0;
          z-index: 950;
          pointer-events: none;
          will-change: transform, opacity;
          display: none;
          padding-bottom: 15px;
        }
        #ap-car-speech-card {
          position: relative;
          min-width: 196px;
          max-width: 282px;
          transform-origin: bottom center;
          transition: opacity 220ms ease, transform 220ms ease;
        }
        #ap-car-speech-card.pop {
          animation: apCarBubblePop2D 340ms cubic-bezier(0.22, 1.38, 0.36, 1) both,
                     apCarBubbleBob2D 2.4s ease-in-out 360ms infinite;
        }
        #ap-car-speech-card.closing {
          opacity: 0;
          transform: scale(0.84) translateY(-8px) rotate(-2deg);
          animation: none;
        }
        /* Crisp 2D solid offset shadow block (AN PHIM Jade-Teal, zero blur!) */
        .ap2d-offset {
          position: absolute;
          inset: 0;
          transform: translate(5px, 5px);
          border-radius: 15px;
          background: var(--ap2d-accent, #1F6E65);
          border: 2.2px solid #18222D;
          z-index: 0;
        }
        /* Main 2D flat editorial cream paper card + crisp ink stroke */
        .ap2d-body {
          position: relative;
          z-index: 1;
          padding: 11px 15px 12px;
          border-radius: 15px;
          background: #FAF6EE;
          border: 2.4px solid #18222D;
          color: #18222D;
          font-family: Inter, system-ui, -apple-system, sans-serif;
          font-size: 12.5px;
          font-weight: 600;
          line-height: 1.44;
        }
        /* Outer 2D comic accent flicks (top-right & bottom-left) */
        .ap2d-flick-tr {
          position: absolute;
          top: -6px; right: -10px;
          width: 14px; height: 22px;
          z-index: 2;
          pointer-events: none;
        }
        .ap2d-flick-bl {
          position: absolute;
          bottom: -8px; left: -9px;
          width: 24px; height: 18px;
          z-index: 2;
          pointer-events: none;
        }
        /* Bold 2D geometric quote marks straddling top-left & bottom-right borders */
        .ap2d-quote-open {
          position: absolute;
          top: -11px; left: 12px;
          width: 24px; height: 18px;
          z-index: 3;
          pointer-events: none;
        }
        .ap2d-quote-close {
          position: absolute;
          bottom: -10px; right: 14px;
          width: 24px; height: 18px;
          z-index: 3;
          pointer-events: none;
        }
        /* Crisp 2D pointed speech tail with matching offset shadow & ink outline */
        .ap2d-tail {
          position: absolute;
          left: 50%;
          bottom: -15px;
          transform: translateX(-50%);
          width: 30px;
          height: 18px;
          z-index: 2;
          pointer-events: none;
          overflow: visible;
        }
        #ap-car-speech-badge {
          display: inline-flex;
          align-items: center;
          gap: 4px;
          margin-bottom: 5px;
          padding: 2px 8px;
          border-radius: 7px;
          background: var(--ap2d-accent, #1F6E65);
          color: #FAF6EE;
          border: 1.6px solid #18222D;
          font-size: 10px;
          font-weight: 800;
          letter-spacing: 0.04em;
          text-transform: uppercase;
        }
        #ap-car-speech-text {
          color: #18222D;
        }
        #ap-car-speech-text strong {
          color: #C95516;
          font-weight: 800;
        }
        #ap-car-speech-route {
          display: none;
          flex-wrap: wrap;
          align-items: center;
          gap: 3px 4px;
          margin-top: 7px;
          padding-top: 6px;
          border-top: 1.5px dashed rgba(24, 34, 45, 0.22);
          font-size: 10px;
          font-weight: 700;
          color: #475569;
          line-height: 1.3;
        }
        #ap-car-speech-route .ap2d-stop {
          padding: 1px 5px;
          border-radius: 5px;
          background: rgba(24, 34, 45, 0.07);
          color: #334155;
        }
        #ap-car-speech-route .ap2d-stop.cur {
          background: var(--ap2d-accent, #1F6E65);
          color: #FAF6EE;
        }
        #ap-car-speech-route .ap2d-arr {
          color: #94A3B8;
          font-weight: 800;
        }
      `;
      document.head.appendChild(st);
    }
    bubbleEl = document.createElement('div');
    bubbleEl.id = 'ap-car-speech-wrap';
    bubbleEl.innerHTML = `
      <div id="ap-car-speech-card">
        <div class="ap2d-offset"></div>
        <svg class="ap2d-quote-open" viewBox="0 0 28 22" fill="none">
          <path d="M2 20V10.5C2 5.2 5.4 2 11 2V6.8C8.6 6.8 7.5 8 7.5 10.2H11.5V20H2ZM16 20V10.5C16 5.2 19.4 2 25 2V6.8C22.6 6.8 21.5 8 21.5 10.2H25.5V20H16Z" fill="#18222D"/>
        </svg>
        <svg class="ap2d-quote-close" viewBox="0 0 28 22" fill="none">
          <path d="M12 2V11.5C12 16.8 8.6 20 3 20V15.2C5.4 15.2 6.5 14 6.5 11.8H2.5V2H12ZM26 2V11.5C26 16.8 22.6 20 17 20V15.2C19.4 15.2 20.5 14 20.5 11.8H16.5V2H26Z" fill="#18222D"/>
        </svg>
        <svg class="ap2d-flick-tr" viewBox="0 0 16 24" fill="none">
          <path d="M4 3C9 8 11 14 10 21" stroke="var(--ap2d-accent, #1F6E65)" stroke-width="2.4" stroke-linecap="round"/>
        </svg>
        <svg class="ap2d-flick-bl" viewBox="0 0 26 20" fill="none">
          <path d="M3 3C4 11 10 16 22 17" stroke="var(--ap2d-accent, #1F6E65)" stroke-width="2.4" stroke-linecap="round"/>
        </svg>
        <div class="ap2d-body">
          <div id="ap-car-speech-badge"></div>
          <div id="ap-car-speech-text"></div>
          <div id="ap-car-speech-route"></div>
        </div>
        <svg class="ap2d-tail" viewBox="0 0 32 20" fill="none">
          <path d="M9 3 L21 17 L27 3 Z" fill="var(--ap2d-accent, #1F6E65)" stroke="#18222D" stroke-width="2" stroke-linejoin="round"/>
          <path d="M4 0 L15 14 L23 0 Z" fill="#FAF6EE"/>
          <path d="M4 1 L15 14 L23 1" stroke="#18222D" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>
        </svg>
      </div>`;
    document.body.appendChild(bubbleEl);
    bubbleInner = bubbleEl.querySelector('#ap-car-speech-card');
    bubbleBadge = bubbleEl.querySelector('#ap-car-speech-badge');
    bubbleText  = bubbleEl.querySelector('#ap-car-speech-text');
    bubbleRoute = bubbleEl.querySelector('#ap-car-speech-route');
  }

  // Multi-option Vietnamese agent speech templates for walking staff (same lively variety as cars!)
  const WALKER_SPEECH_TEMPLATES = {
    'staff-walk': [
      (f, t, act) => `Dạ sếp, em vừa rời <strong>${f}</strong>, đang sang <strong>${t}</strong> để ${act} ạ!`,
      (f, t, act) => `Em đang trên đường qua <strong>${t}</strong> ${act} đây sếp, xong bên <strong>${f}</strong> rồi ạ!`,
      (f, t, act) => `Báo cáo sếp, em đang chạy luồng <strong>${f} → ${t}</strong> (${act}), đúng nhịp luôn ạ!`,
      (f, t, act) => `Sếp cần em ưu tiên việc gì không ạ? Em đang ghé <strong>${t}</strong> để ${act}!`,
      (f, t, act) => `Em tranh thủ qua <strong>${t}</strong> ${act} cho kịp tiến độ cả team sếp nhé!`,
      (f, t, act) => `Dạ em đang di chuyển từ <strong>${f}</strong> tới <strong>${t}</strong> để ${act} ạ!`
    ],
    'staff-pause': [
      (_f, t, act, nxt) => `Dạ sếp, em đang làm việc tại <strong>${t}</strong> (${act}), lát em qua <strong>${nxt}</strong> ạ!`,
      (_f, t, act, nxt) => `Em đang bàn giao nhanh ở <strong>${t}</strong> (${act}), xong em sang <strong>${nxt}</strong> liền sếp ơi!`,
      (_f, t, act, nxt) => `Đang khớp đầu việc tại <strong>${t}</strong> đây sếp — chặng kế tiếp của em là <strong>${nxt}</strong> ạ!`,
      (_f, t, act, nxt) => `Sếp yên tâm nhé, em xử lý xong ${act} ở <strong>${t}</strong> rồi đi thẳng qua <strong>${nxt}</strong> ngay ạ!`,
      (_f, t, act, nxt) => `Dạ em đang kiểm tra nhanh ở <strong>${t}</strong>, mấy giây nữa em sang <strong>${nxt}</strong> ạ!`
    ],
    'director-walk': [
      (f, t, act) => `Đang đi từ <strong>${f}</strong> sang <strong>${t}</strong> để ${act}.`,
      (_f, t, act) => `Ghé <strong>${t}</strong> ${act}, xem tình hình team sao rồi.`,
      (f, t, act) => `Rời <strong>${f}</strong>, qua <strong>${t}</strong> kiểm tra nhanh (${act}).`,
      (f, t) => `Đang đảo một vòng Campus từ <strong>${f}</strong> tới <strong>${t}</strong>.`,
      (_f, t, act) => `Sang <strong>${t}</strong> ${act} rồi vòng về HQ.`
    ],
    'director-pause': [
      (_f, t, act, nxt) => `Đang trao đổi tại <strong>${t}</strong> (${act}), lát nữa qua <strong>${nxt}</strong>.`,
      (_f, t, _act, nxt) => `Đang rà soát ở <strong>${t}</strong>, xong sẽ sang <strong>${nxt}</strong>.`,
      (_f, t, act, nxt) => `Ghé <strong>${t}</strong> ${act} — điểm tiếp theo là <strong>${nxt}</strong>.`,
      (_f, t, _act, nxt) => `Đang check nhanh ở <strong>${t}</strong> trước khi qua <strong>${nxt}</strong>.`,
      (_f, t, act, nxt) => `Đang xem tiến độ tại <strong>${t}</strong> (${act}), kế tiếp ghé <strong>${nxt}</strong>.`
    ]
  };

  let activeBubbleOffsetY = 2.35;
  const _walkerPickSphere = new T.Sphere(new T.Vector3(), 1.45);

  function pickWalker(raycaster) {
    if (!raycaster || !walkers.walkers.length) return null;
    let bestWalker = null;
    let bestDist = Infinity;
    const origin = raycaster.ray.origin;
    for (const w of walkers.walkers) {
      if (!w.ready || !w.root.visible) continue;
      _walkerPickSphere.center.set(w.root.position.x, w.root.position.y + 0.92, w.root.position.z);
      if (raycaster.ray.intersectSphere(_walkerPickSphere, _pickHitPt)) {
        const d = origin.distanceTo(_pickHitPt);
        if (d < bestDist) {
          bestDist = d;
          bestWalker = w;
        }
      }
    }
    return bestWalker ? { walker: bestWalker, distance: bestDist } : null;
  }

  function showWalkerSpeech(w) {
    if (!w) return;
    ensureBubbleDom();
    if (!bubbleEl) return;

    const cur = w.legs[w.legIdx];
    const nextLeg = w.legs[(w.legIdx + 1) % w.legs.length];
    const fromName = escHtml(BUILDING_LABELS_VI[cur?.fromStop?.bld] || 'Campus');
    const toName   = escHtml(BUILDING_LABELS_VI[cur?.toStop?.bld] || 'AN PHIM HQ');
    const nextName = escHtml(BUILDING_LABELS_VI[nextLeg?.toStop?.bld] || 'AN PHIM HQ');
    const actText  = escHtml(cur?.toStop?.action || w.liveTask || 'xử lý công việc');
    const accentHex = '#' + (w.accent || 0x1f6e65).toString(16).padStart(6, '0');

    const modeKey = (w.id === 'director' ? 'director-' : 'staff-') + (w.pauseTimer > 0 ? 'pause' : 'walk');
    const pool = WALKER_SPEECH_TEMPLATES[modeKey] || WALKER_SPEECH_TEMPLATES['staff-walk'];
    let idx = Math.floor(Math.random() * pool.length);
    if (pool.length > 1 && w.lastSpeechKey === `${modeKey}:${idx}`) {
      idx = (idx + 1 + Math.floor(Math.random() * (pool.length - 1))) % pool.length;
    }
    w.lastSpeechKey = `${modeKey}:${idx}`;

    bubbleInner.style.setProperty('--ap2d-accent', accentHex);
    bubbleBadge.textContent = `${w.name} · ${w.role}`;
    bubbleText.innerHTML = pool[idx](fromName, toName, actText, nextName);

    // Compact operational route strip inside the 2D card showing all stops & highlighting current destination
    if (bubbleRoute && Array.isArray(w.stops) && w.stops.length) {
      const curDestBld = cur?.toStop?.bld;
      bubbleRoute.innerHTML = w.stops.map((st, i) => {
        const lbl = escHtml((BUILDING_LABELS_VI[st.bld] || st.bld).replace(/^AN PHIM /, ''));
        const isCur = st.bld === curDestBld;
        return `<span class="ap2d-stop${isCur ? ' cur' : ''}">${lbl}</span>${i < w.stops.length - 1 ? '<span class="ap2d-arr">→</span>' : ''}`;
      }).join('');
      bubbleRoute.style.display = 'flex';
    }

    // Light up the staff member's 3D operational workflow path + active flowing chevrons + waypoint rings!
    routeOverlay.show(w, 6400);

    activeBubbleCar = w;
    activeBubbleOffsetY = 2.18;
    activeBubbleUntil = performance.now() + 6200;
    if (bubbleFadeTimer) { clearTimeout(bubbleFadeTimer); bubbleFadeTimer = null; }

    bubbleEl.style.display = 'block';
    bubbleInner.classList.remove('closing', 'pop');
    void bubbleInner.offsetWidth;
    bubbleInner.classList.add('pop');
    window.requestRender?.();
  }

  function pickCar(raycaster) {
    if (!raycaster || !cars.length) return null;
    let bestCar = null;
    let bestDist = Infinity;
    const origin = raycaster.ray.origin;
    for (const car of cars) {
      if (!car.root.visible) continue;
      _pickSphere.center.set(car.root.position.x, car.root.position.y + 0.95, car.root.position.z);
      if (raycaster.ray.intersectSphere(_pickSphere, _pickHitPt)) {
        const d = origin.distanceTo(_pickHitPt);
        if (d < bestDist) {
          bestDist = d;
          bestCar = car;
        }
      }
    }
    return bestCar ? { car: bestCar, distance: bestDist } : null;
  }

  function showCarSpeech(car) {
    if (!car) return;
    ensureBubbleDom();
    if (!bubbleEl) return;

    const phase = getCarTripPhase(car);
    const pool = SPEECH_TEMPLATES[phase] || SPEECH_TEMPLATES['to-project'];
    let idx = Math.floor(Math.random() * pool.length);
    if (pool.length > 1 && car.lastSpeechKey === `${phase}:${idx}`) {
      idx = (idx + 1 + Math.floor(Math.random() * (pool.length - 1))) % pool.length;
    }
    car.lastSpeechKey = `${phase}:${idx}`;

    const projSafe = escHtml(car.projectName || 'Dự án');
    const clientRaw = String(car.clientName || 'AN PHIM');
    const clientSafe = escHtml(clientRaw);
    const phaseLabel = phase === 'hq-stop'
      ? 'Dừng sảnh HQ · 2s'
      : (phase === 'project-stop'
        ? `Dừng tại ${clientRaw} · 5s`
        : (phase === 'to-hq' ? 'Đang về HQ' : (phase === 'internal' ? 'Nội bộ Campus' : `Đang đi ${clientRaw}`)));

    // AN PHIM 2D flat editorial accents by trip direction (Jade-Teal outbound, Burnt-Orange returning, Deep Navy at HQ, Gold-Amber at Project)
    const accentColor = phase === 'hq-stop'
      ? '#25384B'
      : (phase === 'project-stop' ? '#B97814' : (phase === 'to-hq' ? '#D96B27' : '#1F6E65'));
    bubbleInner.style.setProperty('--ap2d-accent', accentColor);

    bubbleBadge.textContent = phaseLabel;
    bubbleText.innerHTML = pool[idx](projSafe, clientSafe);
    if (bubbleRoute) bubbleRoute.style.display = 'none';
    routeOverlay.hide();

    activeBubbleCar = car;
    activeBubbleOffsetY = 2.35;
    activeBubbleUntil = performance.now() + 4600;
    if (bubbleFadeTimer) { clearTimeout(bubbleFadeTimer); bubbleFadeTimer = null; }

    bubbleEl.style.display = 'block';
    bubbleInner.classList.remove('closing', 'pop');
    // Force reflow so re-clicking the same car replays the spring pop animation!
    void bubbleInner.offsetWidth;
    bubbleInner.classList.add('pop');
    window.requestRender?.();
  }

  // =========================================================================
  // 4B. 2D FLOATING DOCUMENT-LOADING CIRCULAR PROGRESS BADGES (HQ 2s + Project 5s!)
  // =========================================================================
  const RING_CIRC = 2 * Math.PI * 14.5; // r = 14.5 -> 91.1062
  let hqRingPool = null;
  const _ringProj = new T.Vector3();

  function ensureHqRingPool() {
    if (hqRingPool || typeof document === 'undefined') return hqRingPool;
    if (!document.getElementById('ap-hq-ring-style')) {
      const st = document.createElement('style');
      st.id = 'ap-hq-ring-style';
      st.textContent = `
        @keyframes apDocLinePulse {
          0%, 100% { opacity: 0.32; }
          45%      { opacity: 1.0; }
        }
        .ap-hq-stop-ring {
          position: fixed;
          left: 0; top: 0;
          width: 38px; height: 38px;
          z-index: 940;
          pointer-events: none;
          display: none;
          will-change: transform, opacity;
        }
        .ap-hq-stop-ring svg {
          width: 38px; height: 38px;
          display: block;
          filter: drop-shadow(0 2px 5px rgba(18, 28, 38, 0.42));
        }
        .ap-hq-stop-ring .ring-track {
          fill: rgba(24, 34, 45, 0.90);
          stroke: rgba(250, 246, 238, 0.25);
          stroke-width: 2.6;
        }
        .ap-hq-stop-ring .ring-arc {
          fill: none;
          stroke: #f59e0b;
          stroke-width: 3.1;
          stroke-linecap: round;
          transform: rotate(-90deg);
          transform-origin: 19px 19px;
        }
        .ap-hq-stop-ring.project .ring-arc {
          stroke: #14b8a6;
        }
        .ap-hq-stop-ring.done .ring-arc {
          stroke: #22c55e;
        }
        .ap-hq-stop-ring .ring-dot {
          fill: #fef3c7;
        }
        .ap-hq-stop-ring.project .ring-dot {
          fill: #ccfbf1;
        }
        .ap-hq-stop-ring .doc-icon {
          transition: opacity 140ms ease;
        }
        .ap-hq-stop-ring .doc-page {
          fill: #faf6ee;
          stroke: #18222d;
          stroke-width: 1.1;
          stroke-linejoin: round;
        }
        .ap-hq-stop-ring .doc-fold {
          fill: #f59e0b;
        }
        .ap-hq-stop-ring.project .doc-fold {
          fill: #14b8a6;
        }
        .ap-hq-stop-ring .doc-line {
          stroke: #18222d;
          stroke-width: 1.45;
          stroke-linecap: round;
          animation: apDocLinePulse 0.95s ease-in-out infinite;
        }
        .ap-hq-stop-ring .doc-line.l2 { animation-delay: 0.18s; }
        .ap-hq-stop-ring .doc-line.l3 { animation-delay: 0.36s; }
        .ap-hq-stop-ring .ring-check {
          fill: none;
          stroke: #4ade80;
          stroke-width: 2.8;
          stroke-linecap: round;
          stroke-linejoin: round;
          opacity: 0;
        }
        .ap-hq-stop-ring.done .ring-check {
          opacity: 1;
        }
        .ap-hq-stop-ring.done .doc-icon,
        .ap-hq-stop-ring.done .ring-dot {
          opacity: 0;
        }
      `;
      document.head.appendChild(st);
    }
    hqRingPool = Array.from({ length: 16 }, () => {
      const el = document.createElement('div');
      el.className = 'ap-hq-stop-ring';
      el.innerHTML = `<svg viewBox="0 0 38 38" aria-hidden="true">
        <circle class="ring-track" cx="19" cy="19" r="14.5"></circle>
        <circle class="ring-arc" cx="19" cy="19" r="14.5" stroke-dasharray="${RING_CIRC.toFixed(2)}" stroke-dashoffset="${RING_CIRC.toFixed(2)}"></circle>
        <circle class="ring-dot" cx="19" cy="4.5" r="2.2"></circle>
        <g class="doc-icon">
          <path class="doc-page" d="M13.5 11.2 H20.8 L24.5 14.9 V26.8 H13.5 Z"></path>
          <path class="doc-fold" d="M20.6 11.2 V15.1 H24.5 Z"></path>
          <line class="doc-line l1" x1="15.8" y1="17.6" x2="22.2" y2="17.6"></line>
          <line class="doc-line l2" x1="15.8" y1="20.6" x2="22.2" y2="20.6"></line>
          <line class="doc-line l3" x1="15.8" y1="23.6" x2="19.8" y2="23.6"></line>
        </g>
        <path class="ring-check" d="M13.2 19.4 L17.3 23.3 L24.8 15.2"></path>
      </svg>`;
      document.body.appendChild(el);
      return {
        el,
        arc: el.querySelector('.ring-arc'),
        dot: el.querySelector('.ring-dot')
      };
    });
    return hqRingPool;
  }

  function updateHqStopRings(viewCam, domElement, zoomOpts = null) {
    if (!viewCam || !domElement) return false;
    // Sync 1:1 with the "AN PHIM HQ" zoom-out map label (`client-map-labels.js`: smoothstep(span, 95, 130)):
    // keep loading icons 100% visible until "AN PHIM HQ" starts appearing, then smoothly crossfade out!
    const hqLabelOpacity = (zoomOpts?.mapLabelsEnabled !== false && Number.isFinite(zoomOpts?.span))
      ? T.MathUtils.smoothstep(zoomOpts.span, 95, 130)
      : 0;
    const zoomVis = 1.0 - hqLabelOpacity;
    const activeStops = [];
    if (zoomVis > 0.02) {
      for (const c of cars) {
        if (!c.root?.visible) continue;
        if (c.hqStopTimer > 0 || c.hqDoneFlash > 0) {
          activeStops.push({ car: c, mode: 'hq', timer: c.hqStopTimer, flash: c.hqDoneFlash, total: HQ_STOP_SECONDS, flashMax: 0.28 });
        } else if (c.projectStopTimer > 0 || c.projectDoneFlash > 0) {
          activeStops.push({ car: c, mode: 'project', timer: c.projectStopTimer, flash: c.projectDoneFlash, total: PROJECT_STOP_SECONDS, flashMax: 0.32 });
        }
      }
    }
    if (!activeStops.length) {
      if (hqRingPool) {
        for (const slot of hqRingPool) slot.el.style.display = 'none';
      }
      return false;
    }
    const pool = ensureHqRingPool();
    if (!pool) return false;
    const rect = domElement.getBoundingClientRect();
    for (let i = 0; i < pool.length; i++) {
      const slot = pool[i];
      const item = activeStops[i];
      if (!item) {
        slot.el.style.display = 'none';
        continue;
      }
      const { car, mode, timer, flash, total, flashMax } = item;
      _ringProj.set(car.root.position.x, car.root.position.y + 2.45, car.root.position.z);
      _ringProj.project(viewCam);
      if (_ringProj.z < -1 || _ringProj.z > 1) {
        slot.el.style.display = 'none';
        continue;
      }
      const sx = rect.left + (_ringProj.x * 0.5 + 0.5) * rect.width;
      const sy = rect.top  + (-_ringProj.y * 0.5 + 0.5) * rect.height;
      const isDone = timer <= 0 && flash > 0;
      const prog = isDone ? 1.0 : T.MathUtils.clamp(1.0 - timer / total, 0, 1);
      const baseScale = isDone ? (1.0 + 0.16 * Math.sin((flash / flashMax) * Math.PI)) : (0.84 + 0.16 * Math.min(1, prog * 5));
      const scale = baseScale * (0.72 + 0.28 * zoomVis);
      const opacity = (isDone ? T.MathUtils.clamp(flash / (flashMax * 0.8), 0, 1) : 1.0) * zoomVis;

      slot.el.classList.toggle('project', mode === 'project');
      slot.el.classList.toggle('done', isDone);
      slot.arc.style.strokeDashoffset = (RING_CIRC * (1 - prog)).toFixed(2);
      const ang = -Math.PI / 2 + prog * Math.PI * 2;
      slot.dot.setAttribute('cx', (19 + Math.cos(ang) * 14.5).toFixed(2));
      slot.dot.setAttribute('cy', (19 + Math.sin(ang) * 14.5).toFixed(2));
      slot.el.style.opacity = opacity.toFixed(2);
      slot.el.style.display = 'block';
      slot.el.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -100%) scale(${scale.toFixed(3)})`;
    }
    return true;
  }

  // =========================================================================
  // 4C. 2D FLOATING STAFF ACTION ICONS (Music notes ♪♫♬ for Quốc Bảo, ⚡ for Chí Hải, role badges!)
  // =========================================================================
  let staffIconPool = null;
  function ensureStaffIconPool() {
    if (staffIconPool || typeof document === 'undefined') return staffIconPool;
    if (!document.getElementById('ap-staff-icon-style')) {
      const st = document.createElement('style');
      st.id = 'ap-staff-icon-style';
      st.textContent = `
        .ap-staff-act-icon {
          position: fixed;
          left: 0; top: 0;
          padding: 0;
          border: none;
          border-radius: 0;
          background: transparent;
          color: #ff6b35;
          font-family: "Segoe UI Symbol", "Segoe UI", system-ui, sans-serif;
          font-weight: 900;
          font-size: 21px;
          line-height: 1;
          text-align: center;
          text-shadow:
            0 1.2px 0 rgba(255, 253, 248, 0.94),
            0 -1.2px 0 rgba(255, 253, 248, 0.94),
            1.2px 0 0 rgba(255, 253, 248, 0.94),
            -1.2px 0 0 rgba(255, 253, 248, 0.94),
            0 2.5px 6px rgba(18, 28, 40, 0.42);
          z-index: 938;
          pointer-events: none;
          display: none;
          will-change: transform, opacity;
          user-select: none;
        }
        .ap-staff-act-icon.wide {
          font-size: 14px;
          letter-spacing: -0.5px;
        }
      `;
      document.head.appendChild(st);
    }
    staffIconPool = Array.from({ length: 28 }, () => {
      const el = document.createElement('div');
      el.className = 'ap-staff-act-icon';
      document.body.appendChild(el);
      return { el, lastGlyph: '', lastColor: '', lastBg: '' };
    });
    return staffIconPool;
  }

  function updateStaffActionIcons(viewCam, domElement, zoomOpts = null) {
    if (!viewCam || !domElement) return false;
    const hqLabelOpacity = (zoomOpts?.mapLabelsEnabled !== false && Number.isFinite(zoomOpts?.span))
      ? T.MathUtils.smoothstep(zoomOpts.span, 95, 130)
      : 0;
    const zoomVis = 1.0 - hqLabelOpacity;
    const active = [];
    if (zoomVis > 0.04) {
      for (const w of walkers.walkers) {
        if (!w.root?.visible || !w.actionIcons?.length) continue;
        for (const p of w.actionIcons) {
          if (p.alive && p.opacity > 0.02) active.push(p);
        }
      }
    }
    if (!active.length) {
      if (staffIconPool) {
        for (const s of staffIconPool) s.el.style.display = 'none';
      }
      return false;
    }
    const pool = ensureStaffIconPool();
    if (!pool) return false;
    const rect = domElement.getBoundingClientRect();
    for (let i = 0; i < pool.length; i++) {
      const slot = pool[i];
      const p = active[i];
      if (!p) {
        slot.el.style.display = 'none';
        continue;
      }
      _ringProj.set(p.x, p.y, p.z);
      _ringProj.project(viewCam);
      if (_ringProj.z < -1 || _ringProj.z > 1) {
        slot.el.style.display = 'none';
        continue;
      }
      const sx = rect.left + (_ringProj.x * 0.5 + 0.5) * rect.width;
      const sy = rect.top  + (-_ringProj.y * 0.5 + 0.5) * rect.height;
      if (slot.lastGlyph !== p.glyph) {
        slot.lastGlyph = p.glyph;
        slot.el.textContent = p.glyph;
        slot.el.classList.toggle('wide', p.glyph.length > 1);
      }
      if (slot.lastColor !== p.color) { slot.lastColor = p.color; slot.el.style.color = p.color; }
      const sc = p.scale * (0.76 + 0.24 * zoomVis);
      slot.el.style.opacity = (p.opacity * zoomVis).toFixed(2);
      slot.el.style.display = 'block';
      slot.el.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -50%) rotate(${p.tilt.toFixed(1)}deg) scale(${sc.toFixed(3)})`;
    }
    return true;
  }

  function updateSpeechBubble(viewCam, domElement, zoomOpts = null) {
    if (viewCam) _lastViewCam = viewCam;
    const anyRing = updateHqStopRings(viewCam, domElement, zoomOpts);
    const anyStaffIcon = updateStaffActionIcons(viewCam, domElement, zoomOpts);
    if (!activeBubbleCar || !bubbleEl || !viewCam || !domElement) {
      if (anyRing || anyStaffIcon) window.requestRender?.();
      return anyRing || anyStaffIcon;
    }
    const now = performance.now();
    if (!activeBubbleCar.root.visible || now > activeBubbleUntil) {
      if (!bubbleInner.classList.contains('closing')) {
        bubbleInner.classList.add('closing');
        bubbleFadeTimer = setTimeout(() => {
          if (bubbleEl) bubbleEl.style.display = 'none';
          activeBubbleCar = null;
        }, 260);
      }
      return false;
    }

    _bubbleProj.set(
      activeBubbleCar.root.position.x,
      activeBubbleCar.root.position.y + activeBubbleOffsetY,
      activeBubbleCar.root.position.z
    );
    _bubbleProj.project(viewCam);
    if (_bubbleProj.z < -1 || _bubbleProj.z > 1) {
      bubbleEl.style.display = 'none';
      return true;
    }
    const rect = domElement.getBoundingClientRect();
    const sx = rect.left + (_bubbleProj.x * 0.5 + 0.5) * rect.width;
    const sy = rect.top  + (-_bubbleProj.y * 0.5 + 0.5) * rect.height;
    bubbleEl.style.display = 'block';
    bubbleEl.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -100%)`;
    window.requestRender?.();
    return true;
  }

  return {
    root,
    fireflies,
    cars,
    walkers: walkers.walkers,
    syncProjects,
    syncAgents: walkers.syncAgents,
    rebuildWalkways: walkers.rebuildWalkways,
    setHiddenAgentId: walkers.setHiddenAgentId,
    pickCar,
    showCarSpeech,
    pickWalker,
    showWalkerSpeech,
    hideWalkerRoute: routeOverlay.hide,
    updateSpeechBubble,
    getActiveVehicles: () => cars.map(c => ({
      projectId: c.projectId,
      projectName: c.projectName,
      clientName: c.clientName,
      districtId: c.districtId,
      modelKey: c.modelKey
    })),
    getActiveWalkers: () => walkers.walkers.map(w => ({
      id: w.id,
      name: w.name,
      role: w.role,
      isDefaultModel: w.isDefaultModel,
      modelUrl: w.modelUrl,
      from: w.legs[w.legIdx]?.fromStop?.bld || null,
      to: w.legs[w.legIdx]?.toStop?.bld || null,
      paused: w.pauseTimer > 0
    })),
    tick
  };
}
