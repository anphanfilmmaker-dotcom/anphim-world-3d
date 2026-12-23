/**
 * tsl-shaders/tsl-sky.js
 * TSL Sky Dome (4K CC0 Day/Night Poly Haven Panoramas + Stylized Ghibli Blue Sky,
 * Fluffy Clouds, Deep Midnight Starry Sky, Procedural Moon Disc/Halo, Star Twinkle & Sunset Dusk).
 * Replaces legacy ShaderMaterial in main.js while keeping 100% uniform compatibility with day-night.js.
 */
import * as T from 'three';
import {
  Fn, If, float, vec2, vec3, vec4, uniform, texture, frameGroup, renderGroup,
  uv, positionLocal, normalize, dot, clamp, mix, smoothstep,
  sin, acos, exp, floor, fract
} from 'three/tsl';

// 1x1 fallback white DataTexture so TSL texture() nodes always bind a valid sampler before async JPGs finish loading.
function makeFallbackSkyTex() {
  const dt = new T.DataTexture(new Uint8Array([140, 200, 245, 255]), 1, 1, T.RGBAFormat);
  dt.colorSpace = T.NoColorSpace;
  dt.generateMipmaps = false;
  dt.minFilter = T.LinearFilter;
  dt.magFilter = T.LinearFilter;
  dt.needsUpdate = true;
  return dt;
}

export function createSkyDomeTSL(sunPosition = [-135, 88, 102]) {
  const fallbackDayTex = makeFallbackSkyTex();
  const fallbackNightTex = makeFallbackSkyTex();

  const uTop = uniform(new T.Color(0x1672cf)).setGroup(renderGroup);
  const uHorizon = uniform(new T.Color(0xa6daf7)).setGroup(renderGroup);
  const uSunColor = uniform(new T.Color(0xfff4d6)).setGroup(renderGroup);
  const uSunDir = uniform(new T.Vector3(...sunPosition).normalize()).setGroup(renderGroup);
  const uSunStrength = uniform(0.28).setGroup(renderGroup);
  const uTime = uniform(0.0).setGroup(frameGroup);
  const uSkyLoaded = uniform(0.0).setGroup(renderGroup);
  const uNightLoaded = uniform(0.0).setGroup(renderGroup);

  const dayTexNode = texture(fallbackDayTex);
  const nightTexNode = texture(fallbackNightTex);

  // Proxy object matching legacy skyDomeUniforms.{uSkyMap, uNightMap, ...}.value contract!
  const skyDomeUniforms = {
    uTop,
    uHorizon,
    uSunColor,
    uSunDir,
    uSunStrength,
    uTime,
    uSkyLoaded,
    uNightLoaded,
    uSkyMap: {
      get value() { return dayTexNode.value; },
      set value(tex) { if (tex) dayTexNode.value = tex; }
    },
    uNightMap: {
      get value() { return nightTexNode.value; },
      set value(tex) { if (tex) nightTexNode.value = tex; }
    },
    _dayTexNode: dayTexNode,
    _nightTexNode: nightTexNode
  };

  const skyColorFn = Fn(() => {
    const dir = normalize(positionLocal.add(vec3(1e-5)));
    const dayFactor = smoothstep(0.08, 0.24, uSunStrength);
    const h = clamp(dir.y, 0.0, 1.0);
    const suv = vec2(uv().x, clamp(uv().y, 0.002, 0.998));

    // Day sky: Ghibli cerulean + fluffy clouds from 4K panorama
    const dayCol = mix(uHorizon, uTop, smoothstep(0.0, 0.72, h)).toVar();
    If(uSkyLoaded.greaterThan(0.5).and(dayFactor.greaterThan(0.01)), () => {
      const photo = dayTexNode.sample(suv).rgb;
      const lum = dot(photo, vec3(0.299, 0.587, 0.114));
      const blueChroma = clamp(photo.b.sub(photo.r).mul(3.1), 0.0, 1.0);
      const cloudMask = clamp(
        smoothstep(0.10, 0.68, float(1.0).sub(blueChroma))
          .mul(smoothstep(0.30, 0.66, lum)),
        0.0,
        1.0
      );
      const ghibliSky = mix(vec3(0.46, 0.80, 0.99), vec3(0.11, 0.49, 0.93), smoothstep(0.02, 0.64, h));
      const cloudCol = mix(vec3(0.74, 0.86, 0.98), vec3(1.00, 0.995, 0.98), smoothstep(0.40, 0.84, lum));
      const stylized = mix(ghibliSky, cloudCol, cloudMask);
      const tintedPhoto = mix(stylized, photo.mul(vec3(0.84, 0.98, 1.18)), 0.18);
      const horMist = float(1.0).sub(smoothstep(-0.02, 0.085, dir.y));
      dayCol.assign(mix(tintedPhoto, vec3(0.66, 0.87, 0.99), horMist.mul(0.68)));
    });

    // Night sky: Deep midnight + extracted stars + procedural Gaussian moon + twinkle
    const nightCol = mix(uHorizon, uTop, smoothstep(0.0, 0.72, h)).toVar();
    If(uNightLoaded.greaterThan(0.5).and(dayFactor.lessThan(0.99)), () => {
      const nPhoto = nightTexNode.sample(suv).rgb;
      const nl = dot(nPhoto, vec3(0.299, 0.587, 0.114));
      const expected = mix(0.60, 0.30, smoothstep(0.0, 0.55, h));
      const moonDir = normalize(vec3(0.3944, 0.8735, -0.2857));
      const md = acos(clamp(dot(dir, moonDir), -1.0, 1.0));
      const moonDisc = float(1.0).sub(smoothstep(0.024, 0.030, md));
      const moonHalo = exp(md.mul(md).negate().div(2.0 * 0.055 * 0.055)).mul(0.42)
        .add(exp(md.negate().div(0.22)).mul(0.10));
      const stars = smoothstep(0.10, 0.30, nl.sub(expected))
        .mul(smoothstep(0.04, 0.30, h))
        .mul(smoothstep(0.30, 0.55, md));
      const starCell = floor(suv.mul(vec2(2048.0, 1024.0)));
      const starRnd = fract(sin(dot(starCell, vec2(12.9898, 78.233))).mul(43758.5453));
      const twinkle = float(0.72).add(sin(uTime.mul(2.3).add(starRnd.mul(6.2831853))).mul(0.28));

      const deep = mix(vec3(0.022, 0.036, 0.080), vec3(0.004, 0.008, 0.024), smoothstep(0.0, 0.70, h));
      const nBase = deep.add(mix(
        vec3(0.008, 0.014, 0.028),
        nPhoto.mul(vec3(0.018, 0.026, 0.048)),
        smoothstep(0.30, 0.55, md)
      ));
      const nLit = nBase
        .add(vec3(0.86, 0.90, 1.00).mul(stars).mul(twinkle).mul(1.05))
        .add(vec3(0.42, 0.52, 0.74).mul(moonHalo))
        .add(vec3(0.96, 0.97, 1.0).mul(moonDisc));
      const nHorMist = float(1.0).sub(smoothstep(-0.02, 0.12, dir.y));
      nightCol.assign(mix(nLit, vec3(0.024, 0.040, 0.088), nHorMist.mul(0.82)));
    });

    const duskAmt = sin(dayFactor.mul(3.14159265)).mul(0.45);
    const col = mix(nightCol, dayCol, dayFactor);
    return mix(
      col,
      col.mul(vec3(1.12, 0.78, 0.58)).add(vec3(0.18, 0.08, 0.03).mul(float(1.0).sub(h))),
      duskAmt
    );
  });

  const skyMat = new T.MeshBasicNodeMaterial({
    side: T.BackSide,
    depthWrite: false,
    fog: false
  });
  skyMat.colorNode = skyColorFn();

  const skyDome = new T.Mesh(new T.SphereGeometry(1800, 48, 28), skyMat);
  skyDome.name = 'sky-dome';
  skyDome.frustumCulled = false;
  skyDome.raycast = () => {};

  return { skyDome, skyDomeUniforms, skyMat };
}
