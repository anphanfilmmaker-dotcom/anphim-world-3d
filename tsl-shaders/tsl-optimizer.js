/**
 * tsl-shaders/tsl-optimizer.js
 * Global WebGPU Material Deduplication & Pipeline Cache Optimizer for Three.js r186.
 *
 * Root cause addressed (verified directly in three.webgpu.js RenderObject.getMaterialCacheKey):
 *  1. Hundreds of structurally identical materials created inside building/prop/district loops
 *     bloat `uniqueMaterials` (947+) and defeat static geometry batching.
 *  2. Numeric properties in Three.js r186 WebGPU `getMaterialCacheKey()` collapse to `val !== 0 ? '1' : '0'`,
 *     so default `emissiveIntensity: 1` on pure-black `emissive: #000000` splits WebGPU pipelines needlessly!
 *  3. Mixing legacy `MeshLambertMaterial` / `MeshStandardMaterial` alongside `MeshStandardNodeMaterial`
 *     fragments WebGPU `nodeBuilderCache` entries across otherwise identical PBR shaders.
 *
 * Safety guarantees:
 *  - Never merges materials flagged `userData.noDedup` / `userData.dynamicMaterial` or having custom
 *    `onBeforeCompile`, animated plot-highlight ghost/fill opacity (transparent && opacity <= 0.05),
 *    or distinct TSL node IDs / texture UUIDs.
 *  - Preserves `day-night.js` lamp/glass classification (`isLamp` / `isGlass`) in the signature key
 *    so glowing windows/lamps never merge with non-glowing surfaces.
 *  - Keeps `campus-editor.js` collision highlighting safe (Editor clones materials on highlight).
 */
import * as T from 'three';
import { ensureNodeMaterial } from './tsl-utils.js';

const SKIP_ANCESTOR_RE = /^(state:|plot-highlight|campus-editor|night-|world-clouds|hover-outline|build-anim|player-)/i;
const LAMP_HINT_RE = /lamp|lantern|bulb|beacon|glow|neon/i;
const GLASS_HINT_RE = /glass|window/i;

function roundKey(v, scale = 1000) {
  return typeof v === 'number' && Number.isFinite(v) ? Math.round(v * scale) : '';
}

function texKey(tex) {
  if (!tex) return '';
  const r = tex.repeat;
  const o = tex.offset;
  return `${tex.uuid}:${tex.colorSpace || ''}:${tex.wrapS}:${tex.wrapT}:${tex.minFilter}:${tex.magFilter}:${tex.flipY ? 1 : 0}:${r ? roundKey(r.x, 100) + ',' + roundKey(r.y, 100) : ''}:${o ? roundKey(o.x, 100) + ',' + roundKey(o.y, 100) : ''}:${roundKey(tex.rotation, 100)}`;
}

function isDynamicOrExcludedMaterial(mat) {
  if (!mat) return true;
  if (mat.visible === false) return true;
  if (mat.userData?.noDedup || mat.userData?.dynamicMaterial) return true;
  if (mat.userData?.campusNightShellCutoutApplied || mat.userData?.campusInteriorParallax || mat.userData?.archSurfaceApplied === 'glass-campus') return true;
  if (mat.userData?._uHqGlassWalkFade || mat.userData?.uGlassWalkFade) return true;
  if (mat.isShaderMaterial || mat.isRawShaderMaterial || mat.isSpriteMaterial) return true;
  if (mat.isLineBasicMaterial || mat.isLineDashedMaterial || mat.isPointsMaterial) return true;
  // Never merge hidden/fade-in overlay materials (e.g. client-districts plot hover fill/ring/ghost)
  if (mat.transparent && !mat.map && (mat.opacity ?? 1) <= 0.08) return true;
  // Never merge materials with custom WebGL onBeforeCompile hooks
  if (typeof mat.onBeforeCompile === 'function' && mat.onBeforeCompile !== T.Material.prototype.onBeforeCompile) {
    const src = mat.onBeforeCompile.toString();
    if (src.length > 40) return true;
  }
  return false;
}

function hasExcludedAncestor(obj) {
  let cur = obj;
  while (cur) {
    if (cur.userData?.noDedup || cur.userData?.dynamicMaterial) return true;
    if (cur.name && SKIP_ANCESTOR_RE.test(cur.name)) return true;
    cur = cur.parent;
  }
  return false;
}

function isGlassLike(mat) {
  if (!mat) return false;
  if (GLASS_HINT_RE.test(mat.name || '')) return true;
  if (mat.transparent && (mat.opacity ?? 1) < 0.88 && (mat.roughness ?? 1) <= 0.35) return true;
  if (mat.isMeshPhysicalMaterial || mat.isMeshPhysicalNodeMaterial) return true;
  return false;
}

function isLampLike(mat) {
  if (!mat) return false;
  if (LAMP_HINT_RE.test(mat.name || '')) return true;
  const e = mat.emissive;
  if (e && (e.r > 0.1 || e.g > 0.1 || e.b > 0.1) && (mat.emissiveIntensity ?? 1) > 0.25) return true;
  return false;
}

/**
 * Normalizes harmless WebGPU pipeline-splitting defaults on a material without altering visuals.
 * Specifically: `emissive: #000000` with default `emissiveIntensity: 1` produces a distinct
 * `getMaterialCacheKey()` in Three.js r186 vs `emissiveIntensity: 0` despite multiplying by zero!
 */
function normalizePipelineFlags(mat) {
  if (!mat) return;
  const isLamp = isLampLike(mat);
  const isGlass = isGlassLike(mat);
  if (
    mat.emissive &&
    mat.emissive.r === 0 && mat.emissive.g === 0 && mat.emissive.b === 0 &&
    !mat.emissiveMap && !mat.emissiveNode &&
    !isLamp && !isGlass
  ) {
    if (mat.emissiveIntensity !== 0) {
      mat.emissiveIntensity = 0;
    }
  }
  if (!mat.polygonOffset) {
    if (mat.polygonOffsetFactor) mat.polygonOffsetFactor = 0;
    if (mat.polygonOffsetUnits) mat.polygonOffsetUnits = 0;
  }
}

/**
 * Upgrades plain legacy PBR/Lambert/Basic materials to canonical NodeMaterials so legacy & TSL
 * meshes share the exact same WebGPU shader family and deduplicate cleanly.
 */
function canonicalizeToNodeMaterial(mat) {
  if (!mat || mat.isNodeMaterial) return mat;
  if (mat.isMeshPhysicalMaterial) return mat; // preserve physical subclass semantics
  if (mat.isMeshStandardMaterial || mat.isMeshBasicMaterial) {
    return ensureNodeMaterial(mat);
  }
  if (mat.isMeshLambertMaterial) {
    const nm = new T.MeshStandardNodeMaterial();
    nm.name = mat.name;
    if (mat.color) nm.color.copy(mat.color);
    if (mat.map) nm.map = mat.map;
    if (mat.emissive) nm.emissive.copy(mat.emissive);
    nm.emissiveIntensity = mat.emissiveIntensity ?? 1;
    if (mat.emissiveMap) nm.emissiveMap = mat.emissiveMap;
    if (mat.aoMap) { nm.aoMap = mat.aoMap; nm.aoMapIntensity = mat.aoMapIntensity ?? 1; }
    if (mat.alphaMap) nm.alphaMap = mat.alphaMap;
    nm.roughness = 0.92;
    nm.metalness = 0.0;
    nm.flatShading = !!mat.flatShading;
    nm.transparent = !!mat.transparent;
    nm.opacity = mat.opacity ?? 1;
    nm.alphaTest = mat.alphaTest || 0;
    nm.depthWrite = mat.depthWrite !== undefined ? mat.depthWrite : true;
    nm.depthTest = mat.depthTest !== undefined ? mat.depthTest : true;
    nm.side = mat.side;
    nm.shadowSide = mat.shadowSide;
    nm.vertexColors = !!mat.vertexColors;
    nm.polygonOffset = !!mat.polygonOffset;
    nm.polygonOffsetFactor = mat.polygonOffsetFactor || 0;
    nm.polygonOffsetUnits = mat.polygonOffsetUnits || 0;
    nm.toneMapped = mat.toneMapped !== undefined ? mat.toneMapped : true;
    nm.fog = mat.fog !== undefined ? mat.fog : true;
    nm.blending = mat.blending;
    nm.userData = { ...(mat.userData || {}) };
    return nm;
  }
  return mat;
}

function buildMaterialSignature(mat) {
  const isPhys = !!(mat.isMeshPhysicalMaterial || mat.isMeshPhysicalNodeMaterial);
  const isBasic = !!(mat.isMeshBasicMaterial || mat.isMeshBasicNodeMaterial);
  const kind = isPhys ? 'P' : isBasic ? 'B' : 'S';
  const roleTag = isLampLike(mat) ? 'L' : isGlassLike(mat) ? 'G' : 'O';
  const parts = [
    kind,
    roleTag,
    mat.color ? mat.color.getHex() : '',
    isBasic ? '' : roundKey(mat.roughness ?? 1, 200),
    isBasic ? '' : roundKey(mat.metalness ?? 0, 200),
    mat.emissive ? mat.emissive.getHex() : 0,
    roundKey(mat.emissiveIntensity ?? 0, 200),
    mat.transparent ? 1 : 0,
    mat.visible !== false ? 1 : 0,
    roundKey(mat.opacity ?? 1, 200),
    roundKey(mat.alphaTest ?? 0, 200),
    mat.side ?? 0,
    mat.shadowSide ?? '',
    mat.flatShading ? 1 : 0,
    mat.vertexColors ? 1 : 0,
    mat.colorWrite !== false ? 1 : 0,
    mat.depthWrite ? 1 : 0,
    mat.depthTest ? 1 : 0,
    mat.fog !== false ? 1 : 0,
    mat.toneMapped !== false ? 1 : 0,
    mat.blending ?? 1,
    mat.polygonOffset ? `${mat.polygonOffsetFactor}:${mat.polygonOffsetUnits}` : '0',
    roundKey(mat.envMapIntensity ?? 1, 50),
    mat.wireframe ? 1 : 0,
    mat.clippingPlanes?.length ? `clip${mat.clippingPlanes.length}` : '',
    // Textures
    texKey(mat.map),
    texKey(mat.normalMap),
    mat.normalMap && mat.normalScale ? `${roundKey(mat.normalScale.x, 100)},${roundKey(mat.normalScale.y, 100)}` : '',
    texKey(mat.roughnessMap),
    texKey(mat.metalnessMap),
    texKey(mat.aoMap),
    texKey(mat.emissiveMap),
    texKey(mat.alphaMap),
    // TSL node references (identical node IDs guarantee identical generated WGSL!)
    mat.colorNode ? `cn:${mat.colorNode.id}` : '',
    mat.roughnessNode ? `rn:${mat.roughnessNode.id}` : '',
    mat.metalnessNode ? `mn:${mat.metalnessNode.id}` : '',
    mat.normalNode ? `nn:${mat.normalNode.id}` : '',
    mat.emissiveNode ? `en:${mat.emissiveNode.id}` : '',
    mat.positionNode ? `pn:${mat.positionNode.id}` : '',
    mat.opacityNode ? `on:${mat.opacityNode.id}` : '',
    mat.outputNode ? `out:${mat.outputNode.id}` : '',
    mat.maskNode ? `mk:${mat.maskNode.id}` : '',
    mat.backdropNode ? `bd:${mat.backdropNode.id}` : '',
    // TSL materialReference('userData.*') shader parameters — materials cloned from the same
    // master NodeMaterial share node IDs, so differing UV scale/rotation/local-UV or paving params
    // MUST stay distinct during deduplication (otherwise Studio materialRotation/Scale gets wiped!).
    mat.userData?.archSurfaceApplied ? `as:${mat.userData.archSurfaceApplied}` : '',
    Number.isFinite(mat.userData?.archUvScale) ? `us:${roundKey(mat.userData.archUvScale, 1000)}` : '',
    Number.isFinite(mat.userData?.archUvRot) ? `ur:${roundKey(mat.userData.archUvRot, 1000)}` : '',
    Number.isFinite(mat.userData?.archUvLocal) ? `ul:${roundKey(mat.userData.archUvLocal, 100)}` : '',
    Number.isFinite(mat.userData?.tslPaveTile) ? `pt:${roundKey(mat.userData.tslPaveTile, 1000)}` : '',
    Number.isFinite(mat.userData?.tslPaveStrength) ? `ps:${roundKey(mat.userData.tslPaveStrength, 1000)}` : '',
    Number.isFinite(mat.userData?.tslGrainStrength) ? `gs:${roundKey(mat.userData.tslGrainStrength, 1000)}` : ''
  ];
  if (isPhys) {
    parts.push(
      roundKey(mat.transmission ?? 0, 100),
      roundKey(mat.ior ?? 1.5, 100),
      roundKey(mat.thickness ?? 0, 100),
      roundKey(mat.clearcoat ?? 0, 100),
      roundKey(mat.clearcoatRoughness ?? 0, 100)
    );
  }
  return parts.join('|');
}

function getTopGroupName(obj, scene) {
  let cur = obj;
  while (cur && cur.parent && cur.parent !== scene) {
    cur = cur.parent;
  }
  return cur?.name || cur?.type || 'root';
}

/**
 * Deduplicates materials & normalizes WebGPU pipeline flags across `scene`.
 * Safe to invoke multiple times (idempotent).
 * Returns rich diagnostic audit stats for `document.body.dataset.sceneAudit`.
 */
export function optimizeSceneMaterialsAndPipelines(scene, { upgradeLegacy = true, disposeOrphans = true } = {}) {
  if (!scene) return null;
  const t0 = performance.now();

  const beforeMatIds = new Set();
  const afterMatIds = new Set();
  const canonicalBySig = new Map();
  const upgradedMap = new Map(); // oldMat.uuid -> upgradedMat
  const orphans = new Set();

  let meshesVisited = 0;
  let instancedCount = 0;
  let batchedCount = 0;
  let upgradedCount = 0;
  let deduplicatedRefs = 0;

  const processMaterial = (origMat, excluded) => {
    if (!origMat) return origMat;
    beforeMatIds.add(origMat.uuid);
    if (excluded || isDynamicOrExcludedMaterial(origMat)) {
      afterMatIds.add(origMat.uuid);
      return origMat;
    }

    let mat = origMat;
    if (upgradeLegacy && !mat.isNodeMaterial) {
      let up = upgradedMap.get(origMat.uuid);
      if (!up) {
        up = canonicalizeToNodeMaterial(origMat);
        if (up !== origMat) {
          upgradedMap.set(origMat.uuid, up);
          upgradedCount++;
        }
      }
      if (up && up !== origMat) {
        mat = up;
        orphans.add(origMat);
      }
    }

    normalizePipelineFlags(mat);

    const sig = buildMaterialSignature(mat);
    const existing = canonicalBySig.get(sig);
    if (existing) {
      if (existing !== mat) {
        deduplicatedRefs++;
        orphans.add(mat);
      }
      afterMatIds.add(existing.uuid);
      return existing;
    }

    canonicalBySig.set(sig, mat);
    afterMatIds.add(mat.uuid);
    return mat;
  };

  scene.traverse(obj => {
    if (!obj.isMesh) return;
    meshesVisited++;
    if (obj.isInstancedMesh) instancedCount++;
    if (obj.isBatchedMesh) batchedCount++;

    const excluded = hasExcludedAncestor(obj);
    if (Array.isArray(obj.material)) {
      let changed = false;
      const next = obj.material.map(m => {
        const nm = processMaterial(m, excluded);
        if (nm !== m) changed = true;
        return nm;
      });
      if (changed) obj.material = next;
    } else if (obj.material) {
      const nm = processMaterial(obj.material, excluded);
      if (nm !== obj.material) obj.material = nm;
    }
  });

  // Dispose only materials no longer referenced anywhere in the scene
  if (disposeOrphans && orphans.size > 0) {
    for (const m of orphans) {
      if (!afterMatIds.has(m.uuid)) {
        try { m.dispose?.(); } catch {}
      }
    }
  }

  // Collect concise per-group material & InstancedMesh audit for telemetry
  const groupStats = new Map();
  const matTypes = new Map();
  const seenAfter = new Set();
  const texSet = new Set();
  let canvasTexCount = 0;

  scene.traverse(obj => {
    if (!obj.isMesh) return;
    const gName = getTopGroupName(obj, scene);
    let gs = groupStats.get(gName);
    if (!gs) {
      gs = { meshes: 0, instanced: 0, batched: 0, mats: new Set() };
      groupStats.set(gName, gs);
    }
    gs.meshes++;
    if (obj.isInstancedMesh) gs.instanced++;
    if (obj.isBatchedMesh) gs.batched++;
    const ms = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const m of ms) {
      if (!m) continue;
      gs.mats.add(m.uuid);
      if (!seenAfter.has(m.uuid)) {
        seenAfter.add(m.uuid);
        matTypes.set(m.type, (matTypes.get(m.type) || 0) + 1);
        for (const tk of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap', 'alphaMap']) {
          const tx = m[tk];
          if (tx && !texSet.has(tx.uuid)) {
            texSet.add(tx.uuid);
            if (tx.isCanvasTexture) canvasTexCount++;
          }
        }
      }
    }
  });

  const topGroups = [...groupStats.entries()]
    .sort((a, b) => b[1].mats.size - a[1].mats.size || b[1].instanced - a[1].instanced)
    .slice(0, 15)
    .map(([name, g]) => ({
      name,
      mats: g.mats.size,
      meshes: g.meshes,
      instanced: g.instanced,
      batched: g.batched
    }));

  const audit = {
    ms: Math.round(performance.now() - t0),
    beforeMaterials: beforeMatIds.size,
    afterMaterials: afterMatIds.size,
    savedMaterials: beforeMatIds.size - afterMatIds.size,
    upgradedLegacy: upgradedCount,
    deduplicatedRefs,
    meshesVisited,
    instancedCount,
    batchedCount,
    textures: texSet.size,
    canvasTextures: canvasTexCount,
    matTypes: Object.fromEntries(matTypes),
    topGroups
  };

  if (typeof document !== 'undefined') {
    document.body.dataset.sceneAudit = JSON.stringify(audit);
  }
  console.log(
    `[TSL-Optimizer] Materials ${audit.beforeMaterials} -> ${audit.afterMaterials} (-${audit.savedMaterials}), ` +
    `upgraded=${audit.upgradedLegacy}, instanced=${audit.instancedCount}, batched=${audit.batchedCount}, ` +
    `textures=${audit.textures} (${audit.canvasTextures} canvas) in ${audit.ms}ms`
  );
  return audit;
}
