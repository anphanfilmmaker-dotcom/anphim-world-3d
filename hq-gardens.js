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
  root.userData.keepInArrivalZone = true;
  scene.add(root);

  // --- 1. VẬT LIỆU CHUẨN MỸ THUẬT AN PHIM (DÙNG CHUNG 100% VỚI modular-roads.js QUA shared-materials.js) ---
  const { asphaltRoadMat, whiteLineMat, sidewalkMat: stoneWalkMat, curbMat: curbBevelMat } =
    getSharedRoadMaterials(terrain.materials?.[1]?.color?.getHex?.() ?? 0x59646a);
  const hqMarkingMat = whiteLineMat.clone();
  hqMarkingMat.side = T.DoubleSide;
  hqMarkingMat.userData = { ...(hqMarkingMat.userData || {}), noDedup: true };


  // --- 2. SMOOTH U-TURN ROAD & TURF ISLAND (TRIỆT TIÊU 100% RĂNG CƯA & LỒI LÕM) ---
  const smoothRoadGroup = new T.Group();
  smoothRoadGroup.name = 'hq-smooth-road-and-curbs';
  smoothRoadGroup.userData.keepInArrivalZone = true;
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
      geo.computeBoundingBox();
      geo.computeBoundingSphere();
      const mesh = new T.Mesh(geo, mat);
      mesh.name = name;
      mesh.receiveShadow = true;
      mesh.userData.keepInArrivalZone = true;
      mesh.userData.studioPassThrough = true;
      mesh.userData.noBatch = true;
      smoothRoadGroup.add(mesh);
      return mesh;
    }

    // Mặt đường, vỉa hè và bó vỉa
    createRibbonMesh(roadVerts, roadIndices, asphaltRoadMat, 'smooth-u-turn-asphalt');
    createRibbonMesh(outerWalkVerts, outerWalkIndices, stoneWalkMat, 'smooth-outer-walkway');
    createRibbonMesh(outerCurbVerts, outerCurbIndices, curbBevelMat, 'smooth-outer-curb');
    createRibbonMesh(innerCurbVerts, innerCurbIndices, curbBevelMat, 'smooth-inner-curb');

    // 3 ô dừng xe đón/trả khách đối xứng chuẩn tâm đường (lat = 0) uốn theo cung vòng xoay sảnh HQ
    // + 2 mũi tên chỉ chiều 1 chiều đặt ở 2 miệng VÀO (Tây) & RA (Đông)
    // Dùng khối 3D dày H = 0.026m với hqMarkingMat (MeshBasicNodeMaterial + DoubleSide + polygonOffset -6)
    // giống hệt road-markings-instanced trên đường vành đai -> 100% sắc nét, không bao giờ chìm hay mất ở mọi góc nhìn!
    const curveLen = curve.getLength();
    const sMid = curveLen * 0.5;
    const bayCenters = [sMid - 6.1, sMid, sMid + 6.1];
    const bayLen = 4.4;
    const latOuter = -1.36; // Đối xứng hoàn toàn quanh tâm đường lat = 0 (rộng 2.72m -> xe đậu chính giữa ô!)
    const latInner =  1.36;
    const stripeLift = 0.114; // Cao hơn hẳn cả smooth-u-turn-asphalt (+0.075) lẫn ring-junction-asphalt (+0.090)
    const STRIPE_H = 0.026;

    const hqBoxSpecs = [];
    const pushStripeBox = (x0, z0, x1, z1, width) => {
      const dx = x1 - x0, dz = z1 - z0;
      const len = Math.hypot(dx, dz);
      if (len < 0.04) return;
      hqBoxSpecs.push({ x0, z0, x1, z1, cx: (x0 + x1) * 0.5, cz: (z0 + z1) * 0.5, rotY: Math.atan2(dx, dz), w: width, d: len });
    };

    const addCurveStripe = (s0, s1, lat, halfThick = 0.065) => {
      const u0 = T.MathUtils.clamp(s0 / curveLen, 0.001, 0.999);
      const u1 = T.MathUtils.clamp(s1 / curveLen, 0.001, 0.999);
      const p0 = curve.getPointAt(u0), d0 = curve.getTangentAt(u0);
      const p1 = curve.getPointAt(u1), d1 = curve.getTangentAt(u1);
      const l0 = Math.hypot(d0.x, d0.z) || 1, l1 = Math.hypot(d1.x, d1.z) || 1;
      const n0x = -d0.z / l0, n0z = d0.x / l0;
      const n1x = -d1.z / l1, n1z = d1.x / l1;
      pushStripeBox(
        p0.x + n0x * lat, p0.z + n0z * lat,
        p1.x + n1x * lat, p1.z + n1z * lat,
        halfThick * 2
      );
    };

    const addCrossTick = (sPos, latA, latB, halfAlong = 0.07) => {
      const u = T.MathUtils.clamp(sPos / curveLen, 0.001, 0.999);
      const p = curve.getPointAt(u), d = curve.getTangentAt(u);
      const l = Math.hypot(d.x, d.z) || 1;
      const nx = -d.z / l, nz = d.x / l;
      pushStripeBox(
        p.x + nx * latA, p.z + nz * latA,
        p.x + nx * latB, p.z + nz * latB,
        halfAlong * 2
      );
    };

    for (const sc of bayCenters) {
      const sStart = sc - bayLen * 0.5;
      const sEnd = sc + bayLen * 0.5;
      // 5 nét đứt dọc mép ngoài (phía sảnh HQ)
      const outerN = 5;
      for (let i = 0; i < outerN; i++) {
        const a = sStart + (i / outerN) * bayLen + 0.14;
        const b = sStart + ((i + 1) / outerN) * bayLen - 0.14;
        addCurveStripe(a, b, latOuter, 0.068);
      }
      // 5 nét đứt đối xứng dọc mép trong
      for (let i = 0; i < outerN; i++) {
        const a = sStart + (i / outerN) * bayLen + 0.14;
        const b = sStart + ((i + 1) / outerN) * bayLen - 0.14;
        addCurveStripe(a, b, latInner, 0.062);
      }
      // 4 góc chữ L chặn đầu/cuối từng ô dừng rõ ràng
      addCrossTick(sStart, latOuter - 0.06, latOuter + 0.58, 0.072);
      addCrossTick(sEnd,   latOuter - 0.06, latOuter + 0.58, 0.072);
      addCrossTick(sStart, latInner - 0.58, latInner + 0.06, 0.072);
      addCrossTick(sEnd,   latInner - 0.58, latInner + 0.06, 0.072);
    }

    // InstancedMesh 3D cho toàn bộ 42 nét sơn của 3 ô đỗ HQ (1 draw call duy nhất!)
    const bayMesh = new T.InstancedMesh(new T.BoxGeometry(1, 1, 1), hqMarkingMat, Math.max(1, hqBoxSpecs.length));
    bayMesh.name = 'hq-loading-edge';
    bayMesh.count = hqBoxSpecs.length;
    bayMesh.castShadow = false;
    bayMesh.receiveShadow = false;
    bayMesh.frustumCulled = false;
    bayMesh.renderOrder = 4;
    bayMesh.userData.keepInArrivalZone = true;
    bayMesh.userData.studioPassThrough = true;
    bayMesh.userData.noBatch = true;
    smoothRoadGroup.add(bayMesh);

    // 2 mũi tên chỉ hướng 1 chiều đặt ngay 2 miệng VÀO (trái) & RA (phải) — khối 3D Extrude dày 0.026m sắc nét!
    const arrowShape = new T.Shape();
    arrowShape.moveTo(-0.16, -1.08);
    arrowShape.lineTo( 0.16, -1.08);
    arrowShape.lineTo( 0.16,  0.18);
    arrowShape.lineTo( 0.52,  0.18);
    arrowShape.lineTo( 0.00,  1.12);
    arrowShape.lineTo(-0.52,  0.18);
    arrowShape.lineTo(-0.16,  0.18);
    arrowShape.closePath();
    const arrowGeo = new T.ExtrudeGeometry(arrowShape, { depth: STRIPE_H, bevelEnabled: false });
    arrowGeo.rotateX(Math.PI / 2); // Lie flat in XZ pointing toward +Z (tip at +1.12)
    arrowGeo.translate(0, STRIPE_H, 0);
    arrowGeo.computeVertexNormals();
    arrowGeo.computeBoundingSphere();

    const hqArrowSpots = [6.2, curveLen - 6.2].map(sPos => {
      const u = T.MathUtils.clamp(sPos / curveLen, 0.01, 0.99);
      const p = curve.getPointAt(u), d = curve.getTangentAt(u);
      const l = Math.hypot(d.x, d.z) || 1;
      const tx = d.x / l, tz = d.z / l;
      const mesh = new T.Mesh(arrowGeo, hqMarkingMat);
      mesh.name = 'hq-oneway-arrow';
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      mesh.frustumCulled = false;
      mesh.renderOrder = 4;
      mesh.userData.keepInArrivalZone = true;
      mesh.userData.studioPassThrough = true;
      mesh.userData.noBatch = true;
      smoothRoadGroup.add(mesh);
      return { mesh, x: p.x, z: p.z, tx, tz, rotY: Math.atan2(tx, tz) };
    });

    const _bayDummy = new T.Object3D();
    _bayDummy.rotation.order = 'YXZ';
    const syncHqMarkingsHeight = () => {
      for (let i = 0; i < hqBoxSpecs.length; i++) {
        const b = hqBoxSpecs[i];
        const y0 = terrain.height(b.x0, b.z0);
        const y1 = terrain.height(b.x1, b.z1);
        const yMid = terrain.height(b.cx, b.cz);
        const yTop = Math.max((y0 + y1) * 0.5, yMid) + stripeLift;
        const pitch = -Math.atan2(y1 - y0, b.d);
        _bayDummy.position.set(b.cx, yTop + STRIPE_H * 0.5, b.cz);
        _bayDummy.rotation.set(pitch, b.rotY, 0);
        _bayDummy.scale.set(b.w, STRIPE_H, b.d);
        _bayDummy.updateMatrix();
        bayMesh.setMatrixAt(i, _bayDummy.matrix);
      }
      bayMesh.instanceMatrix.needsUpdate = true;
      bayMesh.computeBoundingSphere();

      for (const a of hqArrowSpots) {
        const yBack = terrain.height(a.x - a.tx * 1.0, a.z - a.tz * 1.0);
        const yFwd  = terrain.height(a.x + a.tx * 1.0, a.z + a.tz * 1.0);
        const yMid  = terrain.height(a.x, a.z);
        const yTop = Math.max((yBack + yFwd) * 0.5, yMid) + stripeLift;
        a.mesh.rotation.order = 'YXZ';
        a.mesh.position.set(a.x, yTop, a.z);
        a.mesh.rotation.set(-Math.atan2(yFwd - yBack, 2.0), a.rotY, 0);
        a.mesh.updateMatrix();
        a.mesh.updateMatrixWorld(true);
      }
    };
    syncHqMarkingsHeight();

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
      syncHqMarkingsHeight();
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
