import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';

await import('./node-test-setup.mjs');
const T = await import('three');
const {OrbitControls} = await import('./vendor/OrbitControls.js');
const {createCameraDirector} = await import('./camera-director.js');
const {districtGroundPads} = await import('./district-layout.js');
const {createTerrain} = await import('./terrain.js');
const {createWorldBackdrop, SEA_LEVEL} = await import('./world-landscape.js');
const json = name => JSON.parse(readFileSync(new URL(name, import.meta.url), 'utf8'));
const scene = new T.Scene();
const topology = json('./physical-topology.json');
const terrain = createTerrain(scene, json('./campus-palette.json'), topology);
const camera = new T.OrthographicCamera(-100, 100, 50, -50, 0.1, 800);
const controls = new OrbitControls(camera);
const backdrop = createWorldBackdrop({scene, terrain, camera, controls});

test('holding Up from the Film Studio district view pans to Z=-300', () => {
  const savedWindow = globalThis.window, savedDocument = globalThis.document;
  globalThis.window = new EventTarget();
  globalThis.document = {activeElement: null, addEventListener() {}, removeEventListener() {}};
  try {
    let span = 94.5;
    const director = createCameraDirector({
      camera, controls, getSpan: () => span, setSpan: value => { span = value; },
      districtPads: districtGroundPads(topology)
    });
    director.flyTo({
      target: [-28.9, 52.4, -226.6], position: [-6.2, 108.8, -95.2], span
    }, {immediate: true});
    window.dispatchEvent(Object.assign(new Event('keydown'), {code: 'ArrowUp'}));
    for (let frame = 1; frame <= 120; frame++) director.update(frame * 1000 / 60);
    assert.equal(controls.target.z, -300);
  } finally {
    if (savedWindow === undefined) delete globalThis.window; else globalThis.window = savedWindow;
    if (savedDocument === undefined) delete globalThis.document; else globalThis.document = savedDocument;
  }
});

test('K87K snow fades into grass across several terrain cells', () => {
  for (const z of [-154, -147, -139]) {
    const positions = [], normals = [], colors = [];
    for (let x = -92; x <= -72; x += 0.25) {
      positions.push(x, terrain.height(x, z), z);
      normals.push(0, 1, 0);
      colors.push(1, 1, 1);
    }
    terrain.world.paint(positions, colors, normals, terrain.materials[0].color);
    const red = colors.filter((_, i) => i % 3 === 0);
    assert.ok(red[0] > 5 && red.at(-1) < 1.5, `snow or grass missing at z=${z}`);
    for (let i = 1; i < red.length; i++) {
      assert.ok(Math.abs(red[i] - red[i - 1]) < 0.4, `hard snow edge at x=${-92 + i * 0.25}, z=${z}`);
    }
  }
});

test('the river and coast share one surface and no terrain paint seam at the mouth', () => {
  const sea = backdrop.getObjectByName('world-sea');
  assert.equal(sea.position.y, SEA_LEVEL);
  assert.equal(scene.getObjectByName('river-only').visible, false);
  for (const offset of [0, 10]) {
    const positions = [], normals = [], colors = [];
    for (let x = 58; x <= 70; x += 0.25) {
      positions.push(x, offset ? SEA_LEVEL + 1 : SEA_LEVEL - 0.4, terrain.riverZ(x) + offset);
      colors.push(1, 1, 1);
      normals.push(0, 1, 0);
    }
    terrain.world.paint(positions, colors, normals, terrain.materials[0].color);
    for (let i = 3; i < colors.length; i++) {
      assert.ok(Math.abs(colors[i] - colors[i - 3]) < 0.12, `hard paint edge at x=${58 + Math.floor(i / 3) * 0.25}, offset=${offset}`);
    }
  }
});

test('the sandy bank stays clear of forest canopies', () => {
  assert.ok(terrain.world.onBeach(84, 167, SEA_LEVEL + 1.0));
  assert.ok(!terrain.world.onBeach(84, 167, SEA_LEVEL + 4));
  const matrix = new T.Matrix4(), center = new T.Vector3(), scale = new T.Vector3();
  let nearby = 0;
  for (const kind of ['conifer', 'round']) {
    const forests = [];
    backdrop.traverse(o => {
      if (o.isInstancedMesh && o.name?.startsWith('world-forest-' + kind) && !o.name.includes('-trunks')) {
        forests.push(o);
      }
    });
    for (const forest of forests) {
      for (let i = 0; i < forest.count; i++) {
        forest.getMatrixAt(i, matrix);
        center.setFromMatrixPosition(matrix);
        scale.setFromMatrixScale(matrix);
        if (center.x < 25 || center.x > 105 || Math.abs(center.z - terrain.riverZ(center.x)) > 50) continue;
        nearby++;
        const r = scale.x * 1.49;
        for (const [dx, dz] of [[0, 0], [r, 0], [-r, 0], [0, r], [0, -r]]) {
          const x = center.x + dx, z = center.z + dz;
          assert.ok(!terrain.world.onBeach(x, z, terrain.height(x, z)), `forest canopy on sand at (${x}, ${z})`);
        }
      }
    }
  }
  assert.ok(nearby > 0, 'the forest must still surround the mouth');
});

test('the right bank turns into the sea without a pointed shoulder', () => {
  // Widened sandy beach cove stays open water at x=58 for z=159..168, then curves smoothly out to sea without kinks
  for (let z = 159; z <= 168; z++) {
    assert.ok(terrain.height(58, z) < SEA_LEVEL, `expected open beach bay water at (58, ${z})`);
  }
  let previous;
  for (let z = 170; z <= 174; z++) {
    let x = 58;
    assert.ok(terrain.height(x, z) > SEA_LEVEL, `missing bank at z=${z}`);
    while (x < 78 && terrain.height(x, z) > SEA_LEVEL) x += 0.25;
    assert.ok(x < 78, `missing shoreline at z=${z}`);
    if (previous != null) assert.ok(Math.abs(x - previous) <= 1.75, `shoreline kinks at z=${z}`);
    previous = x;
  }
  for (let x = 50; x <= 85; x++) assert.ok(terrain.height(x, terrain.riverZ(x)) < SEA_LEVEL);
});
