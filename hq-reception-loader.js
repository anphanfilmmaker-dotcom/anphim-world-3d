import * as T from 'three';
import { GLTFLoader } from './vendor/GLTFLoader.js';

const loader = new GLTFLoader();
const URL = './models/kit/hq-reception.glb';
let promise = null;
let loadedGltf = null;
const protos = new Map();

function ensureLoaded() {
  if (!promise) {
    promise = new Promise(res => {
      loader.load(URL, gltf => {
        if (gltf?.scene) gltf.scene.updateMatrixWorld(true);
        loadedGltf = gltf || null;
        res(loadedGltf);
      }, undefined, err => {
        console.warn('[hq-reception-loader] GLB load error:', err);
        res(null);
      });
    });
  }
  return promise;
}

const norm = s => String(s || '').replace(/[\.\:\s_-]+/g, '').toLowerCase();

function getProto(gltf, name) {
  if (protos.has(name)) return protos.get(name);
  if (!gltf?.scene) return null;
  let src = null;
  gltf.scene.traverse(o => { if (!src && o.name === name) src = o; });
  if (!src) {
    const tn = norm(name);
    gltf.scene.traverse(o => { if (!src && norm(o.name) === tn) src = o; });
  }
  if (!src) return null;

  const wp = new T.Vector3(), wq = new T.Quaternion(), ws = new T.Vector3();
  src.matrixWorld.decompose(wp, wq, ws);
  const c = src.clone(true);
  c.position.copy(wp); c.quaternion.copy(wq); c.scale.copy(ws);

  const inner = new T.Group(); inner.add(c);
  const wrap = new T.Group(); wrap.add(inner);
  wrap.updateMatrixWorld(true);

  const box = new T.Box3().setFromObject(inner);
  if (box.isEmpty()) return null;
  const ctr = box.getCenter(new T.Vector3());
  inner.position.set(-ctr.x, -box.min.y, -ctr.z);
  wrap.updateMatrixWorld(true);

  wrap.traverse(m => {
    if (!m.isMesh) return;
    m.castShadow = true;
    m.receiveShadow = true;
    const mats = Array.isArray(m.material) ? m.material : [m.material];
    mats.forEach(mat => {
      if (!mat) return;
      if (mat.map) mat.map.colorSpace = T.SRGBColorSpace;
      mat.needsUpdate = true;
    });
  });

  protos.set(name, wrap);
  return wrap;
}

export function mountReceptionPiece(parent, nodeName, { w = 0, h = 0, d = 0, x = 0, y = 0, z = 0, rotY = 0 } = {}) {
  const holder = new T.Group();
  holder.name = `hq-rec-${nodeName}`;
  holder.userData.interior = true;
  holder.position.set(x, y, z);
  parent.add(holder);

  const attach = (gltf) => {
    if (!holder.parent || !gltf) return;
    const proto = getProto(gltf, nodeName);
    if (!proto) return;
    const inst = proto.clone(true);
    inst.rotation.y = rotY;
    inst.traverse(c => { c.userData.interior = true; });
    holder.add(inst);
    holder.updateMatrixWorld(true);

    const b1 = new T.Box3().setFromObject(inst);
    const sz = b1.getSize(new T.Vector3());
    const scales = [];
    if (w > 0 && sz.x > 0.001) scales.push(w / sz.x);
    if (h > 0 && sz.y > 0.001) scales.push(h / sz.y);
    if (d > 0 && sz.z > 0.001) scales.push(d / sz.z);
    if (scales.length) inst.scale.multiplyScalar(Math.min(...scales));
    holder.updateMatrixWorld(true);

    const b2 = new T.Box3().setFromObject(inst);
    const c2 = b2.getCenter(new T.Vector3());
    inst.position.x -= c2.x;
    inst.position.y -= b2.min.y;
    inst.position.z -= c2.z;
  };

  if (loadedGltf) attach(loadedGltf);
  else ensureLoaded().then(attach);

  return holder;
}

// Preload lightweight 545KB reception kit in background so first HQ entry renders immediately
ensureLoaded();
