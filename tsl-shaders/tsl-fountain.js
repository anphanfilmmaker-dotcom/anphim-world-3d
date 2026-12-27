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

    let rippleSum = float(0.0);
    let foamSum = float(0.0);
    let glowSum = float(0.0);
    let poolBounce = float(0.0);
    const nFoam = tslNoise2(lp.xz.mul(3.8).add(vec2(uTime.mul(0.45), uTime.mul(-0.38))));
    const nFine = tslNoise2(lp.xz.mul(9.0).sub(vec2(uTime.mul(0.85), uTime.mul(0.62))));

    for (const j of FOUNTAIN_JETS) {
      const d = length(lp.xz.sub(vec2(j.x, j.z)));
      const wWave = sin(d.mul(18.5).sub(uTime.mul(8.8)).add(j.phase).add(nFoam.mul(1.5)))
        .mul(exp(d.mul(-1.25)));
      rippleSum = rippleSum.add(wWave.mul(j.strength));

      // Crisp tight splash collar + delicate radiating ripple rings around EACH individual jet
      const coreR = j.r * 1.48;
      const coreFoam = smoothstep(coreR + 0.24, coreR * 0.25, d.add(nFoam.sub(0.5).mul(0.24)))
        .mul(0.76 * j.strength);
      const splashRing = smoothstep(0.40, 0.94, sin(d.mul(12.5).sub(uTime.mul(5.6)).add(j.phase)))
        .mul(exp(d.mul(-1.85)))
        .mul(smoothstep(0.10, 0.42, d))
        .mul(0.44 * j.strength)
        .mul(float(0.65).add(nFine.mul(0.55)));
      foamSum = foamSum.add(coreFoam).add(splashRing);

      // Tight jewel-like underwater LED halo per jet (decay -2.85 keeps dark turquoise troughs between the 3 center jets!)
      glowSum = glowSum.add(exp(d.mul(-2.85)).mul(j.strength));
      // Broad soft cyan underwater bounce reaching into all 3 outer lobes
      poolBounce = poolBounce.add(exp(d.mul(-0.78)).mul(j.strength));
    }

    // Soft Reinhard compression prevents overlapping center foam/glow from clipping to a flat bright blob!
    const foam = foamSum.div(foamSum.add(0.62));
    const nightCore = glowSum.div(glowSum.add(0.88));
    const nightBounce = clamp(poolBounce.mul(0.32), 0.0, 0.85);

    const caustic = smoothstep(
      0.44,
      0.88,
      tslWaterCaustic(lp.xz.mul(1.42).add(vec2(uTime.mul(0.18), uTime.mul(-0.14))), uTime.mul(1.65))
    );

    // Crystal cerulean-turquoise day palette; deep rich lagoon teal at night so LEDs & caustics pop!
    const dayDeep = vec3(0.085, 0.325, 0.445);
    const dayShallow = vec3(0.245, 0.565, 0.685);
    const nightDeep = vec3(0.018, 0.095, 0.145);
    const nightShallow = vec3(0.038, 0.165, 0.225);
    const distCenter = length(lp.xz.mul(vec2(0.28, 0.34)));
    const dayBase = mix(dayDeep, dayShallow, smoothstep(0.25, 1.0, distCenter));
    const nightBase = mix(nightDeep, nightShallow, smoothstep(0.20, 0.95, distCenter));
    let col = mix(dayBase, nightBase, uNight).toVar();

    // Sunlit daytime caustics + luminous underwater LED aqua-gold caustics at night across ALL 3 lobes!
    const dayCaustCol = vec3(0.38, 0.70, 0.82).mul(caustic).mul(0.28).mul(float(1.0).sub(uNight));
    const nightCaustCol = mix(vec3(0.14, 0.62, 0.76), vec3(0.85, 0.72, 0.42), nightCore)
      .mul(caustic)
      .mul(float(0.18).add(nightBounce.mul(0.36)))
      .mul(uNight);
    col.addAssign(dayCaustCol.add(nightCaustCol));

    // Crisp ripple crest highlights (visible both day and night!)
    const rippleCol = mix(vec3(0.55, 0.84, 0.94), vec3(0.24, 0.72, 0.84), uNight);
    col.addAssign(rippleCol.mul(max(float(0.0), rippleSum)).mul(mix(float(0.15), float(0.22), uNight)));

    // View-dependent Fresnel sky reflection
    const vDir = normalize(cameraPosition.sub(wp));
    const pertN = normalize(vec3(
      rippleSum.mul(0.09).add(nFine.sub(0.5).mul(0.055)),
      1.0,
      rippleSum.mul(-0.08).add(nFoam.sub(0.5).mul(0.055))
    ));
    const fres = pow(max(0.0001, float(1.0).sub(clamp(dot(pertN, vDir), 0.0, 1.0))), 2.8);
    const rDir = reflect(vDir.negate(), pertN);
    const skyRefl = mix(
      mix(vec3(0.42, 0.72, 0.90), vec3(0.92, 0.96, 1.0), smoothstep(0.2, 0.7, tslFbm4(rDir.xz.mul(0.75).add(uTime.mul(0.01))))),
      vec3(0.04, 0.10, 0.17),
      uNight
    );
    col.assign(mix(col, skyRefl, fres.mul(mix(float(0.45), float(0.30), uNight))));

    // Daytime sun sparkle pinpoints across active ripples
    const sunDir = normalize(vec3(-0.476, 0.774, 0.417));
    const halfV = normalize(sunDir.add(vDir));
    const spec = pow(max(dot(pertN, halfV), 0.0), 96.0).mul(1.30).mul(float(1.0).sub(uNight));
    col.addAssign(vec3(1.0, 0.99, 0.95).mul(spec));

    // Jewel-like per-jet underwater LED uplight (crisp turquoise outer halo -> warm champagne core, zero overexposure!)
    const underwaterLed = mix(vec3(0.14, 0.74, 0.86), vec3(1.00, 0.80, 0.44), smoothstep(0.22, 0.76, nightCore));
    col.addAssign(underwaterLed.mul(nightCore).mul(0.62).mul(uNight));

    // Aerated splash foam rings (frothy white by day; delicately lit champagne-aqua at night preserving ring detail!)
    const foamNightCol = mix(vec3(0.52, 0.86, 0.94), vec3(0.96, 0.86, 0.64), smoothstep(0.15, 0.68, nightCore));
    const foamColor = mix(vec3(0.95, 0.985, 1.0), foamNightCol, uNight);
    col.assign(mix(col, foamColor, foam.mul(mix(float(0.90), float(0.74), uNight))));

    // Crystal translucent water so the submerged ceramic mosaic tiles & floor caustics show through clearly!
    const alpha = clamp(float(0.58).add(foam.mul(0.34)).add(fres.mul(0.18)), 0.56, 0.94);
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

  mat.positionNode = Fn(() => {
    const p = positionLocal.toVar();
    const u = uv();
    const v = u.y;
    const breath = float(1.0)
      .add(sin(uTime.mul(2.1).add(aPhase)).mul(0.048))
      .add(sin(uTime.mul(5.1).add(aPhase.mul(1.7))).mul(0.022));
    p.y.mulAssign(breath);

    // Organic boiling-foam turbulence concentrated near the rounded apex crown (`v > 0.55`)
    // so the top dome churns like real aerated water instead of looking like a rigid capsule!
    const crownZone = smoothstep(0.45, 0.92, v);
    const boilN = tslNoise2(vec2(u.x.mul(6.0).add(aPhase), v.mul(5.0).sub(uTime.mul(4.2))));
    const boilDisp = boilN.sub(0.45).mul(mix(float(0.055), float(0.115), aShell)).mul(crownZone);
    const shaftFlutter = sin(v.mul(15.0).sub(uTime.mul(17.0)).add(aPhase))
      .mul(mix(float(0.012), float(0.028), aShell))
      .mul(smoothstep(0.04, 0.72, v));
    const disp = shaftFlutter.add(boilDisp);
    p.x.addAssign(normalLocal.x.mul(disp));
    p.y.addAssign(normalLocal.y.mul(boilDisp.mul(0.75)));
    p.z.addAssign(normalLocal.z.mul(disp));
    return p;
  })();

  const plumeShade = Fn(() => {
    const u = uv();
    const wp = positionWorld;
    const vDir = normalize(cameraPosition.sub(wp));
    const nW = normalize(normalWorld);
    const isOuter = step(0.75, aShell);

    // Soft volumetric Fresnel feathering (gentler on the rounded crown so the top dome stays plump & full!)
    const crownBoost = smoothstep(0.58, 0.90, u.y);
    const edgePow = mix(mix(float(0.36), float(1.15), aShell), float(0.42), crownBoost.mul(0.55));
    const edgeSoft = pow(clamp(abs(dot(nW, vDir)), 0.0, 1.0), edgePow);

    // Inner & mid rush UPWARD; outer falling curtain cascades DOWNWARD in frothy aerated ribbons!
    const scrollDir = mix(float(-1.0), float(0.78), isOuter);
    const speedA = mix(float(3.8), float(2.2), aShell);
    const speedB = mix(float(5.6), float(3.4), aShell);

    const freqA = mix(float(7.5), float(15.0), isOuter);
    const freqB = mix(float(14.0), float(25.0), isOuter);

    const uvA = vec2(u.x.mul(freqA).add(aPhase), u.y.mul(3.4).add(uTime.mul(speedA).mul(scrollDir)));
    const uvB = vec2(u.x.mul(freqB).sub(aPhase.mul(0.7)), u.y.mul(6.8).add(uTime.mul(speedB).mul(scrollDir)));
    const streakA = tslNoise2(uvA);
    const streakB = tslNoise2(uvB);
    // Boost froth density at the rounded apex crown where water slows & piles up into thick white foam!
    const froth = clamp(streakA.mul(0.56).add(streakB.mul(0.56)).add(crownBoost.mul(0.34)), 0.0, 1.0);

    // Core launches flush from nozzle; top stays FULL & ROUND all the way to the dome cap (`0.93 -> 1.00`)!
    const baseFade = mix(smoothstep(0.0, 0.022, u.y), smoothstep(0.0, 0.10, u.y), isOuter);
    const topFade = float(1.0).sub(smoothstep(mix(float(0.92), float(0.84), isOuter), 1.0, u.y));

    const threshLo = mix(float(0.20), float(0.38), isOuter);
    const threshHi = mix(float(0.82), float(0.88), isOuter);
    const density = mix(float(0.94), float(0.44), aShell).add(crownBoost.mul(0.12));

    const alpha = clamp(
      smoothstep(threshLo, threshHi, froth.add(float(0.26).mul(float(1.0).sub(aShell))))
        .mul(edgeSoft)
        .mul(baseFade)
        .mul(topFade)
        .mul(density),
      0.0,
      0.96
    );

    // Thick snowy-white aerated foam at the rounded crown; crystal white-aqua along the shaft!
    const dayCol = mix(
      mix(vec3(0.78, 0.93, 0.98), vec3(1.0, 1.0, 1.0), smoothstep(0.26, 0.80, froth)),
      vec3(1.0, 1.0, 1.0),
      crownBoost.mul(0.65)
    );
    const nightUplight = mix(vec3(1.00, 0.84, 0.50), vec3(0.64, 0.94, 1.00), smoothstep(0.08, 0.58, u.y));
    const nightCrown = mix(nightUplight, vec3(0.88, 0.97, 1.00), crownBoost.mul(0.48));
    const nightCol = nightCrown.mul(mix(float(1.00), float(0.76), u.y));
    const col = mix(dayCol, nightCol, uNight);

    return vec4(col, alpha);
  })();

  mat.colorNode = plumeShade.rgb;
  mat.opacityNode = plumeShade.a;
  return mat;
}

/**
 * 3. 100% GPU Soft-Circular Camera-Facing Water Pearls & Feathery Mist Curtain (`InstancedMesh`, 0ms CPU!).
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

  const aOrigin = attribute('aOrigin', 'vec4');
  const aVelPhase = attribute('aVelPhase', 'vec4');
  const GRAVITY = float(9.4);

  mat.positionNode = Fn(() => {
    const vy = aVelPhase.y;
    const flightT = max(float(0.32), vy.mul(2.0).div(GRAVITY));
    const life = fract(uTime.div(flightT).add(aVelPhase.w));
    const t = life.mul(flightT);

    const cx = aOrigin.x.add(aVelPhase.x.mul(t));
    const cy = max(float(0.02), aOrigin.y.add(vy.mul(t)).sub(GRAVITY.mul(0.5).mul(t).mul(t)));
    const cz = aOrigin.z.add(aVelPhase.z.mul(t));
    const center = vec3(cx, cy, cz);

    const isMist = step(aOrigin.w, float(0.0));
    const baseR = abs(aOrigin.w);
    const dropEnv = smoothstep(0.0, 0.08, life).mul(float(1.0).sub(smoothstep(0.82, 1.0, life)));
    const mistEnv = float(0.55).add(life.mul(0.95));
    const rad = baseR.mul(mix(float(0.65).add(dropEnv.mul(0.50)), mistEnv, isMist));
    const stretchY = mix(float(1.0).add(abs(vy.sub(GRAVITY.mul(t))).mul(0.09)), float(1.0), isMist);

    const camLocal = modelWorldMatrixInverse.mul(vec4(cameraPosition, 1.0)).xyz;
    const toCam = normalize(camLocal.sub(center));
    const refUp = select(abs(toCam.y).greaterThan(0.96), vec3(0.0, 0.0, 1.0), vec3(0.0, 1.0, 0.0));
    const bbRight = normalize(cross(refUp, toCam));
    const bbUp = normalize(cross(toCam, bbRight));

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

    const dist = length(uv().sub(vec2(0.5, 0.5))).mul(2.0);
    const dropCircle = smoothstep(1.0, 0.18, dist);
    const mistCircle = pow(clamp(float(1.0).sub(dist), 0.0, 1.0), 2.3);
    const shapeAlpha = mix(dropCircle.mul(dropCircle), mistCircle, isMist);

    const lifeFade = smoothstep(0.0, 0.10, life).mul(float(1.0).sub(smoothstep(0.68, 1.0, life)));
    const peakOpacity = mix(float(0.74), float(0.24), isMist);
    const alpha = shapeAlpha.mul(lifeFade).mul(peakOpacity);

    const dayCol = mix(vec3(0.84, 0.95, 0.99), vec3(1.0, 1.0, 1.0), smoothstep(0.65, 0.0, dist));
    const nightCol = mix(vec3(1.0, 0.86, 0.58), vec3(0.66, 0.94, 1.0), smoothstep(0.12, 0.58, life));
    const col = mix(dayCol, nightCol, uNight);
    return vec4(col, alpha);
  })();

  mat.colorNode = sprayCol.rgb;
  mat.opacityNode = sprayCol.a;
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
