/**
 * tsl-shaders/tsl-fountain.js
 * AAA WebGPU + TSL v3 Fountain Shader Suite for AN PHIM HQ Arrival Fountain (`a_hq_fountain`):
 *  1. createFountainWaterTSL: Crystal turquoise basin water with 5-jet concentric interference
 *     ripples, crisp tonemapped splash foam rings (zero center blowout!), day & night caustics,
 *     Fresnel sky glints, and jewel-like per-jet underwater LED uplighting.
 *  2. createFountainPlumeTSL: Volumetric multi-shell water plumes launching flush from bronze
 *     nozzles (zero base gap, zero conical skirt) with high-frequency broken falling water
 *     filaments, living height choreography, and balanced warm-to-aqua night uplight.
 *  3. createFountainSprayTSL: 100% GPU soft-circular camera-facing water pearls & feathery mist
 *     (`InstancedMesh`, 0.00ms CPU) using `modelWorldMatrixInverse` so billboards stay round
 *     under any rotation/scale and straight top-down views.
 *  4. createFountainPoolFloorTSL: Submerged ceramic glass mosaic tile floor with radial basin
 *     depth AO and live animated underwater caustics (both sunlit daytime & LED-lit nighttime).
 *  5. applyFountainWetStoneTSL: Architectural under-lip coping shadow, glossy darkened waterline
 *     wet-stone band, night underwater rim bounce, and lower base contact AO on travertine walls.
 *  6. createBollardLightPoolTSL: Zero-cost additive warm-amber radial ground light pools under
 *     the 4 garden bollard lamps synced seamlessly with `uNight`.
 */
import * as T from 'three';
import {
  Fn, float, vec2, vec3, vec4, uniform, attribute, renderGroup,
  positionLocal, positionWorld, normalLocal, normalWorld, cameraPosition, modelWorldMatrixInverse, uv,
  sin, cos, exp, pow, abs, min, max, dot, cross, length, normalize, reflect, fract, floor,
  clamp, mix, smoothstep, step, select
} from 'three/tsl';
import {
  tslHash21, tslNoise2, tslFbm4, tslWaterCaustic,
  composeColorNode, composeRoughnessNode
} from './tsl-utils.js';

/** Exact local XZ positions & relative strength of the 5 fountain jets (shared by water ripples, plumes, floor & spray). */
export const FOUNTAIN_JETS = [
  { x:  0.00, z:  0.05, h: 4.35, r: 0.34, strength: 1.00, phase: 0.00, label: 'Cột nước chính' },
  { x: -1.12, z: -0.42, h: 2.85, r: 0.23, strength: 0.72, phase: 1.35, label: 'Cột nước phụ trái' },
  { x:  1.12, z: -0.42, h: 2.85, r: 0.23, strength: 0.72, phase: 2.70, label: 'Cột nước phụ phải' },
  { x: -2.12, z:  0.98, h: 2.05, r: 0.19, strength: 0.58, phase: 4.10, label: 'Cột nước cánh trái' },
  { x:  2.12, z:  0.98, h: 2.05, r: 0.19, strength: 0.58, phase: 5.35, label: 'Cột nước cánh phải' }
];

/**
 * 1. Crystal-Clear Fountain Basin Water Surface (TSL WebGPU).
 * Uses tight per-jet underwater LED halos + Reinhard soft compression so all 5 jets remain
 * crisp, individually separated jewels at night with zero overexposed center blob!
 */
export function createFountainWaterTSL(
  uTime = uniform(0.0).setGroup(renderGroup),
  uNight = uniform(0.0).setGroup(renderGroup)
) {
  const mat = new T.MeshStandardNodeMaterial({
    color: 0x3b96b8,
    emissive: 0x051a24,
    emissiveIntensity: 0.05,
    roughness: 0.10,
    metalness: 0.08,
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

  // Higher night roughness prevents an artificial hard white PointLight specular pinhole on the water
  mat.roughnessNode = mix(float(0.10), float(0.32), uNight);

  // Subtle rim-safe wave heave
  mat.positionNode = Fn(() => {
    const p = positionLocal.toVar();
    let heave = float(0.0);
    for (const j of FOUNTAIN_JETS) {
      const d = length(p.xz.sub(vec2(j.x, j.z)));
      const ring = sin(d.mul(13.0).sub(uTime.mul(7.5)).add(j.phase)).mul(exp(d.mul(-1.45)));
      heave = heave.add(ring.mul(0.012 * j.strength));
    }
    p.y.addAssign(heave);
    return p;
  })();

  const waterSurface = Fn(() => {
    const lp = positionLocal;
    const wp = positionWorld;

    // Exact analytic 3-lobe inner-wall SDF for crisp Genshin/Wind-Waker shoreline edge foam!
    const smin = (a, b, k) => {
      const h = max(float(k).sub(abs(a.sub(b))), float(0.0)).div(k);
      return min(a, b).sub(h.mul(h).mul(k * 0.25));
    };
    const dL0 = length(lp.xz.sub(vec2(0.0, -1.78))).sub(1.56);
    const dL1 = length(lp.xz.sub(vec2(-1.64, 0.86))).sub(1.66);
    const dL2 = length(lp.xz.sub(vec2(1.64, 0.86))).sub(1.66);
    const sdfWall = smin(smin(dL0, dL1, 0.92), dL2, 0.92);
    const distFromWall = max(float(0.0), float(-0.02).sub(sdfWall));

    let rippleSum = float(0.0);
    let graphicFoamSum = float(0.0);
    let softAerationSum = float(0.0);
    let glowSum = float(0.0);
    let poolBounce = float(0.0);

    const nOrganic = tslNoise2(lp.xz.mul(2.8).add(vec2(uTime.mul(0.32), uTime.mul(-0.26))));
    const nFine = tslNoise2(lp.xz.mul(7.5).sub(vec2(uTime.mul(0.65), uTime.mul(0.52))));

    for (const j of FOUNTAIN_JETS) {
      const delta = lp.xz.sub(vec2(j.x, j.z));
      const d = length(delta);
      const dir = delta.div(max(d, float(0.001)));

      // Smooth concentric water wave ripples
      const wWave = sin(d.mul(17.0).sub(uTime.mul(7.6)).add(j.phase).add(nOrganic.mul(1.2)))
        .mul(exp(d.mul(-1.20)));
      rippleSum = rippleSum.add(wWave.mul(j.strength));

      // Seamless radial-advected noise (ZERO atan branch-cut seam!) for breaking expanding rings into clean arcs
      const radialBreak = tslNoise2(dir.mul(2.8).add(vec2(d.mul(1.6).sub(uTime.mul(1.2)), j.phase * 3.1)));

      // 1) Tight aerated bright base halo directly beneath the 3D boiling foam collar
      const collarR = j.r * 1.42;
      const basePool = smoothstep(collarR + 0.38, collarR * 0.45, d.add(radialBreak.sub(0.5).mul(0.28)))
        .mul(0.62 * j.strength);
      softAerationSum = softAerationSum.add(basePool);

      // 2) Crisp Genshin/Wind-Waker expanding stylized foam rings radiating cleanly 0.3m -> 1.9m across the pool!
      const ringPhase = d.mul(8.8).sub(uTime.mul(4.6)).add(j.phase).add(nOrganic.mul(0.85));
      const ringCrest = smoothstep(0.58, 0.96, sin(ringPhase));
      const ringFalloff = exp(d.mul(-0.92)).mul(smoothstep(j.r * 0.55, j.r * 1.15, d));
      // Break outer rings gracefully into curved Wind-Waker white foam crescents (continuous near core -> clean arcs further out!)
      const arcCut = smoothstep(0.28, 0.56, radialBreak.add(smoothstep(j.r * 3.8, j.r * 1.1, d).mul(0.42)));
      const crispArc = ringCrest.mul(arcCut).mul(ringFalloff).mul(0.88 * j.strength);
      graphicFoamSum = graphicFoamSum.add(crispArc);

      // Tight jewel-like underwater LED halo per jet (keeps rich turquoise troughs between center jets!)
      glowSum = glowSum.add(exp(d.mul(-2.85)).mul(j.strength));
      poolBounce = poolBounce.add(exp(d.mul(-0.78)).mul(j.strength));
    }

    // 3) Delicate lapping stylized shoreline foam ribbon hugging the 3-lobe travertine basin wall!
    const shoreWave = sin(uTime.mul(2.4).add(nOrganic.mul(4.2))).mul(0.022);
    const shoreWidth = float(0.068).add(shoreWave).add(nFine.sub(0.5).mul(0.025));
    const shoreLine = smoothstep(shoreWidth, shoreWidth.sub(0.022), distFromWall).mul(0.62);
    const shoreRipple = smoothstep(0.72, 0.88, sin(distFromWall.mul(26.0).sub(uTime.mul(3.2)).add(nOrganic.mul(2.0))))
      .mul(smoothstep(0.28, 0.05, distFromWall))
      .mul(0.28);

    const graphicFoam = clamp(graphicFoamSum.add(shoreLine).add(shoreRipple), 0.0, 1.0);
    const softFoam = softAerationSum.div(softAerationSum.add(0.85));
    const nightCore = glowSum.div(glowSum.add(0.88));
    const nightBounce = clamp(poolBounce.mul(0.32), 0.0, 0.85);

    const caustic = smoothstep(
      0.44,
      0.88,
      tslWaterCaustic(lp.xz.mul(1.42).add(vec2(uTime.mul(0.18), uTime.mul(-0.14))), uTime.mul(1.65))
    );

    // Crystal cerulean-turquoise day palette; deep rich lagoon teal at night!
    const dayDeep = vec3(0.085, 0.345, 0.475);
    const dayShallow = vec3(0.235, 0.585, 0.715);
    const nightDeep = vec3(0.018, 0.095, 0.145);
    const nightShallow = vec3(0.038, 0.165, 0.225);
    const wallShallow = smoothstep(0.55, 0.02, distFromWall);
    const dayBase = mix(dayDeep, dayShallow, wallShallow.mul(0.55).add(0.25));
    const nightBase = mix(nightDeep, nightShallow, wallShallow.mul(0.45).add(0.15));
    let col = mix(dayBase, nightBase, uNight).toVar();

    // Sunlit daytime caustics + luminous underwater LED aqua-gold caustics at night
    const dayCaustCol = vec3(0.38, 0.72, 0.84).mul(caustic).mul(0.26).mul(float(1.0).sub(uNight));
    const nightCaustCol = mix(vec3(0.14, 0.62, 0.76), vec3(0.85, 0.72, 0.42), nightCore)
      .mul(caustic)
      .mul(float(0.18).add(nightBounce.mul(0.36)))
      .mul(uNight);
    col.addAssign(dayCaustCol.add(nightCaustCol));

    // Subtle aerated turquoise-white subsurface glow beneath the 3D boiling foam collars
    const aerCol = mix(vec3(0.62, 0.90, 0.96), vec3(0.35, 0.74, 0.82), uNight);
    col.assign(mix(col, aerCol, softFoam.mul(0.52)));

    // Crisp ripple crest highlights
    const rippleCol = mix(vec3(0.55, 0.86, 0.96), vec3(0.24, 0.72, 0.84), uNight);
    col.addAssign(rippleCol.mul(max(float(0.0), rippleSum)).mul(mix(float(0.16), float(0.22), uNight)));

    // View-dependent Fresnel sky reflection
    const vDir = normalize(cameraPosition.sub(wp));
    const pertN = normalize(vec3(
      rippleSum.mul(0.09).add(nFine.sub(0.5).mul(0.045)),
      1.0,
      rippleSum.mul(-0.08).add(nOrganic.sub(0.5).mul(0.045))
    ));
    const fres = pow(max(0.0001, float(1.0).sub(clamp(dot(pertN, vDir), 0.0, 1.0))), 2.8);
    const rDir = reflect(vDir.negate(), pertN);
    const skyRefl = mix(
      mix(vec3(0.42, 0.72, 0.90), vec3(0.92, 0.96, 1.0), smoothstep(0.2, 0.7, tslFbm4(rDir.xz.mul(0.75).add(uTime.mul(0.01))))),
      vec3(0.04, 0.10, 0.17),
      uNight
    );
    col.assign(mix(col, skyRefl, fres.mul(mix(float(0.42), float(0.28), uNight))));

    // Daytime sun sparkle pinpoints
    const sunDir = normalize(vec3(-0.476, 0.774, 0.417));
    const halfV = normalize(sunDir.add(vDir));
    const spec = pow(max(dot(pertN, halfV), 0.0), 96.0).mul(1.25).mul(float(1.0).sub(uNight));
    col.addAssign(vec3(1.0, 0.99, 0.95).mul(spec));

    // Jewel-like per-jet underwater LED uplight
    const underwaterLed = mix(vec3(0.14, 0.74, 0.86), vec3(1.00, 0.80, 0.44), smoothstep(0.22, 0.76, nightCore));
    col.addAssign(underwaterLed.mul(nightCore).mul(0.58).mul(uNight));

    // Crisp Wind-Waker / Genshin graphic white foam arcs & shoreline ribbon!
    const foamNightCol = mix(vec3(0.56, 0.88, 0.96), vec3(0.98, 0.88, 0.66), smoothstep(0.15, 0.70, nightCore));
    const foamColor = mix(vec3(0.97, 0.995, 1.0), foamNightCol, uNight);
    col.assign(mix(col, foamColor, graphicFoam.mul(mix(float(0.94), float(0.84), uNight))));

    const alpha = clamp(float(0.56).add(softFoam.mul(0.22)).add(graphicFoam.mul(0.38)).add(fres.mul(0.16)), 0.54, 0.96);
    return vec4(col, alpha);
  })();

  mat.colorNode = waterSurface.rgb;
  mat.opacityNode = waterSurface.a;
  return mat;
}

/**
 * 2. Volumetric Multi-Shell Aerated Water Plume Material (TSL WebGPU).
 * Launches flush right out of the bronze nozzle (zero base gap) with high-frequency vertical
 * broken water ribbons on the outer cascading veil (zero smooth conical skirt!).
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
  const aShell = attribute('aJetShell', 'float'); // 0 = pressurized inner core, 0.5 = mid aerated stream, 1.0 = outer falling filaments

  // 2. Volumetric Multi-Shell Water Plume Material:
  //    - Shell 0 (core): SLENDER high-pressure rising core jet (scrolls UP fast)
  //    - Shell 0.5 & 1.0 (surrounding): WIDER parabolic falling water cascade (BOTH scroll DOWN fast with gravity!)
  mat.positionNode = Fn(() => {
    const p = positionLocal.toVar();
    const u = uv();
    const v = u.y;
    const isCore = step(aShell, float(0.25));

    const breath = float(1.0)
      .add(sin(uTime.mul(2.2).add(aPhase)).mul(0.042))
      .add(sin(uTime.mul(5.2).add(aPhase.mul(1.7))).mul(0.020));
    p.y.mulAssign(breath);

    // Subtle churning foam motion at the rounded turnover crown (v > 0.65)
    const crownZone = smoothstep(0.55, 0.94, v);
    const scrollSign = mix(float(1.0), float(-1.0), isCore);
    const boilN = tslNoise2(vec2(u.x.mul(7.0).add(aPhase), v.mul(5.5).add(uTime.mul(4.5).mul(scrollSign))));
    const boilDisp = boilN.sub(0.45).mul(mix(float(0.085), float(0.032), isCore)).mul(crownZone);
    const shaftWave = sin(v.mul(14.0).add(uTime.mul(16.0).mul(scrollSign)).add(aPhase))
      .mul(mix(float(0.026), float(0.010), isCore))
      .mul(smoothstep(0.05, 0.78, v));
    const disp = shaftWave.add(boilDisp);
    p.x.addAssign(normalLocal.x.mul(disp));
    p.y.addAssign(normalLocal.y.mul(boilDisp.mul(0.65)));
    p.z.addAssign(normalLocal.z.mul(disp));
    return p;
  })();

  const plumeShade = Fn(() => {
    const u = uv();
    const wp = positionWorld;
    const vDir = normalize(cameraPosition.sub(wp));
    const nW = normalize(normalWorld);
    const isCore = step(aShell, float(0.25));   // 1 = slender central jet going UP; 0 = wider surrounding shells FALLING DOWN
    const isOuter = step(0.75, aShell);

    const crownBoost = smoothstep(0.66, 0.93, u.y);
    const edgePow = mix(mix(float(0.75), float(1.15), isOuter), float(0.32), isCore);
    const edgeSoft = pow(clamp(abs(dot(nW, vDir)), 0.0, 1.0), edgePow);

    // CRITICAL PHYSICS: ONLY the narrow core shoots UP (-1.0); ALL surrounding wider curtains FALL DOWN (+1.0)!
    const scrollDir = mix(float(1.0), float(-1.0), isCore);
    // Falling water accelerates visually as it drops down toward the basin!
    const speedA = mix(mix(float(3.1), float(3.8), isOuter), float(4.6), isCore);
    const speedB = mix(mix(float(5.2), float(6.4), isOuter), float(6.8), isCore);

    // Core is cohesive bright pressurized stream; falling curtains split into distinct vertical falling ribbons & drops!
    const freqA = mix(mix(float(12.0), float(18.0), isOuter), float(6.5), isCore);
    const freqB = mix(mix(float(22.0), float(30.0), isOuter), float(12.0), isCore);

    const uvA = vec2(u.x.mul(freqA).add(aPhase), u.y.mul(3.8).add(uTime.mul(speedA).mul(scrollDir)));
    const uvB = vec2(u.x.mul(freqB).sub(aPhase.mul(0.7)), u.y.mul(7.6).add(uTime.mul(speedB).mul(scrollDir)));
    const streakA = tslNoise2(uvA);
    const streakB = tslNoise2(uvB);
    const froth = clamp(streakA.mul(0.56).add(streakB.mul(0.58)).add(crownBoost.mul(0.28)), 0.0, 1.0);

    // Core launches flush from nozzle; falling curtains cascade all the way down into the basin foam!
    const baseFade = mix(smoothstep(0.0, 0.06, u.y), smoothstep(0.0, 0.02, u.y), isCore);
    const topFade = float(1.0).sub(smoothstep(mix(float(0.86), float(0.93), isCore), 1.0, u.y));

    // Crisp ribbon carving on falling curtains (clearly readable falling water streams, ZERO smoky blur!)
    const threshLo = mix(mix(float(0.34), float(0.44), isOuter), float(0.18), isCore);
    const threshHi = mix(mix(float(0.80), float(0.84), isOuter), float(0.76), isCore);
    const density = mix(mix(float(0.62), float(0.48), isOuter), float(0.96), isCore).add(crownBoost.mul(0.10));

    const alpha = clamp(
      smoothstep(threshLo, threshHi, froth.add(isCore.mul(0.30)))
        .mul(edgeSoft)
        .mul(baseFade)
        .mul(topFade)
        .mul(density),
      0.0,
      0.96
    );

    // Core is dense bright snowy-white; surrounding falling streams show sparkling white-aqua highlights!
    const dayCol = mix(
      mix(vec3(0.76, 0.93, 0.98), vec3(1.0, 1.0, 1.0), smoothstep(0.24, 0.76, froth)),
      vec3(1.0, 1.0, 1.0),
      max(isCore.mul(0.45), crownBoost.mul(0.60))
    );
    const nightUplight = mix(vec3(1.00, 0.84, 0.50), vec3(0.64, 0.94, 1.00), smoothstep(0.08, 0.58, u.y));
    const nightCrown = mix(nightUplight, vec3(0.90, 0.98, 1.00), max(isCore.mul(0.25), crownBoost.mul(0.45)));
    const nightCol = nightCrown.mul(mix(float(1.00), float(0.78), u.y));
    const col = mix(dayCol, nightCol, uNight);

    return vec4(col, alpha);
  })();

  mat.colorNode = plumeShade.rgb;
  mat.opacityNode = plumeShade.a;
  return mat;
}

/**
 * 3. 100% GPU Crisp Falling Water Droplets & Splash Beads (`InstancedMesh`, 0ms CPU, ZERO smoke/mist!).
 * Uses exact ballistic time-to-impact `T = (vy + sqrt(vy^2 + 2*g*h0)) / g` so apex-spawned droplets
 * arch outward from the rounded top and FALL ALL THE WAY DOWN into the pool surface, stretching cleanly
 * along their falling velocity with crisp 2D glossy water-bead edges!
 */
export function createFountainSprayTSL(
  uTime = uniform(0.0).setGroup(renderGroup),
  uNight = uniform(0.0).setGroup(renderGroup),
  waterY = 0.34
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

  // aOrigin:   (ox, oy, oz, radius) — ALL crisp water droplets (ZERO blurry smoke puffs!)
  // aVelPhase: (vx, vy, vz, phase0)
  const aOrigin = attribute('aOrigin', 'vec4');
  const aVelPhase = attribute('aVelPhase', 'vec4');
  const GRAVITY = float(9.6);
  const fWaterY = float(waterY);

  mat.positionNode = Fn(() => {
    const vy0 = aVelPhase.y;
    const h0 = max(float(0.0), aOrigin.y.sub(fWaterY));
    // Exact time from spawn (either apex or pool splash) until splashing down into `waterY`!
    const disc = max(float(0.01), vy0.mul(vy0).add(GRAVITY.mul(2.0).mul(h0)));
    const flightT = max(float(0.28), vy0.add(pow(disc, 0.5)).div(GRAVITY));
    const life = fract(uTime.div(flightT).add(aVelPhase.w));
    const t = life.mul(flightT);

    const cx = aOrigin.x.add(aVelPhase.x.mul(t));
    const cy = max(fWaterY.add(0.01), aOrigin.y.add(vy0.mul(t)).sub(GRAVITY.mul(0.5).mul(t).mul(t)));
    const cz = aOrigin.z.add(aVelPhase.z.mul(t));
    const center = vec3(cx, cy, cz);

    // Current instantaneous velocity (downward stretch makes falling gravity motion unmistakable!)
    const vyCur = vy0.sub(GRAVITY.mul(t));
    const speed = length(vec3(aVelPhase.x, vyCur, aVelPhase.z));

    const baseR = abs(aOrigin.w);
    const popEnv = smoothstep(0.0, 0.07, life).mul(float(1.0).sub(smoothstep(0.90, 1.0, life)));
    const rad = baseR.mul(float(0.75).add(popEnv.mul(0.32)));
    // Subtle elongation along falling velocity for delicate sparkling rain-like streaks
    const stretch = clamp(float(1.0).add(speed.mul(0.20)), 1.0, 2.35);

    const camLocal = modelWorldMatrixInverse.mul(vec4(cameraPosition, 1.0)).xyz;
    const toCam = normalize(camLocal.sub(center));
    // Align billboard "up" axis with actual 3D falling velocity direction projected onto camera plane!
    const velDir = normalize(vec3(aVelPhase.x, vyCur.add(0.001), aVelPhase.z));
    const crossAxis = cross(toCam, velDir);
    const useVel = length(crossAxis).greaterThan(0.08);
    const fallbackUp = select(abs(toCam.y).greaterThan(0.96), vec3(0.0, 0.0, 1.0), vec3(0.0, 1.0, 0.0));
    const bbRight = normalize(select(useVel, crossAxis, cross(fallbackUp, toCam)));
    const bbUp = normalize(cross(bbRight, toCam));

    const qx = positionLocal.x.mul(20.0);
    const qy = positionLocal.y.sub(0.05).mul(20.0);

    return center
      .add(bbRight.mul(qx.mul(rad)))
      .add(bbUp.mul(qy.mul(rad).mul(stretch)));
  })();

  const sprayCol = Fn(() => {
    const vy0 = aVelPhase.y;
    const h0 = max(float(0.0), aOrigin.y.sub(fWaterY));
    const disc = max(float(0.01), vy0.mul(vy0).add(GRAVITY.mul(2.0).mul(h0)));
    const flightT = max(float(0.28), vy0.add(pow(disc, 0.5)).div(GRAVITY));
    const life = fract(uTime.div(flightT).add(aVelPhase.w));

    // CRISP 2D stylized water-bead edge (`smoothstep(1.0, 0.50, dist)`) — bright glossy droplet, ZERO smoky halo!
    const dist = length(uv().sub(vec2(0.5, 0.5))).mul(2.0);
    const beadMask = smoothstep(1.0, 0.48, dist);
    const glint = smoothstep(0.58, 0.12, length(uv().sub(vec2(0.42, 0.62))).mul(2.0));

    const lifeFade = smoothstep(0.0, 0.08, life).mul(float(1.0).sub(smoothstep(0.88, 1.0, life)));
    const alpha = beadMask.mul(lifeFade).mul(0.88);

    // Bright icy-aqua rim + crisp snowy-white specular core; warm gold near water & cool cyan higher up at night!
    const dayCol = mix(vec3(0.76, 0.94, 1.00), vec3(1.0, 1.0, 1.0), clamp(float(0.45).add(glint.mul(0.55)), 0.0, 1.0));
    const nightCol = mix(vec3(0.68, 0.95, 1.00), vec3(1.0, 0.88, 0.60), smoothstep(0.55, 0.96, life));
    const col = mix(dayCol, nightCol, uNight);
    return vec4(col, alpha);
  })();

  mat.colorNode = sprayCol.rgb;
  mat.opacityNode = sprayCol.a;
  return mat;
}

/**
 * 3B. Sculpted 3D Stylized Boiling Splash-Foam Collar (RiME / Genshin Impact / Overwatch Technique!)
 * Replaces scattered flat 2D quads with a plump, undulating 3D toroidal boiling foam crown right
 * around the base impact ring of all 5 jets, featuring crisp stylized two-tone cel/PBR shading,
 * upward churning froth displacement, and scalloped alpha edges!
 */
export function createFountainFoamCollarTSL(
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

  const aPhase = attribute('aCollarPhase', 'float');

  // Living 3D boiling splash-crown displacement: sculpted undulating waves breaking any donut silhouette!
  mat.positionNode = Fn(() => {
    const p = positionLocal.toVar();
    const u = uv();
    const n1 = tslNoise2(vec2(u.x.mul(8.5).add(aPhase), u.y.mul(4.0).sub(uTime.mul(3.4))));
    const n2 = sin(u.x.mul(43.982).add(uTime.mul(6.0)).add(aPhase)).mul(0.5).add(0.5);
    const wave = n1.mul(0.085).add(n2.mul(0.045));
    // Sculpt lively vertical splash peaks & bumpy outer edge so it reads as boiling frothy crown, NEVER a smooth torus!
    p.x.addAssign(normalLocal.x.mul(wave));
    p.y.addAssign(max(float(-0.015), normalLocal.y.mul(wave.mul(1.9))));
    p.z.addAssign(normalLocal.z.mul(wave));
    return p;
  })();

  const collarShade = Fn(() => {
    const u = uv();
    const nW = normalize(normalWorld);
    const vDir = normalize(cameraPosition.sub(positionWorld));

    // Cellular froth + vertical splash-notch cutout so the collar breaks up organically into frothy aerated foam!
    const frothA = tslNoise2(vec2(u.x.mul(11.0).add(aPhase), u.y.mul(5.0).sub(uTime.mul(3.6))));
    const frothB = tslWaterCaustic(vec2(u.x.mul(6.5).sub(aPhase), u.y.mul(3.5).sub(uTime.mul(2.4))), uTime.mul(1.8));
    const froth = frothA.mul(0.55).add(frothB.mul(0.52));

    const topWeight = smoothstep(-0.15, 0.85, nW.y);
    const fres = pow(clamp(abs(dot(nW, vDir)), 0.0, 1.0), 0.55);
    // Crisp scalloped cutout carves organic bubbly perforations along the outer skirt!
    const scallop = smoothstep(0.38, 0.58, froth.add(topWeight.mul(0.28)));
    const alpha = clamp(scallop.mul(fres).mul(0.84), 0.0, 0.88);

    // Stylized 2-tone foam: luminous white crest + airy turquoise-aqua shaded troughs
    const sunLit = smoothstep(0.25, 0.82, nW.y.mul(0.68).add(froth.mul(0.38)));
    const dayCol = mix(vec3(0.58, 0.88, 0.96), vec3(1.0, 1.0, 1.0), sunLit);
    const nightCol = mix(vec3(1.00, 0.82, 0.48), vec3(0.76, 0.96, 1.00), smoothstep(0.22, 0.82, topWeight));
    const col = mix(dayCol, nightCol, uNight);

    return vec4(col, alpha);
  })();

  mat.colorNode = collarShade.rgb;
  mat.opacityNode = collarShade.a;
  return mat;
}

/**
 * 4. Submerged Glass Ceramic Mosaic Pool Floor with Live Day & Night Caustics (TSL WebGPU).
 */
export function createFountainPoolFloorTSL(
  uTime = uniform(0.0).setGroup(renderGroup),
  uNight = uniform(0.0).setGroup(renderGroup)
) {
  const mat = new T.MeshStandardNodeMaterial({
    color: 0x22627c,
    roughness: 0.42,
    metalness: 0.06
  });
  mat.userData = {
    noDedup: true,
    dynamicMaterial: true,
    notLamp: true,
    uTime,
    uNight
  };

  const floorShade = Fn(() => {
    const lp = positionLocal;
    // Crisp ~14.5cm ceramic pool mosaic tiles with subtle per-tile turquoise variation & fine grout lines
    const tileUV = lp.xz.mul(6.9);
    const tileId = floor(tileUV);
    const tileF = fract(tileUV);
    const edgeDist = min(min(tileF.x, float(1.0).sub(tileF.x)), min(tileF.y, float(1.0).sub(tileF.y)));
    const tileMask = smoothstep(0.035, 0.095, edgeDist);
    const tileRnd = tslHash21(tileId);

    const tileA = vec3(0.085, 0.34, 0.45);
    const tileB = vec3(0.145, 0.47, 0.58);
    const groutCol = vec3(0.055, 0.21, 0.29);
    const mosaicCol = mix(groutCol, mix(tileA, tileB, tileRnd), tileMask);

    // Radial basin depth shading (richer deep lagoon edge near inner walls)
    const radial = length(lp.xz.mul(vec2(0.30, 0.34)));
    const edgeAO = mix(float(1.0), float(0.66), smoothstep(0.55, 1.05, radial));

    // Animated submerged caustics across ALL 3 lobes!
    const caustic = smoothstep(
      0.40,
      0.86,
      tslWaterCaustic(lp.xz.mul(1.55).add(vec2(uTime.mul(0.16), uTime.mul(-0.12))), uTime.mul(1.55))
    );

    // Distance-weighted underwater LED glow falling onto the tiled floor
    let ledPool = float(0.0);
    for (const j of FOUNTAIN_JETS) {
      const d = length(lp.xz.sub(vec2(j.x, j.z)));
      ledPool = ledPool.add(exp(d.mul(-1.35)).mul(j.strength));
    }
    const ledTone = ledPool.div(ledPool.add(1.1));

    const dayCol = mosaicCol.mul(edgeAO).add(vec3(0.28, 0.56, 0.68).mul(caustic).mul(0.32));
    const nightBase = mosaicCol.mul(edgeAO).mul(float(0.22).add(ledTone.mul(0.55)));
    const nightCaustic = mix(vec3(0.12, 0.58, 0.72), vec3(0.92, 0.76, 0.44), smoothstep(0.35, 0.85, ledTone))
      .mul(caustic)
      .mul(float(0.18).add(ledTone.mul(0.45)));
    const nightCol = nightBase.add(nightCaustic);

    return mix(dayCol, nightCol, uNight);
  })();

  mat.colorNode = floorShade;
  // Soft self-luminous underwater bounce at night so the outer mosaic lobes read clearly under dark sky!
  mat.emissiveNode = Fn(() => {
    const lp = positionLocal;
    const caustic = smoothstep(
      0.44,
      0.88,
      tslWaterCaustic(lp.xz.mul(1.55).add(vec2(uTime.mul(0.16), uTime.mul(-0.12))), uTime.mul(1.55))
    );
    let ledPool = float(0.0);
    for (const j of FOUNTAIN_JETS) {
      const d = length(lp.xz.sub(vec2(j.x, j.z)));
      ledPool = ledPool.add(exp(d.mul(-1.15)).mul(j.strength));
    }
    const ledTone = ledPool.div(ledPool.add(1.25));
    const glow = mix(vec3(0.05, 0.28, 0.36), vec3(0.42, 0.44, 0.28), smoothstep(0.38, 0.82, ledTone))
      .mul(float(0.26).add(caustic.mul(0.52)))
      .mul(float(0.22).add(ledTone.mul(0.65)));
    return glow.mul(uNight);
  })();

  return mat;
}

/**
 * 5. Architectural Travertine Wet-Stone Band, Under-Lip Coping Shadow & Base Contact AO (TSL WebGPU).
 * Chains cleanly onto an existing `applyArchSurfaceTSL(..., 'travertine')` material!
 */
export function applyFountainWetStoneTSL(
  mat,
  uNight = uniform(0.0).setGroup(renderGroup),
  waterY = 0.34,
  rimTopY = 0.46
) {
  if (!mat) return mat;
  mat.userData = { ...(mat.userData || {}), noDedup: true, dynamicMaterial: true, uNight };

  composeColorNode(mat, baseRgb => Fn(() => {
    const ly = positionLocal.y;
    // Architectural under-lip shadow tucked immediately below the overhanging coping rim
    const underLip = smoothstep(rimTopY - 0.19, rimTopY - 0.085, ly)
      .mul(float(1.0).sub(smoothstep(rimTopY - 0.08, rimTopY - 0.04, ly)));
    // Wet splash band right along the waterline (`waterY - 0.08 .. waterY + 0.08`)
    const wetBand = smoothstep(waterY - 0.14, waterY - 0.01, ly)
      .mul(float(1.0).sub(smoothstep(waterY + 0.015, waterY + 0.095, ly)));
    // Lower skirt ground-contact AO darkening where stone descends into the stepped plinth & lawn
    const baseAO = float(1.0).sub(smoothstep(-0.38, 0.08, ly)).mul(0.24);

    const shade = float(1.0).sub(underLip.mul(0.18)).sub(wetBand.mul(0.20)).sub(baseAO);
    return baseRgb.mul(shade);
  })());

  // Wet stone along the waterline gets noticeably glossier (roughness drops ~0.56 -> ~0.24)
  composeRoughnessNode(mat, baseR => Fn(() => {
    const ly = positionLocal.y;
    const wetBand = smoothstep(waterY - 0.14, waterY - 0.01, ly)
      .mul(float(1.0).sub(smoothstep(waterY + 0.015, waterY + 0.095, ly)));
    return mix(baseR, float(0.24), wetBand);
  })());

  // Soft night underwater aqua-warm bounce lighting the inner stone band around the waterline
  mat.emissiveNode = Fn(() => {
    const ly = positionLocal.y;
    const lp = positionLocal;
    const rimBand = smoothstep(waterY - 0.08, waterY + 0.02, ly)
      .mul(float(1.0).sub(smoothstep(waterY + 0.04, rimTopY - 0.06, ly)));
    // Only inner-facing normals catch the underwater pool bounce (dot with inward radial vector > 0)
    const radialOut = normalize(vec3(lp.x, 0.0, lp.z.sub(0.05)));
    const innerFacing = smoothstep(-0.15, 0.45, dot(normalLocal, radialOut).negate());
    return vec3(0.18, 0.44, 0.42).mul(rimBand).mul(innerFacing).mul(0.26).mul(uNight);
  })();

  mat.needsUpdate = true;
  return mat;
}

/**
 * 6. Zero-Cost Warm-Gold Ground Light Pool for Garden Bollard Lamps (TSL WebGPU).
 */
export function createBollardLightPoolTSL(uNight = uniform(0.0).setGroup(renderGroup)) {
  const mat = new T.MeshBasicNodeMaterial({
    color: 0xffc86e,
    transparent: true,
    depthWrite: false,
    blending: T.AdditiveBlending,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2
  });
  mat.userData = {
    noDedup: true,
    dynamicMaterial: true,
    notLamp: true,
    uNight
  };

  const poolGlow = Fn(() => {
    const dist = length(uv().sub(vec2(0.5, 0.5))).mul(2.0);
    const radial = pow(clamp(float(1.0).sub(dist), 0.0, 1.0), 2.35);
    const core = pow(clamp(float(1.0).sub(dist), 0.0, 1.0), 5.0);
    const nightOn = smoothstep(0.22, 0.74, uNight);
    const col = mix(vec3(0.95, 0.62, 0.24), vec3(1.0, 0.88, 0.62), core);
    const alpha = radial.mul(0.46).mul(nightOn);
    return vec4(col, alpha);
  })();

  mat.colorNode = poolGlow.rgb;
  mat.opacityNode = poolGlow.a;
  return mat;
}
