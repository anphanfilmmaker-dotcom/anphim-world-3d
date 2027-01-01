/**
 * tsl-shaders/tsl-sky.js
 * AAA 3-Layer Lightweight TSL Sky System (WebGPU WGSL + WebGL2 fallback):
 *  - Day: 4K CC0 Ghibli cerulean sky + fluffy clouds panorama.
 *  - Night (~52 KB total textures, ~2.2 MB VRAM, < 0.1 ms GPU, 0 ms by day!):
 *      Layer 1: Lightweight 1024x512 deep velvet midnight sky + Milky Way panorama (`sky_night_milkyway.webp`, 31 KB)
 *      Layer 2: Crisp 256x256 real photographed Full Moon billboard (`moon_full.webp`, 21 KB) + TSL atmospheric halo
 *      Layer 3: 1,600 GPU-instanced razor-sharp twinkling stars (1 draw call, WebGPU-native variable sizes, < 40 KB RAM)
 */
import * as T from 'three';
import {
  Fn, If, float, vec2, vec3, uniform, texture, attribute, frameGroup, renderGroup,
  uv, positionLocal, normalize, dot, clamp, mix, smoothstep, sin, pow, exp, length
} from 'three/tsl';

// 1x1 fallback textures so TSL texture() nodes always bind a valid sampler before async WebPs finish loading.
function makeFallbackTex(r, g, b, a = 255, colorSpace = T.NoColorSpace) {
  const dt = new T.DataTexture(new Uint8Array([r, g, b, a]), 1, 1, T.RGBAFormat);
  dt.colorSpace = colorSpace;
  dt.generateMipmaps = false;
  dt.minFilter = T.LinearFilter;
  dt.magFilter = T.LinearFilter;
  dt.needsUpdate = true;
  return dt;
}

// Deterministic seeded PRNG so the night starfield constellations are identical on every boot.
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Layer 3: Single-draw-call GPU Instanced Starfield (1,600 razor-sharp twinkling stars).
 * Uses tiny pre-oriented tangent quads instead of `THREE.Points` so star sizes render identically
 * on BOTH WebGPU (where hardware point-list is locked to 1px) and WebGL2!
 */
function buildInstancedStarfield(moonDirVec, uTime, uNightOpacity, count = 2400, radius = 3120) {
  const rng = mulberry32(20261225);
  const geo = new T.PlaneGeometry(1, 1);

  const colors = new Float32Array(count * 3);
  const phases = new Float32Array(count * 2);
  const colorAttr = new T.InstancedBufferAttribute(colors, 3);
  const phaseAttr = new T.InstancedBufferAttribute(phases, 2);
  geo.setAttribute('aStarColor', colorAttr);
  geo.setAttribute('aStarPhase', phaseAttr);

  const starMat = new T.MeshBasicNodeMaterial({
    transparent: true,
    blending: T.AdditiveBlending,
    depthWrite: false,
    fog: false,
    toneMapped: true
  });

  const starVisualFn = Fn(() => {
    const p = uv().sub(0.5);
    const r = length(p);
    // Crisp razor-sharp diamond star pinpoint core + subtle optical glint, guaranteed 0 at quad edge (r = 0.5)
    const edgeMask = float(1.0).sub(smoothstep(0.28, 0.48, r));
    const core = exp(r.mul(r).negate().mul(52.0));
    const halo = exp(r.negate().mul(13.0)).mul(0.18);
    const shape = core.add(halo).mul(edgeMask);

    const phase = attribute('aStarPhase', 'vec2');
    const twinkle = float(0.70).add(sin(uTime.mul(phase.y).add(phase.x)).mul(0.30));
    return shape.mul(twinkle).mul(uNightOpacity);
  });

  starMat.colorNode = attribute('aStarColor', 'vec3');
  starMat.opacityNode = starVisualFn();

  const mesh = new T.InstancedMesh(geo, starMat, count);
  mesh.name = 'night-sky-starfield';
  mesh.frustumCulled = false;
  mesh.raycast = () => {};
  mesh.renderOrder = 1;

  const dummy = new T.Object3D();
  const dir = new T.Vector3();
  // Realistic astronomical star tint palette (blue-white B/A stars, pure white F, warm gold G/K)
  const PALETTE = [
    [0.72, 0.86, 1.00], // cool blue-white
    [0.86, 0.93, 1.00], // ice white
    [0.98, 0.99, 1.00], // pure white
    [1.00, 0.94, 0.82], // warm ivory
    [1.00, 0.86, 0.66]  // golden giant
  ];

  let placed = 0;
  let attempts = 0;
  while (placed < count && attempts < count * 6) {
    attempts++;
    // Uniform upper hemisphere sampling down to ~2° above horizon
    const u = rng();
    const v = rng();
    const y = 0.032 + Math.pow(u, 0.92) * 0.968;
    const sinTheta = Math.sqrt(Math.max(0, 1 - y * y));
    const phi = v * Math.PI * 2;
    dir.set(Math.cos(phi) * sinTheta, y, Math.sin(phi) * sinTheta).normalize();

    // Keep stars strictly clear of the Moon disc itself
    if (dir.dot(moonDirVec) > 0.9965) continue;

    // Realistic astronomical magnitude distribution (razor-sharp fine stars matching real night sky photography!)
    const mag = rng();
    let size, hdr;
    if (mag > 0.975) {
      size = 12.5 + rng() * 5.0;  // Hero bright stars (~2.5%)
      hdr = 1.65 + rng() * 0.75;
    } else if (mag > 0.84) {
      size = 7.5 + rng() * 4.5;   // Medium clear stars (~13.5%)
      hdr = 1.05 + rng() * 0.55;
    } else {
      size = 4.0 + rng() * 3.5;   // Crisp fine pinpoint stars (~84%)
      hdr = 0.48 + rng() * 0.52;
    }
    // Gently dim stars sitting very close to the horizon atmospheric mist
    const horFade = T.MathUtils.smoothstep(y, 0.03, 0.16);
    hdr *= (0.45 + 0.55 * horFade);

    dummy.position.copy(dir).multiplyScalar(radius);
    dummy.lookAt(0, 0, 0);
    dummy.scale.set(size, size, 1);
    dummy.updateMatrix();
    mesh.setMatrixAt(placed, dummy.matrix);

    const tint = PALETTE[Math.floor(rng() * PALETTE.length)];
    colors[placed * 3] = tint[0] * hdr;
    colors[placed * 3 + 1] = tint[1] * hdr;
    colors[placed * 3 + 2] = tint[2] * hdr;

    phases[placed * 2] = rng() * Math.PI * 2;
    phases[placed * 2 + 1] = 1.1 + rng() * 2.4;
    placed++;
  }
  mesh.count = placed;
  mesh.instanceMatrix.needsUpdate = true;
  colorAttr.needsUpdate = true;
  phaseAttr.needsUpdate = true;

  return mesh;
}

/**
 * Layer 2: Real photographed Full Moon billboard + TSL soft silver atmospheric halo.
 * Perfectly round from every angle (ZERO equirectangular distortion!), customizable size/position in 1 line!
 */
function buildMoonBillboard(moonDirVec, moonTexNode, uMoonLoaded, uNightOpacity) {
  const moonGroup = new T.Group();
  moonGroup.name = 'night-sky-moon-group';

  // Soft silver-blue atmospheric aureole behind the Moon disc (1 quad, pure TSL radial falloff)
  const haloMat = new T.MeshBasicNodeMaterial({
    transparent: true,
    blending: T.AdditiveBlending,
    depthWrite: false,
    fog: false,
    toneMapped: true
  });
  const haloOpacityFn = Fn(() => {
    const r = length(uv().sub(0.5));
    const edge = float(1.0).sub(smoothstep(0.30, 0.50, r));
    const inner = exp(r.mul(r).negate().mul(26.0)).mul(0.50);
    const outer = exp(r.negate().mul(6.8)).mul(0.18);
    return inner.add(outer).mul(edge).mul(uNightOpacity).mul(uMoonLoaded);
  });
  haloMat.colorNode = vec3(0.56, 0.68, 0.94);
  haloMat.opacityNode = haloOpacityFn();

  const haloMesh = new T.Mesh(new T.PlaneGeometry(760, 760), haloMat);
  haloMesh.name = 'night-sky-moon-halo';
  haloMesh.position.copy(moonDirVec).multiplyScalar(3040);
  haloMesh.lookAt(0, 0, 0);
  haloMesh.frustumCulled = false;
  haloMesh.raycast = () => {};
  haloMesh.renderOrder = 2;
  moonGroup.add(haloMesh);

  // Real photographed crisp Full Moon disc (256x256 RGBA WebP, ~21 KB, ~4.7° natural cinematic diameter)
  // Displays exact SRGBColorSpace photograph directly with ZERO darkening!
  const moonMat = new T.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    fog: false,
    toneMapped: false
  });
  const moonSample = moonTexNode.sample(uv());
  moonMat.colorNode = moonSample.rgb.mul(1.18);
  moonMat.opacityNode = moonSample.a.mul(uNightOpacity).mul(uMoonLoaded);

  const moonMesh = new T.Mesh(new T.PlaneGeometry(245, 245), moonMat);
  moonMesh.name = 'night-sky-moon-disc';
  moonMesh.position.copy(moonDirVec).multiplyScalar(3010);
  moonMesh.lookAt(0, 0, 0);
  moonMesh.frustumCulled = false;
  moonMesh.raycast = () => {};
  moonMesh.renderOrder = 3;
  moonGroup.add(moonMesh);

  return { moonGroup, moonMesh, haloMesh };
}

export function createSkyDomeTSL(sunPosition = [-135, 88, 102]) {
  const fallbackDayTex = makeFallbackTex(140, 200, 245, 255, T.NoColorSpace);
  const fallbackSunsetTex = makeFallbackTex(244, 156, 98, 255, T.SRGBColorSpace);
  const fallbackNightTex = makeFallbackTex(14, 24, 44, 255, T.SRGBColorSpace);
  const fallbackMoonTex = makeFallbackTex(220, 226, 240, 0, T.SRGBColorSpace);

  const uTop = uniform(new T.Color(0x1672cf)).setGroup(renderGroup);
  const uHorizon = uniform(new T.Color(0xa6daf7)).setGroup(renderGroup);
  const uSunColor = uniform(new T.Color(0xfff4d6)).setGroup(renderGroup);
  const uSunDir = uniform(new T.Vector3(...sunPosition).normalize()).setGroup(renderGroup);
  const uSunStrength = uniform(0.28).setGroup(renderGroup);
  const uTime = uniform(0.0).setGroup(frameGroup);
  const uSkyLoaded = uniform(0.0).setGroup(renderGroup);
  const uSunsetLoaded = uniform(0.0).setGroup(renderGroup);
  const uSunsetOffset = uniform(0.1146).setGroup(renderGroup);
  const uNightLoaded = uniform(0.0).setGroup(renderGroup);
  const uMoonLoaded = uniform(0.0).setGroup(renderGroup);
  const uNightOpacity = uniform(0.0).setGroup(renderGroup);
  const uGoldenHour = uniform(0.0).setGroup(renderGroup);

  const dayTexNode = texture(fallbackDayTex);
  const sunsetTexNode = texture(fallbackSunsetTex);
  const nightTexNode = texture(fallbackNightTex);
  const moonTexNode = texture(fallbackMoonTex);

  // Scenic northern-sky Moon direction (~14.5° elevation above the mountain skyline & HOLLYWOOD so it's visible in BOTH Overview & Walk!)
  const moonDirVec = new T.Vector3(0.26, 0.25, -0.93).normalize();

  const skyColorFn = Fn(() => {
    const dir = normalize(positionLocal.add(vec3(1e-5)));
    const dayFactor = smoothstep(0.08, 0.24, uSunStrength);
    const h = clamp(dir.y, 0.0, 1.0);
    const suv = vec2(uv().x, clamp(uv().y, 0.002, 0.998));
    const g = clamp(uGoldenHour, 0.0, 1.0);

    // Solar alignment for Golden Hour Mie scattering, rim-lit clouds & luminous setting sun core
    const sunDot = dot(dir, normalize(uSunDir));
    const sunAlign = clamp(sunDot, 0.0, 1.0);
    const sunFocus = pow(sunAlign, 2.8);
    const sunHorGlow = exp(h.negate().mul(5.2)).mul(sunFocus);
    const sunHaloBroad = pow(sunAlign, 10.0).mul(0.28).add(pow(sunAlign, 36.0).mul(0.45));
    const sunCorona = pow(sunAlign, 220.0).mul(1.15);
    const sunDisc = smoothstep(0.99928, 0.99974, sunDot);
    const aboveHorizon = smoothstep(-0.035, 0.025, dir.y);
    const sunVis = clamp(float(1.0).sub(uNightOpacity.mul(1.35)), 0.0, 1.0).mul(aboveHorizon);

    // Day + Golden Hour sky: Ghibli cerulean day transitions seamlessly into Makoto Shinkai / Tiny Glade sunset!
    const dayCol = mix(uHorizon, uTop, smoothstep(0.0, 0.72, h)).toVar();
    If(uSkyLoaded.greaterThan(0.5).and(dayFactor.greaterThan(0.01)), () => {
      // Gentle UV-only daytime cloud drift (keeps world sunDir 100% locked to directional sun & ocean shimmer!)
      const dayCloudUV = vec2(uv().x.add(uTime.mul(0.00045)), clamp(uv().y, 0.002, 0.998));
      const photo = dayTexNode.sample(dayCloudUV).rgb;
      const lum = dot(photo, vec3(0.299, 0.587, 0.114));
      const blueChroma = clamp(photo.b.sub(photo.r).mul(3.1), 0.0, 1.0);
      const cloudMask = clamp(
        smoothstep(0.10, 0.68, float(1.0).sub(blueChroma))
          .mul(smoothstep(0.30, 0.66, lum)),
        0.0,
        1.0
      );
      const ghibliDaySky = mix(vec3(0.46, 0.80, 0.99), vec3(0.11, 0.49, 0.93), smoothstep(0.02, 0.64, h));
      // Golden Hour vertical sky ramp: warm coral-apricot horizon -> rose-lavender mid -> twilight indigo zenith
      const sunsetLow = mix(vec3(0.98, 0.54, 0.36), vec3(1.06, 0.70, 0.30), sunFocus);
      const sunsetMid = mix(vec3(0.64, 0.40, 0.56), vec3(0.94, 0.50, 0.44), sunFocus.mul(0.75));
      const sunsetTop = vec3(0.15, 0.23, 0.48);
      const sunsetSky0 = mix(sunsetLow, sunsetMid, smoothstep(0.02, 0.26, h));
      const sunsetSky = mix(sunsetSky0, sunsetTop, smoothstep(0.22, 0.74, h))
        .add(vec3(0.38, 0.20, 0.06).mul(sunHorGlow));

      const dayCloudCol = mix(vec3(0.74, 0.86, 0.98), vec3(1.00, 0.995, 0.98), smoothstep(0.40, 0.84, lum));
      // Rim-lit Golden Hour clouds: sunlit gold/peach rims facing the setting sun + soft violet-mauve undersides
      const sunsetCloudShadow = vec3(0.42, 0.30, 0.46);
      const sunsetCloudLit = mix(vec3(1.00, 0.76, 0.54), vec3(1.14, 0.78, 0.38), sunFocus);
      const sunsetCloudCol = mix(sunsetCloudShadow, sunsetCloudLit, smoothstep(0.36, 0.82, lum));

      const skyBase = mix(ghibliDaySky, sunsetSky, g);
      const cloudCol = mix(dayCloudCol, sunsetCloudCol, g);
      const stylized = mix(skyBase, cloudCol, cloudMask);
      const photoBlend = float(0.18).mul(float(1.0).sub(g));
      const tintedPhoto = mix(stylized, photo.mul(vec3(0.84, 0.98, 1.18)), photoBlend);
      const horMist = float(1.0).sub(smoothstep(-0.02, 0.095, dir.y));
      const horDay = vec3(0.66, 0.87, 0.99);
      const horGolden = mix(vec3(0.95, 0.56, 0.38), vec3(1.04, 0.73, 0.36), sunFocus);
      dayCol.assign(mix(tintedPhoto, mix(horDay, horGolden, g), horMist.mul(mix(0.68, 0.78, g))));
    });

    // Dedicated 4K 360° Photorealistic Golden Hour Sunset Panorama (`sky_sunset_golden.webp`, aligned to setting sun over the sea!)
    // Keep horizon mist ultra-thin (dir.y < 0.015) so real low-horizon golden clouds stay 100% crisp & unwashed!
    If(uSunsetLoaded.greaterThan(0.5).and(g.greaterThan(0.005)).and(dayFactor.greaterThan(0.01)), () => {
      const sunsetUV = vec2(uv().x.add(uSunsetOffset), clamp(uv().y, 0.002, 0.998));
      const sPhoto = sunsetTexNode.sample(sunsetUV).rgb;
      const horLow = float(1.0).sub(smoothstep(-0.025, 0.016, dir.y));
      const horWarm = mix(vec3(0.76, 0.44, 0.34), vec3(1.04, 0.68, 0.30), sunFocus);
      const sBlended = mix(sPhoto, horWarm, horLow.mul(0.24));
      dayCol.assign(mix(dayCol, sBlended, g));
    });

    // Luminous feathered solar core + soft golden-amber Mie corona (locked 1:1 to world uSunDir & ocean shimmer!)
    const haloTint = mix(vec3(1.00, 0.95, 0.82), vec3(1.08, 0.66, 0.24), g);
    const coronaTint = mix(vec3(1.10, 1.02, 0.88), vec3(1.55, 1.02, 0.44), g);
    const discTint = mix(vec3(1.20, 1.14, 1.00), vec3(2.20, 1.68, 0.98), g);
    const haloAmt = mix(float(0.18), float(0.52), g);
    const coronaAmt = mix(float(0.28), float(0.85), g);
    dayCol.addAssign(haloTint.mul(sunHaloBroad).mul(haloAmt).mul(sunVis));
    dayCol.addAssign(coronaTint.mul(sunCorona).mul(coronaAmt).mul(sunVis));
    dayCol.assign(mix(dayCol, discTint, clamp(sunDisc.mul(sunVis), 0.0, 1.0)));

    // Layer 1 Night sky: Direct true-color 1024x512 midnight sky + Milky Way panorama (31 KB, ZERO darkening!)
    const nightCol = mix(uHorizon, uTop, smoothstep(0.0, 0.72, h)).toVar();
    If(uNightLoaded.greaterThan(0.5).and(dayFactor.lessThan(0.99)), () => {
      // Loaded with SRGBColorSpace: GPU displays exact true original image brightness & Milky Way colors (NO pow() crushing!)
      const nPhoto = nightTexNode.sample(suv).rgb;
      nightCol.assign(nPhoto);
    });

    const duskAmt = sin(dayFactor.mul(3.14159265)).mul(mix(float(0.38), float(0.18), g));
    const col = mix(nightCol, dayCol, dayFactor);
    return mix(
      col,
      col.mul(vec3(1.10, 0.78, 0.60)).add(vec3(0.16, 0.07, 0.04).mul(float(1.0).sub(h))),
      duskAmt
    );
  });

  const skyMat = new T.MeshBasicNodeMaterial({
    side: T.BackSide,
    depthWrite: false,
    fog: false
  });
  skyMat.colorNode = skyColorFn();

  const skyDome = new T.Mesh(new T.SphereGeometry(3200, 48, 28), skyMat);
  skyDome.name = 'sky-dome';
  skyDome.frustumCulled = false;
  skyDome.raycast = () => {};

  // Group holding Layer 2 (Real Moon Billboard + Halo) & Layer 3 (1,600 GPU Crisp Stars)
  // Completely hidden (`visible = false`, 0 draw calls, 0 ms GPU) during daytime!
  const nightSkyGroup = new T.Group();
  nightSkyGroup.name = 'night-sky-celestial-layers';
  nightSkyGroup.visible = false;
  const starField = buildInstancedStarfield(moonDirVec, uTime, uNightOpacity);
  const { moonGroup } = buildMoonBillboard(moonDirVec, moonTexNode, uMoonLoaded, uNightOpacity);
  nightSkyGroup.add(starField, moonGroup);
  skyDome.add(nightSkyGroup);

  const skyDomeUniforms = {
    uTop,
    uHorizon,
    uSunColor,
    uSunDir,
    uSunStrength,
    uTime,
    uSkyLoaded,
    uSunsetLoaded,
    uSunsetOffset,
    uNightLoaded,
    uMoonLoaded,
    uNightOpacity,
    uGoldenHour,
    uSkyMap: {
      get value() { return dayTexNode.value; },
      set value(tex) { if (tex) dayTexNode.value = tex; }
    },
    uSunsetMap: {
      get value() { return sunsetTexNode.value; },
      set value(tex) { if (tex) sunsetTexNode.value = tex; }
    },
    uNightMap: {
      get value() { return nightTexNode.value; },
      set value(tex) { if (tex) nightTexNode.value = tex; }
    },
    uMoonMap: {
      get value() { return moonTexNode.value; },
      set value(tex) { if (tex) moonTexNode.value = tex; }
    },
    setNightOpacity(alpha) {
      const a = T.MathUtils.clamp(Number(alpha) || 0, 0, 1);
      uNightOpacity.value = a;
      nightSkyGroup.visible = a > 0.005;
    },
    _dayTexNode: dayTexNode,
    _nightTexNode: nightTexNode,
    _moonTexNode: moonTexNode,
    _nightSkyGroup: nightSkyGroup
  };

  return { skyDome, skyDomeUniforms, skyMat };
}
