import assert from 'node:assert/strict';
import test from 'node:test';

await import('./node-test-setup.mjs');
const T = await import('three');
const {createStateVisuals} = await import('./state-visuals.js');
const {createCirculation} = await import('./circulation.js');

function fixture(t, circulation, height = 8) {
  const ctx = new Proxy({measureText: () => ({width: 1})}, {get: (o, key) => o[key] ?? (() => {})});
  const prevDoc = globalThis.document;
  globalThis.document = {createElement: () => ({getContext: () => ctx})};
  t.after(() => { globalThis.document = prevDoc; });
  const scene = new T.Scene(), building = new T.Group();
  const body = new T.Mesh(new T.BoxGeometry(8, height, 6), new T.MeshStandardMaterial());
  building.add(body);
  body.position.y = height / 2;
  building.userData.binding = {id: 'site', kind: 'project'};
  scene.add(building);
  const dataConnector = {
    getProject: () => ({}),
    getProjectState: () => ({mode: 'paused', progress: 33, overdueDays: 0, missingDocs: 0}),
    subscribe: () => () => {},
    getMissionCounts: () => new Map(),
    getSystems: () => []
  };
  const visuals = createStateVisuals({scene, renderer: {}, buildingObjects: new Map([['site', building]]), dataConnector, circulation});
  const overlay = () => scene.getObjectByName('state:site');
  return {body, building, overlay, visuals};
}

function boxes(root, name) {
  const mesh = root.getObjectByName(name);
  const matrix = new T.Matrix4(), position = new T.Vector3(), rotation = new T.Quaternion(), size = new T.Vector3();
  const mats = mesh.userData?.boxMatrices;
  if (Array.isArray(mats)) {
    return mats.map(m => {
      m.decompose(position, rotation, size);
      return {x: position.x, y: position.y, z: position.z, w: size.x, h: size.y, d: size.z};
    });
  }
  return Array.from({length: mesh.count}, (_, i) => {
    mesh.getMatrixAt(i, matrix);
    matrix.decompose(position, rotation, size);
    return {x: position.x, y: position.y, z: position.z, w: size.x, h: size.y, d: size.z};
  });
}

test('a route crossing one bay leaves headroom below all four scaffold faces', t => {
  const circulation = createCirculation();
  circulation.walkRevision = () => 0;
  circulation.zone('walk').path([[0, 1], [0, 6]], 1.5);
  const {overlay, body} = fixture(t, circulation);
  const tubes = boxes(overlay(), 'scaffold-tubes');
  const planks = boxes(overlay(), 'scaffold-planks');
  const facing = p => p.z > 3;
  assert.ok(tubes.some(p => facing(p) && p.w > 8 && p.y > 4.5), 'front upper rail spans the entrance');
  assert.ok(tubes.some(p => p.z < -3 && p.w > 8 && p.y > 4.5), 'back upper rail remains');
  for (const side of [-1, 1]) assert.ok(tubes.some(p => side * p.x > 4 && p.d > 6 && p.y > 4.5), 'side upper rail remains');
  assert.ok(planks.some(p => facing(p) && p.y < 4.5 && Math.abs(p.x) > 1), 'clear front bays extend below the portal');
  assert.ok(planks.filter(p => facing(p) && Math.abs(p.x) - p.w / 2 < 0.75)
    .every(p => p.y - p.h / 2 >= 4.6), 'the portal reserves clearance for raised paving');
  assert.ok(Math.abs(body.material.clippingPlanes[0].constant - 2.64) < 1e-5, 'built height remains tied to progress');
  assert.equal(overlay().children[0].children.filter(o => o.material?.map?.image?.width === 1024).length, 2);
});

test('editing a walkway or building rebuilds the scaffold without losing headroom', t => {
  const circulation = createCirculation();
  let revision = 0;
  circulation.walkRevision = () => revision;
  const {building, overlay, visuals} = fixture(t, circulation, 4);
  const old = overlay();
  circulation.zone('walk').path([[-5, 3.32], [5, 3.32]], 1.0);
  revision++;
  visuals.tick(0);
  assert.notEqual(overlay(), old);
  const planks = boxes(overlay(), 'scaffold-planks').filter(p => p.z > 3);
  assert.ok(planks.length >= 2, 'protected front still has a visible upper grid');
  assert.ok(planks.every(p => p.y - p.h / 2 >= 4.6), 'the full front remains open below the scaffold');

  building.scale.setScalar(0.75);
  circulation.remove('walk');
  circulation.zone('walk').path([[-5, 3.32 * 0.75], [5, 3.32 * 0.75]], 1.0);
  revision++;
  visuals.tick(0);
  const scaledPlanks = boxes(overlay(), 'scaffold-planks').filter(p => p.z > 3);
  assert.ok(scaledPlanks.length >= 2, 'protected front is still visible after scaling');
  assert.ok(scaledPlanks.every(p => (p.y - p.h / 2) * overlay().scale.y >= 4.6), 'world-space headroom is preserved');
});
