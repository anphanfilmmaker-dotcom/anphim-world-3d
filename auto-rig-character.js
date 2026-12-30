/**
 * auto-rig-character.js
 * Runtime procedural skeletal auto-rigger + smooth Idle / Walk / Run / Bike animator
 * for unrigged static humanoid GLB characters (e.g. Hunyuan3D / Tripo / Meshy meshes).
 *
 * Converts a static standing humanoid Mesh into a real THREE.SkinnedMesh with a 13-bone
 * anatomical hierarchy (Hips -> Spine -> Chest -> Neck -> Head, Left/Right Arms & Legs)
 * and smooth distance-blended skin weights so joints bend cleanly without tearing.
 */
import * as T from 'three';

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / ((edge1 - edge0) || 1e-6)));
  return t * t * (3 - 2 * t);
}

/**
 * Inspects a loaded GLTF scene. If it already contains a SkinnedMesh, returns null.
 * Otherwise converts its static Mesh(es) into real THREE.SkinnedMesh instances bound
 * to a 13-bone anatomical skeleton and returns `{ bones, restQuats, baseHipsY }`.
 */
export function autoRigStaticCharacter(root) {
  if (!root) return null;
  let hasSkinned = false;
  const staticMeshes = [];
  root.traverse(o => {
    if (o.isSkinnedMesh) hasSkinned = true;
    else if (o.isMesh && o.geometry?.attributes?.position) staticMeshes.push(o);
  });
  if (hasSkinned || !staticMeshes.length) return null;

  root.updateMatrixWorld(true);
  const rootInv = root.matrixWorld.clone().invert();
  const box = new T.Box3();
  const tmpV = new T.Vector3();

  // Compute exact character bounding box in root's local space
  for (const m of staticMeshes) {
    const pos = m.geometry.attributes.position;
    const toRoot = m.matrixWorld.clone().premultiply(rootInv);
    for (let i = 0; i < pos.count; i++) {
      tmpV.fromBufferAttribute(pos, i).applyMatrix4(toRoot);
      box.expandByPoint(tmpV);
    }
  }
  const size = box.getSize(new T.Vector3());
  const H = size.y || 1.8;
  const W = size.x || 0.7;
  const D = size.z || 0.4;
  const minY = box.min.y;
  const cx = (box.min.x + box.max.x) * 0.5;
  const cz = (box.min.z + box.max.z) * 0.5;

  // Classify non-humanoid stylized proportions automatically:
  // - 'chibi-robot' (Quốc Bảo): W/H > 0.50 AND chunky wide boots at shin height ny=0.12..0.19 (widthAtShin >= 0.36*H)
  // Auto-detect character archetype:
  // - 'humanoid' (An Phan, Trâm Anh, staff): slender upright proportions (W/H <= 0.50, D/H <= 0.56)
  // - 'mascot' (Chí Hải Sonic): wide/deep cartoon silhouette (W/H > 0.50 or D/H > 0.56) AND slender separated legs (widthAtShin < 0.34*H)
  // - 'chibi' (Quốc Bảo robot): stocky wide boots & torso (W/H > 0.50 AND widthAtShin >= 0.34*H)
  let widthAtShin = W;
  if ((W / H) > 0.42 || (D / H) > 0.52) {
    let minX15 = Infinity, maxX15 = -Infinity;
    for (const m of staticMeshes) {
      const pos = m.geometry.attributes.position;
      const toRoot = m.matrixWorld.clone().premultiply(rootInv);
      for (let i = 0; i < pos.count; i++) {
        tmpV.fromBufferAttribute(pos, i).applyMatrix4(toRoot);
        const ny = (tmpV.y - minY) / H;
        if (ny >= 0.12 && ny <= 0.19) {
          if (tmpV.x < minX15) minX15 = tmpV.x;
          if (tmpV.x > maxX15) maxX15 = tmpV.x;
        }
      }
    }
    if (maxX15 > minX15) widthAtShin = maxX15 - minX15;
  }
  const isMascot = ((W / H) > 0.50 || (D / H) > 0.56) && (widthAtShin / H) < 0.34;
  const isChibi = (W / H) > 0.50 && !isMascot;

  // For chibi meshes, find the exact X-valley midline between left & right boots below ny < 0.22
  // so left & right boot weights split with 0mm error even if headphones/props shift overall bbox cx!
  let bootSplitX = cx;
  if (isChibi) {
    const bins = new Int32Array(24);
    const xLo = cx - W * 0.12;
    const xSpan = W * 0.24;
    for (const m of staticMeshes) {
      const pos = m.geometry.attributes.position;
      const toRoot = m.matrixWorld.clone().premultiply(rootInv);
      for (let i = 0; i < pos.count; i++) {
        tmpV.fromBufferAttribute(pos, i).applyMatrix4(toRoot);
        if ((tmpV.y - minY) / H < 0.22) {
          const bi = Math.floor(((tmpV.x - xLo) / (xSpan || 1)) * 24);
          if (bi >= 0 && bi < 24) bins[bi]++;
        }
      }
    }
    let bestB = 12, bestCnt = Infinity;
    for (let b = 4; b < 20; b++) {
      if (bins[b] < bestCnt) { bestCnt = bins[b]; bestB = b; }
    }
    bootSplitX = xLo + ((bestB + 0.5) / 24) * xSpan;
  }

  // Anatomical joint positions in root-local coordinates
  const yHips = minY + H * (isChibi ? 0.245 : (isMascot ? 0.38 : 0.45));
  const ySpine = minY + H * (isChibi ? 0.36 : (isMascot ? 0.46 : 0.56));
  const yChest = minY + H * (isChibi ? 0.48 : (isMascot ? 0.54 : 0.69));
  const yNeck = minY + H * (isChibi ? 0.60 : (isMascot ? 0.58 : 0.79));
  const yHead = minY + H * (isChibi ? 0.65 : (isMascot ? 0.63 : 0.85));
  const yShoulder = minY + H * (isChibi ? 0.52 : (isMascot ? 0.54 : 0.74));
  const yElbow = minY + H * (isChibi ? 0.42 : (isMascot ? 0.42 : 0.56));
  const yKnee = minY + H * (isChibi ? 0.12 : (isMascot ? 0.21 : 0.24));

  const hipOffX = isMascot ? H * 0.068 : W * (isChibi ? 0.175 : 0.145);
  const shOffX = isMascot ? H * 0.095 : W * 0.27;
  const elOffX = isMascot ? H * 0.142 : W * 0.31;

  // Build 13-bone anatomical hierarchy
  const makeBone = (name, x, y, z, parent) => {
    const b = new T.Bone();
    b.name = name;
    b.position.set(x, y, z);
    if (parent) parent.add(b);
    return b;
  };

  // Index map:
  // 0: Hips, 1: Spine, 2: Chest, 3: Neck, 4: Head,
  // 5: UpperArmL, 6: ForearmL, 7: UpperArmR, 8: ForearmR,
  // 9: ThighL, 10: ShinL, 11: ThighR, 12: ShinR
  const Hips = makeBone('Hips', cx, yHips, cz, null);
  const Spine = makeBone('Spine', 0, ySpine - yHips, 0, Hips);
  const Chest = makeBone('Chest', 0, yChest - ySpine, 0, Spine);
  const Neck = makeBone('Neck', 0, yNeck - yChest, 0, Chest);
  const Head = makeBone('Head', 0, yHead - yNeck, 0, Neck);

  // Character faces +Z -> character's Left is +X, Right is -X
  const UpperArmL = makeBone('UpperArmL', shOffX, yShoulder - yChest, 0.01 * H, Chest);
  const ForearmL = makeBone('ForearmL', elOffX - shOffX, yElbow - yShoulder, 0.01 * H, UpperArmL);

  const UpperArmR = makeBone('UpperArmR', -shOffX, yShoulder - yChest, 0.01 * H, Chest);
  const ForearmR = makeBone('ForearmR', -(elOffX - shOffX), yElbow - yShoulder, 0.01 * H, UpperArmR);

  const ThighL = makeBone('ThighL', (isChibi ? bootSplitX - cx : 0) + hipOffX, isChibi ? -0.015 * H : -0.02 * H, 0, Hips);
  const ShinL = makeBone('ShinL', 0, yKnee - (yHips - 0.02 * H), 0, ThighL);

  const ThighR = makeBone('ThighR', (isChibi ? bootSplitX - cx : 0) - hipOffX, isChibi ? -0.015 * H : -0.02 * H, 0, Hips);
  const ShinR = makeBone('ShinR', 0, yKnee - (yHips - 0.02 * H), 0, ThighR);

  const boneList = [
    Hips, Spine, Chest, Neck, Head,
    UpperArmL, ForearmL, UpperArmR, ForearmR,
    ThighL, ShinL, ThighR, ShinR
  ];
  const bones = {
    Hips, Spine, Chest, Neck, Head,
    UpperArmL, ForearmL, UpperArmR, ForearmR,
    ThighL, ShinL, ThighR, ShinR
  };

  root.add(Hips);
  root.updateMatrixWorld(true);
  const skeleton = new T.Skeleton(boneList);

  const skinnedMeshes = [];

  for (const oldMesh of staticMeshes) {
    const geo = oldMesh.geometry.clone();
    const pos = geo.attributes.position;
    const vCount = pos.count;
    const skinIndices = new Uint16Array(vCount * 4);
    const skinWeights = new Float32Array(vCount * 4);

    // Transform vertices into root space to compute anatomical weights cleanly
    const toRoot = oldMesh.matrixWorld.clone().premultiply(rootInv);
    const wBuf = new Float32Array(13);

    for (let i = 0; i < vCount; i++) {
      tmpV.fromBufferAttribute(pos, i).applyMatrix4(toRoot);
      const ny = (tmpV.y - minY) / H; // 0 (sole) .. 1 (hat top)
      const dx = tmpV.x - cx;
      const ax = Math.abs(dx);
      const dz = tmpV.z - cz;
      const isLeft = dx >= 0;

      wBuf.fill(0);

      // 1. Leg region vs Upper body
      // - Chibi robot: bends strictly below jacket hem (ny < 0.24) with solid rigid boots
      // - Mascot (Sonic): slender legs below ny < 0.38 with clean separated knees & sneakers
      // - Humanoid: legs below ny < 0.45
      const legMask = isChibi
        ? (1.0 - smoothstep(0.215, 0.248, ny))
        : isMascot
          ? (1.0 - smoothstep(0.35, 0.40, ny))
          : (1.0 - smoothstep(0.41, 0.49, ny));
      const upperMask = 1.0 - legMask;

      if (legMask > 0.001) {
        if (isChibi) {
          // Razor-clean left/right boot split along the exact boot valley (ZERO cross-boot taffy stretching!)
          // Keep chunky leather boot 100% rigid under ThighL/ThighR (no mid-boot knee creasing!)
          const bootDx = tmpV.x - bootSplitX;
          const sideBlend = smoothstep(-0.003 * W, 0.003 * W, bootDx);
          const hipCap = smoothstep(0.205, 0.245, ny) * 0.35;
          const limbW = legMask * (1.0 - hipCap);
          wBuf[0] += legMask * hipCap;
          wBuf[9] += limbW * sideBlend;           // Solid Left Boot + Leg
          wBuf[11] += limbW * (1.0 - sideBlend);  // Solid Right Boot + Leg
        } else if (isMascot) {
          // Clean valley split: ankle sock cuffs (ny <= 0.21) stay 100% on shins; relaxed hanging fists (ny >= 0.235, |x| >= 0.117*H) stay 100% on forearms!
          const isLowArm = smoothstep(0.100 * H, 0.114 * H, ax) * smoothstep(0.215, 0.235, ny);
          const realLeg = legMask * (1.0 - isLowArm);
          if (isLowArm > 0.001) {
            const aw = legMask * isLowArm;
            if (isLeft) wBuf[6] += aw; else wBuf[8] += aw;
          }
          if (realLeg > 0.001) {
            const sideBlend = smoothstep(-0.012 * H, 0.012 * H, dx);
            const shinFrac = 1.0 - smoothstep(0.17, 0.24, ny);
            const thighFrac = 1.0 - shinFrac;
            const hipCap = smoothstep(0.33, 0.39, ny) * 0.40;
            const limbW = realLeg * (1.0 - hipCap);
            wBuf[0] += realLeg * hipCap;
            wBuf[9] += limbW * sideBlend * thighFrac;
            wBuf[10] += limbW * sideBlend * shinFrac;
            wBuf[11] += limbW * (1.0 - sideBlend) * thighFrac;
            wBuf[12] += limbW * (1.0 - sideBlend) * shinFrac;
          }
        } else {
          // Soft separation between left & right legs near centerline so crotch never tears
          const sideBlend = smoothstep(-0.025 * W, 0.025 * W, dx); // 0 = Right, 1 = Left
          const shinFrac = 1.0 - smoothstep(0.20, 0.29, ny);
          const thighFrac = 1.0 - shinFrac;
          const hipCap = smoothstep(0.39, 0.46, ny) * 0.45;
          const limbW = legMask * (1.0 - hipCap);
          wBuf[0] += legMask * hipCap;
          wBuf[9] += limbW * sideBlend * thighFrac;       // ThighL
          wBuf[10] += limbW * sideBlend * shinFrac;       // ShinL
          wBuf[11] += limbW * (1.0 - sideBlend) * thighFrac; // ThighR
          wBuf[12] += limbW * (1.0 - sideBlend) * shinFrac;  // ShinR
        }
      }

      if (upperMask > 0.001) {
        // Chibi prop-holding robots keep arms + held item rigidly bound to Chest so hands never split a held object!
        const torsoHalfW = isMascot ? (H * 0.090) : (W * (ny > 0.66 ? 0.255 : 0.285));
        // For Sonic mascot, center of mass cz is shifted back by his long rear quills, so allow arms down to dz > -0.02*H while excluding rear quills!
        const notBackpack = isMascot ? smoothstep(-0.06 * H, 0.02 * H, dz) : smoothstep(-0.10 * H, -0.02 * H, dz);
        const armYMask = isMascot
          ? (smoothstep(0.20, 0.25, ny) * (1.0 - smoothstep(0.54, 0.59, ny)))
          : (smoothstep(0.35, 0.42, ny) * (1.0 - smoothstep(0.75, 0.81, ny)));
        const armMask = isChibi
          ? 0.0
          : (smoothstep(torsoHalfW, torsoHalfW + (isMascot ? H * 0.026 : W * 0.075), ax) * notBackpack * armYMask);
        const coreMask = upperMask * (1.0 - armMask);
        const limbMask = upperMask * armMask;

        if (limbMask > 0.001) {
          const foreFrac = isMascot
            ? (1.0 - smoothstep(0.40, 0.48, ny))
            : (1.0 - smoothstep(0.51, 0.60, ny));
          const upFrac = 1.0 - foreFrac;
          if (isLeft) {
            wBuf[5] += limbMask * upFrac;   // UpperArmL
            wBuf[6] += limbMask * foreFrac; // ForearmL
          } else {
            wBuf[7] += limbMask * upFrac;   // UpperArmR
            wBuf[8] += limbMask * foreFrac; // ForearmR
          }
        }

        if (coreMask > 0.001) {
          let wHead, wNeck, wChest, wSpine, wHip;
          if (isChibi) {
            // Chibi spine chain: Hips (0.245) -> Spine (0.36) -> Chest+Arms (0.48) -> Neck (0.60) -> Big Head (0.65+)
            wHead = smoothstep(0.60, 0.67, ny);
            wNeck = smoothstep(0.55, 0.61, ny) * (1.0 - wHead);
            wChest = smoothstep(0.38, 0.47, ny) * (1.0 - smoothstep(0.57, 0.63, ny));
            wSpine = smoothstep(0.28, 0.36, ny) * (1.0 - smoothstep(0.45, 0.53, ny));
            wHip = Math.max(0.0, 1.0 - smoothstep(0.28, 0.37, ny));
          } else if (isMascot) {
            // Mascot (Sonic) spine chain: Hips (0.38) -> Spine (0.46) -> Chest (0.54) -> Neck (0.58) -> Big Spiky Head (0.61+)
            wHead = smoothstep(0.57, 0.63, ny);
            wNeck = smoothstep(0.54, 0.58, ny) * (1.0 - wHead);
            wChest = smoothstep(0.47, 0.53, ny) * (1.0 - smoothstep(0.56, 0.60, ny));
            wSpine = smoothstep(0.40, 0.46, ny) * (1.0 - smoothstep(0.49, 0.54, ny));
            wHip = Math.max(0.0, 1.0 - smoothstep(0.39, 0.46, ny));
          } else {
            // Humanoid spine chain: Hips (0.45) -> Spine (0.56) -> Chest (0.69) -> Neck (0.79) -> Head (0.85+)
            wHead = smoothstep(0.79, 0.85, ny);
            wNeck = smoothstep(0.74, 0.80, ny) * (1.0 - wHead);
            wChest = smoothstep(0.58, 0.68, ny) * (1.0 - smoothstep(0.75, 0.81, ny));
            wSpine = smoothstep(0.47, 0.56, ny) * (1.0 - smoothstep(0.62, 0.70, ny));
            wHip = Math.max(0.0, 1.0 - smoothstep(0.46, 0.56, ny));
          }
          const sum = wHead + wNeck + wChest + wSpine + wHip || 1.0;
          wBuf[0] += coreMask * (wHip / sum);
          wBuf[1] += coreMask * (wSpine / sum);
          wBuf[2] += coreMask * (wChest / sum);
          wBuf[3] += coreMask * (wNeck / sum);
          wBuf[4] += coreMask * (wHead / sum);
        }
      }

      // Pick top-4 non-zero weights and normalize to 1.0
      let i0 = 0, i1 = 0, i2 = 0, i3 = 0;
      let v0 = 0, v1 = 0, v2 = 0, v3 = 0;
      for (let b = 0; b < 13; b++) {
        const w = wBuf[b];
        if (w <= 1e-4) continue;
        if (w > v0) { v3 = v2; i3 = i2; v2 = v1; i2 = i1; v1 = v0; i1 = i0; v0 = w; i0 = b; }
        else if (w > v1) { v3 = v2; i3 = i2; v2 = v1; i2 = i1; v1 = w; i1 = b; }
        else if (w > v2) { v3 = v2; i3 = i2; v2 = w; i2 = b; }
        else if (w > v3) { v3 = w; i3 = b; }
      }
      const tot = v0 + v1 + v2 + v3;
      const base = i * 4;
      if (tot > 1e-5) {
        skinIndices[base] = i0; skinWeights[base] = v0 / tot;
        skinIndices[base + 1] = i1; skinWeights[base + 1] = v1 / tot;
        skinIndices[base + 2] = i2; skinWeights[base + 2] = v2 / tot;
        skinIndices[base + 3] = i3; skinWeights[base + 3] = v3 / tot;
      } else {
        skinIndices[base] = 0; skinWeights[base] = 1;
      }
    }

    geo.setAttribute('skinIndex', new T.Uint16BufferAttribute(skinIndices, 4));
    geo.setAttribute('skinWeight', new T.Float32BufferAttribute(skinWeights, 4));

    const skinned = new T.SkinnedMesh(geo, oldMesh.material);
    skinned.name = oldMesh.name || 'auto-rigged-character';
    skinned.position.copy(oldMesh.position);
    skinned.rotation.copy(oldMesh.rotation);
    skinned.scale.copy(oldMesh.scale);
    skinned.castShadow = oldMesh.castShadow;
    skinned.receiveShadow = oldMesh.receiveShadow;
    skinned.frustumCulled = false;

    const parent = oldMesh.parent;
    if (parent) {
      parent.add(skinned);
      parent.remove(oldMesh);
    }
    skinned.updateMatrixWorld(true);
    skinned.bind(skeleton, skinned.matrixWorld);
    skinnedMeshes.push(skinned);
  }

  for (const b of boneList) {
    b.userData.restQuat = b.quaternion.clone();
    b.userData.restPos = b.position.clone();
  }

  return {
    bones,
    allBones: boneList,
    skeleton,
    skinnedMeshes,
    height: H,
    boxMinY: minY,
    hipsRestLocalY: yHips - minY,
    footSoleOffsetLocal: Math.max(0.03 * H, yKnee - minY - (yKnee - minY) * 0.86),
    handTipLocalL: new T.Vector3(0, -(yElbow - (minY + H * (isChibi ? 0.30 : 0.42))), 0),
    handTipLocalR: new T.Vector3(0, -(yElbow - (minY + H * (isChibi ? 0.30 : 0.42))), 0),
    footTipLocalL: new T.Vector3(0, -(yKnee - minY) * 0.86, 0),
    footTipLocalR: new T.Vector3(0, -(yKnee - minY) * 0.86, 0),
    isChibi,
    isMascot,
    animState: {
      phase: 0,
      idleTime: 0,
      walkBlend: 0,
      runBlend: 0
    }
  };
}

const _tmpEuler = new T.Euler(0, 0, 0, 'XYZ');
const _tmpQ = new T.Quaternion();
const _tmpCharQ = new T.Quaternion();

function setBoneRot(bone, rx = 0, ry = 0, rz = 0) {
  if (!bone?.userData?.restQuat) return;
  _tmpEuler.set(rx, ry, rz, 'XYZ');
  _tmpQ.setFromEuler(_tmpEuler);
  bone.quaternion.copy(bone.userData.restQuat).multiply(_tmpQ);
}

/** Applies a rotation defined in Character Space (+X left, +Y up, +Z forward) regardless of the bone's native local axes! */
function setBoneCharRot(bone, rx = 0, ry = 0, rz = 0) {
  if (!bone?.userData?.restQuat || !bone.userData.charToParentQ) return setBoneRot(bone, rx, ry, rz);
  _tmpEuler.set(rx, ry, rz, 'XYZ');
  _tmpCharQ.setFromEuler(_tmpEuler);
  // q_local = (charToParentQ * q_char * parentToCharQ) * restQuat
  _tmpQ.copy(bone.userData.charToParentQ).multiply(_tmpCharQ).multiply(bone.userData.parentToCharQ);
  bone.quaternion.copy(_tmpQ).multiply(bone.userData.restQuat);
}

/**
 * Drives smooth procedural Idle (breathing + head glance + weight shift),
 * Walk (natural opposite arm/leg swing + knee bend + hip bounce),
 * and Run (forward lean + high stride + bent elbows) on an auto-rigged character.
 */
/**
 * Maps an already-skinned humanoid GLB (Mixamo `mixamorig:*` or UE/Godot standard skeleton)
 * into our unified 13-bone animation rig so Idle / Walk / Run / Bike work seamlessly without
 * needing external animation clips (and automatically relaxes T-pose arms down to natural sides!).
 */
export function mapExistingRiggedCharacter(root) {
  if (!root) return null;
  let hasSkinned = false;
  root.traverse(o => { if (o.isSkinnedMesh) hasSkinned = true; });
  if (!hasSkinned) return null;

  const find = (...names) => {
    for (const n of names) {
      const clean = n.replace(/[:.]/g, '');
      let found = root.getObjectByName(n) || root.getObjectByName(clean);
      if (found) return found;
    }
    // Case-insensitive suffix fallback
    const lowers = names.map(n => n.replace(/[:.]/g, '').toLowerCase());
    let match = null;
    root.traverse(o => {
      if (match || !o.isBone) return;
      const bn = (o.name || '').replace(/[:.]/g, '').toLowerCase();
      if (lowers.some(l => bn === l || bn.endsWith(l))) match = o;
    });
    return match;
  };

  const bones = {
    Hips: find('mixamorigHips', 'Hips', 'pelvis'),
    Spine: find('mixamorigSpine', 'Spine', 'spine_01'),
    Chest: find('mixamorigSpine2', 'mixamorigSpine1', 'Spine1', 'Chest', 'spine_03', 'spine_02'),
    Neck: find('mixamorigNeck', 'Neck', 'neck_01'),
    Head: find('mixamorigHead', 'Head'),
    UpperArmL: find('mixamorigLeftArm', 'UpperArmL', 'UpperArm_L', 'upperarm_l'),
    ForearmL: find('mixamorigLeftForeArm', 'ForearmL', 'ForeArm_L', 'lowerarm_l'),
    HandL: find('mixamorigLeftHand', 'HandL', 'Hand_L', 'hand_l'),
    UpperArmR: find('mixamorigRightArm', 'UpperArmR', 'UpperArm_R', 'upperarm_r'),
    ForearmR: find('mixamorigRightForeArm', 'ForearmR', 'ForeArm_R', 'lowerarm_r'),
    HandR: find('mixamorigRightHand', 'HandR', 'Hand_R', 'hand_r'),
    ThighL: find('mixamorigLeftUpLeg', 'ThighL', 'Thigh_L', 'thigh_l'),
    ShinL: find('mixamorigLeftLeg', 'ShinL', 'Calf_L', 'calf_l'),
    FootL: find('mixamorigLeftFoot', 'FootL', 'Foot_L', 'foot_l'),
    ThighR: find('mixamorigRightUpLeg', 'ThighR', 'Thigh_R', 'thigh_r'),
    ShinR: find('mixamorigRightLeg', 'ShinR', 'Calf_R', 'calf_r'),
    FootR: find('mixamorigRightFoot', 'FootR', 'Foot_R', 'foot_r')
  };
  if (!bones.Hips || !bones.ThighL || !bones.ThighR) return null;

  root.updateMatrixWorld(true);
  const box = new T.Box3().setFromObject(root);
  const height = box.getSize(new T.Vector3()).y || 1.7;

  // Detect if the character's rest pose is a T-Pose (arms stretched horizontally — Mixamo Ch03 or custom T-Pose An Phan!)
  const isMixamo = !!(bones.Hips.name && /mixamo/i.test(bones.Hips.name));
  let isTPose = isMixamo;
  if (!isTPose && bones.UpperArmL && bones.ForearmL) {
    const a = new T.Vector3(), b = new T.Vector3();
    bones.UpperArmL.getWorldPosition(a);
    bones.ForearmL.getWorldPosition(b);
    isTPose = Math.abs(b.x - a.x) > Math.abs(b.y - a.y) * 1.4;
  }

  // Save rest transforms for EVERY bone in the skeleton (including clavicles/shoulders, spine_02, hands, feet!)
  // so switching from mixer animation (Walk/Idle) to procedural bike/swim IK never leaves stale bone rotations!
  const allBones = [];
  root.traverse(o => {
    if (!o.isBone) return;
    allBones.push(o);
    o.userData.restQuat = o.quaternion.clone();
    o.userData.restPos = o.position.clone();
  });

  const rootWorldQ = new T.Quaternion();
  root.getWorldQuaternion(rootWorldQ);
  const parentWorldQ = new T.Quaternion();
  for (const b of Object.values(bones)) {
    if (!b) continue;
    b.userData.restQuat = b.quaternion.clone();
    b.userData.restPos = b.position.clone();
    // Cache rest-pose parent-world-to-root rotation so character-space rotations work identically on ANY rig axis convention!
    if (b.parent) b.parent.getWorldQuaternion(parentWorldQ);
    else parentWorldQ.identity();
    b.userData.charToParentQ = parentWorldQ.clone().invert().multiply(rootWorldQ);
    b.userData.parentToCharQ = b.userData.charToParentQ.clone().invert();
  }

  // Measure foot-joint-to-sole vertical offset in world units at load scale (normalized by root.scale.y)
  const rootScaleY = Math.max(1e-4, Math.abs(root.scale.y || 1));
  let footSoleOffsetLocal = 0.08 / rootScaleY;
  if (bones.FootL) {
    const fPos = new T.Vector3();
    bones.FootL.getWorldPosition(fPos);
    const soleDistW = Math.max(0.025, fPos.y - box.min.y);
    footSoleOffsetLocal = soleDistW / rootScaleY;
  }

  return {
    bones,
    allBones,
    height,
    footSoleOffsetLocal,
    isMixamo,
    isTPose,
    animState: {
      phase: 0,
      idleTime: 0,
      walkBlend: 0,
      runBlend: 0
    }
  };
}

/** Restores every bone in the rig (including unmapped clavicles, mid-spine, hands & feet) to its clean rest pose. */
export function resetRigToRestPose(rig) {
  if (!rig) return;
  const list = rig.allBones?.length ? rig.allBones : Object.values(rig.bones || {});
  for (const b of list) {
    if (!b) continue;
    if (b.userData?.restQuat) b.quaternion.copy(b.userData.restQuat);
    if (b.userData?.restPos) b.position.copy(b.userData.restPos);
  }
}

export function animateAutoRiggedCharacter(rig, dt, {
  moving = false,
  running = false,
  speed = 0,
  worldHeight = null,
  specialAction = null,
  actionTime = 0,
  actionDuration = 3.6
} = {}) {
  if (!rig?.bones) return;
  const {bones, animState, height} = rig;
  const d = Math.min(Math.max(dt || 0.016, 0.001), 0.05);

  const targetWalk = moving ? 1.0 : 0.0;
  const targetRun = (moving && running) ? 1.0 : 0.0;
  const blendK = 1 - Math.exp(-d * 10.5);
  animState.walkBlend += (targetWalk - animState.walkBlend) * blendK;
  animState.runBlend += (targetRun - animState.runBlend) * blendK;

  animState.idleTime += d;
  const isChibi = !!rig.isChibi;
  const isMascot = !!rig.isMascot;
  const w = animState.walkBlend;
  const r = animState.runBlend;
  const idle = 1.0 - w;
  const t = animState.idleTime;

  // Smooth ease-in/out envelope for 3-4s special building-front actions (dance / sonic-tap / cheer)
  let actEnv = 0;
  if (specialAction && idle > 0.25 && actionDuration > 0.4) {
    const fadeIn = smoothstep(0.0, 0.28, actionTime);
    const fadeOut = 1.0 - smoothstep(Math.max(0.3, actionDuration - 0.35), actionDuration, actionTime);
    actEnv = fadeIn * fadeOut * idle;
  }

  // --- 1. Idle living motion (gentle breathing, weight shift, natural head glance) ---
  const breath = Math.sin(t * 2.1);
  const sway = Math.sin(t * 0.95);
  const glanceYaw = Math.sin(t * 0.55) * 0.16 + Math.sin(t * 0.23) * 0.08;
  const glancePitch = Math.sin(t * 0.85 + 0.6) * 0.045;

  if (isChibi) {
    // EXACT GROUND-LOCKED CHIBI BIPEDAL STEPPING (ZERO PLANTED-FOOT SLIDING!):
    // Effective world stride per single step S = 2 * (L_world * sin(strideAngle) + bootSlideWorld).
    // During stance half (u in [0, 0.5]), planted boot moves linearly backward from +S/2 to -S/2 at EXACTLY -speed,
    // so v_foot_world = v_body + v_foot_local === 0.000 m/s from heel-strike to toe-off!
    const effWorldH = worldHeight || 1.44;
    const legLenLocal = 0.245 * height;
    const legLenWorld = 0.245 * effWorldH;
    const strideAngle = T.MathUtils.lerp(0.50, 0.66, r);
    const bootSlideLocal = T.MathUtils.lerp(0.068, 0.090, r) * height;
    const bootSlideWorld = T.MathUtils.lerp(0.068, 0.090, r) * effWorldH;
    const halfStepWorld = legLenWorld * Math.sin(strideAngle) + bootSlideWorld;
    const fullCycleWorld = Math.max(0.50, halfStepWorld * 4.0); // 2 full steps = 4 * halfStepWorld

    if (animState.stepProgress === undefined) animState.stepProgress = 0.25;
    if (w > 0.02 && Math.abs(speed) > 0.02) {
      const distStep = (Math.abs(speed) * d) / fullCycleWorld;
      animState.stepProgress = (animState.stepProgress + distStep) % 1.0;
    } else if (w <= 0.05) {
      // Smoothly settle boots side-by-side at neutral mid-stance (u = 0.25 or 0.75) when stopping
      const targetNeutral = animState.stepProgress < 0.5 ? 0.25 : 0.75;
      animState.stepProgress += (targetNeutral - animState.stepProgress) * (1 - Math.exp(-8.0 * d));
    }

    const uL = animState.stepProgress;
    const uR = (uL + 0.5) % 1.0;
    const ph = uL * Math.PI * 2;
    const s = Math.sin(ph);
    const c = Math.cos(ph);

    // Evaluate each boot:
    //  - Stance (u in [0, 0.5]): linear normZ (+1 -> -1) at exact constant backward velocity, lift = 0!
    //  - Swing  (u in [0.5, 1.0]): smooth S-curve forward (-1 -> +1) with clean parabolic lift!
    const evalChibiBoot = (u) => {
      if (u <= 0.5) {
        const f = u * 2.0;
        const normZ = 1.0 - 2.0 * f;
        return { normZ, lift: 0, inSwing: 0 };
      } else {
        const f = (u - 0.5) * 2.0;
        const sm = f * f * (3.0 - 2.0 * f);
        const normZ = -1.0 + 2.0 * sm;
        const lift = Math.pow(Math.sin(Math.PI * f), 0.85);
        return { normZ, lift, inSwing: Math.sin(Math.PI * f) };
      }
    };

    const bL = evalChibiBoot(uL);
    const bR = evalChibiBoot(uR);
    const sinA = Math.sin(strideAngle);
    const rxL = -Math.asin(T.MathUtils.clamp(bL.normZ * sinA * w, -0.82, 0.82));
    const rxR = -Math.asin(T.MathUtils.clamp(bR.normZ * sinA * w, -0.82, 0.82));
    const dzL = bL.normZ * bootSlideLocal * w;
    const dzR = bR.normZ * bootSlideLocal * w;
    const liftAmp = T.MathUtils.lerp(0.048, 0.074, r) * height * w;

    // Exact stance-leg vertical compensation so the planted sole stays flush at Y = 0 (never sinks or floats!)
    const stanceRx = uL <= 0.5 ? rxL : rxR;
    const hipDrop = (1.0 - Math.cos(stanceRx)) * legLenLocal * w;

    // Special 3-4s building-front DJ / Boombox Dance Action for Quốc Bảo!
    let danceY = 0, danceX = 0, danceHipRoll = 0, danceHipYaw = 0, danceChestPitch = 0, danceHeadPitch = 0, danceHeadRoll = 0, danceFootL = 0, danceFootR = 0;
    if (specialAction === 'dance' && actEnv > 0.001) {
      const beat = actionTime * 13.4; // upbeat ~128 BPM groove!
      const halfBeat = beat * 0.5;
      const bounce = Math.abs(Math.sin(beat)); // sharp joyful double-time knee bob
      const groove = Math.sin(halfBeat);
      danceY = (-0.042 * (1.0 - bounce) + 0.028 * bounce) * height * actEnv;
      danceX = groove * 0.036 * height * actEnv;
      danceHipRoll = groove * 0.16 * actEnv;
      danceHipYaw = Math.sin(halfBeat + 0.5) * 0.24 * actEnv;
      danceChestPitch = (0.06 + (1.0 - bounce) * 0.12) * actEnv;
      danceHeadPitch = (-0.08 + bounce * 0.22) * actEnv;
      danceHeadRoll = -groove * 0.20 * actEnv;
      danceFootL = Math.max(0, Math.sin(halfBeat)) * 0.028 * height * actEnv;
      danceFootR = Math.max(0, -Math.sin(halfBeat)) * 0.028 * height * actEnv;
    }

    // Weight shifts smoothly onto the planted stance foot (L planted when s > 0, R planted when s < 0)
    const weightShift = s * 0.015 * height * w;
    if (bones.Hips?.userData?.restPos) {
      bones.Hips.position.set(
        bones.Hips.userData.restPos.x + sway * 0.008 * height * idle * (1 - actEnv) + weightShift + danceX,
        bones.Hips.userData.restPos.y - hipDrop + breath * 0.004 * height * idle * (1 - actEnv) + danceY,
        bones.Hips.userData.restPos.z
      );
    }
    const waddleRoll = -s * T.MathUtils.lerp(0.055, 0.085, r) * w;
    setBoneRot(bones.Hips,
      T.MathUtils.lerp(0.02, 0.07, r) * w,
      -c * T.MathUtils.lerp(0.05, 0.09, r) * w + sway * 0.025 * idle * (1 - actEnv) + danceHipYaw,
      waddleRoll + sway * 0.015 * idle * (1 - actEnv) + danceHipRoll
    );

    const forwardLean = T.MathUtils.lerp(0.03, 0.11, r) * w;
    setBoneRot(bones.Spine,
      forwardLean * 0.55 + breath * 0.020 * idle * (1 - actEnv) + danceChestPitch * 0.55,
      c * T.MathUtils.lerp(0.04, 0.08, r) * w - danceHipYaw * 0.35,
      -waddleRoll * 0.25 - sway * 0.012 * idle * (1 - actEnv) - danceHipRoll * 0.35
    );
    setBoneRot(bones.Chest,
      forwardLean * 0.45 + breath * 0.024 * idle * (1 - actEnv) + danceChestPitch * 0.45,
      c * T.MathUtils.lerp(0.05, 0.09, r) * w - danceHipYaw * 0.40,
      -waddleRoll * 0.20 + danceHipRoll * 0.30
    );
    setBoneRot(bones.Neck,
      -forwardLean * 0.5 + glancePitch * 0.4 * idle * (1 - actEnv) + danceHeadPitch * 0.35,
      glanceYaw * 0.35 * idle * (1 - actEnv),
      -waddleRoll * 0.25 + danceHeadRoll * 0.35
    );
    setBoneRot(bones.Head,
      -forwardLean * 0.3 + glancePitch * 0.6 * idle * (1 - actEnv) + Math.abs(s) * 0.024 * w + danceHeadPitch * 0.65,
      glanceYaw * 0.65 * idle * (1 - actEnv) - c * 0.04 * w + danceHipYaw * 0.25,
      sway * 0.03 * idle * (1 - actEnv) - waddleRoll * 0.30 + danceHeadRoll * 0.65
    );

    // Rigid stepping boots: planted foot bolted flat at lift=0 moving backward at -speed; swing foot lifts cleanly!
    if (bones.ThighL?.userData?.restPos) {
      bones.ThighL.position.set(
        bones.ThighL.userData.restPos.x,
        bones.ThighL.userData.restPos.y + bL.lift * liftAmp + danceFootL,
        bones.ThighL.userData.restPos.z + dzL
      );
    }
    if (bones.ThighR?.userData?.restPos) {
      bones.ThighR.position.set(
        bones.ThighR.userData.restPos.x,
        bones.ThighR.userData.restPos.y + bR.lift * liftAmp + danceFootR,
        bones.ThighR.userData.restPos.z + dzR
      );
    }
    setBoneRot(bones.ThighL, rxL - (danceFootL / height) * 5.0, 0, -0.04 * bL.inSwing * w);
    setBoneRot(bones.ThighR, rxR - (danceFootR / height) * 5.0, 0,  0.04 * bR.inSwing * w);
    setBoneRot(bones.ShinL, 0, 0, 0);
    setBoneRot(bones.ShinR, 0, 0, 0);
    return;
  }

  // Distance-synced phase for Mascot (Chí Hải Sonic) & Humanoid auto-rigged models
  const effWorldH = worldHeight || (isMascot ? 1.54 : 1.68);
  const strideStepWorld = effWorldH * (isMascot ? 0.38 : 0.42);
  if (w > 0.01) {
    const distFreq = (Math.max(0.25, Math.abs(speed)) / Math.max(0.35, strideStepWorld)) * Math.PI;
    const minFreq = T.MathUtils.lerp(4.6, 8.8, r);
    animState.phase += d * Math.max(minFreq * 0.55, Math.min(14.0, distFreq));
  }
  const ph = animState.phase;
  const s = Math.sin(ph);
  const c = Math.cos(ph);

  // Special 3-4s Sonic impatient foot-tap + energetic bounce for Chí Hải!
  let tapBounce = 0, tapHipRoll = 0, tapHeadNod = 0, tapFootR = 0;
  if (specialAction === 'sonic-tap' && actEnv > 0.001) {
    const tapPh = actionTime * 15.0;
    tapFootR = Math.max(0, Math.sin(tapPh)) * 0.38 * actEnv;
    tapBounce = Math.sin(actionTime * 6.5) * 0.018 * height * actEnv;
    tapHipRoll = (0.07 + Math.sin(actionTime * 3.2) * 0.05) * actEnv;
    tapHeadNod = Math.sin(actionTime * 6.5) * 0.09 * actEnv;
  }

  const strideAmp = T.MathUtils.lerp(0.46, 0.78, r) * w;
  const armAmp = T.MathUtils.lerp(0.42, 0.82, r) * w;
  const bob = Math.abs(c) * T.MathUtils.lerp(0.022, 0.048, r) * height * w;

  // Hips: vertical bounce + slight pelvic twist & lateral sway
  if (bones.Hips?.userData?.restPos) {
    bones.Hips.position.set(
      bones.Hips.userData.restPos.x + sway * 0.012 * height * idle - s * 0.010 * height * w,
      bones.Hips.userData.restPos.y + bob + breath * 0.005 * height * idle + tapBounce,
      bones.Hips.userData.restPos.z
    );
  }
  setBoneRot(bones.Hips,
    T.MathUtils.lerp(0.02, 0.08, r) * w,
    s * T.MathUtils.lerp(0.08, 0.14, r) * w + sway * 0.03 * idle,
    -s * 0.035 * w + sway * 0.018 * idle + tapHipRoll
  );

  // Spine & Chest: forward athletic lean when running + counter-rotation + breathing
  const forwardLean = T.MathUtils.lerp(0.04, 0.17, r) * w;
  setBoneRot(bones.Spine,
    forwardLean * 0.55 + breath * 0.022 * idle,
    -s * T.MathUtils.lerp(0.06, 0.12, r) * w,
    s * 0.025 * w - sway * 0.015 * idle - tapHipRoll * 0.4
  );
  setBoneRot(bones.Chest,
    forwardLean * 0.45 + breath * 0.028 * idle,
    -s * T.MathUtils.lerp(0.07, 0.13, r) * w,
    0
  );

  // Neck & Head: counter-stabilize forward lean while moving, look around subtly when idle
  setBoneRot(bones.Neck, -forwardLean * 0.55 + glancePitch * 0.4 * idle + tapHeadNod * 0.4, glanceYaw * 0.35 * idle, 0);
  setBoneRot(bones.Head,
    -forwardLean * 0.35 + glancePitch * 0.6 * idle + Math.sin(ph * 2) * 0.02 * w + tapHeadNod * 0.6,
    glanceYaw * 0.65 * idle + s * 0.04 * w,
    sway * 0.025 * idle
  );

  // Legs: Left swings forward when s > 0, knee bends smoothly during swing/push-off (+ Sonic right-foot tap!)
  const thighL = -s * strideAmp;
  const thighR = s * strideAmp - tapFootR * 0.55;
  const kneeL = Math.max(0, Math.sin(ph - 0.85)) * T.MathUtils.lerp(0.55, 1.05, r) * w;
  const kneeR = Math.max(0, Math.sin(ph + Math.PI - 0.85)) * T.MathUtils.lerp(0.55, 1.05, r) * w + tapFootR * 0.78;
  setBoneRot(bones.ThighL, thighL, 0, -0.02 * idle);
  setBoneRot(bones.ShinL, kneeL, 0, 0);
  setBoneRot(bones.ThighR, thighR, 0, 0.02 * idle);
  setBoneRot(bones.ShinR, kneeR, 0, 0);

  // Arms: opposite to legs; if source skeleton is Mixamo T-Pose, use exact Character-Space rotation to relax arms down at sides!
  const elbowBase = T.MathUtils.lerp(0.16, 0.95, r) * w + 0.08 * idle;
  if (rig.isTPose) {
    // Character Space (+X=Left, +Y=Up, +Z=Forward):
    // LeftArm extends toward +X -> rotating -1.24 rad around +Z brings it smoothly DOWN to the left hip!
    // RightArm extends toward -X -> rotating +1.24 rad around +Z brings it smoothly DOWN to the right hip!
    // Rotating around +X swings the relaxed arm naturally forward (-) / backward (+)!
    const downAngle = 1.24;
    const armSwingL = s * armAmp + breath * 0.03 * idle;
    const armSwingR = -s * armAmp + breath * 0.03 * idle;
    setBoneCharRot(bones.UpperArmL,
      armSwingL,
      0,
      -(downAngle - breath * 0.025 * idle - r * 0.08 * w)
    );
    setBoneCharRot(bones.ForearmL,
      -(elbowBase + Math.max(0, -s) * 0.35 * w),
      0,
      0
    );
    setBoneCharRot(bones.UpperArmR,
      armSwingR,
      0,
      downAngle - breath * 0.025 * idle - r * 0.08 * w
    );
    setBoneCharRot(bones.ForearmR,
      -(elbowBase + Math.max(0, s) * 0.35 * w),
      0,
      0
    );
  } else {
    setBoneRot(bones.UpperArmL,
      s * armAmp + breath * 0.03 * idle,
      0,
      -0.06 - breath * 0.02 * idle - r * 0.08 * w
    );
    setBoneRot(bones.ForearmL,
      -(elbowBase + Math.max(0, -s) * 0.35 * w),
      0,
      0
    );
    setBoneRot(bones.UpperArmR,
      -s * armAmp + breath * 0.03 * idle,
      0,
      0.06 + breath * 0.02 * idle + r * 0.08 * w
    );
    setBoneRot(bones.ForearmR,
      -(elbowBase + Math.max(0, s) * 0.35 * w),
      0,
      0
    );
  }
}


// Reusable scratch objects for zero-GC 3D Analytical 2-Bone IK
const _ikA = new T.Vector3();
const _ikB = new T.Vector3();
const _ikC = new T.Vector3();
const _ikD = new T.Vector3();
const _ikDir = new T.Vector3();
const _ikBend = new T.Vector3();
const _ikBTgt = new T.Vector3();
const _ikOld = new T.Vector3();
const _ikNew = new T.Vector3();
const _ikQDelta = new T.Quaternion();
const _ikQParent = new T.Quaternion();
const _ikQCur = new T.Quaternion();

/**
 * World-space 2-Bone Analytical Limb IK (Law of Cosines + minimum-twist swing quaternions).
 * Works identically on ANY skeleton convention (UAL1, Mixamo, Blender Sonic, Auto-Rig) without
 * hardcoded Euler guesses or T-Pose/A-Pose assumptions!
 */
function solveTwoBoneIK(upperBone, lowerBone, endBoneOrLocalTip, targetWorldPos, poleWorldDir) {
  if (!upperBone || !lowerBone || !upperBone.parent || !lowerBone.parent) return;

  upperBone.parent.updateMatrixWorld(true);
  upperBone.getWorldPosition(_ikA);
  lowerBone.getWorldPosition(_ikB);
  if (endBoneOrLocalTip?.isObject3D) {
    endBoneOrLocalTip.getWorldPosition(_ikC);
  } else if (endBoneOrLocalTip?.isVector3) {
    _ikC.copy(endBoneOrLocalTip);
    lowerBone.localToWorld(_ikC);
  } else {
    return;
  }

  const L1 = _ikA.distanceTo(_ikB);
  const L2 = _ikB.distanceTo(_ikC);
  if (L1 < 1e-4 || L2 < 1e-4) return;

  _ikD.subVectors(targetWorldPos, _ikA);
  const rawDist = _ikD.length();
  if (rawDist < 1e-5) return;

  const minDist = Math.abs(L1 - L2) + 0.005;
  const maxDist = (L1 + L2) * 0.996;
  const dist = T.MathUtils.clamp(rawDist, minDist, maxDist);
  _ikDir.copy(_ikD).multiplyScalar(1 / rawDist);

  // Project pole direction perpendicular to root->target axis
  _ikBend.copy(poleWorldDir).addScaledVector(_ikDir, -poleWorldDir.dot(_ikDir));
  if (_ikBend.lengthSq() < 1e-6) {
    _ikBend.set(0, 1, 0).addScaledVector(_ikDir, -_ikDir.y);
    if (_ikBend.lengthSq() < 1e-6) _ikBend.set(1, 0, 0);
  }
  _ikBend.normalize();

  const cosA = T.MathUtils.clamp((L1 * L1 + dist * dist - L2 * L2) / (2 * L1 * dist), -1, 1);
  const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));
  _ikBTgt.copy(_ikA).addScaledVector(_ikDir, L1 * cosA).addScaledVector(_ikBend, L1 * sinA);

  // 1) Swing upperBone so A->B aligns with A->B_target
  _ikOld.subVectors(_ikB, _ikA).normalize();
  _ikNew.subVectors(_ikBTgt, _ikA).normalize();
  _ikQDelta.setFromUnitVectors(_ikOld, _ikNew);
  upperBone.parent.getWorldQuaternion(_ikQParent);
  upperBone.getWorldQuaternion(_ikQCur);
  upperBone.quaternion.copy(_ikQParent).invert().multiply(_ikQDelta).multiply(_ikQCur);
  upperBone.updateMatrixWorld(true);

  // 2) Swing lowerBone so B_new->C_new aligns with B_new->targetWorldPos
  lowerBone.getWorldPosition(_ikB);
  if (endBoneOrLocalTip?.isObject3D) {
    endBoneOrLocalTip.getWorldPosition(_ikC);
  } else {
    _ikC.copy(endBoneOrLocalTip);
    lowerBone.localToWorld(_ikC);
  }
  _ikOld.subVectors(_ikC, _ikB).normalize();
  _ikNew.subVectors(targetWorldPos, _ikB);
  if (_ikNew.lengthSq() > 1e-6) {
    _ikNew.normalize();
    _ikQDelta.setFromUnitVectors(_ikOld, _ikNew);
    lowerBone.parent.getWorldQuaternion(_ikQParent);
    lowerBone.getWorldQuaternion(_ikQCur);
    lowerBone.quaternion.copy(_ikQParent).invert().multiply(_ikQDelta).multiply(_ikQCur);
    lowerBone.updateMatrixWorld(true);
  }
}

const _bkSaddleW = new T.Vector3();
const _bkHipsW = new T.Vector3();
const _bkGripLW = new T.Vector3();
const _bkGripRW = new T.Vector3();
const _bkPedLW = new T.Vector3();
const _bkPedRW = new T.Vector3();
const _bkGroundRW = new T.Vector3();
const _bkUp = new T.Vector3();
const _bkFwd = new T.Vector3();
const _bkLeft = new T.Vector3();
const _bkPole = new T.Vector3();
const _bkDeltaW = new T.Vector3();
const _bkDeltaLocal = new T.Vector3();
const _bkRootQInv = new T.Quaternion();
const _bkBikeQ = new T.Quaternion();
const _bkRootW = new T.Vector3();
const _bkTarget = new T.Vector3();

/**
 * Poses ANY mapped humanoid/mascot/chibi skeleton (An Phan UAL1, Chí Hải Sonic, Trâm Anh Mixamo,
 * or auto-rigged mesh) with exact 3D Analytical 2-Bone IK directly onto the bicycle's live
 * saddle, handlebar grips, and rotating pedals!
 */
export function poseCharacterOnBike(rig, {
  bikeObj = null,
  playerModel = null,
  playerRoot = null,
  bikeScale = 1.0,
  pedalPhase = 0,
  steerAngle = 0,
  speed = 0,
  stopBlend = 0,
  idleTime = 0
} = {}) {
  if (!rig?.bones) return;
  const {bones} = rig;
  const sb = T.MathUtils.clamp(stopBlend, 0, 1);

  // 1) Reset EVERY bone in the skeleton to clean rest pose so stale Walk/Idle clavicle/spine/foot keys never corrupt the bike pose!
  resetRigToRestPose(rig);

  // 2) Natural cycling torso lean, breathing, and lively stopped look-around
  const breath = Math.sin(idleTime * 1.9) * 0.022 * sb;
  const idleSway = Math.sin(idleTime * 0.85) * 0.016 * sb;
  const lookYaw = (Math.sin(idleTime * 0.58) * 0.28 + Math.sin(idleTime * 0.24) * 0.14) * sb;
  const lookPitch = Math.sin(idleTime * 0.41) * 0.055 * sb;

  const pedalRock = Math.sin(pedalPhase) * 0.022 * Math.min(1, Math.abs(speed) / 4) * (1 - sb);
  setBoneCharRot(bones.Hips, T.MathUtils.lerp(0.14, 0.08, sb), 0, pedalRock + idleSway);
  setBoneCharRot(bones.Spine, T.MathUtils.lerp(0.16, 0.10, sb) + breath, lookYaw * 0.14, -idleSway * 0.4);
  setBoneCharRot(bones.Chest, T.MathUtils.lerp(0.12, 0.07, sb) + breath * 1.1, lookYaw * 0.22, -idleSway * 0.3);
  setBoneCharRot(bones.Neck, -0.16 + lookPitch * 0.45, lookYaw * 0.36, 0);
  setBoneCharRot(bones.Head, -0.10 + lookPitch * 0.65, steerAngle * 0.22 * (1 - sb) + lookYaw * 0.58, 0);

  // 3) Exact World-Space Saddle Seating + 2-Bone Analytical IK onto live bike anchors!
  const anchors = bikeObj?.userData;
  if (anchors?.saddleAnchor && anchors?.gripLeftAnchor && anchors?.gripRightAnchor && anchors?.pedalLeftAnchor && anchors?.pedalRightAnchor && playerModel && playerRoot) {
    playerRoot.updateMatrixWorld(true);
    bikeObj.getWorldQuaternion(_bkBikeQ);
    _bkLeft.set(1, 0, 0).applyQuaternion(_bkBikeQ).normalize(); // +X = Rider's Left
    _bkUp.set(0, 1, 0).applyQuaternion(_bkBikeQ).normalize();   // +Y = Bike Up
    _bkFwd.set(0, 0, 1).applyQuaternion(_bkBikeQ).normalize();  // +Z = Bike Forward

    // Seat bones.Hips squarely ON TOP of the brown leather saddle (zero clipping through top tube, zero floating behind saddle!)
    anchors.saddleAnchor.getWorldPosition(_bkSaddleW);
    bones.Hips.getWorldPosition(_bkHipsW);
    const hipLift = (rig.isMascot ? 0.055 : 0.078) * bikeScale;
    const hipBack = 0.012 * bikeScale;
    _bkTarget.copy(_bkSaddleW).addScaledVector(_bkUp, hipLift).addScaledVector(_bkFwd, -hipBack);
    _bkDeltaW.subVectors(_bkTarget, _bkHipsW);
    playerRoot.getWorldQuaternion(_bkRootQInv).invert();
    _bkDeltaLocal.copy(_bkDeltaW).applyQuaternion(_bkRootQInv);
    playerModel.position.add(_bkDeltaLocal);
    playerModel.updateMatrixWorld(true);

    // 4) ARMS IK -> Lock BOTH hands squarely onto the brown handlebar grips (follows steering, leaning & hills 1:1!)
    anchors.gripLeftAnchor.getWorldPosition(_bkGripLW);
    anchors.gripRightAnchor.getWorldPosition(_bkGripRW);
    const wristBack = 0.022 * bikeScale;
    const endHandL = bones.HandL || rig.handTipLocalL;
    const endHandR = bones.HandR || rig.handTipLocalR;

    if (bones.UpperArmL && bones.ForearmL && endHandL) {
      _bkTarget.copy(_bkGripLW).addScaledVector(_bkFwd, -wristBack).addScaledVector(_bkUp, 0.012 * bikeScale);
      _bkPole.copy(_bkLeft).multiplyScalar(0.55).addScaledVector(_bkUp, -0.70).addScaledVector(_bkFwd, -0.45).normalize();
      solveTwoBoneIK(bones.UpperArmL, bones.ForearmL, endHandL, _bkTarget, _bkPole);
    }
    if (bones.UpperArmR && bones.ForearmR && endHandR) {
      _bkTarget.copy(_bkGripRW).addScaledVector(_bkFwd, -wristBack).addScaledVector(_bkUp, 0.012 * bikeScale);
      _bkPole.copy(_bkLeft).multiplyScalar(-0.55).addScaledVector(_bkUp, -0.70).addScaledVector(_bkFwd, -0.45).normalize();
      solveTwoBoneIK(bones.UpperArmR, bones.ForearmR, endHandR, _bkTarget, _bkPole);
    }

    // 5) LEGS IK -> Lock BOTH feet onto the rotating pedals while riding; plant Right foot beside bike when stopped!
    anchors.pedalLeftAnchor.getWorldPosition(_bkPedLW);
    anchors.pedalRightAnchor.getWorldPosition(_bkPedRW);
    const scaleY = Math.max(1e-4, Math.abs(playerModel.scale?.y || 1));
    const soleLift = T.MathUtils.clamp(
      (rig.footSoleOffsetLocal || 0.06) * scaleY * (rig.isMascot ? 0.42 : 0.78),
      0.022,
      (rig.isMascot ? 0.052 : 0.095) * bikeScale
    );
    const endFootL = bones.FootL || rig.footTipLocalL;
    const endFootR = bones.FootR || rig.footTipLocalR;

    if (bones.ThighL && bones.ShinL && endFootL) {
      _bkTarget.copy(_bkPedLW).addScaledVector(_bkUp, soleLift).addScaledVector(_bkFwd, -0.02 * bikeScale);
      _bkPole.copy(_bkFwd).multiplyScalar(0.92).addScaledVector(_bkLeft, 0.28).addScaledVector(_bkUp, 0.14).normalize();
      solveTwoBoneIK(bones.ThighL, bones.ShinL, endFootL, _bkTarget, _bkPole);
    }
    if (bones.ThighR && bones.ShinR && endFootR) {
      _bkTarget.copy(_bkPedRW).addScaledVector(_bkUp, soleLift).addScaledVector(_bkFwd, -0.02 * bikeScale);
      if (sb > 0.001) {
        // Planted right foot resting beside the bike frame on the ground (never clipping through bottom bracket!)
        playerRoot.getWorldPosition(_bkRootW);
        _bkGroundRW.copy(_bkRootW)
          .addScaledVector(_bkLeft, -0.26 * bikeScale)
          .addScaledVector(_bkFwd, -0.04 * bikeScale);
        _bkGroundRW.y = _bkRootW.y + soleLift;
        _bkTarget.lerp(_bkGroundRW, sb);
      }
      _bkPole.copy(_bkFwd).multiplyScalar(0.92).addScaledVector(_bkLeft, -0.28).addScaledVector(_bkUp, 0.14).normalize();
      solveTwoBoneIK(bones.ThighR, bones.ShinR, endFootR, _bkTarget, _bkPole);
    }
    return;
  }

  // Fallback planar IK (used only if bike anchors aren't attached)
  const steerReach = steerAngle * 0.22;
  setBoneCharRot(bones.UpperArmL, -0.78 - steerReach, -0.10, 0.06);
  setBoneCharRot(bones.ForearmL, -0.46, -0.15, 0);
  setBoneCharRot(bones.UpperArmR, -0.78 + steerReach, 0.10, -0.06);
  setBoneCharRot(bones.ForearmR, -0.46, 0.15, 0);
  const hipY = 0.84, hipZ = -0.25, bbY = 0.32, bbZ = -0.02, crankR = 0.135, L1 = 0.35, L2 = 0.35;
  const solveForwardPedal = (phase) => {
    const py = bbY + Math.cos(phase) * crankR;
    const pz = bbZ + Math.sin(phase) * crankR;
    const dy = py - hipY, dz = pz - hipZ;
    const dist = T.MathUtils.clamp(Math.hypot(dy, dz), 0.18, L1 + L2 - 0.015);
    const baseAng = Math.atan2(dz, -dy);
    const cosA = T.MathUtils.clamp((L1 * L1 + dist * dist - L2 * L2) / (2 * L1 * dist), -1, 1);
    const cosB = T.MathUtils.clamp((L1 * L1 + L2 * L2 - dist * dist) / (2 * L1 * L2), -1, 1);
    return { hipFlex: baseAng + Math.acos(cosA), kneeBend: Math.PI - Math.acos(cosB) };
  };
  const legL = solveForwardPedal(pedalPhase);
  const legR = solveForwardPedal(pedalPhase + Math.PI);
  setBoneCharRot(bones.ThighL, -legL.hipFlex, 0, 0.15);
  setBoneCharRot(bones.ShinL, legL.kneeBend, 0, -0.06);
  setBoneCharRot(bones.ThighR, -T.MathUtils.lerp(legR.hipFlex, 0.03, sb), 0, T.MathUtils.lerp(-0.15, -0.22, sb));
  setBoneCharRot(bones.ShinR, T.MathUtils.lerp(legR.kneeBend, 0.03, sb), 0, 0.04);
}

/**
 * Poses ANY mapped humanoid skeleton (An Phan UAL1 T-Pose, Trâm Anh Mixamo T-Pose, or auto-rigged mesh)
 * for smooth Breaststroke Swimming (when moving) and Buoyant Water-Treading (when stopped)
 * in Character Space (+X left, +Y up, +Z forward)!
 */
export function poseCharacterSwimming(rig, { swimPhase = 0, swimTime = 0, moveBlend = 0 } = {}) {
  if (!rig?.bones) return;
  const {bones} = rig;
  const m = T.MathUtils.clamp(moveBlend, 0, 1);

  if (bones.Hips?.userData?.restPos) {
    bones.Hips.position.copy(bones.Hips.userData.restPos);
  }

  // Smooth breaststroke stroke cycle (arms reach forward -> sweep wide back -> tuck under chest)
  const ph = swimPhase;
  const reach = Math.cos(ph);          // +1 stretched forward, -1 swept back
  const sweep = Math.sin(ph);          // +1 wide outward pull, -1 underwater tuck
  const tuckArm = Math.max(0, -sweep); // 0..1 bend elbows during recovery

  // Treading water gentle sculling cycle
  const treadArm = Math.sin(swimTime * 3.0);
  const treadLift = Math.cos(swimTime * 3.0);
  const treadKick = Math.sin(swimTime * 4.4);
  const lookYaw = Math.sin(swimTime * 0.65) * 0.24 * (1 - m);

  // Body pitch: upright when treading (0.14 rad), sleek prone horizontal when swimming (1.16 rad)
  const hipPitch = T.MathUtils.lerp(0.14, 1.16 + Math.sin(ph) * 0.08, m);
  const hipRoll = T.MathUtils.lerp(Math.sin(swimTime * 1.4) * 0.04, Math.sin(ph * 0.5) * 0.05, m);
  setBoneCharRot(bones.Hips, hipPitch, 0, hipRoll);
  setBoneCharRot(bones.Spine, T.MathUtils.lerp(0.04, -0.16, m), 0, -hipRoll * 0.4);
  setBoneCharRot(bones.Chest, T.MathUtils.lerp(0.02, -0.20, m), lookYaw * 0.2, -hipRoll * 0.4);
  setBoneCharRot(bones.Neck, T.MathUtils.lerp(-0.04, -0.44, m), lookYaw * 0.35, 0);
  setBoneCharRot(bones.Head, T.MathUtils.lerp(-0.04, -0.42, m), lookYaw * 0.55, 0);

  if (rig.isTPose) {
    // Treading arms vs Breaststroke arms (Left side, mirrored for Right)
    const uaX = T.MathUtils.lerp(-0.10, -0.32, m);
    const uaY = T.MathUtils.lerp(-0.62 - treadArm * 0.42, -0.78 - reach * 0.72, m);
    const uaZ = T.MathUtils.lerp(-0.62 + treadLift * 0.18, -0.18 + sweep * 0.26, m);
    const faX = T.MathUtils.lerp(-0.18, -0.22, m);
    const faY = T.MathUtils.lerp(-0.55, -0.35 - tuckArm * 0.72, m);
    const faZ = T.MathUtils.lerp(0.45, 0.22 + tuckArm * 0.35, m);

    setBoneCharRot(bones.UpperArmL, uaX, uaY, uaZ);
    setBoneCharRot(bones.ForearmL, faX, faY, faZ);
    setBoneCharRot(bones.UpperArmR, uaX, -uaY, -uaZ);
    setBoneCharRot(bones.ForearmR, faX, -faY, -faZ);
  } else {
    const armFwd = T.MathUtils.lerp(-0.55 - treadArm * 0.25, -1.65 - reach * 0.75, m);
    const armOut = T.MathUtils.lerp(0.35 + treadLift * 0.2, 0.25 + sweep * 0.55, m);
    setBoneCharRot(bones.UpperArmL, armFwd, 0, armOut);
    setBoneCharRot(bones.ForearmL, T.MathUtils.lerp(-0.45, -0.25 - tuckArm * 0.75, m), 0, 0);
    setBoneCharRot(bones.UpperArmR, armFwd, 0, -armOut);
    setBoneCharRot(bones.ForearmR, T.MathUtils.lerp(-0.45, -0.25 - tuckArm * 0.75, m), 0, 0);
  }

  // Legs: gentle alternating underwater flutter when treading -> synced breaststroke frog-kick when swimming!
  const kick = Math.sin(ph - 1.15);
  const tuckLeg = Math.max(0, -kick);
  const lHipX = T.MathUtils.lerp(-0.22 - treadKick * 0.32, -0.12 - tuckLeg * 0.72, m);
  const rHipX = T.MathUtils.lerp(-0.22 + treadKick * 0.32, -0.12 - tuckLeg * 0.72, m);
  const lKnee = T.MathUtils.lerp(0.35 + Math.max(0, -treadKick) * 0.35, 0.18 + tuckLeg * 1.12, m);
  const rKnee = T.MathUtils.lerp(0.35 + Math.max(0, treadKick) * 0.35, 0.18 + tuckLeg * 1.12, m);
  const spread = T.MathUtils.lerp(0.10, 0.14 + tuckLeg * 0.24, m);

  setBoneCharRot(bones.ThighL, lHipX, 0, spread);
  setBoneCharRot(bones.ShinL, lKnee, 0, -0.04);
  setBoneCharRot(bones.ThighR, rHipX, 0, -spread);
  setBoneCharRot(bones.ShinR, rKnee, 0, 0.04);
}

/**
 * Amplifies the physical leg/arm stride swing of a short-stepped mocap walk clip (e.g. `hiker_anphim_mocap.glb`
 * whose native `Walk_Loop` foot span is only ~0.45m / 0.65 m/s) by scaling each bone's quaternion oscillation
 * cleanly around its cycle-mean orientation. Keeps feet grounded & preserves natural mocap rhythm while turning
 * hurried tiny baby-steps into a calm, confident full-length adult stride (~0.72m span / ~1.22 m/s).
 */
export function amplifyWalkClipStride(
  walkClip,
  { thighGain = 1.70, calfGain = 1.24, armGain = 1.38, pelvisGain = 1.18 } = {}
) {
  if (!walkClip?.tracks?.length) return walkClip;
  const cloned = walkClip.clone();
  const q0 = new T.Quaternion();
  const qMean = new T.Quaternion();
  const qMeanInv = new T.Quaternion();
  const qDelta = new T.Quaternion();
  const qOut = new T.Quaternion();
  const axis = new T.Vector3();

  for (const track of cloned.tracks) {
    if (!track.name.endsWith('.quaternion')) continue;
    const bone = track.name.replace(/\.quaternion$/, '').toLowerCase();
    let gain = 1.0;
    if (/thigh|upleg/.test(bone)) gain = thighGain;
    else if (/calf|shin|lowerleg|(?:^|[._])leg(?:[._]|$)/.test(bone)) gain = calfGain;
    else if (/upperarm|shoulder|arm/.test(bone) && !/forearm|lowerarm/.test(bone)) gain = armGain;
    else if (/pelvis|hips/.test(bone)) gain = pelvisGain;
    if (gain === 1.0) continue;

    const vals = track.values;
    const nKeys = vals.length / 4;
    if (nKeys < 2) continue;

    // Hemisphere-aligned cycle mean orientation
    let sx = 0, sy = 0, sz = 0, sw = 0;
    const r0x = vals[0], r0y = vals[1], r0z = vals[2], r0w = vals[3];
    for (let k = 0; k < nKeys; k++) {
      let x = vals[k * 4], y = vals[k * 4 + 1], z = vals[k * 4 + 2], w = vals[k * 4 + 3];
      if (x * r0x + y * r0y + z * r0z + w * r0w < 0) { x = -x; y = -y; z = -z; w = -w; }
      sx += x; sy += y; sz += z; sw += w;
    }
    qMean.set(sx, sy, sz, sw).normalize();
    qMeanInv.copy(qMean).invert();

    for (let k = 0; k < nKeys; k++) {
      q0.set(vals[k * 4], vals[k * 4 + 1], vals[k * 4 + 2], vals[k * 4 + 3]).normalize();
      qDelta.copy(qMeanInv).multiply(q0);
      if (qDelta.w < 0) qDelta.set(-qDelta.x, -qDelta.y, -qDelta.z, -qDelta.w);
      const halfAng = Math.acos(T.MathUtils.clamp(qDelta.w, -1, 1));
      const sinHalf = Math.sin(halfAng);
      if (sinHalf > 1e-5) {
        axis.set(qDelta.x / sinHalf, qDelta.y / sinHalf, qDelta.z / sinHalf).normalize();
        const scaledAng = Math.min(Math.PI * 0.48, halfAng * 2.0 * gain);
        qDelta.setFromAxisAngle(axis, scaledAng);
      }
      qOut.copy(qMean).multiply(qDelta).normalize();
      vals[k * 4]     = qOut.x;
      vals[k * 4 + 1] = qOut.y;
      vals[k * 4 + 2] = qOut.z;
      vals[k * 4 + 3] = qOut.w;
    }
  }
  return cloned;
}

// ============================================================================
// SONIC THE HEDGEHOG DEDICATED KINEMATIC POST-PROCESSOR (Walk Clearance + Iconic Arms-Back Run)
// Coordinate-system-independent world-space solver — works on Explorer Sonic & Campus NPC Sonic!
// ============================================================================
const _snRootQ = new T.Quaternion();
const _snRootQInv = new T.Quaternion();
const _snParentQ = new T.Quaternion();
const _snParentQInv = new T.Quaternion();
const _snBoneQ = new T.Quaternion();
const _snDeltaChar = new T.Quaternion();
const _snDeltaWorld = new T.Quaternion();
const _snAlign = new T.Quaternion();
const _snId = new T.Quaternion();
const _snAxisX = new T.Vector3(1, 0, 0);
const _snAxisZ = new T.Vector3(0, 0, 1);
const _snPosA = new T.Vector3();
const _snPosB = new T.Vector3();
const _snCurDir = new T.Vector3();
const _snTgtDir = new T.Vector3();

function getSonicBoneHandles(model) {
  if (!model) return null;
  if (model.userData._sonicBones) return model.userData._sonicBones;
  const pick = (...names) => {
    for (const n of names) {
      const f = model.getObjectByName(n);
      if (f) return f;
    }
    return null;
  };
  const b = {
    Hips:       pick('Hips', 'mixamorigHips', 'pelvis'),
    Spine:      pick('Spine', 'mixamorigSpine', 'spine'),
    Spine1:     pick('Spine1', 'mixamorigSpine2', 'mixamorigSpine1', 'Chest', 'Spine2'),
    Neck:       pick('Neck', 'mixamorigNeck', 'neck'),
    ShoulderL:  pick('Shoulder_L', 'Shoulder.L', 'ShoulderL', 'mixamorigLeftShoulder'),
    UpperArmL:  pick('UpperArm_L', 'UpperArm.L', 'UpperArmL', 'mixamorigLeftArm'),
    ForeArmL:   pick('ForeArm_L', 'Forearm_L', 'ForeArm.L', 'Forearm.L', 'ForeArmL', 'mixamorigLeftForeArm'),
    HandL:      pick('Hand_L', 'Hand.L', 'HandL', 'mixamorigLeftHand'),
    ShoulderR:  pick('Shoulder_R', 'Shoulder.R', 'ShoulderR', 'mixamorigRightShoulder'),
    UpperArmR:  pick('UpperArm_R', 'UpperArm.R', 'UpperArmR', 'mixamorigRightArm'),
    ForeArmR:   pick('ForeArm_R', 'Forearm_R', 'ForeArm.R', 'Forearm.R', 'ForeArmR', 'mixamorigRightForeArm'),
    HandR:      pick('Hand_R', 'Hand.R', 'HandR', 'mixamorigRightHand'),
    ThighL:     pick('Thigh_L', 'Thigh.L', 'ThighL', 'UpperLeg_L', 'mixamorigLeftUpLeg'),
    ShinL:      pick('Shin_L', 'Shin.L', 'ShinL', 'Calf_L', 'LowerLeg_L', 'mixamorigLeftLeg'),
    FootL:      pick('Foot_L', 'Foot.L', 'FootL', 'mixamorigLeftFoot'),
    ThighR:     pick('Thigh_R', 'Thigh.R', 'ThighR', 'UpperLeg_R', 'mixamorigRightUpLeg'),
    ShinR:      pick('Shin_R', 'Shin.R', 'ShinR', 'Calf_R', 'LowerLeg_R', 'mixamorigRightLeg'),
    FootR:      pick('Foot_R', 'Foot.R', 'FootR', 'mixamorigRightFoot')
  };
  model.userData._sonicBones = b;
  return b;
}

function applyCharAxisDelta(bone, rootQ, rootQInv, axisChar, angleRad) {
  if (!bone || !bone.parent || Math.abs(angleRad) < 1e-4) return;
  _snDeltaChar.setFromAxisAngle(axisChar, angleRad);
  _snDeltaWorld.copy(rootQ).multiply(_snDeltaChar).multiply(rootQInv);
  bone.parent.getWorldQuaternion(_snParentQ);
  _snParentQInv.copy(_snParentQ).invert();
  bone.getWorldQuaternion(_snBoneQ);
  bone.quaternion.copy(_snParentQInv).multiply(_snDeltaWorld).multiply(_snBoneQ).normalize();
  bone.updateMatrixWorld(true);
}

function aimSonicBoneDir(bone, childBone, targetWorldDir, blend) {
  if (!bone || !childBone || !bone.parent || blend < 0.004) return;
  bone.getWorldPosition(_snPosA);
  childBone.getWorldPosition(_snPosB);
  _snCurDir.subVectors(_snPosB, _snPosA);
  if (_snCurDir.lengthSq() < 1e-8) return;
  _snCurDir.normalize();
  _snAlign.setFromUnitVectors(_snCurDir, targetWorldDir);
  if (blend < 0.999) _snAlign.slerp(_snId, 1 - blend);
  bone.parent.getWorldQuaternion(_snParentQ);
  _snParentQInv.copy(_snParentQ).invert();
  bone.getWorldQuaternion(_snBoneQ);
  bone.quaternion.copy(_snParentQInv).multiply(_snAlign).multiply(_snBoneQ).normalize();
  bone.updateMatrixWorld(true);
}

/**
 * Restores Sonic's saved pure post-mixer bone quaternions RIGHT BEFORE `mixer.update(dt)`.
 * Prevents Three.js AnimationMixer from ever blending or double-stacking our post-pose offsets
 * during clip fades or zero-dt frames (eliminates 1-frame arm pops/flickers 100%!).
 */
export function restoreSonicPrePose(model) {
  const saved = model?.userData?._sonicPrePose;
  if (!saved) return;
  for (let i = 0; i < saved.length; i++) {
    saved[i].bone.quaternion.copy(saved[i].q);
  }
}

/**
 * Post-mixer kinematic adjustment specifically engineered for Chí Hải (Sonic the Hedgehog):
 *  1) Saves pure post-mixer bone quaternions so `restoreSonicPrePose(model)` guarantees ZERO 1-frame flicker.
 *  2) Walk & Idle Arm Clearance: cleanly abducts Shoulder + UpperArm + ForeArm outward away from
 *     Sonic's cartoon torso & oversized white gloves so his hands NEVER clip his body while walking.
 *  3) Iconic Sonic High-Speed Run (`runBlend` 0..1): crisp heroic forward lean (~18°), eyes-forward
 *     counter-pitched neck, and signature swept-back "Sonic Airplane Arms" angled cleanly behind & outward
 *     from his torso with subtle wind flutter.
 */
export function applySonicLocomotionPose(model, {
  runBlend = 0,
  skidBlend = 0,
  emoteBlend = 0,
  time = 0
} = {}) {
  const b = getSonicBoneHandles(model);
  if (!b || !b.UpperArmL || !b.UpperArmR) return;
  const sb = T.MathUtils.clamp(skidBlend, 0, 1);
  const rb = T.MathUtils.clamp(runBlend, 0, 1) * (1 - sb);
  const eb = T.MathUtils.clamp(emoteBlend, 0, 1);

  // Snapshot pure post-mixer quaternions before applying our additive post-pose (zero double-stack!)
  if (!model.userData._sonicPrePose) {
    const list = [
      b.Hips, b.Spine, b.Spine1, b.Neck,
      b.ShoulderL, b.UpperArmL, b.ForeArmL,
      b.ShoulderR, b.UpperArmR, b.ForeArmR,
      b.ThighL, b.ShinL, b.FootL,
      b.ThighR, b.ShinR, b.FootR
    ].filter(Boolean);
    model.userData._sonicPrePose = list.map(bone => ({ bone, q: bone.quaternion.clone() }));
  } else {
    const saved = model.userData._sonicPrePose;
    for (let i = 0; i < saved.length; i++) saved[i].q.copy(saved[i].bone.quaternion);
  }

  model.updateMatrixWorld(true);
  model.getWorldQuaternion(_snRootQ);
  _snRootQInv.copy(_snRootQ).invert();

  // 1) Torso-clearance arm abduction during Walk / Idle (eliminates glove & forearm body-clipping!)
  const clearW = (1 - rb) * (1 - sb) * (1 - eb * 0.72);
  if (clearW > 0.01) {
    // Character +Z = Forward; right-hand +angle around +Z swings downward Left arm outward (+X), -angle swings Right arm outward (-X)
    applyCharAxisDelta(b.ShoulderL, _snRootQ, _snRootQInv, _snAxisZ, +0.16 * clearW);
    applyCharAxisDelta(b.UpperArmL, _snRootQ, _snRootQInv, _snAxisZ, +0.44 * clearW);
    applyCharAxisDelta(b.ForeArmL,  _snRootQ, _snRootQInv, _snAxisZ, +0.16 * clearW);

    applyCharAxisDelta(b.ShoulderR, _snRootQ, _snRootQInv, _snAxisZ, -0.16 * clearW);
    applyCharAxisDelta(b.UpperArmR, _snRootQ, _snRootQInv, _snAxisZ, -0.44 * clearW);
    applyCharAxisDelta(b.ForeArmR,  _snRootQ, _snRootQInv, _snAxisZ, -0.16 * clearW);
  }

  // 2) Iconic Sonic Adventure / Sonic Frontiers Aerodynamic Run (Balanced Heroic Lean + Swept-Back Airplane Arms!)
  if (rb > 0.005) {
    // Balanced ~18° forward lean (paired with upright Jog_Fwd_Loop -> crisp athletic sprint, NEVER hunching/rolling!)
    const speedBob = Math.sin(time * 22.0) * 0.02 * rb;
    applyCharAxisDelta(b.Spine,  _snRootQ, _snRootQInv, _snAxisX, (0.14 + speedBob) * rb);
    applyCharAxisDelta(b.Spine1, _snRootQ, _snRootQInv, _snAxisX, (0.16 + speedBob) * rb);
    applyCharAxisDelta(b.Neck,   _snRootQ, _snRootQInv, _snAxisX, -0.22 * rb);

    // Subtle high-speed aerodynamic wind flutter on swept-back arms
    const flutterL = Math.sin(time * 22.0) * 0.04;
    const flutterR = Math.sin(time * 22.0 + 1.1) * 0.04;

    // Left arm swept straight back (-Z) & cleanly outward (+X) to clear torso & back quills
    _snTgtDir.set(0.42, -0.08 + flutterL, -0.90).normalize().applyQuaternion(_snRootQ);
    aimSonicBoneDir(b.UpperArmL, b.ForeArmL, _snTgtDir, rb);
    _snTgtDir.set(0.36, 0.12 + flutterL * 1.3, -0.92).normalize().applyQuaternion(_snRootQ);
    aimSonicBoneDir(b.ForeArmL, b.HandL, _snTgtDir, rb);

    // Right arm mirrored cleanly (-X, -Z)
    _snTgtDir.set(-0.42, -0.08 + flutterR, -0.90).normalize().applyQuaternion(_snRootQ);
    aimSonicBoneDir(b.UpperArmR, b.ForeArmR, _snTgtDir, rb);
    _snTgtDir.set(-0.36, 0.12 + flutterR * 1.3, -0.92).normalize().applyQuaternion(_snRootQ);
    aimSonicBoneDir(b.ForeArmR, b.HandR, _snTgtDir, rb);
  }

  // 3) Iconic Sonic Movie / Sonic Frontiers High-Speed Skid-Brake Stance (Lean back, brace heels, balance arms!)
  if (sb > 0.005) {
    const grindShake = Math.sin(time * 52.0) * 0.016 * sb;
    // Lean torso dramatically backward to absorb momentum while keeping eyes locked forward!
    applyCharAxisDelta(b.Spine,  _snRootQ, _snRootQInv, _snAxisX, (-0.18 + grindShake) * sb);
    applyCharAxisDelta(b.Spine1, _snRootQ, _snRootQInv, _snAxisX, (-0.16 - grindShake) * sb);
    applyCharAxisDelta(b.Neck,   _snRootQ, _snRootQInv, _snAxisX, +0.26 * sb);

    // Back balance arm (Left): flung backward & slightly up for dramatic comic counterweight
    _snTgtDir.set(0.62, 0.14 + grindShake * 2.0, -0.76).normalize().applyQuaternion(_snRootQ);
    aimSonicBoneDir(b.UpperArmL, b.ForeArmL, _snTgtDir, sb);
    _snTgtDir.set(0.48, 0.34, -0.80).normalize().applyQuaternion(_snRootQ);
    aimSonicBoneDir(b.ForeArmL, b.HandL, _snTgtDir, sb);

    // Front brace arm (Right): low & forward toward braced front knee
    _snTgtDir.set(-0.45, -0.62, 0.64).normalize().applyQuaternion(_snRootQ);
    aimSonicBoneDir(b.UpperArmR, b.ForeArmR, _snTgtDir, sb);
    _snTgtDir.set(-0.30, -0.76, 0.56).normalize().applyQuaternion(_snRootQ);
    aimSonicBoneDir(b.ForeArmR, b.HandR, _snTgtDir, sb);

    // Braced wide skid legs: Front Right leg extended forward digging heel in, Back Left leg crouched & braced!
    if (b.ThighR && b.ShinR) {
      _snTgtDir.set(-0.22, -0.68, 0.70).normalize().applyQuaternion(_snRootQ);
      aimSonicBoneDir(b.ThighR, b.ShinR, _snTgtDir, sb);
      if (b.FootR) {
        _snTgtDir.set(-0.20, -0.74, 0.64).normalize().applyQuaternion(_snRootQ);
        aimSonicBoneDir(b.ShinR, b.FootR, _snTgtDir, sb);
      }
    }
    if (b.ThighL && b.ShinL) {
      _snTgtDir.set(0.24, -0.76, -0.60).normalize().applyQuaternion(_snRootQ);
      aimSonicBoneDir(b.ThighL, b.ShinL, _snTgtDir, sb);
      if (b.FootL) {
        _snTgtDir.set(0.22, -0.88, -0.42).normalize().applyQuaternion(_snRootQ);
        aimSonicBoneDir(b.ShinL, b.FootL, _snTgtDir, sb);
      }
    }
  }
}

/**
 * Restores Sonic's missing emerald-green irises & black pupils (`offical_sonic_the_hedghog_eye_texture_brent`):
 * `chi_hai_sonic.glb` exported primitive `matName === 'new'` (50 iris verts: 25 left, 25 right) with its
 * eye texture attached but `TEXCOORD_0` stripped, causing the shader to sample white corner pixel `(0, 0)`.
 * Projects clean per-eye planar UVs directly onto the iris bounds (`u: [0.405..0.595]`, `v: [0.668..0.320]`)
 * with subtle depth polygonOffset so both glossy emerald-green Sonic eyes render crisply on Explorer & NPC!
 */
export function fixSonicEyeMaterials(model) {
  if (!model || model.userData?._sonicEyesFixed) return;
  model.userData._sonicEyesFixed = true;
  model.traverse(o => {
    if (!o.isMesh || !o.geometry) return;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    const eyeMat = mats.find(m => m && (m.name === 'new' || /eye/i.test(m.map?.name || '')));
    if (!eyeMat) return;
    const geo = o.geometry;
    const pos = geo.attributes?.position;
    if (!pos || pos.count === 0) return;

    // Only synthesize UVs if missing (preserves any already-authored UVs)
    if (!geo.attributes.uv) {
      // Split left (x < 0) and right (x >= 0) iris patches and compute tight per-eye XY bounds
      let lx0 = Infinity, lx1 = -Infinity, ly0 = Infinity, ly1 = -Infinity;
      let rx0 = Infinity, rx1 = -Infinity, ry0 = Infinity, ry1 = -Infinity;
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i), y = pos.getY(i);
        if (x < 0) {
          if (x < lx0) lx0 = x; if (x > lx1) lx1 = x;
          if (y < ly0) ly0 = y; if (y > ly1) ly1 = y;
        } else {
          if (x < rx0) rx0 = x; if (x > rx1) rx1 = x;
          if (y < ry0) ry0 = y; if (y > ry1) ry1 = y;
        }
      }
      const ldx = Math.max(1e-4, lx1 - lx0), ldy = Math.max(1e-4, ly1 - ly0);
      const rdx = Math.max(1e-4, rx1 - rx0), rdy = Math.max(1e-4, ry1 - ry0);
      const uvArr = new Float32Array(pos.count * 2);
      // Exact iris bounding box inside `offical_sonic_the_hedghog_eye_texture_brent` (flipY = false: v=0 top, v=1 bottom)
      const uMin = 0.405, uMax = 0.595;
      const vTop = 0.318, vBot = 0.672;
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i), y = pos.getY(i);
        const isL = x < 0;
        const nx = isL ? (x - lx0) / ldx : (x - rx0) / rdx;
        const ny = isL ? (y - ly0) / ldy : (y - ry0) / rdy;
        uvArr[i * 2]     = uMin + nx * (uMax - uMin);
        uvArr[i * 2 + 1] = vBot - ny * (vBot - vTop);
      }
      geo.setAttribute('uv', new T.BufferAttribute(uvArr, 2));
    }

    // Crisp glossy iris sitting slightly proud of the white sclera (zero Z-fighting!)
    eyeMat.roughness = 0.14;
    eyeMat.metalness = 0.0;
    eyeMat.polygonOffset = true;
    eyeMat.polygonOffsetFactor = -2;
    eyeMat.polygonOffsetUnits = -2;
    eyeMat.needsUpdate = true;
  });
}
