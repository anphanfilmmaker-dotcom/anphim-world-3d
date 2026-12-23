import * as T from 'three';

export const APPROACH_LIFT = 0.075;
export const APPROACH_STEP = 0.32;
export const DISTRICT_PAVING = {asphalt: 0.12, curb: 0.22, sidewalk: 0.2, curbWidth: 0.18};
const KERB = DISTRICT_PAVING.curbWidth, VERGE = 1.05;

export function approachFitsGate(geometry, [x, z], tangent) {
  const {position: p} = geometry.attributes, indices = geometry.index?.array;
  if (!indices?.length) return false;
  const pastGate = i => (p.getX(i) - x) * tangent.x + (p.getZ(i) - z) * tangent.z > 1e-5;
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i], b = indices[i + 1], c = indices[i + 2];
    if (pastGate(a) || pastGate(b) || pastGate(c)) return false;
    const area = (p.getZ(b) - p.getZ(a)) * (p.getX(c) - p.getX(a)) -
      (p.getX(b) - p.getX(a)) * (p.getZ(c) - p.getZ(a));
    if (area < -1e-6) return false;
  }
  return true;
}

export function approachGeometry(curve, {width, sidewalk, surface, shoulder = () => true, verge = shoulder, endJoin}) {
  const length = curve.getLength(), half = width / 2;
  const geometry = new T.BufferGeometry();
  if (!length || width <= 0 || sidewalk <= KERB) return {geometry, syncHeight() {}};
  const reach = half + sidewalk + VERGE, chord = Math.min(reach, length / 2);
  const joinSpan = Math.min(length * 0.55, Math.max(chord * 1.6, 9));
  const joinWeight = d => endJoin ? T.MathUtils.smoothstep(d, length - joinSpan, length) : 0;
  const at = (d, o) => {
    // Multiplying the last sample by length can round just past the endpoint;
    // CurvePath correctly has no segment beyond t=1.
    const p = curve.getPointAt(T.MathUtils.clamp(d / length, 0, 1));
    const a = curve.getPointAt(Math.max(0, d - chord) / length);
    const t = curve.getPointAt(Math.min(length, d + chord) / length).sub(a).normalize();
    if (endJoin && t.dot(endJoin.tangent) > 0.25) t.lerp(endJoin.tangent, joinWeight(d)).normalize();
    return [p.x - t.z * o, p.z + t.x * o];
  };
  const across = Math.ceil(width / APPROACH_STEP), steps = Math.ceil(length / APPROACH_STEP);
  const {asphalt, curb, sidewalk: walk} = DISTRICT_PAVING;
  const edge = [[0, 0.155, 0, curb], [KERB, 0.155, 0, curb],
    ...(endJoin ? [[KERB, 0.155, 0, walk]] : []),
    [sidewalk, 0.105, 0.48, walk], [sidewalk + 0.42, 0.062, 0.25, 0.062], [sidewalk + VERGE, 0, 0, 0]];
  const profile = [
    ...edge.slice().reverse().map(([x, ...band]) => [-half - x, ...band]),
    ...Array.from({length: across + 1}, (_, i) => [(i / across * 2 - 1) * half, APPROACH_LIFT, 0, asphalt]),
    ...edge.map(([x, ...band]) => [half + x, ...band])
  ];
  const cols = profile.length, count = (steps + 1) * cols, edges = edge.length, curbBands = endJoin ? 3 : 2;
  const joinWeights = Array.from({length: steps + 1}, (_, i) => joinWeight(i * length / steps));
  const pos = new Float32Array(count * 3), rgba = new Float32Array(count * 4), index = [[], [], [], []];
  const landingMix = endJoin?.blendWalk && new Float32Array(count);
  const tint = new T.Color(0x93896c);
  for (let i = 0; i <= steps; i++) {
    const d = i * length / steps;
    const vergeScale = endJoin ? 1 - T.MathUtils.smoothstep(d, length - 2 * chord, length) : 1;
    for (let j = 0; j < cols; j++) {
      const [o, , alpha] = profile[j], sidewalkEdge = Math.sign(o) * (half + sidewalk);
      const offset = Math.abs(o) > half + sidewalk ? T.MathUtils.lerp(sidewalkEdge, o, vergeScale) : o;
      const [x, z] = at(d, offset), k = i * cols + j;
      pos[k * 3] = x;
      pos[k * 3 + 2] = z;
      if (landingMix) landingMix[k] = joinWeights[i];
      rgba.set([tint.r, tint.g, tint.b, alpha * vergeScale], k * 4);
    }
  }
  for (let i = 0; i < steps; i++) {
    const d = (i + 0.5) * length / steps;
    const sides = [-1, 1].map(s => {
      const open = shoulder(d, s, at);
      return [open, open && verge(d, s, at)];
    });
    for (let j = 0; j < cols - 1; j++) {
      const outer = Math.max(edges - 1 - j, j - cols + edges + 1);
      const part = outer < 0 ? 0 : outer < curbBands ? 1 : outer === curbBands ? 2 : 3;
      if (part && !sides[j < edges ? 0 : 1][part === 3 ? 1 : 0]) continue;
      const a = i * cols + j, b = a + cols;
      index[part].push(a, a + 1, b, a + 1, b + 1, b);
    }
  }
  let start = 0;
  for (const [material, indices] of index.entries()) {
    if (indices.length) geometry.addGroup(start, indices.length, material);
    start += indices.length;
  }
  geometry.setIndex(index.flat());
  geometry.setAttribute('position', new T.BufferAttribute(pos, 3));
  geometry.setAttribute('color', new T.BufferAttribute(rgba, 4));
  if (landingMix) geometry.setAttribute('landingMix', new T.BufferAttribute(landingMix, 1));
  function syncHeight() {
    for (let i = 0; i < count; i++) {
      const y = surface(pos[i * 3], pos[i * 3 + 2]);
      const [, lift, , joinLift] = profile[i % cols];
      const w = joinWeights[Math.floor(i / cols)];
      pos[i * 3 + 1] = w ? T.MathUtils.lerp(y + lift, endJoin.height + joinLift, w) : y + lift;
    }
    geometry.attributes.position.needsUpdate = true;
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();
  }
  syncHeight();
  return {geometry, syncHeight, at};
}
