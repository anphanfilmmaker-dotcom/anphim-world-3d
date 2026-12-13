import assert from 'node:assert/strict';
import {existsSync, readFileSync} from 'node:fs';
import {register} from 'node:module';
import test from 'node:test';

const three = new URL('./vendor/three.module.js', import.meta.url).href;
register('data:text/javascript,' + encodeURIComponent(`export function resolve(s, c, next) { return s === 'three' ? {url: ${JSON.stringify(three)}, shortCircuit: true} : next(s, c); }`));
const T = await import(three);
const {createCampusGreenery} = await import('./campus-greenery.js');
const {createCozyNature} = await import('./cozy-nature.js');
const {createRoads} = await import('./roads.js');
const {createTerrain} = await import('./terrain.js');
const {createCampusCirculation} = await import('./circulation.js');
const json = name => JSON.parse(readFileSync(new URL(name, import.meta.url), 'utf8'));

async function plan() {
  const scene = new T.Scene();
  const L = json('./physical-topology.json');
  const palette = json('./campus-palette.json');
  const terrain = createTerrain(scene, palette, L);
  const roads = await createRoads(scene, palette, L, terrain, null, {});
  const circulation = createCampusCirculation(roads, L);
  const report = {};
  const registry = {
    load: async url => {
      assert.ok(existsSync(new URL(url, import.meta.url)), url);
      const model = new T.Group();
      model.add(
        new T.Mesh(new T.BoxGeometry(.72, 1, .72).translate(0, 1.5, 0), new T.MeshStandardMaterial({color: '#65aa43'})),
        new T.Mesh(new T.BoxGeometry(.2, 1, .2).translate(0, .5, 0), new T.MeshStandardMaterial({color: '#7d5336'}))
      );
      return model;
    }
  };
  const {group: cozy} = createCozyNature(scene, terrain, L, circulation);
  globalThis.document = {createElement: () => ({getContext: () => ({fillRect() {}, fillText() {}})})};
  try {
    await createCampusGreenery(scene, L, terrain, roads, null, report, circulation, registry);
  } finally {
    delete globalThis.document;
  }
  const canopy = scene.getObjectByName('campus-greenery-canopy-layer');
  const planting = canopy.children.map(mesh => [mesh.name, mesh.instanceMatrix.array]);
  return {greenery: report.greenery, canopy, cozy, circulation, planting};
}

test('campus planting forms a repeatable belt, groves and avenues with catalog trees clear of circulation', async () => {
  const {greenery, canopy, cozy, circulation, planting} = await plan();
  assert.ok(greenery.zones.belt >= 35);
  assert.ok(greenery.zones.grove >= 12);
  assert.ok(greenery.zones.avenue >= 10);
  assert.ok(greenery.pathShrubs >= 10);
  assert.ok(greenery.zones.frontEdge >= 8);
  assert.ok(greenery.zones.entrance >= 2, JSON.stringify(greenery.zones));
  for (const trees of [canopy.children, cozy.children.filter(mesh => mesh.name.startsWith('cozy-hero-'))]) {
    for (const mesh of trees) {
      const colors = mesh.geometry.attributes.color;
      let greenVertices = 0;
      for (let i = 0; i < colors.count; i++) {
        const r = colors.getX(i), g = colors.getY(i), b = colors.getZ(i);
        if (g > r && g > b) greenVertices++;
      }
      assert.ok(greenVertices >= colors.count / 2, mesh.name);
    }
  }
  const frontWings = new Set();
  for (const kind of ['oak', 'conifer']) {
    const batches = canopy.children.filter(mesh => mesh.name === `greenery:${kind}|true`);
    assert.equal(batches.length, 1);
    assert.equal(batches[0].geometry.attributes.position.count, 72);
  }
  canopy.traverse(o => {
    if (!o.isInstancedMesh) return;
    const m = new T.Matrix4();
    for (let i = 0; i < o.count; i++) {
      o.getMatrixAt(i, m);
      const {x, z} = new T.Vector3().setFromMatrixPosition(m);
      const libraryTree = /^greenery:(oak|conifer)\|/.test(o.name);
      const radius = libraryTree ? .72 * Math.SQRT2 * new T.Vector3().setFromMatrixScale(m).x / 4 : 1;
      assert.ok(circulation.clear(x, z, radius - 1e-5));
      assert.ok(!(Math.abs(x) < 12.5 + radius - 1e-5 && z > 2 && z < 36));
      if (Math.abs(x) >= 15.5 && Math.abs(x) < 50 && z > 25 && z < 49) frontWings.add(Math.sign(x));
    }
  });
  assert.deepEqual(frontWings, new Set([-1, 1]));
  const again = await plan();
  assert.deepEqual(again.greenery, greenery);
  assert.deepEqual(again.planting, planting);
});
