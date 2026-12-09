/**
 * check-world-layout.mjs
 * Checks the world layout in physical-topology.json without a browser:
 *   node check-world-layout.mjs [git ref to compare ids against, default origin/main]
 * 1. Identity: buildings, district slots and lots keep their ids, labels, clients and lot counts.
 * 2. Projects: every project of the live data lands on the same lot id as before.
 * 3. Land: every lot stands on its level pad, above water, clear of other districts and of the roads;
 *    along a district's own road, curved or straight, lot 1 is nearest the gate and no lot touches another or the road.
 * 4. Roads: each district with a client is reached by road; roads stay dry except on a bridge.
 */
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {register} from 'node:module';
import {pathToFileURL} from 'node:url';

const three = pathToFileURL('./vendor/three.module.js').href;
register('data:text/javascript,' + encodeURIComponent(`export function resolve(s, c, next) { return s === 'three' ? {url: ${JSON.stringify(three)}, shortCircuit: true} : next(s, c); }`));
const T = await import('three'), {createTerrain} = await import('./terrain.js');
const {districtPlan, slotFrame, slotLots, spineEnd} = await import('./district-layout.js');
const {createWorldBackdrop, createWorldLandform, SEA_LEVEL} = await import('./world-landscape.js'), {DataConnector} = await import('./data-connector.js');
const {createRoads} = await import('./roads.js');
const {createHQGardens} = await import('./hq-gardens.js');
const {buildCourtFurniture} = await import('./court-furniture.js');
const {migrateHQForecourt} = await import('./hq-forecourt-state.js');
const {createPedestrianRouter} = await import('./pedestrian-router.js');
const {createPlayerGroundHeight} = await import('./player-controller.js');
const {analyseRoadNetwork} = await import('./road-markings.js');
const {districtRoadCurve, junctionReturns, RING_SURFACE_HALF_WIDTH} = await import('./road-surfaces.js');
const {DISTRICT_PAVING, approachGeometry} = await import('./district-approach.js');
const {accessRoadAlignment, isAccessRoadBridgeNode, isAccessRoadBridgeSegment, shiftAccessRoadBridgeIndices, straightenRoadApproaches} = await import('./access-roads.js');
const {createCampusCirculation, createCirculation, sampleCirculationCurve} = await import('./circulation.js');
const {roadCorridor, placementRectangle} = await import('./building-road-placement.js');
const {APPROVED_FLOORS, approvedFloorsFor} = await import('./approved-floor-plans.js');
const {FLOOR_PLANS, approveSection, floorHoles, holedFloor} = await import('./floor-plans.js');
const {floorFromRings, insideFloor} = await import('./floor-geometry.js');
const {buildInterior} = await import('./interior-builder.js');
const {CutawayAnimator, cutawayFloorY} = await import('./cutaway-animator.js');
const {addWindowDaylight, windowSpansAtFloor} = await import('./interior-lighting.js');
const {createArchitecture} = await import('./architecture.js');
const {createClientDistricts, restoreAccessRoadNodes} = await import('./client-districts.js');
const {buildShell, sectionOf, planOf} = await import('./building-section.js');

const json = file => JSON.parse(readFileSync(file, 'utf8'));
const base = process.argv[2] || 'origin/main';
const L = json('./physical-topology.json'), L0 = JSON.parse(execFileSync('git', ['show', base + ':physical-topology.json'], {encoding: 'utf8', maxBuffer: 1 << 26}));
const live = json('./live_campus_data.json'), plan = districtPlan(L), plan0 = districtPlan(L0), tpl = plan.template;
const fails = [], notes = [];
const check = (ok, text) => { if (!ok) fails.push(text); };

// ---- 1. identity ----
const movedToFilmStudio = new Set(['bld:project:proj_25', 'bld:project:proj_05']);
const ident = b => [b.id, b.legacyId ?? null, b.projectId ?? null, b.kind ?? null].join('|');
check(JSON.stringify((L.buildings || []).map(ident)) === JSON.stringify((L0.buildings || []).filter(b => !movedToFilmStudio.has(b.id)).map(ident)),
  'buildings: id / legacyId / projectId changed unexpectedly');
const landscapeOverrides = {'district:E1': 'grassland', 'district:N2': 'tropical-beach'};
const slotIdent = (s, useOverrides) => [s.id, s.label, s.lots, s.depth, s.openLots ?? null, (useOverrides && landscapeOverrides[s.id]) || s.landscape || null, s.clientId ?? null].join('|');
check(JSON.stringify(plan.slots.map(s => slotIdent(s, false))) === JSON.stringify(plan0.slots.map(s => slotIdent(s, true))), 'district slots: id / label / lots / depth / landscape / client changed');
check(plan.slots.find(s => s.id === 'district:E1')?.landscape === 'grassland', 'Inverse (district:E1) must use grassland landscape');
check(plan.slots.find(s => s.id === 'district:N2')?.landscape === 'tropical-beach', 'Clevergroup (district:N2) must use tropical-beach landscape');
const lotIds = p => p.slots.flatMap(s => slotLots(s, p.template).map(l => l.id));
check(JSON.stringify(lotIds(plan)) === JSON.stringify(lotIds(plan0)), 'lot ids changed');
for (const key of ['width', 'firstLotAt', 'lotPitch', 'lotSize', 'lotSetback', 'openLots']) check(JSON.stringify(tpl[key]) === JSON.stringify(plan0.template[key]), 'district template changed: ' + key);
notes.push(`identity: ${(L.buildings || []).length} campus buildings (proj_25 & proj_05 moved to Film studio), ${plan.slots.length} slots, ${lotIds(plan).length} lots compared with ${base}`);

// ---- 2. projects keep their lots (the allocation rule of client-districts.js) ----
const projectNumber = id => Number(String(id).match(/(\d+)\s*$/)?.[1]);
const data = new DataConnector();
data.cache = live;
{
  const hq = L.buildings.find(b => b.id === 'bld:facility:hq');
  const overview = data.getBuildingView(hq);
  const project = data.getProject('proj_14');
  const focused = data.getBuildingView(hq, {focusedProjectId: project.id});
  check(!overview.focusedProject && !overview.projects.some(p => p.id === project.id) &&
    focused.focusedProject?.id === project.id && focused.focusedProject.progress === data.getProjectProgress(project),
    'HQ project document: proj_14 must be available on focus without being listed by default');
  check(JSON.stringify(focused.projects) === JSON.stringify(overview.projects) && focused.runningKpi === overview.runningKpi &&
    !data.getBuildingView(hq, {focusedProjectId: overview.projects[0].id}).focusedProject &&
    !data.getBuildingView(hq, {focusedProjectId: 'unknown'}).focusedProject,
    'HQ project document: focus must preserve running statistics and never add duplicate or missing projects');
}
function allocate(p, topology) {
  const fixed = new Set((topology.buildings || []).filter(x => x.kind === 'project').map(x => projectNumber(x.projectId ?? x.id)));
  const out = {}, used = {}, clients = data.getClients();
  for (const slot of p.slots) {
    const client = slot.clientId && clients.find(c => c.id === slot.clientId);
    if (!client) continue;
    const projects = data.getClientProjects(client.id).filter(x => !fixed.has(projectNumber(x.id)));
    const lots = slotLots(slot, p.template), taken = new Map();
    for (const x of projects) { const n = Number(x.lot); if (n >= 1 && n <= slot.lots && !taken.has(n)) taken.set(n, x); }
    for (const x of projects) { if ([...taken.values()].includes(x)) continue; const lot = lots.find(l => !taken.has(l.n)); if (lot) taken.set(lot.n, x); else fails.push(`no lot left in ${slot.label} for project ${x.id}`); }
    for (const [n, x] of taken) out[x.id] = lots[n - 1].id;
    used[slot.id] = Math.max(0, ...taken.keys());
  }
  return {out, used};
}
const now = allocate(plan, L), before = allocate(plan0, L0);
const movedProjects = new Set(['proj_16', 'proj_25', 'proj_5', 'proj_17', 'proj_18', 'proj_19']);
check(Object.entries(before.out).every(([pid, lotId]) => movedProjects.has(pid) || now.out[pid] === lotId), 'an existing district project moved to another lot id');
check(now.out.proj_16 === 'lot:N1:12' && now.out.proj_25 === 'lot:N1:13' && now.out.proj_5 === 'lot:N1:14',
  'Film studio (district:N1) must hold proj_16 (lot:N1:12), proj_25 AN PHIM Trailer (lot:N1:13), and proj_5 Phim lịch sử (lot:N1:14)');
check(now.out.proj_17 === 'lot:W3:12' && now.out.proj_18 === 'lot:W3:13' && now.out.proj_19 === 'lot:W3:14',
  'K87K (district:W3) must hold proj_17 (lot:W3:12), proj_18 (lot:W3:13), and proj_19 (lot:W3:14) at the summit');
check(Object.keys(now.out).length > 0, 'no project of the live data reached a district lot');
notes.push(`projects: ${Object.keys(now.out).length} district projects (including AN PHIM Trailer & Phim lịch sử in Film studio N1)`);

// ---- 3 + 4. land and roads, on the ground the app builds ----
const terrain = createTerrain(new T.Scene(), json('./campus-palette.json'), L);
// Sample the Canyon bank's paint independently of the slope and surf effects.
{
  const base = terrain.materials[0].color;
  for (const x of [132, 140, 148]) {
    let previous;
    for (let i = 0; i <= 160; i++) {
      const color = [1, 1, 1];
      terrain.world.paint([x, 2.5, -104 + i / 10], color, [0, 1, 0], base);
      if (previous) check(color.every((value, k) => Math.abs(value - previous[k]) < 0.25),
        `F35Story bank paint jumps across the Canyon edge (x=${x}, sample ${i})`);
      previous = color;
    }
  }
}
// Sub-grid transects through the three reported K87K hairpin bisectors:
// nearest-chord grading formerly dropped up to 8.7 m within 25 cm here.
for(const [a,b,z] of [[-180,-178,-99.875],[-142.5,-140.5,-161.93],[-107,-105,-110.219]]) {
  let previous=terrain.designHeight(a,z);
  for(let x=a+.05;x<=b+.001;x+=.05) {
    const h=terrain.designHeight(x,z);
    check(Math.abs(h-previous)<.15,'K87K off-road grades must cross hairpin bisectors continuously');
    previous=h;
  }
}
check(terrain.grid.land === 14 && terrain.grid.kept(5, 0, 0) && !terrain.grid.kept(5, 0, terrain.riverZ(0)), 'shoreline: retain inland Studio brushwork, replace the re-painted river bed');
notes.push('shoreline: Studio land mask preserves inland edits and replaces the re-painted river bed');
check(terrain.grid.kept(5, 0, terrain.riverZ(0), 'height'), 'shoreline: the revision-5 river sculpt must survive the colour-only revision');
notes.push('shoreline: revision-5 river sculpt kept independently of paint');
// Authored coastal ridges can extend beyond the paintable district biome.
// Their exposed faces must blend from the grass base, not from unpainted black.
for(const [x,z] of [[245.5,108.94],[245.69,105.87]]) {
  const {x0,z0,stepX,stepZ,nx}=terrain.grid;
  const i=Math.round((x-x0)/stepX)+Math.round((z-z0)/stepZ)*(nx+1);
  check(Math.min(...terrain.designColorArray.slice(i*3,i*3+3))>.35,
    'VistaX coastal geology must not create near-black ground outside biome cover');
}
check(!terrain.grid.kept(9,245.5,108.94) && terrain.grid.kept(9,245.5,108.94,'height') && terrain.grid.kept(9,0,0),
  'Studio revision 9: replace obsolete coastal RGB, preserve height edits and unchanged paint');
// Independently sampled from main/revision 7: left differs by <1e-5 m,
// its immediate neighbour by 7.76 m. A 2x2 keep/discard mask loses the left.
const oldEdge = terrain.grid.x0 + 597 * terrain.grid.stepX, edgeZ = terrain.grid.z0 + 101 * terrain.grid.stepZ;
check(terrain.grid.kept(7, oldEdge, edgeZ, 'height') &&
  !terrain.grid.kept(7, oldEdge + terrain.grid.stepX, edgeZ, 'height'),
  'Studio migration: preserve an unchanged vertex even beside a changed ground vertex');
const coast = createWorldBackdrop({scene: new T.Scene(), terrain}).getObjectByName('world-land');
// Compare the rendered meshes, not two evaluations of the same height function.
// Extra coarse-grid vertices may split a Studio edge, but must lie on that
// same straight segment and form a continuous chain of rendered triangles.
{
  const p=coast.geometry.attributes.position,b=terrain.basePosArray,nx=terrain.grid.nx,nz=terrain.grid.nz,row=nx+1;
  const bounds=[b[0],b[2],b[nx*3],b[nz*row*3+2]],vertices=new Map(),onEdge=new Set(),edges=new Set();
  for(let i=0;i<p.count;i++)if(p.getX(i)===bounds[0]||p.getX(i)===bounds[2]||p.getZ(i)===bounds[1]||p.getZ(i)===bounds[3]) {
    vertices.set(p.getX(i)+','+p.getZ(i),i);onEdge.add(i);
  }
  const index=coast.geometry.index.array,key=(a,b)=>a<b?a+':'+b:b+':'+a;
  for(let i=0;i<index.length;i+=3)for(let k=0;k<3;k++) {
    const a=index[i+k],b=index[i+(k+1)%3];if(onEdge.has(a)&&onEdge.has(b))edges.add(key(a,b));
  }
  const borders=[Array.from({length:row},(_,i)=>i),Array.from({length:row},(_,i)=>nz*row+i),Array.from({length:nz+1},(_,i)=>i*row),Array.from({length:nz+1},(_,i)=>i*row+nx)];
  for(const border of borders) {
    for(const v of border) {
      const id=vertices.get(b[v*3]+','+b[v*3+2]);
      check(id!==undefined&&Math.abs(p.getY(id)-b[v*3+1])<1e-4,`terrain seam: missing or mismatched Studio border vertex ${v}`);
    }
    const start=border[0],end=border.at(-1),horizontal=b[start*3+2]===b[end*3+2],axis=horizontal?0:2,fixed=horizontal?2:0;
    const coordinate=id=>p.array[id*3+axis];
    const chain=[...vertices.values()].filter(id=>p.array[id*3+fixed]===b[start*3+fixed]&&coordinate(id)>=b[start*3+axis]&&coordinate(id)<=b[end*3+axis]).sort((a,b)=>coordinate(a)-coordinate(b));
    let at=0;
    chain.forEach((id,i)=>{
      const x=coordinate(id);
      while(at<border.length-2&&b[border[at+1]*3+axis]<x)at++;
      const a=border[at],c=border[at+1],t=(x-b[a*3+axis])/(b[c*3+axis]-b[a*3+axis]);
      check(Math.abs(p.getY(id)-b[a*3+1]-(b[c*3+1]-b[a*3+1])*t)<1e-4,'terrain seam: extra backdrop vertex leaves the Studio edge');
      if(i)check(edges.has(key(chain[i-1],id)),'terrain seam: unstitched border segment');
    });
  }
  // The relocated studio is now outside the fixed Studio mesh as well as
  // Winterland; allow its occupied terraces, not blanket far-world refinement.
  check(index.length/3<290000,`backdrop: local hills must not refine the entire far world (${index.length/3} triangles)`);
  notes.push(`rendered terrain: every Studio border edge stitched; ${index.length/3} backdrop triangles`);
}
for (let z = -40; z <= 26; z += 0.5) {
  const ray = new T.Raycaster(new T.Vector3(340, SEA_LEVEL, z), new T.Vector3(-1, 0, 0), 0, 53);
  const hits = [];
  // The backdrop disables picking; inspect the actual rendered triangles at sea level.
  T.Mesh.prototype.raycast.call(coast, ray, hits);
  const banks = [...new Set(hits.map(h => Math.round(h.point.x * 1e5)))];
  check(banks.length === 1, `VistaX: expected one east shoreline at z=${z}, got ${banks.length}`);
}
notes.push('shoreline: VistaX east coast crosses the waterline once per transect');
const wet = (x, z) => terrain.height(x, z) < SEA_LEVEL + 0.25;
const segGap = (x, z, a, b) => { const dx = b[0] - a[0], dz = b[1] - a[1], t = Math.min(1, Math.max(0, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1))); return Math.hypot(x - a[0] - t * dx, z - a[1] - t * dz); };
const roads = plan.accessRoads || [], roadGap = (x, z) => Math.min(...roads.map(r => Math.min(...accessRoadAlignment(r).segments.map(({a,b}) => segGap(x, z, a, b))) - r.width / 2));
// Scenic bends may move between anchors, but gates and branch junctions must
// remain connected at their authored positions, not merely overlap nearby.
const relocatedStarts = new Map([
  ['road:district-branch-northwest', [-40, -96, 4.2]],
  ['road:district-studio-ascent', [-24, -56, 2.7]],
  ['road:district-film-hill', [-73, 78, 1.7]],
  ['road:district-branch-southwest', [-73, 78, 1.7]],
  ['road:district-river-south', [-52, 14]]
]);
const retiredRoads = new Set(['road:district-reserve-south']);
const relocatedEnds = new Map([
  ['road:district-river-south', [-153, 152.4, 1.2]],
  ['road:district-film-hill', [-30, 84, 1.7]]
]);
const fixedAnchors = (plan0.accessRoads || []).filter(r => !retiredRoads.has(r.id)).flatMap(r => [
  relocatedStarts.get(r.id) || r.points[0],
  relocatedEnds.get(r.id) || r.points.at(-1)
]);
for (const old of plan0.accessRoads || []) {
  if (retiredRoads.has(old.id)) continue;
  const road = roads.find(r => r.id === old.id);
  const expected = [relocatedStarts.get(old.id) || old.points[0], relocatedEnds.get(old.id) || old.points.at(-1)];
  for (const p of expected.filter(p => fixedAnchors.some(a => a[0] === p[0] && a[1] === p[1])))
    check(road?.points.some(q => q[0] === p[0] && q[1] === p[1] && q[2] === (p[0] === 130 && p[1] === 15 ? 3.8 : p[2])), `${old.id}: authored gate / junction anchor moved`);
}
// K87K branches directly from the Film Studio ascent trunk instead of exiting the campus ring separately.
{
  const k87k = roads.find(r => r.id === 'road:district-branch-northwest');
  const studio = roads.find(r => r.id === 'road:district-studio-ascent');
  check(k87k && studio && studio.points.some(q => q[0] === k87k.points[0][0] && q[1] === k87k.points[0][1] && q[2] === k87k.points[0][2]),
    'road:district-branch-northwest must branch from a shared junction on road:district-studio-ascent');
}
{
  const road = structuredClone(roads.find(r => r.id === 'road:district-studio-ascent'));
  const original = accessRoadAlignment(road);
  check(accessRoadAlignment(road) === original, 'Access road: unchanged points should reuse the cached alignment');
  road.points[4][0] += 6;
  const moved = accessRoadAlignment(road);
  const hasNode = (alignment, [x,z,y]) => alignment.points.some(p => p[0] === x && p[1] === z && p[2] === y);
  check(moved !== original && hasNode(moved, road.points[4]), 'Access road: moving an authored node must rebuild the curve and grade');
  road.points = road.points.map(p => [...p]);
  road.points[4][2] += 1;
  check(hasNode(accessRoadAlignment(road), road.points[4]), 'Access road: restored coordinates must replace the cached grade');
}
{
  const edited = structuredClone(L);
  const road = districtPlan(edited).accessRoads.find(r => r.id === 'road:district-studio-ascent');
  const [x, z] = road.points[3];
  road.points[4] = [x, z, road.points[4][2]];
  check(accessRoadAlignment(road).points.every(p => Number.isFinite(p[2])) &&
    Number.isFinite(createWorldLandform(edited).shape(x, z, 0)),
    'Access road: overlapping elevated nodes must not poison the road grade or terrain heights');
}
{
  const id = 'road:district-bridge-east';
  const original = roads.find(r => r.id === id);
  const points = structuredClone(original.points), index = 2;
  points.splice(index, 0, [75, 15, 2.9]);
  const bridges = shiftAccessRoadBridgeIndices(original.bridges, index, true);
  check(bridges[0][0] === 4 && bridges[0][1] === 5 &&
    JSON.stringify(shiftAccessRoadBridgeIndices(bridges, index, false)) === JSON.stringify(original.bridges),
    'Access road: inserting before the east bridge must shift and undo must restore its abutment indices');
  const shifted = {bridges};
  check(!isAccessRoadBridgeNode(shifted, 3) && isAccessRoadBridgeNode(shifted, 4) && isAccessRoadBridgeNode(shifted, 5) &&
    !isAccessRoadBridgeSegment(shifted, 3) && isAccessRoadBridgeSegment(shifted, 4) && !isAccessRoadBridgeSegment(shifted, 5),
    'Access road: bridge edit locks must cover both abutments and the deck between them, but not the approach');
  for (const saved of [{points, bridges}, points]) {
    const edited = structuredClone(L);
    const baseline = restoreAccessRoadNodes(edited, {getItem: () => JSON.stringify({[id]: saved})});
    const restored = districtPlan(edited).accessRoads.find(r => r.id === id);
    const land = createWorldLandform(edited);
    check(restored.points.length === points.length && restored.bridges[0][0] === 4 &&
      baseline.get(id).bridges[0][0] === 3 && land.deck(105, 15) === 3.8 && land.shape(105, 15, 0) < 0,
      'Access road: reloading a node before the east bridge must retain the deck and leave the river bed below water');
  }
}
{
  const original = roads.find(r => r.id === 'road:district-river-south');
  const road = structuredClone(original);
  straightenRoadApproaches(road);
  const riverSide = ([x, z]) => Math.sign(z - terrain.riverZ(x));
  const crossings = accessRoadAlignment(road).segments.filter(({a, b}) => riverSide(a) !== riverSide(b));
  check(crossings.length === 1 && crossings[0].bridge &&
    original.bridges.flat().every(i => road.points[i].every((v, axis) => v === original.points[i][axis])) &&
    road.points[8][0] !== original.points[8][0],
    'Access road: straightening the South River approaches must leave the only crossing on the authored deck');
}
// S1 and Clevergroup form a 4-way crossroad on the southwest/south-bridge trunk at (-73, 78).
{
  const trunk = roads.find(r => r.id === 'road:district-river-south');
  const clever = roads.find(r => r.id === 'road:district-branch-southwest');
  const s1Road = roads.find(r => r.id === 'road:district-film-hill');
  check(trunk && clever && s1Road &&
    trunk.points.some(q => q[0] === -73 && q[1] === 78) &&
    clever.points[0][0] === -73 && clever.points[0][1] === 78 &&
    s1Road.points[0][0] === -73 && s1Road.points[0][1] === 78,
    'S1 and Clevergroup must meet the south trunk at a 4-way crossroad (-73, 78)');
}
const ring = L.roadPlan?.ringCorners, ringBox = ring && [Math.min(...ring.map(p => p[0])), Math.min(...ring.map(p => p[1])), Math.max(...ring.map(p => p[0])), Math.max(...ring.map(p => p[1]))];
const frames = plan.slots.map(s => ({slot: s, frame: slotFrame(s, tpl)}));
// On a district's land, `inset` metres or more from its edge (the land is the strip along its road).
const inSlot = ({frame}, x, z, inset = 0) => [[0, 0], [inset, 0], [-inset, 0], [0, inset], [0, -inset]].every(([dx, dz]) => frame.gap(x + dx, z + dz) === 0);
let lotCount = 0, worstStep = 0, nearestRoad = Infinity;
for (const f of frames) {
  const {slot, frame} = f, [lotW, lotD] = tpl.lotSize;
  // The land of a district: no other district on it, and clear of the campus ring road.
  for (let x = frame.center[0] - frame.halfExtent[0]; x <= frame.center[0] + frame.halfExtent[0]; x += 2) for (let z = frame.center[1] - frame.halfExtent[1]; z <= frame.center[1] + frame.halfExtent[1]; z += 2) {
    if (frame.gap(x, z) > 0) continue;
    for (const g of frames) if (g !== f && slot.id < g.slot.id) check(!inSlot(g, x, z, 1), `${slot.label} overlaps ${g.slot.label} at (${x.toFixed(0)}, ${z.toFixed(0)})`);
    if (ringBox) check(x < ringBox[0] || x > ringBox[2] || z < ringBox[1] || z > ringBox[3], `${slot.label} overlaps the campus ring road at (${x.toFixed(0)}, ${z.toFixed(0)})`);
  }
  const lots = slotLots(slot, tpl), road = frame.road, clear = tpl.roadWidth / 2 + tpl.sidewalkWidth;
  const rows = [...new Set(lots.map(l => l.s))];
  if(slot.road?.tierRise) {
    const levels=rows.map(s=>frame.y+road.elevation(s));
    check(levels.length>=6&&levels.at(-1)-levels[0]>20,`${slot.label}: inhabited terraces must visibly climb through at least six levels`);
    check(road.elevation(0)===0&&road.elevation(8)===0,`${slot.label}: the gate landing must retain its old elevation`);
    for(let s=.25;s<road.len;s+=.25) {
      const dy=road.elevation(s)-road.elevation(s-.25);
      check(Number.isFinite(dy)&&dy>=-1e-6&&dy<.12,`${slot.label}: internal road grade jumps or descends at ${s}`);
    }
    check(frame.homes().length>=3,`${slot.label}: the upper levels need a visible hillside neighborhood`);
    for(const home of frame.homes()) {
      const y=frame.y+road.elevation(home.s);
      for(const [u,v] of [[home.u,home.v],...home.c]) {
        const [x,z]=frame.toWorld(u,v);
        check(Math.abs(terrain.height(x,z)-y)<.35,`${slot.label}: hillside home has a buried or floating foundation`);
        check(road.gapTo(u,v)>5,`${slot.label}: hillside home obstructs the street or sidewalk`);
      }
    }
  }
  if (slot.road?.rowGaps) {
    check(rows.length === slot.road.rowGaps.length + 1, `${slot.label}: authored lot rows lost`);
    check(slot.road.rowGaps.every((gap, i) => rows[i + 1] - rows[i] >= gap - 1e-6), `${slot.label}: an open space between lot groups was lost`);
  }
  // Lot 1 is nearest the gate and the numbers run on along the road; no lot touches another or the district's own road.
  check(lots.every((l, i) => !i || l.s >= lots[i - 1].s), `${slot.label}: lot numbers do not run along the road from the gate`);
  check(lots[0].s <= tpl.firstLotAt + tpl.lotPitch / 2 + 1e-6, `${slot.label}: lot 1 is not the first lot from the gate`);
  const sat = (p, q) => [p, q].some(r => r.some((c, i) => { const d = r[(i + 1) % 4], nu = d[1] - c[1], nv = c[0] - d[0], l = Math.hypot(nu, nv); return (r === p ? q : p).every(e => ((e[0] - c[0]) * nu + (e[1] - c[1]) * nv) / l >= 1); }));
  for (const lot of lots) {
    lotCount++;
    for (const other of lots) if (other.n > lot.n) check(sat(lot.c, other.c), `${lot.id} is less than 1 m from ${other.id}`);
    for (let i = 0; i < 4; i++) for (const t of [0, 0.5]) {
      const a = lot.c[i], b = lot.c[(i + 1) % 4], u = a[0] + (b[0] - a[0]) * t, v = a[1] + (b[1] - a[1]) * t;
      check(road.gapTo(u, v) >= clear, `${lot.id} is ${road.gapTo(u, v).toFixed(1)} m from the centre of its own road`);
      check(road.land(u, v) === 0, `${lot.id} is off the land of ${slot.label}`);
    }
    for (const du of [-0.5, 0, 0.5]) for (const dv of [-0.5, 0, 0.5]) {
      const [x, z] = frame.toWorld(lot.u + du * lotW * lot.tu - dv * lotD * lot.tv, lot.v + du * lotW * lot.tv + dv * lotD * lot.tu), y = terrain.height(x, z);
      const padY=frame.y+road.elevation(lot.s);
      worstStep = Math.max(worstStep, Math.abs(y - padY));
      check(Math.abs(y - padY) < 0.35, `${lot.id} is not level: ground ${y.toFixed(2)} m, pad ${padY} m at (${x.toFixed(0)}, ${z.toFixed(0)})`);
      check(!wet(x, z), `${lot.id} is in water at (${x.toFixed(0)}, ${z.toFixed(0)})`);
      const gap = roadGap(x, z);
      nearestRoad = Math.min(nearestRoad, gap);
      check(gap > 1, `${lot.id} is ${gap.toFixed(1)} m from an access road at (${x.toFixed(0)}, ${z.toFixed(0)})`);
      for (const r of plan.roundabouts || []) check(Math.hypot(x - r.center[0], z - r.center[1]) > r.radius + 1, `${lot.id} is on ${r.id}`);
    }
  }
  // The district's own road, gate to turnaround, stays on dry level ground too.
  const end = spineEnd(slot, tpl, slot.lots) + (road.joins ? 0 : tpl.turnaroundRadius);
  check(end <= road.len + tpl.turnaroundRadius + 1e-6 && lots[lots.length - 1].s + lotW / 2 <= road.len + 1e-6, `${slot.label}: the road is too short for its ${slot.lots} lots`);
  // The gate stands square across the road: the road leaves it straight.
  check([0, 1, 2].every(s => { const [, v, , tv] = road.at(s); return Math.abs(v) < 1e-3 && Math.abs(tv) < 1e-3; }), `${slot.label}: the road is not straight through its gate`);
  // A loop comes back onto its own centreline, past the gate plaza, so the two roadways meet over their full width.
  if (road.joins) {
    const [eu, ev] = road.at(road.len);
    let gap = Infinity, at = 0;
    for (let s = 0; s < road.len / 2; s += 0.25) { const [u, v] = road.at(s), d = Math.hypot(u - eu, v - ev); if (d < gap) [gap, at] = [d, s]; }
    check(gap < 0.5, `${slot.label}: the loop ends ${gap.toFixed(1)} m off the road it joins`);
    check(at >= tpl.gatePlaza[1], `${slot.label}: the loop joins its road on the gate plaza`);
  }
  for (let s = 0; s <= end; s += 2) for (const o of [-tpl.roadWidth / 2, 0, tpl.roadWidth / 2]) {
    const [x, z] = frame.toWorld(...road.map(s, o)), y = terrain.height(x, z);
    check(!wet(x, z), `${slot.label} internal road is in water at (${x.toFixed(0)}, ${z.toFixed(0)})`);
    check(Math.abs(y - frame.height(x,z)) < 0.35, `${slot.label} internal road leaves its authored grade at (${x.toFixed(0)}, ${z.toFixed(0)}): ground ${y.toFixed(2)} m`);
  }
  if (slot.clientId) check(!!slot.ringXZ || roads.some(r => { const e = r.points[r.points.length - 1]; return e[0] === slot.gateXZ[0] && e[1] === slot.gateXZ[1]; }), `${slot.label} (${slot.clientId}) has no road to its gate`);
}
notes.push(`land: ${lotCount} lots on their pads (largest step ${worstStep.toFixed(2)} m), dry, nearest access road ${nearestRoad.toFixed(1)} m from a lot`);

// Landmarks: every district in use has one, each stands on dry land clear of every lot and road, and the boats lie on the sea.
const REACH = {'alpine-lodge': 9, 'hill-sign': 1.5, lookout: 6, 'lagoon-club': 10, beach: 12, 'flower-hill': 14.5, 'rock-arch': 8};
const lotGap = (x, z) => {
  let best = Infinity;
  for (const {slot, frame} of frames) {
    const [u, v] = frame.toLocal(x, z);
    for (const lot of slotLots(slot, tpl)) for (let i = 0; i < 4; i++) {
      const a = lot.c[i], b = lot.c[(i + 1) % 4], du = b[0] - a[0], dv = b[1] - a[1], t = Math.min(1, Math.max(0, ((u - a[0]) * du + (v - a[1]) * dv) / (du * du + dv * dv)));
      best = Math.min(best, Math.hypot(u - a[0] - t * du, v - a[1] - t * dv));
    }
  }
  return best;
};
let markCount = 0, nearestLot = Infinity;
for (const {slot, frame} of frames) {
  const marks = slot.landmarks || [];
  if (slot.clientId) check(marks.length > 0, `${slot.label} (${slot.clientId}) has no landmark`);
  for (const mark of marks) {
    markCount++;
    if (mark.kind === 'park') { check(frame.road.joins, `${slot.label}: a park needs a road that comes back on itself`); continue; }
    check(mark.kind in REACH, `${slot.label}: unknown landmark kind ${mark.kind}`);
    const reach = REACH[mark.kind] || 0, spots = [...(mark.at ? [mark.at] : []), ...(mark.path || [])];
    check(spots.length > 0, `${slot.label}: landmark ${mark.kind} has no place`);
    if (mark.kind === 'alpine-lodge') {
      const [x, z] = mark.at;
      for (const dx of [-8.8, 0, 8.8]) for (const dz of [-4.6, 0, 4.6]) {
        check(Math.abs(terrain.height(x + dx, z + dz) - mark.benchY) < 0.15, `${slot.label}: lodge footing has no level shelf at (${x + dx}, ${z + dz})`);
        check(!terrain.grid.kept(4, x + dx, z + dz), `${slot.label}: old Studio edits can alter the new lodge footing`);
        check(!terrain.grid.kept(4, x + dx, z + dz, 'height'), `${slot.label}: old Studio heights can alter the new lodge footing`);
        // Orthographic sightline from the lodge footing towards the K87K district camera (main.js).
        let inView = true;
        for (let t = 1 / 160; t <= 1; t += 1 / 160) {
          if (terrain.height(x + dx + 25 * t, z + dz + 80 * t) >= mark.benchY + 0.6 + 169 * t) inView = false;
        }
        check(inView, `${slot.label}: foreground terrain hides the lodge footing at (${x + dx}, ${z + dz})`);
      }
      check(Math.abs(mark.benchY - frame.y) <= 2, `${slot.label}: lodge is not on the lower valley shelf`);
    }
    if(mark.kind==='beach') {
      // A dry centre can hide submerged furniture on a rotated beach. Sample
      // the model's actual seating / hut locations through Three's Y rotation.
      const turn=new T.Matrix4().makeRotationY(T.MathUtils.degToRad(mark.turn||0));
      const dry=(u,v,what)=>{
        const p=new T.Vector3(u,0,v).applyMatrix4(turn),x=mark.at[0]+p.x,z=mark.at[1]+p.z;
        check(terrain.height(x,z)>SEA_LEVEL+.1,`${slot.label}: beach ${what} at (${x.toFixed(2)}, ${z.toFixed(2)}) is submerged`);
      };
      const half=(mark.width||34)/2;
      for(let u=-half+3;u<=half-3;u+=5.5)for(const v of [-4.2,-.4]) {
        if(Math.abs(u-2.5)<2.6&&v<-2)continue;
        dry(u,v,'umbrella');
        dry(u-.95,v+.2,'lounger');dry(u+.95,v+.2,'lounger');
      }
      for(const u of [-14.5,-11.2,-7.9,8.4,11.7,15])dry(u,-9,'changing hut');
    }
    for (const [x, z] of spots) {
      // A footpath to a landmark is 2 m wide and starts at the district's road or on its walking loop, 1.5 m behind the lots.
      const footpath = !!mark.at && !!mark.path?.some(p => p[0] === x && p[1] === z);
      const r = footpath ? 1 : mark.at && x === mark.at[0] && z === mark.at[1] ? reach : 1.5, name = `${slot.label} ${mark.kind} at (${x}, ${z})`;
      check(!wet(x, z), `${name} is in water`);
      const lot = lotGap(x, z), own = frame.road.gapTo(...frame.toLocal(x, z));
      nearestLot = Math.min(nearestLot, lot - r);
      check(lot > r + (footpath ? 0.2 : 1), `${name} is ${lot.toFixed(1)} m from a lot`);
      if (!footpath) check(own > r + tpl.roadWidth / 2 + tpl.sidewalkWidth, `${name} is ${own.toFixed(1)} m from the district's road`);
      check(roadGap(x, z) > r + 4, `${name} is ${roadGap(x, z).toFixed(1)} m from an access road`);
      for (const f of frames) if (f.slot !== slot) check(f.frame.gap(x, z) > r, `${name} stands on ${f.slot.label}`);
      if (ringBox) check(x < ringBox[0] - r || x > ringBox[2] + r || z < ringBox[1] - r || z > ringBox[3] + r, `${name} is on the campus`);
    }
  }
}
for (const [x, z] of plan.boats || []) {
  check(terrain.world.isSea(x, z) && terrain.designHeight(x, z) < SEA_LEVEL - 0.9, `boat at (${x}, ${z}) is not on open water (bed ${terrain.designHeight(x, z).toFixed(1)} m)`);
  check(roadGap(x, z) > 14, `boat at (${x}, ${z}) is ${roadGap(x, z).toFixed(1)} m from a bridge`);
}
notes.push(`landmarks: ${markCount} on ${frames.filter(f => (f.slot.landmarks || []).length).length} districts, dry, nearest ${nearestLot.toFixed(1)} m clear of a lot; ${(plan.boats || []).length} boats on open water`);

let bridgeLength = 0;
for (const road of roads) {
  const spans = new Set((road.bridges || []).map(([a]) => a));
  for (let i = 0; i < road.points.length - 1; i++) {
    const a = road.points[i], b = road.points[i + 1], len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (spans.has(i)) {
      bridgeLength += len;
      let water = 0;
      for (let d = 0; d <= len; d += 1) water += wet(a[0] + (b[0] - a[0]) * d / len, a[1] + (b[1] - a[1]) * d / len) ? 1 : 0;
      check(water > 2, `${road.id}: bridge ${i}-${i + 1} crosses no water`);
      for (const p of [a, b]) check(Math.abs(terrain.height(p[0], p[1]) - p[2]) < 0.6, `${road.id}: bridge end (${p[0]}, ${p[1]}) is ${(p[2] - terrain.height(p[0], p[1])).toFixed(2)} m off the ground`);
      continue;
    }
    for (let d = 0; d <= len; d += 1) {
      const x = a[0] + (b[0] - a[0]) * d / len, z = a[1] + (b[1] - a[1]) * d / len;
      check(!wet(x, z), `${road.id} is in water at (${x.toFixed(0)}, ${z.toFixed(0)})`);
      // A road only enters the district it leads to, at its gate.
      for (const f of frames) if (inSlot(f, x, z, 1)) check(false, `${road.id} runs through ${f.slot.label} at (${x.toFixed(0)}, ${z.toFixed(0)})`);
    }
  }
}
const {paths} = await createRoads(null, null, L, terrain);
const ringPath = paths.find(p => p.id === 'road:campus-ring').curve;
const arrival = paths.find(p => p.id === L.roadPlan.arrival.id);
const curves = ringPath.curves || [];
check(curves.length >= 2 * L.roadPlan.ringCorners.length && curves.every((a, i) => {
  const b = curves[(i + 1) % curves.length];
  return a.getPoint(1).distanceTo(b.getPoint(0)) < 1e-6 &&
    a.getTangent(1).dot(b.getTangent(0)) > 0.99999;
}), 'ring road arcs must meet the straights with no gap or kink');
check(curves.length===8&&curves.filter(c=>c.isLineCurve3).length===4,
  'HQ boulevard must use four broad corners, not decorative short S-bends');
for(const road of [paths.find(p=>p.id==='road:campus-ring'),arrival]) {
  let radius=Infinity;
  for(const curve of road.curve.curves)for(let t=.005;t<.995;t+=.005) {
    const a=curve.getPoint(t-.0001),b=curve.getPoint(t),c=curve.getPoint(t+.0001);
    const v=c.clone().sub(a).multiplyScalar(.5),acc=c.add(a).addScaledVector(b,-2),cross=v.clone().cross(acc).length();
    if(cross>1e-15)radius=Math.min(radius,v.length()**3/cross);
  }
  check(radius>(road===arrival?4.5:10),`${road.id}: tight bends would fold the asphalt or sidewalks (radius ${radius.toFixed(2)} m)`);
}
const net = analyseRoadNetwork([
  {id: 'ring', curve: ringPath, halfW: RING_SURFACE_HALF_WIDTH, closed: true},
  {id: arrival.id, curve: arrival.curve, halfW: 2.02, roundReturns: true},
  ...roads.map(r => ({id: r.id, curve: districtRoadCurve(r.points), halfW: r.width / 2, roundReturns: true}))
]);
const returns = junctionReturns(net, net.roads[0]);
check(returns.filter(c => c.arrival).length === 4 && returns.filter(c => c.median).length === 2,
  'the two HQ arrival junctions must each have two curb returns, one on the median');
check(returns.filter(c => !c.arrival && Math.abs(c.junction.z - 15) < 1 && c.junction.x > 50).length === 2,
  'the east bridge junction must have a curb return on each side');
notes.push(`road surfaces: tangent ring joins and ${returns.length} rounded junction returns`);
const approachCurve = districtRoadCurve([[0, 0], [8, 0], [16, 0]]);
let roadbedY = 4;
const approach = approachGeometry(approachCurve, {width: 6, sidewalk: 2,
  surface: (x, z) => roadbedY + z * 0.2,
  shoulder: d => d >= 3, verge: (d, side) => d >= 8 && side === 1
});
const approachPos = approach.geometry.attributes.position, approachIndices = approach.geometry.index.array;
const materialVertices = i => {
  const g = approach.geometry.groups.find(g => g.materialIndex === i);
  return new Set(approachIndices.slice(g.start, g.start + g.count));
};
const [roadVerts, curbVerts, walkVerts, vergeVerts] = [0, 1, 2, 3].map(materialVertices);
for (const [a, b] of [[roadVerts, curbVerts], [curbVerts, walkVerts], [walkVerts, vergeVerts]]) {
  check([...a].some(v => b.has(v)), 'district approach bands must share their seam vertices');
}
check([...walkVerts].every(v => approachPos.getX(v) >= 2.8), 'district approach sidewalks must stop at junctions');
check([...vergeVerts].every(v => approachPos.getZ(v) >= 5 && approachPos.getX(v) >= 7.8), 'district approach verges must stop at bridges');
const yBefore = approachPos.getY(0);
roadbedY += 0.5;
approach.syncHeight();
check(Math.abs(approachPos.getY(0) - yBefore - 0.5) < 1e-5, 'district approach must follow terrain height edits');
const asphaltOnly = approachGeometry(approachCurve, {width: 6, sidewalk: 2, surface: () => 0, shoulder: () => false});
check(asphaltOnly.geometry.groups.map(g => g.materialIndex).join() === '0', 'district approach must keep only asphalt when both sides are closed');
for (const road of roads) {
  const {curve, segments} = accessRoadAlignment(road);
  check(curve.getPointAt(0).distanceTo(new T.Vector3(road.points[0][0], 0, road.points[0][1])) < 1e-6 &&
    curve.getPointAt(1).distanceTo(new T.Vector3(road.points.at(-1)[0], 0, road.points.at(-1)[1])) < 1e-6, `${road.id}: alignment moved an entrance or gate`);
  for (const {a,b,bridge} of segments) {
    if (bridge) continue;
    for (const p of [a,b]) {
      check(!wet(p[0],p[1]), `${road.id}: curved roadbed is under water`);
      for (const f of frames) check(!inSlot(f,p[0],p[1],1), `${road.id}: curved alignment cuts through ${f.slot.label}`);
    }
  }
  for (const [i,j] of road.bridges || []) {
    const a=road.points[i], b=road.points[j];
    check(segments.filter(s=>s.bridge).every(s=>[s.a,s.b].every(p=>segGap(p[0],p[1],a,b)<1e-6)), `${road.id}: bridge deck must stay straight between its abutments`);
  }
  const {geometry} = approachGeometry(curve, {width: road.width, sidewalk: tpl.sidewalkWidth,
    surface: (x,z) => Math.max(terrain.height(x,z), terrain.world.deck(x,z) ?? -Infinity)});
  const p = geometry.attributes.position, idx = geometry.index.array;
  // Check triangle/abutment intersections: vertices alone can miss a slab
  // protruding through asphalt that straddles the deck-to-ground boundary.
  const asphalt = geometry.groups.find(g => g.materialIndex === 0);
  for (const [from,to] of road.bridges || []) {
    const a = road.points[from], b = road.points[to], len = Math.hypot(b[0]-a[0],b[1]-a[1]);
    const dx = (b[0]-a[0])/len, dz = (b[1]-a[1])/len;
    let clearance = Infinity;
    for (let n = asphalt.start; n < asphalt.start + asphalt.count; n += 3) {
      const triangle = [idx[n],idx[n+1],idx[n+2]].map(i => {
        const x = p.getX(i)-a[0], z = p.getZ(i)-a[1];
        return [x*dx+z*dz, p.getY(i), -x*dz+z*dx];
      });
      for (let i = 0; i < 3; i++) for (const end of [0,len]) {
        const p = triangle[i], q = triangle[(i+1)%3], t = (end-p[0])/(q[0]-p[0]);
        if (!Number.isFinite(t) || t < 0 || t > 1 || Math.abs(p[2]+(q[2]-p[2])*t) > road.width/2+tpl.sidewalkWidth) continue;
        clearance = Math.min(clearance, p[1]+(q[1]-p[1])*t - (a[2]+(b[2]-a[2])*end/len-0.04));
      }
    }
    check(clearance > 0.05, `${road.id}: bridge slab protrudes through asphalt at an abutment (${clearance.toFixed(3)} m)`);
  }
  let folds = 0;
  for (let i = 0; i < idx.length; i += 3) {
    const [a, b, c] = [idx[i], idx[i + 1], idx[i + 2]];
    const area = (p.getZ(b) - p.getZ(a)) * (p.getX(c) - p.getX(a)) - (p.getX(b) - p.getX(a)) * (p.getZ(c) - p.getZ(a));
    if (area < -1e-6) folds++;
  }
  check(folds === 0, `${road.id}: ${folds} folded approach triangles`);
  geometry.dispose();
}
const emptyApproach = approachGeometry(districtRoadCurve([[0, 0], [0, 0]]), {width: 6, sidewalk: 2, surface: () => NaN});
check(emptyApproach.geometry.groups.length === 0, 'a zero-length district approach must not build any surfaces');
notes.push('district approaches: shared seams, junction and bridge clearances, terrain height sync');

const circulation = createCirculation(), testRoad = circulation.zone('road'), testWalk = circulation.zone('walk');
check(circulation.clear(0, 0, 1), 'circulation: empty registry should be clear');
testRoad.path(sampleCirculationCurve(new T.LineCurve3(new T.Vector3(-10, 0, 0), new T.Vector3(10, 0, 0))), 4);
testWalk.box(8, 8, 6, 2, Math.PI / 2);
testWalk.disk(-8, 8, 2);
testWalk.path([], 6);
check(!circulation.clear(-8, 2.4, 0.5) && circulation.clear(-8, 2.6, 0.5), 'circulation: clearance at a sampled road edge');
check(!circulation.clear(8, 10.9) && circulation.clear(10.5, 8), 'circulation: rotated pedestrian link');
check(!circulation.clear(-8, 10.4, 0.5) && circulation.clear(-8, 10.6, 0.5), 'circulation: circular plaza clearance');
circulation.remove('walk');
circulation.remove('missing');
check(circulation.clear(8, 10.9) && circulation.clear(-8, 8) && !circulation.clear(-8, 0), 'circulation: refresh removes only the replaced scope');
notes.push('circulation: route, rotated link and plaza footprints; scoped refresh');
const testPath = (id, type, z, width) => ({
  id, class: type, width, points: [[-1, z], [1, z]],
  curve: new T.LineCurve3(new T.Vector3(-1, 0, z), new T.Vector3(1, 0, z))
});
const studioRoads = {paths: [testPath('road:test', 2, 0, 4), testPath('walk:test', 1, 12, 2)]};
const studioCirculation = createCampusCirculation(studioRoads, {});
studioCirculation.zone('district:test').disk(0, 35, 4);
const initialWalkRevision = studioCirculation.walkRevision();
check(!studioCirculation.clear(0, 12), 'Studio circulation: index the original walkway');
studioRoads.paths[1] = testPath('walk:test', 1, 22, 3);
studioCirculation.syncCampusWalks();
check(studioCirculation.walkRevision() > initialWalkRevision && studioCirculation.clear(0, 12) && !studioCirculation.clear(0, 23.25),
  'Studio circulation: replace the old walkway with the saved position and width');
check(!studioCirculation.clear(0, 0) && !studioCirculation.clear(0, 35), 'Studio circulation: leave vehicle and district footprints intact');
const restoredWalkRevision = studioCirculation.walkRevision();
studioCirculation.syncCampusWalks();
check(studioCirculation.walkRevision() === restoredWalkRevision, 'Studio circulation: unchanged paths must not invalidate overlays');
studioRoads.paths[1].hidden = true;
studioCirculation.syncCampusWalks();
check(studioCirculation.walkRevision() > restoredWalkRevision && studioCirculation.clear(0, 22), 'Studio circulation: hiding the last walkway clears its footprint');
notes.push('circulation: restored and hidden Studio walkways replace footprints and invalidate construction clearance');

await import('./vendor/turf.min.js');
const turf = globalThis.turf;
const studioLane = roadCorridor(turf, [[30, -130], [55, -130]], 2);
const overlapsStudioLane = (x, z, w, d, yaw = 0) =>
  turf.booleanIntersects(studioLane, placementRectangle(turf, x, z, w, d, yaw));
check(overlapsStudioLane(43, -127, 3, 3), 'Studio placement: reject overlap even if the building origin is clear');
check(!overlapsStudioLane(43, -126, 6, 2) && overlapsStudioLane(43, -126, 6, 2, Math.PI / 3),
  'Studio placement: honor the rotated footprint at the edge of a lane');
const studioRing = (await createRoads(null, null, L, terrain)).paths.find(p => p.id === 'road:campus-ring');
const ringCorridor = roadCorridor(turf, sampleCirculationCurve(studioRing.curve), RING_SURFACE_HALF_WIDTH);
const ringCenterline = studioRing.curve.getPointAt(0.35);
check(turf.booleanIntersects(ringCorridor, placementRectangle(turf, ringCenterline.x, ringCenterline.z, 1, 1)),
  'Studio placement: reject a footprint on the campus ring asphalt');
check(!turf.booleanIntersects(ringCorridor, placementRectangle(turf, 0, 0, 1, 1)),
  'Studio placement: the interior of the campus ring is not itself a road');
notes.push('Studio building placement: metric road corridors and rotated footprint intersections');

notes.push(`districts: ${frames.filter(f => f.frame.road.curved).length} of ${frames.length} on a curved road of their own, lot 1 nearest the gate, lots clear of each other and of the road, every road long enough for all its lots`);
notes.push(`roads: ${roads.length} access roads dry and outside the districts, ${roads.reduce((n, r) => n + (r.bridges || []).length, 0)} bridges (${bridgeLength.toFixed(0)} m)`);

const hq = await createHQGardens(new T.Scene(), terrain, {paths}, L, {});
const hqFloors = approvedFloorsFor('bld:facility:hq');
const groundLift = hqFloors[0].lift;
const overlaps = ([ax0,az0,ax1,az1], [bx0,bz0,bx1,bz1]) =>
  ax0 < bx1 && ax1 > bx0 && az0 < bz1 && az1 > bz0;
for (const [i, layout] of hqFloors.entries()) {
  const label = `HQ floor ${i+1}`;
  const lift = layout.lift;
  check(!layout.stair && lift?.core && lift.x === groundLift.x &&
    lift.core.every((coordinate, index) => coordinate === groundLift.core[index]),
    `${label}: lift cores must occupy the same x/z footprint on all floors instead of stairs`);
  if (!lift?.core) continue;
  const [x0,z0,x1,z1] = lift.core, approach = [lift.x-0.84,z1,lift.x+0.84,z1+1.5];
  const fits = ([left,back,right,front]) =>
    [left,right].every(x => [back,front].every(z => insideFloor([x,z],layout.outline)));
  check(fits(lift.core) && fits(approach) &&
    layout.fixtures.every(([, , ...fixture]) => !overlaps(fixture,lift.core) && !overlaps(fixture,approach)),
    `${label}: lift and landing must fit the floor and clear all fixtures`);
  const view = {type:'hq',
    aiAgents: [{id:'fixture-agent',active:true}],
    board: {rows:[{project:{id:'fixture-project'},slots:Array(6).fill(true)},
      {project:{id:'fixture-lookbook-project'},slots:[true]}]},
    allMissions: {open:[{id:'fixture-input',tag:'Cần Input'}]}};
  const interior = buildInterior(view, {layout, nextLayout:hqFloors[i+1], hx:0, hz:0});
  interior.userData.update(0.5);
  interior.updateMatrixWorld(true);
  const elevator = interior.getObjectByName('elevator-door');
  const core = elevator?.getObjectByName('elevator-core');
  const anchoredNorth = [x0,x1].every(x => !insideFloor([x,z0-0.025],layout.outline));
  check(core && anchoredNorth && Math.abs(lift.x) < 1 &&
    new T.Box3().setFromObject(core).getSize(new T.Vector3()).z >= 0.25,
    `${label}: elevator must sit in a wall-flush solid core anchored to the rear-centre perimeter`);
  check(elevator && Math.abs(elevator.position.x-groundLift.x) < 1e-6 && Math.abs(elevator.position.z-groundLift.core[3]) < 1e-6 &&
    elevator.children.some(mesh => mesh.material.emissiveIntensity > 1 && mesh.material.emissive.getHex()),
    `${label}: render a flush elevator door with an illuminated indicator`);
  if (i === 0) {
    const {briefGlass} = layout;
    const entry = {left:-2.70,right:0.785,z:5.39};
    const route = [approach[0],approach[1],approach[2],entry.z-0.02];
    const named = name => interior.children.filter(o => o.name === name);
    const fitsChair = chair => fits([chair.position.x-0.245,chair.position.z-0.245,chair.position.x+0.245,chair.position.z+0.245]);
    check(!interior.getObjectByName('hq-circulation-runner') && fits(route) &&
      layout.fixtures.every(([, , ...fixture]) => fits(fixture) && !overlaps(fixture,route)) &&
      lift.x > entry.left && lift.x < entry.right &&
      insideFloor([entry.left+0.02,entry.z-0.02],layout.outline) &&
      insideFloor([entry.right-0.02,entry.z-0.02],layout.outline) &&
      !insideFloor([lift.x,entry.z+0.05],layout.outline) && insideFloor([entry.right+0.05,entry.z+0.05],layout.outline),
      'HQ ground floor: preserve a clear parquet path from the lift to the entrance with no runner');
    const {x,opening:[start,end]} = briefGlass;
    const door = interior.getObjectByName('brief-sliding-door');
    check(Math.abs(end-start-1.35) < 1e-6 && door &&
      new T.Box3().setFromObject(door).getSize(new T.Vector3()).z >= 1.349 &&
      layout.fixtures.every(([, , ...fixture]) => !overlaps(fixture,[route[2],start,x+0.55,end])),
      'HQ ground floor: keep access to the 1.35 m glass sliding door clear');
    const fascia = interior.getObjectByName('reception-fascia');
    const staff = named('reception-staff-chair'), counter = fascia && new T.Box3().setFromObject(fascia);
    check(counter && counter.max.x < entry.left && staff.length === 2 &&
      staff.every(chair => chair.position.x < fascia.parent.position.x && fitsChair(chair)) &&
      counter.getSize(new T.Vector3()).y >= 0.9 && Math.abs(counter.getSize(new T.Vector3()).z-1.6) < 0.01 &&
      named('guestLockers').length === 1,
      'HQ ground floor: a 1.6 m reception counter outside the entrance width serves two staff beside the guest lockers');
    const plants = layout.fixtures.filter(([kind]) => kind === 'plant');
    check(plants.length >= 5 && plants.every(([, , ...bounds]) => fits(bounds) && !overlaps(bounds,route)),
      'HQ ground floor: add greenery without obstructing the entrance or lift');
    const sofaBack = layout.fixtures.find(([kind]) => kind === 'guestSofa')[3];
    check(briefGlass.z - briefGlass.rear >= 4.6 && sofaBack - briefGlass.z >= 1.2,
      'HQ ground floor: expand the brief room while leaving space by the sofa');
    for (const [kind,count] of [['guestWorkTable',6],['briefTable',10]]) {
      const chairs = interior.children.filter(o => o.name === kind+'-chair');
      check(chairs.length === count && chairs.every(fitsChair), `HQ ground floor: ${kind} must have ${count} seats inside the room`);
    }
    const countFixtures = (name,count) => {
      let shown = 0;
      interior.traverse(o => { if (o.name === name) shown++; });
      return shown === count;
    };
    check([['showcase-poster-frame',3],['awardPlinth',2],['gardenBench',1],['guest-work-power',2],['briefTv',1],
      ['briefMoodboard',1],['briefCabinet',1],['guestRug',1],['guestSofa',1],['guestChairSide',1],['guestChairWest',1],
      ['guestChairFront',1],['coffeeTable',1],['magazineShelf',1],['self-serve-stool',3]]
      .every(([name,count]) => countFixtures(name,count)), 'HQ ground floor: the showcase, work table, brief and waiting rooms have their plan furniture');
    const briefChair = interior.children.filter(o => o.name === 'briefTable-chair').at(7);
    const pick = briefChair && CutawayAnimator.prototype.pick.call({staged:true, currentInterior:interior},
      new T.Raycaster(new T.Vector3(briefChair.position.x,briefChair.position.y+0.46,briefGlass.z+0.4),new T.Vector3(0,0,-1)));
    check(pick?.section === 'room' && pick.id === 'handover',
      'HQ ground floor: picking a chair through the brief-room glass must focus the handover room');
    const cafe = interior.getObjectByName('cafeCounter');
    const top = cafe && new T.Box3().setFromObject(cafe.children[1]).getSize(new T.Vector3());
    check(top && Math.abs(top.x-0.65) < 0.001 && Math.abs(top.z-2.20) < 0.001,
      'HQ ground floor: model the 2.20 m by 0.65 m café counter');
  }
  if (i === 0) continue;
  const named = name => interior.children.filter(o => o.name === name);
  const bounds = object => {
    const {min,max} = new T.Box3().setFromObject(object);
    return [min.x,min.z,max.x,max.z];
  };
  const near = (actual, expected) => Math.abs(actual - expected) < 0.015;
  const pickFromAbove = object => {
    const box = new T.Box3().setFromObject(object), center = box.getCenter(new T.Vector3());
    center.y = box.max.y + 0.01;
    return CutawayAnimator.prototype.pick.call({staged:true,currentInterior:interior},
      new T.Raycaster(center,new T.Vector3(0,-1,0)));
  };
  check(layout.outline.length === 1 && fits(i === 1 ? [-5.30,-4.49,1.40,0.95] : [-4.13,-4.49,1.40,1.09]) &&
    layout.fixtures.every(([, , ...fixture]) => fits(fixture)) &&
    !interior.getObjectByName('hq-circulation-runner'),
    `${label}: all furniture footprints fit in the original floor outline without a painted strip`);
  if (i === 1) {
    const table = interior.getObjectByName('breakdownTable'), modules = table?.children ?? [];
    check(named('breakdownTable').length === 1 && modules.length === 3 && modules.every(m => {
      const [a,b,c,d] = bounds(m);
      return m.name === 'breakdown-module' && near(c-a,1.1) && near(d-b,1.55);
    }), `${label}: one long vertical 3-module Breakdown table sits cleanly on the left`);
    const sides = named('breakdown-side-chair'), ends = named('breakdown-head-chair');
    const matSeats = named('materialTable-seat'), standSeats = named('standupTable-seat');
    check(sides.length === 12 && ends.length === 2 && matSeats.length === 4 && standSeats.length === 4 &&
      sides.filter(chair => chair.position.x < table?.position.x).length === 6 &&
      ends[0]?.position.z < table?.position.z && ends[1]?.position.z > table?.position.z &&
      [...sides,...ends,...matSeats,...standSeats].every(chair => fits(bounds(chair)) && !overlaps(bounds(chair),approach)),
      `${label}: single long left table (6/side + 2 head chairs) and right-hand bar-stool group tables clear of lift`);
    check([['reviewScreen',1],['review-curtain',0],['production-seat',2],
      ['materialTable',1],['standupTable',1],['huddleTable',0],['printCabinet',1],['rollingCabinet',1],['breakdownCafe',1],
      ['guestChairSide',1],['guestChairWest',1],['coffeeTable',1],['breakdownRug',1],['breakdownPlant',2]].every(([name,count]) => named(name).length === count) &&
      [['storyBeats',3],['artDirectionSide',4.5]].every(([name,width]) => {
        const board = named(name)[0];
        return board && near(new T.Box3().setFromObject(board).getSize(new T.Vector3()).z,width)
          && new Set(board.children.slice(1).map(card => card.material.color.getHex())).size >= 5;
      }) && interior.getObjectByName('balcony-sliding-door'), `${label}: long left table, high-stool right group zone, facing armchairs + coffee table, vertical right-wall café counter, and balcony door furnished`);
    check(new Set([...sides,...ends,...matSeats,...standSeats,...named('production-seat')].map(chair => chair.children.at(-1).material.color.getHex())).size === 1,
      `${label}: use one cohesive studio chair upholstery color`);
    const workstation = named('productionDesk')[0], screens = workstation?.children.filter(o => o.name === 'production-screen');
    const agent = interior.children.find(o => o.userData.focus?.id === 'fixture-agent' && o.userData.arms);
    const rollingFile = named('rollingCabinet')[0]?.getObjectByName('project-document');
    const lookbookFile = named('lookbookShelf')[0]?.getObjectByName('project-document');
    check(screens?.length === 2 && screens[0].material.emissiveIntensity > screens[1].material.emissiveIntensity &&
      agent && Math.abs(agent.position.x-named('production-seat')[0].position.x) < 0.001 &&
      agent.userData.arms[0].rotation.x < -0.5 && pickFromAbove(agent)?.id === 'fixture-agent',
      `${label}: the live AI agent works at the production desk and opens its agent panel`);
    const monitorFocus = screens?.[0] && pickFromAbove(screens[0]);
    check(monitorFocus?.section === 'agent' && monitorFocus.id === 'fixture-agent',
      `${label}: the green monitor targets the agent seated at the production desk`);
    check(rollingFile && pickFromAbove(rollingFile)?.id === 'fixture-project' &&
      lookbookFile && pickFromAbove(lookbookFile)?.id === 'fixture-lookbook-project',
      `${label}: documents in both the rolling cabinet and lookbook jump to their project rows`);
  } else {
    const desk = interior.getObjectByName('privateDesk'), chair = interior.getObjectByName('private-desk-chair');
    const bar = interior.getObjectByName('ceoBar'), stools = named('bar-stool');
    check(!insideFloor([-0.3,1.75],layout.outline) && bar && bounds(bar)[1] > 1.55 && stools.length === 3 &&
      [bar,...stools].every(piece => fits(bounds(piece)) && bounds(piece)[0] > -0.09) &&
      stools.every(stool => stool.position.z < bar.position.z),
      `${label}: the café bar and three stools sit inside the stepped-out front-right bay`);
    check(desk && chair && desk.getObjectByName('private-desk-return') && chair.position.z > desk.position.z &&
      Math.cos(chair.rotation.y) > 0.99 && fits(bounds(chair)) &&
      desk.position.x > -2.4 && named('lookbookShelf').length === 0 &&
      Math.hypot(desk.position.x-lift.x,desk.position.z-z1) >= 4.5 &&
      desk.children.some(o => o.isPointLight && o.color.b > o.color.r && o.userData.nightIntensity > 0),
      `${label}: L-shaped private work corner sits away from the lift and retains the desk's blue night accent`);
    const input = desk?.children.find(o => o.userData.focus?.section === 'mission');
    check(input && pickFromAbove(input)?.id === 'fixture-input',
      `${label}: the private desk retains clickable input missions from the old executive desk`);
    const pool = named('billiards')[0], tv = named('gameTv')[0], sofa = named('chillSofa')[0];
    check(pool && fits(bounds(pool)) && near(new T.Box3().setFromObject(pool).getSize(new T.Vector3()).x,2.24) &&
      pool.children.filter(piece => piece.name === 'billiards-pocket').length === 6 &&
      named('cueRack').length === 1 && named('foosball').length === 0 &&
      [['gardenBench',1],['upperPlant',5],['gameTv',1],['gameConsole',1],['guestRug',1],
        ['chillSofa',1],['guestChairFront',2],['beanbag',2],
        ['musicConsole',1],['readingShelf',1],['readingChair',2],['readingLamp',1]].every(([name,count]) =>
        named(name).length === count) &&
      ['readingShelf','readingChair','readingLamp'].flatMap(named).every(piece => bounds(piece)[2] < -2) &&
      ['gameTv','gameConsole','chillSofa','guestChairFront','guestRug'].flatMap(named)
        .every(piece => bounds(piece)[0] > 0 && fits(bounds(piece))) &&
      tv.position.x > sofa.position.x && Math.abs(tv.position.z - sofa.position.z) < 0.45 &&
      Math.sin(sofa.rotation.y) > 0.99 && Math.sin(tv.rotation.y) < -0.99,
      `${label}: reading and six-pocket billiards are on the left; the right-hand lounge sofa faces the shared gaming screen`);
  }
  const floor = new T.Mesh(floorFromRings(layout.outline));
  const hasFloor = [1.43,1.71,2.01].every(x => [1.09,1.32,1.56].every(z => {
    const ray = new T.Raycaster(new T.Vector3(x,1,z),new T.Vector3(0,-1,0));
    return ray.intersectObject(floor).some(hit => Math.abs(hit.point.y) < 1e-6);
  }));
  check(hasFloor, `${label}: parquet must cover the old cutout at floor height`);
  floor.geometry.dispose();
  floor.material.dispose();
}
notes.push('HQ interiors: stacked core, clear landings, continuous parquet, furnished Breakdown and CEO plans');

const bankFloors = APPROVED_FLOORS['bld:facility:bank'];
for (const [i, layout] of bankFloors.entries()) {
  const label = `Bank floor ${i + 1}`;
  const [x0, z0, x1, z1] = layout.lift.core;
  const approach = [x0, z1, x1, z1 + 1.5];
  const fits = ([a, b, c, d]) => [[a, b], [c, b], [c, d], [a, d], [(a + c) / 2, (b + d) / 2]]
    .every(p => insideFloor(p, layout.outline));
  const overlaps = (a, b) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];
  const interior = buildInterior({
    type: 'bank', id: 'bld:facility:bank', floor: i,
    finance: {incomes: [{id: 'in1'}, {id: 'in2'}, {id: 'in3'}], expenses: [{id: 'ex1'}, {id: 'ex2'}, {id: 'ex3'}]},
    inputs: [{id: 'approval-1'}, {id: 'approval-2'}],
  }, {layout, nextLayout: bankFloors[i + 1], hx: 0, hz: 0});
  interior.updateMatrixWorld(true);
  const named = name => interior.children.filter(o => o.name === name);
  const bounds = object => { const {min, max} = new T.Box3().setFromObject(object); return [min.x, min.z, max.x, max.z]; };
  check(layout.fixtures.every(([, , ...f]) => fits(f) && !overlaps(f, approach)),
    `${label}: all bank fixtures fit inside floor outline and stay clear of elevator landing`);
  if (i === 0) {
    check(layout.bankFloor === 'expense' && named('disbursementCounter').length === 1 && named('cashflowBoard').length === 1 &&
      named('stanchionLine').length === 1 && named('queueKiosk').length === 1 && named('atmWall').length === 1 &&
      named('shredderStation').length === 1 && named('cfoDesk').length === 1 && interior.getObjectByName('bank-vip-glass'),
      `${label}: CHI ground floor has 3-bay disbursement counter, stanchions, kiosk, ATM, cashflow board, shredder, and CFO approval office`);
    const chairs = [...named('disbursement-staff-chair'), ...named('disbursement-guest-chair'), ...named('cfoDesk-exec-chair'), ...named('cfoDesk-guest-chair')];
    check(chairs.length === 9 && chairs.every(c => fits(bounds(c)) && !overlaps(bounds(c), approach)),
      `${label}: all 9 disbursement & CFO chairs fit clear of lift`);
  } else {
    check(layout.bankFloor === 'income' && named('tellerCounter').length === 1 && named('bankVault').length === 1 &&
      named('goldRack').length === 1 && named('rateBoard').length === 1 && named('reconcileTable').length === 1 &&
      named('vipDesk').length === 1 && interior.getObjectByName('bank-vip-glass') && interior.getObjectByName('bank-vault-glass'),
      `${label}: THU upper floor has 3-bay teller counter, secure vault & gold rack, rate board, revenue reconciliation table, and VIP THU room`);
    const chairs = [...named('teller-staff-chair'), ...named('teller-guest-chair'), ...named('reconcile-chair'), ...named('vipDesk-exec-chair'), ...named('vipDesk-guest-chair')];
    check(chairs.length === 17 && chairs.every(c => fits(bounds(c)) && !overlaps(bounds(c), approach)),
      `${label}: all 17 teller, reconciliation & VIP chairs fit clear of lift`);
  }
}
notes.push('Bank interiors: Floor 1 CHI disbursement lobby (disbursement tellers, stanchions, ATM, CFO approval) & Floor 2 THU treasury (tellers, vault, gold rack, reconciliation, VIP)');

{
  const exterior = createArchitecture(json('./campus-palette.json'));
  const host = exterior.HQ();
  const meshes = host.children.filter(c => c.isMesh);
  const solar = meshes.filter(c => c.userData.toggleKey === 'solar');
  check(solar.length === 3 && [-3.8, -1.7, 1].every(x => solar.some(({position}) =>
    position.x === x && Math.abs(position.y - 26.375) < 1e-6 && position.z === -3.8)),
    'HQ exterior: only the three solar panels are controlled by the solar toggle, not the roof cap or trim');
  const towerMesh = meshes.find(c => c.userData.glazedShell);
  const towerBox = towerMesh ? new T.Box3().setFromObject(towerMesh) : null;
  check(towerBox && Math.abs(towerBox.min.z + 10.10) < 0.05,
    'HQ exterior: main slanted tower extends seamlessly back to the podium rear edge (z = -10.10)');
  host.traverse(o => {
    if (!o.isMesh) return;
    // The campus compresses vertices above the podium before fitting the building to its lot.
    o.updateMatrix();
    o.geometry = o.geometry.clone().applyMatrix4(o.matrix);
    if (o.userData.windowPane) {
      const alongX = o.userData.windowPane.alongX;
      o.userData.windowPane.axis = new T.Vector3(alongX ? 1 : 0,0,alongX ? 0 : 1)
        .transformDirection(o.matrix).toArray();
    }
    o.position.set(0,0,0);
    o.rotation.set(0,0,0);
    o.scale.set(1,1,1);
    const p = o.geometry.getAttribute('position');
    for (let v=0;v<p.count;v++) if (p.getY(v)>5.55) p.setY(v,5.55+(p.getY(v)-5.55)*0.86);
  });
  exterior.fit(host,'E',L.grades);
  const shell = buildShell(host,1);
  for (const [i,{y,height,outline}] of hqFloors.entries()) {
    const spans = windowSpansAtFloor(shell.windows,y,y+height);
    check(spans.some(({left,right}) => Math.abs(left.z-right.z) < 0.025 && left.z > 0.8),
      `HQ exterior level ${y}: original front glazing is still present with the lantern disabled`);
    if (i > 0) {
      const [left,right] = i === 1 ? [-5.35,3.84] : [-4.53,2.441];
      const nearRear = spans.filter(p => Math.abs(p.left.z+6.04) < 0.15 &&
        Math.abs(p.right.z+6.04) < 0.15 && p.lo > y && p.hi <= y+height);
      check(nearRear.some(p => Math.max(p.left.x,p.right.x) < -1.78) &&
        nearRear.some(p => Math.min(p.left.x,p.right.x) > 0.54) &&
        nearRear.every(p => Math.max(p.left.x,p.right.x) < -1.78 || Math.min(p.left.x,p.right.x) > 0.54),
        `HQ exterior level ${y}: glazed rear spans align with the new edge and leave the lift core solid`);
      check(Array.from({length:21},(_,sample) => left+0.05+(right-left-0.10)*sample/20).every(x =>
        insideFloor([x,-6.02],outline) && insideFloor([x,-2.75],outline) && !insideFloor([x,-6.07],outline)),
        `HQ floor ${i+1}: continuous rectangular rear plate to the podium edge`);
    }
  }
  shell.dispose();
}

{
  const outline = [[[-2,-2],[2,-2],[2,2],[-2,2]]], geometry = floorFromRings(outline);
  const ground = new T.Mesh(geometry,new T.MeshStandardMaterial());
  const section = {pos:new T.Vector3(),rot:0,floors:[{y:0,top:3}],
    plans:[{outline,inner:{x0:-2,x1:2,z0:-2,z1:2}}]};
  const windows = [-2.1,2.1].map(z => {
    const mesh = new T.Mesh(new T.BoxGeometry(2,1,0.04));
    mesh.position.set(0,0.9,z);
    mesh.updateMatrixWorld(true);
    return {mesh,alongX:true,rows:1,cols:1};
  });
  const sun = new T.DirectionalLight();
  sun.position.set(-3,10,5);
  const paths = [];
  globalThis.document = {createElement: () => ({getContext: () => ({
    fillRect() {}, beginPath() {}, closePath() {}, fill() {}, moveTo(x,y) { paths.push([[x,y]]); },
    lineTo(x,y) { paths.at(-1).push([x,y]); }
  })})};
  try {
    addWindowDaylight(ground,windows,section,0,sun,{directOnly:true});
  } finally {
    delete globalThis.document;
  }
  const [[from,,,to] = []] = paths;
  check(paths.length === 1 && from && to && from[1] > 120 &&
    Math.abs((to[0]-from[0])/(to[1]-from[1]) + 3/5) < 1e-6,
    'HQ ground floor daylight: only the sun-facing pane projects, aligned with the exterior sun');
  ground.material.emissiveMap?.dispose();
  ground.material.dispose();
  geometry.dispose();
}

const architecture = createArchitecture(json('./campus-palette.json'));
const google = L.buildings.find(b => b.id === 'bld:facility:google');
const googleModel = architecture.smallCampusBuilding(google.legacyId);
const googlePlot = architecture.smallBuildingPlot(google.legacyId);
const googleCenter = new T.Box3().setFromObject(googleModel).getCenter(new T.Vector3());
const {group: googleHost, scale: googleScale, bbox: googleBounds} =
  architecture.fit(googleModel, google.grade, {[google.grade]: googlePlot.size});
for (const child of googleHost.children) {
  child.position.x += googleCenter.x;
  child.position.z += (googlePlot.front - googleBounds[2] / 2) / googleScale;
}
const [googleX,,googleZ] = google.position;
googleHost.position.set(googleX, terrain.height(googleX, googleZ), googleZ);
googleHost.rotation.y = Math.PI;
const googleSection = approveSection(sectionOf(googleHost), google.id);
for (const [i, approved] of googleSection.approved.slice(0, 2).entries()) {
  const plan = planOf(googleSection, i);
  check(plan, `Google Cloud floor ${i + 1}: must have an interior plan`);
  if (!plan) continue;
  const floor = new T.Mesh(holedFloor(plan.geometry, floorHoles(approved, i > 0), approved.bridges));
  const hits = ([x,z]) => new T.Raycaster(new T.Vector3(x,1,z),new T.Vector3(0,-1,0)).intersectObject(floor).length;
  const seam = [[1.53,-2.78], [2,-2.84], [2.1,-2.88], [2.21,-2.98], [2.32,-2.99], [4.64,-2.95]];
  const recess = [[2,-3.02], [2.30,-3.035], [3.5,-3.06]];
  check(seam.every(p => hits(p) === 1 && insideFloor(p, plan.outline)) &&
    recess.every(p => hits(p) === 0 && !insideFloor(p, plan.outline)),
    `Google Cloud floor ${i + 1}: the rear join must be a single floor surface with a matching perimeter and open recess`);
  floor.geometry.dispose();
  floor.material.dispose();
}
notes.push('Google Cloud interiors: continuous rear join and matching perimeter on both lower floors');

// All campus multi-storey interiors: ground floors sit flush with plinth (<= 0.5 m), stacked flush lifts replace stairs, no interior seam holes on Documents
for (const [id, floors] of Object.entries(APPROVED_FLOORS)) {
  check(floors[0].y <= 0.5, `${id}: ground floor y=${floors[0].y} m sits too high above plinth`);
  if (floors.length > 1) {
    for (const [fi, f] of floors.entries()) {
      check(!f.stair && f.lift?.core && f.lift.x === floors[0].lift.x && (f.lift.core[3] - f.lift.core[1]) <= 2.0,
        `${id} floor ${fi+1}: must use stacked wall-flush lift core instead of stairs`);
    }
  }
}
check(APPROVED_FLOORS['bld:facility:documents'].every(f => f.outline.length === 1),
  'bld:facility:documents: floors must be continuous without inner seam holes');
for (const [id, floors] of Object.entries(FLOOR_PLANS)) {
  check(floors[0].level <= 0.5, `${id}: ground floor level=${floors[0].level} m sits too high above plinth`);
  if (floors.length > 1) {
    for (const [fi, f] of floors.entries()) {
      check(!f.stair && f.lift?.core && f.lift.x === floors[0].lift.x && (f.lift.core[3] - f.lift.core[1]) <= 2.0,
        `${id} floor ${fi+1}: must use stacked wall-flush lift core instead of stairs`);
    }
  }
}
notes.push('all building interiors: ground floors flush with plinth (<= 0.5 m), stacked flush lifts across all multi-storey buildings, continuous slabs');

const database = L.buildings.find(b => b.id === 'bld:facility:supabase');
const databaseHost = architecture.fit(architecture.databaseBuilding(), database.grade, L.grades).group;
const databaseSection = approveSection(sectionOf(databaseHost), database.id);
const databaseUpper = planOf(databaseSection, 3);
check(databaseUpper && [-4.10, 0.7, 2.3, 3.8].every(x => insideFloor([x, 2.54], databaseUpper.outline)),
  'Database Tầng 4: parquet must cover the front-right window band and curtain-wall corner at the cut');

const telegram = L.buildings.find(b => b.id === 'bld:facility:telegram');
const telegramHost = architecture.fit(architecture.telegramTower(), telegram.grade, L.grades).group;
const telegramSection = approveSection(sectionOf(telegramHost), telegram.id);
const telegramUpper = planOf(telegramSection, 1);
const upperLevel = telegramSection.floors[1].y;
const pedestal = telegramHost.children.find(mesh => {
  if (mesh.geometry?.type !== 'CylinderGeometry') return false;
  const {min, max} = new T.Box3().setFromObject(mesh);
  return min.y < upperLevel && max.y > upperLevel;
});
check(pedestal && telegramUpper, 'Telegram Tầng 2: relay pedestal and upper floor must exist');
if (pedestal && telegramUpper) {
  const approved = telegramSection.approved[1];
  const floor = new T.Mesh(holedFloor(telegramUpper.geometry, floorHoles(approved, true), approved.bridges));
  const cap = pedestal.geometry.attributes.position, point = new T.Vector3(), ray = new T.Raycaster();
  let covered = true;
  for (let i = 0; i < cap.count && covered; i++) {
    point.fromBufferAttribute(cap, i).applyMatrix4(pedestal.matrixWorld);
    ray.set(new T.Vector3(point.x, 1, point.z), new T.Vector3(0, -1, 0));
    covered = ray.intersectObject(floor).length > 0;
  }
  check(covered, 'Telegram Tầng 2: parquet must cover the full relay pedestal through the front edge');
  floor.geometry.dispose();
  floor.material.dispose();
}

const projectHosts = new Map();
const districtScene = new T.Scene();
districtScene.add(coast);
let addedDistrictClient;
const districtData = Object.create(data);
districtData.getClients = () => addedDistrictClient ? [...data.getClients(), addedDistrictClient] : data.getClients();
const signContext = {
  fillRect() {}, strokeRect() {}, fillText() {}, clearRect() {}, translate() {}, scale() {},
  measureText: () => ({width: 1, actualBoundingBoxLeft: 0, actualBoundingBoxRight: 1, actualBoundingBoxAscent: 1, actualBoundingBoxDescent: 0})
};
globalThis.document = {createElement: () => ({getContext: () => signContext})};
let clientDistricts;
try {
  clientDistricts = createClientDistricts({scene: districtScene, terrain, L, dataConnector: districtData, buildingObjects: projectHosts, clickable: []});
} finally {
  delete globalThis.document;
}
{
  const slot = plan.slots.find(s => s.id === 'district:E3');
  const frame = slotFrame(slot, tpl), district = districtScene.getObjectByName(slot.id);
  const access = districtScene.getObjectByName('client-district-access');
  const approaches = [];
  access.traverse(o => { if (o.name === 'district-approach-surface') approaches.push(o); });
  districtScene.updateMatrixWorld(true);
  const ray = new T.Raycaster(new T.Vector3(), new T.Vector3(0, -1, 0));
  const hitsAt = (s, o, meshes, isPaving = () => true) => {
    const [x, z] = frame.toWorld(...frame.road.map(s, o));
    ray.ray.origin.set(x, 30, z);
    return ray.intersectObjects(meshes, false).filter(isPaving);
  };
  const paving = district.children.filter(o => [0x99745c, 0xc8916a, 0xb9bec4].includes(o.material?.color?.getHex()));
  const approachAt = (s, o) => hitsAt(s, o, approaches, hit => hit.face.materialIndex < 3);
  const streetAt = (s, o) => hitsAt(s, o, paving);
  const half = tpl.roadWidth / 2, edge = half + tpl.sidewalkWidth;
  for (const [o, part, color] of [[0, 0, 0x99745c], ...[-1, 1].flatMap(side => [
    [side * (half - 0.02), 0, 0x99745c],
    [side * (half + 0.09), 1, 0xb9bec4],
    [side * (edge - 0.02), 2, 0xc8916a]
  ])]) {
    const a = approachAt(-0.005, o)[0], b = streetAt(0.005, o)[0];
    check(a?.face.materialIndex === part && b?.object.material.color.getHex() === color && Math.abs(a.point.y - b.point.y) < 0.003,
      `F35Story entrance: paving must line up in plan and height at offset ${o}`);
    check(!approachAt(0.005, o).length && !streetAt(-0.005, o).length,
      `F35Story entrance: paving must not overlap at offset ${o}`);
  }
  for (const side of [-1, 1]) {
    const o = side * (edge + 0.02);
    check(!approachAt(-0.005, o).length && !streetAt(0.005, o).length,
      'F35Story entrance: outside edges must match the district sidewalk width');
  }
  for (const mesh of paving) {
    const {position} = mesh.geometry.attributes;
    const index = mesh.geometry.index;
    let caps = 0;
    for (let i = 0; i < (index?.count ?? position.count); i += 3) {
      const vertices = [i, i + 1, i + 2].map(j => index ? index.getX(j) : j);
      const stations = vertices.map(j => position.getX(j));
      const offsets = vertices.map(j => position.getZ(j));
      if (stations.every(s => Math.abs(s - 6) < 0.0001) && Math.max(...offsets) - Math.min(...offsets) > 0.1) caps++;
    }
    check(!caps, 'F35Story entrance: no cross-street end caps at the grade transition');
  }
  const brush = {x: slot.gateXZ[0] - 1, z: slot.gateXZ[1], radius: 5};
  const changed = [];
  for (let i = 0; i < terrain.basePosArray.length; i += 3) {
    const dx = terrain.basePosArray[i] - brush.x, dz = terrain.basePosArray[i + 2] - brush.z;
    const weight = 1 - (dx * dx + dz * dz) / brush.radius ** 2;
    if (weight <= 0) continue;
    changed.push([i + 1, terrain.basePosArray[i + 1]]);
    terrain.basePosArray[i + 1] += 0.9 * weight ** 2;
  }
  terrain.syncLiveBuffers(true, false, brush);
  const playerY = createPlayerGroundHeight({terrain, clientDistricts});
  const clear = hit => hit && hit.point.y > terrain.height(hit.point.x, hit.point.z) + 0.02;
  check(clear(approachAt(-1, 0)[0]), 'F35Story entrance: a raised Studio brush must not bury the approach');
  for (const o of [0, -half - 0.9, half + 0.9]) {
    const a = approachAt(-0.005, o)[0], b = streetAt(0.005, o)[0];
    check(clear(a) && clear(b) && Math.abs(a.point.y - b.point.y) < 0.01,
      `F35Story entrance: both ends must stay flush and clear of sculpted ground at offset ${o}`);
    check(b && Math.abs(playerY(b.point.x, b.point.z) - b.point.y) < 1e-5,
      `F35Story entrance: player footing must match the raised paving at offset ${o}`);
  }
  for (const [i, y] of changed) terrain.basePosArray[i] = y;
  terrain.syncLiveBuffers(true, false, brush);
  const branch = clientDistricts.getAccessRoads().find(r => r.id === 'road:district-branch-northeast');
  const end = branch.points.at(-1);
  branch.points[branch.points.length - 1] = [end[0] - 1, end[1], end[2]];
  clientDistricts.rebuildAccessRoads();
  districtScene.updateMatrixWorld(true);
  const movedApproaches = access.getObjectsByProperty('name', 'district-approach-surface');
  for (const [o, part] of [[0.05, 0], [-edge + 0.02, 2], [edge - 0.02, 2]]) {
    for (const station of [-1.01, -0.99, -0.7, -0.3, -0.005]) {
      const hits = hitsAt(station, o, movedApproaches, hit => hit.face.materialIndex < 3);
      check(hits.length === 1 && hits[0].face.materialIndex === part,
        `F35Story entrance: relocated paving needs exactly one matching surface at ${station}, ${o}`);
    }
    const a = hitsAt(-0.005, o, movedApproaches, hit => hit.face.materialIndex === part)[0];
    const b = streetAt(0.005, o)[0];
    check(a && b && Math.abs(a.point.y - b.point.y) < 0.003 && !hitsAt(0.005, o, movedApproaches, hit => hit.face.materialIndex < 3).length,
      `F35Story entrance: moved endpoint must still meet the gate without a step or overlap at offset ${o}`);
  }
  branch.points[branch.points.length - 1] = end;
  clientDistricts.rebuildAccessRoads();
  notes.push('F35Story entrance: flush asphalt, curbs and sidewalks without overlapping the gate');
}
{
  const slot = plan.slots.find(s => s.clientId === '9kolor');
  const frame = slotFrame(slot, tpl), district = districtScene.getObjectByName(slot.id);
  const approaches = [];
  districtScene.traverse(o => { if (o.name === 'district-approach-surface') approaches.push(o); });
  districtScene.updateMatrixWorld(true);
  const ray = new T.Raycaster(new T.Vector3(), new T.Vector3(0, -1, 0));
  const hits = (s, o, meshes) => {
    const [x, z] = frame.toWorld(...frame.road.map(s, o));
    ray.ray.origin.set(x, frame.y + 1, z);
    return ray.intersectObjects(meshes, false);
  };
  const half = tpl.roadWidth / 2;
  const {asphalt, curb, sidewalk, curbWidth} = DISTRICT_PAVING;
  for (const [o, h] of [[0, asphalt], ...[-1, 1].flatMap(side => [
    [side * (half - 0.01), asphalt], [side * (half + curbWidth / 2), curb],
    [side * (half + curbWidth + 0.01), sidewalk], [side * (half + tpl.sidewalkWidth - 0.01), sidewalk]
  ])]) {
    const branch = hits(-0.001, o, approaches)[0], street = hits(0.001, o, district.children)[0];
    check(branch && street && Math.abs(branch.point.y - (frame.y + h)) < 0.001 &&
      Math.abs(street.point.y - branch.point.y) < 0.001, `9KOLOR paving: surfaces don't meet at offset ${o}`);
    check(!hits(-0.001, o, district.children).length && !hits(0.001, o, approaches).length,
      `9KOLOR paving: entrance surfaces overlap at offset ${o}`);
  }
  const branch = hits(-0.001, 0, approaches)[0]?.object.geometry;
  if (branch) {
    const {position: p} = branch.attributes, {array: indices} = branch.index;
    let folds = 0;
    for (let i = 0; i < indices.length; i += 3) {
      const [a, b, c] = indices.subarray(i, i + 3);
      if ((p.getZ(b) - p.getZ(a)) * (p.getX(c) - p.getX(a)) -
        (p.getX(b) - p.getX(a)) * (p.getZ(c) - p.getZ(a)) < -1e-6) folds++;
    }
    check(folds === 0, `9KOLOR paving: approach contains ${folds} folded triangles`);
  }
  notes.push('9KOLOR entrance: flush asphalt, curbs and sidewalks without overlapping paving');
}
{
  const slot = plan.slots.find(s => s.id === 'district:W3');
  const frame = slotFrame(slot, tpl), district = districtScene.getObjectByName(slot.id);
  districtScene.updateMatrixWorld(true);
  const sidewalk = district.children.filter(o => o.material?.color?.getHex() === 0xb6c6cc);
  const curb = district.children.filter(o => o.material?.color?.getHex() === 0xb9bec4);
  const asphalt = district.children.filter(o => o.userData.syncRoadHeight && o.material.color.getHex() === 0x59646a);
  const paint = district.children.filter(o => o.userData.syncRoadHeight && o.material.color.getHex() === 0xf8fafc);
  const walkGeometry = sidewalk.find(o => o.userData.syncRoadHeight).geometry;
  const {position: walkPos, normal: walkNormal} = walkGeometry.attributes, walkIndex = walkGeometry.index;
  const topNormals = new Map();
  let smoothTop = true;
  for (let i = 0; i < (walkIndex?.count ?? walkPos.count); i += 3) {
    const a = walkIndex?.getX(i) ?? i, b = walkIndex?.getX(i + 1) ?? i + 1, c = walkIndex?.getX(i + 2) ?? i + 2;
    if ((walkPos.getZ(b) - walkPos.getZ(a)) * (walkPos.getX(c) - walkPos.getX(a)) <=
        (walkPos.getX(b) - walkPos.getX(a)) * (walkPos.getZ(c) - walkPos.getZ(a))) continue;
    for (const v of [a, b, c]) {
      const key = `${walkPos.getX(v)},${walkPos.getY(v)},${walkPos.getZ(v)}`;
      const normal = `${walkNormal.getX(v)},${walkNormal.getY(v)},${walkNormal.getZ(v)}`;
      if (topNormals.has(key) && topNormals.get(key) !== normal) smoothTop = false;
      topNormals.set(key, normal);
    }
  }
  check(smoothTop && topNormals.size > 0, 'K87K sidewalk: adjacent top faces must shade continuously');
  const ray = new T.Raycaster(new T.Vector3(), new T.Vector3(0, -1, 0));
  const heightsAt = (s, o, meshes) => {
    const [x, z] = frame.toWorld(...frame.road.map(s, o));
    ray.ray.origin.set(x, 100, z);
    const visible = ray.intersectObjects(meshes, false)[0];
    let land = terrain.height(x, z);
    if (x < terrain.grid.x0 || z < terrain.grid.z0) {
      const hits = [];
      T.Mesh.prototype.raycast.call(coast, ray, hits);
      land = hits[0]?.point.y;
    }
    return [visible?.point.y ?? -Infinity, land ?? Infinity];
  };
  const clearanceAt = (...args) => {
    const [top, land] = heightsAt(...args);
    return top - land;
  };
  const lots = slotLots(slot, tpl), crossing = (lots[0].s + lots[2].s) / 2;
  const checkPaint = (station, offset, halfLength, halfWidth, label) => {
    let clearance = Infinity;
    for (let i = -10; i <= 10; i++) for (let j = -2; j <= 2; j++) {
      const s = station + i * halfLength / 10, o = offset + j * halfWidth / 2;
      const [roadY, landY] = heightsAt(s, o, asphalt), [paintY] = heightsAt(s, o, paint);
      clearance = Math.min(clearance, paintY - Math.max(roadY, landY));
    }
    check(clearance > 0.005, `K87K entry ${label}: paint must stay above the asphalt and snow (${clearance.toFixed(3)} m)`);
  };
  for (let i = -2; i <= 2; i++) checkPaint(crossing, i * 1.1, 1.02, 0.24, `zebra bar ${i + 3}`);
  for (const s of [20.2, 23.4, 29.8, 36.2]) checkPaint(s, 0, 0.75, 0.07, `dash at station ${s}`);
  for (const [side, from, to] of [[-1, 21, 24], [1, 41, 44], [1, 62, 65], [-1, 95, 100], [-1, 105, 109], [-1, 110, 112], [1, 105, 109], [1, 138, 141]]) {
    const half = tpl.roadWidth / 2;
    let walkClearance = Infinity, curbClearance = Infinity;
    for (let s = from; s <= to; s += 0.125) {
      for (const across of [0.25, 0.75, 1.25, 1.75, tpl.sidewalkWidth - 0.02])
        walkClearance = Math.min(walkClearance, clearanceAt(s, side * (half + across), sidewalk));
      curbClearance = Math.min(curbClearance, clearanceAt(s, side * (half + 0.09), curb));
    }
    check(walkClearance > 0.02 && curbClearance > 0.02,
      `K87K: terrain cuts the sidewalk or curb between stations ${from} and ${to} (${walkClearance.toFixed(3)} m walk, ${curbClearance.toFixed(3)} m curb)`);
  }
  const streetMeshes = id => districtScene.getObjectByName(id).children.filter(o => o.userData.syncRoadHeight);
  const versions = meshes => meshes.map(m => m.geometry.attributes.position.version);
  const k87k = streetMeshes(slot.id), studio = streetMeshes('district:N1');
  const beforeK87k = versions(k87k), beforeStudio = versions(studio);
  terrain.syncLiveBuffers(true, false, {x: 0, z: 0, radius: 3});
  check(k87k.length > 0 && studio.length > 0 && String(versions(k87k)) === String(beforeK87k) && String(versions(studio)) === String(beforeStudio),
    'Studio brush: a campus sculpt must not resample distant hillside streets');
  const [x, z] = frame.toWorld(...frame.road.map(42, tpl.roadWidth / 2 + 1));
  terrain.syncLiveBuffers(true, false, {x, z, radius: 3});
  check(versions(k87k).some((v, i) => v > beforeK87k[i]) && String(versions(studio)) === String(beforeStudio),
    'Studio brush: a K87K sculpt must resample its street without resampling Film Studio');
  notes.push('K87K curved sidewalks: continuous paving and curbs above terrain');
}
{
  const slot = plan.slots.find(s => s.id === 'district:E1');
  const frame = slotFrame(slot, tpl);
  const spine = clientDistricts.streetSpines.find(s => s.id === 'road:district:E1:spine');
  const [x, z] = frame.toWorld(...frame.road.map(30, 0));
  const [offX, offZ] = frame.toWorld(...frame.road.map(30, tpl.roadWidth / 2 + 3));
  const accessClear = roads.every(r =>
    !turf.booleanIntersects(roadCorridor(turf, sampleCirculationCurve(accessRoadAlignment(r).curve), r.width / 2),
      placementRectangle(turf, x, z, 1, 1)));
  check(accessClear && !turf.booleanIntersects(ringCorridor, placementRectangle(turf, x, z, 1, 1)),
    'Studio placement: Inverse internal street is not covered by the ring or district access roads');
  const corridor = spine && roadCorridor(turf, spine.points, spine.halfW);
  check(corridor && turf.booleanIntersects(corridor, placementRectangle(turf, x, z, 1, 1)) &&
    !turf.booleanIntersects(corridor, placementRectangle(turf, offX, offZ, 1, 1)),
    'Studio placement: block the Inverse internal street without blocking clear ground beside it');
  check(clientDistricts.streetSpines.length === clientDistricts.districts.filter(d => d.client).length,
    'Studio placement: include streets for built districts only');
  notes.push('Studio building placement: rendered district streets participate in road clearance');
}
for(const [pid,lotId] of Object.entries(now.out)) {
  const host=projectHosts.get('bld:project:proj_'+String(projectNumber(pid)).padStart(2,'0'));
  const f=frames.find(f=>f.slot.id===`district:${lotId.split(':')[1]}`),lot=f&&slotLots(f.slot,tpl).find(l=>l.id===lotId);
  check(host&&lot&&Math.abs(host.position.y-f.frame.y-f.frame.road.elevation(lot.s)-.18)<1e-6,`${pid}: building does not stand on its assigned terrace level`);
}
notes.push('hillside neighborhoods: six rising levels, continuous road grades, flat home foundations and unchanged project-to-lot bindings');
{
  const bridge = roads.find(r => r.id === 'road:district-bridge-east');
  check(!(plan.roundabouts || []).some(r => Math.hypot(r.center[0]-122,r.center[1]-15)<25),
    'VistaX bridge: no roundabout squeezed against its east abutment');
  const alignment=accessRoadAlignment(bridge);
  check(alignment.points.every(p=>Math.abs(p[1]-15)<1e-6),
    'VistaX bridge and its two approaches must share one straight centreline');
  check(alignment.segments.filter(s=>s.a[2]!=null&&s.b[2]!=null).every(s=>
    Math.abs(s.b[2]-s.a[2])/Math.hypot(s.b[0]-s.a[0],s.b[1]-s.a[1])<.10),
    'VistaX bridge: approach ramps must stay below a 10 percent grade');
  const access=districtScene.getObjectByName('client-district-access');
  access.updateMatrixWorld(true);
  const surfaceAt = (x, z, material) => {
    const ray = new T.Raycaster(new T.Vector3(x, 50, z), new T.Vector3(0, -1, 0));
    return ray.intersectObject(access,true).some(hit => {
      const m=Array.isArray(hit.object.material)?hit.object.material[hit.face.materialIndex]:hit.object.material;
      return m.color?.equals(terrain.materials[material].color)&&hit.point.y>terrain.height(x,z);
    });
  };
  for(const x of [123,125,127,129])for(const dz of [-2.8,0,2.8])
    check(surfaceAt(x,15+dz,1),'VistaX landing: asphalt must be unbroken across the full lane width');
  notes.push('VistaX bridge: straight alignment, gentle ramps and an uninterrupted landing without a roundabout');
}
{
  const f=frames.find(f=>f.slot.id==='district:N1'),gate=f.slot.gateXZ;
  const ascent=roads.find(r=>r.id==='road:district-studio-ascent');
  check(Math.hypot(...gate)>150&&f.frame.y>=10&&accessRoadAlignment(ascent).curve.getLength()>110,
    'Film Studio must sit away from HQ beyond a long uphill approach');
  districtScene.updateMatrixWorld(true);
  const collars = [], approaches = [];
  districtScene.getObjectByName('client-district-access').traverse(mesh => {
    if (mesh.name === 'district-junction-sdf') collars.push(mesh);
    if (mesh.name === 'district-approach-surface') approaches.push(mesh);
  });
  const rayAt = (x, z) => new T.Raycaster(new T.Vector3(x, 50, z), new T.Vector3(0, -1, 0));
  const collarSamplesAt = (x, z) => rayAt(x, z).intersectObjects(collars, false)
    .filter(hit => hit.point.y > terrain.height(x, z)).map(hit => {
      const uniforms = {};
      hit.object.material.onBeforeCompile({uniforms, vertexShader: '', fragmentShader: ''});
      const {data, width, height} = uniforms.uDistSdfMap.value.image;
      const i = 4 * (Math.floor(hit.uv.y * height) * width + Math.floor(hit.uv.x * width));
      return {height: hit.point.y, sdf: data.subarray(i, i + 3)};
    });
  const sidewalkAt = (x, z) => collarSamplesAt(x, z).some(({sdf: [outer, asphalt, feather]}) =>
    outer < 128 && asphalt > 128 && feather >= Math.ceil(0.45 * 255));
  for (const [x, z] of [[-46.06, -104.80], [-45.90, -104.63], [-45.80, -104.44]])
    check(sidewalkAt(x, z), `Film Studio fork: opaque sidewalk must cover the tip at (${x}, ${z})`);
  for (const [x, z] of [[-36.87, -96.51], [-37.33, -97.74]]) {
    check(rayAt(x, z).intersectObjects(approaches, false).some(hit => hit.face.materialIndex === 1),
      `Film Studio fork: the branch must not interrupt the opposite curb at (${x}, ${z})`);
  }
  for (const [x, z] of [[-42.01, -92.89], [-36.49, -95.71]]) {
    const curb = rayAt(x, z).intersectObjects(approaches, false).find(hit => hit.face.materialIndex === 1);
    check(curb && collarSamplesAt(x, z).some(({height, sdf: [outer, , feather]}) =>
      outer < 128 && feather >= Math.ceil(0.45 * 255) && height > curb.point.y),
      `Film Studio fork: the smooth collar must cover the curb join at (${x}, ${z})`);
  }
  for (const [x, z] of [[-37.32, -91.39], [-38.48, -93.01]])
    check(collarSamplesAt(x, z).every(({height}) => height < terrain.height(x, z) + 0.13),
      `Film Studio fork: the collar must stay below the centre markings at (${x}, ${z})`);
  const [x,z]=f.frame.toWorld(-3,0),[tx,tz]=f.frame.toWorld(7,0);
  const direction=new T.Vector3(tx-x,0,tz-z).normalize();
  const atHeight=y=>new T.Raycaster(new T.Vector3(x,f.frame.y+y,z),direction,0,10).intersectObject(districtScene.getObjectByName('district:N1'),true);
  check(atHeight(3).length===0&&atHeight(9).length===0,
    'Film Studio gateless hillside entry must stay open and unobstructed');
  // Live UI regression: two conflicting flat pads used to punch an 8.5 m
  // fold into this unopened meadow over just three metres.
  let step=0;
  for(let x=-2;x<16;x+=.25)step=Math.max(step,Math.abs(terrain.height(x+.25,-156.78)-terrain.height(x,-156.78)));
  check(step<.25,`Film Studio reserve: gentle shared shoulder, not a hard pad bisector (${step.toFixed(2)} m / 25 cm)`);
  const reserve=frames.find(f=>f.slot.id==='district:E2').frame;
  check(reserve.height(33,-64)===1.5&&reserve.height(33,-154)===1.5,
    'Unopened reserve E2: keep flat plain elevation 1.5 m across the entire slot');
}

const groundY = createPlayerGroundHeight({terrain, clientDistricts, backdropLand: coast});
for (const {label, id, color, side, stations, insets, onStudioGrid} of [
  {label: 'Film Studio lamp-post bend', id: 'district:N1', color: 0xbeb6a8, side: -1,
    stations: [22.8, 23, 23.2, 23.4, 23.6, 23.8], insets: [0.15, 0.45, 0.75, 1.05, 1.35, 1.65]},
  {label: 'K87K summit bend', id: 'district:W3', color: 0xb6c6cc, side: 1,
    stations: [139.1, 139.3, 139.5, 139.7, 139.9], insets: [0.1, 0.4, 0.7, 1, 1.3, 1.6]},
  {label: 'K87K lower sidewalk', id: 'district:W3', color: 0xb6c6cc, side: 1,
    stations: [63.5], insets: [0.4], onStudioGrid: true},
  {label: 'K87K lower outer edge', id: 'district:W3', color: 0xb6c6cc, side: 1,
    stations: [31.9, 32, 32.1], insets: [0.1], onStudioGrid: true},
  {label: 'K87K summit outer edge', id: 'district:W3', color: 0xb6c6cc, side: 1,
    stations: [140.5, 140.6, 140.7], insets: [0.1]}
]) {
  const {frame} = frames.find(f => f.slot.id === id), walks = [];
  districtScene.getObjectByName(id).traverse(mesh => {
    if (mesh.isMesh && mesh.material.color?.getHex() === color) walks.push(mesh);
  });
  let minClearance = Infinity, maxFootingError = 0;
  for (const station of stations) for (const inset of insets) {
    const [x, z] = frame.toWorld(...frame.road.map(station, side * (tpl.roadWidth / 2 + tpl.sidewalkWidth - inset)));
    const ray = new T.Raycaster(new T.Vector3(x, 50, z), new T.Vector3(0, -1, 0));
    const [walk] = ray.intersectObjects(walks, false), land = [];
    if (!onStudioGrid) T.Mesh.prototype.raycast.call(coast, ray, land);
    const landY = onStudioGrid ? terrain.height(x, z) : Math.max(...land.map(hit => hit.point.y));
    const footing = groundY(x, z);
    const visibleY = Math.max(walk?.point.y ?? -Infinity, landY);
    maxFootingError = Math.max(maxFootingError,
      walk && Number.isFinite(landY) ? Math.abs(footing - visibleY) : Infinity);
    minClearance = Math.min(minClearance,
      walk && Number.isFinite(landY) ? walk.point.y - landY : -Infinity);
  }
  const result = `${label}: minimum rendered sidewalk clearance ${minClearance.toFixed(2)} m`;
  check(minClearance > 0.05, result);
  if (minClearance > 0.05) notes.push(result);
  check(maxFootingError < 1e-5, `${label}: player footing must match the topmost rendered surface`);
  if (maxFootingError < 1e-5) notes.push(`${label}: player footing matches the topmost rendered surface`);
}
check(clientDistricts.streetSurfaceHeight(0, 0) === undefined && groundY(0, 0) === terrain.surfaceHeight(0, 0),
  'Graded street footing must fall back to terrain away from district streets');

for (const [number, index] of [[2, 1], [3, 1], [6, 1], [8, 1], [10, 1], [15, 2], [17, 3], [27, 2]]) {
  const id = `bld:project:proj_${String(number).padStart(2, '0')}`;
  const host = projectHosts.get(id);
  const level = host && sectionOf(host).floors[index]?.y;
  const block = host?.userData.storeyBlocks.find(b => Math.abs(host.position.y + b.y + b.count * b.height - level) < 1e-5);
  check(block, `${id} floor ${index + 1}: expected a roof at the cut`);
  if (!block) continue;
  const shell = buildShell(host, 1);
  shell.group.updateMatrixWorld(true);
  shell.planes.stub.constant = level;
  const point = host.localToWorld(new T.Vector3(block.x + 0.11, 0, block.z + 0.17));
  point.y = level + 0.1;
  const ray = new T.Raycaster(point, new T.Vector3(0,-1,0));
  ray.layers.set(1);
  const faces = ray.intersectObject(shell.group).filter(hit =>
    shell.planes.stub.distanceToPoint(hit.point) >= 0 && hit.point.y > level - 0.05);
  check(faces.length === 1 && faces[0].face.normal.y < 0 && faces[0].object.material.shadowSide === T.FrontSide,
    `${id} floor ${index + 1}: cut must expose one roof surface that doesn't shadow itself from its back face`);
  shell.dispose();
}
notes.push('project cutaways: one solid roof surface below the cut on eight reported buildings');

for (const [id, floor] of [['proj_11', 2], ['proj_14', 2], ['proj_18', 3]]) {
  const host = projectHosts.get(`bld:project:${id}`);
  const section = sectionOf(host);
  const terrace = section.floors[2].y, level = section.floors[floor].y;
  const shell = buildShell(host, 1);
  shell.group.updateMatrixWorld(true);
  shell.planes.stub.constant = level;
  const point = host.localToWorld(new T.Vector3(2.6, 0, -1.1));
  point.y = level + 0.1;
  const ray = new T.Raycaster(point, new T.Vector3(0,-1,0));
  ray.layers.set(1);
  const [roof] = ray.intersectObject(shell.group);
  check(roof?.face.normal.y > 0 && roof.point.y < terrace - 1e-4 && roof.point.y > terrace - 0.05 &&
    roof.object.material.shadowSide === T.BackSide,
    `${id} floor ${floor + 1}: terrace top must be below the upper tier and cast shadows from its back faces`);
  shell.dispose();
}
notes.push('project terraces: stable exposed roof tops below the upper tier');

{
  const host = projectHosts.get('bld:project:proj_25');
  const section = sectionOf(host), floor = section.floors[1];
  const [hall, wing] = host.userData.storeyBlocks;
  check(host.userData.binding.lotId === 'lot:N1:13' && !!wing && planOf(section, 1).outline[0].length === 6,
    'Film studio Trailer Tầng 2 must exercise the generated L-shaped floor');
  const shell = buildShell(host, 1);
  shell.group.updateMatrixWorld(true);
  shell.planes.stub.constant = floor.y;
  const floorGap = cutawayFloorY(section, 1) - shell.planes.stub.constant;
  check(floorGap > 0 && floorGap < 0.002,
    'Film studio Trailer floor must meet the clipped wall without exposing glazing through an edge gap');
  const front = hall.z + hall.d / 2, notch = wing.x - wing.w / 2;
  const entrance = (hall.x - hall.w / 2 + notch) / 2;
  const facade = x => {
    const origin = host.localToWorld(new T.Vector3(x, 1.1, front + 0.4));
    const direction = host.localToWorld(new T.Vector3(x, 1.1, front)).sub(origin).normalize();
    const ray = new T.Raycaster(origin, direction, 0, 0.5);
    ray.layers.set(1);
    return ray.intersectObject(shell.group).find(hit => shell.planes.stub.distanceToPoint(hit.point) >= 0);
  };
  const door = facade(entrance), edge = facade(notch - 0.06);
  check(door?.object.material.color.equals(new T.Color(0xc0392b)) && door.distance > 0.34 &&
    edge?.object.material.color.getHex() !== 0xc0392b,
    'Film studio Trailer entrance must meet the exposed hall facade without crossing the wing notch');
  shell.dispose();
}
notes.push('generated Trailer cutaway: floor meets the shell and entrance clears the wing notch');

for (const id of ['proj_25', 'proj_02']) {
  const section = sectionOf(projectHosts.get(`bld:project:${id}`));
  check(cutawayFloorY(section, 0) > section.pos.y + 0.04,
    `${id} ground-floor cutaway tiles must sit above the lot grass and path`);
}

for (const [legacyId, floor, terraceX, parapetX] of [['proj_24', 2, -2.0, -3.30], ['proj_25', 1, -2.3, -2.85]]) {
  const {size} = architecture.smallBuildingPlot(legacyId);
  const host = architecture.fit(architecture.smallCampusBuilding(legacyId), 'B', {B: size}).group;
  const id = `bld:project:${legacyId}`;
  host.userData.binding = {id};
  const level = sectionOf(host).floors[floor].y;
  const shell = buildShell(host, 1);
  shell.group.updateMatrixWorld(true);
  shell.planes.stub.constant = level;
  const ray = new T.Raycaster();
  ray.layers.set(1);
  const facesAt = (x, z) => {
    ray.set(new T.Vector3(x, level + 0.01, z), new T.Vector3(0, -1, 0));
    return ray.intersectObject(shell.group).filter(hit => shell.planes.stub.distanceToPoint(hit.point) >= 0);
  };
  const paving = facesAt(terraceX, 0.12);
  const [parapet] = facesAt(parapetX, 0.12);
  check(paving[0]?.object.material.color.equals(architecture.M.walk.color) &&
    paving[0].face.normal.y > 0 && !paving[0].object.receiveShadow && paving[0].object.castShadow &&
    paving[1]?.point.y > paving[2]?.point.y + 0.005 && parapet && !parapet.object.receiveShadow,
    `${id} floor ${floor + 1}: the exposed podium roof must avoid coplanar surfaces and self-shadowing`);
  if (legacyId === 'proj_24') {
    const [foliage, stone] = facesAt(-1.9, -2.50);
    check(foliage?.object.material.color.equals(architecture.M.moss.color) && foliage.face.normal.y < 0 &&
      stone?.object.material.color.equals(architecture.M.stone.color) && foliage.point.y > stone.point.y + 0.01,
      `${id} floor ${floor + 1}: the cut planter must expose foliage without overlapping the stone base`);
  }
  shell.dispose();
}
notes.push('authored project terraces: exposed podium surfaces and recessed planters');

const arrivalSurfaces = hq.getObjectByName('hq-smooth-road-and-curbs').children;
const stairLawns = hq.getObjectByName('hq-stair-lawns').children;
const circulationSamples = paths.flatMap(p => p.curve.getSpacedPoints(Math.ceil(p.curve.getLength() / .2))
  .map(q => [q.x, q.z, p.width / 2]));
check(stairLawns.length === 4 && stairLawns.every(m => {
  const pos = m.geometry.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    if (circulationSamples.some(([x,z,r]) => Math.hypot(x - pos.getX(i), z - pos.getZ(i)) < r)) return false;
  }
  return true;
}), 'HQ stair lawns must leave both road and pedestrian routes clear');

const hqWalks = paths.filter(p => ['walk:HQ-entrance-axis', 'walk:HQ-west', 'walk:HQ-east',
  'walk:commons-ring', 'walk:commons-finance', 'walk:commons-IT'].includes(p.id));
const routeEnds = [['hq',0,2.5], ['arrival',0,14.5], ['west',-19,0], ['east',19,0], ['finance',-19,14], ['it',19,14]];
const routePaths = [...hqWalks, ...routeEnds.map(([id,x,z]) => ({
  id: 'door:' + id, class: 1, curve: new T.LineCurve3(new T.Vector3(x,0,z), new T.Vector3(x,0,z + .15))
}))];
const hqRouter = createPedestrianRouter(routePaths, L.buildings, terrain.surfaceHeight);
check(routeEnds.slice(1).every(([id]) => hqRouter.route('hq', id).validationStatus === 'routed'),
  'HQ pedestrian axis must link the entrance, arrival court and both sides of campus');

const hqCourt = {id:'HQ Forecourt', x:0, z:6.1, w:23, d:7.8, r:.6};
const legacyHQ = {
  nativeCourtsState: [{...hqCourt, d:8.2}, {id:'custom-court', x:10}],
  nativeWalksState: [
    {id:'walk:commons-ring', points:[[7,5.5],[9.5,8.3],[9.25,11.8],[7,14.5],[3.5,14.1],[0,14.15],
      [-3.5,14.1],[-7,14.5],[-9.25,11.8],[-9.5,8.3],[-7,5.5]]},
    {id:'walk:HQ-west', points:[[-7,5.5],[-13,3],[-19,0]]},
    {id:'walk:HQ-east', points:[[7,5.5],[13,3],[19,0]]},
    {id:'custom-walk', points:[[9,20],[10,20]]}
  ]
};
const migrate = state => migrateHQForecourt(state, paths, [hqCourt]);
const migratedHQ = migrate(legacyHQ);
check(migratedHQ.nativeWalksState.some(w => w.id === 'walk:HQ-entrance-axis') &&
  migratedHQ.nativeCourtsState[0].d === 7.8 &&
  migratedHQ.nativeCourtsState.includes(legacyHQ.nativeCourtsState[1]) &&
  migratedHQ.nativeWalksState.includes(legacyHQ.nativeWalksState[3]) &&
  migrate(migratedHQ) === migratedHQ,
  'HQ migration must update the untouched legacy defaults once and keep custom surfaces');
// Current lawn design has no HQ Forecourt baseline. Upgrading a pre-axis
// save must still connect the entrance and retain its custom surfaces.
for(const courts of [[{id:'HQ Stone Apron',x:0,z:7.25,w:10.5,d:5.5,r:.18,kind:5}],[]]) {
  const state=migrateHQForecourt(legacyHQ,paths,courts);
  check(state.nativeWalksState.some(w=>w.id==='walk:HQ-entrance-axis')&&
    !state.nativeCourtsState.some(c=>c.id==='HQ Forecourt')&&
    state.nativeCourtsState.includes(legacyHQ.nativeCourtsState[1])&&
    state.nativeWalksState.includes(legacyHQ.nativeWalksState[3])&&
    courts.every(c=>state.nativeCourtsState.includes(c))&&
    migrateHQForecourt(state,paths,courts)===state,
    'HQ lawn migration must connect the old entrance without reviving retired courts or dropping custom surfaces');
}
for (const edit of [
  state => { state.nativeWalksState[1].hidden = true; },
  state => { state.nativeWalksState[2].points[0][1] += 1; },
  state => { state.nativeWalksState.splice(2, 1); },
  state => { state.nativeCourtsState[0].x = 3; },
  state => { state.nativeCourtsState[0].hidden = true; },
  state => { state.nativeCourtsState.shift(); }
]) {
  const state = structuredClone(legacyHQ);
  edit(state);
  check(migrate(state) === state, 'HQ migration must preserve moved, hidden and missing legacy HQ surfaces');
}

const levelY = 6;
function raisedFurniture(court, walkPaths = paths) {
  const mesh = buildCourtFurniture(court, {roads: {paths: walkPaths}, levelY});
  const pos = mesh.geometry.attributes.position;
  return Array.from({length: pos.count}, (_, i) => [pos.getX(i), pos.getY(i), pos.getZ(i)])
    .filter(([,y]) => y > levelY + .15);
}
const defaultPlanters = raisedFurniture(hqCourt);
const movedPlanters = raisedFurniture({...hqCourt, z:12.125});
check(defaultPlanters.length > 0 && defaultPlanters.length === raisedFurniture(hqCourt, []).length &&
  movedPlanters.length > 0 && movedPlanters.length < defaultPlanters.length &&
  !movedPlanters.some(([x,,z]) => Math.abs(x) <= 7 && Math.abs(z - 14.5) < 1),
  'HQ planters must avoid the lower side path when Studio moves the forecourt toward the stairs');

const startY = arrivalSurfaces.map(m => m.geometry.attributes.position.getY(0));
const lawnY = stairLawns.map(m => m.geometry.attributes.position.getY(0));
for (let i = 0; i < terrain.baseCount * 3; i += 3) {
  const [x, , z] = terrain.basePosArray.subarray(i, i + 3);
  if (Math.abs(x) < 18 && z > 8 && z < 40) terrain.basePosArray[i + 1] += 0.5;
}
terrain.syncLiveBuffers(true, false);
check(arrivalSurfaces.length > 0 && arrivalSurfaces.every((m, i) =>
  Math.abs(m.geometry.attributes.position.getY(0) - startY[i] - 0.5) < 1e-5
), 'HQ arrival asphalt, curbs, sidewalk and loading marks must follow a terrain height sync');
check(stairLawns.every((m, i) =>
  Math.abs(m.geometry.attributes.position.getY(0) - lawnY[i] - .5) < 1e-5
), 'HQ stair lawns must follow a terrain height sync');

{
  const reserve = clientDistricts.districts.find(d => !d.client);
  const spineId = `road:${reserve.id}:spine`;
  let syncedSpines = clientDistricts.streetSpines;
  const buildingCount = projectHosts.size;
  check(!syncedSpines.some(s => s.id === spineId), 'Studio placement: reserve has no street before client creation');
  clientDistricts.onChange = () => { syncedSpines = clientDistricts.streetSpines; };
  addedDistrictClient = {id: 'layout-test-client', name: 'Layout test client', aliases: [], kind: 'client', slotId: reserve.id, landscape: 'grassland'};
  globalThis.document = {createElement: () => ({getContext: () => signContext})};
  try {
    clientDistricts.refresh();
  } finally {
    delete globalThis.document;
  }
  check(projectHosts.size === buildingCount && clientDistricts.districts.find(d => d.id === reserve.id)?.projects === 0 &&
    syncedSpines.some(s => s.id === spineId),
    'Studio placement: notify the placement corridor consumer after a client is created without projects');
  notes.push('Studio building placement: district-only refresh publishes new street corridors');
}

for (const n of notes) console.log('ok   ' + n);
const unique = [...new Set(fails)];
for (const f of unique.slice(0, 40)) console.log('FAIL ' + f);
if (unique.length > 40) console.log(`... and ${unique.length - 40} more`);
console.log(unique.length ? `${unique.length} problems` : 'World layout checks passed');
process.exit(unique.length ? 1 : 0);
