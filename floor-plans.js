/**
 * The floor plans An approved for the seven facility buildings (de-xuat-mat-bang-16-toa), drawn from the real walls.
 * Metres in the building's own plan frame (sectionOf: x, z; +z is the gate side of most buildings). level: storey floor above
 * the bottom of the building. Each room: what it is for (use: room, storage = no workplace, equipment = machines only, no room),
 * its outline box and the free rectangles left once the stair is kept clear. stair: its footprint, and the foot and head of the flight.
 */
import * as T from 'three';
import { planOf } from './building-section.js';

const googleLowerSlab = [[
  [-1.70,-5.25], [1.90,-5.05], [1.90,-3.00], [7.30,-3.00],
  [7.70,-2.25], [7.50,1.95], [-1.70,2.15]
]];

// Fit the 24-sided relay pedestal with a small overhang to cover the shell at the cut.
const telegramUpperSlab = [Array.from({length: 24}, (_, i) => {
  const angle = i * Math.PI / 12;
  return [2.247 + 1.62 * Math.sin(angle), -0.458 + 1.62 * Math.cos(angle)];
})];

// Keep the fourth-floor front edge straight over both the curtain wall and the recessed window band.
const databaseUpperSlab = [[[-3.975, -3.63], [3.825, -3.63], [4.225, -3.23], [4.025, 2.57], [-3.775, 2.57], [-4.175, 2.17]]];

export const FLOOR_PLANS = {
  'bld:facility:drive': [
    {level: 0.35, measureLevel: 0.9, rooms: [{name: "Tiếp nhận – kho dự án đang chạy", use: 'room', box: [-2.9, 2.88, -4.7, 0.98], zones: [[-0.8, 2.55, -4.65, 0.9], [-2.85, -0.9, -3.3, 0.85]]}, {name: "Tra cứu thư mục", use: 'room', box: [3.31, 8.28, -4.68, -0.54], zones: [[3.46, 8.21, -4.63, -0.58]]}], lift: {x: -1.95, core: [-2.90, -4.70, -1.00, -4.34]}, bridges: [[2.75, 3.45, -4.72, -0.52]]},
    {level: 4.3, rooms: [{name: "Kho dự án đã hoàn thành", use: 'storage', box: [-3.03, 0.19, -4.84, 0.98], zones: [[-2.88, 0.07, -3.3, 0.86]]}], lift: {x: -1.95, core: [-2.90, -4.70, -1.00, -4.34]}}
  ],
  'bld:facility:hermes': [
    {level: 0.4, rooms: [{name: "Xưởng quét mail và tiếp nhận chi phí", use: 'room', box: [-3.62, 3.62, -3.71, 3.23], zones: [[-2.4, 2.4, -1.5, 2.4]]}], lift: {x: 0, core: [-0.85, -3.55, 0.85, -3.25]}},
    {level: 4.0, rooms: [{name: "Soạn bài và duyệt bài chờ", use: 'room', box: [-2.91, 2.91, -3.0, 2.82], zones: [[-1.9, 1.9, -1.5, 1.85]]}], lift: {x: 0, core: [-0.85, -2.90, 0.85, -2.60]}}
  ],
  'bld:facility:supabase': [
    {level: 0.32, rooms: [{name: "Sảnh vận hành, thông tầng", use: 'room', box: [0.64, 3.85, -3.36, 2.26], zones: [[0.69, 1.9, -3.31, 2.19], [1.95, 3.79, -1.5, 2.19]]}, {name: "Kho máy sao lưu", use: 'storage', box: [-3.79, -0.12, -3.36, 1.1], zones: [[-3.74, -0.19, -3.31, 1.04]]}], lift: {x: 2.85, core: [1.95, -3.35, 3.75, -3.00]}},
    {level: 1.88, rooms: [{name: "Tủ dữ liệu phục vụ campus · A", use: 'room', box: [-3.79, 0.52, -3.36, 2.25], zones: [[-3.74, 0.46, -3.31, 2.19]]}], lift: {x: 2.85, core: [1.95, -3.35, 3.75, -3.00]}},
    {level: 3.46, rooms: [{name: "Tủ dữ liệu phục vụ campus · B", use: 'room', box: [-3.79, 0.52, -3.36, 2.25], zones: [[-3.74, 0.46, -3.31, 2.19]]}], lift: {x: 2.85, core: [1.95, -3.35, 3.75, -3.00]}},
    {level: 5.04, slabOutline: databaseUpperSlab, rooms: [{name: "Tủ dữ liệu phục vụ campus · C", use: 'room', box: [-3.9, 3.92, -3.5, 2.32], zones: [[-3.75, 0.51, -3.4, 2.25]]}], lift: {x: 2.85, core: [1.95, -3.35, 3.75, -3.00]}}
  ],
  'bld:facility:oracle': [
    {level: 0.4, rooms: [{name: "Sảnh cột và tủ kết nối campus", use: 'room', box: [-5.99, 5.99, -4.45, 3.52], zones: [[-5.89, -1.04, -4.25, 3.3], [1.21, 5.87, -4.25, 3.3], [-0.93, 1.12, -2.4, 3.3]]}], lift: {x: 0.09, core: [-0.91, -4.20, 1.09, -3.84]}},
    {level: 4.4, rooms: [{name: "Máy chủ Hermes", use: 'room', box: [-5.73, -1.12, -4.2, 2.54], zones: [[-5.68, -1.18, -4.15, 2.5]]}, {name: "Máy chủ Telegram Bot", use: 'room', box: [1.3, 5.72, -4.2, 2.54], zones: [[1.35, 5.65, -4.15, 2.5]]}], lift: {x: 0.09, core: [-0.91, -4.20, 1.09, -3.84]}}
  ],
  'bld:facility:google': [
    {level: 0.35, measureLevel: 0.9, slabOutline: googleLowerSlab, rooms: [{name: "Máy Google & tủ phục vụ campus", use: 'room', box: [-1.68, 1.55, -5.01, 1.85], zones: [[0.15, 1.4, -4.9, 1.79], [-1.6, 0.1, -3.1, 1.79]]}, {name: "Máy Drive", use: 'room', box: [1.99, 7.25, -2.62, 1.86], zones: [[2.19, 7.19, -2.57, 1.78]]}], lift: {x: -0.78, core: [-1.66, -4.98, 0.10, -4.62]}},
    {level: 3.5, slabOutline: googleLowerSlab, rooms: [{name: "Máy Google", use: 'room', box: [-1.68, 1.55, -5.01, 1.85], zones: [[0.15, 1.4, -4.9, 1.79], [-1.6, 0.1, -3.1, 1.79]]}, {name: "Máy Gmail", use: 'room', box: [1.99, 7.25, -2.62, 1.86], zones: [[2.19, 7.19, -2.57, 1.78]]}], lift: {x: -0.78, core: [-1.66, -4.98, 0.10, -4.62]}},
    {level: 6.1, rooms: [{name: "Máy Google", use: 'room', box: [-1.76, 1.76, -5.11, 1.93], zones: [[0.15, 1.64, -4.9, 1.74], [-1.6, 0.1, -3.1, 1.74]]}], lift: {x: -0.78, core: [-1.66, -4.98, 0.10, -4.62]}}
  ],
  'bld:facility:telegram': [
    {level: 0.5, rooms: [{name: "Điều khiển bot và tủ thông báo", use: 'room', box: [-4.95, 0.29, -1.94, 2.85], zones: [[-4.7, 0.05, -1.83, 2.72]]}, {name: "Tủ tiếp sóng tại chân tháp", use: 'equipment', box: [2.38, 4.0, -2.17, 1.32], zones: [[2.63, 3.63, -0.75, 0.73]]}], lift: {x: 2.15, core: [1.55, -1.82, 2.75, -1.52]}, bridges: [[0.15, 1.25, -1.75, 0.95]]},
    {level: 3.8, slabOutline: telegramUpperSlab, rooms: [{name: "Tủ tiếp sóng dưới chảo", use: 'equipment', box: [0.82, 3.67, -1.88, 0.97], zones: [[1.2, 3.37, -0.75, 0.65]]}], lift: {x: 2.15, core: [1.55, -1.82, 2.75, -1.52]}}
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
/** Floor left open over a double-height room below, as [x0, x1, z0, z1]. */
export const VOIDS = {};

export function approveSection(section, id) {
  const plans = FLOOR_PLANS[id];
  if (!plans || section.approved) return section;
  const base = section.box.y0, measured = section.floors;
  const floors = plans.map((p, i) => {
    const y = base + p.level, next = plans[i + 1] ? base + plans[i + 1].level : Infinity;
    const same = measured.find(f => Math.abs(f.y - y) < 0.15), over = measured.findLast(f => f.y <= y + 0.15) || measured[0];
    return {y: same ? same.y : y, top: Math.min(same ? same.top : over.top, next), slabOutline: p.slabOutline ?? section.slabOutlines[i]};
  });
  section.floors = floors;
  section.plans = [];
  plans.forEach((p, i) => {
    if (p.measureLevel == null) return;
    const saved = section.floors[i].y;
    section.floors[i].y = base + p.measureLevel;
    planOf(section, i);
    section.floors[i].y = saved;
  });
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

/** A copy of a flat floor geometry (any triangles) with the given rectangles [x0, x1, z0, z1] cut out and optional bridge rectangles added. */
export function holedFloor(geometry, holes, bridges = []) {
  if (!holes.length && !bridges?.length) return geometry.clone();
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
  for (const [bx0, bx1, bz0, bz1] of bridges || []) {
    for (const [x, z] of [[bx0, bz0], [bx0, bz1], [bx1, bz1], [bx0, bz0], [bx1, bz1], [bx1, bz0]]) {
      position.push(x, 0, z); uv.push(x / 1.25, z / 1.25);
    }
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
