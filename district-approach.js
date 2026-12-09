import * as T from 'three';

export const APPROACH_LIFT = 0.075;
export const APPROACH_STEP = 0.32;
const KERB = 0.18, VERGE = 1.05;

export function approachGeometry(curve, {width, sidewalk, surface, shoulder = () => true, verge = shoulder, landing}) {
  const length = curve.getLength(), half = width / 2;
  const geometry = new T.BufferGeometry();
  if (!length || width <= 0 || sidewalk <= KERB) return {geometry, syncHeight() {}};
  const reach = half + sidewalk + VERGE, chord = Math.min(reach, length / 2);
  const landingBlend = d => landing ? T.MathUtils.smoothstep(d, Math.max(0, length - sidewalk - VERGE), length) : 0;
  const at = (d, o) => {
    // Multiplying the last sample by length can round just past the endpoint;
    // CurvePath correctly has no segment beyond t=1.
    const p = curve.getPointAt(T.MathUtils.clamp(d / length, 0, 1));
    const a = curve.getPointAt(Math.max(0, d - chord) / length);
    const t = curve.getPointAt(Math.min(length, d + chord) / length).sub(a).normalize();
    if (landing) t.lerp(landing.tangent, landingBlend(d)).normalize();
    return [p.x - t.z * o, p.z + t.x * o];
  };
  const across = Math.ceil(width / APPROACH_STEP), steps = Math.ceil(length / APPROACH_STEP);
  const edge = [[0, 0.155, 0, landing?.curb], [KERB, 0.155, 0, landing?.curb],
    ...(landing ? [[KERB, 0.155, 0, landing.walk]] : []),
    [sidewalk, 0.105, 0.48, landing?.walk], [sidewalk + 0.42, 0.062, 0.25], [sidewalk + VERGE, 0, 0]];
  const profile = [
    ...edge.slice().reverse().map(([x, ...p]) => [-half - x, ...p]),
    ...Array.from({length: across + 1}, (_, i) => [(i / across * 2 - 1) * half, APPROACH_LIFT, 0, landing?.asphalt]),
    ...edge.map(([x, ...p]) => [half + x, ...p])
  ];
  const cols = profile.length, count = (steps + 1) * cols, edges = edge.length;
  const pos = new Float32Array(count * 3), rgba = new Float32Array(count * 4), index = [[], [], [], []];
  const landingMix = landing && new Float32Array(count);
  const tint = new T.Color(0x93896c);
  for (let i = 0; i <= steps; i++) for (let j = 0; j < cols; j++) {
    const [o, , alpha] = profile[j], [x, z] = at(i * length / steps, o), k = i * cols + j;
    pos[k * 3] = x;
    pos[k * 3 + 2] = z;
    const blend = landingBlend(i * length / steps);
    if (landingMix) landingMix[k] = blend;
    rgba.set([tint.r, tint.g, tint.b, alpha * (1 - blend)], k * 4);
  }
  for (let i = 0; i < steps; i++) {
    const d = (i + 0.5) * length / steps;
    const sides = [-1, 1].map(s => {
      const open = shoulder(d, s, at);
      return [open, open && verge(d, s, at)];
    });
    for (let j = 0; j < cols - 1; j++) {
      const outer = Math.max(edges - 1 - j, j - cols + edges + 1);
      const part = outer < 0 ? 0 : outer < edges - 3 ? 1 : outer === edges - 3 ? 2 : 3;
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
    for (let row = 0; row <= steps; row++) {
      const blend = landingBlend(row * length / steps);
      for (let col = 0; col < cols; col++) {
        const i = (row * cols + col) * 3;
        const lift = profile[col][1], landingLift = profile[col][3];
        const y = surface(pos[i], pos[i + 2]);
        pos[i + 1] = landingLift == null ? y + lift : T.MathUtils.lerp(y + lift, landing.height + landingLift, blend);
      }
    }
    geometry.attributes.position.needsUpdate = true;
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();
  }
  syncHeight();
  return {geometry, syncHeight, at};
}
