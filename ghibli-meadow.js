/**
 * ghibli-meadow.js
 * Sunwind / Ghibli-inspired living wildflower meadow ring centered around the active camera:
 * - Draw Call 1: 36,000+ slender arched swaying grass blades (7,200 5-blade tufts)
 * - Draw Call 2: Vivid scarlet red poppy clusters (crisp 512x512 alpha sprig texture)
 * - Draw Call 3: Delicate white chamomile daisy clusters (crisp 512x512 alpha sprig texture)
 * - Draw Call 4: Tall golden sunflowers rising above sunny meadow slopes
 * - Draw Call 5: Soaring V-formation flocks of birds high against the cumulus clouds
 *
 * Uses a snapped deterministic world grid so walking/cycling anywhere across the map keeps
 * a dense, knee-high blooming meadow underfoot with zero swimming, zero popping, and 60fps.
 */
import * as T from 'three';
import {mergeGeometries} from './vendor/BufferGeometryUtils.js';
import {SEA_LEVEL} from './world-landscape.js';
import {ghibliWind} from './ghibli-foliage.js';

const iHash = (ix, iz, salt = 0) => {
  let x = Math.imul(ix, 374761393) ^ Math.imul(iz, 668265263) ^ Math.imul(salt, 1442695041);
  x = Math.imul(x ^ (x >>> 13), 1274126177);
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
};

// Smooth low-frequency organic drift noise for natural flower patches (not uniform polka dots)
const patchNoise = (x, z) => {
  const s = 0.085;
  return (
    Math.sin(x * s + Math.cos(z * s * 0.85) * 1.6) * 0.5 +
    Math.cos(z * s * 1.15 - Math.sin(x * s * 0.7) * 1.4) * 0.5
  ) * 0.5 + 0.5;
};

/** 512x512 crisp painted scarlet poppy sprig cluster (matches Sunwind's red meadow poppies). */
function createPoppyTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, 512, 512);

  // Slender green stems & feathery leaves
  const stems = [
    [248, 505, 160, 290, 128, 148],
    [256, 505, 250, 270, 258, 96],
    [264, 505, 345, 305, 386, 166],
    [252, 505, 205, 340, 194, 224],
    [260, 505, 315, 355, 336, 252]
  ];
  ctx.strokeStyle = '#3b6b28';
  ctx.lineWidth = 7;
  ctx.lineCap = 'round';
  for (const [x0, y0, cx, cy, x1, y1] of stems) {
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.quadraticCurveTo(cx, cy, x1, y1);
    ctx.stroke();
  }
  // Base grass blades framing the stems
  ctx.strokeStyle = '#4c8031';
  ctx.lineWidth = 9;
  for (let i = 0; i < 9; i++) {
    const bx = 175 + i * 20;
    const tx = bx + (i - 4) * 26;
    const ty = 285 + Math.abs(i - 4) * 24;
    ctx.beginPath();
    ctx.moveTo(bx, 508);
    ctx.quadraticCurveTo((bx + tx) * 0.5, 410, tx, ty);
    ctx.stroke();
  }

  // Vivid crimson-scarlet poppy blooms with silky petals & dark velvet cores
  const drawPoppy = (x, y, r, tilt) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(tilt);
    const petals = [
      [-r * 0.42, -r * 0.25, r * 0.62, r * 0.50, -0.4, '#c91c14'],
      [ r * 0.42, -r * 0.25, r * 0.62, r * 0.50,  0.4, '#e02418'],
      [-r * 0.36,  r * 0.26, r * 0.58, r * 0.46,  0.3, '#f03422'],
      [ r * 0.36,  r * 0.26, r * 0.58, r * 0.46, -0.3, '#ff482a'],
      [ 0,        -r * 0.40, r * 0.55, r * 0.42,  0.0, '#ff5432']
    ];
    for (const [px, py, rx, ry, rot, col] of petals) {
      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(rot);
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    // Dark velvet poppy center + tiny pale stamen dots
    ctx.fillStyle = '#1e100d';
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.28, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#472a1c';
    ctx.beginPath();
    ctx.arc(-r * 0.05, -r * 0.05, r * 0.13, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  };

  drawPoppy(128, 146, 54, -0.25);
  drawPoppy(258, 96, 62, 0.12);
  drawPoppy(386, 166, 50, 0.3);
  drawPoppy(194, 224, 42, -0.15);
  drawPoppy(336, 252, 38, 0.22);

  const tex = new T.CanvasTexture(c);
  tex.colorSpace = T.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** 512x512 crisp painted white chamomile daisy & tiny meadow wildflower spray. */
function createDaisyTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, 512, 512);

  const blooms = [
    [118, 198, 30], [176, 148, 34], [248, 118, 38], [326, 152, 33], [392, 204, 28],
    [152, 272, 26], [228, 226, 30], [306, 240, 28], [362, 288, 24],
    [206, 308, 22], [282, 316, 22]
  ];
  ctx.strokeStyle = '#43752d';
  ctx.lineWidth = 5;
  ctx.lineCap = 'round';
  for (const [bx, by] of blooms) {
    ctx.beginPath();
    ctx.moveTo(256 + (bx - 256) * 0.22, 508);
    ctx.quadraticCurveTo(256 + (bx - 256) * 0.65, (by + 508) * 0.55, bx, by);
    ctx.stroke();
  }
  // Fine meadow grass spikes around base
  ctx.strokeStyle = '#568a36';
  ctx.lineWidth = 7;
  for (let i = 0; i < 8; i++) {
    const bx = 175 + i * 22;
    ctx.beginPath();
    ctx.moveTo(bx, 508);
    ctx.quadraticCurveTo(bx + (i - 3.5) * 14, 395, bx + (i - 3.5) * 28, 300 + (i % 3) * 28);
    ctx.stroke();
  }

  // Crisp dainty white daisy blossoms with sunny yellow cores
  for (const [bx, by, r] of blooms) {
    ctx.save();
    ctx.translate(bx, by);
    for (let p = 0; p < 10; p++) {
      const a = (p / 10) * Math.PI * 2;
      ctx.save();
      ctx.rotate(a);
      ctx.fillStyle = p % 2 === 0 ? '#ffffff' : '#f7f3e6';
      ctx.beginPath();
      ctx.ellipse(r * 0.56, 0, r * 0.44, r * 0.18, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    ctx.fillStyle = '#f2be22';
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.26, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  const tex = new T.CanvasTexture(c);
  tex.colorSpace = T.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** 512x512 lush golden sunflower stem & double-ring petals. */
function createSunflowerTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, 512, 512);

  // Sturdy leafy stalk
  ctx.strokeStyle = '#366b28';
  ctx.lineWidth = 18;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(256, 506);
  ctx.quadraticCurveTo(244, 330, 256, 152);
  ctx.stroke();
  // Broad heart-shaped sunflower leaves
  const leaf = (x, y, rx, ry, rot, col) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot);
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  };
  leaf(186, 360, 72, 34, -0.45, '#417c2f');
  leaf(326, 326, 68, 32, 0.42, '#4d8d36');
  leaf(198, 254, 54, 26, -0.35, '#54963b');
  leaf(314, 240, 50, 24, 0.35, '#468232');

  // Double ring of vibrant sunlit golden petals
  const cx = 256, cy = 148;
  for (let ring = 0; ring < 2; ring++) {
    const count = 18;
    const rad = ring === 0 ? 74 : 62;
    for (let p = 0; p < count; p++) {
      const a = (p / count) * Math.PI * 2 + ring * 0.17;
      ctx.save();
      ctx.translate(cx + Math.cos(a) * rad, cy + Math.sin(a) * rad);
      ctx.rotate(a);
      ctx.fillStyle = ring === 0 ? '#f0a60c' : (p % 2 === 0 ? '#ffd52e' : '#ffbf18');
      ctx.beginPath();
      ctx.ellipse(0, 0, 44, 15, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }
  // Textured dark brown seed center
  ctx.fillStyle = '#3d210d';
  ctx.beginPath();
  ctx.arc(cx, cy, 48, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#5f3616';
  ctx.beginPath();
  ctx.arc(cx - 6, cy - 6, 26, 0, Math.PI * 2);
  ctx.fill();

  const tex = new T.CanvasTexture(c);
  tex.colorSpace = T.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Builds a lean 5-blade curved grass tuft (20 tris vs 42 tris — 52% lighter, equally lush!) matching olive ground. */
function buildGrassTuftGeo() {
  const blades = [];
  // Matches terrain.js olive-meadow sRGB (~#729248) at the root so blades blend seamlessly into the ground!
  const baseCol = new T.Color(0x6d8b44);
  const midCol = new T.Color(0x7e9e4c);
  const tipCol = new T.Color(0xadc55c);
  const tmp = new T.Color();

  for (let b = 0; b < 5; b++) {
    const a = (b / 5) * Math.PI * 2 + (b % 2) * 0.42;
    const rad = 0.08 + (b % 3) * 0.09;
    const ox = Math.cos(a) * rad;
    const oz = Math.sin(a) * rad;
    const h = 0.48 + (b % 3) * 0.14;
    const w = 0.044 + (b % 2) * 0.012;
    const lean = 0.16 + (b % 3) * 0.07;

    // 2-segment curved blade (4 triangles, smooth arch, half the GPU vertex load!)
    const segs = 2;
    const pos = [];
    const col = [];
    const norm = [];
    const idx = [];
    const ca = Math.cos(a), sa = Math.sin(a);
    // Blade tangent across width
    const tx = -sa, tz = ca;

    for (let s = 0; s <= segs; s++) {
      const t = s / segs;
      const bw = w * (1 - t * 0.88);
      const bend = t * t * lean;
      const py = t * h;
      const px = ox + ca * bend;
      const pz = oz + sa * bend;

      if (t < 0.45) tmp.lerpColors(baseCol, midCol, t / 0.45);
      else tmp.lerpColors(midCol, tipCol, (t - 0.45) / 0.55);

      // Left & right vertex of blade strip
      pos.push(px - tx * bw, py, pz - tz * bw);
      pos.push(px + tx * bw, py, pz + tz * bw);
      col.push(tmp.r, tmp.g, tmp.b, tmp.r, tmp.g, tmp.b);
      // Upward-biased normal for lush sunlit meadow lighting
      norm.push(ca * 0.25, 0.96, sa * 0.25, ca * 0.25, 0.96, sa * 0.25);

      if (s < segs) {
        const r0 = s * 2, r1 = r0 + 2;
        idx.push(r0, r0 + 1, r1, r0 + 1, r1 + 1, r1);
      }
    }
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new T.Float32BufferAttribute(col, 3));
    g.setAttribute('normal', new T.Float32BufferAttribute(norm, 3));
    g.setIndex(idx);
    const ng = g.toNonIndexed();
    g.dispose();
    blades.push(ng);
  }
  const merged = mergeGeometries(blades, false);
  blades.forEach(g => g.dispose());
  return merged;
}

/** Crossed 2-plane botanical sprig geometry (anchored at ground y=0). */
function buildCrossedCardGeo(w, h) {
  const p1 = new T.PlaneGeometry(w, h);
  p1.translate(0, h * 0.48, 0);
  const p2 = new T.PlaneGeometry(w, h);
  p2.rotateY(Math.PI / 2);
  p2.translate(0, h * 0.48, 0);
  const merged = mergeGeometries([p1, p2], false);
  p1.dispose();
  p2.dispose();
  // Tilt normals upward so flowers catch bright sky/sunlight evenly from all angles
  const norm = merged.attributes.normal;
  for (let i = 0; i < norm.count; i++) norm.setXYZ(i, 0, 1, 0);
  return merged;
}

function attachMeadowWind(mat, amp = 0.24, hasBacklit = true) {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = ghibliWind.uTime;
    shader.uniforms.uSunDir = ghibliWind.uSunDir;
    shader.vertexShader = 'uniform float uTime;\nvarying vec3 vMWPos;\nvarying float vTipH;\n' + shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
       vTipH = clamp(position.y, 0.0, 1.8);
       #ifdef USE_INSTANCING
         vec2 wp = vec2(instanceMatrix[3].x, instanceMatrix[3].z);
         // Sweeping Ghibli wind gust wave traveling across the meadow
         float gust = sin(wp.x * 0.14 + wp.y * 0.09 - uTime * 2.15) * 0.65
                    + sin(wp.x * 0.31 - wp.y * 0.24 + uTime * 3.2) * 0.35;
         float bend = vTipH * vTipH * ${amp.toFixed(4)};
         transformed.x += (0.35 + gust) * bend;
         transformed.z += (0.20 + gust * 0.7) * bend;
       #endif`
    );
    shader.vertexShader = shader.vertexShader.replace(
      '#include <worldpos_vertex>',
      '#include <worldpos_vertex>\n vMWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;'
    );
    if (hasBacklit) {
      shader.fragmentShader = 'uniform vec3 uSunDir;\nvarying vec3 vMWPos;\nvarying float vTipH;\n' + shader.fragmentShader;
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <dithering_fragment>',
        `vec3 vDir = normalize(cameraPosition - vMWPos);
         float rim = pow(clamp(dot(-vDir, normalize(uSunDir)), 0.0, 1.0), 2.5);
         gl_FragColor.rgb += diffuseColor.rgb * vec3(0.45, 0.50, 0.15) * rim * clamp(vTipH, 0.0, 1.0) * 0.45;
         #include <dithering_fragment>`
      );
    }
  };
  return mat;
}

export function createGhibliMeadow({scene, terrain, L, circulation, clientDistricts, backdropLand, getGroundHeight}) {
  const root = new T.Group();
  root.name = 'ghibli-meadow-layer';
  scene.add(root);

  // Spatial exclusion pads: exact building footprints (tight 0.65m margin so nearby lawns stay lush!)
  const pads = (L.buildings || []).map(b => {
    const g = L.grades?.[b.grade] || [12, 8, 12];
    return {x: b.position[0], z: b.position[2], hx: g[0] / 2 + 0.65, hz: g[2] / 2 + 0.65};
  });
  if (L.schedule?.position) {
    pads.push({x: L.schedule.position[0], z: L.schedule.position[2], hx: 4.4, hz: 4.4});
  }
  const POND = {x: 0, z: -38, rx: 9.0, rz: 5.4};

  // Precompute access road polylines for fast clearance check outside the campus ring
  const accessSegs = [];
  for (const r of L.expansion?.clientDistricts?.accessRoads || []) {
    const hw = (r.width || 6) * 0.5 + 3.2;
    const pts = r.points || [];
    for (let i = 1; i < pts.length; i++) {
      accessSegs.push({ax: pts[i - 1][0], az: pts[i - 1][1], bx: pts[i][0], bz: pts[i][1], hw});
    }
  }

  const nearAccess = (x, z) => {
    for (let i = 0; i < accessSegs.length; i++) {
      const s = accessSegs[i];
      const dx = s.bx - s.ax, dz = s.bz - s.az;
      const len2 = dx * dx + dz * dz || 1;
      const t = Math.max(0, Math.min(1, ((x - s.ax) * dx + (z - s.az) * dz) / len2));
      const d2 = (x - (s.ax + dx * t)) ** 2 + (z - (s.az + dz * t)) ** 2;
      if (d2 < s.hw * s.hw) return true;
    }
    return false;
  };

  const inBuilding = (x, z) => {
    for (let i = 0; i < pads.length; i++) {
      const p = pads[i];
      if (Math.abs(x - p.x) < p.hx && Math.abs(z - p.z) < p.hz) return true;
    }
    // Keep only the actual HQ arrival stairs cleanly paved (NOT the surrounding green front lawns or roundabout island!)
    if (Math.abs(x) < 3.4 && z > 9.5 && z < 15.8) return true;
    return false;
  };

  const {x0, z0, nx, nz, stepX, stepZ} = terrain.grid;
  const x1 = x0 + nx * stepX, z1 = z0 + nz * stepZ;
  const matCol = terrain.materials?.[0]?.color || new T.Color('#6fa659');
  const baseColArr = terrain.baseColorArray;
  const worldApi = terrain.world;

  // Check if the rendered ground color at (x, z) is actually green grass (strictly excludes beach sand, snow, red canyon & gray plazas!)
  const isGreenGround = (x, z, y) => {
    // 1. Exclude coastal & river beach sand rim (terrain.js paints warm sand up to ~SEA_LEVEL + 0.95)
    if (y < SEA_LEVEL + 1.10) return false;
    if (worldApi?.onBeach?.(x, z, y)) return false;
    // 2. Check exact painted terrain vertex color inside the fine grid
    if (baseColArr && x >= x0 && x <= x1 && z >= z0 && z <= z1) {
      const ci = Math.min(nx, Math.max(0, Math.round((x - x0) / stepX)));
      const cj = Math.min(nz, Math.max(0, Math.round((z - z0) / stepZ)));
      const idx = (cj * (nx + 1) + ci) * 3;
      const r = baseColArr[idx] * matCol.r;
      const g = baseColArr[idx + 1] * matCol.g;
      const b = baseColArr[idx + 2] * matCol.b;
      // Golden sand has r >= g, snow has b >= g & high lum, red canyon has r > g, gray plaza has r ~= g ~= b
      if (g < r + 0.032 || g < b + 0.055) return false;
    } else if (worldApi?.growth) {
      // Outside the fine grid: check biome directly
      const gr = worldApi.growth(x, z);
      if (gr && (gr.biome === 'tropical-beach' || gr.biome === 'snow-mountain' || gr.biome === 'red-canyon' || gr.biome === 'film-set')) {
        return false;
      }
    }
    return true;
  };

  const sampleY = (x, z) => {
    if (x >= x0 && x <= x1 && z >= z0 && z <= z1) return terrain.height(x, z);
    return getGroundHeight ? getGroundHeight(x, z) : terrain.designHeight(x, z);
  };

  const canGrow = (x, z) => {
    // Koi pond exclusion
    const pdx = (x - POND.x) / POND.rx, pdz = (z - POND.z) / POND.rz;
    if (pdx * pdx + pdz * pdz < 1) return null;
    if (inBuilding(x, z)) return null;
    if (circulation && !circulation.clear(x, z, 0.82)) return null;
    if (nearAccess(x, z)) return null;
    const y = sampleY(x, z);
    if (!Number.isFinite(y) || y < SEA_LEVEL + 1.10) return null;
    // Strictly allow grass ONLY on green meadow/lawn terrain (ZERO grass on beach sand, snow, red canyon, or plazas!)
    if (!isGreenGround(x, z, y)) return null;
    // Fast O(1) math road/pad clearance (NEVER call raycast streetSurfaceHeight inside 8,000-cell loop — eliminates 1s stutter!)
    if (worldApi?.onRoad?.(x, z, 2.2)) return null;
    if (worldApi?.onPad?.(x, z, 1.0)) return null;
    return y;
  };

  // ---- Draw Call 1: Dense Multi-Blade Swinging Grass ----
  const MAX_GRASS = 7600;
  const grassGeo = buildGrassTuftGeo();
  const grassMat = attachMeadowWind(new T.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.90,
    metalness: 0.0,
    side: T.DoubleSide
  }), 0.22, true);
  const grassMesh = new T.InstancedMesh(grassGeo, grassMat, MAX_GRASS);
  grassMesh.name = 'ghibli-meadow-grass';
  grassMesh.castShadow = false;
  grassMesh.receiveShadow = true;
  grassMesh.frustumCulled = false;
  grassMesh.count = 0;
  root.add(grassMesh);

  // ---- Draw Call 2: Vivid Scarlet Red Poppies ----
  const MAX_POPPIES = 2600;
  const poppyGeo = buildCrossedCardGeo(0.92, 0.96);
  const poppyMat = attachMeadowWind(new T.MeshStandardMaterial({
    map: createPoppyTexture(),
    alphaTest: 0.44,
    side: T.DoubleSide,
    roughness: 0.78
  }), 0.28, true);
  const poppyMesh = new T.InstancedMesh(poppyGeo, poppyMat, MAX_POPPIES);
  poppyMesh.name = 'ghibli-meadow-poppies';
  poppyMesh.castShadow = false;
  poppyMesh.receiveShadow = true;
  poppyMesh.frustumCulled = false;
  poppyMesh.count = 0;
  root.add(poppyMesh);

  // ---- Draw Call 3: Delicate White Daisies ----
  const MAX_DAISIES = 2600;
  const daisyGeo = buildCrossedCardGeo(0.88, 0.86);
  const daisyMat = attachMeadowWind(new T.MeshStandardMaterial({
    map: createDaisyTexture(),
    alphaTest: 0.44,
    side: T.DoubleSide,
    roughness: 0.78
  }), 0.26, true);
  const daisyMesh = new T.InstancedMesh(daisyGeo, daisyMat, MAX_DAISIES);
  daisyMesh.name = 'ghibli-meadow-daisies';
  daisyMesh.castShadow = false;
  daisyMesh.receiveShadow = true;
  daisyMesh.frustumCulled = false;
  daisyMesh.count = 0;
  root.add(daisyMesh);

  // ---- Draw Call 4: Tall Golden Sunflowers ----
  const MAX_SUNFLOWERS = 420;
  const sfGeo = buildCrossedCardGeo(1.15, 1.65);
  const sfMat = attachMeadowWind(new T.MeshStandardMaterial({
    map: createSunflowerTexture(),
    alphaTest: 0.44,
    side: T.DoubleSide,
    roughness: 0.76
  }), 0.16, true);
  const sfMesh = new T.InstancedMesh(sfGeo, sfMat, MAX_SUNFLOWERS);
  sfMesh.name = 'ghibli-meadow-sunflowers';
  sfMesh.castShadow = false;
  sfMesh.receiveShadow = true;
  sfMesh.frustumCulled = false;
  sfMesh.count = 0;
  root.add(sfMesh);

  // ---- Draw Call 5: Soaring V-Flock Birds High Against the Cumulus Clouds ----
  const BIRD_COUNT = 16;
  const bw = new T.BufferGeometry();
  // Tapered graceful gull-wing V silhouette (2 wings)
  bw.setAttribute('position', new T.Float32BufferAttribute([
    0, 0, 0.25,  -0.95, 0.12, -0.18,  0, 0, -0.22,
    0, 0, 0.25,   0, 0, -0.22,        0.95, 0.12, -0.18
  ], 3));
  bw.computeVertexNormals();
  const birdMat = new T.MeshBasicMaterial({color: 0x263648, side: T.DoubleSide});
  const birdMesh = new T.InstancedMesh(bw, birdMat, BIRD_COUNT);
  birdMesh.name = 'ghibli-sky-birds';
  birdMesh.frustumCulled = false;
  birdMesh.visible = false; // Disabled dark silhouettes: restored original white gliding campus birds in cozy-nature.js
  root.add(birdMesh);

  const dummy = new T.Object3D();
  const tintCol = new T.Color();
  // Subtle near-white sunlight tints so grass root vertex color NEVER double-darkens to black!
  const grassTints = [0xf2f5e6, 0xebf0dc, 0xfaf7e6, 0xe4ecd4, 0xffffff].map(h => new T.Color(h));

  let lastCx = Infinity, lastCz = Infinity, lastPersp = null;

  // Curated decorative flower gardens ONLY (all other lawns & roadsides stay clean, uncluttered green grass!)
  const FLOWER_ZONES = [
    {x: 0,   z: -38, rx: 14, rz: 9.5, kind: 'garden'},    // HQ Backyard Koi Pond Garden
    {x: -35, z: -40, rx: 10, rz: 8.5, kind: 'garden'},    // Northwest Sakura Pocket Park
    {x: -20, z: 32,  rx: 6.5, rz: 4.5, kind: 'garden'},   // Left Gate Decorative Bed
    {x: 20,  z: 32,  rx: 6.5, rz: 4.5, kind: 'garden'},   // Right Gate Decorative Bed
    {x: 175, z: 18,  rx: 48, rz: 42,  kind: 'meadow'},    // East Island Flower Hills (9KOLOR / VistaX)
    {x: 0,   z: 78,  rx: 68, rz: 14,  kind: 'sunflower'}  // South Riverbank Sunflower & Wildflower Promenade
  ];
  const flowerZoneAt = (x, z) => {
    for (let i = 0; i < FLOWER_ZONES.length; i++) {
      const fz = FLOWER_ZONES[i];
      const dx = (x - fz.x) / fz.rx, dz = (z - fz.z) / fz.rz;
      if (dx * dx + dz * dz <= 1.0) return fz.kind;
    }
    return null;
  };
  const insideCampusRing = (x, z) => Math.abs(x) < 55 && z > -55 && z < 44;

  function rebuildAround(cx, cz, isPerspective) {
    lastCx = cx;
    lastCz = cz;
    lastPersp = isPerspective;

    // Clean, natural swaying grass everywhere; curated flowers ONLY in decorative zones!
    const step = isPerspective ? 0.88 : 1.75;
    const radius = isPerspective ? 38 : 66;
    const gx0 = Math.floor((cx - radius) / step);
    const gx1 = Math.ceil((cx + radius) / step);
    const gz0 = Math.floor((cz - radius) / step);
    const gz1 = Math.ceil((cz + radius) / step);

    let gCount = 0, pCount = 0, dCount = 0, sCount = 0;
    const r2Max = radius * radius;

    for (let gx = gx0; gx <= gx1; gx++) {
      for (let gz = gz0; gz <= gz1; gz++) {
        const jx = (iHash(gx, gz, 1) - 0.5) * step * 0.9;
        const jz = (iHash(gx, gz, 2) - 0.5) * step * 0.9;
        const wx = gx * step + jx;
        const wz = gz * step + jz;
        const dist2 = (wx - cx) * (wx - cx) + (wz - cz) * (wz - cz);
        if (dist2 > r2Max) continue;

        const distFrac = Math.sqrt(dist2) / radius;
        const edgeScale = 1 - Math.max(0, (distFrac - 0.72) / 0.28);
        if (edgeScale <= 0.08) continue;

        const y = canGrow(wx, wz);
        if (y == null) continue;

        const inCampus = insideCampusRing(wx, wz);
        // Trim manicured park lawn inside Campus; natural soft meadow grass on outer hills
        const baseHeight = isPerspective ? (inCampus ? 0.44 : 0.72) : 0.34;

        // 1. Clean natural swaying grass clump
        if (gCount < MAX_GRASS) {
          const scXZ = (0.80 + iHash(gx, gz, 3) * 0.65) * edgeScale;
          const scY = (0.72 + iHash(gx, gz, 4) * 0.58) * baseHeight * edgeScale;
          dummy.position.set(wx, y - 0.05, wz);
          dummy.rotation.set(0, iHash(gx, gz, 5) * Math.PI * 2, 0);
          dummy.scale.set(scXZ, scY, scXZ);
          dummy.updateMatrix();
          grassMesh.setMatrixAt(gCount, dummy.matrix);
          tintCol.copy(grassTints[Math.floor(iHash(gx, gz, 6) * grassTints.length)]);
          grassMesh.setColorAt(gCount, tintCol);
          gCount++;
        }

        // 2. Curated flowers ONLY inside designated decorative flower gardens & flower hills
        const fZone = flowerZoneAt(wx, wz);
        if (!fZone) continue;

        const pDrift = patchNoise(wx, wz);
        const microClump = patchNoise(wx * 2.2 + 17.0, wz * 2.2 - 11.0);
        const flowerVal = pDrift * 0.65 + microClump * 0.35;
        const rPick = iHash(gx, gz, 7);

        if (pCount < MAX_POPPIES && flowerVal > 0.42 && rPick < (isPerspective ? 0.22 : 0.12)) {
          const fsc = (0.52 + iHash(gx, gz, 8) * 0.42) * (isPerspective ? 1.0 : 0.55) * edgeScale;
          dummy.position.set(wx + 0.16, y - 0.04, wz - 0.12);
          dummy.rotation.set(0, iHash(gx, gz, 9) * Math.PI * 2, 0);
          dummy.scale.set(fsc, fsc, fsc);
          dummy.updateMatrix();
          poppyMesh.setMatrixAt(pCount++, dummy.matrix);
        } else if (dCount < MAX_DAISIES && flowerVal > 0.32 && rPick > (isPerspective ? 0.72 : 0.84)) {
          const fsc = (0.50 + iHash(gx, gz, 10) * 0.40) * (isPerspective ? 1.0 : 0.54) * edgeScale;
          dummy.position.set(wx - 0.14, y - 0.04, wz + 0.14);
          dummy.rotation.set(0, iHash(gx, gz, 11) * Math.PI * 2, 0);
          dummy.scale.set(fsc, fsc, fsc);
          dummy.updateMatrix();
          daisyMesh.setMatrixAt(dCount++, dummy.matrix);
        }

        // 3. Sunflowers ONLY in dedicated sunflower/meadow decorative zones (East Island Flower Hills & South Riverbank)
        if (sCount < MAX_SUNFLOWERS && (fZone === 'sunflower' || fZone === 'meadow') && pDrift > 0.54 && iHash(gx, gz, 12) < (isPerspective ? 0.09 : 0.05)) {
          const ssc = (0.72 + iHash(gx, gz, 13) * 0.45) * (isPerspective ? 1.0 : 0.62) * edgeScale;
          dummy.position.set(wx, y - 0.05, wz);
          dummy.rotation.set(0, iHash(gx, gz, 14) * Math.PI * 2, 0);
          dummy.scale.set(ssc, ssc, ssc);
          dummy.updateMatrix();
          sfMesh.setMatrixAt(sCount++, dummy.matrix);
        }
      }
    }

    grassMesh.count = gCount;
    poppyMesh.count = pCount;
    daisyMesh.count = dCount;
    sfMesh.count = sCount;
    grassMesh.instanceMatrix.needsUpdate = true;
    if (grassMesh.instanceColor) grassMesh.instanceColor.needsUpdate = true;
    poppyMesh.instanceMatrix.needsUpdate = true;
    daisyMesh.instanceMatrix.needsUpdate = true;
    sfMesh.instanceMatrix.needsUpdate = true;
  }

  function tick(t, activeCam, isPerspective, hidden = false) {
    root.visible = !hidden;
    if (hidden) return;
    ghibliWind.uTime.value = t;

    // Anchor meadow ring ahead of perspective camera, or at ground look-point in Pan/Orbit so grass follows anywhere!
    let cx = 0, cz = 0;
    if (activeCam) {
      const fwd = new T.Vector3();
      activeCam.getWorldDirection(fwd);
      if (isPerspective) {
        cx = activeCam.position.x + fwd.x * 16;
        cz = activeCam.position.z + fwd.z * 16;
      } else if (fwd.y < -0.05) {
        const tHit = (4.0 - activeCam.position.y) / fwd.y;
        cx = activeCam.position.x + fwd.x * tHit;
        cz = activeCam.position.z + fwd.z * tHit;
      }
    }
    if (lastPersp !== isPerspective || Math.hypot(cx - lastCx, cz - lastCz) > 6.5) {
      rebuildAround(cx, cz, isPerspective);
    }
  }

  return {root, tick, rebuildAround};
}
