import * as T from 'three';
import {mergeGeometries} from './vendor/BufferGeometryUtils.js';
import {cloneOutdoorAmenity} from './outdoor-amenities.js';
import {batchStaticGroup} from './batch-static.js';

// Ghế băng và bồn cây cho sân lát gạch cam. Được dựng CÙNG lúc với mặt sân (campus-editor.js gọi mỗi lần dựng lại sân),
// nên luôn nằm đúng cao độ mặt sân và đi theo khi sân bị dời, ẩn hoặc ủi bỏ.
// Mặt sân dùng polygonOffset âm (kéo về phía camera để không bị cỏ đâm xuyên); đồ đạc phải dùng cùng độ lệch,
// nếu không phần chân ghế / thành bồn sẽ bị mặt sân vẽ đè lên.
const material = new T.MeshStandardMaterial({vertexColors: true, roughness: .85, flatShading: true, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6});

function part(geo, hex) {
  const g = geo.index ? geo.toNonIndexed() : geo, c = new T.Color(hex), n = g.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
  g.setAttribute('color', new T.BufferAttribute(a, 3));
  g.deleteAttribute('uv');
  g.computeVertexNormals();
  return g;
}
const box = (w, h, d, x, y, z, hex) => part(new T.BoxGeometry(w, h, d).translate(x, y, z), hex);
const WOOD = '#b9773f', LEG = '#3b4652', STONE = '#e6dccb', SOIL = '#4d6b3a', LEAF = '#3f8a3d';
// Ghế quay mặt về +z; bồn cây vuông có bụi cây cắt tỉa
// Bồn cây lớn có cây bóng mát (dành riêng cho quảng trường lớn); Ghế băng, Bồn vuông & Đèn trụ dùng trực tiếp PBR từ Xưởng Tiện Ích!
const TREE_PLANTER = mergeGeometries([
  box(1.5, .46, 1.5, 0, .23, 0, STONE), box(1.3, .06, 1.3, 0, .48, 0, SOIL),
  part(new T.CylinderGeometry(.1, .14, 1.3, 6).translate(0, 1.1, 0), '#7a5535'),
  part(new T.IcosahedronGeometry(.95, 1).translate(0, 2.25, 0), '#5aa044'), part(new T.IcosahedronGeometry(.6, 1).translate(.45, 1.8, .3), LEAF)
]);

function sampleWalks(roads) {
  const walks = [];
  for (const p of roads?.paths || []) {
    if (p.hidden || p.class !== 1 || !p.curve) continue;
    const n = Math.max(2, Math.ceil(p.curve.getLength() / .6));
    for (let i = 0; i <= n; i++) { const q = p.curve.getPointAt(i / n); walks.push([q.x, q.z, (p.width || 2) / 2]); }
  }
  return walks;
}

function overlapsWalk(walks, distance, padding) {
  return walks.some(([x, z, r]) => distance(x, z) < r + padding);
}

function buildHQForecourt(c, levelY, walks) {
  const geos = [];
  const axisHalfWidth = Math.min(2.5, c.w / 6);
  const cos = Math.cos(c.rotY || 0), sin = Math.sin(c.rotY || 0);
  const place = (geo, x, z) => geos.push(geo.rotateY(-(c.rotY || 0)).translate(
    c.x + x * cos - z * sin, levelY, c.z + x * sin + z * cos));
  const stone = '#e2c393', joint = '#b79564';
  place(box(axisHalfWidth * 2, .023, c.d - .04, 0, .009, 0, stone), 0, 0);
  for (const side of [-1, 1])
    place(box(.075, .027, c.d - .04, 0, .011, 0, joint), side * axisHalfWidth, 0);
  for (let z = 1.2; z < c.d / 2 - .15; z += 1.2)
    for (const side of [-1, 1])
      place(box(axisHalfWidth * 2, .027, .045, 0, .011, 0, joint), 0, side * z);

  const bedWidth = Math.min(4.65, c.w / 2 - axisHalfWidth - 1.5);
  const bedDepth = Math.min(1.95, c.d / 2 - 1.65);
  if (bedWidth >= 2.5 && bedDepth >= 1.15) {
    const bed = mergeGeometries([
      box(bedWidth, .20, bedDepth, 0, .10, 0, STONE),
      box(bedWidth - .28, .04, bedDepth - .28, 0, .21, 0, '#719e4e'),
      part(new T.CylinderGeometry(.075, .12, 1.20, 6).translate(0, .81, 0), '#795338'),
      part(new T.IcosahedronGeometry(.83, 1).scale(1, 1.18, .93).translate(0, 1.91, 0), '#599747'),
      part(new T.IcosahedronGeometry(.48, 0).translate(.37, 1.57, .16), '#77aa52')
    ]);
    for (const side of [-1, 1]) for (const row of [-1, 1]) {
      const x = side * (axisHalfWidth + .85 + bedWidth / 2);
      const z = row * (1.55 + bedDepth / 2);
      const blocked = overlapsWalk(walks, (wx, wz) => {
        const dx = wx - c.x, dz = wz - c.z;
        const lx = dx * cos + dz * sin - x, lz = -dx * sin + dz * cos - z;
        return Math.hypot(Math.max(0, Math.abs(lx) - bedWidth / 2), Math.max(0, Math.abs(lz) - bedDepth / 2));
      }, .1);
      if (!blocked) place(bed.clone(), x, z);
    }
    bed.dispose();
  }

  const mesh = new T.Mesh(mergeGeometries(geos), material);
  mesh.name = `court_furniture_${c.id}`;
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}

export function buildCourtFurniture(c, {roads, terrain, levelY, sampleY}) {
  if (!c || c.hidden || c.kind || c.w < 4.5 || c.d < 2.8) return null;
  const walks = sampleWalks(roads);
  if (c.id === 'HQ Forecourt' && levelY != null) return buildHQForecourt(c, levelY, walks);
  const hw = c.w / 2, hd = c.d / 2, rot = c.rotY || 0, cos = Math.cos(rot), sin = Math.sin(rot);
  const world = (lx, lz) => [c.x + lx * cos - lz * sin, c.z + lx * sin + lz * cos];
  const inRect = (x, z, q, pad) => {
    const r = q.rotY || 0, dx = x - q.x, dz = z - q.z, lx = dx * Math.cos(r) + dz * Math.sin(r), lz = -dx * Math.sin(r) + dz * Math.cos(r);
    return Math.abs(lx) < q.w / 2 + pad && Math.abs(lz) < q.d / 2 + pad;
  };
  const placed = [];
  function blocked(x, z, r, walkPad = r * .5) {
    for (const f of placed) if (Math.hypot(x - f[0], z - f[1]) < r + f[2]) return true;
    for (const p of terrain?.pads || []) if (Math.abs(x - p.x) < p.hx + r + .25 && Math.abs(z - p.z) < p.hz + r + .25) return true;
    for (const s of terrain?.stairDefs || []) {
      const along = (s.start + s.end) / 2, ha = Math.abs(s.end - s.start) / 2 + r + 1, hc = s.width / 2 + r + .6;
      const [dx, dz] = s.axis === 'x' ? [x - along, z - s.cross] : [z - along, x - s.cross];
      if (Math.abs(dx) < ha && Math.abs(dz) < hc) return true;
    }
    // Thềm đá (kind khác 0) chỉ là lớp sơn nằm dưới mặt sân, đầu bậc thang đã được chừa ở trên: không tính là vật cản
    for (const o of terrain?.courts || []) if (o !== c && !o.hidden && !o.kind && inRect(x, z, o, r * .5)) return true;
    // Không đặt lên lối đi bộ đang dẫn vào sân
    return overlapsWalk(walks, (wx, wz) => Math.hypot(x - wx, z - wz), Math.max(walkPad, r + 0.35));
  }
  const treeGeos = [], m = new T.Matrix4(), q = new T.Quaternion(), up = new T.Vector3(0, 1, 0), one = new T.Vector3(1, 1, 1);
  const group = new T.Group();
  group.name = `court_furniture_${c.id}`;
  let placedAny = false;

  function placeAmenity(amenityId, lx, lz, yawLocal, r, walkPad) {
    const [x, z] = world(lx, lz);
    if (blocked(x, z, r, walkPad)) return false;
    const y = (levelY ?? sampleY(x, z)) + 0.008;
    placed.push([x, z, r]);
    const inst = cloneOutdoorAmenity(amenityId, { castPointLight: amenityId === 'a_lamp_bollard' });
    inst.position.set(x, y, z);
    inst.rotation.y = yawLocal - rot;
    inst.traverse(o => {
      if (o.isMesh) {
        o.userData.sharedProtoGeo = true;
        o.userData.isCourtCurb = true;
      }
    });
    group.add(inst);
    placedAny = true;
    return true;
  }

  function placeTree(lx, lz, yawLocal, r, walkPad) {
    const [x, z] = world(lx, lz);
    if (blocked(x, z, r, walkPad)) return false;
    const y = levelY ?? sampleY(x, z);
    placed.push([x, z, r]);
    treeGeos.push(TREE_PLANTER.clone().applyMatrix4(m.compose(new T.Vector3(x, y, z), q.setFromAxisAngle(up, yawLocal - rot), one)));
    placedAny = true;
    return true;
  }

  // Bồn cây ở bốn góc (sân hẹp: hai đầu); góc bị lối đi / bậc thang chiếm thì lùi dần vào dọc cạnh dài, không vượt qua giữa sân
  const narrow = c.d < 5.5, inset = .95;
  for (const [sx, sz] of narrow ? [[-1, 0], [1, 0]] : [[-1, -1], [1, -1], [-1, 1], [1, 1]])
    for (let k = 0, lx; k < 3 && (lx = hw - inset - k * 1.7) > .6 && !placeAmenity('a_planter_court', sx * lx, sz * (hd - inset), 0, .7); k++);
  // Ghế băng dọc cạnh dài quay vào giữa sân; trùng bồn cây thì dịch ghế dọc cạnh (ưu tiên về phía giữa sân)
  const slots = Math.max(1, Math.min(4, Math.floor((c.w - 5) / 5))), spacing = Math.min(6.5, (c.w - 4) / slots);
  for (let i = 0; i < slots; i++) {
    const lx = (i - (slots - 1) / 2) * spacing, inward = lx > 0 ? -1 : 1;
    for (const side of [1, -1]) {
      // Ghế dài 1.75: tâm ghế phải cách đầu sân ít nhất 1.1 để không chìa ra ngoài bó vỉa
      const ok = [0, 1, -1, 2].some(k => {
        const bx = lx + inward * k * 1.1;
        return Math.abs(bx) <= hw - 1.1 && placeAmenity('a_bench_park', bx, side * (hd - .5), side < 0 ? 0 : Math.PI, .85);
      });
      if (ok && narrow) break; // sân hẹp chỉ đủ chỗ cho một hàng ghế
    }
  }
  // Quảng trường lớn: cây bóng mát trong bồn đặt đối xứng ở các chỗ còn trống và đèn trụ ở bốn góc
  if (c.w >= 16 && c.d >= 6) {
    const trees = [];
    for (const lz of [hd - 1.15, -(hd - 1.15), hd - 2.7, -(hd - 2.7)])
      for (let lx = hw - 1.3; lx >= 0 && trees.length < 8; lx -= .7)
        for (const sx of lx ? [-1, 1] : [1]) {
          const [x, z] = world(sx * lx, lz);
          if (trees.every(t => Math.hypot(x - t[0], z - t[1]) >= 4.2) && placeTree(sx * lx, lz, trees.length, 1.05, 1.1)) trees.push([x, z]);
        }
    // Góc sân bo tròn: lùi đèn theo đường chéo để chân đèn luôn nằm trong mép sân
    const li = Math.max(.45, Math.min(c.r ?? 1.5, hw, hd) * .293 + .25);
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) placeAmenity('a_lamp_bollard', sx * (hw - li), sz * (hd - li), 0, .25);
  }
  if (!placedAny) return null;
  // Batch static non-directional parts while keeping rotated PBR meshes (archUvLocal) & Studio Lights 100% intact!
  batchStaticGroup(group);
  if (treeGeos.length) {
    const treeMesh = new T.Mesh(mergeGeometries(treeGeos), material);
    treeMesh.name = `court_trees_${c.id}`;
    treeMesh.castShadow = treeMesh.receiveShadow = true;
    treeMesh.userData.isCourtCurb = true;
    group.add(treeMesh);
  }
  group.traverse(o => { if (o.isMesh) o.userData.isCourtCurb = true; });
  return group;
}
