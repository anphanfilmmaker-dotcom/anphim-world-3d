/**
 * tsl-shaders/tsl-sky.js
 * TSL Sky Dome (4K CC0 Day/Night Poly Haven Panoramas + Stylized Ghibli Blue Sky,
 * Fluffy Clouds, Deep Midnight Starry Sky, Procedural Moon Disc/Halo, Star Twinkle & Sunset Dusk).
 * Replaces legacy ShaderMaterial in main.js while keeping 100% uniform compatibility with day-night.js.
 */
import * as T from 'three';
import {
  Fn, If, float, vec2, vec3, uniform, texture, frameGroup, renderGroup,
  uv, positionLocal, normalize, dot, clamp, mix, smoothstep, sin, pow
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

    // Night sky: Direct high-res 360° rendered starry night panorama (deep midnight sky, Milky Way & detailed Full Moon)
    const nightCol = mix(uHorizon, uTop, smoothstep(0.0, 0.72, h)).toVar();
    If(uNightLoaded.greaterThan(0.5).and(dayFactor.lessThan(0.99)), () => {
      // Texture is loaded with NoColorSpace (raw sRGB): decode sRGB -> linear with slightly deeper midnight contrast (2.35)
      const nPhoto = clamp(nightTexNode.sample(suv).rgb, 0.0, 1.0);
      const nLin = pow(nPhoto, vec3(2.35));
      const nLum = dot(nLin, vec3(0.299, 0.587, 0.114));
      // Keep dark sky deep velvet midnight while giving bright stars & Full Moon clean HDR crispness
      const highlightBoost = float(1.0).add(smoothstep(0.18, 0.80, nLum).mul(0.85));
      const nLit = nLin.mul(highlightBoost);
      // Very subtle mist strictly right along the horizon so mountains/sea blend cleanly without washing out stars
      const nHorMist = float(1.0).sub(smoothstep(-0.02, 0.065, dir.y));
      nightCol.assign(mix(nLit, uHorizon, nHorMist.mul(0.45)));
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

  const skyDome = new T.Mesh(new T.SphereGeometry(3200, 48, 28), skyMat);
  skyDome.name = 'sky-dome';
  skyDome.frustumCulled = false;
  skyDome.raycast = () => {};

  return { skyDome, skyDomeUniforms, skyMat };
}
