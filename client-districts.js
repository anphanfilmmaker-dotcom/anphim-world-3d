/**
 * client-districts.js
 * One district per client around the campus ring road: gate, internal road
 * with its own walking routes, numbered lots and
 * a landscape of its own. The land comes from physical-topology.json
 * (expansion.clientDistricts); clients and their projects come from
 * dataConnector, so no client or project is named in this file.
 *
 * A project takes the lowest free lot of its client's district and keeps it.
 * A new client takes the first slot nobody holds. Projects that already have
 * a building in the topology (AN PHIM's internal ones) stay where they are.
 */
import * as T from 'three';
import {buildHillsideHomes} from './hillside-homes.js';
import {districtRoadCurve,campusRingCurve} from './road-surfaces.js?rev=1';
import {accessRoadAlignment} from './access-roads.js';
import {APPROACH_LIFT, approachGeometry} from './district-approach.js';
import {createCampusCirculation, sampleCirculationCurve} from './circulation.js';
import {mergeGeometries} from './vendor/BufferGeometryUtils.js';
import {districtPlan, slotFrame, slotLots, openLotCount, spineEnd} from './district-layout.js';
import {createLandmarks, landmarkClearings} from './district-landmarks.js';

/** Landscape of the land, keyed by `landscape` on the topology slot. */
const LAMP_HEAD = new T.BoxGeometry(0.34, 0.12, 0.5);
const LANDSCAPES = {
  grassland: {label: 'Đồng cỏ', ground: 0x9ccb6b, verge: 0x7fb659, lot: 0xe4dcc4, accent: 0x2f8f4e, walls: [0xf4efe2, 0xe6edd8, 0xfbf6ea], tree: 'round', canopy: [0x4f9c46, 0x6bb04f]},
  'flower-hills': {label: 'Đồi hoa', ground: 0xc9dd9c, verge: 0xb4d28a, lot: 0xf3e3da, accent: 0xd9488f, walls: [0xfff1f4, 0xfdf3d7, 0xeaf3ff], tree: 'round', canopy: [0xf3a6c4, 0xf7c1d6, 0xe98bb2]},
  'snow-mountain': {label: 'Núi tuyết', ground: 0xeef4f9, verge: 0xdbe7f0, lot: 0xc9d6e2, accent: 0x2f6fb5, walls: [0xf7fafc, 0xdfeaf3, 0xcfdcea], tree: 'snowpine', canopy: [0x2f5d4a, 0x3b6b58]},
  'film-set': {label: 'Phố phim trường', ground: 0xb9b2a6, verge: 0xa39c90, lot: 0xd8d2c6, accent: 0xc0392b, walls: [0xf2e6d0, 0xe9d3b4, 0xd9dde2], tree: 'palm', canopy: [0x3f8a4c]},
  'pine-forest': {label: 'Rừng thông', ground: 0x5f8f57, verge: 0x4c7a48, lot: 0xd6ceb6, accent: 0x7a4b2a, walls: [0xefe6d2, 0xd9c7a6, 0xe7ead9], tree: 'pine', canopy: [0x2e6140, 0x3a7049, 0x285538]},
  'red-canyon': {label: 'Hẻm núi đá đỏ', ground: 0xdfa46e, verge: 0xcf8e58, lot: 0xf0d6b4, accent: 0xb5482a, walls: [0xf6e2c6, 0xeccba2, 0xf9efdd], tree: 'cactus', canopy: [0x5f9150]},
  'tropical-beach': {label: 'Bãi biển', ground: 0xf0deb0, verge: 0xe6cf98, lot: 0xfaf0d8, accent: 0x1596a8, walls: [0xffffff, 0xfdeccf, 0xdff3f4], tree: 'palm', canopy: [0x3fa05a, 0x4fb267]},
  meadow: {label: 'Đồng cỏ', ground: 0xa9cf7a, verge: 0x8cbc62, lot: 0xe4dcc4, accent: 0x5b6b7a, walls: [0xf4efe2, 0xe9e9e2], tree: 'round', canopy: [0x58a04c]}
};
const DISTRICT_FORM = {
  grassland: {end: 'round', groves: [[0.16, 19, 3], [0.52, -21, 4], [0.86, 21, 3]]},
  'flower-hills': {end: 'round', groves: [[0.18, 21, 4], [0.65, 21, 5], [0.88, -21, 4]]},
  'snow-mountain': {walk: 0xb6c6cc, end: 'court', groves: [[0.24, 20, 6], [0.68, -20, 6], [0.89, 21, 7]]},
  'film-set': {walk: 0xbeb6a8, end: 'court', groves: [[0.09, 20, 2], [0.39, 20, 3], [0.92, 21, 3]]},
  'pine-forest': {walk: 0xb78c5f, groves: [[0.13, 20, 9], [0.41, 20, 13], [0.61, 20, 9], [0.84, 20, 12]]},
  'red-canyon': {walk: 0xc8916a, surface: 0x99745c, end: 'court', unmarked: true, groves: [[0.22, -21, 4], [0.69, 21, 6], [0.87, -18, 3]]},
  'tropical-beach': {end: 'round', promenade: -1, groves: [[0.18, -21, 3], [0.37, 20, 4], [0.75, -21, 5]]}
};

const HEX = n => '#' + n.toString(16).padStart(6, '0');

/** Small deterministic generator, so a district looks the same on every load. */
function seeded(text) {
  let s = 2166136261;
  for (const ch of String(text)) s = Math.imul(s ^ ch.charCodeAt(0), 16777619);
  return () => {
    s = Math.imul(s ^ (s >>> 15), 2246822507) ^ Math.imul(s ^ (s >>> 13), 3266489909);
    return ((s ^= s >>> 16) >>> 0) / 4294967296;
  };
}

const projectNumber = id => {
  const m = String(id).match(/(\d+)\s*$/);
  return m ? parseInt(m[1], 10) : null;
};

export function createClientDistricts({scene, terrain, L, dataConnector, buildingObjects, clickable, circulation = createCampusCirculation({paths: []}, L)}) {
  const plan = districtPlan(L);
  const root = new T.Group();
  root.name = 'client-districts';
  scene.add(root);
  // onChange is called after project buildings were added or removed.
  const api = {root, districts: [], buildings: [], onChange: null, refresh: () => {}, clearLand: () => {}, dispose: () => scene.remove(root)};
  if (!plan) return api;
  const tpl = plan.template;

  const mats = new Map();
  const mat = (color, opts = {}) => {
    const key = color + JSON.stringify(opts);
    if (!mats.has(key)) mats.set(key, new T.MeshStandardMaterial({color, roughness: 0.9, ...opts}));
    return mats.get(key);
  };
  const M = {
    asphalt: mat(terrain.materials?.[1]?.color?.getHex?.() ?? 0x383f44, {roughness: 0.86}),
    walk: mat(terrain.materials?.[2]?.color?.getHex?.() ?? 0xdca658),
    plaza: mat(0xe9c9a0),
    curb: mat(0xb9bec4),
    line: mat(0xf8fafc, {roughness: 0.7}),
    glass: mat(0x2c4a66, {roughness: 0.25, metalness: 0.35}),
    roof: Object.assign(mat(0x5d646c), {userData: {cutawayShadowSide: T.FrontSide}}),
    terraceRoof: Object.assign(mat(0x5d646c).clone(), {userData: {cutawayShadowSide: T.BackSide}}),
    trunk: mat(0x7a5a3c),
    rock: mat(0x8d949b, {flatShading: true}),
    pole: mat(0x39424e, {roughness: 0.5, metalness: 0.5}),
    glow: new T.MeshBasicMaterial({color: 0xfff0a6}),
    // Street lamp heads: one instance per lamp, so day-night.js can put a pool of light under each at night.
    lampHead: Object.assign(new T.MeshStandardMaterial({color: 0xfff6dc, emissive: 0xfff0a6, emissiveIntensity: 0.9, roughness: 0.6}), {userData: {nightLamp: true}}),
    snow: mat(0xffffff, {flatShading: true}),
    water: mat(0x4fb7d6, {roughness: 0.12, metalness: 0.2, transparent: true, opacity: 0.9})
  };

  // ---- geometry helpers: collect by material, merge once per district ----
  function batch(grade=null) {
    const byMat = new Map();
    const add = (material, geo, pane) => {
      if(grade) {
        const p=geo.attributes.position;
        for(let i=0;i<p.count;i++)p.setY(i,p.getY(i)+grade(p.getX(i),p.getZ(i)));
        geo.computeVertexNormals();
      }
      if (!byMat.has(material)) byMat.set(material, {geos: [], panes: [], count: 0});
      const bucket = byMat.get(material), geometry = geo.index ? geo.toNonIndexed() : geo;
      const count = geometry.attributes.position.count;
      if (pane) bucket.panes.push({...pane, start: bucket.count, count});
      bucket.geos.push(geometry);
      bucket.count += count;
    };
    const box = (material, w, h, d, x, y, z, ry = 0) => {
      const g = new T.BoxGeometry(w, h, d);
      if (ry) g.rotateY(ry);
      g.translate(x, y + h / 2, z);
      const alongX = w >= d;
      const pane = material === M.glass ? {
        axis: alongX ? [Math.cos(ry), 0, -Math.sin(ry)] : [Math.sin(ry), 0, Math.cos(ry)],
        rows: 1, cols: Math.max(1, Math.round(Math.max(w, d) / 0.9))
      } : undefined;
      add(material, g, pane);
    };
    const flat = (material, shape, y) => {
      const g = new T.ShapeGeometry(shape, 10);
      g.rotateX(-Math.PI / 2);
      g.translate(0, y, 0);
      add(material, g);
    };
    const disc = (material, r, x, y, z, seg = 28) => {
      const g = new T.CircleGeometry(r, seg);
      g.rotateX(-Math.PI / 2);
      g.translate(x, y, z);
      add(material, g);
    };
    const solid = (material, g, x, y, z) => {
      g.translate(x, y, z);
      add(material, g);
    };
    const build = (parent, {shadow = true, studioPassThrough = false} = {}) => {
      for (const [material, {geos, panes}] of byMat) {
        for (const g of geos) for (const name of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(name)) g.deleteAttribute(name);
        const mesh = new T.Mesh(mergeGeometries(geos, false), material);
        mesh.castShadow = shadow;
        mesh.receiveShadow = true;
        if (panes.length) mesh.userData.windowPanes = panes;
        if (studioPassThrough) mesh.userData.studioPassThrough = true;
        parent.add(mesh);
        geos.forEach(g => g.dispose());
      }
      byMat.clear();
    };
    return {add, box, flat, disc, solid, build};
  }

  /**
   * A batch for one district, placed along its road: x is s, the distance along the road from the gate, and z is o,
   * the offset to its side, so a piece keeps its place and turns with the road on a bend. `strip` lays a band along
   * the road from s0 to s1; `raw` is the same batch in the district's plain (u, v).
   */
  function along(road) {
    const raw = batch(road.grade);
    const box = (material, w, h, d, s, y, o, ry = 0) => {
      if (!road.clear(s, o)) return;
      const [u, v] = road.map(s, o);
      raw.box(material, w, h, d, u, y, v, ry + road.heading(s));
    };
    const solid = (material, g, s, y, o) => {
      if (!road.clear(s, o)) return;
      const [u, v] = road.map(s, o), turn = road.heading(s);
      if (turn) g.rotateY(turn);
      raw.solid(material, g, u, y, v);
    };
    const disc = (material, r, s, y, o, seg) => { const [u, v] = road.map(s, o); raw.disc(material, r, u, y, v, seg); };
    const strip = (material, s0, s1, o, width, y, h) => {
      if (s1 <= s0) return;
      if (!road.curved) return raw.box(material, s1 - s0, h, width, (s0 + s1) / 2, y, o);
      const n = Math.ceil(s1 - s0), pos = [], nor = [], top = y + h;
      const tri = (a, b, c) => {
        const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
        const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, l = Math.hypot(nx, ny, nz) || 1;
        pos.push(...a, ...b, ...c);
        for (let i = 0; i < 3; i++) nor.push(nx / l, ny / l, nz / l);
      };
      const cut = i => {
        const at = s0 + (s1 - s0) * i / n, [lu, lv] = road.map(at, o - width / 2), [ru, rv] = road.map(at, o + width / 2);
        return {lb: [lu, y, lv], lt: [lu, top, lv], rb: [ru, y, rv], rt: [ru, top, rv]};
      };
      let a = cut(0);
      tri(a.lb, a.rb, a.lt); tri(a.rb, a.rt, a.lt);
      for (let i = 1; i <= n; i++) {
        const b = cut(i);
        tri(a.lt, a.rt, b.lt); tri(a.rt, b.rt, b.lt);
        tri(a.lb, a.lt, b.lb); tri(a.lt, b.lt, b.lb);
        tri(a.rb, b.rb, a.rt); tri(a.rt, b.rb, b.rt);
        a = b;
      }
      tri(a.lb, a.lt, a.rb); tri(a.rb, a.lt, a.rt);
      const g = new T.BufferGeometry();
      g.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
      g.setAttribute('normal', new T.Float32BufferAttribute(nor, 3));
      g.setAttribute('uv', new T.Float32BufferAttribute(new Float32Array(pos.length / 3 * 2), 2));
      raw.add(material, g);
    };
    return {raw, box, solid, disc, strip, flat: raw.flat, build: raw.build};
  }

  const roundedRect = (u0, v0, u1, v1, r) => {
    const s = new T.Shape();
    // Shape y becomes -z once laid flat, so v is negated here.
    const y0 = -v1, y1 = -v0;
    s.moveTo(u0 + r, y0);
    s.lineTo(u1 - r, y0);
    s.quadraticCurveTo(u1, y0, u1, y0 + r);
    s.lineTo(u1, y1 - r);
    s.quadraticCurveTo(u1, y1, u1 - r, y1);
    s.lineTo(u0 + r, y1);
    s.quadraticCurveTo(u0, y1, u0, y1 - r);
    s.lineTo(u0, y0 + r);
    s.quadraticCurveTo(u0, y0, u0 + r, y0);
    return s;
  };

  const textures = new Map();
  function signTexture(key, w, h, draw) {
    if (!textures.has(key)) {
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      draw(c.getContext('2d'), w, h);
      const t = new T.CanvasTexture(c);
      t.colorSpace = T.SRGBColorSpace;
      t.anisotropy = 4;
      textures.set(key, t);
    }
    return textures.get(key);
  }
  function fitText(ctx, text, maxW, size, weight = 800) {
    do ctx.font = `${weight} ${size}px "Be Vietnam Pro", "Segoe UI", Arial, sans-serif`;
    while (ctx.measureText(text).width > maxW && (size -= 2) > 10);
  }
  function board(key, w, h, pxPerM, draw) {
    const tex = signTexture(key, Math.round(w * pxPerM), Math.round(h * pxPerM), draw);
    return new T.Mesh(new T.PlaneGeometry(w, h), new T.MeshBasicMaterial({map: tex, toneMapped: false}));
  }

  /** Height a road runs at: the ground, or the deck of a bridge where one carries it over water. */
  const roadHeight = (x, z) => Math.max(terrain.height(x, z), terrain.world?.deck?.(x, z) ?? -Infinity);
  const approachMaterials = [M.asphalt, M.curb, mat(0xc3bdb0), mat(0xffffff, {vertexColors: true, transparent: true, depthWrite: false})];
  function approach(curve, width, shoulder, verge) {
    const {geometry, syncHeight, at} = approachGeometry(curve, {width, sidewalk: tpl.sidewalkWidth, surface: roadHeight, shoulder, verge});
    const mesh = new T.Mesh(geometry, approachMaterials);
    mesh.name = 'district-approach-surface';
    mesh.receiveShadow = true;
    mesh.userData.studioPassThrough = true;
    mesh.userData.syncRoadHeight = syncHeight;
    mesh.userData.approachAt = at;
    return mesh;
  }

  /** A ribbon laid on the natural ground along world points, for roads outside the level pads. */
  function drapedRibbon(points, width, material, lift = 0.07, closed = false) {
    const curve = districtRoadCurve(points, closed);
    const n = Math.max(2, Math.ceil(curve.getLength() / 0.4)), across = Math.max(2, Math.ceil(width / 0.4)), pos = [], idx = [];
    for (let i = 0; i <= n; i++) {
      const u = closed && i === n ? 0 : i / n;
      const p = curve.getPointAt(u), t = curve.getTangentAt(u), nx = -t.z, nz = t.x;
      for (let j = 0; j <= across; j++) {
        const o = (j / across - 0.5) * width, x = p.x + nx * o, z = p.z + nz * o;
        pos.push(x, roadHeight(x, z) + lift, z);
      }
    }
    for (let i = 0; i < n; i++) for (let j = 0; j < across; j++) {
      const a = i * (across + 1) + j, b = a + 1, c = a + across + 1, d = c + 1;
      idx.push(a, b, c, b, d, c);
    }
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    const mesh = new T.Mesh(g, material);
    mesh.receiveShadow = true;
    mesh.userData.syncRoadHeight = () => {
      const p = g.attributes.position;
      for (let i = 0; i < p.count; i++) p.setY(i, roadHeight(p.getX(i), p.getZ(i)) + lift);
      p.needsUpdate = true;
      g.computeVertexNormals();
      g.computeBoundingSphere();
    };
    return mesh;
  }

  // ---- trees, instanced per district ----
  const treeParts = {};
  function treeGeometry(kind) {
    if (treeParts[kind]) return treeParts[kind];
    const cyl = (r0, r1, h, y, seg = 6) => new T.CylinderGeometry(r0, r1, h, seg).translate(0, y + h / 2, 0);
    const cone = (r, h, y, seg = 7) => new T.ConeGeometry(r, h, seg).translate(0, y + h / 2, 0);
    let parts;
    if (kind === 'pine' || kind === 'snowpine') {
      parts = [
        {m: 'trunk', g: cyl(0.16, 0.22, 1.2, 0)},
        {m: 'canopy', g: mergeGeometries([cone(1.35, 2.2, 0.9), cone(1.0, 1.9, 2.2), cone(0.62, 1.5, 3.4)].map(g => g.toNonIndexed()))}
      ];
      if (kind === 'snowpine') parts.push({m: 'snow', g: mergeGeometries([cone(0.66, 0.75, 4.15), cone(1.02, 0.35, 3.75), cone(1.37, 0.3, 2.8)].map(g => g.toNonIndexed()))});
    } else if (kind === 'palm') {
      const leaves = [];
      for (let i = 0; i < 7; i++) {
        const leaf = new T.ConeGeometry(0.34, 2.3, 4).rotateZ(-Math.PI / 2 - 0.42).translate(1.05, 4.15, 0).rotateY(i * Math.PI * 2 / 7);
        leaves.push(leaf.toNonIndexed());
      }
      parts = [{m: 'trunk', g: cyl(0.13, 0.2, 4.3, 0)}, {m: 'canopy', g: mergeGeometries(leaves)}];
    } else if (kind === 'cactus') {
      const body = [new T.CapsuleGeometry(0.34, 1.9, 3, 8).translate(0, 1.3, 0), new T.CapsuleGeometry(0.2, 0.7, 3, 8).translate(0.62, 1.75, 0), new T.CapsuleGeometry(0.18, 0.5, 3, 8).rotateZ(Math.PI / 2).translate(0.38, 1.3, 0), new T.CapsuleGeometry(0.2, 0.6, 3, 8).translate(-0.6, 1.35, 0), new T.CapsuleGeometry(0.18, 0.45, 3, 8).rotateZ(Math.PI / 2).translate(-0.36, 1.0, 0)];
      parts = [{m: 'canopy', g: mergeGeometries(body.map(g => g.toNonIndexed()))}];
    } else {
      parts = [
        {m: 'trunk', g: cyl(0.17, 0.24, 1.7, 0)},
        {m: 'canopy', g: mergeGeometries([new T.IcosahedronGeometry(1.45, 1).translate(0, 2.9, 0), new T.IcosahedronGeometry(1.0, 1).translate(0.75, 2.3, 0.3), new T.IcosahedronGeometry(0.95, 1).translate(-0.65, 2.45, -0.35)])}
      ];
    }
    return (treeParts[kind] = parts);
  }
  function plantTrees(parent, kind, colors, spots) {
    if (!spots.length) return;
    const dummy = new T.Object3D(), tint = new T.Color();
    for (const part of treeGeometry(kind)) {
      const material = part.m === 'trunk' ? M.trunk : part.m === 'snow' ? M.snow : mat(0xffffff, {flatShading: true});
      const mesh = new T.InstancedMesh(part.g, material, spots.length);
      spots.forEach((s, i) => {
        dummy.position.set(s.u, parent.userData.groundLift?.(s.u,s.v)||0, s.v);
        dummy.rotation.y = s.r * Math.PI * 2;
        dummy.scale.setScalar(s.s);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
        if (part.m === 'canopy') mesh.setColorAt(i, tint.setHex(colors[Math.floor(s.r * 97) % colors.length]));
      });
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      parent.add(mesh);
    }
  }

  // Ground under a point of the world: the campus ground, and the far land past its edge.
  const fine = new T.Box3().setFromBufferAttribute(new T.BufferAttribute(terrain.basePosArray, 3));
  const ground = (x, z) => x >= fine.min.x && x <= fine.max.x && z >= fine.min.z && z <= fine.max.z ? terrain.height(x, z) : terrain.designHeight(x, z);
  const landmarks = createLandmarks({batch, mat, M, signTexture, plantTrees, ground, circulation, lampHead: LAMP_HEAD});

  // ---- landscape dressing; every function works in the slot's own (u, v) ----
  const DRESS = {
    grassland(b, ctx) {
      const {rand, depth} = ctx;
      for (const [at, offset] of [[0.21, 19.3], [0.47, -21.4], [0.62, 20.3], [0.86, -21.2]]) for (let i = 0; i < 35; i++) {
        const u = at * depth + (rand() - 0.5) * 16, v = offset + (rand() - 0.5) * 3;
        b.solid(mat(rand() < 0.6 ? 0xf7d94c : 0xffffff), new T.IcosahedronGeometry(0.16, 0), u, 0.2, v);
      }
      // A windmill at the far end marks the district from the campus.
      const u = depth - 9, v = 20;
      if (!ctx.clear(u, v, 3.8)) return;
      b.solid(mat(0xf3efe6), new T.CylinderGeometry(0.9, 1.6, 9, 8), u, 4.5, v);
      b.solid(mat(0xb5482a), new T.ConeGeometry(1.25, 1.6, 8), u, 9.8, v);
      for (let i = 0; i < 4; i++) b.solid(mat(0xfaf7f0), new T.BoxGeometry(0.16, 5.2, 1.0).translate(0, 2.9, 0).rotateX(i * Math.PI / 2 + 0.4), u - 1.15, 8.6, v);
    },
    'flower-hills'(b, ctx) {
      const {rand, depth} = ctx, petals = [0xec82b6, 0xf7ce69, 0x966cca];
      for (const [start, end, side] of [[13, 28, 1], [43, 59, 1], [65, 81, -1], [85, 97, 1]]) {
        for (let row = 0; row < petals.length; row++) {
          const o = side * (19 + row * 1.65), h = 0.22 + row * 0.18, finish = Math.min(depth - 4, end - row * 1.2);
          b.strip(mat(0x7b8950), start + row, finish, o, 1.5, 0, h);
          for (let s = start + row + 0.4; s < finish - 0.3; s += 0.65) b.solid(mat(petals[row]), new T.IcosahedronGeometry(0.2, 0), s, h + 0.1, o + (rand() - 0.5) * 0.85);
        }
      }
    },
    'snow-mountain'(b, ctx) {
      const {rand, depth, roadEnd} = ctx;
      for (let i = 0; i < 16; i++) {
        const r = 0.7 + rand() * 1.1;
        b.solid(M.snow, new T.SphereGeometry(r, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.5, 1), 4 + rand() * (depth - 8), 0, (rand() < 0.5 ? -1 : 1) * (20 + rand() * 3));
      }
      const u = roadEnd + 13;
      if (roadEnd + 20 < depth && ctx.clear(u, -1, 6.2)) {
        const rings = [
          [0, 0.15, 0x6aa1bb], [3.7, 0.15, 0x83b4c9], [4.7, 0.16, 0xb9d9e3],
          [5.25, 0.21, 0xd4e7ed], [5.62, 0.25, 0xecf5f8], [6, 0.02, 0xf5f7fa]
        ];
        const positions = [], indices = [], segments = 42;
        for (const [r, y] of rings) for (let i = 0; i < segments; i++) {
          const a = i * Math.PI * 2 / segments;
          const k = r * (1 + 0.055 * Math.cos(3 * a) + 0.025 * Math.sin(5 * a));
          positions.push(k * Math.cos(a), y, 0.82 * k * Math.sin(a));
        }
        for (let j = 0; j < rings.length - 1; j++) {
          indices.length = 0;
          for (let i = 0; i < segments; i++) {
            const a = j * segments + i, n = j * segments + (i + 1) % segments, c = a + segments, d = n + segments;
            indices.push(a, n, c, n, d, c);
          }
          const g = new T.BufferGeometry();
          g.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
          g.setAttribute('uv', new T.Float32BufferAttribute(new Float32Array(positions.length / 3 * 2), 2));
          g.setIndex(indices);
          g.computeVertexNormals();
          b.solid(mat(rings[j][2], {roughness: j < 2 ? 0.27 : 0.84}), g, u, 0, -1);
        }
      }
    },
    'film-set'(b, ctx) {
      const {depth, accent} = ctx;
      // Red carpet beside the road, clear of the plaza palm and the spotlight poles.
      b.box(accent, 9.5, 0.03, 2, 6.2, 0.14, -6.4);
      for (const [u, v] of [[3, -10.5], [3, 10.5], [10.5, -10.5], [10.5, 10.5]]) if (ctx.clear(u, v, 0.8)) {
        b.box(M.pole, 0.28, 6.5, 0.28, u, 0, v);
        b.box(M.pole, 1.5, 0.22, 0.22, u, 6.4, v);
        b.box(M.glow, 0.5, 0.42, 0.34, u - 0.45, 5.95, v);
        b.box(M.glow, 0.5, 0.42, 0.34, u + 0.45, 5.95, v);
      }
      // Studio water tower over the land kept for later.
      const u = depth - 9, v = 21;
      if (ctx.clear(u, v, 2.7)) {
        for (const [du, dv] of [[-1.3, -1.3], [1.3, -1.3], [-1.3, 1.3], [1.3, 1.3]]) b.box(M.pole, 0.24, 8, 0.24, u + du, 0, v + dv);
        b.solid(mat(0xe8e2d4), new T.CylinderGeometry(2.3, 2.3, 3.6, 14), u, 9.8, v);
        b.solid(accent, new T.ConeGeometry(2.6, 1.5, 14), u, 12.35, v);
      }
      // Clapperboard billboard on the other side.
      if (ctx.clear(u, -21, 2.7)) {
        b.box(M.pole, 0.3, 4, 0.3, u, 0, -21);
        b.box(mat(0x20242a), 0.3, 3.4, 5, u, 4, -21);
        for (let i = 0; i < 5; i++) b.box(M.line, 0.34, 0.7, 0.5, u, 6.7, -23 + i);
      }
    },
    'pine-forest'(b, ctx) {
      const {rand, depth} = ctx;
      for (let i = 0; i < 22; i++) {
        const r = 0.5 + rand() * 0.9;
        b.solid(M.rock, new T.DodecahedronGeometry(r, 0).scale(1, 0.7, 1), 4 + rand() * (depth - 8), r * 0.3, (rand() < 0.5 ? -1 : 1) * (19.8 + rand() * 3.4));
      }
      for (const v of [-20.6, 20.6]) for (let i = 0; i < 3; i++) for (let j = 0; j < 3 - i; j++) {
        b.solid(M.trunk, new T.CylinderGeometry(0.26, 0.26, 3.4, 8).rotateZ(Math.PI / 2), 8, 0.28 + i * 0.46, v + (j - (2 - i) / 2) * 0.56);
      }
    },
    'red-canyon'(b, ctx) {
      const {rand, depth} = ctx;
      const stone = mat(0xb86a45, {flatShading: true});
      for (let i = 0; i < 26; i++) {
        const r = 0.5 + rand() * 1.1;
        b.solid(stone, new T.DodecahedronGeometry(r, 0).scale(1, 0.75, 1), 4 + rand() * (depth - 8), r * 0.3, (rand() < 0.5 ? -1 : 1) * (19.8 + rand() * 3.4));
      }
    },
    'tropical-beach'(b, ctx) {
      const {rand, depth} = ctx, stripes = [0xf2545b, 0xffffff, 0xf7b32b, 0x2bb3c0];
      for (let i = 0; i < 6; i++) {
        const u = 3.2 + (i % 3) * 3.2, v = (i < 3 ? -1 : 1) * 9.6;
        if (!ctx.clear(u, v, 1.35)) continue;
        b.box(M.pole, 0.1, 2.3, 0.1, u, 0, v);
        b.solid(mat(stripes[i % stripes.length]), new T.ConeGeometry(1.35, 0.6, 10), u, 2.5, v);
      }
      for (let i = 0; i < 14; i++) {
        const r = 0.3 + rand() * 0.5;
        b.solid(mat(0xd9c69a, {flatShading: true}), new T.DodecahedronGeometry(r, 0).scale(1, 0.6, 1), 4 + rand() * (depth - 8), r * 0.2, (rand() < 0.5 ? -1 : 1) * (20 + rand() * 3));
      }
    }
  };

  // ---- one district ----
  function buildDistrict(slot, client, used, defer) {
    const frame = slotFrame(slot, tpl), land = LANDSCAPES[slot.landscape] || LANDSCAPES.meadow;
    const group = new T.Group();
    group.name = slot.id;
    group.position.set(slot.gateXZ[0], frame.y, slot.gateXZ[1]);
    group.rotation.y = frame.rotY;
    group.userData.groundLift=frame.localHeight;
    const {depth, road} = frame, b = along(road), flatB = along(road);
    const open = openLotCount(slot, tpl, used), roadEnd = spineEnd(slot, tpl, slot.road?.tierRise?slot.lots:open);
    const rw = tpl.roadWidth / 2, sw = tpl.sidewalkWidth, loop = tpl.walkLoopOffset, lots = slotLots(slot, tpl);
    const form = DISTRICT_FORM[slot.landscape], surface = form?.surface ? mat(form.surface) : M.asphalt;
    const walk = form?.walk ? mat(form.walk) : M.walk, boardwalk = mat(0xbd966f);
    const walkWidth = side => side === form?.promenade ? 3.5 : sw;
    const sides = road.lotSide ? [road.lotSide] : [-1, 1];
    const [lotW, lotD] = tpl.lotSize, accent = mat(land.accent), rand = seeded(slot.id);
    const zone = circulation.zone(slot.id);
    const free = (u, v, r) => circulation.clear(...frame.toWorld(u, v), r);
    const path = (points, width) => zone.path(points.map(p => frame.toWorld(...p)), width);
    const disk = (u, v, r) => zone.disk(...frame.toWorld(u, v), r);
    const box = (s, o, w, d) => zone.box(...frame.toWorld(...road.map(s, o)), w, d, frame.rotY + road.heading(s));
    const strip = (from, to, o, width) => {
      if (to <= from) return;
      const n = Math.ceil(to - from);
      path(Array.from({length: n + 1}, (_, i) => road.map(from + (to - from) * i / n, o)), width);
    };
    const footprint = (s, o, r) => road.clear(s, o) && free(...road.map(s, o), r);
    for (const mark of slot.landmarks || []) if (mark.path?.length > 1 && mark.kind !== 'hill-sign') zone.path(mark.path, 2.3);

    const rows = [...new Set(lots.slice(0, open).map(lot => lot.s))];
    const gaps = rows.flatMap((s, i) => i && s - rows[i - 1] >= 15 ? [(s + rows[i - 1]) / 2] : []);
    const link = (material, s, from, to, width = 1.8, y = 0.14) => {
      if (!road.clear(s, (from + to) / 2) || to === from) return;
      flatB.box(material, width, 0.05, Math.abs(to - from), s, y, (from + to) / 2);
      box(s, (from + to) / 2, width, Math.abs(to - from));
    };
    const spokes = [], service = slot.landscape === 'film-set' ? (rows[0]+rows[1])/2 : null;
    const backlot = service != null && !road.grade;
    const parkAccess = road.joins && rows.length > 2 ? (rows[1] + rows[2]) / 2 : null;
    if (!form) {
      const ring = roundedRect(5 - 0.8, -loop - 0.8, depth - 3 + 0.8, loop + 0.8, 5);
      ring.holes.push(roundedRect(5 + 0.8, -loop + 0.8, depth - 3 - 0.8, loop - 0.8, 4.2));
      flatB.flat(walk, ring, 0.07);
      path(roundedRect(5, -loop, depth - 3, loop, 4.6).getPoints().map(p => [p.x, -p.y]), 1.6);
      for (let s = tpl.firstLotAt; s <= depth - 6; s += 2 * tpl.lotPitch) {
        spokes.push(s);
        for (const side of sides) link(walk, s, side * (rw + sw), side * loop, 1.3);
      }
    } else if (slot.landscape === 'film-set') {
      if (backlot) {
        const alley = -20, width = 4.4, alleyEdge = alley - width / 2, serviceRoad = along(road);
        serviceRoad.strip(surface, 8 + width / 2, service - width / 2, alley, width, 0.071, 0.05);
        strip(8 + width / 2, service - width / 2, alley, width);
        for (const s of [8, service]) {
          serviceRoad.box(surface, width, 0.05, -rw - alleyEdge, s, 0.071, (alleyEdge - rw) / 2);
          if (road.clear(s, (alleyEdge - rw) / 2)) box(s, (alleyEdge - rw) / 2, width, -rw - alleyEdge);
        }
        serviceRoad.build(group, {shadow: false, studioPassThrough: true});
        flatB.box(walk, 8.4, 0.05, 12, service, 0.14, 11);
        box(service, 11, 8.4, 12);
      } else {
        // The old flat backlot loop folds inside the new bend and cuts across
        // terrace risers. Hillside lots use the main street and this short spur.
        link(walk, service, rw + sw, 11, 2.4);
      }
      spokes.push(service);
    } else if (slot.landscape === 'flower-hills') {
      const garden = -18.2, end = gaps[0];
      if (end != null) {
        flatB.strip(walk, 9, end, garden, 1.8, 0.12, 0.025);
        strip(9, end, garden, 1.8);
        link(walk, 9, -10.8, garden);
        link(walk, end, -rw - sw, garden);
        spokes.push(end);
      }
    } else if (slot.landscape === 'grassland' && gaps.length) {
      const s = gaps[0];
      link(walk, s, rw + sw, 18.8);
      flatB.disc(M.plaza, 2.6, s, 0.15, 18.8);
      disk(...road.map(s, 18.8), 2.6);
      spokes.push(s);
    } else if (slot.landscape === 'red-canyon' && gaps.length) {
      const s = gaps[0];
      link(walk, s, rw + sw, 18.4);
      flatB.box(walk, 5.8, 0.05, 3.8, s, 0.07, 19);
      box(s, 19, 5.8, 3.8);
      spokes.push(s);
    } else if (slot.landscape === 'snow-mountain' && gaps.length) {
      spokes.push(gaps[0]);
    } else if (form.promenade && gaps.length) {
      spokes.push(gaps[0]);
    }
    if (parkAccess != null) spokes.push(parkAccess);

    // Gate plaza, road with centre line, turnaround, sidewalks, crossings.
    flatB.flat(M.plaza, roundedRect(tpl.gatePlaza[0], -12, tpl.gatePlaza[1], 12, 1.2), 0.09);
    b.strip(surface, -1.5, roadEnd, 0, tpl.roadWidth, 0, 0.12);
    strip(-1.5, roadEnd, 0, tpl.roadWidth);
    for (const side of [-1, 1]) strip(tpl.gatePlaza[0], tpl.gatePlaza[1], side * (rw + sw / 2), sw);
    if (!road.joins) {
      if (form?.end === 'court' && !slot.road?.tierRise) {
        flatB.box(surface, 4, 0.025, 10.4, roadEnd, 0.103, 0);
        box(roadEnd, 0, 4, 10.4);
      } else {
        flatB.disc(surface, tpl.turnaroundRadius, roadEnd, 0.125, 0);
        disk(...road.map(roadEnd, 0), tpl.turnaroundRadius);
        b.solid(mat(land.verge), new T.CylinderGeometry(1.8, 1.8, 0.3, 18), roadEnd, 0.2, 0);
      }
    }
    if (!form?.unmarked) for (let u = 1.5; u < roadEnd - tpl.turnaroundRadius - 1; u += 3.2) {
      if (!spokes.some(c => Math.abs(u + 0.8 - c) < 2.2)) flatB.box(M.line, 1.6, 0.01, 0.16, u + 0.8, 0.125, 0);
    }
    for (const side of [-1, 1]) {
      const outside = sides.includes(side), width = walkWidth(side);
      const end = roadEnd - (road.joins && !outside ? tpl.roadWidth : 3);
      const cut = side < 0 && backlot ? [service - 2.2, service + 2.2] : !outside && parkAccess != null ? [parkAccess - 1.2, parkAccess + 1.2] : null;
      const bands = start => cut ? [[start, cut[0]], [cut[1], end]] : [[start, end]];
      if (outside) for (const [from, to] of bands(tpl.gatePlaza[1])) {
        b.strip(side === form?.promenade ? boardwalk : walk, from, to, side * (rw + width / 2), width, 0, 0.2);
        strip(from, to, side * (rw + width / 2), width);
      }
      const curbStart = road.joins && !outside ? tpl.gatePlaza[1] + tpl.roadWidth : side < 0 && backlot ? 10.2 : 0;
      for (const [from, to] of bands(curbStart)) b.strip(M.curb, from, to, side * (rw + 0.09), 0.18, 0, 0.22);
    }
    for (const u of spokes.filter(u => u < roadEnd - tpl.turnaroundRadius)) for (let i = -2; i <= 2; i++) flatB.box(M.line, 2.2, 0.012, 0.55, u, 0.125, i * 1.1);
    for (let i = -2; i <= 2; i++) flatB.box(M.line, 2.2, 0.012, 0.55, -1.6, 0.125, i * 1.1);

    for (const lot of lots.slice(0, open)) {
      const curb = rw + walkWidth(lot.side);
      link(walk, lot.s, lot.side * curb, lot.side * (lot.setback + 0.1), 1.4, 0.12);
    }
    const park = road.joins ? landmarks.park(road, b, flatB, {accent, rand, path, disk, free, defer, entry: parkAccess == null ? null : road.map(parkAccess, -rw)}) : null;
    const built = {group, open, roadEnd, marks: null};
    defer(() => {

      // Street lamps along the road.
      const lampHeads = [];
      for (let u = 16, k = 0; u < roadEnd - 4; u += 12, k++) {
        const s = road.lotSide || (k % 2 ? 1 : -1), v = s * (rw + walkWidth(s) + 0.38);
        if (!footprint(u, v, 0.14)) continue;
        b.box(M.pole, 0.14, 4.2, 0.14, u, 0.2, v);
        b.box(M.pole, 0.1, 0.1, 1.1, u, 4.3, v - s * 0.5);
        lampHeads.push([...road.map(u, v - s * 0.85), road.heading(u)]);
      }

      if(slot.landscape==='film-set') {
        // A real studio portal: sandstone pylons, an arched lintel, two
        // guardhouses and a name on both faces. Keep the 10 m road/walk
        // corridor unobstructed, with over 6 m of vehicle headroom.
        const stone=mat(0xd5c7ac),cap=mat(0xf1eadb),green=mat(0x244438);
        for(const side of [-1,1]) {
          b.box(stone,3.2,8.3,2.6,2,0,side*9.4);
          b.box(cap,3.6,.38,3.0,2,8.3,side*9.4);
          b.box(green,3.25,.5,2.65,2,1.0,side*9.4);
          b.box(stone,4.8,3.1,4.2,3.8,.12,side*14);
          b.box(M.glass,4.9,1.0,4.3,3.8,1.55,side*14);
          b.box(cap,5.3,.3,4.7,3.8,3.22,side*14);
        }
        const arch=new T.Shape();
        arch.moveTo(-10.7,6.2);arch.lineTo(-10.7,10.0);
        arch.lineTo(10.7,10.0);arch.lineTo(10.7,6.2);
        arch.lineTo(8.1,6.2);arch.quadraticCurveTo(0,9.5,-8.1,6.2);arch.closePath();
        b.solid(stone,new T.ExtrudeGeometry(arch,{depth:1.6,bevelEnabled:false,curveSegments:16}).rotateY(Math.PI/2).translate(-.8,0,0),2,0,0);
        b.box(cap,2.0,.3,22.0,2,10.0,0);
        for(const side of [-1,1]) {
          const sign=board('gate:film-studio-portal',18.2,1.3,76,(ctx,w,h)=>{
            ctx.fillStyle='#244438';ctx.fillRect(0,0,w,h);
            ctx.strokeStyle='#c7b58a';ctx.lineWidth=3;ctx.strokeRect(12,9,w-24,h-18);
            ctx.fillStyle='#f5eee0';ctx.textAlign='center';ctx.textBaseline='middle';
            fitText(ctx,'FILM STUDIO',w-80,56);ctx.fillText('FILM STUDIO',w/2,h/2);
          });
          sign.position.set(2+side*.83,9.1,0);sign.rotation.y=side*Math.PI/2;
          group.add(sign);
        }
      } else {
      // Other districts retain their own light gate architecture.
      const pillar = [6, 6.8, 7.6].find(v => [-1, 1].every(s => footprint(0.4, s * v, 0.92)));
      if (pillar != null) for (const s of [-1, 1]) {
        b.box(accent, 1.0, 5.6, 1.0, 0.4, 0, s * pillar);
        b.box(M.curb, 1.3, 0.5, 1.3, 0.4, 0, s * pillar);
      }
      if (pillar != null) b.box(mat(0x2a3038), 0.7, 1.7, 2 * pillar + 1, 0.4, 5.1, 0);
      const title = client ? 'QUẬN ' + client.name.toUpperCase() : 'ĐẤT DỰ TRỮ';
      if (pillar != null) for (const s of [-1, 1]) {
        const sign = board('gate:' + title + '|' + land.label, 10.6, 1.4, 64, (ctx, w, h) => {
          ctx.fillStyle = '#1d2228';
          ctx.fillRect(0, 0, w, h);
          ctx.fillStyle = HEX(land.accent);
          ctx.fillRect(0, h - 8, w, 8);
          ctx.fillStyle = '#ffffff';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          fitText(ctx, title, w - 60, 54);
          ctx.fillText(title, w / 2, h / 2 - 4);
        });
        sign.position.set(0.4 + s * 0.36, 5.95, 0);
        sign.rotation.y = s * Math.PI / 2;
        group.add(sign);
      }
      }

      // Lots: a paved pad with its number when the road reaches it, a pegged outline when it is kept for later.
      const peg = mat(0xf28c28);
      if(slot.road?.tierRise) {
        const walls=batch(),stone=mat(slot.landscape==='snow-mountain'?0x98a8b0:0xc9b99e),coping=mat(0xe9e2d2),hedge=mat(0x668e40);
        for(const lot of lots) {
          const turn=Math.atan2(-lot.tv,lot.tu),top=road.elevation(lot.s),h=2.8;
          const plinth=(w,d,depth,y,material)=>{
            const shape=roundedRect(-w/2,-d/2,w/2,d/2,1.3);
            walls.solid(material,new T.ExtrudeGeometry(shape,{depth,bevelEnabled:false,curveSegments:6}).rotateX(-Math.PI/2).rotateY(turn),lot.u,y,lot.v);
          };
          plinth(lotW+2,lotD+1.8,h,top-h,stone);
          plinth(lotW+2.15,lotD+1.95,.14,top-.1,coping);
          if(lot.n<=open) {
            const v=lot.side*(lotD/2+.5),u=lot.u-v*lot.tv,z=lot.v+v*lot.tu;
            walls.box(hedge,lotW-1,.5,.45,u,top+.1,z,turn);
          }
        }
        // Walkers climb via the continuous roadside sidewalks and lot links.
        // A distant Frenet-offset stair run folds back inside tight bends.
        walls.build(group);
        buildHillsideHomes({frame,slot,parent:group,batch,mat});
        for(const home of frame.homes()) {
          zone.box(...frame.toWorld(home.u,home.v),home.w,home.d,frame.rotY+road.heading(home.s));
          const from=home.side*(rw+sw),to=home.side*(12.3-home.d/2);
          b.strip(walk,home.s-.7,home.s+.7,(from+to)/2,Math.abs(to-from),.1,.06);
          strip(home.s-.7,home.s+.7,(from+to)/2,Math.abs(to-from));
        }
      }
      for (const lot of lots) {
        // A lot is a rectangle beside the road: `on(a, c)` is the point a metres along it and c metres across from its centre.
        const turn = Math.atan2(-lot.tv, lot.tu), on = (a, c) => [lot.u + a * lot.tu - c * lot.tv, lot.v + a * lot.tv + c * lot.tu];
        const raw = (batchOf, material, w, h, d, a, y, c) => { const [u, v] = on(a, c); batchOf.raw.box(material, w, h, d, u, y, v, turn); };
        if (lot.n <= open) {
          raw(b, mat(land.lot), lotW, 0.16, lotD, 0, 0.02, 0);
          const plate = board('lot:' + lot.n, 1.5, 0.9, 80, (ctx, w, h) => {
            ctx.fillStyle = '#20262d';
            ctx.fillRect(0, 0, w, h);
            ctx.fillStyle = '#ffffff';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.font = '800 50px "Be Vietnam Pro", Arial, sans-serif';
            ctx.fillText(String(lot.n).padStart(2, '0'), w / 2, h / 2 + 3);
          });
          plate.rotation.x = -Math.PI / 2;
          plate.rotation.z = turn + (lot.side > 0 ? Math.PI : 0);
          const [pu, pv] = on(-lotW / 2 + 1.1, -lot.side * (lotD / 2 - 0.75));
          plate.position.set(pu, .195+frame.localHeight(pu,pv), pv);
          group.add(plate);
        } else {
          for (const du of [-1, 1]) for (const dv of [-1, 1]) raw(b, peg, 0.16, 0.7, 0.16, du * lotW / 2, 0.04, dv * lotD / 2);
          for (const du of [-1, 1]) for (let i = 0; i < 4; i++) raw(flatB, M.line, 0.14, 0.012, 1.2, du * lotW / 2, 0.05, (i - 1.5) * 2.6);
          for (const dv of [-1, 1]) for (let i = 0; i < 3; i++) raw(flatB, M.line, 1.2, 0.012, 0.14, (i - 1) * 2.8, 0.05, dv * lotD / 2);
        }
      }

      const spots = [];
      const spot = (u, v, s = 1) => {
        const [pu, pv] = road.map(u, v), jitter = [(rand() - 0.5) * 0.9, (rand() - 0.5) * 0.9, rand(), s * (0.82 + rand() * 0.4)];
        const x = pu + jitter[0], z = pv + jitter[1];
        const radius = jitter[3] * (land.tree === 'palm' ? 2.4 : 1.8);
        if (!road.clear(u, v) || road.land(x, z) > 0 || !free(x, z, radius) || spots.some(t => Math.hypot(t.u - x, t.v - z) < 1.35)) return;
        if (lots.some(l => {
          const dx = x - l.u, dz = z - l.v;
          return Math.abs(dx * l.tu + dz * l.tv) < lotW / 2 + 1.1 && Math.abs(dz * l.tu - dx * l.tv) < lotD / 2 + 1.1;
        })) return;
        if (spokes.some(s => Math.abs(s - u) < 2.3) || (slot.landscape === 'flower-hills' && v < 0 && u < gaps[0] + 2)) return;
        spots.push({u: x, v: z, r: jitter[2], s: jitter[3]});
      };
      if (park) for (const [u, v] of road.inside(7.5, 4.6)) for (let i = 0; i < 5; i++) {
        const a = i * 2.4, x = u + Math.cos(a) * 2.2, z = v + Math.sin(a) * 2.2, s = 0.75 + rand() * 0.5;
        if (park.keep(x, z) && free(x, z, s * 1.8)) spots.push({u: x, v: z, r: rand(), s});
      }
      for (const [at, offset, count] of form?.groves || []) for (let i = 0, phase = rand() * Math.PI * 2; i < count; i++) {
        const a = phase + i * 2.4, r = 1.65 * Math.sqrt(i);
        spot(depth * at + Math.cos(a) * r * 1.35, offset + Math.sin(a) * r);
      }
      for (const s of [-1, 1]) spot(6.2, s * 10, 0.85);
      // No tree of the district stands on its landmark, or in front of the letters on its hill.
      const marked = (slot.landmarks || []).flatMap(m => landmarkClearings(m).map(([x, z, r]) => [...frame.toLocal(x, z), r + (m.kind === 'hill-sign' ? 6 : 2)]));
      plantTrees(group, land.tree, land.canopy, spots.filter(t => marked.every(([u, v, r]) => Math.hypot(t.u - u, t.v - v) > r)));

      DRESS[slot.landscape]?.({
        box(material, w, h, d, s, y, o) { if (footprint(s, o, Math.hypot(w, d) / 2)) b.box(material, w, h, d, s, y, o); },
        disc(material, r, s, y, o, n) { if (footprint(s, o, r)) b.disc(material, r, s, y, o, n); },
        solid(material, geometry, s, y, o) {
          geometry.computeBoundingBox();
          const {min, max} = geometry.boundingBox;
          const r = Math.hypot(Math.max(Math.abs(min.x), Math.abs(max.x)), Math.max(Math.abs(min.z), Math.abs(max.z)));
          if (footprint(s, o, r)) b.solid(material, geometry, s, y, o); else geometry.dispose();
        },
        strip(material, from, to, o, width, y, h) {
          let start = from;
          for (let s = from; s < to; s++) if (!footprint(s, o, width / 2 + 0.5)) {
            b.strip(material, start, s, o, width, y, h);
            start = s + 1;
          }
          b.strip(material, start, to, o, width, y, h);
        }
      }, {rand, depth, roadEnd, accent, clear: footprint});

      flatB.build(group, {shadow: false});
      b.build(group);
      if (lampHeads.length) {
        const heads = new T.InstancedMesh(LAMP_HEAD, M.lampHead, lampHeads.length), m = new T.Matrix4();
        lampHeads.forEach(([u, v, turn], i) => heads.setMatrixAt(i, m.makeRotationY(turn).setPosition(u, 4.26+frame.localHeight(u,v), v)));
        heads.name = 'district-lamp-heads';
        group.add(heads);
      }
      if (park?.lamps.length) {
        const heads = new T.InstancedMesh(LAMP_HEAD, M.lampHead, park.lamps.length), m = new T.Matrix4();
        park.lamps.forEach(([u, y, v], i) => heads.setMatrixAt(i, m.makeTranslation(u, y, v)));
        heads.name = 'district-lamp-heads';
        group.add(heads);
      }
      // The district's landmarks stand in the world, on the ground as it is, beside the level land of the district.
      built.marks = landmarks.build(slot, client, land, accent);
      group.userData.districtInfo = {slotId: slot.id, clientId: client?.id || null, open};
    });
    return built;
  }

  /** A slot nobody holds yet: level ground, corner pegs and a board at its future gate. */
  function buildReserve(slot) {
    const frame = slotFrame(slot, tpl), group = new T.Group(), b = batch();
    group.name = slot.id;
    group.position.set(slot.gateXZ[0], frame.y, slot.gateXZ[1]);
    group.rotation.y = frame.rotY;
    const {depth, half} = frame, peg = mat(0xf28c28);
    for (let u = 0; u <= depth; u += 10) for (const v of [-half, half]) b.box(peg, 0.22, 1.0, 0.22, u, 0, v);
    for (let v = -half + 8; v < half; v += 8) for (const u of [0, depth]) b.box(peg, 0.22, 1.0, 0.22, u, 0, v);
    for (const v of [-3.3, 3.3]) b.box(M.pole, 0.24, 4.6, 0.24, 1, 0, v);
    // A red and white barrier across the road in, on two trestles.
    const red = mat(0xd9413a), pale = mat(0xf6f1e7);
    for (let k = 0; k < 8; k++) b.box(k % 2 ? pale : red, 0.22, 0.34, 0.8, 4, 0.78, -2.8 + k * 0.8);
    for (const v of [-2.6, 2.6]) for (const u of [3.7, 4.3]) b.box(M.pole, 0.1, 0.8, 0.1, u, 0, v);
    b.build(group);
    for (const s of [-1, 1]) {
      const sign = board('reserve:' + slot.label, 7.4, 2.25, 64, (ctx, w, h) => {
        ctx.fillStyle = '#f6f1e7';
        ctx.fillRect(0, 0, w, h);
        ctx.strokeStyle = '#f28c28';
        ctx.lineWidth = 8;
        ctx.strokeRect(4, 4, w - 8, h - 8);
        ctx.fillStyle = '#20262d';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.font = '800 38px "Be Vietnam Pro", Arial, sans-serif';
        ctx.fillText('ĐẤT DỰ TRỮ · ' + slot.label, w / 2, h * 0.36);
        ctx.font = '600 24px "Be Vietnam Pro", Arial, sans-serif';
        ctx.fillText('Dành cho khách hàng mới', w / 2, h * 0.72);
      });
      sign.position.set(1 + s * 0.14, 3.45, 0);
      sign.rotation.y = s * Math.PI / 2;
      group.add(sign);
    }
    return {group, open: 0, roadEnd: 0};
  }

  // ---- project buildings ----
  function buildProjectBuilding(project, land, seed) {
    const g = new T.Group(), b = batch(), rand = seeded(seed);
    g.userData.storeyBlocks = [];
    const floors = T.MathUtils.clamp(Math.round((Number(project.budget) || 0) / 35e6), 2, 6), fh = 1.45;
    const wall = mat(land.walls[Math.floor(rand() * land.walls.length)]), accent = mat(land.accent);
    const style = Math.floor(rand() * 4);
    const bands = (w, d, x, y0, z, n) => {
      for (let i = 0; i < n; i++) {
        const y = y0 + i * fh + 0.5;
        b.box(M.glass, w * 0.84, 0.72, 0.08, x, y, z + d / 2);
        b.box(M.glass, w * 0.84, 0.72, 0.08, x, y, z - d / 2);
        b.box(M.glass, 0.08, 0.72, d * 0.78, x + w / 2, y, z);
        b.box(M.glass, 0.08, 0.72, d * 0.78, x - w / 2, y, z);
      }
    };
    const block = (w, d, x, y0, z, n, {terrace = false, onTerrace = false} = {}) => {
      const roofBase = y0 + n * fh, roofInset = 0.01;
      const baseOverlap = onTerrace ? 2 * roofInset : 0;
      g.userData.storeyBlocks.push({x, z, w, d, y: y0, count: n, height: fh});
      b.box(wall, w, n * fh + roofInset + baseOverlap, d, x, y0 - baseOverlap, z);
      bands(w, d, x, y0, z, n);
      b.box(terrace ? M.terraceRoof : M.roof, w + 0.3, terrace ? 0.22 : 0.22 + roofInset, d + 0.3, x, roofBase - roofInset, z);
      return roofBase + 0.22;
    };
    let top, entranceX = 0, doorZ = 2.24, canopyZ = 2.7;
    if (style === 0) {
      top = block(6.4, 6.0, 0, 0, -0.8, floors);
      b.box(accent, 1.8, 0.9, 1.4, 1.4, top, -1.4);
    } else if (style === 1) {
      top = block(6.8, 6.2, 0, 0, -0.8, 2, {terrace: true});
      top = block(4.4, 4.2, -0.9, top, -1.4, Math.max(1, floors - 2), {onTerrace: true});
      b.box(accent, 4.7, 0.3, 4.5, -0.9, top, -1.4);
    } else if (style === 2) {
      top = block(3.6, 6.0, -1.5, 0, -0.8, floors);
      block(3.0, 5.0, 1.8, 0, -0.9, Math.max(1, floors - 1));
      b.box(accent, 0.5, floors * fh + 0.6, 0.5, -3.3, 0, 2.2);
    } else {
      top = block(6.6, 5.6, 0, 0, -1.0, Math.min(2, floors));
      const roofG = new T.CylinderGeometry(2.8, 2.8, 6.6, 14, 1, false, 0, Math.PI).rotateZ(Math.PI / 2).rotateX(-Math.PI / 2).scale(1, 0.55, 1);
      b.solid(accent, roofG, 0, top - 0.05, -1.0);
      if (floors > 2) block(2.6, 2.6, 2.0, 0, 2.3, floors - 2);
      const [hall, wing] = g.userData.storeyBlocks;
      const front = hall.z + hall.d / 2;
      if (wing) entranceX = (hall.x - hall.w / 2 + wing.x - wing.w / 2) / 2;
      doorZ = front - 0.02;
      canopyZ = front + 0.45;
    }
    b.box(accent, 1.5, 2.0, 0.14, entranceX, 0, doorZ);
    b.box(M.roof, 2.3, 0.14, 1.1, entranceX, 2.1, canopyZ);
    b.build(g);
    return g;
  }

  const byProject = new Map();   // project number -> {group, binding, lot, slotId}
  const districts = new Map();   // slot id -> {slot, client, group, open, key}
  const signs = new T.Group();
  signs.name = 'client-district-signs';
  root.add(signs);

  const claimed = new Map();     // slot id -> client id, for clients that took a free slot
  // A free slot can be given out once a road reaches its gate: from the ring, or by a branch road.
  const served = slot => !!slot.ringXZ || (plan.accessRoads || []).some(r => {
    const end = r.points[r.points.length - 1];
    return end[0] === slot.gateXZ[0] && end[1] === slot.gateXZ[1];
  });

  function assignSlots(clients) {
    const held = new Map();
    for (const slot of plan.slots) {
      const c = slot.clientId && clients.find(x => x.id === slot.clientId);
      if (c) held.set(slot.id, c);
    }
    // A client keeps the free slot it took for as long as it is in the data.
    for (const [slotId, clientId] of claimed) {
      const c = clients.find(x => x.id === clientId);
      if (c) held.set(slotId, c);
      else claimed.delete(slotId);
    }
    for (const c of clients) {
      if (c.kind !== 'client' || [...held.values()].some(x => x.id === c.id)) continue;
      const slot = plan.slots.find(s => !s.clientId && !held.has(s.id) && served(s));
      if (slot) {
        held.set(slot.id, c);
        claimed.set(slot.id, c.id);
      } else console.warn('[client-districts] No free district slot with road access for client', c.name);
    }
    return held;
  }

  // Frees what a removed object owns. Cached materials, sign textures and tree geometry are shared and stay.
  function release(...objects) {
    for (const obj of objects) obj?.traverse(o => {
      if (o.isInstancedMesh) return o.dispose();
      o.geometry?.dispose();
      if (o.material?.map) o.material.dispose();
    });
  }

  function dropBuilding(num) {
    const e = byProject.get(num);
    root.remove(e.group);
    if (e.sign) signs.remove(e.sign, e.post);
    release(e.group, e.sign, e.post);
    if (buildingObjects?.get(e.binding.id) === e.group) buildingObjects.delete(e.binding.id);
    for (const list of [clickable, api.buildings]) {
      const i = list ? list.indexOf(list === clickable ? e.group : e.binding) : -1;
      if (i >= 0) list.splice(i, 1);
    }
    byProject.delete(num);
  }

  function refresh() {
    const clients = dataConnector.getClients(), held = assignSlots(clients);
    const dressing = [], defer = fn => dressing.push(fn);
    const gateScope = 'district-gates';
    circulation.remove(gateScope);
    const gates = circulation.zone(gateScope);
    for (const slot of plan.slots) if (slot.ringXZ && held.has(slot.id)) {
      const f = slotFrame(slot, tpl);
      const curve = districtRoadCurve([slot.ringXZ, f.toWorld(tpl.gatePlaza[0], 0)]);
      gates.path(sampleCirculationCurve(curve), tpl.roadWidth + 2 * tpl.sidewalkWidth);
    }
    const fixed = new Set((L.buildings || []).filter(x => x.kind === 'project').map(x => projectNumber(x.projectId ?? x.id)));
    const wanted = new Map(), home = new Map();
    for (const slot of plan.slots) {
      const client = held.get(slot.id) || null;
      const projects = client ? dataConnector.getClientProjects(client.id).filter(p => !fixed.has(projectNumber(p.id))) : [];
      wanted.set(slot.id, projects);
      for (const p of projects) home.set(projectNumber(p.id), slot.id);
    }
    // A project that left the data, or now belongs to another client, gives its lot back.
    let changed = false;
    for (const [num, e] of [...byProject]) {
      if (home.get(num) === e.slotId) continue;
      dropBuilding(num);
      changed = true;
    }
    for (const slot of plan.slots) {
      const client = held.get(slot.id) || null, frame = slotFrame(slot, tpl), lots = slotLots(slot, tpl);
      const projects = wanted.get(slot.id);
      // Lots already given stay; a lot number sent with the project wins; the rest take the lowest free lot.
      const taken = new Map();
      for (const p of projects) {
        const had = byProject.get(projectNumber(p.id));
        if (had && had.slotId === slot.id) taken.set(had.lot, p);
      }
      for (const p of projects) {
        const n = Number(p.lot);
        if ([...taken.values()].includes(p) || !(n >= 1 && n <= slot.lots) || taken.has(n)) continue;
        taken.set(n, p);
      }
      for (const p of projects) {
        if ([...taken.values()].includes(p)) continue;
        const lot = lots.find(l => !taken.has(l.n));
        if (lot) taken.set(lot.n, p);
        else console.warn('[client-districts] District', slot.label, 'has no lot left for', p.name);
      }
      const used = Math.max(0, ...taken.keys());
      const key = (client?.id || '') + '|' + (client?.name || '') + '|' + openLotCount(slot, tpl, used);
      let d = districts.get(slot.id);
      if (!d || d.key !== key) {
        circulation.remove(slot.id);
        if (d) {
          root.remove(d.group);
          if (d.road) access.remove(d.road);
          if (d.marks) root.remove(d.marks);
          release(d.group, d.road, d.marks);
        }
        const built = client ? buildDistrict(slot, client, used, defer) : buildReserve(slot);
        d = {slot, client, key, road: client ? gateRoad(slot) : null, ...built};
        districts.set(slot.id, d);
        root.add(d.group);
        if (d.road) access.add(d.road);
        defer(() => {
            d.marks = built.marks;
            if (d.marks) root.add(d.marks);
        });
      }
      d.projects = projects.length;
      const land = LANDSCAPES[slot.landscape] || LANDSCAPES.meadow;
      for (const [n, p] of taken) {
        const num = projectNumber(p.id);
        if (byProject.has(num)) continue;
        const lot = lots[n - 1], [x, z] = frame.toWorld(lot.u, lot.v);
        const g = buildProjectBuilding(p, land, p.id);
        const lotY=frame.y+frame.road.elevation(lot.s);
        g.position.set(x, lotY + 0.18, z);
        g.rotation.y = frame.rotY + Math.atan2(-lot.tv, lot.tu) + (lot.side > 0 ? Math.PI : 0);
        const id = 'bld:project:proj_' + String(num).padStart(2, '0');
        const binding = {id, legacyId: 'proj_' + String(num).padStart(2, '0'), projectId: p.id, kind: 'project', name: p.name, clientLabel: client.name, department: slot.id, lotId: lot.id, grade: 'B', position: [x, lotY + 0.18, z], front: '+Z', level: 0};
        g.name = id;
        g.userData.binding = binding;
        g.userData.clientDistrict = slot.id;
        root.add(g);
        g.updateMatrixWorld(true);
        const entry = {group: g, binding, lot: n, slotId: slot.id};
        // Name board at the front of the lot, facing the road.
        defer(() => {
          const across = -lot.side * (tpl.lotSize[1] / 2 - 0.5);
          const anchor = [2.75, -2.75, 3.35, -3.35].map(a => frame.toWorld(lot.u + a * lot.tu - across * lot.tv, lot.v + a * lot.tv + across * lot.tu))
            .find(p => circulation.clear(...p, 0.3));
          const sign = anchor && board('project:' + p.name, 3.4, 0.8, 72, (ctx, w, h) => {
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, w, h);
            ctx.fillStyle = HEX(land.accent);
            ctx.fillRect(0, 0, 10, h);
            ctx.fillStyle = '#1d2228';
            ctx.textAlign = 'left';
            ctx.textBaseline = 'middle';
            fitText(ctx, p.name, w - 34, 30, 700);
            ctx.fillText(p.name, 22, h / 2 + 1);
        });
        let post;
        if (sign) {
          const [sx, sz] = anchor;
          sign.position.set(sx, lotY + 1.25, sz);
          sign.rotation.y = frame.rotY + Math.atan2(-lot.tv, lot.tu) + (lot.side > 0 ? 0 : Math.PI);
          post = new T.Mesh(new T.BoxGeometry(0.12, 0.9, 0.12), M.pole);
          post.position.set(sx, lotY + 0.62, sz);
          signs.add(sign, post);
        }
        Object.assign(entry, {sign, post});
        });
        byProject.set(num, entry);
        changed = true;
        buildingObjects?.set(id, g);
        clickable?.push(g);
        api.buildings.push(binding);
      }
    }
    for (const dress of dressing) dress();
    api.districts = [...districts.values()].map(d => {
      const f = slotFrame(d.slot, tpl);
      return {id: d.slot.id, label: d.slot.label, client: d.client, landscape: d.client ? (LANDSCAPES[d.slot.landscape] || LANDSCAPES.meadow).label : null, lots: d.slot.lots, depth: d.slot.depth, open: d.open, projects: d.projects, center: [f.center[0], f.y, f.center[1]], gate: [d.slot.gateXZ[0], f.y, d.slot.gateXZ[1]]};
    });
    if (changed) api.onChange?.();
  }

  // The branch roads to the corner districts, and under each district in use its road from the ring.
  const access = new T.Group();
  access.name = 'client-district-access';
  root.add(access);
  // Bridges: a deck under the road and its sidewalks, parapets, and piers down to the bed of the water.
  for (const road of plan.accessRoads || []) for (const [from, to] of road.bridges || []) {
    const a = road.points[from], b = road.points[to], len = Math.hypot(b[0] - a[0], b[1] - a[1]), wide = road.width + 2 * tpl.sidewalkWidth + 0.8;
    const span = new T.Group();
    span.name = 'bridge:' + road.id;
    span.position.set((a[0] + b[0]) / 2, (a[2] + b[2]) / 2, (a[1] + b[1]) / 2);
    span.rotation.set(0, Math.atan2(-(b[1] - a[1]), b[0] - a[0]), Math.atan2(b[2] - a[2], len), 'YZX');
    const part = (m, w, h, d, x, y, z) => {
      const mesh = new T.Mesh(new T.BoxGeometry(w, h, d), m);
      mesh.position.set(x, y, z);
      mesh.castShadow = mesh.receiveShadow = true;
      span.add(mesh);
    };
    // The deck ends where the bridge does and sits just under the road: past its ends the road slopes down to the ground,
    // and a longer or higher slab would stand up through it.
    part(M.curb, len, 0.6, wide, 0, -0.34, 0);
    for (const s of [-1, 1]) {
      part(M.plaza, len + 0.5, 0.22, 0.3, 0, 1.0, s * (wide / 2 - 0.15));
      for (let i = 0, n = Math.round(len / 2.4); i <= n; i++) part(M.curb, 0.24, 0.9, 0.24, (i / n - 0.5) * len, 0.47, s * (wide / 2 - 0.15));
    }
    const piers = Math.max(1, Math.round(len / 9) - 1);
    for (let i = 1; i <= piers; i++) {
      const t = i / (piers + 1), x = a[0] + (b[0] - a[0]) * t, z = a[1] + (b[1] - a[1]) * t, top = a[2] + (b[2] - a[2]) * t - 0.55, foot = Math.min(terrain.height(x, z), 0) - 0.6;
      part(M.curb, 1.1, top - foot, wide - 1.6, (t - 0.5) * len, (top + foot) / 2 - span.position.y, 0);
    }
    access.add(span);
  }
  const segGap = (x, z, [ax, az], [bx, bz]) => {
    const dx = bx - ax, dz = bz - az, t = T.MathUtils.clamp(((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1), 0, 1);
    return Math.hypot(x - ax - t * dx, z - az - t * dz);
  };
  // A roundabout: a ring of road around a planted island, its sidewalk left open where a road comes in.
  for (const r of plan.roundabouts || []) {
    const [cx, cz] = r.center, circle = (radius, n = 40) => Array.from({length: n}, (_, i) => [cx + radius * Math.cos(i / n * Math.PI * 2), cz + radius * Math.sin(i / n * Math.PI * 2)]);
    const mid = (r.radius + r.islandRadius) / 2;
    access.add(drapedRibbon(circle(mid), r.radius - r.islandRadius + 0.6, M.asphalt, 0.075, true));
    const onRoad = ([x, z]) => (plan.accessRoads || []).some(road => accessRoadAlignment(road).segments.some(({a,b}) => segGap(x, z, a, b) < road.width / 2 + 0.3));
    const sidewalk = circle(r.radius + tpl.sidewalkWidth / 2, 144).map(p => onRoad(p) ? null : p);
    const opening = sidewalk.indexOf(null);
    if (opening === -1) {
      access.add(drapedRibbon(sidewalk, tpl.sidewalkWidth, M.walk, 0.06, true));
    } else {
      let arc = [];
      for (let i = 1; i <= sidewalk.length; i++) {
        const p = sidewalk[(opening + i) % sidewalk.length];
        if (p) { arc.push(p); continue; }
        if (arc.length > 1) access.add(drapedRibbon(arc, tpl.sidewalkWidth, M.walk, 0.06));
        arc = [];
      }
    }
    access.add(drapedRibbon(circle(r.islandRadius / 2, 20), r.islandRadius, M.curb, 0.2, true));
    const green = new T.Mesh(new T.CylinderGeometry(r.islandRadius - 0.35, r.islandRadius - 0.35, 0.3, 28), mat(0x6fa659));
    green.position.set(cx, roadHeight(cx, cz) + 0.2, cz);
    green.receiveShadow = true;
    access.add(green);
  }
  // Boats on the sea.
  if (plan.boats?.length) root.add(landmarks.boats(plan.boats));
  // Sidewalks and a dashed centre line along the branch roads, left open where the ring or a gate road crosses.
  const branchDress = new T.Group();
  access.add(branchDress);
  const ringHalf = (L.roadWidths?.[3] || 8) / 2;
  const ringGap = (() => {
    if (!L.roadPlan?.ringCorners) return () => Infinity;
    const curve=campusRingCurve(L.roadPlan),points=curve.getSpacedPoints(Math.ceil(curve.getLength()/.5));
    return (x, z) => {
      let d=Infinity;
      for(let i=1;i<points.length;i++) {
        const a=points[i-1],b=points[i],dx=b.x-a.x,dz=b.z-a.z,t=T.MathUtils.clamp(((x-a.x)*dx+(z-a.z)*dz)/(dx*dx+dz*dz||1),0,1);
        d=Math.min(d,Math.hypot(x-a.x-t*dx,z-a.z-t*dz));
      }
      return d;
    };
  })();
  /** The top of a bridge's parapet rail at (x, z), which is where a lamp on the bridge stands; null off the bridges. */
  function railTop(road, [x, z]) {
    for (const [from, to] of road.bridges || []) {
      const a = road.points[from], b = road.points[to], dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz);
      const along = ((x - a[0]) * dx + (z - a[1]) * dz) / len, off = Math.abs((x - a[0]) * dz - (z - a[1]) * dx) / len;
      // The rail runs a little past each end of the bridge.
      if (along > -0.6 && along < len + 0.6 && off < road.width / 2 + tpl.sidewalkWidth + 0.8) return a[2] + (b[2] - a[2]) * T.MathUtils.clamp(along / len, 0, 1) + 1.11;
    }
    return null;
  }
  function dressBranches() {
    release(branchDress);
    branchDress.clear();
    const posts = batch(), heads = [];
    const gates = [...districts.values()].filter(d => d.road).map(d => [d.slot.ringXZ, d.slot.gateXZ]);
    const clearOf = (other, x, z, r) => accessRoadAlignment(other).segments.every(({a,b}) => segGap(x, z, a, b) >= other.width / 2 + r);
    const base = ([x, z], r) => ringGap(x, z) >= ringHalf + r && gates.every(([a, b]) => segGap(x, z, a, b) >= tpl.roadWidth / 2 + r)
      && (plan.roundabouts || []).every(c => Math.hypot(x - c.center[0], z - c.center[1]) >= c.radius + r);
    for (const road of plan.accessRoads || []) {
      // Sidewalks and centre lines also stop where another branch road joins or leaves this one.
      const others = (plan.accessRoads || []).filter(o => o !== road), free = (p, r) => base(p, r) && others.every(o => clearOf(o, p[0], p[1], r));
      const {curve} = accessRoadAlignment(road);
      const len = curve.getLength();
      const reach = road.width / 2 + tpl.sidewalkWidth;
      const mesh = approach(curve, road.width,
        (d, s, at) => free(at(d, s * (reach - tpl.sidewalkWidth / 2)), tpl.sidewalkWidth / 2 + 0.2),
        (d, s, at) => free(at(d, s * reach), 1.05) && railTop(road, at(d, s * reach)) == null);
      const at = mesh.userData.approachAt;
      branchDress.add(mesh);
      for (let d = 2; d < len - 3.5; d += 3.2) {
        const dash = [at(d, 0), at(d + 0.8, 0), at(d + 1.6, 0)];
        if (dash.every(p => free(p, 0.6))) branchDress.add(drapedRibbon(dash, 0.16, M.line, APPROACH_LIFT + 0.055));
      }
      // Street lamps, on alternate sides, behind the sidewalk; on a bridge they stand on its parapet.
      for (let d = 9, k = 0; d < len - 6; d += 18, k++) {
        const s = k % 2 ? 1 : -1, p = at(d, s * (reach + 0.25));
        if (!free(p, 0.6) || !circulation.clear(...p, 0.14)) continue;
        const rail = railTop(road, p), foot = rail ?? terrain.height(...p) - 0.1, tall = rail == null ? 4.4 : 3.6;
        const arm = at(d, s * (reach - 0.65)), turn = Math.atan2(-(arm[1] - p[1]), arm[0] - p[0]);
        posts.box(M.pole, 0.14, tall, 0.14, p[0], foot, p[1]);
        posts.box(M.pole, 1.1, 0.1, 0.1, (p[0] + arm[0]) / 2, foot + tall - 0.1, (p[1] + arm[1]) / 2, turn);
        heads.push([arm[0], foot + tall - 0.14, arm[1], turn + Math.PI / 2]);
      }
    }
    posts.build(branchDress);
    if (heads.length) {
      const mesh = new T.InstancedMesh(LAMP_HEAD, M.lampHead, heads.length), m = new T.Matrix4();
      heads.forEach(([x, y, z, turn], i) => mesh.setMatrixAt(i, m.makeRotationY(turn).setPosition(x, y, z)));
      mesh.name = 'district-lamp-heads';
      branchDress.add(mesh);
    }
  }
  function gateRoad(slot) {
    if (!slot.ringXZ) return null;
    const g = new T.Group(), f = slotFrame(slot, tpl);
    const curve = districtRoadCurve([slot.ringXZ, f.toWorld(tpl.gatePlaza[0], 0)]);
    g.add(approach(curve, tpl.roadWidth, d => d >= ringHalf + 0.2, d => d >= ringHalf + 1.25 && d < curve.getLength() - 0.8));
    return g;
  }

  /**
   * The campus scatters trees and props over the whole map. Whatever stands on a district that
   * is in use, on its backdrop or on an access road is taken away; empty slots keep their trees.
   */
  function clearLand() {
    const zones = [...districts.values()].filter(d => d.client).map(d => {
      // The district's land, and the ground past the far end of its road, which is its backdrop.
      const f = slotFrame(d.slot, tpl), [eu, ev, tu, tv] = f.road.at(f.depth);
      return (x, z) => {
        if (f.gap(x, z) <= 4) return true;
        const [u, v] = f.toLocal(x, z), past = (u - eu) * tu + (v - ev) * tv;
        return !f.road.joins && past > 0 && past <= 36 && Math.abs((u - eu) * tv - (v - ev) * tu) <= f.half + 14;
      };
    });
    const lines = [...(plan.accessRoads || []).map(r => [accessRoadAlignment(r).points, r.width / 2 + tpl.sidewalkWidth + 1])];
    for (const d of districts.values()) if (d.client && d.slot.ringXZ) lines.push([[d.slot.ringXZ, d.slot.gateXZ], tpl.roadWidth / 2 + tpl.sidewalkWidth + 1.5]);
    const onRoad = (x, z) => lines.some(([pts, r]) => {
      for (let i = 0; i < pts.length - 1; i++) {
        const [ax, az] = pts[i], [bx, bz] = pts[i + 1], dx = bx - ax, dz = bz - az;
        const t = T.MathUtils.clamp(((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1), 0, 1);
        if (Math.hypot(x - ax - t * dx, z - az - t * dz) <= r) return true;
      }
      return false;
    });
    // In front of and behind the sign of each empty slot, so that it reads from both sides. Only scenery goes from
    // here: what was placed there in Studio stays.
    const signs = [...districts.values()].filter(d => !d.client).map(d => {
      const f = slotFrame(d.slot, tpl);
      return (x, z) => { const [u, v] = f.toLocal(x, z); return u >= -4 && u <= 26 && Math.abs(v) <= 7; };
    });
    // Round each landmark too, and along the path that leads to it.
    for (const d of districts.values()) for (const mark of d.client && d.slot.landmarks || []) {
      const rings = landmarkClearings(mark);
      zones.push((x, z) => rings.some(([px, pz, r]) => Math.hypot(x - px, z - pz) <= r));
    }
    const taken = (x, z, wet = false, placed = false) => zones.some(inside => inside(x, z)) || (!placed && signs.some(inside => inside(x, z))) || onRoad(x, z) || (!wet && terrain.world?.isSea(x, z) && terrain.height(x, z) < 0.6);
    const m = new T.Matrix4(), w = new T.Matrix4(), p = new T.Vector3(), gone = new T.Matrix4().makeScale(0, 0, 0);
    const mine = o => {
      for (let q = o; q; q = q.parent) if (q === root || q.name === 'state-visuals' || q.userData.binding) return true;
      return false;
    };
    const placed = o => {
      for (let q = o; q; q = q.parent) if (q.userData.isCustomAsset) return true;
      return false;
    };
    scene.updateMatrixWorld(true);
    scene.traverse(o => {
      if (!o.isMesh || mine(o)) return;
      if (o.isInstancedMesh) {
        let changed = false;
        for (let i = 0; i < o.count; i++) {
          o.getMatrixAt(i, m);
          w.multiplyMatrices(o.matrixWorld, m);
          if (!taken(w.elements[12], w.elements[14], o.userData.shoreline)) continue;
          o.setMatrixAt(i, gone);
          changed = true;
        }
        if (changed) o.instanceMatrix.needsUpdate = true;
        return;
      }
      if (!o.visible) return;
      if (!o.geometry.boundingSphere) o.geometry.computeBoundingSphere();
      if (o.geometry.boundingSphere.radius * o.getWorldScale(p).x > 12) return;
      o.getWorldPosition(p);
      if (taken(p.x, p.z, false, placed(o))) o.visible = false;
    });
  }

  api.refresh = () => {
    const before = [...districts.values()].map(d => d.key).join();
    refresh();
    if (before === [...districts.values()].map(d => d.key).join()) return;
    clearLand();
    dressBranches();
  };
  api.clearLand = clearLand;
  refresh();
  dressBranches();
  terrain.onHeightSync?.(() => {
    if (root.parent) access.traverse(o => o.userData.syncRoadHeight?.());
  });
  dataConnector.subscribe?.(api.refresh);
  return api;
}
