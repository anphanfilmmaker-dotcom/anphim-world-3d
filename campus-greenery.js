import * as T from 'three';
import {mergeGeometries} from './vendor/BufferGeometryUtils.js';
import {createUrbanPlanningEngine} from './urban-planning-engine.js';
import {districtPlan, districtGroundPads} from './district-layout.js';
import {accessRoadAlignment} from './access-roads.js';

// Lớp cây xanh đa tầng theo ảnh tham chiếu "AN PHIM World Campus Builder":
// vườn có hàng rào cây cắt tỉa + cây tán tròn nở hoa, thông sẫm, cây tán đa diện sáng, đá cảnh, đèn lối đi.
// Mọi vị trí được tính tự động từ khoảng trống thật của campus (không đè nhà, đường, sân, cầu thang, cây có sẵn)
// và dùng seed cố định nên bố cục giống nhau ở mỗi lần tải.
export function createCampusGreenery(scene, L, terrain, roads, landscape, layers, report, circulation) {
  const root = new T.Group();
  root.name = 'campus-greenery-layers';
  scene.add(root);
  // Cây và hàng rào nằm trong layer canopy/shrubs có sẵn để các nút ẩn/hiện layer và Massing Review áp dụng luôn cho chúng.
  const canopyGroup = new T.Group(), shrubGroup = new T.Group();
  canopyGroup.name = 'campus-greenery-canopy-layer';
  shrubGroup.name = 'campus-greenery-shrub-layer';
  (layers?.canopy || root).add(canopyGroup);
  (layers?.shrubs || root).add(shrubGroup);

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
  const vistax = scene.getObjectByName('district-vistax-partner-campus');
  if (vistax) {
    box.setFromObject(vistax);
    if (isFinite(box.min.x)) rects.push({x: (box.min.x + box.max.x) / 2, z: (box.min.z + box.max.z) / 2, hx: (box.max.x - box.min.x) / 2 + 3, hz: (box.max.z - box.min.z) / 2 + 3, cos: 1, sin: 0});
  }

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
    if (Math.abs(z - terrain.riverZ(x)) < terrain.riverR(x) + 3.5 + r) return false;
    return true;
  }
  const occupy = (x, z, r) => addDisk({x, z, r});
  function walkDistance(x, z) {
    let best = Infinity;
    for (const d of disks) if (d.walk) best = Math.min(best, Math.hypot(x - d.x, z - d.z));
    return best;
  }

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
  const SWAY_KINDS = new Set(['round', 'pine', 'bloom', 'sakura', 'autumn', 'bush']);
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
      puff(.90, 0, 1.98, 0, '#f6b3cf', .15),
      puff(.68, .62, 1.68, .25, '#fbd4e5', .14),
      puff(.65, -.58, 1.64, -.22, '#ec93b8', .14),
      puff(.58, .12, 1.68, -.55, '#f8c0d8', .14),
      puff(.52, -.14, 2.38, .14, '#fde3ee', .12)
    ]),
    autumn: mergeGeometries([
      trunk(1.35),
      puff(.88, 0, 1.95, 0, '#f0b14b', .16),
      puff(.66, .58, 1.64, .22, '#f7cb6d', .14),
      puff(.62, -.55, 1.60, -.20, '#df883a', .14),
      puff(.54, .06, 1.66, -.52, '#eaa042', .14)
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
  const GROUP_OF = {gate: root, round: canopyGroup, sakura: canopyGroup, autumn: canopyGroup, pine: canopyGroup, bloom: canopyGroup, hedge: shrubGroup, bush: shrubGroup, rock: root, lamp: root, planter: root, flower: shrubGroup};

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
    // Bảng tên campus đặt trên bãi cỏ cạnh cổng, quay ra đường chính
    const a = arrival.curve.getPointAt(0), b = arrival.curve.getPointAt(1), left = a.x < b.x ? a : b;
    let spot = null;
    for (let dz = 4; dz <= 12 && !spot; dz += .75) for (let dx = 8; dx <= 34 && !spot; dx += 1) {
      const x = left.x - dx, z = left.z - dz;
      let ok = true;
      for (let i = -2; i <= 2 && ok; i++) if (!free(x + i * 1.5, z, .7, true) || !free(x + i * 1.5, z + 1, .5, true)) ok = false;
      if (ok) spot = {x, z};
    }
    if (spot) {
      clearSoft(spot.x, spot.z, 4.4, 2.2);
      const signGroup = new T.Group();
      signGroup.name = 'campus-entrance-sign';
      const y = ground(spot.x, spot.z), std = hex => new T.MeshStandardMaterial({color: hex, roughness: .8});
      const add = (geo, mat, px, py, pz) => { const m = new T.Mesh(geo, mat); m.position.set(px, py, pz); m.castShadow = m.receiveShadow = true; signGroup.add(m); return m; };
      add(new T.BoxGeometry(6.4, .35, 1.3), std(STONE), 0, .175, 0);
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
      for (let i = -3; i <= 3; i++) { const bs = .5 + rand() * .15; put('bush', spot.x + i * .95, y + bs * .55, spot.z + .95, bs, bs * .8, bs, rand() * 6.28); }
      occupy(spot.x - 2, spot.z, 2.2); occupy(spot.x + 2, spot.z, 2.2);
    }
  }

  // ---- 1. Vườn rào cây cắt tỉa + cây tán tròn nở hoa -------------------------------------------
  const parterres = [];
  const sizes = [[9, 6.4], [6.4, 8.4], [7.4, 5.6], [6.4, 4.8], [5.2, 5.2], [4.6, 4.6], [4.2, 3.8]];
  const candidates = [];
  for (let x = -58; x <= 62; x += 1.5) for (let z = -46; z <= 42; z += 1.5) {
    if (!insideRing(x, z)) continue;
    const d = walkDistance(x, z);
    if (d < 14) candidates.push({x, z, d});
  }
  // Vườn rào định sẵn quanh HQ, quảng trường và đường vòng (landscapePlan.hedgedGardens trong physical-topology.json):
  // mỗi ô được thử ở đúng kích thước, vướng thì thu nhỏ dần cho tới khi lọt vào khoảng trống.
  function fits(x, z, w, d, r) {
    let lo = Infinity, hi = -Infinity;
    for (let i = -4; i <= 4; i++) for (let j = -4; j <= 4; j++) {
      const px = x + i * w / 8, pz = z + j * d / 8, h = ground(px, pz);
      lo = Math.min(lo, h); hi = Math.max(hi, h);
      if (!free(px, pz, r, true) || !insideRing(px, pz)) return false;
    }
    return hi - lo <= 3.2; // vườn định sẵn nằm trên mái dốc quanh nền HQ: hàng rào bám theo địa hình
  }
  const SHRINK = [1, .92, .84, .76, .68];
  for (const [x, z, w, d] of L.landscapePlan?.hedgedGardens || []) {
    let best = null;
    for (const fw of SHRINK) for (const fd of SHRINK) {
      if (best && fw * fd <= best.w * best.d / (w * d)) continue;
      if (fits(x, z, w * fw, d * fd, .2)) best = {x, z, w: w * fw, d: d * fd, seeded: true};
    }
    if (best) parterres.push(best);
  }
  const seededCount = parterres.length;
  candidates.sort((a, b) => a.d - b.d);
  const open = candidates.filter(c => free(c.x, c.z, 1.6, true));
  // Vườn lớn được xếp trước (ảnh tham chiếu dùng các ô vườn rào lớn), cỡ nhỏ lấp các khoảng còn lại
  for (const [w, d] of sizes) {
    const hw = w / 2, hd = d / 2;
    for (const c of open) {
      if (parterres.length >= seededCount + 13) break;
      if (parterres.some(p => Math.abs(p.x - c.x) < (p.w + w) / 2 + 2 && Math.abs(p.z - c.z) < (p.d + d) / 2 + 2)) continue;
      let ok = true, lo = Infinity, hi = -Infinity;
      for (let i = -3; i <= 3 && ok; i++) for (let j = -3; j <= 3 && ok; j++) {
        const px = c.x + i * hw / 3, pz = c.z + j * hd / 3, h = ground(px, pz);
        lo = Math.min(lo, h); hi = Math.max(hi, h);
        if (!free(px, pz, .45, true) || !insideRing(px, pz)) ok = false;
      }
      if (ok && hi - lo <= 1.1) parterres.push({x: c.x, z: c.z, w, d});
    }
  }
  // Hàng rào ghép từ các đoạn ngắn bám theo cao độ địa hình (campus có dốc nhẹ).
  function hedgeRun(x0, z0, x1, z1, th, hh) {
    const len = Math.hypot(x1 - x0, z1 - z0), n = Math.max(1, Math.round(len / 1.1)), alongX = Math.abs(x1 - x0) > Math.abs(z1 - z0);
    for (let i = 0; i < n; i++) {
      const t = (i + .5) / n, x = x0 + (x1 - x0) * t, z = z0 + (z1 - z0) * t, seg = len / n + .04;
      put('hedge', x, ground(x, z) - .12, z, alongX ? seg : th, hh + .12, alongX ? th : seg);
    }
  }
  // Giữ chỗ toàn bộ các ô vườn trước khi trồng, để cây góc vườn này không mọc vào lòng vườn khác
  for (const p of parterres) rects.push({x: p.x, z: p.z, hx: p.w / 2 + .35, hz: p.d / 2 + .35, cos: 1, sin: 0});
  let roundCount = 0, pineCount = 0, rockCount = 0;
  for (const p of parterres) {
    const hw = p.w / 2, hd = p.d / 2, th = .55, hh = .6, gap = 1.3, in_ = th / 2;
    clearSoft(p.x, p.z, hw + .9, hd + .9);
    hedgeRun(p.x - hw, p.z - hd + in_, p.x + hw, p.z - hd + in_, th, hh);
    hedgeRun(p.x - hw + in_, p.z - hd + th, p.x - hw + in_, p.z + hd - th, th, hh);
    hedgeRun(p.x + hw - in_, p.z - hd + th, p.x + hw - in_, p.z + hd - th, th, hh);
    hedgeRun(p.x - hw, p.z + hd - in_, p.x - gap / 2, p.z + hd - in_, th, hh);
    hedgeRun(p.x + gap / 2, p.z + hd - in_, p.x + hw, p.z + hd - in_, th, hh);
    // Vườn dài trồng hai cây nở hoa dọc trục dài, vườn vuông một cây giữa
    const longX = p.w >= p.d, span = Math.max(hw, hd), pair = span >= 3.4;
    const r = Math.min(Math.min(hw, hd) * .52, 2.1, pair ? span * .5 : 9);
    for (const o of pair ? [-span * .45, span * .45] : [0]) {
      const tx = p.x + (longX ? o : 0), tz = p.z + (longX ? 0 : o), ts = r * (.92 + rand() * .16);
      put('bloom', tx, ground(tx, tz), tz, ts, ts, ts, rand() * 6.28);
    }
    // Cây thông / cây tán nhỏ đứng ngoài góc vườn như ảnh tham chiếu
    for (const [ox, oz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      if (rand() < .4) continue;
      const cx = p.x + ox * (hw + 1.1), cz = p.z + oz * (hd + 1.1), cs = .7 + rand() * .25;
      if (!free(cx, cz, 1.05)) continue;
      if (rand() < .6) { pineTree(cx, cz, cs); pineCount++; } else { roundTree(cx, cz, cs * .9); roundCount++; }
    }
    for (const [ox, oz] of [[-1, 1], [1, 1], [-1, -1], [1, -1]]) {
      if (rand() < .35) continue;
      const bx = p.x + ox * (hw - th - .55), bz = p.z + oz * (hd - th - .55), bs = .32 + rand() * .14;
      put('bush', bx, ground(bx, bz) + bs * .6, bz, bs, bs * .8, bs, rand() * 6.28, null, false);
    }
    // Lòng vườn: cụm bụi thấp sát hàng rào và một tảng đá cảnh, như các ô vườn trong ảnh tham chiếu
    for (let k = 0, n = 2 + Math.floor(rand() * 3); k < n; k++) {
      const side = rand() < .5 ? -1 : 1, t = (rand() - .5) * 1.5, bs = .36 + rand() * .2;
      const bx = p.x + (longX ? t * (hw - th - .6) : side * (hw - th - .6)), bz = p.z + (longX ? side * (hd - th - .6) : t * (hd - th - .6));
      put('bush', bx, ground(bx, bz) + bs * .6, bz, bs, bs * .8, bs, rand() * 6.28, null, false);
    }
    if (rand() < .6) {
      const rx = p.x + (longX ? 0 : (rand() - .5) * hw * .6), rz = p.z + (longX ? (rand() - .5) * hd * .6 : 0), rs = .3 + rand() * .2;
      put('rock', rx, ground(rx, rz) - .08 * rs, rz, rs, rs * .7, rs * .9, rand() * 6.28);
      rockCount++;
    }
  }

  for (const mesh of touched) { mesh.instanceMatrix.needsUpdate = true; mesh.computeBoundingSphere(); }

  // ---- 2. Cây đa tầng: thông sẫm + cây tán đa diện sáng (trong campus và vành ngoài) ---------------
  function scatter(count, tries, pick, accept) {
    let placed = 0;
    for (let i = 0; i < tries && placed < count; i++) {
      const [x, z] = pick();
      if (!accept(x, z)) continue;
      const s = .95 + rand() * .5;
      if (rand() < .42) { pineTree(x, z, s); pineCount++; } else { roundTree(x, z, s); roundCount++; }
      placed++;
      // Cụm 2-3 cây cạnh nhau cho cảm giác tự nhiên
      for (let k = 0, n = rand() < .45 ? 1 + Math.floor(rand() * 2) : 0; k < n; k++) {
        const a = rand() * 6.28, d = 2.3 + rand() * 1.2, cx = x + Math.cos(a) * d, cz = z + Math.sin(a) * d;
        if (!accept(cx, cz)) continue;
        const cs = .8 + rand() * .35;
        if (rand() < .5) { pineTree(cx, cz, cs); pineCount++; } else { roundTree(cx, cz, cs); roundCount++; }
        placed++;
      }
    }
  }
  scatter(95, 6000, () => [-60 + rand() * 124, -48 + rand() * 92], (x, z) => insideRing(x, z) && free(x, z, 1.7));
  scatter(120, 8000, () => [-108 + rand() * 216, -62 + rand() * 118], (x, z) => !insideRing(x, z) && free(x, z, 2.6));

  // ---- 3. Đá cảnh ---------------------------------------------------------------------------
  for (let i = 0; i < 4000 && rockCount < 70; i++) {
    const x = -70 + rand() * 144, z = -52 + rand() * 104;
    if (!free(x, z, .9)) continue;
    rock(x, z, .45 + rand() * .45);
    rockCount++;
    if (rand() < .4) { const a = rand() * 6.28; const rx = x + Math.cos(a) * .9, rz = z + Math.sin(a) * .9; if (free(rx, rz, .3)) { rock(rx, rz, .28 + rand() * .2); rockCount++; } }
  }

  // ---- 3b. Bụi thấp viền lối đi bộ (ảnh tham chiếu có cây bụi tròn dọc các lối đi) ---------------------
  let shrubCount = 0;
  for (let i = 0; i < 20000 && shrubCount < 90; i++) {
    const x = -58 + rand() * 120, z = -46 + rand() * 88;
    if (!insideRing(x, z)) continue;
    const wd = walkDistance(x, z);
    if (wd < 1.8 || wd > 5 || !free(x, z, .7)) continue;
    const bs = .42 + rand() * .26;
    put('bush', x, ground(x, z) + bs * .55, z, bs, bs * .8, bs, rand() * 6.28, null, false);
    shrubCount++;
    // Bụi con đi kèm được xét chỗ trống trước khi bụi chính giữ chỗ (nó nằm trong vùng giữ chỗ của bụi chính)
    if (rand() < .5) { const a = rand() * 6.28, cx = x + Math.cos(a) * .85, cz = z + Math.sin(a) * .85, cs = bs * .7; if (free(cx, cz, .3) && walkDistance(cx, cz) > 1.7) { put('bush', cx, ground(cx, cz) + cs * .55, cz, cs, cs * .8, cs, rand() * 6.28, null, false); occupy(cx, cz, .45); shrubCount++; } }
    occupy(x, z, .7);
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
  let footingCount = 0, infillCount = 0;
  const near = [];
  for (const top of scene.children) {
    const b = top.userData?.binding;
    if (!top.name.startsWith('building_') || !b || b.style === 'hq') continue;
    box.setFromObject(top);
    if (!isFinite(box.min.x)) continue;
    const door = top.getObjectByName('entry-socket')?.getWorldPosition(new T.Vector3()) || null;
    const cx = (box.min.x + box.max.x) / 2, cz = (box.min.z + box.max.z) / 2;
    near.push({x: cx, z: cz});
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
        if (corner) { const cs = .42 + rand() * .12; put('pine', x, ground(x, z), z, cs, cs * 1.25, cs, rand() * 6.28, tint(.14)); }
        else if (pick > .82 && i > 1 && i < n - 1) put('planter', x, ground(x, z), z, 1, 1, 1, along);
        else if (pick > .62) { const fs = .8 + rand() * .4; put('flower', x, ground(x, z), z, fs, fs, fs, rand() * 6.28, null, false); }
        else { const bs = .36 + rand() * .2; put('bush', x, ground(x, z) + bs * .5, z, bs, bs * .8, bs, rand() * 6.28, null, false); }
        occupy(x, z, .5);
        footingCount++;
      }
    }
  }
  // Thông nhỏ, đá và khóm hoa lấp các khoảng cỏ trống trong bán kính 14 m quanh mỗi tòa
  for (let i = 0; i < 9000 && infillCount < 85; i++) {
    const x = -52 + rand() * 108, z = -40 + rand() * 78, pick = rand();
    if (!insideRing(x, z) || !near.some(q => Math.hypot(x - q.x, z - q.z) < 14)) continue;
    if (walkDistance(x, z) < 1.9 || !free(x, z, 1.05)) continue;
    if (pick < .45) { const ps = .55 + rand() * .3; put('pine', x, ground(x, z), z, ps, ps * 1.3, ps, rand() * 6.28, tint(.16)); occupy(x, z, 1.1); }
    else if (pick < .7) rock(x, z, .3 + rand() * .3);
    else { const fs = .9 + rand() * .5; put('flower', x, ground(x, z), z, fs, fs, fs, rand() * 6.28, null, false); occupy(x, z, .8); }
    infillCount++;
  }

  // ---- Dựng InstancedMesh ---------------------------------------------------------------------
  const o = new T.Object3D();
  for (const [key, b] of batches) {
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
    GROUP_OF[b.kind].add(mesh);
  }

  function tick(t) {
    windUniforms.uTime.value = t;
  }

  if (report) report.greenery = {parterres: parterres.length, roundTrees: roundCount, pines: pineCount, rocks: rockCount, pathShrubs: shrubCount, pathLamps: lampCount, footingPlants: footingCount, infillProps: infillCount, gatePillars: gateCount, drawCalls: batches.size, placement: 'auto: free-space map of pads, courts, stairs, roads, walks, existing landscape; fixed seed'};
  return {root, parterres, free, tick};
}
