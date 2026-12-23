import * as T from 'three';
import { GLTFLoader } from './vendor/GLTFLoader.js';
import { getStudioModelById } from './asset-pack-extractor.js?rev=147';
import { analyseRoadNetwork, sideOpenings, isInside, buildMarkingBoxes, createMarkingMesh } from './road-markings.js?rev=10';
import { junctionReturns, RING_SURFACE_HALF_WIDTH } from './road-surfaces.js?rev=1';
import { applyStoneGrain } from './paving-pattern.js?rev=11';
import { batchStaticGroup } from './batch-static.js';
import { getSharedRoadMaterials, getSharedNatureMaterials, getArchPalette, getSharedMat } from './shared-materials.js';

/**
 * AN PHIM HIGH-FIDELITY UNIFIED ROAD NETWORK
 * Tuân thủ nghiêm ngặt chuẩn quy hoạch đô thị Three.js (threejs-city-builder skill):
 * 1. Triệt tiêu 100% hiện tượng "Sticker Patchwork" (các tấm gạch vá vụn vỡ đè nham nhở lên mặt cỏ).
 * 2. Tuyến Đại lộ Vành đai (Campus Ring Road) trải nhựa mượt mà, ôm sát địa hình với vạch đôi vàng tim đường, vạch trắng mép đường và gờ bó vỉa bê tông nổi (raised concrete curbs).
 * 3. Tích hợp trọn bộ trang thiết bị đô thị chuẩn 3D từ bộ file road_modular.glb của Sếp:
 *    - Nhà chờ xe buýt hiện đại (#141) đầy đủ kính, poster và ghế ngồi
 *    - Cột đèn cao áp đại lộ cần đôi (#143) và cần đơn (#144)
 *    - Cột đèn tín hiệu giao thông ngã tư (#145)
 *    - Biển báo giới hạn tốc độ 100 km/h (#146)
 *    - Vạch tim, vạch mép, vạch dừng và vạch qua đường (zebra) tự sinh ở mọi ngã ba / ngã tư (road-markings.js)
 */
export async function createModularRoadSystem(scene, terrain, roads) {
  const roadRoot = new T.Group();
  roadRoot.name = 'anphim-modular-road-network';
  scene.add(roadRoot);

  // --- VẬT LIỆU CHUẨN ĐÔ THỊ (DÙNG CHUNG VỚI hq-gardens.js & Master Palette) ---
  const { asphaltRoadMat: asphaltMat, whiteLineMat, curbMat, sidewalkMat } =
    getSharedRoadMaterials(terrain.materials?.[1]?.color?.getHex?.() ?? 0x59646a);

  function addBox(parent, w, h, d, x, y, z, mat, rotY = 0) {
    const geo = new T.BoxGeometry(w, h, d);
    const m = new T.Mesh(geo, mat);
    m.position.set(x, y + h / 2, z);
    if (rotY) m.rotation.y = rotY;
    m.castShadow = m.receiveShadow = true;
    parent.add(m);
    return m;
  }

  // =========================================================================
  // 1. MẶT ĐƯỜNG VÀNH ĐAI, BÓ VỈA, VỈA HÈ VÀ VẠCH KẺ ĐƯỜNG (dựng lại được khi mạng lưới đường thay đổi)
  // =========================================================================
  const halfW = RING_SURFACE_HALF_WIDTH;
  const curbW = 0.26, curbH = 0.07, walkW = 1.35;
  const ROAD_COLS = Array.from({length: 25}, (_, i) => i / 12 - 1);
  let dynamicGroup = null, lastSignature = null;

  // Danh sách tuyến đường xe chạy đưa vào cơ chế vạch kẻ: vành đai, đường vòng HQ, các nhánh cố định, và đường do Studio vẽ
  function collectRoadDefs(extra) {
    const defs = [];
    const ring = roads?.paths?.find(p => p.id === 'road:campus-ring' && p.curve && !p.hidden);
    if (ring) defs.push({ id: ring.id, curve: ring.curve, halfW, closed: true, yAt: (x, z) => terrain.height(x, z) + 0.07 });
    const arrival = roads?.paths?.find(p => p.id === 'road:HQ-arrival' && p.curve && !p.hidden);
    if (arrival) defs.push({ id: arrival.id, curve: arrival.curve, halfW: 2.02, walkW, edges: false, roundReturns: true, yAt: (x, z) => terrain.height(x, z) + 0.088 });
    for (const d of roads?.extraRoadDefs || []) defs.push(d);
    // Đường Studio vẽ dùng polygonOffset để nổi trên địa hình nên vạch phải nằm cao hơn hẳn mặt đường mới không bị che ở góc nhìn xiên
    for (const d of extra || []) defs.push({ yAt: (x, z) => terrain.height(x, z) + 0.15, ...d });
    return defs;
  }

  function buildDynamic(defs) {
    const group = new T.Group();
    group.name = 'road-network-dynamic';
    const net = analyseRoadNetwork(defs);
    const ring = net.roads.find(r => r.id === 'road:campus-ring');
    if (ring) {
      const curve = ring.curve, len = ring.len, steps = Math.ceil(len / 0.34);
      const corners = junctionReturns(net, ring);
      const cornerCuts = side => corners.filter(c => c.ringSide === side)
        .map(c => [Math.min(c.ringStart, c.ringEnd), Math.max(c.ringStart, c.ringEnd)]);
      const stations = [...new Set([
        ...Array.from({length: steps + 1}, (_, i) => i * len / steps),
        ...corners.map(c => c.ringEnd < 0 ? c.ringEnd + len : c.ringEnd >= len ? c.ringEnd - len : c.ringEnd)
      ])].sort((a, b) => a - b);
      const N = stations.length - 1;
      // +1 = phía trong campus (pháp tuyến (-tz, tx)), -1 = phía ngoài
      const curbNet = {...net, junctions: net.junctions.filter(j => !corners.some(c => c.junction === j))};
      const openIn = [...sideOpenings(curbNet, ring, 1, true), ...cornerCuts(1)];
      const openOut = [...sideOpenings(curbNet, ring, -1, true), ...cornerCuts(-1)];
      // Đường do module khác dựng (đường cổng và đường nhánh của các quận) đi qua dải bó vỉa / vỉa hè: ngắt đúng chỗ mặt nhựa của chúng phủ lên
      const crossers = roads?.crossingRoads || [];
      const covered = (x, z) => crossers.some(c => {
        for (let k = 0; k < c.points.length - 1; k++) {
          const [ax, az] = c.points[k], [bx, bz] = c.points[k + 1], dx = bx - ax, dz = bz - az;
          const u = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
          if (Math.hypot(x - ax - dx * u, z - az - dz * u) < c.halfW + 0.15) return true;
        }
        return false;
      });
      const crossed = (s, side) => {
        if (!crossers.length) return false;
        const p = curve.getPointAt(s / len), d = curve.getTangentAt(s / len);
        return [halfW, halfW + curbW + walkW].some(o => covered(p.x - d.z * o * side, p.z + d.x * o * side));
      };
      const medianEnds = corners.filter(c => c.median).map(c => c.ringEnd).sort((a, b) => a - b);
      const onMedian = s => medianEnds.length === 2 && s >= medianEnds[0] && s <= medianEnds[1];

      const roadVerts = [], roadIndices = [];
      const innerCurbVerts = [], innerCurbIndices = [], outerCurbVerts = [], outerCurbIndices = [];
      const innerWalkVerts = [], innerWalkIndices = [], outerWalkVerts = [], outerWalkIndices = [];

      for (let i = 0; i <= N; i++) {
        const t = stations[i] / len;
        const p = curve.getPointAt(t);
        const d = curve.getTangentAt(Math.min(0.999999, t));
        const nx = -d.z, nz = d.x;

        const rOut_x = p.x - nx * halfW, rOut_z = p.z - nz * halfW;
        const rIn_x  = p.x + nx * halfW, rIn_z  = p.z + nz * halfW;
        // Mặt nhựa phủ kín tới sát bó vỉa (che mép răng cưa của lớp sơn địa hình), chia nhiều cột ngang để ôm theo độ dốc ngang
        for (const c of ROAD_COLS) {
          const vx = p.x + nx * halfW * c, vz = p.z + nz * halfW * c;
          roadVerts.push(vx, terrain.height(vx, vz) + 0.055, vz);
        }

        const curbLift = 0.055 + curbH;
        const icY = terrain.height(rIn_x, rIn_z) + curbLift, ocY = terrain.height(rOut_x, rOut_z) + curbLift;
        const ic2_x = p.x + nx * (halfW + curbW), ic2_z = p.z + nz * (halfW + curbW);
        const oc2_x = p.x - nx * (halfW + curbW), oc2_z = p.z - nz * (halfW + curbW);
        const ic2Y = terrain.height(ic2_x, ic2_z) + curbLift, oc2Y = terrain.height(oc2_x, oc2_z) + curbLift;
        innerCurbVerts.push(rIn_x, icY, rIn_z, ic2_x, ic2Y, ic2_z);
        outerCurbVerts.push(rOut_x, ocY, rOut_z, oc2_x, oc2Y, oc2_z);

        // Vỉa hè nằm ngang bằng mặt bó vỉa, cao hơn mặt cỏ một chút để không bị các tam giác địa hình che mất
        const innerReach = halfW + curbW + (onMedian(stations[i]) ? 0.28 : walkW);
        const iw2_x = p.x + nx * innerReach, iw2_z = p.z + nz * innerReach;
        innerWalkVerts.push(ic2_x, ic2Y, ic2_z, iw2_x, terrain.height(iw2_x, iw2_z) + 0.1, iw2_z);
        const ow2_x = p.x - nx * (halfW + curbW + walkW), ow2_z = p.z - nz * (halfW + curbW + walkW);
        outerWalkVerts.push(oc2_x, oc2Y, oc2_z, ow2_x, terrain.height(ow2_x, ow2_z) + 0.1, ow2_z);

        if (i < N) {
          // Dải trong chạy từ mép đường vào tâm, dải ngoài chạy từ mép đường ra ngoài: hai thứ tự đỉnh ngược nhau để cả hai pháp tuyến hướng lên
          const k = i * 2, C = ROAD_COLS.length;
          for (let c = 0; c < C - 1; c++) {
            const a = i * C + c, b = a + C;
            roadIndices.push(a, a + 1, b, a + 1, b + 1, b);
          }
          const middle = (stations[i] + stations[i + 1]) / 2;
          if (!crossed(middle, -1) && !isInside(openOut, ring, middle)) {
            outerCurbIndices.push(k, k + 2, k + 1, k + 1, k + 2, k + 3);
            outerWalkIndices.push(k, k + 2, k + 1, k + 1, k + 2, k + 3);
          }
          if (!crossed(middle, 1) && !isInside(openIn, ring, middle)) {
            innerCurbIndices.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
            innerWalkIndices.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
          }
        }
      }

      const ribbon = (verts, indices, mat, name) => {
        const geo = new T.BufferGeometry();
        geo.setAttribute('position', new T.Float32BufferAttribute(verts, 3));
        geo.setIndex(indices);
        geo.computeVertexNormals();
        const mesh = new T.Mesh(geo, mat);
        mesh.name = name;
        mesh.receiveShadow = true;
        group.add(mesh);
        return mesh;
      };
      // Mặt nhựa vành đai không phải vật thể để chọn / ủi trong Studio (click xuyên xuống địa hình như trước)
      ribbon(roadVerts, roadIndices, asphaltMat, 'ring-road-smooth-asphalt').userData.studioPassThrough = true;
      ribbon(innerCurbVerts, innerCurbIndices, curbMat, 'ring-road-inner-curb');
      ribbon(outerCurbVerts, outerCurbIndices, curbMat, 'ring-road-outer-curb');
      ribbon(innerWalkVerts, innerWalkIndices, sidewalkMat, 'ring-road-inner-walkway');
      ribbon(outerWalkVerts, outerWalkIndices, sidewalkMat, 'ring-road-outer-walkway');
      const apron = [], apronIdx = [], curb = [], curbIdx = [], walk = [], walkIdx = [];
      const point = (vertices, p, lift) => {
        vertices.push(p.x, terrain.height(p.x, p.y) + lift, p.y);
      };
      const face = (vertices, indices, a, b, c) => {
        const [ax, , az] = vertices.slice(a * 3, a * 3 + 3);
        const [bx, , bz] = vertices.slice(b * 3, b * 3 + 3);
        const [cx, , cz] = vertices.slice(c * 3, c * 3 + 3);
        if ((bz - az) * (cx - ax) > (bx - ax) * (cz - az)) indices.push(a, b, c);
        else indices.push(a, c, b);
      };
      const quad = (vertices, indices, a, b, columns) => {
        face(vertices, indices, a, b, a + columns);
        face(vertices, indices, b, b + columns, a + columns);
      };
      for (const {curve, anchor, ringFirst, arrival, median} of corners) {
        const startA = apron.length / 3, startC = curb.length / 3, startW = walk.length / 3;
        point(apron, anchor, 0.09);
        const steps = 16, columns = 5;
        for (let i = 0; i <= steps; i++) {
          const t = i / steps, p = curve.getPoint(t), d = curve.getTangent(t);
          const normal = new T.Vector2(d.y, -d.x);
          const mix = T.MathUtils.smoothstep(ringFirst ? t : 1 - t, 0, 1);
          const curWidth = T.MathUtils.lerp(curbW, arrival ? 0.14 : curbW, mix);
          const walkWidth = T.MathUtils.lerp(median ? 0.28 : walkW, arrival && !median ? 1.19 : 0, mix);
          const curLift = T.MathUtils.lerp(0.055 + curbH, 0.115, mix);
          const edge = p.clone().addScaledVector(normal, curWidth);
          for (let j = 1; j <= columns; j++) point(apron, anchor.clone().lerp(p, j / columns), 0.09);
          point(curb, p, curLift);
          point(curb, edge, curLift);
          for (let j = 0; j <= columns; j++) {
            const f = j / columns;
            point(walk, edge.clone().addScaledVector(normal, walkWidth * f), T.MathUtils.lerp(curLift, 0.1, f));
          }
          if (!i) continue;
          const a = startA + 1 + (i - 1) * columns;
          face(apron, apronIdx, startA, a, a + columns);
          for (let j = 0; j < columns - 1; j++) quad(apron, apronIdx, a + j, a + j + 1, columns);
          const c = startC + (i - 1) * 2, w = startW + (i - 1) * (columns + 1);
          quad(curb, curbIdx, c, c + 1, 2);
          for (let j = 0; j < columns; j++) quad(walk, walkIdx, w + j, w + j + 1, columns + 1);
        }
      }
      if (corners.length) {
        for (const [verts, indices, mat, name] of [
          [apron, apronIdx, asphaltMat, 'ring-junction-asphalt'],
          [curb, curbIdx, curbMat, 'ring-junction-curbs'],
          [walk, walkIdx, sidewalkMat, 'ring-junction-walkways']
        ]) {
          const mesh = ribbon(verts, indices, mat, name);
          mesh.userData.studioPassThrough = mesh.userData.keepInArrivalZone = true;
        }
      }
    }
    // Vạch tim, vạch mép, vạch dừng và vạch qua đường của cả mạng lưới trong một InstancedMesh
    group.add(createMarkingMesh(buildMarkingBoxes(net), whiteLineMat, 'road-markings-instanced'));
    group.userData.junctions = net.junctions.map(j => ({ x: +j.x.toFixed(2), z: +j.z.toFixed(2), arms: j.arms.length, crosswalks: j.arms.filter(a => a.zebra).length }));
    return group;
  }

  // Dựng lại mặt đường + vạch khi danh sách đường thay đổi (Studio vẽ / xóa / undo một con đường xe chạy)
  let lastExtra = [];
  function syncRoadNetwork(extra = lastExtra, force = false) {
    lastExtra = extra;
    const defs = collectRoadDefs(extra);
    const signature = JSON.stringify([defs.map(d => [d.id, d.halfW, d.signature ?? null]), roads?.crossingRoads || []]);
    if (signature === lastSignature && !force) return dynamicGroup; // force: địa hình vừa đổi cao độ, vạch phải đo lại
    lastSignature = signature;
    if (dynamicGroup) {
      roadRoot.remove(dynamicGroup);
      dynamicGroup.traverse(o => o.geometry?.dispose());
    }
    dynamicGroup = buildDynamic(defs);
    roadRoot.add(dynamicGroup);
    return dynamicGroup;
  }
  syncRoadNetwork();
  if (roads) {
    roads.syncRoadNetwork = syncRoadNetwork;
    roads.getJunctions = () => dynamicGroup?.userData.junctions || [];
  }
  const ringPath = roads?.paths?.find(p => p.id === 'road:campus-ring');

  // =========================================================================
  // 2. LẮP ĐẶT TRỌN BỘ MODEL 3D TỪ BỘ ROAD_MODULAR CỦA SẾP
  // =========================================================================
  async function placeProp(id, x, z, rotY = 0, scale = 1.0) {
    const model = await getStudioModelById(id, { scale, addEntrySocket: false });
    if (!model) return null;
    const y = terrain.height(x, z);
    model.position.set(x, y, z);
    model.rotation.y = rotY;
    model.userData.isRoadProp = true;
    model.userData.assetType = id;
    roadRoot.add(model);
    return model;
  }

  // 1. Đã gỡ 2 trạm chờ xe buýt (#069) theo yêu cầu Sếp; đặt hộp thư Mailbox chuẩn phong cách AN PHIM tại vị trí trạm xe bên phải (x=17.5, z=30.2)
  {
    const mb = new T.Group();
    mb.name = 'campus-entrance-mailbox';
    const arch = getArchPalette();
    const stoneMat  = arch?.travertine || sidewalkMat;
    const navyMat   = getSharedMat('prop:mailboxNavy', () => new T.MeshStandardNodeMaterial({ color: 0x1e3a5f, roughness: 0.45, metalness: 0.25 }));
    const orangeMat = arch?.orange || getSharedMat('prop:orange', () => new T.MeshStandardNodeMaterial({ color: 0xe8833a, roughness: 0.42, metalness: 0.15 }));
    const darkMat   = arch?.dark || getSharedMat('prop:dark', () => new T.MeshStandardNodeMaterial({ color: 0x111827, roughness: 0.65 }));
    const redMat    = getSharedMat('prop:mailboxRed', () => new T.MeshStandardNodeMaterial({ color: 0xdc2626, roughness: 0.45 }));
    const whiteMat  = arch?.hvacMetal || getSharedMat('prop:white', () => new T.MeshStandardNodeMaterial({ color: 0xf8fafc, roughness: 0.50 }));

    const addPart = (geo, mat, px, py, pz, rx = 0, ry = 0, rz = 0) => {
      const m = new T.Mesh(geo, mat);
      m.position.set(px, py, pz);
      m.rotation.set(rx, ry, rz);
      m.castShadow = m.receiveShadow = true;
      m.userData.keepInArrivalZone = true;
      mb.add(m);
      return m;
    };

    // Bệ đá vỉa hè + chân đế vững chắc
    addPart(new T.BoxGeometry(1.55, 0.14, 1.35), stoneMat, 0, 0.07, 0);
    // 4 chân trụ ngắn nâng thân thùng thư
    for (const sx of [-0.36, 0.36]) {
      for (const sz of [-0.30, 0.30]) {
        addPart(new T.BoxGeometry(0.14, 0.28, 0.14), darkMat, sx, 0.26, sz);
      }
    }
    // Thân hộp thư xanh navy chuẩn bưu điện
    addPart(new T.BoxGeometry(1.06, 1.18, 0.88), navyMat, 0, 0.96, 0);
    // Vòm mái tròn cổ điển phía trên hộp thư
    addPart(new T.CylinderGeometry(0.44, 0.44, 1.08, 16, 1, false, 0, Math.PI), navyMat, 0, 1.55, 0, 0, Math.PI / 2, Math.PI / 2);
    // Viền cam thương hiệu AN PHIM ngang thân hộp thư
    addPart(new T.BoxGeometry(1.10, 0.14, 0.92), orangeMat, 0, 0.72, 0);
    // Khe bỏ thư phía trước (+Z) có nắp che mưa & khe đen
    addPart(new T.BoxGeometry(0.76, 0.22, 0.12), whiteMat, 0, 1.28, 0.46);
    addPart(new T.BoxGeometry(0.62, 0.07, 0.06), darkMat, 0, 1.28, 0.51);
    addPart(new T.BoxGeometry(0.80, 0.06, 0.18), orangeMat, 0, 1.40, 0.48, 0.22, 0, 0);
    // Lá cờ báo thư đỏ gắn bên hông phải (+X)
    addPart(new T.BoxGeometry(0.06, 0.42, 0.06), redMat, 0.57, 1.32, 0.12);
    addPart(new T.BoxGeometry(0.06, 0.16, 0.24), redMat, 0.57, 1.48, 0.22);

    // Bảng chữ "MAIL" rõ nét mặt trước
    const cv = document.createElement('canvas');
    cv.width = 256; cv.height = 96;
    const ctx = cv.getContext('2d');
    ctx.fillStyle = '#1e3a5f';
    ctx.fillRect(0, 0, 256, 96);
    ctx.fillStyle = '#fff8e7';
    ctx.font = 'bold 62px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('MAIL', 128, 50);
    const tex = new T.CanvasTexture(cv);
    tex.colorSpace = T.SRGBColorSpace;
    const badge = addPart(new T.PlaneGeometry(0.72, 0.27), new T.MeshBasicMaterial({ map: tex, toneMapped: false }), 0, 0.98, 0.455);
    badge.castShadow = false;

    const mx = 17.5, mz = 30.2;
    mb.position.set(mx, terrain.height(mx, mz), mz);
    mb.userData.isRoadProp = true;
    mb.userData.keepInArrivalZone = true;
    batchStaticGroup(mb);
    mb.traverse(o => { if (o.isMesh) o.userData.keepInArrivalZone = true; });
    roadRoot.add(mb);
  }

  // 2. HỆ THỐNG ĐÈN ĐƯỜNG ĐỐI XỨNG CAMPUS (SYMMETRIC PAIRED BOULEVARD LAMPS) DÙNG INSTANCEDMESH
  // - Đặt đối xứng hai bên (mép trong & mép ngoài) dọc các tuyến thẳng của đường vành đai Campus,
  //   kiểm tra hình học thực tế so với MỌI lòng đường, nhánh rẽ và giao lộ (junctions) để KHÔNG BAO GIỜ mọc giữa đường hay đè lên vạch ngựa vằn!
  const lanternLampData = [];
  const allRoadSamples = [];
  for (const def of collectRoadDefs([])) {
    if (!def?.curve) continue;
    const len = def.curve.getLength();
    const steps = Math.max(16, Math.ceil(len / 2.2));
    const pts = [];
    for (let s = 0; s <= steps; s++) pts.push(def.curve.getPointAt(s / steps));
    allRoadSamples.push({ id: def.id, halfW: def.halfW || halfW, pts });
  }
  const activeJunctions = dynamicGroup?.userData?.junctions || [];
  const isClearOfAllRoadsAndJunctions = (x, z, allowRingMargin = true) => {
    // 1. Tránh vùng cổng chữ U HQ & tất cả tâm ngã ba/ngã tư thực tế (chừa sạch vạch ngựa vằn & bán kính cua!)
    if (Math.abs(x) < 13.5 && z > 14.0 && z < 41.0) return false;
    if (x < -44.0 && z > 2.0 && z < 28.0) return false; // Giao lộ nhánh Tây (Clevergroup/K87K)
    if (x > 44.0 && z > -16.0 && z < 18.0) return false; // Giao lộ nhánh Đông (VistaX/9KOLOR)
    if (Math.abs(x) < 12.0 && z < -34.0) return false; // Giao lộ nhánh Bắc
    for (const j of activeJunctions) {
      if (Math.hypot(x - j.x, z - j.z) < 12.5) return false;
    }
    // 2. Kiểm tra khoảng cách hình học thực tế tới MỌI tuyến đường nhựa (không bao giờ cắm cột lên lòng đường/bó vỉa!)
    for (const rd of allRoadSamples) {
      const clearR = rd.halfW + (allowRingMargin && rd.id === 'road:campus-ring' ? 0.95 : 1.55);
      for (let k = 0; k < rd.pts.length - 1; k++) {
        const a = rd.pts[k], b = rd.pts[k + 1];
        const dx = b.x - a.x, dz = b.z - a.z, l2 = dx * dx + dz * dz || 1;
        const t = T.MathUtils.clamp(((x - a.x) * dx + (z - a.z) * dz) / l2, 0, 1);
        if (Math.hypot(x - (a.x + t * dx), z - (a.z + t * dz)) < clearR) return false;
      }
    }
    // 3. Kiểm tra đường nhánh/đường quận của world-landscape (nếu có)
    if (terrain.world?.onRoad?.(x, z, 4.6)) return false;
    // 4. Không đặt 2 cột đèn dính sát nhau (< 8.5m)
    for (const prev of lanternLampData) {
      if (Math.hypot(x - prev.x, z - prev.z) < 8.5) return false;
    }
    return true;
  };
  if (ringPath && ringPath.curve) {
    const curve = ringPath.curve;
    const totalLen = curve.getLength();
    const pairCount = Math.round(totalLen / 22); // Khoảng cách ~22m mỗi cặp đối xứng
    const outerOffset = 5.55;
    const innerOffset = 5.55;

    for (let i = 0; i < pairCount; i++) {
      const t = (i + 0.5) / pairCount;
      const p = curve.getPointAt(t);
      const d = curve.getTangentAt(Math.min(0.999999, t));
      const nx = -d.z, nz = d.x;

      // Cột mép ngoài (-n) hướng vào lòng đường
      const ox = p.x - nx * outerOffset;
      const oz = p.z - nz * outerOffset;
      if (isClearOfAllRoadsAndJunctions(ox, oz)) {
        lanternLampData.push({ x: ox, y: terrain.height(ox, oz), z: oz, rotY: Math.atan2(nx, nz) });
      }
      // Cột mép trong (+n) đối xứng qua mặt đường
      const ix = p.x + nx * innerOffset;
      const iz = p.z + nz * innerOffset;
      if (isClearOfAllRoadsAndJunctions(ix, iz)) {
        lanternLampData.push({ x: ix, y: terrain.height(ix, iz), z: iz, rotY: Math.atan2(-nx, -nz) });
      }
    }

    // Cặp đèn đối xứng hai bên lối vào chữ U HQ (đã gỡ 4 cột đèn tọa độ cứng cũ nằm giữa ngã ba Tây!)
    const hqSymmetricLamps = [
      { x: -13.2, z: 30.8, rotY: 0 },
      { x:  13.2, z: 30.8, rotY: 0 },
      { x: -11.4, z: 20.5, rotY: Math.PI / 2 },
      { x:  11.4, z: 20.5, rotY: -Math.PI / 2 }
    ];
    for (const vl of hqSymmetricLamps) {
      lanternLampData.push({ x: vl.x, y: terrain.height(vl.x, vl.z), z: vl.z, rotY: vl.rotY });
    }
  }

  if (lanternLampData.length > 0) {
    const arch = getArchPalette();
    const sharedNature = getSharedNatureMaterials();
    const lampPoleMat = arch?.dark || getSharedMat('prop:lampPole', () => new T.MeshStandardNodeMaterial({ color: 0x1e293b, roughness: 0.45, metalness: 0.75 }));
    const lampGlowMat = arch?.warmLamp || sharedNature.warmLamp;
    const lampCapMat  = lampPoleMat;

    // 1. Thân cột đèn mảnh cao 3.2m
    const poleGeo = new T.CylinderGeometry(0.065, 0.085, 3.2, 8);
    const poleInst = new T.InstancedMesh(poleGeo, lampPoleMat, lanternLampData.length);
    poleInst.name = 'campus-lamp-poles-instanced';
    poleInst.castShadow = true;
    poleInst.receiveShadow = true;

    // 2. Đầu đèn lồng ấm áp cao 0.45m
    const headGeo = new T.BoxGeometry(0.32, 0.42, 0.32);
    const headInst = new T.InstancedMesh(headGeo, lampGlowMat, lanternLampData.length);
    headInst.name = 'campus-lamp-heads-instanced';
    headInst.castShadow = false; // Tắt shadow để tối ưu hiệu năng
    headInst.receiveShadow = false;

    // 3. Mái chóp đèn lồng
    const capGeo = new T.ConeGeometry(0.28, 0.18, 4);
    const capInst = new T.InstancedMesh(capGeo, lampCapMat, lanternLampData.length);
    capInst.name = 'campus-lamp-caps-instanced';
    capInst.castShadow = false;
    capInst.receiveShadow = true;

    const dummy = new T.Object3D();
    for (let i = 0; i < lanternLampData.length; i++) {
      const l = lanternLampData[i];

      // Pole
      dummy.position.set(l.x, l.y + 1.6, l.z);
      dummy.rotation.set(0, l.rotY, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      poleInst.setMatrixAt(i, dummy.matrix);

      // Lantern Head
      dummy.position.set(l.x, l.y + 3.2 + 0.21, l.z);
      dummy.updateMatrix();
      headInst.setMatrixAt(i, dummy.matrix);

      // Lantern Cap
      dummy.position.set(l.x, l.y + 3.2 + 0.42 + 0.09, l.z);
      dummy.rotation.set(0, l.rotY + Math.PI / 4, 0);
      dummy.updateMatrix();
      capInst.setMatrixAt(i, dummy.matrix);
    }

    poleInst.instanceMatrix.needsUpdate = true;
    headInst.instanceMatrix.needsUpdate = true;
    capInst.instanceMatrix.needsUpdate = true;
    poleInst.computeBoundingSphere();
    headInst.computeBoundingSphere();
    capInst.computeBoundingSphere();

    roadRoot.add(poleInst);
    roadRoot.add(headInst);
    roadRoot.add(capInst);

    // Upgrade placeholder cylinder poles with curated Warehouse GLB streetlamps:
    // - Boulevard Ring: #059 (Arc Light cần vòm hiện đại, fallback #123 -> bundled streetLight.glb)
    // - HQ Gate & Inner Paths: #122 (Đèn công viên cần cong bóng cầu vàng, fallback #061 -> bundled streetLight.glb)
    // Attach a dedicated `userData.nightLamp = true` bulb mesh at every lamp head so day-night.js
    // lights up every boulevard & HQ lamp with warm emissive glow, camera-facing halo, and ground light pool at night!
    const glbStreetFurniture = new T.Group();
    glbStreetFurniture.name = 'campus-glb-lamps-and-traffic-lights';
    roadRoot.add(glbStreetFurniture);
    const loadGLBProto = (url) => new Promise(resolve => {
      new GLTFLoader().load(url, gltf => {
        if (!gltf?.scene) return resolve(null);
        const root = new T.Group();
        const inner = gltf.scene;
        inner.updateMatrixWorld(true);
        const b = new T.Box3().setFromObject(inner);
        const c = b.getCenter(new T.Vector3());
        inner.position.set(-c.x, -b.min.y, -c.z);
        root.add(inner);
        resolve(root);
      }, undefined, () => resolve(null));
    });

    // Invisible anchor material for street-lamp heads: 100% hidden by day (never protrudes out of GLB shades/globes!)
    // while day-night.js still reads its position to place the night halo & terrain-draped light pool accurately.
    const nightBulbMat = new T.MeshStandardMaterial({
      color: 0xfff8e7,
      emissive: 0xffd28a,
      emissiveIntensity: 0,
      roughness: 0.2,
      transparent: true,
      opacity: 0,
      depthWrite: false
    });
    nightBulbMat.userData.nightLamp = true;
    const bulbGeo = new T.SphereGeometry(0.08, 6, 6);

    // Find the REAL luminaire of a normalized lamp prototype (not just "the top 15%", which for a crook / arc lamp is the
    // empty middle of the arch and left a white bulb floating in mid-air). The luminaire is the part of the upper lamp
    // that reaches furthest out from the pole axis (the hanging globe / arc head). Straight lamps fall back to the top.
    const attachNightBulb = (proto, targetH) => {
      if (!proto) return null;
      proto.updateMatrixWorld(true);
      const fullBox = new T.Box3().setFromObject(proto);
      const h = fullBox.getSize(new T.Vector3()).y || 1;
      proto.scale.multiplyScalar(targetH / h);
      proto.updateMatrixWorld(true);

      const scaledBox = new T.Box3().setFromObject(proto);
      const H = scaledBox.max.y - scaledBox.min.y;
      const v = new T.Vector3();
      // 1. Pole axis = centre of the bottom 12% of the lamp
      const baseBox = new T.Box3();
      const meshes = [];
      proto.traverse(o => {
        if (!o.isMesh || !o.geometry?.attributes?.position) return;
        o.castShadow = true;
        o.receiveShadow = true;
        meshes.push(o);
        const pos = o.geometry.attributes.position;
        for (let i = 0; i < pos.count; i++) {
          v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
          if (v.y <= scaledBox.min.y + H * 0.12) baseBox.expandByPoint(v);
        }
      });
      const axis = baseBox.isEmpty() ? new T.Vector3() : baseBox.getCenter(new T.Vector3());
      let headCenter, headMeshes = [];
      // 2a. First check if the GLB has a dedicated warm-colored globe/glass shade mesh (e.g. #122 orange hanging globe)
      const globeMeshes = [];
      const globeBox = new T.Box3();
      for (const o of meshes) {
        const src = Array.isArray(o.material) ? null : o.material;
        if (!src || !src.isMeshStandardMaterial) continue;
        const c = src.color;
        const isWarmGlobe = (c.r > 0.55 && c.g > 0.22 && (c.r - c.b) > 0.22);
        const isNamedLamp = /globe|bulb|glass|shade|lantern|light/i.test(o.name || '');
        if (isWarmGlobe || isNamedLamp) {
          globeMeshes.push(o);
          globeBox.expandByObject(o);
        }
      }
      if (globeMeshes.length && !globeBox.isEmpty()) {
        headMeshes = globeMeshes;
        headCenter = globeBox.getCenter(new T.Vector3());
      } else {
        // 2b. Furthest horizontal reach in the upper 45% of the lamp
        let maxR = 0;
        for (const o of meshes) {
          const pos = o.geometry.attributes.position;
          for (let i = 0; i < pos.count; i++) {
            v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
            if (v.y < scaledBox.min.y + H * 0.55) continue;
            maxR = Math.max(maxR, Math.hypot(v.x - axis.x, v.z - axis.z));
          }
        }
        if (maxR > 0.35) {
          // Overhanging lamp: the head is everything (upper half) within 0.32 m of that furthest reach
          const headBox = new T.Box3();
          for (const o of meshes) {
            const pos = o.geometry.attributes.position;
            let hits = 0;
            for (let i = 0; i < pos.count; i++) {
              v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
              if (v.y < scaledBox.min.y + H * 0.45) continue;
              if (Math.hypot(v.x - axis.x, v.z - axis.z) >= maxR - 0.32) { headBox.expandByPoint(v); hits++; }
            }
            if (hits > pos.count * 0.5) headMeshes.push(o);
          }
          headCenter = headBox.getCenter(new T.Vector3());
        } else {
          const topBox = new T.Box3();
          const yThresh = scaledBox.min.y + H * 0.84;
          for (const o of meshes) {
            const pos = o.geometry.attributes.position;
            for (let i = 0; i < pos.count; i++) {
              v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
              if (v.y >= yThresh) topBox.expandByPoint(v);
            }
          }
          headCenter = topBox.isEmpty() ? new T.Vector3(axis.x, scaledBox.max.y - 0.22, axis.z) : topBox.getCenter(new T.Vector3());
          headCenter.y -= 0.14;
        }
      }
      // 3. Make the actual globe / shade glow after dark (warm emissive of its own colour, off by day)
      const makeGlowMat = src => {
        if (!src || !src.isMeshStandardMaterial) return src;
        const c = src.color;
        const isWarm = (c.r > 0.55 && c.g > 0.22 && (c.r - c.b) > 0.22);
        const lum = c.r * 0.299 + c.g * 0.587 + c.b * 0.114;
        if (!isWarm && lum < 0.18) return src;
        const glow = src.clone();
        glow.emissive = c.clone().lerp(new T.Color(0xffd28a), 0.38);
        glow.emissiveIntensity = 0;
        glow.userData = {...(src.userData || {}), nightLamp: true};
        return glow;
      };
      // Also check multi-material meshes across the whole prototype for warm orange/amber globes (like #122)
      for (const o of meshes) {
        if (Array.isArray(o.material)) {
          let changed = false;
          const nextMats = o.material.map(m => {
            if (m?.isMeshStandardMaterial && m.color.r > 0.55 && m.color.g > 0.22 && (m.color.r - m.color.b) > 0.22) {
              changed = true;
              return makeGlowMat(m);
            }
            return m;
          });
          if (changed) o.material = nextMats;
        }
      }
      for (const o of headMeshes) {
        if (Array.isArray(o.material)) continue;
        o.material = makeGlowMat(o.material);
      }
      // For overhanging crook lamps (#122) where the globe hangs below the arch bend, anchor halo cleanly at globe center
      if (!globeMeshes.length && headMeshes.length) {
        headCenter.y -= 0.18;
      }
      const wrapper = new T.Group();
      wrapper.add(proto);
      const bulb = new T.Mesh(bulbGeo, nightBulbMat);
      bulb.name = 'street-lamp-head';
      bulb.position.set(headCenter.x, Math.max(0.5, headCenter.y), headCenter.z);
      bulb.castShadow = false;
      bulb.userData.noBatch = true; // day-night.js cần từng bóng đèn riêng để đặt quầng sáng ban đêm
      wrapper.add(bulb);
      return wrapper;
    };

    roadRoot.userData.startGlbUpgrade = () => {
      if (roadRoot.userData._glbStarted) return;
      roadRoot.userData._glbStarted = true;
      // Avoid downloading the 66.6MB neighbourhood_city_modular_lowpoly.glb pack just for 1 lamp!
      // Both #123 (boulevard black streetlamp) & #122 (park globe lamp) share the tiny 2.9MB maha_props.glb pack.
      Promise.all([
        getStudioModelById('#123', { addEntrySocket: false }),
        getStudioModelById('#122', { addEntrySocket: false }),
        loadGLBProto('./assets/city-pack/streetLight.glb'),
        loadGLBProto('./models/kit/traffic_light_2.glb')
      ]).then(([boulevardGlb, parkGlb, bundledLamp, trafficLight]) => {
        const normalizeTraffic = (proto, targetH) => {
          if (!proto) return null;
          proto.updateMatrixWorld(true);
          const box = new T.Box3().setFromObject(proto);
          const h = box.getSize(new T.Vector3()).y || 1;
          proto.scale.multiplyScalar(targetH / h);
          proto.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
          return proto;
        };
        const blProto = attachNightBulb(boulevardGlb || bundledLamp, 4.6);
        const plProto = attachNightBulb(parkGlb || (bundledLamp ? bundledLamp.clone(true) : null), 3.9);
        const tlProto = normalizeTraffic(trafficLight, 4.8);
        if (!blProto && !plProto) return;

        for (let i = 0; i < lanternLampData.length; i++) {
          const l = lanternLampData[i];
          const isHQGate = Math.abs(l.x) < 15.0 && l.z > 18.0 && l.z < 33.0;
          const proto = (isHQGate && plProto) ? plProto : (blProto || plProto);
          if (!proto) continue;
          const inst = proto.clone(true);
          inst.position.set(l.x, l.y, l.z);
          inst.rotation.y = l.rotY;
          glbStreetFurniture.add(inst);
        }

        // Symmetric Traffic Lights at main Campus Ring gateway & VistaX west junction (with glowing green/red lenses)
        if (tlProto) {
          const greenLensMat = new T.MeshStandardMaterial({ color: 0x34d399, emissive: 0x10b981, emissiveIntensity: 1.8, roughness: 0.2 });
          const redLensMat = new T.MeshStandardMaterial({ color: 0xf87171, emissive: 0xef4444, emissiveIntensity: 1.6, roughness: 0.2 });
          const lensGeo = new T.SphereGeometry(0.085, 8, 8);
          const trafficPlacements = [
            { x: -12.6, z: 40.8, rotY: Math.PI, green: true },
            { x:  12.6, z: 40.8, rotY: Math.PI, green: true },
            { x: -47.0, z: 19.6, rotY: -Math.PI / 2, green: false },
            { x: -47.0, z: 10.4, rotY: -Math.PI / 2, green: false }
          ];
          for (const tp of trafficPlacements) {
            const tl = tlProto.clone(true);
            tl.position.set(tp.x, terrain.height(tp.x, tp.z), tp.z);
            tl.rotation.y = tp.rotY;
            const lens = new T.Mesh(lensGeo, tp.green ? greenLensMat : redLensMat);
            lens.position.set(0, tp.green ? 3.85 : 4.25, 0.28);
            lens.userData.noBatch = true;
            tl.add(lens);
            glbStreetFurniture.add(tl);
          }
        }

        // Gộp các cột đèn/đèn giao thông tĩnh theo vật liệu: hàng trăm lượt vẽ còn vài lượt (bóng đèn giữ riêng).
        batchStaticGroup(glbStreetFurniture);

        // Hide simple placeholder cylinders once real GLB models are mounted
        poleInst.visible = false;
        headInst.visible = false;
        capInst.visible = false;
        window.markShadowsDirty?.();
        window.requestRender?.();
      }).catch(() => {});

      // 4. Biển báo giới hạn tốc độ 100 km/h (#146) lùi an toàn ngoài vỉa hè (non-blocking post-first-frame!)
      placeProp('#146', -9.0, 29.5, 0, 1.0).then(() => window.requestRender?.()).catch(() => {});
    };
  }

  // =========================================================================
  // 3. HÀNG RÀO THẤP & HÀNG CÂY DỌC MÉP ĐƯỜNG ĐÔNG (EAST VERGE INSTANCED BUFFER)
  // =========================================================================
  const fencePosts = [];
  const fenceRails = [];

  const postMat = new T.MeshStandardMaterial({ color: 0xdfd9cb, roughness: 0.8 }); // Cọc rào đá kem kiến trúc
  const railMat = new T.MeshStandardMaterial({ color: 0xb5ad98, roughness: 0.75 }); // Thanh rào ngang

  const fenceX = 52.1;
  const zStart = -34.0, zEnd = 10.0, postStep = 2.4;

  for (let z = zStart; z <= zEnd; z += postStep) {
    const y = terrain.height(fenceX, z);
    fencePosts.push({ x: fenceX, y, z, w: 0.14, h: 0.65, d: 0.14 });
    if (z + postStep <= zEnd) {
      const nextY = terrain.height(fenceX, z + postStep);
      fenceRails.push({
        x: fenceX,
        y: (y + nextY) / 2 + 0.38,
        z: z + postStep / 2,
        w: 0.07,
        h: 0.08,
        d: postStep
      });
    }
  }

  // Instanced Posts
  if (fencePosts.length > 0) {
    const postGeo = new T.BoxGeometry(1, 1, 1);
    const postMesh = new T.InstancedMesh(postGeo, postMat, fencePosts.length);
    postMesh.name = 'east-fence-posts-instanced';
    postMesh.castShadow = false;
    postMesh.receiveShadow = true;
    const dummy = new T.Object3D();
    for (let i = 0; i < fencePosts.length; i++) {
      const p = fencePosts[i];
      dummy.position.set(p.x, p.y + p.h / 2, p.z);
      dummy.scale.set(p.w, p.h, p.d);
      dummy.rotation.set(0, 0, 0);
      dummy.updateMatrix();
      postMesh.setMatrixAt(i, dummy.matrix);
    }
    postMesh.instanceMatrix.needsUpdate = true;
    postMesh.computeBoundingSphere();
    roadRoot.add(postMesh);
  }

  // Instanced Rails
  if (fenceRails.length > 0) {
    const railGeo = new T.BoxGeometry(1, 1, 1);
    const railMesh = new T.InstancedMesh(railGeo, railMat, fenceRails.length);
    railMesh.name = 'east-fence-rails-instanced';
    railMesh.castShadow = false;
    railMesh.receiveShadow = true;
    const dummy = new T.Object3D();
    for (let i = 0; i < fenceRails.length; i++) {
      const r = fenceRails[i];
      dummy.position.set(r.x, r.y, r.z);
      dummy.scale.set(r.w, r.h, r.d);
      dummy.rotation.set(0, 0, 0);
      dummy.updateMatrix();
      railMesh.setMatrixAt(i, dummy.matrix);
    }
    railMesh.instanceMatrix.needsUpdate = true;
    railMesh.computeBoundingSphere();
    roadRoot.add(railMesh);
  }

  return roadRoot;
}
