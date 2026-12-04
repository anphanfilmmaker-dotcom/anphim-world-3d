import * as T from 'three';

export const ARRIVAL_RETURN_REACH = 1.25;
export const RING_SURFACE_HALF_WIDTH = 4.2;
export const RING_ASPHALT_LIFT = 0.055;

export function roadAsphaltColor(terrain) {
  return terrain.materials?.[1]?.color?.getHex?.() ?? 0x59646a;
}

/** Broad campus boulevard. Four generous corners and straight tangent runs,
 * without the short decorative S-bends that made a street look like a path.
 * Rendering, clearance and branch trimming all use this same curve. */
export function campusRingCurve(plan) {
  const ring=new T.CurvePath(),radius=plan.ringCornerRadius;
  const arcs=plan.ringCorners.map(([cx,cz,start])=>{
    const a=start*Math.PI/180,b=a+Math.PI/2,k=radius*.5522847498;
    const point=t=>new T.Vector3(cx+radius*Math.cos(t),0,cz+radius*Math.sin(t));
    const tangent=t=>new T.Vector3(-Math.sin(t),0,Math.cos(t));
    const from=point(a),to=point(b);
    return new T.CubicBezierCurve3(from,from.clone().addScaledVector(tangent(a),k),to.clone().addScaledVector(tangent(b),-k),to);
  });
  arcs.forEach((arc,i)=>{
    ring.add(arc);
    ring.add(new T.LineCurve3(arc.v3,arcs[(i+1)%arcs.length].v0));
  });
  return ring;
}

export function districtRoadCurve(points, closed = false) {
  const v = points.map(([x, z]) => new T.Vector3(x, 0, z));
  return v.length > 2 ? new T.CatmullRomCurve3(v, closed, 'centripetal') : new T.LineCurve3(v[0], v[1]);
}

function roadEdge(arm, reach, side) {
  const {road, dir} = arm;
  const distance = arm.s + dir * (reach - arm.off);
  const s = road.closed ? ((distance % road.len) + road.len) % road.len : distance;
  const t = T.MathUtils.clamp(s / road.len, 0, 1);
  const p = road.curve.getPointAt(t), d = road.curve.getTangentAt(t);
  const direction = new T.Vector2(d.x, d.z).multiplyScalar(dir);
  return new T.Vector2(p.x, p.z).addScaledVector(new T.Vector2(-direction.y, direction.x), side * road.halfW);
}

export function junctionReturns(net, ring) {
  const returns = [];
  for (const junction of net.junctions) {
    const arms = [...junction.arms].sort((a, b) => Math.atan2(a.dz, a.dx) - Math.atan2(b.dz, b.dx));
    for (let i = 0; i < arms.length; i++) {
      const a = arms[i], b = arms[(i + 1) % arms.length];
      const ringArm = a.road === ring ? a : b.road === ring ? b : null;
      const branch = ringArm === a ? b : a;
      if (!ringArm || !branch.road.roundReturns) continue;
      const da = new T.Vector2(a.dx, a.dz), db = new T.Vector2(b.dx, b.dz);
      const cross = da.cross(db);
      if (cross < 0.55) continue;
      const pa = roadEdge(a, a.off, 1), pb = roadEdge(b, b.off, -1);
      const delta = pb.clone().sub(pa), ta = delta.cross(db) / cross, tb = delta.cross(da) / cross;
      const reach = branch.road.id === 'road:HQ-arrival' ? ARRIVAL_RETURN_REACH : 1.65;
      const endA = ta + reach + a.off, endB = tb + reach + b.off;
      if (ta < 0 || tb < 0 || endA > a.avail || endB > b.avail) continue;
      const corner = pa.addScaledVector(da, ta);
      const from = roadEdge(a, endA, 1), to = roadEdge(b, endB, -1);
      const curve = new T.QuadraticBezierCurve(from, corner, to);
      const overlap = branch.road.approachSidewalk != null ? 0.7 : 0.16;
      const anchor = corner.clone().addScaledVector(da, -overlap).addScaledVector(db, -overlap);
      const ringSide = ringArm === a ? a.dir : -b.dir;
      const ringEnd = ringArm.s + ringArm.dir * ((ringArm === a ? endA : endB) - ringArm.off);
      const arrival = branch.road.id === 'road:HQ-arrival';
      const median = arrival && ringArm.dx * branch.road.curve.getPointAt(branch.s / branch.road.len).x < 0;
      returns.push({junction, curve, anchor, ringSide, ringEnd, ringStart: ringArm.s, ringFirst: ringArm === a, arrival, median,
        approachSidewalk: branch.road.approachSidewalk});
    }
  }
  return returns;
}
