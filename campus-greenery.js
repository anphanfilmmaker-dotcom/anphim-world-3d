import * as T from 'three';
import {mergeGeometries} from './vendor/BufferGeometryUtils.js';
import {createUrbanPlanningEngine} from './urban-planning-engine.js';
import {districtPlan, districtGroundPads} from './district-layout.js';
import {accessRoadAlignment} from './access-roads.js';
import {createGhibliTreeParts, getGhibliBarkMaterial, getGhibliCanopyMaterial, getGhibliPineMaterial} from './ghibli-foliage.js';

const NATURE_KIT = './assets/v23/kenney_nature-kit/';
const GROVES = [
  [-38, -40, 6, 4], [-9, -46, 7, 2.5], [12, -43, 6, 3.5], [42, -37, 6, 5],
  [-41, -5, 4, 7], [-23, -8, 4, 5], [14, -11, 4, 6], [46, -8, 5, 6],
  [-39, 22, 6, 5], [-17, 23, 3, 5], [17, 23, 3, 5], [46, 22, 5, 5]
];

export async function createCampusGreenery(scene, L, terrain, roads, landscape, report, circulation, registry) {
  const root = new T.Group();
  root.name = 'campus-greenery-layers';
  scene.add(root);
  const canopyGroup = new T.Group(), shrubGroup = new T.Group();
  canopyGroup.name = 'campus-greenery-canopy-layer';
  shrubGroup.name = 'campus-greenery-shrub-layer';
  root.add(canopyGroup, shrubGroup);

  let seed = 90210;
  const rand = () => ((seed = (1664525 * seed + 1013904223) >>> 0) / 4294967296);
  const urban = createUrbanPlanningEngine(L, terrain);

  // ---- Bản đồ chiếm chỗ -------------------------------------------------------------------
  const disks = [];
  const rects = [];
  let ring = [];
  for (const p of roads.paths) {
    if (p.hidden || !p.curve) continue;
    const half = (p.width || 2) / 2 + (p.class === 1 ? .55 : 2.6);
    const n = Math.max(2, Math.ceil(p.curve.getLength() / .8));
    const pts = [];
    for (let i = 0; i <= n; i++) {
      const q = p.curve.getPointAt(Math.min(1, i / n));
      disks.push({x: q.x, z: q.z, r: half, walk: p.class === 1});
      pts.push(q);
    }
    if (p.id === 'road:campus-ring') ring = pts;
  }
  for (const p of terrain.pads) rects.push({x: p.x, z: p.z, hx: p.hx + 1.3, hz: p.hz + 1.3, cos: 1, sin: 0, pad: true});
  for (const c of terrain.courts) {
    if (c.hidden) continue;
    const rot = c.rotY || 0;
    rects.push({x: c.x, z: c.z, hx: c.w / 2 + .7, hz: c.d / 2 + .7, cos: Math.cos(-rot), sin: Math.sin(-rot)});
  }
  for (const s of terrain.stairDefs) {
    const along = (s.start + s.end) / 2, halfAlong = Math.abs(s.end - s.start) / 2 + 1.6, halfAcross = s.width / 2 + 1;
    rects.push(s.axis === 'x' ? {x: along, z: s.cross, hx: halfAlong, hz: halfAcross, cos: 1, sin: 0} : {x: s.cross, z: along, hx: halfAcross, hz: halfAlong, cos: 1, sin: 0});
  }
  for (const t of landscape?.trees || []) disks.push({x: t.x, z: t.z, r: 1.6, soft: true});

  // Đất của các quận khách hàng và đường dẫn vào chúng (cổng, đường nhánh) là của client-districts.js: không trồng gì lên đó
  const plan = districtPlan(L);
  const districtRoad = (pts, half) => {
    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, az] = pts[i], [bx, bz] = pts[i + 1], len = Math.hypot(bx - ax, bz - az) || 1;
      rects.push({x: (ax + bx) / 2, z: (az + bz) / 2, hx: len / 2 + half, hz: half, cos: (bx - ax) / len, sin: -(bz - az) / len});
    }
  };
  for (const p of districtGroundPads(L, 1)) { if (p.path) districtRoad(p.path, p.half); else rects.push({x: p.x, z: p.z, hx: p.hx, hz: p.hz, cos: 1, sin: 0}); }
  for (const slot of plan?.slots || []) if (slot.ringXZ) districtRoad([slot.ringXZ, slot.gateXZ], plan.template.roadWidth / 2 + plan.template.sidewalkWidth + 1);
  for (const r of plan?.accessRoads || []) districtRoad(accessRoadAlignment(r).points, r.width / 2 + 2.5);

  // Vật thể cảnh quan đã dựng sẵn trong scene (bồn cây, ghế, kiosk, khu VistaX...): lấy theo bounding box thật.
  scene.updateMatrixWorld(true);
  const box = new T.Box3(), m4 = new T.Matrix4(), v3 = new T.Vector3();
  const skip = new Set(['continuous-ground', 'river-only', root.name, 'anphim-modular-road-network']);
  for (const top of scene.children) {
    if (skip.has(top.name) || !top.visible || top.isLight || top.name.startsWith('building_')) continue;
    top.traverse(o => {
      if (!o.isMesh) return;
      if (top.name === 'cozy-nature-layer' && o.isInstancedMesh && !/^cozy-(hero-|campus-shrubs$)/.test(o.name)) return;
      if (o.isInstancedMesh) {
        for (let i = 0; i < o.count; i++) {
          o.getMatrixAt(i, m4);
          v3.setFromMatrixPosition(m4).applyMatrix4(o.matrixWorld);
          disks.push({x: v3.x, z: v3.z, r: 1.3, soft: true, mesh: o, index: i});
        }
        return;
      }
      box.setFromObject(o);
      const sx = box.max.x - box.min.x, sz = box.max.z - box.min.z;
      if (!isFinite(sx) || sx > 14 || sz > 14) return;
      let loose = false;
      for (let a = o.parent; a && a !== scene; a = a.parent) if (a.name === 'organic-bush-clusters' || a.name === 'hq-designed-gardens') loose = true;
      rects.push({x: (box.min.x + box.max.x) / 2, z: (box.min.z + box.max.z) / 2, hx: sx / 2 + .5, hz: sz / 2 + .5, cos: 1, sin: 0, soft: loose && sx < 5 && sz < 5, obj: o});
    });
  }
  // Tòa có lô nới rộng (cánh chữ L) vượt ra ngoài bệ nền theo hạng: tránh theo lô thật
  for (const lot of Object.values(L.builtLots || {})) rects.push({x: (lot.minX + lot.maxX) / 2, z: (lot.minZ + lot.maxZ) / 2, hx: (lot.maxX - lot.minX) / 2 + .6, hz: (lot.maxZ - lot.minZ) / 2 + .6, cos: 1, sin: 0, pad: true});

  const CELL = 6, bins = new Map();
  const binKey = (x, z) => Math.floor(x / CELL) + ',' + Math.floor(z / CELL);
  function addDisk(d) {
    for (let gx = Math.floor((d.x - d.r) / CELL); gx <= Math.floor((d.x + d.r) / CELL); gx++)
      for (let gz = Math.floor((d.z - d.r) / CELL); gz <= Math.floor((d.z + d.r) / CELL); gz++) {
        const k = gx + ',' + gz;
        if (!bins.has(k)) bins.set(k, []);
        bins.get(k).push(d);
      }
  }
  disks.forEach(addDisk);

  function insideRing(x, z) {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const a = ring[i], b = ring[j];
      if ((a.z > z) !== (b.z > z) && x < (b.x - a.x) * (z - a.z) / (b.z - a.z) + a.x) inside = !inside;
    }
    return inside;
  }
  // ignoreSoft: bỏ qua cây/bụi rời có sẵn (vườn rào được ưu tiên và sẽ dọn chúng khỏi lòng vườn)
  function free(x, z, r, ignoreSoft = false, ignorePads = false) {
    if (circulation && !circulation.clear(x, z, r)) return false;
    for (let gx = Math.floor((x - r) / CELL); gx <= Math.floor((x + r) / CELL); gx++)
      for (let gz = Math.floor((z - r) / CELL); gz <= Math.floor((z + r) / CELL); gz++)
        for (const d of bins.get(gx + ',' + gz) || []) {
          if (d.gone || (ignoreSoft && d.soft)) continue;
          const dx = x - d.x, dz = z - d.z, rr = d.r + r;
          if (dx * dx + dz * dz < rr * rr) return false;
        }
    for (const q of rects) {
      if (q.gone || (ignoreSoft && q.soft) || (ignorePads && q.pad)) continue;
      const dx = x - q.x, dz = z - q.z, lx = dx * q.cos - dz * q.sin, lz = dx * q.sin + dz * q.cos;
      if (Math.abs(lx) < q.hx + r && Math.abs(lz) < q.hz + r) return false;
    }
    if (urban.isInsideUTurnCorridor(x, z, r + 1) || urban.isInsideHQForecourt(x, z, r + 1)) return false;
    if (Math.hypot((x - 8) / (12.0 + r), (z - 57) / (8.4 + r)) < 1) return false;
    if (Math.hypot(x / (9.2 + r), (z + 38) / (5.6 + r)) < 1) return false;
    if (Math.abs(z - terrain.riverZ(x)) < terrain.riverR(x) + 3.5 + r) return false;
    return true;
  }
  const occupy = (x, z, r) => addDisk({x, z, r});

  // ---- Hình khối & vật liệu ----------------------------------------------------------------
  // Mỗi cây / đèn là MỘT instance (thân + tán gộp chung geometry, màu theo vertex color),
  // nên công cụ ủi trong editor xoá trọn cả cây chứ không để lại tán lơ lửng.
  const material = new T.MeshStandardMaterial({vertexColors: true, roughness: .9, flatShading: true});
  const windUniforms = {uTime: {value: 0}};
  const canopyMaterial = new T.MeshStandardMaterial({vertexColors: true, roughness: .88, flatShading: true});
  canopyMaterial.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = windUniforms.uTime;
    shader.vertexShader = 'uniform float uTime;\n' + shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
       #ifdef USE_INSTANCING
       vec4 instW = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
       float bend = smoothstep(0.65, 2.8, position.y);
       float gust = sin(uTime * 1.45 + instW.x * 0.14 + instW.z * 0.12) * 0.095
                  + cos(uTime * 0.9 - instW.z * 0.17) * 0.045;
       transformed.x += gust * bend;
       transformed.z += gust * 0.55 * bend;
       #endif`
    );
  };
  const SWAY_KINDS = new Set(['round', 'pine', 'bloom', 'sakura', 'autumn', 'bush', 'oak', 'conifer']);
  function jitter(geo, amount) {
    const p = geo.attributes.position, seen = new Map();
    for (let i = 0; i < p.count; i++) {
      const k = p.getX(i).toFixed(3) + ',' + p.getY(i).toFixed(3) + ',' + p.getZ(i).toFixed(3);
      if (!seen.has(k)) seen.set(k, 1 + (rand() - .5) * amount);
      const f = seen.get(k);
      p.setXYZ(i, p.getX(i) * f, p.getY(i) * f, p.getZ(i) * f);
    }
    return geo;
  }
  function part(geo, hex, boost = 1) {
    const g = geo.index ? geo.toNonIndexed() : geo, c = new T.Color(hex).multiplyScalar(boost), n = g.attributes.position.count, a = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
    g.setAttribute('color', new T.BufferAttribute(a, 3));
    g.deleteAttribute('uv');
    g.computeVertexNormals();
    return g;
  }
  const TRUNK = '#7d5336', trunk = (h, top = .12, bottom = .19) => part(new T.CylinderGeometry(top, bottom, h, 6).translate(0, h / 2, 0), TRUNK);
  const puff = (r, x, y, z, hex, j = .14) => part(jitter(new T.IcosahedronGeometry(r, 1), j).translate(x, y, z), hex);
  const petals = [];
  for (let i = 0; i < 16; i++) {
    const a = rand() * 6.28, e = .15 + rand() * 1.2;
    petals.push(part(new T.IcosahedronGeometry(.085, 0).translate(Math.cos(a) * Math.sin(e) * 1.05, 1.85 + Math.cos(e) * .95, Math.sin(a) * Math.sin(e) * 1.05), '#fff6e5'));
  }
  const G = {
    hedge: part(new T.BoxGeometry(1, 1, 1).translate(0, .5, 0), '#3f8a42'),
    bush: mergeGeometries([
      puff(.78, 0, .05, 0, '#449144', .1),
      puff(.52, .45, -.1, .22, '#54a44d', .1),
      puff(.48, -.42, -.12, -.18, '#3b803d', .1)
    ]),
    round: mergeGeometries([
      trunk(1.35),
      puff(.86, 0, 1.92, 0, '#7cc04e', .16),
      puff(.64, .56, 1.62, .22, '#92cf5a', .14),
      puff(.62, -.54, 1.58, -.20, '#64ab43', .14),
      puff(.56, .08, 1.64, -.52, '#73b84a', .14)
    ]),
    sakura: mergeGeometries([
      trunk(1.35),
      puff(.90, 0, 1.98, 0, '#619b45', .15),
      puff(.68, .62, 1.68, .25, '#75ad50', .14),
      puff(.65, -.58, 1.64, -.22, '#51873b', .14),
      puff(.58, .12, 1.68, -.55, '#67a246', .14),
      puff(.52, -.14, 2.38, .14, '#80b759', .12)
    ]),
    autumn: mergeGeometries([
      trunk(1.35),
      puff(.88, 0, 1.95, 0, '#519743', .16),
      puff(.66, .58, 1.64, .22, '#67ae50', .14),
      puff(.62, -.55, 1.60, -.20, '#3c833c', .14),
      puff(.54, .06, 1.66, -.52, '#4a9044', .14)
    ]),
    pine: mergeGeometries([
      trunk(.65, .1, .16),
      part(new T.ConeGeometry(1.02, 1.5, 7).translate(0, 1.15, 0), '#2d7a4a'),
      part(new T.ConeGeometry(.80, 1.32, 7).translate(0, 2.02, 0), '#358852'),
      part(new T.ConeGeometry(.54, 1.18, 7).translate(0, 2.84, 0), '#41975c')
    ]),
    bloom: mergeGeometries([
      trunk(1.32),
      puff(.86, 0, 1.88, 0, '#55a346', .1),
      puff(.60, .48, 1.62, .22, '#69b451', .1),
      puff(.58, -.46, 1.60, -.22, '#49933e', .1),
      ...petals
    ]),
    rock: part(jitter(new T.IcosahedronGeometry(1, 0), .5).translate(0, .45, 0), '#a3a9ae'),
    lamp: mergeGeometries([
      part(new T.CylinderGeometry(.045, .06, 1.55, 6).translate(0, .775, 0), '#46515e'),
      part(new T.SphereGeometry(.13, 10, 8).translate(0, 1.62, 0), '#fff3cf', 1.5)
    ])
  };
  const STONE = '#e6dccb';
  G.gate = mergeGeometries([
    part(new T.BoxGeometry(1.15, .3, 1.15).translate(0, .15, 0), '#cfc6b4'),
    part(new T.BoxGeometry(.85, 2.1, .85).translate(0, 1.35, 0), STONE),
    part(new T.BoxGeometry(.87, .28, .87).translate(0, 1.15, 0), '#e8833a'),
    part(new T.BoxGeometry(1.1, .2, 1.1).translate(0, 2.5, 0), '#cfc6b4'),
    part(new T.BoxGeometry(.42, .42, .42).translate(0, 2.81, 0), '#fff3cf', 1.5)
  ]);
  // Bồn hoa đá và khóm hoa thấp đặt sát chân tường các tòa nhà
  const dots = (n, y, sx, sz, colors) => Array.from({length: n}, (_, i) => part(new T.IcosahedronGeometry(.075, 0).translate((rand() - .5) * sx, y + rand() * .05, (rand() - .5) * sz), colors[i % colors.length]));
  const FLOWERS = ['#fff8ec', '#f6c453', '#f08a5d', '#f2a6c0'];
  G.planter = mergeGeometries([
    part(new T.BoxGeometry(1.3, .42, .56).translate(0, .21, 0), STONE),
    part(new T.BoxGeometry(1.14, .2, .4).translate(0, .5, 0), '#3f8a3d'),
    ...dots(9, .62, 1.0, .3, FLOWERS)
  ]);
  G.flower = mergeGeometries([
    part(jitter(new T.IcosahedronGeometry(.5, 1), .12).scale(1, .5, 1).translate(0, .16, 0), '#4c9a3f'),
    ...dots(8, .4, .6, .6, FLOWERS)
  ]);
  const GROUP_OF = {gate: root, round: canopyGroup, sakura: canopyGroup, autumn: canopyGroup, pine: canopyGroup, oak: canopyGroup, conifer: canopyGroup, bloom: canopyGroup, hedge: shrubGroup, bush: shrubGroup, rock: root, lamp: root, planter: root, flower: shrubGroup};

  const batches = new Map();
  function put(kind, x, y, z, sx, sy, sz, yaw = 0, color = null, shadow = true) {
    const k = kind + '|' + shadow;
    if (!batches.has(k)) batches.set(k, {kind, shadow, items: []});
    batches.get(k).items.push({x, y, z, sx, sy, sz, yaw, color});
  }
  const ground = (x, z) => terrain.height(x, z);
  // Biến thiên màu nhẹ từng cây: hệ số nhân quanh 1 (nhân với vertex color)
  const tint = spread => new T.Color(1 + (rand() - .5) * spread, 1 + (rand() - .5) * spread * .6, 1 + (rand() - .5) * spread);

  function roundTree(x, z, s) {
    const r = (1.2 + rand() * .25) * s;
    put('round', x, ground(x, z), z, r, r * (.94 + rand() * .12), r, rand() * 6.28, tint(.22));
    occupy(x, z, 1.5 * s);
  }
  function pineTree(x, z, s) {
    put('pine', x, ground(x, z), z, s * 1.15, s * 1.35, s * 1.15, rand() * 6.28, tint(.16));
    occupy(x, z, 1.25 * s);
  }
  function sakuraTree(x, z, s) {
    const r = (1.18 + rand() * .18) * s;
    put('sakura', x, ground(x, z), z, r, r * (.96 + rand() * .10), r, rand() * 6.28, tint(.10));
    occupy(x, z, 1.55 * s);
  }
  function autumnTree(x, z, s) {
    const r = (1.18 + rand() * .20) * s;
    put('autumn', x, ground(x, z), z, r, r * (.95 + rand() * .12), r, rand() * 6.28, tint(.14));
    occupy(x, z, 1.55 * s);
  }
  function rock(x, z, s) {
    put('rock', x, ground(x, z) - .08 * s, z, s * (.8 + rand() * .5), s * (.55 + rand() * .3), s * (.7 + rand() * .4), rand() * 6.28);
    occupy(x, z, .9 * s);
  }

  const surface = terrain.surfaceHeight || terrain.height;
  // Dọn cây/bụi rời có sẵn nằm trong một ô chữ nhật (lòng vườn rào, chỗ đặt bảng tên)
  const zero = new T.Matrix4().makeScale(0, 0, 0), touched = new Set();
  function clearSoft(cx, cz, hx, hz) {
    const inside = q => Math.abs(q.x - cx) < hx && Math.abs(q.z - cz) < hz;
    for (const d of disks) if (d.soft && !d.gone && inside(d)) { d.gone = true; if (d.mesh) { d.mesh.setMatrixAt(d.index, zero); touched.add(d.mesh); } }
    for (const q of rects) if (q.soft && !q.gone && inside(q)) { q.gone = true; q.obj.visible = false; }
  }
  // ---- 0. Trụ cổng ở hai đầu đường vòng đón khách (U-turn) ------------------------------------------
  const arrival = roads.paths.find(p => p.id === 'road:HQ-arrival' && p.curve && !p.hidden);
  let gateCount = 0;
  if (arrival) {
    const len = arrival.curve.getLength(), setback = Math.min(.2, 5.5 / len);
    // Vỉa hè ngoài của đường vòng (hq-gardens.js) rộng tới 1.35 m tính từ mép đường: trụ đứng trên cỏ, sát mép ngoài vỉa hè
    const GATE_SCALE = 1.25, off = (arrival.width || 4) / 2 + 1.35 + 1.15 * GATE_SCALE / 2 + .1;
    for (const [t, side] of [[setback, 1], [1 - setback, 1]]) {
      const q = arrival.curve.getPointAt(t), tan = arrival.curve.getTangentAt(t);
      // Trụ nằm phía ngoài vòng U (xa tâm đảo)
      const centre = arrival.curve.getPointAt(.5), nx = -tan.z, nz = tan.x, out = Math.sign((q.x - centre.x) * nx + (q.z - centre.z) * nz) || side;
      const x = q.x + nx * out * off, z = q.z + nz * out * off;
      put('gate', x, surface(x, z), z, GATE_SCALE, GATE_SCALE, GATE_SCALE, Math.atan2(tan.x, tan.z));
      gateCount++;
    }
    // Bảng tên AN PHIM WORLD đặt chính giữa khoảng cỏ trước/trong đường vòng vào campus (U-turn island), quay thẳng ra đường chính
    const a = arrival.curve.getPointAt(0), b = arrival.curve.getPointAt(1);
    const spot = { x: (a.x + b.x) * 0.5, z: Math.max(a.z, b.z) - 5.2 };
    if (spot) {
      clearSoft(spot.x, spot.z, 4.4, 2.2);
      const signGroup = new T.Group();
      signGroup.name = 'campus-entrance-sign';
      signGroup.userData.keepInArrivalZone = true;
      const y = surface(spot.x, spot.z) + 0.14, std = hex => new T.MeshStandardMaterial({color: hex, roughness: .8});
      const add = (geo, mat, px, py, pz) => { const m = new T.Mesh(geo, mat); m.position.set(px, py, pz); m.castShadow = m.receiveShadow = true; m.userData.keepInArrivalZone = true; signGroup.add(m); return m; };
      add(new T.BoxGeometry(6.4, .55, 1.3), std(STONE), 0, .075, 0);
      add(new T.BoxGeometry(5.6, 1.5, .34), std('#27323d'), 0, 1.15, 0);
      add(new T.BoxGeometry(5.9, .2, .6), std('#e8833a'), 0, 2, 0);
      const canvas = document.createElement('canvas');
      canvas.width = 1024; canvas.height = 256;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#27323d'; ctx.fillRect(0, 0, 1024, 256);
      ctx.fillStyle = '#fff3cf'; ctx.font = 'bold 132px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('AN PHIM WORLD', 512, 134, 960);
      const tex = new T.CanvasTexture(canvas);
      tex.colorSpace = T.SRGBColorSpace; tex.anisotropy = 8;
      const face = add(new T.PlaneGeometry(5.4, 1.35), new T.MeshBasicMaterial({map: tex, toneMapped: false}), 0, 1.15, .175);
      face.castShadow = false;
      signGroup.position.set(spot.x, y, spot.z);
      root.add(signGroup);
      for (let i = -3; i <= 3; i++) { const fs = .85 + rand() * .2; put('flower', spot.x + i * .95, y, spot.z + .95, fs, fs, fs, rand() * 6.28, null, false); }
      occupy(spot.x - 2, spot.z, 2.2); occupy(spot.x + 2, spot.z, 2.2);
    }
  }

  // ---- 1. Đã gỡ toàn bộ hàng rào cây vuông (parterres/hedges) theo yêu cầu của Sếp ----------------
  const parterres = [];
  let roundCount = 0, autumnCount = 0;

  for (const mesh of touched) { mesh.instanceMatrix.needsUpdate = true; mesh.computeBoundingSphere(); }

  const trees = {round: roundTree, pine: pineTree, sakura: sakuraTree, autumn: autumnTree};
  const treeCounts = {round: 0, pine: 0, sakura: 0, autumn: 0};
  const zones = {belt: 0, grove: 0, avenue: 0, frontEdge: 0, entrance: 0, frontLawns: 0};
  const modelRadii = new Map();
  if (registry) await Promise.all([
    ['oak', 'tree_oak.glb'],
    ['conifer', 'tree_pineTallA.glb']
  ].map(async ([kind, filename]) => {
    const model = await registry.load(NATURE_KIT + filename, 'tree').catch(() => null);
    if (!model) return;
    const bounds = new T.Box3().setFromObject(model);
    const height = bounds.max.y - bounds.min.y;
    if (!(height > 0)) return;
    const center = bounds.getCenter(new T.Vector3());
    let radius = 0;
    const pieces = model.children.map(mesh => {
      const color = mesh.material.color;
      const leaf = color.g > color.r;
      const geometry = part(mesh.geometry.clone(), leaf ? (kind === 'oak' ? '#65aa43' : '#327b4b') : TRUNK);
      geometry.translate(-center.x, -bounds.min.y, -center.z).scale(1 / height, 1 / height, 1 / height);
      const positions = geometry.attributes.position;
      for (let i = 0; i < positions.count; i++) radius = Math.max(radius, Math.hypot(positions.getX(i), positions.getZ(i)));
      return geometry;
    });
    G[kind] = mergeGeometries(pieces);
    for (const geometry of pieces) geometry.dispose();
    if (G[kind]) modelRadii.set(kind, radius);
  }));

  function plantCampusTree(zone, kind, x, z, scale, inside = true) {
    const modelRadius = modelRadii.get(kind);
    const h = scale * (kind === 'conifer' ? 4.5 : 4.0);
    const family = kind === 'oak' ? 'round' : kind === 'conifer' ? 'pine' : kind;
    const r = modelRadius ? modelRadius * h : (family === 'pine' ? 1.2 : 1.8) * scale;
    if (insideRing(x, z) !== inside || (Math.abs(x) < 12.5 + r && z > 2 && z < 36) || !free(x, z, r)) return false;
    if (modelRadius) {
      put(kind, x, ground(x, z), z, h, h, h, rand() * Math.PI * 2, tint(.14));
      occupy(x, z, r);
    } else {
      trees[family](x, z, scale);
    }
    treeCounts[family]++;
    zones[zone]++;
    return true;
  }

  const palette = ['round', 'oak', 'round', 'conifer', 'round', 'oak', 'pine', 'round', 'oak', 'sakura'];
  function pathEdge(p, t, side, offset) {
    const q = p.curve.getPointAt(t), tan = p.curve.getTangentAt(t);
    return [q.x - tan.z * side * offset, q.z + tan.x * side * offset];
  }

  const ringPath = roads.paths.find(p => p.id === 'road:campus-ring' && p.curve && !p.hidden);
  if (ringPath) {
    const len = ringPath.curve.getLength();
    const ringHalfW = (ringPath.width || 7) / 2;
    for (const [step, offset, phase] of [[4.1, 4.7, .5], [10, 8.8, .25]]) {
      const n = Math.floor(len / step);
      for (let i = 0; i < n; i++) {
        const t = (i + phase) / n;
        const side = insideRing(...pathEdge(ringPath, t, 1, 3)) ? 1 : -1;
        const [x, z] = pathEdge(ringPath, t, side, ringHalfW + offset + (rand() - .5) * .85);
        if (Math.abs(x) < 19 && z > 20) continue;
        plantCampusTree('belt', palette[(i + (phase === .5 ? 0 : 4)) % palette.length], x, z, .84 + rand() * .31);
      }
    }

    const outerCount = Math.floor(len / 14);
    for (let i = 0; i < outerCount; i++) {
      const t = (i + 0.5) / outerCount;
      const side = insideRing(...pathEdge(ringPath, t, 1, 3)) ? -1 : 1;
      const [x, z] = pathEdge(ringPath, t, side, ringHalfW + 6.8);
      if (insideRing(x, z) || (x > -5 && x < 62 && z < -42) || !free(x, z, 1.55)) continue;
      if (Math.abs(x) > 46 && (z < -34 || z > 26)) { autumnTree(x, z, 1.12); autumnCount++; }
      else { roundTree(x, z, 1.02); roundCount++; }
    }
  }

  for (const p of roads.paths) {
    if (p.hidden || p.class !== 1 || !p.curve || !p.id.startsWith('walk:')) continue;
    const n = Math.floor(p.curve.getLength() / 5.8);
    for (let i = 0; i < n; i++) {
      const t = (i + .5) / n, side = i % 2 ? -1 : 1;
      const off = (p.width || 2) / 2 + 2.6;
      const kind = i % 5 === 2 ? 'sakura' : 'round';
      if (!plantCampusTree('avenue', kind, ...pathEdge(p, t, side, off), .86)) {
        plantCampusTree('avenue', kind, ...pathEdge(p, t, -side, off), .86);
      }
    }
  }

  for (const [g, [cx, cz, rx, rz]] of GROVES.entries()) {
    let planted = 0;
    for (let i = 0; i < 22 && planted < 5; i++) {
      const a = i * 2.399963, r = Math.sqrt(i / 21);
      const kind = planted === 0 ? (g % 4 === 0 ? 'sakura' : 'oak') : palette[(g + planted) % palette.length];
      if (plantCampusTree('grove', kind, cx + Math.cos(a) * rx * r, cz + Math.sin(a) * rz * r, 1.12 - planted * .082)) planted++;
    }
  }

  const frontPalette = ['oak', 'round', 'conifer', 'round', 'oak', 'pine'];
  if (ringPath) {
    const n = Math.ceil(ringPath.curve.getLength() / 3.6);
    for (let i = 0; i < n; i++) {
      const t = (i + .5) / n, q = ringPath.curve.getPointAt(t);
      if (q.z < 31 || Math.abs(q.x) < 16) continue;
      const side = insideRing(...pathEdge(ringPath, t, 1, 3)) ? 1 : -1;
      for (const direction of [side, -side]) {
        const inner = direction === side;
        for (const setback of [4.3, 5.8]) {
          const offset = ringPath.width / 2 + setback;
          const [x, z] = pathEdge(ringPath, t, direction, offset);
          if (Math.abs(x) < 15.5) continue;
          const kind = frontPalette[(i + (inner ? 0 : 2)) % frontPalette.length];
          if (plantCampusTree('frontEdge', kind, x, z, .90, inner)) break;
        }
      }
    }
  }

  if (arrival) {
    const n = Math.ceil(arrival.curve.getLength() / 3.2);
    for (let i = 0; i < n; i++) {
      const t = (i + .5) / n, q = arrival.curve.getPointAt(t);
      if (Math.abs(q.x) < 5.5) continue;
      const wing = Math.sign(q.x);
      for (const offset of [9, 10.8, 12.6, 14.4]) {
        const [a, b] = pathEdge(arrival, t, 1, offset);
        const [x, z] = wing * (a - q.x) > 0 ? [a, b] : pathEdge(arrival, t, -1, offset);
        if (plantCampusTree('entrance', frontPalette[Math.min(i, n - 1 - i) % frontPalette.length], x, z, .86)) break;
      }
    }
  }

  for (const [row, z] of [27.2, 24.2, 21.2].entries()) {
    for (const wing of [-1, 1]) {
      for (let i = 0; i < 12; i++) {
        const x = wing * (16 + i * 3.1 + (row % 2) * 1.55);
        plantCampusTree('frontLawns', frontPalette[(i + row) % frontPalette.length], x, z, .82 + (i % 3) * .05);
      }
    }
  }

  let shrubCount = 0;
  function shrubLine(p, t0, t1, side, offset) {
    const n = Math.ceil((t1 - t0) * p.curve.getLength() / 1.15);
    for (let i = 0; i < n; i++) {
      const [x, z] = pathEdge(p, t0 + (i + .5) / n * (t1 - t0), side, offset);
      if (!insideRing(x, z) || !free(x, z, .48)) continue;
      const kind = i % 4 === 2 ? 'flower' : 'bush';
      put(kind, x, ground(x, z), z, .8, .84, .8, rand() * Math.PI * 2, null, false);
      occupy(x, z, .48);
      shrubCount++;
    }
  }
  for (const p of roads.paths) {
    if (p.hidden || !p.curve) continue;
    const offset = (p.width || 2) / 2 + 1.25;
    if (p.id === 'walk:HQ-east') shrubLine(p, .38, .96, 1, offset);
    if (p.id === 'walk:HQ-west') shrubLine(p, .38, .96, -1, offset);
    if (p.id === 'walk:ecosystem-loop') {
      shrubLine(p, .06, .24, -1, offset);
      shrubLine(p, .35, .65, -1, offset);
      shrubLine(p, .76, .94, -1, offset);
    }
    if (p.id === 'walk:commons-finance' || p.id === 'walk:commons-IT') {
      shrubLine(p, .07, .95, p.id === 'walk:commons-IT' ? 1 : -1, offset);
    }
  }

  // ---- 4. Đèn lối đi dọc đường đi bộ ------------------------------------------------------------
  let lampCount = 0;
  for (const p of roads.paths) {
    if (p.hidden || p.class !== 1 || !p.curve) continue;
    const len = p.curve.getLength(), n = Math.floor(len / 7);
    for (let i = 1; i <= n; i++) {
      const t = (i - .5) / n, q = p.curve.getPointAt(t), tan = p.curve.getTangentAt(t), side = i % 2 ? 1 : -1;
      const x = q.x - tan.z * side * ((p.width || 2) / 2 + .45), z = q.z + tan.x * side * ((p.width || 2) / 2 + .45);
      let clear = !urban.isInsideUTurnCorridor(x, z, .6) && !urban.isInsideHQForecourt(x, z, .6);
      for (const r of rects) { const dx = x - r.x, dz = z - r.z, lx = dx * r.cos - dz * r.sin, lz = dx * r.sin + dz * r.cos; if (Math.abs(lx) < r.hx && Math.abs(lz) < r.hz) { clear = false; break; } }
      for (const d of disks) if (clear && d.walk && Math.hypot(x - d.x, z - d.z) < d.r - .35) clear = false;
      if (!clear) continue;
      put('lamp', x, ground(x, z), z, 1, 1, 1);
      lampCount++;
    }
  }

  // ---- 5. Cây cảnh sát chân tường và giữa các tòa nhà (ảnh tham chiếu dày chi tiết nhỏ quanh công trình) ----
  // Đặt sau cùng để vị trí các lớp cây phía trên (cùng chuỗi số ngẫu nhiên) không đổi.
  let footingCount = 0;
  for (const top of scene.children) {
    const b = top.userData?.binding;
    if (!top.name.startsWith('building_') || !b || b.style === 'hq') continue;
    box.setFromObject(top);
    if (!isFinite(box.min.x)) continue;
    const door = top.getObjectByName('entry-socket')?.getWorldPosition(new T.Vector3()) || null;
    const cx = (box.min.x + box.max.x) / 2, cz = (box.min.z + box.max.z) / 2;
    // Tòa dự án có thể mang giàn giáo thi công bao quanh: lùi cây ra xa hơn
    const off = String(b.id).startsWith('bld:project:') ? 1.35 : .8;
    const x0 = box.min.x - off, x1 = box.max.x + off, z0 = box.min.z - off, z1 = box.max.z + off;
    const sides = [[x0, z0, x1, z0], [x1, z0, x1, z1], [x1, z1, x0, z1], [x0, z1, x0, z0]];
    for (const [ax, az, bx, bz] of sides) {
      const len = Math.hypot(bx - ax, bz - az), n = Math.max(2, Math.round(len / 1.35)), along = Math.atan2(bx - ax, bz - az) + Math.PI / 2;
      // Mặt có cửa chính để trống cho lối vào và biển tên
      const mx = (ax + bx) / 2 - cx, mz = (az + bz) / 2 - cz;
      if (door && (mx * (door.x - cx) + mz * (door.z - cz)) / ((Math.hypot(mx, mz) * Math.hypot(door.x - cx, door.z - cz)) || 1) > .8) continue;
      for (let i = 0; i <= n; i++) {
        const t = i / n, x = ax + (bx - ax) * t, z = az + (bz - az) * t, corner = i === 0 || i === n, pick = rand();
        if (!corner && pick < .18) continue;
        if (door && Math.hypot(x - door.x, z - door.z) < 2.4) continue;
        if (!free(x, z, .45, false, true)) continue;
        if (corner) continue;
        else if (pick > .78 && i > 1 && i < n - 1) put('planter', x, ground(x, z), z, 1, 1, 1, along);
        else if (pick > .45) { const fs = .8 + rand() * .35; put('flower', x, ground(x, z), z, fs, fs, fs, rand() * 6.28, null, false); }
        else continue;
        occupy(x, z, .5);
        footingCount++;
      }
    }
  }
  // Bỏ rải khóm hoa/đá ngẫu nhiên giữa bãi cỏ để mặt cỏ Campus sạch sẽ, có kỷ luật kiến trúc.

  // ---- Dựng InstancedMesh ---------------------------------------------------------------------
  const o = new T.Object3D();
  const assetSources = new Map();
  const GHIBLI_TREE_MAP = {round: 'lush', oak: 'lush', sakura: 'blossom', autumn: 'golden', bloom: 'lush', pine: 'pine', conifer: 'pine', bush: 'bush'};
  const ghibliBarkMat = getGhibliBarkMaterial();
  const ghibliLeafMat = getGhibliCanopyMaterial();
  const ghibliPineMat = getGhibliPineMaterial();
  for (const [key, b] of batches) {
    const group = GROUP_OF[b.kind];
    const ghibliKind = typeof document !== 'undefined' ? GHIBLI_TREE_MAP[b.kind] : null;
    if (ghibliKind) {
      const {trunk, canopy, isPine} = createGhibliTreeParts(ghibliKind);
      // Real-world architectural shade-tree proportion (~5.5–6.8m tall: comfortably 3.5–4x a 1.66m person, ~half HQ height):
      // 'oak' & 'conifer' pass target meters in it.sx (~4.0–4.5) while Ghibli tree parts are ~5.0m tall.
      const isMeterScaled = b.kind === 'oak' || b.kind === 'conifer';
      const kScale = ghibliKind === 'bush' ? 0.78 : (isMeterScaled ? 0.295 : 1.12);
      if (trunk) {
        const tm = new T.InstancedMesh(trunk, ghibliBarkMat, b.items.length);
        tm.name = 'greenery:' + key + ':trunks';
        b.items.forEach((it, i) => {
          o.position.set(it.x, it.y, it.z);
          o.rotation.set(0, it.yaw, 0);
          o.scale.set(it.sx * kScale, it.sy * kScale, it.sz * kScale);
          o.updateMatrix();
          tm.setMatrixAt(i, o.matrix);
        });
        tm.castShadow = b.shadow;
        tm.receiveShadow = true;
        tm.userData.campusGreenery = true;
        tm.computeBoundingSphere();
        group.add(tm);
      }
      const mesh = new T.InstancedMesh(canopy, isPine ? ghibliPineMat : ghibliLeafMat, b.items.length);
      mesh.name = 'greenery:' + key;
      b.items.forEach((it, i) => {
        o.position.set(it.x, it.y, it.z);
        o.rotation.set(0, it.yaw, 0);
        o.scale.set(it.sx * kScale, it.sy * kScale, it.sz * kScale);
        o.updateMatrix();
        mesh.setMatrixAt(i, o.matrix);
        if (it.color) mesh.setColorAt(i, it.color);
      });
      mesh.castShadow = b.shadow;
      mesh.receiveShadow = true;
      mesh.userData.campusGreenery = true;
      mesh.computeBoundingSphere();
      if (group === canopyGroup || group === shrubGroup) {
        const type = 'greenery:' + b.kind;
        mesh.userData.studioAssetType = type;
        const {sx, sy, sz} = b.items[0];
        mesh.userData.studioAssetScale = [sx * kScale, sy * kScale, sz * kScale];
        assetSources.set(type, mesh);
      }
      group.add(mesh);
      continue;
    }
    const mat = SWAY_KINDS.has(b.kind) ? canopyMaterial : material;
    const mesh = new T.InstancedMesh(G[b.kind], mat, b.items.length);
    mesh.name = 'greenery:' + key;
    b.items.forEach((it, i) => {
      o.position.set(it.x, it.y, it.z);
      o.rotation.set(0, it.yaw, 0);
      o.scale.set(it.sx, it.sy, it.sz);
      o.updateMatrix();
      mesh.setMatrixAt(i, o.matrix);
      if (it.color) mesh.setColorAt(i, it.color);
    });
    mesh.castShadow = b.shadow;
    mesh.receiveShadow = true;
    mesh.userData.campusGreenery = true;
    if (b.kind === 'gate') mesh.userData.keepInArrivalZone = true;
    mesh.computeBoundingSphere();
    if (group === canopyGroup || group === shrubGroup) {
      const type = 'greenery:' + b.kind;
      mesh.userData.studioAssetType = type;
      const {sx, sy, sz} = b.items[0];
      mesh.userData.studioAssetScale = [sx, sy, sz];
      assetSources.set(type, mesh);
    }
    group.add(mesh);
  }

  function tick(t) {
    windUniforms.uTime.value = t;
  }

  if (report) report.greenery = {parterres: parterres.length, roundTrees: roundCount + treeCounts.round, pines: treeCounts.pine, sakuras: treeCounts.sakura, autumns: autumnCount + treeCounts.autumn, rocks: 0, pathShrubs: shrubCount, pathLamps: lampCount, footingPlants: footingCount, infillProps: 0, gatePillars: gateCount, drawCalls: batches.size, zones, placement: 'layered inner belt, pocket groves and pedestrian avenues'};
  return {root, parterres, free, tick, canopy: canopyGroup, shrubs: shrubGroup, assetSources};
}
