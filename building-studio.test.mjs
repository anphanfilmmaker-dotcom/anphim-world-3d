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
