import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import * as THREE from './vendor/three.module.js';

const source = readFileSync(new URL('./building-studio.html', import.meta.url), 'utf8');
const functions = ['tagBuildingParts', 'getStudioSaveData'].map(name =>
  source.match(new RegExp(`^    function ${name}\\([^\\n]*\\n[\\s\\S]*?^    }`, 'm'))[0]
);

test('Building Studio saves parts edited only by rotation on any axis', () => {
  const currentBuildingGroup = new THREE.Group();
  const meshes = Array.from({ length: 4 }, () => new THREE.Mesh());
  currentBuildingGroup.add(...meshes);
  meshes.forEach(mesh => mesh.rotation.set(0.1, 0.2, 0.3));

  const { tagBuildingParts, getStudioSaveData } = runInNewContext(
    functions.join('\n') + '\n({ tagBuildingParts, getStudioSaveData })',
    {
      THREE, currentBuildingGroup, currentBuildingType: 'hq', state: {},
      currentDeletedPartIds: new Set(), deletedHistory: [],
      getFriendlyPartName: mesh => mesh.userData.partId
    }
  );
  tagBuildingParts(currentBuildingGroup, 'hq');
  meshes[0].rotation.x = 0.5;
  meshes[1].rotation.y = 0.5;
  meshes[2].rotation.z = 0.5;

  const { modifiedParts } = JSON.parse(JSON.stringify(getStudioSaveData()));
  assert.deepEqual(modifiedParts.map(({ partId, rotation }) => ({ partId, rotation })), [
    { partId: 'hq_part_0', rotation: { x: 0.5, y: 0.2, z: 0.3 } },
    { partId: 'hq_part_1', rotation: { x: 0.1, y: 0.5, z: 0.3 } },
    { partId: 'hq_part_2', rotation: { x: 0.1, y: 0.2, z: 0.5 } }
  ]);
});

const studioFunctions = [
  'tagBuildingParts', 'buildAuthenticBuilding', 'updateSceneBuilding', 'applyDeletedPartsFilter',
  'getStudioSaveData', 'saveStudioConfig', 'preloadSavedState', 'applyStudioSaveData', 'isValidStudioImport'
].map(name => source.match(new RegExp(`^    (?:async )?function ${name}\\([^\\n]*\\n[\\s\\S]*?^    }`, 'm'))[0]);
const importHandler = source.match(/^    document\.getElementById\('file-import-json'\)\.onchange = [\s\S]*?^    };/m)[0];

function fixture(config) {
  const noop = () => {};
  const fields = new Map();
  const writes = [];
  const toasts = [];
  const alerts = [];
  const context = {
    THREE, canSaveStudio: true, scene: new THREE.Scene(),
    currentBuildingType: 'hq', currentBuildingGroup: null,
    currentDeletedPartIds: new Set(), deletedHistory: [],
    staticBuildingConfigs: config ? { hq: config } : {},
    state: { glassColor: '#2D8781', accentColor: '#ED8038', toggles: { solar: true }, towerScale: 1, podiumScale: 1 },
    document: {
      getElementById(id) {
        if (!fields.has(id)) fields.set(id, {});
        return fields.get(id);
      },
      querySelectorAll: () => []
    },
    P: { colors: {} },
    createArchitecture(palette) {
      return { HQ() {
        const group = new THREE.Group();
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(2, 1, 1), new THREE.MeshBasicMaterial());
        mesh.material.color.set(palette.colors.referenceGlass);
        group.add(mesh);
        const solar = new THREE.Group();
        solar.userData.toggleKey = 'solar';
        group.add(solar);
        return group;
      } };
    },
    FileReader: class {
      readAsText(file) { this.onload({ target: { result: file } }); }
    },
    fetch: async (_url, { body }) => {
      writes.push(JSON.parse(body));
      return { status: 204 };
    },
    localStorage: { removeItem: noop },
    deselectPart: noop, measureDimensions: noop, applyWireframe: noop,
    renderComponentToggles: noop, getFriendlyPartName: () => 'Test part',
    showToast: message => toasts.push(message), alert: message => alerts.push(message)
  };
  const studio = runInNewContext(`${studioFunctions.join('\n')}\n${importHandler}
    ({ updateSceneBuilding, saveStudioConfig })`, context);
  studio.updateSceneBuilding();
  return {
    save: studio.saveStudioConfig,
    importJSON(data) {
      const input = fields.get('file-import-json');
      input.files = [JSON.stringify(data)];
      input.value = 'config.json';
      input.onchange({ target: input });
    },
    mesh: () => context.currentBuildingGroup.children[0],
    solar: () => context.currentBuildingGroup.children[1],
    fields,
    writes,
    toasts,
    alerts,
    deletedHistory: context.deletedHistory,
    deletedPartIds: context.currentDeletedPartIds
  };
}

test('saving a rotation-only edit restores the rotation when Building Studio reloads', async () => {
  const studio = fixture();
  studio.mesh().rotation.y = Math.PI / 2;
  await studio.save();

  const [{ data }] = studio.writes;
  assert.equal(data.modifiedParts.find(part => part.partId === 'hq_part_0')?.rotation.y, 1.571);
  const reloaded = fixture(data);
  assert.equal(reloaded.mesh().rotation.y, 1.571);
  assert.deepEqual(reloaded.mesh().position.toArray(), [0, 0, 0]);
  assert.deepEqual(reloaded.mesh().scale.toArray(), [1, 1, 1]);
});

test('JSON import applies and saves settings before reload', () => {
  const studio = fixture();
  const imported = {
    buildingType: 'hq',
    version: 3,
    colors: { glassColor: '#38bdf8', accentColor: '#E0B542' },
    toggles: { solar: false },
    scales: { towerScale: 1.2, podiumScale: 0.9 },
    modifiedParts: [{ partId: 'hq_part_0', position: { x: 2, y: 0, z: 0 } }]
  };
  studio.importJSON(imported);
  assert.equal(studio.fields.get('file-import-json').value, '');

  const [{ data }] = studio.writes;
  assert.deepEqual(data.colors, imported.colors);
  assert.deepEqual(data.toggles, imported.toggles);
  assert.deepEqual(data.scales, imported.scales);
  const reloaded = fixture(data);
  for (const view of [studio, reloaded]) {
    assert.equal(view.mesh().material.color.getHexString(), '38bdf8');
    assert.equal(view.mesh().position.x, 2);
    assert.equal(view.solar().visible, false);
    assert.equal(view.fields.get('lbl-tower-scale').textContent, '120 %');
    assert.equal(view.fields.get('lbl-podium-scale').textContent, '90 %');
  }
});

test('importing another building’s JSON does not overwrite the active building', () => {
  const studio = fixture({
    buildingType: 'hq',
    version: 3,
    modifiedParts: [{ partId: 'hq_part_0', rotation: { x: 0, y: 1, z: 0 } }]
  });

  studio.importJSON({
    buildingType: 'bank',
    version: 3,
    colors: { glassColor: '#38bdf8' },
    modifiedParts: [{ partId: 'bank_part_0', rotation: { x: 1, y: 0, z: 0 } }]
  });

  assert.equal(studio.fields.get('file-import-json').value, '');
  assert.equal(studio.writes.length, 0);
  assert.equal(studio.mesh().rotation.y, 1);
  assert.equal(studio.mesh().material.color.getHexString(), '2d8781');
  assert.match(studio.toasts.at(-1), /bank.*hq/);
});

test('rejecting malformed JSON config preserves unsaved edits and delete undo history', () => {
  const studio = fixture();
  const mesh = studio.mesh();
  mesh.rotation.y = 1;
  const deletion = [{ partId: 'hq_part_1' }];
  studio.deletedHistory.push(deletion);
  studio.deletedPartIds.add('hq_part_1');

  studio.importJSON({
    buildingType: 'hq',
    version: 3,
    colors: { glassColor: '#38bdf8' },
    modifiedParts: [null]
  });

  assert.deepEqual(studio.alerts, ['File JSON không hợp lệ!']);
  assert.equal(studio.mesh(), mesh);
  assert.equal(mesh.rotation.y, 1);
  assert.equal(mesh.material.color.getHexString(), '2d8781');
  assert.equal(studio.deletedHistory.at(-1), deletion);
  assert.deepEqual([...studio.deletedPartIds], ['hq_part_1']);
  assert.equal(studio.writes.length, 0);
});
