/**
 * district-layout.js
 * Geometry of the client districts declared in physical-topology.json
 * (expansion.clientDistricts). Shared by the terrain, which levels the land
 * of every slot, and by client-districts.js, which draws on it.
 *
 * A slot is described from its gate: u runs from the gate away from the
 * campus, v runs across the slot. Its internal road is straight along u
 * unless the slot has `road.points` ([u, v] from the gate), which the road
 * then follows as a smooth curve; the land of the slot is the strip along
 * that road. Along the road, s is the distance from the gate and o the
 * offset to one side. Lot numbers are fixed by this file and the topology
 * alone, so a lot never moves when projects come and go.
 */
const SIDE_ROTATION = {E: 0, N: Math.PI / 2, W: Math.PI, S: -Math.PI / 2};
const STEP = 1;

export function districtPlan(L) {
  const plan = L?.expansion?.clientDistricts;
  return plan?.slots?.length ? plan : null;
}

/**
 * The internal road of a slot in its own (u, v): `pts` every metre, its length `len`, and
 * at(s) -> [u, v, tu, tv] (point and direction; straight on past either end), map(s, o) -> [u, v].
 * `joins` is set when the road ends on itself (a loop), so it has no turnaround.
 */
function buildRoad(slot) {
  const ctl = slot.road?.points || [[0, 0], [slot.depth, 0]], fine = [];
  const inPt = Array.isArray(slot.road?._inPoint) && slot.road._inPoint.length >= 2 ? slot.road._inPoint : null;
  // Catmull-Rom through the control points, then one point per metre of road.
  for (let i = 0; i < ctl.length - 1; i++) {
    const p0 = i === 0 && inPt ? inPt : ctl[Math.max(i - 1, 0)], p1 = ctl[i], p2 = ctl[i + 1], p3 = ctl[Math.min(i + 2, ctl.length - 1)];
    const n = ctl.length > 2 ? Math.max(4, Math.ceil(Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) * 2)) : 1;
    for (let k = i ? 1 : 0; k <= n; k++) {
      const t = k / n, t2 = t * t, t3 = t2 * t;
      fine.push([0, 1].map(a => 0.5 * (2 * p1[a] + (p2[a] - p0[a]) * t + (2 * p0[a] - 5 * p1[a] + 4 * p2[a] - p3[a]) * t2 + (3 * p1[a] - p0[a] - 3 * p2[a] + p3[a]) * t3)));
    }
  }
  const cum = [0];
  for (let i = 1; i < fine.length; i++) cum.push(cum[i - 1] + Math.hypot(fine[i][0] - fine[i - 1][0], fine[i][1] - fine[i - 1][1]));
  const len = cum[cum.length - 1], count = Math.max(1, Math.round(len / STEP)), pts = [];
  for (let k = 0, i = 0; k <= count; k++) {
    const d = len * k / count;
    while (i < fine.length - 2 && cum[i + 1] < d) i++;
    const t = (d - cum[i]) / (cum[i + 1] - cum[i] || 1);
    pts.push([fine[i][0] + (fine[i + 1][0] - fine[i][0]) * t, fine[i][1] + (fine[i + 1][1] - fine[i][1]) * t]);
  }
  const step = len / count, dir = pts.map((p, i) => {
    const a = pts[Math.max(i - 1, 0)], b = pts[Math.min(i + 1, count)], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
  });
  const at = s => {
    if (s <= 0) return [pts[0][0] + dir[0][0] * s, pts[0][1] + dir[0][1] * s, dir[0][0], dir[0][1]];
    if (s >= len) return [pts[count][0] + dir[count][0] * (s - len), pts[count][1] + dir[count][1] * (s - len), dir[count][0], dir[count][1]];
    const i = Math.min(count - 1, Math.floor(s / step)), t = s / step - i;
    const tu = dir[i][0] + (dir[i + 1][0] - dir[i][0]) * t, tv = dir[i][1] + (dir[i + 1][1] - dir[i][1]) * t, l = Math.hypot(tu, tv) || 1;
    return [pts[i][0] + (pts[i + 1][0] - pts[i][0]) * t, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * t, tu / l, tv / l];
  };
  const map = (s, o) => { const [u, v, tu, tv] = at(s); return [u - tv * o, v + tu * o]; };
  /** Distance from (u, v) to the road's centre line, leaving out the stretch within `skip` metres of `s`. */
  const gapTo = (u, v, s = -1e9, skip = 0) => {
    let best = Infinity;
    for (let i = 0; i < count; i++) {
      if (Math.abs((i + 0.5) * step - s) < skip) continue;
      const [au, av] = pts[i], du = pts[i + 1][0] - au, dv = pts[i + 1][1] - av, t = Math.min(1, Math.max(0, ((u - au) * du + (v - av) * dv) / (du * du + dv * dv || 1)));
      best = Math.min(best, Math.hypot(u - au - t * du, v - av - t * dv));
    }
    return best;
  };
  const curved = ctl.length > 2;
  /** Rotation about the vertical that turns the u axis along the road at s. */
  const heading = s => { const [, , tu, tv] = at(s); return Math.atan2(-tv, tu); };
  /** False when the place o metres beside the road at s is as near to another stretch of the road (the inside of a tight bend). */
  const clear = (s, o) => !curved || Math.abs(o) < 4.5 || gapTo(...map(s, o)) >= Math.abs(o) - 1.5;
  /** Points [u, v] on a grid inside a road that comes back on itself, at least `margin` from the road. */
  const inside = (grid, margin = 6.5) => {
    const out = [], us = pts.map(p => p[0]), vs = pts.map(p => p[1]);
    for (let u = Math.min(...us) + grid / 2; u < Math.max(...us); u += grid) for (let v = Math.min(...vs) + grid / 2; v < Math.max(...vs); v += grid) {
      let within = false;
      for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) if ((pts[i][1] > v) !== (pts[j][1] > v) && u < pts[i][0] + (pts[j][0] - pts[i][0]) * (v - pts[i][1]) / (pts[j][1] - pts[i][1])) within = !within;
      if (within && gapTo(u, v) >= margin) out.push([u, v]);
    }
    return out;
  };
  return {pts, len, step, at, map, gapTo, heading, clear, inside, curved, joins: !!slot.road?.joins, lotSide: slot.road?.lotSide || 0};
}

const frames = new WeakMap();

/** Clear cached frame/road geometry for a slot after its internal road points are edited. */
export function invalidateSlotFrame(slot) {
  frames.delete(slot);
}
/**
 * Local frame of a slot: rotY for a group placed at the gate, (u, v) -> world [x, z] and back, its road, and
 * gap(x, z): how far a world point is outside the slot's land (0 on it). `center` and `halfExtent` box that land.
 */
export function slotFrame(slot, template) {
  if (frames.has(slot)) return frames.get(slot);
  const rotY = SIDE_ROTATION[slot.side] ?? 0, cos = Math.round(Math.cos(rotY)), sin = Math.round(Math.sin(rotY));
  const [gx, gz] = slot.gateXZ, half = (slot.width ?? template.width) / 2, road = buildRoad(slot), depth = road.len;
  const toWorld = (u, v) => [gx + u * cos + v * sin, gz - u * sin + v * cos];
  const toLocal = (x, z) => [(x - gx) * cos - (z - gz) * sin, (x - gx) * sin + (z - gz) * cos];
  // The land: a straight slot is its rectangle; along a curved road it is everything within `half` of the road,
  // cut off square at both ends.
  let u0 = 0, u1 = depth, v0 = -half, v1 = half;
  if (road.curved) for (const [u, v] of road.pts) { u0 = Math.min(u0, u - half); u1 = Math.max(u1, u + half); v0 = Math.min(v0, v - half); v1 = Math.max(v1, v + half); }
  const coarse = road.pts.filter((_, i) => i % 3 === 0 || i === road.pts.length - 1), [g0, g1] = coarse, [e1, e0] = coarse.slice(-2);
  // Pre-pack coarse polyline segments & square-end caps into flat typed arrays (zero per-vertex allocations!)
  const coarseSegCount = Math.max(0, coarse.length - 1);
  const coarseSegs = new Float64Array(coarseSegCount * 5);
  for (let i = 0; i < coarseSegCount; i++) {
    const au = coarse[i][0], av = coarse[i][1];
    const du = coarse[i + 1][0] - au, dv = coarse[i + 1][1] - av;
    const l2 = du * du + dv * dv;
    const o = i * 5;
    coarseSegs[o] = au; coarseSegs[o + 1] = av;
    coarseSegs[o + 2] = du; coarseSegs[o + 3] = dv;
    coarseSegs[o + 4] = l2 > 0 ? 1 / l2 : 0;
  }
  const endRaw = road.joins ? [[g0, g1]] : [[g0, g1], [e0, e1]];
  const endSegs = new Float64Array(endRaw.length * 5);
  for (let i = 0; i < endRaw.length; i++) {
    const p = endRaw[i][0], q = endRaw[i][1];
    const dx = q[0] - p[0], dz = q[1] - p[1];
    const l = Math.hypot(dx, dz);
    const o = i * 5;
    endSegs[o] = p[0]; endSegs[o + 1] = p[1];
    endSegs[o + 2] = dx; endSegs[o + 3] = dz;
    endSegs[o + 4] = l > 0 ? 1 / l : 0;
  }
  const half3 = half * 3, invHalf2 = 1 / (half * 2);
  const localGap = (u, v) => {
    const ox = u < u0 ? u0 - u : (u > u1 ? u - u1 : 0);
    const oz = v < v0 ? v0 - v : (v > v1 ? v - v1 : 0);
    const out = Math.sqrt(ox * ox + oz * oz);
    // Keep early-out well beyond world-landscape's 62 m hillside blend zone so no rectangular jump seam forms behind curved districts.
    if (!road.curved || out > 96) return out;
    let bestSq = Infinity;
    for (let o = 0; o < coarseSegs.length; o += 5) {
      const au = coarseSegs[o], av = coarseSegs[o + 1], du = coarseSegs[o + 2], dv = coarseSegs[o + 3];
      let t = ((u - au) * du + (v - av) * dv) * coarseSegs[o + 4];
      if (t < 0) t = 0; else if (t > 1) t = 1;
      const rx = u - au - t * du, rz = v - av - t * dv;
      const d2 = rx * rx + rz * rz;
      if (d2 < bestSq) bestSq = d2;
    }
    const best = Math.sqrt(bestSq);
    // Square ends: behind the gate, and past the far end of a road that does not come back on itself.
    let cut = 0;
    for (let o = 0; o < endSegs.length; o += 5) {
      const px = endSegs[o], pz = endSegs[o + 1], dx = endSegs[o + 2], dz = endSegs[o + 3];
      const ru = u - px, rv = v - pz;
      const over = -(ru * dx + rv * dz) * endSegs[o + 4];
      if (over <= cut) continue;
      // Keep the square-end cut active past terrain's 38 m blend zone so it never dips back down into a V-crease.
      let near = (Math.sqrt(ru * ru + rv * rv) - half3) * invHalf2;
      if (near < 0) near = 0; else if (near > 1) near = 1;
      const cVal = over * (1 - near * near * (3 - 2 * near));
      if (cVal > cut) cut = cVal;
    }
    const g = best - half;
    return g > cut ? (g > 0 ? g : 0) : (cut > 0 ? cut : 0);
  };
  road.land = localGap;
  const a = toWorld(u0, v0), b = toWorld(u1, v1);
  const frame = {
    rotY, depth, half, toWorld, toLocal, road,
    y: slot.groundY ?? 0,
    gap: (x, z) => localGap((x - gx) * cos - (z - gz) * sin, (x - gx) * sin + (z - gz) * cos),
    center: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2],
    halfExtent: [Math.abs(a[0] - b[0]) / 2, Math.abs(a[1] - b[1]) / 2]
  };
  frames.set(slot, frame);
  // One grade field drives the road mesh, level house pads and landscaping.
  // A rising road is not a tilted building: each lot gets a horizontal shelf.
  let levels, lots, homes;
  const lift=slot.road?.tierRise||0,profile=slot.road?.heightProfile;
  road.elevation=s=>{
    if(!lift&&!profile)return 0;
    if(!levels) {
      const rows=[...new Set(slotLots(slot,template).map(l=>l.s))];
      // Reserve land can climb continuously from its unchanged low gate to
      // the adjoining hill, instead of forcing two flat pads to meet in a wall.
      levels=profile||[[0,0],[Math.min(10,rows[0]),0],...rows.map((at,i)=>[at,i*lift])];
    }
    for(let i=1;i<levels.length;i++)if(s<levels[i][0]) {
      const [a,h]=levels[i-1],[b,k]=levels[i],t=Math.max(0,Math.min(1,(s-a)/(b-a)));
      return h+(k-h)*t*t*(3-2*t);
    }
    return levels.at(-1)[1];
  };
  const station=(u,v)=>{
    let total=0,along=0;
    for(let i=0;i<road.pts.length-1;i+=3) {
      const j=Math.min(i+3,road.pts.length-1),a=road.pts[i],b=road.pts[j],du=b[0]-a[0],dv=b[1]-a[1];
      const t=Math.max(0,Math.min(1,((u-a[0])*du+(v-a[1])*dv)/(du*du+dv*dv||1)));
      const d=(u-a[0]-du*t)**2+(v-a[1]-dv*t)**2;
      const at=(i+(j-i)*t)*road.step;
      if(d<1e-10)return at;
      // Nearest-chord ownership jumps at hairpin bisectors. Inverse-distance^6
      // stays exact on the road, continuous at bisectors, and stops distant lower
      // loops from pulling the summit hillside down into a bowl.
      const w=1/(d*d*d);
      total+=w;along+=w*at;
    }
    return along/total;
  };
  // Scenic chalets / studio villa sets occupy the spaces BETWEEN project
  // plots. They are landscape props, never destinations or assigned projects.
  frame.homes=()=>{
    if(homes)return homes;
    homes=[];
    if(!lift)return homes;
    lots ||= slotLots(slot,template);
    const rows=[...new Set(lots.map(l=>l.s))];
    const separated=(a,b)=>[a,b].some(poly=>poly.some((p,i)=>{
      const q=poly[(i+1)%poly.length],nx=q[1]-p[1],nz=p[0]-q[0],len=Math.hypot(nx,nz);
      return (poly===a?b:a).every(c=>((c[0]-p[0])*nx+(c[1]-p[1])*nz)/len>1.3);
    }));
    for(let i=1;i<rows.length-1;i++) {
      const s=(rows[i]+rows[i+1])/2;
      for(const side of [i%2?1:-1,i%2?-1:1]) {
        const [u,v,tu,tv]=road.at(s),o=side*12.3,x=u-tv*o,z=v+tu*o;
        const c=[[-1,-1],[1,-1],[1,1],[-1,1]].map(([a,b])=>[x+a*3.7*tu-b*3.8*tv,z+a*3.7*tv+b*3.8*tu]);
        if(c.some(([x,z])=>road.gapTo(x,z)<6||road.land(x,z)>0)||lots.some(l=>!separated(c,l.c)))continue;
        if(homes.some(h=>!separated(c,h.c)))continue;
        homes.push({s,u:x,v:z,tu,tv,side,c,w:7.4,d:7.6});
        break;
      }
    }
    return homes;
  };
  const roadKeep=template.roadWidth/2+template.sidewalkWidth+.35;
  const streetGrade=(u,v)=>road.elevation(station(u,v));
  frame.localHeight=(u,v)=>{
    if(!lift&&!profile)return 0;
    const h=streetGrade(u,v);
    lots ||= slotLots(slot,template);
    let padY=0,padW=0,maxW=0;
    for(const l of lots) {
      const du=u-l.u,dv=v-l.v;
      const a=Math.abs(du*l.tu+dv*l.tv)-template.lotSize[0]/2,b=Math.abs(-du*l.tv+dv*l.tu)-template.lotSize[1]/2;
      const d=Math.hypot(Math.max(0,a-.95),Math.max(0,b-.7));
      if(d===0)return road.elevation(l.s);
      if(d>=4.4)continue;
      const t=d/4.4,w=1-t*t*(3-2*t),ww=w*w+1e-4;
      padY+=road.elevation(l.s)*ww;padW+=ww;
      if(w>maxW)maxW=w;
    }
    for(const home of frame.homes()) {
      const du=u-home.u,dv=v-home.v;
      const a=Math.abs(du*home.tu+dv*home.tv)-home.w/2,b=Math.abs(-du*home.tv+dv*home.tu)-home.d/2;
      const d=Math.hypot(Math.max(0,a-.55),Math.max(0,b-.55));
      if(d===0)return road.elevation(home.s);
      if(d>=3.8)continue;
      const t=d/3.8,w=1-t*t*(3-2*t),ww=w*w+1e-4;
      padY+=road.elevation(home.s)*ww;padW+=ww;
      if(w>maxW)maxW=w;
    }
    if(!padW)return h;
    const g=road.gapTo(u,v)-roadKeep;
    if(g<=0)return h;
    const s=Math.min(1,g/2.4),blend=maxW*s*s*(3-2*s);
    return h+(padY/padW-h)*blend;
  };
  road.grade=lift||profile?frame.localHeight:null;
  road.streetGrade=road.grade?(u,v)=>Math.max(streetGrade(u,v),frame.localHeight(u,v)):null;
  frame.height=(x,z)=>frame.y+frame.localHeight(...toLocal(x,z));
  return frame;
}

/** The level ground the terrain keeps under each slot: its box, and gap(x, z) -> metres outside it. */
export function districtGroundPads(L, margin = 4) {
  const plan = districtPlan(L);
  if (!plan) return [];
  return plan.slots.map(slot => {
    const f = slotFrame(slot, plan.template);
    // `path` (world [x, z] along a curved road) and `half` say where inside the box the ground really is.
    const path = f.road.curved ? f.road.pts.filter((_, i, all) => i % 4 === 0 || i === all.length - 1).map(([u, v]) => f.toWorld(u, v)) : null;
    return {id: slot.id, x: f.center[0], z: f.center[1], hx: f.halfExtent[0] + margin, hz: f.halfExtent[1] + margin, y: f.y, height:f.height, path, half: f.half + margin, gap: (x, z) => Math.max(0, f.gap(x, z) - margin)};
  });
}

const lotCache = new WeakMap();
const eastIslandPlaced = new Map(); // slotId -> [{ wx, wz }] shared across 9KOLOR & VistaX to guarantee ZERO cross-district lot overlaps!
/**
 * Every lot of a slot, lot 1 nearest the gate: {n, id, s, u, v, side, tu, tv}; (u, v) is the lot centre and
 * (tu, tv) the direction of the road beside it. Lots stand in rows along the road, one on each side (or all on
 * `road.lotSide`). `road.rowGaps` keeps space between groups; bends can push the next row farther along.
 */
export function slotLots(slot, template) {
  if (lotCache.has(slot)) return lotCache.get(slot);
  const lots = [], [lotW, lotD] = template.lotSize, road = slotFrame(slot, template).road;
  const keep = template.roadWidth / 2 + template.sidewalkWidth + 0.2;
  const corners = l => [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => [l.u + a * l.tu * lotW / 2 - b * l.tv * lotD / 2, l.v + a * l.tv * lotW / 2 + b * l.tu * lotD / 2]);
  // Two lots are clear when a line along a side of either keeps them as far apart as two lots on a straight road.
  const spare = template.lotPitch - lotW - 1e-6;
  const apart = (p, q) => [p, q].some(r => r.some((c, i) => {
    const d = r[(i + 1) % 4], nu = d[1] - c[1], nv = c[0] - d[0], l = Math.hypot(nu, nv), other = r === p ? q : p;
    return other.every(e => ((e[0] - c[0]) * nu + (e[1] - c[1]) * nv) / l >= spare);
  }));
  const place = (s, side) => {
    const [u, v, tu, tv] = road.at(s), setback = template.lotSetback + (slot.road?.lotOffsets?.[side] ?? 0), o = side * (setback + lotD / 2);
    return {s, side, tu, tv, setback, u: u - tv * o, v: v + tu * o};
  };
  const fits = l => {
    const c = corners(l);
    if (road.curved) {
      if (c.some(([u, v]) => road.land(u, v) > 0)) return false;
      for (let i = 0; i < 4; i++) for (const t of [0, 0.25, 0.5, 0.75]) {
        const d = c[(i + 1) % 4];
        if (road.gapTo(c[i][0] + (d[0] - c[i][0]) * t, c[i][1] + (d[1] - c[i][1]) * t) < keep) return false;
      }
    }
    return lots.every(o => Math.abs(o.s - l.s) > 45 && Math.hypot(o.u - l.u, o.v - l.v) > 20 || apart(c, o.c));
  };
  const isSunwindScatter = slot.clientId === '9kolor' || slot.clientId === 'vistax' || slot.landscape === 'flower-hills';
  if (isSunwindScatter) {
    // Organic Sunwind countryside village scatter: cottages & +NEW plots are distributed naturally across
    // the green meadow (NOT lined up in rigid rows along the asphalt road!), with STRICT clearance from
    // the asphalt road, widened turnarounds, ALL curved dirt trails, landmarks, and each other!
    const frame = slotFrame(slot, template);
    let seed = 0x9e3779b9;
    for (const ch of String(slot.id || 'sunwind')) seed = Math.imul(seed ^ ch.charCodeAt(0), 0x85ebca6b) >>> 0;
    const rng = () => {
      seed = (seed + 0x6d2b79f5) >>> 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const EAST_TRAILS = [
      { halfW: 1.55, pts: [[207, 61], [218, 56], [231, 64], [242, 59], [250, 64]] },
      { halfW: 1.60, pts: [[186, -15], [192, -1], [181, 14], [194, 30], [186, 48]] },
      { halfW: 1.60, pts: [[229, -18], [236, -11], [246, 2], [244, 16], [260, 32], [264, 48]] },
      { halfW: 1.50, pts: [[158, -10], [151, 5], [163, 22], [158, 40]] }
    ];
    const segDist = (x, z, a, b) => {
      const dx = b[0] - a[0], dz = b[1] - a[1];
      const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1)));
      return Math.hypot(x - a[0] - t * dx, z - a[1] - t * dz);
    };
    const clearOfTrails = (wx, wz, pad) => {
      for (const tr of EAST_TRAILS) {
        for (let i = 0; i < tr.pts.length - 1; i++) {
          if (segDist(wx, wz, tr.pts[i], tr.pts[i + 1]) < tr.halfW + pad) return false;
        }
      }
      return true;
    };
    const is9Kolor = slot.clientId === '9kolor' || slot.landscape === 'flower-hills';
    const landmarks = slot.landmarks || [];
    const clearOfLandmarks = (wx, wz) => {
      // Partition East Island cleanly: VistaX claims North + Far-East Windmill meadow, 9KOLOR claims South-West meadow
      if (is9Kolor && wz < 20) return false;
      if (!is9Kolor && wz > (wx >= 248 ? 36 : 18)) return false;
      // Keep well clear of 9KOLOR Flower Hill, Beach boardwalk, and East Bridge T-junction
      if (Math.hypot(wx - 262, wz - 66) < 22.0) return false;
      if (Math.hypot(wx - 130, wz - 15) < 16.0) return false;
      // Follow the real dry coastal meadow boundary of VistaX (inland of sea cliff & northeast beach!)
      const northShoreZ = -49.0 + Math.max(0, (wx - 195) * 0.28);
      if (wx < 144 || wx > 276 || wz < northShoreZ || wz > 73) return false;
      for (const m of landmarks) {
        if (m.at && Math.hypot(wx - m.at[0], wz - m.at[1]) < 24.0) return false;
        if (m.path?.length > 1) {
          for (let i = 0; i < m.path.length - 1; i++) {
            if (segDist(wx, wz, m.path[i], m.path[i + 1]) < 5.5) return false;
          }
        }
      }
      return true;
    };
    // Collect all lots already placed by sibling East Island districts so ZERO cross-district overlap can ever occur!
    const otherDistrictLots = [];
    for (const [sid, arr] of eastIslandPlaced.entries()) {
      if (sid !== slot.id) otherDistrictLots.push(...arr);
    }
    const placedWorld = [];
    const clearOfAllLots = (wx, wz, minGap) => {
      for (let i = 0; i < placedWorld.length; i++) {
        if (Math.hypot(wx - placedWorld[i].wx, wz - placedWorld[i].wz) < minGap) return false;
      }
      for (let i = 0; i < otherDistrictLots.length; i++) {
        if (Math.hypot(wx - otherDistrictLots[i].wx, wz - otherDistrictLots[i].wz) < minGap) return false;
      }
      return true;
    };
    // Exact world Windmill position (uses frame.depth - 9 = 131.8, matching DRESS.grassland 100%!)
    const [windWx, windWz] = slot.landscape === 'grassland'
      ? frame.toWorld(...road.map(Math.max(10, frame.depth - 9), 20))
      : [264.1, 6.8];
    const maxS = is9Kolor ? Math.min(road.len - 10, 58) : Math.min(road.len - 10, 82);
    // Sample ONLY the actual built asphalt road (s = 0 .. maxS + 10) so the unbuilt ghost road tail never blocks VistaX's eastern meadow!
    const builtRoadPts = [];
    const builtEnd = Math.min(road.len, maxS + 10);
    for (let sd = 0; sd <= builtEnd; sd += 3.0) builtRoadPts.push(road.at(sd));
    const builtRoadGap = (pu, pv) => {
      let best = Infinity;
      for (let i = 0; i < builtRoadPts.length; i++) {
        const d = Math.hypot(pu - builtRoadPts[i][0], pv - builtRoadPts[i][1]);
        if (d < best) best = d;
      }
      return best;
    };

    const isGoodCandidate = (l, minGap = 11.8, trailPad = 2.0) => {
      const c = corners(l);
      const [cwx, cwz] = frame.toWorld(l.u, l.v);
      if (!clearOfAllLots(cwx, cwz, minGap)) return false;
      if (!lots.every(o => apart(c, o.c))) return false;
      if (Math.hypot(cwx - windWx, cwz - windWz) < 13.8) return false;
      const pts = [...c, [l.u, l.v]];
      for (const [pu, pv] of pts) {
        if (road.gapTo(pu, pv) < keep + 1.2) return false;
        const [wx, wz] = frame.toWorld(pu, pv);
        if (!clearOfTrails(wx, wz, trailPad)) return false;
        if (!clearOfLandmarks(wx, wz)) return false;
        if (Math.hypot(wx - 198, wz - 62) < 12.2 || Math.hypot(wx - 227, wz + 27) < 12.2) return false;
        if (Math.hypot(wx - windWx, wz - windWz) < 10.5) return false;
      }
      return true;
    };

    const commitLot = (cand, n) => {
      cand.c = corners(cand);
      const [wx, wz] = frame.toWorld(cand.u, cand.v);
      placedWorld.push({ wx, wz });
      lots.push({ ...cand, n, id: 'lot:' + slot.label + ':' + String(n).padStart(2, '0') });
    };
    for (let n = 1; n <= slot.lots; n++) {
      let chosen = null;
      // Pass 1: organic countryside meadow scatter across BOTH near-road AND wider north/east VistaX meadows!
      for (let attempt = 0; attempt < 280; attempt++) {
        let u, v, s, side, setback, baseAng;
        if (!is9Kolor && attempt % 2 === 1) {
          // Direct world-space scatter across VistaX's full north coastal & eastern Windmill meadows!
          const wx = 146 + rng() * 128;
          const wz = -47 + rng() * 82;
          [u, v] = frame.toLocal(wx, wz);
          s = Math.max(10, Math.min(maxS, u));
          side = v >= 0 ? 1 : -1;
          setback = Math.abs(v);
          const [, , rtu, rtv] = road.at(s);
          baseAng = Math.atan2(rtv, rtu);
        } else {
          s = 10 + rng() * Math.max(20, maxS - 10);
          side = rng() < 0.5 ? -1 : 1;
          setback = 10.0 + rng() * 28.0;
          const [ru, rv, rtu, rtv] = road.at(s);
          const o = side * (setback + lotD * 0.5);
          u = ru - rtv * o;
          v = rv + rtu * o;
          baseAng = Math.atan2(rtv, rtu);
        }
        const ang = baseAng + (rng() - 0.5) * 1.25;
        const cand = { s, side, tu: Math.cos(ang), tv: Math.sin(ang), setback, u, v };
        if (isGoodCandidate(cand, 11.8, 2.0)) { chosen = cand; break; }
      }
      // Pass 2: deterministic full-territory meadow grid scan (guarantees ZERO overlaps & fills all VistaX +NEW plots!)
      if (!chosen) {
        const zMin = is9Kolor ? 21 : -47, zMax = is9Kolor ? 71 : 35;
        outerScan: for (let minG of [11.6, 10.8]) {
          for (let wx = 146; wx <= 274; wx += 4.0) {
            for (let wz = zMin; wz <= zMax; wz += 4.0) {
              if (!clearOfAllLots(wx, wz, minG)) continue;
              const [u, v] = frame.toLocal(wx, wz);
              const s = Math.max(10, Math.min(maxS, u));
              const [, , rtu, rtv] = road.at(s);
              const ang = Math.atan2(rtv, rtu) + (rng() - 0.5) * 0.8;
              const cand = { s, side: v >= 0 ? 1 : -1, tu: Math.cos(ang), tv: Math.sin(ang), setback: Math.abs(v), u, v };
              if (isGoodCandidate(cand, minG, 1.8)) { chosen = cand; break outerScan; }
            }
          }
        }
      }
      if (chosen) commitLot(chosen, n);
    }
    eastIslandPlaced.set(slot.id, placedWorld);
    lotCache.set(slot, lots);
    return lots;
  }
  const sides = road.lotSide ? [road.lotSide] : [-1, 1], last = road.len - (road.joins ? 0 : lotW / 2);
  let s = template.firstLotAt + template.lotPitch / 2;
  for (let n = 1, i = 0; n <= slot.lots; i++) {
    let row = sides.map(side => place(s, side));
    // Keep the authored minimum gaps; the unplanned lots of a future district use the tightest valid pitch.
    if (road.curved && lots.length) {
      const from = slot.road.rowGaps ? s : s - template.lotPitch / 2;
      for (let d = from; d <= last; d += 0.5) { row = sides.map(side => place(d, side)); if (row.every(fits)) { s = d; break; } }
      if (!row.every(fits)) row = sides.map(side => place(s, side));
    }
    for (const l of row) {
      if (n > slot.lots) break;
      l.c = corners(l);
      lots.push({...l, n, id: 'lot:' + slot.label + ':' + String(n++).padStart(2, '0')});
    }
    s += slot.road?.rowGaps?.[i] ?? template.lotPitch;
  }
  lotCache.set(slot, lots);
  return lots;
}

/** Lots served by the road today: the opened phase, grown in pairs when projects need more. */
export function openLotCount(slot, template, used = 0) {
  const base = slot.openLots ?? template.openLots;
  return Math.min(slot.lots, Math.max(base, used + (used % 2)));
}

/** How far the internal road runs for a number of open lots: past the last of them, or all the way round a loop. */
export function spineEnd(slot, template, open) {
  const road = slotFrame(slot, template).road, lots = slotLots(slot, template);
  if (road.joins) return road.len;
  return Math.min(road.len, Math.max(0, ...lots.slice(0, open).map(l => l.s)) + template.lotPitch / 2 + 5);
}
