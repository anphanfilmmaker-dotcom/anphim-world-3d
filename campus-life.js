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
  Fn, float, vec3, vec4, uniform, attribute,
  positionGeometry, uv, cameraViewMatrix, cameraProjectionMatrix,
  sin, cos, exp, length, smoothstep
} from 'three/tsl';
import { GLTFLoader } from './vendor/GLTFLoader.js';
import { campusRingCurve } from './road-surfaces.js';
import { accessRoadAlignment } from './access-roads.js';
import { ghibliWindTSL } from './tsl-shaders/tsl-nature.js';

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
    { name: 'koi-pond',      cx:   0, cz: -38.5, rx: 16.5, rz: 10.5, count: 40, minH: 0.55, maxH: 2.7 },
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
 * Dense closed-loop polyline sampler with exact O(log N) arc-length interpolation.
 * Guarantees smooth right-hand lanes and crisp U-turn arcs with ZERO spline overshoot!
 */
function createLoopSampler(ptsXZ) {
  const n = ptsXZ.length;
  const cum = new Float32Array(n + 1);
  let total = 0;
  for (let i = 0; i < n; i++) {
    const a = ptsXZ[i];
    const b = ptsXZ[(i + 1) % n];
    total += Math.hypot(b[0] - a[0], b[1] - a[1]);
    cum[i + 1] = total;
  }

  return {
    len: total,
    sample(s, outPos, outFwd) {
      const d = ((s % total) + total) % total;
      let lo = 0, hi = n - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (cum[mid] <= d) lo = mid;
        else hi = mid - 1;
      }
      const a = ptsXZ[lo];
      const b = ptsXZ[(lo + 1) % n];
      const segLen = Math.max(1e-5, cum[lo + 1] - cum[lo]);
      const t = (d - cum[lo]) / segLen;
      outPos.set(a[0] + (b[0] - a[0]) * t, 0, a[1] + (b[1] - a[1]) * t);
      outFwd.set((b[0] - a[0]) / segLen, 0, (b[1] - a[1]) / segLen);
    }
  };
}

/**
 * Builds a closed single-lane loop along a closed center curve (`campusRingCurve`) with right-hand offset.
 * `dir = +1` follows curve forward (`+lateral`), `dir = -1` follows curve backward (`-lateral`).
 */
function buildClosedRingLane(curve, dir = 1, lateral = 1.95, step = 1.4) {
  const len = curve.getLength();
  const count = Math.max(48, Math.ceil(len / step));
  const pts = [];
  const p = new T.Vector3();
  const t = new T.Vector3();
  for (let i = 0; i < count; i++) {
    const u = dir > 0 ? (i / count) : (1 - i / count);
    curve.getPointAt(u % 1, p);
    curve.getTangentAt(u % 1, t).normalize();
    // Forward = t * dir; right-hand normal = (-fwd.z, fwd.x) = (-t.z * dir, t.x * dir)
    const rx = -t.z * dir;
    const rz =  t.x * dir;
    pts.push([p.x + rx * lateral, p.z + rz * lateral]);
  }
  return createLoopSampler(pts);
}

/**
 * Builds a smooth closed two-way right-hand touring loop along one or more chained accessRoad curves!
 * Outbound travels on right lane (+laneOffset), sweeps smoothly around a turnaround semicircle,
 * returns on the opposite right lane (-laneOffset), and sweeps cleanly around the start turnaround!
 */
function buildTwoWayHighwayLoop(curves, { laneOffset = 1.45, trimStart = 6.0, trimEnd = 6.0, step = 1.8 } = {}) {
  // Sample centerline points smoothly across all chained curves
  const center = [];
  const tmpP = new T.Vector3();
  for (let ci = 0; ci < curves.length; ci++) {
    const c = curves[ci];
    const len = c.getLength();
    const s0 = ci === 0 ? Math.min(trimStart, len * 0.25) : 0;
    const s1 = ci === curves.length - 1 ? Math.max(s0 + 2, len - Math.min(trimEnd, len * 0.25)) : len;
    const segLen = Math.max(0.5, s1 - s0);
    const n = Math.max(4, Math.ceil(segLen / step));
    for (let i = (ci === 0 ? 0 : 1); i <= n; i++) {
      const u = T.MathUtils.clamp((s0 + (i / n) * segLen) / len, 0, 1);
      c.getPointAt(u, tmpP);
      // Avoid duplicate vertices at curve welds
      if (center.length) {
        const prev = center[center.length - 1];
        if (Math.hypot(tmpP.x - prev[0], tmpP.z - prev[1]) < 0.25) continue;
      }
      center.push([tmpP.x, tmpP.z]);
    }
  }
  if (center.length < 3) return null;

  const m = center.length;
  const fwd = new Array(m);
  for (let i = 0; i < m; i++) {
    const prev = center[Math.max(0, i - 1)];
    const next = center[Math.min(m - 1, i + 1)];
    const dx = next[0] - prev[0], dz = next[1] - prev[1];
    const l = Math.hypot(dx, dz) || 1;
    fwd[i] = [dx / l, dz / l];
  }

  const loopPts = [];
  // 1. Outbound lane (shifted +laneOffset to the right: (-fz, fx))
  for (let i = 0; i < m; i++) {
    const [fx, fz] = fwd[i];
    loopPts.push([center[i][0] + (-fz) * laneOffset, center[i][1] + fx * laneOffset]);
  }
  // 2. Smooth 10-step U-turn semicircle at far end (sweeps from +right around +forward to -right)
  const [ex, ez] = center[m - 1];
  const [efx, efz] = fwd[m - 1];
  const erx = -efz, erz = efx;
  for (let k = 1; k < 10; k++) {
    const ang = (k / 10) * Math.PI; // 0 = +right, PI/2 = +forward, PI = -right
    const cA = Math.cos(ang), sA = Math.sin(ang);
    loopPts.push([
      ex + (erx * cA + efx * sA) * laneOffset,
      ez + (erz * cA + efz * sA) * laneOffset
    ]);
  }
  // 3. Return lane (shifted -laneOffset from outbound = right-hand side of return travel!)
  for (let i = m - 1; i >= 0; i--) {
    const [fx, fz] = fwd[i];
    loopPts.push([center[i][0] - (-fz) * laneOffset, center[i][1] - fx * laneOffset]);
  }
  // 4. Smooth 10-step U-turn semicircle at start end (sweeps from -right around -forward back to +right)
  const [sx, sz] = center[0];
  const [sfx, sfz] = fwd[0];
  const srx = -sfz, srz = sfx;
  for (let k = 1; k < 10; k++) {
    const ang = (k / 10) * Math.PI;
    const cA = Math.cos(ang), sA = Math.sin(ang);
    loopPts.push([
      sx + (-srx * cA - sfx * sA) * laneOffset,
      sz + (-srz * cA - sfz * sA) * laneOffset
    ]);
  }

  return createLoopSampler(loopPts);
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

// Exact front/rear bumper & headlight/taillight coordinates measured from Kenney GLB vertices (+Z forward, minY = 0)
const VEHICLE_SPECS = {
  'sedan':            { scale: 1.06, hl: [0.42, 0.64, 1.24], tl: [0.42, 0.60, -1.29], spotZ: 1.35, shadow: [1.92, 3.05] },
  'sedan-sports':     { scale: 1.12, hl: [0.42, 0.58, 1.24], tl: [0.46, 0.55, -1.29], spotZ: 1.34, shadow: [1.84, 3.15] },
  'suv':              { scale: 1.06, hl: [0.42, 0.64, 1.34], tl: [0.48, 0.60, -1.22], spotZ: 1.44, shadow: [1.94, 3.20] },
  'suv-luxury':       { scale: 1.06, hl: [0.40, 0.50, 1.44], tl: [0.44, 0.74, -1.41], spotZ: 1.54, shadow: [1.94, 3.35] },
  'hatchback-sports': { scale: 1.12, hl: [0.44, 0.54, 1.39], tl: [0.46, 0.78, -1.40], spotZ: 1.49, shadow: [1.84, 3.45] },
  'taxi':             { scale: 1.06, hl: [0.42, 0.64, 1.34], tl: [0.42, 0.64, -1.40], spotZ: 1.44, shadow: [1.94, 3.25] },
  'delivery':         { scale: 1.04, hl: [0.42, 0.64, 1.59], tl: [0.54, 0.45, -1.65], spotZ: 1.69, shadow: [1.96, 3.70] },
  'van':              { scale: 1.06, hl: [0.44, 0.64, 1.34], tl: [0.42, 0.64, -1.40], spotZ: 1.44, shadow: [1.94, 3.25] }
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
          _sharedKenneyCarMat.userData = { notLamp: true };
          if (srcMat && srcMat !== _sharedKenneyCarMat) disposed.add(srcMat);
        } else if (srcMat && srcMat !== _sharedKenneyCarMat && !disposed.has(srcMat)) {
          if (srcMat.map && srcMat.map !== _sharedKenneyCarMat.map) srcMat.map.dispose();
          disposed.add(srcMat);
        }
        o.material = _sharedKenneyCarMat;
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
    // so light projects cleanly FORWARD onto the asphalt (ZERO light leaking onto hood, windshield, or underbody!)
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

  const rig = {
    root,
    wheels: [],
    wheelScale: s,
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
      if (o.isMesh) {
        o.castShadow = false;
        o.receiveShadow = true;
      }
      if (DRIVING_WHEEL_NAMES.has(o.name)) {
        rig.wheels.push(o);
      }
    });

    modelSlot.add(clone);
    if (shadowMesh) shadowMesh.visible = true;
    for (const lm of lensMeshes) lm.visible = true;
    rig.ready = true;
  });

  return rig;
}

/**
 * Creates the full Living World system (Night Fireflies + World-Wide Collision-Free EV Traffic).
 */
export function createCampusLife(scene, terrain, L) {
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

  // --- 1. NIGHT FIREFLIES ---
  const fireflies = buildFireflies(terrain);
  root.add(fireflies.mesh);

  // --- 2. WORLD-WIDE COLLISION-FREE EV TRAFFIC ---
  const cars = [];
  const routes = new Map();

  // Route 1 & 2: Campus Ring Boulevard (Inner +1 & Outer -1 separated right-hand lanes)
  if (L?.roadPlan?.ringCorners) {
    const ring = campusRingCurve(L.roadPlan);
    routes.set('campus-in',  buildClosedRingLane(ring,  1, 1.95));
    routes.set('campus-out', buildClosedRingLane(ring, -1, 1.95));
  }

  // Routes 3..7: ALL inter-district highways across the entire AN PHIM World!
  const accessList = L?.expansion?.clientDistricts?.accessRoads || [];
  const byId = new Map(accessList.map(r => [r.id, r]));
  const curveOf = id => byId.has(id) ? accessRoadAlignment(byId.get(id)).curve : null;

  const studioC   = curveOf('road:district-studio-ascent');
  const k87kC     = curveOf('road:district-branch-northwest');
  const f35C      = curveOf('road:district-branch-northeast');
  const bridgeC   = curveOf('road:district-bridge-east');
  const vistaxC   = curveOf('road:district-island-north');
  const kolor9C   = curveOf('road:district-island-south');
  const southRivC = curveOf('road:district-river-south');

  if (studioC)   routes.set('hwy-hollywood', buildTwoWayHighwayLoop([studioC], { laneOffset: 1.42, trimStart: 12.5, trimEnd: 5.5 }));
  if (k87kC)     routes.set('hwy-k87k',      buildTwoWayHighwayLoop([k87kC],   { laneOffset: 1.42, trimStart: 11.0, trimEnd: 5.5 }));
  if (f35C)      routes.set('hwy-f35',       buildTwoWayHighwayLoop([f35C],    { laneOffset: 1.42, trimStart: 13.5, trimEnd: 5.5 }));
  if (bridgeC && vistaxC) routes.set('hwy-east-vistax', buildTwoWayHighwayLoop([bridgeC, vistaxC], { laneOffset: 1.42, trimStart: 12.5, trimEnd: 5.5 }));
  if (kolor9C) {
    // Runs cleanly from south of the East Bridge Y-fork straight through 9KOLOR's scenic curved avenue (zero Y-fork crossing!)
    const k9Slot = (L?.expansion?.clientDistricts?.slots || []).find(s => s.clientId === '9kolor');
    const k9Pts = k9Slot?.road?.points?.map(([u, v]) => new T.Vector3(k9Slot.gateXZ[0] + u, 0, k9Slot.gateXZ[1] + v));
    const k9Curves = k9Pts && k9Pts.length >= 2
      ? [kolor9C, new T.CatmullRomCurve3(k9Pts.slice(0, -1), false, 'centripetal')]
      : [kolor9C];
    routes.set('hwy-east-9kolor', buildTwoWayHighwayLoop(k9Curves, { laneOffset: 1.38, trimStart: 8.5, trimEnd: 8.0 }));
  }
  if (southRivC) routes.set('hwy-south-river', buildTwoWayHighwayLoop([southRivC], { laneOffset: 1.42, trimStart: 12.5, trimEnd: 7.0 }));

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

  // 10 real Kenney Car Kit GLB vehicles covering the ENTIRE AN PHIM World (zero identical twins on the same route!)
  const FLEET = [
    // Campus Ring Boulevard (4 cars: 2 inner lane, 2 outer lane)
    { route: 'campus-in',       sFrac: 0.14, cruise: 5.6, model: 'sedan-sports' },     // Sporty Coupe w/ Spoiler
    { route: 'campus-in',       sFrac: 0.64, cruise: 5.8, model: 'suv-luxury' },       // Amber Luxury SUV
    { route: 'campus-out',      sFrac: 0.26, cruise: 5.6, model: 'hatchback-sports' }, // Mint Sporty Hatchback
    { route: 'campus-out',      sFrac: 0.76, cruise: 5.2, model: 'taxi' },             // Golden Studio Taxi
    // Inter-District World Highways (6 touring cars across all outer biomes!)
    { route: 'hwy-hollywood',   sFrac: 0.15, cruise: 6.4, model: 'delivery' },         // Studio Gear Delivery Truck -> Film Studio / HOLLYWOOD
    { route: 'hwy-k87k',        sFrac: 0.22, cruise: 6.2, model: 'suv' },              // Emerald 4x4 SUV -> K87K Snow Mountain
    { route: 'hwy-f35',         sFrac: 0.30, cruise: 6.6, model: 'sedan' },            // Terracotta Sedan -> F35STORY Red Canyon
    { route: 'hwy-east-vistax', sFrac: 0.08, cruise: 6.4, model: 'van' },              // Cobalt Crew Van -> East Bridge & VistaX
    { route: 'hwy-east-9kolor', sFrac: 0.56, cruise: 6.0, model: 'sedan-sports' },     // Sporty Coupe -> 9KOLOR Countryside Avenue
    { route: 'hwy-south-river', sFrac: 0.18, cruise: 6.8, model: 'hatchback-sports' }  // Coastal Hatchback -> CleverGroup Beach
  ];

  const carsGroup = new T.Group();
  carsGroup.name = 'campus-ev-traffic';
  carsGroup.userData.keepInArrivalZone = true;
  carsGroup.userData.isTrafficVehicle = true;
  carsGroup.userData.notLamp = true;
  root.add(carsGroup);

  for (let i = 0; i < FLEET.length; i++) {
    const spec = FLEET[i];
    const sampler = routes.get(spec.route);
    if (!sampler || sampler.len < 8) continue;
    const built = buildTrafficVehicleRig(spec.model, sharedMats);
    carsGroup.add(built.root);
    cars.push({
      id: i,
      ...built,
      routeKey: spec.route,
      sampler,
      s: ((spec.sFrac % 1) + 1) % 1 * sampler.len,
      cruise: spec.cruise,
      speed: spec.cruise,
      braking: 0,
      wheelAngle: 0,
      wx: 0,
      wz: 0,
      fx: 0,
      fz: 1
    });
  }

  // Group cars by route for exact same-lane IDM spacing
  const byRoute = new Map();
  for (const car of cars) {
    if (!byRoute.has(car.routeKey)) byRoute.set(car.routeKey, []);
    byRoute.get(car.routeKey).push(car);
  }

  const _pos = new T.Vector3();
  const _fwd = new T.Vector3();

  const SAFE_FOLLOW_GAP = 12.5;
  const HARD_MIN_GAP    = 7.0;
  const MAX_ACCEL       = 2.8;
  const MAX_BRAKE       = 7.5;

  function placeCarOnRoad(car) {
    car.sampler.sample(car.s, _pos, _fwd);
    car.wx = _pos.x;
    car.wz = _pos.z;
    car.fx = _fwd.x;
    car.fz = _fwd.z;

    const axleHalf = 0.95;
    const yFront = roadYAt(car.wx + car.fx * axleHalf, car.wz + car.fz * axleHalf);
    const yRear  = roadYAt(car.wx - car.fx * axleHalf, car.wz - car.fz * axleHalf);
    const wy = 0.5 * (yFront + yRear);

    car.root.position.set(car.wx, wy, car.wz);
    car.root.rotation.order = 'YXZ';
    car.root.rotation.y = Math.atan2(car.fx, car.fz);
    car.root.rotation.x = -Math.atan2(yFront - yRear, axleHalf * 2);
  }

  for (const car of cars) placeCarOnRoad(car);

  function tick(elapsedSec, dtSec, nightAmount = 0, playerPos = null) {
    fireflies.setNight(nightAmount);
    if (!cars.length) return false;

    const dt = Math.min(Math.max(dtSec || 0.016, 0), 0.05);
    const nightOn = T.MathUtils.smoothstep(nightAmount, 0.35, 0.80);

    // 1. Compute target speed for each car (same-route spacing + global 3D junction/bridge yield + player yield)
    for (const car of cars) {
      let targetSpeed = car.cruise;
      const loopLen = car.sampler.len;
      const peers = byRoute.get(car.routeKey);

      // A. Same-route longitudinal spacing
      if (peers && peers.length > 1) {
        let minGap = Infinity;
        let leadSpeed = car.cruise;
        for (const other of peers) {
          if (other === car) continue;
          const gap = ((other.s - car.s) % loopLen + loopLen) % loopLen;
          if (gap > 0.001 && gap < minGap) {
            minGap = gap;
            leadSpeed = other.speed;
          }
        }
        if (minGap < SAFE_FOLLOW_GAP) {
          const factor = T.MathUtils.clamp((minGap - HARD_MIN_GAP) / (SAFE_FOLLOW_GAP - HARD_MIN_GAP), 0, 1);
          targetSpeed = Math.min(targetSpeed, leadSpeed * factor);
        }
      }

      // B. Global 3D anti-collision across ALL cars (protects shared East Bridge & Y-forks!)
      const rx = -car.fz, rz = car.fx;
      for (const other of cars) {
        if (other === car) continue;
        const dx = other.wx - car.wx;
        const dz = other.wz - car.wz;
        const distSq = dx * dx + dz * dz;
        if (distSq > 16 * 16) continue;
        const along = dx * car.fx + dz * car.fz;
        const across = Math.abs(dx * rx + dz * rz);
        const dirDot = car.fx * other.fx + car.fz * other.fz;
        // Parallel opposite lanes (dirDot < -0.82) pass cleanly with 2.84m separation;
        // same-direction or Y-fork crossing paths yield smoothly!
        const isForkCross = dirDot > -0.82;
        const corridorW = isForkCross ? 3.4 : 2.1;
        if (along > -0.2 && along < 12.5 && across < corridorW) {
          const otherSeesMe = ((car.wx - other.wx) * other.fx + (car.wz - other.wz) * other.fz) > -0.2;
          if (!otherSeesMe || car.id > other.id) {
            const f3d = T.MathUtils.clamp((along - 5.6) / (12.5 - 5.6), 0, 1);
            targetSpeed = Math.min(targetSpeed, other.speed * f3d);
            if (along < 6.0) targetSpeed = 0;
          }
        }
      }

      // C. Politely yield to player walking onto the road
      if (playerPos) {
        const dx = playerPos.x - car.wx;
        const dz = playerPos.z - car.wz;
        const along = dx * car.fx + dz * car.fz;
        const across = Math.abs(dx * rx + dz * rz);
        if (along > 0.5 && along < 8.5 && across < 2.1) {
          targetSpeed = 0;
        }
      }

      if (targetSpeed < car.speed) {
        car.speed = Math.max(targetSpeed, car.speed - MAX_BRAKE * dt);
        car.braking = Math.min(1, car.braking + dt * 5.0);
      } else {
        car.speed = Math.min(targetSpeed, car.speed + MAX_ACCEL * dt);
        car.braking = Math.max(0, car.braking - dt * 3.5);
      }
    }

    // 2. Advance every car with HARD minimum-gap clamp (same-route + global 3D guard!)
    for (const car of cars) {
      const loopLen = car.sampler.len;
      let stepDist = car.speed * dt;
      const peers = byRoute.get(car.routeKey);
      if (peers && peers.length > 1) {
        for (const other of peers) {
          if (other === car) continue;
          const gap = ((other.s - car.s) % loopLen + loopLen) % loopLen;
          const maxSafe = Math.max(0, gap - HARD_MIN_GAP);
          if (stepDist > maxSafe) {
            stepDist = maxSafe;
            car.speed = Math.min(car.speed, other.speed);
            car.braking = 1.0;
          }
        }
      }
      // Global 3D hard stop if another car is right in front or crossing a Y-fork
      const rx = -car.fz, rz = car.fx;
      for (const other of cars) {
        if (other === car) continue;
        const dx = other.wx - car.wx, dz = other.wz - car.wz;
        const along = dx * car.fx + dz * car.fz;
        const across = Math.abs(dx * rx + dz * rz);
        const dirDot = car.fx * other.fx + car.fz * other.fz;
        const corridorW = dirDot > -0.82 ? 3.1 : 1.95;
        if (along > -0.2 && along < 5.5 && across < corridorW) {
          const otherSeesMe = ((car.wx - other.wx) * other.fx + (car.wz - other.wz) * other.fz) > -0.2;
          if (!otherSeesMe || car.id > other.id) {
            stepDist = 0;
            car.speed = 0;
            car.braking = 1.0;
            break;
          }
        }
      }

      car.s = ((car.s + stepDist) % loopLen + loopLen) % loopLen;
      car.wheelAngle += stepDist / (0.30 * (car.wheelScale || 1));
      for (const wg of car.wheels) wg.rotation.x = car.wheelAngle;

      // Crisp balanced dual SpotLight headlights (activated cleanly as soon as GLB resolves)
      const activeNight = car.ready ? nightOn : 0;
      car.headMat.emissiveIntensity = 0.28 + activeNight * 4.2;
      car.tailMat.emissiveIntensity = 0.30 + activeNight * 1.85 + car.braking * 2.4;
      const spotPower = activeNight * 26.0;
      for (const sp of car.spotLights) sp.intensity = spotPower;

      placeCarOnRoad(car);
    }

    return true;
  }

  return { root, fireflies, cars, routes, tick };
}
