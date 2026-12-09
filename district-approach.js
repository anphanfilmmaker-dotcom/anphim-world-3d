import * as T from 'three';

export const APPROACH_LIFT = 0.075;
export const DISTRICT_CURB_WIDTH = 0.18;
const KERB = DISTRICT_CURB_WIDTH, VERGE = 1.05;

export function approachGeometry(curve, {width, sidewalk, surface, shoulder = () => true, verge = shoulder, join}) {
  const length = curve.getLength(), half = width / 2;
  const geometry = new T.BufferGeometry();
  if (!length || width <= 0 || sidewalk <= KERB) return {geometry, syncHeight() {}};
  const reach = half + sidewalk + VERGE, chord = Math.min(reach, length / 2);
  const joinBlend = d => join ? T.MathUtils.smoothstep(d, Math.max(0, length - reach), length) : 0;
  const at = (d, o) => {
    // Multiplying the last sample by length can round just past the endpoint;
    // CurvePath correctly has no segment beyond t=1.
    const p = curve.getPointAt(T.MathUtils.clamp(d / length, 0, 1));
    const a = curve.getPointAt(Math.max(0, d - chord) / length);
    const t = curve.getPointAt(Math.min(length, d + chord) / length).sub(a).normalize();
    if (join) t.lerp(join.direction, joinBlend(d)).normalize();
    return [p.x - t.z * o, p.z + t.x * o];
  };
  const across = Math.ceil(width / 0.32), steps = Math.ceil(length / 0.32);
  const edge = [[0, 0.155, 0, 1, join?.curb], [KERB, 0.155, 0, 1, join?.curb],
    ...(join ? [[KERB, 0.155, 0, 2, join.walk]] : []),
    [sidewalk, 0.105, 0.48, 2, join?.walk],
    ...(join ? [[sidewalk, 0.105, 0.48, 2, 0]] : []),
    [sidewalk + 0.42, 0.062, 0.25, 3, 0], [sidewalk + VERGE, 0, 0, 3, 0]];
  const sideProfile = side => edge.map(([o, y, alpha, , target]) => [side * (half + o), y, alpha, target, side]);
  const profile = [
    ...sideProfile(-1).reverse(),
    ...Array.from({length: across + 1}, (_, i) => {
      const acrossRoad = i / across * 2 - 1;
      return [acrossRoad * half, APPROACH_LIFT, 0, join?.asphalt, acrossRoad];
    }),
    ...sideProfile(1)
  ];
  const cols = profile.length, count = (steps + 1) * cols, edges = edge.length;
  const pos = new Float32Array(count * 3), rgba = new Float32Array(count * 4), index = [[], [], [], []];
  const tint = new T.Color(0x93896c);
  for (let i = 0; i <= steps; i++) for (let j = 0; j < cols; j++) {
    const [o, , alpha, , widthScale] = profile[j], d = i * length / steps, blend = joinBlend(d);
    const [x, z] = at(d, o + (join ? (join.width / 2 - half) * blend * widthScale : 0)), k = i * cols + j;
    pos[k * 3] = x;
    pos[k * 3 + 2] = z;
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
      const part = outer < 0 ? 0 : edge[outer][3];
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
    const joinHeight = join?.height();
    for (let i = 0; i <= steps; i++) {
      const blend = joinBlend(i * length / steps);
      for (let j = 0; j < cols; j++) {
        const k = (i * cols + j) * 3, [, lift, , target] = profile[j];
        const ground = surface(pos[k], pos[k + 2]);
        pos[k + 1] = blend ? T.MathUtils.lerp(ground + lift, Math.max(ground, joinHeight) + target, blend) : ground + lift;
      }
    }
    geometry.attributes.position.needsUpdate = true;
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();
  }
  syncHeight();
  return {geometry, syncHeight, at};
}
