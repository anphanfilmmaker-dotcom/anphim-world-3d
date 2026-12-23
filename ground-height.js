/**
 * ground-height.js
 * Lightweight terrain + street + bridge surface height sampler shared by
 * camera-modes, ghibli-meadow, and player-controller without pulling in the
 * heavy player rig / GLTFLoader / auto-rig-character bundle at boot.
 */
import * as T from 'three';
import {MeshBVH, acceleratedRaycast} from './vendor/three-mesh-bvh.module.js';

export function createPlayerGroundHeight({terrain, clientDistricts, backdropLand}) {
  const {x0, z0, nx, nz, stepX, stepZ} = terrain.grid;
  const x1 = x0 + nx * stepX, z1 = z0 + nz * stepZ;
  const ray = new T.Raycaster(new T.Vector3(), new T.Vector3(0, -1, 0));
  ray.firstHitOnly = true;
  const hits = [];
  // Koi Lake arched wooden footbridge behind AN PHIM HQ (matches cozy-nature.js: POND=(0,-38.5), rotY=0.22, len=15.6, base=0.72, arch=1.24)
  // Smoothly blends the bridge landing aprons (|lz| in 7.8..10.2) into surrounding terrain so north/south ends NEVER jolt or drop!
  const KOI_CX = 0, KOI_CZ = -38.5, KOI_COS = Math.cos(0.22), KOI_SIN = Math.sin(0.22);
  let koiPondY = null;
  const koiBridgeHeight = (x, z, landY) => {
    const dx = x - KOI_CX, dz = z - KOI_CZ;
    if (dx * dx + dz * dz > 135) return null;
    const lx = dx * KOI_COS - dz * KOI_SIN;
    const lz = dx * KOI_SIN + dz * KOI_COS;
    const absZ = Math.abs(lz);
    if (Math.abs(lx) > 1.42 || absZ > 10.2) return null;
    if (koiPondY == null) koiPondY = terrain.height(KOI_CX + 13.8 * 1.18, KOI_CZ) - 0.72;
    const endY = koiPondY + 0.72 + 0.08;
    if (absZ <= 7.8) {
      const u = lz / 15.6;
      return koiPondY + 0.72 + Math.cos(u * Math.PI) * 1.24 + 0.08;
    }
    // Smooth 2.4m landing ramp blending bridge abutment seamlessly onto the north/south stepping stones & lawn
    const t = T.MathUtils.smoothstep(absZ, 7.8, 10.2);
    return Number.isFinite(landY) ? T.MathUtils.lerp(endY, landY, t) : endY;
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
    const koiY = koiBridgeHeight(x, z, out);
    if (koiY != null) out = Math.max(out ?? -Infinity, koiY);
    cache[cacheSlot].x = x; cache[cacheSlot].z = z; cache[cacheSlot].y = out;
    cacheSlot ^= 1;
    return out;
  };
}
