/**
 * player-controller.js
 * Hollywood Overlook Character-Select Lobby + Sunwind-Style 3rd-Person Exploration Mode.
 * - Real-world human scale (1.66m standing / ~1.68m seated on bike — ~55% of HQ's 3.0m front door).
 * - Fully articulated character with straw sun hat, rolled-sleeve linen shirt, navy trousers,
 *   leather boots, flowing crimson-gold cape, and a real-scale teal touring bicycle.
 * - True cycling pose (hands gripping steering handlebars, legs pedaling the rotating crank!)
 *   and natural walking/running gait when on foot.
 * - Rock-solid capture-phase WASD / Arrow / Vietnamese IME controls + Space Cruise + Shift Sprint.
 */
import * as T from 'three';
import {GLTFLoader} from './vendor/GLTFLoader.js';
import {MeshBVH, acceleratedRaycast} from './vendor/three-mesh-bvh.module.js';
import {districtPlan, slotFrame} from './district-layout.js';
import {accessRoadAlignment} from './access-roads.js';

const PALETTE = [0x9e1c24, 0x10b981, 0xd97706, 0x7c3aed, 0x0891b2, 0xdb2777];

// Perspective chase camera presets tuned for a real-scale 1.66m human character
const CHASE_PRESETS = [
  {label: 'Gần', dist: 4.1, height: 1.92, lookY: 1.24},
  {label: 'Rộng', dist: 8.2, height: 3.65, lookY: 1.32},
  {label: 'Bản đồ', ortho: true}
];

export function createPlayerGroundHeight({terrain, clientDistricts, backdropLand}) {
  const {x0, z0, nx, nz, stepX, stepZ} = terrain.grid;
  const x1 = x0 + nx * stepX, z1 = z0 + nz * stepZ;
  const ray = new T.Raycaster(new T.Vector3(), new T.Vector3(0, -1, 0));
  ray.firstHitOnly = true;
  const hits = [];
  // Koi Lake arched wooden footbridge behind AN PHIM HQ (matches cozy-nature.js: POND=(0,-38.5), rotY=0.22, len=15.6, base=0.72, arch=1.24)
  const KOI_CX = 0, KOI_CZ = -38.5, KOI_COS = Math.cos(0.22), KOI_SIN = Math.sin(0.22);
  let koiPondY = null;
  const koiBridgeHeight = (x, z) => {
    const dx = x - KOI_CX, dz = z - KOI_CZ;
    if (dx * dx + dz * dz > 92) return null;
    const lx = dx * KOI_COS - dz * KOI_SIN;
    const lz = dx * KOI_SIN + dz * KOI_COS;
    if (Math.abs(lx) > 1.35 || Math.abs(lz) > 8.6) return null;
    if (koiPondY == null) koiPondY = terrain.height(KOI_CX + 13.8 * 1.18, KOI_CZ) - 0.72;
    const u = T.MathUtils.clamp(lz / 15.6, -0.5, 0.5);
    return koiPondY + 0.72 + Math.cos(u * Math.PI) * 1.24 + 0.08;
  };
  // 2-slot micro-cache (player foot + chase camera) eliminates 120 raycasts/sec while standing still!
  const cache = [{x: NaN, z: NaN, y: 0}, {x: NaN, z: NaN, y: 0}];
  let cacheSlot = 0;
  return (x, z) => {
    for (let i = 0; i < 2; i++) {
      if (Math.abs(x - cache[i].x) < 0.04 && Math.abs(z - cache[i].z) < 0.04) return cache[i].y;
    }
    let landY;
    if (backdropLand && (x < x0 || x > x1 || z < z0 || z > z1)) {
      backdropLand.geometry.boundsTree ??= new MeshBVH(backdropLand.geometry, {indirect: true});
      ray.ray.origin.set(x, 1000, z);
      hits.length = 0;
      acceleratedRaycast.call(backdropLand, ray, hits);
      landY = hits[0]?.point.y;
    }
    landY ??= (terrain.surfaceHeight || terrain.height)(x, z);
    const streetY = clientDistricts?.streetSurfaceHeight?.(x, z);
    let out = streetY == null ? landY : Math.max(streetY, landY ?? -Infinity);
    // Support ALL road bridges over rivers/canals (world-landscape.js deck) + Koi Pond arched footbridge!
    const roadBridgeY = terrain.world?.deck?.(x, z);
    if (roadBridgeY != null) out = Math.max(out ?? -Infinity, roadBridgeY + 0.08);
    const koiY = koiBridgeHeight(x, z);
    if (koiY != null) out = Math.max(out ?? -Infinity, koiY);
    cache[cacheSlot].x = x; cache[cacheSlot].z = z; cache[cacheSlot].y = out;
    cacheSlot ^= 1;
    return out;
  };
}

export function createPlayerController({
  scene,
  terrain,
  roads,
  L,
  backdropLand,
  camera,
  controls,
  director,
  dataConnector,
  buildingObjects,
  clientDistricts,
  overlookExplorer,
  onEnterBuilding,
  onEnterDistrict,
  onFocusRoomObject,
  onExitBuilding,
  cutawayAnimator
}) {
  let playing = false;
  let lobbyOpen = false;
  let selectedId = 'director';
  let playerRoot = null;
  let playerModel = null; // original hiker_round3.glb at real 1.68m scale!
  let glbBones = null;
  let mixer = null;
  let idleAction = null;
  let walkAction = null;
  let activeAction = null;
  let avatar = null; // fallback procedural rig if GLB fails
  let capeObj = null;
  let bikeObj = null;
  let yaw = 0;
  let nearestTarget = null;
  let nearestRoomFocus = null;
  let movingNow = false;
  let activeRoomPose = null;
  let outsideReturnPos = null;
  let outsideReturnYaw = 0;

  // Chase camera far-clip (740m > fog.far 490m): frustum-culls 60%+ invisible fogged world on high hills!
  const chaseCam = new T.PerspectiveCamera(54, innerWidth / innerHeight, 0.08, 740);
  let camPreset = 0;
  let chaseYaw = 0, chasePitch = 0.20, chaseDistBoost = 0;
  let chaseDragging = false, chaseLastX = 0, chaseLastY = 0;
  const chasePos = new T.Vector3(), chaseLook = new T.Vector3();
  let cycling = true, cruise = false;
  let wheelSpin = 0, pedalPhase = 0, walkPhase = 0, capeTime = 0, curSpeed = 0, bikeLean = 0, steerAngle = 0;

  // ---- Sunwind-Style Grand World Tour Auto-Cruise (Campus Ring + Bridges + All 7 Client Districts!) ----
  let autoRoutes = null;
  let allTourDistrictIds = [];
  let districtVisitCount = new Map();
  let cruiseRoute = null;
  let cruiseIdx = 0;
  let cruiseDir = 1; // +1 forward along spline, -1 reverse
  let ringTourDir = 1; // remembers consistent 360° loop direction around Campus Ring
  let cruiseJunctionCooldown = 0;
  let cruiseZoneLabel = '';

  function prettyDistrictLabel(slot) {
    const match = clientDistricts?.districts?.find(d => d.slot?.id === slot.id || d.id === slot.id);
    if (match?.client?.name) return match.client.name;
    const raw = String(slot.clientId || slot.label || slot.id || '').trim();
    const map = {
      vistax: 'VistaX',
      '9kolor': '9KOLOR',
      k87k: 'K87K',
      'film-studio': 'Phim trường',
      clevergroup: 'CleverGroup',
      f35story: 'F35STORY',
      inverse: 'Inverse'
    };
    return map[raw.toLowerCase()] || raw.toUpperCase() || 'Quận';
  }

  function makePolylineRoute({id, kind, label, districtId = null, closed = false, joins = false, laneOffset = 1.6, rawPts}) {
    if (!rawPts || rawPts.length < 2) return null;
    // Resample polyline to uniform ~1.0m spacing for exact Stanley cross-track control
    const cum = [0];
    for (let i = 1; i < rawPts.length; i++) {
      cum.push(cum[i - 1] + Math.hypot(rawPts[i][0] - rawPts[i - 1][0], rawPts[i][1] - rawPts[i - 1][1]));
    }
    const len = cum[cum.length - 1];
    if (len < 6) return null;
    const count = Math.max(12, Math.round(len / 1.0));
    const pts = [];
    for (let k = 0, i = 0; k < (closed ? count : count + 1); k++) {
      const d = (len * k) / count;
      while (i < rawPts.length - 2 && cum[i + 1] < d) i++;
      const seg = (cum[i + 1] - cum[i]) || 1;
      const t = Math.max(0, Math.min(1, (d - cum[i]) / seg));
      pts.push({
        x: rawPts[i][0] + (rawPts[i + 1][0] - rawPts[i][0]) * t,
        z: rawPts[i][1] + (rawPts[i + 1][1] - rawPts[i][1]) * t,
        tx: 0,
        tz: 1
      });
    }
    const n = pts.length;
    for (let i = 0; i < n; i++) {
      const prev = pts[closed ? (i - 1 + n) % n : Math.max(0, i - 1)];
      const next = pts[closed ? (i + 1) % n : Math.min(n - 1, i + 1)];
      const dx = next.x - prev.x, dz = next.z - prev.z;
      const m = Math.hypot(dx, dz) || 1;
      pts[i].tx = dx / m;
      pts[i].tz = dz / m;
    }
    // For loop-joining streets (e.g. CleverGroup tropical beach), find the exact stem merge index
    let joinIdx = -1;
    if (joins && n > 20) {
      const endP = pts[n - 1];
      let bestD = Infinity;
      const stemMax = Math.min(45, Math.floor(n * 0.35));
      for (let i = 2; i <= stemMax; i++) {
        const d = Math.hypot(pts[i].x - endP.x, pts[i].z - endP.z);
        if (d < bestD) { bestD = d; joinIdx = i; }
      }
      if (bestD > 6.0) joinIdx = -1;
    }
    return {
      id, kind, label, districtId, closed, joins, joinIdx,
      laneOffset, stepLen: len / count, pts, junctions: []
    };
  }

  function buildAutoRoutes() {
    if (autoRoutes) return autoRoutes;
    autoRoutes = [];
    allTourDistrictIds = [];
    const routesById = new Map();
    const pushRoute = rt => {
      if (!rt) return;
      autoRoutes.push(rt);
      routesById.set(rt.id, rt);
    };

    const sampleThreeCurve = (meta, curve) => {
      if (!curve?.getPointAt) return null;
      const len = curve.getLength ? curve.getLength() : 0;
      if (len < 10) return null;
      const count = Math.max(24, Math.round(len / 1.0));
      const rawPts = [];
      for (let i = 0; i <= count; i++) {
        const u = meta.closed && i === count ? 0 : (i / count);
        const p = curve.getPointAt(u);
        rawPts.push([p.x, p.z]);
      }
      if (meta.closed && rawPts.length > 2) rawPts.pop();
      return makePolylineRoute({...meta, rawPts});
    };

    // 1. Main Campus Boulevard Ring (half-width 4.2m -> right-hand lane dead-center at 2.15m)
    const ring = roads?.paths?.find(p => p.id === 'road:campus-ring' && p.curve && !p.hidden);
    if (ring) {
      pushRoute(sampleThreeCurve({
        id: 'campus-ring', kind: 'ring', label: 'Campus', closed: true, laneOffset: 2.15
      }, ring.curve));
    }

    const plan = L ? districtPlan(L) : null;
    const accessLabels = {
      'road:district-bridge-east': 'Cầu Đông',
      'road:district-island-north': 'Đường VistaX',
      'road:district-island-south': 'Đường 9KOLOR',
      'road:district-branch-northeast': 'Đường F35STORY',
      'road:district-studio-ascent': 'Đèo Phim trường',
      'road:district-branch-northwest': 'Đường K87K',
      'road:district-river-south': 'Cầu Nam',
      'road:district-branch-southwest': 'Đường CleverGroup'
    };

    // 2. Main District Access Avenues & Bridges
    const activeSlots = (plan?.slots || []).filter(s => !!s.clientId);
    for (const r of plan?.accessRoads || []) {
      const align = accessRoadAlignment(r);
      if (!align?.curve) continue;
      const laneOff = Math.max(1.45, (r.width || 6.0) * 0.26);
      let rt = sampleThreeCurve({
        id: r.id || 'access', kind: 'access', label: accessLabels[r.id] || 'Đại lộ', closed: false, laneOffset: laneOff
      }, align.curve);
      // Trim road:district-river-south cleanly at the Southwest CleverGroup fork [-73, 78] so tour skips empty S2/S3 lots
      if (rt && r.id === 'road:district-river-south') {
        let cutIdx = -1, bestD = Infinity;
        for (let i = 0; i < rt.pts.length; i++) {
          const d = Math.hypot(rt.pts[i].x - (-73), rt.pts[i].z - 78);
          if (d < bestD) { bestD = d; cutIdx = i; }
        }
        if (cutIdx > 10 && bestD < 6.0) {
          const trimmed = rt.pts.slice(0, cutIdx + 1).map(p => [p.x, p.z]);
          rt = makePolylineRoute({
            id: r.id, kind: 'access', label: accessLabels[r.id] || 'Cầu Nam', closed: false, laneOffset: laneOff, rawPts: trimmed
          });
        }
      }
      pushRoute(rt);
    }

    // 3. Internal Main Avenues of EVERY Active Client District (VistaX, 9KOLOR, K87K, Phim trường, CleverGroup, F35STORY, Inverse!)
    const districtRoadLane = Math.max(1.45, ((plan?.template?.roadWidth) || 6.0) * 0.26);
    for (const slot of activeSlots) {
      const f = slotFrame(slot, plan.template);
      if (!f?.road?.pts?.length) continue;
      const rawPts = [];
      // Direct campus-ring connector stem (e.g. Inverse district:E1 connects ringXZ [-52,-24] -> gateXZ [-70,-24])
      if (Array.isArray(slot.ringXZ) && slot.ringXZ.length >= 2) {
        const w0 = f.toWorld(...f.road.pts[0]);
        if (Math.hypot(slot.ringXZ[0] - w0[0], slot.ringXZ[1] - w0[1]) > 2.5) {
          rawPts.push([slot.ringXZ[0], slot.ringXZ[1]]);
        }
      }
      // Trim last ~3m on cul-de-sac streets so U-turns stay squarely inside the circular asphalt turnaround
      const maxI = f.road.joins ? f.road.pts.length : Math.max(2, f.road.pts.length - 3);
      for (let i = 0; i < maxI; i++) {
        rawPts.push(f.toWorld(f.road.pts[i][0], f.road.pts[i][1]));
      }
      const rt = makePolylineRoute({
        id: slot.id,
        kind: 'district',
        label: prettyDistrictLabel(slot),
        districtId: slot.id,
        closed: false,
        joins: !!f.road.joins,
        laneOffset: districtRoadLane,
        rawPts
      });
      if (rt) {
        pushRoute(rt);
        allTourDistrictIds.push(slot.id);
      }
    }

    // 4. Automatically Discover All Road Junctions (Endpoint of route B touching any point of route A within 6.5m)
    const addJunction = (rt, atIdx, target, targetIdx, targetDir) => {
      if (rt === target) return;
      const existing = rt.junctions.find(j => j.target === target && j.targetDir === targetDir && Math.abs(j.atIdx - atIdx) < 12);
      if (existing) return;
      rt.junctions.push({atIdx, target, targetIdx, targetDir, reachable: [], returnsToRing: false});
    };

    const nearestOn = (rt, x, z) => {
      let bestI = 0, bestD2 = Infinity;
      for (let i = 0; i < rt.pts.length; i++) {
        const dx = rt.pts[i].x - x, dz = rt.pts[i].z - z;
        const d2 = dx * dx + dz * dz;
        if (d2 < bestD2) { bestD2 = d2; bestI = i; }
      }
      return {idx: bestI, dist: Math.sqrt(bestD2)};
    };

    for (const a of autoRoutes) {
      if (a.closed) continue;
      const endpoints = [
        {endIdx: 0, enterDir: 1, exitDir: -1, p: a.pts[0]},
        {endIdx: a.pts.length - 1, enterDir: -1, exitDir: 1, p: a.pts[a.pts.length - 1]}
      ];
      for (const ep of endpoints) {
        for (const b of autoRoutes) {
          if (a === b) continue;
          const hit = nearestOn(b, ep.p.x, ep.p.z);
          if (hit.dist > 6.5) continue;
          // From B at hit.idx -> enter A in direction ep.enterDir
          addJunction(b, hit.idx, a, ep.endIdx, ep.enterDir);
          // From A at ep.endIdx -> enter B!
          if (b.closed) {
            addJunction(a, ep.endIdx, b, hit.idx, 1);
            addJunction(a, ep.endIdx, b, hit.idx, -1);
          } else {
            if (hit.idx < b.pts.length - 6) addJunction(a, ep.endIdx, b, hit.idx, 1);
            if (hit.idx > 5) addJunction(a, ep.endIdx, b, hit.idx, -1);
          }
        }
      }
    }

    // 5. Precompute Reachable Active Districts & Return-To-Ring Path for Every Directed Junction Link (Fast Graph BFS!)
    const computeLinkMeta = (startRoute, startIdx, startDir) => {
      const districts = new Set();
      let returnsToRing = false;
      const visited = new Set();
      const queue = [{rt: startRoute, idx: startIdx, dir: startDir}];
      while (queue.length) {
        const {rt, idx, dir} = queue.shift();
        const key = `${rt.id}:${dir}:${Math.floor(idx / 12)}`;
        if (visited.has(key)) continue;
        visited.add(key);
        if (rt.kind === 'ring') { returnsToRing = true; continue; }
        if (rt.districtId && dir > 0) districts.add(rt.districtId);
        // Walk along rt in direction `dir` and inspect junctions encountered strictly ahead of `idx`
        for (const j of rt.junctions) {
          const ahead = dir > 0 ? (j.atIdx >= idx + 2) : (j.atIdx <= idx - 2);
          if (!ahead) continue;
          if (j.target.kind === 'ring') {
            returnsToRing = true;
          } else {
            queue.push({rt: j.target, idx: j.targetIdx, dir: j.targetDir});
          }
        }
      }
      return {reachable: [...districts], returnsToRing};
    };

    for (const rt of autoRoutes) {
      for (const j of rt.junctions) {
        if (j.target.kind === 'ring') {
          j.reachable = [];
          j.returnsToRing = true;
        } else {
          const meta = computeLinkMeta(j.target, j.targetIdx, j.targetDir);
          j.reachable = meta.reachable;
          j.returnsToRing = meta.returnsToRing;
        }
      }
    }

    // Prune unused dead-end access roads (like empty slot S1 film-hill) from auto-cruise junctions
    for (const rt of autoRoutes) {
      rt.junctions = rt.junctions.filter(j => j.reachable.length > 0 || j.returnsToRing);
    }

    return autoRoutes;
  }

  function getMinDistrictVisits() {
    if (!allTourDistrictIds.length) return 0;
    let minV = Infinity;
    for (const id of allTourDistrictIds) {
      const v = districtVisitCount.get(id) || 0;
      if (v < minV) minV = v;
    }
    return Number.isFinite(minV) ? minV : 0;
  }

  function linkHasDueDistrict(j, minVisits) {
    return j.reachable.some(id => (districtVisitCount.get(id) || 0) <= minVisits);
  }

  function updateCruiseZoneLabel() {
    if (!cruiseRoute) { cruiseZoneLabel = ''; return; }
    let nextLabel = cruiseRoute.label || 'Campus';
    if (cruiseRoute.kind === 'district' && cruiseDir < 0) nextLabel = `Rời ${cruiseRoute.label}`;
    if (nextLabel !== cruiseZoneLabel) {
      cruiseZoneLabel = nextLabel;
      syncHudButtons();
    }
  }

  function switchCruiseRoute(target, targetIdx, targetDir) {
    if (cruiseRoute?.kind === 'ring') ringTourDir = cruiseDir;
    cruiseRoute = target;
    cruiseDir = target.closed ? ringTourDir : targetDir;
    const n = target.pts.length;
    // Step ~3m forward along the new route so Stanley steers smoothly into the new road's right-hand lane
    const raw = targetIdx + 3 * cruiseDir;
    cruiseIdx = target.closed ? ((raw % n) + n) % n : Math.max(0, Math.min(n - 1, raw));
    cruiseJunctionCooldown = 2.6;
    updateCruiseZoneLabel();
  }

  function lockNearestAutoRoute(px, pz, curYaw) {
    const routes = buildAutoRoutes();
    if (!routes.length) { cruiseRoute = null; return; }
    // Prefer active tour routes (ring + routes connected to active districts)
    const validRoutes = routes.filter(r => r.kind === 'ring' || r.kind === 'district' || r.junctions.length > 0);
    const pool = validRoutes.length ? validRoutes : routes;
    let bestRoute = null, bestIdx = 0, bestD2 = Infinity;
    for (const rt of pool) {
      for (let i = 0; i < rt.pts.length; i++) {
        const p = rt.pts[i];
        const d2 = (p.x - px) * (p.x - px) + (p.z - pz) * (p.z - pz);
        if (d2 < bestD2) { bestD2 = d2; bestRoute = rt; bestIdx = i; }
      }
    }
    cruiseRoute = bestRoute;
    cruiseIdx = bestIdx;
    cruiseJunctionCooldown = 0.8;
    if (bestRoute) {
      const pt = bestRoute.pts[bestIdx];
      const dot = Math.sin(curYaw) * pt.tx + Math.cos(curYaw) * pt.tz;
      if (bestRoute.kind === 'ring' && pz > 10 && Math.abs(dot) < 0.35) {
        // From HQ forecourt south gate, head East (+X) straight toward East River Bridge (VistaX / 9KOLOR) first!
        cruiseDir = pt.tx >= 0 ? 1 : -1;
      } else {
        cruiseDir = dot >= 0 ? 1 : -1;
      }
      if (bestRoute.kind === 'ring') ringTourDir = cruiseDir;
      updateCruiseZoneLabel();
    }
  }

  function pickBestJunction(candidates, curYaw, allowReturn) {
    if (!candidates.length) return null;
    const minV = getMinDistrictVisits();
    const due = candidates.filter(j => linkHasDueDistrict(j, minV));
    const pool = due.length ? due : (allowReturn ? candidates.filter(j => j.returnsToRing) : []);
    if (!pool.length) return null;
    // Choose the gentlest steering transition when multiple due districts branch from the same fork
    let best = pool[0], bestScore = -Infinity;
    for (const j of pool) {
      const p = j.target.pts[j.targetIdx];
      const tx = p.tx * j.targetDir, tz = p.tz * j.targetDir;
      const align = Math.sin(curYaw) * tx + Math.cos(curYaw) * tz;
      const distBonus = j.target.kind === 'district' ? 0.35 : 0;
      const score = align + distBonus;
      if (score > bestScore) { bestScore = score; best = j; }
    }
    return best;
  }

  function stepAutoRouteTarget(px, pz, dt = 0.016) {
    if (!cruiseRoute || !cruiseRoute.pts.length) return null;
    if (cruiseJunctionCooldown > 0) cruiseJunctionCooldown = Math.max(0, cruiseJunctionCooldown - dt);

    const pts = cruiseRoute.pts;
    const n = pts.length;
    // Update nearest index locally along the active road spline (or globally if far off-road)
    let bestIdx = cruiseIdx, bestD2 = Infinity;
    const curP = pts[cruiseIdx];
    const farOffRoad = ((curP.x - px) ** 2 + (curP.z - pz) ** 2) > 25 * 25;
    if (farOffRoad) {
      for (let i = 0; i < n; i++) {
        const d2 = (pts[i].x - px) ** 2 + (pts[i].z - pz) ** 2;
        if (d2 < bestD2) { bestD2 = d2; bestIdx = i; }
      }
    } else {
      for (let off = -10; off <= 18; off++) {
        const raw = cruiseIdx + off * cruiseDir;
        const i = cruiseRoute.closed ? ((raw % n) + n) % n : Math.max(0, Math.min(n - 1, raw));
        const d2 = (pts[i].x - px) ** 2 + (pts[i].z - pz) ** 2;
        if (d2 < bestD2) { bestD2 = d2; bestIdx = i; }
      }
    }
    cruiseIdx = bestIdx;

    // 1. Mid-Route Junction Turning (turn off Campus Ring onto district bridges/avenues, or take mid-route forks like K87K!)
    if (cruiseJunctionCooldown <= 0 && cruiseRoute.junctions?.length) {
      const nearMid = cruiseRoute.junctions.filter(j => {
        const idxDiff = cruiseRoute.closed
          ? Math.min(Math.abs(j.atIdx - cruiseIdx), n - Math.abs(j.atIdx - cruiseIdx))
          : Math.abs(j.atIdx - cruiseIdx);
        return idxDiff <= 4;
      });
      if (nearMid.length) {
        const chosen = pickBestJunction(nearMid, yaw, false);
        if (chosen) {
          switchCruiseRoute(chosen.target, chosen.targetIdx, chosen.targetDir, yaw);
        }
      }
    }

    // 2. Endpoint Handling (enter district street, switch at island fork, loop CleverGroup beach, U-turn at cul-de-sac, or rejoin Campus Ring!)
    const activeN = cruiseRoute.pts.length;
    const atForwardEnd = !cruiseRoute.closed && cruiseDir > 0 && cruiseIdx >= activeN - 5;
    const atReverseEnd = !cruiseRoute.closed && cruiseDir < 0 && cruiseIdx <= 4;
    if (atForwardEnd || atReverseEnd) {
      // Case A: Loop-joining district (e.g. CleverGroup Tropical Beach) -> complete full beach loop & exit straight down the stem!
      if (atForwardEnd && cruiseRoute.joins && cruiseRoute.joinIdx >= 0) {
        if (cruiseRoute.districtId) {
          districtVisitCount.set(cruiseRoute.districtId, (districtVisitCount.get(cruiseRoute.districtId) || 0) + 1);
        }
        cruiseIdx = cruiseRoute.joinIdx;
        cruiseDir = -1;
        cruiseJunctionCooldown = 2.0;
        updateCruiseZoneLabel();
      } else {
        // Case B: Check outgoing junctions at this endpoint (e.g. bridge -> VistaX/9KOLOR, road -> district gate, or returning -> Campus Ring!)
        const endJunctions = (cruiseRoute.junctions || []).filter(j =>
          atForwardEnd ? (j.atIdx >= activeN - 8) : (j.atIdx <= 7)
        );
        const chosen = pickBestJunction(endJunctions, yaw, true);
        if (chosen) {
          switchCruiseRoute(chosen.target, chosen.targetIdx, chosen.targetDir, yaw);
        } else {
          // Case C: Far cul-de-sac of a district street -> mark visited & gracefully U-turn on the paved turnaround circle!
          if (atForwardEnd && cruiseRoute.districtId) {
            districtVisitCount.set(cruiseRoute.districtId, (districtVisitCount.get(cruiseRoute.districtId) || 0) + 1);
          }
          cruiseDir = -cruiseDir;
          cruiseJunctionCooldown = 1.6;
          updateCruiseZoneLabel();
        }
      }
    }

    // 3. Precision Stanley + Short Look-Ahead Right-Hand Lane Controller (ZERO corner-cutting!)
    const activePts = cruiseRoute.pts;
    const an = activePts.length;
    const lane = cruiseRoute.laneOffset || 1.65;
    const cp = activePts[cruiseIdx];
    const cdx = cp.tx * cruiseDir, cdz = cp.tz * cruiseDir;
    // Right-hand unit normal in Three.js XZ (+X right, -Z north -> right normal = (-dz, dx))
    const rx = -cdz, rz = cdx;
    const laneX = cp.x + rx * lane;
    const laneZ = cp.z + rz * lane;
    // Signed lateral cross-track error: >0 too far right toward curb, <0 too far left toward center dashed line
    const cte = (px - laneX) * rx + (pz - laneZ) * rz;

    // Anticipate curve tangent ~2.2m ahead so corners turn smoothly right on the right-lane arc
    const aheadSteps = Math.max(2, Math.round(2.2 / (cruiseRoute.stepLen || 1.0)));
    const rawAhead = cruiseIdx + aheadSteps * cruiseDir;
    const aIdx = cruiseRoute.closed ? ((rawAhead % an) + an) % an : Math.max(0, Math.min(an - 1, rawAhead));
    const ap = activePts[aIdx];
    const roadHeading = Math.atan2(ap.tx * cruiseDir, ap.tz * cruiseDir);

    // Merge look-ahead point (~4.6m ahead in right lane) when merging across an intersection or from off-road
    const mergeSteps = Math.max(3, Math.round(4.6 / (cruiseRoute.stepLen || 1.0)));
    const rawMerge = cruiseIdx + mergeSteps * cruiseDir;
    const mIdx = cruiseRoute.closed ? ((rawMerge % an) + an) % an : Math.max(0, Math.min(an - 1, rawMerge));
    const mp = activePts[mIdx];
    const mdx = mp.tx * cruiseDir, mdz = mp.tz * cruiseDir;
    return {
      x: mp.x - mdz * lane,
      z: mp.z + mdx * lane,
      roadHeading,
      cte
    };
  }

  // Logical input flags (immune to Unikey/IME or key-code quirks)
  const input = {fwd: false, back: false, left: false, right: false, sprint: false};
  const _fwd = new T.Vector3();
  const _right = new T.Vector3();
  const _move = new T.Vector3();
  const _pos = new T.Vector3();

  // ---- Character Roster ----
  function getRoster() {
    const dbAgents = (dataConnector?.getAgents?.() || []).map((a, i) => ({
      id: a.id || `agent_${i}`,
      name: a.name || `Nhân sự ${i + 1}`,
      role: a.role || 'AN PHIM Team',
      status: a.status || 'active',
      color: PALETTE[(i + 1) % PALETTE.length],
      source: dataConnector?.cache?.sample === false ? 'Database' : 'Source'
    }));
    const directorLead = {
      id: 'director',
      name: 'An Phan',
      role: 'Đạo diễn · Nhà thám hiểm',
      status: 'active',
      color: PALETTE[0],
      source: 'Source'
    };
    return [directorLead, ...dbAgents];
  }

  // ---- Styles & HUD Elements ----
  const style = document.createElement('style');
  style.textContent = `
    #ap-lobby {
      position: fixed; top: 74px; left: 74px; z-index: 60; width: 278px;
      background: rgba(14, 19, 27, 0.88); color: #eef3f8;
      border: 1px solid rgba(255,255,255,0.14); border-radius: 16px;
      padding: 14px;
      box-shadow: 0 16px 40px rgba(0,0,0,0.45);
      font-family: "Be Vietnam Pro", system-ui, sans-serif;
      display: none; flex-direction: column; gap: 10px;
    }
    #ap-lobby.open { display: flex; }
    .ap-lb-hdr { display: flex; align-items: center; justify-content: space-between; }
    .ap-lb-title { font-size: 13px; font-weight: 800; letter-spacing: .04em; color: #ffb84d; text-transform: uppercase; }
    .ap-lb-sub { font-size: 11px; color: #94a3b8; margin-top: 2px; }
    .ap-lb-close { background: rgba(255,255,255,0.08); border: 0; color: #cbd5e1; width: 26px; height: 26px; border-radius: 8px; cursor: pointer; font-weight: 700; }
    .ap-lb-list { display: flex; flex-direction: column; gap: 6px; max-height: 280px; overflow-y: auto; padding-right: 2px; }
    .ap-lb-card {
      display: flex; align-items: center; gap: 10px; padding: 8px 10px;
      background: rgba(255,255,255,0.05); border: 1px solid rgba(255,255,255,0.08);
      border-radius: 11px; cursor: pointer; text-align: left; color: inherit; transition: all .15s;
    }
    .ap-lb-card:hover { background: rgba(255,255,255,0.1); }
    .ap-lb-card.sel { background: rgba(255,184,77,0.16); border-color: #ffb84d; }
    .ap-lb-dot { width: 12px; height: 12px; border-radius: 50%; flex-shrink: 0; box-shadow: 0 0 8px currentColor; }
    .ap-lb-name { font-size: 13px; font-weight: 700; line-height: 1.2; }
    .ap-lb-role { font-size: 11px; color: #94a3b8; margin-top: 2px; }
    .ap-lb-src { margin-left: auto; font-size: 10px; padding: 2px 6px; border-radius: 6px; background: rgba(45,212,191,0.14); color: #5eead4; font-weight: 600; }
    .ap-lb-start {
      width: 100%; padding: 11px 14px; border-radius: 11px; border: 0; cursor: pointer;
      background: linear-gradient(135deg, #ffb84d, #f97316); color: #111827;
      font-size: 13px; font-weight: 800; letter-spacing: .02em;
      box-shadow: 0 6px 18px rgba(249,115,22,0.35);
    }
    .ap-lb-start:hover { filter: brightness(1.07); }

    #ap-play-hud {
      position: fixed; bottom: 86px; left: 50%; transform: translateX(-50%);
      z-index: 65; display: none; flex-direction: column; align-items: center; gap: 8px;
      pointer-events: none; font-family: "Be Vietnam Pro", system-ui, sans-serif;
    }
    #ap-play-hud.active { display: flex; }
    #ap-action-pill {
      display: none; pointer-events: auto; cursor: pointer;
      background: rgba(20, 38, 43, 0.92); color: #ecfdf5;
      border: 1px solid #2dd4bf; border-radius: 999px; padding: 8px 18px;
      font-size: 13px; font-weight: 700; box-shadow: 0 8px 24px rgba(0,0,0,0.4);
      background: rgba(16, 22, 29, 0.94);
    }
    #ap-action-pill.show { display: inline-flex; align-items: center; gap: 8px; }
    #ap-action-pill kbd, .ap-ctrl-bar kbd {
      background: rgba(255,255,255,0.16); border: 1px solid rgba(255,255,255,0.28);
      border-radius: 5px; padding: 1px 6px; font: 700 11px/1.3 ui-monospace, monospace; color: #fff;
    }
    .ap-ctrl-bar {
      pointer-events: auto; display: flex; align-items: center; gap: 10px;
      background: rgba(14, 19, 27, 0.88); color: #e2e8f0;
      border: 1px solid rgba(255,255,255,0.14); border-radius: 999px;
      padding: 7px 14px; font-size: 12px;
      box-shadow: 0 10px 28px rgba(0,0,0,0.4); white-space: nowrap;
    }
    .ap-ctrl-btn {
      background: rgba(255,255,255,0.10); border: 1px solid rgba(255,255,255,0.20);
      color: #f1f5f9; border-radius: 999px; padding: 4px 10px; font-size: 11px;
      font-weight: 700; cursor: pointer; display: inline-flex; align-items: center; gap: 4px;
    }
    .ap-ctrl-btn:hover { background: rgba(255,255,255,0.18); }
    .ap-ctrl-btn.on { background: rgba(45,212,191,0.24); border-color: #2dd4bf; color: #99f6e4; }
    .ap-ctrl-speed {
      font-variant-numeric: tabular-nums; font-weight: 800; color: #fde68a;
      background: rgba(250,204,21,0.14); border: 1px solid rgba(250,204,21,0.32);
      border-radius: 999px; padding: 3px 9px; font-size: 11px;
    }
    .ap-ctrl-exit {
      background: rgba(239,68,68,0.2); border: 1px solid rgba(239,68,68,0.5);
      color: #fca5a5; border-radius: 999px; padding: 4px 10px; font-size: 11px;
      font-weight: 700; cursor: pointer;
    }
    .ap-ctrl-exit:hover { background: rgba(239,68,68,0.35); color: #fff; }
  `;
  document.head.appendChild(style);

  const lobbyEl = document.createElement('div');
  lobbyEl.id = 'ap-lobby';
  document.body.appendChild(lobbyEl);

  const playHud = document.createElement('div');
  playHud.id = 'ap-play-hud';
  playHud.innerHTML = `
    <button id="ap-action-pill" type="button"></button>
    <div class="ap-ctrl-bar">
      <span id="ap-ctrl-who" style="font-weight:700;color:#ffb84d"></span>
      <span class="ap-ctrl-speed" id="ap-ctrl-speed">0 km/h</span>
      <button class="ap-ctrl-btn" id="ap-bike-btn" type="button" title="Đổi đi bộ / đạp xe (phím B)">🚲 Đạp xe <kbd>B</kbd></button>
      <button class="ap-ctrl-btn" id="ap-cruise-btn" type="button" title="Bật/tắt tự chạy">▶ Tự chạy</button>
      <button class="ap-ctrl-btn" id="ap-cam-btn" type="button" title="Đổi góc máy (phím C)">🎥 Gần <kbd>C</kbd></button>
      <span><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> · <kbd>Space</kbd> Phanh</span>
      <span><kbd>E</kbd> Vào</span>
      <button class="ap-ctrl-exit" id="ap-exit-btn" type="button"><kbd>Q</kbd> Thoát</button>
    </div>
  `;
  document.body.appendChild(playHud);
  const actionPill = playHud.querySelector('#ap-action-pill');
  const whoEl = playHud.querySelector('#ap-ctrl-who');
  const speedEl = playHud.querySelector('#ap-ctrl-speed');
  const bikeBtn = playHud.querySelector('#ap-bike-btn');
  const cruiseBtn = playHud.querySelector('#ap-cruise-btn');
  const camBtn = playHud.querySelector('#ap-cam-btn');

  playHud.querySelector('#ap-exit-btn').addEventListener('click', e => { e.currentTarget.blur(); exitPlayMode(); });
  bikeBtn.addEventListener('click', e => { e.currentTarget.blur(); toggleBike(); });
  cruiseBtn.addEventListener('click', e => { e.currentTarget.blur(); toggleCruise(); });
  camBtn.addEventListener('click', e => { e.currentTarget.blur(); cycleCameraPreset(); });
  actionPill.addEventListener('click', e => {
    e.currentTarget.blur();
    if (cutawayAnimator?.isInspecting && cutawayAnimator.staged && !nearestRoomFocus) onExitBuilding?.();
    else triggerAction();
  });

  function renderLobby() {
    const roster = getRoster();
    if (!roster.some(r => r.id === selectedId)) selectedId = roster[0].id;
    const active = roster.find(r => r.id === selectedId) || roster[0];
    overlookExplorer?.setCharacterTint?.(active.color);
    lobbyEl.innerHTML = `
      <div class="ap-lb-hdr">
        <div>
          <div class="ap-lb-title">Chọn nhân vật</div>
          <div class="ap-lb-sub">Sảnh chờ · Góc nhìn Hollywood</div>
        </div>
        <button class="ap-lb-close" type="button" title="Đóng bảng chọn">✕</button>
      </div>
      <div class="ap-lb-list">
        ${roster.map(c => `
          <button class="ap-lb-card ${c.id === selectedId ? 'sel' : ''}" data-char="${c.id}" type="button">
            <span class="ap-lb-dot" style="background:#${c.color.toString(16).padStart(6, '0')};color:#${c.color.toString(16).padStart(6, '0')}"></span>
            <div>
              <div class="ap-lb-name">${c.name}</div>
              <div class="ap-lb-role">${c.role}</div>
            </div>
            <span class="ap-lb-src">${c.source}</span>
          </button>
        `).join('')}
      </div>
      <button class="ap-lb-start" type="button">▶ VÀO SẢNH HQ (BẮT ĐẦU)</button>
    `;
    lobbyEl.querySelector('.ap-lb-close').onclick = () => hideLobby();
    lobbyEl.querySelectorAll('[data-char]').forEach(btn => {
      btn.onclick = () => { selectedId = btn.dataset.char; renderLobby(); };
    });
    lobbyEl.querySelector('.ap-lb-start').onclick = e => {
      e.currentTarget.blur();
      const chosen = getRoster().find(r => r.id === selectedId) || getRoster()[0];
      enterPlayMode(chosen);
    };
  }

  function showLobby() {
    if (playing) return;
    lobbyOpen = true;
    renderLobby();
    lobbyEl.classList.add('open');
  }

  function hideLobby() {
    lobbyOpen = false;
    lobbyEl.classList.remove('open');
  }

  // ---- Ground Height & Shadow ----
  const groundY = createPlayerGroundHeight({terrain, clientDistricts, backdropLand});

  function setPlayerLayer(layer) {
    if (!playerRoot) return;
    playerRoot.traverse(o => o.layers.set(layer));
  }

  function createContactShadow() {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const ctx = c.getContext('2d');
    const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
    g.addColorStop(0, 'rgba(10, 14, 18, 0.44)');
    g.addColorStop(0.55, 'rgba(10, 14, 18, 0.18)');
    g.addColorStop(1, 'rgba(10, 14, 18, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
    const tex = new T.CanvasTexture(c);
    const mat = new T.MeshBasicMaterial({map: tex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1});
    const disc = new T.Mesh(new T.CircleGeometry(0.68, 20), mat);
    disc.rotation.x = -Math.PI / 2;
    disc.position.y = 0.03;
    return disc;
  }

  function useChaseCam() {
    return playing && !cutawayAnimator?.isInspecting && !CHASE_PRESETS[camPreset]?.ortho;
  }

  function syncHudButtons() {
    if (bikeBtn) {
      bikeBtn.classList.toggle('on', cycling);
      bikeBtn.innerHTML = cycling ? '🚶 Đi bộ <kbd>B</kbd>' : '🚲 Đạp xe <kbd>B</kbd>';
    }
    if (cruiseBtn) {
      cruiseBtn.classList.toggle('on', cruise);
      cruiseBtn.innerHTML = cruise
        ? (cruiseZoneLabel ? `⏸ Dừng · ${cruiseZoneLabel}` : '⏸ Dừng tự chạy')
        : '▶ Tự chạy';
    }
    if (camBtn) {
      const p = CHASE_PRESETS[camPreset];
      camBtn.innerHTML = `🎥 ${p.label} <kbd>C</kbd>`;
    }
  }

  function toggleBike(forceVal) {
    cycling = typeof forceVal === 'boolean' ? forceVal : !cycling;
    cruise = false; // ALWAYS cancel auto-cruise when switching between bike & walking!
    curSpeed = 0;
    if (bikeObj) bikeObj.visible = cycling && !activeRoomPose;
    if (playerRoot?.userData?.shadowDisc) {
      playerRoot.userData.shadowDisc.scale.set(cycling ? 0.95 : 0.72, cycling ? 1.45 : 0.72, 1);
    }
    syncGlbBikeMount();
    syncHudButtons();
    window.requestRender?.();
  }

  const _qDelta = new T.Quaternion();
  const _eDelta = new T.Euler();

  function syncGlbBikeMount() {
    if (!playerModel) return;
    const base = playerModel.userData.basePos;
    if (!base) return;
    if (cycling && !activeRoomPose) {
      // Seat 1.68m hiker_round3.glb hips squarely on the leather saddle (y=0.87, z=-0.22)
      playerModel.position.set(base.x, base.y + 0.06, base.z - 0.24);
      playerModel.rotation.set(0, 0, 0);
    } else {
      playerModel.position.copy(base);
      playerModel.rotation.set(0, 0, 0);
      resetGlbRestPose();
    }
  }

  function resetGlbRestPose() {
    if (!glbBones) return;
    for (const b of Object.values(glbBones)) {
      if (b?.userData?.restQuat) b.quaternion.copy(b.userData.restQuat);
    }
  }

  /** Poses hiker_round3.glb's real Blender skeleton bones onto the bicycle handlebars & rotating pedals! */
  function poseGlbOnBike() {
    if (!glbBones) return;
    // Always compute relative to saved restQuat so rotations NEVER accumulate across frames!
    const setRel = (bone, rx, ry = 0, rz = 0) => {
      if (!bone || !bone.userData?.restQuat) return;
      _eDelta.set(rx, ry, rz, 'XYZ');
      _qDelta.setFromEuler(_eDelta);
      bone.quaternion.copy(bone.userData.restQuat).multiply(_qDelta);
    };
    const pL = Math.sin(pedalPhase);
    const pR = Math.sin(pedalPhase + Math.PI);
    // Natural forward riding torso & head looking straight down the road
    setRel(glbBones.Spine, 0.34);
    setRel(glbBones.Neck, -0.20);
    setRel(glbBones.Head, -0.10);
    // Arms reach forward & slightly wide to grip the steering handlebars!
    const steerReach = steerAngle * 0.16;
    setRel(glbBones.UpperArmL, -0.92 - steerReach, 0, 0.14);
    setRel(glbBones.ForearmL, -0.26);
    setRel(glbBones.UpperArmR, -0.92 + steerReach, 0, -0.14);
    setRel(glbBones.ForearmR, -0.26);
    // Thighs straddle the top tube & pump in opposite pedal phase; knees bend cleanly onto pedals!
    setRel(glbBones.ThighL, -1.02 - pL * 0.30, 0, 0.16);
    setRel(glbBones.ShinL, 1.15 + pL * 0.34);
    setRel(glbBones.ThighR, -1.02 - pR * 0.30, 0, -0.16);
    setRel(glbBones.ShinR, 1.15 + pR * 0.34);
  }

  function toggleCruise() {
    cruise = !cruise;
    if (cruise) {
      // Auto-mount bicycle for smooth Sunwind-style road cruising if currently on foot
      if (!cycling) {
        cycling = true;
        if (bikeObj) bikeObj.visible = !activeRoomPose;
        if (playerRoot?.userData?.shadowDisc) playerRoot.userData.shadowDisc.scale.set(0.95, 1.45, 1);
      }
      if (playerRoot) lockNearestAutoRoute(playerRoot.position.x, playerRoot.position.z, yaw);
    } else {
      cruiseRoute = null;
      cruiseZoneLabel = '';
    }
    syncHudButtons();
    window.requestRender?.();
  }

  function cycleCameraPreset() {
    camPreset = (camPreset + 1) % CHASE_PRESETS.length;
    chaseDistBoost = 0;
    const isChase = useChaseCam();
    controls.enabled = !isChase;
    if (!isChase && playerRoot) {
      const p = playerRoot.position;
      director.flyTo({target: [p.x, p.y + 1.4, p.z], position: [p.x + 10, p.y + 14, p.z + 22], span: 24, duration: 500});
    }
    syncHudButtons();
    window.requestRender?.();
  }

  // ---- Sunwind-Style Flowing Crimson-Gold Cape (1.66m real-scale!) ----
  function createBillowingCape(accentHex = 0x9e1c24) {
    const c = document.createElement('canvas');
    c.width = c.height = 256;
    const ctx = c.getContext('2d');
    ctx.clearRect(0, 0, 256, 256);
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(76, 6);
    ctx.lineTo(180, 6);
    ctx.quadraticCurveTo(226, 130, 240, 238);
    ctx.quadraticCurveTo(128, 254, 16, 238);
    ctx.quadraticCurveTo(30, 130, 76, 6);
    ctx.closePath();
    ctx.clip();
    const baseCol = new T.Color(accentHex);
    const darkCol = baseCol.clone().multiplyScalar(0.72);
    const grd = ctx.createLinearGradient(0, 0, 256, 256);
    grd.addColorStop(0, '#' + darkCol.getHexString());
    grd.addColorStop(0.5, '#' + baseCol.getHexString());
    grd.addColorStop(1, '#' + darkCol.getHexString());
    ctx.fillStyle = grd;
    ctx.fillRect(0, 0, 256, 256);
    // Gold-stitched border
    ctx.strokeStyle = '#e8b948';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(82, 14);
    ctx.lineTo(174, 14);
    ctx.quadraticCurveTo(216, 130, 228, 228);
    ctx.quadraticCurveTo(128, 242, 28, 228);
    ctx.quadraticCurveTo(40, 130, 82, 14);
    ctx.closePath();
    ctx.stroke();
    // Sunwind golden sun emblem
    ctx.strokeStyle = '#f2c75a';
    ctx.fillStyle = '#f2c75a';
    ctx.lineWidth = 3.2;
    ctx.beginPath(); ctx.arc(128, 128, 20, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.arc(128, 128, 10, 0, Math.PI * 2); ctx.fill();
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const r0 = 23, r1 = i % 2 === 0 ? 40 : 31;
      ctx.beginPath();
      ctx.moveTo(128 + Math.cos(a) * r0, 128 + Math.sin(a) * r0);
      ctx.lineTo(128 + Math.cos(a) * r1, 128 + Math.sin(a) * r1);
      ctx.stroke();
    }
    ctx.restore();
    const tex = new T.CanvasTexture(c);
    tex.colorSpace = T.SRGBColorSpace;
    const geo = new T.PlaneGeometry(0.68, 1.02, 10, 14);
    geo.translate(0, -0.51, 0);
    const basePos = new Float32Array(geo.attributes.position.array);
    const mat = new T.MeshStandardMaterial({map: tex, alphaTest: 0.45, roughness: 0.78, side: T.DoubleSide});
    const mesh = new T.Mesh(geo, mat);
    mesh.name = 'player-billowing-cape';
    mesh.userData.basePos = basePos;
    return mesh;
  }

  function updateCape(dt, speedRatio) {
    if (!capeObj || !capeObj.visible) return;
    capeTime += dt * (2.6 + speedRatio * 6.5);
    const pos = capeObj.geometry.attributes.position;
    const base = capeObj.userData.basePos;
    const eff = 0.18 + speedRatio * 0.82;
    const lift = 0.14 + eff * 0.86;
    const flutter = 0.032 + eff * 0.105;
    for (let i = 0; i < pos.count; i++) {
      const bx = base[i * 3], by = base[i * 3 + 1];
      const v = Math.min(1, Math.max(0, -by / 1.02));
      const u = bx / 0.34;
      const shoulderWrap = -u * u * 0.08 * (1 - v * 0.55);
      const pleats = Math.cos(u * 4.5 + Math.sin(capeTime * 0.65) * 0.4) * 0.032 * v;
      const windSweepX = Math.sin(capeTime * 0.9 - v * 2.6) * 0.12 * v * eff;
      const wave = Math.sin(capeTime - v * 4.8 + u * 1.4) * flutter * v;
      const spread = 0.72 + v * (0.36 + speedRatio * 0.22);
      const archZ = shoulderWrap + pleats - v * (0.16 + lift * 0.74) - Math.pow(v, 1.5) * eff * 0.24 + wave;
      const archY = by * (1 - lift * 0.36) + v * eff * 0.14 + wave * 0.24;
      pos.setXYZ(i, bx * spread + windSweepX, archY, archZ);
    }
    pos.needsUpdate = true;
    capeObj.geometry.computeVertexNormals();
  }

  // ---- Real-Scale Sunwind Touring Bicycle (wheels Ø 62cm, saddle 84cm, total length 1.52m) ----
  function createTouringBike() {
    const g = new T.Group();
    g.name = 'player-touring-bike';
    const frameMat = new T.MeshStandardMaterial({color: 0x1b8a8f, metalness: 0.48, roughness: 0.30});
    const tireMat = new T.MeshStandardMaterial({color: 0x22272c, roughness: 0.88});
    const rimMat = new T.MeshStandardMaterial({color: 0xdce4eb, metalness: 0.68, roughness: 0.24});
    const leatherMat = new T.MeshStandardMaterial({color: 0x7a4320, roughness: 0.70});
    const bedrollMat = new T.MeshStandardMaterial({color: 0x386a88, roughness: 0.82});
    const brassMat = new T.MeshStandardMaterial({color: 0xd4a44a, metalness: 0.6, roughness: 0.35});

    const wheelR = 0.31;
    const makeWheel = () => {
      const wg = new T.Group();
      const tire = new T.Mesh(new T.TorusGeometry(wheelR, 0.032, 8, 24), tireMat);
      tire.rotation.y = Math.PI / 2;
      const rim = new T.Mesh(new T.TorusGeometry(wheelR - 0.035, 0.015, 6, 22), rimMat);
      rim.rotation.y = Math.PI / 2;
      const hub = new T.Mesh(new T.CylinderGeometry(0.025, 0.025, 0.07, 8).rotateZ(Math.PI / 2), rimMat);
      wg.add(tire, rim, hub);
      for (let i = 0; i < 8; i++) {
        const sp = new T.Mesh(new T.CylinderGeometry(0.005, 0.005, (wheelR - 0.035) * 2, 4), rimMat);
        sp.rotation.x = (i / 8) * Math.PI;
        wg.add(sp);
      }
      return wg;
    };

    const tube = (parent, a, b, r = 0.018, mat = frameMat) => {
      const va = new T.Vector3(...a), vb = new T.Vector3(...b);
      const dir = vb.clone().sub(va), len = dir.length();
      const m = new T.Mesh(new T.CylinderGeometry(r, r, len, 7), mat);
      m.position.copy(va).add(vb).multiplyScalar(0.5);
      m.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), dir.normalize());
      parent.add(m);
      return m;
    };

    // Rear wheel at z = -0.52, bottom bracket (crank) at z = -0.02, y = 0.32
    const rearWheel = makeWheel();
    rearWheel.position.set(0, wheelR, -0.52);
    g.add(rearWheel);

    // Front steerable fork + handlebar assembly pivoted at head tube [0, 0.80, 0.38]
    const steerGroup = new T.Group();
    steerGroup.position.set(0, 0.78, 0.38);
    g.add(steerGroup);
    const frontWheel = makeWheel();
    frontWheel.position.set(0, wheelR - 0.78, 0.14);
    steerGroup.add(frontWheel);
    // Twin fork blades + stem + curved touring handlebars + brown leather grips
    tube(steerGroup, [-0.035, wheelR - 0.78, 0.14], [-0.02, 0.0, 0.0], 0.014, frameMat);
    tube(steerGroup, [ 0.035, wheelR - 0.78, 0.14], [ 0.02, 0.0, 0.0], 0.014, frameMat);
    tube(steerGroup, [0, 0.0, 0.0], [0, 0.14, -0.03], 0.016, rimMat);
    tube(steerGroup, [-0.26, 0.15, -0.06], [0.26, 0.15, -0.06], 0.014, rimMat);
    for (const sx of [-0.24, 0.24]) {
      const grip = new T.Mesh(new T.CylinderGeometry(0.020, 0.020, 0.10, 8).rotateZ(Math.PI / 2), leatherMat);
      grip.position.set(sx, 0.15, -0.06);
      steerGroup.add(grip);
    }
    // Classic brass headlight on front stem
    const lamp = new T.Mesh(new T.CylinderGeometry(0.032, 0.026, 0.06, 10).rotateX(Math.PI / 2), brassMat);
    lamp.position.set(0, 0.06, 0.07);
    steerGroup.add(lamp);

    // Main teal touring diamond frame
    tube(g, [0, 0.31, -0.52], [0, 0.32, -0.02], 0.015); // chainstay
    tube(g, [0, 0.31, -0.52], [0, 0.76, -0.20], 0.014); // seatstay
    tube(g, [0, 0.32, -0.02], [0, 0.82, -0.22], 0.019); // seat tube
    tube(g, [0, 0.32, -0.02], [0, 0.72, 0.38], 0.020);  // down tube
    tube(g, [0, 0.75, -0.19], [0, 0.78, 0.38], 0.018);  // top tube
    tube(g, [0, 0.68, 0.39], [0, 0.82, 0.37], 0.022);   // head tube

    // Rotating crankset & pedals at [0, 0.32, -0.02]
    const crankGroup = new T.Group();
    crankGroup.position.set(0, 0.32, -0.02);
    g.add(crankGroup);
    const chainring = new T.Mesh(new T.CylinderGeometry(0.085, 0.085, 0.012, 16).rotateZ(Math.PI / 2), rimMat);
    chainring.position.x = 0.045;
    crankGroup.add(chainring);
    tube(crankGroup, [-0.09, -0.13, 0], [-0.09, 0, 0], 0.010, rimMat);
    tube(crankGroup, [ 0.09,  0.13, 0], [ 0.09, 0, 0], 0.010, rimMat);
    const pLeft = new T.Mesh(new T.BoxGeometry(0.07, 0.018, 0.06), tireMat);
    pLeft.position.set(-0.12, -0.13, 0);
    const pRight = new T.Mesh(new T.BoxGeometry(0.07, 0.018, 0.06), tireMat);
    pRight.position.set(0.12, 0.13, 0);
    crankGroup.add(pLeft, pRight);

    // Sculpted brown leather saddle at [0, 0.85, -0.22]
    const saddle = new T.Mesh(new T.BoxGeometry(0.15, 0.055, 0.25), leatherMat);
    saddle.position.set(0, 0.85, -0.22);
    g.add(saddle);

    // Rear luggage rack + twin leather touring saddlebags with brass buckles + rolled bedroll
    const rack = new T.Mesh(new T.BoxGeometry(0.17, 0.025, 0.38), rimMat);
    rack.position.set(0, 0.67, -0.50);
    g.add(rack);
    for (const sx of [-0.145, 0.145]) {
      const bag = new T.Mesh(new T.BoxGeometry(0.11, 0.25, 0.29), leatherMat);
      bag.position.set(sx, 0.54, -0.52);
      g.add(bag);
      // Brass buckle accents on each pannier
      const strap = new T.Mesh(new T.BoxGeometry(0.116, 0.03, 0.035), brassMat);
      strap.position.set(sx, 0.58, -0.52);
      g.add(strap);
    }
    const roll = new T.Mesh(new T.CylinderGeometry(0.075, 0.075, 0.32, 12).rotateZ(Math.PI / 2), bedrollMat);
    roll.position.set(0, 0.75, -0.50);
    g.add(roll);
    // Tail red reflector
    const tail = new T.Mesh(new T.SphereGeometry(0.024, 8, 6), new T.MeshBasicMaterial({color: 0xef4444}));
    tail.position.set(0, 0.66, -0.70);
    g.add(tail);

    g.userData = {wheels: [frontWheel, rearWheel], steerGroup, crankGroup, wheelR};
    return g;
  }

  // ---- Real-Proportion Articulated Sunwind Character (1.66m tall standing!) ----
  function createSunwindCharacter(accentHex = 0x9e1c24) {
    const root = new T.Group();
    root.name = 'sunwind-character-rig';

    const skinMat = new T.MeshStandardMaterial({color: 0xf1c29b, roughness: 0.72});
    const hairMat = new T.MeshStandardMaterial({color: 0x3d2415, roughness: 0.85});
    const hatMat = new T.MeshStandardMaterial({color: 0xd9b06a, roughness: 0.88});
    const ribbonMat = new T.MeshStandardMaterial({color: accentHex, roughness: 0.65});
    const shirtMat = new T.MeshStandardMaterial({color: 0xf4efe4, roughness: 0.82});
    const pantsMat = new T.MeshStandardMaterial({color: 0x264369, roughness: 0.86});
    const bootMat = new T.MeshStandardMaterial({color: 0x6b3b1e, roughness: 0.74});
    const beltMat = new T.MeshStandardMaterial({color: 0x522d16, roughness: 0.72});

    // Pelvis (hips root) — seated at y=0.88 on bike, standing at y=0.84
    const hips = new T.Group();
    hips.position.set(0, 0.84, 0);
    root.add(hips);
    const pelvisMesh = new T.Mesh(new T.CapsuleGeometry(0.125, 0.08, 6, 12), pantsMat);
    pelvisMesh.scale.set(1.12, 0.85, 0.86);
    hips.add(pelvisMesh);
    const belt = new T.Mesh(new T.CylinderGeometry(0.145, 0.145, 0.045, 14), beltMat);
    belt.scale.set(1.06, 1, 0.82);
    belt.position.y = 0.06;
    hips.add(belt);

    // Torso (upper body)
    const torso = new T.Group();
    torso.position.set(0, 0.07, 0);
    hips.add(torso);
    const chest = new T.Mesh(new T.CapsuleGeometry(0.135, 0.24, 6, 14), shirtMat);
    chest.scale.set(1.12, 1.0, 0.78);
    chest.position.y = 0.21;
    torso.add(chest);
    // Crimson shoulder mantle / collar clasp tying the cape cleanly
    const mantle = new T.Mesh(new T.CylinderGeometry(0.115, 0.195, 0.11, 14), ribbonMat);
    mantle.scale.set(1.08, 1, 0.84);
    mantle.position.y = 0.37;
    torso.add(mantle);

    // Head + Hair + Woven Straw Sun Hat (real human proportion: head Ø 0.20m)
    const headGroup = new T.Group();
    headGroup.position.set(0, 0.44, 0.01);
    torso.add(headGroup);
    const neck = new T.Mesh(new T.CylinderGeometry(0.048, 0.056, 0.08, 10), skinMat);
    neck.position.y = 0.03;
    headGroup.add(neck);
    const head = new T.Mesh(new T.SphereGeometry(0.102, 14, 12), skinMat);
    head.scale.set(0.92, 1.06, 0.98);
    head.position.y = 0.145;
    headGroup.add(head);
    // Hair cap + neat low ponytail tucked at nape
    const hair = new T.Mesh(new T.SphereGeometry(0.108, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.65), hairMat);
    hair.scale.set(0.94, 1.04, 1.02);
    hair.position.set(0, 0.155, -0.01);
    headGroup.add(hair);
    const pony = new T.Mesh(new T.CapsuleGeometry(0.038, 0.11, 5, 8), hairMat);
    pony.rotation.x = 0.22;
    pony.position.set(0, 0.07, -0.105);
    headGroup.add(pony);
    // Iconic Sunwind woven straw hat (wide brim + dome crown + crimson band)
    const brim = new T.Mesh(new T.CylinderGeometry(0.245, 0.265, 0.016, 22), hatMat);
    brim.position.set(0, 0.205, -0.005);
    brim.rotation.x = -0.07;
    const crown = new T.Mesh(new T.CylinderGeometry(0.102, 0.122, 0.088, 18), hatMat);
    crown.position.set(0, 0.248, -0.008);
    crown.rotation.x = -0.07;
    const band = new T.Mesh(new T.CylinderGeometry(0.118, 0.123, 0.024, 18), ribbonMat);
    band.position.set(0, 0.218, -0.006);
    band.rotation.x = -0.07;
    headGroup.add(brim, crown, band);

    // Articulated Arms (shoulder -> upper sleeve -> elbow -> forearm -> hand)
    const makeArm = (side) => {
      const shoulder = new T.Group();
      shoulder.position.set(side * 0.19, 0.37, 0);
      torso.add(shoulder);
      const sleeve = new T.Mesh(new T.CapsuleGeometry(0.046, 0.16, 5, 10), shirtMat);
      sleeve.position.y = -0.11;
      shoulder.add(sleeve);
      const elbow = new T.Group();
      elbow.position.set(0, -0.24, 0);
      shoulder.add(elbow);
      const forearm = new T.Mesh(new T.CapsuleGeometry(0.034, 0.17, 5, 10), skinMat);
      forearm.position.y = -0.10;
      const hand = new T.Mesh(new T.SphereGeometry(0.036, 8, 8), skinMat);
      hand.position.y = -0.22;
      elbow.add(forearm, hand);
      return {shoulder, elbow};
    };
    const leftArm = makeArm(-1);
    const rightArm = makeArm(1);

    // Articulated Legs (hip -> thigh -> knee -> shin -> leather boot)
    const makeLeg = (side) => {
      const hip = new T.Group();
      hip.position.set(side * 0.095, -0.04, 0);
      hips.add(hip);
      const thigh = new T.Mesh(new T.CapsuleGeometry(0.062, 0.28, 5, 10), pantsMat);
      thigh.position.y = -0.18;
      hip.add(thigh);
      const knee = new T.Group();
      knee.position.set(0, -0.38, 0);
      hip.add(knee);
      const shin = new T.Mesh(new T.CapsuleGeometry(0.048, 0.26, 5, 10), pantsMat);
      shin.position.y = -0.16;
      const boot = new T.Mesh(new T.BoxGeometry(0.09, 0.11, 0.20), bootMat);
      boot.position.set(0, -0.35, 0.035);
      knee.add(shin, boot);
      return {hip, knee};
    };
    const leftLeg = makeLeg(-1);
    const rightLeg = makeLeg(1);

    // Attach cape directly to upper back of torso so it flows naturally with torso lean!
    const capeMount = new T.Group();
    capeMount.position.set(0, 0.39, -0.12);
    torso.add(capeMount);

    return {root, hips, torso, headGroup, leftArm, rightArm, leftLeg, rightLeg, capeMount};
  }

  /** Analytic 2-bone knee/hip pose for cycling pedals & natural walking gait. */
  function poseCharacter(dt) {
    if (!avatar) return;
    const {hips, torso, headGroup, leftArm, rightArm, leftLeg, rightLeg} = avatar;

    if (cycling && !activeRoomPose) {
      // Seated squarely on the touring saddle (y = 0.87, z = -0.22), leaning forward naturally
      hips.position.set(0, 0.87, -0.22);
      torso.rotation.x = 0.38;
      headGroup.rotation.x = -0.30; // look straight ahead down the road

      // Arms reach forward & grip the touring handlebars cleanly!
      const steerReach = steerAngle * 0.18;
      leftArm.shoulder.rotation.set(-1.12, 0.06 + steerReach, 0.16);
      leftArm.elbow.rotation.set(-0.28, 0, 0);
      rightArm.shoulder.rotation.set(-1.12, -0.06 + steerReach, -0.16);
      rightArm.elbow.rotation.set(-0.28, 0, 0);

      // 2-bone IK onto the rotating bicycle pedals around bottom bracket [0, 0.32, -0.02]
      const L1 = 0.38, L2 = 0.38;
      const solvePedalLeg = (leg, phase) => {
        const py = 0.32 + Math.sin(phase) * 0.13;
        const pz = -0.02 + Math.cos(phase) * 0.13;
        const dy = py - (hips.position.y - 0.04); // negative (downward)
        const dz = pz - hips.position.z;          // positive (forward)
        const dist = T.MathUtils.clamp(Math.hypot(dy, dz), 0.18, L1 + L2 - 0.02);
        const baseAng = Math.atan2(dz, -dy);      // angle forward from straight down
        const cosA = T.MathUtils.clamp((L1 * L1 + dist * dist - L2 * L2) / (2 * L1 * dist), -1, 1);
        const cosB = T.MathUtils.clamp((L1 * L1 + L2 * L2 - dist * dist) / (2 * L1 * L2), -1, 1);
        const hipFlex = baseAng + Math.acos(cosA);
        const kneeBend = Math.PI - Math.acos(cosB);
        // In Three.js local +Z forward, -X rotation swings thigh forward; +X bends shin backward
        leg.hip.rotation.set(-hipFlex, 0, 0);
        leg.knee.rotation.set(kneeBend, 0, 0);
      };
      solvePedalLeg(leftLeg, pedalPhase);
      solvePedalLeg(rightLeg, pedalPhase + Math.PI);
    } else {
      // Natural upright standing / walking / jogging gait (1.66m real height!)
      const spRatio = Math.min(1, curSpeed / 9);
      if (movingNow) walkPhase += dt * (5.5 + spRatio * 4.5);
      else walkPhase += (Math.round(walkPhase / Math.PI) * Math.PI - walkPhase) * Math.min(1, dt * 10);

      const swing = movingNow ? Math.sin(walkPhase) * (0.48 + spRatio * 0.25) : 0;
      const bob = movingNow ? Math.abs(Math.sin(walkPhase)) * 0.045 : 0;

      hips.position.set(0, 0.80 + bob, 0);
      torso.rotation.x = movingNow ? 0.06 + spRatio * 0.08 : 0;
      headGroup.rotation.x = -torso.rotation.x * 0.7;

      leftLeg.hip.rotation.set(-swing, 0, 0);
      leftLeg.knee.rotation.set(Math.max(0, swing * 0.85), 0, 0);
      rightLeg.hip.rotation.set(swing, 0, 0);
      rightLeg.knee.rotation.set(Math.max(0, -swing * 0.85), 0, 0);

      leftArm.shoulder.rotation.set(swing * 0.72, 0, 0.07);
      leftArm.elbow.rotation.set(-0.18 - Math.max(0, -swing * 0.45), 0, 0);
      rightArm.shoulder.rotation.set(-swing * 0.72, 0, -0.07);
      rightArm.elbow.rotation.set(-0.18 - Math.max(0, swing * 0.45), 0, 0);
    }
  }

  function clearInputs() {
    input.fwd = input.back = input.left = input.right = input.sprint = false;
  }

  function enterPlayMode(character) {
    hideLobby();
    // Ensure Walk camera mode is turned off so camera-modes.js can NEVER intercept W/A/S/D!
    if (window.__cameraModes?.isWalking?.()) window.__cameraModes.setMode('orbit');
    overlookExplorer?.setVisible?.(false);
    document.activeElement?.blur?.();
    window.focus?.();
    playing = true;
    cruise = false;
    clearInputs();
    playHud.classList.add('active');
    whoEl.textContent = `● ${character.name}`;

    // Spawn cleanly on HQ Forecourt plaza facing south down the sunny boulevard
    const sx = 0, sz = 16;
    const sy = groundY(sx, sz) ?? 6.2;
    yaw = 0; // +Z in Three.js is south toward AN PHIM WORLD gate & boulevard!
    camPreset = 0;
    chaseYaw = yaw;
    chasePitch = 0.20;
    chaseDistBoost = 0;
    cycling = true;
    curSpeed = 0;
    wheelSpin = 0;
    pedalPhase = 0;
    walkPhase = 0;
    bikeLean = 0;
    steerAngle = 0;

    if (playerRoot) scene.remove(playerRoot);
    playerModel = null;
    glbBones = null;
    mixer = null;
    idleAction = null;
    walkAction = null;
    activeAction = null;
    avatar = null;
    capeObj = null;

    playerRoot = new T.Group();
    playerRoot.name = 'active-player-character';
    playerRoot.position.set(sx, sy, sz);
    playerRoot.rotation.y = yaw;

    const shadowDisc = createContactShadow();
    shadowDisc.scale.set(0.95, 1.45, 1);
    playerRoot.userData.shadowDisc = shadowDisc;
    playerRoot.add(shadowDisc);

    bikeObj = createTouringBike();
    bikeObj.visible = cycling;
    playerRoot.add(bikeObj);
    scene.add(playerRoot);

    // Load user's original 3D GLB character (hiker_round3.glb — same character as Hollywood Overlook!)
    // Scaled accurately to 1.68m real human height (~56% of HQ's 3.0m front door, ZERO oversized chibi!)
    new GLTFLoader().load(character.modelUrl || './assets/hiker_round3.glb', gltf => {
      if (!playing || !playerRoot) return;
      playerModel = gltf.scene;
      playerModel.traverse(o => {
        if (!o.isMesh) return;
        o.castShadow = false;
        o.receiveShadow = false;
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of mats) {
          if (m?.color && m.color.r > 0.35 && m.color.r > m.color.g * 1.6 && m.color.r > m.color.b * 1.6) {
            m.color.set(character.color);
          }
        }
      });
      playerModel.updateMatrixWorld(true);
      const box = new T.Box3().setFromObject(playerModel);
      const size = box.getSize(new T.Vector3());
      const center = box.getCenter(new T.Vector3());
      const s = 1.68 / (size.y || 1.75);
      playerModel.scale.setScalar(s);
      playerModel.userData.basePos = new T.Vector3(-center.x * s, -box.min.y * s, -center.z * s);
      // Cache named skeleton bones from hiker_round3.glb (GLTFLoader strips dots: 'UpperArm.L' -> 'UpperArmL'!)
      const findBone = n => playerModel.getObjectByName(n) || playerModel.getObjectByName(n.replace(/\./g, ''));
      glbBones = {
        Hips: findBone('Hips'),
        Spine: findBone('Spine'),
        Neck: findBone('Neck'),
        Head: findBone('Head'),
        UpperArmL: findBone('UpperArm.L'),
        ForearmL: findBone('Forearm.L'),
        UpperArmR: findBone('UpperArm.R'),
        ForearmR: findBone('Forearm.R'),
        ThighL: findBone('Thigh.L'),
        ShinL: findBone('Shin.L'),
        ThighR: findBone('Thigh.R'),
        ShinR: findBone('Shin.R')
      };
      for (const b of Object.values(glbBones)) {
        if (b) b.userData.restQuat = b.quaternion.clone();
      }
      syncGlbBikeMount();
      setPlayerLayer(activeRoomPose ? 1 : 0);
      playerRoot.add(playerModel);

      if (gltf.animations?.length) {
        mixer = new T.AnimationMixer(playerModel);
        const idleClip = gltf.animations.find(a => /idle/i.test(a.name)) || gltf.animations[0];
        const walkClip = gltf.animations.find(a => /walk|run/i.test(a.name)) || idleClip;
        idleAction = mixer.clipAction(idleClip);
        walkAction = mixer.clipAction(walkClip);
        idleAction.play();
        activeAction = idleAction;
      }
      window.requestRender?.();
    }, undefined, () => {
      // Fallback to articulated procedural rig only if GLB fails to load
      if (!playing || !playerRoot || playerModel) return;
      avatar = createSunwindCharacter(character.color);
      capeObj = createBillowingCape(character.color);
      avatar.capeMount.add(capeObj);
      playerRoot.add(avatar.root);
      poseCharacter(0);
    });

    // Position perspective chase camera cleanly behind player facing +Z (south toward gate)
    chaseCam.aspect = innerWidth / innerHeight;
    chaseCam.updateProjectionMatrix();
    const p0 = CHASE_PRESETS[0];
    chasePos.set(sx - Math.sin(chaseYaw) * p0.dist, sy + p0.height, sz - Math.cos(chaseYaw) * p0.dist);
    chaseLook.set(sx, sy + p0.lookY, sz + 1.2);
    chaseCam.position.copy(chasePos);
    chaseCam.lookAt(chaseLook);
    controls.enabled = false;
    director.cancel?.();
    syncHudButtons();
    window.requestRender?.();
  }

  function exitPlayMode() {
    if (!playing) return;
    if (cutawayAnimator?.isInspecting) cutawayAnimator.exit({restoreCamera: false});
    playing = false;
    cruise = false;
    controls.enabled = true;
    chaseDragging = false;
    activeRoomPose = null;
    outsideReturnPos = null;
    clearInputs();
    nearestTarget = null;
    actionPill.classList.remove('show');
    playHud.classList.remove('active');
    if (playerRoot) {
      scene.remove(playerRoot);
      playerRoot = null;
      playerModel = null;
      glbBones = null;
      mixer = null;
      idleAction = null;
      walkAction = null;
      activeAction = null;
      avatar = null;
      capeObj = null;
      bikeObj = null;
    }
    overlookExplorer?.setVisible?.(true);
    director.flyTo(overlookExplorer.viewpoint);
    showLobby();
    window.requestRender?.();
  }

  function findNearestInteractable(px, pz) {
    let best = null, bestD = 16;
    if (buildingObjects) {
      for (const obj of buildingObjects.values()) {
        const b = obj?.userData?.binding;
        if (!b || !b.position) continue;
        const d = Math.hypot(px - b.position[0], pz - b.position[2]);
        if (d < bestD) {
          bestD = d;
          best = {kind: 'building', label: `Vào ${b.name || b.id}`, binding: b};
        }
      }
    }
    if (clientDistricts?.districts) {
      for (const d of clientDistricts.districts) {
        const pt = d.slot?.gateXZ || d.gateXZ || d.center;
        if (!pt) continue;
        const [gx, gz] = pt.length === 3 ? [pt[0], pt[2]] : pt;
        const dist = Math.hypot(px - gx, pz - gz);
        if (dist < bestD) {
          bestD = dist;
          best = {
            kind: 'district',
            label: d.client ? `Tới ${d.client.name}` : `Xem khu ${d.slot?.label || d.label || d.id}`,
            district: d
          };
        }
      }
    }
    return best;
  }

  function describeFocus(focus) {
    if (!focus) return 'Xem chi tiết';
    const map = {
      agent: 'Xem bàn nhân sự', project: 'Xem dự án', task: 'Xem công việc',
      kpi: 'Xem chỉ số', 'calendar-day': 'Xem lịch', document: 'Xem tài liệu',
      receipt: 'Xem phiếu thu/chi', vault: 'Xem két sắt / quỹ', server: 'Xem hệ thống'
    };
    return map[focus.section] || 'Xem mục này';
  }

  function triggerAction() {
    if (!playing) return;
    if (cutawayAnimator?.isInspecting && cutawayAnimator?.staged) {
      if (nearestRoomFocus) onFocusRoomObject?.(nearestRoomFocus);
      return;
    }
    if (!nearestTarget) return;
    if (nearestTarget.kind === 'building') onEnterBuilding?.(nearestTarget.binding);
    else if (nearestTarget.kind === 'district') onEnterDistrict?.(nearestTarget.district);
  }

  function tick(dt) {
    if (!playing || !playerRoot) { movingNow = false; return false; }

    // ---- Indoor Building Cutaway Exploration ----
    const inBuilding = !!(cutawayAnimator?.isInspecting && cutawayAnimator?.staged);
    if (inBuilding) {
      const pose = cutawayAnimator.getPlayerRoomPose?.();
      if (pose && (!activeRoomPose || activeRoomPose.key !== pose.key)) {
        if (!activeRoomPose) {
          outsideReturnPos = playerRoot.position.clone();
          outsideReturnYaw = yaw;
          setPlayerLayer(1);
        }
        playerRoot.position.copy(pose.pos);
        yaw = pose.yaw;
        playerRoot.rotation.y = yaw;
      }
      if (pose) activeRoomPose = pose;
      if (activeRoomPose) {
        if (bikeObj) bikeObj.visible = false;
        if (capeObj) capeObj.visible = false;
        controls.enabled = true;
        playerRoot.position.y = activeRoomPose.floorY;
        const f = (input.fwd ? 1 : 0) - (input.back ? 1 : 0);
        const s = (input.right ? 1 : 0) - (input.left ? 1 : 0);
        movingNow = f !== 0 || s !== 0;
        if (movingNow) {
          camera.getWorldDirection(_fwd);
          _fwd.y = 0;
          if (_fwd.lengthSq() < 1e-4) _fwd.set(0, 0, -1); else _fwd.normalize();
          _right.crossVectors(_fwd, camera.up).normalize();
          _move.set(0, 0, 0).addScaledVector(_fwd, f).addScaledVector(_right, s).normalize();
          curSpeed = input.sprint ? 6.2 : 3.8;
          const nx = playerRoot.position.x + _move.x * curSpeed * dt;
          const nz = playerRoot.position.z + _move.z * curSpeed * dt;
          const {pos: rPos, rot: rRot} = activeRoomPose.section;
          const dx = nx - rPos.x, dz = nz - rPos.z;
          const cos = Math.cos(rRot), sin = Math.sin(rRot);
          const lx = T.MathUtils.clamp(dx * cos - dz * sin, activeRoomPose.bounds.x0, activeRoomPose.bounds.x1);
          const lz = T.MathUtils.clamp(dx * sin + dz * cos, activeRoomPose.bounds.z0, activeRoomPose.bounds.z1);
          let roomX = rPos.x + lx * cos + lz * sin;
          let roomZ = rPos.z - lx * sin + lz * cos;
          if (activeRoomPose.resolvePlayerStep) {
            [roomX, roomZ] = activeRoomPose.resolvePlayerStep(playerRoot.position.x, playerRoot.position.z, roomX, roomZ);
          }
          playerRoot.position.x = roomX;
          playerRoot.position.z = roomZ;
          const targetYaw = Math.atan2(_move.x, _move.z);
          let diff = ((targetYaw - yaw + Math.PI) % (Math.PI * 2)) - Math.PI;
          if (diff < -Math.PI) diff += Math.PI * 2;
          yaw += diff * Math.min(1, dt * 12);
          playerRoot.rotation.y = yaw;
        } else {
          curSpeed = 0;
        }
        if (mixer) {
          const targetAct = movingNow ? walkAction : idleAction;
          if (targetAct && targetAct !== activeAction) {
            activeAction?.fadeOut(0.16);
            targetAct.reset().fadeIn(0.16).play();
            activeAction = targetAct;
          }
          mixer.update(dt * (movingNow ? 1.2 : 1.0));
          if (playerModel?.userData?.basePos) {
            playerModel.position.copy(playerModel.userData.basePos);
            playerModel.rotation.set(0, 0, 0);
          }
        } else {
          poseCharacter(dt);
        }
        const nearObj = cutawayAnimator.getNearestInteriorFocus?.(playerRoot.position, 2.8);
        nearestRoomFocus = nearObj?.focus || null;
        actionPill.innerHTML = nearestRoomFocus
          ? `<kbd>E</kbd> ${describeFocus(nearestRoomFocus)} &nbsp;·&nbsp; <kbd>ESC</kbd> Ra ngoài`
          : `<kbd>ESC</kbd> Ra khỏi tòa nhà`;
        actionPill.classList.add('show');
      } else {
        movingNow = false;
      }
      window.requestRender?.();
      return true;
    }
    nearestRoomFocus = null;

    if (activeRoomPose && !cutawayAnimator?.isInspecting) {
      setPlayerLayer(0);
      activeRoomPose = null;
      if (bikeObj) bikeObj.visible = cycling;
      if (capeObj) capeObj.visible = true;
      syncGlbBikeMount();
      controls.enabled = !useChaseCam();
      if (outsideReturnPos) {
        playerRoot.position.copy(outsideReturnPos);
        yaw = outsideReturnYaw;
        playerRoot.rotation.y = yaw;
      }
      outsideReturnPos = null;
    }
    if (cutawayAnimator?.isInspecting) { movingNow = false; return true; }

    // ---- Outdoor Movement (Manual Bike/Foot + Sunwind-Style Main-Road Auto-Cruise!) ----
    const manualInput = input.fwd || input.back || input.left || input.right;
    if (manualInput && cruise) { cruise = false; cruiseRoute = null; syncHudButtons(); }
    const throttle = (input.fwd || cruise ? 1 : 0) - (input.back ? 1 : 0);
    let turnIn = (input.left ? 1 : 0) - (input.right ? 1 : 0);

    const isChase = useChaseCam();
    let maxSpeed = cycling ? (input.sprint ? 20 : 12.8) : (input.sprint ? 11.5 : 6.4);

    if (cycling && isChase) {
      // When Auto-Cruise is ON, lock dead-center in the right-hand lane with Stanley cross-track control (ZERO corner cutting!)
      if (cruise) {
        const tgt = stepAutoRouteTarget(playerRoot.position.x, playerRoot.position.z, dt);
        if (tgt) {
          let desiredYaw;
          if (Math.abs(tgt.cte) > 2.2) {
            // Smoothly merge into the right-hand lane across intersections or from lawn/opposite lane
            desiredYaw = Math.atan2(tgt.x - playerRoot.position.x, tgt.z - playerRoot.position.z);
          } else {
            // Exact Stanley lane-keeping: follow upcoming road tangent + correct any lateral drift (+yaw turns left, -yaw turns right)
            const cteSteer = Math.atan2(tgt.cte * 1.15, Math.max(2.6, Math.abs(curSpeed) * 0.42));
            desiredYaw = tgt.roadHeading + cteSteer;
          }
          let err = ((desiredYaw - yaw + Math.PI) % (Math.PI * 2)) - Math.PI;
          if (err < -Math.PI) err += Math.PI * 2;
          turnIn = T.MathUtils.clamp(err * 2.25, -1.0, 1.0);
          // Smoothly ease speed on 90° intersections and 180° district cul-de-sac U-turns so both tires stay on asphalt
          maxSpeed = Math.abs(err) > 1.15
            ? 4.6
            : T.MathUtils.lerp(10.4, 5.8, Math.min(1, Math.abs(err) * 1.15));
        } else {
          maxSpeed = 9.8;
        }
      }
      // Intuitive bike steering: W pedals forward, S brakes/reverses, A/D steers cleanly, release W stops smoothly!
      const targetSteer = turnIn * 0.44;
      steerAngle += (targetSteer - steerAngle) * Math.min(1, dt * 12);
      if (bikeObj?.userData?.steerGroup) bikeObj.userData.steerGroup.rotation.y = steerAngle;

      const targetSpeed = throttle > 0 ? maxSpeed : (throttle < 0 ? -4.5 : 0);
      const rate = throttle > 0 ? (cruise ? 4.8 : 7.5) : (throttle < 0 ? 12.0 : 9.5);
      curSpeed += (targetSpeed - curSpeed) * Math.min(1, dt * rate);
      if (throttle === 0 && Math.abs(curSpeed) < 0.08) curSpeed = 0;
      movingNow = Math.abs(curSpeed) > 0.12 || Math.abs(turnIn) > 0.02;

      // Turn yaw smoothly (tighter radius during sharp cruise turns/U-turns so cul-de-sac turns fit inside 5.2m asphalt!)
      const turnRate = cruise ? (Math.abs(turnIn) > 0.85 ? 3.15 : 2.70) : (Math.abs(curSpeed) > 0.4 ? 2.25 : 1.85);
      const dirSign = curSpeed < -0.2 ? -1 : 1;
      if (Math.abs(turnIn) > 0.005) {
        yaw += turnIn * turnRate * dirSign * dt;
      }
      const stepDist = curSpeed * dt;
      const nx = playerRoot.position.x + Math.sin(yaw) * stepDist;
      const nz = playerRoot.position.z + Math.cos(yaw) * stepDist;
      const ny = groundY(nx, nz);

      if (Number.isFinite(ny) && ny > 0.15) {
        playerRoot.position.set(nx, ny, nz);
        if (bikeObj?.userData?.wheels) {
          wheelSpin += stepDist / (bikeObj.userData.wheelR || 0.31);
          for (const w of bikeObj.userData.wheels) w.rotation.x = wheelSpin;
          pedalPhase += stepDist * 2.1;
          if (bikeObj.userData.crankGroup) bikeObj.userData.crankGroup.rotation.x = pedalPhase;
        }
      } else {
        curSpeed *= 0.2;
      }

      playerRoot.rotation.y = yaw;
      // Smooth realistic banking lean into corners
      const targetLean = T.MathUtils.clamp(-turnIn * Math.min(1, Math.abs(curSpeed) / 10) * 0.22, -0.24, 0.24);
      bikeLean += (targetLean - bikeLean) * Math.min(1, dt * 8);
      if (bikeObj) bikeObj.rotation.z = bikeLean;
      if (avatar) avatar.root.rotation.z = bikeLean * 0.85;
      if (playerModel) playerModel.rotation.z = bikeLean * 0.85;

      // Gently glide chase camera behind bike unless user is dragging to orbit
      if (!chaseDragging && (Math.abs(curSpeed) > 0.3 || turnIn !== 0)) {
        let cDiff = ((yaw - chaseYaw + Math.PI) % (Math.PI * 2)) - Math.PI;
        if (cDiff < -Math.PI) cDiff += Math.PI * 2;
        chaseYaw += cDiff * Math.min(1, dt * 3.4);
      }
    } else {
      // Camera-relative on-foot movement (or Classic Ortho Map follow)
      const f = throttle;
      const s = -turnIn;
      movingNow = f !== 0 || s !== 0;
      const activeCam = isChase ? chaseCam : camera;
      if (movingNow) {
        activeCam.getWorldDirection(_fwd);
        _fwd.y = 0;
        if (_fwd.lengthSq() < 1e-4) _fwd.set(0, 0, -1); else _fwd.normalize();
        _right.crossVectors(_fwd, activeCam.up).normalize();
        _move.set(0, 0, 0).addScaledVector(_fwd, f).addScaledVector(_right, s).normalize();
        curSpeed += (maxSpeed - curSpeed) * Math.min(1, dt * 10);
        const stepDist = curSpeed * dt;
        const nx = playerRoot.position.x + _move.x * stepDist;
        const nz = playerRoot.position.z + _move.z * stepDist;
        const ny = groundY(nx, nz);
        if (Number.isFinite(ny) && ny > 0.15) {
          const dx = nx - playerRoot.position.x, dz = nz - playerRoot.position.z, dy = ny - playerRoot.position.y;
          playerRoot.position.set(nx, ny, nz);
          if (!isChase) {
            controls.target.set(nx, ny + 1.4, nz);
            camera.position.x += dx;
            camera.position.y += dy;
            camera.position.z += dz;
          }
          if (cycling && bikeObj?.userData?.wheels) {
            wheelSpin += stepDist / (bikeObj.userData.wheelR || 0.31);
            for (const w of bikeObj.userData.wheels) w.rotation.x = wheelSpin;
            pedalPhase += stepDist * 2.1;
            if (bikeObj.userData.crankGroup) bikeObj.userData.crankGroup.rotation.x = pedalPhase;
          }
        }
        const targetYaw = Math.atan2(_move.x, _move.z);
        let diff = ((targetYaw - yaw + Math.PI) % (Math.PI * 2)) - Math.PI;
        if (diff < -Math.PI) diff += Math.PI * 2;
        yaw += diff * Math.min(1, dt * 12);
        playerRoot.rotation.y = yaw;
        if (isChase && !chaseDragging && f > 0) {
          let cDiff = ((yaw - chaseYaw + Math.PI) % (Math.PI * 2)) - Math.PI;
          if (cDiff < -Math.PI) cDiff += Math.PI * 2;
          chaseYaw += cDiff * Math.min(1, dt * 2.4);
        }
      } else {
        curSpeed += (0 - curSpeed) * Math.min(1, dt * 12);
        if (Math.abs(curSpeed) < 0.08) curSpeed = 0;
      }
      bikeLean += (0 - bikeLean) * Math.min(1, dt * 8);
      if (bikeObj) bikeObj.rotation.z = bikeLean;
      if (avatar) avatar.root.rotation.z = bikeLean;
      if (playerModel) playerModel.rotation.z = bikeLean;
    }

    // Drive native GLB skeletal Idle/Walk animation (for hiker_round3.glb) + real seated bike pose!
    if (mixer) {
      const wantWalk = !cycling && movingNow;
      const targetAct = wantWalk ? walkAction : idleAction;
      if (targetAct && targetAct !== activeAction) {
        activeAction?.fadeOut(0.18);
        targetAct.reset().fadeIn(0.18).play();
        activeAction = targetAct;
      }
      mixer.update(dt * (wantWalk ? (input.sprint ? 1.5 : 1.15) : 1.0));
      if (playerModel?.userData?.basePos) {
        if (cycling && !activeRoomPose) {
          const base = playerModel.userData.basePos;
          playerModel.position.set(base.x, base.y + 0.06, base.z - 0.24);
          playerModel.rotation.x = 0;
          poseGlbOnBike();
        } else {
          playerModel.position.copy(playerModel.userData.basePos);
          playerModel.rotation.x = 0;
        }
      }
    } else {
      poseCharacter(dt);
      updateCape(dt, Math.min(1, Math.abs(curSpeed) / 15));
    }
    if (speedEl) speedEl.textContent = `${Math.round(Math.abs(curSpeed) * 2.4)} km/h`;

    // Smooth Perspective Chase Camera follow with ground-clearance guard
    if (isChase) {
      const preset = CHASE_PRESETS[camPreset];
      const dist = T.MathUtils.clamp(preset.dist + chaseDistBoost, 2.6, 18);
      const px = playerRoot.position.x, py = playerRoot.position.y, pz = playerRoot.position.z;
      const cosP = Math.cos(chasePitch), sinP = Math.sin(chasePitch);
      let gx = px - Math.sin(chaseYaw) * dist * cosP;
      let gz = pz - Math.cos(chaseYaw) * dist * cosP;
      let gy = py + preset.lookY + dist * sinP + (preset.height - preset.lookY) * 0.45;
      const camGround = groundY(gx, gz);
      if (Number.isFinite(camGround)) gy = Math.max(gy, camGround + 0.72);
      const k = 1 - Math.exp(-dt * 11);
      chasePos.lerp(_pos.set(gx, gy, gz), k);
      chaseLook.lerp(_move.set(px + Math.sin(yaw) * 1.1, py + preset.lookY, pz + Math.cos(yaw) * 1.1), k);
      chaseCam.position.copy(chasePos);
      chaseCam.lookAt(chaseLook);
    }

    nearestTarget = findNearestInteractable(playerRoot.position.x, playerRoot.position.z);
    if (nearestTarget) {
      actionPill.innerHTML = `<kbd>E</kbd> ${nearestTarget.label}`;
      actionPill.classList.add('show');
    } else {
      actionPill.classList.remove('show');
    }
    window.requestRender?.();
    return true;
  }

  // ---- Capture-Phase Rock-Solid Keyboard Controls (Immune to Editor/Director/Unikey IME conflicts!) ----
  function mapKeyAction(e) {
    const c = e.code;
    const k = (e.key || '').toLowerCase();
    if (c === 'KeyW' || c === 'ArrowUp' || k === 'w' || k === 'ư') return 'fwd';
    if (c === 'KeyS' || c === 'ArrowDown' || k === 's') return 'back';
    if (c === 'KeyA' || c === 'ArrowLeft' || k === 'a' || k === 'ă' || k === 'â') return 'left';
    if (c === 'KeyD' || c === 'ArrowRight' || k === 'd' || k === 'đ') return 'right';
    if (c === 'ShiftLeft' || c === 'ShiftRight' || k === 'shift') return 'sprint';
    return null;
  }

  window.addEventListener('keydown', e => {
    const tag = document.activeElement?.tagName?.toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
    if (lobbyOpen && e.code === 'Enter') {
      e.preventDefault();
      e.stopImmediatePropagation();
      const chosen = getRoster().find(r => r.id === selectedId) || getRoster()[0];
      enterPlayMode(chosen);
      return;
    }
    if (!playing) return;
    const act = mapKeyAction(e);
    if (act) {
      e.preventDefault();
      e.stopImmediatePropagation();
      input[act] = true;
      if ((act === 'fwd' || act === 'back' || act === 'left' || act === 'right') && cruise) { cruise = false; cruiseRoute = null; syncHudButtons(); }
      window.requestRender?.();
      return;
    }
    if (e.code === 'Space') {
      // Space = Immediate Brake / Stop (NEVER accidentally starts auto-running!)
      e.preventDefault();
      e.stopImmediatePropagation();
      cruise = false;
      curSpeed = 0;
      clearInputs();
      syncHudButtons();
      window.requestRender?.();
    } else if (e.code === 'KeyB') {
      e.preventDefault(); e.stopImmediatePropagation();
      if (!e.repeat) toggleBike();
    } else if (e.code === 'KeyC') {
      e.preventDefault(); e.stopImmediatePropagation();
      if (!e.repeat) cycleCameraPreset();
    } else if (e.code === 'KeyE') {
      e.preventDefault(); e.stopImmediatePropagation();
      if (!e.repeat) triggerAction();
    } else if (e.code === 'KeyQ') {
      e.preventDefault(); e.stopImmediatePropagation();
      exitPlayMode();
    }
  }, {capture: true});

  window.addEventListener('keyup', e => {
    if (!playing) return;
    const act = mapKeyAction(e);
    if (act) {
      input[act] = false;
      e.stopImmediatePropagation();
    }
  }, {capture: true});

  window.addEventListener('blur', () => { clearInputs(); chaseDragging = false; });
  document.addEventListener('visibilitychange', () => { if (document.hidden) { clearInputs(); chaseDragging = false; } });
  window.addEventListener('resize', () => { chaseCam.aspect = innerWidth / innerHeight; chaseCam.updateProjectionMatrix(); });

  // Pointer-drag orbit & wheel zoom around character while in Perspective Chase mode
  const dom = controls?.domElement;
  if (dom) {
    dom.addEventListener('pointerdown', e => {
      if (!useChaseCam()) return;
      e.stopImmediatePropagation();
      document.activeElement?.blur?.();
      chaseDragging = true; chaseLastX = e.clientX; chaseLastY = e.clientY;
    }, {capture: true});
    dom.addEventListener('pointermove', e => {
      if (!useChaseCam() || !chaseDragging) return;
      e.stopImmediatePropagation();
      chaseYaw -= (e.clientX - chaseLastX) * 0.0055;
      chasePitch = T.MathUtils.clamp(chasePitch + (e.clientY - chaseLastY) * 0.0045, 0.04, 0.92);
      chaseLastX = e.clientX; chaseLastY = e.clientY;
      window.requestRender?.();
    }, {capture: true});
    const endChaseDrag = e => {
      if (!chaseDragging) return;
      chaseDragging = false;
      if (useChaseCam()) e.stopImmediatePropagation();
    };
    dom.addEventListener('pointerup', endChaseDrag, {capture: true});
    dom.addEventListener('pointercancel', endChaseDrag, {capture: true});
    dom.addEventListener('wheel', e => {
      if (!useChaseCam()) return;
      e.preventDefault(); e.stopImmediatePropagation();
      chaseDistBoost = T.MathUtils.clamp(chaseDistBoost + e.deltaY * 0.0045, -1.6, 8);
      window.requestRender?.();
    }, {capture: true, passive: false});
  }

  return {
    showLobby,
    hideLobby,
    enterPlayMode,
    exitPlayMode,
    toggleBike,
    toggleCruise,
    cycleCameraPreset,
    tick,
    activeCamera: () => (useChaseCam() ? chaseCam : null),
    isPlaying: () => playing,
    isMoving: () => movingNow
  };
}
