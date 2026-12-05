import * as T from 'three';

export const APPROACH_LIFT = 0.075;
const KERB = 0.18, VERGE = 1.05;

const approachSteps = length => Math.ceil(length / 0.32);

function approachSampler(curve, reach) {
  const length = curve.getLength(), chord = Math.min(reach + VERGE, length / 2);
  return (d, o) => {
    // Multiplying the last sample by length can round just past the endpoint;
    // CurvePath correctly has no segment beyond t=1.
    const p = curve.getPointAt(T.MathUtils.clamp(d / length, 0, 1));
    const a = curve.getPointAt(Math.max(0, d - chord) / length);
    const t = curve.getPointAt(Math.min(length, d + chord) / length).sub(a).normalize();
    return [p.x - t.z * o, p.z + t.x * o];
  };
}

export function approachJunction(arms, sidewalk) {
  if (arms.length !== 3) return new Map();
  const run = Math.max(...arms.map(arm => arm.width / 2 + sidewalk)) * 1.4;
  if (arms.some(arm => arm.curve.getLength() <= run + 0.32)) return new Map();
  const sections = arms.map(arm => {
    const {curve, width, atStart} = arm, length = curve.getLength();
    const step = length / approachSteps(length), cut = Math.ceil(run / step) * step;
    const at = approachSampler(curve, width / 2 + sidewalk);
    const section = (d, o) => new T.Vector2(...at(atStart ? d : length - d, atStart ? o : -o));
    const dir = section(cut, 0).sub(section(0, 0));
    return {arm, cut, section, angle: Math.atan2(dir.y, dir.x), sides: {}};
  }).sort((a, b) => a.angle - b.angle);
  for (let i = 0; i < sections.length; i++) {
    const a = sections[i], b = sections[(i + 1) % sections.length];
    const corners = new Map();
    // Both arms end on the same profile, where their corresponding edges meet.
    for (const offset of [0, KERB, sidewalk]) {
      const ao = a.arm.width / 2 + offset, bo = b.arm.width / 2 + offset;
      const p = a.section(0, ao), q = b.section(0, -bo);
      const da = a.section(a.cut, ao).sub(p), db = b.section(b.cut, -bo).sub(q);
      const cross = da.cross(db);
      if (cross <= 1e-6) return new Map();
      const delta = q.sub(p), u = delta.cross(db) / cross, v = delta.cross(da) / cross;
      if (u >= 1 || v >= 1) return new Map();
      corners.set(offset, p.addScaledVector(da, u));
    }
    a.sides[a.arm.atStart ? 1 : -1] = corners;
    b.sides[b.arm.atStart ? -1 : 1] = corners;
  }
  return new Map(sections.map(({arm, cut, sides}) => [arm.road, {atStart: arm.atStart, cut, sides}]));
}

export function approachGeometry(curve, {width, sidewalk, surface, shoulder = () => true, verge = shoulder, join}) {
  const length = curve.getLength(), half = width / 2;
  const geometry = new T.BufferGeometry();
  if (!length || width <= 0 || sidewalk <= KERB) return {geometry, syncHeight() {}};
  const at = approachSampler(curve, half + sidewalk);
  const endDistance = d => join.atStart ? d : length - d;
  const across = Math.ceil(width / 0.32), steps = approachSteps(length);
  const edge = [[0, 0.155, 0], [KERB, 0.155, 0],
    [sidewalk, 0.105, 0.48], [sidewalk + 0.42, 0.062, 0.25], [sidewalk + VERGE, 0, 0]];
  const profile = [
    ...edge.slice().reverse().map(([x, y, a]) => [-half - x, y, a]),
    ...Array.from({length: across + 1}, (_, i) => [(i / across * 2 - 1) * half, APPROACH_LIFT, 0]),
    ...edge.map(([x, y, a]) => [half + x, y, a])
  ];
  const cols = profile.length, edges = edge.length;
  if (join) profile.push([-half, APPROACH_LIFT, 0], [half, APPROACH_LIFT, 0]);
  const stride = profile.length, count = (steps + 1) * stride;
  const pos = new Float32Array(count * 3), rgba = new Float32Array(count * 4), index = [[], [], [], []];
  const tint = new T.Color(0x93896c);
  for (let i = 0; i <= steps; i++) for (let j = 0; j < stride; j++) {
    const [o, , alpha] = profile[j], d = i * length / steps, k = i * stride + j;
    let [x, z] = at(d, o);
    const band = j >= cols ? 0 : j < edges ? edges - 1 - j : j - (cols - edges);
    if (join && band >= 0 && band <= 2 && endDistance(d) < join.cut) {
      const corner = join.sides[Math.sign(o)].get(edge[band][0]);
      const [ex, ez] = at(join.atStart ? join.cut : length - join.cut, o);
      const t = endDistance(d) / join.cut;
      x = T.MathUtils.lerp(corner.x, ex, t);
      z = T.MathUtils.lerp(corner.y, ez, t);
    }
    pos[k * 3] = x;
    pos[k * 3 + 2] = z;
    rgba.set([tint.r, tint.g, tint.b, alpha], k * 4);
  }
  for (let i = 0; i < steps; i++) {
    const d = (i + 0.5) * length / steps;
    const joined = join && endDistance(d) < join.cut;
    const sides = [-1, 1].map(s => {
      if (joined) return [true, false];
      const open = shoulder(d, s, at);
      return [open, open && verge(d, s, at)];
    });
    for (let j = 0; j < cols - 1; j++) {
      const outer = Math.max(edges - 1 - j, j - cols + edges + 1);
      const part = outer < 0 ? 0 : outer < 2 ? 1 : outer === 2 ? 2 : 3;
      if (part && !sides[j < edges ? 0 : 1][part === 3 ? 1 : 0]) continue;
      const a = i * stride + j;
      // Keep the curb riser vertical at the miter without pulling the asphalt edge along with it.
      const first = joined && outer === 0 && j >= edges ? i * stride + cols + 1 : a;
      const last = joined && outer === 0 && j < edges ? i * stride + cols : a + 1;
      index[part].push(first, last, first + stride, last, last + stride, first + stride);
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
      pos[i * 3 + 1] = y + profile[i % stride][1];
    }
    geometry.attributes.position.needsUpdate = true;
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();
  }
  syncHeight();
  return {geometry, syncHeight, at};
}
