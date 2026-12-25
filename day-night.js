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
const MODES = ['day', 'night', 'auto'];
const TRANSITION_MS = 2600;
const RESCAN_MS = 8000;        // rescan only when night starts or scene children change (avoids 1.2s scene-traverse stutters)
const AUTO_CHECK_MS = 30000;
const NIGHT_FROM = 18, NIGHT_TO = 6; // auto mode: night from 18:00 to 06:00 local time

// k = 0.5 is dusk; deep velvet midnight sky (#040814) so stars & moon pop crisply, paired with lifted moonlit ground lighting so campus reads brightly!
const NIGHT = {
  sky: '#040814', skyDusk: '#d88b62',
  sun: '#a8c6ff', sunDusk: '#ff9652', sunIntensity: 0.92,
  hemiSky: '#688ad4', hemiGround: '#243454', hemiIntensity: 0.64,
  window: '#ffc875', windowIntensity: 1.18,
  lamp: '#ffd89c', lampIntensity: 3.6,
  pool: '#ffb866', poolOpacity: 0.42, haloOpacity: 0.36
};

const LAMP_NAME = /(^|[^a-z])lamp([^a-z]|$)/i;

const smooth = t => t * t * (3 - 2 * t);
const through = (out, a, mid, b, k) => k < 0.5 ? out.lerpColors(a, mid, k * 2) : out.lerpColors(mid, b, k * 2 - 1);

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
export function createDayNight({scene, sun, hemi, palette, groundHeight, windowGlow, skyDomeUniforms, studioLights = null, updateStudioLights = null, onChange, webgpuClusteredLights = false}) {
  const C = v => new T.Color(v);
  // The animator takes the background and fog off the scene while it draws a room, so hold the objects themselves.
  const background = scene.background, fog = scene.fog;
  const day = {
    sky: background.clone(), sun: sun.color.clone(), sunIntensity: sun.intensity,
    hemiSky: hemi.color.clone(), hemiGround: hemi.groundColor.clone(), hemiIntensity: hemi.intensity,
    zenith: C('#5fa6dc'), envIntensity: scene.environmentIntensity ?? 0.34
  };
  const night = {
    sky: C(NIGHT.sky), skyDusk: C(NIGHT.skyDusk),
    zenith: C('#010208'), zenithDusk: C('#4a3966'),
    sun: C(NIGHT.sun), sunDusk: C(NIGHT.sunDusk), hemiSky: C(NIGHT.hemiSky), hemiGround: C(NIGHT.hemiGround)
  };
  const glassColors = [palette.colors.referenceGlass, palette.colors.glass].filter(Boolean).map(C);
  const windowColor = C(NIGHT.window), lampColor = C(NIGHT.lamp), poolColor = C(NIGHT.pool), sky = new T.Color();

  const url = new URLSearchParams(location.search).get('time');
  let mode = MODES.includes(url) ? url : MODES.includes(localStorage.getItem(STORE_KEY)) ? localStorage.getItem(STORE_KEY) : 'day';
  const clockNight = () => { const h = new Date().getHours(); return h >= NIGHT_FROM || h < NIGHT_TO; };
  const wantNight = () => mode === 'auto' ? clockNight() : mode === 'night';

  let k = wantNight() ? 1 : 0, from = k, to = k, startedAt = 0, lastScan = -Infinity, lastAuto = 0, lampKey = '', lastSceneChildren = -1;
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
      if (o === group || o.userData.interior || o.userData.isStudioLight || !o.visible) return;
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

  function lightColors(e) {
    through(sun.color, day.sun, night.sunDusk, night.sun, e);
    hemi.color.lerpColors(day.hemiSky, night.hemiSky, e);
    hemi.groundColor.lerpColors(day.hemiGround, night.hemiGround, e);
  }

  function apply() {
    const e = smooth(k);
    through(sky, day.sky, night.skyDusk, night.sky, e);
    background.copy(sky);
    fog?.color.copy(sky);
    if (skyDomeUniforms) {
      skyDomeUniforms.uHorizon.value.copy(sky);
      through(skyDomeUniforms.uTop.value, day.zenith, night.zenithDusk, night.zenith, e);
      through(skyDomeUniforms.uSunColor.value, day.sun, night.sunDusk, night.sun, e);
      skyDomeUniforms.uSunStrength.value = T.MathUtils.lerp(0.28, 0.08, e);
      const celestialAlpha = smooth(T.MathUtils.clamp((k - 0.35) / 0.55, 0, 1));
      skyDomeUniforms.setNightOpacity?.(celestialAlpha);
    }
    if (scene.environment) scene.environmentIntensity = T.MathUtils.lerp(day.envIntensity, 0.115, e);
    if (ghibliWindTSL?.uNight) ghibliWindTSL.uNight.value = e;
    lightColors(e);
    sun.intensity = T.MathUtils.lerp(day.sunIntensity, NIGHT.sunIntensity, e);
    hemi.intensity = T.MathUtils.lerp(day.hemiIntensity, NIGHT.hemiIntensity, e);

    // Lights come on in the second half of dusk.
    const on = smooth(T.MathUtils.clamp((k - 0.45) / 0.55, 0, 1));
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
  }

  function go(now = performance.now()) {
    const target = wantNight() ? 1 : 0;
    if (target === to) return;
    from = k;
    to = target;
    startedAt = now;
  }

  function setMode(next) {
    if (!MODES.includes(next) || next === mode) return;
    mode = next;
    localStorage.setItem(STORE_KEY, mode);
    go();
    onChange?.();
  }

  apply();

  // Smart Night PointLight Distance Culling: keeps ALL emissive lamp bulbs/LEDs 100% visible everywhere
  // while only evaluating real GPU PointLights within camera range (boosting Night FPS cleanly!).
  const _cullPos = new T.Vector3();
  let lastCullMs = -Infinity;
  function cullLights(cameraPos, now = performance.now()) {
    if (!cameraPos || !Array.isArray(studioLights) || !studioLights.length) return;
    if (now - lastCullMs < 160) return;
    lastCullMs = now;
    const on = smooth(T.MathUtils.clamp((k - 0.45) / 0.55, 0, 1));
    if (on <= 0.01) return;
    const cx = cameraPos.x, cy = cameraPos.y, cz = cameraPos.z;
    for (let i = 0; i < studioLights.length; i++) {
      const m = studioLights[i];
      const pl = m?.userData?.fixturePointLight;
      if (!pl || m.visible === false) continue;
      const cfg = m.userData.studioLight;
      if (!cfg || (cfg.castRadius || 0) <= 0.1) continue;
      m.getWorldPosition(_cullPos);
      const dx = _cullPos.x - cx, dy = _cullPos.y - cy, dz = _cullPos.z - cz;
      const distSq = dx * dx + dy * dy + dz * dz;
      // Hero landmarks (HOLLYWOOD floodlights, Lookout beacons, large >= 18m pools) stay lit up to 520m!
      const isHero = (cfg.castRadius >= 18) || /hollywood|lookout/i.test(m.name || '');
      const maxD = isHero ? 520 : 125;
      pl.visible = distSq <= (maxD * maxD);
    }
  }

  return {
    get mode() { return mode; },
    get auto() { return mode === 'auto'; },
    /** Where the world is heading: true once night is switched on, also while it is still getting dark. */
    get night() { return to === 1; },
    get amount() { return k; },
    setMode,
    setNight: on => setMode(on ? 'night' : 'day'),
    setAuto: on => setMode(on ? 'auto' : (to === 1 ? 'night' : 'day')),
    setQualityMode: mode => { clusteredLights.setQualityMode(mode); apply(); },
    setWebGPUSupported: flag => { clusteredLights.setWebGPUSupported(flag); apply(); },
    get clusteredLightCount() { return clusteredLights.lightCount; },
    cullLights,
    /** Call once per frame; true while the light is changing, so the frame must be drawn. */
    tick(now) {
      if (mode === 'auto' && now - lastAuto > AUTO_CHECK_MS) {
        lastAuto = now;
        const before = to;
        go(now);
        if (to !== before) onChange?.();
      }
      const moving = k !== to;
      if (moving) k = T.MathUtils.lerp(from, to, T.MathUtils.clamp((now - startedAt) / TRANSITION_MS, 0, 1));
      const sceneChanged = scene.children.length !== lastSceneChildren;
      const rescan = (k > 0 || to > 0) && (lastScan === -Infinity || sceneChanged || now - lastScan > RESCAN_MS);
      if (rescan) { lastScan = now; lastSceneChildren = scene.children.length; scan(); }
      if (moving || rescan) apply();
      return moving;
    }
  };
}
