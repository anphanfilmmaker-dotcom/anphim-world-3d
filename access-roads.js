import * as T from 'three';

// One alignment for asphalt, grading, clearance and junctions. Keep the authored
// junctions/gates and bridge anchors; round the bends BETWEEN those fixed points.
const alignments = new WeakMap();
export function accessRoadAlignment(road) {
  const signature = JSON.stringify([road.points, road.bridges, road._endTangent || null]);
  const cached = alignments.get(road);
  if (cached?.signature === signature) return cached.alignment;
  const points = road.points.map(([x, z]) => new T.Vector3(x, 0, z));
  const lengths = points.slice(1).map((p, i) => p.distanceTo(points[i]));
  const bridge = i => (road.bridges || []).some(([a, b]) => i >= a && i < b);
  const tangent = points.map((p, i) => {
    if (bridge(i)) return points[i + 1].clone().sub(p).normalize();
    if (bridge(i - 1)) return p.clone().sub(points[i - 1]).normalize();
    if (i === 0) return points[1].clone().sub(p).normalize();
    if (i === points.length - 1) {
      const natural = p.clone().sub(points[i - 1]).normalize();
      if (Array.isArray(road._endTangent) && road._endTangent.length >= 2) {
        const target = new T.Vector3(road._endTangent[0], 0, road._endTangent[1]);
        if (target.lengthSq() > 1e-6) {
          target.normalize();
          if (natural.dot(target) > 0.15) return target;
        }
      }
      return natural;
    }
    // Symmetric unit-bisector tangent prevents short segments from pinching into sharp corners.
    const dIn = p.clone().sub(points[i - 1]).normalize();
    const dOut = points[i + 1].clone().sub(p).normalize();
    const sum = dIn.add(dOut);
    return sum.lengthSq() > 1e-6 ? sum.normalize() : dOut;
  });
  // Monotone vertical tangents keep crests gentle without overshooting a gate
  // height or putting the road below its bridge deck at either abutment.
  const slopes = lengths.map((d, i) => d > 0 && road.points[i][2] != null && road.points[i + 1][2] != null
    ? (road.points[i + 1][2] - road.points[i][2]) / d : null);
  const grades = points.map((p, i) => {
    const a = slopes[i - 1], b = slopes[i];
    if (bridge(i)) return b;
    if (bridge(i - 1)) return a;
    if (a == null) return b || 0;
    if (b == null) return a;
    return a * b <= 0 ? 0 : 2 * a * b / (a + b);
  });
  const curve = new T.CurvePath(), segments = [];
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i], b = points[i + 1], len = lengths[i];
    const handleA = Math.min(len * 0.36, (lengths[i - 1] ?? len) * 0.52);
    const handleB = Math.min(len * 0.36, (lengths[i + 1] ?? len) * 0.52);
    const part = bridge(i) ? new T.LineCurve3(a, b) : new T.CubicBezierCurve3(a,
      a.clone().addScaledVector(tangent[i], handleA), b.clone().addScaledVector(tangent[i + 1], -handleB), b);
    curve.add(part);
    const n = Math.max(1, Math.ceil(part.getLength() / 1.2));
    const ya = road.points[i][2], yb = road.points[i + 1][2];
    // Every sample beside an abutment must stop its bank there, not just the
    // last one: nearby short samples otherwise fill the channel under a bridge.
    const bankA = bridge(i-1) ? [a.x,a.z,tangent[i].x,tangent[i].z] : null;
    const bankB = bridge(i+1) ? [b.x,b.z,tangent[i+1].x,tangent[i+1].z] : null;
    const height = t => {
      if (ya == null || yb == null) return null;
      if (bridge(i)) return T.MathUtils.lerp(ya, yb, t);
      const t2 = t * t, t3 = t2 * t;
      return (2*t3-3*t2+1)*ya + (t3-2*t2+t)*len*grades[i]
        + (-2*t3+3*t2)*yb + (t3-t2)*len*grades[i+1];
    };
    for (let j = 0; j < n; j++) {
      const t = j/n, u = (j+1)/n, p = part.getPoint(t), q = part.getPoint(u);
      segments.push({a:[p.x,p.z,height(t)], b:[q.x,q.z,height(u)], bridge:bridge(i),
        first: road.points[i-1]?.[2] == null ? t : 1,
        bankA, bankB});
    }
  }
  const alignment = {curve, segments, points: segments.map(s => s.a).concat([segments.at(-1).b])};
  alignments.set(road, {signature, alignment});
  return alignment;
}

export function shiftAccessRoadBridgeIndices(bridges, index, add) {
  return bridges.map(span => span.map(anchor => anchor >= index ? anchor + (add ? 1 : -1) : anchor));
}

export function isAccessRoadBridgeNode(road, index) {
  return road.bridges?.some(([from, to]) => index >= from && index <= to);
}

export function isAccessRoadBridgeSegment(road, index) {
  return road.bridges?.some(([from, to]) => index >= from && index < to);
}

export function straightenRoadApproaches(road) {
  const {points} = road;
  let start = 0;
  for (let end = 1; end < points.length; end++) {
    if (end !== points.length - 1 && !isAccessRoadBridgeNode(road, end)) continue;
    const first = points[start], last = points[end];
    for (let i = start + 1; i < end; i++) {
      const t = (i - start) / (end - start);
      points[i][0] = Number((first[0] + (last[0] - first[0]) * t).toFixed(2));
      points[i][1] = Number((first[1] + (last[1] - first[1]) * t).toFixed(2));
    }
    start = end;
  }
}

// Terrain vertices only need nearby road segments, not every bend on the map.
const _EMPTY_SEGMENTS = [];
export function roadSegmentIndex(segments, reach = 16) {
  const bins = new Map(), cell = 16;
  for (const segment of segments) {
    const {a,b} = segment;
    const x0 = Math.floor((Math.min(a[0],b[0])-reach)/cell), x1 = Math.floor((Math.max(a[0],b[0])+reach)/cell);
    const z0 = Math.floor((Math.min(a[1],b[1])-reach)/cell), z1 = Math.floor((Math.max(a[1],b[1])+reach)/cell);
    for (let x=x0; x<=x1; x++)
      for (let z=z0; z<=z1; z++) {
        const key = (x + 4096) * 8192 + (z + 4096);
        let bucket = bins.get(key);
        if (!bucket) { bucket = []; bins.set(key, bucket); }
        bucket.push(segment);
      }
  }
  return (x,z) => bins.get((Math.floor(x/cell) + 4096) * 8192 + (Math.floor(z/cell) + 4096)) || _EMPTY_SEGMENTS;
}
