/**
 * tsl-shaders/tsl-utils.js
 * Shared TSL (Three.js Shading Language) primitives, noise functions,
 * NodeMaterial upgrade helpers, and composable node chaining utilities.
 * Compiles cleanly to both WGSL (WebGPU) and GLSL (WebGL2 fallback) on Three.js r186.
 */
import * as T from 'three';
import {
  Fn, Loop, If, float, int, vec2, vec3, vec4, mat2,
  uniform, sin, cos, floor, fract, dot, cross, length, normalize,
  mix, smoothstep, clamp, abs, min, max, sqrt, pow, exp, step,
  materialColor, materialRoughness, materialEmissive, positionLocal
} from 'three/tsl';

/**
 * Wraps a TSL UniformNode while exposing a legacy `.value` property
 * so existing callers (day-night.js, main.js, cozy-nature.js, etc.) keep working unchanged.
 */
export function tslUniform(initialValue, type = undefined) {
  return type ? uniform(initialValue, type) : uniform(initialValue);
}

/**
 * Ensures a material is a NodeMaterial (MeshStandardNodeMaterial / MeshBasicNodeMaterial).
 * Copies all relevant PBR & rendering flags if converting from a legacy Material.
 */
export function ensureNodeMaterial(mat, { basic = false } = {}) {
  if (!mat) return null;
  if (mat.isNodeMaterial) return mat;
  const NodeCtor = (basic || mat.isMeshBasicMaterial)
    ? T.MeshBasicNodeMaterial
    : T.MeshStandardNodeMaterial;
  const nm = new NodeCtor();
  nm.name = mat.name;
  if (mat.color && nm.color) nm.color.copy(mat.color);
  if (mat.map) nm.map = mat.map;
  if (!nm.isMeshBasicNodeMaterial) {
    if (typeof mat.roughness === 'number') nm.roughness = mat.roughness;
    if (typeof mat.metalness === 'number') nm.metalness = mat.metalness;
    if (mat.emissive && nm.emissive) nm.emissive.copy(mat.emissive);
    if (typeof mat.emissiveIntensity === 'number') nm.emissiveIntensity = mat.emissiveIntensity;
    if (mat.roughnessMap) nm.roughnessMap = mat.roughnessMap;
    if (mat.metalnessMap) nm.metalnessMap = mat.metalnessMap;
    if (mat.normalMap) nm.normalMap = mat.normalMap;
    if (mat.normalScale && nm.normalScale) nm.normalScale.copy(mat.normalScale);
    if (mat.aoMap) nm.aoMap = mat.aoMap;
    if (typeof mat.aoMapIntensity === 'number') nm.aoMapIntensity = mat.aoMapIntensity;
    if (mat.emissiveMap) nm.emissiveMap = mat.emissiveMap;
    if (typeof mat.envMapIntensity === 'number') nm.envMapIntensity = mat.envMapIntensity;
    nm.flatShading = !!mat.flatShading;
  }
  nm.transparent = !!mat.transparent;
  nm.opacity = typeof mat.opacity === 'number' ? mat.opacity : 1;
  nm.visible = mat.visible !== undefined ? mat.visible : true;
  nm.alphaTest = mat.alphaTest || 0;
  nm.depthWrite = mat.depthWrite !== undefined ? mat.depthWrite : true;
  nm.depthTest = mat.depthTest !== undefined ? mat.depthTest : true;
  nm.side = mat.side;
  nm.shadowSide = mat.shadowSide;
  nm.vertexColors = !!mat.vertexColors;
  nm.polygonOffset = !!mat.polygonOffset;
  nm.polygonOffsetFactor = mat.polygonOffsetFactor || 0;
  nm.polygonOffsetUnits = mat.polygonOffsetUnits || 0;
  nm.toneMapped = mat.toneMapped !== undefined ? mat.toneMapped : true;
  nm.fog = mat.fog !== undefined ? mat.fog : true;
  nm.blending = mat.blending;
  nm.clippingPlanes = mat.clippingPlanes;
  nm.clipShadows = !!mat.clipShadows;
  nm.userData = { ...(mat.userData || {}) };
  return nm;
}

/**
 * Chains a RGB transform onto `material.colorNode` while PRESERVING alpha (`materialColor.a` / map alpha)
 * so alpha-cutout materials (ez-tree leaves, palm fronds, wildflowers) NEVER lose `alphaTest` transparency!
 */
export function composeColorNode(mat, transformFn) {
  const prev = mat.colorNode ? vec4(mat.colorNode) : materialColor;
  const nextRgb = transformFn(prev.rgb);
  mat.colorNode = vec4(nextRgb, prev.a);
  mat.needsUpdate = true;
  return mat;
}

const _cachedColorNodes = new Map();
const _cachedRoughnessNodes = new Map();
const _cachedPositionNodes = new Map();

/**
 * Cached variant of `composeColorNode`: shares ONE singleton TSL node instance across every material
 * with the same `(previousNodeId, cacheKey)` so `NodeMaterial.customProgramCacheKey()` hits WebGPU's
 * `nodeBuilderCache` instead of compiling duplicate WGSL pipelines per material!
 */
export function composeColorNodeCached(mat, cacheKey, transformFn) {
  const prevNode = mat.colorNode;
  const fullKey = `${prevNode ? prevNode.id : 'base'}|${cacheKey}`;
  let out = _cachedColorNodes.get(fullKey);
  if (!out) {
    const prev = prevNode ? vec4(prevNode) : materialColor;
    const nextRgb = transformFn(prev.rgb);
    out = vec4(nextRgb, prev.a);
    _cachedColorNodes.set(fullKey, out);
  }
  mat.colorNode = out;
  mat.needsUpdate = true;
  return mat;
}

/**
 * Chains a roughness transform onto `material.roughnessNode`.
 */
export function composeRoughnessNode(mat, transformFn) {
  const prev = mat.roughnessNode ? float(mat.roughnessNode) : materialRoughness;
  mat.roughnessNode = transformFn(prev);
  mat.needsUpdate = true;
  return mat;
}

/**
 * Cached variant of `composeRoughnessNode` for 100% WebGPU `nodeBuilderCache` reuse.
 */
export function composeRoughnessNodeCached(mat, cacheKey, transformFn) {
  const prevNode = mat.roughnessNode;
  const fullKey = `${prevNode ? prevNode.id : 'base'}|${cacheKey}`;
  let out = _cachedRoughnessNodes.get(fullKey);
  if (!out) {
    const prev = prevNode ? float(prevNode) : materialRoughness;
    out = transformFn(prev);
    _cachedRoughnessNodes.set(fullKey, out);
  }
  mat.roughnessNode = out;
  mat.needsUpdate = true;
  return mat;
}

/**
 * Chains an additive emissive contribution onto `material.emissiveNode`.
 */
export function composeEmissiveNode(mat, addNode) {
  const prev = mat.emissiveNode ? vec3(mat.emissiveNode) : materialEmissive;
  mat.emissiveNode = prev.add(addNode);
  mat.needsUpdate = true;
  return mat;
}

/**
 * Chains a vertex displacement onto `material.positionNode`.
 */
export function composePositionNode(mat, transformFn) {
  const prev = mat.positionNode ? vec3(mat.positionNode) : positionLocal;
  mat.positionNode = transformFn(prev);
  mat.needsUpdate = true;
  return mat;
}

/**
 * Cached variant of `composePositionNode` for 100% WebGPU `nodeBuilderCache` reuse.
 */
export function composePositionNodeCached(mat, cacheKey, transformFn) {
  const prevNode = mat.positionNode;
  const fullKey = `${prevNode ? prevNode.id : 'base'}|${cacheKey}`;
  let out = _cachedPositionNodes.get(fullKey);
  if (!out) {
    const prev = prevNode ? vec3(prevNode) : positionLocal;
    out = transformFn(prev);
    _cachedPositionNodes.set(fullKey, out);
  }
  mat.positionNode = out;
  mat.needsUpdate = true;
  return mat;
}

/**
 * Chains a boolean/float discard mask onto `material.maskNode` (true = keep, false = discard).
 */
export function composeMaskNode(mat, keepCond) {
  mat.maskNode = mat.maskNode ? mat.maskNode.and(keepCond) : keepCond;
  mat.needsUpdate = true;
  return mat;
}

/**
 * Converts hex string or integer to linear THREE.Color vec3 node.
 */
export function hexToLinearVec3(hexOrStr, fallback = 0xffffff) {
  let n = fallback;
  if (typeof hexOrStr === 'number' && Number.isFinite(hexOrStr)) n = hexOrStr;
  else if (typeof hexOrStr === 'string') {
    const p = parseInt(hexOrStr.replace('#', ''), 16);
    if (Number.isFinite(p)) n = p;
  }
  const c = new T.Color(n);
  return vec3(c.r, c.g, c.b);
}

// ============================================================================
// REUSABLE TSL NOISE & MATH PRIMITIVES (WGSL + GLSL2 SAFE, TYPED LAYOUT Fn)
// Per official https://threejs.org/tsl/ Function Caching guidance:
// Explicit `.setLayout(...)` emits ONE native WGSL/GLSL function per helper
// instead of inlining huge expression copies into every shader!
// ============================================================================

export const tslHash21 = /*@__PURE__*/ Fn(([p_in]) => {
  const p = fract(p_in.mul(vec2(127.1, 311.7))).toVar();
  p.addAssign(dot(p, p.add(34.23)));
  return fract(p.x.mul(p.y));
}).setLayout({
  name: 'tslHash21',
  type: 'float',
  inputs: [{ name: 'p_in', type: 'vec2' }]
});

export const tslHash21Sin = /*@__PURE__*/ Fn(([p_in]) => {
  return fract(sin(dot(p_in, vec2(127.1, 311.7))).mul(43758.5453123));
}).setLayout({
  name: 'tslHash21Sin',
  type: 'float',
  inputs: [{ name: 'p_in', type: 'vec2' }]
});

export const tslHash22 = /*@__PURE__*/ Fn(([p_in]) => {
  const p3 = fract(vec3(p_in.x, p_in.y, p_in.x).mul(vec3(0.1031, 0.1030, 0.0973))).toVar();
  p3.addAssign(dot(p3, vec3(p3.y, p3.z, p3.x).add(33.33)));
  return fract(vec2(p3.x.add(p3.y), p3.x.add(p3.z)).mul(vec2(p3.z, p3.y)));
}).setLayout({
  name: 'tslHash22',
  type: 'vec2',
  inputs: [{ name: 'p_in', type: 'vec2' }]
});

export const tslNoise2 = /*@__PURE__*/ Fn(([p_in]) => {
  const i = floor(p_in);
  const f = fract(p_in);
  const u = f.mul(f).mul(float(3.0).sub(f.mul(2.0)));
  return mix(
    mix(tslHash21(i), tslHash21(i.add(vec2(1.0, 0.0))), u.x),
    mix(tslHash21(i.add(vec2(0.0, 1.0))), tslHash21(i.add(vec2(1.0, 1.0))), u.x),
    u.y
  );
}).setLayout({
  name: 'tslNoise2',
  type: 'float',
  inputs: [{ name: 'p_in', type: 'vec2' }]
});

export const tslFbm3 = /*@__PURE__*/ Fn(([p_in]) => {
  const p = vec2(p_in).toVar();
  const v = float(0.0).toVar();
  const a = float(0.5).toVar();
  const rot = mat2(0.8, 0.6, -0.6, 0.8);
  Loop(3, () => {
    v.addAssign(a.mul(tslNoise2(p)));
    p.assign(rot.mul(p).mul(2.04).add(vec2(3.7, 7.1)));
    a.mulAssign(0.5);
  });
  return v;
}).setLayout({
  name: 'tslFbm3',
  type: 'float',
  inputs: [{ name: 'p_in', type: 'vec2' }]
});

export const tslFbm4 = /*@__PURE__*/ Fn(([p_in]) => {
  const p = vec2(p_in).toVar();
  const v = float(0.0).toVar();
  const a = float(0.52).toVar();
  const rot = mat2(0.8, 0.6, -0.6, 0.8);
  Loop(4, () => {
    v.addAssign(a.mul(tslNoise2(p)));
    p.assign(rot.mul(p).mul(2.06).add(vec2(5.1, 9.7)));
    a.mulAssign(0.49);
  });
  return v;
}).setLayout({
  name: 'tslFbm4',
  type: 'float',
  inputs: [{ name: 'p_in', type: 'vec2' }]
});

export const tslHash31 = /*@__PURE__*/ Fn(([p_in]) => {
  return fract(sin(dot(p_in, vec3(127.1, 311.7, 74.7))).mul(43758.5453));
}).setLayout({
  name: 'tslHash31',
  type: 'float',
  inputs: [{ name: 'p_in', type: 'vec3' }]
});

export const tslNoise3 = /*@__PURE__*/ Fn(([p_in]) => {
  const i = floor(p_in);
  const f = fract(p_in);
  const u = f.mul(f).mul(float(3.0).sub(f.mul(2.0)));
  const n000 = tslHash31(i);
  const n100 = tslHash31(i.add(vec3(1, 0, 0)));
  const n010 = tslHash31(i.add(vec3(0, 1, 0)));
  const n110 = tslHash31(i.add(vec3(1, 1, 0)));
  const n001 = tslHash31(i.add(vec3(0, 0, 1)));
  const n101 = tslHash31(i.add(vec3(1, 0, 1)));
  const n011 = tslHash31(i.add(vec3(0, 1, 1)));
  const n111 = tslHash31(i.add(vec3(1, 1, 1)));
  return mix(
    mix(mix(n000, n100, u.x), mix(n010, n110, u.x), u.y),
    mix(mix(n001, n101, u.x), mix(n011, n111, u.x), u.y),
    u.z
  );
}).setLayout({
  name: 'tslNoise3',
  type: 'float',
  inputs: [{ name: 'p_in', type: 'vec3' }]
});

export const tslTriUV = /*@__PURE__*/ Fn(([p_in, n_in]) => {
  const an = abs(n_in);
  const wallUV = an.x.greaterThan(an.z).select(vec2(p_in.z, p_in.y), vec2(p_in.x, p_in.y));
  return an.y.greaterThan(0.72).select(vec2(p_in.x, p_in.z), wallUV);
}).setLayout({
  name: 'tslTriUV',
  type: 'vec2',
  inputs: [{ name: 'p_in', type: 'vec3' }, { name: 'n_in', type: 'vec3' }]
});

export const tslRiverZ = /*@__PURE__*/ Fn(([x_in]) => {
  const t = clamp(x_in.add(72.0).div(52.0), 0.0, 1.0);
  const s = t.mul(t).mul(float(3.0).sub(t.mul(2.0)));
  return float(126.0)
    .add(s.mul(22.0))
    .add(sin(x_in.mul(0.041).add(0.4)).mul(6.0))
    .add(sin(x_in.mul(0.093).add(1.1)).mul(2.6))
    .add(sin(x_in.mul(0.19)).mul(1.1));
}).setLayout({
  name: 'tslRiverZ',
  type: 'float',
  inputs: [{ name: 'x_in', type: 'float' }]
});

export const tslRiverR = /*@__PURE__*/ Fn(([x_in]) => {
  return float(3.2)
    .add(sin(x_in.mul(0.035)).mul(0.55))
    .add(cos(x_in.mul(0.083)).mul(0.35));
}).setLayout({
  name: 'tslRiverR',
  type: 'float',
  inputs: [{ name: 'x_in', type: 'float' }]
});

export const tslWaterCaustic = /*@__PURE__*/ Fn(([p_in, t_in]) => {
  const ip = floor(p_in);
  const fp = fract(p_in);
  const md = float(8.0).toVar();
  Loop({ start: -1, end: 2, type: 'int', name: 'j' }, ({ j }) => {
    Loop({ start: -1, end: 2, type: 'int', name: 'i' }, ({ i }) => {
      const g = vec2(float(i), float(j));
      const o0 = tslHash22(ip.add(g));
      const o = vec2(0.5).add(sin(t_in.mul(0.9).add(o0.mul(6.2831))).mul(0.42));
      const r = g.add(o).sub(fp);
      md.assign(min(md, dot(r, r)));
    });
  });
  return sqrt(md);
}).setLayout({
  name: 'tslWaterCaustic',
  type: 'float',
  inputs: [{ name: 'p_in', type: 'vec2' }, { name: 't_in', type: 'float' }]
});
