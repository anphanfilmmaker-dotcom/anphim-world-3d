import * as T from 'three';
import {ARRIVAL_RETURN_REACH, RING_SURFACE_HALF_WIDTH} from './road-surfaces.js?rev=1';
import {applyStoneGrain} from './paving-pattern.js?rev=11';

function createStairLawns(root, terrain, stair) {
  const garden = new T.Group();
  garden.name = 'hq-stair-lawns';
  root.add(garden);
  const edge = new T.MeshStandardMaterial({color: '#d8c4a2', roughness: .9});
  const turf = new T.MeshStandardMaterial({color: '#729d50', roughness: 1});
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

  // --- 1. VẬT LIỆU CHUẨN MỸ THUẬT AN PHIM (ĐỒNG BỘ 100% VỚI ĐƯỜNG VÀNH ĐAI & QUẬN) ---
  const asphaltRoadMat = applyStoneGrain(
    new T.MeshStandardMaterial({ color: terrain.materials?.[1]?.color?.getHex?.() ?? 0x59646a, roughness: 0.86 }),
    0.75
  );
  const roadStripeMat  = new T.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.4 });  // Vạch kẻ đường trắng
  const stoneWalkMat   = new T.MeshStandardMaterial({ color: 0xd9d4c8, roughness: 0.85 }); // Vỉa hè đá kem đồng bộ modular-roads
  const curbBevelMat   = new T.MeshStandardMaterial({ color: 0xb4bcc6, roughness: 0.78 }); // Bó vỉa bê tông đô thị đồng bộ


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
    // Delineate the curbside loading edge at the foot of the HQ stair.
    const [dropX, dropZ] = L.roadPlan.arrival.dropoffXZ;
    for (let i = -2; i <= 2; i++) {
      const x = dropX + i * .7;
      const z = dropZ - L.roadPlan.arrival.width / 2 + .38;
      const vertices = [[x-.23,z-.06],[x-.23,z+.06],[x+.23,z-.06],[x+.23,z+.06]]
        .flatMap(([px,pz]) => [px,terrain.height(px,pz)+.09,pz]);
      createRibbonMesh(vertices,[0,1,2,2,1,3],roadStripeMat,'hq-loading-edge');
    }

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
