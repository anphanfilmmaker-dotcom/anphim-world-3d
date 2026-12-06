import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const SRC = 'D:\\Download\\3D model\\isometric_office.glb';
const OUT_DIR = path.join(process.cwd(), 'models', 'kit');
const OUT_GLB = path.join(OUT_DIR, 'hq-reception.glb');
const TMP_DIR = path.join(process.cwd(), '.tmp_hq_rec');

fs.mkdirSync(OUT_DIR, { recursive: true });
fs.mkdirSync(TMP_DIR, { recursive: true });

const KEEP_NAMES = new Set([
  // Cụm 1: Quầy tiếp tân nguyên bộ (quầy cong + màn hình + cuốn sổ mở + 1 ghế xoay đúng tỷ lệ 1:1)
  'Reception_4',
  'Monitor_01.003_330',
  'Textured.002_185',
  'OfficeChair_Modern.012_331',
  // Cụm 2: Tủ đựng đồ bên cạnh (tủ 2 ngăn + 2 hộp hồ sơ phía trên + 2 tủ 3 ngăn + máy in phía trên)
  'Cabinet1.007_59',
  'u_a_low.001_163',
  'u_a_low.006_206',
  'Cabinet1.005_68',
  'Cabinet1.003_52',
  'printer.001_14',
]);

const COMP_BYTES = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
const TYPE_COMPS = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };

const buf = fs.readFileSync(SRC);
const jLen = buf.readUInt32LE(12);
const gltf = JSON.parse(buf.slice(20, 20 + jLen).toString('utf8'));
const binStart = 20 + jLen + 8;
const binLen = buf.readUInt32LE(20 + jLen);
const origBin = buf.slice(binStart, binStart + binLen);

const rootNode = gltf.nodes.find(n => n.name === 'GLTF_SceneRootNode');
if (rootNode && Array.isArray(rootNode.children)) {
  rootNode.children = rootNode.children.filter(idx => KEEP_NAMES.has(gltf.nodes[idx]?.name));
}

const usedAccessors = new Set();
const usedMats = new Set();
const usedImgs = new Set();

function markNode(idx) {
  const n = gltf.nodes[idx];
  if (!n) return;
  if (n.mesh != null) {
    const m = gltf.meshes[n.mesh];
    for (const p of (m?.primitives || [])) {
      if (p.indices != null) usedAccessors.add(p.indices);
      for (const aIdx of Object.values(p.attributes || {})) usedAccessors.add(aIdx);
      if (p.material != null) usedMats.add(p.material);
    }
  }
  (n.children || []).forEach(markNode);
}
(gltf.scenes[gltf.scene || 0].nodes || []).forEach(markNode);

for (const mIdx of usedMats) {
  const mat = gltf.materials?.[mIdx];
  if (!mat) continue;
  const walkObj = (obj) => {
    if (!obj || typeof obj !== 'object') return;
    if (typeof obj.index === 'number' && gltf.textures?.[obj.index]) {
      const srcImg = gltf.textures[obj.index].source;
      if (srcImg != null) usedImgs.add(srcImg);
    }
    Object.values(obj).forEach(walkObj);
  };
  walkObj(mat);
}

// Resize any used image >= 48KB to max 512px JPEG
const toResize = [];
for (const imgIdx of usedImgs) {
  const img = gltf.images[imgIdx];
  if (!img || img.bufferView == null) continue;
  const bv = gltf.bufferViews[img.bufferView];
  if (bv && bv.byteLength >= 49152) {
    const ext = img.mimeType === 'image/png' ? 'png' : 'jpg';
    const inFile = path.join(TMP_DIR, `img_${imgIdx}.${ext}`);
    const outFile = path.join(TMP_DIR, `img_${imgIdx}_opt.jpg`);
    fs.writeFileSync(inFile, origBin.slice(bv.byteOffset || 0, (bv.byteOffset || 0) + bv.byteLength));
    toResize.push({ i: imgIdx, inFile, outFile });
  }
}

if (toResize.length > 0) {
  const psScript = `
Add-Type -AssemblyName System.Drawing
$jpegCodec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' }
$ep = New-Object System.Drawing.Imaging.EncoderParameters(1)
$ep.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality, [long]82)
$pairs = @(
${toResize.map(r => `  @("${r.inFile.replace(/\\/g, '\\\\')}", "${r.outFile.replace(/\\/g, '\\\\')}")`).join(',\n')}
)
foreach ($p in $pairs) {
  $src = [System.Drawing.Image]::FromFile($p[0])
  $maxDim = 512
  $w = $src.Width; $h = $src.Height
  if ($w -gt $maxDim -or $h -gt $maxDim) {
    if ($w -ge $h) { $nw = $maxDim; $nh = [int][math]::Max(1, [math]::Round($h * $maxDim / $w)) }
    else { $nh = $maxDim; $nw = [int][math]::Max(1, [math]::Round($w * $maxDim / $h)) }
  } else { $nw = $w; $nh = $h }
  $bmp = New-Object System.Drawing.Bitmap($nw, $nh)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.DrawImage($src, 0, 0, $nw, $nh)
  $bmp.Save($p[1], $jpegCodec, $ep)
  $g.Dispose(); $bmp.Dispose(); $src.Dispose()
}
`;
  const psPath = path.join(TMP_DIR, 'resize.ps1');
  fs.writeFileSync(psPath, psScript, 'utf8');
  execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', psPath], { stdio: 'inherit' });
}

const resizedMap = new Map(toResize.map(r => [r.i, r.outFile]));

// Pack ONLY the exact byte slices for used accessors + used images into fresh tight bufferViews
const chunks = [];
const newBufferViews = [];
let offset = 0;

function pushSlice(slice, target) {
  const pad = (4 - (offset % 4)) % 4;
  if (pad) { chunks.push(Buffer.alloc(pad)); offset += pad; }
  const bvIdx = newBufferViews.length;
  const bv = { buffer: 0, byteOffset: offset, byteLength: slice.length };
  if (target) bv.target = target;
  newBufferViews.push(bv);
  chunks.push(slice);
  offset += slice.length;
  return bvIdx;
}

for (const accIdx of usedAccessors) {
  const acc = gltf.accessors[accIdx];
  const oldBv = gltf.bufferViews[acc.bufferView];
  const elemSize = (COMP_BYTES[acc.componentType] || 4) * (TYPE_COMPS[acc.type] || 1);
  const stride = oldBv.byteStride || elemSize;
  const base = (oldBv.byteOffset || 0) + (acc.byteOffset || 0);
  let slice;
  if (stride === elemSize) {
    slice = origBin.slice(base, base + acc.count * elemSize);
  } else {
    slice = Buffer.alloc(acc.count * elemSize);
    for (let i = 0; i < acc.count; i++) {
      origBin.copy(slice, i * elemSize, base + i * stride, base + i * stride + elemSize);
    }
  }
  acc.bufferView = pushSlice(slice, oldBv.target);
  acc.byteOffset = 0;
}

// Clean unused images so no dangling bufferView indices remain
for (let i = 0; i < (gltf.images || []).length; i++) {
  if (!usedImgs.has(i)) {
    delete gltf.images[i].bufferView;
    gltf.images[i].uri = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
  }
}

for (const imgIdx of usedImgs) {
  const img = gltf.images[imgIdx];
  if (!img || img.bufferView == null) continue;
  const oldBv = gltf.bufferViews[img.bufferView];
  const optFile = resizedMap.get(imgIdx);
  let slice;
  if (optFile && fs.existsSync(optFile)) {
    slice = fs.readFileSync(optFile);
    img.mimeType = 'image/jpeg';
  } else {
    slice = origBin.slice(oldBv.byteOffset || 0, (oldBv.byteOffset || 0) + oldBv.byteLength);
  }
  img.bufferView = pushSlice(slice);
}

// Clean unused accessors so no dangling bufferView indices remain
for (let i = 0; i < (gltf.accessors || []).length; i++) {
  if (!usedAccessors.has(i)) {
    gltf.accessors[i] = { componentType: 5126, count: 0, type: 'SCALAR' };
  }
}

const endPad = (4 - (offset % 4)) % 4;
if (endPad) { chunks.push(Buffer.alloc(endPad)); offset += endPad; }

gltf.bufferViews = newBufferViews;
gltf.buffers = [{ byteLength: offset }];

let jsonBuf = Buffer.from(JSON.stringify(gltf), 'utf8');
const jPad = (4 - (jsonBuf.length % 4)) % 4;
if (jPad) jsonBuf = Buffer.concat([jsonBuf, Buffer.from(' '.repeat(jPad), 'utf8')]);

const binBuf = Buffer.concat(chunks);
const totalLen = 12 + 8 + jsonBuf.length + 8 + binBuf.length;

const header = Buffer.alloc(12);
header.write('glTF', 0);
header.writeUInt32LE(2, 4);
header.writeUInt32LE(totalLen, 8);
const jHdr = Buffer.alloc(8);
jHdr.writeUInt32LE(jsonBuf.length, 0);
jHdr.writeUInt32LE(0x4E4F534A, 4);
const bHdr = Buffer.alloc(8);
bHdr.writeUInt32LE(binBuf.length, 0);
bHdr.writeUInt32LE(0x004E4942, 4);

fs.writeFileSync(OUT_GLB, Buffer.concat([header, jHdr, jsonBuf, bHdr, binBuf]));
fs.rmSync(TMP_DIR, { recursive: true, force: true });
console.log('Wrote ultra-lightweight', OUT_GLB, ':', (fs.statSync(OUT_GLB).size / 1024).toFixed(1), 'KB!!');

// Also extract Cube.004 (brown armless swivel chair) from 60s_office_props.glb -> hq-meeting-chair.glb
function extractSingleGlb(srcPath, keepNames, outPath) {
  const b = fs.readFileSync(srcPath);
  const jl = b.readUInt32LE(12);
  const g = JSON.parse(b.slice(20, 20 + jl).toString('utf8'));
  const bs = 20 + jl + 8;
  const bl = b.readUInt32LE(20 + jl);
  const ob = b.slice(bs, bs + bl);

  const rNode = g.nodes.find(n => n.name === 'Root') || g.nodes[g.scenes[0].nodes[0]];
  if (rNode && Array.isArray(rNode.children)) {
    rNode.children = rNode.children.filter(idx => keepNames.has(g.nodes[idx]?.name));
  }

  const uAcc = new Set(), uMat = new Set(), uImg = new Set();
  const mark = (idx) => {
    const n = g.nodes[idx]; if (!n) return;
    if (n.mesh != null) for (const p of (g.meshes[n.mesh]?.primitives || [])) {
      if (p.indices != null) uAcc.add(p.indices);
      for (const a of Object.values(p.attributes || {})) uAcc.add(a);
      if (p.material != null) uMat.add(p.material);
    }
    (n.children || []).forEach(mark);
  };
  (g.scenes[g.scene || 0].nodes || []).forEach(mark);

  for (const mIdx of uMat) {
    const walk = (o) => {
      if (!o || typeof o !== 'object') return;
      if (typeof o.index === 'number' && g.textures?.[o.index]?.source != null) uImg.add(g.textures[o.index].source);
      Object.values(o).forEach(walk);
    };
    walk(g.materials?.[mIdx]);
  }

  const chks = [], nbvs = [];
  let off = 0;
  const push = (sl, tgt) => {
    const pd = (4 - (off % 4)) % 4;
    if (pd) { chks.push(Buffer.alloc(pd)); off += pd; }
    const idx = nbvs.length;
    const bv = { buffer: 0, byteOffset: off, byteLength: sl.length };
    if (tgt) bv.target = tgt;
    nbvs.push(bv); chks.push(sl); off += sl.length;
    return idx;
  };

  for (const aIdx of uAcc) {
    const acc = g.accessors[aIdx];
    const obv = g.bufferViews[acc.bufferView];
    const es = (COMP_BYTES[acc.componentType] || 4) * (TYPE_COMPS[acc.type] || 1);
    const st = obv.byteStride || es;
    const ba = (obv.byteOffset || 0) + (acc.byteOffset || 0);
    let sl;
    if (st === es) sl = ob.slice(ba, ba + acc.count * es);
    else { sl = Buffer.alloc(acc.count * es); for (let i = 0; i < acc.count; i++) ob.copy(sl, i * es, ba + i * st, ba + i * st + es); }
    acc.bufferView = push(sl, obv.target);
    acc.byteOffset = 0;
  }
  for (let i = 0; i < (g.accessors || []).length; i++) {
    if (!uAcc.has(i)) g.accessors[i] = { componentType: 5126, count: 0, type: 'SCALAR' };
  }
  for (let i = 0; i < (g.images || []).length; i++) {
    const im = g.images[i];
    if (!uImg.has(i)) {
      delete im.bufferView;
      im.uri = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
    } else if (im.bufferView != null) {
      const obv = g.bufferViews[im.bufferView];
      im.bufferView = push(ob.slice(obv.byteOffset || 0, (obv.byteOffset || 0) + obv.byteLength));
    }
  }
  const ep = (4 - (off % 4)) % 4;
  if (ep) { chks.push(Buffer.alloc(ep)); off += ep; }
  g.bufferViews = nbvs;
  g.buffers = [{ byteLength: off }];

  let jb = Buffer.from(JSON.stringify(g), 'utf8');
  const jp = (4 - (jb.length % 4)) % 4;
  if (jp) jb = Buffer.concat([jb, Buffer.from(' '.repeat(jp), 'utf8')]);
  const bb = Buffer.concat(chks);
  const tl = 12 + 8 + jb.length + 8 + bb.length;
  const h = Buffer.alloc(12); h.write('glTF', 0); h.writeUInt32LE(2, 4); h.writeUInt32LE(tl, 8);
  const jh = Buffer.alloc(8); jh.writeUInt32LE(jb.length, 0); jh.writeUInt32LE(0x4E4F534A, 4);
  const bh = Buffer.alloc(8); bh.writeUInt32LE(bb.length, 0); bh.writeUInt32LE(0x004E4942, 4);
  fs.writeFileSync(outPath, Buffer.concat([h, jh, jb, bh, bb]));
  console.log('Wrote ultra-lightweight', outPath, ':', (fs.statSync(outPath).size / 1024).toFixed(1), 'KB!!');
}

extractSingleGlb('D:\\Download\\3D model\\60s_office_props.glb', new Set(['Cube.004']), path.join(OUT_DIR, 'hq-meeting-chair.glb'));
