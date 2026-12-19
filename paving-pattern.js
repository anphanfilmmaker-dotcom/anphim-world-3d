// Lưới gạch lát cho sân cam (theo ảnh tham chiếu): hoạ tiết thủ tục theo toạ độ world nên khớp liền mạch
// giữa terrain và các mesh sân, không cần UV hay file texture.
// Bật/tắt và chỉnh qua campus-palette.json → "paving" ({tiles, tileSize, courtStrength, walkStrength}).
export function applyCampusPaving(P, courtMaterial, walkMaterial) {
  const cfg = P?.paving;
  if (!cfg?.tiles) return;
  applyPavingTiles(courtMaterial, cfg.tileSize, cfg.courtStrength);
  applyPavingTiles(walkMaterial, cfg.tileSize, cfg.walkStrength);
}

function applyPavingTiles(material, tile = 1.5, strength = .2) {
  if (!material || material.userData.pavingTiles || !(strength > 0) || !(tile > 0)) return material;
  material.userData.pavingTiles = true;
  const prev = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    prev?.call(material, shader, renderer);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vPavingXZ;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvPavingXZ = (modelMatrix * vec4(transformed, 1.0)).xz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vPavingXZ;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        {
          vec2 pv = vPavingXZ / ${tile.toFixed(3)};
          vec2 edge = abs(fract(pv) - 0.5);
          float aa = fwidth(pv.x) + fwidth(pv.y);
          float joint = smoothstep(0.46 - aa, 0.46 + aa, max(edge.x, edge.y)) * clamp(1.0 - aa * 3.0, 0.0, 1.0);
          vec2 id = floor(pv);
          float shade = fract(sin(dot(id, vec2(12.9898, 78.233))) * 43758.5453);
          diffuseColor.rgb *= (1.0 - ${strength.toFixed(3)} * joint) * (0.965 + 0.07 * shade);
        }`);
  };
  material.customProgramCacheKey = () => 'paving-tiles-' + tile + '-' + strength;
  material.needsUpdate = true;
  return material;
}

/**
 * Cities: Skylines-style Arc-Length UV walkway shader:
 * - Outer stone curb borders along vWalkUv.x (< 0.135 and > 0.865) with 0.9m curb joints
 * - Running-bond stone pavers following vWalkUv.y (cumulative arc-length in meters)
 */
export function applyWalkwayRibbonPaving(material, borderColor = '#f2eee0', paverLen = 0.72, strength = 0.24) {
  if (!material || material.userData.walkwayRibbonPaving) return material;
  material.userData.walkwayRibbonPaving = true;
  let hexNum = 0xf2eee0;
  if (typeof borderColor === 'number' && Number.isFinite(borderColor)) {
    hexNum = borderColor;
  } else if (typeof borderColor === 'string') {
    const parsed = parseInt(borderColor.replace('#', ''), 16);
    if (Number.isFinite(parsed)) hexNum = parsed;
  }
  const toLin = (c) => Math.pow(c / 255, 2.2).toFixed(4);
  const r = toLin((hexNum >> 16) & 255);
  const g = toLin((hexNum >> 8) & 255);
  const b = toLin(hexNum & 255);
  const prev = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    prev?.call(material, shader, renderer);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vWalkUv;\nvarying vec2 vWalkWorldXZ;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvWalkUv = uv;\nvWalkWorldXZ = (modelMatrix * vec4(transformed, 1.0)).xz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec2 vWalkUv;
varying vec2 vWalkWorldXZ;
float walkHash21(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}
float walkNoise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(walkHash21(i), walkHash21(i + vec2(1.0, 0.0)), u.x),
    mix(walkHash21(i + vec2(0.0, 1.0)), walkHash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        {
          float edgeDist = min(vWalkUv.x, 1.0 - vWalkUv.x);
          float curbW = 0.13;
          float aaEdge = max(fwidth(edgeDist), 0.004);
          float inInner = smoothstep(curbW - aaEdge, curbW + aaEdge, edgeDist);

          // Seamless World-XZ speckled stone/concrete grain (zero radial/junction seams!)
          float fw = fwidth(vWalkWorldXZ.x) + fwidth(vWalkWorldXZ.y);
          float detailFade = clamp(1.0 - fw * 4.5, 0.0, 1.0);
          float cloud = walkNoise2(vWalkWorldXZ * 0.75) * 0.62 + walkNoise2(vWalkWorldXZ * 2.1) * 0.38;
          float medGrain = walkNoise2(vWalkWorldXZ * 11.5);
          float fineSpeck = walkNoise2(vWalkWorldXZ * 34.0);
          float microDot = walkHash21(floor(vWalkWorldXZ * 48.0));
          float stoneTex = 0.955
            + 0.075 * (cloud - 0.5)
            + 0.085 * (medGrain - 0.5) * clamp(0.35 + 0.65 * detailFade, 0.0, 1.0)
            + 0.095 * (fineSpeck - 0.5) * detailFade
            + 0.070 * (microDot - 0.5) * detailFade;

          // Curb stones along outer edges: smaller 0.42m blocks, crisp joints, and two-sided 3D depth shading
          float curbV = vWalkUv.y / 0.42;
          float aaCurbV = max(fwidth(curbV), 0.005);
          float curbJoint = smoothstep(0.43 - aaCurbV, 0.43 + aaCurbV, abs(fract(curbV) - 0.5)) * clamp(1.0 - aaCurbV * 2.2, 0.0, 1.0);
          float curbStoneId = walkHash21(vec2(floor(curbV), step(0.5, vWalkUv.x) * 7.0));

          // Two-sided depth profile across curb width (0 = outer grass edge, 1 = inner walkway edge)
          float cPos = clamp(edgeDist / curbW, 0.0, 1.0);
          float outerDrop = smoothstep(0.0, 0.34, cPos);
          float topCrown = 1.0 + 0.04 * smoothstep(0.25, 0.55, cPos) * (1.0 - smoothstep(0.75, 1.0, cPos));
          float curbRelief = mix(0.66, 1.0, outerDrop) * topCrown;

          vec3 curbCol = vec3(${r}, ${g}, ${b})
            * mix(1.0, stoneTex, 0.70)
            * (0.93 + 0.12 * curbStoneId)
            * (1.0 - 0.30 * curbJoint)
            * curbRelief;

          // Inner walkway preserves exact base color (#d4d2c5) with natural speckled stone grain
          vec3 innerCol = diffuseColor.rgb * stoneTex;

          // Deep shadow groove where curb steps down onto the inner walkway
          float innerSeam = exp(-pow((edgeDist - curbW) / 0.010, 2.0)) * 0.30;
          float innerCastShadow = exp(-pow(max(0.0, edgeDist - curbW) / 0.028, 2.0)) * step(curbW, edgeDist) * 0.16;
          diffuseColor.rgb = mix(curbCol, innerCol, inInner) * (1.0 - innerSeam - innerCastShadow);
        }`);
  };
  material.customProgramCacheKey = () => 'walkway-ribbon-stone-v3-' + hexNum;
  material.needsUpdate = true;
  return material;
}

/**
 * Seamless World-XZ speckled stone grain for stairs/risers matching walkway material.
 */
export function applyStoneGrain(material, strength = 1.0) {
  if (!material || material.userData.stoneGrain) return material;
  material.userData.stoneGrain = true;
  const prev = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    prev?.call(material, shader, renderer);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vStoneWorldPos;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvStoneWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 vStoneWorldPos;
float sgHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }
float sgNoise(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(sgHash(i), sgHash(i + vec2(1.0, 0.0)), u.x), mix(sgHash(i + vec2(0.0, 1.0)), sgHash(i + vec2(1.0, 1.0)), u.x), u.y);
}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        {
          vec2 wp = vStoneWorldPos.xz + vStoneWorldPos.y * 0.37;
          float fw = fwidth(wp.x) + fwidth(wp.y);
          float fade = clamp(1.0 - fw * 1.8, 0.20, 1.0);
          float macroWear = sgNoise(wp * 0.20);
          float cloud = sgNoise(wp * 0.75) * 0.60 + sgNoise(wp * 2.1) * 0.40;
          float med = sgNoise(wp * 8.5);
          float fine = sgNoise(wp * 24.0);
          float micro = sgHash(floor(wp * 54.0));
          float lum = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
          // Dark asphalt: coarse mineral aggregate grit + realistic traffic wear streaks
          // Light stone/stairs: carved architectural sandstone blocks + crisp grout joints
          float isDark = 1.0 - smoothstep(0.18, 0.38, lum);
          float grain = 0.97 + ${strength.toFixed(2)} * (
            0.18 * (macroWear - 0.5)
            + 0.17 * (cloud - 0.5)
            + 0.22 * (med - 0.5) * clamp(0.45 + 0.55 * fade, 0.0, 1.0)
            + 0.26 * (fine - 0.5) * fade
            + (0.20 + 0.14 * isDark) * (micro - 0.5) * fade
          );
          vec3 tintShift = mix(vec3(0.95, 0.97, 1.02), vec3(1.05, 1.01, 0.93), macroWear);
          diffuseColor.rgb *= grain * mix(vec3(1.0), tintShift, 0.50);
          if (isDark < 0.5) {
            // Crisp staggered stone stair/paver block joints (0.90m x 0.52m)
            float pRow = floor(vStoneWorldPos.z / 0.52);
            vec2 pCell = vec2(vStoneWorldPos.x / 0.90 + mod(pRow, 2.0) * 0.5, vStoneWorldPos.z / 0.52);
            vec2 pf = fract(pCell);
            float tileTone = (sgHash(floor(pCell)) - 0.5) * 0.11 * fade;
            float seam = (1.0 - smoothstep(0.0, 0.028, min(pf.x, 1.0 - pf.x)))
                       + (1.0 - smoothstep(0.0, 0.042, min(pf.y, 1.0 - pf.y)));
            diffuseColor.rgb *= (1.0 + tileTone) * (1.0 - clamp(seam, 0.0, 1.0) * 0.17 * fade);
          }
        }`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        {
          float rWear = sgNoise(vStoneWorldPos.xz * 0.32);
          float rFine = sgNoise(vStoneWorldPos.xz * 8.5);
          roughnessFactor = clamp(roughnessFactor + (rWear - 0.5) * 0.22 + (rFine - 0.5) * 0.12, 0.52, 0.98);
        }`);
  };
  material.customProgramCacheKey = () => 'stone-grain-' + strength;
  material.needsUpdate = true;
  return material;
}

/**
 * Unified 2D Smooth-Min SDF Walkway Shader:
 * - Zero overlapping triangles, zero z-fighting, zero internal curb seams anywhere on the map.
 * - Reads R=sdf (meters), G/B=sin/cos of 0.42m curb stone phase, A=openMask (stairs/doors).
 */
export function applyWalkwaySDFMaterial(material, sdfTexture, sdfRange = 1.6, borderColor = '#b3ac9a') {
  if (!material) return material;
  let hexNum = 0xb3ac9a;
  if (typeof borderColor === 'number' && Number.isFinite(borderColor)) {
    hexNum = borderColor;
  } else if (typeof borderColor === 'string') {
    const parsed = parseInt(borderColor.replace('#', ''), 16);
    if (Number.isFinite(parsed)) hexNum = parsed;
  }
  const toLin = (c) => Math.pow(c / 255, 2.2).toFixed(4);
  const r = toLin((hexNum >> 16) & 255);
  const g = toLin((hexNum >> 8) & 255);
  const b = toLin(hexNum & 255);

  if (material.userData.walkwaySdfUniforms) {
    material.userData.walkwaySdfUniforms.uWalkSdfMap.value = sdfTexture;
    material.userData.walkwaySdfUniforms.uWalkSdfRange.value = sdfRange;
    return material;
  }

  const uniforms = {
    uWalkSdfMap: { value: sdfTexture },
    uWalkSdfRange: { value: sdfRange }
  };
  material.userData.walkwaySdfUniforms = uniforms;

  const prev = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    prev?.call(material, shader, renderer);
    shader.uniforms.uWalkSdfMap = uniforms.uWalkSdfMap;
    shader.uniforms.uWalkSdfRange = uniforms.uWalkSdfRange;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vSdfUv;\nvarying vec2 vSdfWorldXZ;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvSdfUv = uv;\nvSdfWorldXZ = (modelMatrix * vec4(transformed, 1.0)).xz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
uniform sampler2D uWalkSdfMap;
uniform float uWalkSdfRange;
varying vec2 vSdfUv;
varying vec2 vSdfWorldXZ;
float sdfHash21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }
float sdfNoise2(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(sdfHash21(i), sdfHash21(i + vec2(1.0, 0.0)), u.x),
    mix(sdfHash21(i + vec2(0.0, 1.0)), sdfHash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        {
          vec4 sdfTex = texture2D(uWalkSdfMap, vSdfUv);
          float sdf = (sdfTex.r * 2.0 - 1.0) * uWalkSdfRange;
          if (sdf > 0.0) discard;

          float distFromEdge = -sdf;
          float openMask = sdfTex.a;
          float curbW = 0.28 * (1.0 - smoothstep(0.30, 0.70, openMask));
          float aaEdge = max(fwidth(distFromEdge), 0.008);
          float inInner = smoothstep(curbW - aaEdge, curbW + aaEdge, distFromEdge);

          // Seamless World-XZ tactile architectural stone paver tiles + sandstone speckle across ALL walkways & plazas!
          float fw = fwidth(vSdfWorldXZ.x) + fwidth(vSdfWorldXZ.y);
          float detailFade = clamp(1.0 - fw * 1.9, 0.18, 1.0);
          float cloud = sdfNoise2(vSdfWorldXZ * 0.65) * 0.62 + sdfNoise2(vSdfWorldXZ * 1.9) * 0.38;
          float medGrain = sdfNoise2(vSdfWorldXZ * 9.0);
          float fineSpeck = sdfNoise2(vSdfWorldXZ * 26.0);
          float microDot = sdfHash21(floor(vSdfWorldXZ * 46.0));
          float stoneTex = 0.97
            + 0.14 * (cloud - 0.5)
            + 0.18 * (medGrain - 0.5) * clamp(0.45 + 0.55 * detailFade, 0.0, 1.0)
            + 0.20 * (fineSpeck - 0.5) * detailFade
            + 0.14 * (microDot - 0.5) * detailFade;

          // Running-bond travertine/sandstone plaza paver blocks (0.82m x 0.46m staggered masonry!)
          float pRow = floor(vSdfWorldXZ.y / 0.46);
          vec2 pCell = vec2(vSdfWorldXZ.x / 0.82 + mod(pRow, 2.0) * 0.5, vSdfWorldXZ.y / 0.46);
          vec2 pId = floor(pCell);
          vec2 pf = fract(pCell);
          float aaPaver = clamp(fw * 1.4, 0.014, 0.14);
          float jX = smoothstep(0.025 - aaPaver, 0.025 + aaPaver, min(pf.x, 1.0 - pf.x));
          float jY = smoothstep(0.042 - aaPaver, 0.042 + aaPaver, min(pf.y, 1.0 - pf.y));
          float paverJoint = (1.0 - jX * jY) * detailFade;
          float paverTone = 0.935 + 0.13 * sdfHash21(pId);
          vec3 paverWarm = mix(vec3(0.97, 0.98, 1.01), vec3(1.03, 1.00, 0.95), sdfHash21(pId + 19.3));

          // Curb stones (0.42m) from wrap-free sin/cos phase
          float sAng = sdfTex.g * 2.0 - 1.0;
          float cAng = sdfTex.b * 2.0 - 1.0;
          float stonePhase = atan(sAng, cAng) / 6.2831853 + 0.5;
          float deriv = clamp((fwidth(sAng) + fwidth(cAng)) * 0.24, 0.012, 0.18);
          float distToJoint = min(stonePhase, 1.0 - stonePhase);
          float curbJoint = (1.0 - smoothstep(0.045 - deriv, 0.045 + deriv, distToJoint)) * clamp(1.0 - deriv * 3.5, 0.0, 1.0);
          float curbTone = 0.92 + 0.15 * sdfHash21(floor(vSdfWorldXZ * 2.4));

          // Grounded 3D curb depth profile with dark soil-contact AO right where beveled curb meets lawn
          float cPos = clamp(distFromEdge / max(curbW, 0.001), 0.0, 1.0);
          float outerDrop = smoothstep(0.0, 0.38, cPos);
          float topCrown = 1.0 + 0.05 * smoothstep(0.25, 0.55, cPos) * (1.0 - smoothstep(0.75, 1.0, cPos));
          float curbRelief = mix(0.48, 1.0, outerDrop) * topCrown;

          vec3 curbCol = vec3(${r}, ${g}, ${b})
            * mix(1.0, stoneTex, 0.78)
            * curbTone
            * (1.0 - 0.34 * curbJoint)
            * curbRelief;

          vec3 innerCol = diffuseColor.rgb * stoneTex * paverTone * paverWarm * (1.0 - 0.21 * paverJoint);

          float hasCurb = step(0.05, curbW);
          float innerSeam = exp(-pow((distFromEdge - curbW) / 0.022, 2.0)) * 0.32 * hasCurb;
          float innerCastShadow = exp(-pow(max(0.0, distFromEdge - curbW) / 0.065, 2.0)) * step(curbW, distFromEdge) * 0.18 * hasCurb;
          diffuseColor.rgb = mix(curbCol, innerCol, inInner) * (1.0 - innerSeam - innerCastShadow);
        }`);
  };
  material.customProgramCacheKey = () => 'walkway-sdf-v1-' + hexNum;
  material.needsUpdate = true;
  return material;
}

/**
 * Unified 2D Smooth-Min SDF Car Road Shader:
 * - Outer sidewalk + raised stone curb lip (0..0.95m) with 0.65m slab joints
 * - Tactile World-XZ speckled asphalt roadway (> 0.95m)
 * - Continuous white edge lines + dashed white center lane stripes that auto-hide inside junctions
 */
export function applyCarRoadSDFMaterial(material, sdfTexture, sdfRange = 3.5, sidewalkW = 0.95, opts = {}) {
  if (!material) return material;
  const parseLin = (hexStr, fallback) => {
    let n = fallback;
    if (typeof hexStr === 'number' && Number.isFinite(hexStr)) n = hexStr;
    else if (typeof hexStr === 'string') {
      const p = parseInt(hexStr.replace('#', ''), 16);
      if (Number.isFinite(p)) n = p;
    }
    return [
      Math.pow(((n >> 16) & 255) / 255, 2.2).toFixed(4),
      Math.pow(((n >> 8) & 255) / 255, 2.2).toFixed(4),
      Math.pow((n & 255) / 255, 2.2).toFixed(4)
    ];
  };
  const sw = parseLin(opts.sidewalkColor, 0xd8d3c5);
  const cb = parseLin(opts.curbColor, 0xb3ac9a);
  const mk = parseLin(opts.markingColor, 0xefe7d1);

  if (material.userData.carRoadSdfUniforms) {
    material.userData.carRoadSdfUniforms.uCarSdfMap.value = sdfTexture;
    material.userData.carRoadSdfUniforms.uCarSdfRange.value = sdfRange;
    material.userData.carRoadSdfUniforms.uCarSidewalkW.value = sidewalkW;
    return material;
  }

  const uniforms = {
    uCarSdfMap: { value: sdfTexture },
    uCarSdfRange: { value: sdfRange },
    uCarSidewalkW: { value: sidewalkW }
  };
  material.userData.carRoadSdfUniforms = uniforms;

  const prev = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    prev?.call(material, shader, renderer);
    shader.uniforms.uCarSdfMap = uniforms.uCarSdfMap;
    shader.uniforms.uCarSdfRange = uniforms.uCarSdfRange;
    shader.uniforms.uCarSidewalkW = uniforms.uCarSidewalkW;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vCarSdfUv;\nvarying vec2 vCarWorldXZ;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvCarSdfUv = uv;\nvCarWorldXZ = (modelMatrix * vec4(transformed, 1.0)).xz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
uniform sampler2D uCarSdfMap;
uniform float uCarSdfRange;
uniform float uCarSidewalkW;
varying vec2 vCarSdfUv;
varying vec2 vCarWorldXZ;
float carHash21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }
float carNoise2(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(carHash21(i), carHash21(i + vec2(1.0, 0.0)), u.x),
    mix(carHash21(i + vec2(0.0, 1.0)), carHash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        {
          vec4 sdfTex = texture2D(uCarSdfMap, vCarSdfUv);
          float sdf = (sdfTex.r * 2.0 - 1.0) * uCarSdfRange;
          if (sdf > 0.0) discard;

          float distFromEdge = -sdf;
          float swW = uCarSidewalkW;
          float curbLipStart = swW - 0.22;
          float aaDist = max(fwidth(distFromEdge), 0.012);

          // Rich tactile weathered asphalt aggregate + sunlit wear patches + tire track patina!
          float fw = fwidth(vCarWorldXZ.x) + fwidth(vCarWorldXZ.y);
          float detailFade = clamp(1.0 - fw * 1.9, 0.18, 1.0);
          float macroPatina = carNoise2(vCarWorldXZ * 0.18);
          float cloud = carNoise2(vCarWorldXZ * 0.65) * 0.6 + carNoise2(vCarWorldXZ * 2.1) * 0.4;
          float medG = carNoise2(vCarWorldXZ * 9.5);
          float fineG = carNoise2(vCarWorldXZ * 28.0);
          float microG = carHash21(floor(vCarWorldXZ * 58.0));
          float grain = 0.96
            + 0.16 * (macroPatina - 0.5)
            + 0.15 * (cloud - 0.5)
            + 0.22 * (medG - 0.5) * clamp(0.45 + 0.55 * detailFade, 0.0, 1.0)
            + 0.26 * (fineG - 0.5) * detailFade
            + 0.22 * (microG - 0.5) * detailFade;

          // Wrap-free sin/cos phase (2.6m lane dash period; 4x = 0.65m sidewalk slab joints)
          float sAng = sdfTex.g * 2.0 - 1.0;
          float cAng = sdfTex.b * 2.0 - 1.0;
          float dashPhase = atan(sAng, cAng) / 6.2831853 + 0.5;
          float slabPhase = fract(dashPhase * 4.0);
          float deriv = clamp((fwidth(sAng) + fwidth(cAng)) * 0.35, 0.015, 0.20);
          float slabDist = min(slabPhase, 1.0 - slabPhase);
          float slabJoint = (1.0 - smoothstep(0.045 - deriv, 0.045 + deriv, slabDist)) * clamp(1.0 - deriv * 3.0, 0.0, 1.0);
          float slabTone = 0.93 + 0.13 * carHash21(vec2(floor(vCarWorldXZ.x * 1.5), floor(vCarWorldXZ.y * 1.5)));

          // 1. Sidewalk & raised curb lip (0 .. swW)
          float outerDrop = smoothstep(0.0, 0.14, distFromEdge);
          float inCurbLip = smoothstep(curbLipStart - aaDist, curbLipStart + aaDist, distFromEdge);
          vec3 swBase = mix(vec3(${sw[0]}, ${sw[1]}, ${sw[2]}), vec3(${cb[0]}, ${cb[1]}, ${cb[2]}), inCurbLip);
          vec3 sidewalkCol = swBase * mix(1.0, grain, 0.78) * slabTone * (1.0 - 0.28 * slabJoint) * mix(0.68, 1.0, outerDrop);

          // 2. Weathered asphalt roadway (> swW) with subtle tire-track polish & shoulder dust
          float roadD = max(0.0, distFromEdge - swW);
          float tireTrack = exp(-pow((roadD - 1.25) / 0.52, 2.0)) * 0.14;
          float shoulderDust = exp(-roadD * 1.65) * 0.14;
          vec3 asphaltTint = mix(vec3(0.95, 0.97, 1.02), vec3(1.06, 1.02, 0.94), clamp(macroPatina + shoulderDust, 0.0, 1.0));
          vec3 asphaltCol = diffuseColor.rgb * grain * asphaltTint * (1.0 - tireTrack);
          // Slightly weathered white road markings (natural aggregate peeking through paint!)
          float paintWear = 0.84 + 0.16 * medG;
          float edgeLine = smoothstep(swW + 0.14 - aaDist, swW + 0.14 + aaDist, distFromEdge)
            * (1.0 - smoothstep(swW + 0.24 - aaDist, swW + 0.24 + aaDist, distFromEdge));
          float laneMask = sdfTex.a;
          float dashOn = smoothstep(0.06, 0.10, dashPhase) * (1.0 - smoothstep(0.52, 0.56, dashPhase));
          float centerStripe = smoothstep(0.35, 0.65, laneMask) * dashOn;
          vec3 markCol = vec3(${mk[0]}, ${mk[1]}, ${mk[2]}) * paintWear;
          asphaltCol = mix(asphaltCol, markCol, clamp(edgeLine * 0.84 + centerStripe * 0.92, 0.0, 1.0));

          // 3. Blend sidewalk -> asphalt with crisp curb drop shadow
          float inAsphalt = smoothstep(swW - aaDist, swW + aaDist, distFromEdge);
          float curbGroove = exp(-pow((distFromEdge - swW) / 0.035, 2.0)) * 0.36;
          float curbCast = exp(-pow(max(0.0, distFromEdge - swW) / 0.12, 2.0)) * step(swW, distFromEdge) * 0.22;
          diffuseColor.rgb = mix(sidewalkCol, asphaltCol, inAsphalt) * (1.0 - curbGroove - curbCast);
        }`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        {
          float rMacro = carNoise2(vCarWorldXZ * 0.28);
          float rFine = carNoise2(vCarWorldXZ * 9.0);
          roughnessFactor = clamp(roughnessFactor + (rMacro - 0.5) * 0.26 + (rFine - 0.5) * 0.14, 0.50, 0.98);
        }`);
  };
  material.customProgramCacheKey = () => 'car-road-sdf-v1';
  material.needsUpdate = true;
  return material;
}

/**
 * Feathered 2D Smooth-Min SDF Junction Collar Shader for District & Access Roads:
 * - Fills missing Y-junction, 4-way cross, and bridge-landing sidewalk corners seamlessly.
 * - Matches exact district asphalt & sidewalk colors and feathers invisibly onto straight runs.
 */
export function applyDistrictJunctionSDFMaterial(material, sdfTexture, sdfRange = 3.5, sidewalkHex = 0xc3bdb0, curbHex = 0xb9bec4) {
  if (!material) return material;
  const toLin = (hex) => [
    Math.pow(((hex >> 16) & 255) / 255, 2.2).toFixed(4),
    Math.pow(((hex >> 8) & 255) / 255, 2.2).toFixed(4),
    Math.pow((hex & 255) / 255, 2.2).toFixed(4)
  ];
  const sw = toLin(sidewalkHex);
  const cb = toLin(curbHex);
  material.transparent = true;
  material.depthWrite = false;
  material.polygonOffset = true;
  material.polygonOffsetFactor = -4;
  material.polygonOffsetUnits = -4;

  const uniforms = {
    uDistSdfMap: { value: sdfTexture },
    uDistSdfRange: { value: sdfRange }
  };
  const prev = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    prev?.call(material, shader, renderer);
    shader.uniforms.uDistSdfMap = uniforms.uDistSdfMap;
    shader.uniforms.uDistSdfRange = uniforms.uDistSdfRange;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vDistSdfUv;\nvarying vec3 vDistWorldPos;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvDistSdfUv = uv;\nvDistWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
uniform sampler2D uDistSdfMap;
uniform float uDistSdfRange;
varying vec2 vDistSdfUv;
varying vec3 vDistWorldPos;
float djHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }
float djNoise(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(djHash(i), djHash(i + vec2(1.0, 0.0)), u.x), mix(djHash(i + vec2(0.0, 1.0)), djHash(i + vec2(1.0, 1.0)), u.x), u.y);
}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        {
          vec4 t = texture2D(uDistSdfMap, vDistSdfUv);
          float dOuter = (t.r * 2.0 - 1.0) * uDistSdfRange;
          float dAsph = (t.g * 2.0 - 1.0) * uDistSdfRange;
          float feather = t.b;
          if (dOuter > 0.0 || feather < 0.02) discard;

          // Match applyStoneGrain(..., 0.75) PIXEL-FOR-PIXEL in World-XYZ so junctions have ZERO flat seam!
          vec2 wp = vDistWorldPos.xz + vDistWorldPos.y * 0.37;
          float fw = fwidth(wp.x) + fwidth(wp.y);
          float fade = clamp(1.0 - fw * 1.8, 0.20, 1.0);
          float macroWear = djNoise(wp * 0.20);
          float cloud = djNoise(wp * 0.75) * 0.60 + djNoise(wp * 2.1) * 0.40;
          float med = djNoise(wp * 8.5);
          float fine = djNoise(wp * 24.0);
          float micro = djHash(floor(wp * 54.0));
          float lum = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
          float isDark = 1.0 - smoothstep(0.18, 0.38, lum);
          float grain = 0.97 + 0.75 * (
            0.18 * (macroWear - 0.5)
            + 0.17 * (cloud - 0.5)
            + 0.22 * (med - 0.5) * clamp(0.45 + 0.55 * fade, 0.0, 1.0)
            + 0.26 * (fine - 0.5) * fade
            + (0.20 + 0.14 * isDark) * (micro - 0.5) * fade
          );
          vec3 tintShift = mix(vec3(0.95, 0.97, 1.02), vec3(1.05, 1.01, 0.93), macroWear);
          vec3 asphaltCol = diffuseColor.rgb * grain * mix(vec3(1.0), tintShift, 0.50);

          float aa = max(fwidth(dAsph), 0.015);
          float inAsphalt = 1.0 - smoothstep(-aa, aa, dAsph);
          float inCurbLip = (1.0 - smoothstep(0.18 - aa, 0.18 + aa, dAsph)) * (1.0 - inAsphalt);
          vec3 swCol = mix(vec3(${sw[0]}, ${sw[1]}, ${sw[2]}), vec3(${cb[0]}, ${cb[1]}, ${cb[2]}), inCurbLip);
          float curbShadow = exp(-pow(dAsph / 0.045, 2.0)) * 0.16;
          diffuseColor.rgb = mix(swCol, asphaltCol, inAsphalt) * (1.0 - curbShadow);
          diffuseColor.a = smoothstep(0.02, 0.45, feather);
        }`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        {
          float rWear = djNoise(vDistWorldPos.xz * 0.32);
          float rFine = djNoise(vDistWorldPos.xz * 8.5);
          roughnessFactor = clamp(roughnessFactor + (rWear - 0.5) * 0.22 + (rFine - 0.5) * 0.12, 0.52, 0.98);
        }`);
  };
  material.customProgramCacheKey = () => 'district-junction-sdf-v2';
  material.needsUpdate = true;
  return material;
}
