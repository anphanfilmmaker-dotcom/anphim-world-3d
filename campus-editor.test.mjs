import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {runInNewContext} from 'node:vm';
import {migrateHQForecourt} from './hq-forecourt-state.js';
import * as T from './vendor/three.module.js';

const source = readFileSync(new URL('./campus-editor.js', import.meta.url), 'utf8');
const functions = ['serializeStudioState', 'loadStudioState', 'setBuildingDeleted', 'deleteSelectedAsset',
  'spawnAsset', 'duplicateSelected'].map(name =>
  source.match(new RegExp(`^  function ${name}\\([^\\n]*\\n[\\s\\S]*?^  }`, 'm'))[0]);
const duplicateButton = source.match(/^  document\.querySelector\('#btn-foliage-duplicate'\)[\s\S]*?^  }\);/m)[0];
const {layoutRevision} = JSON.parse(readFileSync(new URL('./physical-topology.json', import.meta.url), 'utf8'));
const relocated = ['google', 'schedule', 'reserve'].map(name => 'bld:facility:' + name);
const hq = 'bld:facility:hq';
const ids = [...relocated, hq];

// Execute the editor's persistence routines without initializing its DOM or WebGL UI.
function fixture() {
  const scene = new T.Scene();
  const footprints = new T.Group();
  scene.add(footprints);
  const buildingFootprints = new Map(ids.map(id => [id, {id, group: new T.Group()}]));
  const groups = new Map();
  const clickable = [];
  for (const [id, {group}] of buildingFootprints) {
    group.position.set(1, 2, 3);
    group.userData.buildingId = id;
    group.userData.footprint = new T.Object3D();
    footprints.add(group.userData.footprint);
    scene.add(group);
    clickable.push(group);
    groups.set(id, group);
  }
  const noop = () => {};
  let action;
  let clickDuplicate;
  const context = {
      buildingFootprints, deletedBuildings: new Map(), scene, clickable, tMesh: null, layers: null,
      LAYOUT_REVISION: layoutRevision, GRID: {land: 12}, nx: 1, nz: 1,
      modifiedHeightIndices: [], modifiedColorIndices: [], baseColorArray: null,
      customRoadsList: [], gridRoadsMap: new Map(), customPlacedObjects: [], demolishedNativeItems: [],
      initialNativeCourts: [], initialNativeWalks: [], terrain: {height: () => 0}, roads: null,
      undoStack: [], redoStack: [],
      migrateHQForecourt, clearCustomRoads: noop, clearAllCustomAssets: noop,
      T,
      nativeWalkwaysGroup: {}, nativeCourtsSmoothGroup: {}, roadsGroup: {}, setTimeout: noop,
      renderRoadsDynamicList: noop, window: {}, syncRoadMarkings: noop, updateHierarchyUI: noop, showToast: noop,
      updateBuildingsQuickList: noop, saveStudioState: noop, selectedObject: null,
      landOf: state => state.land, landKept: () => true,
      assetMaterials: {trunk: new T.MeshStandardMaterial(), leavesRound: new T.MeshStandardMaterial()},
      updatePropsListUI: noop, updateFoliageListUI: noop,
      selectCustomObject: obj => { context.selectedObject = obj; },
      document: {
        querySelector: selector => selector === '#btn-foliage-duplicate' ? {
          addEventListener: (event, handler) => { if (event === 'click') clickDuplicate = handler; }
        } : null
      },
      deselect: () => { context.selectedObject = null; },
      pushUndo: next => { action = next; }
  };
  const {serializeStudioState, loadStudioState, deleteSelectedAsset, spawnAsset} = runInNewContext(
    [...functions, duplicateButton].join('\n') + '\n({serializeStudioState, loadStudioState, deleteSelectedAsset, spawnAsset})',
    context
  );
  return {
    save: () => JSON.parse(JSON.stringify(serializeStudioState())),
    load: loadStudioState,
    assets: context.customPlacedObjects,
    placeTree: () => spawnAsset('tree_round', 40, 50),
    duplicateTree(obj) {
      context.selectCustomObject(obj);
      clickDuplicate();
    },
    remove(id) {
      context.selectedObject = buildingFootprints.get(id);
      assert.equal(deleteSelectedAsset(), true);
    },
    undo: () => action.undo(),
    redo: () => action.redo(),
    assertPresent(id, present) {
      const group = groups.get(id);
      assert.equal(group.parent, present ? scene : null);
      assert.equal(group.userData.footprint.parent, present ? footprints : null);
      assert.equal(group.visible, present);
      assert.equal(clickable.includes(group), present);
      assert.equal(buildingFootprints.has(id), present);
    },
    edit(id) {
      const {group} = buildingFootprints.get(id);
      group.position.set(4, 5, 6);
      group.rotation.y = Math.PI / 2;
    }
  };
}

test('Studio saves and reloads each scale axis of a placed model', () => {
  const editor = fixture();
  editor.placeTree().scale.set(2, 3, 4);
  const saved = editor.save();
  assert.deepEqual(saved.assetsData[0].scale, [2, 3, 4]);

  const reloaded = fixture();
  assert.equal(reloaded.load(saved).ok, true);
  assert.deepEqual(reloaded.assets[0].scale.toArray(), [2, 3, 4]);
});

test('Studio restores legacy scalar asset scale uniformly', () => {
  const editor = fixture();
  assert.equal(editor.load({
    layoutRevision,
    assetsData: [{id: 'legacy-tree', type: 'tree_round', position: [40, 0, 50], rotationY: 0, scale: 2}]
  }).ok, true);
  assert.deepEqual(editor.assets[0].scale.toArray(), [2, 2, 2]);
});

test('Studio retains the default scale for legacy scalar zero', () => {
  const editor = fixture();
  assert.equal(editor.load({
    layoutRevision,
    assetsData: [{id: 'legacy-tree', type: 'tree_round', position: [40, 0, 50], rotationY: 0, scale: 0}]
  }).ok, true);
  assert.deepEqual(editor.assets[0].scale.toArray(), [1, 1, 1]);
});

test('the foliage Duplicate button copies every scale axis', () => {
  const editor = fixture();
  const original = editor.placeTree();
  original.scale.set(2, 3, 4);
  editor.duplicateTree(original);
  assert.equal(editor.assets.length, 2);
  assert.deepEqual(editor.assets[1].scale.toArray(), [2, 3, 4]);
});

test('new Studio saves restore all relocated building transforms', () => {
  const editor = fixture();
  ids.forEach(id => editor.edit(id));
  const saved = editor.save();
  assert.equal(saved.buildingTransforms[relocated[1]].rotationY, 1.571);
  const reloaded = fixture();
  assert.equal(reloaded.load(saved).ok, true);
  assert.deepEqual(reloaded.save().buildingTransforms, saved.buildingTransforms);
});

test('Studio still skips stale relocated transforms and rejects transforms from an older layout', () => {
  const original = fixture().save().buildingTransforms;
  const edited = fixture();
  ids.forEach(id => edited.edit(id));
  const {buildingTransforms} = edited.save();
  const legacy = fixture();
  legacy.load({layoutRevision, campusRev2: true, buildingTransforms});
  assert.deepEqual(legacy.save().buildingTransforms, {...original, [hq]: buildingTransforms[hq]});

  const olderLayout = fixture();
  olderLayout.load({...edited.save(), layoutRevision: 'older-layout'});
  assert.deepEqual(olderLayout.save().buildingTransforms, original);
});

test('the road list keeps the grid count when a custom road is added', () => {
  const renderSource = source.match(/^  function renderRoadsDynamicList\([^\n]*\n[\s\S]*?^  }/m)[0];
  const list = { innerHTML: '', querySelectorAll: () => [] };
  const customRoadsList = [];
  const renderRoadsDynamicList = runInNewContext(renderSource + '\nrenderRoadsDynamicList', {
    document: {
      querySelector: selector => selector === '#roads-dynamic-list' ? list : { value: 'grid' }
    },
    gridRoadsMap: new Map([['0,0', {}], ['1,0', {}]]),
    customRoadsList,
    selectedRoad: null
  });

  renderRoadsDynamicList();
  assert.match(list.innerHTML, /Đã lát: 2 ô đường SimCity/);

  customRoadsList.push({ id: 'spline-1', name: 'Campus Loop', width: 6 });
  renderRoadsDynamicList();
  assert.match(list.innerHTML, /Campus Loop \(6m\)/);
  assert.match(list.innerHTML, /Đã lát: 2 ô đường SimCity/);
});

test('Studio saves building deletions by ID and restores their transforms with undo and redo', () => {
  const editor = fixture();
  const reserve = relocated[2];
  const schedule = relocated[1];
  editor.edit(reserve);
  editor.remove(reserve);
  editor.assertPresent(reserve, false);
  editor.undo();
  editor.assertPresent(reserve, true);
  assert.deepEqual(editor.save().deletedBuildingIds, []);
  editor.redo();
  editor.assertPresent(reserve, false);
  editor.remove(schedule);
  const saved = editor.save();
  assert.deepEqual(saved.deletedBuildingIds, [reserve, schedule]);
  assert.deepEqual(saved.demolishedNativeItems, []);

  const reloaded = fixture();
  assert.equal(reloaded.load({...saved, deletedBuildingIds: [...saved.deletedBuildingIds, 'unknown']}).ok, true);
  reloaded.assertPresent(reserve, false);
  reloaded.assertPresent(schedule, false);
  reloaded.assertPresent(hq, true);
  assert.deepEqual(reloaded.save().deletedBuildingIds, saved.deletedBuildingIds);
  assert.deepEqual(reloaded.save().buildingTransforms, saved.buildingTransforms);

  const {deletedBuildingIds, ...legacy} = saved;
  reloaded.load(legacy);
  reloaded.assertPresent(reserve, true);
  reloaded.assertPresent(schedule, true);
  assert.deepEqual(reloaded.save().buildingTransforms, saved.buildingTransforms);

  const olderLayout = fixture();
  olderLayout.load({...saved, layoutRevision: 'older-layout'});
  olderLayout.assertPresent(reserve, true);
  olderLayout.assertPresent(schedule, true);
});
