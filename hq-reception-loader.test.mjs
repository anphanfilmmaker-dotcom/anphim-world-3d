import assert from 'node:assert/strict';
import {register} from 'node:module';
import test from 'node:test';

const three = new URL('./vendor/three.module.js', import.meta.url).href;
register('data:text/javascript,' + encodeURIComponent(`export function resolve(s, c, next) { return s === 'three' ? {url: ${JSON.stringify(three)}, shortCircuit: true} : next(s, c); }`));
const T = await import('three');
const {GLTFLoader} = await import('./vendor/GLTFLoader.js');

test('late HQ reception and meeting chair meshes inherit the room camera layer', async t => {
  const pendingLoads = new Map();
  t.mock.method(GLTFLoader.prototype, 'load', (url, onLoad) => pendingLoads.set(url, onLoad));
  const {mountReceptionCluster, mountMeetingChair} = await import('./hq-reception-loader.js');
  const room = new T.Group();
  const reception = mountReceptionCluster(room, ['reception']);
  const chair = mountMeetingChair(room);
  const roomCamera = new T.PerspectiveCamera();
  roomCamera.layers.set(1);
  const campusCamera = new T.PerspectiveCamera();

  assert.equal(reception.children.length, 0);
  assert.equal(chair.children.length, 0);
  room.traverse(node => node.layers.mask = roomCamera.layers.mask);

  for (const [url, name] of [
    ['./models/kit/hq-reception.glb?v=2', 'reception'],
    ['./models/kit/hq-meeting-chair.glb', 'Cube.004'],
  ]) {
    const scene = new T.Group();
    const group = new T.Group();
    group.name = name;
    group.add(new T.Mesh(new T.BoxGeometry(), new T.MeshStandardMaterial()));
    scene.add(group);
    pendingLoads.get(url)({scene});
  }
  await Promise.resolve();

  for (const holder of [reception, chair]) {
    const meshes = [];
    holder.traverse(node => { if (node.isMesh) meshes.push(node); });
    assert.ok(meshes.length > 0, `${holder.name} attached its GLB meshes`);
    for (const mesh of meshes) {
      assert.ok(roomCamera.layers.test(mesh.layers), `${holder.name} is visible to the room camera`);
      assert.ok(!campusCamera.layers.test(mesh.layers), `${holder.name} stays off the campus layer`);
    }
  }
});
