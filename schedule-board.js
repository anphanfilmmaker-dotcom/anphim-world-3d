import * as T from 'three';

const COLORS = {
  unknown: 0x8ba7a8, empty: 0xe0e6d9, done: 0x72be99,
  low: 0x79b6d7, medium: 0xe8c96f, high: 0xe88b5b, open: 0xb4c6bd
};

function dayColor(day) {
  if (!day.connected) return COLORS.unknown;
  const events = day.events.filter(e => e.done !== true);
  if (!day.events.length) return COLORS.empty;
  if (!events.length) return COLORS.done;
  return COLORS[['high','medium','low'].find(p => events.some(e => e.priority === p))] || COLORS.open;
}

function addDayNumber(tile, day, width, height, depth) {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 96;
  const ctx = canvas.getContext('2d');
  ctx.font = 'bold 88px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#183537';
  ctx.fillText(String(day), canvas.width / 2, canvas.height / 2);
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  const label = new T.Mesh(new T.PlaneGeometry(width, height),
    new T.MeshBasicMaterial({map, alphaTest: 0.3, toneMapped: false}));
  label.position.z = depth / 2 + 0.001;
  tile.add(label);
}

export function buildScheduleBoard(calendar, selected, {g, box, mat, M, person, anim}) {
  g.name = 'schedule-calendar';
  const boardLight = new T.PointLight(0xfff4e8, 0, 4.8);
  boardLight.position.set(0, 2.2, 1.5);
  boardLight.userData.nightIntensity = 20;
  g.add(boardLight);
  const tiles = new Map(), highlight = mat(0xff9d4d, {emissive:0x915009, emissiveIntensity:0.35});
  const rim = box(g, 0.488, 0.201, 0.028, highlight, 0,0,0);
  const width = 0.45, height = 0.165, depth = 0.048;
  calendar.days.forEach((day,i) => {
    const slot = calendar.lead+i, x = (slot%7-3)*0.51, y = 1.9725-Math.floor(slot/7)*0.225;
    const tile = box(g, width, height, depth, mat(dayColor(day)), x,y,0.183, {section:'calendar-day',id:day.key});
    tile.name = 'calendar-tile';
    addDayNumber(tile, day.day, width, height, depth);
    tiles.set(day.key, {tile, home:tile.position.clone()});
  });
  const carrier = person(M.staff);
  carrier.name = 'calendar-carrier';
  const idle = new T.Vector3(-2.13,0,1.18);
  carrier.position.copy(idle);
  const {legs, arms} = carrier.userData;
  const lerp = (a,b,k) => a+(b-a)*k;
  let active, queued, lastTime;
  const start = (key,t) => {
    const entry = tiles.get(key);
    const {home} = entry;
    active = {entry, start:t, fromX:carrier.position.x, fromZ:carrier.position.z,
      approach:Math.max(0.25, Math.hypot(home.x-carrier.position.x, 0.57-carrier.position.z)/1.9)};
  };
  const mark = () => {
    const tile = tiles.get(selected)?.tile;
    rim.visible = !!tile;
    if (tile) {
      rim.userData.focus = tile.userData.focus;
      rim.position.copy(tile.position);
      rim.position.z -= 0.032;
      rim.rotation.copy(tile.rotation);
    }
  };
  mark();
  g.userData.selectCalendarDay = key => {
    if (!tiles.has(key)) return;
    selected = key;
    if (!active) start(key,lastTime ?? performance.now()/1000);
    else queued = active.entry === tiles.get(key) ? null : key;
    mark();
  };
  anim.push(t => {
    lastTime = t;
    if (!active) return;
    const {entry,fromX,fromZ,approach} = active, {tile,home} = entry;
    const dt = Math.max(0,t-active.start);
    const walk = 0.72, pause = 0.78, reach = 0.36, carryAt = approach+reach;
    const end = carryAt+walk*2+pause+reach;
    const outward = T.MathUtils.clamp((dt-carryAt)/walk,0,1);
    const inward = T.MathUtils.clamp((dt-carryAt-walk-pause)/walk,0,1);
    const carrying = dt >= approach && dt < end;
    const step = dt < approach ? dt/approach : 1;
    const lift = T.MathUtils.clamp((dt-approach)/reach,0,1)-T.MathUtils.clamp((dt-end+reach)/reach,0,1);
    const moving = dt < approach || (outward>0 && outward<1) || (inward>0 && inward<1);
    const swing = moving ? Math.sin(dt*16)*0.54 : 0;
    carrier.position.set(lerp(fromX,home.x,step), Math.abs(swing)*0.07, lerp(fromZ,0.57,step)+outward-inward);
    if (dt < approach && moving) carrier.rotation.y = Math.atan2(home.x-fromX,0.57-fromZ);
    else carrier.rotation.y = outward>0 && inward===0 ? 0 : Math.PI;
    legs[0].rotation.x = swing; legs[1].rotation.x = -swing;
    arms[0].rotation.x = carrying ? -1.27 : -swing*0.6;
    arms[1].rotation.x = carrying ? -1.27 : swing*0.6;
    tile.position.set(home.x,lerp(home.y,0.98,lift),
      lerp(home.z,carrier.position.z+0.28,lift));
    if (inward>0 && dt<end-reach) tile.position.z = carrier.position.z-0.32;
    if (dt >= end) {
      tile.position.copy(home);
      active = null;
      if (queued != null) { const next = queued; queued = null; start(next,t); }
    }
    mark();
  });
}
