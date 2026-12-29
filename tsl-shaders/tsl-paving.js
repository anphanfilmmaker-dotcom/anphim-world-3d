/**
 * tsl-shaders/tsl-paving.js
 * Unified TSL shaders replacing all 6 GLSL hooks in paving-pattern.js + landingWalk in client-districts.js:
 *  - applyPavingTilesTSL
 *  - applyWalkwayRibbonPavingTSL
 *  - applyStoneGrainTSL
 *  - applyWalkwaySDFMaterialTSL
 *  - applyCarRoadSDFMaterialTSL
 *  - applyDistrictJunctionSDFMaterialTSL
 *  - applyLandingWalkBlendTSL
 */
import * as T from 'three';
import {
  Fn, float, vec2, vec3, vec4, uniform, texture, attribute, materialReference,
  positionWorld, uv, fwidth, floor, fract, mod, sin, atan, exp, pow,
  dot, abs, min, max, clamp, mix, smoothstep, step, select
} from 'three/tsl';
import {
  tslHash21Sin, tslNoise2, hexToLinearVec3,
  ensureNodeMaterial, composeColorNode, composeColorNodeCached,
  composeRoughnessNode, composeRoughnessNodeCached, composeMaskNode
} from './tsl-utils.js';
import { ghibliWindTSL } from './tsl-nature.js';

const _refPaveTile = materialReference('userData.tslPaveTile', 'float');
const _refPaveStrength = materialReference('userData.tslPaveStrength', 'float');
const _refGrainStrength = materialReference('userData.tslGrainStrength', 'float');

export function applyPavingTilesTSL(material, tile = 1.5, strength = 0.2) {
  if (!material || material.userData?.pavingTiles || !(strength > 0) || !(tile > 0)) return material;
  const mat = ensureNodeMaterial(material);
  mat.userData.pavingTiles = true;
  mat.userData.tslPaveTile = tile;
  mat.userData.tslPaveStrength = strength;
  if (globalThis.__ANPHIM_LITE_SHADERS__) return mat;

  composeColorNodeCached(mat, 'paving:tiles', (baseCol) => Fn(() => {
    const pv = positionWorld.xz.div(max(_refPaveTile, 0.01));
    const edge = abs(fract(pv).sub(0.5));
    const aa = fwidth(pv.x).add(fwidth(pv.y));
    const joint = smoothstep(float(0.46).sub(aa), float(0.46).add(aa), max(edge.x, edge.y))
      .mul(clamp(float(1.0).sub(aa.mul(3.0)), 0.0, 1.0));
    const id = floor(pv);
    const shade = fract(sin(dot(id, vec2(12.9898, 78.233))).mul(43758.5453));
    return baseCol
      .mul(float(1.0).sub(joint.mul(_refPaveStrength)))
      .mul(float(0.965).add(shade.mul(0.07)));
  })());
  return mat;
}

export function applyWalkwayRibbonPavingTSL(material, borderColor = '#f2eee0', paverLen = 0.72, strength = 0.24) {
  if (!material || material.userData?.walkwayRibbonPaving) return material;
  const mat = ensureNodeMaterial(material);
  mat.userData.walkwayRibbonPaving = true;
  if (globalThis.__ANPHIM_LITE_SHADERS__) return mat;
  const borderKey = String(borderColor ?? '#f2eee0');

  composeColorNodeCached(mat, `paving:ribbon:${borderKey}`, (baseCol) => {
    const borderCol = hexToLinearVec3(borderColor, 0xf2eee0);
    return Fn(() => {
      const wUv = uv();
      const wxz = positionWorld.xz;
      const edgeDist = min(wUv.x, float(1.0).sub(wUv.x));
      const curbW = float(0.13);
      const aaEdge = max(fwidth(edgeDist), 0.004);
      const inInner = smoothstep(curbW.sub(aaEdge), curbW.add(aaEdge), edgeDist);

      const fw = fwidth(wxz.x).add(fwidth(wxz.y));
      const detailFade = clamp(float(1.0).sub(fw.mul(4.5)), 0.0, 1.0);
      const cloud = tslNoise2(wxz.mul(0.75)).mul(0.62).add(tslNoise2(wxz.mul(2.1)).mul(0.38));
      const medGrain = tslNoise2(wxz.mul(11.5));
      const fineSpeck = tslNoise2(wxz.mul(34.0));
      const microDot = tslHash21Sin(floor(wxz.mul(48.0)));
      const stoneTex = float(0.955)
        .add(cloud.sub(0.5).mul(0.075))
        .add(medGrain.sub(0.5).mul(0.085).mul(clamp(float(0.35).add(detailFade.mul(0.65)), 0.0, 1.0)))
        .add(fineSpeck.sub(0.5).mul(0.095).mul(detailFade))
        .add(microDot.sub(0.5).mul(0.070).mul(detailFade));

      const curbV = wUv.y.div(0.42);
      const aaCurbV = max(fwidth(curbV), 0.005);
      const curbJoint = smoothstep(float(0.43).sub(aaCurbV), float(0.43).add(aaCurbV), abs(fract(curbV).sub(0.5)))
        .mul(clamp(float(1.0).sub(aaCurbV.mul(2.2)), 0.0, 1.0));
      const curbStoneId = tslHash21Sin(vec2(floor(curbV), step(0.5, wUv.x).mul(7.0)));

      const cPos = clamp(edgeDist.div(curbW), 0.0, 1.0);
      const outerDrop = smoothstep(0.0, 0.34, cPos);
      const topCrown = float(1.0).add(smoothstep(0.25, 0.55, cPos).mul(float(1.0).sub(smoothstep(0.75, 1.0, cPos))).mul(0.04));
      const curbRelief = mix(0.66, 1.0, outerDrop).mul(topCrown);

      const curbCol = borderCol
        .mul(mix(1.0, stoneTex, 0.70))
        .mul(float(0.93).add(curbStoneId.mul(0.12)))
        .mul(float(1.0).sub(curbJoint.mul(0.30)))
        .mul(curbRelief);
      const innerCol = baseCol.mul(stoneTex);

      const dCurb = edgeDist.sub(curbW).div(0.010);
      const innerSeam = exp(dCurb.mul(dCurb).negate()).mul(0.30);
      const dCast = max(0.0, edgeDist.sub(curbW)).div(0.028);
      const innerCast = exp(dCast.mul(dCast).negate()).mul(step(curbW, edgeDist)).mul(0.16);
      return mix(curbCol, innerCol, inInner).mul(float(1.0).sub(innerSeam).sub(innerCast));
    })();
  });
  return mat;
}

export function applyStoneGrainTSL(material, strength = 1.0) {
  if (!material || material.userData?.stoneGrain) return material;
  const mat = ensureNodeMaterial(material);
  mat.userData.stoneGrain = true;
  mat.userData.tslGrainStrength = strength;
  if (globalThis.__ANPHIM_LITE_SHADERS__) return mat;

  composeColorNodeCached(mat, 'paving:stoneGrain', (baseCol) => Fn(() => {
    const wp = positionWorld.xz.add(positionWorld.y.mul(0.37));
    const fw = fwidth(wp.x).add(fwidth(wp.y));
    const fade = clamp(float(1.0).sub(fw.mul(1.8)), 0.20, 1.0);
    const macroWear = tslNoise2(wp.mul(0.20));
    const cloud = tslNoise2(wp.mul(0.75)).mul(0.60).add(tslNoise2(wp.mul(2.1)).mul(0.40));
    const med = tslNoise2(wp.mul(8.5));
    const fine = tslNoise2(wp.mul(24.0));
    const micro = tslHash21Sin(floor(wp.mul(54.0)));
    const lum = dot(baseCol, vec3(0.299, 0.587, 0.114));
    const isDark = float(1.0).sub(smoothstep(0.18, 0.38, lum));
    const grain = float(0.97).add(
      macroWear.sub(0.5).mul(0.18)
        .add(cloud.sub(0.5).mul(0.17))
        .add(med.sub(0.5).mul(0.22).mul(clamp(float(0.45).add(fade.mul(0.55)), 0.0, 1.0)))
        .add(fine.sub(0.5).mul(0.26).mul(fade))
        .add(micro.sub(0.5).mul(float(0.20).add(isDark.mul(0.14))).mul(fade))
        .mul(_refGrainStrength)
    );
    const tintShift = mix(vec3(0.95, 0.97, 1.02), vec3(1.05, 1.01, 0.93), macroWear);
    const col = baseCol.mul(grain).mul(mix(vec3(1.0), tintShift, 0.50));

    // Staggered sandstone stair/paver joints for light stone surfaces
    const pRow = floor(positionWorld.z.div(0.52));
    const pCell = vec2(positionWorld.x.div(0.90).add(mod(pRow, 2.0).mul(0.5)), positionWorld.z.div(0.52));
    const pf = fract(pCell);
    const tileTone = tslHash21Sin(floor(pCell)).sub(0.5).mul(0.11).mul(fade);
    const seam = float(1.0).sub(smoothstep(0.0, 0.028, min(pf.x, float(1.0).sub(pf.x))))
      .add(float(1.0).sub(smoothstep(0.0, 0.042, min(pf.y, float(1.0).sub(pf.y)))));
    const lightCol = col.mul(float(1.0).add(tileTone)).mul(float(1.0).sub(clamp(seam, 0.0, 1.0).mul(0.17).mul(fade)));
    return select(isDark.lessThan(0.5), lightCol, col);
  })());

  composeRoughnessNodeCached(mat, 'paving:stoneGrainRough', (baseR) => Fn(() => {
    const rWear = tslNoise2(positionWorld.xz.mul(0.32));
    const rFine = tslNoise2(positionWorld.xz.mul(8.5));
    const dayR = clamp(baseR.add(rWear.sub(0.5).mul(0.22)).add(rFine.sub(0.5).mul(0.12)), 0.52, 0.98);
    // Subtle satin-damp night sheen on dark asphalt so streetlamps & headlights reflect warmly at Night
    const dampPatch = smoothstep(0.32, 0.72, rWear);
    const nightR = clamp(dayR.mul(mix(0.76, 0.48, dampPatch)), 0.34, 0.86);
    return mix(dayR, nightR, ghibliWindTSL.uNight);
  })());
  return mat;
}

export function applyWalkwaySDFMaterialTSL(material, sdfTexture, sdfRange = 1.6, borderColor = '#b3ac9a') {
  if (!material) return material;
  const mat = ensureNodeMaterial(material);
  const borderCol = hexToLinearVec3(borderColor, 0xb3ac9a);

  if (mat.userData.walkwaySdfUniforms) {
    mat.userData.walkwaySdfUniforms.uWalkSdfMap.value = sdfTexture;
    mat.userData.walkwaySdfUniforms.uWalkSdfRange.value = sdfRange;
    return mat;
  }

  const sdfTexNode = texture(sdfTexture);
  const uSdfRange = uniform(sdfRange);
  mat.userData.districtJunctionSdfMap = sdfTexture;
  mat.userData.walkwaySdfUniforms = {
    uWalkSdfMap: sdfTexNode,
    uWalkSdfRange: uSdfRange
  };

  composeMaskNode(mat, Fn(() => {
    const sdfTex = sdfTexNode.sample(uv());
    const sdf = sdfTex.r.mul(2.0).sub(1.0).mul(uSdfRange);
    return sdf.lessThanEqual(0.0);
  })());

  composeColorNode(mat, (baseCol) => Fn(() => {
    const sdfTex = sdfTexNode.sample(uv());
    const sdf = sdfTex.r.mul(2.0).sub(1.0).mul(uSdfRange);
    const distFromEdge = sdf.negate();
    const openMask = sdfTex.a;
    const curbW = float(0.28).mul(float(1.0).sub(smoothstep(0.30, 0.70, openMask)));
    const aaEdge = max(fwidth(distFromEdge), 0.008);
    const inInner = smoothstep(curbW.sub(aaEdge), curbW.add(aaEdge), distFromEdge);

    const wxz = positionWorld.xz;
    const fw = fwidth(wxz.x).add(fwidth(wxz.y));
    const detailFade = clamp(float(1.0).sub(fw.mul(1.9)), 0.18, 1.0);
    const cloud = tslNoise2(wxz.mul(0.65)).mul(0.62).add(tslNoise2(wxz.mul(1.9)).mul(0.38));
    const medGrain = tslNoise2(wxz.mul(9.0));
    const fineSpeck = tslNoise2(wxz.mul(26.0));
    const microDot = tslHash21Sin(floor(wxz.mul(46.0)));
    const stoneTex = float(0.97)
      .add(cloud.sub(0.5).mul(0.14))
      .add(medGrain.sub(0.5).mul(0.18).mul(clamp(float(0.45).add(detailFade.mul(0.55)), 0.0, 1.0)))
      .add(fineSpeck.sub(0.5).mul(0.20).mul(detailFade))
      .add(microDot.sub(0.5).mul(0.14).mul(detailFade));

    const pRow = floor(wxz.y.div(0.46));
    const pCell = vec2(wxz.x.div(0.82).add(mod(pRow, 2.0).mul(0.5)), wxz.y.div(0.46));
    const pId = floor(pCell);
    const pf = fract(pCell);
    const aaPaver = clamp(fw.mul(1.4), 0.014, 0.14);
    const jX = smoothstep(float(0.025).sub(aaPaver), float(0.025).add(aaPaver), min(pf.x, float(1.0).sub(pf.x)));
    const jY = smoothstep(float(0.042).sub(aaPaver), float(0.042).add(aaPaver), min(pf.y, float(1.0).sub(pf.y)));
    const paverJoint = float(1.0).sub(jX.mul(jY)).mul(detailFade);
    const paverTone = float(0.935).add(tslHash21Sin(pId).mul(0.13));
    const paverWarm = mix(vec3(0.97, 0.98, 1.01), vec3(1.03, 1.00, 0.95), tslHash21Sin(pId.add(19.3)));

    const sAng = sdfTex.g.mul(2.0).sub(1.0);
    const cAng = sdfTex.b.mul(2.0).sub(1.0);
    const stonePhase = atan(sAng, cAng).div(6.2831853).add(0.5);
    const deriv = clamp(fwidth(sAng).add(fwidth(cAng)).mul(0.24), 0.012, 0.18);
    const distToJoint = min(stonePhase, float(1.0).sub(stonePhase));
    const curbJoint = float(1.0).sub(smoothstep(float(0.045).sub(deriv), float(0.045).add(deriv), distToJoint))
      .mul(clamp(float(1.0).sub(deriv.mul(3.5)), 0.0, 1.0));
    const curbTone = float(0.92).add(tslHash21Sin(floor(wxz.mul(2.4))).mul(0.15));

    const cPos = clamp(distFromEdge.div(max(curbW, 0.001)), 0.0, 1.0);
    const outerDrop = smoothstep(0.0, 0.38, cPos);
    const topCrown = float(1.0).add(smoothstep(0.25, 0.55, cPos).mul(float(1.0).sub(smoothstep(0.75, 1.0, cPos))).mul(0.05));
    const curbRelief = mix(0.48, 1.0, outerDrop).mul(topCrown);

    const curbCol = borderCol
      .mul(mix(1.0, stoneTex, 0.78))
      .mul(curbTone)
      .mul(float(1.0).sub(curbJoint.mul(0.34)))
      .mul(curbRelief);
    const innerCol = baseCol.mul(stoneTex).mul(paverTone).mul(paverWarm).mul(float(1.0).sub(paverJoint.mul(0.21)));

    const hasCurb = step(0.05, curbW);
    const dSeam = distFromEdge.sub(curbW).div(0.022);
    const innerSeam = exp(dSeam.mul(dSeam).negate()).mul(0.32).mul(hasCurb);
    const dCast = max(0.0, distFromEdge.sub(curbW)).div(0.065);
    const innerCast = exp(dCast.mul(dCast).negate()).mul(step(curbW, distFromEdge)).mul(0.18).mul(hasCurb);
    return mix(curbCol, innerCol, inInner).mul(float(1.0).sub(innerSeam).sub(innerCast));
  })());
  return mat;
}

export function applyCarRoadSDFMaterialTSL(material, sdfTexture, sdfRange = 3.5, sidewalkW = 0.95, opts = {}) {
  if (!material) return material;
  const mat = ensureNodeMaterial(material);
  const swCol = hexToLinearVec3(opts.sidewalkColor, 0xd8d3c5);
  const cbCol = hexToLinearVec3(opts.curbColor, 0xb3ac9a);
  const mkCol = hexToLinearVec3(opts.markingColor, 0xefe7d1);

  if (mat.userData.carRoadSdfUniforms) {
    mat.userData.carRoadSdfUniforms.uCarSdfMap.value = sdfTexture;
    mat.userData.carRoadSdfUniforms.uCarSdfRange.value = sdfRange;
    mat.userData.carRoadSdfUniforms.uCarSidewalkW.value = sidewalkW;
    return mat;
  }

  const sdfTexNode = texture(sdfTexture);
  const uSdfRange = uniform(sdfRange);
  mat.userData.districtJunctionSdfMap = sdfTexture;
  const uSidewalkW = uniform(sidewalkW);
  mat.userData.carRoadSdfUniforms = {
    uCarSdfMap: sdfTexNode,
    uCarSdfRange: uSdfRange,
    uCarSidewalkW: uSidewalkW
  };

  composeMaskNode(mat, Fn(() => {
    const sdfTex = sdfTexNode.sample(uv());
    const sdf = sdfTex.r.mul(2.0).sub(1.0).mul(uSdfRange);
    return sdf.lessThanEqual(0.0);
  })());

  composeColorNode(mat, (baseCol) => Fn(() => {
    const sdfTex = sdfTexNode.sample(uv());
    const sdf = sdfTex.r.mul(2.0).sub(1.0).mul(uSdfRange);
    const distFromEdge = sdf.negate();
    const swW = uSidewalkW;
    const curbLipStart = swW.sub(0.22);
    const aaDist = max(fwidth(distFromEdge), 0.012);

    const wxz = positionWorld.xz;
    const fw = fwidth(wxz.x).add(fwidth(wxz.y));
    const detailFade = clamp(float(1.0).sub(fw.mul(1.9)), 0.18, 1.0);
    const macroPatina = tslNoise2(wxz.mul(0.18));
    const cloud = tslNoise2(wxz.mul(0.65)).mul(0.6).add(tslNoise2(wxz.mul(2.1)).mul(0.4));
    const medG = tslNoise2(wxz.mul(9.5));
    const fineG = tslNoise2(wxz.mul(28.0));
    const microG = tslHash21Sin(floor(wxz.mul(58.0)));
    const grain = float(0.96)
      .add(macroPatina.sub(0.5).mul(0.16))
      .add(cloud.sub(0.5).mul(0.15))
      .add(medG.sub(0.5).mul(0.22).mul(clamp(float(0.45).add(detailFade.mul(0.55)), 0.0, 1.0)))
      .add(fineG.sub(0.5).mul(0.26).mul(detailFade))
      .add(microG.sub(0.5).mul(0.22).mul(detailFade));

    const sAng = sdfTex.g.mul(2.0).sub(1.0);
    const cAng = sdfTex.b.mul(2.0).sub(1.0);
    const dashPhase = atan(sAng, cAng).div(6.2831853).add(0.5);
    const slabPhase = fract(dashPhase.mul(4.0));
    const deriv = clamp(fwidth(sAng).add(fwidth(cAng)).mul(0.35), 0.015, 0.20);
    const slabDist = min(slabPhase, float(1.0).sub(slabPhase));
    const slabJoint = float(1.0).sub(smoothstep(float(0.045).sub(deriv), float(0.045).add(deriv), slabDist))
      .mul(clamp(float(1.0).sub(deriv.mul(3.0)), 0.0, 1.0));
    const slabTone = float(0.93).add(tslHash21Sin(floor(wxz.mul(1.5))).mul(0.13));

    const outerDrop = smoothstep(0.0, 0.14, distFromEdge);
    const inCurbLip = smoothstep(curbLipStart.sub(aaDist), curbLipStart.add(aaDist), distFromEdge);
    const sidewalkCol = mix(swCol, cbCol, inCurbLip)
      .mul(mix(1.0, grain, 0.78))
      .mul(slabTone)
      .mul(float(1.0).sub(slabJoint.mul(0.28)))
      .mul(mix(0.68, 1.0, outerDrop));

    const roadD = max(0.0, distFromEdge.sub(swW));
    const dTire = roadD.sub(1.25).div(0.52);
    const tireTrack = exp(dTire.mul(dTire).negate()).mul(0.14);
    const shoulderDust = exp(roadD.mul(-1.65)).mul(0.14);
    const asphaltTint = mix(vec3(0.95, 0.97, 1.02), vec3(1.06, 1.02, 0.94), clamp(macroPatina.add(shoulderDust), 0.0, 1.0));
    const asphaltBase = baseCol.mul(grain).mul(asphaltTint).mul(float(1.0).sub(tireTrack));

    const paintWear = float(0.84).add(medG.mul(0.16));
    const edgeLine = smoothstep(swW.add(0.14).sub(aaDist), swW.add(0.14).add(aaDist), distFromEdge)
      .mul(float(1.0).sub(smoothstep(swW.add(0.24).sub(aaDist), swW.add(0.24).add(aaDist), distFromEdge)));
    const dashOn = smoothstep(0.06, 0.10, dashPhase).mul(float(1.0).sub(smoothstep(0.52, 0.56, dashPhase)));
    const centerStripe = smoothstep(0.35, 0.65, sdfTex.a).mul(dashOn);
    const asphaltCol = mix(asphaltBase, mkCol.mul(paintWear), clamp(edgeLine.mul(0.84).add(centerStripe.mul(0.92)), 0.0, 1.0));

    const inAsphalt = smoothstep(swW.sub(aaDist), swW.add(aaDist), distFromEdge);
    const dGroove = distFromEdge.sub(swW).div(0.035);
    const curbGroove = exp(dGroove.mul(dGroove).negate()).mul(0.36);
    const dCast = max(0.0, distFromEdge.sub(swW)).div(0.12);
    const curbCast = exp(dCast.mul(dCast).negate()).mul(step(swW, distFromEdge)).mul(0.22);
    return mix(sidewalkCol, asphaltCol, inAsphalt).mul(float(1.0).sub(curbGroove).sub(curbCast));
  })());

  composeRoughnessNode(mat, (baseR) => Fn(() => {
    const rMacro = tslNoise2(positionWorld.xz.mul(0.28));
    const rFine = tslNoise2(positionWorld.xz.mul(9.0));
    const dayR = clamp(baseR.add(rMacro.sub(0.5).mul(0.26)).add(rFine.sub(0.5).mul(0.14)), 0.50, 0.98);
    const dampPatch = smoothstep(0.30, 0.72, rMacro);
    const nightR = clamp(dayR.mul(mix(0.78, 0.48, dampPatch)), 0.34, 0.86);
    return mix(dayR, nightR, ghibliWindTSL.uNight);
  })());
  return mat;
}

export function applyDistrictJunctionSDFMaterialTSL(material, sdfTexture, sdfRange = 3.5, sidewalkHex = 0xc3bdb0, curbHex = 0xb9bec4) {
  if (!material) return material;
  const mat = ensureNodeMaterial(material);
  const swCol = hexToLinearVec3(sidewalkHex, 0xc3bdb0);
  const cbCol = hexToLinearVec3(curbHex, 0xb9bec4);

  mat.transparent = true;
  mat.depthWrite = false;
  mat.polygonOffset = true;
  mat.polygonOffsetFactor = -4;
  mat.polygonOffsetUnits = -4;

  const sdfTexNode = texture(sdfTexture);
  const uSdfRange = uniform(sdfRange);
  mat.userData.districtJunctionSdfMap = sdfTexture;

  const isDirtWalk = sidewalkHex === 0xdec79b;
  composeMaskNode(mat, Fn(() => {
    const t = sdfTexNode.sample(uv());
    const dOuter = t.r.mul(2.0).sub(1.0).mul(uSdfRange);
    const edgeJitter = isDirtWalk
      ? tslNoise2(positionWorld.xz.mul(1.85)).sub(0.5).mul(0.32).add(tslNoise2(positionWorld.xz.mul(5.2)).sub(0.5).mul(0.14))
      : float(0.0);
    return dOuter.add(edgeJitter).lessThanEqual(0.0).and(t.b.greaterThanEqual(0.02));
  })());

  composeColorNode(mat, (baseCol) => Fn(() => {
    const t = sdfTexNode.sample(uv());
    const dAsph = t.g.mul(2.0).sub(1.0).mul(uSdfRange);

    const wp = positionWorld.xz.add(positionWorld.y.mul(0.37));
    const fw = fwidth(wp.x).add(fwidth(wp.y));
    const fade = clamp(float(1.0).sub(fw.mul(1.8)), 0.20, 1.0);
    const macroWear = tslNoise2(wp.mul(0.20));
    const cloud = tslNoise2(wp.mul(0.75)).mul(0.60).add(tslNoise2(wp.mul(2.1)).mul(0.40));
    const med = tslNoise2(wp.mul(8.5));
    const fine = tslNoise2(wp.mul(24.0));
    const micro = tslHash21Sin(floor(wp.mul(54.0)));
    const lum = dot(baseCol, vec3(0.299, 0.587, 0.114));
    const isDark = float(1.0).sub(smoothstep(0.18, 0.38, lum));
    const grain = float(0.97).add(
      macroWear.sub(0.5).mul(0.18)
        .add(cloud.sub(0.5).mul(0.17))
        .add(med.sub(0.5).mul(0.22).mul(clamp(float(0.45).add(fade.mul(0.55)), 0.0, 1.0)))
        .add(fine.sub(0.5).mul(0.26).mul(fade))
        .add(micro.sub(0.5).mul(float(0.20).add(isDark.mul(0.14))).mul(fade))
        .mul(0.75)
    );
    const tintShift = mix(vec3(0.95, 0.97, 1.02), vec3(1.05, 1.01, 0.93), macroWear);
    const asphaltCol = baseCol.mul(grain).mul(mix(vec3(1.0), tintShift, 0.50));

    const aa = max(fwidth(dAsph), 0.015);
    const inAsphalt = float(1.0).sub(smoothstep(aa.negate(), aa, dAsph));
    const inCurbLip = float(1.0).sub(smoothstep(float(0.18).sub(aa), float(0.18).add(aa), dAsph)).mul(float(1.0).sub(inAsphalt));
    const swGrained = swCol.mul(float(0.98).add(cloud.sub(0.5).mul(0.13)).add(fine.sub(0.5).mul(0.09).mul(fade)));
    const swMixed = mix(swGrained, cbCol, inCurbLip);
    const dSh = dAsph.div(0.045);
    const curbShadow = exp(dSh.mul(dSh).negate()).mul(0.16);
    return mix(swMixed, asphaltCol, inAsphalt).mul(float(1.0).sub(curbShadow));
  })());

  mat.opacityNode = Fn(() => {
    const t = sdfTexNode.sample(uv());
    return smoothstep(0.02, 0.45, t.b);
  })();

  composeRoughnessNodeCached(mat, 'paving:juncRough', (baseR) => Fn(() => {
    const rWear = tslNoise2(positionWorld.xz.mul(0.32));
    const rFine = tslNoise2(positionWorld.xz.mul(8.5));
    return clamp(baseR.add(rWear.sub(0.5).mul(0.22)).add(rFine.sub(0.5).mul(0.12)), 0.52, 0.98);
  })());

  return mat;
}

/**
 * Replaces `landingWalk.onBeforeCompile` in client-districts.js.
 */
export function applyLandingWalkBlendTSL(material, walkColor) {
  const mat = ensureNodeMaterial(material);
  const col = walkColor?.isColor ? walkColor : new T.Color(walkColor ?? 0xdca658);
  const key = `paving:landing:${col.getHexString()}`;
  composeColorNodeCached(mat, key, (baseCol) => {
    const uLandingColor = vec3(col.r, col.g, col.b);
    const landingMix = attribute('landingMix', 'float');
    return mix(baseCol, uLandingColor, landingMix);
  });
  return mat;
}
