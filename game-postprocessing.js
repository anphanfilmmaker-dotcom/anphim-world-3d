import * as T from 'three';
import { EffectComposer } from './vendor/postprocessing/EffectComposer.js';
import { RenderPass } from './vendor/postprocessing/RenderPass.js';
import { ShaderPass } from './vendor/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from './vendor/postprocessing/UnrealBloomPass.js';
import { OutputPass } from './vendor/postprocessing/OutputPass.js';
import { VerticalTiltShiftShader } from './vendor/shaders/VerticalTiltShiftShader.js';
import { HorizontalTiltShiftShader } from './vendor/shaders/HorizontalTiltShiftShader.js';
import { VignetteShader } from './vendor/shaders/VignetteShader.js';

/**
 * Custom Color Grading & Vibrance Shader
 * Adds rich game-like saturation, warm sunlight tint, and micro-contrast.
 */
const StylizedColorGradingShader = {
  name: 'StylizedColorGradingShader',
  uniforms: {
    tDiffuse: { value: null },
    saturation: { value: 1.25 },
    contrast: { value: 1.12 },
    brightness: { value: 0.02 },
    warmth: { value: 0.03 }
  },
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform float saturation;
    uniform float contrast;
    uniform float brightness;
    uniform float warmth;
    varying vec2 vUv;

    void main() {
      vec4 col = texture2D(tDiffuse, vUv);
      vec3 rgb = col.rgb;
      rgb = (rgb - 0.5) * contrast + 0.5 + brightness;
      float lum = dot(rgb, vec3(0.2126, 0.7152, 0.0722));
      rgb = mix(vec3(lum), rgb, saturation);
      rgb.r += warmth * (rgb.r * 0.8 + 0.2);
      rgb.b -= warmth * 0.5 * (rgb.b * 0.8 + 0.2);
      gl_FragColor = vec4(clamp(rgb, 0.0, 1.0), col.a);
    }
  `
};

/**
 * True Camera-Distance Depth-of-Field Blur Shader (12-tap Golden-Angle Spiral Bokeh + Built-in Subpixel Edge AA).
 * Keeps foreground & focused subject razor-sharp while softly blurring distant horizon/background like a cinema lens.
 */
const DistanceDofShader = {
  name: 'DistanceDofShader',
  uniforms: {
    tDiffuse: { value: null },
    tDepth: { value: null },
    uResolution: { value: new T.Vector2(1280, 800) },
    uCameraNear: { value: 0.8 },
    uCameraFar: { value: 4200.0 },
    uIsOrtho: { value: 0.0 },
    uFocusDist: { value: 130.0 },
    uBlurStrength: { value: 1.0 }
  },
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform sampler2D tDepth;
    uniform vec2 uResolution;
    uniform float uCameraNear;
    uniform float uCameraFar;
    uniform float uIsOrtho;
    uniform float uFocusDist;
    uniform float uBlurStrength;
    varying vec2 vUv;

    float linearizeDepth(float d) {
      if (uIsOrtho > 0.5) {
        return mix(uCameraNear, uCameraFar, d);
      }
      float zNdc = d * 2.0 - 1.0;
      return (2.0 * uCameraNear * uCameraFar) / max(uCameraFar + uCameraNear - zNdc * (uCameraFar - uCameraNear), 1e-4);
    }

    float luma(vec3 c) {
      return dot(c, vec3(0.299, 0.587, 0.114));
    }

    void main() {
      vec2 texel = 1.0 / max(uResolution, vec2(1.0));
      vec4 centerCol = texture2D(tDiffuse, vUv);
      float rawD = texture2D(tDepth, vUv).r;
      float viewZ = linearizeDepth(rawD);

      // Compute smooth distance Circle-of-Confusion (CoC):
      // Foreground & focused area stay 100% sharp; far background beyond focal plane smoothly blurs!
      float farStart = max(uFocusDist * 1.18, uFocusDist + 16.0);
      float farEnd = max(uFocusDist * 2.55 + 165.0, farStart + 95.0);
      float farCoc = smoothstep(farStart, farEnd, viewZ);
      // Sky dome (rawD >= 0.9995) gets soft dreamy horizon blur so mountain ridge meets sky seamlessly
      if (rawD >= 0.9994) farCoc = max(farCoc, 0.72);
      float coc = clamp(farCoc * uBlurStrength, 0.0, 1.65);

      // Fast 4-tap luma-edge AA for sharp foreground pixels (keeps buildings crisp even without MSAA!)
      if (coc < 0.04) {
        vec3 cN = texture2D(tDiffuse, vUv + vec2(0.0, texel.y)).rgb;
        vec3 cS = texture2D(tDiffuse, vUv - vec2(0.0, texel.y)).rgb;
        vec3 cE = texture2D(tDiffuse, vUv + vec2(texel.x, 0.0)).rgb;
        vec3 cW = texture2D(tDiffuse, vUv - vec2(texel.x, 0.0)).rgb;
        float lM = luma(centerCol.rgb);
        float lMin = min(lM, min(min(luma(cN), luma(cS)), min(luma(cE), luma(cW))));
        float lMax = max(lM, max(max(luma(cN), luma(cS)), max(luma(cE), luma(cW))));
        float contrast = lMax - lMin;
        if (contrast > max(0.045, lMax * 0.10)) {
          vec3 avg = (cN + cS + cE + cW) * 0.25;
          gl_FragColor = vec4(mix(centerCol.rgb, avg, 0.34), centerCol.a);
        } else {
          gl_FragColor = centerCol;
        }
        return;
      }

      // 12-tap Golden-Angle Spiral Bokeh with depth-aware foreground protection (ZERO foreground halo bleeding!)
      float maxRadiusPx = 3.2 * coc;
      vec2 aspectScale = texel * maxRadiusPx;
      vec3 acc = centerCol.rgb * 1.15;
      float wSum = 1.15;

      // Golden angle = 2.3999632 rad; unrolled-friendly loop for 60fps WebGL
      float angle = 0.35;
      for (int i = 1; i <= 12; i++) {
        float fi = float(i);
        float r = sqrt(fi / 12.0);
        vec2 off = vec2(cos(angle), sin(angle)) * r * aspectScale;
        vec2 uvS = clamp(vUv + off, vec2(0.001), vec2(0.999));
        float dS = texture2D(tDepth, uvS).r;
        float zS = linearizeDepth(dS);
        // Reject sharp foreground samples so close buildings/trees don't bleed blurry ghosts onto far mountains
        float depthWeight = (dS >= 0.9994) ? 1.0 : smoothstep(farStart * 0.90, farStart * 1.12, zS);
        // Also softly weight by proximity to center depth so midground doesn't hard-cut
        float w = (0.35 + 0.65 * depthWeight) * (1.0 - r * 0.18);
        acc += texture2D(tDiffuse, uvS).rgb * w;
        wSum += w;
        angle += 2.39996323;
      }

      vec3 blurred = acc / max(wSum, 1e-4);
      gl_FragColor = vec4(mix(centerCol.rgb, blurred, smoothstep(0.03, 0.22, coc)), centerCol.a);
    }
  `
};

/**
 * Anno 1800-Style True Screen-Space Silhouette Hover Stroke Shader.
 * Uses a single-building mask buffer (`tMask`) so the exterior contour wraps cleanly
 * around the ENTIRE building union with ZERO interior facade/window blotches!
 */
const HoverOutlineShader = {
  name: 'HoverOutlineShader',
  uniforms: {
    tDiffuse: { value: null },
    tMask: { value: null },
    uResolution: { value: new T.Vector2(1280, 800) },
    uOpacity: { value: 0.0 },
    uStrokePx: { value: 2.8 },
    // Warm luminous Anno-1800 golden-ivory calibrated for NeutralToneMapping + OutputPass
    uColor: { value: new T.Color(1.55, 1.30, 0.52) }
  },
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform sampler2D tMask;
    uniform vec2 uResolution;
    uniform float uOpacity;
    uniform float uStrokePx;
    uniform vec3 uColor;
    varying vec2 vUv;

    void main() {
      vec4 base = texture2D(tDiffuse, vUv);
      if (uOpacity <= 0.002) {
        gl_FragColor = base;
        return;
      }
      float c = texture2D(tMask, vUv).r;
      // Inside building silhouette: keep architecture 100% crisp with only a whisper of warm selection lift
      if (c > 0.5) {
        gl_FragColor = vec4(base.rgb + vec3(0.028, 0.024, 0.012) * uOpacity, base.a);
        return;
      }
      vec2 texel = 1.0 / max(uResolution, vec2(1.0));
      float solidHit = 0.0;
      float glowAcc = 0.0;
      for (int i = 0; i < 16; i++) {
        float ang = float(i) * 0.39269908;
        vec2 dir = vec2(cos(ang), sin(ang));
        float mNear = texture2D(tMask, vUv + dir * texel * (uStrokePx * 0.52)).r;
        float mFull = texture2D(tMask, vUv + dir * texel * uStrokePx).r;
        float mHalo = texture2D(tMask, vUv + dir * texel * (uStrokePx * 1.85)).r;
        solidHit = max(solidHit, max(mNear, mFull));
        glowAcc += mHalo;
      }
      float crispLine = smoothstep(0.18, 0.65, solidHit);
      float softHalo = clamp((glowAcc / 16.0) * 1.9, 0.0, 1.0) * 0.34;
      float alpha = clamp(max(crispLine, softHalo) * uOpacity, 0.0, 1.0);
      vec3 strokeCol = mix(uColor * 0.88, uColor * 1.12, crispLine);
      gl_FragColor = vec4(mix(base.rgb, strokeCol, alpha), base.a);
    }
  `
};

/**
 * Creates and manages the High-End Game Studio Post-Processing Pipeline.
 * Supports True Camera-Distance Blur (DoF), Cinematic Shadows HUD toggle, Bloom, Tilt-Shift & Color Grading.
 */
export function createGamePostProcessing(renderer, scene, camera, options = {}) {
  const onShadowsChange = typeof options.onShadowsChange === 'function' ? options.onShadowsChange : null;

  let masterEnabled = false;
  let bloomEnabled = false;
  let tiltShiftEnabled = false;
  let vignetteEnabled = false;
  let colorGradeEnabled = false;
  let distanceBlurEnabled = options.distanceBlurDefault !== false; // Default ON: camera ở xa mượt blur!
  let distanceBlurStrength = typeof options.distanceBlurStrength === 'number' ? options.distanceBlurStrength : 1.0;
  let shadowsEnabled = options.shadowsDefault !== false; // Default ON: đổ bóng nắng xiên đẹp!
  let focusDistance = 135.0;
  let hoverOutlineOpacity = 0.0;

  let w = window.innerWidth;
  let h = window.innerHeight;

  let composer = null;
  let sceneRT = null;
  let depthTex = null;
  let outlineRT = null;
  let renderPass = null;
  let distanceDofPass = null;
  let bloomPass = null;
  let vTiltShiftPass = null;
  let hTiltShiftPass = null;
  let colorGradingPass = null;
  let vignettePass = null;
  let hoverOutlinePass = null;
  let outputPass = null;

  // Dedicated 1-building silhouette scene (0 overhead when not hovering!)
  const outlineScene = new T.Scene();
  outlineScene.overrideMaterial = new T.MeshBasicMaterial({
    color: 0xffffff,
    side: T.DoubleSide,
    fog: false,
    toneMapped: false
  });
  const _prevClearColor = new T.Color();

  function needsComposer() {
    return distanceBlurEnabled || hoverOutlineOpacity > 0.002 || (masterEnabled && (bloomEnabled || tiltShiftEnabled || colorGradeEnabled || vignetteEnabled));
  }

  function setCamera(cam) {
    camera = cam;
    if (renderPass) renderPass.camera = cam;
  }

  function setFocusDistance(dist) {
    if (Number.isFinite(dist) && dist > 1) focusDistance = dist;
  }

  function ensureComposer() {
    if (composer) return;
    const pr = Math.min(renderer.getPixelRatio ? renderer.getPixelRatio() : window.devicePixelRatio, 1.25);
    const rw = Math.max(1, Math.floor(w * pr));
    const rh = Math.max(1, Math.floor(h * pr));

    // Pure linear HDR HalfFloat render target with separate per-buffer DepthTextures (ZERO WebGL feedback loop, 100% WebGL2 safe!)
    sceneRT = new T.WebGLRenderTarget(rw, rh, {
      type: T.HalfFloatType,
      format: T.RGBAFormat,
      minFilter: T.LinearFilter,
      magFilter: T.LinearFilter,
      depthBuffer: true,
      stencilBuffer: false,
      samples: 0
    });

    composer = new EffectComposer(renderer, sceneRT);
    const makeDepthTex = () => {
      const dt = new T.DepthTexture(rw, rh, T.UnsignedIntType);
      dt.minFilter = T.NearestFilter;
      dt.magFilter = T.NearestFilter;
      return dt;
    };
    depthTex = makeDepthTex();
    composer.renderTarget1.depthTexture = depthTex;
    composer.renderTarget2.depthTexture = makeDepthTex();
    composer.setPixelRatio(pr);
    composer.setSize(w, h);

    renderPass = new RenderPass(scene, camera);
    composer.addPass(renderPass);

    distanceDofPass = new ShaderPass(DistanceDofShader);
    distanceDofPass.uniforms['tDepth'].value = depthTex;
    distanceDofPass.uniforms['uResolution'].value.set(rw, rh);
    distanceDofPass.uniforms['uBlurStrength'].value = distanceBlurStrength;
    distanceDofPass.enabled = distanceBlurEnabled;
    // Always bind the exact readBuffer's DepthTexture right after RenderPass (prevents any buffer-swap or feedback mismatch!)
    const origDofRender = distanceDofPass.render.bind(distanceDofPass);
    distanceDofPass.render = (rend, writeBuf, readBuf, dt, maskActive) => {
      if (readBuf && readBuf.depthTexture) {
        distanceDofPass.uniforms['tDepth'].value = readBuf.depthTexture;
      }
      origDofRender(rend, writeBuf, readBuf, dt, maskActive);
    };
    composer.addPass(distanceDofPass);

    bloomPass = new UnrealBloomPass(new T.Vector2(w, h), 0.42, 0.35, 0.82);
    bloomPass.enabled = masterEnabled && bloomEnabled;
    composer.addPass(bloomPass);

    vTiltShiftPass = new ShaderPass(VerticalTiltShiftShader);
    vTiltShiftPass.uniforms['v'].value = 1.8 / Math.max(1, h);
    vTiltShiftPass.uniforms['r'].value = 0.50;
    vTiltShiftPass.enabled = masterEnabled && tiltShiftEnabled;
    composer.addPass(vTiltShiftPass);

    hTiltShiftPass = new ShaderPass(HorizontalTiltShiftShader);
    hTiltShiftPass.uniforms['h'].value = 1.0 / Math.max(1, w);
    hTiltShiftPass.uniforms['r'].value = 0.50;
    hTiltShiftPass.enabled = masterEnabled && tiltShiftEnabled;
    composer.addPass(hTiltShiftPass);

    colorGradingPass = new ShaderPass(StylizedColorGradingShader);
    colorGradingPass.enabled = masterEnabled && colorGradeEnabled;
    composer.addPass(colorGradingPass);

    vignettePass = new ShaderPass(VignetteShader);
    vignettePass.uniforms['offset'].value = 1.15;
    vignettePass.uniforms['darkness'].value = 1.10;
    vignettePass.enabled = masterEnabled && vignetteEnabled;
    composer.addPass(vignettePass);

    outlineRT = new T.WebGLRenderTarget(rw, rh, {
      type: T.UnsignedByteType,
      format: T.RGBAFormat,
      minFilter: T.LinearFilter,
      magFilter: T.LinearFilter,
      depthBuffer: true,
      stencilBuffer: false
    });
    hoverOutlinePass = new ShaderPass(HoverOutlineShader);
    hoverOutlinePass.uniforms['tMask'].value = outlineRT.texture;
    hoverOutlinePass.uniforms['uResolution'].value.set(rw, rh);
    hoverOutlinePass.uniforms['uStrokePx'].value = 2.6 * pr;
    hoverOutlinePass.uniforms['uOpacity'].value = 0.0;
    hoverOutlinePass.enabled = false;
    composer.addPass(hoverOutlinePass);

    outputPass = new OutputPass();
    composer.addPass(outputPass);
  }

  function syncPassFlags() {
    if (!composer) return;
    distanceDofPass.enabled = distanceBlurEnabled;
    bloomPass.enabled = masterEnabled && bloomEnabled;
    vTiltShiftPass.enabled = masterEnabled && tiltShiftEnabled;
    hTiltShiftPass.enabled = masterEnabled && tiltShiftEnabled;
    colorGradingPass.enabled = masterEnabled && colorGradeEnabled;
    vignettePass.enabled = masterEnabled && vignetteEnabled;
    if (hoverOutlinePass) hoverOutlinePass.enabled = hoverOutlineOpacity > 0.002;
  }

  function resize(newW, newH) {
    w = Math.max(1, newW);
    h = Math.max(1, newH);
    if (!composer) return;
    const pr = Math.min(renderer.getPixelRatio ? renderer.getPixelRatio() : window.devicePixelRatio, 1.25);
    composer.setPixelRatio(pr);
    composer.setSize(w, h);
    const rw = Math.max(1, Math.floor(w * pr));
    const rh = Math.max(1, Math.floor(h * pr));
    if (distanceDofPass) {
      distanceDofPass.uniforms['uResolution'].value.set(rw, rh);
      distanceDofPass.uniforms['tDepth'].value = composer.renderTarget1.depthTexture || depthTex;
    }
    if (outlineRT) outlineRT.setSize(rw, rh);
    if (hoverOutlinePass) {
      hoverOutlinePass.uniforms['uResolution'].value.set(rw, rh);
      hoverOutlinePass.uniforms['uStrokePx'].value = 2.6 * pr;
    }
    bloomPass.resolution.set(w, h);
    vTiltShiftPass.uniforms['v'].value = 1.8 / h;
    hTiltShiftPass.uniforms['h'].value = 1.0 / w;
  }

  function setHoverOutlineOpacity(alpha) {
    const next = Math.max(0, Math.min(1, Number(alpha) || 0));
    hoverOutlineOpacity = next;
    if (hoverOutlinePass) {
      hoverOutlinePass.uniforms['uOpacity'].value = next;
      hoverOutlinePass.enabled = next > 0.002;
    }
  }

  function render() {
    if (needsComposer()) {
      ensureComposer();
      syncPassFlags();
      if (distanceBlurEnabled && distanceDofPass && camera) {
        distanceDofPass.uniforms['tDepth'].value = composer.renderTarget1.depthTexture || depthTex;
        distanceDofPass.uniforms['uCameraNear'].value = camera.near;
        distanceDofPass.uniforms['uCameraFar'].value = camera.far;
        distanceDofPass.uniforms['uIsOrtho'].value = camera.isOrthographicCamera ? 1.0 : 0.0;
        distanceDofPass.uniforms['uFocusDist'].value = focusDistance;
        distanceDofPass.uniforms['uBlurStrength'].value = distanceBlurStrength;
      }
      if (hoverOutlineOpacity > 0.002 && outlineRT && hoverOutlinePass && camera) {
        const prevRT = renderer.getRenderTarget();
        const prevAutoClear = renderer.autoClear;
        const prevShadow = renderer.shadowMap.enabled;
        renderer.getClearColor(_prevClearColor);
        const prevClearAlpha = renderer.getClearAlpha();
        renderer.shadowMap.enabled = false;
        renderer.autoClear = false;
        renderer.setRenderTarget(outlineRT);
        renderer.setClearColor(0x000000, 0);
        renderer.clear(true, true, false);
        renderer.render(outlineScene, camera);
        renderer.setClearColor(_prevClearColor, prevClearAlpha);
        renderer.setRenderTarget(prevRT);
        renderer.autoClear = prevAutoClear;
        renderer.shadowMap.enabled = prevShadow;
        hoverOutlinePass.uniforms['tMask'].value = outlineRT.texture;
        hoverOutlinePass.uniforms['uOpacity'].value = hoverOutlineOpacity;
      }
      composer.render();
    } else {
      renderer.render(scene, camera);
    }
  }

  function setEnabled(val) {
    masterEnabled = Boolean(val);
    if (needsComposer()) ensureComposer();
    syncPassFlags();
    window.requestRender?.();
  }

  function setDistanceBlur(val, strength) {
    distanceBlurEnabled = Boolean(val);
    if (typeof strength === 'number' && Number.isFinite(strength)) {
      distanceBlurStrength = Math.max(0.2, Math.min(2.2, strength));
    }
    if (needsComposer()) ensureComposer();
    syncPassFlags();
    window.requestRender?.();
  }

  function setShadows(val) {
    shadowsEnabled = Boolean(val);
    if (onShadowsChange) onShadowsChange(shadowsEnabled);
    window.requestRender?.();
  }

  function setBloom(val) {
    bloomEnabled = Boolean(val);
    if (needsComposer()) ensureComposer();
    syncPassFlags();
    window.requestRender?.();
  }

  function setTiltShift(val) {
    tiltShiftEnabled = Boolean(val);
    if (needsComposer()) ensureComposer();
    syncPassFlags();
    window.requestRender?.();
  }

  function setVignette(val) {
    vignetteEnabled = Boolean(val);
    if (needsComposer()) ensureComposer();
    syncPassFlags();
    window.requestRender?.();
  }

  function setColorGrade(val) {
    colorGradeEnabled = Boolean(val);
    if (needsComposer()) ensureComposer();
    syncPassFlags();
    window.requestRender?.();
  }

  // Create the on-screen GAME SHADERS HUD controller pill
  function buildHUDControls() {
    const existing = document.querySelector('#game-shader-dock');
    if (existing) existing.remove();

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
      gap: 10px;
      width: max-content;
      max-width: calc(100% - 28px);
      white-space: nowrap;
      background: rgba(15, 23, 42, 0.92);
      backdrop-filter: blur(14px);
      -webkit-backdrop-filter: blur(14px);
      border: 1px solid rgba(56, 189, 248, 0.3);
      border-radius: 30px;
      padding: 6px 16px;
      box-shadow: 0 8px 24px rgba(0,0,0,0.4);
      color: #f1f5f9;
      font-size: 11px;
      user-select: none;
    `;

    dock.innerHTML = `
      <div style="display:flex;align-items:center;gap:6px;font-weight:700;color:#38bdf8;padding-right:6px;border-right:1px solid rgba(255,255,255,0.15);">
        <span>🎮</span> <span>GAME SHADERS</span>
      </div>
      <label style="display:flex;align-items:center;gap:4px;cursor:pointer;font-weight:600;color:#fde047;" title="Bật/tắt đổ bóng nắng xiên toàn cảnh cho cây cối, nhà cửa, vách đá & biển">
        <input type="checkbox" id="chk-shader-shadows" ${shadowsEnabled ? 'checked' : ''} style="accent-color:#f59e0b;cursor:pointer;">
        ☀️ Đổ bóng đẹp
      </label>
      <label style="display:flex;align-items:center;gap:4px;cursor:pointer;font-weight:600;color:#7dd3fc;" title="Tự động xóa phông mượt các vùng cảnh ở xa camera (Depth of Field)">
        <input type="checkbox" id="chk-shader-dof" ${distanceBlurEnabled ? 'checked' : ''} style="accent-color:#38bdf8;cursor:pointer;">
        📷 Blur xa
      </label>
      <select id="sel-shader-dof" style="background:#1e293b;color:#e2e8f0;border:1px solid rgba(56,189,248,0.35);border-radius:8px;padding:1px 5px;font-size:10px;cursor:pointer;" title="Độ mạnh xóa phông nền ở xa">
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
        Color+Vignette
      </label>
      <div id="live-coord-badge" style="display:flex;align-items:center;gap:8px;padding:3px 8px;border:1px solid rgba(56,189,248,0.4);border-radius:10px;font-family:monospace;cursor:pointer;" title="Click để copy tọa độ này vào clipboard">
        <span style="color:#38bdf8;">📍 Tọa độ:</span>
        <b id="live-coord-text" style="color:#34d399;">X: 0.00 | Z: 0.00</b>
        <span id="live-coord-tip" style="font-size:9px;color:#94a3b8;background:#1e293b;padding:2px 5px;border-radius:4px;">Click để Copy</span>
      </div>
    `;

    document.body.appendChild(dock);

    const chkShadows = dock.querySelector('#chk-shader-shadows');
    const chkDof = dock.querySelector('#chk-shader-dof');
    const selDof = dock.querySelector('#sel-shader-dof');
    const chkMaster = dock.querySelector('#chk-shader-master');
    const chkBloom = dock.querySelector('#chk-shader-bloom');
    const chkTilt = dock.querySelector('#chk-shader-tilt');
    const chkGrade = dock.querySelector('#chk-shader-grade');

    chkShadows.onchange = () => setShadows(chkShadows.checked);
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
    get composer() { return composer; },
    get distanceDofPass() { return distanceDofPass; },
    get bloomPass() { return bloomPass; },
    get vTiltShiftPass() { return vTiltShiftPass; },
    get hTiltShiftPass() { return hTiltShiftPass; },
    get colorGradingPass() { return colorGradingPass; },
    get vignettePass() { return vignettePass; },
    get outputPass() { return outputPass; },
    get outlineScene() { return outlineScene; },
    get shadowsEnabled() { return shadowsEnabled; },
    get distanceBlurEnabled() { return distanceBlurEnabled; },
    resize,
    render,
    setCamera,
    setFocusDistance,
    setHoverOutlineOpacity,
    setEnabled,
    setDistanceBlur,
    setShadows,
    setBloom,
    setTiltShift,
    setVignette,
    setColorGrade,
    buildHUDControls
  };
}
