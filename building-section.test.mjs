import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {register} from 'node:module';
import test from 'node:test';

const three = new URL('./vendor/three.module.js', import.meta.url).href;
register('data:text/javascript,' + encodeURIComponent(`export function resolve(s, c, next) { return s === 'three' ? {url: ${JSON.stringify(three)}, shortCircuit: true} : next(s, c); }`));
const T = await import('three');
const {aboveSlabCutAt, buildShell, planOf, sectionOf, STUB_H} = await import('./building-section.js');
const {approvedFloorsFor} = await import('./approved-floor-plans.js');
const {FLOOR_PLANS, approveSection, floorHoles, holedFloor} = await import('./floor-plans.js');
const {createArchitecture} = await import('./architecture.js');
const {insideFloor, slabEdgeGeometry} = await import('./floor-geometry.js');
const {CutawayAnimator} = await import('./cutaway-animator.js');

const perimeter = shell => shell.group.getObjectByName('cutaway-perimeter');
const positions = ({geometry}) => [...geometry.attributes.position.array.slice(0, geometry.drawRange.count * 3)];

test('Schedule pavilion keeps its exterior glazing but opens the view to a selected calendar tile', t => {
  globalThis.document = {createElement: () => ({getContext: () => ({fillRect() {}, fillText() {}})})};
  t.after(() => { delete globalThis.document; });
  const palette = JSON.parse(readFileSync(new URL('./campus-palette.json', import.meta.url)));
  const host = createArchitecture(palette).scheduleKiosk();
  const camera = new T.Vector3(0.60, 3.68, 10.52);
  const tile = new T.Vector3(0, 0.98, 1.85);
  const ray = new T.Raycaster(camera, tile.clone().sub(camera).normalize(), 0, camera.distanceTo(tile));

  host.updateMatrixWorld(true);
  const blockers = new Set(ray.intersectObject(host, true).map(hit => hit.object));
  assert.equal(blockers.size, 4, 'the door, glazing and upper plinth stay on the campus model');

  const shell = buildShell(host, 1, false);
  t.after(() => shell.dispose());
  shell.group.updateMatrixWorld(true);
  ray.layers.set(1);
  assert.deepEqual(ray.intersectObject(shell.group, true), [], 'the room has a clear view of the selected tile');
  assert.ok(shell.group.children.some(mesh => mesh.geometry.type === 'TorusGeometry'), 'the pavilion keeps its dome ribs');
});

test('unplanned cutaway grounds the player on the animated interior slab instead of the host', () => {
  const animator = Object.create(CutawayAnimator.prototype);
  animator.currentInspectedId = 'bld:facility:reserve';
  animator.room = {floors: [], floor: 0, section: {
    pos: new T.Vector3(10, 4, 20), rot: 0, gate: [0, 1],
    box: {x0: -4, x1: 4, z0: -5, z1: 5}
  }};
  const interior = animator.currentInterior = new T.Group();
  interior.userData.playerFloorOffsetY = 0.1;
  for (const y of [-7.7, -3.5]) {
    interior.position.y = y;
    const pose = animator.getPlayerRoomPose();
    assert.ok(Math.abs(pose.floorY - (y + 0.1)) < 1e-9);
    assert.equal(pose.pos.y, pose.floorY);
  }
  delete interior.userData.playerFloorOffsetY;
  assert.equal(animator.getPlayerRoomPose().floorY, 4.05);
});

test('Database Tầng 4 slab closes the exposed front and curtain-wall seams below the parquet', () => {
  const {slabOutline, slabDepth} = FLOOR_PLANS['bld:facility:supabase'][3];
  const rim = new T.Mesh(slabEdgeGeometry(slabOutline, slabDepth));
  for (const [origin, direction] of [
    [[3.8, -0.075, 3], [0, 0, -1]],
    [[-4.4, -0.075, 2.5], [1, 0, 0]],
  ]) {
    const ray = new T.Raycaster(new T.Vector3(...origin), new T.Vector3(...direction));
    assert.equal(ray.intersectObject(rim).length, 1);
  }
  rim.geometry.dispose();
  rim.material.dispose();
});

test('HQ ground floor spans the former seam between the two wings', () => {
  const [{outline}] = approvedFloorsFor('bld:facility:hq');
  assert.ok(insideFloor([0.85, -3], outline));
  assert.ok(!insideFloor([0.85, -6.2], outline));
});

test('HQ second-floor terrace has one podium surface beneath the slanted glazing', () => {
  const palette = JSON.parse(readFileSync(new URL('./campus-palette.json', import.meta.url)));
  const host = createArchitecture(palette).HQ();
  const shell = buildShell(host, 1);
  shell.group.updateMatrixWorld(true);
  const ray = new T.Raycaster(new T.Vector3(), new T.Vector3(0, -1, 0));
  ray.layers.set(1);
  for (const [x,z] of [[-8.90,1.20],[-7.10,2.00]]) {
    ray.ray.origin.set(x,5.58,z);
    const deck = ray.intersectObject(shell.group, true).filter(({point}) => Math.abs(point.y-5.55) < 0.001);
    assert.equal(deck.length, 1, 'only the podium closes the tower base');
  }
  shell.dispose();
});

test('HQ Tầng 2 cuts off the tower base trim but retains the fitted podium surface', () => {
  const palette = JSON.parse(readFileSync(new URL('./campus-palette.json', import.meta.url)));
  const host = createArchitecture(palette).HQ();
  host.userData.binding = {id:'bld:facility:hq'};
  host.scale.setScalar(16.3 / 27);
  host.position.set(9, 6.8, -5);
  host.rotation.y = Math.PI / 3;
  const section = sectionOf(host), floor = 1;
  const shell = buildShell(host, 1, true);
  shell.group.updateMatrixWorld(true);
  const deckY = host.localToWorld(new T.Vector3(0, 5.55, 0)).y;
  const towerCut = aboveSlabCutAt(section, floor);
  shell.setStub(section.floors[floor].y, towerCut);
  assert.equal(section.floors[floor].y, host.position.y + 3.4, 'the furnished floor stays at its authored height');
  assert.ok(towerCut < deckY, 'tower faces that begin on the podium are above their cut');

  const ray = new T.Raycaster(host.localToWorld(new T.Vector3(-7.3, 5.62, 2.38)), new T.Vector3(0, -1, 0));
  ray.layers.set(1);
  const hits = ray.intersectObject(shell.group, true);
  assert.ok(hits[0].point.y > deckY, 'the camera-side accent trim actually overlaps the podium');
  const [visible] = hits.filter(h => h.object.userData.clip.every(plane => plane.distanceToPoint(h.point) >= 0));
  assert.ok(Math.abs(visible.point.y - deckY) < 1e-5, 'the first surviving surface is the exposed slab');
  assert.ok(shell.planes.stub.constant > deckY, 'terrace details still use the regular cut');
  shell.dispose();
});

test('cutaway stops original massing at the floor and draws only the far exterior', () => {
  const host = new T.Group(), material = new T.MeshStandardMaterial();
  for (const x of [-1.1, 1.1]) {
    const mesh = new T.Mesh(new T.BoxGeometry(2.4, 3, 4), material);
    mesh.position.set(x, 1.5, 0);
    host.add(mesh);
  }
  const outline = [[[-2,-2], [2,-2], [2,2], [-2,2]], [[-0.2,-1], [0.2,-1], [0.2,1], [-0.2,1]]];
  const section = {pos: new T.Vector3(), rot: 0, plans: [], floors: [{y: 1, top: 3, layout: {outline}}]};
  const shell = buildShell(host, 1);
  assert.equal(STUB_H, 0);
  shell.planes.stub.constant = section.floors[0].y + STUB_H;
  shell.planes.cut.constant = 2.94;
  shell.showPerimeter(section, 0, new T.Vector3(0, 0, -1));
  const wall = perimeter(shell);
  assert.equal(shell.group.children.length, host.children.length + 1);
  for (const clone of shell.group.children.filter(m => m !== wall)) {
    assert.deepEqual(clone.userData.clip, [shell.planes.stub]);
    assert.ok(clone.userData.clip[0].distanceToPoint(new T.Vector3(0, 1.001, 0)) < 0);
  }
  assert.equal(wall.position.y, 1);
  assert.deepEqual(new Set(positions(wall).filter((_, i) => i % 3 === 2)), new Set([-2]));
  shell.showPerimeter(section, 0, new T.Vector3(0, 0, 1));
  assert.deepEqual(new Set(positions(wall).filter((_, i) => i % 3 === 2)), new Set([2]));
  shell.dispose();
});

test('measured circular floor keeps one far arc without a window-sized opening', () => {
  const host = new T.Group(), mat = new T.MeshStandardMaterial();
  const body = new T.Mesh(new T.CylinderGeometry(4, 4, 3, 64), mat);
  body.position.y = 1.5;
  host.add(body);
  const prop = new T.Mesh(new T.CylinderGeometry(0.45, 0.45, 1), mat);
  prop.position.set(1, 0.5, 1);
  host.add(prop);
  const section = sectionOf(host), plan = planOf(section, 0);
  assert.equal(plan.outline.length, 1);
  const aboveProp = new T.Raycaster(new T.Vector3(1, 1, 1), new T.Vector3(0, -1, 0));
  assert.ok(aboveProp.intersectObject(new T.Mesh(plan.geometry, mat)).length);
  const shell = buildShell(host, 1);
  shell.showPerimeter(section, 0, new T.Vector3(0, 0, -1));
  const p = positions(perimeter(shell));
  const segments = Array.from({length: p.length / 18}, (_, i) => p.slice(i * 18, i * 18 + 6));
  assert.ok(segments.length > 4);
  for (const [a, , az, b, , bz] of segments) {
    assert.ok(az <= 0 && bz <= 0);
    assert.ok(Math.abs(Math.hypot(a, az) - 4) < 0.45 && Math.abs(Math.hypot(b, bz) - 4) < 0.45);
  }
  assert.ok(Math.min(...segments.flatMap(p => [p[0], p[3]])) < -3.7);
  assert.ok(Math.max(...segments.flatMap(p => [p[0], p[3]])) > 3.7);
  shell.dispose();
});

function fittedHermes(edit = () => {}) {
  const read = name => JSON.parse(readFileSync(new URL(name, import.meta.url), 'utf8'));
  const {buildings, grades} = read('./physical-topology.json');
  const binding = buildings.find(b => b.id === 'bld:facility:hermes');
  const architecture = createArchitecture(read('./campus-palette.json'));
  const lab = architecture.hermesLab();
  edit(lab);
  const {group: host} = architecture.fit(lab, binding.grade, grades);
  host.position.fromArray(binding.position);
  host.userData.binding = binding;
  return host;
}

test('Hermes Tầng 2 parquet spans the footprint of the exterior robot arm', () => {
  const host = fittedHermes();
  const section = approveSection(sectionOf(host), host.userData.binding.id);
  const plan = planOf(section, 1);
  const floor = new T.Mesh(holedFloor(plan.geometry, floorHoles(section.approved[1], true)));
  const down = new T.Vector3(0, -1, 0);
  for (const [x, z] of [[-1.8, 2.2], [-1.5, 1.9]]) {
    const ray = new T.Raycaster(new T.Vector3(x, 1, z), down);
    assert.equal(ray.intersectObject(floor).length, 1, `missing or overlapping parquet at ${x}, ${z}`);
  }

  const upperShell = host.children.find(m => m.geometry?.parameters?.radiusTop === 3.4);
  const center = upperShell.getWorldPosition(new T.Vector3()).sub(section.pos);
  const radius = upperShell.geometry.parameters.radiusTop * upperShell.getWorldScale(new T.Vector3()).x;
  for (let i = 0; i < 64; i++) {
    const angle = (i + 0.5) * Math.PI / 32;
    const x = center.x + (radius + 0.12) * Math.sin(angle);
    const z = center.z + (radius + 0.12) * Math.cos(angle);
    const ray = new T.Raycaster(new T.Vector3(x, 1, z), down);
    assert.equal(ray.intersectObject(floor).length, 1, `parquet does not cover the shell rim at ${x}, ${z}`);
  }
  floor.geometry.dispose();
  floor.material.dispose();

  const shell = buildShell(host, 1);
  shell.group.updateMatrixWorld(true);
  const edge = new T.Raycaster(new T.Vector3(section.pos.x - 2.3, section.floors[1].top, section.pos.z + 1.85), down);
  edge.layers.set(1);
  const [slab, underside] = edge.intersectObject(shell.group).filter(h => h.point.y <= section.floors[1].y);
  assert.ok(slab.point.y - underside.point.y > 0.001, 'exposed slab edge and shell underside must not be coplanar');
  shell.dispose();
});

test('Hermes Tầng 2 parquet and perimeter follow Studio moves and scaling of the shell and glass', () => {
  const host = fittedHermes(lab => {
    for (const mesh of lab.children.filter(m => [3.4, 3.45].includes(m.geometry?.parameters?.radiusTop))) {
      mesh.position.x += 0.8;
      mesh.scale.x = 1.12;
      mesh.scale.z = 0.85;
    }
  });
  const section = approveSection(sectionOf(host), host.userData.binding.id);
  const plan = planOf(section, 1);
  const floor = new T.Mesh(holedFloor(plan.geometry, floorHoles(section.approved[1], true)));
  const shell = host.children.find(m => m.geometry?.parameters?.radiusTop === 3.4);
  const center = shell.getWorldPosition(new T.Vector3()).sub(section.pos);
  const scale = shell.getWorldScale(new T.Vector3());
  const edgeX = center.x + shell.geometry.parameters.radiusTop * scale.x;
  const outerX = Math.max(...plan.outline[0].map(([x]) => x));
  assert.ok(outerX > edgeX + 0.15 && outerX < edgeX + 0.17, 'wall follows the translated and widened shell');
  const ray = new T.Raycaster(new T.Vector3(edgeX, 1, center.z), new T.Vector3(0, -1, 0));
  assert.equal(ray.intersectObject(floor).length, 1, 'parquet covers the moved shell rim');
  floor.geometry.dispose();
  floor.material.dispose();
});

test('Hermes Tầng 2 parquet and perimeter do not widen with raised glass alone', () => {
  const normal = fittedHermes();
  const widened = fittedHermes(lab => {
    const glass = lab.children.find(m => m.userData.glazedShell && m.geometry?.parameters?.radiusTop === 3.45);
    glass.scale.x = 1.3;
  });
  const outline = host => planOf(approveSection(sectionOf(host), host.userData.binding.id), 1).outline;
  assert.deepEqual(outline(widened), outline(normal));
});

test('far wall keeps its glazing, but the same pane disappears on the camera side', () => {
  const host = new T.Group(), pane = new T.Mesh(new T.PlaneGeometry(2, 1), new T.MeshStandardMaterial());
  pane.position.set(0, 2, -2);
  pane.userData.windowPane = {alongX: true};
  host.add(pane);
  const outline = [[[-2,-2], [2,-2], [2,2], [-2,2]]];
  const section = {pos: new T.Vector3(), rot: 0, plans: [], floors: [{y: 1, top: 3, layout: {outline}}]};
  const shell = buildShell(host, 1), wall = perimeter(shell);
  shell.showPerimeter(section, 0, new T.Vector3(0, 0, -1));
  const glazing = wall.geometry.groups.find(g => g.materialIndex === 1);
  assert.equal(glazing.count, 6);
  assert.ok(wall.material[1].transparent);
  const glass = positions(wall).slice(glazing.start * 3);
  assert.deepEqual(new Set(glass.filter((_, i) => i % 3 === 1)), new Set([0.5, 1.5]));
  shell.showPerimeter(section, 0, new T.Vector3(0, 0, 1));
  assert.ok(wall.geometry.groups.every(g => g.materialIndex !== 1));
  shell.dispose();
});

test('curtain wall mullions and transom occupy only strips inside the far glazing', () => {
  const host = new T.Group(), pane = new T.Mesh(new T.PlaneGeometry(5.4, 2.6), new T.MeshStandardMaterial());
  pane.position.set(0, 1.5, -2);
  pane.userData.windowPane = {alongX: true};
  host.add(pane);
  const outline = [[[-3,-2], [3,-2], [3,2], [-3,2]]];
  const section = {pos: new T.Vector3(), rot: 0, plans: [], floors: [{y: 0, top: 3, layout: {outline}}]};
  const shell = buildShell(host, 1), wall = perimeter(shell);
  const materialAt = (x, y) => {
    const ray = new T.Raycaster(new T.Vector3(x, y, 0), new T.Vector3(0, 0, -1));
    ray.layers.set(1);
    return ray.intersectObject(wall)[0]?.face.materialIndex;
  };
  shell.showPerimeter(section, 0, new T.Vector3(0, 0, -1));
  for (const x of [-1.35, 0, 1.35]) {
    assert.equal(materialAt(x, 0.9), 2);
    assert.equal(materialAt(x + 0.06, 0.9), 1);
  }
  assert.equal(materialAt(0.65, 1.5), 2);
  assert.equal(materialAt(0.65, 1.56), 1);
  assert.equal(materialAt(2.85, 1.5), 0);
  assert.equal(materialAt(0, 2.9), 0);
  assert.deepEqual(wall.material[2].clippingPlanes, wall.material[1].clippingPlanes);

  shell.showPerimeter(section, 0, new T.Vector3(0, 0, 1));
  assert.ok(wall.geometry.groups.every(g => g.materialIndex === 0));
  shell.dispose();
});

test('transoms align across chamfered glazing with different sill and head heights', () => {
  const host = new T.Group(), mat = new T.MeshStandardMaterial();
  const rear = new T.Mesh(new T.PlaneGeometry(5, 2.8), mat);
  rear.position.set(-0.5, 1.5, -2);
  const chamfer = new T.Mesh(new T.PlaneGeometry(Math.SQRT2, 2), mat);
  chamfer.position.set(2.5, 1.9, -1.5);
  chamfer.rotation.y = -Math.PI / 4;
  for (const pane of [rear, chamfer]) {
    pane.userData.windowPane = {alongX: true};
    host.add(pane);
  }
  const outline = [[[-3,-2], [2,-2], [3,-1], [3,2], [-3,2]]];
  const section = {pos: new T.Vector3(), rot: 0, plans: [], floors: [{y: 0, top: 3, layout: {outline}}]};
  const shell = buildShell(host, 1), wall = perimeter(shell);
  const materialAt = (x, y) => {
    const ray = new T.Raycaster(new T.Vector3(x, y, 0), new T.Vector3(0, 0, -1));
    ray.layers.set(1);
    return ray.intersectObject(wall)[0]?.face.materialIndex;
  };
  shell.showPerimeter(section, 0, new T.Vector3(0, 0, -1));
  for (const x of [1.98, 2.02]) {
    assert.equal(materialAt(x, 1.5), 2);
    assert.equal(materialAt(x, 1.56), 2);
  }
  for (const x of [1.9, 2.1]) {
    assert.equal(materialAt(x, 1.5), 2);
    assert.equal(materialAt(x, 1.56), 1);
    assert.equal(materialAt(x, 1.9), 1);
  }
  shell.dispose();
});

test('a merged circular glazing band survives in the measured far perimeter', () => {
  const host = new T.Group(), mat = new T.MeshStandardMaterial();
  const body = new T.Mesh(new T.CylinderGeometry(4, 4, 3, 64), mat);
  body.position.y = 1.5;
  const band = new T.Mesh(new T.CylinderGeometry(4.05, 4.05, 1, 64).toNonIndexed(), mat);
  band.position.y = 1.5;
  band.userData.windowPanes = [{start: 0, count: band.geometry.attributes.position.count, shell: true}];
  host.add(body, band);
  const section = sectionOf(host), shell = buildShell(host, 1), wall = perimeter(shell);
  shell.showPerimeter(section, 0, new T.Vector3(0, 0, -1));
  const glazing = wall.geometry.groups.find(g => g.materialIndex === 1);
  assert.ok(glazing.count > 6);
  const glass = positions(wall).slice(glazing.start * 3);
  assert.ok(glass.filter((_, i) => i % 3 === 2).every(z => z <= 0));
  assert.deepEqual(new Set(glass.filter((_, i) => i % 3 === 1)), new Set([1, 2]));
  shell.dispose();
});

test('HQ upper floors slant both the left wall and the rear wall left edge to match the tower', () => {
  const read = name => JSON.parse(readFileSync(new URL(name, import.meta.url), 'utf8'));
  const {buildings, grades} = read('./physical-topology.json');
  const binding = buildings.find(b => b.id === 'bld:facility:hq');
  const architecture = createArchitecture(read('./campus-palette.json'));
  const raw = architecture.HQ();
  for (const m of raw.children) {
    if (m.isMesh && m.geometry?.attributes?.position) {
      const p = m.geometry.attributes.position;
      for (let i = 0; i < p.count; i++) if (p.getY(i) > 5.55) p.setY(i, 5.55 + (p.getY(i) - 5.55) * 0.86);
      m.geometry.computeVertexNormals();
    }
  }
  const {group: host} = architecture.fit(raw, binding.grade, grades);
  host.userData.binding = binding;
  const section = sectionOf(host), shell = buildShell(host, 1), wall = perimeter(shell);
  for (const floorIdx of [1, 2]) {
    const layout = section.floors[floorIdx].layout;
    assert.ok(layout.leftSlope, `HQ floor ${floorIdx + 1} must define leftSlope`);
    shell.showPerimeter(section, floorIdx, new T.Vector3(-0.35, 0, -1));
    const verts = positions(wall);
    let minBotX = Infinity, minTopX = Infinity, maxY = 0;
    for (let i = 0; i < verts.length; i += 3) maxY = Math.max(maxY, verts[i + 1]);
    for (let i = 0; i < verts.length; i += 3) {
      const x = verts[i], y = verts[i + 1];
      if (y < 0.05) minBotX = Math.min(minBotX, x);
      if (y > maxY - 0.05) minTopX = Math.min(minTopX, x);
      const expectedMin = layout.leftSlope.x + layout.leftSlope.dxDy * y;
      assert.ok(x >= expectedMin - 0.02, `floor ${floorIdx + 1} vertex (${x.toFixed(3)}, ${y.toFixed(3)}) juts outside left slope ${expectedMin.toFixed(3)}`);
    }
    assert.ok(Math.abs(minBotX - layout.leftSlope.x) < 0.02, `floor ${floorIdx + 1} bottom-left aligns with outline`);
    assert.ok(minTopX - minBotX > 0.7, `floor ${floorIdx + 1} top-left leans inward along the tower slope`);
  }
  shell.dispose();
});
