/**
 * sonic-flash-vfx.js
 * Original Sonic Triple-Layer AAA Speed VFX (Pure TSL, WebGPU + WebGL2):
 *  1. TRUE FROZEN PAST-POSE 3D SONIC AFTERIMAGE SNAPSHOTS (4 World-Frozen Temporal Echoes!):
 *       • Each ghost owns an independent frozen `Skeleton` (`boneMatrices` + `boneTexture` snapshot copied in
 *         < 0.002ms via TypedArray.set, `frozenSkel.update = () => {}`) — ZERO extra AnimationMixers!
 *       • Stamped into world space as Sonic runs so EVERY ghost stays FROZEN in the exact past stride/leg/arm
 *         animation frame Sonic had when passing that spot (true past time, NEVER mimicking live pose!).
 *       • Non-linear temporal progression (organic variable spawn cadence + quadratic backward drift `t^2` +
 *         progressive velocity stretch `1.06x -> 1.78x` + temporal color shift: Bright Ice-Cyan [newest, tight]
 *         -> Sonic Cobalt Blue [mid] -> Deep Violet/Magenta memory [oldest, farthest & dissolving!]).
 *       • Continues fading gracefully in world space even when Sonic slams the skid-brake!
 *  2. Street-Art Cel-Paint Slashes + Full-Silhouette Directional Motion-Blur Smear (1 Draw Call, 4 Ribbons):
 *       • Spans Sonic's ENTIRE height (`0.78m` head quills blur, `0.46m` torso/gloves electric-blue slashes,
 *         `0.06m` twin red-sneaker NFS Unbound crimson-magenta paint slashes!)
 *  3. High-Speed Skid-Brake Billowing Dust Plume & Heel Friction Sparks (1 Instanced Draw Call, 52 Puffs):
 *       • Triggered when Sonic slams the brakes from sprint speed (`skidding: true`): kicks up rich billowing
 *         golden-taupe painterly dust clouds rolling off both bracing red sneakers + hot heel friction sparks!
 *  - 100% GTAO-safe (`isGpuParticles: true`), zero extra textures, zero GC, Day/Night ACES tone-mapped harmony.
 */
import * as T from 'three';
import {
  Fn, uv, vec2, vec3, vec4, float, attribute, uniform,
  positionLocal, positionWorld, cameraPosition, normalView, positionViewDirection,
  abs, max, length, normalize, dot, clamp, smoothstep, mix, cross, pow, exp, step
} from 'three/tsl';
import { tslNoise2, tslFbm3 } from './tsl-shaders/tsl-utils.js';

const MAX_EMITTERS = 4;
// 0 = Upper Quills Directional Blur + Cyan Slash, 1 = Mid Torso/Gloves Electric-Blue Slash + Blur,
// 2 = Left Red-Sneaker Crimson-Magenta Slash, 3 = Right Red-Sneaker Crimson-Magenta Slash
const RIBBONS_PER_EMITTER = 4;
const MAX_RIBBONS = MAX_EMITTERS * RIBBONS_PER_EMITTER;
const SEGMENTS = 36; // Smooth ~6.8m sweeping curves!
const VERTS_PER_RIBBON = SEGMENTS * 2;
const TOTAL_VERTS = MAX_RIBBONS * VERTS_PER_RIBBON;
const QUADS_PER_RIBBON = SEGMENTS - 1;
const TOTAL_INDICES = MAX_RIBBONS * QUADS_PER_RIBBON * 6;

// 4 World-Frozen Past-Pose Temporal Afterimage Snapshots per Sonic emitter!
// Non-uniform organic cadence (0.095s..0.155s) + distance-cleared smooth fade-in so ghost #1 NEVER overlaps or flickers on Sonic!
const GHOSTS_PER_EMITTER = 4;
const SPAWN_CADENCE_PATTERN = [0.095, 0.128, 0.156, 0.108]; // Organic non-uniform temporal intervals (seconds)!

// Billowing skid-brake dust clouds + heel friction spark bursts
const MAX_SKID_PUFFS = 52;

const _scenePool = new WeakMap();

export function getSharedSonicFlashVfx(scene) {
  if (!scene) return null;
  if (_scenePool.has(scene)) return _scenePool.get(scene);
  const vfx = createSonicMasterVfx(scene);
  _scenePool.set(scene, vfx);
  return vfx;
}

/**
 * Per-ghost temporal TSL material driven by live `uAge01` (0 = just born right behind Sonic -> 1 = oldest memory dissolving).
 * Evolves color, Fresnel glow, directional shutter-blur scanline erosion, and opacity continuously over time!
 */
function makeTemporalGhostMaterial(uAge01, uNightDim) {
  const mat = new T.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: T.FrontSide,
    blending: T.NormalBlending,
    fog: false,
    toneMapped: true
  });
  mat.userData = { notLamp: true, noDedup: true, dynamicMaterial: true, isGpuParticles: true };

  const _out = Fn(() => {
    const age = clamp(uAge01, 0.0, 1.0);
    const ndv = abs(dot(normalize(normalView), normalize(positionViewDirection)));
    const fresnel = pow(clamp(float(1.0).sub(ndv), 0.0001, 1.0), 1.55);

    // Directional shutter-blur scanlines that erode the ghost progressively as time passes!
    const blurScan = tslNoise2(vec2(positionWorld.x.add(positionWorld.z).mul(2.8), positionWorld.y.mul(19.0)));
    const dissolveThresh = age.mul(0.72);
    const dissolveMask = smoothstep(dissolveThresh, dissolveThresh.add(0.32), blurScan.mul(0.68).add(fresnel.mul(0.55)).add(0.18));

    // Temporal color evolution (unmistakable sense of time passing!):
    //   • Newest visible (age ~0.22..0.38): Bright Electric Ice-Cyan cleanly separated behind Sonic
    //   • Mid-past (age ~0.55): Deep Sonic Royal Cobalt Blue
    //   • Oldest memory (age ~0.85+): Electric Violet-Magenta echo harmonizing with sneaker paint slashes!
    const freshCyan   = vec3(0.18, 0.86, 1.18);
    const midCobalt   = vec3(0.05, 0.34, 1.04);
    const oldMagenta  = vec3(0.72, 0.10, 0.68);
    const rimIce      = vec3(0.84, 1.02, 1.22);
    const rimPink     = vec3(1.12, 0.42, 0.88);

    const bodyColA = mix(freshCyan, midCobalt, smoothstep(0.24, 0.60, age));
    const bodyCol  = mix(bodyColA, oldMagenta, smoothstep(0.56, 0.94, age));
    const rimCol   = mix(rimIce, rimPink, smoothstep(0.52, 0.92, age));
    const colBase  = mix(bodyCol, rimCol, clamp(fresnel.mul(0.85).add(blurScan.mul(0.15)), 0.0, 1.0));
    const col      = mix(colBase, colBase.mul(1.24), uNightDim);

    // Distance-cleared silky fade-in (invisible until age01 > 0.16 so ghost #1 NEVER flashes on top of Sonic's head!)
    // -> smooth non-linear exponential decay over time!
    const fadeIn   = smoothstep(0.16, 0.34, age);
    const fadeOut  = pow(clamp(float(1.0).sub(age), 0.0001, 1.0), 1.40);
    const baseOp   = float(0.64).mul(fadeIn).mul(fadeOut);
    const alpha    = clamp(baseOp.mul(float(0.46).add(fresnel.mul(0.76))).mul(dissolveMask), 0.0, 0.72);
    return vec4(col, alpha);
  })();

  mat.colorNode = _out.xyz;
  mat.opacityNode = _out.w;
  return mat;
}

function createSonicMasterVfx(scene) {
  const root = new T.Group();
  root.name = 'sonic-blue-afterimage-trail';
  root.userData.keepInArrivalZone = true;
  root.userData.notLamp = true;
  root.userData.studioPassThrough = true;
  root.userData.isGpuParticles = true;
  scene.add(root);

  const uNightDim = uniform(0.0);

  // =========================================================================
  // 1. STREET-ART CEL-PAINT SLASHES + DIRECTIONAL MOTION-BLUR SMEAR (1 DRAW CALL)
  // =========================================================================
  const posArr  = new Float32Array(TOTAL_VERTS * 3);
  const tanArr  = new Float32Array(TOTAL_VERTS * 3);
  const metaArr = new Float32Array(TOTAL_VERTS * 4); // (side -1/+1, u 0..1, halfWidth, alpha)
  const flowArr = new Float32Array(TOTAL_VERTS * 4); // (worldArcDist, ribbonSeed, tiltWeight, bandType)
  const idxArr  = new Uint16Array(TOTAL_INDICES);

  let ptr = 0;
  for (let r = 0; r < MAX_RIBBONS; r++) {
    const base = r * VERTS_PER_RIBBON;
    const localIdx = r % RIBBONS_PER_EMITTER;
    const seed = ((r * 0.6180339887) % 1.0);
    const bandType = localIdx === 0 ? 0.0 : (localIdx === 1 ? 0.5 : 1.0);
    const tiltWeight = localIdx === 0 ? 0.58 : (localIdx === 1 ? 0.44 : 0.22);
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
      flowArr[vi0 * 4 + 3] = bandType;
      flowArr[vi1 * 4 + 3] = bandType;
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
    toneMapped: true,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2
  });
  mat.userData = { notLamp: true, noDedup: true, dynamicMaterial: true, isGpuParticles: true };

  mat.positionNode = Fn(() => {
    const lp   = positionLocal;
    const tan  = attribute('aTrailTan', 'vec3');
    const meta = attribute('aTrailMeta', 'vec4');
    const flow = attribute('aTrailFlow', 'vec4');

    const horizRaw = cross(vec3(0.0, 1.0, 0.0), tan);
    const horizDir = horizRaw.div(max(length(horizRaw), 0.0001));

    const toCam    = normalize(cameraPosition.sub(lp));
    const camRaw   = cross(toCam, tan);
    const camLen   = length(camRaw);
    const camUnit  = camRaw.div(max(camLen, 0.0001));
    const align    = mix(float(-1.0), float(1.0), step(0.0, dot(camUnit, horizDir)));
    const camSafe  = camUnit.mul(align);
    const camValid = smoothstep(0.10, 0.38, camLen);

    const blended  = mix(horizDir, camSafe, flow.z.mul(camValid));
    const sideDir  = blended.div(max(length(blended), 0.0001));
    return lp.add(sideDir.mul(meta.x.mul(meta.z)));
  })();

  const _trailOut = Fn(() => {
    const meta     = attribute('aTrailMeta', 'vec4');
    const flow     = attribute('aTrailFlow', 'vec4');
    const v        = meta.x;
    const u        = meta.y;
    const arc      = flow.x;
    const seed     = flow.y;
    const bandType = flow.w;
    const isShoe   = smoothstep(0.75, 0.95, bandType);
    const isQuill  = float(1.0).sub(smoothstep(0.15, 0.38, bandType));

    const slashBroad  = tslFbm3(vec2(arc.mul(0.22).add(seed.mul(13.7)), v.mul(4.80).add(seed.mul(7.3))));
    const slashSharp  = tslNoise2(vec2(arc.mul(0.36).add(seed.mul(23.1)), v.mul(10.50).add(seed.mul(11.9))));
    const slashNeedle = tslNoise2(vec2(arc.mul(0.55).add(seed.mul(31.7)), v.mul(18.50).add(seed.mul(5.1))));

    const fieldMain  = slashBroad.mul(0.58).add(slashSharp.mul(0.42));
    const fieldBlade = slashSharp.mul(0.45).add(slashNeedle.mul(0.55));

    const radialCore = clamp(float(1.0).sub(abs(v)), 0.0, 1.0);
    const radialEnv  = pow(clamp(radialCore, 0.0001, 1.0), 0.75);
    const uCurve     = pow(clamp(u, 0.0001, 1.0), 0.85);

    const shapeMain  = fieldMain.mul(float(0.38).add(radialEnv.mul(0.74)));
    const shapeBlade = fieldBlade.mul(float(0.26).add(radialEnv.mul(0.84)));

    const tInk   = mix(float(0.24), float(0.82), uCurve);
    const tHero  = mix(float(0.32), float(0.87), uCurve);
    const tBlade = mix(float(0.50), float(0.92), uCurve);

    const maskInk   = smoothstep(tInk,   tInk.add(0.045),   shapeMain);
    const maskHero  = smoothstep(tHero,  tHero.add(0.038),  shapeMain);
    const maskBlade = smoothstep(tBlade, tBlade.add(0.028), shapeBlade).mul(float(1.0).sub(smoothstep(0.72, 1.0, u)));

    const blurAcross = pow(clamp(radialCore, 0.0001, 1.0), 1.35);
    const blurAlong  = pow(clamp(float(1.0).sub(u), 0.0001, 1.0), 1.45);
    const blurStreak = float(0.62).add(slashBroad.mul(0.38));
    const motionBlur = blurAcross.mul(blurAlong).mul(blurStreak).mul(mix(float(0.48), float(0.62), isQuill));

    const uLead    = abs(v).mul(0.06);
    const headCut  = smoothstep(uLead, uLead.add(0.022), u);
    const tailFade = float(1.0).sub(smoothstep(0.82, 1.0, u));

    const quillInk   = vec3(0.015, 0.035, 0.16);
    const quillMid   = vec3(0.02,  0.22,  0.95);
    const quillHero  = vec3(0.05,  0.74,  1.06);
    const quillBlur  = vec3(0.04,  0.42,  0.98);
    const quillBlade = vec3(0.94,  1.05,  1.15);

    const shoeInk    = vec3(0.07,  0.008, 0.05);
    const shoeMid    = vec3(0.76,  0.02,  0.22);
    const shoeHero   = vec3(1.12,  0.04,  0.48);
    const shoeBlur   = vec3(0.86,  0.04,  0.30);
    const shoeBlade  = vec3(1.20,  0.68,  0.90);

    const heroTone   = smoothstep(0.18, 0.72, shapeMain.sub(u.mul(0.22)));
    const quillPaint = mix(quillMid, quillHero, heroTone);
    const shoePaint  = mix(shoeMid,  shoeHero,  heroTone);

    const inkCol   = mix(quillInk,   shoeInk,   isShoe);
    const blurCol  = mix(quillBlur,  shoeBlur,  isShoe);
    const heroCol  = mix(quillPaint, shoePaint, isShoe);
    const bladeCol = mix(quillBlade, shoeBlade, isShoe);

    const slashWeight = mix(float(1.0), float(0.70), isQuill);

    let col = mix(blurCol, inkCol, maskInk.mul(slashWeight));
    col     = mix(col, heroCol, maskHero.mul(slashWeight));
    col     = mix(col, bladeCol, maskBlade);

    const nightBoost = mix(float(1.0), float(1.20), max(maskHero, maskBlade));
    col = mix(col, col.mul(nightBoost), uNightDim);

    const sharpA = max(maskInk.mul(0.64), max(maskHero.mul(0.92), maskBlade)).mul(slashWeight);
    const layerOpacity = max(motionBlur, sharpA);
    const alpha = clamp(layerOpacity.mul(headCut).mul(tailFade).mul(meta.w), 0.0, 0.95);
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
  // 2. SKID-BRAKE BILLOWING PAINTERLY DUST PLUMES & HEEL SPARKS (1 DRAW CALL)
  // =========================================================================
  const puffGeo = new T.PlaneGeometry(1.0, 1.0);
  const puffDataArr = new Float32Array(MAX_SKID_PUFFS * 4);
  puffGeo.setAttribute('aPuffData', new T.InstancedBufferAttribute(puffDataArr, 4));
  const puffDataAttr = puffGeo.getAttribute('aPuffData');
  puffDataAttr.setUsage(T.DynamicDrawUsage);

  const puffMat = new T.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
    blending: T.NormalBlending,
    fog: false,
    toneMapped: true
  });
  puffMat.userData = { notLamp: true, noDedup: true, dynamicMaterial: true, isGpuParticles: true };

  const _puffOut = Fn(() => {
    const p  = uv().sub(vec2(0.5, 0.5)).mul(2.0);
    const d  = length(p);
    const pd = attribute('aPuffData', 'vec4');
    const puffA   = pd.x;
    const age01   = pd.y;
    const seed    = pd.z;
    const isSpark = pd.w;

    const nCloud  = tslFbm3(p.mul(1.65).add(vec2(seed.mul(19.3), age01.mul(1.2))));
    const radial  = clamp(float(1.0).sub(d.add(nCloud.sub(0.5).mul(0.45))), 0.0, 1.0);
    const erode   = mix(float(0.10), float(0.68), pow(clamp(age01, 0.0001, 1.0), 0.85));
    const puffMask = smoothstep(erode, erode.add(0.28), radial.mul(0.68).add(nCloud.mul(0.45)));

    const litDust   = vec3(0.76, 0.68, 0.54);
    const shadeDust = vec3(0.36, 0.30, 0.24);
    const crest     = smoothstep(-0.35, 0.55, p.y.add(nCloud.mul(0.45)));
    const dustDay   = mix(shadeDust, litDust, crest);
    const dustNight = dustDay.mul(vec3(0.48, 0.52, 0.62));
    const dustCol   = mix(dustDay, dustNight, uNightDim);

    const sparkCore = exp(d.mul(d).mul(5.5).negate());
    const sparkCol  = mix(vec3(1.4, 0.72, 0.18), vec3(1.5, 1.45, 1.25), sparkCore);

    const col   = mix(dustCol, sparkCol, isSpark);
    const shape = mix(puffMask.mul(0.84), sparkCore, isSpark);
    const alpha = clamp(shape.mul(puffA), 0.0, 0.92);
    return vec4(col, alpha);
  })();
  puffMat.colorNode = _puffOut.xyz;
  puffMat.opacityNode = _puffOut.w;

  const puffInst = new T.InstancedMesh(puffGeo, puffMat, MAX_SKID_PUFFS);
  puffInst.name = 'sonic-skid-brake-dust';
  puffInst.frustumCulled = false;
  puffInst.raycast = () => {};
  puffInst.renderOrder = 6;
  puffInst.userData.keepInArrivalZone = true;
  puffInst.userData.notLamp = true;
  puffInst.userData.studioPassThrough = true;
  puffInst.userData.isGpuParticles = true;
  root.add(puffInst);

  const puffs = Array.from({ length: MAX_SKID_PUFFS }, () => ({
    alive: false, age: 0, life: 0.6,
    x: 0, y: -200, z: 0,
    vx: 0, vy: 0, vz: 0,
    s0: 0.2, s1: 0.85,
    rot: 0, vrot: 0,
    seed: 0, isSpark: 0
  }));
  let puffCursor = 0;
  let puffSpawnAccum = 0;

  const _dummy = new T.Object3D();
  const _zeroMat = new T.Matrix4().makeScale(0, 0, 0);
  const _rotQ = new T.Quaternion();
  const _zAxis = new T.Vector3(0, 0, 1);
  const _mCurRoot = new T.Matrix4();
  const _mCurRootInv = new T.Matrix4();
  const _mGhostRoot = new T.Matrix4();
  const _mStretch = new T.Matrix4();
  const _vPos = new T.Vector3();
  const _qRot = new T.Quaternion();
  const _vOne = new T.Vector3(1, 1, 1);
  const _yAxis = new T.Vector3(0, 1, 0);

  for (let i = 0; i < MAX_SKID_PUFFS; i++) puffInst.setMatrixAt(i, _zeroMat);
  puffInst.instanceMatrix.needsUpdate = true;

  // =========================================================================
  // 3. TRUE FROZEN PAST-POSE 3D SONIC AFTERIMAGE SNAPSHOTS (INDEPENDENT BONE TEXTURES!)
  // =========================================================================
  function disposeSlotGhostRig(sl) {
    if (!sl.ghostRig) return;
    for (const ghost of sl.ghostRig.ghosts) {
      for (const entry of ghost.entries) {
        root.remove(entry.mesh);
        if (entry.frozenSkel?.boneTexture) entry.frozenSkel.boneTexture.dispose();
      }
      ghost.mat.dispose();
    }
    sl.ghostRig = null;
  }

  function ensureSlotGhostRig(sl, model) {
    if (!model) return null;
    if (sl.ghostRig && sl.ghostRig.srcModel === model) return sl.ghostRig;
    disposeSlotGhostRig(sl);

    const srcMeshes = [];
    model.traverse(o => {
      if (!o.isSkinnedMesh || !o.geometry || !o.skeleton) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      if (mats.length === 1 && mats[0] && (mats[0].name === 'new' || /eye/i.test(mats[0].map?.name || ''))) return;
      srcMeshes.push(o);
    });
    if (!srcMeshes.length) return null;

    const ghosts = Array.from({ length: GHOSTS_PER_EMITTER }, (_, gIdx) => {
      const uAge01 = uniform(1.0);
      const gMat = makeTemporalGhostMaterial(uAge01, uNightDim);
      // Map each unique source skeleton to an independent frozen Skeleton snapshot for THIS ghost slot!
      const skelCloneMap = new Map();
      const entries = srcMeshes.map(src => {
        let frozenSkel = skelCloneMap.get(src.skeleton);
        if (!frozenSkel) {
          frozenSkel = new T.Skeleton(src.skeleton.bones, src.skeleton.boneInverses);
          frozenSkel.computeBoneTexture();
          // CRITICAL: Frozen past pose! Prevent renderer from overwriting boneMatrices with Sonic's LIVE pose!
          frozenSkel.update = () => {};
          skelCloneMap.set(src.skeleton, frozenSkel);
        }
        const gMesh = new T.SkinnedMesh(src.geometry, gMat);
        gMesh.name = `sonic-frozen-afterimage-${gIdx}`;
        gMesh.bindMode = 'detached';
        gMesh.bind(frozenSkel, src.bindMatrix);
        gMesh.matrixAutoUpdate = false;
        // CRITICAL: Prevent SkinnedMesh.updateMatrixWorld() from resetting bindMatrixInverse!
        gMesh.updateMatrixWorld = () => {};
        gMesh.visible = false;
        gMesh.frustumCulled = false;
        gMesh.castShadow = false;
        gMesh.receiveShadow = false;
        gMesh.raycast = () => {};
        gMesh.renderOrder = 6;
        gMesh.userData.keepInArrivalZone = true;
        gMesh.userData.notLamp = true;
        gMesh.userData.studioPassThrough = true;
        gMesh.userData.isGpuParticles = true;
        root.add(gMesh);
        return {
          src,
          mesh: gMesh,
          frozenSkel,
          relMat: new T.Matrix4()
        };
      });

      return {
        alive: false,
        age: 99,
        life: 0.34,
        bornX: 0, bornY: -200, bornZ: 0,
        bornYaw: 0,
        bornSpeed: 0,
        uAge01,
        mat: gMat,
        entries,
        uniqueSkels: Array.from(skelCloneMap.entries()) // [srcSkel, frozenSkel]
      };
    });

    sl.ghostRig = {
      srcModel: model,
      ghosts,
      cursor: 0,
      spawnTimer: 0,
      cadenceIdx: 0
    };
    return sl.ghostRig;
  }

  function stampFrozenGhost(rig, x, y, z, yaw, speed) {
    const ghost = rig.ghosts[rig.cursor];
    rig.cursor = (rig.cursor + 1) % rig.ghosts.length;

    // 1. Freeze Sonic's EXACT live skeleton matrices at THIS exact moment in time (< 0.002ms TypedArray copy)!
    for (let i = 0; i < ghost.uniqueSkels.length; i++) {
      const [srcSkel, frozenSkel] = ghost.uniqueSkels[i];
      if (!srcSkel.boneTexture) srcSkel.computeBoneTexture();
      srcSkel.update();
      const copyLen = Math.min(srcSkel.boneMatrices.length, frozenSkel.boneMatrices.length);
      frozenSkel.boneMatrices.set(srcSkel.boneMatrices.subarray(0, copyLen));
      frozenSkel.boneTexture.needsUpdate = true;
    }

    // 2. Capture Sonic's exact world transform & relative mesh offsets at this instant
    _vPos.set(x, y, z);
    _qRot.setFromAxisAngle(_yAxis, yaw);
    _mCurRoot.compose(_vPos, _qRot, _vOne);
    _mCurRootInv.copy(_mCurRoot).invert();

    ghost.alive = true;
    ghost.age = 0;
    // Balanced temporal lifespan (~0.45s..0.52s) so 3 clearly separated ghosts curve cleanly behind Sonic!
    ghost.life = 0.44 + (rig.cadenceIdx % 2 === 0 ? 0.08 : 0.02);
    // Start 0.18m behind Sonic's spine + smooth fadeIn(0.16..0.34) -> 100% zero overlap / zero flicker on Sonic's real body!
    const bFx = Math.sin(yaw), bFz = Math.cos(yaw);
    ghost.bornX = x - bFx * 0.18;
    ghost.bornY = y;
    ghost.bornZ = z - bFz * 0.18;
    ghost.bornYaw = yaw;
    ghost.bornSpeed = speed;
    ghost.uAge01.value = 0.0;

    for (let i = 0; i < ghost.entries.length; i++) {
      const e = ghost.entries[i];
      e.mesh.bindMatrix.copy(e.src.bindMatrix);
      if (e.src.bindMode === 'attached') {
        e.mesh.bindMatrixInverse.copy(e.src.matrixWorld).invert();
      } else {
        e.mesh.bindMatrixInverse.copy(e.src.bindMatrixInverse);
      }
      e.relMat.copy(_mCurRootInv).multiply(e.src.matrixWorld);
      e.mesh.matrix.copy(_mCurRoot).multiply(e.relMat);
      e.mesh.matrixWorld.copy(e.mesh.matrix);
      // Stay invisible on exact birth frame until Sonic clears ~0.7m ahead (zero head-overlap flicker!)
      e.mesh.visible = false;
    }
  }

  function hideSlotGhosts(sl) {
    if (!sl.ghostRig) return;
    for (const ghost of sl.ghostRig.ghosts) {
      ghost.alive = false;
      ghost.uAge01.value = 1.0;
      for (const e of ghost.entries) e.mesh.visible = false;
    }
  }

  // =========================================================================
  // PER-EMITTER TRACK STATE (ZERO GC)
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
    ghostRig: null,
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
    disposeSlotGhostRig(oldest);
    return oldest;
  }

  let clock = 0;
  let needsUpload = false;
  let rngSeed = 4242;
  function fastRand() {
    rngSeed = (rngSeed * 1664525 + 1013904223) >>> 0;
    return rngSeed / 4294967296;
  }

  function spawnSkidPuff(x, y, z, fx, fz, rx, rz, speed, sideSign, isSpark = false) {
    const pf = puffs[puffCursor];
    puffCursor = (puffCursor + 1) % MAX_SKID_PUFFS;
    pf.alive = true;
    pf.age = 0;
    pf.isSpark = isSpark ? 1 : 0;
    pf.seed = fastRand();
    const lat = sideSign * (0.14 + fastRand() * 0.14) + (fastRand() - 0.5) * 0.10;
    const fwdOff = (fastRand() - 0.25) * 0.28;
    pf.x = x + fx * fwdOff + rx * lat;
    pf.y = y + (isSpark ? (0.07 + fastRand() * 0.08) : (0.08 + fastRand() * 0.12));
    pf.z = z + fz * fwdOff + rz * lat;
    if (isSpark) {
      pf.life = 0.18 + fastRand() * 0.16;
      const kickBack = -(1.4 + fastRand() * 2.2);
      const sprayOut = sideSign * (0.7 + fastRand() * 1.4) + (fastRand() - 0.5) * 0.8;
      pf.vx = fx * kickBack + rx * sprayOut;
      pf.vy = 1.2 + fastRand() * 1.5;
      pf.vz = fz * kickBack + rz * sprayOut;
      pf.s0 = 0.12;
      pf.s1 = 0.06;
      pf.rot = fastRand() * Math.PI * 2;
      pf.vrot = 0;
    } else {
      pf.life = 0.52 + fastRand() * 0.38;
      const forwardCarry = T.MathUtils.clamp(speed * 0.22, 0.2, 1.4) * (fastRand() - 0.35);
      const billowOut = sideSign * (0.55 + fastRand() * 1.15);
      pf.vx = fx * forwardCarry + rx * billowOut;
      pf.vy = 0.55 + fastRand() * 0.95;
      pf.vz = fz * forwardCarry + rz * billowOut;
      pf.s0 = 0.22 + fastRand() * 0.14;
      pf.s1 = 0.78 + fastRand() * 0.44;
      pf.rot = fastRand() * Math.PI * 2;
      pf.vrot = (fastRand() - 0.5) * 2.8;
    }
  }

  const RIBBON_SPECS = [
    { lat:  0.00, yOff: 0.78, back:  0.02, startW: 0.18, midW: 0.34, tailW: 0.22, turnW: 0.20, riseBase: 0.04, riseTail: 0.08, stepSpacing: 0.20, maxAge: 0.84 },
    { lat:  0.00, yOff: 0.46, back:  0.02, startW: 0.22, midW: 0.46, tailW: 0.32, turnW: 0.26, riseBase: 0.03, riseTail: 0.06, stepSpacing: 0.20, maxAge: 0.92 },
    { lat:  0.16, yOff: 0.06, back:  0.04, startW: 0.14, midW: 0.34, tailW: 0.24, turnW: 0.24, riseBase: 0.01, riseTail: 0.02, stepSpacing: 0.18, maxAge: 0.82 },
    { lat: -0.16, yOff: 0.06, back:  0.04, startW: 0.14, midW: 0.34, tailW: 0.24, turnW: 0.24, riseBase: 0.01, riseTail: 0.02, stepSpacing: 0.18, maxAge: 0.82 }
  ];

  function emit(token, dt, { active, x, y, z, yaw, speed = 0, intensity = 1.0, skidding = false, skidStrength = 0, model = null }) {
    const sl = getSlot(token);
    sl.lastTouch = clock;
    const clampDt = Math.min(Math.max(dt || 0, 0), 0.05);
    const fx = Math.sin(yaw), fz = Math.cos(yaw);
    const rx = fz, rz = -fx;

    // -----------------------------------------------------------------------
    // A. STAMP WORLD-FROZEN PAST-POSE AFTERIMAGE SNAPSHOTS AT NON-UNIFORM CADENCE!
    // -----------------------------------------------------------------------
    const ghostEnable = active && !skidding && speed > 3.2 && model;
    if (ghostEnable) {
      const rig = ensureSlotGhostRig(sl, model);
      if (rig) {
        rig.spawnTimer += clampDt;
        const speedScale = T.MathUtils.clamp(6.8 / Math.max(speed, 3.0), 0.68, 1.35);
        const targetInterval = SPAWN_CADENCE_PATTERN[rig.cadenceIdx % SPAWN_CADENCE_PATTERN.length] * speedScale;
        if (rig.spawnTimer >= targetInterval) {
          rig.spawnTimer = 0;
          rig.cadenceIdx++;
          model.updateMatrixWorld(true);
          stampFrozenGhost(rig, x, y, z, yaw, speed);
        }
      }
    } else if (sl.ghostRig) {
      // Reset spawn timer on stop/skid, while ALREADY-STAMPED past ghosts finish fading out naturally in world space!
      sl.ghostRig.spawnTimer = 0;
    }

    // -----------------------------------------------------------------------
    // B. SKID-BRAKE BILLOWING DUST PLUME & HEEL FRICTION SPARKS!
    // -----------------------------------------------------------------------
    if (skidding && skidStrength > 0.08 && speed > 0.45) {
      const rate = 28 + skidStrength * 44;
      puffSpawnAccum += clampDt * rate;
      while (puffSpawnAccum >= 1.0) {
        puffSpawnAccum -= 1.0;
        const side = fastRand() < 0.5 ? -1 : 1;
        spawnSkidPuff(x, y, z, fx, fz, rx, rz, speed, side, false);
        if (fastRand() < 0.28) {
          spawnSkidPuff(x, y, z, fx, fz, rx, rz, speed, -side, true);
        }
      }
    }

    // -----------------------------------------------------------------------
    // C. FULL-SILHOUETTE STREET-ART SLASHES + DIRECTIONAL BLUR RIBBONS
    // -----------------------------------------------------------------------
    let yawRate = 0;
    if (sl.prevYaw !== null && clampDt > 1e-4) {
      let dy = yaw - sl.prevYaw;
      while (dy > Math.PI) dy -= Math.PI * 2;
      while (dy < -Math.PI) dy += Math.PI * 2;
      yawRate = Math.abs(dy) / clampDt;
    }
    sl.prevYaw = yaw;
    const rawTurn = T.MathUtils.clamp(yawRate * 0.50, 0, 1);
    sl.smoothTurn += (rawTurn - sl.smoothTurn) * Math.min(1, clampDt * 9.0);
    const turnBoost = sl.smoothTurn;

    const moving = active && !skidding && speed >= 2.0;
    const speedNorm = T.MathUtils.clamp((speed - 2.0) / 7.5, 0, 1);
    const rawStrength = moving
      ? T.MathUtils.clamp(0.68 + speedNorm * 0.32 + turnBoost * 0.20, 0, 1.0) * intensity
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

      for (let k = 1; k < SEGMENTS; k++) {
        const nd = nodes[k];
        nd.age += clampDt;
        nd.y += (sp.riseBase + (k / SEGMENTS) * sp.riseTail) * clampDt;
      }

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
      nodes[0].strength = moving ? rawStrength : Math.max(0, nodes[0].strength - clampDt * 3.0);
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

        const wBase = u < 0.25
          ? T.MathUtils.lerp(sp.startW, sp.midW, u / 0.25)
          : T.MathUtils.lerp(sp.midW, sp.tailW, (u - 0.25) / 0.75);
        const halfW = alpha > 0.005 ? (wBase + Math.pow(u, 0.65) * nd.flare * sp.turnW) : 0;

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

  let _lastCam = null;
  let _lastTickPerfMs = -1;

  function update(dt, viewCam = null, nightAmount = null) {
    if (viewCam) _lastCam = viewCam;
    if (typeof nightAmount === 'number') {
      uNightDim.value = T.MathUtils.smoothstep(nightAmount, 0.28, 0.80);
    }
    // Deduplicate double-update when both campus-life.js and player-controller.js call update() in the same frame!
    const nowMs = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    const canTick = _lastTickPerfMs < 0 || (nowMs - _lastTickPerfMs) > 4.0;
    const clampDt = canTick ? Math.min(Math.max(dt || 0, 0), 0.05) : 0;
    if (canTick) {
      _lastTickPerfMs = nowMs;
      clock += clampDt;
    }

    // Tick all world-frozen past-pose Sonic afterimage ghosts:
    //   • Pose stays 100% frozen in past animation frame!
    //   • Quadratic backward drift `t^2` + progressive motion stretch creates unmistakable temporal acceleration!
    for (let s = 0; s < slots.length; s++) {
      const rig = slots[s].ghostRig;
      if (!rig) continue;
      for (let g = 0; g < rig.ghosts.length; g++) {
        const ghost = rig.ghosts[g];
        if (!ghost.alive) continue;
        ghost.age += clampDt;
        const age01 = ghost.age / ghost.life;
        if (age01 >= 1.0) {
          ghost.alive = false;
          ghost.uAge01.value = 1.0;
          for (let i = 0; i < ghost.entries.length; i++) ghost.entries[i].mesh.visible = false;
          continue;
        }
        ghost.uAge01.value = age01;
        // Non-linear quadratic temporal slip: newest ghost emerges cleanly ~0.95m behind Sonic, older ghosts pull progressively wider!
        const slipBack = ghost.bornSpeed * 0.22 * age01 * age01;
        const liftY = 0.05 * age01;
        const bFx = Math.sin(ghost.bornYaw), bFz = Math.cos(ghost.bornYaw);
        _vPos.set(ghost.bornX - bFx * slipBack, ghost.bornY + liftY, ghost.bornZ - bFz * slipBack);
        _qRot.setFromAxisAngle(_yAxis, ghost.bornYaw);
        _mGhostRoot.compose(_vPos, _qRot, _vOne);
        // Progressive motion-blur stretch along Sonic's past heading as the memory dissolves
        const zStretch = 1.04 + age01 * age01 * 0.74;
        const xyScale  = 1.0 + age01 * 0.05;
        _mStretch.makeScale(xyScale, 1.0, zStretch);

        for (let i = 0; i < ghost.entries.length; i++) {
          const e = ghost.entries[i];
          e.mesh.matrix.copy(_mGhostRoot).multiply(_mStretch).multiply(e.relMat);
          e.mesh.matrixWorld.copy(e.mesh.matrix);
          // Only make visible once past initial clearance window (zero head overlap on birth!)
          e.mesh.visible = age01 > 0.14;
          e.mesh.renderOrder = 6.5 - age01 * 0.8;
        }
      }
    }

    // Tick billowing skid-brake dust plumes & heel sparks
    let puffsDirty = false;
    const camQ = _lastCam ? _lastCam.quaternion : null;
    for (let i = 0; i < MAX_SKID_PUFFS; i++) {
      const pf = puffs[i];
      if (!pf.alive) continue;
      puffsDirty = true;
      pf.age += clampDt;
      if (pf.age >= pf.life) {
        pf.alive = false;
        puffInst.setMatrixAt(i, _zeroMat);
        puffDataArr[i * 4] = 0;
        continue;
      }
      const drag = pf.isSpark ? 2.5 : 3.2;
      pf.vx *= Math.max(0, 1 - drag * clampDt);
      pf.vz *= Math.max(0, 1 - drag * clampDt);
      pf.vy += (pf.isSpark ? -5.8 : -0.45) * clampDt;
      pf.x += pf.vx * clampDt;
      pf.y = Math.max(0.04, pf.y + pf.vy * clampDt);
      pf.z += pf.vz * clampDt;
      pf.rot += pf.vrot * clampDt;

      const t = pf.age / pf.life;
      const sc = T.MathUtils.lerp(pf.s0, pf.s1, Math.pow(t, 0.65));
      const a = t < 0.14 ? (t / 0.14) : Math.pow(Math.max(0, 1 - (t - 0.14) / 0.86), 1.15);

      _dummy.position.set(pf.x, pf.y, pf.z);
      if (camQ) {
        _rotQ.setFromAxisAngle(_zAxis, pf.rot);
        _dummy.quaternion.copy(camQ).multiply(_rotQ);
      } else {
        _dummy.rotation.set(0, 0, pf.rot);
      }
      _dummy.scale.set(sc, sc, 1);
      _dummy.updateMatrix();
      puffInst.setMatrixAt(i, _dummy.matrix);
      puffDataArr[i * 4]     = a;
      puffDataArr[i * 4 + 1] = t;
      puffDataArr[i * 4 + 2] = pf.seed;
      puffDataArr[i * 4 + 3] = pf.isSpark;
    }
    if (puffsDirty) {
      puffInst.instanceMatrix.needsUpdate = true;
      puffDataAttr.needsUpdate = true;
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
      hideSlotGhosts(sl);
    }
    for (let i = 0; i < MAX_SKID_PUFFS; i++) {
      puffs[i].alive = false;
      puffInst.setMatrixAt(i, _zeroMat);
      puffDataArr[i * 4] = 0;
    }
    puffInst.instanceMatrix.needsUpdate = true;
    puffDataAttr.needsUpdate = true;
    posAttr.needsUpdate = true;
    tanAttr.needsUpdate = true;
    metaAttr.needsUpdate = true;
    flowAttr.needsUpdate = true;
    needsUpload = false;
  }

  return { root, emit, update, clear };
}
