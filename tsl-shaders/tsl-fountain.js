/**
 * tsl-shaders/tsl-fountain.js
 * AAA WebGPU + TSL v3 Fountain Shader Suite for AN PHIM HQ Arrival Fountain (`a_hq_fountain`):
 *  1. createFountainWaterTSL: Crystal turquoise basin water with 5-jet concentric interference
 *     ripples, frothy aerated splash foam rings, Voronoi caustics, sky/sun Fresnel glints,
 *     and nighttime underwater champagne-aqua LED uplighting.
 *  2. createFountainPlumeTSL: Volumetric multi-shell water plumes with upward-scrolling FBM
 *     aerated streaks, view-Fresnel soft silhouette edges (ZERO hard geometry seams), gentle
 *     living height choreography in vertex shader, and night underwater uplight glow.
 *  3. createFountainSprayTSL: 100% GPU ballistic water droplet & fine spray curtain
 *     (`InstancedMesh`, 0.00ms CPU per frame) with exact parabolic gravity arcs & sun sparkles.
 */
import * as T from 'three';
import {
  Fn, float, vec2, vec3, vec4, uniform, attribute, renderGroup,
  positionLocal, positionWorld, normalLocal, normalWorld, cameraPosition, modelWorldMatrixInverse, uv,
  sin, cos, exp, pow, abs, min, max, dot, cross, length, normalize, reflect, fract,
  clamp, mix, smoothstep, step, select
} from 'three/tsl';
import { tslNoise2, tslFbm4, tslWaterCaustic } from './tsl-utils.js';

/** Exact local XZ positions & relative strength of the 5 fountain jets (shared by water ripples, plumes & spray). */
export const FOUNTAIN_JETS = [
  { x:  0.00, z:  0.05, h: 4.35, r: 0.34, strength: 1.00, phase: 0.00, label: 'Cột nước chính' },
  { x: -1.12, z: -0.42, h: 2.85, r: 0.23, strength: 0.72, phase: 1.35, label: 'Cột nước phụ trái' },
  { x:  1.12, z: -0.42, h: 2.85, r: 0.23, strength: 0.72, phase: 2.70, label: 'Cột nước phụ phải' },
  { x: -2.12, z:  0.98, h: 2.05, r: 0.19, strength: 0.58, phase: 4.10, label: 'Cột nước cánh trái' },
  { x:  2.12, z:  0.98, h: 2.05, r: 0.19, strength: 0.58, phase: 5.35, label: 'Cột nước cánh phải' }
];

/**
 * 1. Crystal-Clear Fountain Basin Water Surface (TSL WebGPU).
 */
export function createFountainWaterTSL(
  uTime = uniform(0.0).setGroup(renderGroup),
  uNight = uniform(0.0).setGroup(renderGroup)
) {
  const mat = new T.MeshStandardNodeMaterial({
    color: 0x3b96b8,
    emissive: 0x051a24,
    emissiveIntensity: 0.06,
    roughness: 0.08,
    metalness: 0.12,
    transparent: true,
    depthWrite: false
  });
  mat.userData = {
    noDedup: true,
    dynamicMaterial: true,
    notLamp: true,
    uTime,
    uNight
  };

  // Gentle real-time vertex wave heave around the 5 jet splash zones
  mat.positionNode = Fn(() => {
    const p = positionLocal.toVar();
    let heave = float(0.0);
    for (const j of FOUNTAIN_JETS) {
      const d = length(p.xz.sub(vec2(j.x, j.z)));
      const ring = sin(d.mul(13.0).sub(uTime.mul(7.5)).add(j.phase)).mul(exp(d.mul(-1.35)));
      heave = heave.add(ring.mul(0.022 * j.strength));
    }
    p.y.addAssign(heave);
    return p;
  })();

  const waterSurface = Fn(() => {
    const lp = positionLocal;
    const wp = positionWorld;

    // 5-source overlapping concentric ripple rings + aerated white splash foam blooms!
    let rippleSum = float(0.0);
    let foamSum = float(0.0);
    let glowSum = float(0.0);
    const nFoam = tslNoise2(lp.xz.mul(3.6).add(vec2(uTime.mul(0.45), uTime.mul(-0.38))));
    const nFine = tslNoise2(lp.xz.mul(8.2).sub(vec2(uTime.mul(0.85), uTime.mul(0.62))));

    for (const j of FOUNTAIN_JETS) {
      const d = length(lp.xz.sub(vec2(j.x, j.z)));
      const wWave = sin(d.mul(17.5).sub(uTime.mul(8.8)).add(j.phase).add(nFoam.mul(1.6)))
        .mul(exp(d.mul(-1.15)));
      rippleSum = rippleSum.add(wWave.mul(j.strength));

      // Expanding splash ring foam + dense bubbly core at each jet impact base
      const coreR = j.r * 2.15;
      const coreFoam = smoothstep(coreR + 0.35, coreR * 0.28, d.add(nFoam.sub(0.5).mul(0.32)))
        .mul(0.88 * j.strength);
      const splashRing = smoothstep(0.35, 0.92, sin(d.mul(11.5).sub(uTime.mul(5.4)).add(j.phase)))
        .mul(exp(d.mul(-1.55)))
        .mul(smoothstep(0.08, 0.45, d))
        .mul(0.52 * j.strength)
        .mul(float(0.65).add(nFine.mul(0.55)));
      foamSum = foamSum.add(coreFoam).add(splashRing);

      // Underwater LED uplight pool around each jet base (dramatic luxury glow at night!)
      glowSum = glowSum.add(exp(d.mul(-1.25)).mul(j.strength));
    }

    const foam = clamp(foamSum, 0.0, 1.0);
    const caustic = smoothstep(0.46, 0.88, tslWaterCaustic(lp.xz.mul(1.35).add(vec2(uTime.mul(0.18), uTime.mul(-0.14))), uTime.mul(1.65)));

    // Crystal cerulean-turquoise palette (matching luxury plaza reference!)
    const dayScale = mix(float(1.0), float(0.24), uNight);
    const deepAqua = vec3(0.085, 0.325, 0.445).mul(dayScale);
    const shallowAqua = vec3(0.245, 0.565, 0.685).mul(dayScale);
    const distCenter = length(lp.xz.mul(vec2(0.28, 0.34)));
    let col = mix(deepAqua, shallowAqua, smoothstep(0.25, 1.0, distCenter)).toVar();

    // Sunlit swimming-pool caustics & ripple highlights
    col.addAssign(vec3(0.38, 0.68, 0.80).mul(caustic).mul(0.30).mul(float(1.0).sub(uNight.mul(0.72))));
    col.addAssign(vec3(0.55, 0.82, 0.92).mul(max(float(0.0), rippleSum)).mul(0.14).mul(dayScale));

    // View-dependent Fresnel sky reflection + crisp sunlit water glints
    const vDir = normalize(cameraPosition.sub(wp));
    const pertN = normalize(vec3(
      rippleSum.mul(0.085).add(nFine.sub(0.5).mul(0.055)),
      1.0,
      rippleSum.mul(-0.075).add(nFoam.sub(0.5).mul(0.055))
    ));
    const fres = pow(max(0.0001, float(1.0).sub(clamp(dot(pertN, vDir), 0.0, 1.0))), 2.8);
    const rDir = reflect(vDir.negate(), pertN);
    const skyRefl = mix(
      mix(vec3(0.42, 0.72, 0.90), vec3(0.92, 0.96, 1.0), smoothstep(0.2, 0.7, tslFbm4(rDir.xz.mul(0.75).add(uTime.mul(0.01))))),
      vec3(0.05, 0.11, 0.19),
      uNight
    );
    col.assign(mix(col, skyRefl, fres.mul(0.46)));

    // Specular sun sparkle pinpoints across active ripples
    const sunDir = normalize(vec3(-0.476, 0.774, 0.417));
    const halfV = normalize(sunDir.add(vDir));
    const spec = pow(max(dot(pertN, halfV), 0.0), 96.0).mul(1.35).mul(float(1.0).sub(uNight));
    col.addAssign(vec3(1.0, 0.99, 0.95).mul(spec));

    // Underwater warm-gold + aqua LED uplight glow at dusk/night!
    const nightCore = clamp(glowSum, 0.0, 1.45);
    const underwaterLed = mix(vec3(0.18, 0.82, 0.92), vec3(1.00, 0.84, 0.52), smoothstep(0.25, 1.05, nightCore));
    col.addAssign(underwaterLed.mul(nightCore).mul(0.78).mul(uNight));

    // Aerated bright white splash foam (tinted warm champagne by underwater LEDs at night)
    const foamColor = mix(vec3(0.95, 0.985, 1.0), vec3(0.98, 0.92, 0.76), uNight.mul(0.85));
    col.assign(mix(col, foamColor, foam.mul(0.92)));

    const alpha = clamp(float(0.74).add(foam.mul(0.24)).add(fres.mul(0.12)), 0.72, 0.98);
    return vec4(col, alpha);
  })();

  mat.colorNode = waterSurface.rgb;
  mat.opacityNode = waterSurface.a;
  return mat;
}

/**
 * 2. Volumetric Multi-Shell Aerated Water Plume Material (TSL WebGPU).
 * Uses dual-scrolling FBM aerated streaks, Fresnel edge feathering, and living height pulse.
 */
export function createFountainPlumeTSL(
  uTime = uniform(0.0).setGroup(renderGroup),
  uNight = uniform(0.0).setGroup(renderGroup)
) {
  const mat = new T.MeshBasicNodeMaterial({
    color: 0xffffff,
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide
  });
  mat.userData = {
    noDedup: true,
    dynamicMaterial: true,
    notLamp: true,
    uTime,
    uNight
  };

  const aPhase = attribute('aJetPhase', 'float');
  const aShell = attribute('aJetShell', 'float'); // 0 = inner dense core, 0.5 = mid plume, 1.0 = outer falling mist veil

  // Living jet choreography: smooth breathing height + subtle turbulent horizontal shimmer
  mat.positionNode = Fn(() => {
    const p = positionLocal.toVar();
    const v = uv().y;
    const breath = float(1.0)
      .add(sin(uTime.mul(2.1).add(aPhase)).mul(0.055))
      .add(sin(uTime.mul(5.3).add(aPhase.mul(1.7))).mul(0.025));
    p.y.mulAssign(breath);
    const flutter = sin(v.mul(14.0).sub(uTime.mul(16.0)).add(aPhase))
      .mul(0.024)
      .mul(smoothstep(0.05, 0.85, v));
    p.x.addAssign(normalLocal.x.mul(flutter));
    p.z.addAssign(normalLocal.z.mul(flutter));
    return p;
  })();

  const plumeShade = Fn(() => {
    const u = uv();
    const wp = positionWorld;
    const vDir = normalize(cameraPosition.sub(wp));
    const nW = normalize(normalWorld);
    // Soft volumetric Fresnel: dense in center of column, feathery transparent at grazing silhouette!
    const edgeSoft = pow(clamp(abs(dot(nW, vDir)), 0.0, 1.0), mix(float(0.45), float(1.15), aShell));

    // Inner & mid shells rush UPWARD; outer mist curtain cascades DOWNWARD!
    const scrollDir = mix(float(-1.0), float(0.65), step(0.75, aShell));
    const speedA = mix(float(3.4), float(1.8), aShell);
    const speedB = mix(float(5.2), float(2.7), aShell);

    const uvA = vec2(u.x.mul(7.0).add(aPhase), u.y.mul(3.2).add(uTime.mul(speedA).mul(scrollDir)));
    const uvB = vec2(u.x.mul(13.0).sub(aPhase.mul(0.7)), u.y.mul(6.4).add(uTime.mul(speedB).mul(scrollDir)));
    const streakA = tslNoise2(uvA);
    const streakB = tslNoise2(uvB);
    const froth = clamp(streakA.mul(0.62).add(streakB.mul(0.55)), 0.0, 1.0);

    // Smooth vertical envelope: crisp bright launch at base, wispy dissolving mist at crown apex
    const baseFade = smoothstep(0.0, 0.09, u.y);
    const topFade = float(1.0).sub(smoothstep(0.68, 1.0, u.y));
    const density = mix(float(0.88), float(0.42), aShell);
    const alpha = clamp(
      smoothstep(0.24, 0.86, froth.add(float(0.22).mul(float(1.0).sub(aShell))))
        .mul(edgeSoft)
        .mul(baseFade)
        .mul(topFade)
        .mul(density),
      0.0,
      0.94
    );

    // Sunlit frothy white-aqua by day; glowing golden-champagne + cyan uplight column at night!
    const dayCol = mix(vec3(0.76, 0.92, 0.97), vec3(1.0, 1.0, 1.0), smoothstep(0.32, 0.85, froth));
    const nightUplight = mix(vec3(1.00, 0.86, 0.56), vec3(0.55, 0.92, 1.00), smoothstep(0.10, 0.78, u.y));
    const nightCol = nightUplight.mul(mix(float(1.25), float(0.55), u.y));
    const col = mix(dayCol, nightCol, uNight);

    return vec4(col, alpha);
  })();

  mat.colorNode = plumeShade.rgb;
  mat.opacityNode = plumeShade.a;
  return mat;
}

/**
 * 3. 100% GPU Soft-Circular Camera-Facing Water Pearls & Feathery Mist Curtain (`InstancedMesh`, 0ms CPU!).
 * Uses smooth Gaussian circular alpha billboards oriented cleanly toward the camera (including straight top-down!)
 * so there are ZERO square/diamond polygon artifacts.
 */
export function createFountainSprayTSL(
  uTime = uniform(0.0).setGroup(renderGroup),
  uNight = uniform(0.0).setGroup(renderGroup)
) {
  const mat = new T.MeshBasicNodeMaterial({
    color: 0xffffff,
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide
  });
  mat.userData = {
    noDedup: true,
    dynamicMaterial: true,
    notLamp: true,
    uTime,
    uNight
  };

  // Per-instance attributes:
  // aOrigin:   (ox, oy, oz, encodedRadius: >0 = crisp pearl droplet, <0 = soft airy mist puff!)
  // aVelPhase: (vx, vy, vz, phase0)
  const aOrigin = attribute('aOrigin', 'vec4');
  const aVelPhase = attribute('aVelPhase', 'vec4');
  const GRAVITY = float(9.4);

  mat.positionNode = Fn(() => {
    const vy = aVelPhase.y;
    const flightT = max(float(0.32), vy.mul(2.0).div(GRAVITY));
    const life = fract(uTime.div(flightT).add(aVelPhase.w));
    const t = life.mul(flightT);

    // Exact parabolic ballistic arc hugging each plume column
    const cx = aOrigin.x.add(aVelPhase.x.mul(t));
    const cy = max(float(0.02), aOrigin.y.add(vy.mul(t)).sub(GRAVITY.mul(0.5).mul(t).mul(t)));
    const cz = aOrigin.z.add(aVelPhase.z.mul(t));
    const center = vec3(cx, cy, cz);

    const isMist = step(aOrigin.w, float(0.0));
    const baseR = abs(aOrigin.w);
    // Droplets grow subtly mid-arc & vanish on splashdown; mist puffs expand gently as they rise!
    const dropEnv = smoothstep(0.0, 0.08, life).mul(float(1.0).sub(smoothstep(0.82, 1.0, life)));
    const mistEnv = float(0.55).add(life.mul(0.95));
    const rad = baseR.mul(mix(float(0.65).add(dropEnv.mul(0.50)), mistEnv, isMist));
    // Subtle vertical droplet stretch (none on soft mist puffs)
    const stretchY = mix(float(1.0).add(abs(vy.sub(GRAVITY.mul(t))).mul(0.09)), float(1.0), isMist);

    // Camera-facing orthonormal billboard basis in exact fountain local space (works under ANY rotation/scale & straight top-down!)
    const camLocal = modelWorldMatrixInverse.mul(vec4(cameraPosition, 1.0)).xyz;
    const toCam = normalize(camLocal.sub(center));
    const refUp = select(abs(toCam.y).greaterThan(0.96), vec3(0.0, 0.0, 1.0), vec3(0.0, 1.0, 0.0));
    const bbRight = normalize(cross(refUp, toCam));
    const bbUp = normalize(cross(toCam, bbRight));

    // PlaneGeometry(0.1, 0.1) translated to y = +0.05 -> normalize local quad offset to [-1..+1]
    const qx = positionLocal.x.mul(20.0);
    const qy = positionLocal.y.sub(0.05).mul(20.0);

    return center
      .add(bbRight.mul(qx.mul(rad)))
      .add(bbUp.mul(qy.mul(rad).mul(stretchY)));
  })();

  const sprayCol = Fn(() => {
    const vy = aVelPhase.y;
    const flightT = max(float(0.32), vy.mul(2.0).div(GRAVITY));
    const life = fract(uTime.div(flightT).add(aVelPhase.w));
    const isMist = step(aOrigin.w, float(0.0));

    // Smooth circular radial falloff from PlaneGeometry UV (0 at center -> 1 at circle edge) -> ZERO squares!
    const dist = length(uv().sub(vec2(0.5, 0.5))).mul(2.0);
    const dropCircle = smoothstep(1.0, 0.18, dist);
    const mistCircle = pow(clamp(float(1.0).sub(dist), 0.0, 1.0), 2.2);
    const shapeAlpha = mix(dropCircle.mul(dropCircle), mistCircle, isMist);

    const lifeFade = smoothstep(0.0, 0.10, life).mul(float(1.0).sub(smoothstep(0.68, 1.0, life)));
    const peakOpacity = mix(float(0.72), float(0.20), isMist);
    const alpha = shapeAlpha.mul(lifeFade).mul(peakOpacity);

    // Bright pearlescent sunlit highlight in droplet core; warm champagne-aqua underwater uplight at night
    const dayCol = mix(vec3(0.84, 0.95, 0.99), vec3(1.0, 1.0, 1.0), smoothstep(0.65, 0.0, dist));
    const nightCol = mix(vec3(1.0, 0.88, 0.62), vec3(0.68, 0.94, 1.0), smoothstep(0.15, 0.65, life));
    const col = mix(dayCol, nightCol, uNight);
    return vec4(col, alpha);
  })();

  mat.colorNode = sprayCol.rgb;
  mat.opacityNode = sprayCol.a;
  return mat;
}
