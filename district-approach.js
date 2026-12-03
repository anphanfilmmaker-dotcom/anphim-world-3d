import * as T from 'three';

export const APPROACH_LIFT = 0.075;
export const APPROACH_CURB_WIDTH = 0.18;
const KERB = APPROACH_CURB_WIDTH, VERGE = 1.05;

export function approachGeometry(curve, {width, sidewalk, surface, shoulder = () => true, verge = shoulder, asphaltAt}) {
  const length = curve.getLength(), half = width / 2;
  const geometry = new T.BufferGeometry();
  if (!length || width <= 0 || sidewalk <= KERB) return {geometry, syncHeight() {}};
  const reach = half + sidewalk + VERGE, chord = Math.min(reach, length / 2);
  const at = (d, o) => {
    // Multiplying the last sample by length can round just past the endpoint;
    // CurvePath correctly has no segment beyond t=1.
    const p = curve.getPointAt(T.MathUtils.clamp(d / length, 0, 1));
    const a = curve.getPointAt(Math.max(0, d - chord) / length);
    const t = curve.getPointAt(Math.min(length, d + chord) / length).sub(a).normalize();
    return [p.x - t.z * o, p.z + t.x * o];
  };
  const across = Math.ceil(width / 0.32), steps = Math.ceil(length / 0.32);
  const edge = [[0, 0.155, 0], [KERB, 0.155, 0],
    [sidewalk, 0.105, 0.48], [sidewalk + 0.42, 0.062, 0.25], [sidewalk + VERGE, 0, 0]];
  const profile = [
    ...edge.slice().reverse().map(([x, y, a]) => [-half - x, y, a]),
    ...Array.from({length: across + 1}, (_, i) => [(i / across * 2 - 1) * half, APPROACH_LIFT, 0]),
    ...edge.map(([x, y, a]) => [half + x, y, a])
  ];
  const cols = profile.length, count = (steps + 1) * cols, edges = edge.length;
  const pos = new Float32Array(count * 3), rgba = new Float32Array(count * 4), index = [[], [], [], []];
  const lifts = new Float32Array(count);
  const tint = new T.Color(0x93896c);
  for (let i = 0; i <= steps; i++) for (let j = 0; j < cols; j++) {
    const [o, lift, alpha] = profile[j], [x, z] = at(i * length / steps, o), k = i * cols + j;
    pos[k * 3] = x;
    pos[k * 3 + 2] = z;
    const asphalt = j >= edges && j < cols - edges ? asphaltAt?.(x, z) : null;
    const color = asphalt?.color ?? tint;
    lifts[k] = asphalt?.lift ?? lift;
    rgba.set([color.r, color.g, color.b, asphalt ? 1 : alpha], k * 4);
  }
  for (let i = 0; i < steps; i++) {
    const d = (i + 0.5) * length / steps;
    const sides = [-1, 1].map(s => {
      const open = shoulder(d, s, at);
      return [open, open && verge(d, s, at)];
    });
    for (let j = 0; j < cols - 1; j++) {
      const outer = Math.max(edges - 1 - j, j - cols + edges + 1);
      const part = outer < 0 ? 0 : outer < 2 ? 1 : outer === 2 ? 2 : 3;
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
  function syncHeight() {
    for (let i = 0; i < count; i++) {
      const y = surface(pos[i * 3], pos[i * 3 + 2]);
      pos[i * 3 + 1] = y + lifts[i];
    }
    geometry.attributes.position.needsUpdate = true;
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();
  }
  syncHeight();
  return {geometry, syncHeight, at};
}
