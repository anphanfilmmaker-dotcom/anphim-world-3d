import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {runInNewContext} from 'node:vm';
import {migrateHQForecourt} from './hq-forecourt-state.js';

await import('./node-test-setup.mjs');
const T = await import('three');

const source = readFileSync(new URL('./campus-editor.js', import.meta.url), 'utf8');
const functionSource = name =>
  source.match(new RegExp(`^  (?:async )?function ${name}\\([^\\n]*\\n[\\s\\S]*?^  }`, 'm'))[0];
const functions = ['serializeStudioState', 'loadStudioState', 'setBuildingDeleted', 'deleteSelectedAsset',
  'duplicateSelected'].map(functionSource);
const duplicateButton = source.match(/^  document\.querySelector\('#btn-foliage-duplicate'\)[\s\S]*?^  }\);/m)[0];
const {layoutRevision} = JSON.parse(readFileSync(new URL('./physical-topology.json', import.meta.url), 'utf8'));
const relocated = ['google', 'schedule', 'reserve'].map(name => 'bld:facility:' + name);
const hq = 'bld:facility:hq';
const ids = [...relocated, hq];

// Execute the editor's persistence routines without initializing its DOM or WebGL UI.
function fixture({getStudioModelById, loadStudioCatalog, storedState = null, landKept = () => true, height = () => 1, nativeGreenerySources = new Map(), foliageSelect} = {}) {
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
  let cached = storedState && JSON.stringify(storedState);
  const alert = {hidden: true};
  const duplicate = {addEventListener: (event, handler) => { if (event === 'click') clickDuplicate = handler; }};
  const localStorage = {
    getItem: () => cached,
    setItem: (_key, value) => { cached = value; }
  };
  const context = {
      buildingFootprints, deletedBuildings: new Map(), scene, clickable, tMesh: null, layers: null,
      LAYOUT_REVISION: layoutRevision, GRID: {land: 12, stepX: 1, stepZ: 1}, nx: 1, nz: 1,
      modifiedHeightIndices: [], modifiedColorIndices: [], baseColorArray: null,
      customRoadsList: [], gridRoadsMap: new Map(), customPlacedObjects: [], unavailableCatalogAssets: [], demolishedNativeItems: [],
      nativeGreenerySources, _demolishedRuntimeSnapshots: [], _zeroMat: new T.Matrix4().makeScale(0, 0, 0),
      initialNativeCourts: [], initialNativeWalks: [], terrain: {height}, roads: null,
      undoStack: [], redoStack: [],
      migrateHQForecourt, clearCustomRoads: noop, loadStudioCatalog,
      T,
      nativeWalkwaysGroup: {}, nativeCourtsSmoothGroup: {}, roadsGroup: {}, setTimeout: noop,
      renderRoadsDynamicList: noop, window: {}, syncRoadMarkings: noop, updateHierarchyUI: noop, showToast: noop,
      updateBuildingsQuickList: noop, selectedObject: null,
      ghostRotationY: 0, switchTab: noop, setEyedropperMode: noop,
      findBulldozeTarget: () => ({kind: 'customAsset', object: context.selectedObject}),
      deselect: () => { context.selectedObject = null; },
      pushUndo: next => { action = next; },
      getStudioModelById, localStorage, STORAGE_KEY: 'test-campus-state', clearTimeout: noop,
      document: {
        createElement: () => ({}),
        querySelector: selector => ({
          '#catalog-load-error': alert,
          '#btn-foliage-duplicate': duplicate,
          '#sel-foliage-type': foliageSelect
        })[selector] ?? null
      },
      console, landKept, landOf: state => state.land, assetMaterials: {},
      selectCustomObject: obj => { context.selectedObject = obj; },
      updatePropsListUI: noop, updateFoliageListUI: noop, syncMasterPlanToDisk: noop,
      savedNativeObjectTransforms: new Map(), isProtectedBuildingObject: () => false,
      saveStudioState: () => doActualSave()
  };
  const catalogFunctions = ['restoreStudioState', 'isCatalogAsset', 'loadCatalogAsset', 'showCatalogLoadError',
    'spawnAsset', 'placeSingleAsset', 'doActualSave', 'clearAllCustomAssets', 'clearPlantedFoliage',
    'createEditableInstance', 'promoteNativeTargetToEditable', 'executeEyedropper',
    'isRoadOrSurfaceObject', 'isBulldozeContainerGroup', 'applyWorldTransformToNativeObject',
    'applyDemolishedToScene', 'reapplyNativeObjectOverrides'];
  const {serializeStudioState, loadStudioState, deleteSelectedAsset, restoreStudioState, spawnAsset, placeSingleAsset, doActualSave, clearPlantedFoliage, promoteNativeTargetToEditable, executeEyedropper} = runInNewContext(
    [...functions, ...catalogFunctions.map(functionSource), duplicateButton].join('\n') +
    '\n({serializeStudioState, loadStudioState, deleteSelectedAsset, restoreStudioState, spawnAsset, placeSingleAsset, doActualSave, clearPlantedFoliage, promoteNativeTargetToEditable, executeEyedropper})', context
  );
  return {
    scene,
    save: () => JSON.parse(JSON.stringify(serializeStudioState())),
    load: loadStudioState,
    assets: context.customPlacedObjects,
    promoteNativeTargetToEditable,
    sampleFoliage(obj) {
      context.selectCustomObject(obj);
      return executeEyedropper();
    },
    placeSelectedFoliage: () => placeSingleAsset(foliageSelect.value || 'garden1', 40, 50, context.ghostRotationY, noop),
    placeTree: () => spawnAsset('tree_round', 40, 50),
    duplicateTree(obj) {
      context.selectCustomObject(obj);
      clickDuplicate();
    },
    placeCatalog: () => placeSingleAsset('#030', 2, 3, 0.5, noop),
    restoreCached: () => restoreStudioState(JSON.parse(cached)),
    clearPlantedFoliage,
    persist: () => doActualSave(),
    catalogStatus: () => ({
      alert, undo: action, selected: context.selectedObject,
      sceneAssets: scene.children.filter(obj => obj.userData.isCustomAsset).map(obj => obj.name),
      clickableAssets: clickable.filter(obj => obj.userData.isCustomAsset).map(obj => obj.name),
      stored: cached && JSON.parse(cached)
    }),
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

test('Studio moves and restores a native campus tree or shrub with its original geometry and scale', () => {
  for (const [kind, height, scale] of [
    ['oak', 1, [3.5, 4, 3.6]], ['conifer', 1, [4.5, 4.5, 4.5]],
    ['bush', .9, [.8, .84, .8]], ['flower', .45, [.8, .84, .8]]
  ]) {
    const type = `greenery:${kind}`;
    const createSource = () => {
      const source = new T.InstancedMesh(new T.BoxGeometry(1, height, 1), new T.MeshStandardMaterial(), 1);
      source.userData.studioAssetType = type;
      return source;
    };
    const native = createSource();
    const original = fixture({nativeGreenerySources: new Map([[type, native]])});
    original.scene.add(native);
    const origMatrix = new T.Matrix4().compose(new T.Vector3(40, 1, 50), new T.Quaternion(), new T.Vector3(...scale));
    native.setMatrixAt(0, origMatrix);
    const promoted = original.promoteNativeTargetToEditable({kind: 'instancedMesh', object: native, instanceId: 0, origMatrix, worldPos: new T.Vector3(40, 1, 50)});
    promoted.position.set(42, 1, 51);
    promoted.rotation.y = .42;
    const saved = original.save();
    assert.equal(saved.assetsData[0].type, type);
    const reloaded = createSource();
    reloaded.setMatrixAt(0, origMatrix);
    const restored = fixture({nativeGreenerySources: new Map([[type, reloaded]])});
    restored.scene.add(reloaded);
    assert.equal(restored.load(saved).ok, true);
    native.getMatrixAt(0, origMatrix);
    assert.deepEqual(new T.Vector3().setFromMatrixScale(origMatrix).toArray(), [0, 0, 0]);
    reloaded.getMatrixAt(0, origMatrix);
    assert.deepEqual(new T.Vector3().setFromMatrixScale(origMatrix).toArray(), [0, 0, 0]);
    const [asset] = restored.assets;
    assert.equal(asset.children[0].geometry, reloaded.geometry);
    assert.notEqual(asset.children[0].material, reloaded.material);
    assert.deepEqual(asset.scale.toArray(), scale);
    assert.deepEqual(asset.position.toArray(), [42, 1, 51]);
    assert.equal(asset.rotation.y, .42);
  }
});

test('Studio eyedropper selects and plants the sampled editable campus foliage', async () => {
  const type = 'greenery:oak';
  const scale = [4, 4.2, 4];
  const source = new T.InstancedMesh(new T.BoxGeometry(), new T.MeshStandardMaterial(), 1);
  source.userData.studioAssetType = type;
  source.userData.studioAssetScale = scale;
  const options = [{value: 'garden1'}];
  let selected = 'garden1';
  const foliageSelect = {
    options,
    appendChild: option => options.push(option),
    get value() { return selected; },
    set value(value) { selected = options.some(option => option.value === value) ? value : ''; }
  };
  const editor = fixture({nativeGreenerySources: new Map([[type, source]]), foliageSelect});
  const worldPos = new T.Vector3(42, 1, 51);
  const origMatrix = new T.Matrix4().compose(worldPos, new T.Quaternion(), new T.Vector3(...scale));
  const promoted = editor.promoteNativeTargetToEditable({kind: 'instancedMesh', object: source, instanceId: 0, origMatrix, worldPos});
  promoted.rotation.y = .42;
  assert.equal(editor.sampleFoliage(promoted), true);
  assert.equal(editor.sampleFoliage(promoted), true);
  assert.equal(foliageSelect.value, type);
  assert.equal(options.filter(option => option.value === type).length, 1);
  await editor.placeSelectedFoliage();
  const planted = editor.assets[1];
  assert.equal(planted.userData.assetType, type);
  assert.equal(planted.children[0].geometry, source.geometry);
  assert.deepEqual(planted.scale.toArray(), scale);
  assert.equal(planted.rotation.y, .42);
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

test('edit-mode dock clicks display only the selected tool panel', () => {
  const switchTab = source.match(/^  function switchTab\([^\n]*\n[\s\S]*?^  }/m)[0];
  const tabNames = source.match(/^  const tabs = \[.*\];$/m)[0];
  const dockBindings = source.match(/^  \/\/ SimCity Dock & New Tools Bindings\r?\n([\s\S]*?^  }\);)/m)[1];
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

test('adding an orange court is undone and redone by both Add Court buttons', () => {
  for (const selector of ['#btn-court-add-new', '#btn-add-new-court']) {
    const clickBinding = source.match(new RegExp(`^  document\\.querySelector\\('${selector}'\\)[\\s\\S]*?^  }\\);`, 'm'))[0];
    const existing = {id: 'existing'};
    const courts = [existing];
    const nativeProxyObj = {};
    const noop = () => {};
    const helper = {visible: false};
    const transformControls = {
      object: null,
      attach(obj) { this.object = obj; },
      detach() { this.object = null; }
    };
    let click;
    let rendered;
    let shownSelection;
    let saved;
    const context = {
      terrain: {courts}, controls: {target: {x: 10.25, z: -6.75}, mouseButtons: {}}, nativeProxyObj,
      selectedNativeCourt: null, selectedNativeWalk: null, selectedObject: null, undoStack: [], redoStack: [],
      editModeActive: true, activeTab: 'roads', bottomDrawer: null, tabs: [], nativeHandlesGroup: {}, brushMarker: {},
      toggleBtn: null, editPanel: null, simDock: null, gridHelper: null, bulldozeHoveredTarget: null,
      ghostGroup: {}, tileCursorGroup: {}, linePreviewMesh: {},
      showPlacementStatus: noop, setEyedropperMode: noop, setGridState: noop,
      transformControls, helper, T, syncTransformGizmoAxes: noop, setTimeout: noop, updateSelectTargetInfoUI: noop,
      document: {
        body: {style: {}}, getElementById: () => null, querySelectorAll: () => [],
        querySelector: key => key === selector ? {addEventListener: (_event, handler) => { click = handler; }} : null
      },
      showToast: noop, syncRoadMarkings: noop, syncNativeProxyToTarget: noop, syncUI: noop,
      rebuildTerrainSurfaces: () => { rendered = [...courts]; },
      syncNativeSurfaceUI: () => { shownSelection = context.selectedNativeCourt; },
      saveStudioState: () => { saved = [...courts]; },
      selectNativeCourt: court => {
        context.selectedNativeCourt = court;
        context.selectedObject = nativeProxyObj;
        transformControls.attach(nativeProxyObj);
        helper.visible = true;
        context.nativeHandlesGroup.visible = true;
        context.syncNativeSurfaceUI();
      }
    };
    const {executeUndo, executeRedo, switchTab, setEditMode, handleEditorKeydown} = runInNewContext(
      ['pushUndo', 'executeUndo', 'executeRedo', 'addNativeCourt', 'deselect', 'switchTab', 'setEditMode',
        'isEditableElement', 'handleEditorKeydown'].map(functionSource).join('\n') +
      `\n${clickBinding}\n({executeUndo, executeRedo, switchTab, setEditMode, handleEditorKeydown})`, context
    );
    const assertCourts = (expected, selection) => {
      assert.deepEqual(courts, expected);
      assert.deepEqual(rendered, expected);
      assert.deepEqual(saved, expected);
      assert.equal(context.selectedNativeCourt, selection);
      assert.equal(shownSelection, selection);
      assert.equal(context.selectedObject, selection ? nativeProxyObj : null);
      assert.equal(transformControls.object, selection ? nativeProxyObj : null);
      assert.equal(helper.visible, !!selection);
    };

    click();
    const added = courts[1];
    assert.equal(added.id, 'Court_2');
    assertCourts([existing, added], added);
    assert.equal(executeUndo().ok, true);
    assertCourts([existing], null);
    assert.equal(executeRedo().ok, true);
    assert.strictEqual(courts[1], added);
    assertCourts([existing, added], added);
    context.selectNativeCourt(existing);
    assert.equal(executeUndo().ok, true);
    assertCourts([existing], existing);
    assert.equal(executeRedo().ok, true);
    switchTab('select');
    assert.equal(executeUndo().ok, true);
    assertCourts([existing], null);
    assert.equal(executeRedo().ok, true);
    setEditMode(false);
    handleEditorKeydown({key: 'z', ctrlKey: true, preventDefault: noop});
    assertCourts([existing], null);
    handleEditorKeydown({key: 'y', ctrlKey: true, preventDefault: noop});
    assertCourts([existing, added], null);
    assert.equal(context.nativeHandlesGroup.visible, false);
  }
});

function nativeSurfaceFixture() {
  const addBinding = source.match(/^  document\.querySelector\('#btn-add-new-walk'\)[\s\S]*?^  }\);/m)[0];
  const addCourtBinding = source.match(/^  document\.querySelector\('#btn-add-new-court'\)[\s\S]*?^  }\);/m)[0];
  const rotateBinding = source.match(/^  document\.querySelector\('#dock-btn-rotate'\)[\s\S]*?^  }\);/m)[0];
  const undoBinding = source.match(/^  document\.querySelector\('#dock-btn-undo'\).*$/m)[0];
  const finishRoadBinding = source.match(/^  document\.querySelector\('#btn-finish-road'\).*$/m)[0];
  const resetBinding = source.match(/^  document\.querySelector\('#btn-reset-native-surfaces'\)[\s\S]*?^  }\);/m)[0];
  const extendBinding = source.match(/^  document\.querySelector\('#btn-walk-add-pt'\)[\s\S]*?^  }\);/m)[0];
  const strokeBinding = source.match(/^  renderer\.domElement\.addEventListener\('pointerup', e => \{\r?\n(?:    if \(e\.button !== 0\) return;\r?\n)?    isPointerDown = false;[\s\S]*?^  }\);/m)[0];
  const clicks = new Map();
  const existing = {id: 'existing', class: 1, points: [[0, 0], [1, 0]]};
  const paths = [existing];
  const existingCourt = {id: 'existingCourt', x: 0, z: 0, w: 8, d: 6};
  const courts = [existingCourt];
  const basePosArray = [0, 3, 0];
  const nativeProxyObj = new T.Object3D();
  const helper = {visible: false};
  const walkControls = {hidden: true};
  const roadsList = {
    querySelectorAll(selector) {
      const isWalk = selector === '.btn-del-native-walk';
      if (!isWalk && selector !== '.btn-del-native-court') return [];
      return [{
        dataset: isWalk ? {walkIdx: '1'} : {courtIdx: '1'},
        addEventListener: (_event, handler) => clicks.set(isWalk ? 'delete-walk-list-row' : 'delete-court-list-row', handler)
      }];
    }
  };
  const transformControls = {
    object: null,
    setMode() {},
    attach(obj) { this.object = obj; },
    detach() { this.object = null; }
  };
  const noop = () => {};
  let finishStroke;
  let rendered;
  let saved;
  const context = {
    T, controls: {target: {x: 10, z: 20}}, roads: {paths},
    terrain: {courts, height: () => 0, syncLiveBuffers: noop, rebuild: noop}, initialNativeWalks: [existing],
    initialNativeCourts: [existingCourt], confirm: () => true,
    currentRoadPoints: [[12, 20], [16, 22]], currentRoadMesh: new T.Object3D(), currentControlHandles: [],
    ROAD_WIDTH_PRESETS: {road_yellow: 2}, activeRoadType: 'road_yellow', customRoadsList: [],
    roadsGroup: new T.Group(), clickable: [], selectCustomRoad: noop, updateHierarchyUI: noop,
    rebuildNativeWalkwaysAndCourtsMeshes: () => { rendered = paths.filter(path => !path.hidden); },
    basePosArray, activeSculptStroke: new Map([[0, 1]]),
    activeSculptSnaps: null, activePaintStroke: null, isDraggingAssetLine: false, isDraggingRoad: false,
    isPointerDown: true, flattenTargetY: null, rebuildTerrainGrid: noop, refreshAllRoadsOnTerrainChange: noop,
    setSnappedHeights: noop, undoStack: [], redoStack: [], editModeActive: true,
    selectedNativeCourt: null, selectedNativeWalk: null, selectedObject: null,
    nativeProxyObj, transformControls, helper, nativeHandlesGroup: {}, rebuildNativeSurfaceHandles: noop,
    nativeWalkProxyHeight: () => 0, isAccessRoadBridgeNode: () => false, isAccessRoadBridgeSegment: () => false,
    findConnectedRoadNodes: () => [],
    updateSelectTargetInfoUI: noop,
    setTimeout: noop, showToast: noop, syncRoadMarkings: noop, syncUI: noop,
    rebuildTerrainSurfaces: () => {
      rendered = [...paths];
      renderRoadsDynamicList();
    },
    saveStudioState: () => { saved = {paths: [...paths], height: basePosArray[1]}; },
    renderer: {domElement: {addEventListener: (_event, handler) => { finishStroke = (e = {button: 0}) => handler(e); }}},
    document: {
      querySelector(selector) {
        if (selector === '#native-walk-controls') return walkControls;
        if (selector === '#roads-dynamic-list') return roadsList;
        if (selector === 'input[name="road-draw-mode"]:checked') return {value: 'native'};
        if (['#btn-add-new-walk', '#btn-add-new-court', '#dock-btn-undo', '#dock-btn-rotate',
          '#btn-reset-native-surfaces', '#btn-walk-add-pt', '#btn-finish-road'].includes(selector)) {
          return {addEventListener: (_event, handler) => clicks.set(selector, handler)};
        }
        return null;
      }
    }
  };
  const {executeRedo, renderRoadsDynamicList} = runInNewContext(
    ['pushUndo', 'executeUndo', 'executeRedo', 'syncNativeProxyToTarget', 'deselect', 'selectNativeWalkPoint',
      'syncNativeSurfaceUI', 'renderRoadsDynamicList', 'editNativeWalkNode', 'finishNativeWalkNodeEdit',
      'finishNativeWalkEdit', 'addNativeCourt', 'selectNativeCourt', 'rotateSelectedObject', 'finishCurrentRoad'].map(functionSource).join('\n') +
    [addBinding, addCourtBinding, undoBinding, rotateBinding, resetBinding, extendBinding, strokeBinding, finishRoadBinding,
      '({executeRedo, renderRoadsDynamicList})'].join('\n') + '\n', context
  );
  const undo = clicks.get('#dock-btn-undo');
  return {
    finishStroke, clicks, undo, executeRedo, paths, courts, existing, basePosArray, context, walkControls,
    transformControls, helper, roadsList, get rendered() { return rendered; }, get saved() { return saved; }
  };
}

test('dock Undo removes the added yellow walkway before reverting a terrain stroke', () => {
  const fixture = nativeSurfaceFixture();
  const {finishStroke, clicks, undo, executeRedo, paths, existing, basePosArray, context, walkControls,
    transformControls, helper} = fixture;
  finishStroke();
  clicks.get('#btn-add-new-walk')();
  const added = paths[1];
  assert.equal(context.selectedNativeWalk.path, added);
  assert.equal(walkControls.hidden, false);

  assert.deepEqual({...undo()}, {ok: true, action: 'add_native_walk'});
  assert.deepEqual(paths, [existing]);
  assert.deepEqual(fixture.rendered, [existing]);
  assert.equal(context.selectedNativeWalk, null);
  assert.equal(context.selectedObject, null);
  assert.equal(transformControls.object, null);
  assert.equal(helper.visible, false);
  assert.equal(walkControls.hidden, true);
  assert.equal(basePosArray[1], 3);
  assert.deepEqual(fixture.saved, {paths: [existing], height: 3});

  assert.equal(undo().action, 'terrain_sculpt_stroke');
  assert.equal(basePosArray[1], 1);
  assert.deepEqual(fixture.saved, {paths: [existing], height: 1});

  assert.equal(executeRedo().action, 'terrain_sculpt_stroke');
  assert.equal(executeRedo().action, 'add_native_walk');
  assert.deepEqual(paths, [existing, added]);
  assert.equal(context.selectedNativeWalk.path, added);
  assert.deepEqual(fixture.saved, {paths: [existing, added], height: 3});
});

test('reset discards yellow walkway adds from Undo and Redo without clearing terrain history', () => {
  for (const undoWalkBeforeReset of [false, true]) {
    const {finishStroke, clicks, undo, executeRedo, paths, context} = nativeSurfaceFixture();
    finishStroke();
    clicks.get('#btn-add-new-walk')();
    if (undoWalkBeforeReset) assert.equal(undo().action, 'add_native_walk');
    clicks.get('#btn-reset-native-surfaces')();
    assert.deepEqual(paths.map(p => p.id), ['existing']);
    assert.equal(undo().action, 'terrain_sculpt_stroke');
    assert.equal(executeRedo().action, 'terrain_sculpt_stroke');
    assert.equal(executeRedo().ok, false);
    assert.deepEqual(paths.map(p => p.id), ['existing']);
    assert.equal(context.selectedNativeWalk, null);
  }
});

test('redo restores a visible walkway after it was deleted from the list and its add was undone', () => {
  const fixture = nativeSurfaceFixture();
  const {clicks, paths, roadsList, undo, executeRedo, context} = fixture;
  clicks.get('#btn-add-new-walk')();
  const added = paths[1];
  assert.ok(roadsList.innerHTML.includes(added.id));
  clicks.get('delete-walk-list-row')({stopPropagation() {}});
  assert.equal(added.hidden, true);
  assert.ok(!roadsList.innerHTML.includes(added.id));

  assert.equal(undo().action, 'add_native_walk');
  assert.equal(executeRedo().action, 'add_native_walk');
  assert.equal(paths[1], added);
  assert.equal(added.hidden, false);
  assert.ok(roadsList.innerHTML.includes(added.id));
  assert.equal(context.selectedNativeWalk.path, added);
  assert.equal(fixture.saved.paths[1].hidden, false);
});

test('reset discards edits to yellow walkways even after their creation was undone', () => {
  for (const undoWalkBeforeReset of [false, true]) {
    const {finishStroke, clicks, undo, executeRedo, paths, context} = nativeSurfaceFixture();
    finishStroke();
    clicks.get('#btn-add-new-walk')();
    const added = paths[1];
    clicks.get('#btn-walk-add-pt')();
    assert.equal(added.points.length, 3);
    if (undoWalkBeforeReset) {
      assert.equal(undo().action, 'extend_native_walk_pt');
      assert.equal(undo().action, 'add_native_walk');
    }
    clicks.get('#btn-reset-native-surfaces')();
    assert.equal(undo().action, 'terrain_sculpt_stroke');
    assert.equal(executeRedo().action, 'terrain_sculpt_stroke');
    assert.equal(executeRedo().ok, false);
    assert.deepEqual(paths.map(p => p.id), ['existing']);
    assert.equal(context.selectedNativeWalk, null);
  }
});

test('reset discards Orange Court adds and edits from Undo and Redo', () => {
  for (const undoCourtBeforeReset of [false, true]) {
    const {finishStroke, clicks, undo, executeRedo, courts, context} = nativeSurfaceFixture();
    finishStroke();
    clicks.get('#btn-add-new-court')();
    const added = courts[1];
    clicks.get('#dock-btn-rotate')();
    assert.equal(added.rotY, Math.PI / 2);
    if (undoCourtBeforeReset) {
      assert.equal(undo().action, 'rotate_native_court');
      assert.equal(undo().action, 'add_native_court');
    }
    clicks.get('#btn-reset-native-surfaces')();
    assert.equal(undo().action, 'terrain_sculpt_stroke');
    assert.equal(executeRedo().action, 'terrain_sculpt_stroke');
    assert.equal(executeRedo().ok, false);
    assert.deepEqual(courts.map(c => c.id), ['existingCourt']);
    assert.equal(context.selectedNativeCourt, null);
  }
});

test('native-surface reset preserves a yellow spline and its creation can still be undone', () => {
  const fixture = nativeSurfaceFixture();
  const {clicks, paths, undo, context, roadsList} = fixture;
  context.roadsGroup.add(context.currentRoadMesh);
  clicks.get('#btn-add-new-walk')();
  const discarded = paths[1];
  const road = clicks.get('#btn-finish-road')();
  const spline = paths.find(path => path.id === road.id);
  assert.equal(spline.class, 1);

  clicks.get('#btn-reset-native-surfaces')();
  assert.ok(!paths.includes(discarded));
  assert.ok(paths.includes(spline));
  assert.equal(spline.hidden, false);
  assert.equal(context.customRoadsList[0], road);
  assert.equal(road.mesh.parent, context.roadsGroup);
  assert.ok(roadsList.innerHTML.includes(road.id));
  assert.ok(fixture.saved.paths.includes(spline));

  assert.equal(undo().action, 'road_create');
  assert.ok(!paths.includes(spline));
  assert.ok(!roadsList.innerHTML.includes(road.id));
  assert.equal(context.customRoadsList.length, 0);
  assert.equal(road.mesh.parent, null);
  assert.equal(undo().ok, false);
});

test('redo restores a visible Orange Court after it was deleted from the list and its add was undone', () => {
  const {clicks, courts, roadsList, undo, executeRedo, context} = nativeSurfaceFixture();
  clicks.get('#btn-add-new-court')();
  const added = courts[1];
  assert.ok(roadsList.innerHTML.includes(added.id));
  clicks.get('delete-court-list-row')({stopPropagation() {}});
  assert.equal(added.hidden, true);
  assert.ok(!roadsList.innerHTML.includes(added.id));
  assert.equal(undo().action, 'add_native_court');
  assert.equal(executeRedo().action, 'add_native_court');
  assert.equal(courts[1], added);
  assert.equal(added.hidden, false);
  assert.ok(roadsList.innerHTML.includes(added.id));
  assert.equal(context.selectedNativeCourt, added);
});

const {createUrbanPlanningEngine} = await import('./urban-planning-engine.js');
const catalog = readFileSync(new URL('./catalog-146.json', import.meta.url), 'utf8');
const model = JSON.parse(catalog).find(item => item.id === '#030');

function catalogGlb(withMesh) {
  const data = {
    asset: {version: '2.0'},
    scene: 0,
    scenes: [{nodes: [0]}],
    nodes: [{name: model.meshName}]
  };
  const bin = Buffer.alloc(withMesh ? 44 : 0);
  if (withMesh) {
    data.nodes[0].mesh = 0;
    data.meshes = [{primitives: [{attributes: {POSITION: 0}}]}];
    data.accessors = [{bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0]}];
    data.bufferViews = [{buffer: 0, byteLength: 36}];
    data.buffers = [{byteLength: 36}];
    bin.writeUInt32LE(36);
    bin.write('BIN\0', 4);
    bin.writeFloatLE(1, 20);
    bin.writeFloatLE(1, 36);
  }
  const json = JSON.stringify(data);
  const padded = json.padEnd(Math.ceil(json.length / 4) * 4);
  const header = Buffer.alloc(20);
  header.write('glTF');
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(header.length + padded.length + bin.length, 8);
  header.writeUInt32LE(padded.length, 12);
  header.write('JSON', 16);
  return Buffer.concat([header, Buffer.from(padded), bin]);
}

async function catalogLoader(t, scenario, packResponse) {
  t.mock.method(globalThis, 'fetch', async url => {
    if (url === './catalog-146.json') return new Response(catalog);
    if (url === './catalog-extra.json') return new Response(null, {status: 404});
    assert.equal(url, './models/packs/lowpoly_city_street_pack_buildings_stylized.glb');
    return packResponse;
  });
  globalThis.window = {};
  t.after(() => { delete globalThis.window; });
  return import(`./asset-pack-extractor.js?test=${scenario}`);
}

test('failed #030 placement does not attach, select, record undo or save an invisible group', async t => {
  const scenarios = [
    ['404', new Response(null, {status: 404})],
    ['HTML fallback', new Response('<!doctype html><html>Not a model</html>', {headers: {'Content-Type': 'text/html'}})],
    ['parse error', new Response('glTF-invalid')],
    ['zero meshes', new Response(catalogGlb(false))]
  ];
  for (const [scenario, response] of scenarios) {
    await t.test(scenario, async t => {
      const editor = fixture(await catalogLoader(t, scenario, response));
      const placement = editor.placeCatalog();
      assert.deepEqual(editor.catalogStatus().sceneAssets, []);
      await placement;
      const {sceneAssets, clickableAssets, stored, undo, selected, alert} = editor.catalogStatus();
      assert.deepEqual(sceneAssets, []);
      assert.deepEqual(clickableAssets, []);
      assert.deepEqual(editor.save().assetsData, []);
      assert.equal(stored, null);
      assert.equal(undo, undefined);
      assert.equal(selected, null);
      assert.equal(alert.hidden, false);
      assert.match(alert.textContent, /Không thể tải mô hình #030.*GLB.*Không đặt mô hình/);
    });
  }
});

test('a valid #030 is saved and can be restored with its mesh and transform', async t => {
  const loader = await catalogLoader(t, 'valid', new Response(catalogGlb(true)));
  const editor = fixture(loader);
  const placement = editor.placeCatalog();
  assert.deepEqual(editor.catalogStatus().sceneAssets, []);
  await placement;
  const {sceneAssets, clickableAssets, stored, undo, selected, alert} = editor.catalogStatus();
  assert.deepEqual(sceneAssets, [selected.name]);
  assert.deepEqual(clickableAssets, sceneAssets);
  assert.ok(selected.getObjectByProperty('isMesh', true));
  assert.equal(selected.userData.isFoliage, true);
  assert.equal(undo.type, 'spawn_asset');
  assert.equal(alert.hidden, true);
  assert.deepEqual(stored.assetsData, editor.save().assetsData);
  assert.deepEqual(stored.assetsData, [
    {id: selected.name, type: '#030', position: [2, 1, 3], rotationY: 0.5, scale: [1, 1, 1]}
  ]);
  const reloaded = fixture({...loader, storedState: stored});
  assert.equal((await reloaded.restoreCached()).ok, true);
  assert.deepEqual(reloaded.catalogStatus().sceneAssets, sceneAssets);
  assert.deepEqual(reloaded.save().assetsData, stored.assetsData);
});

test('an unavailable saved model stays out of the scene but survives saves and can be restored later', async t => {
  const loader = await catalogLoader(t, 'legacy', new Response('<!doctype html>'));
  const healthy = {id: 'bench', type: 'bench', position: [4, 2, 5], rotationY: 0, scale: 1};
  const unavailable = {...healthy, id: 'saved-model', type: '#030'};
  const storedState = {layoutRevision, timestamp: 123, assetsData: [unavailable, healthy]};
  const editor = fixture({...loader, storedState});

  assert.equal((await editor.restoreCached()).ok, true);
  const {sceneAssets, clickableAssets, alert} = editor.catalogStatus();
  assert.deepEqual(sceneAssets, ['bench']);
  assert.deepEqual(clickableAssets, ['bench']);
  assert.equal(editor.persist().ok, true);
  const {stored} = editor.catalogStatus();
  assert.equal(stored.assetsData.length, 2);
  assert.deepEqual(stored.assetsData.find(asset => asset.id === unavailable.id), unavailable);
  assert.equal(alert.hidden, false);
  assert.match(alert.textContent, /Không thể tải mô hình #030.*vị trí đã lưu vẫn được giữ lại/);

  const recoveredLoader = await catalogLoader(t, 'legacy-recovered', new Response(catalogGlb(true)));
  const recovered = fixture({...recoveredLoader, storedState: stored});
  assert.equal((await recovered.restoreCached()).ok, true);
  assert.deepEqual(recovered.catalogStatus().sceneAssets, ['bench', unavailable.id]);
  assert.deepEqual(recovered.save().assetsData.find(asset => asset.id === unavailable.id), {...unavailable, scale: [1, 1, 1]});
});

test('startup waits for saved catalog models before continuing editor setup', async () => {
  const startup = source.slice(
    source.indexOf('  // Auto-restore on startup'),
    source.indexOf('  // Safety Auto-Heal')
  );
  const saved = {assetsData: [{type: '#030'}]};
  const {promise, resolve} = Promise.withResolvers();
  let restored = false;
  let ready = false;
  const setup = runInNewContext(`(async () => { ${startup}\n enableEditor(); })()`, {
    localStorage: {getItem: () => JSON.stringify(saved)},
    STORAGE_KEY: 'test-campus-state',
    restoreStudioState: async state => {
      assert.equal(state.assetsData[0].type, '#030');
      await promise;
      restored = true;
    },
    enableEditor: () => { ready = true; }
  });
  assert.equal(ready, false);
  resolve();
  await setup;
  assert.equal(restored, true);
  assert.equal(ready, true);
});

test('a missing model is saved at the new ground height before the land revision is advanced', async t => {
  const asset = {id: 'saved-model', type: '#030', position: [4, -8, 5], rotationY: 0.5, scale: 1};
  const storedState = {layoutRevision, land: 11, assetsData: [asset]};
  const landKept = (_x, _z, savedLand) => savedLand === 12;
  const height = () => 3.125;
  const missing = await catalogLoader(t, 'regraded-missing', new Response(null, {status: 404}));
  const editor = fixture({...missing, storedState, landKept, height});
  assert.equal((await editor.restoreCached()).ok, true);
  assert.deepEqual(editor.catalogStatus().sceneAssets, []);
  editor.persist();
  const {stored} = editor.catalogStatus();
  assert.equal(stored.land, 12);
  assert.deepEqual(stored.assetsData, [{...asset, position: [4, 3.13, 5]}]);

  const available = await catalogLoader(t, 'regraded-recovered', new Response(catalogGlb(true)));
  const recovered = fixture({...available, storedState: stored, landKept, height});
  assert.equal((await recovered.restoreCached()).ok, true);
  assert.deepEqual(recovered.catalogStatus().sceneAssets, [asset.id]);
  assert.deepEqual(recovered.save().assetsData, [{...stored.assetsData[0], scale: [1, 1, 1]}]);
});

test('arrival cleanup preserves a restored catalog model outside the editor corridor', async t => {
  const asset = {id: 'saved-model', type: '#030', position: [11.5, 1, 24], rotationY: 0, scale: 1};
  const loader = await catalogLoader(t, 'arrival-edge', new Response(catalogGlb(true)));
  const editor = fixture({...loader, storedState: {layoutRevision, assetsData: [asset]}});
  assert.equal((await editor.restoreCached()).ok, true);
  const restoredMesh = editor.scene.getObjectByName(asset.id).getObjectByProperty('isMesh', true);
  const scenery = new T.Mesh(new T.BoxGeometry());
  scenery.position.set(...asset.position);
  editor.scene.add(scenery);

  const engine = createUrbanPlanningEngine({}, {});
  const purged = engine.enforceUrbanSpatialClearance(editor.scene);
  assert.equal(purged, 1);
  assert.equal(scenery.visible, false);
  assert.equal(restoredMesh.visible, true);
  assert.deepEqual(editor.save().assetsData, [{...asset, scale: [1, 1, 1]}]);
});

test('clear planted foliage removes only planted landscape records when their pack is unavailable', async t => {
  const planted = {id: 'asset_#030_planted', type: '#030', position: [4, 1, 5], rotationY: 0, scale: 1};
  const named = {...planted, id: 'named-tree'};
  const prop = {...planted, id: 'asset_#031_bench', type: '#031'};
  const assetsData = [named, planted, prop];
  const loader = await catalogLoader(t, 'clear-unavailable', new Response(null, {status: 404}));
  const editor = fixture({...loader, storedState: {layoutRevision, assetsData}});
  assert.equal((await editor.restoreCached()).ok, true);
  assert.deepEqual(editor.catalogStatus().sceneAssets, []);
  assert.deepEqual(editor.save().assetsData, assetsData);

  await editor.clearPlantedFoliage();
  assert.deepEqual(editor.catalogStatus().stored.assetsData, [named, prop]);
  editor.undo();
  assert.deepEqual(editor.catalogStatus().stored.assetsData, assetsData);
  editor.redo();
  assert.deepEqual(editor.catalogStatus().stored.assetsData, [named, prop]);
});

test('a catalog brush saves a successful drag sample after the initial sample finds no room', async () => {
  const {promise, resolve} = Promise.withResolvers();
  let saves = 0;
  const paintVegetation = runInNewContext(
    [functionSource('isCatalogAsset'), functionSource('paintVegetation'), 'paintVegetation'].join('\n'),
    {
      scatterVegetation: ({center}) => center[0] === 0 ? [] : promise,
      updateFoliageListUI: () => {},
      saveStudioState: () => { saves++; }
    }
  );
  await paintVegetation('#030', 0, 0);
  assert.equal(saves, 0);
  const drag = paintVegetation('#030', 8, 0, true);
  assert.equal(saves, 0);
  resolve([{}]);
  await drag;
  assert.equal(saves, 1);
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

test('deleting a promoted native grouped lamp persists across walkway-lamp rebuilds and fresh browser reloads', () => {
  const scene = new T.Scene();
  const lampsContainer = new T.Group();
  lampsContainer.name = 'greenery:lamp|true';
  scene.add(lampsContainer);

  const makeGroupedLamp = (name, x, z) => {
    const g = new T.Group();
    g.name = name;
    g.position.set(x, 0, z);
    g.userData = { selectableGroup: true, amenityId: 'a_lamp_bollard', isProp: true, assetType: 'a_lamp_bollard' };
    const pole = new T.Mesh(new T.CylinderGeometry(0.08, 0.1, 2.2, 6), new T.MeshBasicMaterial());
    pole.position.y = 1.1;
    const bulb = new T.Mesh(new T.SphereGeometry(0.16, 6, 6), new T.MeshBasicMaterial());
    bulb.position.y = 2.25;
    g.add(pole, bulb);
    return g;
  };

  const lampA = makeGroupedLamp('campus_walkway_lamp_0', -10.5, 14.2);
  const lampB = makeGroupedLamp('campus_walkway_lamp_1', 11.4, 15.8);
  lampsContainer.add(lampA, lampB);

  const pondGroup = new T.Group();
  pondGroup.name = 'cozy-campus-koi-pond';
  pondGroup.position.set(0, 1.0, -32.0);
  scene.add(pondGroup);
  const koiBench = makeGroupedLamp('koi_pond_bench_0', -11.2, -9.2);
  koiBench.userData.amenityId = 'a_bench_park';
  pondGroup.add(koiBench);

  const customPlacedObjects = [];
  const clickable = [];
  const demolishedNativeItems = [];
  const savedNativeObjectTransforms = new Map();
  const _demolishedRuntimeSnapshots = [];
  const undoStack = [];
  let selectedObject = null;
  let forceSaves = 0;

  const ctx = {
    T,
    scene,
    tMesh: null,
    nativeWalkwaysGroup: new T.Group(),
    nativeCourtsSmoothGroup: new T.Group(),
    roadsGroup: new T.Group(),
    layers: null,
    terrain: { height: () => 0 },
    buildingFootprints: new Map(),
    deletedBuildings: new Map(),
    customPlacedObjects,
    clickable,
    demolishedNativeItems,
    savedNativeObjectTransforms,
    _demolishedRuntimeSnapshots,
    get selectedObject() { return selectedObject; },
    set selectedObject(v) { selectedObject = v; },
    selectCustomObject: o => { selectedObject = o; },
    deselect: () => { selectedObject = null; },
    pushUndo: entry => { undoStack.push(entry); },
    updateHierarchyUI: () => {},
    updatePropsListUI: () => {},
    updateFoliageListUI: () => {},
    updateBuildingsQuickList: () => {},
    showToast: () => {},
    saveStudioState: force => { if (force) forceSaves++; },
    isProtectedBuildingObject: () => false,
    setBuildingDeleted: () => {}
  };

  const fnNames = [
    'isRoadOrSurfaceObject',
    'isBulldozeContainerGroup',
    'applyWorldTransformToNativeObject',
    'applyDemolishedToScene',
    'reapplyNativeObjectOverrides',
    'deleteSelectedAsset'
  ];
  const api = runInNewContext(
    fnNames.map(functionSource).join('\n') + `\n({ ${fnNames.join(', ')} })`,
    ctx
  );

  // 1. Simulate Select [V] promoting lampA (pushed into customPlacedObjects with isPromotedNative=true)
  lampA.userData.isCustomAsset = true;
  lampA.userData.isPromotedNative = true;
  lampA.userData.nativeName = 'campus_walkway_lamp_0';
  lampA.userData.origWorldPos = [-10.5, 14.2];
  customPlacedObjects.push(lampA);
  clickable.push(lampA);
  selectedObject = lampA;

  // 2. Delete lampA via Delete key / button -> MUST record in demolishedNativeItems & immediate save!
  assert.equal(api.deleteSelectedAsset(), true);
  assert.equal(lampA.visible, false);
  assert.equal(demolishedNativeItems.length, 1);
  assert.equal(demolishedNativeItems[0].name, 'campus_walkway_lamp_0');
  assert.equal(forceSaves, 1);

  // 3. Simulate another browser loading fresh scene + rebuildWalkwayLamps() regenerating lamps (even with shifted index!)
  lampsContainer.clear();
  const freshLampShift = makeGroupedLamp('campus_walkway_lamp_9', -10.5, 14.2);
  const freshLampKeep = makeGroupedLamp('campus_walkway_lamp_10', 11.4, 15.8);
  lampsContainer.add(freshLampShift, freshLampKeep);

  // Save a world-space move for koiBench inside pondGroup (z=-32)
  savedNativeObjectTransforms.set('koi_pond_bench_0', {
    position: [-8.0, 1.0, -39.5],
    rotationY: 0.5,
    scale: [1, 1, 1]
  });

  api.reapplyNativeObjectOverrides();
  assert.equal(freshLampShift.visible, false, 'Deleted grouped lamp must stay hidden after rebuild & fresh reload');
  assert.equal(freshLampKeep.visible, true, 'Other lamps must remain visible');

  // Verify Koi Pond bench world->local restore precision (world z=-39.5 -> local z=-7.5 inside pondGroup at z=-32)
  koiBench.updateMatrixWorld(true);
  const benchWorld = new T.Vector3();
  koiBench.getWorldPosition(benchWorld);
  assert.ok(Math.abs(benchWorld.x - (-8.0)) < 0.01);
  assert.ok(Math.abs(benchWorld.z - (-39.5)) < 0.01);

  // 4. Verify Undo / Redo keeps demolishedNativeItems in sync
  undoStack[0].undo();
  assert.equal(demolishedNativeItems.length, 0);
  assert.equal(lampA.visible, true);
  undoStack[0].redo();
  assert.equal(demolishedNativeItems.length, 1);
  assert.equal(lampA.visible, false);
});

test('editor shortcuts stay inactive outside Edit Mode and Delete on nativeProxyObj hides the walkway instead of demolishing the proxy', () => {
  // 1. Verify handleEditorKeydown is completely inert when editModeActive === false
  let actions = 0;
  const ctxClosed = {
    document: { activeElement: { tagName: 'BODY' } },
    editModeActive: false,
    activeTab: 'select',
    currentRoadPoints: [],
    selectedRoad: null,
    selectedObject: { name: 'lamp' },
    nudgeSelectedObject: () => { actions++; },
    deleteSelectedAsset: () => { actions++; },
    executeUndo: () => { actions++; },
    rotateSelectedObject: () => { actions++; },
    saveStudioState: () => { actions++; }
  };
  const handler = runInNewContext(
    ['isEditableElement', 'handleEditorKeydown'].map(functionSource).join('\n') + '\nhandleEditorKeydown',
    ctxClosed
  );
  for (const ev of [
    { key: 'Delete', code: 'Delete' },
    { key: 'g', code: 'KeyG' },
    { key: 'w', code: 'KeyW' },
    { key: 'r', code: 'KeyR' },
    { key: 'd', code: 'KeyD', ctrlKey: true }
  ]) {
    handler({ ...ev, target: { tagName: 'BODY' }, preventDefault() {} });
  }
  assert.equal(actions, 0, 'No transform/delete/grid shortcut may fire while Edit Mode is closed');

  // 2. Verify Delete on nativeProxyObj hides the selected walkway with Undo + immediate save, keeping nativeProxyObj intact
  const nativeProxyObj = new T.Group();
  nativeProxyObj.name = 'native-transform-proxy';
  const walkPath = { id: 'walk:test', hidden: false, points: [[0, 0], [5, 0]] };
  let selectedObject = nativeProxyObj;
  let selectedNativeWalk = { path: walkPath, pointIndex: 0 };
  let rebuilds = 0;
  let forceSaves = 0;
  const demolishedNativeItems = [];
  const undoStack = [];
  const delCtx = {
    T,
    scene: new T.Scene(),
    nativeProxyObj,
    get selectedObject() { return selectedObject; },
    set selectedObject(v) { selectedObject = v; },
    get selectedNativeCourt() { return null; },
    get selectedNativeWalk() { return selectedNativeWalk; },
    set selectedNativeWalk(v) { selectedNativeWalk = v; },
    deselect: () => { selectedObject = null; },
    rebuildTerrainSurfaces: () => { rebuilds++; },
    syncNativeSurfaceUI: () => {},
    updateSelectTargetInfoUI: () => {},
    saveStudioState: force => { if (force) forceSaves++; },
    pushUndo: entry => { undoStack.push(entry); },
    showToast: () => {},
    buildingFootprints: new Map(),
    customPlacedObjects: [],
    clickable: [],
    demolishedNativeItems,
    savedNativeObjectTransforms: new Map(),
    _demolishedRuntimeSnapshots: []
  };
  const deleteSelectedAsset = runInNewContext(functionSource('deleteSelectedAsset') + '\ndeleteSelectedAsset', delCtx);
  assert.equal(deleteSelectedAsset(), true);
  assert.equal(walkPath.hidden, true);
  assert.equal(nativeProxyObj.visible, true, 'nativeProxyObj must NEVER be hidden');
  assert.equal(demolishedNativeItems.length, 0, 'nativeProxyObj must NEVER pollute demolishedNativeItems');
  assert.equal(rebuilds, 1);
  assert.equal(forceSaves, 1);
  assert.equal(undoStack.length, 1);
  undoStack[0].undo();
  assert.equal(walkPath.hidden, false);
  assert.equal(forceSaves, 2);
});
