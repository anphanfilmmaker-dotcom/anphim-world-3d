// Lưới gạch lát cho sân cam (theo ảnh tham chiếu): hoạ tiết thủ tục theo toạ độ world nên khớp liền mạch
// giữa terrain và các mesh sân, không cần UV hay file texture.
// Bật/tắt và chỉnh qua campus-palette.json → "paving" ({tiles, tileSize, courtStrength, walkStrength}).
export function applyCampusPaving(P, courtMaterial, walkMaterial) {
  const cfg = P?.paving;
  if (!cfg?.tiles) return;
  applyPavingTiles(courtMaterial, cfg.tileSize, cfg.courtStrength);
  applyPavingTiles(walkMaterial, cfg.tileSize, cfg.walkStrength);
}

export function applyPavingTiles(material, tile = 1.5, strength = .2) {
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
          float outerDrop = smoothstep(0.0, 0.30, cPos);
          float topCrown = 1.0 + 0.045 * smoothstep(0.25, 0.55, cPos) * (1.0 - smoothstep(0.75, 1.0, cPos));
          float curbRelief = mix(0.74, 1.0, outerDrop) * topCrown;

          vec3 curbCol = vec3(${r}, ${g}, ${b})
            * mix(1.0, stoneTex, 0.65)
            * (0.94 + 0.11 * curbStoneId)
            * (1.0 - 0.24 * curbJoint)
            * curbRelief;

          // Inner walkway preserves exact base color (#d4d2c5) with natural speckled stone grain
          vec3 innerCol = diffuseColor.rgb * stoneTex;

          // Deep shadow groove where curb steps down onto the inner walkway
          float innerSeam = exp(-pow((edgeDist - curbW) / 0.009, 2.0)) * 0.24;
          float innerCastShadow = exp(-pow(max(0.0, edgeDist - curbW) / 0.026, 2.0)) * step(curbW, edgeDist) * 0.14;
          diffuseColor.rgb = mix(curbCol, innerCol, inInner) * (1.0 - innerSeam - innerCastShadow);
        }`);
  };
  material.customProgramCacheKey = () => 'walkway-ribbon-stone-v2-' + hexNum;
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
          float fade = clamp(1.0 - fw * 4.5, 0.0, 1.0);
          float cloud = sgNoise(wp * 0.75) * 0.62 + sgNoise(wp * 2.1) * 0.38;
          float med = sgNoise(wp * 11.5);
          float fine = sgNoise(wp * 34.0);
          float micro = sgHash(floor(wp * 48.0));
          float grain = 0.955 + ${strength.toFixed(2)} * (
            0.075 * (cloud - 0.5)
            + 0.085 * (med - 0.5) * clamp(0.35 + 0.65 * fade, 0.0, 1.0)
            + 0.095 * (fine - 0.5) * fade
            + 0.070 * (micro - 0.5) * fade
          );
          diffuseColor.rgb *= grain;
        }`);
  };
  material.customProgramCacheKey = () => 'stone-grain-' + strength;
  material.needsUpdate = true;
  return material;
}
