/**
 * tsl-shaders/tsl-night-cutaway.js
 * TSL shaders for:
 *  1. createLampHaloMaterialTSL: Camera-facing world-scale additive streetlamp halo billboard
 *     (replaces day-night.js ShaderMaterial, expects `aHaloPosScale` InstancedBufferAttribute vec4(x,y,z,scale))
 *  2. createCutawayBackdropTSL: Fullscreen campus-to-lot dissolve backdrop (replaces cutaway-animator.js ShaderMaterial)
 *  3. createNightClusteredLightsHelper: Manages real warm streetlamp PointLights under WebGPU `ClusteredLighting`
 *     (High quality on WebGPU, automatic zero-cost skip on WebGL2 fallback or Medium quality toggle!).
 */
import * as T from 'three';
import {
  Fn, float, vec2, vec3, vec4, uniform, texture, attribute,
  positionGeometry, uv, cameraViewMatrix, cameraProjectionMatrix, mix
} from 'three/tsl';

/**
 * 1. Camera-facing streetlamp halo billboard material in pure TSL.
 */
export function createLampHaloMaterialTSL(glowTex, lampColor) {
  const uColor = uniform(lampColor.clone ? lampColor.clone() : new T.Color(lampColor));
  const uOpacity = uniform(0.0);
  const mapNode = texture(glowTex);

  const mat = new T.MeshBasicNodeMaterial({
    transparent: true,
    blending: T.AdditiveBlending,
    depthWrite: false,
    toneMapped: false
  });

  // View-aligned quad scaled in world units by aHaloPosScale.w
  mat.vertexNode = Fn(() => {
    const ps = attribute('aHaloPosScale', 'vec4');
    const mvCenter = cameraViewMatrix.mul(vec4(ps.xyz, 1.0));
    const mvPos = vec4(
      mvCenter.x.add(positionGeometry.x.mul(ps.w)),
      mvCenter.y.add(positionGeometry.y.mul(ps.w)),
      mvCenter.z,
      1.0
    );
    return cameraProjectionMatrix.mul(mvPos);
  })();

  const alpha = mapNode.sample(uv()).a.mul(uOpacity);
  mat.colorNode = uColor.mul(alpha);
  mat.opacityNode = float(1.0);
  mat.uniforms = { color: uColor, opacity: uOpacity, map: mapNode };
  return mat;
}

/**
 * 2. Cutaway Dissolve Backdrop Material in pure TSL (replaces cutaway-animator.js BACKDROP_SHADER).
 */
export function createCutawayBackdropTSL(dayTop, dayBottom) {
  const fallbackTex = new T.DataTexture(new Uint8Array([220, 232, 238, 255]), 1, 1, T.RGBAFormat);
  fallbackTex.needsUpdate = true;

  const tCampus = texture(fallbackTex);
  const uAway = uniform(0.0);
  const uTop = uniform(dayTop.clone());
  const uBottom = uniform(dayBottom.clone());

  const mat = new T.MeshBasicNodeMaterial({
    depthTest: false,
    depthWrite: false,
    toneMapped: false
  });

  mat.colorNode = Fn(() => {
    const vUv = uv();
    const grad = mix(uBottom, uTop, vUv.y);
    return mix(tCampus.sample(vUv).rgb, grad, uAway);
  })();

  mat.uniforms = {
    tCampus: {
      get value() { return tCampus.value; },
      set value(tex) { if (tex) tCampus.value = tex; }
    },
    uAway,
    uTop,
    uBottom
  };
  return mat;
}

/**
 * 3. Real Streetlamp PointLight Cluster Manager for WebGPU ClusteredLighting (Forward+ Shading).
 * Spawns real warm PointLights at lamp heads when WebGPU ClusteredLighting is active and quality === 'high',
 * illuminating walls, walkways, trees, and Walk Mode character at 60 FPS!
 */
export function createNightClusteredLightsManager(scene, { maxLights = 220 } = {}) {
  const group = new T.Group();
  group.name = 'night-clustered-point-lights';
  group.visible = false;
  scene.add(group);

  let enabled = true;
  let webgpuSupported = false;
  let activeLights = [];
  let lastIntensity = 0;

  function setWebGPUSupported(flag) {
    webgpuSupported = !!flag;
    group.visible = webgpuSupported && enabled && lastIntensity > 0.01;
  }

  function setQualityMode(mode) {
    enabled = mode !== 'medium' && mode !== 'low';
    group.visible = webgpuSupported && enabled && lastIntensity > 0.01;
  }

  function rebuildFromLampHeads(heads) {
    for (const l of activeLights) group.remove(l);
    activeLights = [];
    // Never spawn 200+ PointLights into a non-clustered Forward WebGPU scene (causes full pipeline recompile freeze!)
    if (!webgpuSupported || !heads || !heads.length) return;

    // Sort by proximity to Campus core so EVERY core campus, HQ plaza, Koi pond & nearby street lamp gets a real PointLight first!
    const sorted = [...heads].sort((a, b) => Math.hypot(a.p.x, a.p.z) - Math.hypot(b.p.x, b.p.z));
    const coreBudget = Math.min(sorted.length, Math.floor(maxLights * 0.72));
    const picked = sorted.slice(0, coreBudget);
    const outer = sorted.slice(coreBudget);
    const remain = maxLights - picked.length;
    if (remain > 0 && outer.length > 0) {
      const step = Math.max(1, Math.ceil(outer.length / remain));
      for (let i = 0; i < outer.length && picked.length < maxLights; i += step) {
        picked.push(outer[i]);
      }
    }

    const lampCol = new T.Color('#ffbe6b');
    for (let i = 0; i < picked.length; i++) {
      const { p, tall } = picked[i];
      // Physically calibrated warm streetlamp PointLight: illuminates asphalt, stone walkways, walls, trees, bushes & Walk character!
      const range = T.MathUtils.clamp(tall * 4.4, 9.5, 19.5);
      const scaleMul = T.MathUtils.clamp(0.68 + tall * 0.14, 0.78, 1.32);
      const pl = new T.PointLight(lampCol, 0, range, 2.0);
      pl.position.set(p.x, p.y - 0.12, p.z);
      pl.castShadow = false;
      pl.matrixAutoUpdate = false;
      pl.userData.baseScale = scaleMul;
      pl.updateMatrix();
      group.add(pl);
      activeLights.push(pl);
    }
    setNightFactor(lastIntensity);
  }

  function setNightFactor(k) {
    lastIntensity = k;
    const active = webgpuSupported && enabled && k > 0.01;
    group.visible = active;
    if (!active) return;
    // Physically calibrated intensity for moonlit night under NeutralToneMapping + WebGPU Forward+ ClusteredLighting
    const baseInten = k * 13.5;
    for (let i = 0; i < activeLights.length; i++) {
      const pl = activeLights[i];
      pl.intensity = baseInten * (pl.userData.baseScale || 1.0);
    }
  }

  return {
    group,
    setWebGPUSupported,
    setQualityMode,
    rebuildFromLampHeads,
    setNightFactor,
    get lightCount() { return activeLights.length; },
    get active() { return group.visible; }
  };
}
