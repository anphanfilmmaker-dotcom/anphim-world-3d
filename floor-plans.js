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
    {level: 4.0, rooms: [{name: "Soạn bài và duyệt bài chờ", use: 'room', box: [-2.91, 2.91, -3.0, 2.82], zones: [[0.24, 2.04, -2.05, 1.85]]}], stair: {box: [-1.8, 0.18, -2.12, 1.3], from: [-0.81, 0.3], to: [-0.81, -2.12], width: 1.98, steps: 10}}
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
/** Doors of each storey's rooms, as [x0, x1, z0, z1] (one of the pairs equal: the wall the door is in). */
export const DOORS = {
  'bld:facility:drive': [[[-0.45, 0.43, -4.7, -4.7], [5.36, 6.24, -4.68, -4.68]], []],
  'bld:facility:hermes': [[], []],
  'bld:facility:supabase': [[[0.64, 0.64, -0.99, -0.11], [-3.79, -3.79, -1.57, -0.69]], [[-3.79, -3.79, -0.99, -0.12]], [[-3.79, -3.79, -0.99, -0.12]], []],
  'bld:facility:oracle': [[], [[-5.73, -5.73, -1.27, -0.39], [1.3, 1.3, -1.27, -0.39]]],
  'bld:facility:google': [[[-1.68, -1.68, -2.03, -1.15], [4.18, 5.06, 1.86, 1.86]], [[-1.68, -1.68, -2.03, -1.15], [4.18, 5.06, 1.86, 1.86]], []],
  'bld:facility:telegram': [[[0.29, 0.29, 0.73, 1.61]], []],
  'bld:facility:reserve': [[]]
};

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
  section.approved = plans.map((p, i) => ({...p, doors: DOORS[id]?.[i] || [], void: VOIDS[id]?.[i] || []}));
  return section;
}

/**
 * The floor of a storey with holes cut in it (a stair opening, the void over a double-height room).
 * `geometry` is a planOf floor: axis-aligned quads, six vertices each.
 */
export function holedFloor(geometry, holes) {
  if (!holes.length) return geometry.clone();
  const src = geometry.attributes.position.array, position = [], uv = [];
  for (let i = 0; i < src.length; i += 18) {
    let parts = [[src[i], src[i + 6], src[i + 2], src[i + 8]]];
    for (const [hx0, hx1, hz0, hz1] of holes) {
      parts = parts.flatMap(([x0, x1, z0, z1]) => {
        if (hx0 >= x1 || hx1 <= x0 || hz0 >= z1 || hz1 <= z0) return [[x0, x1, z0, z1]];
        return [[x0, hx0, z0, z1], [hx1, x1, z0, z1], [Math.max(x0, hx0), Math.min(x1, hx1), z0, hz0], [Math.max(x0, hx0), Math.min(x1, hx1), hz1, z1]]
          .filter(([a, b, c, d]) => b - a > 0.01 && d - c > 0.01);
      });
    }
    for (const [ax, bx, az, bz] of parts) {
      position.push(ax, 0, az, ax, 0, bz, bx, 0, bz, ax, 0, az, bx, 0, bz, bx, 0, az);
      for (const [x, z] of [[ax, az], [ax, bz], [bx, bz], [ax, az], [bx, bz], [bx, az]]) uv.push(x / 1.25, z / 1.25);
    }
  }
  const out = new T.BufferGeometry();
  out.setAttribute('position', new T.Float32BufferAttribute(position, 3));
  out.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
  out.computeVertexNormals();
  return out;
}

/** What is cut out of a storey's floor: the void over a double-height room, and on the top storey the stair coming up. */
export function floorHoles(storey, top) {
  if (!storey) return [];
  return [...storey.void, ...(top && storey.stair ? [storey.stair.box] : [])];
}
