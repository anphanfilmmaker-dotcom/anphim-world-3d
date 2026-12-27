import {districtPlan} from './district-layout.js';
import {RING_SURFACE_HALF_WIDTH} from './road-surfaces.js?rev=1';
import {accessRoadAlignment} from './access-roads.js';

export function createCirculation() {
  const cell = 8, bins = new Map(), scopes = new Map();
  const buckets = (x, z, xx, zz) => {
    const keys = [];
    for (let i = Math.floor(x / cell); i <= Math.floor(xx / cell); i++) {
      for (let j = Math.floor(z / cell); j <= Math.floor(zz / cell); j++) keys.push(`${i}:${j}`);
    }
    return keys;
  };
  const insert = (scope, keys, gap) => {
    const entry = {keys, gap};
    if (!scopes.has(scope)) scopes.set(scope, []);
    scopes.get(scope).push(entry);
    for (const key of keys) {
      if (!bins.has(key)) bins.set(key, new Set());
      bins.get(key).add(entry);
    }
  };
  const clear = (x, z, r = 0) => buckets(x - r, z - r, x + r, z + r).every(key => {
    for (const e of bins.get(key) || []) if (e.gap(x, z) <= r) return false;
    return true;
  });
  function zone(scope) {
    const segment = ([ax, az], [bx, bz], half) => {
      const dx = bx - ax, dz = bz - az;
      insert(scope, buckets(Math.min(ax, bx) - half, Math.min(az, bz) - half, Math.max(ax, bx) + half, Math.max(az, bz) + half), (x, z) => {
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
        return Math.hypot(x - ax - t * dx, z - az - t * dz) - half;
      });
    };
    return {
      path(points, width) { for (let i = 1; i < points.length; i++) segment(points[i - 1], points[i], width / 2); },
      disk(x, z, radius) { segment([x, z], [x, z], radius); },
      box(x, z, width, depth, yaw = 0) {
        const c = Math.cos(yaw), s = Math.sin(yaw), w = width / 2, d = depth / 2;
        const hx = Math.abs(c) * w + Math.abs(s) * d, hz = Math.abs(s) * w + Math.abs(c) * d;
        insert(scope, buckets(x - hx, z - hz, x + hx, z + hz), (a, b) => {
          const dx = a - x, dz = b - z;
          return Math.hypot(Math.max(0, Math.abs(dx * c - dz * s) - w), Math.max(0, Math.abs(dx * s + dz * c) - d));
        });
      }
    };
  }
  const remove = scope => {
    for (const entry of scopes.get(scope) || []) for (const key of entry.keys) {
      const bin = bins.get(key);
      bin.delete(entry);
      if (!bin.size) bins.delete(key);
    }
    scopes.delete(scope);
  };
  // Layer 2: Buildings & Lots spatial exclusion (Roads lead -> Buildings follow roads -> Trees never touch Roads or Buildings)
  const bBins = new Map(), bScopes = new Map();
  const bInsert = (scope, keys, gap) => {
    const entry = {keys, gap};
    if (!bScopes.has(scope)) bScopes.set(scope, []);
    bScopes.get(scope).push(entry);
    for (const key of keys) {
      if (!bBins.has(key)) bBins.set(key, new Set());
      bBins.get(key).add(entry);
    }
  };
  const clearOfBuildings = (x, z, r = 0) => buckets(x - r, z - r, x + r, z + r).every(key => {
    for (const e of bBins.get(key) || []) if (e.gap(x, z) <= r) return false;
    return true;
  });
  function buildingZone(scope) {
    return {
      disk(x, z, radius) {
        bInsert(scope, buckets(x - radius, z - radius, x + radius, z + radius), (a, b) => Math.hypot(a - x, b - z) - radius);
      },
      box(x, z, width, depth, yaw = 0) {
        const c = Math.cos(yaw), s = Math.sin(yaw), w = width / 2, d = depth / 2;
        const hx = Math.abs(c) * w + Math.abs(s) * d, hz = Math.abs(s) * w + Math.abs(c) * d;
        bInsert(scope, buckets(x - hx, z - hz, x + hx, z + hz), (a, b) => {
          const dx = a - x, dz = b - z;
          return Math.hypot(Math.max(0, Math.abs(dx * c - dz * s) - w), Math.max(0, Math.abs(dx * s + dz * c) - d));
        });
      }
    };
  }
  const removeBuildings = scope => {
    for (const entry of bScopes.get(scope) || []) for (const key of entry.keys) {
      const bin = bBins.get(key);
      if (bin) {
        bin.delete(entry);
        if (!bin.size) bBins.delete(key);
      }
    }
    bScopes.delete(scope);
  };
  // Layer 3: Global O(1) spatial hash grid for trees enforcing ALL 3 rules atomically:
  // (1) Never on roads/trails, (2) Never touching buildings/lots, (3) Never overlapping another tree's canopy!
  const treeCell = 8, treeBins = new Map(), treeScopes = new Map();
  const claimTree = (x, z, r = 2.8, scope = 'world') => {
    if (!clear(x, z, Math.max(1.6, r * 0.78))) return false;
    if (!clearOfBuildings(x, z, r + 1.15)) return false;
    const pad = r + 5.5;
    for (let i = Math.floor((x - pad) / treeCell); i <= Math.floor((x + pad) / treeCell); i++) {
      for (let j = Math.floor((z - pad) / treeCell); j <= Math.floor((z + pad) / treeCell); j++) {
        const list = treeBins.get(`${i}:${j}`);
        if (!list) continue;
        for (let k = 0; k < list.length; k++) {
          const t = list[k];
          const minD = r + t.r;
          const dx = x - t.x, dz = z - t.z;
          if (dx * dx + dz * dz < minD * minD) return false;
        }
      }
    }
    const key = `${Math.floor(x / treeCell)}:${Math.floor(z / treeCell)}`;
    const entry = { x, z, r, key };
    if (!treeBins.has(key)) treeBins.set(key, []);
    treeBins.get(key).push(entry);
    if (!treeScopes.has(scope)) treeScopes.set(scope, []);
    treeScopes.get(scope).push(entry);
    return true;
  };
  const releaseTrees = scope => {
    const list = treeScopes.get(scope);
    if (!list) return;
    for (const entry of list) {
      const bin = treeBins.get(entry.key);
      if (bin) {
        const idx = bin.indexOf(entry);
        if (idx >= 0) bin.splice(idx, 1);
        if (!bin.length) treeBins.delete(entry.key);
      }
    }
    treeScopes.delete(scope);
  };
  return {zone, clear, remove, buildingZone, clearOfBuildings, removeBuildings, claimTree, releaseTrees};
}

export function sampleCirculationCurve(curve, spacing = 0.8) {
  const n = Math.max(1, Math.ceil(curve.getLength() / spacing));
  return Array.from({length: n + 1}, (_, i) => {
    const p = curve.getPointAt(i / n);
    return [p.x, p.z];
  });
}

export function createCampusCirculation(roads, L) {
  const circulation = createCirculation(), zone = circulation.zone('campus-roads');
  for (const road of roads.paths) {
    if (road.class === 1 || !road.curve || road.hidden) continue;
    const width = road.id === 'road:campus-ring'
      ? 2 * (RING_SURFACE_HALF_WIDTH + 0.26 + 1.35)
      : road.id === 'road:HQ-arrival'
        ? 2 * (2.02 + 0.14 + 1.19)
        : road.width;
    zone.path(sampleCirculationCurve(road.curve), width);
  }
  let walkSignature = '[]', walkRevision = 0;
  circulation.syncCampusWalks = () => {
    const walks = roads.paths.filter(p => p.class === 1 && p.curve && !p.hidden);
    const signature = JSON.stringify(walks.map(p => [p.id, p.width, p.points || p.curve.points]));
    if (signature === walkSignature) return;
    walkSignature = signature;
    walkRevision++;
    circulation.remove('campus-walks');
    const walkZone = circulation.zone('campus-walks');
    for (const p of walks) walkZone.path(sampleCirculationCurve(p.curve), p.width);
  };
  circulation.walkRevision = () => walkRevision;
  circulation.syncCampusWalks();
  const campusBldZone = circulation.buildingZone('campus-buildings');
  for (const b of L?.buildings || []) {
    if (!b) continue;
    const bx = Number.isFinite(b.x) ? b.x : b.position?.[0];
    const bz = Number.isFinite(b.z) ? b.z : b.position?.[2];
    if (!Number.isFinite(bx) || !Number.isFinite(bz)) continue;
    const grade = L?.grades?.[b.grade];
    const bw = Number(b.w || b.width || grade?.[0] || 10) + 1.4;
    const bd = Number(b.d || b.depth || grade?.[2] || 10) + 1.4;
    campusBldZone.box(bx, bz, bw, bd, Number(b.rotY || b.rotationY || b.rotation || 0));
  }
  const plan = districtPlan(L);
  if (!plan) return circulation;
  const outside = circulation.zone('district-approaches'), sidewalk = plan.template.sidewalkWidth;
  for (const road of plan.accessRoads || []) {
    outside.path(sampleCirculationCurve(accessRoadAlignment(road).curve), road.width + 2 * sidewalk);
  }
  for (const r of plan.roundabouts || []) outside.disk(...r.center, r.radius + sidewalk);
  return circulation;
}
