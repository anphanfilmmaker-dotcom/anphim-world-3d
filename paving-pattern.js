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
      .replace('#include <common>', '#include <common>\nvarying vec2 vWalkUv;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvWalkUv = uv;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vWalkUv;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        {
          float edgeDist = min(vWalkUv.x, 1.0 - vWalkUv.x);
          float curbW = 0.135;
          float aaEdge = max(fwidth(edgeDist), 0.004);
          float inInner = smoothstep(curbW - aaEdge, curbW + aaEdge, edgeDist);

          // Curb stones along outer edges (0.90m blocks)
          float curbV = vWalkUv.y / 0.90;
          float aaCurbV = max(fwidth(curbV), 0.005);
          float curbJoint = smoothstep(0.46 - aaCurbV, 0.46 + aaCurbV, abs(fract(curbV) - 0.5)) * clamp(1.0 - aaCurbV * 2.5, 0.0, 1.0);
          float curbShade = fract(sin(floor(curbV) * 78.233 + step(0.5, vWalkUv.x) * 19.17) * 43758.5453);
          vec3 curbCol = vec3(${r}, ${g}, ${b}) * (1.0 - 0.12 * curbJoint) * (0.97 + 0.05 * curbShade);

          // Inner running-bond stone pavers following the curve
          float u = clamp((vWalkUv.x - curbW) / (1.0 - 2.0 * curbW), 0.0, 1.0) * 2.0;
          float v = vWalkUv.y / ${paverLen.toFixed(3)} + 0.5 * mod(floor(u), 2.0);
          vec2 pv = vec2(u, v);
          vec2 edge = abs(fract(pv) - 0.5);
          float aa = fwidth(pv.x) + fwidth(pv.y);
          float joint = smoothstep(0.435 - aa, 0.435 + aa, max(edge.x, edge.y)) * clamp(1.0 - aa * 2.2, 0.0, 1.0);
          vec2 id = floor(pv);
          float shade = fract(sin(dot(id, vec2(12.9898, 78.233))) * 43758.5453);
          vec3 innerCol = diffuseColor.rgb * (1.0 - ${strength.toFixed(3)} * joint) * (0.94 + 0.11 * shade);

          // Subtle shadow seam between curb and inner pavers
          float curbSeam = exp(-pow((edgeDist - curbW) / 0.012, 2.0)) * 0.09;
          diffuseColor.rgb = mix(curbCol, innerCol, inInner) * (1.0 - curbSeam);
        }`);
  };
  material.customProgramCacheKey = () => 'walkway-ribbon-' + hexNum + '-' + paverLen + '-' + strength;
  material.needsUpdate = true;
  return material;
}
