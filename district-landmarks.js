/**
 * district-landmarks.js
 * The landmark of a district, the thing it is known by from across the map: a lodge on the summit, a row of
 * letters on the hill, a club on the lagoon. Each one is listed on its slot in physical-topology.json
 * (`landmarks`: kind, `at` [x, z] in the world, `turn` in degrees), stands on the ground as it is and changes
 * none of it, so no district, client or project is named here. The boats on the sea are listed the same way.
 */
import * as T from 'three';
import {mergeVertices, mergeGeometries} from './vendor/BufferGeometryUtils.js';
import {batchStaticGroup} from './batch-static.js';
import {SEA_LEVEL} from './world-landscape.js';
import {createBoatWakeMaterialTSL, createBoatWakeSystemTSL} from './tsl-shaders/tsl-water.js';
import {createBotanicalFlowerBed} from './ghibli-meadow.js';
import {getSunwindDirtMaterials, getGhibliCottageMaterials, createSunwindDirtTrailMesh} from './sunwind-craft.js';
import {LANDMARK_KIND_TO_AMENITY_ID, createEditableBatch, hasSavedAmenityConfig, applySavedAmenityConfig, registerOutdoorStudioLights} from './outdoor-amenities.js';

/** How far around `at` a landmark keeps the wild trees away. */
const LANDMARK_REACH = {'alpine-lodge': 13, 'hill-sign': 5, lookout: 7, 'lagoon-club': 15, beach: 20, 'flower-hill': 17, 'rock-arch': 11};

/** The ground a landmark keeps free of trees: [x, z, radius] round it and, every 2 m, along its path. */
export function landmarkClearings(mark) {
  const reach = LANDMARK_REACH[mark.kind] || 0, out = mark.at ? [[mark.at[0], mark.at[1], reach]] : [], path = mark.path || [];
  // A landmark with a place of its own is reached by a footpath; one without is as long as its path.
  const r = mark.at ? 2.5 : reach;
  for (let i = 0; i < path.length - 1; i++) {
    const [ax, az] = path[i], [bx, bz] = path[i + 1], n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 2));
    for (let k = i ? 1 : 0; k <= n; k++) out.push([ax + (bx - ax) * k / n, az + (bz - az) * k / n, r]);
  }
  return out;
}

const seeded = text => {
  let s = 2166136261;
  for (const ch of String(text)) s = Math.imul(s ^ ch.charCodeAt(0), 16777619);
  return () => {
    s = Math.imul(s ^ (s >>> 15), 2246822507) ^ Math.imul(s ^ (s >>> 13), 3266489909);
    return ((s ^= s >>> 16) >>> 0) / 4294967296;
  };
};

export function createLandmarks({batch, mat, M, signTexture, plantTrees, ground, circulation, lampHead, editable = false}) {
  const wood = mat(0x8a5a3c), darkWood = mat(0x4a3428), deck = mat(0xb98a5a), white = mat(0xf7f4ec), straw = mat(0xcaa560), sand = mat(0xf0deb0);
  const sail = mat(0xfffdf8, {side: T.DoubleSide, roughness: 0.62}), stripes = [0xf2545b, 0xffffff, 0xf7b32b, 0x2bb3c0];

  /** Smoothly sculpted organic rock geometry (ZERO faceted low-poly dodecahedron dice!). */
  function sculptedRock(r, sx = 1.1, sy = 0.72, sz = 0.95, seed = 1.7) {
    const geo = mergeVertices(new T.IcosahedronGeometry(r, 2));
    const p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      let x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      const nx = x / (r || 1), ny = y / (r || 1), nz = z / (r || 1);
      const lump = 1.0
        + 0.14 * Math.sin(nx * 3.1 + ny * 2.3 + seed)
        + 0.10 * Math.cos(nz * 3.6 - nx * 2.1 + seed * 1.7)
        + 0.06 * Math.sin((nx + nz) * 5.2 + ny * 3.4 - seed);
      x *= sx * lump;
      z *= sz * lump;
      y *= sy * lump * (ny < 0 ? 0.52 : 0.96);
      p.setXYZ(i, x, y, z);
    }
    geo.computeVertexNormals();
    return geo;
  }

  /** Real CC0 Photogrammetry weathered Utah red-sandstone material (matches F35Story mesas seamlessly — zero Play-Doh look!). */
  const canyonArchMat = mat(0xc47b4e, {roughness: 0.94, metalness: 0.02});
  if (typeof document !== 'undefined') {
    const tl = new T.TextureLoader();
    const rockDiffTex = tl.load('./assets/textures/terrain/pbr_rock_diff.jpg', t => {
      t.wrapS = t.wrapT = T.RepeatWrapping;
      t.colorSpace = T.SRGBColorSpace;
      t.anisotropy = 4;
      t.repeat.set(3.2, 2.4);
      t.needsUpdate = true;
      window.requestRender?.();
    });
    const rockNorTex = tl.load('./assets/textures/terrain/pbr_rock_nor.jpg', t => {
      t.wrapS = t.wrapT = T.RepeatWrapping;
      t.colorSpace = T.NoColorSpace;
      t.anisotropy = 4;
      t.repeat.set(3.2, 2.4);
      t.needsUpdate = true;
      window.requestRender?.();
    });
    rockDiffTex.wrapS = rockDiffTex.wrapT = T.RepeatWrapping;
    rockDiffTex.repeat.set(3.2, 2.4);
    rockNorTex.wrapS = rockNorTex.wrapT = T.RepeatWrapping;
    rockNorTex.repeat.set(3.2, 2.4);
    canyonArchMat.map = rockDiffTex;
    canyonArchMat.normalMap = rockNorTex;
    canyonArchMat.normalScale = new T.Vector2(1.35, 1.35);
    canyonArchMat.color.setHex(0xe5a474);
  }

  /** A group standing on the ground at the landmark's place, +z turned to `turn`; `gy` is the ground under a point of it. */
  function site(mark) {
    const [x, z] = mark.at, turn = T.MathUtils.degToRad(mark.turn || 0), cos = Math.cos(turn), sin = Math.sin(turn), y = ground(x, z);
    const amenityId = LANDMARK_KIND_TO_AMENITY_ID[mark.kind] || null;
    const useEditable = Boolean(editable || (amenityId && hasSavedAmenityConfig(amenityId)));
    const g = new T.Group(), b = useEditable ? createEditableBatch() : batch(), lamps = [];
    g.userData.landmarkSiteRoot = true;
    g.position.set(x, y, z);
    g.rotation.y = turn;
    const world = (lx, lz) => [x + lx * cos + lz * sin, z - lx * sin + lz * cos];
    const free = (lx, lz, r) => !circulation || circulation.clear(...world(lx, lz), r);
    const local = (wx, wz) => [(wx - x) * cos - (wz - z) * sin, (wx - x) * sin + (wz - z) * cos];
    const gy = (lx, lz) => ground(...world(lx, lz)) - y;
    const finish = () => {
      b.build(g);
      if (lamps.length) {
        if (useEditable) {
          // Emit each lamp head as an individual selectable/deletable Mesh so Studio & saved JSONs can edit or delete them 1:1!
          lamps.forEach(([lx, ly, lz], i) => {
            const head = new T.Mesh(lampHead, M.lampHead);
            head.position.set(lx, ly, lz);
            head.name = `district-lamp-head-${i}`;
            g.add(head);
          });
        } else {
          const heads = new T.InstancedMesh(lampHead, M.lampHead, lamps.length), m = new T.Matrix4();
          lamps.forEach(([lx, ly, lz], i) => heads.setMatrixAt(i, m.makeTranslation(lx, ly, lz)));
          heads.name = 'district-lamp-heads';
          g.add(heads);
        }
      }
      return g;
    };
    /** A lamp on a pole, `h` above the ground at its foot. */
    const lamp = (lx, lz, h = 3.4, base = gy(lx, lz)) => {
      // Editable landmarks (Studio or Campus with saved Studio config) MUST keep exact 1:1 pole & partId parity!
      if (!useEditable && !free(lx, lz, 0.14)) return;
      b.box(M.pole, 0.12, h, 0.12, lx, base, lz);
      lamps.push([lx, base + h + 0.06, lz]);
    };
    return {g, b, y, gy, world, local, lamp, finish, sea: SEA_LEVEL - y};
  }

  /** A bar between two points. */
  function beam(b, material, a, c, thick = 0.1) {
    const from = new T.Vector3(...a), to = new T.Vector3(...c), len = from.distanceTo(to);
    const geo = new T.BoxGeometry(len, thick, thick);
    geo.applyQuaternion(new T.Quaternion().setFromUnitVectors(new T.Vector3(1, 0, 0), to.clone().sub(from).normalize()));
    b.solid(material, geo, (a[0] + c[0]) / 2, (a[1] + c[1]) / 2, (a[2] + c[2]) / 2);
  }
  /** A gable roof, ridge along x: `w` long, `d` across, `h` high, its eaves at y. */
  function gable(b, material, w, d, h, x, y, z, ry = 0) {
    const s = new T.Shape();
    s.moveTo(-d / 2, 0);
    s.lineTo(d / 2, 0);
    s.lineTo(0, h);
    const geo = new T.ExtrudeGeometry(s, {depth: w, bevelEnabled: false}).translate(0, 0, -w / 2).rotateY(Math.PI / 2 + ry);
    b.solid(material, geo, x, y, z);
  }
  function umbrella(b, colour, x, y, z, r = 1.55) {
    b.solid(M.pole, new T.CylinderGeometry(0.045, 0.055, 2.35, 10), x, y + 1.17, z);
    b.solid(mat(colour, {roughness: 0.72}), new T.ConeGeometry(r, 0.62, 16), x, y + 2.48, z);
  }
  function lounger(b, x, y, z, ry = 0) {
    b.box(deck, 0.72, 0.16, 1.85, x, y + 0.10, z, ry);
    b.box(white, 0.64, 0.10, 1.72, x, y + 0.24, z, ry);
    b.box(white, 0.64, 0.48, 0.12, x - Math.sin(ry) * 0.78, y + 0.30, z - Math.cos(ry) * 0.78, ry);
  }
  /** A walkway of planks on posts from (x, z0) out to (x, z1), its top at `top`, the posts down to `bed`. */
  function pier(b, x, z0, z1, top, bed, wide = 2.2) {
    b.box(deck, wide, 0.18, z1 - z0, x, top - 0.18, (z0 + z1) / 2);
    for (let z = z0 + 1; z <= z1; z += 3) for (const s of [-1, 1]) b.box(darkWood, 0.2, top - bed + 0.35, 0.2, x + s * (wide / 2 - 0.15), bed, z);
  }
  /** A ring of posts under a round roof. */
  function pavilion(b, roof, x, y, z, r = 2.4, h = 2.6) {
    b.solid(M.plaza, new T.CylinderGeometry(r + 0.5, r + 0.5, 0.18, 18), x, y + 0.09, z);
    for (let i = 0; i < 6; i++) b.box(white, 0.18, h, 0.18, x + Math.cos(i * Math.PI / 3) * r, y + 0.18, z + Math.sin(i * Math.PI / 3) * r);
    b.solid(roof, new T.ConeGeometry(r + 0.9, 1.5, 12), x, y + 0.18 + h + 0.75, z);
  }
  /** A ribbon laid on the ground along world points: a path to a landmark, the sand of a beach. */
  function ribbon(points, width, material, lift = 0.08, across = 4) {
    const v = points.map(p => new T.Vector3(p[0], 0, p[1]));
    const curve = v.length > 2 ? new T.CatmullRomCurve3(v, false, 'catmullrom', 0.3) : new T.LineCurve3(v[0], v[1]);
    const n = Math.max(2, Math.ceil(curve.getLength() / 1.1)), pos = [], idx = [];
    for (let i = 0; i <= n; i++) {
      const p = curve.getPointAt(i / n), t = curve.getTangentAt(i / n);
      for (let j = 0; j <= across; j++) {
        const o = (j / across - 0.5) * width, x = p.x - t.z * o, z = p.z + t.x * o;
        pos.push(x, ground(x, z) + lift, z);
      }
    }
    for (let i = 0; i < n; i++) for (let j = 0; j < across; j++) {
      const a = i * (across + 1) + j, c = a + across + 1;
      idx.push(a, a + 1, c, a + 1, c + 1, c);
    }
    const geo = new T.BufferGeometry();
    geo.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const mesh = new T.Mesh(geo, material);
    mesh.receiveShadow = true;
    return mesh;
  }

  function approach(group, mark, material, lift) {
    if (!(mark.path?.length > 1)) return group;
    const holder = new T.Group(), path = ribbon(mark.path, 2, material, lift);
    path.userData.studioPassThrough = true;
    holder.add(group, path);
    return holder;
  }

  const KINDS = {
    'alpine-lodge'(mark, {accent}) {
      const s = site(mark), {b} = s, floor = 0.12;
      b.box(M.rock, 17.6, 0.45, 9.2, 0, floor - 0.4, 0);
      b.box(M.curb, 17.6, 0.3, 9.2, 0, floor, 0);
      const y0 = floor + 0.3;
      b.box(M.rock, 13, 1.1, 6.4, 0.6, y0, 0);
      b.box(wood, 13, 3.3, 6.4, 0.6, y0 + 1.1, 0);
      gable(b, darkWood, 14.6, 8.2, 3.3, 0.6, y0 + 4.4, 0);
      gable(b, M.snow, 14.9, 7.4, 3.2, 0.6, y0 + 4.75, 0);
      for (const f of [-1, 1]) {
        for (let i = -2; i <= 2; i++) b.box(M.glass, 1.5, 1.4, 0.1, 0.6 + i * 2.5, y0 + 2.1, f * 3.22);
        b.box(M.glass, 0.1, 1.2, 1.6, 0.6 + f * 6.52, y0 + 4.7, 0);
        b.box(darkWood, 13.4, 0.16, 1.3, 0.6, y0 + 1.1, f * 3.85);
        beam(b, darkWood, [-5.9, y0 + 2, f * 4.45], [7.1, y0 + 2, f * 4.45], 0.1);
      }
      b.box(M.rock, 1.1, 7.4, 1.1, 4.6, y0, -1.2);
      b.box(M.snow, 1.3, 0.25, 1.3, 4.6, y0 + 7.4, -1.2);
      b.box(M.pole, 0.1, 5, 0.1, 8.2, floor + 0.3, 3.6);
      b.box(accent, 1.6, 0.9, 0.05, 9.05, floor + 4.3, 3.6);
      for (const [x, z] of [[-8.2, -4], [8.2, -4], [-8.2, 4], [8.2, 4]]) s.lamp(x, z, 2.6, floor + 0.3);
      return approach(s.finish(), mark, M.walk, 0.19);
    },

    /** The client's name in tall white letters along `path`, read from the side `faces` points to. */
    'hill-sign'(mark, {client}) {
      const text = String(mark.text || client?.name || '').toUpperCase().trim(), chars = [...text];
      if (!chars.length || !mark.path) return null;
      const g = new T.Group(), b = batch(), curve = new T.CatmullRomCurve3(mark.path.map(p => new T.Vector3(p[0], 0, p[1])), false, 'catmullrom', 0.5);
      const len = curve.getLength(), pitch = Math.min(len / chars.length, 5.4), wide = pitch * 0.80, tall = Math.min(pitch * 1.72, 8.6), deep = 0.34, lamps = [];
      const faces = mark.faces || [0, -1], rand = seeded(text);
      const made = new Map();
      // Authentic Mount Lee Hollywood Sign tall condensed grotesque vector glyphs.
      const drawHollywoodGlyph = (ctx, letter, w, h) => {
        if (typeof ctx.beginPath !== 'function' || typeof ctx.arcTo !== 'function') return false;
        ctx.fillStyle = '#ffffff';
        const poly = pts => {
          ctx.beginPath();
          pts.forEach(([x, y], idx) => (idx ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
          ctx.closePath();
          ctx.fill();
        };
        const pill = (x, y, pw, ph, r) => {
          ctx.moveTo(x + r, y);
          ctx.arcTo(x + pw, y, x + pw, y + ph, r);
          ctx.arcTo(x + pw, y + ph, x, y + ph, r);
          ctx.arcTo(x, y + ph, x, y, r);
          ctx.arcTo(x, y, x + pw, y, r);
          ctx.closePath();
        };
        if (letter === 'H') {
          ctx.fillRect(14, 10, 34, 280);
          ctx.fillRect(132, 10, 34, 280);
          ctx.fillRect(48, 130, 84, 34);
          return true;
        }
        if (letter === 'O') {
          ctx.beginPath();
          pill(14, 10, 152, 280, 68);
          pill(48, 44, 84, 212, 36);
          ctx.fill('evenodd');
          return true;
        }
        if (letter === 'L') {
          ctx.fillRect(18, 10, 34, 280);
          ctx.fillRect(18, 256, 146, 34);
          return true;
        }
        if (letter === 'Y') {
          poly([[10, 10], [48, 10], [90, 122], [132, 10], [170, 10], [107, 162], [107, 290], [73, 290], [73, 162]]);
          return true;
        }
        if (letter === 'W') {
          poly([[6, 10], [36, 10], [54, 206], [76, 24], [104, 24], [126, 206], [144, 10], [174, 10], [144, 290], [114, 290], [90, 120], [66, 290], [36, 290]]);
          return true;
        }
        if (letter === 'D') {
          const halfD = (x, y, pw, ph, r) => {
            ctx.moveTo(x, y);
            ctx.lineTo(x + pw - r, y);
            ctx.arcTo(x + pw, y, x + pw, y + ph, r);
            ctx.arcTo(x + pw, y + ph, x, y + ph, r);
            ctx.lineTo(x, y + ph);
            ctx.closePath();
          };
          ctx.beginPath();
          halfD(14, 10, 152, 280, 72);
          halfD(48, 44, 84, 212, 40);
          ctx.fill('evenodd');
          return true;
        }
        return false;
      };
      // Pack ALL unique letters of the hill-sign into ONE horizontal texture atlas -> 54 meshes collapse to just 2 draw calls!
      const uniqueLetters = [...new Set(chars.filter(ch => ch && ch !== ' '))];
      const nCols = Math.max(1, uniqueLetters.length);
      const cellW = 180, cellH = 300;
      const colOf = new Map(uniqueLetters.map((ch, idx) => [ch, idx]));
      const atlasKey = 'hollywood-atlas:' + uniqueLetters.join('');
      const atlasTex = signTexture(atlasKey, cellW * nCols, cellH, (ctx, w, h) => {
        ctx.clearRect(0, 0, w, h);
        uniqueLetters.forEach((letter, idx) => {
          ctx.save();
          ctx.translate(idx * cellW, 0);
          if (!drawHollywoodGlyph(ctx, letter, cellW, cellH)) {
            ctx.fillStyle = '#ffffff';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'alphabetic';
            ctx.font = '900 260px Impact, "Arial Black", "Be Vietnam Pro", Arial, sans-serif';
            const m = ctx.measureText(letter), tw = m.actualBoundingBoxLeft + m.actualBoundingBoxRight, th = m.actualBoundingBoxAscent + m.actualBoundingBoxDescent;
            ctx.translate(cellW / 2, cellH);
            ctx.scale(Math.min(1.25, (cellW - 10) / tw), (cellH - 10) / th);
            ctx.fillText(letter, (m.actualBoundingBoxLeft - m.actualBoundingBoxRight) / 2, -m.actualBoundingBoxDescent - 5 / ((cellH - 10) / th));
          }
          ctx.restore();
        });
      });
      const frontMat = new T.MeshStandardMaterial({map: atlasTex, color: 0xffffff, emissive: 0xfff0d0, emissiveMap: atlasTex, emissiveIntensity: 0.28, alphaTest: 0.5, roughness: 0.66});
      const sideMat = new T.MeshStandardMaterial({map: atlasTex, color: 0xb6beca, alphaTest: 0.5, roughness: 0.88});
      const frontGeos = [];
      const sideGeos = [];
      const makeLetterPlane = (letter, px, py, pz, ry) => {
        const pg = new T.PlaneGeometry(wide, tall).toNonIndexed();
        const col = colOf.get(letter) ?? 0;
        const u0 = col / nCols, u1 = (col + 1) / nCols;
        const uv = pg.attributes.uv;
        for (let vi = 0; vi < uv.count; vi++) {
          uv.setX(vi, u0 + uv.getX(vi) * (u1 - u0));
        }
        pg.rotateY(ry);
        pg.translate(px, py, pz);
        return pg;
      };
      // Pre-sample terrain along the sign so letters form a clean, natural horizontal Mount Lee baseline
      // (gentle ±0.35m organic terrain rhythm, NEVER a lopsided rollercoaster!) while steel posts ground into exact terrain.
      const letterSamples = chars.map((_, i) => {
        const along = len / 2 + (i - (chars.length - 1) / 2) * pitch;
        const u = T.MathUtils.clamp(along / len, 0, 1);
        const p = curve.getPointAt(u);
        const t = curve.getTangentAt(u);
        const gy = ground(p.x, p.z);
        return { along, u, p, t, gy };
      });
      const avgGroundY = letterSamples.reduce((s, it) => s + it.gy, 0) / Math.max(1, letterSamples.length);
      const floodHousingMat = mat(0x252c35, {roughness: 0.45, metalness: 0.45});
      const floodPadMat = mat(0x9aa2ab, {roughness: 0.86});

      chars.forEach((ch, i) => {
        const { p, t, gy } = letterSamples[i];
        let nx = -t.z, nz = t.x;
        if (nx * faces[0] + nz * faces[1] < 0) { nx = -nx; nz = -nz; }
        // Read from the front, the letters run to the reader's right: (nz, -nx).
        const order = t.x * nz - t.z * nx < 0 ? chars.length - 1 - i : i;
        // Clean horizontal Mount Lee baseline (78% uniform ridge elevation + 22% gentle terrain contour, never buried!)
        const base = Math.max(gy + 0.45, T.MathUtils.lerp(avgGroundY, gy, 0.22) + 0.65);
        const faceYaw = Math.atan2(nx, nz);
        // Two faces back to back, the far one lettered the other way round, so the name reads right from both sides.
        [[chars[order], 1], [chars[chars.length - 1 - order], -1]].forEach(([letter, side]) => {
          if (letter === ' ') return;
          const ry = Math.atan2(nx * side, nz * side);
          frontGeos.push(makeLetterPlane(letter, p.x + nx * deep * side, base + tall / 2, p.z + nz * deep * side, ry));
          // Slices between the faces make the letter a solid block when seen from the side.
          for (const o of [0.25, 0.65]) {
            sideGeos.push(makeLetterPlane(letter, p.x + nx * deep * side * o, base + tall / 2, p.z + nz * deep * side * o, ry));
          }
        });
        if (chars[order] === ' ' && chars[chars.length - 1 - order] === ' ') return;
        // Each letter stands on steel support posts plus angled rear truss braces like Mount Lee.
        for (const o of [-0.28, 0.28]) {
          const x = p.x + t.x * o * wide, z = p.z + t.z * o * wide, y = ground(x, z) - 0.55;
          b.box(M.pole, 0.2, Math.max(0.4, base + 0.18 - y), 0.2, x, y, z);
          const bx = x - nx * 2.6, bz = z - nz * 2.6, by = ground(bx, bz) - 0.35;
          beam(b, M.pole, [x - nx * 0.28, base + tall * 0.68, z - nz * 0.28], [bx, by, bz], 0.14);
        }
        // Cinematic Ground Floodlight Rig aligned horizontally in front of every letter (auto ON at Night / OFF by Day!)
        const lx = p.x + nx * 3.1, lz = p.z + nz * 3.1, ly = ground(lx, lz);
        // Concrete footing pad + angled steel stanchion + floodlight housing tilted 35° upward toward the letter!
        b.box(floodPadMat, 0.85, 0.38, 0.68, lx, ly - 0.20, lz, faceYaw);
        b.box(floodHousingMat, 0.14, 0.42, 0.14, lx, ly + 0.14, lz, faceYaw);
        const housing = new T.Mesh(new T.BoxGeometry(0.76, 0.26, 0.36), floodHousingMat);
        housing.position.set(lx, ly + 0.60, lz);
        housing.rotation.order = 'YXZ';
        housing.rotation.y = faceYaw;
        housing.rotation.x = 0.58; // Tilted upward toward the giant white letter!
        housing.castShadow = true;
        g.add(housing);

        // Glowing architectural LED floodlight lens (synced to live Day/Night via registerOutdoorStudioLights!)
        const lensMat = new T.MeshStandardMaterial({
          color: new T.Color('#e2e8f0'),
          emissive: new T.Color('#ffebc2'),
          emissiveIntensity: 0,
          roughness: 0.20,
          metalness: 0.08
        });
        lensMat.userData = { noDedup: true, dynamicMaterial: true, isStudioLightMat: true };
        const lens = new T.Mesh(new T.BoxGeometry(0.66, 0.18, 0.06), lensMat);
        lens.position.set(lx - nx * 0.14, ly + 0.68, lz - nz * 0.14);
        lens.rotation.order = 'YXZ';
        lens.rotation.y = faceYaw;
        lens.rotation.x = 0.58;
        lens.name = `hollywood-flood-lens-${i}`;
        lens.userData.isStudioLight = true;
        lens.userData.noBatch = true;
        lens.userData.noDedup = true;
        lens.userData.nightLamp = true;
        lens.userData.addedShape = 'wall_uplight';
        lens.userData.origMaterial = lensMat;
        lens.userData.customMatOwned = true;
        // 3 evenly spaced real warm PointLight uplight pools (letters 1, 4, 7) illuminate all 9 letters & the Mount Lee slope at Night!
        const hasPool = (i === 1 || i === 4 || i === 7);
        lens.userData.studioLight = {
          color: '#ffdf9e',
          intensity: 4.2,
          castRadius: hasPool ? 20 : 0,
          nightOnly: true
        };
        g.add(lens);
      });
      if (frontGeos.length) {
        const fm = new T.Mesh(mergeGeometries(frontGeos, false), frontMat);
        fm.name = 'hill-sign-fronts';
        g.add(fm);
        frontGeos.forEach(pg => pg.dispose());
      }
      if (sideGeos.length) {
        const sm = new T.Mesh(mergeGeometries(sideGeos, false), sideMat);
        sm.name = 'hill-sign-sides';
        g.add(sm);
        sideGeos.forEach(pg => pg.dispose());
      }
      b.build(g);
      return g;
    },

    /** Modern 12-sided faceted architectural control & observatory tower with podium, hourglass shaft, cantilevered orange-trimmed balcony, outward-sloped 360° glass cab, faceted roof & triple radar masts. */
    lookout(mark) {
      const s = site(mark), {b} = s;
      const SIDES = 12;
      const towerConcrete = mat(0xd8dde3, {roughness: 0.78, metalness: 0.04, flatShading: true});
      const towerLight = mat(0xe6eaef, {roughness: 0.72, metalness: 0.04, flatShading: true});
      const towerDark = mat(0xb4bcc6, {roughness: 0.84, metalness: 0.06, flatShading: true});
      const deckOrange = mat(0xd96b38, {roughness: 0.52, metalness: 0.08, flatShading: true});
      const railSteel = mat(0x88919b, {roughness: 0.36, metalness: 0.55});
      const frameDark = mat(0x262d36, {roughness: 0.42, metalness: 0.38});

      // Night-synced architectural light fixture helper (auto-toggles ON at Night / OFF by Day in BOTH Studio & Campus!)
      const addNightLight = (geo, x, y, z, {
        color = '#ffd28a',
        intensity = 3.0,
        castRadius = 0,
        shape = 'wall_uplight',
        rotY = 0,
        name = 'lookout-night-light'
      } = {}) => {
        const lMat = new T.MeshStandardMaterial({
          color: new T.Color('#e2e8f0'),
          emissive: new T.Color(color),
          emissiveIntensity: 0,
          roughness: 0.24,
          metalness: 0.08
        });
        lMat.userData = { noDedup: true, dynamicMaterial: true, isStudioLightMat: true };
        const m = new T.Mesh(geo, lMat);
        m.position.set(x, y, z);
        if (rotY) m.rotation.y = rotY;
        m.name = name;
        m.castShadow = false;
        m.receiveShadow = false;
        m.userData.isStudioLight = true;
        m.userData.noBatch = true;
        m.userData.noDedup = true;
        m.userData.nightLamp = true;
        m.userData.addedShape = shape;
        m.userData.origMaterial = lMat;
        m.userData.customMatOwned = true;
        m.userData.studioLight = { color, intensity, castRadius, nightOnly: true };
        s.g.add(m);
        return m;
      };

      // 1. Grounded Foundation Apron + Circular Ground Terrace Plinth (preserve exact partId_19 slot for saved a_lookout.json!)
      const {gy} = s;
      b.solid(towerDark, new T.CylinderGeometry(6.25, 6.45, 0.75, 24), 0, -0.375, 0);
      b.solid(towerConcrete, new T.CylinderGeometry(6.25, 6.25, 0.65, 24), 0, 0.325, 0);
      b.solid(towerLight, new T.CylinderGeometry(6.30, 6.30, 0.09, 24), 0, 0.66, 0);

      // Perimeter terrace guardrail (24 posts + top/mid rails, with clean entry gaps at +Z and ±X)
      const gRailR = 6.08, gRailY = 0.70;
      const entryAngles = [0, Math.PI / 2, -Math.PI / 2];
      const isEntryGap = (ang) => entryAngles.some(ea => {
        let d = Math.abs(ang - ea) % (Math.PI * 2);
        if (d > Math.PI) d = Math.PI * 2 - d;
        return d < 0.24;
      });
      const gSegs = 24;
      for (let i = 0; i < gSegs; i++) {
        const a0 = (i / gSegs) * Math.PI * 2;
        const a1 = ((i + 1) / gSegs) * Math.PI * 2;
        const am = (a0 + a1) * 0.5;
        if (!isEntryGap(a0)) {
          b.solid(railSteel, new T.CylinderGeometry(0.032, 0.032, 0.78, 6), Math.sin(a0) * gRailR, gRailY + 0.39, Math.cos(a0) * gRailR);
        }
        if (!isEntryGap(am)) {
          const p0 = [Math.sin(a0) * gRailR, gRailY + 0.74, Math.cos(a0) * gRailR];
          const p1 = [Math.sin(a1) * gRailR, gRailY + 0.74, Math.cos(a1) * gRailR];
          beam(b, railSteel, p0, p1, 0.045);
          beam(b, railSteel, [p0[0], gRailY + 0.38, p0[2]], [p1[0], gRailY + 0.38, p1[2]], 0.032);
        }
      }
      // Small concrete entry pads at the 3 terrace gaps
      for (const ea of entryAngles) {
        b.box(towerDark, 1.55, 0.14, 0.85, Math.sin(ea) * 5.85, 0.60, Math.cos(ea) * 5.85, ea);
      }

      // 2. 12-Sided Base Podium Pavilion + Chamfered 45° Cornice Roof Cap (Y: 0.70 .. 3.15m)
      b.solid(towerConcrete, new T.CylinderGeometry(4.65, 4.65, 1.68, SIDES), 0, 0.70 + 0.84, 0);
      b.solid(towerLight, new T.CylinderGeometry(4.92, 4.92, 0.30, SIDES), 0, 2.38 + 0.15, 0);
      b.solid(towerConcrete, new T.CylinderGeometry(4.32, 4.92, 0.44, SIDES), 0, 2.68 + 0.22, 0);
      b.solid(towerDark, new T.CylinderGeometry(4.32, 4.32, 0.08, SIDES), 0, 3.14, 0);

      // Recessed dark-framed glass entrance double-doors (every 90°) + paired lobby windows on intermediate faces
      const podiumFaceR = 4.49; // apothem of 12-gon (4.65 * cos(15°))
      for (let i = 0; i < SIDES; i++) {
        const ang = (i + 0.5) * (Math.PI * 2 / SIDES);
        const fx = Math.sin(ang) * (podiumFaceR + 0.03);
        const fz = Math.cos(ang) * (podiumFaceR + 0.03);
        if (i % 3 === 0) {
          // Glazed lobby double-door bay
          b.box(frameDark, 1.62, 1.54, 0.12, fx, 0.72, fz, ang);
          b.box(M.glass, 1.44, 1.42, 0.14, fx, 0.76, fz, ang);
          b.box(frameDark, 0.07, 1.46, 0.16, fx, 0.74, fz, ang);
          // Concrete threshold pad in front of door
          b.box(towerDark, 1.75, 0.08, 0.65, Math.sin(ang) * (podiumFaceR + 0.34), 0.70, Math.cos(ang) * (podiumFaceR + 0.34), ang);
        } else if (i % 3 === 1) {
          // Compact recessed twin office window
          b.box(frameDark, 0.96, 0.78, 0.12, fx, 1.28, fz, ang);
          b.box(M.glass, 0.82, 0.64, 0.14, fx, 1.35, fz, ang);
          b.box(frameDark, 0.06, 0.68, 0.16, fx, 1.33, fz, ang);
        }
      }

      // 3. Sculpted 12-Sided Hourglass / Hyperboloid Concrete Shaft (5 stacked faceted tiers, Y: 3.15 .. 13.95m)
      const shaftTiers = [
        [3.15,  5.45, 2.58, 2.14], // Base flare
        [5.45,  7.75, 2.14, 1.80], // Lower taper
        [7.75,  9.95, 1.80, 1.66], // Sleek waist
        [9.95, 11.95, 1.66, 1.98], // Upper flare
        [11.95, 13.95, 1.98, 2.58] // Corbel flare under observation deck
      ];
      for (let ti = 0; ti < shaftTiers.length; ti++) {
        const [y0, y1, rBot, rTop] = shaftTiers[ti];
        const h = y1 - y0;
        b.solid(towerConcrete, new T.CylinderGeometry(rTop, rBot, h, SIDES), 0, y0 + h * 0.5, 0);
        // Subtle recessed architectural seam band between concrete rings
        if (ti > 0) {
          b.solid(towerDark, new T.CylinderGeometry(rBot + 0.025, rBot + 0.025, 0.055, SIDES), 0, y0, 0);
        }
      }

      // 4. Cantilevered Observation Balcony Deck + Signature Terracotta-Orange Accent Rim (Y: 13.95 .. 14.72m)
      b.solid(towerDark, new T.CylinderGeometry(3.92, 2.58, 0.38, SIDES), 0, 13.95 + 0.19, 0);
      b.solid(deckOrange, new T.CylinderGeometry(3.96, 3.96, 0.25, SIDES), 0, 14.33 + 0.125, 0);
      b.solid(towerLight, new T.CylinderGeometry(3.92, 3.92, 0.14, SIDES), 0, 14.58 + 0.07, 0);

      // 360° Airy Steel Observation Balcony Guardrail (Y: 14.72 .. 15.74m)
      const bRailR = 3.74, bRailY = 14.72;
      for (let i = 0; i < 24; i++) {
        const a0 = (i / 24) * Math.PI * 2;
        const a1 = ((i + 1) / 24) * Math.PI * 2;
        b.solid(railSteel, new T.CylinderGeometry(0.032, 0.032, 1.02, 6), Math.sin(a0) * bRailR, bRailY + 0.51, Math.cos(a0) * bRailR);
        for (const hOff of [1.00, 0.66, 0.34]) {
          beam(
            b,
            railSteel,
            [Math.sin(a0) * bRailR, bRailY + hOff, Math.cos(a0) * bRailR],
            [Math.sin(a1) * bRailR, bRailY + hOff, Math.cos(a1) * bRailR],
            hOff > 0.9 ? 0.048 : 0.026
          );
        }
      }

      // 5. Outward-Sloped 360° Panoramic Glass Control Cab (Y: 14.72 .. 17.50m)
      // Lower solid cabin wall + balcony access door at +Z
      b.solid(towerConcrete, new T.CylinderGeometry(2.84, 2.84, 1.15, SIDES), 0, 14.72 + 0.575, 0);
      b.box(frameDark, 0.72, 1.12, 0.14, 0, 14.74, 2.74);
      b.box(M.glass, 0.52, 0.58, 0.16, 0, 15.20, 2.74);
      // Small technical AC / comm console box tucked neatly beside cabin wall on balcony
      b.box(towerDark, 0.85, 0.42, 0.42, 1.45, 14.72, 2.68, -0.45);

      // Outward-flaring anti-glare panoramic glass cone (R_bot = 2.80m -> R_top = 3.24m, Y: 15.87 .. 17.47m)
      b.solid(frameDark, new T.CylinderGeometry(2.86, 2.86, 0.08, SIDES), 0, 15.89, 0);
      b.solid(M.glass, new T.CylinderGeometry(3.24, 2.80, 1.56, SIDES), 0, 15.91 + 0.78, 0);
      b.solid(frameDark, new T.CylinderGeometry(3.28, 3.28, 0.09, SIDES), 0, 17.47, 0);

      // 12 outward-tilted dark-steel window mullions dividing the panoramic cab into crisp control bays
      for (let i = 0; i < SIDES; i++) {
        const ang = (i / SIDES) * Math.PI * 2;
        const pBot = [Math.sin(ang) * 2.83, 15.89, Math.cos(ang) * 2.83];
        const pTop = [Math.sin(ang) * 3.27, 17.47, Math.cos(ang) * 3.27];
        beam(b, frameDark, pBot, pTop, 0.085);
      }

      // 6. Faceted 12-Sided Overhanging Beveled Cap Roof (Y: 17.50 .. 19.95m)
      b.solid(towerDark, new T.CylinderGeometry(3.92, 3.26, 0.48, SIDES), 0, 17.50 + 0.24, 0);
      b.solid(towerLight, new T.CylinderGeometry(3.92, 3.92, 0.34, SIDES), 0, 17.98 + 0.17, 0);
      b.solid(towerConcrete, new T.CylinderGeometry(0.74, 3.92, 1.24, SIDES), 0, 18.32 + 0.62, 0);
      b.solid(towerLight, new T.CylinderGeometry(0.42, 0.74, 0.44, SIDES), 0, 19.56 + 0.22, 0);

      // 7. Triple Rooftop Radar & Telemetry Antenna Array (Y: 20.00 .. 23.40m)
      // Central hero radar/weather pod + tall telemetry mast + night aviation beacon tip
      b.solid(railSteel, new T.CylinderGeometry(0.10, 0.14, 0.32, 10), 0, 20.16, 0);
      b.solid(towerLight, new T.CylinderGeometry(0.32, 0.28, 0.68, 12), 0, 20.66, 0);
      b.solid(towerDark, new T.CylinderGeometry(0.35, 0.35, 0.06, 12), 0, 21.02, 0);
      b.solid(railSteel, new T.CylinderGeometry(0.04, 0.075, 2.35, 8), 0, 22.20, 0);
      b.solid(towerLight, new T.CylinderGeometry(0.14, 0.14, 0.14, 10), 0, 21.85, 0);
      addNightLight(new T.SphereGeometry(0.13, 12, 10), 0, 23.42, 0, {
        color: '#ff4824', intensity: 3.6, castRadius: 0, shape: 'globe_lamp', name: 'lookout-beacon-center'
      });

      // Twin flanking side telemetry masts mounted cleanly on outer roof slopes (±X = ±2.82m) + side aviation beacons
      for (const sx of [-2.82, 2.82]) {
        b.solid(railSteel, new T.CylinderGeometry(0.11, 0.13, 0.22, 8), sx, 18.88, 0);
        b.solid(towerLight, new T.CylinderGeometry(0.14, 0.14, 0.34, 10), sx, 19.16, 0);
        b.solid(railSteel, new T.CylinderGeometry(0.038, 0.055, 3.10, 8), sx, 20.88, 0);
        b.solid(towerLight, new T.CylinderGeometry(0.13, 0.13, 0.20, 10), sx, 20.75, 0);
        b.solid(railSteel, new T.CylinderGeometry(0.09, 0.09, 0.06, 8), sx, 21.75, 0);
        addNightLight(new T.SphereGeometry(0.09, 10, 8), sx, 22.48, 0, {
          color: '#ff4824', intensity: 3.4, castRadius: 0, shape: 'globe_lamp', name: sx < 0 ? 'lookout-beacon-left' : 'lookout-beacon-right'
        });
      }

      // 8. Built-in Night Architectural Lighting Package (auto ON at Night / OFF by Day in Studio & Campus!)
      // 8a. Warm golden balcony roof soffit downlights + central observation deck glow pool (1 PointLight)
      addNightLight(new T.CylinderGeometry(3.48, 3.48, 0.07, SIDES, 1, true), 0, 17.50, 0, {
        color: '#ffd692', intensity: 2.8, castRadius: 12, shape: 'ceiling_light', name: 'lookout-cab-soffit-ring'
      });
      for (let i = 0; i < 6; i++) {
        const ang = (i / 6) * Math.PI * 2;
        addNightLight(new T.CylinderGeometry(0.14, 0.14, 0.06, 10), Math.sin(ang) * 3.42, 17.48, Math.cos(ang) * 3.42, {
          color: '#fff0cc', intensity: 3.2, castRadius: 0, shape: 'ceiling_light', name: `lookout-soffit-spot-${i}`
        });
      }

      // 8b. Under-balcony warm amber accent ring grazing the flared concrete corbel (Y = 14.32)
      addNightLight(new T.TorusGeometry(2.72, 0.055, 8, SIDES).rotateX(Math.PI / 2), 0, 14.00, 0, {
        color: '#ffb866', intensity: 2.6, castRadius: 0, shape: 'led_strip', name: 'lookout-corbel-ring'
      });

      // 8c. 4 Architectural Shaft Uplights on podium roof grazing the 12-sided hourglass concrete tower (2 opposite PointLights)
      for (let i = 0; i < 4; i++) {
        const ang = (i / 4) * Math.PI * 2 + Math.PI / 4;
        const ux = Math.sin(ang) * 2.95, uz = Math.cos(ang) * 2.95;
        b.box(frameDark, 0.34, 0.16, 0.24, ux, 3.16, uz, ang);
        addNightLight(new T.BoxGeometry(0.28, 0.07, 0.18), ux, 3.34, uz, {
          color: '#ffd28a', intensity: 3.2, castRadius: i % 2 === 0 ? 11 : 0, shape: 'wall_uplight', rotY: ang, name: `lookout-shaft-uplight-${i}`
        });
      }

      // 8d. 4 Warm Lobby Entrance Sconce Bars above the 4 glazed podium double-doors (0°, 90°, 180°, 270°)
      for (let i = 0; i < SIDES; i += 3) {
        const ang = (i + 0.5) * (Math.PI * 2 / SIDES);
        const sx = Math.sin(ang) * (podiumFaceR + 0.08);
        const sz = Math.cos(ang) * (podiumFaceR + 0.08);
        addNightLight(new T.BoxGeometry(1.48, 0.08, 0.10), sx, 2.30, sz, {
          color: '#ffe0a3', intensity: 3.0, castRadius: i === 0 ? 8 : 0, shape: 'led_strip', rotY: ang, name: `lookout-door-sconce-${i}`
        });
      }

      // 9. Adaptive Terrain Retaining Plinth (Campus only — samples actual slope around R=6.45m so the tower
      // ALWAYS anchors deeply into mountain/cliff ground with 0 floating gap, while keeping Studio flat at Y=0
      // and preserving 100% identical partId numbering via `isLandmarkTree = true`!)
      if (!editable) {
        let minDrop = 0;
        for (let i = 0; i < 24; i++) {
          const a = (i / 24) * Math.PI * 2;
          for (const r of [3.5, 6.45]) {
            const d = gy(Math.sin(a) * r, Math.cos(a) * r);
            if (d < minDrop) minDrop = d;
          }
        }
        const skirtDepth = Math.max(2.4, -minDrop + 2.2);
        const rBot = 6.25 + Math.min(2.6, skirtDepth * 0.22);
        const skirt = new T.Mesh(new T.CylinderGeometry(6.25, rBot, skirtDepth, 24), towerDark);
        skirt.position.set(0, -skirtDepth * 0.5 + 0.05, 0);
        skirt.name = 'lookout-terrain-foundation';
        skirt.castShadow = true;
        skirt.receiveShadow = true;
        skirt.userData.isLandmarkTree = true;
        s.g.add(skirt);
      }

      return s.finish();
    },

    /** A club house with a roof terrace, a bar under thatch, a deck to the shore and a pier out on the water (+z). */
    'lagoon-club'(mark, {accent, land}) {
      const s = site(mark), {b} = s, bed = -3.3, top = Math.max(s.sea + 0.75, -1);
      b.box(deck, 19, 1.7, 13, 0, -1.42, 2);
      b.box(white, 12, 3.4, 6, 0, 0.28, -1);
      b.box(M.glass, 10.6, 2.3, 0.1, 0, 0.5, 2.02);
      for (const x of [-4.6, 4.6]) b.box(M.glass, 2.2, 1.2, 0.1, x, 1.5, -4.02);
      b.box(accent, 13.4, 0.3, 7.6, 0, 3.68, -1);
      for (const z of [-4.7, 2.7]) beam(b, M.pole, [-6.6, 4.9, z], [6.6, 4.9, z], 0.07);
      for (const x of [-6.6, 6.6]) beam(b, M.pole, [x, 4.9, -4.7], [x, 4.9, 2.7], 0.07);
      for (const x of [-6.6, -2.2, 2.2, 6.6]) for (const z of [-4.7, 2.7]) b.box(M.pole, 0.08, 0.95, 0.08, x, 3.98, z);
      umbrella(b, stripes[0], -3.2, 3.98, -1, 1.7);
      umbrella(b, stripes[2], 3.2, 3.98, -1, 1.7);
      // The bar: posts and a counter under a thatched cone.
      for (let i = 0; i < 6; i++) b.box(darkWood, 0.16, 2.5, 0.16, 7.2 + Math.cos(i * Math.PI / 3) * 1.9, 0.28, 5.6 + Math.sin(i * Math.PI / 3) * 1.9);
      b.solid(wood, new T.CylinderGeometry(1.25, 1.25, 1.05, 12), 7.2, 0.8, 5.6);
      b.solid(straw, new T.ConeGeometry(3, 1.7, 12), 7.2, 3.6, 5.6);
      [-7.2, -3.4, 0.4].forEach((x, i) => {
        umbrella(b, stripes[(i + 1) % 4], x, 0.28, 6.3);
        lounger(b, x - 0.9, 0.28, 6.5);
        lounger(b, x + 0.9, 0.28, 6.5);
      });
      for (let i = 0; i < 3; i++) b.box(deck, 2.4, 0.2, 0.5, -1.5, 0.08 - i * (0.28 - top) / 3, 8.75 + i * 0.5);
      pier(b, -1.5, 9.6, 23, top, bed);
      b.box(deck, 8, 0.18, 2.2, -1.5, top - 0.18, 24.1);
      for (const x of [-5, 2]) for (const z of [23.3, 24.9]) b.box(darkWood, 0.2, top - bed + 0.35, 0.2, x, bed, z);
      // Two small boats tied up at the pier head.
      for (const [x, z, colour] of [[-4.3, 21, 0xf2545b], [1.3, 19.5, 0x2bb3c0]]) {
        b.solid(mat(colour), new T.CapsuleGeometry(0.55, 2.2, 3, 8).rotateX(Math.PI / 2).scale(1, 0.55, 1), x, s.sea + 0.12, z);
        b.box(white, 0.9, 0.08, 0.3, x, s.sea + 0.34, z);
      }
      for (const [x, z] of [[-9, -4], [9, -4], [-9, 8], [9, 8]]) s.lamp(x, z, 3.2, 0.28);
      s.lamp(-2.9, 24.1, 2.4, top);
      plantTrees(s.g, 'palm', land.canopy, [[-11.2, -1.5], [11.4, 1], [-10.6, 4.6]].map(([u, v], i) => ({u, v, r: 0.2 + i * 0.3, s: 1 + i * 0.08})));
      return approach(s.finish(), mark, deck, 0.19);
    },

    /** Realistic Crescent Pocket Beach Resort: tapering golden sand framed by natural Photogrammetry rocky headlands at BOTH horns, clean open central entry plaza (no footpath cutting behind cabanas!), setback boardwalk, palms, tiki bar, volleyball, lifeguard tower, kayaks, swimming pier & buoy bay. */
    beach(mark, {accent, land}) {
      const s = site(mark), {b, gy} = s, wide = mark.width || 64, half = wide / 2;
      const holder = new T.Group();
      const arcDepth = half >= 38 ? 5.8 : 3.6;
      const coveCurve = x => {
        const uNorm = Math.min(1, Math.abs(x) / Math.max(half, 1));
        return arcDepth * Math.cos(uNorm * Math.PI * 0.5);
      };
      const taperAt = x => {
        const uNorm = Math.min(1, Math.abs(x) / Math.max(half, 1));
        return Math.pow(Math.max(0, 1 - uNorm * uNorm), 0.62);
      };
      const zOf = (x, v) => v - coveCurve(x);

      // 1. Clean sunlit Sunwind sandy dirt footpath arriving straight into the OPEN central Entry Plaza (x = +4)!
      // Trim start point cleanly to the outer dirt ring of any nearby turnaround so it NEVER pokes onto dark asphalt!
      if (mark.path?.length > 1) {
        const bPts = mark.path.map(p => [p[0], p[1]]);
        const turns = (typeof window !== 'undefined' && window.__sunwindTurnarounds) || [[227, -27, 7.6]];
        for (const [tcx, tcz, tR] of turns) {
          const d0 = Math.hypot(bPts[0][0] - tcx, bPts[0][1] - tcz);
          if (d0 < tR + 0.9) {
            const dx = bPts[1][0] - bPts[0][0], dz = bPts[1][1] - bPts[0][1];
            const len = Math.hypot(dx, dz) || 1;
            const ux = dx / len, uz = dz / len;
            // Advance along first segment until cleanly outside the asphalt turnaround (sitting right on its outer dirt ring!)
            for (let step = 0.5; step < len - 0.5; step += 0.35) {
              const nx = bPts[0][0] + ux * step, nz = bPts[0][1] + uz * step;
              if (Math.hypot(nx - tcx, nz - tcz) >= tR + 0.85) {
                bPts[0] = [nx, nz];
                break;
              }
            }
          }
        }
        const beachTrail = createSunwindDirtTrailMesh(bPts, 3.0, ground, 'beach-dirt-trail').mesh;
        beachTrail.userData.studioPassThrough = true;
        holder.add(beachTrail);
      }
      const entryX = 4.0, entryZ = zOf(entryX, -7.4);
      // Warm timber entry landing connecting footpath to boardwalk
      b.box(deck, 5.2, 0.16, 3.6, entryX, gy(entryX, entryZ) - 0.04, entryZ - 0.8);

      // 2. Setback curved wooden boardwalk stopping gracefully INSIDE the bay (no headland rocks!)
      const walkHalf = half - 11.5;
      const walkPts = [];
      for (let i = -9; i <= 9; i++) {
        const x = (i / 9) * walkHalf;
        walkPts.push(s.world(x, zOf(x, -7.2 * (0.45 + 0.55 * taperAt(x)))));
      }
      holder.add(ribbon(walkPts, 2.0, deck, 0.10, 4));

      // 3. Colorful sun umbrellas & paired wooden loungers well inside the broad golden sand belly
      const umbrellaCols = [0xf2545b, 0xf7b32b, 0x2bb3c0, 0xffffff, 0xff8a47, 0x38b6ff];
      const activeHalf = half - 12.5;
      for (let x = -activeHalf + 2, i = 0; x <= activeHalf - 2; x += 6.0, i++) {
        // Leave open sand for the beach volleyball court (x = -14 .. -4) and central entry/lifeguard corridor (x = 1 .. 8)
        if (x > -14.5 && x < -3.5) continue;
        if (x > 1.0 && x < 8.5) continue;
        const tp = taperAt(x);
        const rows = tp > 0.72 ? [-3.8, -0.3] : [-2.2];
        rows.forEach((vBase, rowIdx) => {
          const v = vBase + ((i % 2) * 0.45 - 0.2);
          const z = zOf(x, v);
          const y0 = gy(x, z) - 0.08;
          if (y0 + s.y < SEA_LEVEL + 0.30) return;
          umbrella(b, umbrellaCols[(i + rowIdx * 2) % umbrellaCols.length], x, y0, z, 1.50);
          lounger(b, x - 0.92, gy(x - 0.92, z + 0.22) - 0.06, z + 0.22, 0.06);
          lounger(b, x + 0.92, gy(x + 0.92, z + 0.22) - 0.06, z + 0.22, -0.06);
        });
      }

      // 5. Changing cabanas neatly tucked BEHIND the boardwalk on both wings — 100% CLEAR of the incoming entry footpath!
      const cabanaXs = [-25.5, -21.8, -18.1, 10.5, 14.2, 17.9];
      cabanaXs.forEach((x, i) => {
        if (Math.abs(x) > walkHalf - 1.5) return;
        const z = zOf(x, -9.8 * (0.45 + 0.55 * taperAt(x))), y = gy(x, z) - 0.14;
        b.box(i % 2 ? white : mat(stripes[i % 4]), 2.45, 2.30, 2.45, x, y, z);
        gable(b, i % 2 ? mat(stripes[(i + 1) % 4]) : white, 2.85, 2.95, 1.12, x, y + 2.30, z, Math.PI / 2);
        b.box(darkWood, 0.90, 1.72, 0.08, x, y, z + 1.24);
      });

      // 6. Beachfront thatched Tiki Bar placed cleanly to the LEFT of the open entry plaza (x = -1.8)
      {
        const bx = -1.8, bz = zOf(bx, -9.8), by = gy(bx, bz) - 0.12;
        for (let i = 0; i < 6; i++) {
          const a = i * Math.PI / 3;
          b.solid(darkWood, new T.CylinderGeometry(0.09, 0.10, 2.6, 8), bx + Math.cos(a) * 1.9, by + 1.3, bz + Math.sin(a) * 1.9);
        }
        b.solid(wood, new T.CylinderGeometry(1.28, 1.32, 1.05, 16), bx, by + 0.55, bz);
        b.solid(straw, new T.ConeGeometry(3.0, 1.62, 18), bx, by + 3.38, bz);
      }

      // 7. Red & White Lifeguard Watchtower positioned beside the entry plaza overlooking the full swimming bay
      {
        const lx = 4.6, lz = zOf(lx, -3.1), ty = gy(lx, lz) - 0.12;
        for (const ox of [-0.90, 0.90]) for (const oz of [-0.80, 0.80]) b.box(white, 0.16, 2.65, 0.16, lx + ox, ty, lz + oz);
        b.box(deck, 2.65, 0.16, 2.45, lx, ty + 2.65, lz);
        b.box(white, 2.0, 1.68, 1.52, lx, ty + 2.81, lz - 0.26);
        b.box(M.glass, 1.52, 0.70, 0.08, lx, ty + 3.50, lz + 0.50);
        b.box(mat(0xf2545b), 2.55, 0.22, 2.1, lx, ty + 4.49, lz - 0.20);
        beam(b, white, [lx, ty + 2.65, lz + 1.15], [lx, gy(lx, lz + 3.1), lz + 3.1], 0.46);
        b.box(M.pole, 0.07, 2.15, 0.07, lx + 0.92, ty + 4.70, lz - 0.78);
        b.box(mat(0xf2545b), 1.02, 0.58, 0.04, lx + 1.44, ty + 6.2, lz - 0.78);
      }

      // 8. Beach Volleyball Court on the wide golden sand belly
      {
        const vx = -9.0, vz = zOf(vx, -2.5);
        for (const ox of [-3.7, 3.7]) b.solid(M.pole, new T.CylinderGeometry(0.055, 0.06, 2.35, 8), vx + ox, gy(vx + ox, vz) + 1.08, vz);
        b.box(white, 7.4, 0.92, 0.04, vx, gy(vx, vz) + 1.38, vz);
      }

      // 9. Two colorful coastal kayaks resting naturally on the wet-sand edge
      for (const [kx, kv, kCol, kTurn] of [[-19.5, 1.5, 0xf2545b, 0.22], [-17.4, 1.8, 0x2bb3c0, -0.18]]) {
        if (Math.abs(kx) > activeHalf) continue;
        const kz = zOf(kx, kv), ky = gy(kx, kz) + 0.15;
        const kayak = new T.CapsuleGeometry(0.30, 2.25, 6, 12).rotateX(Math.PI / 2).scale(1, 0.48, 1).rotateY(kTurn);
        b.solid(mat(kCol, {roughness: 0.35}), kayak, kx, ky, kz);
      }

      // 10. Wooden Swimming Pier / Jetty extending out into the calm turquoise bay (set well inside the left rocky headland!)
      const top = s.sea + 0.72, x0 = -activeHalf + 3.5;
      const pierStartZ = zOf(x0, 0.6);
      const pierEndZ = zOf(x0, 15.5);
      pier(b, x0, pierStartZ, pierEndZ, top, s.sea - 2.6, 2.25);
      b.box(deck, 5.2, 0.18, 2.25, x0, top - 0.18, pierEndZ + 1.0);
      beam(b, deck, [x0, gy(x0, pierStartZ - 2.4), pierStartZ - 2.4], [x0, top - 0.09, pierStartZ + 0.4], 0.30);

      // 11. Wide curved swimming-zone safety buoy line nestled neatly between the pier and the right headland
      const buoyX0 = x0 + 4.2, buoyX1 = activeHalf - 1.0, buoyN = 22;
      for (let i = 0; i <= buoyN; i++) {
        const a = (i / buoyN) * Math.PI;
        const bx = buoyX0 + (buoyX1 - buoyX0) * 0.5 * (1 - Math.cos(a));
        const bz = zOf(bx, 5.2) + Math.sin(a) * 12.0;
        b.solid(mat(i % 2 ? 0xffffff : 0xf28c28, {roughness: 0.35}), new T.SphereGeometry(0.30, 10, 8), bx, s.sea + 0.06, bz);
      }

      // 12. Tropical coconut palm grove framing the backshore & rocky headlands (spaced cleanly away from cabanas & footpath!)
      s.g.userData.groundLift = (u, v) => gy(u, v);
      const palmXs = [-half + 7.5, -half + 11.5, -14.2, -5.8, 7.6, half - 11.0, half - 7.0];
      const palmSpots = palmXs.map((px, i) => {
        const pz = zOf(px, -9.8 * (0.45 + 0.55 * taperAt(px)) - (i % 2 ? 1.2 : 0.4));
        return {u: px, v: pz, r: 0.22 + i * 0.31, s: 0.92 + (i % 3) * 0.10};
      });
      plantTrees(s.g, 'palm', land?.canopy || [0x3fa05a, 0x4fb267], palmSpots);

      // 13. Warm coastal boardwalk lamps (kept neatly inside the boardwalk ends — never sticking off a cliff!)
      for (const lx of [-walkHalf + 2.5, -10, 2.0, 11.5, walkHalf - 2.5]) {
        if (Math.abs(lx) > walkHalf) continue;
        const lz = zOf(lx, -7.2 * (0.45 + 0.55 * taperAt(lx)));
        s.lamp(lx, lz, 3.1, gy(lx, lz) - 0.08);
      }
      s.lamp(x0 - 1.7, pierEndZ + 1.0, 2.4, top);
      holder.add(s.finish());
      return holder;
    },

    /** A lush scenic flower hill carpeted in Ghibli botanical blooms with a walkable staircase & handrails up to a viewing gazebo! */
    'flower-hill'(mark, {accent}) {
      const s = site(mark), {gy} = s, R = mark.radius || 14, H = mark.height || 5, rings = 24, seg = 64, rand = seeded(mark.kind + mark.at);
      const meadowBase = new T.Color(0x6da343), meadowSun = new T.Color(0x88bc4f), pathCol = new T.Color(0xe5cfa9);
      const rise = r => H * (1 - T.MathUtils.smootherstep(r, 2.2, R));
      const pos = [], col = [], idx = [], tone = new T.Color();
      for (let i = 0; i <= rings; i++) for (let j = 0; j < seg; j++) {
        const r = i === 0 ? 0.01 : i * R / rings, a = j / seg * Math.PI * 2, x = Math.cos(a) * r, z = Math.sin(a) * r;
        pos.push(x, gy(x, z) + (i === rings ? -0.35 : rise(r) + 0.04), z);
        if (r < 3.4) {
          tone.copy(pathCol);
        } else if (Math.abs(z) < 1.35 && x < 0) {
          tone.copy(pathCol).lerp(meadowBase, 0.25);
        } else {
          const wave = 0.5 + 0.5 * Math.sin(a * 3 + r * 0.45);
          tone.copy(meadowBase).lerp(meadowSun, wave * 0.72);
        }
        col.push(tone.r, tone.g, tone.b);
      }
      for (let i = 0; i < rings; i++) for (let j = 0; j < seg; j++) {
        const a = i * seg + j, c = i * seg + (j + 1) % seg, d = a + seg, e = c + seg;
        idx.push(a, c, d, c, e, d);
      }
      const geo = new T.BufferGeometry();
      geo.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
      geo.setAttribute('color', new T.Float32BufferAttribute(col, 3));
      geo.setIndex(idx);
      geo.computeVertexNormals();
      const hill = new T.Mesh(geo, mat(0xffffff, {vertexColors: true, roughness: 0.92}));
      hill.name = 'flower-hill-terrain';
      hill.castShadow = hill.receiveShadow = true;
      s.g.add(hill);

      // 5 lush overflowing terraced color ribbons woven with tall red poppies & white chamomile daisies!
      const flowerItems = [];
      const pickLayerKind = (r, a) => {
        const rr = r + 0.55 * Math.sin(a * 3.0);
        if (rr < 5.5) return rand() < 0.20 ? 'sunflower' : (rand() < 0.24 ? 'daisy' : 'gold');
        if (rr < 7.8) return rand() < 0.24 ? 'daisy' : 'lavender';
        if (rr < 10.3) return rand() < 0.55 ? 'poppy' : (rand() < 0.22 ? 'daisy' : 'coral');
        if (rr < 12.2) return rand() < 0.28 ? 'daisy' : 'mint';
        return rand() < 0.52 ? 'daisy' : (rand() < 0.55 ? 'poppy' : 'pink');
      };
      for (let ringIdx = 0; ringIdx < 18; ringIdx++) {
        const rBase = 3.45 + (ringIdx / 17) * (R - 3.85);
        const circum = Math.PI * 2 * rBase;
        const count = Math.round(circum / 0.58);
        for (let k = 0; k < count; k++) {
          const a = (k / count) * Math.PI * 2 + (rand() - 0.5) * 0.09;
          const r = rBase + (rand() - 0.5) * 0.48;
          const x = Math.cos(a) * r, z = Math.sin(a) * r;
          // Keep the front -X viewing staircase corridor completely clear of flowers
          if (x < 0.3 && Math.abs(z) < 1.78) continue;
          const kind = pickLayerKind(r, a);
          const y = gy(x, z) + rise(r) - 0.05;
          flowerItems.push({
            x, y, z,
            scale: (kind === 'sunflower' ? 0.92 : 1.12) + rand() * 0.36,
            rotY: rand() * Math.PI * 2,
            kind
          });
        }
      }
      // Extra lush poppy & white daisy borders flanking both sides of the wooden viewing staircase!
      for (const side of [-1, 1]) {
        for (let i = 0; i < 16; i++) {
          const x = -R + 0.5 + (i / 15) * (R - 3.8);
          const z = side * (1.88 + (i % 2) * 0.35 + (rand() - 0.5) * 0.22);
          const r = Math.hypot(x, z);
          const y = gy(x, z) + rise(r) - 0.05;
          flowerItems.push({
            x, y, z,
            scale: 1.08 + rand() * 0.30,
            rotY: rand() * Math.PI * 2,
            kind: i % 2 === 0 ? 'poppy' : 'daisy'
          });
        }
      }
      s.g.add(createBotanicalFlowerBed(flowerItems, 'flower-hill-botanicals'));

      // Sunwind-style rich packed-earth 360° country walking trail loop (512x512 FBM soil + wheel ruts + bumpMap!)
      const dirtMats = getSunwindDirtMaterials();
      const cotMats = getGhibliCottageMaterials();
      const dirtSeg = 80, dirtRings = 4;
      const dPos = [], dUv = [], dIdx = [];
      for (let i = 0; i <= dirtSeg; i++) {
        const u = i / dirtSeg, a = u * Math.PI * 2;
        const wobble = 0.38 * Math.sin(a * 3 + 0.6) + 0.22 * Math.cos(a * 5 - 0.4);
        const rIn = R - 0.35 + wobble * 0.45;
        const rOut = R + 3.45 + wobble;
        for (let j = 0; j <= dirtRings; j++) {
          const v = j / dirtRings;
          const r = T.MathUtils.lerp(rIn, rOut, v);
          const x = Math.cos(a) * r, z = Math.sin(a) * r;
          dPos.push(x, gy(x, z) + 0.09, z);
          dUv.push(u, v);
        }
      }
      for (let i = 0; i < dirtSeg; i++) {
        for (let j = 0; j < dirtRings; j++) {
          const a = i * (dirtRings + 1) + j, c = a + (dirtRings + 1);
          dIdx.push(a, c, a + 1, c, c + 1, a + 1);
        }
      }
      const dirtGeo = new T.BufferGeometry();
      dirtGeo.setAttribute('position', new T.Float32BufferAttribute(dPos, 3));
      dirtGeo.setAttribute('uv', new T.Float32BufferAttribute(dUv, 2));
      dirtGeo.setIndex(dIdx);
      dirtGeo.computeVertexNormals();
      const dirtRing = new T.Mesh(dirtGeo, dirtMats.trailLoop);
      dirtRing.name = 'flower-hill-dirt-path';
      dirtRing.receiveShadow = true;
      s.g.add(dirtRing);

      // Walkable 3D Packed-Earth Trail Staircase (20 uniform earth steps retained by rustic cedar logs + Sunwind 2-rail wooden fence!)
      const b = s.b;
      const summitY = H + gy(0, 0);
      const stairGroup = new T.Group();
      stairGroup.name = 'flower-hill-stairs';
      const stepDirtMat = dirtMats.stepDirt;
      const cedarLogMat = cotMats.cedarBeam;
      const cedarRailMat = mat(0xa86f3d, {roughness: 0.78}); // Warm Sunwind honey-cedar fence rails!
      const stepCount = 20;
      const xStart = -R - 0.15, xEnd = -3.15;
      const stepW = 2.6, stepRun = (xEnd - xStart) / stepCount;
      const yBot = gy(xStart, 0) + 0.06;
      const yDeckTop = summitY + 0.10;
      const riserH = (yDeckTop - yBot) / stepCount;
      const logGeo = new T.CylinderGeometry(0.068, 0.068, stepW + 0.10, 10).rotateX(Math.PI / 2);
      for (let i = 0; i < stepCount; i++) {
        const xm = xStart + (i + 0.5) * stepRun;
        const yTop = yBot + (i + 1) * riserH;
        const yGround = gy(xm, 0) - 0.25;
        const stepH = Math.max(riserH + 0.35, yTop - yGround);
        // Packed-earth trail tread matching the surrounding dirt path!
        const tread = new T.Mesh(new T.BoxGeometry(stepRun + 0.04, stepH, stepW), stepDirtMat);
        tread.position.set(xm, yTop - stepH * 0.5, 0);
        tread.castShadow = tread.receiveShadow = true;
        stairGroup.add(tread);
        // Rustic round cedar timber log retaining the leading edge of each dirt step
        const log = new T.Mesh(logGeo, cedarLogMat);
        log.position.set(xm - stepRun * 0.5 + 0.03, yTop - 0.045, 0);
        log.castShadow = log.receiveShadow = true;
        stairGroup.add(log);
      }
      // Sunwind-style rustic 2-rail wooden post-and-rail handrails flanking both sides of the dirt stairs!
      const railGroup = new T.Group();
      railGroup.name = 'flower-hill-rails';
      const stairAngle = Math.atan2(yDeckTop - (yBot + riserH * 0.5), xEnd - xStart);
      const stairSlopeLen = Math.hypot(xEnd - xStart, yDeckTop - (yBot + riserH * 0.5));
      for (const side of [-1, 1]) {
        const zSide = side * (stepW * 0.5 + 0.10);
        const postCount = 6;
        for (let i = 0; i <= postCount; i++) {
          const u = i / postCount;
          const xp = T.MathUtils.lerp(xStart, xEnd, u);
          const yp = T.MathUtils.lerp(yBot + riserH * 0.5, yDeckTop, u);
          const postH = 1.08;
          // Sturdy square cedar timber post (Sunwind country fence style!)
          const post = new T.Mesh(new T.BoxGeometry(0.12, postH, 0.12), cedarLogMat);
          post.position.set(xp, yp + postH * 0.5 - 0.10, zSide);
          post.castShadow = post.receiveShadow = true;
          railGroup.add(post);
        }
        // Two parallel flat horizontal wooden rail planks (top rail & mid rail)
        const midX = (xStart + xEnd) * 0.5;
        const midY = (yBot + riserH * 0.5 + yDeckTop) * 0.5;
        for (const hOff of [0.84, 0.48]) {
          const plank = new T.Mesh(new T.BoxGeometry(stairSlopeLen + 0.12, 0.10, 0.055), cedarRailMat);
          plank.position.set(midX, midY + hOff, zSide);
          plank.rotation.z = stairAngle;
          plank.castShadow = plank.receiveShadow = true;
          railGroup.add(plank);
        }
      }
      if (!editable && !hasSavedAmenityConfig('a_flower_hill')) {
        batchStaticGroup(stairGroup);
        batchStaticGroup(railGroup);
      }
      s.g.add(stairGroup);
      s.g.add(railGroup);

      // Summit circular packed-earth & timber-rimmed viewing deck + scenic wooden bench under the gazebo!
      const deckMesh = new T.Mesh(new T.CylinderGeometry(3.55, 3.85, 0.48, 32), stepDirtMat);
      deckMesh.name = 'flower-hill-deck';
      deckMesh.position.set(0, summitY - 0.14, 0);
      deckMesh.castShadow = deckMesh.receiveShadow = true;
      s.g.add(deckMesh);

      pavilion(b, accent, 0, summitY + 0.10, 0, 2.35);
      // Scenic wooden bench at the summit facing the sea panorama
      b.box(cedarLogMat, 0.55, 0.42, 1.85, 1.45, summitY + 0.10, 0);
      b.box(cedarLogMat, 0.08, 0.48, 1.85, 1.68, summitY + 0.52, 0);
      s.lamp(0, 0, 2.5, H + 0.25);
      for (const z of [-1.75, 1.75]) s.lamp(-R - 0.5, z, 2.8);
      const holder = new T.Group();
      holder.add(s.finish());
      return holder;
    },

    /** A naturally eroded Utah red-sandstone rock arch with a scenic overlook deck (+z) over the sea. */
    'rock-arch'(mark) {
      const s = site(mark), {b, gy} = s;
      // Continuous organically sculpted sandstone arch (replaces boxy lintel & low-poly 7-sided cylinders!)
      const archCurve = new T.CatmullRomCurve3([
        new T.Vector3(-6.2, gy(-6.2, 0) - 0.8, 0.25),
        new T.Vector3(-5.6, gy(-5.6, 0) + 3.2, -0.15),
        new T.Vector3(-4.1, 6.8, 0.10),
        new T.Vector3(-1.4, 8.7, 0.0),
        new T.Vector3(1.6, 8.5, -0.12),
        new T.Vector3(4.3, 6.5, 0.10),
        new T.Vector3(5.6, gy(5.6, 0) + 3.0, -0.10),
        new T.Vector3(6.2, gy(6.2, 0) - 0.8, 0.20)
      ]);
      const segU = 44, segV = 18;
      const frames = archCurve.computeFrenetFrames(segU, false);
      const pos = [], uvs = [], idx = [];
      for (let i = 0; i <= segU; i++) {
        const t = i / segU;
        const pt = archCurve.getPointAt(t);
        const N = frames.normals[i], B = frames.binormals[i];
        // Thick sturdy sandstone buttress feet tapering organically into an eroded bridge span at the top
        const baseFlare = Math.pow(Math.abs(t - 0.5) * 2, 1.65);
        const rx = 1.05 + 1.55 * baseFlare;
        const rz = 1.35 + 1.10 * baseFlare;
        for (let j = 0; j <= segV; j++) {
          const ang = (j / segV) * Math.PI * 2;
          // Angular sculpted sandstone cross-section (squarer weathered rock ribs, NOT a round smooth tube!)
          const ca = Math.cos(ang), sa = Math.sin(ang);
          const superR = Math.pow(Math.pow(Math.abs(ca), 2.6) + Math.pow(Math.abs(sa), 2.6), -1 / 2.6);
          const crag = superR * (0.96
            + 0.14 * Math.sin(t * 21.0 + Math.cos(ang * 2.0) * 1.7)
            + 0.11 * Math.cos(ang * 3.0 - t * 14.0)
            + 0.07 * Math.sin(ang * 5.0 + t * 29.0));
          const ox = ca * rx * crag;
          const oz = sa * rz * crag;
          const vx = pt.x + N.x * ox + B.x * oz;
          const vy = pt.y + N.y * ox + B.y * oz;
          const vz = pt.z + N.z * ox + B.z * oz;
          pos.push(vx, vy, vz);
          uvs.push(t * 3.0, j / segV);
        }
      }
      for (let i = 0; i < segU; i++) {
        for (let j = 0; j < segV; j++) {
          const a = i * (segV + 1) + j, c = a + segV + 1;
          idx.push(a, a + 1, c, a + 1, c + 1, c);
        }
      }
      const archGeo = new T.BufferGeometry();
      archGeo.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
      archGeo.setAttribute('uv', new T.Float32BufferAttribute(uvs, 2));
      archGeo.setIndex(idx);
      archGeo.computeVertexNormals();
      b.solid(canyonArchMat, archGeo, 0, 0, 0);
      // Grounded organically sculpted base talus boulders hugging both feet of the arch
      for (const f of [-1, 1]) {
        b.solid(canyonArchMat, sculptedRock(2.1, 1.25, 0.72, 1.12, f > 0 ? 2.4 : 5.1), f * 6.5, gy(f * 6.5, 1.1) + 0.55, 1.1);
        b.solid(canyonArchMat, sculptedRock(1.45, 1.15, 0.65, 1.05, f > 0 ? 7.2 : 1.3), f * 5.1, gy(f * 5.1, -1.7) + 0.35, -1.7);
      }
      // Curved stone scenic overlook deck with clean wooden benches and slim railing
      const deckY = Math.max(gy(0, 3.2), gy(-3.5, 3.2), gy(3.5, 3.2)) + 0.16;
      b.solid(M.plaza, new T.CylinderGeometry(4.4, 4.6, 0.45, 28, 1, false, -Math.PI / 2, Math.PI), 0, deckY - 0.14, 3.2);
      for (let i = 0; i <= 10; i++) {
        const a = i / 10 * Math.PI, x = Math.cos(a) * 4.28, z = 3.2 + Math.sin(a) * 4.28;
        b.solid(M.pole, new T.CylinderGeometry(0.04, 0.04, 1.0, 8), x, deckY + 0.58, z);
      }
      b.solid(M.pole, new T.TorusGeometry(4.28, 0.045, 8, 28, Math.PI).rotateX(Math.PI / 2), 0, deckY + 1.06, 3.2);
      for (const x of [-1.6, 1.6]) b.box(wood, 1.6, 0.42, 0.5, x, deckY + 0.08, 4.35);
      for (const x of [-2.75, 2.75]) s.lamp(x, 3.95, 2.8, deckY + 0.08);
      return s.finish();
    }
  };

  /** The landmarks of a slot in use, in one group in the world. */
  function build(slot, client, land, accent) {
    const marks = (slot.landmarks || []).filter(m => KINDS[m.kind]);
    if (!marks.length) return null;
    const group = new T.Group();
    group.name = 'landmarks:' + slot.id;
    for (const mark of marks) {
      const g = KINDS[mark.kind](mark, {client, land, accent});
      if (!g) continue;
      g.name = 'landmark:' + mark.kind;
      const amenityId = LANDMARK_KIND_TO_AMENITY_ID[mark.kind] || null;
      if (!editable && amenityId && hasSavedAmenityConfig(amenityId)) {
        // Apply saved Studio config directly on `siteRoot` (the positioned/rotated `s.g` at `mark.at`),
        // NEVER on an outer (0,0,0) `holder` wrapper, so added lights & parts sit right on the landmark!
        let siteRoot = g.userData?.landmarkSiteRoot ? g : null;
        if (!siteRoot) {
          g.traverse(ch => { if (!siteRoot && ch.userData?.landmarkSiteRoot) siteRoot = ch; });
        }
        applySavedAmenityConfig(siteRoot || g, amenityId, { castPointLight: true });
      } else if (!editable) {
        // Register any built-in architectural night lights (e.g. Lookout beacons, shaft uplights, soffit ring) with live day-night!
        registerOutdoorStudioLights(g, { castPointLight: true });
      }
      group.add(g);
    }
    // Gộp các mesh tĩnh cùng vật liệu trong cụm landmark (chỉ chạy trên Campus sau khi đã áp config Xưởng Tiện Ích; Studio giữ từng mảnh rời để chọn & sửa riêng!)
    if (!editable) {
      batchStaticGroup(group, {skip: o => o.material?.userData?.nightLamp || (o.material?.emissiveIntensity > 0) || o.userData?.isStudioLight || /flower-hill-(stairs|deck|terrain|dirt-path)|beach-dirt-trail/.test(o.name || '') || /flower-hill-stairs/.test(o.parent?.name || '')});
    }
    return group;
  }

  /**
   * A park on the green inside a road that comes back on itself, in the district's own (u, v): a promenade down
   * its length, a fountain in the middle, a pavilion at the far end, benches, lamps and flower beds.
   * Returns where trees may stand.
   */
  function park(road, b, flatB, {accent, rand, entry, path, disk, free, defer, group, gy}) {
    const lamps = [], rows = new Map(), promenadeFlowers = [];
    for (const [u, v] of road.inside(1, 3.4)) {
      const k = Math.round(u), e = rows.get(k) || [Infinity, -Infinity];
      rows.set(k, [Math.min(e[0], v), Math.max(e[1], v)]);
    }
    // The middle of the green, where it is wide enough to walk down.
    const axis = [...rows].sort((p, q) => p[0] - q[0]).filter(([, [lo, hi]]) => hi - lo >= 5).map(([u, [lo, hi]]) => ({u, v: (lo + hi) / 2, w: (hi - lo) / 2}));
    if (axis.length < 12) return {lamps, keep: () => true};
    const from = axis[0], to = axis[axis.length - 1], mid = axis[axis.length >> 1], end = axis[axis.length - 4];
    const walk = (p, q) => {
      flatB.raw.box(M.walk, Math.hypot(q.u - p.u, q.v - p.v) + 0.1, 0.02, 2, (p.u + q.u) / 2, 0.05, (p.v + q.v) / 2, Math.atan2(-(q.v - p.v), q.u - p.u));
      path([[p.u, p.v], [q.u, q.v]], 2);
    };
    for (let i = 1; i < axis.length; i++) walk(axis[i - 1], axis[i]);
    let entryGap = () => Infinity;
    if (entry) {
      const [u, v] = entry, join = axis.reduce((a, p) => Math.hypot(p.u - u, p.v - v) < Math.hypot(a.u - u, a.v - v) ? p : a);
      walk(join, {u, v});
      entryGap = (x, z) => {
        const du = join.u - u, dv = join.v - v, t = T.MathUtils.clamp(((x - u) * du + (z - v) * dv) / (du * du + dv * dv || 1), 0, 1);
        return Math.hypot(x - u - t * du, z - v - t * dv);
      };
    }
    const plaza = Math.min(4.4, mid.w - 0.6);
    flatB.raw.disc(M.plaza, plaza, mid.u, 0.085, mid.v);
    disk(mid.u, mid.v, plaza);
    for (const p of [from, to]) {
      flatB.raw.disc(M.plaza, 1.5, p.u, 0.08, p.v, 16);
      disk(p.u, p.v, 1.5);
    }
    b.raw.solid(M.curb, new T.CylinderGeometry(2, 2.1, 0.5, 20), mid.u, 0.3, mid.v);
    b.raw.solid(M.water, new T.CylinderGeometry(1.75, 1.75, 0.1, 20), mid.u, 0.52, mid.v);
    b.raw.solid(M.curb, new T.CylinderGeometry(0.22, 0.34, 1.3, 10), mid.u, 0.95, mid.v);
    b.raw.solid(M.curb, new T.CylinderGeometry(0.75, 0.3, 0.22, 12), mid.u, 1.6, mid.v);
    b.raw.solid(M.water, new T.SphereGeometry(0.3, 10, 8), mid.u, 1.9, mid.v);
    pavilion(b.raw, accent, end.u, 0, end.v, Math.min(2.4, end.w - 1.4));
    const beds = [0xff6fa8, 0xffd23f, 0x8e7cf0, 0xff8f3f];
    const spots = [];
    defer(() => {
      axis.forEach((p, i) => {
        const d = p.u - from.u, clearOf = q => Math.abs(p.u - q.u) > 5.5;
        if (i % 9 === 4 && clearOf(mid) && clearOf(end)) {
          const side = (i / 9 | 0) % 2 ? 1 : -1;
          if (free(p.u, p.v + side * 1.8, 0.95)) {
            b.raw.box(darkWood, 1.7, 0.42, 0.5, p.u, 0.05, p.v + side * 1.8);
            b.raw.box(darkWood, 1.7, 0.5, 0.08, p.u, 0.47, p.v + side * 2.05);
          }
          if (free(p.u + 1.6, p.v - side * 1.5, 0.12)) {
            b.raw.box(M.pole, 0.11, 3, 0.11, p.u + 1.6, 0.05, p.v - side * 1.5);
            lamps.push([p.u + 1.6, 3.11, p.v - side * 1.5]);
          }
        }
        if (i % 9 === 0 && d > 3 && clearOf(mid) && clearOf(end) && p.w > 4) for (const side of [-1, 1]) {
          const bu = p.u, bv = p.v + side * 2.6;
          if (!free(bu, bv, 1.2)) continue;
          flatB.raw.disc(mat(0x6b4a34), 1.15, bu, 0.07, bv, 14);
          const promKinds = ['pink', 'gold', 'lavender', 'coral', 'poppy'];
          const bedKind = promKinds[(i / 9 | 0) % promKinds.length];
          for (let k = 0; k < 7; k++) {
            const ang = (k / 7) * Math.PI * 2 + rand() * 0.4, rad = 0.25 + rand() * 0.62;
            const fx = bu + Math.cos(ang) * rad, fz = bv + Math.sin(ang) * rad;
            const fy = (gy ? gy(fx, fz) : 0) + 0.04;
            promenadeFlowers.push({ x: fx, y: fy, z: fz, scale: 0.68 + rand() * 0.24, rotY: rand() * Math.PI * 2, kind: k % 3 === 0 ? 'daisy' : bedKind });
          }
          spots.push([bu, bv, 1.6]);
        }
    });
      if (group && promenadeFlowers.length) group.add(createBotanicalFlowerBed(promenadeFlowers, 'park-flower-beds'));
    });
    /** True where a tree at (u, v) is off the promenade, the fountain, the pavilion and the beds. */
    const keep = (u, v) => {
      const p = axis.reduce((best, q) => Math.abs(q.u - u) < Math.abs(best.u - u) ? q : best, axis[0]);
      return Math.abs(v - p.v) >= 2.5 && entryGap(u, v) > 1.6 && Math.hypot(u - mid.u, v - mid.v) > plaza + 1.3 && Math.hypot(u - end.u, v - end.v) > 4.6 && spots.every(([bu, bv, r]) => Math.hypot(u - bu, v - bv) > r);
    };
    return {lamps, keep};
  }

  /** Smooth sculpted 3D boat hull (V-keel tapering smoothly into curved sheerline bow + teak deck). */
  function buildCurvedHull(length = 8.4, beam = 2.45, height = 1.15) {
    const segL = 18, segR = 14;
    const pos = [], uvs = [], idx = [];
    for (let i = 0; i <= segL; i++) {
      const t = i / segL; // 0 = stern (-L/2), 1 = pointed bow (+L/2)
      const x = (t - 0.48) * length;
      // Sleek yacht/sailboat planform: rounded transom at stern, graceful point at bow
      const halfW = (beam * 0.5) * Math.sin(Math.pow(1 - t, 0.72) * Math.PI * 0.84 + 0.22) * (1 - Math.pow(t, 4.2));
      const sheerLift = 0.28 * Math.pow(t, 2.2) + 0.08 * Math.pow(1 - t, 2.5);
      for (let j = 0; j <= segR; j++) {
        const s = (j / segR) * 2 - 1; // -1 (port gunwale) -> 0 (keel) -> +1 (starboard gunwale)
        const absS = Math.abs(s);
        const z = s * halfW * Math.pow(absS, 0.18);
        // Smooth U/V bilge profile rising to flared gunwale
        const y = -0.35 + height * Math.pow(absS, 1.65) + sheerLift * absS;
        pos.push(x, y, z);
        uvs.push(t, j / segR);
      }
    }
    for (let i = 0; i < segL; i++) {
      for (let j = 0; j < segR; j++) {
        const a = i * (segR + 1) + j, c = a + segR + 1;
        idx.push(a, c, a + 1, a + 1, c, c + 1);
      }
    }
    // Close transom stern cap
    const sternCenter = pos.length / 3;
    pos.push(-0.48 * length, 0.35, 0);
    uvs.push(0, 0.5);
    for (let j = 0; j < segR; j++) idx.push(sternCenter, j, j + 1);
    const geo = new T.BufferGeometry();
    geo.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new T.Float32BufferAttribute(uvs, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    return geo;
  }

  /** Curved teak deck flush with the hull planform. */
  function buildCurvedDeck(length = 8.4, beam = 2.45, deckY = 0.82) {
    const s = new T.Shape();
    const n = 16;
    for (let i = 0; i <= n; i++) {
      const t = i / n, x = (t - 0.48) * length * 0.96;
      const hw = (beam * 0.47) * Math.sin(Math.pow(1 - t, 0.72) * Math.PI * 0.84 + 0.22) * (1 - Math.pow(t, 4.2));
      if (i === 0) s.moveTo(x, -hw); else s.lineTo(x, -hw);
    }
    for (let i = n; i >= 0; i--) {
      const t = i / n, x = (t - 0.48) * length * 0.96;
      const hw = (beam * 0.47) * Math.sin(Math.pow(1 - t, 0.72) * Math.PI * 0.84 + 0.22) * (1 - Math.pow(t, 4.2));
      s.lineTo(x, hw);
    }
    s.closePath();
    return new T.ExtrudeGeometry(s, {depth: 0.08, bevelEnabled: false}).rotateX(Math.PI / 2).translate(0, deckY, 0);
  }

  /** Billowing 3D wind-curved triangular sail mesh (replaces flat paper triangle!). */
  function buildBillowingSail(x0, y0, x1, y1, x2, y2, belly = 0.55) {
    const seg = 9;
    const pos = [], uvs = [], idx = [];
    for (let i = 0; i <= seg; i++) {
      const u = i / seg; // 0 = foot, 1 = peak
      const lx = x0 + (x2 - x0) * u, ly = y0 + (y2 - y0) * u;
      const rx = x1 + (x2 - x1) * u, ry = y1 + (y2 - y1) * u;
      for (let j = 0; j <= seg; j++) {
        const v = j / seg;
        const px = lx + (rx - lx) * v;
        const py = ly + (ry - ly) * v;
        // Parabolic wind curve billowing cleanly in +Z
        const pz = Math.sin(v * Math.PI) * Math.sin((1 - u * 0.85) * Math.PI) * belly * (1 - u * 0.55);
        pos.push(px, py, pz);
        uvs.push(v, u);
      }
    }
    for (let i = 0; i < seg; i++) {
      for (let j = 0; j < seg; j++) {
        const a = i * (seg + 1) + j, c = a + seg + 1;
        idx.push(a, a + 1, c, a + 1, c + 1, c);
      }
    }
    const geo = new T.BufferGeometry();
    geo.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new T.Float32BufferAttribute(uvs, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    return geo;
  }

  /** Speed-dependent water wake shader (Kelvin V-bow wave + stern propeller foam trail + hull contact foam). */
  function createWakeMesh(hullLen, hullBeam) {
    const wakeLen = hullLen * 3.8;
    const wakeW = hullBeam * 3.6;
    const geo = new T.PlaneGeometry(wakeLen, wakeW, 1, 1);
    geo.rotateX(-Math.PI / 2);
    // Plane local X spans [-wakeLen/2 .. +wakeLen/2]; shift so bow (+hullLen*0.52) is near +X end and trail extends to -X!
    const bowX = hullLen * 0.56;
    geo.translate(bowX - wakeLen * 0.5, 0, 0);
    const matWake = createBoatWakeMaterialTSL(hullLen, wakeLen, hullBeam, wakeW);
    const mesh = new T.Mesh(geo, matWake);
    mesh.position.y = 0.055;
    mesh.renderOrder = 2;
    mesh.frustumCulled = false;
    mesh.userData.studioPassThrough = true;
    return { mesh, material: matWake };
  }

  /** Helper: build a merged-per-material vessel group from geometry parts so each moving ship uses minimal draw calls. */
  function buildMergedVessel(buildFn) {
    const b = batch();
    buildFn(b);
    const g = new T.Group();
    b.build(g);
    g.traverse(o => {
      if (o.isMesh) {
        o.castShadow = true;
        o.receiveShadow = true;
        o.userData.studioPassThrough = true;
      }
    });
    return g;
  }

  /**
   * Upgraded cruising sea fleet matching the 3 user reference photos:
   *  1. 'sail'   — Royal-blue hull sailboat, white deck/cabin, tall mast, mainsail + jib with battens
   *  2. 'yacht'  — Sleek modern white motor yacht, flared bow, dark panoramic hull/bridge glass, tiered sun decks & radar mast
   *  3. 'cruise' — 3-deck Halong-style boutique cruise ship, white decks, dark cabin windows, sun-deck umbrellas & pergola
   * Includes collision-free deep-water cruising loops, active speed-yielding avoidance, buoyancy & speed-based water wakes.
   */
  function boats(list) {
    const group = new T.Group();
    group.name = 'world-boats';

    // Shared crisp marine PBR materials
    const blueHullMat = mat(0x1662b8, {roughness: 0.30, metalness: 0.10});
    const whiteHullMat = mat(0xf7f9fc, {roughness: 0.28, metalness: 0.08});
    const creamHullMat = mat(0xfaf7ef, {roughness: 0.34, metalness: 0.06});
    const darkWaterlineMat = mat(0x131d2a, {roughness: 0.42, metalness: 0.14});
    const darkGlassMat = mat(0x0d1b2a, {roughness: 0.10, metalness: 0.45});
    const cruiseGlassMat = mat(0x1a2c3d, {roughness: 0.14, metalness: 0.38});
    const railGlassMat = new T.MeshStandardMaterial({color: 0x8cc9db, roughness: 0.12, metalness: 0.25, transparent: true, opacity: 0.48});
    const mastMetalMat = mat(0xd5dde6, {roughness: 0.32, metalness: 0.55});
    const darkMetalMat = mat(0x202934, {roughness: 0.40, metalness: 0.52});
    const sailCrispMat = mat(0xfbfcfa, {side: T.DoubleSide, roughness: 0.55});
    const battenMat = mat(0x475569, {roughness: 0.6});
    const umbrellaMat = mat(0xffffff, {side: T.DoubleSide, roughness: 0.52});
    const cushionMat = mat(0xeae3d2, {roughness: 0.78});
    const teakMat = mat(0xb68652, {roughness: 0.76});

    // --- 1. Reference Sailboat (Royal-blue hull, white deck, mainsail + jib with battens) ---
    const makeSailboat = () => buildMergedVessel(b => {
      // Royal-blue curved hull + white sheer stripe + dark keel waterline
      b.solid(blueHullMat, buildCurvedHull(9.2, 2.75, 1.18), 0, 0.06, 0);
      b.solid(whiteHullMat, buildCurvedDeck(9.2, 2.75, 0.90), 0, 0.06, 0);
      // Low white coachroof cabin + dark side portlight strip
      b.solid(whiteHullMat, new T.CylinderGeometry(0.66, 0.95, 0.52, 14).scale(2.25, 1, 0.92), -0.7, 1.18, 0);
      b.solid(darkGlassMat, new T.BoxGeometry(1.95, 0.20, 1.52), -0.62, 1.24, 0);
      // Cockpit teak bench
      b.solid(teakMat, new T.BoxGeometry(1.9, 0.14, 1.35), -2.85, 0.98, 0);
      // Tall aluminum mast, boom, forestay & backstay
      b.solid(mastMetalMat, new T.CylinderGeometry(0.042, 0.088, 9.8, 12), 0.35, 5.75, 0);
      b.solid(mastMetalMat, new T.CylinderGeometry(0.038, 0.052, 4.3, 10).rotateZ(Math.PI / 2), -1.78, 2.08, 0);
      b.solid(darkMetalMat, new T.CylinderGeometry(0.018, 0.018, 9.6, 6).rotateZ(-0.41), 2.30, 5.30, 0);
      // Billowing 3D mainsail + jib foresail
      b.solid(sailCrispMat, buildBillowingSail(0.32, 2.15, -3.90, 2.15, 0.32, 10.35, 0.68), 0, 0, 0.03);
      b.solid(sailCrispMat, buildBillowingSail(0.50, 1.48, 4.45, 1.16, 0.42, 9.15, 0.48), 0, 0, -0.02);
      // Horizontal sail battens (matching reference #25 sailboat look)
      for (const frac of [0.26, 0.50, 0.72]) {
        const yB = 2.15 + (10.35 - 2.15) * frac;
        const lenB = 4.15 * (1 - frac * 0.92);
        b.solid(battenMat, new T.BoxGeometry(lenB, 0.045, 0.05), 0.32 - lenB * 0.5, yB, 0.24 * (1 - frac * 0.5));
      }
      // Subtle dark sail-number accent band near peak
      b.solid(darkMetalMat, new T.BoxGeometry(0.42, 0.48, 0.06), 0.02, 8.85, 0.10);
      // Red masthead wind pennant
      b.solid(mat(0xd9483b, {side: T.DoubleSide}), buildBillowingSail(0.32, 10.35, -0.52, 10.52, 0.32, 10.68, 0.06), 0, 0, 0);
    });

    // --- 2. Reference Luxury Motor Yacht (Flared white bow, dark sweeping windows, tiered sun decks & radar mast) ---
    const makeLuxuryYacht = () => buildMergedVessel(b => {
      // Lower dark waterline hull + sleek flared white upper hull
      b.solid(darkWaterlineMat, buildCurvedHull(15.6, 4.35, 0.78), 0, -0.16, 0);
      b.solid(whiteHullMat, buildCurvedHull(16.4, 4.55, 1.55), 0.15, 0.18, 0);
      b.solid(teakMat, buildCurvedDeck(16.0, 4.42, 1.42), 0.05, 0.18, 0);
      // Sweeping dark panoramic hull windows on both sides
      b.solid(darkGlassMat, new T.BoxGeometry(7.2, 0.72, 4.34), 0.65, 1.24, 0);
      b.solid(darkGlassMat, new T.BoxGeometry(4.4, 0.32, 4.22), 0.25, 0.72, 0);
      // Aft swim platform steps
      b.solid(whiteHullMat, new T.BoxGeometry(1.4, 0.36, 3.3), -7.65, 0.55, 0);
      b.solid(teakMat, new T.BoxGeometry(1.25, 0.08, 3.1), -7.65, 0.76, 0);
      // Main saloon superstructure with sweeping wrap-around black bridge glass
      b.solid(whiteHullMat, new T.BoxGeometry(8.8, 1.22, 3.42), -1.15, 2.20, 0);
      b.solid(darkGlassMat, new T.BoxGeometry(8.2, 0.84, 3.50), -0.95, 2.26, 0);
      // Sleek raked forward windshield + brow overhang
      b.solid(darkGlassMat, new T.BoxGeometry(2.1, 0.88, 3.22).rotateZ(-0.46), 3.35, 2.22, 0);
      b.solid(whiteHullMat, new T.BoxGeometry(10.2, 0.26, 3.68), -1.25, 2.94, 0);
      // Upper flybridge helm & sun-deck hardtop
      b.solid(whiteHullMat, new T.BoxGeometry(5.6, 0.88, 2.86), -1.45, 3.46, 0);
      b.solid(darkGlassMat, new T.BoxGeometry(5.1, 0.58, 2.94), -1.30, 3.48, 0);
      b.solid(whiteHullMat, new T.BoxGeometry(6.6, 0.22, 3.08), -1.75, 4.02, 0);
      // Foredeck lounge sofa & jacuzzi sunpad
      b.solid(cushionMat, new T.BoxGeometry(2.4, 0.34, 2.2), 4.65, 1.82, 0);
      b.solid(cushionMat, new T.BoxGeometry(2.2, 0.32, 2.4), -4.85, 3.22, 0);
      // Tinted glass deck railings (flybridge + aft terrace)
      for (const sz of [-1.52, 1.52]) {
        b.solid(railGlassMat, new T.BoxGeometry(4.2, 0.58, 0.06), -3.2, 4.40, sz);
        b.solid(railGlassMat, new T.BoxGeometry(3.2, 0.58, 0.06), -5.6, 3.35, sz * 1.12);
      }
      // Iconic black-and-white vertical radar mast + twin radar domes
      b.solid(whiteHullMat, new T.BoxGeometry(0.95, 1.35, 0.38).rotateZ(0.24), -1.45, 4.65, 0);
      b.solid(darkMetalMat, new T.CylinderGeometry(0.05, 0.09, 2.65, 8), -1.58, 5.75, 0);
      b.solid(darkMetalMat, new T.BoxGeometry(0.18, 0.10, 1.35), -1.58, 5.85, 0);
      b.solid(darkMetalMat, new T.CylinderGeometry(0.24, 0.24, 0.14, 10), -1.58, 6.25, 0.35);
      b.solid(darkMetalMat, new T.CylinderGeometry(0.20, 0.20, 0.12, 10), -1.58, 6.62, -0.25);
    });

    // --- 3. Reference 3-Deck Halong-Style Boutique Cruise Ship (White decks, dark cabins, umbrellas & sun-deck pergola) ---
    const makeBoutiqueCruise = () => buildMergedVessel(b => {
      // Deep sculpted white cruise hull with dark waterline & flared bow
      b.solid(darkWaterlineMat, buildCurvedHull(21.5, 6.1, 0.92), 0, -0.22, 0);
      b.solid(creamHullMat, buildCurvedHull(22.4, 6.3, 1.85), 0.1, 0.12, 0);
      b.solid(teakMat, buildCurvedDeck(21.8, 6.1, 1.68), 0.05, 0.12, 0);
      // Deck 1 (Main Cabin Deck) — white shell + recessed dark cabin windows + side balconies
      b.solid(creamHullMat, new T.BoxGeometry(15.2, 1.65, 5.15), -1.4, 2.58, 0);
      b.solid(cruiseGlassMat, new T.BoxGeometry(13.8, 1.12, 5.24), -1.4, 2.62, 0);
      // White vertical window mullions along both sides of Deck 1
      for (let mx = -7.6; mx <= 4.8; mx += 1.55) {
        b.solid(creamHullMat, new T.BoxGeometry(0.26, 1.25, 5.34), mx, 2.62, 0);
      }
      // Deck 2 floor slab + overhanging bow terrace
      b.solid(creamHullMat, new T.BoxGeometry(17.2, 0.24, 5.75), -0.9, 3.52, 0);
      // Deck 2 (Upper Suites Deck) — large panoramic windows + white frames
      b.solid(creamHullMat, new T.BoxGeometry(13.8, 1.62, 4.95), -1.8, 4.44, 0);
      b.solid(cruiseGlassMat, new T.BoxGeometry(12.6, 1.16, 5.04), -1.8, 4.48, 0);
      for (let mx = -7.6; mx <= 3.8; mx += 1.42) {
        b.solid(creamHullMat, new T.BoxGeometry(0.24, 1.28, 5.14), mx, 4.48, 0);
      }
      // Deck 3 (Sun Deck) floor slab
      b.solid(creamHullMat, new T.BoxGeometry(15.4, 0.24, 5.45), -1.6, 5.36, 0);
      // Crisp white railings along Bow, Deck 2 terrace & Sun Deck perimeter
      for (const sz of [-2.68, 2.68]) {
        b.solid(creamHullMat, new T.BoxGeometry(15.2, 0.10, 0.08), -1.6, 6.08, sz);
        b.solid(creamHullMat, new T.BoxGeometry(15.2, 0.10, 0.08), -1.6, 5.76, sz);
        b.solid(creamHullMat, new T.BoxGeometry(16.8, 0.10, 0.08), -0.9, 4.18, sz * 1.05);
      }
      // Bow railing
      b.solid(creamHullMat, new T.BoxGeometry(0.10, 0.65, 3.4), 8.2, 2.15, 0);
      // Iconic white Sun-Deck Pergola structure at aft half (matching Halong cruise reference!)
      const pergolaCols = [-7.8, -5.4, -3.0, -0.6];
      for (const px of pergolaCols) {
        for (const pz of [-2.25, 2.25]) {
          b.solid(creamHullMat, new T.BoxGeometry(0.16, 1.85, 0.16), px, 6.40, pz);
        }
        b.solid(creamHullMat, new T.BoxGeometry(0.14, 0.14, 4.66), px, 7.30, 0);
      }
      for (const pz of [-2.25, 0, 2.25]) {
        b.solid(creamHullMat, new T.BoxGeometry(7.6, 0.14, 0.16), -4.2, 7.30, pz);
      }
      // Wheelhouse / bridge cabin tucked cleanly at rear of Sun Deck
      b.solid(creamHullMat, new T.BoxGeometry(2.6, 1.05, 2.8), -6.4, 6.0, 0);
      b.solid(cruiseGlassMat, new T.BoxGeometry(2.68, 0.56, 2.88), -6.4, 6.12, 0);
      // Forward angled radar mast on Sun Deck
      b.solid(creamHullMat, new T.CylinderGeometry(0.06, 0.12, 2.6, 8).rotateZ(-0.28), 4.4, 6.6, 0);
      b.solid(creamHullMat, new T.BoxGeometry(0.12, 0.08, 1.2), 4.65, 7.25, 0);
      // 5 iconic white conical Sun-Deck & Bow Umbrellas (matching Halong cruise reference!)
      const umbrellas = [
        [2.4, 5.48, -1.25], [2.4, 5.48, 1.25],
        [6.3, 3.64, -1.2], [6.3, 3.64, 1.2],
        [7.4, 1.82, 0]
      ];
      for (const [ux, uy, uz] of umbrellas) {
        b.solid(darkMetalMat, new T.CylinderGeometry(0.03, 0.03, 1.35, 6), ux, uy + 0.68, uz);
        b.solid(umbrellaMat, new T.ConeGeometry(0.95, 0.42, 8), ux, uy + 1.38, uz);
      }
    });

    // Helper: verify deep water (outside VistaX/9KOLOR east island [122..-66..290..98] + shore shelves)
    const ensureDeepWater = (wx, wz) => {
      let x = wx, z = wz;
      for (let step = 0; step < 12; step++) {
        if (ground(x, z) < SEA_LEVEL - 1.8) break;
        // Push outward away from East Island center (210, 16) toward open ocean
        const ang = Math.atan2(z - 16, x - 210);
        x += Math.cos(ang) * 10;
        z += Math.sin(ang) * 10;
      }
      return new T.Vector3(x, SEA_LEVEL, z);
    };

    // Curated 100% deep-water routes (3–4 vessels total, strictly outside East Island [114..324, -71..114]):
    // Bigger vessel = slower speed; 3 of 4 vessels sail far out to the horizon, disappear for a varied rest window,
    // and re-enter from afar so the visible boat count & mix naturally varies (2–4 vessels) instead of feeling repetitive!
    const fleetDefs = [
      // 1. Largest: 3-Deck Halong Boutique Cruise Ship — slowest & most stately (1.10 m/s), sails through bay then far out to horizon & disappears
      { kind: 'cruise', scale: 1.05, baseSpeed: 1.10, safeR: 18.0, closed: false, restMin: 22, restMax: 42, initU: 0.30,
        pts: [[128, 290], [162, 168], [248, 154], [336, 138], [372, 54], [418, -36], [560, -140]] },
      // 2. Medium: Modern Luxury Motor Yacht — moderate smooth speed (2.75 m/s), cruises South/East bay then exits to open sea & disappears
      { kind: 'yacht', scale: 1.00, baseSpeed: 2.75, safeR: 13.0, closed: false, restMin: 12, restMax: 26, initU: 0.42,
        pts: [[520, 220], [348, 146], [238, 134], [142, 136], [218, 166], [358, 112], [410, -25], [560, -120]] },
      // 3. Smallest: Royal-Blue Sailboat #1 — nimble & fastest (4.05 m/s), gentle scenic loop in South Bay
      { kind: 'sail', scale: 1.05, baseSpeed: 4.05, safeR: 9.5, closed: true, restMin: 0, restMax: 0, initU: 0.14,
        pts: [[130, 134], [186, 152], [250, 140], [212, 124], [146, 124]] },
      // 4. Smallest: Royal-Blue Sailboat #2 — nimble (3.75 m/s), glides from North Strait past East Bay then sails away into the horizon
      { kind: 'sail', scale: 1.00, baseSpeed: 3.75, safeR: 9.5, closed: false, restMin: 10, restMax: 22, initU: 0.50,
        pts: [[182, -80], [285, -79], [348, -48], [358, 42], [386, 148], [520, 290]] }
    ];

    const boatWakeSystem = createBoatWakeSystemTSL(group);
    const vessels = fleetDefs.map((def, idx) => {
      const root = new T.Group();
      root.name = `sea-vessel-${def.kind}-${idx}`;
      const body = def.kind === 'cruise' ? makeBoutiqueCruise()
        : def.kind === 'yacht' ? makeLuxuryYacht()
        : makeSailboat();
      batchStaticGroup(body);
      body.scale.setScalar(def.scale);
      root.add(body);

      const hullLen = (def.kind === 'cruise' ? 22.4 : def.kind === 'yacht' ? 16.4 : 9.2) * def.scale;
      const hullBeam = (def.kind === 'cruise' ? 6.3 : def.kind === 'yacht' ? 4.55 : 2.75) * def.scale;

      const curvePts = def.pts.map(([x, z]) => ensureDeepWater(x, z));
      const curve = new T.CatmullRomCurve3(curvePts, !!def.closed, 'catmullrom', 0.45);
      const curveLen = Math.max(1, curve.getLength());

      const initPos = curve.getPointAt(def.initU);
      const initTan = curve.getTangentAt(def.initU);
      const initHeading = Math.atan2(-initTan.z, initTan.x);
      root.position.set(initPos.x, SEA_LEVEL, initPos.z);
      root.rotation.y = initHeading;
      group.add(root);

      return {
        root,
        body,
        hullLen,
        hullBeam,
        kind: def.kind,
        baseScale: def.scale,
        closed: !!def.closed,
        restMin: def.restMin,
        restMax: def.restMax,
        restTimer: 0,
        curve,
        curveLen,
        u: def.initU,
        baseSpeed: def.baseSpeed,
        speed: def.baseSpeed,
        safeR: def.safeR,
        lateralOffset: 0,
        heading: initHeading,
        prevHeading: initHeading,
        pos: initPos.clone(),
        dir: new T.Vector3(Math.cos(initHeading), 0, -Math.sin(initHeading)),
        bobSeed: idx * 1.73 + 0.4,
        cycleCount: 0
      };
    });

    const tmpPt = new T.Vector3();
    const tmpTan = new T.Vector3();
    const tmpDiff = new T.Vector3();

    group.userData.tick = (t, dtRaw) => {
      const dt = Math.min(Math.max(dtRaw || 0.016, 0.001), 0.06);

      // 1. Collision-free speed yielding + gentle lateral separation among currently active (visible) vessels
      for (let i = 0; i < vessels.length; i++) {
        const a = vessels[i];
        if (a.restTimer > 0) continue;
        // Natural gentle speed modulation along route (bigger vessels keep steadier speed)
        const modAmp = a.kind === 'cruise' ? 0.08 : a.kind === 'yacht' ? 0.14 : 0.18;
        let targetSpeed = a.baseSpeed * (0.94 + modAmp * Math.sin(t * 0.22 + a.bobSeed));
        let targetLat = 0;

        for (let j = 0; j < vessels.length; j++) {
          if (i === j) continue;
          const b = vessels[j];
          if (b.restTimer > 0) continue;
          tmpDiff.subVectors(b.pos, a.pos);
          const dist = Math.hypot(tmpDiff.x, tmpDiff.z);
          const guardDist = a.safeR + b.safeR + 18.0;
          if (dist < guardDist && dist > 0.01) {
            const nx = tmpDiff.x / dist, nz = tmpDiff.z / dist;
            const aheadDot = a.dir.x * nx + a.dir.z * nz;
            const rightDot = -a.dir.z * nx + a.dir.x * nz;
            const prox = 1.0 - dist / guardDist;
            if (aheadDot > -0.15) {
              const yieldFactor = T.MathUtils.clamp(1.0 - prox * 1.15, 0.15, 1.0);
              targetSpeed = Math.min(targetSpeed, a.baseSpeed * yieldFactor);
            }
            targetLat += (rightDot >= 0 ? -1 : 1) * prox * 7.5;
          }
        }

        a.speed = T.MathUtils.lerp(a.speed, targetSpeed, 1 - Math.exp(-dt * 2.2));
        a.lateralOffset = T.MathUtils.lerp(a.lateralOffset, T.MathUtils.clamp(targetLat, -8.5, 8.5), 1 - Math.exp(-dt * 1.8));
      }

      // 2. Advance along deep-water spline, handle horizon exit/re-entry rest cycles, buoyancy & speed-based wake
      for (let i = 0; i < vessels.length; i++) {
        const v = vessels[i];
        if (v.restTimer > 0) {
          v.restTimer -= dt;
          v.root.visible = false;
          if (v.restTimer <= 0) {
            // Re-enter smoothly from the far horizon end of the route
            v.u = 0.001;
            v.lateralOffset = 0;
            v.speed = v.baseSpeed;
            v.curve.getPointAt(v.u, tmpPt);
            v.curve.getTangentAt(v.u, tmpTan);
            v.heading = Math.atan2(-tmpTan.z, tmpTan.x);
            v.root.visible = true;
          } else {
            continue;
          }
        }

        const nextU = v.u + (v.speed * dt) / v.curveLen;
        if (v.closed) {
          v.u = nextU % 1;
        } else if (nextU >= 0.998) {
          // Vessel has sailed far out to the horizon -> disappear cleanly for a varied rest window
          v.cycleCount++;
          const rHash = Math.abs(Math.sin((i + 1) * 19.37 + v.cycleCount * 7.13));
          v.restTimer = v.restMin + rHash * (v.restMax - v.restMin);
          v.root.visible = false;
          continue;
        } else {
          v.u = nextU;
        }

        v.curve.getPointAt(v.u, tmpPt);
        v.curve.getTangentAt(v.u, tmpTan);
        tmpTan.y = 0;
        if (tmpTan.lengthSq() > 1e-6) tmpTan.normalize();

        // Apply lateral collision-avoidance offset perpendicular to path (clamped to deep water so vessels NEVER touch land!)
        const rx = -tmpTan.z, rz = tmpTan.x;
        let wx = tmpPt.x + rx * v.lateralOffset;
        let wz = tmpPt.z + rz * v.lateralOffset;
        if (ground(wx, wz) > SEA_LEVEL - 1.6) {
          wx = tmpPt.x;
          wz = tmpPt.z;
          v.lateralOffset *= 0.6;
        }

        // Smooth heading interpolation
        const desiredHeading = Math.atan2(-tmpTan.z, tmpTan.x);
        let dH = desiredHeading - v.heading;
        while (dH > Math.PI) dH -= Math.PI * 2;
        while (dH < -Math.PI) dH += Math.PI * 2;
        v.prevHeading = v.heading;
        v.heading += dH * (1 - Math.exp(-dt * 3.8));

        v.pos.set(wx, SEA_LEVEL, wz);
        v.dir.set(Math.cos(v.heading), 0, -Math.sin(v.heading));

        // Smoothly shrink/fade at the far horizon endpoints (first & last 7% of open routes) so disappearing feels seamless
        let horizonVis = 1.0;
        if (!v.closed) {
          horizonVis = T.MathUtils.smoothstep(v.u, 0.0, 0.07) * (1.0 - T.MathUtils.smoothstep(v.u, 0.92, 0.998));
        }
        v.root.visible = horizonVis > 0.02;
        v.body.scale.setScalar(v.baseScale * (0.25 + 0.75 * horizonVis));

        // Realistic buoyancy bobbing + subtle turn banking / sail heel + bow lift with speed
        // Speed normalized to ~4.3 m/s (nimble sailboat = strong vivid wake, slow cruise ship = calm gentle wake)
        const speedNorm = T.MathUtils.clamp(v.speed / 4.3, 0.0, 1.0);
        const turnRate = T.MathUtils.clamp(dH / Math.max(dt, 0.016), -0.8, 0.8);
        const bobAmp = v.kind === 'cruise' ? 0.045 : v.kind === 'yacht' ? 0.075 : 0.11;
        const bobY = Math.sin(t * 1.45 + v.bobSeed) * bobAmp;
        const wavePitch = Math.sin(t * 1.15 + v.bobSeed * 1.3) * 0.016 + (v.kind === 'yacht' ? speedNorm * 0.024 : 0);
        const sailHeel = v.kind === 'sail' ? 0.055 * (0.5 + 0.5 * speedNorm) : 0;
        const waveRoll = Math.cos(t * 1.05 + v.bobSeed) * (v.kind === 'cruise' ? 0.010 : 0.026) + turnRate * 0.09 + sailHeel;

        v.root.position.set(wx, SEA_LEVEL + bobY, wz);
        v.root.rotation.y = v.heading;
        v.body.rotation.z = wavePitch;
        v.body.rotation.x = waveRoll;

        // Emit world-anchored Genshin/BotW cellular foam V-wake & bow froth (curves naturally behind turning vessels!)
        boatWakeSystem.emitVessel(v, dt, SEA_LEVEL, speedNorm, horizonVis);
      }
      boatWakeSystem.tick(t, dt);
    };

    return group;
  }

  return {build, park, boats};
}
