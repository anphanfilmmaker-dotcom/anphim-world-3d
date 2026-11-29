import * as T from 'three';
import { floorFromRings, insideFloor, ringSegments, segmentDistance } from './floor-geometry.js';

const roomPalette = [0x77b1ad, 0xdaaf77, 0x8daac4, 0xdabb85, 0x8eb093, 0xc8a9a6, 0xab9bbf];
const rect = ([x0, z0, x1, z1]) => ({x: (x0+x1)/2, z: (z0+z1)/2, w: x1-x0, d: z1-z0});

function drawPartitions(layout, view, {g, mat, box}) {
  const envelope = layout.outline.flatMap(ringSegments);
  const wall = mat(0xe9e4d7), cap = mat(0xabada0);
  const add = ([ax, az], [bx, bz]) => {
    const w = Math.hypot(bx-ax, bz-az);
    if (w < 0.06) return;
    const x = (ax+bx)/2, z = (az+bz)/2, y = 0.52, turn = -Math.atan2(bz-az, bx-ax);
    box(g, w+0.035, 1.04, 0.085, wall, x, y, z).rotation.y = turn;
    box(g, w+0.04, 0.045, 0.11, cap, x, 1.05, z).rotation.y = turn;
  };
  layout.rooms.forEach((room, i) => {
    if (!room.outline) return;
    const highlight = view.type === 'marketing' && room.key === 'marketing';
    const tile = new T.Mesh(floorFromRings(room.outline), mat(highlight ? 0xdd9875 : roomPalette[i % roomPalette.length]));
    tile.position.y = 0.007;
    tile.receiveShadow = true;
    tile.userData.focus = {section: 'room', id: room.key};
    g.add(tile);
    for (const [a, b] of room.outline.flatMap(ringSegments)) {
      const mid = [(a[0]+b[0])/2, (a[1]+b[1])/2];
      if (!insideFloor(mid, layout.outline) || envelope.some(edge => segmentDistance(mid, edge) < 0.15)) continue;
      const door = room.door;
      if (!door || door.some(p => segmentDistance(p, [a,b]) > 0.06)) {
        add(a,b);
        continue;
      }
      const [first, last] = [...door].sort((p,q) => Math.hypot(p[0]-a[0], p[1]-a[1]) - Math.hypot(q[0]-a[0], q[1]-a[1]));
      add(a, first);
      add(last, b);
    }
  });
}

function drawCore(layout, next, {g, box, M}) {
  if (layout.lift) {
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
    case 'payments': return (finance?.incomes || []).map(() => ({tone:'done'}));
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
  const {g, mat, M, box, group, walker} = kit;
  g.name = 'furnished-storey';
  drawPartitions(layout, view, kit);
  drawCore(layout, next, kit);
  const desks = {ai: 0, dispatch: 0, execution: 1};
  const tone = state => state === 'done' ? M.ok : state === 'todo' ? M.filed : M.paper;
  const flat = (o,x,y,z,material,focus) => box(o, 0.28, 0.033, 0.19, material, x,y,z,focus);
  for (const [kind, owner, ...bounds] of layout.fixtures) {
    const {x,z,w,d} = rect(bounds), {key} = layout.rooms[owner];
    const focus = kind === 'vault' ? {section:'kpi'}
      : key === 'missions' ? {section:'missions'} : {section:'room',id:key};
    const o = group(x,z,0,focus);
    const items = roomActivity(key, view);
    const shelf = kind === 'shelf' || kind === 'vault';
    const height = kind === 'vault' ? 1.33 : shelf ? Math.min(1.35, layout.height - 0.2) : 0.75;
    if (shelf) {
      const finish = kind === 'vault' ? M.safe : M.woodDark;
      for (const side of [-1,1]) box(o, 0.055, height, d, finish, side*(w/2-0.028), height/2, 0);
      box(o, w, height, 0.065, finish, 0, height/2, -d/2+0.033);
      for (let y = 0.10; y <= height; y += 0.37) box(o, w, 0.055, d, finish, 0,y,0);
      items.slice(0, 10).forEach((item,i) => box(o, 0.085, 0.25, Math.min(0.22,d-0.07), tone(item.tone), -w/2+0.14+(i%5)*0.15, 0.25+Math.floor(i/5)*0.37, 0.02, item.focus));
      continue;
    }
    if (kind === 'sofa') {
      box(o, w, 0.43, d, M.chair, 0,0.215,0);
      box(o, w, 0.47, 0.16, M.dark, 0,0.535,-d/2+0.08);
      continue;
    }
    const base = kind === 'counter' ? M.woodDark : M.dark;
    for (const i of [-1, 1]) box(o, kind === 'counter' ? 0.17 : 0.08, 0.72, d-0.11, base, i*(w/2-0.12), 0.36,0);
    box(o, w, 0.075, d, kind === 'studio' ? M.dark : M.wood, 0,height,0);

    if (kind === 'model') {
      const projects = view.projects?.slice(0, 8) || [];
      box(o, w-0.12, 0.04, d-0.10, mat(0x94b88f), 0,0.81,0);
      projects.forEach((p,i) => {
        const h = 0.095 + (p.progress == null ? 0 : Math.min(100, Math.max(0,p.progress))/320);
        box(o, 0.19, h, 0.19, p.progress == null ? M.filed : M.block,
          (i%4-1.5)*0.32, 0.83+h/2, (Math.floor(i/4)-0.5)*0.29, {section:'project',id:p.id});
      });
    } else if (kind === 'desk' || kind === 'studio') {
      const at = [x,z+d/2+0.39];
      const agent = (view.aiAgents || view.agents)?.[desks[key]];
      const active = !!agent?.active;
      box(o, 0.07, 0.17, 0.08, M.pc, 0,0.86,-0.15);
      box(o, 0.64, 0.37, 0.055, active ? M.screenOn : M.screenOff, 0,1.10,-0.15);
      box(o, 0.43, 0.022, 0.14, M.pc, 0,0.80,0.075);
      if (insideFloor(at, layout.rooms[owner].outline || layout.outline)) {
        const chair = group(...at);
        box(chair, 0.47, 0.09, 0.48, M.chair, 0,0.42,0);
        box(chair, 0.47, 0.41, 0.08, M.chair, 0,0.66,0.20);
        box(chair, 0.10, 0.39, 0.10, M.dark, 0,0.195,0);
        if (agent && layout.height >= 1.8) {
          const focus = {section: 'agent', id:agent.id};
          walker(active ? M.active : M.idle, [{at, look:[x,z], sit:true, work:active, wait:10}], {focus});
        }
      }
      if (kind === 'studio') {
        box(o, 0.34, 0.24, 0.23, M.pc, -w/3,0.95,0.04);
        box(o, 0.18, 0.19, 0.14, M.steel, -w/3,0.95,-0.12);
      }
    }
    items.slice(0, kind === 'studio' ? 2 : 6).forEach((item,i) =>
      flat(o, (i%3-1)*0.36, 0.81+Math.floor(i/3)*0.034, d/4, tone(item.tone), item.focus));
  }
}
