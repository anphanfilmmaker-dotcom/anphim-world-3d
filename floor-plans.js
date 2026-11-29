/**
 * The floor plans An approved for the seven facility buildings (de-xuat-mat-bang-16-toa), drawn from the real walls.
 * Metres in the building's own plan frame (sectionOf: x, z; +z is the gate side of most buildings). level: storey floor above
 * the bottom of the building. Each room: what it is for (use: room, storage = no workplace, equipment = machines only, no room),
 * its outline box and the free rectangles left once the stair is kept clear. stair: its footprint, and the foot and head of the flight.
 */
import * as T from 'three';

export const FLOOR_PLANS = {
  'bld:facility:drive': [
    {level: 0.9, rooms: [{name: "Tiếp nhận – kho dự án đang chạy", use: 'room', box: [-2.9, 2.88, -4.7, 0.98], zones: [[-0.7, 2.55, -4.65, 0.9], [-2.85, -0.8, -1.15, 0.85]]}, {name: "Tra cứu thư mục", use: 'room', box: [3.31, 8.28, -4.68, -0.54], zones: [[3.46, 8.21, -4.63, -0.58]]}], stair: {box: [-2.62, -0.75, -4.65, -1.22], from: [-1.69, -2.22], to: [-1.69, -4.65], width: 1.87, steps: 10}},
    {level: 4.3, rooms: [{name: "Kho dự án đã hoàn thành", use: 'storage', box: [-3.03, 0.19, -4.84, 0.98], zones: [[-2.88, 0.07, -1.14, 0.86]]}], stair: {box: [-2.62, -0.75, -4.65, -1.22], from: [-1.69, -2.22], to: [-1.69, -4.65], width: 1.87, steps: 10}}
  ],
  'bld:facility:hermes': [
    {level: 0.4, rooms: [{name: "Xưởng quét mail và tiếp nhận chi phí", use: 'room', box: [-3.62, 3.62, -3.71, 3.23], zones: [[0.23, 2.53, -2.61, 2.44]]}], stair: {box: [-1.8, 0.18, -2.12, 1.3], from: [-0.81, 0.3], to: [-0.81, -2.12], width: 1.98, steps: 10}},
    {level: 4.0, cut: 0.55, rooms: [{name: "Soạn bài và duyệt bài chờ", use: 'room', box: [-2.91, 2.91, -3.0, 2.82], zones: [[0.24, 2.04, -2.05, 1.85]]}], stair: {box: [-1.8, 0.18, -2.12, 1.3], from: [-0.81, 0.3], to: [-0.81, -2.12], width: 1.98, steps: 10}}
  ],
  'bld:facility:supabase': [
    {level: 0.32, rooms: [{name: "Sảnh vận hành, thông tầng", use: 'room', box: [0.64, 3.85, -3.36, 2.26], zones: [[0.69, 1.94, -3.31, 2.19], [2.04, 3.79, 0.29, 2.19]]}, {name: "Kho máy sao lưu", use: 'storage', box: [-3.79, -0.12, -3.36, 1.1], zones: [[-3.74, -0.19, -3.31, 1.04]]}], stair: {box: [2.0, 3.85, -3.24, 0.24], from: [2.92, -0.76], to: [2.92, -3.24], width: 1.85, steps: 10}},
    {level: 1.88, rooms: [{name: "Tủ dữ liệu phục vụ campus · A", use: 'room', box: [-3.79, 0.52, -3.36, 2.25], zones: [[-3.74, 0.46, -3.31, 2.19]]}], stair: {box: [2.0, 3.85, -3.24, 0.24], from: [2.92, -0.76], to: [2.92, -3.24], width: 1.85, steps: 10}},
    {level: 3.46, rooms: [{name: "Tủ dữ liệu phục vụ campus · B", use: 'room', box: [-3.79, 0.52, -3.36, 2.25], zones: [[-3.74, 0.46, -3.31, 2.19]]}], stair: {box: [2.0, 3.85, -3.24, 0.24], from: [2.92, -0.76], to: [2.92, -3.24], width: 1.85, steps: 10}},
    {level: 5.04, rooms: [{name: "Tủ dữ liệu phục vụ campus · C", use: 'room', box: [-3.9, 3.92, -3.5, 2.32], zones: [[-3.75, 0.51, -3.4, 2.25]]}], stair: {box: [2.0, 3.85, -3.24, 0.24], from: [2.92, -0.76], to: [2.92, -3.24], width: 1.85, steps: 10}}
  ],
  'bld:facility:oracle': [
    {level: 0.4, rooms: [{name: "Sảnh cột và tủ kết nối campus", use: 'room', box: [-5.99, 5.99, -4.45, 3.52], zones: [[-5.89, -1.04, -4.25, 3.3], [1.21, 5.87, -4.25, 3.3], [-0.93, 1.12, -4.4, -1.9]]}], stair: {box: [-0.96, 1.15, -1.85, 1.91], from: [0.09, 0.91], to: [0.09, -1.85], width: 2.11, steps: 10}},
    {level: 4.4, rooms: [{name: "Máy chủ Hermes", use: 'room', box: [-5.73, -1.12, -4.2, 2.54], zones: [[-5.68, -1.18, -4.15, 2.5]]}, {name: "Máy chủ Telegram Bot", use: 'room', box: [1.3, 5.72, -4.2, 2.54], zones: [[1.35, 5.65, -4.15, 2.5]]}], stair: {box: [-0.96, 1.15, -1.85, 1.91], from: [0.09, 0.91], to: [0.09, -1.85], width: 2.11, steps: 10}}
  ],
  'bld:facility:google': [
    {level: 0.9, rooms: [{name: "Máy Google & tủ phục vụ campus", use: 'room', box: [-1.68, 1.55, -5.01, 1.85], zones: [[-0.48, 1.22, -4.96, 1.79], [-1.63, -0.58, -1.26, 1.79]]}, {name: "Máy Drive", use: 'room', box: [1.99, 7.25, -2.62, 1.86], zones: [[2.19, 7.19, -2.57, 1.78]]}], stair: {box: [-1.64, -0.52, -4.72, -1.34], from: [-1.08, -1.68], to: [-1.08, -4.72], width: 1.12, steps: 9}},
    {level: 3.5, rooms: [{name: "Máy Google", use: 'room', box: [-1.68, 1.55, -5.01, 1.85], zones: [[-0.48, 1.22, -4.96, 1.79], [-1.63, -0.58, -1.26, 1.79]]}, {name: "Máy Gmail", use: 'room', box: [1.99, 7.25, -2.62, 1.86], zones: [[2.19, 7.19, -2.57, 1.78]]}], stair: {box: [-1.64, -0.52, -4.72, -1.34], from: [-1.08, -1.68], to: [-1.08, -4.72], width: 1.12, steps: 9}},
    {level: 6.1, rooms: [{name: "Máy Google", use: 'room', box: [-1.76, 1.76, -5.11, 1.93], zones: [[-0.46, 1.64, -4.96, 1.74], [-1.66, -0.56, -1.26, 1.74]]}], stair: {box: [-1.64, -0.52, -4.72, -1.34], from: [-1.08, -1.68], to: [-1.08, -4.72], width: 1.12, steps: 9}}
  ],
  'bld:facility:telegram': [
    {level: 0.5, rooms: [{name: "Điều khiển bot và tủ thông báo", use: 'room', box: [-4.95, 0.29, -1.94, 2.85], zones: [[-4.7, 0.05, -1.83, 2.72]]}, {name: "Tủ tiếp sóng tại chân tháp", use: 'equipment', box: [2.38, 4.0, -2.17, 1.32], zones: [[2.63, 3.63, -1.62, 0.73]]}], stair: {box: [1.65, 2.58, -1.68, 0.59], from: [2.12, 0.36], to: [2.12, -1.68], width: 0.93, steps: 9}},
    {level: 3.8, rooms: [{name: "Tủ tiếp sóng dưới chảo", use: 'equipment', box: [0.82, 3.67, -1.88, 0.97], zones: [[2.62, 3.37, -1.23, 0.32]]}], stair: {box: [1.65, 2.58, -1.68, 0.59], from: [2.12, 0.36], to: [2.12, -1.68], width: 0.93, steps: 9}}
  ],
  'bld:facility:reserve': [
    {level: 0.4, rooms: [{name: "Không gian két và kệ dự trữ", use: 'storage', box: [-3.29, 3.29, -3.46, 3.12], zones: [[-3.25, 3.26, -2.81, 2.44]]}]}
  ]
};

/**
 * Puts the approved storeys on a measured building: a measured floor within 15 cm of an approved level is kept,
 * an approved level the measurement merged into another storey (Database) is added. section.approved[i] is then
 * the approved plan of section.floors[i]. Buildings without an approved plan are left as measured.
 */
/** Floor left open over a double-height room below, as [x0, x1, z0, z1]: the Database lobby goes up through storeys 2 and 3. */
export const VOIDS = {
  'bld:facility:supabase': [[], [[0.52, 3.85, 0.24, 2.26]], [[0.52, 3.85, 0.24, 2.26]], []]
};

export function approveSection(section, id) {
  const plans = FLOOR_PLANS[id];
  if (!plans || section.approved) return section;
  const base = section.box.y0, measured = section.floors;
  const floors = plans.map((p, i) => {
    const y = base + p.level, next = plans[i + 1] ? base + plans[i + 1].level : Infinity;
    const same = measured.find(f => Math.abs(f.y - y) < 0.15), over = measured.findLast(f => f.y <= y + 0.15) || measured[0];
    return {y: same ? same.y : y, top: Math.min(same ? same.top : over.top, next)};
  });
  section.floors = floors;
  section.plans = [];
  section.approved = plans.map((p, i) => ({...p, void: VOIDS[id]?.[i] || []}));
  return section;
}

/**
 * The floor of a storey with holes cut in it (a stair opening, the void over a double-height room).
 * `geometry` is a planOf floor: axis-aligned quads, six vertices each.
 */
/** The part of convex polygon `poly` ([[x, z], ...]) on one side of the line axis = v (axis 0 is x, 1 is z). */
function clip(poly, axis, v, below) {
  const out = [], inside = p => below ? p[axis] <= v : p[axis] >= v;
  poly.forEach((p, i) => {
    const q = poly[(i + 1) % poly.length];
    if (inside(p)) out.push(p);
    if (inside(p) !== inside(q)) {
      const t = (v - p[axis]) / (q[axis] - p[axis]);
      out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
    }
  });
  return out;
}
const area = poly => Math.abs(poly.reduce((s, p, i) => { const q = poly[(i + 1) % poly.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0)) / 2;

/** A copy of a flat floor geometry (any triangles) with the given rectangles [x0, x1, z0, z1] cut out. */
export function holedFloor(geometry, holes) {
  if (!holes.length) return geometry.clone();
  const flat = geometry.index ? geometry.toNonIndexed() : geometry, src = flat.attributes.position.array, position = [], uv = [];
  for (let i = 0; i < src.length; i += 9) {
    let parts = [[[src[i], src[i + 2]], [src[i + 3], src[i + 5]], [src[i + 6], src[i + 8]]]];
    for (const [hx0, hx1, hz0, hz1] of holes) {
      parts = parts.flatMap(p => {
        const xs = p.map(v => v[0]), zs = p.map(v => v[1]);
        if (hx0 >= Math.max(...xs) || hx1 <= Math.min(...xs) || hz0 >= Math.max(...zs) || hz1 <= Math.min(...zs)) return [p];
        const mid = clip(clip(p, 0, hx0, false), 0, hx1, true);
        return [clip(p, 0, hx0, true), clip(p, 0, hx1, false), clip(mid, 1, hz0, true), clip(mid, 1, hz1, false)]
          .filter(q => q.length >= 3 && area(q) > 1e-4);
      });
    }
    for (const p of parts) for (let j = 1; j < p.length - 1; j++) for (const [x, z] of [p[0], p[j], p[j + 1]]) { position.push(x, 0, z); uv.push(x / 1.25, z / 1.25); }
  }
  if (flat !== geometry) flat.dispose();
  const out = new T.BufferGeometry();
  out.setAttribute('position', new T.Float32BufferAttribute(position, 3));
  out.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
  out.computeVertexNormals();
  return out;
}

/** What is cut out of a storey's floor: the void over a double-height room, and the stair coming up from the storey below. */
export function floorHoles(storey, above) {
  if (!storey) return [];
  return [...storey.void, ...(above && storey.stair ? [storey.stair.box] : [])];
}
