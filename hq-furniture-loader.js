import * as T from 'three';
import { GLTFLoader } from './vendor/GLTFLoader.js';
import { DRACOLoader } from './vendor/DRACOLoader.js';

/**
 * Lazy-loaded, performance-first 3D furniture kit for AN PHIM HQ:
 * - Combines curated hero pieces from optimized hq-office-furniture.glb (8.39 MB, down from 43.9 MB)
 *   and 60s_office_props.glb (1.46 MB).
 * - Only downloads when the user opens AN PHIM HQ interior (zero cost on initial Campus load).
 * - Each piece is normalized once to Bottom-Center Pivot (minY = 0) and cloned on demand.
 */

const loader = new GLTFLoader();
const draco = new DRACOLoader();
draco.setDecoderPath('./vendor/draco/gltf/');
loader.setDRACOLoader(draco);

const OFFICE_URL = './models/kit/hq-office-furniture.glb';
const PROPS_URL = './models/kit/60s_office_props.glb';

// Mapping logical furniture keys -> { pack, nodeName, rotY }
const HQ_FURNITURE_MAP = {
  // From hq-office-furniture.glb (isometric_office)
  reception:      { pack: 'office', node: 'Reception_4', rotY: 0 },
  meetingTable:   { pack: 'office', node: 'Meeting table_490', rotY: 0 },
  projector:      { pack: 'office', node: 'Projector_498', rotY: 0 },
  ceoDesk:        { pack: 'office', node: 'simple_desk.000_586', rotY: 0 },
  ceoChair:       { pack: 'office', node: 'Office_Chair_Final_PBR_508', rotY: 0 },
  staffDesk:      { pack: 'office', node: 'Desk.010_247', rotY: 0 },
  staffChair:     { pack: 'office', node: 'OfficeChair_Modern.012_331', rotY: 0 },
  sofa:           { pack: 'office', node: 'couch1_207', rotY: 0 },
  armchair:       { pack: 'office', node: 'Armchair_208', rotY: 0 },
  printer:        { pack: 'office', node: 'printer.001_14', rotY: 0 },
  waterDispenser: { pack: 'office', node: 'water despencer_9', rotY: 0 },
  fileCabinet:    { pack: 'office', node: 'Cabinet1.001_43', rotY: 0 },
  bookshelf:      { pack: 'office', node: 'Cabinet1.011_87', rotY: 0 },
  wardrobe:       { pack: 'office', node: 'wardrobe_507', rotY: 0 },
  wallClock:      { pack: 'office', node: 'Clock_212', rotY: 0 },

  // From 60s_office_props.glb (retro film/office charm)
  monstera:       { pack: 'props', node: 'Cylinder.003', rotY: 0 },
  coffeeMaker:    { pack: 'props', node: 'Cube.004', rotY: 0 },
  filmCabinetA:   { pack: 'props', node: 'Cube.022', rotY: 0 },
  filmCabinetB:   { pack: 'props', node: 'Cube.000', rotY: 0 },
  leatherChair:   { pack: 'props', node: 'Cube.021', rotY: 0 },
  corkboard:      { pack: 'props', node: 'Cube.11647', rotY: 0 },
  exitSign:       { pack: 'props', node: 'Cube.006', rotY: 0 },
};

let loadPromise = null;
const packs = { office: null, props: null };
const protoCache = new Map();

function loadGlbSafe(url) {
  return new Promise(resolve => {
    loader.load(
      url,
      gltf => {
        if (gltf?.scene) gltf.scene.updateMatrixWorld(true);
        resolve(gltf || null);
      },
      undefined,
      () => resolve(null)
    );
  });
}

export function ensureHqFurnitureLoaded() {
  if (!loadPromise) {
    loadPromise = Promise.all([loadGlbSafe(OFFICE_URL), loadGlbSafe(PROPS_URL)]).then(([office, props]) => {
      packs.office = office;
      packs.props = props;
      return packs;
    });
  }
  return loadPromise;
}

function normName(s) {
  return String(s || '').replace(/[\.\:\s_-]+/g, '').toLowerCase();
}

function findNode(scene, targetName) {
  let found = null;
  scene.traverse(o => {
    if (!found && o.name === targetName) found = o;
  });
  if (!found) {
    const tn = normName(targetName);
    scene.traverse(o => {
      if (!found && normName(o.name) === tn) found = o;
    });
  }
  return found;
}

function getPrototype(key) {
  if (protoCache.has(key)) return protoCache.get(key);
  const spec = HQ_FURNITURE_MAP[key];
  if (!spec) return null;
  const packGltf = packs[spec.pack];
  if (!packGltf?.scene) return null;

  const src = findNode(packGltf.scene, spec.node);
  if (!src) return null;

  packGltf.scene.updateMatrixWorld(true);
  const wp = new T.Vector3(), wq = new T.Quaternion(), ws = new T.Vector3();
  src.matrixWorld.decompose(wp, wq, ws);

  const clone = src.clone(true);
  clone.position.copy(wp);
  clone.quaternion.copy(wq);
  clone.scale.copy(ws);

  const inner = new T.Group();
  inner.add(clone);
  const wrapper = new T.Group();
  wrapper.add(inner);
  wrapper.updateMatrixWorld(true);

  const box = new T.Box3().setFromObject(inner);
  if (box.isEmpty()) return null;
  const center = box.getCenter(new T.Vector3());
  inner.position.set(-center.x, -box.min.y, -center.z);
  if (spec.rotY) wrapper.rotation.y = spec.rotY;
  wrapper.updateMatrixWorld(true);

  // Performance-tuned PBR setup: receiveShadow on, castShadow only on larger hero pieces
  const sz = box.getSize(new T.Vector3());
  const cast = Math.max(sz.x, sz.y, sz.z) > 0.45;
  wrapper.traverse(c => {
    if (!c.isMesh) return;
    c.castShadow = cast;
    c.receiveShadow = true;
    const mats = Array.isArray(c.material) ? c.material : [c.material];
    mats.forEach(m => {
      if (!m) return;
      if (m.map) m.map.colorSpace = T.SRGBColorSpace;
      if (m.roughness === 0) m.roughness = 0.55;
      m.needsUpdate = true;
    });
  });

  protoCache.set(key, wrapper);
  return wrapper;
}

function fitToBox(proto, targetW, targetH, targetD, rotY = 0, allowAutoRotate = true) {
  const inst = new T.Group();
  const child = proto.clone(true);
  inst.add(child);
  inst.updateMatrixWorld(true);

  const rawBox = new T.Box3().setFromObject(child);
  const rawSz = rawBox.getSize(new T.Vector3());

  // Auto-align long axis with target footprint if requested
  let extraRot = rotY;
  if (allowAutoRotate && targetW && targetD) {
    const targetLongX = targetW > targetD * 1.15;
    const targetLongZ = targetD > targetW * 1.15;
    const rawLongX = rawSz.x > rawSz.z * 1.15;
    const rawLongZ = rawSz.z > rawSz.x * 1.15;
    if ((targetLongX && rawLongZ) || (targetLongZ && rawLongX)) {
      extraRot += Math.PI / 2;
    }
  }
  child.rotation.y += extraRot;
  inst.updateMatrixWorld(true);

  const box1 = new T.Box3().setFromObject(child);
  const sz1 = box1.getSize(new T.Vector3());
  const scales = [];
  if (targetW > 0 && sz1.x > 0.001) scales.push(targetW / sz1.x);
  if (targetH > 0 && sz1.y > 0.001) scales.push(targetH / sz1.y);
  if (targetD > 0 && sz1.z > 0.001) scales.push(targetD / sz1.z);
  const s = scales.length ? Math.min(...scales) : 1;
  child.scale.multiplyScalar(s);
  inst.updateMatrixWorld(true);

  const box2 = new T.Box3().setFromObject(child);
  const c2 = box2.getCenter(new T.Vector3());
  child.position.x -= c2.x;
  child.position.y -= box2.min.y;
  child.position.z -= c2.z;
  inst.updateMatrixWorld(true);
  return inst;
}

/**
 * Mounts a curated GLB furniture item into `parent` scaled cleanly to [targetW, targetH, targetD].
 * If the pack is still lazy-loading, optionally draws `fallbackFn(holder)` first and swaps seamlessly once ready.
 */
export function mountHqGlb(parent, key, { w = 0, h = 0, d = 0, x = 0, y = 0, z = 0, rotY = 0, autoRotate = true, fallback = null } = {}) {
  const holder = new T.Group();
  holder.name = `hq-glb-${key}`;
  holder.position.set(x, y, z);
  parent.add(holder);

  const attach = () => {
    const proto = getPrototype(key);
    if (!proto) return false;
    while (holder.children.length) holder.remove(holder.children[0]);
    holder.add(fitToBox(proto, w, h, d, rotY, autoRotate));
    return true;
  };

  if (!attach()) {
    if (typeof fallback === 'function') fallback(holder);
    ensureHqFurnitureLoaded().then(() => {
      if (holder.parent) attach();
    });
  }
  return holder;
}

let cachedWalnutMat = null;

/**
 * Rich, zero-download procedural Walnut Plank PBR material for AN PHIM HQ floors.
 */
export function createWalnutFloorMaterial() {
  if (cachedWalnutMat) return cachedWalnutMat;

  const cv = document.createElement('canvas');
  cv.width = 512;
  cv.height = 512;
  const ctx = cv.getContext('2d');

  // Rich walnut base matching isometric_office hardwood
  ctx.fillStyle = '#5c3820';
  ctx.fillRect(0, 0, 512, 512);

  const rows = 8;
  const rowH = 512 / rows;
  const plankPalette = ['#6b4226', '#5e3920', '#73482b', '#56321b', '#674025', '#704629', '#5b371f', '#653e23'];

  for (let r = 0; r < rows; r++) {
    const y0 = r * rowH;
    const offset = ((r * 137) % 256);
    const cols = 3;
    const colW = 512 / cols;

    for (let c = -1; c <= cols; c++) {
      const x0 = c * colW + offset - 128;
      ctx.fillStyle = plankPalette[(r * 3 + c + 8) % plankPalette.length];
      ctx.fillRect(x0, y0, colW, rowH);

      // Subtle wood grain streaks inside each plank
      for (let g = 0; g < 18; g++) {
        const gy = y0 + (g + 0.5) * (rowH / 18);
        ctx.fillStyle = g % 2 === 0 ? 'rgba(34, 18, 8, 0.14)' : 'rgba(150, 102, 62, 0.10)';
        ctx.fillRect(x0 + 2, gy, colW - 4, 1.4);
      }

      // Vertical plank end-seam
      ctx.fillStyle = 'rgba(26, 13, 6, 0.45)';
      ctx.fillRect(x0, y0, 1.5, rowH);
    }

    // Horizontal plank bevel seam
    ctx.fillStyle = 'rgba(26, 13, 6, 0.50)';
    ctx.fillRect(0, y0, 512, 1.8);
    ctx.fillStyle = 'rgba(176, 126, 82, 0.14)';
    ctx.fillRect(0, y0 + 1.8, 512, 1.0);
  }

  const tex = new T.CanvasTexture(cv);
  tex.wrapS = T.RepeatWrapping;
  tex.wrapT = T.RepeatWrapping;
  tex.colorSpace = T.SRGBColorSpace;
  tex.anisotropy = 8;

  cachedWalnutMat = new T.MeshStandardMaterial({
    map: tex,
    color: 0xffffff,
    roughness: 0.52,
    metalness: 0.04,
  });
  return cachedWalnutMat;
}
