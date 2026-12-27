import * as T from 'three';
import {ARRIVAL_RETURN_REACH, RING_SURFACE_HALF_WIDTH} from './road-surfaces.js?rev=1';
import {getSharedRoadMaterials, getSharedNatureMaterials, getArchPalette} from './shared-materials.js';

function createStairLawns(root, terrain, stair) {
  const garden = new T.Group();
  garden.name = 'hq-stair-lawns';
  root.add(garden);
  const sharedNature = getSharedNatureMaterials();
  const edge = getArchPalette()?.travertine || new T.MeshStandardMaterial({color: '#d8c4a2', roughness: .9});
  const turf = sharedNature.turf;
  const innerX = stair.width / 2 + .85, outerX = 8.45;
  const nearZ = stair.start + .24, farZ = stair.end - 1.67;
  const surfaces = [];
  function panel(side, inset, lift, material, name) {
    const w = outerX - innerX - inset * 2, d = farZ - nearZ - inset * 2;
    const geo = new T.PlaneGeometry(w, d, Math.ceil(w * 4), Math.ceil(d * 4));
    geo.rotateX(-Math.PI / 2);
    geo.translate(side * (outerX + innerX) / 2, 0, (nearZ + farZ) / 2);
    const mesh = new T.Mesh(geo, material);
    mesh.name = name;
    mesh.receiveShadow = true;
    mesh.userData.keepInArrivalZone = mesh.userData.studioPassThrough = true;
    surfaces.push({geo, lift});
    garden.add(mesh);
  }
  for (const side of [-1, 1]) {
    panel(side, 0, .075, edge, 'hq-stair-lawn-edge');
    panel(side, .19, .09, turf, 'hq-stair-lawn-turf');
  }
  function sync() {
    for (const {geo, lift} of surfaces) {
      const pos = geo.attributes.position;
      for (let i = 0; i < pos.count; i++) pos.setY(i, terrain.height(pos.getX(i), pos.getZ(i)) + lift);
      pos.needsUpdate = true;
      geo.computeVertexNormals();
      geo.computeBoundingBox();
      geo.computeBoundingSphere();
    }
  }
  sync();
  terrain.onHeightSync(sync);
}

export async function createHQGardens(scene, terrain, roads, L, report) {
  const root = new T.Group();
  root.name = 'HQ-final-art-pass-gardens-smooth';
  scene.add(root);

  // --- 1. VẬT LIỆU CHUẨN MỸ THUẬT AN PHIM (DÙNG CHUNG 100% VỚI modular-roads.js QUA shared-materials.js) ---
  const { asphaltRoadMat, roadStripeMat, sidewalkMat: stoneWalkMat, curbMat: curbBevelMat } =
    getSharedRoadMaterials(terrain.materials?.[1]?.color?.getHex?.() ?? 0x59646a);


  // --- 2. SMOOTH U-TURN ROAD & TURF ISLAND (TRIỆT TIÊU 100% RĂNG CƯA & LỒI LÕM) ---
  const smoothRoadGroup = new T.Group();
  smoothRoadGroup.name = 'hq-smooth-road-and-curbs';
  root.add(smoothRoadGroup);

  const uRoadPath = roads.paths.find(p => p.id === 'road:HQ-arrival' || (p.class === 2 && p.curve));
  if (uRoadPath && uRoadPath.curve) {
    const curve = uRoadPath.curve;
    const columns = 13, steps = 260;
    const edge = (RING_SURFACE_HALF_WIDTH + ARRIVAL_RETURN_REACH) / curve.getLength();
    const stations = [...new Set([...Array.from({length: steps + 1}, (_, i) => i / steps), edge, 1 - edge])].sort((a, b) => a - b);

    // 1. Dải mặt đường nhựa U-turn nhẵn bóng
    const roadVerts = [], roadIndices = [];
    // 2. Dải vỉa hè bên ngoài đảo (Outward: -n)
    const outerWalkVerts = [], outerWalkIndices = [];
    // 3. Gờ bó vỉa ngoài (Outer Curb: -n)
    const outerCurbVerts = [], outerCurbIndices = [];
    // 4. Gờ bó vỉa trong (Inner Curb: +n)
    const innerCurbVerts = [], innerCurbIndices = [];
    const roadSurfaces = [];

    let curbSegments = 0;
    for (let i = 0; i < stations.length; i++) {
      const t = stations[i];
      const p = curve.getPoint(t);
      const d = curve.getTangent(t);
      // Normal vector vuông góc với tiếp tuyến: vì uốn theo chiều kim đồng hồ, +n luôn hướng VÀO TRONG ĐẢO, -n luôn hướng RA NGOÀI ĐẢO
      const nx = -d.z, nz = d.x;

      // 1. Mặt đường chính asphalt (Half-width: 2.02m)
      const rOut_x = p.x - nx * 2.02, rOut_z = p.z - nz * 2.02;
      const rIn_x  = p.x + nx * 2.02, rIn_z  = p.z + nz * 2.02;
      const rY_Out = terrain.height(rOut_x, rOut_z);
      const rY_In  = terrain.height(rIn_x,  rIn_z);
      for (let j = 0; j < columns; j++) {
        const u = j / (columns - 1);
        const x = T.MathUtils.lerp(rOut_x, rIn_x, u), z = T.MathUtils.lerp(rOut_z, rIn_z, u);
        roadVerts.push(x, terrain.height(x, z) + 0.075, z);
      }
      if (i < stations.length - 1) for (let j = 0; j < columns - 1; j++) {
        const a = i * columns + j, b = a + columns;
        roadIndices.push(a, a + 1, b, a + 1, b + 1, b);
      }

      if (t >= edge && t <= 1 - edge) {
        const oc1_x = p.x - nx * 2.02, oc1_z = p.z - nz * 2.02;
        const oc2_x = p.x - nx * 2.16, oc2_z = p.z - nz * 2.16;
        // Flush elevation near the north stone promenade (z <= 16.0) so curb NEVER overlaps above the straight walkway edge!
        const nearProm = 1 - T.MathUtils.smoothstep(oc2_z, 15.2, 16.8);
        const curbLift = T.MathUtils.lerp(0.092, 0.070, nearProm);
        outerCurbVerts.push(oc1_x, rY_Out + curbLift, oc1_z, oc2_x, terrain.height(oc2_x, oc2_z) + curbLift, oc2_z);

        // Vỉa hè ngoài đá kem uốn cong — dừng gọn đúng mép nam lối đi bộ lát đá (z = 15.55), tuyệt đối không đè lên đường đi bộ!
        const ow1_x = p.x - nx * 2.16, ow1_z = p.z - nz * 2.16;
        const rawOw2Z = p.z - nz * 3.35;
        const owReach = (rawOw2Z < 15.58 && nz > 0.05)
          ? Math.min(3.35, Math.max(2.16, (p.z - 15.58) / nz))
          : 3.35;
        const ow2_x = p.x - nx * owReach, ow2_z = p.z - nz * owReach;
        const owY1 = terrain.height(ow1_x, ow1_z) + curbLift;
        const owY2 = terrain.height(ow2_x, ow2_z) + T.MathUtils.lerp(0.080, 0.068, nearProm);
        outerWalkVerts.push(ow1_x, owY1, ow1_z, ow2_x, owY2, ow2_z);

        // Gờ bó vỉa trong ôm trọn mép trong của mặt đường
        const ic1_x = p.x + nx * 2.02, ic1_z = p.z + nz * 2.02;
        const ic2_x = p.x + nx * 2.16, ic2_z = p.z + nz * 2.16;
        innerCurbVerts.push(ic1_x, rY_In + 0.092, ic1_z, ic2_x, terrain.height(ic2_x, ic2_z) + 0.092, ic2_z);

        if (stations[i + 1] <= 1 - edge) {
          const k = curbSegments * 2;
          outerCurbIndices.push(k, k + 2, k + 1, k + 1, k + 2, k + 3);
          outerWalkIndices.push(k, k + 2, k + 1, k + 1, k + 2, k + 3);
          innerCurbIndices.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
        }
        curbSegments++;
      }
    }

    function createRibbonMesh(verts, indices, mat, name) {
      const geo = new T.BufferGeometry();
      geo.setAttribute('position', new T.Float32BufferAttribute(verts, 3));
      const pos = geo.attributes.position;
      const lifts = Float32Array.from({length: pos.count}, (_, i) =>
        pos.getY(i) - terrain.height(pos.getX(i), pos.getZ(i)));
      roadSurfaces.push({geo, pos, lifts});
      geo.setIndex(indices);
      geo.computeVertexNormals();
      const mesh = new T.Mesh(geo, mat);
      mesh.name = name;
      mesh.receiveShadow = true;
      smoothRoadGroup.add(mesh);
      return mesh;
    }

    // Mặt đường, vỉa hè và bó vỉa
    createRibbonMesh(roadVerts, roadIndices, asphaltRoadMat, 'smooth-u-turn-asphalt');
    createRibbonMesh(outerWalkVerts, outerWalkIndices, stoneWalkMat, 'smooth-outer-walkway');
    createRibbonMesh(outerCurbVerts, outerCurbIndices, curbBevelMat, 'smooth-outer-curb');
    createRibbonMesh(innerCurbVerts, innerCurbIndices, curbBevelMat, 'smooth-inner-curb');
    // 3 ô dừng xe đón/trả khách đối xứng chuẩn tâm đường (lat = 0) uốn theo cung vòng xoay sảnh HQ
    // + 2 mũi tên chỉ chiều 1 chiều ngay trước ô đầu (Tây) và sau ô cuối (Đông)
    const curveLen = curve.getLength();
    const sMid = curveLen * 0.5;
    const bayCenters = [sMid - 6.1, sMid, sMid + 6.1];
    const bayLen = 4.4;
    const latOuter = -1.36; // Đối xứng hoàn toàn quanh tâm đường lat = 0 (rộng 2.72m -> xe đậu chính giữa ô!)
    const latInner =  1.36;
    const stripeLift = 0.092;

    const addCurveStripe = (s0, s1, lat, halfThick = 0.06, name = 'hq-loading-edge') => {
      const u0 = T.MathUtils.clamp(s0 / curveLen, 0.001, 0.999);
      const u1 = T.MathUtils.clamp(s1 / curveLen, 0.001, 0.999);
      const p0 = curve.getPointAt(u0), d0 = curve.getTangentAt(u0);
      const p1 = curve.getPointAt(u1), d1 = curve.getTangentAt(u1);
      const n0x = -d0.z, n0z = d0.x;
      const n1x = -d1.z, n1z = d1.x;
      const pts = [
        [p0.x + n0x * (lat - halfThick), p0.z + n0z * (lat - halfThick)],
        [p0.x + n0x * (lat + halfThick), p0.z + n0z * (lat + halfThick)],
        [p1.x + n1x * (lat - halfThick), p1.z + n1z * (lat - halfThick)],
        [p1.x + n1x * (lat + halfThick), p1.z + n1z * (lat + halfThick)]
      ];
      const vertices = pts.flatMap(([px, pz]) => [px, terrain.height(px, pz) + stripeLift, pz]);
      createRibbonMesh(vertices, [0, 1, 2, 2, 1, 3], roadStripeMat, name);
    };

    const addCrossTick = (sPos, latA, latB, halfAlong = 0.065, name = 'hq-loading-edge') => {
      const u = T.MathUtils.clamp(sPos / curveLen, 0.001, 0.999);
      const p = curve.getPointAt(u), d = curve.getTangentAt(u);
      const l = Math.hypot(d.x, d.z) || 1;
      const tx = d.x / l, tz = d.z / l;
      const nx = -tz, nz = tx;
      const pts = [
        [p.x + nx * latA - tx * halfAlong, p.z + nz * latA - tz * halfAlong],
        [p.x + nx * latB - tx * halfAlong, p.z + nz * latB - tz * halfAlong],
        [p.x + nx * latA + tx * halfAlong, p.z + nz * latA + tz * halfAlong],
        [p.x + nx * latB + tx * halfAlong, p.z + nz * latB + tz * halfAlong]
      ];
      const vertices = pts.flatMap(([px, pz]) => [px, terrain.height(px, pz) + stripeLift, pz]);
      createRibbonMesh(vertices, [0, 1, 2, 2, 1, 3], roadStripeMat, name);
    };

    // Mũi tên sơn trắng chỉ hướng 1 chiều chuẩn giao thông (bám sát mặt đường & đúng góc tiếp tuyến)
    const addRoadArrow = (sPos, lat = 0) => {
      const u = T.MathUtils.clamp(sPos / curveLen, 0.01, 0.99);
      const p = curve.getPointAt(u), d = curve.getTangentAt(u);
      const l = Math.hypot(d.x, d.z) || 1;
      const tx = d.x / l, tz = d.z / l;
      const nx = -tz, nz = tx;
      const cx = p.x + nx * lat, cz = p.z + nz * lat;
      const toW = (along, across) => {
        const px = cx + tx * along + nx * across;
        const pz = cz + tz * along + nz * across;
        return [px, terrain.height(px, pz) + stripeLift, pz];
      };
      // Thân mũi tên (dài 1.25m, rộng 0.28m)
      const shaft = [
        ...toW(-1.05, -0.14),
        ...toW(-1.05,  0.14),
        ...toW( 0.20, -0.14),
        ...toW( 0.20,  0.14)
      ];
      createRibbonMesh(shaft, [0, 1, 2, 2, 1, 3], roadStripeMat, 'hq-oneway-arrow');
      // Đầu mũi tên tam giác sắc nét (dài 0.90m, rộng 0.96m)
      const head = [
        ...toW(0.18, -0.48),
        ...toW(0.18,  0.48),
        ...toW(1.08,  0.00)
      ];
      createRibbonMesh(head, [0, 1, 2], roadStripeMat, 'hq-oneway-arrow');
    };

    for (const sc of bayCenters) {
      const sStart = sc - bayLen * 0.5;
      const sEnd = sc + bayLen * 0.5;
      // 5 nét đứt dọc mép ngoài (phía sảnh HQ)
      const outerN = 5;
      for (let i = 0; i < outerN; i++) {
        const a = sStart + (i / outerN) * bayLen + 0.14;
        const b = sStart + ((i + 1) / outerN) * bayLen - 0.14;
        addCurveStripe(a, b, latOuter, 0.06, 'hq-loading-edge');
      }
      // 5 nét đứt đối xứng dọc mép trong
      for (let i = 0; i < outerN; i++) {
        const a = sStart + (i / outerN) * bayLen + 0.14;
        const b = sStart + ((i + 1) / outerN) * bayLen - 0.14;
        addCurveStripe(a, b, latInner, 0.055, 'hq-loading-edge');
      }
      // 4 góc chữ L chặn đầu/cuối từng ô dừng rõ ràng
      addCrossTick(sStart, latOuter - 0.06, latOuter + 0.56, 0.065, 'hq-loading-edge');
      addCrossTick(sEnd,   latOuter - 0.06, latOuter + 0.56, 0.065, 'hq-loading-edge');
      addCrossTick(sStart, latInner - 0.56, latInner + 0.06, 0.065, 'hq-loading-edge');
      addCrossTick(sEnd,   latInner - 0.56, latInner + 0.06, 0.065, 'hq-loading-edge');
    }

    // Mũi tên chỉ chiều đặt ngay 2 miệng VÀO (trái) & RA (phải) thay thế vị trí 2 vạch đi bộ cũ (z ≈ 29.8m)
    addRoadArrow(6.2, 0);
    addRoadArrow(curveLen - 6.2, 0);

    terrain.onHeightSync(() => {
      for (const {geo, pos, lifts} of roadSurfaces) {
        for (let i = 0; i < pos.count; i++) {
          pos.setY(i, terrain.height(pos.getX(i), pos.getZ(i)) + lifts[i]);
        }
        pos.needsUpdate = true;
        geo.computeVertexNormals();
        geo.computeBoundingBox();
        geo.computeBoundingSphere();
      }
    });

    // Vạch tim đường của đường vòng do cơ chế vạch kẻ chung (road-markings.js, gọi từ modular-roads.js) sinh ra,
    // để vạch dừng lại đúng trước vạch qua đường ở hai miệng đường vòng.
  }

  const stair = terrain.stairDefs.find(s => s.id === 'HQ arrival stair');
  // 2 ô chữ nhật xanh viền be hai bên cầu thang trước sảnh HQ đã gỡ bỏ theo yêu cầu của Sếp.
  report.hqGarden = {
    revision: 'hq-axial-forecourt',
    stairs: stair.width,
    stairLawns: 0
  };

  return root;
}
