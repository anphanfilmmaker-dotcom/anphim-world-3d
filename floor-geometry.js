import * as T from 'three';

export const ringSegments = ring => ring.map((point, i) => [point, ring[(i + 1) % ring.length]]);

export function insideRing([x, z], ring) {
  let inside = false;
  for (const [[ax, az], [bx, bz]] of ringSegments(ring)) {
    if ((az > z) !== (bz > z) && x < ax + (bx - ax) * (z - az) / (bz - az)) inside = !inside;
  }
  return inside;
}

export const insideFloor = (point, rings) => rings.reduce((inside, ring) => inside !== insideRing(point, ring), false);

export function segmentDistance([x, z], [[ax, az], [bx, bz]]) {
  const dx = bx - ax, dz = bz - az;
  const t = T.MathUtils.clamp(((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1), 0, 1);
  return Math.hypot(x - ax - t * dx, z - az - t * dz);
}

export function floorFromRings(rings) {
  const pts = rings.map(ring => ring.map(([x, z]) => new T.Vector2(x, -z)));
  const area = pts.map(p => Math.abs(T.ShapeUtils.area(p)));
  const nesting = rings.map((ring, i) => rings.flatMap((other, j) =>
    area[j] > area[i] && insideRing(ring[0], other) ? [j] : []));
  const shapes = pts.flatMap((points, i) => {
    if (nesting[i].length % 2) return [];
    const shape = new T.Shape(points);
    shape.holes = pts.flatMap((hole, j) =>
      nesting[j].length === nesting[i].length + 1 && nesting[j].includes(i) ? [new T.Path(hole)] : []);
    return [shape];
  });
  const geometry = new T.ShapeGeometry(shapes).rotateX(-Math.PI / 2);
  const xy = geometry.getAttribute('position'), uv = geometry.getAttribute('uv');
  for (let i = 0; i < xy.count; i++) uv.setXY(i, xy.getX(i) / 1.25, xy.getZ(i) / 1.25);
  return geometry;
}

export function planFromGeometry(geometry) {
  geometry.computeBoundingBox();
  const {min, max} = geometry.boundingBox;
  return {geometry, inner: {x0: min.x, x1: max.x, z0: min.z, z1: max.z}};
}

export function slabEdgeGeometry(outline, depth) {
  const positions = [];
  for (const ring of outline) {
    for (const [[ax, az], [bx, bz]] of ringSegments(ring)) {
      positions.push(ax, 0, az, bx, 0, bz, bx, -depth, bz, ax, 0, az, bx, -depth, bz, ax, -depth, az);
    }
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  return geometry;
}
