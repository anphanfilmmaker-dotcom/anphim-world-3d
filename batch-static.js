import * as T from 'three';
import { mergeGeometries } from './vendor/BufferGeometryUtils.js';

/**
 * Merges or GPU-batches static child meshes inside `root` by (material, castShadow, receiveShadow).
 * - Uses Three.js r186 `THREE.BatchedMesh` when `useBatchedMesh: true` (keeps per-object frustum culling,
 *   dynamic visibility via `setVisibleAt`, and per-instance color overrides via `setColorAt` in 1 draw call!).
 * - Falls back seamlessly to `mergeGeometries` for mixed-attribute buckets or small groups.
 */
export function batchStaticGroup(root, { skip = null, freeze = true, useBatchedMesh = false, minBatchSize = 4 } = {}) {
  if (!root) return 0;
  root.updateMatrixWorld(true);
  const rootInv = root.matrixWorld.clone().invert();
  const buckets = new Map();
  const toRemove = [];

  root.traverse(o => {
    if (!o.isMesh || !o.visible || o.isInstancedMesh || o.isBatchedMesh || o.isSkinnedMesh || Array.isArray(o.material) || o.userData?.noBatch) return;
    if (o.material?.userData?.archUvLocal > 0.5) return;
    if (skip && skip(o)) return;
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

    // Intersect attribute names across all geometries in the bucket so batching/merging never fails.
    let commonAttrs = null;
    for (const o of bucket.items) {
      const names = new Set(Object.keys(o.geometry.attributes));
      commonAttrs = commonAttrs ? new Set([...commonAttrs].filter(n => names.has(n))) : names;
    }
    if (!commonAttrs || !commonAttrs.has('position')) continue;

    // Path A: THREE.BatchedMesh (1 draw call + per-object frustum culling + visibility/color control!)
    if (useBatchedMesh && typeof T.BatchedMesh === 'function' && bucket.items.length >= minBatchSize) {
      try {
        const prepared = [];
        let totalVerts = 0;
        let totalIndices = 0;
        const rel = new T.Matrix4();
        for (const o of bucket.items) {
          const g = o.geometry.clone();
          for (const attr of Object.keys(g.attributes)) {
            if (!commonAttrs.has(attr)) g.deleteAttribute(attr);
          }
          const vCount = g.attributes.position.count;
          const iCount = g.index ? g.index.count : vCount;
          totalVerts += vCount;
          totalIndices += iCount;
          rel.multiplyMatrices(rootInv, o.matrixWorld);
          prepared.push({ geo: g, mat4: rel.clone(), item: o });
        }
        const batched = new T.BatchedMesh(prepared.length, totalVerts + 32, totalIndices + 32, bucket.mat);
        batched.castShadow = bucket.cast;
        batched.receiveShadow = bucket.recv;
        batched.perObjectFrustumCulled = true;
        batched.sortObjects = false;
        batched.name = 'batched-static-gpu';

        const instanceMap = new Map();
        for (const p of prepared) {
          const geoId = batched.addGeometry(p.geo);
          const instId = batched.addInstance(geoId);
          batched.setMatrixAt(instId, p.mat4);
          if (p.item.name) instanceMap.set(p.item.name, instId);
          p.geo.dispose();
        }
        batched.userData.instanceMap = instanceMap;
        batched.computeBoundingBox();
        batched.computeBoundingSphere();
        if (freeze) {
          batched.updateMatrix();
          batched.matrixAutoUpdate = false;
        }
        toRemove.push(...bucket.items);
        root.add(batched);
        mergedCount++;
        continue;
      } catch (err) {
        console.warn('[batch-static] BatchedMesh fallback to mergeGeometries:', err?.message || err);
      }
    }

    // Path B: mergeGeometries static collapse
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
    }

    const merged = mergeGeometries(geos, false);
    for (const g of geos) g.dispose();
    if (!merged) continue;
    toRemove.push(...bucket.items);

    const mesh = new T.Mesh(merged, bucket.mat);
    mesh.castShadow = bucket.cast;
    mesh.receiveShadow = bucket.recv;
    mesh.name = 'batched-static';
    if (freeze) {
      mesh.updateMatrix();
      mesh.matrixAutoUpdate = false;
    }
    root.add(mesh);
    mergedCount++;
  }

  for (const o of toRemove) {
    o.parent?.remove(o);
    o.geometry?.dispose?.();
  }
  return mergedCount;
}

/**
 * Creates a dynamic `THREE.BatchedMesh` from an array of geometry archetypes + placement descriptors.
 * Ideal for multi-species props & `ez-tree` groves: 1 single draw call across ALL species variants,
 * with per-object frustum culling, `setVisibleAt()`, and `setColorAt()`.
 */
export function createArchetypeBatchedMesh(archetypes, placements, material, {
  name = 'archetype-batched-mesh',
  castShadow = true,
  receiveShadow = true
} = {}) {
  if (!archetypes?.length || !placements?.length) return null;
  let totalVerts = 0;
  let totalIndices = 0;
  for (const g of archetypes) {
    if (!g?.attributes?.position) continue;
    totalVerts += g.attributes.position.count;
    totalIndices += g.index ? g.index.count : g.attributes.position.count;
  }
  const batched = new T.BatchedMesh(placements.length, totalVerts + 32, totalIndices + 32, material);
  batched.name = name;
  batched.castShadow = castShadow;
  batched.receiveShadow = receiveShadow;
  batched.perObjectFrustumCulled = true;
  batched.sortObjects = false;

  const geoIds = archetypes.map(g => (g ? batched.addGeometry(g) : -1));
  const m4 = new T.Matrix4();
  const q = new T.Quaternion();
  const s = new T.Vector3();
  const p = new T.Vector3();
  const e = new T.Euler();
  const col = new T.Color();

  for (let i = 0; i < placements.length; i++) {
    const pl = placements[i];
    const gid = geoIds[pl.variant % geoIds.length];
    if (gid < 0) continue;
    const iid = batched.addInstance(gid);
    p.set(pl.x, pl.y, pl.z);
    e.set(pl.rx || 0, pl.ry || 0, pl.rz || 0);
    q.setFromEuler(e);
    s.set(pl.sx ?? pl.scale ?? 1, pl.sy ?? pl.scale ?? 1, pl.sz ?? pl.scale ?? 1);
    m4.compose(p, q, s);
    batched.setMatrixAt(iid, m4);
    if (pl.color !== undefined) {
      col.set(pl.color);
      batched.setColorAt(iid, col);
    }
  }
  batched.computeBoundingBox();
  batched.computeBoundingSphere();
  if (!batched.boundingSphere || !Number.isFinite(batched.boundingSphere.radius) || batched.boundingSphere.radius <= 0) {
    batched.frustumCulled = false;
    batched.perObjectFrustumCulled = false;
  }
  batched.updateMatrix();
  batched.matrixAutoUpdate = false;
  return batched;
}

/**
 * Locks matrixAutoUpdate = false on static descendant meshes so Three.js skips
 * recomputing local matrices every frame (parent transforms still propagate cleanly).
 */
export function freezeStaticGroup(root, { skip = null } = {}) {
  if (!root) return 0;
  let count = 0;
  root.traverse(o => {
    if (o === root || !o.isMesh) return;
    if (skip && skip(o)) return;
    if (o.matrixAutoUpdate) {
      o.updateMatrix();
      o.matrixAutoUpdate = false;
      count++;
    }
  });
  return count;
}
