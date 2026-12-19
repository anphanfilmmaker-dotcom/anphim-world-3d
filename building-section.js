import * as T from 'three';
import { approvedFloorsFor } from './approved-floor-plans.js';
import { floorFromRings, planFromGeometry, insideRing, ringSegments, segmentDistance } from './floor-geometry.js';
import { windowSpansAtFloor } from './interior-lighting.js';

/**
 * building-section.js: a campus building opened up to look inside, without changing it.
 *
 * - sectionOf(host) measures the building from its own meshes: where its storeys are, where its gate is,
 *   and for each storey the floor area enclosed by its walls and the largest free rectangle in it.
 * - buildShell(host) preserves the building underneath the cut and draws only its far perimeter above it.
 *
 * Plan coordinates [x, z] are metres around the building's position, along the building's own axes.
 */

const CELL = 0.2;
export const STUB_H = 0;   // the camera side opens all the way to the floor
const MAX_FLOORS = 6;
const SLAB_CLEARANCE = 0.001;
const BLOCK_EPSILON = 1e-4;

export function aboveSlabCutAt(section, floor) {
  const {y, shellSlabY} = section.floors[floor];
  return shellSlabY == null ? y + STUB_H : shellSlabY - SLAB_CLEARANCE;
}

const meshesOf = host => {
  const list = [];
  host.traverseVisible(m => {
    if (m.isMesh && !m.isInstancedMesh && !m.userData.exteriorOnly && m.geometry?.attributes?.position && m.material?.visible !== false) list.push(m);
  });
  return list;
};

export function sectionOf(host) {
  host.updateMatrixWorld(true);
  const key = Array.from(host.matrixWorld.elements, v => v.toFixed(3)).join();
  if (host.userData.section?.key === key) return host.userData.section;

  const pos = new T.Vector3().setFromMatrixPosition(host.matrixWorld);
  const rot = new T.Euler().setFromRotationMatrix(host.matrixWorld, 'YXZ').y;
  const cos = Math.cos(rot), sin = Math.sin(rot);
  const toPlan = (x, z) => [(x - pos.x) * cos - (z - pos.z) * sin, (x - pos.x) * sin + (z - pos.z) * cos];

  // Every triangle of the building as [x, y, z] * 3 in plan coordinates (y stays the world height)
  const chunks = [], rimPoints = [], shellSlabs = [];
  let count = 0;
  const v = new T.Vector3();
  for (const m of meshesOf(host)) {
    const p = m.geometry.attributes.position, index = m.geometry.index;
    const shellSlabFloor = m.material?.userData?.cutawaySlabFloor;
    const {slabRim, slabRims} = m.userData;
    const rims = slabRims ?? (slabRim == null ? [] : [{start:0, count:p.count, floor:slabRim}]);
    for (const {start, count, floor} of rims) {
      const points = rimPoints[floor] ??= [];
      for (let i = start; i < start + count; i++) {
        v.fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld);
        points.push(toPlan(v.x, v.z));
      }
    }
    const n = index ? index.count : p.count, out = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      v.fromBufferAttribute(p, index ? index.getX(i) : i).applyMatrix4(m.matrixWorld);
      const [x, z] = toPlan(v.x, v.z);
      out[i * 3] = x; out[i * 3 + 1] = v.y; out[i * 3 + 2] = z;
      if (shellSlabFloor != null) shellSlabs[shellSlabFloor] = Math.max(shellSlabs[shellSlabFloor] ?? -Infinity, v.y);
    }
    chunks.push(out);
    count += n;
  }
  const tris = new Float32Array(count * 3);
  let at = 0;
  for (const c of chunks) { tris.set(c, at); at += c.length; }

  // Storey levels: heights where the building has a large flat surface facing up
  const box = {x0: Infinity, x1: -Infinity, z0: Infinity, z1: -Infinity, y0: Infinity, y1: -Infinity};
  const flat = new Map();
  for (let i = 0; i < tris.length; i += 9) {
    for (let k = 0; k < 9; k += 3) {
      box.x0 = Math.min(box.x0, tris[i + k]); box.x1 = Math.max(box.x1, tris[i + k]);
      box.y0 = Math.min(box.y0, tris[i + k + 1]); box.y1 = Math.max(box.y1, tris[i + k + 1]);
      box.z0 = Math.min(box.z0, tris[i + k + 2]); box.z1 = Math.max(box.z1, tris[i + k + 2]);
    }
    const ux = tris[i + 3] - tris[i], uy = tris[i + 4] - tris[i + 1], uz = tris[i + 5] - tris[i + 2];
    const wx = tris[i + 6] - tris[i], wy = tris[i + 7] - tris[i + 1], wz = tris[i + 8] - tris[i + 2];
    const nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx, len = Math.hypot(nx, ny, nz);
    if (len > 1e-9 && ny / len > 0.95) {
      const bin = Math.round(tris[i + 1] * 10);
      flat.set(bin, (flat.get(bin) || 0) + len / 2);
    }
  }
  // A level is the highest wide surface of a group lying close together (steps and plinth, slab and sills);
  // the next one is at least a storey higher: 1.6 m, or over half the height of the ground storey.
  const peak = Math.max(0, ...flat.values());
  const wide = [...flat].map(([bin, area]) => [bin / 10, area]).sort((a, b) => a[0] - b[0]);
  const base = pos.y >= box.y0 && pos.y <= box.y0 + 1 ? pos.y : box.y0;
  const levels = [];
  for (let i = 0, from = -Infinity; i < wide.length;) {
    if (wide[i][0] < from || wide[i][1] < Math.max(3, peak * 0.12)) { i++; continue; }
    let j = i, most = 0, level = wide[i][0];
    while (j < wide.length && wide[j][0] <= wide[i][0] + 1.2) most = Math.max(most, wide[j++][1]);
    for (let k = i; k < j; k++) if (wide[k][1] >= most * 0.4) level = wide[k][0];
    if (!levels.length && level > base + 1.5) levels.push(base);
    levels.push(level);
    from = level + Math.max(1.6, levels.length > 1 ? (levels[1] - levels[0]) * 0.55 : 0);
    i = j;
  }
  const socket = host.getObjectByName('entry-socket');
  const gate = socket ? toPlan(...socket.getWorldPosition(v).toArray().filter((_, i) => i !== 1)) : [0, box.z1];
  const approved = approvedFloorsFor(host.userData.binding?.id);
  const floors = approved?.map((layout, i) => ({y: pos.y + layout.y, top: pos.y + layout.y + layout.height, layout, shellSlabY: shellSlabs[i]})) || [];
  if (!floors.length && host.userData.storeyBlocks) floors.push(...blockStoreys(host, toPlan));
  if (!floors.length) {
    for (let i = 0; i + 1 < levels.length && floors.length < MAX_FLOORS; i++) floors.push({y: levels[i], top: levels[i + 1]});
    if (!floors.length) floors.push({y: base, top: Math.max(base + 2.2, Math.min(box.y1, base + 3.4))});
  }

  host.userData.section?.plans.forEach(plan => plan?.geometry.dispose());
  const slabOutlines = rimPoints.map(points => rimOutline(points));
  const section = {key, pos, rot, box, floors, gate, tris, plans: [], slabOutlines};
  host.userData.section = section;
  return section;
}

function rimOutline(points) {
  const cross = ([ax, az], [bx, bz], [cx, cz]) => (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
  const half = ordered => {
    const ring = [];
    for (const p of ordered) {
      while (ring.length >= 2 && cross(ring.at(-2), ring.at(-1), p) <= 1e-7) ring.pop();
      ring.push(p);
    }
    return ring.slice(0, -1);
  };
  points.sort(([ax, az], [bx, bz]) => ax - bx || az - bz);
  const ring = [...half(points), ...half(points.reverse())];
  if (ring.length < 3) return;
  const normals = ringSegments(ring).map(([[ax, az], [bx, bz]]) => {
    const dx = bx - ax, dz = bz - az, len = Math.hypot(dx, dz);
    return [dz / len, -dx / len];
  });
  return [ring.map(([x, z], i) => {
    const [ax, az] = normals[(i + ring.length - 1) % ring.length], [bx, bz] = normals[i];
    const overhang = 0.16 / (1 + ax * bx + az * bz);
    return [x + overhang * (ax + bx), z + overhang * (az + bz)];
  })];
}

function blockStoreys(host, toPlan) {
  const byHeight = new Map(), point = new T.Vector3();
  for (const {x, z, w, d, y, count, height} of host.userData.storeyBlocks) {
    const ring = [[x-w/2,z-d/2], [x+w/2,z-d/2], [x+w/2,z+d/2], [x-w/2,z+d/2]].map(([px, pz]) => {
      point.set(px, y, pz).applyMatrix4(host.matrixWorld);
      return toPlan(point.x, point.z);
    });
    const elevation = n => point.set(x, y + n * height, z).applyMatrix4(host.matrixWorld).y;
    for (let i = 0; i < count; i++) {
      const floorY = elevation(i);
      if (!byHeight.has(floorY)) byHeight.set(floorY, {y: floorY, top: elevation(i + 1), blocks: []});
      byHeight.get(floorY).blocks.push(ring);
    }
  }
  return [...byHeight.values()].sort((a, b) => a.y - b.y);
}

function blockFloor(blocks) {
  const bounds = blocks.map(ring => {
    const xs = ring.map(p => p[0]), zs = ring.map(p => p[1]);
    return [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
  });
  const edges = i => [...new Set(bounds.flatMap(b => [b[i], b[i+1]]))].sort((a,b) => a-b);
  const xs = edges(0), zs = edges(2), position = [], uv = [], cells = new Set();
  for (let i = 1; i < xs.length; i++) for (let j = 1; j < zs.length; j++) {
    const x0 = xs[i-1], x1 = xs[i], z0 = zs[j-1], z1 = zs[j];
    if (x1-x0 < BLOCK_EPSILON || z1-z0 < BLOCK_EPSILON || !bounds.some(([a,b,c,d]) => x0 >= a && x1 <= b && z0 >= c && z1 <= d)) continue;
    cells.add((j - 1) * xs.length + i - 1);
    for (const [x,z] of [[x0,z0], [x0,z1], [x1,z1], [x0,z0], [x1,z1], [x1,z0]]) {
      position.push(x, 0, z);
      uv.push(x / 1.25, z / 1.25);
    }
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.Float32BufferAttribute(position, 3));
  geometry.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
  geometry.computeVertexNormals();
  const occupied = (x, z) => cells.has(z * xs.length + x);
  let rect, best = 0;
  for (let z0 = 0; z0 < zs.length - 1; z0++) {
    const columns = Array(xs.length - 1).fill(true);
    for (let z1 = z0 + 1; z1 < zs.length; z1++) {
      const hz = (zs[z1] - zs[z0]) / 2 - 0.2;
      let x0 = 0;
      for (let x1 = 1; x1 < xs.length; x1++) {
        const x = x1 - 1;
        if (xs[x1] - xs[x] >= BLOCK_EPSILON && zs[z1] - zs[z1 - 1] >= BLOCK_EPSILON) {
          columns[x] &&= occupied(x, z1 - 1);
        }
        if (!columns[x]) { x0 = x1; continue; }
        const hx = (xs[x1] - xs[x0]) / 2 - 0.2;
        if (hx <= 0 || hz <= 0 || hx * hz <= best) continue;
        best = hx * hz;
        rect = {cx: (xs[x0] + xs[x1]) / 2, cz: (zs[z0] + zs[z1]) / 2, hx, hz};
      }
    }
  }
  return {geometry, rect, outline: gridPerimeter(xs, zs, occupied)};
}

// Trace only the outer edges of the occupied cells; holes and shared edges aren't exterior walls.
function gridPerimeter(xs, zs, occupied, tolerance = 0) {
  const W = xs.length, H = zs.length, edges = new Map(), next = new Map();
  const edge = (a, b) => {
    if (!edges.has(a)) edges.set(a, new Set());
    edges.get(a).add(b);
  };
  for (let z = 0; z < H - 1; z++) for (let x = 0; x < W - 1; x++) {
    if (!occupied(x, z)) continue;
    const a = z * W + x, b = a + 1, c = b + W, d = a + W;
    if (!z || !occupied(x, z - 1)) edge(a, b);
    if (x === W - 2 || !occupied(x + 1, z)) edge(b, c);
    if (z === H - 2 || !occupied(x, z + 1)) edge(c, d);
    if (!x || !occupied(x - 1, z)) edge(d, a);
  }
  // A pair of cells that touch only at a point must keep separate contours.
  const left = {[1]: W, [W]: -1, [-1]: -W, [-W]: 1};
  for (const [a, ends] of edges) for (const b of ends) {
    const exits = edges.get(b), turn = b + left[b - a];
    next.set(a * W * H + b, exits.has(turn) ? turn : exits.values().next().value);
  }
  const simplify = (ring, start, end) => {
    let split = -1, max = tolerance + 1e-6;
    for (let i = start + 1; i < end; i++) {
      const d = segmentDistance(ring[i], [ring[start], ring[end]]);
      if (d > max) { max = d; split = i; }
    }
    return split < 0 ? [ring[start]] : [...simplify(ring, start, split), ...simplify(ring, split, end)];
  };
  const rings = [];
  for (const [a, ends] of edges) for (const b of ends) {
    const ring = [];
    for (let i = a, j = b, key; next.has(key = i * W * H + j);) {
      ring.push([xs[i % W], zs[Math.floor(i / W)]]);
      const k = next.get(key);
      next.delete(key);
      i = j; j = k;
    }
    if (ring.length && ringSegments(ring).reduce((sum, [[ax, az], [bx, bz]]) => sum + ax * bz - bx * az, 0) > 0) {
      const contour = simplify([...ring, ring[0]], 0, ring.length);
      rings.push(contour.length >= 3 ? contour : ring);
    }
  }
  return rings;
}

/**
 * The plan of one storey: null when its walls enclose no usable floor (a signboard, an open frame), else
 * {geometry: the enclosed floor as a flat mesh in plan coordinates, inner: {x0, x1, z0, z1} its bounds,
 *  rect: {cx, cz, hx, hz} the largest free rectangle on it, areas: [{cx, cz, hx, hz, size}] the same for each room of the storey}.
 */
export function planOf(section, floor) {
  if (section.plans[floor] !== undefined) return section.plans[floor];
  const {tris, box} = section, {y, top, layout, blocks, slabOutline} = section.floors[floor];
  if (layout) {
    const geometry = floorFromRings(layout.outline);
    return (section.plans[floor] = {...planFromGeometry(geometry), outline: layout.outline, layout});
  }
  if (blocks) {
    const {geometry, outline, rect} = blockFloor(blocks);
    return (section.plans[floor] = {...planFromGeometry(geometry), outline, rect, generated: true});
  }
  const y1 = y + 0.3, y2 = Math.min(y + 1.2, top - 0.15);
  const x0 = box.x0 - CELL * 2, z0 = box.z0 - CELL * 2;
  const W = Math.ceil((box.x1 - box.x0) / CELL) + 4, H = Math.ceil((box.z1 - box.z0) / CELL) + 4;
  let blocked = new Uint8Array(W * H);

  // Walls and anything else standing on this storey, clipped to [y1, y2] in O(n) instead of O(n^2) full-triangle rasterization
  const clipYPlane = (poly, yBound, keepAbove) => {
    const out = [];
    const sign = keepAbove ? 1 : -1;
    for (let k = 0; k < poly.length; k++) {
      const p0 = poly[k], p1 = poly[(k + 1) % poly.length];
      const d0 = sign * (p0[1] - yBound), d1 = sign * (p1[1] - yBound);
      if (d0 >= 0) out.push(p0);
      if ((d0 >= 0) !== (d1 >= 0)) {
        const t = d0 / (d0 - d1);
        out.push([p0[0] + (p1[0] - p0[0]) * t, yBound, p0[2] + (p1[2] - p0[2]) * t]);
      }
    }
    return out;
  };
  const markCell = (px, pz) => {
    const gx = Math.floor((px - x0) / CELL), gz = Math.floor((pz - z0) / CELL);
    if (gx >= 0 && gz >= 0 && gx < W && gz < H) blocked[gz * W + gx] = 1;
  };
  const invStep = 1 / (CELL * 0.15);
  for (let i = 0; i < tris.length; i += 9) {
    const ay = tris[i + 1], by = tris[i + 4], cy = tris[i + 7];
    if (Math.max(ay, by, cy) < y1 || Math.min(ay, by, cy) > y2) continue;
    const ax = tris[i], az = tris[i + 2], ux = tris[i + 3] - ax, uy = by - ay, uz = tris[i + 5] - az;
    const wx = tris[i + 6] - ax, wy = cy - ay, wz = tris[i + 8] - az;
    // The underside of something that starts above the floor (a glass band, a lintel, a canopy) stands on nothing
    const ny = uz * wx - ux * wz;
    if (ny < 0 && -ny > 0.95 * Math.hypot(uy * wz - uz * wy, ny, ux * wy - uy * wx)) continue;
    let poly = [[ax, ay, az], [tris[i + 3], by, tris[i + 5]], [tris[i + 6], cy, tris[i + 8]]];
    if (Math.min(ay, by, cy) < y1) poly = clipYPlane(poly, y1, true);
    if (poly.length < 3) continue;
    if (Math.max(ay, by, cy) > y2) poly = clipYPlane(poly, y2, false);
    if (poly.length < 3) continue;
    // Mark all edges of the clipped horizontal slice (covers 100% of vertical walls in O(length/CELL) steps!)
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (let k = 0; k < poly.length; k++) {
      const p0 = poly[k], p1 = poly[(k + 1) % poly.length];
      minX = Math.min(minX, p0[0]); maxX = Math.max(maxX, p0[0]);
      minZ = Math.min(minZ, p0[2]); maxZ = Math.max(maxZ, p0[2]);
      const dx = p1[0] - p0[0], dz = p1[2] - p0[2];
      const steps = Math.min(250, Math.max(1, Math.ceil(Math.hypot(dx, dz) * invStep)));
      for (let s = 0; s <= steps; s++) {
        const f = s / steps;
        markCell(p0[0] + dx * f, p0[2] + dz * f);
      }
    }
    // For sloped/horizontal triangles with real XZ area, fill interior grid cells inside the clipped XZ polygon
    const gx0 = Math.max(0, Math.floor((minX - x0) / CELL));
    const gx1 = Math.min(W - 1, Math.floor((maxX - x0) / CELL));
    const gz0 = Math.max(0, Math.floor((minZ - z0) / CELL));
    const gz1 = Math.min(H - 1, Math.floor((maxZ - z0) / CELL));
    if (gx1 - gx0 >= 1 && gz1 - gz0 >= 1 && Math.abs(ny) > 1e-4) {
      const p0 = poly[0];
      for (let k = 1; k + 1 < poly.length; k++) {
        const p1 = poly[k], p2 = poly[k + 1];
        const v0x = p2[0] - p0[0], v0z = p2[2] - p0[2];
        const v1x = p1[0] - p0[0], v1z = p1[2] - p0[2];
        const det = v0x * v1z - v1x * v0z;
        if (Math.abs(det) < 1e-6) continue;
        const invDet = 1 / det;
        for (let gz = gz0; gz <= gz1; gz++) {
          const pz = z0 + (gz + 0.5) * CELL;
          const v2z = pz - p0[2];
          for (let gx = gx0; gx <= gx1; gx++) {
            if (blocked[gz * W + gx]) continue;
            const px = x0 + (gx + 0.5) * CELL;
            const v2x = px - p0[0];
            const u = (v2x * v1z - v1x * v2z) * invDet;
            const v = (v0x * v2z - v2x * v0z) * invDet;
            if (u >= -1e-4 && v >= -1e-4 && u + v <= 1.0001) blocked[gz * W + gx] = 1;
          }
        }
      }
    }
  }

  // Inside = free cells that cannot be reached from the edge of the grid
  const enclosed = walls => {
    const out = new Uint8Array(W * H), queue = [];
    const push = c => { if (!walls[c] && !out[c]) { out[c] = 1; queue.push(c); } };
    for (let x = 0; x < W; x++) { push(x); push((H - 1) * W + x); }
    for (let z = 0; z < H; z++) { push(z * W); push(z * W + W - 1); }
    while (queue.length) {
      const c = queue.pop(), x = c % W, z = (c - x) / W;
      if (x > 0) push(c - 1);
      if (x < W - 1) push(c + 1);
      if (z > 0) push(c - W);
      if (z < H - 1) push(c + W);
    }
    const inside = new Uint8Array(W * H);
    let total = 0;
    for (let c = 0; c < W * H; c++) if (!walls[c] && !out[c]) { inside[c] = 1; total++; }
    return {inside, total};
  };
  let found = enclosed(blocked);
  if (found.total * CELL * CELL < 3) {
    // An open doorway lets the outside in: close gaps up to two cells wide and look again
    const thick = new Uint8Array(W * H);
    for (let z = 0; z < H; z++) for (let x = 0; x < W; x++) {
      if (!blocked[z * W + x]) continue;
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, zz = z + dz;
        if (xx >= 0 && zz >= 0 && xx < W && zz < H) thick[zz * W + xx] = 1;
      }
    }
    blocked = thick;
    found = enclosed(blocked);
  }
  const {inside} = found;

  // Rooms: connected areas of at least 1.5 m2 (the inside of a planter or a column is not a room)
  const label = new Int32Array(W * H);
  let rooms = 0, area = 0;
  for (let c0 = 0; c0 < W * H; c0++) {
    if (!inside[c0] || label[c0]) continue;
    const cells = [c0];
    label[c0] = ++rooms;
    for (let i = 0; i < cells.length; i++) {
      const c = cells[i], x = c % W;
      for (const d of [x > 0 ? c - 1 : -1, x < W - 1 ? c + 1 : -1, c - W, c + W]) {
        if (d >= 0 && d < W * H && inside[d] && !label[d]) { label[d] = rooms; cells.push(d); }
      }
    }
    if (cells.length * CELL * CELL < 1.5) for (const c of cells) inside[c] = 0;
    else area += cells.length * CELL * CELL;
  }
  if (area < 3) return (section.plans[floor] = null);

  // Largest free rectangle: long ones count only up to 2.2 times their short side,
  const heights = new Int32Array(W + 1);
  let best = null;
  // and a room near the gate counts for more than one at the back
  const score = (w, h, x, z) => Math.min(w, 2.2 * h) * Math.min(h, 2.2 * w) *
    (1 + Math.exp(-Math.hypot(x0 + (x + w / 2) * CELL - section.gate[0], z0 + (z + h / 2) * CELL - section.gate[1]) / 5));
  for (let z = 0; z < H; z++) {
    for (let x = 0; x < W; x++) heights[x] = inside[z * W + x] ? heights[x] + 1 : 0;
    const stack = [];
    for (let x = 0; x <= W; x++) {
      const h = x < W ? heights[x] : 0;
      let start = x;
      while (stack.length && stack[stack.length - 1][1] >= h) {
        const [sx, sh] = stack.pop();
        const value = sh > 0 ? score(x - sx, sh, sx, z - sh + 1) : 0;
        if (value > (best?.score || 0)) best = {score: value, x: sx, z: z - sh + 1, w: x - sx, h: sh};
        start = sx;
      }
      stack.push([start, h]);
    }
  }
  const trim = (from, size, cap) => size > cap ? [from + (size - cap) / 2, cap] : [from, size];
  const [rx, rw] = trim(best.x, best.w, 2.2 * best.h), [rz, rh] = trim(best.z, best.h, 2.2 * best.w);
  const rect = {cx: x0 + (rx + rw / 2) * CELL, cz: z0 + (rz + rh / 2) * CELL, hx: rw * CELL / 2 - 0.3, hz: rh * CELL / 2 - 0.3};
  if (rect.hx < 0.6 || rect.hz < 0.6) return (section.plans[floor] = null);

  // Every room of the storey with its own largest free rectangle, widest room first: a wing is furnished like the main block
  const areas = [];
  for (let id = 1; id <= rooms; id++) {
    let size = 0, top = null;
    heights.fill(0);
    for (let z = 0; z < H; z++) {
      for (let x = 0; x < W; x++) {
        const mine = inside[z * W + x] && label[z * W + x] === id;
        heights[x] = mine ? heights[x] + 1 : 0;
        size += mine ? 1 : 0;
      }
      const stack = [];
      for (let x = 0; x <= W; x++) {
        const h = x < W ? heights[x] : 0;
        let start = x;
        while (stack.length && stack[stack.length - 1][1] >= h) {
          const [sx, sh] = stack.pop(), value = Math.min(x - sx, 3 * sh) * Math.min(sh, 3 * (x - sx));
          if (value > (top?.value || 0)) top = {value, x: sx, z: z - sh + 1, w: x - sx, h: sh};
          start = sx;
        }
        stack.push([start, h]);
      }
    }
    if (!top) continue;
    const area = {cx: x0 + (top.x + top.w / 2) * CELL, cz: z0 + (top.z + top.h / 2) * CELL, hx: top.w * CELL / 2 - 0.3, hz: top.h * CELL / 2 - 0.3, size: size * CELL * CELL};
    if (area.hx >= 0.5 && area.hz >= 0.5) areas.push(area);
  }
  areas.sort((a, b) => b.size - a.size);

  // Measured props and massing seams are not floor openings. Approved stair and void cuts are applied separately.
  const outline = slabOutline ?? gridPerimeter(Array.from({length: W + 1}, (_, x) => x0 + x * CELL),
    Array.from({length: H + 1}, (_, z) => z0 + z * CELL), (x, z) => {
      const c = z * W + x;
      return inside[c] || (blocked[c] && ((x > 0 && inside[c - 1]) || (x + 1 < W && inside[c + 1]) || inside[c - W] || inside[c + W]));
    }, CELL);
  const geometry = floorFromRings(outline);
  return (section.plans[floor] = {...planFromGeometry(geometry), rect, rooms, areas, outline});
}

const MAX_HOLES = 4;

function outsideRings(rings) {
  return rings.filter(ring => !rings.some(other => other !== ring && insideRing(ring[0], other)));
}

function perimeterEdges(ring) {
  const edges = ringSegments(ring);
  const corners = edges.map(([[x, z], [bx, bz]], i) => {
    const [ax, az] = edges[(i + edges.length - 1) % edges.length][0];
    const ux = x - ax, uz = z - az, vx = bx - x, vz = bz - z;
    return ux * vx + uz * vz < Math.cos(Math.PI / 6) * Math.hypot(ux, uz) * Math.hypot(vx, vz);
  });
  return edges.map(([a, b], i) => ({a, b, jambs: [a, b].filter((_, j) => corners[(i + j) % edges.length])}));
}

// In each interval across the orthographic view, return only the backmost edge. This also
// hides recessed side walls when another part of a stepped or concave footprint is behind them.
function farEdges(edges, dx, dz) {
  const across = ([x, z]) => x * dz - z * dx;
  const projected = edges.map(({a, b, jambs}) => {
    const u = across(a), v = across(b);
    return {a, b, u, v, jambs, lo: Math.min(u, v), hi: Math.max(u, v)};
  });
  const breaks = [...new Set(projected.flatMap(({u, v}) => [u, v]))].sort((a, b) => a - b);
  const spans = [];
  for (let i = 1; i < breaks.length; i++) {
    const lo = breaks[i - 1], hi = breaks[i], mid = (lo + hi) / 2;
    if (hi - lo < 1e-5) continue;
    let far = null, depth = -Infinity;
    for (const edge of projected) {
      if (mid <= edge.lo || mid >= edge.hi) continue;
      const {a, b, u, v} = edge, t = (mid - u) / (v - u);
      const d = (a[0] + (b[0] - a[0]) * t) * dx + (a[1] + (b[1] - a[1]) * t) * dz;
      if (d > depth) { depth = d; far = edge; }
    }
    if (!far) continue;
    if (spans.at(-1)?.edge === far && spans.at(-1).hi === lo) spans.at(-1).hi = hi;
    else spans.push({edge: far, lo, hi});
  }
  return spans.map(({edge: {a, b, u, v, jambs}, lo, hi}) => ({
    jambs,
    endpoints: [lo, hi].map(p => {
      const t = (p - u) / (v - u);
      return [T.MathUtils.lerp(a[0], b[0], t), T.MathUtils.lerp(a[1], b[1], t)];
    }),
  }));
}

const FRAME_HALF_WIDTH = 0.04;
const MULLION_SPACING = 1.35;
const CORNER_FRAME_WIDTH = 0.08;

function frameBands(from, to, bays, clipFrom = from, clipTo = to) {
  return Array.from({length: Math.max(0, bays - 1)}, (_, i) => {
    const mid = T.MathUtils.lerp(from, to, (i + 1) / bays);
    return [Math.max(clipFrom, mid - FRAME_HALF_WIDTH), Math.min(clipTo, mid + FRAME_HALF_WIDTH)];
  }).filter(([lo, hi]) => hi > lo);
}

function clipHalfPlane(poly, slopeX, dxDy, keepRight = true) {
  const sign = keepRight ? 1 : -1;
  const dist = v => sign * (v[0] - (slopeX + dxDy * v[1]));
  const out = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const da = dist(a), db = dist(b);
    if (da >= -1e-5) out.push(a);
    if ((da >= -1e-5) !== (db >= -1e-5)) {
      const t = da / (da - db);
      out.push([
        a[0] + (b[0] - a[0]) * t,
        a[1] + (b[1] - a[1]) * t,
        a[2] + (b[2] - a[2]) * t,
      ]);
    }
  }
  return out;
}

function pushPoly(dest, poly) {
  for (let k = 1; k + 1 < poly.length; k++) {
    dest.push(...poly[0], ...poly[k], ...poly[k + 1]);
  }
}

const SLANT_JAMB_MARGIN = 0.16;

function wallFaces(edges, height, glazing, leftSlope = null, balconyDoor = null) {
  const plaster = [], glass = [], framing = [];
  // Share floor-relative transom heights so adjoining panes meet even with different sills and heads.
  const floorTransoms = frameBands(0, height, Math.max(2, Math.round(height / MULLION_SPACING)));
  const sorted = values => [...new Set(values)].sort((a, b) => a - b);
  const inBand = (bands, at) => bands.some(([lo, hi]) => at > lo && at < hi);
  for (const {endpoints: [[ax, az], [bx, bz]], jambs} of edges) {
    const len = Math.hypot(bx - ax, bz - az), tx = (bx - ax) / len, tz = (bz - az) / len;
    const isSlantedLeft = !!(leftSlope && Math.abs(ax - leftSlope.x) < 0.05 && Math.abs(bx - leftSlope.x) < 0.05);
    const project = ([x, z]) => (x - ax) * tx + (z - az) * tz;
    const offset = ([x, z]) => (x - ax) * tz - (z - az) * tx;
    const corners = jambs.map(project);
    let doorCut = null;
    if (balconyDoor && Math.abs(ax - balconyDoor.x) < 0.05 && Math.abs(bx - balconyDoor.x) < 0.05) {
      const da = project([balconyDoor.x, balconyDoor.z0]), db = project([balconyDoor.x, balconyDoor.z1]);
      const d0 = Math.max(0, Math.min(da, db)), d1 = Math.min(len, Math.max(da, db));
      if (d1 - d0 > 0.2) doorCut = { x0: d0, x1: d1, hi: Math.min(2.38, height - 0.25) };
    }
    const panes = glazing.flatMap(({left, right, lo, hi}) => {
      if (Math.max(Math.abs(offset(left)), Math.abs(offset(right))) > 0.42) return [];
      const a = project(left), b = project(right);
      const from = Math.min(a, b), to = Math.max(a, b);
      const x0 = Math.max(0, from), x1 = Math.min(len, to);
      if (x1 - x0 <= 0.015) return [];
      // Derive the grid from the whole pane, so it stays fixed as the camera clips its edges.
      const mullions = frameBands(from, to, Math.round((to - from) / MULLION_SPACING), x0, x1);
      const transoms = hi - lo < 1.4 ? [] : floorTransoms.filter(([bottom, top]) => lo <= bottom && top <= hi);
      // Finish tall glazing at real bends, never at the moving ends of a visible segment.
      if (transoms.length) for (const t of corners) {
        const start = Math.max(x0, t - CORNER_FRAME_WIDTH), end = Math.min(x1, t + CORNER_FRAME_WIDTH);
        if (end > start) mullions.push([start, end]);
      }
      return [{x0, x1, lo, hi, mullions, transoms}];
    });
    const xs = sorted([0, len, ...(doorCut ? [doorCut.x0, doorCut.x1] : []), ...panes.flatMap(p => [p.x0, p.x1, ...p.mullions.flat()])]);
    for (let i = 1; i < xs.length; i++) {
      const x0 = xs[i - 1], x1 = xs[i], mx = (x0 + x1) / 2;
      const inDoorX = !!(doorCut && mx > doorCut.x0 && mx < doorCut.x1);
      const strip = panes.filter(p => mx > p.x0 && mx < p.x1);
      const ys = sorted([0, height, ...(inDoorX ? [doorCut.hi] : []), ...strip.flatMap(p => [p.lo, p.hi, ...p.transoms.flat()])]);
      for (let j = 1; j < ys.length; j++) {
        const y0 = ys[j - 1], y1 = ys[j], my = (y0 + y1) / 2;
        if (inDoorX && my < doorCut.hi) continue;
        const glazed = strip.filter(p => my > p.lo && my < p.hi);
        const framed = glazed.some(p => inBand(p.mullions, mx) || inBand(p.transoms, my));
        const dest = framed ? framing : glazed.length ? glass : plaster;
        if (isSlantedLeft) {
          for (const [t, y] of [[x0,y0], [x1,y0], [x1,y1], [x0,y0], [x1,y1], [x0,y1]]) {
            dest.push(ax + t * tx + leftSlope.dxDy * y, y, az + t * tz);
          }
        } else if (leftSlope) {
          const quad = [
            [ax + x0 * tx, y0, az + x0 * tz],
            [ax + x1 * tx, y0, az + x1 * tz],
            [ax + x1 * tx, y1, az + x1 * tz],
            [ax + x0 * tx, y1, az + x0 * tz],
          ];
          const inside = clipHalfPlane(quad, leftSlope.x, leftSlope.dxDy, true);
          if (inside.length < 3) continue;
          if (dest === plaster) {
            pushPoly(plaster, inside);
          } else {
            const innerX = leftSlope.x + SLANT_JAMB_MARGIN;
            const trim = clipHalfPlane(inside, innerX, leftSlope.dxDy, false);
            const openPane = clipHalfPlane(inside, innerX, leftSlope.dxDy, true);
            if (trim.length >= 3) pushPoly(plaster, trim);
            if (openPane.length >= 3) pushPoly(dest, openPane);
          }
        } else {
          for (const [t, y] of [[x0,y0], [x1,y0], [x1,y1], [x0,y0], [x1,y1], [x0,y1]]) {
            dest.push(ax + t * tx, y, az + t * tz);
          }
        }
      }
    }
  }
  return [plaster, glass, framing];
}

// Persistent cutaway shell material pool: keeps compiled WebGL clipping shaders warm across clicks
// instead of gl.deleteProgram() + synchronous D3D11 HLSL re-compilation on every building inspection!
const _cutShellMatPool = new WeakMap();
const _wallShellMatPool = [];

/**
 * The original shell is shared below the floor cut. Above it, only the perimeter of the active
 * floor is drawn, without massing box faces, roof slabs or partitions inside the room.
 */
export function buildShell(host, layer, open = true) {
  const down = () => new T.Plane(new T.Vector3(0, -1, 0), 0);
  const planes = {stub: down(), cut: down()};
  const clip = open ? [planes.stub] : [];
  const aboveSlabClip = open ? [down()] : [];
  const group = new T.Group();
  group.name = 'interior-shell';
  group.layers.set(layer);
  const made = new Map();
  const windows = [];
  // Openings cut through the shell's slabs (the stair coming up, a double-height void): world -> unit box of each
  const holes = {uHoles: {value: Array.from({length: MAX_HOLES}, () => new T.Matrix4())}, uHoleN: {value: 0}};
  const makeHoled = (source, holeUniforms) => shader => {
    source.onBeforeCompile?.(shader);
    Object.assign(shader.uniforms, holeUniforms);
    shader.vertexShader = 'varying vec3 vHoleW;\n' + shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      vec4 holeW = vec4(transformed, 1.0);
      #ifdef USE_INSTANCING
        holeW = instanceMatrix * holeW;
      #endif
      vHoleW = (modelMatrix * holeW).xyz;`);
    shader.fragmentShader = `uniform mat4 uHoles[${MAX_HOLES}];\nuniform int uHoleN;\nvarying vec3 vHoleW;\n` +
      shader.fragmentShader.replace('void main() {', `void main() {
      for (int i = 0; i < ${MAX_HOLES}; i++) {
        if (i >= uHoleN) break;
        if (all(lessThan(abs((uHoles[i] * vec4(vHoleW, 1.0)).xyz), vec3(1.0)))) discard;
      }`);
  };
  const cut = source => {
    if (!made.has(source)) {
      const slotKey = (open ? 'open:' : 'closed:') + (source.userData.cutawayAboveSlab ? 'above' : 'main');
      let bucket = _cutShellMatPool.get(source);
      if (!bucket) { bucket = {}; _cutShellMatPool.set(source, bucket); }
      let m = bucket[slotKey];
      if (!m) {
        m = source.clone();
        const sharedHoles = {uHoles: {value: Array.from({length: MAX_HOLES}, () => new T.Matrix4())}, uHoleN: {value: 0}};
        m.userData._sharedHoles = sharedHoles;
        // clone() drops shader hooks: keep the hand-painted wash of the original
        m.onBeforeCompile = makeHoled(source, sharedHoles);
        m.customProgramCacheKey = () => source.customProgramCacheKey() + '|holes';
        m.side = T.DoubleSide;
        if (open) m.shadowSide = source.userData.cutawayShadowSide ?? m.shadowSide;
        m.clipShadows = true;
        bucket[slotKey] = m;
      }
      // Bind active shell's clipping plane array & reset hole count without invalidating WebGLProgram!
      m.clippingPlanes = source.userData.cutawayAboveSlab ? aboveSlabClip : clip;
      m.userData._sharedHoles.uHoleN.value = 0;
      made.set(source, m);
    }
    return made.get(source);
  };
  host.updateMatrixWorld(true);
  host.traverseVisible(m => {
    if (!m.isMesh || m.userData.exteriorOnly || !m.geometry?.attributes?.position) return;
    if (open && m.userData.windowPane) windows.push({mesh:m, ...m.userData.windowPane});
    if (open && m.userData.windowPanes) for (const pane of m.userData.windowPanes) windows.push({mesh:m, ...pane});
    const source = m.userData.svOriginalMaterial || m.material;
    const material = Array.isArray(source) ? source.map(cut) : cut(source);
    const copy = m.isInstancedMesh ? new T.InstancedMesh(m.geometry, material, m.count) : new T.Mesh(m.geometry, material);
    if (m.isInstancedMesh) { copy.instanceMatrix = m.instanceMatrix; copy.instanceColor = m.instanceColor; }
    copy.matrixAutoUpdate = false;
    copy.matrix.copy(m.matrixWorld);
    // Glass lets the sun through onto the floor inside
    const clear = [source].flat().every(s => s.transparent && s.opacity < 0.8);
    copy.castShadow = m.castShadow && !clear;
    copy.receiveShadow = !open || [source].flat().some(s => s.userData.cutawayReceiveShadow !== false);
    copy.layers.set(layer);
    copy.userData.clip = Array.isArray(material) ? clip : material.clippingPlanes;
    copy.userData.interior = true;
    group.add(copy);
  });
  const reveal = new T.Plane(new T.Vector3(0, 1, 0), 0);
  const wallClip = [planes.cut, reveal];
  if (open && !_wallShellMatPool.length) {
    [{color: 0xe2dbcb, roughness: 0.85},
      {color: 0x2d8781, roughness: 0.24, transparent: true, opacity: 0.72, depthWrite: false, forceSinglePass: true},
      {color: 0x929f96, roughness: 0.46, metalness: 0.22}]
      .forEach(style => _wallShellMatPool.push(new T.MeshStandardMaterial({...style, side: T.DoubleSide, clippingPlanes: wallClip})));
  }
  const wallMats = open ? _wallShellMatPool.map(m => { m.clippingPlanes = wallClip; return m; }) : [];
  const wall = open ? new T.Mesh(new T.BufferGeometry(), wallMats) : null;
  if (wall) {
    wall.name = 'cutaway-perimeter';
    wall.layers.set(layer);
    wall.receiveShadow = true;
    wall.userData.clip = wallClip;
    wall.userData.interior = true;
    group.add(wall);
  }
  let activeFloor, edges, glazing, leftSlope, balconyDoor, prevX, prevZ;
  const showPerimeter = (section, floor, forward) => {
    reveal.constant = -planes.stub.constant;
    const {pos, rot} = section, {y, top, layout} = section.floors[floor];
    const cos = Math.cos(rot), sin = Math.sin(rot);
    const reach = Math.hypot(forward.x, forward.z) || 1;
    const dx = (forward.x * cos - forward.z * sin) / reach, dz = (forward.x * sin + forward.z * cos) / reach;
    if (activeFloor !== floor) {
      edges = outsideRings(planOf(section, floor)?.outline ?? []).flatMap(perimeterEdges);
      leftSlope = layout?.leftSlope || null;
      balconyDoor = layout?.balconyDoor || null;
      const local = p => {
        const x = p.x - pos.x, z = p.z - pos.z;
        return [x * cos - z * sin, x * sin + z * cos];
      };
      glazing = windowSpansAtFloor(windows, y, top).flatMap(({left, right, lo, hi}) => {
        const bottom = Math.max(0, lo - y), head = Math.min(top - y, hi - y);
        return head - bottom > 0.12 ? [{left: local(left), right: local(right), lo: bottom, hi: head}] : [];
      });
      activeFloor = floor;
      prevX = prevZ = undefined;
      wall.position.set(pos.x, y, pos.z);
      wall.rotation.y = rot;
    }
    if (Math.hypot(dx - prevX, dz - prevZ) < 0.005) return;
    prevX = dx; prevZ = dz;
    const faces = wallFaces(farEdges(edges, dx, dz), top - y, glazing, leftSlope, balconyDoor);
    const size = faces.reduce((total, vertices) => total + vertices.length, 0);
    let {geometry} = wall, position = geometry.getAttribute('position');
    if (!position || position.array.length < size) {
      geometry.dispose();
      geometry = wall.geometry = new T.BufferGeometry();
      position = new T.BufferAttribute(new Float32Array(Math.max(18, size, (position?.array.length ?? 0) * 2)), 3);
      geometry.setAttribute('position', position.setUsage(T.DynamicDrawUsage));
    }
    geometry.clearGroups();
    geometry.setDrawRange(0, size / 3);
    let at = 0;
    faces.forEach((vertices, i) => {
      if (vertices.length) {
        position.array.set(vertices, at);
        geometry.addGroup(at / 3, vertices.length / 3, i);
        at += vertices.length;
      }
    });
    position.needsUpdate = true;
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();
  };
  /** Cuts these openings through the slabs: [{matrix, x0, x1, y0, y1, z0, z1}], box in the frame of `matrix`. */
  const setHoles = (list = []) => {
    const at = new T.Matrix4(), list4 = list.slice(0, MAX_HOLES);
    list4.forEach(({matrix, x0, x1, y0, y1, z0, z1}, i) => holes.uHoles.value[i].copy(matrix)
      .multiply(at.makeTranslation((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2))
      .multiply(new T.Matrix4().makeScale((x1 - x0) / 2, (y1 - y0) / 2, (z1 - z0) / 2)).invert());
    holes.uHoleN.value = list4.length;
    for (const m of made.values()) {
      const sh = m.userData._sharedHoles;
      if (!sh) continue;
      for (let i = 0; i < list4.length; i++) sh.uHoles.value[i].copy(holes.uHoles.value[i]);
      sh.uHoleN.value = list4.length;
    }
  };
  const setStub = (height, aboveSlabHeight = height) => {
    planes.stub.constant = height;
    if (open) aboveSlabClip[0].constant = aboveSlabHeight;
  };
  return {group, planes, windows, setHoles, setStub, showPerimeter, dispose() {
    group.removeFromParent();
    wall?.geometry.dispose();
    // Pooled shell & wall materials stay warm in _cutShellMatPool / _wallShellMatPool to avoid GPU shader re-compile stalls!
  }};
}
