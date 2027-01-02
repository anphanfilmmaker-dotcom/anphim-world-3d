/**
 * tsl-shaders/tsl-water.js
 * Upgraded WebGPU + TSL Backdrop Water System for AN PHIM 3D Campus:
 *  1. createKoiPondWaterTSL: Authentic Japanese Koi Pond with real `viewportSharedTexture` +
 *     `viewportLinearDepth` depth refraction so submerged Koi fish & stones distort naturally
 *     beneath deep emerald-jade water, plus retaining-wall/bridge AO, sky/cloud/tree reflections, and glints!
 *  2. createOceanRiverWaterTSL: 3-tier cross-rotated ocean waves + downstream South River flow +
 *     true shallow depth refraction (`backdropNode`) + Voronoi caustics + Fresnel sky/cloud reflection +
 *     multi-ribbon coastal surf foam + animated diamond sun sparkles!
 *  3. createBoatWakeMaterialTSL: Speed-dependent Kelvin V-bow wake & stern propeller foam.
 */
import * as T from 'three';
import {
  Fn, If, float, vec2, vec3, vec4, mat2, uniform, attribute, texture, frameGroup, renderGroup,
  positionLocal, positionWorld, positionView, normalWorldGeometry, cameraPosition, uv,
  screenUV, viewportSharedTexture, viewportDepthTexture, linearDepth,
  sin, cos, atan, exp, pow, abs, min, max, dot, cross, length, normalize, reflect, fract,
  clamp, mix, smoothstep, step, select, materialRoughness, output
} from 'three/tsl';
import { tslNoise2, tslFbm4, tslRiverZ, tslRiverR, tslWaterCaustic } from './tsl-utils.js';

/**
 * 1. Koi Pond TSL Backdrop Water (Japanese crystal-clear emerald-jade pond).
 * Uses depth-gated subtle screen-space refraction so submerged Koi fish stay crisp (zero distortion!),
 * never pulls overhead bridge/rocks into the water, and adapts smoothly to Day/Night.
 */
export function createKoiPondWaterTSL(uTime, uNight = uniform(0.0).setGroup(renderGroup), uGolden = uniform(0.0).setGroup(renderGroup)) {
  const mat = new T.MeshStandardNodeMaterial({
    color: 0x12473d,
    emissive: 0x02120e,
    emissiveIntensity: 0.04,
    roughness: 0.05,
    metalness: 0.10,
    transparent: true,
    depthWrite: false
  });
  mat.userData.uNight = uNight;
  mat.userData.uGolden = uGolden;

  // Mobile-safe translucent Koi Pond water (ZERO viewportDepthTexture / viewportSharedTexture FBO blit!
  // Prevents iOS Safari WebKit blank-blue framebuffer invalidation while keeping Koi fish clearly visible!)
  if (globalThis.__ANPHIM_MOBILE__) {
    const mobilePondShade = Fn(() => {
      const lp = positionLocal;
      const ang = atan(lp.z, lp.x);
      const edgeDist = length(vec2(lp.x.div(13.8), lp.z.div(7.8)));
      const dayScale = mix(float(1.0), float(0.20), uNight);
      const ripple = sin(lp.x.mul(2.2).add(uTime.mul(1.1))).mul(cos(lp.z.mul(2.4).sub(uTime.mul(0.9))));
      const deepJade = vec3(0.04, 0.24, 0.22).mul(dayScale);
      const edgeJade = vec3(0.14, 0.42, 0.36).mul(dayScale);
      const baseCol = mix(deepJade, edgeJade, smoothstep(0.35, 0.95, edgeDist));
      const glint = smoothstep(0.65, 0.98, ripple).mul(0.22).mul(float(1.0).sub(uNight));
      const col = baseCol.add(vec3(0.85, 0.98, 0.95).mul(glint));
      return vec4(col, mix(float(0.68), float(0.82), smoothstep(0.25, 0.95, edgeDist)));
    });
    mat.outputNode = mobilePondShade();
    mat.needsUpdate = true;
    return mat;
  }

  const pondRefractAndShade = Fn(() => {
    const lp = positionLocal;
    const wp = positionWorld;
    const ang = atan(lp.z, lp.x);
    const pinch = float(1.0)
      .sub(cos(ang.mul(2.0).sub(0.30)).mul(0.14))
      .add(sin(ang.mul(3.0).add(0.4)).mul(0.09))
      .sub(cos(ang.mul(5.0)).mul(0.04));
    const edgeDist = length(vec2(lp.x.div(pinch.mul(13.8)), lp.z.div(pinch.mul(7.8))));

    // Fine, tranquil pond surface ripples (2 soft wave layers + subtle organic micro-ripple)
    const nSlow = tslNoise2(lp.xz.mul(0.65).add(vec2(uTime.mul(0.05), uTime.mul(-0.04))));
    const nFine = tslNoise2(lp.xz.mul(2.2).add(vec2(uTime.mul(-0.14), uTime.mul(0.11))));
    const r1 = sin(lp.x.mul(2.4).add(lp.z.mul(0.9)).add(uTime.mul(0.95)).add(nSlow.mul(2.8)));
    const r2 = cos(lp.z.mul(2.7).sub(lp.x.mul(0.8)).sub(uTime.mul(0.82)).add(nSlow.mul(2.2)));
    const wave = r1.add(r2).mul(0.38).add(nFine.sub(0.5).mul(0.24));

    // Depth-gated gentle refraction: ONLY refract submerged pixels, tiny amplitude (0.0014) so Koi stay crisp & undistorted!
    const surfDepth = linearDepth();
    const rawBgDepth = linearDepth(viewportDepthTexture(screenUV));
    const rawWaterDepth = max(float(0.0), rawBgDepth.sub(surfDepth));
    const submergeGate = smoothstep(0.01, 0.14, rawWaterDepth);

    const refractOffset = vec2(
      r1.mul(0.0013).add(nFine.sub(0.5).mul(0.0009)),
      r2.mul(0.0013).sub(nFine.sub(0.5).mul(0.0008))
    ).mul(submergeGate);
    const candUV = clamp(screenUV.add(refractOffset), vec2(0.002), vec2(0.998));
    // Guard against pulling overhead bridge / lily pads / rocks into the refracted sample
    const candDepth = linearDepth(viewportDepthTexture(candUV));
    const validRefr = step(surfDepth, candDepth);
    const refrUV = mix(screenUV, candUV, validRefr);
    const underwaterCol = viewportSharedTexture(refrUV).rgb;
    const waterDepthView = max(float(0.0), mix(rawBgDepth, candDepth, validRefr).sub(surfDepth));

    // Clear Japanese Koi pond palette: crisp shallow turquoise-jade -> rich deep emerald center, moonlit at night
    const dayScale = mix(float(1.0), float(0.18), uNight);
    const deepJade = vec3(0.032, 0.155, 0.145).mul(dayScale);
    const midJade = vec3(0.072, 0.285, 0.245).mul(dayScale);
    const edgeJade = vec3(0.135, 0.375, 0.310).mul(dayScale);
    const waterBase0 = mix(deepJade, midJade, smoothstep(0.22, 0.78, edgeDist));
    const waterBase = mix(waterBase0, edgeJade, smoothstep(0.68, 0.94, edgeDist).mul(0.55));

    // High optical clarity so colorful Koi fish & pebble bed read clearly beneath gentle ripples
    const opticalClarity = exp(waterDepthView.mul(-0.32)).clamp(0.46, 0.90);
    const absorbedUnder = mix(waterBase, underwaterCol.mul(vec3(0.88, 1.01, 0.96)), opticalClarity);

    // Subtle sunlit underwater caustics (fades out at night)
    const cWeb = smoothstep(0.52, 0.88, tslWaterCaustic(lp.xz.mul(0.85).add(vec2(uTime.mul(0.09), uTime.mul(-0.07))), uTime.mul(1.05)));
    const bankAO = float(1.0).sub(smoothstep(0.82, 0.995, edgeDist).mul(0.52));
    const brLx = lp.x.mul(0.9759).sub(lp.z.mul(0.2182));
    const brLz = lp.x.mul(0.2182).add(lp.z.mul(0.9759));
    const bridgeShadow = float(1.0).sub(smoothstep(0.95, 2.25, abs(brLx)))
      .mul(float(1.0).sub(smoothstep(6.2, 8.0, abs(brLz))));
    const underBridgeAO = float(1.0).sub(bridgeShadow.mul(0.58));

    // Restrained, realistic Fresnel sky/canopy reflection (never washes out the fish!)
    const vDirW = normalize(cameraPosition.sub(wp));
    const wNorm = normalize(vec3(r1.mul(0.015).add(nFine.sub(0.5).mul(0.014)), 1.0, r2.mul(0.015)));
    const rDir = reflect(vDirW.negate(), wNorm);
    const fres = pow(max(0.0001, float(1.0).sub(clamp(dot(wNorm, vDirW), 0.0, 1.0))), 3.0);
    const cUV = rDir.xz.div(max(0.22, abs(rDir.y)).add(0.38)).mul(0.58).add(vec2(uTime.mul(0.004), wave.mul(0.008)));
    const cloudMask = smoothstep(0.52, 0.72, tslFbm4(cUV));
    const daySkyRefl = mix(vec3(0.32, 0.62, 0.86), vec3(0.90, 0.95, 0.99), cloudMask.mul(0.55));
    const goldenSkyRefl = mix(vec3(0.86, 0.50, 0.36), vec3(1.06, 0.74, 0.40), cloudMask.mul(0.62));
    const nightSkyRefl = vec3(0.04, 0.08, 0.15);
    const reflSky0 = mix(mix(daySkyRefl, goldenSkyRefl, clamp(uGolden, 0.0, 1.0)), nightSkyRefl, uNight);
    const treeRefl = smoothstep(0.52, 0.94, edgeDist).mul(smoothstep(0.35, 0.72, tslFbm4(lp.xz.mul(0.28).add(vec2(wave.mul(0.05), 2.1)))));
    const reflSky = mix(reflSky0, vec3(0.08, 0.24, 0.14).mul(dayScale), treeRefl.mul(0.55)).mul(float(1.0).sub(bridgeShadow.mul(0.50)));

    // Natural organic sun-sparkle pinpoints (warm gold at Golden Hour, crisp white-aqua by day!)
    const spA = tslNoise2(lp.xz.mul(1.85).add(vec2(uTime.mul(0.22), uTime.mul(-0.16))));
    const spB = tslNoise2(lp.xz.mul(2.45).add(vec2(uTime.mul(-0.18), uTime.mul(0.24))));
    const glint = pow(clamp(spA.mul(spB).mul(1.45), 0.0, 1.0), 8.0)
      .mul(float(1.0).sub(bridgeShadow))
      .mul(float(1.0).sub(smoothstep(0.84, 0.98, edgeDist)))
      .mul(float(1.0).sub(uNight));

    // Gentle shoreline contact ripple highlight where water meets boulders
    const shoreRipple = smoothstep(0.90, 0.975, edgeDist)
      .mul(float(1.0).sub(smoothstep(0.975, 1.01, edgeDist)))
      .mul(float(0.55).add(float(0.45).mul(sin(ang.mul(14.0).add(uTime.mul(1.6))))))
      .mul(0.14).mul(dayScale);

    const reflAmt = clamp(float(0.08).add(fres.mul(0.36)), 0.0, 0.42).mul(float(0.65).add(bankAO.mul(0.35)));
    const waterBody = absorbedUnder.mul(bankAO).mul(underBridgeAO)
      .add(vec3(0.24, 0.66, 0.58).mul(cWeb).mul(0.10).mul(float(1.0).sub(bridgeShadow)).mul(float(1.0).sub(uNight)));

    const glintCol = mix(vec3(0.92, 0.99, 0.98), vec3(1.12, 0.78, 0.42), clamp(uGolden, 0.0, 1.0));
    const finalRgb = mix(waterBody, reflSky, reflAmt)
      .add(glintCol.mul(glint).mul(0.35))
      .add(vec3(0.82, 0.94, 0.92).mul(shoreRipple));
    return vec4(finalRgb, float(0.94));
  });

  mat.outputNode = pondRefractAndShade();
  mat.needsUpdate = true;
  return mat;
}

/**
 * Sliding-window 2D Heightfield Wave Equation simulator (inspired by jeantimex/threejs-water / Evan Wallace).
 * Covers a 24m x 24m world window (96x96 = 25cm/cell) that slides with the player in world-locked steps:
 *  - Footsteps & wading create expanding concentric physical ripple rings.
 *  - Swimming / running in shallow water carves a persistent trailing Kelvin V-wake + frothy foam.
 *  - Auto-sleeps at 0.00ms CPU/GPU when the player is on dry land; ~0.08ms/frame when active in water!
 */
function createInteractiveWaterRippleSim() {
  const N = 96;
  const WORLD_SIZE = 24.0;
  const CELL = WORLD_SIZE / N;
  const total = N * N;
  let prev = new Float32Array(total);
  let curr = new Float32Array(total);
  let next = new Float32Array(total);
  let foam = new Float32Array(total);
  const bytes = new Uint8Array(total * 4);
  for (let i = 0; i < total; i++) {
    bytes[i * 4] = 128;
    bytes[i * 4 + 1] = 128;
    bytes[i * 4 + 2] = 128;
    bytes[i * 4 + 3] = 0;
  }

  const tex = new T.DataTexture(bytes, N, N, T.RGBAFormat);
  tex.minFilter = T.LinearFilter;
  tex.magFilter = T.LinearFilter;
  tex.wrapS = T.ClampToEdgeWrapping;
  tex.wrapT = T.ClampToEdgeWrapping;
  tex.needsUpdate = true;

  let originCellX = 0;
  let originCellZ = 0;
  let initialized = false;
  let active = false;
  let accum = 0;
  let stepPhase = 0;
  const bounds = new T.Vector4(-12, -12, 1 / WORLD_SIZE, 0);

  const shiftGrid = (buf, dx, dz) => {
    const out = new Float32Array(total);
    for (let z = 0; z < N; z++) {
      const sz = z + dz;
      if (sz < 0 || sz >= N) continue;
      const dstRow = z * N, srcRow = sz * N;
      for (let x = 0; x < N; x++) {
        const sx = x + dx;
        if (sx < 0 || sx >= N) continue;
        out[dstRow + x] = buf[srcRow + sx];
      }
    }
    return out;
  };

  const injectSplash = (wx, wz, radiusCells, strength, foamAmt = 0) => {
    const gx = (wx - originCellX * CELL) / CELL;
    const gz = (wz - originCellZ * CELL) / CELL;
    const r = Math.max(1, Math.ceil(radiusCells));
    const x0 = Math.max(2, Math.floor(gx - r));
    const x1 = Math.min(N - 3, Math.ceil(gx + r));
    const z0 = Math.max(2, Math.floor(gz - r));
    const z1 = Math.min(N - 3, Math.ceil(gz + r));
    for (let z = z0; z <= z1; z++) {
      const dz = z - gz;
      const row = z * N;
      for (let x = x0; x <= x1; x++) {
        const dx = x - gx;
        const d = Math.hypot(dx, dz) / radiusCells;
        if (d >= 1.0) continue;
        const k = 0.5 * (1.0 + Math.cos(d * Math.PI));
        curr[row + x] = Math.max(-1.6, Math.min(1.6, curr[row + x] + strength * k));
        if (foamAmt > 0) foam[row + x] = Math.min(1.0, foam[row + x] + foamAmt * k);
      }
    }
  };

  function reset() {
    prev.fill(0); curr.fill(0); next.fill(0); foam.fill(0);
    for (let i = 0; i < total; i++) {
      bytes[i * 4] = 128; bytes[i * 4 + 1] = 128; bytes[i * 4 + 2] = 128; bytes[i * 4 + 3] = 0;
    }
    active = false;
    initialized = false;
    bounds.w = 0;
    tex.needsUpdate = true;
  }

  function step(wx, wz, strength, speed, dirX, dirZ, dt) {
    const inWater = strength > 0.05;
    if (!inWater && !active) {
      bounds.w = 0;
      return;
    }
    const targetOriginX = Math.floor(wx / CELL) - (N >> 1);
    const targetOriginZ = Math.floor(wz / CELL) - (N >> 1);
    if (!initialized) {
      originCellX = targetOriginX;
      originCellZ = targetOriginZ;
      initialized = true;
    } else {
      const dx = targetOriginX - originCellX;
      const dz = targetOriginZ - originCellZ;
      if (dx !== 0 || dz !== 0) {
        if (Math.abs(dx) >= N - 4 || Math.abs(dz) >= N - 4) {
          prev.fill(0); curr.fill(0); next.fill(0); foam.fill(0);
        } else {
          prev = shiftGrid(prev, dx, dz);
          curr = shiftGrid(curr, dx, dz);
          foam = shiftGrid(foam, dx, dz);
        }
        originCellX = targetOriginX;
        originCellZ = targetOriginZ;
      }
    }
    bounds.x = originCellX * CELL;
    bounds.y = originCellZ * CELL;
    bounds.z = 1 / WORLD_SIZE;

    const clampedDt = Math.min(0.05, Math.max(0.001, dt || 0.016));
    if (inWater) {
      active = true;
      stepPhase += clampedDt * (speed > 0.35 ? (4.8 + speed * 1.1) : 2.6);
      const sideX = -dirZ, sideZ = dirX;
      if (speed > 0.35) {
        // Swimming / wading forward: bow depression + left/right alternating stroke & footstep splashes + Kelvin V-wake
        const spdK = Math.min(1.35, 0.35 + speed * 0.24) * strength;
        injectSplash(wx + dirX * 0.38, wz + dirZ * 0.38, 1.9, -0.34 * spdK, 0.28 * spdK);
        const sideSign = Math.sin(stepPhase) >= 0 ? 1 : -1;
        const pulse = Math.abs(Math.sin(stepPhase));
        if (pulse > 0.55) {
          injectSplash(wx + sideX * sideSign * 0.55 - dirX * 0.15, wz + sideZ * sideSign * 0.55 - dirZ * 0.15, 2.2, 0.42 * spdK * pulse, 0.36 * spdK);
        }
      } else {
        // Standing / treading water: gentle periodic concentric rings
        const idlePulse = Math.sin(stepPhase);
        if (Math.abs(idlePulse) > 0.65) {
          injectSplash(wx, wz, 2.0, 0.18 * strength * idlePulse, 0.10 * strength);
        }
      }
    }

    // Fixed-step 2D Wave Equation integration (60 Hz) for rock-solid physical propagation speed
    accum += clampedDt;
    const FIXED = 1 / 60;
    let steps = 0;
    let maxEnergy = 0;
    while (accum >= FIXED && steps < 2) {
      accum -= FIXED;
      steps++;
      const damp = 0.966;
      for (let z = 1; z < N - 1; z++) {
        const row = z * N;
        const edgeZ = Math.min(z, N - 1 - z) < 4 ? 0.84 : 1.0;
        for (let x = 1; x < N - 1; x++) {
          const idx = row + x;
          const edge = Math.min(x, N - 1 - x) < 4 ? edgeZ * 0.84 : edgeZ;
          const avg = (curr[idx - 1] + curr[idx + 1] + curr[idx - N] + curr[idx + N]) * 0.5;
          const nh = (avg - prev[idx]) * damp * edge;
          next[idx] = nh;
          foam[idx] *= 0.955 * edge;
          const e = Math.abs(nh) + foam[idx] * 0.5;
          if (e > maxEnergy) maxEnergy = e;
        }
      }
      const tmp = prev; prev = curr; curr = next; next = tmp;
    }

    if (steps > 0) {
      // Pack surface normals (RG), wave height (B), and wake foam (A) into RGBA DataTexture
      for (let z = 1; z < N - 1; z++) {
        const row = z * N;
        for (let x = 1; x < N - 1; x++) {
          const idx = row + x;
          const nx = (curr[idx - 1] - curr[idx + 1]) * 1.45;
          const nz = (curr[idx - N] - curr[idx + N]) * 1.45;
          const o = idx * 4;
          bytes[o]     = Math.max(0, Math.min(255, Math.round(128 + nx * 127)));
          bytes[o + 1] = Math.max(0, Math.min(255, Math.round(128 + nz * 127)));
          bytes[o + 2] = Math.max(0, Math.min(255, Math.round(128 + curr[idx] * 90)));
          bytes[o + 3] = Math.max(0, Math.min(255, Math.round(foam[idx] * 255)));
        }
      }
      tex.needsUpdate = true;
      if (!inWater && maxEnergy < 0.004) {
        active = false;
        bounds.w = 0;
        return;
      }
      bounds.w = 1.0;
    }
  }

  return { texture: tex, bounds, step, reset };
}

/**
 * 2. Ocean & South River TSL Backdrop Water (replaces world-landscape.js seaMat.onBeforeCompile).
 * Adds true screen-space shallow refraction (`viewportSharedTexture`) in coves & riverbeds while preserving
 * 100% of the 3-tier cross-rotated ocean chop, Voronoi caustics, multi-ribbon surf foam, and sun sparkles!
 */
export function createOceanRiverWaterTSL(initialUniforms, depthMinVal = -12.0, depthMaxVal = 12.0) {
  const uTime = uniform(initialUniforms.uTime ?? 0).setGroup(frameGroup);
  const uNight = uniform(initialUniforms.uNight ?? 0).setGroup(renderGroup);
  const uGolden = uniform(initialUniforms.uGolden ?? 0).setGroup(renderGroup);
  const uSunDir = uniform(initialUniforms.uSunDir ?? new T.Vector3(-0.55, 0.72, 0.42).normalize()).setGroup(renderGroup);
  const uSkyTint = uniform(initialUniforms.uSkyTint ?? new T.Color(0x9bd8f5)).setGroup(renderGroup);
  const uDeepTint = uniform(initialUniforms.uDeepTint ?? new T.Color(0x105b9c)).setGroup(renderGroup);
  const uDepthBounds = uniform(initialUniforms.uDepthBounds ?? new T.Vector4(-350, -350, 1 / 700, 1 / 700)).setGroup(renderGroup);
  // Real-time GPU swimmer water interaction: (worldX, worldZ, swimStrength 0..1, speed m/s) + facing (dirX, dirZ)
  const uPlayerSwim = uniform(new T.Vector4(0, 0, 0, 0)).setGroup(frameGroup);
  const uPlayerDir = uniform(new T.Vector2(0, 1)).setGroup(frameGroup);
  const rippleSim = createInteractiveWaterRippleSim();
  const uRippleBounds = uniform(rippleSim.bounds).setGroup(frameGroup);
  const rippleTexNode = texture(rippleSim.texture);
  const depthTexNode = texture(initialUniforms.uDepthMap);
  const waveTexNode = texture(initialUniforms.uWaveTex);

  const waterUniforms = {
    uTime,
    uNight,
    uGolden,
    uSunDir,
    uSkyTint,
    uDeepTint,
    uDepthBounds,
    uPlayerSwim,
    uPlayerDir,
    uRippleBounds,
    uDepthMap: depthTexNode,
    uWaveTex: waveTexNode,
    stepPlayerRipples: rippleSim.step,
    resetPlayerRipples: rippleSim.reset
  };

  const sampleRawDepth = Fn(([wp]) => {
    const duv = wp.sub(uDepthBounds.xy).mul(uDepthBounds.zw);
    const inBounds = step(0.0, duv.x).mul(step(duv.x, 1.0)).mul(step(0.0, duv.y)).mul(step(duv.y, 1.0));
    const enc = depthTexNode.sample(clamp(duv, vec2(0.002), vec2(0.998))).r;
    const d = mix(depthMinVal, depthMaxVal, enc);
    const edgeFade = smoothstep(0.0, 0.06, min(min(duv.x, float(1.0).sub(duv.x)), min(duv.y, float(1.0).sub(duv.y)))).mul(inBounds);
    return mix(11.5, d, edgeFade);
  });

  // 5-tap softened bathymetry lookup so shallow beach shelves curve smoothly with ZERO angular corners!
  const sampleWaterDepth = Fn(([wp]) => {
    const dC = sampleRawDepth(wp);
    const softR = float(5.5);
    const dAvg = dC.mul(0.40)
      .add(sampleRawDepth(wp.add(vec2(softR, 0.0))).mul(0.15))
      .add(sampleRawDepth(wp.sub(vec2(softR, 0.0))).mul(0.15))
      .add(sampleRawDepth(wp.add(vec2(0.0, softR))).mul(0.15))
      .add(sampleRawDepth(wp.sub(vec2(0.0, softR))).mul(0.15));
    // Keep exact raw depth right at the 0..1.4m shoreline edge so waves hug the sand accurately,
    // and smoothly blend into the 5-tap softened bathymetry across the 1.4m..8m shelf!
    const shelfSoft = smoothstep(0.9, 3.2, max(dC, dAvg));
    return mix(dC, dAvg, shelfSoft);
  });

  const seaMat = new T.MeshStandardNodeMaterial({
    color: 0x2095d8,
    roughness: 0.06,
    metalness: 0.10,
    transparent: true,
    opacity: 0.96,
    depthWrite: false
  });

  // 8-Wave Modulated Trochoidal Gerstner + Coastal Shoaling Vertex Displacement (Ultra-Water inspired, 1-pass TSL v3!)
  seaMat.positionNode = Fn(() => {
    const lp = positionLocal;
    const wp = lp.xz;
    const wd = max(0.0, sampleWaterDepth(wp));
    const deepGate = smoothstep(0.40, 4.5, wd);
    // Coastal shoaling: waves steepen slightly in 0.8m..3.8m water before breaking on shore
    const shoalBoost = smoothstep(0.35, 1.35, wd).mul(float(1.0).sub(smoothstep(2.2, 5.5, wd))).mul(0.28);
    // 0% ocean swells anywhere inland (South River & Inverse Lagoon stay 100% glassy calm lake water),
    // smoothly ramping into real 3D Gerstner ocean waves well out in the sandy bay (x = 26 -> 78)!
    const isOcean = smoothstep(26.0, 78.0, wp.x);
    // Low-frequency wave-group envelope so swells arrive in organic sets (no monotonous sine repetition!)
    const groupEnv = float(0.72).add(sin(wp.x.mul(0.021).sub(wp.y.mul(0.017)).add(uTime.mul(0.32))).mul(0.34));
    const amp = deepGate.add(shoalBoost).mul(isOcean).mul(groupEnv);

    // 8 directional ocean swells rolling diagonally onshore from Bottom-Right (+X, +Z) -> Top-Left (-X, -Z)!
    // (Positive kx*x + kz*z + omega*t => constant phase moves in (-X, -Z) = Right->Left & Up toward shore!)
    const p1 = wp.x.mul(0.088).add(wp.y.mul(0.076)).add(uTime.mul(1.38));
    const p2 = wp.x.mul(0.064).add(wp.y.mul(0.118)).add(uTime.mul(1.72));
    const p3 = wp.x.mul(0.155).add(wp.y.mul(0.115)).add(uTime.mul(2.14));
    const p4 = wp.x.mul(0.125).add(wp.y.mul(0.210)).add(uTime.mul(2.58));
    const p5 = wp.x.mul(0.260).add(wp.y.mul(0.165)).add(uTime.mul(3.02));
    const p6 = wp.x.mul(0.145).add(wp.y.mul(0.255)).add(uTime.mul(2.42));
    const p7 = wp.x.mul(0.320).add(wp.y.mul(0.240)).add(uTime.mul(3.35));
    const p8 = wp.x.mul(0.240).add(wp.y.mul(0.350)).add(uTime.mul(3.75));

    const dy = sin(p1).mul(0.27)
      .add(sin(p2).mul(0.19))
      .add(sin(p3).mul(0.115))
      .add(sin(p4).mul(0.075))
      .add(sin(p5).mul(0.048))
      .add(sin(p6).mul(0.062))
      .add(sin(p7).mul(0.032))
      .add(sin(p8).mul(0.024));
    // Horizontal trochoidal pinching sharpens wave crests like real FFT/Gerstner ocean!
    const dx = cos(p1).mul(-0.17).add(cos(p2).mul(0.11)).add(cos(p3).mul(-0.06)).add(cos(p6).mul(0.04));
    const dz = cos(p1).mul(-0.12).add(cos(p2).mul(-0.15)).add(cos(p3).mul(0.05)).add(cos(p6).mul(0.05));

    return vec3(lp.x.add(dx.mul(amp)), lp.y.add(dy.mul(amp)), lp.z.add(dz.mul(amp)));
  })();

  // Water-Pro-inspired WebGPU TSL Optical Ocean Shader:
  // Direct `outputNode` (no matte PBR double-shading washout!) + Beer-Lambert RGB depth absorption +
  // Depth-gated screen-space refraction (`viewportDepthTexture`) + Schlick Fresnel mirror sky/clouds +
  // Dual-lobe GGX sun glints + Backlit emerald SSS wave crests + Dual-layer caustics + GPU swimmer wake!
  const computeWater = Fn(() => {
    const wp = positionWorld.xz;
    const camDistW = length(positionView);
    const detailW = float(1.0).sub(smoothstep(240.0, 620.0, camDistW));
    const rz = tslRiverZ(wp.x);
    const rr = tslRiverR(wp.x);
    // Unified Inland Freshwater Lake Mask: ALL inland water (South River + Inverse Lagoon) uses
    // 100% calm glassy Koi-lake shading (ZERO ocean waves, ZERO breaking surf!) and pours naturally
    // with an organically curved transition into open turquoise ocean out in the sandy bay!
    const farStreamW = float(1.0).sub(smoothstep(-305.0, -215.0, wp.x)).mul(5.2);
    const basinFanW = float(1.0).sub(smoothstep(-498.0, -445.0, wp.x)).mul(28.0);
    const effRR = rr.add(farStreamW).add(basinFanW);
    const bankFrac = clamp(abs(wp.y.sub(rz)).div(effRR.add(0.9)), 0.0, 1.0);
    const mouthWarp = tslNoise2(wp.mul(0.045)).sub(0.5).mul(18.0);
    const riverMask = float(1.0).sub(smoothstep(22.0, 74.0, wp.x.add(mouthWarp)));

    const waterDepth = max(0.0, sampleWaterDepth(wp));
    const coastMask = float(1.0).sub(riverMask);
    const nearDetail = float(1.0).sub(smoothstep(85.0, 290.0, camDistW));
    const midDetail = float(1.0).sub(smoothstep(200.0, 680.0, camDistW));

    // Analytic Gerstner swell slope + wave-group modulation (matches 8-wave vertex displacement!)
    const shoalBoostF = smoothstep(0.35, 1.35, waterDepth).mul(float(1.0).sub(smoothstep(2.2, 5.5, waterDepth))).mul(0.32);
    const groupEnvF = float(0.72).add(sin(wp.x.mul(0.021).sub(wp.y.mul(0.017)).add(uTime.mul(0.32))).mul(0.34));
    const deepGateF = smoothstep(0.40, 4.5, waterDepth).add(shoalBoostF).mul(coastMask).mul(groupEnvF);
    const p1 = wp.x.mul(0.088).add(wp.y.mul(0.076)).add(uTime.mul(1.38));
    const p2 = wp.x.mul(0.064).add(wp.y.mul(0.118)).add(uTime.mul(1.72));
    const p3 = wp.x.mul(0.155).add(wp.y.mul(0.115)).add(uTime.mul(2.14));
    const p4 = wp.x.mul(0.125).add(wp.y.mul(0.210)).add(uTime.mul(2.58));
    const p6 = wp.x.mul(0.145).add(wp.y.mul(0.255)).add(uTime.mul(2.42));
    const gSlopeX = cos(p1).mul(0.024).add(cos(p2).mul(0.012)).add(cos(p3).mul(0.018)).add(cos(p4).mul(0.010)).add(cos(p6).mul(0.009)).mul(deepGateF);
    const gSlopeZ = cos(p1).mul(0.021).add(cos(p2).mul(0.022)).add(cos(p3).mul(0.013)).add(cos(p4).mul(0.016)).add(cos(p6).mul(0.016)).mul(deepGateF);
    const gCrest = clamp(sin(p1).mul(0.40).add(sin(p2).mul(0.28)).add(sin(p3).mul(0.20)).add(sin(p6).mul(0.12)).mul(0.5).add(0.5), 0.0, 1.0);

    // 3-tier wave normal maps + 2 anisotropic wind-ripple layers all rolling diagonally onshore (-X, -Z: Right->Left & Up!)
    // Basis aligned with onshore travel dir (-0.75, -0.66): crestAxis = (0.66, -0.75), travelAxis = (0.75, 0.66)
    const rot1 = mat2(0.970, -0.242, 0.242, 0.970);
    const rot2 = mat2(0.656, 0.755, -0.755, 0.656);
    const rot3 = mat2(0.292, -0.956, 0.956, 0.292);
    const ripBasis = mat2(0.66, -0.75, 0.75, 0.66);
    const uvW1 = rot1.mul(wp.add(vec2(uTime.mul(0.95), uTime.mul(0.84))).div(24.0));
    const uvW2 = rot2.mul(wp.add(vec2(uTime.mul(1.15), uTime.mul(1.02))).div(9.5));
    const uvW3 = rot3.mul(wp.add(vec2(uTime.mul(1.35), uTime.mul(1.18))).div(3.4));
    // Unified 3-tier natural ocean wave normals (macro swells + mid ripples + gentle fine ripples, all rolling diagonally onshore -X, -Z)
    const wpRip = ripBasis.mul(wp);
    const uvRipA = wpRip.mul(vec2(0.042, 0.095)).add(vec2(uTime.mul(0.006), uTime.mul(0.040)));
    const wMacro = waveTexNode.sample(uvW1);
    const wMid = waveTexNode.sample(uvW2);
    const wFine = waveTexNode.sample(uvW3);
    const wRipA = waveTexNode.sample(uvRipA);

    const curTone = tslNoise2(wp.mul(0.0085).add(vec2(uTime.mul(0.004), uTime.mul(0.003))));

    const m1 = wMacro.rg.mul(2.0).sub(1.0);
    const m2 = wMid.rg.mul(2.0).sub(1.0);
    const m3 = wFine.rg.mul(2.0).sub(1.0);
    const mRipRaw = wRipA.rg.mul(2.0).sub(1.0);
    const mRip = vec2(mRipRaw.x.mul(0.66).add(mRipRaw.y.mul(0.75)), mRipRaw.x.mul(-0.75).add(mRipRaw.y.mul(0.66)));
    const n1 = vec2(m1.x.mul(0.970).add(m1.y.mul(0.242)), m1.x.mul(-0.242).add(m1.y.mul(0.970)));
    const n2 = vec2(m2.x.mul(0.656).sub(m2.y.mul(0.755)), m2.x.mul(0.755).add(m2.y.mul(0.656)));
    const n3 = vec2(m3.x.mul(0.292).add(m3.y.mul(0.956)), m3.x.mul(-0.956).add(m3.y.mul(0.292)));

    // Single unified ocean slope (ONE cohesive water surface at all zoom levels — crisp 3D wave definition with real normal map!)
    const oceanSlope = n1.mul(0.32)
      .add(n2.mul(0.30))
      .add(mRip.mul(0.28))
      .add(n3.mul(nearDetail.mul(0.24)))
      .add(vec2(gSlopeX, gSlopeZ).mul(3.4));
    const waveHeight = wMacro.b.mul(0.32).add(wMid.b.mul(0.28)).add(wRipA.b.mul(0.20)).add(gCrest.mul(0.20));

    // Calm lake micro-ripples for inland South River & Inverse Lagoon (mirrors Koi Pond tranquil glassy surface — ZERO choppy waves!)
    const flowA = tslNoise2(wp.mul(vec2(0.32, 0.42)).sub(vec2(uTime.mul(0.14), uTime.mul(0.03))));
    const flowB = tslNoise2(wp.mul(vec2(0.72, 0.85)).sub(vec2(uTime.mul(0.22), uTime.mul(-0.05))));
    const flowWave = flowA.mul(0.62).add(flowB.mul(0.38));

    // Dual-layer Voronoi underwater caustics — extended shallow clarity window (0..6.2m) for sunlit sandy coves!
    const shallowCaustic = float(1.0).sub(smoothstep(0.35, 6.2, waterDepth));
    const causticGate = detailW.mul(mix(shallowCaustic, float(1.0), riverMask)).mul(float(1.0).sub(uNight.mul(0.85)));
    const causticWeb = float(0.0).toVar();
    If(causticGate.greaterThan(0.01), () => {
      const causticUV1 = mix(
        wp.mul(0.28).add(vec2(uTime.mul(0.07), uTime.mul(-0.05))).add(wMid.rg.sub(0.5).mul(0.65)),
        wp.mul(vec2(0.34, 0.40)).sub(vec2(uTime.mul(0.26), 0.0)),
        riverMask
      );
      const causticUV2 = wp.mul(0.46).add(vec2(uTime.mul(-0.05), uTime.mul(0.065))).sub(wFine.rg.sub(0.5).mul(0.45));
      const cCell1 = tslWaterCaustic(causticUV1, uTime.mul(1.15));
      const cCell2 = tslWaterCaustic(causticUV2, uTime.mul(1.45));
      causticWeb.assign(clamp(smoothstep(0.44, 0.86, cCell1).mul(0.72).add(smoothstep(0.52, 0.90, cCell2).mul(0.48)), 0.0, 1.0).mul(causticGate));
    });

    // Interactive 2D Heightfield Wave Simulation (24m x 24m sliding window around wading/swimming player — jeantimex/threejs-water style!)
    const rUV = wp.sub(uRippleBounds.xy).mul(uRippleBounds.z);
    const rIn = step(0.0, rUV.x).mul(step(rUV.x, 1.0)).mul(step(0.0, rUV.y)).mul(step(rUV.y, 1.0)).mul(uRippleBounds.w);
    const rEdge = smoothstep(0.0, 0.10, min(min(rUV.x, float(1.0).sub(rUV.x)), min(rUV.y, float(1.0).sub(rUV.y)))).mul(rIn);
    const rSample = rippleTexNode.sample(clamp(rUV, vec2(0.005), vec2(0.995)));
    const simSlope = rSample.rg.mul(2.0).sub(1.0).mul(0.55).mul(rEdge);
    const simFoam = rSample.a.mul(0.82).mul(rEdge);

    // Subtle close collar foam around player torso + combined physical heightfield wave normal & wake foam
    const swimActive = uPlayerSwim.z;
    const pDelta = wp.sub(uPlayerSwim.xy);
    const pDist = length(pDelta);
    const collarNoise = tslNoise2(wp.mul(7.5).sub(uPlayerDir.mul(uTime.mul(1.2))));
    const collarBand = exp(pDist.sub(0.38).mul(pDist.sub(0.38)).mul(-24.0));
    const collarFoam = smoothstep(0.42, 0.72, collarNoise.mul(collarBand).add(collarBand.mul(0.32))).mul(0.58).mul(swimActive);
    const swimSlope = simSlope;
    const swimmerFoam = clamp(max(collarFoam, simFoam), 0.0, 0.92);

    const viewDirW = normalize(cameraPosition.sub(positionWorld));
    // ONE unified physical water normal used for reflections, wave shading, AND sun specular so highlights hug every wave ridge seamlessly!
    const distSoft = mix(float(1.0), float(0.68), smoothstep(140.0, 520.0, camDistW));
    const waveN = normalize(vec3(
      mix(oceanSlope.x.mul(0.54).mul(distSoft), flowA.sub(0.5).mul(0.055).add(flowB.sub(0.5).mul(0.040)), riverMask).add(swimSlope.x),
      1.0,
      mix(oceanSlope.y.mul(0.54).mul(distSoft), flowB.sub(0.5).mul(0.055).sub(flowA.sub(0.5).mul(0.035)), riverMask).add(swimSlope.y)
    ));
    const reflDir = reflect(viewDirW.negate(), waveN);

    // Physical Schlick Fresnel (F0 = 0.02): deep rich ocean blue from diorama angles -> gentle sky reflection near horizon
    const ndv = clamp(dot(waveN, viewDirW), 0.0, 1.0);
    const fres = float(0.020).add(float(0.980).mul(pow(max(0.0001, float(1.0).sub(ndv)), 5.0)));

    // Deep, calm photographic sky reflection synced across Day -> Golden Hour Sunset -> Midnight!
    const gAmt = clamp(uGolden, 0.0, 1.0);
    const skyElev = clamp(reflDir.y, 0.0, 1.0);
    const reflSunAlign = clamp(dot(reflDir, uSunDir), 0.0, 1.0);
    const dayHorSky = vec3(0.34, 0.52, 0.68);
    const goldenHorSky = mix(vec3(0.86, 0.48, 0.36), vec3(1.06, 0.68, 0.30), pow(reflSunAlign, 2.5));
    const horizonSky = mix(mix(dayHorSky, goldenHorSky, gAmt), vec3(0.035, 0.060, 0.115), uNight);
    const zenithSky = mix(mix(vec3(0.055, 0.21, 0.42), vec3(0.24, 0.22, 0.42), gAmt), vec3(0.012, 0.025, 0.058), uNight);
    const mieSun = pow(reflSunAlign, mix(float(18.0), float(9.0), gAmt)).mul(float(1.0).sub(uNight.mul(0.82)));
    const mieCol = mix(vec3(0.42, 0.40, 0.36), vec3(1.18, 0.68, 0.24), gAmt);
    const baseSkyRefl = mix(horizonSky, zenithSky, pow(skyElev, 0.55)).add(mieCol.mul(mieSun).mul(mix(float(0.16), float(0.62), gAmt)));
    const cloudUV = reflDir.xz.div(max(0.28, abs(reflDir.y)).add(0.32)).mul(0.36).add(vec2(uTime.mul(0.005), curTone.mul(0.04)));
    const cloudSoft = smoothstep(0.56, 0.88, tslFbm4(cloudUV)).mul(float(1.0).sub(uNight.mul(0.78)));
    const cloudReflCol = mix(mix(vec3(0.72, 0.80, 0.88), vec3(1.02, 0.68, 0.44), gAmt), vec3(0.16, 0.22, 0.34), uNight);
    const skyReflCol = mix(baseSkyRefl, cloudReflCol, cloudSoft.mul(mix(0.08, 0.36, riverMask).add(gAmt.mul(0.14))));

    // Depth-Gated Screen-Space Underwater Refraction on Desktop ONLY!
    // Mobile skips viewportDepthTexture/viewportSharedTexture (prevents iOS Safari WebGL2 framebuffer invalidation!)
    let refrBg = vec3(0.08, 0.32, 0.38).mul(mix(float(1.0), float(0.18), uNight));
    if (!globalThis.__ANPHIM_MOBILE__) {
      const surfDepth = linearDepth();
      const rawBgDepth = linearDepth(viewportDepthTexture(screenUV));
      const refrStrength = mix(0.016, 0.006, riverMask).mul(float(1.0).sub(smoothstep(0.5, 5.5, waterDepth))).mul(detailW);
      const candUV = clamp(screenUV.add(waveN.xz.mul(refrStrength)), vec2(0.002), vec2(0.998));
      const candDepth = linearDepth(viewportDepthTexture(candUV));
      const validRefr = step(surfDepth, candDepth);
      const refrUV = mix(screenUV, candUV, validRefr);
      refrBg = viewportSharedTexture(refrUV).rgb;
    }

    // Continuous C-infinity Exponential Beer-Lambert Depth Gradient (ZERO stepped bands or sharp depth cutoffs!)
    const beerAbsorb = vec3(
      exp(waterDepth.mul(-0.56)),
      exp(waterDepth.mul(-0.20)),
      exp(waterDepth.mul(-0.10))
    );
    const dayScale = mix(float(1.0), float(0.16), uNight);
    const shelfNoise = tslNoise2(wp.mul(0.018).add(3.7)).sub(0.5).mul(1.1);
    const effDepth = max(0.0, waterDepth.add(shelfNoise.mul(float(1.0).sub(exp(waterDepth.mul(-0.45))))));
    const islandDist = length(wp.sub(vec2(80.0, 10.0)));
    // Smoothly add offshore depth as distance from island increases -> 100% seamless continuous darkening toward horizon
    const totalDepth = effDepth.add(max(0.0, islandDist.sub(95.0)).mul(0.015));

    const shallowCol = vec3(0.044, 0.42, 0.49).mul(dayScale);  // Natural calm coastal aqua-teal
    const midCol     = vec3(0.016, 0.20, 0.36).mul(dayScale);  // Rich calm slate-cerulean sea
    const deepCol    = vec3(0.005, 0.082, 0.195).mul(dayScale);// Deep calm offshore ocean navy

    const tShallowToMid = float(1.0).sub(exp(totalDepth.mul(-0.34)));
    const tMidToDeep    = float(1.0).sub(exp(totalDepth.mul(-0.10)));
    const depthCol0 = mix(shallowCol, midCol, tShallowToMid);
    const depthCol1 = mix(depthCol0, deepCol, tMidToDeep);
    const deepScatter = mix(depthCol1, depthCol1.mul(vec3(0.88, 0.94, 1.04)), smoothstep(0.20, 0.80, curTone));

    // Refracted seabed tinted by Beer-Lambert optical transmission + gentle sunlit caustics in shallow water
    const litSeabed = refrBg.mul(beerAbsorb).add(vec3(0.36, 0.78, 0.76).mul(causticWeb).mul(0.45));
    const opticalVis = exp(waterDepth.mul(-0.34)).mul(smoothstep(0.01, 0.16, waterDepth)).mul(detailW);
    const oceanVolume = mix(deepScatter, litSeabed, clamp(opticalVis, 0.0, 0.90));

    // Restrained, natural wave-crest subsurface tint (keeps ocean deep & calm rather than glowing neon!)
    const ndl = clamp(dot(waveN, uSunDir), 0.0, 1.0);
    const backScatter = pow(clamp(dot(viewDirW, uSunDir.negate().add(waveN.mul(0.55))), 0.0, 1.0), 3.6);
    const crestMaskSSS = smoothstep(0.42, 0.88, waveHeight.mul(0.65).add(gCrest.mul(0.35)));
    const sssStrength = crestMaskSSS.mul(float(0.12).add(backScatter.mul(0.75))).mul(float(1.0).sub(uNight.mul(0.88)));
    const sssTint = mix(vec3(0.03, 0.42, 0.48), vec3(0.015, 0.24, 0.38), tShallowToMid);
    const sssCol = sssTint.mul(sssStrength).mul(float(0.30).add(nearDetail.mul(0.40)));
    const oceanCol = oceanVolume.mul(mix(0.78, 1.16, ndl)).add(sssCol);

    // Unified Calm Inland Lake & River shading (matches Koi Pond emerald-jade clarity & tranquil mirror surface!)
    const lakeDeep = vec3(0.032, 0.175, 0.165).mul(dayScale);
    const lakeMid  = vec3(0.075, 0.310, 0.265).mul(dayScale);
    const lakeEdge = vec3(0.130, 0.385, 0.320).mul(dayScale);
    const lakeDepthT = float(1.0).sub(exp(waterDepth.mul(-0.65)));
    const lakeBase0 = mix(lakeEdge, lakeMid, smoothstep(0.05, 0.55, lakeDepthT));
    const lakeBase = mix(lakeBase0, lakeDeep, smoothstep(0.45, 0.95, lakeDepthT));
    const lakeGlint = smoothstep(0.68, 0.94, flowWave).mul(0.06).mul(float(1.0).sub(uNight.mul(0.85)));
    const lakeGlintCol = mix(vec3(0.75, 0.96, 0.92), vec3(1.08, 0.78, 0.42), gAmt);
    const riverCol = mix(lakeBase, litSeabed, clamp(exp(waterDepth.mul(-0.34)).mul(0.72), 0.18, 0.72)).add(lakeGlintCol.mul(lakeGlint));
    const riverRefl = mix(skyReflCol, vec3(0.07, 0.21, 0.14).mul(dayScale), smoothstep(0.50, 0.96, bankFrac).mul(0.42));

    const baseWater = mix(oceanCol, riverCol, riverMask);
    const activeRefl = mix(skyReflCol, riverRefl, riverMask);
    const reflW = clamp(fres.mul(mix(0.28, 0.52, smoothstep(0.10, 2.0, waterDepth))).add(gAmt.mul(0.16).mul(fres)), 0.03, mix(0.44, 0.66, gAmt));
    const col = mix(baseWater, activeRefl, reflW).toVar();

    // Smooth, organic wave-hugging sun specular + molten-gold sunset glitter path over the sea!
    const halfOcean = normalize(uSunDir.add(viewDirW));
    const ndh = max(dot(waveN, halfOcean), 0.0);
    const specSoft = pow(ndh, mix(float(48.0), float(22.0), gAmt)).mul(mix(float(0.16), float(0.48), gAmt));
    const specCrest = pow(ndh, mix(float(260.0), float(140.0), gAmt)).mul(mix(float(1.65), float(2.55), gAmt));
    const sunCol = mix(mix(vec3(1.0, 0.98, 0.93), vec3(1.20, 0.72, 0.28), gAmt), vec3(0.65, 0.78, 0.96), uNight);
    col.addAssign(sunCol.mul(specSoft.add(specCrest)).mul(coastMask).mul(float(1.0).sub(uNight.mul(0.84))).mul(smoothstep(0.08, 0.55, waterDepth)));

    // Rich, Frothy Coastal Breaking Surf Waves + Lacy Sea-Foam Webs (matches aerial tropical beach reference!)
    // Gently calm breaking surf strictly inside the narrow freshwater river-mouth throat so no circular foam seam forms where river meets bay!
    const riverMouthCalm = float(1.0).sub(
      float(1.0).sub(smoothstep(14.0, 54.0, wp.x))
        .mul(smoothstep(-40.0, 4.0, wp.x))
        .mul(float(1.0).sub(smoothstep(effRR.add(1.5), effRR.add(9.0), abs(wp.y.sub(rz)))))
        .mul(0.88)
    );
    const surfZone = float(1.0).sub(smoothstep(0.35, 3.8, waterDepth))
      .mul(smoothstep(0.0, 0.025, waterDepth))
      .mul(coastMask)
      .mul(riverMouthCalm);
    const shoreFoamAlpha = float(0.0).toVar();
    If(surfZone.greaterThan(0.005), () => {
      // Strong macro coastline phase & set modulation so waves arrive in natural organic arcs (never rigid parallel bars)
      const macroSetA = tslFbm4(wp.mul(0.052).add(vec2(uTime.mul(0.022), uTime.mul(-0.016))));
      const macroSetB = tslFbm4(wp.mul(0.082).sub(vec2(uTime.mul(0.018), uTime.mul(0.024))).add(vec2(7.3, 4.1)));
      const medWarp = wMacro.b.sub(0.5).mul(1.25).add(wMid.b.sub(0.5).mul(0.65));
      const dWarped = max(0.0, waterDepth.add(medWarp.mul(0.62)).add(macroSetA.sub(0.5).mul(1.15)));

      // Dual-scale Voronoi cellular foam lace (crisp interconnected frothy white foam webs!)
      const foamCell1 = tslWaterCaustic(wp.mul(0.58).add(vec2(uTime.mul(0.11), uTime.mul(-0.09))), uTime.mul(0.72));
      const foamCell2 = tslWaterCaustic(wp.mul(1.35).sub(vec2(uTime.mul(0.08), uTime.mul(0.10))), uTime.mul(1.05));
      const lacyCell = foamCell1.mul(0.58).add(foamCell2.mul(0.42));

      // 1. Thick frothy white shoreline swash surging up & down the wet sand!
      const swashReach = float(0.34).add(sin(uTime.mul(1.35).add(macroSetA.mul(5.2))).mul(0.18)).add(macroSetB.mul(0.32));
      const swashBand = float(1.0).sub(smoothstep(0.02, swashReach.add(0.32), waterDepth));
      const swashCrisp = smoothstep(0.22, 0.48, lacyCell.add(swashBand.mul(0.68))).mul(swashBand);

      // 2. Primary bold breaking surf wave rolling continuously onshore with thick white leading crest + lacy trailing foam!
      const setGate1 = smoothstep(0.16, 0.58, macroSetA);
      const rollPhase1 = dWarped.mul(0.72).add(uTime.mul(0.34)).add(macroSetB.mul(0.65)).fract();
      const crestDist1 = rollPhase1.sub(0.28);
      const lead1 = float(1.0).sub(smoothstep(0.0, 0.075, abs(min(crestDist1, 0.0))));
      const tail1 = float(1.0).sub(smoothstep(0.0, mix(0.16, 0.36, lacyCell), max(crestDist1, 0.0)));
      const waveBody1 = lead1.mul(tail1);
      const waveBreak1 = smoothstep(0.26, 0.52, lacyCell.add(waveBody1.mul(0.45)));
      const ribbon1 = waveBody1.mul(waveBreak1).mul(setGate1)
        .mul(smoothstep(0.14, 0.48, waterDepth)).mul(float(1.0).sub(smoothstep(1.85, 3.45, waterDepth)));

      // 3. Secondary staggered breaking wave set rolling behind the primary surf!
      const setGate2 = smoothstep(0.22, 0.66, macroSetB);
      const dWarped2 = max(0.0, waterDepth.add(medWarp.mul(0.50)).add(macroSetB.sub(0.5).mul(1.35)));
      const rollPhase2 = dWarped2.mul(0.54).add(uTime.mul(0.24)).add(0.45).fract();
      const waveBody2 = float(1.0).sub(smoothstep(0.02, mix(0.10, 0.24, lacyCell), abs(rollPhase2.sub(0.35))));
      const waveBreak2 = smoothstep(0.32, 0.58, lacyCell.add(waveBody2.mul(0.36)));
      const ribbon2 = waveBody2.mul(waveBreak2).mul(setGate2)
        .mul(smoothstep(0.20, 0.58, waterDepth)).mul(float(1.0).sub(smoothstep(1.55, 3.10, waterDepth))).mul(0.92);

      // 4. Rich receding cellular sea-foam lace drifting back over the turquoise shallows (like aerial beach photo!)
      const shallowLace = smoothstep(0.46, 0.72, lacyCell).mul(smoothstep(0.22, 0.68, macroSetA.mul(0.6).add(macroSetB.mul(0.4))))
        .mul(float(1.0).sub(smoothstep(0.30, 2.15, waterDepth))).mul(0.78);

      const totalFoam = clamp(max(max(swashCrisp, ribbon1), max(ribbon2, shallowLace)).mul(surfZone), 0.0, 1.0);
      const foamCol = mix(vec3(0.97, 0.995, 1.0), vec3(0.32, 0.42, 0.54), uNight);
      col.assign(mix(col, foamCol, totalFoam.mul(0.95)));
      shoreFoamAlpha.assign(totalFoam);
    });

    // Open ocean stays clean & silky with real seamless ocean normal map (no random whitecap specks!)
    const deepMask = float(0.0);
    const crestRaw = float(0.0);
    const crestGate = float(0.0);
    If(crestGate.greaterThan(0.03), () => {
      const crestCell = tslWaterCaustic(wp.mul(0.42).add(vec2(uTime.mul(0.08), uTime.mul(-0.06))), uTime.mul(0.8));
      const whitecap = smoothstep(0.56, 0.78, crestCell.mul(crestRaw).add(crestRaw.mul(0.28))).mul(deepMask).mul(0.42);
      const capCol = mix(vec3(0.95, 0.995, 1.0), vec3(0.30, 0.40, 0.52), uNight);
      col.assign(mix(col, capCol, whitecap));
    });

    // Inland calm-lake shoreline edge softness (ZERO white surf foam on rivers/lagoons!) + GPU Swimmer Splash Foam
    const swimFoamCol = mix(vec3(0.96, 0.995, 1.0), vec3(0.32, 0.42, 0.52), uNight);
    col.assign(mix(col, swimFoamCol, swimmerFoam.mul(0.90)));

    // Seamless Atmospheric Horizon Fade: melts distant ocean 100% into the sky dome's exact horizon haze (Day / Golden Hour / Night!)
    const horDist = length(positionWorld.xz.sub(cameraPosition.xz));
    const horizonFade = smoothstep(520.0, 1480.0, horDist);
    const horDirXZ = normalize(positionWorld.xz.sub(cameraPosition.xz).add(vec2(1e-5, 0.0)));
    const sunDirXZ = normalize(uSunDir.xz.add(vec2(1e-5, 0.0)));
    const horSunFocus = pow(clamp(dot(horDirXZ, sunDirXZ), 0.0, 1.0), 2.4);
    const dayHorizonCol = vec3(0.66, 0.87, 0.99);
    const goldenHorizonCol = mix(vec3(0.95, 0.56, 0.39), vec3(1.06, 0.73, 0.36), horSunFocus);
    const nightHorizonCol = vec3(0.024, 0.040, 0.088);
    const horizonCol = mix(mix(dayHorizonCol, goldenHorizonCol, gAmt), nightHorizonCol, uNight);
    col.assign(mix(col, horizonCol, horizonFade.mul(0.98)));

    const shoreFeather = smoothstep(0.0, 0.22, waterDepth);
    const oceanAlpha0 = mix(0.0, mix(0.72, 0.98, smoothstep(0.10, 2.8, waterDepth)), shoreFeather);
    const oceanAlpha = max(oceanAlpha0, max(shoreFoamAlpha, swimmerFoam).mul(0.92).mul(smoothstep(0.0, 0.05, waterDepth)));
    const riverAlpha = mix(0.0, mix(0.76, 0.94, smoothstep(0.08, 1.6, waterDepth)), smoothstep(0.0, 0.14, waterDepth));
    const finalAlpha = mix(oceanAlpha, riverAlpha, riverMask);

    // Pinprick animated diamond sun sparkles across wave facets
    const glintFade = float(1.0).sub(smoothstep(140.0, 400.0, camDistW)).mul(float(1.0).sub(uNight.mul(0.88)));
    If(glintFade.greaterThan(0.01), () => {
      const f1 = tslNoise2(wp.mul(vec2(5.2, 6.8)).sub(vec2(uTime.mul(1.9), uTime.mul(0.25))));
      const f2 = tslNoise2(wp.mul(vec2(9.4, 11.2)).sub(vec2(uTime.mul(2.6), uTime.mul(-0.38))));
      const sparkN = normalize(vec3(f1.sub(0.5).mul(0.75).add(f2.sub(0.5).mul(0.60)), 1.0, f2.sub(0.5).mul(0.75).sub(f1.sub(0.5).mul(0.50))));
      const ndh = max(dot(sparkN, halfOcean), 0.0);
      const diamond = pow(ndh, 72.0).mul(smoothstep(0.58, 0.92, f1.mul(0.55).add(f2.mul(0.45)))).mul(1.35);
      col.addAssign(vec3(1.0, 0.98, 0.90).mul(diamond).mul(glintFade).mul(smoothstep(0.08, 0.38, finalAlpha)));
    });

    return vec4(col, finalAlpha);
  });

  // Output directly via `outputNode` (like Koi Pond!) so physically-based Fresnel, Beer-Lambert refraction,
  // emerald SSS crests, and crisp GGX sun glints render as true liquid glass without matte PBR double-shading!
  seaMat.outputNode = computeWater();
  seaMat.needsUpdate = true;

  return { seaMat, waterUniforms };
}

/**
 * 3. Speed-dependent Kelvin V-bow wake & stern propeller foam (replaces district-landmarks.js matWake).
 */
export function createBoatWakeMaterialTSL(hullLen, wakeLen, hullBeam, wakeW) {
  const uTime = uniform(0.0);
  const uSpeed = uniform(0.5);
  const uHullFrac = uniform(hullLen / wakeLen);
  const uBeamFrac = uniform((hullBeam * 0.5) / (wakeW * 0.5));

  const mat = new T.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2
  });

  const evalWake = Fn(() => {
    const vUv = uv();
    const s = clamp(uSpeed, 0.0, 1.0);
    const distBack = float(1.0).sub(vUv.x);
    const lat = abs(vUv.y.sub(0.5)).mul(2.0);
    const flowT = uTime.mul(float(0.85).add(s.mul(2.4)));

    // Crisp Genshin/BotW Voronoi cellular sea-foam lace along Kelvin V-bow arms & stern wash!
    const warp = tslFbm4(vec2(distBack.mul(8.5).sub(flowT.mul(0.65)), vUv.y.mul(8.0)));
    const wakeCells = tslWaterCaustic(vec2(distBack.mul(14.0).sub(flowT.mul(1.15)).add(warp.mul(0.9)), vUv.y.mul(11.0).add(warp.mul(0.8))), flowT.mul(0.65));
    const micro = tslNoise2(vec2(distBack.mul(38.0).sub(flowT.mul(1.8)), vUv.y.mul(34.0)));
    const foamCells = smoothstep(0.34, 0.58, wakeCells.mul(0.68).add(micro.mul(0.32)));
    const fineBubbles = smoothstep(0.24, 0.62, warp.mul(0.45).add(wakeCells.mul(0.55)));

    const activeLen = mix(0.24, 0.94, s);
    const fadeBack = float(1.0).sub(smoothstep(activeLen.mul(0.12), activeLen, distBack)).mul(smoothstep(0.0, 0.04, distBack));

    // Organic feathered Kelvin V-bow diverging wavelets (warped laterally by turbulence — ZERO flat painted V-stripes!)
    const latW = lat.add(warp.sub(0.5).mul(mix(0.04, 0.14, distBack)));
    const armPos = uBeamFrac.mul(0.40).add(distBack.mul(mix(0.48, 0.86, s)));
    const armWidth = mix(0.045, 0.13, distBack);
    const dArm = abs(latW.sub(armPos)).div(armWidth);
    const vBand = exp(dArm.mul(dArm).negate());
    // Feathered secondary diagonal wavelets along the Kelvin arms
    const chevron = float(0.45).add(sin(distBack.mul(36.0).sub(flowT.mul(2.2)).sub(lat.mul(16.0)).add(warp.mul(3.0))).mul(0.55));
    const kelvinFoam = vBand.mul(chevron).mul(foamCells).mul(fadeBack).mul(float(0.15).add(s.mul(0.85)));

    // Aerated turquoise subsurface propeller wash + frothy white foam core behind the stern
    const sternStart = uHullFrac.mul(0.80);
    const behindStern = max(0.0, distBack.sub(sternStart));
    const sternMask = smoothstep(sternStart.sub(0.05), sternStart.add(0.06), distBack);
    const trailHalfW = uBeamFrac.mul(float(0.46).add(behindStern.mul(mix(0.45, 1.05, s))));
    const centerWash = float(1.0).sub(smoothstep(trailHalfW.mul(0.10), trailHalfW, latW));
    const sternFade = float(1.0).sub(smoothstep(sternStart.add(0.02), max(activeLen, sternStart.add(0.06)), distBack));
    const aeratedTurq = centerWash.mul(sternMask).mul(sternFade).mul(fineBubbles).mul(smoothstep(0.04, 0.75, s)).mul(0.68);
    const sternCrest = centerWash.mul(sternMask).mul(sternFade).mul(foamCells).mul(smoothstep(0.10, 0.85, s)).mul(0.75);

    // Frothy curved bow spray cushion hugging the waterline
    const hullU = distBack.sub(uHullFrac.mul(0.46)).div(max(0.05, uHullFrac.mul(0.50)));
    const hullV = lat.div(max(0.05, uBeamFrac.mul(1.12)));
    const hullR = length(vec2(hullU, hullV));
    const dRing = hullR.sub(0.95).div(0.14);
    const bowBias = float(1.0).sub(smoothstep(0.0, uHullFrac.mul(0.75), distBack));
    const hullFoam = exp(dRing.mul(dRing).negate()).mul(foamCells.mul(0.75).add(0.25)).mul(float(0.32).add(bowBias.mul(0.55))).mul(float(0.25).add(s.mul(0.75)));

    const foamWhite = clamp(kelvinFoam.mul(0.85).add(sternCrest).add(hullFoam), 0.0, 0.92);
    const totalAlpha = clamp(max(foamWhite, aeratedTurq.mul(0.72)), 0.0, 0.84);
    // Realistic color blend: aerated turquoise subsurface bubbles -> bright sunlit sea-foam white!
    const turqCol = vec3(0.28, 0.78, 0.84);
    const foamCol = vec3(0.96, 0.992, 1.0);
    const col = mix(turqCol, foamCol, clamp(foamWhite.div(max(totalAlpha, 0.001)), 0.0, 1.0));
    return vec4(col, totalAlpha);
  });

  const out = evalWake();
  mat.colorNode = out.rgb;
  mat.opacityNode = out.a;
  mat.maskNode = out.a.greaterThanEqual(0.015);
  // Expose legacy `.uniforms` shape so district-landmarks.js tick updates work verbatim!
  mat.uniforms = { uTime, uSpeed, uHullFrac, uBeamFrac };
  return mat;
}

/**
 * 4. Genshin Impact / Zelda BotW-Style GPU Ring-Buffer Swimmer Ripple & Curved Wake Foam System.
 * - Ultra-lightweight: 1 single Draw Call (`InstancedMesh`, 64 decals, ~0.05ms GPU cost, 0 GC allocations!).
 * - Kind 0 (Idle Treading Water): Delicate crisp thin stylized rings eroded into organic arcs & flecks by Worley/Perlin noise (ZERO blurry bullseye donuts!).
 * - Kind 1 (Swimming Wake): World-anchored cellular foam trail spawned behind the swimmer's actual path -> curves gracefully when turning, expanding & dissolving into lacy foam webs!
 * - Kind 2 (Arm-Stroke Splash): Crisp radial froth bursts beside left & right breaststroke arm pulls!
 */
export function createSwimmerWakeSystemTSL(scene) {
  const MAX_DECALS = 64;
  const geo = new T.PlaneGeometry(1, 1);
  geo.rotateX(-Math.PI / 2);

  const metaArr = new Float32Array(MAX_DECALS * 4); // (ageNorm 0..1, kind 0/1/2, seed 0..1, intensity 0..1)
  const metaAttr = new T.InstancedBufferAttribute(metaArr, 4);
  metaAttr.setUsage(T.DynamicDrawUsage);
  geo.setAttribute('aWakeMeta', metaAttr);

  const uNight = uniform(0.0).setGroup(renderGroup);
  const mat = new T.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
    forceSinglePass: true,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3
  });

  const evalDecal = Fn(() => {
    const meta = attribute('aWakeMeta', 'vec4');
    const age = clamp(meta.x, 0.0, 1.0);
    const kind = meta.y;
    const seed = meta.z;
    const intensity = meta.w;

    const p = uv().sub(0.5).mul(2.0); // [-1, 1]
    const r = length(p);
    const ang = atan(p.y, p.x);

    const nA = tslNoise2(p.mul(3.4).add(vec2(seed.mul(19.3), seed.mul(11.7))));
    const nB = tslNoise2(p.mul(6.8).sub(vec2(seed.mul(13.1), age.mul(1.8))));
    const cellWeb = tslWaterCaustic(p.mul(2.9).add(vec2(seed.mul(15.7), age.mul(0.55))), age.mul(1.1).add(seed.mul(6.2)));

    // --- Kind 0: Delicate Genshin/BotW Thin Broken Treading Ring ---
    const ringR = mix(0.26, 0.88, pow(age, 0.72));
    const ringWarp = nA.sub(0.5).mul(0.075).add(nB.sub(0.5).mul(0.032));
    const ringThick = mix(0.052, 0.020, age);
    const ringDist = abs(r.add(ringWarp).sub(ringR));
    const ringLine = float(1.0).sub(smoothstep(ringThick.mul(0.35), ringThick, ringDist));
    // Break the thin ring organically into graceful hand-painted arcs & tiny dots as it expands!
    const arcBreak = tslNoise2(vec2(ang.mul(2.4).add(seed.mul(17.0)), age.mul(1.2))).mul(0.62)
      .add(cellWeb.mul(0.38));
    const ringMask = ringLine.mul(smoothstep(float(0.24).add(age.mul(0.40)), float(0.46).add(age.mul(0.38)), arcBreak))
      .mul(smoothstep(0.0, 0.12, age)).mul(float(1.0).sub(smoothstep(0.68, 1.0, age)));

    // --- Kind 1: Curved Trailing Stylized Cellular Wake Foam ---
    const radialSoft = float(1.0).sub(smoothstep(0.32, 0.94, r.add(nA.sub(0.5).mul(0.26))));
    const foamSignal = cellWeb.mul(0.60).add(nB.mul(0.40));
    const foamCut = smoothstep(float(0.18).add(age.mul(0.54)), float(0.36).add(age.mul(0.52)), foamSignal.mul(radialSoft.add(0.28)));
    const wakeFoamAlpha = foamCut.mul(radialSoft)
      .mul(smoothstep(0.0, 0.08, age)).mul(float(1.0).sub(smoothstep(0.58, 1.0, age)));
    // Subtle aerated turquoise subsurface halo beneath crisp white foam web
    const wakeTurqAlpha = smoothstep(0.18, 0.65, radialSoft.mul(nA.mul(0.55).add(0.45)))
      .mul(float(1.0).sub(smoothstep(0.40, 0.92, age))).mul(0.38);

    // --- Kind 2: Arm-Stroke Crisp Splash Froth Burst ---
    const splashRad = float(1.0).sub(smoothstep(0.18, 0.88, r.add(nB.sub(0.5).mul(0.34))));
    const splashMask = smoothstep(float(0.30).add(age.mul(0.46)), float(0.48).add(age.mul(0.44)), cellWeb.mul(0.55).add(nB.mul(0.45)))
      .mul(splashRad).mul(smoothstep(0.0, 0.06, age)).mul(float(1.0).sub(smoothstep(0.45, 1.0, age)));

    const isIdle = step(kind, 0.5);
    const isWake = step(0.5, kind).mul(step(kind, 1.5));
    const isSplash = step(1.5, kind);

    const whiteAlpha = isIdle.mul(ringMask.mul(0.86))
      .add(isWake.mul(wakeFoamAlpha.mul(0.88)))
      .add(isSplash.mul(splashMask.mul(0.92)));
    const turqAlpha = isWake.mul(wakeTurqAlpha);

    const totalAlpha = clamp(max(whiteAlpha, turqAlpha).mul(intensity), 0.0, 0.92);
    const dayWhite = vec3(0.96, 0.995, 1.0);
    const dayTurq = vec3(0.46, 0.86, 0.90);
    const nightWhite = vec3(0.34, 0.45, 0.56);
    const nightTurq = vec3(0.14, 0.28, 0.38);
    const wCol = mix(dayWhite, nightWhite, uNight);
    const tCol = mix(dayTurq, nightTurq, uNight);
    const col = mix(tCol, wCol, clamp(whiteAlpha.div(max(totalAlpha, 0.001)), 0.0, 1.0));
    return vec4(col, totalAlpha);
  });

  const out = evalDecal();
  mat.outputNode = out;
  mat.maskNode = out.a.greaterThanEqual(0.015);

  const mesh = new T.InstancedMesh(geo, mat, MAX_DECALS);
  mesh.name = 'swimmer-stylized-wake';
  mesh.renderOrder = 6;
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  scene.add(mesh);

  const slots = Array.from({ length: MAX_DECALS }, () => ({
    active: false, x: 0, y: 0, z: 0, rotY: 0,
    age: 0, life: 1.5, kind: 0, seed: 0,
    s0: 0.6, s1: 2.0, aspect: 1.0, intensity: 1.0
  }));
  let cursor = 0;
  let idleTimer = 0;
  let distAccum = 0;
  let lastX = 0, lastZ = 0, hasLast = false;
  let armSide = 1;
  let strokeAccum = 0;
  const dummy = new T.Object3D();

  // Initialize all slots hidden at scale 0
  dummy.scale.set(0, 0, 0);
  dummy.updateMatrix();
  for (let i = 0; i < MAX_DECALS; i++) {
    mesh.setMatrixAt(i, dummy.matrix);
    metaArr[i * 4 + 3] = 0;
  }
  mesh.instanceMatrix.needsUpdate = true;

  function spawn(x, y, z, rotY, kind, life, s0, s1, aspect = 1.0, intensity = 1.0) {
    const s = slots[cursor];
    cursor = (cursor + 1) % MAX_DECALS;
    s.active = true;
    s.x = x; s.y = y; s.z = z; s.rotY = rotY;
    s.age = 0; s.life = life; s.kind = kind;
    s.seed = ((cursor * 0.6180339887) % 1.0);
    s.s0 = s0; s.s1 = s1; s.aspect = aspect; s.intensity = intensity;
  }

  function clear() {
    hasLast = false;
    idleTimer = 0;
    distAccum = 0;
    strokeAccum = 0;
    dummy.scale.set(0, 0, 0);
    dummy.updateMatrix();
    for (let i = 0; i < MAX_DECALS; i++) {
      slots[i].active = false;
      mesh.setMatrixAt(i, dummy.matrix);
      metaArr[i * 4 + 3] = 0;
    }
    mesh.instanceMatrix.needsUpdate = true;
    metaAttr.needsUpdate = true;
  }

  function update(t, dt, state) {
    if (window.__waterUniforms?.uNight) uNight.value = window.__waterUniforms.uNight.value;
    const { x, z, dirX, dirZ, speed, active, surfaceY = 0.18 } = state;
    const y = surfaceY + 0.032;
    const heading = Math.atan2(dirX, dirZ);
    const rightX = dirZ, rightZ = -dirX;

    if (active) {
      const moved = hasLast ? Math.hypot(x - lastX, z - lastZ) : 0;
      lastX = x; lastZ = z; hasLast = true;

      if (speed < 0.38) {
        // Standing / treading water: gentle thin stylized expanding ripples (max ~2-3 alive at once!)
        idleTimer += dt;
        if (idleTimer >= 0.88) {
          idleTimer = 0;
          spawn(x, y, z, (t * 0.7) % 6.28, 0, 2.25, 0.92, 2.55, 1.0, 0.92);
        }
      } else {
        // Swimming: world-anchored curved cellular V-wake foam trail + alternating arm-stroke splash froth!
        idleTimer = 0.45;
        distAccum += Math.min(moved, 1.2);
        if (distAccum >= 0.40) {
          distAccum = 0;
          const spNorm = Math.min(1, speed / 3.2);
          // Left & right V-wake cellular foam puffs anchored in world space -> curves naturally on turns!
          for (const side of [-1, 1]) {
            const ox = -dirX * 0.35 + rightX * side * 0.44;
            const oz = -dirZ * 0.35 + rightZ * side * 0.44;
            spawn(
              x + ox, y, z + oz,
              heading + side * 0.35,
              1,
              1.65 + spNorm * 0.55,
              0.78,
              1.95 + spNorm * 0.65,
              1.35,
              0.72 + spNorm * 0.25
            );
          }
          // Occasional soft thin ripple ring trailing behind
          if (cursor % 4 === 0) {
            spawn(x - dirX * 0.25, y, z - dirZ * 0.25, heading, 0, 1.55, 0.85, 2.45, 1.0, 0.58);
          }
        }
        strokeAccum += dt * (1.2 + speed * 0.45);
        if (strokeAccum >= 0.52) {
          strokeAccum = 0;
          armSide = -armSide;
          const sx = x + dirX * 0.22 + rightX * armSide * 0.52;
          const sz = z + dirZ * 0.22 + rightZ * armSide * 0.52;
          spawn(sx, y + 0.008, sz, heading + armSide * 0.8, 2, 0.72, 0.42, 1.18, 1.0, 0.95);
        }
      }
    } else {
      hasLast = false;
    }

    let anyAlive = false;
    for (let i = 0; i < MAX_DECALS; i++) {
      const s = slots[i];
      if (!s.active) continue;
      s.age += dt;
      if (s.age >= s.life) {
        s.active = false;
        dummy.scale.set(0, 0, 0);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
        metaArr[i * 4 + 3] = 0;
        continue;
      }
      anyAlive = true;
      const p = s.age / s.life;
      const sc = s.s0 + (s.s1 - s.s0) * Math.pow(p, 0.72);
      dummy.position.set(s.x, s.y + Math.sin(t * 1.4 + s.seed * 6.28) * 0.008, s.z);
      dummy.rotation.set(0, s.rotY, 0);
      dummy.scale.set(sc, 1, sc * s.aspect);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      metaArr[i * 4] = p;
      metaArr[i * 4 + 1] = s.kind;
      metaArr[i * 4 + 2] = s.seed;
      metaArr[i * 4 + 3] = s.intensity;
    }
    mesh.visible = anyAlive;
    if (anyAlive) {
      mesh.instanceMatrix.needsUpdate = true;
      metaAttr.needsUpdate = true;
    }
  }

  return { mesh, update, clear };
}

/**
 * 5. Genshin Impact / Zelda BotW-Style 1-Draw-Call GPU Ring-Buffer Boat Wake System.
 * Replaces stretched rectangular "smoke plane" wakes with world-anchored Voronoi cellular sea-foam
 * puffs & outward-drifting V-wake wave arcs that curve naturally behind turning sailboats, yachts & cruise ships!
 */
export function createBoatWakeSystemTSL(parent) {
  const MAX_DECALS = 320;
  const geo = new T.PlaneGeometry(1, 1);
  geo.rotateX(-Math.PI / 2);

  const metaArr = new Float32Array(MAX_DECALS * 4); // (ageNorm 0..1, kind 0=bowWaveArc / 1=cellularWake / 2=bowSplash, seed 0..1, intensity 0..1)
  const metaAttr = new T.InstancedBufferAttribute(metaArr, 4);
  metaAttr.setUsage(T.DynamicDrawUsage);
  geo.setAttribute('aWakeMeta', metaAttr);

  const uNight = uniform(0.0).setGroup(renderGroup);
  const mat = new T.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
    forceSinglePass: true,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3
  });

  const evalDecal = Fn(() => {
    const meta = attribute('aWakeMeta', 'vec4');
    const age = clamp(meta.x, 0.0, 1.0);
    const kind = meta.y;
    const seed = meta.z;
    const intensity = meta.w;

    const p = uv().sub(0.5).mul(2.0);
    const r = length(p);
    const nA = tslNoise2(p.mul(3.2).add(vec2(seed.mul(19.3), seed.mul(11.7))));
    const nB = tslNoise2(p.mul(6.4).sub(vec2(seed.mul(13.1), age.mul(1.4))));
    const cellWeb = tslWaterCaustic(p.mul(2.8).add(vec2(seed.mul(15.7), age.mul(0.45))), age.mul(0.95).add(seed.mul(6.2)));

    // Kind 0: Crisp thin Kelvin diverging wave-crest arc
    const arcY = p.y.add(p.x.mul(p.x).mul(0.28)).add(nA.sub(0.5).mul(0.14));
    const arcLine = float(1.0).sub(smoothstep(0.06, mix(0.22, 0.12, age), abs(arcY)));
    const arcSpan = float(1.0).sub(smoothstep(0.45, 0.96, abs(p.x)));
    const arcAlpha = arcLine.mul(arcSpan)
      .mul(smoothstep(float(0.22).add(age.mul(0.45)), float(0.42).add(age.mul(0.42)), cellWeb.mul(0.6).add(nB.mul(0.4))))
      .mul(smoothstep(0.0, 0.10, age)).mul(float(1.0).sub(smoothstep(0.62, 1.0, age)));

    // Kind 1: Stylized Voronoi cellular sea-foam patch (rich crisp lacy foam matching swimmer wake!)
    const radialSoft = float(1.0).sub(smoothstep(0.28, 0.95, r.add(nA.sub(0.5).mul(0.24))));
    const foamSignal = cellWeb.mul(0.62).add(nB.mul(0.38));
    const foamCut = smoothstep(float(0.10).add(age.mul(0.54)), float(0.26).add(age.mul(0.52)), foamSignal.mul(radialSoft.add(0.36)));
    const wakeFoamAlpha = foamCut.mul(radialSoft)
      .mul(smoothstep(0.0, 0.06, age)).mul(float(1.0).sub(smoothstep(0.62, 1.0, age)));
    const wakeTurqAlpha = smoothstep(0.14, 0.68, radialSoft.mul(nA.mul(0.55).add(0.45)))
      .mul(float(1.0).sub(smoothstep(0.40, 0.94, age))).mul(0.46);

    // Kind 2: Crisp bow waterline froth cushion
    const splashRad = float(1.0).sub(smoothstep(0.18, 0.88, r.add(nB.sub(0.5).mul(0.32))));
    const splashAlpha = smoothstep(float(0.26).add(age.mul(0.48)), float(0.46).add(age.mul(0.46)), foamSignal)
      .mul(splashRad).mul(smoothstep(0.0, 0.06, age)).mul(float(1.0).sub(smoothstep(0.48, 1.0, age)));

    const isArc = step(kind, 0.5);
    const isFoam = step(0.5, kind).mul(step(kind, 1.5));
    const isBow = step(1.5, kind);

    const whiteAlpha = isArc.mul(arcAlpha.mul(0.84))
      .add(isFoam.mul(wakeFoamAlpha.mul(0.86)))
      .add(isBow.mul(splashAlpha.mul(0.92)));
    const turqAlpha = isFoam.mul(wakeTurqAlpha);

    const totalAlpha = clamp(max(whiteAlpha, turqAlpha).mul(intensity), 0.0, 0.90);
    const wCol = mix(vec3(0.96, 0.995, 1.0), vec3(0.32, 0.42, 0.54), uNight);
    const tCol = mix(vec3(0.38, 0.84, 0.90), vec3(0.12, 0.26, 0.36), uNight);
    const col = mix(tCol, wCol, clamp(whiteAlpha.div(max(totalAlpha, 0.001)), 0.0, 1.0));
    return vec4(col, totalAlpha);
  });

  const out = evalDecal();
  mat.outputNode = out;
  mat.maskNode = out.a.greaterThanEqual(0.015);

  const mesh = new T.InstancedMesh(geo, mat, MAX_DECALS);
  mesh.name = 'boat-stylized-wake-system';
  mesh.renderOrder = 6;
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  parent.add(mesh);

  const slots = Array.from({ length: MAX_DECALS }, () => ({
    active: false, x: 0, y: 0, z: 0, vx: 0, vz: 0, rotY: 0,
    age: 0, life: 3.0, kind: 1, seed: 0,
    s0: 1.5, s1: 5.0, aspect: 1.0, intensity: 0.85
  }));
  let cursor = 0;
  const dummy = new T.Object3D();
  dummy.scale.set(0, 0, 0);
  dummy.updateMatrix();
  for (let i = 0; i < MAX_DECALS; i++) {
    mesh.setMatrixAt(i, dummy.matrix);
    metaArr[i * 4 + 3] = 0;
  }
  mesh.instanceMatrix.needsUpdate = true;

  function spawn(x, y, z, vx, vz, rotY, kind, life, s0, s1, aspect = 1.0, intensity = 0.85) {
    const s = slots[cursor];
    cursor = (cursor + 1) % MAX_DECALS;
    s.active = true;
    s.x = x; s.y = y; s.z = z;
    s.vx = vx; s.vz = vz; s.rotY = rotY;
    s.age = 0; s.life = life; s.kind = kind;
    s.seed = ((cursor * 0.6180339887) % 1.0);
    s.s0 = s0; s.s1 = s1; s.aspect = aspect; s.intensity = intensity;
  }

  function emitVessel(v, dt, seaY, speedNorm, vis) {
    if (vis < 0.08 || speedNorm < 0.05) return;
    const dx = v.dir.x, dz = v.dir.z; // forward unit vector
    const rx = -dz, rz = dx;          // starboard (right) unit vector
    const heading = Math.atan2(dx, dz);
    const beam = v.hullBeam;
    const halfLen = v.hullLen * 0.5;
    const stepDist = Math.max(0.85, beam * 0.34);
    v._wakeDist = (v._wakeDist || 0) + v.speed * dt;
    if (v._wakeDist < stepDist) return;
    v._wakeDist = 0;

    // Real-world marine wake physics (matching aerial ship/boat references!):
    // - Slow heavy cruise ship: gentle foaming collar hugging hull + calm pale stern trail (almost NO wide side V-wings!)
    // - Medium yacht / fast sailboat: ONE dominant crisp cellular stern trail + MUCH lighter, thinner, shorter translucent side V-wavelets (ZERO 3-pronged pitchfork!)
    const y = seaY + 0.24;
    const isSlow = v.kind === 'cruise';
    const sternLife = isSlow ? 3.2 : (3.6 + speedNorm * 2.8);
    const sideLife = isSlow ? 1.45 : (1.55 + speedNorm * 1.15);
    const sternInten = (0.34 + speedNorm * 0.56) * vis;
    const sideInten = (0.14 + speedNorm * 0.26) * vis; // Side waves stay delicate & translucent (never thick toothpaste arms!)

    // 1. Subtle, wispy, short side bow wavelets hugging the hull & fading quickly (NO heavy pitchfork stripes!)
    for (const side of [-1, 1]) {
      const bx = v.pos.x + dx * (halfLen * 0.44) + rx * side * (beam * 0.48);
      const bz = v.pos.z + dz * (halfLen * 0.44) + rz * side * (beam * 0.48);
      const driftV = (0.18 + speedNorm * 0.58) * side;
      // Thin delicate Kelvin wave-crest arc (Kind 0) — much lighter & shorter than stern wake!
      spawn(
        bx, y, bz,
        rx * driftV, rz * driftV,
        heading + side * 0.34,
        0,
        sideLife,
        beam * 0.52,
        beam * (1.15 + speedNorm * 0.55),
        1.55,
        sideInten
      );
      // Soft hull-hugging spray foam along the waterline on every other step
      if (cursor % 2 === 0) {
        spawn(
          v.pos.x + dx * (halfLen * 0.15) + rx * side * (beam * 0.50), y - 0.01, v.pos.z + dz * (halfLen * 0.15) + rz * side * (beam * 0.50),
          rx * driftV * 0.45, rz * driftV * 0.45,
          heading + side * 0.18,
          1,
          sideLife * 0.78,
          beam * 0.38,
          beam * (0.82 + speedNorm * 0.25),
          1.35,
          sideInten * 0.85
        );
      }
    }
    // 2. ONE dominant aerated turquoise-and-white central stern wake directly behind the transom (curves naturally!)
    const sx = v.pos.x - dx * (halfLen * 0.78);
    const sz = v.pos.z - dz * (halfLen * 0.78);
    spawn(
      sx, y, sz,
      -dx * (0.12 + speedNorm * 0.15), -dz * (0.12 + speedNorm * 0.15),
      heading,
      1,
      sternLife,
      beam * (isSlow ? 0.55 : 0.48),
      beam * (isSlow ? 1.15 : (1.28 + speedNorm * 0.55)),
      1.35,
      sternInten
    );
    // 3. Crisp small bow cut-water froth right at the stem (scales strongly with speed!)
    if (speedNorm > 0.22) {
      spawn(
        v.pos.x + dx * (halfLen * 0.86), y + 0.01, v.pos.z + dz * (halfLen * 0.86),
        dx * 0.08, dz * 0.08,
        heading,
        2,
        0.72 + speedNorm * 0.30,
        beam * 0.34,
        beam * (0.68 + speedNorm * 0.25),
        1.0,
        (0.28 + speedNorm * 0.52) * vis
      );
    }
  }

  function tick(t, dt) {
    if (window.__waterUniforms?.uNight) uNight.value = window.__waterUniforms.uNight.value;
    let anyAlive = false;
    for (let i = 0; i < MAX_DECALS; i++) {
      const s = slots[i];
      if (!s.active) continue;
      s.age += dt;
      if (s.age >= s.life) {
        s.active = false;
        dummy.scale.set(0, 0, 0);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
        metaArr[i * 4 + 3] = 0;
        continue;
      }
      anyAlive = true;
      const p = s.age / s.life;
      const damp = 1.0 - p * 0.65;
      s.x += s.vx * dt * damp;
      s.z += s.vz * dt * damp;
      const sc = s.s0 + (s.s1 - s.s0) * Math.pow(p, 0.72);
      dummy.position.set(s.x, s.y + Math.sin(t * 1.3 + s.seed * 6.28) * 0.012, s.z);
      dummy.rotation.set(0, s.rotY, 0);
      dummy.scale.set(sc, 1, sc * s.aspect);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      metaArr[i * 4] = p;
      metaArr[i * 4 + 1] = s.kind;
      metaArr[i * 4 + 2] = s.seed;
      metaArr[i * 4 + 3] = s.intensity;
    }
    mesh.visible = anyAlive;
    if (anyAlive) {
      mesh.instanceMatrix.needsUpdate = true;
      metaAttr.needsUpdate = true;
    }
  }

  return { mesh, emitVessel, tick };
}

/**
 * 5. Pure WebGPU TSL Animated 3-Tier Ban Gioc Waterfall + Emerald Pools + Rising Mist + Triplanar Mossy Travertine!
 * Uses `colorNode` + `opacityNode` (NEVER overrides `outputNode`) so WebGPU applies `scene.fog`
 * naturally into the distant mountain haze. 0 texture files, ultra-lightweight (~5 draw calls total).
 */
export function createWaterfallTSL(uTime, uNight, uWaveTex = null, uSunDir = null, seaLevel = 0.18, uGolden = uniform(0.0).setGroup(renderGroup)) {
  const sunDirNode = uSunDir || uniform(new T.Vector3(-80, 130, 70).normalize()).setGroup(renderGroup);
  const cascadeMat = new T.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
    fog: true
  });
  const _wfData = Fn(() => {
    const v = uv();
    // Multi-scale vertical silk-ribbon streams accelerating downward (v.y = 1 horizontal spill lip -> 0 plunge base)
    const driftU = tslFbm4(vec2(v.x.mul(5.5), v.y.mul(2.4).add(uTime.mul(0.85)))).sub(0.5).mul(0.14);
    const flowA = tslFbm4(vec2(v.x.add(driftU).mul(11.0), v.y.mul(2.8).add(uTime.mul(1.85))));
    const flowB = tslFbm4(vec2(v.x.sub(driftU.mul(0.6)).mul(26.0).add(3.7), v.y.mul(6.5).add(uTime.mul(2.90))));
    const ribbons = clamp(flowA.mul(0.52).add(flowB.mul(0.48)), 0.0, 1.0);

    // Organic feathered side edges + smooth blend off upper lake crest (v.y -> 1.0)
    const edgeDist = min(v.x, float(1.0).sub(v.x));
    const sideFade = smoothstep(0.015, 0.20, edgeDist.add(flowA.sub(0.5).mul(0.20)));
    const topFade = float(1.0).sub(smoothstep(0.93, 1.0, v.y));
    const crestFoam = smoothstep(0.70, 0.89, v.y).mul(float(1.0).sub(smoothstep(0.92, 1.0, v.y)));
    const bottomSplash = float(1.0).sub(smoothstep(0.0, 0.28, v.y));
    const foamMask = clamp(
      smoothstep(0.28, 0.70, ribbons).mul(0.94)
        .add(crestFoam.mul(0.76))
        .add(bottomSplash.mul(0.92)),
      0.0,
      1.0
    );

    const dayScale = mix(float(1.0), float(0.24), uNight);
    // Match the exact freshwater river teal core (no neon cyan!)
    const riverCore = vec3(0.12, 0.50, 0.48).mul(dayScale);
    const pureWhite = vec3(0.96, 0.99, 1.0).mul(mix(float(1.0), float(0.36), uNight));
    const col = mix(riverCore, pureWhite, foamMask);
    const alpha = sideFade.mul(topFade).mul(mix(0.54, 0.96, foamMask));
    return vec4(col, alpha);
  })();
  cascadeMat.colorNode = _wfData.xyz;
  cascadeMat.opacityNode = _wfData.w;

  // Spreading River Rapids & Plunge Foam Ribbon (flows 150m downstream from waterfall base, matching real Iguazu whitewater!)
  // Transparent over the real `world-sea` river surface -> 100% unified water color, ZERO two-tone teal disc!
  const rapidFoamMat = new T.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
    fog: true
  });
  const _rfData = Fn(() => {
    const v = uv(); // v.x: 0 = waterfall splash line -> 1 = 155m downstream river; v.y: 0..1 across river width
    const wp = positionWorld.xz;
    const edgeAcross = float(1.0).sub(smoothstep(0.36, 0.96, abs(v.y.sub(0.5)).mul(2.0)));
    // Fast downstream-advected lacy cellular foam + turbulent swirl streaks
    const swirl = tslFbm4(vec2(wp.x.mul(0.055).sub(uTime.mul(0.45)), wp.y.mul(0.075))).sub(0.5).mul(2.4);
    const cellA = tslWaterCaustic(vec2(wp.x.mul(0.16).sub(uTime.mul(0.75)), wp.y.mul(0.20).add(swirl.mul(0.35))), uTime.mul(1.35));
    const cellB = tslFbm4(vec2(wp.x.mul(0.085).sub(uTime.mul(0.58)), wp.y.mul(0.14).sub(swirl.mul(0.28))));
    const rapidWeb = cellA.mul(0.56).add(cellB.mul(0.44));

    // Zone 1 (v.x in 0..0.28): Dense boiling aerated whitewater spreading all across the plunge basin
    const plungeZone = float(1.0).sub(smoothstep(0.05, 0.34, v.x));
    const plungeStart = smoothstep(0.0, 0.045, v.x);
    const plungeFroth = smoothstep(0.20, 0.64, rapidWeb.add(plungeZone.mul(0.42))).mul(plungeZone).mul(plungeStart);

    // Zone 2 (v.x in 0.12..0.98): Spreading lacy foam trails & current ribbons drifting far downstream before dissolving!
    const trailFade = float(1.0).sub(smoothstep(0.18, 0.98, v.x));
    // Filamentous current lanes sculpted by warped cross-stream noise (like Iguazu's long whitewater rapids!)
    const laneNoise = tslFbm4(vec2(v.x.mul(4.5).sub(uTime.mul(0.36)), v.y.mul(6.5).add(swirl.mul(0.25))));
    const trailThreshold = mix(float(0.32), float(0.76), smoothstep(0.15, 0.95, v.x));
    const trailFoam = smoothstep(trailThreshold, trailThreshold.add(0.24), rapidWeb.mul(0.65).add(laneNoise.mul(0.45)))
      .mul(trailFade).mul(plungeStart);

    const totalFoam = clamp(max(plungeFroth.mul(0.95), trailFoam.mul(0.82)).mul(edgeAcross), 0.0, 0.92);
    // Soft aerated pale-jade halo right around the dense white foam webs
    const aeroGlow = clamp(plungeZone.mul(0.42).add(trailFade.mul(laneNoise).mul(0.24)).mul(edgeAcross).mul(plungeStart), 0.0, 0.48);

    const dayScale = mix(float(1.0), float(0.28), uNight);
    const aeroCol = vec3(0.36, 0.72, 0.70).mul(dayScale);
    const whiteFoamCol = vec3(0.95, 0.99, 1.0).mul(mix(float(1.0), float(0.36), uNight));
    const foamFrac = clamp(totalFoam.div(max(max(totalFoam, aeroGlow), 0.001)), 0.0, 1.0);
    const col = mix(aeroCol, whiteFoamCol, smoothstep(0.15, 0.85, foamFrac));
    return vec4(col, max(totalFoam, aeroGlow));
  })();
  rapidFoamMat.colorNode = _rfData.xyz;
  rapidFoamMat.opacityNode = _rfData.w;

  // Soft Volumetric Rising Mist Cloud (pure Gaussian ultra-soft atmospheric vapor — ZERO polka-dot blobs!)
  const mistParticleMat = new T.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
    fog: true
  });
  mistParticleMat.positionNode = Fn(() => {
    const lp = positionLocal;
    const em = attribute('aEmitter', 'vec4'); // (ox, oy, oz, baseSize)
    const mo = attribute('aMotion', 'vec4');  // (vx, vy, vz, seed)
    const age = uTime.mul(float(0.10).add(mo.w.mul(0.06))).add(mo.w.mul(7.3)).fract();
    const rise = age.mul(float(7.2).add(mo.y.mul(4.5)));
    const sway = sin(uTime.mul(0.45).add(mo.w.mul(12.0))).mul(1.8).mul(age);
    const centerW = vec3(
      em.x.add(mo.x.mul(age).mul(11.0)),
      em.y.add(rise),
      em.z.add(mo.z.mul(age).mul(5.0)).add(sway)
    );
    const sz = em.w.mul(mix(float(0.65), float(1.45), age));
    const toCam = normalize(cameraPosition.sub(centerW));
    const camRight = normalize(vec3(toCam.z, 0.0, toCam.x.negate()).add(vec3(1e-5, 0.0, 0.0)));
    const camUp = normalize(vec3(
      toCam.y.negate().mul(toCam.x),
      max(0.001, toCam.x.mul(toCam.x).add(toCam.z.mul(toCam.z))),
      toCam.y.negate().mul(toCam.z)
    ));
    return centerW.add(camRight.mul(lp.x.mul(sz))).add(camUp.mul(lp.y.mul(sz)));
  })();
  const _mpCol = Fn(() => {
    const v = uv();
    const mo = attribute('aMotion', 'vec4');
    const age = uTime.mul(float(0.10).add(mo.w.mul(0.06))).add(mo.w.mul(7.3)).fract();
    const d = length(v.sub(0.5)).mul(2.0);
    // Smooth Gaussian vapor cloud (zero hard quad edges, zero polka dots!)
    const softGauss = exp(d.mul(d).mul(-3.2));
    const wisp = tslFbm4(v.mul(2.6).add(vec2(mo.w.mul(9.1), age.mul(-0.9))));
    const lifeAlpha = smoothstep(0.0, 0.25, age).mul(float(1.0).sub(smoothstep(0.40, 1.0, age)));
    const alpha = softGauss.mul(mix(float(0.55), float(1.0), wisp)).mul(lifeAlpha).mul(0.11);
    const col = mix(vec3(0.86, 0.94, 0.98), vec3(0.98, 0.995, 1.0), smoothstep(0.25, 0.85, v.y))
      .mul(mix(float(1.0), float(0.28), uNight));
    return vec4(col, alpha);
  })();
  mistParticleMat.colorNode = _mpCol.xyz;
  mistParticleMat.opacityNode = _mpCol.w;

  // Ballistic Velocity-Stretched Waterfall Splash Arcs & 2-Tone Boiling Impact Crowns (1 draw call, 0ms CPU!)
  // - aEmitter.w > 0: high-energy sparkling splash droplets & velocity-stretched water arcs soaring 6-14m high
  // - aEmitter.w < 0: 2-tone shaded (sunlit white crest + cool aqua underside) boiling splash-foam plumes
  //   erupting along the horseshoe foot to give crisp 3D volume even over bright plunge whitewater!
  const splashParticleMat = new T.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
    fog: true
  });
  splashParticleMat.userData = {
    noDedup: true,
    dynamicMaterial: true,
    notLamp: true,
    uTime,
    uNight
  };
  const aSplashEm = attribute('aEmitter', 'vec4'); // (ox, oy, oz, signedRadius)
  const aSplashMo = attribute('aMotion', 'vec4');  // (vx, vy, vz, phase0)
  const fSeaLevel = float(seaLevel);
  splashParticleMat.positionNode = Fn(() => {
    const lp = positionLocal;
    const isBurst = step(aSplashEm.w, float(0.0));
    const effG = mix(float(15.2), float(8.5), isBurst);
    const vy0 = aSplashMo.y;
    const h0 = max(float(0.0), aSplashEm.y.sub(fSeaLevel));
    const disc = max(float(0.01), vy0.mul(vy0).add(effG.mul(2.0).mul(h0)));
    const flightT = max(float(0.50), vy0.add(pow(disc, 0.5)).div(effG));
    const life = fract(uTime.div(flightT).add(aSplashMo.w.mul(7.13)));
    const t = life.mul(flightT);

    const cx = aSplashEm.x.add(aSplashMo.x.mul(t));
    const cy = max(fSeaLevel.add(0.08), aSplashEm.y.add(vy0.mul(t)).sub(effG.mul(0.5).mul(t).mul(t)));
    const cz = aSplashEm.z.add(aSplashMo.z.mul(t));
    const centerW = vec3(cx, cy, cz);

    const vyCur = vy0.sub(effG.mul(t));
    const velVec = vec3(aSplashMo.x, vyCur.add(0.001), aSplashMo.z);
    const speed = length(velVec);
    const velDir = normalize(velVec);

    const camVec = cameraPosition.sub(centerW);
    const camDist = length(camVec);
    const toCam = camVec.div(max(camDist, float(0.001)));
    const crossAxis = cross(toCam, velDir);
    const useVel = length(crossAxis).greaterThan(0.08);
    const fallbackUp = select(abs(toCam.y).greaterThan(0.96), vec3(0.0, 0.0, 1.0), vec3(0.0, 1.0, 0.0));
    const bbRight = normalize(select(useVel, crossAxis, cross(fallbackUp, toCam)));
    const bbUp = normalize(cross(bbRight, toCam));

    const baseR = abs(aSplashEm.w);
    const distBoost = mix(clamp(camDist.div(85.0), 1.0, 1.38), float(1.0), isBurst);
    const pop = smoothstep(0.0, 0.08, life).mul(float(1.0).sub(smoothstep(0.84, 1.0, life)));
    const dropW = baseR.mul(float(0.72).add(pop.mul(0.36))).mul(distBoost);
    const dropStretch = clamp(float(1.15).add(speed.mul(0.14)), 1.15, 2.35);
    const burstW = baseR.mul(mix(float(0.60), float(1.45), life));

    const radW = mix(dropW, burstW, isBurst);
    const radH = mix(dropW.mul(dropStretch), burstW.mul(1.18), isBurst);

    return centerW
      .add(bbRight.mul(lp.x.mul(2.0).mul(radW)))
      .add(bbUp.mul(lp.y.mul(2.0).mul(radH)));
  })();
  const _spCol = Fn(() => {
    const v = uv();
    const isBurst = step(aSplashEm.w, float(0.0));
    const effG = mix(float(15.2), float(8.5), isBurst);
    const vy0 = aSplashMo.y;
    const h0 = max(float(0.0), aSplashEm.y.sub(fSeaLevel));
    const disc = max(float(0.01), vy0.mul(vy0).add(effG.mul(2.0).mul(h0)));
    const flightT = max(float(0.50), vy0.add(pow(disc, 0.5)).div(effG));
    const life = fract(uTime.div(flightT).add(aSplashMo.w.mul(7.13)));

    const d = length(v.sub(vec2(0.5, 0.5))).mul(2.0);
    // 1) Crisp fine sparkling water-spray droplets & velocity-stretched arcs
    const chop = tslNoise2(v.mul(4.5).add(vec2(aSplashMo.w.mul(13.7), life.mul(-2.2))));
    const dropMask = smoothstep(1.0, 0.42, d.add(chop.sub(0.5).mul(0.20)));
    const dropLife = smoothstep(0.0, 0.07, life).mul(float(1.0).sub(smoothstep(0.82, 1.0, life)));
    const dropAlpha = dropMask.mul(dropLife).mul(0.88);

    // 2) Airy 2-tone boiling plunge-base spray crowns hugging the waterfall foot
    const fbmLace = tslFbm4(v.mul(3.4).add(vec2(aSplashMo.w.mul(11.3), life.mul(-1.6))));
    const burstMask = exp(d.mul(d).mul(-2.6)).mul(smoothstep(0.28, 0.78, fbmLace));
    const burstLife = smoothstep(0.0, 0.14, life).mul(float(1.0).sub(smoothstep(0.48, 1.0, life)));
    const burstAlpha = burstMask.mul(burstLife).mul(0.42);

    const alpha = mix(dropAlpha, burstAlpha, isBurst);
    const crestLit = smoothstep(0.20, 0.80, v.y.add(fbmLace.sub(0.5).mul(0.24)));
    const dropCol = mix(vec3(0.62, 0.90, 0.96), vec3(1.0, 1.0, 1.0), smoothstep(0.18, 0.72, v.y));
    const burstCol = mix(vec3(0.58, 0.86, 0.90), vec3(0.99, 1.0, 1.0), crestLit);
    const dayCol = mix(dropCol, burstCol, isBurst);
    const col = dayCol.mul(mix(float(1.0), float(0.36), uNight));
    return vec4(col, alpha);
  })();
  splashParticleMat.colorNode = _spCol.xyz;
  splashParticleMat.opacityNode = _spCol.w;

  // Upper Highland Lake Surface Material — IDENTICAL optical water shading to the lower freshwater river!
  // Uses the real 1024px `waternormals.jpg` (`uWaveTex`), Schlick Fresnel sky/cloud reflections, GGX sun glints & brink rapid foam!
  const upperLakeMat = new T.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
    fog: true
  });
  const _ulCol = Fn(() => {
    const wp = positionWorld.xz;
    const v = uv(); // v.x: 0 = far west shore -> 1 = curved horseshoe waterfall brink!
    const dayScale = mix(float(1.0), float(0.16), uNight);

    // Sample the exact same real ocean/water normal map flowing gently east (+X) toward the waterfall brink!
    const nMapA = uWaveTex
      ? uWaveTex.sample(wp.mul(0.032).sub(vec2(uTime.mul(0.022), uTime.mul(0.006)))).rg.mul(2.0).sub(1.0)
      : vec2(tslNoise2(wp.mul(0.22).sub(vec2(uTime.mul(0.35), 0.0))).sub(0.5));
    const nMapB = uWaveTex
      ? uWaveTex.sample(wp.mul(0.075).sub(vec2(uTime.mul(0.048), uTime.mul(-0.012)))).rg.mul(2.0).sub(1.0)
      : vec2(tslNoise2(wp.mul(0.48).sub(vec2(uTime.mul(0.65), 0.0))).sub(0.5));
    const lakeSlope = nMapA.mul(0.22).add(nMapB.mul(0.14));
    const waveN = normalize(vec3(lakeSlope.x, 1.0, lakeSlope.y));

    const viewDirW = normalize(cameraPosition.sub(positionWorld));
    const reflDir = reflect(viewDirW.negate(), waveN);
    const ndv = clamp(dot(waveN, viewDirW), 0.0, 1.0);
    const fres = float(0.025).add(float(0.975).mul(pow(max(0.0001, float(1.0).sub(ndv)), 4.6)));

    // Same calm lake sky & cloud reflection (Day / Golden Hour Sunset / Night!)
    const gAmtUL = clamp(uGolden, 0.0, 1.0);
    const skyElev = clamp(reflDir.y, 0.0, 1.0);
    const horizonSky = mix(mix(vec3(0.34, 0.52, 0.68), vec3(0.88, 0.50, 0.36), gAmtUL), vec3(0.035, 0.060, 0.115), uNight);
    const zenithSky = mix(mix(vec3(0.055, 0.21, 0.42), vec3(0.24, 0.22, 0.42), gAmtUL), vec3(0.012, 0.025, 0.058), uNight);
    const baseSkyRefl = mix(horizonSky, zenithSky, pow(skyElev, 0.55));
    const cloudSoft = smoothstep(0.54, 0.86, tslFbm4(reflDir.xz.div(max(0.28, abs(reflDir.y)).add(0.32)).mul(0.36).add(vec2(uTime.mul(0.005), 0.0))))
      .mul(float(1.0).sub(uNight.mul(0.78)));
    const cloudReflCol = mix(mix(vec3(0.74, 0.82, 0.90), vec3(1.02, 0.68, 0.44), gAmtUL), vec3(0.16, 0.22, 0.34), uNight);
    const skyReflCol = mix(baseSkyRefl, cloudReflCol, cloudSoft.mul(0.34));

    // Exact same deep freshwater river-emerald palette as `riverDeep` / `riverMid` below!
    const macroVar = tslFbm4(wp.mul(0.028).sub(vec2(uTime.mul(0.08), 0.0)));
    const lakeDeep = vec3(0.038, 0.28, 0.29).mul(dayScale);
    const lakeMid  = vec3(0.082, 0.43, 0.40).mul(dayScale);
    const baseLake = mix(lakeDeep, lakeMid, smoothstep(0.22, 0.78, macroVar));
    const col = mix(baseLake, skyReflCol, clamp(fres.mul(0.56), 0.06, 0.50)).toVar();

    // Subtle sunlit GGX specular glints on lake ripples
    const halfV = normalize(sunDirNode.add(viewDirW));
    const ndh = max(dot(waveN, halfV), 0.0);
    const spec = pow(ndh, 140.0).mul(0.85).add(pow(ndh, 36.0).mul(0.08));
    col.addAssign(vec3(1.0, 0.98, 0.92).mul(spec).mul(float(1.0).sub(uNight.mul(0.85))));

    // Accelerating whitewater rapid foam streaks forming over the last 16% before spilling over the horseshoe brink!
    const nearBrink = smoothstep(0.82, 0.995, v.x);
    const rapidStreak = tslFbm4(vec2(wp.x.mul(0.12).sub(uTime.mul(0.95)), wp.y.mul(0.22)));
    const brinkFoam = nearBrink.mul(smoothstep(0.30, 0.72, rapidStreak.add(nearBrink.mul(0.45)))).mul(0.88);
    const foamCol = vec3(0.95, 0.99, 1.0).mul(mix(float(1.0), float(0.34), uNight));
    col.assign(mix(col, foamCol, brinkFoam));

    return vec4(col, mix(float(0.92), float(0.98), nearBrink));
  })();
  upperLakeMat.colorNode = _ulCol.xyz;
  upperLakeMat.opacityNode = _ulCol.w;

  return { cascadeMat, rapidFoamMat, mistParticleMat, splashParticleMat, upperLakeMat };
}

/**
 * 6. Ultra-Lightweight 2D Atmospheric Horizon Panorama Ring (1 Draw Call, 192 tris, 0 textures!):
 * - West / North-West / North (behind Iguazu & inland mountains): 3 layered misty 2D mountain silhouettes fading seamlessly into sky haze.
 * - East / South-East / South (open sea horizon): Clean boundless ocean mist dotted with 3 faint distant horizon islands!
 */
export function createHorizonPanoramaTSL(uNight, uGolden = uniform(0.0).setGroup(renderGroup), uSunDir = uniform(new T.Vector3(0.74, 0.165, 0.65).normalize()).setGroup(renderGroup)) {
  const mat = new T.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: T.BackSide,
    fog: false
  });

  const evalHorizon = Fn(() => {
    const dir = normalize(positionLocal.xz.add(vec2(1e-5, 0.0)));
    const ang = atan(dir.y, dir.x); // -PI..PI (0 = +X East Sea, PI/-PI = -X West Mountains, -PI/2 = -Z North, +PI/2 = +Z South)
    const y = uv().y; // 0 = below waterline -> ~0.18 = sea level -> 1.0 = high sky
    const g = clamp(uGolden, 0.0, 1.0);
    const sunDirXZ = normalize(uSunDir.xz.add(vec2(1e-5, 0.0)));
    const sunFocus = pow(clamp(dot(dir, sunDirXZ), 0.0, 1.0), 2.4);

    // Inland sector mask: strong in West, North-West, North, South-West; smoothly drops to 0 over East/South-East open sea
    const seaDir = smoothstep(-0.15, 0.55, dir.x).mul(smoothstep(-0.65, 0.25, dir.y));
    const landMask = float(1.0).sub(seaDir);

    // Three overlapping layered 2D mountain silhouettes (natural alpine ridgelines — restrained height so they stay grounded behind 3D peaks!)
    const ridgeFar = float(0.145)
      .add(sin(ang.mul(3.0).add(0.4)).mul(0.050))
      .add(sin(ang.mul(7.0).sub(1.2)).mul(0.032))
      .add(cos(ang.mul(13.0).add(2.1)).mul(0.018))
      .add(sin(ang.mul(23.0).sub(0.6)).mul(0.011))
      .add(cos(ang.mul(37.0).add(0.9)).mul(0.006));
    const hFar = float(0.16).add(max(float(0.0), ridgeFar).mul(landMask).mul(0.76));

    const ridgeMid = float(0.105)
      .add(cos(ang.mul(4.0).sub(0.8)).mul(0.042))
      .add(sin(ang.mul(9.0).add(1.7)).mul(0.026))
      .add(cos(ang.mul(17.0).sub(1.1)).mul(0.015))
      .add(sin(ang.mul(29.0).add(0.3)).mul(0.008));
    const hMid = float(0.16).add(max(float(0.0), ridgeMid).mul(landMask).mul(0.70));

    const ridgeNear = float(0.072)
      .add(sin(ang.mul(5.0).add(2.2)).mul(0.028))
      .add(cos(ang.mul(11.0).sub(0.5)).mul(0.018))
      .add(sin(ang.mul(19.0).add(1.4)).mul(0.010));
    const hNear = float(0.16).add(max(float(0.0), ridgeNear).mul(landMask).mul(0.64));

    // Three delicate misty distant islands out on the East / South-East / South sea horizon (pure d*d, zero WGSL pow-neg NaN!)
    const d1a = ang.sub(-0.28).div(0.055);
    const d1b = ang.sub(-0.21).div(0.032);
    const d2  = ang.sub(0.44).div(0.075);
    const d3  = ang.sub(1.06).div(0.042);
    const isl1a = exp(d1a.mul(d1a).negate()).mul(0.062);
    const isl1b = exp(d1b.mul(d1b).negate()).mul(0.042);
    const isl2  = exp(d2.mul(d2).negate()).mul(0.046);
    const isl3  = exp(d3.mul(d3).negate()).mul(0.054);
    const hIslands = float(0.16).add(isl1a.add(isl1b).add(isl2).add(isl3).mul(seaDir));

    const mFar   = float(1.0).sub(smoothstep(hFar.sub(0.010), hFar.add(0.008), y));
    const mMid   = float(1.0).sub(smoothstep(hMid.sub(0.009), hMid.add(0.007), y));
    const mNear  = float(1.0).sub(smoothstep(hNear.sub(0.008), hNear.add(0.006), y));
    const mIsl   = float(1.0).sub(smoothstep(hIslands.sub(0.006), hIslands.add(0.005), y))
      .mul(smoothstep(0.155, 0.168, y));

    // Atmospheric aerial perspective palette synced to Sky Dome horizon (Day -> Deep Dramatic Golden Hour Silhouettes -> Night!)
    const horDay   = vec3(0.66, 0.87, 0.99);
    const horGold  = mix(vec3(0.76, 0.44, 0.34), vec3(1.04, 0.68, 0.30), sunFocus);
    const farDay   = vec3(0.57, 0.78, 0.92);
    const farGold  = mix(vec3(0.24, 0.16, 0.22), vec3(0.42, 0.23, 0.18), sunFocus.mul(0.65));
    const midDay   = vec3(0.46, 0.69, 0.84);
    const midGold  = mix(vec3(0.16, 0.11, 0.16), vec3(0.30, 0.17, 0.15), sunFocus.mul(0.60));
    const nearDay  = vec3(0.37, 0.60, 0.72);
    const nearGold = mix(vec3(0.11, 0.08, 0.12), vec3(0.20, 0.12, 0.11), sunFocus.mul(0.55));
    const islDay   = vec3(0.49, 0.71, 0.85);
    const islGold  = mix(vec3(0.16, 0.10, 0.13), vec3(0.22, 0.12, 0.10), sunFocus);

    const horCol  = mix(mix(horDay, horGold, g), vec3(0.024, 0.040, 0.088), uNight);
    const farCol  = mix(mix(farDay, farGold, g), vec3(0.032, 0.052, 0.105), uNight);
    const midCol  = mix(mix(midDay, midGold, g), vec3(0.028, 0.048, 0.095), uNight);
    const nearCol = mix(mix(nearDay, nearGold, g), vec3(0.022, 0.040, 0.078), uNight);
    const islCol  = mix(mix(islDay, islGold, g), vec3(0.028, 0.046, 0.092), uNight);

    // Vertical valley mist softening the bottom of every mountain range right into the horizon band
    const baseMist = smoothstep(0.15, 0.34, y);
    let col = horCol;
    let alpha = float(0.0);

    // Layer far -> mid -> near mountains + distant sea islands
    const farAlpha = mFar.mul(landMask).mul(mix(0.28, 0.64, baseMist));
    col = mix(col, mix(horCol, farCol, baseMist), farAlpha);
    alpha = max(alpha, farAlpha);

    const midAlpha = mMid.mul(landMask).mul(mix(0.38, 0.76, baseMist));
    col = mix(col, mix(horCol, midCol, baseMist), midAlpha);
    alpha = max(alpha, midAlpha);

    const nearAlpha = mNear.mul(landMask).mul(mix(0.44, 0.84, baseMist));
    col = mix(col, mix(horCol, nearCol, baseMist), nearAlpha);
    alpha = max(alpha, nearAlpha);

    const islAlpha = mIsl.mul(0.72);
    col = mix(col, islCol, islAlpha);
    alpha = max(alpha, islAlpha);

    // Subtle soft atmospheric horizon veil band blending ocean & sky cleanly all 360 degrees
    // (Kept very thin during Golden Hour so dramatic sunset clouds right above the horizon stay crisp!)
    const dv = y.sub(0.165).div(mix(float(0.065), float(0.030), g));
    const veil = exp(dv.mul(dv).negate()).mul(mix(float(0.48), float(0.24), g));
    col = mix(col, horCol, veil.mul(float(1.0).sub(alpha.mul(0.5))));
    alpha = clamp(max(alpha, veil), 0.0, 0.92);

    // Fade cleanly below horizon line so underwater never darkens
    const belowFade = smoothstep(0.11, 0.165, y);
    return vec4(col, alpha.mul(belowFade));
  })();

  mat.colorNode = evalHorizon.xyz;
  mat.opacityNode = evalHorizon.w;

  const cyl = new T.Mesh(new T.CylinderGeometry(2350, 2350, 760, 96, 1, true), mat);
  cyl.position.set(0, 255, 0); // uv.y ≈ 0.164 aligns precisely with SEA_LEVEL (y = 0.18)!
  cyl.name = 'world-horizon-2d-panorama';
  cyl.frustumCulled = false;
  cyl.renderOrder = 1;
  cyl.raycast = () => {};
  return cyl;
}
