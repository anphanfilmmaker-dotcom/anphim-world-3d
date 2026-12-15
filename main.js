import {createModularRoadSystem} from './modular-roads.js?rev=18';
import {createHQGardens} from './hq-gardens.js?rev=66';
import {createGamePostProcessing} from './game-postprocessing.js?rev=3';
import {createCameraModes} from './camera-modes.js?rev=1';
import {batchStaticGroup, freezeStaticGroup} from './batch-static.js';
import {createCampusEditor} from './campus-editor.js?rev=140';
import {createLandscapePolish} from './landscape-polish.js?rev=121';
import {createCampusGreenery} from './campus-greenery.js?rev=19';
import {createCozyNature} from './cozy-nature.js?rev=3';
import {createGhibliMeadow} from './ghibli-meadow.js?rev=1';
import {ghibliWind} from './ghibli-foliage.js?rev=1';
import {createCampusAudio} from './campus-audio.js?rev=1';
import {createGroundDebug} from './ground-debug.js?rev=20';
import {createPedestrianRouter} from './pedestrian-router.js?rev=20';
import {runSpatialLint} from './spatial-lint.js?rev=1';
import * as T from 'three';
import {composeCapture} from './capture.js?rev=hq9';
import {createEcosystemDesign} from './ecosystem-design.js?rev=sep_master_plan_v10';
import {createNetwork} from './network.js?rev=21';
import {OrbitControls} from './vendor/OrbitControls.js';
import {createCameraDirector} from './camera-director.js?rev=5';
import {mergeGeometries} from './vendor/BufferGeometryUtils.js';
import {createArchitecture, applyArchSurface} from './architecture.js?rev=v57';
import {createAdapter, nightWindowGlow} from './materials.js?rev=10';
import {createAssetRegistry} from './asset-registry.js?rev=8';
import {createTerrain} from './terrain.js?rev=hq34';
import {createRoads} from './roads.js?rev=9';
import {districtRoadCurve} from './road-surfaces.js?rev=2';
import {createLandscape} from './landscape.js?rev=up4';
import {createUrbanPlanningEngine} from './urban-planning-engine.js?rev=median3';
import {dataConnector} from './data-connector.js';
import {CutawayAnimator} from './cutaway-animator.js?rev=cutaway_v34';
import {CockpitHUD} from './cockpit-hud.js';
import {CockpitFrame} from './cockpit-frame.js';
import {createDayNight} from './day-night.js';
import {BuildingPanels} from './building-panels.js?rev=panels_v8';
import {createStateVisuals} from './state-visuals.js';
import {createClientDistricts, restoreAccessRoadNodes} from './client-districts.js?rev=12';
import {createBuildAnimator} from './build-animator.js?rev=10';
import {createOverlookExplorer} from './overlook-explorer.js?rev=29';
import {createPlayerController, createPlayerGroundHeight} from './player-controller.js?rev=7';
import {createClientMapLabels} from './client-map-labels.js?rev=2';
import {createWorldBackdrop} from './world-landscape.js';
import {accessRoadAlignment} from './access-roads.js';
import {districtPlan, districtGroundPads} from './district-layout.js';
import {createCampusCirculation} from './circulation.js';

window.THREE = T;

const report = {
  schemaVersion: '2.5.0-art-review-c',
  scope: 'anphim-world-v25-integrated-ground',
  ready: false,
  errors: [],
  loadedAssets: [],
  buildings: [],
  roadWidths: {'1': 2, '2': 4, '3': 8},
  priority: [3, 2, 1],
  businessWrites: 0,
  liveDatabaseConnections: 0,
  artApproval: 'pending-user-review',
  massingReview: false,
  warnings: []
};

const out = document.querySelector('#proof-report'), status = document.querySelector('#status');
const sync = () => out.textContent = JSON.stringify(report);
window.addEventListener('error', e => { report.errors.push(e.message); sync(); });
window.addEventListener('unhandledrejection', e => { report.errors.push(String(e.reason)); sync(); });

const fetchJSON = async u => {
  const r = await fetch(u, {cache: 'no-store'});
  if (!r.ok) throw Error(u + ':' + r.status);
  return r.json();
};

try { await main(); }
catch(e) {
  report.errors.push(e.message);
  status.textContent = 'Không dựng được Campus: ' + e.message;
  sync();
  console.error(e);
}

async function main() {
  console.log('[STEP 1] main started');
  // Automatically purge stale legacy cached states
  localStorage.removeItem('ANPHIM_CAMPUS_STUDIO_STATE');
  localStorage.removeItem('ANPHIM_CAMPUS_STUDIO_STATE_V25');
  localStorage.removeItem('ANPHIM_CAMPUS_STUDIO_STATE_V27');
  localStorage.removeItem('ANPHIM_CAMPUS_STUDIO_STATE_V26');
  localStorage.removeItem('CAMPUS_STUDIO_SAVE_V2');

  // Tự động dọn dẹp các cache localStorage cũ để lấy 100% nguồn gốc từ file JSON độc lập
  ['hq', 'telegram', 'bank', 'vault', 'hermes', 'database', 'oracle'].forEach(b => {
    localStorage.removeItem('anphim_studio_config_' + b);
  });

  // Nạp song song toàn bộ JSON (buildings, topology, palette, graphs, live data) ngay từ đầu để bỏ waterfall chờ mạng
  const staticBuildingConfigs = {};
  const [, [L, P, opGraph, sysGraph]] = await Promise.all([
    Promise.all(['hq', 'telegram', 'bank', 'vault', 'hermes', 'database', 'oracle'].map(async b => {
      try {
        const res = await fetch(`./buildings_config/${b}.json?t=${Date.now()}`, { cache: 'no-store' });
        if (res.ok) staticBuildingConfigs[b] = await res.json();
      } catch (_) {}
    })),
    Promise.all([
      fetchJSON('./physical-topology.json?rev=sep_master_plan_v21'),
      fetchJSON('./campus-palette.json?rev=finalPaletteV10'),
      fetchJSON('./operational-graph.json'),
      fetchJSON('./system-graph.json')
    ]),
    dataConnector.load()
  ]);
  console.log('[STEP 2] topology + graphs + live data loaded in parallel');
  report.lightRig = P.lighting;
  report.paletteVersion = P.schemaVersion;
  report.aliasMapping = L.aliasMapping;

  const scene = new T.Scene();
  scene.background = new T.Color(P.colors.sky);
  scene.fog = new T.Fog(P.colors.sky, 460, 1180);

  const isMobileOrTablet = /iPad|iPhone|iPod|Android/i.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const pixelRatioCap = isMobileOrTablet ? 1.25 : 1.5;

  const renderer = new T.WebGLRenderer({antialias: !isMobileOrTablet, powerPreference: 'high-performance'});
  renderer.setPixelRatio(Math.min(devicePixelRatio, pixelRatioCap));
  renderer.shadowMap.enabled = true;
  // Smart Shadow Caching: mặt trời tĩnh nên không cần render lại shadow map mỗi khung hình (giảm ~50-70% tải GPU).
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;
  const markShadowsDirty = () => { renderer.shadowMap.needsUpdate = true; };
  window.markShadowsDirty = markShadowsDirty;
  // Bóng đổ mềm kiểu diorama: PCF + shadow.radius (PCFSoft bỏ qua radius). ?shadow=soft|vsm để so sánh A/B.
  const urlShadow = new URLSearchParams(window.location.search).get('shadow') || 'pcf';
  renderer.shadowMap.type = urlShadow === 'vsm' ? T.VSMShadowMap : (urlShadow === 'soft' ? T.PCFSoftShadowMap : T.PCFShadowMap);
  renderer.outputColorSpace = T.SRGBColorSpace;
  document.querySelector('#scene').append(renderer.domElement);

  // AAA Outdoor Sky + Sun IBL (1 PMREM bake at startup, zero per-frame cost; brings glass, water & metallic trims alive).
  {
    const pmrem = new T.PMREMGenerator(renderer);
    const envScene = new T.Scene();
    envScene.background = new T.Color(0x9ecae8);
    const skyPanel = new T.Mesh(
      new T.SphereGeometry(40, 16, 12),
      new T.MeshBasicMaterial({color: 0xdceef8, side: T.BackSide})
    );
    const sunCard = new T.Mesh(
      new T.PlaneGeometry(16, 16),
      new T.MeshBasicMaterial({color: 0xfff5dc})
    );
    sunCard.position.set(-18, 28, 16);
    sunCard.lookAt(0, 0, 0);
    const groundBounce = new T.Mesh(
      new T.PlaneGeometry(80, 80).rotateX(-Math.PI / 2),
      new T.MeshBasicMaterial({color: 0x6f9658})
    );
    groundBounce.position.y = -12;
    envScene.add(skyPanel, sunCard, groundBounce);
    scene.environment = pmrem.fromScene(envScene, 0.04).texture;
    scene.environmentIntensity = 0.34;
    skyPanel.geometry.dispose(); skyPanel.material.dispose();
    sunCard.geometry.dispose(); sunCard.material.dispose();
    groundBounce.geometry.dispose(); groundBounce.material.dispose();
    pmrem.dispose();
  }

  // Atmospheric Gradient Sky Dome (1 draw call, synced with day-night.js for Day / Dusk / Night transitions).
  const skyDomeUniforms = {
    uTop: {value: new T.Color(0x1672cf)},
    uHorizon: {value: new T.Color(0xa6daf7)},
    uSunColor: {value: new T.Color(0xfff4d6)},
    uSunDir: {value: new T.Vector3(...P.lighting.sunPosition).normalize()},
    uSunStrength: {value: 0.28},
    uTime: {value: 0}
  };
  const skyDome = new T.Mesh(
    new T.SphereGeometry(1800, 48, 28),
    new T.ShaderMaterial({
      side: T.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: skyDomeUniforms,
      vertexShader: `varying vec3 vDir;
        void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `varying vec3 vDir;
        uniform vec3 uTop, uHorizon, uSunColor, uSunDir;
        uniform float uSunStrength, uTime;
        float hash21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
        float vnoise(vec2 p){
          vec2 i = floor(p), f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
            mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
            f.y
          );
        }
        float fbm(vec2 p){
          float a = 0.5, v = 0.0;
          mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
          for(int i = 0; i < 5; i++){ v += a * vnoise(p); p = rot * p * 2.06 + vec2(13.7, 9.2); a *= 0.5; }
          return v;
        }
        // Billowing cauliflower lobe noise (1.0 - |2*n - 1| inverted -> round cumulus puffs)
        float billow(vec2 p){
          float a = 0.52, v = 0.0;
          mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
          for(int i = 0; i < 4; i++){
            float n = vnoise(p);
            v += a * (1.0 - abs(n * 2.0 - 1.0) * 0.72);
            p = rot * p * 2.12 + vec2(7.3, 19.1);
            a *= 0.48;
          }
          return v;
        }
        void main(){
          vec3 dir = normalize(vDir + vec3(1e-5));
          float dayFactor = smoothstep(0.09, 0.24, uSunStrength);
          // Vivid Ghibli azure-cobalt sky gradient (matches Sunwind deep blue zenith -> luminous pale horizon)
          vec3 ghibliTop = mix(uTop, vec3(0.075, 0.44, 0.84), dayFactor * 0.82);
          vec3 ghibliMid = mix(uHorizon, vec3(0.24, 0.63, 0.94), dayFactor * 0.75);
          vec3 ghibliHor = mix(uHorizon, vec3(0.74, 0.90, 0.98), dayFactor * 0.68);
          float h = clamp(dir.y, 0.0, 1.0);
          vec3 col = mix(ghibliHor, ghibliMid, smoothstep(0.0, 0.28, h));
          col = mix(col, ghibliTop, smoothstep(0.22, 0.82, h));

          vec3 sunD = normalize(uSunDir + vec3(1e-5));
          float d = clamp(dot(dir, sunD), 0.0, 1.0);
          col += uSunColor * (pow(max(0.0001, d), 460.0) * 1.15 + pow(max(0.0001, d), 8.0) * uSunStrength * 0.95);

          // Wrap-free 2D horizontal unit vector (ZERO atan +-PI seam anywhere on the 360° sky!)
          vec2 hDir = normalize(dir.xz + vec2(1e-5, 0.0));
          float drift = uTime * 0.0025;
          float cd = cos(drift), sd = sin(drift);
          vec2 hRot = vec2(hDir.x * cd - hDir.y * sd, hDir.x * sd + hDir.y * cd);

          // 1. Diagonal painterly cirrus brush streaks across the deep cobalt upper sky
          if (dir.y > 0.08 && dayFactor > 0.15) {
            vec2 domeUV = dir.xz / (dir.y + 0.32);
            vec2 cuv = vec2(domeUV.x * 1.4 + domeUV.y * 0.7 + uTime * 0.006, domeUV.y * 2.8 - domeUV.x * 0.6);
            float streak = fbm(cuv * vec2(0.55, 1.35));
            float cirrus = smoothstep(0.57, 0.76, streak) * smoothstep(0.08, 0.28, dir.y) * smoothstep(0.85, 0.35, dir.y);
            col = mix(col, mix(vec3(0.86, 0.95, 1.0), vec3(1.0), 0.55), cirrus * 0.26 * dayFactor);
          }

          // 2. Sculpted Ghibli Cumulus Cloud Banks (wrap-free 360° towering cauliflower silhouettes!)
          if (dir.y > -0.02) {
            float towerHeight = 0.07 + 0.24 * pow(vnoise(hRot * 3.1 + vec2(2.7, 1.4)), 1.65)
                              + 0.10 * vnoise(hRot * 7.8 + vec2(4.1, 6.3));
            vec2 puffUV = hRot * 5.2 + vec2(dir.y * 3.2, dir.y * 7.4);
            float puffs = billow(puffUV + vec2(fbm(puffUV * 0.8) * 0.45, 0.0));
            float edgeProfile = (towerHeight - dir.y) * 3.8 + (puffs - 0.64) * 0.95;
            float cloudMask = smoothstep(-0.02, 0.055, edgeProfile) * smoothstep(-0.01, 0.035, dir.y);

            // Detached high puffy cumulus islands floating seamlessly overhead
            vec2 domeHi = dir.xz / (dir.y + 0.45) * 1.75 + vec2(-drift * 2.4, drift * 1.1);
            float hiBillow = billow(domeHi * 1.25) - abs(dir.y - 0.46) * 3.8 - 0.46;
            float hiMask = smoothstep(0.0, 0.055, hiBillow) * smoothstep(0.24, 0.34, dir.y) * smoothstep(0.68, 0.48, dir.y);

            float totalCloud = max(cloudMask, hiMask);
            if (totalCloud > 0.005) {
              vec2 sunOff = normalize(vec2(sunD.x - dir.x * 0.2, 0.85)) * 0.14;
              float puffsLit = billow(puffUV + sunOff);
              float heightGrad = clamp((dir.y - 0.03) / max(0.12, towerHeight), 0.0, 1.0);
              float relief = clamp(0.45 + (puffs - puffsLit) * 2.6 + heightGrad * 0.52, 0.0, 1.0);
              float crispLit = smoothstep(0.24, 0.78, relief);

              vec3 shadowBelly = mix(vec3(0.12, 0.17, 0.28), vec3(0.56, 0.69, 0.84), dayFactor);
              vec3 midBody     = mix(vec3(0.20, 0.26, 0.38), vec3(0.84, 0.90, 0.96), dayFactor);
              vec3 brightCrown = mix(vec3(0.32, 0.38, 0.50), vec3(1.00, 0.995, 0.975), dayFactor);
              vec3 cCol = mix(shadowBelly, midBody, smoothstep(0.0, 0.48, crispLit));
              cCol = mix(cCol, brightCrown, smoothstep(0.42, 0.92, crispLit));
              cCol += uSunColor * pow(d, 5.0) * 0.18 * dayFactor;
              col = mix(col, cCol, totalCloud * mix(0.42, 0.97, dayFactor));
            }
          }

          // 3. Distant sunlit snow-capped alpine mountain range right along the horizon (100% wrap-free 360°!)
          if (dir.y > -0.02 && dir.y < 0.13) {
            float ridge = 0.028 + 0.048 * pow(1.0 - abs(vnoise(hDir * 4.8 + vec2(1.3, 2.9)) * 2.0 - 1.0), 1.6)
                        + 0.022 * (1.0 - abs(vnoise(hDir * 12.2 + vec2(3.1, 4.9)) * 2.0 - 1.0));
            float mMask = smoothstep(ridge + 0.004, ridge - 0.003, dir.y) * smoothstep(-0.015, 0.005, dir.y);
            if (mMask > 0.005) {
              vec2 hTan = vec2(-hDir.y, hDir.x);
              float slopeShade = clamp(0.5 + (vnoise((hDir + hTan * 0.025) * 12.2 + vec2(3.1, 4.9)) - vnoise(hDir * 12.2 + vec2(3.1, 4.9))) * 4.0, 0.0, 1.0);
              vec3 mShadow = mix(vec3(0.10, 0.14, 0.24), vec3(0.68, 0.80, 0.90), dayFactor);
              vec3 mSnow   = mix(vec3(0.22, 0.28, 0.38), vec3(0.96, 0.98, 1.00), dayFactor);
              vec3 mCol = mix(mShadow, mSnow, smoothstep(0.25, 0.72, slopeShade + smoothstep(0.03, 0.08, dir.y) * 0.35));
              // Soft atmospheric mist blending mountain base into horizon
              mCol = mix(ghibliHor, mCol, smoothstep(0.0, 0.04, dir.y) * 0.72 + 0.28);
              col = mix(col, mCol, mMask * 0.92);
            }
          }

          // 4. Twinkling night stars
          if (dayFactor < 0.38 && dir.y > 0.12) {
            vec2 sp = floor(dir.xz / (dir.y + 0.1) * 145.0);
            float st = step(0.9962, hash21(sp)) * smoothstep(0.12, 0.45, dir.y) * (1.0 - dayFactor * 2.6);
            col += vec3(0.88, 0.94, 1.0) * st * 0.9;
          }
          gl_FragColor = vec4(col, 1.0);
        }`
    })
  );
  // Subtle zero-GPU-cost cinematic sunlit film wash & edge vignette (hidden in Editor/Cutaway)
  if (!document.getElementById('ap-film-wash')) {
    const fw = document.createElement('div');
    fw.id = 'ap-film-wash';
    fw.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2;background:linear-gradient(115deg,rgba(255,223,138,0.085),transparent 42%),radial-gradient(ellipse at 50% 46%,transparent 64%,rgba(16,28,34,0.13) 100%);transition:opacity .35s ease;';
    document.body.append(fw);
  }
  skyDome.name = 'sky-dome';
  skyDome.frustumCulled = false;
  skyDome.raycast = () => {};
  scene.add(skyDome);
  window.__renderStats = () => ({
    calls: renderer.info.render.calls,
    triangles: renderer.info.render.triangles,
    geometries: renderer.info.memory.geometries,
    textures: renderer.info.memory.textures,
    dpr: renderer.getPixelRatio()
  });

  // Ánh sáng lấy từ campus-palette.json (lighting): hemisphere trời xanh nhạt / đất ấm + sun ấm.
  // Cân chỉnh để cỏ ngoài nắng ra ~#74ab47 và cỏ trong bóng ~#3c6944 (ảnh tham chiếu) với NeutralToneMapping exposure 1.0
  const LR = P.lighting, lightColor = k => new T.Color(P.colors[k] || k);
  const hemi = new T.HemisphereLight(lightColor(LR.skyColor), lightColor(LR.groundColor), LR.hemisphereIntensity);
  scene.add(hemi);
  const sun = new T.DirectionalLight(lightColor(LR.sunColor), LR.sunIntensity);

  // P3: Hệ thống Tone Mapping A/B/C debug flag
  function setToneMappingMode(mode) {
    if (mode === 'A' || mode === 'A1') {
      renderer.toneMapping = T.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 0.86;
    } else if (mode === 'A2') {
      renderer.toneMapping = T.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.00; // Cùng exposure 1.0 với Neutral để so sánh công bằng
    } else if (mode === 'B') {
      renderer.toneMapping = T.NeutralToneMapping;
      renderer.toneMappingExposure = 1.00;
    } else if (mode === 'C') {
      renderer.toneMapping = T.NeutralToneMapping;
      renderer.toneMappingExposure = 1.08;
    }
    window.__toneMappingMode = mode;
  }
  window.__setToneMappingMode = setToneMappingMode;
  const urlTone = new URLSearchParams(window.location.search).get('tone') || 'B';
  setToneMappingMode(urlTone);
  sun.position.set(...LR.sunPosition);
  ghibliWind.uSunDir.value.set(...LR.sunPosition).normalize();
  sun.castShadow = true;
  const shadowRes = isMobileOrTablet ? Math.min(LR.shadowMapSize, 1024) : LR.shadowMapSize;
  sun.shadow.mapSize.set(shadowRes, shadowRes);
  // The shadow box covers the campus and, seen from the sun, every district that has a client.
  {
    const box = [-130, 130, -130, 130, 380], view = new T.Matrix4().lookAt(sun.position, sun.target.position, sun.up).setPosition(sun.position).invert(), p = new T.Vector3();
    const tenants = new Set((districtPlan(L)?.slots || []).filter(s => s.clientId).map(s => s.id));
    for (const pad of districtGroundPads(L, 8)) {
      if (!tenants.has(pad.id)) continue;
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) for (const y of [pad.y, pad.y + 24]) {
        p.set(pad.x + sx * pad.hx, y, pad.z + sz * pad.hz).applyMatrix4(view);
        box[0] = Math.min(box[0], p.x); box[1] = Math.max(box[1], p.x);
        box[2] = Math.min(box[2], p.y); box[3] = Math.max(box[3], p.y);
        box[4] = Math.max(box[4], 12 - p.z);
      }
    }
    [sun.shadow.camera.left, sun.shadow.camera.right, sun.shadow.camera.bottom, sun.shadow.camera.top, sun.shadow.camera.far] = box;
  }
  sun.shadow.normalBias = 0.035;
  sun.shadow.bias = -0.0001;
  sun.shadow.radius = LR.shadowRadius;
  sun.shadow.blurSamples = LR.shadowBlurSamples;
  scene.add(sun);

  const camera = new T.OrthographicCamera(-100, 100, 50, -50, 0.1, 800);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.maxPolarAngle = Math.PI * 0.48;
  controls.minDistance = 10;
  controls.maxDistance = 450;
  controls.enablePan = true;
  controls.screenSpacePanning = true;
  controls.panSpeed = 1.35;
  controls.mouseButtons = {
    LEFT: T.MOUSE.ROTATE, // Chế độ xem: kéo chuột trái để xoay, click không kéo để chọn. Editor: camera-director tắt chuột trái
    MIDDLE: T.MOUSE.ROTATE, // Chuột giữa xoay góc nhìn tự do 360 độ
    RIGHT: T.MOUSE.PAN      // Giữ chuột phải kéo để di chuyển camera
  };
  controls.addEventListener('start', () => { report.camera = 'free-orbit'; });

  // Ngăn chặn context menu trình duyệt khi kéo chuột phải & autoscroll chuột giữa
  renderer.domElement.addEventListener('contextmenu', e => e.preventDefault());
  const cameraTools = document.querySelector('#camera-tools');
  let pointerDown;
  renderer.domElement.addEventListener('pointerdown', e => {
    if (e.button === 1) e.preventDefault();
    // OrbitControls already received this event; do not start a pick or editor gesture.
    if (cameraTools.matches(':popover-open')) {
      pointerDown = null;
      e.stopImmediatePropagation();
      return;
    }
    pointerDown = [e.clientX, e.clientY];
  });

  let postPipeline = null;
  let usePostPipeline = !isMobileOrTablet;
  window.__setPostProcessing = v => { usePostPipeline = !!v; window.requestRender?.(); };
  let span = 95, currentView = 'overview';
  function size() {
    const w = innerWidth, h = innerHeight;
    renderer.setSize(w, h);
    if (postPipeline) postPipeline.resize(w, h);
    camera.left = -span * w / h / 2;
    camera.right = span * w / h / 2;
    camera.top = span / 2;
    camera.bottom = -span / 2;
    camera.updateProjectionMatrix();
  }
  addEventListener('resize', size);

  postPipeline = createGamePostProcessing(renderer, scene, camera);
  postPipeline.buildHUDControls();
  if (isMobileOrTablet) console.info('[Perf] Mobile/iPad profile active (shadow 1024, pixelRatio <= 1.25, direct render)');

  function setSpan(newSpan) {
    span = newSpan;
    const w = innerWidth, h = innerHeight;
    camera.left = -span * w / h / 2;
    camera.right = span * w / h / 2;
    camera.top = span / 2;
    camera.bottom = -span / 2;
    camera.updateProjectionMatrix();
  }

  const views = {
    overview: {label: 'Tổng quan campus', pos: [92, 121, 153], target: [8, 5, 0], span: 79},
    top: {label: 'Nhìn từ trên xuống', pos: [-10, 190, -6], target: [-10, 0, -7], span: 118},
    arrival: {label: 'Lối vào HQ', pos: [30, 42, 62], target: [0, 9, 12], span: 58},
    junction: {label: 'Nút giao trước HQ', pos:[0, 90, 20], target:[0, 4, 32], span: 26},
    stairZoom: {label: 'Cận cảnh bậc thang HQ', pos:[0, 60, 0], target:[0, 6, 12], span: 20},
    arrivalLow: {label: 'Lối vào HQ · góc thấp', pos:[22,13,42],target:[0,5,17],span:32},
    internalLow: {label: 'Sân nội bộ · góc thấp', pos:[58,12,-8],target:[34,4,-23],span:35},
    forecourt: {label: 'Quảng trường trước HQ', pos:[22,28,34],target:[0,6,7],span:28},
    vistax: {label: 'Khu VistaX', pos: [196, 38, 10], target: [168, 4, -13], span: 40},
    uturn_top: {label: 'Điểm quay đầu · từ trên', pos: [0, 52, 25.5], target: [0, 4.5, 25.0], span: 26},
    hqref: {label: 'Góc tham chiếu HQ', pos: [0, 80, 94], target: [0, 9, 9], span: 60},
    commons: {label: 'Không gian chung', pos: [25, 40, -55], target: [0, 5, -21], span: 36},
    admin: {label: 'Sân hành chính', pos: [-55, 42, -5], target: [-24, 4, -19], span: 45},
    finance: {label: 'Sân tài chính', pos: [-58, 42, 40], target: [-25, 4, 15], span: 45},
    it: {label: 'Sân công nghệ', pos: [62, 45, 40], target: [32.5, 4, 15], span: 48},
    internal: {label: 'Sân bậc nội bộ', pos: [62, 48, -6], target: [33, 4, -20], span: 55},
    oracle: {label: 'Oracle Cloud', pos: [52, 28, 25], target: [38, 4, 10], span: 32},
    cluster: {label: 'Cụm công trình', pos: [71, 65, 70], target: [31, 2, -6], span: 76},
    hero: {label: 'Toàn cảnh HQ', pos: [31, 30, 48], target: [0, 12, -4], span: 31},
    showcase: {label: 'Khu trưng bày', pos: [136, 42, 52], target: [86, 6, 2], span: 54},
    front: {label: 'Mặt trước HQ', pos: [0, 30, 75], target: [0, 13, -5], span: 23},
    side: {label: 'Mặt bên HQ', pos: [-75, 30, -5], target: [0, 13, -5], span: 23},
    back: {label: 'Mặt sau HQ', pos: [0, 18, -75], target: [0, 12, -5], span: 29},
    hqRearAngle: {label: 'Góc chéo sau HQ', pos: [-25, 42, -35], target: [0, 10, -5], span: 28}
  };

  let cutawayAnimator = null;
  let cameraModes = null;
  const director = createCameraDirector({
    camera, controls, domElement: renderer.domElement,
    getSpan: () => span, setSpan,
    districtPads: districtGroundPads(L),
    minSpan: () => cutawayAnimator?.isInspecting ? 3.6 : 6,
    keyboardEnabled: () => !(cutawayAnimator && cutawayAnimator.isInspecting),
    leftDragRotates: () => !editor.isEditMode() || !!(cutawayAnimator && cutawayAnimator.isInspecting),
    leftDragMode: () => (cameraModes && !(cutawayAnimator && cutawayAnimator.isInspecting) ? cameraModes.leftDrag() : 'rotate'),
    onUserMove: mode => { report.camera = mode; }
  });

  function view(k, {immediate = false} = {}) {
    const v = views[k];
    if (!v) return;
    if (cutawayAnimator?.isInspecting) exitInspect({restoreCamera: false});
    currentView = k;
    director.flyTo({position: v.pos, target: v.target, span: v.span}, {immediate});
    report.camera = k;
    document.querySelectorAll('[data-view]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.view === k)));
    sync();
  }

  window.setCameraSpan = setSpan;
  window.setCameraView = view;
  window.cameraDirector = director;

  const cameraToggle = document.querySelector('#camera-tools-toggle');
  document.addEventListener('keydown', e => {
    if ((e.key === 'Escape' && cameraTools.matches(':popover-open')) ||
        (e.key === 'Enter' && (e.target === cameraToggle || cameraTools.contains(e.target)))) {
      e.stopPropagation();
    }
  });
  const cameraPresets = cameraTools.querySelector('#camera-presets');
  for (const [key, preset] of Object.entries(views)) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.view = key;
    button.textContent = preset.label;
    button.setAttribute('aria-pressed', 'false');
    button.onclick = () => view(key);
    cameraPresets.append(button);
  }
  size();
  view(new URLSearchParams(location.search).get('view') || 'overview', {immediate: true});

  const V23 = await fetchJSON('./assets-manifest.json?rev=local-v23');
  const A = createArchitecture(P), adapter = createAdapter(P), registry = createAssetRegistry(adapter, report);
  const initialAccessRoads = restoreAccessRoadNodes(L);
  const terrain = createTerrain(scene, P, L), roads = await createRoads(scene, P, L, terrain, adapter, report);
  const circulation = createCampusCirculation(roads, L);
  console.log('[STEP 3] roads created');
  report.terrain = {waterNormalY: terrain.waterNormalY, riverWidth: terrain.riverWidth};

  const layers = Object.fromEntries(['groundcover', 'shrubs', 'canopy', 'parcels', 'footprints', 'labels', 'biomes'].map(k => [k, new T.Group()]));
  for (const g of Object.values(layers)) scene.add(g);
  layers.parcels.visible = layers.footprints.visible = false;
  layers.canopy.visible = layers.shrubs.visible = layers.groundcover.visible = layers.labels.visible = false;
  layers.biomes.visible = true;
  const footprintToggle = document.querySelector('#toggle-footprints');
  if (footprintToggle) {
    footprintToggle.onchange = () => {
      layers.footprints.visible = footprintToggle.checked;
      layers.parcels.visible = footprintToggle.checked;
    };
    layers.footprints.visible = footprintToggle.checked;
    layers.parcels.visible = footprintToggle.checked;
  }

  const clickable = [], allDoors = [], buildingObjects = new Map();
  const skipBuildingPart = o => {
    let cur = o;
    while (cur) {
      if (cur.userData?.windowPane || cur.userData?.windowPanes || cur.userData?.cutawaySlabFloor || cur.userData?.glazedShell || cur.userData?.skipRearShell || cur.userData?.noBatch) return true;
      cur = cur.parent;
    }
    const m = o.material;
    return !!(m?.userData?.nightLamp || m?.userData?.cutawayAboveSlab || m?.userData?.cutawaySlabFloor || (m?.emissiveIntensity > 0));
  };
  let network = null;

  // Chuyển sắc kiểu vẽ tay trên mặt nhà: chân tường sẫm và ấm hơn, lên cao sáng dần (vertex color theo cao độ trong tòa).
  // Cường độ lấy từ campus-palette.json (lighting.faceGradient, 0 = tắt). Vật liệu có texture (biển chữ) giữ nguyên.
  const FACE_GRADIENT = P.lighting.faceGradient ?? 0.24;
  const gradientMaterials = new WeakMap();
  function gradientMaterial(mat) {
    if (!FACE_GRADIENT || mat.map || !mat.isMeshStandardMaterial) return null;
    if (!gradientMaterials.has(mat)) {
      const m = mat.clone();
      m.vertexColors = true;
      // Preserve procedural architectural surface shader (plaster/stone/wood/terracotta/roof/glass) lost on .clone()!
      if (mat.userData?.archSurfaceApplied) {
        m.userData = {...m.userData, archSurfaceApplied: null};
        applyArchSurface(m, mat.userData.archSurfaceApplied);
      }
      paintedWash(m, mat.metalness > 0.05 || mat.userData?.archSurfaceApplied === 'glass');
      gradientMaterials.set(mat, m);
    }
    return gradientMaterials.get(mat);
  }
  // Nét vẽ tay trên mặt nhà (lighting.paintedWash trong campus-palette.json, strength 0 = tắt): mặt đón nắng ngả ấm, mặt khuất nắng ngả lạnh,
  // loang màu tần số thấp theo toạ độ world như nét cọ, và vệt sáng chéo trên kính. Chỉ đổi màu nền (albedo), không đụng tới đèn.
  const WASH = {strength: 1, warmCool: 0.07, blotch: 0.06, glassSheen: 0.14, ...(P.lighting.paintedWash || {})};
  const sunDir = new T.Vector3(...P.lighting.sunPosition).normalize();
  function paintedWash(material, glass) {
    if (!(WASH.strength > 0)) return;
    const k = WASH.strength, f = v => (v * k).toFixed(4);
    const prev = material.onBeforeCompile;
    material.onBeforeCompile = (shader, renderer) => {
      prev?.call(material, shader, renderer);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vWashPos;\nvarying vec3 vWashNormal;')
        .replace('#include <project_vertex>', '#include <project_vertex>\nvWashPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvWashNormal = normalize(mat3(modelMatrix) * objectNormal);');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
          varying vec3 vWashPos;
          varying vec3 vWashNormal;
          float washHash(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
          float washNoise(vec3 p) {
            vec3 i = floor(p), u = fract(p); u = u * u * (3.0 - 2.0 * u);
            return mix(mix(mix(washHash(i), washHash(i + vec3(1, 0, 0)), u.x), mix(washHash(i + vec3(0, 1, 0)), washHash(i + vec3(1, 1, 0)), u.x), u.y),
                       mix(mix(washHash(i + vec3(0, 0, 1)), washHash(i + vec3(1, 0, 1)), u.x), mix(washHash(i + vec3(0, 1, 1)), washHash(i + vec3(1, 1, 1)), u.x), u.y), u.z);
          }`)
        .replace('#include <color_fragment>', `#include <color_fragment>
          {
            vec3 wn = normalize(vWashNormal);
            float lit = dot(wn, vec3(${sunDir.x.toFixed(4)}, ${sunDir.y.toFixed(4)}, ${sunDir.z.toFixed(4)}));
            float side = 1.0 - abs(wn.y);
            vec3 warm = vec3(1.0 + ${f(WASH.warmCool)}, 1.0 + ${f(WASH.warmCool * 0.35)}, 1.0 - ${f(WASH.warmCool * 0.9)});
            vec3 cool = vec3(1.0 - ${f(WASH.warmCool * 1.1)}, 1.0 - ${f(WASH.warmCool * 0.2)}, 1.0 + ${f(WASH.warmCool * 0.9)});
            diffuseColor.rgb *= mix(vec3(1.0), mix(cool, warm, smoothstep(-0.25, 0.45, lit)), 0.35 + 0.65 * side);
            float blotch = washNoise(vWashPos * vec3(0.42, 0.3, 0.42)) * 0.65 + washNoise(vWashPos * 1.15 + 17.0) * 0.35;
            diffuseColor.rgb *= 1.0 + ${f(WASH.blotch)} * (blotch - 0.5) * 2.0;
            // Nét cọ: nhiễu kéo dài theo đường chéo trên mặt đứng, và mảng màu ngả ấm / ngả lạnh đổi chậm theo vị trí
            vec2 sp = vec2(vWashPos.x + vWashPos.z, vWashPos.y);
            float stroke = washNoise(vec3(sp.x * 0.3 + sp.y * 0.45, sp.y * 2.3 - sp.x * 0.85, (vWashPos.x - vWashPos.z) * 0.3));
            float roofStroke = washNoise(vec3((vWashPos.x + vWashPos.z * 0.6) * 0.22, (vWashPos.z - vWashPos.x * 0.6) * 1.4, 3.0));
            diffuseColor.rgb *= 1.0 + ${f(WASH.strokes || 0)} * (mix(roofStroke, stroke, side) - 0.5) * 2.0;
            float hue = washNoise(vWashPos * vec3(0.23, 0.17, 0.23) + 41.0);
            diffuseColor.rgb *= mix(vec3(1.0 - ${f((WASH.tint || 0) * 0.8)}, 1.0, 1.0 + ${f(WASH.tint || 0)}), vec3(1.0 + ${f(WASH.tint || 0)}, 1.0 + ${f((WASH.tint || 0) * 0.3)}, 1.0 - ${f(WASH.tint || 0)}), hue);
            ${glass ? `float streak = sin((vWashPos.x + vWashPos.z) * 0.55 + vWashPos.y * 1.15);
            diffuseColor.rgb += ${f(WASH.glassSheen)} * side * (smoothstep(0.72, 0.95, streak) + 0.5 * smoothstep(0.9, 0.99, sin((vWashPos.x + vWashPos.z) * 0.55 + vWashPos.y * 1.15 + 1.1)));` : ''}
          }`);
    };
    const prevKey = typeof material.customProgramCacheKey === 'function' ? material.customProgramCacheKey() : '';
    material.customProgramCacheKey = () => prevKey + '|painted-wash-' + glass + '-' + JSON.stringify(WASH);
    material.needsUpdate = true;
  }
  function paintFaceGradient(geo, y0, height) {
    const p = geo.attributes.position, c = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) {
      const t = Math.min(1, Math.max(0, (p.getY(i) - y0) / height)), k = FACE_GRADIENT * (1 - t) ** 1.4;
      c[i * 3] = 1 - k * 0.85;
      c[i * 3 + 1] = 1 - k;
      c[i * 3 + 2] = 1 - k * 1.3;
    }
    geo.setAttribute('color', new T.BufferAttribute(c, 3));
  }

  function mergeBuilding(group) {
    group.updateMatrixWorld(true);
    const bounds = new T.Box3().setFromObject(group), boundsH = Math.max(0.01, bounds.max.y - bounds.min.y);
    // Merge flat meshes inside any container (root or toggleKey sub-group) while preserving interactive toggleKey groups.
    const mergeContainer = (container, isRoot) => {
      const buckets = new Map();
      for (const o of [...container.children]) {
        if (o.isGroup) {
          mergeContainer(o, false);
          continue;
        }
        if (!o.isMesh || Array.isArray(o.material) || o.userData.noBatch) continue;
        const geo = o.geometry.clone().applyMatrix4(o.matrix);
        const n = geo.index ? geo.toNonIndexed() : geo;
        if (n !== geo) geo.dispose();
        if (!buckets.has(o.material)) buckets.set(o.material, {geos:[], panes:[], rims:[], count:0});
        const bucket = buckets.get(o.material), count = n.attributes.position.count;
        if (o.userData.windowPane) {
          const {alongX, rows, cols} = o.userData.windowPane;
          const axis = new T.Vector3(alongX ? 1 : 0,0,alongX ? 0 : 1).transformDirection(o.matrix);
          bucket.panes.push({start:bucket.count,count,axis:axis.toArray(),rows,cols});
        }
        if (o.userData.glazedShell) bucket.panes.push({start:bucket.count,count,shell:true,skipRear:!!o.userData.skipRearShell});
        if (o.userData.slabRim != null) bucket.rims.push({start:bucket.count,count,floor:o.userData.slabRim});
        bucket.geos.push(n);
        bucket.count += count;
        container.remove(o);
      }
      for (const [mat, {geos,panes,rims}] of buckets) {
        const g = mergeGeometries(geos, false);
        for (const geom of geos) geom.dispose();
        if (!g) throw Error('Không merge được building');
        const shaded = isRoot ? gradientMaterial(mat) : null;
        if (shaded) paintFaceGradient(g, bounds.min.y, boundsH);
        const m = new T.Mesh(g, shaded || mat);
        if (panes.length) m.userData.windowPanes = panes;
        if (rims.length) m.userData.slabRims = rims;
        m.castShadow = m.receiveShadow = true;
        container.add(m);
      }
    };
    mergeContainer(group, true);
    return group;
  }

  function label(text, x, y, z, width = 10, height = 1.8, parent = layers.labels) {
    const c = document.createElement('canvas');
    c.width = 1024; c.height = 192;
    const ctx = c.getContext('2d');
    ctx.fillStyle = P.colors.brandMoss;
    ctx.font = '600 82px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 512, 96, 1000);
    const tx = new T.CanvasTexture(c);
    tx.colorSpace = T.SRGBColorSpace;
    const m = new T.Mesh(new T.PlaneGeometry(width, height), new T.MeshBasicMaterial({map: tx, transparent: true, depthWrite: false, side: T.DoubleSide}));
    m.position.set(x, y, z);
    parent.add(m);
    return m;
  }

  let cockpitHUD = null;
  let cockpitFrame = null;

  let buildingPanels = null;
  let insideBuilding = null;
  function insideView(b) {
    const view = dataConnector.getBuildingView(b);
    if (!view || view.type !== 'schedule') return view;
    const calendar = buildingPanels.calendar();
    return {...view, calendar, selectedDay: buildingPanels.selectedCalendarDay(calendar).key};
  }
  async function inspector(b) {
    if (cutawayAnimator) {
      insideBuilding = b;
      // Approved interiors get their own left/right panels; other buildings keep the old detail wing.
      const own = buildingPanels && buildingPanels.show(b);
      cutawayAnimator.inspect(b.id, {name: b.name, hostId: b.hostId, view: insideView(b)});
      const root = document.getElementById('cockpit-hud-root');
      if (root) root.style.display = own ? 'none' : 'flex';
      if (cockpitHUD && !own) cockpitHUD.render(b.id);
      if (cockpitFrame) cockpitFrame.setInside(b);
    } else {
      const sel = document.querySelector('#selection');
      if (sel) sel.hidden = false;
      const t = document.querySelector('#selected-title');
      if (t) t.textContent = b.name;
    }
    report.lastPicked = b.id;
    network?.select(b.id);
    sync();
  }
  document.querySelector('#close').onclick = () => document.querySelector('#selection').hidden = true;

  // --- ĐỒNG BỘ CẤU HÌNH TỪ BUILDING STUDIO SANG CAMPUS (VERSION 2 - PART_ID CỐ ĐỊNH) ---
  function getStudioConfig(type) {
    // 100% NGUỒN CHUẨN TỪ FILE JSON RIÊNG BIỆT TRONG THƯ MỤC buildings_config/
    if (staticBuildingConfigs[type] && staticBuildingConfigs[type].version >= 3) {
      return staticBuildingConfigs[type];
    }
    return null;
  }

  function tagBuildingPartsForCampus(group, type) {
    let counter = 0;
    group.traverse(c => {
      if (c.isMesh) {
        c.userData.partId = `${type}_part_${counter++}`;
      }
    });
  }

  function applyStudioConfigToBuilding(group, config) {
    // 1. Phân loại và lọc toggles (Hỗ trợ tất cả các tòa nhà theo dynamic toggleKey)
    if (config.toggles) {
      const toRemove = [];
      group.traverse(c => {
        if (c.userData.toggleKey && config.toggles[c.userData.toggleKey] === false) {
          toRemove.push(c);
        } else if (c.userData.isCanopy && config.toggles.canopy === false) {
          toRemove.push(c);
        } else if (c.userData.isSolar && config.toggles.solar === false) {
          toRemove.push(c);
        } else if (c.userData.isFins && config.toggles.fins === false) {
          toRemove.push(c);
        } else if (c.userData.isLantern && config.toggles.lantern === false) {
          toRemove.push(c);
        } else if (c.userData.isShoulder && config.toggles.shoulder === false) {
          toRemove.push(c);
        }
      });
      toRemove.forEach(c => { if (c.parent) c.parent.remove(c); });
    }

    // 2. Xóa các chi tiết đã bị xóa trong Studio (deletedPartIds)
    if (config.deletedPartIds && Array.isArray(config.deletedPartIds)) {
      const toRemove = [];
      group.traverse(c => {
        if (c.isMesh && config.deletedPartIds.includes(c.userData.partId)) {
          toRemove.push(c);
        }
      });
      toRemove.forEach(c => { if (c.parent) c.parent.remove(c); });
    }

    // 3. Tinh chỉnh scale & position các chi tiết đã sửa trong Studio (modifiedParts)
    if (config.modifiedParts && Array.isArray(config.modifiedParts)) {
      const meshMap = new Map();
      group.traverse(c => {
        if (c.isMesh && c.userData.partId) {
          meshMap.set(c.userData.partId, c);
        }
      });

      config.modifiedParts.forEach(p => {
        if (!p.partId) return;
        const mesh = meshMap.get(p.partId);
        if (mesh && mesh.isMesh) {
          if (p.position) mesh.position.set(p.position.x, p.position.y, p.position.z);
          if (p.scale) mesh.scale.set(p.scale.x, p.scale.y, p.scale.z);
          if (p.rotation) mesh.rotation.set(p.rotation.x, p.rotation.y, p.rotation.z);
          if (p.visible !== undefined) mesh.visible = p.visible;
          mesh.updateMatrix();
        }
      });
      group.updateMatrixWorld(true);
    }

    return group;
  }

  for (const b of L.buildings) {
    let g, bbox, f = null, offsetLot = false;
    const [w, h, d] = (L.grades && L.grades[b.grade]) || [7, 7, 7];
    const isSmallBuilding = ['documents', 'drive', 'google'].includes(b.legacyId) || String(b.id).startsWith('bld:project:');

    if (b.style === 'hq') {
      const studioCfg = getStudioConfig('hq');
      let hqA = A;
      if (studioCfg && studioCfg.colors && (studioCfg.colors.glassColor || studioCfg.colors.accentColor)) {
        const customP = JSON.parse(JSON.stringify(P));
        if (studioCfg.colors.glassColor) customP.colors.referenceGlass = studioCfg.colors.glassColor;
        if (studioCfg.colors.accentColor) customP.colors.brandOrange = studioCfg.colors.accentColor;
        hqA = createArchitecture(customP);
      }
      let rawBuilding = hqA.HQ();
      tagBuildingPartsForCampus(rawBuilding, 'hq');
      if (studioCfg) {
        rawBuilding = applyStudioConfigToBuilding(rawBuilding, studioCfg);
      }

      const src = mergeBuilding(rawBuilding);
      for (const m of src.children) {
        if (m.isMesh) {
          const p = m.geometry.attributes.position;
          for (let i = 0; i < p.count; i++) {
            const y = p.getY(i);
            if (y > 5.55) p.setY(i, 5.55 + (y - 5.55) * 0.86);
          }
          m.geometry.computeVertexNormals();
        }
      }
      f = A.fit(src, b.grade, L.grades);
      g = f.group;
      bbox = f.bbox;
    } else {
      let bldType = null;
      if (b.legacyId === 'telegram') bldType = 'telegram';
      else if (b.legacyId === 'hermes' || b.style === 'research') bldType = 'hermes';
      else if (b.legacyId === 'reserve' || b.style === 'vault') bldType = 'vault';
      else if (b.legacyId === 'bank' || b.style === 'bank') bldType = 'bank';
      else if (b.legacyId === 'supabase') bldType = 'database';
      else if (b.legacyId === 'oracle') bldType = 'oracle';

      let currentA = A;
      let studioCfg = bldType ? getStudioConfig(bldType) : null;
      if (studioCfg && studioCfg.colors && (studioCfg.colors.glassColor || studioCfg.colors.accentColor)) {
        const customP = JSON.parse(JSON.stringify(P));
        if (studioCfg.colors.glassColor) customP.colors.referenceGlass = studioCfg.colors.glassColor;
        if (studioCfg.colors.accentColor) customP.colors.brandOrange = studioCfg.colors.accentColor;
        currentA = createArchitecture(customP);
      }

      let rawBuilding;
      if (b.legacyId === 'telegram') rawBuilding = currentA.telegramTower();
      else if (b.legacyId === 'hermes' || b.style === 'research') rawBuilding = currentA.hermesLab();
      else if (b.legacyId === 'reserve' || b.style === 'vault') rawBuilding = currentA.vaultBuilding();
      else if (b.legacyId === 'bank' || b.style === 'bank') rawBuilding = currentA.bankBuilding();
      else if (b.legacyId === 'supabase') rawBuilding = currentA.databaseBuilding();
      else if (b.legacyId === 'oracle') rawBuilding = currentA.oracleCloudBuilding();
      else if (b.legacyId === 'ai' || b.style === 'office') rawBuilding = currentA.officeBuilding();
      // Các tòa nhỏ (tài liệu, drive, google, tòa dự án) dựng bằng code theo ảnh tham chiếu thay cho model GLB mặt phẳng
      else if (isSmallBuilding) rawBuilding = currentA.smallCampusBuilding(b.legacyId);
      else rawBuilding = await registry.building(V23.bindings[b.legacyId], currentA);

      if (bldType) {
        tagBuildingPartsForCampus(rawBuilding, bldType);
        if (studioCfg) {
          rawBuilding = applyStudioConfigToBuilding(rawBuilding, studioCfg);
        }
      }

      // Tòa nhỏ dựng bằng code nằm gọn trong mặt bằng của model cũ, nên khe hở và khoảng lùi giữa các tòa không đổi
      // Vài tòa có lô được nới rộng tại chỗ cho cánh nhà chữ L (plot.front != null): khối đế vẫn đứng đúng vị trí topology và mép trước
      // của lô ở chỗ cũ, nên lô chỉ nới về phía cánh và ra sau; vị trí và id trong topology giữ nguyên.
      if (b.legacyId === 'reserve' || b.style === 'vault') {
        // Sunken underground stairwell entrance: preserve exact ground-level y=0 pivot (stairs descend to y=-2.0m below grass)
        g = rawBuilding;
        bbox = [4.2, 2.5, 6.8];
      } else {
        const plot = isSmallBuilding ? currentA.smallBuildingPlot(b.legacyId) : null;
        const merged = mergeBuilding(rawBuilding);
        const coreX = plot && plot.front !== null ? new T.Box3().setFromObject(merged).getCenter(new T.Vector3()).x : 0;
        f = A.fit(merged, b.grade, plot ? {[b.grade]: [plot.size[0], plot.size[1] || L.grades[b.grade][1], plot.size[2]]} : L.grades);
        if (plot && plot.front !== null) {
          const dz = (plot.front - f.bbox[2] / 2) / f.scale;
          for (const child of f.group.children) {
            child.position.x += coreX;
            child.position.z += dz;
          }
          offsetLot = true;
        }
        g = f.group;
        bbox = f.bbox;
      }
    }
    // Snap Y theo cao độ thực tế của địa hình terrain (P5)
    const groundY = terrain.height(b.position[0], b.position[2]);
    // Giữ nguyên cao độ thiết kế cho HQ (Y=6.8) và lối xuống hầm Kho Dự Trữ (Y=4.0 ngang mặt cỏ phẳng xung quanh)
    const finalY = (b.style === 'hq' || b.legacyId === 'reserve' || b.style === 'vault') ? b.position[1] : groundY;
    b.position[1] = finalY;

    g.position.set(b.position[0], finalY, b.position[2]);
    // Tòa nhỏ dựng bằng code có mặt tiền (+Z cục bộ): xoay mặt tiền về phía cửa khai trong topology (doorXZ) khi topology chưa cho rotationY.
    let rotY = b.rotationY;
    if (rotY === undefined && isSmallBuilding && b.doorXZ) {
      const dx = b.doorXZ[0] - b.position[0], dz = b.doorXZ[1] - b.position[2];
      if (Math.abs(dx) > Math.abs(dz)) rotY = dx > 0 ? Math.PI / 2 : -Math.PI / 2;
      else if (dz < 0) rotY = Math.PI;
    }
    if (rotY !== undefined) g.rotation.y = rotY;
    g.userData.binding = b;
    g.userData.buildingId = b.id;
    g.userData.isBuildingRoot = true;
    g.name = 'building_' + b.id;
    batchStaticGroup(g, {skip: skipBuildingPart});
    g.traverse(c => {
      c.userData.buildingId = b.id;
      c.userData.isBuildingPart = true;
    });
    scene.add(g);
    g.updateMatrixWorld(true);
    clickable.push(g);
    console.log('[STEP 4] building placed:', b.id);
    buildingObjects.set(b.id, g);

    const socket = g.getObjectByName('entry-socket'), door = socket.getWorldPosition(new T.Vector3());
    allDoors.push({id: b.id, x: door.x, z: door.z});

    // Khung định vị phẳng sát mặt đất (Flat Ground Outlines - Không dùng Box3Helper 3D)
    // Lô lệch tâm (tòa có cánh chữ L): lô thật ghi trong hệ tọa độ cục bộ của tòa (chưa xoay), để khung và kiểm tra va chạm của Studio
    // đi theo khi tòa bị dời hoặc xoay.
    let lot = null;
    if (offsetLot) {
      const rotation = g.rotation.y, box = new T.Box3();
      g.rotation.y = 0;
      g.updateMatrixWorld(true);
      box.setFromObject(g);
      lot = g.userData.lot = {x: (box.min.x + box.max.x) / 2 - g.position.x, z: (box.min.z + box.max.z) / 2 - g.position.z, w: box.max.x - box.min.x, d: box.max.z - box.min.z};
      g.rotation.y = rotation;
      g.updateMatrixWorld(true);
      box.setFromObject(g);
      // Cây và tiểu cảnh tự động (urban-planning-engine) tránh lô thật này; chỉ là dữ liệu lúc chạy, không ghi vào physical-topology.json
      (L.builtLots ||= {})[b.id] = {minX: box.min.x, maxX: box.max.x, minZ: box.min.z, maxZ: box.max.z};
    }
    const fpGeo = new T.EdgesGeometry(new T.PlaneGeometry(lot ? lot.w : bbox[0], lot ? lot.d : bbox[2]));
    if (lot) fpGeo.translate(lot.x, -lot.z, 0);
    const footprint = new T.LineSegments(fpGeo, new T.LineBasicMaterial({color: P.colors.brandOrange, transparent: true, opacity: 0.85}));
    footprint.rotation.x = -Math.PI / 2;
    if (lot) footprint.rotation.z = g.rotation.y;
    footprint.position.set(b.position[0], b.position[1] + 0.04, b.position[2]);
    footprint.userData.buildingId = b.id;
    footprint.userData.isFootprint = true;
    g.userData.footprint = footprint;
    layers.footprints.add(footprint);

    const pcGeo = new T.EdgesGeometry(new T.PlaneGeometry(w + 2, d + 2));
    const parcel = new T.LineSegments(pcGeo, new T.LineBasicMaterial({color: 0x5588aa, transparent: true, opacity: 0.5}));
    parcel.rotation.x = -Math.PI / 2;
    parcel.position.set(b.position[0], b.position[1] + 0.03, b.position[2]);
    layers.parcels.add(parcel);

    // Door connector leading to the pedestrian path
    let doorPoints;
    if (b.doorTargetXZ) {
      doorPoints = [[door.x, door.z], b.doorTargetXZ];
    } else {
      const targetZ = L.doorTargetZ ? L.doorTargetZ[b.department] : door.z;
      doorPoints = [[door.x, door.z], [door.x, targetZ !== undefined ? targetZ : door.z]];
    }
    roads.walk('door:' + b.id, doorPoints);

    if (b.legacyId !== 'hq') {
      const lbl = label(b.name, door.x, b.position[1] + 1.2, door.z + 0.10, Math.min(6, b.name.length * 0.27), 0.55, layers.labels);
      if (rotY !== undefined) lbl.rotation.y = rotY;
    }
    const btn = document.createElement('button');
    btn.textContent = b.name;
    btn.onclick = () => inspector(b);
    document.querySelector('#building-nav').append(btn);

    report.buildings.push({
      id: b.id,
      legacyId: b.legacyId,
      name: b.name,
      department: b.department,
      kind: b.kind,
      projectId: b.projectId || null,
      status: b.status || null,
      grade: b.grade,
      position: b.position,
      bbox: bbox,
      uniformScale: f ? f.scale : 1,
      normalizedMinY: f ? f.minY : 0,
      front: '+Z',
      door: door.toArray(),
      doorConnected: true,
      style: b.style,
      level: b.level || null
    });
  }

  function districtLabel(name, x, z, parent = layers.labels) {
    const c = document.createElement('canvas');
    c.width = 1024; c.height = 256;
    const ctx = c.getContext('2d');
    
    // 1. Nền capsule pill mờ màu xanh rừng trầm bán trong suốt (tinh tế, không quá lộ)
    const padX = 64, padY = 36;
    const pillW = 1024 - padX * 2;
    const pillH = 256 - padY * 2;
    const rad = pillH / 2;
    
    ctx.beginPath();
    if (typeof ctx.roundRect === 'function') {
      ctx.roundRect(padX, padY, pillW, pillH, rad);
    } else {
      ctx.rect(padX, padY, pillW, pillH);
    }
    ctx.fillStyle = 'rgba(16, 36, 26, 0.50)'; // Trầm dịu, hài hòa với thảm cỏ
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)'; // Viền trắng mờ mảnh
    ctx.stroke();

    // 2. Chữ màu trắng tinh khôi, có bóng đổ nổi khối nhẹ nhàng
    ctx.shadowColor = 'rgba(0, 0, 0, 0.65)';
    ctx.shadowBlur = 12;
    ctx.shadowOffsetY = 4;
    ctx.fillStyle = '#FFFFFF';
    ctx.font = 'bold 84px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(name, 512, 128);

    const tx = new T.CanvasTexture(c);
    tx.colorSpace = T.SRGBColorSpace;
    
    const w = 17, h = 4.25;
    const geo = new T.PlaneGeometry(w, h);
    const mat = new T.MeshBasicMaterial({
      map: tx,
      transparent: true,
      depthWrite: false,
      side: T.DoubleSide
    });
    const m = new T.Mesh(geo, mat);
    
    // Nổi cao hơn mặt đất 0.42m để không bao giờ bị chìm dưới cỏ, không z-fighting
    const groundY = terrain.height(x, z);
    m.position.set(x, groundY + 0.42, z);
    
    // Nghiêng nhẹ góc 65 độ đón tầm nhìn camera isometric từ trên xuống
    m.rotation.x = -Math.PI * 0.36;
    
    parent.add(m);
    return m;
  }

  // =============================================================
  // DYNAMIC BIOME CLUSTERS (ÔM SÁT ĐỊA HÌNH 100% - TERRAIN CONFORMING)
  // BÌNH THƯỜNG ẨN HOÀN TOÀN 100% (ZERO CLUTTER)
  // CHỈ KHI RÊ CHUỘT (HOVER) VÀO MỚI SMOOTH FADE-IN & ILLUMINATE
  // =============================================================
  const biomeControllers = [];
  const biomeColors = {
    administration: 0x6366f1, // Indigo / Hành chính
    finance: 0x10b981,        // Emerald / Tài chính
    internal: 0xf59e0b,       // Amber / Dự án nội bộ
    it: 0x00f0ff              // Cyan Neon / Khu IT Lab
  };

  function isInsideRoundedRect(x, z, cx, cz, hw, hd, r) {
    const dx = Math.abs(x - cx) - (hw - r);
    const dz = Math.abs(z - cz) - (hd - r);
    if (dx <= 0 && dz <= 0) return true;
    if (dx > 0 && dz > 0) return (dx * dx + dz * dz) <= (r * r);
    if (dx > 0) return dx <= r;
    if (dz > 0) return dz <= r;
    return false;
  }

  function buildTerrainConformingBiomeGeometry(minX, maxX, minZ, maxZ, r, terrainFn, yOffset = 0.045) {
    const cx = (minX + maxX) / 2;
    const cz = (minZ + maxZ) / 2;
    const hw = (maxX - minX) / 2;
    const hd = (maxZ - minZ) / 2;
    const rad = Math.min(r, hw * 0.45, hd * 0.45);
    const step = 0.75;
    const nx = Math.ceil((maxX - minX) / step);
    const nz = Math.ceil((maxZ - minZ) / step);
    const dx = (maxX - minX) / nx;
    const dz = (maxZ - minZ) / nz;

    const positions = [];
    const uvs = [];

    for (let i = 0; i < nx; i++) {
      for (let j = 0; j < nz; j++) {
        const x0 = minX + i * dx, x1 = x0 + dx;
        const z0 = minZ + j * dz, z1 = z0 + dz;
        const c00 = isInsideRoundedRect(x0, z0, cx, cz, hw, hd, rad);
        const c10 = isInsideRoundedRect(x1, z0, cx, cz, hw, hd, rad);
        const c01 = isInsideRoundedRect(x0, z1, cx, cz, hw, hd, rad);
        const c11 = isInsideRoundedRect(x1, z1, cx, cz, hw, hd, rad);

        const y00 = terrainFn(x0, z0) + yOffset;
        const y10 = terrainFn(x1, z0) + yOffset;
        const y01 = terrainFn(x0, z1) + yOffset;
        const y11 = terrainFn(x1, z1) + yOffset;

        // Tri 1: (0,0) -> (1,0) -> (0,1)
        if (c00 && c10 && c01) {
          positions.push(x0, y00, z0,  x1, y10, z0,  x0, y01, z1);
          uvs.push((x0 - minX) / (hw * 2), (z0 - minZ) / (hd * 2),
                   (x1 - minX) / (hw * 2), (z0 - minZ) / (hd * 2),
                   (x0 - minX) / (hw * 2), (z1 - minZ) / (hd * 2));
        }
        // Tri 2: (1,0) -> (1,1) -> (0,1)
        if (c10 && c11 && c01) {
          positions.push(x1, y10, z0,  x1, y11, z1,  x0, y01, z1);
          uvs.push((x1 - minX) / (hw * 2), (z0 - minZ) / (hd * 2),
                   (x1 - minX) / (hw * 2), (z1 - minZ) / (hd * 2),
                   (x0 - minX) / (hw * 2), (z1 - minZ) / (hd * 2));
        }
      }
    }

    const geo = new T.BufferGeometry();
    geo.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new T.Float32BufferAttribute(uvs, 2));
    geo.computeVertexNormals();
    return geo;
  }

  function buildTerrainConformingOutlineGeometry(minX, maxX, minZ, maxZ, r, terrainFn, yOffset = 0.065) {
    const cx = (minX + maxX) / 2;
    const cz = (minZ + maxZ) / 2;
    const hw = (maxX - minX) / 2;
    const hd = (maxZ - minZ) / 2;
    const rad = Math.min(r, hw * 0.45, hd * 0.45);
    const pts = [];

    function addArc(ox, oz, startAngle, endAngle, steps = 14) {
      for (let i = 0; i <= steps; i++) {
        const theta = startAngle + (endAngle - startAngle) * (i / steps);
        const x = ox + rad * Math.cos(theta);
        const z = oz + rad * Math.sin(theta);
        pts.push(new T.Vector3(x, terrainFn(x, z) + yOffset, z));
      }
    }

    addArc(cx + hw - rad, cz - hd + rad, -Math.PI / 2, 0);
    addArc(cx + hw - rad, cz + hd - rad, 0, Math.PI / 2);
    addArc(cx - hw + rad, cz + hd - rad, Math.PI / 2, Math.PI);
    addArc(cx - hw + rad, cz - hd + rad, Math.PI, Math.PI * 1.5);

    return new T.BufferGeometry().setFromPoints(pts);
  }

  function rebuildBiomes() {
    while (layers.biomes.children.length > 0) {
      const o = layers.biomes.children.pop();
      if (o.geometry) o.geometry.dispose();
      if (o.material) o.material.dispose();
    }
    biomeControllers.length = 0;

    const terrainFn = (x, z) => (terrain.surfaceHeight ? terrain.surfaceHeight(x, z) : terrain.height(x, z));

    for (const d of L.departments) {
      const blds = L.buildings.filter(b => b.department === d.id);
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;

      if (blds.length > 0) {
        for (const b of blds) {
          const g = (L.grades && L.grades[b.grade]) || [10, 5, 8];
          const hw = g[0] / 2, hd = g[2] / 2;
          minX = Math.min(minX, b.position[0] - hw);
          maxX = Math.max(maxX, b.position[0] + hw);
          minZ = Math.min(minZ, b.position[2] - hd);
          maxZ = Math.max(maxZ, b.position[2] + hd);
        }
      } else if (d.labelXZ) {
        minX = d.labelXZ[0] - 8; maxX = d.labelXZ[0] + 8;
        minZ = d.labelXZ[1] - 8; maxZ = d.labelXZ[1] + 8;
      }

      // Khoảng lùi kiến trúc
      const pad = 5.2;
      minX -= pad; maxX += pad;
      minZ -= pad; maxZ += pad;

      const cx = (minX + maxX) / 2;
      const cz = (minZ + maxZ) / 2;
      const hd = (maxZ - minZ) / 2;
      const depColor = biomeColors[d.id] || 0x569577;

      // 1. Mặt phẳng thảm màu ôm sát địa hình (Draping Mesh)
      const fillGeo = buildTerrainConformingBiomeGeometry(minX, maxX, minZ, maxZ, 6.0, terrainFn, 0.045);
      const fillMat = new T.MeshBasicMaterial({
        color: depColor,
        transparent: true,
        opacity: 0.0, // Ẩn hoàn toàn khi không hover
        depthWrite: false,
        side: T.DoubleSide
      });
      const fillMesh = new T.Mesh(fillGeo, fillMat);
      fillMesh.userData.departmentId = d.id;
      fillMesh.userData.isBiome = true;
      layers.biomes.add(fillMesh);

      // 2. Đường viền ranh giới ôm sát địa hình (Draping Outline)
      const borderGeo = buildTerrainConformingOutlineGeometry(minX, maxX, minZ, maxZ, 6.0, terrainFn, 0.065);
      const borderMat = new T.LineBasicMaterial({
        color: depColor,
        transparent: true,
        opacity: 0.0, // Ẩn hoàn toàn khi không hover
        depthTest: false
      });
      const borderMesh = new T.LineLoop(borderGeo, borderMat);
      borderMesh.visible = false;
      layers.biomes.add(borderMesh);

      // 3. Nhãn tên phân khu (District Label)
      const labelZ = cz - hd - 2.8;
      const labelMesh = districtLabel(d.name, cx, labelZ, layers.biomes);
      if (labelMesh && labelMesh.material) {
        labelMesh.material.transparent = true;
        labelMesh.material.opacity = 0.0;
        labelMesh.visible = false;
        labelMesh.scale.set(0.85, 0.85, 0.85);
      }

      biomeControllers.push({
        id: d.id,
        name: d.name,
        mesh: fillMesh,
        border: borderMesh,
        label: labelMesh,
        currentOpacity: 0.0,
        targetOpacity: 0.0,
        currentScale: 0.85,
        targetScale: 0.85
      });
    }
  }

  rebuildBiomes();

  // Campus department biome hover disabled per design request (Khu IT, Tài chính, Hành chính, Internal).

  function updateBiomeAnimations() {
    let animating = false;
    for (const b of biomeControllers) {
      if (Math.abs(b.targetOpacity - b.currentOpacity) > 0.002 || Math.abs(b.targetScale - b.currentScale) > 0.002) animating = true;
      b.currentOpacity += (b.targetOpacity - b.currentOpacity) * 0.14;
      b.currentScale += (b.targetScale - b.currentScale) * 0.14;

      const isVisible = layers.biomes.visible && (b.currentOpacity > 0.005);

      if (b.mesh && b.mesh.material) {
        b.mesh.material.opacity = b.currentOpacity * 0.24; // 0.0 khi unhover, 0.24 khi hover
      }
      if (b.border && b.border.material) {
        b.border.visible = isVisible;
        b.border.material.opacity = b.currentOpacity * 0.90; // 0.0 khi unhover, 0.90 khi hover
      }
      if (b.label && b.label.material) {
        b.label.visible = isVisible;
        b.label.material.opacity = b.currentOpacity;
        b.label.scale.set(b.currentScale, b.currentScale, 1);
      }
    }
    return animating;
  }

  // Calendar Glass Dome Pavilion (Lịch Làm Việc) — placed at Google Cloud's former slot [28, 3.8, 18.05]
  const [sx, , sz] = L.schedule.position;
  const sy = terrain.height(sx, sz);
  const sg = A.scheduleKiosk();
  sg.name = 'schedule-kiosk';
  sg.position.set(sx, sy, sz);
  sg.userData.binding = {...L.schedule, department: 'it'};
  sg.userData.buildingId = L.schedule.id;
  sg.userData.isBuildingRoot = true;
  batchStaticGroup(sg, {skip: skipBuildingPart});
  sg.traverse(c => {
    c.userData.buildingId = L.schedule.id;
    c.userData.isBuildingPart = true;
  });
  scene.add(sg);
  clickable.push(sg);
  buildingObjects.set(L.schedule.id, sg);
  report.schedule = {...L.schedule, groundY: sy};
  const schedBtn = document.createElement('button');
  schedBtn.textContent = 'Lịch làm việc';
  schedBtn.onclick = () => inspector(sg.userData.binding);
  document.querySelector('#building-nav').append(schedBtn);

  const landscape = await createLandscape(scene, P, L, terrain, roads.paths, adapter, layers, report, registry, V23, circulation);
  console.log('[STEP 5] landscape created');
  await Promise.all([
    createEcosystemDesign(scene, P, L, terrain, roads, registry, layers, report, A),
    createLandscapePolish(scene, P, L, terrain, roads, registry, layers, report, A),
    createHQGardens(scene, terrain, roads, L, report),
    createModularRoadSystem(scene, terrain, roads)
  ]);
  console.log('[STEP 6] ecosystem, polish, HQ gardens & modular roads created in parallel');
  const cozyNature = createCozyNature(scene, terrain, L, circulation);
  const campusGreenery = await createCampusGreenery(scene, L, terrain, roads, landscape, report, circulation, registry);
  document.querySelectorAll('[data-layer]').forEach(el => {
    const key = el.dataset.layer;
    const layer = key === 'canopy' || key === 'shrubs' ? campusGreenery[key] : layers[key];
    if (layer) el.onchange = () => { layer.visible = el.checked; };
  });
  console.log('[STEP 6.5] HQ gardens & cozy nature created');
  scene.traverse(o => {
    if (o.name === 'hq-arrival-stair-terrace' || o.parent?.name === 'hq-arrival-stair-terrace') {
      o.visible = false;
      o.parent?.remove(o);
    }
  });

  // Khu nhà mẫu (District Showcase) đã được gỡ bỏ theo yêu cầu sếp

  dataConnector.setSystemGraph(sysGraph);
  const groundDebug = createGroundDebug(scene,terrain,roads,buildingObjects,report);
  const router = createPedestrianRouter(roads.paths, L.buildings, terrain.surfaceHeight);
  console.log('[STEP 7] router created');
  report.pedestrianRoutes = [...opGraph.edges, ...sysGraph.edges].map(e => ({...router.route(e.source, e.target), relationId: e.id, type: e.type}));
  network = createNetwork(scene, P, L, buildingObjects, opGraph, sysGraph, report, sync, router);
  console.log('[STEP 8] network created');
  const editor = await createCampusEditor({ scene, camera, renderer, controls, terrain, L, P, buildingObjects, clickable, roads, report, sync, views, viewFn: view, registry, layers, router, network, onWalkwaysRebuilt: circulation.syncCampusWalks, nativeGreenerySources: campusGreenery.assetSources });
  window.__campusEditor = editor;
  console.log('[STEP 9] campus editor created');

  // P1: Run Spatial Lint
  const spatialLintResult = runSpatialLint(report.buildings, roads, terrain, buildingObjects, scene);
  report.spatialLint = spatialLintResult;

  // --- AAA URBAN PLANNING ENFORCEMENT (1 lần dựng xong + 1 lần chốt sau backdrop, bỏ 4 lần setTimeout gây giật) ---
  const urbanEngine = createUrbanPlanningEngine(L, terrain);
  urbanEngine.enforceUrbanSpatialClearance(scene);
  window.__urbanEngine = urbanEngine;

  // Client districts around the ring road: land from the topology, clients and projects from the data (đã nạp song song).
  const clientDistricts = createClientDistricts({scene, terrain, L, dataConnector, buildingObjects, clickable, initialAccessRoads, circulation});
  const worldBackdrop = createWorldBackdrop({scene, terrain, camera, controls, circulation});
  clientDistricts.clearLand();
  urbanEngine.enforceUrbanSpatialClearance(scene);
  markShadowsDirty();
  window.__clientDistricts = clientDistricts;
  const clientMapLabels = createClientMapLabels({
    camera,
    canvas: renderer.domElement,
    getDistricts: () => clientDistricts.districts,
    onSelectDistrict: d => cockpitFrame?.onEnterDistrict?.(d),
    getExtraMarkers: () => [
      {
        id: 'marker:hq',
        label: 'AN PHIM HQ',
        center: [0, 14, 0],
        kind: 'hq',
        onClick: () => cockpitFrame?.onOverview?.()
      },
      {
        id: 'marker:hollywood',
        label: 'GÓC NHÌN HOLLYWOOD',
        center: [42, (terrain?.height?.(42, 336) ?? 32) + 10, 336],
        kind: 'hollywood',
        onClick: () => cockpitFrame?.onViewpoint?.()
      }
    ]
  });
  // Where a district's gate road or a branch road leaves the ring, the ring opens its curb and sidewalk and gets
  // its junction markings; the district draws its own road, so its lines are left to it.
  const syncDistrictRoads = () => {
    const plan = districtPlan(L);
    if (!plan) return;
    roads.districtStreetSpines = clientDistricts.streetSpines;
    const inUse = new Set(clientDistricts.districts.filter(d => d.client).map(d => d.id));
    const gates = plan.slots.filter(s => s.ringXZ && inUse.has(s.id)), half = plan.template.roadWidth / 2;
    roads.crossingRoads = [
      ...gates.map(s => ({points: [s.ringXZ, s.gateXZ], halfW: half})),
      ...(plan.accessRoads || []).map(r => ({points: accessRoadAlignment(r).points, halfW: r.width / 2}))
    ];
    const districtDef = (id, pts, halfW) => ({
      id, districtGate: true, markings: false, roundReturns: true, halfW, signature: JSON.stringify(pts), curve: districtRoadCurve(pts),
      yAt: (x, z) => Math.max(terrain.height(x, z), terrain.world?.deck?.(x, z) ?? -Infinity) + 0.15
    });
    roads.extraRoadDefs = (roads.extraRoadDefs || []).filter(d => !d.districtGate).concat(
      gates.map(s => districtDef('road:district-gate:' + s.id, [s.ringXZ, s.gateXZ], half)),
      (plan.accessRoads || []).map(r => ({...districtDef(r.id, r.points, r.width / 2), curve: accessRoadAlignment(r).curve}))
    );
    roads.syncRoadNetwork?.();
  };
  clientDistricts.onAccessRoadsRebuilt = () => {
    syncDistrictRoads();
    markShadowsDirty();
  };
  syncDistrictRoads();
  cutawayAnimator = new CutawayAnimator(scene, camera, controls, buildingObjects, setSpan, () => span, director);
  window.__cutawayAnimator = cutawayAnimator;
  window.__inspector = inspector;
  function exitInspect(options) {
    if (cutawayAnimator) cutawayAnimator.exit(options);
    const root = document.getElementById('cockpit-hud-root');
    if (root) root.style.display = 'none';
    if (cockpitFrame) cockpitFrame.setInside(null);
    if (buildingPanels) buildingPanels.hide();
    insideBuilding = null;
  }

  cockpitHUD = new CockpitHUD(
    dataConnector,
    (jumpId) => {
      const b = L.buildings.find(item => item.id === jumpId);
      if (b) inspector(b);
    },
    exitInspect
  );

  // Marketing has an approved interior but no building on the campus yet (its position waits for
  // approval), so its room opens inside the AI Team building until the topology gets one.
  const marketingHost = L.buildings.find(b => b.id === 'bld:facility:ai');
  const marketingRoom = marketingHost && !L.buildings.some(b => b.id === 'bld:facility:marketing')
    ? [{...marketingHost, id: 'bld:facility:marketing', legacyId: 'marketing', name: 'Marketing', hostId: marketingHost.id}]
    : [];

  // A data refresh or the money switch rebuilds the room in place and re-renders its panels.
  function refreshInside() {
    if (!insideBuilding || !cutawayAnimator.isInspecting) return;
    const view = insideView(insideBuilding) || {type: null, id: insideBuilding.id, title: insideBuilding.name, connected: false, agents: []};
    cutawayAnimator.buildInterior(view, view.selectedDay);
    if (buildingPanels) buildingPanels.render();
  }
  dataConnector.subscribe(refreshInside);

  // Day and night: sky, sun and sky light, lamps and windows (day-night.js); switched from the cockpit frame
  const dayNight = createDayNight({
    scene, sun, hemi, palette: P, groundHeight: terrain.height, windowGlow: nightWindowGlow, skyDomeUniforms,
    onChange: () => { report.dayNight = dayNight.mode; cockpitFrame?.renderDayNight(); window.requestRender?.(); sync(); }
  });
  report.dayNight = dayNight.mode;
  window.__dayNight = dayNight;

  const campusAudio = createCampusAudio();
  window.__campusAudio = campusAudio;

  const anchorCache = new Map();
  const anchorProj = new T.Vector3();
  const anchorBox = new T.Box3();
  function projectBuildingAnchor(target) {
    let pt = null;
    if (target && typeof target === 'object' && Array.isArray(target.worldPos)) {
      pt = anchorProj.set(...target.worldPos);
    } else {
      const buildingId = typeof target === 'string' ? target : target?.id;
      const obj = buildingObjects.get(buildingId);
      if (!obj || !obj.visible) return null;
      let cached = anchorCache.get(buildingId);
      if (!cached) {
        obj.updateWorldMatrix(true, true);
        anchorBox.setFromObject(obj);
        if (!isFinite(anchorBox.max.y)) return null;
        cached = new T.Vector3(
          (anchorBox.min.x + anchorBox.max.x) / 2,
          anchorBox.max.y + 0.9,
          (anchorBox.min.z + anchorBox.max.z) / 2
        );
        anchorCache.set(buildingId, cached);
      }
      pt = anchorProj.copy(cached);
    }
    pt.project(camera);
    if (pt.z < -1 || pt.z > 1) return {x: 0, y: 0, visible: false};
    const rect = renderer.domElement.getBoundingClientRect();
    return {
      x: rect.left + (pt.x * 0.5 + 0.5) * rect.width,
      y: rect.top + (-pt.y * 0.5 + 0.5) * rect.height,
      visible: true
    };
  }

  // Campus-view frame: resource bar, missions, world-anchored building card, quick jump
  const frameBuildings = () => [...L.buildings, {...L.schedule, kind: 'facility'}, ...marketingRoom, ...clientDistricts.buildings];
  clientDistricts.onChange = () => { anchorCache.clear(); cockpitFrame.setBuildings(frameBuildings()); syncDistrictRoads(); markShadowsDirty(); };
  let playerController = null;
  const overlookExplorer = createOverlookExplorer({scene, terrain});
  overlookExplorer.clearOverlappingTrees();
  window.__overlookExplorer = overlookExplorer;
  const buildAnimator = createBuildAnimator({
    scene,
    audio: campusAudio,
    onProgress: info => cockpitFrame?.showBuildProgress?.(info),
    onShadowDirty: markShadowsDirty
  });
  window.__buildAnimator = buildAnimator;
  cockpitFrame = new CockpitFrame({
    dataConnector,
    buildings: frameBuildings(),
    onMoneyToggle: () => refreshInside(),
    dayNight,
    audio: campusAudio,
    projectAnchor: projectBuildingAnchor,
    onCreateProject: async info => {
      const created = await dataConnector.addProject(info);
      if (created) {
        const target = clientDistricts.getProjectBuildTarget?.(created.id);
        if (target?.group) {
          buildAnimator.animateProject({
            ...target,
            stateOverlayName: 'state:' + target.binding.id,
            label: created.name,
            duration: 8.0,
            onComplete: () => {
              markShadowsDirty();
              window.requestRender?.();
            }
          });
          const [px, py, pz] = target.binding.position;
          director.flyTo({target: [px, py + 2.5, pz], position: [px + 26, py + 28, pz + 32], span: 28});
        } else {
          campusAudio.playChime();
        }
        markShadowsDirty();
        window.requestRender?.();
      }
    },
    onCreateClient: async info => {
      const created = await dataConnector.addClient(info);
      if (created) {
        const target = clientDistricts.getDistrictBuildTarget?.(created.slotId || info.slotId || created.id);
        if (target?.group) {
          buildAnimator.animateDistrict({
            ...target,
            label: created.name,
            duration: 15.0,
            onComplete: () => { markShadowsDirty(); window.requestRender?.(); }
          });
          const [cx, cz] = target.frame.center;
          const cy = target.frame.y;
          director.flyTo({target: [cx, cy + 1, cz], position: [cx + 58, cy + 72, cz + 78], span: Math.max(target.frame.depth, 60) * 1.05});
        } else {
          campusAudio.playChime();
        }
        markShadowsDirty();
        window.requestRender?.();
      }
    },
    onEnterBuilding: b => { campusAudio.playCutaway(true); inspector(buildingObjects.get(b.id)?.userData.binding || b); },
    getDistricts: () => clientDistricts.districts,
    onEnterDistrict: d => {
      campusAudio.playChime();
      overlookExplorer?.setVisible?.(false);
      playerController?.hideLobby?.();
      if (cutawayAnimator.isInspecting) exitInspect();
      const customViews = {
        'district:N1': {target: [-28.9, 52.4, -226.6], position: [-6.2, 108.8, -95.2], span: 94.5},
        'district:W1': {target: [234.6, 21.2, -1.5], position: [314, 79, 59.9], span: 83.4},
        'district:E1': {target: [-122.2, 9.1, -9.5], position: [-150.5, 75.4, 116], span: 69.5},
        'district:W3': {target: [-172.6, 24.6, -137.1], position: [-5.5, 78.4, -68], span: 66}
      };
      if (customViews[d.id]) {
        director.flyTo(customViews[d.id]);
        return;
      }
      const [x, y, z] = d.center;
      // A higher view keeps the snow valley's summit lodge from hiding its road and lots.
      const [dx, dy, dz] = d.id === 'district:W3' ? [25, 170, 80] : [70, 86, 94];
      director.flyTo({target: [x, y + 1, z], position: [x + dx, y + dy, z + dz], span: Math.max(d.depth, 60) * 1.05});
    },
    onOverview: () => {
      overlookExplorer?.setVisible?.(false);
      playerController?.hideLobby?.();
      if (cutawayAnimator.isInspecting) { campusAudio.playCutaway(false); exitInspect(); }
      else { campusAudio.playClick(); view('overview'); }
    },
    onViewpoint: () => {
      campusAudio.playChime();
      if (cutawayAnimator.isInspecting) exitInspect();
      overlookExplorer?.setVisible?.(true);
      director.flyTo(overlookExplorer.viewpoint);
      playerController?.showLobby?.();
    },
    onPinView: () => {
      campusAudio.playClick();
      const r = v => Math.round(v * 10) / 10;
      const viewData = {
        target: [r(controls.target.x), r(controls.target.y), r(controls.target.z)],
        position: [r(camera.position.x), r(camera.position.y), r(camera.position.z)],
        span: r(span)
      };
      const snippet = `target: [${viewData.target.join(', ')}], position: [${viewData.position.join(', ')}], span: ${viewData.span}`;
      try { localStorage.setItem('anphim_pinned_viewpoint', JSON.stringify(viewData)); } catch {}
      navigator.clipboard?.writeText(snippet).catch(() => {});
      console.info('[CameraView]', snippet);
      let toast = document.getElementById('anphim-pin-toast');
      if (!toast) {
        toast = document.createElement('div');
        toast.id = 'anphim-pin-toast';
        toast.style.cssText = 'position:fixed;bottom:76px;left:14px;z-index:9999;background:rgba(15,20,28,.92);color:#eef3f8;border:1px solid rgba(255,184,77,.45);border-radius:12px;padding:10px 14px;font:12px/1.45 ui-monospace,Consolas,monospace;box-shadow:0 8px 24px rgba(0,0,0,.35);backdrop-filter:blur(10px);max-width:520px;';
        document.body.appendChild(toast);
      }
      toast.innerHTML = `<div style="color:#ffb84d;font-weight:700;margin-bottom:4px">📍 Đã đánh dấu & copy tọa độ góc nhìn:</div><div style="user-select:all">${snippet}</div>`;
      toast.style.display = 'block';
      clearTimeout(toast._t);
      toast._t = setTimeout(() => { toast.style.display = 'none'; }, 7000);
      return viewData;
    }
  });
  window.getCameraView = () => cockpitFrame.onPinView?.();
  window.addEventListener('keydown', e => {
    const tag = document.activeElement?.tagName?.toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
    if (!e.ctrlKey && !e.metaKey && !e.altKey && (e.key === 'p' || e.key === 'P')) {
      cockpitFrame.onPinView?.();
    }
  });
  window.__cockpitFrame = cockpitFrame;
  playerController = createPlayerController({
    scene,
    terrain,
    backdropLand: worldBackdrop.getObjectByName('world-land'),
    camera,
    controls,
    director,
    dataConnector,
    buildingObjects,
    clientDistricts,
    overlookExplorer,
    onEnterBuilding: b => { campusAudio.playCutaway(true); inspector(buildingObjects.get(b.id)?.userData.binding || b); },
    onEnterDistrict: d => cockpitFrame.onEnterDistrict?.(d),
    onFocusRoomObject: focus => buildingPanels?.focus?.(focus),
    onExitBuilding: exitInspect,
    cutawayAnimator
  });
  window.__playerController = playerController;
  cameraModes = createCameraModes({
    camera, controls, director, renderer,
    groundHeight: createPlayerGroundHeight({terrain, clientDistricts, backdropLand: worldBackdrop.getObjectByName('world-land')}),
    homeView: views.overview,
    recentre: () => view('overview'),
    playerController,
    collidables: () => [...buildingObjects.values()].filter(o => o?.visible),
    isEditing: () => editor.isEditMode() || !!cutawayAnimator?.isInspecting,
    onChange: mode => { if (mode === 'walk') { cockpitFrame.setHovered(null); clientDistricts.setHoveredPlot?.(null); } }
  });
  window.__cameraModes = cameraModes;
  const ghibliMeadow = createGhibliMeadow({
    scene, terrain, L, circulation, clientDistricts,
    backdropLand: worldBackdrop.getObjectByName('world-land'),
    getGroundHeight: createPlayerGroundHeight({terrain, clientDistricts, backdropLand: worldBackdrop.getObjectByName('world-land')})
  });
  window.__ghibliMeadow = ghibliMeadow;
  if (cutawayAnimator) cutawayAnimator.dayNight = dayNight;
  buildingPanels = new BuildingPanels({dataConnector, frame: cockpitFrame});
  cutawayAnimator.getFrameAspect = () => buildingPanels.cameraAspect();
  buildingPanels.onStorey = n => { campusAudio.playFloor(n); cutawayAnimator.setFloor(n); markShadowsDirty(); };
  buildingPanels.onCalendarDay = key => cutawayAnimator.selectCalendarDay(key);
  buildingPanels.onCalendarWindow = () => {
    const view = insideView(insideBuilding);
    cutawayAnimator.buildInterior(view, view.selectedDay);
    window.requestRender?.();
  };
  cutawayAnimator.onFloors = (indices, current) => buildingPanels.setStoreys(indices, current);
  window.__buildingPanels = buildingPanels;

  // Project state drawn on the building exteriors (scaffolding, crane, built height, DELAY sign)
  const stateVisuals = createStateVisuals({scene, renderer, buildingObjects, dataConnector, circulation});
  window.__stateVisuals = stateVisuals;

  // Chế độ click chọn tòa nhà (Cockpit / Cutaway)
  // Mặc định: BẬT, bấm vào tòa là bay vào bên trong; tắt trong "Công cụ" khi làm cảnh quan
  let buildingClickEnabled = true;
  window.buildingClickEnabled = true;

  function updateBuildingClickUI() {
    const btn = document.getElementById('btn-toggle-building-click');
    const lbl = document.getElementById('lbl-building-click');
    const ico = document.getElementById('ico-building-click');
    if (btn && lbl && ico) {
      if (buildingClickEnabled) {
        btn.style.background = '#E8F6F5';
        btn.style.color = '#1E8C86';
        btn.style.borderColor = '#2BA8A2';
        lbl.textContent = 'Click Tòa: BẬT';
        ico.textContent = '🔓';
      } else {
        btn.style.background = '#f1f5f9';
        btn.style.color = '#64748b';
        btn.style.borderColor = '#cbd5e1';
        lbl.textContent = 'Click Tòa: TẮT';
        ico.textContent = '🔒';
      }
    }
    window.buildingClickEnabled = buildingClickEnabled;
  }

  window.setBuildingClickEnabled = function(enabled) {
    buildingClickEnabled = !!enabled;
    updateBuildingClickUI();
  };

  const toggleBuildingClickBtn = document.getElementById('btn-toggle-building-click');
  if (toggleBuildingClickBtn) {
    toggleBuildingClickBtn.onclick = () => {
      buildingClickEnabled = !buildingClickEnabled;
      updateBuildingClickUI();
    };
    updateBuildingClickUI();
  }

  // Phím ESC để thoát ngay chế độ Cockpit/Cutaway nếu đang mở
  window.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      if (cutawayAnimator && cutawayAnimator.isInspecting) exitInspect();
    }
  });

  // Pointer picking
  const ray = new T.Raycaster(), mouse = new T.Vector2();
  renderer.domElement.addEventListener('pointerup', e => {
    if (editor && editor.isEditMode()) return;
    if (!pointerDown || Math.hypot(e.clientX - pointerDown[0], e.clientY - pointerDown[1]) > 5) return;
    const rect = renderer.domElement.getBoundingClientRect();
    mouse.set((e.clientX - rect.left) / rect.width * 2 - 1, -(e.clientY - rect.top) / rect.height * 2 + 1);
    ray.setFromCamera(mouse, camera);
    // Inside a building: an object in the room opens its section in the panels; the room itself never exits.
    // The campus is hidden meanwhile and takes no clicks; a click on the backdrop goes back out.
    if (cutawayAnimator && cutawayAnimator.isInspecting) {
      if (!cutawayAnimator.staged) return;
      const focus = cutawayAnimator.pick(ray);
      if (focus === undefined) exitInspect();
      else if (focus && buildingPanels) buildingPanels.focus(focus);
      return;
    }
    const hit = ray.intersectObjects(clickable, true)[0];
    if (hit) {
      let o = hit.object;
      let cur = o;
      let customTarget = null;
      while (cur) {
        if (cur.userData && cur.userData.isCustomAsset) {
          customTarget = cur;
          break;
        }
        cur = cur.parent;
      }
      if (customTarget && editor && editor.isEditMode()) {
        editor.selectCustomObject(customTarget);
        return;
      }

      let newLot = o;
      while (newLot && !newLot.userData.newLotSlot && !newLot.userData.newClientSlot) newLot = newLot.parent;
      if (newLot && !editor?.isEditMode()) {
        if (newLot.userData.newClientSlot) cockpitFrame.openNewClientModal(newLot.userData.newClientSlot);
        else cockpitFrame.openNewProjectModal(newLot.userData.newLotSlot);
        return;
      }

      while (o && !o.userData.binding) o = o.parent;
      if (o) {
        if (editor && editor.isEditMode()) {
          editor.selectBuilding(o.userData.binding.id);
        } else if (buildingClickEnabled) {
          inspector(o.userData.binding);
        }
      }
    }
  });

  // Hover: NEW empty lots/areas and non-facility project buildings show hover feedback; central campus facility zones stay clean
  let hoverAt = 0;
  renderer.domElement.addEventListener('pointermove', e => {
    if (e.buttons || performance.now() - hoverAt < 60) return;
    hoverAt = performance.now();
    if (editor.isEditMode() || cameraModes?.isWalking() || playerController?.activeCamera?.()) return;
    let hoveredTarget = null;
    if (!cutawayAnimator.isInspecting) {
      const rect = renderer.domElement.getBoundingClientRect();
      mouse.set((e.clientX - rect.left) / rect.width * 2 - 1, -(e.clientY - rect.top) / rect.height * 2 + 1);
      ray.setFromCamera(mouse, camera);
      let o = ray.intersectObjects(clickable, true)[0]?.object;
      let cur = o;
      while (cur && !cur.userData.binding && !cur.userData.newLotSlot && !cur.userData.newClientSlot) cur = cur.parent;
      hoveredTarget = cur?.userData.newLotSlot || cur?.userData.newClientSlot || cur?.userData.binding || null;
    }
    cockpitFrame.setHovered(hoveredTarget);
    clientDistricts.setHoveredPlot?.(hoveredTarget && (hoveredTarget.lotNumber != null || hoveredTarget.kind === 'new-client') ? hoveredTarget.id : null);
    let overFocus = false;
    if (cutawayAnimator.isInspecting) {
      const rect = renderer.domElement.getBoundingClientRect();
      mouse.set((e.clientX - rect.left) / rect.width * 2 - 1, -(e.clientY - rect.top) / rect.height * 2 + 1);
      ray.setFromCamera(mouse, camera);
      overFocus = !!cutawayAnimator.pick(ray);
    }
    renderer.domElement.style.cursor = overFocus || (hoveredTarget && (hoveredTarget.lotNumber != null || hoveredTarget.kind === 'new-client' || buildingClickEnabled)) ? 'pointer' : '';
  });
  renderer.domElement.addEventListener('pointerleave', () => {
    cockpitFrame.setHovered(null);
    clientDistricts.setHoveredPlot?.(null);
  });

  // Massing Review toggle implementation
  report.massingReview = false;
  layers.footprints.visible = false;
  layers.canopy.visible = layers.shrubs.visible = layers.groundcover.visible = layers.labels.visible = false;
  if (network?.group) network.group.visible = false;
  function setMassingReview() {}

  const names = {
    arrivalLow: 'AFTER_ARRIVAL_LOW', internalLow: 'AFTER_INTERNAL_LOW', forecourt: 'AFTER_HQ_FORECOURT',
    overview: 'AFTER_CAMPUS_OVERVIEW',
    top: 'AFTER_CAMPUS_TOPVIEW',
    arrival: 'AFTER_HQ_ARRIVAL',
    hqref: 'HQ_REFERENCE_COMPARISON',
    commons: 'AFTER_CENTRAL_COMMONS',
    admin: 'AFTER_ADMIN_COURTYARD',
    finance: 'AFTER_FINANCE_COURTYARD',
    it: 'AFTER_IT_COURTYARD',
    internal: 'AFTER_INTERNAL_TERRACES',
    oracle: 'AFTER_ORACLE_CLOUD',
    cluster: 'AFTER_CLUSTER',
    hero: 'AFTER_HERO_HQ',
    front: 'AFTER_HQ_FRONT',
    side: 'AFTER_HQ_SIDE',
    back: 'AFTER_HQ_BACK'
  };

  document.querySelector('#photo').onclick = () => {
    renderer.setPixelRatio(2);
    drawFrame();
    report.drawCalls = renderer.info.render.calls;
    report.triangles = renderer.info.render.triangles;
    report.exportPixels = [renderer.domElement.width, renderer.domElement.height];
    sync();
    let a = document.querySelector('#export-result');
    if (!a) {
      a = document.createElement('a');
      a.id = 'export-result';
      a.hidden = true;
      document.body.append(a);
    }
    let filename;
    if (report.groundDebug && report.groundDebug !== 'off') { filename='AFTER_DEBUG_'+report.groundDebug.toUpperCase();
    } else if (report.massingReview) {
      filename = currentView === 'top' ? 'MASSING_TOPVIEW' : 'MASSING_OVERVIEW';
    } else if (report.mode === 'operations') {
      filename = 'AFTER_OPERATIONS';
    } else if (report.mode === 'system') {
      filename = 'AFTER_SYSTEM';
    } else if (report.circulationDebug) {
      filename = 'AFTER_PEDESTRIAN_DEBUG';
    } else {
      filename = names[currentView] || 'AFTER_CAMPUS_VIEW';
    }
    a.download = filename + '.png';
    a.href = composeCapture(
      renderer.domElement,
      report,
      report.massingReview ? 'Massing review · pure spatial geometry' :
      report.circulationDebug ? 'Circulation debug · vehicles / pedestrian network' :
      report.mode === 'world' ? currentView.toUpperCase() + ' · Physical campus' :
      report.mode.toUpperCase() + ' · ' + report.network.focus
    );
    a.click();
    renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
  };

  report.walkSamples = roads.paths.filter(p => p.class === 1).map(p => ({
    id: p.id,
    width: p.width,
    points: Array.from({length: 161}, (_, i) => {
      const q = p.curve.getPointAt(i / 160);
      return [q.x, q.z];
    })
  }));
  report.physicalPaths = roads.paths.map(p => ({
    id: p.id,
    class: p.class,
    width: p.width,
    points: Array.from({length: 161}, (_, i) => {
      const q = p.curve.getPointAt(i / 160);
      return [q.x, terrain.height(q.x, q.z), q.z];
    })
  }));
  report.internalLevels = L.internalLevels;
  report.roads = roads.paths.map(p => ({id: p.id, class: p.class, width: p.width}));
  report.hqReferenceFiles = ['references/hq-2.png', 'references/hq-3.png', 'references/hq-4.png'];
  report.hqDesign = 'custom geometry derived from approved slanted tower references; no specific GLB approval assumed';
  report.warnings.push('Art Direction A layout implemented. Art approval remains pending user review.');
  report.ready = true;
  status.textContent = `HQ landscape updated · Art approval pending`;
  sync();

  // =============================================================
  // CIRCULATION NETWORK (TIM ĐƯỜNG TRẮNG TINH KHÔI VIỀN ĐEN TƯƠNG PHẢN CAO - REALTIME REBUILD)
  // =============================================================
  const debug = new T.Group();
  debug.visible = false;
  debug.name = 'circulation-network';
  scene.add(debug);

  function rebuildCirculationNetwork() {
    while (debug.children.length > 0) {
      const child = debug.children.pop();
      child.geometry?.dispose();
      child.material?.dispose();
    }
    for (const p of roads.paths) {
      if (p.hidden || !p.points || p.points.length < 2 || !p.curve) continue;
      const len = p.curve.getLength ? p.curve.getLength() : 20;
      const steps = Math.max(30, Math.ceil(len * 4));
      const vs = [];
      for (let i = 0; i <= steps; i++) {
        const q = p.curve.getPointAt(i / steps);
        const y = (typeof terrain.surfaceHeight === 'function' ? terrain.surfaceHeight(q.x, q.z) : terrain.height(q.x, q.z)) + 0.35;
        vs.push(new T.Vector3(q.x, y, q.z));
      }
      if (vs.length < 2) continue;

      // Đường tim màu trắng tinh khôi nổi bật tuyệt đối trên mọi mặt đất
      const lineMat = new T.LineBasicMaterial({
        color: 0xffffff,
        depthTest: false,
        transparent: true,
        opacity: 0.98
      });
      const line = new T.Line(new T.BufferGeometry().setFromPoints(vs), lineMat);
      line.renderOrder = 32;
      debug.add(line);

      // Đường bóng đen viền casing bên dưới tạo độ tách bạch 100%
      const shadowVs = vs.map(v => new T.Vector3(v.x, v.y - 0.04, v.z));
      const shadowMat = new T.LineBasicMaterial({
        color: 0x050505,
        depthTest: false,
        transparent: true,
        opacity: 0.70
      });
      const shadowLine = new T.Line(new T.BufferGeometry().setFromPoints(shadowVs), shadowMat);
      shadowLine.renderOrder = 31;
      debug.add(shadowLine);
    }
  }

  // Khởi tạo circulation ban đầu và export ra window để campus-editor tự động gọi realtime
  rebuildCirculationNetwork();
  window.rebuildCirculationNetwork = rebuildCirculationNetwork;

  const circEl = document.querySelector('#circulation');
  if (circEl) {
    circEl.onchange = e => {
      if (e.target.checked) {
        rebuildCirculationNetwork();
      }
      debug.visible = e.target.checked;
      report.circulationDebug = debug.visible;
      sync();
    };
  }

  report.mode = 'world';
  report.integrationPolicy = 'No verified dependencies or health probes. System links are labelled mock/unverified.';
  window.connectedCampusProof = {
    ready: true,
    report, terrain, roads, groundDebug,
    setView: view,
    setMode: m => network.setMode(m),
    setMassingReview,
    inspector,
    network,
    router,
    renderer,
    scene,
    camera,
    controls,
    editor,
    rebuildBiomes
  };
  window.scene = scene;
  window.renderer = renderer;
  window.camera = camera;
  window.controls = controls;

  // Render on demand: 60fps while user/camera/events move, light 16fps ambient idle for gentle wind/koi/birds.
  // Smart Shadow Caching: chỉ vẽ lại shadow map khi thật sự đổi ánh sáng/nội thất/editor (không xả shadow pass liên tục khi đang đi bộ/chạy xe).
  const IDLE_RENDER_MS = 60, ACTIVE_AFTER_INPUT_MS = 1200, REPORT_MS = 1000, SHADOW_CRANE_MS = 4500;
  let slowReports = 0, fastReports = 0;
  let activeUntil = 0, lastRender = 0, lastReport = 0, lastShadowUpdate = 0, initialSyncDone = false;
  const keepRendering = () => { activeUntil = performance.now() + ACTIVE_AFTER_INPUT_MS; };
  ['pointerdown', 'pointermove', 'pointerup', 'wheel', 'keydown', 'keyup', 'click', 'input', 'change', 'resize']
    .forEach(type => addEventListener(type, keepRendering, {capture: true, passive: true}));
  window.requestRender = keepRendering;
  await renderer.compileAsync?.(scene, camera);
  for (const name of ['client-district-access', 'anphim-modular-road-network', 'cozy-nature-layer', 'HQ-final-art-pass-gardens-smooth', 'world-land']) {
    freezeStaticGroup(scene.getObjectByName(name));
  }
  for (const bObj of buildingObjects.values()) freezeStaticGroup(bObj);
  scene.traverse(o => {
    if (o.name?.startsWith('landmarks:') || o.name?.startsWith('scenery:')) freezeStaticGroup(o);
  });
  keepRendering();
  markShadowsDirty();

  const frameTimes = [];
  let previous = performance.now();
  const drawCampus = () => {
    const cam = playerController?.activeCamera?.() || (cameraModes ? cameraModes.activeCamera() : camera);
    if (postPipeline && usePostPipeline) { postPipeline.setCamera(cam); postPipeline.render(); }
    else renderer.render(scene, cam);
  };
  // While a building is open the animator draws the frame: the campus as a sketch, the room on top
  const drawFrame = () => { if (!cutawayAnimator?.render(renderer, drawCampus)) drawCampus(); };
  let lastInEdit = null;
  function frame(now) {
    requestAnimationFrame(frame);
    const walking = !!cameraModes?.isWalking();
    const chaseCam = playerController?.activeCamera?.();
    const cameraMoving = (walking || chaseCam) ? false : director.update(now);
    const inEdit = editor.isEditMode();
    if (inEdit !== lastInEdit) {
      lastInEdit = inEdit;
      cockpitFrame.setBuilding(inEdit);
    }
    const insideMoving = !!cutawayAnimator && cutawayAnimator.update(performance.now());
    const networkMoving = network?.tick(now * 0.001) === true;
    const biomesMoving = updateBiomeAnimations();
    const plotHoverMoving = clientDistricts.tickHover?.(now * 0.001) === true;
    const buildMoving = buildAnimator.tick(now * 0.001);
    const statesMoving = stateVisuals.tick(now * 0.001);
    campusGreenery?.tick?.(now * 0.001);
    cozyNature?.tick(now * 0.001);
    overlookExplorer?.tick?.(now * 0.001);
    const viewCam = chaseCam || (walking ? cameraModes.walkCamera : camera);
    ghibliMeadow?.tick(now * 0.001, viewCam, !!(walking || chaseCam), !!cutawayAnimator?.isInspecting);
    if (scene.fog) {
      const dHolly = Math.hypot(viewCam.position.x - (-42), viewCam.position.z - (-336));
      if (walking || chaseCam) {
        // Atmospheric Ghibli distance haze in Walk / Character perspective views (soft blue-white depth like Sunwind!)
        scene.fog.near = 95;
        scene.fog.far = 490;
      } else if (dHolly > 550) {
        scene.fog.near = dHolly + 150;
        scene.fog.far = scene.fog.near + 850;
      } else {
        scene.fog.near = 460;
        scene.fog.far = 1180;
      }
    }
    terrain?.tick?.(now * 0.001);
    worldBackdrop?.userData?.tick?.(now * 0.001, dayNight.amount);
    const skyMoving = dayNight.tick(now);
    skyDomeUniforms.uTime.value = now * 0.001;
    const fwEl = document.getElementById('ap-film-wash'); if (fwEl) fwEl.style.opacity = (inEdit || cutawayAnimator?.isInspecting || dayNight.amount > 0.5) ? '0' : '1';
    const playerMoving = playerController?.tick?.(Math.min((now - previous) / 1000, 0.05));
    const walkMoving = cameraModes?.tick?.(Math.min((now - previous) / 1000, 0.05)) === true;
    const insideTransition = !!cutawayAnimator?.isTransitioning?.();
    if (skyMoving || insideTransition || inEdit || (buildMoving && now - lastShadowUpdate >= 180) || (!walking && !chaseCam && statesMoving && now - lastShadowUpdate >= SHADOW_CRANE_MS)) {
      renderer.shadowMap.needsUpdate = true;
      lastShadowUpdate = now;
    }
    const active = skyMoving || cameraMoving || networkMoving || biomesMoving || plotHoverMoving || buildMoving || insideMoving || playerMoving || walkMoving || now < activeUntil;
    if (active || now - lastRender >= IDLE_RENDER_MS) {
      lastRender = now;
      clientMapLabels.update({span, enabled: !inEdit && !cutawayAnimator.isInspecting && !walking && !chaseCam});
      drawFrame();
      cockpitFrame?.updateAnchor?.();
    }
    frameTimes.push(now - previous);
    previous = now;
    if (frameTimes.length > 120) frameTimes.shift();
    if (now - lastReport >= REPORT_MS) {
      lastReport = now;
      const f = [...frameTimes].sort((a, b) => a - b);
      report.textureMemory = {textures: renderer.info.memory.textures, geometries: renderer.info.memory.geometries, note: 'GPU texture count; byte estimate not measured'};
      report.activeNPCs = 0;
      report.drawCalls = renderer.info.render.calls;
      report.triangles = renderer.info.render.triangles;
      report.frameMedian = f[Math.floor(f.length / 2)];
      report.frameP95 = f[Math.floor(f.length * 0.95)];
      report.rendering = active ? 'active' : 'idle';
      // Tự hạ/nâng độ phân giải theo tốc độ khung hình thật (học từ GeminIsland): giữ khung hình luôn mượt 50–60fps.
      if (active && report.frameMedian > 22 && renderer.getPixelRatio() > 1) {
        slowReports++;
        if (slowReports >= 2) { renderer.setPixelRatio(1); size(); slowReports = 0; fastReports = 0; console.info('[perf] hạ pixelRatio xuống 1 để giữ mượt'); }
      } else slowReports = 0;
      if (active && report.frameMedian < 17.5 && renderer.getPixelRatio() < Math.min(devicePixelRatio, pixelRatioCap)) {
        fastReports++;
        if (fastReports >= 8) { renderer.setPixelRatio(Math.min(devicePixelRatio, pixelRatioCap)); size(); fastReports = 0; }
      } else fastReports = 0;
      document.body.dataset.perf = JSON.stringify({
        drawCalls: report.drawCalls,
        triangles: report.triangles,
        frameMedian: Number((report.frameMedian || 0).toFixed(2)),
        frameP95: Number((report.frameP95 || 0).toFixed(2)),
        textures: report.textureMemory.textures,
        geometries: report.textureMemory.geometries,
        rendering: report.rendering
      });
      if (PERF_PROBE) document.body.dataset.perfProbe = perfProbe(scene);
      // Chỉ serialize cục JSON khổng lồ vào DOM 1 lần sau khi load xong để tránh GC pause định kỳ mỗi 0.5s.
      if (!initialSyncDone) {
        const groupStats = scene.children.map(ch => {
          let meshes = 0, instanced = 0, tris = 0;
          ch.traverse(o => {
            if (!o.visible) return;
            if (o.isInstancedMesh) {
              instanced++;
              const idx = o.geometry?.index ? o.geometry.index.count : (o.geometry?.attributes?.position?.count || 0);
              tris += Math.round((idx / 3) * o.count);
            } else if (o.isMesh) {
              meshes++;
              const idx = o.geometry?.index ? o.geometry.index.count : (o.geometry?.attributes?.position?.count || 0);
              tris += Math.round(idx / 3);
            }
          });
          return { name: ch.name || ch.type, meshes, instanced, tris };
        }).filter(g => g.meshes + g.instanced > 0).sort((a, b) => (b.meshes + b.instanced) - (a.meshes + a.instanced)).slice(0, 8);
        document.body.dataset.perfBreakdown = JSON.stringify(groupStats);
        initialSyncDone = true;
        sync();
      }
    }
  }
  requestAnimationFrame(frame);
}
// ?perfprobe=1: ghi thống kê dựng hình chi tiết vào body[data-perf-probe] để đo tối ưu hiệu năng.
const PERF_PROBE = new URLSearchParams(location.search).has('perfprobe');
function perfProbe(scene) {
  let plain = 0, inst = 0, tris = 0, autoOn = 0, shadow = 0;
  const geoUse = new Map(), mats = new Set(), groups = new Map();
  scene.traverseVisible(o => {
    if (!o.isMesh) return;
    if (o.isInstancedMesh) inst++; else plain++;
    if (o.matrixAutoUpdate) autoOn++;
    if (o.castShadow) shadow++;
    (Array.isArray(o.material) ? o.material : [o.material]).forEach(m => m && mats.add(m.uuid));
    const g = o.geometry;
    if (!g) return;
    const n = (g.index ? g.index.count : (g.attributes.position?.count || 0)) / 3 * (o.isInstancedMesh ? o.count : 1);
    tris += n;
    if (!o.isInstancedMesh) geoUse.set(g.uuid, (geoUse.get(g.uuid) || 0) + 1);
    let top = o;
    while (top.parent && top.parent !== scene) top = top.parent;
    const k = top.name || top.type;
    const e = groups.get(k) || {m: 0, t: 0};
    e.m++; e.t += n; groups.set(k, e);
    if (k === 'client-districts' || k === 'state-visuals' || k === 'anphim-modular-road-network') {
      // Gom theo tên tổ tiên cấp 2 + cấp 3 để biết cụ thể phần nào nhiều mesh.
      const chain = [];
      let p = o;
      while (p.parent && p.parent !== top) { chain.unshift(p.parent.name || p.parent.type); p = p.parent; }
      const sub = `${k}>${(chain[0] || o.name || '?').replace(/[:\d-]+$/, '')}>${(chain[1] || '').replace(/[:\d-]+$/, '')}`;
      const s2 = groups.get(sub) || {m: 0, t: 0};
      s2.m++; s2.t += n; groups.set(sub, s2);
    }
  });
  let sharedGeos = 0, sharedMeshes = 0;
  for (const c of geoUse.values()) if (c > 1) { sharedGeos++; sharedMeshes += c; }
  return JSON.stringify({
    plainMeshes: plain, instancedMeshes: inst, uniqueMaterials: mats.size, trisK: Math.round(tris / 1000),
    matrixAutoUpdateOn: autoOn, castShadow: shadow, sharedGeos, sharedMeshes,
    top: [...groups.entries()].sort((a, b) => b[1].m - a[1].m).slice(0, 40).map(([k, v]) => `${k}:${v.m}m/${Math.round(v.t / 1000)}k`)
  });
}
