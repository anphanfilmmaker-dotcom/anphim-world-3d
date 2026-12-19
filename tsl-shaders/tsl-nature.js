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
  Fn, float, vec2, vec3, vec4, uniform, attribute, varying, frameGroup, renderGroup,
  positionGeometry, positionLocal, positionWorld, normalGeometry, normalLocal, normalWorld, normalWorldGeometry, normalViewGeometry,
  cameraPosition, modelViewMatrix, cameraProjectionMatrix, cameraViewMatrix,
  sin, cos, pow, dot, length, normalize, clamp, mix, smoothstep, max, select,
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
  uSunDir: uniform(new T.Vector3(-0.42, 0.78, 0.46).normalize()).setGroup(renderGroup)
};

const _ghibliGradCache = new Map();
const _ghibliOutputCache = new Map();

/**
 * 1. Sunwind/Ghibli 3D Foliage Shader in TSL (cached singleton nodes by option signature):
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
      const sssAdd = diffuseColor.rgb.mul(tintV).mul(rimSun).mul(sssStrength);
      // Soft sky-bounce lift on all foliage shaded undersides so ez-tree, Ghibli broadleaf, bushes & pines match seamlessly!
      const skyFill = diffuseColor.rgb.mul(unflippedCrownNormals ? 0.15 : 0.12);
      return vec4(output.rgb.add(sssAdd).add(skyFill), output.a);
    })();
    _ghibliOutputCache.set(outKey, outNode);
  }
  mat.outputNode = outNode;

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
    const tipH = clamp(hLocal, 0.0, 1.8);
    const gust = sin(instPos.x.mul(0.14).add(instPos.z.mul(0.09)).sub(uTime.mul(2.15))).mul(0.65)
      .add(sin(instPos.x.mul(0.31).sub(instPos.z.mul(0.24)).add(uTime.mul(3.2))).mul(0.35));
    const bend = tipH.mul(tipH).mul(amp);

    const wx = instPos.x.add(rightXZ.x.mul(positionGeometry.x).mul(instSx).mul(liveScale)).add(float(0.35).add(gust).mul(bend));
    const wy = instPos.y.add(positionGeometry.y.mul(instSy).mul(liveScale));
    const wz = instPos.z.add(rightXZ.y.mul(positionGeometry.x).mul(instSx).mul(liveScale)).add(float(0.20).add(gust.mul(0.7)).mul(bend));
    return vec4(wx, wy, wz, tipH);
  });

  // Override local position directly in world space (meadow root is at identity origin 0,0,0)
  mat.positionNode = computeWorldBillboard().xyz;

  if (hasBacklit) {
    const vTipH = varying(computeWorldBillboard().w, 'vMeadowTipH');
    mat.outputNode = Fn(() => {
      const vDir = normalize(cameraPosition.sub(positionWorld));
      const rim = pow(clamp(dot(vDir.negate(), normalize(uSunDir)), 0.0, 1.0), 2.4);
      const addCol = diffuseColor.rgb.mul(vec3(0.55, 0.56, 0.16)).mul(rim).mul(clamp(vTipH, 0.0, 1.0)).mul(0.55);
      return vec4(output.rgb.add(addCol), output.a);
    })();
  }

  return mat;
}

/**
 * 3. Reusable Simple Wind Sway TSL (consolidates 5 duplicated wind hooks:
 *    campus-greenery canopy, cozy-nature reeds/grass/hillWind, world-landscape forest).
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
 * 4. Living S-Curve Spine & Tail Undulation for Koi Fish (replaces cozy-nature.js koiMat).
 */
export function attachKoiSwimTSL(material, uTime) {
  const mat = ensureNodeMaterial(material);
  composePositionNodeCached(mat, `koi:${uTime?.id ?? 't'}`, (pos) => Fn(() => {
    const kPhase = pos.x.mul(1.3).add(pos.z.mul(1.1));
    const tailWeight = float(1.0).sub(smoothstep(-0.58, 0.32, positionGeometry.z));
    const waveX = sin(uTime.mul(7.2).add(kPhase).sub(positionGeometry.z.mul(7.5)))
      .mul(float(0.018).add(tailWeight.mul(tailWeight).mul(0.14)));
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
