/**
 * day-night.js
 * Day and night for the campus. One number, `k` (0 = day, 1 = night), drives the sky, fog, sun and
 * sky light, and what switches on after dark: lamp heads, a pool of light on the ground and a halo
 * at every lamp, and warm windows. Day values are whatever main.js set from campus-palette.json,
 * so k = 0 is exactly the daylight scene.
 */
import * as T from 'three';
import {createLampHaloMaterialTSL, createNightClusteredLightsManager} from './tsl-shaders/tsl-night-cutaway.js';
import {ghibliWindTSL} from './tsl-shaders/tsl-nature.js';

const STORE_KEY = 'anphim.world.dayNight';
const HOUR_STORE_KEY = 'anphim.world.timeHour';
const MODES = ['day', 'sunset', 'night', 'custom', 'auto'];
const PRESET_HOURS = { day: 14.5, sunset: 17.67, night: 21.0 }; // 14:30 Day, 17:40 Golden Hour, 21:00 Night
const TRANSITION_MS = 1450;
const RESCAN_MS = 8000;        // rescan only when night/sunset starts or scene children change
const AUTO_CHECK_MS = 30000;

// Exact default afternoon sun vector matching main.js CINEMATIC_SUN_DIR (-135, 88, 102)
const _CIN_REF = new T.Vector3(-135, 88, 102).normalize();
const _CIN_AZ = Math.atan2(_CIN_REF.z, _CIN_REF.x);
const _CIN_EL = Math.asin(_CIN_REF.y);
// Continuous sun trajectory keyframes [hour, azimuthRad, elevationRad]
// Sweeps smoothly from inland morning -> exact CINEMATIC_SUN_DIR at 14:30 -> low setting sun over the OPEN SEA (+X, +Z)!
const SUN_ARC_KEYS = [
  [8.0,   3.55,    0.40],   // 08:00 Morning (North-West inland, ~23 deg)
  [11.5,  2.95,    0.92],   // 11:30 High Noon (overhead, ~53 deg, crisp short shadows)
  [14.5,  _CIN_AZ, _CIN_EL],// 14:30 Afternoon Default (EXACT CINEMATIC_SUN_DIR!)
  [16.25, 1.50,    0.26],   // 16:15 Late Afternoon swinging over coastline toward the sea (~15 deg)
  [17.67, 0.72,    0.082],  // 17:40 Golden Hour Sunset LOW OVER THE OPEN SEA (+X, +Z, ~4.7 deg — 50% lower!)
  [18.75, 0.56,    0.028],  // 18:45 Twilight Sun kissing the sea horizon (~1.6 deg)
  [19.5,  _CIN_AZ, 0.42]    // 19:30+ Moonlit Night (elevated soft moonlight, zero grazing acne)
];

// Golden Hour palette (warm sunlit orange-gold directional sun + soft rose-lavender sky fill)
const GOLDEN = {
  sky: '#f39860',
  zenith: '#344078',
  sun: '#ff9644',
  hemiSky: '#d49ab8',
  hemiGround: '#6c5338'
};

// Deep midnight sky paired with readable moonlit environment so nothing crushes to black while lamps pop!
const NIGHT = {
  sky: '#081024', skyDusk: '#d88b62',
  sun: '#94b5f5', sunDusk: '#ff9652', sunIntensity: 0.78,
  hemiSky: '#5c7dc2', hemiGround: '#1e2c48', hemiIntensity: 0.56,
  window: '#ffc56e', windowIntensity: 1.05,
  lamp: '#ffd596', lampIntensity: 3.2,
  pool: '#ffb866', poolOpacity: 0.42, haloOpacity: 0.36
};

const LAMP_NAME = /(^|[^a-z])lamp([^a-z]|$)/i;

const smooth = t => t * t * (3 - 2 * t);
const through = (out, a, mid, b, k) => k < 0.5 ? out.lerpColors(a, mid, k * 2) : out.lerpColors(mid, b, k * 2 - 1);

function computeSunDirForHour(hour, out) {
  const h = T.MathUtils.clamp(hour, 8.0, 23.0);
  if (Math.abs(h - 14.5) < 0.002) {
    return out.copy(_CIN_REF);
  }
  let az = SUN_ARC_KEYS[SUN_ARC_KEYS.length - 1][1];
  let el = SUN_ARC_KEYS[SUN_ARC_KEYS.length - 1][2];
  for (let i = 0; i < SUN_ARC_KEYS.length - 1; i++) {
    const a = SUN_ARC_KEYS[i];
    const b = SUN_ARC_KEYS[i + 1];
    if (h >= a[0] && h <= b[0]) {
      const t = smooth((h - a[0]) / Math.max(1e-4, b[0] - a[0]));
      az = T.MathUtils.lerp(a[1], b[1], t);
      el = T.MathUtils.lerp(a[2], b[2], t);
      break;
    }
  }
  const cosEl = Math.cos(el);
  return out.set(Math.cos(az) * cosEl, Math.sin(el), Math.sin(az) * cosEl).normalize();
}

function computeGoldenForHour(hour) {
  if (hour <= 15.70 || hour >= 19.05) return 0;
  if (hour < 17.35) return smooth((hour - 15.70) / (17.35 - 15.70));
  if (hour <= 17.85) return 1;
  return 1 - smooth((hour - 17.85) / (19.05 - 17.85));
}

function computeNightForHour(hour) {
  if (hour <= 17.55) return 0;
  if (hour >= 19.20) return 1;
  return smooth((hour - 17.55) / (19.20 - 17.55));
}

function detectPresetForHour(hour) {
  if (Math.abs(hour - PRESET_HOURS.day) <= 0.12) return 'day';
  if (Math.abs(hour - PRESET_HOURS.sunset) <= 0.18) return 'sunset';
  if (Math.abs(hour - PRESET_HOURS.night) <= 0.25) return 'night';
  return 'custom';
}

function glowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d'), r = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  r.addColorStop(0, 'rgba(255,255,255,1)');
  r.addColorStop(0.35, 'rgba(255,255,255,0.42)');
  r.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = r;
  g.fillRect(0, 0, 128, 128);
  const t = new T.CanvasTexture(c);
  t.colorSpace = T.SRGBColorSpace;
  return t;
}

/**
 * @param {object} o
 * @param {T.Scene} o.scene
 * @param {T.DirectionalLight} o.sun
 * @param {T.HemisphereLight} o.hemi
 * @param {object} o.palette        campus-palette.json (glass colours)
 * @param {(x: number, z: number) => number} o.groundHeight
 * @param {() => void} [o.onChange]  mode or day/night changed
 */
export function createDayNight({scene, sun, hemi, palette, groundHeight, windowGlow, skyDomeUniforms, studioLights = null, updateStudioLights = null, onChange, onSunChange = null, webgpuClusteredLights = false}) {
  const C = v => new T.Color(v);
  // The animator takes the background and fog off the scene while it draws a room, so hold the objects themselves.
  const background = scene.background, fog = scene.fog;
  const day = {
    sky: background.clone(), sun: sun.color.clone(), sunIntensity: sun.intensity,
    hemiSky: hemi.color.clone(), hemiGround: hemi.groundColor.clone(), hemiIntensity: hemi.intensity,
    zenith: C('#5fa6dc'), envIntensity: scene.environmentIntensity ?? 0.34
  };
  const goldenPal = {
    sky: C(GOLDEN.sky), zenith: C(GOLDEN.zenith),
    sun: C(GOLDEN.sun), hemiSky: C(GOLDEN.hemiSky), hemiGround: C(GOLDEN.hemiGround)
  };
  const night = {
    sky: C(NIGHT.sky), skyDusk: C(NIGHT.skyDusk),
    zenith: C('#040814'), zenithDusk: C('#4a3966'),
    sun: C(NIGHT.sun), sunDusk: C(NIGHT.sunDusk), hemiSky: C(NIGHT.hemiSky), hemiGround: C(NIGHT.hemiGround)
  };
  const glassColors = [palette.colors.referenceGlass, palette.colors.glass].filter(Boolean).map(C);
  const windowColor = C(NIGHT.window), lampColor = C(NIGHT.lamp), poolColor = C(NIGHT.pool), sky = new T.Color();
  const _tmpColA = new T.Color();
  const _tmpColB = new T.Color();
  const sunDir = _CIN_REF.clone();

  const clockHour = () => {
    const d = new Date();
    const raw = d.getHours() + d.getMinutes() / 60;
    if (raw < 6.0) return PRESET_HOURS.night;
    return T.MathUtils.clamp(raw, 8.0, 23.0);
  };

  const url = new URLSearchParams(location.search).get('time');
  const urlNum = url != null && url !== '' && Number.isFinite(Number(url)) ? Number(url) : null;
  const savedMode = localStorage.getItem(STORE_KEY);
  const savedHourRaw = Number(localStorage.getItem(HOUR_STORE_KEY));
  let mode = (urlNum != null)
    ? detectPresetForHour(T.MathUtils.clamp(urlNum, 8.0, 23.0))
    : MODES.includes(url) ? url
    : MODES.includes(savedMode) ? savedMode
    : 'day';

  const initialHour = () => {
    if (urlNum != null) return T.MathUtils.clamp(urlNum, 8.0, 23.0);
    if (mode === 'auto') return clockHour();
    if (mode === 'custom' && Number.isFinite(savedHourRaw)) return T.MathUtils.clamp(savedHourRaw, 8.0, 23.0);
    return PRESET_HOURS[mode] ?? PRESET_HOURS.day;
  };

  let hour = initialHour();
  let fromHour = hour, toHour = hour;
  let k = computeNightForHour(hour);
  let golden = computeGoldenForHour(hour);
  let startedAt = 0, lastScan = -Infinity, lastAuto = 0, lampKey = '', lastSceneChildren = -1;
  let wasMoving = false;
  const lit = new Map(); // material -> {kind: 'lamp' | 'window', emissive, intensity} as it was by day

  const texture = glowTexture();
  const group = new T.Group();
  group.name = 'night-lights';
  group.visible = false;
  scene.add(group);
  const poolMaterial = new T.MeshBasicNodeMaterial({map: texture, color: poolColor, transparent: true, opacity: 0, blending: T.AdditiveBlending, depthWrite: false, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4});
  // Halo: TSL camera-facing billboard quad scaled in world units via aHaloPosScale attribute
  const haloMaterial = createLampHaloMaterialTSL(texture, lampColor);
  const clusteredLights = createNightClusteredLightsManager(scene, { maxLights: 220 });
  clusteredLights.setWebGPUSupported(webgpuClusteredLights);
  const poolGeometry = new T.PlaneGeometry(2, 2).rotateX(-Math.PI / 2);
  let pools = null, halos = null;

  // A lamp head is an opaque warm-white lantern mesh (NEVER flowers, foliage alphaTest cards, or textured signs!).
  const isLamp = m => {
    if (m.userData?.notLamp) return false;
    if (m.userData?.nightLamp) return true;
    if (m.emissiveMap || (m.alphaTest ?? 0) > 0) return false;
    const e = m.emissive.getHex();
    return m.emissiveIntensity > 0 && m.color.getHex() >> 16 > 230 && e >> 16 > 230 && (e >> 8 & 255) > 190 && (e & 255) > 100;
  };
  const isGlass = m => m.metalness > 0.05 && glassColors.some(c => Math.abs(c.r - m.color.r) + Math.abs(c.g - m.color.g) + Math.abs(c.b - m.color.b) < 0.03);

  function addLights(heads) {
    const key = heads.length + ':' + heads.reduce((s, {p}) => s + p.x * 3 + p.y * 5 + p.z * 7, 0).toFixed(1);
    if (key === lampKey) return;
    lampKey = key;
    for (const mesh of [pools, halos]) if (mesh) { group.remove(mesh); mesh.geometry?.dispose?.(); mesh.dispose?.(); }
    pools = halos = null;
    if (!heads.length) { clusteredLights.rebuildFromLampHeads([]); return; }

    // Build ONE merged terrain-draped 4x4 grid mesh for all light pools (1 draw call!) so pools hug K87K snow slopes,
    // Film Studio hills, and raised Campus stone walkways seamlessly with ZERO flat-plane clipping.
    const SEG = 4, VPR = SEG + 1, VERTS_PER_POOL = VPR * VPR, INDS_PER_POOL = SEG * SEG * 6;
    const pos = new Float32Array(heads.length * VERTS_PER_POOL * 3);
    const uvs = new Float32Array(heads.length * VERTS_PER_POOL * 2);
    const idx = new Uint32Array(heads.length * INDS_PER_POOL);
    const haloGeo = new T.PlaneGeometry(1, 1);
    const haloPosScale = new Float32Array(heads.length * 4);
    const haloAttr = new T.InstancedBufferAttribute(haloPosScale, 4);
    haloGeo.setAttribute('aHaloPosScale', haloAttr);
    halos = new T.InstancedMesh(haloGeo, haloMaterial, heads.length);
    const m = new T.Matrix4();

    heads.forEach(({p, tall}, i) => {
      const centerG = groundHeight(p.x, p.z);
      const onDeckOrBridge = (p.y - centerG) > 4.6;
      const nearWater = centerG < 0.35;
      // Slightly tighter pool on bridges/shorelines so light doesn't spill off bridge edges into open air
      const radius = T.MathUtils.clamp(tall * 2.05, 3.2, 7.2) * (onDeckOrBridge ? 0.58 : nearWater ? 0.72 : 1.0);
      // Subtle optical bloom halo strictly around the bulb head (NOT a giant fake ball!)
      const halo = T.MathUtils.clamp(tall * 0.44, 0.72, 1.45);
      const baseFootY = p.y - tall + 0.18;

      const vBase = i * VERTS_PER_POOL;
      for (let rz = 0; rz <= SEG; rz++) {
        const vzNorm = rz / SEG;
        const wz = p.z + (vzNorm * 2 - 1) * radius;
        for (let rx = 0; rx <= SEG; rx++) {
          const vxNorm = rx / SEG;
          const wx = p.x + (vxNorm * 2 - 1) * radius;
          const vi = vBase + rz * VPR + rx;
          let wy;
          if (onDeckOrBridge) {
            wy = baseFootY;
          } else {
            const g = groundHeight(wx, wz);
            // Clamp wild cliff/water drops so pools stay smooth near bridge abutments & curbs
            wy = Math.max(g, centerG - 1.2) + 0.16;
          }
          pos[vi * 3] = wx;
          pos[vi * 3 + 1] = wy;
          pos[vi * 3 + 2] = wz;
          uvs[vi * 2] = vxNorm;
          uvs[vi * 2 + 1] = vzNorm;
        }
      }
      let iOff = i * INDS_PER_POOL;
      for (let rz = 0; rz < SEG; rz++) {
        for (let rx = 0; rx < SEG; rx++) {
          const a = vBase + rz * VPR + rx;
          const b = a + 1;
          const c = a + VPR;
          const d = c + 1;
          idx[iOff++] = a; idx[iOff++] = c; idx[iOff++] = b;
          idx[iOff++] = b; idx[iOff++] = c; idx[iOff++] = d;
        }
      }
      halos.setMatrixAt(i, m.makeScale(halo, halo, halo).setPosition(p.x, p.y, p.z));
      haloAttr.setXYZW(i, p.x, p.y, p.z, halo);
    });
    haloAttr.needsUpdate = true;
    clusteredLights.rebuildFromLampHeads(heads);

    const drapedGeo = new T.BufferGeometry();
    drapedGeo.setAttribute('position', new T.BufferAttribute(pos, 3));
    drapedGeo.setAttribute('uv', new T.BufferAttribute(uvs, 2));
    drapedGeo.setIndex(new T.BufferAttribute(idx, 1));
    pools = new T.Mesh(drapedGeo, poolMaterial);

    for (const mesh of [pools, halos]) {
      mesh.frustumCulled = false;
      mesh.raycast = () => {};                 // never picked by the inspector or the editor
      mesh.userData.keepInArrivalZone = true;  // urban-planning-engine clears other meshes in front of the HQ
      mesh.renderOrder = mesh === pools ? 3 : 4;
      group.add(mesh);
    }
    pools.name = 'night-light-pools';
    halos.name = 'night-lamp-halos';
  }

  /** Finds lamp and window materials (and lamp positions) in the scene as it is now. */
  function scan() {
    const heads = [], named = [], p = new T.Vector3(), im = new T.Matrix4();
    // `top` is the lamp head in the mesh's own space; instances scaled to nothing are lamps the planner removed.
    const head = (o, top, list = heads) => {
      const add = matrix => {
        if (Math.abs(matrix.elements[0]) + Math.abs(matrix.elements[1]) + Math.abs(matrix.elements[2]) < 1e-6) return;
        const at = p.copy(top).applyMatrix4(matrix).clone(), ground = groundHeight(at.x, at.z);
        // A lamp on a plinth or a deck keeps its light near its own foot.
        list.push({p: at, tall: T.MathUtils.clamp(at.y - ground, 0.8, 4.2)});
      };
      o.updateWorldMatrix(true, false);
      if (o.isInstancedMesh) for (let i = 0; i < o.count; i++) { o.getMatrixAt(i, im); add(im.premultiply(o.matrixWorld)); }
      else add(o.matrixWorld);
    };
    const visit = o => {
      if (o === group || o.userData.interior || o.userData.isStudioLight || o.userData.notLamp || !o.visible) return;
      const m = o.isMesh && !Array.isArray(o.material) && (o.material.isMeshStandardMaterial || o.material.isMeshStandardNodeMaterial) ? o.material : null;
      if (m) {
        if (!lit.has(m)) {
          const kind = isLamp(m) ? 'lamp' : isGlass(m) ? 'window' : null;
          lit.set(m, kind && {kind, emissive: m.emissive.clone(), intensity: m.emissiveIntensity});
        }
        if (lit.get(m)?.kind === 'lamp') {
          // One mesh or instance per lamp head. Many heads merged into one mesh have no single place: they only glow.
          if (!o.geometry.boundingSphere) o.geometry.computeBoundingSphere();
          if (o.geometry.boundingSphere.radius < 1.5) head(o, o.geometry.boundingSphere.center);
        }
      }
      for (const c of o.children) visit(c);
    };
    visit(scene);
    // The pole and cap of a lantern carry "lamp" in their names too: one light per lamp.
    for (const n of named) if (!heads.some(h => Math.hypot(h.p.x - n.p.x, h.p.z - n.p.z) < 1)) heads.push(n);
    addLights(heads);
  }

  function apply(sunMeta = null) {
    k = computeNightForHour(hour);
    golden = computeGoldenForHour(hour);
    computeSunDirForHour(hour, sunDir);
    const e = smooth(k);

    // Sky horizon & zenith: Day -> Golden Hour -> Deep Starry Night
    _tmpColA.lerpColors(day.sky, goldenPal.sky, golden);
    sky.lerpColors(_tmpColA, night.sky, e);
    background.copy(sky);
    fog?.color.copy(sky);

    if (skyDomeUniforms) {
      skyDomeUniforms.uHorizon.value.copy(sky);
      _tmpColB.lerpColors(day.zenith, goldenPal.zenith, golden);
      skyDomeUniforms.uTop.value.lerpColors(_tmpColB, night.zenith, e);
      _tmpColA.lerpColors(day.sun, goldenPal.sun, golden);
      skyDomeUniforms.uSunColor.value.lerpColors(_tmpColA, night.sun, e);
      skyDomeUniforms.uSunDir.value.copy(sunDir);
      if (skyDomeUniforms.uGoldenHour) skyDomeUniforms.uGoldenHour.value = golden;
      if (skyDomeUniforms.uSunsetOffset) {
        skyDomeUniforms.uSunsetOffset.value = Math.atan2(sunDir.z, sunDir.x) / (Math.PI * 2);
      }
      skyDomeUniforms.uSunStrength.value = T.MathUtils.lerp(0.28, 0.08, e);
      const celestialAlpha = smooth(T.MathUtils.clamp((k - 0.18) / 0.68, 0, 1));
      skyDomeUniforms.setNightOpacity?.(celestialAlpha);
    }

    if (scene.environment) {
      const goldenEnv = T.MathUtils.lerp(day.envIntensity, day.envIntensity * 0.82, golden);
      scene.environmentIntensity = T.MathUtils.lerp(goldenEnv, 0.095, e);
    }
    if (ghibliWindTSL?.uNight) ghibliWindTSL.uNight.value = e;

    // Directional sun & hemisphere sky/ground bounce colors
    _tmpColA.lerpColors(day.sun, goldenPal.sun, golden);
    sun.color.lerpColors(_tmpColA, night.sun, e);
    _tmpColA.lerpColors(day.hemiSky, goldenPal.hemiSky, golden);
    hemi.color.lerpColors(_tmpColA, night.hemiSky, e);
    _tmpColA.lerpColors(day.hemiGround, goldenPal.hemiGround, golden);
    hemi.groundColor.lerpColors(_tmpColA, night.hemiGround, e);

    // Keep golden-hour directional sunlight punchy so long dramatic sunset shadows pop!
    const goldenSunI = day.sunIntensity * (1.0 + 0.14 * golden);
    const goldenHemiI = day.hemiIntensity * (1.0 - 0.14 * golden);
    sun.intensity = T.MathUtils.lerp(goldenSunI, NIGHT.sunIntensity, e);
    hemi.intensity = T.MathUtils.lerp(goldenHemiI, NIGHT.hemiIntensity, e);

    // Streetlamps & warm windows glow softly (~34%) during Golden Hour and ramp to 100% by Night!
    const nightLamp = smooth(T.MathUtils.clamp((k - 0.08) / 0.64, 0, 1));
    const on = Math.max(nightLamp, golden * 0.34);
    for (const [m, was] of lit) {
      if (!was) continue;
      if (was.kind === 'lamp') m.emissiveIntensity = was.intensity + on * NIGHT.lampIntensity;
      else {
        m.emissive.lerpColors(was.emissive, windowColor, on);
        m.emissiveIntensity = T.MathUtils.lerp(was.intensity, NIGHT.windowIntensity, on);
      }
    }
    windowGlow.value.copy(windowColor).multiplyScalar(on * NIGHT.windowIntensity);
    if (studioLights && typeof updateStudioLights === 'function') {
      updateStudioLights(studioLights, on);
    }
    clusteredLights.setNightFactor(on);
    // Removed all fake billboard halo balls & fake ground-decal light pools (100% real 3D emissive fixtures + real PointLights!)
    if (pools) pools.visible = false;
    if (halos) halos.visible = false;
    poolMaterial.opacity = 0.0;
    haloMaterial.uniforms.opacity.value = 0.0;
    group.visible = false;

    if (sunMeta) {
      onSunChange?.(sunDir, { ...sunMeta, hour, golden, nightAmount: k });
    }
  }

  function animateToHour(targetH, now = performance.now()) {
    const clamped = T.MathUtils.clamp(Number(targetH) || PRESET_HOURS.day, 8.0, 23.0);
    if (Math.abs(clamped - toHour) < 0.005) return;
    fromHour = hour;
    toHour = clamped;
    startedAt = now;
  }

  function setHour(nextH, { instant = true, dragging = false } = {}) {
    const clamped = T.MathUtils.clamp(Number(nextH) || PRESET_HOURS.day, 8.0, 23.0);
    mode = detectPresetForHour(clamped);
    try {
      localStorage.setItem(STORE_KEY, mode);
      localStorage.setItem(HOUR_STORE_KEY, clamped.toFixed(2));
    } catch {}
    if (instant) {
      hour = fromHour = toHour = clamped;
      wasMoving = false;
      apply({ dragging, animating: false, final: !dragging });
    } else {
      animateToHour(clamped);
    }
    onChange?.();
  }

  function setPreset(presetName, { instant = false } = {}) {
    if (!(presetName in PRESET_HOURS)) return;
    setHour(PRESET_HOURS[presetName], { instant, dragging: false });
  }

  function setMode(next) {
    if (!MODES.includes(next)) return;
    mode = next;
    try { localStorage.setItem(STORE_KEY, mode); } catch {}
    if (mode === 'auto') {
      animateToHour(clockHour());
    } else if (mode in PRESET_HOURS) {
      animateToHour(PRESET_HOURS[mode]);
    }
    onChange?.();
  }

  function syncDayBaseline() {
    if (k < 0.02 && golden < 0.02) {
      day.sun.copy(sun.color);
      day.sunIntensity = sun.intensity;
      day.hemiSky.copy(hemi.color);
      day.hemiGround.copy(hemi.groundColor);
      day.hemiIntensity = hemi.intensity;
    }
  }

  apply();

  return {
    get mode() { return mode; },
    get auto() { return mode === 'auto'; },
    get hour() { return hour; },
    get targetHour() { return toHour; },
    get golden() { return golden; },
    get preset() { return detectPresetForHour(toHour); },
    get sunDir() { return sunDir; },
    /** Where the world is heading: true once night is switched on, also while it is still getting dark. */
    get night() { return toHour >= 19.0; },
    get amount() { return k; },
    setMode,
    setHour,
    setPreset,
    syncDayBaseline,
    setNight: on => setPreset(on ? 'night' : 'day'),
    setAuto: on => setMode(on ? 'auto' : detectPresetForHour(toHour)),
    setQualityMode: q => { clusteredLights.setQualityMode(q); apply(); },
    setWebGPUSupported: flag => { clusteredLights.setWebGPUSupported(flag); apply(); },
    get clusteredLightCount() { return clusteredLights.lightCount; },
    /** Force an immediate lamp/window rescan (e.g. right after deleting or moving a lamp in Campus Editor). */
    rescanNow() {
      lastScan = performance.now();
      lastSceneChildren = scene.children.length;
      scan();
      apply();
    },
    /** Call once per frame; true while the light is changing, so the frame must be drawn. */
    tick(now) {
      if (mode === 'auto' && now - lastAuto > AUTO_CHECK_MS) {
        lastAuto = now;
        const targetAuto = clockHour();
        if (Math.abs(targetAuto - toHour) > 0.05) {
          animateToHour(targetAuto, now);
          onChange?.();
        }
      }
      const moving = Math.abs(hour - toHour) > 0.002;
      if (moving) {
        const t = T.MathUtils.clamp((now - startedAt) / TRANSITION_MS, 0, 1);
        hour = T.MathUtils.lerp(fromHour, toHour, smooth(t));
        if (t >= 1) hour = toHour;
      }
      const justFinished = wasMoving && Math.abs(hour - toHour) <= 0.002;
      wasMoving = moving && Math.abs(hour - toHour) > 0.002;

      const needLampScan = (k > 0 || golden > 0.05 || toHour > 15.8);
      const sceneChanged = scene.children.length !== lastSceneChildren;
      const rescan = needLampScan && (lastScan === -Infinity || sceneChanged || now - lastScan > RESCAN_MS);
      if (rescan) { lastScan = now; lastSceneChildren = scene.children.length; scan(); }
      if (moving || justFinished || rescan) {
        apply(moving || justFinished ? { dragging: !justFinished, animating: moving, final: justFinished } : null);
      }
      return moving || justFinished;
    }
  };
}
