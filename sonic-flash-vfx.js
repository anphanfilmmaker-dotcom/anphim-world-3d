/**
 * sonic-flash-vfx.js
 * AAA "Sonic Frontiers × Layered Speed-Bar" Velocity-Scaled Trail & 3D Spark Dashes (2 Draw Calls, Pure TSL):
 *  - Velocity-driven sweeping ribbon length (`3.5m` in Normal NPC jog -> `5.5m–6.8m` full sweeping S-curve in Explorer Sprint!)
 *    with 48 high-resolution segments so long high-speed cornering curves stay razor-smooth with zero kinks!
 *  - Aerodynamic *Sonic Frontiers* tapered silhouette:
 *      • Tucked cleanly at Sonic's torso (`0.25m`) -> explosive kinetic flare (`0.44m`) behind his quills ->
 *        streamlined mid-body (`0.30m`) -> razor-sharp needle tail (`0.05m`) dissolving in staggered laser bars!
 *  - Visual DNA from the layered speed-bar reference + *Hi-Fi Rush / Sonic* anime VFX principles:
 *      • Multi-tone stacked geometric speed-bars (Royal Cobalt -> Electric Blue -> Neon Cyan -> Ice-White)
 *        with world-space backward UV panning + subtle 18 FPS stepped anime laser cadence
 *      • Blazing ice-white kinetic core burst off Sonic's torso/quills + razor-thin white needle streaks (`•━━━`)
 *      • Twin long red-sneaker afterburner trails (`2.6m–4.6m`) grounding Sonic's foot speed to the road
 *      • Companion sub-emitter of 56 velocity-stretched 3D glowing cyan-white spark dashes shedding off Sonic's
 *        quills & sneakers into 3D air around the ribbon (zero GC, zero GTAO smudge, works identically Day & Night!)
 */
import * as T from 'three';
import {
  Fn, uv, vec2, vec3, vec4, float, attribute,
  positionLocal,
  abs, max, length, clamp, smoothstep, mix, cross, sin, pow, exp, floor, fract, step
} from 'three/tsl';

const MAX_EMITTERS = 4;
// 0 = horizontal torso/quills speed-bar stream, 1 = vertical dorsal quills fin, 2 = left shoe, 3 = right shoe
const RIBBONS_PER_EMITTER = 4;
const MAX_RIBBONS = MAX_EMITTERS * RIBBONS_PER_EMITTER;
const SEGMENTS = 48; // High-resolution 48-segment curve for buttery-smooth 6.5m sweeping turns!
const VERTS_PER_RIBBON = SEGMENTS * 2;
const TOTAL_VERTS = MAX_RIBBONS * VERTS_PER_RIBBON;
const QUADS_PER_RIBBON = SEGMENTS - 1;
const TOTAL_INDICES = MAX_RIBBONS * QUADS_PER_RIBBON * 6;

// Companion 3D velocity-stretched spark dashes sub-emitter (56 sleek streaks, 1 instanced draw call)
const MAX_SPARKS = 56;

const _scenePool = new WeakMap();

export function getSharedSonicFlashVfx(scene) {
  if (!scene) return null;
  if (_scenePool.has(scene)) return _scenePool.get(scene);
  const vfx = createSonicFrontiersSpeedVfx(scene);
  _scenePool.set(scene, vfx);
  return vfx;
}

function createCrossedSparkGeometry() {
  // Crossed 2-plane 3D needle along local +Z (length 1.0, width 0.048) -> visible from EVERY camera angle!
  const w = 0.026;
  const positions = new Float32Array([
    // Horizontal blade
    -w, 0, -0.5,   w, 0, -0.5,   w, 0,  0.5,  -w, 0,  0.5,
    // Vertical blade
     0,-w, -0.5,   0, w, -0.5,   0, w,  0.5,   0,-w,  0.5
  ]);
  const uvs = new Float32Array([
    0, 0,  1, 0,  1, 1,  0, 1,
    0, 0,  1, 0,  1, 1,  0, 1
  ]);
  const indices = new Uint16Array([
    0, 1, 2,  0, 2, 3,
    4, 5, 6,  4, 6, 7
  ]);
  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new T.BufferAttribute(uvs, 2));
  geo.setIndex(new T.BufferAttribute(indices, 1));
  return geo;
}

function createSonicFrontiersSpeedVfx(scene) {
  const root = new T.Group();
  root.name = 'sonic-blue-afterimage-trail';
  root.userData.keepInArrivalZone = true;
  root.userData.notLamp = true;
  root.userData.studioPassThrough = true;
  root.userData.isGpuParticles = true;
  scene.add(root);

  // =========================================================================
  // 1. SWEEPING 6M LAYERED SPEED-BAR RIBBON MESH (1 DRAW CALL)
  // =========================================================================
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

  // Deterministic tangent-space crossed 3D expansion (ZERO camera-billboard flipping/twisting!)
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

  // Pure TSL Sweeping 6m Layered Geometric Speed-Bars + Stepped Anime Lasers + White Core & Needles
  const _trailOut = Fn(() => {
    const meta = attribute('aTrailMeta', 'vec4'); // (side -1..+1, u 0..1, halfW, alpha)
    const flow = attribute('aTrailFlow', 'vec2'); // (worldArcDist, ribbonMode)
    const v    = meta.x;
    const u    = meta.y;
    const arc  = flow.x;
    const mode = flow.y;
    const isHeel = smoothstep(1.4, 1.8, mode);

    const v01 = v.mul(0.5).add(0.5); // 0..1 across ribbon width
    const radialCenter = clamp(float(1.0).sub(abs(v)), 0.0, 1.0);
    const hash1 = (n) => fract(sin(n.mul(127.1).add(311.7)).mul(43758.5453));

    // Subtle 18-stepped anime cadence on world-arc scrolling (authentic Hi-Fi Rush / Sonic kinetic punch!)
    const arcStepped = floor(arc.mul(3.5)).div(3.5);

    // =========================================================================
    // LAYER 1: Sweeping Stacked Geometric Speed-Bars (11 crisp parallel lanes)
    // =========================================================================
    const lanes1 = float(11.0);
    const lc1    = v01.mul(lanes1);
    const id1    = floor(lc1);
    const lf1    = fract(lc1);
    const h1a    = hash1(id1.add(mode.mul(19.3)));
    const h1b    = hash1(id1.mul(2.37).add(7.1).add(mode.mul(11.7)));
    const h1c    = hash1(id1.mul(5.13).add(3.9).add(mode.mul(23.1)));

    const barBand1 = smoothstep(0.05, 0.14, lf1).mul(smoothstep(0.95, 0.86, lf1));

    // Forward-slanted aerodynamic cut + swept chevron start tucked inside Sonic's silhouette
    const slantU1 = u.sub(lf1.sub(0.5).mul(0.035));
    // Staggered long sweeping bar lengths: center lanes sweep the ENTIRE 6m length, outer lanes cascade cleanly!
    const pulse1  = sin(arc.mul(float(1.3).add(h1a.mul(1.2))).add(h1b.mul(18.0))).mul(0.5).add(0.5);
    const maxLen1 = clamp(
      float(0.32).add(pow(clamp(radialCenter, 0.0001, 1.0), 0.65).mul(0.68)).mul(float(0.74).add(h1a.mul(0.16)).add(pulse1.mul(0.16))),
      0.18,
      1.0
    );
    // Rushing kinetic energy packets panning backward along the full 6m arc!
    const segPhase1 = fract(arc.mul(float(0.42).add(h1c.mul(0.30))).sub(slantU1.mul(1.35)).add(h1b));
    const segBoost1 = float(0.68).add(smoothstep(0.06, 0.18, segPhase1).mul(smoothstep(0.95, 0.42, segPhase1)).mul(0.52));
    const barLenMask1 = float(1.0).sub(smoothstep(maxLen1.mul(0.40), maxLen1, slantU1));
    const uStart1     = abs(v).mul(0.14).add(h1c.mul(0.03));
    const barStart1   = smoothstep(uStart1, uStart1.add(0.045), slantU1);
    const outerGate1  = smoothstep(0.03, 0.24, radialCenter.add(h1a.mul(0.16)));
    const barMask1    = barBand1.mul(barLenMask1).mul(barStart1).mul(outerGate1).mul(segBoost1);

    // =========================================================================
    // LAYER 2: Stepped-Anime High-Speed Laser Stripes (24 crisp thin lanes)
    // =========================================================================
    const lanes2 = float(24.0);
    const lc2    = v01.mul(lanes2).add(0.37);
    const id2    = floor(lc2);
    const lf2    = fract(lc2);
    const h2a    = hash1(id2.add(41.7).add(mode.mul(13.1)));
    const h2b    = hash1(id2.mul(3.19).add(17.3).add(mode.mul(7.9)));

    const barBand2 = smoothstep(0.12, 0.24, lf2).mul(smoothstep(0.88, 0.76, lf2));
    const slantU2  = u.sub(lf2.sub(0.5).mul(0.025));
    const maxLen2  = clamp(float(0.28).add(radialCenter.mul(0.74)).mul(float(0.68).add(h2a.mul(0.36))), 0.16, 1.0);
    // Uses stepped-time arc scrolling for crisp hand-drawn anime kinetic zip!
    const seg2     = fract(arcStepped.mul(float(0.58).add(h2b.mul(0.42))).sub(slantU2.mul(2.1)).add(h2a.mul(6.0)));
    const segMask2 = smoothstep(0.05, 0.14, seg2).mul(smoothstep(0.84, 0.28, seg2));
    const gate2    = step(0.36, h2a);
    const uStart2  = abs(v).mul(0.13).add(h2b.mul(0.03));
    const barStart2 = smoothstep(uStart2, uStart2.add(0.04), slantU2);
    const barMask2 = barBand2.mul(float(1.0).sub(smoothstep(maxLen2.mul(0.35), maxLen2, slantU2))).mul(barStart2).mul(segMask2).mul(gate2);

    // =========================================================================
    // LAYER 3: Razor-Sharp White-Tipped Shooting Speed-Needles (•━━━)
    // =========================================================================
    const nCoord = vec2(arc.mul(0.95).sub(u.mul(3.6)), v01.mul(18.0).add(mode.mul(6.3)));
    const nCell  = floor(nCoord);
    const nFrac  = fract(nCoord);
    const nrA    = hash1(nCell.x.mul(13.7).add(nCell.y.mul(57.3)));
    const nrB    = hash1(nCell.x.mul(31.1).add(nCell.y.mul(19.7)));
    const ny     = float(0.22).add(nrB.mul(0.56));
    const nx     = float(0.14).add(nrA.mul(0.38));
    const nvD    = abs(nFrac.y.sub(ny)).div(0.075);
    const nVert  = exp(nvD.mul(nvD).negate());
    const nHead  = smoothstep(nx.sub(0.045), nx, nFrac.x);
    const nTail  = smoothstep(nx.add(0.46), nx, nFrac.x);
    const nGate  = step(0.58, nrA).mul(smoothstep(0.04, 0.24, radialCenter)).mul(float(1.0).sub(smoothstep(0.68, 0.98, u)));
    const needles = nVert.mul(nHead).mul(nTail).mul(nGate).mul(float(1.0).sub(isHeel.mul(0.4)));

    // =========================================================================
    // LAYER 4: Blazing Ice-White Core Spine + Kinetic Burst at Sonic's Body
    // =========================================================================
    const uCore = u.div(0.16);
    const vCore = v.div(0.42);
    const bodyBurst = exp(uCore.mul(uCore).add(vCore.mul(vCore)).negate());
    // Sleek glowing cyan-white energy spine running deep down the entire 6m trail (Sonic Frontiers signature!)
    const spineD = abs(v).div(mix(float(0.18), float(0.07), u));
    const spineBeam = exp(spineD.mul(spineD).negate()).mul(pow(clamp(float(1.0).sub(u), 0.0001, 1.0), 0.85)).mul(0.55);
    const coreFlare = clamp(bodyBurst.mul(float(0.55).add(clamp(barMask1.add(barMask2), 0.0, 1.0).mul(0.55))).add(spineBeam), 0.0, 1.15);

    // =========================================================================
    // COLOR PALETTE: Color-Over-Distance (Ice-White -> Neon Cyan -> Electric Cobalt -> Deep Royal Tail!)
    // =========================================================================
    const deepRoyal = vec3(0.03, 0.14, 0.95);
    const midCobalt = vec3(0.04, 0.46, 0.99);
    const neonCyan  = vec3(0.10, 0.88, 1.00);
    const iceSky    = vec3(0.62, 0.98, 1.00);
    const pureWhite = vec3(1.00, 1.00, 1.00);

    // Rich Sonic Frontiers distance gradient: blazing cyan-white near Sonic -> deep royal electric blue toward the 6m tail!
    const distCool  = smoothstep(0.10, 0.88, u);
    const bar1ColA  = mix(midCobalt, deepRoyal, clamp(distCool.mul(0.75).add(float(1.0).sub(h1b).mul(0.35)), 0.0, 1.0));
    const bar1Col   = mix(bar1ColA, neonCyan, clamp(h1b.mul(0.65).add(radialCenter.mul(0.35)).sub(distCool.mul(0.45)), 0.0, 1.0));
    const bar2Col   = mix(neonCyan, iceSky, clamp(h2b.sub(distCool.mul(0.35)), 0.0, 1.0));

    // Cohesive translucent electric-blue energy sheath binding the 6m sweeping curve
    const backBed   = pow(clamp(radialCenter, 0.0001, 1.0), 1.45).mul(pow(clamp(float(1.0).sub(u), 0.0001, 1.0), 1.15)).mul(0.34);

    const w1 = clamp(barMask1, 0.0, 1.2);
    const w2 = clamp(barMask2, 0.0, 1.0);
    let col  = mix(deepRoyal, bar1Col, clamp(w1.mul(0.95), 0.0, 1.0));
    col      = mix(col, bar2Col, clamp(w2.mul(0.84), 0.0, 1.0));
    col      = mix(col, pureWhite, clamp(coreFlare.mul(0.88).add(needles.mul(1.35)), 0.0, 1.0));

    const headAttach = smoothstep(abs(v).mul(0.10), abs(v).mul(0.10).add(0.045), u);
    const heelScale  = mix(float(1.0), float(0.86), isHeel);
    const rawAlpha   = backBed.add(w1.mul(0.78)).add(w2.mul(0.70)).add(coreFlare.mul(0.68)).add(needles.mul(1.15));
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

  // =========================================================================
  // 2. COMPANION 3D VELOCITY-STRETCHED SPARK DASHES (1 INSTANCED DRAW CALL)
  // =========================================================================
  const sparkGeo = createCrossedSparkGeometry();
  const sparkMat = new T.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
    blending: T.AdditiveBlending,
    fog: false,
    toneMapped: false
  });
  sparkMat.userData = { notLamp: true, noDedup: true, dynamicMaterial: true, isGpuParticles: true };
  const _sparkOut = Fn(() => {
    const u = uv(); // u.x across width 0..1, u.y along length 0 (tail) -> 1 (bright head)
    const across = float(1.0).sub(abs(u.x.sub(0.5)).mul(2.0));
    const along  = smoothstep(0.0, 0.65, u.y).mul(smoothstep(1.0, 0.88, u.y));
    const core   = pow(clamp(across, 0.0001, 1.0), 1.4).mul(along);
    const col    = mix(vec3(0.08, 0.72, 1.0), vec3(0.96, 1.0, 1.0), smoothstep(0.35, 0.92, u.y));
    return vec4(col, core.mul(0.92));
  })();
  sparkMat.colorNode = _sparkOut.xyz;
  sparkMat.opacityNode = _sparkOut.w;

  const sparkInst = new T.InstancedMesh(sparkGeo, sparkMat, MAX_SPARKS);
  sparkInst.name = 'sonic-velocity-spark-dashes';
  sparkInst.frustumCulled = false;
  sparkInst.raycast = () => {};
  sparkInst.renderOrder = 7;
  sparkInst.userData.keepInArrivalZone = true;
  sparkInst.userData.notLamp = true;
  sparkInst.userData.studioPassThrough = true;
  sparkInst.userData.isGpuParticles = true;
  root.add(sparkInst);

  const sparks = Array.from({ length: MAX_SPARKS }, () => ({
    alive: false,
    age: 0,
    life: 0.3,
    x: 0, y: -200, z: 0,
    vx: 0, vy: 0, vz: 0,
    len: 0.45,
    width: 1.0
  }));
  let sparkCursor = 0;
  let sparkSpawnAccum = 0;
  const _dummyObj = new T.Object3D();
  const _zeroMat = new T.Matrix4().makeScale(0, 0, 0);
  const _sparkDir = new T.Vector3();
  const _sparkUp = new T.Vector3(0, 1, 0);
  const _sparkLook = new T.Matrix4();
  for (let i = 0; i < MAX_SPARKS; i++) sparkInst.setMatrixAt(i, _zeroMat);
  sparkInst.instanceMatrix.needsUpdate = true;

  // =========================================================================
  // 3. KINETIC WHITE-CYAN BODY SPEED-AURA HUGGING SONIC'S TORSO/QUILLS
  // =========================================================================
  const auraGeo = new T.PlaneGeometry(1.18, 0.96);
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
    const glow = pow(clamp(float(1.0).sub(d), 0.0001, 1.0), 2.2);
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
      curMaxLen: 4.5,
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
  let rngSeed = 1337;
  function fastRand() {
    rngSeed = (rngSeed * 1664525 + 1013904223) >>> 0;
    return rngSeed / 4294967296;
  }

  function spawnSparkDash(x, y, z, fx, fz, rx, rz, speed) {
    const sp = sparks[sparkCursor];
    sparkCursor = (sparkCursor + 1) % MAX_SPARKS;
    const lat = (fastRand() - 0.5) * 0.82;
    const yOff = 0.14 + fastRand() * 0.78;
    const back = 0.05 + fastRand() * 0.45;
    sp.alive = true;
    sp.age = 0;
    sp.life = 0.24 + fastRand() * 0.26;
    sp.x = x - fx * back + rx * lat;
    sp.y = y + yOff;
    sp.z = z - fz * back + rz * lat;
    // Slight backward slip + gentle outward turbulent flutter (like air shedding off Sonic's quills!)
    const dragSpeed = -(0.8 + fastRand() * 1.4);
    const outPush = (lat >= 0 ? 1 : -1) * (0.25 + fastRand() * 0.65);
    sp.vx = fx * dragSpeed + rx * outPush;
    sp.vy = (fastRand() - 0.38) * 0.55;
    sp.vz = fz * dragSpeed + rz * outPush;
    sp.len = T.MathUtils.clamp(speed * (0.055 + fastRand() * 0.045), 0.36, 0.95);
    sp.width = 0.75 + fastRand() * 0.75;
    // Store orientation vector along Sonic's heading so the spark stays razor-aligned to velocity!
    sp.hx = fx;
    sp.hz = fz;
  }

  // Velocity-scaled sweeping length:
  //   • Normal Mode NPC dash (~4.8 m/s)  -> graceful 3.6m body / 2.6m heels
  //   • Explorer Mode Sprint (7.6–11 m/s) -> EPIC 5.6m–6.8m sweeping S-curve body / 4.2m–4.8m heels!
  const RIBBON_SPECS = [
    // 0: Horizontal torso/quills sweeping layered speed-bar stream
    { lat:  0.00, yOff: 0.54, back: -0.02, baseHalfW: 0.25, midHalfW: 0.45, tailHalfW: 0.05, life: 0.85, timeSpan: 0.74, minLen: 3.3, maxLen: 6.8 },
    // 1: Vertical dorsal quills sweeping fin (gives rich 3D curved wall of speed from every angle!)
    { lat:  0.00, yOff: 0.54, back: -0.02, baseHalfW: 0.26, midHalfW: 0.42, tailHalfW: 0.04, life: 0.80, timeSpan: 0.70, minLen: 3.1, maxLen: 6.4 },
    // 2: Left red-sneaker long glowing afterburner streak
    { lat:  0.14, yOff: 0.14, back:  0.02, baseHalfW: 0.10, midHalfW: 0.15, tailHalfW: 0.02, life: 0.65, timeSpan: 0.56, minLen: 2.4, maxLen: 4.8 },
    // 3: Right red-sneaker long glowing afterburner streak
    { lat: -0.14, yOff: 0.14, back:  0.02, baseHalfW: 0.10, midHalfW: 0.15, tailHalfW: 0.02, life: 0.65, timeSpan: 0.56, minLen: 2.4, maxLen: 4.8 }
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

    if (emitStrength > 0.05) {
      sl.aura.visible = true;
      sl.aura.position.set(x - fx * 0.05, y + 0.54, z - fz * 0.05);
      sl.aura.scale.setScalar(0.88 + 0.24 * emitStrength);

      // Shed sleek 3D velocity-stretched spark dashes continuously off Sonic's quills & sneakers!
      const spawnRate = T.MathUtils.clamp(speed * 6.5, 22, 65);
      sparkSpawnAccum += clampDt * spawnRate;
      while (sparkSpawnAccum >= 1.0) {
        sparkSpawnAccum -= 1.0;
        spawnSparkDash(x, y, z, fx, fz, rx, rz, speed);
      }
    } else {
      sl.aura.visible = false;
    }

    let anyAlive = false;
    for (let r = 0; r < RIBBONS_PER_EMITTER; r++) {
      const tr = sl.tracks[r];
      const sp = RIBBON_SPECS[r];
      const effLife = sp.life;
      // Smoothly adapt target length to Sonic's live speed so jogging & full-boost sprint both feel exhilarating!
      const targetLen = T.MathUtils.clamp(speed * sp.timeSpan, sp.minLen, sp.maxLen);
      tr.curMaxLen += (targetLen - tr.curMaxLen) * Math.min(1, clampDt * 6.0);
      const effMaxLen = tr.curMaxLen;
      // Distribute all 48 segments cleanly across the entire sweeping curve (~0.13m per node at 6m!)
      const shiftDist = Math.max(0.085, effMaxLen / (SEGMENTS - 4));

      const ex = x - fx * sp.back + rx * sp.lat;
      const ey = y + sp.yOff;
      const ez = z - fz * sp.back + rz * sp.lat;

      if (!tr.initialized) {
        if (emitStrength <= 0.01) continue;
        tr.initialized = true;
        tr.arcDist = 0;
        tr.curMaxLen = targetLen;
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
      if (moved > 5.5) {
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

      if (moved >= shiftDist || (emitStrength <= 0.01 && head.age >= 0.028)) {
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
        const lenFrac = Math.min(1.0, distBehind / effMaxLen);
        // Smooth Sonic Frontiers exponential-feeling alpha tail so 6m stream fades gracefully to zero!
        const lenFade = Math.pow(Math.max(0, 1.0 - lenFrac), 1.15);
        const ageFade = Math.max(0, 1.0 - n.age / effLife);
        const a = n.strength * lenFade * Math.min(1.0, ageFade * 1.4);
        if (a > 0.008) ribbonAlive = true;

        // Tapered aerodynamic profile: tucked at torso (0.25m) -> flare behind quills (0.45m) -> sleek needle tail (0.05m)!
        const halfW = (lenFrac < 0.14
          ? T.MathUtils.lerp(sp.baseHalfW, sp.midHalfW, lenFrac / 0.14)
          : T.MathUtils.lerp(sp.midHalfW, sp.tailHalfW, Math.pow((lenFrac - 0.14) / 0.86, 0.88))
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
    const clampDt = Math.min(Math.max(dt || 0, 0), 0.05);
    clock += clampDt;

    if (viewCam) {
      for (const sl of slots) {
        if (sl.aura.visible) sl.aura.quaternion.copy(viewCam.quaternion);
      }
    }

    // Tick companion 3D velocity-stretched spark dashes
    let sparksDirty = false;
    for (let i = 0; i < MAX_SPARKS; i++) {
      const sp = sparks[i];
      if (!sp.alive) continue;
      sparksDirty = true;
      sp.age += clampDt;
      if (sp.age >= sp.life) {
        sp.alive = false;
        sparkInst.setMatrixAt(i, _zeroMat);
        continue;
      }
      sp.x += sp.vx * clampDt;
      sp.y += sp.vy * clampDt;
      sp.z += sp.vz * clampDt;
      const t = sp.age / sp.life;
      const env = t < 0.15 ? (t / 0.15) : Math.max(0, 1.0 - (t - 0.15) / 0.85);
      const sx = sp.width * (0.4 + 0.6 * env);
      const sz = sp.len * (0.45 + 0.55 * env);
      _dummyObj.position.set(sp.x, sp.y, sp.z);
      _sparkDir.set(sp.x + sp.hx, sp.y + sp.vy * 0.05, sp.z + sp.hz);
      _sparkLook.lookAt(_sparkDir, _dummyObj.position, _sparkUp);
      _dummyObj.quaternion.setFromRotationMatrix(_sparkLook);
      _dummyObj.scale.set(sx, sx, sz);
      _dummyObj.updateMatrix();
      sparkInst.setMatrixAt(i, _dummyObj.matrix);
    }
    if (sparksDirty) sparkInst.instanceMatrix.needsUpdate = true;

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
    for (let i = 0; i < MAX_SPARKS; i++) {
      sparks[i].alive = false;
      sparkInst.setMatrixAt(i, _zeroMat);
    }
    sparkInst.instanceMatrix.needsUpdate = true;
    posAttr.needsUpdate = true;
    tanAttr.needsUpdate = true;
    metaAttr.needsUpdate = true;
    flowAttr.needsUpdate = true;
    needsUpload = false;
  }

  return { root, emit, update, clear };
}
