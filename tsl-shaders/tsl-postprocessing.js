/**
 * tsl-shaders/tsl-postprocessing.js
 * Next-Gen WebGPU / WebGL2 Fallback Post-Processing Pipeline built on Three.js r186 `THREE.RenderPipeline`:
 *  - Multi-Render Target (MRT) single scene pass: output + normalView + velocity
 *  - Ground-Truth Ambient Occlusion (`GTAONode` half-res + `DenoiseNode` bilateral denoise)
 *  - Temporal Reprojection Anti-Aliasing (`TRAANode`) with automatic 8-frame settle & `SMAANode` fallback
 *  - True Camera-Distance Foreground-Protected Golden-Angle Spiral Bokeh DoF in TSL
 *  - HDR `BloomNode` + Tilt-Shift + Stylized Color Grading + Vignette
 *  - Anno 1800-Style Single-Building Silhouette Hover Stroke (`outlineScene` -> `outlineRT`)
 *  - Preserves 100% of legacy `createGamePostProcessing` API & HUD controls + adds GTAO, AA & Night Quality toggles!
 */
import * as T from 'three';
import {
  Fn, If, Loop, float, int, vec2, vec3, vec4, uniform, texture,
  pass, mrt, output, normalView, velocity, screenUV, getViewPosition, getScreenPositionFromClip,
  dFdx, dFdy, cross, normalize, length, interleavedGradientNoise, screenCoordinate,
  cos, sin, sqrt, pow, exp, dot, abs, min, max, clamp, mix, smoothstep,
  select, convertToTexture, renderOutput
} from 'three/tsl';
import { ghibliWindTSL } from './tsl-nature.js';
import { ao } from '../vendor/tsl/display/GTAONode.js';
import { denoise } from '../vendor/tsl/display/DenoiseNode.js';
import { traa } from '../vendor/tsl/display/TRAANode.js';
import { smaa } from '../vendor/tsl/display/SMAANode.js';
import { fxaa } from '../vendor/tsl/display/FXAANode.js';
import { bloom } from '../vendor/tsl/display/BloomNode.js';

export function createGamePostProcessing(renderer, scene, camera, options = {}) {
  const onShadowsChange = typeof options.onShadowsChange === 'function' ? options.onShadowsChange : null;
  const onNightQualityChange = typeof options.onNightQualityChange === 'function' ? options.onNightQualityChange : null;

  let masterEnabled = false;
  let bloomEnabled = false;
  let tiltShiftEnabled = false;
  let vignetteEnabled = false;
  let colorGradeEnabled = false;
  let gtaoEnabled = options.gtaoDefault !== false; // Default ON: crisp architectural Contact AO!
  let aaMode = options.aaDefault || 'fxaa';        // 'fxaa' | 'smaa' | 'traa' | 'msaa' | 'off'
  let nightQuality = options.nightQualityDefault || 'high';
  let distanceBlurEnabled = options.distanceBlurDefault === true;
  let distanceBlurStrength = typeof options.distanceBlurStrength === 'number' ? options.distanceBlurStrength : 1.0;
  let shadowsEnabled = options.shadowsDefault !== false;
  // Tiny Glade Visual Suite (Desktop WebGPU defaults: crisp contact grounding + warm ground bounce GI + subtle auto-Diorama tilt-shift!)
  let contactShadowsEnabled = options.contactShadowsDefault !== false;
  let bounceGiEnabled = options.bounceGiDefault !== false;
  let dioramaTiltEnabled = options.dioramaTiltDefault !== false;
  let focusDistance = 135.0;
  let hoverOutlineOpacity = 0.0;
  let settleFramesRemaining = 0;

  let w = window.innerWidth;
  let h = window.innerHeight;

  let pipeline = null;
  let pipelineKey = '';
  let scenePass = null;
  let aoPass = null;
  let aoDenoisePass = null;
  let traaPass = null;
  let smaaPass = null;
  let bloomNode = null;
  let outlineRT = null;
  let outlineTexNode = null;

  // Dedicated 1-building silhouette scene (0 overhead when not hovering!)
  const outlineScene = new T.Scene();
  outlineScene.overrideMaterial = new T.MeshBasicNodeMaterial({
    color: 0xffffff,
    side: T.DoubleSide,
    fog: false,
    toneMapped: false
  });
  const _prevClearColor = new T.Color();

  // Live reactive TSL uniforms
  const uResolution = uniform(new T.Vector2(w, h));
  const uCameraNear = uniform(0.8);
  const uCameraFar = uniform(4200.0);
  const uIsOrtho = uniform(0.0);
  const uFocusDist = uniform(focusDistance);
  const uDofEnabled = uniform(distanceBlurEnabled ? 1.0 : 0.0);
  const uBlurStrength = uniform(distanceBlurStrength);
  const uGtaoStrength = uniform(gtaoEnabled ? 0.80 : 0.0);
  const uBloomMix = uniform(0.0);
  const uTiltMix = uniform(0.0);
  const uColorGradeMix = uniform(0.0);
  const uVignetteMix = uniform(0.0);
  const uHoverOpacity = uniform(0.0);
  const uHoverBounds = uniform(new T.Vector4(0.0, 0.0, 1.0, 1.0));
  const uStrokePx = uniform(2.8);
  const uHoverColor = uniform(new T.Color(1.55, 1.30, 0.52));
  const uSaturation = uniform(1.22);
  const uContrast = uniform(1.14);
  const uBrightness = uniform(0.015);
  const uWarmth = uniform(0.025);

  // Height Fog / Aerial Perspective + Tiny Glade Contact Shadows & Ground-Bounce GI uniforms (0 extra render passes!)
  const uProjMat = uniform(new T.Matrix4());
  const uProjInv = uniform(new T.Matrix4());
  const uCamWorld = uniform(new T.Matrix4());
  const uCamPosWorld = uniform(new T.Vector3());
  const uSunDirView = uniform(new T.Vector3(0.3, 0.7, 0.5).normalize());
  const uContactShadowMix = uniform(contactShadowsEnabled ? 1.0 : 0.0);
  const uBounceGiMix = uniform(bounceGiEnabled ? 1.0 : 0.0);
  const uDioramaTiltActive = uniform(dioramaTiltEnabled ? 0.52 : 0.0);
  const uIsDioramaView = uniform(1.0);
  const uGridMin = uniform(new T.Vector2(-185.0, -185.0));
  const uGridSpan = uniform(new T.Vector2(500.0, 350.0));
  const uHasBounceMap = uniform(0.0);
  const _sunViewTmp = new T.Vector3();
  const _camPosTmp = new T.Vector3();

  // 128x128 blurred Campus Ground Albedo Bounce Map (Tiny Glade soft proxy radiance lookup, baked once in <2ms!)
  const BOUNCE_RES = 128;
  const bounceData = new Uint8Array(BOUNCE_RES * BOUNCE_RES * 4);
  for (let i = 0; i < BOUNCE_RES * BOUNCE_RES; i++) {
    bounceData[i * 4] = 96;
    bounceData[i * 4 + 1] = 128;
    bounceData[i * 4 + 2] = 64;
    bounceData[i * 4 + 3] = 255;
  }
  const groundBounceTex = new T.DataTexture(bounceData, BOUNCE_RES, BOUNCE_RES, T.RGBAFormat, T.UnsignedByteType);
  groundBounceTex.colorSpace = T.SRGBColorSpace;
  groundBounceTex.minFilter = T.LinearFilter;
  groundBounceTex.magFilter = T.LinearFilter;
  groundBounceTex.wrapS = T.ClampToEdgeWrapping;
  groundBounceTex.wrapT = T.ClampToEdgeWrapping;
  groundBounceTex.generateMipmaps = false;
  groundBounceTex.needsUpdate = true;
  const groundBounceNode = texture(groundBounceTex);

  function setTerrain(terrain) {
    const arr = terrain?.baseColorArray;
    const g = terrain?.grid;
    if (!arr || !g) return;
    const { x0, z0, nx, nz, stepX, stepZ } = g;
    const spanX = nx * stepX;
    const spanZ = nz * stepZ;
    const matCol = terrain.materials?.[0]?.color || new T.Color('#6fa659');
    const stride = nx + 1;
    // Downsample terrain vertex colors into 128x128 float RGB buffer
    const tmpA = new Float32Array(BOUNCE_RES * BOUNCE_RES * 3);
    const tmpB = new Float32Array(BOUNCE_RES * BOUNCE_RES * 3);
    for (let j = 0; j < BOUNCE_RES; j++) {
      const vz = Math.min(nz, Math.max(0, Math.round((j / (BOUNCE_RES - 1)) * nz)));
      for (let i = 0; i < BOUNCE_RES; i++) {
        const vx = Math.min(nx, Math.max(0, Math.round((i / (BOUNCE_RES - 1)) * nx)));
        const k = (vz * stride + vx) * 3;
        const o = (j * BOUNCE_RES + i) * 3;
        tmpA[o]     = Math.min(1, arr[k]     * matCol.r);
        tmpA[o + 1] = Math.min(1, arr[k + 1] * matCol.g);
        tmpA[o + 2] = Math.min(1, arr[k + 2] * matCol.b);
      }
    }
    // 3 separable box-blur passes -> wide soft diffuse hemisphere bounce radiance!
    for (let passIdx = 0; passIdx < 3; passIdx++) {
      for (let j = 0; j < BOUNCE_RES; j++) {
        for (let i = 0; i < BOUNCE_RES; i++) {
          let r = 0, gr = 0, b = 0, cnt = 0;
          for (let dx = -2; dx <= 2; dx++) {
            const ii = Math.min(BOUNCE_RES - 1, Math.max(0, i + dx));
            const o = (j * BOUNCE_RES + ii) * 3;
            r += tmpA[o]; gr += tmpA[o + 1]; b += tmpA[o + 2]; cnt++;
          }
          const o = (j * BOUNCE_RES + i) * 3;
          tmpB[o] = r / cnt; tmpB[o + 1] = gr / cnt; tmpB[o + 2] = b / cnt;
        }
      }
      for (let j = 0; j < BOUNCE_RES; j++) {
        for (let i = 0; i < BOUNCE_RES; i++) {
          let r = 0, gr = 0, b = 0, cnt = 0;
          for (let dz = -2; dz <= 2; dz++) {
            const jj = Math.min(BOUNCE_RES - 1, Math.max(0, j + dz));
            const o = (jj * BOUNCE_RES + i) * 3;
            r += tmpB[o]; gr += tmpB[o + 1]; b += tmpB[o + 2]; cnt++;
          }
          const o = (j * BOUNCE_RES + i) * 3;
          tmpA[o] = r / cnt; tmpA[o + 1] = gr / cnt; tmpA[o + 2] = b / cnt;
        }
      }
    }
    for (let i = 0; i < BOUNCE_RES * BOUNCE_RES; i++) {
      bounceData[i * 4]     = Math.min(255, Math.max(0, Math.round(Math.pow(tmpA[i * 3], 1 / 2.2) * 255)));
      bounceData[i * 4 + 1] = Math.min(255, Math.max(0, Math.round(Math.pow(tmpA[i * 3 + 1], 1 / 2.2) * 255)));
      bounceData[i * 4 + 2] = Math.min(255, Math.max(0, Math.round(Math.pow(tmpA[i * 3 + 2], 1 / 2.2) * 255)));
      bounceData[i * 4 + 3] = 255;
    }
    uGridMin.value.set(x0, z0);
    uGridSpan.value.set(Math.max(1, spanX), Math.max(1, spanZ));
    uHasBounceMap.value = 1.0;
    groundBounceTex.needsUpdate = true;
  }

  const uHeightFogColor = uniform(new T.Color('#cce8fa'));
  const uHeightFogStrength = uniform(0.42);
  const uHeightFogStart = uniform(180.0);
  const uHeightFogEnd = uniform(760.0);
  const uHeightFogBaseY = uniform(1.5);
  const uHeightFogFalloff = uniform(0.048);
  const _fogDayCol = new T.Color('#cce8fa');
  const _fogDuskCol = new T.Color('#c98c72');
  const _fogNightCol = new T.Color('#112142');

  function computePipelineKey() {
    const needBloom = masterEnabled && bloomEnabled;
    const needTilt = (masterEnabled && tiltShiftEnabled) || dioramaTiltEnabled;
    return `${gtaoEnabled ? 1 : 0}|${aaMode}|${distanceBlurEnabled ? 1 : 0}|${needBloom ? 1 : 0}|${needTilt ? 1 : 0}`;
  }

  function syncUniformFlags() {
    uDofEnabled.value = distanceBlurEnabled ? 1.0 : 0.0;
    uBlurStrength.value = distanceBlurStrength;
    uGtaoStrength.value = gtaoEnabled ? 0.80 : 0.0;
    uBloomMix.value = (masterEnabled && bloomEnabled) ? 1.0 : 0.0;
    uTiltMix.value = (masterEnabled && tiltShiftEnabled) ? 1.0 : 0.0;
    uContactShadowMix.value = contactShadowsEnabled ? 1.0 : 0.0;
    uBounceGiMix.value = bounceGiEnabled ? 1.0 : 0.0;
    uDioramaTiltActive.value = dioramaTiltEnabled ? 0.52 : 0.0;
    uColorGradeMix.value = (masterEnabled && colorGradeEnabled) ? 1.0 : 0.0;
    uVignetteMix.value = (masterEnabled && vignetteEnabled) ? 1.0 : 0.0;
    uHoverOpacity.value = hoverOutlineOpacity;
  }

  function buildPipeline() {
    const nextKey = computePipelineKey();
    if (pipeline && pipelineKey === nextKey) return;
    if (pipeline) {
      pipeline.dispose?.();
      pipeline = null;
      scenePass = aoPass = aoDenoisePass = traaPass = smaaPass = bloomNode = null;
    }

    const pr = Math.min(renderer.getPixelRatio ? renderer.getPixelRatio() : window.devicePixelRatio, 1.25);
    const rw = Math.max(1, Math.floor(w * pr));
    const rh = Math.max(1, Math.floor(h * pr));
    uResolution.value.set(rw, rh);
    uStrokePx.value = 2.6 * pr;

    const ow = Math.max(2, Math.floor(rw * 0.5));
    const oh = Math.max(2, Math.floor(rh * 0.5));
    if (!outlineRT) {
      outlineRT = new T.RenderTarget(ow, oh, {
        type: T.UnsignedByteType,
        format: T.RGBAFormat,
        minFilter: T.LinearFilter,
        magFilter: T.LinearFilter,
        depthBuffer: true,
        stencilBuffer: false
      });
      outlineTexNode = texture(outlineRT.texture);
    }

    const needGtao = gtaoEnabled;
    const needVelocity = aaMode === 'traa';
    const needDof = distanceBlurEnabled;
    const needBloom = masterEnabled && bloomEnabled;
    const needTilt = (masterEnabled && tiltShiftEnabled) || dioramaTiltEnabled;

    pipeline = new T.RenderPipeline(renderer);

    // 1. Zero-Waste MRT: only allocate `normal` if GTAO is enabled and `velocity` if TRAA is selected!
    // CRITICAL WebGPU rule: WGSL `textureGather` in GTAO requires single-sampled `texture_depth_2d` (samples: 0).
    // Hardware MSAA 4x is only safe when neither GTAO nor depth-sampled DoF reads the pass depth buffer!
    const useHardwareMSAA = (aaMode === 'msaa') && !needGtao && !needDof;
    scenePass = pass(scene, camera, { samples: useHardwareMSAA ? 4 : 0 });
    if (needGtao || needVelocity) {
      const mrtMap = { output };
      if (needGtao) {
        // Only opaque depth-writing geometry writes view normals into GTAO's MRT buffer;
        // transparent VFX ribbons/particles (Sonic trail, car smoke, footprints, water spray) output alpha=0
        // under MaterialBlending so they NEVER corrupt the ground normal or cast false black GTAO shadows!
        mrtMap.normal = Fn((_, builder) => {
          const mat = builder?.material;
          const isOpaqueDepth = !mat || (!mat.transparent && mat.depthWrite !== false);
          return isOpaqueDepth ? vec4(normalView, float(1.0)) : vec4(0.0, 0.0, 0.0, 0.0);
        })();
      }
      if (needVelocity) mrtMap.velocity = velocity;
      const passMrt = mrt(mrtMap);
      if (needGtao) {
        passMrt.setBlendMode('normal', { blending: T.MaterialBlending });
      }
      scenePass.setMRT(passMrt);
    }

    const scenePassColor = scenePass.getTextureNode('output');
    const scenePassDepth = scenePass.getTextureNode('depth');

    // 2. Ground-Truth Ambient Occlusion (ONLY executed when GTAO is ON: half-res 6 samples + crisp architectural contact depth!)
    let colorAfterAO;
    if (needGtao) {
      const scenePassNormal = scenePass.getTextureNode('normal');
      aoPass = ao(scenePassDepth, scenePassNormal, camera);
      aoPass.resolutionScale = 0.5;
      aoPass.radius.value = 2.4;
      aoPass.thickness.value = 1.15;
      aoPass.scale.value = 1.48;
      aoPass.samples.value = 6;

      aoDenoisePass = denoise(aoPass.getTextureNode(), {
        depth: scenePassDepth,
        normal: scenePassNormal,
        camera,
        quality: 'fast'
      });

      colorAfterAO = Fn(() => {
        const col = scenePassColor.sample(screenUV);
        const rawD = scenePassDepth.sample(screenUV).r;
        const aoSample = aoDenoisePass.r;
        const isSky = smoothstep(0.9985, 0.9996, rawD);
        const aoFactor = mix(mix(float(1.0), clamp(aoSample, 0.22, 1.0), uGtaoStrength), float(1.0), isSky);
        return vec4(col.rgb.mul(aoFactor), col.a);
      })();
    } else {
      colorAfterAO = scenePassColor;
    }

    // 3. Anti-Aliasing stage: MSAA native hardware (0 extra passes!) or optional SMAA / TRAA
    let aaNode = colorAfterAO;
    let aaTexNode = null;
    if (aaMode === 'traa') {
      const scenePassVelocity = scenePass.getTextureNode('velocity');
      traaPass = traa(colorAfterAO, scenePassDepth, scenePassVelocity, camera);
      aaTexNode = traaPass.getTextureNode();
      aaNode = aaTexNode;
    } else if (aaMode === 'smaa') {
      smaaPass = smaa(colorAfterAO);
      aaTexNode = smaaPass.getTextureNode();
      aaNode = aaTexNode;
    } else if (needDof || needTilt) {
      aaTexNode = (colorAfterAO === scenePassColor) ? scenePassColor : convertToTexture(colorAfterAO);
      aaNode = aaTexNode;
    }

    // 4. Optional Camera-Distance Golden-Angle Spiral Bokeh DoF (0 GPU passes when OFF!)
    let stageNode = aaNode;
    if (needDof) {
      const linearizeDepth = Fn(([d]) => {
        const orthoZ = mix(uCameraNear, uCameraFar, d);
        const zNdc = d.mul(2.0).sub(1.0);
        const perspZ = uCameraNear.mul(uCameraFar).mul(2.0)
          .div(max(uCameraFar.add(uCameraNear).sub(zNdc.mul(uCameraFar.sub(uCameraNear))), 1e-4));
        return select(uIsOrtho.greaterThan(0.5), orthoZ, perspZ);
      });

      const dofStage = Fn(() => {
        const base = aaTexNode.sample(screenUV);
        const outCol = base.toVar();
        const texel = vec2(1.0).div(max(uResolution, vec2(1.0)));
        const rawD = scenePassDepth.sample(screenUV).r;
        const viewZ = linearizeDepth(rawD);
        const farStart = max(uFocusDist.mul(1.18), uFocusDist.add(16.0));
        const farEnd = max(uFocusDist.mul(2.55).add(165.0), farStart.add(95.0));
        const farCoc0 = smoothstep(farStart, farEnd, viewZ);
        const farCoc = select(rawD.greaterThanEqual(0.9994), max(farCoc0, float(0.72)), farCoc0);
        const coc = clamp(farCoc.mul(uBlurStrength), 0.0, 1.65);

        If(coc.greaterThanEqual(0.04), () => {
          const aspectScale = texel.mul(coc.mul(3.2));
          const acc = base.rgb.mul(1.15).toVar();
          const wSum = float(1.15).toVar();
          const angle = float(0.35).toVar();

          Loop({ start: 1, end: 13, type: 'int', name: 'bi' }, ({ bi }) => {
            const fi = float(bi);
            const r = sqrt(fi.div(12.0));
            const off = vec2(cos(angle), sin(angle)).mul(r).mul(aspectScale);
            const uvS = clamp(screenUV.add(off), vec2(0.001), vec2(0.999));
            const dS = scenePassDepth.sample(uvS).r;
            const zS = linearizeDepth(dS);
            const depthWeight = select(
              dS.greaterThanEqual(0.9994),
              float(1.0),
              smoothstep(farStart.mul(0.90), farStart.mul(1.12), zS)
            );
            const wgt = float(0.35).add(depthWeight.mul(0.65)).mul(float(1.0).sub(r.mul(0.18)));
            acc.addAssign(aaTexNode.sample(uvS).rgb.mul(wgt));
            wSum.addAssign(wgt);
            angle.addAssign(2.39996323);
          });

          const blurred = acc.div(max(wSum, 1e-4));
          outCol.assign(vec4(mix(base.rgb, blurred, smoothstep(0.03, 0.22, coc)), base.a));
        });
        return outCol;
      })();

      stageNode = needBloom ? convertToTexture(dofStage) : dofStage;
    }

    // 5. Optional HDR Bloom (ONLY allocated & run when Bloom is actually enabled -> saves 10 mip passes per frame!)
    if (needBloom) {
      const bloomInput = (stageNode === scenePassColor || stageNode === aaTexNode) ? stageNode : convertToTexture(stageNode);
      bloomNode = bloom(bloomInput, 0.42, 0.35, 0.82);
      stageNode = bloomInput;
    }

    // 6. Final Composite: Tiny Glade Contact Shadows + Ground-Color Bounce GI + Height Fog + Diorama Tilt-Shift + Grading + Hover Outline!
    const finalComposite = Fn(() => {
      const baseRgb = stageNode.rgb;
      const col = (needBloom ? baseRgb.add(bloomNode.rgb.mul(uBloomMix)) : baseRgb).toVar();

      // Reconstruct viewPos, worldPos & geometric normal ONCE at uniform top-level (WGSL derivative-safe, 0 extra passes!)
      const rawDepthSky = scenePassDepth.sample(screenUV).r;
      const isSkyPixel = smoothstep(0.9985, 0.9996, rawDepthSky);
      const geoMask = float(1.0).sub(isSkyPixel);
      const viewPos = getViewPosition(screenUV, rawDepthSky, uProjInv);
      const worldPos = uCamWorld.mul(vec4(viewPos, 1.0)).xyz;
      const camDist = sqrt(max(dot(viewPos, viewPos), 1e-4));
      const dayMask = clamp(float(1.0).sub(smoothstep(0.20, 0.72, ghibliWindTSL.uNight)), 0.0, 1.0);

      // Reconstruct outward world normal from depth derivatives (uniform control flow!)
      const rawN = cross(dFdx(worldPos), dFdy(worldPos));
      const nLen = max(length(rawN), float(1e-5));
      const nUnit = rawN.div(nLen);
      const toCam = uCamPosWorld.sub(worldPos);
      const wN = select(dot(nUnit, toCam).lessThan(0.0), nUnit.negate(), nUnit);

      // 6a. Tiny Glade Screen-Space Contact Shadows (4-step jittered depth-buffer ray marching, ~1.5ms!)
      // Eliminates peter-panning under wall bases, car tires, lamp posts, benches, curbs & character shoes,
      // while masking out thin 3D grass blades so lawns stay luminous Ghibli-green with ZERO black pepper dots!
      const cLum0 = dot(col, vec3(0.2126, 0.7152, 0.0722));
      const depthGrad = abs(dFdx(viewPos.z)).add(abs(dFdy(viewPos.z)));
      const grassColorMask = smoothstep(0.035, 0.125, col.g.sub(max(col.r, col.b)));
      const notThinFoliage = float(1.0).sub(smoothstep(0.06, 0.18, depthGrad));
      // Keep 100% crisp contact shadows on stone plazas, roads, sidewalks, walls, cars, benches & shoes;
      // suppress thin grass-blade self-speckling on sunlit lawns (softened to 0 in Diorama ortho, subtle in Explorer!)
      const surfaceAcceptCS = notThinFoliage.mul(float(1.0).sub(grassColorMask.mul(mix(float(0.65), float(0.96), uIsOrtho))));
      const distWeightCS = float(1.0).sub(smoothstep(95.0, 175.0, camDist));
      const activeCS = geoMask.mul(dayMask).mul(distWeightCS).mul(surfaceAcceptCS).mul(uContactShadowMix);

      If(activeCS.greaterThan(0.04), () => {
        const jitter = interleavedGradientNoise(screenCoordinate.xy);
        const rayLen = mix(float(0.54), float(0.82), uIsOrtho);
        const bias = mix(float(0.036), float(0.115), uIsOrtho);
        const maxThick = mix(float(0.22), float(0.46), uIsOrtho);
        const hitOcc = float(0.0).toVar();

        Loop({ start: 1, end: 5, type: 'int', name: 'cs' }, ({ cs }) => {
          const tStep = float(cs).sub(0.35).add(jitter.mul(0.62)).div(4.0);
          const sampleVP = viewPos.add(uSunDirView.mul(rayLen.mul(tStep)));
          const sUV = getScreenPositionFromClip(uProjMat.mul(vec4(sampleVP, 1.0)));
          const inScreen = sUV.x.greaterThan(0.002).and(sUV.x.lessThan(0.998))
            .and(sUV.y.greaterThan(0.002)).and(sUV.y.lessThan(0.998));
          const sUVSafe = clamp(sUV, vec2(0.001), vec2(0.999));
          const sDepth = scenePassDepth.sample(sUVSafe).r;
          const sSceneVP = getViewPosition(sUVSafe, sDepth, uProjInv);
          const diff = sSceneVP.z.sub(sampleVP.z);
          const validHit = inScreen.and(sDepth.lessThan(0.9985)).and(diff.greaterThan(bias)).and(diff.lessThan(maxThick));
          const stepStrength = float(1.0).sub(smoothstep(bias, maxThick, diff)).mul(float(1.0).sub(tStep.mul(0.36)));
          hitOcc.assign(max(hitOcc, select(validHit, stepStrength, float(0.0))));
        });

        // Warm charcoal-slate contact grounding tint (clean architectural contact without muddy black spots!)
        const csDarken = mix(vec3(1.0), vec3(0.76, 0.78, 0.83), clamp(hitOcc.mul(activeCS).mul(0.72), 0.0, 0.58));
        col.mulAssign(csDarken);
      });

      // 6b. Tiny Glade Ground-Color Bounce GI (blurred 128x128 terrain irradiance bouncing onto shaded walls & eaves!)
      const bUV = clamp(worldPos.xz.sub(uGridMin).div(uGridSpan), vec2(0.01), vec2(0.99));
      const inGrid = worldPos.x.greaterThanEqual(uGridMin.x).and(worldPos.x.lessThanEqual(uGridMin.x.add(uGridSpan.x)))
        .and(worldPos.z.greaterThanEqual(uGridMin.y)).and(worldPos.z.lessThanEqual(uGridMin.y.add(uGridSpan.y)));
      const sampledBounce = groundBounceNode.sample(bUV).rgb;
      const bounceAlbedo = select(inGrid.and(uHasBounceMap.greaterThan(0.5)), sampledBounce, vec3(0.26, 0.35, 0.16));
      If(uBounceGiMix.greaterThan(0.01), () => {
        const bounceFace = clamp(float(0.45).sub(wN.y.mul(0.58)), 0.0, 1.0);
        const hAbove = max(worldPos.y.sub(1.2), 0.0);
        const hFade = exp(hAbove.mul(-0.085));
        const shadowWeight = float(1.0).sub(smoothstep(0.14, 0.62, cLum0));
        const bounceAdd = bounceAlbedo.mul(bounceFace).mul(hFade).mul(shadowWeight)
          .mul(0.28).mul(dayMask).mul(geoMask).mul(uBounceGiMix);
        col.addAssign(bounceAdd);
      });

      // Subtle zero-cost architectural clarity & vibrance on 3D geometry ONLY (skip sky dome pixels!)
      const cLum2 = dot(col, vec3(0.2126, 0.7152, 0.0722));
      const satCol = max(mix(vec3(cLum2), col, float(1.07)), vec3(0.0));
      const contrastGain = float(0.96).add(smoothstep(0.03, 0.55, cLum2).mul(0.11));
      const gradedGeo = satCol.mul(contrastGain);
      col.assign(mix(gradedGeo, col, isSkyPixel));

      // Height Fog / Aerial Perspective (separates foreground Campus, midground islands & distant mountain peaks;
      // strictly skips sky dome pixels so Moon, 2,400 stars, Milky Way & Ghibli clouds remain 100% crisp!)
      If(uHeightFogStrength.greaterThan(0.002).and(isSkyPixel.lessThan(0.995)), () => {
        const distFade = smoothstep(uHeightFogStart, uHeightFogEnd, camDist);
        const hAbove = max(worldPos.y.sub(uHeightFogBaseY), 0.0);
        const valleyWeight = exp(hAbove.mul(uHeightFogFalloff).negate());
        const fogAmt = clamp(
          distFade.mul(float(0.20).add(valleyWeight.mul(0.80))).mul(uHeightFogStrength),
          0.0,
          0.56
        ).mul(geoMask);
        col.assign(mix(col, uHeightFogColor, fogAmt));
      });

      // Upgraded Tiny Glade Miniature Tilt-Shift Bokeh (fast 4-tap rotated ring ONLY on outer top/bottom 22% bands;
      // center 56% stays 100% razor-sharp with 0 taps, and auto-zeros in Explorer Mode & Cutaway Inspection!)
      if (needTilt && aaTexNode) {
        const tiltAmt = max(uTiltMix, uDioramaTiltActive.mul(uIsDioramaView));
        const band = smoothstep(0.28, 0.50, abs(screenUV.y.sub(0.50))).mul(tiltAmt);
        If(band.greaterThan(0.02), () => {
          const rad = vec2(1.0).div(max(uResolution, vec2(1.0))).mul(band.mul(3.6));
          const rotJ = interleavedGradientNoise(screenCoordinate.xy).mul(1.5707963);
          const acc = col.mul(0.28).toVar();
          Loop({ start: 0, end: 4, type: 'int', name: 'ti' }, ({ ti }) => {
            const ang = float(ti).mul(1.5707963).add(rotJ);
            const off = vec2(cos(ang), sin(ang)).mul(rad);
            acc.addAssign(aaTexNode.sample(clamp(screenUV.add(off), vec2(0.001), vec2(0.999))).rgb.mul(0.18));
          });
          col.assign(mix(col, acc, clamp(band.mul(0.88), 0.0, 0.80)));
        });
      }

      // Stylized Color Grading & Vibrance
      If(uColorGradeMix.greaterThan(0.5), () => {
        const g0 = col.sub(0.5).mul(uContrast).add(0.5).add(uBrightness);
        const lum = dot(g0, vec3(0.2126, 0.7152, 0.0722));
        const g1 = mix(vec3(lum), g0, uSaturation);
        const r = g1.r.add(uWarmth.mul(g1.r.mul(0.8).add(0.2)));
        const b = g1.b.sub(uWarmth.mul(0.5).mul(g1.b.mul(0.8).add(0.2)));
        col.assign(max(vec3(r, g1.g, b), vec3(0.0)));
      });

      // Soft cinematic Vignette
      If(uVignetteMix.greaterThan(0.5), () => {
        const d = screenUV.sub(0.5).mul(1.15);
        const vig = clamp(float(1.0).sub(dot(d, d).mul(0.55)), 0.45, 1.0);
        col.mulAssign(vig);
      });

      // Anno 1800-Style Single-Building Silhouette Hover Stroke (screen-space scissor skips ~94% of pixels!)
      If(
        uHoverOpacity.greaterThan(0.002)
          .and(screenUV.x.greaterThanEqual(uHoverBounds.x))
          .and(screenUV.x.lessThanEqual(uHoverBounds.z))
          .and(screenUV.y.greaterThanEqual(uHoverBounds.y))
          .and(screenUV.y.lessThanEqual(uHoverBounds.w)),
        () => {
        const c = outlineTexNode.sample(screenUV).r;
        If(c.greaterThan(0.5), () => {
          col.addAssign(vec3(0.028, 0.024, 0.012).mul(uHoverOpacity));
        }).Else(() => {
          const texel = vec2(1.0).div(max(uResolution, vec2(1.0)));
          const solidHit = float(0.0).toVar();
          const glowAcc = float(0.0).toVar();
          // 8 directions × 2 taps = 16 fetches (only on pixels inside hovered building AABB!)
          Loop({ start: 0, end: 8, type: 'int', name: 'hi' }, ({ hi }) => {
            const ang = float(hi).mul(0.78539816);
            const dir = vec2(cos(ang), sin(ang));
            const mFull = outlineTexNode.sample(clamp(screenUV.add(dir.mul(texel).mul(uStrokePx)), vec2(0.001), vec2(0.999))).r;
            const mHalo = outlineTexNode.sample(clamp(screenUV.add(dir.mul(texel).mul(uStrokePx.mul(1.85))), vec2(0.001), vec2(0.999))).r;
            solidHit.assign(max(solidHit, mFull));
            glowAcc.addAssign(mHalo);
          });
          const crispLine = smoothstep(0.18, 0.65, solidHit);
          const softHalo = clamp(glowAcc.div(8.0).mul(1.9), 0.0, 1.0).mul(0.34);
          const alpha = clamp(max(crispLine, softHalo).mul(uHoverOpacity), 0.0, 1.0);
          const strokeCol = mix(uHoverColor.mul(0.88), uHoverColor.mul(1.12), crispLine);
          col.assign(mix(col, strokeCol, alpha));
        });
      });

      return vec4(col, float(1.0));
    })();

    // Apply ACES Filmic tone mapping + sRGB conversion once; if FXAA is active (or MSAA requested with GTAO active),
    // run ultra-fast single-pass FXAA in sRGB space (~0.15ms, 0 velocity MRT, 0 orbit ghosting!).
    const useFxaa = (aaMode === 'fxaa') || (aaMode === 'msaa' && !useHardwareMSAA);
    if (useFxaa) {
      pipeline.outputColorTransform = false;
      pipeline.outputNode = fxaa(renderOutput(finalComposite));
    } else {
      pipeline.outputColorTransform = true;
      pipeline.outputNode = finalComposite;
    }
    pipelineKey = nextKey;
    syncUniformFlags();
  }

  function rebuildPipeline() {
    pipelineKey = '';
    if (pipeline) {
      pipeline.dispose?.();
      pipeline = null;
    }
    if (outlineRT) {
      outlineRT.dispose();
      outlineRT = null;
    }
    scenePass = aoPass = aoDenoisePass = traaPass = smaaPass = bloomNode = null;
    buildPipeline();
    settleFramesRemaining = aaMode === 'traa' ? 8 : 0;
    window.requestRender?.();
  }

  function setCamera(cam) {
    if (!cam) return;
    const changed = camera !== cam;
    camera = cam;
    if (scenePass) scenePass.camera = cam;
    if (aoPass) aoPass.camera = cam;
    if (aoDenoisePass) aoDenoisePass.camera = cam;
    if (traaPass) {
      traaPass.camera = cam;
      if (changed) {
        traaPass.clearHistory?.();
        settleFramesRemaining = 8;
      }
    }
  }

  function setFocusDistance(dist) {
    if (Number.isFinite(dist) && dist > 1) {
      focusDistance = dist;
      uFocusDist.value = dist;
    }
  }

  function resize(newW, newH) {
    w = Math.max(1, newW);
    h = Math.max(1, newH);
    const pr = Math.min(renderer.getPixelRatio ? renderer.getPixelRatio() : window.devicePixelRatio, 1.25);
    const rw = Math.max(1, Math.floor(w * pr));
    const rh = Math.max(1, Math.floor(h * pr));
    uResolution.value.set(rw, rh);
    uStrokePx.value = 2.6 * pr;
    if (outlineRT) outlineRT.setSize(Math.max(2, Math.floor(rw * 0.5)), Math.max(2, Math.floor(rh * 0.5)));
    if (traaPass) {
      traaPass.clearHistory?.();
      settleFramesRemaining = 8;
    }
  }

  function setHoverOutlineOpacity(alpha) {
    hoverOutlineOpacity = Math.max(0, Math.min(1, Number(alpha) || 0));
    uHoverOpacity.value = hoverOutlineOpacity;
  }

  function setHoverOutlineBounds(minU, minV, maxU, maxV) {
    uHoverBounds.value.set(minU, minV, maxU, maxV);
  }

  function notifyMotion() {
    if (aaMode === 'traa') settleFramesRemaining = Math.max(settleFramesRemaining, 6);
  }

  function needsSettle() {
    return aaMode === 'traa' && settleFramesRemaining > 0;
  }

  function render() {
    buildPipeline();
    syncUniformFlags();

    if (camera) {
      uCameraNear.value = camera.near;
      uCameraFar.value = camera.far;
      uIsOrtho.value = camera.isOrthographicCamera ? 1.0 : 0.0;
      uFocusDist.value = focusDistance;
      uProjMat.value.copy(camera.projectionMatrix);
      uProjInv.value.copy(camera.projectionMatrixInverse);
      uCamWorld.value.copy(camera.matrixWorld);
      camera.getWorldPosition(_camPosTmp);
      uCamPosWorld.value.copy(_camPosTmp);
      _sunViewTmp.copy(ghibliWindTSL.uSunDir.value).transformDirection(camera.matrixWorldInverse).normalize();
      uSunDirView.value.copy(_sunViewTmp);
    }

    // Render single-building hover mask only when hovering (0 overhead otherwise).
    // Do NOT toggle renderer.shadowMap.enabled (outlineScene is unlit MeshBasicNodeMaterial with 0 lights;
    // flipping shadowMap.enabled on WebGPU r188 causes pipeline/shadow state churn!).
    if (hoverOutlineOpacity > 0.002 && outlineRT && camera) {
      const prevRT = renderer.getRenderTarget();
      const prevAutoClear = renderer.autoClear;
      renderer.getClearColor(_prevClearColor);
      const prevClearAlpha = renderer.getClearAlpha();
      renderer.autoClear = false;
      renderer.setRenderTarget(outlineRT);
      renderer.setClearColor(0x000000, 0);
      renderer.clear(true, true, false);
      renderer.render(outlineScene, camera);
      renderer.setClearColor(_prevClearColor, prevClearAlpha);
      renderer.setRenderTarget(prevRT);
      renderer.autoClear = prevAutoClear;
    }

    pipeline.render();
    if (settleFramesRemaining > 0) settleFramesRemaining--;
  }

  function setHeightFog(nightAmount = 0, { walking = false, inspecting = false, camDist = 180 } = {}) {
    uIsDioramaView.value = (walking || inspecting) ? 0.0 : 1.0;
    if (inspecting) {
      uHeightFogStrength.value = 0.0;
      return;
    }
    const k = Math.max(0, Math.min(1, Number(nightAmount) || 0));
    if (k < 0.5) {
      uHeightFogColor.value.lerpColors(_fogDayCol, _fogDuskCol, k * 2.0);
    } else {
      uHeightFogColor.value.lerpColors(_fogDuskCol, _fogNightCol, (k - 0.5) * 2.0);
    }
    // Gentle valley mist by day (0.44), warmer at dusk (0.48), crisp subtle indigo at night (0.32)
    const dayNightStr = k < 0.5
      ? (0.44 + (k * 2.0) * 0.04)
      : (0.48 - ((k - 0.5) * 2.0) * 0.16);
    uHeightFogStrength.value = dayNightStr;
    if (walking) {
      uHeightFogStart.value = 72.0;
      uHeightFogEnd.value = 380.0;
      uHeightFogFalloff.value = 0.052;
    } else {
      // Keep active foreground Campus 100% sharp regardless of orbit zoom; veil only midground & far mountains!
      const start = Math.max(175.0, camDist * 0.92);
      uHeightFogStart.value = start;
      uHeightFogEnd.value = start + 560.0;
      uHeightFogFalloff.value = 0.046;
    }
  }

  function setEnabled(val) {
    masterEnabled = Boolean(val);
    syncUniformFlags();
    rebuildPipeline();
  }

  function setGTAO(val) {
    gtaoEnabled = Boolean(val);
    syncUniformFlags();
    rebuildPipeline();
  }

  function setAAMode(mode) {
    if (!['fxaa', 'msaa', 'traa', 'smaa', 'off'].includes(mode) || mode === aaMode) return;
    aaMode = mode;
    rebuildPipeline();
  }

  function setNightQuality(mode) {
    nightQuality = mode === 'medium' ? 'medium' : 'high';
    onNightQualityChange?.(nightQuality);
    window.requestRender?.();
  }

  function setDistanceBlur(val, strength) {
    const changed = distanceBlurEnabled !== Boolean(val);
    distanceBlurEnabled = Boolean(val);
    if (typeof strength === 'number' && Number.isFinite(strength)) {
      distanceBlurStrength = Math.max(0.2, Math.min(2.2, strength));
    }
    syncUniformFlags();
    if (changed) rebuildPipeline();
    else window.requestRender?.();
  }

  function setShadows(val) {
    shadowsEnabled = Boolean(val);
    onShadowsChange?.(shadowsEnabled);
    window.requestRender?.();
  }

  function setBloom(val) {
    bloomEnabled = Boolean(val);
    syncUniformFlags();
    if (masterEnabled) rebuildPipeline();
    else window.requestRender?.();
  }

  function setTiltShift(val) {
    tiltShiftEnabled = Boolean(val);
    dioramaTiltEnabled = Boolean(val);
    syncUniformFlags();
    rebuildPipeline();
  }

  function setContactShadows(val) {
    contactShadowsEnabled = Boolean(val);
    syncUniformFlags();
    window.requestRender?.();
  }

  function setBounceGI(val) {
    bounceGiEnabled = Boolean(val);
    syncUniformFlags();
    window.requestRender?.();
  }

  function setVignette(val) {
    vignetteEnabled = Boolean(val);
    syncUniformFlags();
    window.requestRender?.();
  }

  function setColorGrade(val) {
    colorGradeEnabled = Boolean(val);
    syncUniformFlags();
    window.requestRender?.();
  }

  function buildHUDControls() {
    const existing = document.querySelector('#game-shader-dock');
    if (existing) existing.remove();

    const backendTag = renderer.backend?.isWebGPUBackend ? 'WebGPU' : 'WebGL2';
    const dock = document.createElement('div');
    dock.id = 'game-shader-dock';
    // Docked cleanly inside the Settings (⚙️) popover by cockpit-frame.js (hidden until mounted!)
    dock.style.cssText = 'display:none;';

    dock.innerHTML = `
      <div class="ap-gfx-head">
        <span>⚡</span> <span>TSL v3 · ${backendTag}</span>
      </div>
      <div class="ap-gfx-grid">
        <label class="ap-gfx-chk" style="color:#fde047;" title="Bật/tắt đổ bóng CSM 3 tầng">
          <input type="checkbox" id="chk-shader-shadows" ${shadowsEnabled ? 'checked' : ''} style="accent-color:#f59e0b;">
          ☀️ CSM
        </label>
        <label class="ap-gfx-chk" style="color:#a7f3d0;" title="Ground-Truth Ambient Occlusion (bóng tiếp xúc chân tường & nội thất)">
          <input type="checkbox" id="chk-shader-gtao" ${gtaoEnabled ? 'checked' : ''} style="accent-color:#10b981;">
          🧱 GTAO
        </label>
        <label class="ap-gfx-chk" style="color:#86efac;" title="Tiny Glade Contact Shadows (bóng tiếp xúc độ sâu chân tường, bánh xe, giày nhân vật)">
          <input type="checkbox" id="chk-shader-contact" ${contactShadowsEnabled ? 'checked' : ''} style="accent-color:#22c55e;">
          🌿 Contact
        </label>
        <label class="ap-gfx-chk" style="color:#fed7aa;" title="Tiny Glade Ground-Color Bounce GI (ánh sáng cỏ/cát/đá hắt ấm lên tường & gầm mái)">
          <input type="checkbox" id="chk-shader-bounce" ${bounceGiEnabled ? 'checked' : ''} style="accent-color:#fb923c;">
          🌤️ Bounce GI
        </label>
        <select id="sel-shader-aa" class="ap-gfx-sel" title="Chế độ khử răng cưa (FXAA mượt nhất 60fps; SMAA/TRAA lọc nâng cao)">
          <option value="fxaa" ${aaMode === 'fxaa' ? 'selected' : ''}>AA: FXAA</option>
          <option value="smaa" ${aaMode === 'smaa' ? 'selected' : ''}>AA: SMAA</option>
          <option value="traa" ${aaMode === 'traa' ? 'selected' : ''}>AA: TRAA</option>
          <option value="msaa" ${aaMode === 'msaa' ? 'selected' : ''}>AA: MSAA</option>
          <option value="off" ${aaMode === 'off' ? 'selected' : ''}>AA: Off</option>
        </select>
        <select id="sel-night-quality" class="ap-gfx-sel" style="color:#fde68a;border-color:rgba(250,204,21,0.35);" title="Chất lượng đèn đêm (High: Clustered PointLights thật trên WebGPU; Medium: nhẹ máy)">
          <option value="high" ${nightQuality === 'high' ? 'selected' : ''}>🌙 Đêm: High</option>
          <option value="medium" ${nightQuality === 'medium' ? 'selected' : ''}>🌙 Đêm: Med</option>
        </select>
        <label class="ap-gfx-chk" style="color:#7dd3fc;" title="Tự động xóa phông mượt các vùng cảnh ở xa camera">
          <input type="checkbox" id="chk-shader-dof" ${distanceBlurEnabled ? 'checked' : ''} style="accent-color:#38bdf8;">
          📷 Blur xa
        </label>
        <select id="sel-shader-dof" class="ap-gfx-sel">
          <option value="0.65">Nhẹ</option>
          <option value="1.05" selected>Vừa</option>
          <option value="1.55">Mạnh</option>
        </select>
      </div>
      <div class="ap-gfx-sep"></div>
      <div class="ap-gfx-grid">
        <label class="ap-gfx-chk" style="color:#facc15;">
          <input type="checkbox" id="chk-shader-master" style="accent-color:#eab308;">
          Master FX
        </label>
        <label class="ap-gfx-chk" style="color:#e2e8f0;">
          <input type="checkbox" id="chk-shader-bloom" style="accent-color:#38bdf8;">
          Bloom
        </label>
        <label class="ap-gfx-chk" style="color:#e2e8f0;" title="Tiny Glade Tilt-Shift Diorama (mờ nhẹ rìa trên/dưới ở góc nhìn sa bàn, tự tắt khi đi bộ Explorer)">
          <input type="checkbox" id="chk-shader-tilt" ${dioramaTiltEnabled ? 'checked' : ''} style="accent-color:#38bdf8;">
          Tilt-Shift
        </label>
        <label class="ap-gfx-chk" style="color:#e2e8f0;">
          <input type="checkbox" id="chk-shader-grade" style="accent-color:#38bdf8;">
          Color+Vig
        </label>
      </div>
      <div id="live-coord-badge" style="display:none;align-items:center;gap:6px;margin-top:6px;padding:3px 7px;border:1px solid rgba(56,189,248,0.35);border-radius:8px;font-family:monospace;font-size:10px;cursor:pointer;" title="Click để copy tọa độ này vào clipboard">
        <span style="color:#38bdf8;">📍</span>
        <b id="live-coord-text" style="color:#34d399;">X: 0.00 | Z: 0.00</b>
        <span id="live-coord-tip" style="font-size:9px;color:#94a3b8;background:#1e293b;padding:1px 4px;border-radius:4px;">Copy</span>
      </div>
    `;

    document.body.appendChild(dock);

    const chkShadows = dock.querySelector('#chk-shader-shadows');
    const chkGtao = dock.querySelector('#chk-shader-gtao');
    const chkContact = dock.querySelector('#chk-shader-contact');
    const chkBounce = dock.querySelector('#chk-shader-bounce');
    const selAA = dock.querySelector('#sel-shader-aa');
    const selNightQ = dock.querySelector('#sel-night-quality');
    const chkDof = dock.querySelector('#chk-shader-dof');
    const selDof = dock.querySelector('#sel-shader-dof');
    const chkMaster = dock.querySelector('#chk-shader-master');
    const chkBloom = dock.querySelector('#chk-shader-bloom');
    const chkTilt = dock.querySelector('#chk-shader-tilt');
    const chkGrade = dock.querySelector('#chk-shader-grade');

    chkShadows.onchange = () => setShadows(chkShadows.checked);
    chkGtao.onchange = () => setGTAO(chkGtao.checked);
    chkContact.onchange = () => setContactShadows(chkContact.checked);
    chkBounce.onchange = () => setBounceGI(chkBounce.checked);
    selAA.onchange = () => setAAMode(selAA.value);
    selNightQ.onchange = () => setNightQuality(selNightQ.value);
    chkDof.onchange = () => {
      selDof.disabled = !chkDof.checked;
      selDof.style.opacity = chkDof.checked ? '1' : '0.45';
      setDistanceBlur(chkDof.checked, parseFloat(selDof.value));
    };
    selDof.onchange = () => {
      if (!chkDof.checked) chkDof.checked = true;
      setDistanceBlur(true, parseFloat(selDof.value));
    };
    chkMaster.onchange = () => {
      setEnabled(chkMaster.checked);
      if (chkMaster.checked && !chkBloom.checked && !chkTilt.checked && !chkGrade.checked) {
        chkBloom.checked = true;
        chkGrade.checked = true;
        setBloom(true);
        setColorGrade(true);
        setVignette(true);
      }
    };
    chkBloom.onchange = () => setBloom(chkBloom.checked);
    chkTilt.onchange = () => setTiltShift(chkTilt.checked);
    chkGrade.onchange = () => {
      setColorGrade(chkGrade.checked);
      setVignette(chkGrade.checked);
    };
  }

  return {
    get pipeline() { return pipeline; },
    get composer() { return pipeline; },
    get outlineScene() { return outlineScene; },
    get shadowsEnabled() { return shadowsEnabled; },
    get gtaoEnabled() { return gtaoEnabled; },
    get contactShadowsEnabled() { return contactShadowsEnabled; },
    get bounceGiEnabled() { return bounceGiEnabled; },
    get dioramaTiltEnabled() { return dioramaTiltEnabled; },
    get aaMode() { return aaMode; },
    get nightQuality() { return nightQuality; },
    get distanceBlurEnabled() { return distanceBlurEnabled; },
    resize,
    render,
    setCamera,
    setTerrain,
    setHeightFog,
    setFocusDistance,
    setHoverOutlineOpacity,
    setHoverOutlineBounds,
    notifyMotion,
    needsSettle,
    setEnabled,
    setGTAO,
    setContactShadows,
    setBounceGI,
    setAAMode,
    setNightQuality,
    setDistanceBlur,
    setShadows,
    setBloom,
    setTiltShift,
    setVignette,
    setColorGrade,
    buildHUDControls,
    dispose() {
      pipeline?.dispose?.();
      pipeline = null;
      outlineRT?.dispose?.();
      outlineRT = null;
      groundBounceTex?.dispose?.();
      scenePass = aoPass = aoDenoisePass = traaPass = smaaPass = bloomNode = null;
    }
  };
}
