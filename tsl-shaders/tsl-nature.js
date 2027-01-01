/**
 * tsl-shaders/tsl-nature.js
 * Consolidated TSL Shaders for ALL AN PHIM Campus Nature & Botanical Systems:
 *  - attachGhibliLeafTSL (replaces ghibli-foliage.js GLSL: two-layer wind, sculptural lobe depth, HDR SSS)
 *  - attachMeadowBillboardTSL (replaces ghibli-meadow.js GLSL: GPU camera-facing billboard cards via InstancedBufferAttribute)
 *  - attachSimpleWindTSL (replaces campus-greenery, cozy-nature reeds/grass/hillWind, world-landscape forest wind)
 *  - attachKoiSwimTSL (replaces cozy-nature.js S-curve spine & tail undulation)
 *  - attachWetRockTSL (replaces cozy-nature.js river pebbles & world-landscape.js coastal boulders)
 */
import * as T from 'three';
import {
  Fn, float, int, uint, vec2, vec3, vec4, uniform, attribute, varying, frameGroup, renderGroup,
  instancedArray, storage, instanceIndex,
  positionGeometry, positionLocal, positionWorld, normalGeometry, normalLocal, normalWorld, normalWorldGeometry, normalViewGeometry,
  cameraPosition, modelViewMatrix, cameraProjectionMatrix, cameraViewMatrix,
  screenCoordinate, interleavedGradientNoise,
  sin, cos, fract, floor, mod, pow, dot, length, normalize, clamp, mix, smoothstep, step, min, max, abs, select, uv,
  materialColor, materialRoughness, diffuseColor, output
} from 'three/tsl';
import {
  tslNoise2, ensureNodeMaterial,
  composeColorNodeCached, composeRoughnessNodeCached, composePositionNodeCached
} from './tsl-utils.js';

/**
 * Shared live Ghibli wind uniforms (batched in frameGroup / renderGroup per official TSL UBO best practices!).
 */
export const ghibliWindTSL = {
  uTime: uniform(0.0).setGroup(frameGroup),
  uSunDir: uniform(new T.Vector3(-0.42, 0.78, 0.46).normalize()).setGroup(renderGroup),
  uNight: uniform(0.0).setGroup(renderGroup)
};

const _ghibliGradCache = new Map();
const _ghibliOutputCache = new Map();
const _lodDitherMaskCache = new Map();

/**
 * AAA Screen-Door Complementary Dithered LOD Cross-Fade (Unreal / Anno 1800 pattern):
 * Uses `material.maskNode` (early discard BEFORE texture/lighting/shadow evaluation!) with
 * `interleavedGradientNoise(screenCoordinate.xy)` so adjacent LOD tiers cross-fade per-tree smoothly
 * with 100% complementary pixel coverage, ZERO popping, ZERO alpha-blending overdraw, and 60 FPS!
 */
export function attachLodDitherTSL(material, {
  inStart = -1,
  inEnd = -1,
  outStart = 1e6,
  outEnd = 1e6
} = {}) {
  const mat = ensureNodeMaterial(material);
  const key = `${inStart}|${inEnd}|${outStart}|${outEnd}`;
  let maskNode = _lodDitherMaskCache.get(key);
  if (!maskNode) {
    maskNode = Fn(() => {
      const dist = length(cameraPosition.xz.sub(positionWorld.xz));
      // Strictly inside (0.001..0.999) so t=0 discards 100% and t=1 keeps 100%, with exact complementary split in between!
      const ignSafe = interleavedGradientNoise(screenCoordinate.xy).mul(0.998).add(0.001);
      let keep = float(1.0);
      if (inEnd > inStart && inStart >= 0) {
        const tIn = smoothstep(float(inStart), float(inEnd), dist);
        keep = keep.mul(step(ignSafe, tIn));
      }
      if (outEnd > outStart && outStart < 90000) {
        const tOut = smoothstep(float(outStart), float(outEnd), dist);
        keep = keep.mul(step(tOut, ignSafe));
      }
      return keep.greaterThan(0.5);
    })();
    _lodDitherMaskCache.set(key, maskNode);
  }
  mat.maskNode = maskNode;
  return mat;
}

/**
 * 1. Sunwind/Ghibli 3D Foliage Shader in TSL (cached singleton nodes by option signature — ZERO per-draw UBO upload!):
 *    - Works for BOTH existing Ghibli canopies AND `ez-tree` Hybrid Instanced leaves!
 *    - Two-layer forest gust + tip flutter anchored at trunk base (positionGeometry.y)
 *    - Sculptural warm/cool canopy pillow depth + backlit & top-sun golden SSS glow
 */
export function attachGhibliLeafTSL(material, {
  sway = 0.065,
  domeY = 3.2,
  domeR = 2.4,
  sssStrength = 0.34,
  sssTint = [0.68, 0.76, 0.18],
  unflippedCrownNormals = false,
  sunSculptBoost = 1.0
} = {}) {
  const mat = ensureNodeMaterial(material);
  if (unflippedCrownNormals) {
    // Prevent DoubleSide backfaces on crossed leaf quads from flipping authored spherical crown normals!
    mat.normalNode = normalViewGeometry;
  }
  const uTime = ghibliWindTSL.uTime;
  const uSunDir = ghibliWindTSL.uSunDir;
  const invDomeR = 1.0 / Math.max(domeR, 0.5);
  const yLow = domeY - domeR * 0.7;
  const invYRange = 1.0 / Math.max(domeR * 1.5, 0.5);

  const posKey = `ghibliPos:${sway.toFixed(4)}|${domeR.toFixed(3)}`;
  composePositionNodeCached(mat, posKey, (pos) => Fn(() => {
    const radialDist = length(vec2(positionGeometry.x, positionGeometry.z));
    const hMask = clamp(positionGeometry.y.sub(0.95).mul(0.32), 0.0, 1.25);
    const tipMask = clamp(float(0.35).add(radialDist.mul(invDomeR * 0.85)), 0.35, 1.25);

    const groveWave = sin(pos.x.mul(0.042).add(pos.z.mul(0.031)).add(uTime.mul(1.15)));
    const wPhase = positionGeometry.x.mul(0.72).add(positionGeometry.z.mul(0.64))
      .add(positionGeometry.y.mul(0.75)).add(pos.x.mul(0.21)).add(pos.z.mul(0.17));
    const flutter = sin(uTime.mul(1.85).add(wPhase)).mul(0.65).add(sin(uTime.mul(3.25).add(wPhase.mul(1.65))).mul(0.35));
    const dx = groveWave.mul(0.62).add(flutter.mul(0.52)).mul(sway).mul(hMask).mul(tipMask);
    const dz = cos(uTime.mul(1.35).add(wPhase.mul(1.05)).add(groveWave.mul(0.6))).mul(sway * 0.62).mul(hMask).mul(tipMask);
    return vec3(pos.x.add(dx), pos.y, pos.z.add(dz));
  })());

  const gradKey = `${domeY.toFixed(3)}|${domeR.toFixed(3)}`;
  let vCanopyGrad = _ghibliGradCache.get(gradKey);
  if (!vCanopyGrad) {
    vCanopyGrad = varying(
      clamp(
        length(vec2(positionGeometry.x, positionGeometry.z)).mul(invDomeR * 0.55)
          .add(clamp(positionGeometry.y.sub(yLow).mul(invYRange), 0.0, 1.0).mul(0.55)),
        0.0, 1.0
      ),
      'vCanopyGrad'
    );
    _ghibliGradCache.set(gradKey, vCanopyGrad);
  }

  const colKey = `ghibliCol:${gradKey}|${unflippedCrownNormals ? 1 : 0}|${sunSculptBoost.toFixed(2)}`;
  composeColorNodeCached(mat, colKey, (baseCol) => Fn(() => {
    const pGrain = sin(positionWorld.x.mul(7.3).add(positionWorld.z.mul(5.9)))
      .mul(cos(positionWorld.y.mul(8.1).sub(positionWorld.x.mul(4.3))));
    const wN = unflippedCrownNormals ? normalize(normalWorldGeometry) : normalize(normalWorld);
    const sunFace = clamp(dot(wN, normalize(uSunDir)).mul(0.5).add(0.5), 0.0, 1.0);
    const aoLow = unflippedCrownNormals ? 0.82 : 0.78;
    const aoHigh = unflippedCrownNormals ? 1.16 : 1.14;
    const aoDepth = mix(aoLow, aoHigh, smoothstep(0.06, 0.90, vCanopyGrad));
    const lobeLow = unflippedCrownNormals ? 0.84 : 0.84;
    const lobeHigh = unflippedCrownNormals ? (1.20 * sunSculptBoost) : 1.18;
    const lobeSculpt = mix(lobeLow, lobeHigh, smoothstep(0.14, 0.86, sunFace));
    const dapple = unflippedCrownNormals
      ? float(0.95).add(tslNoise2(positionWorld.xz.mul(0.72).add(vec2(positionWorld.y.mul(0.45), positionWorld.y.mul(-0.35)))).mul(0.16))
      : float(1.0);
    const coolTint = unflippedCrownNormals ? vec3(0.86, 0.96, 1.04) : vec3(0.86, 0.96, 1.04);
    const warmTint = unflippedCrownNormals ? vec3(1.14, 1.14, 0.98) : vec3(1.14, 1.12, 0.96);
    const tempShift = mix(coolTint, warmTint, smoothstep(0.15, 0.88, sunFace.mul(float(0.52).add(vCanopyGrad.mul(0.48)))));
    return baseCol.mul(aoDepth).mul(lobeSculpt).mul(tempShift).mul(dapple).mul(float(1.0).add(pGrain.mul(0.055)));
  })());

  const outKey = `${gradKey}|${sssStrength.toFixed(3)}|${sssTint[0].toFixed(3)},${sssTint[1].toFixed(3)},${sssTint[2].toFixed(3)}|${unflippedCrownNormals ? 1 : 0}`;
  let outNode = _ghibliOutputCache.get(outKey);
  if (!outNode) {
    const tintV = vec3(sssTint[0], sssTint[1], sssTint[2]);
    outNode = Fn(() => {
      const vDir = normalize(cameraPosition.sub(positionWorld));
      const sDir = normalize(uSunDir);
      const wN = unflippedCrownNormals ? normalize(normalWorldGeometry) : normalize(normalWorld);
      const backLit = pow(clamp(dot(vDir.negate(), sDir), 0.0, 1.0), 2.2);
      const topSun = pow(clamp(dot(wN, sDir), 0.0, 1.0), 1.65).mul(smoothstep(0.22, 0.92, vCanopyGrad));
      const rimSun = float(0.32).add(vCanopyGrad.mul(0.68)).mul(float(0.22).add(backLit.mul(0.78))).add(topSun.mul(unflippedCrownNormals ? 0.92 : 0.82));
      // Modulate SSS glow by actual received direct-sun ratio so branch-on-branch shadows stay crisp & dimensional instead of washed out!
      const outLum = dot(output.rgb, vec3(0.299, 0.587, 0.114));
      const diffLum = max(dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114)), float(0.05));
      const sunLitMask = smoothstep(0.36, 0.92, outLum.div(diffLum));
      // Kill daytime sun-SSS & unlit sky-fill completely at night so bushes & canopies NEVER self-glow in the dark!
      const dayMask = clamp(float(1.0).sub(ghibliWindTSL.uNight.mul(1.15)), 0.0, 1.0);
      const sssAdd = diffuseColor.rgb.mul(tintV).mul(rimSun).mul(sssStrength).mul(mix(float(0.14), float(1.0), sunLitMask)).mul(dayMask);
      const skyFill = diffuseColor.rgb.mul(unflippedCrownNormals ? 0.07 : 0.08).mul(dayMask);
      return vec4(output.rgb.add(sssAdd).add(skyFill), output.a);
    })();
    _ghibliOutputCache.set(outKey, outNode);
  }
  mat.outputNode = outNode;

  // Distance-adaptive alphaTest compensation (Valve / Unreal mipmap foliage coverage preservation):
  // Prevents mipmapped leaf textures from eroding away into bare sticks at aerial/far distances!
  if (mat.alphaTest > 0) {
    const baseAT = mat.alphaTest;
    const farAT = Math.max(0.08, baseAT * 0.40);
    const atKey = `at:${baseAT.toFixed(3)}|${farAT.toFixed(3)}`;
    let atNode = _ghibliOutputCache.get(atKey);
    if (!atNode) {
      atNode = Fn(() => {
        const camDist = length(cameraPosition.sub(positionWorld));
        return mix(float(baseAT), float(farAT), smoothstep(float(85.0), float(240.0), camDist));
      })();
      _ghibliOutputCache.set(atKey, atNode);
    }
    mat.alphaTestNode = atNode;
  }

  return mat;
}

/**
 * 2. Ghibli Meadow Camera-Facing Billboard Cards in TSL (replaces ghibli-meadow.js attachMeadowWind).
 * Expects InstancedBufferAttributes on the InstancedMesh geometry:
 *   - `aMeadowPos` (vec4: instX, instY, instZ, instTag)
 *   - `aMeadowScale` (vec2: instSx, instSy)
 */
export function attachMeadowBillboardTSL(material, meadowUniforms, amp = 0.24, hasBacklit = true) {
  const mat = ensureNodeMaterial(material);
  const uTime = ghibliWindTSL.uTime;
  const uSunDir = ghibliWindTSL.uSunDir;
  const uCenter = meadowUniforms.uMeadowCenter;
  const uNear = meadowUniforms.uFadeNear;
  const uFar = meadowUniforms.uFadeFar;

  const computeWorldBillboard = Fn(() => {
    const aPosTag = attribute('aMeadowPos', 'vec4');
    const aScale = attribute('aMeadowScale', 'vec2');
    const instPos = aPosTag.xyz;
    const instTag = aPosTag.w;
    const instSx = aScale.x;
    const instSy = aScale.y;

    const toCam = cameraPosition.xz.sub(instPos.xz);
    const cLen = length(toCam);
    const fwdXZ = cLen.greaterThan(0.001).select(toCam.div(cLen), vec2(0.0, 1.0));
    const rightXZ = vec2(fwdXZ.y, fwdXZ.x.negate());

    const distFade = float(1.0).sub(smoothstep(uNear, uFar, length(instPos.xz.sub(uCenter))));
    const detailFade = instTag.greaterThan(1.5).select(float(1.0).sub(smoothstep(16.0, 29.0, cLen)), float(1.0));
    const liveScale = distFade.mul(detailFade);

    const hLocal = max(positionGeometry.y, 0.0).mul(instSy).mul(liveScale);
    const tipH = clamp(hLocal, 0.0, 1.25);
    // Lively yet graceful Studio Ghibli summer breeze (rolling wave, never frantic shaking!)
    const gust = sin(instPos.x.mul(0.12).add(instPos.z.mul(0.09)).sub(uTime.mul(1.28))).mul(0.68)
      .add(sin(instPos.x.mul(0.26).sub(instPos.z.mul(0.20)).add(uTime.mul(1.85))).mul(0.32));
    const bend = tipH.mul(tipH).mul(amp).mul(0.48);

    const wx = instPos.x.add(rightXZ.x.mul(positionGeometry.x).mul(instSx).mul(liveScale)).add(float(0.15).add(gust).mul(bend));
    const wy = instPos.y.add(positionGeometry.y.mul(instSy).mul(liveScale));
    const wz = instPos.z.add(rightXZ.y.mul(positionGeometry.x).mul(instSx).mul(liveScale)).add(float(0.10).add(gust.mul(0.7)).mul(bend));
    return vec4(wx, wy, wz, tipH);
  });

  // Override local position directly in world space (meadow root is at identity origin 0,0,0)
  mat.positionNode = computeWorldBillboard().xyz;

  if (hasBacklit) {
    const vTipH = varying(computeWorldBillboard().w, 'vMeadowTipH');
    mat.outputNode = Fn(() => {
      const vDir = normalize(cameraPosition.sub(positionWorld));
      const rim = pow(clamp(dot(vDir.negate(), normalize(uSunDir)), 0.0, 1.0), 2.4);
      const dayMask = clamp(float(1.0).sub(ghibliWindTSL.uNight.mul(1.15)), 0.0, 1.0);
      const addCol = diffuseColor.rgb.mul(vec3(0.55, 0.56, 0.16)).mul(rim).mul(clamp(vTipH, 0.0, 1.0)).mul(0.55).mul(dayMask);
      return vec4(output.rgb.add(addCol), output.a);
    })();
  }

  return mat;
}

/**
 * 2b. AAA 3D Curved Geometric Grass Blades in TSL (Genshin Impact / Zelda BOTW pattern):
 *     - ZERO alpha / ZERO alphaTest / ZERO texture fetches -> 100% opaque hardware Early-Z at 60 FPS!
 *     - Deterministic 360° per-clump rotation from world (x, z) + smooth 2-layer rolling Ghibli wind waves
 *     - Arc-length conserving tip bend + real-time interactive Explorer boot parting (`uPlayerPos`)
 *     - World-matched root-to-tip botanical color ramp + sunlit wind-wave crest sheen + backlit SSS (day-only!)
 */
export function attachMeadowGrass3DTSL(material, meadowUniforms, amp = 0.28, gpuBuffers = null) {
  const mat = ensureNodeMaterial(material);
  // Explicit upward-biased normal in view space directly from authored geometry normals:
  // 100% immune to DoubleSide backface flipping AND InstancedMesh instanceMatrix quirks!
  mat.normalNode = gpuBuffers
    ? normalize(cameraViewMatrix.mul(vec4(normalGeometry, 0.0)).xyz)
    : normalViewGeometry;

  const uTime = ghibliWindTSL.uTime;
  const uSunDir = ghibliWindTSL.uSunDir;
  const uCenter = meadowUniforms.uMeadowCenter;
  const uNear = meadowUniforms.uFadeNear;
  const uFar = meadowUniforms.uFadeFar;
  const uDioramaFade = meadowUniforms.uDioramaFade;
  const uPlayerPos = meadowUniforms.uPlayerPos;

  const vBladeT = varying(uv().y, 'vGrassBladeT');
  const vBladeX = varying(uv().x, 'vGrassBladeX');

  // Read directly from WebGPU Compute read-only StorageBuffers by instanceIndex (ZERO vertex-attribute slot conflict
  // with position/normal/uv, ZERO CPU upload!), or fall back to InstancedBufferAttributes on WebGL2!
  const aPosTag = gpuBuffers
    ? storage(gpuBuffers.posBuffer.value, 'vec4', gpuBuffers.count).toReadOnly().element(instanceIndex)
    : attribute('aMeadowPos', 'vec4');
  const aScale = gpuBuffers
    ? storage(gpuBuffers.scaleBuffer.value, 'vec2', gpuBuffers.count).toReadOnly().element(instanceIndex)
    : attribute('aMeadowScale', 'vec2');
  const instPos = aPosTag.xyz;

  const waveMain = sin(instPos.x.mul(0.082).add(instPos.z.mul(0.062)).sub(uTime.mul(1.42)));
  const waveCross = sin(instPos.x.mul(0.21).sub(instPos.z.mul(0.17)).add(uTime.mul(2.15)));
  const gust = waveMain.mul(0.68).add(waveCross.mul(0.32));

  // Match terrain.js world-space meadow mottling per-vertex so blade roots melt seamlessly into the soil!
  const vGrassData = varying(Fn(() => {
    const crest = clamp(gust.mul(0.5).add(0.5), 0.0, 1.0);
    const macroMottle = tslNoise2(instPos.xz.mul(0.044));
    const microMottle = tslNoise2(instPos.xz.mul(0.16));
    const patchWarm = smoothstep(0.20, 0.85, macroMottle.mul(0.68).add(microMottle.mul(0.32)));
    const clumpTint = fract(sin(dot(instPos.xz, vec2(41.13, 289.7))).mul(43758.5453));
    return vec3(crest, patchWarm, clumpTint);
  })(), 'vGrassData');

  mat.positionNode = Fn(() => {
    const instTag = aPosTag.w;
    const instSx = aScale.x;
    const instSy = aScale.y;

    const toCamXZ = cameraPosition.xz.sub(instPos.xz);
    const cLen = length(toCamXZ);
    const distFade = float(1.0).sub(smoothstep(uNear, uFar, length(instPos.xz.sub(uCenter))));
    const detailFade = instTag.greaterThan(1.5).select(float(1.0).sub(smoothstep(18.0, 32.0, cLen)), float(1.0));
    const activeMask = step(float(0.001), instSy);
    const liveScale = distFade.mul(detailFade).mul(uDioramaFade).mul(activeMask);

    // Deterministic per-clump yaw rotation (0..2PI) so identical clump geometry never tiles or aligns in rows
    const randSeed = fract(sin(dot(instPos.xz, vec2(12.9898, 78.233))).mul(43758.5453));
    const yaw = randSeed.mul(6.2831853);
    const cy = cos(yaw);
    const sy = sin(yaw);

    const lx = positionGeometry.x.mul(instSx).mul(liveScale);
    const ly = positionGeometry.y.mul(instSy).mul(liveScale);
    const lz = positionGeometry.z.mul(instSx).mul(liveScale);

    const rx = lx.mul(cy).sub(lz.mul(sy));
    const rz = lx.mul(sy).add(lz.mul(cy));

    const t = clamp(uv().y, 0.0, 1.0);
    const t2 = t.mul(t);

    // Wind push vector (+0.84, +0.56) with gentle resting lean + rolling gust bow
    const windAmt = float(0.18).add(gust.mul(0.82)).mul(amp).mul(t2).mul(instSy).mul(liveScale);
    const windDx = windAmt.mul(0.84);
    const windDz = windAmt.mul(0.56);

    // Real-time interactive grass parting around Explorer character / bike boots
    const fromPlayer = instPos.xz.sub(uPlayerPos.xz);
    const pDist = length(fromPlayer);
    const pDir = pDist.greaterThan(0.01).select(fromPlayer.div(pDist), vec2(1.0, 0.0));
    const playerNearY = float(1.0).sub(smoothstep(1.2, 2.8, abs(instPos.y.sub(uPlayerPos.y))));
    const partMask = float(1.0).sub(smoothstep(0.18, 1.32, pDist)).mul(playerNearY).mul(t).mul(liveScale);
    const partDx = pDir.x.mul(partMask).mul(0.56);
    const partDz = pDir.y.mul(partMask).mul(0.56);

    const totalDx = windDx.add(partDx);
    const totalDz = windDz.add(partDz);
    // Arc-length preservation: bowing blades dip smoothly downward instead of stretching vertically
    const bendSq = totalDx.mul(totalDx).add(totalDz.mul(totalDz));
    const yDip = bendSq.mul(0.42).add(partMask.mul(0.24).mul(instSy));

    const wx = instPos.x.add(rx).add(totalDx);
    const wy = instPos.y.add(max(ly.sub(yDip), float(-0.02)).mul(activeMask));
    const wz = instPos.z.add(rz).add(totalDz);
    return vec3(wx, wy, wz);
  })();

  // Ultra-fast zero-noise fragment color ramp (pure ALU -> 60 FPS in Explorer mode!)
  mat.colorNode = Fn(() => {
    const t = clamp(vBladeT, 0.0, 1.0);
    const windCrest = vGrassData.x;
    const patchWarm = vGrassData.y;
    const clumpVar = vGrassData.z;

    const rootCol = mix(vec3(0.185, 0.365, 0.098), vec3(0.245, 0.435, 0.118), patchWarm);
    const midCol = mix(vec3(0.305, 0.525, 0.138), vec3(0.395, 0.595, 0.162), patchWarm);
    const tipCol = mix(vec3(0.575, 0.745, 0.225), vec3(0.755, 0.855, 0.295), smoothstep(0.45, 0.96, windCrest).mul(0.68));

    const lower = mix(rootCol, midCol, smoothstep(0.0, 0.48, t));
    const gradCol = mix(lower, tipCol, smoothstep(0.42, 1.0, t));

    const spineHi = float(1.0).sub(abs(vBladeX.sub(0.5)).mul(2.0));
    const bladeShade = float(0.92).add(spineHi.mul(0.12));
    const oliveTint = gpuBuffers ? mix(vec3(0.92, 0.96, 0.88), vec3(1.03, 1.02, 0.96), clumpVar) : materialColor.rgb;

    return vec4(gradCol.mul(bladeShade).mul(oliveTint), float(1.0));
  })();

  // Warm backlit sun translucency + wind-wave sky glint (strictly masked off at night!)
  mat.outputNode = Fn(() => {
    const vDir = normalize(cameraPosition.sub(positionWorld));
    const sDir = normalize(uSunDir);
    const backLit = pow(clamp(dot(vDir.negate(), sDir), 0.0, 1.0), 2.2);
    const tipMask = smoothstep(0.25, 1.0, clamp(vBladeT, 0.0, 1.0));
    const dayMask = clamp(float(1.0).sub(ghibliWindTSL.uNight.mul(1.15)), 0.0, 1.0);
    const sss = diffuseColor.rgb.mul(vec3(0.68, 0.72, 0.18))
      .mul(backLit.mul(0.65).add(vGrassData.x.mul(0.22)))
      .mul(tipMask).mul(dayMask);
    return vec4(output.rgb.add(sss), output.a);
  })();

  return mat;
}

/**
 * 2c. Tiny Glade-Style WebGPU Compute Shader Grass Placement & Culling Engine:
 *     - Runs 100% on GPU (`renderer.compute(computeNode)` in <0.15ms, ZERO CPU loops & ZERO per-move uploads!)
 *     - World-locked integer grid (igx, igz) -> grass blades NEVER slide or crawl while walking/panning!
 *     - Samples progressive-baked Float32 World Meadow Field (heightY, edgeFade, zoneHeight, unused) with
 *       conservative 4-corner zero-bleed curb guard -> ZERO grass on stone plazas, roads, trails, or water!
 */
export function createMeadowGrassComputeTSL({ fieldAttr, fieldW, fieldH, gridSide = 208 }) {
  const count = gridSide * gridSide;
  const posBuffer = instancedArray(count, 'vec4');
  const scaleBuffer = instancedArray(count, 'vec2');
  const fieldStorage = storage(fieldAttr, 'vec4', fieldW * fieldH).toReadOnly();

  const uBaseGx = uniform(0.0);
  const uBaseGz = uniform(0.0);
  const uStep = uniform(0.72);
  const uRadiusSq = uniform(74.0 * 74.0);
  const uCenter = uniform(new T.Vector2(0, 0));
  const uCamPosXZ = uniform(new T.Vector2(0, 0));
  const uFwdXZ = uniform(new T.Vector2(0, 1));
  const uIsPersp = uniform(0.0);
  const uFieldMin = uniform(new T.Vector2(-185.0, -185.0));
  const uFieldSpan = uniform(new T.Vector2(500.0, 350.0));

  const fGridSide = float(gridSide);
  const iFieldW = int(fieldW);
  const fFieldWm1 = float(fieldW - 1);
  const fFieldHm1 = float(fieldH - 1);

  const computeNode = Fn(() => {
    const idxF = float(instanceIndex);
    const iz = floor(idxF.div(fGridSide));
    const ix = idxF.sub(iz.mul(fGridSide));
    const igx = uBaseGx.add(ix);
    const igz = uBaseGz.add(iz);

    // Deterministic world-locked hashes (0 sliding/popping when camera glides across the island!)
    const gVec = vec2(igx, igz);
    const h1 = fract(sin(dot(gVec, vec2(127.1, 311.7))).mul(43758.5453));
    const h2 = fract(sin(dot(gVec, vec2(269.5, 183.3))).mul(43758.5453));
    const h3 = fract(sin(dot(gVec, vec2(419.2, 371.9))).mul(43758.5453));
    const h4 = fract(sin(dot(gVec, vec2(113.5, 271.9))).mul(43758.5453));
    const h5 = fract(sin(dot(gVec, vec2(523.7, 197.3))).mul(43758.5453));

    const wx = igx.add(h1.sub(0.5).mul(0.96)).mul(uStep);
    const wz = igz.add(h2.sub(0.5).mul(0.96)).mul(uStep);

    // 1. Radius + Explorer forward-hemisphere & near-detail checkerboard culling
    const dcx = wx.sub(uCenter.x);
    const dcz = wz.sub(uCenter.y);
    const inRadius = dcx.mul(dcx).add(dcz.mul(dcz)).lessThanEqual(uRadiusSq);

    const toX = wx.sub(uCamPosXZ.x);
    const toZ = wz.sub(uCamPosXZ.y);
    const camD2 = toX.mul(toX).add(toZ.mul(toZ));
    const isPersp = uIsPersp.greaterThan(0.5);
    const isNearSlot = isPersp.and(mod(abs(igx.add(igz)), float(2.0)).greaterThan(0.5));
    const inFront = select(isPersp, toX.mul(uFwdXZ.x).add(toZ.mul(uFwdXZ.y)).greaterThan(-9.5), float(1.0).greaterThan(0.5));
    const passNear = select(isNearSlot, camD2.lessThanEqual(34.0 * 34.0), float(1.0).greaterThan(0.5));

    // 2. Sample 4-corner Float32 World Meadow Field (heightY, edgeFade, perspH, dioramaH)
    const u = wx.sub(uFieldMin.x).div(uFieldSpan.x);
    const v = wz.sub(uFieldMin.y).div(uFieldSpan.y);
    const inField = u.greaterThanEqual(0.0).and(u.lessThanEqual(1.0)).and(v.greaterThanEqual(0.0)).and(v.lessThanEqual(1.0));

    const fx = clamp(u, 0.0, 1.0).mul(fFieldWm1);
    const fz = clamp(v, 0.0, 1.0).mul(fFieldHm1);
    const x0 = int(floor(fx));
    const z0 = int(floor(fz));
    const x1 = min(x0.add(1), int(fieldW - 1));
    const z1 = min(z0.add(1), int(fieldH - 1));
    const tx = fx.sub(floor(fx));
    const tz = fz.sub(floor(fz));

    const v00 = fieldStorage.element(z0.mul(iFieldW).add(x0));
    const v10 = fieldStorage.element(z0.mul(iFieldW).add(x1));
    const v01 = fieldStorage.element(z1.mul(iFieldW).add(x0));
    const v11 = fieldStorage.element(z1.mul(iFieldW).add(x1));

    const w00 = float(1.0).sub(tx).mul(float(1.0).sub(tz));
    const w10 = tx.mul(float(1.0).sub(tz));
    const w01 = float(1.0).sub(tx).mul(tz);
    const w11 = tx.mul(tz);

    const wy = v00.x.mul(w00).add(v10.x.mul(w10)).add(v01.x.mul(w01)).add(v11.x.mul(w11));
    const fadeBilin = v00.y.mul(w00).add(v10.y.mul(w10)).add(v01.y.mul(w01)).add(v11.y.mul(w11));
    const fadeMin = min(min(v00.y, v10.y), min(v01.y, v11.y));
    // Zero-bleed curb protection: if ANY corner sits on stone paving/road/sand/water (fade==0), clamp cleanly to 0!
    const edgeFade = select(fadeMin.lessThanEqual(0.005), float(0.0), fadeBilin);

    const perspBaseH = v00.z.mul(w00).add(v10.z.mul(w10)).add(v01.z.mul(w01)).add(v11.z.mul(w11));
    const dioBaseH = v00.w.mul(w00).add(v10.w.mul(w10)).add(v01.w.mul(w01)).add(v11.w.mul(w11));
    const zoneBaseH = select(isPersp, perspBaseH, dioBaseH);

    // 3. Organic rolling height undulation + smooth border thinning
    const waveA = tslNoise2(vec2(wx, wz).mul(0.115).add(vec2(3.7, -2.9)));
    const waveB = tslNoise2(vec2(wx, wz).mul(0.25).add(vec2(-9.1, 6.4)));
    const waveVal = waveA.mul(0.65).add(waveB.mul(0.35));
    const edgeKeepProb = smoothstep(0.04, 0.52, edgeFade);
    const keepGrass = inRadius.and(inFront).and(passNear).and(inField)
      .and(edgeFade.greaterThan(0.04))
      .and(edgeKeepProb.greaterThanEqual(0.99).or(h5.lessThan(edgeKeepProb)));

    const edgeScale = float(0.34).add(pow(max(edgeFade, 0.001), 0.72).mul(0.66));
    const undulateH = float(0.78).add(waveVal.mul(0.44));
    const baseHeight = zoneBaseH.mul(undulateH).mul(edgeScale);
    const wideBoost = select(isPersp.and(isNearSlot.not()), float(1.26), select(isPersp, float(1.02), float(1.22)));
    const scXZ = select(keepGrass, float(0.86).add(h3.mul(0.48)).mul(wideBoost).mul(float(0.55).add(edgeScale.mul(0.45))), float(0.0));
    const scY = select(keepGrass, float(0.76).add(h4.mul(0.52)).mul(baseHeight), float(0.0));
    const tierTag = select(isNearSlot, float(2.0), float(1.0));

    posBuffer.element(instanceIndex).assign(vec4(wx, wy.sub(0.04), wz, tierTag));
    scaleBuffer.element(instanceIndex).assign(vec2(scXZ, scY));
  })().compute(count);

  return {
    count,
    posBuffer,
    scaleBuffer,
    computeNode,
    uniforms: {
      uBaseGx, uBaseGz, uStep, uRadiusSq, uCenter, uCamPosXZ, uFwdXZ, uIsPersp, uFieldMin, uFieldSpan
    }
  };
}

/**
 * 3. Reusable Simple Wind Sway TSL (Shadow-Pass safe: no materialReference in positionNode;
 *    consolidates campus-greenery canopy, cozy-nature reeds/grass/hillWind, world-landscape forest).
 */
export function attachSimpleWindTSL(material, uTime, {
  phaseScaleX = 0.14,
  phaseScaleZ = 0.12,
  freqA = 1.45,
  freqB = 0.90,
  ampX = 0.06,
  ampZ = 0.035,
  heightStart = 0.35,
  heightFull = 2.8,
  quadratic = false
} = {}) {
  const mat = ensureNodeMaterial(material);
  const key = `wind:${uTime?.id ?? 't'}|${phaseScaleX}|${phaseScaleZ}|${freqA}|${freqB}|${ampX}|${ampZ}|${heightStart}|${heightFull}|${quadratic ? 1 : 0}`;
  composePositionNodeCached(mat, key, (pos) => Fn(() => {
    const ph = pos.x.mul(phaseScaleX).add(pos.z.mul(phaseScaleZ));
    const bend = quadratic
      ? positionGeometry.y.mul(positionGeometry.y)
      : smoothstep(heightStart, heightFull, positionGeometry.y);
    const dx = sin(uTime.mul(freqA).add(ph)).mul(ampX).mul(bend);
    const dz = cos(uTime.mul(freqB).add(ph.mul(1.2))).mul(ampZ).mul(bend);
    return vec3(pos.x.add(dx), pos.y, pos.z.add(dz));
  })());
  return mat;
}

/**
 * 4. Living S-Curve Spine & Tail Undulation for Koi Fish (clean cross-section-preserving swim wave).
 * Avoids using local pos.x in phase so left/right flanks bend in unison without ever shearing or distorting the fish!
 */
export function attachKoiSwimTSL(material, uTime) {
  const mat = ensureNodeMaterial(material);
  composePositionNodeCached(mat, `koi:${uTime?.id ?? 't'}`, (pos) => Fn(() => {
    const tailWeight = float(1.0).sub(smoothstep(-0.56, 0.24, positionGeometry.z));
    const waveX = sin(uTime.mul(5.4).sub(positionGeometry.z.mul(4.6)))
      .mul(float(0.004).add(tailWeight.mul(tailWeight).mul(0.058)));
    return vec3(pos.x.add(waveX), pos.y, pos.z);
  })());
  return mat;
}

/**
 * 5. Wet Waterline River Pebbles & Coastal Boulders (replaces cozy-nature.js pebbleMat & world-landscape.js rockMat).
 */
export function attachWetRockTSL(material, seaLevel = 0.18, { coastalBoulders = false } = {}) {
  const mat = ensureNodeMaterial(material);
  const yLo = seaLevel + (coastalBoulders ? 0.04 : 0.02);
  const yHi = seaLevel + (coastalBoulders ? 0.52 : 0.36);
  const yHiR = seaLevel + (coastalBoulders ? 0.46 : 0.34);
  const key = `wetRock:${seaLevel.toFixed(3)}|${coastalBoulders ? 1 : 0}`;

  composeColorNodeCached(mat, key, (baseCol) => Fn(() => {
    const wet = float(1.0).sub(smoothstep(yLo, yHi, positionWorld.y));
    if (!coastalBoulders) {
      return baseCol.mul(mix(1.0, 0.56, wet));
    }
    const grain = tslNoise2(positionWorld.xz.mul(2.2).add(positionWorld.y.mul(1.4))).sub(0.5).mul(0.18);
    const upTop = smoothstep(0.35, 0.85, normalWorld.y);
    const c0 = baseCol.mul(float(1.0).add(grain).add(upTop.mul(0.08)));
    const c1 = mix(c0, c0.mul(vec3(0.62, 0.66, 0.52)), wet.mul(0.55));
    return c1.mul(mix(1.0, 0.58, wet));
  })());

  composeRoughnessNodeCached(mat, `${key}:r`, (baseR) => Fn(() => {
    const wetR = float(1.0).sub(smoothstep(yLo, yHiR, positionWorld.y));
    return mix(baseR, 0.22, wetR);
  })());
  return mat;
}

/**
 * 6. Distant Forest 2D Camera-Facing Billboard Impostor in TSL (2 triangles / tree, 0ms CPU):
 *    - Cylindrical Y-axis camera-facing billboard with gentle pitch-tilt compensation for high Diorama views
 *      so distant pines & oaks stay lush and rounded instead of flattening when viewed from above.
 *    - Live world-space directional sunlit/shaded side modulation matching `ghibliWindTSL.uSunDir`,
 *      full `scene.fog` & Day/Night support, plus subtle breeze sway anchored at trunk base.
 *    - Expects InstancedBufferAttributes on the unit 1x1 base-anchored quad (y in [0,1], x in [-0.5,0.5]):
 *        `aTreePos`   (vec4: worldX, worldY, worldZ, randomPhase01)
 *        `aTreeScale` (vec2: worldWidth, worldHeight)
 */
export function attachTreeBillboardTSL(material, {
  sway = 0.22,
  tiltMax = 0.40,
  kindKey = 'tree'
} = {}) {
  const mat = ensureNodeMaterial(material);
  mat.normalNode = normalViewGeometry;
  const uTime = ghibliWindTSL.uTime;
  const uSunDir = ghibliWindTSL.uSunDir;

  const computeRightXZ = () => {
    const aPos = attribute('aTreePos', 'vec4');
    const toCamXZ = cameraPosition.xz.sub(aPos.xz);
    const hDist = length(toCamXZ);
    const fwdXZ = hDist.greaterThan(0.001).select(toCamXZ.div(hDist), vec2(0.0, 1.0));
    return { aPos, hDist, fwdXZ, rightXZ: vec2(fwdXZ.y, fwdXZ.x.negate()) };
  };

  mat.positionNode = Fn(() => {
    const { aPos, hDist, fwdXZ, rightXZ } = computeRightXZ();
    const aScale = attribute('aTreeScale', 'vec2');
    const instPos = aPos.xyz;
    const phase = aPos.w;
    const instW = aScale.x;
    const instH = aScale.y;

    // Detect trees cleared by clearLand() / clearOverlappingTrees() / enforceUrbanSpatialClearance()
    // (which zero `instanceMatrix` scale to 0 -> positionLocal collapses away from instPos + ±0.5*sx!).
    const dLocal = positionLocal.sub(instPos);
    const isLive = abs(dLocal.x).greaterThan(0.05).and(length(dLocal).lessThan(6.5));

    // Gentle upward pitch compensation for Diorama 3D / elevated cameras (anchored at ground base y=0!)
    const camDy = max(cameraPosition.y.sub(instPos.y), 0.0);
    const elev = clamp(camDy.div(max(hDist, 1.0)), 0.0, 2.2);
    const tilt = smoothstep(0.32, 1.75, elev).mul(tiltMax);
    const upDir = normalize(vec3(fwdXZ.x.mul(tilt), float(1.0), fwdXZ.y.mul(tilt)));

    // Gentle living forest breeze on crown tips
    const yFrac = clamp(positionGeometry.y, 0.0, 1.0);
    const gust = sin(instPos.x.mul(0.045).add(instPos.z.mul(0.036)).add(uTime.mul(1.12)).add(phase.mul(6.2831)));
    const swayOff = gust.mul(sway).mul(yFrac).mul(yFrac);

    const side = positionGeometry.x.mul(instW).add(swayOff);
    const up = positionGeometry.y.mul(instH);

    const livePos = vec3(
      instPos.x.add(rightXZ.x.mul(side)).add(upDir.x.mul(up)),
      instPos.y.add(upDir.y.mul(up)),
      instPos.z.add(rightXZ.y.mul(side)).add(upDir.z.mul(up))
    );
    return isLive.select(livePos, vec3(float(0.0), float(-999.0), float(0.0)));
  })();

  const vSunRight = varying(Fn(() => {
    const { rightXZ } = computeRightXZ();
    const sDir = normalize(uSunDir);
    return dot(vec3(rightXZ.x, float(0.0), rightXZ.y), sDir);
  })(), `vTreeBillSunR_${kindKey}`);
  const vUvX = varying(positionGeometry.x, `vTreeBillX_${kindKey}`);
  const vUvY = varying(positionGeometry.y, `vTreeBillY_${kindKey}`);

  composeColorNodeCached(mat, `treeBillCol:${kindKey}:${tiltMax.toFixed(2)}`, (baseCol) => Fn(() => {
    const sideDot = clamp(vUvX.mul(2.0).mul(vSunRight).mul(0.5).add(0.5), 0.0, 1.0);
    const sideShade = mix(0.84, 1.15, sideDot);
    const heightLift = mix(0.88, 1.10, smoothstep(0.10, 0.88, vUvY));
    const tempTint = mix(vec3(0.92, 0.97, 1.05), vec3(1.10, 1.08, 0.96), sideDot.mul(0.65).add(vUvY.mul(0.35)));
    return baseCol.mul(sideShade).mul(heightLift).mul(tempTint);
  })());

  // Soft sky-bounce lift so distant billboards match sunlit ez-tree foliage seamlessly (never muddy/dark!)
  mat.outputNode = Fn(() => {
    const dayMask = clamp(float(1.0).sub(ghibliWindTSL.uNight.mul(1.15)), 0.0, 1.0);
    const skyFill = diffuseColor.rgb.mul(0.14).mul(dayMask);
    return vec4(output.rgb.add(skyFill), output.a);
  })();

  return mat;
}
