import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {runInNewContext} from 'node:vm';
import {migrateHQForecourt} from './hq-forecourt-state.js';
import * as T from './vendor/three.module.js';

const source = readFileSync(new URL('./campus-editor.js', import.meta.url), 'utf8');
const functions = ['serializeStudioState', 'loadStudioState', 'setBuildingDeleted', 'deleteSelectedAsset'].map(name =>
  source.match(new RegExp(`^  function ${name}\\([^\\n]*\\n[\\s\\S]*?^  }`, 'm'))[0]);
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
  const context = {
      buildingFootprints, deletedBuildings: new Map(), scene, clickable, tMesh: null, layers: null,
      LAYOUT_REVISION: layoutRevision, GRID: {land: 12}, nx: 1, nz: 1,
      modifiedHeightIndices: [], modifiedColorIndices: [], baseColorArray: null,
      customRoadsList: [], gridRoadsMap: new Map(), customPlacedObjects: [], demolishedNativeItems: [],
      initialNativeCourts: [], initialNativeWalks: [], terrain: null, roads: null,
      undoStack: [], redoStack: [],
      migrateHQForecourt, clearCustomRoads: noop, clearAllCustomAssets: noop,
      T,
      nativeWalkwaysGroup: {}, nativeCourtsSmoothGroup: {}, roadsGroup: {}, setTimeout: noop,
      renderRoadsDynamicList: noop, window: {}, syncRoadMarkings: noop, updateHierarchyUI: noop, showToast: noop,
      updateBuildingsQuickList: noop, saveStudioState: noop, selectedObject: null,
      deselect: () => { context.selectedObject = null; },
      pushUndo: next => { action = next; }
  };
  const {serializeStudioState, loadStudioState, deleteSelectedAsset} = runInNewContext(
    functions.join('\n') + '\n({serializeStudioState, loadStudioState, deleteSelectedAsset})', context
  );
  return {
    save: () => JSON.parse(JSON.stringify(serializeStudioState())),
    load: loadStudioState,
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

test('new Studio saves restore all relocated building transforms', () => {
  const editor = fixture();
  ids.forEach(id => editor.edit(id));
  const saved = editor.save();
  assert.equal(saved.buildingTransforms[relocated[1]].rotationY, 1.571);
  const reloaded = fixture();
  assert.equal(reloaded.load(saved).ok, true);
  assert.deepEqual(reloaded.save().buildingTransforms, saved.buildingTransforms);
});

test('edit-mode dock clicks display only the selected tool panel', () => {
  const switchTab = source.match(/^  function switchTab\([^\n]*\n[\s\S]*?^  }/m)[0];
  const tabNames = source.match(/^  const tabs = \[.*\];$/m)[0];
  const dockBindings = source.match(/^  \/\/ SimCity Dock & New Tools Bindings\n([\s\S]*?^  }\);)/m)[1];
  const toolTabs = ['buildings', 'props', 'foliage', 'bulldoze'];
  const panels = new Map(toolTabs.map(tab => ['tab-content-' + tab, {hidden: true}]));
  const drawer = {hidden: true, style: {display: 'none'}};
  const buttons = toolTabs.map(tab => ({
    style: {},
    getAttribute: name => name === 'data-dock-tab' ? tab : null,
    addEventListener(type, listener) {
      assert.equal(type, 'click');
      this.click = listener;
    }
  }));
  const noop = () => {};
  runInNewContext([tabNames, switchTab, dockBindings].join('\n'), {
    activeTab: 'select', editModeActive: true, bottomDrawer: drawer, window: {innerHeight: 900},
    document: {
      getElementById: id => panels.get(id),
      querySelectorAll: selector => selector === '.sim-dock-btn' ? buttons : [],
      querySelector: selector => selector === '#simcity-dock' ? {getBoundingClientRect: () => ({top: 840})} : null
    },
    nativeHandlesGroup: {}, selectedNativeCourt: null, selectedNativeWalk: null, selectedObject: null,
    controls: {mouseButtons: {}}, T, brushMarker: {},
    updateBuildingsQuickList: noop, updatePropsListUI: noop, updateFoliageListUI: noop
  });

  const visiblePanels = buttons.map(button => {
    button.click();
    return [...panels].filter(([, panel]) => !panel.hidden && !drawer.hidden && drawer.style.display !== 'none')
      .map(([id]) => id);
  });
  assert.deepEqual(visiblePanels, toolTabs.map(tab => ['tab-content-' + tab]));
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

test('typing a rotation angle records an Undo step that restores the previous angle', () => {
  const extract = name => source.match(new RegExp(`^  function ${name}\\([^\\n]*\\n[\\s\\S]*?^  }`, 'm'))[0];
  const onChange = source.match(/querySelector\('#inp-rotate-y'\)\?\.addEventListener\('change', (.+)\);$/m)[1];
  const group = new T.Group();
  group.rotation.y = Math.PI / 2;
  const noop = () => {};
  const context = {
    selectedObject: {id: hq, group}, nativeProxyObj: null, selectedNativeCourt: null, undoStack: [], redoStack: [],
    showToast: noop, syncNativeProxyToTarget: noop, syncRoadMarkings: noop, syncUI: noop,
    onTransformChange: noop, saveStudioState: noop
  };
  const {handler, executeUndo, executeRedo} = runInNewContext(
    ['pushUndo', 'executeUndo', 'executeRedo', 'setRotationSelectedObject'].map(extract).join('\n') +
      `\n({handler: ${onChange}, executeUndo, executeRedo})`,
    context
  );

  handler({target: {value: '135'}});
  assert.equal(group.rotation.y, (135 * Math.PI) / 180);
  assert.equal(context.undoStack.length, 1);

  assert.equal(executeUndo().ok, true);
  assert.equal(group.rotation.y, Math.PI / 2);
  assert.equal(executeRedo().ok, true);
  assert.equal(group.rotation.y, (135 * Math.PI) / 180);

  handler({target: {value: '135'}});
  assert.equal(context.undoStack.length, 1);
});

test('typing an orange court angle undoes that court even after another court is selected', () => {
  const extract = name => source.match(new RegExp(`^  function ${name}\\([^\\n]*\\n[\\s\\S]*?^  }`, 'm'))[0];
  const onChange = source.match(/querySelector\('#inp-rotate-y'\)\?\.addEventListener\('change', (.+)\);$/m)[1];
  const nativeProxyObj = new T.Object3D();
  const first = {x: 0, z: 0, rotY: 0};
  const second = {x: 5, z: 5, rotY: Math.PI / 4};
  const noop = () => {};
  const context = {
    nativeProxyObj, selectedObject: nativeProxyObj, selectedNativeCourt: first, selectedNativeWalk: null,
    undoStack: [], redoStack: [], Math,
    showToast: noop, syncRoadMarkings: noop, syncUI: noop, onTransformChange: noop, saveStudioState: noop,
    rebuildTerrainSurfaces: noop, syncNativeSurfaceUI: noop
  };
  const {handler, executeUndo, executeRedo} = runInNewContext(
    ['pushUndo', 'syncNativeProxyToTarget', 'executeUndo', 'executeRedo', 'rotateSelectedObject', 'setRotationSelectedObject']
      .map(extract).join('\n') + `\n({handler: ${onChange}, executeUndo, executeRedo})`,
    context
  );

  handler({target: {value: '90'}});
  assert.ok(Math.abs(first.rotY - Math.PI / 2) < 1e-9);
  assert.equal(context.undoStack.length, 1);

  context.selectedNativeCourt = second;
  nativeProxyObj.rotation.y = second.rotY;
  assert.equal(executeUndo().ok, true);
  assert.equal(first.rotY, 0);
  assert.equal(second.rotY, Math.PI / 4);
  assert.equal(executeRedo().ok, true);
  assert.ok(Math.abs(first.rotY - Math.PI / 2) < 1e-9);
  assert.equal(second.rotY, Math.PI / 4);
});

function keydownFixture(activeElement) {
  const deleted = [];
  const context = {
    document: {activeElement}, editModeActive: true, activeTab: 'props', currentRoadPoints: [],
    selectedRoad: null, selectedObject: {name: 'model'},
    deleteSelectedAsset: () => deleted.push(context.selectedObject)
  };
  const handler = runInNewContext(
    ['isEditableElement', 'handleEditorKeydown'].map(name =>
      source.match(new RegExp(`^  function ${name}\\([^\\n]*\\n[\\s\\S]*?^  }`, 'm'))[0]).join('\n') +
      '\nhandleEditorKeydown', context);
  const press = key => handler({key, code: key, target: activeElement, preventDefault() {}});
  return {press, deleted};
}

for (const [label, el] of [
  ['a select', {tagName: 'SELECT', id: 'sel-foliage-type'}],
  ['an input', {tagName: 'INPUT'}],
  ['a textarea', {tagName: 'TEXTAREA'}],
  ['a contentEditable element', {tagName: 'DIV', isContentEditable: true}]
]) {
  test(`Backspace and Delete keep the selected model while ${label} has focus`, () => {
    const {press, deleted} = keydownFixture(el);
    press('Backspace');
    press('Delete');
    assert.equal(deleted.length, 0);
  });
}

for (const [label, el] of [['body', {tagName: 'BODY'}], ['canvas', {tagName: 'CANVAS'}]]) {
  test(`Backspace and Delete delete the selected model when the ${label} has focus`, () => {
    const {press, deleted} = keydownFixture(el);
    press('Backspace');
    press('Delete');
    assert.equal(deleted.length, 2);
  });
}
