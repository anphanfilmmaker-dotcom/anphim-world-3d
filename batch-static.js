import * as T from 'three';
import { mergeGeometries } from './vendor/BufferGeometryUtils.js';

/**
 * Merges static child meshes inside `root` by (material, castShadow, receiveShadow)
 * to collapse hundreds of small draw calls into a handful of batched meshes.
 */
export function batchStaticGroup(root) {
  if (!root) return 0;
  root.updateMatrixWorld(true);
  const rootInv = root.matrixWorld.clone().invert();
  const buckets = new Map();
  const toRemove = [];

  root.traverse(o => {
    if (!o.isMesh || o.isInstancedMesh || o.isSkinnedMesh || Array.isArray(o.material) || o.userData?.noBatch) return;
    if (!o.geometry?.attributes?.position) return;
    const key = `${o.material.uuid}|${o.castShadow ? 1 : 0}|${o.receiveShadow ? 1 : 0}`;
    if (!buckets.has(key)) {
      buckets.set(key, { mat: o.material, cast: !!o.castShadow, recv: !!o.receiveShadow, items: [] });
    }
    buckets.get(key).items.push(o);
  });

  let mergedCount = 0;
  for (const bucket of buckets.values()) {
    if (bucket.items.length < 2) continue;

    // Intersect attribute names across all geometries in the bucket so mergeGeometries never fails.
    let commonAttrs = null;
    for (const o of bucket.items) {
      const names = new Set(Object.keys(o.geometry.attributes));
      commonAttrs = commonAttrs ? new Set([...commonAttrs].filter(n => names.has(n))) : names;
    }
    if (!commonAttrs || !commonAttrs.has('position')) continue;

    const geos = [];
    const rel = new T.Matrix4();
    for (const o of bucket.items) {
      rel.multiplyMatrices(rootInv, o.matrixWorld);
      const raw = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
      for (const attr of Object.keys(raw.attributes)) {
        if (!commonAttrs.has(attr)) raw.deleteAttribute(attr);
      }
      raw.applyMatrix4(rel);
      geos.push(raw);
      toRemove.push(o);
    }

    const merged = mergeGeometries(geos, false);
    for (const g of geos) g.dispose();
    if (!merged) continue;

    const mesh = new T.Mesh(merged, bucket.mat);
    mesh.castShadow = bucket.cast;
    mesh.receiveShadow = bucket.recv;
    mesh.name = 'batched-static';
    root.add(mesh);
    mergedCount++;
  }

  for (const o of toRemove) {
    o.parent?.remove(o);
    o.geometry?.dispose?.();
  }
  return mergedCount;
}
