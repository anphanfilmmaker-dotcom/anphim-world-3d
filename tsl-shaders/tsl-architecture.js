/**
 * tsl-shaders/tsl-architecture.js
 * Unified TSL shaders for AN PHIM Campus architecture:
 *  - applyArchSurfaceTSL (plaster, stone, wood, terracotta, roof, glass with live sky reflection + night interior glow)
 *  - applyPaintedWashTSL (hand-painted warm/cool sunlight & brush strokes)
 *  - createPaletteAdapterTSL (replaces materials.js GLSL palette remapper)
 *  - applyFloorHolesTSL (replaces building-section.js makeHoled stair/void cutout shader)
 */
import * as T from 'three';
import {
  Fn, If, Loop, float, int, vec2, vec3, vec4, uniform, uniformArray, texture,
  positionWorld, positionView, normalWorld, cameraPosition, frontFacing,
  fwidth, floor, fract, mod, sin, atan, acos, pow, dot, length, normalize,
  reflect, abs, min, max, clamp, mix, smoothstep, step, select,
  materialColor, materialRoughness, materialMetalness, materialEmissive, output
} from 'three/tsl';
import {
  tslHash21, tslNoise2, tslFbm3, tslNoise3, tslTriUV,
  ensureNodeMaterial, composeColorNode, composeRoughnessNode, composeMaskNode
} from './tsl-utils.js';

// Shared fallback texture for architectural glass sky reflection before panorama loads
const _fallbackGlassSky = new T.DataTexture(new Uint8Array([140, 200, 245, 255]), 1, 1, T.RGBAFormat);
_fallbackGlassSky.colorSpace = T.NoColorSpace;
_fallbackGlassSky.generateMipmaps = false;
_fallbackGlassSky.minFilter = T.LinearFilter;
_fallbackGlassSky.magFilter = T.LinearFilter;
_fallbackGlassSky.needsUpdate = true;

const _glassSkyTexNode = texture(_fallbackGlassSky);
const _uGlassSkyLoaded = uniform(0.0);
const _uGlassSunStrength = uniform(0.28);
const _uGlassSunDir = uniform(new T.Vector3(-0.476, 0.774, 0.417));

/**
 * Shared uniforms for architectural glass reflections, wired to skyDomeUniforms in main.js.
 */
export const archGlassUniformsTSL = (globalThis.__anphimArchGlassUniformsTSL ||= {
  uGlassSky: {
    get value() { return _glassSkyTexNode.value; },
    set value(tex) { if (tex) _glassSkyTexNode.value = tex; }
  },
  uGlassSkyLoaded: _uGlassSkyLoaded,
  uGlassSunStrength: _uGlassSunStrength,
  uGlassSunDir: _uGlassSunDir
});

/**
 * Night window glow uniform shared with day-night.js & materials.js.
 */
export const nightWindowGlowTSL = uniform(new T.Color(0, 0, 0));

/**
 * Replaces `applyArchSurface(material, kind)` in architecture.js using pure TSL nodes.
 * Kinds: 'plaster' | 'stone' | 'wood' | 'terracotta' | 'roof' | 'glass'
 */
export function applyArchSurfaceTSL(material, kind = 'plaster') {
  if (!material || material.userData?.archSurfaceApplied === kind) return material;
  const mat = ensureNodeMaterial(material);
  mat.userData = { ...(mat.userData || {}), archSurfaceApplied: kind };

  if (kind === 'glass') {
    mat.roughness = Math.min(mat.roughness ?? 0.24, 0.14);
    mat.metalness = Math.max(mat.metalness ?? 0.12, 0.22);
  }

  if (kind === 'plaster') {
    composeColorNode(mat, (baseCol) => Fn(() => {
      const camD = length(positionView);
      const fade = float(1.0).sub(smoothstep(55.0, 175.0, camD));
      const u = tslTriUV(positionWorld, normalWorld);
      const fw = fwidth(u.x).add(fwidth(u.y));
      const aaFade = clamp(float(1.0).sub(fw.mul(1.4)), 0.0, 1.0).mul(fade);

      const isWall = float(1.0).sub(step(0.72, abs(normalWorld.y)));
      const pRow = floor(u.y.div(0.85));
      const pCell = vec2(u.x.div(1.65).add(mod(pRow, 2.0).mul(0.5)), u.y.div(0.85));
      const pId = floor(pCell);
      const pF = fract(pCell);
      const jX = smoothstep(0.0, 0.018, pF.x).mul(smoothstep(0.0, 0.018, float(1.0).sub(pF.x)));
      const jY = smoothstep(0.0, 0.032, pF.y).mul(smoothstep(0.0, 0.032, float(1.0).sub(pF.y)));
      const joint = isWall.mul(float(1.0).sub(jX.mul(jY))).mul(0.16).mul(aaFade);
      const panelTone = isWall.mul(tslHash21(pId).sub(0.5)).mul(0.11).mul(fade);

      const broad = tslFbm3(u.mul(0.38)).sub(0.5);
      const fine = tslNoise2(u.mul(6.5)).sub(0.5);
      const micro = tslNoise2(u.mul(22.0)).sub(0.5);
      const groundAO = mix(0.86, 1.0, smoothstep(0.0, 1.8, positionWorld.y));
      const modAmt = broad.mul(0.18).add(fine.mul(0.12)).add(micro.mul(0.07)).add(panelTone).sub(joint).mul(fade);
      const tint = mix(vec3(0.97, 0.98, 1.02), vec3(1.04, 0.99, 0.92), clamp(broad.add(0.5), 0.0, 1.0).mul(0.45).mul(fade));
      return baseCol.mul(groundAO).mul(float(1.0).add(modAmt)).mul(tint);
    })());
    composeRoughnessNode(mat, (baseR) => Fn(() => {
      const u = tslTriUV(positionWorld, normalWorld);
      return clamp(baseR.add(tslNoise2(u.mul(4.5)).sub(0.5).mul(0.24)), 0.58, 0.96);
    })());
  } else if (kind === 'stone') {
    composeColorNode(mat, (baseCol) => Fn(() => {
      const camD = length(positionView);
      const fade = float(1.0).sub(smoothstep(50.0, 165.0, camD));
      const u = tslTriUV(positionWorld, normalWorld);
      const fw = fwidth(u.x).add(fwidth(u.y));
      const aaFade = clamp(float(1.0).sub(fw.mul(1.6)), 0.0, 1.0).mul(fade);

      const row = floor(u.y.div(0.48));
      const cell = vec2(u.x.div(1.15).add(mod(row, 2.0).mul(0.5)), u.y.div(0.48));
      const cid = floor(cell);
      const cf = fract(cell);
      const mortarX = smoothstep(0.0, 0.032, cf.x).mul(smoothstep(0.0, 0.032, float(1.0).sub(cf.x)));
      const mortarY = smoothstep(0.0, 0.062, cf.y).mul(smoothstep(0.0, 0.062, float(1.0).sub(cf.y)));
      const mortar = float(1.0).sub(mortarX.mul(mortarY)).mul(aaFade);
      const blockTone = tslHash21(cid).sub(0.5).mul(0.18);
      const grit = tslFbm3(u.mul(3.8)).sub(0.5).mul(0.15).add(tslNoise2(u.mul(18.0)).sub(0.5).mul(0.09));
      return baseCol.mul(float(1.0).add(blockTone.add(grit).mul(fade)).sub(mortar.mul(0.26)));
    })());
    composeRoughnessNode(mat, (baseR) => Fn(() => {
      const u = tslTriUV(positionWorld, normalWorld);
      return clamp(baseR.add(tslNoise2(u.mul(5.5)).sub(0.5).mul(0.24)), 0.62, 0.98);
    })());
  } else if (kind === 'wood') {
    composeColorNode(mat, (baseCol) => Fn(() => {
      const camD = length(positionView);
      const fade = float(1.0).sub(smoothstep(48.0, 150.0, camD));
      const u = tslTriUV(positionWorld, normalWorld);
      const plankIdx = floor(u.x.div(0.22));
      const plankF = fract(u.x.div(0.22));
      const seam = float(1.0).sub(smoothstep(0.0, 0.065, plankF).mul(smoothstep(0.0, 0.065, float(1.0).sub(plankF))));
      const plankTone = tslHash21(vec2(plankIdx, floor(u.y.div(2.2)))).sub(0.5).mul(0.18);
      const grain = tslNoise2(vec2(u.x.mul(18.0), u.y.mul(1.6).add(plankIdx.mul(3.7)))).sub(0.5).mul(0.18);
      return baseCol.mul(float(1.0).add(plankTone.add(grain).sub(seam.mul(0.26)).mul(fade)));
    })());
    composeRoughnessNode(mat, (baseR) => Fn(() => {
      const u = tslTriUV(positionWorld, normalWorld);
      return clamp(baseR.add(tslNoise2(vec2(u.x.mul(14.0), u.y.mul(1.5))).sub(0.5).mul(0.24)), 0.48, 0.90);
    })());
  } else if (kind === 'terracotta') {
    composeColorNode(mat, (baseCol) => Fn(() => {
      const camD = length(positionView);
      const fade = float(1.0).sub(smoothstep(55.0, 170.0, camD));
      const u = tslTriUV(positionWorld, normalWorld);
      const rib = sin(u.x.mul(19.0)).mul(0.5).add(0.5);
      const courseF = fract(u.y.mul(2.5));
      const overlap = float(1.0).sub(smoothstep(0.0, 0.12, courseF));
      const mottle = tslFbm3(u.mul(1.5)).sub(0.5).mul(0.20);
      return baseCol.mul(float(1.0).add(rib.sub(0.5).mul(0.20).sub(overlap.mul(0.17)).add(mottle).mul(fade)));
    })());
  } else if (kind === 'roof') {
    composeColorNode(mat, (baseCol) => Fn(() => {
      const camD = length(positionView);
      const fade = float(1.0).sub(smoothstep(55.0, 170.0, camD));
      const u = tslTriUV(positionWorld, normalWorld);
      const seamF = fract(u.x.div(0.85));
      const seam = float(1.0).sub(smoothstep(0.0, 0.048, seamF).mul(smoothstep(0.0, 0.048, float(1.0).sub(seamF))));
      const panelTone = tslHash21(vec2(floor(u.x.div(0.85)), floor(u.y.div(2.2)))).sub(0.5).mul(0.14);
      const grain = tslNoise2(u.mul(7.5)).sub(0.5).mul(0.09);
      return baseCol.mul(float(1.0).add(panelTone.add(grain).sub(seam.mul(0.22)).mul(fade)));
    })());
  } else if (kind === 'glass') {
    if (!mat.userData.uGlassWalkFade || !mat.userData.uGlassWalkFade.isNode) {
      const initVal = mat.userData.uGlassWalkFade?.value ?? 0.0;
      mat.userData.uGlassWalkFade = uniform(initVal);
    }
    const uWalkFade = mat.userData.uGlassWalkFade;

    composeColorNode(mat, (baseCol) => Fn(() => {
      const softGrad = mix(0.88, 1.06, clamp(positionWorld.y.div(26.0), 0.0, 1.0));
      return baseCol.mul(mix(softGrad, 1.0, uWalkFade));
    })());

    // Live Schlick Fresnel sky panorama reflection + sharp sun glint + warm lit interiors at night
    mat.outputNode = Fn(() => {
      const outCol = output.rgb.toVar();
      const outA = output.a.toVar();

      const gView = normalize(cameraPosition.sub(positionWorld));
      const gNorm = select(frontFacing, normalize(normalWorld), normalize(normalWorld).negate());
      const gWave = vec2(
        tslNoise2(positionWorld.xy.mul(0.55).add(vec2(positionWorld.z, positionWorld.z).mul(0.31))),
        tslNoise2(positionWorld.zy.mul(0.52).add(7.3))
      ).sub(0.5);
      const gNormW = normalize(gNorm.add(vec3(gWave.x, gWave.y.mul(0.5), gWave.y).mul(0.035)));
      const gRefl = reflect(gView.negate(), gNormW);
      const cosV = clamp(dot(gNorm, gView), 0.0, 1.0);
      const gFres = float(0.06).add(pow(float(1.0).sub(cosV), 4.0).mul(0.94));
      const dayF = smoothstep(0.08, 0.24, _uGlassSunStrength);

      const h = clamp(gRefl.y, 0.0, 1.0);
      const skyCol = mix(vec3(0.62, 0.86, 0.99), vec3(0.20, 0.55, 0.93), smoothstep(0.0, 0.70, h)).toVar();
      If(_uGlassSkyLoaded.greaterThan(0.5), () => {
        const rd = normalize(gRefl.add(vec3(0.0, 0.035, 0.0)));
        const suv = vec2(
          fract(atan(rd.z, rd.x.negate()).div(6.2831853).add(1.0)),
          clamp(float(1.0).sub(acos(clamp(rd.y, -1.0, 1.0)).div(3.14159265)), 0.002, 0.998)
        );
        const photo = _glassSkyTexNode.sample(suv).rgb;
        const lum = dot(photo, vec3(0.299, 0.587, 0.114));
        const blueChroma = clamp(photo.b.sub(photo.r).mul(3.1), 0.0, 1.0);
        const cloudMask = clamp(
          smoothstep(0.10, 0.68, float(1.0).sub(blueChroma)).mul(smoothstep(0.30, 0.66, lum)),
          0.0,
          1.0
        );
        const cloudCol = mix(vec3(0.76, 0.87, 0.98), vec3(1.0, 0.99, 0.97), smoothstep(0.40, 0.84, lum));
        skyCol.assign(mix(skyCol, cloudCol, cloudMask));
      });
      const nightSky = mix(vec3(0.05, 0.08, 0.17), vec3(0.10, 0.15, 0.30), h);
      const skyMixed = mix(nightSky, skyCol, dayF);
      const groundCol = mix(vec3(0.16, 0.24, 0.13), vec3(0.30, 0.38, 0.24), smoothstep(-0.55, 0.0, gRefl.y))
        .mul(mix(0.35, 1.0, dayF));
      const tintC = clamp(materialColor.rgb.mul(2.6), 0.0, 1.0);
      const reflCol = mix(groundCol, skyMixed, smoothstep(-0.06, 0.05, gRefl.y)).mul(mix(vec3(1.0), tintC, 0.24));

      const hv = normalize(normalize(_uGlassSunDir).add(gView));
      const ndh = max(dot(gNormW, hv), 0.0);
      const glint = pow(ndh, 220.0).mul(2.4).add(pow(ndh, 28.0).mul(0.18));

      const camD = length(cameraPosition.sub(positionWorld));
      const farFade = float(1.0).sub(smoothstep(320.0, 820.0, camD).mul(0.65));
      const sideScale = select(frontFacing, float(1.0), float(0.14));
      const reflScale = mix(1.0, 0.32, uWalkFade).mul(sideScale).mul(farFade);
      const nightF = float(1.0).sub(dayF);
      const reflAmt = clamp(float(0.40).add(gFres.mul(0.58)), 0.0, 0.90).mul(reflScale).mul(mix(1.0, 0.28, nightF));

      outCol.mulAssign(mix(1.0, 0.82, reflScale.mul(dayF)));
      outCol.assign(mix(outCol, reflCol, reflAmt));
      outCol.addAssign(vec3(1.0, 0.97, 0.88).mul(glint).mul(dayF).mul(reflScale));

      // Night: warm soft continuous interior glow behind windows
      If(nightF.greaterThan(0.01), () => {
        const facade = float(1.0).sub(smoothstep(0.55, 0.85, abs(gNorm.y)));
        const along = abs(gNorm.x).greaterThan(abs(gNorm.z)).select(positionWorld.z, positionWorld.x);
        const fp = vec2(along, positionWorld.y);
        const roomN = tslNoise2(fp.mul(vec2(0.16, 0.22)).add(vec2(positionWorld.x.mul(0.013), positionWorld.z.mul(0.017)).mul(9.0)));
        const dimN = tslNoise2(fp.mul(vec2(0.09, 0.13)).add(31.7));
        const level = mix(0.55, 1.0, roomN).mul(mix(0.30, 1.0, smoothstep(0.22, 0.48, dimN)));
        const pools = float(0.90).add(sin(along.mul(1.35).add(positionWorld.y.mul(0.4))).mul(sin(positionWorld.y.mul(2.05))).mul(0.10));
        const roomCol = mix(vec3(1.00, 0.72, 0.40), vec3(1.00, 0.90, 0.72), tslNoise2(fp.mul(0.07).add(5.3)));
        const interior = roomCol.mul(level).mul(pools);
        const glowAmt = nightF.mul(facade).mul(select(frontFacing, float(1.0), float(0.6))).mul(mix(1.0, 0.35, uWalkFade));
        outCol.assign(mix(outCol, interior, glowAmt.mul(0.86)));
      });

      outA.mulAssign(mix(1.0, 0.60, uWalkFade));
      return vec4(outCol, outA);
    })();
  }

  return mat;
}

/**
 * Replaces `paintedWash(material, glass)` in main.js with composable TSL albedo wash.
 */
export function applyPaintedWashTSL(material, washCfg, sunDirVec) {
  if (!material || !(washCfg?.strength > 0)) return material;
  const mat = ensureNodeMaterial(material);
  const k = washCfg.strength;
  const wc = (washCfg.warmCool ?? 0.07) * k;
  const blotchK = (washCfg.blotch ?? 0.06) * k;
  const strokesK = (washCfg.strokes ?? 0) * k;
  const tintK = (washCfg.tint ?? 0) * k;
  const sDir = vec3(sunDirVec.x, sunDirVec.y, sunDirVec.z);

  composeColorNode(mat, (baseCol) => Fn(() => {
    const wn = normalize(normalWorld);
    const lit = dot(wn, sDir);
    const side = float(1.0).sub(abs(wn.y));
    const warm = vec3(1.0 + wc, 1.0 + wc * 0.35, 1.0 - wc * 0.9);
    const cool = vec3(1.0 - wc * 1.1, 1.0 - wc * 0.2, 1.0 + wc * 0.9);
    let col = baseCol.mul(mix(vec3(1.0), mix(cool, warm, smoothstep(-0.25, 0.45, lit)), float(0.35).add(side.mul(0.65))));

    const blotch = tslNoise3(positionWorld.mul(vec3(0.42, 0.3, 0.42))).mul(0.65)
      .add(tslNoise3(positionWorld.mul(1.15).add(17.0)).mul(0.35));
    col = col.mul(float(1.0).add(blotch.sub(0.5).mul(2.0 * blotchK)));

    if (strokesK > 0) {
      const sp = vec2(positionWorld.x.add(positionWorld.z), positionWorld.y);
      const stroke = tslNoise3(vec3(
        sp.x.mul(0.3).add(sp.y.mul(0.45)),
        sp.y.mul(2.3).sub(sp.x.mul(0.85)),
        positionWorld.x.sub(positionWorld.z).mul(0.3)
      ));
      const roofStroke = tslNoise3(vec3(
        positionWorld.x.add(positionWorld.z.mul(0.6)).mul(0.22),
        positionWorld.z.sub(positionWorld.x.mul(0.6)).mul(1.4),
        3.0
      ));
      col = col.mul(float(1.0).add(mix(roofStroke, stroke, side).sub(0.5).mul(2.0 * strokesK)));
    }
    if (tintK > 0) {
      const hue = tslNoise3(positionWorld.mul(vec3(0.23, 0.17, 0.23)).add(41.0));
      col = col.mul(mix(
        vec3(1.0 - tintK * 0.8, 1.0, 1.0 + tintK),
        vec3(1.0 + tintK, 1.0 + tintK * 0.3, 1.0 - tintK),
        hue
      ));
    }
    return col;
  })());

  return mat;
}

/**
 * Replaces `createAdapter(P)` in materials.js with TSL palette remapper (building / tree / road).
 */
export function createPaletteAdapterTSL(P) {
  const C = k => {
    const col = new T.Color(P.colors[k] || '#ffffff');
    return vec3(col.r, col.g, col.b);
  };
  const pal = {};
  for (const key of ['plaster', 'stone', 'glass', 'frame', 'terracotta', 'brass', 'asphalt', 'roadMarking', 'canopyMid', 'canopyLight', 'canopyDark', 'soil', 'lawn']) {
    pal[key] = C(key);
  }
  const glassRough = float(P.materialTargets?.glass?.roughness ?? 0.14);
  const glassMetal = float(P.materialTargets?.glass?.metalness ?? 0.22);

  return function paletteMaterial(original, kind) {
    const m = ensureNodeMaterial(original.clone());
    if (m.map) m.color.set(0xffffff);
    m.roughness = kind === 'building' ? (P.materialTargets?.plaster?.roughness ?? 0.72) : (P.materialTargets?.road?.roughness ?? 0.88);
    m.metalness = kind === 'building' ? 0.05 : 0.0;
    if (kind === 'building') m.shadowSide = T.BackSide;

    if (kind === 'building') {
      const src = materialColor.rgb;
      const lum = dot(src, vec3(0.2126, 0.7152, 0.0722));
      const isGlass = src.b.greaterThan(src.r.mul(1.65)).and(src.b.greaterThan(src.g.mul(1.25))).and(src.r.lessThan(0.55));
      const isFrame = lum.lessThan(0.065);
      const isTerra = src.r.greaterThan(src.g.mul(1.6)).and(src.r.greaterThan(src.b.mul(1.8))).and(lum.greaterThan(0.2));

      const glassCol = pal.glass.mul(float(0.85).add(lum.mul(0.25)));
      const terraCol = mix(pal.terracotta, pal.brass, 0.45).mul(float(0.83).add(lum.mul(0.22)));
      const plasterCol = mix(pal.stone, pal.plaster, smoothstep(0.06, 0.30, lum));

      m.colorNode = select(isGlass, glassCol, select(isFrame, pal.frame, select(isTerra, terraCol, plasterCol)));
      m.roughnessNode = select(isGlass, glassRough, select(isFrame, float(0.45), select(isTerra, float(0.35), float(0.68))));
      m.metalnessNode = select(isGlass, glassMetal, select(isFrame, float(0.25), select(isTerra, float(0.40), float(0.0))));
      m.emissiveNode = materialEmissive.add(select(isGlass, nightWindowGlowTSL, vec3(0.0)));
    } else if (kind === 'tree' || kind === 'garden' || kind === 'shrub') {
      const src = materialColor.rgb;
      const lum = dot(src, vec3(0.2126, 0.7152, 0.0722));
      const isGreen = src.g.greaterThan(src.r.mul(0.92));
      const isWarm = src.r.greaterThan(src.g.mul(1.25));
      const greenCol = mix(pal.canopyDark, pal.canopyLight, smoothstep(0.10, 0.75, lum));
      const warmCol = mix(pal.terracotta, pal.brass, 0.35).mul(1.25);

      m.colorNode = select(isGreen, greenCol, select(isWarm, warmCol, pal.soil));
      m.roughnessNode = select(isGreen, float(0.88), select(isWarm, float(0.72), float(0.95)));
    } else {
      const src = materialColor.rgb;
      const lum = dot(src, vec3(0.2126, 0.7152, 0.0722));
      const isLawn = src.g.greaterThan(src.r.mul(1.15)).and(src.g.greaterThan(src.b.mul(1.1)));
      const isMark = lum.greaterThan(0.65);
      const isStone = lum.greaterThan(0.32);

      m.colorNode = select(isLawn, pal.lawn, select(isMark, pal.roadMarking, select(isStone, pal.stone, pal.asphalt.mul(float(0.9).add(lum.mul(0.5))))));
      m.roughnessNode = select(isLawn, float(0.90), select(isMark, float(0.40), select(isStone, float(0.82), float(0.88))));
    }

    m.needsUpdate = true;
    return m;
  };
}

/**
 * Replaces `makeHoled(source, sharedHoles)` in building-section.js using TSL `maskNode` + `uniformArray`.
 * Preserves 100% of the source NodeMaterial's visual nodes (archSurface, paintedWash, etc.) automatically!
 */
export function applyFloorHolesTSL(mat, maxHoles = 8) {
  const nm = ensureNodeMaterial(mat);
  const holeMats = Array.from({ length: maxHoles }, () => new T.Matrix4());
  const uHoles = uniformArray(holeMats, 'mat4');
  const uHoleN = uniform(0, 'int');

  const keepPixel = Fn(() => {
    const keep = float(1.0).toVar();
    Loop({ start: 0, end: maxHoles, type: 'int', name: 'hi' }, ({ hi }) => {
      If(hi.lessThan(uHoleN), () => {
        const local = uHoles.element(hi).mul(vec4(positionWorld, 1.0)).xyz;
        const inside = abs(local.x).lessThan(1.0)
          .and(abs(local.y).lessThan(1.0))
          .and(abs(local.z).lessThan(1.0));
        If(inside, () => {
          keep.assign(0.0);
        });
      });
    });
    return keep.greaterThan(0.5);
  })();

  composeMaskNode(nm, keepPixel);

  // Expose legacy `.userData._sharedHoles` shape so building-section.js updates work verbatim!
  nm.userData._sharedHoles = {
    uHoles: { value: holeMats },
    uHoleN
  };
  return nm;
}
