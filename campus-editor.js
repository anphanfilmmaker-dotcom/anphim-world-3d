import * as T from 'three';
import { TransformControls } from './vendor/TransformControls.js';
import { applyCampusPaving, applyWalkwayRibbonPaving, applyWalkwaySDFMaterial, applyCarRoadSDFMaterial } from './paving-pattern.js?rev=10';
import { buildWalkwaySDFNetwork, buildCarRoadSDFNetwork } from './walkway-graph.js?rev=10';
import { buildCourtFurniture } from './court-furniture.js?rev=hq-forecourt-3';
import { migrateHQForecourt } from './hq-forecourt-state.js';
import { isAccessRoadBridgeNode, isAccessRoadBridgeSegment, shiftAccessRoadBridgeIndices, straightenRoadApproaches } from './access-roads.js';
import { roadCorridor, placementRectangle } from './building-road-placement.js';
import { sampleCirculationCurve } from './circulation.js';
import { RING_SURFACE_HALF_WIDTH } from './road-surfaces.js?rev=1';
import { districtPlan } from './district-layout.js';
import { GLTFLoader } from './vendor/GLTFLoader.js';
import { getStudioModelById, loadStudioCatalog } from './asset-pack-extractor.js?rev=146';
import { cloneOutdoorAmenity, OUTDOOR_AMENITY_IDS } from './outdoor-amenities.js';
import { idbPutBlob } from './terrain-cache.js';
import {
  computeBoundsTree,
  disposeBoundsTree
} from './vendor/three-mesh-bvh.module.js';

// Note: Keep native T.Mesh.prototype.raycast intact because terrain mesh uses multi-material groups
try {
  T.BufferGeometry.prototype.computeBoundsTree = computeBoundsTree;
  T.BufferGeometry.prototype.disposeBoundsTree = disposeBoundsTree;
} catch (e) {
  console.warn('[Editor] three-mesh-bvh init warning:', e);
}

/**
 * AN PHIM WORLD — OPEN-SOURCE VISUAL CAMPUS EDITOR & UNIFIED AGENT API
 *
 * Tích hợp kiến trúc từ:
 * 1. vibe-stack/three-roads: Spline Curve Ribbon Mesh với Control Point Handles kéo thả.
 * 2. ZyFou/ProceduralTerrains: Layered Paint Mode Manager (Texture, Height, Foliage Scatter Brush) + Undo/Redo.
 * 3. epun/ghost-panel: Two-way property binding + Scene Hierarchy & Material Inspector.
 * 4. gkjohnson/three-mesh-bvh: Tăng tốc tính toán va chạm raycasting O(log N).
 */
export async function createCampusEditor({
  scene,
  camera,
  renderer,
  controls,
  terrain,
  L,
  P,
  buildingObjects,
  clickable,
  roads,
  report,
  sync,
  views = {},
  viewFn = null,
  registry = null,
  layers = null,
  router = null,
  network = null,
  onWalkwaysRebuilt = null,
  nativeGreenerySources = new Map(),
  cacheBundle = null,
  initialMasterplan = null
}) {
  let editModeActive = false;
  let activeTab = 'buildings'; // 'buildings' | 'props' | 'foliage' | 'roads' | 'terrain' | 'bulldoze'
  let selectedObject = null;
  let groundSnapEnabled = true;

  const buildingFootprints = new Map();
  const deletedBuildings = new Map();
  const customPlacedObjects = [];
  const unavailableCatalogAssets = [];
  const customRoadsList = [];
  const demolishedNativeItems = []; // Persists deleted/bulldozed native Campus trees/bushes/lamps/props across reloads
  const savedNativeObjectTransforms = new Map(); // Persists moved/rotated native grouped props across reloads & walkway lamp rebuilds
  const modifiedHeightIndices = new Set();
  const modifiedColorIndices = new Set();

  // Sân sơn thẳng lên địa hình / thềm đá: kiểu sơn thuộc về thiết kế gốc, không nằm trong bản lưu của editor
  function courtPaintMeta(c) {
    const meta = {};
    if (c.kind) meta.kind = c.kind;
    if (c.useGroundTriangles) meta.useGroundTriangles = true;
    return meta;
  }
  // Mã bố cục gốc (physical-topology.json): bản lưu Studio ghi lại để biết nó được làm trên bố cục nào
  const LAYOUT_REVISION = L?.layoutRevision || null;
  // Baseline snapshot of native Orange Courts & Yellow Walkways (before any localStorage edits)
  const initialNativeCourts = (terrain && terrain.courts) ? terrain.courts.map(c => ({
    id: c.id,
    x: c.x,
    z: c.z,
    w: c.w,
    d: c.d,
    r: c.r ?? 1.5,
    rotY: c.rotY || 0,
    hidden: false,
    ...courtPaintMeta(c)
  })) : [];
  const initialNativeWalks = (roads && roads.paths) ? roads.paths.filter(p => p.class === 1).map(p => ({
    id: p.id,
    width: p.width || 2.0,
    points: (p.points || []).map(pt => [pt[0], pt[1]]),
    hidden: false
  })) : [];

  // Accelerate terrain geometry with BVH if possible
  const tMesh = terrain.terrain;
  const tGeo = tMesh.geometry;
  // The ground lattice as the terrain built it; saved brush work is keyed by vertex index on it.
  const GRID = terrain.grid || {x0: -190, z0: -170, nx: 506, nz: 453, stepX: 380 / 506, stepZ: 340 / 453, legacy: [506, 453]};
  const nx = GRID.nx;
  const nz = GRID.nz;
  // States saved before the ground grew used a narrower lattice from the same corner: same (i, j), new row length.
  // The land has been re-laid since (GRID.land counts the times), so of a state saved on an earlier land only the brush
  // work on the ground that stayed (GRID.kept) still fits; the rest would put the old land's heights and colours on the new land.
  // A state with no land revision of its own was saved on land 1 when it has a grid, on land 0 when it has none.
  const landOf = state => state.land ?? (state.grid ? 1 : 0);
  const landKept = (x, z, savedLand, channel) => GRID.land == null || savedLand === GRID.land || !!GRID.kept?.(savedLand, x, z, channel);
  const gridIndex = (i, savedGrid, savedLand = savedGrid ? 1 : 0, channel) => {
    const [onx, onz] = savedGrid || GRID.legacy;
    const col = i % (onx + 1), row = Math.floor(i / (onx + 1)), x = GRID.x0 + col * GRID.stepX, z = GRID.z0 + row * GRID.stepZ;
    if (!landKept(x, z, savedLand, channel)) return -1;
    return col <= nx && row <= nz && row <= onz ? row * (nx + 1) + col : -1;
  };
  const baseCount = terrain.baseCount || ((nx + 1) * (nz + 1));
  const basePosArray = terrain.basePosArray;
  const originalHeights = terrain.origHeights || new Float32Array(baseCount);
  const baseColorArray = terrain.baseColorArray;

  // Ultra-fast O(1) Analytical Heightfield Ground Raycast (~0.02ms vs ~150-1050ms brute-force 704k-tri mesh raycast!)
  const _groundPt = new T.Vector3();
  const _groundPlane = new T.Plane(new T.Vector3(0, 1, 0), 0);
  function intersectGround(raycasterInstance) {
    const ray = raycasterInstance.ray;
    const pt = _groundPt;
    const xMin = GRID.x0, xMax = GRID.x0 + nx * GRID.stepX;
    const zMin = GRID.z0, zMax = GRID.z0 + nz * GRID.stepZ;
    // Start marching right near the top of terrain height (y <= 85m) instead of wasting steps in empty sky
    let tStart = 0.5;
    if (ray.origin.y > 85 && ray.direction.y < -1e-4) {
      tStart = Math.max(0.5, (85 - ray.origin.y) / ray.direction.y);
    }
    let prevT = tStart;
    for (let t = tStart; t <= 1600; t += 2.0) {
      ray.at(t, pt);
      if (pt.x >= xMin && pt.x <= xMax && pt.z >= zMin && pt.z <= zMax) {
        const groundY = terrain.height(pt.x, pt.z);
        if (pt.y <= groundY) {
          let lo = prevT, hi = t;
          for (let k = 0; k < 8; k++) {
            const mid = (lo + hi) * 0.5;
            ray.at(mid, pt);
            if (pt.y <= terrain.height(pt.x, pt.z)) hi = mid;
            else lo = mid;
          }
          ray.at((lo + hi) * 0.5, pt);
          pt.y = terrain.height(pt.x, pt.z);
          return pt.clone();
        }
      }
      prevT = t;
    }
    if (ray.intersectPlane(_groundPlane, pt)) {
      pt.y = terrain.height(pt.x, pt.z);
      return pt.clone();
    }
    return null;
  }

  // =========================================================================
  // 1. UNDO / REDO & LOCAL-FIRST PERSISTENCE STATE
  // =========================================================================
  const undoStack = [];
  const redoStack = [];

  function pushUndo(action) {
    undoStack.push(action);
    if (undoStack.length > 50) undoStack.shift();
    redoStack.length = 0;
    showToast('Đã ghi nhận thao tác', '#047857');
  }

  // Sau Undo/Redo, đưa gizmo về đúng vị trí dữ liệu của sân/điểm đường đang chọn; nếu không, syncUI() sẽ ghi vị trí cũ của gizmo đè lên dữ liệu vừa khôi phục.
  function syncNativeProxyToTarget() {
    if (selectedObject !== nativeProxyObj) return;
    if (selectedNativeCourt) {
      nativeProxyObj.position.x = selectedNativeCourt.x;
      nativeProxyObj.position.z = selectedNativeCourt.z;
      nativeProxyObj.rotation.y = selectedNativeCourt.rotY || 0;
    } else if (selectedNativeWalk) {
      const pt = selectedNativeWalk.path.points[selectedNativeWalk.pointIndex];
      if (pt) nativeProxyObj.position.set(pt[0], nativeWalkProxyHeight(selectedNativeWalk.path, pt), pt[1]);
    }
  }

  function executeUndo() {
    if (undoStack.length === 0) {
      showToast('Không còn thao tác để Undo', '#64748b');
      return { ok: false, msg: 'Undo stack empty' };
    }
    const action = undoStack.pop();
    if (action.undo) {
      action.undo();
      redoStack.push(action);
      showToast('↩️ Đã Undo', '#0284c7');
      syncNativeProxyToTarget();
      syncRoadMarkings();
      syncUI();
      return { ok: true, action: action.type };
    }
    return { ok: false };
  }

  function executeRedo() {
    if (redoStack.length === 0) {
      showToast('Không còn thao tác để Redo', '#64748b');
      return { ok: false, msg: 'Redo stack empty' };
    }
    const action = redoStack.pop();
    if (action.redo) {
      action.redo();
      undoStack.push(action);
      showToast('↪️ Đã Redo', '#0284c7');
      syncNativeProxyToTarget();
      syncRoadMarkings();
      syncUI();
      return { ok: true, action: action.type };
    }
    return { ok: false };
  }

  function showToast(msg, color = '#047857') {
    const toast = document.querySelector('#save-status-toast');
    if (toast) {
      toast.textContent = msg;
      toast.style.color = color;
      clearTimeout(toast._timer);
      toast._timer = setTimeout(() => {
        toast.textContent = 'Tự động lưu vào trình duyệt (Reload không mất)';
        toast.style.color = '#047857';
      }, 2500);
    }
  }

  // =========================================================================
  // 2. TRANSFORM CONTROLS & SPATIAL COLLISION ENGINE (Turf.js)
  // =========================================================================
  const transformControls = new TransformControls(camera, renderer.domElement);
  transformControls.size = 0.85;
  transformControls.setMode('translate');
  transformControls.showY = false;
  transformControls.setTranslationSnap(1.0);

  const helper = transformControls.getHelper();
  helper.visible = false;
  scene.add(helper);

  let objectDragStartSnapshot = null;
  let placementStatusTimer;
  const placementStatus = document.querySelector('#building-placement-status');

  function showPlacementStatus(message, clearAfter = 0) {
    if (!placementStatus) return;
    clearTimeout(placementStatusTimer);
    placementStatus.textContent = message;
    placementStatus.hidden = !message;
    if (clearAfter) placementStatusTimer = setTimeout(() => showPlacementStatus(''), clearAfter);
  }

  transformControls.addEventListener('dragging-changed', event => {
    controls.enabled = !event.value;
    if (event.value) {
      showPlacementStatus('');
      // Drag started: snapshot if editing native court or walk, OR building/prop/foliage
      if (selectedObject === nativeProxyObj) {
        if (selectedNativeCourt) {
          nativeDragStartSnapshot = {
            kind: 'court',
            court: selectedNativeCourt,
            x: selectedNativeCourt.x,
            z: selectedNativeCourt.z,
            rotY: selectedNativeCourt.rotY || 0
          };
        } else if (selectedNativeWalk) {
          const pt = selectedNativeWalk.path.points[selectedNativeWalk.pointIndex];
          const connectedNodes = findConnectedRoadNodes(selectedNativeWalk.path, selectedNativeWalk.pointIndex, 0.45);
          nativeDragStartSnapshot = {
            kind: 'walk',
            path: selectedNativeWalk.path,
            pointIndex: selectedNativeWalk.pointIndex,
            origPt: [...pt],
            connectedNodes
          };
        }
      } else if (selectedObject) {
        const grp = selectedObject.group || selectedObject;
        if (grp && grp.position) {
          grp.updateMatrixWorld(true);
          const worldStart = new T.Vector3();
          grp.getWorldPosition(worldStart);
          const isBld = buildingFootprints.get(selectedObject.id) === selectedObject;
          // Compute true local pivot-to-bottom height so dragging ALWAYS seats the object's base cleanly on terrain.height (never floating, never sinking!)
          let pivotToBottom = 0;
          if (!isBld) {
            const box = new T.Box3().setFromObject(grp);
            if (Number.isFinite(box.min.y)) {
              const delta = worldStart.y - box.min.y;
              if (delta > 0.02 && delta < 3.0) pivotToBottom = delta;
            }
          }
          objectDragStartSnapshot = {
            grp,
            pos: grp.position.clone(),
            rotY: grp.rotation.y,
            scale: grp.scale.clone(),
            groundOffsetY: pivotToBottom,
            building: transformControls.mode === 'translate' && isBld
              ? selectedObject : null
          };
        }
      }
    } else {
      // Drag finished: rebuild terrain surfaces & record undo!
      if (selectedObject === nativeProxyObj && nativeDragStartSnapshot) {
        const snap = nativeDragStartSnapshot;
        nativeDragStartSnapshot = null;
        if (snap.kind === 'court') {
          const newX = snap.court.x, newZ = snap.court.z, newRot = snap.court.rotY || 0;
          pushUndo({
            type: 'move_native_court',
            court: snap.court,
            undo: () => {
              snap.court.x = snap.x;
              snap.court.z = snap.z;
              snap.court.rotY = snap.rotY;
              rebuildTerrainSurfaces();
              saveStudioState();
            },
            redo: () => {
              snap.court.x = newX;
              snap.court.z = newZ;
              snap.court.rotY = newRot;
              rebuildTerrainSurfaces();
              saveStudioState();
            }
          });
        } else if (snap.kind === 'walk') {
          const nodes = [snap, ...snap.connectedNodes].filter(node => node.path.points[node.pointIndex]).map(node => ({
            ...node, newPt: [...node.path.points[node.pointIndex]]
          }));
          if (nodes.some(({origPt, newPt}) => origPt[0] !== newPt[0] || origPt[1] !== newPt[1])) {
            const extraPaths = snap.connectedNodes.map(n => n.path);
            const restoreMove = key => {
              for (const node of nodes) node.path.points[node.pointIndex] = [...node[key]];
              finishNativeWalkEdit(snap.path, snap.connectedNodes.length > 0, extraPaths);
            };
            pushUndo({
              type: 'move_native_walk_pt',
              paths: nodes.map(node => node.path),
              undo: () => restoreMove('origPt'),
              redo: () => restoreMove('newPt')
            });
            finishNativeWalkEdit(snap.path, snap.connectedNodes.length > 0, extraPaths);
          }
          return;
        }
        rebuildTerrainSurfaces();
        syncNativeSurfaceUI();
        saveStudioState();
      } else if (objectDragStartSnapshot) {
        const snap = objectDragStartSnapshot;
        objectDragStartSnapshot = null;
        showPlacementStatus('');
        if (snap.building && (snap.grp.position.x !== snap.pos.x || snap.grp.position.z !== snap.pos.z)) {
          const collision = evaluateCollision(snap.building);
          if (collision.state === 'ROAD_COLLISION') {
            snap.grp.position.copy(snap.pos);
            onTransformChange({preserveHeight: true});
            showPlacementStatus(`${collision.msg} Đã hủy di chuyển.`, 2500);
            return;
          }
        }
        const newPos = snap.grp.position.clone();
        const newRot = snap.grp.rotation.y;
        const newScale = snap.grp.scale.clone();
        if (
          newPos.distanceToSquared(snap.pos) > 0.0001 ||
          Math.abs(newRot - snap.rotY) > 0.0001 ||
          newScale.distanceToSquared(snap.scale) > 0.0001
        ) {
          pushUndo({
            type: 'transform_object',
            undo: () => {
              snap.grp.position.copy(snap.pos);
              snap.grp.rotation.y = snap.rotY;
              snap.grp.scale.copy(snap.scale);
              onTransformChange();
              if (typeof notifySceneVisualsChanged === 'function') notifySceneVisualsChanged();
              saveStudioState(true);
            },
            redo: () => {
              snap.grp.position.copy(newPos);
              snap.grp.rotation.y = newRot;
              snap.grp.scale.copy(newScale);
              onTransformChange();
              if (typeof notifySceneVisualsChanged === 'function') notifySceneVisualsChanged();
              saveStudioState(true);
            }
          });
          onTransformChange();
          if (typeof notifySceneVisualsChanged === 'function') notifySceneVisualsChanged();
          saveStudioState(true);
        }
      }
    }
  });

  const roadBuffers = [];
  let roadBuffersBuilt = false;
  const getTurf = () => window.turf;
  function ensureRoadBuffers() {
    if (roadBuffersBuilt) return roadBuffers;
    const turf = getTurf();
    if (!turf) return roadBuffers;
    roadBuffersBuilt = true;
    try {
      const avenueLine = turf.lineString([[0, 17.5], [0, 36.0]]);
      const avenueBuffer = turf.buffer(avenueLine, 5.5, { units: 'meters' });
      roadBuffers.push({ id: 'road_avenue', name: 'Đại lộ U-turn (Avenue)', feature: avenueBuffer });

      const circlePts = [];
      const r = 8.5;
      for (let i = 0; i < 32; i++) {
        const a = (i / 32) * Math.PI * 2;
        circlePts.push([Number((Math.cos(a) * r).toFixed(3)), Number((17.5 + Math.sin(a) * r).toFixed(3))]);
      }
      circlePts.push([circlePts[0][0], circlePts[0][1]]);
      roadBuffers.push({ id: 'road_roundabout', name: 'Vòng xuyến đón khách HQ', feature: turf.polygon([circlePts]) });

      if (roads && roads.paths) {
        for (const p of roads.paths) {
          if (p.class >= 2 && p.curve) {
            const pts = Array.from({ length: 41 }, (_, i) => {
              const q = p.curve.getPointAt(i / 40);
              return [q.x, q.z];
            });
            const buf = turf.buffer(turf.lineString(pts), (p.width / 2) + 1.5, { units: 'meters' });
            roadBuffers.push({ id: `road_${p.id || 'internal'}`, name: `Đường xe ${p.id || 'nội bộ'}`, feature: buf });
          }
        }
      }
    } catch (e) {
      console.warn('[Editor] Turf road buffers error:', e);
    }
    return roadBuffers;
  }

  // Register buildings
  for (const b of L.buildings) {
    const group = buildingObjects.get(b.id);
    if (!group) continue;
    const gradeDims = L.grades[b.grade] || [10, 8, 10];
    const geo = group.userData.footprint?.geometry;
    geo?.computeBoundingBox();
    const bounds = geo?.boundingBox;
    buildingFootprints.set(b.id, {
      id: b.id,
      name: b.name,
      group,
      w: gradeDims[0],
      d: gradeDims[2],
      grade: b.grade,
      binding: b,
      lot: group.userData.lot || null,
      roadFootprint: group.userData.lot || {
        x: 0, z: 0, w: bounds ? bounds.max.x - bounds.min.x : gradeDims[0],
        d: bounds ? bounds.max.y - bounds.min.y : gradeDims[2]
      },
      footprintScale: group.scale.clone()
    });
  }

  if (L.schedule) {
    const sg = buildingObjects.get(L.schedule.id);
    if (sg) {
      buildingFootprints.set(L.schedule.id, {
        id: L.schedule.id,
        name: 'Kiosk Lịch làm việc',
        group: sg,
        w: 4.4,
        d: 1.5,
        grade: 'kiosk',
        binding: L.schedule,
        footprintScale: sg.scale.clone()
      });
    }
  }

  const curveRoadCorridors = new WeakMap();
  const districtStreetCorridors = new WeakMap();
  const customRoadCorridors = new WeakMap();
  const districtRoadPlan = districtPlan(L);

  function corridorForCurve(curve, halfWidth) {
    const turf = getTurf();
    let cached = curveRoadCorridors.get(curve);
    if (!cached || cached.halfWidth !== halfWidth) {
      cached = {halfWidth, feature: roadCorridor(turf, sampleCirculationCurve(curve), halfWidth)};
      curveRoadCorridors.set(curve, cached);
    }
    return cached.feature;
  }

  function* buildingRoadCorridors() {
    const turf = getTurf();
    if (!turf) return;
    for (const p of roads?.paths || []) {
      if (p.hidden || p.isCustomRoad || p.class < 2 || !p.curve) continue;
      const halfWidth = p.id === 'road:campus-ring' ? RING_SURFACE_HALF_WIDTH : p.width / 2;
      yield {name: p.id, feature: corridorForCurve(p.curve, halfWidth + 1.5)};
    }
    for (const p of roads?.extraRoadDefs || []) {
      if (p.hidden || !p.curve) continue;
      yield {name: p.id, feature: corridorForCurve(p.curve, p.halfW)};
    }
    for (const spine of roads?.districtStreetSpines || []) {
      if (!districtStreetCorridors.has(spine)) {
        districtStreetCorridors.set(spine, roadCorridor(turf, spine.points, spine.halfW));
      }
      yield {name: spine.id, feature: districtStreetCorridors.get(spine)};
    }
    for (const r of districtRoadPlan?.roundabouts || []) {
      yield {name: r.id, feature: roadCorridor(turf, [r.center], r.radius)};
    }
    for (const r of customRoadsList) {
      if ((r.type !== 'road_asphalt' && r.type !== 'road_car') || !r.mesh?.parent || r.mesh.visible === false) continue;
      const signature = JSON.stringify([r.width, r.points]);
      let cached = customRoadCorridors.get(r);
      if (!cached || cached.signature !== signature) {
        // Match the centerline used by the Studio asphalt surface.
        const points = [];
        for (const [x, z] of r.points || []) {
          const prev = points.at(-1);
          if (!prev || Math.hypot(x - prev.x, z - prev.z) >= 0.25) points.push(new T.Vector3(x, 0, z));
        }
        const feature = points.length >= 2 ? corridorForCurve(
          new T.CatmullRomCurve3(points, false, 'centripetal'), Math.max(2, (r.width || 6) / 2) + 0.95
        ) : null;
        cached = {signature, feature};
        customRoadCorridors.set(r, cached);
      }
      yield {name: r.name, feature: cached.feature};
    }
    for (const tile of gridRoadsMap.values()) {
      if (tile.type !== 'road_asphalt' && tile.type !== 'road_car') continue;
      const size = tile.step + 0.03;
      yield {
        name: 'Đường nhựa',
        feature: placementRectangle(turf, tile.gx * tile.step, tile.gz * tile.step, size, size)
      };
    }
  }

  function calcFootprintPolygon(x, z, w, d, rotY = 0) {
    const turf = getTurf();
    const hw = w / 2, hd = d / 2;
    const cos = Math.cos(rotY), sin = Math.sin(rotY);
    const pts = [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]];
    const ring = pts.map(([dx, dz]) => [
      Number((x + dx * cos - dz * sin).toFixed(3)),
      Number((z + dx * sin + dz * cos).toFixed(3))
    ]);
    ring.push([ring[0][0], ring[0][1]]);
    return turf.polygon([ring]);
  }

  // Tòa có lô nới rộng (cánh chữ L) vượt ra ngoài ô hạng: đa giác lô thật theo vị trí và góc xoay hiện tại của tòa
  function lotPolygon(data) {
    const turf = getTurf();
    const lot = data.lot, grp = data.group;
    if (!lot || !grp) return null;
    const cos = Math.cos(grp.rotation.y), sin = Math.sin(grp.rotation.y);
    const ring = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sz]) => {
      const lx = lot.x + sx * lot.w / 2, lz = lot.z + sz * lot.d / 2;
      return [Number((grp.position.x + lx * cos + lz * sin).toFixed(3)), Number((grp.position.z - lx * sin + lz * cos).toFixed(3))];
    });
    ring.push([ring[0][0], ring[0][1]]);
    return turf.polygon([ring]);
  }

  function evaluateCollision(bldOrTarget) {
    const turf = getTurf();
    if (!turf) return { state: 'UNKNOWN', msg: 'Turf.js chưa sẵn sàng', safe: true };
    const grp = bldOrTarget.group || bldOrTarget;
    const x = grp.position.x;
    const z = grp.position.z;
    const rotY = grp.rotation.y;
    const w = bldOrTarget.w || 2.0;
    const d = bldOrTarget.d || 2.0;
    const lot = lotPolygon(bldOrTarget);
    const currentPolys = [calcFootprintPolygon(x, z, w, d, rotY), lot].filter(Boolean);
    const isBuilding = buildingFootprints.get(bldOrTarget.id) === bldOrTarget;
    let roadPolys = currentPolys;
    if (isBuilding) {
      const fp = bldOrTarget.roadFootprint || {x: 0, z: 0, w, d};
      const sx = grp.scale.x / bldOrTarget.footprintScale.x;
      const sz = grp.scale.z / bldOrTarget.footprintScale.z;
      const c = Math.cos(rotY), s = Math.sin(rotY);
      roadPolys = [placementRectangle(turf,
        x + fp.x * sx * c + fp.z * sz * s,
        z - fp.x * sx * s + fp.z * sz * c,
        fp.w * Math.abs(sx), fp.d * Math.abs(sz), rotY
      )];
    }

    for (const rBuf of isBuilding ? buildingRoadCorridors() : ensureRoadBuffers()) {
      try {
        if (rBuf.feature && roadPolys.some(poly => turf.booleanIntersects(poly, rBuf.feature))) {
          return {
            state: 'ROAD_COLLISION',
            safe: false,
            msg: `⚠️ VA CHẠM: Đè hành lang ${rBuf.name}!`,
            target: rBuf.name
          };
        }
      } catch (e) {}
    }

    for (const [otherId, otherData] of buildingFootprints) {
      if (bldOrTarget.id && otherId === bldOrTarget.id) continue;
      const otherPolys = [calcFootprintPolygon(
        otherData.group.position.x,
        otherData.group.position.z,
        otherData.w,
        otherData.d,
        otherData.group.rotation.y
      ), lotPolygon(otherData)].filter(Boolean);
      try {
        if (currentPolys.some(poly => otherPolys.some(other => turf.booleanIntersects(poly, other)))) {
          return {
            state: 'BUILDING_COLLISION',
            safe: false,
            msg: `⚠️ VA CHẠM: Đè công trình ${otherData.name}!`,
            target: otherData.name
          };
        }
      } catch (e) {}
    }

    return { state: 'SAFE', safe: true, msg: '✅ Tọa độ an toàn · Không va chạm' };
  }

  function evaluateAllCollisions() {
    if (!getTurf()) return { ok: true, safe: true, totalChecked: 0, violations: [] };
    const violations = [];
    let totalChecked = 0;

    for (const [id, fp] of buildingFootprints) {
      totalChecked++;
      const res = evaluateCollision(fp);
      if (!res.safe) {
        violations.push({
          source: id,
          sourceName: fp.name,
          target: res.target,
          type: res.state,
          message: res.msg
        });
      }
    }

    for (const obj of customPlacedObjects) {
      totalChecked++;
      const res = evaluateCollision(obj);
      if (!res.safe) {
        violations.push({
          source: obj.name,
          sourceName: obj.userData?.assetType || 'Custom Prop',
          target: res.target,
          type: res.state,
          message: res.msg
        });
      }
    }

    return {
      ok: true,
      safe: violations.length === 0,
      totalChecked,
      violations
    };
  }

  const districtRoadProxyCache = new Map();
  function getEditableDistrictRoads({syncPoints = false} = {}) {
    const freshList = window.__ANPHIM_DISTRICTS__?.getDistrictRoads?.() || [];
    const out = [];
    for (const fresh of freshList) {
      let cached = districtRoadProxyCache.get(fresh.id);
      if (!cached) {
        cached = fresh;
        districtRoadProxyCache.set(fresh.id, cached);
      } else {
        cached.label = fresh.label;
        cached.slot = fresh.slot;
        const isDraggingThis = nativeDragStartSnapshot?.kind === 'walk' && (
          nativeDragStartSnapshot.path === cached ||
          nativeDragStartSnapshot.connectedNodes?.some(n => n.path === cached)
        );
        if (syncPoints && !isDraggingThis && !_districtRoadRebuildTimer) {
          cached.points = fresh.points;
        }
      }
      out.push(cached);
    }
    return out;
  }

  function getAllEditableAsphaltRoads({syncPoints = false} = {}) {
    const accessRoads = window.__ANPHIM_DISTRICTS__?.getAccessRoads?.() || [];
    for (const r of accessRoads) r.__isAccessRoad = true;
    const districtRoads = getEditableDistrictRoads({syncPoints});
    return [...accessRoads, ...districtRoads];
  }

  function findConnectedRoadNodes(targetPath, pointIndex, radius = 0.45) {
    const pt = targetPath?.points?.[pointIndex];
    if (!pt) return [];
    const connected = [];
    const isAsphalt = !!(targetPath.__isAccessRoad || targetPath.__isDistrictRoad);
    if (isAsphalt) {
      for (const p of getAllEditableAsphaltRoads()) {
        if (!p.points) continue;
        p.points.forEach((pcoord, idx) => {
          if (p === targetPath && idx === pointIndex) return;
          if (isAccessRoadBridgeNode(p, idx)) return;
          if (Math.hypot(pcoord[0] - pt[0], pcoord[1] - pt[1]) <= radius) {
            connected.push({ path: p, pointIndex: idx, origPt: [...pcoord] });
          }
        });
      }
    } else if (roads && roads.paths) {
      for (const p of roads.paths) {
        if (p.hidden || p.class !== 1 || !p.points) continue;
        p.points.forEach((pcoord, idx) => {
          if (p === targetPath && idx === pointIndex) return;
          if (Math.hypot(pcoord[0] - pt[0], pcoord[1] - pt[1]) < 0.25) {
            connected.push({ path: p, pointIndex: idx, origPt: [...pcoord] });
          }
        });
      }
    }
    return connected;
  }

  function findRoadSnapTarget(draggingPath, nx, nz, excludePaths, snapRadius = 3.5) {
    if (!draggingPath.__isAccessRoad && !draggingPath.__isDistrictRoad) return null;
    let best = null;
    let bestDist = snapRadius;
    for (const p of getAllEditableAsphaltRoads()) {
      if (p === draggingPath || excludePaths.has(p) || !p.points) continue;
      for (let idx = 0; idx < p.points.length; idx++) {
        const pcoord = p.points[idx];
        const d = Math.hypot(pcoord[0] - nx, pcoord[1] - nz);
        if (d < bestDist) {
          bestDist = d;
          best = { path: p, pointIndex: idx, x: pcoord[0], z: pcoord[1], y: pcoord[2], label: p.label || p.id };
        }
      }
    }
    return best;
  }

  let _accessRoadRebuildTimer = null;
  function scheduleAccessRoadRebuild() {
    if (_accessRoadRebuildTimer) return;
    _accessRoadRebuildTimer = setTimeout(() => {
      _accessRoadRebuildTimer = null;
      window.__ANPHIM_DISTRICTS__?.rebuildAccessRoads?.();
    }, 90);
  }

  let _districtRoadRebuildTimer = null;
  const _districtRoadPending = new Set();
  function scheduleDistrictRoadRebuild(path) {
    _districtRoadPending.add(path);
    if (_districtRoadRebuildTimer) return;
    _districtRoadRebuildTimer = setTimeout(() => {
      _districtRoadRebuildTimer = null;
      const list = [..._districtRoadPending];
      _districtRoadPending.clear();
      for (const p of list) window.__ANPHIM_DISTRICTS__?.updateDistrictRoad?.(p.id, p.points);
    }, 130);
  }

  function finishNativeWalkEdit(path, rebuildWalks = false, extraPaths = []) {
    const allPaths = [path, ...extraPaths];
    let touchedDistrict = false;
    let touchedAccess = false;
    let touchedWalk = false;
    const seen = new Set();
    for (const p of allPaths) {
      if (!p || seen.has(p)) continue;
      seen.add(p);
      if (p.__isDistrictRoad) {
        touchedDistrict = true;
        window.__ANPHIM_DISTRICTS__?.updateDistrictRoad?.(p.id, p.points);
      } else if (p.__isAccessRoad) {
        touchedAccess = true;
      } else {
        touchedWalk = true;
      }
    }
    if (touchedDistrict) {
      clearTimeout(_districtRoadRebuildTimer);
      _districtRoadRebuildTimer = null;
      _districtRoadPending.clear();
      window.__ANPHIM_DISTRICTS__?.saveDistrictRoads?.();
    }
    if (touchedAccess) {
      clearTimeout(_accessRoadRebuildTimer);
      _accessRoadRebuildTimer = null;
      window.__ANPHIM_DISTRICTS__?.rebuildAccessRoads?.();
      window.__ANPHIM_DISTRICTS__?.saveAccessRoads?.();
    }
    if (touchedWalk || (rebuildWalks && !touchedAccess && !touchedDistrict)) rebuildTerrainSurfaces();
    else rebuildNativeSurfaceHandles();
    syncNativeSurfaceUI();
    saveStudioState();
  }

  function nativeWalkProxyHeight(path, pt) {
    const isRoad = !!(path.__isAccessRoad || path.__isDistrictRoad);
    const baseY = isRoad ? pt[2] : null;
    return (baseY ?? terrain.height(pt[0], pt[1])) + (isRoad ? 0.65 : 0.25);
  }

  function onTransformChange({preserveHeight = false} = {}) {
    if (!selectedObject) return;
    if (selectedObject === nativeProxyObj) {
      const nx = Number(nativeProxyObj.position.x.toFixed(2));
      const nz = Number(nativeProxyObj.position.z.toFixed(2));
      nativeProxyObj.position.y = terrain.height(nx, nz) + 0.22;
      if (selectedNativeCourt) {
        selectedNativeCourt.x = nx;
        selectedNativeCourt.z = nz;
        selectedNativeCourt.rotY = Number(nativeProxyObj.rotation.y.toFixed(3));
      } else if (selectedNativeWalk) {
        const {path, pointIndex} = selectedNativeWalk;
        if (isAccessRoadBridgeNode(path, pointIndex)) {
          syncNativeProxyToTarget();
          return;
        }
        let targetX = nx, targetZ = nz, snappedY = null;
        const excludePaths = new Set((nativeDragStartSnapshot?.connectedNodes || []).map(n => n.path));
        const snapTarget = findRoadSnapTarget(path, targetX, targetZ, excludePaths, 3.5);
        if (snapTarget) {
          targetX = snapTarget.x;
          targetZ = snapTarget.z;
          if (Number.isFinite(snapTarget.y)) snappedY = snapTarget.y;
          nativeProxyObj.position.x = targetX;
          nativeProxyObj.position.z = targetZ;
          selectedNativeWalk._snappedLabel = snapTarget.label;
        } else {
          selectedNativeWalk._snappedLabel = null;
        }
        const prevPt = path.points[pointIndex];
        if (prevPt && (targetX !== prevPt[0] || targetZ !== prevPt[1])) {
          const nextTail = snappedY != null && prevPt.length >= 3 ? [snappedY] : prevPt.slice(2);
          path.points[pointIndex] = [targetX, targetZ, ...nextTail];
          if (path.__isDistrictRoad) scheduleDistrictRoadRebuild(path);
          else if (path.__isAccessRoad) scheduleAccessRoadRebuild();
          for (const node of nativeDragStartSnapshot?.connectedNodes || []) {
            const pt = node.path.points[node.pointIndex];
            if (pt) {
              node.path.points[node.pointIndex] = [targetX, targetZ, ...pt.slice(2)];
              if (node.path.__isDistrictRoad) scheduleDistrictRoadRebuild(node.path);
              else if (node.path.__isAccessRoad) scheduleAccessRoadRebuild();
            }
          }
        }
        if (prevPt) nativeProxyObj.position.y = nativeWalkProxyHeight(path, path.points[pointIndex]);
      }
      rebuildNativeSurfaceHandles();
      syncNativeSurfaceUI();
      return;
    }
    const grp = selectedObject.group || selectedObject;

    // ALWAYS hug terrain surface while dragging any object horizontally (converted cleanly World -> Parent Local; NEVER mutates on pure click/select!)
    if (!preserveHeight && transformControls.dragging && transformControls.mode === 'translate') {
      grp.updateMatrixWorld(true);
      const wp = new T.Vector3();
      grp.getWorldPosition(wp);
      const yOffset = (objectDragStartSnapshot?.grp === grp && Number.isFinite(objectDragStartSnapshot.groundOffsetY))
        ? objectDragStartSnapshot.groundOffsetY
        : 0;
      const targetWorldY = terrain.height(wp.x, wp.z) + yOffset;
      if (grp.parent && grp.parent !== scene) {
        grp.parent.updateMatrixWorld(true);
        const targetLocal = new T.Vector3(wp.x, targetWorldY, wp.z);
        grp.parent.worldToLocal(targetLocal);
        grp.position.y = targetLocal.y;
      } else {
        grp.position.y = targetWorldY;
      }
    }
    const x = grp.position.x;
    const z = grp.position.z;
    const y = grp.position.y;
    const rotY = grp.rotation.y;

    if (grp.userData?.footprint) {
      grp.userData.footprint.position.set(x, y + 0.04, z);
      // Khung nằm ngang (rotation.x = -PI/2) nên rotation.z = rotY mới xoay cùng chiều với tòa; -rotY cho khung soi gương, lộ rõ ở lô lệch tâm
      grp.userData.footprint.rotation.z = rotY;
    }

    const coordsEl = document.querySelector('#edit-coords');
    const rotEl = document.querySelector('#edit-rot');
    const rotBadge = document.querySelector('#edit-rot-badge');
    const rotSlider = document.querySelector('#slider-rotate-y');
    const rotInp = document.querySelector('#inp-rotate-y');

    let deg = Math.round((rotY * 180) / Math.PI) % 360;
    if (deg < 0) deg += 360;

    if (coordsEl) coordsEl.textContent = `[${x.toFixed(2)}, ${y.toFixed(2)}, ${z.toFixed(2)}]`;
    if (rotEl) rotEl.textContent = `${deg}°`;
    if (rotBadge) rotBadge.textContent = `${deg}°`;
    if (rotSlider && document.activeElement !== rotSlider) rotSlider.value = deg;
    if (rotInp && document.activeElement !== rotInp) rotInp.value = deg;

    if (selectedObject && selectedObject.id) {
      const itemEl = document.querySelector(`.bld-quick-item[data-id="${selectedObject.id}"] span:last-child`);
      if (itemEl) itemEl.textContent = `[${x.toFixed(1)}, ${z.toFixed(1)}]`;
    }

    const res = evaluateCollision(selectedObject);
    if (objectDragStartSnapshot?.building === selectedObject) {
      showPlacementStatus(res.state === 'ROAD_COLLISION' ? res.msg : '');
    }
    const hud = document.querySelector('#collision-hud');
    if (hud) {
      if (res.safe) {
        hud.style.background = '#dcfce7';
        hud.style.borderColor = '#86efac';
        hud.style.color = '#166534';
        hud.textContent = res.msg;
      } else {
        hud.style.background = '#fee2e2';
        hud.style.borderColor = '#ef4444';
        hud.style.color = '#991b1b';
        hud.textContent = res.msg;
      }
    }

    syncMaterialUI(selectedObject);
  }

  transformControls.addEventListener('objectChange', onTransformChange);

  function isTransformGizmoObject(o) {
    if (!o) return false;
    let cur = o;
    while (cur) {
      if (cur.isTransformControlsRoot || cur.isTransformControlsGizmo || cur.isTransformControlsPlane || cur === helper) {
        return true;
      }
      cur = cur.parent;
    }
    return false;
  }

  
  function syncTransformGizmoAxes(targetMode = null) {
    const mode = targetMode || transformControls.mode || 'translate';
    transformControls.setMode(mode);
    if (mode === 'rotate') {
      transformControls.showX = false;
      transformControls.showZ = false;
      transformControls.showY = true;
    } else if (mode === 'scale') {
      transformControls.showX = true;
      transformControls.showZ = true;
      transformControls.showY = true;
    } else {
      transformControls.showX = true;
      transformControls.showZ = true;
      transformControls.showY = false; // Always hug terrain while dragging horizontally!
    }

    const styleBtn = (id, active) => {
      const b = document.querySelector(id);
      if (!b) return;
      b.style.background = active ? '#047857' : '#05966930';
      b.style.color = active ? '#ffffff' : '#065f46';
    };
    styleBtn('#btn-mode-translate', mode === 'translate');
    styleBtn('#btn-mode-rotate', mode === 'rotate');
    styleBtn('#btn-prop-translate', mode === 'translate');
    styleBtn('#btn-prop-rotate', mode === 'rotate');
    styleBtn('#btn-prop-scale', mode === 'scale');
    styleBtn('#btn-foliage-translate', mode === 'translate');
    styleBtn('#btn-foliage-rotate', mode === 'rotate');
    styleBtn('#btn-foliage-scale', mode === 'scale');
  }

  function rotateSelectedObject(deltaDeg) {
    if (!selectedObject) {
      showToast('⚠️ Vui lòng click chọn một tòa nhà, hộp cam hoặc đồ vật trước khi xoay!', '#f59e0b');
      return;
    }
    if (selectedObject === nativeProxyObj && selectedNativeCourt) {
      const c = selectedNativeCourt;
      const oldRot = c.rotY || 0;
      const newRot = oldRot + (deltaDeg * Math.PI) / 180;
      c.rotY = newRot;
      nativeProxyObj.rotation.y = newRot;
      rebuildTerrainSurfaces();
      syncNativeSurfaceUI();
      saveStudioState();
      pushUndo({
        type: 'rotate_native_court',
        court: c,
        undo: () => { c.rotY = oldRot; nativeProxyObj.rotation.y = oldRot; rebuildTerrainSurfaces(); syncNativeSurfaceUI(); saveStudioState(); },
        redo: () => { c.rotY = newRot; nativeProxyObj.rotation.y = newRot; rebuildTerrainSurfaces(); syncNativeSurfaceUI(); saveStudioState(); }
      });
      showToast(`🔄 Đã xoay Hộp cam ${deltaDeg > 0 ? '+' : ''}${deltaDeg}°`, '#ea580c');
      return;
    }
    const grp = selectedObject.group || selectedObject;
    const oldRot = grp.rotation.y;
    const deltaRad = (deltaDeg * Math.PI) / 180;
    grp.rotation.y += deltaRad;
    grp.rotation.y = grp.rotation.y % (Math.PI * 2);
    if (grp.rotation.y < 0) grp.rotation.y += Math.PI * 2;
    const newRot = grp.rotation.y;

    pushUndo({
      type: 'rotate_object',
      undo: () => { grp.rotation.y = oldRot; onTransformChange(); saveStudioState(); },
      redo: () => { grp.rotation.y = newRot; onTransformChange(); saveStudioState(); }
    });

    onTransformChange();
    saveStudioState();

    let deg = Math.round((grp.rotation.y * 180) / Math.PI) % 360;
    showToast(`🔄 Đã xoay ${deltaDeg > 0 ? '+' : ''}${deltaDeg}° (Góc hiện tại: ${deg}°)`, '#059669');
  }

  function setRotationSelectedObject(targetDeg, { recordUndo = false } = {}) {
    if (!selectedObject) return;
    const grp = selectedObject.group || selectedObject;
    const oldRot = grp.rotation.y;
    let deg = parseFloat(targetDeg) % 360;
    if (isNaN(deg)) deg = 0;
    if (deg < 0) deg += 360;
    if (recordUndo && selectedObject === nativeProxyObj && selectedNativeCourt) {
      const currentDeg = ((selectedNativeCourt.rotY || 0) * 180) / Math.PI;
      const deltaDeg = ((((deg - currentDeg) % 360) + 540) % 360) - 180;
      if (Math.abs(deltaDeg) > 1e-6) rotateSelectedObject(deltaDeg);
      return;
    }
    const newRot = (deg * Math.PI) / 180;
    grp.rotation.y = newRot;
    if (recordUndo && newRot !== oldRot) {
      pushUndo({
        type: 'rotate_object',
        undo: () => { grp.rotation.y = oldRot; onTransformChange(); saveStudioState(); },
        redo: () => { grp.rotation.y = newRot; onTransformChange(); saveStudioState(); }
      });
    }
    onTransformChange();
    saveStudioState();
  }

  function selectBuilding(bldId) {
    setTimeout(updateSelectTargetInfoUI, 10);
    if (!bldId) return null;
    const id = typeof bldId === 'string' ? bldId : (bldId.id || bldId.userData?.buildingId);
    const bld = buildingFootprints.get(id);
    if (!bld) return null;
    selectedObject = bld;
    transformControls.attach(bld.group);
    syncTransformGizmoAxes('translate');
    helper.visible = true;

    const nameEl = document.querySelector('#edit-target-name');
    if (nameEl) nameEl.textContent = `Đang chọn: ${bld.name} (${bld.id})`;

    onTransformChange({ preserveHeight: true });
    updateBuildingsQuickList();
    return bld;
  }

  function selectCustomObject(obj) {
    setTimeout(updateSelectTargetInfoUI, 10);
    if (!obj || isTransformGizmoObject(obj) || obj.name === 'grid-helper' || obj === brushMarker) return null;
    selectedObject = obj;
    transformControls.attach(obj);
    syncTransformGizmoAxes('translate');
    helper.visible = true;

    const isProp = obj.userData?.isProp;
    const propNameEl = document.querySelector('#prop-target-name');
    const foliageNameEl = document.querySelector('#foliage-target-name');
    const genNameEl = document.querySelector('#edit-target-name');
    const title = `Đang chọn: ${obj.userData?.assetType || 'Đối tượng'} (${obj.name})`;

    if (isProp && propNameEl) propNameEl.textContent = title;
    else if (!isProp && foliageNameEl) foliageNameEl.textContent = title;
    if (genNameEl) genNameEl.textContent = title;

    onTransformChange({ preserveHeight: true });
    updatePropsListUI();
    updateFoliageListUI();
    return obj;
  }

  function deselect() {
    setTimeout(updateSelectTargetInfoUI, 10);
    transformControls.detach();
    helper.visible = false;
    selectedObject = null;
    const nameEl = document.querySelector('#edit-target-name');
    if (nameEl) nameEl.textContent = 'Đang chọn: (Click vào nhà/công trình/đạo cụ)';
  }

  // =========================================================================
  // 3. TERRAIN SCULPTING ENGINE (Gauss Falloff: Raise, Lower, Flatten, Smooth)
  // =========================================================================
  let terrainSubMode = 'sculpt'; // 'sculpt' | 'paint'
  let sculptRadius = 6.0;
  let sculptStrength = 0.4;
  let sculptMode = 'raise';
  let flattenTargetY = null;
  // Chỉ khác null trong lúc đang kéo cọ; applySculpt/applyPaint gọi từ API hay Redo không ghi vào đây.
  let activeSculptStroke = null; // k -> prevY
  let activePaintStroke = null;  // k -> [prevR, prevG, prevB]
  let activeSculptSnaps = null;  // object -> prevY của tòa nhà/vật thể bị kéo theo mặt đất

  const brushRingGeo = new T.RingGeometry(sculptRadius - 0.25, sculptRadius + 0.15, 48);
  brushRingGeo.rotateX(-Math.PI / 2);
  const brushRingMat = new T.MeshBasicMaterial({ color: 0x059669, side: T.DoubleSide, transparent: true, opacity: 0.8 });
  const brushMarker = new T.Mesh(brushRingGeo, brushRingMat);
  brushMarker.visible = false;
  scene.add(brushMarker);

  const BRUSH_TOOL_COLORS = {
    raise:   0x22c55e, // Xanh lá: Nâng địa hình
    lower:   0xf97316, // Cam ấm: Hạ địa hình
    flatten: 0x38bdf8, // Xanh lam: San phẳng
    smooth:  0xa78bfa, // Tím: Làm mịn
    grass:   0x4ade80, // Xanh cỏ
    dirt:    0xfb923c, // Đất đỏ
    gravel:  0xfacc15, // Cát vàng
    stone:   0xe2e8f0, // Đá sỏi kem
    foliage: 0x10b981  // Cọ rải cây
  };
  let lastBrushX = 0, lastBrushZ = 0, hasLastBrush = false;

  function resolveTerrainBrushColor(useSculpt, isFoliageBrush = false) {
    if (isFoliageBrush) return BRUSH_TOOL_COLORS.foliage;
    return useSculpt
      ? (BRUSH_TOOL_COLORS[sculptMode] || 0x22c55e)
      : (BRUSH_TOOL_COLORS[paintMaterialType] || 0x4ade80);
  }

  function setTerrainConformingBrush(visible, x = lastBrushX, z = lastBrushZ, radius = sculptRadius, colorHex = 0x22c55e) {
    if (visible) {
      lastBrushX = x; lastBrushZ = z; hasLastBrush = true;
    }
    if (typeof terrain.setBrushHighlight === 'function') {
      terrain.setBrushHighlight(x, z, radius, visible && hasLastBrush, colorHex);
      brushMarker.visible = false; // GPU terrain-hugging projection replaces the flat clipping ring!
    } else {
      brushMarker.visible = visible;
    }
  }

  function updateBrushMarkerGeometry(r) {
    brushMarker.geometry.dispose();
    const g = new T.RingGeometry(Math.max(0.2, r - 0.25), r + 0.15, 48);
    g.rotateX(-Math.PI / 2);
    brushMarker.geometry = g;
  }

  function snapSceneObjectsToNewTerrain(xc = null, zc = null, radius = 999) {
    if (groundSnapEnabled) {
      for (const [id, fp] of buildingFootprints) {
        // Sunken underground stairwell (Kho Dự Trữ): terrain.height(cx, cz) hits the bottom of its own -2.75m pit!
        if (id === 'bld:facility:reserve') continue;
        const p = fp.group.position;
        if (xc === null || Math.hypot(p.x - xc, p.z - zc) <= radius + 12) {
          if (activeSculptSnaps && !activeSculptSnaps.has(fp.group)) activeSculptSnaps.set(fp.group, p.y);
          p.y = terrain.height(p.x, p.z);
          if (fp.group.userData?.footprint) {
            fp.group.userData.footprint.position.y = p.y + 0.04;
          }
        }
      }
      for (const obj of customPlacedObjects) {
        const p = obj.position;
        if (xc === null || Math.hypot(p.x - xc, p.z - zc) <= radius + 6) {
          if (activeSculptSnaps && !activeSculptSnaps.has(obj)) activeSculptSnaps.set(obj, p.y);
          p.y = terrain.height(p.x, p.z);
        }
      }
    }
  }

  function setSnappedHeights(heights) {
    for (const [obj, y] of heights) {
      obj.position.y = y;
      if (obj.userData?.footprint) obj.userData.footprint.position.y = y + 0.04;
    }
    if (selectedObject) onTransformChange();
  }

  function applySculpt(hitPoint, mode = sculptMode, radius = sculptRadius, strength = sculptStrength, targetY = null) {
    if (!basePosArray) return { affectedVertices: 0, previousHeights: [] };
    const xc = hitPoint.x;
    const zc = hitPoint.z;
    const yc = hitPoint.y;

    if (mode === 'flatten' && targetY === null && flattenTargetY === null) flattenTargetY = yc;
    const effectiveTargetY = targetY !== null ? targetY : flattenTargetY;

    const minI = Math.max(0, Math.floor((xc - radius - GRID.x0) / GRID.stepX));
    const maxI = Math.min(nx, Math.ceil((xc + radius - GRID.x0) / GRID.stepX));
    const minJ = Math.max(0, Math.floor((zc - radius - GRID.z0) / GRID.stepZ));
    const maxJ = Math.min(nz, Math.ceil((zc + radius - GRID.z0) / GRID.stepZ));

    let modifiedCount = 0;
    const previousHeights = [];

    for (let j = minJ; j <= maxJ; j++) {
      for (let i = minI; i <= maxI; i++) {
        const vx = GRID.x0 + i * GRID.stepX;
        const vz = GRID.z0 + j * GRID.stepZ;
        const dist = Math.hypot(vx - xc, vz - zc);
        if (dist <= radius) {
          const k = j * (nx + 1) + i;
          const currentY = basePosArray[k * 3 + 1];
          previousHeights.push([k, currentY]);
          if (activeSculptStroke && !activeSculptStroke.has(k)) activeSculptStroke.set(k, currentY);

          const ratio = dist / radius;
          const falloff = Math.pow(1 - ratio * ratio, 2);

          let newY = currentY;
          if (mode === 'raise') newY += strength * falloff * 0.22;
          else if (mode === 'lower') newY -= strength * falloff * 0.22;
          else if (mode === 'flatten') {
            const target = effectiveTargetY !== null ? effectiveTargetY : yc;
            newY = currentY + (target - currentY) * falloff * Math.min(1.0, strength * 0.45);
          } else if (mode === 'smooth') {
            let neighborSum = 0, neighborCount = 0;
            for (const [di, dj] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
              const ni = i + di, nj = j + dj;
              if (ni >= 0 && ni <= nx && nj >= 0 && nj <= nz) {
                neighborSum += basePosArray[(nj * (nx + 1) + ni) * 3 + 1];
                neighborCount++;
              }
            }
            if (neighborCount > 0) {
              const avgY = neighborSum / neighborCount;
              newY = currentY + (avgY - currentY) * falloff * strength * 0.4;
            }
          }
          basePosArray[k * 3 + 1] = newY;
          modifiedHeightIndices.add(k);
          modifiedCount++;
        }
      }
    }

    if (modifiedCount > 0) {
      if (terrain.syncLiveBuffers) terrain.syncLiveBuffers(true, false, {x: xc, z: zc, radius});
      snapSceneObjectsToNewTerrain(xc, zc, radius);
      if (selectedObject) onTransformChange();
    }

    return { affectedVertices: modifiedCount, previousHeights };
  }

  function resetTerrainHeights() {
    if (!basePosArray) return;
    for (let i = 0; i < baseCount; i++) {
      basePosArray[i * 3 + 1] = originalHeights[i];
    }
    modifiedHeightIndices.clear();
    if (terrain.syncLiveBuffers) terrain.syncLiveBuffers(true, false);
    snapSceneObjectsToNewTerrain();
    rebuildTerrainGrid();
    if (selectedObject) onTransformChange();
    saveStudioState();
    showToast('🔄 Đã khôi phục địa hình nguyên bản!', '#64748b');
  }

  // =========================================================================
  // 4. PAINT GROUND TEXTURE ENGINE (Grass, Dirt, Gravel, Stone)
  // =========================================================================
  let paintMaterialType = 'dirt'; // 'grass' | 'dirt' | 'gravel' | 'stone'
  let paintRadius = 5.0;
  let paintIntensity = 0.35;

  // Base terrain material[0] is #4f805a. Compensating vertexColor = desiredColor / baseGrassColor
  // guarantees that in Three.js fragment shader (diffuseColor.rgb *= vColor), the ground renders the exact target color!
  const baseGrassCol = terrain?.materials?.[0]?.color?.clone() || new T.Color('#6fa659');
  function makeCompensatedVertexColor(hexStr) {
    const c = new T.Color(hexStr);
    return {
      r: c.r / Math.max(0.01, baseGrassCol.r),
      g: c.g / Math.max(0.01, baseGrassCol.g),
      b: c.b / Math.max(0.01, baseGrassCol.b)
    };
  }
  const targetColors = {
    grass:  { r: 1.0, g: 1.0, b: 1.0 },                 // 🌾 Cỏ xanh nguyên bản (#4f805a)
    dirt:   makeCompensatedVertexColor('#b76e4b'),      // 🟫 Đất cam gạch nung (#b76e4b)
    gravel: makeCompensatedVertexColor(P?.colors?.walk || '#dca658'),      // 🟨 Cát vàng đường dạo (campus-palette.json → colors.walk)
    stone:  makeCompensatedVertexColor('#d6cebd')       // ⬜ Đá sỏi kem sáng (#d6cebd)
  };

  function applyPaint(hitPoint, type = paintMaterialType, radius = paintRadius, intensity = paintIntensity) {
    if (!baseColorArray) return { affectedVertices: 0 };

    const xc = hitPoint.x;
    const zc = hitPoint.z;
    const minI = Math.max(0, Math.floor((xc - radius - GRID.x0) / GRID.stepX));
    const maxI = Math.min(nx, Math.ceil((xc + radius - GRID.x0) / GRID.stepX));
    const minJ = Math.max(0, Math.floor((zc - radius - GRID.z0) / GRID.stepZ));
    const maxJ = Math.min(nz, Math.ceil((zc + radius - GRID.z0) / GRID.stepZ));

    const target = targetColors[type] || targetColors.grass;
    let modifiedCount = 0;
    const prevColors = [];

    for (let j = minJ; j <= maxJ; j++) {
      for (let i = minI; i <= maxI; i++) {
        const vx = GRID.x0 + i * GRID.stepX;
        const vz = GRID.z0 + j * GRID.stepZ;
        const dist = Math.hypot(vx - xc, vz - zc);
        if (dist <= radius) {
          const k = j * (nx + 1) + i;
          const r = baseColorArray[k * 3];
          const g = baseColorArray[k * 3 + 1];
          const b = baseColorArray[k * 3 + 2];
          prevColors.push([k, r, g, b]);
          if (activePaintStroke && !activePaintStroke.has(k)) activePaintStroke.set(k, [r, g, b]);

          const ratio = dist / radius;
          const falloff = Math.min(1.0, Math.pow(1 - ratio, 1.5) * intensity * 0.85);

          modifiedColorIndices.add(k);
          baseColorArray[k * 3]     = T.MathUtils.lerp(r, target.r, falloff);
          baseColorArray[k * 3 + 1] = T.MathUtils.lerp(g, target.g, falloff);
          baseColorArray[k * 3 + 2] = T.MathUtils.lerp(b, target.b, falloff);
          modifiedCount++;
        }
      }
    }

    if (modifiedCount > 0) {
      if (terrain.syncLiveBuffers) terrain.syncLiveBuffers(false, true, { x: xc, z: zc, radius });
    }

    return { affectedVertices: modifiedCount, prevColors };
  }

  function resetGroundPaint() {
    if (!baseColorArray) return;
    if (terrain.designColorArray) baseColorArray.set(terrain.designColorArray);
    else baseColorArray.fill(1.0);
    modifiedColorIndices.clear();
    if (terrain.syncLiveBuffers) terrain.syncLiveBuffers(false, true);
    saveStudioState();
    showToast('🔄 Đã khôi phục màu cỏ ban đầu!', '#64748b');
  }

  // =========================================================================
  // 5. SIMCITY 3D TERRAIN-CONFORMING GRID, TILE CURSOR & GRID ROAD ENGINE
  // =========================================================================
  let gridVisible = false;
  let gridSnapEnabled = true;
  let gridStep = 1.0;

  // Build a 3D Grid that hugs the exact terrain elevation (terrain.height(x, z) + 0.09)
  // Grid lines are placed at (k + 0.5) * step so each tile (gx, gz) centered at (gx*step, gz*step) sits squarely inside a grid cell!
  // Group chứa toàn bộ nhãn số tọa độ in trực tiếp trên mặt đất
  const gridLabelsGroup = new T.Group();
  gridLabelsGroup.name = 'grid-coordinate-labels';
  gridLabelsGroup.visible = false;
  scene.add(gridLabelsGroup);

  // Helper tạo Texture chữ số nổi bật sắc nét
  function makeCoordinateLabelSprite(text) {
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 48;
    const ctx = canvas.getContext('2d');
    
    // Nền viên thuốc mờ tối
    ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(4, 4, 120, 40, 12);
    ctx.fill();
    ctx.stroke();

    // Chữ số trắng kem nổi bật
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 20px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 64, 24);

    const texture = new T.CanvasTexture(canvas);
    texture.minFilter = T.LinearFilter;
    const mat = new T.SpriteMaterial({ map: texture, transparent: true, depthWrite: false });
    const sprite = new T.Sprite(mat);
    sprite.scale.set(4.0, 1.5, 1.0);
    return sprite;
  }

  function buildTerrainGridObject(stepSize = 5.0) {
    // Xóa nhãn số cũ nếu có
    while (gridLabelsGroup.children.length > 0) {
      const c = gridLabelsGroup.children.pop();
      c.material?.map?.dispose();
      c.material?.dispose();
    }

    const positions = [];
    const colors = [];
    const minX = -80, maxX = 80;
    const minZ = -60, maxZ = 50;
    const subStep = 2.0;

    const colMajor = new T.Color(0x38bdf8); // Cyan thanh lịch mỗi 10m
    const colMinor = new T.Color(0xffffff); // Trắng mờ mỗi 5m

    // Vẽ lưới đường mỏng, thanh lịch (bước 5m)
    for (let x = minX; x <= maxX; x += 5.0) {
      const isMajor = (Math.abs(x) % 10 === 0);
      const c = isMajor ? colMajor : colMinor;
      for (let z = minZ; z < maxZ; z += subStep) {
        const zNext = Math.min(maxZ, z + subStep);
        const y1 = terrain.height(x, z) + 0.12;
        const y2 = terrain.height(x, zNext) + 0.12;
        positions.push(x, y1, z, x, y2, zNext);
        colors.push(c.r, c.g, c.b, c.r, c.g, c.b);
      }
    }

    for (let z = minZ; z <= maxZ; z += 5.0) {
      const isMajor = (Math.abs(z) % 10 === 0);
      const c = isMajor ? colMajor : colMinor;
      for (let x = minX; x < maxX; x += subStep) {
        const xNext = Math.min(maxX, x + subStep);
        const y1 = terrain.height(x, z) + 0.12;
        const y2 = terrain.height(xNext, z) + 0.12;
        positions.push(x, y1, z, xNext, y2, z);
        colors.push(c.r, c.g, c.b, c.r, c.g, c.b);
      }
    }

    // IN SỐ TỌA ĐỘ TRỰC TIẾP LÊN MẶT ĐẤT CỨ MỖI 10M
    for (let x = -60; x <= 60; x += 10) {
      for (let z = -40; z <= 35; z += 10) {
        const sprite = makeCoordinateLabelSprite(`[${x},${z}]`);
        sprite.position.set(x, terrain.height(x, z) + 1.2, z);
        gridLabelsGroup.add(sprite);
      }
    }

    const geo = new T.BufferGeometry();
    geo.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
    geo.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
    const mat = new T.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.28,
      depthWrite: false
    });
    const lines = new T.LineSegments(geo, mat);
    lines.name = 'grid-helper';
    lines.renderOrder = 2;
    return lines;
  }

  // Lazy-build the 3D terrain coordinate grid + 104 CanvasTexture coordinate sprites ONLY when Grid/Editor is toggled ON!
  let gridHelper = null;

  function rebuildTerrainGrid() {
    const wasVisible = gridHelper ? gridHelper.visible : gridVisible;
    if (gridHelper) {
      scene.remove(gridHelper);
      gridHelper.geometry?.dispose();
      gridHelper.material?.dispose();
    }
    gridHelper = buildTerrainGridObject(gridStep);
    gridHelper.visible = wasVisible;
    scene.add(gridHelper);
  }

  // SimCity Tile Cursor Rig (Highlights the exact grid cell [gx, gz] under mouse)
  const tileCursorGroup = new T.Group();
  tileCursorGroup.name = 'simcity-tile-cursor';
  tileCursorGroup.visible = false;
  scene.add(tileCursorGroup);

  const tileFillGeo = new T.BufferGeometry();
  tileFillGeo.setAttribute('position', new T.Float32BufferAttribute(new Float32Array(12), 3));
  tileFillGeo.setIndex([0, 1, 2, 0, 2, 3]);
  const tileFillMat = new T.MeshBasicMaterial({
    color: 0x0ea5e9,
    side: T.DoubleSide,
    transparent: true,
    opacity: 0.42,
    depthWrite: false
  });
  const tileFillMesh = new T.Mesh(tileFillGeo, tileFillMat);
  tileFillMesh.renderOrder = 4;
  tileCursorGroup.add(tileFillMesh);

  const tileBorderGeo = new T.BufferGeometry();
  tileBorderGeo.setAttribute('position', new T.Float32BufferAttribute(new Float32Array(15), 3));
  const tileBorderMat = new T.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.95, depthWrite: false });
  const tileBorderLine = new T.Line(tileBorderGeo, tileBorderMat);
  tileBorderLine.renderOrder = 5;
  tileCursorGroup.add(tileBorderLine);

  function worldToTile(x, z, stepSize = gridStep) {
    return {
      gx: Math.round(x / stepSize),
      gz: Math.round(z / stepSize)
    };
  }

  function updateTileCursor(gx, gz, colorHex = 0x0ea5e9, visible = true) {
    if (!visible) {
      tileCursorGroup.visible = false;
      return;
    }
    tileCursorGroup.visible = true;
    const cx = gx * gridStep;
    const cz = gz * gridStep;
    const hs = gridStep * 0.48;
    const x0 = cx - hs, x1 = cx + hs;
    const z0 = cz - hs, z1 = cz + hs;
    const cElev00 = getCourtSurfaceY(x0, z0);
    const cElev10 = getCourtSurfaceY(x1, z0);
    const cElev11 = getCourtSurfaceY(x1, z1);
    const cElev01 = getCourtSurfaceY(x0, z1);
    const y00 = terrain.height(x0, z0) + cElev00 + 0.12;
    const y10 = terrain.height(x1, z0) + cElev10 + 0.12;
    const y11 = terrain.height(x1, z1) + cElev11 + 0.12;
    const y01 = terrain.height(x0, z1) + cElev01 + 0.12;

    const fPos = tileFillGeo.attributes.position;
    fPos.setXYZ(0, x0, y00, z0);
    fPos.setXYZ(1, x1, y10, z0);
    fPos.setXYZ(2, x1, y11, z1);
    fPos.setXYZ(3, x0, y01, z1);
    fPos.needsUpdate = true;
    tileFillMat.color.setHex(colorHex);

    const bPos = tileBorderGeo.attributes.position;
    bPos.setXYZ(0, x0, y00 + 0.02, z0);
    bPos.setXYZ(1, x1, y10 + 0.02, z0);
    bPos.setXYZ(2, x1, y11 + 0.02, z1);
    bPos.setXYZ(3, x0, y01 + 0.02, z1);
    bPos.setXYZ(4, x0, y00 + 0.02, z0);
    bPos.needsUpdate = true;
  }

  function snapCoord(val, stepSize = gridStep) {
    if (!gridSnapEnabled) return Number(val.toFixed(2));
    return Number((Math.round(val / stepSize) * stepSize).toFixed(2));
  }

  function setGridState({ visible = null, snap = null, step = null }) {
    if (step !== null && !isNaN(step) && step > 0) {
      gridStep = step;
      transformControls.setTranslationSnap(gridSnapEnabled ? gridStep : null);
      const sel = document.querySelector('#sel-grid-step');
      if (sel) sel.value = String(step);
    }
    // Coordinate grid & blue coordinate pills are permanently retired for a clean visual editor!
    if (visible !== null) {
      gridVisible = false;
      if (gridHelper) gridHelper.visible = false;
      gridLabelsGroup.visible = false;
    }
    if (snap !== null) {
      gridSnapEnabled = !!snap;
      const chk = document.querySelector('#chk-grid-snap');
      if (chk) chk.checked = gridSnapEnabled;
      const dockSnap = document.querySelector('#dock-btn-snap');
      if (dockSnap) {
        dockSnap.textContent = gridSnapEnabled ? '🧲 Snap: BẬT' : '🧲 Snap: TẮT';
        dockSnap.style.background = gridSnapEnabled ? '#059669' : '#1e293b';
        dockSnap.style.color = gridSnapEnabled ? '#ffffff' : '#94a3b8';
        dockSnap.style.borderColor = gridSnapEnabled ? '#34d399' : '#475569';
      }
      transformControls.setTranslationSnap(gridSnapEnabled ? gridStep : null);
      transformControls.setRotationSnap(gridSnapEnabled ? Math.PI / 12 : null);
    }
  }

  const roadsGroup = new T.Group();
  roadsGroup.name = 'city_builder_custom_roads';
  scene.add(roadsGroup);

  let currentRoadPoints = [];
  let currentControlHandles = [];
  let currentRoadMesh = null;
  let activeRoadType = 'road_yellow';
  const ROAD_WIDTH_PRESETS = {
    road_yellow: 2.0,
    road_orange: 6.0,
    road_asphalt: 6.0,
    road_concrete: 4.5,
    road_walk: 2.0,
    road_brick: 2.8,
    plaza_park: 8.0
  };
  let customRoadWidth = 2.0;
  let selectedRoad = null;

  function makeRoadMaterial(colorHex, roughness = 0.90, offsetFactor = -2) {
    return new T.MeshStandardNodeMaterial({
      color: colorHex,
      roughness,
      side: T.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: offsetFactor,
      polygonOffsetUnits: offsetFactor
    });
  }

  const roadMaterials = {
    // 1. Đường nhựa slate cùng màu vành đai (#4f6078) + Vạch kẻ trắng
    asphalt:         makeRoadMaterial(0x4f6078, 0.88, -2),
    asphaltStripe:   makeRoadMaterial(0xf8fafc, 0.35, -4),

    // 2. Đường bê tông nội khu
    concrete:        makeRoadMaterial(0x94a3b8, 0.78, -2),
    concreteSeam:    makeRoadMaterial(0x475569, 0.90, -3),

    // 3. Đường đi bộ Campus (lòng đường vàng + 2 mép vàng kem nhạt hơn; màu lấy từ campus-palette.json → colors.walk / walkBorder)
    walkStone:          makeRoadMaterial(P?.colors?.walk || 0xdca658, 0.90, -3),
    curbStone:          makeRoadMaterial(0x808d59, 0.86, -2),

    // 4. Đường lát gạch nung (Terracotta Brick)
    brickTerracotta:    makeRoadMaterial(0xb76e4b, 0.88, -3),

    // 5. Sàn quảng trường / Công viên (Granite Plaza & Deck)
    plazaGranite:       makeRoadMaterial(0xdfd9c7, 0.82, -3),

    // 6. Đường đi bộ màu vàng kèm 2 mép vàng nhạt & Hộp sân màu cam (#b76e4b)
    campusYellow:       makeRoadMaterial(P?.colors?.walk || 0xdca658, 0.90, -3),
    campusYellowBorder: makeRoadMaterial(P?.colors?.walkBorder || 0xf2d99b, 0.86, -2),
    campusWalkRibbon:   makeRoadMaterial(P?.colors?.walk || 0xdca658, 0.90, -3),
    campusWalkSDF:      makeRoadMaterial(P?.colors?.walk || 0xdca658, 0.90, -3),
    carRoadSDF:         makeRoadMaterial(P?.colors?.asphalt || 0x59646a, 0.88, -2),
    invisibleWalkHit:   new T.MeshBasicMaterial({ colorWrite: false, depthWrite: false, transparent: true, opacity: 0 }),
    campusOrange:       makeRoadMaterial(0xe09468, 0.90, -4)
  };

  // (Đã gỡ texture gạch lát theo yêu cầu sếp - giữ màu phẳng gốc)
  // Lưới gạch thủ tục theo ảnh tham chiếu Campus Builder; tắt bằng campus-palette.json → paving.tiles = false để về màu phẳng.
  applyCampusPaving(P, roadMaterials.campusOrange, roadMaterials.campusYellow);
  applyWalkwayRibbonPaving(
    roadMaterials.campusWalkRibbon,
    '#b3ac9a',
    0.72,
    0.24
  );
    // Set fine polygon offset to avoid any micro-flickering against terrain
    roadMaterials.campusYellow.polygonOffset = true;
    roadMaterials.campusYellow.polygonOffsetFactor = -1;
    roadMaterials.campusYellow.polygonOffsetUnits = -1;
    roadMaterials.campusYellowBorder.polygonOffset = true;
    roadMaterials.campusYellowBorder.polygonOffsetFactor = -1;
    roadMaterials.campusYellowBorder.polygonOffsetUnits = -1;

  // Ensure road and tile materials render crisply above terrain and courts with no z-fighting (kept at -1 so horizontal paving NEVER depth-punches through vertical building plinths!)
  for (const m of Object.values(roadMaterials)) {
    if (m && m.isMaterial) {
      m.polygonOffset = true;
      m.polygonOffsetFactor = -1;
      m.polygonOffsetUnits = -1;
      m.depthTest = true;
    }
  }


  function sampleGroundSurfaceY(x, z) {
    return terrain.height(x, z);
  }

  function getCourtSurfaceY(x, z) {
    if (terrain && terrain.courts) {
      for (const c of terrain.courts) {
        if (c.hidden) continue;
        const rx = x - c.x, rz = z - c.z;
        const rot = c.rotY || 0;
        const cos = rot ? Math.cos(-rot) : 1, sin = rot ? Math.sin(-rot) : 0;
        const lx = rx * cos - rz * sin;
        const lz = rx * sin + rz * cos;
        const hw = c.w / 2;
        const hd = c.d / 2;
        const cr = Math.min(c.r ?? 1.5, Math.max(0.05, hw - 0.05), Math.max(0.05, hd - 0.05));
        const ix = Math.max(0, hw - cr);
        const iz = Math.max(0, hd - cr);
        const dx = Math.max(Math.abs(lx) - ix, 0);
        const dz = Math.max(Math.abs(lz) - iz, 0);
        if (dx * dx + dz * dz <= cr * cr + 0.04) {
          return 0.130;
        }
      }
    }
    return 0;
  }

  function computeTerrainUpwardNormal(x, z, eps = 0.35) {
    const hL = sampleGroundSurfaceY(x - eps, z);
    const hR = sampleGroundSurfaceY(x + eps, z);
    const hD = sampleGroundSurfaceY(x, z - eps);
    const hU = sampleGroundSurfaceY(x, z + eps);
    const nx = (hL - hR) / (2 * eps);
    const nz = (hD - hU) / (2 * eps);
    const ny = 1.0;
    const len = Math.hypot(nx, ny, nz) || 1.0;
    return [nx / len, ny / len, nz / len];
  }

  // =========================================================================
  // 5B. SIMCITY GRID-TILE ROAD ENGINE (100% Terrain-Conforming + Lighter Yellow Borders)
  // =========================================================================
  // Map key: `${gx},${gz}` -> { key, gx, gz, step, type, mesh }
  const gridRoadsMap = new Map();

  function makeTerrainConformingQuad(x0, z0, x1, z1, yOffset, mat, minSubdiv = 4) {
    const spanX = Math.abs(x1 - x0);
    const spanZ = Math.abs(z1 - z0);
    const subdivX = Math.max(minSubdiv, Math.ceil(spanX / 0.32));
    const subdivZ = Math.max(minSubdiv, Math.ceil(spanZ / 0.32));

    const positions = [];
    const normals = [];
    const indices = [];

    for (let iz = 0; iz <= subdivZ; iz++) {
      const vz = z0 + (z1 - z0) * (iz / subdivZ);
      for (let ix = 0; ix <= subdivX; ix++) {
        const vx = x0 + (x1 - x0) * (ix / subdivX);
        const courtElev = getCourtSurfaceY(vx, vz);
        const vy = sampleGroundSurfaceY(vx, vz) + courtElev + yOffset;
        positions.push(vx, vy, vz);
        const [nx, ny, nz] = computeTerrainUpwardNormal(vx, vz);
        normals.push(nx, ny, nz);
      }
    }
    const stride = subdivX + 1;
    for (let iz = 0; iz < subdivZ; iz++) {
      for (let ix = 0; ix < subdivX; ix++) {
        const a = iz * stride + ix;
        const b = a + 1;
        const c = a + stride;
        const d = c + 1;
        indices.push(a, c, b, b, c, d); // cả hai tam giác cùng quay mặt lên (tam giác thứ hai trước đây lật úp nên bị tô tối thành ô caro)
      }
    }
    const geo = new T.BufferGeometry();
    geo.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
    geo.setAttribute('normal', new T.Float32BufferAttribute(normals, 3));
    const uvs = new Float32Array((positions.length / 3) * 2);
    const uvScale = 0.55;
    for (let i = 0; i < positions.length / 3; i++) {
      uvs[i * 2]     = positions[i * 3]     * uvScale;
      uvs[i * 2 + 1] = positions[i * 3 + 2] * uvScale;
    }
    geo.setAttribute('uv', new T.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    const m = new T.Mesh(geo, mat);
    m.receiveShadow = true;
    return m;
  }

  function buildGridRoadTileMesh(gx, gz, stepSize = 2.0, type = 'road_yellow') {
    const top = gridRoadsMap.has(`${gx},${gz - 1}`);
    const bottom = gridRoadsMap.has(`${gx},${gz + 1}`);
    const left = gridRoadsMap.has(`${gx - 1},${gz}`);
    const right = gridRoadsMap.has(`${gx + 1},${gz}`);
    const topLeft = gridRoadsMap.has(`${gx - 1},${gz - 1}`);
    const topRight = gridRoadsMap.has(`${gx + 1},${gz - 1}`);
    const bottomLeft = gridRoadsMap.has(`${gx - 1},${gz + 1}`);
    const bottomRight = gridRoadsMap.has(`${gx + 1},${gz + 1}`);

    const cx = gx * stepSize;
    const cz = gz * stepSize;
    // Slight 0.015m overlap eliminates hairline gaps between adjacent tiles on slopes
    const hs = stepSize / 2 + 0.015;

    let baseMat = roadMaterials.campusYellow;
    if (type === 'road_yellow' || type === 'road_walk') baseMat = roadMaterials.campusYellow;
    else if (type === 'road_orange') baseMat = roadMaterials.campusOrange;
    else if (type === 'road_asphalt' || type === 'road_car') baseMat = roadMaterials.asphalt;
    else if (type === 'road_concrete') baseMat = roadMaterials.concrete;
    else if (type === 'road_brick') baseMat = roadMaterials.brickTerracotta;
    else if (type === 'plaza_park') baseMat = roadMaterials.plazaGranite;

    const tileGroup = new T.Group();
    tileGroup.name = `grid_road_${gx}_${gz}`;

    if (type === 'road_yellow' || type === 'road_walk') {
      // 1A. Outer Casing Slab in Lighter Yellow (#f6dfa4) at yOffset = 0.032
      const borderSlab = makeTerrainConformingQuad(cx - hs, cz - hs, cx + hs, cz + hs, 0.072, roadMaterials.campusYellowBorder, 6);
      borderSlab.name = 'walkway_light_yellow_border';
      borderSlab.userData.isWalkwayBorder = true;
      tileGroup.add(borderSlab);

      // 1B. Inner Core Slab in Warm Campus Yellow (#dca658) at yOffset = 0.038 (inset on non-connected sides)
      const cw = Math.min(0.22, Math.max(0.15, stepSize * 0.095));
      const x0 = cx - hs + (left ? 0 : cw);
      const x1 = cx + hs - (right ? 0 : cw);
      const z0 = cz - hs + (top ? 0 : cw);
      const z1 = cz + hs - (bottom ? 0 : cw);
      const coreSlab = makeTerrainConformingQuad(x0, z0, x1, z1, 0.080, roadMaterials.campusYellow, 6);
      coreSlab.name = 'walkway_yellow_core';
      tileGroup.add(coreSlab);

      // 1C. Inner corner border dots when two orthogonal neighbors connect at an L/T/X corner
      if (top && left && !topLeft) {
        const cDot = makeTerrainConformingQuad(cx - hs, cz - hs, cx - hs + cw, cz - hs + cw, 0.040, roadMaterials.campusYellowBorder, 2);
        cDot.userData.isWalkwayBorder = true;
        tileGroup.add(cDot);
      }
      if (top && right && !topRight) {
        const cDot = makeTerrainConformingQuad(cx + hs - cw, cz - hs, cx + hs, cz - hs + cw, 0.040, roadMaterials.campusYellowBorder, 2);
        cDot.userData.isWalkwayBorder = true;
        tileGroup.add(cDot);
      }
      if (bottom && left && !bottomLeft) {
        const cDot = makeTerrainConformingQuad(cx - hs, cz + hs - cw, cx - hs + cw, cz + hs, 0.040, roadMaterials.campusYellowBorder, 2);
        cDot.userData.isWalkwayBorder = true;
        tileGroup.add(cDot);
      }
      if (bottom && right && !bottomRight) {
        const cDot = makeTerrainConformingQuad(cx + hs - cw, cz + hs - cw, cx + hs, cz + hs, 0.040, roadMaterials.campusYellowBorder, 2);
        cDot.userData.isWalkwayBorder = true;
        tileGroup.add(cDot);
      }
    } else {
      // Standard single-surface slab for Orange / Asphalt / Concrete / Brick / Plaza tiles
      const drivable = type === 'road_asphalt' || type === 'road_car';
      const baseSlab = makeTerrainConformingQuad(cx - hs, cz - hs, cx + hs, cz + hs, drivable ? 0.085 : 0.038, baseMat, 6);
      tileGroup.add(baseSlab);
    }

    // 2. Smart Auto-Connecting Road Lane Markings ONLY for Asphalt Car Roads
    if (type === 'road_asphalt' || type === 'road_car') {
      const sw = Math.min(0.09, stepSize * 0.045);
      const stripeY = 0.1;
      const deg = (top ? 1 : 0) + (bottom ? 1 : 0) + (left ? 1 : 0) + (right ? 1 : 0);

      if (deg === 0 || ((top || bottom) && !left && !right)) {
        tileGroup.add(makeTerrainConformingQuad(cx - sw, cz - hs * 0.62, cx + sw, cz + hs * 0.62, stripeY, roadMaterials.asphaltStripe, 3));
      } else if ((left || right) && !top && !bottom) {
        tileGroup.add(makeTerrainConformingQuad(cx - hs * 0.62, cz - sw, cx + hs * 0.62, cz + sw, stripeY, roadMaterials.asphaltStripe, 3));
      } else if (deg === 2) {
        if (top) tileGroup.add(makeTerrainConformingQuad(cx - sw, cz - hs * 0.70, cx + sw, cz + sw, stripeY, roadMaterials.asphaltStripe, 3));
        if (bottom) tileGroup.add(makeTerrainConformingQuad(cx - sw, cz - sw, cx + sw, cz + hs * 0.70, stripeY, roadMaterials.asphaltStripe, 3));
        if (left) tileGroup.add(makeTerrainConformingQuad(cx - hs * 0.70, cz - sw, cx + sw, cz + sw, stripeY, roadMaterials.asphaltStripe, 3));
        if (right) tileGroup.add(makeTerrainConformingQuad(cx - sw, cz - sw, cx + hs * 0.70, cz + sw, stripeY, roadMaterials.asphaltStripe, 3));
      } else if (deg >= 3) {
        // Ô giao lộ (ngã ba / ngã tư): mỗi nhánh nối vào có một vạch qua đường (zebra) nằm sát mép ô, lòng giao lộ để trống
        const z0 = hs * 0.52, z1 = hs * 0.94, bw = hs * 0.07;
        for (const f of [-0.36, -0.12, 0.12, 0.36]) {
          const o = f * hs;
          if (top) tileGroup.add(makeTerrainConformingQuad(cx + o - bw, cz - z1, cx + o + bw, cz - z0, stripeY, roadMaterials.asphaltStripe, 2));
          if (bottom) tileGroup.add(makeTerrainConformingQuad(cx + o - bw, cz + z0, cx + o + bw, cz + z1, stripeY, roadMaterials.asphaltStripe, 2));
          if (left) tileGroup.add(makeTerrainConformingQuad(cx - z1, cz + o - bw, cx - z0, cz + o + bw, stripeY, roadMaterials.asphaltStripe, 2));
          if (right) tileGroup.add(makeTerrainConformingQuad(cx + z0, cz + o - bw, cx + z1, cz + o + bw, stripeY, roadMaterials.asphaltStripe, 2));
        }
      }
    }

    const key = `${gx},${gz}`;
    tileGroup.userData.isGridRoadTile = true;
    tileGroup.userData.tileKey = key;
    tileGroup.userData.gx = gx;
    tileGroup.userData.gz = gz;
    tileGroup.userData.roadType = type;
    tileGroup.traverse(c => {
      if (c.isMesh) {
        c.userData.isGridRoadTile = true;
        c.userData.tileKey = key;
        c.userData.gx = gx;
        c.userData.gz = gz;
      }
    });

      // Set renderOrder according to priority hierarchy (on top of court if on court)
    const isOnCourt = getCourtSurfaceY(cx, cz) > 0;
    const baseRenderOrder = isOnCourt ? 6 : (
      (type === 'plaza_park') ? 5 :
      (type === 'road_asphalt' || type === 'road_car') ? 4 :
      (type === 'road_orange') ? 3 : 2
    );
    tileGroup.traverse(m => {
      if (m.isMesh) {
        m.renderOrder = (m.material === roadMaterials.asphaltStripe) ? (baseRenderOrder + 1) : baseRenderOrder;
      }
    });

    return tileGroup;
  }

  function refreshGridRoadTile(gx, gz) {
    const key = `${gx},${gz}`;
    const entry = gridRoadsMap.get(key);
    if (!entry) return;
    if (entry.mesh) {
      roadsGroup.remove(entry.mesh);
      entry.mesh.traverse(c => { if (c.isMesh) c.geometry?.dispose(); });
    }
    entry.mesh = buildGridRoadTileMesh(entry.gx, entry.gz, entry.step, entry.type);
    roadsGroup.add(entry.mesh);
  }

  function refreshGridRoadNeighbors(gx, gz) {
    refreshGridRoadTile(gx, gz);
    refreshGridRoadTile(gx, gz - 1);
    refreshGridRoadTile(gx, gz + 1);
    refreshGridRoadTile(gx - 1, gz);
    refreshGridRoadTile(gx + 1, gz);
  }

  function placeGridRoadTile(gx, gz, type = activeRoadType, stepSize = gridStep, recordUndo = true) {
        const key = `${gx},${gz}`;
    const existing = gridRoadsMap.get(key);
    if (existing && existing.type === type && existing.step === stepSize) {
      return existing;
    }
    const prevType = existing ? existing.type : null;
    const prevStep = existing ? existing.step : null;

    if (existing && existing.mesh) {
      roadsGroup.remove(existing.mesh);
      existing.mesh.traverse(c => { if (c.isMesh) c.geometry?.dispose(); });
    }

    const newEntry = { key, gx, gz, step: stepSize, type, mesh: null };
    gridRoadsMap.set(key, newEntry);
    refreshGridRoadNeighbors(gx, gz);

    if (recordUndo) {
      pushUndo({
        type: 'grid_road_place',
        undo: () => {
          if (prevType) {
            placeGridRoadTile(gx, gz, prevType, prevStep, false);
          } else {
            removeGridRoadTile(gx, gz, false);
          }
          renderRoadsDynamicList();
          saveStudioState();
        },
        redo: () => {
          placeGridRoadTile(gx, gz, type, stepSize, false);
          renderRoadsDynamicList();
          saveStudioState();
        }
      });
    }

    renderRoadsDynamicList();
    return newEntry;
  }

  function removeGridRoadTile(gx, gz, recordUndo = true) {
    const key = `${gx},${gz}`;
    const existing = gridRoadsMap.get(key);
    if (!existing) return false;
    const oldType = existing.type;
    const oldStep = existing.step;

    if (existing.mesh) {
      roadsGroup.remove(existing.mesh);
      existing.mesh.traverse(c => { if (c.isMesh) c.geometry?.dispose(); });
    }
    gridRoadsMap.delete(key);
    refreshGridRoadNeighbors(gx, gz);

    if (recordUndo) {
      pushUndo({
        type: 'grid_road_remove',
        undo: () => {
          placeGridRoadTile(gx, gz, oldType, oldStep, false);
          renderRoadsDynamicList();
          saveStudioState();
        },
        redo: () => {
          removeGridRoadTile(gx, gz, false);
          renderRoadsDynamicList();
          saveStudioState();
        }
      });
    }

    renderRoadsDynamicList();
    return true;
  }

  // Orthogonal Manhattan line stepping between two grid tiles (so dragging fast never leaves gaps or unconnected diagonals)
  function getOrthogonalTilePath(gx0, gz0, gx1, gz1) {
    const path = [];
    let cx = gx0, cz = gz0;
    path.push([cx, cz]);
    while (cx !== gx1 || cz !== gz1) {
      const dx = gx1 - cx;
      const dz = gz1 - cz;
      if (Math.abs(dx) >= Math.abs(dz) && dx !== 0) {
        cx += Math.sign(dx);
      } else if (dz !== 0) {
        cz += Math.sign(dz);
      }
      path.push([cx, cz]);
    }
    return path;
  }

  // =========================================================================
  // 5C. INTERACTIVE ORANGE COURT BOXES & YELLOW WALKWAYS EDITOR
  // =========================================================================
  const nativeHandlesGroup = new T.Group();
  nativeHandlesGroup.name = 'native-surface-handles';
  nativeHandlesGroup.visible = false;
  scene.add(nativeHandlesGroup);

  const nativeProxyObj = new T.Group();
  nativeProxyObj.name = 'native-transform-proxy';
  scene.add(nativeProxyObj);

  // Smooth 3D Ribbon Groups for ALL existing Campus Yellow Walkways & Orange Courts (Eliminating 100% of ground sawtooth!)
  const nativeWalkwaysGroup = new T.Group();
  nativeWalkwaysGroup.name = 'native_campus_walkways_smooth';
  scene.add(nativeWalkwaysGroup);

  const customCarRoadsSDFGroup = new T.Group();
  customCarRoadsSDFGroup.name = 'custom_car_roads_sdf';
  scene.add(customCarRoadsSDFGroup);

  const nativeCourtsSmoothGroup = new T.Group();
  nativeCourtsSmoothGroup.name = 'native_campus_courts_smooth';
  scene.add(nativeCourtsSmoothGroup);

  let selectedNativeCourt = null;
  let selectedNativeWalk = null; // { path, pointIndex }
  let nativeDragStartSnapshot = null;

  function buildSmoothCourtMesh(c) {
    if (!c || c.hidden || c.useGroundTriangles || c.w <= 0.1 || c.d <= 0.1) return null;
    const hw = c.w / 2;
    const hd = c.d / 2;
    const cr = Math.min(c.r ?? 1.5, Math.max(0.05, hw - 0.05), Math.max(0.05, hd - 0.05));

    // Construct clean 2D rounded rectangle shape (zero degenerate corner clamping)
    const roundedRect = grow => {
      const w = hw + grow, d = hd + grow, r = cr + grow;
      const shape = new T.Shape();
      shape.moveTo(-w + r, -d);
      shape.lineTo(w - r, -d);
      shape.absarc(w - r, -d + r, r, -Math.PI / 2, 0, false);
      shape.lineTo(w, d - r);
      shape.absarc(w - r, d - r, r, 0, Math.PI / 2, false);
      shape.lineTo(-w + r, d);
      shape.absarc(-w + r, d - r, r, Math.PI / 2, Math.PI, false);
      shape.lineTo(-w, -d + r);
      shape.absarc(-w + r, -d + r, r, Math.PI, Math.PI * 1.5, false);
      const g = new T.ShapeGeometry(shape, 12);
      g.rotateX(-Math.PI / 2);
      return g;
    };
    const geo = roundedRect(0);

    const rot = c.rotY || 0;
    const cos = rot ? Math.cos(rot) : 1;
    const sin = rot ? Math.sin(rot) : 0;

    // Sân cam là thềm bệ quảng trường phẳng (podium terrace) lấy chuẩn cao độ cao nhất tại tâm
    const centerSurfaceY = sampleGroundSurfaceY(c.x, c.z);
    // HQ Forecourt giữ cao độ +0.092m (nhỉnh hơn mặt đường lát +0.080m để đường lát không đội lên, vẫn thấp gọn dưới bậc đế HQ)
    const courtLevelY = centerSurfaceY + (c.id === 'HQ Forecourt' || c.id === 'HQ Stone Apron' ? 0.092 : 0.130);

    const posAttr = geo.attributes.position;
    const normals = [];
    for (let i = 0; i < posAttr.count; i++) {
      const lx = posAttr.getX(i);
      const lz = posAttr.getZ(i);
      const wx = c.x + lx * cos - lz * sin;
      const wz = c.z + lx * sin + lz * cos;
      posAttr.setXYZ(i, wx, courtLevelY, wz);
      normals.push(0, 1, 0);
    }
    geo.setAttribute('normal', new T.Float32BufferAttribute(normals, 3));
    posAttr.needsUpdate = true;

    const mesh = new T.Mesh(geo, c.id === 'HQ Forecourt' ? roadMaterials.campusYellow : roadMaterials.campusOrange);
    mesh.receiveShadow = true;
    mesh.renderOrder = 4; // Render above yellow walkways (2) & yellow borders (3)

    // Bó vỉa sáng bao quanh sân (theo ảnh tham chiếu): cùng hình bo góc, nới rộng 0.3, nằm ngay dưới mặt sân
    const curbGeo = roundedRect(0.3);
    const curbPos = curbGeo.attributes.position;
    for (let i = 0; i < curbPos.count; i++) {
      const lx = curbPos.getX(i), lz = curbPos.getZ(i);
      curbPos.setXYZ(i, c.x + lx * cos - lz * sin, courtLevelY - 0.02, c.z + lx * sin + lz * cos);
    }
    curbGeo.computeVertexNormals();
    const curb = new T.Mesh(curbGeo, roadMaterials.campusYellowBorder);
    curb.receiveShadow = true;
    curb.renderOrder = 3;
    curb.name = `smooth_court_curb_${c.id}`;
    curb.userData.isCourtCurb = true; // bó vỉa đi theo sân: không phải vật thể chọn/ủi riêng
    mesh.add(curb);
    // Ghế băng + bồn cây là con của mặt sân: dời / ẩn / ủi sân thì chúng đi theo, bấm vào chúng = bấm vào sân
    const furniture = buildCourtFurniture(c, { roads, terrain, levelY: courtLevelY });
    if (furniture) {
      furniture.userData.isCourtCurb = true;
      furniture.traverse(o => { o.userData.isCourtCurb = true; });
      mesh.add(furniture);
    }
    mesh.name = `smooth_court_${c.id}`;
    mesh.userData.isSmoothCourtMesh = true;
    mesh.userData.courtId = c.id;
    return mesh;
  }

  function rebuildNativeWalkwaysAndCourtsMeshes() {
    nativeCourtsSmoothGroup.visible = true;
    nativeWalkwaysGroup.visible = true;
    while (nativeCourtsSmoothGroup.children.length > 0) {
      const ch = nativeCourtsSmoothGroup.children.pop();
      ch.traverse(o => { if (o.isMesh && !o.userData?.sharedProtoGeo) o.geometry?.dispose(); });
    }
    if (terrain && terrain.courts) {
      for (const c of terrain.courts) {
        if (c.hidden) continue;
        const cm = buildSmoothCourtMesh(c);
        if (cm) nativeCourtsSmoothGroup.add(cm);
        else if (c.useGroundTriangles) {
          // Sân sơn thẳng lên địa hình không có mesh riêng: đồ đạc bám cao độ mặt đất, không phải vật thể chọn/ủi
          const furniture = buildCourtFurniture(c, { roads, terrain, sampleY: (x, z) => sampleGroundSurfaceY(x, z) + 0.02 });
          if (furniture) {
            furniture.raycast = () => {};
            furniture.traverse(o => { o.raycast = () => {}; });
            nativeCourtsSmoothGroup.add(furniture);
          }
        }
      }
    }

    while (nativeWalkwaysGroup.children.length > 0) {
      const ch = nativeWalkwaysGroup.children.pop();
      ch.traverse(o => {
        if (o.isMesh) o.geometry?.dispose();
        if (o.userData?.sdfTexture) o.userData.sdfTexture.dispose();
      });
    }
    if (roads && roads.paths) {
      const allWalks = roads.paths.filter(
        p => !p.hidden && p.class === 1 && p.points && p.points.length >= 2
      );
      if (allWalks.length > 0) {
        const hqStair = terrain?.stairDefs?.find(s => s.id === 'HQ arrival stair');
        const hqStairClip = hqStair
          ? { cross: hqStair.cross, start: hqStair.start, end: hqStair.end, width: hqStair.width }
          : null;
        const walkSig = JSON.stringify({
          v: 'hq_elevation_stack_v4',
          w: allWalks.map(p => [p.id, p.width, p.points]),
          st: hqStairClip
        });
        const cachedSdf = cacheBundle?.walkSdf;
        let sdfNet = null;
        if (
          cachedSdf &&
          cachedSdf.walkSig === walkSig &&
          cachedSdf.sdfBytes?.length === 512 * 512 * 4 &&
          cachedSdf.pos?.length > 0 &&
          cachedSdf.idx?.length > 0
        ) {
          const sdfTexture = new T.DataTexture(new Uint8Array(cachedSdf.sdfBytes), 512, 512, T.RGBAFormat);
          sdfTexture.minFilter = T.LinearFilter;
          sdfTexture.magFilter = T.LinearFilter;
          sdfTexture.wrapS = T.ClampToEdgeWrapping;
          sdfTexture.wrapT = T.ClampToEdgeWrapping;
          sdfTexture.generateMipmaps = false;
          sdfTexture.flipY = false;
          sdfTexture.needsUpdate = true;
          const geometry = new T.BufferGeometry();
          geometry.setAttribute('position', new T.Float32BufferAttribute(new Float32Array(cachedSdf.pos), 3));
          geometry.setAttribute('normal', new T.Float32BufferAttribute(new Float32Array(cachedSdf.nor), 3));
          geometry.setAttribute('uv', new T.Float32BufferAttribute(new Float32Array(cachedSdf.uv), 2));
          geometry.setIndex(new T.BufferAttribute(new Uint32Array(cachedSdf.idx), 1));
          sdfNet = { geometry, sdfTexture, sdfRange: cachedSdf.sdfRange ?? 1.6 };
        } else {
          sdfNet = buildWalkwaySDFNetwork(allWalks, {
            // Bám sát địa hình thật 100% trên mọi sườn dốc (tuyệt đối không ép phẳng cứng vượt mép đồi gây bậc 90° bay lơ lửng!)
            sampleY: sampleGroundSurfaceY,
            sampleNormal: computeTerrainUpwardNormal,
            hqStairClip,
            plaza: { cx: 0, cz: 4.75, w: 18.6, d: 10.5, r: 1.35 },
            roadYOffset: 0.035,
            texSize: 512,
            filletK: 0.58,
            sdfRange: 1.6
          });
          if (sdfNet && cacheBundle?.fingerprint && sdfNet.sdfTexture?.image?.data) {
            const snapBytes = new Uint8Array(sdfNet.sdfTexture.image.data);
            const snapPos = new Float32Array(sdfNet.geometry.attributes.position.array);
            const snapNor = new Float32Array(sdfNet.geometry.attributes.normal.array);
            const snapUv = new Float32Array(sdfNet.geometry.attributes.uv.array);
            const snapIdx = new Uint32Array(sdfNet.geometry.index.array);
            const snapRange = sdfNet.sdfRange;
            setTimeout(() => {
              idbPutBlob(`walkSdf:${cacheBundle.fingerprint}`, {
                walkSig,
                sdfBytes: snapBytes,
                pos: snapPos,
                nor: snapNor,
                uv: snapUv,
                idx: snapIdx,
                sdfRange: snapRange
              });
            }, 300);
          }
        }
        if (sdfNet) {
          applyWalkwaySDFMaterial(roadMaterials.campusWalkSDF, sdfNet.sdfTexture, sdfNet.sdfRange, '#b3ac9a');
          const wm = new T.Mesh(sdfNet.geometry, roadMaterials.campusWalkSDF);
          wm.receiveShadow = true;
          wm.renderOrder = 2;
          wm.name = 'native_walk_sdf_network';
          wm.userData.isNativeWalkMesh = true;
          wm.userData.keepInArrivalZone = true;
          wm.userData.sdfTexture = sdfNet.sdfTexture;
          nativeWalkwaysGroup.add(wm);
        }
        // Custom walkways (road_yellow / road_walk) are visually merged into the SDF network;
        // keep their meshes as invisible hit-targets so selection/deletion/undo still work seamlessly.
        for (const r of customRoadsList) {
          if ((r.type === 'road_yellow' || r.type === 'road_walk') && r.mesh) {
            r.mesh.material = roadMaterials.invisibleWalkHit;
          }
        }
      }
    }
    rebuildCustomCarRoadsSDF();
  }

  function rebuildCustomCarRoadsSDF() {
    while (customCarRoadsSDFGroup.children.length > 0) {
      const ch = customCarRoadsSDFGroup.children.pop();
      ch.traverse(o => {
        if (o.isMesh) o.geometry?.dispose();
        if (o.userData?.sdfTexture) o.userData.sdfTexture.dispose();
      });
    }
    const carRoads = customRoadsList.filter(
      r => (r.type === 'road_asphalt' || r.type === 'road_car') && r.points && r.points.length >= 2
    );
    if (carRoads.length === 0) return;

    const referenceCurves = (roads?.paths || []).filter(
      p => !p.hidden && !p.isCustomRoad && p.class >= 2 && p.curve
    );
    const sdfNet = buildCarRoadSDFNetwork(carRoads, {
      referenceCurves,
      sampleY: sampleGroundSurfaceY,
      sampleNormal: computeTerrainUpwardNormal,
      roadYOffset: 0.088,
      sidewalkW: 0.95,
      texSize: 512,
      filletK: 1.55,
      sdfRange: 3.5
    });
    if (!sdfNet) return;

    applyCarRoadSDFMaterial(roadMaterials.carRoadSDF, sdfNet.sdfTexture, sdfNet.sdfRange, sdfNet.sidewalkW, {
      sidewalkColor: P?.colors?.walk || '#d8d3c5',
      curbColor: '#b3ac9a',
      markingColor: P?.colors?.roadMarking || '#efe7d1'
    });
    const cm = new T.Mesh(sdfNet.geometry, roadMaterials.carRoadSDF);
    cm.receiveShadow = true;
    cm.renderOrder = 3;
    cm.name = 'custom_car_roads_sdf_mesh';
    cm.userData.sdfTexture = sdfNet.sdfTexture;
    customCarRoadsSDFGroup.add(cm);

    // Keep individual custom car road meshes as invisible hit-targets so Editor selection/deletion/undo work
    for (const r of carRoads) {
      if (r.mesh) {
        r.mesh.material = roadMaterials.invisibleWalkHit;
        r.mesh.children.forEach(ch => {
          if (ch.name === 'road_lane_stripes') ch.visible = false;
        });
      }
    }
  }

  function rebuildTerrainSurfaces(opts = {}) {
    if (terrain && typeof terrain.rebuild === 'function' && roads && roads.paths) {
      for (const p of roads.paths) {
        if (p.points && p.points.length >= 2 && p.class === 1) {
          p.curve = new T.CatmullRomCurve3(
            p.points.map(pt => new T.Vector3(pt[0], 0, pt[1])),
            false,
            'centripetal'
          );
        }
      }
      terrain.rebuild(roads.paths);
    }
    onWalkwaysRebuilt?.();
    if (typeof reapplyNativeObjectOverrides === 'function') reapplyNativeObjectOverrides();
    rebuildNativeWalkwaysAndCourtsMeshes();
    if (!opts.isInitialBoot || editModeActive) {
      rebuildNativeSurfaceHandles();
      renderRoadsDynamicList();
    }
    if (!opts.isInitialBoot) {
      if (router && typeof router.rebuild === 'function' && roads && roads.paths) {
        router.rebuild(roads.paths, terrain.surfaceHeight || terrain.height);
      }
      if (network && typeof network.rebuild === 'function') {
        network.rebuild();
      }
    }
    if (typeof window.rebuildCirculationNetwork === 'function') {
      window.rebuildCirculationNetwork();
    }
    scene.traverse(o => {
      if (o.name === 'hq-arrival-stair-terrace' || o.parent?.name === 'hq-arrival-stair-terrace') {
        o.visible = false;
        o.parent?.remove(o);
      }
    });
  }

  function findNativeSurfaceAtPoint(x, z) {
    // 1. Check Yellow Walkways (roads.paths where class === 1)
    if (roads && roads.paths) {
      let bestWalk = null;
      let bestDist = Infinity;
      for (const p of roads.paths) {
        if (p.hidden || p.class !== 1 || !p.curve) continue;
        const steps = Math.max(12, Math.ceil(p.curve.getLength() * 2));
        for (let i = 0; i <= steps; i++) {
          const q = p.curve.getPointAt(i / steps);
          const d = Math.hypot(q.x - x, q.z - z);
          if (d <= (p.width || 2) / 2 + 0.55 && d < bestDist) {
            bestDist = d;
            bestWalk = p;
          }
        }
      }
      if (bestWalk && bestWalk.points && bestWalk.points.length > 0) {
        let nearestIdx = 0;
        let minPtDist = Infinity;
        bestWalk.points.forEach((pt, idx) => {
          const d = Math.hypot(pt[0] - x, pt[1] - z);
          if (d < minPtDist) {
            minPtDist = d;
            nearestIdx = idx;
          }
        });
        return { kind: 'walk', path: bestWalk, pointIndex: nearestIdx };
      }
    }

    // 2. Check Orange Court Boxes (terrain.courts)
    if (terrain && terrain.courts) {
      for (let i = terrain.courts.length - 1; i >= 0; i--) {
        const c = terrain.courts[i];
        if (c.hidden) continue;
        const rx = x - c.x, rz = z - c.z;
        const rot = c.rotY || 0;
        const cos = rot ? Math.cos(-rot) : 1, sin = rot ? Math.sin(-rot) : 0;
        const lx = rx * cos - rz * sin;
        const lz = rx * sin + rz * cos;
        if (Math.abs(lx) <= c.w / 2 + 0.3 && Math.abs(lz) <= c.d / 2 + 0.3) {
          return { kind: 'court', court: c };
        }
      }
    }
    return null;
  }

  function findHandleNearScreenPoint(clientX, clientY, maxPixelDist = 28) {
    if (!nativeHandlesGroup || !nativeHandlesGroup.visible) return null;
    const rect = renderer.domElement.getBoundingClientRect();
    let best = null;
    let bestDist = maxPixelDist;

    // 1. Check all yellow spheres first (highest priority)
    nativeHandlesGroup.traverse(obj => {
      if (obj.userData?.isNativeWalkHandle && obj.userData?.walkRef) {
        const p3 = obj.position.clone().project(camera);
        if (p3.z >= -1 && p3.z <= 1) {
          const sx = ((p3.x + 1) / 2) * rect.width + rect.left;
          const sy = ((-p3.y + 1) / 2) * rect.height + rect.top;
          const dist = Math.hypot(clientX - sx, clientY - sy);
          if (dist < bestDist) {
            bestDist = dist;
            best = {
              kind: 'walk',
              walkRef: obj.userData.walkRef,
              pointIndex: obj.userData.pointIndex
            };
          }
        }
      }
    });

    if (best) return best;

    // 2. Check orange court center box handles
    nativeHandlesGroup.traverse(obj => {
      if (obj.userData?.isNativeCourtHandle && obj.userData?.courtRef && obj.isMesh && obj.geometry?.type === 'BoxGeometry') {
        const p3 = new T.Vector3();
        obj.getWorldPosition(p3);
        p3.project(camera);
        if (p3.z >= -1 && p3.z <= 1) {
          const sx = ((p3.x + 1) / 2) * rect.width + rect.left;
          const sy = ((-p3.y + 1) / 2) * rect.height + rect.top;
          const dist = Math.hypot(clientX - sx, clientY - sy);
          if (dist < bestDist) {
            bestDist = dist;
            best = {
              kind: 'court',
              courtRef: obj.userData.courtRef
            };
          }
        }
      }
    });

    return best;
  }

  function rebuildNativeSurfaceHandles() {
    while (nativeHandlesGroup.children.length > 0) {
      const ch = nativeHandlesGroup.children.pop();
      ch.traverse(c => {
        if (c.geometry) c.geometry.dispose();
        if (c.material) c.material.dispose();
      });
    }

    // 1. Build 3D frames & center handles for all active Orange Courts (terrain.courts)
    if (terrain && terrain.courts) {
      for (const c of terrain.courts) {
        if (c.hidden) continue;
        const isSel = selectedNativeCourt === c;
        const cy = terrain.height(c.x, c.z) + 0.16;
        const grp = new T.Group();
        grp.position.set(c.x, cy, c.z);
        grp.rotation.y = c.rotY || 0;

        // Clickable semi-transparent orange pad
        const padGeo = new T.PlaneGeometry(c.w, c.d);
        padGeo.rotateX(-Math.PI / 2);
        const padMat = new T.MeshBasicMaterial({
          color: isSel ? 0xfbbf24 : 0xf97316,
          transparent: true,
          opacity: isSel ? 0.32 : 0.14,
          side: T.DoubleSide,
          depthWrite: false
        });
        const padMesh = new T.Mesh(padGeo, padMat);
        padMesh.userData.isNativeCourtHandle = true;
        padMesh.userData.courtRef = c;
        grp.add(padMesh);

        // Crisp border outline (disable raycasting on lines so they never intercept clicks)
        const hw = c.w / 2, hd = c.d / 2;
        const bPts = [
          new T.Vector3(-hw, 0.04, -hd),
          new T.Vector3(hw, 0.04, -hd),
          new T.Vector3(hw, 0.04, hd),
          new T.Vector3(-hw, 0.04, hd),
          new T.Vector3(-hw, 0.04, -hd)
        ];
        const bGeo = new T.BufferGeometry().setFromPoints(bPts);
        const bMat = new T.LineBasicMaterial({ color: isSel ? 0xffffff : 0xfed7aa, depthWrite: false });
        const bLine = new T.Line(bGeo, bMat);
        bLine.raycast = () => {};
        grp.add(bLine);

        // Center Orange Box Handle - 50% smaller (0.55m x 0.30m x 0.55m)
        const centerGeo = new T.BoxGeometry(0.55, 0.30, 0.55);
        const centerMat = new T.MeshBasicMaterial({ color: isSel ? 0x10b981 : 0xea580c });
        const centerHandle = new T.Mesh(centerGeo, centerMat);
        centerHandle.position.y = 0.2;
        centerHandle.userData.isNativeCourtHandle = true;
        centerHandle.userData.courtRef = c;
        grp.add(centerHandle);

        grp.userData.isNativeCourtHandle = true;
        grp.userData.courtRef = c;
        nativeHandlesGroup.add(grp);
      }
    }

    // 2. Build Yellow Sphere Handles & guide lines for all active Yellow Walkways (roads.paths where class === 1)
    if (roads && roads.paths) {
      for (const p of roads.paths) {
        if (p.hidden || p.class !== 1 || !p.points || p.points.length < 2) continue;
        const isWalkSel = selectedNativeWalk && selectedNativeWalk.path === p;

        // Guide line (disable raycasting on guide line)
        const linePts = p.points.map(pt => new T.Vector3(pt[0], terrain.height(pt[0], pt[1]) + 0.22, pt[1]));
        const lGeo = new T.BufferGeometry().setFromPoints(linePts);
        const lMat = new T.LineBasicMaterial({ color: isWalkSel ? 0xffffff : 0xfde047, depthWrite: false });
        const guideLine = new T.Line(lGeo, lMat);
        guideLine.raycast = () => {};
        nativeHandlesGroup.add(guideLine);

        // Control point spheres - 50% SMALLER (radius 0.32m, selected 0.45m - fits cleanly inside 1m grid cell!)
        p.points.forEach((pt, idx) => {
          // If this is a building door connector, skip index 0 (the anchor inside the building door) so rooftop is not cluttered
          if (p.id && p.id.startsWith('door:') && idx === 0) return;

          const isPtSel = isWalkSel && selectedNativeWalk.pointIndex === idx;
          const spRadius = isPtSel ? 0.45 : 0.32;
          const spGeo = new T.SphereGeometry(spRadius, 16, 16);
          const spMat = new T.MeshBasicMaterial({ color: isPtSel ? 0x10b981 : 0xfacc15, depthTest: false });
          const sp = new T.Mesh(spGeo, spMat);
          const handleBaseY = (typeof sampleGroundSurfaceY === 'function') ? sampleGroundSurfaceY(pt[0], pt[1]) : terrain.height(pt[0], pt[1]);
          sp.position.set(pt[0], handleBaseY + 0.45, pt[1]);
          sp.renderOrder = 9999;
          sp.userData.isNativeWalkHandle = true;
          sp.userData.walkRef = p;
          sp.userData.pointIndex = idx;
          nativeHandlesGroup.add(sp);
        });
      }
    }

    // 3. Build Blue/Cyan Sphere Handles & guide lines for all Asphalt Access Roads (plan.accessRoads — nối các quận)
    const accessRoads = window.__ANPHIM_DISTRICTS__?.getAccessRoads?.() || [];
    for (const road of accessRoads) {
      if (!road.points || road.points.length < 2) continue;
      road.__isAccessRoad = true;
      const isRoadSel = selectedNativeWalk && selectedNativeWalk.path === road;

      const linePts = road.points.map(pt => {
        const py = pt.length >= 3 ? pt[2] : terrain.height(pt[0], pt[1]);
        return new T.Vector3(pt[0], py + 0.32, pt[1]);
      });
      const lGeo = new T.BufferGeometry().setFromPoints(linePts);
      const lMat = new T.LineBasicMaterial({ color: isRoadSel ? 0xffffff : 0x38bdf8, depthWrite: false });
      const guideLine = new T.Line(lGeo, lMat);
      guideLine.raycast = () => {};
      nativeHandlesGroup.add(guideLine);

      road.points.forEach((pt, idx) => {
        const isPtSel = isRoadSel && selectedNativeWalk.pointIndex === idx;
        const spRadius = isPtSel ? 0.85 : 0.62;
        const spGeo = new T.SphereGeometry(spRadius, 16, 16);
        const spMat = new T.MeshBasicMaterial({ color: isPtSel ? 0x10b981 : 0x0ea5e9, depthTest: false });
        const sp = new T.Mesh(spGeo, spMat);
        const baseY = pt.length >= 3 ? pt[2] : terrain.height(pt[0], pt[1]);
        sp.position.set(pt[0], baseY + 0.65, pt[1]);
        sp.renderOrder = 9999;
        sp.userData.isNativeWalkHandle = true;
        sp.userData.walkRef = road;
        sp.userData.pointIndex = idx;
        nativeHandlesGroup.add(sp);
      });
    }

    // 4. Build Purple Sphere Handles & guide lines for all District Internal Roads (kéo đường là nhà tự chạy theo!)
    const districtRoads = getEditableDistrictRoads({syncPoints: true});
    for (const road of districtRoads) {
      if (!road.points || road.points.length < 2) continue;
      const isRoadSel = selectedNativeWalk && selectedNativeWalk.path === road;

      const linePts = road.points.map(pt => {
        const py = pt.length >= 3 ? pt[2] : terrain.height(pt[0], pt[1]);
        return new T.Vector3(pt[0], py + 0.35, pt[1]);
      });
      const lGeo = new T.BufferGeometry().setFromPoints(linePts);
      const lMat = new T.LineBasicMaterial({ color: isRoadSel ? 0xffffff : 0xa855f7, depthWrite: false });
      const guideLine = new T.Line(lGeo, lMat);
      guideLine.raycast = () => {};
      nativeHandlesGroup.add(guideLine);

      road.points.forEach((pt, idx) => {
        const isPtSel = isRoadSel && selectedNativeWalk.pointIndex === idx;
        const isLinked = findConnectedRoadNodes(road, idx, 0.45).length > 0;
        const spRadius = isPtSel ? 0.92 : (isLinked ? 0.8 : 0.66);
        const spGeo = new T.SphereGeometry(spRadius, 16, 16);
        const spMat = new T.MeshBasicMaterial({
          color: isPtSel ? 0x10b981 : (isLinked ? 0xf59e0b : 0x8b5cf6),
          depthTest: false
        });
        const sp = new T.Mesh(spGeo, spMat);
        const baseY = pt.length >= 3 ? pt[2] : terrain.height(pt[0], pt[1]);
        sp.position.set(pt[0], baseY + 0.68, pt[1]);
        sp.renderOrder = 9999;
        sp.userData.isNativeWalkHandle = true;
        sp.userData.walkRef = road;
        sp.userData.pointIndex = idx;
        nativeHandlesGroup.add(sp);
      });
    }
  }

  function syncNativeSurfaceUI() {
    const statusEl = document.querySelector('#native-target-status');
    const courtBox = document.querySelector('#native-court-controls');
    const walkBox = document.querySelector('#native-walk-controls');

    if (selectedNativeCourt) {
      const c = selectedNativeCourt;
      if (statusEl) {
        statusEl.innerHTML = `🟠 Đang chọn Hộp Cam: <b>${c.id}</b> [${c.x.toFixed(1)}, ${c.z.toFixed(1)}]`;
      }
      if (courtBox) courtBox.hidden = false;
      if (walkBox) walkBox.hidden = true;

      const lblW = document.querySelector('#lbl-court-w');
      const rngW = document.querySelector('#rng-court-w');
      const inpW = document.querySelector('#inp-court-w');
      if (lblW) lblW.textContent = `${Number(c.w).toFixed(1)}m`;
      if (rngW && document.activeElement !== rngW) rngW.value = c.w;
      if (inpW && document.activeElement !== inpW) inpW.value = c.w;

      const lblD = document.querySelector('#lbl-court-d');
      const rngD = document.querySelector('#rng-court-d');
      const inpD = document.querySelector('#inp-court-d');
      if (lblD) lblD.textContent = `${Number(c.d).toFixed(1)}m`;
      if (rngD && document.activeElement !== rngD) rngD.value = c.d;
      if (inpD && document.activeElement !== inpD) inpD.value = c.d;

      const lblR = document.querySelector('#lbl-court-r');
      const rngR = document.querySelector('#rng-court-r');
      const cr = c.r !== undefined ? c.r : 1.5;
      if (lblR) lblR.textContent = `${Number(cr).toFixed(1)}m`;
      if (rngR && document.activeElement !== rngR) rngR.value = cr;

      const lblRot = document.querySelector('#lbl-court-rot');
      const deg = Math.round(((c.rotY || 0) * 180) / Math.PI) % 360;
      if (lblRot) lblRot.textContent = `${deg}°`;
    } else if (selectedNativeWalk) {
      const { path, pointIndex } = selectedNativeWalk;
      const pt = path.points[pointIndex] || [0, 0];
      const linkedNodes = findConnectedRoadNodes(path, pointIndex, 0.45);
      const detachBtn = document.querySelector('#btn-walk-detach');
      if (detachBtn) detachBtn.hidden = linkedNodes.length === 0;
      const snapTag = selectedNativeWalk._snappedLabel ? ` · 🧲 <b>Đã dính vào ${selectedNativeWalk._snappedLabel}</b>` : (linkedNodes.length ? ` · 🔗 <b>Đang dính nối (${linkedNodes.length})</b>` : '');
      if (statusEl) {
        if (path.__isDistrictRoad) {
          statusEl.innerHTML = `🟣 Đường Nội Khu Quận <b>${path.label || path.id}</b> (Mốc #${pointIndex + 1}/${path.points.length}: [${pt[0].toFixed(1)}, ${pt[1].toFixed(1)}])${snapTag} — <i>Kéo là nhà tự chạy theo!</i>`;
        } else if (path.__isAccessRoad) {
          statusEl.innerHTML = `🔵 Đường Nhựa Nối Quận: <b>${path.id}</b> (Mốc #${pointIndex + 1}/${path.points.length}: [${pt[0].toFixed(1)}, ${pt[1].toFixed(1)}])${snapTag}`;
        } else {
          statusEl.innerHTML = `🟡 Đường Đi Bộ: <b>${path.id}</b> (Mốc #${pointIndex + 1}: [${pt[0].toFixed(1)}, ${pt[1].toFixed(1)}])${snapTag}`;
        }
      }
      if (courtBox) courtBox.hidden = true;
      if (walkBox) walkBox.hidden = false;

      const lblW = document.querySelector('#lbl-walk-w');
      const rngW = document.querySelector('#rng-walk-w');
      const w = path.width || 2.0;
      if (lblW) lblW.textContent = `${Number(w).toFixed(1)}m`;
      if (rngW && document.activeElement !== rngW) rngW.value = w;
    } else {
      if (statusEl) {
        statusEl.innerHTML = '👉 Click <b>Nút xanh (🔵 Đường nối)</b>, <b>Nút tím (🟣 Đường trong quận — kéo là nhà tự chạy theo)</b>, <b>Nút vàng (🟡 Đường đi bộ)</b> hoặc <b>Hộp cam (🟠 Sân)</b> để chỉnh!';
      }
      if (courtBox) courtBox.hidden = true;
      if (walkBox) walkBox.hidden = true;
    }
  }

  function selectNativeCourt(courtObj) {
    setTimeout(updateSelectTargetInfoUI, 10);
    if (!courtObj) return null;
    selectedNativeCourt = courtObj;
    selectedNativeWalk = null;

    nativeProxyObj.position.set(courtObj.x, terrain.height(courtObj.x, courtObj.z) + 0.2, courtObj.z);
    nativeProxyObj.rotation.set(0, courtObj.rotY || 0, 0);
    nativeProxyObj.userData.isNativeCourtProxy = true;
    nativeProxyObj.userData.isNativeWalkPointProxy = false;

    selectedObject = nativeProxyObj;
    transformControls.attach(nativeProxyObj);
    transformControls.setMode('translate');
    transformControls.showX = true;
    transformControls.showZ = true;
    transformControls.showY = false;
    helper.visible = true;

    nativeHandlesGroup.visible = true;
    rebuildNativeSurfaceHandles();
    syncNativeSurfaceUI();
    showToast(`🟠 Đã chọn Hộp màu cam: ${courtObj.id} (Kéo mũi tên Đỏ/Xanh để dời vị trí!)`, '#ea580c');
    return courtObj;
  }

  function selectNativeWalkPoint(walkPath, pointIndex = 0) {
    if (!walkPath || !walkPath.points || !walkPath.points[pointIndex]) return null;
    selectedNativeWalk = { path: walkPath, pointIndex };
    selectedNativeCourt = null;

    const pt = walkPath.points[pointIndex];
    nativeProxyObj.position.set(pt[0], nativeWalkProxyHeight(walkPath, pt), pt[1]);
    nativeProxyObj.rotation.set(0, 0, 0);
    nativeProxyObj.userData.isNativeCourtProxy = false;
    nativeProxyObj.userData.isNativeWalkPointProxy = true;

    selectedObject = nativeProxyObj;
    transformControls.attach(nativeProxyObj);
    transformControls.setMode('translate');
    const isBridgeNode = isAccessRoadBridgeNode(walkPath, pointIndex);
    transformControls.showX = !isBridgeNode;
    transformControls.showZ = !isBridgeNode;
    transformControls.showY = false;
    helper.visible = true;

    nativeHandlesGroup.visible = true;
    rebuildNativeSurfaceHandles();
    syncNativeSurfaceUI();
    if (isBridgeNode) showToast('🛣️ Không thể di chuyển mốc trên mặt cầu!', '#d97706');
    else showToast(`🟡 Đã chọn Mốc #${pointIndex + 1} của Đường vàng (${walkPath.id}) — Kéo mũi tên để uốn đường!`, '#ca8a04');
    return selectedNativeWalk;
  }

  function addRoadControlPoint(point) {
    // Use smooth exact coordinates in curved road mode so closely-spaced clicks never collapse onto the same grid corner
    // Always snap road control points / nodes to the exact center of 1m grid cell
    const snapX = Math.floor(point.x) + 0.5;
    const snapZ = Math.floor(point.z) + 0.5;
    const pt = [snapX, snapZ];
    if (currentRoadPoints.length > 0) {
      const prev = currentRoadPoints[currentRoadPoints.length - 1];
      if (Math.hypot(pt[0] - prev[0], pt[1] - prev[1]) < 0.35) {
        return prev;
      }
    }
    currentRoadPoints.push(pt);

    const handleGeo = new T.SphereGeometry(0.48, 14, 14);
    const isYellow = activeRoadType === 'road_yellow' || activeRoadType === 'road_walk';
    const handleMat = new T.MeshBasicMaterial({ color: isYellow ? 0xfacc15 : 0x0284c7 });
    const handle = new T.Mesh(handleGeo, handleMat);
    handle.position.set(pt[0], sampleGroundSurfaceY(pt[0], pt[1]) + 0.45, pt[1]);
    handle.userData.isRoadHandle = true;
    handle.userData.pointIndex = currentRoadPoints.length - 1;
    scene.add(handle);
    currentControlHandles.push(handle);
    clickable.push(handle);

    rebuildCurrentRoadPreview();
    const ptCountEl = document.querySelector('#road-points-count');
    if (ptCountEl) {
      ptCountEl.innerHTML = `📍 Đã chấm <b>${currentRoadPoints.length} điểm</b>. Click tiếp để uốn đường, hoặc bấm 'Hoàn tất' (Enter)!`;
    }
    const btnFinish = document.querySelector('#btn-finish-road');
    if (btnFinish) {
      btnFinish.textContent = `✅ Hoàn tất (${currentRoadPoints.length} điểm) [Enter]`;
    }
    return pt;
  }

  function undoLastRoadPoint() {
    if (currentRoadPoints.length === 0) {
      showToast('Không còn điểm mốc nào để lùi!', '#64748b');
      return false;
    }
    currentRoadPoints.pop();
    const lastHandle = currentControlHandles.pop();
    if (lastHandle) {
      scene.remove(lastHandle);
      const idx = clickable.indexOf(lastHandle);
      if (idx > -1) clickable.splice(idx, 1);
    }
    rebuildCurrentRoadPreview();
    const ptCountEl = document.querySelector('#road-points-count');
    if (ptCountEl) {
      ptCountEl.innerHTML = currentRoadPoints.length > 0
        ? `📍 Đã lùi 1 điểm (còn <b>${currentRoadPoints.length} điểm</b>). Click tiếp hoặc bấm Hoàn tất!`
        : '• Đã xóa hết điểm. Click xuống đất để chấm điểm bắt đầu đường cong!';
    }
    const btnFinish = document.querySelector('#btn-finish-road');
    if (btnFinish) {
      btnFinish.textContent = currentRoadPoints.length > 0
        ? `✅ Hoàn tất (${currentRoadPoints.length} điểm) [Enter]`
        : '✅ Hoàn tất [Enter]';
    }
    showToast('↩️ Đã lùi 1 điểm vẽ đường cong', '#0284c7');
    return true;
  }

  // Lọc điểm trùng và tách polyline tại các khúc quay đầu gấp: dùng chung cho mesh mặt đường và vạch kẻ đường
  function splitRoadChains(points) {
    if (!points || points.length < 2) return null;
    // 1. Deduplicate consecutive points
    const cleanPts = [points[0]];
    for (let i = 1; i < points.length; i++) {
      const prev = cleanPts[cleanPts.length - 1];
      if (Math.hypot(points[i][0] - prev[0], points[i][1] - prev[1]) >= 0.12) {
        cleanPts.push(points[i]);
      }
    }
    if (cleanPts.length < 2) return null;

    // 2. Split polyline at sharp hairpin reversals (dot < -0.30)
    const rawChains = [];
    let currentChain = [cleanPts[0]];
    for (let i = 1; i < cleanPts.length; i++) {
      currentChain.push(cleanPts[i]);
      if (i < cleanPts.length - 1) {
        const p0 = cleanPts[i - 1];
        const p1 = cleanPts[i];
        const p2 = cleanPts[i + 1];
        const dx1 = p1[0] - p0[0], dz1 = p1[1] - p0[1];
        const dx2 = p2[0] - p1[0], dz2 = p2[1] - p1[1];
        const l1 = Math.hypot(dx1, dz1) || 1;
        const l2 = Math.hypot(dx2, dz2) || 1;
        const dot = (dx1 * dx2 + dz1 * dz2) / (l1 * l2);
        if (dot < -0.30) {
          rawChains.push(currentChain);
          currentChain = [cleanPts[i]];
        }
      }
    }
    if (currentChain.length >= 2) rawChains.push(currentChain);
    if (rawChains.length === 0) return null;
    return { cleanPts, rawChains };

  }

    // Seamless rounded end cap for walkway ribbon
    // =========================================================================
  // ULTRA-CLEAN SINGLE-MESH ROAD & WALKWAY GENERATOR (ZERO-Z-FIGHTING)
  // - 1 single BufferGeometry with vertex colors
  // - 100% CCW upward normals: Tri 1 (p00, p01, p10), Tri 2 (p01, p11, p10)
  // - Crisp borders with shared edge coordinates (zero gap, zero tearing)
  // - Zero brown spots / zero overlapping disks or rings
  // =========================================================================
  function generateRoadMesh(points, width, type = 'road_yellow', options = {}) {
    if (!points || points.length < 2) return null;
    const isYellowWalk = type === 'road_yellow' || type === 'road_walk';

    const chains = splitRoadChains(points);
    if (!chains) return null;
    const { cleanPts, rawChains } = chains;

    // 3. Setup styling and dimensions
    const roadW = Math.max(0.6, width || 2.0);
    const halfW = roadW / 2;
    const walkHash = options.walkId
      ? [...options.walkId].reduce((a, c) => (a * 31 + c.charCodeAt(0)) | 0, 0)
      : 0;
    const roadYOffset = 0.080 + (isYellowWalk ? (Math.abs(walkHash) % 5) * 0.0015 : 0); // Safe elevation + tiny per-walk offset to eliminate T-junction z-fighting

    const positions = [];
    const normals = [];
    const uvs = [];
    const indices = [];

    const stripePositions = [];
    const stripeNormals = [];
    const stripeIndices = [];

    const cols = 4; // 4 lateral segments across width for smooth terrain drape
    const hqStair = ['walk:commons-ring', 'walk:HQ-entrance-axis'].includes(options.walkId) &&
      terrain.stairDefs.find(s => s.id === 'HQ arrival stair');
    const hqLandingEdge = hqStair && L.roadPlan.arrival.dropoffXZ[1] - L.roadPlan.arrival.width / 2;

    for (const rawChain of rawChains) {
      let chain = rawChain;
      const isClosedLoop = rawChain.length >= 3 &&
        Math.hypot(rawChain[0][0] - rawChain[rawChain.length - 1][0], rawChain[0][1] - rawChain[rawChain.length - 1][1]) < 0.8;
      if (isYellowWalk && options.isNativeWalk && options.walkId !== 'walk:commons-ring' && !isClosedLoop && rawChain.length >= 2) {
        chain = rawChain.map(p => [p[0], p[1]]);
        const ext = 0.50;
        const dxS = chain[0][0] - chain[1][0];
        const dzS = chain[0][1] - chain[1][1];
        const lenS = Math.hypot(dxS, dzS);
        if (lenS > 1e-4) {
          chain[0] = [chain[0][0] + (dxS / lenS) * ext, chain[0][1] + (dzS / lenS) * ext];
        }
        const nLast = chain.length - 1;
        const dxE = chain[nLast][0] - chain[nLast - 1][0];
        const dzE = chain[nLast][1] - chain[nLast - 1][1];
        const lenE = Math.hypot(dxE, dzE);
        if (lenE > 1e-4) {
          chain[nLast] = [chain[nLast][0] + (dxE / lenE) * ext, chain[nLast][1] + (dzE / lenE) * ext];
        }
      }
      const curvePoints = chain.map(p => new T.Vector3(p[0], 0, p[1]));
      const curve = new T.CatmullRomCurve3(curvePoints, false, 'centripetal');
      const totalLen = curve.getLength();
      if (totalLen < 0.12) continue;

      const segments = Math.max(24, Math.ceil(totalLen / 0.16));

      const centerPts = [];
      const rawTangents = [];
      for (let i = 0; i <= segments; i++) {
        const u = i / segments;
        centerPts.push(curve.getPointAt(u));
        const t = curve.getTangentAt(u);
        t.y = 0;
        if (t.lengthSq() < 1e-6) t.set(0, 0, 1);
        else t.normalize();
        rawTangents.push(t);
      }

      const accLens = [0];
      for (let i = 1; i <= segments; i++) {
        accLens.push(accLens[i - 1] + centerPts[i].distanceTo(centerPts[i - 1]));
      }

      // 5-point moving average smoothing for silky tangents
      const smoothTangents = [];
      for (let i = 0; i <= segments; i++) {
        const sum = new T.Vector3();
        for (let k = -2; k <= 2; k++) {
          const idx = Math.max(0, Math.min(segments, i + k));
          sum.add(rawTangents[idx]);
        }
        if (sum.lengthSq() < 1e-6) sum.copy(rawTangents[i]);
        else sum.normalize();
        smoothTangents.push(sum);
      }

      const baseVertex = positions.length / 3;

      for (let i = 0; i <= segments; i++) {
        const pt = centerPts[i];
        const tan = smoothTangents[i];
        const norm = new T.Vector3(-tan.z, 0, tan.x).normalize();

        for (let j = 0; j <= cols; j++) {
          const frac = j / cols;
          const w = -halfW + roadW * frac;
          const vx = pt.x + norm.x * w;
          const vz = pt.z + norm.z * w;
          const vy = sampleGroundSurfaceY(vx, vz) + roadYOffset;
          positions.push(vx, vy, vz);
          const [nx, ny, nz] = computeTerrainUpwardNormal(vx, vz);
          normals.push(nx, ny, nz);
          uvs.push(frac, accLens[i]);
        }
      }

      for (let i = 0; i < segments; i++) {
        const row0 = baseVertex + i * (cols + 1);
        const row1 = baseVertex + (i + 1) * (cols + 1);
        for (let j = 0; j < cols; j++) {
          const p00 = row0 + j;
          const p01 = row0 + j + 1;
          const p10 = row1 + j;
          const p11 = row1 + j + 1;
          if (isYellowWalk || hqStair) {
            const x = (positions[p00 * 3] + positions[p11 * 3]) / 2;
            const z = (positions[p00 * 3 + 2] + positions[p11 * 3 + 2]) / 2;
            if (hqStair && Math.abs(x - hqStair.cross) < hqStair.width / 2 && z >= hqStair.start && z <= hqLandingEdge) continue;
            // Cắt bỏ hoàn toàn mặt đường lát lọt vào gầm chân đế AN PHIM HQ để không bao giờ đội/lẹm mép đá đế!
            if (isYellowWalk && Math.abs(x) < 12.2 && z > -14.5 && z < 5.65) continue;
          }
          // CCW upward normal winding:
          indices.push(p00, p01, p10);
          indices.push(p01, p11, p10);
        }
      }

      // (End-caps removed: native walkways now use Cities: Skylines Planar Graph + Fillet Junctions)

      // Asphalt center dashed stripe
      if (type === 'road_asphalt' || type === 'road_car') {
        const stripeBase = stripePositions.length / 3;
        const stripeW = 0.10;
        for (let i = 0; i <= segments; i++) {
          const pt = centerPts[i];
          const tan = smoothTangents[i];
          const norm = new T.Vector3(-tan.z, 0, tan.x).normalize();

          const sRight = pt.clone().addScaledVector(norm, -stripeW);
          const sLeft = pt.clone().addScaledVector(norm, stripeW);
          const yR = sampleGroundSurfaceY(sRight.x, sRight.z) + roadYOffset + 0.008;
          const yL = sampleGroundSurfaceY(sLeft.x, sLeft.z) + roadYOffset + 0.008;

          stripePositions.push(sRight.x, yR, sRight.z);
          stripePositions.push(sLeft.x, yL, sLeft.z);
          const [nx, ny, nz] = computeTerrainUpwardNormal(pt.x, pt.z);
          stripeNormals.push(nx, ny, nz, nx, ny, nz);

          if (i < segments) {
            const b = stripeBase + i * 2;
            stripeIndices.push(b, b + 1, b + 2);
            stripeIndices.push(b + 1, b + 3, b + 2);
          }
        }
      }
    }

    if (indices.length === 0) return null;

    const geo = new T.BufferGeometry();
    geo.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
    geo.setAttribute('normal', new T.Float32BufferAttribute(normals, 3));
    geo.setAttribute('uv', new T.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);

    // Select rich, warm, authentic campus material directly (No vertex-color washing out!)
    let mat = roadMaterials.campusYellow;
    if (isYellowWalk) mat = roadMaterials.campusWalkRibbon || roadMaterials.campusYellow;
    else if (type === 'road_orange') mat = roadMaterials.campusOrange;
    else if (type === 'road_asphalt' || type === 'road_car') mat = roadMaterials.asphalt;
    else if (type === 'road_concrete') mat = roadMaterials.concrete;
    else if (type === 'road_brick') mat = roadMaterials.brickTerracotta;
    else if (type === 'plaza_park') mat = roadMaterials.plazaGranite;

    const mesh = new T.Mesh(geo, mat);
    mesh.receiveShadow = true;
    mesh.renderOrder = 2; // Render above terrain (0) and borders (1)
    mesh.name = 'custom_road_' + Date.now();
    mesh.userData.roadPoints = cleanPts;
    mesh.userData.roadType = type;
    mesh.userData.roadWidth = width;

    if ((type === 'road_asphalt' || type === 'road_car') && stripeIndices.length > 0) {
      const sGeo = new T.BufferGeometry();
      sGeo.setAttribute('position', new T.Float32BufferAttribute(stripePositions, 3));
      sGeo.setAttribute('normal', new T.Float32BufferAttribute(stripeNormals, 3));
      sGeo.setIndex(stripeIndices);
      const stripeMesh = new T.Mesh(sGeo, roadMaterials.roadMarking || roadMaterials.asphaltStripe);
      stripeMesh.receiveShadow = true;
      stripeMesh.renderOrder = 4; // Render above road base (2)
      stripeMesh.name = 'road_lane_stripes';
      mesh.add(stripeMesh);
    }

    return mesh;
  }

  function rebuildCurrentRoadPreview() {
    if (currentRoadMesh) {
      roadsGroup.remove(currentRoadMesh);
      currentRoadMesh.geometry?.dispose();
      currentRoadMesh = null;
    }

    if (currentRoadPoints.length < 2) return;

    const width = ROAD_WIDTH_PRESETS[activeRoadType] || customRoadWidth || 2.0;
    currentRoadMesh = generateRoadMesh(currentRoadPoints, width, activeRoadType);
    if (currentRoadMesh) {
      roadsGroup.add(currentRoadMesh);
    }
  }

  function finishCurrentRoad() {
    if (currentRoadPoints.length < 2) {
      alert('Cần ít nhất 2 điểm để tạo đường!');
      return null;
    }

    const roadWidth = ROAD_WIDTH_PRESETS[activeRoadType] || customRoadWidth || 2.0;
    const ptsCopy = currentRoadPoints.map(p => [p[0], p[1]]);
    const roadRecord = {
      id: `road_${Date.now()}`,
      name: (activeRoadType === 'road_asphalt' || activeRoadType === 'road_car') ? 'Đường xe chạy' : 'Đường đi bộ vàng',
      type: activeRoadType,
      width: roadWidth,
      points: ptsCopy,
      mesh: currentRoadMesh
    };
    customRoadsList.push(roadRecord);

    // Also register in roads.paths (marked isCustomRoad: true so nativeWalkwaysGroup doesn't duplicate it)
    if (roads && roads.paths && ptsCopy.length >= 2) {
      const curve = new T.CatmullRomCurve3(ptsCopy.map(p => new T.Vector3(p[0], 0, p[1])), false, 'centripetal');
      const matKind = (activeRoadType === 'road_asphalt' || activeRoadType === 'road_car') ? 1
        : (activeRoadType === 'road_orange' || activeRoadType === 'road_brick') ? 3
        : (activeRoadType === 'plaza_park' || activeRoadType === 'road_concrete') ? 4 : 2;
      roads.paths.push({
        id: roadRecord.id,
        points: ptsCopy,
        width: roadWidth,
        class: matKind === 2 ? 1 : 2,
        materialKind: matKind,
        isCustomRoad: true,
        hidden: false,
        curve
      });
      terrain.rebuild(roads.paths);
      if (matKind === 2) rebuildNativeWalkwaysAndCourtsMeshes();
      else if (matKind === 1) rebuildCustomCarRoadsSDF();
    }

    for (const h of currentControlHandles) {
      scene.remove(h);
      const idx = clickable.indexOf(h);
      if (idx > -1) clickable.splice(idx, 1);
    }
    currentControlHandles = [];
    currentRoadPoints = [];
    currentRoadMesh = null;

    // The path registered in roads.paths goes with the road on undo / redo, as in deleteCustomRoad
    const createdPath = roads?.paths?.find(p => p.id === roadRecord.id) || null;
    const setCreatedPath = attached => {
      if (!createdPath) return;
      const pIdx = roads.paths.indexOf(createdPath);
      if (attached && pIdx === -1) roads.paths.push(createdPath);
      else if (!attached && pIdx > -1) roads.paths.splice(pIdx, 1);
      else return;
      terrain.rebuild(roads.paths);
      if (createdPath.class === 1) rebuildNativeWalkwaysAndCourtsMeshes();
      else rebuildCustomCarRoadsSDF();
    };
    pushUndo({
      type: 'road_create',
      paths: createdPath ? [createdPath] : [],
      undo: () => {
        const rIdx = customRoadsList.findIndex(r => r.id === roadRecord.id);
        if (rIdx > -1) {
          const r = customRoadsList.splice(rIdx, 1)[0];
          if (r.mesh) roadsGroup.remove(r.mesh);
        }
        setCreatedPath(false);
        updateHierarchyUI();
        renderRoadsDynamicList();
        saveStudioState();
      },
      redo: () => {
        if (roadRecord.mesh) roadsGroup.add(roadRecord.mesh);
        if (!customRoadsList.includes(roadRecord)) customRoadsList.push(roadRecord);
        setCreatedPath(true);
        updateHierarchyUI();
        renderRoadsDynamicList();
        saveStudioState();
      }
    });

    if (roadRecord.mesh) {
      roadRecord.mesh.userData.isCustomRoad = true;
      roadRecord.mesh.userData.roadId = roadRecord.id;
      clickable.push(roadRecord.mesh);
    }
    const ptCountEl = document.querySelector('#road-points-count');
    if (ptCountEl) ptCountEl.textContent = '• Đã hoàn tất! Click xuống đất để vẽ tuyến đường tiếp theo.';
    const btnFinish = document.querySelector('#btn-finish-road');
    if (btnFinish) btnFinish.textContent = '✅ Hoàn tất đường [Enter]';
    selectCustomRoad(roadRecord.id);
    renderRoadsDynamicList();
    showToast('✅ Đã tạo xong đường!', '#059669');
    updateHierarchyUI();
    return roadRecord;
  }

  function refreshAllRoadsOnTerrainChange() {
    for (const [key, entry] of gridRoadsMap) {
      refreshGridRoadTile(entry.gx, entry.gz);
    }
    for (const r of customRoadsList) {
      if (r.mesh) {
        roadsGroup.remove(r.mesh);
        r.mesh.traverse(o => { if (o.isMesh) o.geometry?.dispose(); });
      }
      r.mesh = generateRoadMesh(r.points, r.width, r.type);
      if (r.mesh) {
        r.mesh.userData.isCustomRoad = true;
        r.mesh.userData.roadId = r.id;
        roadsGroup.add(r.mesh);
      }
    }
    rebuildNativeWalkwaysAndCourtsMeshes();
    syncRoadMarkings(true);
  }

  // Dựng lại mesh của một tuyến tự vẽ sau khi points đổi (ủi một khúc, undo)
  function updateCustomRoadMesh(r) {
    const clickIdx = r.mesh ? clickable.indexOf(r.mesh) : -1;
    if (r.mesh) {
      roadsGroup.remove(r.mesh);
      r.mesh.traverse(o => { if (o.isMesh) o.geometry?.dispose(); });
    }
    r.mesh = generateRoadMesh(r.points, r.width, r.type);
    if (r.mesh) {
      r.mesh.userData.isCustomRoad = true;
      r.mesh.userData.roadId = r.id;
      roadsGroup.add(r.mesh);
    }
    if (clickIdx > -1) {
      if (r.mesh) clickable[clickIdx] = r.mesh;
      else clickable.splice(clickIdx, 1);
    }
    if (!customRoadsList.includes(r)) customRoadsList.push(r);
    const path = roads?.paths?.find(x => x.id === r.id);
    if (path) {
      path.points = r.points.map(pt => [...pt]);
      path.curve = new T.CatmullRomCurve3(path.points.map(pt => new T.Vector3(pt[0], 0, pt[1])), false, 'centripetal');
      terrain.rebuild(roads.paths);
    }
    updateHierarchyUI();
  }

  // Gắn / gỡ một tuyến tự vẽ khỏi scene và danh sách (dùng cho undo/redo, không ghi thêm mục undo)
  function setCustomRoadAttached(rec, attached) {
    const k = customRoadsList.indexOf(rec);
    if (attached) {
      if (k === -1) customRoadsList.push(rec);
      if (rec.mesh) roadsGroup.add(rec.mesh);
    } else {
      if (k > -1) customRoadsList.splice(k, 1);
      if (rec.mesh) roadsGroup.remove(rec.mesh);
    }
    if (rec.path && roads?.paths) {
      const pIdx = roads.paths.indexOf(rec.path);
      if (attached && pIdx === -1) roads.paths.push(rec.path);
      else if (!attached && pIdx > -1) roads.paths.splice(pIdx, 1);
      terrain.rebuild(roads.paths);
    }
    updateHierarchyUI();
  }

  // routeLike: tuyến gốc đang có trong roads.paths (đường vẽ bằng chuột) -> nhánh tách ra cũng được đăng ký để người đi bộ / địa hình dùng tiếp
  function createCustomSplineRoad(points, width, type, routeLike = null) {
    const mesh = generateRoadMesh(points, width, type);
    if (!mesh) return null;
    const roadRecord = {
      id: `road_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
      name: (type === 'road_asphalt' || type === 'road_car') ? 'Đường xe chạy' : 'Lối đi bộ',
      type,
      width,
      points: points.map(pt => [...pt]),
      mesh
    };
    mesh.userData.isCustomRoad = true;
    mesh.userData.roadId = roadRecord.id;
    roadsGroup.add(mesh);
    customRoadsList.push(roadRecord);
    if (roadRecord.type === 'road_asphalt' || roadRecord.type === 'road_car') rebuildCustomCarRoadsSDF();
    if (routeLike && roads?.paths) {
      roadRecord.path = {
        ...routeLike,
        id: roadRecord.id,
        points: roadRecord.points.map(pt => [...pt]),
        curve: new T.CatmullRomCurve3(roadRecord.points.map(pt => new T.Vector3(pt[0], 0, pt[1])), false, 'centripetal')
      };
      roads.paths.push(roadRecord.path);
      terrain.rebuild(roads.paths);
    }
    updateHierarchyUI();
    return roadRecord;
  }

  function deleteCustomRoad(roadId) {
    const idx = customRoadsList.findIndex(r => r.id === roadId);
    if (idx === -1) return false;
    const roadRecord = customRoadsList.splice(idx, 1)[0];
    if (roadRecord.mesh) roadsGroup.remove(roadRecord.mesh);
    // Tuyến có đăng ký trong roads.paths (vẽ bằng chuột) thì đi cùng: xóa, undo, redo đều giữ đồng bộ
    const path = roads?.paths?.find(p => p.id === roadId) || null;
    const setPath = attached => {
      if (!path) {
        rebuildCustomCarRoadsSDF();
        return;
      }
      const pIdx = roads.paths.indexOf(path);
      if (attached && pIdx === -1) roads.paths.push(path);
      else if (!attached && pIdx > -1) roads.paths.splice(pIdx, 1);
      else return;
      terrain.rebuild(roads.paths);
      if (path.class === 1) rebuildNativeWalkwaysAndCourtsMeshes();
      else rebuildCustomCarRoadsSDF();
    };
    setPath(false);

    pushUndo({
      type: 'road_delete',
      paths: path ? [path] : [],
      undo: () => {
        if (roadRecord.mesh) roadsGroup.add(roadRecord.mesh);
        if (!customRoadsList.includes(roadRecord)) customRoadsList.push(roadRecord);
        setPath(true);
        updateHierarchyUI();
        saveStudioState();
      },
      redo: () => {
        const i = customRoadsList.findIndex(r => r.id === roadId);
        if (i > -1) {
          customRoadsList.splice(i, 1);
          if (roadRecord.mesh) roadsGroup.remove(roadRecord.mesh);
        }
        setPath(false);
        updateHierarchyUI();
        saveStudioState();
      }
    });

    updateHierarchyUI();
    renderRoadsDynamicList();
    showToast('Đã xóa tuyến đường', '#ef4444');
    return true;
  }

  function clearCustomRoads() {
    for (const r of customRoadsList) {
      if (r.mesh) roadsGroup.remove(r.mesh);
      if (roads && roads.paths) {
        const pIdx = roads.paths.findIndex(p => p.id === r.id);
        if (pIdx > -1) roads.paths.splice(pIdx, 1);
      }
    }
    customRoadsList.length = 0;
    if (roads && roads.paths && terrain && typeof terrain.rebuild === 'function') {
      terrain.rebuild(roads.paths);
      rebuildNativeWalkwaysAndCourtsMeshes();
    }
    for (const [, tile] of gridRoadsMap) {
      if (tile.mesh) {
        roadsGroup.remove(tile.mesh);
        tile.mesh.traverse(c => { if (c.isMesh) c.geometry?.dispose(); });
      }
    }
    gridRoadsMap.clear();
    if (currentRoadMesh) {
      roadsGroup.remove(currentRoadMesh);
      currentRoadMesh = null;
    }
    for (const h of currentControlHandles) {
      scene.remove(h);
      const idx = clickable.indexOf(h);
      if (idx > -1) clickable.splice(idx, 1);
    }
    currentControlHandles = [];
    currentRoadPoints = [];
    updateHierarchyUI();
    showToast('Đã xóa tất cả đường mới vẽ', '#64748b');
    deselectRoad();
    renderRoadsDynamicList();
    saveStudioState();
  }

  function renderRoadsDynamicList() {
    const listEl = document.querySelector('#roads-dynamic-list');
    if (!listEl) return;
    const roadMode = document.querySelector('input[name="road-draw-mode"]:checked')?.value || 'grid';

    // When in 'native' mode ("🟧 Hộp Cam & 🟨 Vàng"), show all active Orange Courts & Yellow Walkways for 1-click selection/deletion!
    if (roadMode === 'native') {
      let html = '';
      if (terrain && terrain.courts) {
        html += '<div style="font-weight:bold;color:#9a3412;margin:2px 0;">🟧 Danh sách Hộp/Sân Màu Cam:</div>';
        terrain.courts.forEach((c, idx) => {
          if (c.hidden) return;
          const isSel = selectedNativeCourt === c;
          html += `<div class="native-court-row" data-court-idx="${idx}" style="display:flex;justify-content:space-between;align-items:center;padding:3px 5px;margin-bottom:2px;border-radius:3px;cursor:pointer;background:${isSel ? '#ffedd5' : '#ffffff'};border:1px solid ${isSel ? '#ea580c' : '#fed7aa'};">
            <span style="font-weight:${isSel ? 'bold' : 'normal'};color:#9a3412;">🟠 ${c.id} (${c.w}×${c.d}m)</span>
            <button class="btn-del-native-court" data-court-idx="${idx}" style="background:#dc2626;color:#fff;border:none;border-radius:3px;font-size:8px;padding:2px 5px;cursor:pointer;">🗑️ Xóa</button>
          </div>`;
        });
      }
      if (roads && roads.paths) {
        html += '<div style="font-weight:bold;color:#854d0e;margin:5px 0 2px 0;">🟨 Danh sách Đường Màu Vàng:</div>';
        roads.paths.forEach((p, idx) => {
          if (p.hidden || p.class !== 1) return;
          const isSel = selectedNativeWalk && selectedNativeWalk.path === p;
          html += `<div class="native-walk-row" data-walk-idx="${idx}" style="display:flex;justify-content:space-between;align-items:center;padding:3px 5px;margin-bottom:2px;border-radius:3px;cursor:pointer;background:${isSel ? '#fef9c3' : '#ffffff'};border:1px solid ${isSel ? '#ca8a04' : '#fef08a'};">
            <span style="font-weight:${isSel ? 'bold' : 'normal'};color:#854d0e;">🟡 ${p.id} (${(p.points || []).length} mốc)</span>
            <button class="btn-del-native-walk" data-walk-idx="${idx}" style="background:#dc2626;color:#fff;border:none;border-radius:3px;font-size:8px;padding:2px 5px;cursor:pointer;">🗑️ Xóa</button>
          </div>`;
        });
      }
      listEl.innerHTML = html || '<span style="color:#94a3b8;">Đã ẩn hết sân cam & đường vàng.</span>';

      listEl.querySelectorAll('.native-court-row').forEach(row => {
        row.addEventListener('click', e => {
          if (e.target.classList.contains('btn-del-native-court')) return;
          const c = terrain.courts[parseInt(row.dataset.courtIdx, 10)];
          if (c) selectNativeCourt(c);
        });
      });
      listEl.querySelectorAll('.btn-del-native-court').forEach(btn => {
        btn.addEventListener('click', e => {
          e.stopPropagation();
          const c = terrain.courts[parseInt(btn.dataset.courtIdx, 10)];
          if (c) {
            c.hidden = true;
            if (selectedNativeCourt === c) { selectedNativeCourt = null; deselect(); }
            rebuildTerrainSurfaces();
            syncNativeSurfaceUI();
            saveStudioState();
          }
        });
      });
      listEl.querySelectorAll('.native-walk-row').forEach(row => {
        row.addEventListener('click', e => {
          if (e.target.classList.contains('btn-del-native-walk')) return;
          const p = roads.paths[parseInt(row.dataset.walkIdx, 10)];
          if (p) selectNativeWalkPoint(p, 0);
        });
      });
      listEl.querySelectorAll('.btn-del-native-walk').forEach(btn => {
        btn.addEventListener('click', e => {
          e.stopPropagation();
          const p = roads.paths[parseInt(btn.dataset.walkIdx, 10)];
          if (p) {
            p.hidden = true;
            if (selectedNativeWalk && selectedNativeWalk.path === p) { selectedNativeWalk = null; deselect(); }
            rebuildTerrainSurfaces();
            syncNativeSurfaceUI();
            saveStudioState();
          }
        });
      });
      return;
    }

    const gridCount = gridRoadsMap.size;
    if (customRoadsList.length === 0 && gridCount === 0) {
      listEl.innerHTML = '<span style="color:#94a3b8;font-style:italic;">Chưa có ô đường mới nào. Click/Kéo trên lưới để lát đường!</span>';
      return;
    }
    let summaryHtml = '';
    if (gridCount > 0) {
      summaryHtml += `<div style="padding:4px 6px;margin-bottom:3px;border-radius:4px;background:#ecfdf5;border:1px solid #10b981;color:#065f46;font-weight:bold;display:flex;justify-content:space-between;align-items:center;">
        <span>🔲 Đã lát: ${gridCount} ô đường SimCity</span>
        <span style="font-size:8px;color:#047857;">Tự động nối 4 hướng</span>
      </div>`;
    }
    if (customRoadsList.length === 0) {
      listEl.innerHTML = summaryHtml;
      return;
    }
    let html = '';
    customRoadsList.forEach((r, idx) => {
      const isSel = selectedRoad && selectedRoad.id === r.id;
      html += `<div style="display:flex;align-items:center;justify-content:space-between;padding:3px 5px;margin-bottom:2px;border-radius:3px;background:${isSel ? '#fee2e2' : '#ffffff'};border:1px solid ${isSel ? '#f87171' : '#e2e8f0'};cursor:pointer;" class="road-list-row" data-road-id="${r.id}">
        <span style="font-weight:${isSel ? 'bold' : 'normal'};color:${isSel ? '#991b1b' : '#334155'};">🛣️ ${r.name || ('Đường #' + (idx+1))} (${r.width}m)</span>
        <button class="btn-del-single-road" data-road-id="${r.id}" style="background:#ef4444;color:#fff;border:none;border-radius:3px;font-size:8px;padding:2px 5px;cursor:pointer;">🗑️ Xóa</button>
      </div>`;
    });
    listEl.innerHTML = summaryHtml + html;

    listEl.querySelectorAll('.road-list-row').forEach(row => {
      row.addEventListener('click', e => {
        if (e.target.classList.contains('btn-del-single-road')) return;
        selectCustomRoad(row.dataset.roadId);
      });
    });

    listEl.querySelectorAll('.btn-del-single-road').forEach(btn => {
      btn.addEventListener('click', e => {
        e.stopPropagation();
        deleteCustomRoad(btn.dataset.roadId);
      });
    });
  }

  function selectCustomRoad(roadIdOrMesh) {
    let road = null;
    if (typeof roadIdOrMesh === 'string') {
      road = customRoadsList.find(r => r.id === roadIdOrMesh);
    } else if (roadIdOrMesh) {
      const rId = roadIdOrMesh.userData?.roadId;
      road = customRoadsList.find(r => r.id === rId || r.mesh === roadIdOrMesh);
    }
    if (!road) return null;
    selectedRoad = road;

    const infoBox = document.querySelector('#selected-road-info');
    const nameEl = document.querySelector('#selected-road-name');
    if (infoBox && nameEl) {
      infoBox.style.display = 'block';
      nameEl.textContent = `${road.name || 'Đường tự vẽ'} (${road.width}m, ${road.points.length} mốc)`;
    }
    renderRoadsDynamicList();
    showToast(`Đã chọn: ${road.name || 'Tuyến đường'}`, '#0284c7');
    return road;
  }

  function deselectRoad() {
    selectedRoad = null;
    const infoBox = document.querySelector('#selected-road-info');
    if (infoBox) infoBox.style.display = 'none';
    renderRoadsDynamicList();
  }

  // =========================================================================
  // 6. FOLIAGE & PROPS BRUSH ENGINE (ProceduralTerrains style)
  // =========================================================================
  const assetMaterials = {
    trunk: new T.MeshStandardMaterial({ color: 0x544738, roughness: 0.95 }),
    leavesRound: new T.MeshStandardMaterial({ color: 0x2e6630, roughness: 0.85 }),
    leavesPine: new T.MeshStandardMaterial({ color: 0x1f4722, roughness: 0.9 }),
    leavesFlower: new T.MeshStandardMaterial({ color: 0x367339, roughness: 0.85 }),
    flowerPetals: new T.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5 }),
    shrubLeaf: new T.MeshStandardMaterial({ color: 0x3a6b35, roughness: 0.88 }),
    grassBlade: new T.MeshStandardMaterial({ color: 0x4f772d, roughness: 0.8 }),
    rock: new T.MeshStandardMaterial({ color: 0x7c786d, roughness: 0.92 }),
    woodOrange: new T.MeshStandardMaterial({ color: 0xed8038, roughness: 0.72 }),
    metalDark: new T.MeshStandardMaterial({ color: 0x334155, roughness: 0.4, metalness: 0.8 }),
    lampPost: new T.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.4, metalness: 0.7 }),
    lampGlow: new T.MeshStandardMaterial({ color: 0xfffbeb, emissive: 0xfff7ed, emissiveIntensity: 0.8, roughness: 0.3 })
  };

  function isCatalogAsset(type) {
    return String(type).startsWith('#');
  }

  function showCatalogLoadError(types, restoring = false) {
    const alert = document.querySelector('#catalog-load-error');
    if (!alert) return;
    alert.hidden = false;
    alert.textContent = `Không thể tải mô hình ${types.join(', ')}: tệp GLB bị thiếu, lỗi hoặc không có lưới 3D. ${restoring ? 'Mô hình không hiển thị, nhưng vị trí đã lưu vẫn được giữ lại.' : 'Không đặt mô hình.'}`;
    clearTimeout(alert._timer);
    alert._timer = setTimeout(() => { alert.hidden = true; }, 7000);
  }

  async function loadCatalogAsset(type, reportError = true) {
    try {
      const root = await getStudioModelById(type, { scale: 1.0, addEntrySocket: false });
      if (root) return root;
    } catch (err) {
      console.warn(`[Editor] Failed to load catalog model ${type}:`, err);
    }
    if (reportError) showCatalogLoadError([type]);
    return null;
  }

  function createEditableInstance(source) {
    const material = Array.isArray(source.material) ? source.material.map(m => m.clone()) : source.material.clone();
    const mesh = new T.Mesh(source.geometry, material);
    mesh.castShadow = source.userData.studioAssetType ? source.castShadow : true;
    mesh.receiveShadow = true;
    return mesh;
  }

  function spawnAsset(type, x, z, scale = 1.0, rotationY = null, customId = null, studioRoot = null) {
    const isStudioItem = isCatalogAsset(type);
    if (isStudioItem && !studioRoot) return null;
    const nativeSource = nativeGreenerySources.get(type);
    if (!nativeSource && String(type).startsWith('greenery:')) return null;
    const y = terrain.height(x, z);
    const group = new T.Group();
    group.name = customId || `asset_${type}_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
    group.position.set(x, y, z);

    // 3D GLTF Model Foliage Types, Unified Outdoor Amenities (a_*) & 1-Click Park Presets (SimCity style)
    const isOutdoorAmenityType = typeof OUTDOOR_AMENITY_IDS !== 'undefined' && OUTDOOR_AMENITY_IDS.includes(type);
    if (nativeSource) {
      group.add(createEditableInstance(nativeSource));
    } else if (isOutdoorAmenityType) {
      const am = cloneOutdoorAmenity(type, { castPointLight: true });
      group.add(am);
      group.userData.selectableGroup = true;
      group.userData.amenityId = type;
      group.userData.isProp = true;
      group.userData.isFoliage = false;
      group.userData.assetType = type;
    } else if (type === 'park_mini_oasis') {
      // Tiểu cảnh Công viên: Ghế gỗ + Đèn + 3 Bụi cây
      const bench = spawnAsset('bench', 0, 0, 1.0, 0);
      scene.remove(bench); customPlacedObjects.pop(); clickable.pop();
      bench.position.set(0, 0, 0);
      group.add(bench);

      const lamp = spawnAsset('lamp', 0, 0, 1.0, 0);
      scene.remove(lamp); customPlacedObjects.pop(); clickable.pop();
      lamp.position.set(1.4, 0, 0.2);
      group.add(lamp);

      for (const [bx, bz, sc] of [[-1.3, -0.4, 0.9], [0, -1.1, 1.1], [1.2, -0.8, 0.85]]) {
        const bush = new T.Mesh(new T.SphereGeometry(0.55 * sc, 8, 6), assetMaterials.shrubLeaf);
        bush.position.set(bx, 0.45 * sc, bz);
        bush.castShadow = true;
        group.add(bush);
      }
      group.userData.isFoliage = true;
      group.userData.assetType = type;
    } else if (type === 'park_tree_grove') {
      // Rừng tiểu cảnh: 2 Cây lớn + 4 Bụi nhỏ + Tảng đá
      const t1 = spawnAsset('tree_round', 0, 0, 1.05, 0);
      scene.remove(t1); customPlacedObjects.pop(); clickable.pop();
      t1.position.set(-1.1, 0, -0.6);
      group.add(t1);

      const t2 = spawnAsset('tree_pine', 0, 0, 0.95, 1.2);
      scene.remove(t2); customPlacedObjects.pop(); clickable.pop();
      t2.position.set(1.2, 0, 0.5);
      group.add(t2);

      const rk = spawnAsset('rock', 0, 0, 0.9, 0.5);
      scene.remove(rk); customPlacedObjects.pop(); clickable.pop();
      rk.position.set(0.2, 0, 1.1);
      group.add(rk);

      for (const [bx, bz, sc] of [[-0.2, -1.2, 0.9], [-1.5, 0.8, 0.8], [1.4, -0.9, 1.0], [0.1, 0.1, 0.75]]) {
        const bush = new T.Mesh(new T.SphereGeometry(0.5 * sc, 8, 6), assetMaterials.shrubLeaf);
        bush.position.set(bx, 0.4 * sc, bz);
        bush.castShadow = true;
        group.add(bush);
      }
      group.userData.isFoliage = true;
      group.userData.assetType = type;
    } else if (['garden1', 'plant_bushSmall', 'plant_bush', 'plant_bushDetailed', 'tree2', 'tree6'].includes(type)) {
      const gltfUrlMap = {
        garden1: './assets/city-pack/garden1.glb',
        plant_bushSmall: './assets/city-pack/plant_bushSmall.glb',
        plant_bush: './assets/city-pack/plant_bush.glb',
        plant_bushDetailed: './assets/city-pack/plant_bushDetailed.glb',
        tree2: './assets/city-pack/tree2.glb',
        tree6: './assets/city-pack/tree6.glb'
      };
      const kindMap = {
        garden1: 'garden',
        plant_bushSmall: 'shrub',
        plant_bush: 'shrub',
        plant_bushDetailed: 'shrub',
        tree2: 'tree',
        tree6: 'tree'
      };
      const scaleMap = {
        garden1: 0.95,
        plant_bushSmall: 1.15,
        plant_bush: 1.25,
        plant_bushDetailed: 1.3,
        tree2: 1.6,
        tree6: 1.9
      };
      const url = gltfUrlMap[type];
      const sc = scaleMap[type] || 1.0;
      const attachModel = srcModel => {
        if (!srcModel) return;
        const root = srcModel.clone(true);
        const box = new T.Box3().setFromObject(root);
        const center = box.getCenter(new T.Vector3());
        const minY = box.min.y;
        root.position.set(-center.x * sc, -minY * sc, -center.z * sc);
        root.scale.setScalar(sc);
        root.traverse(c => {
          if (c.isMesh) {
            c.castShadow = true;
            c.receiveShadow = true;
            c.userData.isFoliage = true;
          }
        });
        group.add(root);
      };
      if (registry && typeof registry.load === 'function') {
        registry.load(url, kindMap[type] || 'shrub').then(attachModel).catch(() => {});
      } else {
        const loader = new GLTFLoader();
        loader.load(url, gltf => attachModel(gltf.scene));
      }
      group.userData.isFoliage = true;
      group.userData.assetType = type;
    } else if (type === 'tree_round') {
      const trunk = new T.Mesh(new T.CylinderGeometry(0.18, 0.28, 2.2, 8), assetMaterials.trunk);
      trunk.position.y = 1.1;
      trunk.castShadow = true;
      group.add(trunk);

      for (const [ox, oy, oz, r] of [
        [0, 2.6, 0, 1.4],
        [-0.45, 2.9, 0.3, 1.05],
        [0.45, 2.8, -0.3, 1.1],
        [0, 3.4, 0, 0.95]
      ]) {
        const foliage = new T.Mesh(new T.SphereGeometry(r, 10, 8), assetMaterials.leavesRound);
        foliage.position.set(ox, oy, oz);
        foliage.castShadow = true;
        group.add(foliage);
      }
    } else if (type === 'tree_pine') {
      const trunk = new T.Mesh(new T.CylinderGeometry(0.15, 0.25, 3.2, 8), assetMaterials.trunk);
      trunk.position.y = 1.6;
      trunk.castShadow = true;
      group.add(trunk);

      for (let i = 0; i < 4; i++) {
        const cone = new T.Mesh(new T.ConeGeometry(1.6 - i * 0.32, 1.25, 8), assetMaterials.leavesPine);
        cone.position.y = 1.8 + i * 0.75;
        cone.castShadow = true;
        group.add(cone);
      }
    } else if (type === 'tree_flower') {
      const trunk = new T.Mesh(new T.CylinderGeometry(0.16, 0.24, 2.0, 8), assetMaterials.trunk);
      trunk.position.y = 1.0;
      trunk.castShadow = true;
      group.add(trunk);

      const crown = new T.Mesh(new T.SphereGeometry(1.35, 10, 8), assetMaterials.leavesFlower);
      crown.position.y = 2.4;
      crown.castShadow = true;
      group.add(crown);

      for (let i = 0; i < 14; i++) {
        const a1 = Math.random() * Math.PI * 2;
        const a2 = (Math.random() - 0.5) * Math.PI * 0.8;
        const pr = 1.36;
        const px = Math.cos(a1) * Math.cos(a2) * pr;
        const py = 2.4 + Math.sin(a2) * pr;
        const pz = Math.sin(a1) * Math.cos(a2) * pr;
        const fl = new T.Mesh(new T.SphereGeometry(0.1, 6, 6), assetMaterials.flowerPetals);
        fl.position.set(px, py, pz);
        group.add(fl);
      }
    } else if (type === 'shrub') {
      for (const [ox, oy, oz, r] of [
        [0, 0.5, 0, 0.65],
        [-0.3, 0.45, 0.2, 0.5],
        [0.3, 0.48, -0.2, 0.52],
        [0, 0.75, 0, 0.42]
      ]) {
        const bush = new T.Mesh(new T.SphereGeometry(r, 8, 6), assetMaterials.shrubLeaf);
        bush.position.set(ox, oy, oz);
        bush.castShadow = true;
        group.add(bush);
      }
    } else if (type === 'grass_patch') {
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        const rad = 0.4 + Math.random() * 0.3;
        const tuft = new T.Mesh(new T.ConeGeometry(0.2, 0.6 + Math.random() * 0.2, 5), assetMaterials.grassBlade);
        tuft.position.set(Math.cos(a) * rad, 0.3, Math.sin(a) * rad);
        tuft.rotation.z = (Math.random() - 0.5) * 0.4;
        group.add(tuft);
      }
    } else if (type === 'rock') {
      const rock = new T.Mesh(new T.DodecahedronGeometry(0.85, 1), assetMaterials.rock);
      rock.scale.set(1.2, 0.7, 0.9);
      rock.position.y = 0.45;
      rock.rotation.set(Math.random(), Math.random(), Math.random());
      rock.castShadow = true;
      group.add(rock);
    } else if (type === 'trash_can') {
      const bin = new T.Mesh(new T.CylinderGeometry(0.28, 0.24, 0.75, 12), assetMaterials.metalDark);
      bin.position.y = 0.375;
      bin.castShadow = true;
      group.add(bin);
      const lid = new T.Mesh(new T.CylinderGeometry(0.3, 0.3, 0.08, 12), assetMaterials.woodOrange);
      lid.position.y = 0.77;
      group.add(lid);
    } else if (type === 'signpost') {
      const post = new T.Mesh(new T.CylinderGeometry(0.06, 0.06, 1.5, 8), assetMaterials.trunk);
      post.position.y = 0.75;
      post.castShadow = true;
      group.add(post);
      const sign = new T.Mesh(new T.BoxGeometry(0.8, 0.3, 0.05), assetMaterials.woodOrange);
      sign.position.set(0.2, 1.25, 0);
      sign.castShadow = true;
      group.add(sign);
    } else if (type === 'bench') {
      const seat = new T.Mesh(new T.BoxGeometry(1.6, 0.08, 0.5), assetMaterials.woodOrange);
      seat.position.y = 0.42;
      group.add(seat);
      const back = new T.Mesh(new T.BoxGeometry(1.6, 0.45, 0.08), assetMaterials.woodOrange);
      back.position.set(0, 0.68, -0.22);
      group.add(back);
      for (const bx of [-0.65, 0.65]) {
        const leg = new T.Mesh(new T.BoxGeometry(0.08, 0.42, 0.46), assetMaterials.metalDark);
        leg.position.set(bx, 0.21, 0);
        group.add(leg);
      }
    } else if (type === 'lamp') {
      const base = new T.Mesh(new T.CylinderGeometry(0.12, 0.16, 0.2, 8), assetMaterials.lampPost);
      base.position.y = 0.1;
      group.add(base);
      const pole = new T.Mesh(new T.CylinderGeometry(0.06, 0.06, 1.4, 8), assetMaterials.lampPost);
      pole.position.y = 0.8;
      group.add(pole);
      const lantern = new T.Mesh(new T.CylinderGeometry(0.14, 0.11, 0.25, 8), assetMaterials.lampGlow);
      lantern.position.y = 1.55;
      group.add(lantern);
      const cap = new T.Mesh(new T.ConeGeometry(0.2, 0.12, 8), assetMaterials.lampPost);
      cap.position.y = 1.72;
      group.add(cap);
    } else if (isStudioItem) {
      const model = studioRoot.clone(true);
      model.traverse(node => {
        if (node.isMesh) node.userData.keepInArrivalZone = true;
      });
      group.add(model);
    }

    group.rotation.y = rotationY !== null ? rotationY : (isStudioItem || isOutdoorAmenityType ? 0 : Math.random() * Math.PI * 2);
    if (Array.isArray(scale)) {
      group.scale.fromArray(scale);
    } else if (nativeSource?.userData.studioAssetScale) {
      group.scale.fromArray(nativeSource.userData.studioAssetScale).multiplyScalar(scale);
    } else {
      group.scale.setScalar(isStudioItem || isOutdoorAmenityType ? scale : (0.85 + Math.random() * 0.3) * scale);
    }

    const isProp = isOutdoorAmenityType ? true
      : isStudioItem ? studioRoot.userData.studioCat !== 'landscape'
      : ['bench', 'lamp', 'rock', 'trash_can', 'signpost'].includes(type);
    group.userData.isCustomAsset = true;
    group.userData.isProp = isProp;
    group.userData.isFoliage = !isProp;
    group.userData.assetType = type;
    scene.add(group);
    customPlacedObjects.push(group);
    clickable.push(group);

    updateHierarchyUI();
    updatePropsListUI();
    updateFoliageListUI();
    return group;
  }

  async function placeSingleAsset(type, x, z, rotationY, refreshList) {
    const root = isCatalogAsset(type) ? await loadCatalogAsset(type) : null;
    const obj = spawnAsset(type, x, z, 1.0, rotationY, null, root);
    if (!obj) return;
    pushUndo({
      type: 'spawn_asset',
      undo: () => {
        scene.remove(obj);
        const idx = customPlacedObjects.indexOf(obj);
        if (idx > -1) customPlacedObjects.splice(idx, 1);
        refreshList();
      },
      redo: () => {
        scene.add(obj);
        customPlacedObjects.push(obj);
        refreshList();
      }
    });
    selectCustomObject(obj);
    refreshList();
    saveStudioState();
  }

  async function scatterVegetation({
    type = 'tree_round',
    center = [0, 0],
    radius = 8.0,
    count = 4,
    minDistance = 2.0,
    autoAvoidRoads = true
  }) {
    const root = isCatalogAsset(type) ? await loadCatalogAsset(type) : null;
    if (isCatalogAsset(type) && !root) return [];
    const placed = [];
    const xc = center[0], zc = center[1];

    for (let c = 0; c < count * 3 && placed.length < count; c++) {
      const angle = Math.random() * Math.PI * 2;
      const r = Math.sqrt(Math.random()) * radius;
      const px = xc + Math.cos(angle) * r;
      const pz = zc + Math.sin(angle) * r;

      let tooClose = false;
      for (const obj of customPlacedObjects) {
        if (Math.hypot(obj.position.x - px, obj.position.z - pz) < minDistance) {
          tooClose = true;
          break;
        }
      }
      if (tooClose) continue;

      const turf = getTurf();
      if (autoAvoidRoads && turf) {
        const ptGeo = turf.point([px, pz]);
        let hitRoad = false;
        for (const rBuf of ensureRoadBuffers()) {
          try {
            if (turf.booleanPointInPolygon(ptGeo, rBuf.feature)) {
              hitRoad = true;
              break;
            }
          } catch (e) {}
        }
        if (hitRoad) continue;
      }

      const obj = spawnAsset(type, px, pz, 1.0, null, null, root);
      if (obj) placed.push(obj);
    }

    if (placed.length > 0) {
      pushUndo({
        type: 'scatter_vegetation',
        undo: () => {
          for (const obj of placed) {
            scene.remove(obj);
            const idx = customPlacedObjects.indexOf(obj);
            if (idx > -1) customPlacedObjects.splice(idx, 1);
            const cIdx = clickable.indexOf(obj);
            if (cIdx > -1) clickable.splice(cIdx, 1);
          }
          updateHierarchyUI();
        },
        redo: () => {
          for (const obj of placed) {
            scene.add(obj);
            customPlacedObjects.push(obj);
            clickable.push(obj);
          }
          updateHierarchyUI();
        }
      });
    }

    return placed;
  }

  async function paintVegetation(type, x, z, dragging = false) {
    const placed = await scatterVegetation({ type, center: [x, z], radius: 6.0, count: 2 });
    if (isCatalogAsset(type) ? !placed.length : dragging) return;
    if (!dragging) updateFoliageListUI();
    saveStudioState();
  }

  function setBuildingDeleted(id, deleted) {
    if (deleted) {
      const fp = buildingFootprints.get(id);
      if (!fp) return;
      const {group} = fp;
      const footprint = group.userData.footprint;
      const clickIndex = clickable.indexOf(group);
      deletedBuildings.set(id, {fp, parent: group.parent, footprintParent: footprint?.parent, visible: group.visible, clickIndex});
      buildingFootprints.delete(id);
      group.removeFromParent();
      footprint?.removeFromParent();
      group.visible = false;
      if (clickIndex !== -1) clickable.splice(clickIndex, 1);
      if (selectedObject === fp || selectedObject === group) deselect();
    } else {
      const record = deletedBuildings.get(id);
      if (!record) return;
      const {fp, parent, footprintParent, visible, clickIndex} = record;
      const {group} = fp;
      parent?.add(group);
      footprintParent?.add(group.userData.footprint);
      group.visible = visible;
      if (clickIndex !== -1) clickable.splice(clickIndex, 0, group);
      buildingFootprints.set(id, fp);
      deletedBuildings.delete(id);
    }
    window.markShadowsDirty?.();
  }

  function deleteSelectedAsset() {
    if (!selectedObject) return false;
    if (typeof nativeProxyObj !== 'undefined' && selectedObject === nativeProxyObj) {
      if (selectedNativeCourt) {
        const c = selectedNativeCourt;
        c.hidden = true;
        selectedNativeCourt = null;
        deselect();
        rebuildTerrainSurfaces();
        syncNativeSurfaceUI();
        if (typeof updateSelectTargetInfoUI === 'function') updateSelectTargetInfoUI();
        saveStudioState(true);
        pushUndo({
          type: 'delete_native_court',
          court: c,
          undo: () => { c.hidden = false; rebuildTerrainSurfaces(); syncNativeSurfaceUI(); saveStudioState(true); },
          redo: () => { c.hidden = true; rebuildTerrainSurfaces(); syncNativeSurfaceUI(); saveStudioState(true); }
        });
        showToast('🗑️ Đã xóa hộp sân & lưu vĩnh viễn!', '#dc2626');
        return true;
      }
      if (selectedNativeWalk) {
        const p = selectedNativeWalk.path;
        p.hidden = true;
        selectedNativeWalk = null;
        deselect();
        rebuildTerrainSurfaces();
        syncNativeSurfaceUI();
        if (typeof updateSelectTargetInfoUI === 'function') updateSelectTargetInfoUI();
        saveStudioState(true);
        pushUndo({
          type: 'delete_native_walk',
          paths: [p],
          undo: () => { p.hidden = false; rebuildTerrainSurfaces(); syncNativeSurfaceUI(); saveStudioState(true); },
          redo: () => { p.hidden = true; rebuildTerrainSurfaces(); syncNativeSurfaceUI(); saveStudioState(true); }
        });
        showToast('🗑️ Đã xóa lối đi & lưu vĩnh viễn!', '#dc2626');
        return true;
      }
      return false;
    }
    const target = selectedObject.group || selectedObject;
    if (target === tMesh || target.name === 'continuous-ground' || target.name === 'river-only' ||
        target === nativeWalkwaysGroup || target === nativeCourtsSmoothGroup || target === roadsGroup ||
        target.name === 'native_campus_walkways_smooth' || target.name === 'native_campus_courts_smooth' ||
        target.name === 'city_builder_custom_roads' ||
        (layers && Object.values(layers).includes(target))) {
      showToast('Không thể xóa hệ thống nền / đường chính!', '#dc2626');
      return false;
    }

    const buildingId = target.userData?.buildingId;
    if (buildingFootprints.get(buildingId)?.group === target) {
      setBuildingDeleted(buildingId, true);
      pushUndo({
        type: 'delete_building',
        undo: () => {
          setBuildingDeleted(buildingId, false);
          updateBuildingsQuickList();
          saveStudioState();
        },
        redo: () => {
          setBuildingDeleted(buildingId, true);
          updateBuildingsQuickList();
          saveStudioState();
        }
      });
      updateBuildingsQuickList();
      updateHierarchyUI();
      saveStudioState();
      showToast('🗑️ Đã xóa đối tượng!', '#ef4444');
      return true;
    }

    const parent = target.parent || scene;
    const idx = customPlacedObjects.indexOf(target);
    const isPromotedNative = Boolean(target.userData?.isPromotedNative);
    const isNativeSceneObj = isPromotedNative || idx === -1;

    let nativeRec = null;
    let prevNativeTransform = null;
    const nativeName = target.userData?.nativeName || target.name || '';
    if (isNativeSceneObj) {
      target.updateMatrixWorld(true);
      const box = new T.Box3().setFromObject(target);
      const center = box.getCenter(new T.Vector3());
      const sz = box.getSize(new T.Vector3());
      const radius = Math.max(0.65, Math.max(sz.x, sz.z) / 2);
      const origPos = Array.isArray(target.userData?.origWorldPos)
        ? target.userData.origWorldPos.slice(0, 2)
        : [Number(center.x.toFixed(2)), Number(center.z.toFixed(2))];
      if (Math.max(sz.x, sz.z) <= 8.0) {
        nativeRec = {
          kind: 'sceneObject',
          name: nativeName,
          pos: [Number(center.x.toFixed(2)), Number(center.z.toFixed(2))],
          origPos,
          radius: Number(Math.min(radius, 3.5).toFixed(2))
        };
        demolishedNativeItems.push(nativeRec);
      }
      if (nativeName && savedNativeObjectTransforms.has(nativeName)) {
        prevNativeTransform = savedNativeObjectTransforms.get(nativeName);
        savedNativeObjectTransforms.delete(nativeName);
      }
      // Keep native object in scene graph (hidden + snapshot) so Ctrl+Z and "Khôi phục cảnh quan gốc" restore it 100% cleanly!
      target.visible = false;
      target.userData._demolishedByEditor = true;
      _demolishedRuntimeSnapshots.push({ kind: 'sceneObject', object: target });
    } else {
      parent.remove(target);
    }

    if (idx > -1) {
      customPlacedObjects.splice(idx, 1);
    }
    const cIdx = clickable.indexOf(target);
    if (cIdx > -1) clickable.splice(cIdx, 1);

    pushUndo({
      type: 'delete_asset',
      undo: () => {
        if (isNativeSceneObj) {
          target.visible = true;
          delete target.userData._demolishedByEditor;
          if (nativeName && prevNativeTransform) {
            savedNativeObjectTransforms.set(nativeName, prevNativeTransform);
          }
        } else {
          parent.add(target);
        }
        if (target.userData?.isCustomAsset && !customPlacedObjects.includes(target)) {
          customPlacedObjects.push(target);
        }
        if (!clickable.includes(target)) clickable.push(target);
        if (nativeRec) {
          const rIdx = demolishedNativeItems.indexOf(nativeRec);
          if (rIdx > -1) demolishedNativeItems.splice(rIdx, 1);
        }
        selectCustomObject(target);
        updateHierarchyUI();
        updatePropsListUI();
        updateFoliageListUI();
        if (typeof notifySceneVisualsChanged === 'function') notifySceneVisualsChanged();
        saveStudioState(true);
      },
      redo: () => {
        if (isNativeSceneObj) {
          target.visible = false;
          target.userData._demolishedByEditor = true;
          if (nativeName) savedNativeObjectTransforms.delete(nativeName);
          if (nativeRec && !demolishedNativeItems.includes(nativeRec)) {
            demolishedNativeItems.push(nativeRec);
          }
        } else {
          parent.remove(target);
        }
        const i = customPlacedObjects.indexOf(target);
        if (i > -1) customPlacedObjects.splice(i, 1);
        const ci = clickable.indexOf(target);
        if (ci > -1) clickable.splice(ci, 1);
        deselect();
        updateHierarchyUI();
        updatePropsListUI();
        updateFoliageListUI();
        if (typeof notifySceneVisualsChanged === 'function') notifySceneVisualsChanged();
        saveStudioState(true);
      }
    });

    deselect();
    updateHierarchyUI();
    updatePropsListUI();
    updateFoliageListUI();
    if (typeof notifySceneVisualsChanged === 'function') notifySceneVisualsChanged();
    saveStudioState(true);
    showToast('🗑️ Đã xóa đối tượng & lưu vĩnh viễn!', '#ef4444');
    return true;
  }

  async function duplicateSelected(offset = [1.5, 0, 1.5]) {
    if (!selectedObject) return null;
    const target = selectedObject.group || selectedObject;
    if (target.userData && (target.userData.isCustomAsset || target.userData.isNativeProp || target.userData.selectableGroup)) {
      const type = target.userData.assetType || target.userData.amenityId || 'bench';
      let nx, nz, scale, rotY;
      if (target.parent && target.parent !== scene) {
        target.updateMatrixWorld(true);
        const wp = new T.Vector3();
        const wq = new T.Quaternion();
        const ws = new T.Vector3();
        target.matrixWorld.decompose(wp, wq, ws);
        const we = new T.Euler().setFromQuaternion(wq, 'YXZ');
        nx = wp.x + offset[0];
        nz = wp.z + offset[2];
        scale = [ws.x, ws.y, ws.z];
        rotY = we.y;
      } else {
        nx = target.position.x + offset[0];
        nz = target.position.z + offset[2];
        scale = target.scale.toArray();
        rotY = target.rotation.y;
      }

      const root = isCatalogAsset(type) ? await loadCatalogAsset(type) : null;
      const clone = spawnAsset(type, nx, nz, scale, rotY, null, root);
      if (!clone) return null;
      selectCustomObject(clone);

      pushUndo({
        type: 'duplicate_asset',
        undo: () => {
          scene.remove(clone);
          const idx = customPlacedObjects.indexOf(clone);
          if (idx > -1) customPlacedObjects.splice(idx, 1);
          const cIdx = clickable.indexOf(clone);
          if (cIdx > -1) clickable.splice(cIdx, 1);
          deselect();
          updateHierarchyUI();
          updatePropsListUI();
          updateFoliageListUI();
          saveStudioState();
        },
        redo: () => {
          scene.add(clone);
          customPlacedObjects.push(clone);
          clickable.push(clone);
          selectCustomObject(clone);
          updateHierarchyUI();
          updatePropsListUI();
          updateFoliageListUI();
          saveStudioState();
        }
      });

      showToast('📋 Đã nhân bản đối tượng', '#0284c7');
      updateHierarchyUI();
      updatePropsListUI();
      updateFoliageListUI();
      saveStudioState();
      return clone;
    }
    return null;
  }

  function clearAllCustomAssets(matches = null, undoable = false, matchesUnavailable = () => !matches) {
    const syncAssets = () => {
      deselect();
      updateHierarchyUI();
      updatePropsListUI();
      updateFoliageListUI();
      saveStudioState();
    };
    const removeAssets = (filter, filterUnavailable) => {
      for (let i = unavailableCatalogAssets.length - 1; i >= 0; i--) {
        if (filterUnavailable(unavailableCatalogAssets[i])) unavailableCatalogAssets.splice(i, 1);
      }
      for (let i = customPlacedObjects.length - 1; i >= 0; i--) {
        const obj = customPlacedObjects[i];
        if (!filter(obj)) continue;
        scene.remove(obj);
        customPlacedObjects.splice(i, 1);
        const cIdx = clickable.indexOf(obj);
        if (cIdx > -1) clickable.splice(cIdx, 1);
      }
      syncAssets();
    };
    if (undoable) {
      const removed = customPlacedObjects
        .map((obj, index) => ({ obj, index, wasClickable: clickable.includes(obj) }))
        .filter(({ obj }) => matches(obj));
      const removedUnavailable = unavailableCatalogAssets
        .map((asset, index) => ({ asset, index }))
        .filter(({ asset }) => matchesUnavailable(asset));
      if (removed.length === 0 && removedUnavailable.length === 0) return;
      const removedObjects = new Set(removed.map(({ obj }) => obj));
      const removedRecords = new Set(removedUnavailable.map(({ asset }) => asset));
      const redo = () => removeAssets(obj => removedObjects.has(obj), asset => removedRecords.has(asset));
      redo();
      pushUndo({
        type: 'clear_foliage',
        undo: () => {
          for (const { obj, index, wasClickable } of removed) {
            scene.add(obj);
            customPlacedObjects.splice(index, 0, obj);
            if (wasClickable) clickable.push(obj);
          }
          for (const { asset, index } of removedUnavailable) unavailableCatalogAssets.splice(index, 0, asset);
          syncAssets();
        },
        redo
      });
    } else {
      removeAssets(matches || (() => true), matchesUnavailable);
    }
    showToast('Đã dọn dẹp tất cả cảnh quan tự đặt', '#64748b');
  }

  async function clearPlantedFoliage() {
    const isPlanted = (id, type) => id?.startsWith(`asset_${type}_`);
    const landscapeTypes = new Set(unavailableCatalogAssets.length ? (await loadStudioCatalog())
      .filter(item => item.catKey === 'landscape').map(item => item.id) : []);
    clearAllCustomAssets(
      obj => obj.userData?.isFoliage && isPlanted(obj.name, obj.userData.assetType),
      true,
      asset => landscapeTypes.has(asset.type) && isPlanted(asset.id, asset.type)
    );
  }

  // =========================================================================
  // 7. MATERIAL EDITOR (Real-time color, roughness, metalness)
  // =========================================================================
  function getObjectPrimaryMaterial(target) {
    if (!target) return null;
    let foundMat = null;
    target.traverse(child => {
      if (!foundMat && child.isMesh && child.material) {
        foundMat = Array.isArray(child.material) ? child.material[0] : child.material;
      }
    });
    return foundMat;
  }

  function syncMaterialUI(target) {
    const mat = getObjectPrimaryMaterial(target.group || target);
    if (!mat) return;

    const colInput = document.querySelector('#mat-color-picker');
    const roughInput = document.querySelector('#mat-roughness-slider');
    const metalInput = document.querySelector('#mat-metalness-slider');

    if (colInput && mat.color) {
      colInput.value = '#' + mat.color.getHexString();
    }
    if (roughInput && mat.roughness !== undefined) {
      roughInput.value = mat.roughness;
      const lbl = document.querySelector('#lbl-mat-roughness');
      if (lbl) lbl.textContent = mat.roughness.toFixed(2);
    }
    if (metalInput && mat.metalness !== undefined) {
      metalInput.value = mat.metalness;
      const lbl = document.querySelector('#lbl-mat-metalness');
      if (lbl) lbl.textContent = mat.metalness.toFixed(2);
    }
  }

  function setMaterialProperties(target, { color, roughness, metalness, opacity }) {
    if (!target) return false;
    const grp = target.group || target;
    const applied = [];

    grp.traverse(child => {
      if (child.isMesh && child.material) {
        const m = Array.isArray(child.material) ? child.material[0] : child.material;
        if (!m.userData.originalMatParams) {
          m.userData.originalMatParams = {
            color: m.color ? m.color.getHex() : null,
            roughness: m.roughness,
            metalness: m.metalness
          };
        }
        if (color !== undefined && m.color) {
          m.color.set(color);
        }
        if (roughness !== undefined && m.roughness !== undefined) {
          m.roughness = roughness;
        }
        if (metalness !== undefined && m.metalness !== undefined) {
          m.metalness = metalness;
        }
        if (opacity !== undefined) {
          m.opacity = opacity;
          m.transparent = opacity < 1.0;
        }
        applied.push(m);
      }
    });

    syncMaterialUI(target);
    return applied.length > 0;
  }

  // =========================================================================
  // 8. SCENE HIERARCHY (Tree Inspector)
  // =========================================================================
  function getSceneHierarchy() {
    const buildings = [];
    for (const [id, fp] of buildingFootprints) {
      const p = fp.group.position;
      buildings.push({
        id,
        name: fp.name,
        type: 'building',
        grade: fp.grade,
        position: [Number(p.x.toFixed(2)), Number(p.y.toFixed(2)), Number(p.z.toFixed(2))],
        rotationY: Number(fp.group.rotation.y.toFixed(3)),
        dimensions: [fp.w, fp.d]
      });
    }

    const roadsData = customRoadsList.map(r => ({
      id: r.id,
      name: r.name,
      type: r.type,
      width: r.width,
      pointsCount: r.points.length,
      points: r.points
    }));

    const assetsData = customPlacedObjects.map(obj => ({
      id: obj.name,
      name: obj.userData?.assetType || 'Đạo cụ',
      type: obj.userData?.assetType,
      position: [Number(obj.position.x.toFixed(2)), Number(obj.position.y.toFixed(2)), Number(obj.position.z.toFixed(2))],
      rotationY: Number(obj.rotation.y.toFixed(3)),
      scale: Number(obj.scale.x.toFixed(2))
    }));

    return {
      buildings,
      customRoads: roadsData,
      customAssets: assetsData,
      summary: {
        totalBuildings: buildings.length,
        totalCustomRoads: roadsData.length,
        totalCustomAssets: assetsData.length
      }
    };
  }

  function updateHierarchyUI() {
    syncRoadMarkings(); // mọi thay đổi danh sách đường đều đi qua đây
    const listEl = document.querySelector('#hierarchy-list');
    if (!listEl) return;

    const searchTerm = (document.querySelector('#inp-hierarchy-search')?.value || '').toLowerCase();
    const data = getSceneHierarchy();

    let html = '';

    // Buildings
    html += `<div style="font-weight:bold;color:#047857;margin:4px 0 2px 0;font-size:10px;">🏛️ Công trình (${data.buildings.length})</div>`;
    for (const b of data.buildings) {
      if (searchTerm && !b.name.toLowerCase().includes(searchTerm) && !b.id.toLowerCase().includes(searchTerm)) continue;
      const isSelected = selectedObject && (selectedObject.id === b.id || selectedObject.name === b.id);
      html += `
        <div class="hierarchy-item" data-type="building" data-id="${b.id}" style="padding:3px 6px;margin-bottom:2px;font-size:10px;cursor:pointer;border-radius:4px;background:${isSelected ? '#d1fae5' : '#fff'};border:1px solid ${isSelected ? '#059669' : '#e2e8f0'};display:flex;justify-content:space-between;">
          <span>${b.name}</span>
          <span style="font-family:monospace;color:#64748b;font-size:9px;">[${b.position[0]}, ${b.position[2]}]</span>
        </div>`;
    }

    // Roads
    html += `<div style="font-weight:bold;color:#0284c7;margin:6px 0 2px 0;font-size:10px;">🛣️ Tuyến đường tự vẽ (${data.customRoads.length})</div>`;
    for (const r of data.customRoads) {
      if (searchTerm && !r.name.toLowerCase().includes(searchTerm) && !r.id.toLowerCase().includes(searchTerm)) continue;
      html += `
        <div class="hierarchy-item" data-type="road" data-id="${r.id}" style="padding:3px 6px;margin-bottom:2px;font-size:10px;cursor:pointer;border-radius:4px;background:#fff;border:1px solid #e2e8f0;display:flex;justify-content:space-between;align-items:center;">
          <span>${r.name} (${r.pointsCount} điểm)</span>
          <button class="btn-del-road-item" data-road-id="${r.id}" style="background:#ef4444;color:#fff;border:none;border-radius:3px;font-size:8px;padding:2px 4px;cursor:pointer;">Xóa</button>
        </div>`;
    }

    // Assets
    html += `<div style="font-weight:bold;color:#d97706;margin:6px 0 2px 0;font-size:10px;">🌳 Cây cối & Đạo cụ (${data.customAssets.length})</div>`;
    for (const a of data.customAssets) {
      if (searchTerm && !a.name.toLowerCase().includes(searchTerm) && !a.id.toLowerCase().includes(searchTerm)) continue;
      const isSelected = selectedObject && (selectedObject.name === a.id);
      html += `
        <div class="hierarchy-item" data-type="asset" data-id="${a.id}" style="padding:3px 6px;margin-bottom:2px;font-size:10px;cursor:pointer;border-radius:4px;background:${isSelected ? '#fef3c7' : '#fff'};border:1px solid ${isSelected ? '#d97706' : '#e2e8f0'};display:flex;justify-content:space-between;">
          <span>${a.name}</span>
          <span style="font-family:monospace;color:#64748b;font-size:9px;">[${a.position[0]}, ${a.position[2]}]</span>
        </div>`;
    }

    listEl.innerHTML = html;

    listEl.querySelectorAll('.hierarchy-item').forEach(el => {
      el.onclick = e => {
        if (e.target.classList.contains('btn-del-road-item')) return;
        const type = el.dataset.type;
        const id = el.dataset.id;
        focusOnHierarchyItem(type, id);
      };
    });

    listEl.querySelectorAll('.btn-del-road-item').forEach(btn => {
      btn.onclick = e => {
        e.stopPropagation();
        deleteCustomRoad(btn.dataset.roadId);
      };
    });
  }

  function focusOnHierarchyItem(type, id) {
    if (type === 'building') {
      const bld = selectBuilding(id);
      if (bld) {
        const p = bld.group.position;
        controls.target.set(p.x, p.y + 4, p.z);
        camera.position.set(p.x + 24, p.y + 26, p.z + 24);
        controls.update();
      }
    } else if (type === 'asset') {
      const obj = customPlacedObjects.find(o => o.name === id);
      if (obj) {
        selectCustomObject(obj);
        controls.target.set(obj.position.x, obj.position.y + 1.5, obj.position.z);
        camera.position.set(obj.position.x + 12, obj.position.y + 14, obj.position.z + 12);
        controls.update();
      }
    } else if (type === 'road') {
      const r = customRoadsList.find(rd => rd.id === id);
      if (r && r.points.length > 0) {
        const p = r.points[0];
        controls.target.set(p[0], terrain.height(p[0], p[1]) + 2, p[1]);
        camera.position.set(p[0] + 20, terrain.height(p[0], p[1]) + 22, p[1] + 20);
        controls.update();
      }
    }
    updateHierarchyUI();
  }

  // =========================================================================
  // 9. SERIALIZATION & PERSISTENCE
  // =========================================================================
  const STORAGE_KEY = 'ANPHIM_CAMPUS_STUDIO_STATE_V146';
  let activeTerrainResetRevision = Number(initialMasterplan?.terrainResetRevision || 0);
  try {
    localStorage.removeItem('ANPHIM_CAMPUS_STUDIO_STATE_V28');
    localStorage.removeItem('ANPHIM_CAMPUS_STUDIO_STATE_V27');
    localStorage.removeItem('ANPHIM_CAMPUS_STUDIO_STATE_V26');
    localStorage.removeItem('ANPHIM_CAMPUS_STUDIO_STATE_V25');
  } catch(e) {}

  function serializeStudioState() {
    const heightDiffs = [];
    for (const i of modifiedHeightIndices) {
      if (i < baseCount) {
        heightDiffs.push([i, Number(basePosArray[i * 3 + 1].toFixed(3))]);
      }
    }

    const colorDiffs = [];
    if (baseColorArray) {
      for (const i of modifiedColorIndices) {
        if (i < baseCount) {
          colorDiffs.push([
            i,
            Number(baseColorArray[i * 3].toFixed(3)),
            Number(baseColorArray[i * 3 + 1].toFixed(3)),
            Number(baseColorArray[i * 3 + 2].toFixed(3))
          ]);
        }
      }
    }

    const roadsData = customRoadsList.map(r => ({
      id: r.id,
      name: r.name,
      type: r.type,
      width: r.width,
      points: r.points
    }));

    const gridRoadsData = [];
    for (const [, tile] of gridRoadsMap) {
      gridRoadsData.push({
        gx: tile.gx,
        gz: tile.gz,
        step: tile.step,
        type: tile.type
      });
    }

    const assetsData = customPlacedObjects
      .filter(obj => !obj.userData?.isPromotedNative && obj.name !== 'batched-static' && obj.name !== 'native_walk_sdf_network')
      .map(obj => ({
        id: obj.name,
        type: obj.userData?.assetType,
        position: [Number(obj.position.x.toFixed(2)), Number(obj.position.y.toFixed(2)), Number(obj.position.z.toFixed(2))],
        rotationY: Number(obj.rotation.y.toFixed(3)),
        scale: obj.scale.toArray()
      }));

    const nativeObjectTransforms = {};
    if (typeof savedNativeObjectTransforms !== 'undefined') {
      for (const [k, v] of savedNativeObjectTransforms.entries()) {
        nativeObjectTransforms[k] = v;
      }
    }
    const _wPos = new T.Vector3();
    const _wQuat = new T.Quaternion();
    const _wScale = new T.Vector3();
    const _wEuler = new T.Euler();
    for (const obj of customPlacedObjects) {
      if (!obj.userData?.isPromotedNative || !obj.userData?.nativeName || !obj.visible) continue;
      obj.updateMatrixWorld(true);
      obj.matrixWorld.decompose(_wPos, _wQuat, _wScale);
      _wEuler.setFromQuaternion(_wQuat, 'YXZ');
      const rec = {
        position: [Number(_wPos.x.toFixed(2)), Number(_wPos.y.toFixed(2)), Number(_wPos.z.toFixed(2))],
        rotationY: Number(_wEuler.y.toFixed(3)),
        scale: _wScale.toArray().map(v => Number(v.toFixed(3)))
      };
      if (Array.isArray(obj.userData?.origWorldPos)) {
        rec.origPos = obj.userData.origWorldPos.slice(0, 2);
      }
      nativeObjectTransforms[obj.userData.nativeName] = rec;
      if (typeof savedNativeObjectTransforms !== 'undefined') {
        savedNativeObjectTransforms.set(obj.userData.nativeName, rec);
      }
    }

    const buildingTransforms = {};
    for (const [id, fp] of [...buildingFootprints, ...Array.from(deletedBuildings, ([id, {fp}]) => [id, fp])]) {
      const p = fp.group.position;
      const r = fp.group.rotation.y;
      buildingTransforms[id] = {
        position: [Number(p.x.toFixed(2)), Number(p.y.toFixed(2)), Number(p.z.toFixed(2))],
        rotationY: Number(r.toFixed(3))
      };
    }

    const nativeCourtsState = (terrain && terrain.courts) ? terrain.courts.map(c => ({
      id: c.id,
      x: Number(c.x.toFixed(2)),
      z: Number(c.z.toFixed(2)),
      w: Number(c.w.toFixed(2)),
      d: Number(c.d.toFixed(2)),
      r: Number((c.r ?? 1.5).toFixed(2)),
      rotY: Number((c.rotY || 0).toFixed(3)),
      hidden: Boolean(c.hidden)
    })) : [];

    const nativeWalksState = (roads && roads.paths) ? roads.paths.filter(p => p.class === 1).map(p => ({
      id: p.id,
      width: Number((p.width || 2.0).toFixed(2)),
      points: (p.points || []).map(pt => [Number(pt[0].toFixed(2)), Number(pt[1].toFixed(2))]),
      hidden: Boolean(p.hidden)
    })) : [];

    return {
      version: '2.6',
      layoutRevision: LAYOUT_REVISION,
      campusRev3: true,
      terrainResetRevision: (typeof activeTerrainResetRevision !== 'undefined' ? activeTerrainResetRevision : 0),
      timestamp: Date.now(),
      grid: [nx, nz],
      land: GRID.land,
      heightDiffs,
      colorDiffs,
      roadsData,
      gridRoadsData,
      nativeCourtsState,
      nativeWalksState,
      demolishedNativeItems,
      assetsData: assetsData.concat(unavailableCatalogAssets),
      nativeObjectTransforms,
      deletedBuildingIds: [...deletedBuildings.keys()],
      buildingTransforms
    };
  }

  function markStudioDirty() {
    const toast = document.querySelector('#save-status-toast');
    if (toast) {
      toast.innerHTML = '<span style="color:#f59e0b;font-weight:bold;">● Unsaved changes (Press Ctrl+S or click Save)</span>';
    }
  }

  let saveDebounceTimer = null;
  // Đưa các đường xe chạy do Studio vẽ vào cơ chế vạch kẻ chung (road-markings.js): chỗ chúng chạm / cắt nhau
  // hoặc chạm vành đai sẽ tự có vạch dừng và vạch qua đường; vạch tim liền cũ của mesh được ẩn đi.
  function syncRoadMarkings(force = false) {
    if (!roads?.syncRoadNetwork) return;
    const defs = [];
    for (const r of customRoadsList) {
      const drivable = r.type === 'road_asphalt' || r.type === 'road_car';
      if (!drivable || !r.mesh?.parent || r.mesh.visible === false || (r.width || 6) < 3) continue;
      const chains = splitRoadChains(r.points);
      if (!chains) continue;
      const stripe = r.mesh.getObjectByName('road_lane_stripes');
      if (stripe) stripe.visible = false;
      // Cùng cách tách khúc với generateRoadMesh để vạch nằm đúng trên mặt nhựa ở khúc quay đầu gấp
      chains.rawChains.forEach((chain, i) => defs.push({
        id: `${r.id}#${i}`, group: r.id, halfW: (r.width || 6) / 2, signature: JSON.stringify(chain),
        curve: new T.CatmullRomCurve3(chain.map(p => new T.Vector3(p[0], 0, p[1])), false, 'centripetal')
      }));
    }
    roads.syncRoadNetwork(defs, force);
    if (typeof reapplyNativeObjectOverrides === 'function') reapplyNativeObjectOverrides();
  }

  function saveStudioState(force = false) {
    markStudioDirty();
    syncRoadMarkings();
    if (force) {
      if (saveDebounceTimer) clearTimeout(saveDebounceTimer);
      return doActualSave(true);
    } else {
      if (saveDebounceTimer) clearTimeout(saveDebounceTimer);
      saveDebounceTimer = setTimeout(() => {
        doActualSave(false);
      }, 350);
    }
  }

  async function syncMasterPlanToDisk(state, showSuccessToast) {
    // Only POST to Vite dev middleware on localhost — skip on static hosts like GitHub Pages (prevents HTTP 405!)
    if (typeof location !== 'undefined' && !/^(localhost|127\.0\.0\.1)$/i.test(location.hostname)) return;
    try {
      const res = await fetch('/api/save-masterplan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(state)
      });
      if (res.ok) {
        const toast = document.querySelector('#save-status-toast');
        if (toast) {
          toast.innerHTML = '<span style="color:#10b981;font-weight:bold;">✔ Đã lưu vĩnh viễn vào Code Master trên ổ cứng!</span>';
        }
        if (showSuccessToast) {
          showToast('💾 Đã đồng bộ trực tiếp vào File Master trên ổ đĩa!', '#059669');
        }
      }
    } catch (err) {
      console.warn('[Editor] Sync to disk warning:', err);
    }
  }

  function doActualSave(showSuccessToast = false) {
    try {
      const state = serializeStudioState();
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      const toast = document.querySelector('#save-status-toast');
      if (toast) {
        toast.innerHTML = '<span style="color:#10b981;font-weight:bold;">✔ Đã tự động lưu Campus</span>';
      }
      if (showSuccessToast) {
        showToast('💾 Đã lưu Campus vào trình duyệt!', '#059669');
      }
      syncMasterPlanToDisk(state, showSuccessToast);
      return { ok: true, state };
    } catch (e) {
      console.error('[Editor] Save error:', e);
      showToast('Lỗi lưu trình duyệt: ' + e.message, '#ef4444');
      return { ok: false, error: e.message };
    }
  }

  async function restoreStudioState(savedState) {
    const types = new Set(savedState?.assetsData?.map(a => a.type).filter(isCatalogAsset));
    const catalogRoots = new Map(types.size ? await Promise.all(
      [...types].map(async type => [type, await loadCatalogAsset(type, false)])
    ) : []);
    const failedTypes = [...types].filter(type => !catalogRoots.get(type));
    const result = loadStudioState(savedState, catalogRoots);
    if (result.ok && failedTypes.length) {
      showCatalogLoadError(failedTypes, true);
    }
    return result;
  }

  function loadStudioState(savedState, catalogRoots = new Map()) {
    if (!savedState) return { ok: false };

    savedState = migrateHQForecourt(savedState, initialNativeWalks, initialNativeCourts);

    // Bản lưu làm trên bố cục cũ (physical-topology.json đã dời nhà sau đó): vị trí tòa, sân và lối đi gốc lấy theo bố cục hiện tại,
    // nếu không tòa mới sẽ bị kéo về chỗ cũ. Sân / lối đi người dùng tự thêm (id không thuộc bố cục gốc), đường, địa hình và vật thể vẫn giữ.
    if ((savedState.layoutRevision || null) !== LAYOUT_REVISION) {
      const courtIds = new Set(initialNativeCourts.map(c => c.id)), walkIds = new Set(initialNativeWalks.map(w => w.id));
      savedState = {...savedState, buildingTransforms: null, deletedBuildingIds: []};
      if (Array.isArray(savedState.nativeCourtsState)) {
        savedState.nativeCourtsState = [...initialNativeCourts.map(c => ({...c})), ...savedState.nativeCourtsState.filter(c => c && !courtIds.has(c.id))];
      }
      if (Array.isArray(savedState.nativeWalksState)) {
        savedState.nativeWalksState = [
          ...initialNativeWalks.map(w => ({...w, points: w.points.map(pt => [pt[0], pt[1]])})),
          ...savedState.nativeWalksState.filter(w => w && !walkIds.has(w.id))
        ];
      }
    }

    undoStack.length = 0;
    redoStack.length = 0;

    // 1. Restore heights
    let needPosSync = false;
    if (savedState.heightDiffs) {
      for (const [saved, y] of savedState.heightDiffs) {
        const i = gridIndex(saved, savedState.grid, savedState.land, 'height');
        if (i >= 0 && i < baseCount) {
          basePosArray[i * 3 + 1] = y;
          modifiedHeightIndices.add(i);
          needPosSync = true;
        }
      }
    }

    // 2. Restore colors
    let needColSync = false;
    if (baseColorArray && savedState.colorDiffs) {
      for (const [saved, r, g, b] of savedState.colorDiffs) {
        const i = gridIndex(saved, savedState.grid, savedState.land);
        if (i >= 0 && i < baseCount) {
          baseColorArray[i * 3] = r;
          baseColorArray[i * 3 + 1] = g;
          baseColorArray[i * 3 + 2] = b;
          modifiedColorIndices.add(i);
          needColSync = true;
        }
      }
    }
    if (needPosSync || needColSync) {
      terrain.syncLiveBuffers(needPosSync, needColSync);
    }

    // 3. Restore roads (both Spline roads and SimCity Grid-Tile roads)
    if (savedState.roadsData || savedState.gridRoadsData) {
      clearCustomRoads();
      if (savedState.roadsData) {
        for (const r of savedState.roadsData) {
          const mesh = generateRoadMesh(r.points, r.width || 6.0, r.type);
          if (mesh) {
            roadsGroup.add(mesh);
            mesh.userData.isCustomRoad = true;
            mesh.userData.roadId = r.id;
            customRoadsList.push({
              id: r.id || `road_${Date.now()}`,
              name: r.name || (r.type === 'road_car' ? 'Đường xe' : 'Lối đi bộ'),
              type: r.type,
              width: r.width || 6.0,
              points: [...r.points],
              mesh
            });
          }
        }
      }
      if (savedState.gridRoadsData) {
        for (const gr of savedState.gridRoadsData) {
          gridRoadsMap.set(`${gr.gx},${gr.gz}`, {
            key: `${gr.gx},${gr.gz}`,
            gx: gr.gx,
            gz: gr.gz,
            step: gr.step || gridStep,
            type: gr.type || 'road_asphalt',
            mesh: null
          });
        }
        for (const [, tile] of gridRoadsMap) {
          refreshGridRoadTile(tile.gx, tile.gz);
        }
        renderRoadsDynamicList();
      }
    }

    // 4. Restore assets
    if (savedState.assetsData) {
      clearAllCustomAssets();
      for (const a of savedState.assetsData) {
        if (!a || !Array.isArray(a.position) || a.id === 'batched-static' || a.id === 'native_walk_sdf_network') continue;
        // AAA Urban Integrity: loại bỏ vĩnh viễn cây cối/asset xâm lấn đường U-turn hoặc miệng cầu thang/sảnh HQ
        if (Math.abs(a.position[0]) < 10.5 && a.position[2] > 14 && a.position[2] < 34) {
          console.warn('[Urban Planning] Pruned legacy asset violating arrival corridor:', a);
          continue;
        }
        if (Math.abs(a.position[0]) < 4.5 && a.position[2] > 8.4 && a.position[2] < 16.0) {
          console.warn('[Urban Planning] Pruned legacy prop overhanging HQ stair mouth:', a);
          continue;
        }
        const [x, y, z] = a.position;
        // On land re-laid since the state was saved the saved height is the old ground's: the prop stays on the new ground.
        const keepHeight = [-0.5, 0.5].every(i => [-0.5, 0.5].every(j =>
          landKept(x + i * GRID.stepX, z + j * GRID.stepZ, landOf(savedState), 'height')));
        const scale = a.scale || 1.0;
        const axes = Array.isArray(scale) ? scale : [scale, scale, scale];
        const obj = spawnAsset(a.type, x, z, axes, a.rotationY, a.id, catalogRoots.get(a.type));
        if (obj) {
          if (keepHeight) obj.position.y = y;
        } else {
          unavailableCatalogAssets.push(keepHeight ? a : {...a, position: [x, Number(terrain.height(x, z).toFixed(2)), z]});
        }
      }
    }

    // 5. Restore buildings (skip stale pre-rev3 transforms for officially relocated/redesigned google, schedule, reserve)
    const relocatedRev2 = new Set(['bld:facility:google', 'bld:facility:schedule', 'bld:facility:reserve']);
    if (savedState.buildingTransforms) {
      for (const [id, t] of Object.entries(savedState.buildingTransforms)) {
        if (!savedState.campusRev3 && relocatedRev2.has(id)) continue;
        const fp = buildingFootprints.get(id) || deletedBuildings.get(id)?.fp;
        if (fp) {
          // Guard sunken Vault against stale masterplan/localStorage transforms poisoned by its own -2.75m stairwell pit!
          const restoreY = (id === 'bld:facility:reserve' && Number.isFinite(t.position?.[1]) && t.position[1] < fp.group.position.y - 1.5)
            ? fp.group.position.y
            : t.position[1];
          fp.group.position.set(t.position[0], restoreY, t.position[2]);
          fp.group.rotation.y = t.rotationY;
        }
      }
    }
    const savedDeletedBuildings = new Set(Array.isArray(savedState.deletedBuildingIds) ? savedState.deletedBuildingIds : []);
    for (const id of deletedBuildings.keys()) {
      if (!savedDeletedBuildings.has(id)) setBuildingDeleted(id, false);
    }
    for (const id of savedDeletedBuildings) setBuildingDeleted(id, true);

    // 5b. Load saved transforms for moved/rotated native whole-group props (applied AFTER surface/walkway-lamp rebuilds too!)
    if (typeof savedNativeObjectTransforms !== 'undefined') {
      savedNativeObjectTransforms.clear();
      if (savedState.nativeObjectTransforms && typeof savedState.nativeObjectTransforms === 'object') {
        for (const [nativeName, t] of Object.entries(savedState.nativeObjectTransforms)) {
          if (!t || !Array.isArray(t.position)) continue;
          savedNativeObjectTransforms.set(nativeName, t);
        }
      }
    }

    // 6. Load demolished native Campus trees/bushes/lamps/props (applied AFTER surface/walkway-lamp rebuilds too!)
    if (savedState.demolishedNativeItems && Array.isArray(savedState.demolishedNativeItems)) {
      demolishedNativeItems.length = 0;
      for (const item of savedState.demolishedNativeItems) {
        if (!item || !item.pos || !Array.isArray(item.pos)) continue;
        if (item.radius && item.radius > 8.0) continue;
        demolishedNativeItems.push(item);
      }
    }

    // 7. Restore custom courts/walkways, excluding retired campus seed courts.
    let needSurfaceRebuild = false;
    if (savedState.nativeCourtsState && Array.isArray(savedState.nativeCourtsState) && terrain && terrain.courts) {
      const validCourts = savedState.nativeCourtsState.filter(sc => sc && typeof sc.x === 'number' && !terrain.retiredCourtIds?.has(sc.id));
      const visibleCourts = validCourts.filter(sc => !sc.hidden);
      terrain.courts.length = 0;
      if (visibleCourts.length > 0) {
        for (const sc of validCourts) {
          terrain.courts.push({
            id: sc.id,
            x: sc.x,
            z: sc.z,
            w: sc.w,
            d: sc.d,
            r: sc.r ?? 1.5,
            rotY: sc.rotY || 0,
            hidden: Boolean(sc.hidden),
            ...courtPaintMeta(initialNativeCourts.find(ic => ic.id === sc.id) || {})
          });
        }
      } else {
        // Fallback to baseline
        console.warn('[Editor] nativeCourtsState had 0 visible courts, restoring initial baseline.');
        for (const ic of initialNativeCourts) {
          terrain.courts.push({ ...ic });
        }
      }
      needSurfaceRebuild = true;
    }
    if (savedState.nativeWalksState && Array.isArray(savedState.nativeWalksState) && roads && roads.paths) {
      const validWalks = savedState.nativeWalksState.filter(sw => sw && sw.points && sw.points.length >= 2 && !['walk:dropoff-commons', 'walk:arrival-ramp-west', 'walk:arrival-ramp-east'].includes(sw.id));
      const visibleWalks = validWalks.filter(sw => !sw.hidden);
      const preservedDoorPaths = roads.paths.filter(p => p.class === 1 && p.id && p.id.startsWith('door:'));
      for (let i = roads.paths.length - 1; i >= 0; i--) {
        if (roads.paths[i].class === 1) roads.paths.splice(i, 1);
      }
      if (visibleWalks.length > 0) {
        for (const sw of validWalks) {
          const curve = new T.CatmullRomCurve3(sw.points.map(pt => new T.Vector3(pt[0], 0, pt[1])), false, 'centripetal');
          roads.paths.push({
            id: sw.id,
            points: sw.points.map(pt => [pt[0], pt[1]]),
            width: sw.width || 2.0,
            class: 1,
            hidden: Boolean(sw.hidden),
            curve
          });
        }
        for (const dp of preservedDoorPaths) {
          if (!roads.paths.some(p => p.id === dp.id)) {
            roads.paths.push(dp);
          }
        }
      } else {
        // Fallback to baseline
        console.warn('[Editor] nativeWalksState had 0 visible walks, restoring initial baseline.');
        for (const iw of initialNativeWalks) {
          const pts = iw.points.map(pt => [pt[0], pt[1]]);
          const curve = new T.CatmullRomCurve3(pts.map(p => new T.Vector3(p[0], 0, p[1])), false, 'centripetal');
          roads.paths.push({
            id: iw.id,
            points: pts,
            width: iw.width || 2.0,
            class: 1,
            hidden: false,
            curve
          });
        }
      }
      needSurfaceRebuild = true;
    }
    if (needSurfaceRebuild) {
      rebuildTerrainSurfaces();
    } else if (typeof reapplyNativeObjectOverrides === 'function') {
      reapplyNativeObjectOverrides();
    }
    if (typeof reapplyNativeObjectOverrides === 'function') {
      setTimeout(reapplyNativeObjectOverrides, 1200); // Re-apply after async GLB bushes/props finish loading
    }
    if (typeof window.rebuildCirculationNetwork === 'function') {
      window.rebuildCirculationNetwork();
    }

    syncRoadMarkings();
    updateBuildingsQuickList();
    updateHierarchyUI();
    showToast('✅ Đã phục hồi dữ liệu Campus!', '#0284c7');
    return { ok: true };
  }

  function applyWorldTransformToNativeObject(found, t) {
    if (!found || !t || !Array.isArray(t.position)) return;
    const worldPos = new T.Vector3(t.position[0], t.position[1], t.position[2]);
    if (found.parent && found.parent !== scene) {
      found.parent.updateMatrixWorld(true);
      const localPos = found.parent.worldToLocal(worldPos.clone());
      found.position.copy(localPos);
      if (typeof t.rotationY === 'number') {
        const pq = new T.Quaternion();
        found.parent.getWorldQuaternion(pq);
        const pe = new T.Euler().setFromQuaternion(pq, 'YXZ');
        found.rotation.y = t.rotationY - pe.y;
      }
    } else {
      found.position.copy(worldPos);
      if (typeof t.rotationY === 'number') found.rotation.y = t.rotationY;
    }
    if (Array.isArray(t.scale) && t.scale.length === 3) {
      found.scale.set(t.scale[0], t.scale[1], t.scale[2]);
    }
    found.updateMatrixWorld(true);
  }

  function applyDemolishedToScene() {
    if (!demolishedNativeItems.length) return;
    const m = new T.Matrix4();
    const p = new T.Vector3();
    const q = new T.Quaternion();
    const s = new T.Vector3();
    const zMat = new T.Matrix4().makeScale(0, 0, 0);
    for (const item of demolishedNativeItems) {
      if (item.kind === 'instanced' && item.pos) {
        scene.traverse(obj => {
          if (obj.isInstancedMesh && !obj.userData?.isGpuParticles) {
            let updated = false;
            for (let i = 0; i < obj.count; i++) {
              obj.getMatrixAt(i, m);
              m.decompose(p, q, s);
              if (s.lengthSq() < 0.0001) continue;
              p.applyMatrix4(obj.matrixWorld);
              if (Math.hypot(p.x - item.pos[0], p.z - item.pos[1]) < 0.45) {
                obj.setMatrixAt(i, zMat);
                updated = true;
              }
            }
            if (updated) obj.instanceMatrix.needsUpdate = true;
          }
        });
      } else if (item.kind === 'sceneObject') {
        let matchedByName = false;
        if (item.name) {
          const namedObj = scene.getObjectByName(item.name);
          if (
            namedObj &&
            namedObj !== scene &&
            namedObj !== tMesh &&
            namedObj !== nativeWalkwaysGroup &&
            namedObj !== nativeCourtsSmoothGroup &&
            namedObj !== roadsGroup &&
            namedObj.name !== 'batched-static' &&
            namedObj.name !== 'hq-grand-stair-architecture' &&
            namedObj.parent?.name !== 'hq-grand-stair-architecture' &&
            !namedObj.userData?.isProtectedArchitecture &&
            !(layers && Object.values(layers).includes(namedObj)) &&
            !isProtectedBuildingObject(namedObj) &&
            !isBulldozeContainerGroup(namedObj)
          ) {
            // Verify position matches if it's a regenerated street/walkway lamp whose index may have shifted
            let nameOk = true;
            if (/^(campus_walkway_lamp_|a_lamp_boulevard_|a_lamp_park_)/.test(item.name) && (item.origPos || item.pos)) {
              const wp = new T.Vector3();
              namedObj.getWorldPosition(wp);
              const ref = item.origPos || item.pos;
              if (Math.hypot(wp.x - ref[0], wp.z - ref[1]) > 1.2) nameOk = false;
            }
            if (nameOk) {
              namedObj.visible = false;
              namedObj.userData._demolishedByEditor = true;
              matchedByName = true;
            }
          }
        }
        if (matchedByName) continue;

        const targetCoords = [];
        if (Array.isArray(item.origPos)) targetCoords.push(item.origPos);
        if (Array.isArray(item.pos)) targetCoords.push(item.pos);
        if (!targetCoords.length) continue;

        scene.traverse(obj => {
          if (!obj || !obj.visible || obj === scene || obj === tMesh) return;
          if (obj === nativeWalkwaysGroup || obj === nativeCourtsSmoothGroup || obj === roadsGroup) return;
          if (obj.name && (
            obj.name === 'native_campus_walkways_smooth' ||
            obj.name === 'native_campus_courts_smooth' ||
            obj.name === 'city_builder_custom_roads' ||
            obj.name === 'continuous-ground' ||
            obj.name === 'river-only' ||
            obj.name === 'batched-static' ||
            obj.name === 'hq-grand-stair-architecture' ||
            obj.parent?.name === 'hq-grand-stair-architecture' ||
            obj.userData?.isProtectedArchitecture ||
            obj.name.startsWith('native_walk_') ||
            obj.name.startsWith('smooth_court_')
          )) return;
          if (layers && Object.values(layers).includes(obj)) return;
          if (isProtectedBuildingObject(obj)) return;
          if (isRoadOrSurfaceObject(obj)) return;
          // Allow explicit whole grouped props (lamps, gate pillars, benches, planters, traffic lights, mailbox)!
          // Still protect campus-wide container groups!
          const isWholeGroupedProp = Boolean(
            obj.userData?.selectableGroup ||
            obj.userData?.amenityId ||
            obj.userData?.isCustomAsset ||
            obj.userData?.isNativeProp
          );
          if (obj.isGroup && !isWholeGroupedProp && obj.children.length > 0) return;
          if (isBulldozeContainerGroup(obj)) return;

          const b = new T.Box3().setFromObject(obj);
          const sz = b.getSize(new T.Vector3());
          if (Math.max(sz.x, sz.z) > 6.0) return;
          const c = b.getCenter(new T.Vector3());
          const r = Math.min(item.radius || 1.2, 2.5);
          for (const ref of targetCoords) {
            if (Math.hypot(c.x - ref[0], c.z - ref[1]) <= r) {
              obj.visible = false;
              obj.userData._demolishedByEditor = true;
              break;
            }
          }
        });
      }
    }
    // Force critical infrastructure groups to remain visible
    nativeWalkwaysGroup.visible = true;
    nativeCourtsSmoothGroup.visible = true;
    roadsGroup.visible = true;
  }

  function notifySceneVisualsChanged() {
    if (typeof window !== 'undefined') {
      window.markShadowsDirty?.();
      window.__dayNight?.rescanNow?.();
      window.requestRender?.();
    }
  }

  function reapplyNativeObjectOverrides() {
    // 1. Re-apply moved/rotated native whole-group props (matching by name, or origPos if regenerated)
    if (savedNativeObjectTransforms.size > 0) {
      for (const [nativeName, t] of savedNativeObjectTransforms.entries()) {
        let found = scene.getObjectByName(nativeName);
        if (found && Array.isArray(t.position)) {
          const wp = new T.Vector3();
          found.getWorldPosition(wp);
          // Already positioned at its saved world coordinates -> keep untouched on repeat passes!
          if (Math.hypot(wp.x - t.position[0], wp.z - t.position[2]) < 0.25) {
            if (!Array.isArray(found.userData.origWorldPos) && Array.isArray(t.origPos)) {
              found.userData.origWorldPos = t.origPos.slice(0, 2);
            }
            continue;
          }
          if (nativeName.startsWith('campus_walkway_lamp_') && Array.isArray(t.origPos)) {
            if (Math.hypot(wp.x - t.origPos[0], wp.z - t.origPos[1]) > 1.2) found = null;
          }
        }
        if (!found && Array.isArray(t.origPos)) {
          const wp = new T.Vector3();
          scene.traverse(obj => {
            if (found || !obj.visible || !(obj.userData?.selectableGroup || obj.userData?.amenityId)) return;
            obj.getWorldPosition(wp);
            if (Math.hypot(wp.x - t.origPos[0], wp.z - t.origPos[1]) < 0.85) found = obj;
          });
        }
        if (found) {
          if (!Array.isArray(found.userData.origWorldPos) && Array.isArray(t.origPos)) {
            found.userData.origWorldPos = t.origPos.slice(0, 2);
          }
          applyWorldTransformToNativeObject(found, t);
        }
      }
    }
    // 2. Re-apply all deleted/bulldozed native objects & instanced trees/bushes
    applyDemolishedToScene();
    if (typeof notifySceneVisualsChanged === 'function') notifySceneVisualsChanged();
  }

  // Auto-restore on startup: pick the freshest state between disk masterplan.json & localStorage (guarantees 100% consistency across ALL browsers!)
  let didInitialSurfaceRebuild = false;
  try {
    let localState = null;
    const cached = localStorage.getItem(STORAGE_KEY);
    if (cached) localState = JSON.parse(cached);
    let diskState = (typeof initialMasterplan !== 'undefined' && initialMasterplan) ? initialMasterplan : null;
    if (!diskState && !localState && typeof fetch === 'function') {
      try {
        const res = await fetch('./masterplan.json', { cache: 'no-store' });
        if (res.ok) diskState = await res.json();
      } catch {}
    }
    const localTs = Number(localState?.timestamp || 0);
    const diskTs = Number(diskState?.timestamp || 0);
    const localRev = Number(localState?.terrainResetRevision || 0);
    const diskRev = Number(diskState?.terrainResetRevision || 0);
    const diskWins = Boolean(diskState && (diskRev > localRev || (diskRev === localRev && diskTs >= localTs)));
    const bestState = diskWins ? diskState : (localState || diskState);
    if (bestState) {
      if (typeof activeTerrainResetRevision !== 'undefined') {
        activeTerrainResetRevision = Math.max(activeTerrainResetRevision, Number(bestState.terrainResetRevision || 0));
      }
      if (diskWins && (diskRev > localRev || diskTs > localTs) && typeof localStorage?.setItem === 'function') {
        try { localStorage.setItem(STORAGE_KEY, JSON.stringify(diskState)); } catch {}
      }
      await restoreStudioState(bestState);
      didInitialSurfaceRebuild = true;
    }
  } catch (e) {
    console.warn('[Editor] Auto-restore warning:', e);
  }

  // Safety Auto-Heal: ensure native walkways and courts are NEVER 0 or hidden on load
  let didAutoHeal = false;
  if (roads && roads.paths) {
    const activeWalkCount = roads.paths.filter(p => p.class === 1 && !p.hidden).length;
    if (activeWalkCount === 0 && initialNativeWalks.length > 0) {
      console.warn('[Editor] Auto-healing missing walkways...');
      didAutoHeal = true;
      for (let i = roads.paths.length - 1; i >= 0; i--) {
        if (roads.paths[i].class === 1) roads.paths.splice(i, 1);
      }
      for (const iw of initialNativeWalks) {
        const pts = iw.points.map(pt => [pt[0], pt[1]]);
        const curve = new T.CatmullRomCurve3(pts.map(p => new T.Vector3(p[0], 0, p[1])), false, 'centripetal');
        roads.paths.push({
          id: iw.id,
          points: pts,
          width: iw.width || 2.0,
          class: 1,
          hidden: false,
          curve
        });
      }
    }
  }
  if (terrain && terrain.courts) {
    const activeCourtsCount = terrain.courts.filter(c => !c.hidden).length;
    if (activeCourtsCount === 0 && initialNativeCourts.length > 0) {
      console.warn('[Editor] Auto-healing missing courts...');
      didAutoHeal = true;
      terrain.courts.length = 0;
      for (const ic of initialNativeCourts) {
        terrain.courts.push({ ...ic });
      }
    }
  }

  // Ensure critical infrastructure groups are visible (preserve layer visibility settings)
  nativeWalkwaysGroup.visible = true;
  nativeCourtsSmoothGroup.visible = true;
  roadsGroup.visible = true;

  if (!didInitialSurfaceRebuild || didAutoHeal) {
    rebuildTerrainSurfaces({ isInitialBoot: true });
  }

  // =========================================================================
  // 10. UNIFIED AGENT API (window.CampusAgentAPI)
  // =========================================================================
  const agentAPI = {
    // 1. Roads
    toggleGrid: ({ visible = null, snap = null, step = null } = {}) => {
      setGridState({ visible, snap, step });
      return { ok: true, gridVisible, gridSnapEnabled, gridStep };
    },

    getGridState: () => ({ ok: true, visible: gridVisible, snap: gridSnapEnabled, step: gridStep }),

    placeGridRoad: ({ gx, gz, type = 'road_asphalt', step = null }) => {
      const st = step || gridStep;
      placeGridRoadTile(gx, gz, type, st, true);
      saveStudioState();
      return { ok: true, gx, gz, type, totalGridRoads: gridRoadsMap.size };
    },

    placeGridRoadLine: ({ from = [0, 0], to = [0, 5], type = 'road_asphalt', step = null }) => {
      const st = step || gridStep;
      const path = getOrthogonalTilePath(from[0], from[1], to[0], to[1]);
      for (const [gx, gz] of path) {
        placeGridRoadTile(gx, gz, type, st, false);
      }
      saveStudioState();
      return { ok: true, placedCount: path.length, totalGridRoads: gridRoadsMap.size, path };
    },

    removeGridRoad: ({ gx, gz }) => {
      const removed = removeGridRoadTile(gx, gz, true);
      saveStudioState();
      return { ok: removed, gx, gz, totalGridRoads: gridRoadsMap.size };
    },

    getGridRoads: () => {
      const list = [];
      for (const [, t] of gridRoadsMap) {
        list.push({ gx: t.gx, gz: t.gz, step: t.step, type: t.type });
      }
      return { ok: true, count: list.length, tiles: list };
    },

    // Giao lộ mà cơ chế vạch kẻ đang nhận diện: toạ độ, số nhánh (3 = ngã ba, 4 = ngã tư), số vạch qua đường
    getRoadJunctions: () => ({ ok: true, junctions: roads?.getJunctions ? roads.getJunctions() : [] }),

    createPlaza: async ({ points = [], width = 12.0, name = null }) => {
      return await agentAPI.createRoad({ type: 'plaza_park', points, width, name: name || 'Sàn công viên' });
    },

    createRoad: async ({ type = 'road_asphalt', points = [], width = 6.0, name = null }) => {
      if (!points || points.length < 2) {
        return { ok: false, error: 'Points array must contain at least 2 points [x, z]' };
      }
      const roadMesh = generateRoadMesh(points, width, type);
      if (!roadMesh) return { ok: false, error: 'Failed to generate road mesh' };
      roadsGroup.add(roadMesh);
      roadMesh.userData.isCustomRoad = true;

      const roadRecord = {
        id: `road_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
        name: name || (type === 'road_car' ? 'Đường xe chạy' : 'Lối đi bộ'),
        type,
        width,
        points: [...points],
        mesh: roadMesh
      };
      customRoadsList.push(roadRecord);
      roadMesh.userData.roadId = roadRecord.id;
      syncRoadMarkings();
      if (type === 'road_asphalt' || type === 'road_car') rebuildCustomCarRoadsSDF();
      else if (type === 'road_yellow' || type === 'road_walk') rebuildNativeWalkwaysAndCourtsMeshes();

      pushUndo({
        type: 'agent_road_create',
        undo: () => {
          const idx = customRoadsList.findIndex(r => r.id === roadRecord.id);
          if (idx > -1) {
            customRoadsList.splice(idx, 1);
            roadsGroup.remove(roadMesh);
          }
          if (type === 'road_asphalt' || type === 'road_car') rebuildCustomCarRoadsSDF();
          else if (type === 'road_yellow' || type === 'road_walk') rebuildNativeWalkwaysAndCourtsMeshes();
          updateHierarchyUI();
        },
        redo: () => {
          roadsGroup.add(roadMesh);
          customRoadsList.push(roadRecord);
          if (type === 'road_asphalt' || type === 'road_car') rebuildCustomCarRoadsSDF();
          else if (type === 'road_yellow' || type === 'road_walk') rebuildNativeWalkwaysAndCourtsMeshes();
          updateHierarchyUI();
        }
      });

      updateHierarchyUI();
      return { ok: true, id: roadRecord.id, type, width, pointsCount: points.length };
    },

    editRoad: async ({ roadId, points = null, type = null, width = null }) => {
      const road = customRoadsList.find(r => r.id === roadId);
      if (!road) return { ok: false, error: `Road ${roadId} not found` };

      const oldPoints = [...road.points];
      const oldType = road.type;
      const oldWidth = road.width;

      if (points) road.points = [...points];
      if (type) road.type = type;
      if (width) road.width = width;

      if (road.mesh) {
        roadsGroup.remove(road.mesh);
        road.mesh.geometry?.dispose();
      }
      road.mesh = generateRoadMesh(road.points, road.width, road.type);
      if (road.mesh) roadsGroup.add(road.mesh);

      pushUndo({
        type: 'agent_road_edit',
        undo: () => {
          road.points = oldPoints;
          road.type = oldType;
          road.width = oldWidth;
          if (road.mesh) { roadsGroup.remove(road.mesh); road.mesh.geometry?.dispose(); }
          road.mesh = generateRoadMesh(oldPoints, oldWidth, oldType);
          if (road.mesh) roadsGroup.add(road.mesh);
          updateHierarchyUI();
        },
        redo: () => {
          if (road.mesh) { roadsGroup.remove(road.mesh); road.mesh.geometry?.dispose(); }
          road.mesh = generateRoadMesh(road.points, road.width, road.type);
          if (road.mesh) roadsGroup.add(road.mesh);
          updateHierarchyUI();
        }
      });

      updateHierarchyUI();
      return { ok: true, roadId, updated: true };
    },

    deleteRoad: async (roadId) => {
      const res = deleteCustomRoad(roadId);
      return { ok: res, roadId };
    },

    listRoads: () => {
      const custom = customRoadsList.map(r => ({
        id: r.id,
        name: r.name,
        type: r.type,
        width: r.width,
        points: r.points
      }));
      const baseline = (roads && roads.paths) ? roads.paths.map(p => ({
        id: p.id,
        class: p.class,
        width: p.width
      })) : [];
      return { ok: true, customRoads: custom, baselineRoads: baseline };
    },

    // 2. Terrain & Ground
    paintGround: async ({ type = 'dirt', center = [0, 0], radius = 5.0, intensity = 0.4 }) => {
      const hitPoint = new T.Vector3(center[0], terrain.height(center[0], center[1]), center[1]);
      const res = applyPaint(hitPoint, type, radius, intensity);

      pushUndo({
        type: 'agent_paint',
        undo: () => {
          if (baseColorArray && res.prevColors) {
            for (const [k, r, g, b] of res.prevColors) {
              baseColorArray[k * 3] = r;
              baseColorArray[k * 3 + 1] = g;
              baseColorArray[k * 3 + 2] = b;
            }
            terrain.syncLiveBuffers(false, true);
            saveStudioState();
          }
        },
        redo: () => {
          applyPaint(hitPoint, type, radius, intensity);
          saveStudioState();
        }
      });

      saveStudioState();
      return { ok: true, type, center, radius, affectedVertices: res.affectedVertices };
    },

    sculptTerrain: async ({ mode = 'raise', center = [0, 0], radius = 6.0, strength = 0.4, targetHeight = null }) => {
      const hitPoint = new T.Vector3(center[0], terrain.height(center[0], center[1]), center[1]);
      const prevSnaps = activeSculptSnaps = new Map();
      const res = applySculpt(hitPoint, mode, radius, strength, targetHeight);
      activeSculptSnaps = null;
      rebuildTerrainGrid();

      pushUndo({
        type: 'agent_sculpt',
        undo: () => {
          if (res.previousHeights) {
            for (const [k, y] of res.previousHeights) basePosArray[k * 3 + 1] = y;
            terrain.syncLiveBuffers(true, false);
            setSnappedHeights(prevSnaps);
            rebuildTerrainGrid();
            saveStudioState();
          }
        },
        redo: () => {
          applySculpt(hitPoint, mode, radius, strength, targetHeight);
          rebuildTerrainGrid();
          saveStudioState();
        }
      });

      saveStudioState();
      return { ok: true, mode, center, radius, affectedVertices: res.affectedVertices };
    },

    getTerrainHeight: (x, z) => terrain.height(x, z),
    resetTerrain: () => { resetTerrainHeights(); return { ok: true }; },
    resetPaint: () => { resetGroundPaint(); return { ok: true }; },

    // 3. Foliage & Props
    scatterVegetation: async ({
      type = 'tree_round',
      center = [0, 0],
      radius = 10.0,
      count = 5,
      minDistance = 2.0,
      autoAvoidRoads = true
    }) => {
      const placed = await scatterVegetation({ type, center, radius, count, minDistance, autoAvoidRoads });
      return {
        ok: true,
        placedCount: placed.length,
        assets: placed.map(p => ({
          id: p.name,
          type: p.userData?.assetType,
          position: [Number(p.position.x.toFixed(2)), Number(p.position.y.toFixed(2)), Number(p.position.z.toFixed(2))]
        }))
      };
    },

    placeObject: async ({ type = 'tree_round', position = [0, 0, 0], rotationY = 0, scale = 1.0, name = null }) => {
      const root = isCatalogAsset(type) ? await loadCatalogAsset(type) : null;
      const obj = spawnAsset(type, position[0], position[2], scale, rotationY, name, root);
      if (!obj) return { ok: false, error: `Could not load catalog model ${type}` };
      if (position[1] !== 0) obj.position.y = position[1];

      pushUndo({
        type: 'agent_place_object',
        undo: () => {
          scene.remove(obj);
          const idx = customPlacedObjects.indexOf(obj);
          if (idx > -1) customPlacedObjects.splice(idx, 1);
          const cIdx = clickable.indexOf(obj);
          if (cIdx > -1) clickable.splice(cIdx, 1);
          updateHierarchyUI();
        },
        redo: () => {
          scene.add(obj);
          customPlacedObjects.push(obj);
          clickable.push(obj);
          updateHierarchyUI();
        }
      });

      updateHierarchyUI();
      return {
        ok: true,
        id: obj.name,
        type,
        position: [Number(obj.position.x.toFixed(2)), Number(obj.position.y.toFixed(2)), Number(obj.position.z.toFixed(2))],
        rotationY: Number(obj.rotation.y.toFixed(3)),
        scale: Number(obj.scale.x.toFixed(2))
      };
    },

    deleteObject: async (idOrObject) => {
      const target = typeof idOrObject === 'string'
        ? customPlacedObjects.find(o => o.name === idOrObject)
        : idOrObject;
      if (!target) return { ok: false, error: 'Object not found' };

      selectCustomObject(target);
      const res = deleteSelectedAsset();
      return { ok: res, deletedId: target.name };
    },

    duplicateObject: async (idOrObject, offset = [1.5, 0, 1.5]) => {
      const target = typeof idOrObject === 'string'
        ? customPlacedObjects.find(o => o.name === idOrObject)
        : idOrObject;
      if (!target) return { ok: false, error: 'Object not found' };

      selectCustomObject(target);
      const clone = await duplicateSelected(offset);
      return {
        ok: !!clone,
        originalId: target.name,
        cloneId: clone ? clone.name : null,
        position: clone ? [clone.position.x, clone.position.y, clone.position.z] : null
      };
    },

    clearVegetation: () => {
      clearAllCustomAssets();
      return { ok: true };
    },

    // 4. Object Transformations
    selectObject: (idOrObject) => {
      if (typeof idOrObject === 'string') {
        if (buildingFootprints.has(idOrObject)) {
          selectBuilding(idOrObject);
          return { ok: true, type: 'building', id: idOrObject };
        }
        const custom = customPlacedObjects.find(o => o.name === idOrObject);
        if (custom) {
          selectCustomObject(custom);
          return { ok: true, type: 'custom_asset', id: idOrObject };
        }
        return { ok: false, error: `Object ${idOrObject} not found` };
      }
      selectCustomObject(idOrObject);
      return { ok: true, id: idOrObject.name };
    },

    deselect: () => {
      deselect();
      return { ok: true };
    },

    getSelectedObject: () => {
      if (!selectedObject) return { ok: true, selected: null };
      const grp = selectedObject.group || selectedObject;
      return {
        ok: true,
        selected: {
          id: selectedObject.id || grp.name,
          name: selectedObject.name || grp.name,
          type: selectedObject.grade ? 'building' : (grp.userData?.assetType || 'custom_prop'),
          position: [Number(grp.position.x.toFixed(2)), Number(grp.position.y.toFixed(2)), Number(grp.position.z.toFixed(2))],
          rotationY: Number(grp.rotation.y.toFixed(3)),
          scale: Number(grp.scale.x.toFixed(2))
        }
      };
    },

    rotateObject: async (idOrObject, angleDeg = 90) => {
      let target = null;
      if (typeof idOrObject === 'string') {
        if (buildingFootprints.has(idOrObject)) target = buildingFootprints.get(idOrObject);
        else target = customPlacedObjects.find(o => o.name === idOrObject);
      } else {
        target = idOrObject;
      }
      if (!target) return { ok: false, error: 'Target object not found' };
      const grp = target.group || target;
      selectedObject = target;
      rotateSelectedObject(angleDeg);
      const deg = Math.round((grp.rotation.y * 180) / Math.PI) % 360;
      return { ok: true, id: target.id || target.name, rotationDeg: deg };
    },

    moveObject: async (idOrObject, { position = null, rotationY = null, scale = null }) => {
      let target = null;
      if (typeof idOrObject === 'string') {
        if (buildingFootprints.has(idOrObject)) target = buildingFootprints.get(idOrObject);
        else target = customPlacedObjects.find(o => o.name === idOrObject);
      } else {
        target = idOrObject;
      }
      if (!target) return { ok: false, error: 'Target object not found' };

      const grp = target.group || target;
      const oldPos = [grp.position.x, grp.position.y, grp.position.z];
      const oldRot = grp.rotation.y;
      const oldScale = grp.scale.x;

      if (position) {
        grp.position.set(position[0], position[1] !== undefined ? position[1] : terrain.height(position[0], position[2]), position[2]);
      }
      if (rotationY !== null && rotationY !== undefined) {
        grp.rotation.y = rotationY;
      }
      if (scale !== null && scale !== undefined) {
        grp.scale.set(scale, scale, scale);
      }

      onTransformChange();

      pushUndo({
        type: 'agent_move_object',
        undo: () => {
          grp.position.set(...oldPos);
          grp.rotation.y = oldRot;
          grp.scale.set(oldScale, oldScale, oldScale);
          onTransformChange();
        },
        redo: () => {
          if (position) grp.position.set(position[0], position[1], position[2]);
          if (rotationY !== null) grp.rotation.y = rotationY;
          if (scale !== null) grp.scale.set(scale, scale, scale);
          onTransformChange();
        }
      });

      const col = evaluateCollision(target);
      return {
        ok: true,
        id: target.id || grp.name,
        newPosition: [grp.position.x, grp.position.y, grp.position.z],
        rotationY: grp.rotation.y,
        scale: grp.scale.x,
        collision: col
      };
    },

    // 5. Materials
    setMaterial: (idOrObject, props) => {
      let target = null;
      if (typeof idOrObject === 'string') {
        if (buildingFootprints.has(idOrObject)) target = buildingFootprints.get(idOrObject).group;
        else target = customPlacedObjects.find(o => o.name === idOrObject);
      } else {
        target = idOrObject;
      }
      if (!target) return { ok: false, error: 'Target not found' };

      const res = setMaterialProperties(target, props);
      return { ok: res, targetId: idOrObject, updatedProps: props };
    },

    getMaterial: (idOrObject) => {
      let target = null;
      if (typeof idOrObject === 'string') {
        if (buildingFootprints.has(idOrObject)) target = buildingFootprints.get(idOrObject).group;
        else target = customPlacedObjects.find(o => o.name === idOrObject);
      } else {
        target = idOrObject;
      }
      if (!target) return { ok: false, error: 'Target not found' };
      const mat = getObjectPrimaryMaterial(target);
      if (!mat) return { ok: false, error: 'No material found' };
      return {
        ok: true,
        color: mat.color ? '#' + mat.color.getHexString() : null,
        roughness: mat.roughness,
        metalness: mat.metalness,
        opacity: mat.opacity
      };
    },

    // 6. Scene Hierarchy & Inspection
    getSceneHierarchy,
    getObjectInfo: (idOrObject) => {
      let target = null;
      let isBld = false;
      if (typeof idOrObject === 'string') {
        if (buildingFootprints.has(idOrObject)) {
          target = buildingFootprints.get(idOrObject);
          isBld = true;
        } else {
          target = customPlacedObjects.find(o => o.name === idOrObject);
        }
      } else {
        target = idOrObject;
      }
      if (!target) return { ok: false, error: 'Object not found' };

      const grp = target.group || target;
      const box = new T.Box3().setFromObject(grp);
      const size = new T.Vector3();
      box.getSize(size);

      const col = evaluateCollision(target);

      return {
        ok: true,
        id: target.id || grp.name,
        name: target.name || grp.name,
        isBuilding: isBld,
        position: [grp.position.x, grp.position.y, grp.position.z],
        rotationY: grp.rotation.y,
        scale: [grp.scale.x, grp.scale.y, grp.scale.z],
        bounds: {
          min: [box.min.x, box.min.y, box.min.z],
          max: [box.max.x, box.max.y, box.max.z],
          dimensions: [size.x, size.y, size.z]
        },
        collision: col
      };
    },

    // 7. Spatial & Collision Validation
    validateCollisions: (targetIdOrObject = null) => {
      if (targetIdOrObject) {
        let target = null;
        if (typeof targetIdOrObject === 'string') {
          if (buildingFootprints.has(targetIdOrObject)) target = buildingFootprints.get(targetIdOrObject);
          else target = customPlacedObjects.find(o => o.name === targetIdOrObject);
        } else {
          target = targetIdOrObject;
        }
        if (!target) return { ok: false, error: 'Target not found' };
        const res = evaluateCollision(target);
        return { ok: true, safe: res.safe, result: res };
      }
      return evaluateAllCollisions();
    },

    // 8. Undo, Redo, Persistence
    undo: () => executeUndo(),
    redo: () => executeRedo(),
    saveScene: () => saveStudioState(),
    loadScene: restoreStudioState,
    getSceneState: () => ({ ok: true, state: serializeStudioState() }),
    resetScene: () => {
      resetTerrainHeights();
      resetGroundPaint();
      clearCustomRoads();
      clearAllCustomAssets();
      localStorage.removeItem(STORAGE_KEY);
      showToast('Đã đặt lại toàn bộ Campus về mặc định', '#64748b');
      return { ok: true };
    },

    // 9. Camera & Rendering
    renderView: (viewName) => {
      if (views && views[viewName] && viewFn) {
        viewFn(viewName, { immediate: true });
        return { ok: true, view: viewName, camera: views[viewName] };
      }
      return { ok: false, error: `View '${viewName}' not found` };
    },

    setCamera: ({ position, target, span = null }) => {
      if (position) camera.position.set(...position);
      if (target) {
        controls.target.set(...target);
        camera.lookAt(...target);
      }
      if (span && sync) sync();
      controls.update();
      return { ok: true, position, target };
    },

    captureScreenshot: async (filename = 'campus_screenshot.png') => {
      try {
        renderer.render(scene, camera);
        const dataUrl = renderer.domElement.toDataURL('image/png');
        if (filename) {
          const a = document.createElement('a');
          a.href = dataUrl;
          a.download = filename;
          a.click();
        }
        return { ok: true, dataUrlLength: dataUrl.length };
      } catch (e) {
        return { ok: false, error: e.message };
      }
    },

    compareSceneWithBaseline: () => {
      const shifts = [];
      for (const b of L.buildings) {
        const fp = buildingFootprints.get(b.id);
        if (fp) {
          const p = fp.group.position;
          const orig = b.position || [0, 0, 0];
          const dist = Math.hypot(p.x - orig[0], p.z - orig[2]);
          if (dist > 0.1) {
            shifts.push({
              id: b.id,
              name: b.name,
              originalPosition: orig,
              currentPosition: [p.x, p.y, p.z],
              shiftDistance: Number(dist.toFixed(2))
            });
          }
        }
      }
      return {
        ok: true,
        identical: shifts.length === 0,
        shiftedBuildingsCount: shifts.length,
        shifts
      };
    }
  };


  // =========================================================================
  // QUICK LIST HELPERS: BUILDINGS & PROPS
  // =========================================================================
  function updateBuildingsQuickList() {
    const listEl = document.querySelector('#buildings-quick-list');
    if (!listEl) return;
    let html = '';
    for (const [id, fp] of buildingFootprints) {
      const isSelected = selectedObject && (selectedObject.id === id || selectedObject.name === id);
      const p = fp.group.position;
      html += `
        <div class="bld-quick-item" data-id="${id}" style="padding:4px 6px;margin-bottom:2px;cursor:pointer;border-radius:4px;background:${isSelected ? '#dcfce7' : '#ffffff'};border:1px solid ${isSelected ? '#059669' : '#e2e8f0'};display:flex;justify-content:space-between;align-items:center;">
          <span style="font-weight:${isSelected ? 'bold' : 'normal'};color:${isSelected ? '#065f46' : '#1e293b'};">${fp.name}</span>
          <span style="font-family:monospace;color:#64748b;font-size:8px;">[${p.x.toFixed(1)}, ${p.z.toFixed(1)}]</span>
        </div>`;
    }
    listEl.innerHTML = html;
    listEl.querySelectorAll('.bld-quick-item').forEach(el => {
      el.onclick = () => {
        const id = el.dataset.id;
        const bld = selectBuilding(id);
        if (bld) {
          const p = bld.group.position;
          controls.target.set(p.x, p.y + 4, p.z);
          camera.position.set(p.x + 22, p.y + 24, p.z + 22);
          controls.update();
        }
      };
    });
  }

  function updatePropsListUI() {
    const listEl = document.querySelector('#props-placed-list');
    if (!listEl) return;
    const props = customPlacedObjects.filter(o => o.userData?.isProp);
    if (props.length === 0) {
      listEl.innerHTML = '<span style="color:#94a3b8;font-style:italic;">Chưa có đồ trang trí nào. Click xuống đất để đặt!</span>';
      return;
    }
    let html = '';
    for (const obj of props) {
      const isSelected = selectedObject === obj;
      const p = obj.position;
      const typeLabel = {
        bench: '🪑 Ghế ngồi gỗ',
        lamp: '💡 Đèn sân vườn',
        rock: '🪨 Tảng đá cảnh',
        trash_can: '🗑️ Thùng rác',
        signpost: '🪧 Biển chỉ dẫn'
      }[obj.userData?.assetType] || 'Đạo cụ';
      html += `
        <div class="prop-list-item" data-name="${obj.name}" style="padding:3px 5px;margin-bottom:2px;cursor:pointer;border-radius:4px;background:${isSelected ? '#fef3c7' : '#ffffff'};border:1px solid ${isSelected ? '#d97706' : '#e2e8f0'};display:flex;justify-content:space-between;align-items:center;">
          <span style="font-weight:${isSelected ? 'bold' : 'normal'};color:${isSelected ? '#92400e' : '#1e293b'};">${typeLabel}</span>
          <span style="font-family:monospace;color:#64748b;font-size:8px;">[${p.x.toFixed(1)}, ${p.z.toFixed(1)}]</span>
        </div>`;
    }
    listEl.innerHTML = html;
    listEl.querySelectorAll('.prop-list-item').forEach(el => {
      el.onclick = () => {
        const name = el.dataset.name;
        const target = customPlacedObjects.find(o => o.name === name);
        if (target) {
          selectCustomObject(target);
          controls.target.set(target.position.x, target.position.y + 1.5, target.position.z);
          controls.update();
        }
      };
    });
  }

  function updateFoliageListUI() {
    const listEl = document.querySelector('#foliage-placed-list');
    if (!listEl) return;
    const foliage = customPlacedObjects.filter(o => o.userData?.isFoliage);
    if (foliage.length === 0) {
      listEl.innerHTML = '<span style="color:#94a3b8;font-style:italic;">Chưa có cây tự trồng nào. Click xuống đất để trồng!</span>';
      return;
    }
    let html = '';
    for (const obj of foliage) {
      const isSelected = selectedObject === obj;
      const p = obj.position;
      const typeLabel = {
        garden1: '🌿 Bụi cây Garden 1',
        plant_bushSmall: '🌱 Bụi cỏ nhỏ',
        plant_bush: '🌿 Bụi cây tròn',
        plant_bushDetailed: '🍀 Bụi cây lá dày',
        tree2: '🌳 Cây tán tròn (Tree 2)',
        tree6: '🌲 Cây tùng (Tree 6)',
        tree_round: '🌳 Cây tán tròn',
        tree_pine: '🌲 Cây thông cao',
        bush: '🌿 Bụi cây cảnh',
        flower_patch: '🌸 Khóm hoa'
      }[obj.userData?.assetType] || 'Cây xanh';
      html += `
        <div class="foliage-list-item" data-name="${obj.name}" style="padding:3px 5px;margin-bottom:2px;cursor:pointer;border-radius:4px;background:${isSelected ? '#dcfce7' : '#ffffff'};border:1px solid ${isSelected ? '#059669' : '#e2e8f0'};display:flex;justify-content:space-between;align-items:center;">
          <span style="font-weight:${isSelected ? 'bold' : 'normal'};color:${isSelected ? '#065f46' : '#1e293b'};">${typeLabel}</span>
          <span style="font-family:monospace;color:#64748b;font-size:8px;">[${p.x.toFixed(1)}, ${p.z.toFixed(1)}]</span>
        </div>`;
    }
    listEl.innerHTML = html;
    listEl.querySelectorAll('.foliage-list-item').forEach(el => {
      el.onclick = () => {
        const name = el.dataset.name;
        const target = customPlacedObjects.find(o => o.name === name);
        if (target) {
          selectCustomObject(target);
          controls.target.set(target.position.x, target.position.y + 1.5, target.position.z);
          controls.update();
          updateFoliageListUI();
        }
      };
    });
  }

    // Expose global Agent API
  window.CampusAgentAPI = agentAPI;
  window.campusAPI = agentAPI;
  window.CampusEditor = {
    api: agentAPI,
    save: saveStudioState,
    load: restoreStudioState,
    undo: executeUndo,
    redo: executeRedo
  };

  // =========================================================================
  // 11. MOUSE & POINTER DISPATCHER
  // =========================================================================
  const raycaster = new T.Raycaster();
  const mouse = new T.Vector2();
  let isPointerDown = false;
  let isShiftDown = false;
  let lastSprayTime = 0;

    function nudgeSelectedObject(direction) {
    if (!selectedObject) {
      showToast('ℹ️ Please click/select an object, building, or road handle first to nudge with WASD!', '#64748b');
      return false;
    }

    const step = (typeof gridStep === 'number' && gridStep > 0) ? gridStep : 1.0;

    // Determine grid step direction relative to camera
    const camRight = new T.Vector3(1, 0, 0).applyQuaternion(camera.quaternion);
    camRight.y = 0;
    if (camRight.lengthSq() < 0.0001) camRight.set(1, 0, 0);
    else camRight.normalize();

    const screenFwd = new T.Vector3(0, 1, 0).cross(camRight).normalize();

    let targetVec = new T.Vector3();
    if (direction === 'up') targetVec.copy(screenFwd);
    else if (direction === 'down') targetVec.copy(screenFwd).negate();
    else if (direction === 'left') targetVec.copy(camRight).negate();
    else if (direction === 'right') targetVec.copy(camRight);

    let dx = 0, dz = 0;
    if (Math.abs(targetVec.x) > Math.abs(targetVec.z)) {
      dx = targetVec.x > 0 ? step : -step;
    } else {
      dz = targetVec.z > 0 ? step : -step;
    }

    // 1. If selectedObject is nativeProxyObj (Walkway node or Orange court)
    if (selectedObject === nativeProxyObj) {
      if (selectedNativeWalk) {
        const { path, pointIndex } = selectedNativeWalk;
        if (isAccessRoadBridgeNode(path, pointIndex)) {
          showToast('🛣️ Không thể di chuyển mốc trên mặt cầu!', '#d97706');
          return false;
        }
        const curPt = path.points[pointIndex];
        const oldX = curPt[0], oldZ = curPt[1];
        const newX = Math.round((oldX + dx) * 10) / 10;
        const newZ = Math.round((oldZ + dz) * 10) / 10;

        // Find connected junction nodes
        const connectedNodes = [];
        if (roads && roads.paths) {
          for (const p of roads.paths) {
            if (p.hidden || p.class !== 1 || !p.points) continue;
            p.points.forEach((pcoord, idx) => {
              if (Math.hypot(pcoord[0] - oldX, pcoord[1] - oldZ) < 0.25) {
                connectedNodes.push({ path: p, pointIndex: idx, origPt: [pcoord[0], pcoord[1]] });
              }
            });
          }
        }

        // Apply new position to all connected nodes
        for (const node of connectedNodes) {
          if (node.path.points && node.path.points[node.pointIndex]) {
            node.path.points[node.pointIndex] = [newX, newZ];
          }
        }

        nativeProxyObj.position.set(newX, terrain.height(newX, newZ) + 0.22, newZ);
        rebuildTerrainSurfaces();
        syncNativeSurfaceUI();
        updateSelectTargetInfoUI();

        pushUndo({
          type: 'nudge_walk',
          paths: connectedNodes.map(node => node.path),
          undo: () => {
            for (const node of connectedNodes) {
              if (node.path.points && node.path.points[node.pointIndex]) {
                node.path.points[node.pointIndex] = [node.origPt[0], node.origPt[1]];
              }
            }
            nativeProxyObj.position.set(oldX, terrain.height(oldX, oldZ) + 0.22, oldZ);
            rebuildTerrainSurfaces();
            syncNativeSurfaceUI();
            updateSelectTargetInfoUI();
            saveStudioState();
          },
          redo: () => {
            for (const node of connectedNodes) {
              if (node.path.points && node.path.points[node.pointIndex]) {
                node.path.points[node.pointIndex] = [newX, newZ];
              }
            }
            nativeProxyObj.position.set(newX, terrain.height(newX, newZ) + 0.22, newZ);
            rebuildTerrainSurfaces();
            syncNativeSurfaceUI();
            updateSelectTargetInfoUI();
            saveStudioState();
          }
        });

        showToast(`🟡 Moved walk node #${pointIndex + 1} to [${newX.toFixed(1)}, ${newZ.toFixed(1)}]`, '#ca8a04');
        return true;
      } else if (selectedNativeCourt) {
        const c = selectedNativeCourt;
        const oldX = c.x, oldZ = c.z;
        const newX = Math.round((oldX + dx) * 10) / 10;
        const newZ = Math.round((oldZ + dz) * 10) / 10;
        c.x = newX; c.z = newZ;
        nativeProxyObj.position.set(newX, terrain.height(newX, newZ) + 0.22, newZ);
        rebuildTerrainSurfaces();
        syncNativeSurfaceUI();
        updateSelectTargetInfoUI();

        pushUndo({
          type: 'nudge_court',
          court: c,
          undo: () => {
            c.x = oldX; c.z = oldZ;
            nativeProxyObj.position.set(oldX, terrain.height(oldX, oldZ) + 0.22, oldZ);
            rebuildTerrainSurfaces();
            syncNativeSurfaceUI();
            updateSelectTargetInfoUI();
            saveStudioState();
          },
          redo: () => {
            c.x = newX; c.z = newZ;
            nativeProxyObj.position.set(newX, terrain.height(newX, newZ) + 0.22, newZ);
            rebuildTerrainSurfaces();
            syncNativeSurfaceUI();
            updateSelectTargetInfoUI();
            saveStudioState();
          }
        });

        showToast(`🟠 Moved court ${c.id} to [${newX.toFixed(1)}, ${newZ.toFixed(1)}]`, '#ea580c');
        return true;
      }
    }

    // 2. If selectedObject is building, prop, or foliage
    const grp = selectedObject.group || selectedObject;
    if (grp && grp.position) {
      const oldPos = grp.position.clone();
      const newX = Math.round((oldPos.x + dx) * 10) / 10;
      const newZ = Math.round((oldPos.z + dz) * 10) / 10;
      grp.position.x = newX;
      grp.position.z = newZ;
      if (groundSnapEnabled && !transformControls.showY) {
        grp.position.y = terrain.height(newX, newZ);
      }
      if (grp.userData?.footprint) {
        grp.userData.footprint.position.set(newX, grp.position.y + 0.04, newZ);
      }
      onTransformChange();
      if (typeof evaluateAllCollisions === 'function') evaluateAllCollisions();

      pushUndo({
        type: 'nudge_object',
        undo: () => {
          grp.position.copy(oldPos);
          if (grp.userData?.footprint) grp.userData.footprint.position.set(oldPos.x, oldPos.y + 0.04, oldPos.z);
          onTransformChange();
          if (typeof evaluateAllCollisions === 'function') evaluateAllCollisions();
          saveStudioState();
        },
        redo: () => {
          grp.position.x = newX;
          grp.position.z = newZ;
          if (groundSnapEnabled && !transformControls.showY) grp.position.y = terrain.height(newX, newZ);
          if (grp.userData?.footprint) grp.userData.footprint.position.set(newX, grp.position.y + 0.04, newZ);
          onTransformChange();
          if (typeof evaluateAllCollisions === 'function') evaluateAllCollisions();
          saveStudioState();
        }
      });

      showToast(`📦 Moved object to [${newX.toFixed(1)}, ${newZ.toFixed(1)}]`, '#10b981');
      return true;
    }

    return false;
  }


  function isEditableElement(el) {
    return !!el && (['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) || el.isContentEditable === true);
  }

  function handleEditorKeydown(e) {
    // 1. Global Editor Undo / Redo / Save (intentionally works even right after closing Edit Mode to inspect clean Campus!)
    const isTyping = isEditableElement(e.target) || isEditableElement(document.activeElement);
    if (!isTyping && (e.ctrlKey || e.metaKey) && (e.key === 'z' || e.key === 'Z')) {
      e.preventDefault();
      if (e.shiftKey) executeRedo();
      else executeUndo();
      return;
    }
    if (!isTyping && (e.ctrlKey || e.metaKey) && (e.key === 'y' || e.key === 'Y')) {
      e.preventDefault();
      executeRedo();
      return;
    }
    if (!isTyping && (e.ctrlKey || e.metaKey) && (e.key === 's' || e.key === 'S')) {
      e.preventDefault();
      saveStudioState(true);
      showToast('💾 Saved campus studio successfully! [Ctrl+S]', '#059669');
      return;
    }

    // All other transform/edit shortcuts ONLY run while Edit Mode [E] is open!
    if (!editModeActive) return;

    if (!isTyping && (e.code === 'ArrowUp' || e.code === 'ArrowDown' || e.code === 'ArrowLeft' || e.code === 'ArrowRight')) {
      // camera-director.js moves the camera for arrow keys, once per frame
      e.preventDefault();
      return;
    }

    // 2. WASD KEYS: Nudge selected object by 1 grid cell (Up, Down, Left, Right) — ONLY while an object is selected in Edit Mode!
    if (!isTyping && selectedObject && !e.ctrlKey && !e.metaKey && !e.altKey && (e.code === 'KeyW' || e.code === 'KeyS' || e.code === 'KeyA' || e.code === 'KeyD')) {
      if (e.code === 'KeyW') nudgeSelectedObject('up');
      else if (e.code === 'KeyS') nudgeSelectedObject('down');
      else if (e.code === 'KeyA') nudgeSelectedObject('left');
      else if (e.code === 'KeyD') nudgeSelectedObject('right');
      e.preventDefault();
      return;
    }

    if (e.key === 'Enter') {
      if (activeTab === 'roads' && currentRoadPoints.length >= 2) {
        finishCurrentRoad();
      }
    }
    if (e.key === 'Escape') {
      if (activeTab === 'roads' && currentRoadPoints.length > 0) {
        for (const h of currentControlHandles) scene.remove(h);
        currentControlHandles = [];
        currentRoadPoints = [];
        rebuildCurrentRoadPreview();
        const ptCountEl = document.querySelector('#road-points-count');
        if (ptCountEl) ptCountEl.textContent = '• Đã hủy vẽ đường. Click để vẽ lại từ đầu.';
      } else {
        deselect();
        deselectRoad();
      }
    }
    if (e.key === 'Shift') {
      isShiftDown = true;
      if (activeTab === 'terrain') {
        controls.enabled = false;
        document.body.style.cursor = 'crosshair';
      }
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      if (!isTyping) {
        if (selectedRoad) {
          deleteCustomRoad(selectedRoad.id);
          deselectRoad();
        } else if (selectedObject) {
          deleteSelectedAsset();
        } else if (activeTab === 'roads' && currentRoadPoints.length > 0) {
          undoLastRoadPoint();
        }
      }
    } else if ((e.ctrlKey || e.metaKey) && (e.key === 'd' || e.key === 'D')) {
      e.preventDefault();
      duplicateSelected();
    } else if (!isTyping && (e.key === 'r' || e.key === 'R')) {
      if (selectedObject) {
        rotateSelectedObject(90);
      } else {
        document.querySelector('#btn-mode-rotate')?.click();
      }
    }
  }

  window.addEventListener('keydown', handleEditorKeydown);

  window.addEventListener('keyup', e => {
    if (e.key === 'Shift') {
      isShiftDown = false;
      flattenTargetY = null;
      if (editModeActive && activeTab === 'terrain') {
        controls.enabled = true;
        document.body.style.cursor = 'default';
      }
    }
  });

  // =========================================================================
  // SIMCITY-STYLE GHOST PREVIEW, UNIVERSAL BULLDOZER & GRID ROAD DISPATCHER
  // =========================================================================
  const ghostGroup = new T.Group();
  ghostGroup.name = 'simcity-placement-ghost';
  ghostGroup.visible = false;
  scene.add(ghostGroup);

  const ghostRingGeo = new T.RingGeometry(1.05, 1.32, 32);
  ghostRingGeo.rotateX(-Math.PI / 2);
  const ghostRingMat = new T.MeshBasicMaterial({ color: 0x10b981, side: T.DoubleSide, transparent: true, opacity: 0.88 });
  const ghostRing = new T.Mesh(ghostRingGeo, ghostRingMat);
  ghostGroup.add(ghostRing);

  const ghostBoxGeo = new T.CylinderGeometry(0.75, 0.85, 1.5, 16);
  const ghostBoxMat = new T.MeshBasicMaterial({ color: 0x34d399, wireframe: true, transparent: true, opacity: 0.65 });
  const ghostBody = new T.Mesh(ghostBoxGeo, ghostBoxMat);
  ghostBody.position.y = 0.75;
  ghostGroup.add(ghostBody);

  let ghostRotationY = 0;
  let bulldozeHoveredTarget = null; // { kind: 'gridRoad'|'splineRoad'|'customAsset'|'instancedMesh'|'sceneObject', ... }
  let isDraggingRoad = false;
  let lastDragTile = null;
  let boxStartTile = null;
  let dragRoadBatch = [];
  let eyedropperActive = false;
  let isDraggingAssetLine = false;
  let assetLineStartPt = null;
  const _demolishedRuntimeSnapshots = [];

  const linePreviewGeo = new T.BufferGeometry().setFromPoints([new T.Vector3(), new T.Vector3()]);
  const linePreviewMat = new T.LineBasicMaterial({ color: 0x0284c7, depthTest: false, transparent: true, opacity: 0.9 });
  const linePreviewMesh = new T.Line(linePreviewGeo, linePreviewMat);
  linePreviewMesh.renderOrder = 35;
  linePreviewMesh.visible = false;
  scene.add(linePreviewMesh);

  async function placeAssetLine(type, p0, p1, spacing = 4.0) {
    const root = isCatalogAsset(type) ? await loadCatalogAsset(type) : null;
    if (isCatalogAsset(type) && !root) return [];
    const dx = p1.x - p0.x;
    const dz = p1.z - p0.z;
    const dist = Math.hypot(dx, dz);
    const steps = Math.max(1, Math.floor(dist / Math.max(1.0, spacing)));
    const rotY = dist > 0.2 ? Math.atan2(dx, dz) : ghostRotationY;
    const placed = [];
    for (let i = 0; i <= steps; i++) {
      const t = steps === 0 ? 0 : i / steps;
      const x = Number((p0.x + dx * t).toFixed(2));
      const z = Number((p0.z + dz * t).toFixed(2));
      const obj = spawnAsset(type, x, z, 1.0, rotY, null, root);
      if (obj) placed.push(obj);
    }
    if (placed.length > 0) {
      pushUndo({
        type: 'place_asset_line',
        undo: () => {
          for (const o of placed) {
            scene.remove(o);
            const idx = customPlacedObjects.indexOf(o);
            if (idx > -1) customPlacedObjects.splice(idx, 1);
            const cIdx = clickable.indexOf(o);
            if (cIdx > -1) clickable.splice(cIdx, 1);
          }
          deselect();
          updateHierarchyUI();
          updatePropsListUI();
          updateFoliageListUI();
          saveStudioState();
        },
        redo: () => {
          for (const o of placed) {
            scene.add(o);
            customPlacedObjects.push(o);
            clickable.push(o);
          }
          updateHierarchyUI();
          updatePropsListUI();
          updateFoliageListUI();
          saveStudioState();
        }
      });
      selectCustomObject(placed[placed.length - 1]);
      updatePropsListUI();
      updateFoliageListUI();
      saveStudioState();
      showToast(`📏 Đã rải hàng ${placed.length} đối tượng thẳng tắp! (Bấm Ctrl+Z để hoàn tác)`, '#0284c7');
    }
    return placed;
  }

  function restoreAllDemolishedNativeItems() {
    for (const id of deletedBuildings.keys()) setBuildingDeleted(id, false);
    updateBuildingsQuickList();
    for (const snap of _demolishedRuntimeSnapshots) {
      if (snap.kind === 'instanced' && snap.mesh) {
        snap.mesh.setMatrixAt(snap.instanceId, snap.origMatrix);
        snap.mesh.instanceMatrix.needsUpdate = true;
      } else if (snap.kind === 'sceneObject' && snap.object) {
        snap.object.visible = true;
        delete snap.object.userData._demolishedByEditor;
      }
    }
    _demolishedRuntimeSnapshots.length = 0;
    demolishedNativeItems.length = 0;
    savedNativeObjectTransforms.clear();
    scene.traverse(obj => {
      if (obj.userData?.isNativeProp || obj.userData?._demolishedByEditor) {
        obj.visible = true;
        delete obj.userData._demolishedByEditor;
      }
    });
    if (roads && roads.paths) {
      for (const p of roads.paths) {
        if (p.class === 1) p.hidden = false;
      }
    }
    if (terrain && terrain.courts) {
      for (const c of terrain.courts) {
        c.hidden = false;
      }
    }
    nativeWalkwaysGroup.visible = true;
    nativeCourtsSmoothGroup.visible = true;
    roadsGroup.visible = true;
    if (layers) {
      for (const l of Object.values(layers)) {
        if (l) l.visible = true;
      }
    }
    rebuildTerrainSurfaces();
    saveStudioState(true);
    showToast('✨ Đã khôi phục 100% đường xá, cây cối & cảnh quan gốc!', '#059669');
  }

  function promoteNativeTargetToEditable(target) {
    if (!target) return null;
    if (target.kind === 'instancedMesh') {
      const instMesh = target.object;
      const instId = target.instanceId;
      const savedMat = target.origMatrix.clone();
      const rec = {
        kind: 'instanced',
        pos: [Number(target.worldPos.x.toFixed(2)), Number(target.worldPos.z.toFixed(2))]
      };
      demolishedNativeItems.push(rec);
      _demolishedRuntimeSnapshots.push({ kind: 'instanced', mesh: instMesh, instanceId: instId, origMatrix: savedMat });
      instMesh.setMatrixAt(instId, _zeroMat);
      instMesh.instanceMatrix.needsUpdate = true;

      // Create an individual editable 3D Mesh at that EXACT world transform (full matrixWorld * savedMat!)
      instMesh.updateMatrixWorld(true);
      const worldMat = instMesh.matrixWorld.clone().multiply(savedMat);
      const pos = new T.Vector3();
      const quat = new T.Quaternion();
      const scl = new T.Vector3();
      worldMat.decompose(pos, quat, scl);

      const group = new T.Group();
      group.name = `native_promoted_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
      group.position.copy(pos);
      group.quaternion.copy(quat);
      group.scale.copy(scl);

      group.add(createEditableInstance(instMesh));

      group.userData.isCustomAsset = true;
      group.userData.isFoliage = true;
      group.userData.assetType = instMesh.userData.studioAssetType || 'tree_round';
      scene.add(group);
      customPlacedObjects.push(group);
      clickable.push(group);

      selectCustomObject(group);
      updateFoliageListUI();
      saveStudioState();
      showToast('👆 Đã tách cây cảnh quan gốc để Sếp tự do Kéo / Xoay / Nhân bản!', '#059669');
      return group;
    }

    if (target.kind === 'sceneObject' && target.object) {
      const obj = target.object;
      obj.updateMatrixWorld(true);
      const box = new T.Box3().setFromObject(obj);
      const center = box.getCenter(new T.Vector3());
      const worldObjPos = new T.Vector3();
      obj.getWorldPosition(worldObjPos);
      // If object is already a whole grouped amenity/prop sitting under an identity-matrix container, attach directly without wrapping!
      let parentIsIdentity = !obj.parent || obj.parent === scene;
      if (!parentIsIdentity && obj.parent) {
        obj.parent.updateMatrixWorld(true);
        const pm = obj.parent.matrixWorld.elements;
        parentIsIdentity =
          Math.abs(pm[12]) < 1e-4 && Math.abs(pm[13]) < 1e-4 && Math.abs(pm[14]) < 1e-4 &&
          Math.abs(pm[0] - 1) < 1e-4 && Math.abs(pm[5] - 1) < 1e-4 && Math.abs(pm[10] - 1) < 1e-4;
      }
      const pivotFarFromMesh = Math.hypot(worldObjPos.x - center.x, worldObjPos.z - center.z) > 1.2;
      const origWorldPos = Array.isArray(obj.userData?.origWorldPos)
        ? obj.userData.origWorldPos
        : [Number(center.x.toFixed(2)), Number(center.z.toFixed(2))];
      obj.userData.origWorldPos = origWorldPos;
      if (pivotFarFromMesh || !parentIsIdentity) {
        const pivot = new T.Group();
        pivot.name = obj.name || `native_bush_${Date.now()}`;
        const pivotY = Number.isFinite(box.min.y) ? box.min.y : terrain.height(center.x, center.z);
        pivot.position.set(center.x, pivotY, center.z);
        scene.add(pivot);
        pivot.updateMatrixWorld(true);
        pivot.attach(obj);
        pivot.userData.isCustomAsset = true;
        pivot.userData.selectableGroup = true;
        pivot.userData.isPromotedNative = true;
        pivot.userData.isNativeProp = true;
        pivot.userData.nativeName = obj.name || pivot.name;
        pivot.userData.origWorldPos = origWorldPos;
        if (obj.userData?.amenityId) pivot.userData.amenityId = obj.userData.amenityId;
        pivot.userData.isFoliage = !obj.userData?.isProp;
        pivot.userData.isProp = !!obj.userData?.isProp;
        pivot.userData.assetType = obj.userData?.assetType || (obj.userData?.isProp ? 'bench' : 'garden1');
        customPlacedObjects.push(pivot);
        clickable.push(pivot);
        selectCustomObject(pivot);
        updatePropsListUI();
        updateFoliageListUI();
        showToast('👆 Đã chọn trọn bộ vật thể — Kéo mũi tên để di chuyển!', '#059669');
        return pivot;
      } else {
        obj.userData.isCustomAsset = true;
        obj.userData.selectableGroup = true;
        obj.userData.isPromotedNative = true;
        obj.userData.isNativeProp = true;
        obj.userData.nativeName = obj.name || '';
        obj.userData.origWorldPos = origWorldPos;
        if (!obj.userData.isProp) obj.userData.isFoliage = true;
        if (!obj.userData.assetType) obj.userData.assetType = obj.userData.isProp ? 'bench' : 'garden1';
        if (!customPlacedObjects.includes(obj)) customPlacedObjects.push(obj);
        if (!clickable.includes(obj)) clickable.push(obj);
        selectCustomObject(obj);
        updatePropsListUI();
        updateFoliageListUI();
        showToast('👆 Đã chọn trọn bộ vật thể — Kéo mũi tên để di chuyển!', '#059669');
        return obj;
      }
    }
    return null;
  }

  function setEyedropperMode(active) {
    eyedropperActive = active;
    const btn = document.querySelector('#dock-btn-eyedropper');
    if (btn) {
      btn.style.background = active ? '#ec4899' : '#7c3aed';
      btn.style.borderColor = active ? '#fdf2f8' : '#a78bfa';
      btn.textContent = active ? '🧪 Đang hút...' : '🧪 Hút mẫu [I]';
    }
    document.body.style.cursor = active ? 'crosshair' : 'default';
    if (active) {
      showToast('🧪 Chế độ Hút Mẫu: Click vào bất kỳ Cây, Ghế, Ô đường hoặc Hộp cam nào để lấy mẫu!', '#7c3aed');
    }
  }

  function executeEyedropper(raycasterInstance, groundPt) {
    const target = findBulldozeTarget(raycasterInstance, groundPt);
    setEyedropperMode(false);
    if (!target) {
      showToast('⚠️ Không tìm thấy đối tượng tại vị trí vừa click!', '#f59e0b');
      return false;
    }
    if (target.kind === 'gridRoad') {
      const entry = gridRoadsMap.get(`${target.gx},${target.gz}`);
      if (entry) {
        switchTab('roads');
        const rad = document.querySelector('input[name="road-draw-mode"][value="grid"]');
        if (rad) { rad.checked = true; rad.dispatchEvent(new Event('change')); }
        const sel = document.querySelector('#sel-road-type');
        if (sel) { sel.value = entry.type; activeRoadType = entry.type; }
        showToast(`🧪 Đã hút mẫu ô đường (${entry.type}) — Kéo chuột để lát tiếp!`, '#7c3aed');
        return true;
      }
    }
    if (target.kind === 'nativeCourt') {
      switchTab('roads');
      const rad = document.querySelector('input[name="road-draw-mode"][value="native"]');
      if (rad) { rad.checked = true; rad.dispatchEvent(new Event('change')); }
      selectNativeCourt(target.court);
      showToast(`🧪 Đã chọn Hộp màu cam (${target.court.id})!`, '#ea580c');
      return true;
    }
    if (target.kind === 'nativeWalk') {
      switchTab('roads');
      const rad = document.querySelector('input[name="road-draw-mode"][value="native"]');
      if (rad) { rad.checked = true; rad.dispatchEvent(new Event('change')); }
      selectNativeWalkPoint(target.path, 0);
      showToast(`🧪 Đã chọn Đường màu vàng (${target.path.id})!`, '#ca8a04');
      return true;
    }
    if (target.kind === 'customAsset' && target.object) {
      const obj = target.object;
      const aType = obj.userData?.assetType || 'garden1';
      ghostRotationY = obj.rotation.y || 0;
      if (obj.userData?.isProp) {
        switchTab('props');
        const sel = document.querySelector('#sel-prop-type');
        if (sel) sel.value = aType;
      } else {
        switchTab('foliage');
        const sel = document.querySelector('#sel-foliage-type');
        if (sel) {
          if (nativeGreenerySources.has(aType) && !Array.from(sel.options).some(option => option.value === aType)) {
            const option = document.createElement('option');
            option.value = aType;
            option.textContent = `🌿 Cây cảnh quan: ${aType.slice('greenery:'.length)}`;
            sel.appendChild(option);
          }
          sel.value = aType;
        }
      }
      showToast(`🧪 Đã hút mẫu "${aType}" — Click xuống đất để đặt tiếp!`, '#7c3aed');
      return true;
    }
    if (target.kind === 'instancedMesh' || target.kind === 'sceneObject') {
      const isBench = target.object?.userData?.isProp || target.object?.name?.includes('bench');
      if (isBench) {
        switchTab('props');
        const sel = document.querySelector('#sel-prop-type');
        if (sel) sel.value = 'bench';
        showToast('🧪 Đã hút mẫu Ghế gỗ công viên — Click xuống đất để đặt tiếp!', '#7c3aed');
      } else {
        switchTab('foliage');
        const sel = document.querySelector('#sel-foliage-type');
        const aType = target.kind === 'sceneObject' ? 'garden1' : 'tree_round';
        if (sel) sel.value = aType;
        showToast(`🧪 Đã hút mẫu Cây cảnh quan (${aType}) — Click xuống đất để trồng tiếp!`, '#7c3aed');
      }
      return true;
    }
    return false;
  }

  const _tmpMat = new T.Matrix4();
  const _tmpPos = new T.Vector3();
  const _tmpQuat = new T.Quaternion();
  const _tmpScale = new T.Vector3();
  const _zeroMat = new T.Matrix4().makeScale(0, 0, 0);

  function isProtectedBuildingObject(obj) {
    let cur = obj;
    while (cur && cur !== scene) {
      if (cur.userData?.buildingId && buildingFootprints.has(cur.userData.buildingId)) return true;
      for (const [, fp] of buildingFootprints) {
        if (fp.group === cur) return true;
      }
      cur = cur.parent;
    }
    return false;
  }

  
  // Reusable red ribbon overlay for highlighting specific road segments in Bulldozer mode
  const _bulldozeSegGeo = new T.BufferGeometry();
  const _bulldozeSegMat = new T.MeshBasicMaterial({
    color: 0xdc2626,
    transparent: true,
    opacity: 0.85,
    side: T.DoubleSide,
    depthTest: false
  });
  const bulldozeRoadSegMesh = new T.Mesh(_bulldozeSegGeo, _bulldozeSegMat);
  bulldozeRoadSegMesh.name = 'bulldoze-road-segment-highlighter';
  bulldozeRoadSegMesh.renderOrder = 9999;
  bulldozeRoadSegMesh.visible = false;
  scene.add(bulldozeRoadSegMesh);

  function updateRoadSegmentHighlightMesh(ptA, ptB, width = 2.0) {
    const ax = ptA[0], az = ptA[1];
    const bx = ptB[0], bz = ptB[1];
    const dx = bx - ax, dz = bz - az;
    const len = Math.hypot(dx, dz) || 1;
    const hw = (width / 2) + 0.12;
    const nx = -dz / len * hw;
    const nz = dx / len * hw;

    const N = Math.max(6, Math.ceil(len / 0.5));
    const positions = [];
    const indices = [];

    for (let i = 0; i <= N; i++) {
      const t = i / N;
      const mx = ax + t * dx;
      const mz = az + t * dz;

      const p1x = mx + nx, p1z = mz + nz;
      const p1y = (sampleGroundSurfaceY ? sampleGroundSurfaceY(p1x, p1z) : (terrain.height ? terrain.height(p1x, p1z) : 0)) + 0.085;

      const p2x = mx - nx, p2z = mz - nz;
      const p2y = (sampleGroundSurfaceY ? sampleGroundSurfaceY(p2x, p2z) : (terrain.height ? terrain.height(p2x, p2z) : 0)) + 0.085;

      positions.push(p1x, p1y, p1z, p2x, p2y, p2z);

      if (i < N) {
        const v = i * 2;
        indices.push(v, v + 2, v + 1, v + 1, v + 2, v + 3);
      }
    }

    _bulldozeSegGeo.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
    _bulldozeSegGeo.setIndex(indices);
    _bulldozeSegGeo.computeVertexNormals();
    _bulldozeSegGeo.attributes.position.needsUpdate = true;
  }

  function findNearestRoadSegment(path, px, pz) {
    if (!path || !path.points || path.points.length < 2) return null;
    let bestIdx = 0;
    let minD = Infinity;
    for (let i = 0; i < path.points.length - 1; i++) {
      const ax = path.points[i][0], az = path.points[i][1];
      const bx = path.points[i + 1][0], bz = path.points[i + 1][1];
      const dx = bx - ax, dz = bz - az;
      const l2 = dx * dx + dz * dz;
      let t = l2 === 0 ? 0 : ((px - ax) * dx + (pz - az) * dz) / l2;
      t = Math.max(0, Math.min(1, t));
      const projX = ax + t * dx;
      const projZ = az + t * dz;
      const d = Math.hypot(px - projX, pz - projZ);
      if (d < minD) {
        minD = d;
        bestIdx = i;
      }
    }
    return { segIdx: bestIdx, dist: minD };
  }

  function setBulldozeHighlight(targetInfo, highlight) {
    if (bulldozeRoadSegMesh) {
      bulldozeRoadSegMesh.visible = false;
    }
    if (!targetInfo) return;

    if (targetInfo.kind === 'roadSegment') {
      if (highlight && targetInfo.ptA && targetInfo.ptB) {
        updateRoadSegmentHighlightMesh(targetInfo.ptA, targetInfo.ptB, targetInfo.width || 2.0);
        bulldozeRoadSegMesh.visible = true;
      }
      return;
    }

    const obj = targetInfo.object;
    if (!obj || targetInfo.kind === 'instancedMesh') return;
    obj.traverse(c => {
      if (c.isMesh && c.material) {
        // Clone shared material on first highlight so we don't turn all bushes/trees red at once
        if (highlight && !c.userData._matClonedForHighlight) {
          // NodeMaterial.clone() automatically preserves all TSL shaders (paving, archSurface, etc.)
          const cloneKeepingShader = m => m.clone();
          c.material = Array.isArray(c.material) ? c.material.map(cloneKeepingShader) : cloneKeepingShader(c.material);
          c.userData._matClonedForHighlight = true;
        }
        const mats = Array.isArray(c.material) ? c.material : [c.material];
        for (const m of mats) {
          if (highlight) {
            if (m.userData._origColor === undefined && m.color) {
              m.userData._origColor = m.color.getHex();
            }
            if (m.userData._origEmissive === undefined && m.emissive) {
              m.userData._origEmissive = m.emissive.getHex();
            }
            if (m.emissive) m.emissive.setHex(0xdc2626);
            else if (m.color) m.color.setHex(0xef4444);
          } else {
            if (m.userData._origEmissive !== undefined && m.emissive) {
              m.emissive.setHex(m.userData._origEmissive);
            }
            if (m.userData._origColor !== undefined && m.color) {
              m.color.setHex(m.userData._origColor);
            }
          }
        }
      }
    });
  }

  // Helper: detect road / walkway / curb / asphalt / court surfaces so Select [V] NEVER selects roads!
  function isRoadOrSurfaceObject(obj) {
    let cur = obj;
    while (cur && cur !== scene) {
      // Explicit whole grouped props (boulevard lamps, traffic lights, mailbox, gate pillars, benches) are NOT roads
      if (cur.userData?.selectableGroup || cur.userData?.amenityId || cur.userData?.isCustomAsset) {
        return false;
      }
      if (
        cur === roadsGroup ||
        cur.userData?.isGridRoadTile ||
        cur.userData?.isNativeWalkMesh ||
        cur.userData?.isCustomRoad ||
        cur.userData?.isSmoothCourtMesh ||
        cur.userData?.isCourtCurb ||
        cur.userData?.studioPassThrough
      ) {
        return true;
      }
      const n = (cur.name || '').toLowerCase();
      if (
        n === 'road-network-dynamic' ||
        n === 'native_campus_walkways_smooth' ||
        n === 'client-district-access' ||
        n === 'east-island-sunwind-trails' ||
        n === 'road-cul-de-sac' ||
        n === 'district-approach-surface' ||
        n === 'road-and-curbs' ||
        n.startsWith('ring-road-') ||
        n.startsWith('ring-junction-') ||
        n.startsWith('district-turnaround-') ||
        n.startsWith('access-road-') ||
        n.startsWith('road-markings') ||
        n.startsWith('custom_road_') ||
        n.startsWith('bridge:') ||
        n.includes('asphalt') ||
        n.includes('sidewalk') ||
        n.includes('walkway') ||
        n.includes('crosswalk') ||
        n.includes('curb')
      ) {
        return true;
      }
      cur = cur.parent;
    }
    return false;
  }

  // Helper: check if a group is a large container (island, courtyard, district) so we DO NOT climb into it
  function isBulldozeContainerGroup(group) {
    if (!group || group === scene || group === roadsGroup) return true;
    // Grouped whole props (gate pillars, lamps, benches, planters, traffic lights, mailbox) MUST stay intact as ONE selectable group!
    if (group.userData?.selectableGroup || group.userData?.amenityId || group.userData?.isCustomAsset) {
      return false;
    }
    const name = (group.name || '').toLowerCase();
    if (
      name.startsWith('greenery:') ||
      name === 'campus-glb-lamps-and-traffic-lights' ||
      name === 'cozy-campus-koi-pond' ||
      name === 'anphim-modular-road-network' ||
      name === 'road-network-dynamic' ||
      name.includes('island') || name.includes('courtyard') || name.includes('plaza') ||
      name.includes('gardens') || name.includes('polish') || name.includes('commons') ||
      name.includes('step') || name.includes('district') || name.includes('greens') ||
      name.includes('layer') || name.includes('smooth') || name.includes('container') ||
      name.includes('root') || name.includes('foliage') || name.includes('bays') ||
      name.includes('road-and-curbs')
    ) {
      return true;
    }
    if (group.children && group.children.length > 3) return true;
    if (group.children && group.children.length > 1) {
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
      let count = 0;
      for (const ch of group.children) {
        if (ch.isMesh || ch.isGroup) {
          count++;
          const wp = new ch.position.constructor();
          ch.getWorldPosition(wp);
          if (wp.x < minX) minX = wp.x;
          if (wp.x > maxX) maxX = wp.x;
          if (wp.z < minZ) minZ = wp.z;
          if (wp.z > maxZ) maxZ = wp.z;
        }
      }
      if (count > 1 && Math.hypot(maxX - minX, maxZ - minZ) > 1.2) {
        return true;
      }
    }
    return false;
  }

  // Universal Bulldozer Target Finder: finds Grid Road Tiles, Granular Road Segments, Individual Trees/Bushes, and Plazas/Courts
  function findBulldozeTarget(raycasterInstance, groundPt) {
    // 1. Raycast all scene objects first (trees, bushes, benches, road meshes)
    const allHits = raycasterInstance.intersectObjects(scene.children, true);
    for (const h of allHits) {
      // Bấm vào bó vỉa = bấm vào chính sân của nó
      const o = h.object?.userData?.isCourtCurb ? h.object.parent : h.object;
      if (!o || !o.visible) continue;
      if (
        o === tMesh ||
        o.name === 'continuous-ground' ||
        o.name === 'river-only' ||
        o.name === 'grid-helper' ||
        o === brushMarker ||
        o === bulldozeRoadSegMesh ||
        ghostGroup.children.includes(o) ||
        tileCursorGroup.children.includes(o) ||
        isTransformGizmoObject(o)
      ) {
        continue;
      }
      // Check if any ancestor is invisible or is a protected building
      let anc = o;
      let hiddenAncestor = false;
      while (anc && anc !== scene) {
        const isBatchedWholeGroup = anc.name === 'batched-static' && (anc.parent?.userData?.selectableGroup || anc.parent?.userData?.amenityId);
        if (
          !anc.visible ||
          anc === gridHelper ||
          anc === ghostGroup ||
          anc === tileCursorGroup ||
          anc.name === 'anphim-campus-life' ||
          anc.name === 'hq-grand-stair-architecture' ||
          (anc.name === 'batched-static' && !isBatchedWholeGroup) ||
          anc.name === 'campus-wildflowers' ||
          anc.name?.startsWith('stair:') ||
          anc.name?.startsWith('landing:') ||
          anc.userData?.isTrafficVehicle
        ) {
          hiddenAncestor = true;
          break;
        }
        anc = anc.parent;
      }
      if (hiddenAncestor) continue;
      if (isProtectedBuildingObject(o)) continue;
      if (o.userData?.studioPassThrough) continue; // vạch sơn / mặt nhựa vành đai: nhìn xuyên qua để chọn đúng thứ bên dưới

      // Case A0: mặt sân cam dựng mesh riêng -> ủi qua trạng thái court.hidden (được lưu và dựng lại), không chỉ ẩn mesh
      if (o.userData?.isSmoothCourtMesh) {
        const court = terrain?.courts?.find(c => c.id === o.userData.courtId);
        if (court) {
          return {
            kind: 'nativeCourt',
            court,
            object: o,
            label: `🟧 Hộp sân màu cam (${court.id})`,
            point: h.point
          };
        }
      }

      // Case A1: SimCity Grid Road Tile Mesh
      let cur = o;
      while (cur && cur !== scene) {
        if (cur.userData?.isGridRoadTile && cur.userData?.tileKey) {
          const entry = gridRoadsMap.get(cur.userData.tileKey);
          if (entry) {
            return {
              kind: 'gridRoad',
              gx: entry.gx,
              gz: entry.gz,
              object: entry.mesh,
              label: `Ô đường [${entry.gx}, ${entry.gz}]`,
              point: h.point
            };
          }
        }

        // Case A2: Granular Native Yellow Walkway Segment (Tách thành từng khúc nhỏ ngưng ở mối nối)
        if (cur.userData?.isNativeWalkMesh || cur.parent?.name === 'native_campus_walkways_smooth') {
          const wId = cur.userData?.walkId;
          const p = (roads && roads.paths) ? roads.paths.find(x => x.id === wId) : null;
          if (p && p.points && p.points.length >= 2) {
            const segInfo = findNearestRoadSegment(p, h.point.x, h.point.z);
            const sIdx = segInfo ? Math.min(segInfo.segIdx, p.points.length - 2) : 0;
            return {
              kind: 'roadSegment',
              isNative: true,
              path: p,
              roadId: p.id,
              segIdx: sIdx,
              ptA: p.points[sIdx],
              ptB: p.points[sIdx + 1],
              width: p.width || 2.0,
              label: `Khúc đường vàng [${sIdx + 1}/${p.points.length - 1}] (${p.id})`,
              point: h.point
            };
          }
        }

        // Case A3: Granular Custom Spline Road Segment (Đường tự vẽ tách thành từng khúc)
        if (cur.userData?.isCustomRoad || cur.name?.startsWith('custom_road_')) {
          const r = customRoadsList.find(x => x.mesh === cur || x.id === cur.userData?.roadId);
          if (r && r.points && r.points.length >= 2) {
            const segInfo = findNearestRoadSegment(r, h.point.x, h.point.z);
            const sIdx = segInfo ? Math.min(segInfo.segIdx, r.points.length - 2) : 0;
            return {
              kind: 'roadSegment',
              isNative: false,
              customRoad: r,
              roadId: r.id,
              segIdx: sIdx,
              ptA: r.points[sIdx],
              ptB: r.points[sIdx + 1],
              width: r.width || 2.0,
              label: `Khúc đường tự vẽ [${sIdx + 1}/${r.points.length - 1}]`,
              point: h.point
            };
          }
        }

        // Case A4: Custom Placed Props/Trees
        if (cur.userData?.isCustomAsset) {
          return {
            kind: 'customAsset',
            object: cur,
            label: `Cây/Đồ vật (${cur.userData.assetType || cur.name})`,
            point: h.point
          };
        }
        cur = cur.parent;
      }

      // Case B: InstancedMesh (Campus native trees, shrubs, flowers, rocks)
      if (o.isInstancedMesh && h.instanceId !== undefined) {
        o.getMatrixAt(h.instanceId, _tmpMat);
        _tmpMat.decompose(_tmpPos, _tmpQuat, _tmpScale);
        if (_tmpScale.lengthSq() < 0.0001) continue; // Already demolished instance
        _tmpPos.applyMatrix4(o.matrixWorld);
        return {
          kind: 'instancedMesh',
          object: o,
          instanceId: h.instanceId,
          origMatrix: _tmpMat.clone(),
          worldPos: _tmpPos.clone(),
          label: `Cây/Bụi đơn lẻ (#${h.instanceId})`,
          point: _tmpPos.clone()
        };
      }

      // Case C: Granular Existing Landscape Object (Tách từng CÂY ĐƠN LẺ, từng BỒN HOA, từng GHẾ ĐÁ, từng CỘT ĐÁ / ĐÈN NGUYÊN CỤM)
      // Priority: if any ancestor is an explicit grouped prop (gate pillar, lamp, bench, planter, traffic light, mailbox), select that ENTIRE group!
      let groupedRoot = null;
      let scan = o;
      while (scan && scan !== scene && scan !== roadsGroup) {
        if (scan.userData?.selectableGroup || scan.userData?.amenityId) {
          groupedRoot = scan;
        }
        scan = scan.parent;
      }
      let targetObj = groupedRoot || o;
      if (!groupedRoot) {
        let p = o.parent;
        while (p && p !== scene && p !== roadsGroup) {
          if (isBulldozeContainerGroup(p)) {
            break; // Dừng lại ở cấp độ cây đơn lẻ / bồn hoa đơn lẻ, không leo lên cả cụm đảo hay cả sân!
          }
          targetObj = p;
          p = p.parent;
        }
      }
      // Skip water/sky/labels/road surfaces
      if (targetObj.name?.includes('water') || targetObj.name?.includes('river') || targetObj.name?.includes('label')) continue;
      if (!groupedRoot && isRoadOrSurfaceObject(targetObj)) continue;
      return {
        kind: 'sceneObject',
        object: targetObj,
        label: `Tiểu cảnh đơn lẻ (${targetObj.name || 'Cây / Bồn cây / Khối gạch'})`,
        point: h.point
      };
    }

    // 2. Fallback: Check if ground point is inside a Grid Road Tile OR a Native Yellow Walkway / Orange Court Box!
    if (groundPt) {
      const { gx, gz } = worldToTile(groundPt.x, groundPt.z, gridStep);
      const key = `${gx},${gz}`;
      if (gridRoadsMap.has(key)) {
        const entry = gridRoadsMap.get(key);
        return {
          kind: 'gridRoad',
          gx,
          gz,
          object: entry.mesh,
          label: `Ô đường [${gx}, ${gz}]`,
          point: groundPt
        };
      }
      const nativeSurf = findNativeSurfaceAtPoint(groundPt.x, groundPt.z);
      if (nativeSurf) {
        if (nativeSurf.kind === 'walk') {
          const p = nativeSurf.path;
          if (p && p.points && p.points.length >= 2) {
            const segInfo = findNearestRoadSegment(p, groundPt.x, groundPt.z);
            const sIdx = segInfo ? Math.min(segInfo.segIdx, p.points.length - 2) : 0;
            return {
              kind: 'roadSegment',
              isNative: true,
              path: p,
              roadId: p.id,
              segIdx: sIdx,
              ptA: p.points[sIdx],
              ptB: p.points[sIdx + 1],
              width: p.width || 2.0,
              label: `Khúc đường vàng [${sIdx + 1}/${p.points.length - 1}] (${p.id})`,
              point: groundPt
            };
          }
        }
        if (nativeSurf.kind === 'court') {
          return {
            kind: 'nativeCourt',
            court: nativeSurf.court,
            label: `🟧 Hộp sân màu cam (${nativeSurf.court.id})`,
            point: groundPt
          };
        }
      }
    }

    return null;
  }

  function executeBulldozeTarget(target) {
    if (!target) return false;
    setBulldozeHighlight(target, false);

    // 1. ỦI Ô ĐƯỜNG LƯỚI (SimCity Grid Road Tile: 1 ô 2x2m duy nhất)
    if (target.kind === 'gridRoad') {
      removeGridRoadTile(target.gx, target.gz, true);
      saveStudioState();
      showToast(`🚜 Đã ủi ô đường [${target.gx}, ${target.gz}]!`, '#dc2626');
      return true;
    }

    // 2. ỦI ĐOẠN ĐƯỜNG NGẮN GIỮA 2 MỐI NỐI (Granular Road Segment: Tách khúc nhỏ ngưng ở các mối nối)
    if (target.kind === 'roadSegment') {
      if (target.isNative && target.path) {
        const p = target.path;
        const pts = p.points;
        const i = target.segIdx;
        const oldPts = pts.map(pt => [...pt]);
        let addedBranch = null;

        if (!pts || pts.length <= 2) {
          p.hidden = true;
          if (selectedNativeWalk && selectedNativeWalk.path === p) {
            selectedNativeWalk = null;
            deselect();
          }
        } else if (i === 0) {
          p.points = pts.slice(1);
          p.curve = new T.CatmullRomCurve3(p.points.map(pt => new T.Vector3(pt[0], 0, pt[1])), false, 'centripetal');
        } else if (i >= pts.length - 2) {
          p.points = pts.slice(0, -1);
          p.curve = new T.CatmullRomCurve3(p.points.map(pt => new T.Vector3(pt[0], 0, pt[1])), false, 'centripetal');
        } else {
          // Đoạn giữa: Tách làm 2 nhánh độc lập dừng ở mối nối
          const branch1 = pts.slice(0, i + 1);
          const branch2 = pts.slice(i + 1);
          p.points = branch1;
          p.curve = new T.CatmullRomCurve3(branch1.map(pt => new T.Vector3(pt[0], 0, pt[1])), false, 'centripetal');
          addedBranch = {
            id: `${p.id}_split_${Date.now()}`,
            points: branch2,
            width: p.width || 2.0,
            class: 1,
            curve: new T.CatmullRomCurve3(branch2.map(pt => new T.Vector3(pt[0], 0, pt[1])), false, 'centripetal')
          };
          roads.paths.push(addedBranch);
        }

        const newPts = p.points.map(pt => [...pt]);
        const newHidden = Boolean(p.hidden);
        rebuildTerrainSurfaces();
        rebuildNativeWalkwaysAndCourtsMeshes();
        saveStudioState(true);
        pushUndo({
          type: 'bulldoze_road_segment',
          paths: [p],
          undo: () => {
            p.hidden = false;
            p.points = oldPts.map(pt => [...pt]);
            p.curve = new T.CatmullRomCurve3(p.points.map(pt => new T.Vector3(pt[0], 0, pt[1])), false, 'centripetal');
            if (addedBranch) {
              const bIdx = roads.paths.indexOf(addedBranch);
              if (bIdx > -1) roads.paths.splice(bIdx, 1);
            }
            rebuildTerrainSurfaces();
            rebuildNativeWalkwaysAndCourtsMeshes();
            saveStudioState(true);
          },
          redo: () => {
            p.hidden = newHidden;
            p.points = newPts.map(pt => [...pt]);
            p.curve = new T.CatmullRomCurve3(p.points.map(pt => new T.Vector3(pt[0], 0, pt[1])), false, 'centripetal');
            if (addedBranch && !roads.paths.includes(addedBranch)) {
              roads.paths.push(addedBranch);
            }
            rebuildTerrainSurfaces();
            rebuildNativeWalkwaysAndCourtsMeshes();
            saveStudioState(true);
          }
        });
        showToast(`🚜 Đã ủi khúc đường [${i + 1}] giữa 2 mối nối! (Ctrl+Z để khôi phục)`, '#dc2626');
        return true;
      } else if (!target.isNative && target.customRoad) {
        const r = target.customRoad;
        const pts = r.points;
        const i = target.segIdx;
        const oldPts = pts.map(pt => [...pt]);
        let addedRoad = null;

        if (!pts || pts.length <= 2) {
          deleteCustomRoad(r.id); // tự ghi undo và báo toast
          saveStudioState();
          return true;
        } else if (i === 0) {
          r.points = pts.slice(1);
          updateCustomRoadMesh(r);
        } else if (i >= pts.length - 2) {
          r.points = pts.slice(0, -1);
          updateCustomRoadMesh(r);
        } else {
          const branch1 = pts.slice(0, i + 1);
          const branch2 = pts.slice(i + 1);
          r.points = branch1;
          updateCustomRoadMesh(r);
          addedRoad = createCustomSplineRoad(branch2, r.width, r.type, roads?.paths?.find(x => x.id === r.id) || null);
        }

        saveStudioState();
        const newPts = r.points.map(pt => [...pt]);
        pushUndo({
          type: 'bulldoze_custom_road_segment',
          paths: addedRoad?.path ? [addedRoad.path] : [],
          undo: () => {
            if (addedRoad) setCustomRoadAttached(addedRoad, false);
            r.points = oldPts.map(pt => [...pt]);
            updateCustomRoadMesh(r);
            saveStudioState();
          },
          // Dựng lại đúng kết quả đã ủi (không gọi lại executeBulldozeTarget: nó sẽ tạo thêm một nhánh và một mục undo mới)
          redo: () => {
            r.points = newPts.map(pt => [...pt]);
            updateCustomRoadMesh(r);
            if (addedRoad) setCustomRoadAttached(addedRoad, true);
            saveStudioState();
          }
        });
        showToast(`🚜 Đã ủi khúc đường tự vẽ [${i + 1}] giữa 2 mối nối! (Ctrl+Z để khôi phục)`, '#dc2626');
        return true;
      }
    }

    // 3. ỦI ĐỒ VẬT TỰ ĐẶT (Custom Asset: 1 đồ vật duy nhất)
    if (target.kind === 'customAsset') {
      selectCustomObject(target.object);
      deleteSelectedAsset();
      updatePropsListUI();
      saveStudioState();
      showToast(`🚜 Đã ủi ${target.label}!`, '#dc2626');
      return true;
    }

    // 4. ỦI CÂY/BỤI INSTANCED (1 cây đơn lẻ duy nhất)
    if (target.kind === 'instancedMesh') {
      const instMesh = target.object;
      const instId = target.instanceId;
      const savedMat = target.origMatrix.clone();
      const rec = {
        kind: 'instanced',
        pos: [Number(target.worldPos.x.toFixed(2)), Number(target.worldPos.z.toFixed(2))]
      };
      demolishedNativeItems.push(rec);
      _demolishedRuntimeSnapshots.push({ kind: 'instanced', mesh: instMesh, instanceId: instId, origMatrix: savedMat });
      instMesh.setMatrixAt(instId, _zeroMat);
      instMesh.instanceMatrix.needsUpdate = true;
      saveStudioState();
      pushUndo({
        type: 'bulldoze_instance',
        undo: () => {
          instMesh.setMatrixAt(instId, savedMat);
          instMesh.instanceMatrix.needsUpdate = true;
          const idx = demolishedNativeItems.indexOf(rec);
          if (idx > -1) demolishedNativeItems.splice(idx, 1);
          saveStudioState();
        },
        redo: () => {
          instMesh.setMatrixAt(instId, _zeroMat);
          instMesh.instanceMatrix.needsUpdate = true;
          demolishedNativeItems.push(rec);
          saveStudioState();
        }
      });
      showToast(`🚜 Đã ủi ${target.label}! (Bấm Ctrl+Z để khôi phục)`, '#dc2626');
      return true;
    }

    // 5. ỦI TIỂU CẢNH ĐƠN LẺ / CÂY ĐƠN LẺ / BỒN GẠCH ĐƠN LẺ (SceneObject: Tách từng cái một, không mất cả cụm)
    if (target.kind === 'sceneObject') {
      const obj = target.object;
      obj.updateMatrixWorld(true);
      const box = new T.Box3().setFromObject(obj);
      const center = box.getCenter(new T.Vector3());
      const sz = box.getSize(new T.Vector3());
      const radius = Math.max(0.65, Math.max(sz.x, sz.z) / 2);
      const origPos = Array.isArray(obj.userData?.origWorldPos)
        ? obj.userData.origWorldPos.slice(0, 2)
        : [Number(center.x.toFixed(2)), Number(center.z.toFixed(2))];
      const nativeName = obj.userData?.nativeName || obj.name || '';
      const prevNativeTransform = nativeName && savedNativeObjectTransforms.has(nativeName)
        ? savedNativeObjectTransforms.get(nativeName)
        : null;
      if (nativeName) savedNativeObjectTransforms.delete(nativeName);
      const rec = {
        kind: 'sceneObject',
        name: nativeName,
        pos: [Number(center.x.toFixed(2)), Number(center.z.toFixed(2))],
        origPos,
        radius: Number(Math.min(radius, 3.5).toFixed(2))
      };
      demolishedNativeItems.push(rec);
      _demolishedRuntimeSnapshots.push({ kind: 'sceneObject', object: obj });
      obj.visible = false;
      obj.userData._demolishedByEditor = true;
      if (typeof notifySceneVisualsChanged === 'function') notifySceneVisualsChanged();
      saveStudioState(true);
      pushUndo({
        type: 'bulldoze_scene_object',
        undo: () => {
          obj.visible = true;
          delete obj.userData._demolishedByEditor;
          if (nativeName && prevNativeTransform) savedNativeObjectTransforms.set(nativeName, prevNativeTransform);
          const idx = demolishedNativeItems.indexOf(rec);
          if (idx > -1) demolishedNativeItems.splice(idx, 1);
          if (typeof notifySceneVisualsChanged === 'function') notifySceneVisualsChanged();
          saveStudioState(true);
        },
        redo: () => {
          obj.visible = false;
          obj.userData._demolishedByEditor = true;
          if (nativeName) savedNativeObjectTransforms.delete(nativeName);
          if (!demolishedNativeItems.includes(rec)) demolishedNativeItems.push(rec);
          if (typeof notifySceneVisualsChanged === 'function') notifySceneVisualsChanged();
          saveStudioState(true);
        }
      });
      showToast(`🚜 Đã ủi ${target.label}! (Bấm Ctrl+Z để khôi phục)`, '#dc2626');
      return true;
    }

    // 6. ỦI HỘP SÂN MÀU CAM (Native Court Box: 1 hộp duy nhất)
    if (target.kind === 'nativeCourt') {
      const c = target.court;
      c.hidden = true;
      if (selectedNativeCourt === c) {
        selectedNativeCourt = null;
        deselect();
      }
      rebuildTerrainSurfaces();
      syncNativeSurfaceUI();
      saveStudioState();
      pushUndo({
        type: 'bulldoze_native_court',
        court: c,
        undo: () => {
          c.hidden = false;
          rebuildTerrainSurfaces();
          syncNativeSurfaceUI();
          saveStudioState();
        },
        redo: () => {
          c.hidden = true;
          rebuildTerrainSurfaces();
          syncNativeSurfaceUI();
          saveStudioState();
        }
      });
      showToast(`🚜 Đã ủi Hộp Sân Cam (${c.id})! (Ctrl+Z để khôi phục)`, '#dc2626');
      return true;
    }

    return false;
  }

  function smartAlignSelectedBuildingToRoad() {
    if (!selectedObject || !selectedObject.group) {
      showToast('⚠️ Hãy click chọn một tòa nhà trước!', '#f59e0b');
      return;
    }
    const grp = selectedObject.group;
    const bx = grp.position.x, bz = grp.position.z;
    let bestDist = Infinity;
    let bestPt = null;

    if (roads && roads.paths) {
      for (const p of roads.paths) {
        if (!p.curve) continue;
        for (let i = 0; i <= 40; i++) {
          const q = p.curve.getPointAt(i / 40);
          const d = Math.hypot(q.x - bx, q.z - bz);
          if (d < bestDist) {
            bestDist = d;
            bestPt = q;
          }
        }
      }
    }
    for (const [, tile] of gridRoadsMap) {
      const tx = tile.gx * tile.step, tz = tile.gz * tile.step;
      const d = Math.hypot(tx - bx, tz - bz);
      if (d < bestDist) {
        bestDist = d;
        bestPt = { x: tx, z: tz };
      }
    }
    for (const r of customRoadsList) {
      for (const pt of r.points) {
        const d = Math.hypot(pt[0] - bx, pt[1] - bz);
        if (d < bestDist) {
          bestDist = d;
          bestPt = { x: pt[0], z: pt[1] };
        }
      }
    }

    if (bestPt) {
      const angle = Math.atan2(bestPt.x - bx, bestPt.z - bz);
      const stepRad = Math.PI / 4;
      const snappedAngle = Math.round(angle / stepRad) * stepRad;
      grp.rotation.y = snappedAngle;
      onTransformChange();
      saveStudioState();
      const deg = Math.round((snappedAngle * 180) / Math.PI);
      showToast(`🧲 Đã tự động xoay mặt tiền hướng ra đường (${deg}°)!`, '#0284c7');
    }
  }

  let lastTerrainClientX = 0, lastTerrainClientY = 0;
  let terrainHoldRaf = 0;
  let lastTerrainHoldTick = 0;

  function stopTerrainHoldLoop() {
    if (terrainHoldRaf) {
      cancelAnimationFrame(terrainHoldRaf);
      terrainHoldRaf = 0;
    }
  }

  function startTerrainHoldLoop() {
    if (terrainHoldRaf) return;
    lastTerrainHoldTick = performance.now();
    const tick = (now) => {
      if (!isPointerDown || !editModeActive || activeTab !== 'terrain') {
        terrainHoldRaf = 0;
        return;
      }
      if (now - lastTerrainHoldTick >= 42) {
        lastTerrainHoldTick = now;
        const rect = renderer.domElement.getBoundingClientRect();
        mouse.set(
          ((lastTerrainClientX - rect.left) / rect.width) * 2 - 1,
          -((lastTerrainClientY - rect.top) / rect.height) * 2 + 1
        );
        raycaster.setFromCamera(mouse, camera);
        const hp = intersectGround(raycaster);
        if (hp) {
          const useSculpt = isShiftDown || terrainSubMode === 'sculpt';
          const rad = useSculpt ? sculptRadius : paintRadius;
          const bCol = resolveTerrainBrushColor(useSculpt, false);
          setTerrainConformingBrush(true, hp.x, hp.z, rad, bCol);
          if (useSculpt) applySculpt(hp);
          else applyPaint(hp);
        }
      }
      terrainHoldRaf = requestAnimationFrame(tick);
    };
    terrainHoldRaf = requestAnimationFrame(tick);
  }

  renderer.domElement.addEventListener('pointerup', e => {
    if (e.button !== 0) return;
    isPointerDown = false;
    if (typeof stopTerrainHoldLoop === 'function') stopTerrainHoldLoop();
    flattenTargetY = null;

    if (isDraggingAssetLine && assetLineStartPt) {
      isDraggingAssetLine = false;
      linePreviewMesh.visible = false;
      const rect = renderer.domElement.getBoundingClientRect();
      mouse.set(
        ((e.clientX - rect.left) / rect.width) * 2 - 1,
        -((e.clientY - rect.top) / rect.height) * 2 + 1
      );
      raycaster.setFromCamera(mouse, camera);
      const hp = intersectGround(raycaster) || assetLineStartPt;
      const startPt = assetLineStartPt;
      assetLineStartPt = null;
      if (activeTab === 'props') {
        const selType = document.querySelector('#sel-prop-type')?.value || 'bench';
        const spacing = parseFloat(document.querySelector('#sel-prop-line-spacing')?.value) || 4.0;
        placeAssetLine(selType, startPt, hp, spacing);
      } else if (activeTab === 'foliage') {
        const selType = document.querySelector('#sel-foliage-type')?.value || 'garden1';
        const spacing = parseFloat(document.querySelector('#sel-foliage-line-spacing')?.value) || 4.0;
        placeAssetLine(selType, startPt, hp, spacing);
      }
      return;
    }

    const sculptStroke = activeSculptStroke;
    const prevSnaps = activeSculptSnaps || new Map();
    activeSculptStroke = null;
    activeSculptSnaps = null;
    if (sculptStroke && sculptStroke.size > 0) {
      const prevMap = sculptStroke;
      const nextMap = new Map();
      for (const [idx] of prevMap) {
        nextMap.set(idx, basePosArray[idx * 3 + 1]);
      }
      const nextSnaps = new Map();
      for (const [obj] of prevSnaps) nextSnaps.set(obj, obj.position.y);
      rebuildTerrainGrid();
      refreshAllRoadsOnTerrainChange();
      pushUndo({
        type: 'terrain_sculpt_stroke',
        undo: () => {
          for (const [idx, y] of prevMap) basePosArray[idx * 3 + 1] = y;
          terrain.syncLiveBuffers(true, false);
          setSnappedHeights(prevSnaps);
          rebuildTerrainGrid();
          refreshAllRoadsOnTerrainChange();
          saveStudioState();
        },
        redo: () => {
          for (const [idx, y] of nextMap) basePosArray[idx * 3 + 1] = y;
          terrain.syncLiveBuffers(true, false);
          setSnappedHeights(nextSnaps);
          rebuildTerrainGrid();
          refreshAllRoadsOnTerrainChange();
          saveStudioState();
        }
      });
      saveStudioState();
    }

    const paintStroke = activePaintStroke;
    activePaintStroke = null;
    if (paintStroke && paintStroke.size > 0) {
      const prevMap = paintStroke;
      const nextMap = new Map();
      for (const [idx] of prevMap) {
        nextMap.set(idx, [baseColorArray[idx * 3], baseColorArray[idx * 3 + 1], baseColorArray[idx * 3 + 2]]);
      }
      pushUndo({
        type: 'terrain_paint_stroke',
        undo: () => {
          for (const [idx, [r, g, b]] of prevMap) {
            baseColorArray[idx * 3] = r;
            baseColorArray[idx * 3 + 1] = g;
            baseColorArray[idx * 3 + 2] = b;
          }
          terrain.syncLiveBuffers(false, true);
          saveStudioState();
        },
        redo: () => {
          for (const [idx, [r, g, b]] of nextMap) {
            baseColorArray[idx * 3] = r;
            baseColorArray[idx * 3 + 1] = g;
            baseColorArray[idx * 3 + 2] = b;
          }
          terrain.syncLiveBuffers(false, true);
          saveStudioState();
        }
      });
      saveStudioState();
    }

    if (isDraggingRoad) {
      isDraggingRoad = false;
      lastDragTile = null;
      boxStartTile = null;
      if (dragRoadBatch.length > 0) {
        const batch = [...dragRoadBatch];
        dragRoadBatch = [];
        pushUndo({
          type: 'grid_road_batch',
          undo: () => {
            for (const item of batch) {
              if (item.action === 'place') {
                if (item.prevType) placeGridRoadTile(item.gx, item.gz, item.prevType, item.step, false);
                else removeGridRoadTile(item.gx, item.gz, false);
              } else if (item.action === 'remove' && item.prevType) {
                placeGridRoadTile(item.gx, item.gz, item.prevType, item.step, false);
              }
            }
            renderRoadsDynamicList();
            saveStudioState();
          },
          redo: () => {
            for (const item of batch) {
              if (item.action === 'place') {
                placeGridRoadTile(item.gx, item.gz, item.newType, item.step, false);
              } else if (item.action === 'remove') {
                removeGridRoadTile(item.gx, item.gz, false);
              }
            }
            renderRoadsDynamicList();
            saveStudioState();
          }
        });
        saveStudioState();
        showToast(`🛣️ Đã lát xong ${batch.length} ô đường SimCity!`, '#059669');
      }
    }
  });
  window.addEventListener('pointerup', () => { isPointerDown = false; stopTerrainHoldLoop(); flattenTargetY = null; });
  window.addEventListener('pointercancel', () => { isPointerDown = false; stopTerrainHoldLoop(); flattenTargetY = null; });
  window.addEventListener('blur', () => { isPointerDown = false; stopTerrainHoldLoop(); flattenTargetY = null; });

  renderer.domElement.addEventListener('pointermove', e => {
    if (!editModeActive) {
      ghostGroup.visible = false;
      tileCursorGroup.visible = false;
      linePreviewMesh.visible = false;
      return;
    }
    const rect = renderer.domElement.getBoundingClientRect();
    lastTerrainClientX = e.clientX;
    lastTerrainClientY = e.clientY;
    mouse.set(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1
    );

    raycaster.setFromCamera(mouse, camera);
    const hp = intersectGround(raycaster);

    // 1. BULLDOZER MODE HOVER & DRAG-DEMOLISH
    if (activeTab === 'bulldoze') {
      setTerrainConformingBrush(false);
      linePreviewMesh.visible = false;
      const target = findBulldozeTarget(raycaster, hp);

      if (bulldozeHoveredTarget !== target) {
        if (bulldozeHoveredTarget) setBulldozeHighlight(bulldozeHoveredTarget, false);
        bulldozeHoveredTarget = target;
        if (bulldozeHoveredTarget) setBulldozeHighlight(bulldozeHoveredTarget, true);
      }

      if (target) {
        if (target.kind === 'gridRoad') {
          ghostGroup.visible = false;
          updateTileCursor(target.gx, target.gz, 0xdc2626, true);
        } else {
          tileCursorGroup.visible = false;
          ghostGroup.visible = true;
          const p = target.point || hp;
          if (p) ghostGroup.position.set(p.x, terrain.height(p.x, p.z) + 0.08, p.z);
          ghostRingMat.color.setHex(0xdc2626);
          ghostBoxMat.color.setHex(0xef4444);
          ghostBody.visible = true;
        }
        // Hold left mouse button to sweep-bulldoze!
        if (isPointerDown) {
          executeBulldozeTarget(target);
          bulldozeHoveredTarget = null;
        }
      } else {
        ghostGroup.visible = false;
        if (hp) {
          const { gx, gz } = worldToTile(hp.x, hp.z, gridStep);
          updateTileCursor(gx, gz, 0xfca5a5, true);
        } else {
          tileCursorGroup.visible = false;
        }
      }

      const infoEl = document.querySelector('#bulldoze-hover-info');
      if (infoEl) {
        if (target) {
          infoEl.innerHTML = `🚜 Click chuột trái để <b>ỦI NGAY: ${target.label}</b>!`;
          infoEl.style.background = '#fee2e2';
          document.body.style.cursor = 'pointer';
        } else {
          infoEl.innerHTML = '🎯 Rê chuột vào <b>cây cối, bụi cây, ghế đá</b> hoặc <b>ô đường</b> để ủi!';
          infoEl.style.background = '#ffffff';
          document.body.style.cursor = 'crosshair';
        }
      }
      return;
    } else if (bulldozeHoveredTarget) {
      setBulldozeHighlight(bulldozeHoveredTarget, false);
      bulldozeHoveredTarget = null;
    }

    if (hp) {
      const { gx, gz } = worldToTile(hp.x, hp.z, gridStep);
      const sx = gx * gridStep;
      const sz = gz * gridStep;
      const sy = terrain.height(sx, sz);

      if (activeTab === 'terrain') {
        ghostGroup.visible = false;
        tileCursorGroup.visible = false;
        linePreviewMesh.visible = false;
        const useSculpt = isShiftDown || terrainSubMode === 'sculpt';
        const rad = useSculpt ? sculptRadius : paintRadius;
        const bCol = resolveTerrainBrushColor(useSculpt, false);
        updateBrushMarkerGeometry(rad);
        brushMarker.position.set(hp.x, hp.y + 0.08, hp.z);
        setTerrainConformingBrush(true, hp.x, hp.z, rad, bCol);
        if (isPointerDown) {
          if (useSculpt) applySculpt(hp);
          else applyPaint(hp);
        }
      } else if (activeTab === 'roads') {
        setTerrainConformingBrush(false);
        ghostGroup.visible = false;
        linePreviewMesh.visible = false;
        const roadMode = document.querySelector('input[name="road-draw-mode"]:checked')?.value || 'grid';
        const roadBrush = document.querySelector('input[name="grid-road-brush"]:checked')?.value || 'line';
        const selRoadType = document.querySelector('#sel-road-type')?.value || activeRoadType;
        activeRoadType = selRoadType;

        // Highlight current Grid Tile in Sky Blue (or Red if holding Shift to erase)
        updateTileCursor(gx, gz, isShiftDown ? 0xef4444 : 0x0ea5e9, true);

        if (roadMode === 'grid' && isPointerDown && isDraggingRoad) {
          if (!lastDragTile || lastDragTile[0] !== gx || lastDragTile[1] !== gz) {
            if (roadBrush === 'box' && boxStartTile) {
              const minX = Math.min(boxStartTile[0], gx);
              const maxX = Math.max(boxStartTile[0], gx);
              const minZ = Math.min(boxStartTile[1], gz);
              const maxZ = Math.max(boxStartTile[1], gz);
              for (let tx = minX; tx <= maxX; tx++) {
                for (let tz = minZ; tz <= maxZ; tz++) {
                  const key = `${tx},${tz}`;
                  const existing = gridRoadsMap.get(key);
                  if (isShiftDown) {
                    if (existing) {
                      dragRoadBatch.push({ action: 'remove', gx: tx, gz: tz, prevType: existing.type, step: existing.step });
                      removeGridRoadTile(tx, tz, false);
                    }
                  } else if (!existing || existing.type !== selRoadType) {
                    dragRoadBatch.push({
                      action: 'place',
                      gx: tx,
                      gz: tz,
                      prevType: existing ? existing.type : null,
                      newType: selRoadType,
                      step: gridStep
                    });
                    placeGridRoadTile(tx, tz, selRoadType, gridStep, false);
                  }
                }
              }
            } else {
              const path = lastDragTile
                ? getOrthogonalTilePath(lastDragTile[0], lastDragTile[1], gx, gz)
                : [[gx, gz]];
              for (const [tx, tz] of path) {
                const key = `${tx},${tz}`;
                const existing = gridRoadsMap.get(key);
                if (isShiftDown) {
                  if (existing) {
                    dragRoadBatch.push({ action: 'remove', gx: tx, gz: tz, prevType: existing.type, step: existing.step });
                    removeGridRoadTile(tx, tz, false);
                  }
                } else {
                  if (!existing || existing.type !== selRoadType) {
                    dragRoadBatch.push({
                      action: 'place',
                      gx: tx,
                      gz: tz,
                      prevType: existing ? existing.type : null,
                      newType: selRoadType,
                      step: gridStep
                    });
                    placeGridRoadTile(tx, tz, selRoadType, gridStep, false);
                  }
                }
              }
            }
            lastDragTile = [gx, gz];
          }
        }
      } else if (activeTab === 'foliage' || activeTab === 'props') {
        const placeMode = activeTab === 'foliage'
          ? (document.querySelector('input[name="foliage-place-mode"]:checked')?.value || 'single')
          : (document.querySelector('input[name="prop-place-mode"]:checked')?.value || 'single');

        if (isDraggingAssetLine && assetLineStartPt) {
          linePreviewMesh.geometry.setFromPoints([
            new T.Vector3(assetLineStartPt.x, terrain.height(assetLineStartPt.x, assetLineStartPt.z) + 0.35, assetLineStartPt.z),
            new T.Vector3(hp.x, terrain.height(hp.x, hp.z) + 0.35, hp.z)
          ]);
          linePreviewMesh.visible = true;
        } else {
          linePreviewMesh.visible = false;
        }

        if (activeTab === 'foliage' && placeMode === 'brush') {
          ghostGroup.visible = false;
          tileCursorGroup.visible = false;
          brushMarker.position.set(hp.x, hp.y + 0.08, hp.z);
          setTerrainConformingBrush(true, hp.x, hp.z, 6.0, BRUSH_TOOL_COLORS.foliage);
          if (isPointerDown && Date.now() - lastSprayTime > 180) {
            const selType = document.querySelector('#sel-foliage-type')?.value || 'tree_round';
            paintVegetation(selType, hp.x, hp.z, true);
            lastSprayTime = Date.now();
          }
        } else {
          setTerrainConformingBrush(false);
          updateTileCursor(gx, gz, 0x10b981, true);
          ghostGroup.visible = true;
          ghostGroup.position.set(sx, sy + 0.05, sz);
          ghostGroup.rotation.y = ghostRotationY;
          ghostBody.visible = true;

          const dummyTarget = { group: { position: { x: sx, z: sz }, rotation: { y: ghostRotationY } }, w: 1.6, d: 1.6 };
          const col = evaluateCollision(dummyTarget);
          ghostRingMat.color.setHex(col.safe ? 0x10b981 : 0xef4444);
          ghostBoxMat.color.setHex(col.safe ? 0x34d399 : 0xf87171);
        }
      } else {
        setTerrainConformingBrush(false);
        ghostGroup.visible = false;
        linePreviewMesh.visible = false;
        updateTileCursor(gx, gz, 0x10b981, gridVisible);
      }
    } else {
      setTerrainConformingBrush(false);
      ghostGroup.visible = false;
      tileCursorGroup.visible = false;
      linePreviewMesh.visible = false;
    }
  });

  renderer.domElement.addEventListener('pointerdown', e => {
        if (!editModeActive) return;
    if (e.button !== 0) return; // Only left click triggers placement/action; right/middle click rotates/pans camera freely
    isPointerDown = true;

    if (transformControls.axis !== null || transformControls.dragging) {
      return;
    }

    const rect = renderer.domElement.getBoundingClientRect();
    lastTerrainClientX = e.clientX;
    lastTerrainClientY = e.clientY;
    mouse.set(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1
    );
    raycaster.setFromCamera(mouse, camera);

    const hp = intersectGround(raycaster);

    // -------------------------------------------------------------------------
    // EYEDROPPER / PIPETTE TOOL (Hotkey [I] or Hold [Alt] + Left Click)
    // -------------------------------------------------------------------------
    if (eyedropperActive || e.altKey) {
      executeEyedropper(raycaster, hp);
      isPointerDown = false;
      return;
    }

    // -------------------------------------------------------------------------
    // FAST-PATH TAB 5: TERRAIN & PAINT TAB (<0.4ms click — skips 4.2M-tri scene.children raycast!)
    // Supports single click, continuous hold-in-place, AND smooth drag!
    // -------------------------------------------------------------------------
    if (activeTab === 'terrain') {
      if (hp) {
        const useSculpt = isShiftDown || terrainSubMode === 'sculpt';
        const rad = useSculpt ? sculptRadius : paintRadius;
        const bCol = resolveTerrainBrushColor(useSculpt, false);
        updateBrushMarkerGeometry(rad);
        brushMarker.position.set(hp.x, hp.y + 0.08, hp.z);
        setTerrainConformingBrush(true, hp.x, hp.z, rad, bCol);
        if (useSculpt) {
          activeSculptStroke = new Map();
          activeSculptSnaps = new Map();
          applySculpt(hp, sculptMode, sculptRadius, sculptStrength * 1.45);
        } else {
          activePaintStroke = new Map();
          applyPaint(hp, paintMaterialType, paintRadius, Math.min(1.0, paintIntensity * 1.45));
        }
        startTerrainHoldLoop();
      }
      return;
    }

    const allHits = raycaster.intersectObjects(scene.children, true);
    // Only return early if mouse is actively interacting with a transform gizmo axis
    if (transformControls.axis !== null || transformControls.dragging) {
      return;
    }

    // -------------------------------------------------------------------------
    // UNIVERSAL HANDLE PICKING (ONLY inside Roads -> Native tab; NEVER in Select [V]!)
    // -------------------------------------------------------------------------
    const currentRoadMode = (activeTab === 'roads') ? (document.querySelector('input[name="road-draw-mode"]:checked')?.value || 'grid') : null;
    const allowHandlePicking = (activeTab === 'roads' && currentRoadMode === 'native');
    if (allowHandlePicking && nativeHandlesGroup && nativeHandlesGroup.visible) {
      // 1. Direct 3D Raycasting against all handle group children
      const handleHits = raycaster.intersectObjects(nativeHandlesGroup.children, true);
      for (const h of handleHits) {
        let cur = h.object;
        while (cur && cur !== scene) {
          if (cur.userData?.isNativeWalkHandle && cur.userData?.walkRef) {
            selectNativeWalkPoint(cur.userData.walkRef, cur.userData.pointIndex);
            return;
          }
          if (cur.userData?.isNativeCourtHandle && cur.userData?.courtRef && cur.geometry?.type === 'BoxGeometry') {
            selectNativeCourt(cur.userData.courtRef);
            return;
          }
          cur = cur.parent;
        }
      }

      // 2. 2D Screen-space Proximity Picking (Tolerance 28px around cursor)
      const nearHandle = findHandleNearScreenPoint(e.clientX, e.clientY, 28);
      if (nearHandle) {
        if (nearHandle.kind === 'walk') {
          selectNativeWalkPoint(nearHandle.walkRef, nearHandle.pointIndex);
        } else if (nearHandle.kind === 'court') {
          selectNativeCourt(nearHandle.courtRef);
        }
        return;
      }
    }

    // -------------------------------------------------------------------------
    // TAB 0: UNIVERSAL SELECT & TRANSFORM TOOL [V]
    // (Roads, walkways, curbs & courts are NEVER selectable here — only whole buildings,
    //  grouped props like gate pillars / lamps / benches / planters, and trees / bushes!)
    // -------------------------------------------------------------------------
    if (activeTab === 'select') {
      // 1. Check Custom Placed Assets, Grouped Whole Props (gate pillars, lamps, benches, planters), and Buildings
      for (const h of allHits) {
        const hitObj = h.object;
        if (
          !hitObj || !hitObj.visible ||
          hitObj === tMesh ||
          hitObj.name === 'continuous-ground' ||
          hitObj.name === 'river-only' ||
          hitObj.name === 'grid-helper' ||
          hitObj === brushMarker ||
          isTransformGizmoObject(hitObj)
        ) continue;

        let cur = hitObj;
        let matchedCustom = null;
        let matchedGrouped = null;
        let matchedBldId = null;
        let skipHit = false;
        while (cur && cur !== scene) {
          if (
            !cur.visible ||
            cur === nativeHandlesGroup ||
            cur.name === 'anphim-campus-life' ||
            cur.name === 'hq-grand-stair-architecture' ||
            cur.name === 'campus-wildflowers' ||
            cur.name?.startsWith('stair:') ||
            cur.name?.startsWith('landing:') ||
            cur.userData?.isTrafficVehicle
          ) {
            skipHit = true;
            break;
          }
          if (cur.userData?.isCustomAsset) matchedCustom = cur;
          if (cur.userData?.selectableGroup || cur.userData?.amenityId) matchedGrouped = cur;
          if (!matchedBldId && cur.userData?.buildingId && buildingFootprints.has(cur.userData.buildingId)) {
            matchedBldId = cur.userData.buildingId;
          }
          cur = cur.parent;
        }
        if (skipHit) continue;
        if (matchedCustom) {
          selectCustomObject(matchedCustom);
          return;
        }
        if (matchedGrouped) {
          promoteNativeTargetToEditable({ kind: 'sceneObject', object: matchedGrouped });
          return;
        }
        if (matchedBldId) {
          selectBuilding(matchedBldId);
          return;
        }
        // Ignore road / walkway / curb / court hits completely so raycast passes through or stops cleanly
        if (isRoadOrSurfaceObject(hitObj)) continue;
      }

      // 2. Check Native Trees / Bushes / Whole Props (Promote to editable on click; strictly reject all roads & courts)
      const nativeHit = findBulldozeTarget(raycaster, null);
      if (
        nativeHit &&
        (nativeHit.kind === 'instancedMesh' || nativeHit.kind === 'sceneObject') &&
        !isRoadOrSurfaceObject(nativeHit.object)
      ) {
        promoteNativeTargetToEditable(nativeHit);
        return;
      }

      // Clicking bare ground or road in Select [V] never selects a road — cleanly clear active selection
      deselect();
      return;
    }

    // TAB 1: BUILDINGS TAB - SELECT & MOVE BUILDINGS OR ANY NATIVE TREE/PROP/SURFACE
    // -------------------------------------------------------------------------
    if (activeTab === 'buildings') {
      let hitBldId = null;
      for (const h of allHits) {
        const obj = h.object;
        if (!obj || obj === tMesh || obj.name === 'continuous-ground' || obj.name === 'river-only' || obj.name === 'grid-helper' || obj === brushMarker || isTransformGizmoObject(obj)) continue;
        let bldId = obj.userData?.buildingId;
        if (!bldId) {
          let p = obj.parent;
          while (p && p !== scene) {
            if (p.userData?.buildingId) { bldId = p.userData.buildingId; break; }
            p = p.parent;
          }
        }
        if (bldId && buildingFootprints.has(bldId)) {
          hitBldId = bldId;
          break;
        }
      }
      if (hitBldId) {
        selectedNativeCourt = null;
        selectedNativeWalk = null;
        selectBuilding(hitBldId);
        return;
      }
      // Also allow clicking custom props (like orange benches) or Orange Courts / Yellow Paths directly!
      for (const h of allHits) {
        let cur = h.object;
        while (cur && cur !== scene) {
          if (cur.userData?.isCustomAsset) {
            selectCustomObject(cur);
            return;
          }
          if (cur.userData?.isNativeCourtHandle && cur.userData?.courtRef) {
            selectNativeCourt(cur.userData.courtRef);
            return;
          }
          if (cur.userData?.isNativeWalkHandle && cur.userData?.walkRef) {
            selectNativeWalkPoint(cur.userData.walkRef, cur.userData.pointIndex);
            return;
          }
          cur = cur.parent;
        }
      }
      // Universal Pointer: Allow clicking ANY native tree, bush, or whole grouped prop (never jump to Roads from Buildings tab!)
      const nativeHit = findBulldozeTarget(raycaster, null);
      if (
        nativeHit &&
        (nativeHit.kind === 'instancedMesh' || nativeHit.kind === 'sceneObject') &&
        !isRoadOrSurfaceObject(nativeHit.object)
      ) {
        promoteNativeTargetToEditable(nativeHit);
        return;
      }
      return;
    }

    // -------------------------------------------------------------------------
    // TAB 2: PROPS TAB - SELECT OR PLACE PROPS ON GRID TILE OR DRAG LINE
    // -------------------------------------------------------------------------
    if (activeTab === 'props') {
      const propPlaceMode = document.querySelector('input[name="prop-place-mode"]:checked')?.value || 'single';
      let hitProp = null;
      for (const h of allHits) {
        const obj = h.object;
        if (!obj || obj === tMesh || obj.name === 'continuous-ground' || obj.name === 'river-only' || obj.name === 'grid-helper' || obj === brushMarker || isTransformGizmoObject(obj)) continue;
        let cur = obj;
        while (cur && cur !== scene) {
          if (cur.userData?.isProp) { hitProp = cur; break; }
          cur = cur.parent;
        }
        if (hitProp) break;
      }
      if (hitProp && propPlaceMode === 'single') {
        selectCustomObject(hitProp);
      } else if (hp) {
        if (propPlaceMode === 'line') {
          isDraggingAssetLine = true;
          assetLineStartPt = new T.Vector3(snapCoord(hp.x), hp.y, snapCoord(hp.z));
          return;
        }
        const sx = snapCoord(hp.x), sz = snapCoord(hp.z);
        const selType = document.querySelector('#sel-prop-type')?.value || 'bench';
        placeSingleAsset(selType, sx, sz, ghostRotationY, updatePropsListUI);
      }
      return;
    }

    // -------------------------------------------------------------------------
    // TAB 3: FOLIAGE TAB - SELECT OR PLACE FOLIAGE/PARKS ON GRID TILE OR DRAG LINE
    // -------------------------------------------------------------------------
    if (activeTab === 'foliage') {
      const placeMode = document.querySelector('input[name="foliage-place-mode"]:checked')?.value || 'single';
      let hitFoliage = null;
      for (const h of allHits) {
        const obj = h.object;
        if (!obj || obj === tMesh || obj.name === 'continuous-ground' || obj.name === 'river-only' || obj.name === 'grid-helper' || obj === brushMarker || isTransformGizmoObject(obj)) continue;
        let cur = obj;
        while (cur && cur !== scene) {
          if (cur.userData?.isFoliage && cur.userData?.isCustomAsset) { hitFoliage = cur; break; }
          cur = cur.parent;
        }
        if (hitFoliage) break;
      }
      if (hitFoliage && placeMode === 'single') {
        selectCustomObject(hitFoliage);
        updateFoliageListUI();
        return;
      }
      // If clicking directly on an existing native tree/bush in 'single' mode while holding Ctrl, promote it!
      if (placeMode === 'single' && e.ctrlKey) {
        const nativeHit = findBulldozeTarget(raycaster, null);
        if (nativeHit && (nativeHit.kind === 'instancedMesh' || nativeHit.kind === 'sceneObject')) {
          promoteNativeTargetToEditable(nativeHit);
          return;
        }
      }
      if (hp) {
        const selType = document.querySelector('#sel-foliage-type')?.value || 'garden1';
        if (placeMode === 'line') {
          isDraggingAssetLine = true;
          assetLineStartPt = new T.Vector3(snapCoord(hp.x), hp.y, snapCoord(hp.z));
          return;
        }
        if (placeMode === 'single') {
          const sx = snapCoord(hp.x), sz = snapCoord(hp.z);
          placeSingleAsset(selType, sx, sz, ghostRotationY, updateFoliageListUI);
        } else {
          paintVegetation(selType, hp.x, hp.z);
        }
      }
      return;
    }

    // -------------------------------------------------------------------------
    // TAB 6: UNIVERSAL BULLDOZER TAB (DEMOLISHES ROADS, TREES, BUSHES, PROPS)
    // -------------------------------------------------------------------------
    if (activeTab === 'bulldoze') {
      const target = bulldozeHoveredTarget || findBulldozeTarget(raycaster, hp);
      if (target) {
        executeBulldozeTarget(target);
        bulldozeHoveredTarget = null;
      }
      return;
    }

    // -------------------------------------------------------------------------
    // TAB 4: ROADS TAB (SIMCITY GRID-TILE ROAD PAINTING & SPLINE ROADS)
    // -------------------------------------------------------------------------
    if (activeTab === 'roads') {
      const roadMode = document.querySelector('input[name="road-draw-mode"]:checked')?.value || 'grid';
      const selRoadType = document.querySelector('#sel-road-type')?.value || activeRoadType;
      activeRoadType = selRoadType;

      // In 'native' mode (Chỉnh Hộp Cam & Đường Vàng), check handles directly with high priority and proximity snap
      if (roadMode === 'native') {
        // Direct raycast on handle group first!
        const handleHits = raycaster.intersectObjects(nativeHandlesGroup.children, true);
        if (handleHits.length > 0) {
          let cur = handleHits[0].object;
          while (cur && cur !== scene) {
            if (cur.userData?.isNativeWalkHandle && cur.userData?.walkRef) {
              selectNativeWalkPoint(cur.userData.walkRef, cur.userData.pointIndex);
              return;
            }
            if (cur.userData?.isNativeCourtHandle && cur.userData?.courtRef) {
              selectNativeCourt(cur.userData.courtRef);
              return;
            }
            cur = cur.parent;
          }
        }

        // Also check allHits
        for (const h of allHits) {
          let cur = h.object;
          while (cur && cur !== scene) {
            if (cur.userData?.isNativeWalkHandle && cur.userData?.walkRef) {
              selectNativeWalkPoint(cur.userData.walkRef, cur.userData.pointIndex);
              return;
            }
            if (cur.userData?.isNativeCourtHandle && cur.userData?.courtRef) {
              selectNativeCourt(cur.userData.courtRef);
              return;
            }
            cur = cur.parent;
          }
        }

        // Proximity snap within 2.5m of any walkway node or court
        if (hp) {
          let bestDist = 2.5;
          let bestPt = null;
          if (roads && roads.paths) {
            for (const p of roads.paths) {
              if (p.hidden || p.class !== 1 || !p.points) continue;
              p.points.forEach((pt, idx) => {
                const d = Math.hypot(pt[0] - hp.x, pt[1] - hp.z);
                if (d < bestDist) {
                  bestDist = d;
                  bestPt = { path: p, pointIndex: idx };
                }
              });
            }
          }
          if (bestPt) {
            selectNativeWalkPoint(bestPt.path, bestPt.pointIndex);
            return;
          }

          const surf = findNativeSurfaceAtPoint(hp.x, hp.z);
          if (surf) {
            if (surf.kind === 'walk') selectNativeWalkPoint(surf.path, surf.pointIndex);
            else if (surf.kind === 'court') selectNativeCourt(surf.court);
            return;
          }
        }
        return;
      }

      if (roadMode === 'grid') {
                if (hp) {
          const { gx, gz } = worldToTile(hp.x, hp.z, gridStep);
          const key = `${gx},${gz}`;
          const existing = gridRoadsMap.get(key);
          isDraggingRoad = true;
          lastDragTile = [gx, gz];
          boxStartTile = [gx, gz];
          dragRoadBatch = [];

          if (isShiftDown) {
            if (existing) {
              dragRoadBatch.push({ action: 'remove', gx, gz, prevType: existing.type, step: existing.step });
              removeGridRoadTile(gx, gz, false);
            }
          } else {
            if (!existing || existing.type !== selRoadType) {
              dragRoadBatch.push({
                action: 'place',
                gx,
                gz,
                prevType: existing ? existing.type : null,
                newType: selRoadType,
                step: gridStep
              });
              placeGridRoadTile(gx, gz, selRoadType, gridStep, false);
            }
          }
        }
        return;
      }

      // Spline points mode
      for (const h of allHits) {
        const obj = h.object;
        if (obj.userData?.isRoadHandle) return;
        if (obj.userData?.isCustomRoad || obj.name?.startsWith('custom_road_') || obj.parent?.userData?.isCustomRoad) {
          selectCustomRoad(obj.userData?.isCustomRoad ? obj : (obj.parent?.userData?.isCustomRoad ? obj.parent : obj));
          return;
        }
      }
      if (hp) {
        addRoadControlPoint(hp);
      }
      return;
    }

    // -------------------------------------------------------------------------
    // TAB 5: TERRAIN & PAINT TAB
    // -------------------------------------------------------------------------
    if (activeTab === 'terrain') {
      if (hp) {
        const useSculpt = isShiftDown || terrainSubMode === 'sculpt';
        if (useSculpt) {
          activeSculptStroke = new Map();
          activeSculptSnaps = new Map();
          applySculpt(hp);
        } else {
          activePaintStroke = new Map();
          applyPaint(hp);
        }
      }
      return;
    }
  });

  // =========================================================================
  // CITY BUILDER TABS & EDIT MODE CONTROLLER
  // =========================================================================
  const toggleBtn = document.querySelector('#btn-toggle-edit');
  const editPanel = document.querySelector('#edit-panel');
  const simDock = document.querySelector('#simcity-dock');
  const bottomDrawer = document.querySelector('#bottom-editor-drawer');
  const tabs = ['select', 'buildings', 'props', 'foliage', 'roads', 'terrain', 'bulldoze'];

  function switchTab(targetTab) {
    if (typeof stopTerrainHoldLoop === 'function' && targetTab !== 'terrain') stopTerrainHoldLoop();
    activeTab = targetTab;
    tabs.forEach(t => {
      const b = document.getElementById('tab-btn-' + t);
      const c = document.getElementById('tab-content-' + t);
      if (b) {
        const isBull = t === 'bulldoze';
        b.style.background = t === targetTab ? (isBull ? '#dc2626' : '#059669') : '#cbd5e1';
        b.style.color = t === targetTab ? '#ffffff' : (isBull ? '#dc2626' : '#334155');
      }
      if (c) c.hidden = t !== targetTab;
    });

    // Sync SimCity Floating Bottom Dock buttons
    document.querySelectorAll('.sim-dock-btn').forEach(btn => {
      const dt = btn.getAttribute('data-dock-tab');
      const isAct = dt === targetTab;
      if (dt === 'bulldoze') {
        btn.style.background = isAct ? '#dc2626' : '#450a0a';
        btn.style.color = isAct ? '#ffffff' : '#fca5a5';
        btn.style.borderColor = isAct ? '#fef2f2' : '#ef4444';
      } else {
        btn.style.background = isAct ? '#059669' : '#1e293b';
        btn.style.color = isAct ? '#ffffff' : '#e2e8f0';
        btn.style.borderColor = isAct ? '#34d399' : '#475569';
      }
    });

    if (bottomDrawer) {
      const showDrawer = editModeActive && ['buildings', 'props', 'foliage', 'roads', 'terrain', 'bulldoze'].includes(targetTab);
      bottomDrawer.hidden = !showDrawer;
      bottomDrawer.style.display = showDrawer ? 'block' : 'none';
      // Sit just above the dock, whatever height the dock has at this window size
      const dockTop = document.querySelector('#simcity-dock')?.getBoundingClientRect().top;
      if (showDrawer && dockTop > 0) bottomDrawer.style.bottom = Math.round(window.innerHeight - dockTop + 8) + 'px';
    }

    const roadMode = document.querySelector('input[name="road-draw-mode"]:checked')?.value || 'grid';
    const propMode = document.querySelector('input[name="prop-place-mode"]:checked')?.value || 'single';
    const folMode = document.querySelector('input[name="foliage-place-mode"]:checked')?.value || 'single';

    if (targetTab === 'roads' && roadMode === 'native') {
      nativeHandlesGroup.visible = true;
      rebuildNativeSurfaceHandles();
      syncNativeSurfaceUI();
      controls.mouseButtons.LEFT = -1;
    } else {
      nativeHandlesGroup.visible = false;
      selectedNativeCourt = null;
      selectedNativeWalk = null;
      if (typeof nativeProxyObj !== 'undefined' && selectedObject === nativeProxyObj && typeof deselect === 'function') deselect();
      controls.mouseButtons.LEFT = -1;
    }
    controls.mouseButtons.MIDDLE = T.MOUSE.ROTATE;
    controls.mouseButtons.RIGHT = T.MOUSE.PAN;

    if (targetTab === 'terrain') {
      const useSculpt = terrainSubMode === 'sculpt';
      const rad = useSculpt ? sculptRadius : paintRadius;
      updateBrushMarkerGeometry(rad);
      if (typeof setTerrainConformingBrush === 'function') {
        setTerrainConformingBrush(hasLastBrush, lastBrushX, lastBrushZ, rad, resolveTerrainBrushColor(useSculpt, false));
      } else if (brushMarker) {
        brushMarker.visible = true;
      }
      transformControls.detach();
      helper.visible = false;
    } else if (targetTab === 'foliage') {
      updateFoliageListUI();
      if (folMode === 'brush') {
        updateBrushMarkerGeometry(6.0);
        if (typeof setTerrainConformingBrush === 'function') {
          setTerrainConformingBrush(hasLastBrush, lastBrushX, lastBrushZ, 6.0, BRUSH_TOOL_COLORS.foliage);
        } else if (brushMarker) {
          brushMarker.visible = true;
        }
      } else {
        if (typeof setTerrainConformingBrush === 'function') setTerrainConformingBrush(false);
        else if (brushMarker) brushMarker.visible = false;
      }
      if (selectedObject && selectedObject.userData?.isFoliage) {
        transformControls.attach(selectedObject);
        syncTransformGizmoAxes();
        helper.visible = true;
      }
    } else if (targetTab === 'props') {
      if (typeof setTerrainConformingBrush === 'function') setTerrainConformingBrush(false);
      else if (brushMarker) brushMarker.visible = false;
      updatePropsListUI();
      if (selectedObject && selectedObject.userData?.isProp) {
        transformControls.attach(selectedObject);
        syncTransformGizmoAxes();
        helper.visible = true;
      }
    } else if (targetTab === 'buildings') {
      if (typeof setTerrainConformingBrush === 'function') setTerrainConformingBrush(false);
      else if (brushMarker) brushMarker.visible = false;
      updateBuildingsQuickList();
      if (selectedObject && selectedObject.group) {
        transformControls.attach(selectedObject.group);
        transformControls.setMode('translate');
        syncTransformGizmoAxes();
        helper.visible = true;
      }
    } else {
      if (typeof setTerrainConformingBrush === 'function') setTerrainConformingBrush(false);
      else if (brushMarker) brushMarker.visible = false;
      if (selectedObject) {
        transformControls.attach(selectedObject.group || selectedObject);
        syncTransformGizmoAxes();
        helper.visible = true;
      }
    }
  }

  tabs.forEach(t => {
    const b = document.getElementById('tab-btn-' + t);
    if (b) b.onclick = () => switchTab(t);
  });

  function setEditMode(active) {
    editModeActive = active;
    if (toggleBtn) {
      toggleBtn.innerHTML = active
        ? '<span>🛠️</span> <span>Chế độ Biên tập: ĐANG BẬT</span>'
        : '<span>🛠️</span> <span>Chế độ Biên tập: TẮT</span>';
      toggleBtn.style.background = active ? '#dc2626' : '#059669';
    }
    if (editPanel) editPanel.hidden = !active;

    if (simDock) {
      simDock.hidden = !active;
      simDock.style.display = active ? 'flex' : 'none';
    }
    if (bottomDrawer) {
      bottomDrawer.hidden = true;
      bottomDrawer.style.display = 'none';
    }

    if (!active) {
      showPlacementStatus('');
      deselect();
      setEyedropperMode(false);
      if (typeof stopTerrainHoldLoop === 'function') stopTerrainHoldLoop();
      if (typeof setTerrainConformingBrush === 'function') setTerrainConformingBrush(false);
      else if (brushMarker) brushMarker.visible = false;
      if (typeof hasLastBrush !== 'undefined') hasLastBrush = false;
      ghostGroup.visible = false;
      tileCursorGroup.visible = false;
      linePreviewMesh.visible = false;
      if (nativeHandlesGroup) {
        nativeHandlesGroup.visible = false;
      }
      selectedNativeCourt = null;
      selectedNativeWalk = null;
      if (helper) helper.visible = false;
      transformControls.detach();
      setGridState({ visible: false });
      if (gridHelper) gridHelper.visible = false;
      if (bulldozeHoveredTarget) {
        setBulldozeHighlight(bulldozeHoveredTarget, false);
        bulldozeHoveredTarget = null;
      }
      controls.enabled = true;
      controls.mouseButtons.LEFT = -1;
      controls.mouseButtons.MIDDLE = T.MOUSE.ROTATE;
      controls.mouseButtons.RIGHT = T.MOUSE.PAN;
      document.body.style.cursor = 'default';
    } else {
      // Lazy-build native handles & studio catalog on first entry into Edit Mode
      ensureStudioCatalogPopulated();
      rebuildNativeSurfaceHandles();
      // Keep coordinate grid & floating coordinate labels OFF for a clean uncluttered editor!
      setGridState({ visible: false, snap: gridSnapEnabled });
      switchTab(activeTab);
      updateBuildingsQuickList();
      updatePropsListUI();
      updateFoliageListUI();
      renderRoadsDynamicList();
    }
  }

  if (toggleBtn) toggleBtn.onclick = () => setEditMode(!editModeActive);

  // Grid & Road UI bindings
  document.querySelector('#chk-show-grid')?.addEventListener('change', e => {
    setGridState({ visible: e.target.checked });
  });
  document.querySelector('#chk-grid-snap')?.addEventListener('change', e => {
    setGridState({ snap: e.target.checked });
    showToast(gridSnapEnabled ? `🧲 Đã BẬT Snap (${gridStep}m)` : '🧲 Đã TẮT Snap (kéo tự do mượt)', '#0284c7');
  });
  document.querySelector('#dock-btn-snap')?.addEventListener('click', () => {
    setGridState({ snap: !gridSnapEnabled });
    showToast(gridSnapEnabled ? `🧲 Đã BẬT Snap (${gridStep}m)` : '🧲 Đã TẮT Snap (kéo tự do mượt)', '#0284c7');
  });
  document.querySelector('#sel-grid-step')?.addEventListener('change', e => {
    setGridState({ step: parseFloat(e.target.value) });
  });
  document.querySelector('#sel-road-type')?.addEventListener('change', e => {
    activeRoadType = e.target.value;
  });
  document.querySelectorAll('input[name="road-draw-mode"]').forEach(radio => {
    radio.addEventListener('change', e => {
      const mode = e.target.value;
      const splineBtns = document.querySelector('#spline-road-btns');
      const gridPanel = document.querySelector('#road-grid-panel');
      const nativePanel = document.querySelector('#native-surface-panel');
      if (splineBtns) splineBtns.style.display = mode === 'points' ? 'flex' : 'none';
      if (gridPanel) gridPanel.hidden = (mode === 'native');
      if (nativePanel) nativePanel.hidden = (mode !== 'native');

      if (mode === 'native') {
        nativeHandlesGroup.visible = true;
        rebuildNativeSurfaceHandles();
        syncNativeSurfaceUI();
        controls.mouseButtons.LEFT = -1;
        renderRoadsDynamicList();
        showToast('🟧 Bấm vào bất kỳ Hộp màu cam hoặc Nút tròn màu vàng nào trên mặt đất để chỉnh!', '#d97706');
      } else {
        nativeHandlesGroup.visible = false;
        selectedNativeCourt = null;
        selectedNativeWalk = null;
        if (typeof nativeProxyObj !== 'undefined' && selectedObject === nativeProxyObj && typeof deselect === 'function') deselect();
        controls.mouseButtons.LEFT = -1;
      }
    });
  });

  // Orange Court Sliders & Buttons
  function updateSelectedCourtDimension(prop, val) {
    if (!selectedNativeCourt) return;
    const num = parseFloat(val);
    if (isNaN(num) || num <= 0) return;
    selectedNativeCourt[prop] = num;
    rebuildTerrainSurfaces();
    syncNativeSurfaceUI();
    saveStudioState();
  }
  document.querySelector('#rng-court-w')?.addEventListener('change', e => updateSelectedCourtDimension('w', e.target.value));
  document.querySelector('#rng-court-w')?.addEventListener('input', e => {
    const lbl = document.querySelector('#lbl-court-w');
    if (lbl) lbl.textContent = `${parseFloat(e.target.value).toFixed(1)}m`;
  });
  document.querySelector('#inp-court-w')?.addEventListener('change', e => updateSelectedCourtDimension('w', e.target.value));

  document.querySelector('#rng-court-d')?.addEventListener('change', e => updateSelectedCourtDimension('d', e.target.value));
  document.querySelector('#rng-court-d')?.addEventListener('input', e => {
    const lbl = document.querySelector('#lbl-court-d');
    if (lbl) lbl.textContent = `${parseFloat(e.target.value).toFixed(1)}m`;
  });
  document.querySelector('#inp-court-d')?.addEventListener('change', e => updateSelectedCourtDimension('d', e.target.value));

  document.querySelector('#rng-court-r')?.addEventListener('change', e => updateSelectedCourtDimension('r', e.target.value));
  document.querySelector('#rng-court-r')?.addEventListener('input', e => {
    const lbl = document.querySelector('#lbl-court-r');
    if (lbl) lbl.textContent = `${parseFloat(e.target.value).toFixed(1)}m`;
  });

  document.querySelector('#btn-court-rot-ccw')?.addEventListener('click', () => {
    if (!selectedNativeCourt) return;
    selectedNativeCourt.rotY = (selectedNativeCourt.rotY || 0) - Math.PI / 4;
    nativeProxyObj.rotation.y = selectedNativeCourt.rotY;
    rebuildTerrainSurfaces();
    syncNativeSurfaceUI();
    saveStudioState();
  });
  document.querySelector('#btn-court-rot-cw')?.addEventListener('click', () => {
    if (!selectedNativeCourt) return;
    selectedNativeCourt.rotY = (selectedNativeCourt.rotY || 0) + Math.PI / 4;
    nativeProxyObj.rotation.y = selectedNativeCourt.rotY;
    rebuildTerrainSurfaces();
    syncNativeSurfaceUI();
    saveStudioState();
  });
  function addNativeCourt(court) {
    const add = () => {
      court.hidden = false;
      terrain.courts.push(court);
      rebuildTerrainSurfaces();
      if (editModeActive) selectNativeCourt(court);
      saveStudioState();
    };
    add();
    pushUndo({
      type: 'add_native_court',
      court,
      undo: () => {
        const index = terrain.courts.indexOf(court);
        if (index !== -1) terrain.courts.splice(index, 1);
        if (selectedNativeCourt === court) selectedNativeCourt = null;
        if (selectedObject === nativeProxyObj && !selectedNativeCourt && !selectedNativeWalk) deselect();
        rebuildTerrainSurfaces();
        syncNativeSurfaceUI();
        saveStudioState();
      },
      redo: add
    });
  }

  document.querySelector('#btn-court-add-new')?.addEventListener('click', () => {
    const camTarget = (controls && controls.target) ? controls.target : { x: 0, z: 0 };
    if (!terrain.courts) terrain.courts = [];
    const newCourt = {
      id: `Court_${terrain.courts.length + 1}`,
      x: Number(camTarget.x.toFixed(1)),
      z: Number(camTarget.z.toFixed(1)),
      w: 12,
      d: 10,
      r: 2.0,
      rotY: 0,
      hidden: false
    };
    addNativeCourt(newCourt);
    showToast(`🟧 Đã tạo Hộp Cam mới (${newCourt.id})! Kéo di chuyển hoặc chỉnh W/D bên dưới.`, '#ea580c');
  });

  document.querySelector('#btn-court-duplicate')?.addEventListener('click', () => {
    if (!selectedNativeCourt) return;
    const src = selectedNativeCourt;
    const dup = {
      id: `Court_${terrain.courts.length + 1}`,
      x: Number((src.x + 4).toFixed(2)),
      z: Number((src.z + 4).toFixed(2)),
      w: src.w,
      d: src.d,
      r: src.r,
      rotY: src.rotY || 0,
      hidden: false
    };
    terrain.courts.push(dup);
    rebuildTerrainSurfaces();
    selectNativeCourt(dup);
    saveStudioState();
    showToast(`📋 Đã nhân bản Hộp màu cam (${dup.id})!`, '#0284c7');
  });
  document.querySelector('#btn-court-delete')?.addEventListener('click', () => {
    if (!selectedNativeCourt) return;
    const c = selectedNativeCourt;
    c.hidden = true;
    selectedNativeCourt = null;
    deselect();
    rebuildTerrainSurfaces();
    syncNativeSurfaceUI();
    saveStudioState();
    pushUndo({
      type: 'delete_native_court',
      court: c,
      undo: () => { c.hidden = false; rebuildTerrainSurfaces(); saveStudioState(); },
      redo: () => { c.hidden = true; rebuildTerrainSurfaces(); saveStudioState(); }
    });
    showToast(`🗑️ Đã xóa Hộp màu cam (${c.id})!`, '#dc2626');
  });

  // Yellow Walkway Sliders & Buttons
  document.querySelector('#rng-walk-w')?.addEventListener('change', e => {
    if (!selectedNativeWalk) return;
    selectedNativeWalk.path.width = parseFloat(e.target.value) || 2.0;
    if (selectedNativeWalk.path.__isAccessRoad) {
      window.__ANPHIM_DISTRICTS__?.rebuildAccessRoads?.();
      window.__ANPHIM_DISTRICTS__?.saveAccessRoads?.();
    } else {
      rebuildTerrainSurfaces();
    }
    syncNativeSurfaceUI();
    saveStudioState();
  });
  document.querySelector('#rng-walk-w')?.addEventListener('input', e => {
    const lbl = document.querySelector('#lbl-walk-w');
    if (lbl) lbl.textContent = `${parseFloat(e.target.value).toFixed(1)}m`;
  });

  document.querySelector('#btn-walk-add-pt')?.addEventListener('click', () => {
    if (!selectedNativeWalk) return;
    const { path, pointIndex } = selectedNativeWalk;
    if (isAccessRoadBridgeSegment(path, pointIndex)) {
      showToast('⚠️ Không thể thêm mốc trên mặt cầu!', '#d97706');
      return;
    }
    const cur = path.points[pointIndex];
    const newPt = [Number((cur[0] + 3).toFixed(1)), Number((cur[1] + 2).toFixed(1))];
    if ((path.__isAccessRoad || path.__isDistrictRoad) && cur[2] != null) newPt.push(cur[2]);
    const insertIdx = pointIndex + 1;
    editNativeWalkNode({path, index: insertIdx, point: newPt, insert: true, selectionBefore: pointIndex, selectionAfter: insertIdx, type: 'extend_native_walk_pt'});
    showToast(path.__isDistrictRoad ? '➕ Đã thêm mốc mới cho Đường Nội Khu (nhà tự xếp theo)!' : (path.__isAccessRoad ? '➕ Đã thêm mốc mới vào Đường Nhựa!' : '➕ Đã thêm mốc mới vào Đường đi bộ!'), '#0284c7');
  });

  function finishNativeWalkNodeEdit(path, pointIndex) {
    if (!selectedObject || selectedNativeWalk?.path === path) {
      if (path.hidden) {
        selectedNativeWalk = null;
        deselect();
      } else {
        selectNativeWalkPoint(path, pointIndex);
      }
    }
    finishNativeWalkEdit(path);
  }

  function editNativeWalkNode({path, index, point, insert, selectionBefore, selectionAfter, type = insert ? 'insert_native_walk_pt' : 'delete_native_walk_pt'}) {
    const apply = (add, selectionIndex) => {
      if (add) path.points.splice(index, 0, [...point]);
      else path.points.splice(index, 1);
      if (path.bridges) path.bridges = shiftAccessRoadBridgeIndices(path.bridges, index, add);
      finishNativeWalkNodeEdit(path, selectionIndex);
    };
    apply(insert, selectionAfter);
    pushUndo({
      type,
      paths: [path],
      undo: () => apply(!insert, selectionBefore),
      redo: () => apply(insert, selectionAfter)
    });
  }

  document.querySelector('#btn-walk-split-seg')?.addEventListener('click', () => {
    if (!selectedNativeWalk) return;
    const { path, pointIndex } = selectedNativeWalk;
    const nextIdx = pointIndex < path.points.length - 1 ? pointIndex + 1 : Math.max(0, pointIndex - 1);
    const insertAfter = Math.min(pointIndex, nextIdx);
    if (isAccessRoadBridgeSegment(path, insertAfter)) {
      showToast('⚠️ Không thể chèn mốc trên mặt cầu!', '#d97706');
      return;
    }
    const pA = path.points[Math.min(pointIndex, nextIdx)];
    const pB = path.points[Math.max(pointIndex, nextIdx)];
    const midPt = [Number(((pA[0] + pB[0]) / 2).toFixed(2)), Number(((pA[1] + pB[1]) / 2).toFixed(2))];
    if ((path.__isAccessRoad || path.__isDistrictRoad) && pA[2] != null && pB[2] != null) midPt.push((pA[2] + pB[2]) / 2);
    const insertAt = insertAfter + 1;
    editNativeWalkNode({path, index: insertAt, point: midPt, insert: true, selectionBefore: pointIndex, selectionAfter: insertAt});
    showToast(path.__isDistrictRoad ? '🔹 Đã chèn mốc giữa Đường Nội Khu để uốn mượt!' : (path.__isAccessRoad ? '🔹 Đã chèn mốc giữa đoạn Đường Nhựa để uốn mượt!' : '🔹 Đã chèn điểm giữa đoạn Đường đi bộ để uốn cong!'), '#0284c7');
  });

  document.querySelector('#btn-walk-straighten')?.addEventListener('click', () => {
    if (!selectedNativeWalk) return;
    const { path } = selectedNativeWalk;
    if (path.points.length <= 2) {
      showToast('📏 Nhánh đường này đã là đường thẳng 2 đầu!', '#0d9488');
      return;
    }
    straightenRoadApproaches(path);
    if (path.__isDistrictRoad) {
      window.__ANPHIM_DISTRICTS__?.updateDistrictRoad?.(path.id, path.points);
      window.__ANPHIM_DISTRICTS__?.saveDistrictRoads?.();
    } else if (path.__isAccessRoad) {
      window.__ANPHIM_DISTRICTS__?.rebuildAccessRoads?.();
      window.__ANPHIM_DISTRICTS__?.saveAccessRoads?.();
    } else {
      rebuildTerrainSurfaces();
    }
    selectNativeWalkPoint(path, selectedNativeWalk.pointIndex);
    saveStudioState();
    showToast(path.bridges?.length ? '📏 Đã căn thẳng các mốc ngoài mặt cầu!' : '📏 Đã căn thẳng tắp toàn bộ các mốc của tuyến đường!', '#0d9488');
  });

  document.querySelector('#btn-walk-del-pt')?.addEventListener('click', () => {
    if (!selectedNativeWalk) return;
    const { path, pointIndex } = selectedNativeWalk;
    if (path.bridges?.some(span => span.includes(pointIndex))) {
      showToast('⚠️ Không thể xóa mốc đầu cầu!', '#d97706');
      return;
    }
    if (path.__isDistrictRoad && pointIndex === 0) {
      showToast('⚠️ Không thể xóa mốc cổng quận (#1)!', '#d97706');
      return;
    }
    if (path.points.length <= 2) {
      if (path.__isAccessRoad || path.__isDistrictRoad) {
        showToast('⚠️ Tuyến Đường Nhựa cần ít nhất 2 mốc!', '#d97706');
        return;
      }
      const setHidden = hidden => {
        path.hidden = hidden;
        finishNativeWalkNodeEdit(path, pointIndex);
      };
      setHidden(true);
      pushUndo({
        type: 'delete_native_walk_pt',
        paths: [path],
        undo: () => setHidden(false),
        redo: () => setHidden(true)
      });
      showToast('🗑️ Đã xóa tuyến Đường vàng (do chỉ còn < 2 điểm)!', '#dc2626');
      return;
    }
    const nextIdx = Math.max(0, pointIndex - 1);
    const point = [...path.points[pointIndex]];
    editNativeWalkNode({path, index: pointIndex, point, insert: false, selectionBefore: pointIndex, selectionAfter: nextIdx});
    showToast(path.__isAccessRoad ? '✂️ Đã xóa 1 mốc của Đường Nhựa!' : '✂️ Đã xóa 1 mốc của Đường vàng!', '#ea580c');
  });

  document.querySelector('#btn-walk-detach')?.addEventListener('click', () => {
    if (!selectedNativeWalk) return;
    const { path, pointIndex } = selectedNativeWalk;
    const linked = findConnectedRoadNodes(path, pointIndex, 0.45);
    if (!linked.length) {
      showToast('ℹ️ Mốc này hiện không dính nối với đường nào khác.', '#64748b');
      return;
    }
    const cur = path.points[pointIndex];
    const origPt = [...cur];
    const neighborIdx = pointIndex > 0 ? pointIndex - 1 : Math.min(path.points.length - 1, pointIndex + 1);
    const neighbor = path.points[neighborIdx] || [cur[0] + 1, cur[1]];
    let dx = neighbor[0] - cur[0], dz = neighbor[1] - cur[1];
    const len = Math.hypot(dx, dz) || 1;
    dx /= len; dz /= len;
    const separatedPt = [Number((cur[0] + dx * 2.8).toFixed(2)), Number((cur[1] + dz * 2.8).toFixed(2)), ...cur.slice(2)];
    const applyPt = pt => {
      path.points[pointIndex] = [...pt];
      selectNativeWalkPoint(path, pointIndex);
      finishNativeWalkEdit(path);
    };
    applyPt(separatedPt);
    pushUndo({
      type: 'detach_native_walk_pt',
      paths: [path],
      undo: () => applyPt(origPt),
      redo: () => applyPt(separatedPt)
    });
    showToast('🔓 Đã tách đầu đường ra khỏi điểm nối — kéo sát lại (≤ 2.6m) sẽ tự dính lại!', '#7c3aed');
  });

  document.querySelector('#btn-walk-delete')?.addEventListener('click', () => {
    if (!selectedNativeWalk) return;
    const p = selectedNativeWalk.path;
    if (p.__isDistrictRoad) {
      window.__ANPHIM_DISTRICTS__?.resetDistrictRoad?.(p.id);
      selectedNativeWalk = null;
      deselect();
      rebuildNativeSurfaceHandles();
      syncNativeSurfaceUI();
      showToast(`↺ Đã khôi phục Đường Nội Khu (${p.label || p.id}) về nguyên bản!`, '#7c3aed');
      return;
    }
    if (p.__isAccessRoad) {
      window.__ANPHIM_DISTRICTS__?.resetAccessRoads?.(p.id);
      selectNativeWalkPoint(p, 0);
      showToast(`↺ Đã khôi phục tuyến Đường Nhựa (${p.id}) về nguyên bản!`, '#0284c7');
      return;
    }
    p.hidden = true;
    selectedNativeWalk = null;
    deselect();
    rebuildTerrainSurfaces();
    syncNativeSurfaceUI();
    saveStudioState();
    pushUndo({
      type: 'delete_native_walk',
      paths: [p],
      undo: () => { p.hidden = false; rebuildTerrainSurfaces(); saveStudioState(); },
      redo: () => { p.hidden = true; rebuildTerrainSurfaces(); saveStudioState(); }
    });
    showToast(`🗑️ Đã xóa tuyến Đường màu vàng (${p.id})!`, '#dc2626');
  });

  // Add new Orange Court or Yellow Walkway
  document.querySelector('#btn-add-new-court')?.addEventListener('click', () => {
    const cx = Math.round(controls.target.x);
    const cz = Math.round(controls.target.z);
    const newCourt = {
      id: `Court_${terrain.courts.length + 1}`,
      x: cx,
      z: cz,
      w: 8,
      d: 6,
      r: 1.5,
      rotY: 0,
      hidden: false
    };
    addNativeCourt(newCourt);
  });

  document.querySelector('#btn-add-new-walk')?.addEventListener('click', () => {
    const cx = Math.round(controls.target.x);
    const cz = Math.round(controls.target.z);
    const pts = [[cx - 4, cz], [cx + 4, cz]];
    const curve = new T.CatmullRomCurve3(pts.map(p => new T.Vector3(p[0], 0, p[1])), false, 'centripetal');
    const newWalk = {
      id: `walk:custom_${Date.now().toString().slice(-4)}`,
      points: pts,
      width: 2.0,
      class: 1,
      hidden: false,
      curve
    };
    const add = () => {
      newWalk.hidden = false;
      roads.paths.push(newWalk);
      rebuildTerrainSurfaces();
      if (editModeActive) selectNativeWalkPoint(newWalk, 1);
      saveStudioState();
    };
    add();
    pushUndo({
      type: 'add_native_walk',
      paths: [newWalk],
      undo: () => {
        const index = roads.paths.indexOf(newWalk);
        if (index !== -1) roads.paths.splice(index, 1);
        if (selectedNativeWalk?.path === newWalk) selectedNativeWalk = null;
        if (selectedObject === nativeProxyObj && !selectedNativeCourt && !selectedNativeWalk) deselect();
        rebuildTerrainSurfaces();
        syncNativeSurfaceUI();
        saveStudioState();
      },
      redo: add
    });
  });

  document.querySelector('#btn-reset-native-surfaces')?.addEventListener('click', () => {
    if (!confirm('Khôi phục toàn bộ Hộp màu cam & Đường màu vàng về trạng thái mặc định ban đầu?')) return;
    const customRoadIds = new Set(customRoadsList.map(road => road.id));
    const resetsWalk = path => path.class === 1 && !path.isCustomRoad && !customRoadIds.has(path.id);
    for (const stack of [undoStack, redoStack]) {
      for (let i = stack.length - 1; i >= 0; i--) {
        const action = stack[i];
        if (action.court || action.paths?.some(resetsWalk)) stack.splice(i, 1);
      }
    }
    if (terrain && terrain.courts) {
      terrain.courts.length = 0;
      for (const ic of initialNativeCourts) terrain.courts.push({ ...ic });
    }
    if (roads && roads.paths) {
      for (let i = roads.paths.length - 1; i >= 0; i--) {
        if (resetsWalk(roads.paths[i])) roads.paths.splice(i, 1);
      }
      for (const iw of initialNativeWalks) {
        const pts = iw.points.map(pt => [pt[0], pt[1]]);
        const curve = new T.CatmullRomCurve3(pts.map(p => new T.Vector3(p[0], 0, p[1])), false, 'centripetal');
        roads.paths.push({
          id: iw.id,
          points: pts,
          width: iw.width || 2.0,
          class: 1,
          hidden: false,
          curve
        });
      }
    }
    selectedNativeCourt = null;
    selectedNativeWalk = null;
    deselect();
    rebuildTerrainSurfaces();
    syncNativeSurfaceUI();
    saveStudioState();
    showToast('🔄 Đã khôi phục Hộp màu cam & Đường màu vàng về gốc!', '#0284c7');
  });

  document.querySelector('#btn-finish-road')?.addEventListener('click', finishCurrentRoad);
  document.querySelector('#btn-undo-road-pt')?.addEventListener('click', undoLastRoadPoint);
  document.querySelector('#btn-delete-selected-road')?.addEventListener('click', () => {
    if (selectedRoad) {
      deleteCustomRoad(selectedRoad.id);
    } else if (selectedNativeWalk) {
      const p = selectedNativeWalk.path;
      p.hidden = true;
      selectedNativeWalk = null;
      deselect();
      rebuildTerrainSurfaces();
      syncNativeSurfaceUI();
      saveStudioState();
      showToast('🗑️ Đã xóa tuyến đường vàng được chọn!', '#dc2626');
    } else {
      showToast('⚠️ Chưa chọn tuyến đường nào để xóa! Hãy click vào đường cần xóa hoặc chọn từ danh sách.', '#f59e0b');
    }
  });
  document.querySelector('#btn-clear-roads')?.addEventListener('click', () => {
    if (confirm('Xóa toàn bộ các ô đường và tuyến đường mới vẽ?')) clearCustomRoads();
  });

  // Tab 5: Terrain Sculpting & Ground Painting UI Bindings
  function updateTerrainBadgeUI() {
    const badge = document.querySelector('#terrain-active-badge');
    if (badge) {
      if (terrainSubMode === 'sculpt') {
        const modeNames = {
          raise: '⬆️ Nâng cao đất',
          lower: '⬇️ Hạ thấp đất',
          flatten: '➖ San phẳng',
          smooth: '〰️ Làm mịn'
        };
        badge.innerHTML = `⛰️ Đang chọn: <b>Cọ Nắn Địa Hình (${modeNames[sculptMode] || sculptMode})</b> — Kéo chuột trái trên đất để nắn!`;
        badge.style.background = '#dcfce7';
        badge.style.color = '#065f46';
        badge.style.borderColor = '#10b981';
      } else {
        const paintNames = {
          grass: '🟢 Cỏ xanh',
          dirt: '🟠 Đất cam',
          gravel: '🟡 Cát vàng',
          stone: '⚪ Đá sỏi'
        };
        badge.innerHTML = `🎨 Đang chọn: <b>Cọ Sơn Mặt Đất (${paintNames[paintMaterialType] || paintMaterialType})</b> — Kéo chuột trái để sơn màu!`;
        badge.style.background = '#fef3c7';
        badge.style.color = '#92400e';
        badge.style.borderColor = '#f59e0b';
      }
    }
    const sculptBtns = {
      raise: document.querySelector('#btn-sculpt-raise'),
      lower: document.querySelector('#btn-sculpt-lower'),
      flatten: document.querySelector('#btn-sculpt-flatten'),
      smooth: document.querySelector('#btn-sculpt-smooth')
    };
    for (const [m, btn] of Object.entries(sculptBtns)) {
      if (!btn) continue;
      const isAct = terrainSubMode === 'sculpt' && sculptMode === m;
      btn.style.background = isAct ? '#047857' : '#05966930';
      btn.style.color = isAct ? '#ffffff' : '#065f46';
    }
    const paintBtns = {
      grass: document.querySelector('#btn-paint-grass'),
      dirt: document.querySelector('#btn-paint-dirt'),
      gravel: document.querySelector('#btn-paint-gravel'),
      stone: document.querySelector('#btn-paint-stone')
    };
    for (const [pt, btn] of Object.entries(paintBtns)) {
      if (!btn) continue;
      const isAct = terrainSubMode === 'paint' && paintMaterialType === pt;
      btn.style.outline = isAct ? '2px solid #047857' : 'none';
      btn.style.fontWeight = isAct ? 'bold' : 'normal';
    }
  }

  ['raise', 'lower', 'flatten', 'smooth'].forEach(mode => {
    document.querySelector(`#btn-sculpt-${mode}`)?.addEventListener('click', () => {
      terrainSubMode = 'sculpt';
      sculptMode = mode;
      updateBrushMarkerGeometry(sculptRadius);
      setTerrainConformingBrush(hasLastBrush, lastBrushX, lastBrushZ, sculptRadius, resolveTerrainBrushColor(true, false));
      updateTerrainBadgeUI();
    });
  });

  document.querySelector('#rng-brush-size')?.addEventListener('input', e => {
    sculptRadius = parseFloat(e.target.value) || 6.0;
    const lbl = document.querySelector('#lbl-brush-size');
    if (lbl) lbl.textContent = `${sculptRadius.toFixed(1)}m`;
    if (terrainSubMode === 'sculpt') {
      updateBrushMarkerGeometry(sculptRadius);
      setTerrainConformingBrush(hasLastBrush, lastBrushX, lastBrushZ, sculptRadius, resolveTerrainBrushColor(true, false));
    }
  });

  document.querySelector('#rng-brush-strength')?.addEventListener('input', e => {
    sculptStrength = parseFloat(e.target.value) || 0.4;
    const lbl = document.querySelector('#lbl-brush-strength');
    if (lbl) lbl.textContent = sculptStrength.toFixed(2);
  });

  ['grass', 'dirt', 'gravel', 'stone'].forEach(pt => {
    document.querySelector(`#btn-paint-${pt}`)?.addEventListener('click', () => {
      terrainSubMode = 'paint';
      paintMaterialType = pt;
      updateBrushMarkerGeometry(paintRadius);
      setTerrainConformingBrush(hasLastBrush, lastBrushX, lastBrushZ, paintRadius, resolveTerrainBrushColor(false, false));
      updateTerrainBadgeUI();
    });
  });

  document.querySelector('#rng-paint-size')?.addEventListener('input', e => {
    paintRadius = parseFloat(e.target.value) || 5.0;
    const lbl = document.querySelector('#lbl-paint-size');
    if (lbl) lbl.textContent = `${paintRadius.toFixed(1)}m`;
    if (terrainSubMode === 'paint') {
      updateBrushMarkerGeometry(paintRadius);
      setTerrainConformingBrush(hasLastBrush, lastBrushX, lastBrushZ, paintRadius, resolveTerrainBrushColor(false, false));
    }
  });

  document.querySelector('#rng-paint-intensity')?.addEventListener('input', e => {
    paintIntensity = parseFloat(e.target.value) || 0.35;
    const lbl = document.querySelector('#lbl-paint-intensity');
    if (lbl) lbl.textContent = paintIntensity.toFixed(2);
  });

  document.querySelector('#btn-reset-terrain')?.addEventListener('click', () => {
    resetTerrainHeights();
    rebuildTerrainGrid();
    saveStudioState();
  });

  document.querySelector('#btn-reset-paint')?.addEventListener('click', () => {
    resetGroundPaint();
    saveStudioState();
  });

  // Tab 4: Assets bindings
  document.querySelector('#btn-delete-asset')?.addEventListener('click', deleteSelectedAsset);
  document.querySelector('#btn-duplicate-asset')?.addEventListener('click', () => duplicateSelected());
  document.querySelector('#btn-clear-assets')?.addEventListener('click', () => {
    if (confirm('Dọn dẹp toàn bộ cây cối và đồ vật đã tự đặt?')) clearAllCustomAssets();
  });

  // Tab 1: Buildings & Object Inspector bindings
  const btnTranslate = document.querySelector('#btn-mode-translate');
  const btnRotate = document.querySelector('#btn-mode-rotate');
  const btnScale = document.querySelector('#btn-mode-scale');
  const btnDuplicateObj = document.querySelector('#btn-duplicate-object');
  const btnDeleteObj = document.querySelector('#btn-delete-object');
  const chkGroundSnap = document.querySelector('#chk-ground-snap');

  if (chkGroundSnap) {
    chkGroundSnap.onchange = e => {
      groundSnapEnabled = e.target.checked;
      syncTransformGizmoAxes();
    };
  }

  if (btnTranslate) {
    btnTranslate.onclick = () => {
      transformControls.setMode('translate');
      syncTransformGizmoAxes();
      btnTranslate.style.background = '#047857';
      btnTranslate.style.color = '#fff';
      if (btnRotate) { btnRotate.style.background = '#05966930'; btnRotate.style.color = '#065f46'; }
      if (btnScale) { btnScale.style.background = '#05966930'; btnScale.style.color = '#065f46'; }
    };
  }

  if (btnRotate) {
    btnRotate.onclick = () => {
      transformControls.setMode('rotate');
      syncTransformGizmoAxes();
      btnRotate.style.background = '#047857';
      btnRotate.style.color = '#fff';
      if (btnTranslate) { btnTranslate.style.background = '#05966930'; btnTranslate.style.color = '#065f46'; }
      if (btnScale) { btnScale.style.background = '#05966930'; btnScale.style.color = '#065f46'; }
    };
  }

  if (btnScale) {
    btnScale.onclick = () => {
      transformControls.setMode('scale');
      syncTransformGizmoAxes();
      btnScale.style.background = '#047857';
      btnScale.style.color = '#fff';
      if (btnTranslate) { btnTranslate.style.background = '#05966930'; btnTranslate.style.color = '#065f46'; }
      if (btnRotate) { btnRotate.style.background = '#05966930'; btnRotate.style.color = '#065f46'; }
    };
  }

  if (btnDuplicateObj) {
    btnDuplicateObj.onclick = () => duplicateSelected();
  }

  if (btnDeleteObj) {
    btnDeleteObj.onclick = () => deleteSelectedAsset();
  }

  // Material Editor inputs
  document.querySelector('#mat-color-picker')?.addEventListener('input', e => {
    if (selectedObject) setMaterialProperties(selectedObject, { color: e.target.value });
  });
  document.querySelector('#mat-roughness-slider')?.addEventListener('input', e => {
    const v = parseFloat(e.target.value);
    document.querySelector('#lbl-mat-roughness').textContent = v.toFixed(2);
    if (selectedObject) setMaterialProperties(selectedObject, { roughness: v });
  });
  document.querySelector('#mat-metalness-slider')?.addEventListener('input', e => {
    const v = parseFloat(e.target.value);
    document.querySelector('#lbl-mat-metalness').textContent = v.toFixed(2);
    if (selectedObject) setMaterialProperties(selectedObject, { metalness: v });
  });

  document.querySelector('#inp-hierarchy-search')?.addEventListener('input', () => updateHierarchyUI());


  // Rotate Quick Buttons & Controls for Buildings
  document.querySelector('#btn-rotate-ccw')?.addEventListener('click', () => rotateSelectedObject(-90));
  document.querySelector('#btn-rotate-cw')?.addEventListener('click', () => rotateSelectedObject(90));
  document.querySelector('#btn-rotate-45')?.addEventListener('click', () => rotateSelectedObject(45));
  document.querySelector('#btn-rotate-180')?.addEventListener('click', () => rotateSelectedObject(180));
  document.querySelector('#slider-rotate-y')?.addEventListener('input', e => setRotationSelectedObject(e.target.value));
  document.querySelector('#inp-rotate-y')?.addEventListener('change', e => setRotationSelectedObject(e.target.value, { recordUndo: true }));

  // Rotate Quick Buttons for Props
  document.querySelector('#btn-prop-rot-ccw')?.addEventListener('click', () => rotateSelectedObject(-90));
  document.querySelector('#btn-prop-rot-cw')?.addEventListener('click', () => rotateSelectedObject(90));
  document.querySelector('#btn-prop-rot-45')?.addEventListener('click', () => rotateSelectedObject(45));

  // Rotate Quick Buttons for Foliage
  document.querySelector('#btn-foliage-rot-ccw')?.addEventListener('click', () => rotateSelectedObject(-90));
  document.querySelector('#btn-foliage-rot-cw')?.addEventListener('click', () => rotateSelectedObject(90));
  document.querySelector('#btn-foliage-rot-45')?.addEventListener('click', () => rotateSelectedObject(45));

  // Tab 1: Buildings Buttons
  document.querySelector('#btn-copy-coords')?.addEventListener('click', () => {
    if (!selectedObject) {
      showToast('Chưa chọn tòa nhà nào để copy!', '#f59e0b');
      return;
    }
    const grp = selectedObject.group || selectedObject;
    const x = grp.position.x.toFixed(2);
    const y = grp.position.y.toFixed(2);
    const z = grp.position.z.toFixed(2);
    const rot = ((grp.rotation.y * 180) / Math.PI).toFixed(1);
    const text = `Tòa nhà: ${selectedObject.name || grp.name}\nPosition: [${x}, ${y}, ${z}]\nRotation: ${rot}°`;
    if (navigator.clipboard) {
      navigator.clipboard.writeText(text).then(() => {
        showToast(`Đã copy tọa độ [${x}, ${z}]!`, '#059669');
      }).catch(() => prompt('Tọa độ:', text));
    } else {
      prompt('Tọa độ:', text);
    }
  });

  document.querySelector('#btn-download-layout')?.addEventListener('click', () => {
    const layoutExport = {
      schemaVersion: '2.5.0-art-review-d',
      timestamp: new Date().toISOString(),
      buildings: []
    };
    for (const [id, fp] of buildingFootprints) {
      const p = fp.group.position;
      layoutExport.buildings.push({
        id,
        name: fp.name,
        position: [Number(p.x.toFixed(2)), Number(p.y.toFixed(2)), Number(p.z.toFixed(2))],
        rotationY: Number(fp.group.rotation.y.toFixed(3))
      });
    }
    const blob = new Blob([JSON.stringify(layoutExport, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `campus-layout-topology-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Đã lưu file Topology thành công!', '#059669');
  });

  // Tab 2: Props Buttons & Line Mode
  document.querySelector('#btn-prop-translate')?.addEventListener('click', () => {
    transformControls.setMode('translate');
    syncTransformGizmoAxes();
  });
  document.querySelector('#btn-prop-rotate')?.addEventListener('click', () => {
    transformControls.setMode('rotate');
    syncTransformGizmoAxes();
  });
  document.querySelector('#btn-prop-scale')?.addEventListener('click', () => {
    transformControls.setMode('scale');
    syncTransformGizmoAxes();
  });
  document.querySelector('#btn-prop-duplicate')?.addEventListener('click', () => {
    duplicateSelected();
    updatePropsListUI();
  });
  document.querySelector('#btn-prop-delete')?.addEventListener('click', () => {
    deleteSelectedAsset();
    updatePropsListUI();
  });
  document.querySelectorAll('input[name="prop-place-mode"]').forEach(rad => {
    rad.addEventListener('change', e => {
      const spRow = document.querySelector('#prop-line-spacing-row');
      if (spRow) spRow.style.display = e.target.value === 'line' ? 'flex' : 'none';
      if (activeTab === 'props') switchTab('props');
    });
  });

  // Tab 3: Foliage Buttons & Line Mode
  document.querySelector('#btn-foliage-translate')?.addEventListener('click', () => {
    transformControls.setMode('translate');
    syncTransformGizmoAxes();
  });
  document.querySelector('#btn-foliage-rotate')?.addEventListener('click', () => {
    transformControls.setMode('rotate');
    syncTransformGizmoAxes();
  });
  document.querySelector('#btn-foliage-scale')?.addEventListener('click', () => {
    transformControls.setMode('scale');
    syncTransformGizmoAxes();
  });
  document.querySelector('#btn-foliage-duplicate')?.addEventListener('click', () => {
    duplicateSelected();
    updateFoliageListUI();
  });
  document.querySelector('#btn-foliage-delete')?.addEventListener('click', () => {
    if (!selectedObject?.userData?.isFoliage) return;
    deleteSelectedAsset();
    updateFoliageListUI();
  });
  document.querySelector('#btn-foliage-clear')?.addEventListener('click', () => {
    if (confirm('Dọn dẹp toàn bộ cây cối mới trồng?')) {
      clearPlantedFoliage();
    }
  });
  document.querySelectorAll('input[name="foliage-place-mode"]').forEach(rad => {
    rad.addEventListener('change', e => {
      const spRow = document.querySelector('#foliage-line-spacing-row');
      if (spRow) spRow.style.display = e.target.value === 'line' ? 'flex' : 'none';
      if (activeTab === 'foliage') switchTab('foliage');
    });
  });

  // SimCity Dock & New Tools Bindings
  document.querySelectorAll('.sim-dock-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const target = btn.getAttribute('data-dock-tab');
      if (target) switchTab(target);
    });
  });
  document.querySelector('#dock-btn-eyedropper')?.addEventListener('click', () => {
    setEyedropperMode(!eyedropperActive);
  });
  
  // Select Tool Actions (Rotate & Delete & Target Info UI)
  function updateSelectTargetInfoUI() {
    const infoEl = document.querySelector('#select-active-target-info');
    if (!infoEl) return;
    if (selectedObject && selectedObject.userData?.buildingId) {
      infoEl.innerHTML = `🏛️ Selected Building: <b style="color:#38bdf8;">${selectedObject.userData.buildingId}</b> [Pos: ${selectedObject.group?.position.x.toFixed(1)}, ${selectedObject.group?.position.z.toFixed(1)}]`;
    } else if (selectedObject && selectedObject.userData?.isCustomAsset) {
      infoEl.innerHTML = `🌳 Selected Prop/Tree: <b style="color:#34d399;">${selectedObject.name || selectedObject.userData?.assetType}</b> [Pos: ${selectedObject.position.x.toFixed(1)}, ${selectedObject.position.z.toFixed(1)}]`;
    } else if (selectedNativeCourt) {
      infoEl.innerHTML = `🟧 Selected Orange Court: <b style="color:#fb923c;">${selectedNativeCourt.id}</b> [W: ${selectedNativeCourt.w}m, D: ${selectedNativeCourt.d}m, Rot: ${(selectedNativeCourt.rotY || 0).toFixed(2)}]`;
    } else if (selectedNativeWalk) {
      infoEl.innerHTML = `🟡 Selected Walkway Handle: <b style="color:#facc15;">${selectedNativeWalk.path?.id}</b> [Node #${selectedNativeWalk.pointIndex + 1}]`;
    } else {
      infoEl.innerHTML = `🎯 Current Target: <i style="color:#94a3b8;">(Click on any object in the 3D scene)</i>`;
    }
  }

  document.querySelector('#btn-select-tool-rot')?.addEventListener('click', () => {
    if (selectedObject) {
      rotateSelectedObject(90);
    } else if (selectedNativeCourt) {
      selectedNativeCourt.rotY = (selectedNativeCourt.rotY || 0) + Math.PI / 2;
      nativeProxyObj.rotation.y = selectedNativeCourt.rotY;
      rebuildTerrainSurfaces();
      rebuildNativeWalkwaysAndCourtsMeshes();
      syncNativeSurfaceUI();
      updateSelectTargetInfoUI();
    }
  });

  document.querySelector('#btn-select-tool-del')?.addEventListener('click', () => {
    deleteSelectedAsset();
    updateSelectTargetInfoUI();
  });

  document.querySelector('#dock-btn-rotate')?.addEventListener('click', () => {
    if (selectedObject) rotateSelectedObject(90);
    else {
      ghostRotationY = (ghostRotationY + Math.PI / 2) % (Math.PI * 2);
      showToast('🔄 Đã xoay hướng đặt đối tượng +90°', '#0284c7');
    }
  });
  document.querySelector('#dock-btn-undo')?.addEventListener('click', executeUndo);
  async function saveRoadsToDisk({closeEditor = false, silentOnStatic = false} = {}) {
    const payload = window.__ANPHIM_DISTRICTS__?.exportRoadTopology?.();
    if (!payload) return false;
    try {
      const res = await fetch('/api/save-roads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      window.__ANPHIM_DISTRICTS__?.clearRoadStorage?.();
      showToast('✅ Đã lưu vĩnh viễn toàn bộ đường vào physical-topology.json (dùng chung mọi máy/trình duyệt)!', '#059669');
      if (closeEditor) {
        selectedNativeWalk = null;
        deselect();
        setEditMode(false);
      }
      return true;
    } catch (err) {
      window.__ANPHIM_DISTRICTS__?.saveAccessRoads?.();
      window.__ANPHIM_DISTRICTS__?.saveDistrictRoads?.();
      if (!silentOnStatic) {
        showToast('💾 Đã lưu tạm vào trình duyệt (cần chạy bản dev local để ghi thẳng vào physical-topology.json).', '#d97706');
      }
      if (closeEditor) {
        selectedNativeWalk = null;
        deselect();
        setEditMode(false);
      }
      return false;
    }
  }

  document.querySelector('#btn-save-roads-file')?.addEventListener('click', () => {
    saveRoadsToDisk({ closeEditor: true });
  });

  document.querySelector('#btn-restore-roads-default')?.addEventListener('click', async () => {
    if (!confirm('Khôi phục toàn bộ đường nhựa nối quận & đường nội khu các quận về bản mặc định gốc ban đầu?')) return;
    try {
      const res = await fetch('/api/reset-roads-default', { method: 'POST' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      window.__ANPHIM_DISTRICTS__?.clearRoadStorage?.();
      showToast('↺ Đã khôi phục toàn bộ đường về bản mặc định gốc — đang tải lại bản đồ...', '#0284c7');
      setTimeout(() => location.reload(), 450);
    } catch {
      window.__ANPHIM_DISTRICTS__?.resetAccessRoads?.();
      window.__ANPHIM_DISTRICTS__?.resetDistrictRoad?.();
      rebuildNativeSurfaceHandles();
      syncNativeSurfaceUI();
      showToast('↺ Đã khôi phục các đường đã chỉnh về bản gốc!', '#0284c7');
    }
  });

  document.querySelector('#dock-btn-save')?.addEventListener('click', () => {
    saveStudioState(true);
    saveRoadsToDisk({ closeEditor: false, silentOnStatic: true });
  });
  document.querySelector('#dock-btn-close-clean')?.addEventListener('click', () => setEditMode(false));
  document.querySelector('#btn-smart-align-road')?.addEventListener('click', smartAlignSelectedBuildingToRoad);
  document.querySelector('#btn-bulldoze-all-foliage')?.addEventListener('click', () => {
    if (confirm('Ủi sạch toàn bộ cây cối & đồ trang trí mới đặt?')) clearAllCustomAssets();
  });
  document.querySelector('#btn-bulldoze-all-roads')?.addEventListener('click', () => {
    if (confirm('Ủi sạch toàn bộ đường tự vẽ?')) clearCustomRoads();
  });
  document.querySelector('#btn-restore-demolished')?.addEventListener('click', () => {
    restoreAllDemolishedNativeItems();
  });
  document.querySelector('#btn-reset-all-campus')?.addEventListener('click', () => {
    if (!confirm('Khôi phục TOÀN BỘ Campus về trạng thái mặc định ban đầu?')) return;
    localStorage.removeItem(STORAGE_KEY);
    restoreAllDemolishedNativeItems();
    clearAllCustomAssets();
    clearCustomRoads();
    resetTerrainHeights();
    resetGroundPaint();
    saveStudioState(true);
    showToast('🔄 Đã Reset Toàn Bộ Campus & đồng bộ xuống ổ cứng!', '#0284c7');
  });

  // Number hotkeys [V, 1-6], [B], and [I] for SimCity-like instant tool switching (Vietnamese IME safe via e.code!)
  window.addEventListener('keydown', e => {
    if (!editModeActive || e.ctrlKey || e.metaKey || e.altKey || ['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement?.tagName)) return;
    if (e.code === 'KeyV' || e.key === 'v' || e.key === 'V') switchTab('select');
    else if (e.code === 'Digit1' || e.key === '1') switchTab('buildings');
    else if (e.code === 'Digit2' || e.key === '2') switchTab('props');
    else if (e.code === 'Digit3' || e.key === '3') switchTab('foliage');
    else if (e.code === 'Digit4' || e.key === '4') switchTab('roads');
    else if (e.code === 'Digit5' || e.key === '5') switchTab('terrain');
    else if (e.code === 'Digit6' || e.code === 'KeyB' || e.key === '6' || e.key === 'b' || e.key === 'B') switchTab('bulldoze');
    else if (e.code === 'KeyI' || e.key === 'i' || e.key === 'I') setEyedropperMode(!eyedropperActive);
  });

  // Global Footer Actions: Undo, Redo, Save, Export, Import
  document.querySelector('#btn-global-undo')?.addEventListener('click', executeUndo);
  document.querySelector('#btn-global-redo')?.addEventListener('click', executeRedo);
  document.querySelector('#btn-global-save')?.addEventListener('click', () => saveStudioState(true));

  document.querySelector('#btn-export-full')?.addEventListener('click', () => {
    const state = serializeStudioState();
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `anphim-campus-backup-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  });

  document.querySelector('#file-import-full')?.addEventListener('change', e => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async ev => {
      try {
        const parsed = JSON.parse(ev.target.result);
        await restoreStudioState(parsed);
        saveStudioState(true);
      } catch (err) {
        alert('File JSON không hợp lệ!');
      }
    };
    reader.readAsText(file);
  });

  function syncUI() {
    if (selectedObject) onTransformChange();
    updateHierarchyUI();
  }

  window.editorSwitchTab = switchTab;

  // Toggle collapse drawer
  document.querySelector('#btn-toggle-drawer-collapse')?.addEventListener('click', (e) => {
    const contentEl = document.querySelector('#bottom-drawer-content');
    const btn = e.target;
    if (contentEl) {
      const isCollapsed = contentEl.style.display === 'none';
      contentEl.style.display = isCollapsed ? 'block' : 'none';
      btn.textContent = isCollapsed ? 'Thu gọn ▼' : 'Mở rộng ▲';
    }
  });

  // Expose new helper methods on agentAPI for automated testing & agent usage
  
  function clearGridRoadsInRegion(minX, minZ, maxX, maxZ) {
    const toRemove = [];
    gridRoadsMap.forEach((entry, key) => {
      const wx = entry.gx * entry.step;
      const wz = entry.gz * entry.step;
      if (wx >= minX && wx <= maxX && wz >= minZ && wz <= maxZ) {
        toRemove.push([entry.gx, entry.gz]);
      }
    });
    for (const [gx, gz] of toRemove) {
      removeGridRoadTile(gx, gz, false);
    }
    saveStudioState();
    return toRemove.length;
  }
  agentAPI.clearGridRoadsInRegion = clearGridRoadsInRegion;
agentAPI.placeGridRoadTile = (gx, gz, type, stepSize) => placeGridRoadTile(gx, gz, type, stepSize, true);
  agentAPI.removeGridRoadTile = (gx, gz) => removeGridRoadTile(gx, gz, true);
  agentAPI.placeAssetLine = (type, p0, p1, spacing) => placeAssetLine(type, p0, p1, spacing);
  agentAPI.restoreAllDemolishedNativeItems = restoreAllDemolishedNativeItems;
  agentAPI.promoteNativeTargetToEditable = promoteNativeTargetToEditable;
  agentAPI.setEyedropperMode = setEyedropperMode;
  agentAPI.executeEyedropper = executeEyedropper;

  const editorInstance = {
    isEditMode: () => editModeActive,
    toggleEditMode: () => setEditMode(!editModeActive),
    setEditMode,
    selectBuilding,
    selectCustomObject,
    deselect,
    evaluateCollision,
    evaluateAllCollisions,
    transformControls,
    saveStudioState,
    loadStudioState: restoreStudioState,
    placeGridRoadTile,
    removeGridRoadTile,
    placeAssetLine,
    restoreAllDemolishedNativeItems,
    promoteNativeTargetToEditable,
    setEyedropperMode,
    executeEyedropper,
    getSelectedNativeWalk: () => selectedNativeWalk,
    getSelectedNativeCourt: () => selectedNativeCourt,
    selectNativeHandle: selectNativeWalkPoint,
    nudgeSelectedObject,
    agentAPI
  };
  agentAPI.getSelectedNativeWalk = () => selectedNativeWalk;
  agentAPI.getSelectedNativeCourt = () => selectedNativeCourt;
  agentAPI.selectNativeHandle = selectNativeWalkPoint;
  agentAPI.nudgeSelectedObject = nudgeSelectedObject;

  // --- KẾT NỐI TƯƠNG TÁC FLOATING TOP BAR & LIVE COORDINATE HUD ---
  // 1. Live Coordinate Tracker khi rê chuột trên mặt đất
  const mouseRay = new T.Raycaster();
  const screenMouse = new T.Vector2();
  const coordTextEl = document.querySelector('#live-coord-text');
  const coordBadgeEl = document.querySelector('#live-coord-badge');

  let lastCoordMoveAt = 0;
  window.addEventListener('pointermove', (evt) => {
    // Never stall Pan/Orbit drags or hidden HUD with terrain raycasts; use O(1) analytical heightfield throttled to 65ms!
    if (!coordTextEl || !coordBadgeEl || evt.buttons || (!editModeActive && coordBadgeEl.offsetParent === null)) return;
    const now = performance.now();
    if (now - lastCoordMoveAt < 65) return;
    lastCoordMoveAt = now;
    const rect = renderer.domElement.getBoundingClientRect();
    screenMouse.x = ((evt.clientX - rect.left) / rect.width) * 2 - 1;
    screenMouse.y = -((evt.clientY - rect.top) / rect.height) * 2 + 1;
    mouseRay.setFromCamera(screenMouse, camera);
    const pt = intersectGround(mouseRay);
    if (pt) {
      const curX = pt.x.toFixed(1);
      const curZ = pt.z.toFixed(1);
      coordTextEl.textContent = `X: ${curX} | Z: ${curZ}`;
      coordBadgeEl.dataset.curCoord = `[${curX}, ${curZ}]`;
    }
  }, { passive: true });

  // Click vào badge là copy ngay tọa độ vào clipboard
  coordBadgeEl?.addEventListener('click', () => {
    const coordStr = coordBadgeEl.dataset.curCoord || coordTextEl.textContent;
    navigator.clipboard.writeText(coordStr).then(() => {
      showToast(`📋 Đã copy tọa độ: ${coordStr}`, '#0284c7');
    });
  });

  // 2. Nút toggle Lưới Tọa Độ [G] trên Top Bar
  document.querySelector('#btn-toggle-grid-hud')?.addEventListener('click', () => {
    setGridState({ visible: !gridVisible });
    showToast(gridVisible ? '📐 Đã bật Lưới & Số Tọa Độ 5m' : '📐 Đã tắt Lưới Tọa Độ', '#0284c7');
  });

  // 3. Nút toggle Công Cụ Sửa [E] trên Top Bar
  document.querySelector('#btn-toggle-editor-hud')?.addEventListener('click', () => {
    setEditMode(!editModeActive);
    const isNow = editModeActive;
    const hudBtn = document.querySelector('#btn-toggle-editor-hud');
    if (hudBtn) {
      hudBtn.style.background = isNow ? '#059669' : '#1e293b';
      hudBtn.style.color = isNow ? '#ffffff' : '#94a3b8';
      hudBtn.style.borderColor = isNow ? '#34d399' : '#475569';
    }
    showToast(isNow ? '🛠️ Đã mở Khay Công Cụ Sửa SimCity' : '🛠️ Đã đóng Khay Công Cụ Sửa', '#059669');
  });

  // Phím tắt E để bật tắt Editor (dùng e.code để không bao giờ bị Unikey/EVKey chặn!)
  window.addEventListener('keydown', (e) => {
    if (!e.ctrlKey && !e.metaKey && !e.altKey && (e.code === 'KeyE' || e.key === 'e' || e.key === 'E')) {
      if (['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement?.tagName)) return;
      if (window.__playerController?.isPlaying?.()) return;
      document.querySelector('#btn-toggle-editor-hud')?.click();
    }
  });

  // 4. Nút toggle Bảng Thông Số Phải
  document.querySelector('#btn-toggle-aside-hud')?.addEventListener('click', () => {
    const aside = document.querySelector('#main-aside-panel');
    if (aside) {
      const isHidden = aside.style.display === 'none' || aside.getAttribute('style')?.includes('none');
      aside.style.setProperty('display', isHidden ? 'block' : 'none', 'important');
    }
  });

  // 5. Kết nối các nút Quick View góc camera
  document.querySelectorAll('[data-quick-view]').forEach(btn => {
    btn.addEventListener('click', () => viewFn?.(btn.dataset.quickView));
  });

  // 6. Lazy-load 146 Studio Models vào Dropdown Props & Foliage khi mở Editor (không chặn boot!)
  let studioCatalogLoaded = false;
  function ensureStudioCatalogPopulated() {
    if (studioCatalogLoaded) return;
    studioCatalogLoaded = true;
    loadStudioCatalog().then(catalog => {
      if (!Array.isArray(catalog) || catalog.length === 0) return;
      const propSelect = document.querySelector('#sel-prop-type');
      const foliageSelect = document.querySelector('#sel-foliage-type');

      if (propSelect) {
        const groups = [
          { key: 'shop_building', label: '🏬 Kiến Trúc & Tiệm (Studio 146 Models)' },
          { key: 'vehicle', label: '🚗 Phương Tiện & Xe Cộ (Studio 146 Models)' },
          { key: 'street_prop', label: '🪑 Tiện Ích Vỉa Hè (Studio 146 Models)' },
          { key: 'traffic_safety', label: '🚧 An Toàn Thi Công (Studio 146 Models)' },
          { key: 'lighting', label: '💡 Đèn & Kỹ Thuật (Studio 146 Models)' },
          { key: 'road', label: '🛣️ Đường & Vỉa Hè Modular (Studio 146 Models)' },
          { key: 'terrain', label: '⛰️ Tinh Chỉnh Terrain (Block, Dốc, Vách Đá)' }
        ];
        for (const g of groups) {
          const items = catalog.filter(it => it.catKey === g.key);
          if (!items.length) continue;
          const og = document.createElement('optgroup');
          og.label = g.label;
          for (const it of items) {
            const opt = document.createElement('option');
            opt.value = it.id;
            opt.textContent = `${it.id} · ${it.title} (${it.dims})`;
            og.appendChild(opt);
          }
          propSelect.appendChild(og);
        }
      }

      if (foliageSelect) {
        const landItems = catalog.filter(it => it.catKey === 'landscape');
        if (landItems.length) {
          const og = document.createElement('optgroup');
          og.label = '🌳 Cảnh Quan & Cây Xanh (Studio 146 Models)';
          for (const it of landItems) {
            const opt = document.createElement('option');
            opt.value = it.id;
            opt.textContent = `${it.id} · ${it.title} (${it.dims})`;
            og.appendChild(opt);
          }
          foliageSelect.appendChild(og);
        }
      }
    }).catch(() => {});
  }

  window.campusEditor = editorInstance;
  window.connectedCampusEditor = editorInstance;
  window.campusAgentAPI = agentAPI;

  return editorInstance;
}

// Auto enable grid if param set
if (new URLSearchParams(location.search).get('grid') === '1') {
  setTimeout(() => setGridState({ visible: true }), 800);
}
