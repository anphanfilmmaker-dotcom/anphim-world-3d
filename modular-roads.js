import * as T from 'three';
import { GLTFLoader } from './vendor/GLTFLoader.js';
import { getStudioModelById } from './asset-pack-extractor.js?rev=147';
import { analyseRoadNetwork, sideOpenings, isInside, buildMarkingBoxes, createMarkingMesh } from './road-markings.js?rev=11';
import { junctionReturns, roadAsphaltColor, RING_ASPHALT_LIFT, RING_SURFACE_HALF_WIDTH } from './road-surfaces.js?rev=2';
import { APPROACH_CURB_WIDTH } from './district-approach.js';
import { applyStoneGrain } from './paving-pattern.js?rev=11';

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

  // --- VẬT LIỆU CHUẨN ĐÔ THỊ ---
  const asphaltMat   = applyStoneGrain(
    new T.MeshStandardMaterial({ color: roadAsphaltColor(terrain), roughness: 0.86 }),
    0.75
  ); // Mặt đường nhựa đồng nhất với đường chữ U & đường nối các quận
  const whiteLineMat  = new T.MeshBasicMaterial({ color: 0xf8fafc, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6 });                    // Vạch sơn trắng mép đường & zebra
  const curbMat       = new T.MeshStandardMaterial({ color: 0xb4bcc6, roughness: 0.78 }); // Bó vỉa bê tông đô thị
  const sidewalkMat   = new T.MeshStandardMaterial({ color: 0xd9d4c8, roughness: 0.85 }); // Vỉa hè đá kem ấm áp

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
  const shoulderOverlap = 0.25, overlapDrop = 0.01;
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
    let districtEdgeOpenings;
    if (ring) {
      const curve = ring.curve, len = ring.len, steps = Math.ceil(len / 0.34);
      const corners = junctionReturns(net, ring);
      const cornerCuts = (side, returns = corners) => returns.filter(c => c.ringSide === side)
        .map(c => [Math.min(c.ringStart, c.ringEnd), Math.max(c.ringStart, c.ringEnd)]);
      const districtReturns = corners.filter(c => c.approachSidewalk != null);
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
      const crossed = (s, side, offsets) => {
        if (!crossers.length) return false;
        const p = curve.getPointAt(s / len), d = curve.getTangentAt(s / len);
        return offsets.some(o => covered(p.x - d.z * o * side, p.z + d.x * o * side));
      };
      const curbOffsets = [halfW, halfW + curbW + walkW];
      districtEdgeOpenings = (road, side, offset) => {
        if (road !== ring) return [];
        const cuts = cornerCuts(side, districtReturns), offsets = [offset];
        for (let i = 0; i < N; i++) {
          const a = stations[i], b = stations[i + 1];
          if (crossed((a + b) / 2, side, offsets)) cuts.push([a, b]);
        }
        return cuts;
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
          roadVerts.push(vx, terrain.height(vx, vz) + RING_ASPHALT_LIFT, vz);
        }

        const curbLift = RING_ASPHALT_LIFT + curbH;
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
          if (!crossed(middle, -1, curbOffsets) && !isInside(openOut, ring, middle)) {
            outerCurbIndices.push(k, k + 2, k + 1, k + 1, k + 2, k + 3);
            outerWalkIndices.push(k, k + 2, k + 1, k + 1, k + 2, k + 3);
          }
          if (!crossed(middle, 1, curbOffsets) && !isInside(openIn, ring, middle)) {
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
      for (const {curve, anchor, ringFirst, arrival, median, approachSidewalk} of corners) {
        const startA = apron.length / 3, startC = curb.length / 3, startW = walk.length / 3;
        point(apron, anchor, 0.09);
        const steps = 16, columns = 5;
        for (let i = 0; i <= steps; i++) {
          const t = i / steps, p = curve.getPoint(t), d = curve.getTangent(t);
          const normal = new T.Vector2(d.y, -d.x);
          const mix = T.MathUtils.smoothstep(ringFirst ? t : 1 - t, 0, 1);
          const branchCurb = arrival ? 0.14 : approachSidewalk != null ? APPROACH_CURB_WIDTH : curbW;
          const branchWalk = arrival && !median ? 1.19 : approachSidewalk != null ? approachSidewalk - branchCurb : 0;
          const curWidth = T.MathUtils.lerp(curbW, branchCurb, mix);
          const walkWidth = T.MathUtils.lerp(median ? 0.28 : walkW, branchWalk, mix);
          const end = approachSidewalk == null ? 0 : i === 0 ? -1 : i === steps ? 1 : 0;
          const shoulder = p.clone().addScaledVector(d, end * shoulderOverlap);
          const drop = end ? overlapDrop : 0;
          const curLift = T.MathUtils.lerp(RING_ASPHALT_LIFT + curbH, 0.115, mix) - drop;
          const edge = shoulder.clone().addScaledVector(normal, curWidth);
          for (let j = 1; j <= columns; j++) point(apron, anchor.clone().lerp(p, j / columns), 0.09);
          point(curb, shoulder, curLift);
          point(curb, edge, curLift);
          for (let j = 0; j <= columns; j++) {
            const f = j / columns;
            point(walk, edge.clone().addScaledVector(normal, walkWidth * f), T.MathUtils.lerp(curLift, 0.1 - drop, f));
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
    group.add(createMarkingMesh(buildMarkingBoxes(net, districtEdgeOpenings), whiteLineMat, 'road-markings-instanced'));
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
    const stoneMat = new T.MeshStandardMaterial({ color: 0xe6decb, roughness: 0.85 });
    const navyMat  = new T.MeshStandardMaterial({ color: 0x1e3a5f, roughness: 0.45, metalness: 0.25 });
    const orangeMat = new T.MeshStandardMaterial({ color: 0xe8833a, roughness: 0.42, metalness: 0.15 });
    const darkMat  = new T.MeshStandardMaterial({ color: 0x111827, roughness: 0.65 });
    const redMat   = new T.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.45 });
    const whiteMat = new T.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.50 });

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
    roadRoot.add(mb);
  }

  // 2. HỆ THỐNG ĐÈN ĐƯỜNG ĐỐI XỨNG CAMPUS (SYMMETRIC PAIRED BOULEVARD LAMPS) DÙNG INSTANCEDMESH
  // - Đặt đối xứng hai bên (mép trong & mép ngoài) dọc các tuyến thẳng của đường vành đai Campus,
  //   tự động chừa các cửa ngã rẽ & cổng chữ U, kèm cặp đèn đối xứng hai bên lối vào sảnh HQ.
  const lanternLampData = [];
  const isClearOfBranches = (x, z) => {
    // Tránh các ngã rẽ ra quận / VistaX / cổng chữ U HQ
    if (Math.abs(x) < 13.5 && z > 14.0 && z < 41.0) return false; // Cổng chữ U HQ
    if (x < -46.0 && z > 8.0 && z < 23.0) return false; // Nhánh VistaX Tây
    if (x > 46.0 && z > -14.0 && z < 16.0) return false; // Nhánh Đông
    if (Math.abs(x) < 10.0 && z < -36.0) return false; // Ngã rẽ Bắc
    return true;
  };
  if (ringPath && ringPath.curve) {
    const curve = ringPath.curve;
    const totalLen = curve.getLength();
    const pairCount = Math.round(totalLen / 22); // Khoảng cách ~22m mỗi cặp đối xứng
    const outerOffset = 5.45;
    const innerOffset = 5.45;

    for (let i = 0; i < pairCount; i++) {
      const t = (i + 0.5) / pairCount;
      const p = curve.getPointAt(t);
      const d = curve.getTangentAt(Math.min(0.999999, t));
      const nx = -d.z, nz = d.x;

      // Cột mép ngoài (-n) hướng vào lòng đường
      const ox = p.x - nx * outerOffset;
      const oz = p.z - nz * outerOffset;
      if (isClearOfBranches(ox, oz)) {
        lanternLampData.push({ x: ox, y: terrain.height(ox, oz), z: oz, rotY: Math.atan2(nx, nz) });
      }
      // Cột mép trong (+n) đối xứng qua mặt đường
      const ix = p.x + nx * innerOffset;
      const iz = p.z + nz * innerOffset;
      if (isClearOfBranches(ix, iz)) {
        lanternLampData.push({ x: ix, y: terrain.height(ix, iz), z: iz, rotY: Math.atan2(-nx, -nz) });
      }
    }

    // Cặp đèn đối xứng hai bên sảnh & lối vào chữ U HQ
    const hqSymmetricLamps = [
      { x: -13.2, z: 30.8, rotY: 0 },
      { x:  13.2, z: 30.8, rotY: 0 },
      { x: -11.4, z: 20.5, rotY: Math.PI / 2 },
      { x:  11.4, z: 20.5, rotY: -Math.PI / 2 },
      { x: -55.0, z: 15.0 + 4.0, rotY: Math.PI },
      { x: -59.5, z: 15.0 + 4.0, rotY: Math.PI },
      { x: -55.0, z: 15.0 - 4.0, rotY: 0 },
      { x: -59.5, z: 15.0 - 4.0, rotY: 0 }
    ];
    for (const vl of hqSymmetricLamps) {
      lanternLampData.push({ x: vl.x, y: terrain.height(vl.x, vl.z), z: vl.z, rotY: vl.rotY });
    }
  }

  if (lanternLampData.length > 0) {
    const lampPoleMat = new T.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.45, metalness: 0.75 });
    const lampGlowMat = new T.MeshStandardMaterial({
      color: 0xffedd5,
      emissive: 0xffd188,
      emissiveIntensity: 0.65,
      roughness: 0.3
    });
    const lampCapMat = new T.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.5, metalness: 0.8 });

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

    const nightBulbMat = new T.MeshStandardMaterial({
      color: 0xfff8e7,
      emissive: 0xffd28a,
      emissiveIntensity: 0.35,
      roughness: 0.2,
    });
    nightBulbMat.userData.nightLamp = true;
    const bulbGeo = new T.SphereGeometry(0.14, 10, 8);

    // Find the overhang head position at the top 15% of a normalized lamp prototype
    const attachNightBulb = (proto, targetH) => {
      if (!proto) return null;
      proto.updateMatrixWorld(true);
      const fullBox = new T.Box3().setFromObject(proto);
      const h = fullBox.getSize(new T.Vector3()).y || 1;
      proto.scale.multiplyScalar(targetH / h);
      proto.updateMatrixWorld(true);

      const scaledBox = new T.Box3().setFromObject(proto);
      const yThresh = scaledBox.min.y + (scaledBox.max.y - scaledBox.min.y) * 0.84;
      const topBox = new T.Box3();
      const v = new T.Vector3();
      proto.traverse(o => {
        if (!o.isMesh) return;
        o.castShadow = true;
        o.receiveShadow = true;
        const pos = o.geometry?.attributes?.position;
        if (!pos) return;
        for (let i = 0; i < pos.count; i++) {
          v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
          if (v.y >= yThresh) topBox.expandByPoint(v);
        }
      });
      const headCenter = topBox.isEmpty()
        ? new T.Vector3(0, scaledBox.max.y - 0.22, 0)
        : topBox.getCenter(new T.Vector3());
      const bulb = new T.Mesh(bulbGeo, nightBulbMat);
      bulb.name = 'street-lamp-head';
      // Place bulb just under the luminaire cap so halo & ground pool align cleanly with the overhang
      bulb.position.set(headCenter.x, Math.max(0.5, headCenter.y - 0.14), headCenter.z);
      bulb.castShadow = false;
      proto.add(bulb);
      return proto;
    };

    Promise.all([
      getStudioModelById('#059', { addEntrySocket: false }).then(m => m || getStudioModelById('#123', { addEntrySocket: false })),
      getStudioModelById('#122', { addEntrySocket: false }).then(m => m || getStudioModelById('#061', { addEntrySocket: false })),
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
          tl.add(lens);
          glbStreetFurniture.add(tl);
        }
      }

      // Hide simple placeholder cylinders once real GLB models are mounted
      poleInst.visible = false;
      headInst.visible = false;
      capInst.visible = false;
    }).catch(() => {});
  }

  // 4. Biển báo giới hạn tốc độ 100 km/h (#146) lùi an toàn ngoài vỉa hè
  await placeProp('#146', -9.0, 29.5, 0, 1.0);

  // =========================================================================
  // 3. HÀNG RÀO THẤP & HÀNG CÂY DỌC MÉP ĐƯỜNG ĐÔNG (EAST VERGE INSTANCED BUFFER)
  // =========================================================================
  const fencePosts = [];
  const fenceRails = [];
  const eastTrees = [];

  const postMat = new T.MeshStandardMaterial({ color: 0xdfd9cb, roughness: 0.8 }); // Cọc rào đá kem kiến trúc
  const railMat = new T.MeshStandardMaterial({ color: 0xb5ad98, roughness: 0.75 }); // Thanh rào ngang
  const treeTrunkMat = new T.MeshStandardMaterial({ color: 0x4a3b2c, roughness: 0.9 }); // Thân cây
  const treeFoliageMat = new T.MeshStandardMaterial({ color: 0x5c9a3e, roughness: 0.85 }); // Tán cây xanh mát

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

  // Hàng cây xanh tạo dải phân cách sinh thái dọc mép Đông (X = 49.8m, nằm giữa hàng rào và các tòa nhà)
  for (let z = -32.0; z <= 8.0; z += 4.8) {
    // Tránh đặt quá sát footprint proj_05 (Z: -24..-21)
    const treeX = 50.5;
    const y = terrain.height(treeX, z);
    eastTrees.push({ x: treeX, y, z, trunkH: 1.6, crownR: 1.35, scale: 0.95 + (Math.sin(z) * 0.15) });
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

  // Instanced East Trees (Trunk + Foliage)
  if (eastTrees.length > 0) {
    const trunkGeo = new T.CylinderGeometry(0.12, 0.16, 1.6, 8);
    const foliageGeo = new T.IcosahedronGeometry(1.15, 1); // Bán kính tán 1.15m: cách cọc rào 0.45m, cách tường 1.85m

    const trunkMesh = new T.InstancedMesh(trunkGeo, treeTrunkMat, eastTrees.length);
    trunkMesh.name = 'east-trees-trunks-instanced';
    trunkMesh.castShadow = false;
    trunkMesh.receiveShadow = true;

    const foliageMesh = new T.InstancedMesh(foliageGeo, treeFoliageMat, eastTrees.length);
    foliageMesh.name = 'east-trees-foliage-instanced';
    foliageMesh.castShadow = true;
    foliageMesh.receiveShadow = true;

    const dummy = new T.Object3D();
    for (let i = 0; i < eastTrees.length; i++) {
      const t = eastTrees[i];
      // Trunk
      dummy.position.set(t.x, t.y + 0.8, t.z);
      dummy.scale.set(t.scale, t.scale, t.scale);
      dummy.rotation.set(0, i * 1.2, 0);
      dummy.updateMatrix();
      trunkMesh.setMatrixAt(i, dummy.matrix);

      // Foliage
      dummy.position.set(t.x, t.y + 1.8 * t.scale, t.z);
      dummy.scale.set(t.scale, t.scale * 1.15, t.scale);
      dummy.rotation.set(0, i * 1.7, 0);
      dummy.updateMatrix();
      foliageMesh.setMatrixAt(i, dummy.matrix);
    }

    trunkMesh.instanceMatrix.needsUpdate = true;
    trunkMesh.computeBoundingSphere();
    foliageMesh.instanceMatrix.needsUpdate = true;
    foliageMesh.computeBoundingSphere();

    roadRoot.add(trunkMesh);
    roadRoot.add(foliageMesh);
  }

  return roadRoot;
}
