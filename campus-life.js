/**
 * campus-life.js
 * P1 Living World Systems (WebGPU + TSL v3, 60 FPS):
 *  1. GPU Instanced Night Fireflies (1 draw call, 0 ms by day!) across:
 *     - Campus Koi Pond ([0, -38.5])
 *     - Flower Hill ([264, 64], hugging the 5m blooming mound!)
 *     - 9KOLOR countryside groves & wildflower trails
 *     - VistaX lush meadows & central park
 *  2. Collision-Free Stylized Campus Mini EV Traffic (6 vehicles on 2 separated right-hand lanes):
 *     - Follows exact `campusRingCurve(L.roadPlan)` asphalt lanes (+1.95m & -1.95m)
 *     - IDM longitudinal spacing + hard minimum-gap clamp (mathematically IMPOSSIBLE to drive through each other!)
 *     - Brake lights brighten on deceleration; yields politely to player in Walk/Character mode
 *     - Crisp LED headlights, red taillights, rotating wheels, and zero-PointLight additive night beams
 */
import * as T from 'three';
import {
  Fn, float, vec2, vec3, vec4, uniform, attribute,
  positionGeometry, uv, cameraViewMatrix, cameraProjectionMatrix,
  sin, cos, exp, length, smoothstep, clamp
} from 'three/tsl';
import { campusRingCurve } from './road-surfaces.js';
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
    // Campus Koi Pond (hovering over water, lily pads, red bridge & stone lanterns)
    { name: 'koi-pond',      cx:   0, cz: -38.5, rx: 16.5, rz: 10.5, count: 40, minH: 0.55, maxH: 2.7 },
    // Flower Hill (hugging the 5m mound terraces & summit gazebo)
    { name: 'flower-hill',   cx: 264, cz:  64.0, rx: 17.5, rz: 17.5, count: 40, minH: 0.65, maxH: 2.8, moundR: 14, moundH: 5.0 },
    // 9KOLOR romantic meadows, curved lanes & trail to Flower Hill
    { name: '9kolor-west',   cx: 168, cz:  46.0, rx: 16.0, rz: 13.0, count: 22, minH: 0.60, maxH: 2.6 },
    { name: '9kolor-center', cx: 198, cz:  58.0, rx: 17.0, rz: 14.0, count: 26, minH: 0.60, maxH: 2.8 },
    { name: '9kolor-trail',  cx: 230, cz:  60.0, rx: 15.0, rz: 12.0, count: 20, minH: 0.60, maxH: 2.6 },
    // VistaX lush meadows, cottages & shared central wildflower park between VistaX & 9KOLOR
    { name: 'vistax-west',   cx: 172, cz: -16.0, rx: 16.0, rz: 13.0, count: 22, minH: 0.60, maxH: 2.6 },
    { name: 'vistax-center', cx: 208, cz: -24.0, rx: 18.0, rz: 14.0, count: 26, minH: 0.60, maxH: 2.8 },
    { name: 'vistax-park',   cx: 194, cz:  16.0, rx: 20.0, rz: 15.0, count: 24, minH: 0.60, maxH: 2.7 }
  ];

  const total = ZONES.reduce((s, z) => s + z.count, 0);
  const geo = new T.PlaneGeometry(1, 1);
  const basePosScale = new Float32Array(total * 4);
  const motionParams = new Float32Array(total * 4); // [phase, driftSpeed, pulseSpeed, hueMix]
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

  // Camera-facing GPU billboard + smooth 3D Lissajous floating path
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
    // Gentle size breathe synchronized with bioluminescent glow pulse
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

    // Organic on/off summer firefly blink (stays softly dim then blooms brightly!)
    const wave = sin(uTime.mul(mot.z).add(mot.x.mul(2.3))).mul(0.5).add(0.5);
    const blink = smoothstep(0.18, 0.92, wave);
    // Warm golden-lime bioluminescence (#e4ff6b -> #ffc845)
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
      // Over Koi pond water, ensure minimum elevation is above water level (~0.2m)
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
 * 2. Stylized Compact Campus EV / Shuttle mesh factory (cozy modern architectural diorama proportions).
 * Local +Z = forward, Y = 0 sits cleanly on asphalt surface!
 */
function buildStylizedCarMesh(bodyHex, accentHex, sharedMats) {
  const root = new T.Group();
  root.name = 'campus-ev-car';

  const bodyMat = new T.MeshStandardNodeMaterial({ color: bodyHex, roughness: 0.34, metalness: 0.14 });
  const trimMat = new T.MeshStandardNodeMaterial({ color: accentHex, roughness: 0.42, metalness: 0.20 });

  // Lower sculpted body chassis (L = 3.05m, W = 1.42m, H = 0.52m)
  // Uses a dedicated soft contact-shadow quad under the car (moving cars skip static shadow map to prevent frozen ghost shadows!)
  const chassis = new T.Mesh(new T.BoxGeometry(1.42, 0.48, 3.02), bodyMat);
  chassis.position.set(0, 0.50, 0);
  chassis.receiveShadow = true;
  root.add(chassis);

  // Soft grounded contact shadow following the car smoothly at 60 FPS
  if (sharedMats.shadowMat) {
    const sh = new T.Mesh(sharedMats.shadowGeo, sharedMats.shadowMat);
    sh.position.set(0, 0.025, 0);
    sh.rotation.x = -Math.PI / 2;
    sh.renderOrder = 2;
    root.add(sh);
  }

  // Subtle front hood & rear bumper accents
  const bumperF = new T.Mesh(new T.BoxGeometry(1.46, 0.16, 0.14), sharedMats.bumper);
  bumperF.position.set(0, 0.32, 1.50);
  root.add(bumperF);
  const bumperR = new T.Mesh(new T.BoxGeometry(1.46, 0.16, 0.14), sharedMats.bumper);
  bumperR.position.set(0, 0.32, -1.50);
  root.add(bumperR);

  // Side accent stripe
  const stripe = new T.Mesh(new T.BoxGeometry(1.45, 0.07, 2.55), trimMat);
  stripe.position.set(0, 0.42, 0);
  root.add(stripe);

  // Cabin glasshouse + roof cap (slightly tapered modern cozy EV silhouette)
  const cabinGlass = new T.Mesh(new T.BoxGeometry(1.26, 0.50, 1.72), sharedMats.cabinGlass);
  cabinGlass.position.set(0, 0.96, -0.08);
  root.add(cabinGlass);

  const roof = new T.Mesh(new T.BoxGeometry(1.22, 0.10, 1.58), bodyMat);
  roof.position.set(0, 1.24, -0.10);
  root.add(roof);

  // 4 rotating wheels with alloy hubs (radius = 0.28m -> axle at Y = 0.28m sits flush on Y = 0!)
  const wheels = [];
  const wheelCoords = [
    [-0.70, 0.28,  0.92],
    [ 0.70, 0.28,  0.92],
    [-0.70, 0.28, -0.92],
    [ 0.70, 0.28, -0.92]
  ];
  for (const [wx, wy, wz] of wheelCoords) {
    const wg = new T.Group();
    wg.position.set(wx, wy, wz);
    const tire = new T.Mesh(sharedMats.tireGeo, sharedMats.tire);
    tire.rotation.z = Math.PI / 2;
    const hub = new T.Mesh(sharedMats.hubGeo, sharedMats.hub);
    hub.rotation.z = Math.PI / 2;
    wg.add(tire, hub);
    root.add(wg);
    wheels.push(wg);
  }

  // Per-car LED Headlights & Taillights (brake lights brighten dynamically when braking!)
  // CRITICAL: `notLamp: true` prevents day-night.js static streetlamp scanner from spawning frozen PointLights behind moving cars!
  const headMat = new T.MeshStandardNodeMaterial({
    color: 0xf8fafc,
    emissive: 0xfff3d4,
    emissiveIntensity: 0.25,
    roughness: 0.18
  });
  headMat.userData = { noDedup: true, dynamicMaterial: true, notLamp: true };

  const tailMat = new T.MeshStandardNodeMaterial({
    color: 0xb91c1c,
    emissive: 0xff2828,
    emissiveIntensity: 0.35,
    roughness: 0.22
  });
  tailMat.userData = { noDedup: true, dynamicMaterial: true, notLamp: true };

  for (const sx of [-0.46, 0.46]) {
    const hl = new T.Mesh(sharedMats.lampGeo, headMat);
    hl.position.set(sx, 0.56, 1.52);
    root.add(hl);

    const tl = new T.Mesh(sharedMats.lampGeo, tailMat);
    tl.position.set(sx, 0.58, -1.52);
    root.add(tl);
  }

  // Real attached SpotLight headlight (child of car.root -> moves 1:1 with car, castShadow = false -> ~0.3ms GPU!)
  // Lights up wet asphalt, raised curbs, crosswalks, tree trunks & the rear bumper of any car ahead!
  const spotLight = new T.SpotLight(0xfff1cf, 0, 16, 0.56, 0.78, 1.65);
  spotLight.name = 'campus-ev-headlight-spot';
  spotLight.castShadow = false;
  spotLight.position.set(0, 0.72, 1.56);
  spotLight.target.position.set(0, 0.05, 8.8);
  root.add(spotLight, spotLight.target);

  // Subtle dual-lamp atmospheric beam cone right out of the left & right lenses (complements the real SpotLight!)
  const beamsGroup = new T.Group();
  beamsGroup.visible = false;
  const beam = new T.Mesh(sharedMats.beamGeo, sharedMats.beamMat);
  beam.position.set(0, 0.08, 4.45);
  beam.rotation.x = -Math.PI / 2;
  beam.renderOrder = 3;
  beamsGroup.add(beam);
  root.add(beamsGroup);

  return { root, wheels, headMat, tailMat, beamsGroup, spotLight };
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

function makeHeadlightBeamTexture() {
  if (typeof document === 'undefined') return null;
  // On PlaneGeometry rotated -PI/2 around X: canvas y=0 is local -Z (RIGHT AT THE FRONT BUMPER),
  // and canvas y=256 is local +Z (FAR AHEAD ON THE ROAD)!
  const W = 256, H = 256;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, W, H);

  // Draw 2 overlapping silky-soft Gaussian headlight cones fanning forward from left & right lamps (y=0 -> y=256)
  const img = ctx.createImageData(W, H);
  const d = img.data;
  const lamps = [-0.18, 0.18]; // normalized X offset of left/right headlights inside 2.8m-wide quad
  for (let py = 0; py < H; py++) {
    const v = py / (H - 1); // 0 = right at front bumper, 1 = 6m ahead
    // Smooth entry right at bumper (avoids hard cut at v=0) & smooth exponential falloff hitting exact 0 at v=1
    const entry = Math.min(1, v / 0.06);
    const fadeLong = Math.pow(Math.max(0, 1 - v), 1.85) * Math.exp(-v * 1.45);
    const coneHalfW = 0.095 + v * 0.29; // fans smoothly wider as beam travels forward
    for (let px = 0; px < W; px++) {
      const u = (px / (W - 1)) * 2 - 1; // -1 .. +1
      // Guarantee exact 0 alpha well before left/right edges
      const edgeX = Math.max(0, 1 - Math.pow(Math.abs(u), 3.0));
      let val = 0;
      for (const lx of lamps) {
        const dx = (u - lx) / coneHalfW;
        val += Math.exp(-0.5 * dx * dx * 2.2);
      }
      const alpha = Math.min(1, val * 0.72) * entry * fadeLong * edgeX;
      const idx = (py * W + px) * 4;
      d[idx]     = 255;
      d[idx + 1] = 244;
      d[idx + 2] = 212;
      d[idx + 3] = Math.round(Math.max(0, Math.min(1, alpha)) * 255);
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new T.CanvasTexture(c);
  tex.colorSpace = T.SRGBColorSpace;
  return tex;
}

/**
 * Creates the full Living World system (Night Fireflies + Collision-Free Campus Ring EV Traffic).
 */
export function createCampusLife(scene, terrain, L) {
  const root = new T.Group();
  root.name = 'anphim-campus-life';
  scene.add(root);

  // --- 1. NIGHT FIREFLIES ---
  const fireflies = buildFireflies(terrain);
  root.add(fireflies.mesh);

  // --- 2. COLLISION-FREE CAMPUS RING EV TRAFFIC ---
  const cars = [];
  let loopLen = 0;
  let ringCurve = null;
  let beamMat = null;

  if (L?.roadPlan?.ringCorners) {
    ringCurve = campusRingCurve(L.roadPlan);
    loopLen = ringCurve.getLength();

    const beamTex = makeHeadlightBeamTexture();
    const shadowTex = makeCarShadowTexture();
    beamMat = new T.MeshBasicNodeMaterial({
      map: beamTex,
      color: 0xfff1cc,
      transparent: true,
      opacity: 0.0,
      blending: T.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4
    });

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
      bumper: new T.MeshStandardNodeMaterial({ color: 0x262d36, roughness: 0.62, metalness: 0.25 }),
      cabinGlass: new T.MeshStandardNodeMaterial({ color: 0x1b3440, roughness: 0.14, metalness: 0.35 }),
      tire: new T.MeshStandardNodeMaterial({ color: 0x1d2228, roughness: 0.86, metalness: 0.05 }),
      hub: new T.MeshStandardNodeMaterial({ color: 0xd4dce4, roughness: 0.32, metalness: 0.70 }),
      tireGeo: new T.CylinderGeometry(0.28, 0.28, 0.20, 14),
      hubGeo: new T.CylinderGeometry(0.15, 0.15, 0.215, 10),
      lampGeo: new T.BoxGeometry(0.24, 0.11, 0.06),
      beamGeo: new T.PlaneGeometry(2.8, 6.0),
      shadowGeo: new T.PlaneGeometry(1.88, 3.45),
      shadowMat,
      beamMat
    };

    // 6 stylish Campus EVs on 2 strictly separated right-hand lanes (3 per lane, spaced ~125m apart!)
    // Lane +1 (dir = +1, lateral = +1.95m right-hand inside lane) & Lane -1 (dir = -1, lateral = -1.95m right-hand outside lane)
    const FLEET = [
      // Lane +1 (travels +s)
      { lane:  1, sFrac: 0.04, cruise: 5.2, body: 0xf4efe4, accent: 0xed8038 }, // Ivory + AN PHIM Orange
      { lane:  1, sFrac: 0.37, cruise: 6.1, body: 0x2f7d73, accent: 0xf2e8d5 }, // Jade Teal + Cream
      { lane:  1, sFrac: 0.70, cruise: 4.9, body: 0xed8038, accent: 0x24303c }, // AN PHIM Orange + Slate
      // Lane -1 (travels -s, opposite separated lane -> 3.90m center-to-center = ZERO crossing!)
      { lane: -1, sFrac: 0.18, cruise: 5.6, body: 0x3b5875, accent: 0xe6ecf2 }, // Coastal Slate Blue
      { lane: -1, sFrac: 0.52, cruise: 4.8, body: 0xd97d54, accent: 0xf6f1e6 }, // Warm Terracotta
      { lane: -1, sFrac: 0.85, cruise: 6.0, body: 0x5c8a5e, accent: 0xf3ead8 }  // Sage Studio Shuttle
    ];

    const carsGroup = new T.Group();
    carsGroup.name = 'campus-ev-traffic';
    carsGroup.userData.notLamp = true;
    root.add(carsGroup);

    for (const spec of FLEET) {
      const built = buildStylizedCarMesh(spec.body, spec.accent, sharedMats);
      carsGroup.add(built.root);
      cars.push({
        ...built,
        lane: spec.lane,
        dir: spec.lane, // +1 travels +s, -1 travels -s -> strictly right-hand traffic!
        lateralOffset: spec.lane * 1.95,
        s: ((spec.sFrac % 1) + 1) % 1 * loopLen,
        cruise: spec.cruise,
        speed: spec.cruise,
        braking: 0,
        wheelAngle: 0
      });
    }
  }

  // Reusable scratch vectors (zero per-frame GC allocations!)
  const _p = new T.Vector3();
  const _tan = new T.Vector3();
  const _fwd = new T.Vector3();
  const _right = new T.Vector3();
  const _pos = new T.Vector3();

  const SAFE_FOLLOW_GAP = 12.0; // Begin smooth deceleration when closing within 12m of car ahead
  const HARD_MIN_GAP    = 6.8;  // Mathematically enforced minimum center-to-center distance (car length = 3.05m -> >= 3.75m bumper gap!)
  const MAX_ACCEL       = 2.6;
  const MAX_BRAKE       = 6.8;

  function placeCarOnRoad(car) {
    const u = ((car.s % loopLen) + loopLen) % loopLen / loopLen;
    ringCurve.getPointAt(u, _p);
    ringCurve.getTangentAt(u, _tan).normalize();

    // Forward direction along lane travel
    _fwd.copy(_tan).multiplyScalar(car.dir);
    // Curve right vector (-tan.z, 0, tan.x) -> lane +1 sits +1.95m, lane -1 sits -1.95m (3.90m separated!)
    _right.set(-_tan.z, 0, _tan.x);

    const wx = _p.x + _right.x * car.lateralOffset;
    const wz = _p.z + _right.z * car.lateralOffset;

    // Sample exact asphalt surface height at front & rear axles so all 4 tires hug slopes cleanly
    const axleHalf = 0.95;
    const yFront = (terrain?.height ? terrain.height(wx + _fwd.x * axleHalf, wz + _fwd.z * axleHalf) : 0) + 0.072;
    const yRear  = (terrain?.height ? terrain.height(wx - _fwd.x * axleHalf, wz - _fwd.z * axleHalf) : 0) + 0.072;
    const wy = 0.5 * (yFront + yRear);

    car.root.position.set(wx, wy, wz);
    car.root.rotation.order = 'YXZ';
    car.root.rotation.y = Math.atan2(_fwd.x, _fwd.z);
    car.root.rotation.x = -Math.atan2(yFront - yRear, axleHalf * 2);
  }

  // Initial placement on frame 0
  for (const car of cars) placeCarOnRoad(car);

  const lanes = [
    cars.filter(c => c.lane === 1),
    cars.filter(c => c.lane === -1)
  ];

  function tick(elapsedSec, dtSec, nightAmount = 0, playerPos = null) {
    // 1. Update Night Fireflies (0 ms when day!)
    fireflies.setNight(nightAmount);

    if (!cars.length || !ringCurve || loopLen <= 0) return false;
    const dt = Math.min(Math.max(dtSec || 0.016, 0), 0.05);
    const nightOn = T.MathUtils.smoothstep(nightAmount, 0.35, 0.80);
    if (beamMat) beamMat.opacity = nightOn * 0.28;

    // 2. Same-lane longitudinal anti-collision physics (IDM spacing + hard min-gap clamp!)
    for (const laneCars of lanes) {
      const n = laneCars.length;
      for (let i = 0; i < n; i++) {
        const car = laneCars[i];

        // Find the closest car strictly ahead on THIS same lane (wrapped modulo loopLen)
        let minAheadGap = Infinity;
        let leadSpeed = car.cruise;
        for (let j = 0; j < n; j++) {
          if (i === j) continue;
          const other = laneCars[j];
          const rawDelta = (other.s - car.s) * car.dir;
          const gap = ((rawDelta % loopLen) + loopLen) % loopLen;
          if (gap > 0.001 && gap < minAheadGap) {
            minAheadGap = gap;
            leadSpeed = other.speed;
          }
        }

        let targetSpeed = car.cruise;
        if (minAheadGap < SAFE_FOLLOW_GAP) {
          const factor = T.MathUtils.clamp((minAheadGap - HARD_MIN_GAP) / (SAFE_FOLLOW_GAP - HARD_MIN_GAP), 0, 1);
          targetSpeed = Math.min(targetSpeed, leadSpeed * factor);
        }

        // Politely yield if the user walks onto the road right in front of this car!
        if (playerPos) {
          const u = ((car.s % loopLen) + loopLen) % loopLen / loopLen;
          ringCurve.getPointAt(u, _p);
          ringCurve.getTangentAt(u, _tan).normalize();
          _fwd.copy(_tan).multiplyScalar(car.dir);
          _right.set(-_tan.z, 0, _tan.x);
          _pos.set(_p.x + _right.x * car.lateralOffset, 0, _p.z + _right.z * car.lateralOffset);
          const dx = playerPos.x - _pos.x;
          const dz = playerPos.z - _pos.z;
          const along = dx * _fwd.x + dz * _fwd.z;
          const across = Math.abs(dx * _right.x + dz * _right.z);
          if (along > 0.5 && along < 8.5 && across < 2.1) {
            targetSpeed = 0;
          }
        }

        // Smooth acceleration / braking response
        if (targetSpeed < car.speed) {
          car.speed = Math.max(targetSpeed, car.speed - MAX_BRAKE * dt);
          car.braking = Math.min(1, car.braking + dt * 5.0);
        } else {
          car.speed = Math.min(targetSpeed, car.speed + MAX_ACCEL * dt);
          car.braking = Math.max(0, car.braking - dt * 3.5);
        }
      }

      // Advance positions with HARD minimum-gap clamp (100% mathematically impossible to overlap!)
      for (let i = 0; i < n; i++) {
        const car = laneCars[i];
        let stepDist = car.speed * dt;
        for (let j = 0; j < n; j++) {
          if (i === j) continue;
          const other = laneCars[j];
          const gap = (((other.s - car.s) * car.dir) % loopLen + loopLen) % loopLen;
          const maxSafeStep = Math.max(0, gap - HARD_MIN_GAP);
          if (stepDist > maxSafeStep) {
            stepDist = maxSafeStep;
            car.speed = Math.min(car.speed, other.speed);
            car.braking = 1.0;
          }
        }
        car.s = ((car.s + car.dir * stepDist) % loopLen + loopLen) % loopLen;

        // Spin wheels accurately matching traveled arc distance (radius = 0.28m)
        car.wheelAngle += stepDist / 0.28;
        for (const wg of car.wheels) wg.rotation.x = car.wheelAngle;

        // Update Headlights, Real SpotLight, Brake/Taillights & Subtle Night Air Beams
        car.headMat.emissiveIntensity = 0.22 + nightOn * 3.2;
        car.tailMat.emissiveIntensity = 0.28 + nightOn * 1.65 + car.braking * 2.1;
        if (car.spotLight) car.spotLight.intensity = nightOn * 14.0;
        car.beamsGroup.visible = nightOn > 0.08;

        placeCarOnRoad(car);
      }
    }

    return true;
  }

  return { root, fireflies, cars, tick };
}
