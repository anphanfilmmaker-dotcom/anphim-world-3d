import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

await import('./node-test-setup.mjs');
const THREE = await import('three');
const source = readFileSync(new URL('./building-studio.html', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const { createArchitecture } = await import('./architecture.js');
const { OrbitControls } = await import('./vendor/OrbitControls.js');
const { normalizeCornerRadii, hasCornerRounding } = await import('./part-corner-round.js');

test('Front, Back, and Side presets fit the whole HQ and release their framing for other presets', () => {
  const palette = JSON.parse(readFileSync(new URL('./campus-palette.json', import.meta.url), 'utf8'));
  const currentBuildingGroup = createArchitecture(palette).HQ();
  const bounds = new THREE.Box3().setFromObject(currentBuildingGroup);
  const window = { innerWidth: 1366, innerHeight: 900 };
  const camera = new THREE.PerspectiveCamera(38, window.innerWidth / window.innerHeight, 0.5, 500);
  camera.position.set(52, 36, 62);
  const controls = new OrbitControls(camera);
  controls.enableDamping = true;
  controls.minDistance = 6;
  controls.maxPolarAngle = Math.PI * 0.48;
  const buttons = ['front', 'back', 'side', 'iso', 'top'].map(cam => ({
    dataset: { cam },
    classList: { add() {}, remove() {} }
  }));
  const tabs = ['hq', 'bank'].map(bld => ({
    dataset: { bld },
    classList: { add() {}, remove() {} }
  }));
  const bank = createArchitecture(palette).bankBuilding();
  const bankCenter = new THREE.Box3().setFromObject(bank).getCenter(new THREE.Vector3());
  const hqCenter = bounds.getCenter(new THREE.Vector3());
  const rects = {
    'sidebar-panel': { left: 996 },
    'top-bar': { bottom: 65 },
    'cam-toolbar': { top: 828 }
  };
  const document = {
    querySelectorAll: selector => selector === '.bld-tab-btn' ? tabs : buttons,
    getElementById: id => ({ getBoundingClientRect: () => rects[id] })
  };
  const buildingTabs = source.split('    // Building Tabs\n')[1].split('    // Sliders')[0];
  const cameraViews = source.split('    // Camera Views\n')[1].split('    // Bottom Tools')[0];
  const context = {
    THREE, currentBuildingGroup, window, camera, controls, document, studioMaxCameraDistance: 140, studioCameraFar: 500,
    currentBuildingType: 'hq', currentDeletedPartIds: new Set(), deletedHistory: [], buildingTitles: {},
    updateReturnLinks() {},
    updateSceneBuilding() {
      context.currentBuildingGroup = context.currentBuildingType === 'bank' ? bank : currentBuildingGroup;
    },
  };
  runInNewContext(buildingTabs + cameraViews, context);

  const directions = { front: new THREE.Vector3(0, 0, 1), back: new THREE.Vector3(0, 0, -1), side: new THREE.Vector3(-1, 0, 0) };
  for (const [mode, direction] of Object.entries(directions)) {
    for (const width of [1366, 710, 425]) {
      window.innerWidth = width;
      rects['sidebar-panel'].left = width - 370;
      buttons.find(btn => btn.dataset.cam === mode).onclick();
      camera.updateMatrixWorld();
      const heading = camera.position.clone().sub(controls.target).setY(0).normalize();
      assert.ok(heading.distanceTo(direction) < 1e-8, mode);
      for (const x of [bounds.min.x, bounds.max.x]) {
        for (const y of [bounds.min.y, bounds.max.y]) {
          for (const z of [bounds.min.z, bounds.max.z]) {
            const corner = new THREE.Vector3(x, y, z).project(camera);
            const screenX = (corner.x + 1) * width / 2;
            const screenY = (1 - corner.y) * window.innerHeight / 2;
            assert.ok(screenX > 0 && screenX < rects['sidebar-panel'].left, `${mode} horizontal fit at ${width}px: ${screenX}`);
            assert.ok(screenY > rects['top-bar'].bottom && screenY < rects['cam-toolbar'].top, `${mode} vertical fit at ${width}px: ${screenY}`);
            assert.ok(Math.abs(corner.z) < 1, `${mode} depth fit at ${width}px: ${corner.z}`);
          }
        }
      }
    }
    const fitDistance = controls.getDistance();
    assert.ok(fitDistance > 140, `${mode} narrow fit exceeds the default zoom limit`);
    controls.dollyOut(0.95);
    assert.ok(controls.getDistance() > fitDistance, `${mode} can zoom out after a narrow fit`);
    tabs[1].onclick();
    assert.ok(controls.target.distanceTo(bankCenter) < 1e-8, `${mode} Bank target`);
    tabs[0].onclick();
    assert.ok(controls.target.distanceTo(hqCenter) < 1e-8, `${mode} HQ target`);
  }

  buttons.find(btn => btn.dataset.cam === 'iso').onclick();
  assert.equal(camera.view.enabled, false);
  assert.equal(camera.far, 500);
  assert.equal(controls.maxDistance, 140);
  assert.deepEqual(controls.target.toArray(), [0, 9, 0]);
  assert.ok(camera.position.distanceTo(new THREE.Vector3(45, 30, 55)) < 1e-8);
  tabs[1].onclick();
  assert.deepEqual(controls.target.toArray(), [0, 9, 0]);
  tabs[0].onclick();

  buttons.find(btn => btn.dataset.cam === 'back').onclick();
  buttons.find(btn => btn.dataset.cam === 'top').onclick();
  assert.equal(camera.view.enabled, false);
  assert.equal(camera.far, 500);
  assert.equal(controls.maxDistance, 140);
  assert.deepEqual(controls.target.toArray(), [0, 0, 0]);
  assert.ok(camera.position.distanceTo(new THREE.Vector3(0, 68, 0.1)) < 1e-8);
});

test('HQ Studio toggles hide only their own meshes and restore them when turned back on', () => {
  const palette = JSON.parse(readFileSync(new URL('./campus-palette.json', import.meta.url), 'utf8'));
  const currentBuildingGroup = createArchitecture(palette).HQ();
  const toggleSource = source.match(/^    function setToggleComponentVisibility\([^\n]*\n[\s\S]*?^    }/m)[0];
  const toggle = runInNewContext(`${toggleSource}\nsetToggleComponentVisibility`, {
    currentBuildingGroup, applyDeletedPartsFilter() {}, measureDimensions() {}
  });

  const hidden = () => {
    const meshes = [];
    currentBuildingGroup.traverse(mesh => {
      if (!mesh.isMesh) return;
      for (let part = mesh; part; part = part.parent) {
        if (!part.visible) {
          meshes.push(mesh.parent.name === 'hq-anphim-3d-logo' ? 'logo' :
            mesh.position.toArray().map(value => Number(value.toFixed(3))));
          break;
        }
      }
    });
    return meshes;
  };
  const hiddenUuids = () => {
    const ids = [];
    currentBuildingGroup.traverse(mesh => {
      if (!mesh.isMesh) return;
      for (let part = mesh; part; part = part.parent) {
        if (part.visible === false) { ids.push(mesh.uuid); return; }
      }
    });
    return ids;
  };
  const baseHidden = new Set(hiddenUuids());
  const meshesForKey = (key) => {
    const owned = [];
    currentBuildingGroup.traverse(mesh => {
      if (!mesh.isMesh || baseHidden.has(mesh.uuid)) return;
      for (let part = mesh; part; part = part.parent) {
        if (part.userData?.toggleKey === key) { owned.push(mesh.uuid); return; }
      }
    });
    return owned;
  };
  for (const key of ['canopy', 'fins', 'shoulder', 'solar']) {
    const expectedOwned = meshesForKey(key);
    assert.ok(expectedOwned.length > 0, `${key} has toggleable meshes on HQ`);
    toggle(key, false);
    const newlyHidden = hiddenUuids().filter(id => !baseHidden.has(id));
    assert.deepEqual(newlyHidden, expectedOwned, key);
    toggle(key, true);
    assert.deepEqual(hiddenUuids().filter(id => !baseHidden.has(id)), [], key);
  }
});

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
      normalizeCornerRadii, hasCornerRounding,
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
    normalizeCornerRadii, hasCornerRounding, applyCornerRoundingToMesh: noop,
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
