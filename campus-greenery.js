import * as T from 'three';
import {mergeGeometries} from './vendor/BufferGeometryUtils.js';
import {createUrbanPlanningEngine} from './urban-planning-engine.js';
import {districtPlan, districtGroundPads} from './district-layout.js';
import {accessRoadAlignment} from './access-roads.js';
import {bakeOutdoorAmenityVertexColorGeo, cloneOutdoorAmenity} from './outdoor-amenities.js';
import {batchStaticGroup} from './batch-static.js';

// Deterministic integer hash -> [0,1) used to give every planted tree its own variant, size and lean
const hash01 = n => {
  let x = Math.imul((n | 0) ^ 0x9e3779b9, 0x85ebca6b);
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35);
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
};
import {createGhibliTreeParts, GHIBLI_TREE_VARIANTS, getGhibliBarkMaterial, getGhibliCanopyMaterial, getGhibliPineMaterial} from './ghibli-foliage.js';
import {attachSimpleWindTSL} from './tsl-shaders/tsl-nature.js';
import {uniform} from 'three/tsl';

const NATURE_KIT = './assets/v23/kenney_nature-kit/';
const GROVES = [
  [-38, -40, 6, 4], [-22, -45, 5, 3.5], [22, -44, 5, 3.5], [42, -37, 6, 5],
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
  // Keep the expanded Sunwind Koi Lake (0, -38.5, 27.6m x 15.6m) & immediate banks clear of overlapping campus-greenery trees
  rects.push({x: 0, z: -38.5, hx: 15.8, hz: 10.6, cos: 1, sin: 0, pad: true});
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
  const material = new T.MeshStandardNodeMaterial({vertexColors: true, roughness: .9, flatShading: true});
  const windUniforms = {uTime: uniform(0)};
  const canopyMaterial = attachSimpleWindTSL(
    new T.MeshStandardNodeMaterial({vertexColors: true, roughness: .88, flatShading: true}),
    windUniforms.uTime,
    { phaseScaleX: 0.14, phaseScaleZ: 0.12, freqA: 1.45, freqB: 0.9, ampX: 0.095, ampZ: 0.052, heightStart: 0.65, heightFull: 2.8 }
  );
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
    lamp: bakeOutdoorAmenityVertexColorGeo('a_lamp_bollard')
  };
  G.gate = bakeOutdoorAmenityVertexColorGeo('a_gate_pillar');
  // Bồn hoa đá lối đi đồng bộ 100% từ Xưởng Tiện Ích (`a_planter_walk`)!
  G.planter = bakeOutdoorAmenityVertexColorGeo('a_planter_walk');
  G.flower = G.bush;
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
    // Đã gỡ bỏ biển AN PHIM WORLD giữa vòng xoay trước HQ theo yêu cầu của Sếp.
  }

  // ---- 1. Đã gỡ toàn bộ hàng rào cây vuông (parterres/hedges) theo yêu cầu của Sếp ----------------
  const parterres = [];
  let roundCount = 0, autumnCount = 0;

  for (const mesh of touched) { mesh.instanceMatrix.needsUpdate = true; mesh.computeBoundingSphere(); }

  const trees = {round: roundTree, pine: pineTree, sakura: sakuraTree, autumn: autumnTree};
  const treeCounts = {round: 0, pine: 0, sakura: 0, autumn: 0};
  const zones = {belt: 0, grove: 0, avenue: 0, frontEdge: 0, entrance: 0, frontLawns: 0};
  const modelRadii = new Map();

  function plantCampusTree(zone, kind, x, z, scale, inside = true) {
    if (kind === 'pine' || kind === 'conifer') kind = 'round';
    const modelRadius = modelRadii.get(kind);
    const h = scale * 3.85;
    const family = kind === 'oak' ? 'round' : kind;
    // Generous architectural tree-to-tree & building breathing room (no overlapping canopy walls!)
    const clearR = Math.max(3.65, (modelRadius ? modelRadius * h : 2.2 * scale) + 1.45);
    // Preserve clean sightlines for HQ vista, Koi Lake north/south vista, and Schedule Dome (25, 20)
    const blocksHQ = Math.abs(x) < 15.5 && z > -14 && z < 36;
    const blocksPond = Math.abs(x) < 17.5 && z < -28 && z > -50;
    const blocksDome = Math.hypot(x - 25.0, z - 20.0) < 9.5;
    if (insideRing(x, z) !== inside || (inside && (blocksHQ || blocksPond || blocksDome)) || !free(x, z, clearR)) return false;
    if (modelRadius) {
      put(kind, x, ground(x, z), z, h, h, h, rand() * Math.PI * 2, tint(.14));
      occupy(x, z, clearR);
    } else {
      trees[family](x, z, scale);
      occupy(x, z, clearR);
    }
    treeCounts[family]++;
    zones[zone]++;
    return true;
  }

  // Clean architectural boulevard palette (lush green shade oaks with occasional curated sakura/golden accents)
  const palette = ['round', 'oak', 'round', 'oak', 'sakura', 'round', 'oak', 'round', 'autumn', 'round'];
  function pathEdge(p, t, side, offset) {
    const q = p.curve.getPointAt(t), tan = p.curve.getTangentAt(t);
    return [q.x - tan.z * side * offset, q.z + tan.x * side * offset];
  }

  const ringPath = roads.paths.find(p => p.id === 'road:campus-ring' && p.curve && !p.hidden);
  if (ringPath) {
    const len = ringPath.curve.getLength();
    const ringHalfW = (ringPath.width || 7) / 2;
    // 1. Single rhythmic inner perimeter boulevard (clean 12.5m architectural spacing — zero solid wall!)
    const innerStep = 12.5;
    const nIn = Math.floor(len / innerStep);
    for (let i = 0; i < nIn; i++) {
      const t = (i + 0.5) / nIn;
      const side = insideRing(...pathEdge(ringPath, t, 1, 3)) ? 1 : -1;
      const [x, z] = pathEdge(ringPath, t, side, ringHalfW + 5.2);
      if (Math.abs(x) < 18 && z > 18) continue;
      plantCampusTree('belt', palette[i % palette.length], x, z, 0.88 + (i % 3) * 0.08);
    }

    // 2. Airy outer parkway framing outside the ring road (19m spacing)
    const outerCount = Math.floor(len / 19);
    for (let i = 0; i < outerCount; i++) {
      const t = (i + 0.5) / outerCount;
      const side = insideRing(...pathEdge(ringPath, t, 1, 3)) ? -1 : 1;
      const [x, z] = pathEdge(ringPath, t, side, ringHalfW + 7.2);
      if (insideRing(x, z) || (x > -5 && x < 62 && z < -42) || !free(x, z, 3.6)) continue;
      if (Math.abs(x) > 46 && (z < -34 || z > 26)) { autumnTree(x, z, 1.06); occupy(x, z, 3.6); autumnCount++; }
      else { roundTree(x, z, 0.98); occupy(x, z, 3.6); roundCount++; }
    }
  }

  // Curated open pocket groves (max 2 well-spaced trees per corner, never crowding walkways or buildings!)
  for (const [g, [cx, cz, rx, rz]] of GROVES.entries()) {
    let planted = 0;
    for (let i = 0; i < 14 && planted < 2; i++) {
      const a = i * 2.399963, r = 0.45 + 0.55 * Math.sqrt(i / 13);
      const kind = planted === 0 && g % 3 === 0 ? 'sakura' : 'round';
      if (plantCampusTree('grove', kind, cx + Math.cos(a) * rx * r, cz + Math.sin(a) * rz * r, 0.96 - planted * 0.08)) planted++;
    }
  }

  // (Removed overcrowded avenue/frontEdge/entrance/frontLawns walls & soldier-row shrubLines so Campus architecture & Schedule Dome breathe cleanly!)
  let shrubCount = 0;

  // ---- 4. Đèn lối đi dọc đường đi bộ (Tự động rà soát & né 100% mặt đường đi bộ, ngã ba, sân HQ & không chồng đèn!) ----
  let lampCount = 0;
  const walkwayLampsGroup = new T.Group();
  walkwayLampsGroup.name = 'greenery:lamp|true';
  walkwayLampsGroup.userData.campusGreenery = true;
  walkwayLampsGroup.userData.keepInArrivalZone = true;
  root.add(walkwayLampsGroup);

  function rebuildWalkwayLamps() {
    if (circulation?.syncCampusWalks) circulation.syncCampusWalks();
    // Dispose old batched walkway lamp meshes cleanly before rebuilding on latest walkways
    while (walkwayLampsGroup.children.length) {
      const ch = walkwayLampsGroup.children.pop();
      walkwayLampsGroup.remove(ch);
      ch.traverse?.(o => {
        if (o.isMesh && o.geometry && !o.userData?.sharedProtoGeo) o.geometry.dispose?.();
      });
    }

    const placedLamps = [];
    const MIN_LAMP_SPACING = 5.6;
    const BOULEVARD_LAMP_CLEARANCE = 4.5; // Không đặt trụ đèn lùn trùng ngay dưới cột đèn đại lộ cao áp!
    const ENDPOINT_SETBACK = 2.2;         // Chừa sạch đầu mút / ngã ba đường đi bộ (chuẩn đô thị)
    const boulevardLamps = roads?.getBoulevardLampPositions?.() || [];
    const isLampSpotClear = (x, z) => {
      // 1. NEVER on ANY stone walkway, door apron, T-junction, or asphalt road!
      if (circulation && !circulation.clear(x, z, 0.45)) return false;
      // 2. NEVER inside HQ Stone Plaza, HQ Grand Stairs, or Arrival U-turn corridor!
      if (Math.abs(x) <= 9.8 && z >= -0.8 && z <= 14.2) return false;
      if (urban.isInsideUTurnCorridor(x, z, 0.6) || urban.isInsideHQForecourt(x, z, 0.6)) return false;
      // 3. NEVER inside buildings or courts!
      for (const r of rects) {
        const dx = x - r.x, dz = z - r.z;
        const lx = dx * r.cos - dz * r.sin, lz = dx * r.sin + dz * r.cos;
        if (Math.abs(lx) < r.hx + 0.35 && Math.abs(lz) < r.hz + 0.35) return false;
      }
      for (const d of disks) {
        if (d.walk && Math.hypot(x - d.x, z - d.z) < d.r + 0.25) return false;
      }
      // 4. NEVER clump right under tall boulevard/park streetlamps!
      for (const bl of boulevardLamps) {
        if (Math.hypot(x - bl.x, z - bl.z) < BOULEVARD_LAMP_CLEARANCE) return false;
      }
      // 5. NEVER clump two walkway lamps close together (even at intersecting walkways!)
      for (const pl of placedLamps) {
        if (Math.hypot(x - pl[0], z - pl[1]) < MIN_LAMP_SPACING) return false;
      }
      return true;
    };

    lampCount = 0;
    for (const p of roads.paths) {
      if (p.hidden || p.class !== 1 || !p.curve || String(p.id || '').startsWith('door:')) continue;
      const len = p.curve.getLength();
      const usableLen = len - ENDPOINT_SETBACK * 2;
      if (usableLen < 3.6) continue;
      const n = Math.max(1, Math.floor(usableLen / 8.0));
      const vergeOff = (p.width || 2) * 0.5 + 0.62; // 0.62m cleanly on grass verge outside stone curb!
      for (let i = 1; i <= n; i++) {
        const dist = ENDPOINT_SETBACK + ((i - 0.5) / n) * usableLen;
        const t = T.MathUtils.clamp(dist / len, 0.02, 0.98);
        const q = p.curve.getPointAt(t);
        const tan = p.curve.getTangentAt(t);
        const preferredSide = i % 2 ? 1 : -1;
        let chosen = null;
        for (const side of [preferredSide, -preferredSide]) {
          const cx = q.x - tan.z * side * vergeOff;
          const cz = q.z + tan.x * side * vergeOff;
          if (isLampSpotClear(cx, cz)) { chosen = [cx, cz]; break; }
        }
        if (!chosen) continue;
        const [lx, lz] = chosen;
        placedLamps.push([lx, lz]);
        const inst = cloneOutdoorAmenity('a_lamp_bollard', { castPointLight: true });
        inst.position.set(lx, ground(lx, lz), lz);
        inst.name = `campus_walkway_lamp_${lampCount}`;
        batchStaticGroup(inst);
        inst.userData.selectableGroup = true;
        inst.userData.amenityId = 'a_lamp_bollard';
        inst.userData.isProp = true;
        inst.userData.assetType = 'a_lamp_bollard';
        inst.userData.origWorldPos = [lx, lz];
        walkwayLampsGroup.add(inst);
        lampCount++;
      }
    }

    walkwayLampsGroup.traverse(ch => {
      if (ch.isMesh || ch.isLight) {
        ch.userData.campusGreenery = true;
        ch.userData.keepInArrivalZone = true;
      }
    });
    if (report?.greenery) report.greenery.pathLamps = lampCount;
    return lampCount;
  }

  rebuildWalkwayLamps();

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

  // ---- Dựng InstancedMesh (Toàn bộ cây thân gỗ khu Campus được gom sang ez-tree-hybrid.js 2 draw calls!) ----
  const o = new T.Object3D();
  const assetSources = new Map();
  const ezTreePlacements = [];
  const CAMPUS_EZ_TREE_KINDS = new Set(['round', 'oak', 'sakura', 'autumn', 'bloom', 'pine', 'conifer']);
  const GHIBLI_TREE_MAP = {bush: 'bush', flower: 'bush', hedge: 'bush'};
  const ghibliBarkMat = getGhibliBarkMaterial();
  const ghibliLeafMat = getGhibliCanopyMaterial();
  const ghibliPineMat = getGhibliPineMaterial();
  for (const [key, b] of batches) {
    if (CAMPUS_EZ_TREE_KINDS.has(b.kind)) {
      for (const it of b.items) {
        ezTreePlacements.push({
          x: it.x,
          y: it.y,
          z: it.z,
          kind: b.kind,
          scale: T.MathUtils.clamp((it.sx || 1.2) * 0.78, 0.76, 1.15),
          ry: it.yaw || 0,
          color: it.color?.getHex ? it.color.getHex() : null
        });
      }
      continue;
    }
    const group = GROUP_OF[b.kind];
    const ghibliKind = typeof document !== 'undefined' ? GHIBLI_TREE_MAP[b.kind] : null;
    if (ghibliKind) {
      // Real-world architectural shade-tree proportion (~5.5–6.8m tall: comfortably 3.5–4x a 1.66m person, ~half HQ height):
      // 'oak' & 'conifer' pass target meters in it.sx (~4.0–4.5) while Ghibli tree parts are ~5.0m tall.
      const isMeterScaled = b.kind === 'oak' || b.kind === 'conifer';
      const kScale = b.kind === 'flower' ? 0.56 : ghibliKind === 'bush' ? 0.78 : (isMeterScaled ? 0.295 : 1.12);
      // Sunwind-style individuality: broadleaf trees are split across seeded silhouette variants (1 instanced draw each)
      const multi = ghibliKind === 'lush' || ghibliKind === 'blossom' || ghibliKind === 'golden';
      const variantOf = it => multi
        ? Math.floor(hash01(Math.round(it.x * 13.7) * 92821 + Math.round(it.z * 7.3) * 68917) * GHIBLI_TREE_VARIANTS) % GHIBLI_TREE_VARIANTS
        : 0;
      const groupsV = new Map();
      for (const it of b.items) {
        const v = variantOf(it);
        if (!groupsV.has(v)) groupsV.set(v, []);
        groupsV.get(v).push(it);
      }
      const placeInst = it => {
        const big = multi ? 0.86 + hash01(Math.round(it.x * 3.1) + Math.round(it.z * 5.7) * 131) * 0.30 : 1;
        const tall = multi ? 0.92 + hash01(Math.round(it.x * 5.3) * 17 + Math.round(it.z * 2.9)) * 0.20 : 1;
        const tx = multi ? (hash01(Math.round(it.x * 9.1) + 7) - 0.5) * 0.06 : 0;
        const tz = multi ? (hash01(Math.round(it.z * 8.3) + 11) - 0.5) * 0.06 : 0;
        o.position.set(it.x, it.y, it.z);
        o.rotation.set(tx, it.yaw, tz, 'YXZ');
        o.scale.set(it.sx * kScale * big, it.sy * kScale * big * tall, it.sz * kScale * big);
        o.updateMatrix();
      };
      let firstMesh = null;
      for (const [v, items] of groupsV) {
        const {trunk, canopy, isPine} = createGhibliTreeParts(ghibliKind, {variant: v});
        if (trunk) {
          const tm = new T.InstancedMesh(trunk, ghibliBarkMat, items.length);
          tm.name = 'greenery:' + key + ':trunks' + (multi ? ':v' + v : '');
          items.forEach((it, i) => { placeInst(it); tm.setMatrixAt(i, o.matrix); });
          tm.castShadow = b.shadow;
          tm.receiveShadow = true;
          tm.userData.campusGreenery = true;
          tm.computeBoundingSphere();
          group.add(tm);
        }
        const mesh = new T.InstancedMesh(canopy, isPine ? ghibliPineMat : ghibliLeafMat, items.length);
        mesh.name = 'greenery:' + key + (multi ? ':v' + v : '');
        items.forEach((it, i) => {
          placeInst(it);
          mesh.setMatrixAt(i, o.matrix);
          if (it.color) mesh.setColorAt(i, it.color);
        });
        mesh.castShadow = b.shadow;
        mesh.receiveShadow = true;
        mesh.userData.campusGreenery = true;
        mesh.computeBoundingSphere();
        if (!firstMesh) firstMesh = mesh;
        group.add(mesh);
      }
      if (firstMesh && (group === canopyGroup || group === shrubGroup)) {
        const type = 'greenery:' + b.kind;
        firstMesh.userData.studioAssetType = type;
        const {sx, sy, sz} = b.items[0];
        firstMesh.userData.studioAssetScale = [sx * kScale, sy * kScale, sz * kScale];
        assetSources.set(type, firstMesh);
      }
      continue;
    }
    // Render Gate Pillars (`a_gate_pillar`), Walkway Bollard Lamps (`a_lamp_bollard`), and Walkway Planters (`a_planter_walk`)
    // directly from configured Xưởng Tiện Ích prototypes so rounded corners, PBR materials & Studio Night Lights apply 1:1!
    if (b.kind === 'gate' || b.kind === 'lamp' || b.kind === 'planter') {
      const amenityId = b.kind === 'gate' ? 'a_gate_pillar' : (b.kind === 'lamp' ? 'a_lamp_bollard' : 'a_planter_walk');
      const amenityGroup = new T.Group();
      amenityGroup.name = 'greenery:' + key;
      amenityGroup.userData.campusGreenery = true;
      // Gate pillars sit at arrival entrance; lamp & planter placements are already cleared against urban corridors,
      // so tag the batched group so its merged bounding-box center can never be purged by urban-planning-engine!
      amenityGroup.userData.keepInArrivalZone = true;
      let itemIdx = 0;
      for (const it of b.items) {
        const inst = cloneOutdoorAmenity(amenityId, { castPointLight: b.kind === 'gate' || b.kind === 'lamp' });
        inst.name = `${amenityId}_${itemIdx++}`;
        inst.position.set(it.x, it.y, it.z);
        inst.rotation.y = it.yaw || 0;
        inst.scale.set(it.sx || 1, it.sy || 1, it.sz || 1);
        // Batch static meshes PER-INSTANCE so each gate pillar / lamp / planter stays ONE whole selectable group!
        batchStaticGroup(inst);
        inst.userData.selectableGroup = true;
        inst.userData.amenityId = amenityId;
        inst.userData.isProp = true;
        inst.userData.assetType = amenityId;
        amenityGroup.add(inst);
      }
      amenityGroup.traverse(ch => {
        if (ch.isMesh || ch.isLight) {
          ch.userData.campusGreenery = true;
          ch.userData.keepInArrivalZone = true;
        }
      });
      group.add(amenityGroup);
      // Keep matching airy leafy sprays inside stone planter boxes only if default planter wasn't heavily customized
      if (b.kind === 'planter' && typeof document !== 'undefined') {
        const {canopy} = createGhibliTreeParts('bush');
        const pm = new T.InstancedMesh(canopy, ghibliLeafMat, b.items.length * 2);
        pm.name = 'greenery:' + key + ':foliage';
        let pi = 0;
        for (const it of b.items) {
          const ca = Math.cos(it.yaw), sa = Math.sin(it.yaw);
          for (const ox of [-0.30, 0.30]) {
            o.position.set(it.x + ca * ox, it.y + 0.42, it.z - sa * ox);
            o.rotation.set(0, it.yaw + (ox > 0 ? 1.4 : 0.2), 0);
            o.scale.set(0.42 * it.sx, 0.46 * it.sy, 0.38 * it.sz);
            o.updateMatrix();
            pm.setMatrixAt(pi++, o.matrix);
          }
        }
        pm.castShadow = b.shadow;
        pm.receiveShadow = true;
        pm.userData.campusGreenery = true;
        pm.computeBoundingSphere();
        group.add(pm);
      }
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
    // Add matching airy leafy sprays inside every stone planter box (100% unified botanical style!)
    if (b.kind === 'planter' && typeof document !== 'undefined') {
      const {canopy} = createGhibliTreeParts('bush');
      const pm = new T.InstancedMesh(canopy, ghibliLeafMat, b.items.length * 2);
      pm.name = 'greenery:' + key + ':foliage';
      let pi = 0;
      for (const it of b.items) {
        const ca = Math.cos(it.yaw), sa = Math.sin(it.yaw);
        for (const ox of [-0.30, 0.30]) {
          o.position.set(it.x + ca * ox, it.y + 0.42, it.z - sa * ox);
          o.rotation.set(0, it.yaw + (ox > 0 ? 1.4 : 0.2), 0);
          o.scale.set(0.42 * it.sx, 0.46 * it.sy, 0.38 * it.sz);
          o.updateMatrix();
          pm.setMatrixAt(pi++, o.matrix);
        }
      }
      pm.castShadow = b.shadow;
      pm.receiveShadow = true;
      pm.userData.campusGreenery = true;
      pm.computeBoundingSphere();
      group.add(pm);
    }
  }

  function tick(t) {
    windUniforms.uTime.value = t;
  }

  if (report) report.greenery = {parterres: parterres.length, roundTrees: roundCount + treeCounts.round, pines: treeCounts.pine, sakuras: treeCounts.sakura, autumns: autumnCount + treeCounts.autumn, rocks: 0, pathShrubs: shrubCount, pathLamps: lampCount, footingPlants: footingCount, infillProps: 0, gatePillars: gateCount, drawCalls: batches.size, zones, placement: 'layered inner belt, pocket groves and pedestrian avenues'};
  return {root, parterres, free, tick, rebuildWalkwayLamps, canopy: canopyGroup, shrubs: shrubGroup, assetSources, ezTreePlacements};
}
