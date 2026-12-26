import * as T from 'three';
import {createGhibliTreeParts, getGhibliCanopyMaterial} from './ghibli-foliage.js';
import {createAnPhim3DLogo} from './anphim-logo-3d.js';
import {applyArchSurfaceTSL, archGlassUniformsTSL, applyHqNightShellCutoutTSL, applyBankNightShellCutoutTSL} from './tsl-shaders/tsl-architecture.js';
import {registerArchPalette, getSharedMat} from './shared-materials.js';
import {buildHqNightInteriorShowcase} from './hq-night-interior.js';
import {buildBankNightInteriorShowcase} from './bank-night-interior.js';

let _archBushGeo = null;
function getArchBushGeo() {
  if (!_archBushGeo) _archBushGeo = createGhibliTreeParts('bush').canopy;
  return _archBushGeo;
}

/**
 * World-space tri-planar procedural architectural surface shader in TSL (WebGPU + WebGL2 fallback).
 * Kinds: 'plaster' | 'stone' | 'wood' | 'terracotta' | 'roof' | 'glass'
 */
export const applyArchSurface = applyArchSurfaceTSL;

/**
 * Shared TSL uniforms for architectural glass reflections, wired to live skyDome uniforms in main.js.
 */
export const archGlassUniforms = archGlassUniformsTSL;

// Shared Master Material Palette cache (12 core architectural materials reused across all 10 campus buildings!)
const _masterArchPaletteCache = new Map();

export function createArchitecture(P) {
  const glassHex = P.colors.referenceGlass || P.colors.glass || '#286454';
  const accentHex = P.colors.brandOrange || '#D97236';
  const paletteKey = `${glassHex}|${accentHex}|${P.colors.plaster || ''}`;

  const cloneArch = (source, extraUserData = null) => {
    const c = source.clone();
    c.userData = {...(source.userData || {}), ...(extraUserData || {})};
    return c;
  };

  let M = _masterArchPaletteCache.get(paletteKey);
  if (!M) {
    const mat = (hex, rough = 0.78, metal = 0) => new T.MeshStandardNodeMaterial({
      color: hex,
      roughness: rough,
      metalness: metal
    });
    // Unified Campus Master Material Palette (10 tòa trụ sở dùng chung bộ vật liệu chuẩn AN PHIM HQ — giảm tối đa WebGPU pipelines!)
    const travertine   = applyArchSurface(mat('#F6F4EF', 0.50, 0.0), 'travertine');                  // #1 Honed Ivory Travertine PBR (Toàn bộ tường, mái, bệ đế 10 tòa)
    const cream        = travertine;                                                                  // Dùng chung Travertine (bỏ shader plaster dư thừa)
    const stone        = travertine;                                                                  // Dùng chung Travertine (bỏ shader stone dư thừa)
    const glass        = applyArchSurface(mat('#2F847C', 0.08, 0.16), 'glass');                      // #2 Architectural Jade-Teal Glass + 360° Campus Reflection
    const dark         = applyArchSurface(mat('#1F2428', 0.42, 0.58), 'roof');                       // #3 Matte Black Iron Frame
    const walk         = applyArchSurface(mat('#9A6B46', 0.65, 0.0), 'wood');                        // #4 Warm Cedar Wood
    const gold         = mat(P.colors.brass || '#C4A469', 0.30, 0.75);                               // #5 Brushed Brass
    const orange       = applyArchSurface(mat('#F27C38', 0.28, 0.34), 'anodized');                   // #6 AN PHIM Bright Anodized Aluminium Orange PBR
    const terracotta   = applyArchSurface(mat('#EA9E74', 0.78, 0.0), 'rooftiles');                   // Mái ngói đất nung PBR chuẩn (Poly Haven clay_roof_tiles_02)
    const umbrellaFabric = applyArchSurface(mat('#F5ECD9', 0.88, 0.0), 'fabric');                    // Vải dù ngoài trời PBR chuẩn (Poly Haven cotton_jersey)
    umbrellaFabric.side = T.DoubleSide;
    const plasterPbr   = applyArchSurface(mat('#E6E3DD', 0.86, 0.0), 'stucco');                      // Vữa Plaster nhám PBR chuẩn (Poly Haven white_stucco_02)
    const rockPbr      = applyArchSurface(mat('#9C9284', 0.84, 0.0), 'rock');                        // Đá Rock tự nhiên PBR chuẩn (Poly Haven rock_08)
    const burlapPbr    = applyArchSurface(mat('#B99B72', 0.92, 0.0), 'burlap');                      // Vải Bố dệt thô PBR chuẩn (Poly Haven hessian_230)
    burlapPbr.side = T.DoubleSide;
    const tealRoof     = applyArchSurface(mat('#2B6E63', 0.55, 0.08), 'roof');                       // #7 Deep Teal Roof
    const roofDark     = applyArchSurface(mat('#3F484E', 0.58, 0.22), 'roof');                       // #8 Charcoal Slate Roof
    const warmLamp     = new T.MeshStandardNodeMaterial({ color: '#FFF6E5', emissive: '#FFD993', emissiveIntensity: 2.2, roughness: 0.20 }); // #9 Architectural Warm-White LED
    const frostedGlass = new T.MeshStandardNodeMaterial({ color: '#78B8A8', transparent: true, opacity: 0.44, roughness: 0.14, metalness: 0.15, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1.5, polygonOffsetUnits: -2.5 }); // #10 Frosted Glass

    // Shared procedural CanvasTexture cho tấm pin năng lượng mặt trời (1 mesh duy nhất/tấm -> nhẹ hơn 83%, 0% chớp z-fighting!)
    let solarPanelMat;
    if (typeof document !== 'undefined') {
      const sc = document.createElement('canvas');
      sc.width = 512; sc.height = 512;
      const ctx = sc.getContext('2d');
      // Viền khung nhôm xám rêu mảnh bên ngoài
      ctx.fillStyle = '#9BA8A2';
      ctx.fillRect(0, 0, 512, 512);
      // Nền tế bào quang điện xanh rêu đậm (đồng bộ bảng màu Campus AN PHIM)
      const grad = ctx.createLinearGradient(0, 0, 512, 512);
      grad.addColorStop(0, '#1D3E33');
      grad.addColorStop(0.5, '#142D25');
      grad.addColorStop(1, '#21473A');
      ctx.fillStyle = grad;
      ctx.fillRect(16, 16, 480, 480);
      // Lưới cell pin (4 cột x 6 hàng) ánh xanh bạc dịu
      ctx.strokeStyle = 'rgba(182, 212, 198, 0.58)';
      ctx.lineWidth = 4;
      for (let c = 1; c < 4; c++) {
        const x = 16 + c * (480 / 4);
        ctx.beginPath(); ctx.moveTo(x, 16); ctx.lineTo(x, 496); ctx.stroke();
      }
      for (let r = 1; r < 6; r++) {
        const y = 16 + r * (480 / 6);
        ctx.beginPath(); ctx.moveTo(16, y); ctx.lineTo(496, y); ctx.stroke();
      }
      // Đường busbar mảnh bên trong từng cell
      ctx.strokeStyle = 'rgba(160, 198, 180, 0.22)';
      ctx.lineWidth = 1.5;
      for (let c = 0; c < 4; c++) {
        const cx = 16 + (c + 0.5) * (480 / 4);
        ctx.beginPath(); ctx.moveTo(cx, 16); ctx.lineTo(cx, 496); ctx.stroke();
      }
      // Viền mảnh phân tách khung
      ctx.strokeStyle = '#4B6359';
      ctx.lineWidth = 4;
      ctx.strokeRect(16, 16, 480, 480);
      const stx = new T.CanvasTexture(sc);
      stx.colorSpace = T.SRGBColorSpace;
      stx.anisotropy = 4;
      solarPanelMat = new T.MeshStandardNodeMaterial({
        map: stx,
        roughness: 0.24,
        metalness: 0.38
      });
    } else {
      solarPanelMat = mat('#18362C', 0.24, 0.38);
    }

    const mossGreen = mat('#3F6E42', 0.86, 0.0); // Xanh rêu thực vật tự nhiên (không bị chuyển đen như M.dark)
    const hvacMetal = mat('#D8DFE5', 0.42, 0.32); // Vỏ thép sơn tĩnh điện xám sáng cho dàn nóng máy lạnh trên mái

    M = {
      travertine,
      concrete: travertine,
      cream,
      stone,
      glass,
      moss: mossGreen,
      hvacMetal,
      orange,
      dark,
      metal: dark,
      white: cream,
      walk,
      terracotta,
      umbrellaFabric,
      plasterPbr,
      rockPbr,
      burlapPbr,
      roofDark,
      tealRoof,
      warmLamp,
      frostedGlass,
      solarFrame: mat('#94a3b8', 0.35, 0.60),
      solarCell: solarPanelMat,
      bankGreen: tealRoof,
      supabaseGreen: new T.MeshStandardNodeMaterial({ color: '#3ECF8E', roughness: 0.20, metalness: 0.20, emissive: '#166534', emissiveIntensity: 0.25 }),
      supabaseDark: tealRoof,
      metaBlue: mat('#0081FB', 0.25, 0.35),
      gold
    };
    _masterArchPaletteCache.set(paletteKey, M);
  }
  registerArchPalette(M);

  const boxes = new Map();
  const cylinders = new Map();
  // Khối lớn (thân nhà, cánh nhà, tấm mái) được bo 4 cạnh đứng để ra dáng "chunky" như ảnh tham chiếu; chi tiết nhỏ vẫn là hộp vuông.
  // Hình bo nằm trong mặt phẳng XZ, đùn theo Y và canh giữa quanh gốc, đúng quy ước của BoxGeometry.
  // Mặt bên lùi vào 0.008: nhiều chi tiết (cánh kính, băng tường) được dựng trùng mặt với thân nhà, lùi vào để chúng luôn nằm trên, không bị chớp mặt.
  function chunkyBox(w, h, d) {
    const r = Math.min(0.45, w * 0.12, d * 0.12), hw = w / 2 - 0.008, hd = d / 2 - 0.008, shape = new T.Shape();
    shape.moveTo(-hw + r, -hd);
    shape.lineTo(hw - r, -hd);
    shape.absarc(hw - r, -hd + r, r, -Math.PI / 2, 0);
    shape.lineTo(hw, hd - r);
    shape.absarc(hw - r, hd - r, r, 0, Math.PI / 2);
    shape.lineTo(-hw + r, hd);
    shape.absarc(-hw + r, hd - r, r, Math.PI / 2, Math.PI);
    shape.lineTo(-hw, -hd + r);
    shape.absarc(-hw + r, -hd + r, r, Math.PI, Math.PI * 1.5);
    const geo = new T.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false, curveSegments: 3 });
    geo.rotateX(-Math.PI / 2);
    geo.translate(0, -h / 2, 0);
    // Trả về BufferGeometry thường: main.js nhận diện "vai" HQ bằng geometry.type === 'ExtrudeGeometry'
    const outGeo = new T.BufferGeometry().copy(geo);
    outGeo.userData.chunkyBoxRadius = +r.toFixed(3);
    return outGeo;
  }
  function box(g, w, h, d, x, y, z, m = M.cream) {
    const chunky = w >= 2.4 && d >= 2.4 && h >= 0.15 && m !== M.glass, k = [w, h, d, chunky].join('/');
    if (!boxes.has(k)) boxes.set(k, chunky ? chunkyBox(w, h, d) : new T.BoxGeometry(w, h, d));
    const b = new T.Mesh(boxes.get(k), m);
    b.position.set(x, y + h / 2, z);
    b.castShadow = b.receiveShadow = true;
    g.add(b);
    return b;
  }

  // Khối góc bo từng cạnh đứng khớp 1:1 cung bo chunkyBox (curveSegments = 3) cho khung rỗng ban đêm (f1Hollow)
  function roundedCornerBox(g, x0, x1, y, h, z0, z1, radii = {}, m = M.cream) {
    const w = x1 - x0, d = z1 - z0;
    const hw = w * 0.5, hd = d * 0.5;
    let rFL = Math.max(0, radii.fl || 0), rFR = Math.max(0, radii.fr || 0);
    let rBL = Math.max(0, radii.bl || 0), rBR = Math.max(0, radii.br || 0);
    const limW = Math.max(0.002, w - 0.004), limD = Math.max(0.002, d - 0.004);
    const clampPair = (a, b, lim) => (a + b > lim && a + b > 0 ? [a * lim / (a + b), b * lim / (a + b)] : [a, b]);
    [rFL, rFR] = clampPair(rFL, rFR, limW); [rBL, rBR] = clampPair(rBL, rBR, limW);
    [rFL, rBL] = clampPair(rFL, rBL, limD); [rFR, rBR] = clampPair(rFR, rBR, limD);
    const shape = new T.Shape();
    shape.moveTo(-hw + rFL, -hd);
    shape.lineTo(hw - rFR, -hd);
    if (rFR > 0.002) shape.absarc(hw - rFR, -hd + rFR, rFR, -Math.PI / 2, 0, false);
    shape.lineTo(hw, hd - rBR);
    if (rBR > 0.002) shape.absarc(hw - rBR, hd - rBR, rBR, 0, Math.PI / 2, false);
    shape.lineTo(-hw + rBL, hd);
    if (rBL > 0.002) shape.absarc(-hw + rBL, hd - rBL, rBL, Math.PI / 2, Math.PI, false);
    shape.lineTo(-hw, -hd + rFL);
    if (rFL > 0.002) shape.absarc(-hw + rFL, -hd + rFL, rFL, Math.PI, Math.PI * 1.5, false);
    shape.closePath();
    const geo = new T.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false, curveSegments: 3 });
    geo.rotateX(-Math.PI / 2);
    geo.translate(0, -h / 2, 0);
    const outGeo = new T.BufferGeometry().copy(geo);
    const b = new T.Mesh(outGeo, m);
    b.position.set((x0 + x1) * 0.5, y + h * 0.5, (z0 + z1) * 0.5);
    b.castShadow = b.receiveShadow = true;
    g.add(b);
    return b;
  }

  function cylinder(g, r, h, x, y, z, m = M.stone, n = 16) {
    const k = `${r}/${h}/${n}`;
    if (!cylinders.has(k)) cylinders.set(k, new T.CylinderGeometry(r, r, h, n));
    const b = new T.Mesh(cylinders.get(k), m);
    b.position.set(x, y + h / 2, z);
    b.castShadow = b.receiveShadow = true;
    g.add(b);
    return b;
  }

  function beam(g, a, b, w, d, m) {
    const A = new T.Vector3(...a), B = new T.Vector3(...b);
    const mesh = new T.Mesh(new T.BoxGeometry(w, A.distanceTo(B), d), m);
    mesh.position.copy(A.clone().add(B).multiplyScalar(0.5));
    mesh.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), B.sub(A).normalize());
    mesh.castShadow = true;
    g.add(mesh);
    return mesh;
  }

  function sign(g, text, w, h, x, y, z, bgColor = P.colors.brandMoss, textColor = P.colors.plaster) {
    if (typeof document === 'undefined') {
      const mesh = new T.Mesh(new T.PlaneGeometry(w, h), M.moss);
      mesh.position.set(x, y, z);
      g.add(mesh);
      return mesh;
    }
    const c = document.createElement('canvas');
    c.width = 1024; c.height = 192;
    const ctx = c.getContext('2d');
    ctx.fillStyle = bgColor;
    ctx.fillRect(0, 0, 1024, 192);
    ctx.fillStyle = textColor;
    ctx.font = 'bold 125px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 512, 100, 980);
    const tx = new T.CanvasTexture(c);
    tx.colorSpace = T.SRGBColorSpace;
    const mesh = new T.Mesh(new T.PlaneGeometry(w, h), new T.MeshBasicMaterial({ map: tx }));
    mesh.position.set(x, y, z);
    g.add(mesh);
    return mesh;
  }

  function windows(g, w, h, d, x, y, z, rows = 2, cols = 4, glassMat = M.glass) {
    const alongX = w >= d;
    const pane = box(g, w, h, d, x, y, z, glassMat);
    pane.userData.windowPane = {alongX, rows, cols};
    if (glassMat?.userData?.hqFloor1Glass) {
      pane.userData.hqFloor1Glass = true;
      pane.userData.noBatch = true;
    }
    if (alongX) {
      for (let i = 0; i <= cols; i++) box(g, 0.12, h + 0.1, d + 0.09, x - w / 2 + i * w / cols, y - 0.04, z, M.cream);
      for (let i = 1; i < rows; i++) box(g, w + 0.06, 0.115, d + 0.10, x, y + i * h / rows, z, M.cream);
    } else {
      for (let i = 0; i <= cols; i++) box(g, w + 0.09, h + 0.1, 0.12, x, y - 0.04, z - d / 2 + i * d / cols, M.cream);
      for (let i = 1; i < rows; i++) box(g, w + 0.10, 0.115, d + 0.06, x, y + i * h / rows, z, M.cream);
    }
    return pane;
  }

  function front(g, w, h, d, rows = 2, cols = 4) {
    windows(g, w - 0.45, h - 0.6, 0.07, 0, 0.3, d / 2 + 0.025, rows, cols);
  }

  function entry(g, w, z, h = 2) {
    windows(g, w, h, 0.12, 0, 0.1, z, 1, 2);
    box(g, w + 0.5, 0.18, 1.1, 0, h + 0.12, z + 0.35, M.orange);
  }

  function shell(g, w, h, d, rows = 2, cols = 4) {
    box(g, w, h, d, 0, 0, 0);
    front(g, w, h, d, rows, cols);
    windows(g, 0.07, h - 0.7, d - 0.5, w / 2 + 0.025, 0.3, 0, rows, cols);
    box(g, w + 0.25, 0.2, d + 0.25, 0, h, 0);
  }

  // ==========================================
  // --- STYLIZED 5-LAYER PARCEL PREFAB KIT ---
  // ==========================================

  // Layer 1: Courtyard Apron Pad with Curb & Perimeter Shading
  function apronPad(g, w, d, options = {}) {
    const curbW = options.curbWidth || 0.22;
    const curbH = options.curbHeight || 0.08;
    const padThickness = options.padThickness || 0.12;
    const padMat = options.material || M.walk;
    const curbMat = options.curbMaterial || M.stone;
    const entranceW = options.entranceWidth || 3.2;

    // 1. Warm Apron Slab (Tầng sân gạch cam ấm tiếp địa)
    box(g, w, padThickness, d, 0, 0, 0, padMat);

    // 2. Perimeter Stone Curb (Bó vỉa đá xám ấm)
    // Back curb
    box(g, w + curbW * 2, curbH, curbW, 0, padThickness, -d / 2 - curbW / 2, curbMat);
    // Left curb
    box(g, curbW, curbH, d, -w / 2 - curbW / 2, padThickness, 0, curbMat);
    // Right curb
    box(g, curbW, curbH, d, w / 2 + curbW / 2, padThickness, 0, curbMat);
    // Front curb wings
    const frontWingW = (w - entranceW) / 2;
    if (frontWingW > 0.3) {
      box(g, frontWingW, curbH, curbW, -w / 2 + frontWingW / 2, padThickness, d / 2 + curbW / 2, curbMat);
      box(g, frontWingW, curbH, curbW, w / 2 - frontWingW / 2, padThickness, d / 2 + curbW / 2, curbMat);
    }
  }

  // Layer 2 & 3: Chunky Stylized Massing Body & Parapet
  function stylizedShell(g, w, h, d, options = {}) {
    const plinthH = options.plinthHeight || 0.40;
    const plinthExt = options.plinthExtend || 0.16;
    const parapetH = options.parapetHeight || 0.42;
    const parapetExt = options.parapetExtend || 0.30; // >= 0.28m chunky overhang
    const beltLevels = options.beltLevels || [];
    const bodyMat = options.bodyMaterial || M.cream;
    const plinthMat = options.plinthMaterial || M.stone;
    const trimMat = options.trimMaterial || M.orange;

    // Plinth base
    box(g, w + plinthExt * 2, plinthH, d + plinthExt * 2, 0, 0, 0, plinthMat);
    // Main wall body
    const bodyH = h - plinthH;
    box(g, w, bodyH, d, 0, plinthH, 0, bodyMat);

    // Dark belt courses
    for (const by of beltLevels) {
      if (by > plinthH && by < h) {
        box(g, w + 0.10, 0.14, d + 0.10, 0, by, 0, M.moss);
        box(g, w + 0.14, 0.05, d + 0.14, 0, by + 0.045, 0, trimMat);
      }
    }

    if (options.noParapet) {
      // Mái ngói dốc: chỉ giữ 1 gờ diềm mái mảnh gọn (0.12m) đỡ trực tiếp mái ngói, bỏ hẳn 3 lớp viền mái bằng (cam/trắng/lớp đệm)!
      box(g, w + 0.24, 0.12, d + 0.24, 0, h - 0.06, 0, bodyMat);
    } else {
      // Chunky Parapet (chỉ dùng cho tòa mái bằng)
      box(g, w + parapetExt * 1.4, 0.16, d + parapetExt * 1.4, 0, h - 0.04, 0, plinthMat);
      box(g, w + parapetExt * 2, parapetH, d + parapetExt * 2, 0, h + 0.10, 0, bodyMat);
      box(g, w + parapetExt * 2 + 0.06, 0.08, d + parapetExt * 2 + 0.06, 0, h + 0.10 + parapetH, 0, trimMat);
      // Recessed roof surface
      box(g, w + 0.08, 0.04, d + 0.08, 0, h + 0.06, 0, M.stone);
    }
  }

  // Layer 4: Recessed Glazing (Deep Teal Window Units)
  function recessedWindows(g, w, h, d, x, y, z, rows = 2, cols = 4, options = {}) {
    const glassMat = options.glassMaterial || M.glass;
    const mullionMat = options.mullionMaterial || M.cream;
    const sillMat = M.stone;
    const isSide = options.axis === 'z';
    const depth = options.depth || 0.14;
    const bottomY = y - h / 2;
    const topY = y + h / 2;

    if (!isSide) {
      // Mặt trước / sau (Front / Back): w theo trục X, h theo trục Y
      // 1. Tấm kính teal thanh mảnh phẳng chuẩn ở cao độ từ bottomY tới topY
      box(g, w, h, 0.06, x, bottomY, z, glassMat).userData.windowPane = {alongX:true, rows, cols};

      // 2. Nan chia ô cửa sổ (mullions) viền nổi sắc nét kể cả khi zoom xa toàn khu
      for (let c = 1; c < cols; c++) {
        box(g, 0.125, h, 0.14, x - w / 2 + c * (w / cols), bottomY, z, mullionMat);
      }
      for (let r = 1; r < rows; r++) {
        box(g, w, 0.125, 0.14, x, bottomY + r * (h / rows) - 0.0625, z, mullionMat);
      }

      // 3. Gờ bậu cửa đá (sill) và nẹp trên (lintel) ôm khít chuẩn xác
      box(g, w + 0.16, 0.14, depth + 0.08, x, bottomY - 0.14, z, sillMat);
      box(g, w + 0.16, 0.12, depth + 0.04, x, topY, z, mullionMat);
    } else {
      // Mặt bên hông (Side facade): thickness theo trục X, h theo trục Y, w theo trục Z
      // 1. Tấm kính teal thanh mảnh phẳng chuẩn
      box(g, 0.06, h, w, x, bottomY, z, glassMat).userData.windowPane = {alongX:false, rows, cols};

      // 2. Nan chia ô cửa sổ
      for (let c = 1; c < cols; c++) {
        box(g, 0.14, h, 0.125, x, bottomY, z - w / 2 + c * (w / cols), mullionMat);
      }
      for (let r = 1; r < rows; r++) {
        box(g, 0.14, 0.125, w, x, bottomY + r * (h / rows) - 0.0625, z, mullionMat);
      }

      // 3. Gờ bậu cửa đá (sill) và nẹp trên (lintel)
      box(g, depth + 0.08, 0.14, w + 0.16, x, bottomY - 0.14, z, sillMat);
      box(g, depth + 0.04, 0.12, w + 0.16, x, topY, z, mullionMat);
    }
  }

  // Layer 5: Roof Kitbash (Solar Arrays, HVAC Chillers, Planters)
  function roofKitbash(g, w, d, y, options = {}) {
    // Photovoltaic Solar Array — 1 mesh đơn dùng Texture Canvas PBR (giảm 83% mesh, 0% chớp z-fighting!)
    if (options.solar !== false) {
      const numPanels = options.solarCount || 2;
      const startX = options.solarStartX || -w * 0.22;
      for (let i = 0; i < numPanels; i++) {
        const sx = startX + i * 2.1;
        const sz = options.solarZ || -d * 0.14;
        // 2 chân đế thấp gọn chạm sàn mái (y -> y + 0.22)
        box(g, 0.08, 0.22, 1.9, sx - 0.65, y + 0.02, sz, M.dark);
        box(g, 0.08, 0.22, 1.9, sx + 0.65, y + 0.02, sz, M.dark);
        // 1 tấm pin đơn có viền nhôm + lưới cell vẽ sẵn trên texture (ngồi trên chân đế, tách hẳn 0.02m)
        const panel = new T.Mesh(new T.BoxGeometry(1.8, 0.07, 2.55), M.solarCell);
        panel.position.set(sx, y + 0.275, sz);
        panel.castShadow = panel.receiveShadow = true;
        g.add(panel);
      }
    }

    // Dàn nóng máy lạnh công nghiệp chuẩn (vỏ thép xám sáng + khe gió + lồng quạt trên đỉnh)
    if (options.hvac !== false) {
      const hx = options.hvacX || w * 0.24;
      const hz = options.hvacZ || -d * 0.18;
      box(g, 2.0, 1.05, 1.5, hx, y + 0.08, hz, M.hvacMetal);
      box(g, 2.06, 0.08, 1.56, hx, y + 1.13, hz, M.solarFrame);
      // Khe tản nhiệt mặt trước
      box(g, 1.55, 0.62, 0.04, hx, y + 0.28, hz + 0.75, M.dark);
      for (let ly = 0.36; ly <= 0.82; ly += 0.14) {
        box(g, 1.52, 0.03, 0.06, hx, y + ly, hz + 0.76, M.hvacMetal);
      }
      // 2 lồng quạt hút trên đỉnh dàn nóng
      for (const fx of [-0.48, 0.48]) {
        cylinder(g, 0.38, 0.08, hx + fx, y + 1.20, hz, M.dark, 16);
        cylinder(g, 0.30, 0.04, hx + fx, y + 1.26, hz, M.solarFrame, 12);
      }
    }

    // Rooftop Greenery Planter (botanical airy shrub style matching Campus foliage!)
    if (options.planter) {
      const px = options.planterX || -w * 0.24;
      const pz = options.planterZ || d * 0.22;
      box(g, 2.2, 0.38, 1.1, px, y + 0.08, pz, M.cream);
      box(g, 2.0, 0.08, 0.9, px, y + 0.42, pz, M.stone);
      const leafMat = getGhibliCanopyMaterial();
      const bGeo = getArchBushGeo();
      for (const [ox, sc, ry] of [[-0.52, 0.52, 0.3], [0.02, 0.58, 1.8], [0.54, 0.50, 3.1]]) {
        const bm = new T.Mesh(bGeo, leafMat);
        bm.position.set(px + ox, y + 0.44, pz);
        bm.rotation.y = ry;
        bm.scale.setScalar(sc);
        bm.castShadow = bm.receiveShadow = true;
        g.add(bm);
      }
    }
  }


  // -------------------------------------------------------------
  // HELPER DỰNG BỤI CÂY LOW-POLY CRYSTAL / FACETED BUSH (CHUẨN THEO ẢNH MẪU SẾP GỬI)
  // -------------------------------------------------------------
  function createFacetedBush(options = {}) {
    const bush = new T.Group();
    bush.name = 'faceted-crystal-bush';

    const trunkMat = M.walk;
    const potMat = M.dark;

    const s = options.scale || 1.0;
    const rot = options.rotY || 0;

    // 1. Chậu cây đá hình bát giác thanh lịch (Octagonal Planter Pot)
    const potGeo = new T.CylinderGeometry(0.30 * s, 0.24 * s, 0.22 * s, 8);
    const potMesh = new T.Mesh(potGeo, potMat);
    potMesh.position.y = 0.11 * s;
    potMesh.castShadow = true;
    potMesh.receiveShadow = true;
    bush.add(potMesh);

    // Gốc cây gỗ nhỏ
    const trunkGeo = new T.CylinderGeometry(0.06 * s, 0.08 * s, 0.35 * s, 6);
    const trunkMesh = new T.Mesh(trunkGeo, trunkMat);
    trunkMesh.position.y = 0.26 * s;
    trunkMesh.castShadow = true;
    bush.add(trunkMesh);

    // 2. Cụm tán lá tơi tự nhiên đồng bộ 100% với hệ cây Campus (ghibli-foliage.js, bỏ low-poly crystal!)
    const leafMat = getGhibliCanopyMaterial();
    const bGeo = getArchBushGeo();
    const c1 = new T.Mesh(bGeo, leafMat);
    c1.position.y = 0.26 * s;
    c1.rotation.y = rot;
    c1.scale.set(0.68 * s, 0.92 * s, 0.68 * s);
    c1.castShadow = c1.receiveShadow = true;
    bush.add(c1);

    const c2 = new T.Mesh(bGeo, leafMat);
    c2.position.y = 0.62 * s;
    c2.rotation.y = rot + 1.45;
    c2.scale.set(0.52 * s, 0.72 * s, 0.52 * s);
    c2.castShadow = c2.receiveShadow = true;
    bush.add(c2);

    return bush;
  }

  // -------------------------------------------------------------
  // HELPER DỰNG DẢI HÀNG RÀO BỤI CÂY SHRUB HEDGES (CHUẨN THEO ẢNH MẪU SẾP GỬI)
  // Màu sắc chuẩn 100% theo bảng màu chung dự án AN PHIM (campus-palette.json)
  // -------------------------------------------------------------
  function createShrubHedgeRow(options = {}) {
    const hedge = new T.Group();
    hedge.name = options.name || 'shrub-hedge-row';

    const length = options.length || 5.4;      // Chiều dài dải hàng rào (m)
    const baseHeight = options.height || 0.88; // Chiều cao trung bình (m)
    const baseDepth = options.depth || 0.62;   // Bề dày hàng rào (m)

    // Palette lá cây đồng bộ tuyệt đối với campus-palette.json:
    // canopyDark (#386B43), canopyMid (#4C8050), canopyLight (#79A85F), soil (#8D795A)
    const colDark = P.colors.canopyDark || '#386B43';
    const colMid = P.colors.canopyMid || '#4C8050';
    const colLight = P.colors.canopyLight || '#79A85F';
    const colStem = 0x4A3728;
    const colSoil = P.colors.soil || '#8D795A';

    const matDark = getSharedMat(`hedge:dark:${colDark}`, () => new T.MeshStandardNodeMaterial({ color: colDark, roughness: 0.86, metalness: 0.0, flatShading: true }));
    const matMid = getSharedMat(`hedge:mid:${colMid}`, () => new T.MeshStandardNodeMaterial({ color: colMid, roughness: 0.84, metalness: 0.0, flatShading: true }));
    const matLight = getSharedMat(`hedge:light:${colLight}`, () => new T.MeshStandardNodeMaterial({ color: colLight, roughness: 0.80, metalness: 0.0, flatShading: true }));
    const stemMat = M.walk;
    const soilMat = getSharedMat(`hedge:soil:${colSoil}`, () => new T.MeshStandardNodeMaterial({ color: colSoil, roughness: 0.98, flatShading: true }));

    // 1. Thảm đất / rãnh mùn bồn cây bên dưới (Mulch Soil Bed)
    const soilGeo = new T.BoxGeometry(length + 0.12, 0.04, baseDepth * 0.78);
    const soilMesh = new T.Mesh(soilGeo, soilMat);
    soilMesh.position.y = 0.02;
    soilMesh.receiveShadow = true;
    soilMesh.userData.isShrubHedge = true;
    hedge.add(soilMesh);

    // 2. Các cành nhánh gỗ bên dưới (Woody Branch Stems) lộ ra tự nhiên ở chân bụi cây
    const numStems = Math.floor(length / 0.5);
    const stemStep = length / (numStems + 1);
    for (let i = 1; i <= numStems; i++) {
      const sx = -length / 2 + i * stemStep;
      const branchCount = 2 + (i % 2);
      for (let b = 0; b < branchCount; b++) {
        const branchGeo = new T.CylinderGeometry(0.016, 0.024, 0.34, 5);
        const branchMesh = new T.Mesh(branchGeo, stemMat);
        const angZ = ((b - (branchCount - 1) / 2) * 0.24) + Math.sin(i * 3.1) * 0.12;
        const angX = Math.cos(i * 2.7 + b) * 0.15;
        branchMesh.rotation.z = angZ;
        branchMesh.rotation.x = angX;
        branchMesh.position.set(sx + (b - 0.5) * 0.07, 0.17, Math.sin(i * 4.2 + b) * 0.06);
        branchMesh.castShadow = true;
        branchMesh.receiveShadow = true;
        branchMesh.userData.isShrubHedge = true;
        hedge.add(branchMesh);
      }
    }

    // 3. Hàng rào bụi lá tơi tự nhiên đồng bộ 100% với hệ cây Campus (bỏ 74 quả cầu low-poly!)
    const leafMat = getGhibliCanopyMaterial();
    const bGeo = getArchBushGeo();
    const count = Math.max(4, Math.round(length / 0.65));
    for (let i = 0; i <= count; i++) {
      const t = i / count;
      const cx = -length / 2 + t * length;
      const seed = Math.sin(i * 12.9898 + 45.123) * 43758.5453;
      const rnd1 = seed - Math.floor(seed);
      const rnd2 = ((seed * 1.37) - Math.floor(seed * 1.37));
      const m = new T.Mesh(bGeo, leafMat);
      m.position.set(cx, 0.06, (rnd2 - 0.5) * 0.10);
      m.rotation.y = rnd1 * Math.PI * 2;
      const scXZ = 0.56 + rnd1 * 0.18;
      const scY = (baseHeight / 0.92) * (0.85 + rnd2 * 0.25);
      m.scale.set(scXZ, scY, Math.max(0.45, baseDepth * 0.55));
      m.castShadow = true;
      m.receiveShadow = true;
      m.userData.isShrubHedge = true;
      hedge.add(m);
    }

    return hedge;
  }

  // -------------------------------------------------------------
  // HELPER DỰNG BẢNG HIỆU 3D NỔI CHỮ "BANK" (Extruded 3D Titanium Gray Letters on Emerald Fascia)
  // -------------------------------------------------------------
  function create3DBankSignage(targetGroup, posX, posY, posZ, options = {}) {
    const lettersGroup = new T.Group();
    lettersGroup.name = 'bank-3d-prominent-signage';
    lettersGroup.userData.toggleKey = 'sign';

    // Vật liệu chữ BANK: Đồng xước / vàng kim sang trọng (M.gold) nổi bật trên nền đá Travertine sáng
    const letterMat = options.directOnStone ? M.gold : new T.MeshStandardMaterial({
      color: 0xCFD5DC,
      roughness: 0.28,
      metalness: 0.45,
      emissive: 0x22262a,
      emissiveIntensity: 0.20
    });
    const grayMat = letterMat;

    // Khung viền & nền bảng hiệu dùng chung Master Palette
    const frameMat = M.dark;
    const emeraldMat = M.tealRoof;

    const extrudeSettings = {
      depth: 0.14,
      bevelEnabled: true,
      bevelThickness: 0.02,
      bevelSize: 0.012,
      bevelSegments: 2
    };

    // Chữ B
    function makeB(w = 0.52, h = 0.62, t = 0.11) {
      const s = new T.Shape();
      const r = 0.16;
      const midY = h * 0.5;
      s.moveTo(0, 0);
      s.lineTo(w - r, 0);
      s.quadraticCurveTo(w, 0, w, r * 0.8);
      s.quadraticCurveTo(w, midY - 0.02, w - 0.08, midY);
      s.quadraticCurveTo(w, midY + 0.02, w, midY + r * 0.8);
      s.quadraticCurveTo(w, h, w - r, h);
      s.lineTo(0, h);
      s.closePath();

      const topHole = new T.Path();
      const pad = t * 0.95;
      topHole.moveTo(t, midY + 0.04);
      topHole.lineTo(w - t - 0.08, midY + 0.04);
      topHole.quadraticCurveTo(w - t, midY + 0.04, w - t, midY + 0.10);
      topHole.lineTo(w - t, h - pad - 0.06);
      topHole.quadraticCurveTo(w - t, h - pad, w - t - 0.08, h - pad);
      topHole.lineTo(t, h - pad);
      topHole.closePath();
      s.holes.push(topHole);

      const botHole = new T.Path();
      botHole.moveTo(t, pad);
      botHole.lineTo(w - t - 0.08, pad);
      botHole.quadraticCurveTo(w - t, pad, w - t, pad + 0.06);
      botHole.lineTo(w - t, midY - 0.10);
      botHole.quadraticCurveTo(w - t, midY - 0.04, w - t - 0.08, midY - 0.04);
      botHole.lineTo(t, midY - 0.04);
      botHole.closePath();
      s.holes.push(botHole);
      return new T.ExtrudeGeometry(s, extrudeSettings);
    }

    // Chữ A
    function makeA(w = 0.52, h = 0.62, t = 0.11) {
      const s = new T.Shape();
      const hw = w * 0.5;
      const topW = 0.14;
      const htw = topW * 0.5;
      s.moveTo(0, 0);
      s.lineTo(t * 1.15, 0);
      s.lineTo(w * 0.26, h * 0.30);
      s.lineTo(w * 0.74, h * 0.30);
      s.lineTo(w - t * 1.15, 0);
      s.lineTo(w, 0);
      s.lineTo(hw + htw, h);
      s.lineTo(hw - htw, h);
      s.closePath();

      const hole = new T.Path();
      hole.moveTo(w * 0.31, h * 0.41);
      hole.lineTo(w * 0.69, h * 0.41);
      hole.lineTo(hw, h - t * 1.2);
      hole.closePath();
      s.holes.push(hole);
      return new T.ExtrudeGeometry(s, extrudeSettings);
    }

    // Chữ N
    function makeN(w = 0.50, h = 0.62, t = 0.11) {
      const s = new T.Shape();
      s.moveTo(0, 0);
      s.lineTo(t, 0);
      s.lineTo(t, h - t * 1.8);
      s.lineTo(w - t, 0);
      s.lineTo(w, 0);
      s.lineTo(w, h);
      s.lineTo(w - t, h);
      s.lineTo(w - t, t * 1.8);
      s.lineTo(t, h);
      s.lineTo(0, h);
      s.closePath();
      return new T.ExtrudeGeometry(s, extrudeSettings);
    }

    // Chữ K
    function makeK(w = 0.48, h = 0.62, t = 0.11) {
      const s = new T.Shape();
      s.moveTo(0, 0);
      s.lineTo(t, 0);
      s.lineTo(t, h * 0.36);
      s.lineTo(w - t * 0.8, 0);
      s.lineTo(w, 0);
      s.lineTo(t + 0.14, h * 0.46);
      s.lineTo(w, h);
      s.lineTo(w - t * 0.9, h);
      s.lineTo(t, h * 0.56);
      s.lineTo(t, h);
      s.lineTo(0, h);
      s.closePath();
      return new T.ExtrudeGeometry(s, extrudeSettings);
    }

    // 1. Hộp bảng hiệu nổi 3D (3D Facade Sign Box)
    if (!options.directOnStone) {
      // Khung viền kim loại xám sẫm
      box(lettersGroup, 4.20, 1.05, 0.22, 0, 0, 0, frameMat);
      // Tấm nền xanh lục bảo tài chính lọt lòng
      box(lettersGroup, 3.98, 0.86, 0.25, 0, 0, 0.02, emeraldMat);
      // Gờ chỉ vát viền xám sáng trang trí trên và dưới
      box(lettersGroup, 4.24, 0.05, 0.27, 0, 0.49, 0.02, grayMat);
      box(lettersGroup, 4.24, 0.05, 0.27, 0, -0.49, 0.02, grayMat);
      // 2 chấu đèn chiếu LED nhỏ trên nóc bảng
      box(lettersGroup, 0.14, 0.06, 0.16, -1.2, 0.54, 0.08, grayMat);
      box(lettersGroup, 0.14, 0.06, 0.16, 1.2, 0.54, 0.08, grayMat);
    }

    // 2. Lắp đặt 4 con chữ 3D BANK nổi màu xám
    const letters = [
      { geo: makeB(), w: 0.52 },
      { geo: makeA(), w: 0.52 },
      { geo: makeN(), w: 0.50 },
      { geo: makeK(), w: 0.48 }
    ];

    const gap = 0.24;
    const totalW = letters.reduce((sum, item) => sum + item.w, 0) + (letters.length - 1) * gap;
    let currX = -totalW * 0.5;

    letters.forEach(item => {
      const mesh = new T.Mesh(item.geo, grayMat);
      mesh.position.set(currX, -0.31, 0.12);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      lettersGroup.add(mesh);
      currX += item.w + gap;
    });

    lettersGroup.position.set(posX, posY, posZ);
    targetGroup.add(lettersGroup);
  }

  // ==========================================
  // --- PILOT 1A: APPROVED STYLIZED BANK (OPTION 1 — TÂN CỔ ĐIỂN HIỆN ĐẠI) ---
  // 4 cột đá vuông Travertine + vách kính xanh ngọc thông tầng + chữ 3D BANK gắn trực tiếp trán tường + mái ngói 4 dốc + ATM kim loại bạc
  // ==========================================
  function bankBuilding() {
    const g = new T.Group();
    g.name = 'approved-stylized-bank';

    // Helper dựng mái ngói 4 dốc chuẩn kiến trúc (True Hipped Roof — 0 mặt cụt, 0 chớp z-fighting)
    const addHippedRoof = (parent, w, d, h, cx, yBase, cz, mat) => {
      const hw = w / 2, hd = d / 2;
      const ridgeAlongX = w >= d;
      const rHalf = Math.max(0.15, Math.abs(w - d) / 2);
      const r0 = ridgeAlongX ? [-rHalf, h, 0] : [0, h, -rHalf];
      const r1 = ridgeAlongX ? [rHalf, h, 0] : [0, h, rHalf];
      const pFL = [-hw, 0, hd], pFR = [hw, 0, hd], pBR = [hw, 0, -hd], pBL = [-hw, 0, -hd];
      const tris = ridgeAlongX
        ? [
            pFL, pFR, r1, pFL, r1, r0,
            pBR, pBL, r0, pBR, r0, r1,
            pBL, pFL, r0,
            pFR, pBR, r1
          ]
        : [
            pFR, pBR, r0, pFR, r0, r1,
            pBL, pFL, r1, pBL, r1, r0,
            pFL, pFR, r1,
            pBR, pBL, r0
          ];
      const pos = new Float32Array(tris.length * 3);
      const uvs = new Float32Array(tris.length * 2);
      for (let i = 0; i < tris.length; i++) {
        pos[i * 3] = tris[i][0];
        pos[i * 3 + 1] = tris[i][1];
        pos[i * 3 + 2] = tris[i][2];
        uvs[i * 2] = tris[i][0] * 0.45;
        uvs[i * 2 + 1] = tris[i][2] * 0.45;
      }
      const geo = new T.BufferGeometry();
      geo.setAttribute('position', new T.BufferAttribute(pos, 3));
      geo.setAttribute('uv', new T.BufferAttribute(uvs, 2));
      geo.computeVertexNormals();
      const mesh = new T.Mesh(geo, mat);
      mesh.position.set(cx, yBase, cz);
      mesh.castShadow = mesh.receiveShadow = true;
      parent.add(mesh);
      return mesh;
    };

    // 1. Nền sân đá Travertine phẳng liền khối 4 góc vuông sắc cạnh (18.4m x 12.4m x 0.22m — không bo cong góc hở khe, không viền rời bên ngoài!)
    {
      const apronMesh = new T.Mesh(new T.BoxGeometry(18.4, 0.22, 12.4), M.travertine);
      apronMesh.position.set(0, 0.11, 0);
      apronMesh.castShadow = apronMesh.receiveShadow = true;
      g.add(apronMesh);
    }

    // 2. Bậc tam cấp đá Travertine 3 bậc rộng trang trọng bước từ sân (y=0.22) lên sảnh cột (y=0.58)
    box(g, 10.2, 0.12, 0.56, 0, 0.22, 5.42, M.travertine);
    box(g, 9.8,  0.12, 0.56, 0, 0.34, 4.92, M.travertine);
    box(g, 10.8, 0.14, 1.35, 0, 0.46, 4.15, M.travertine);

    // Bank-specific Single-Shell TSL Auto-Cutout wall & 75% see-through night / walk-fade glass
    const bankCutoutWall = applyBankNightShellCutoutTSL(cloneArch(M.travertine, { archSurfaceApplied: 'travertine' }));
    const bankGlassBase = applyArchSurface(cloneArch(M.glass, { archSurfaceApplied: null, bankInteriorParallax: true }), 'glass-bank');

    // 3. Khối thân tòa nhà Tân cổ điển Travertine (w = 10.6m, d = 8.2m, y = 0.22..6.72)
    // Thân chính lùi mặt tiền tạo hành lang cột (Loggia sâu 1.25m tại z = 2.95..4.20)
    box(g, 10.8, 0.38, 8.4, 0, 0.22, -0.1, M.travertine);            // Bệ móng chính
    const bankMainBody = box(g, 10.6, 5.20, 6.95, 0, 0.60, -0.52, bankCutoutWall); // Khối thân chính (z: -4.00..+2.95)
    bankMainBody.userData.bankCutoutSolid = true;
    // 2 mảng tường góc mặt tiền ôm lấy hàng cột (x: -5.30..-4.35 & +4.35..+5.30, z: +2.95..+4.20)
    box(g, 0.95, 4.45, 1.25, -4.825, 0.60, 3.575, M.travertine);
    box(g, 0.95, 4.45, 1.25,  4.825, 0.60, 3.575, M.travertine);

    // 4. Hàng 4 Cột đá vuông Travertine bề thế (Option 1 — có chân đế & đầu cột giật cấp cổ điển)
    const porticoG = new T.Group();
    porticoG.userData.toggleKey = 'portico';
    const colXs = [-3.65, -1.75, 1.75, 3.65];
    for (const x of colXs) {
      box(porticoG, 0.72, 0.24, 0.72, x, 0.60, 3.88, M.travertine);  // Chân đế cột
      box(porticoG, 0.54, 3.92, 0.54, x, 0.84, 3.88, M.travertine);  // Thân cột vuông cao thanh thoát
      box(porticoG, 0.68, 0.14, 0.68, x, 4.76, 3.88, M.travertine);  // Cổ cột
      box(porticoG, 0.78, 0.16, 0.78, x, 4.90, 3.88, M.travertine);  // Đầu cột Abacus
    }
    // Dầm trán tường (Entablature & Frieze) chạy liên hoàn phía trên 4 cột + 2 gờ phào chỉ đá cổ điển
    box(porticoG, 10.76, 0.18, 8.36, 0, 5.06, 0.02, M.travertine);   // Phào dưới trán tường
    box(porticoG, 10.66, 1.18, 8.26, 0, 5.24, 0.02, M.travertine);   // Dầm trán tường đặt chữ BANK
    box(porticoG, 11.00, 0.20, 8.60, 0, 6.42, 0.02, M.travertine);   // Phào trên cổ điển
    box(porticoG, 11.24, 0.18, 8.84, 0, 6.62, 0.02, M.travertine);   // Gờ đua diềm mái
    // Đèn downlight LED ấm âm trần hành lang cột chiếu sáng mặt kính
    for (const lx of [-2.70, 0, 2.70]) {
      cylinder(porticoG, 0.16, 0.04, lx, 5.02, 3.55, M.warmLamp, 12);
    }
    g.add(porticoG);

    // 5. Bộ chữ 3D nổi "BANK" màu đồng vàng (M.gold) gắn TRỰC TIẾP lên mặt đá trán tường (chuẩn Option 1 — không khung đen!)
    create3DBankSignage(g, 0, 5.82, 4.18, { directOnStone: true });

    // 6. Vách kính xanh ngọc thông tầng sau hàng cột (Loggia Curtain Wall z = 2.98) + khung sắt đen mảnh + cửa đôi chính
    const glassW = 8.40, glassH = 4.38, glassZ = 2.98;
    const facadeGlass = box(g, glassW, glassH, 0.08, 0, 0.60, glassZ, bankGlassBase);
    facadeGlass.userData.glazedShell = true;
    // Hệ đố đứng & đố ngang khung sắt đen lì (M.dark) chia ô kiến trúc sắc nét
    for (const mx of [-4.20, -2.80, -1.40, 0, 1.40, 2.80, 4.20]) {
      box(g, 0.08, glassH, 0.14, mx, 0.60, glassZ + 0.02, M.dark);
    }
    for (const my of [0.60, 2.72, 3.88, 4.94]) {
      box(g, glassW + 0.08, 0.08, 0.14, 0, my, glassZ + 0.02, M.dark);
    }
    // 2 tay nắm cửa đôi màu đồng vàng (M.gold) tại ô giữa
    box(g, 0.04, 0.68, 0.07, -0.10, 1.35, glassZ + 0.10, M.gold);
    box(g, 0.04, 0.68, 0.07,  0.10, 1.35, glassZ + 0.10, M.gold);

    // Cửa sổ mặt hông trái 2 tầng (bên phải x=+5.32 tiếp giáp khối phòng VIP wingG nên không đặt cửa đâm xuyên tường!)
    {
      const sx = -5.32;
      for (const wz of [-2.4, -0.4, 1.6]) {
        box(g, 0.08, 1.65, 1.25, sx, 0.95, wz, bankGlassBase).userData.glazedShell = true;
        box(g, 0.12, 1.72, 0.07, sx, 0.92, wz - 0.62, M.dark);
        box(g, 0.12, 1.72, 0.07, sx, 0.92, wz + 0.62, M.dark);
        box(g, 0.12, 0.07, 1.32, sx, 0.92, wz, M.dark);
        box(g, 0.12, 0.07, 1.32, sx, 2.58, wz, M.dark);

        box(g, 0.08, 1.65, 1.25, sx, 3.05, wz, bankGlassBase).userData.glazedShell = true;
        box(g, 0.12, 1.72, 0.07, sx, 3.02, wz - 0.62, M.dark);
        box(g, 0.12, 1.72, 0.07, sx, 3.02, wz + 0.62, M.dark);
        box(g, 0.12, 0.07, 1.32, sx, 3.02, wz, M.dark);
        box(g, 0.12, 0.07, 1.32, sx, 4.68, wz, M.dark);
      }
    }

    // 7. Mái ngói đất nung PBR 4 dốc thấp thanh lịch (ngồi gọn trên gờ diềm mái y = 6.81 -> 0 chớp, 0 chậu cây!)
    const roofG = new T.Group();
    roofG.userData.toggleKey = 'roofEquipment';
    addHippedRoof(roofG, 11.15, 8.75, 1.55, 0, 6.81, 0.02, M.terracotta);
    g.add(roofG);

    // 7B. Khối phòng khách riêng (Private Client / Executive Wing nhô sang phải x = 5.25..8.25, z = -3.70..+2.10) đồng bộ Option 1!
    const wingG = new T.Group();
    wingG.userData.toggleKey = 'executiveWing';
    box(wingG, 3.15, 0.38, 6.00, 6.72, 0.22, -0.80, M.travertine); // Bệ móng khối phòng VIP
    const bankWingBody = box(wingG, 3.00, 3.95, 5.80, 6.70, 0.60, -0.80, bankCutoutWall); // Thân khối phòng VIP
    bankWingBody.userData.bankCutoutSolid = true;
    box(wingG, 3.24, 0.16, 6.04, 6.72, 4.55, -0.80, M.travertine); // Gờ diềm phào cổ điển đồng bộ thân chính
    // Mái ngói vát áp tường (Lean-to Hipped Roof) ôm sát tường phải thân chính x=5.25 dốc êm sang x=8.45
    {
      const xIn = 5.25, xOut = 8.45, yLow = 4.71, yHigh = 5.72;
      const zF = -0.80 + 3.12, zB = -0.80 - 3.12;
      const zRF = zF - 1.05, zRB = zB + 1.05;
      const pFL = [xIn, yLow, zF],  pFR = [xOut, yLow, zF];
      const pBL = [xIn, yLow, zB],  pBR = [xOut, yLow, zB];
      const rF  = [xIn, yHigh, zRF], rB = [xIn, yHigh, zRB];
      const wTris = [
        pFR, pBR, rB, pFR, rB, rF,
        pFL, pFR, rF,
        pBR, pBL, rB,
        pFL, pBL, pBR, pFL, pBR, pFR
      ];
      const wPos = new Float32Array(wTris.length * 3);
      const wUvs = new Float32Array(wTris.length * 2);
      for (let i = 0; i < wTris.length; i++) {
        wPos[i * 3] = wTris[i][0]; wPos[i * 3 + 1] = wTris[i][1]; wPos[i * 3 + 2] = wTris[i][2];
        wUvs[i * 2] = wTris[i][0] * 0.45; wUvs[i * 2 + 1] = wTris[i][2] * 0.45;
      }
      const wGeo = new T.BufferGeometry();
      wGeo.setAttribute('position', new T.BufferAttribute(wPos, 3));
      wGeo.setAttribute('uv', new T.BufferAttribute(wUvs, 2));
      wGeo.computeVertexNormals();
      const wMesh = new T.Mesh(wGeo, M.terracotta);
      wMesh.castShadow = wMesh.receiveShadow = true;
      wingG.add(wMesh);
    }
    // Cửa kính xanh ngọc khung sắt đen cho phòng VIP (mặt trước +Z và mặt hông phải +X)
    for (const wx of [6.05, 7.35]) {
      box(wingG, 0.96, 2.55, 0.08, wx, 1.15, 2.12, bankGlassBase).userData.glazedShell = true;
      box(wingG, 0.06, 2.62, 0.12, wx - 0.48, 1.12, 2.12, M.dark);
      box(wingG, 0.06, 2.62, 0.12, wx + 0.48, 1.12, 2.12, M.dark);
      box(wingG, 1.02, 0.06, 0.12, wx, 1.12, 2.12, M.dark);
      box(wingG, 1.02, 0.06, 0.12, wx, 3.68, 2.12, M.dark);
    }
    for (const wz of [-2.20, -0.80, 0.60]) {
      box(wingG, 0.08, 2.35, 1.02, 8.22, 1.25, wz, bankGlassBase).userData.glazedShell = true;
      box(wingG, 0.12, 2.42, 0.06, 8.22, 1.22, wz - 0.51, M.dark);
      box(wingG, 0.12, 2.42, 0.06, 8.22, 1.22, wz + 0.51, M.dark);
      box(wingG, 0.12, 0.06, 1.08, 8.22, 1.22, wz, M.dark);
      box(wingG, 0.12, 0.06, 1.08, 8.22, 3.58, wz, M.dark);
    }
    g.add(wingG);

    // 8. Kiosk ATM kim loại bạc sáng + bệ bấm nút màu kem đặt gọn trước khối phòng VIP (nằm hoàn toàn trên nền đá!)
    const atmG = new T.Group();
    atmG.userData.toggleKey = 'atm';
    const atmX = 6.70;
    const atmZ = 3.55;
    box(atmG, 1.06, 0.14, 0.86, atmX, 0.22, atmZ, M.dark);
    box(atmG, 1.00, 2.04, 0.78, atmX, 0.36, atmZ, M.solarFrame);
    box(atmG, 1.14, 0.12, 0.98, atmX, 2.40, atmZ + 0.06, M.orange);
    box(atmG, 0.80, 0.05, 0.06, atmX, 2.35, atmZ + 0.44, M.warmLamp);
    box(atmG, 0.76, 0.16, 0.04, atmX, 2.04, atmZ + 0.40, M.dark);
    box(atmG, 0.68, 0.08, 0.05, atmX, 2.08, atmZ + 0.41, M.warmLamp);
    box(atmG, 0.76, 0.56, 0.04, atmX, 1.40, atmZ + 0.40, M.dark);
    box(atmG, 0.66, 0.46, 0.05, atmX, 1.45, atmZ + 0.41, M.supabaseGreen);
    box(atmG, 0.80, 0.14, 0.26, atmX, 1.08, atmZ + 0.48, M.travertine); // Bệ bấm nút màu kem sáng
    box(atmG, 0.34, 0.04, 0.16, atmX - 0.14, 1.21, atmZ + 0.50, M.dark);
    box(atmG, 0.16, 0.06, 0.06, atmX + 0.24, 1.22, atmZ + 0.44, M.orange);
    box(atmG, 0.44, 0.07, 0.05, atmX - 0.08, 0.90, atmZ + 0.41, M.dark);
    g.add(atmG);

    // 9. Khu nghỉ ngơi cho khách bên trái sân (2 bộ bàn tròn đá kem + ghế + dù vải dù PBR M.umbrellaFabric)
    const patioG = new T.Group();
    patioG.userData.toggleKey = 'patio';
    const addPatioSet = (px, pz) => {
      cylinder(patioG, 0.52, 0.06, px, 0.85, pz, M.cream, 16);
      cylinder(patioG, 0.05, 0.65, px, 0.22, pz, M.dark, 8);
      cylinder(patioG, 0.26, 0.04, px, 0.22, pz, M.dark, 12);
      // 2 ghế ngồi đối diện 2 bên bàn (khung sắt đen + mặt ngồi cam/gỗ)
      for (const dz of [-0.72, 0.72]) {
        cylinder(patioG, 0.22, 0.06, px, 0.60, pz + dz, M.walk, 12);
        cylinder(patioG, 0.04, 0.38, px, 0.22, pz + dz, M.dark, 8);
        cylinder(patioG, 0.16, 0.03, px, 0.22, pz + dz, M.dark, 10);
      }
      // Trụ dù sắt đen + tán dù vải dù PBR kem sáng (M.umbrellaFabric)
      cylinder(patioG, 0.04, 2.35, px, 0.22, pz, M.dark, 8);
      const umbrellaCone = new T.Mesh(new T.ConeGeometry(1.12, 0.42, 16), M.umbrellaFabric);
      umbrellaCone.position.set(px, 2.52, pz);
      umbrellaCone.castShadow = true;
      patioG.add(umbrellaCone);
    };
    addPatioSet(-7.15, 0.25);
    addPatioSet(-7.15, 3.10);
    g.add(patioG);

    // 9B. 2 Bồn cây dài đá Travertine ĐỐI XỨNG TUYỆT ĐỐI 100% sát 2 mép ngoài sân (x = ±7.85, dài 2.15m -> chừa lối đi thẳng thoáng 100% vào cây ATM!)
    const bushesG = new T.Group();
    bushesG.userData.toggleKey = 'bushes';
    const leafMat = getGhibliCanopyMaterial();
    const bGeo = getArchBushGeo();
    for (const side of [-1, 1]) {
      const px = side * 7.85;
      const pz = 5.45;
      const pw = 2.15;
      box(bushesG, pw, 0.44, 0.96, px, 0.22, pz, M.travertine);
      box(bushesG, pw - 0.16, 0.08, 0.80, px, 0.60, pz, M.walk);
      for (const dx of [-0.55, 0.55]) {
        const bush = new T.Mesh(bGeo, leafMat);
        bush.position.set(px + dx, 0.94, pz);
        bush.rotation.y = (px + dx) * 1.3;
        bush.scale.set(0.48, 0.54, 0.48);
        bush.castShadow = bush.receiveShadow = true;
        bushesG.add(bush);
      }
    }
    g.add(bushesG);

    // 10. Navigation Socket
    const socket = new T.Object3D();
    socket.name = 'entry-socket';
    socket.position.set(0, 0, 5.9);
    g.add(socket);

    // 11. Real 2-Story + Executive VIP Wing Baked 3D Interior Showcase (1 draw call; active at Night & Daytime Walk!)
    const bankNightShowcase = buildBankNightInteriorShowcase();
    bankNightShowcase.visible = false;
    g.add(bankNightShowcase);

    return g;
  }

  // ==========================================
  // --- PILOT 1B: SUNKEN TUNNEL STAIRWELL ENTRANCE (LỐI XUỐNG HẦM KHO DỰ TRỮ ÂM ĐẤT) ---
  // Nhìn từ trên: mặt cỏ phẳng bình thường, chỉ có đường hầm cầu thang đi xuống + vòm đá + cửa kính khóa an ninh.
  // Khi bấm vào: cutaway-animator.js mở ra Đại Hầm Ngầm khổng lồ bên dưới + lối bí mật đi dưới Ngân Hàng.
  // ==========================================
  function vaultBuilding() {
    const g = new T.Group();
    g.name = 'secure-cash-vault';

    // Procedural stone-paver tile texture (texture gạch đá kiến trúc cho nền sân dày nâng cao)
    const tileCv = document.createElement('canvas');
    tileCv.width = 512; tileCv.height = 512;
    const tCtx = tileCv.getContext('2d');
    tCtx.fillStyle = '#a8a092'; // mortar joint color
    tCtx.fillRect(0, 0, 512, 512);
    const tilePalette = ['#ded8cc', '#d4cebf', '#e5dfd3', '#cbc4b5', '#dad3c6'];
    const rows = 8, cols = 4, cellH = 512 / rows, cellW = 512 / cols;
    for (let r = 0; r < rows; r++) {
      const xOff = (r % 2) * (cellW * 0.5);
      for (let c = -1; c <= cols; c++) {
        const px = c * cellW + xOff;
        const py = r * cellH;
        const colIdx = Math.abs((r * 7 + c * 13)) % tilePalette.length;
        tCtx.fillStyle = tilePalette[colIdx];
        tCtx.fillRect(px + 3, py + 3, cellW - 6, cellH - 6);
        // Subtle bevel highlight on top-left edge of each stone tile
        tCtx.fillStyle = 'rgba(255,255,255,0.18)';
        tCtx.fillRect(px + 3, py + 3, cellW - 6, 3);
        tCtx.fillRect(px + 3, py + 3, 3, cellH - 6);
      }
    }
    const stoneTileTex = new T.CanvasTexture(tileCv);
    stoneTileTex.wrapS = stoneTileTex.wrapT = T.RepeatWrapping;
    stoneTileTex.colorSpace = T.SRGBColorSpace;
    stoneTileTex.anisotropy = 4;

    const podiumH         = 0.18; // Nền đá nguyên khối mỏng gọn 0.18m, không cần bậc thang bước lên!
    const slateWallMat    = M.roofDark;
    const plazaStoneMat   = M.travertine;
    const podiumEdgeMat   = M.travertine;
    const orangeAccentMat = M.orange;
    const stairMat        = M.travertine;
    const stairAltMat     = M.travertine;
    const darkTunnelMat   = M.dark;
    const brushedSteelMat = M.solarFrame;
    const escStepMat      = M.roofDark;
    const rubberRailMat   = M.orange;
    const archSteelMat    = M.orange;
    const domeGlassMat    = M.frostedGlass;
    const balGlassMat     = M.frostedGlass;
    const glassDoorMat    = M.glass;
    const warmLedMat      = M.warmLamp;
    const whiteLedMat     = M.warmLamp;
    const greenLedMat     = M.supabaseGreen;

    // =========================================================================
    // 1. SINGLE MONOLITHIC STONE-TILED PODIUM SLAB (1 tấm nguyên khối duy nhất khoét lỗ cầu thang, UV đồng nhất 100%, dày 0.18m, không bậc bước!)
    // =========================================================================
    {
      const x0 = -5.2, x1 = 5.2, z0 = -5.05, z1 = 5.35, rC = 0.45;
      // Shape in XY where shapeX = worldX, shapeY = -worldZ (after rotateX(-PI/2): localY -> -worldZ, extrudeZ -> +worldY)
      const sh = new T.Shape();
      sh.moveTo(x0 + rC, -z1);
      sh.lineTo(x1 - rC, -z1);
      sh.quadraticCurveTo(x1, -z1, x1, -z1 + rC);
      sh.lineTo(x1, -z0 - rC);
      sh.quadraticCurveTo(x1, -z0, x1 - rC, -z0);
      sh.lineTo(x0 + rC, -z0);
      sh.quadraticCurveTo(x0, -z0, x0, -z0 - rC);
      sh.lineTo(x0, -z1 + rC);
      sh.quadraticCurveTo(x0, -z1, x0 + rC, -z1);

      // Clean rectangular stairwell opening hole (x in [-2.95, 2.95], z in [-1.75, 2.05])
      const hole = new T.Path();
      hole.moveTo(-2.95, -2.05);
      hole.lineTo( 2.95, -2.05);
      hole.lineTo( 2.95,  1.75);
      hole.lineTo(-2.95,  1.75);
      hole.closePath();
      sh.holes.push(hole);

      const slabThick = podiumH + 0.08;
      const slabGeo = new T.ExtrudeGeometry(sh, { depth: slabThick, bevelEnabled: false, curveSegments: 8 });
      slabGeo.rotateX(-Math.PI / 2);
      slabGeo.translate(0, -0.08, 0);

      // Compute seamless world-metric UVs so every single stone tile matches across the entire slab (0 seams!)
      const posAttr = slabGeo.attributes.position;
      const normAttr = slabGeo.attributes.normal;
      const uvAttr = slabGeo.attributes.uv;
      const uvScale = 0.42;
      for (let i = 0; i < posAttr.count; i++) {
        const px = posAttr.getX(i), py = posAttr.getY(i), pz = posAttr.getZ(i);
        const ny = Math.abs(normAttr.getY(i));
        if (ny > 0.5) {
          uvAttr.setXY(i, px * uvScale, pz * uvScale);
        } else {
          uvAttr.setXY(i, (px + pz) * uvScale, py * uvScale);
        }
      }
      uvAttr.needsUpdate = true;

      const podiumMesh = new T.Mesh(slabGeo, plazaStoneMat);
      podiumMesh.castShadow = podiumMesh.receiveShadow = true;
      g.add(podiumMesh);
    }

    // Vibrant AN PHIM Orange welcome strip on the forecourt
    box(g, 5.8, 0.025, 1.05, 0, podiumH + 0.005, 3.10, orangeAccentMat);
    // 5 Brushed-steel bollards with AN PHIM Orange rings standing cleanly on the raised forecourt
    for (const bx of [-3.0, -1.5, 0, 1.5, 3.0]) {
      const post = new T.Mesh(new T.CylinderGeometry(0.11, 0.12, 0.82, 12), brushedSteelMat);
      post.position.set(bx, podiumH + 0.41, 4.55);
      post.castShadow = true;
      g.add(post);
      const ring = new T.Mesh(new T.CylinderGeometry(0.118, 0.118, 0.12, 12), orangeAccentMat);
      ring.position.set(bx, podiumH + 0.66, 4.55);
      g.add(ring);
    }

    // =========================================================================
    // 2. SUNKEN PIT LINING & UNDERGROUND CONCOURSE FLOOR (z = -1.5 .. +2.1)
    // =========================================================================
    for (const side of [-1, 1]) {
      box(g, 0.34, 2.55 + podiumH, 4.3, side * 2.95, -2.48, 0.30, slateWallMat);
    }
    // Back concrete retaining wall & solid underground concourse floor (completely shields stairs from terrain underneath!)
    box(g, 6.2, 2.55 + podiumH, 0.36, 0, -2.48, -1.75, slateWallMat);
    box(g, 6.1, 0.22, 4.5, 0, -2.30, 0.35, darkTunnelMat);
    // Dark underground interior recess strictly below ground
    box(g, 5.65, 2.05, 1.4, 0, -2.20, -2.40, darkTunnelMat);
    // Wide underground landing floor at bottom of escalators & stairs
    box(g, 5.75, 0.16, 1.8, 0, -2.12, -1.35, stairMat);

    // =========================================================================
    // 3. THREE-LANE DESCENT (Starts cleanly from raised podium y = +0.42 down to y = -1.96!)
    // =========================================================================
    const zTop = 2.05, zBot = -1.15;
    const zMid = (zTop + zBot) * 0.5;
    const runZ = zTop - zBot;
    const yTop = podiumH;
    const yBot = -1.96;
    const yMid = (yTop + yBot) * 0.5;
    const dropY = yTop - yBot;
    const slopeAngle = Math.atan2(dropY, runZ);
    const slopeLen = Math.hypot(dropY, runZ);

    // --- A. CENTER ARCHITECTURAL STAIRCASE (Thang bộ ở giữa, width = 2.15m) ---
    const stairCount = 10;
    for (let i = 0; i < stairCount; i++) {
      const t = i / (stairCount - 1);
      const sz = zTop - t * runZ;
      const sy = yTop - 0.12 - t * (dropY - 0.12);
      box(g, 2.15, 0.22, 0.44, 0, sy - 0.11, sz, i % 2 === 0 ? stairMat : stairAltMat);
      if (i % 2 === 1) {
        box(g, 1.96, 0.028, 0.036, 0, sy + 0.095, sz + 0.20, warmLedMat);
      }
    }
    const centerRail = new T.Mesh(new T.BoxGeometry(0.06, 0.06, slopeLen), brushedSteelMat);
    centerRail.position.set(0, yMid + 0.68, zMid);
    centerRail.rotation.x = -slopeAngle;
    g.add(centerRail);
    for (const [pz, py] of [[zTop, yTop], [zMid, yMid], [zBot, yBot]]) {
      box(g, 0.05, 0.72, 0.05, 0, py, pz, brushedSteelMat);
    }

    // --- B. TWO SIDE ESCALATORS (Left x = -2.02 DOWN, Right x = +2.02 UP) ---
    function buildEscalator(cx, isUp) {
      const eg = new T.Group();
      const truss = new T.Mesh(new T.BoxGeometry(1.42, 0.28, slopeLen + 0.2), brushedSteelMat);
      truss.position.set(cx, yMid - 0.20, zMid);
      truss.rotation.x = -slopeAngle;
      truss.castShadow = truss.receiveShadow = true;
      eg.add(truss);

      const eSteps = 12;
      for (let i = 0; i < eSteps; i++) {
        const t = i / (eSteps - 1);
        const sz = zTop - t * runZ;
        const sy = yTop - 0.10 - t * (dropY - 0.12);
        box(eg, 1.10, 0.14, 0.34, cx, sy - 0.07, sz, escStepMat);
        box(eg, 1.08, 0.024, 0.04, cx, sy + 0.068, sz + 0.15, warmLedMat);
      }

      for (const bs of [-1, 1]) {
        const bx = cx + bs * 0.65;
        const skirt = new T.Mesh(new T.BoxGeometry(0.11, 0.26, slopeLen + 0.22), brushedSteelMat);
        skirt.position.set(bx, yMid + 0.14, zMid);
        skirt.rotation.x = -slopeAngle;
        eg.add(skirt);
        const bal = new T.Mesh(new T.BoxGeometry(0.05, 0.74, slopeLen), balGlassMat);
        bal.position.set(bx, yMid + 0.60, zMid);
        bal.rotation.x = -slopeAngle;
        eg.add(bal);
        const rail = new T.Mesh(new T.BoxGeometry(0.11, 0.075, slopeLen + 0.15), rubberRailMat);
        rail.position.set(bx, yMid + 0.98, zMid);
        rail.rotation.x = -slopeAngle;
        eg.add(rail);
        box(eg, 0.11, 0.075, 0.42, bx, yTop + 0.88, zTop + 0.18, rubberRailMat);
        const topNewel = new T.Mesh(new T.TorusGeometry(0.28, 0.045, 8, 14, Math.PI), rubberRailMat);
        topNewel.rotation.y = Math.PI / 2;
        topNewel.position.set(bx, yTop + 0.62, zTop + 0.38);
        eg.add(topNewel);
        box(eg, 0.11, 0.62, 0.46, bx, yTop + 0.02, zTop + 0.22, brushedSteelMat);
      }

      const indMat = isUp ? greenLedMat : warmLedMat;
      box(eg, 0.58, 0.035, 0.28, cx, yTop + 0.03, zTop + 0.48, indMat);
      g.add(eg);
    }
    buildEscalator(-2.02, false);
    buildEscalator( 2.02, true);

    // =========================================================================
    // 4. LOCKED SECURITY GLASS VAULT DOORS AT BOTTOM OF CONCOURSE
    // =========================================================================
    const doorG = new T.Group();
    doorG.userData.toggleKey = 'blastDoor';
    box(doorG, 5.58, 1.98, 0.14, 0, -2.02, -1.55, M.dark);
    box(doorG, 1.18, 1.78, 0.06, -2.02, -1.92, -1.50, glassDoorMat);
    box(doorG, 1.24, 1.78, 0.06, -0.68, -1.92, -1.50, glassDoorMat);
    box(doorG, 1.24, 1.78, 0.06,  0.68, -1.92, -1.50, glassDoorMat);
    box(doorG, 1.18, 1.78, 0.06,  2.02, -1.92, -1.50, glassDoorMat);
    for (const mx of [-1.34, 0, 1.34]) {
      box(doorG, 0.09, 1.86, 0.14, mx, -1.94, -1.50, M.metal);
    }
    box(doorG, 0.44, 0.28, 0.16, 0, -1.08, -1.45, M.orange);
    const led = new T.Mesh(new T.SphereGeometry(0.075, 8, 8), greenLedMat);
    led.position.set(0.40, -0.94, -1.40);
    doorG.add(led);
    g.add(doorG);

    // =========================================================================
    // 5. GRAND BARREL-ARCH GREEN-GLASS METRO CANOPY ENCLOSING THE ENTIRE STRUCTURE (8.6m wide × 4.35m tall)
    //    Wraps completely outside the stairwell & pit walls (z = +4.10 back to closed curved tail at z = -4.05)
    // =========================================================================
    const archW = 4.30;     // half-width -> 8.60m wide, wraps completely OUTSIDE the stairwell & stone collar!
    const archH = 4.35;     // 4.35m tall grand front arch!
    const zFront = 4.10;
    const zCurveStart = -0.80;
    const rearTailLen = 3.25; // curves smoothly down to ground at z = -4.05 (completely enclosing rear pit!)

    // Continuous parametric cross-section u in [0..1]:
    //  - [0..0.55]: grand barrel vault (z = +3.65 -> -0.35, height 4.05m -> 3.65m)
    //  - [0.55..1]: closed quarter-ellipsoid apse curving all the way down to y = 0 at z = -3.15!
    function vaultSection(u) {
      if (u <= 0.55) {
        const t = u / 0.55;
        return {
          z: zFront - t * (zFront - zCurveStart),
          w: archW,
          h: archH * (1.0 - 0.10 * t * t)
        };
      }
      const phi = ((u - 0.55) / 0.45) * (Math.PI * 0.5);
      const cp = Math.cos(phi);
      const sp = Math.sin(phi);
      return {
        z: zCurveStart - sp * rearTailLen,
        w: archW * Math.sqrt(Math.max(0.0, 1.0 - sp * sp * 0.88)),
        h: archH * 0.90 * cp
      };
    }

    // Crystal-clear glass barrel + closed curved rear apse shell
    const ribSlices = 18;
    const radialSegs = 24;
    const positions = [];
    const uvs = [];
    const indices = [];
    for (let s = 0; s <= ribSlices; s++) {
      const u = s / ribSlices;
      const sec = vaultSection(u);
      for (let r = 0; r <= radialSegs; r++) {
        const a = (r / radialSegs) * Math.PI; // 0 (+X) -> PI (-X)
        positions.push(Math.cos(a) * sec.w, Math.sin(a) * sec.h + podiumH, sec.z);
        uvs.push((r / radialSegs) * 4, u * 4);
      }
    }
    const row = radialSegs + 1;
    for (let s = 0; s < ribSlices; s++) {
      for (let r = 0; r < radialSegs; r++) {
        const a = s * row + r;
        const b = a + 1;
        const c = (s + 1) * row + r;
        const d = c + 1;
        indices.push(a, c, b, b, c, d);
      }
    }
    const vaultGeo = new T.BufferGeometry();
    vaultGeo.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
    vaultGeo.setAttribute('uv', new T.Float32BufferAttribute(uvs, 2));
    vaultGeo.setIndex(indices);
    vaultGeo.computeVertexNormals();
    const vaultGlass = new T.Mesh(vaultGeo, domeGlassMat);
    g.add(vaultGlass);

    // Helper for curved structural steel ribs
    function addArchRib(pts, radius = 0.065, mat = archSteelMat) {
      const curve = new T.CatmullRomCurve3(pts);
      const m = new T.Mesh(new T.TubeGeometry(curve, 24, radius, 8, false), mat);
      m.castShadow = true;
      g.add(m);
    }

    // 7 Transverse curved steel arches along barrel + curving rear apse (front arch bold AN PHIM Orange!)
    for (const u of [0, 0.14, 0.28, 0.42, 0.55, 0.72, 0.88]) {
      const sec = vaultSection(u);
      const pts = [];
      for (let i = 0; i <= 18; i++) {
        const a = (i / 18) * Math.PI;
        pts.push(new T.Vector3(Math.cos(a) * sec.w, Math.sin(a) * sec.h + podiumH, sec.z));
      }
      const isFront = u === 0;
      addArchRib(pts, isFront ? 0.15 : 0.06, isFront ? orangeAccentMat : brushedSteelMat);
    }

    // 5 Longitudinal steel ribs sweeping smoothly from front arch ALL THE WAY DOWN into the rear podium curb!
    for (const aFrac of [0.16, 0.33, 0.50, 0.67, 0.84]) {
      const a = aFrac * Math.PI;
      const pts = [];
      for (let s = 0; s <= 18; s++) {
        const u = s / 18;
        const sec = vaultSection(u);
        pts.push(new T.Vector3(Math.cos(a) * sec.w, Math.sin(a) * sec.h + podiumH, sec.z));
      }
      addArchRib(pts, aFrac === 0.50 ? 0.075 : 0.05, brushedSteelMat);
    }

    // Continuous U-shaped AN PHIM Orange base curb wrapping BOTH straight sides AND the closed curved rear tail seamlessly!
    const baseCurbPts = [
      new T.Vector3(archW, podiumH + 0.05, zFront),
      new T.Vector3(archW, podiumH + 0.05, zCurveStart + 0.5)
    ];
    for (let i = 0; i <= 20; i++) {
      const ang = (i / 20) * Math.PI;
      baseCurbPts.push(new T.Vector3(Math.cos(ang) * archW, podiumH + 0.05, zCurveStart - Math.sin(ang) * rearTailLen));
    }
    baseCurbPts.push(
      new T.Vector3(-archW, podiumH + 0.05, zCurveStart + 0.5),
      new T.Vector3(-archW, podiumH + 0.05, zFront)
    );
    addArchRib(baseCurbPts, 0.11, orangeAccentMat);

    // Linear glowing white LED metro light bars suspended along both inside flanks of the barrel section
    for (const side of [-1, 1]) {
      const a = side > 0 ? 0.24 * Math.PI : 0.76 * Math.PI;
      const pts = [];
      for (let s = 0; s <= 6; s++) {
        const u = 0.04 + (s / 6) * 0.54;
        const sec = vaultSection(u);
        pts.push(new T.Vector3(Math.cos(a) * (sec.w - 0.18), Math.sin(a) * (sec.h - 0.18) + podiumH, sec.z));
      }
      addArchRib(pts, 0.045, whiteLedMat);
    }

    // Iconic Round AN PHIM Orange Metro Emblem high inside the front glass arch
    const emblemGroup = new T.Group();
    const outerDisc = new T.Mesh(new T.CylinderGeometry(0.46, 0.46, 0.08, 24), orangeAccentMat);
    outerDisc.rotation.x = Math.PI / 2;
    emblemGroup.add(outerDisc);
    const innerDisc = new T.Mesh(new T.CylinderGeometry(0.32, 0.32, 0.10, 24), brushedSteelMat);
    innerDisc.rotation.x = Math.PI / 2;
    emblemGroup.add(innerDisc);
    const centerDot = new T.Mesh(new T.CylinderGeometry(0.18, 0.18, 0.12, 24), whiteLedMat);
    centerDot.rotation.x = Math.PI / 2;
    emblemGroup.add(centerDot);
    emblemGroup.position.set(0, podiumH + archH - 0.75, zFront + 0.06);
    g.add(emblemGroup);

    // Crisp wide "KHO DỰ TRỮ" metro station sign mounted cleanly on the front portal transom
    const signG = new T.Group();
    signG.userData.toggleKey = 'sign';
    sign(signG, 'KHO DỰ TRỮ', 3.4, 0.46, 0, podiumH + 2.55, zFront + 0.12);
    g.add(signG);

    // 6. Navigation Socket (at front edge of monolithic stone podium on local +Z → maps to East +X toward walkway)
    const socket = new T.Object3D();
    socket.name = 'entry-socket';
    socket.position.set(0, 0, 5.35);
    g.add(socket);

    return g;
  }

  // ==========================================
  // --- PILOT 2: AN PHIM HEADQUARTERS (HQ) ---
  // ==========================================
  function HQ() {
    const g = new T.Group();
    g.name = 'approved-slanted-HQ';
    // AN PHIM HQ Facade: Honed Roman Travertine Cladding PBR + HQ-Only 3D Interior Mapping Glass + Cedar Wood + Brand Orange!
    const hqWall = M.travertine;
    const hqGlassBase = applyArchSurface(cloneArch(M.glass, { archSurfaceApplied: null, hqInteriorParallax: true }), 'glass-hq');
    const podium = cloneArch(hqWall, {cutawaySlabFloor: 1});
    const f1Glass = cloneArch(hqGlassBase, {hqFloor1Glass: true, hqInteriorParallax: true});
    const towerMaterial = source => cloneArch(source, {cutawayAboveSlab: true});
    const towerGlass = towerMaterial(hqGlassBase), towerMoss = towerMaterial(M.moss);
    // Tháp kính nghiêng HQ là khối rỗng tự đứng (không có tường đặc sau lưng), đẩy nhẹ depth để nan khung kem luôn sắc nét khi zoom xa mà không làm lòi tường ở các tòa khác!
    towerGlass.polygonOffset = true;
    towerGlass.polygonOffsetFactor = 1.25;
    towerGlass.polygonOffsetUnits = 1.25;
    const towerCream = towerMaterial(hqWall), towerOrange = towerMaterial(M.orange);
    // Single-shell Night Auto-Cutout materials (HQ's 11 exterior envelope blocks ONLY — zero effect on other buildings!)
    const hqCutoutWall = applyHqNightShellCutoutTSL(cloneArch(hqWall, { hqNightCutoutShell: true }));
    const podiumCutout = applyHqNightShellCutoutTSL(cloneArch(podium, { hqNightCutoutShell: true }));
    const towerCreamCutout = applyHqNightShellCutoutTSL(cloneArch(towerCream, { hqNightCutoutShell: true }));
    const tagCutoutSolid = (m) => { m.userData.hqCutoutSolid = true; return m; };

    // 1. Tầng 1: Ground Plinth & Apron Pad (27m x 23m — chân đế phẳng gọn, không lệch chỉ số fit())
    box(g, 27, 0.35, 23, 0, 0, 0, hqWall);
    box(g, 26.2, 0.08, 22.2, 0, 0.35, 0, hqWall);

    // 2. Podium Base Level (Y=0.35 to 5.55) — Single-shell HQ exterior solids using TSL Auto-Cutout at Night/Walk!
    const f1Solid = new T.Group();
    f1Solid.name = 'hq-f1-solid';
    f1Solid.userData.noBatch = true;
    g.add(f1Solid);
    // Cánh trái (X: [-12.6, 0.4], Z: [-10.1, 7.9]) — kính mặt trước chỉ chạy gọn 3 ô lộ thiên [-12.00..-4.95], không đâm qua vách sảnh!
    tagCutoutSolid(box(f1Solid, 13, 5.2, 18, -6.1, 0.35, -1.1, podiumCutout));
    windows(g, 7.05, 4.6, 0.12, -8.475, 0.65, 7.98, 1, 3, f1Glass);
    windows(g, 0.12, 4.6, 17.4, -12.65, 0.65, -1.1, 1, 8, f1Glass);

    // Khối lõi trung tâm (Central Core: X: [-0.65, 1.35], Z: [-10.1, 7.9]) - Bịt kín 100% khoảng hở/lủng giữa hai cánh
    tagCutoutSolid(box(f1Solid, 2.0, 5.2, 18, 0.7, 0.35, -1.1, podiumCutout));

    // Cánh phải phía trước (Right Wing Front: X: [1.1, 12.7], Z: [-3.1, 10.9])
    tagCutoutSolid(box(f1Solid, 11.6, 3.4, 14, 6.9, 0.35, 3.9, hqCutoutWall));
    windows(g, 10.5, 2.9, 0.12, 6.9, 0.65, 10.98, 1, 5, f1Glass);
    windows(g, 0.12, 2.9, 13.4, 12.76, 0.65, 3.9, 1, 6, f1Glass);

    // Cánh phải phía sau (Right Wing Rear: X: [1.1, 12.7], Z: [-10.1, -3.1]) - Khóa phẳng mặt sau, chống lõm 100%
    tagCutoutSolid(box(f1Solid, 11.6, 5.2, 7.0, 6.9, 0.35, -6.6, hqCutoutWall));
    windows(g, 0.12, 4.6, 6.8, 12.76, 0.65, -6.6, 1, 3, f1Glass);

    // Sảnh đón thông tầng (Z: [2.2, 9.3])
    tagCutoutSolid(box(f1Solid, 8.6, 4.6, 7.1, -0.65, 0.35, 5.75, hqCutoutWall));

    // Trục lõi thang máy đặc bê tông sáng (x: [-3.05, +1.00]) chạy thông suốt 1 mạch từ nền tầng 1 lên đỉnh mái!
    const liftL = -3.05, liftR = 1.00;
    box(g, liftR - liftL, 24.9, 0.36, (liftL + liftR) / 2, 0.35, -10.02, hqWall);

    // Mặt sau tầng 1: 2 dải cửa sổ xanh căn thẳng hàng 2 bên trục thang máy (không bị lệch khớp)
    windows(g, 9.0, 4.3, 0.10, -7.75, 0.7, -10.15, 2, 4, f1Glass);
    windows(g, 11.0, 4.3, 0.10, 6.75, 0.7, -10.15, 2, 5, f1Glass);
    // Dầm gờ tầng 1 mặt sau tách gọn 2 bên trụ thang máy để trụ thang máy liền mạch từ dưới lên trên
    box(g, 9.55, 0.40, 0.36, -7.825, 5.55, -10.12, hqWall);
    box(g, 11.7, 0.40, 0.36, 6.85, 5.55, -10.12, hqWall);
    box(g, 9.65, 0.08, 0.38, -7.875, 5.92, -10.14, M.orange);
    box(g, 11.8, 0.08, 0.38, 6.9, 5.92, -10.14, M.orange);

    // Gờ mái và bo viền cánh phải (dùng hqCutoutWall để CSG Union tự khử phần chìm trong nhà mà giữ 100% mái đua & góc bo!)
    tagCutoutSolid(box(f1Solid, 11.9, 0.4, 14.3, 6.9, 3.65, 3.9, hqCutoutWall));
    box(g, 11.9, 0.4, 7.3, 6.9, 5.55, -6.6, hqWall);

    // 3. Right Wing Stepped Terraces (Single-shell hqCutoutWall — giữ nguyên 100% khối gốc & góc bo chunkyBox ở cả Ngày lẫn Đêm!)
    tagCutoutSolid(box(f1Solid, 10, 1.80, 10.1, 6.8, 3.75, 1.95, hqCutoutWall));
    const mezzSolidFront = tagCutoutSolid(box(g, 10, 1.35, 10.1, 6.8, 5.55, 1.95, hqCutoutWall));
    mezzSolidFront.userData.noBatch = true;
    const mezzSolidRear = tagCutoutSolid(box(g, 10, 1.35, 7.0, 6.8, 5.55, -6.60, hqCutoutWall));
    mezzSolidRear.userData.noBatch = true;
    windows(g, 9.2, 2.7, 0.12, 6.8, 4, 7.05, 1, 5, hqGlassBase);
    windows(g, 0.12, 2.7, 9.5, 11.86, 4, 1.95, 1, 5, hqGlassBase);
    windows(g, 0.12, 0.80, 6.5, 11.86, 6.04, -6.55, 1, 3, hqGlassBase);
    windows(g, 5.0, 0.80, 0.10, 9.1, 6.04, -10.14, 1, 3, hqGlassBase);
    box(g, 10.35, 0.4, 17.3, 6.8, 6.9, -1.45, hqWall);

    // 4. Iconic Slanted Glass Tower Wedge (kéo liền khối sâu ra tận mép sau z = -10.10, depth = 12.3)
    const shape = new T.Shape();
    const towerBase = 5.55;
    shape.moveTo(-9.3, towerBase);
    shape.lineTo(2.7, towerBase);
    shape.lineTo(2.7, 25.5);
    shape.lineTo(-5.6, 25.5);
    shape.closePath();
    const geo = new T.ExtrudeGeometry(shape, { depth: 12.3, bevelEnabled: false });
    geo.translate(0, 0, -10.10);
    // The podium already closes the tower base.
    const normals = geo.getAttribute('normal'), faces = [];
    for (let i = 0; i < normals.count; i += 3) {
      if (normals.getY(i) > -0.99) faces.push(i, i + 1, i + 2);
    }
    geo.setIndex(faces);
    const tower = new T.Mesh(geo, towerGlass);
    tower.castShadow = tower.receiveShadow = true;
    tower.userData.glazedShell = true;
    tower.userData.skipRearShell = true;
    g.add(tower);

    // Structural perimeter trusses & columns (front z = +2.27 & flush rear z = -10.05; rear-right column starts above Floor 2 shoulder y = 12.55)
    for (const z of [-10.05, 2.27]) beam(g, [-9.3, 5.55, z], [-5.6, 25.5, z], 1.1, 0.5, towerCream);
    box(g, 8.9, 0.8, 12.8, -1.6, 25.15, -3.9, hqWall);
    box(g, 0.65, 20.1, 0.45, 2.85, 5.55, 2.3, towerCream);
    box(g, 0.65, 13.1, 0.45, 2.85, 12.55, -10.05, hqWall);

    // Horizontal window mullions (đồng bộ 100% khung màu kem sáng towerCream, đủ dày 13cm nổi 8cm nên không bao giờ rụng pixel khi zoom xa!)
    for (let i = 1; i < 9; i++) {
      const y = 5.55 + i * 2.2, left = -9.3 + (y - 5.55) * 3.7 / 19.95;
      // Front face (z = +2.20): né hoàn toàn khối vai tầng 2 (y < 12.65 && x > -4.15) và nằm gọn trong khung cột!
      const fLeft = left + 0.38;
      const fRight = y < 12.65 ? -4.15 : 2.58;
      if (fRight - fLeft > 0.25) {
        box(g, fRight - fLeft, 0.13, 0.11, (fLeft + fRight) / 2, y, 2.225, towerCream);
      }
      // Rear face (z = -10.10): đồng phẳng z = -10.125, tách gọn 2 bên lõi thang máy
      if (liftL - fLeft > 0.25) {
        box(g, liftL - fLeft, 0.13, 0.11, (fLeft + liftL) / 2, y, -10.125, towerCream);
      }
      if (y > 12.65 && 2.58 - liftR > 0.25) {
        box(g, 2.58 - liftR, 0.13, 0.11, (liftR + 2.58) / 2, y, -10.125, towerCream);
      }
    }
    // Vertical window mullions front & back (đồng phẳng tuyệt đối với thanh ngang, giữ nét liên tục khi zoom xa!)
    for (let i = 1; i < 7; i++) {
      const x = -9.3 + i * 1.7;
      const topLimit = Math.min(25.12, x < -5.6 ? 5.55 + (x + 9.3) * 19.95 / 3.7 - 0.15 : 25.12);
      // Front face: cột bên phải bắt đầu trên mái vai tầng 2 (12.55) để không đâm vào tường vai
      const frontBase = x > -4.15 ? 12.55 : 5.55;
      if (topLimit - frontBase > 0.4) {
        box(g, 0.13, topLimit - frontBase, 0.11, x, frontBase, 2.225, towerCream);
      }
      // Rear face: đồng phẳng z = -10.125, né trục lõi thang máy
      if (x < liftL - 0.12 && topLimit - 5.55 > 0.4) {
        box(g, 0.13, topLimit - 5.55, 0.11, x, 5.55, -10.125, towerCream);
      } else if (x > liftR + 0.12 && topLimit - 12.55 > 0.4) {
        box(g, 0.13, topLimit - 12.55, 0.11, x, 12.55, -10.125, towerCream);
      }
    }

    // Sloping west glass grid: đồng bộ màu kem sáng towerCream, bám đúng phương trình mặt kính nghiêng từ chân lên tận mái (không bao giờ chui vào trong kính!)
    const westSlopeAngle = -Math.atan2(3.7, 19.95);
    const xWestAt = y => -9.3 + (y - 5.55) * 3.7 / 19.95;
    const zMinIn = -9.80, zMaxIn = 2.02, zSpanIn = zMaxIn - zMinIn, zMidIn = (zMinIn + zMaxIn) * 0.5;
    for (let i = 1; i < 7; i++) {
      const z = zMinIn + i * (zSpanIn / 7);
      beam(g, [xWestAt(5.55) - 0.045, 5.55, z], [xWestAt(25.15) - 0.045, 25.15, z], 0.125, 0.13, towerCream);
    }
    for (let i = 1; i < 8; i++) {
      const y = 5.55 + i * 2.5, x = xWestAt(y);
      const bar = new T.Mesh(new T.BoxGeometry(0.125, 0.13, zSpanIn), towerCream);
      bar.position.set(x - 0.045, y, zMidIn);
      bar.rotation.z = westSlopeAngle;
      bar.castShadow = bar.receiveShadow = true;
      g.add(bar);
    }

    // 5. Middle Stepped Shoulder Volume — Single-shell towerCreamCutout (100% giữ nguyên khối gốc + góc bo chunkyBox ở cả Ngày lẫn Đêm!)
    const f2SolidFront = tagCutoutSolid(box(g, 10.6, 7, 2.5, 1.1, 5.55, 3.35, towerCreamCutout));
    f2SolidFront.userData.noBatch = true;
    windows(g, 9.7, 6, 0.12, 1.1, 6, 4.66, 2, 5, hqGlassBase);
    box(g, 10.9, 0.5, 2.7, 1.1, 12.55, 3.45, hqWall);
    // Phần khối vai tầng 2 bên phải tháp kính (x: [2.7, 6.4], z: [-10.06, +4.6], y: 5.55..12.55)
    const f2SolidRight = tagCutoutSolid(box(g, 3.7, 7.0, 14.66, 4.55, 5.55, -2.73, towerCreamCutout));
    f2SolidRight.userData.noBatch = true;
    box(g, 3.9, 0.5, 12.55, 4.60, 12.55, -3.82, hqWall);
    // Vách kính hông phải tầng 2 (x = 6.44) CHIA ĐÔI NÉ HOÀN TOÀN CỬA TRƯỢT RA SÂN THƯỢNG (z: [-1.45, +1.55]) — không để thanh nan cắt ngang qua cửa!
    // Khoảng cửa ra sân thượng: z = -1.45 .. +1.55 (rộng 3.0m, cao y = 7.34 .. 10.44); phần trên cửa (10.44..11.9) là kính lấy sáng đồng bộ
    windows(g, 0.12, 5.8, 8.10, 6.44, 6.1, -5.55, 2, 4, hqGlassBase);   // mảng kính phía bắc cửa (z: -9.60 .. -1.50)
    windows(g, 0.12, 5.8, 2.60, 6.44, 6.1, 2.90, 2, 2, hqGlassBase);    // mảng kính phía nam cửa (z: +1.60 .. +4.20)
    windows(g, 0.12, 1.35, 3.00, 6.44, 10.55, 0.05, 1, 2, hqGlassBase); // ô kính trên đầu cửa (transom) đồng bộ cùng hệ nan trắng

    // Tầng 3: Mặt trước là mảng tường vai vát điêu khắc (z: [2.4, 4.7]); phía sau khoét lõm hoàn toàn thành BAN CÔNG SKY LOGGIA có mái che đua!
    const shoulderShape = new T.Shape();
    shoulderShape.moveTo(-1, 13);
    shoulderShape.lineTo(1.4, 17.6);
    shoulderShape.lineTo(6.4, 17.6);
    shoulderShape.lineTo(6.4, 13);
    shoulderShape.closePath();
    const shoulder = new T.Mesh(new T.ExtrudeGeometry(shoulderShape, { depth: 2.3, bevelEnabled: false }), hqWall);
    shoulder.position.z = 2.4;
    shoulder.castShadow = true;
    shoulder.userData.toggleKey = 'shoulder';
    g.add(shoulder);
    // Mái che đua ban công tầng 3 (chỉ bắt đầu từ mép phải tháp kính x = 2.7 ra x = 6.55, chạy sâu z: [-10.05, +4.75])
    box(g, 3.85, 0.30, 14.8, 4.625, 17.50, -2.65, hqWall);
    // 2 trụ mảnh thanh lịch chống đỡ góc sau mái che ban công tầng 3
    box(g, 0.24, 4.50, 0.24, 6.28, 13.05, -9.88, hqWall);
    box(g, 0.24, 4.50, 0.24, 6.28, 13.05, -3.80, hqWall);

    // =========================================================================
    // 5B. BAN CÔNG LÕM TẦNG 3 (y = 13.05) & SÂN THƯỢNG RỘNG TẦNG 2 (y = 7.30)
    // =========================================================================
    const deckWood = M.walk;
    const deckDark = M.walk;
    const railGlass = M.frostedGlass;
    const cushionMat = M.cream;
    const warmLamp = M.warmLamp;

    const addGlassRailing = (x0, z0, x1, z1, yBase, h = 1.05) => {
      const dx = x1 - x0, dz = z1 - z0, len = Math.hypot(dx, dz);
      if (len < 0.2) return;
      const alongX = Math.abs(dx) >= Math.abs(dz);
      const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
      const panel = box(g, alongX ? len : 0.06, h - 0.12, alongX ? 0.06 : len, cx, yBase + 0.08, cz, railGlass);
      panel.castShadow = false;
      box(g, alongX ? len : 0.10, 0.08, alongX ? 0.10 : len, cx, yBase, cz, M.metal);
      box(g, alongX ? len + 0.04 : 0.11, 0.06, alongX ? 0.11 : len + 0.04, cx, yBase + h - 0.04, cz, M.metal);
      const posts = Math.max(2, Math.round(len / 2.2) + 1);
      for (let i = 0; i < posts; i++) {
        const t = i / (posts - 1);
        box(g, 0.07, h, 0.07, x0 + dx * t, yBase, z0 + dz * t, M.metal);
      }
    };

    const addPlanterBox = (x, y, z, w, d) => {
      box(g, w, 0.45, d, x, y, z, hqWall);
      box(g, w - 0.16, 0.10, d - 0.16, x, y + 0.38, z, deckDark);
      const leafMat = getGhibliCanopyMaterial();
      const bGeo = getArchBushGeo();
      const count = Math.max(1, Math.round(Math.max(w, d) / 0.85));
      for (let i = 0; i < count; i++) {
        const t = count === 1 ? 0 : (i / (count - 1) - 0.5);
        const px = w >= d ? x + t * (w - 0.65) : x;
        const pz = d > w ? z + t * (d - 0.65) : z;
        const sc = 0.42 + (i % 2) * 0.08;
        const bush = new T.Mesh(bGeo, leafMat);
        bush.position.set(px, y + 0.42, pz);
        bush.rotation.y = i * 1.45;
        bush.scale.set(sc, sc * 1.05, sc);
        bush.castShadow = bush.receiveShadow = true;
        g.add(bush);
      }
    };

    const addPottedTree = (x, y, z, scale = 1.0) => {
      cylinder(g, 0.32 * scale, 0.46 * scale, x, y, z, M.metal, 10);
      cylinder(g, 0.06 * scale, 0.68 * scale, x, y + 0.38 * scale, z, deckDark, 8);
      const leafMat = getGhibliCanopyMaterial();
      const bGeo = getArchBushGeo();
      const crown = new T.Mesh(bGeo, leafMat);
      crown.position.set(x, y + 0.72 * scale, z);
      crown.rotation.y = (x + z) * 0.7;
      crown.scale.set(0.62 * scale, 0.82 * scale, 0.62 * scale);
      crown.castShadow = crown.receiveShadow = true;
      g.add(crown);
    };

    const addLoungeSet = (x, y, z, facingX = 1) => {
      // Ghế sofa ngoài trời khung gỗ + nệm kem
      box(g, 0.95, 0.36, 2.35, x - 0.75 * facingX, y, z, deckDark);
      box(g, 0.86, 0.16, 2.22, x - 0.72 * facingX, y + 0.36, z, cushionMat);
      box(g, 0.18, 0.56, 2.35, x - 1.16 * facingX, y + 0.36, z, deckDark);
      box(g, 0.14, 0.46, 2.18, x - 1.04 * facingX, y + 0.44, z, cushionMat);
      // Bàn trà gỗ + mặt đá sáng rõ
      box(g, 0.85, 0.34, 1.35, x + 0.38 * facingX, y, z, deckDark);
      box(g, 0.78, 0.06, 1.28, x + 0.38 * facingX, y + 0.34, z, M.white);
    };

    const addCafeTable = (x, y, z) => {
      cylinder(g, 0.07, 0.72, x, y, z, M.metal, 8);
      cylinder(g, 0.62, 0.07, x, y + 0.72, z, M.white, 14);
      for (const [dx, dz] of [[-0.90, 0], [0.90, 0], [0, -0.90], [0, 0.90]]) {
        box(g, 0.46, 0.44, 0.46, x + dx, y, z + dz, deckDark);
        box(g, 0.42, 0.09, 0.42, x + dx, y + 0.44, z + dz, cushionMat);
      }
    };

    const addBollardLight = (x, y, z) => {
      cylinder(g, 0.08, 0.58, x, y, z, M.metal, 8);
      cylinder(g, 0.07, 0.16, x, y + 0.58, z, warmLamp, 8);
    };

    const addExteriorBalconyDoor = (x, yBase, zCenter, width = 3.0, height = 3.1, frameMat = M.cream) => {
      // Khung cửa kính trượt ĐỒNG BỘ MÀU với hệ nan kính xung quanh (nằm gọn sát sàn gỗ, KHÔNG lòi bậc gỗ thừa!)
      box(g, 0.16, 0.12, width + 0.16, x, yBase + height, zCenter, frameMat);
      box(g, 0.16, 0.06, width + 0.16, x, yBase, zCenter, frameMat);
      for (const s of [-1, 1]) box(g, 0.16, height, 0.12, x, yBase, zCenter + s * (width / 2 + 0.04), frameMat);
      // Lớp kính sâu phía sau ô cửa để không bị lộ mảng tường bê tông đặc bịt kín ngay sau cửa mở
      const backing = box(g, 0.04, height - 0.10, width - 0.04, x - 0.03, yBase + 0.05, zCenter, hqGlassBase);
      backing.castShadow = false;
      // Cánh cố định (phía bắc -Z) & cánh trượt đồng bộ kính xanh rêu + khung mảnh
      const leafW = width * 0.50;
      const fixedZ = zCenter - width / 2 + leafW / 2;
      const slidZ = zCenter - width / 2 + leafW * 0.68;
      for (const [ox, lz] of [[0.01, fixedZ], [0.06, slidZ]]) {
        const pane = box(g, 0.04, height - 0.14, leafW - 0.06, x + ox, yBase + 0.07, lz, hqGlassBase);
        pane.castShadow = false;
        box(g, 0.07, 0.07, leafW, x + ox, yBase + 0.05, lz, frameMat);
        box(g, 0.07, 0.07, leafW, x + ox, yBase + height - 0.09, lz, frameMat);
        for (const s of [-1, 1]) box(g, 0.07, height - 0.10, 0.07, x + ox, yBase + 0.05, lz + s * (leafW / 2 - 0.03), frameMat);
      }
      // Tay nắm cửa dọc mảnh
      box(g, 0.05, 0.48, 0.04, x + 0.11, yBase + 1.25, slidZ + leafW / 2 - 0.12, M.metal);
    };

    // --- 5B.1 BAN CÔNG LÕM TẦNG 3 (y = 13.05, x: [2.75, 6.40], z: [-10.0, +2.35]) ---
    const bY = 13.05;
    // Tường bên phải Tầng 3 tiếp giáp ban công: đồng bộ bê tông liền khối hqWall (không còn ô gạch!)
    box(g, 0.24, 4.50, 8.60, 2.78, bY, -5.75, hqWall);      // mảng tường bê tông bắc cửa (z: -10.05 .. -1.45)
    box(g, 0.24, 4.50, 1.00, 2.78, bY, 1.95, hqWall);       // mảng tường bê tông nam cửa (z: +1.45 .. +2.45)
    box(g, 0.24, 1.35, 2.90, 2.78, bY + 3.15, 0.0, hqWall); // mảng tường lanh tô bê tông trên đầu cửa (y: 16.20 .. 17.55)
    // Sàn gỗ ngoài trời trải kín ban công tầng 3 (giữ nguyên không đụng tầng 3)
    box(g, 3.55, 0.08, 12.2, 4.58, bY, -3.85, deckWood);
    // Cửa kính trượt tầng 3 KHUNG TRẮNG/KEM (M.cream) đặt gọn ngay trên mặt sàn gỗ
    addExteriorBalconyDoor(2.86, bY + 0.08, 0.0, 2.9, 3.1, M.cream);
    // Lan can kính chạy dọc mép phải và mép sau ban công tầng 3
    addGlassRailing(6.38, -9.96, 6.38, 2.36, bY + 0.04, 1.05);
    addGlassRailing(2.85, -9.96, 6.38, -9.96, bY + 0.04, 1.05);
    // Nội thất & cây xanh trang trí ban công CEO tầng 3 (đặt lùi hẳn về phía sau z = -4.8, lối trước cửa z = [-1.5, +1.5] 100% thông thoáng!)
    addLoungeSet(4.55, bY + 0.08, -4.8, 1);
    addPlanterBox(5.78, bY + 0.08, -7.6, 0.72, 2.4);
    addPlanterBox(4.35, bY + 0.08, -9.38, 2.4, 0.68);
    addPottedTree(5.60, bY + 0.08, 1.55, 0.90);
    addBollardLight(5.92, bY + 0.08, 0.0);
    addBollardLight(5.92, bY + 0.08, -3.0);

    // --- 5B.2 SÂN THƯỢNG RỘNG TẦNG 2 (y = 7.30, x: [1.72..11.95], z: [-10.05..+7.15]) ---
    const tY = 7.30;
    // Cửa kính trượt tầng 2 đặt gọn sát mặt sàn gỗ (tY + 0.08), không lòi bậc thừa
    addExteriorBalconyDoor(6.46, tY + 0.08, 0.05, 3.0, 3.1, M.cream);
    // Lan can kính chạy trọn chu vi 3 mặt mở của sân thượng tầng 2 — KÉO DÀI HẾT MÉP TRƯỚC sang tận góc trái x = 1.72 & bẻ góc vào tường (chừa khe thang sắt z: 5.40..6.10)!
    addGlassRailing(1.72, 7.08, 11.88, 7.08, tY, 1.12);      // mặt trước kéo dài trọn mép
    addGlassRailing(1.72, 6.10, 1.72, 7.08, tY, 1.12);       // hông trái đoạn nam thang sắt
    addGlassRailing(1.72, 4.70, 1.72, 5.40, tY, 1.12);       // hông trái đoạn bắc thang sắt
    addGlassRailing(11.88, -10.00, 11.88, 7.08, tY, 1.12);   // mặt hông phải
    addGlassRailing(6.48, -10.00, 11.88, -10.00, tY, 1.12);  // mặt sau
    // Sàn gỗ deck trải XUYÊN SUỐT 100% mảng chính hông phải sân thượng (x: 6.42..11.88, z: -10.00..+7.08)
    // (Dải hành lang ban công mặt trước được append ở cuối hàm HQ() để giữ nguyên 100% chỉ số hq_part_N của buildings_config/hq.json!)
    box(g, 5.46, 0.08, 17.08, 9.15, tY, -1.46, deckWood);
    // Giàn lam gỗ Pergola + Sofa Lounge dời gọn về KHU BẮC (z: [-8.4, -2.4]) -> chừa nguyên sảnh cửa (z: [-1.8, +1.8]) 100% THÔNG THOÁNG!
    const pX0 = 7.1, pX1 = 11.1, pZ0 = -8.2, pZ1 = -2.6, pH = 2.65;
    for (const px of [pX0, pX1]) for (const pz of [pZ0, pZ1]) {
      box(g, 0.16, pH, 0.16, px, tY + 0.08, pz, M.metal);
    }
    for (const px of [pX0, pX1]) box(g, 0.16, 0.16, pZ1 - pZ0 + 0.3, px, tY + 0.08 + pH, (pZ0 + pZ1) / 2, M.metal);
    for (let i = 0; i <= 8; i++) {
      const pz = pZ0 + i * (pZ1 - pZ0) / 8;
      box(g, pX1 - pX0 + 0.4, 0.10, 0.14, (pX0 + pX1) / 2, tY + 0.16 + pH, pz, deckWood);
    }
    // Sofa lounge + bàn trà dưới giàn Pergola (hoàn toàn tách khỏi cửa ra ban công!)
    addLoungeSet(8.95, tY + 0.08, -5.4, 1);
    // Khu Café ngoài trời ở KHU NAM (z: +2.6 .. +5.8, mặt bàn đá trắng sáng nổi bật!)
    addCafeTable(9.15, tY + 0.08, 4.2);
    // Bồn cây xanh dọc lan can kính (né khoảng view sảnh cửa ở giữa!)
    addPlanterBox(11.25, tY + 0.08, 4.5, 0.72, 3.2);
    addPlanterBox(11.25, tY + 0.08, -5.4, 0.72, 4.6);
    addPlanterBox(9.15, tY + 0.08, -9.32, 4.2, 0.72);
    addPottedTree(7.30, tY + 0.08, 6.20, 1.05);
    addPottedTree(11.15, tY + 0.08, 6.20, 1.0);
    addPottedTree(7.30, tY + 0.08, -9.10, 0.95);
    // Đèn trụ sân vườn dọc lối đi & 2 bên sảnh cửa sân thượng
    for (const lz of [-8.8, -2.0, 1.9, 6.3]) addBollardLight(11.45, tY + 0.08, lz);

    // --- 5B.3 BAN CÔNG KÍNH MÁI TẦNG 1 (y = 5.55) ĐÓNG KÍN SANG PHẢI & THANG SẮT DỌC BÁM TƯỜNG NỐI 2 TẦNG ---
    addGlassRailing(-12.55, 7.88, 1.62, 7.88, 5.55, 1.0);    // đóng kín suốt mép trước từ -12.55 sang tận x = +1.62!
    addGlassRailing(1.62, 7.12, 1.62, 7.88, 5.55, 1.0);      // khóa kín góc phải đụng vào tường tầng 2
    addGlassRailing(-12.55, -9.95, -12.55, 7.88, 5.55, 1.0); // mặt hông trái
    addPlanterBox(-11.4, 5.55, 6.9, 1.8, 0.72);
    addPottedTree(-11.6, 5.55, 2.2, 1.05);
    addPottedTree(-11.6, 5.55, -3.5, 1.05);

    // Thang sắt dọc bám tường leo lên xuống giữa Ban Công Tầng 1 (y = 5.55) & Ban Công Tầng 2 (y = 7.30) tại x = 1.62, z = 5.75
    const ladX = 1.56, ladZ0 = 5.48, ladZ1 = 6.02;
    for (const lz of [ladZ0, ladZ1]) {
      // Thanh trụ dọc vươn cao lên làm tay vịn bước qua lan can tầng 2
      box(g, 0.07, 2.75, 0.07, ladX, 5.55, lz, M.metal);
      // Tay vịn gập ngang neo vào mép sàn tầng 2
      box(g, 0.36, 0.07, 0.07, ladX + 0.16, 8.26, lz, M.metal);
      box(g, 0.07, 1.00, 0.07, ladX + 0.32, 7.30, lz, M.metal);
      // Ngàm sắt bắt dính vào tường kem (x = 1.56 .. 1.82)
      for (const by of [5.85, 6.45, 7.05]) box(g, 0.26, 0.06, 0.06, ladX + 0.13, by, lz, M.metal);
    }
    // 6 bậc thang sắt ngang đều nhau
    for (let i = 0; i < 6; i++) {
      const ry = 5.78 + i * 0.29;
      box(g, 0.055, 0.055, ladZ1 - ladZ0, ladX, ry, (ladZ0 + ladZ1) / 2, M.metal);
    }

    // Thanh cam trang trí ở đỉnh & chân tháp: áp phẳng gọn sát mặt kính (z = 2.24)
    box(g, 8.2, 0.24, 0.12, -1.50, 25.15, 2.24, M.orange);
    box(g, 11.9, 0.20, 0.12, -3.35, 5.60, 2.24, towerOrange);

    // Lưới khung kính mặt hông phải PHÍA TRÊN TẦNG 3 (y: 17.80 .. 25.15, z: -9.80 .. +2.02) — đồng bộ 100% khung kem sáng towerCream, áp phẳng x = 2.71!
    for (let i = 1; i <= 5; i++) {
      const rz = -9.80 + i * (11.82 / 6);
      box(g, 0.06, 7.35, 0.08, 2.71, 17.80, rz, towerCream);
    }
    for (const ry of [18.75, 20.95, 23.15]) {
      box(g, 0.06, 0.08, 11.82, 2.71, ry, -3.89, towerCream);
    }
    box(g, 7.05, 0.17, 0.35, -8.475, 2.8, 8.04, M.cream);
    box(g, 10.5, 0.17, 0.35, 6.9, 2.1, 11.04, M.cream);

    // 7. Entrance Canopy & Signature Steps (ground-floor glass doors use f1Glass so Walk mode sees straight into lobby!)
    const entranceGlassPane = windows(g, 7.2, 3.6, 0.15, -0.65, 0.7, 9.3, 1, 3, f1Glass);
    if (entranceGlassPane) {
      entranceGlassPane.name = 'hq-entrance-fixed-pane';
      entranceGlassPane.userData.hqEntranceFixedPane = true;
    }
    box(g, 8.6, 0.45, 3.1, -0.65, 4.4, 9.7, M.orange).userData.toggleKey = 'canopy';
    for (const x of [-4.5, 3.2]) {
      box(g, 0.5, 4.25, 0.55, x, 0.35, 10.7, M.orange).userData.toggleKey = 'canopy';
    }
    box(g, 7.8, 0.055, 0.08, -0.65, 4.55, 11.29, M.warmLamp).userData.toggleKey = 'canopy';
    for (const x of [-4.5, 3.2]) {
      box(g, 0.055, 3.6, 0.065, x, 0.65, 11.01, M.warmLamp).userData.toggleKey = 'canopy';
    }
    box(g, 7.7, 0.12, 2.45, -0.65, 4.26, 9.7, M.moss).userData.toggleKey = 'canopy';
    for (const x of [-3.8, 2.5]) box(g, 0.16, 3.6, 0.25, x, 0.7, 9.45, M.metal);
    for (const z of [9, 9.5, 10]) {
      box(g, 7.1, 0.04, 0.06, -0.65, 4.23, z, M.metal).userData.toggleKey = 'canopy';
    }

    // Ẩn 4 bậc tam cấp theo yêu cầu sếp (chỉ giữ mép nền đế phẳng thẳng tắp; gắn noBatch + giữ nguyên 4 mesh ẩn để không lệch chỉ số hq_part_N của hq.json!)
    for (let i = 0; i < 4; i++) {
      const hiddenStep = box(g, 8.2 - i * 0.22, 0.10, 0.52, -0.65, 0.09 + 0.085 * i, 11.72 - i * 0.36, hqWall);
      hiddenStep.visible = false;
      hiddenStep.castShadow = false;
      hiddenStep.receiveShadow = false;
      hiddenStep.userData.noBatch = true;
    }

    // 8. 3 Tấm pin năng lượng mặt trời xanh rêu đậm dạng Texture (giữ đúng 3 mesh để không lệch chỉ số hq_part_N trong hq.json!)
    for (const [x, w] of [[-3.8, 1.6], [-1.7, 2.4], [1, 1.3]]) {
      const panel = new T.Mesh(new T.BoxGeometry(w, 0.12, 2.0), M.solarCell);
      panel.position.set(x, 26.08, -3.8);
      panel.rotation.x = 0.14;
      panel.castShadow = panel.receiveShadow = true;
      panel.userData.toggleKey = 'solar';
      g.add(panel);
    }

    // 9. Vertical Orange Accent Fins (đưa 3 nan nằm lọt trong lõi sảnh vào f1Solid để không lơ lửng giữa sảnh khi Walk!)
    for (const x of [10.1, 10.55, 11, 11.45, 11.9, 12.35]) {
      box(g, 0.19, 5.9, 0.3, x, 0.6, 11.04, M.orange).userData.toggleKey = 'fins';
    }
    for (const x of [-1.7, -1.4, -1.1]) {
      const lobbyFin = box(f1Solid, 0.12, 4.5, 0.22, x, 0.65, 8.08, M.orange);
      lobbyFin.userData.toggleKey = 'fins';
      lobbyFin.userData.hqNightHideSolid = true;
      lobbyFin.userData.noBatch = true;
    }

    // 10. LOGO NỔI 3D CHÍNH THỨC AN PHIM (Chữ A cuộn phim + wordmark AN PHIM dập nổi 3D chuẩn thương hiệu)
    {
      const logoG = createAnPhim3DLogo({ width: 3.45, height: 3.45, depth: 0.16 });
      logoG.userData.toggleKey = 'shoulder';
      logoG.position.set(3.85, 15.18, 4.505);
      g.add(logoG);
    }

    // Flush rear curtain glazing on extended upper volumes, aligned cleanly left & right of solid elevator core [-3.05, +1.00].
    const towerLeftAt = y => -9.3 + (y - 5.55) * 3.7 / 19.95;
    const addSlantedRearPane = (y0, y1, rightX, cols) => {
      const s = new T.Shape();
      s.moveTo(towerLeftAt(y0) + 0.35, y0);
      s.lineTo(rightX, y0);
      s.lineTo(rightX, y1);
      s.lineTo(towerLeftAt(y1) + 0.35, y1);
      s.closePath();
      const paneGeo = new T.ExtrudeGeometry(s, { depth: 0.06, bevelEnabled: false });
      paneGeo.translate(0, 0, -10.14);
      const m = new T.Mesh(paneGeo, hqGlassBase);
      m.userData.windowPane = { alongX: true, rows: 2, cols };
      g.add(m);
    };
    // Floor 2 rear glazing (left of lift core & unified right bay x = [1.15, 6.20])
    addSlantedRearPane(6.2, 12.2, liftL - 0.15, 3);
    windows(g, 5.05, 5.8, 0.10, 3.675, 6.2, -10.12, 2, 3, hqGlassBase);
    // Floor 3 rear glazing (left of lift core & tower right bay x = [1.15, 2.55] — bên phải x = 2.7..6.4 là ban công mở!)
    addSlantedRearPane(13.5, 17.2, liftL - 0.15, 3);
    windows(g, 1.40, 3.8, 0.10, 1.85, 13.4, -10.12, 1, 1, hqGlassBase);

    // Hollow Floor-1 Perimeter Frame & Ceiling Shell (ONLY shown in Walk mode near HQ so glass reveals real Floor-1 interior!)
    // Appended at the very end of HQ() + marked exteriorOnly so existing hq_part_* indices and sectionOf() stay 100% identical!
    const f1Hollow = new T.Group();
    f1Hollow.name = 'hq-f1-hollow';
    f1Hollow.visible = false;
    f1Hollow.userData.exteriorOnly = true;
    f1Hollow.userData.noBatch = true;
    // 1. MONOLITHIC FLAT HIGH CEILING (y=5.27..5.55) matching HQ's exact stepped footprint (hqWall travertine PBR + real shadows!)
    // Rear-Right ceiling (x: 1.82..12.70, z: -10.10..-3.10) + ONE single continuous Left-Wing & Center Rooftop Terrace slab (x: -12.60..+1.82, z: -10.10..+7.90) -> ZERO seam & ZERO shadow cut on terrace!
    box(f1Hollow, 10.88, 0.28, 7.0, 7.26, 5.27, -6.60, hqWall);
    box(f1Hollow, 14.42, 0.28, 18.00, -5.39, 5.27, -1.10, hqWall);
    // Keep 3rd ceiling mesh recessed safely below y=5.55 so hq_part_* indices stay 100% unchanged with ZERO Z-fighting!
    box(f1Hollow, 14.00, 0.14, 0.40, -5.40, 5.27, 7.50, hqWall);
    // Entrance Lobby ceiling ONLY covers the 1.5m exterior projection (z: 7.80..9.30) + thin exterior fascia above lobby roof (y: 4.95..5.55)
    box(f1Hollow, 8.6, 0.28, 1.50, -0.65, 4.67, 8.55, hqWall);
    box(f1Hollow, 6.75, 0.60, 0.20, -1.575, 4.95, 7.82, hqWall);
    // Outer front/east projection roof awning (aligned flush with chunkyBox -0.008 inset -> ZERO seam at z=7.0!)
    box(f1Hollow, 11.9, 0.40, 4.05, 6.9, 3.65, 9.02, hqWall);
    box(f1Hollow, 1.04, 0.40, 10.65, 12.32, 3.65, 2.22, hqWall);
    box(f1Hollow, 11.6, 0.26, 3.90, 6.9, 3.47, 8.95, hqWall);
    box(f1Hollow, 0.98, 0.26, 10.1, 12.21, 3.47, 1.95, hqWall);
    // Seal the 90cm stepped cheek wall at z=-3.10 (x: 11.78..12.70, y: 3.65..5.55) where Rear Right Wing meets East Awning
    box(f1Hollow, 0.94, 1.90, 0.22, 12.23, 3.65, -3.18, hqWall);
    // Flush thin exterior wall backing directly behind Floor-2 stepped terrace windows (x=11.71 & z=6.91, y=3.75..5.55 -> ZERO interior hang & ZERO exterior gap!)
    const mezzWalkBack1 = box(f1Hollow, 9.96, 1.80, 0.16, 6.80, 3.75, 6.91, hqWall);
    mezzWalkBack1.userData.hqWalkOnly = true;
    mezzWalkBack1.userData.noBatch = true;
    const mezzWalkBack2 = box(f1Hollow, 0.16, 1.80, 10.1, 11.71, 3.75, 1.95, hqWall);
    mezzWalkBack2.userData.hqWalkOnly = true;
    mezzWalkBack2.userData.noBatch = true;
    // 2. Entrance Lobby frame (x: -4.942..3.65, z: 9.15 recessed 4cm behind entrance glass front z=9.30 -> ZERO Z-fighting!)
    // Low flush threshold sill (0.06m tall) + rounded front-west corner (fl=0.44) matching f1Solid chunkyBox 1:1!
    box(f1Hollow, 7.90, 0.06, 0.20, -0.30, 0.35, 9.04, hqWall); // flush threshold sill (x: -4.25..+3.65)
    box(f1Hollow, 7.90, 0.65, 0.22, -0.30, 4.30, 9.15, hqWall); // header (x: -4.25..+3.65)
    roundedCornerBox(f1Hollow, -4.942, -4.23, 0.35, 4.60, 8.78, 9.26, { fl: 0.44 }, hqWall); // left rounded corner pier
    box(f1Hollow, 0.72, 4.6, 0.22, 3.29, 0.35, 9.15, hqWall);  // right pier
    box(f1Hollow, 0.22, 4.6, 1.02, -4.83, 0.35, 8.31, hqWall); // west lobby cheek (joins cleanly behind left rounded pier!)
    box(f1Hollow, 0.22, 4.6, 1.45, 3.54, 0.35, 8.58, hqWall);  // east lobby cheek
    // 3. Left Wing Front (z: 7.79) & West (x: -12.47) with exact r=0.45 rounded Front-West & Rear-West corners!
    box(f1Hollow, 7.20, 0.30, 0.24, -8.40, 0.35, 7.79, hqWall);
    box(f1Hollow, 7.20, 0.30, 0.24, -8.40, 5.25, 7.79, hqWall);
    roundedCornerBox(f1Hollow, -12.592, -11.98, 0.35, 5.20, 7.42, 7.892, { fl: 0.45 }, hqWall); // Front-West rounded corner
    box(f1Hollow, 0.24, 5.2, 0.24, -4.85, 0.35, 7.79, hqWall);
    box(f1Hollow, 0.24, 0.30, 17.08, -12.47, 0.35, -1.1, hqWall);
    box(f1Hollow, 0.24, 0.30, 17.08, -12.47, 5.25, -1.1, hqWall);
    roundedCornerBox(f1Hollow, -12.592, -12.12, 0.35, 5.20, -10.092, -9.62, { bl: 0.45 }, hqWall); // Rear-West rounded corner
    box(f1Hollow, 0.20, 5.2, 0.20, -12.38, 0.35, 7.52, hqWall); // tucked inside Front-West corner (preserves exact hq_part_* count!)
    // 4. Right Wing Front (x: 1.108..12.692, z: 10.892) with exact r=0.45 rounded Front-West & Front-East corners matching f1Solid 1:1!
    box(f1Hollow, 10.52, 0.30, 0.28, 6.9, 0.35, 10.75, hqWall);
    box(f1Hollow, 10.52, 0.20, 0.28, 6.9, 3.55, 10.75, hqWall);
    roundedCornerBox(f1Hollow, 1.108, 1.68, 0.35, 3.40, 10.40, 10.892, { fl: 0.45 }, hqWall);  // Front-West VIP rounded corner!
    roundedCornerBox(f1Hollow, 12.12, 12.692, 0.35, 3.40, 10.40, 10.892, { fr: 0.45 }, hqWall); // Front-East VIP rounded corner!
    box(f1Hollow, 0.24, 3.4, 2.66, 1.228, 0.35, 9.12, hqWall);  // west cheek joining cleanly behind Front-West rounded pier!
    // 5. Right Wing East (x: 12.58) with exact r=0.45 rounded Mid-East Step & Rear-East corners!
    box(f1Hollow, 0.26, 0.30, 20.08, 12.56, 0.35, 0.4, hqWall);
    box(f1Hollow, 0.26, 0.20, 13.54, 12.56, 3.55, 3.67, hqWall);
    box(f1Hollow, 0.26, 0.30, 6.10, 12.56, 5.25, -6.59, hqWall);
    box(f1Hollow, 0.20, 3.4, 0.20, 12.45, 0.35, 10.51, hqWall); // tucked inside Front-East corner (preserves exact hq_part_* count!)
    roundedCornerBox(f1Hollow, 12.20, 12.692, 0.35, 5.20, -3.58, -3.108, { fr: 0.44 }, hqWall); // Mid-East step rounded corner
    roundedCornerBox(f1Hollow, 12.20, 12.692, 0.35, 5.20, -10.092, -9.60, { br: 0.45 }, hqWall); // Rear-East rounded corner
    // 6. Rear Wall (z: -9.97 trimmed inside rounded Rear-West & Rear-East corners -> ZERO square corner poke!)
    box(f1Hollow, 24.36, 0.35, 0.24, 0.04, 0.35, -9.97, hqWall);
    box(f1Hollow, 24.36, 0.55, 0.24, 0.04, 5.00, -9.97, hqWall);
    box(f1Hollow, 0.22, 5.2, 0.20, -12.24, 0.35, -9.86, hqWall); // tucked inside Rear-West corner
    box(f1Hollow, 0.22, 5.2, 0.20, 12.31, 0.35, -9.86, hqWall);  // tucked inside Rear-East corner
    // Seal the exact 20cm & 25cm piers flanking the rear elevator shaft (-3.25..-3.05 and +1.00..+1.25)
    box(f1Hollow, 0.34, 5.2, 0.26, -3.14, 0.35, -9.97, hqWall);
    box(f1Hollow, 0.38, 5.2, 0.26, 1.12, 0.35, -9.97, hqWall);
    g.add(f1Hollow);
    // Dải sàn gỗ hành lang ban công mặt trước Tầng 2 (append cuối HQ() để không dịch chuyển chỉ số hq_part_N của hq.json!)
    box(g, 4.76, 0.08, 2.40, 4.10, tY, 5.88, deckWood);

    const socket = new T.Object3D();
    socket.name = 'entry-socket';
    socket.position.set(-0.65, 0, 12.3);
    g.add(socket);

    // 6-Level Real 3D Night Interior Showcase (F1, Mezzanine, F2, F3 CEO, F4 Screening, F5 Sky Lounge)
    // Appended after all HQ exterior parts + marked exteriorOnly/hqNightShowcase so hq_part_* indices & sectionOf() stay 100% unchanged!
    g.add(buildHqNightInteriorShowcase(hqWall));

    // Automatic Double Sliding Entrance Doors (shown smoothly when player walks near HQ main entrance x: -1.85..+0.55, z = 9.30!)
    // Appended at the very end + marked exteriorOnly/noBatch/hqNightShowcase so hq_part_* & sectionOf() stay 100% unchanged!
    const doorGroup = new T.Group();
    doorGroup.name = 'hq-entrance-doors';
    doorGroup.visible = false;
    doorGroup.userData = { exteriorOnly: true, noBatch: true, hqNightShowcase: true };
    const tagDoorPart = (m, walkPass = false) => {
      m.castShadow = false;
      m.receiveShadow = false;
      m.userData = { ...(m.userData || {}), exteriorOnly: true, noBatch: true, hqNightShowcase: true, noWalkBlock: walkPass };
      return m;
    };
    // Left & right fixed glass sidelights flanking the 2.40m central automatic doorway (floor-to-ceiling y=0.40..4.26!)
    tagDoorPart(box(doorGroup, 2.40, 3.86, 0.12, -3.05, 0.40, 9.26, f1Glass), false);
    tagDoorPart(box(doorGroup, 2.40, 3.86, 0.12, 1.75, 0.40, 9.26, f1Glass), false);
    // Two real sliding glass door leaves (each 1.20m wide) with brushed aluminum frames & vertical handles
    const buildSlidingLeaf = (name, centerX, handleSide) => {
      const leaf = new T.Group();
      leaf.name = name;
      leaf.userData = { exteriorOnly: true, noBatch: true, hqNightShowcase: true, noWalkBlock: true };
      tagDoorPart(box(leaf, 1.18, 3.78, 0.07, centerX, 0.42, 9.36, f1Glass), true);
      tagDoorPart(box(leaf, 1.20, 0.08, 0.10, centerX, 0.40, 9.36, M.metal), true);
      tagDoorPart(box(leaf, 1.20, 0.08, 0.10, centerX, 4.18, 9.36, M.metal), true);
      tagDoorPart(box(leaf, 0.06, 3.86, 0.10, centerX - 0.57, 0.40, 9.36, M.metal), true);
      tagDoorPart(box(leaf, 0.06, 3.86, 0.10, centerX + 0.57, 0.40, 9.36, M.metal), true);
      // Brushed steel vertical pull handle on the center-meeting edge
      tagDoorPart(box(leaf, 0.04, 0.85, 0.16, centerX + handleSide * 0.44, 1.55, 9.36, M.metal), true);
      return leaf;
    };
    doorGroup.add(buildSlidingLeaf('hq-door-left', -1.25, 1));
    doorGroup.add(buildSlidingLeaf('hq-door-right', -0.05, -1));
    g.add(doorGroup);

    return g;
  }

  // ==========================================
  // --- PROCEDURAL DEPARTMENT FACTORY ---
  // ==========================================
  function department(style) {
    if (style === 'bank') return bankBuilding();
    if (style === 'vault') return vaultBuilding();

    const g = new T.Group();
    if (style === 'civic') {
      shell(g, 7, 5.1, 6, 2, 4);
      box(g, 2, 1.2, 5, -2.2, 5.3, 0, M.moss);
      entry(g, 2, 3.2, 2.1);
      box(g, 7.4, 0.2, 6.4, 0, 5.1, 0);
    } else if (style === 'archive') {
      shell(g, 5, 2.8, 4.8, 1, 2);
      box(g, 4.6, 0.2, 4.4, 0, 3, 0, M.moss);
      box(g, 3.4, 1.2, 0.12, 0, 0.5, 2.52, M.metal);
      for (const x of [-1.3, 0, 1.3]) box(g, 0.1, 1.2, 0.15, x, 0.5, 2.6, M.cream);
      entry(g, 1.2, 2.7, 1.8);
    } else if (style === 'ai') {
      shell(g, 9, 7.3, 7.5, 3, 6);
      box(g, 3.3, 2.5, 5, -2.5, 7.5, -0.5, M.moss);
      windows(g, 3, 2.1, 0.1, -2.5, 7.7, 2.1, 1, 2);
      box(g, 4.6, 0.35, 5.8, 2.4, 7.4, 0.5, M.orange);
      entry(g, 2.6, 4, 2.8);
      for (let x = -3.5; x < 4; x += 1.3) box(g, 0.14, 6.7, 0.3, x, 0.5, 3.9, M.cream);
    } else if (style === 'office') {
      shell(g, 6.5, 4.8, 6.1, 2, 4);
      box(g, 4, 1.4, 4.5, -1.1, 5, 0, M.glass);
      box(g, 4.3, 0.2, 4.8, -1.1, 6.4, 0);
      entry(g, 1.8, 3.2, 2.1);
    } else if (style === 'database') {
      box(g, 6.7, 3.8, 6, 0, 0, 0, M.stone);
      for (let i = 0; i < 4; i++) {
        box(g, 1.2, 2.9, 0.2, -2.3 + i * 1.5, 0.5, 3.08, M.moss);
        for (let j = 0; j < 6; j++) box(g, 0.8, 0.05, 0.08, -2.3 + i * 1.5, 0.8 + j * 0.4, 3.23, M.glass);
      }
      box(g, 7, 0.25, 6.3, 0, 3.8, 0);
      cylinder(g, 0.9, 1.3, -1.7, 4.05, -0.8, M.metal);
      cylinder(g, 0.9, 1.3, 1.7, 4.05, -0.8, M.metal);
      entry(g, 1.4, 3.35, 2);
    } else if (style === 'cloud') {
      shell(g, 4.8, 2.9, 4.5, 1, 3);
      box(g, 3.6, 1.1, 2.8, 0, 3.1, -0.4, M.glass);
      box(g, 3.9, 0.2, 3.1, 0, 4.2, -0.4);
      entry(g, 1.2, 2.4, 1.8);
    } else if (style === 'gateway') {
      shell(g, 4.2, 2.8, 4.5, 1, 2);
      box(g, 1.4, 1.4, 1.4, 1.1, 3, -0.8, M.moss);
      const dish = new T.Mesh(new T.SphereGeometry(0.65, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2), M.stone);
      dish.rotation.z = -0.6;
      dish.position.set(1.1, 4.8, -0.8);
      g.add(dish);
      entry(g, 1.2, 2.4, 1.7);
    } else if (style === 'web') {
      shell(g, 4.7, 2.8, 4.5, 1, 3);
      box(g, 5, 0.2, 4.8, 0, 2.8, 0, M.moss);
      entry(g, 1.5, 2.4, 1.9);
      box(g, 2.7, 0.65, 0.1, 0, 2.1, 2.56, M.orange);
    } else if (style === 'studio') {
      box(g, 4.8, 2.6, 4.6, 0, 0, 0, M.moss);
      const roof = new T.Mesh(new T.CylinderGeometry(2.4, 2.4, 4.8, 16, 1, false, 0, Math.PI), M.stone);
      roof.rotation.set(Math.PI / 2, 0, Math.PI / 2);
      roof.scale.y = 0.35;
      roof.position.set(0, 2.6, 0);
      g.add(roof);
      entry(g, 2.2, 2.5, 2);
      box(g, 1.7, 0.7, 0.1, 0, 1.6, 2.65, M.glass);
    } else {
      shell(g, 4.9, 2.8, 4.4, 1, 3);
      box(g, 5.1, 0.2, 4.6, 0, 2.8, 0, M.stone);
      for (const x of [-1.7, 1.7]) box(g, 0.25, 2.6, 0.45, x, 0.1, 2.4);
      entry(g, 1.7, 2.5, 2);
    }
    const b = new T.Box3().setFromObject(g);
    const socket = new T.Object3D();
    socket.name = 'entry-socket';
    socket.position.set(0, 0, b.max.z + 0.12);
    g.add(socket);
    return g;
  }

  function fit(g, grade, grades) {
    const [w, h, d] = grades[grade];
    g.updateMatrixWorld(true);
    let b = new T.Box3().setFromObject(g), size = b.getSize(new T.Vector3());
    const scale = Math.min(w / size.x, h / size.y, d / size.z);
    g.scale.setScalar(scale);
    g.updateMatrixWorld(true);
    b = new T.Box3().setFromObject(g);
    const center = b.getCenter(new T.Vector3());
    for (const child of g.children) {
      child.position.x -= center.x / scale;
      child.position.y -= b.min.y / scale;
      child.position.z -= center.z / scale;
    }
    g.updateMatrixWorld(true);
    b = new T.Box3().setFromObject(g);
    return { group: g, scale, bbox: b.getSize(new T.Vector3()).toArray(), minY: b.min.y };
  }

  function telegramTower() {
    const g = new T.Group();
    g.name = 'telegram-earth-station';

    // =========================================================================
    // OPTION 3: NEO-MODERN RADIO OBSERVATORY & GIANT PARABOLIC DISH (TELEGRAM)
    // Khối Travertine bo góc mềm + Vòm kính xanh ngọc khung cam Anodized + Tháp tròn & Chảo Parabol 5.5m
    // Dùng 100% Master Material Palette sẵn có -> 0 thêm WebGPU pipeline!
    // =========================================================================

    // 1. Nền đá Travertine nguyên khối vuông góc (9.6m x 8.6m, không hở góc, không lún)
    const plazaMesh = new T.Mesh(new T.BoxGeometry(9.6, 0.24, 8.6), M.travertine);
    plazaMesh.position.set(0, 0.12, 0);
    plazaMesh.castShadow = plazaMesh.receiveShadow = true;
    g.add(plazaMesh);

    // Hai thảm cỏ nhỏ gọn gàng + bụi cây Ghibli xanh hai góc trước sân
    const leafMat = getGhibliCanopyMaterial();
    const bGeo = getArchBushGeo();
    for (const [sx, sz, sc, rot] of [[-4.1, 3.3, 0.56, 0.4], [4.1, 3.3, 0.54, 2.2], [-4.1, -2.8, 0.50, 1.3]]) {
      box(g, 1.05, 0.34, 1.05, sx, 0.24, sz, M.travertine);
      box(g, 0.86, 0.05, 0.86, sx, 0.56, sz, M.walk);
      const bush = new T.Mesh(bGeo, leafMat);
      bush.position.set(sx, 0.62, sz);
      bush.rotation.y = rot;
      bush.scale.setScalar(sc);
      bush.castShadow = bush.receiveShadow = true;
      g.add(bush);
    }

    // 2. KHỐI THÂN ĐÀI THIÊN VĂN BO GÓC MỀM (Control & Operations Pavilion: 7.8m x 5.0m x 6.4m)
    const controlG = new T.Group();
    controlG.userData.toggleKey = 'controlBuilding';

    const bodyW = 7.8, bodyH = 5.0, bodyD = 6.4, cornerR = 0.85;
    const makeRoundedRectShape = (w, d, r) => {
      const hw = w / 2, hd = d / 2;
      const sh = new T.Shape();
      sh.moveTo(-hw + r, -hd);
      sh.lineTo(hw - r, -hd);
      sh.absarc(hw - r, -hd + r, r, -Math.PI / 2, 0);
      sh.lineTo(hw, hd - r);
      sh.absarc(hw - r, hd - r, r, 0, Math.PI / 2);
      sh.lineTo(-hw + r, hd);
      sh.absarc(-hw + r, hd - r, r, Math.PI / 2, Math.PI);
      sh.lineTo(-hw, -hd + r);
      sh.absarc(-hw + r, -hd + r, r, Math.PI, Math.PI * 1.5);
      return sh;
    };

    // Thân chính đá Travertine sáng
    const bodyGeo = new T.ExtrudeGeometry(makeRoundedRectShape(bodyW, bodyD, cornerR), {
      depth: bodyH, bevelEnabled: false, curveSegments: 10
    });
    bodyGeo.rotateX(-Math.PI / 2);
    const bodyMesh = new T.Mesh(bodyGeo, M.travertine);
    bodyMesh.position.set(0, 0.24, -0.2);
    bodyMesh.castShadow = bodyMesh.receiveShadow = true;
    controlG.add(bodyMesh);

    // Gờ mái bo tròn thanh lịch trên đỉnh thân nhà (y = 5.24..5.52)
    const parapetOuter = makeRoundedRectShape(bodyW + 0.14, bodyD + 0.14, cornerR + 0.06);
    const parapetHole = makeRoundedRectShape(bodyW - 0.42, bodyD - 0.42, Math.max(0.3, cornerR - 0.22));
    parapetOuter.holes.push(parapetHole);
    const parapetGeo = new T.ExtrudeGeometry(parapetOuter, { depth: 0.30, bevelEnabled: false, curveSegments: 10 });
    parapetGeo.rotateX(-Math.PI / 2);
    const parapetMesh = new T.Mesh(parapetGeo, M.travertine);
    parapetMesh.position.set(0, 5.24, -0.2);
    parapetMesh.castShadow = parapetMesh.receiveShadow = true;
    controlG.add(parapetMesh);

    // Dải chân đế cam Anodized chạy viền quanh đáy tòa nhà (đặc trưng Option 3)
    const baseBandGeo = new T.ExtrudeGeometry(makeRoundedRectShape(bodyW + 0.16, bodyD + 0.16, cornerR + 0.08), {
      depth: 0.36, bevelEnabled: false, curveSegments: 10
    });
    baseBandGeo.rotateX(-Math.PI / 2);
    const baseBand = new T.Mesh(baseBandGeo, M.orange);
    baseBand.position.set(0, 0.24, -0.2);
    baseBand.castShadow = baseBand.receiveShadow = true;
    controlG.add(baseBand);

    // Bảng chữ vàng đồng nổi "TELEGRAM" sắc nét gắn trực tiếp lên tường đá Travertine (mặt hông trái + mặt trước trên vòm)
    if (typeof document !== 'undefined') {
      const mkGoldLabel = (w, h, px, py, pz, rotY = 0) => {
        const cv = document.createElement('canvas');
        cv.width = 1024; cv.height = 192;
        const ctx = cv.getContext('2d');
        ctx.clearRect(0, 0, 1024, 192);
        // Đổ bóng mảnh tạo độ nổi 3D trên nền đá Travertine
        ctx.font = '800 132px "Segoe UI", Arial, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = 'rgba(42, 34, 24, 0.32)';
        ctx.fillText('TELEGRAM', 517, 103);
        const grad = ctx.createLinearGradient(0, 30, 0, 165);
        grad.addColorStop(0, '#DFC484');
        grad.addColorStop(0.5, '#C4A469');
        grad.addColorStop(1, '#9A7C43');
        ctx.fillStyle = grad;
        ctx.fillText('TELEGRAM', 512, 98);
        const tx = new T.CanvasTexture(cv);
        tx.colorSpace = T.SRGBColorSpace;
        tx.anisotropy = 4;
        const mat = new T.MeshBasicMaterial({ map: tx, transparent: true, alphaTest: 0.15, depthWrite: false });
        const m = new T.Mesh(new T.PlaneGeometry(w, h), mat);
        m.position.set(px, py, pz);
        m.rotation.y = rotY;
        controlG.add(m);
      };
      // Chữ mặt hông trái (-X) chuẩn góc nhìn isometric Option 3
      mkGoldLabel(4.2, 0.78, -bodyW / 2 - 0.03, 3.15, -0.2, -Math.PI / 2);
      // Chữ mặt hông phải (+X) để xoay góc nào cũng nhận diện rõ
      mkGoldLabel(4.2, 0.78, bodyW / 2 + 0.03, 3.15, -0.2, Math.PI / 2);

      // Chữ nổi in hoa "TELEGRAM" gắn trực tiếp trên vách kính phía trên cửa chính (không dùng bảng nền)
      const frontGlassZ = bodyD / 2 - 0.2 + 0.18; // z = 3.18, nổi trực tiếp trước mặt kính xanh ngọc
      mkGoldLabel(2.75, 0.52, 0, 2.58, frontGlassZ, 0);
    }
    g.add(controlG);

    // 3. VÒM KÍNH XANH NGỌC KHUNG CAM ANODIZED CAO 2 TẦNG (Mặt tiền +Z chuẩn Option 3)
    const portalG = new T.Group();
    portalG.userData.toggleKey = 'portal';
    const frontZ = bodyD / 2 - 0.2; // z = 3.00
    const archHalfW = 2.65;
    const archPeakH = 4.35;
    const archBand = 0.34;

    // Hàm đường cong parabol thanh thoát cho vòm kính cam
    const archY = (x, hw, peak) => peak * (1 - (x / hw) * (x / hw));

    // Khung vòm cam Anodized nổi khối (ExtrudeGeometry nhô ra 0.28m trước mặt tiền)
    const outerArch = new T.Shape();
    const steps = 28;
    outerArch.moveTo(-archHalfW - archBand, 0);
    for (let i = 0; i <= steps; i++) {
      const x = -(archHalfW + archBand) + (2 * (archHalfW + archBand) * i) / steps;
      const y = Math.max(0, archY(x, archHalfW + archBand, archPeakH + archBand));
      outerArch.lineTo(x, y);
    }
    outerArch.lineTo(archHalfW + archBand, 0);
    outerArch.lineTo(archHalfW, 0);
    for (let i = steps; i >= 0; i--) {
      const x = -archHalfW + (2 * archHalfW * i) / steps;
      const y = Math.max(0, archY(x, archHalfW, archPeakH));
      outerArch.lineTo(x, y);
    }
    outerArch.closePath();

    const archFrameGeo = new T.ExtrudeGeometry(outerArch, { depth: 0.30, bevelEnabled: false });
    const archFrameMesh = new T.Mesh(archFrameGeo, M.orange);
    archFrameMesh.position.set(0, 0.24, frontZ - 0.04);
    archFrameMesh.castShadow = archFrameMesh.receiveShadow = true;
    portalG.add(archFrameMesh);

    // Tấm kính xanh ngọc hình vòm đầy đủ bên trong khung cam
    const glassShape = new T.Shape();
    glassShape.moveTo(-archHalfW, 0);
    for (let i = 0; i <= steps; i++) {
      const x = -archHalfW + (2 * archHalfW * i) / steps;
      glassShape.lineTo(x, Math.max(0, archY(x, archHalfW, archPeakH)));
    }
    glassShape.lineTo(archHalfW, 0);
    glassShape.closePath();

    const archGlassGeo = new T.ExtrudeGeometry(glassShape, { depth: 0.10, bevelEnabled: false });
    const archGlassMesh = new T.Mesh(archGlassGeo, M.glass);
    archGlassMesh.position.set(0, 0.24, frontZ + 0.02);
    archGlassMesh.receiveShadow = true;
    portalG.add(archGlassMesh);

    // Hệ nan đứng + nan ngang sắt đen mảnh chia ô kính vòm sắc sảo (đủ dày chống rụng pixel khi zoom xa)
    for (const mx of [-1.75, -0.88, 0, 0.88, 1.75]) {
      const mh = Math.max(0.2, archY(mx, archHalfW, archPeakH) - 0.04);
      box(portalG, 0.105, mh, 0.16, mx, 0.24, frontZ + 0.08, M.dark);
    }
    for (const my of [1.45, 2.55, 3.50]) {
      const ratio = 1 - my / archPeakH;
      if (ratio <= 0.04) continue;
      const spanW = 2 * archHalfW * Math.sqrt(ratio) - 0.06;
      box(portalG, spanW, 0.105, 0.16, 0, 0.24 + my, frontZ + 0.08, M.dark);
    }

    // Cửa kính đôi sảnh đón + bậc thềm đá trước vòm
    box(portalG, 1.80, 0.07, 0.18, 0, 2.24, frontZ + 0.10, M.dark);
    box(portalG, 2.8, 0.12, 0.65, 0, 0.12, frontZ + 0.45, M.travertine);
    g.add(portalG);

    // 4. THÁP TRÒN ĐÁ TRAVERTINE TRÊN MÁI + BỆ XOAY SẮT ĐEN (Offset Turret & Azimuth Mount)
    const turretX = 0.35, turretZ = -0.35;
    const roofY = 5.24;
    const roofEquipmentG = new T.Group();
    roofEquipmentG.userData.toggleKey = 'roofEquipment';
    // Tháp trụ đá Travertine + viền nắp đá tròn
    cylinder(roofEquipmentG, 1.55, 1.15, turretX, roofY, turretZ, M.travertine, 32);
    cylinder(roofEquipmentG, 1.65, 0.12, turretX, roofY + 1.15, turretZ, M.travertine, 32);
    // Cửa kỹ thuật nhỏ gọn trên thân tháp tròn
    box(roofEquipmentG, 0.44, 0.72, 0.08, turretX, roofY + 0.08, turretZ + 1.54, M.dark);
    g.add(roofEquipmentG);

    // 5. CHẢO PARABOL LỚN ĐIÊU KHẮC (Hero 5.5m Parabolic Observatory Dish)
    const dishGroup = new T.Group();
    dishGroup.userData.toggleKey = 'dish';

    // Bệ trụ sắt đen lì + khớp càng xoay 2 trục (đứng trên đỉnh tháp tròn y = 6.51)
    const pedBaseY = roofY + 1.27; // 6.51
    cylinder(dishGroup, 1.12, 0.22, turretX, pedBaseY, turretZ, M.dark, 24);
    cylinder(dishGroup, 0.78, 0.85, turretX, pedBaseY + 0.22, turretZ, M.dark, 20);
    // Càng nâng 2 bên (Yoke Arms)
    box(dishGroup, 0.28, 1.05, 0.56, turretX - 0.68, pedBaseY + 0.95, turretZ, M.dark);
    box(dishGroup, 0.28, 1.05, 0.56, turretX + 0.68, pedBaseY + 0.95, turretZ, M.dark);
    box(dishGroup, 1.64, 0.28, 0.50, turretX, pedBaseY + 0.85, turretZ, M.dark);

    // Cụm chảo parabol xoay nghiêng hướng lên trời
    const dishHead = new T.Group();
    dishHead.position.set(turretX, pedBaseY + 1.85, turretZ);
    dishHead.rotation.x = 0.68;
    dishHead.rotation.y = -0.38;

    // Lòng chảo Paraboloid 2 mặt có độ dày thực tế (R = 2.65m, đường kính 5.3m!)
    const R = 2.65, depth = 0.92, thick = 0.09;
    const pts = [];
    // Mặt trong (từ tâm ra vành)
    for (let i = 0; i <= 24; i++) {
      const t = i / 24;
      pts.push(new T.Vector2(Math.max(0.01, t * R), t * t * depth));
    }
    // Mặt ngoài (từ vành về tâm, lùi xuống thick)
    for (let i = 24; i >= 0; i--) {
      const t = i / 24;
      pts.push(new T.Vector2(Math.max(0.01, t * R), t * t * depth - thick));
    }
    const dishMesh = new T.Mesh(new T.LatheGeometry(pts, 40), M.hvacMetal);
    dishMesh.castShadow = dishMesh.receiveShadow = true;
    dishHead.add(dishMesh);

    // Vành viền chảo mảnh màu bạc xám
    const rim = new T.Mesh(new T.TorusGeometry(R, 0.055, 10, 40), M.solarFrame);
    rim.rotation.x = Math.PI / 2;
    rim.position.y = depth - thick * 0.4;
    dishHead.add(rim);

    // Trục đỡ lưng chảo & vòng gia cố sau
    cylinder(dishHead, 0.56, 0.42, 0, -0.44, 0, M.dark, 20);
    const backRing = new T.Mesh(new T.TorusGeometry(1.45, 0.05, 8, 28), M.dark);
    backRing.rotation.x = Math.PI / 2;
    backRing.position.y = 0.14;
    dishHead.add(backRing);

    // 3 chân chống thanh mảnh vươn tới tiêu điểm (Tripod Struts chuẩn Option 3)
    const focalY = 1.88;
    for (let k = 0; k < 3; k++) {
      const a = (k / 3) * Math.PI * 2 + Math.PI / 6;
      const sx = Math.cos(a) * (R * 0.72);
      const sz = Math.sin(a) * (R * 0.72);
      const sy = (0.72 * 0.72) * depth;
      beam(dishHead, [sx, sy, sz], [0, focalY, 0], 0.045, 0.045, M.solarFrame);
    }

    // Trụ lõi thu sóng trung tâm + đầu phát cam Anodized nổi bật ở tiêu điểm
    cylinder(dishHead, 0.14, 1.05, 0, 0.0, 0, M.solarFrame, 16);
    cylinder(dishHead, 0.10, 0.72, 0, 1.05, 0, M.hvacMetal, 16);
    cylinder(dishHead, 0.24, 0.42, 0, focalY - 0.16, 0, M.orange, 20);
    const tipCap = new T.Mesh(new T.SphereGeometry(0.24, 16, 12), M.orange);
    tipCap.position.y = focalY + 0.24;
    dishHead.add(tipCap);

    dishGroup.add(dishHead);
    g.add(dishGroup);

    // Socket vị trí nhân vật bước vào cổng vòm kính chính diện
    const socket = new T.Object3D();
    socket.name = 'entry-socket';
    socket.position.set(0, 0, frontZ + 1.35);
    g.add(socket);

    return g;
  }

  function hermesLab() {
    const g = new T.Group();
    g.name = 'hermes-robotics-lab';
    const ROUND = 64;
    cylinder(g, 4.8, 0.4, 0, 0, 0, M.stone, ROUND);
    cylinder(g, 4.2, 3.8, 0, 0.4, 0, M.cream, ROUND);
    cylinder(g, 4.25, 1.6, 0, 1.8, 0, M.glass, ROUND).userData.glazedShell = true;
    cylinder(g, 4.45, 0.25, 0, 4.2, 0, M.orange, ROUND);
    const upperBase = 4.44; // Sink the underside into the slab rather than sharing its top face.
    cylinder(g, 3.4, 7.05 - upperBase, 0, upperBase, 0, M.cream, ROUND).userData.slabRim = 1;
    cylinder(g, 3.45, 1.2, 0, 5.2, 0, M.glass, ROUND).userData.glazedShell = true;

    const domeG = new T.Group();
    domeG.userData.toggleKey = 'glassDome';
    const domeMat = M.glass;
    const dome = new T.Mesh(new T.SphereGeometry(2.4, ROUND, 16, 0, Math.PI * 2, 0, Math.PI / 2), domeMat);
    dome.position.set(0, 7.05, 0);
    dome.castShadow = true;
    domeG.add(dome);
    cylinder(domeG, 2.5, 0.2, 0, 7.05, 0, M.metal, ROUND);
    g.add(domeG);

    const armG = new T.Group();
    armG.userData.toggleKey = 'roboticArm';
    const ox = -1.8, oy = 4.45, oz = 2.2;
    cylinder(armG, 0.45, 0.4, ox, oy, oz, M.metal, 16);
    cylinder(armG, 0.35, 0.35, ox, oy + 0.4, oz, M.orange, 16);
    beam(armG, [ox, oy + 0.75, oz], [ox + 0.8, oy + 2.3, oz + 0.6], 0.22, 0.22, M.orange);
    const knuckle = new T.Mesh(new T.SphereGeometry(0.24, 12, 12), M.metal);
    knuckle.position.set(ox + 0.8, oy + 2.3, oz + 0.6);
    knuckle.castShadow = true;
    armG.add(knuckle);
    beam(armG, [ox + 0.8, oy + 2.3, oz + 0.6], [ox + 1.7, oy + 1.8, oz + 1.5], 0.18, 0.18, M.metal);
    const wrist = new T.Mesh(new T.SphereGeometry(0.18, 12, 12), M.orange);
    wrist.position.set(ox + 1.7, oy + 1.8, oz + 1.5);
    wrist.castShadow = true;
    armG.add(wrist);
    box(armG, 0.08, 0.35, 0.12, ox + 1.62, oy + 1.75, oz + 1.85, M.white);
    box(armG, 0.08, 0.35, 0.12, ox + 1.78, oy + 1.75, oz + 1.85, M.white);
    box(armG, 0.22, 0.22, 0.22, ox + 1.7, oy + 1.75, oz + 1.95, M.moss);
    armG.traverse(part => {
      if (part.isMesh) part.userData.exteriorOnly = true;
    });
    g.add(armG);

    const dishG = new T.Group();
    dishG.userData.toggleKey = 'sensorDish';
    const dish = new T.Mesh(new T.SphereGeometry(0.9, 16, 12, 0, Math.PI * 2, 0, Math.PI / 2.2), M.cream);
    dish.rotation.x = 0.5;
    dish.rotation.y = -0.4;
    dish.position.set(1.6, 7.3, -1.2);
    dish.castShadow = true;
    dishG.add(dish);
    cylinder(dishG, 0.06, 0.6, 1.6, 7.4, -1.2, M.metal);
    g.add(dishG);

    const portalG = new T.Group();
    portalG.userData.toggleKey = 'portal';
    box(portalG, 2.6, 2.4, 0.5, 0, 0.4, 4.1, M.metal);
    windows(portalG, 2.2, 2.0, 0.1, 0, 0.5, 4.36, 1, 2);
    box(portalG, 3.2, 0.2, 1.2, 0, 2.8, 4.4, M.orange);
    g.add(portalG);

    const signG = new T.Group();
    signG.userData.toggleKey = 'sign';
    sign(signG, 'HERMES ROBOTICS LAB', 3.4, 0.65, 0, 3.4, 4.3);
    g.add(signG);
    const socket = new T.Object3D();
    socket.name = 'entry-socket';
    socket.position.set(0, 0, 4.8);
    g.add(socket);
    return g;
  }

  function officeBuilding() {
    const g = new T.Group();
    g.name = 'ai-office-building';
    box(g, 9.6, 0.35, 8.8, 0, 0, 0, M.stone);
    box(g, 8.8, 6.2, 8.0, 0, 0.35, -0.2, M.cream);
    windows(g, 7.8, 1.4, 0.1, 0, 0.9, 3.82, 1, 5);
    windows(g, 7.8, 1.4, 0.1, 0, 2.8, 3.82, 1, 5);
    windows(g, 7.8, 1.4, 0.1, 0, 4.7, 3.82, 1, 5);
    windows(g, 0.1, 1.4, 6.6, 4.42, 2.8, -0.2, 1, 4);
    windows(g, 0.1, 1.4, 6.6, -4.42, 2.8, -0.2, 1, 4);
    for (let y = 2.3; y <= 6.2; y += 1.9) box(g, 8.4, 0.12, 0.45, 0, y, 4.0, M.orange);
    box(g, 3.4, 0.22, 1.6, 0, 2.4, 4.3, M.orange);
    // 2 cột mái hiên cắm thẳng xuống đất (y = 0, hết bay lơ lửng ngoài mép nền)
    for (const x of [-1.5, 1.5]) cylinder(g, 0.08, 2.40, x, 0, 4.8, M.dark);
    // Tum kỹ thuật mái đá Travertine sáng + viền cam + ô kính thoáng (thay khối đen 5.2m x 4.8m)
    box(g, 5.2, 1.25, 4.8, -1.2, 6.55, -0.6, M.travertine);
    box(g, 5.36, 0.10, 4.96, -1.2, 7.80, -0.6, M.orange);
    box(g, 3.6, 0.55, 0.08, -1.2, 6.95, 1.82, M.glass);
    box(g, 9.0, 0.45, 0.1, 0, 6.55, 3.75, M.stone);
    // 2 dàn nóng máy lạnh vỏ xám sáng + quạt đỉnh (thay 2 trụ đen)
    for (const [rx, rz] of [[1.8, 1.2], [3.0, 1.2]]) {
      box(g, 0.95, 0.62, 0.72, rx, 6.55, rz, M.hvacMetal);
      box(g, 0.99, 0.05, 0.76, rx, 7.17, rz, M.solarFrame);
      cylinder(g, 0.24, 0.06, rx, 7.22, rz, M.dark, 12);
    }
    sign(g, 'AI INNOVATION HUB', 4.0, 0.65, 0, 2.7, 3.9);
    // Lan can mái bao kín + vườn mái xanh (các tòa trong ảnh tham chiếu đều có mái hoàn thiện); thêm sau cùng để giữ partId cũ
    box(g, 9.0, 0.45, 0.1, 0, 6.55, -4.15, M.stone);
    for (const x of [-4.45, 4.45]) box(g, 0.1, 0.45, 8.0, x, 6.55, -0.2, M.stone);
    box(g, 2.6, 0.2, 3.6, 2.9, 6.55, -2.1, M.moss);
    const socket = new T.Object3D();
    socket.name = 'entry-socket';
    socket.position.set(0, 0, 4.6);
    g.add(socket);
    return g;
  }

  // ==========================================
  // --- CALENDAR GLASS DOME PAVILION (NHÀ VÒM LỊCH LÀM VIỆC) ---
  // ==========================================
  function scheduleKiosk() {
    const g = new T.Group();
    g.name = 'schedule-operations-kiosk';

    const domeGlassMat = M.frostedGlass;
    const ribMat = M.dark;

    // 1. Stepped circular warm-stone plaza & plinth
    cylinder(g, 4.45, 0.18, 0, 0, 0, M.walk, 24);
    cylinder(g, 3.85, 0.28, 0, 0.18, 0, M.stone, 24);

    // 2. Panoramic recessed turquoise glass drum + warm cream base ring
    cylinder(g, 3.25, 0.55, 0, 0.46, 0, M.cream, 20);
    const glassDrum = new T.Mesh(new T.CylinderGeometry(3.10, 3.10, 2.25, 20), domeGlassMat);
    glassDrum.position.set(0, 2.10, 0);
    glassDrum.castShadow = true;
    glassDrum.receiveShadow = true;
    g.add(glassDrum);

    // 8 architectural columns around the pavilion perimeter
    for (let i = 0; i < 8; i++) {
      const ang = (i / 8) * Math.PI * 2 + Math.PI / 8;
      const cx = Math.cos(ang) * 3.35, cz = Math.sin(ang) * 3.35;
      cylinder(g, 0.18, 2.95, cx, 0.46, cz, M.cream, 10);
      cylinder(g, 0.24, 0.22, cx, 0.46, cz, M.stone, 10);
    }

    // 3. Chunky ring cornice (>= 0.30m) + AN PHIM orange accent ring
    cylinder(g, 3.72, 0.34, 0, 3.22, 0, M.cream, 24);
    cylinder(g, 3.84, 0.18, 0, 3.56, 0, M.orange, 24);

    // 4. Translucent faceted Glass Dome + 8 curved meridian ribs
    const domeGeo = new T.SphereGeometry(3.25, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.5);
    const dome = new T.Mesh(domeGeo, domeGlassMat);
    dome.position.set(0, 3.68, 0);
    dome.castShadow = true;
    g.add(dome);
    for (let i = 0; i < 8; i++) {
      const rib = new T.Mesh(new T.TorusGeometry(3.28, 0.065, 6, 18, Math.PI), ribMat);
      rib.position.set(0, 3.68, 0);
      rib.rotation.y = (i / 8) * Math.PI;
      g.add(rib);
    }

    // 5. Iconic 3D AN PHIM Calendar Sculpture perched on the dome crown
    const calG = new T.Group();
    calG.position.set(0, 7.05, 0);
    calG.rotation.y = 0.28;
    // Pedestal collar on dome apex
    cylinder(calG, 0.85, 0.30, 0, -0.35, 0, M.stone, 16);
    // Calendar main page block (warm white) + bright AN PHIM orange header bar
    box(calG, 2.35, 1.55, 0.34, 0, 0.0, 0, M.white);
    box(calG, 2.42, 0.52, 0.40, 0, 1.52, 0, M.orange);
    // 3 silver binder rings at top
    for (const rx of [-0.72, 0, 0.72]) {
      const ring = new T.Mesh(new T.TorusGeometry(0.18, 0.055, 8, 16), M.metal);
      ring.position.set(rx, 2.08, 0);
      ring.rotation.y = Math.PI / 2;
      calG.add(ring);
    }
    // Crisp calendar grid graphic on both front and back faces
    const calCanvas = document.createElement('canvas');
    calCanvas.width = 256; calCanvas.height = 192;
    const cctx = calCanvas.getContext('2d');
    cctx.fillStyle = '#fffdf7'; cctx.fillRect(0, 0, 256, 192);
    cctx.fillStyle = '#e8833a'; cctx.fillRect(0, 0, 256, 46);
    cctx.fillStyle = '#ffffff'; cctx.font = '900 28px "Be Vietnam Pro", Arial, sans-serif';
    cctx.textAlign = 'center'; cctx.textBaseline = 'middle';
    cctx.fillText('LỊCH', 128, 24);
    for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) {
      cctx.fillStyle = (r === 1 && c === 2) ? '#e8833a' : '#dbe2ea';
      cctx.fillRect(24 + c * 54, 62 + r * 38, 42, 26);
    }
    const calTex = new T.CanvasTexture(calCanvas);
    calTex.colorSpace = T.SRGBColorSpace;
    const calFaceMat = new T.MeshBasicMaterial({ map: calTex });
    for (const s of [-1, 1]) {
      const face = new T.Mesh(new T.PlaneGeometry(2.18, 1.62), calFaceMat);
      face.position.set(0, 0.96, s * 0.21);
      face.rotation.y = s > 0 ? 0 : Math.PI;
      calG.add(face);
    }
    g.add(calG);

    // 6. Welcoming Front Portico facing +Z
    box(g, 2.9, 0.28, 1.35, 0, 2.95, 3.65, M.orange);
    box(g, 2.4, 2.45, 0.28, 0, 0.46, 3.32, M.dark);
    box(g, 1.9, 2.20, 0.14, 0, 0.50, 3.44, domeGlassMat);
    sign(g, 'LỊCH LÀM VIỆC', 2.8, 0.48, 0, 3.38, 3.92);

    const socket = new T.Object3D();
    socket.name = 'entry-socket';
    socket.position.set(0, 0, 4.4);
    g.add(socket);
    return g;
  }

  // ==========================================
  // --- REAL ORACLE CORPORATE HEADQUARTERS (OPTION 2: SANDSTONE RIBBON FACADE) ---
  // ==========================================

  // Helper dựng trọn vẹn bộ chữ 3D nổi ORACLE màu đỏ đùn khối nhô ra khỏi tường, đổ bóng thật
  function create3DOracleLetters(targetGroup, posX, posY, posZ) {
    const lettersGroup = new T.Group();
    lettersGroup.name = 'oracle-3d-hero-letters';
    lettersGroup.userData.toggleKey = 'oracleSign';

    const redMat = new T.MeshStandardMaterial({
      color: 0xEA1B25,
      roughness: 0.28,
      metalness: 0.20,
      emissive: 0x3a0000,
      emissiveIntensity: 0.25
    });

    const extrudeSettings = {
      depth: 0.14,
      bevelEnabled: true,
      bevelThickness: 0.02,
      bevelSize: 0.012,
      bevelSegments: 2
    };

    // Chữ O
    function makeO(w = 0.54, h = 0.62, t = 0.11) {
      const s = new T.Shape();
      const r = 0.18;
      s.moveTo(r, 0);
      s.lineTo(w - r, 0);
      s.quadraticCurveTo(w, 0, w, r);
      s.lineTo(w, h - r);
      s.quadraticCurveTo(w, h, w - r, h);
      s.lineTo(r, h);
      s.quadraticCurveTo(0, h, 0, h - r);
      s.lineTo(0, r);
      s.quadraticCurveTo(0, 0, r, 0);

      const hole = new T.Path();
      const hr = Math.max(0.04, r - t * 0.7);
      hole.moveTo(t + hr, t);
      hole.lineTo(w - t - hr, t);
      hole.quadraticCurveTo(w - t, t, w - t, t + hr);
      hole.lineTo(w - t, h - t - hr);
      hole.quadraticCurveTo(w - t, h - t, w - t - hr, h - t);
      hole.lineTo(t + hr, h - t);
      hole.quadraticCurveTo(t, h - t, t, h - t - hr);
      hole.lineTo(t, t + hr);
      hole.quadraticCurveTo(t, t, t + hr, t);
      s.holes.push(hole);
      return new T.ExtrudeGeometry(s, extrudeSettings);
    }

    // Chữ R
    function makeR(w = 0.50, h = 0.62, t = 0.11) {
      const s = new T.Shape();
      const r = 0.14;
      s.moveTo(0, 0);
      s.lineTo(t, 0);
      s.lineTo(t, h * 0.42);
      s.lineTo(w - t * 0.8, 0);
      s.lineTo(w, 0);
      s.lineTo(w * 0.58, h * 0.42);
      s.lineTo(w - r, h * 0.42);
      s.quadraticCurveTo(w, h * 0.42, w, h * 0.42 + r);
      s.lineTo(w, h - r);
      s.quadraticCurveTo(w, h, w - r, h);
      s.lineTo(0, h);
      s.closePath();

      const hole = new T.Path();
      const hr = 0.05;
      const holeBottom = h * 0.42 + t;
      const holeTop = h - t;
      hole.moveTo(t, holeBottom);
      hole.lineTo(w - t - hr, holeBottom);
      hole.quadraticCurveTo(w - t, holeBottom, w - t, holeBottom + hr);
      hole.lineTo(w - t, holeTop - hr);
      hole.quadraticCurveTo(w - t, holeTop, w - t - hr, holeTop);
      hole.lineTo(t, holeTop);
      hole.closePath();
      s.holes.push(hole);
      return new T.ExtrudeGeometry(s, extrudeSettings);
    }

    // Chữ A
    function makeA(w = 0.52, h = 0.62, t = 0.11) {
      const s = new T.Shape();
      const hw = w * 0.5;
      const topW = 0.14;
      const htw = topW * 0.5;
      s.moveTo(0, 0);
      s.lineTo(t * 1.15, 0);
      s.lineTo(w * 0.26, h * 0.30);
      s.lineTo(w * 0.74, h * 0.30);
      s.lineTo(w - t * 1.15, 0);
      s.lineTo(w, 0);
      s.lineTo(hw + htw, h);
      s.lineTo(hw - htw, h);
      s.closePath();

      const hole = new T.Path();
      hole.moveTo(w * 0.31, h * 0.41);
      hole.lineTo(w * 0.69, h * 0.41);
      hole.lineTo(hw, h - t * 1.2);
      hole.closePath();
      s.holes.push(hole);
      return new T.ExtrudeGeometry(s, extrudeSettings);
    }

    // Chữ C
    function makeC(w = 0.50, h = 0.62, t = 0.11) {
      const s = new T.Shape();
      const r = 0.18;
      const cut = 0.14;
      s.moveTo(w, h - cut);
      s.lineTo(w - t, h - cut);
      s.quadraticCurveTo(w - t, h - t, w - r, h - t);
      s.lineTo(r, h - t);
      s.quadraticCurveTo(t, h - t, t, h - r);
      s.lineTo(t, r);
      s.quadraticCurveTo(t, t, r, t);
      s.lineTo(w - r, t);
      s.quadraticCurveTo(w - t, t, w - t, cut);
      s.lineTo(w, cut);
      s.quadraticCurveTo(w, 0, w - r, 0);
      s.lineTo(r, 0);
      s.quadraticCurveTo(0, 0, 0, r);
      s.lineTo(0, h - r);
      s.quadraticCurveTo(0, h, r, h);
      s.lineTo(w - r, h);
      s.quadraticCurveTo(w, h, w, h - cut);
      s.closePath();
      return new T.ExtrudeGeometry(s, extrudeSettings);
    }

    // Chữ L
    function makeL(w = 0.42, h = 0.62, t = 0.11) {
      const s = new T.Shape();
      s.moveTo(0, 0);
      s.lineTo(w, 0);
      s.lineTo(w, t);
      s.lineTo(t, t);
      s.lineTo(t, h);
      s.lineTo(0, h);
      s.closePath();
      return new T.ExtrudeGeometry(s, extrudeSettings);
    }

    // Chữ E
    function makeE(w = 0.46, h = 0.62, t = 0.11) {
      const s = new T.Shape();
      const midW = w * 0.88;
      const midY = (h - t) * 0.5;
      s.moveTo(0, 0);
      s.lineTo(w, 0);
      s.lineTo(w, t);
      s.lineTo(t, t);
      s.lineTo(t, midY);
      s.lineTo(midW, midY);
      s.lineTo(midW, midY + t);
      s.lineTo(t, midY + t);
      s.lineTo(t, h - t);
      s.lineTo(w, h - t);
      s.lineTo(w, h);
      s.lineTo(0, h);
      s.closePath();
      return new T.ExtrudeGeometry(s, extrudeSettings);
    }

    const letterDefs = [
      { geom: makeO(0.54, 0.62, 0.11), width: 0.54 },
      { geom: makeR(0.50, 0.62, 0.11), width: 0.50 },
      { geom: makeA(0.52, 0.62, 0.11), width: 0.52 },
      { geom: makeC(0.50, 0.62, 0.11), width: 0.50 },
      { geom: makeL(0.42, 0.62, 0.11), width: 0.42 },
      { geom: makeE(0.46, 0.62, 0.11), width: 0.46 }
    ];

    const spacing = 0.10;
    let curX = 0;
    for (const item of letterDefs) {
      const mesh = new T.Mesh(item.geom, redMat);
      mesh.position.set(curX, 0, 0);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      lettersGroup.add(mesh);
      curX += item.width + spacing;
    }

    lettersGroup.position.set(posX, posY, posZ);
    targetGroup.add(lettersGroup);
  }


  function oracleCloudBuilding() {
    const g = new T.Group();
    g.name = 'oracle-corporate-sandstone-ribbon-campus';

    // 1. Plinth & Forecourt Plaza (Nền móng đá kiên cố & vỉa hè: 13.0m x 10.4m)
    box(g, 13.0, 0.35, 10.4, 0, 0, -0.2, M.stone);
    box(g, 12.4, 0.08, 9.8, 0, 0.35, -0.2, M.walk);

    // Dải hàng rào cây bụi Shrub Hedges chuẩn dự án AN PHIM (Thay thế hàng cây chậu tròn cũ theo đúng ảnh mẫu của Sếp)
    const treesG = new T.Group();
    treesG.userData.toggleKey = 'trees';

    // Dải hàng rào cây bụi Shrub Hedge chạy dọc theo hàng cột mặt tiền bên phải (X: -0.55 -> 4.85, Dài 5.4m)
    const shrubHedge = createShrubHedgeRow({ length: 5.4, height: 0.88, depth: 0.62 });
    shrubHedge.position.set(2.15, 0.35, 4.22);
    treesG.add(shrubHedge);

    // Cột đèn chiếu sáng công viên màu đen ở hai góc lối đi (Khớp chuẩn vị trí sếp đã tinh chỉnh)
    for (const lx of [-5.82, 5.90]) {
      cylinder(treesG, 0.05, 2.2, lx, 0.35, 4.25, M.dark, 8);
      box(treesG, 0.35, 0.08, 0.15, lx, 2.50, 4.25, M.dark);
    }
    g.add(treesG);

    // 2. KHỐI THÂN NHÀ CHÍNH 3 TẦNG (Lùi độ sâu về sau theo yêu cầu của Sếp: Sâu 8.2m, Z = -0.66)
    box(g, 12.2, 6.6, 8.2, 0, 0.35, -0.66, M.cream);

    // 3. KHỐI MẶT TIỀN TRUNG TÂM BÊ TÔNG SA THẠCH 3 TẦNG (Lùi về Z = 3.44m, cách xa hàng cây 0.23m)
    // TẦNG 1: Hệ cột trụ bê tông đứng (Colonnade Piers) cao 1.95m
    box(g, 9.2, 1.95, 0.10, 0, 0.35, 3.32, M.glass); // Kính nền tầng 1 thụt vào
    for (let x = -4.4; x <= 4.4; x += 1.1) {
      box(g, 0.36, 1.95, 0.32, x, 0.35, 3.44, M.cream); // Cột sa thạch tầng 1
    }

    // TẦNG 2 & 3: CÁC DẢI BĂNG KÍNH NGANG (Ribbon Windows Tầng 2 & Tầng 3)
    const ribbonWindowsG = new T.Group();
    ribbonWindowsG.userData.toggleKey = 'ribbonWindows';
    // TẦNG 2:
    box(ribbonWindowsG, 9.2, 0.65, 0.30, 0, 2.30, 3.44, M.cream); // Tường đai tầng 2
    box(ribbonWindowsG, 9.0, 1.05, 0.12, 0, 2.95, 3.42, M.glass); // Dải kính băng ngang tầng 2
    for (let x = -4.2; x <= 4.2; x += 0.75) {
      box(ribbonWindowsG, 0.095, 1.05, 0.18, x, 2.95, 3.45, M.dark); // Nan kính chia ô nhỏ
    }
    // TẦNG 3:
    box(ribbonWindowsG, 9.2, 0.65, 0.30, 0, 4.00, 3.44, M.cream); // Tường đai tầng 3
    box(ribbonWindowsG, 9.0, 1.05, 0.12, 0, 4.65, 3.42, M.glass); // Dải kính băng ngang tầng 3
    for (let x = -4.2; x <= 4.2; x += 0.75) {
      box(ribbonWindowsG, 0.095, 1.05, 0.18, x, 4.65, 3.45, M.dark);
    }
    g.add(ribbonWindowsG);

    // TRÁN TƯỜNG TRÊN CÙNG BÊ TÔNG SA THẠCH (Parapet Fascia: Y = 5.70 -> 6.95m, cao 1.25m)
    box(g, 9.2, 1.25, 0.32, 0, 5.70, 3.44, M.cream);

    // 4. CHỮ THƯƠNG HIỆU "ORACLE" 3D NỔI MÀU ĐỎ NỔI BẬT Ở GÓC PHẢI (Hero 3D Extruded Red Letters)
    // Bộ chữ nổi 3D đùn khối nhô ra khỏi tường, đổ bóng thật
    create3DOracleLetters(g, 0.85, 6.00, 3.61);

    // 5. HAI CÁNH KÍNH HAI BÊN ĐẦU HỒI (Full Glass Curtain Wall Wings: Trái & Phải - Lùi theo độ sâu 8.2m)
    // Cánh trái (X: -6.1 -> -4.6, Rộng 1.5m)
    box(g, 1.5, 6.6, 8.2, -5.35, 0.35, -0.66, M.glass);
    for (let f = 0; f <= 3; f++) {
      const fy = 0.35 + f * 1.95;
      box(g, 1.55, 0.16, 8.25, -5.35, fy, -0.66, M.white); // Dải spandrel trắng ngang cánh trái
      box(g, 1.56, 0.06, 8.26, -5.35, fy + 0.05, -0.66, M.dark);
    }

    // Cánh phải (X: 4.6 -> 6.1, Rộng 1.5m)
    box(g, 1.5, 6.6, 8.2, 5.35, 0.35, -0.66, M.glass);
    for (let f = 0; f <= 3; f++) {
      const fy = 0.35 + f * 1.95;
      box(g, 1.55, 0.16, 8.25, 5.35, fy, -0.66, M.white); // Dải spandrel trắng ngang cánh phải
      box(g, 1.56, 0.06, 8.26, 5.35, fy + 0.05, -0.66, M.dark);
    }

    // 6. CỔNG SẢNH ĐÓN KHÁCH (Entrance Canopy & Door Trim - Lùi hài hòa với mặt tiền)
    const canopyG = new T.Group();
    canopyG.userData.toggleKey = 'canopy';
    // Mái che sảnh đón màu cam AN PHIM rực rỡ
    box(canopyG, 2.6, 0.18, 1.1, -3.2, 2.15, 3.85, M.orange);
    box(canopyG, 2.65, 0.06, 1.15, -3.2, 2.33, 3.85, M.orange);
    // Khung viền cửa sảnh đón màu cam
    box(canopyG, 2.3, 0.08, 0.12, -3.2, 2.08, 3.48, M.orange);
    box(canopyG, 0.08, 1.75, 0.12, -4.3, 0.35, 3.48, M.orange);
    box(canopyG, 0.08, 1.75, 0.12, -2.1, 0.35, 3.48, M.orange);
    windows(canopyG, 2.1, 1.72, 0.10, -3.2, 0.35, 3.46, 1, 2);
    box(canopyG, 2.8, 0.12, 0.6, -3.2, 0.12, 3.85, M.stone);
    g.add(canopyG);

    // 7. TẦNG MÁI PHẲNG & TRẦN MÁI MÀU CAM (Roof Parapet & Soffit Deck - Sâu 8.3m, Z = -0.66)
    box(g, 12.3, 0.30, 8.3, 0, 6.95, -0.66, M.cream);

    // Diềm trần & mặt phẳng trần sàn mái màu cam AN PHIM (1 khối đơn sạch, bỏ lớp chồng 0.02m gây giật!)
    const orangeRoofG = new T.Group();
    orangeRoofG.userData.toggleKey = 'orangeRoof';
    box(orangeRoofG, 12.4, 0.12, 8.4, 0, 7.25, -0.66, M.orange);
    g.add(orangeRoofG);

    // Khối kỹ thuật giật cấp nhô cao phía sau mái (Penthouse Y = 6.95 -> 7.55m)
    const penthouseG = new T.Group();
    penthouseG.userData.toggleKey = 'penthouse';
    box(penthouseG, 8.4, 0.60, 4.8, 0, 6.95, -1.9, M.cream);
    box(penthouseG, 8.5, 0.08, 4.9, 0, 7.55, -1.9, M.orange);
    // Cụm dàn nóng máy lạnh HVAC vỏ thép xám sáng + khe gió + 2 quạt đỉnh
    box(penthouseG, 2.4, 0.82, 1.5, -1.8, 7.63, -1.9, M.hvacMetal);
    box(penthouseG, 2.46, 0.07, 1.56, -1.8, 8.45, -1.9, M.solarFrame);
    box(penthouseG, 1.9, 0.50, 0.04, -1.8, 7.78, -1.15, M.dark);
    for (const fx of [-2.35, -1.25]) {
      cylinder(penthouseG, 0.38, 0.08, fx, 8.51, -1.9, M.dark, 16);
      cylinder(penthouseG, 0.28, 0.04, fx, 8.57, -1.9, M.solarFrame, 12);
    }
    g.add(penthouseG);

    // Sân mái trước khối kỹ thuật: lan can kem, dàn pin mặt trời và bồn cây (mái trong ảnh tham chiếu không để trống).
    // Thêm sau cùng: partId của Studio đánh theo thứ tự mesh, chi tiết mới không được chen vào giữa.
    const roofDeckG = new T.Group();
    roofDeckG.userData.toggleKey = 'roofEquipment';
    box(roofDeckG, 12.4, 0.32, 0.16, 0, 7.37, 3.46, M.cream);
    for (const x of [-6.12, 6.12]) box(roofDeckG, 0.16, 0.32, 8.4, x, 7.37, -0.66, M.cream);
    roofKitbash(roofDeckG, 12.2, 8.2, 7.33, {
      solarCount: 3, solarStartX: -4.4, solarZ: 2.0,
      hvac: false,
      planter: true, planterX: 3.9, planterZ: 2.1
    });
    g.add(roofDeckG);

    // Socket vị trí nhân vật bước vào sảnh
    const socket = new T.Object3D();
    socket.name = 'entry-socket';
    socket.position.set(-3.2, 0, 4.3);
    g.add(socket);

    return g;
  }

  // ==========================================
  // --- SILICON VALLEY TECH CAMPUS / META REPOSITORY ---
  // ==========================================
  function databaseBuilding() {
    const g = new T.Group();
    g.name = 'silicon-valley-meta-tech-campus';

    // 1. Forecourt Plinth & Landscaped Plaza (Nền móng đá & Sân đi bộ: 10.4m x 8.6m)
    box(g, 10.4, 0.30, 8.6, 0, 0, -0.2, M.stone);
    box(g, 9.8, 0.08, 8.0, 0, 0.30, -0.2, M.walk);

    // Hàng cột trụ an ninh bảo vệ màu cam AN PHIM dọc lối vào phía trước (chừa khoảng trống sạch trước cửa cổng x = -3.6..-0.6)
    const bollardsG = new T.Group();
    bollardsG.userData.toggleKey = 'bollards';
    for (const bx of [-4.2, -0.35, 0.65, 1.65, 2.65, 3.65, 4.45]) {
      cylinder(bollardsG, 0.07, 0.06, bx, 0.38, 3.95, M.dark, 12);
      cylinder(bollardsG, 0.055, 0.56, bx, 0.44, 3.95, M.orange, 12);
    }
    // Hai bồn cây đá Travertine + bụi cây Ghibli xanh tự nhiên hai bên lối vào (đứng vững trên nền đá)
    const leafMat = getGhibliCanopyMaterial();
    const bGeo = getArchBushGeo();
    for (const [px, rot] of [[-4.35, 0.4], [4.35, 2.1]]) {
      box(bollardsG, 1.15, 0.42, 1.15, px, 0.38, 3.25, M.travertine);
      box(bollardsG, 0.92, 0.06, 0.92, px, 0.78, 3.25, M.walk);
      const bush = new T.Mesh(bGeo, leafMat);
      bush.position.set(px, 0.84, 3.25);
      bush.rotation.y = rot;
      bush.scale.setScalar(0.68);
      bush.castShadow = bush.receiveShadow = true;
      bollardsG.add(bush);
    }
    g.add(bollardsG);

    // 2. Khối Thân Nhà Chính 4 Tầng Hiện Đại (crisp BoxGeometry khớp 100% góc vuông 90° vách kính tràn viền, không lòi góc bo chunkyBox!)
    {
      const mainBody = new T.Mesh(new T.BoxGeometry(9.58, 7.5, 7.18), M.cream);
      mainBody.position.set(0, 0.35 + 3.75, -0.4);
      mainBody.castShadow = mainBody.receiveShadow = true;
      g.add(mainBody);
    }

    // 3. CÁNH TRÁI & TRUNG TÂM: MẶT DỰNG VÁCH KÍNH TRÀN VIỀN (Full Curtain Wall Facade)
    const curtainG = new T.Group();
    curtainG.userData.toggleKey = 'curtainWall';
    // Tấm kính lớn nguyên khối trong suốt mặt trước (X: -4.8 -> 0.6, Rộng 5.4m, Cao 7.5m)
    box(curtainG, 5.4, 7.5, 0.08, -2.1, 0.35, 3.22, M.glass);
    // Tấm kính bên hông trái
    box(curtainG, 0.08, 7.5, 7.2, -4.8, 0.35, -0.4, M.glass);

    // Lưới nan nhôm đứng (Vertical Mullions) màu kim loại sẫm sắc sảo (đủ dày chống rụng pixel khi zoom xa)
    for (let x = -4.8; x <= 0.65; x += 0.9) {
      box(curtainG, 0.105, 7.5, 0.15, x, 0.35, 3.255, M.dark);
    }
    // Nan nhôm bên hông trái
    for (let z = -3.8; z <= 3.0; z += 1.1) {
      box(curtainG, 0.15, 7.5, 0.105, -4.835, 0.35, z, M.dark);
    }

    // Dầm sàn ngang chia 4 tầng (Floor Transoms & Slabs) lộ sau lớp kính
    for (let f = 1; f <= 3; f++) {
      const fy = 0.35 + f * 1.88;
      box(curtainG, 5.4, 0.14, 0.14, -2.1, fy, 3.24, M.dark);
      box(curtainG, 0.14, 0.14, 7.2, -4.82, fy, -0.4, M.dark);
      // Sàn bê tông ẩn hiện sau kính
      box(curtainG, 5.2, 0.10, 7.0, -2.1, fy - 0.05, -0.4, M.stone);
    }
    g.add(curtainG);

    // 4. BIỂU TƯỢNG LOGO 3D SUPABASE NỔI BẬT (Hero 3D Supabase Emerald Bolt Symbol)
    // Gắn nổi bật ngay giữa mặt tiền vách kính ở cao độ tầng 2-3 (y = 4.4m, z = 3.35m)
    const logoGroup = new T.Group();
    logoGroup.name = 'hero-3d-supabase-logo';
    logoGroup.userData.toggleKey = 'supabaseLogo';

    // Mảnh trái (Upper-left emerald shard)
    const s1 = new T.Shape();
    s1.moveTo(0.04, 0.95);
    s1.lineTo(-0.75, -0.05);
    s1.lineTo(-0.75, -0.36);
    s1.lineTo(-0.08, -0.36);
    s1.lineTo(0.04, -0.16);
    s1.closePath();
    const g1 = new T.ExtrudeGeometry(s1, { depth: 0.16, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.03, bevelSegments: 3 });
    const meshL = new T.Mesh(g1, M.supabaseGreen);
    meshL.castShadow = true;
    logoGroup.add(meshL);

    // Mảnh phải (Lower-right dark emerald shard - đối xứng qua tâm và trượt nhẹ)
    const s2 = new T.Shape();
    s2.moveTo(-0.04, -0.95);
    s2.lineTo(0.75, 0.05);
    s2.lineTo(0.75, 0.36);
    s2.lineTo(0.08, 0.36);
    s2.lineTo(-0.04, 0.16);
    s2.closePath();
    const g2 = new T.ExtrudeGeometry(s2, { depth: 0.16, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.03, bevelSegments: 3 });
    const meshR = new T.Mesh(g2, M.supabaseDark);
    meshR.castShadow = true;
    logoGroup.add(meshR);

    logoGroup.position.set(-2.1, 4.4, 3.34);
    g.add(logoGroup);

    // 5. CÁNH PHẢI: KHỐI VĂN PHÒNG BÊ TÔNG HIỆN ĐẠI (Punched Concrete Wing)
    // 4 tầng cửa sổ kính băng ngang hình chữ nhật chia ô (X: 0.6 -> 4.8)
    for (let f = 0; f < 4; f++) {
      const fy = 0.35 + f * 1.88;
      // Cửa sổ mặt trước
      recessedWindows(g, 3.6, 1.25, 0.12, 2.7, fy + 0.94, 3.22, 1, 3, { depth: 0.18 });
      // Cửa sổ mặt bên phải (X = 4.8)
      recessedWindows(g, 5.6, 1.25, 0.12, 4.82, fy + 0.94, -0.4, 1, 4, { depth: 0.18, axis: 'z' });
    }

    // 6. CỔNG SẢNH ĐÓN NHÔ RA PHÍA TRƯỚC (Khung cổng 2 trụ + mái đón chuẩn, không bị khối đặc che/chớp cửa kính)
    const portalG = new T.Group();
    portalG.userData.toggleKey = 'portal';
    // Hai trụ cổng đá Travertine tách sạch 2cm trước vách kính tràn viền (z: 3.28..4.10 -> 0% Z-fighting với kính z=3.22!)
    box(portalG, 0.32, 2.30, 0.82, -3.38, 0.35, 3.69, M.travertine);
    box(portalG, 0.32, 2.30, 0.82, -0.82, 0.35, 3.69, M.travertine);
    box(portalG, 2.96, 0.26, 1.02, -2.1, 2.46, 3.68, M.travertine);
    box(portalG, 3.00, 0.07, 1.06, -2.1, 2.72, 3.68, M.orange);
    // Hốc cửa kính 2 cánh khung nhôm tối màu đặt rõ phía trước tường chính (không chồng khối đặc)
    windows(portalG, 2.24, 2.08, 0.10, -2.1, 0.38, 3.74, 1, 2);
    // Bậc tam cấp đá đón khách liền mạch xuống mặt đất
    box(portalG, 3.2, 0.18, 0.55, -2.1, 0.18, 4.22, M.travertine);
    box(portalG, 3.4, 0.18, 0.55, -2.1, 0.0, 4.68, M.travertine);
    g.add(portalG);

    // 7. TẦNG MÁI PHẲNG HIỆN ĐẠI (Modern Minimalist Parapet Roof)
    box(g, 9.8, 0.45, 7.4, 0, 7.85, -0.4, M.cream);
    box(g, 9.9, 0.08, 7.5, 0, 8.28, -0.4, M.white);
    box(g, 9.4, 0.04, 7.0, 0, 7.90, -0.4, M.travertine); // Sàn mái phẳng đá Travertine sáng đồng bộ HQ

    // Cụm dàn nóng máy lạnh HVAC vỏ thép xám sáng + khe gió + 2 quạt đỉnh
    const roofG = new T.Group();
    roofG.userData.toggleKey = 'roofEquipment';
    box(roofG, 2.2, 0.86, 1.5, 2.0, 7.94, -1.6, M.hvacMetal);
    box(roofG, 2.26, 0.07, 1.56, 2.0, 8.80, -1.6, M.solarFrame);
    box(roofG, 1.75, 0.52, 0.04, 2.0, 8.10, -0.85, M.dark);
    for (const fx of [1.5, 2.5]) {
      cylinder(roofG, 0.36, 0.08, fx, 8.86, -1.6, M.dark, 16);
      cylinder(roofG, 0.26, 0.04, fx, 8.92, -1.6, M.solarFrame, 12);
    }
    // Dàn pin mặt trời, giếng trời kính và bồn cây mái
    roofKitbash(roofG, 9.4, 7.0, 8.30, {
      solarCount: 2, solarStartX: -3.2, solarZ: -1.7,
      hvac: false,
      planter: true, planterX: -2.6, planterZ: 1.7
    });
    box(roofG, 2.6, 0.22, 1.8, 2.0, 8.36, 1.5, M.stone);
    box(roofG, 2.3, 0.16, 1.5, 2.0, 8.54, 1.5, M.glass);
    box(roofG, 0.08, 0.2, 1.5, 2.0, 8.54, 1.5, M.cream);
    g.add(roofG);

    // Socket vị trí nhân vật bước vào sảnh
    const socket = new T.Object3D();
    socket.name = 'entry-socket';
    socket.position.set(-2.1, 0, 5.2);
    g.add(socket);

    return g;
  }

  function googleCloudBuilding() {
    const g = new T.Group();
    g.name = 'google-cloud-edge-node';
    box(g, 6.8, 0.35, 5.8, 0, 0, 0, M.stone);
    box(g, 6.0, 3.4, 5.0, 0, 0.35, -0.2, M.cream);
    windows(g, 5.2, 2.6, 0.1, 0, 0.7, 2.32, 2, 4);
    windows(g, 0.1, 2.6, 4.2, 3.02, 0.7, -0.2, 2, 3);
    box(g, 6.6, 0.22, 5.6, 0, 3.75, -0.1, M.cream);
    box(g, 6.75, 0.06, 5.75, 0, 3.93, -0.1, M.orange);
    box(g, 6.4, 0.12, 5.4, 0, 3.97, -0.1, M.moss);
    box(g, 2.6, 0.18, 1.4, 0, 2.4, 2.8, M.orange);
    for (const x of [-1.1, 1.1]) box(g, 0.12, 2.40, 0.12, x, 0, 3.3, M.metal);
    sign(g, 'GOOGLE CLOUD', 2.6, 0.5, 0, 2.8, 2.8);
    cylinder(g, 0.5, 0.6, 1.2, 4.09, -1.0, M.metal, 12);
    const socket = new T.Object3D();
    socket.name = 'entry-socket';
    socket.position.set(0, 0, 3.6);
    g.add(socket);
    return g;
  }

  // Tòa nhỏ dựng bằng code theo ảnh tham chiếu (thay các model GLB mặt phẳng): khối kem bo cạnh, băng kính ngọc,
  // mái hiên cam, gờ mái + lan can, mái có thiết bị / pin mặt trời / vườn. Chỉ là hình khối; không chứa dữ liệu vận hành.
  // Mỗi tòa = một khối đế (podium, có cửa chính) + tùy chọn một khối tháp (tower) hẹp hơn đặt lệch trên đế, để dáng nhà khác nhau:
  //   tower.span / depth = tỉ lệ bề rộng / chiều sâu so với đế; tower.side = -1 trái, 1 phải, 0 giữa; phần mái đế còn hở là sân thượng (terrace).
  //   roof = thiết bị trên mái: units | ac | solar | garden | lounge | crown; deck = tấm mái cam nhô ra thay cho lan can.
  // wing = cánh nhà thấp hơn nối vào một bên khối đế, tạo mặt bằng chữ L: side = -1 trái / 1 phải, len = chiều dài nhô ra khỏi tường bên,
  //   d = chiều sâu cánh, at = 'back' (góc lõm chữ L ở phía trước) | 'front'; mái cánh là sân thượng (wing.roof).
  // plot = [rộng, sâu] mặt bằng tối đa trên campus (m). Tòa không có cánh: bằng đúng mặt bằng của model cũ, giữ nguyên khe hở 5 m.
  // Tòa có cánh (lô được nới rộng tại chỗ): plotHeight = chiều cao tối đa (m); front = khoảng cách từ vị trí trong topology tới mép trước
  //   của lô (bằng nửa chiều sâu lô cũ). Khối đế vẫn đứng đúng vị trí topology và cửa chính ở chỗ cũ; lô chỉ nới về phía cánh và ra sau.
  // Kích thước theo đơn vị mô hình, sát tỉ lệ thật (hệ số co khi đặt vào lô ~0.9-1) để tầng, ô kính và gờ mái to, dày khối như ảnh mẫu
  const SMALL_BUILDINGS = {
    documents: {scale: 1.25, w: 5.0, d: 4.6, fh: 2.3, cols: 2, stripe: true, podium: 2, tower: {floors: 1, span: 0.62, side: 1, roof: 'units'},
      wing: {side: -1, len: 5.6, d: 4.0, at: 'back', floors: 2, fh: 1.95, cols: 3, roof: 'lounge'}, plot: [10.5, 6.13], plotHeight: 9.2, front: 3.065},
    drive: {scale: 1.25, w: 5.6, d: 5.4, fh: 2.7, cols: 3, garage: true, podium: 1, terrace: 'solar', tower: {floors: 1, fh: 2.2, span: 0.55, side: -1, roof: 'ac'},
      wing: {side: 1, len: 4.8, d: 4.2, at: 'back', floors: 1, fh: 2.7, cols: 2, roof: 'garden'}, plot: [10.0, 6.4], plotHeight: 6.4, front: 1.66},
    google: {scale: 1.25, w: 3.2, d: 6.2, fh: 2.2, cols: 2, stripe: true, podium: 3, roof: 'solar', deck: true, sign: 'GOOGLE CLOUD',
      wing: {side: 1, len: 4.8, d: 4.2, at: 'front', floors: 2, fh: 2.1, cols: 3, roof: 'solar'}, plot: [8.2, 7.2], plotHeight: 8.2, front: 2.5},
    proj_24: {scale: 1.25, w: 5.6, d: 5.0, fh: 2.3, cols: 2, podium: 2, tower: {floors: 1, span: 0.6, side: 1, roof: 'garden'}, plot: [6.2, 5.77], plotHeight: 8.4},
    proj_25: {scale: 1.25, w: 5.6, d: 4.2, fh: 2.3, cols: 3, podium: 1, terrace: 'none', tower: {floors: 1, span: 0.72, depth: 0.74, side: 0, roof: 'solar', deck: true}, plot: [5.0, 4.4], plotHeight: 5.6},
    proj_05: {scale: 1.15, w: 3.4, d: 2.8, fh: 2.0, cols: 2, podium: 2, roof: 'crown', plot: [3.0, 3.29], plotHeight: 5.6},
    other: {w: 4.8, d: 4.6, cols: 3, podium: 2, roof: 'garden', plot: [4.4, 4.4]}
  };
  const smallBuildingSpec = kind => SMALL_BUILDINGS[kind] || SMALL_BUILDINGS.other;
  // scale phóng cả lô (rộng, cao, sâu, mép trước) so với kích thước dựng hình, để tòa nhỏ to tương xứng với khuôn viên như ảnh mẫu.
  // {size: [rộng, cao | null, sâu], front}; cao = null thì dùng chiều cao của hạng công trình (grade); front = null thì lô nằm cân quanh vị trí topology
  const smallBuildingPlot = kind => {
    const K = smallBuildingSpec(kind);
    const k = K.scale || 1;
    return {size: [K.plot[0] * k, K.plotHeight ? K.plotHeight * k : null, K.plot[1] * k], front: K.front != null ? K.front * k : null};
  };

  // Chồng các tầng của một khối: thân kem, băng kính bốn mặt, bệ cửa sổ chạy quanh. entry = 'door' | 'garage' cho mặt trước tầng trệt.
  function smallFloors(g, {x, w, d, y, floors, fh, cols, stripe, entry}) {
    const zf = d / 2 + 0.03;
    let top = y;
    for (let f = 0; f < floors; f++) {
      box(g, w, fh, d, x, top, 0, M.cream);
      const by = top + 0.5, bh = fh - 0.9;
      if (f === 0 && entry === 'garage') {
        const gw = w / 2 - 1.2, gh = fh - 0.8;
        for (const gx of [-w / 4 - 0.2, w / 4 + 0.2]) {
          // Cửa cuốn kho Drive màu thép xám sáng + nan ngang nổi (không còn đen thùi lùi do M.metal)
          box(g, gw, gh, 0.1, x + gx, top, zf, M.hvacMetal);
          for (let r = 1; r < 6; r++) box(g, gw, 0.035, 0.13, x + gx, top + r * gh / 6, zf, M.solarFrame);
          box(g, gw + 0.08, 0.06, 0.14, x + gx, top + gh, zf, M.dark);
        }
      } else if (f === 0 && entry === 'door') {
        // Chừa biên >= 0.45m ở 2 góc mặt tiền để cửa sổ nằm trọn trên tường phẳng, không thò qua góc bo chunkyBox!
        const sw = Math.max(0.42, (w - 2.6) / 2 - 0.50);
        for (const sgn of [-1, 1]) windows(g, sw, bh, 0.1, x + sgn * (1.3 + sw / 2 + 0.05), by, zf, 1, Math.max(1, Math.round(sw / 0.9)));
      } else windows(g, w - 0.9, bh, 0.1, x, by, zf, 1, cols);
      if (f === 0 && entry) windows(g, 1.3, 1.6, 0.12, x, top + 0.02, zf + 0.01, 1, 2); // cửa chính
      windows(g, w - 0.9, bh, 0.1, x, by, -zf, 1, cols);
      for (const sgn of [-1, 1]) { // băng kính trên mặt bên (pháp tuyến ±x)
        const sx = x + sgn * (w / 2 + 0.03), len = d - 1.0;
        box(g, 0.1, bh, len, sx, by, 0, M.glass);
        for (let i = 0; i <= 3; i++) box(g, 0.14, bh + 0.1, 0.07, sx, by - 0.04, -len / 2 + i * len / 3, M.cream);
      }
      box(g, w + 0.12, 0.07, d + 0.12, x, by - 0.1, 0, M.cream); // bệ cửa sổ chạy quanh
      top += fh;
      if (stripe && f < floors - 1) box(g, w + 0.14, 0.12, d + 0.14, x, top - 0.06, 0, M.orange);
    }
    return top;
  }

  // Thiết bị / cây trên một ô mái chữ nhật (tâm x, rộng w, sâu d, cao độ mặt mái ry)
  function smallRoofProps(g, kind, x, w, d, ry, projectTerrace = false) {
    const acUnit = (ax, az) => {
      // Dàn nóng máy lạnh vỏ xám sáng + nắp trên + lồng quạt + khe gió mặt trước
      box(g, 1.05, 0.56, 0.72, ax, ry + 0.08, az, M.hvacMetal);
      box(g, 1.09, 0.05, 0.76, ax, ry + 0.64, az, M.solarFrame);
      box(g, 0.76, 0.34, 0.04, ax, ry + 0.18, az + 0.36, M.dark);
      cylinder(g, 0.24, 0.06, ax, ry + 0.68, az, M.dark, 12);
      cylinder(g, 0.18, 0.03, ax, ry + 0.73, az, M.solarFrame, 10);
    };
    if (kind === 'units' || kind === 'ac') {
      acUnit(x - w / 4, -d / 4);
      acUnit(x - w / 4, d / 5);
      if (kind === 'units') { // buồng thang ra mái
        box(g, 1.3, 1.0, 1.3, x + w / 4, ry + 0.08, -d / 4, M.cream);
        box(g, 1.5, 0.12, 1.5, x + w / 4, ry + 1.08, -d / 4, M.orange);
      }
    } else if (kind === 'solar') {
      const n = w > 6 ? 3 : 2, pw = (w - 1.6) / n, pd = Math.min(1.25, (d - 1.9) / 2 - 0.15);
      const z1 = -d / 2 + 0.45 + pd / 2, z2 = z1 + pd + 0.2;
      const zRows = projectTerrace === 'partialTile' ? [z1] : [z1, z2];
      for (let i = 0; i < n; i++) for (const z of zRows) {
        const px = x - w / 2 + 0.8 + pw * (i + 0.5);
        // 2 chân đế thấp chạm mái + 1 tấm pin texture duy nhất (0% z-fighting, nhẹ GPU)
        box(g, 0.06, 0.16, pd * 0.72, px - (pw - 0.5) * 0.35, ry + 0.04, z, M.dark);
        box(g, 0.06, 0.16, pd * 0.72, px + (pw - 0.5) * 0.35, ry + 0.04, z, M.dark);
        const panel = new T.Mesh(new T.BoxGeometry(pw - 0.22, 0.06, pd), M.solarCell);
        panel.position.set(px, ry + 0.23, z);
        panel.castShadow = panel.receiveShadow = true;
        g.add(panel);
      }
      if (projectTerrace !== 'partialTile' && d / 2 - 1.2 > z2 + pd / 2 + 0.1) acUnit(x + w / 2 - 0.9, d / 2 - 0.8);
    } else if (kind === 'garden') {
      box(g, w - 1.6, 0.3, 0.6, x, ry + 0.08, -d / 2 + 0.65, M.stone);
      box(g, w - 1.8, 0.28, 0.42, x, ry + 0.38, -d / 2 + 0.65, M.moss);
      box(g, 1.5, 0.22, 1.0, x - w / 5, ry + 0.08, d / 6, M.glass);
      box(g, 1.62, 0.1, 1.12, x - w / 5, ry + 0.06, d / 6, M.cream);
      cylinder(g, 0.42, 0.75, x + w / 2 - 0.85, ry + 0.08, d / 4, M.white, 12);
    } else if (kind === 'lounge') { // sân thượng: bồn cây dài và dù che
      const z = -d / 2 + 0.65, width = w - 0.7;
      if (projectTerrace) {
        const rim = 0.09, recess = 0.04;
        box(g, width, 0.34 - recess, 0.7, x, ry + 0.08, z, M.stone);
        for (const side of [-1, 1]) {
          box(g, width, recess, rim, x, ry + 0.42 - recess, z + side * (0.7 - rim) / 2, M.stone);
          box(g, rim, recess, 0.7 - 2 * rim, x + side * (width - rim) / 2, ry + 0.42 - recess, z, M.stone);
        }
        box(g, width - 0.2, 0.3 + recess / 2, 0.5, x, ry + 0.42 - recess / 2, z, M.moss);
      } else {
        box(g, width, 0.34, 0.7, x, ry + 0.08, z, M.stone);
        box(g, width - 0.2, 0.3, 0.5, x, ry + 0.42, z, M.moss);
      }
      box(g, 0.9, 0.06, 0.9, x, ry + 0.75, d / 2 - 1.0, M.orange);
      cylinder(g, 0.04, 0.67, x, ry + 0.08, d / 2 - 1.0, M.metal, 8);
    } else if (kind === 'crown') { // tum mái lùi vào, mũ cam và cột ăng-ten
      const cw = w * 0.56, cd = d * 0.56;
      box(g, cw, 0.9, cd, x, ry, 0, M.cream);
      box(g, cw - 0.5, 0.42, 0.08, x, ry + 0.26, cd / 2 + 0.02, M.glass);
      box(g, cw + 0.3, 0.12, cd + 0.3, x, ry + 0.9, 0, M.orange);
      cylinder(g, 0.05, 0.7, x + cw / 4, ry + 1.02, -cd / 4, M.metal, 8);
      acUnit(x - w / 2 + 0.75, d / 2 - 0.7);
    }
  }

  const terraceMaterial = source => cloneArch(source, {cutawayReceiveShadow: false});
  const projectTerracePaving = terraceMaterial(M.walk), projectTerraceParapet = terraceMaterial(M.cream);

  // Gờ mái + lan can + mặt mái (khi deck: sàn đá Travertine sạch + mái ngói dốc lợp 1 phần phía trước, 0% chớp z-fighting!)
  function smallRoof(g, x, w, d, top, {deck = false, surface = M.travertine, projectTerrace = false} = {}) {
    if (deck) {
      // Sàn mái Travertine phẳng sạch + chỉ viền cam bo mép dưới (tách hẳn mặt trên -> 0% giật/chớp)
      box(g, w + 0.64, 0.10, d + 0.64, x, top, 0, M.orange);
      box(g, w + 0.46, 0.20, d + 0.46, x, top + 0.10, 0, M.travertine);
      const ry = top + 0.30;
      // Mái ngói đất nung PBR lợp 1 phần (~44% nửa trước mái, dốc nhẹ về mặt tiền), chừa nửa sau làm sân đặt pin mặt trời
      const tileZ0 = 0.15;
      const tileZ1 = d / 2 + 0.38;
      const tileD = tileZ1 - tileZ0;
      const tileW = w + 0.54;
      const ridgeH = 0.72;
      // Khối hồi tường đá Travertine đỡ mái ngói một phần
      const gableShape = new T.Shape();
      gableShape.moveTo(0, 0);
      gableShape.lineTo(tileD - 0.22, 0);
      gableShape.lineTo(0, ridgeH - 0.06);
      gableShape.closePath();
      const gableGeo = new T.ExtrudeGeometry(gableShape, { depth: w + 0.06, bevelEnabled: false });
      gableGeo.rotateY(-Math.PI / 2);
      const gableMesh = new T.Mesh(gableGeo, M.travertine);
      gableMesh.position.set(x + (w + 0.06) / 2, ry, tileZ0);
      gableMesh.castShadow = gableMesh.receiveShadow = true;
      g.add(gableMesh);
      // Tấm mái ngói đất nung PBR dốc đơn nghiêng mượt về phía trước
      const slopeLen = Math.hypot(tileD, ridgeH);
      const slopeAngle = Math.atan2(ridgeH, tileD);
      const tileSlab = new T.Mesh(new T.BoxGeometry(tileW, 0.10, slopeLen), M.terracotta);
      tileSlab.position.set(x, ry + ridgeH * 0.5 + 0.03, (tileZ0 + tileZ1) * 0.5);
      tileSlab.rotation.x = slopeAngle;
      tileSlab.castShadow = tileSlab.receiveShadow = true;
      g.add(tileSlab);
      return ry;
    }
    box(g, w + 0.5, 0.32, d + 0.5, x, top, 0, M.cream);
    const ry = top + 0.32;
    const parapet = projectTerrace ? projectTerraceParapet : M.cream;
    for (const sgn of [-1, 1]) {
      box(g, w + 0.36, 0.46, 0.22, x, ry, sgn * (d / 2 + 0.07), parapet);
      box(g, 0.22, 0.46, d + 0.36, x + sgn * (w / 2 + 0.07), ry, 0, parapet);
    }
    const inset = projectTerrace ? 0.01 : 0;
    box(g, w - 0.1, 0.08 + inset, d - 0.1, x, ry - inset, 0, projectTerrace ? projectTerracePaving : surface);
    return ry;
  }

  function smallCampusBuilding(kind) {
    const K = smallBuildingSpec(kind);
    const {w, d, cols, tower} = K, fh = K.fh || 1.9, base = 0.3;
    const g = new T.Group();
    g.name = `small-building-${kind}`;
    box(g, w + 0.7, base, d + 0.7, 0, 0, 0, M.stone);
    const top = smallFloors(g, {x: 0, w, d, y: base, floors: K.podium, fh, cols, stripe: K.stripe, entry: K.garage ? 'garage' : 'door'});
    if (!tower) {
      const ry = smallRoof(g, 0, w, d, top, {deck: K.deck, surface: K.roof === 'garden' ? M.moss : M.travertine});
      smallRoofProps(g, K.roof, 0, w, d, ry, K.deck ? 'partialTile' : false);
    } else {
      // Mái đế là sân thượng; tháp đứng trên gờ mái của đế
      const projectTerrace = kind.startsWith('proj_');
      const ry = smallRoof(g, 0, w, d, top, {surface: M.walk, projectTerrace});
      const tw = w * tower.span, td = d * (tower.depth || 1), tx = tower.side * (w - tw) / 2;
      if (tower.side) smallRoofProps(g, K.terrace || 'lounge', -tower.side * tw / 2, w - tw, d, ry, projectTerrace);
      const ttop = smallFloors(g, {x: tx, w: tw, d: td, y: ry, floors: tower.floors, fh: tower.fh || fh, cols: Math.max(2, Math.round(cols * tower.span))});
      const try_ = smallRoof(g, tx, tw, td, ttop, {deck: tower.deck, surface: tower.roof === 'garden' ? M.moss : M.travertine});
      smallRoofProps(g, tower.roof, tx, tw, td, try_, tower.deck ? 'partialTile' : false);
    }
    if (K.wing) {
      // Cánh nhà dựng quanh gốc riêng rồi dời vào vị trí; lấn 0.3 vào khối đế để không hở mạch nối (giật cấp 1.2-1.5cm chống Z-fighting đồng phẳng!)
      const W = K.wing, part = new T.Group(), ww = W.len + 0.3;
      const wingFh = W.fh || fh;
      box(part, ww + 0.7, base - 0.012, W.d + 0.7, 0, 0, 0, M.stone);
      const wtop = smallFloors(part, {x: 0, w: ww, d: W.d, y: base, floors: W.floors, fh: wingFh, cols: W.cols || 2});
      const sameRoofLevel = Math.abs(wtop - top) < 0.02 && !W.deck;
      const roofTop = sameRoofLevel ? wtop - 0.016 : wtop;
      const wry = smallRoof(part, 0, ww, W.d, roofTop, {deck: W.deck, surface: W.roof === 'garden' ? M.moss : M.walk});
      smallRoofProps(part, W.roof, 0, ww, W.d, wry);
      const px = W.side * (w / 2 - 0.3 + ww / 2);
      const zEps = sameRoofLevel ? (W.at === 'front' ? -0.016 : 0.016) : 0;
      const pz = (W.at === 'front' ? 1 : -1) * (d - W.d) / 2 + zEps;
      for (const o of [...part.children]) {
        o.position.x += px; o.position.z += pz;
        g.add(o);
      }
    }
    // Lối vào: bậc thềm, mái hiên cam trên hai cột cắm thẳng xuống đất (y = 0), hai bồn cây đá + bụi cây xanh chạm đất 100%
    box(g, 2.6, 0.16, 0.72, 0, 0, d / 2 + 0.56, M.travertine);
    if (K.garage) box(g, w - 0.5, 0.14, 0.75, 0, base + fh - 0.62, d / 2 + 0.37, M.orange);
    else {
      box(g, 2.6, 0.16, 0.9, 0, base + 1.72, d / 2 + 0.45, M.orange);
      for (const x of [-1.15, 1.15]) cylinder(g, 0.06, base + 1.72, x, 0, d / 2 + 0.8, M.dark, 8);
      const px = Math.min(1.9, w / 2 + 0.075); // bồn cây không vượt mép bệ ở tòa hẹp
      const leafMat = getGhibliCanopyMaterial();
      const bGeo = getArchBushGeo();
      for (const [x, rot] of [[-px, 0.5], [px, 2.3]]) {
        // Bồn cây cắm thẳng từ y = 0 (không còn bay lơ lửng ngoài mép nền)
        box(g, 0.62, base + 0.42, 0.62, x, 0, d / 2 + 0.52, M.travertine);
        box(g, 0.46, 0.05, 0.46, x, base + 0.40, d / 2 + 0.52, M.walk);
        const bush = new T.Mesh(bGeo, leafMat);
        bush.position.set(x, base + 0.46, d / 2 + 0.52);
        bush.rotation.y = rot;
        bush.scale.setScalar(0.46);
        bush.castShadow = bush.receiveShadow = true;
        g.add(bush);
      }
    }
    if (K.sign) sign(g, K.sign, 2.4, 0.4, 0, base + 1.94, d / 2 + 0.1);
    const socket = new T.Object3D();
    socket.name = 'entry-socket';
    socket.position.set(0, 0, d / 2 + 1.0);
    g.add(socket);
    return g;
  }

  return {
    HQ,
    department,
    smallCampusBuilding,
    smallBuildingPlot,
    bankBuilding,
    telegramTower,
    hermesLab,
    vaultBuilding,
    officeBuilding,
    scheduleKiosk,
    oracleCloudBuilding,
    databaseBuilding,
    googleCloudBuilding,
    fit,
    M,
    box,
    sign,
    cylinder,
    beam,
    windows,
    apronPad,
    stylizedShell,
    recessedWindows,
    roofKitbash
  };
}
