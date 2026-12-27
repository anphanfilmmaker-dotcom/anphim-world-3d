import * as T from 'three';
import { GLTFLoader } from './vendor/GLTFLoader.js';
import { getStudioModelById } from './asset-pack-extractor.js?rev=147';
import { analyseRoadNetwork, sideOpenings, isInside, buildMarkingBoxes, createMarkingMesh } from './road-markings.js?rev=10';
import { junctionReturns, RING_SURFACE_HALF_WIDTH } from './road-surfaces.js?rev=1';
import { applyStoneGrain } from './paving-pattern.js?rev=11';
import { batchStaticGroup } from './batch-static.js';
import { getSharedRoadMaterials, getSharedNatureMaterials, getArchPalette, getSharedMat } from './shared-materials.js';
import { cloneOutdoorAmenity } from './outdoor-amenities.js';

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
export async function createModularRoadSystem(scene, terrain, roads, circulation = null) {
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
    if (ring) defs.push({ id: ring.id, curve: ring.curve, halfW, closed: true, yAt: (x, z) => terrain.height(x, z) + 0.108 });
    const arrival = roads?.paths?.find(p => p.id === 'road:HQ-arrival' && p.curve && !p.hidden);
    if (arrival) defs.push({ id: arrival.id, curve: arrival.curve, halfW: 2.02, walkW, markings: false, roundReturns: true, yAt: (x, z) => terrain.height(x, z) + 0.112 });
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
      // Mặt nhựa, bó vỉa và vỉa hè vành đai không phải vật thể để chọn / ủi trong Studio Select
      ribbon(roadVerts, roadIndices, asphaltMat, 'ring-road-smooth-asphalt').userData.studioPassThrough = true;
      ribbon(innerCurbVerts, innerCurbIndices, curbMat, 'ring-road-inner-curb').userData.studioPassThrough = true;
      ribbon(outerCurbVerts, outerCurbIndices, curbMat, 'ring-road-outer-curb').userData.studioPassThrough = true;
      ribbon(innerWalkVerts, innerWalkIndices, sidewalkMat, 'ring-road-inner-walkway').userData.studioPassThrough = true;
      ribbon(outerWalkVerts, outerWalkIndices, sidewalkMat, 'ring-road-outer-walkway').userData.studioPassThrough = true;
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

  // Dựng lại mặt đường + vạch + hệ thống đèn đường tự động chuẩn Cities: Skylines / SimCity 4 khi mạng lưới đường thay đổi
  let lastExtra = [];
  let rebuildStreetLampsFn = null;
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
    if (typeof rebuildStreetLampsFn === 'function') rebuildStreetLampsFn(extra);
    return dynamicGroup;
  }
  syncRoadNetwork();
  if (roads) {
    roads.syncRoadNetwork = syncRoadNetwork;
    roads.getJunctions = () => dynamicGroup?.userData.junctions || [];
  }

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
    model.userData.isProp = true;
    model.userData.selectableGroup = true;
    model.userData.assetType = id;
    roadRoot.add(model);
    return model;
  }

  // 1. Đã gỡ 2 trạm chờ xe buýt (#069) theo yêu cầu Sếp; đặt hộp thư Mailbox chuẩn phong cách AN PHIM tại vị trí trạm xe bên phải (x=17.5, z=30.2)
  {
    const mb = new T.Group();
    mb.name = 'campus-entrance-mailbox';
    mb.userData.selectableGroup = true;
    mb.userData.isProp = true;
    mb.userData.assetType = 'mailbox';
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

  // 2. HỆ THỐNG ĐÈN ĐƯỜNG TỰ ĐỘNG CHUẨN QUY HOẠCH ĐÔ THỊ (CITIES: SKYLINES / SIMCITY 4 GRAMMAR)
  // - Đại lộ / Vành đai (width >= 7.0m): Cặp đối xứng 2 bên (Opposite Paired) mỗi 20m, lùi ngoài vỉa hè (halfW + curbW + walkW + 0.35m = 5.66m)
  // - Đường nhánh / Đường xe vẽ thêm trong Studio (width 4.0–7.0m): So le hai bên (Staggered Alternating) mỗi 18m, lùi ngoài bó vỉa (halfW + 1.15m)
  // - Luật chống đụng tuyệt đối:
  //     1) Né mọi ngã ba/ngã tư & vạch ngựa vằn (setback >= 11.5m tại junction, >= 6.0m tại đầu mút đường hở)
  //     2) Né 100% mặt đường nhựa & bó vỉa của MỌI tuyến đường (kể cả đường Studio vẽ thêm & đường quận)
  //     3) Né 100% đường đi bộ đá & bậc cửa tòa nhà qua circulation.clear(x, z, 0.58)
  //     4) Khoảng cách tối thiểu giữa 2 cột đèn >= 9.0m để không bao giờ chồng cột ở khúc cua/giao lộ
  //     5) Tự động dựng lại mỗi khi mạng lưới đường thay đổi (syncRoadNetwork) & xuất tọa độ cho hệ đèn đi bộ né!
  const URBAN_LIGHTING_RULES = {
    boulevardMinWidth: 7.0,
    boulevardSpacing: 20.0,        // Cities: Skylines Avenue: 20m đối xứng 2 bên
    collectorSpacing: 18.0,        // SimCity 4 / C:S 2-lane Collector: 18m so le 2 bên
    junctionSetback: 11.5,         // Lùi khỏi tâm giao lộ để không đè vạch ngựa vằn & bán kính cua
    endpointSetback: 6.0,          // Lùi khỏi đầu mút đường hở
    minPoleSpacing: 9.0,           // Tối thiểu 9m giữa 2 cột đèn cao áp
    walkwayClearRadius: 0.58,      // Không bao giờ đặt đèn xe đè lên đường đi bộ đá / cửa tòa nhà
    boulevardVergeExtra: 0.35,     // Lùi ra ngoài mép vỉa hè 0.35m (nằm gọn trên mép cỏ)
    collectorVergeExtra: 1.15
  };

  const unifiedStreetFurniture = new T.Group();
  unifiedStreetFurniture.name = 'campus-glb-lamps-and-traffic-lights';
  unifiedStreetFurniture.userData.keepInArrivalZone = true;
  roadRoot.add(unifiedStreetFurniture);

  let latestStreetLampPositions = [];

  function rebuildStreetLamps(extra = lastExtra) {
    while (unifiedStreetFurniture.children.length) {
      const ch = unifiedStreetFurniture.children.pop();
      unifiedStreetFurniture.remove(ch);
      ch.traverse?.(o => {
        if (o.isMesh && o.geometry && !o.userData?.sharedProtoGeo) o.geometry.dispose?.();
      });
    }

    const activeDefs = collectRoadDefs(extra);
    const lanternLampData = [];
    const allRoadSamples = [];
    for (const def of activeDefs) {
      if (!def?.curve) continue;
      const len = def.curve.getLength();
      const steps = Math.max(16, Math.ceil(len / 2.0));
      const pts = [];
      for (let s = 0; s <= steps; s++) pts.push(def.curve.getPointAt(s / steps));
      allRoadSamples.push({ id: def.id, halfW: def.halfW || halfW, closed: !!def.closed, pts });
    }
    const activeJunctions = dynamicGroup?.userData?.junctions || [];
    const crossers = roads?.crossingRoads || [];

    const isClearOfAllRoadsAndWalkways = (x, z, sourceRoadId = '') => {
      // 1. Tránh vùng cổng chữ U HQ & các tâm ngã ba/ngã tư chính (chừa sạch vạch ngựa vằn & bán kính cua!)
      if (Math.abs(x) < 13.5 && z > 14.0 && z < 41.0) return false;
      if (x < -44.0 && z > 2.0 && z < 28.0) return false;  // Giao lộ nhánh Tây (Clevergroup/K87K)
      if (x > 44.0 && z > -16.0 && z < 18.0) return false; // Giao lộ nhánh Đông (VistaX/9KOLOR)
      if (Math.abs(x) < 12.0 && z < -34.0) return false;   // Giao lộ nhánh Bắc
      for (const j of activeJunctions) {
        if (Math.hypot(x - j.x, z - j.z) < URBAN_LIGHTING_RULES.junctionSetback) return false;
      }
      // 2. Kiểm tra khoảng cách hình học thực tế tới MỌI tuyến đường nhựa (không bao giờ cắm cột lên lòng đường, bó vỉa hay vỉa hè!)
      for (const rd of allRoadSamples) {
        const isSelfRing = rd.id === 'road:campus-ring' && sourceRoadId === 'road:campus-ring';
        const clearR = rd.halfW + (isSelfRing ? (curbW + walkW + 0.10) : (rd.id === 'road:campus-ring' ? (curbW + walkW + 0.25) : 0.92));
        for (let k = 0; k < rd.pts.length - 1; k++) {
          const a = rd.pts[k], b = rd.pts[k + 1];
          const dx = b.x - a.x, dz = b.z - a.z, l2 = dx * dx + dz * dz || 1;
          const t = T.MathUtils.clamp(((x - a.x) * dx + (z - a.z) * dz) / l2, 0, 1);
          if (Math.hypot(x - (a.x + t * dx), z - (a.z + t * dz)) < clearR) return false;
        }
      }
      // 3. Tránh mọi đường cắt ngang (đường nhánh nối quận) & đường world-landscape
      for (const cr of crossers) {
        for (let k = 0; k < cr.points.length - 1; k++) {
          const [ax, az] = cr.points[k], [bx, bz] = cr.points[k + 1];
          const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz || 1;
          const u = T.MathUtils.clamp(((x - ax) * dx + (z - az) * dz) / l2, 0, 1);
          if (Math.hypot(x - ax - dx * u, z - az - dz * u) < (cr.halfW || 3.5) + 1.35) return false;
        }
      }
      if (terrain.world?.onRoad?.(x, z, 4.6)) return false;
      // 4. Tránh 100% đường đi bộ đá & bậc thềm cửa tòa nhà (dùng hệ circulation dùng chung!)
      if (circulation && !circulation.clear(x, z, URBAN_LIGHTING_RULES.walkwayClearRadius)) return false;
      // 5. Không đặt 2 cột đèn dính sát nhau (< 9.0m)
      for (const prev of lanternLampData) {
        if (Math.hypot(x - prev.x, z - prev.z) < URBAN_LIGHTING_RULES.minPoleSpacing) return false;
      }
      return true;
    };

    // Pass A: Đại lộ Vành đai (Campus Ring) & mọi đường xe rộng >= 7m -> Cặp đối xứng 2 bên mỗi 20m
    // Pass B: Đường nhánh / Đường xe Studio vẽ thêm (4.0m .. 7.0m) -> So le 2 bên mỗi 18m
    for (const def of activeDefs) {
      if (!def?.curve || def.id === 'road:HQ-arrival' || def.noStreetLamps) continue;
      const roadW = (def.halfW || halfW) * 2;
      if (roadW < 4.0) continue;
      const curve = def.curve;
      const totalLen = curve.getLength();
      const isBoulevard = def.id === 'road:campus-ring' || roadW >= URBAN_LIGHTING_RULES.boulevardMinWidth;
      const spacing = isBoulevard ? URBAN_LIGHTING_RULES.boulevardSpacing : URBAN_LIGHTING_RULES.collectorSpacing;
      const vergeOffset = def.id === 'road:campus-ring'
        ? (halfW + curbW + walkW + URBAN_LIGHTING_RULES.boulevardVergeExtra)
        : ((def.halfW || halfW) + (isBoulevard ? 1.55 : URBAN_LIGHTING_RULES.collectorVergeExtra));

      const startDist = def.closed ? 0 : URBAN_LIGHTING_RULES.endpointSetback;
      const endDist = def.closed ? totalLen : (totalLen - URBAN_LIGHTING_RULES.endpointSetback);
      const usableLen = endDist - startDist;
      if (usableLen < spacing * 0.5) continue;

      const count = Math.max(1, Math.round(usableLen / spacing));
      const amenityId = roadW < 5.0 ? 'a_lamp_park' : 'a_lamp_boulevard';

      for (let i = 0; i < count; i++) {
        const dist = startDist + ((i + 0.5) / count) * usableLen;
        const t = T.MathUtils.clamp(dist / totalLen, 0.001, 0.999);
        const p = curve.getPointAt(t);
        const d = curve.getTangentAt(Math.min(0.999999, t));
        const nx = -d.z, nz = d.x;

        const sides = isBoulevard ? [-1, 1] : [i % 2 === 0 ? -1 : 1];
        for (const side of sides) {
          const lx = p.x + nx * side * vergeOffset;
          const lz = p.z + nz * side * vergeOffset;
          if (isClearOfAllRoadsAndWalkways(lx, lz, def.id)) {
            lanternLampData.push({
              x: lx,
              y: terrain.height(lx, lz),
              z: lz,
              rotY: side < 0 ? Math.atan2(nx, nz) : Math.atan2(-nx, -nz),
              amenityId
            });
          }
        }
      }
    }

    // Cặp đèn cổng đối xứng hai bên lối vào chữ U HQ (luôn bám sát mặt đất & tôn trọng masterplan.json)
    const hqSymmetricLamps = [
      { x: -13.2, z: 30.8, rotY: 0, amenityId: 'a_lamp_park' },
      { x:  13.2, z: 30.8, rotY: 0, amenityId: 'a_lamp_park' },
      { x: -11.4, z: 20.5, rotY: Math.PI / 2, amenityId: 'a_lamp_park' },
      { x:  11.4, z: 20.5, rotY: -Math.PI / 2, amenityId: 'a_lamp_park' }
    ];
    for (const vl of hqSymmetricLamps) {
      lanternLampData.push({ x: vl.x, y: terrain.height(vl.x, vl.z), z: vl.z, rotY: vl.rotY, amenityId: vl.amenityId });
    }

    latestStreetLampPositions = lanternLampData.map(l => ({ x: l.x, z: l.z, amenityId: l.amenityId }));

    // 100% Unified Outdoor Lighting & Traffic Lights from Xưởng Tiện Ích (outdoor-amenities.js + buildings_config/a_*.json)!
    for (let i = 0; i < lanternLampData.length; i++) {
      const l = lanternLampData[i];
      const amenityId = l.amenityId || 'a_lamp_boulevard';
      const lamp = cloneOutdoorAmenity(amenityId);
      lamp.name = `${amenityId}_${i}`;
      lamp.position.set(l.x, l.y, l.z);
      lamp.rotation.y = l.rotY;
      batchStaticGroup(lamp);
      lamp.userData.selectableGroup = true;
      lamp.userData.amenityId = amenityId;
      lamp.userData.isProp = true;
      lamp.userData.assetType = amenityId;
      lamp.userData.origWorldPos = [l.x, l.z];
      unifiedStreetFurniture.add(lamp);
    }

    // 4 Symmetric Traffic Lights at main Campus Ring gateway & VistaX west junction (driven by a_traffic_light!)
    const trafficPlacements = [
      { x: -12.6, z: 40.8, rotY: Math.PI },
      { x:  12.6, z: 40.8, rotY: Math.PI },
      { x: -47.0, z: 19.6, rotY: -Math.PI / 2 },
      { x: -47.0, z: 10.4, rotY: -Math.PI / 2 }
    ];
    for (let ti = 0; ti < trafficPlacements.length; ti++) {
      const tp = trafficPlacements[ti];
      const tl = cloneOutdoorAmenity('a_traffic_light');
      tl.name = `a_traffic_light_${ti}`;
      tl.position.set(tp.x, terrain.height(tp.x, tp.z), tp.z);
      tl.rotation.y = tp.rotY;
      batchStaticGroup(tl);
      tl.userData.selectableGroup = true;
      tl.userData.amenityId = 'a_traffic_light';
      tl.userData.isProp = true;
      tl.userData.assetType = 'a_traffic_light';
      tl.userData.origWorldPos = [tp.x, tp.z];
      unifiedStreetFurniture.add(tl);
    }

    // Protect all boulevard lamps, HQ park lamps & traffic lights from arrival-zone purge
    unifiedStreetFurniture.userData.keepInArrivalZone = true;
    unifiedStreetFurniture.traverse(o => {
      if (o.isMesh || o.isLight) o.userData.keepInArrivalZone = true;
    });
    if (roads?.onStreetLampsRebuilt) roads.onStreetLampsRebuilt(latestStreetLampPositions);
    return lanternLampData.length;
  }

  rebuildStreetLampsFn = rebuildStreetLamps;
  rebuildStreetLamps(lastExtra);

  if (roads) {
    roads.rebuildStreetLamps = rebuildStreetLamps;
    roads.getBoulevardLampPositions = () => latestStreetLampPositions;
    roads.urbanLightingRules = URBAN_LIGHTING_RULES;
  }

  roadRoot.userData.startGlbUpgrade = () => {
    if (roadRoot.userData._glbStarted) return;
    roadRoot.userData._glbStarted = true;
    // 4. Biển báo giới hạn tốc độ 100 km/h (#146) lùi an toàn ngoài vỉa hè (non-blocking post-first-frame!)
    placeProp('#146', -9.0, 29.5, 0, 1.0).then(() => window.requestRender?.()).catch(() => {});
  };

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
