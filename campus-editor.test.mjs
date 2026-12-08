import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {runInNewContext} from 'node:vm';
import {migrateHQForecourt} from './hq-forecourt-state.js';
import * as T from './vendor/three.module.js';

const source = readFileSync(new URL('./campus-editor.js', import.meta.url), 'utf8');
const functions = ['serializeStudioState', 'loadStudioState'].map(name =>
  source.match(new RegExp(`^  function ${name}\\([^\\n]*\\n[\\s\\S]*?^  }`, 'm'))[0]);
const {layoutRevision} = JSON.parse(readFileSync(new URL('./physical-topology.json', import.meta.url), 'utf8'));
const relocated = ['google', 'schedule', 'reserve'].map(name => 'bld:facility:' + name);
const hq = 'bld:facility:hq';
const ids = [...relocated, hq];

// Execute the editor's persistence routines without initializing its DOM or WebGL UI.
function fixture() {
  const buildingFootprints = new Map(ids.map(id => [id, {group: new T.Group()}]));
  for (const {group} of buildingFootprints.values()) group.position.set(1, 2, 3);
  const noop = () => {};
  const {serializeStudioState, loadStudioState} = runInNewContext(
    functions.join('\n') + '\n({serializeStudioState, loadStudioState})', {
      buildingFootprints, LAYOUT_REVISION: layoutRevision, GRID: {land: 12}, nx: 1, nz: 1,
      modifiedHeightIndices: [], modifiedColorIndices: [], baseColorArray: null,
      customRoadsList: [], gridRoadsMap: new Map(), customPlacedObjects: [], demolishedNativeItems: [],
      initialNativeCourts: [], initialNativeWalks: [], terrain: null, roads: null,
      migrateHQForecourt, clearCustomRoads: noop, clearAllCustomAssets: noop,
      T,
      nativeWalkwaysGroup: {}, nativeCourtsSmoothGroup: {}, roadsGroup: {}, setTimeout: noop,
      renderRoadsDynamicList: noop, window: {}, syncRoadMarkings: noop, updateHierarchyUI: noop, showToast: noop
    }
  );
  return {
    save: () => JSON.parse(JSON.stringify(serializeStudioState())),
    load: loadStudioState,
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
