/**
 * tsl-shaders/tsl-water.js
 * Upgraded WebGPU + TSL Backdrop Water System for AN PHIM 3D Campus:
 *  1. createKoiPondWaterTSL: Authentic Japanese Koi Pond with real `viewportSharedTexture` +
 *     `viewportLinearDepth` depth refraction so submerged Koi fish & stones distort naturally
 *     beneath deep emerald-jade water, plus retaining-wall/bridge AO, sky/cloud/tree reflections, and glints!
 *  2. createOceanRiverWaterTSL: 3-tier cross-rotated ocean waves + downstream South River flow +
 *     true shallow depth refraction (`backdropNode`) + Voronoi caustics + Fresnel sky/cloud reflection +
 *     multi-ribbon coastal surf foam + animated diamond sun sparkles!
 *  3. createBoatWakeMaterialTSL: Speed-dependent Kelvin V-bow wake & stern propeller foam.
 */
import * as T from 'three';
import {
  Fn, If, float, vec2, vec3, vec4, mat2, uniform, texture, frameGroup, renderGroup,
  positionLocal, positionWorld, positionView, cameraPosition, uv,
  screenUV, viewportSharedTexture, viewportDepthTexture, linearDepth,
  sin, cos, atan, exp, pow, abs, min, max, dot, length, normalize, reflect,
  clamp, mix, smoothstep, step, materialRoughness, output
} from 'three/tsl';
import { tslNoise2, tslFbm4, tslRiverZ, tslRiverR, tslWaterCaustic } from './tsl-utils.js';

/**
 * 1. Koi Pond TSL Backdrop Water (replaces cozy-nature.js pondWaterMat.onBeforeCompile).
 * Uses real viewport depth + backdrop refraction so orange/white/gold Koi glow and shimmer underwater!
 */
export function createKoiPondWaterTSL(uTime) {
  const mat = new T.MeshStandardNodeMaterial({
    color: 0x0e3b32,
    emissive: 0x02120e,
    emissiveIntensity: 0.05,
    roughness: 0.04,
    metalness: 0.14,
    transparent: true,
    depthWrite: false
  });

  // Real-time backdrop refraction of underwater Koi fish & dark stone pond bed!
  const pondRefractAndShade = Fn(() => {
    const lp = positionLocal;
    const wp = positionWorld;
    const ang = atan(lp.z, lp.x);
    const pinch = float(1.0)
      .sub(cos(ang.mul(2.0).sub(0.30)).mul(0.14))
      .add(sin(ang.mul(3.0).add(0.4)).mul(0.09))
      .sub(cos(ang.mul(5.0)).mul(0.04));
    const edgeDist = length(vec2(lp.x.div(pinch.mul(13.8)), lp.z.div(pinch.mul(7.8))));

    const nSlow = tslNoise2(lp.xz.mul(0.48).add(vec2(uTime.mul(0.06), uTime.mul(-0.05))));
    const r1 = sin(lp.x.mul(1.9).add(uTime.mul(1.05)).add(nSlow.mul(3.8)));
    const r2 = cos(lp.z.mul(2.1).sub(uTime.mul(0.92)).add(lp.x.mul(0.7)).add(nSlow.mul(2.9)));
    const wave = r1.add(r2).mul(0.5);

    // True optical screen-space refraction of the underwater scene (Koi fish, stones, pond bed!)
    const refractOffset = vec2(
      r1.mul(0.0085).add(nSlow.sub(0.5).mul(0.006)),
      r2.mul(0.0085).sub(nSlow.sub(0.5).mul(0.005))
    );
    const refrUV = clamp(screenUV.add(refractOffset), vec2(0.002), vec2(0.998));
    const underwaterCol = viewportSharedTexture(refrUV).rgb;
    const bgDepth = linearDepth(viewportDepthTexture(refrUV));
    const waterDepthView = max(float(0.0), bgDepth.sub(linearDepth()));

    // Crystal-clear Japanese Koi pond palette: Beer-Lambert depth absorption (turquoise shallow -> deep emerald center)
    const deepJade = vec3(0.022, 0.145, 0.135);
    const midJade = vec3(0.055, 0.275, 0.235);
    const edgeJade = vec3(0.115, 0.365, 0.305);
    const waterBase0 = mix(deepJade, midJade, smoothstep(0.24, 0.80, edgeDist));
    const waterBase = mix(waterBase0, edgeJade, smoothstep(0.70, 0.94, edgeDist).mul(0.62));

    // Blend refracted Koi/bed crisply through Beer-Lambert absorption so Koi fish & pebbles glow through ripples!
    const opticalClarity = exp(waterDepthView.mul(-0.46)).clamp(0.32, 0.88);
    const absorbedUnder = mix(waterBase, underwaterCol.mul(vec3(0.78, 1.02, 0.94)), opticalClarity);

    // Vivid sunlit underwater caustics dancing on shallow edges & Koi backs
    const cWeb = smoothstep(0.46, 0.86, tslWaterCaustic(lp.xz.mul(0.68).add(vec2(uTime.mul(0.11), uTime.mul(-0.08))), uTime.mul(1.25)));
    const bankAO = float(1.0).sub(smoothstep(0.84, 0.995, edgeDist).mul(0.62));
    const brLx = lp.x.mul(0.9759).sub(lp.z.mul(0.2182));
    const brLz = lp.x.mul(0.2182).add(lp.z.mul(0.9759));
    const bridgeShadow = float(1.0).sub(smoothstep(0.95, 2.35, abs(brLx)))
      .mul(float(1.0).sub(smoothstep(6.2, 8.0, abs(brLz))));
    const underBridgeAO = float(1.0).sub(bridgeShadow.mul(0.65));

    // Mirror-glass sky/cloud/tree Fresnel reflections
    const vDirW = normalize(cameraPosition.sub(wp));
    const wNorm = normalize(vec3(r1.mul(0.028).add(nSlow.sub(0.5).mul(0.032)), 1.0, r2.mul(0.028)));
    const rDir = reflect(vDirW.negate(), wNorm);
    const fres = pow(max(0.0001, float(1.0).sub(clamp(dot(wNorm, vDirW), 0.0, 1.0))), 2.2);
    const cUV = rDir.xz.div(max(0.18, abs(rDir.y)).add(0.34)).mul(0.72).add(vec2(uTime.mul(0.006), wave.mul(0.018)));
    const cloudMask = smoothstep(0.49, 0.66, tslFbm4(cUV));
    const reflSky0 = mix(vec3(0.20, 0.52, 0.78), vec3(0.92, 0.96, 0.99), cloudMask.mul(0.86));
    const treeRefl = smoothstep(0.45, 0.92, edgeDist).mul(smoothstep(0.32, 0.68, tslFbm4(lp.xz.mul(0.26).add(vec2(wave.mul(0.10), 2.1)))));
    const reflSky = mix(reflSky0, vec3(0.08, 0.26, 0.15), treeRefl.mul(0.72)).mul(float(1.0).sub(bridgeShadow.mul(0.55)));

    const glint = pow(clamp(float(0.5).add(sin(lp.x.mul(2.6).sub(lp.z.mul(2.1)).add(uTime.mul(1.1)).add(nSlow.mul(4.5))).mul(0.5)), 0.0, 1.0), 10.0)
      .mul(float(1.0).sub(bridgeShadow))
      .mul(float(1.0).sub(smoothstep(0.86, 0.98, edgeDist)));

    const reflAmt = clamp(float(0.16).add(fres.mul(0.56)), 0.0, 0.68).mul(float(0.58).add(bankAO.mul(0.42)));
    const waterBody = absorbedUnder.mul(bankAO).mul(underBridgeAO)
      .add(vec3(0.32, 0.76, 0.66).mul(cWeb).mul(0.30).mul(float(1.0).sub(bridgeShadow)));

    const finalRgb = mix(waterBody, reflSky, reflAmt).add(vec3(0.78, 0.96, 0.92).mul(glint).mul(0.28));
    return vec4(finalRgb, float(0.95));
  });

  mat.outputNode = pondRefractAndShade();
  mat.needsUpdate = true;
  return mat;
}

/**
 * 2. Ocean & South River TSL Backdrop Water (replaces world-landscape.js seaMat.onBeforeCompile).
 * Adds true screen-space shallow refraction (`viewportSharedTexture`) in coves & riverbeds while preserving
 * 100% of the 3-tier cross-rotated ocean chop, Voronoi caustics, multi-ribbon surf foam, and sun sparkles!
 */
export function createOceanRiverWaterTSL(initialUniforms, depthMinVal = -12.0, depthMaxVal = 12.0) {
  const uTime = uniform(initialUniforms.uTime ?? 0).setGroup(frameGroup);
  const uNight = uniform(initialUniforms.uNight ?? 0).setGroup(renderGroup);
  const uSunDir = uniform(initialUniforms.uSunDir ?? new T.Vector3(-0.55, 0.72, 0.42).normalize()).setGroup(renderGroup);
  const uSkyTint = uniform(initialUniforms.uSkyTint ?? new T.Color(0x9bd8f5)).setGroup(renderGroup);
  const uDeepTint = uniform(initialUniforms.uDeepTint ?? new T.Color(0x105b9c)).setGroup(renderGroup);
  const uDepthBounds = uniform(initialUniforms.uDepthBounds ?? new T.Vector4(-350, -350, 1 / 700, 1 / 700)).setGroup(renderGroup);
  const depthTexNode = texture(initialUniforms.uDepthMap);
  const waveTexNode = texture(initialUniforms.uWaveTex);

  const waterUniforms = {
    uTime,
    uNight,
    uSunDir,
    uSkyTint,
    uDeepTint,
    uDepthBounds,
    uDepthMap: depthTexNode,
    uWaveTex: waveTexNode
  };

  const sampleWaterDepth = Fn(([wp]) => {
    const duv = wp.sub(uDepthBounds.xy).mul(uDepthBounds.zw);
    const inBounds = step(0.0, duv.x).mul(step(duv.x, 1.0)).mul(step(0.0, duv.y)).mul(step(duv.y, 1.0));
    const enc = depthTexNode.sample(clamp(duv, vec2(0.002), vec2(0.998))).r;
    const d = mix(depthMinVal, depthMaxVal, enc);
    const edgeFade = smoothstep(0.0, 0.04, min(min(duv.x, float(1.0).sub(duv.x)), min(duv.y, float(1.0).sub(duv.y)))).mul(inBounds);
    return mix(9.5, d, edgeFade);
  });

  const seaMat = new T.MeshStandardNodeMaterial({
    color: 0x2095d8,
    roughness: 0.11,
    metalness: 0.16,
    envMapIntensity: 1.15,
    transparent: true,
    opacity: 0.94,
    depthWrite: false
  });

  // Compute refracted shallow underwater backdrop (`viewportSharedTexture` distorted by wave ripples)
  const computeWater = Fn(() => {
    const wp = positionWorld.xz;
    const camDistW = length(positionView);
    const detailW = float(1.0).sub(smoothstep(220.0, 560.0, camDistW));
    const rz = tslRiverZ(wp.x);
    const rr = tslRiverR(wp.x);
    const bankFrac = clamp(abs(wp.y.sub(rz)).div(rr.add(0.55)), 0.0, 1.0);
    const riverMask = float(1.0).sub(smoothstep(28.0, 62.0, wp.x))
      .mul(smoothstep(-250.0, -210.0, wp.x))
      .mul(float(1.0).sub(smoothstep(rr.add(0.8), rr.add(4.8), abs(wp.y.sub(rz)))));

    const waterDepth = max(0.0, sampleWaterDepth(wp));
    const coastMask = float(1.0).sub(riverMask);
    const nearDetail = float(1.0).sub(smoothstep(75.0, 260.0, camDistW));
    const midDetail = float(1.0).sub(smoothstep(180.0, 620.0, camDistW));

    const rot1 = mat2(0.970, -0.242, 0.242, 0.970);
    const rot2 = mat2(0.656, 0.755, -0.755, 0.656);
    const rot3 = mat2(0.292, -0.956, 0.956, 0.292);
    const uvW1 = rot1.mul(wp.div(26.0)).add(vec2(uTime.mul(0.032), uTime.mul(-0.021)));
    const uvW2 = rot2.mul(wp.div(11.5)).add(vec2(uTime.mul(-0.048), uTime.mul(0.039)));
    const uvW3 = rot3.mul(wp.div(4.2)).add(vec2(uTime.mul(0.088), uTime.mul(0.064)));
    const wMacro = waveTexNode.sample(uvW1);
    const wMid = waveTexNode.sample(uvW2);
    const wFine = waveTexNode.sample(uvW3);

    const curTone = tslNoise2(wp.mul(0.0085).add(vec2(uTime.mul(0.004), uTime.mul(-0.003))));

    // Transpose-rotate wave normal derivatives back to world XZ
    const m1 = wMacro.rg.mul(2.0).sub(1.0);
    const m2 = wMid.rg.mul(2.0).sub(1.0);
    const m3 = wFine.rg.mul(2.0).sub(1.0);
    const n1 = vec2(m1.x.mul(0.970).add(m1.y.mul(0.242)), m1.x.mul(-0.242).add(m1.y.mul(0.970)));
    const n2 = vec2(m2.x.mul(0.656).sub(m2.y.mul(0.755)), m2.x.mul(0.755).add(m2.y.mul(0.656)));
    const n3 = vec2(m3.x.mul(0.292).add(m3.y.mul(0.956)), m3.x.mul(-0.956).add(m3.y.mul(0.292)));

    const oceanSlope = n1.mul(float(0.20).add(midDetail.mul(0.26)))
      .add(n2.mul(float(0.22).add(midDetail.mul(0.22))))
      .add(n3.mul(nearDetail.mul(0.34)));
    const fineSlope = n2.mul(0.55).add(n3.mul(float(0.35).add(nearDetail.mul(0.65)).mul(0.75)));
    const waveHeight = wMacro.b.mul(0.45).add(wMid.b.mul(0.37)).add(wFine.b.mul(nearDetail.mul(0.18)));

    const flowA = tslNoise2(wp.mul(vec2(0.48, 0.92)).sub(vec2(uTime.mul(0.65), 0.0)));
    const flowB = tslNoise2(wp.mul(vec2(1.18, 1.75)).sub(vec2(uTime.mul(1.05), uTime.mul(-0.14))));
    const flowWave = flowA.mul(0.62).add(flowB.mul(0.38));

    const causticUV = mix(
      wp.mul(0.24).add(vec2(uTime.mul(0.06), uTime.mul(-0.045))).add(wMid.rg.sub(0.5).mul(0.55)),
      wp.mul(vec2(0.32, 0.38)).sub(vec2(uTime.mul(0.24), 0.0)),
      riverMask
    );
    const cCell = tslWaterCaustic(causticUV, uTime.mul(float(1.05).add(riverMask.mul(0.35))));
    const shallowCaustic = float(1.0).sub(smoothstep(0.55, 3.4, waterDepth));
    const causticWeb = smoothstep(0.48, 0.86, cCell).mul(detailW).mul(mix(shallowCaustic, 1.0, riverMask));

    const viewDirW = normalize(cameraPosition.sub(positionWorld));
    const waveN = normalize(vec3(
      mix(oceanSlope.x.mul(0.54), flowA.sub(0.5).mul(0.18).add(flowB.sub(0.5).mul(0.14)), riverMask),
      1.0,
      mix(oceanSlope.y.mul(0.54), flowB.sub(0.5).mul(0.20).sub(flowA.sub(0.5).mul(0.10)), riverMask)
    ));
    const sparkWaveN = normalize(vec3(fineSlope.x.mul(0.68), 1.0, fineSlope.y.mul(0.68)));
    const reflDir = reflect(viewDirW.negate(), waveN);
    const fres = pow(max(0.0001, float(1.0).sub(clamp(dot(waveN, viewDirW), 0.0, 1.0))), 2.65);

    const cloudUV = reflDir.xz.div(max(0.38, abs(reflDir.y)).add(0.45)).mul(0.38).add(vec2(uTime.mul(0.004), curTone.mul(0.04)));
    const cloudSoft = smoothstep(0.44, 0.84, tslNoise2(cloudUV).mul(0.65).add(tslNoise2(cloudUV.mul(2.1).add(4.3)).mul(0.35)))
      .mul(float(1.0).sub(uNight.mul(0.72)));
    const azureRefl = mix(vec3(0.20, 0.64, 0.94), vec3(0.07, 0.15, 0.30), uNight);
    const cloudReflCol = mix(vec3(0.90, 0.96, 1.0), vec3(0.24, 0.30, 0.44), uNight);
    const skyReflCol = mix(azureRefl, cloudReflCol, cloudSoft.mul(mix(0.20, 0.58, riverMask)));

    // Tropical coastal-to-sapphire ocean depth gradient
    const mintShallow = mix(vec3(0.18, 0.82, 0.78), vec3(0.05, 0.17, 0.25), uNight);
    const turqLagoon = mix(vec3(0.04, 0.64, 0.74), vec3(0.035, 0.13, 0.24), uNight);
    const azureBay = mix(vec3(0.04, 0.42, 0.74), vec3(0.025, 0.10, 0.22), uNight);
    const deepA = mix(vec3(0.028, 0.255, 0.57), vec3(0.018, 0.06, 0.15), uNight);
    const deepB = mix(vec3(0.042, 0.325, 0.64), vec3(0.025, 0.08, 0.18), uNight);
    const deepOcean = mix(deepA, deepB, smoothstep(0.18, 0.82, curTone));

    const oceanCol0 = mix(mintShallow, turqLagoon, smoothstep(0.08, 1.05, waterDepth));
    const oceanCol1 = mix(oceanCol0, azureBay, smoothstep(0.90, 2.85, waterDepth));
    const oceanCol2 = mix(oceanCol1, deepOcean, smoothstep(2.55, 5.80, waterDepth));

    const slopeDiff = dot(waveN.xz, uSunDir.xz);
    const chopStrength = mix(0.46, 0.92, midDetail);
    const waveShade = mix(0.80, 1.22, clamp(float(0.5).add(slopeDiff.mul(1.40)).add(waveHeight.sub(0.5).mul(0.44)), 0.0, 1.0));
    const sss = smoothstep(0.48, 0.88, waveHeight).mul(smoothstep(-0.12, 0.52, slopeDiff.add(0.22))).mul(float(1.0).sub(uNight.mul(0.85)));
    const oceanCol = oceanCol2.mul(mix(1.0, waveShade, chopStrength)).add(vec3(0.04, 0.19, 0.21).mul(sss).mul(float(0.28).add(nearDetail.mul(0.72))));

    const riverDeep = mix(vec3(0.06, 0.25, 0.23), vec3(0.03, 0.09, 0.14), uNight);
    const riverMid = mix(vec3(0.12, 0.36, 0.31), vec3(0.05, 0.13, 0.19), uNight);
    const riverShallow = mix(vec3(0.20, 0.42, 0.34), vec3(0.07, 0.16, 0.21), uNight);
    const riverCol0 = mix(riverDeep, riverMid, smoothstep(0.22, 0.72, bankFrac));
    const riverCol = mix(riverCol0, riverShallow, smoothstep(0.68, 0.96, bankFrac).mul(0.75))
      .mul(float(1.0).sub(smoothstep(0.70, 0.99, bankFrac).mul(0.42)));
    const riverRefl = mix(skyReflCol, vec3(0.08, 0.22, 0.14).mul(float(1.0).sub(uNight.mul(0.65))), smoothstep(0.48, 0.94, bankFrac).mul(0.58));

    // Real TSL Backdrop Refraction in shallow coves & riverbeds (sees refracted sand/pebbles/Koi!)
    const refrStrength = mix(0.008, 0.004, riverMask).mul(float(1.0).sub(smoothstep(0.4, 3.8, waterDepth))).mul(detailW);
    const refrUV = clamp(screenUV.add(waveN.xz.mul(refrStrength)), vec2(0.002), vec2(0.998));
    const refrBg = viewportSharedTexture(refrUV).rgb;
    const shallowClarity = exp(waterDepth.mul(-0.72)).mul(smoothstep(0.02, 0.24, waterDepth)).mul(0.65).mul(detailW);

    const baseWaterRaw = mix(oceanCol, riverCol, riverMask);
    const baseWater = mix(baseWaterRaw, refrBg.mul(mix(vec3(0.78, 0.96, 0.92), vec3(0.72, 0.88, 0.80), riverMask)), shallowClarity);
    const activeRefl = mix(skyReflCol, riverRefl, riverMask);
    const oceanReflW = clamp(float(0.05).add(fres.mul(0.62)).mul(mix(0.32, 1.0, smoothstep(0.15, 2.0, waterDepth))), 0.0, 0.68);
    const reflWeight = mix(oceanReflW, clamp(float(0.14).add(fres.mul(0.44)), 0.0, 0.58), riverMask);

    const col = mix(baseWater, activeRefl, reflWeight).toVar();
    col.addAssign(mix(vec3(0.38, 0.74, 0.70), vec3(0.08, 0.14, 0.24), uNight).mul(causticWeb).mul(mix(0.45, float(0.32).mul(float(0.45).add(bankFrac.mul(0.55))), riverMask)));

    // Sunlit glitter path
    const halfOcean = normalize(uSunDir.add(viewDirW));
    const ndhFine = max(dot(sparkWaveN, halfOcean), 0.0);
    const ndhMain = max(dot(waveN, halfOcean), 0.0);
    const glitterBroad = pow(ndhMain, 22.0).mul(float(0.14).add(nearDetail.mul(0.18)));
    const glitterCrisp = pow(ndhFine, 96.0).mul(float(0.55).add(nearDetail.mul(0.65))).mul(smoothstep(0.38, 0.78, wFine.b.mul(0.55).add(wMid.b.mul(0.45))));
    col.addAssign(vec3(0.96, 0.985, 1.0).mul(glitterBroad.add(glitterCrisp)).mul(coastMask).mul(float(1.0).sub(uNight.mul(0.88))).mul(smoothstep(0.10, 0.65, waterDepth)));

    // Multi-ribbon frothy coastal surf foam
    const surfZone = float(1.0).sub(smoothstep(0.22, 2.35, waterDepth)).mul(smoothstep(0.0, 0.04, waterDepth)).mul(coastMask);
    const shoreFoamAlpha = float(0.0).toVar();
    If(surfZone.greaterThan(0.005), () => {
      const nWarp = wMacro.b.sub(0.5).mul(1.6).add(wMid.b.sub(0.5).mul(0.75));
      const surfPhase1 = sin(waterDepth.mul(5.2).sub(uTime.mul(1.85)).add(nWarp.mul(2.5)));
      const surfPhase2 = sin(waterDepth.mul(7.8).sub(uTime.mul(1.35)).add(nWarp.mul(2.0)).add(2.2));
      const lacyWeb = tslNoise2(wp.mul(1.65).add(vec2(uTime.mul(0.16), uTime.mul(-0.12)))).mul(0.58).add(wFine.b.mul(0.42));
      const shoreWash = float(1.0).sub(smoothstep(0.08, 0.58, waterDepth)).mul(smoothstep(0.18, 0.66, lacyWeb.add(surfPhase1.mul(0.25).add(0.30))));
      const outerSurf = smoothstep(0.46, 0.88, surfPhase1).mul(smoothstep(0.24, 0.64, lacyWeb))
        .mul(float(1.0).sub(smoothstep(0.65, 2.05, waterDepth))).mul(smoothstep(0.16, 0.45, waterDepth));
      const foamTrails = smoothstep(0.58, 0.92, surfPhase2).mul(smoothstep(0.44, 0.78, lacyWeb))
        .mul(float(1.0).sub(smoothstep(0.35, 1.85, waterDepth))).mul(0.52);
      const totalFoam = clamp(shoreWash.mul(0.96).add(outerSurf.mul(0.88)).add(foamTrails).mul(surfZone), 0.0, 1.0);
      const foamCol = mix(vec3(0.96, 0.99, 1.0), vec3(0.30, 0.38, 0.48), uNight);
      col.assign(mix(col, foamCol, totalFoam.mul(0.92)));
      shoreFoamAlpha.assign(totalFoam);
    });

    // Inland river bank meniscus
    const bankFoam = smoothstep(0.87, 0.98, bankFrac).mul(smoothstep(0.55, 0.86, flowWave))
      .mul(riverMask).mul(float(1.0).sub(smoothstep(26.0, 50.0, wp.x))).mul(float(1.0).sub(uNight.mul(0.65)));
    col.assign(mix(col, vec3(0.88, 0.95, 0.92), bankFoam.mul(0.28)));

    const shoreFeather = smoothstep(0.0, 0.26, waterDepth);
    const oceanAlpha0 = mix(0.0, mix(0.48, 0.96, smoothstep(0.14, 3.6, waterDepth)), shoreFeather);
    const oceanAlpha = max(oceanAlpha0, shoreFoamAlpha.mul(0.86).mul(smoothstep(0.0, 0.06, waterDepth)));
    const riverAlpha = mix(0.88, 0.48, smoothstep(0.58, 0.98, bankFrac));
    const finalAlpha = mix(oceanAlpha, riverAlpha, riverMask);

    // Pinprick animated sun specular sparkles
    const glintFade = float(1.0).sub(smoothstep(130.0, 380.0, camDistW)).mul(float(1.0).sub(uNight.mul(0.88)));
    If(glintFade.greaterThan(0.01), () => {
      const f1 = tslNoise2(wp.mul(vec2(5.2, 6.8)).sub(vec2(uTime.mul(1.9), uTime.mul(0.25))));
      const f2 = tslNoise2(wp.mul(vec2(9.4, 11.2)).sub(vec2(uTime.mul(2.6), uTime.mul(-0.38))));
      const f3 = tslNoise2(wp.mul(vec2(2.8, 3.6)).sub(vec2(uTime.mul(1.1), 0.18)));
      const sparkN = normalize(vec3(f1.sub(0.5).mul(0.65).add(f2.sub(0.5).mul(0.55)), 1.0, f2.sub(0.5).mul(0.65).sub(f1.sub(0.5).mul(0.45))));
      const ndh = max(dot(sparkN, halfOcean), 0.0);
      const pinprick = smoothstep(0.79, 0.96, f1.mul(f2).mul(1.38).add(f3.mul(0.14)));
      const diamond = pow(ndh, 52.0).mul(smoothstep(0.60, 0.92, f1.mul(0.55).add(f2.mul(0.45))));
      const riverSpark = pinprick.mul(1.15).add(diamond.mul(0.85)).mul(riverMask);
      const oceanSpark = pow(ndh, 54.0).mul(smoothstep(0.62, 0.94, f1.mul(0.58).add(f2.mul(0.42)))).mul(0.78).mul(coastMask);
      col.addAssign(vec3(1.0, 0.97, 0.88).mul(riverSpark.add(oceanSpark)).mul(glintFade).mul(smoothstep(0.08, 0.38, finalAlpha)));
    });

    return vec4(col, finalAlpha);
  });

  const waterOut = computeWater();
  seaMat.colorNode = waterOut.rgb;
  seaMat.opacityNode = waterOut.a;
  seaMat.roughnessNode = Fn(() => {
    const wpR = positionWorld.xz;
    const rRip = sin(wpR.x.mul(0.27).sub(wpR.y.mul(0.21)).add(uTime.mul(1.35))).mul(0.5).add(0.5);
    return clamp(materialRoughness.add(rRip.sub(0.5).mul(0.12)), 0.05, 0.30);
  })();
  seaMat.needsUpdate = true;

  return { seaMat, waterUniforms };
}

/**
 * 3. Speed-dependent Kelvin V-bow wake & stern propeller foam (replaces district-landmarks.js matWake).
 */
export function createBoatWakeMaterialTSL(hullLen, wakeLen, hullBeam, wakeW) {
  const uTime = uniform(0.0);
  const uSpeed = uniform(0.5);
  const uHullFrac = uniform(hullLen / wakeLen);
  const uBeamFrac = uniform((hullBeam * 0.5) / (wakeW * 0.5));

  const mat = new T.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2
  });

  const evalWake = Fn(() => {
    const vUv = uv();
    const s = clamp(uSpeed, 0.0, 1.0);
    const distBack = float(1.0).sub(vUv.x);
    const lat = abs(vUv.y.sub(0.5)).mul(2.0);

    const activeLen = mix(0.26, 0.96, s);
    const fadeBack = float(1.0).sub(smoothstep(activeLen.mul(0.14), activeLen, distBack)).mul(smoothstep(0.0, 0.035, distBack));

    const armPos = uBeamFrac.mul(0.42).add(distBack.mul(mix(0.55, 0.92, s)));
    const armWidth = mix(0.055, 0.115, distBack);
    const dArm = abs(lat.sub(armPos)).div(armWidth);
    const vWave = exp(dArm.mul(dArm).negate());

    const ripple = float(0.62).add(sin(distBack.mul(42.0).sub(uTime.mul(float(2.5).add(s.mul(6.5)))).sub(lat.mul(12.0))).mul(0.38));
    const n1 = tslNoise2(vec2(distBack.mul(16.0).sub(uTime.mul(float(0.9).add(s.mul(2.8)))), vUv.y.mul(14.0)));
    const n2 = tslNoise2(vec2(distBack.mul(34.0).sub(uTime.mul(float(1.5).add(s.mul(4.2)))), vUv.y.mul(28.0)));
    const foamTex = smoothstep(0.24, 0.82, n1.mul(0.62).add(n2.mul(0.38)));
    const kelvin = vWave.mul(ripple).mul(float(0.55).add(foamTex.mul(0.45))).mul(fadeBack).mul(float(0.18).add(s.mul(0.82)));

    const sternStart = uHullFrac.mul(0.82);
    const behindStern = max(0.0, distBack.sub(sternStart));
    const sternMask = smoothstep(sternStart.sub(0.04), sternStart.add(0.05), distBack);
    const trailHalfW = uBeamFrac.mul(float(0.48).add(behindStern.mul(mix(0.55, 1.15, s))));
    const centerBand = float(1.0).sub(smoothstep(trailHalfW.mul(0.18), trailHalfW, lat));
    const sternFade = float(1.0).sub(smoothstep(sternStart.add(0.03), max(activeLen, sternStart.add(0.05)), distBack));
    const propFoam = centerBand.mul(sternMask).mul(sternFade).mul(float(0.45).add(foamTex.mul(0.55))).mul(smoothstep(0.05, 0.85, s)).mul(0.88);

    const hullU = distBack.sub(uHullFrac.mul(0.5)).div(max(0.05, uHullFrac.mul(0.52)));
    const hullV = lat.div(max(0.05, uBeamFrac.mul(1.18)));
    const hullR = length(vec2(hullU, hullV));
    const dRing = hullR.sub(0.96).div(0.16);
    const ring = exp(dRing.mul(dRing).negate()).mul(float(0.28).add(n2.mul(0.32))).mul(float(0.35).add(s.mul(0.65)));

    const alpha = clamp(kelvin.mul(0.85).add(propFoam).add(ring), 0.0, 0.86);
    const col = mix(vec3(0.76, 0.92, 0.98), vec3(0.98, 0.995, 1.0), clamp(alpha.mul(1.25), 0.0, 1.0));
    return vec4(col, alpha);
  });

  const out = evalWake();
  mat.colorNode = out.rgb;
  mat.opacityNode = out.a;
  mat.maskNode = out.a.greaterThanEqual(0.015);
  // Expose legacy `.uniforms` shape so district-landmarks.js tick updates work verbatim!
  mat.uniforms = { uTime, uSpeed, uHullFrac, uBeamFrac };
  return mat;
}
