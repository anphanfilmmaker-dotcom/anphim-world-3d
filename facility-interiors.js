/**
 * What stands inside the seven facility buildings: Kho Drive, Hermes Robot Lab, Database, Oracle Cloud,
 * Google Cloud, Telegram and Kho dự trữ. buildInterior() (interior-builder.js) hands over its own tools
 * and the storey being drawn; every object here comes from the view of dataConnector.getBuildingView().
 * Nothing carries text: a clicked object only names the panel row it stands for (userData.focus).
 *
 * Everything is life size, in metres, on the real floor of the real building. The rooms, what each is for and
 * the stair are the floor plan An approved (floor-plans.js, plan.approved); each room is furnished in its free
 * rectangles, so nothing stands on the stair. Without an approved plan the measured rooms are used.
 */
export function facilityRooms(k) {
  const {T, view, plan, g, M, mat, glow, box, cyl, group, anim, desk, agentAt, sheet, plant, FLOOR_Y} = k;
  const floor = plan.floor || 0, floors = plan.floors || 1, top = floor === floors - 1, H = plan.height || 3.2;
  const S = {
    rack: mat(0x5d6570, {roughness: 0.5, metalness: 0.3}), face: mat(0x2a3038, {roughness: 0.35}), frame: mat(0x6b7785, {roughness: 0.5, metalness: 0.4}),
    board: mat(0xb9a17c, {roughness: 0.8}), full: mat(0x7a5230, {roughness: 0.75}), bare: mat(0xe9e1d2, {roughness: 0.9, transparent: true, opacity: 0.45}),
    glass: mat(0xbfe6f2, {roughness: 0.1, transparent: true, opacity: 0.3}), vault: mat(0x59626e, {roughness: 0.4, metalness: 0.6}), dim: mat(0x3a424d, {roughness: 0.8}),
    robot: mat(0xf2f4f7, {roughness: 0.4, metalness: 0.2}), joint: mat(0xf7941d, {roughness: 0.5}), step: mat(0xcfc6b6, {roughness: 0.85}),
    oak: mat(0xc9a27a, {roughness: 0.6}), cream: mat(0xece4d4, {roughness: 0.75}), coal: mat(0x3a3d42, {roughness: 0.5, metalness: 0.3}),
    stone: mat(0xe6dfd3, {roughness: 0.35}), seat: mat(0xd8cdbb, {roughness: 0.9}),
    accent: mat({drive: 0xa8613f, hermes: 0x77804c, database: 0x5d7488, oracle: 0xa65a3a, google: 0x5b7083, telegram: 0x6f7a4a}[view.type] || 0x59626e, {roughness: 0.8})
  };

  // ---- furniture: drawn at real size, legs and frames instead of solid blocks ----
  /** A table top (oak) on four slim legs; h is the height of the top. */
  function table(o, w, d, h = 0.75, top = S.oak, x = 0, z = 0) {
    box(o, w, 0.04, d, top, x, h - 0.02, z);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) box(o, 0.04, h - 0.04, 0.04, S.coal, x + sx * (w / 2 - 0.07), (h - 0.04) / 2, z + sz * (d / 2 - 0.07));
  }
  /** A chair: upholstered seat at 0.43 m and a back, on four legs; (x, z, rot) in the parent's frame, facing -z. */
  function chair(o, x, z, rot = 0) {
    const c = new T.Group();
    c.position.set(x, 0, z); c.rotation.y = rot;
    o.add(c);
    box(c, 0.44, 0.06, 0.44, S.seat, 0, 0.43, 0);
    box(c, 0.44, 0.4, 0.05, S.accent, 0, 0.68, 0.2);
    for (const sx of [-0.19, 0.19]) for (const sz of [-0.19, 0.19]) box(c, 0.03, 0.4, 0.03, S.coal, sx, 0.2, sz);
  }
  /** A counter: a stone-like top over a base set back from its edge. */
  function counter(o, w, d, h = 0.95) {
    box(o, w - 0.12, h - 0.15, d - 0.12, S.oak, 0, (h - 0.15) / 2 + 0.1, 0);
    box(o, w - 0.2, 0.1, d - 0.2, S.coal, 0, 0.05, 0);
    box(o, w, 0.05, d, S.stone, 0, h - 0.025, 0);
  }
  /** A rug in the building's accent colour that marks a work area, with a pale border. */
  function rug(x, z, rot, w, d) {
    const o = group(x, z, rot);
    box(o, w, 0.01, d, S.cream, 0, 0.005, 0);
    box(o, w - 0.16, 0.012, d - 0.16, S.accent, 0, 0.008, 0);
  }
  /** A screen on a stand, standing on a top at height y. */
  function monitor(o, x, y, z, on, w = 0.6) {
    box(o, 0.18, 0.02, 0.14, S.coal, x, y + 0.01, z);
    box(o, 0.04, 0.2, 0.04, S.coal, x, y + 0.11, z);
    box(o, w, w * 0.58, 0.03, on ? M.screenOn : M.screenOff, x, y + 0.22 + w * 0.29, z);
  }


  // ---- zones: the rooms of this storey, in layout coordinates ----
  const zone = (x, z, hx, hz) => ({x, z, hx, hz});
  let main = zone(0, 0, plan.hx, plan.hz);
  const rect = plan.storey?.rect, turn = plan.turn || 0, cos = Math.cos(turn), sin = Math.sin(turn);
  const odd = Math.round(turn / (Math.PI / 2)) % 2 !== 0;
  const point = (px, pz) => [(px - rect.cx) * cos - (pz - rect.cz) * sin, (px - rect.cx) * sin + (pz - rect.cz) * cos];
  const toZone = a => zone(...point(a.cx, a.cz), odd ? a.hz : a.hx, odd ? a.hx : a.hz);
  const holds = (a, b) => Math.abs(b.x - a.x) < a.hx + 0.3 && Math.abs(b.z - a.z) < a.hz + 0.3;
  const fromBox = ([x0, x1, z0, z1]) => toZone({cx: (x0 + x1) / 2, cz: (z0 + z1) / 2, hx: (x1 - x0) / 2, hz: (z1 - z0) / 2});
  const approved = rect && plan.approved;
  const measured = rect ? (plan.storey.areas || []).map(toZone).filter(z => !holds(z, main)) : [];
  /** The rooms of this storey: {use, zones, outline}; use is room, storage (no workplace) or equipment (machines only). */
  const rooms = approved ? approved.rooms.map(r => ({use: r.use, zones: r.zones.map(fromBox), outline: fromBox(r.box)}))
    : [{use: 'room', zones: [main, ...measured]}];
  if (approved) main = rooms[0].zones[0];
  const others = rooms.flatMap(r => r.zones).filter(z => z !== main);
  /** Zone j of room i. */
  const Z = (i, j = 0) => rooms[i]?.zones[j];
  const above = rect && plan.top ? plan.top.map(toZone) : [];
  /** True for the part of the building that goes all the way up; a wing stops below the top storey. */
  const stacked = z => !above.length || above.some(u => holds(z, u) || holds(u, z));
  const [gx, gz] = rect && plan.gate ? point(...plan.gate) : [plan.doorX || 0, main.hz + 1];

  /**
   * A zone seen from the building's gate: n points from the gate side into the room, t runs along the gate side.
   * at(u, v): u metres along the gate side from the middle, v metres in from the gate side. back(u, v): v from the far wall.
   */
  function frame(z, n) {
    if (!n) {
      const ox = (gx - z.x) / z.hx, oz = (gz - z.z) / z.hz;
      n = Math.abs(oz) >= Math.abs(ox) ? [0, oz >= 0 ? -1 : 1] : [ox >= 0 ? -1 : 1, 0];
    }
    const t = [-n[1], n[0]], hu = n[0] ? z.hz : z.hx, hv = n[0] ? z.hx : z.hz;
    const at = (u, v) => [z.x + t[0] * u + n[0] * (v - hv), z.z + t[1] * u + n[1] * (v - hv)];
    const door = Math.max(-hu + 0.8, Math.min(hu - 0.8, (gx - z.x) * t[0] + (gz - z.z) * t[1]));
    return {z, n, t, hu, hv, at, back: (u, v) => at(u, 2 * hv - v), door,
      out: Math.atan2(-n[0], -n[1]),   // turned to face the gate
      in: Math.atan2(n[0], n[1]),      // turned to face into the room
      side: s => Math.atan2(-t[0] * s, -t[1] * s)};   // against the wall at u = s * hu, facing the room
  }
  /** Half of a zone, split along the gate side: i = -1 or 1. */
  const half = (f, i) => {
    const [x, z] = f.at(i * f.hu / 2, f.hv);
    return frame(f.n[0] ? zone(x, z, f.z.hx, f.z.hz / 2) : zone(x, z, f.z.hx / 2, f.z.hz), f.n);
  };

  /** One lamp material per state: green running, yellow slow, red blinking stopped, dark when there is no data. */
  const lamps = {};
  const lamp = key => lamps[key] ||= (() => {
    const color = {online: 0x34e0b0, slow: 0xffc531, down: 0xff3b30}[key];
    if (!color) return mat(0x27303a, {roughness: 0.5});
    const m = glow(color, 1.2);
    if (key === 'down') anim.push(t => { m.emissiveIntensity = Math.sin(t * 7) > 0 ? 1.7 : 0.08; });
    return m;
  })();


  /** A machine cabinet with a column of lamps on its front (+z of the cabinet) and one on top. */
  function rack(x, z, rot, key, focus, w = 0.7, h = 2.0, d = 0.9) {
    h = Math.min(h, H - 0.25);
    const o = group(x, z, rot, focus);
    box(o, w - 0.08, h - 0.1, d - 0.06, S.rack, 0, h / 2 + 0.02, 0);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) box(o, 0.05, h, 0.05, S.coal, sx * (w / 2 - 0.025), h / 2, sz * (d / 2 - 0.025));
    box(o, w, 0.05, d, S.coal, 0, h - 0.025, 0);
    box(o, w, 0.08, d, S.coal, 0, 0.04, 0);
    const n = Math.max(2, Math.round(h / 0.42));
    for (let i = 0; i < n; i++) {
      const y = 0.3 + i * (h - 0.5) / (n - 1);
      box(o, w * 0.8, 0.02, 0.02, S.frame, 0, y + 0.1, d / 2 - 0.02);
      box(o, w * 0.18, 0.05, 0.03, lamp(key), w * 0.22, y, d / 2 - 0.01);
    }
    return o;
  }

  /**
   * Things in rows across a zone, facing the gate, first row against the far wall: make(item, x, z, rot, i).
   * w, d: footprint of one; pitch along the row, gap between rows; clear: floor kept free on the gate side.
   */
  function rows(f, items, make, {w = 0.7, d = 0.9, pitch = w + 0.25, gap = d + 1.1, clear = 0, from = 0, most = 2} = {}) {
    const per = Math.max(1, Math.floor((2 * f.hu - 0.3 - w) / pitch) + 1);
    const room = Math.min(most, Math.max(1, Math.floor((2 * f.hv - 0.3 - d - clear - from) / gap) + 1));
    const list = items.slice(0, per * room);
    list.forEach((item, i) => {
      const r = Math.floor(i / per), inRow = Math.min(per, list.length - r * per);
      make(item, ...f.back((i % per - (inRow - 1) / 2) * pitch, 0.15 + d / 2 + from + r * gap), f.out, i);
    });
    return list.length;
  }

  /** One cabinet per building that relies on this system; clicking it opens that building's row in the panel. */
  const serving = (f, list, o = {}) => rows(f, list, (s, x, z, rot) => rack(x, z, rot, view.system.key, {section: 'serve', id: s.id}, o.w, o.h, o.d), o);
  /** Cabinets that stand for the system itself. */
  const machines = (f, n, o) => rows(f, Array.from({length: n}), (_, x, z, rot) => rack(x, z, rot, view.system.key, {section: 'kpi'}), o);

  /** The machines of one service (Hermes on Oracle, Drive or Gmail on Google). */
  function service(s, f, kind) {
    const focus = {section: 'service', id: s.id}, key = s.state.key;
    if (kind === 'store') rows(f, [0, 1, 2, 3], (_, x, z, rot) => {
      // disk shelves: wide and low, three drawers each
      const o = group(x, z, rot, focus);
      box(o, 1.3, 1.3, 0.7, S.rack, 0, 0.65, 0);
      for (let i = 0; i < 3; i++) { box(o, 1.14, 0.3, 0.04, S.face, 0, 0.28 + i * 0.4, 0.36); box(o, 0.24, 0.06, 0.05, lamp(key), 0.38, 0.28 + i * 0.4, 0.39); }
    }, {w: 1.3, d: 0.7, pitch: 1.6});
    else if (kind === 'mail') rows(f, [0, 1, 2, 3], (_, x, z, rot) => {
      // sorting cabinets: a grid of open slots over a machine base
      const o = group(x, z, rot, focus);
      box(o, 1.1, 0.6, 0.6, S.rack, 0, 0.3, 0);
      box(o, 1.1, 1.1, 0.45, S.frame, 0, 1.15, -0.07);
      for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) box(o, 0.2, 0.27, 0.04, S.face, -0.375 + c * 0.25, 0.8 + r * 0.35, 0.16);
      box(o, 0.75, 0.06, 0.05, lamp(key), 0, 0.42, 0.31);
    }, {w: 1.1, d: 0.6, pitch: 1.4});
    else rows(f, [0, 1, 2], (_, x, z, rot) => rack(x, z, rot, key, focus));
  }

  /** Shelving with one box per project: dark when the project has a Drive folder, pale and see-through when it has none. */
  const PER = 4, TIERS = Math.max(2, Math.min(4, Math.floor((H - 0.5) / 0.5))), SHELF_W = PER * 0.44 + 0.16;
  function shelf(projects, x, z, rot) {
    const o = group(x, z, rot), h = TIERS * 0.5 + 0.15;
    for (const sx of [-SHELF_W / 2, SHELF_W / 2]) box(o, 0.06, h, 0.5, S.frame, sx, h / 2, 0);
    for (let t = 0; t <= TIERS; t++) box(o, SHELF_W, 0.04, 0.5, S.oak, 0, 0.1 + t * 0.5, 0);
    box(o, SHELF_W, h, 0.02, S.cream, 0, h / 2, -0.24);
    projects.forEach((p, i) => box(o, 0.36, 0.34, 0.4, p.hasDrive ? S.full : S.bare, -SHELF_W / 2 + 0.3 + (i % PER) * 0.44, 0.29 + Math.floor(i / PER) * 0.5, 0, {section: 'project', id: p.id}));
  }
  /** One shelf per client while there is floor for it; the smallest clients share a shelf when there is not. */
  function shelves(f, groups, clear) {
    const cap = PER * TIERS, o = {w: SHELF_W, d: 0.5, pitch: SHELF_W + 0.2, gap: 1.6, clear};
    const lists = groups.flatMap(list => Array.from({length: Math.ceil(list.length / cap)}, (_, i) => list.slice(i * cap, (i + 1) * cap)));
    const fit = Math.max(1, Math.floor((2 * f.hu - 0.3 - o.w) / o.pitch) + 1) * Math.max(1, Math.floor((2 * f.hv - 0.3 - o.d - clear) / o.gap) + 1);
    lists.sort((a, b) => b.length - a.length);
    while (lists.length > fit && lists.at(-1).length + lists.at(-2).length <= cap) {
      lists.splice(-2, 2, [...lists.at(-2), ...lists.at(-1)]);
      lists.sort((a, b) => b.length - a.length);
    }
    rows(f, lists, (list, x, z, rot) => shelf(list, x, z, rot), o);
  }

  /** Stand by the gate: one glowing sheet per open mission waiting for An in this building. */
  function stand(f, missions, u) {
    if (!missions.length) return;
    const o = group(...f.at(u, 0.6), f.in, {section: 'missions'});
    table(o, 1.0, 0.5, 0.8);
    missions.slice(0, 6).forEach((m, i) => sheet(o, -0.3 + (i % 3) * 0.3, 0.82 + Math.floor(i / 3) * 0.03, i < 3 ? -0.03 : 0.05, M.paper, {section: 'mission', id: m.id}));
  }
  /**
   * The approved stair: a flight from its foot to its head up to the next storey, or, on the top storey,
   * a rail round the opening it comes up through.
   */
  function stair(st) {
    const [fx, fz] = point(...st.from), [tx, tz] = point(...st.to), len = Math.hypot(tx - fx, tz - fz);
    const o = group(fx, fz, Math.atan2(tx - fx, tz - fz)), w = st.width - 0.1, n = st.steps, B = plan.below || 0;
    // The flight from the storey below, seen through the opening
    for (let i = 0; B && i < n; i++) { const h = (i + 1) * B / n; box(o, w, h, len / n, S.step, 0, h / 2 - B, (i + 0.5) * len / n); }
    if (floor < floors - 1) {
      for (let i = 0; i < n; i++) { const h = (i + 1) * H / n; box(o, w, h, len / n, S.step, 0, h / 2, (i + 0.5) * len / n); }
      return;
    }
    for (const sx of [-w / 2, w / 2]) box(o, 0.04, 0.04, len, S.frame, sx, 1.0, len / 2);
    box(o, w, 0.04, 0.04, S.frame, 0, 1.0, len);
    for (const [sx, sz] of [[-w / 2, 0], [w / 2, 0], [-w / 2, len], [w / 2, len]]) box(o, 0.05, 1.0, 0.05, S.frame, sx, 0.5, sz);
  }

  /** A rail from a to b (plan coordinates) round an opening in the floor. */
  function rail([ax, az], [bx, bz]) {
    const [x0, z0] = point(ax, az), [x1, z1] = point(bx, bz), len = Math.hypot(x1 - x0, z1 - z0);
    if (len < 0.1) return;
    const o = group((x0 + x1) / 2, (z0 + z1) / 2, Math.atan2(x1 - x0, z1 - z0));
    box(o, 0.05, 0.05, len, S.coal, 0, 1.0, 0);
    for (const v of [-len / 2, len / 2]) box(o, 0.04, 1.0, 0.04, S.coal, 0, 0.5, v);
  }

  /** A rail round an opening in the floor. */
  function railAround([x0, x1, z0, z1]) {
    rail([x0, z0], [x1, z0]); rail([x1, z0], [x1, z1]); rail([x1, z1], [x0, z1]); rail([x0, z1], [x0, z0]);
  }

  /** Which side of the gate has more wall left: -1 or 1. */
  const roomy = f => f.door > 0 ? -1 : 1;

  /** Rings rising from a transmitter while the bot is up. */
  function waves(o, y) {
    const rings = [0, 1, 2].map(() => {
      const m = new T.Mesh(new T.TorusGeometry(0.3, 0.025, 6, 28), mat(0x34e0b0, {emissive: 0x34e0b0, emissiveIntensity: 1, transparent: true}));
      m.rotation.x = Math.PI / 2;
      o.add(m);
      return m;
    });
    anim.push(t => rings.forEach((m, i) => {
      const u = (t * 0.45 + i / 3) % 1;
      m.position.y = y + u * 1.3; m.scale.setScalar(0.5 + u * 2.4); m.material.opacity = 1 - u;
    }));
  }

  /** Hermes: stands still and dark when stopped, goes round `stops` ({at, wait, carry}) when running. */
  function robot(stops, running) {
    const o = group(stops[0].at[0], stops[0].at[1]);
    cyl(o, 0.3, 0.16, S.dim, 0, 0.08, 0, 14);
    box(o, 0.5, 0.62, 0.36, S.robot, 0, 0.55, 0);
    box(o, 0.36, 0.3, 0.3, S.robot, 0, 1.05, 0);
    const eye = box(o, 0.28, 0.09, 0.04, running ? glow(0x34e0b0, 1.3) : S.dim, 0, 1.07, 0.16);
    cyl(o, 0.015, 0.22, S.joint, 0.1, 1.31, 0, 6);
    const arms = [-0.31, 0.31].map(x => {
      const pivot = new T.Group();
      pivot.position.set(x, 0.78, 0);
      box(pivot, 0.1, 0.44, 0.1, S.joint, 0, -0.2, 0);
      o.add(pivot);
      return pivot;
    });
    const paper = box(o, 0.34, 0.03, 0.26, M.paper, 0, 0.62, 0.36);
    paper.visible = false;
    if (!running) return o;
    let total = 0, carry = false;
    const path = stops.map((s, i) => {
      const to = stops[(i + 1) % stops.length].at;
      if (s.carry != null) carry = s.carry;
      const leg = {s, to, start: total, wait: s.wait || 0, walk: Math.hypot(to[0] - s.at[0], to[1] - s.at[1]) / 1.1, carry};
      total += leg.wait + leg.walk;
      return leg;
    });
    anim.push(t => {
      const tt = t % (total || 1);
      let leg = path[0];
      for (const l of path) if (l.start <= tt) leg = l;
      const u = tt - leg.start, moving = u >= leg.wait && leg.walk > 0, f = moving ? (u - leg.wait) / leg.walk : 0;
      o.position.x = leg.s.at[0] + (leg.to[0] - leg.s.at[0]) * f; o.position.z = leg.s.at[1] + (leg.to[1] - leg.s.at[1]) * f;
      const face = moving ? leg.to : leg.s.look;
      if (face) o.rotation.y = Math.atan2(face[0] - o.position.x, face[1] - o.position.z);
      for (const [i, a] of arms.entries()) a.rotation.x = leg.carry ? -1.2 : moving ? 0 : -0.9 + Math.sin(t * 7 + i * 2) * 0.25;
      paper.visible = leg.carry;
      eye.material.emissiveIntensity = 1.1 + Math.sin(t * 4) * 0.3;
    });
    return o;
  }


  const build = {
    // Main block: one shelf per client with the projects still running, the garage door is where folders come in.
    // Upper block: the finished projects. Low wing: the lookup desk.
    drive() {
      const d = view.drive, f = frame(main), split = floors > 1;
      const mine = d.projects.filter(p => !split || (floor ? p.finished : !p.finished));
      const groups = d.groups.map(c => mine.filter(p => (p.client || 'Khác') === c.client)).filter(list => list.length);
      if (floor) return shelves(f, groups, 0.9);
      shelves(f, groups, 1.7);
      const bench = group(...f.at(f.door + roomy(f) * 1.5, 0.7), f.in);
      counter(bench, 1.4, 0.6);
      rug(...f.at(f.door + roomy(f) * 1.5, 1.5), f.in, 2.0, 1.2);
      plant(...f.at(-roomy(f) * (f.hu - 0.4), 0.4));
      const w = rooms[1] ? frame(Z(1)) : others[0] ? frame(others[0]) : null;
      const [x, z] = w ? w.back(0, 1.0) : f.at(-roomy(f) * (f.hu - 1.1), 1.0), rot = w ? w.out : f.side(-roomy(f));
      if (view.agents.length) agentAt(view.agents[0], x, z, rot, [], 0);
      else desk(x, z, rot, {on: false, focus: {section: 'projects'}});
      stand(f, view.missions, f.door - roomy(f) * 1.3);
    },

    // The workshop scans mail; the papers by the gate are expenses the scan could not finish, the papers on
    // the writing desk upstairs are posts waiting for approval. The lamp under the dome is lit while Hermes runs.
    hermes() {
      const h = view.hermes, f = frame(main), wait = h.pendingPosts || [], s = roomy(f);
      const writing = (x, z, rot) => {
        const wd = group(x, z, rot, {section: 'posts'});
        table(wd, 1.6, 0.8);
        monitor(wd, 0, 0.75, -0.28, h.running, 0.62);
        chair(wd, 0, 0.62, Math.PI);
        wait.slice(0, 6).forEach((p, i) => sheet(wd, -0.6 + (i % 3) * 0.42, 0.77 + Math.floor(i / 3) * 0.03, i < 3 ? 0.12 : 0.2, M.paper, {section: 'post', id: p.id}));
      };
      const beacon = (x, z) => {
        const o = group(x, z, 0, {section: 'kpi'});
        cyl(o, 0.3, 0.4, S.frame, 0, 0.2, 0, 8);
        const dome = new T.Mesh(new T.SphereGeometry(0.36, 20, 12, 0, Math.PI * 2, 0, Math.PI / 2), h.running ? glow(0x9be7ff, 1.1) : S.glass);
        dome.position.y = 0.4;
        o.add(dome);
      };
      if (floor) {
        rug(...f.back(0, 1.2), f.out, 2.4, 1.8);
        writing(...f.back(0, 0.9), f.out);
        plant(...f.back(s * (f.hu - 0.5), 2.3));   // clear of the desk: the upper storey is barely wider than it
        return beacon(...f.at(-s * (f.hu - 0.6), 0.6));
      }
      rug(...f.back(-s * 0.5, 1.5), f.out, 2.8, 1.8);
      const bench = group(...f.back(-s * 0.5, 0.75), f.out, {section: 'scan'});
      table(bench, 2.0, 0.8, 0.85);
      [S.coal, S.cream, S.accent].forEach((m, i) => { box(bench, 0.46, 0.04, 0.34, S.coal, -0.62 + i * 0.62, 0.87, 0); box(bench, 0.4, 0.12, 0.3, m, -0.62 + i * 0.62, 0.95, 0); });
      const dock = group(...f.back(s * (f.hu - 0.5), 0.5), f.out);
      box(dock, 0.8, 0.08, 0.6, S.coal, 0, 0.04, 0);
      box(dock, 0.7, 1.1, 0.12, S.cream, 0, 0.65, -0.24);
      box(dock, 0.3, 0.05, 0.03, lamp(h.state.key), 0, 0.95, -0.17);
      const trayAt = f.at(f.door + s * 1.4, 1.1), tray = group(...trayAt, f.in, {section: 'expenses'});
      table(tray, 1.2, 0.55, 0.8);
      box(tray, 1.06, 0.03, 0.42, S.oak, 0, 0.18, 0);
      h.inputs.slice(0, 6).forEach((x, i) => sheet(tray, -0.38 + (i % 3) * 0.38, 0.82 + Math.floor(i / 3) * 0.03, i < 3 ? -0.03 : 0.05, M.paper, {section: 'expense', id: x.id}));
      const a = f.back(-s * 0.5, 1.75), b = f.back(-s * 1.1, 1.75), c = f.back(-s * -0.1, 1.75), look = u => f.back(u, 0.75);
      const drop = f.at(f.door + s * 1.4, 1.85);
      robot(h.inputs.length ? [{at: a, look: look(-s * 0.5), wait: 4, carry: false}, {at: drop, look: trayAt, wait: 1.5, carry: true}, {at: drop, look: trayAt, wait: 0.6, carry: false}]
        : [{at: b, look: look(-s * 1.1), wait: 3}, {at: c, look: look(-s * -0.1), wait: 3}], h.running);
      if (floors === 1) { writing(...f.at(-s * (f.hu - 0.55), f.hv), f.side(-s)); beacon(...f.at(-s * (f.hu - 0.6), 0.6)); }
      stand(f, view.missions.filter(m => !h.inputs.some(x => x.id === m.id)), f.door - s * 1.4);
    },

    // Lobby with the agent in charge and the backup machines; the cabinets upstairs are the buildings that read from the database.
    // The upper storeys are low machine floors (low cabinets, nobody goes in): one cabinet per building that reads
    // from the database. Ground: the operations lobby with the agent in charge, and the backup machine store.
    database() {
      const f = frame(main), low = {w: 0.7, h: 1.1, d: 0.75, pitch: 0.95, gap: 1.6};
      if (floor) {
        const n = Math.max(1, floors - 1), per = Math.ceil(view.serves.length / n);
        serving(f, view.serves.slice((floor - 1) * per, floor * per), low);
        return sideboard(f, -1);
      }
      const key = view.backupOk == null ? null : view.backupOk ? 'online' : 'slow';
      const store = rooms[1] ? frame(Z(1)) : f;
      rows(store, [0, 1, 2, 3], (_, x, z, rot) => rack(x, z, rot, key, {section: 'backup'}, low.w, low.h, low.d), low);
      const hall = Z(0, 1) ? frame(Z(0, 1)) : f;
      view.agents.slice(0, 1).forEach((a, i) => agentAt(a, ...hall.back(0, 0.75), hall.out, [], i));
      plant(...hall.at(hall.hu - 0.4, 0.4));
      stand(f, view.missions, f.door);
    },

    // Columned hall with a cabinet per building Oracle carries; upstairs the two services it hosts, side by side.
    oracle() {
      const [a, b] = view.services;
      if (floor) {
        const fa = frame(Z(0)), fb = frame(rooms[1] ? Z(1) : main);
        service(a, fa);
        service(b, fb);
        care(fa, -1, a.state.key);
        care(fb, 1, b.state.key);
        return;
      }
      // The hall either side of the stair: a row of columns by the front, the connection cabinets at the back
      const sides = [Z(0, 0), Z(0, 1)].filter(Boolean).map(z => frame(z)), h = Math.min(3.2, H - 0.1);
      const per = Math.ceil(view.serves.length / sides.length);
      sides.forEach((f, i) => {
        for (let u = -f.hu + 1; u <= f.hu - 0.9; u += 2.2) cyl(g, 0.2, h, M.white, f.at(u, 1.6)[0], FLOOR_Y + h / 2, f.at(u, 1.6)[1], 14);
        serving(f, view.serves.slice(i * per, (i + 1) * per), {pitch: 1.4, clear: 2.4});
        plant(...f.at((i ? 1 : -1) * (f.hu - 0.4), 0.4));
      });
    },

    // The wing: Drive machines on its first storey, Gmail on its second. The main block: Google's own machines,
    // with a cabinet by the gate for each building it serves.
    google() {
      const [drive, gmail] = view.services, all = [main, ...others];
      const wing = approved ? Z(1) : all.find(z => !stacked(z)), block = approved ? Z(0) : all.find(z => z !== wing) || main, f = frame(block);
      if (wing) service(floor ? gmail : drive, frame(wing), floor ? 'mail' : 'store');
      if (Z(0, 1)) machines(frame(Z(0, 1)), 2, {clear: 0.6});
      else if (floors === 1) { service(drive, half(f, -1), 'store'); service(gmail, half(f, 1), 'mail'); return serving(f, view.serves, {from: 2.2, clear: 1.2}); }
      const here = floor ? [] : view.serves;
      if (floor) sideboard(f, -1);
      rows(f, [...here, ...Array.from({length: 6})], (s, x, z, rot) => rack(x, z, rot, view.system.key, s ? {section: 'serve', id: s.id} : {section: 'kpi'}), {clear: 1.0});
    },

    // Control room: screens lit and rings rising while the bot takes commands; the cabinets are the buildings
    // that get its messages. The dish tower next door holds the relay.
    telegram() {
      const key = view.system.key, up = key === 'online' || key === 'slow', f = frame(main), s = roomy(f);
      const relay = z => {
        const r = frame(z), o = rack(...r.at(0, r.hv), r.out, key, {section: 'bot'}, 0.6, 1.2, 0.5);
        if (up) waves(o, Math.min(1.4, H - 0.3));
      };
      if (floor) return relay(main);
      rug(...f.at(f.door + s * 0.9, 1.6), f.in, 2.6, 2.0);
      plant(...f.at(-s * (f.hu - 0.4), 0.4));
      const d = group(...f.at(f.door + s * 0.9, 1.5), f.in, {section: 'bot'});
      table(d, 2.0, 0.8);
      for (const x of [-0.5, 0.5]) { monitor(d, x, 0.75, -0.25, up, 0.66); chair(d, x, 0.65, Math.PI); }
      cyl(d, 0.04, 1.3, S.frame, 1.25, 0.65, 0, 8);
      box(d, 0.12, 0.12, 0.12, lamp(key), 1.25, 1.36, 0);
      if (!others.length && up) waves(d, 1.5);
      serving(f, view.serves, {pitch: 1.2, clear: 2.6});
      if (others[0]) relay(others[0]);
      stand(f, view.missions, f.door - s * 1.3);
    },

    // Hầm Ngân Khố Saving sang trọng (cửa két sắt tròn mạ vàng đồng mặt tường sau, kệ vàng ròng phát sáng, tủ tiền tiết kiệm & hộp ký gửi đồng thau, bảng quỹ dự phòng LED & bàn kiểm đếm đá marble)
    reserve() {
      const f = frame(main);
      const brass = mat(0xe6bf5e, {metalness: 0.36, roughness: 0.28, emissive: 0x4a3608, emissiveIntensity: 0.22});
      const goldBar = mat(0xffd75e, {metalness: 0.30, roughness: 0.24, emissive: 0x7c580c, emissiveIntensity: 0.36});
      const emerald = mat(0x1f6644, {roughness: 0.56});
      const walnut = mat(0x6d4b36, {roughness: 0.56});
      const marble = mat(0xf4f0e8, {roughness: 0.28});
      const steel = mat(0x747f8a, {metalness: 0.40, roughness: 0.34});
      const darkSteel = mat(0x36404a, {metalness: 0.35, roughness: 0.42});
      const cashGreen = mat(0x3ea878, {roughness: 0.62, emissive: 0x103824, emissiveIntensity: 0.18});
      const ledGreen = glow(0x34d399, 0.90);
      const ledGold = glow(0xfbbf24, 0.90);
      const warmStrip = glow(0xffe2a4, 0.75);

      // 1. Thảm xanh lục bảo viền đồng thau trải sang trọng ở trung tâm hầm ngân khố
      const carpetW = Math.min(3.4, f.hu * 1.15), carpetD = Math.min(3.5, f.hv * 1.35);
      const carpet = group(...f.at(0, f.hv - 0.10), f.out);
      box(carpet, carpetW + 0.14, 0.012, carpetD + 0.14, brass, 0, 0.006, 0);
      box(carpet, carpetW, 0.016, carpetD, emerald, 0, 0.010, 0);

      // 2. CỬA KÉT SẮT TRÒN MẠ VÀNG ĐỒNG (Tường sau-trái quay thẳng ra camera, không chắn tiền cảnh!)
      {
        const r = Math.min(0.98, (H - 0.80) / 2), y = r + 0.26;
        const door = group(...f.back(-1.35, 0.20), f.out, {section: 'vault'});
        // Khung tường thép ngân khố bọc đồng thau ôm trọn cửa két tròn
        box(door, r * 2 + 0.46, r * 2 + 0.46, 0.18, darkSteel, 0, y, -0.06);
        box(door, r * 2 + 0.52, 0.05, 0.22, brass, 0, y + r + 0.24, -0.06);
        const disc = (rad, d, m, z) => { const c = cyl(door, rad, d, m, 0, y, z, 32); c.rotation.x = Math.PI / 2; return c; };
        disc(r + 0.08, 0.12, brass, 0.05);
        disc(r, 0.20, steel, 0.10);
        disc(r * 0.82, 0.22, darkSteel, 0.12);
        // Vô-lăng 8 chấu mạ vàng đồng sáng bóng & 8 chốt khóa thép quanh viền
        disc(r * 0.22, 0.18, brass, 0.24);
        for (let i = 0; i < 4; i++) {
          const spoke = box(door, r * 1.15, 0.06, 0.06, brass, 0, y, 0.30);
          spoke.rotation.z = i * Math.PI / 4;
        }
        for (let i = 0; i < 8; i++) {
          const a = i * Math.PI / 4;
          const bolt = cyl(door, 0.05, 0.14, brass, Math.cos(a) * r * 0.90, y + Math.sin(a) * r * 0.90, 0.18, 12);
          bolt.rotation.z = a + Math.PI / 2;
        }
        // Bản lề nặng bên trái + bảng mã số an ninh phát sáng xanh ngọc bên phải
        for (const sy of [-0.38, 0.38]) box(door, 0.12, 0.20, 0.16, brass, -r - 0.10, y + sy, 0.09);
        box(door, 0.22, 0.34, 0.06, darkSteel, r + 0.15, y + 0.18, 0.06);
        box(door, 0.14, 0.07, 0.07, ledGreen, r + 0.15, y + 0.26, 0.07);
      }

      // 3. BẢNG QUỸ DỰ PHÒNG & SAVING LED + TỦ CONSOLE ĐÁ MARBLE (Tường sau-phải, cân đối cạnh cửa két tròn!)
      {
        const bw = 2.48;
        const back = group(...f.back(1.18, 0.32), f.out, {section: 'vault'});
        // Tủ console gỗ óc chó mặt đá marble đựng sổ tiết kiệm & hồ sơ quỹ
        box(back, bw, 0.74, 0.48, walnut, 0, 0.37, 0);
        box(back, bw + 0.06, 0.055, 0.54, marble, 0, 0.765, 0);
        box(back, bw - 0.12, 0.025, 0.03, brass, 0, 0.52, 0.245);
        for (const sx of [-0.62, 0, 0.62]) box(back, 0.34, 0.05, 0.24, sx === 0 ? emerald : brass, sx, 0.82, 0.02);
        // Bảng Quỹ Dự Phòng LED treo tường (y: 1.18 .. 2.34)
        box(back, bw, 1.14, 0.08, darkSteel, 0, 1.76, -0.16);
        box(back, bw + 0.06, 0.045, 0.10, brass, 0, 2.34, -0.16);
        box(back, bw + 0.06, 0.045, 0.10, brass, 0, 1.18, -0.16);
        box(back, bw - 0.10, 0.18, 0.02, emerald, 0, 2.20, -0.11);
        // Biểu đồ tăng trưởng quỹ dự phòng 5 bậc bên trái bảng
        const bars = [0.24, 0.36, 0.48, 0.62, 0.76];
        bars.forEach((bh, idx) => {
          const bx = -bw * 0.40 + idx * (bw * 0.098);
          box(back, 0.13, bh, 0.022, idx >= 3 ? ledGold : ledGreen, bx, 1.26 + bh / 2, -0.11);
        });
        // 3 thanh tiến độ mục tiêu quỹ dự phòng bên phải bảng
        for (let rIdx = 0; rIdx < 3; rIdx++) {
          const ry = 1.90 - rIdx * 0.24, fill = [0.85, 0.68, 0.92][rIdx], barW = bw * 0.35;
          box(back, barW, 0.072, 0.016, steel, bw * 0.25, ry, -0.115);
          box(back, barW * fill, 0.08, 0.022, rIdx === 2 ? ledGold : ledGreen, bw * 0.25 - barW * (1 - fill) / 2, ry, -0.11);
        }
      }

      // 4. KỆ VÀNG RÒNG PHÁT SÁNG (Tường trái s = -1, cao 2.05m — nhìn rõ rực rỡ từ góc cutaway chính!)
      const deep = Math.max(2.6, 2 * f.hv - 1.45);
      {
        const o = group(...f.back(-1 * (f.hu - 0.36), 0.78 + deep / 2), f.side(-1), {section: 'vault'});
        for (const sx of [-deep / 2, 0, deep / 2]) box(o, 0.06, 2.08, 0.56, darkSteel, sx, 1.04, 0);
        box(o, deep + 0.08, 0.06, 0.58, brass, 0, 2.09, 0);
        box(o, deep - 0.10, 0.025, 0.04, warmStrip, 0, 2.04, 0.22); // dải đèn LED hắt tủ vàng
        for (let t = 0; t < 4; t++) {
          const sy = 0.20 + t * 0.52;
          box(o, deep, 0.045, 0.54, walnut, 0, sy, 0);
          box(o, deep, 0.02, 0.03, brass, 0, sy + 0.01, 0.27);
          const stacks = Math.max(4, Math.floor(deep / 0.52));
          for (let i = 0; i < stacks; i++) {
            const bx = ((i + 0.5) / stacks - 0.5) * (deep - 0.24);
            for (const dx of [-0.09, 0.09]) box(o, 0.15, 0.08, 0.30, goldBar, bx + dx, sy + 0.065, 0);
            box(o, 0.15, 0.08, 0.28, goldBar, bx, sy + 0.145, 0);
          }
        }
      }

      // 5. TỦ TIỀN TIẾT KIỆM & HỘP KÝ GỬI ĐỒNG THAU DÁNG THẤP (Tường phải s = +1, cao 1.18m mặt đá marble -> thoáng góc nhìn cutaway!)
      {
        const o = group(...f.back(1 * (f.hu - 0.36), 0.78 + deep / 2), f.side(1), {section: 'vault'});
        box(o, deep + 0.04, 1.14, 0.54, walnut, 0, 0.57, 0);
        box(o, deep + 0.08, 0.055, 0.58, marble, 0, 1.165, 0);
        box(o, deep + 0.04, 0.025, 0.56, brass, 0, 1.12, 0);
        // Hàng dưới: Kệ bó tiền mặt xanh đai vàng Saving
        box(o, deep - 0.08, 0.035, 0.50, darkSteel, 0, 0.18, 0.02);
        const bundles = Math.max(5, Math.floor(deep / 0.48));
        for (let i = 0; i < bundles; i++) {
          const bx = ((i + 0.5) / bundles - 0.5) * (deep - 0.26);
          for (let layer = 0; layer < 2; layer++) {
            box(o, 0.24, 0.075, 0.16, cashGreen, bx, 0.24 + layer * 0.08, 0.12);
            box(o, 0.06, 0.078, 0.165, brass, bx, 0.24 + layer * 0.08, 0.12);
          }
        }
        // Hàng trên: 2 dãy hộp ký gửi mặt đồng thau bóng
        const cols = Math.max(6, Math.floor(deep / 0.40));
        for (let rIdx = 0; rIdx < 2; rIdx++) {
          const ry = 0.62 + rIdx * 0.28;
          for (let cIdx = 0; cIdx < cols; cIdx++) {
            const cx = ((cIdx + 0.5) / cols - 0.5) * (deep - 0.14);
            box(o, (deep - 0.22) / cols - 0.04, 0.22, 0.03, brass, cx, ry, 0.27);
            box(o, 0.04, 0.04, 0.04, darkSteel, cx + 0.06, ry, 0.285);
          }
        }
        // Hộp chứng chỉ tiết kiệm & chồng thỏi vàng trưng bày trên mặt đá marble
        for (const bx of [-deep * 0.28, 0, deep * 0.28]) {
          box(o, 0.34, 0.05, 0.24, bx === 0 ? cashGreen : goldBar, bx, 1.22, 0);
        }
      }

      // 6. BÀN KIỂM ĐẾM & NIÊM PHONG QUỸ DỰ PHÒNG ĐÁ MARBLE (Trung tâm hầm ngân khố)
      {
        const island = group(...f.at(0, f.hv - 0.10), f.out, {section: 'vault'});
        const iw = 1.72, id = 0.86;
        for (const sx of [-iw / 2 + 0.10, iw / 2 - 0.10]) for (const sz of [-id / 2 + 0.10, id / 2 - 0.10])
          box(island, 0.05, 0.76, 0.05, brass, sx, 0.38, sz);
        box(island, iw - 0.18, 0.12, id - 0.18, walnut, 0, 0.68, 0);
        box(island, iw, 0.06, id, marble, 0, 0.78, 0);
        box(island, 0.44, 0.025, 0.30, emerald, -0.46, 0.82, 0.04);
        for (const gx of [-0.57, -0.46, -0.35]) box(island, 0.08, 0.055, 0.20, goldBar, gx, 0.855, 0.04);
        box(island, 0.24, 0.15, 0.22, steel, 0.06, 0.885, -0.06);
        box(island, 0.16, 0.03, 0.09, cashGreen, 0.06, 0.97, -0.06);
        monitor(island, 0.52, 0.81, -0.14, true, 0.46);
        const vChair = (cx, cz, rot) => {
          const c = new T.Group();
          c.position.set(cx, 0, cz); c.rotation.y = rot;
          island.add(c);
          box(c, 0.44, 0.07, 0.44, emerald, 0, 0.44, 0);
          box(c, 0.44, 0.36, 0.06, emerald, 0, 0.66, 0.19);
          for (const sx of [-0.18, 0.18]) for (const sz of [-0.18, 0.18]) box(c, 0.03, 0.42, 0.03, brass, sx, 0.21, sz);
        };
        vChair(-0.32, -id / 2 - 0.34, Math.PI);
        vChair(0.32, id / 2 + 0.34, 0);
      }

      // 7. 2 Chậu cây đá marble viền đồng thau + 2 trụ đồng chào đón lối vào
      for (const s of [-1, 1]) {
        const p = group(...f.at(s * (f.hu - 0.52), 0.46), 0);
        box(p, 0.42, 0.42, 0.42, marble, 0, 0.21, 0);
        box(p, 0.44, 0.04, 0.44, brass, 0, 0.38, 0);
        cyl(p, 0.04, 0.48, walnut, 0, 0.60, 0, 8);
        cyl(p, 0.26, 0.42, emerald, 0, 0.92, 0, 10);
      }
    }
  };
  // Every storey also gets its approved stair and the rails round its open floor; the rooms of a storey are one open space
  /** A ceiling lamp, off by day; the animator turns its light up as night falls (userData.night). */
  function pendant(x, z) {
    const o = group(x, z, 0), y = Math.min(H - 0.55, 2.7);
    cyl(o, 0.012, H - y, S.coal, 0, y + (H - y) / 2, 0, 6);
    const shade = glow(0xffd9a0, 0.05);
    cyl(o, 0.24, 0.16, shade, 0, y, 0, 20);
    const light = new T.PointLight(0xffc98a, 0, 7, 1.6);
    light.position.y = y - 0.15;
    light.userData.night = {power: 6, shade};
    o.add(light);
  }
  /** A plant by the gate corner and a low oak sideboard against the side wall at u = s * hu. */
  function sideboard(f, s) {
    plant(...f.at(s * (f.hu - 0.4), 0.4));
    counter(group(...f.at(s * (f.hu - 0.3), 1.6), f.side(s)), 1.2, 0.45, 0.8);
  }
  /** A service desk against the side wall at u = s * hu: screen lit while the system runs, chair, plant by the gate. */
  function care(f, s, key) {
    plant(...f.at(-s * (f.hu - 0.4), 0.4));
    const o = group(...f.at(s * (f.hu - 0.4), 1.4), f.side(s));
    table(o, 1.2, 0.6);
    monitor(o, 0, 0.75, -0.12, key === 'online' || key === 'slow', 0.5);
    chair(o, 0, 0.55, Math.PI);
  }
  /** A flush perimeter elevator core matching authored buildings, scaled to storey height. */
  function elevator({x, core: [x0, z0, x1, z1]}) {
    const d = z1 - z0, wallHeight = Math.min(H, 2.63) - 0.08;
    const door = group(...point(x, z1), -turn);
    door.name = 'elevator-door';
    const maxSide = Math.min(x - x0, x1 - x);
    const width = Math.min(1.50, Math.max(0.56, maxSide * 2 - 0.14));
    const height = Math.min(2.12, Math.max(1.15, wallHeight - 0.20));
    const jamb = width < 1.0 ? 0.055 : 0.075, seam = 0.024, inset = 0.06;
    const leaf = (width - 2 * jamb - seam) / 2;
    const wall = mat(0xd8d2c7, {roughness: 0.9});
    const aluminum = mat(0xd3dbdd, {roughness: 0.38, metalness: 0.38});
    const satin = mat(0xb0b7bb, {roughness: 0.52, metalness: 0.28});
    const reveal = mat(0x41494b), display = mat(0xc1ffec, {emissive: 0x52f4c2, emissiveIntensity: 1.35});
    const core = box(door, x1 - x0, wallHeight, d - inset, wall, (x0 + x1) / 2 - x, wallHeight / 2, -(d + inset) / 2);
    core.name = 'elevator-core';
    for (const side of [-1, 1]) {
      const wing = (side < 0 ? x - x0 : x1 - x) - width / 2;
      if (wing > 0.005) box(door, wing, wallHeight, inset, wall, side * (width + wing) / 2, wallHeight / 2, -inset / 2);
      box(door, jamb, height, inset, aluminum, side * (width - jamb) / 2, height / 2, -inset / 2);
      box(door, leaf, height - jamb - 0.035, 0.035, satin, side * (leaf + seam) / 2, (height - jamb + 0.035) / 2, -0.035);
    }
    box(door, width, wallHeight - height, inset, wall, 0, (wallHeight + height) / 2, -inset / 2);
    box(door, width - 2 * jamb, height - jamb - 0.035, 0.004, reveal, 0, (height - jamb + 0.035) / 2, -inset + 0.003);
    box(door, width, jamb, inset, aluminum, 0, height - jamb / 2, -inset / 2);
    box(door, width - 2 * jamb, 0.035, inset, aluminum, 0, 0.0175, -inset / 2);
    const indY = Math.min(height + 0.17, wallHeight - 0.08);
    box(door, 0.27, 0.105, 0.016, reveal, 0, indY, 0.006);
    box(door, 0.13, 0.036, 0.008, display, 0, indY, 0.016);
  }
  return Object.fromEntries(Object.entries(build).map(([type, make]) => [type, () => {
    make();
    g.traverse(m => { if (m.isMesh && m.material?.transparent && m.material.opacity < 0.6) m.castShadow = false; });
    [main, ...others].filter(z => z.hx * z.hz >= 1).slice(0, 3).forEach(z => pendant(z.x, z.z));
    if (!approved) return;
    if (approved.lift?.core) elevator(approved.lift);
    if (approved.stair) stair(approved.stair);
    approved.void.forEach(railAround);
  }]));
}
