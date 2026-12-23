import * as T from 'three';
import { GLTFLoader } from './vendor/GLTFLoader.js';

const loader = new GLTFLoader();
const URL = './models/kit/hq-reception.glb?v=2';
let promise = null;
let loadedGltf = null;
const clusterCache = new Map();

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

function findNode(scene, name) {
  let src = null;
  scene.traverse(o => { if (!src && o.name === name) src = o; });
  if (!src) {
    const tn = norm(name);
    scene.traverse(o => { if (!src && norm(o.name) === tn) src = o; });
  }
  return src;
}

/**
 * Extracts multiple sibling nodes as ONE unified cluster preserving 100% of their
 * relative positions and 1:1 proportions (e.g. desk + monitor + open notebook + swivel chair).
 */
function getClusterProto(gltf, nodeNames) {
  const cacheKey = nodeNames.join('|');
  if (clusterCache.has(cacheKey)) return clusterCache.get(cacheKey);
  if (!gltf?.scene) return null;

  const inner = new T.Group();
  let foundAny = false;
  for (const name of nodeNames) {
    const src = findNode(gltf.scene, name);
    if (!src) continue;
    foundAny = true;
    const wp = new T.Vector3(), wq = new T.Quaternion(), ws = new T.Vector3();
    src.matrixWorld.decompose(wp, wq, ws);
    const c = src.clone(true);
    c.position.copy(wp); c.quaternion.copy(wq); c.scale.copy(ws);
    inner.add(c);
  }
  if (!foundAny) return null;

  const wrap = new T.Group();
  wrap.add(inner);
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

  clusterCache.set(cacheKey, wrap);
  return wrap;
}

/**
 * Mounts a multi-node GLB cluster into `parent`, preserving 1:1 relative scale among pieces,
 * with optional material recoloring (`recolor: { materialName: hexColor }`).
 */
export function mountReceptionCluster(parent, nodeNames, { w = 0, h = 0, d = 0, x = 0, y = 0, z = 0, rotY = 0, recolor = null } = {}) {
  const holder = new T.Group();
  holder.name = `hq-cluster-${nodeNames[0]}`;
  holder.userData.interior = true;
  holder.position.set(x, y, z);
  parent.add(holder);

  const attach = (gltf) => {
    if (!holder.parent || !gltf) return;
    const proto = getClusterProto(gltf, nodeNames);
    if (!proto) return;
    const inst = proto.clone(true);
    inst.rotation.y = rotY;

    inst.traverse(c => {
      c.userData.interior = true;
      c.layers.mask = holder.layers.mask;
      if (recolor && c.isMesh && c.material) {
        const applyMat = (m) => {
          const hex = recolor[m.name] ?? recolor[norm(m.name)];
          if (hex == null) return m;
          const cloned = m.clone();
          cloned.color.setHex(hex);
          cloned.needsUpdate = true;
          return cloned;
        };
        c.material = Array.isArray(c.material) ? c.material.map(applyMat) : applyMat(c.material);
      }
    });

    inst.updateMatrixWorld(true);
    const b1 = new T.Box3().setFromObject(inst);
    const sz = b1.getSize(new T.Vector3());
    const scales = [];
    if (w > 0 && sz.x > 0.001) scales.push(w / sz.x);
    if (h > 0 && sz.y > 0.001) scales.push(h / sz.y);
    if (d > 0 && sz.z > 0.001) scales.push(d / sz.z);
    if (scales.length) inst.scale.multiplyScalar(Math.min(...scales));
    inst.updateMatrixWorld(true);

    const b2 = new T.Box3().setFromObject(inst);
    const c2 = b2.getCenter(new T.Vector3());
    inst.position.x -= c2.x;
    inst.position.y -= b2.min.y;
    inst.position.z -= c2.z;
    holder.add(inst);
  };

  if (loadedGltf) attach(loadedGltf);
  else ensureLoaded().then(attach);

  return holder;
}

// Preload lightweight reception + locker kit & meeting chair in background so first HQ entry renders immediately
if (typeof window !== 'undefined' && typeof process === 'undefined') ensureLoaded();

const CHAIR_URL = './models/kit/hq-meeting-chair.glb';
let chairPromise = null;
let loadedChairGltf = null;
let chairProto = null;

function ensureChairLoaded() {
  if (!chairPromise) {
    chairPromise = new Promise(res => {
      loader.load(CHAIR_URL, gltf => {
        if (gltf?.scene) gltf.scene.updateMatrixWorld(true);
        loadedChairGltf = gltf || null;
        res(loadedChairGltf);
      }, undefined, err => {
        console.warn('[hq-reception-loader] Meeting chair GLB load error:', err);
        res(null);
      });
    });
  }
  return chairPromise;
}

function getChairProto(gltf) {
  if (chairProto) return chairProto;
  if (!gltf?.scene) return null;
  const src = findNode(gltf.scene, 'Cube.004') || gltf.scene;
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

  chairProto = wrap;
  return wrap;
}

/**
 * Mounts the brown leather armless swivel chair (118KB) scaled cleanly for meeting rooms.
 */
export function mountMeetingChair(parent, { w = 0.56, h = 0.86, d = 0.56, x = 0, y = 0, z = 0, rotY = 0 } = {}) {
  const holder = new T.Group();
  holder.name = 'hq-meeting-swivel-chair';
  holder.userData.interior = true;
  holder.position.set(x, y, z);
  parent.add(holder);

  const attach = (gltf) => {
    if (!holder.parent || !gltf) return;
    const proto = getChairProto(gltf);
    if (!proto) return;
    const inst = proto.clone(true);
    inst.rotation.y = rotY;
    inst.traverse(c => {
      c.userData.interior = true;
      c.layers.mask = holder.layers.mask;
    });
    inst.updateMatrixWorld(true);
    const b1 = new T.Box3().setFromObject(inst);
    const sz = b1.getSize(new T.Vector3());
    const scales = [];
    if (w > 0 && sz.x > 0.001) scales.push(w / sz.x);
    if (h > 0 && sz.y > 0.001) scales.push(h / sz.y);
    if (d > 0 && sz.z > 0.001) scales.push(d / sz.z);
    if (scales.length) inst.scale.multiplyScalar(Math.min(...scales));
    inst.updateMatrixWorld(true);

    const b2 = new T.Box3().setFromObject(inst);
    const c2 = b2.getCenter(new T.Vector3());
    inst.position.x -= c2.x;
    inst.position.y -= b2.min.y;
    inst.position.z -= c2.z;
    holder.add(inst);
  };

  if (loadedChairGltf) attach(loadedChairGltf);
  else ensureChairLoaded().then(attach);

  return holder;
}

if (typeof window !== 'undefined' && typeof process === 'undefined') ensureChairLoaded();
