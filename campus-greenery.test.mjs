import assert from 'node:assert/strict';
import {existsSync, readFileSync} from 'node:fs';
import test from 'node:test';

await import('./node-test-setup.mjs');
const T = await import('three');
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
  let ezTreePlacements = [];
  const prevDoc = globalThis.document;
  try {
    const res = await createCampusGreenery(scene, L, terrain, roads, null, report, circulation, registry);
    ezTreePlacements = res.ezTreePlacements || [];
  } finally {
    globalThis.document = prevDoc;
  }
  const canopy = scene.getObjectByName('campus-greenery-canopy-layer');
  const planting = canopy.children.map(mesh => [mesh.name, mesh.instanceMatrix.array]);
  return {greenery: report.greenery, canopy, cozy, circulation, planting, ezTreePlacements};
}

test('campus planting forms curated groves & repeatable ez-tree placements clear of circulation', async () => {
  const {greenery, cozy, circulation, planting, ezTreePlacements} = await plan();
  assert.ok(greenery.zones.grove >= 4, `expected curated pocket groves, got ${JSON.stringify(greenery.zones)}`);
  assert.ok(ezTreePlacements.length >= 10, `expected >=10 ez-tree placements, got ${ezTreePlacements.length}`);
  for (const mesh of cozy.children.filter(mesh => mesh.name.startsWith('cozy-hero-'))) {
    const colors = mesh.geometry.attributes.color;
    let greenVertices = 0;
    for (let i = 0; i < colors.count; i++) {
      const r = colors.getX(i), g = colors.getY(i), b = colors.getZ(i);
      if (g > r && g > b) greenVertices++;
    }
    assert.ok(greenVertices >= colors.count / 2, mesh.name);
  }
  for (const pt of ezTreePlacements) {
    assert.ok(Number.isFinite(pt.x) && Number.isFinite(pt.z), 'valid ez-tree coords');
    assert.ok(circulation.clear(pt.x, pt.z, 0.8), `ez-tree at (${pt.x.toFixed(1)},${pt.z.toFixed(1)}) overlaps circulation`);
    assert.ok(!(Math.abs(pt.x) < 12.5 && pt.z > 2 && pt.z < 36), 'ez-tree keeps HQ central sightline clear');
  }
  const again = await plan();
  assert.deepEqual(again.greenery, greenery);
  assert.deepEqual(again.planting, planting);
  assert.deepEqual(again.ezTreePlacements, ezTreePlacements);
});
