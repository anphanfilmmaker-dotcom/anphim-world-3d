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
  pass, mrt, output, normalView, velocity, screenUV, getViewPosition,
  cos, sin, sqrt, pow, exp, dot, abs, min, max, clamp, mix, smoothstep,
  select, convertToTexture, renderOutput
} from 'three/tsl';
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

  // Height Fog / Aerial Perspective uniforms (0 extra passes, worldPos reconstructed directly from depth!)
  const uProjInv = uniform(new T.Matrix4());
  const uCamWorld = uniform(new T.Matrix4());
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
    const needTilt = masterEnabled && tiltShiftEnabled;
    return `${gtaoEnabled ? 1 : 0}|${aaMode}|${distanceBlurEnabled ? 1 : 0}|${needBloom ? 1 : 0}|${needTilt ? 1 : 0}`;
  }

  function syncUniformFlags() {
    uDofEnabled.value = distanceBlurEnabled ? 1.0 : 0.0;
    uBlurStrength.value = distanceBlurStrength;
    uGtaoStrength.value = gtaoEnabled ? 0.80 : 0.0;
    uBloomMix.value = (masterEnabled && bloomEnabled) ? 1.0 : 0.0;
    uTiltMix.value = (masterEnabled && tiltShiftEnabled) ? 1.0 : 0.0;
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
    const needTilt = masterEnabled && tiltShiftEnabled;

    pipeline = new T.RenderPipeline(renderer);

    // 1. Zero-Waste MRT: only allocate `normal` if GTAO is enabled and `velocity` if TRAA is selected!
    // CRITICAL WebGPU rule: WGSL `textureGather` in GTAO requires single-sampled `texture_depth_2d` (samples: 0).
    // Hardware MSAA 4x is only safe when neither GTAO nor depth-sampled DoF reads the pass depth buffer!
    const useHardwareMSAA = (aaMode === 'msaa') && !needGtao && !needDof;
    scenePass = pass(scene, camera, { samples: useHardwareMSAA ? 4 : 0 });
    if (needGtao || needVelocity) {
      const mrtMap = { output };
      if (needGtao) mrtMap.normal = normalView;
      if (needVelocity) mrtMap.velocity = velocity;
      scenePass.setMRT(mrt(mrtMap));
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

    // 6. Final Composite: subtle zero-cost clarity boost + optional Bloom/Tilt/Grading/Vignette + Anno-1800 Hover Outline!
    const finalComposite = Fn(() => {
      const baseRgb = stageNode.rgb;
      const col = (needBloom ? baseRgb.add(bloomNode.rgb.mul(uBloomMix)) : baseRgb).toVar();

      // Subtle zero-cost architectural clarity & vibrance on 3D geometry ONLY (skip sky dome pixels where depth >= 0.999
      // and NEVER subtract linear light below 0, so dark night skies & Milky Way render 100% true to their texture!)
      const rawDepthSky = scenePassDepth.sample(screenUV).r;
      const isSkyPixel = smoothstep(0.9985, 0.9996, rawDepthSky);
      const cLum = dot(col, vec3(0.2126, 0.7152, 0.0722));
      const satCol = max(mix(vec3(cLum), col, float(1.07)), vec3(0.0));
      // Smooth non-subtractive contrast lift (preserves deep shadows without clipping RGB channels to 0!)
      const contrastGain = float(0.96).add(smoothstep(0.03, 0.55, cLum).mul(0.11));
      const gradedGeo = satCol.mul(contrastGain);
      col.assign(mix(gradedGeo, col, isSkyPixel));

      // Height Fog / Aerial Perspective (separates foreground Campus, midground islands & distant mountain peaks;
      // strictly skips sky dome pixels so Moon, 2,400 stars, Milky Way & Ghibli clouds remain 100% crisp!)
      If(uHeightFogStrength.greaterThan(0.002).and(isSkyPixel.lessThan(0.995)), () => {
        const viewPos = getViewPosition(screenUV, rawDepthSky, uProjInv);
        const worldPos = uCamWorld.mul(vec4(viewPos, 1.0)).xyz;
        const camDist = sqrt(max(dot(viewPos, viewPos), 1e-4));
        const distFade = smoothstep(uHeightFogStart, uHeightFogEnd, camDist);
        const hAbove = max(worldPos.y.sub(uHeightFogBaseY), 0.0);
        const valleyWeight = exp(hAbove.mul(uHeightFogFalloff).negate());
        const fogAmt = clamp(
          distFade.mul(float(0.20).add(valleyWeight.mul(0.80))).mul(uHeightFogStrength),
          0.0,
          0.56
        ).mul(float(1.0).sub(isSkyPixel));
        col.assign(mix(col, uHeightFogColor, fogAmt));
      });

      // Optional diorama miniature Tilt-Shift blur band (top/bottom edges)
      if (needTilt && aaTexNode) {
        const band = smoothstep(0.14, 0.48, abs(screenUV.y.sub(0.50)));
        const dy = float(2.2).div(max(uResolution.y, 1.0)).mul(band);
        const s1 = aaTexNode.sample(clamp(screenUV.add(vec2(0.0, dy)), vec2(0.001), vec2(0.999))).rgb;
        const s2 = aaTexNode.sample(clamp(screenUV.sub(vec2(0.0, dy)), vec2(0.001), vec2(0.999))).rgb;
        const s3 = aaTexNode.sample(clamp(screenUV.add(vec2(dy, 0.0)), vec2(0.001), vec2(0.999))).rgb;
        const s4 = aaTexNode.sample(clamp(screenUV.sub(vec2(dy, 0.0)), vec2(0.001), vec2(0.999))).rgb;
        col.assign(mix(col, col.mul(0.28).add(s1.add(s2).add(s3).add(s4).mul(0.18)), band.mul(0.75)));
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
      uProjInv.value.copy(camera.projectionMatrixInverse);
      uCamWorld.value.copy(camera.matrixWorld);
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
    syncUniformFlags();
    if (masterEnabled) rebuildPipeline();
    else window.requestRender?.();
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
    dock.style.cssText = `
      position: fixed;
      top: 68px;
      left: 50%;
      transform: translateX(-50%);
      z-index: 40;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: center;
      gap: 9px;
      width: max-content;
      max-width: calc(100% - 28px);
      white-space: nowrap;
      background: rgba(15, 23, 42, 0.92);
      backdrop-filter: blur(14px);
      -webkit-backdrop-filter: blur(14px);
      border: 1px solid rgba(56, 189, 248, 0.35);
      border-radius: 30px;
      padding: 6px 15px;
      box-shadow: 0 8px 24px rgba(0,0,0,0.4);
      color: #f1f5f9;
      font-size: 11px;
      user-select: none;
    `;

    dock.innerHTML = `
      <div style="display:flex;align-items:center;gap:6px;font-weight:700;color:#38bdf8;padding-right:6px;border-right:1px solid rgba(255,255,255,0.15);">
        <span>⚡</span> <span>TSL v3 · ${backendTag}</span>
      </div>
      <label style="display:flex;align-items:center;gap:4px;cursor:pointer;font-weight:600;color:#fde047;" title="Bật/tắt đổ bóng CSM 3 tầng">
        <input type="checkbox" id="chk-shader-shadows" ${shadowsEnabled ? 'checked' : ''} style="accent-color:#f59e0b;cursor:pointer;">
        ☀️ CSM
      </label>
      <label style="display:flex;align-items:center;gap:4px;cursor:pointer;font-weight:600;color:#a7f3d0;" title="Ground-Truth Ambient Occlusion (bóng tiếp xúc chân tường & nội thất)">
        <input type="checkbox" id="chk-shader-gtao" ${gtaoEnabled ? 'checked' : ''} style="accent-color:#10b981;cursor:pointer;">
        🧱 GTAO
      </label>
      <select id="sel-shader-aa" style="background:#1e293b;color:#e2e8f0;border:1px solid rgba(56,189,248,0.35);border-radius:8px;padding:1px 5px;font-size:10px;cursor:pointer;" title="Chế độ khử răng cưa (FXAA mượt nhất 60fps; SMAA/TRAA lọc nâng cao)">
        <option value="fxaa" ${aaMode === 'fxaa' ? 'selected' : ''}>AA: FXAA</option>
        <option value="smaa" ${aaMode === 'smaa' ? 'selected' : ''}>AA: SMAA</option>
        <option value="traa" ${aaMode === 'traa' ? 'selected' : ''}>AA: TRAA</option>
        <option value="msaa" ${aaMode === 'msaa' ? 'selected' : ''}>AA: MSAA</option>
        <option value="off" ${aaMode === 'off' ? 'selected' : ''}>AA: Off</option>
      </select>
      <select id="sel-night-quality" style="background:#1e293b;color:#fde68a;border:1px solid rgba(250,204,21,0.35);border-radius:8px;padding:1px 5px;font-size:10px;cursor:pointer;" title="Chất lượng đèn đêm (High: Clustered PointLights thật trên WebGPU; Medium: nhẹ máy)">
        <option value="high" ${nightQuality === 'high' ? 'selected' : ''}>🌙 Đêm: High</option>
        <option value="medium" ${nightQuality === 'medium' ? 'selected' : ''}>🌙 Đêm: Med</option>
      </select>
      <label style="display:flex;align-items:center;gap:4px;cursor:pointer;font-weight:600;color:#7dd3fc;" title="Tự động xóa phông mượt các vùng cảnh ở xa camera">
        <input type="checkbox" id="chk-shader-dof" ${distanceBlurEnabled ? 'checked' : ''} style="accent-color:#38bdf8;cursor:pointer;">
        📷 Blur xa
      </label>
      <select id="sel-shader-dof" style="background:#1e293b;color:#e2e8f0;border:1px solid rgba(56,189,248,0.35);border-radius:8px;padding:1px 5px;font-size:10px;cursor:pointer;">
        <option value="0.65">Nhẹ</option>
        <option value="1.05" selected>Vừa</option>
        <option value="1.55">Mạnh</option>
      </select>
      <span style="width:1px;height:14px;background:rgba(255,255,255,0.15);"></span>
      <label style="display:flex;align-items:center;gap:4px;cursor:pointer;font-weight:600;color:#facc15;">
        <input type="checkbox" id="chk-shader-master" style="accent-color:#eab308;cursor:pointer;">
        Master FX
      </label>
      <label style="display:flex;align-items:center;gap:4px;cursor:pointer;color:#e2e8f0;">
        <input type="checkbox" id="chk-shader-bloom" style="accent-color:#38bdf8;cursor:pointer;">
        Bloom
      </label>
      <label style="display:flex;align-items:center;gap:4px;cursor:pointer;color:#e2e8f0;">
        <input type="checkbox" id="chk-shader-tilt" style="accent-color:#38bdf8;cursor:pointer;">
        Tilt-Shift
      </label>
      <label style="display:flex;align-items:center;gap:4px;cursor:pointer;color:#e2e8f0;">
        <input type="checkbox" id="chk-shader-grade" style="accent-color:#38bdf8;cursor:pointer;">
        Color+Vig
      </label>
      <div id="live-coord-badge" style="display:flex;align-items:center;gap:8px;padding:3px 8px;border:1px solid rgba(56,189,248,0.4);border-radius:10px;font-family:monospace;cursor:pointer;" title="Click để copy tọa độ này vào clipboard">
        <span style="color:#38bdf8;">📍 Tọa độ:</span>
        <b id="live-coord-text" style="color:#34d399;">X: 0.00 | Z: 0.00</b>
        <span id="live-coord-tip" style="font-size:9px;color:#94a3b8;background:#1e293b;padding:2px 5px;border-radius:4px;">Click để Copy</span>
      </div>
    `;

    document.body.appendChild(dock);

    const chkShadows = dock.querySelector('#chk-shader-shadows');
    const chkGtao = dock.querySelector('#chk-shader-gtao');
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
    get aaMode() { return aaMode; },
    get nightQuality() { return nightQuality; },
    get distanceBlurEnabled() { return distanceBlurEnabled; },
    resize,
    render,
    setCamera,
    setHeightFog,
    setFocusDistance,
    setHoverOutlineOpacity,
    setHoverOutlineBounds,
    notifyMotion,
    needsSettle,
    setEnabled,
    setGTAO,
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
      scenePass = aoPass = aoDenoisePass = traaPass = smaaPass = bloomNode = null;
    }
  };
}
