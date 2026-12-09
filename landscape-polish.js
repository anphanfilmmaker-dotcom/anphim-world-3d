import * as T from 'three';
import { batchStaticGroup } from './batch-static.js';

export async function createLandscapePolish(scene, P, L, terrain, roads, registry, layers, report, A) {
  const root = new T.Group();
  root.name = 'campus-landscape-polish-step2';
  scene.add(root);

  const nature = './assets/v23/kenney_nature-kit/';

  // Nạp bộ models 3D thực tế theo yêu cầu của Sếp (City Free Pack & Nature Kit)
  let modelPineTall = null, modelPineRound = null, modelOak = null;
  let modelGarden = null, modelTree2 = null, modelTree6 = null;
  let modelBushSmall = null, modelBushDetailed = null, modelBush = null;

  try {
    [modelPineTall, modelPineRound, modelOak, modelGarden, modelTree2, modelTree6, modelBushSmall, modelBushDetailed, modelBush] = await Promise.all([
      registry.load(nature + 'tree_pineTallA.glb', 'tree').catch(() => null),
      registry.load(nature + 'tree_pineRoundA.glb', 'tree').catch(() => null),
      registry.load(nature + 'tree_oak.glb', 'tree').catch(() => null),
      registry.load('./assets/city-pack/garden1.glb', 'garden').catch(() => null),
      registry.load('./assets/city-pack/tree2.glb', 'tree').catch(() => null),
      registry.load('./assets/city-pack/tree6.glb', 'tree').catch(() => null),
      registry.load('./assets/city-pack/plant_bushSmall.glb', 'shrub').catch(() => null),
      registry.load('./assets/city-pack/plant_bushDetailed.glb', 'shrub').catch(() => null),
      registry.load('./assets/city-pack/plant_bush.glb', 'shrub').catch(() => null)
    ]);
  } catch (err) {
    console.warn('[POLISH] Error loading 3D foliage models:', err);
  }

  function placeModel(model, x, z, scale = 1.0, yaw = 0, parent = root, yOffset = 0.06) {
    if (!model) return null;
    const g = new T.Group();
    const clone = model.clone(true);
    const b = new T.Box3().setFromObject(clone);
    const c = b.getCenter(new T.Vector3());
    const minY = b.min.y;

    clone.position.set(-c.x * scale, -minY * scale, -c.z * scale);
    clone.scale.setScalar(scale);
    const isSmallFoliage = (model === modelBushSmall || model === modelBushDetailed || model === modelBush || model === modelGarden);
    clone.traverse(child => {
      if (child.isMesh) {
        child.castShadow = !isSmallFoliage;
        child.receiveShadow = true;
      }
    });
    g.add(clone);

    const y = terrain.height(x, z) + yOffset;
    g.position.set(x, y, z);
    g.rotation.y = yaw;
    parent.add(g);
    return g;
  }

  // 1. MATERIALS
  const bushMat1 = new T.MeshStandardMaterial({
    color: 0x5c9a3e, // Rich organic foliage green
    roughness: 0.86,
    metalness: 0.02
  });

  const bushMat2 = new T.MeshStandardMaterial({
    color: 0x3f7f3a, // Deep forest green
    roughness: 0.88,
    metalness: 0.02
  });

  const flowerWhiteMat = new T.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.6
  });

  const flowerPinkMat = new T.MeshStandardMaterial({
    color: 0xf5b7d8, // Cherry blossom pink
    roughness: 0.6
  });

  const roadWhiteMat = new T.MeshStandardMaterial({
    color: 0xf0f2f5,
    roughness: 0.4,
    metalness: 0.1
  });

  const planterStoneMat = new T.MeshStandardMaterial({
    color: 0xdcd8ce, // Cream limestone
    roughness: 0.75
  });

  const planterSoilMat = new T.MeshStandardMaterial({
    color: 0x3d352b, // Dark fertile soil
    roughness: 1.0
  });

  const waterBasinMat = new T.MeshStandardMaterial({
    color: 0x36a0b3, // Crisp transparent turquoise reflection pool
    roughness: 0.04,
    metalness: 0.28,
    transparent: true,
    opacity: 0.92
  });

  function addBox(parent, w, h, d, x, y, z, mat, rotY = 0) {
    const geo = new T.BoxGeometry(w, h, d);
    const m = new T.Mesh(geo, mat);
    m.position.set(x, y + h / 2, z);
    if (rotY) m.rotation.y = rotY;
    m.castShadow = true;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  }

  function addCyl(parent, r, h, x, y, z, mat, n = 16) {
    const geo = new T.CylinderGeometry(r, r, h, n);
    const m = new T.Mesh(geo, mat);
    m.position.set(x, y + h / 2, z);
    m.castShadow = true;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  }

  // 2. ORGANIC SHRUB & BUSH CLUSTERS (Bụi cây hữu cơ tự nhiên - Bỏ các thanh hộp cứng)
  const bushGroup = new T.Group();
  bushGroup.name = 'organic-bush-clusters';
  root.add(bushGroup);

  // We place natural clusters of rounded shrubs along key edges
  const bushSpheres = [];
  const sphereGeo = new T.IcosahedronGeometry(0.55, 1);

  function addBushCluster(cx, cz, count = 4, spread = 0.7, avgScale = 0.8) {
    for (let i = 0; i < count; i++) {
      const ang = (i / count) * Math.PI * 2 + Math.random() * 0.5;
      const r = Math.random() * spread;
      const x = cx + Math.cos(ang) * r;
      const z = cz + Math.sin(ang) * r;
      const y = terrain.height(x, z);
      const sc = avgScale * (0.75 + Math.random() * 0.45);
      const m = new T.Mesh(sphereGeo, i % 2 === 0 ? bushMat1 : bushMat2);
      m.scale.set(sc * 1.1, sc * 0.85, sc * 1.05);
      m.position.set(x, y + sc * 0.35, z);
      m.rotation.y = Math.random() * Math.PI * 2;
      m.castShadow = false;
      m.receiveShadow = true;
      bushGroup.add(m);
    }
  }

  // Chain of organic bushes along pathways (Mềm mại, tự nhiên như concept)
  function addBushChain(x1, z1, x2, z2, step = 1.3) {
    const len = Math.hypot(x2 - x1, z2 - z1);
    const count = Math.max(1, Math.floor(len / step));
    for (let i = 0; i <= count; i++) {
      const t = i / count;
      const x = x1 + (x2 - x1) * t;
      const z = z1 + (z2 - z1) * t;
      addBushCluster(x, z, 3, 0.45, 0.75);
    }
  }

  // Organic bush borders framing U-Turn Avenue
  // Arrival sidewalks are kept free of decorative shrubs.

  // Đã gỡ bỏ các cụm bồn garden1 & bụi cây tròn trong Central Commons để lối đi quang đãng
  const commonsGardenGroup = new T.Group();
  commonsGardenGroup.name = 'central-commons-gardens';
  root.add(commonsGardenGroup);

  // 3. CENTRAL U-TURN ISLAND GARDEN (Bùng binh đảo cây trung tâm U-Turn)
  const islandGroup = new T.Group();
  islandGroup.name = 'u-turn-central-island';
  root.add(islandGroup);

  // A single elongated island follows the U-turn. Its surface is sampled
  // from the terrain so it follows the ground instead of sitting on a box.
  const ix = 0, iz = 24.5, iy = terrain.height(ix, iz);
  const gardenMat = new T.MeshStandardMaterial({color: 0x648b4d, roughness: 1, side: T.DoubleSide});
  const edgeMat = new T.MeshStandardMaterial({color: 0xc4bba7, roughness: 1, side: T.DoubleSide});
  function halfWidth(z) {
    if (z < 24.5) return Math.sqrt(Math.max(0, 3.55**2 - (z - 24.5)**2));
    return 3.55;
  }
  function strip(inner, outer, material) {
    const verts=[], indices=[], rows=100, cols=16;
    for (let j=0;j<=rows;j++) {
      const z=21.0+(31.2-21.0)*j/rows, w=halfWidth(z);
      for (let i=0;i<=cols;i++) {
        const x=w*(inner+(outer-inner)*i/cols);
        verts.push(x,terrain.height(x,z)+0.045,z);
      }
    }
    for(let j=0;j<rows;j++) for(let i=0;i<cols;i++) {
      const k=j*(cols+1)+i;indices.push(k,k+cols+1,k+1,k+1,k+cols+1,k+cols+2);
    }
    const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(verts,3));g.setIndex(indices);g.computeVertexNormals();
    const m=new T.Mesh(g,material);m.receiveShadow=true;islandGroup.add(m);
  }
  // �� G? B? 100% TO�N B? C�Y V� B?I C�Y TRONG �?O V� L�NG �U?NG U-TURN THEO Y�U C?U C?A S?P
  // Gi? to�n b? kh�ng gian d?o ch? U quang d�ng, s?ch b�ng, th?m c? m?n mu?t kh�ng v?t c?n.
  const forecourtDeco = new T.Group();
  forecourtDeco.name = 'hq-forecourt-planters';
  root.add(forecourtDeco);
  // (hq-arrival-paving cũ đã gỡ bỏ hoàn toàn để tránh trùng lặp 2 lớp vỉa hè lòi ra đường chính)
  // Fine paving joints are visual lines only; the full forecourt remains walkable.
  const joints=[], jointMat=new T.LineBasicMaterial({color:0xaaa394,transparent:true,opacity:.55});
  function joint(x1,z1,x2,z2) {
    const n=Math.ceil(Math.hypot(x2-x1,z2-z1)/.4);
    for(let i=0;i<n;i++) for(const t of [i/n,(i+1)/n]) {
      const x=x1+(x2-x1)*t,z=z1+(z2-z1)*t;
      joints.push(x,terrain.height(x,z)+.12,z);
    }
  }
  for(let x=-10.5;x<=10.5;x+=1.25) joint(x,3.0,x,9.5);
  for(let z=3.25;z<=9.5;z+=1.25) joint(-10.5,z,10.5,z);
  const jg=new T.BufferGeometry();jg.setAttribute('position',new T.Float32BufferAttribute(joints,3));
  // Paving now rendered on terrain material.

  // 5. ROAD MARKINGS & ZEBRA CROSSINGS
  const markingsGroup = new T.Group();
  markingsGroup.name = 'road-markings';
  root.add(markingsGroup);

  function createZebraCrossing(cx, cz, rotY, stripes = 6, width = 2.2, stripeW = 0.38, gap = 0.28) {
    const totalLen = stripes * stripeW + (stripes - 1) * gap;
    const startOffset = -totalLen / 2 + stripeW / 2;
    for (let i = 0; i < stripes; i++) {
      const offset = startOffset + i * (stripeW + gap);
      const lx = offset * Math.cos(rotY);
      const lz = offset * Math.sin(rotY);
      const x = cx + lx, z = cz + lz;
      const y = terrain.height(x, z) + 0.025;
      addBox(markingsGroup, width, 0.015, stripeW, x, y, z, roadWhiteMat, rotY);
    }
  }

  // Zebra crossings at -46 and +46 removed per user request (eliminated orphaned white lines)

  // (Vach ke tim duong cu z <= 34 da go bo hoan toan; da co vach ke chu U chuan trong hq-gardens dung truoc z <= 31.5)

  // 6. MULTI-TIER TREE SYSTEM (Đã nạp sẵn models ở đầu hàm)

  // A focal tree inside the planted island; no decorative footprint lies on a path.
  const islandOak=modelOak.clone(true);
  islandOak.scale.setScalar(2.0);
  // islandOak removed per user request
  // islandOak.position.set(0,terrain.height(0,23.2)+.08,23.2);
  // Focal grove now authored by hq-gardens.js.
  // Layered low planting stays inside the island perimeter.
  // Đã thay thế bằng model garden1 và plant_bushSmall ở trên

  // Formal planted bays frame the entrance. Candidate footprints are
  // rejected against actual sampled roads and footpaths before placement.
  const hqGarden = new T.Group(); hqGarden.name='hq-designed-gardens'; root.add(hqGarden);
  const soil = new T.MeshStandardMaterial({color:0x426c39,roughness:1});
  const flower = new T.MeshStandardMaterial({color:0xe7e5cf,roughness:1});
  const trim = new T.MeshStandardMaterial({color:0xbfb49b,roughness:1});
  function circulationClear(x,z,r) {
    if(Math.abs(x)<2.5+r && z>=9 && z<=16.3) return false;
    for(const p of roads.paths) {
      let n=Math.max(20,Math.ceil(p.curve.getLength()*2));
      for(let i=0;i<=n;i++) {const q=p.curve.getPointAt(i/n);if(Math.hypot(q.x-x,q.z-z)<p.width/2+r+.12)return false;}
    }
    return true;
  }
  // Nội khu Campus đã quy hoạch đồng bộ chỉ dùng 2 loại cây tán tròn trong campus-greenery.js (dẹp hết thông đầu nhọn & cây GLB lẫn lộn).

  // Đảo trung tâm U-Turn giữ thảm cỏ sạch thoáng (đã gỡ hàng rào cây vuông và các cụm bụi tròn).

  // 7. ROOFTOP GREEN GARDENS (Vườn cây trên mái các khối terrace)
  const roofGardens = new T.Group();
  roofGardens.name = 'rooftop-gardens';
  root.add(roofGardens);

  // Rooftop gardens on AI Team & Hermes terrace roofs
  // Bồn cây đi theo vị trí và cỡ tòa trong physical-topology.json (độ lệch gốc đo trên tòa hạng B rộng 7m)
  for (const [legacyId, dy, dz] of [['ai', 6.3, 0], ['hermes', 4.5, 0], ['proj_24', 4.8, -1]]) {
    const b = L.buildings.find(q => q.legacyId === legacyId);
    if (!b) continue;
    const k = (L.grades[b.grade]?.[0] || 7) / 7, [rx, by, bz] = b.position, ry = by + dy * k, rz = bz + dz * k;
    addBox(roofGardens, 2.8 * k, 0.35 * k, 1.6 * k, rx, ry, rz, planterStoneMat);
    addBox(roofGardens, 2.5 * k, 0.4 * k, 1.3 * k, rx, ry, rz, bushMat1);
  }

    // 8. IT COURTYARD LANDSCAPE & PROMENADE (He San Trong Khu IT - Nen Da Am Dong Nhat)

  const itCourtyardGroup = new T.Group();

  itCourtyardGroup.name = 'it-courtyard-plaza';

  root.add(itCourtyardGroup);



  const plazaX = 33, plazaZ = 15.0, plazaY = terrain.height(plazaX, plazaZ);



  // Sân IT Tech Plaza: Giữ quang đãng, sạch sẽ 100%, không đặt bồn đá hay cây lớn che khuất lối đi



  // 9. FINANCE & ADMIN COURTYARDS LANDSCAPE — Đã dẹp bỏ các bồn đất/ghế đá cứng đặt chắn ngang lối đi bộ.
  const courtyardGreens = new T.Group();
  courtyardGreens.name = 'department-courtyards-greens';
  root.add(courtyardGreens);



  // 10. CENTRAL COMMONS — Đã gỡ bỏ các cụm bụi cầu tròn ven đường đi bộ.
  const commonsGreens = new T.Group();
  commonsGreens.name = 'central-commons-accents';
  root.add(commonsGreens);



  batchStaticGroup(root);
  console.log('[POLISH] Art D3 Landscape Composition & Polish completed!');

  return { root, bushGroup, islandGroup, forecourtDeco, markingsGroup, itCourtyardGroup, courtyardGreens, commonsGreens };

}
