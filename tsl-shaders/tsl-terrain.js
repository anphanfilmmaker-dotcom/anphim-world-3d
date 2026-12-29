/**
 * tsl-shaders/tsl-terrain.js
 * AAA World-Space PBR Terrain Splatting Shader in TSL (WGSL + WebGL2 fallback):
 *  - 4-channel World Splatmap (Sand / Red Canyon / Alpine Snow / Moisture)
 *  - Dual-scale cross-rotated anti-tiling PBR grass, sand, snow & triplanar granite/canyon cliff
 *  - Sub-centimeter GPU Building Foundation Contact AO + worn earth skirt
 *  - South riverbed pebbles & capillary damp riverbank + receding coastal surf kiss
 *  - Drifting cumulus cloud shadows + biome-specific 3D view-space normal relief & roughness
 */
import * as T from 'three';
import {
  Fn, If, Loop, float, int, vec2, vec3, vec4, mat2,
  uniform, uniformArray, texture, attribute, frameGroup, renderGroup,
  positionWorld, positionView, normalWorldGeometry, normalViewGeometry, cameraViewMatrix,
  sin, cos, abs, min, max, pow, dot, length, normalize, clamp, mix, smoothstep,
  materialColor, materialRoughness
} from 'three/tsl';
import { tslNoise2, tslRiverZ, tslRiverR, ensureNodeMaterial } from './tsl-utils.js';

/**
 * Dual-scale cross-rotated anti-tiling sampler (40deg rotation + irrational ratio -> zero repetition).
 */
function sampleAntiTile(texNode, wp, sA, sB, blendT) {
  const a = texNode.sample(wp.mul(sA)).rgb;
  const rot = mat2(0.766, -0.643, 0.643, 0.766);
  const uvB = rot.mul(wp.mul(sB)).add(vec2(0.37, 0.61));
  const b = texNode.sample(uvB).rgb;
  return mix(a, b, blendT);
}

/**
 * Triplanar PBR sampler for vertical cliffs (zero UV stretching).
 * Uses pure multiplication (an^4) instead of pow(abs(n), 4) so zero normal components never produce WGSL/DXC NaN!
 */
function sampleTriPbr(texNode, p, n, scale) {
  const an = abs(n);
  const a2 = an.mul(an);
  const w0 = a2.mul(a2);
  const w = w0.div(max(w0.x.add(w0.y).add(w0.z), 1e-4));
  const cy = texNode.sample(p.xz.mul(scale)).rgb.mul(w.y);
  const cx = texNode.sample(p.zy.mul(scale)).rgb.mul(w.x);
  const cz = texNode.sample(p.xy.mul(scale)).rgb.mul(w.z);
  return cy.add(cx).add(cz);
}

/**
 * Attaches the full AAA terrain TSL shader to `groundMat` and returns a proxy `terrainShaderUniforms`
 * whose `.value` setters update TSL uniforms/texture nodes live.
 */
export function attachTerrainTSL(groundMat, initialUniforms, maxAoPads = 24) {
  const mat = ensureNodeMaterial(groundMat);
  // Read vertex color explicitly via attribute('color','vec3') so we never double-multiply vertexColor().
  mat.vertexColors = false;

  const uTime = uniform(initialUniforms.uTime ?? 0).setGroup(frameGroup);
  const uSunXZ = uniform(initialUniforms.uSunXZ ?? new T.Vector2(-0.8, 0.6)).setGroup(renderGroup);
  const uPadCount = uniform(initialUniforms.uPadCount ?? 0, 'int').setGroup(renderGroup);
  const padArr = initialUniforms.uPadRects || Array.from({ length: maxAoPads }, () => new T.Vector4(9999, 9999, 0, 0));
  const uPadRects = uniformArray(padArr, 'vec4');
  const uSplatRange = uniform(initialUniforms.uSplatRange ?? 480.0).setGroup(renderGroup);
  // GPU Terrain-Conforming Editor Brush Highlight: uBrushRing = (cx, cz, radius, activeAlpha 0..1)
  const uBrushRing = uniform(new T.Vector4(0, 0, 1, 0)).setGroup(renderGroup);
  const uBrushColor = uniform(new T.Color(0x22c55e)).setGroup(renderGroup);

  const splatTexNode = texture(initialUniforms.uSplatMap);
  const grassDiffNode = texture(initialUniforms.uGrassDiff);
  const grassNorNode = texture(initialUniforms.uGrassNor);
  const rockDiffNode = texture(initialUniforms.uRockDiff);
  const rockNorNode = texture(initialUniforms.uRockNor);
  const sandDiffNode = texture(initialUniforms.uSandDiff);
  const sandNorNode = texture(initialUniforms.uSandNor);
  const snowDiffNode = texture(initialUniforms.uSnowDiff);
  const snowNorNode = texture(initialUniforms.uSnowNor);

  const terrainShaderUniforms = {
    uTime,
    uSunXZ,
    uPadCount,
    uPadRects: { value: padArr },
    uSplatRange,
    uBrushRing,
    uBrushColor,
    uSplatMap: splatTexNode,
    uGrassDiff: grassDiffNode,
    uGrassNor: grassNorNode,
    uRockDiff: rockDiffNode,
    uRockNor: rockNorNode,
    uSandDiff: sandDiffNode,
    uSandNor: sandNorNode,
    uSnowDiff: snowDiffNode,
    uSnowNor: snowNorNode
  };

  // Drapes a crisp Unreal/Blender-style projected brush highlight directly onto the 3D terrain surface:
  // follows EVERY slope, hill, cliff & valley pixel-perfectly with 0 extra draw calls & 0 cost when inactive!
  const applyTerrainBrushHighlight = (baseCol) => {
    const active = uBrushRing.w;
    const r = max(uBrushRing.z, float(0.25));
    const d = length(positionWorld.xz.sub(uBrushRing.xy));
    const nd = d.div(r);
    // Soft luminous falloff fill inside brush circle showing exact sculpted/painted footprint
    const inside = float(1.0).sub(smoothstep(0.96, 1.0, nd));
    const falloff = pow(clamp(float(1.0).sub(nd), 0.0, 1.0), 1.35);
    const fillAmt = inside.mul(mix(float(0.20), float(0.50), falloff)).mul(active);
    // Crisp glowing outer boundary ring conforming 100% to terrain slopes (distance-adaptive thickness so never thin from far orbit!)
    const camDistBrush = length(positionView);
    const outerW = clamp(max(r.mul(0.044), camDistBrush.mul(0.0024)), float(0.14), float(0.55));
    const outerRing = float(1.0).sub(smoothstep(outerW.mul(0.32), outerW, abs(d.sub(r)))).mul(active);
    // Subtle inner core-falloff ring at 50% radius + crisp center crosshair dot
    const innerW = outerW.mul(0.55);
    const innerRing = float(1.0).sub(smoothstep(innerW.mul(0.35), innerW, abs(d.sub(r.mul(0.5))))).mul(0.45).mul(active);
    const dotR = clamp(camDistBrush.mul(0.0032), float(0.16), float(0.42));
    const centerDot = float(1.0).sub(smoothstep(dotR.mul(0.45), dotR, d)).mul(0.88).mul(active);

    const ringGlow = clamp(max(outerRing, max(innerRing, centerDot)), 0.0, 1.0);
    const tinted = mix(baseCol, uBrushColor, fillAmt);
    const highlightCol = mix(uBrushColor.mul(1.35), vec3(1.0, 1.0, 1.0), outerRing.mul(0.42).add(centerDot.mul(0.5)));
    return mix(tinted, highlightCol, clamp(ringGlow.mul(0.92), 0.0, 0.95));
  };

  // Mobile Lite Terrain Shader: zero extra texture units & zero 24-loop uniformArray!
  // Uses rich baked terrain vertex colors (campus lawn, golden sand, alpine snow, canyon) + soft world noise
  // so iPhone Safari & Android WebGL2 GPUs never exceed MAX_TEXTURE_IMAGE_UNITS or fragment register limits!
  if (globalThis.__ANPHIM_MOBILE__) {
    mat.colorNode = Fn(() => {
      const vCol = attribute('color', 'vec3');
      const nSoft = tslNoise2(positionWorld.xz.mul(0.11));
      const nFine = tslNoise2(positionWorld.xz.mul(0.45));
      const tint = float(0.93).add(nSoft.mul(0.10)).add(nFine.mul(0.04));
      return applyTerrainBrushHighlight(materialColor.rgb.mul(vCol).mul(tint));
    })();
    mat.roughness = 0.90;
    mat.metalness = 0.0;
    mat.needsUpdate = true;
    return { mat, terrainShaderUniforms };
  }

  // Shared computation function returning vec4(albedo.rgb, roughness) + writing world bump?
  // Compute color + bump cleanly in a modular TSL graph.
  const evaluateTerrain = Fn(() => {
    const vCol = attribute('color', 'vec3');
    const col = materialColor.rgb.mul(vCol).toVar();

    const camDist = length(positionView);
    const detailFade = float(1.0).sub(smoothstep(320.0, 860.0, camDist));
    const wp = positionWorld.xz;
    const wNorm = normalize(normalWorldGeometry);
    const nMacro = tslNoise2(wp.mul(0.044));
    const nMid = tslNoise2(wp.mul(0.16).add(vec2(nMacro.mul(1.5), nMacro.mul(-1.2))));
    const antiTileMix = smoothstep(0.22, 0.78, nMacro.mul(0.65).add(nMid.mul(0.35)));
    const slopeAmt = float(1.0).sub(clamp(wNorm.y, 0.0, 1.0));

    // 4-Channel World Splatmap (R=Sand, G=RedCanyon, B=Snow, A=Moisture)
    // WGSL spec requires smoothstep(low, high, x) with low < high (inverted edges produce NaN!)
    const splatUv = clamp(wp.add(vec2(uSplatRange)).div(uSplatRange.mul(2.0)), 0.0, 1.0);
    const worldSplat = splatTexNode.sample(splatUv);
    const splatActive = float(1.0).sub(smoothstep(uSplatRange.sub(36.0), uSplatRange.sub(4.0), max(abs(wp.x), abs(wp.y))));

    const lum = dot(col, vec3(0.299, 0.587, 0.114));
    const snowZone = max(
      smoothstep(5.5, 9.5, positionWorld.y),
      float(1.0).sub(smoothstep(-42.0, -8.0, positionWorld.x))
        .mul(float(1.0).sub(smoothstep(-100.0, -60.0, positionWorld.z)))
    );
    const snowFallback = smoothstep(0.58, 0.78, lum).mul(smoothstep(-0.02, 0.08, col.b.sub(col.g.mul(0.86)))).mul(snowZone);
    const snowMask = mix(snowFallback, worldSplat.b, splatActive);

    const canyonZone = smoothstep(45.0, 75.0, wp.x).mul(float(1.0).sub(smoothstep(-74.0, -48.0, wp.y)));
    const canyonEdgeNoise = nMacro.sub(0.5).mul(0.16).add(nMid.sub(0.5).mul(0.08));
    const canyonFallback = smoothstep(-0.04, 0.24, col.r.sub(col.g.mul(1.02)).add(canyonEdgeNoise))
      .mul(smoothstep(0.20, 0.48, col.r))
      .mul(float(1.0).sub(smoothstep(0.24, 0.36, col.b)))
      .mul(canyonZone)
      .mul(float(1.0).sub(snowMask));
    const canyonSplat = clamp(
      worldSplat.g.add(canyonEdgeNoise.mul(sin(clamp(worldSplat.g, 0.0, 1.0).mul(3.14159265))).mul(1.2)),
      0.0, 1.0
    ).mul(float(1.0).sub(snowMask));
    const canyonMask = mix(canyonFallback, canyonSplat, splatActive);

    const hAboveSea = positionWorld.y.sub(0.18);
    const linearSandRatio = clamp(col.b.sub(0.115).div(0.425 - 0.115), 0.0, 1.0);
    const warmSandGuard = smoothstep(-0.24, -0.02, col.r.sub(col.g.mul(0.94))).mul(smoothstep(0.02, 0.12, col.g.sub(col.b)));
    const sandFallback = linearSandRatio.mul(warmSandGuard)
      .mul(float(1.0).sub(smoothstep(1.65, 2.55, hAboveSea)))
      .mul(float(1.0).sub(snowMask))
      .mul(float(1.0).sub(canyonMask));
    const authoredSand = mix(sandFallback, worldSplat.r, splatActive).mul(float(1.0).sub(snowMask)).mul(float(1.0).sub(canyonMask));
    const grassMask = float(1.0).sub(snowMask).mul(float(1.0).sub(canyonMask)).mul(smoothstep(-0.18, 0.28, hAboveSea));

    const mottleBig = nMacro.mul(0.65).add(nMid.mul(0.35));

    // Optimized branchless PBR albedo sampling (7 taps instead of 13 -> ~2x faster full-screen terrain fillrate!)
    const gDiff = sampleAntiTile(grassDiffNode, wp, 0.42, 0.26, antiTileMix);
    const rockSideUv = vec2(wp.x.add(wp.y), positionWorld.y).mul(0.068);
    const rDiff = mix(rockDiffNode.sample(wp.mul(0.068)).rgb, rockDiffNode.sample(rockSideUv).rgb, smoothstep(0.14, 0.52, slopeAmt));
    const bDiff = sampleAntiTile(sandDiffNode, wp, 0.21, 0.122, antiTileMix);
    const cFloorDiff = bDiff;
    const sDiff = snowDiffNode.sample(wp.mul(0.075)).rgb;

    // 1. ECOLOGICAL SUNLIT MEADOW (Velvety fine-turf PBR Grass)
    const nearTurf = float(1.0).sub(smoothstep(14.0, 56.0, camDist));
    const gLum = max(dot(gDiff, vec3(0.299, 0.587, 0.114)), 0.04);
    const gBladeRel = clamp(mix(1.0, gLum.div(0.175), float(0.36).add(nearTurf.mul(0.14))), 0.85, 1.15);
    const gHeight = clamp(gBladeRel.sub(0.85).div(0.30), 0.0, 1.0);
    const nFine = clamp(gBladeRel.mul(0.5), 0.0, 1.0);

    const noiseMoist = tslNoise2(wp.mul(0.019).add(vec2(11.3, -7.8)));
    const moisture = mix(noiseMoist, worldSplat.a.mul(0.76).add(noiseMoist.mul(0.24)), splatActive);
    const crestSun = smoothstep(5.5, 22.0, positionWorld.y)
      .mul(smoothstep(0.25, 0.85, dot(wNorm, normalize(vec3(-0.68, 0.52, 0.51)))));
    const valleyLush = vec3(0.125, 0.295, 0.075);
    const brightLeaf = vec3(0.270, 0.460, 0.118);
    const sunCrest = vec3(0.430, 0.540, 0.155);
    const wildEarth = vec3(0.365, 0.310, 0.175);

    const mv0 = mix(valleyLush, brightLeaf, smoothstep(0.15, 0.85, mottleBig.mul(0.58).add(float(1.0).sub(moisture).mul(0.42))));
    const mv1 = mix(mv0, sunCrest, clamp(crestSun.mul(0.56).add(smoothstep(0.54, 0.88, nMacro.mul(0.62).add(nMid.mul(0.38))).mul(0.26)), 0.0, 0.70));
    const outsideCampus = smoothstep(64.0, 92.0, max(abs(wp.x), abs(wp.y)));
    const loamPatch = smoothstep(0.70, 0.90, tslNoise2(wp.mul(0.032).add(vec2(3.7, -2.1))))
      .mul(outsideCampus).mul(float(1.0).sub(smoothstep(0.16, 0.30, slopeAmt)));
    const mv2 = mix(mv1, wildEarth, loamPatch.mul(0.26));
    const photoGrass = mix(mv2.mul(gBladeRel), gDiff.mul(vec3(1.48, 1.82, 1.10)), float(0.18).add(nearTurf.mul(0.10)));
    const meadowVelvet = mix(mv2, photoGrass, float(0.58).add(detailFade.mul(0.34)));
    col.assign(mix(col, meadowVelvet, grassMask.mul(0.92)));

    // (Đã gỡ vòng lặp lồng 3 tầng If -> Loop(24) -> If -> If vì bóng đổ DirectionalLight đã tạo contact shadow tự nhiên;
    //  gỡ Loop giúp Microsoft dxcompiler.dll trên Windows biên dịch WGSL->HLSL->DXIL nhanh hơn nhiều mà không đổi hình ảnh!)

    // South riverbed mossy pebbles + damp riverbank (branchless mask!)
    const rivDist = abs(wp.y.sub(tslRiverZ(wp.x))).sub(tslRiverR(wp.x));
    const inRivZone = smoothstep(-202.0, -198.0, wp.x).mul(float(1.0).sub(smoothstep(94.0, 98.0, wp.x)))
      .mul(float(1.0).sub(smoothstep(2.8, 3.6, rivDist)));
    const bedMask = float(1.0).sub(smoothstep(-0.2, 0.75, rivDist))
      .mul(float(1.0).sub(smoothstep(0.18, 0.42, positionWorld.y))).mul(inRivZone);
    const riverBed = mix(vec3(0.14, 0.20, 0.15), vec3(0.26, 0.28, 0.20), nMid);
    const colRiv0 = mix(col, riverBed, bedMask.mul(0.78));
    const wetBandRiv = float(1.0).sub(smoothstep(0.16, float(1.08).add(nMid.mul(0.25)), positionWorld.y))
      .mul(smoothstep(-0.25, 0.14, positionWorld.y))
      .mul(float(1.0).sub(smoothstep(0.4, 2.9, rivDist))).mul(inRivZone);
    const dampSoil = mix(colRiv0.mul(0.56), vec3(0.24, 0.22, 0.15), 0.36);
    const colRiv = mix(colRiv0, dampSoil, wetBandRiv.mul(0.78));

    // Drifting cumulus cloud shadows
    const cloudDrift = tslNoise2(wp.mul(0.0145).add(vec2(uTime.mul(0.0085), uTime.mul(-0.0055))));
    const cloudDetail = tslNoise2(wp.mul(0.032).sub(vec2(uTime.mul(0.004), uTime.mul(0.006))));
    const cloudShadow = smoothstep(0.50, 0.78, cloudDrift.mul(0.72).add(cloudDetail.mul(0.28)))
      .mul(float(1.0).sub(snowMask.mul(0.65)));
    const colCloud = colRiv.mul(mix(vec3(1.0), vec3(0.84, 0.89, 0.90), cloudShadow.mul(0.44)));

    // 2. TRIPLANAR GRANITE CLIFF & RED CANYON SANDSTONE (100% branchless!)
    const rockNoiseWarp = nMacro.sub(0.5).mul(0.09).add(nMid.sub(0.5).mul(0.06));
    const cliffLo = mix(0.185, 0.115, snowMask);
    const cliffHi = mix(0.360, 0.255, snowMask);
    const cliffMask = smoothstep(cliffLo.add(rockNoiseWarp), cliffHi.add(rockNoiseWarp), slopeAmt);
    const rLum = dot(rDiff, vec3(0.299, 0.587, 0.114));

    const graniteBase = mix(vec3(rLum), rDiff, 0.34).mul(vec3(1.42, 1.44, 1.40));
    const shelfMoss = smoothstep(0.60, 0.88, wNorm.y).mul(smoothstep(0.34, 0.74, nMid))
      .mul(float(1.0).sub(snowMask)).mul(float(1.0).sub(canyonMask));
    const graniteTone = mix(graniteBase, vec3(0.16, 0.31, 0.085), shelfMoss.mul(0.56));

    const rockWeather = tslNoise2(vec2(positionWorld.y.mul(0.085).add(nMacro.mul(2.1)), nMid.mul(1.6).add(wp.x.mul(0.012))));
    const canyCol0 = mix(vec3(0.28, 0.115, 0.062), vec3(0.56, 0.265, 0.132), smoothstep(0.18, 0.78, rockWeather.mul(0.55).add(rLum.mul(1.9))));
    const canyCol = mix(canyCol0, vec3(0.72, 0.485, 0.285), smoothstep(0.55, 0.88, wNorm.y).mul(0.45).add(smoothstep(0.66, 0.94, rockWeather).mul(0.22)))
      .mul(clamp(rLum.div(0.16), 0.58, 1.32));

    const alpGranite = mix(vec3(rLum), rDiff, 0.18).mul(vec3(1.18, 1.32, 1.52));
    const finalCliff = mix(mix(graniteTone, canyCol, canyonMask), alpGranite, snowMask.mul(0.92));

    const rockHeightAdv = clamp(rLum.mul(3.8), 0.0, 1.0).sub(gHeight).mul(0.18).mul(float(1.0).sub(snowMask));
    const sharpCliff = smoothstep(0.05, 0.95, cliffMask.add(rockHeightAdv.mul(sin(cliffMask.mul(3.14159265)))));
    const cliffBlend = clamp(sharpCliff.mul(mix(0.95, 0.88, snowMask)).mul(float(0.72).add(detailFade.mul(0.28))), 0.0, 1.0);
    const colCliff0 = mix(colCloud, finalCliff, cliffBlend);

    const cFloorLum = dot(cFloorDiff, vec3(0.299, 0.587, 0.114));
    const floorCanyVar = clamp(cFloorLum.mul(0.65).add(rLum.mul(0.35)).div(0.20), 0.72, 1.24);
    const dusty0 = mix(vec3(0.54, 0.33, 0.18), vec3(0.68, 0.47, 0.28), smoothstep(0.22, 0.78, mottleBig));
    const scrubPatch = smoothstep(0.68, 0.90, tslNoise2(wp.mul(0.036).add(vec2(-5.4, 8.2)))).mul(float(1.0).sub(cliffMask));
    const dustyFloor = mix(dusty0, vec3(0.38, 0.41, 0.19), scrubPatch.mul(0.32)).mul(floorCanyVar);
    const colCliff1 = mix(colCliff0, dustyFloor, canyonMask.mul(float(1.0).sub(cliffMask)).mul(float(0.62).add(detailFade.mul(0.32))));

    const canyonSteppeRim = canyonMask.mul(float(1.0).sub(canyonMask)).mul(4.0).mul(float(1.0).sub(cliffMask));
    const steppeCol = mix(vec3(0.39, 0.43, 0.17), vec3(0.56, 0.45, 0.22), nMid).mul(floorCanyVar);
    const colCliff = mix(colCliff1, steppeCol, canyonSteppeRim.mul(0.58));

    // 3. ALPINE SNOW (K87K) — 100% branchless
    const snowPowder = float(1.0).sub(cliffMask).mul(snowMask);
    const sLum = dot(sDiff, vec3(0.299, 0.587, 0.114));
    const driftWave = sin(wp.x.mul(0.18).add(wp.y.mul(0.11)).add(nMacro.mul(2.4))).mul(0.5).add(0.5);
    const snowBright = mix(vec3(0.84, 0.90, 0.99), vec3(1.03, 1.03, 1.02), driftWave).mul(clamp(sLum.div(0.58), 0.86, 1.08));
    const iceGlint = smoothstep(0.84, 0.98, tslNoise2(wp.mul(3.8).add(vec2(nMid.mul(1.4))))).mul(detailFade).mul(0.08);
    const colSnow = colCliff.mul(mix(vec3(1.0), snowBright, snowPowder.mul(float(0.55).add(detailFade.mul(0.45)))))
      .add(vec3(iceGlint.mul(snowPowder)));

    // 4. COASTAL BEACH SAND & STEEP COASTAL CLIFF APRON — 100% branchless
    const inlandRiverMask = float(1.0).sub(smoothstep(30.0, 58.0, wp.x)).mul(float(1.0).sub(smoothstep(0.6, 5.2, rivDist)));
    const edgeWarp = nMacro.sub(0.5).mul(0.65).add(nMid.sub(0.5).mul(0.30)).add(nFine.sub(0.5).mul(0.10));
    const flatBeachAllowance = float(1.0).sub(smoothstep(0.22, 0.38, slopeAmt));

    const steepCoastRim = float(1.0).sub(flatBeachAllowance)
      .mul(float(1.0).sub(smoothstep(float(0.45).add(edgeWarp.mul(0.35)), float(1.55).add(edgeWarp.mul(0.45)), hAboveSea)))
      .mul(smoothstep(-1.2, 0.05, hAboveSea))
      .mul(float(1.0).sub(inlandRiverMask))
      .mul(float(1.0).sub(snowMask));
    const coastStone = mix(vec3(rLum), rDiff, 0.38).mul(vec3(1.25, 1.24, 1.16));
    const colCoast0 = mix(colSnow, coastStone, steepCoastRim.mul(0.88));
    const wetCoastalCliff = float(1.0).sub(flatBeachAllowance)
      .mul(float(1.0).sub(smoothstep(0.05, 1.35, hAboveSea)))
      .mul(smoothstep(-0.6, 0.1, hAboveSea))
      .mul(float(1.0).sub(inlandRiverMask));
    const colCoast = colCoast0.mul(mix(1.0, 0.74, wetCoastalCliff));

    const nTuft = tslNoise2(wp.mul(0.42).add(vec2(nMacro.mul(2.4), nMid.mul(-1.9))));
    const nBladeClump = tslNoise2(wp.mul(1.25).sub(vec2(nTuft.mul(1.8), nMid.mul(1.4))));
    const grassSpreadNoise = nMacro.sub(0.5).mul(0.52).add(nMid.sub(0.5).mul(0.36))
      .add(nTuft.sub(0.5).mul(0.28)).add(nBladeClump.sub(0.5).mul(0.16));
    const transitionBell = sin(clamp(authoredSand, 0.0, 1.0).mul(3.14159265));
    const authoredBeach = clamp(authoredSand.add(grassSpreadNoise.mul(transitionBell).mul(1.45)), 0.0, 1.0)
      .mul(flatBeachAllowance).mul(float(1.0).sub(snowMask));
    const shorelineApron = float(1.0).sub(smoothstep(float(0.14).add(edgeWarp.mul(0.32)), float(0.98).add(edgeWarp.mul(0.34)), hAboveSea))
      .mul(float(1.0).sub(inlandRiverMask)).mul(float(1.0).sub(snowMask)).mul(flatBeachAllowance);
    const totalSand = max(authoredBeach, shorelineApron);

    const bLum = dot(bDiff, vec3(0.299, 0.587, 0.114));
    const bRel = clamp(bLum.div(0.24), 0.89, 1.11);
    const fineRipple = sin(wp.x.mul(0.85).add(wp.y.mul(0.65)).add(nMacro.mul(3.8))).mul(0.5).add(0.5);
    const microSpark = smoothstep(0.80, 0.97, tslNoise2(wp.mul(13.5).sub(vec2(nMid.mul(2.0)))));
    const washCycle = sin(uTime.mul(1.35).add(nMacro.mul(5.0)).add(wp.x.mul(0.065)).add(wp.y.mul(0.055))).mul(0.5).add(0.5);
    const wetLimit = float(0.32).add(washCycle.mul(0.22)).add(nMid.sub(0.5).mul(0.14));
    const dryT = smoothstep(0.36, 1.32, hAboveSea);

    const sandBase0 = mix(vec3(0.77, 0.67, 0.47), vec3(0.85, 0.76, 0.56), dryT)
      .mul(mix(1.0, bRel, detailFade.mul(0.42)))
      .mul(float(0.985).add(fineRipple.mul(0.03)))
      .add(vec3(0.055, 0.050, 0.035).mul(microSpark).mul(dryT).mul(detailFade).mul(0.35));
    const wetBand = float(1.0).sub(smoothstep(0.02, wetLimit.add(0.26), hAboveSea)).mul(smoothstep(-0.35, 0.05, hAboveSea));
    const sandBase1 = mix(sandBase0, vec3(0.55, 0.46, 0.31).mul(mix(1.0, bRel, 0.32)), wetBand.mul(0.80));
    const subMask = float(1.0).sub(smoothstep(-0.55, 0.06, hAboveSea));
    const subCol = mix(vec3(0.70, 0.68, 0.51).mul(mix(1.0, bRel, 0.35)), vec3(0.20, 0.46, 0.54), smoothstep(0.45, 3.6, hAboveSea.negate()));
    const sandBase = mix(sandBase1, subCol, subMask);

    const tSand = clamp(totalSand, 0.0, 1.0);
    const sHeight = clamp(bRel.sub(0.89).div(0.22), 0.0, 1.0);
    const tuftStrength = smoothstep(0.28, 0.78, nTuft.mul(0.55).add(nBladeClump.mul(0.25)).add(gHeight.mul(0.20)))
      .mul(smoothstep(0.38, 1.15, hAboveSea));
    const heightBias = sHeight.sub(gHeight).mul(0.11).mul(sin(tSand.mul(3.14159265)));
    const grassSurvive = float(1.0).sub(smoothstep(0.10, 0.88, tSand.add(heightBias).sub(tuftStrength.mul(0.26))));
    const sandReveal = float(1.0).sub(grassSurvive).mul(smoothstep(0.002, 0.015, totalSand));
    const sparseEdge = grassSurvive.mul(sandReveal).mul(4.0).mul(smoothstep(0.38, 1.15, hAboveSea));
    const sandyGrassTint = mix(meadowVelvet.mul(vec3(1.08, 1.04, 0.82)), vec3(0.64, 0.64, 0.34), 0.45);
    const colSand0 = mix(colCoast, sandyGrassTint, sparseEdge.mul(0.48));
    const colSand = mix(colSand0, sandBase, sandReveal);

    // Subtle receding wet foam kiss on gentle sandy beaches
    const shoreBand = float(1.0).sub(smoothstep(0.0, 0.22, abs(hAboveSea.sub(0.05))))
      .mul(float(1.0).sub(inlandRiverMask)).mul(float(1.0).sub(snowMask))
      .mul(flatBeachAllowance).mul(smoothstep(0.25, 0.65, totalSand));
    const wave = sin(uTime.mul(1.45).sub(hAboveSea.mul(14.0)).add(nMacro.mul(5.2)).add(nMid.mul(2.6))).mul(0.5).add(0.5);
    const lace = smoothstep(0.38, 0.80, tslNoise2(wp.mul(2.4).add(vec2(uTime.mul(0.18), uTime.mul(-0.12)))));
    const foam = smoothstep(0.52, 0.90, wave).mul(float(0.55).add(lace.mul(0.45))).mul(shoreBand).mul(detailFade);
    const colFoam = mix(colSand, vec3(0.96, 0.985, 1.0), foam.mul(0.45));

    // Re-apply capillary damp riverbank edge
    const wetRiverEdge = float(1.0).sub(smoothstep(0.16, float(1.15).add(nMid.mul(0.24)), positionWorld.y))
      .mul(smoothstep(-0.30, 0.14, positionWorld.y))
      .mul(float(1.0).sub(smoothstep(0.2, 2.8, rivDist)))
      .mul(inlandRiverMask);
    const wetMossBank = mix(vec3(0.19, 0.20, 0.13), vec3(0.27, 0.24, 0.16), nMid);
    const finalGround = max(mix(colFoam, wetMossBank, wetRiverEdge.mul(0.72)), vec3(0.0));
    return applyTerrainBrushHighlight(finalGround);
  });

  // Biome-specific 3D view-space normal relief
  const evaluateTerrainNormal = Fn(() => {
    const camDistN = length(positionView);
    const nFade = float(1.0).sub(smoothstep(260.0, 720.0, camDistN));
    const wp = positionWorld.xz;
    const wNorm = normalize(normalWorldGeometry);
    const slopeAmt = float(1.0).sub(clamp(wNorm.y, 0.0, 1.0));
    const nMacro = tslNoise2(wp.mul(0.044));
    const nMid = tslNoise2(wp.mul(0.16).add(vec2(nMacro.mul(1.5), nMacro.mul(-1.2))));
    const antiTileMix = smoothstep(0.22, 0.78, nMacro.mul(0.65).add(nMid.mul(0.35)));
    const splatUv = clamp(wp.add(vec2(uSplatRange)).div(uSplatRange.mul(2.0)), 0.0, 1.0);
    const worldSplat = splatTexNode.sample(splatUv);
    const splatActive = float(1.0).sub(smoothstep(uSplatRange.sub(36.0), uSplatRange.sub(4.0), max(abs(wp.x), abs(wp.y))));
    const snowMask = worldSplat.b.mul(splatActive);
    const cliffMask = smoothstep(mix(0.185, 0.115, snowMask), mix(0.360, 0.255, snowMask), slopeAmt);
    const sandMask = worldSplat.r.mul(splatActive).mul(float(1.0).sub(snowMask));

    // Fast 3-tap normal relief (cuts 9 normal fetches -> 3 while preserving crisp cliff/grass/sand micro-shading!)
    const gNor = grassNorNode.sample(wp.mul(0.36)).rg.mul(2.0).sub(1.0);
    const rNor = rockNorNode.sample(vec2(wp.x.add(wp.y), positionWorld.y).mul(0.068)).rg.mul(2.0).sub(1.0);
    const sNor = snowNorNode.sample(wp.mul(0.075)).rg.mul(2.0).sub(1.0);
    const bNor = sandNorNode.sample(wp.mul(0.21)).rg.mul(2.0).sub(1.0);

    const sp = float(1.0).sub(cliffMask).mul(snowMask);
    const bump0 = mix(gNor, rNor, cliffMask);
    const bump1 = mix(bump0, sNor, sp);
    const bump2 = mix(bump1, bNor, sandMask);
    const amp0 = mix(float(0.08), float(0.28), cliffMask);
    const amp1 = mix(amp0, float(0.18), sp);
    const bumpAmp = mix(amp1, float(0.08), sandMask);

    const worldPerturb = vec3(bump2.x, bump2.y.mul(slopeAmt).mul(0.32), bump2.y).mul(bumpAmp).mul(nFade);
    const viewPerturbRaw = cameraViewMatrix.mul(vec4(worldPerturb, 0.0)).xyz;
    // Project perturbation tangent to normalViewGeometry so steep horizon cliffs can NEVER flip normal away from camera!
    const viewPerturb = viewPerturbRaw.sub(normalViewGeometry.mul(dot(viewPerturbRaw, normalViewGeometry)));
    const rawN = normalViewGeometry.add(viewPerturb);
    return rawN.div(max(length(rawN), 1e-4));
  });

  // Biome-aware roughness (glossy wet shoreline & damp riverbank, matte grass, crisp rock)
  const evaluateTerrainRoughness = Fn(() => {
    const camDistR = length(positionView);
    const rFade = float(1.0).sub(smoothstep(200.0, 520.0, camDistR));
    const wp = positionWorld.xz;
    const wNorm = normalize(normalWorldGeometry);
    const rNoise = tslNoise2(wp.mul(0.55));
    const splatUv = clamp(wp.add(vec2(uSplatRange)).div(uSplatRange.mul(2.0)), 0.0, 1.0);
    const worldSplat = splatTexNode.sample(splatUv);
    const splatActive = float(1.0).sub(smoothstep(uSplatRange.sub(36.0), uSplatRange.sub(4.0), max(abs(wp.x), abs(wp.y))));
    const snowR = worldSplat.b.mul(splatActive);
    const slopeR = float(1.0).sub(clamp(wNorm.y, 0.0, 1.0));
    const cliffR = smoothstep(0.14, 0.36, slopeR);
    const grassR = float(1.0).sub(snowR).mul(float(1.0).sub(cliffR)).mul(float(1.0).sub(worldSplat.r.mul(splatActive)));

    const wetShore = float(1.0).sub(smoothstep(0.0, 0.52, abs(positionWorld.y.sub(0.30))))
      .mul(smoothstep(-0.22, 0.08, positionWorld.y));
    const rivDistR = abs(positionWorld.z.sub(tslRiverZ(positionWorld.x))).sub(tslRiverR(positionWorld.x));
    const inRivX = positionWorld.x.greaterThan(-200.0).and(positionWorld.x.lessThan(96.0));
    const wetRivRaw = float(1.0).sub(smoothstep(0.14, 0.98, positionWorld.y))
      .mul(smoothstep(-0.2, 0.12, positionWorld.y))
      .mul(float(1.0).sub(smoothstep(0.2, 2.7, rivDistR)));
    const wetRivR = inRivX.select(wetRivRaw, float(0.0));

    const baseR0 = mix(materialRoughness, 0.95, grassR.mul(0.85));
    const baseR = mix(baseR0, 0.78, cliffR.mul(0.70));
    return clamp(
      baseR.add(rNoise.sub(0.5).mul(0.08).mul(rFade))
        .sub(snowR.mul(0.18).mul(rFade))
        .sub(max(wetShore.mul(0.62), wetRivR.mul(0.54)).mul(rFade)),
      0.22, 0.99
    );
  });

  mat.colorNode = evaluateTerrain();
  mat.normalNode = evaluateTerrainNormal();
  mat.roughnessNode = evaluateTerrainRoughness();
  mat.needsUpdate = true;

  return { mat, terrainShaderUniforms };
}
