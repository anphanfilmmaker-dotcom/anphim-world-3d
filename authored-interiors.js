import * as T from 'three';
import { mountReceptionCluster, mountMeetingChair } from './hq-reception-loader.js?v=3';
import { insideFloor } from './floor-geometry.js';

const accents = {hq: 0x829070, bank: 0x728d9b, documents: 0x8a9581, ai: 0x728d9d, project: 0x847f9a};
const rect = ([x0, z0, x1, z1]) => ({x: (x0+x1)/2, z: (z0+z1)/2, w: x1-x0, d: z1-z0});

function rounded(parent, w, h, d, r, material, x, y, z) {
  const b = Math.min(h/4, r/3), s = new T.Shape(), a = w/2-b, c = d/2-b;
  r = Math.min(r-b, a, c);
  s.moveTo(-a+r,-c); s.lineTo(a-r,-c); s.quadraticCurveTo(a,-c,a,-c+r);
  s.lineTo(a,c-r); s.quadraticCurveTo(a,c,a-r,c);
  s.lineTo(-a+r,c); s.quadraticCurveTo(-a,c,-a,c-r);
  s.lineTo(-a,-c+r); s.quadraticCurveTo(-a,-c,-a+r,-c);
  const shape = new T.ExtrudeGeometry(s, {
    depth:h-2*b, curveSegments:4, bevelEnabled:true, bevelSize:b, bevelThickness:b, bevelSegments:1
  });
  const mesh = new T.Mesh(shape.rotateX(-Math.PI/2).translate(0,b-h/2,0), material);
  mesh.position.set(x,y,z);
  mesh.castShadow = mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

function drawElevator({x, core:[x0,z0,x1,z1]}, wallHeight, {g, box, mat, M}) {
  const d = z1-z0;
  const door = new T.Group();
  door.name = 'elevator-door';
  door.position.set(x,0,z1);
  g.add(door);

  const maxSide = Math.min(x-x0, x1-x);
  const width = Math.min(1.50, Math.max(0.56, maxSide*2 - 0.14));
  const height = Math.min(2.12, Math.max(1.25, wallHeight - 0.24));
  const jamb = width < 1.0 ? 0.055 : 0.075, seam = 0.024, inset = 0.06;
  const leaf = (width-2*jamb-seam)/2;
  const aluminum = mat(0xd3dbdd, {roughness:0.38, metalness:0.38});
  const satin = mat(0xb0b7bb, {roughness:0.52, metalness:0.28});
  const reveal = mat(0x41494b), display = mat(0xc1ffec, {emissive:0x52f4c2, emissiveIntensity:1.35});
  const core = box(door,x1-x0,wallHeight,d-inset,M.wall,(x0+x1)/2-x,wallHeight/2,-(d+inset)/2);
  core.name = 'elevator-core';
  for (const side of [-1,1]) {
    const wing = (side < 0 ? x-x0 : x1-x)-width/2;
    if (wing > 0.005) box(door,wing,wallHeight,inset,M.wall,side*(width+wing)/2,wallHeight/2,-inset/2);
    box(door,jamb,height,inset,aluminum,side*(width-jamb)/2,height/2,-inset/2);
    box(door,leaf,height-jamb-0.035,0.035,satin,side*(leaf+seam)/2,(height-jamb+0.035)/2,-0.035);
  }
  box(door,width,wallHeight-height,inset,M.wall,0,(wallHeight+height)/2,-inset/2);
  box(door,width-2*jamb,height-jamb-0.035,0.004,reveal,0,(height-jamb+0.035)/2,-inset+0.003);
  box(door,width,jamb,inset,aluminum,0,height-jamb/2,-inset/2);
  box(door,width-2*jamb,0.035,inset,aluminum,0,0.0175,-inset/2);
  const indY = Math.min(height + 0.17, wallHeight - 0.08);
  box(door,0.27,0.105,0.016,reveal,0,indY,0.006);
  box(door,0.13,0.036,0.008,display,0,indY,0.016);
}

function drawCore(layout, next, kit) {
  const {g, box, M} = kit;
  if (layout.lift?.core) {
    drawElevator(layout.lift, Math.min(layout.height, 2.63) - 0.08, kit);
  } else if (layout.lift) {
    const {x,z,w,d} = rect(layout.lift);
    if (insideFloor([x,z], layout.outline)) {
      box(g, w, 0.18, d, M.dark, x, 0.09, z);
      box(g, w, 1.8, 0.13, M.steel, x, 0.9, z-d/2);
      for (const side of [-1,1]) box(g, 0.11, 1.8, d, M.safe, x+side*w/2, 0.9, z);
    }
  }
  if (!layout.stair) return;
  const {x,z,w,d} = rect(layout.stair);
  if (!insideFloor([x,z], layout.outline)) return;
  if (w < 1) {
    const height = next ? layout.height - 0.12 : 0.9;
    for (const side of [-1,1]) box(g, 0.05, height, 0.06, M.steel, x+side*0.29, height/2, z-d/3);
    for (let y = 0.18; y < height; y += 0.23) box(g, 0.58, 0.045, 0.08, M.steel, x, y, z-d/3);
    return;
  }
  if (!next) {
    box(g, w, 0.96, 0.08, M.steel, x, 0.48, z-d/2);
    for (const side of [-1,1]) box(g, 0.075, 0.96, d, M.steel, x+side*w/2, 0.48, z);
    return;
  }
  const count = Math.ceil(layout.height / 0.36), rise = layout.height / (count * 2);
  const landing = Math.min(0.85, d/3), tread = (d-landing)/count, half = (w-0.08)/2;
  box(g, w, 0.18, landing, M.wood, x, count*rise-0.09, z+(d-landing)/2);
  for (let i = 0; i < count; i++) {
    const stepZ = z-d/2+(i+0.5)*tread;
    box(g, half, rise+0.03, tread+0.025, M.wood, x-w/4, (i+0.5)*rise, stepZ);
    box(g, half, rise+0.03, tread+0.025, M.woodDark, x+w/4, (2*count-i-0.5)*rise, stepZ);
  }
}

function drawBriefGlass({x,z,rear,right,opening:[start,end]}, {g,box,mat}) {
  const height = 2.48, rail = 0.034;
  const frame = mat(0x507470, {metalness:0.24});
  const glass = mat(0x9ecfc8, {transparent:true,opacity:0.23,depthWrite:false,roughness:0.20});
  const partition = new T.Group();
  partition.name = 'brief-glass';
  g.add(partition);
  const side = new T.Group();
  side.position.x = x;
  side.rotation.y = -Math.PI/2;
  partition.add(side);
  const front = new T.Group();
  front.position.z = z;
  partition.add(front);
  const pane = (wall,a,b,track=0) => {
    const span = b-a, mid = (a+b)/2;
    const glazing = box(wall,span-rail,height-2*rail,0.012,glass,mid,height/2,track);
    glazing.castShadow = false;
    glazing.raycast = () => {};
    for (const edge of [a+rail/2,b-rail/2]) box(wall,rail,height,rail,frame,edge,height/2,track);
    for (const y of [rail/2,height-rail/2]) box(wall,span,rail,rail,frame,mid,y,track);
  };
  pane(side,rear,start);
  pane(side,end,z);
  box(side,z-rear,0.048,0.11,frame,(z+rear)/2,height,-0.035);
  const door = new T.Group();
  door.name = 'brief-sliding-door';
  side.add(door);
  pane(door,start-(end-start),start,-0.068);
  box(door,0.026,0.20,0.045,frame,start-0.10,1.04,-0.068);
  for (let i=0; i<3; i++) pane(front,x+(right-x)*i/3,x+(right-x)*(i+1)/3);
}

function drawBankPartitions(layout, {g, box, mat}) {
  const height = Math.min(2.58, layout.height - 0.35), rail = 0.036;
  const isExpense = layout.bankFloor === 'expense';
  const frame = mat(isExpense ? 0x5c4637 : 0x264b3b, {metalness: 0.28, roughness: 0.42});
  const brass = mat(0xcba24e, {metalness: 0.65, roughness: 0.28});
  const glass = mat(isExpense ? 0xd9cfc2 : 0xa5d5c9, {transparent: true, opacity: 0.22, depthWrite: false, roughness: 0.18});
  const pane = (parent, a, b, track = 0, h = height) => {
    const span = b - a;
    if (span < 0.08) return;
    const mid = (a + b) / 2;
    const glazing = box(parent, span - rail, h - 2 * rail, 0.014, glass, mid, h / 2, track);
    glazing.castShadow = false;
    glazing.raycast = () => {};
    for (const edge of [a + rail / 2, b - rail / 2]) box(parent, rail, h, rail, frame, edge, h / 2, track);
    for (const y of [rail / 2, h - rail / 2]) box(parent, span, rail, rail, frame, mid, y, track);
    // Chỉ đồng thau ngang tầm mắt chuẩn vách kính phòng VIP ngân hàng
    box(parent, span - rail, 0.022, 0.022, brass, mid, 1.12, track);
  };
  if (layout.bankGlass) {
    const {x, rear, front, opening: [o0, o1]} = layout.bankGlass;
    const p = new T.Group();
    p.name = 'bank-vip-glass';
    p.position.x = x;
    p.rotation.y = -Math.PI / 2;
    g.add(p);
    pane(p, rear, o0);
    pane(p, o1, front);
    // Dầm đầu cửa kính nối liền
    box(p, front - rear, 0.055, 0.08, frame, (front + rear) / 2, height, 0);
    // Cánh cửa kính mở lùa sang bên + tay nắm đồng thau
    pane(p, o0 - (o1 - o0) * 0.72, o0, -0.055, height - 0.06);
    box(p, 0.022, 0.42, 0.045, brass, o0 - 0.12, 1.08, -0.055);
  }
  if (layout.vaultGlass) {
    // Vách kính cường lực an ninh ngăn khu Két Sắt & Ngân Khố góc sau-trái Tầng 1
    const {x, z, left, rear, opening: [o0, o1]} = layout.vaultGlass;
    const steelFrame = mat(0x465154, {metalness: 0.45, roughness: 0.38});
    const vg = new T.Group();
    vg.name = 'bank-vault-glass';
    g.add(vg);
    const side = new T.Group();
    side.position.x = x;
    side.rotation.y = -Math.PI / 2;
    vg.add(side);
    pane(side, rear, o0);
    pane(side, o1, z);
    box(side, z - rear, 0.055, 0.075, steelFrame, (z + rear) / 2, height, 0);
    const front = new T.Group();
    front.position.z = z;
    vg.add(front);
    pane(front, left, x);
  }
}

function roomActivity(key, view) {
  const papers = (indices, missing = false) => (view.board?.rows || []).flatMap(row =>
    indices.flatMap(i => row.slots[i] === !missing ? [{focus: {section: 'project', id: row.project.id}}] : []));
  const files = (view.papers?.slots || []).flatMap(have => have === true ? [{focus: {section:'papers'}}] : []);
  const missions = items => (items || []).map(item => ({focus: {section:'mission',id:item.id}}));
  const milestones = (view.milestones || []).map((m,i) => ({tone: m.state, focus: {section:'milestone',id:i}}));
  const finance = view.finance;
  switch (key) {
    case 'reception': return missions(view.missions);
    case 'missions': return missions(view.allMissions?.open);
    case 'calendar': return (view.todayEvents || []).map(e => ({tone: e.done ? 'done' : 'current'}));
    case 'handover':
    case 'decision': return missions(view.allMissions?.open.filter(m => m.tag === 'Cần Input'));
    case 'finance':
    case 'transactions':
    case 'cashflow': return [...(finance?.incomes || []).map(() => ({tone:'done'})), ...(finance?.expenses || []).map(() => ({tone:'current'}))];
    case 'income':
    case 'vault':
    case 'payments':
    case 'vipIncome': return (finance?.incomes || []).map(() => ({tone:'done'}));
    case 'expense':
    case 'reconcile': return (finance?.expenses || []).map(() => ({tone:'current'}));
    case 'approval': return missions(view.inputs);
    case 'intake':
    case 'contracts': return papers([0,1]);
    case 'vat': return papers([2,3,4]);
    case 'handoverFiles': return papers([5]);
    case 'papers': return papers([0,1,2,3,4,5]);
    case 'missingFiles': return papers([0,1,2,3,4,5], true);
    case 'website':
    case 'trailer': return [...milestones, ...files];
    case 'milestones':
    case 'technical': return milestones;
    case 'projectArchive':
    case 'technicalArchive': return files;
    case 'marketing': return (view.posts || []).map(p => ({
      tone:p.status === 'published' ? 'done' : 'current',
      focus:view.type === 'ai' ? {section:'room',id:'marketing'} : {section:'post',id:p.id}
    }));
    default: return [];
  }
}

export function buildAuthoredStorey(layout, next, view, kit) {
  const {g, mat, M, box, cyl, group, walker} = kit;
  drawCore(layout, next, kit);
  for (const [x,z] of layout.zoneLights ?? []) {
    const light = new T.PointLight(0xffdbad,0,6);
    light.position.set(x,2.32,z);
    light.userData.nightIntensity = 28;
    g.add(light);
  }
  if (layout.briefGlass) drawBriefGlass(layout.briefGlass,kit);
  if (layout.bankGlass || layout.vaultGlass) drawBankPartitions(layout, kit);
  if (layout.balconyDoor) {
    // Cửa kính trượt mở ra ban công bên phải — khung đồng bộ màu trắng/kem với hệ thanh kính & tường xung quanh!
    const {x, z0, z1, frameColor = 0xdad3c4} = layout.balconyDoor;
    const span = z1 - z0, cz = (z0 + z1) / 2, h = Math.min(2.38, layout.height - 0.25);
    const doorG = group(x, cz, 0);
    doorG.name = 'balcony-sliding-door';
    const frameMat = mat(frameColor), trackMat = mat(0x98a29d), handleMat = mat(0x4b5854);
    const glassMat = new T.MeshStandardMaterial({
      color: 0x6ecac1, roughness: 0.14, metalness: 0.12, transparent: true, opacity: 0.38, depthWrite: false
    });
    // Khung bao đồng màu (trên, 2 trụ biên, ray trượt sát sàn)
    box(doorG, 0.10, 0.08, span + 0.12, frameMat, 0, h, 0);
    box(doorG, 0.11, 0.03, span + 0.10, trackMat, 0, 0.015, 0);
    for (const side of [-1, 1]) box(doorG, 0.10, h, 0.07, frameMat, 0, h / 2, side * (span / 2 + 0.025));
    // Cánh cố định phía bắc (-Z) & cánh trượt kéo mở rộng về phía bắc để chừa lối ra ban công
    const leafW = span * 0.50;
    const fixedZ = -span / 2 + leafW / 2;
    const slidZ = -span / 2 + leafW * 0.62;
    for (const [lx, lz] of [[-0.022, fixedZ], [0.022, slidZ]]) {
      box(doorG, 0.02, h - 0.10, leafW - 0.04, glassMat, lx, h / 2, lz).castShadow = false;
      box(doorG, 0.036, 0.045, leafW, frameMat, lx, 0.055, lz);
      box(doorG, 0.036, 0.045, leafW, frameMat, lx, h - 0.055, lz);
      for (const s of [-1, 1]) box(doorG, 0.036, h - 0.08, 0.04, frameMat, lx, h / 2, lz + s * (leafW / 2 - 0.02));
    }
    // Tay nắm mảnh gọn gàng
    cyl(doorG, 0.011, 0.36, handleMat, -0.02, 1.05, slidZ + leafW / 2 - 0.08, 8);
  }
  if (layout.outdoorTerrace) {
    // Hiển thị nguyên khu Sân Thượng Tầng 2 / Ban Công Tầng 3 ngay ngoài cửa trượt trong chế độ cutaway!
    const {x0, x1, z0, z1, hasPergola} = layout.outdoorTerrace;
    const w = x1 - x0, d = z1 - z0, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    const tG = group(0, 0, 0);
    tG.name = 'hq-outdoor-terrace';
    const deckMat = mat(0xb98856), deckDark = mat(0x8c633b), slabMat = mat(0xd8d2c5);
    const railMetal = mat(0x505a57), cushionMat = mat(0xefe7d6), whiteTop = mat(0xf6f3ec);
    const leafA = mat(0x4c8b47), leafB = mat(0x6ba353), potMat = mat(0xb97658);
    const railGlass = new T.MeshStandardMaterial({
      color: 0x7ed4cc, transparent: true, opacity: 0.38, roughness: 0.14, metalness: 0.12, depthWrite: false
    });
    // Sàn bê tông viền ngoài + sàn gỗ deck ngoài trời
    box(tG, w + 0.08, 0.05, d + 0.08, slabMat, cx, -0.025, cz).receiveShadow = true;
    box(tG, w - 0.22, 0.04, d - 0.32, deckMat, cx, 0.02, cz).receiveShadow = true;

    const addRail = (ax, az, bx, bz, h = 0.72) => {
      const dx = bx - ax, dz = bz - az, len = Math.hypot(dx, dz);
      const alongX = Math.abs(dx) >= Math.abs(dz);
      const mx = (ax + bx) / 2, mz = (az + bz) / 2;
      box(tG, alongX ? len : 0.04, h - 0.08, alongX ? 0.04 : len, railGlass, mx, h / 2 + 0.03, mz).castShadow = false;
      box(tG, alongX ? len : 0.06, 0.05, alongX ? 0.06 : len, railMetal, mx, 0.025, mz);
      box(tG, alongX ? len + 0.03 : 0.07, 0.04, alongX ? 0.07 : len + 0.03, railMetal, mx, h, mz);
      const n = Math.max(2, Math.round(len / 1.45) + 1);
      for (let i = 0; i < n; i++) {
        const t = i / (n - 1);
        box(tG, 0.045, h, 0.045, railMetal, ax + dx * t, h / 2, az + dz * t);
      }
    };
    const addPlanter = (px, pz, pw, pd) => {
      box(tG, pw, 0.30, pd, slabMat, px, 0.17, pz);
      const n = Math.max(1, Math.round(Math.max(pw, pd) / 0.58));
      for (let i = 0; i < n; i++) {
        const t = n === 1 ? 0 : (i / (n - 1) - 0.5);
        const bx = pw >= pd ? px + t * (pw - 0.42) : px;
        const bz = pd > pw ? pz + t * (pd - 0.42) : pz;
        const bush = new T.Mesh(new T.DodecahedronGeometry(0.22 + (i % 2) * 0.04, 0), i % 2 ? leafA : leafB);
        bush.position.set(bx, 0.42, bz);
        bush.castShadow = bush.receiveShadow = true;
        tG.add(bush);
      }
    };
    const addTree = (px, pz, s = 1) => {
      cyl(tG, 0.19 * s, 0.28 * s, potMat, px, 0.16 * s, pz, 10);
      cyl(tG, 0.045 * s, 0.42 * s, deckDark, px, 0.40 * s, pz, 8);
      const crown = new T.Mesh(new T.DodecahedronGeometry(0.34 * s, 0), leafA);
      crown.position.set(px, 0.78 * s, pz);
      crown.castShadow = crown.receiveShadow = true;
      tG.add(crown);
    };
    const addOutdoorLounge = (lx, lz) => {
      // Sofa ngoài trời hướng ra lan can kính + bàn trà mặt đá trắng (tách hẳn khỏi lối cửa!)
      box(tG, 0.62, 0.24, 1.55, deckDark, lx - 0.45, 0.16, lz);
      box(tG, 0.56, 0.11, 1.46, cushionMat, lx - 0.43, 0.33, lz);
      box(tG, 0.12, 0.38, 1.55, deckDark, lx - 0.72, 0.42, lz);
      box(tG, 0.10, 0.30, 1.44, cushionMat, lx - 0.64, 0.45, lz);
      box(tG, 0.54, 0.24, 0.90, deckDark, lx + 0.28, 0.16, lz);
      box(tG, 0.50, 0.04, 0.86, whiteTop, lx + 0.28, 0.30, lz);
    };

    // Lan can kính chu vi ban công / sân thượng
    addRail(x1 - 0.04, z0 + 0.04, x1 - 0.04, z1 - 0.04); // mặt phải
    addRail(x0 + 0.04, z0 + 0.04, x1 - 0.04, z0 + 0.04); // mặt sau
    if (hasPergola) {
      addRail(x0 + 0.04, z1 - 0.04, x1 - 0.04, z1 - 0.04); // mặt trước sân thượng tầng 2
      // Giàn lam gỗ Pergola đặt gọn ở KHU BẮC (z: [-5.0, -1.65]) -> chừa nguyên sảnh cửa (z: [-1.2, +1.2]) 100% thông thoáng!
      const pX0 = x0 + 0.45, pX1 = x1 - 0.45, pZ0 = -4.95, pZ1 = -1.65, pH = 1.72;
      for (const px of [pX0, pX1]) for (const pz of [pZ0, pZ1]) box(tG, 0.10, pH, 0.10, railMetal, px, pH / 2 + 0.04, pz);
      for (const px of [pX0, pX1]) box(tG, 0.10, 0.10, pZ1 - pZ0 + 0.2, railMetal, px, pH + 0.04, (pZ0 + pZ1) / 2);
      for (let i = 0; i <= 7; i++) {
        const pz = pZ0 + i * (pZ1 - pZ0) / 7;
        box(tG, pX1 - pX0 + 0.24, 0.06, 0.09, deckMat, (pX0 + pX1) / 2, pH + 0.10, pz);
      }
      addOutdoorLounge(cx - 0.05, -3.30);
      // Khu bàn café tròn mặt đá trắng ở KHU NAM (z = +2.55)
      cyl(tG, 0.045, 0.48, railMetal, cx, 0.28, 2.55, 8);
      cyl(tG, 0.40, 0.045, whiteTop, cx, 0.54, 2.55, 14);
      for (const [dx, dz] of [[-0.58, 0], [0.58, 0], [0, -0.58], [0, 0.58]]) {
        box(tG, 0.30, 0.30, 0.30, deckDark, cx + dx, 0.19, 2.55 + dz);
        box(tG, 0.27, 0.06, 0.27, cushionMat, cx + dx, 0.36, 2.55 + dz);
      }
      addPlanter(x1 - 0.42, -3.30, 0.45, 2.8);
      addPlanter(x1 - 0.42, 2.60, 0.45, 2.1);
      addPlanter(cx, z0 + 0.40, 2.4, 0.45);
      addTree(x0 + 0.55, z1 - 0.55, 1.0);
      addTree(x1 - 0.50, z1 - 0.55, 0.95);
    } else {
      // Ban công Sky Loggia Tầng 3: sofa đặt lùi khu bắc (z = -3.4), lối ra cửa (z = [-1.0, +1.0]) hoàn toàn thông thoáng!
      addOutdoorLounge(cx + 0.08, -3.45);
      addPlanter(cx, z0 + 0.38, 1.0, 0.42);
      addPlanter(x1 - 0.34, -4.85, 0.38, 1.5);
      addTree(x1 - 0.42, z1 - 0.45, 0.88);
    }
  }
  const palette = view.type === 'marketing' ? 'ai' : view.type;
  const oak = mat(0xc7a07e), walnut = mat(0x926b52), cream = mat(0xffeed7);
  const metal = mat(0x3e4645), stone = mat(0xc8c2b6), lining = mat(0xcfb08c);
  const fabric = mat(accents[palette] || accents.project), linen = mat(0xe3c9a7);
  const breakdownColors = [0xc56350,0x378b87,0xd6a349,0x717eaa,0x8e647d,0x79966b];
  const breakdownSwatches = breakdownColors.map(color => mat(color));
  const rugFinish = mat(0xc6b89d), studioRug = mat(view.type === 'marketing' ? 0xb77d66 : 0xcdb19f);
  for (const [[ax,az],[bx,bz]] of layout.reviewCurtains ?? []) {
    const rail = group((ax+bx)/2,(az+bz)/2-0.08);
    rail.name = 'review-curtain';
    const span = bx-ax;
    const curtain = mat(0x527b80);
    box(rail,span,0.026,0.042,metal,0,layout.height-0.34,0);
    for (const side of [-1,1]) for (let i=0;i<7;i++) {
      rounded(rail,0.042,layout.height-0.64,0.066,0.013,curtain,
        side*(span/2-0.04-i*0.041),(layout.height-0.10)/2,(i%2)*0.019);
    }
  }
  const desks = {ai: 0, dispatch: 0, execution: 1};
  const shelfOffsets = new Map();
  const tone = state => state === 'done' ? M.ok : state === 'todo' ? M.filed : M.paper;
  const fixtures = layout.fixtures.map(([, , ...bounds]) => bounds);
  const occupied = [...fixtures, layout.stair, layout.lift?.core ?? layout.lift].filter(Boolean);
  const fits = (x,z,w,d) => [-0.5,0,0.5].every(i => [-0.5,0,0.5].every(j =>
    insideFloor([x+w*i,z+d*j],layout.outline)));
  const clear = (x,z,w,d) => fits(x,z,w,d) && occupied.every(([x0,z0,x1,z1]) =>
    x+w/2 <= x0 || x-w/2 >= x1 || z+d/2 <= z0 || z-d/2 >= z1);
  const rug = (o,dz,w,d,finish) => {
    const offset = new T.Vector3(0,0,dz).applyEuler(o.rotation);
    if (fits(o.position.x+offset.x,o.position.z+offset.z,w,d)) {
      rounded(o,w,0.014,d,0.10,finish,0,0.006,dz).castShadow = false;
    }
  };
  const legs = (o,w,d,h,finish) => {
    for (const x of [-1,1]) for (const z of [-1,1]) cyl(o,0.027,h,finish,x*(w/2-0.1),h/2,z*(d/2-0.08),8);
  };
  const seat = (x,z,turn = 0,focus,upholstery = fabric) => {
    // Mặt đệm ngồi đúng 54cm (khoảng hở tới mặt bàn 74cm đúng 20cm), đỉnh tựa lưng 97cm
    const o = group(x,z,turn,focus);
    legs(o,0.48,0.47,0.49,metal);
    rounded(o,0.48,0.09,0.47,0.07,upholstery,0,0.495,0);
    for (const side of [-1,1]) cyl(o,0.018,0.38,metal,side*0.18,0.71,0.19,8);
    rounded(o,0.46,0.26,0.09,0.04,upholstery,0,0.84,0.20);
    occupied.push([x-0.25,z-0.25,x+0.25,z+0.25]);
    return o;
  };
  const highSeat = (x,z,turn = 0,focus,upholstery = fabric) => {
    // Ghế bar cao studio cho khu bàn làm việc nhóm cao bên phải (có gác chân & tựa lưng thấp đồng bộ 1 màu)
    const o = group(x,z,turn,focus);
    legs(o,0.40,0.40,0.66,metal);
    box(o,0.34,0.025,0.025,metal,0,0.24,-0.15);
    box(o,0.34,0.025,0.025,metal,0,0.24,0.15);
    box(o,0.025,0.025,0.34,metal,-0.15,0.24,0);
    box(o,0.025,0.025,0.34,metal,0.15,0.24,0);
    rounded(o,0.40,0.08,0.40,0.08,upholstery,0,0.69,0);
    for (const side of [-1,1]) cyl(o,0.016,0.22,metal,side*0.14,0.79,0.16,8);
    rounded(o,0.38,0.14,0.08,0.035,upholstery,0,0.88,0.17);
    occupied.push([x-0.225,z-0.225,x+0.225,z+0.225]);
    return o;
  };
  const plant = (o,pot = mat(0xb97658)) => {
    cyl(o,0.18,0.29,pot,0,0.145,0,12);
    cyl(o,0.155,0.03,walnut,0,0.295,0,12);
    for (let i=0; i<6; i++) {
      const a = i*Math.PI/3, leaf = rounded(o,0.11,0.07,0.29,0.038,
        mat(i%2 ? 0x55784c : 0x768d56),0,0.42+(i%3)*0.10,0);
      leaf.position.x = Math.sin(a)*0.09; leaf.position.z = Math.cos(a)*0.09;
      leaf.rotation.set(-0.55-(i%3)*0.21,a,0,'YXZ');
    }
  };
  const privateDesk = (o,w,d,items,focus) => {
    const ink = mat(0x384351);
    const blue = mat(0x3888cf, {emissive:0x1468cc,emissiveIntensity:0.65});
    const led = mat(0x89d8fa, {emissive:0x32a6ff,emissiveIntensity:1.5});
    const mainZ = -d/2+0.26, returnX = w/2-0.24;
    rounded(o,w,0.065,0.52,0.032,oak,0,0.746,mainZ).name = 'private-desk-top';
    rounded(o,0.48,0.065,d-0.52,0.032,oak,returnX,0.746,0.26).name = 'private-desk-return';
    box(o,0.10,0.71,0.38,ink,-w/2+0.11,0.355,mainZ);
    box(o,0.32,0.71,d-0.12,ink,returnX,0.355,0);
    box(o,w-0.54,0.022,0.024,led,-0.21,0.708,mainZ+0.21);
    for (const sx of [-0.68,0.04]) {
      rounded(o,0.24,0.029,0.19,0.016,ink,sx,0.791,mainZ);
      box(o,0.045,0.22,0.042,ink,sx,0.91,mainZ-0.04);
      rounded(o,0.63,0.36,0.052,0.02,ink,sx,1.10,mainZ-0.06);
      box(o,0.575,0.31,0.007,blue,sx,1.10,mainZ-0.03);
    }
    items.slice(0,3).forEach((item,i) =>
      box(o,0.255,0.023,0.135,tone(item.tone),returnX,0.79+i*0.025,0.17,item.focus));
    seat(o.position.x-0.33,o.position.z+d/2+0.265,0,focus).name = 'private-desk-chair';
    const accent = new T.PointLight(0x4096ff,1.5,4.1);
    accent.position.set(-0.3,1.26,mainZ);
    accent.userData.nightIntensity = 17;
    o.add(accent);
  };
  const drawHqFixture = (kind,o,w,d,items,focus,key) => {
    const {x,z} = o.position;
    const table = (height,finish) => {
      legs(o,w,d,height-0.04,metal);
      rounded(o,w,0.08,d,0.07,finish,0,height,0);
    };
    const screen = (width,height,depth,cx,cy,cz,finish = M.screenOff,link) => {
      rounded(o,width,height,depth,0.022,metal,cx,cy,cz);
      return box(o,width-0.06,height-0.06,0.008,finish,cx,cy,cz+depth/2,link);
    };
    const papers = (count,width,height,spacing) => {
      for (let i=0;i<count;i++) {
        const px = ((i+0.5)/count-0.5)*width;
        box(o,Math.min(width/count-0.035,0.26),0.016,0.15,i%2 ? cream : linen,
          px,height,spacing*((i%3)-1));
      }
    };
    switch (kind) {
      case 'breakdownTable': {
        // 1 bàn dài studio 3 module xếp dọc (nếu d > w) có ghế dọc 2 bên + 2 ghế ở 2 đầu bàn, đồng bộ 1 màu (`fabric`)
        const vertical = d > w;
        const modCount = 3;
        for (let i = 0; i < modCount; i++) {
          const module = new T.Group();
          module.name = 'breakdown-module';
          const offset = (i - (modCount - 1) / 2) * (vertical ? d / modCount : w / modCount);
          const mw = vertical ? w : w / modCount, md = vertical ? d / modCount : d;
          if (vertical) module.position.z = offset;
          else module.position.x = offset;
          o.add(module);
          legs(module, mw, md, 0.71, metal);
          rounded(module, mw, 0.078, md, 0.06, oak, 0, 0.75, 0);
          box(module, vertical ? 0.15 : 0.25, 0.02, vertical ? 0.25 : 0.15, metal, 0, 0.798, 0);
          box(module, vertical ? 0.012 : 0.18, 0.006, vertical ? 0.18 : 0.012, stone, 0, 0.81, 0);
          for (const side of [-1, 1]) {
            const px = vertical ? side * (mw * 0.26) : side * 0.61;
            const pz = vertical ? side * (md * 0.28) : side * 0.24;
            box(module, vertical ? 0.13 : 0.18, 0.016, vertical ? 0.18 : 0.13, side > 0 ? cream : linen, px, 0.797, pz);
          }
        }
        if (vertical) {
          const perSide = 6;
          for (const side of [-1, 1]) {
            for (let i = 0; i < perSide; i++) {
              const cz = z + ((i + 0.5) / perSide - 0.5) * d;
              seat(x + side * (w / 2 + 0.30), cz, side * Math.PI / 2, focus, fabric).name = 'breakdown-side-chair';
            }
            // Ghế ở 2 đầu bàn (bắc z - d/2 - 0.32 quay hướng nam Math.PI; nam z + d/2 + 0.32 quay hướng bắc 0)
            seat(x, z + side * (d / 2 + 0.32), side > 0 ? 0 : Math.PI, focus, fabric).name = 'breakdown-head-chair';
          }
        } else {
          for (const side of [-1, 1]) {
            for (let i = 0; i < 9; i++)
              seat(x + ((i + 0.5) / 9 - 0.5) * w, z + side * (d / 2 + 0.30), side > 0 ? 0 : Math.PI, focus, fabric).name = 'breakdown-side-chair';
            seat(x + side * (w / 2 + 0.32), z, side * Math.PI / 2, focus, fabric).name = 'breakdown-head-chair';
          }
        }
        return true;
      }
      case 'reviewScreen':
      case 'gameTv':
        screen(w,kind === 'reviewScreen' ? 1.21 : 0.68,d,0,1.36,0);
        return true;
      case 'gameConsole':
        rounded(o,w,0.32,d,0.04,walnut,0,0.25,0);
        rounded(o,0.30,0.065,d*0.65,0.024,metal,-w*0.23,0.45,0);
        box(o,0.10,0.012,0.014,M.screenOn,-w*0.23,0.45,d*0.33);
        for (const offset of [0.10,0.29]) {
          rounded(o,0.13,0.033,0.10,0.014,metal,w*offset,0.43,0.01);
          cyl(o,0.013,0.012,M.ok,w*offset+0.033,0.45,0.01,8);
        }
        return true;
      case 'storyBeats':
      case 'artDirectionSide':
      case 'briefMoodboard':
      case 'sceneStrips': {
        const story = kind === 'storyBeats', strips = kind === 'sceneStrips';
        box(o,w,story ? 0.88 : 1.0,d,story ? metal : walnut,0,1.61,0);
        const colors = kind === 'briefMoodboard' ? [0xc89568,0x688b80,0xdac5a4,0x879fab,0x986762,0xd4b16e]
          : breakdownColors;
        const columns = strips ? 4 : story ? 8 : 12;
        for (let i=0;i<columns;i++) {
          const pitch = w/columns, cx = (i-(columns-1)/2)*pitch;
          for (let row=0;row<3;row++) {
            const h = strips || story ? 0.15 : 0.16+0.04*((i+row)%3);
            box(o,pitch*0.71,h,0.012,mat(colors[(i+2*row)%colors.length]),
              cx+(row-1)*0.017,1.33+row*0.27,d/2+0.006);
          }
        }
        return true;
      }
      case 'materialTable':
      case 'standupTable': {
        // Khu làm việc nhóm bên phải: bàn cao studio + ghế bar cao (`highSeat`), trên mặt bàn có Laptop mở + sổ sách tài liệu + cốc nước
        const h = kind === 'standupTable' ? 1.01 : 0.98;
        table(h, oak);
        const topY = h + 0.042;
        const bodyMat = mat(0x2b313a, { roughness: 0.35, metalness: 0.55 });
        const keyMat = mat(0x1b1f26, { roughness: 0.6 });
        const screenGlow = mat(0x7cc4fa, { emissive: 0x3182ce, emissiveIntensity: 0.45, roughness: 0.2 });
        const addLaptop = (lx, lz, ry) => {
          const lg = new T.Group();
          lg.position.set(lx, topY, lz);
          lg.rotation.y = ry;
          // Đế laptop + bàn phím
          box(lg, 0.34, 0.014, 0.23, bodyMat, 0, 0.007, 0);
          box(lg, 0.28, 0.005, 0.11, keyMat, 0, 0.016, -0.02);
          box(lg, 0.09, 0.004, 0.055, mat(0x454e5c), 0, 0.015, 0.072);
          // Màn hình mở nghiêng ~105°
          const lid = new T.Group();
          lid.position.set(0, 0.014, -0.11);
          lid.rotation.x = -0.26;
          box(lid, 0.34, 0.22, 0.011, bodyMat, 0, 0.11, 0);
          box(lid, 0.31, 0.19, 0.004, screenGlow, 0, 0.11, 0.007);
          lg.add(lid);
          o.add(lg);
        };
        const addDocStack = (dx, dz, ry, coverHex) => {
          const dg = new T.Group();
          dg.position.set(dx, topY, dz);
          dg.rotation.y = ry;
          box(dg, 0.23, 0.018, 0.17, cream, 0, 0.009, 0);
          box(dg, 0.22, 0.014, 0.16, mat(coverHex), 0.01, 0.025, 0.005);
          o.add(dg);
        };
        if (kind === 'materialTable') {
          addLaptop(-w * 0.26, -0.02, 0.14);
          addDocStack(w * 0.04, 0.04, -0.18, 0x3b6e8c);
          mountReceptionCluster(o, ['Textured.002_185'], { w: 0.32, h: 0.07, d: 0.24, x: w * 0.28, y: topY, z: -0.03, rotY: -0.25 });
          cyl(o, 0.035, 0.085, cream, -w * 0.08, topY + 0.042, -0.14, 12);
        } else {
          addDocStack(-w * 0.30, 0.03, 0.22, 0xb86b3a);
          addLaptop(w * 0.02, -0.02, -0.08);
          addDocStack(w * 0.30, 0.02, -0.15, 0x4f7a65);
          cyl(o, 0.035, 0.085, mat(0xd99b4e), w * 0.20, topY + 0.042, -0.14, 12);
        }
        for (let i = 0; i < 4; i++)
          highSeat(x + (i - 1.5) * 0.48, z + d / 2 + 0.27, 0, focus, fabric).name = kind + '-seat';
        return true;
      }
      case 'productionDesk': {
        // Bàn làm việc chuẩn 74cm: màn hình có chân đế nhôm thanh lịch, bàn phím chi tiết + chuột + lót chuột + sổ tay
        legs(o, w, d, 0.69, metal);
        rounded(o, w, 0.05, d, 0.06, oak, 0, 0.715, 0);
        const topY = 0.74;
        const standMat = mat(0xb8c0ca, { roughness: 0.3, metalness: 0.7 });
        const padMat = mat(0x2c3440, { roughness: 0.85 });
        const keycapMat = mat(0x232931, { roughness: 0.55 });
        const mouseMat = mat(0xdfe5ec, { roughness: 0.35, metalness: 0.25 });
        for (const side of [-1, 1]) {
          const cx = side * w / 4, at = [x + cx, z + d / 2 + 0.30];
          const agent = side === -1 ? (view.aiAgents || view.agents)?.[desks[key]] : null;
          const active = !!agent?.active, link = agent ? {section: 'agent', id: agent.id} : null;
          // Chân đế màn hình đặt sát mặt bàn + cổ trụ nối lên màn hình
          box(o, 0.16, 0.012, 0.12, standMat, cx, topY + 0.006, -0.13);
          box(o, 0.034, 0.14, 0.024, standMat, cx, topY + 0.078, -0.15);
          screen(0.46, 0.28, 0.028, cx, topY + 0.26, -0.135, active ? M.screenOn : M.screenOff, link).name = 'production-screen';
          // Tấm lót chuột dài + Bàn phím có hàng phím nổi + Chuột máy tính bên tay phải
          box(o, 0.54, 0.004, 0.20, padMat, cx + 0.03, topY + 0.002, 0.08);
          box(o, 0.30, 0.014, 0.105, keycapMat, cx - 0.04, topY + 0.011, 0.08, link);
          box(o, 0.26, 0.005, 0.075, mat(0x3a4350), cx - 0.04, topY + 0.020, 0.078);
          rounded(o, 0.052, 0.020, 0.085, 0.018, mouseMat, cx + 0.19, topY + 0.012, 0.085);
          // Cốc nước nhỏ bên góc bàn
          cyl(o, 0.028, 0.072, side < 0 ? cream : mat(0x6c8ca1), cx - 0.27, topY + 0.036, -0.02, 10);
          seat(...at, 0, link || focus).name = 'production-seat';
          if (agent) walker(active ? M.active : M.idle,
            [{at, look: [at[0], z], sit: true, work: active, wait: 10}], {focus: link});
        }
        return true;
      }
      case 'printCabinet':
      case 'rollingCabinet': {
        const printer = kind === 'printCabinet';
        rounded(o,w,0.55,d,0.044,walnut,0,0.34,0);
        for (const side of [-1,1]) {
          box(o,w*0.40,0.43,0.014,oak,side*w/4,0.35,d/2);
          box(o,w*0.15,0.021,0.023,metal,side*w/4,0.47,d/2+0.01);
          if (!printer) for (const end of [-1,1])
            cyl(o,0.049,0.035,metal,side*(w/2-0.12),0.065,end*(d/2-0.075),12).rotation.z = Math.PI/2;
        }
        if (printer) {
          rounded(o,w*0.76,0.22,d*0.53,0.045,stone,0,0.72,-d*0.14);
          box(o,w*0.47,0.035,0.018,metal,0,0.72,d*0.135);
          box(o,w*0.38,0.015,0.24,cream,0,0.70,d*0.22);
        } else {
          const docCount = Math.min(6, Math.max(2, Math.floor((w - 0.14) / 0.28)));
          const span = Math.max(0, w - 0.38);
          items.slice(0, docCount).forEach((item, i) => {
            const dx = docCount === 1 ? 0 : (i / (docCount - 1) - 0.5) * span;
            box(o, 0.22, 0.027, 0.15, tone(item.tone), dx, 0.628, 0.045, item.focus).name = 'project-document';
          });
        }
        return true;
      }
      case 'huddleTable':
        cyl(o,0.082,0.69,metal,0,0.36,0,12);
        cyl(o,0.24,0.055,metal,0,0.04,0,20);
        cyl(o,w/2,0.075,oak,0,0.74,0,28);
        for (let i=0;i<4;i++) {
          const turn = i*Math.PI/2, r = w/2+0.26;
          seat(x+r*Math.sin(turn),z+r*Math.cos(turn),turn,focus,breakdownSwatches[i]).name = 'huddle-seat';
        }
        return true;
      case 'breakdownCafe':
      case 'ceoBar': {
        const bar = kind === 'ceoBar';
        rounded(o,w,0.88,d,0.043,walnut,0,0.47,0);
        rounded(o,w,0.065,d,0.028,stone,0,0.93,0);
        rounded(o,0.32,0.23,Math.min(d-0.06,0.29),0.025,metal,-w*0.30,1.07,0);
        box(o,0.16,0.066,0.14,stone,-w*0.30,1.12,d*0.40);
        cyl(o,0.049,0.074,cream,-w*0.30,1.003,d*0.36,12);
        const fridge = mat(0x718989,{metalness:0.35});
        box(o,0.39,0.62,0.028,fridge,w*0.30,0.43,d/2);
        box(o,0.13,0.028,0.023,metal,w*0.30,0.66,d/2+0.025);
        for (const end of [-1,0,1]) cyl(o,0.039,0.16,M.screenOn,end*0.12,1.04,0,12);
        if (bar) for (const i of [-1,0,1]) {
          const stool = group(x+i*0.46,z-d/2-0.34,0,focus);
          stool.name = 'bar-stool';
          cyl(stool,0.14,0.045,metal,0,0.040,0,16);
          cyl(stool,0.035,0.61,metal,0,0.33,0,12);
          cyl(stool,0.15,0.066,oak,0,0.64,0,16);
        }
        return true;
      }
      case 'gardenBench':
        legs(o,w,d,0.40,metal);
        rounded(o,w,0.068,d,0.04,oak,0,0.43,0);
        return true;
      case 'billiards': {
        const felt = mat(0x35645d), ballColors = [cream,M.block,oak,M.ok];
        legs(o,w,d,0.68,walnut);
        rounded(o,w,0.21,d,0.09,walnut,0,0.735,0);
        rounded(o,w-0.14,0.024,d-0.15,0.046,felt,0,0.85,0);
        for (const px of [-1,0,1]) for (const pz of [-1,1])
          cyl(o,0.056,0.018,metal,px*(w/2-0.087),0.861,pz*(d/2-0.086),12).name = 'billiards-pocket';
        for (let i=0;i<10;i++) {
          const ball = new T.Mesh(new T.SphereGeometry(0.025,8,6),ballColors[i%4]);
          ball.position.set((i%4-1.5)*0.058+0.36,0.884,(Math.floor(i/4)-1)*0.058);
          o.add(ball);
        }
        return true;
      }
      case 'cueRack':
        box(o,w,0.67,d,walnut,0,1.50,0);
        for (let i=0;i<5;i++) cyl(o,0.013,0.86,oak,(i-2)*0.17,1.42,d/2,8).rotation.z = (i-2)*0.035;
        return true;
      case 'privateDesk':
        privateDesk(o,w,d,items,focus);
        return true;
      case 'beanbag':
        rounded(o,w,0.23,d,0.10,mat(0xb1977b),0,0.135,0);
        rounded(o,w*0.77,0.23,d*0.75,0.09,mat(0xb1977b),0,0.23,-d*0.06).rotation.x = 0.24;
        return true;
      case 'musicConsole':
        table(0.65,walnut);
        box(o,0.39,0.055,0.25,metal,0,0.72,0);
        cyl(o,0.117,0.018,metal,0,0.755,0,20);
        cyl(o,0.035,0.020,oak,0,0.759,0,12);
        for (const side of [-1,1]) {
          box(o,0.16,0.30,0.16,metal,side*w*0.36,0.845,0);
          cyl(o,0.051,0.01,stone,side*w*0.36,0.82,0.084,12).rotation.x = Math.PI/2;
        }
        return true;
      case 'readingLamp':
        cyl(o,0.11,0.044,metal,0,0.034,0,16);
        cyl(o,0.018,1.34,metal,0,0.72,0,12);
        rounded(o,0.245,0.18,0.245,0.04,cream,0,1.36,0);
        return true;
      case 'lookbookShelf':
      case 'magazineShelf':
      case 'readingShelf':
        box(o,w,0.92,d,walnut,0,0.46,0);
        for (let tier=0;tier<2;tier++) {
          box(o,w-0.06,0.30,0.025,metal,0,0.30+tier*0.37,d/2);
          const count = Math.floor(w/0.10)-1;
          for (let i=0;i<count;i++) {
            const item = kind === 'lookbookShelf' ? items[6+tier*count+i] : null;
            const book = box(o,0.064,0.19+(i%3)*0.028,0.056,item ? tone(item.tone) : i%3 ? oak : fabric,
              (i-(count-1)/2)*0.10,0.26+tier*0.37+(i%3)*0.014,d/2+0.039,item?.focus);
            if (item) book.name = 'project-document';
          }
        }
        return true;
      case 'receptionDesk': {
        if (view.type === 'hq') {
          // Cụm Quầy tiếp tân nguyên bộ 1:1 — lùi qua trái khớp mép tường, cạnh phải áp sát tường trước
          mountReceptionCluster(
            o,
            ['Reception_4', 'Monitor_01.003_330', 'Textured.002_185', 'OfficeChair_Modern.012_331'],
            {
              w: 2.05, h: 1.25, d: 2.05,
              x: -0.42, z: -0.14,
              rotY: Math.PI,
              recolor: {
                Pam_desk: 0xe3dcd0, // đá kem ấm đồng bộ tone phòng HQ
                wood: 0x9b7048,     // gỗ óc chó/sồi ấm đồng bộ bàn & kệ HQ
              },
            }
          );
          return true;
        }
        const front = w/2-0.08;
        rounded(o,w-0.10,0.08,d-0.10,0.035,oak,-0.035,0.74,0);
        rounded(o,0.26,0.10,d-0.10,0.04,metal,front-0.07,0.05,0);
        const fascia = rounded(o,0.16,0.97,d,0.05,walnut,front,0.545,0);
        fascia.name = 'reception-fascia';
        for (const side of [-1,1]) {
          rounded(o,w-0.04,0.70,0.045,0.015,walnut,0,0.36,side*(d/2-0.04));
          seat(x-w/2-0.30,z+side*0.43,-Math.PI/2,focus).name = 'reception-staff-chair';
          box(o,0.23,0.018,0.30,metal,-0.12,0.789,side*0.43);
        }
        rounded(o,0.24,0.08,d,0.03,stone,front-0.04,1.06,0);
        items.slice(0,3).forEach((item,i) =>
          box(o,0.15,0.02,0.12,tone(item.tone),front-0.04,1.11,(i-1)*0.24,item.focus));
        return true;
      }
      case 'guestWorkTable':
      case 'briefTable': {
        const guest = kind === 'guestWorkTable';
        // Chuẩn công thái học đời thực (ISO 9241 / BIFMA): mặt trên bàn đúng 74cm (dày 5cm, tâm 0.715m, gầm 69cm)
        legs(o, w, d, 0.69, metal);
        rounded(o, w, 0.05, d, 0.06, oak, 0, 0.715, 0);
        for (const side of [-1,1]) {
          const count = guest ? 3 : (view.type === 'hq' ? 4 : 5);
          for (let i=0;i<count;i++) {
            const across = ((i+0.5)/count-0.5)*(kind === 'briefTable' ? w * 0.92 : d);
            if (!guest && view.type === 'hq') {
              const chG = group(x + across, z + side * (d / 2 + 0.40), 0, focus);
              chG.name = 'briefTable-chair';
              // Ghế xoay da nâu: mặt đệm ngồi ~54cm (khoảng hở tới mặt bàn 74cm đúng 20cm), đỉnh tựa lưng 114cm
              mountMeetingChair(chG, { w: 0.82, h: 1.14, d: 0.82, rotY: side > 0 ? Math.PI : 0 });
              occupied.push([x + across - 0.30, z + side * (d / 2 + 0.40) - 0.30, x + across + 0.30, z + side * (d / 2 + 0.40) + 0.30]);
            } else {
              const chair = kind === 'briefTable'
                ? seat(x+across,z+side*(d/2+0.32),side > 0 ? 0 : Math.PI,focus)
                : seat(x+side*(w/2+0.32),z+across,side*Math.PI/2,focus);
              chair.name = kind+'-chair';
            }
          }
        }
        if (!guest && view.type === 'hq') {
          // 2 ghế xoay da nâu ở 2 đầu và cuối bàn họp (tổng 4 + 4 + 2 = 10 ghế chuẩn phòng họp)
          for (const end of [-1, 1]) {
            const hx = x + end * (w / 2 + 0.44);
            const headG = group(hx, z, 0, focus);
            headG.name = 'briefTable-head-chair';
            mountMeetingChair(headG, { w: 0.82, h: 1.14, d: 0.82, rotY: end > 0 ? -Math.PI / 2 : Math.PI / 2 });
            occupied.push([hx - 0.30, z - 0.30, hx + 0.30, z + 0.30]);
          }
          // 2 chiếc điện thoại nhỏ đặt sát mặt bàn mới (y = 0.742m) + 1 cuốn sổ mở
          const phoneBodyMat = mat(0x1f242b, { roughness: 0.35, metalness: 0.45 });
          const phoneScreenMat = mat(0x5da9e9, { emissive: 0x2b6cb0, emissiveIntensity: 0.45, roughness: 0.2 });
          const addPhone = (px, pz, ry) => {
            const pg = new T.Group();
            pg.position.set(px, 0.741, pz);
            pg.rotation.y = ry;
            box(pg, 0.085, 0.012, 0.165, phoneBodyMat, 0, 0.006, 0);
            box(pg, 0.072, 0.003, 0.145, phoneScreenMat, 0, 0.013, 0);
            o.add(pg);
          };
          addPhone(-w * 0.28, d * 0.18, 0.28);
          addPhone(w * 0.24, -d * 0.16, -0.42);
          mountReceptionCluster(o, ['Textured.002_185'], { w: 0.38, h: 0.08, d: 0.28, x: 0.02, y: 0.740, z: 0.04, rotY: 0.15 });
        }
        if (guest) {
          for (const at of [-d*0.24,d*0.24]) {
            box(o,0.27,0.024,0.17,metal,0,0.752,at).name = 'guest-work-power';
            for (const side of [-1,1]) box(o,0.046,0.005,0.027,stone,side*0.058,0.766,at);
          }
        }
        return true;
      }
      case 'showcase': {
        const background = mat(0x454746), posterColors = [0xb7784b,0x59766e,0x7d91a0];
        box(o,w,1.22,d,background,0,1.55,0);
        for (const [i,color] of posterColors.entries()) {
          const px = (i-1)*w/3;
          box(o,1.10,1.07,0.028,metal,px,1.55,d/2).name = 'showcase-poster-frame';
          box(o,1.00,0.97,0.014,mat(color),px,1.55,d/2+0.023);
          box(o,0.47,0.65,0.008,i === 1 ? cream : metal,px+0.08,1.62,d/2+0.033).rotation.z = -0.24;
          box(o,0.76,0.16,0.008,i === 1 ? metal : oak,px-0.02,1.24,d/2+0.034);
        }
        return true;
      }
      case 'awardPlinth': {
        rounded(o, w, 0.77, d, 0.035, walnut, 0, 0.39, 0);
        // 1 Cúp Vàng (bục sau) + 1 Cúp Bạc (bục trước) sang trọng: đế đá đen 2 tầng + thân ly cúp LatheGeometry + 2 quai cong
        const isGold = z < -4.0;
        const trophyMat = mat(isGold ? 0xf2c84b : 0xdce4ee, { metalness: 0.85, roughness: 0.22 });
        const darkBase = mat(0x1e242b, { roughness: 0.4, metalness: 0.2 });
        // Đế 2 tầng + biển tên nhỏ
        box(o, 0.20, 0.055, 0.20, darkBase, 0, 0.805, 0);
        box(o, 0.15, 0.035, 0.15, darkBase, 0, 0.850, 0);
        box(o, 0.11, 0.028, 0.006, trophyMat, 0, 0.805, 0.102);
        // Thân ly cúp xoay tròn mềm mại
        const pts = [
          new T.Vector2(0.001, 0.00),
          new T.Vector2(0.060, 0.00),
          new T.Vector2(0.048, 0.025),
          new T.Vector2(0.022, 0.065),
          new T.Vector2(0.020, 0.115),
          new T.Vector2(0.042, 0.145),
          new T.Vector2(0.088, 0.225),
          new T.Vector2(0.112, 0.315),
          new T.Vector2(0.118, 0.340),
          new T.Vector2(0.102, 0.340),
          new T.Vector2(0.084, 0.245),
          new T.Vector2(0.001, 0.165),
        ];
        const cupMesh = new T.Mesh(new T.LatheGeometry(pts, 20), trophyMat);
        cupMesh.position.set(0, 0.868, 0);
        cupMesh.castShadow = true;
        cupMesh.receiveShadow = true;
        o.add(cupMesh);
        // 2 quai cúp cong đối xứng hai bên
        const handleGeo = new T.TorusGeometry(0.062, 0.011, 8, 16, Math.PI * 1.15);
        for (const side of [-1, 1]) {
          const hMesh = new T.Mesh(handleGeo, trophyMat);
          hMesh.position.set(side * 0.102, 1.115, 0);
          hMesh.rotation.z = side > 0 ? -Math.PI * 0.56 : Math.PI * 0.42;
          hMesh.castShadow = true;
          o.add(hMesh);
        }
        return true;
      }
      case 'guestLockers':
      case 'briefCabinet': {
        const locker = kind === 'guestLockers', count = locker ? 5 : 3;
        if (locker && view.type === 'hq') {
          // o.position.z = 4.355, turn = Math.PI (+z cục bộ đi vào trong phòng -Z world), vạch tường mặt trước ở z_world = 4.53
          // d = 0.58m (half = 0.29m) -> z_local = +0.17 => lưng tủ ở z_world = 4.355 - 0.17 + 0.29 = 4.475 (khít mép trong tường, 0mm xuyên tường!)
          mountReceptionCluster(
            o,
            ['Cabinet1.007_59', 'u_a_low.001_163', 'u_a_low.006_206', 'Cabinet1.005_68', 'Cabinet1.003_52', 'printer.001_14'],
            { w: w * 1.12, h: 1.24, d: 0.58, z: 0.17, rotY: 0 }
          );
          return true;
        }
        if (!locker && view.type === 'hq') {
          // Kéo tủ sau lưng phòng họp áp sát khít vách kính phòng họp (z = -1.55)
          o.position.z += 0.13;
        }
        rounded(o,w,0.65,d,0.04,walnut,0,0.35,0);
        for (let i=0;i<count;i++) {
          const cx = (i-(count-1)/2)*w/count;
          box(o,w/count-0.032,0.52,0.018,oak,cx,0.35,d/2);
          box(o,0.064,0.024,0.018,metal,cx,0.49,d/2+0.016);
        }
        if (!locker) {
          if (view.type === 'hq') {
            // Tủ sau lưng phòng họp: thêm máy in trắng + 2 hộp hồ sơ (xoay thẳng vuông vức) + xấp giấy & bìa hồ sơ + hộp bút
            mountReceptionCluster(o, ['printer.001_14'], { w: 0.56, h: 0.36, d: 0.40, x: -w * 0.28, y: 0.675, z: 0.01, rotY: 0 });
            mountReceptionCluster(o, ['u_a_low.001_163', 'u_a_low.006_206'], { w: 0.36, h: 0.26, d: 0.30, x: w * 0.06, y: 0.675, z: 0.01, rotY: -0.18 });
            box(o, 0.24, 0.045, 0.18, cream, w * 0.30, 0.698, 0.01);
            box(o, 0.22, 0.020, 0.16, mat(0x3a6a8c), w * 0.30, 0.730, 0.01);
            cyl(o, 0.036, 0.11, metal, w * 0.42, 0.73, -0.04, 10);
          } else {
            box(o,0.42,0.045,0.22,cream,-w*0.26,0.70,0);
            for (let i=0;i<3;i++) cyl(o,0.051,0.17,M.screenOn,w*0.16+i*0.13,0.77,0,12);
          }
        }
        return true;
      }
      case 'briefTv':
        box(o,w,1.05,d,metal,0,1.70,0);
        box(o,w-0.09,0.96,0.008,M.screenOff,0,1.70,d/2+0.004);
        return true;
      case 'breakdownRug':
        rounded(o,w,0.022,d,0.14,mat(0xb0a18c),0,0.013,0).castShadow = false;
        rounded(o,w-0.13,0.013,d-0.13,0.09,mat(0xcdc0ac),0,0.027,0).castShadow = false;
        return true;
      case 'guestRug':
        rounded(o,w,0.022,d,0.14,mat(0x9b826a),0,0.013,0).castShadow = false;
        rounded(o,w-0.13,0.013,d-0.13,0.09,mat(0xc5af94),0,0.027,0).castShadow = false;
        return true;
      case 'coffeeTable':
        table(0.38,walnut);
        return true;
      case 'stool':
        cyl(o,0.125,0.36,metal,0,0.18,0,12);
        cyl(o,Math.min(w,d)/2,0.09,oak,0,0.38,0,16);
        return true;
      case 'cafeCounter': {
        rounded(o,w,0.88,d,0.06,walnut,0,0.48,0);
        rounded(o,w,0.065,d,0.032,stone,0,0.95,0);
        const fridge = mat(0x939fa1,{metalness:0.33});
        box(o,0.03,0.63,0.65,fridge,-w/2,0.38,0.62);
        box(o,0.044,0.028,0.36,metal,-w/2-0.017,0.62,0.62);
        box(o,0.41,0.28,0.47,metal,0.045,1.12,-0.52);
        box(o,0.15,0.10,0.42,stone,-0.18,1.20,-0.52);
        for (const dz of [-0.61,-0.43]) cyl(o,0.065,0.09,cream,-0.18,1.085,dz,12);
        for (const [i,dz] of [0.09,0.28,0.47].entries()) {
          cyl(o,0.060,0.18,mat(0x92bcc5),0.10,1.07,dz,12);
          cyl(o,0.033,0.036,i === 1 ? cream : metal,0.10,1.18,dz,12);
        }
        for (const dz of [-0.72,0,0.72]) {
          const stool = group(x-w/2-0.44,z+dz,0,focus);
          stool.name = 'self-serve-stool';
          cyl(stool,0.14,0.045,metal,0,0.04,0,16);
          cyl(stool,0.035,0.62,metal,0,0.34,0,12);
          cyl(stool,0.15,0.066,oak,0,0.66,0,16);
        }
        return true;
      }
      default: return false;
    }
  };
  // Nội thất chuyên biệt NGÂN HÀNG THẬT (Tầng 1: Sảnh THU xanh lục bảo + két sắt + quầy thu 3 ô; Tầng 2: Khu CHI hổ phách + quầy giải ngân + đối soát + phòng Giám đốc duyệt chi)
  const bankIsExpense = layout.bankFloor === 'expense';
  const bankMarble = mat(0xf2eee5, {roughness: 0.35});
  const bankWalnut = mat(0x694a36, {roughness: 0.62});
  const bankBrass = mat(0xcba24e, {metalness: 0.68, roughness: 0.26});
  const bankEmerald = mat(0x1f6242, {roughness: 0.58});
  const bankCognac = mat(0xb56436, {roughness: 0.56});
  const bankLeather = bankIsExpense ? bankCognac : bankEmerald;
  const bankGlowIn = mat(0x34d399, {emissive: 0x10b981, emissiveIntensity: 0.85, roughness: 0.25});
  const bankGlowOut = mat(0xf59e0b, {emissive: 0xd97706, emissiveIntensity: 0.85, roughness: 0.25});
  const bankShield = mat(0xbce6df, {transparent: true, opacity: 0.26, depthWrite: false, roughness: 0.14});
  const bankSteel = mat(0x6c757a, {metalness: 0.55, roughness: 0.35});
  const bankDarkSteel = mat(0x3a4247, {metalness: 0.45, roughness: 0.42});
  const bankCashGreen = mat(0x3d9970, {roughness: 0.72});
  const bankGoldBar = mat(0xe3b84b, {metalness: 0.78, roughness: 0.22});
  const drawBankFixture = (kind, o, w, d, items, focus, key) => {
    const {x, z} = o.position;
    switch (kind) {
      case 'tellerCounter':
      case 'disbursementCounter': {
        const isOut = kind === 'disbursementCounter';
        const accentMat = isOut ? bankCognac : bankEmerald;
        const ledMat = isOut ? bankGlowOut : bankGlowIn;
        const bays = 3, bayW = w / bays;
        // Chân đế kim loại + thân quầy ốp gỗ óc chó + bảng ốp mặt trước màu thương hiệu THU/CHI + nẹp đồng thau
        box(o, w - 0.10, 0.08, d - 0.10, bankDarkSteel, 0, 0.04, 0);
        rounded(o, w, 0.96, d * 0.68, 0.04, bankWalnut, 0, 0.54, d * 0.14);
        box(o, w - 0.20, 0.68, 0.03, accentMat, 0, 0.52, d * 0.48);
        // 3 đường chỉ đồng thau ngang mặt tiền quầy
        for (const fy of [0.24, 0.52, 0.80]) box(o, w - 0.16, 0.022, 0.04, bankBrass, 0, fy, d * 0.49);
        // Mặt bàn làm việc nhân viên bên trong (cao 0.76m) & mặt đá marble giao dịch trên cùng (cao 1.05m)
        rounded(o, w - 0.06, 0.055, d * 0.62, 0.03, oak, 0, 0.75, -d * 0.18);
        rounded(o, w + 0.04, 0.075, d * 0.44, 0.04, bankMarble, 0, 1.05, d * 0.26);
        // Vách kính bảo vệ trong suốt + trụ đồng thau chia 3 khoang giao dịch + đèn báo số quầy
        for (let b = 0; b <= bays; b++) {
          const px = -w / 2 + b * bayW;
          box(o, 0.038, 0.74, 0.038, bankBrass, px, 1.44, d * 0.24);
          if (b > 0 && b < bays) {
            // Vách ngăn riêng tư giữa các ô giao dịch
            const div = box(o, 0.018, 0.66, d * 0.72, bankShield, px, 1.40, -d * 0.06);
            div.castShadow = false;
            div.raycast = () => {};
          }
        }
        // Thanh khung trên cùng vách kính + tấm kính từng ô (chừa khe giao dịch 0.18m sát mặt đá!)
        box(o, w + 0.02, 0.038, 0.042, bankBrass, 0, 1.81, d * 0.24);
        for (let b = 0; b < bays; b++) {
          const bx = -w / 2 + (b + 0.5) * bayW;
          const shield = box(o, bayW - 0.08, 0.54, 0.016, bankShield, bx, 1.52, d * 0.24);
          shield.castShadow = false;
          shield.raycast = () => {};
          // Hộp đèn báo số khoang THU / CHI phát sáng trên đỉnh mỗi quầy
          box(o, 0.34, 0.11, 0.06, bankDarkSteel, bx, 1.90, d * 0.24);
          box(o, 0.26, 0.055, 0.07, ledMat, bx, 1.90, d * 0.24);
          // Máy tính giao dịch viên + bàn phím + máy đếm tiền / tập chứng từ
          box(o, 0.36, 0.24, 0.03, bankDarkSteel, bx - 0.24, 0.94, -d * 0.12);
          box(o, 0.32, 0.20, 0.01, M.screenOn, bx - 0.24, 0.94, -d * 0.14);
          box(o, 0.24, 0.018, 0.10, bankDarkSteel, bx - 0.24, 0.79, -d * 0.28);
          // Máy đếm tiền mini (Tầng 1) hoặc khay chứng từ giải ngân + con dấu đỏ (Tầng 2)
          if (!isOut) {
            box(o, 0.18, 0.12, 0.18, bankSteel, bx + 0.28, 0.84, -d * 0.14);
            box(o, 0.13, 0.025, 0.07, bankCashGreen, bx + 0.28, 0.91, -d * 0.14);
            // Xấp tiền / biên lai thu ngay khe giao dịch
            if (items[b]) box(o, 0.18, 0.024, 0.10, bankCashGreen, bx + 0.04, 1.10, d * 0.26, items[b].focus);
          } else {
            box(o, 0.22, 0.032, 0.16, cream, bx + 0.26, 0.80, -d * 0.16);
            cyl(o, 0.028, 0.06, mat(0xb83b3b), bx + 0.42, 0.81, -d * 0.16, 10); // con dấu chi
            if (items[b]) box(o, 0.20, 0.024, 0.12, bankGlowOut, bx + 0.04, 1.10, d * 0.26, items[b].focus);
          }
          // Ghế nhân viên phía sau quầy (quay mặt ra Nam +Z) & ghế khách giao dịch phía trước (quay mặt vào Bắc -Z)
          seat(x + bx, z - d / 2 - 0.34, Math.PI, focus, bankLeather).name = isOut ? 'disbursement-staff-chair' : 'teller-staff-chair';
          seat(x + bx, z + d / 2 + 0.34, 0, focus, bankLeather).name = isOut ? 'disbursement-guest-chair' : 'teller-guest-chair';
        }
        // 1 giao dịch viên ngân hàng ngồi trực tại quầy giữa
        walker(isOut ? M.idle : M.active, [{at: [x, z - d / 2 - 0.34], look: [x, z + 0.8], sit: true, work: true, wait: 12}], {focus});
        return true;
      }
      case 'bankVault': {
        // Phòng Két Sắt Ngân Hàng thật: khối thép titan + cửa tròn khổng lồ + vô-lăng khóa đồng thau vàng + ngăn ký gửi!
        rounded(o, w, 1.88, d, 0.06, bankSteel, 0, 0.94, 0);
        box(o, w - 0.10, 1.72, 0.06, bankDarkSteel, 0, 0.94, d / 2 - 0.01);
        // Cánh cửa két tròn nổi bằng thép sáng + 4 chốt khóa thép
        cyl(o, 0.46, 0.10, bankSteel, -0.18, 0.96, d / 2 + 0.04, 24).rotation.x = Math.PI / 2;
        cyl(o, 0.39, 0.11, bankDarkSteel, -0.18, 0.96, d / 2 + 0.045, 24).rotation.x = Math.PI / 2;
        // Vô-lăng đồng thau vàng trung tâm cửa két (trục + 4 nan chéo)
        cyl(o, 0.08, 0.16, bankBrass, -0.18, 0.96, d / 2 + 0.09, 14).rotation.x = Math.PI / 2;
        for (let i = 0; i < 4; i++) {
          const spoke = box(o, 0.036, 0.44, 0.036, bankBrass, -0.18, 0.96, d / 2 + 0.13);
          spoke.rotation.z = i * Math.PI / 4;
        }
        // Bản lề nặng bên trái + bảng mã số điện tử & đèn xanh an ninh bên phải
        for (const hy of [0.62, 1.30]) box(o, 0.10, 0.14, 0.09, bankBrass, -0.64, hy, d / 2 + 0.04);
        box(o, 0.24, 0.32, 0.04, bankDarkSteel, 0.46, 1.12, d / 2 + 0.03);
        box(o, 0.16, 0.07, 0.05, bankGlowIn, 0.46, 1.22, d / 2 + 0.03);
        // 3 hàng ô tủ ký gửi (safety deposit boxes) cạnh cửa két
        for (let r = 0; r < 3; r++) box(o, 0.26, 0.13, 0.04, bankBrass, 0.46, 0.46 + r * 0.17, d / 2 + 0.03);
        return true;
      }
      case 'goldRack': {
        // Kệ thép ngân khố xếp chồng thỏi vàng & khay tiền mặt thu vào
        for (const sx of [-w / 2 + 0.05, w / 2 - 0.05]) for (const sz of [-d / 2 + 0.05, d / 2 - 0.05])
          box(o, 0.05, 1.38, 0.05, bankDarkSteel, sx, 0.69, sz);
        for (const sy of [0.16, 0.62, 1.08]) {
          box(o, w, 0.04, d, bankSteel, 0, sy, 0);
          // Thỏi vàng sáng bóng & bó tiền xanh xếp ngăn nắp
          for (let c = 0; c < 4; c++) {
            const gx = (c - 1.5) * (w / 4.4);
            box(o, 0.17, 0.08, 0.26, sy > 0.5 ? bankGoldBar : bankCashGreen, gx, sy + 0.06, 0);
            if (sy > 0.5) box(o, 0.15, 0.07, 0.24, bankGoldBar, gx, sy + 0.13, 0);
          }
        }
        return true;
      }
      case 'rateBoard':
      case 'cashflowBoard': {
        // Bảng tỷ giá LED / Bảng biểu đồ dòng tiền treo tường sau chuẩn ngân hàng
        const isFlow = kind === 'cashflowBoard';
        box(o, w, 1.16, d, bankDarkSteel, 0, 1.72, 0);
        box(o, w + 0.04, 0.04, d + 0.02, bankBrass, 0, 2.30, 0);
        box(o, w + 0.04, 0.04, d + 0.02, bankBrass, 0, 1.14, 0);
        // Header thương hiệu trên bảng
        box(o, w - 0.10, 0.22, 0.02, isFlow ? bankCognac : bankEmerald, 0, 2.15, d / 2 + 0.01);
        if (!isFlow) {
          // 4 dòng LED hiển thị số quầy & tỷ giá sáng rực
          for (let r = 0; r < 4; r++) {
            const ry = 1.90 - r * 0.20;
            box(o, w * 0.34, 0.065, 0.016, cream, -w * 0.26, ry, d / 2 + 0.012);
            box(o, w * 0.22, 0.065, 0.016, bankGlowIn, w * 0.06, ry, d / 2 + 0.012);
            box(o, w * 0.20, 0.065, 0.016, bankGlowOut, w * 0.33, ry, d / 2 + 0.012);
          }
        } else {
          // Biểu đồ cột so sánh Ngân sách & Chi phí dự án
          const heights = [0.58, 0.42, 0.68, 0.35, 0.52, 0.62, 0.46];
          heights.forEach((bh, idx) => {
            const bx = (idx - 3) * (w / 8.2);
            box(o, 0.16, bh, 0.018, idx % 2 ? bankGlowOut : bankGlowIn, bx, 1.24 + bh / 2, d / 2 + 0.012);
          });
        }
        return true;
      }
      case 'stanchionLine': {
        // Hàng rào trụ đồng thau + dây nhung phân luồng xếp hàng ngân hàng (đồng màu tầng THU/CHI)
        const posts = 5, ropeMat = bankLeather;
        for (let i = 0; i < posts; i++) {
          const px = -w / 2 + i * (w / (posts - 1));
          cyl(o, 0.12, 0.03, bankBrass, px, 0.015, 0, 14);
          cyl(o, 0.022, 0.84, bankBrass, px, 0.44, 0, 10);
          cyl(o, 0.042, 0.06, bankBrass, px, 0.88, 0, 12);
          if (i < posts - 1) {
            const span = w / (posts - 1), mx = px + span / 2;
            box(o, span * 0.36, 0.032, 0.032, ropeMat, px + span * 0.18, 0.78, 0).rotation.z = -0.18;
            box(o, span * 0.32, 0.032, 0.032, ropeMat, mx, 0.73, 0);
            box(o, span * 0.36, 0.032, 0.032, ropeMat, px + span * 0.82, 0.78, 0).rotation.z = 0.18;
          }
        }
        return true;
      }
      case 'queueKiosk': {
        // Máy cảm ứng lấy số thứ tự ngân hàng đứng ngay cửa chính
        const scrGlow = bankIsExpense ? bankGlowOut : bankGlowIn;
        rounded(o, 0.44, 0.06, 0.42, 0.03, bankDarkSteel, 0, 0.03, 0);
        rounded(o, 0.34, 1.24, 0.24, 0.04, bankDarkSteel, 0, 0.66, 0);
        box(o, 0.36, 0.04, 0.26, bankBrass, 0, 1.28, 0);
        const scr = box(o, 0.28, 0.34, 0.04, bankDarkSteel, 0, 1.18, 0.11);
        scr.rotation.x = -0.35;
        const glow = box(o, 0.24, 0.28, 0.014, scrGlow, 0, 1.19, 0.13);
        glow.rotation.x = -0.35;
        box(o, 0.12, 0.04, 0.04, cream, 0, 0.88, 0.13);
        return true;
      }
      case 'atmWall': {
        // Cụm 2 máy nộp/rút tiền tự động CDM / ATM đặt áp tường trong sảnh
        const count = 2, unitW = w / count - 0.10;
        const atmAccent = bankLeather, slotGlow = bankIsExpense ? bankGlowOut : bankGlowIn;
        for (let i = 0; i < count; i++) {
          const ux = (i - 0.5) * (w / count);
          rounded(o, unitW, 1.68, d, 0.04, bankDarkSteel, ux, 0.84, 0);
          box(o, unitW - 0.06, 0.20, 0.03, atmAccent, ux, 1.54, d / 2 + 0.01);
          box(o, unitW - 0.04, 0.025, 0.035, bankBrass, ux, 1.43, d / 2 + 0.01);
          box(o, unitW * 0.68, 0.34, 0.02, M.screenOn, ux, 1.18, d / 2 + 0.01);
          box(o, unitW * 0.56, 0.08, 0.10, bankSteel, ux, 0.88, d / 2 + 0.03);
          box(o, unitW * 0.36, 0.035, 0.03, bankBrass, ux - 0.08, 0.72, d / 2 + 0.01);
          box(o, 0.09, 0.025, 0.03, slotGlow, ux + 0.16, 0.72, d / 2 + 0.01);
        }
        return true;
      }
      case 'bankRug': {
        const border = bankIsExpense ? mat(0x9b795c) : mat(0x2d5e48);
        const inner = bankIsExpense ? mat(0xd8cfc2) : mat(0xcfd9d2);
        rounded(o, w, 0.020, d, 0.10, border, 0, 0.010, 0).castShadow = false;
        rounded(o, w - 0.18, 0.014, d - 0.18, 0.07, inner, 0, 0.022, 0).castShadow = false;
        return true;
      }
      case 'bankBench': {
        // Băng ghế chờ bọc da cao cấp chân đồng thau
        legs(o, w, d, 0.22, bankBrass);
        rounded(o, w, 0.14, d, 0.05, bankWalnut, 0, 0.28, 0);
        rounded(o, w - 0.08, 0.12, d - 0.08, 0.05, bankLeather, 0, 0.40, 0.03);
        rounded(o, w - 0.08, 0.44, 0.14, 0.05, bankLeather, 0, 0.62, -d / 2 + 0.09);
        for (const sx of [-1, 1]) rounded(o, 0.09, 0.28, d - 0.06, 0.04, bankWalnut, sx * (w / 2 - 0.05), 0.48, 0);
        return true;
      }
      case 'bankFiling': {
        // Tủ lưu hồ sơ & chứng từ ngân hàng gỗ óc chó + tay nắm đồng thau
        rounded(o, w, 1.38, d, 0.04, bankWalnut, 0, 0.69, 0);
        rounded(o, w + 0.02, 0.045, d + 0.02, 0.02, bankMarble, 0, 1.40, 0);
        const cols = Math.max(2, Math.round(w / 0.62));
        for (let c = 0; c < cols; c++) {
          const cx = ((c + 0.5) / cols - 0.5) * (w - 0.08);
          for (let r = 0; r < 3; r++) {
            const ry = 0.24 + r * 0.42;
            box(o, (w - 0.12) / cols - 0.04, 0.36, 0.02, oak, cx, ry, d / 2);
            box(o, 0.12, 0.022, 0.03, bankBrass, cx, ry + 0.08, d / 2 + 0.015);
          }
        }
        return true;
      }
      case 'vipDesk':
      case 'cfoDesk': {
        // Bàn giao dịch VIP Tầng 1 / Bàn Giám đốc duyệt chi chữ L Tầng 2
        const isCfo = kind === 'cfoDesk';
        if (isCfo) {
          rounded(o, w, 0.07, d * 0.56, 0.04, bankWalnut, 0, 0.75, -d * 0.22);
          rounded(o, w * 0.34, 0.07, d * 0.44, 0.04, bankWalnut, w * 0.33, 0.75, d * 0.28);
          box(o, w - 0.12, 0.72, d * 0.48, bankWalnut, 0, 0.36, -d * 0.22);
          box(o, w * 0.30, 0.72, d * 0.40, bankWalnut, w * 0.33, 0.36, d * 0.28);
          box(o, w - 0.18, 0.03, 0.03, bankBrass, 0, 0.54, d * 0.04);
          // 2 màn hình duyệt chi + con dấu đỏ + tập hồ sơ Cần Input
          for (const sx of [-0.34, 0.16]) {
            box(o, 0.42, 0.26, 0.03, bankDarkSteel, sx, 0.96, -d * 0.24);
            box(o, 0.38, 0.22, 0.01, M.screenOn, sx, 0.96, -d * 0.26);
          }
          cyl(o, 0.034, 0.07, mat(0xb83b3b), w * 0.34, 0.82, d * 0.16, 10);
          items.slice(0, 3).forEach((item, idx) =>
            box(o, 0.22, 0.026, 0.15, tone(item.tone), w * 0.32, 0.80 + idx * 0.028, d * 0.32, item.focus));
        } else {
          rounded(o, w, 0.74, d * 0.82, 0.04, bankWalnut, 0, 0.37, 0);
          rounded(o, w + 0.04, 0.065, d, 0.04, bankMarble, 0, 0.76, 0);
          box(o, w - 0.16, 0.026, 0.03, bankBrass, 0, 0.52, d * 0.42);
          box(o, 0.38, 0.24, 0.03, bankDarkSteel, -0.32, 0.94, -0.10);
          box(o, 0.34, 0.20, 0.01, M.screenOn, -0.32, 0.94, -0.12);
          box(o, 0.18, 0.11, 0.18, bankSteel, 0.36, 0.84, -0.06);
          items.slice(0, 2).forEach((item, idx) =>
            box(o, 0.20, 0.024, 0.13, bankCashGreen, 0.04 + idx * 0.22, 0.81, 0.16, item.focus));
        }
        // Ghế chuyên viên / Giám đốc phía sau & 2 ghế khách / trình ký phía trước
        seat(x, z - d / 2 - 0.33, Math.PI, focus, bankLeather).name = kind + '-exec-chair';
        for (const gx of [-0.42, 0.42]) seat(x + gx, z + d / 2 + 0.34, 0, focus, bankLeather).name = kind + '-guest-chair';
        return true;
      }
      case 'vipSofa': {
        legs(o, w, d, 0.14, bankBrass);
        rounded(o, w, 0.20, d, 0.07, bankLeather, 0, 0.24, 0);
        rounded(o, w - 0.10, 0.48, 0.20, 0.08, bankLeather, 0, 0.54, -d / 2 + 0.12);
        for (const sx of [-1, 1]) rounded(o, 0.16, 0.32, d - 0.06, 0.06, bankLeather, sx * (w / 2 - 0.085), 0.42, 0);
        for (const i of [-1, 0, 1]) rounded(o, (w - 0.38) / 3, 0.11, d - 0.24, 0.05, bankLeather, i * (w - 0.34) / 3, 0.38, 0.07);
        return true;
      }
      case 'reconcileTable': {
        // Bàn họp đối soát chi phí & thanh toán dự án Tầng 2 (8 ghế đồng bộ)
        legs(o, w, d, 0.72, bankDarkSteel);
        rounded(o, w, 0.075, d, 0.06, bankWalnut, 0, 0.75, 0);
        box(o, w - 0.45, 0.014, 0.18, bankBrass, 0, 0.792, 0); // rãnh hộp điện đồng thau giữa bàn
        for (let i = 0; i < 4; i++) {
          const cx = ((i + 0.5) / 4 - 0.5) * w;
          // Tập chứng từ đối soát & laptop
          box(o, 0.26, 0.02, 0.18, i % 2 ? cream : bankDarkSteel, cx, 0.80, i % 2 ? 0.26 : -0.26);
          for (const side of [-1, 1])
            seat(x + cx, z + side * (d / 2 + 0.32), side > 0 ? 0 : Math.PI, focus, bankLeather).name = 'reconcile-chair';
        }
        return true;
      }
      case 'shredderStation': {
        // Tủ máy in hóa đơn + máy hủy chứng từ kế toán ngân hàng
        rounded(o, w, 0.62, d, 0.04, bankWalnut, 0, 0.31, 0);
        rounded(o, w * 0.78, 0.24, d * 0.52, 0.04, stone, 0, 0.74, -d * 0.10);
        box(o, w * 0.46, 0.02, 0.24, cream, 0, 0.70, d * 0.22);
        // Máy hủy tài liệu đứng bên hông
        rounded(o, 0.28, 0.52, 0.30, 0.03, bankDarkSteel, w * 0.26, 0.26, d * 0.24);
        box(o, 0.20, 0.02, 0.03, bankGlowOut, w * 0.26, 0.53, d * 0.24);
        return true;
      }
      case 'bankPlant': {
        // Chậu cây đá marble viền đồng thau sang trọng
        rounded(o, 0.40, 0.42, 0.40, 0.04, bankMarble, 0, 0.21, 0);
        box(o, 0.42, 0.04, 0.42, bankBrass, 0, 0.38, 0);
        cyl(o, 0.045, 0.52, bankWalnut, 0, 0.62, 0, 8);
        for (let i = 0; i < 6; i++) {
          const a = i * Math.PI / 3;
          const lf = rounded(o, 0.13, 0.07, 0.32, 0.04, mat(i % 2 ? 0x2d6a4f : 0x40916c), 0, 0.84 + (i % 3) * 0.11, 0);
          lf.position.x = Math.sin(a) * 0.11; lf.position.z = Math.cos(a) * 0.11;
          lf.rotation.set(-0.48 - (i % 3) * 0.18, a, 0, 'YXZ');
        }
        return true;
      }
      default: return false;
    }
  };
  for (const [kind, owner, ...bounds] of layout.fixtures) {
    let {x,z,w,d} = rect(bounds);
    const {key} = layout.rooms[owner];
    const focus = kind === 'vault' || kind === 'bankVault' ? {section:'kpi'}
      : key === 'missions' ? {section:'missions'} : {section:'room',id:key};
    const deskBack = kind === 'deskBack', plantKind = ['plant','upperPlant','breakdownPlant'].includes(kind);
    const turn = ['lounge','artDirectionSide','gameTv','gameConsole','briefMoodboard','guestChairWest','sceneStrips','breakdownCafe','atmWall'].includes(kind) ? -Math.PI/2
      : ['guestChairSide','chillSofa','reviewScreen','storyBeats','cueRack'].includes(kind) ? Math.PI/2
      : kind === 'bankBench' ? (d > w ? Math.PI/2 : Math.PI)
      : kind === 'lookbookShelf' ? (x > 0 ? -Math.PI/2 : Math.PI/2)
      : deskBack || ['guestChairFront','guestLockers','briefCabinet','magazineShelf','ceoBar','vipSofa','rollingCabinet'].includes(kind) ? Math.PI : 0;
    if (Math.abs(turn) === Math.PI/2 && kind !== 'lounge' && kind !== 'guestChairSide') [w,d] = [d,w];
    const o = group(x,z,turn,plantKind ? null : focus);
    if (layout.leftSlope && ['reviewScreen','storyBeats','cueRack'].includes(kind)) {
      // Lean left-wall mounted fixtures parallel to the slanted glass facade so they hug the wall cleanly.
      o.position.x = layout.leftSlope.x + d / 2 + 0.05;
      o.rotation.order = 'YXZ';
      o.rotation.x = Math.atan(layout.leftSlope.dxDy);
    }
    if (view.type === 'hq' || view.type === 'bank') o.name = kind;
    const items = roomActivity(key, view);
    if (plantKind) {
      plant(o,kind === 'breakdownPlant' ? breakdownSwatches[z < 0 ? 2 : 0] : undefined);
      if (layout.briefGlass || kind !== 'plant') o.scale.setScalar(Math.min(w,d)/0.40);
      continue;
    }
    if (drawHqFixture(kind,o,w,d,items,focus,key)) continue;
    if (drawBankFixture(kind,o,w,d,items,focus,key)) continue;
    if (kind === 'vault') {
      rounded(o,w,1.2,d,0.065,metal,0,0.60,0);
      for (const side of [-1,1]) {
        rounded(o,w/2-0.06,0.98,0.07,0.025,M.safe,side*w/4,0.64,d/2-0.04);
        box(o,0.038,0.16,0.03,cream,side*0.08,0.69,d/2);
      }
      items.slice(0,3).forEach((item,i) => box(o,0.25,0.025,0.15,tone(item.tone),(i-1)*0.32,1.215,0.03,item.focus));
      continue;
    }
    if (kind === 'shelf') {
      const height = Math.min(1.32, layout.height - 0.2), pitch = (height-0.18)/3;
      box(o,w-0.10,0.11,d-0.07,metal,0,0.055,0);
      for (const side of [-1,1]) box(o,0.045,height-0.10,d,oak,side*(w/2-0.023),(height+0.10)/2,0);
      box(o,w,height-0.10,0.036,lining,0,(height+0.10)/2,-d/2+0.021);
      for (let i=0;i<=3;i++) box(o,w,0.042,d,i === 3 ? oak : walnut,0,0.13+i*pitch,0);
      const columns = Math.floor((w-0.10)/0.14), depth = Math.min(0.22,d-0.07);
      const start = shelfOffsets.get(key) || 0, end = start + Math.max(0,Math.min(10,columns*2));
      shelfOffsets.set(key,end);
      items.slice(start,end).forEach((item,i) => {
        const bx = (i%columns-(columns-1)/2)*0.14, by = 0.255+Math.floor(i/columns)*pitch;
        box(o,0.087,0.21,depth,tone(item.tone),bx,by,0.018,item.focus);
        box(o,0.056,0.027,0.007,cream,bx,by+0.054,depth/2+0.021,item.focus);
      });
      continue;
    }
    const guestSofa = ['guestSofa','chillSofa'].includes(kind);
    const armchair = ['lounge','guestChairSide','guestChairWest','guestChairFront','readingChair'].includes(kind);
    if (kind === 'sofa' || guestSofa || armchair) {
      const cover = armchair ? linen : fabric;
      if (!armchair && !guestSofa) rug(o,0.42,w+0.69,d+1.52,rugFinish);
      legs(o,w,d,0.16,oak);
      rounded(o,w,0.20,d,0.08,cover,0,0.26,0);
      rounded(o,w-0.11,0.49,0.22,0.09,cover,0,0.57,-d/2+0.13);
      for (const i of [-1,1]) {
        rounded(o,0.16,0.31,d-0.07,0.07,cover,i*(w/2-0.085),0.43,0);
        if (!armchair && !guestSofa) rounded(o,(w-0.35)/2,0.135,d-0.26,0.065,cover,i*(w-0.31)/4,0.405,0.07);
      }
      if (guestSofa) {
        for (const i of [-1,0,1]) rounded(o,(w-0.39)/3,0.135,d-0.26,0.065,cover,i*(w-0.31)/3,0.405,0.07);
        continue;
      }
      if (armchair) { rounded(o,w-0.33,0.135,d-0.26,0.065,cover,0,0.405,0.07); continue; }
      rounded(o,0.27,0.27,0.13,0.06,linen,-w*0.24,0.63,-d*0.23).rotation.z = -0.18;
      const front = z+d/2+0.63;
      if (clear(x,front,0.90,0.45)) {
        const table = group(x,front,0,focus);
        legs(table,0.90,0.45,0.34,oak);
        rounded(table,0.90,0.06,0.45,0.11,walnut,0,0.37,0);
        occupied.push([x-0.45,front-0.225,x+0.45,front+0.225]);
      }
      continue;
    }
    const counter = kind === 'counter', studio = kind === 'studio', work = kind === 'desk' || deskBack || studio;
    const height = counter ? 0.97 : 0.75;
    if (counter) {
      rounded(o,w-0.15,0.072,d-0.16,0.04,metal,0,0.045,0);
      rounded(o,w-0.09,height-0.14,d-0.12,0.07,oak,0,(height-0.14)/2+0.08,0);
      box(o,w-0.27,height-0.27,0.027,fabric,0,(height-0.27)/2+0.14,d/2-0.052);
      for (let i=-2;i<=2;i++) box(o,0.024,height-0.27,0.017,walnut,i*(w-0.3)/5,(height-0.27)/2+0.14,d/2-0.031);
    } else {
      legs(o,w,d,height-0.04,metal);
      if (work) box(o,w-0.20,0.18,0.045,metal,0,height-0.14,-d/2+0.09);
    }
    if (studio && key === 'marketing') rug(o,0.37,w+0.40,d+0.77,studioRug);
    rounded(o,w,0.085,d,0.075,counter ? cream : studio ? stone : oak,0,height,0);

    if (kind === 'model') {
      const projects = view.projects?.slice(0, 8) || [];
      rounded(o,w-0.12,0.04,d-0.10,0.04,fabric,0,0.81,0);
      projects.forEach((p,i) => {
        const h = 0.095 + (p.progress == null ? 0 : Math.min(100, Math.max(0,p.progress))/320);
        box(o, 0.19, h, 0.19, p.progress == null ? M.filed : M.block,
          (i%4-1.5)*0.32, 0.83+h/2, (Math.floor(i/4)-0.5)*0.29, {section:'project',id:p.id});
      });
    } else if (work) {
      const at = [x,z+(deskBack ? -1 : 1)*(d/2+0.32)];
      const agent = (view.aiAgents || view.agents)?.[desks[key]];
      const active = !!agent?.active;
      rounded(o,0.24,0.023,0.20,0.035,metal,0,0.81,-0.16);
      box(o,0.055,0.18,0.07,metal,0,0.90,-0.17);
      rounded(o,0.65,0.36,0.065,0.02,metal,0,1.10,-0.16);
      box(o,0.61,0.32,0.012,active ? M.screenOn : M.screenOff,0,1.10,-0.123);
      rounded(o,0.37,0.018,0.125,0.015,metal,0,0.805,0.068);
      if (clear(...at,0.49,0.49)) {
        seat(...at,deskBack ? Math.PI : 0);
        if (agent && layout.height >= 1.8) {
          const focus = {section: 'agent', id:agent.id};
          walker(active ? M.active : M.idle, [{at, look:[x,z], sit:true, work:active, wait:10}], {focus});
        }
      }
      if (studio) {
        rounded(o,0.24,0.18,0.18,0.035,metal,-w/3,0.90,-0.13);
        cyl(o,0.062,0.11,M.safe,-w/3,0.91,0.01,12).rotation.x = Math.PI/2;
      }
    } else if (kind === 'table' && w >= 1.5) {
      for (const side of [-1,1]) {
        const at = z+side*(d/2+0.32);
        if (clear(x,at,0.49,0.49)) seat(x,at,side === 1 ? 0 : Math.PI);
      }
    }
    items.slice(0, work ? 4 : 6).forEach((item,i) => {
      const tx = work ? (i%2 ? 1 : -1)*(w/2-0.17) : (i%3-1)*0.34;
      const ty = height+0.057+(!work ? Math.floor(i/3)*0.024 : 0);
      const tz = work ? 0.11+Math.floor(i/2)*0.15 : d/4;
      box(o,0.255,0.023,0.135,tone(item.tone),tx,ty,tz,item.focus);
    });
  }
}
