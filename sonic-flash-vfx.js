/**
 * sonic-flash-vfx.js
 * Original Sonic "Street-Art Cel-Paint Slash" Trail (inspired by NFS Unbound × Spider-Verse, 1 Draw Call, Pure TSL):
 *  - Totally distinct from the soft dusty car tire wakes — engineered exclusively for Sonic's bold personality:
 *      • Ultra-elongated razor-sharp graphic paint slashes (~20:1 length-to-width aspect ratio, hard cel-cut edges,
 *        ZERO fuzzy smoke clouds or round dust stipples!)
 *      • 3-tier graphic contrast layering (pops vividly even in bright sunlit daytime!):
 *          1. Deep Graphic Ink Shadow Cut (Midnight Indigo on quills / Deep Crimson-Ink under red sneakers)
 *          2. Vivid Cel-Painted Hero Slashes (Sonic Electric Blue -> Cyan on quills / Racing Magenta-Red on shoes!)
 *          3. Razor-Thin Luminous Speed Blades (Ice-Cyan White on quills / Hot Neon-Pink White on shoes!)
 *      • Stationary world-locked strokes (`worldArcDist`) that flare dramatically on turns and split cleanly into
 *        long razor-sharp trailing paint needles along a ~6.8m sweeping arc!
 *      • 100% GTAO-safe (`isGpuParticles: true`), flip-free organic camera tilt, 0 textures, 0 GC.
 */
import * as T from 'three';
import {
  Fn, vec2, vec3, vec4, float, attribute, uniform,
  positionLocal, cameraPosition,
  abs, max, length, normalize, dot, clamp, smoothstep, mix, cross, pow, step
} from 'three/tsl';
import { tslNoise2, tslFbm3 } from './tsl-shaders/tsl-utils.js';

const MAX_EMITTERS = 4;
// 0 = Hero Sonic Quills Electric-Blue Paint-Slash Stream, 1 & 2 = Left/Right Red-Sneaker Crimson-Magenta Paint Slashes!
const RIBBONS_PER_EMITTER = 3;
const MAX_RIBBONS = MAX_EMITTERS * RIBBONS_PER_EMITTER;
const SEGMENTS = 36; // High-res 36-segment ribbon -> sweeping ~6.8m curved street-art paint slashes!
const VERTS_PER_RIBBON = SEGMENTS * 2;
const TOTAL_VERTS = MAX_RIBBONS * VERTS_PER_RIBBON;
const QUADS_PER_RIBBON = SEGMENTS - 1;
const TOTAL_INDICES = MAX_RIBBONS * QUADS_PER_RIBBON * 6;

const _scenePool = new WeakMap();

export function getSharedSonicFlashVfx(scene) {
  if (!scene) return null;
  if (_scenePool.has(scene)) return _scenePool.get(scene);
  const vfx = createSonicUnboundPaintSlashes(scene);
  _scenePool.set(scene, vfx);
  return vfx;
}

function createSonicUnboundPaintSlashes(scene) {
  const root = new T.Group();
  root.name = 'sonic-blue-afterimage-trail';
  root.userData.keepInArrivalZone = true;
  root.userData.notLamp = true;
  root.userData.studioPassThrough = true;
  root.userData.isGpuParticles = true;
  scene.add(root);

  const posArr  = new Float32Array(TOTAL_VERTS * 3);
  const tanArr  = new Float32Array(TOTAL_VERTS * 3);
  const metaArr = new Float32Array(TOTAL_VERTS * 4); // (side -1/+1, u 0..1, halfWidth, alpha)
  const flowArr = new Float32Array(TOTAL_VERTS * 4); // (worldArcDist, ribbonSeed, tiltWeight, isShoe)
  const idxArr  = new Uint16Array(TOTAL_INDICES);

  let ptr = 0;
  for (let r = 0; r < MAX_RIBBONS; r++) {
    const base = r * VERTS_PER_RIBBON;
    const localIdx = r % RIBBONS_PER_EMITTER;
    const seed = ((r * 0.6180339887) % 1.0);
    const isShoe = localIdx > 0 ? 1.0 : 0.0;
    // Sneakers hug the asphalt like NFS Unbound tire paint-slashes (22% cam tilt);
    // Quills body stream tilts gently (44% cam tilt) to frame Sonic's silhouette in 3D!
    const tiltWeight = isShoe > 0.5 ? 0.22 : 0.44;
    for (let k = 0; k < SEGMENTS - 1; k++) {
      const v0 = base + k * 2;
      const v1 = v0 + 1;
      const v2 = v0 + 2;
      const v3 = v0 + 3;
      idxArr[ptr++] = v0; idxArr[ptr++] = v2; idxArr[ptr++] = v1;
      idxArr[ptr++] = v1; idxArr[ptr++] = v2; idxArr[ptr++] = v3;
    }
    for (let k = 0; k < SEGMENTS; k++) {
      const vi0 = base + k * 2;
      const vi1 = vi0 + 1;
      posArr[vi0 * 3 + 1] = -200;
      posArr[vi1 * 3 + 1] = -200;
      tanArr[vi0 * 3 + 2] = 1;
      tanArr[vi1 * 3 + 2] = 1;
      metaArr[vi0 * 4] = -1;
      metaArr[vi1 * 4] =  1;
      metaArr[vi0 * 4 + 1] = k / (SEGMENTS - 1);
      metaArr[vi1 * 4 + 1] = k / (SEGMENTS - 1);
      flowArr[vi0 * 4 + 1] = seed;
      flowArr[vi1 * 4 + 1] = seed;
      flowArr[vi0 * 4 + 2] = tiltWeight;
      flowArr[vi1 * 4 + 2] = tiltWeight;
      flowArr[vi0 * 4 + 3] = isShoe;
      flowArr[vi1 * 4 + 3] = isShoe;
    }
  }

  const geo = new T.BufferGeometry();
  const posAttr  = new T.BufferAttribute(posArr, 3);
  const tanAttr  = new T.BufferAttribute(tanArr, 3);
  const metaAttr = new T.BufferAttribute(metaArr, 4);
  const flowAttr = new T.BufferAttribute(flowArr, 4);
  posAttr.setUsage(T.DynamicDrawUsage);
  tanAttr.setUsage(T.DynamicDrawUsage);
  metaAttr.setUsage(T.DynamicDrawUsage);
  flowAttr.setUsage(T.DynamicDrawUsage);
  geo.setAttribute('position', posAttr);
  geo.setAttribute('aTrailTan', tanAttr);
  geo.setAttribute('aTrailMeta', metaAttr);
  geo.setAttribute('aTrailFlow', flowAttr);
  geo.setIndex(new T.BufferAttribute(idxArr, 1));

  const uNightDim = uniform(0.0);

  const mat = new T.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
    blending: T.NormalBlending,
    fog: false,
    toneMapped: true,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2
  });
  mat.userData = { notLamp: true, noDedup: true, dynamicMaterial: true, isGpuParticles: true };

  // Flip-free trajectory ribbon with sleek ground-hugging tilt (zero `+` cardboard cross, zero chase-cam twist!)
  mat.positionNode = Fn(() => {
    const lp   = positionLocal;
    const tan  = attribute('aTrailTan', 'vec3');
    const meta = attribute('aTrailMeta', 'vec4'); // (side, u, halfW, alpha)
    const flow = attribute('aTrailFlow', 'vec4'); // (arcDist, seed, tiltWeight, isShoe)

    const horizRaw = cross(vec3(0.0, 1.0, 0.0), tan);
    const horizDir = horizRaw.div(max(length(horizRaw), 0.0001));

    const toCam    = normalize(cameraPosition.sub(lp));
    const camRaw   = cross(toCam, tan);
    const camLen   = length(camRaw);
    const camUnit  = camRaw.div(max(camLen, 0.0001));
    const align    = mix(float(-1.0), float(1.0), step(0.0, dot(camUnit, horizDir)));
    const camSafe  = camUnit.mul(align);
    const camValid = smoothstep(0.10, 0.38, camLen);

    const blended  = mix(horizDir, camSafe, flow.z.mul(camValid));
    const sideDir  = blended.div(max(length(blended), 0.0001));
    return lp.add(sideDir.mul(meta.x.mul(meta.z)));
  })();

  // NFS Unbound × Sonic Street-Art Cel-Paint Slash Shader (3-Tier Hard-Cut Graphic Blades!)
  const _trailOut = Fn(() => {
    const meta   = attribute('aTrailMeta', 'vec4'); // (side -1..+1, u 0..1, halfW, alpha)
    const flow   = attribute('aTrailFlow', 'vec4'); // (worldArcDist, seed, tiltWeight, isShoe)
    const v      = meta.x;
    const u      = meta.y;
    const arc    = flow.x;
    const seed   = flow.y;
    const isShoe = flow.w;

    // -------------------------------------------------------------------------
    // ULTRA-STRETCHED ANISOTROPIC PAINT-SLASH FIELDS (~20:1 needle ratio!)
    // Stationary in world space (`arc`), ZERO soft round clouds/smoke spots!
    // -------------------------------------------------------------------------
    const slashBroad  = tslFbm3(vec2(arc.mul(0.22).add(seed.mul(13.7)), v.mul(4.80).add(seed.mul(7.3))));
    const slashSharp  = tslNoise2(vec2(arc.mul(0.36).add(seed.mul(23.1)), v.mul(10.50).add(seed.mul(11.9))));
    const slashNeedle = tslNoise2(vec2(arc.mul(0.55).add(seed.mul(31.7)), v.mul(18.50).add(seed.mul(5.1))));

    // Slight aerodynamic shear so slashes cut like tilted paint strokes (NFS Unbound look!)
    const fieldMain  = slashBroad.mul(0.58).add(slashSharp.mul(0.42));
    const fieldBlade = slashSharp.mul(0.45).add(slashNeedle.mul(0.55));

    // Radial containment (dense graphic strokes in center, splitting into sharp side spears near edges)
    const radialCore = clamp(float(1.0).sub(abs(v)), 0.0, 1.0);
    const radialEnv  = pow(clamp(radialCore, 0.0001, 1.0), 0.75);
    const uCurve     = pow(clamp(u, 0.0001, 1.0), 0.85);

    // -------------------------------------------------------------------------
    // 3 HARD-EDGE CEL-CUT LAYERS (Razor-sharp 0.035–0.045 transitions!)
    //   1. Ink Shadow Layer: widest dark graphic silhouette -> huge contrast in Daylight!
    //   2. Hero Paint Layer: vivid Sonic Blue (quills) / Racing Crimson-Magenta (red shoes!)
    //   3. Razor Blade Layer: crisp blazing needle streaks cutting through the center!
    // -------------------------------------------------------------------------
    const shapeMain  = fieldMain.mul(float(0.38).add(radialEnv.mul(0.74)));
    const shapeBlade = fieldBlade.mul(float(0.26).add(radialEnv.mul(0.84)));

    // Progressive spear-erosion along trail length: broad solid paint slashes near Sonic ->
    // split cleanly into long razor-thin paint needles toward tail!
    const tInk   = mix(float(0.22), float(0.82), uCurve);
    const tHero  = mix(float(0.30), float(0.87), uCurve);
    const tBlade = mix(float(0.48), float(0.92), uCurve);

    const maskInk   = smoothstep(tInk,   tInk.add(0.042),   shapeMain);
    const maskHero  = smoothstep(tHero,  tHero.add(0.036),  shapeMain);
    const maskBlade = smoothstep(tBlade, tBlade.add(0.028), shapeBlade).mul(float(1.0).sub(smoothstep(0.72, 1.0, u)));

    // Swept chevron leading edge tucked cleanly behind Sonic's shoes & torso
    const uLead    = abs(v).mul(0.07);
    const headCut  = smoothstep(uLead, uLead.add(0.025), u);
    const tailFade = float(1.0).sub(smoothstep(0.82, 1.0, u));

    // -------------------------------------------------------------------------
    // SIGNATURE ORIGINAL SONIC DUAL-PALETTE (ACES Linear RGB calibrated!)
    //   • Body / Quills: Midnight Comic Ink -> Electric Sonic Cobalt -> Neon Sky Cyan -> Ice-White Blades
    //   • Twin Red Sneakers: Deep Wine-Black Ink -> Vivid NFS Crimson-Magenta -> Hot Electric Pink-White Blades!
    // -------------------------------------------------------------------------
    const quillInk   = vec3(0.015, 0.035, 0.16); // Deep comic midnight-blue ink
    const quillMid   = vec3(0.02,  0.22,  0.95); // Vivid Sonic electric royal blue
    const quillHero  = vec3(0.05,  0.72,  1.05); // Bold graphic sky-cyan paint slash
    const quillBlade = vec3(0.92,  1.05,  1.15); // Crisp ice-white razor blade

    const shoeInk    = vec3(0.07,  0.008, 0.05); // Deep street-art purple-black ink (exact NFS Unbound contrast!)
    const shoeMid    = vec3(0.76,  0.02,  0.22); // Racing Sonic crimson paint
    const shoeHero   = vec3(1.12,  0.04,  0.48); // Electric hot magenta-pink slash (matching NFS Unbound energy!)
    const shoeBlade  = vec3(1.20,  0.65,  0.88); // Blazing pink-white speed needle

    // Graphic 2-tone cel shift along the hero paint slash (vivid near Sonic -> deeper racing tone toward tail)
    const heroTone   = smoothstep(0.18, 0.72, shapeMain.sub(u.mul(0.22)));
    const quillPaint = mix(quillMid, quillHero, heroTone);
    const shoePaint  = mix(shoeMid,  shoeHero,  heroTone);

    const inkCol   = mix(quillInk,   shoeInk,   isShoe);
    const heroCol  = mix(quillPaint, shoePaint, isShoe);
    const bladeCol = mix(quillBlade, shoeBlade, isShoe);

    // Composite hard graphic layers cleanly: Ink Base -> Hero Paint -> Razor Highlight Blades
    let col = mix(inkCol, heroCol, maskHero);
    col     = mix(col, bladeCol, maskBlade);

    // At night, give the hero & blade slashes an extra crisp street-neon lift while keeping dark ink clean
    const nightBoost = mix(float(1.0), float(1.22), max(maskHero, maskBlade));
    col = mix(col, col.mul(nightBoost), uNightDim);

    // Clean crisp graphic opacity: semi-opaque ink base (0.68) + solid vivid paint slashes (0.94) + blazing blades (1.0)
    const layerOpacity = max(maskInk.mul(0.68), max(maskHero.mul(0.94), maskBlade));
    const alpha = clamp(layerOpacity.mul(headCut).mul(tailFade).mul(meta.w), 0.0, 0.96);
    return vec4(col, alpha);
  })();

  mat.colorNode = _trailOut.xyz;
  mat.opacityNode = _trailOut.w;

  const mesh = new T.Mesh(geo, mat);
  mesh.name = 'sonic-blue-afterimage-mesh';
  mesh.userData.keepInArrivalZone = true;
  mesh.userData.notLamp = true;
  mesh.userData.studioPassThrough = true;
  mesh.userData.isGpuParticles = true;
  mesh.frustumCulled = false;
  mesh.raycast = () => {};
  mesh.renderOrder = 5;
  root.add(mesh);

  // =========================================================================
  // PER-EMITTER CONTINUOUS TRACK STATE (ZERO GC)
  // =========================================================================
  function makeTrack() {
    return {
      initialized: false,
      arcDist: 0,
      nodes: Array.from({ length: SEGMENTS }, () => ({
        x: 0, y: -200, z: 0, age: 99, strength: 0, flare: 0, arc: 0
      }))
    };
  }

  const slots = Array.from({ length: MAX_EMITTERS }, (_, idx) => ({
    idx,
    token: null,
    lastTouch: 0,
    prevYaw: null,
    smoothTurn: 0,
    tracks: Array.from({ length: RIBBONS_PER_EMITTER }, makeTrack),
    dirty: false
  }));

  function clearRibbon(ribbonIdx) {
    const base = ribbonIdx * VERTS_PER_RIBBON;
    for (let k = 0; k < SEGMENTS; k++) {
      const vi0 = base + k * 2;
      const vi1 = vi0 + 1;
      posArr[vi0 * 3 + 1] = -200;
      posArr[vi1 * 3 + 1] = -200;
      metaArr[vi0 * 4 + 2] = 0;
      metaArr[vi1 * 4 + 2] = 0;
      metaArr[vi0 * 4 + 3] = 0;
      metaArr[vi1 * 4 + 3] = 0;
    }
  }

  function getSlot(token) {
    for (const sl of slots) if (sl.token === token) return sl;
    for (const sl of slots) {
      if (!sl.token) {
        sl.token = token;
        return sl;
      }
    }
    let oldest = slots[0];
    for (const sl of slots) if (sl.lastTouch < oldest.lastTouch) oldest = sl;
    oldest.token = token;
    oldest.prevYaw = null;
    oldest.smoothTurn = 0;
    for (let r = 0; r < RIBBONS_PER_EMITTER; r++) {
      oldest.tracks[r].initialized = false;
      clearRibbon(oldest.idx * RIBBONS_PER_EMITTER + r);
    }
    return oldest;
  }

  let clock = 0;
  let needsUpload = false;

  // Dramatic NFS Unbound paint-slash proportions:
  //   • 0: Sonic Electric-Blue + Midnight-Ink dorsal slash stream (`~6.8m` full sprint, bold flare on turns!)
  //   • 1 & 2: Twin Red-Sneaker Crimson-Magenta + Ink asphalt slashes hugging the ground (`y = 0.06m`, `~5.8m`!)
  const RIBBON_SPECS = [
    // 0: Hero dorsal/quills Electric-Blue cel-paint slashes
    { lat:  0.00, yOff: 0.46, back:  0.02, startW: 0.22, midW: 0.46, tailW: 0.34, turnW: 0.28, riseBase: 0.03, riseTail: 0.06, stepSpacing: 0.20, maxAge: 0.92 },
    // 1: Left red-sneaker Racing Crimson-Magenta paint slash hugging road/grass
    { lat:  0.16, yOff: 0.06, back:  0.04, startW: 0.14, midW: 0.34, tailW: 0.24, turnW: 0.24, riseBase: 0.01, riseTail: 0.02, stepSpacing: 0.18, maxAge: 0.82 },
    // 2: Right red-sneaker Racing Crimson-Magenta paint slash hugging road/grass
    { lat: -0.16, yOff: 0.06, back:  0.04, startW: 0.14, midW: 0.34, tailW: 0.24, turnW: 0.24, riseBase: 0.01, riseTail: 0.02, stepSpacing: 0.18, maxAge: 0.82 }
  ];

  function emit(token, dt, { active, x, y, z, yaw, speed = 0, intensity = 1.0 }) {
    const sl = getSlot(token);
    sl.lastTouch = clock;
    const clampDt = Math.min(Math.max(dt || 0, 0), 0.05);
    const fx = Math.sin(yaw), fz = Math.cos(yaw);
    const rx = fz, rz = -fx;

    let yawRate = 0;
    if (sl.prevYaw !== null && clampDt > 1e-4) {
      let dy = yaw - sl.prevYaw;
      while (dy > Math.PI) dy -= Math.PI * 2;
      while (dy < -Math.PI) dy += Math.PI * 2;
      yawRate = Math.abs(dy) / clampDt;
    }
    sl.prevYaw = yaw;
    const rawTurn = T.MathUtils.clamp(yawRate * 0.50, 0, 1);
    sl.smoothTurn += (rawTurn - sl.smoothTurn) * Math.min(1, clampDt * 9.0);
    const turnBoost = sl.smoothTurn;

    const moving = active && speed >= 2.0;
    const speedNorm = T.MathUtils.clamp((speed - 2.0) / 7.5, 0, 1);
    const rawStrength = moving
      ? T.MathUtils.clamp(0.68 + speedNorm * 0.32 + turnBoost * 0.20, 0, 1.0) * intensity
      : 0;

    let anyAlive = false;
    for (let r = 0; r < RIBBONS_PER_EMITTER; r++) {
      const tr = sl.tracks[r];
      const sp = RIBBON_SPECS[r];
      const nodes = tr.nodes;
      const wx = x - fx * sp.back + rx * sp.lat;
      const wy = y + sp.yOff;
      const wz = z - fz * sp.back + rz * sp.lat;

      const jumpDist = tr.initialized ? Math.hypot(wx - nodes[0].x, wz - nodes[0].z) : 999;
      if (!tr.initialized || jumpDist > 4.5) {
        if (!moving && !tr.initialized) continue;
        for (let k = 0; k < SEGMENTS; k++) {
          nodes[k].x = wx; nodes[k].y = wy; nodes[k].z = wz;
          nodes[k].age = sp.maxAge;
          nodes[k].strength = 0;
          nodes[k].flare = 0;
          nodes[k].arc = tr.arcDist;
        }
        tr.initialized = true;
      }

      for (let k = 1; k < SEGMENTS; k++) {
        const nd = nodes[k];
        nd.age += clampDt;
        nd.y += (sp.riseBase + (k / SEGMENTS) * sp.riseTail) * clampDt;
      }

      const headGap = Math.hypot(wx - nodes[1].x, wz - nodes[1].z);
      if (moving && headGap >= sp.stepSpacing) {
        tr.arcDist += headGap;
        for (let k = SEGMENTS - 1; k >= 2; k--) {
          const dst = nodes[k], src = nodes[k - 1];
          dst.x = src.x; dst.y = src.y; dst.z = src.z;
          dst.age = src.age;
          dst.strength = src.strength;
          dst.flare = src.flare;
          dst.arc = src.arc;
        }
        nodes[1].x = nodes[0].x;
        nodes[1].y = nodes[0].y;
        nodes[1].z = nodes[0].z;
        nodes[1].age = 0;
        nodes[1].strength = rawStrength;
        nodes[1].flare = turnBoost;
        nodes[1].arc = tr.arcDist - headGap;
      }

      nodes[0].x = wx; nodes[0].y = wy; nodes[0].z = wz;
      nodes[0].age = moving ? 0 : (nodes[0].age + clampDt);
      nodes[0].strength = moving ? rawStrength : Math.max(0, nodes[0].strength - clampDt * 3.0);
      nodes[0].flare = turnBoost;
      nodes[0].arc = tr.arcDist + headGap;

      const ribbonIdx = sl.idx * RIBBONS_PER_EMITTER + r;
      const base = ribbonIdx * VERTS_PER_RIBBON;
      let ribbonAlive = false;

      for (let k = 0; k < SEGMENTS; k++) {
        const nd = nodes[k];
        const u = k / (SEGMENTS - 1);
        const life = T.MathUtils.clamp(1.0 - nd.age / sp.maxAge, 0, 1);
        const alpha = nd.strength * life;
        if (alpha > 0.005) ribbonAlive = true;

        // Swept NFS Unbound flare: tight at shoe/spine -> bold slash fan behind -> sleek tapering spears at tail!
        const wBase = u < 0.25
          ? T.MathUtils.lerp(sp.startW, sp.midW, u / 0.25)
          : T.MathUtils.lerp(sp.midW, sp.tailW, (u - 0.25) / 0.75);
        const halfW = alpha > 0.005 ? (wBase + Math.pow(u, 0.65) * nd.flare * sp.turnW) : 0;

        let dtx, dty, dtz;
        if (k === 0) {
          dtx = nodes[0].x - nodes[1].x; dty = nodes[0].y - nodes[1].y; dtz = nodes[0].z - nodes[1].z;
        } else if (k === SEGMENTS - 1) {
          dtx = nodes[k - 1].x - nodes[k].x; dty = nodes[k - 1].y - nodes[k].y; dtz = nodes[k - 1].z - nodes[k].z;
        } else {
          dtx = nodes[k - 1].x - nodes[k + 1].x; dty = nodes[k - 1].y - nodes[k + 1].y; dtz = nodes[k - 1].z - nodes[k + 1].z;
        }
        const tl = Math.hypot(dtx, dty, dtz);
        if (tl > 1e-4) {
          dtx /= tl; dty /= tl; dtz /= tl;
        } else {
          dtx = fx; dty = 0; dtz = fz;
        }

        const vi0 = base + k * 2;
        const vi1 = vi0 + 1;
        const p0 = vi0 * 3, p1 = vi1 * 3;
        posArr[p0]     = nd.x; posArr[p0 + 1] = nd.y; posArr[p0 + 2] = nd.z;
        posArr[p1]     = nd.x; posArr[p1 + 1] = nd.y; posArr[p1 + 2] = nd.z;
        tanArr[p0]     = dtx;  tanArr[p0 + 1] = dty;  tanArr[p0 + 2] = dtz;
        tanArr[p1]     = dtx;  tanArr[p1 + 1] = dty;  tanArr[p1 + 2] = dtz;

        const m0 = vi0 * 4, m1 = vi1 * 4;
        metaArr[m0 + 2] = halfW; metaArr[m0 + 3] = alpha;
        metaArr[m1 + 2] = halfW; metaArr[m1 + 3] = alpha;

        flowArr[vi0 * 4] = nd.arc;
        flowArr[vi1 * 4] = nd.arc;
      }

      if (!ribbonAlive && !moving) {
        tr.initialized = false;
        clearRibbon(ribbonIdx);
      } else {
        anyAlive = true;
      }
      needsUpload = true;
    }
    sl.dirty = anyAlive;
  }

  function update(dt, _viewCam = null, nightAmount = null) {
    clock += Math.min(Math.max(dt || 0, 0), 0.05);
    if (typeof nightAmount === 'number') {
      uNightDim.value = T.MathUtils.smoothstep(nightAmount, 0.28, 0.80);
    }
    if (!needsUpload) return;
    posAttr.needsUpdate = true;
    tanAttr.needsUpdate = true;
    metaAttr.needsUpdate = true;
    flowAttr.needsUpdate = true;
    needsUpload = false;
  }

  function clear() {
    for (const sl of slots) {
      sl.dirty = false;
      sl.prevYaw = null;
      sl.smoothTurn = 0;
      for (let r = 0; r < RIBBONS_PER_EMITTER; r++) {
        sl.tracks[r].initialized = false;
        clearRibbon(sl.idx * RIBBONS_PER_EMITTER + r);
      }
    }
    posAttr.needsUpdate = true;
    tanAttr.needsUpdate = true;
    metaAttr.needsUpdate = true;
    flowAttr.needsUpdate = true;
    needsUpload = false;
  }

  return { root, emit, update, clear };
}
