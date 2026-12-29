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
  Fn, If, Loop, float, int, vec2, vec3, vec4, uniform, uniformArray, texture, cubeTexture,
  renderGroup, materialReference,
  positionLocal, normalLocal, modelScale,
  positionWorld, positionView, normalWorld, normalWorldGeometry, normalViewGeometry, cameraPosition, cameraViewMatrix, frontFacing,
  fwidth, floor, fract, mod, sin, cos, atan, acos, pow, dot, cross, length, normalize,
  reflect, abs, min, max, clamp, mix, smoothstep, step, select,
  materialColor, materialRoughness, materialMetalness, materialEmissive, output
} from 'three/tsl';
import {
  tslHash21, tslNoise2, tslFbm3, tslNoise3, tslTriUV,
  ensureNodeMaterial, composeColorNodeCached, composeRoughnessNodeCached, composeMaskNode
} from './tsl-utils.js';

// Shared fallback texture for architectural glass sky reflection before panorama loads
const _fallbackGlassSky = new T.DataTexture(new Uint8Array([140, 200, 245, 255]), 1, 1, T.RGBAFormat);
_fallbackGlassSky.colorSpace = T.NoColorSpace;
_fallbackGlassSky.generateMipmaps = false;
_fallbackGlassSky.minFilter = T.LinearFilter;
_fallbackGlassSky.magFilter = T.LinearFilter;
_fallbackGlassSky.needsUpdate = true;

// Shared fallback cubemap for real 360° Campus reflection probe (baked once via CubeCamera in main.js)
const _fallbackGlassCube = (() => {
  const face = { width: 1, height: 1, data: new Uint8Array([140, 195, 210, 255]) };
  const ct = new T.CubeTexture([face, face, face, face, face, face]);
  ct.colorSpace = T.SRGBColorSpace;
  ct.needsUpdate = true;
  return ct;
})();

const _glassSkyTexNode = texture(_fallbackGlassSky);
const _uGlassSkyLoaded = uniform(0.0).setGroup(renderGroup);
const _glassEnvCubeNode = cubeTexture(_fallbackGlassCube);
const _uGlassEnvCubeReady = uniform(0.0).setGroup(renderGroup);
const _uGlassSunStrength = uniform(0.28).setGroup(renderGroup);
const _uGlassSunDir = uniform(new T.Vector3(-0.476, 0.774, 0.417)).setGroup(renderGroup);
const _uHqGlassWalkFade = uniform(0.0).setGroup(renderGroup);
const _uBankGlassWalkFade = uniform(0.0).setGroup(renderGroup);
// HQ Open-Plan Floor Alignment: (baseY, podiumTopOffset, towerFloorH, hqScale)
// Defaults match Building Studio (y=0, podium=5.55m, towerFloor=2.20m, scale=1); main.js updates for Campus!
const _uHqFloorParams = uniform(new T.Vector4(0.0, 5.55, 2.20, 1.0)).setGroup(renderGroup);

/**
 * Shared uniforms for architectural glass reflections, wired to skyDomeUniforms & real CubeCamera probe in main.js.
 */
export const archGlassUniformsTSL = (globalThis.__anphimArchGlassUniformsTSL ||= {
  uGlassSky: {
    get value() { return _glassSkyTexNode.value; },
    set value(tex) { if (tex) _glassSkyTexNode.value = tex; }
  },
  uGlassSkyLoaded: _uGlassSkyLoaded,
  uGlassEnvCube: {
    get value() { return _glassEnvCubeNode.value; },
    set value(tex) { if (tex) _glassEnvCubeNode.value = tex; }
  },
  uGlassEnvCubeReady: _uGlassEnvCubeReady,
  uGlassSunStrength: _uGlassSunStrength,
  uGlassSunDir: _uGlassSunDir,
  uHqGlassWalkFade: _uHqGlassWalkFade,
  uBankGlassWalkFade: _uBankGlassWalkFade,
  uHqFloorParams: _uHqFloorParams
});
if (!archGlassUniformsTSL.uHqFloorParams) archGlassUniformsTSL.uHqFloorParams = _uHqFloorParams;
if (!archGlassUniformsTSL.uHqGlassWalkFade) archGlassUniformsTSL.uHqGlassWalkFade = _uHqGlassWalkFade;
if (!archGlassUniformsTSL.uBankGlassWalkFade) archGlassUniformsTSL.uBankGlassWalkFade = _uBankGlassWalkFade;

/**
 * Night window glow uniform shared with day-night.js & materials.js.
 */
export const nightWindowGlowTSL = uniform(new T.Color(0, 0, 0)).setGroup(renderGroup);

// HQ-only glass output builder: pure reflections by Day, Open-Plan Architectural 3D Interior by Night
function buildGlassOutputNode(walkFadeNode, useHqInteriorParallax = false) {
  return Fn(() => {
    const outCol = output.rgb.toVar();
    const outA = output.a.toVar();
    const uWalkFade = walkFadeNode;

    const gView = normalize(cameraPosition.sub(positionWorld));
    const gNorm = select(frontFacing, normalize(normalWorld), normalize(normalWorld).negate());
    const gWave = vec2(
      tslNoise2(positionWorld.xy.mul(0.55).add(vec2(positionWorld.z, positionWorld.z).mul(0.31))),
      tslNoise2(positionWorld.zy.mul(0.52).add(7.3))
    ).sub(0.5);
    const gNormW = normalize(gNorm.add(vec3(gWave.x, gWave.y.mul(0.5), gWave.y).mul(0.035)));
    const gRefl = reflect(gView.negate(), gNormW);
    const cosV = clamp(dot(gNorm, gView), 0.0, 1.0);
    const dayF = smoothstep(0.08, 0.24, _uGlassSunStrength);

    // Real 360° Campus reflection from one-shot CubeCamera probe (actual surrounding buildings, trees, cherry blossoms, plaza & soft sky)
    const envRefl = mix(vec3(0.32, 0.54, 0.50), vec3(0.68, 0.86, 0.90), smoothstep(-0.15, 0.55, gRefl.y)).toVar();
    If(_uGlassEnvCubeReady.greaterThan(0.5), () => {
      const sampledEnv = _glassEnvCubeNode.sample(gRefl).level(1.3).rgb;
      envRefl.assign(sampledEnv);
    });

    const hv = normalize(normalize(_uGlassSunDir).add(gView));
    const ndh = max(dot(gNormW, hv), 0.0);
    const glint = pow(ndh, 200.0).mul(1.25).add(pow(ndh, 28.0).mul(0.08));

    const camD = length(cameraPosition.sub(positionWorld));
    const farFade = float(1.0).sub(smoothstep(320.0, 820.0, camD).mul(0.65));
    const sideScale = select(frontFacing, float(1.0), float(0.14));
    const reflScale = mix(1.0, 0.32, uWalkFade).mul(sideScale).mul(farFade);
    const nightF = float(1.0).sub(dayF);

    // Physical Fresnel over rich jade-teal glass
    const gFresSoft = pow(float(1.0).sub(cosV), 2.6);
    const tintedRefl = mix(envRefl, envRefl.mul(vec3(0.66, 0.94, 0.88)), 0.42);
    const reflAmt = clamp(float(0.15).add(gFresSoft.mul(0.38)), 0.0, 0.50).mul(dayF).mul(reflScale);

    if (useHqInteriorParallax) {
      // DAYTIME: 100% pure crisp reflective Jade-Teal glass; in Daytime Walk proximity (uWalkFade: 0->1), smoothly clears opacity 1.0 -> ~45%
      outCol.assign(mix(outCol, tintedRefl, reflAmt));
      outCol.addAssign(vec3(0.96, 1.0, 0.99).mul(glint).mul(dayF).mul(reflScale));
      const dayWalkAlpha = mix(float(1.0), mix(float(0.45), float(0.72), gFresSoft), uWalkFade);
      outA.mulAssign(mix(float(1.0), dayWalkAlpha, dayF));

      // NIGHTTIME LOD:
      //  - Zoomed IN (<= 72m): clear emerald-green glass showing full 3D interior showcase!
      //  - Transition (72m -> 118m): smoothly cross-fades into warm golden-amber glowing windows (0 pop!).
      //  - Zoomed OUT (>= 118m): 100% warm golden glowing windows (interior 3D meshes culled by main.js LOD!).
      If(nightF.greaterThan(0.01), () => {
        const facade = float(1.0).sub(smoothstep(0.55, 0.85, abs(gNorm.y)));
        const nightEnvLum = clamp(dot(envRefl, vec3(0.299, 0.587, 0.114)), 0.22, 0.95);
        const nightRefl = mix(vec3(0.010, 0.092, 0.056), vec3(0.014, 0.125, 0.076).mul(nightEnvLum), _uGlassEnvCubeReady);
        const nightGlassCol = mix(vec3(0.004, 0.048, 0.028), nightRefl, clamp(float(0.22).add(gFresSoft.mul(0.70)), 0.0, 0.88));
        const clearAlpha = mix(float(0.73), float(0.86), gFresSoft);

        // Warm golden-amber window glow for zoomed-out Night LOD (matches all other Campus buildings!)
        const along = abs(gNorm.x).greaterThan(abs(gNorm.z)).select(positionWorld.z, positionWorld.x);
        const fp = vec2(along, positionWorld.y);
        const roomN = tslNoise2(fp.mul(vec2(0.16, 0.22)).add(vec2(positionWorld.x.mul(0.013), positionWorld.z.mul(0.017)).mul(9.0)));
        const dimN = tslNoise2(fp.mul(vec2(0.09, 0.13)).add(31.7));
        const level = mix(0.58, 1.0, roomN).mul(mix(0.35, 1.0, smoothstep(0.20, 0.46, dimN)));
        const pools = float(0.90).add(sin(along.mul(1.35).add(positionWorld.y.mul(0.4))).mul(sin(positionWorld.y.mul(2.05))).mul(0.10));
        const roomCol = mix(vec3(1.00, 0.72, 0.40), vec3(1.00, 0.90, 0.72), tslNoise2(fp.mul(0.07).add(5.3)));
        const farGoldenGlow = roomCol.mul(level).mul(pools).mul(0.92);

        const farLod = smoothstep(72.0, 118.0, camD);
        const targetNightCol = mix(nightGlassCol, farGoldenGlow, farLod);
        const targetNightAlpha = mix(clearAlpha, float(1.0), farLod);
        const nightFactor = nightF.mul(facade);
        outCol.assign(mix(outCol, targetNightCol, nightFactor));
        outA.assign(mix(outA, targetNightAlpha, nightFactor));
      });
    } else {
      outCol.assign(mix(outCol, tintedRefl, reflAmt));
      outCol.addAssign(vec3(0.96, 1.0, 0.99).mul(glint).mul(dayF).mul(reflScale));

      // Night: warm soft continuous interior glow behind windows (all other 10 campus buildings)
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
        const glowAmt = nightF.mul(facade).mul(select(frontFacing, float(1.0), float(0.6)));
        outCol.assign(mix(outCol, interior, glowAmt.mul(0.86)));
      });
    }

    return vec4(outCol, outA);
  })();
}

const _archGlassOutputNode = buildGlassOutputNode(float(0.0), false);
let _hqInteriorGlassOutputNode = null;
function getHqInteriorGlassOutputNode() {
  if (!_hqInteriorGlassOutputNode) _hqInteriorGlassOutputNode = buildGlassOutputNode(_uHqGlassWalkFade, true);
  return _hqInteriorGlassOutputNode;
}
let _bankInteriorGlassOutputNode = null;
function getBankInteriorGlassOutputNode() {
  if (!_bankInteriorGlassOutputNode) _bankInteriorGlassOutputNode = buildGlassOutputNode(_uBankGlassWalkFade, true);
  return _bankInteriorGlassOutputNode;
}
let _campusInteriorGlassOutputNode = null;
function getCampusInteriorGlassOutputNode() {
  if (!_campusInteriorGlassOutputNode) {
    _campusInteriorGlassOutputNode = buildGlassOutputNode(materialReference('userData.glassWalkFade', 'float'), true);
  }
  return _campusInteriorGlassOutputNode;
}

// Shared PBR Architectural Textures (CC0 Poly Haven 1K tileable, world-space triplanar!)
const _archPbrCache = new Map();
function getArchPbrTextures(prefix, fallbackRgb = [225, 220, 210, 255]) {
  if (_archPbrCache.has(prefix)) return _archPbrCache.get(prefix);
  const makeFallback = (rgba, isSRGB = false) => {
    const t = new T.DataTexture(new Uint8Array(rgba), 1, 1, T.RGBAFormat);
    t.colorSpace = isSRGB ? T.SRGBColorSpace : T.NoColorSpace;
    t.wrapS = t.wrapT = T.RepeatWrapping;
    t.needsUpdate = true;
    return t;
  };
  if (typeof window === 'undefined' || typeof Image === 'undefined') {
    const set = {
      diff: makeFallback(fallbackRgb, true),
      rough: makeFallback([180, 180, 180, 255], false),
      nor: makeFallback([128, 128, 255, 255], false)
    };
    _archPbrCache.set(prefix, set);
    return set;
  }
  const loader = new T.TextureLoader();
  const load = (url, isSRGB) => {
    const tex = loader.load(url, () => { window.requestRender?.(); });
    tex.wrapS = tex.wrapT = T.RepeatWrapping;
    tex.anisotropy = 4;
    tex.colorSpace = isSRGB ? T.SRGBColorSpace : T.NoColorSpace;
    return tex;
  };
  const set = {
    diff: load(`./assets/textures/arch/pbr_${prefix}_diff.webp`, true),
    rough: load(`./assets/textures/arch/pbr_${prefix}_rough.webp`, false),
    nor: load(`./assets/textures/arch/pbr_${prefix}_nor.webp`, false)
  };
  _archPbrCache.set(prefix, set);
  return set;
}
function getConcretePbrTextures() {
  return getArchPbrTextures('concrete', [210, 212, 215, 255]);
}
function getTravertinePbrTextures() {
  return getArchPbrTextures('travertine', [228, 218, 200, 255]);
}
function getMetalPbrTextures() {
  return getArchPbrTextures('metal', [210, 210, 210, 255]);
}
function getRoofTilesPbrTextures() {
  return getArchPbrTextures('rooftiles', [195, 105, 65, 255]);
}
function getFabricPbrTextures() {
  return getArchPbrTextures('fabric', [235, 226, 210, 255]);
}
function getStuccoPbrTextures() {
  return getArchPbrTextures('stucco', [230, 227, 221, 255]);
}
function getRockPbrTextures() {
  return getArchPbrTextures('rock', [156, 146, 132, 255]);
}
function getBurlapPbrTextures() {
  return getArchPbrTextures('burlap', [185, 155, 114, 255]);
}

// Per-material UV scale, rotation & optional object-space mode (zero extra WebGPU pipelines — plain floats survive Material.clone()!)
const _archUvScaleRef = materialReference('userData.archUvScale', 'float');
const _archUvRotRef = materialReference('userData.archUvRot', 'float');
const _archUvLocalRef = materialReference('userData.archUvLocal', 'float');

const tslArchBaseUV = /*@__PURE__*/ Fn(() => {
  const worldU = tslTriUV(positionWorld, normalWorldGeometry);
  const safeScale = max(modelScale, vec3(0.001));
  const localP = positionLocal.mul(safeScale);
  const localN = normalize(normalLocal.div(safeScale));
  const localU = tslTriUV(localP, localN);
  return _archUvLocalRef.greaterThan(0.5).select(localU, worldU);
});

const tslArchUV = /*@__PURE__*/ Fn(([u_in]) => {
  const su = u_in.mul(_archUvScaleRef);
  const c = cos(_archUvRotRef);
  const s = sin(_archUvRotRef);
  return vec2(su.x.mul(c).sub(su.y.mul(s)), su.x.mul(s).add(su.y.mul(c)));
});

// Cached world-space tri-planar PBR normal perturbation (zero UV stretching on scaled Studio parts, WebGPU + MRT safe!)
const _cachedArchNormalNodes = new Map();
function getTriplanarPbrNormalNode(cacheKey, norNode, uvScale, strength = 0.7, fadeStart = 40.0, fadeEnd = 160.0) {
  let node = _cachedArchNormalNodes.get(cacheKey);
  if (node) return node;
  node = Fn(() => {
    const camD = length(positionView);
    const fade = float(1.0).sub(smoothstep(fadeStart, fadeEnd, camD));
    const nW = normalWorldGeometry;
    const u = tslArchUV(tslArchBaseUV().mul(uvScale));
    const nSample = norNode.sample(u).xyz.mul(2.0).sub(1.0);
    // Rotate sampled tangent-space normal back by -archUvRot so bump lighting direction tracks texture rotation!
    const c = cos(_archUvRotRef);
    const s = sin(_archUvRotRef);
    const rnX = nSample.x.mul(c).add(nSample.y.mul(s));
    const rnY = nSample.y.mul(c).sub(nSample.x.mul(s));
    const an = abs(nW);
    const isTop = an.y.greaterThan(0.72);
    const isX = an.x.greaterThan(an.z);
    const tAxis = isTop.select(vec3(1.0, 0.0, 0.0), isX.select(vec3(0.0, 0.0, 1.0), vec3(1.0, 0.0, 0.0)));
    const bAxis = isTop.select(vec3(0.0, 0.0, 1.0), vec3(0.0, 1.0, 0.0));
    const amt = float(strength).mul(fade);
    const worldPerturb = tAxis.mul(rnX.mul(amt)).add(bAxis.mul(rnY.mul(amt)));
    const viewPerturbRaw = cameraViewMatrix.mul(vec4(worldPerturb, 0.0)).xyz;
    // Project tangent to normalViewGeometry so grazing edges can never flip normal away from camera
    const viewPerturb = viewPerturbRaw.sub(normalViewGeometry.mul(dot(viewPerturbRaw, normalViewGeometry)));
    return normalize(normalViewGeometry.add(viewPerturb));
  })();
  _cachedArchNormalNodes.set(cacheKey, node);
  return node;
}

/**
 * Replaces `applyArchSurface(material, kind)` in architecture.js using cached singleton TSL nodes.
 * Kinds: 'plaster' | 'stucco' | 'rock' | 'burlap' | 'stone' | 'wood' | 'terracotta' | 'rooftiles' | 'roof' | 'glass'
 */
export function applyArchSurfaceTSL(material, kind = 'plaster') {
  if (!material || material.userData?.archSurfaceApplied === kind) return material;
  const mat = ensureNodeMaterial(material);
  mat.userData = {
    ...(mat.userData || {}),
    archSurfaceApplied: kind,
    archUvScale: Number.isFinite(mat.userData?.archUvScale) ? mat.userData.archUvScale : 1.0,
    archUvRot: Number.isFinite(mat.userData?.archUvRot) ? mat.userData.archUvRot : 0.0,
    archUvLocal: Number.isFinite(mat.userData?.archUvLocal) ? mat.userData.archUvLocal : 0.0
  };

  if (kind === 'glass' || kind === 'glass-hq' || kind === 'glass-bank' || kind === 'glass-campus') {
    mat.roughness = Math.min(mat.roughness ?? 0.24, 0.14);
    mat.metalness = Math.max(mat.metalness ?? 0.12, 0.22);
    // Do NOT apply negative polygonOffset on architectural glass: slope-scaled negative depth bias pulls
    // glass 8-25cm toward the camera at oblique angles and swallows 2.5-5cm mullions & spandrel bars!
    // Adaptive camera near-plane (`main.js`) gives <0.7mm Z-buffer precision while glass sits >=50mm proud of walls.
    mat.polygonOffset = false;
    mat.polygonOffsetFactor = 0;
    mat.polygonOffsetUnits = 0;
    if (kind === 'glass-campus' && !Number.isFinite(mat.userData.glassWalkFade)) {
      mat.userData.glassWalkFade = 0.0;
    }
  }

  // Mobile & WebGL2 Lite Profile: skip 24 heavy triplanar PBR texture uploads & FBM shader permutations
  // while keeping crisp stylized gleaming sky-reflection glass + warm night glow on all windows (0 textures, 1 shared pipeline)!
  if (globalThis.__ANPHIM_LITE_SHADERS__) {
    if (kind === 'glass' || kind === 'glass-hq' || kind === 'glass-bank' || kind === 'glass-campus') {
      mat.roughness = 0.14;
      mat.metalness = 0.28;
      composeColorNodeCached(mat, 'arch:mobile:glass', (baseCol) => Fn(() => {
        const dayF = smoothstep(0.08, 0.24, _uGlassSunStrength);
        const nightF = float(1.0).sub(dayF);
        const skyT = smoothstep(0.08, 0.92, normalViewGeometry.y.mul(0.5).add(0.5));
        const diagSheen = smoothstep(0.48, 0.88, normalViewGeometry.x.mul(0.45).add(normalViewGeometry.y.mul(0.75)).add(0.38));
        const dayGlass = mix(baseCol.mul(0.82), baseCol.mul(1.38).add(vec3(0.08, 0.22, 0.24)), skyT)
          .add(vec3(0.28, 0.42, 0.44).mul(diagSheen).mul(0.42));
        const nightWarm = vec3(1.0, 0.78, 0.44).mul(mix(0.68, 1.0, skyT));
        return mix(nightWarm, dayGlass, dayF);
      })());
    }
    return mat;
  }

  if (kind === 'travertine') {
    const { diff, rough, nor } = getTravertinePbrTextures();
    const diffNode = texture(diff);
    const roughNode = texture(rough);
    const norNode = texture(nor);
    composeColorNodeCached(mat, 'arch:travertine:pbr', (baseCol) => Fn(() => {
      const camD = length(positionView);
      const fade = float(1.0).sub(smoothstep(80.0, 240.0, camD));
      // World-space tri-planar UV (~4.5m per 4-row sheet -> ~1.12m luxury honed Travertine cladding slabs, ZERO UV stretching!)
      const u = tslArchUV(tslArchBaseUV().mul(0.22));
      const texCol = diffNode.sample(u).rgb;
      const nSample = norNode.sample(u).xyz.mul(2.0).sub(1.0);
      const relief = float(1.0).add(nSample.x.mul(0.14).add(nSample.y.mul(0.16)).mul(fade));
      // Desaturate warm tan cast slightly + lift brightness so Travertine reads as bright, clean, neutral-ivory luxury stone (less yellow!)
      const stoneLum = dot(texCol, vec3(0.299, 0.587, 0.114));
      const neutralStone = mix(vec3(stoneLum), texCol, 0.42);
      const lifted = clamp(neutralStone.mul(1.48).add(0.38), 0.0, 1.08);
      const litStone = mix(baseCol, baseCol.mul(lifted), float(0.92).mul(fade).add(0.08));
      const groundAO = mix(0.92, 1.0, smoothstep(0.0, 1.6, positionWorld.y));
      return litStone.mul(relief).mul(groundAO);
    })());
    composeRoughnessNodeCached(mat, 'archRough:travertine:pbr', (baseR) => Fn(() => {
      const u = tslArchUV(tslArchBaseUV().mul(0.22));
      const rTex = roughNode.sample(u).r;
      return clamp(mix(baseR, rTex, 0.65), 0.38, 0.78);
    })());
  } else if (kind === 'rooftiles') {
    const { diff, rough, nor } = getRoofTilesPbrTextures();
    const diffNode = texture(diff);
    const roughNode = texture(rough);
    const norNode = texture(nor);
    composeColorNodeCached(mat, 'arch:rooftiles:pbr', (baseCol) => Fn(() => {
      const camD = length(positionView);
      const fade = float(1.0).sub(smoothstep(90.0, 260.0, camD));
      // Clean roof-slope UV: tiles always run straight down each slope (XZ aligned, zero diagonal tri-planar seams!)
      const u = tslArchUV(abs(normalWorld.x).greaterThan(abs(normalWorld.z))
        .select(vec2(positionWorld.z, positionWorld.x), vec2(positionWorld.x, positionWorld.z))
        .mul(0.55));
      const texCol = diffNode.sample(u).rgb;
      const nSample = norNode.sample(u).xyz.mul(2.0).sub(1.0);
      const relief = float(1.0).add(nSample.x.mul(0.22).add(nSample.y.mul(0.24)).mul(fade));
      const lifted = clamp(texCol.mul(1.45).add(0.08), 0.0, 1.05);
      return mix(baseCol, baseCol.mul(lifted).mul(1.18), float(0.94).mul(fade).add(0.06)).mul(relief);
    })());
    composeRoughnessNodeCached(mat, 'archRough:rooftiles:pbr', (baseR) => Fn(() => {
      const u = tslArchUV(abs(normalWorld.x).greaterThan(abs(normalWorld.z))
        .select(vec2(positionWorld.z, positionWorld.x), vec2(positionWorld.x, positionWorld.z))
        .mul(0.55));
      const rTex = roughNode.sample(u).r;
      return clamp(mix(baseR, rTex, 0.70), 0.58, 0.92);
    })());
  } else if (kind === 'fabric') {
    const { diff, rough, nor } = getFabricPbrTextures();
    const diffNode = texture(diff);
    const roughNode = texture(rough);
    const norNode = texture(nor);
    composeColorNodeCached(mat, 'arch:fabric:pbr', (baseCol) => Fn(() => {
      const camD = length(positionView);
      const fade = float(1.0).sub(smoothstep(35.0, 130.0, camD));
      const u = tslArchUV(tslArchBaseUV().mul(1.65));
      const texLum = dot(diffNode.sample(u).rgb, vec3(0.299, 0.587, 0.114));
      const weave = clamp(texLum.div(0.38).mul(0.22).add(0.86), 0.84, 1.12);
      const nSample = norNode.sample(u).xyz.mul(2.0).sub(1.0);
      const relief = float(1.0).add(nSample.x.mul(0.10).add(nSample.y.mul(0.10)).mul(fade));
      return baseCol.mul(mix(float(1.0), weave, fade)).mul(relief);
    })());
    composeRoughnessNodeCached(mat, 'archRough:fabric:pbr', (baseR) => Fn(() => {
      const u = tslArchUV(tslArchBaseUV().mul(1.65));
      const rTex = roughNode.sample(u).r;
      return clamp(mix(baseR, rTex, 0.55), 0.78, 0.96);
    })());
  } else if (kind === 'stucco') {
    // Tactile Stippled Plaster / Stucco PBR (Poly Haven CC0 white_stucco_02 — tri-planar diffuse + normal + roughness!)
    const { diff, rough, nor } = getStuccoPbrTextures();
    const diffNode = texture(diff);
    const roughNode = texture(rough);
    const norNode = texture(nor);
    composeColorNodeCached(mat, 'arch:stucco:pbr', (baseCol) => Fn(() => {
      const camD = length(positionView);
      const fade = float(1.0).sub(smoothstep(55.0, 185.0, camD));
      const u = tslArchUV(tslArchBaseUV().mul(0.85));
      const texCol = diffNode.sample(u).rgb;
      const texLum = dot(texCol, vec3(0.299, 0.587, 0.114));
      const detail = clamp(texLum.div(0.72).sub(1.0).mul(1.65).add(1.0), 0.72, 1.18);
      const nSample = norNode.sample(u).xyz.mul(2.0).sub(1.0);
      const microCavity = float(1.0).sub(clamp(float(1.0).sub(nSample.z), 0.0, 0.55).mul(0.32).mul(fade));
      const relief = float(1.0).add(nSample.x.mul(0.11).add(nSample.y.mul(0.13)).mul(fade));
      return baseCol.mul(mix(float(1.0), detail, float(0.92).mul(fade).add(0.08))).mul(microCavity).mul(relief);
    })());
    composeRoughnessNodeCached(mat, 'archRough:stucco:pbr', (baseR) => Fn(() => {
      const u = tslArchUV(tslArchBaseUV().mul(0.85));
      const rTex = roughNode.sample(u).r;
      return clamp(mix(baseR, rTex, 0.74), 0.74, 0.96);
    })());
    mat.normalNode = getTriplanarPbrNormalNode('archNor:stucco:pbr', norNode, 0.85, 0.75, 45.0, 170.0);
    mat.needsUpdate = true;
  } else if (kind === 'rock') {
    // Natural Sculpted Rock PBR (Poly Haven CC0 rock_08 — tri-planar mineral albedo + deep crevice normal + roughness!)
    const { diff, rough, nor } = getRockPbrTextures();
    const diffNode = texture(diff);
    const roughNode = texture(rough);
    const norNode = texture(nor);
    composeColorNodeCached(mat, 'arch:rock:pbr', (baseCol) => Fn(() => {
      const camD = length(positionView);
      const fade = float(1.0).sub(smoothstep(75.0, 230.0, camD));
      const u = tslArchUV(tslArchBaseUV().mul(0.42));
      const texCol = diffNode.sample(u).rgb;
      const texLum = dot(texCol, vec3(0.299, 0.587, 0.114));
      const lumGain = clamp(texLum.div(0.46), 0.46, 1.46);
      const chromaTex = texCol.div(max(texLum, 0.14)).mul(lumGain);
      const mineral = mix(vec3(lumGain), chromaTex, 0.45);
      const nSample = norNode.sample(u).xyz.mul(2.0).sub(1.0);
      const relief = float(1.0).add(nSample.x.mul(0.14).add(nSample.y.mul(0.16)).mul(fade));
      return baseCol.mul(mix(vec3(1.0), mineral, float(0.92).mul(fade).add(0.08))).mul(relief);
    })());
    composeRoughnessNodeCached(mat, 'archRough:rock:pbr', (baseR) => Fn(() => {
      const u = tslArchUV(tslArchBaseUV().mul(0.42));
      const rTex = roughNode.sample(u).r;
      return clamp(mix(baseR, rTex, 0.78), 0.65, 0.96);
    })());
    mat.normalNode = getTriplanarPbrNormalNode('archNor:rock:pbr', norNode, 0.42, 0.88, 55.0, 210.0);
    mat.needsUpdate = true;
  } else if (kind === 'burlap') {
    // Coarse Woven Burlap / Vải Bố PBR (Poly Haven CC0 hessian_230 — tri-planar warp/weft fibers + normal + roughness!)
    const { diff, rough, nor } = getBurlapPbrTextures();
    const diffNode = texture(diff);
    const roughNode = texture(rough);
    const norNode = texture(nor);
    composeColorNodeCached(mat, 'arch:burlap:pbr', (baseCol) => Fn(() => {
      const camD = length(positionView);
      const fade = float(1.0).sub(smoothstep(40.0, 145.0, camD));
      const u = tslArchUV(tslArchBaseUV().mul(1.45));
      const texCol = diffNode.sample(u).rgb;
      const texLum = dot(texCol, vec3(0.299, 0.587, 0.114));
      const weaveGain = clamp(texLum.div(0.42), 0.40, 1.38);
      const fiberTex = mix(vec3(weaveGain), clamp(texCol.div(0.42), 0.38, 1.42), 0.35);
      const nSample = norNode.sample(u).xyz.mul(2.0).sub(1.0);
      const relief = float(1.0).add(nSample.x.mul(0.12).add(nSample.y.mul(0.12)).mul(fade));
      return baseCol.mul(mix(vec3(1.0), fiberTex, float(0.92).mul(fade).add(0.08))).mul(relief);
    })());
    composeRoughnessNodeCached(mat, 'archRough:burlap:pbr', (baseR) => Fn(() => {
      const u = tslArchUV(tslArchBaseUV().mul(1.45));
      const rTex = roughNode.sample(u).r;
      return clamp(mix(baseR, rTex, 0.72), 0.82, 0.98);
    })());
    mat.normalNode = getTriplanarPbrNormalNode('archNor:burlap:pbr', norNode, 1.45, 0.80, 35.0, 130.0);
    mat.needsUpdate = true;
  } else if (kind === 'anodized') {
    const { diff, rough, nor } = getMetalPbrTextures();
    const diffNode = texture(diff);
    const roughNode = texture(rough);
    const norNode = texture(nor);
    composeColorNodeCached(mat, 'arch:anodized:pbr', (baseCol) => Fn(() => {
      const camD = length(positionView);
      const fade = float(1.0).sub(smoothstep(70.0, 240.0, camD));
      const u = tslArchUV(tslArchBaseUV().mul(0.55));
      const texLum = dot(diffNode.sample(u).rgb, vec3(0.299, 0.587, 0.114));
      const brushed = clamp(texLum.div(0.30).mul(0.24).add(0.88), 0.90, 1.14);
      const nSample = norNode.sample(u).xyz.mul(2.0).sub(1.0);
      const sheen = float(1.0).add(nSample.x.mul(0.09).add(nSample.y.mul(0.11)).mul(fade));
      // View-dependent brushed anodized aluminium sheen + crisp metallic Fresnel highlight visible even from aerial/far views!
      const vDir = normalize(cameraPosition.sub(positionWorld));
      const wN = normalize(normalWorld);
      const ndv = clamp(dot(wN, vDir), 0.0, 1.0);
      const metalFres = pow(float(1.0).sub(ndv), 2.4);
      const hVec = normalize(normalize(_uGlassSunDir).add(vDir));
      const anisoSpec = pow(max(dot(wN, hVec), 0.0), 22.0).mul(0.42);
      const skyMetallic = mix(vec3(1.0, 0.86, 0.72), vec3(1.0, 0.95, 0.88), clamp(wN.y.mul(0.5).add(0.5), 0.0, 1.0));
      const col = baseCol.mul(1.16).mul(mix(float(1.0), brushed, fade)).mul(sheen);
      return col.add(skyMetallic.mul(metalFres.mul(0.28).add(anisoSpec)));
    })());
    composeRoughnessNodeCached(mat, 'archRough:anodized:pbr', (baseR) => Fn(() => {
      const u = tslArchUV(tslArchBaseUV().mul(0.55));
      const rTex = roughNode.sample(u).r;
      return clamp(mix(baseR, rTex.mul(0.45).add(0.14), 0.40), 0.20, 0.36);
    })());
  } else if (kind === 'concrete') {
    const { diff, rough, nor } = getConcretePbrTextures();
    const diffNode = texture(diff);
    const roughNode = texture(rough);
    const norNode = texture(nor);
    composeColorNodeCached(mat, 'arch:concrete:pbr', (baseCol) => Fn(() => {
      const camD = length(positionView);
      const fade = float(1.0).sub(smoothstep(75.0, 230.0, camD));
      // World-space tri-planar UV (~4.2m per tile -> crisp 2.1m architectural poured-concrete panels, ZERO UV stretching!)
      const u = tslArchUV(tslArchBaseUV().mul(0.24));
      const texCol = diffNode.sample(u).rgb;
      // Subtle sun-catching micro-relief from real normal map (X/Y slopes) so concrete pores & tie-holes read crisply!
      const nSample = norNode.sample(u).xyz.mul(2.0).sub(1.0);
      const relief = float(1.0).add(nSample.x.mul(0.16).add(nSample.y.mul(0.18)).mul(fade));
      // Normalize PBR diffuse luminance around neutral architectural grey so walls read as crisp light concrete grey (not muddy dark brown, not pure white/cream!)
      const texLum = dot(texCol, vec3(0.299, 0.587, 0.114));
      const detailGain = clamp(texLum.div(0.28).mul(0.55).add(0.45), 0.72, 1.24);
      const concreteCol = baseCol.mul(mix(float(1.0), detailGain, float(0.88).mul(fade).add(0.12)));
      const groundAO = mix(0.88, 1.0, smoothstep(0.0, 1.8, positionWorld.y));
      return concreteCol.mul(relief).mul(groundAO);
    })());
    composeRoughnessNodeCached(mat, 'archRough:concrete:pbr', (baseR) => Fn(() => {
      const u = tslArchUV(tslArchBaseUV().mul(0.24));
      const rTex = roughNode.sample(u).r;
      return clamp(mix(baseR, rTex, 0.72), 0.56, 0.94);
    })());
  } else if (kind === 'plaster') {
    composeColorNodeCached(mat, 'arch:plaster', (baseCol) => Fn(() => {
      const camD = length(positionView);
      const fade = float(1.0).sub(smoothstep(55.0, 175.0, camD));
      const u = tslArchUV(tslArchBaseUV());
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
    composeRoughnessNodeCached(mat, 'archRough:plaster', (baseR) => Fn(() => {
      const u = tslArchUV(tslArchBaseUV());
      return clamp(baseR.add(tslNoise2(u.mul(4.5)).sub(0.5).mul(0.24)), 0.58, 0.96);
    })());
  } else if (kind === 'stone') {
    composeColorNodeCached(mat, 'arch:stone', (baseCol) => Fn(() => {
      const camD = length(positionView);
      const fade = float(1.0).sub(smoothstep(50.0, 165.0, camD));
      const u = tslArchUV(tslArchBaseUV());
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
    composeRoughnessNodeCached(mat, 'archRough:stone', (baseR) => Fn(() => {
      const u = tslArchUV(tslArchBaseUV());
      return clamp(baseR.add(tslNoise2(u.mul(5.5)).sub(0.5).mul(0.24)), 0.62, 0.98);
    })());
  } else if (kind === 'wood') {
    composeColorNodeCached(mat, 'arch:wood', (baseCol) => Fn(() => {
      const camD = length(positionView);
      const fade = float(1.0).sub(smoothstep(48.0, 150.0, camD));
      const u = tslArchUV(tslArchBaseUV());
      const plankIdx = floor(u.x.div(0.22));
      const plankF = fract(u.x.div(0.22));
      const seam = float(1.0).sub(smoothstep(0.0, 0.065, plankF).mul(smoothstep(0.0, 0.065, float(1.0).sub(plankF))));
      const plankTone = tslHash21(vec2(plankIdx, floor(u.y.div(2.2)))).sub(0.5).mul(0.18);
      const grain = tslNoise2(vec2(u.x.mul(18.0), u.y.mul(1.6).add(plankIdx.mul(3.7)))).sub(0.5).mul(0.18);
      return baseCol.mul(float(1.0).add(plankTone.add(grain).sub(seam.mul(0.26)).mul(fade)));
    })());
    composeRoughnessNodeCached(mat, 'archRough:wood', (baseR) => Fn(() => {
      const u = tslArchUV(tslArchBaseUV());
      return clamp(baseR.add(tslNoise2(vec2(u.x.mul(14.0), u.y.mul(1.5))).sub(0.5).mul(0.24)), 0.48, 0.90);
    })());
  } else if (kind === 'terracotta') {
    composeColorNodeCached(mat, 'arch:terracotta', (baseCol) => Fn(() => {
      const camD = length(positionView);
      const fade = float(1.0).sub(smoothstep(55.0, 170.0, camD));
      const u = tslArchUV(tslArchBaseUV());
      const rib = sin(u.x.mul(19.0)).mul(0.5).add(0.5);
      const courseF = fract(u.y.mul(2.5));
      const overlap = float(1.0).sub(smoothstep(0.0, 0.12, courseF));
      const mottle = tslFbm3(u.mul(1.5)).sub(0.5).mul(0.20);
      return baseCol.mul(float(1.0).add(rib.sub(0.5).mul(0.20).sub(overlap.mul(0.17)).add(mottle).mul(fade)));
    })());
  } else if (kind === 'roof') {
    composeColorNodeCached(mat, 'arch:roof', (baseCol) => Fn(() => {
      const camD = length(positionView);
      const fade = float(1.0).sub(smoothstep(55.0, 170.0, camD));
      const u = tslArchUV(tslArchBaseUV());
      const seamF = fract(u.x.div(0.85));
      const seam = float(1.0).sub(smoothstep(0.0, 0.048, seamF).mul(smoothstep(0.0, 0.048, float(1.0).sub(seamF))));
      const panelTone = tslHash21(vec2(floor(u.x.div(0.85)), floor(u.y.div(2.2)))).sub(0.5).mul(0.14);
      const grain = tslNoise2(u.mul(7.5)).sub(0.5).mul(0.09);
      return baseCol.mul(float(1.0).add(panelTone.add(grain).sub(seam.mul(0.22)).mul(fade)));
    })());
  } else if (kind === 'glass' || kind === 'glass-hq' || kind === 'glass-bank' || kind === 'glass-campus') {
    const isHqParallax = kind === 'glass-hq' || !!mat.userData?.hqInteriorParallax;
    const isBankParallax = kind === 'glass-bank' || !!mat.userData?.bankInteriorParallax;
    const isCampusParallax = kind === 'glass-campus' || !!mat.userData?.campusInteriorParallax;
    if (isHqParallax || isBankParallax) {
      composeColorNodeCached(mat, isHqParallax ? 'arch:glass:hq' : 'arch:glass:bank', (baseCol) => Fn(() => {
        const softGrad = mix(0.88, 1.06, clamp(positionWorld.y.div(26.0), 0.0, 1.0));
        return baseCol.mul(softGrad);
      })());
      mat.outputNode = isHqParallax ? getHqInteriorGlassOutputNode() : getBankInteriorGlassOutputNode();
    } else if (isCampusParallax) {
      composeColorNodeCached(mat, 'arch:glass:campus', (baseCol) => Fn(() => {
        const softGrad = mix(0.88, 1.06, clamp(positionWorld.y.div(26.0), 0.0, 1.0));
        return baseCol.mul(softGrad);
      })());
      mat.outputNode = getCampusInteriorGlassOutputNode();
    } else {
      composeColorNodeCached(mat, 'arch:glass', (baseCol) => Fn(() => {
        const softGrad = mix(0.88, 1.06, clamp(positionWorld.y.div(26.0), 0.0, 1.0));
        return baseCol.mul(softGrad);
      })());
      mat.outputNode = _archGlassOutputNode;
    }
  }

  return mat;
}

/**
 * Replaces `paintedWash(material, glass)` in main.js with cached singleton composable TSL albedo wash
 * (ZERO per-draw UBO updates -> solid 60 FPS!).
 */
export function applyPaintedWashTSL(material, washCfg, sunDirVec) {
  if (globalThis.__ANPHIM_LITE_SHADERS__) return material;
  // Bỏ qua lớp nhuộm vàng/kem paintedWash cho các vật liệu PBR thật!
  const kKind = material?.userData?.archSurfaceApplied;
  if (!material || !(washCfg?.strength > 0) || kKind === 'concrete' || kKind === 'travertine' || kKind === 'anodized' || kKind === 'rooftiles' || kKind === 'fabric' || kKind === 'stucco' || kKind === 'rock' || kKind === 'burlap') return material;
  const mat = ensureNodeMaterial(material);
  const k = washCfg.strength;
  const wc = (washCfg.warmCool ?? 0.07) * k;
  const blotchK = (washCfg.blotch ?? 0.06) * k;
  const strokesK = (washCfg.strokes ?? 0) * k;
  const tintK = (washCfg.tint ?? 0) * k;
  const washKey = `wash:${wc.toFixed(4)}|${blotchK.toFixed(4)}|${strokesK.toFixed(4)}|${tintK.toFixed(4)}|${sunDirVec.x.toFixed(3)},${sunDirVec.y.toFixed(3)},${sunDirVec.z.toFixed(3)}`;

  composeColorNodeCached(mat, washKey, (baseCol) => Fn(() => {
    const sDir = vec3(sunDirVec.x, sunDirVec.y, sunDirVec.z);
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
 * Hoists 3 shared singleton TSL node graphs so all adapted materials of the same category share 1 WGSL pipeline!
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

  // Singleton node graphs (building / tree / road) for 100% WebGPU nodeBuilderCache reuse
  const srcB = materialColor.rgb;
  const lumB = dot(srcB, vec3(0.2126, 0.7152, 0.0722));
  const isGlassB = srcB.b.greaterThan(srcB.r.mul(1.65)).and(srcB.b.greaterThan(srcB.g.mul(1.25))).and(srcB.r.lessThan(0.55));
  const isFrameB = lumB.lessThan(0.065);
  const isTerraB = srcB.r.greaterThan(srcB.g.mul(1.6)).and(srcB.r.greaterThan(srcB.b.mul(1.8))).and(lumB.greaterThan(0.2));
  const bldNodes = {
    colorNode: select(isGlassB, pal.glass.mul(float(0.85).add(lumB.mul(0.25))),
      select(isFrameB, pal.frame,
        select(isTerraB, mix(pal.terracotta, pal.brass, 0.45).mul(float(0.83).add(lumB.mul(0.22))),
          mix(pal.stone, pal.plaster, smoothstep(0.06, 0.30, lumB))))),
    roughnessNode: select(isGlassB, glassRough, select(isFrameB, float(0.45), select(isTerraB, float(0.35), float(0.68)))),
    metalnessNode: select(isGlassB, glassMetal, select(isFrameB, float(0.25), select(isTerraB, float(0.40), float(0.0)))),
    emissiveNode: materialEmissive.add(select(isGlassB, nightWindowGlowTSL, vec3(0.0)))
  };

  const isGreenT = srcB.g.greaterThan(srcB.r.mul(0.92));
  const isWarmT = srcB.r.greaterThan(srcB.g.mul(1.25));
  const treeNodes = {
    colorNode: select(isGreenT, mix(pal.canopyDark, pal.canopyLight, smoothstep(0.10, 0.75, lumB)),
      select(isWarmT, mix(pal.terracotta, pal.brass, 0.35).mul(1.25), pal.soil)),
    roughnessNode: select(isGreenT, float(0.88), select(isWarmT, float(0.72), float(0.95)))
  };

  const isLawnR = srcB.g.greaterThan(srcB.r.mul(1.15)).and(srcB.g.greaterThan(srcB.b.mul(1.1)));
  const isMarkR = lumB.greaterThan(0.65);
  const isStoneR = lumB.greaterThan(0.32);
  const roadNodes = {
    colorNode: select(isLawnR, pal.lawn,
      select(isMarkR, pal.roadMarking,
        select(isStoneR, pal.stone, pal.asphalt.mul(float(0.9).add(lumB.mul(0.5)))))),
    roughnessNode: select(isLawnR, float(0.90), select(isMarkR, float(0.40), select(isStoneR, float(0.82), float(0.88))))
  };

  return function paletteMaterial(original, kind) {
    const m = ensureNodeMaterial(original.clone());
    if (m.map) m.color.set(0xffffff);
    m.roughness = kind === 'building' ? (P.materialTargets?.plaster?.roughness ?? 0.72) : (P.materialTargets?.road?.roughness ?? 0.88);
    m.metalness = kind === 'building' ? 0.05 : 0.0;
    if (kind === 'building') m.shadowSide = T.BackSide;

    if (kind === 'building') {
      m.colorNode = bldNodes.colorNode;
      m.roughnessNode = bldNodes.roughnessNode;
      m.metalnessNode = bldNodes.metalnessNode;
      m.emissiveNode = bldNodes.emissiveNode;
    } else if (kind === 'tree' || kind === 'garden' || kind === 'shrub') {
      m.colorNode = treeNodes.colorNode;
      m.roughnessNode = treeNodes.roughnessNode;
    } else {
      m.colorNode = roadNodes.colorNode;
      m.roughnessNode = roadNodes.roughnessNode;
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
  const uClipY = uniform(1e6);
  const uClipMinY = uniform(-1e6);

  const keepPixel = Fn(() => {
    const keep = float(1.0).toVar();
    If(positionWorld.y.greaterThan(uClipY).or(positionWorld.y.lessThan(uClipMinY)), () => {
      keep.assign(0.0);
    });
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

  // Expose `.userData._sharedHoles` shape (including WebGPU-native TSL horizontal clip planes uClipY / uClipMinY!)
  nm.userData._sharedHoles = {
    uHoles: { value: holeMats },
    uHoleN,
    uClipY,
    uClipMinY
  };
  return nm;
}

// =========================================================================
// HQ SINGLE-SHELL AUTO-CUTOUT (CSG UNION + LIVE WINDOW APERTURE DISCARD)
// Keeps 100% of HQ's original chunkyBox exterior solids (rounded corners,
// roofs, awnings, ledges & hq.json edits) pixel-identical between Day & Night!
// =========================================================================
export const MAX_HQ_CUT_WINS = 28;
export const MAX_HQ_CUT_SOLIDS = 12;

const _uHqNightCutout = uniform(0.0).setGroup(renderGroup);
const _uHqUpperYScale = uniform(1.0).setGroup(renderGroup);
const _uHqInvMatrix = uniform(new T.Matrix4()).setGroup(renderGroup);
const _uHqWinCount = uniform(0, 'int').setGroup(renderGroup);
const _uHqSolidCount = uniform(0, 'int').setGroup(renderGroup);

const _hqWinCenters = Array.from({ length: MAX_HQ_CUT_WINS }, () => new T.Vector4(0, -999, 0, 1));
const _hqWinHalfs = Array.from({ length: MAX_HQ_CUT_WINS }, () => new T.Vector4(0, 0, 0, 0));
const _uHqWinCenters = uniformArray(_hqWinCenters, 'vec4');
const _uHqWinHalfs = uniformArray(_hqWinHalfs, 'vec4');

const _hqSolidMins = Array.from({ length: MAX_HQ_CUT_SOLIDS }, () => new T.Vector4(0, -999, 0, 0));
const _hqSolidMaxs = Array.from({ length: MAX_HQ_CUT_SOLIDS }, () => new T.Vector4(0, -999, 0, 0));
const _uHqSolidMins = uniformArray(_hqSolidMins, 'vec4');
const _uHqSolidMaxs = uniformArray(_hqSolidMaxs, 'vec4');

export const hqNightShellUniformsTSL = (globalThis.__anphimHqNightShellUniformsTSL ||= {
  uHqNightCutout: _uHqNightCutout,
  uHqUpperYScale: _uHqUpperYScale,
  uHqInvMatrix: _uHqInvMatrix,
  uHqWinCount: _uHqWinCount,
  uHqSolidCount: _uHqSolidCount,
  winCenters: _hqWinCenters,
  winHalfs: _hqWinHalfs,
  solidMins: _hqSolidMins,
  solidMaxs: _hqSolidMaxs
});

let _hqNightShellMaskNode = null;
function getHqNightShellMaskNode() {
  if (_hqNightShellMaskNode) return _hqNightShellMaskNode;
  _hqNightShellMaskNode = Fn(() => {
    const keep = float(1.0).toVar();
    If(_uHqNightCutout.greaterThan(0.5), () => {
      // Transform world fragment position & normal into exact raw HQ local space
      const pRaw = _uHqInvMatrix.mul(vec4(positionWorld, 1.0)).xyz;
      const pyUncomp = select(
        pRaw.y.greaterThan(5.55),
        float(5.55).add(pRaw.y.sub(5.55).div(_uHqUpperYScale)),
        pRaw.y
      );
      const p = vec3(pRaw.x, pyUncomp, pRaw.z);

      const nRaw = _uHqInvMatrix.mul(vec4(normalWorld, 0.0)).xyz;
      const nAdjY = select(pRaw.y.greaterThan(5.55), nRaw.y.mul(_uHqUpperYScale), nRaw.y);
      const n = normalize(vec3(nRaw.x, nAdjY, nRaw.z));

      // Rule 1 (CSG Union): Probe 3.5cm outward along surface normal using exact 2D Rounded-Box SDF
      // (chunkyBoxRadius stored in bMin.w) so exterior rounded-corner creases stay 100% solid!
      const q = p.add(n.mul(0.035));

      const towerMinX = float(-9.3).add(q.y.sub(5.55).mul(3.7 / 19.95));
      const inTower = q.y.greaterThan(5.56).and(q.y.lessThan(25.45))
        .and(q.x.greaterThan(towerMinX.add(0.02))).and(q.x.lessThan(2.68))
        .and(q.z.greaterThan(-10.08)).and(q.z.lessThan(2.18));
      If(inTower, () => {
        keep.assign(0.0);
      });

      If(keep.greaterThan(0.5), () => {
        Loop({ start: 0, end: MAX_HQ_CUT_SOLIDS, type: 'int', name: 'si' }, ({ si }) => {
          If(si.lessThan(_uHqSolidCount).and(keep.greaterThan(0.5)), () => {
            const bMin = _uHqSolidMins.element(si);
            const bMax = _uHqSolidMaxs.element(si);
            const cXZ = bMin.xz.add(bMax.xz).mul(0.5);
            const hXZ = bMax.xz.sub(bMin.xz).mul(0.5);
            const rC = bMin.w;
            const dXZ = abs(q.xz.sub(cXZ)).sub(hXZ.sub(rC));
            const sdfXZ = length(max(dXZ, vec2(0.0))).add(min(max(dXZ.x, dXZ.y), float(0.0))).sub(rC);
            const inSolid = sdfXZ.lessThan(0.0)
              .and(q.y.greaterThan(bMin.y)).and(q.y.lessThan(bMax.y));
            If(inSolid, () => {
              keep.assign(0.0);
            });
          });
        });
      });

      // Rule 2 (Auto-Synced Window Apertures): Punch exact window openings ONLY on vertical walls!
      If(keep.greaterThan(0.5).and(abs(n.y).lessThan(0.65)), () => {
        const isZFace = abs(n.z).greaterThan(abs(n.x));
        Loop({ start: 0, end: MAX_HQ_CUT_WINS, type: 'int', name: 'wi' }, ({ wi }) => {
          If(wi.lessThan(_uHqWinCount).and(keep.greaterThan(0.5)), () => {
            const wc = _uHqWinCenters.element(wi);
            const wh = _uHqWinHalfs.element(wi);
            const axisOk = select(wc.w.greaterThan(0.5), isZFace, isZFace.not());
            const insideWin = axisOk
              .and(abs(p.x.sub(wc.x)).lessThan(wh.x))
              .and(abs(p.y.sub(wc.y)).lessThan(wh.y))
              .and(abs(p.z.sub(wc.z)).lessThan(wh.z));
            If(insideWin, () => {
              keep.assign(0.0);
            });
          });
        });
      });
    });
    return keep.greaterThan(0.5);
  })();
  return _hqNightShellMaskNode;
}

/**
 * Applies HQ's single-shell Night Auto-Cutout (CSG Union + live Window Aperture discard)
 * to HQ's exterior travertine solid blocks without affecting any other building.
 */
export function applyHqNightShellCutoutTSL(mat) {
  if (!mat || mat.userData?.hqNightShellCutoutApplied) return mat;
  const nm = ensureNodeMaterial(mat);
  nm.userData = { ...(nm.userData || {}), hqNightShellCutoutApplied: true };
  composeMaskNode(nm, getHqNightShellMaskNode());
  return nm;
}

// =========================================================================
// BANK SINGLE-SHELL AUTO-CUTOUT (2D ROUNDED-BOX SDF CSG UNION + LIVE WINDOWS)
// Keeps 100% of Bank's original exterior Travertine walls, rounded corners,
// portico, Executive Wing & bank.json edits pixel-identical between Day & Night!
// =========================================================================
export const MAX_BANK_CUT_WINS = 18;
export const MAX_BANK_CUT_SOLIDS = 6;

const _uBankNightCutout = uniform(0.0).setGroup(renderGroup);
const _uBankInvMatrix = uniform(new T.Matrix4()).setGroup(renderGroup);
const _uBankWinCount = uniform(0, 'int').setGroup(renderGroup);
const _uBankSolidCount = uniform(0, 'int').setGroup(renderGroup);

const _bankWinCenters = Array.from({ length: MAX_BANK_CUT_WINS }, () => new T.Vector4(0, -999, 0, 1));
const _bankWinHalfs = Array.from({ length: MAX_BANK_CUT_WINS }, () => new T.Vector4(0, 0, 0, 0));
const _uBankWinCenters = uniformArray(_bankWinCenters, 'vec4');
const _uBankWinHalfs = uniformArray(_bankWinHalfs, 'vec4');

const _bankSolidMins = Array.from({ length: MAX_BANK_CUT_SOLIDS }, () => new T.Vector4(0, -999, 0, 0));
const _bankSolidMaxs = Array.from({ length: MAX_BANK_CUT_SOLIDS }, () => new T.Vector4(0, -999, 0, 0));
const _uBankSolidMins = uniformArray(_bankSolidMins, 'vec4');
const _uBankSolidMaxs = uniformArray(_bankSolidMaxs, 'vec4');

export const bankNightShellUniformsTSL = (globalThis.__anphimBankNightShellUniformsTSL ||= {
  uBankNightCutout: _uBankNightCutout,
  uBankInvMatrix: _uBankInvMatrix,
  uBankWinCount: _uBankWinCount,
  uBankSolidCount: _uBankSolidCount,
  winCenters: _bankWinCenters,
  winHalfs: _bankWinHalfs,
  solidMins: _bankSolidMins,
  solidMaxs: _bankSolidMaxs
});

let _bankNightShellMaskNode = null;
function getBankNightShellMaskNode() {
  if (_bankNightShellMaskNode) return _bankNightShellMaskNode;
  _bankNightShellMaskNode = Fn(() => {
    const keep = float(1.0).toVar();
    If(_uBankNightCutout.greaterThan(0.5), () => {
      const p = _uBankInvMatrix.mul(vec4(positionWorld, 1.0)).xyz;
      const n = normalize(_uBankInvMatrix.mul(vec4(normalWorld, 0.0)).xyz);

      // Rule 1 (CSG Union via exact 2D Rounded-Box SDF): seamlessly opens the interior overlap
      // between Bank Main Body & Executive Wing while keeping 100% of exterior rounded corners!
      const q = p.add(n.mul(0.035));
      Loop({ start: 0, end: MAX_BANK_CUT_SOLIDS, type: 'int', name: 'bsi' }, ({ bsi }) => {
        If(bsi.lessThan(_uBankSolidCount).and(keep.greaterThan(0.5)), () => {
          const bMin = _uBankSolidMins.element(bsi);
          const bMax = _uBankSolidMaxs.element(bsi);
          const cXZ = bMin.xz.add(bMax.xz).mul(0.5);
          const hXZ = bMax.xz.sub(bMin.xz).mul(0.5);
          const rC = bMin.w;
          const dXZ = abs(q.xz.sub(cXZ)).sub(hXZ.sub(rC));
          const sdfXZ = length(max(dXZ, vec2(0.0))).add(min(max(dXZ.x, dXZ.y), float(0.0))).sub(rC);
          const inSolid = sdfXZ.lessThan(0.0)
            .and(q.y.greaterThan(bMin.y)).and(q.y.lessThan(bMax.y));
          If(inSolid, () => {
            keep.assign(0.0);
          });
        });
      });

      // Rule 2 (Live Window Apertures): punch exact window openings ONLY on vertical walls!
      If(keep.greaterThan(0.5).and(abs(n.y).lessThan(0.65)), () => {
        const isZFace = abs(n.z).greaterThan(abs(n.x));
        Loop({ start: 0, end: MAX_BANK_CUT_WINS, type: 'int', name: 'bwi' }, ({ bwi }) => {
          If(bwi.lessThan(_uBankWinCount).and(keep.greaterThan(0.5)), () => {
            const wc = _uBankWinCenters.element(bwi);
            const wh = _uBankWinHalfs.element(bwi);
            const axisOk = select(wc.w.greaterThan(0.5), isZFace, isZFace.not());
            const insideWin = axisOk
              .and(abs(p.x.sub(wc.x)).lessThan(wh.x))
              .and(abs(p.y.sub(wc.y)).lessThan(wh.y))
              .and(abs(p.z.sub(wc.z)).lessThan(wh.z));
            If(insideWin, () => {
              keep.assign(0.0);
            });
          });
        });
      });
    });
    return keep.greaterThan(0.5);
  })();
  return _bankNightShellMaskNode;
}

/**
 * Applies Bank's single-shell Night Auto-Cutout (CSG Union + live Window Aperture discard)
 * strictly to Bank's 2 exterior solid blocks without affecting any other building.
 */
export function applyBankNightShellCutoutTSL(mat) {
  if (!mat || mat.userData?.bankNightShellCutoutApplied) return mat;
  const nm = ensureNodeMaterial(mat);
  nm.userData = { ...(nm.userData || {}), bankNightShellCutoutApplied: true };
  composeMaskNode(nm, getBankNightShellMaskNode());
  return nm;
}

// =========================================================================
// SHARED CAMPUS BUILDINGS SINGLE-SHELL WINDOW AUTO-CUTOUT (ALL OTHER CAMPUS BUILDINGS!)
// 1 SINGLE WebGPU pipeline shared across Telegram, Hermes, Supabase, Oracle,
// AI Team, Documents, Drive, Google & Project buildings via per-material slice uniforms!
// =========================================================================
export const MAX_CAMPUS_CUT_WINS = 256;

const _campusWinCenters = Array.from({ length: MAX_CAMPUS_CUT_WINS }, () => new T.Vector4(0, -999, 0, 1));
const _campusWinHalfs = Array.from({ length: MAX_CAMPUS_CUT_WINS }, () => new T.Vector4(0, 0, 0, 0));
const _uCampusWinCenters = uniformArray(_campusWinCenters, 'vec4');
const _uCampusWinHalfs = uniformArray(_campusWinHalfs, 'vec4');

export const campusNightShellUniformsTSL = (globalThis.__anphimCampusNightShellUniformsTSL ||= {
  winCenters: _campusWinCenters,
  winHalfs: _campusWinHalfs,
  allocatedCount: 0
});

const _campusCutActiveRef = materialReference('userData.campusCutActive', 'float');
const _campusCutStartRef = materialReference('userData.campusCutStart', 'float');
const _campusCutEndRef = materialReference('userData.campusCutEnd', 'float');

let _campusNightShellMaskNode = null;
function getCampusNightShellMaskNode() {
  if (_campusNightShellMaskNode) return _campusNightShellMaskNode;
  _campusNightShellMaskNode = Fn(() => {
    const keep = float(1.0).toVar();
    If(_campusCutActiveRef.greaterThan(0.5).and(abs(normalWorld.y).lessThan(0.65)), () => {
      const startI = int(_campusCutStartRef);
      const endI = int(_campusCutEndRef);
      Loop({ start: 0, end: 32, type: 'int', name: 'ci' }, ({ ci }) => {
        const cwi = startI.add(ci);
        If(cwi.lessThan(endI).and(keep.greaterThan(0.5)), () => {
          const wc = _uCampusWinCenters.element(cwi);
          const wh = _uCampusWinHalfs.element(cwi);
          const dx = positionWorld.x.sub(wc.x);
          const dy = positionWorld.y.sub(wc.y);
          const dz = positionWorld.z.sub(wc.z);
          const cY = wc.w;
          const sY = wh.w;
          // World -> Building-local inverse Y rotation R(-rotY)
          const lx = dx.mul(cY).sub(dz.mul(sY));
          const lz = dx.mul(sY).add(dz.mul(cY));
          const nlx = normalWorld.x.mul(cY).sub(normalWorld.z.mul(sY));
          const nlz = normalWorld.x.mul(sY).add(normalWorld.z.mul(cY));
          const isZFaceLocal = abs(nlz).greaterThan(abs(nlx));
          const axisOk = select(wh.y.greaterThan(0.0), isZFaceLocal, isZFaceLocal.not());
          const insideWin = axisOk
            .and(abs(lx).lessThan(wh.x))
            .and(abs(dy).lessThan(abs(wh.y)))
            .and(abs(lz).lessThan(wh.z));
          If(insideWin, () => {
            keep.assign(0.0);
          });
        });
      });
    });
    return keep.greaterThan(0.5);
  })();
  return _campusNightShellMaskNode;
}

/**
 * Applies shared Campus single-shell Night Window Auto-Cutout to a building's exterior wall material
 * (1 single compiled WebGPU pipeline shared across all Campus buildings!).
 */
export function applyCampusNightShellCutoutTSL(mat, startIdx = 0, endIdx = 0) {
  if (!mat) return mat;
  const nm = ensureNodeMaterial(mat);
  nm.userData = {
    ...(nm.userData || {}),
    noDedup: true,
    campusNightShellCutoutApplied: true,
    campusCutActive: 0.0,
    campusCutStart: startIdx,
    campusCutEnd: endIdx
  };
  composeMaskNode(nm, getCampusNightShellMaskNode());
  return nm;
}
