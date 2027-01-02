import {createModularRoadSystem} from './modular-roads.js?rev=20';
import {createHQGardens} from './hq-gardens.js?rev=67';
import {createGamePostProcessing} from './game-postprocessing.js?rev=4';
import {createCameraModes} from './camera-modes.js?rev=2';
import {batchStaticGroup, freezeStaticGroup} from './batch-static.js';
// campus-editor.js (370 KB) is dynamically lazy-loaded on first Editor/Grid interaction (Package 4)
import {createLandscapePolish} from './landscape-polish.js?rev=121';
import {createCampusGreenery} from './campus-greenery.js?rev=19';
import {createEzTreeHeroGroves, applyTreeStudioConfig} from './ez-tree-hybrid.js';
import {bakeEzTreeImpostors, bakeStaticTreeShadows, applyBakedTreeShadowsToScene, setBakedTreeShadowStrength, setBakedFoliageSelfShadow, createBakedTreeShadowNode} from './ez-tree-baker.js';
import {MeshBVH, acceleratedRaycast} from './vendor/three-mesh-bvh.module.js';
import {createCozyNature} from './cozy-nature.js?rev=3';
import {createHqFountain} from './hq-fountain.js';
import {createCampusLife} from './campus-life.js';
import {createGhibliMeadow} from './ghibli-meadow.js?rev=1';
import {ghibliWind} from './ghibli-foliage.js';
import {createCampusAudio} from './campus-audio.js?rev=1';
import {createGroundDebug} from './ground-debug.js?rev=20';
import {createPedestrianRouter} from './pedestrian-router.js?rev=20';
// spatial-lint.js & capture.js are lazy-loaded only on ?lint=1 or photo export
import * as T from 'three';
import {createEcosystemDesign} from './ecosystem-design.js?rev=sep_master_plan_v14';
import {createNetwork} from './network.js?rev=21';
import {OrbitControls} from './vendor/OrbitControls.js';
import {createCameraDirector} from './camera-director.js?rev=6';
import {mergeGeometries} from './vendor/BufferGeometryUtils.js';
import {createArchitecture, applyArchSurface, archGlassUniforms} from './architecture.js?rev=v59';
import {setHqNightShowcaseState, syncHqNightShellCutout, updateHqNightShellTransform} from './hq-night-interior.js';
import {setBankNightShowcaseState, syncBankNightShellCutout, updateBankNightShellTransform} from './bank-night-interior.js';
import {
  prepareCampusBuildingNightShowcase,
  finalizeCampusBuildingNightShowcase,
  updateCampusBuildingNightShellTransform,
  setCampusNightShowcaseState,
  setCampusBuildingWalkFade
} from './campus-night-interior.js';
import {applyPartCornerRounding, hasCornerRounding} from './part-corner-round.js';
import {applyPartAppearance, createAddedStudioPart, updateStudioLightsInRoot} from './studio-building-ops.js';
import {createAdapter, nightWindowGlow} from './materials.js?rev=10';
import {createAssetRegistry} from './asset-registry.js?rev=8';
import {createTerrain} from './terrain.js?rev=hq46';
import {createRoads} from './roads.js?rev=9';
import {districtRoadCurve} from './road-surfaces.js?rev=2';
import {createLandscape} from './landscape.js?rev=up4';
import {createUrbanPlanningEngine} from './urban-planning-engine.js?rev=median3';
import {dataConnector} from './data-connector.js';
// Cutaway & Interior system (~320 KB across cutaway-animator, interior-builder, authored-interiors, facility-interiors, building-section, floor-plans)
// is dynamically lazy-loaded on first building cutaway click or HQ walk-mode window peek (Group 1 optimization)!
// cockpit-hud.js (22 KB) & build-animator.js (61 KB) are lazy-loaded on demand!
import {CockpitFrame} from './cockpit-frame.js';
import {createDayNight} from './day-night.js';
import {BuildingPanels} from './building-panels.js?rev=panels_v8';
import {createStateVisuals} from './state-visuals.js';
import {createClientDistricts, restoreAccessRoadNodes} from './client-districts.js?rev=14';
import {createOverlookExplorer} from './overlook-explorer.js?rev=29';
// player-controller.js + auto-rig-character.js (~139 KB) are dynamically lazy-loaded on first Character/Viewpoint interaction (Package 4)
import {createPlayerGroundHeight} from './ground-height.js';
import {createClientMapLabels} from './client-map-labels.js?rev=2';
import {createPerfHud} from './perf-hud.js';
import {createWorldBackdrop} from './world-landscape.js';
import {accessRoadAlignment} from './access-roads.js';
import {districtPlan, districtGroundPads} from './district-layout.js';
import {createCampusCirculation} from './circulation.js';
import {uniform} from 'three/tsl';
import {createSkyDomeTSL} from './tsl-shaders/tsl-sky.js';
import {applyPaintedWashTSL} from './tsl-shaders/tsl-architecture.js';
import {optimizeSceneMaterialsAndPipelines} from './tsl-shaders/tsl-optimizer.js';
import {preloadCampusBinaryCache} from './terrain-cache.js';
import {OUTDOOR_AMENITY_IDS, ALL_AMENITY_IDS, setOutdoorAmenityConfigs, bindOutdoorStudioLightsSink} from './outdoor-amenities.js';
import {STUDIO_SYNC_CHANNEL, STUDIO_SYNC_STORAGE_KEY, isVehicleAmenityId} from './vehicle-models.js';
import {CSMShadowNode} from './vendor/csm/CSMShadowNode.js';
import {ClusteredLighting} from './vendor/lighting/ClusteredLighting.js';

window.THREE = T;

function createBootLoader(tMainStart) {
  if (typeof document === 'undefined') {
    return { setProgress() {}, mark() {}, finishFirstFrame() {}, done() {} };
  }
  const tPageOrigin = 0; // performance.now() is already relative to page navigation start!
  const tStart = tMainStart ?? performance.now();
  const tHtmlStart = (typeof window !== 'undefined' && typeof window.__tHtmlStart === 'number') ? window.__tHtmlStart : 0;
  let lastMark = tStart;
  const steps = [];
  if (tHtmlStart > 350) {
    steps.push({ label: '0a. Chờ trình duyệt giải phóng GPU tab cũ', ms: Math.round(tHtmlStart) });
  }
  const preMainMs = Math.round(Math.max(0, tStart - (tHtmlStart > 350 ? tHtmlStart : 0)));
  if (preMainMs > 5) steps.push({ label: '0. Tải HTML/JS & Module Parse', ms: preMainMs });

  const el = document.createElement('div');
  el.id = 'ap-boot-loader';
  el.style.cssText = 'position:fixed;inset:0;z-index:9999;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;background:radial-gradient(circle at 50% 40%, #163042 0%, #0b1622 100%);color:#f1f5f9;font-family:system-ui,-apple-system,sans-serif;transition:opacity 0.28s ease;pointer-events:auto;padding:16px;';
  el.innerHTML = `
    <div style="font-size:12px;letter-spacing:0.22em;text-transform:uppercase;color:#38bdf8;font-weight:700;">AN PHIM WORLD 3D · WEBGPU / TSL v3.0</div>
    <div id="ap-boot-timer" style="font-size:32px;font-weight:800;font-variant-numeric:tabular-nums;color:#f8fafc;letter-spacing:0.02em;line-height:1;">0.00 s</div>
    <div id="ap-boot-step" style="font-size:13px;color:#cbd5e1;">Đang khởi tạo GPU & nạp dữ liệu trực tuyến...</div>
    <div style="width:min(380px,84vw);height:7px;background:rgba(255,255,255,0.12);border-radius:999px;overflow:hidden;">
      <div id="ap-boot-bar" style="width:8%;height:100%;background:linear-gradient(90deg,#38bdf8,#34d399);border-radius:999px;transition:width 0.18s ease;"></div>
    </div>
    <div id="ap-boot-log" style="width:min(380px,84vw);max-height:220px;overflow:auto;background:rgba(15,23,42,0.72);border:1px solid rgba(56,189,248,0.22);border-radius:10px;padding:8px 10px;font-family:ui-monospace,Consolas,monospace;font-size:11px;line-height:1.55;color:#94a3b8;"></div>
  `;
  document.body.appendChild(el);
  const timerEl = el.querySelector('#ap-boot-timer');
  const stepEl = el.querySelector('#ap-boot-step');
  const barEl = el.querySelector('#ap-boot-bar');
  const logEl = el.querySelector('#ap-boot-log');

  const colorForMs = ms => ms >= 1500 ? '#f87171' : (ms >= 400 ? '#fbbf24' : '#34d399');
  const renderLog = () => {
    if (!logEl) return;
    logEl.innerHTML = steps.map(s =>
      `<div style="display:flex;justify-content:space-between;gap:8px;"><span>✓ ${s.label}</span><b style="color:${colorForMs(s.ms)}">${s.ms} ms</b></div>`
    ).join('');
    logEl.scrollTop = logEl.scrollHeight;
  };
  renderLog();

  const tickTimer = setInterval(() => {
    if (timerEl) timerEl.textContent = `${(performance.now() / 1000).toFixed(2)} s`;
  }, 50);

  let finished = false;
  let pillMounted = false;

  function mountResultPill(profile) {
    if (pillMounted) return;
    pillMounted = true;
    document.getElementById('ap-load-timer-wrap')?.remove();

    let dock = document.getElementById('ap-debug-pill-dock');
    if (!dock) {
      dock = document.createElement('div');
      dock.id = 'ap-debug-pill-dock';
      dock.style.cssText = 'position:fixed;left:14px;bottom:70px;z-index:9998;display:flex;align-items:center;gap:8px;flex-wrap:nowrap;pointer-events:none;';
      document.body.appendChild(dock);
    }

    const wrap = document.createElement('div');
    wrap.id = 'ap-load-timer-wrap';
    wrap.style.cssText = 'position:relative;pointer-events:auto;font-family:system-ui,-apple-system,sans-serif;user-select:none;order:1;';

    const displayMs = profile.totalFromNavMs;
    const totalSec = (displayMs / 1000).toFixed(2);
    const appSec = ((profile.appLoadMs ?? displayMs) / 1000).toFixed(2);
    const tone = displayMs >= 10000 ? '#f87171' : (displayMs >= 5000 ? '#fbbf24' : '#34d399');
    const pill = document.createElement('button');
    pill.id = 'ap-load-timer-pill';
    pill.type = 'button';
    pill.title = 'Bấm để xem chi tiết thời gian tải từng bước';
    pill.style.cssText = `display:flex;align-items:center;gap:6px;padding:6px 11px;border-radius:999px;background:rgba(15,23,42,0.88);backdrop-filter:blur(10px);border:1px solid rgba(56,189,248,0.38);color:#f1f5f9;font-size:11.5px;font-weight:700;cursor:pointer;box-shadow:0 6px 18px rgba(0,0,0,0.35);font-variant-numeric:tabular-nums;`;
    pill.innerHTML = `<span>⏱</span><span>Load: <b style="color:${tone}">${totalSec}s</b></span><span style="color:#94a3b8;font-weight:500;">· ${profile.backend.toUpperCase()}</span><span style="font-size:10px;color:#38bdf8;">▾</span>`;

    const panel = document.createElement('div');
    panel.id = 'ap-load-timer-panel';
    panel.style.cssText = 'display:none;position:absolute;left:0;bottom:38px;width:min(360px,88vw);background:rgba(15,23,42,0.95);backdrop-filter:blur(14px);border:1px solid rgba(56,189,248,0.4);border-radius:12px;padding:12px 14px;color:#e2e8f0;box-shadow:0 14px 36px rgba(0,0,0,0.55);font-size:11.5px;';

    const maxStep = Math.max(1, ...profile.steps.map(s => s.ms));
    const rows = profile.steps.map(s => {
      const pct = Math.min(100, Math.round((s.ms / Math.max(1, profile.totalFromNavMs)) * 100));
      const barW = Math.max(2, Math.round((s.ms / maxStep) * 100));
      const c = colorForMs(s.ms);
      return `
        <div style="margin-bottom:6px;">
          <div style="display:flex;justify-content:space-between;gap:8px;font-family:ui-monospace,Consolas,monospace;font-size:11px;">
            <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${s.label}</span>
            <span style="color:${c};font-weight:700;white-space:nowrap;">${s.ms} ms (${pct}%)</span>
          </div>
          <div style="height:4px;background:rgba(255,255,255,0.08);border-radius:99px;overflow:hidden;margin-top:2px;">
            <div style="width:${barW}%;height:100%;background:${c};border-radius:99px;"></div>
          </div>
        </div>
      `;
    }).join('');

    panel.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;padding-bottom:6px;border-bottom:1px solid rgba(255,255,255,0.12);">
        <b style="color:#38bdf8;font-size:12px;">⏱ CHI TIẾT THỜI GIAN TẢI (BOOT PROFILER)</b>
        <button id="ap-load-copy" type="button" style="background:#1e293b;color:#38bdf8;border:1px solid rgba(56,189,248,0.35);border-radius:6px;padding:2px 7px;font-size:10px;cursor:pointer;">Copy JSON</button>
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-bottom:9px;padding:6px 8px;background:rgba(30,41,59,0.7);border-radius:8px;font-size:11px;">
        <div>Tổng thực tế: <b style="color:${tone}">${totalSec} s</b>${profile.cacheHit ? ' <span style="color:#34d399;font-size:10px;">⚡Cache</span>' : ''}<div style="color:#94a3b8;font-size:10px;">App: ${appSec}s${profile.tabTeardownMs > 350 ? ` · Dọn tab cũ: +${(profile.tabTeardownMs / 1000).toFixed(1)}s` : ''}</div></div>
        <div>GPU Present F1: <b style="color:${colorForMs(profile.firstFrameMs)}">${profile.firstFrameMs} ms</b></div>
        <div>Vật liệu / Pipelines: <b>${profile.uniqueMaterials} / ${profile.compiledPipelines ?? '—'}</b></div>
        <div>Meshes / Geos: <b>${profile.totalMeshes} / ${profile.uniqueGeometries}</b></div>
      </div>
      <div style="max-height:240px;overflow:auto;">${rows}</div>
    `;

    pill.onclick = () => {
      panel.style.display = panel.style.display === 'none' ? 'block' : 'none';
    };
    panel.querySelector('#ap-load-copy').onclick = () => {
      navigator.clipboard?.writeText(JSON.stringify(profile, null, 2)).catch(() => {});
      const btn = panel.querySelector('#ap-load-copy');
      btn.textContent = 'Đã Copy!';
      setTimeout(() => { btn.textContent = 'Copy JSON'; }, 1400);
    };

    wrap.append(panel, pill);
    dock.appendChild(wrap);
  }

  return {
    setProgress(pct, label) {
      if (barEl) barEl.style.width = `${Math.max(5, Math.min(100, pct))}%`;
      if (stepEl && label) stepEl.textContent = label;
    },
    mark(label, pct, nextLabel) {
      const now = performance.now();
      const ms = Math.round(now - lastMark);
      lastMark = now;
      steps.push({ label, ms });
      renderLog();
      if (timerEl) timerEl.textContent = `${(now / 1000).toFixed(2)} s`;
      if (pct != null && barEl) barEl.style.width = `${Math.max(5, Math.min(100, pct))}%`;
      if (nextLabel && stepEl) stepEl.textContent = nextLabel;
      console.log(`[BOOT] ${label}: ${ms}ms (t=${Math.round(now)}ms)`);
    },
    finishFirstFrame({ backend = 'webgpu', firstFrameMs = 0, uniqueMaterials = 0, compiledPipelines = 0, uniqueGeometries = 0, totalMeshes = 0, cacheHit = false, pipelineAudit = null } = {}) {
      if (finished) return;
      finished = true;
      clearInterval(tickTimer);
      const now = performance.now();
      steps.push({ label: '10. Biên dịch TSL & Khung hình đầu (GPU)', ms: Math.round(firstFrameMs) });
      renderLog();
      if (timerEl) timerEl.textContent = `${(now / 1000).toFixed(2)} s`;
      if (barEl) barEl.style.width = '100%';
      const tabTeardownMs = tHtmlStart > 350 ? Math.round(tHtmlStart) : 0;
      const appLoadMs = Math.round(Math.max(0, now - tabTeardownMs));
      const profile = {
        backend,
        cacheHit,
        appLoadMs,
        tabTeardownMs,
        totalFromNavMs: Math.round(now),
        engineBuildMs: Math.round(now - tStart - firstFrameMs),
        firstFrameMs: Math.round(firstFrameMs),
        uniqueMaterials,
        compiledPipelines,
        uniqueGeometries,
        totalMeshes,
        steps,
        ...(pipelineAudit ? { pipelineAudit } : {})
      };
      window.__bootProfile = profile;
      report.bootProfile = profile;
      document.body.dataset.bootProfile = JSON.stringify(profile);
      mountResultPill(profile);
      el.style.opacity = '0';
      el.style.pointerEvents = 'none';
      setTimeout(() => el.remove(), 320);
      console.log('[BOOT PROFILE]', profile);
    },
    done() {
      if (finished) return;
      clearInterval(tickTimer);
      el.style.opacity = '0';
      el.style.pointerEvents = 'none';
      setTimeout(() => el.remove(), 320);
    }
  };
}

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
  const msg = e?.stack || e?.message || String(e);
  report.errors.push(e?.message || String(e));
  document.body.dataset.bootError = msg.slice(0, 600);
  const loaderStep = document.getElementById('ap-boot-step');
  if (loaderStep) {
    loaderStep.innerHTML = `<div style="color:#fca5a5;margin-bottom:10px">Lỗi khởi tạo 3D: ${String(e?.message || e).replace(/[<>&]/g, '')}</div>`
      + `<button onclick="location.search='?forceWebGL=1'" style="background:#f59e0b;color:#111;border:0;border-radius:99px;padding:8px 16px;font-weight:800;cursor:pointer">🔄 Thử lại ở chế độ WebGL nhẹ</button>`;
  } else {
    status.textContent = 'Không dựng được Campus: ' + (e?.message || e);
  }
  sync();
  console.error('[ANPHIM BOOT ERROR]', e);
}

async function main() {
  console.log('[STEP 1] main started (WebGPU + TSL v3.0)');
  const tBoot0 = performance.now();
  const bootLoader = createBootLoader(tBoot0);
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

  const isMobileOrTablet = /iPad|iPhone|iPod|Android/i.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
    || new URLSearchParams(window.location.search).get('mobile') === '1';
  // Sharp Retina clarity on iPhone 14 OLED (1.5x, auto-steps down to 1.0x if FPS ever dips below 45!)
  const pixelRatioCap = isMobileOrTablet ? 1.5 : (window.innerWidth >= 1440 ? 1.0 : 1.15);
  const urlParams = new URLSearchParams(window.location.search);
  // Default mobile phones/tablets to battle-tested WebGL2 (avoids partial/blank mobile WebGPU swapchains on iOS Safari & Android Chrome; pass ?webgpu=1 to opt in!)
  const forceWebGL = isMobileOrTablet
    ? (urlParams.get('webgpu') !== '1')
    : (urlParams.get('forceWebGL') === '1');

  const makeRenderer = (useWebGL) => {
    const r = new T.WebGPURenderer({
      antialias: false,
      powerPreference: isMobileOrTablet ? 'default' : 'high-performance',
      forceWebGL: useWebGL
    });
    r.setPixelRatio(Math.min(devicePixelRatio, pixelRatioCap));
    r.shadowMap.enabled = true;
    r.shadowMap.autoUpdate = false;
    const urlShadow = new URLSearchParams(window.location.search).get('shadow') || 'pcf';
    r.shadowMap.type = (!isMobileOrTablet && urlShadow === 'vsm') ? T.VSMShadowMap : T.PCFShadowMap;
    r.outputColorSpace = T.SRGBColorSpace;
    r.localClippingEnabled = true;
    return r;
  };

  let renderer = makeRenderer(forceWebGL);
  const sceneHost = document.querySelector('#scene');
  sceneHost.append(renderer.domElement);

  bootLoader.setProgress(22, 'Khởi tạo đồ họa & tải dữ liệu song song...');

  // Nạp song song WebGPURenderer.init() (có fallback tự động sang WebGL2 nếu WebGPU mobile lỗi!) + JSON + IndexedDB Cache + Supabase Live DB
  const staticBuildingConfigs = {};
  const step1Times = {};
  const tS1 = performance.now();
  let campusCache = null;
  const initRendererSafe = async () => {
    try {
      await renderer.init();
    } catch (gpuErr) {
      if (forceWebGL) throw gpuErr;
      console.warn('[BOOT] WebGPU init failed, falling back to WebGL2:', gpuErr);
      try { renderer.domElement?.remove(); renderer.dispose?.(); } catch {}
      renderer = makeRenderer(true);
      sceneHost.append(renderer.domElement);
      await renderer.init();
    }
    step1Times.rendererInitMs = Math.round(performance.now() - tS1);
  };
  const isLocalDevHost = location.hostname === 'localhost' || location.hostname === '127.0.0.1';
  const loadBuildingConfigs = async () => {
    // Production / GitHub Pages / Mobile: load ONE single cached bundle (~40x fewer HTTP requests!)
    if (!isLocalDevHost) {
      try {
        const res = await fetch('./buildings_config_bundle.json');
        if (res.ok) {
          const bundled = await res.json();
          if (bundled && typeof bundled === 'object') {
            Object.assign(staticBuildingConfigs, bundled);
            if (staticBuildingConfigs.trees) applyTreeStudioConfig(staticBuildingConfigs.trees);
            setOutdoorAmenityConfigs(staticBuildingConfigs);
            step1Times.buildingCfgMs = Math.round(performance.now() - tS1);
            return;
          }
        }
      } catch (_) {}
    }
    // Localhost dev (live Building Studio / Amenity Studio edits) or bundle fallback
    await Promise.all(['hq', 'telegram', 'bank', 'vault', 'hermes', 'database', 'oracle', 'documents', 'drive', 'google', 'ai', 'trees', ...ALL_AMENITY_IDS].map(async b => {
      try {
        const url = isLocalDevHost ? `./buildings_config/${b}.json?t=${Date.now()}` : `./buildings_config/${b}.json`;
        const res = await fetch(url, isLocalDevHost ? { cache: 'no-store' } : undefined);
        if (res.ok) staticBuildingConfigs[b] = await res.json();
      } catch (_) {}
    }));
    if (staticBuildingConfigs.trees) applyTreeStudioConfig(staticBuildingConfigs.trees);
    setOutdoorAmenityConfigs(staticBuildingConfigs);
    step1Times.buildingCfgMs = Math.round(performance.now() - tS1);
  };
  const [, , [L, P, opGraph, sysGraph, diskMasterplan]] = await Promise.all([
    initRendererSafe(),
    loadBuildingConfigs(),
    Promise.all([
      fetchJSON('./physical-topology.json?rev=sep_master_plan_v28'),
      fetchJSON('./campus-palette.json?rev=finalPaletteV10'),
      fetchJSON('./operational-graph.json'),
      fetchJSON('./system-graph.json'),
      fetchJSON('./masterplan.json').catch(() => null)
    ]).then(async r => {
      step1Times.jsonMs = Math.round(performance.now() - tS1);
      campusCache = await preloadCampusBinaryCache(r[0], r[1]);
      step1Times.idbCacheMs = campusCache?.preloadMs ?? 0;
      return r;
    }),
    dataConnector.load().then(r => { step1Times.dbMs = Math.round(performance.now() - tS1); return r; })
  ]);
  report.step1Breakdown = step1Times;
  document.body.dataset.step1Breakdown = JSON.stringify(step1Times);

  const tInitDone = performance.now();
  const isWebGPU = !!(renderer.backend && renderer.backend.isWebGPUBackend);
  // Mobile & WebGL2 Fallback Lite Shader Profile:
  // Avoids compiling 200+ heavy triplanar-FBM GLSL shaders & uploading 24 uncompressed PBR textures (fixes 78s WebGL2 freeze & iOS Safari OOM crash!)
  globalThis.__ANPHIM_LITE_SHADERS__ = isMobileOrTablet || !isWebGPU;
  report.backend = isWebGPU ? 'webgpu' : 'webgl2-fallback';
  report.initMs = Math.round(tInitDone - tBoot0);
  document.body.dataset.backend = report.backend;
  document.body.dataset.initMs = String(report.initMs);
  document.body.dataset.liveDb = String(report.liveDatabaseConnections || 0);
  // Real Forward+ ClusteredLighting enabled by default on Desktop WebGPU (pass ?clustered=0 to disable).
  // Prevents DXC from unrolling 150+ streetlamp/car PointLights+SpotLights into all 290 WGSL shaders (slashes F1 from 38s -> ~4-6s!).
  // Kept OFF on Mobile/iPad WebGL2 (which also disables per-lamp/car PointLights so WebGL2 stays lightweight!).
  const hasClusteredLighting = !isMobileOrTablet && isWebGPU && new URLSearchParams(window.location.search).get('clustered') !== '0';
  if (hasClusteredLighting) {
    renderer.lighting = new ClusteredLighting(256, 32, 16, 32);
  }
  console.log(`[STEP 2] ${report.backend.toUpperCase()} + topology + graphs + live data ready in ${Math.round(performance.now() - tBoot0)}ms`);
  bootLoader.mark('1. WebGPU Init + JSON + DB', 18, `Đang dựng địa hình & đường xá (${isWebGPU ? 'WebGPU' : 'WebGL2'})...`);
  report.lightRig = P.lighting;
  report.paletteVersion = P.schemaVersion;
  report.aliasMapping = L.aliasMapping;

  const scene = new T.Scene();
  scene.background = new T.Color(P.colors.sky);
  scene.fog = new T.Fog(P.colors.sky, 460, 1180);

  let csmShadowNode = null;
  let sunRefForDirty = null;
  let perfHud = null;
  const markShadowsDirty = () => {
    renderer.shadowMap.needsUpdate = true;
    if (sunRefForDirty?.shadow) sunRefForDirty.shadow.needsUpdate = true;
    if (csmShadowNode?.lights) {
      for (const cl of csmShadowNode.lights) if (cl.shadow) cl.shadow.needsUpdate = true;
    }
    perfHud?.noteShadowRebuild?.();
  };
  window.markShadowsDirty = markShadowsDirty;

  // AAA Outdoor Sky + Sun IBL (1 PMREM bake at startup on Desktop; skipped on Mobile to avoid iOS Safari HalfFloat FBO hazards!)
  if (!isMobileOrTablet) {
    try {
      const pmrem = new T.PMREMGenerator(renderer);
      const envScene = new T.Scene();
      envScene.background = new T.Color(0x9ecae8);
      const skyPanel = new T.Mesh(
        new T.SphereGeometry(40, 16, 12),
        new T.MeshBasicNodeMaterial({color: 0xdceef8, side: T.BackSide})
      );
      const sunCard = new T.Mesh(
        new T.PlaneGeometry(16, 16),
        new T.MeshBasicNodeMaterial({color: 0xfff5dc})
      );
      sunCard.position.set(-18, 28, 16);
      sunCard.lookAt(0, 0, 0);
      const groundBounce = new T.Mesh(
        new T.PlaneGeometry(80, 80).rotateX(-Math.PI / 2),
        new T.MeshBasicNodeMaterial({color: 0x6f9658})
      );
      groundBounce.position.y = -12;
      envScene.add(skyPanel, sunCard, groundBounce);
      scene.environment = pmrem.fromScene(envScene, 0.04).texture;
      scene.environmentIntensity = 0.34;
      skyPanel.geometry.dispose(); skyPanel.material.dispose();
      sunCard.geometry.dispose(); sunCard.material.dispose();
      groundBounce.geometry.dispose(); groundBounce.material.dispose();
      pmrem.dispose();
    } catch (envErr) {
      console.warn('[BOOT] PMREM skipped:', envErr);
    }
  }

  // Real 4K CC0 360° Day & Night Pure Sky Panoramas in TSL (WGSL + WebGL2 fallback)
  const { skyDome, skyDomeUniforms } = createSkyDomeTSL(P.lighting.sunPosition);
  const skyLoader = new T.TextureLoader();
  const configureSkyTex = tex => {
    tex.colorSpace = T.NoColorSpace;
    tex.wrapS = T.RepeatWrapping;
    tex.wrapT = T.ClampToEdgeWrapping;
    tex.generateMipmaps = false;
    tex.minFilter = T.LinearFilter;
    tex.magFilter = T.LinearFilter;
    return tex;
  };
  if (!isMobileOrTablet) {
    skyLoader.load('./assets/sky_day_puresky.webp', tex => {
      const t = configureSkyTex(tex);
      skyDomeUniforms.uSkyMap.value = t;
      skyDomeUniforms.uSkyLoaded.value = 1;
      archGlassUniforms.uGlassSky.value = t;
      archGlassUniforms.uGlassSkyLoaded.value = 1;
      window.requestRender?.();
    });
    skyLoader.load('./assets/sky_sunset_golden.webp?v=3', tex => {
      const t = configureSkyTex(tex);
      t.colorSpace = T.SRGBColorSpace;
      skyDomeUniforms.uSunsetMap.value = t;
      skyDomeUniforms.uSunsetLoaded.value = 1;
      window.requestRender?.();
    });
    skyLoader.load('./assets/sky_night_milkyway.webp?v=aaa3', tex => {
      const t = configureSkyTex(tex);
      t.colorSpace = T.SRGBColorSpace;
      skyDomeUniforms.uNightMap.value = t;
      skyDomeUniforms.uNightLoaded.value = 1;
      window.requestRender?.();
    });
  }
  skyLoader.load('./assets/moon_full.webp?v=aaa3', tex => {
    tex.colorSpace = T.SRGBColorSpace;
    tex.wrapS = T.ClampToEdgeWrapping;
    tex.wrapT = T.ClampToEdgeWrapping;
    tex.generateMipmaps = true;
    tex.minFilter = T.LinearMipmapLinearFilter;
    tex.magFilter = T.LinearFilter;
    skyDomeUniforms.uMoonMap.value = tex;
    skyDomeUniforms.uMoonLoaded.value = 1;
    window.requestRender?.();
  });
  archGlassUniforms.uGlassSunStrength.value = skyDomeUniforms.uSunStrength.value;
  archGlassUniforms.uGlassSunDir.value.copy(skyDomeUniforms.uSunDir.value);

  // Subtle zero-GPU-cost cinematic sunlit film wash & edge vignette (hidden in Editor/Cutaway)
  if (!document.getElementById('ap-film-wash')) {
    const fw = document.createElement('div');
    fw.id = 'ap-film-wash';
    fw.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2;background:linear-gradient(115deg,rgba(255,223,138,0.085),transparent 42%),radial-gradient(ellipse at 50% 46%,transparent 64%,rgba(16,28,34,0.13) 100%);transition:opacity .35s ease;';
    document.body.append(fw);
  }
  scene.add(skyDome);
  window.__renderStats = () => ({
    backend: report.backend,
    calls: renderer.info.render.drawCalls ?? renderer.info.render.calls ?? 0,
    triangles: renderer.info.render.triangles ?? 0,
    geometries: renderer.info.memory.geometries ?? 0,
    textures: renderer.info.memory.textures ?? 0,
    dpr: renderer.getPixelRatio()
  });

  // Ánh sáng lấy từ campus-palette.json (lighting): hemisphere trời xanh nhạt / đất ấm + sun ấm.
  // Cân chỉnh để cỏ ngoài nắng ra ~#74ab47 và cỏ trong bóng ~#3c6944 (ảnh tham chiếu) với NeutralToneMapping exposure 1.0
  const LR = P.lighting, lightColor = k => new T.Color(P.colors[k] || k);
  const hemi = new T.HemisphereLight(lightColor(LR.skyColor), lightColor(LR.groundColor), LR.hemisphereIntensity * (isMobileOrTablet ? 1.18 : 1.0));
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
      renderer.toneMappingExposure = isMobileOrTablet ? 1.06 : 1.00;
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
  const shadowRes = isMobileOrTablet ? 1024 : LR.shadowMapSize;
  // Default 1-tier Dynamic Shadow Frustum (follows controls.target smoothly at ANY zoom distance — zero shadow loss on close/far zoom,
  // 50% fewer shadow passes & lighter DXC shader compiles; opt-in 2-cascade CSM via ?csm=1)
  const useCSM = new URLSearchParams(window.location.search).get('csm') === '1';
  const csmMapRes = useCSM ? Math.min(shadowRes, 1536) : shadowRes;
  sun.shadow.mapSize.set(csmMapRes, csmMapRes);
  sun.shadow.autoUpdate = false;
  sun.shadow.needsUpdate = true;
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
  sun.shadow.normalBias = 0.048;
  sun.shadow.bias = -0.00022;
  sun.shadow.radius = 2.6;
  sun.shadow.blurSamples = LR.shadowBlurSamples;
  sunRefForDirty = sun;
  // 2-Cascade Smart Shadow Maps (CSMShadowNode): Cascade 0 (~76m) ultra-crisp for HQ/Koi/Walk,
  // Cascade 1 (~380m) full Campus & outer districts — 33% lighter than 3-cascade and debounced during orbit!
  if (useCSM) {
    csmShadowNode = new CSMShadowNode(sun, {
      cascades: 2,
      maxFar: 380,
      lightMargin: 150,
      mode: 'custom',
      customSplitsCallback: (amount, near, far, target) => {
        target.push(0.20, 1.0);
      }
    });
    csmShadowNode.fade = true;
    sun.shadow.shadowNode = csmShadowNode;
  } else if (!globalThis.__ANPHIM_LITE_SHADERS__) {
    // Composite native ShadowNode: dynamic building/character shadows + 1-shot 4K GPU-baked real-leaf tree shadows!
    // (Skipped on Mobile & WebGL2 Lite to avoid allocating 4096x4096 + 2048x2048 DepthTextures -> saves 80MB GPU VRAM!)
    sun.shadow.shadowNode = createBakedTreeShadowNode(sun);
  }
  scene.add(sun);
  scene.add(sun.target);

  // ---- Cinematic Dynamic World Shadows (Anno 1800-inspired golden-afternoon sunlight + camera-following crisp shadow frustum) ----
  let cinematicShadowsOn = true;
  let walkLightMix = 0, walkLightApplied = false;
  const CINEMATIC_SUN_DIR = new T.Vector3(-135, 88, 102).normalize();
  const BASE_SUN_DIR = new T.Vector3(...LR.sunPosition).normalize();
  const activeSunDir = CINEMATIC_SUN_DIR.clone();
  const lastBakedSunDir = CINEMATIC_SUN_DIR.clone();
  let isDraggingSun = false;
  let sunRebakeTimer = null;
  const _baseSkyCol = lightColor(LR.skyColor);
  const _baseGroundCol = lightColor(LR.groundColor);
  const _cinSkyCol = new T.Color('#b6dcff');
  const _cinGroundCol = new T.Color('#778c5a');
  const _shadowForward = new T.Vector3();
  let lastShadowCx = 1e9, lastShadowCz = 1e9, lastShadowR = 0, lastDynamicShadowMs = 0;

  function applyCinematicShadowLighting(walkMix = 0) {
    if (cinematicShadowsOn) {
      hemi.color.copy(_cinSkyCol);
      hemi.groundColor.copy(_cinGroundCol);
      hemi.intensity = LR.hemisphereIntensity * 0.62 * (1 - 0.10 * walkMix);
      sun.intensity = LR.sunIntensity * 1.18 * (1 + 0.08 * walkMix);
    } else {
      hemi.color.copy(_baseSkyCol);
      hemi.groundColor.copy(_baseGroundCol);
      hemi.intensity = LR.hemisphereIntensity * (1 - 0.14 * walkMix);
      sun.intensity = LR.sunIntensity * (1 + 0.14 * walkMix);
    }
  }

  function updateDynamicShadowCamera(viewCam, walking, chaseCam, isMoving, nowMs, force = false, dragging = false) {
    if (!cinematicShadowsOn) return;
    let cx = controls.target.x, cz = controls.target.z;
    if ((walking || chaseCam) && viewCam) {
      viewCam.getWorldDirection(_shadowForward);
      cx = viewCam.position.x + _shadowForward.x * 20;
      cz = viewCam.position.z + _shadowForward.z * 20;
    }
    const targetR = isMobileOrTablet
      ? ((walking || chaseCam) ? 34 : T.MathUtils.clamp(span * 0.92, 58, 115))
      : ((walking || chaseCam) ? 42 : T.MathUtils.clamp(span * 1.42, 74, 215));
    // Tighter shadow bias in close 3rd-person/walk mode eliminates Peter-Panning gap under An Phan's boots!
    sun.shadow.normalBias = (walking || chaseCam) ? 0.012 : 0.048;
    sun.shadow.bias = (walking || chaseCam) ? -0.00010 : -0.00022;
    const moved = Math.hypot(cx - lastShadowCx, cz - lastShadowCz);
    const rChanged = Math.abs(targetR - lastShadowR) > Math.max(16, lastShadowR * 0.28);
    const moveThreshold = Math.max(26, targetR * 0.25);
    if (!force && moved < moveThreshold && !rChanged) return;
    // Zero-stutter motion deferral: never stall the GPU mid-pan or mid-drag with dynamic shadow rebuilds;
    // only refresh during very long pans (>55% frustum every 650ms) and snap-refresh cleanly once motion pauses!
    if (!force && (dragging || isMoving)) {
      if (moved < targetR * 0.55 || nowMs - lastDynamicShadowMs < 650) return;
    }

    // Texel-snap focus center so shadows NEVER shimmer or crawl while panning!
    const texelWorld = (targetR * 2) / Math.max(shadowRes, 512);
    const snapX = Math.round(cx / texelWorld) * texelWorld;
    const snapZ = Math.round(cz / texelWorld) * texelWorld;
    const dist = 360;
    sun.target.position.set(snapX, 0, snapZ);
    sun.target.updateMatrixWorld();
    sun.position.set(
      snapX + activeSunDir.x * dist,
      activeSunDir.y * dist,
      snapZ + activeSunDir.z * dist
    );
    sun.shadow.camera.left = -targetR;
    sun.shadow.camera.right = targetR;
    sun.shadow.camera.bottom = -targetR;
    sun.shadow.camera.top = targetR;
    sun.shadow.camera.near = 10;
    sun.shadow.camera.far = 840;
    sun.shadow.camera.updateProjectionMatrix();
    lastShadowCx = snapX;
    lastShadowCz = snapZ;
    lastShadowR = targetR;
    lastDynamicShadowMs = nowMs;
    markShadowsDirty();
  }

  let worldBackdropRef = null;
  let terrainRef = null;
  let bakedTreeShadowsEnabled = true;
  let bakedTreeShadowReady = false;
  function scheduleTreeShadowRebake(delayMs = 220) {
    if (globalThis.__ANPHIM_LITE_SHADERS__ || !bakedTreeShadowReady) return;
    clearTimeout(sunRebakeTimer);
    sunRebakeTimer = setTimeout(() => {
      sunRebakeTimer = null;
      isDraggingSun = false;
      if (!dayNightRef || dayNightRef.amount >= 0.65 || !cinematicShadowsOn) {
        window.requestRender?.();
        return;
      }
      if (activeSunDir.distanceTo(lastBakedSunDir) > 0.025) {
        report.bakedTreeShadows = bakeStaticTreeShadows(renderer, scene, activeSunDir);
        lastBakedSunDir.copy(activeSunDir);
      }
      if (bakedTreeShadowsEnabled && !cutawayAnimator?.isInspecting) {
        setBakedTreeShadowStrength(Math.max(0, 1 - dayNightRef.amount * 1.45));
      }
      window.requestRender?.();
    }, delayMs);
  }
  window.__setBakedTreeShadowsEnabled = (on) => {
    bakedTreeShadowsEnabled = !!on;
    setBakedTreeShadowStrength(bakedTreeShadowsEnabled && cinematicShadowsOn && !isDraggingSun && !cutawayAnimator?.isInspecting ? Math.max(0, 1 - dayNight.amount * 1.45) : 0);
    window.requestRender?.();
  };
  window.__setBakedFoliageSelfShadow = (on) => {
    setBakedFoliageSelfShadow(!!on);
    window.requestRender?.();
  };
  function setCinematicShadows(enabled) {
    cinematicShadowsOn = Boolean(enabled);
    sun.castShadow = cinematicShadowsOn;
    const activeDir = cinematicShadowsOn ? activeSunDir : BASE_SUN_DIR;
    ghibliWind.uSunDir.value.copy(activeDir);
    worldBackdropRef?.userData?.setSunDir?.(activeSunDir);
    terrainRef?.setSunPosition?.(activeDir.x, activeDir.z);
    if (worldBackdropRef) {
      worldBackdropRef.traverse(o => {
        if (o.userData?.worldShadowCaster) o.castShadow = cinematicShadowsOn;
      });
    }
    if (!cinematicShadowsOn) {
      sun.target.position.set(0, 0, 0);
      sun.target.updateMatrixWorld();
      sun.position.set(...LR.sunPosition);
    } else {
      updateDynamicShadowCamera(camera, false, false, false, performance.now(), true);
    }
    if (!dayNightRef || (dayNightRef.amount < 0.02 && (dayNightRef.golden || 0) < 0.02)) {
      applyCinematicShadowLighting(walkLightMix || 0);
      dayNightRef?.syncDayBaseline?.();
    }
    markShadowsDirty();
    window.requestRender?.();
  }
  window.__setCinematicShadows = setCinematicShadows;

  // Dual-projection Diorama Camera: mặc định Perspective telephoto (FOV 34°) cho chiều sâu parallax thật;
  // chuyển mượt sang Orthographic (Bản đồ phẳng) qua nút Diorama 3D trên thanh camera hoặc ?proj=ortho.
  const PROJ_KEY = 'anphim.world.projection';
  const urlProj = new URLSearchParams(window.location.search).get('proj');
  const savedProj = (() => { try { return localStorage.getItem(PROJ_KEY); } catch { return null; } })();
  let projectionMode = (urlProj === 'ortho' || urlProj === 'diorama')
    ? urlProj
    : (savedProj === 'ortho' ? 'ortho' : 'diorama');
  const DIORAMA_FOV = 34;
  const DIORAMA_TAN = Math.tan(T.MathUtils.degToRad(DIORAMA_FOV * 0.5));
  const dioramaDistForSpan = s => T.MathUtils.clamp(s / (2 * DIORAMA_TAN), 5, 880);

  const camera = new T.PerspectiveCamera(DIORAMA_FOV, innerWidth / (innerHeight || 1), 0.8, 4200);
  camera.left = -100; camera.right = 100; camera.top = 50; camera.bottom = -50;
  const _perspUpdateProj = T.PerspectiveCamera.prototype.updateProjectionMatrix;
  const _orthoUpdateProj = T.OrthographicCamera.prototype.updateProjectionMatrix;
  camera.updateProjectionMatrix = function () {
    if (this.isOrthographicCamera) _orthoUpdateProj.call(this);
    else _perspUpdateProj.call(this);
  };
  camera.isPerspectiveCamera = projectionMode === 'diorama';
  camera.isOrthographicCamera = projectionMode === 'ortho';
  report.projection = projectionMode;

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.maxPolarAngle = Math.PI * 0.47;
  controls.minDistance = 5;
  controls.maxDistance = 900;
  controls.enablePan = true;
  // Horizontal ground-plane panning (Anno 1800 style): keeps target level across the map instead of diving underground/into sky!
  controls.screenSpacePanning = false;
  controls.panSpeed = 1.25;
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
    // Chỉ chuột trái (button === 0) mới được chọn nhà / tương tác vật thể; chuột phải & giữa chỉ dùng di chuyển camera.
    if (e.button !== 0) {
      pointerDown = null;
      return;
    }
    // OrbitControls already received this event; do not start a pick or editor gesture.
    if (cameraTools.matches(':popover-open')) {
      pointerDown = null;
      e.stopImmediatePropagation();
      return;
    }
    pointerDown = [e.clientX, e.clientY];
  });

  let postPipeline = null;
  let usePostPipeline = isWebGPU && !isMobileOrTablet;
  window.__setPostProcessing = v => { usePostPipeline = !!v; window.requestRender?.(); };
  let span = 95, currentView = 'overview';
  const _camDir = new T.Vector3();
  function syncCameraProjection() {
    const w = innerWidth, h = innerHeight || 1;
    camera.aspect = w / h;
    camera.left = -span * w / h / 2;
    camera.right = span * w / h / 2;
    camera.top = span / 2;
    camera.bottom = -span / 2;
    if (camera.isPerspectiveCamera) {
      camera.fov = DIORAMA_FOV;
      camera.near = 0.8;
      camera.far = Math.max(camera.far, 4200);
      _camDir.subVectors(camera.position, controls.target);
      if (_camDir.lengthSq() > 1e-6) {
        _camDir.normalize().multiplyScalar(dioramaDistForSpan(span));
        camera.position.copy(controls.target).add(_camDir);
      }
    } else {
      camera.near = -1800;
      camera.far = Math.max(camera.far, 4200);
    }
    camera.updateProjectionMatrix();
  }
  function setProjectionMode(mode) {
    const next = mode === 'ortho' ? 'ortho' : 'diorama';
    projectionMode = next;
    try { localStorage.setItem(PROJ_KEY, next); } catch (_) {}
    camera.isPerspectiveCamera = next === 'diorama';
    camera.isOrthographicCamera = next === 'ortho';
    camera.zoom = 1;
    if (next === 'ortho') {
      _camDir.subVectors(camera.position, controls.target);
      const len = _camDir.length();
      if (len > 1e-3 && len < 160) {
        camera.position.copy(controls.target).add(_camDir.multiplyScalar(160 / len));
      }
    }
    syncCameraProjection();
    report.projection = next;
    window.requestRender?.();
  }
  window.__setProjectionMode = setProjectionMode;
  window.__getProjectionMode = () => projectionMode;

  function size() {
    const w = innerWidth, h = innerHeight;
    renderer.setSize(w, h);
    if (postPipeline) postPipeline.resize(w, h);
    syncCameraProjection();
  }
  addEventListener('resize', size);

  let dayNightRef = null;
  if (!isMobileOrTablet) {
    postPipeline = createGamePostProcessing(renderer, scene, camera, {
      shadowsDefault: cinematicShadowsOn,
      gtaoDefault: false,
      aaDefault: 'fxaa',
      nightQualityDefault: isWebGPU ? 'high' : 'medium',
      distanceBlurDefault: false,
      distanceBlurStrength: 1.05,
      onShadowsChange: (on) => setCinematicShadows(on),
      onNightQualityChange: (q) => dayNightRef?.setQualityMode?.(q)
    });
    postPipeline.buildHUDControls();
    window.__postPipeline = postPipeline;
  } else {
    console.info('[Perf] Mobile/iPad Ultra-Lite VRAM profile active (WebGL2, shadow 512, pixelRatio <= 1.0, 0 MRT/4K-RT/CubeRT)');
  }

  function setSpan(newSpan) {
    span = newSpan;
    syncCameraProjection();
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
  let editor = null;
  let playerController = null;
  // Anno 1800 Edge-Scroll Camera Pan (mặc định BẬT — rê chuột sát mép/góc màn hình tự trượt camera mượt!)
  let edgeScrollOn = localStorage.getItem('anphim_edge_scroll') !== '0';
  window.__setEdgeScroll = (on) => {
    edgeScrollOn = !!on;
    try { localStorage.setItem('anphim_edge_scroll', edgeScrollOn ? '1' : '0'); } catch (_) {}
  };
  window.__getEdgeScroll = () => edgeScrollOn;

  const director = createCameraDirector({
    camera, controls, domElement: renderer.domElement,
    getSpan: () => span, setSpan,
    districtPads: districtGroundPads(L),
    minSpan: () => cutawayAnimator?.isInspecting ? 3.6 : 6,
    keyboardEnabled: () => !(cutawayAnimator && cutawayAnimator.isInspecting) && !editor?.isEditMode?.() && !cameraModes?.isWalking() && !playerController?.activeCamera?.(),
    edgeScrollEnabled: () => edgeScrollOn && !(cutawayAnimator && cutawayAnimator.isInspecting) && !editor?.isEditMode?.() && !cameraModes?.isWalking() && !playerController?.activeCamera?.(),
    leftDragRotates: () => !editor?.isEditMode?.() || !!(cutawayAnimator && cutawayAnimator.isInspecting),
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
  const terrain = createTerrain(scene, P, L, campusCache);
  postPipeline?.setTerrain?.(terrain);
  bootLoader.mark('2. Dựng địa hình (Terrain + Splatmap)', 30, 'Đang dựng đường giao thông...');
  const roads = await createRoads(scene, P, L, terrain, adapter, report);
  // Single Source of Truth across ALL browsers & GitHub Pages: resolve freshest layout between disk masterplan.json and browser localStorage!
  let initialMasterplan = diskMasterplan || null;
  try {
    const rawLocal = localStorage.getItem('ANPHIM_CAMPUS_STUDIO_STATE_V146');
    if (rawLocal) {
      const localMp = JSON.parse(rawLocal);
      const localTs = Number(localMp?.timestamp || 0);
      const diskTs = Number(diskMasterplan?.timestamp || 0);
      const localRev = Number(localMp?.terrainResetRevision || 0);
      const diskRev = Number(diskMasterplan?.terrainResetRevision || 0);
      if (!diskMasterplan || localRev > diskRev || (localRev === diskRev && localTs > diskTs)) {
        initialMasterplan = localMp;
      }
    }
  } catch {}
  if (initialMasterplan && Array.isArray(initialMasterplan.nativeWalksState) && initialMasterplan.nativeWalksState.length) {
    const skipWalks = new Set(['walk:dropoff-commons', 'walk:arrival-ramp-west', 'walk:arrival-ramp-east']);
    const validWalks = initialMasterplan.nativeWalksState.filter(sw => sw && Array.isArray(sw.points) && sw.points.length >= 2 && !skipWalks.has(sw.id));
    if (validWalks.some(sw => !sw.hidden)) {
      for (let i = roads.paths.length - 1; i >= 0; i--) {
        if (roads.paths[i].class === 1) roads.paths.splice(i, 1);
      }
      for (const sw of validWalks) {
        const pts = sw.points.map(pt => [Number(pt[0]), Number(pt[1])]);
        const curve = new T.CatmullRomCurve3(pts.map(p => new T.Vector3(p[0], 0, p[1])), false, 'centripetal');
        roads.paths.push({
          id: sw.id,
          points: pts,
          width: sw.width || 2.0,
          class: 1,
          hidden: !!sw.hidden,
          curve
        });
      }
    }
  }
  const circulation = createCampusCirculation(roads, L);
  bootLoader.mark('3. Đường giao thông (Roads + SDF)', 38, 'Đang dựng 11 công trình trụ sở...');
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
    // Allow static glowing LED trims (e.g. Reserve stairs/escalators) to batch into 1 draw call; only skip dynamic nightLamp & cutaway shells!
    return !!(m?.userData?.nightLamp || m?.userData?.cutawayAboveSlab || m?.userData?.cutawaySlabFloor);
  };
  let network = null;

  // Chuyển sắc kiểu vẽ tay trên mặt nhà: chân tường sẫm và ấm hơn, lên cao sáng dần (vertex color theo cao độ trong tòa).
  // Cường độ lấy từ campus-palette.json (lighting.faceGradient, 0 = tắt). Vật liệu có texture (biển chữ) giữ nguyên.
  const FACE_GRADIENT = P.lighting.faceGradient ?? 0.24;
  const gradientMaterials = new WeakMap();
  function gradientMaterial(mat) {
    // Không clone nhân đôi pipeline WebGPU (vc:0 + vc:1) cho các vật liệu đã có shader TSL PBR/Kính (travertine, glass, anodized, rooftiles, wood, roof, fabric)!
    if (!FACE_GRADIENT || mat.map || mat.userData?.archSurfaceApplied || !(mat.isMeshStandardMaterial || mat.isMeshStandardNodeMaterial)) return null;
    if (!gradientMaterials.has(mat)) {
      const m = mat.clone();
      m.vertexColors = true;
      // NodeMaterial.clone() automatically preserves archSurface TSL nodes; just layer paintedWash on top!
      paintedWash(m, mat.metalness > 0.05 || mat.userData?.archSurfaceApplied === 'glass');
      gradientMaterials.set(mat, m);
    }
    return gradientMaterials.get(mat);
  }
  // Nét vẽ tay trên mặt nhà (lighting.paintedWash trong campus-palette.json, strength 0 = tắt) bằng TSL.
  const WASH = {strength: 1, warmCool: 0.07, blotch: 0.06, glassSheen: 0.14, ...(P.lighting.paintedWash || {})};
  const sunDir = new T.Vector3(...P.lighting.sunPosition).normalize();
  function paintedWash(material, glass) {
    if (!(WASH.strength > 0)) return;
    applyPaintedWashTSL(material, WASH, sunDir);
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
        if (!o.isMesh || Array.isArray(o.material) || o.userData.noBatch) {
          if (o.isMesh && o.userData?.hqFloor1Glass && !o.material?.userData?.paintedWashApplied) {
            o.material.userData = { ...(o.material.userData || {}), paintedWashApplied: true };
            paintedWash(o.material, true);
          }
          continue;
        }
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
        const shaded = !mat.userData?.preserveVertexColors && (isRoot || container.name === 'hq-f1-solid' || container.name === 'hq-f1-hollow') ? gradientMaterial(mat) : null;
        if (shaded) paintFaceGradient(g, bounds.min.y, boundsH);
        const m = new T.Mesh(g, shaded || mat);
        if (panes.length) m.userData.windowPanes = panes;
        if (rims.length) m.userData.slabRims = rims;
        if (mat.userData?.hqFloor1Glass) m.userData.hqFloor1Glass = true;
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
    setHqWalkPeek?.(false);
    const ca = await ensureCutawayAnimator?.();
    if (ca) {
      insideBuilding = b;
      // Approved interiors get their own left/right panels; other buildings keep the old detail wing.
      const own = buildingPanels && buildingPanels.show(b);
      ca.inspect(b.id, {name: b.name, hostId: b.hostId, view: insideView(b)});
      if (!own) {
        const hud = await ensureCockpitHUD();
        const root = document.getElementById('cockpit-hud-root');
        if (root) root.style.display = 'flex';
        hud?.render(b.id);
      } else {
        const root = document.getElementById('cockpit-hud-root');
        if (root) root.style.display = 'none';
      }
      if (cockpitFrame) cockpitFrame.setInside(b);
    } else {
      const sel = document.querySelector('#selection');
      if (sel) sel.hidden = false;
      const t = document.querySelector('#selected-title');
      if (t) t.textContent = b.name;
    }
    report.lastPicked = b.id;
    network?.select(b.id);
    // Avoid blocking main thread with multi-MB JSON.stringify(report) on every building click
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
      if (c.isMesh && !c.userData?.hqNightShowcase) {
        c.userData.partId = `${type}_part_${counter++}`;
      }
    });
  }

  const campusStudioLights = [];
  const campusNightShowcases = [];
  let getLiveNightAmount = () => 0;
  bindOutdoorStudioLightsSink(campusStudioLights, () => getLiveNightAmount());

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

    // Index toàn bộ part gốc trước khi xóa để nhân bản/đối xứng (addedParts) vẫn lấy được nguồn kể cả khi bản gốc bị xóa
    const meshMap = new Map();
    group.traverse(c => {
      if (c.isMesh && c.userData.partId) {
        meshMap.set(c.userData.partId, c);
      }
    });

    // 1b. Khôi phục các chi tiết mới thêm / nhân bản / đối xứng & Đèn Kiến Trúc Ban Đêm (addedParts)
    if (Array.isArray(config.addedParts) && config.addedParts.length) {
      config.addedParts.forEach(ap => {
        const added = createAddedStudioPart(ap, meshMap, { nightFactor: 0.0, buildingRoot: group });
        if (added) {
          group.add(added);
          meshMap.set(added.userData.partId, added);
          if (added.userData.isStudioLight) {
            campusStudioLights.push(added);
          }
        }
      });
    }

    // 2. Xóa các chi tiết đã bị xóa trong Studio (deletedPartIds) — bảo vệ khung rỗng nội bộ hq-f1-hollow!
    if (config.deletedPartIds && Array.isArray(config.deletedPartIds)) {
      const toRemove = [];
      group.traverse(c => {
        if (c.isMesh && c.parent?.name !== 'hq-f1-hollow' && config.deletedPartIds.includes(c.userData.partId)) {
          toRemove.push(c);
        }
      });
      toRemove.forEach(c => { if (c.parent) c.parent.remove(c); });
    }

    // 3. Tinh chỉnh scale, position, rotation, bo góc & màu sắc/vật liệu các chi tiết đã sửa (modifiedParts)
    if (config.modifiedParts && Array.isArray(config.modifiedParts)) {
      config.modifiedParts.forEach(p => {
        if (!p.partId) return;
        const mesh = meshMap.get(p.partId);
        if (mesh && mesh.isMesh) {
          if (p.position) mesh.position.set(p.position.x, p.position.y, p.position.z);
          if (p.scale) mesh.scale.set(p.scale.x, p.scale.y, p.scale.z);
          if (p.rotation) mesh.rotation.set(p.rotation.x, p.rotation.y, p.rotation.z);
          if (p.visible !== undefined) mesh.visible = p.visible;
          if (p.cornerRadii && hasCornerRounding(p.cornerRadii)) {
            applyPartCornerRounding(mesh, p.cornerRadii);
          }
          if (p.color || p.materialPreset || p.materialScale != null || p.materialRotation != null) {
            applyPartAppearance(mesh, {
              color: p.color || null,
              materialPreset: p.materialPreset || null,
              materialScale: p.materialScale ?? null,
              materialRotation: p.materialRotation ?? null,
              buildingRoot: group
            });
          }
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
      const customGlass = studioCfg?.colors?.glassColor;
      const customAccent = studioCfg?.colors?.accentColor;
      const needsCustomPalette = (customGlass && customGlass.toLowerCase() !== String(P.colors.referenceGlass || '').toLowerCase())
        || (customAccent && customAccent.toLowerCase() !== String(P.colors.brandOrange || '').toLowerCase());
      if (needsCustomPalette) {
        const customP = JSON.parse(JSON.stringify(P));
        if (customGlass) customP.colors.referenceGlass = customGlass;
        if (customAccent) customP.colors.brandOrange = customAccent;
        hqA = createArchitecture(customP);
      }
      let rawBuilding = hqA.HQ();
      tagBuildingPartsForCampus(rawBuilding, 'hq');
      if (studioCfg) {
        rawBuilding = applyStudioConfigToBuilding(rawBuilding, studioCfg);
      }
      // Harvest exact live window & solid CSG boxes AFTER hq.json overrides (before mergeBuilding!)
      syncHqNightShellCutout(rawBuilding);

      const src = mergeBuilding(rawBuilding);
      const compressUpperY = mesh => {
        const p = mesh.geometry?.attributes?.position;
        if (!p) return;
        for (let i = 0; i < p.count; i++) {
          const y = p.getY(i);
          if (y > 5.55) p.setY(i, 5.55 + (y - 5.55) * 0.86);
        }
        p.needsUpdate = true;
        mesh.geometry.computeVertexNormals();
      };
      for (const m of src.children) {
        if (m.userData?.isStudioLight) {
          if (m.position.y > 5.55) m.position.y = 5.55 + (m.position.y - 5.55) * 0.86;
        } else if (m.isMesh) {
          if ((m.userData?.hqNightHideSolid || m.userData?.hqCutoutSolid) && (m.position.x !== 0 || m.position.y !== 0 || m.position.z !== 0)) {
            m.updateMatrix();
            m.geometry = m.geometry.clone().applyMatrix4(m.matrix);
            m.position.set(0, 0, 0);
            m.rotation.set(0, 0, 0);
            m.scale.set(1, 1, 1);
          }
          compressUpperY(m);
        } else if (m.isGroup && m.name === 'hq-anphim-3d-logo') {
          m.position.y = 5.55 + (m.position.y - 5.55) * 0.86;
          m.scale.multiplyScalar(0.86);
        } else if (m.isGroup && m.name === 'hq-night-showcase') {
          m.traverse(sub => { if (sub.isMesh) compressUpperY(sub); });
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
      else if (b.legacyId === 'documents') bldType = 'documents';
      else if (b.legacyId === 'drive') bldType = 'drive';
      else if (b.legacyId === 'google') bldType = 'google';
      else if (b.legacyId === 'ai' || b.style === 'office') bldType = 'ai';

      let currentA = A;
      let studioCfg = bldType ? getStudioConfig(bldType) : null;
      const customGlass = studioCfg?.colors?.glassColor;
      const customAccent = studioCfg?.colors?.accentColor;
      const needsCustomPalette = (customGlass && customGlass.toLowerCase() !== String(P.colors.referenceGlass || '').toLowerCase())
        || (customAccent && customAccent.toLowerCase() !== String(P.colors.brandOrange || '').toLowerCase());
      if (needsCustomPalette) {
        const customP = JSON.parse(JSON.stringify(P));
        if (customGlass) customP.colors.referenceGlass = customGlass;
        if (customAccent) customP.colors.brandOrange = customAccent;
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

      // Harvest Bank's live glass panes & solid shells AFTER bank.json overrides, before mergeBuilding!
      let campusNightMeta = null;
      if (b.legacyId === 'bank' || b.style === 'bank') {
        syncBankNightShellCutout(rawBuilding);
      } else if (b.legacyId !== 'reserve' && b.style !== 'vault') {
        // Enable HQ-style see-through glass + pre-baked 3D interior showcase on ALL other Campus buildings!
        const themeKey = bldType || (String(b.id).startsWith('bld:project:') ? 'project' : (b.legacyId || 'project'));
        campusNightMeta = prepareCampusBuildingNightShowcase(rawBuilding, themeKey);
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
    // Quy chế phân tầng cao độ cố định (Elevation Layer Stack):
    // Tầng 0: Đất (Y_ground) -> Tầng 1: Sân/Đường lát (Y_ground + 0.035m) -> Tầng 2: Đế công trình đè lên mặt sân (Y_paving + 0.002m)
    const PAVING_ELEV = 0.037;
    const finalY = b.style === 'hq'
      ? (b.position[1] + PAVING_ELEV)
      : ((b.legacyId === 'reserve' || b.style === 'vault') ? b.position[1] : (groundY + PAVING_ELEV));
    b.position[1] = finalY;

    g.position.set(b.position[0], finalY, b.position[2]);
    if (b.style === 'hq' && f?.scale && archGlassUniforms.uHqFloorParams?.value) {
      archGlassUniforms.uHqFloorParams.value.set(finalY, 5.55 * f.scale, 2.20 * 0.86 * f.scale, f.scale);
    }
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
    if (b.style === 'hq') updateHqNightShellTransform(g, 0.86);
    if (b.legacyId === 'bank' || b.style === 'bank') updateBankNightShellTransform(g);
    if (b.style !== 'hq' && b.legacyId !== 'bank' && b.style !== 'bank') {
      let cMeta = g.userData?._campusNightMeta || null;
      if (!cMeta) {
        g.traverse(ch => { if (!cMeta && ch.userData?._campusNightMeta) cMeta = ch.userData._campusNightMeta; });
      }
      if (cMeta) {
        const entry = finalizeCampusBuildingNightShowcase(g, cMeta);
        if (entry) campusNightShowcases.push(entry);
      }
    }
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
    const biomesOn = layers.biomes.visible;
    for (const b of biomeControllers) {
      const dOp = b.targetOpacity - b.currentOpacity;
      const dSc = b.targetScale - b.currentScale;
      const changing = Math.abs(dOp) > 0.002 || Math.abs(dSc) > 0.002;
      if (!changing && b._lastBiomesOn === biomesOn && b._settled) continue;
      if (changing) {
        animating = true;
        b.currentOpacity += dOp * 0.14;
        b.currentScale += dSc * 0.14;
        b._settled = false;
      } else {
        b.currentOpacity = b.targetOpacity;
        b.currentScale = b.targetScale;
        b._settled = true;
      }
      b._lastBiomesOn = biomesOn;

      const isVisible = biomesOn && (b.currentOpacity > 0.005);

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

  bootLoader.mark('4. Công trình trụ sở (Buildings)', 50, 'Đang dựng cảnh quan & sân vườn...');
  const landscape = await createLandscape(scene, P, L, terrain, roads.paths, adapter, layers, report, registry, V23, circulation);
  console.log('[STEP 5] landscape created');
  const [, , , modularRoadRoot] = await Promise.all([
    createEcosystemDesign(scene, P, L, terrain, roads, registry, layers, report, A),
    createLandscapePolish(scene, P, L, terrain, roads, registry, layers, report, A),
    createHQGardens(scene, terrain, roads, L, report),
    createModularRoadSystem(scene, terrain, roads, circulation)
  ]);
  bootLoader.mark('5. Cảnh quan & Sân vườn HQ', 60, 'Đang trồng cây xanh, hồ Koi & ez-tree...');
  console.log('[STEP 6] ecosystem, polish, HQ gardens & modular roads created in parallel');
  const cozyNature = createCozyNature(scene, terrain, L, circulation);
  const hqFountain = createHqFountain(scene, terrain, { editable: false });
  if (isMobileOrTablet) {
    // Keep WebGL2 light count invariant across Day/Night toggles (prevents 30s full shader recompile on iPhone/Android!)
    const fLight = hqFountain?.group?.getObjectByName?.('hq-fountain-night-uplight');
    if (fLight && fLight.parent) fLight.parent.remove(fLight);
  }
  const campusLife = createCampusLife(scene, terrain, L, roads);

  // Real-time live sync from Xưởng Tiện Ích 3D (`building-studio.html?mode=amenities&type=a_car_*`)
  // Updates EVERY matching driving car on Campus roads immediately while dragging AND on Save!
  const applyLiveVehicleSyncMsg = (msg) => {
    if (!msg || msg.type !== 'vehicle-config-sync' || !isVehicleAmenityId(msg.amenityId)) return;
    if (msg.data && msg.data.version >= 3) {
      staticBuildingConfigs[msg.amenityId] = msg.data;
      setOutdoorAmenityConfigs({ [msg.amenityId]: msg.data });
      campusLife?.refreshVehicleConfig?.(msg.amenityId, msg.data);
    }
  };
  if (typeof BroadcastChannel !== 'undefined') {
    try {
      const studioSyncCh = new BroadcastChannel(STUDIO_SYNC_CHANNEL);
      studioSyncCh.onmessage = (ev) => applyLiveVehicleSyncMsg(ev.data);
    } catch (_) {}
  }
  window.addEventListener('storage', (ev) => {
    if (ev.key !== STUDIO_SYNC_STORAGE_KEY || !ev.newValue) return;
    try { applyLiveVehicleSyncMsg(JSON.parse(ev.newValue)); } catch (_) {}
  });
  const campusGreenery = await createCampusGreenery(scene, L, terrain, roads, landscape, report, circulation, registry);
  const ezTreeGroves = createEzTreeHeroGroves(scene, terrain, L, roads, circulation, buildingObjects, [
    ...(cozyNature.ezTreePlacements || []),
    ...(campusGreenery.ezTreePlacements || [])
  ]);
  // All world forests now use 100% True-3D Spatial Grid 3-tier LOD `ez-tree` (no 2D impostor billboards needed!)
  bootLoader.mark('6. Hồ Koi, Cây xanh & ez-tree', 70, 'Đang dựng mạng lưới & trình biên tập...');
  report.ezTree = ezTreeGroves.stats;
  cozyNature.mountTreeGroundRings?.(campusGreenery, ezTreeGroves);
  document.querySelectorAll('[data-layer]').forEach(el => {
    const key = el.dataset.layer;
    const layer = key === 'canopy' || key === 'shrubs' ? campusGreenery[key] : layers[key];
    if (layer) el.onchange = () => {
      layer.visible = el.checked;
      if (key === 'canopy' && ezTreeGroves?.root) ezTreeGroves.root.visible = el.checked;
    };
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
  // Package 4: Lazy-load turf.min.js (550 KB) + Campus Editor (363 KB) on first Editor/Grid click or 'E' hotkey (zero boot cost!)
  let turfLoadPromise = null;
  const ensureTurfLoaded = () => {
    if (typeof window !== 'undefined' && window.turf) return Promise.resolve(window.turf);
    if (!turfLoadPromise) {
      turfLoadPromise = new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = './vendor/turf.min.js';
        s.onload = () => resolve(window.turf);
        s.onerror = (e) => { turfLoadPromise = null; reject(e); };
        document.head.appendChild(s);
      });
    }
    return turfLoadPromise;
  };
  const editorOpts = { scene, camera, renderer, controls, terrain, L, P, buildingObjects, clickable, roads, report, sync, views, viewFn: view, registry, layers, router, network, onWalkwaysRebuilt: () => { circulation.syncCampusWalks(); campusLife?.rebuildWalkways?.(); roads?.rebuildStreetLamps?.(); campusGreenery?.rebuildWalkwayLamps?.(); window.__ghibliMeadow?.invalidate?.(); }, nativeGreenerySources: campusGreenery.assetSources, cacheBundle: campusCache, initialMasterplan };
  let realEditor = null;
  let editorLoadPromise = null;
  const lazyEditorAbort = new AbortController();
  const ensureCampusEditor = () => {
    if (realEditor) return Promise.resolve(realEditor);
    if (!editorLoadPromise) {
      editorLoadPromise = Promise.all([ensureTurfLoaded(), import('./campus-editor.js?rev=140')])
        .then(([, m]) => {
          lazyEditorAbort.abort();
          return m.createCampusEditor(editorOpts);
        })
        .then(inst => {
          realEditor = inst;
          window.__campusEditor = inst;
          if (window.__anphimCampus) window.__anphimCampus.editor = inst;
          return inst;
        })
        .catch(err => {
          editorLoadPromise = null;
          console.error('[LazyEditor] Failed to load campus-editor.js:', err);
          throw err;
        });
    }
    return editorLoadPromise;
  };
  editor = {
    isEditMode: () => realEditor?.isEditMode?.() ?? false,
    selectBuilding: (...a) => realEditor?.selectBuilding?.(...a),
    selectCustomObject: (...a) => realEditor?.selectCustomObject?.(...a),
    ensureLoaded: ensureCampusEditor
  };
  window.__campusEditor = editor;
  // Wire lightweight pre-load triggers (aborted automatically the moment campus-editor.js loads, preventing duplicate handlers)
  const _sig = { signal: lazyEditorAbort.signal };
  document.querySelector('#btn-toggle-editor-hud')?.addEventListener('click', () => {
    ensureCampusEditor().then(() => document.querySelector('#btn-toggle-editor-hud')?.click());
  }, _sig);
  document.querySelector('#btn-toggle-edit')?.addEventListener('click', () => {
    ensureCampusEditor().then(() => document.querySelector('#btn-toggle-edit')?.click());
  }, _sig);
  document.querySelectorAll('[data-quick-view]').forEach(btn => {
    btn.addEventListener('click', () => view(btn.dataset.quickView), _sig);
  });
  window.addEventListener('keydown', (e) => {
    if (!e.ctrlKey && !e.metaKey && !e.altKey && (e.code === 'KeyE' || e.key === 'e' || e.key === 'E')) {
      if (['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement?.tagName)) return;
      if (window.__playerController?.isPlaying?.()) return;
      ensureCampusEditor().then(() => document.querySelector('#btn-toggle-editor-hud')?.click());
    }
  }, _sig);
  // Restore masterplan.json (or newer localStorage draft) immediately after Frame 1 on EVERY browser — zero 1s pop-in flash!
  try {
    if (initialMasterplan || localStorage.getItem('ANPHIM_CAMPUS_STUDIO_STATE_V146')) {
      setTimeout(() => { ensureCampusEditor(); }, 60);
    }
  } catch {}
  bootLoader.mark('7. Mạng lưới & Khởi tạo nhanh', 78, 'Đang dựng các Quận khách hàng & Núi biển...');
  console.log('[STEP 9] lazy campus editor proxy ready');

  // --- AAA URBAN PLANNING ENFORCEMENT (1 lần sau districts + 1 lần chốt sau khi rừng viễn cảnh stream xong) ---
  const urbanEngine = createUrbanPlanningEngine(L, terrain);
  window.__urbanEngine = urbanEngine;

  let overlookExplorerRef = null;
  let syncDistrictRoadsRef = null;
  // Client districts around the ring road: deferred right after Frame 1 so boot stays O(1) even with 20+ districts / 200+ DB projects!
  const clientDistricts = createClientDistricts({
    scene, terrain, L, dataConnector, buildingObjects, clickable, initialAccessRoads, circulation, cacheBundle: campusCache,
    deferBuild: true,
    onDistrictsReady: () => {
      optimizeSceneMaterialsAndPipelines(clientDistricts.root);
      if (isMobileOrTablet) clientDistricts.updateLOD?.(camera.position, true);
      syncDistrictRoadsRef?.();
      syncProjectTraffic?.();
      urbanEngine.enforceUrbanSpatialClearance(scene);
      freezeStaticGroup(scene.getObjectByName('client-district-access'));
      markShadowsDirty();
      window.requestRender?.();
    }
  });
  const worldBackdrop = createWorldBackdrop({
    scene, terrain, camera, controls, circulation,
    cacheBundle: campusCache,
    deferScatter: true,
    onScatterReady: () => {
      clientDistricts.clearLand();
      overlookExplorerRef?.clearOverlappingTrees?.();
      urbanEngine.enforceUrbanSpatialClearance(scene);
      if (bakedTreeShadowReady) {
        applyBakedTreeShadowsToScene(scene, terrain);
        report.bakedTreeShadows = bakeStaticTreeShadows(renderer, scene, activeSunDir);
        lastBakedSunDir.copy(activeSunDir);
      }
      markShadowsDirty();
      window.requestRender?.();
    }
  });
  urbanEngine.enforceUrbanSpatialClearance(scene);
  bootLoader.mark('8. Núi biển xa & Chuẩn bị Quận (Stream)', 88, 'Đang tối ưu vật liệu, Pipeline & HUD...');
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
  syncDistrictRoadsRef = syncDistrictRoads;
  clientDistricts.onAccessRoadsRebuilt = () => {
    syncDistrictRoads();
    markShadowsDirty();
  };
  syncDistrictRoads();
  // Group 1: Lazy-load CutawayAnimator + Interior builders (~320 KB) only when user clicks a building or peeks HQ glass
  let realCutaway = null;
  let interiorMods = null;
  let interiorModsPromise = null;
  let cutawayLoadPromise = null;
  let _caDayNight = null, _caGetFrameAspect = null, _caOnFloors = null;
  function ensureInteriorModules() {
    if (interiorMods) return Promise.resolve(interiorMods);
    if (!interiorModsPromise) {
      interiorModsPromise = Promise.all([
        import('./cutaway-animator.js?rev=cutaway_v34'),
        import('./interior-builder.js?rev=interior_v11'),
        import('./building-section.js?rev=section_v10'),
        import('./floor-plans.js')
      ]).then(([ca, ib, bs, fp]) => {
        interiorMods = {
          CutawayAnimator: ca.CutawayAnimator, cutawayFloorY: ca.cutawayFloorY,
          buildFloor: ib.buildFloor, buildInterior: ib.buildInterior, FLOOR_Y: ib.FLOOR_Y,
          planOf: bs.planOf, sectionOf: bs.sectionOf,
          approveSection: fp.approveSection, floorHoles: fp.floorHoles, holedFloor: fp.holedFloor
        };
        return interiorMods;
      }).catch(err => {
        interiorModsPromise = null;
        console.error('[LazyCutaway] Failed to load interior modules:', err);
        throw err;
      });
    }
    return interiorModsPromise;
  }
  function ensureCutawayAnimator() {
    if (realCutaway) return Promise.resolve(realCutaway);
    if (!cutawayLoadPromise) {
      cutawayLoadPromise = ensureInteriorModules().then(({CutawayAnimator}) => {
        const inst = new CutawayAnimator(scene, camera, controls, buildingObjects, setSpan, () => span, director);
        if (_caDayNight) inst.dayNight = _caDayNight;
        if (_caGetFrameAspect) inst.getFrameAspect = _caGetFrameAspect;
        if (_caOnFloors) inst.onFloors = _caOnFloors;
        realCutaway = inst;
        window.__cutawayAnimator = inst;
        return inst;
      }).catch(err => {
        cutawayLoadPromise = null;
        throw err;
      });
    }
    return cutawayLoadPromise;
  }
  cutawayAnimator = {
    get isInspecting() { return !!realCutaway?.isInspecting; },
    get staged() { return !!realCutaway?.staged; },
    get currentInspectedId() { return realCutaway?.currentInspectedId ?? null; },
    set dayNight(v) { _caDayNight = v; if (realCutaway) realCutaway.dayNight = v; },
    get dayNight() { return realCutaway?.dayNight ?? _caDayNight; },
    set getFrameAspect(fn) { _caGetFrameAspect = fn; if (realCutaway) realCutaway.getFrameAspect = fn; },
    set onFloors(fn) { _caOnFloors = fn; if (realCutaway) realCutaway.onFloors = fn; },
    inspect: (...a) => ensureCutawayAnimator().then(c => c.inspect(...a)),
    exit: (...a) => realCutaway?.exit?.(...a),
    setFloor: (...a) => realCutaway?.setFloor?.(...a),
    selectCalendarDay: (...a) => realCutaway?.selectCalendarDay?.(...a),
    buildInterior: (...a) => realCutaway?.buildInterior?.(...a),
    pick: (...a) => realCutaway ? realCutaway.pick(...a) : null,
    getPlayerRoomPose: () => realCutaway?.getPlayerRoomPose?.() ?? null,
    render: (r, draw) => realCutaway ? realCutaway.render(r, draw) : false,
    update: now => realCutaway ? realCutaway.update(now) : false,
    consumeShadowDirty: () => realCutaway ? realCutaway.consumeShadowDirty() : false,
    ensureLoaded: ensureCutawayAnimator
  };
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

  let cockpitHudPromise = null;
  const ensureCockpitHUD = () => {
    if (cockpitHUD) return Promise.resolve(cockpitHUD);
    if (!cockpitHudPromise) {
      cockpitHudPromise = import('./cockpit-hud.js').then(({ CockpitHUD }) => {
        cockpitHUD = new CockpitHUD(
          dataConnector,
          (jumpId) => {
            const b = L.buildings.find(item => item.id === jumpId);
            if (b) inspector(b);
          },
          exitInspect
        );
        return cockpitHUD;
      });
    }
    return cockpitHudPromise;
  };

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
  const syncProjectTraffic = () => {
    campusLife?.syncProjects?.(dataConnector.getRunningProjects(), clientDistricts);
    campusLife?.syncAgents?.(dataConnector.getAgents());
  };
  dataConnector.subscribe(() => { refreshInside(); syncProjectTraffic(); });
  window.__campusLife = campusLife;

  // Deduplicate identical materials & normalize WebGPU pipeline flags BEFORE dayNight scans lamps/windows!
  optimizeSceneMaterialsAndPipelines(scene);

  // Day and night: sky, sun and sky light, lamps, clustered point lights, studio architectural lights, and windows (day-night.js)
  const dayNight = createDayNight({
    scene, sun, hemi, palette: P, groundHeight: terrain.height, windowGlow: nightWindowGlow, skyDomeUniforms,
    studioLights: campusStudioLights,
    updateStudioLights: updateStudioLightsInRoot,
    webgpuClusteredLights: hasClusteredLighting,
    onSunChange: (dir, meta) => {
      activeSunDir.copy(dir);
      const effectiveDir = cinematicShadowsOn ? activeSunDir : BASE_SUN_DIR;
      ghibliWind.uSunDir.value.copy(effectiveDir);
      worldBackdropRef?.userData?.setSunDir?.(activeSunDir);
      terrainRef?.setSunPosition?.(effectiveDir.x, effectiveDir.z);
      if (cinematicShadowsOn && !cutawayAnimator?.isInspecting) {
        updateDynamicShadowCamera(camera, false, false, false, performance.now(), true);
      }
      if (meta?.dragging || meta?.animating) {
        isDraggingSun = true;
        scheduleTreeShadowRebake(220);
      } else if (meta?.final) {
        scheduleTreeShadowRebake(40);
      }
      postPipeline?.syncTimeOfDayUI?.(dayNight);
      window.requestRender?.();
    },
    onChange: () => {
      report.dayNight = dayNight.mode;
      cockpitFrame?.renderDayNight();
      postPipeline?.syncTimeOfDayUI?.(dayNight);
      window.requestRender?.();
      sync();
    }
  });
  getLiveNightAmount = () => dayNight.amount;
  dayNightRef = dayNight;
  activeSunDir.copy(dayNight.sunDir);
  report.dayNight = dayNight.mode;
  window.__dayNight = dayNight;
  window.__setTimeOfDay = (h, opts) => dayNight.setHour(h, opts);
  postPipeline?.syncTimeOfDayUI?.(dayNight);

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
  clientDistricts.onChange = () => { anchorCache.clear(); cockpitFrame.setBuildings(frameBuildings()); syncDistrictRoads(); syncProjectTraffic(); markShadowsDirty(); };
  const overlookExplorer = createOverlookExplorer({scene, terrain});
  overlookExplorerRef = overlookExplorer;
  overlookExplorer.clearOverlappingTrees();
  window.__overlookExplorer = overlookExplorer;
  let realBuildAnimator = null;
  let buildAnimatorPromise = null;
  const ensureBuildAnimator = () => {
    if (realBuildAnimator) return Promise.resolve(realBuildAnimator);
    if (!buildAnimatorPromise) {
      buildAnimatorPromise = import('./build-animator.js?rev=10').then(({ createBuildAnimator }) => {
        realBuildAnimator = createBuildAnimator({
          scene,
          audio: campusAudio,
          onProgress: info => cockpitFrame?.showBuildProgress?.(info),
          onShadowDirty: markShadowsDirty
        });
        window.__buildAnimator = realBuildAnimator;
        return realBuildAnimator;
      });
    }
    return buildAnimatorPromise;
  };
  const buildAnimator = {
    tick: (t) => realBuildAnimator ? realBuildAnimator.tick(t) : false,
    animateProject: (opts) => ensureBuildAnimator().then(ba => ba.animateProject(opts)),
    animateDistrict: (opts) => ensureBuildAnimator().then(ba => ba.animateDistrict(opts))
  };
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
    onExplorer: () => {
      campusAudio.playClick();
      if (cameraModes?.isWalking?.()) cameraModes.setMode('orbit');
      if (cutawayAnimator.isInspecting) exitInspect();
      if (playerController?.isPlaying?.()) {
        playerController.exitPlayMode?.();
        cockpitFrame?.renderExplorerState?.(false);
      } else {
        playerController?.showLobby?.();
      }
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
  // Package 4: Lazy-load Player Controller + Auto-Rig (~139 KB) on first Character/Viewpoint interaction
  const playerOpts = {
    scene,
    terrain,
    roads,
    L,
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
  };
  let realPlayer = null;
  let playerLoadPromise = null;
  const ensurePlayerController = () => {
    if (realPlayer) return Promise.resolve(realPlayer);
    if (!playerLoadPromise) {
      playerLoadPromise = import('./player-controller.js?rev=7')
        .then(m => m.createPlayerController(playerOpts))
        .then(inst => {
          realPlayer = inst;
          window.__playerController = inst;
          return inst;
        })
        .catch(err => {
          playerLoadPromise = null;
          console.error('[LazyPlayer] Failed to load player-controller.js:', err);
          throw err;
        });
    }
    return playerLoadPromise;
  };
  playerController = {
    activeCamera: () => realPlayer?.activeCamera?.() ?? null,
    isPlaying: () => realPlayer?.isPlaying?.() ?? false,
    tick: dt => realPlayer ? realPlayer.tick(dt) : false,
    showLobby: (...a) => ensurePlayerController().then(p => p.showLobby?.(...a)),
    hideLobby: () => realPlayer?.hideLobby?.(),
    exitPlayMode: () => realPlayer?.exitPlayMode?.(),
    enterPlayMode: (...a) => ensurePlayerController().then(p => p.enterPlayMode?.(...a)),
    ensureLoaded: ensurePlayerController
  };
  window.__playerController = playerController;
  cameraModes = createCameraModes({
    camera, controls, director, renderer,
    groundHeight: createPlayerGroundHeight({terrain, clientDistricts, backdropLand: worldBackdrop.getObjectByName('world-land')}),
    homeView: views.overview,
    recentre: () => view('overview'),
    playerController,
    getProjectionMode: () => projectionMode,
    setProjectionMode,
    collidables: () => [...buildingObjects.values()].filter(o => o?.visible),
    isEditing: () => editor.isEditMode() || !!cutawayAnimator?.isInspecting,
    onChange: mode => { if (mode === 'walk') { cockpitFrame.setHovered(null); clientDistricts.setHoveredPlot?.(null); setHoveredBuildingOutline(null); } }
  });
  window.__cameraModes = cameraModes;
  const ghibliMeadow = isMobileOrTablet ? null : createGhibliMeadow({
    renderer, scene, terrain, L, circulation, clientDistricts, buildingObjects,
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

  // Chế độ click chọn tòa nhà (Cockpit / Cutaway — chỉnh trong Settings ⚙️)
  const BUILDING_CLICK_KEY = 'anphim.cockpit.buildingClick';
  let buildingClickEnabled = localStorage.getItem(BUILDING_CLICK_KEY) !== '0';
  window.buildingClickEnabled = buildingClickEnabled;

  window.setBuildingClickEnabled = function(enabled) {
    buildingClickEnabled = !!enabled;
    window.buildingClickEnabled = buildingClickEnabled;
    try { localStorage.setItem(BUILDING_CLICK_KEY, buildingClickEnabled ? '1' : '0'); } catch {}
    cockpitFrame?.renderControls?.();
  };

  // Phím ESC để thoát ngay chế độ Cockpit/Cutaway nếu đang mở
  window.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      if (cutawayAnimator && cutawayAnimator.isInspecting) exitInspect();
    }
  });

  // Pointer picking (chỉ chuột trái button === 0; chuột phải chỉ dùng di chuyển/xoay camera)
  const ray = new T.Raycaster(), mouse = new T.Vector2();
  ray.firstHitOnly = true;
  // Selective three-mesh-bvh acceleration on complex single-material building meshes (NEVER globally on terrain!)
  // Deferred right after First Frame so boot is 0ms blocked by BVH tree construction while clicking is still O(log N)!
  const scheduleBuildingBVH = () => {
    const run = () => {
      let bvhCount = 0;
      const attachBvh = (root) => {
        if (!root) return;
        root.traverse(o => {
          if (!o.isMesh || o.isInstancedMesh || o.isBatchedMesh || o.isSkinnedMesh) return;
          if (Array.isArray(o.material)) return;
          const g = o.geometry;
          if (!g?.attributes?.position || g.attributes.position.count < 256 || g.boundsTree) return;
          try {
            g.boundsTree = new MeshBVH(g);
            o.raycast = acceleratedRaycast;
            bvhCount++;
          } catch {}
        });
      };
      for (const c of clickable) attachBvh(c);
      report.bvhAcceleratedMeshes = bvhCount;
      document.body.dataset.bvhMeshes = String(bvhCount);
    };
    if (typeof requestIdleCallback === 'function') requestIdleCallback(run, { timeout: 600 });
    else setTimeout(run, 150);
  };
  // Flat cached pickable mesh list (theo CloudAI-X threejs-performance: tránh ray.intersectObjects(clickable, true) duyệt đệ quy toàn bộ cây con mỗi lần click/hover!)
  let _flatPickables = [];
  let _flatPickablesVer = -1;
  let _flatPickablesStamp = 0;
  function getFlatPickables() {
    const now = performance.now();
    // Rebuild flat list only when clickable count changes or at most once every 2s
    if (_flatPickablesVer !== clickable.length || now - _flatPickablesStamp > 2000) {
      const list = [];
      for (let i = 0; i < clickable.length; i++) {
        const rootObj = clickable[i];
        if (!rootObj || !rootObj.visible) continue;
        rootObj.traverseVisible(ch => {
          if (ch.isMesh && !ch.isInstancedMesh && ch.geometry) list.push(ch);
        });
      }
      _flatPickables = list;
      _flatPickablesVer = clickable.length;
      _flatPickablesStamp = now;
    }
    return _flatPickables;
  }

  renderer.domElement.addEventListener('pointerup', e => {
    if (e.button !== 0) return;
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
    const hit = ray.intersectObjects(getFlatPickables(), false)[0];
    const carHit = campusLife?.pickCar?.(ray);
    const walkerHit = campusLife?.pickWalker?.(ray);
    if (walkerHit && (!carHit || walkerHit.distance < carHit.distance) && (!hit || walkerHit.distance < hit.distance + 2.4)) {
      campusLife.showWalkerSpeech(walkerHit.walker);
      return;
    }
    if (carHit && (!hit || carHit.distance < hit.distance + 1.2)) {
      campusLife.showCarSpeech(carHit.car);
      return;
    }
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

  // ---- Anno 1800-Style True Screen-Space Hover Silhouette Stroke (ZERO geometry cloning, ZERO facade blotches, 0 idle cost!) ----
  const hoverOutlineGroupCache = new WeakMap();
  const hoverOutlineProxyMat = new T.MeshBasicNodeMaterial({ color: 0xffffff, side: T.DoubleSide, fog: false, toneMapped: false });
  const hoverOutlineHolder = new T.Group();
  hoverOutlineHolder.name = 'building-hover-outline-holder';
  hoverOutlineHolder.visible = false;
  hoverOutlineHolder.raycast = () => {};
  if (postPipeline?.outlineScene) postPipeline.outlineScene.add(hoverOutlineHolder);

  const _outlineInvHost = new T.Matrix4();
  const _outlineRelMat = new T.Matrix4();
  function isEffectivelyVisible(obj, stopAt) {
    let cur = obj;
    while (cur) {
      if (!cur.visible) return false;
      if (cur === stopAt) break;
      cur = cur.parent;
    }
    return true;
  }
  function getOutlineGroupForBuilding(host) {
    let grp = hoverOutlineGroupCache.get(host);
    if (grp) return grp;
    host.updateMatrixWorld(true);
    _outlineInvHost.copy(host.matrixWorld).invert();
    grp = new T.Group();
    grp.raycast = () => {};
    let meshCount = 0;
    host.traverse(o => {
      if (!o.isMesh || o.isInstancedMesh || !o.geometry) return;
      if (!isEffectivelyVisible(o, host)) return;
      if (o.userData?.isFootprint) return;
      const nm = (o.name || '').toLowerCase();
      if (nm.includes('entry-socket') || nm.includes('shadow') || nm.includes('label') || nm.includes('hover') || nm.includes('outline') || nm.includes('ground') || nm.includes('lot-')) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      if (mats.every(m => m && m.transparent && m.opacity < 0.35)) return;
      // Zero geometry cloning: share exact GPU geometry buffer directly in the 1-building silhouette mask scene!
      const m = new T.Mesh(o.geometry, hoverOutlineProxyMat);
      _outlineRelMat.multiplyMatrices(_outlineInvHost, o.matrixWorld);
      _outlineRelMat.decompose(m.position, m.quaternion, m.scale);
      m.frustumCulled = false;
      m.castShadow = false;
      m.receiveShadow = false;
      m.raycast = () => {};
      grp.add(m);
      meshCount++;
    });
    if (!meshCount) return null;
    hoverOutlineGroupCache.set(host, grp);
    return grp;
  }

  let hoveredBuildingHost = null;
  let hoverOutlineActiveGroup = null;
  let hoverOutlineAlpha = 0;
  function setHoveredBuildingOutline(host) {
    if (host === hoveredBuildingHost) return;
    hoveredBuildingHost = host || null;
    document.body.dataset.hoverOutline = hoveredBuildingHost ? (hoveredBuildingHost.name || hoveredBuildingHost.userData?.buildingId || 'building') : '';
    if (hoveredBuildingHost) {
      const grp = getOutlineGroupForBuilding(hoveredBuildingHost);
      if (grp) {
        if (hoverOutlineActiveGroup && hoverOutlineActiveGroup !== grp) {
          hoverOutlineHolder.remove(hoverOutlineActiveGroup);
        }
        if (hoverOutlineActiveGroup !== grp) {
          hoverOutlineHolder.add(grp);
          hoverOutlineActiveGroup = grp;
        }
        hoveredBuildingHost.updateMatrixWorld(true);
        hoveredBuildingHost.matrixWorld.decompose(hoverOutlineHolder.position, hoverOutlineHolder.quaternion, hoverOutlineHolder.scale);
        hoverOutlineHolder.updateMatrixWorld(true);
        hoverOutlineHolder.visible = true;
      }
      window.requestRender?.();
    } else if (hoverOutlineAlpha > 0.005) {
      window.requestRender?.();
    }
  }
  window.__setHoveredBuildingOutline = setHoveredBuildingOutline;

  const _hoverBox = new T.Box3();
  const _hoverCorner = new T.Vector3();
  function updateHoverOutlineScreenBounds(viewCam) {
    if (!hoveredBuildingHost || !viewCam || !postPipeline?.setHoverOutlineBounds) return;
    let box = hoveredBuildingHost.userData._hoverWorldBox;
    if (!box) {
      box = new T.Box3().setFromObject(hoveredBuildingHost);
      hoveredBuildingHost.userData._hoverWorldBox = box;
    }
    if (box.isEmpty()) {
      postPipeline.setHoverOutlineBounds(0, 0, 1, 1);
      return;
    }
    let minU = 1, minV = 1, maxU = 0, maxV = 0;
    const xs = [box.min.x, box.max.x], ys = [box.min.y, box.max.y], zs = [box.min.z, box.max.z];
    for (let xi = 0; xi < 2; xi++) for (let yi = 0; yi < 2; yi++) for (let zi = 0; zi < 2; zi++) {
      _hoverCorner.set(xs[xi], ys[yi], zs[zi]).project(viewCam);
      if (_hoverCorner.z > 1.0 || _hoverCorner.z < -1.0) {
        postPipeline.setHoverOutlineBounds(0, 0, 1, 1);
        return;
      }
      const u = (_hoverCorner.x + 1) * 0.5;
      const v = (1 - _hoverCorner.y) * 0.5;
      if (u < minU) minU = u;
      if (u > maxU) maxU = u;
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
    }
    const pad = 0.03;
    postPipeline.setHoverOutlineBounds(
      Math.max(0, minU - pad),
      Math.max(0, minV - pad),
      Math.min(1, maxU + pad),
      Math.min(1, maxV + pad)
    );
  }

  function tickBuildingHoverOutline(viewCam, dtSec, blocked) {
    const target = (!blocked && !_pointerDragging && hoveredBuildingHost && hoverOutlineActiveGroup) ? 1 : 0;
    const prev = hoverOutlineAlpha;
    if (Math.abs(target - hoverOutlineAlpha) > 0.002) {
      hoverOutlineAlpha += (target - hoverOutlineAlpha) * Math.min(1, dtSec * 14);
      if (Math.abs(target - hoverOutlineAlpha) < 0.004) hoverOutlineAlpha = target;
    }
    if (hoverOutlineAlpha <= 0.002) {
      hoverOutlineHolder.visible = false;
      postPipeline?.setHoverOutlineOpacity?.(0);
      return Math.abs(hoverOutlineAlpha - prev) > 0.0005;
    }
    hoverOutlineHolder.visible = true;
    updateHoverOutlineScreenBounds(viewCam);
    postPipeline?.setHoverOutlineOpacity?.(hoverOutlineAlpha * 0.96);
    return Math.abs(hoverOutlineAlpha - prev) > 0.0005;
  }

  renderer.domElement.addEventListener('pointerdown', () => {
    if (hoveredBuildingHost) setHoveredBuildingOutline(null);
  }, { passive: true });
  renderer.domElement.addEventListener('pointerleave', () => {
    if (hoveredBuildingHost) setHoveredBuildingOutline(null);
  }, { passive: true });
  renderer.domElement.addEventListener('wheel', () => {
    if (hoveredBuildingHost) setHoveredBuildingOutline(null);
  }, { passive: true });

  // Hover: NEW empty lots/areas and non-facility project buildings show hover feedback; every building gets crisp Anno-style 3D stroke!
  let hoverAt = 0;
  renderer.domElement.addEventListener('pointermove', e => {
    if (e.buttons || performance.now() - hoverAt < 60) return;
    hoverAt = performance.now();
    if (editor.isEditMode() || cameraModes?.isWalking() || playerController?.activeCamera?.()) {
      setHoveredBuildingOutline(null);
      return;
    }
    let hoveredTarget = null;
    let hoveredHost = null;
    if (!cutawayAnimator.isInspecting) {
      const rect = renderer.domElement.getBoundingClientRect();
      mouse.set((e.clientX - rect.left) / rect.width * 2 - 1, -(e.clientY - rect.top) / rect.height * 2 + 1);
      ray.setFromCamera(mouse, camera);
      let o = ray.intersectObjects(getFlatPickables(), false)[0]?.object;
      let cur = o;
      while (cur && !cur.userData.binding && !cur.userData.newLotSlot && !cur.userData.newClientSlot) cur = cur.parent;
      hoveredTarget = cur?.userData.newLotSlot || cur?.userData.newClientSlot || cur?.userData.binding || null;
      if (hoveredTarget && hoveredTarget.lotNumber == null && hoveredTarget.kind !== 'new-client') {
        hoveredHost = buildingObjects.get(hoveredTarget.hostId || hoveredTarget.id) || cur || null;
      }
    }
    cockpitFrame.setHovered(hoveredTarget);
    setHoveredBuildingOutline(hoveredHost);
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
    setHoveredBuildingOutline(null);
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

  document.querySelector('#photo').onclick = async () => {
    const { composeCapture } = await import('./capture.js?rev=hq9');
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

  // Lazy-build circulation debug overlay only when user turns it ON (saves startup time since hidden by default!)
  window.rebuildCirculationNetwork = () => { if (debug.visible) rebuildCirculationNetwork(); };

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
  const IDLE_RENDER_MS = 32, ACTIVE_AFTER_INPUT_MS = 1200, REPORT_MS = 1000, SHADOW_CRANE_MS = 12000;
  let slowReports = 0, fastReports = 0;
  let activeUntil = 0, lastRender = 0, lastReport = 0, lastShadowUpdate = 0, initialSyncDone = false;
  const keepRendering = () => { activeUntil = performance.now() + ACTIVE_AFTER_INPUT_MS; };
  ['pointerdown', 'pointermove', 'pointerup', 'wheel', 'keydown', 'keyup', 'click', 'input', 'change', 'resize']
    .forEach(type => addEventListener(type, keepRendering, {capture: true, passive: true}));
  window.requestRender = keepRendering;
  // True O(1) Progressive Boot:
  // Render HQ Campus Core on Frame 1 FIRST so Desktop & Mobile open in seconds; stream distant world forests,
  // 11 client districts, 4K baked tree shadows, and lazy Cutaway interiors right AFTER Frame 1 paints!
  try {
    syncProjectTraffic();
  } catch (e) { console.warn('[BOOT] initial syncProjectTraffic warning:', e); }

  // WebGPU material dedup pass for the HQ Campus Core BEFORE static batching & Frame 1!
  report.sceneAudit = optimizeSceneMaterialsAndPipelines(scene);
  // Static geometry merge (`useBatchedMesh: false`) avoids creating separate WebGPU BatchedMesh pipelines
  // per prop bucket (three.webgpu.js hashes `_matricesTexture.uuid`), slashing first-frame shader compiles!
  {
    let propBatches = 0;
    // Keep HQ-final-art-pass-gardens-smooth unbatched so HQ parking bays, 1-way arrows & U-turn asphalt stay linked to terrain.onHeightSync
    // and retain their per-mesh keepInArrivalZone tags (prevents urban-planning-engine from purging merged bay stripes!).
    scene.traverse(o => {
      if (o.name?.startsWith('landmarks:') || o.name?.startsWith('scenery:')) {
        propBatches += batchStaticGroup(o, { useBatchedMesh: false, minBatchSize: 2 });
      }
    });
    report.batchedPropGroups = propBatches;
  }
  bootLoader.mark('9. Tối ưu Vật liệu, Pipeline & HUD', 95, 'Đang biên dịch Shader TSL & vẽ khung hình đầu...');
  const bootMs = Math.round(performance.now() - tBoot0);
  report.bootMs = bootMs;
  document.body.dataset.backend = report.backend;
  document.body.dataset.bootMs = String(bootMs);
  document.body.dataset.ezTree = JSON.stringify(report.ezTree || null);
  document.body.dataset.bvhMeshes = String(report.bvhAcceleratedMeshes || 0);
  document.body.dataset.batchedPropGroups = String(report.batchedPropGroups || 0);
  document.body.dataset.liveDb = String(report.liveDatabaseConnections || 0);
  console.log(`[STEP 3] Campus scene ready in ${bootMs}ms (${report.backend})`);
  let firstFrameCaptured = false;
  for (const name of ['continuous-ground', 'world-backdrop', 'client-district-access', 'anphim-modular-road-network', 'cozy-nature-layer', 'HQ-final-art-pass-gardens-smooth', 'world-land', 'ez-tree-hero-groves']) {
    freezeStaticGroup(scene.getObjectByName(name));
  }
  for (const bObj of buildingObjects.values()) freezeStaticGroup(bObj);
  scene.traverse(o => {
    if (o.name?.startsWith('landmarks:') || o.name?.startsWith('scenery:')) freezeStaticGroup(o);
  });
  // Smart World Shadow Culler: keep crisp shadows on ALL real buildings, bridges, hero trees & landmarks across the map;
  // disable castShadow only on tiny sub-1.05m props, signs, and decorative ground clutter so shadow pass stays ultra-fast!
  {
    const sb = new T.Box3(), sz = new T.Vector3(), sc = new T.Vector3();
    scene.updateMatrixWorld(true);
    scene.traverse(o => {
      if (!o.isMesh || !o.castShadow) return;
      if (o.isInstancedMesh || o.isBatchedMesh || o.userData?.worldShadowCaster) return;
      if (o.name?.includes('sign') || o.parent?.name?.includes('sign') || o.parent?.name?.startsWith('scenery:')) {
        o.castShadow = false;
        return;
      }
      sb.setFromObject(o);
      if (!isFinite(sb.min.x)) return;
      sb.getSize(sz);
      sb.getCenter(sc);
      const maxDim = Math.max(sz.x, sz.y, sz.z);
      const distFromCampus = Math.hypot(sc.x, sc.z);
      if (maxDim < 1.05 || distFromCampus > 680) o.castShadow = false;
    });
  }
  worldBackdropRef = worldBackdrop;
  terrainRef = terrain;
  setCinematicShadows(cinematicShadowsOn);
  keepRendering();
  markShadowsDirty();

  // ---- HQ & Bank Night Showcase Sync (Distance LOD: golden windows far, 3D interior near) + Daytime Walk Glass Peek ----
  let hqNightShowcaseActive = false;
  let hqNightNear = true;
  let bankNightNear = true;
  const NIGHT_INTERIOR_IN = 120;
  const NIGHT_INTERIOR_OUT = 128;
  let hqWalkPeekOn = false;
  let hqWalkPeekAlpha = 0;
  let bankWalkPeekOn = false;
  let bankWalkPeekAlpha = 0;
  const _bankCamLocal = new T.Vector3();
  const BANK_F1_WINGS = [
    [-5.35, 5.35, -4.05, 3.05], // Main Banking Hall
    [ 5.15, 8.30, -3.75, 2.18]  // Right Executive CFO VIP Wing
  ];
  let hqDoorOpen = 0;
  let hqDoorParts = null;

  // Exact local-space footprints [minX, maxX, minZ, maxZ] of HQ's 3 Floor-1 wings (Left Wing, Lobby, Right Wing)
  const HQ_F1_WINGS = [
    [-12.65, 1.10, -10.15, 7.98],  // Left Wing
    [-4.95, 3.65, 2.20, 9.30],     // Entrance Lobby
    [1.10, 12.76, -10.15, 10.98],  // Right Wing
  ];
  const _hqCamLocal = new T.Vector3();

  function resolveHqDoorParts(host) {
    if (hqDoorParts && hqDoorParts.host === host) return hqDoorParts;
    const fixedPane = host.getObjectByName('hq-entrance-fixed-pane');
    const doorGroup = host.getObjectByName('hq-entrance-doors');
    const doorLeft = doorGroup?.getObjectByName('hq-door-left');
    const doorRight = doorGroup?.getObjectByName('hq-door-right');
    if (!fixedPane || !doorGroup || !doorLeft || !doorRight) return null;
    hqDoorParts = { host, fixedPane, doorGroup, doorLeft, doorRight };
    return hqDoorParts;
  }

  function updateHqAutoDoors(host, walking, chaseCam, inEdit, viewCam, dt) {
    const dp = resolveHqDoorParts(host);
    if (!dp) return false;
    let target = 0;
    if ((walking || chaseCam) && !inEdit && !cutawayAnimator?.isInspecting) {
      const refPos = chaseCam && playerController?.getPosition?.() ? playerController.getPosition() : viewCam.position;
      _hqCamLocal.copy(refPos);
      host.worldToLocal(_hqCamLocal);
      const doorDist = Math.hypot(_hqCamLocal.x - (-0.65), _hqCamLocal.z - 9.30) * (host.scale.x || 1);
      if (doorDist < 6.5 && _hqCamLocal.y > -1.0 && _hqCamLocal.y < 6.0) target = 1;
    }
    const prev = hqDoorOpen;
    hqDoorOpen += (target - hqDoorOpen) * Math.min(1, dt * 6.5);
    if (Math.abs(target - hqDoorOpen) < 0.004) hqDoorOpen = target;
    const isOpen = hqDoorOpen > 0.008;
    dp.fixedPane.visible = !isOpen;
    dp.doorGroup.visible = isOpen;
    if (isOpen) {
      // Smooth cubic ease-out slide (±1.12m) opening a clean 2.24m wide walk-through doorway!
      const e = 1 - Math.pow(1 - hqDoorOpen, 3);
      dp.doorLeft.position.x = -1.12 * e;
      dp.doorRight.position.x = 1.12 * e;
    }
    return Math.abs(hqDoorOpen - prev) > 0.0008;
  }

  function syncHqNightShowcaseCampus(force = false) {
    // Mobile Edition uses opaque stylized golden-amber night glass (zero invisible 3D interior rooms or extra lights!)
    if (isMobileOrTablet) return;
    const wantNight = !!(dayNight && dayNight.amount > 0.45);
    const activeCam = playerController?.activeCamera?.() || (cameraModes ? cameraModes.activeCamera() : camera);
    const host = buildingObjects.get('bld:facility:hq');
    const bankHost = buildingObjects.get('bld:facility:bank');
    const camZoom = activeCam?.isOrthographicCamera ? Math.max(0.25, activeCam.zoom || 1) : 1;
    const distHq = (host && activeCam) ? activeCam.position.distanceTo(host.position) / camZoom : 0;
    const distBank = (bankHost && activeCam) ? activeCam.position.distanceTo(bankHost.position) / camZoom : 0;
    const nextHqNear = wantNight ? (hqNightNear ? distHq < NIGHT_INTERIOR_OUT : distHq < NIGHT_INTERIOR_IN) : false;
    const nextBankNear = wantNight ? (bankNightNear ? distBank < NIGHT_INTERIOR_OUT : distBank < NIGHT_INTERIOR_IN) : false;

    let anyCampusChanged = false;
    for (const entry of campusNightShowcases) {
      const dist = (entry.root && activeCam) ? activeCam.position.distanceTo(entry.root.position) / camZoom : 999;
      const nextNear = wantNight ? (entry.nightNear ? dist < NIGHT_INTERIOR_OUT : dist < NIGHT_INTERIOR_IN) : false;
      const rp = entry.root?.position;
      const txKey = rp ? `${rp.x.toFixed(3)},${rp.y.toFixed(3)},${rp.z.toFixed(3)},${entry.root.rotation.y.toFixed(4)}` : '';
      const moved = txKey !== entry._lastTxKey;
      if (force || wantNight !== hqNightShowcaseActive || nextNear !== entry.nightNear) {
        entry.nightNear = nextNear;
        if (wantNight) {
          entry.walkAlpha = 0;
          entry.walkOn = false;
          setCampusBuildingWalkFade(entry, 0);
        }
        setCampusNightShowcaseState(entry, (wantNight && entry.nightNear) || entry.walkOn);
        entry._lastTxKey = txKey;
        anyCampusChanged = true;
      } else if (moved && ((wantNight && entry.nightNear) || entry.walkOn)) {
        updateCampusBuildingNightShellTransform(entry);
        entry._lastTxKey = txKey;
      }
    }

    if (!force && !anyCampusChanged && wantNight === hqNightShowcaseActive && nextHqNear === hqNightNear && nextBankNear === bankNightNear) return;
    hqNightShowcaseActive = wantNight;
    hqNightNear = nextHqNear;
    bankNightNear = nextBankNear;
    if (hqNightShowcaseActive) {
      // At Night: distance LOD handles glass (72m..118m golden glow <-> see-through 3D interior)
      hqWalkPeekAlpha = 0;
      hqWalkPeekOn = false;
      bankWalkPeekAlpha = 0;
      bankWalkPeekOn = false;
      if (archGlassUniforms.uHqGlassWalkFade) archGlassUniforms.uHqGlassWalkFade.value = 0;
      if (archGlassUniforms.uBankGlassWalkFade) archGlassUniforms.uBankGlassWalkFade.value = 0;
    }
    if (host) setHqNightShowcaseState(host, (hqNightShowcaseActive && hqNightNear) || hqWalkPeekOn, 0.86);
    if (bankHost) setBankNightShowcaseState(bankHost, (hqNightShowcaseActive && bankNightNear) || bankWalkPeekOn);
  }

  function applyHqDayWalkGlass(host, alpha) {
    const active = !hqNightShowcaseActive && alpha > 0.004;
    if (active !== hqWalkPeekOn) {
      hqWalkPeekOn = active;
      setHqNightShowcaseState(host, hqNightShowcaseActive || hqWalkPeekOn, 0.86);
    }
    if (archGlassUniforms.uHqGlassWalkFade) {
      archGlassUniforms.uHqGlassWalkFade.value = active ? Math.pow(alpha, 1.85) : 0;
    }
  }

  function applyBankDayWalkGlass(bankHost, alpha) {
    const active = !hqNightShowcaseActive && alpha > 0.004;
    if (active !== bankWalkPeekOn) {
      bankWalkPeekOn = active;
      setBankNightShowcaseState(bankHost, hqNightShowcaseActive || bankWalkPeekOn);
    }
    if (archGlassUniforms.uBankGlassWalkFade) {
      archGlassUniforms.uBankGlassWalkFade.value = active ? Math.pow(alpha, 1.85) : 0;
    }
  }

  function setHqWalkPeek(enable) {
    if (enable) return;
    hqWalkPeekAlpha = 0;
    bankWalkPeekAlpha = 0;
    const host = buildingObjects.get('bld:facility:hq');
    if (host) applyHqDayWalkGlass(host, 0);
    const bankHost = buildingObjects.get('bld:facility:bank');
    if (bankHost) applyBankDayWalkGlass(bankHost, 0);
    for (const entry of campusNightShowcases) {
      entry.walkAlpha = 0;
      if (entry.walkOn) {
        entry.walkOn = false;
        setCampusNightShowcaseState(entry, hqNightShowcaseActive && entry.nightNear);
      }
      setCampusBuildingWalkFade(entry, 0);
    }
    window.requestRender?.();
  }

  const _campusWalkCamLocal = new T.Vector3();
  function updateCampusBuildingsWalkPeek(walking, chaseCam, inEdit, viewCam, dt) {
    let anyMoved = false;
    for (const entry of campusNightShowcases) {
      if (hqNightShowcaseActive || !walking || chaseCam || inEdit || cutawayAnimator?.isInspecting) {
        if (entry.walkAlpha > 0 || entry.walkOn) {
          entry.walkAlpha = 0;
          entry.walkOn = false;
          setCampusBuildingWalkFade(entry, 0);
          setCampusNightShowcaseState(entry, hqNightShowcaseActive && entry.nightNear);
          anyMoved = true;
        }
        continue;
      }
      const frameRef = entry.frameRef || entry.root;
      const lb = entry.meta?.localSolidBox;
      if (!frameRef || !lb) continue;
      _campusWalkCamLocal.copy(viewCam.position);
      frameRef.worldToLocal(_campusWalkCamLocal);
      const dx = Math.max(lb.min.x - _campusWalkCamLocal.x, 0, _campusWalkCamLocal.x - lb.max.x);
      const dz = Math.max(lb.min.z - _campusWalkCamLocal.z, 0, _campusWalkCamLocal.z - lb.max.z);
      const edgeDist = Math.hypot(dx, dz) * (entry.root.scale.x || 1);
      const target = T.MathUtils.clamp((4.2 - edgeDist) / (4.2 - 0.5), 0, 1);
      const prev = entry.walkAlpha;
      entry.walkAlpha += (target - entry.walkAlpha) * Math.min(1, dt * 6.5);
      if (Math.abs(target - entry.walkAlpha) < 0.002) entry.walkAlpha = target;
      const active = entry.walkAlpha > 0.004;
      if (active !== entry.walkOn) {
        entry.walkOn = active;
        setCampusNightShowcaseState(entry, hqNightShowcaseActive || entry.walkOn);
      }
      setCampusBuildingWalkFade(entry, entry.walkAlpha);
      if (Math.abs(entry.walkAlpha - prev) > 0.0005) anyMoved = true;
    }
    return anyMoved;
  }

  function updateBankWalkPeek(walking, chaseCam, inEdit, viewCam, dt) {
    const bankHost = buildingObjects.get('bld:facility:bank');
    if (!bankHost) return false;
    if (hqNightShowcaseActive || !walking || chaseCam || inEdit || cutawayAnimator?.isInspecting) {
      if (bankWalkPeekAlpha > 0 || bankWalkPeekOn) {
        bankWalkPeekAlpha = 0;
        applyBankDayWalkGlass(bankHost, 0);
        return true;
      }
      return false;
    }
    const frameRef = bankHost.getObjectByName('bank-night-showcase') || bankHost;
    _bankCamLocal.copy(viewCam.position);
    frameRef.worldToLocal(_bankCamLocal);
    let minLocalDist = Infinity;
    for (const [x0, x1, z0, z1] of BANK_F1_WINGS) {
      const dx = Math.max(x0 - _bankCamLocal.x, 0, _bankCamLocal.x - x1);
      const dz = Math.max(z0 - _bankCamLocal.z, 0, _bankCamLocal.z - z1);
      const d = Math.hypot(dx, dz);
      if (d < minLocalDist) minLocalDist = d;
    }
    const edgeDist = minLocalDist * (bankHost.scale.x || 1);
    const target = T.MathUtils.clamp((4.2 - edgeDist) / (4.2 - 0.5), 0, 1);
    const prev = bankWalkPeekAlpha;
    bankWalkPeekAlpha += (target - bankWalkPeekAlpha) * Math.min(1, dt * 6.5);
    if (Math.abs(target - bankWalkPeekAlpha) < 0.002) bankWalkPeekAlpha = target;
    applyBankDayWalkGlass(bankHost, bankWalkPeekAlpha);
    return Math.abs(bankWalkPeekAlpha - prev) > 0.0005;
  }

  function updateHqWalkPeek(walking, chaseCam, inEdit, viewCam, dt) {
    const bankMoved = updateBankWalkPeek(walking, chaseCam, inEdit, viewCam, dt);
    const campusMoved = updateCampusBuildingsWalkPeek(walking, chaseCam, inEdit, viewCam, dt);
    const host = buildingObjects.get('bld:facility:hq');
    if (!host) return bankMoved || campusMoved;
    const doorMoved = updateHqAutoDoors(host, walking, chaseCam, inEdit, viewCam, dt);
    // At Night or outside Walk Mode: do nothing to HQ glass (Night stays fixed at 75%!)
    if (hqNightShowcaseActive || !walking || chaseCam || inEdit || cutawayAnimator?.isInspecting) {
      if (hqWalkPeekAlpha > 0 || hqWalkPeekOn) {
        hqWalkPeekAlpha = 0;
        applyHqDayWalkGlass(host, 0);
        return true;
      }
      return doorMoved || bankMoved || campusMoved;
    }
    // Daytime Walk Mode: >= 4.2m away -> 100% reflective opaque; 4.2m -> 0.5m smoothly eases glass opacity to ~45%!
    _hqCamLocal.copy(viewCam.position);
    host.worldToLocal(_hqCamLocal);
    let minLocalDist = Infinity;
    for (const [x0, x1, z0, z1] of HQ_F1_WINGS) {
      const dx = Math.max(x0 - _hqCamLocal.x, 0, _hqCamLocal.x - x1);
      const dz = Math.max(z0 - _hqCamLocal.z, 0, _hqCamLocal.z - z1);
      const d = Math.hypot(dx, dz);
      if (d < minLocalDist) minLocalDist = d;
    }
    const edgeDist = minLocalDist * (host.scale.x || 1);
    const target = T.MathUtils.clamp((4.2 - edgeDist) / (4.2 - 0.5), 0, 1);
    const prev = hqWalkPeekAlpha;
    hqWalkPeekAlpha += (target - hqWalkPeekAlpha) * Math.min(1, dt * 6.5);
    if (Math.abs(target - hqWalkPeekAlpha) < 0.002) hqWalkPeekAlpha = target;
    applyHqDayWalkGlass(host, hqWalkPeekAlpha);
    return doorMoved || bankMoved || Math.abs(hqWalkPeekAlpha - prev) > 0.0005;
  }

  const frameTimes = [];
  let previous = performance.now();
  const showRuntimeGpuBanner = (msg) => {
    if (typeof document === 'undefined' || document.getElementById('ap-gpu-err-banner')) return;
    const b = document.createElement('div');
    b.id = 'ap-gpu-err-banner';
    b.style.cssText = 'position:fixed;top:64px;left:50%;transform:translateX(-50%);z-index:99999;max-width:min(92vw,420px);background:rgba(15,23,42,.95);color:#fecaca;border:1.5px solid #f87171;border-radius:14px;padding:10px 14px;font:600 12px/1.4 system-ui;box-shadow:0 12px 30px rgba(0,0,0,.45);display:flex;align-items:center;gap:10px;';
    b.innerHTML = `<span style="flex:1;word-break:break-word">⚠️ ${String(msg).replace(/[<>&]/g, '')}</span><button onclick="location.reload()" style="background:#f59e0b;color:#111;border:0;border-radius:8px;padding:6px 10px;font-weight:800;cursor:pointer;flex:none">Tải lại</button>`;
    document.body.appendChild(b);
  };
  renderer.domElement?.addEventListener?.('webglcontextlost', e => {
    e.preventDefault();
    report.errors.push('webglcontextlost');
    showRuntimeGpuBanner('Trình duyệt tạm ngắt ngữ cảnh đồ họa WebGL (thiếu RAM GPU). Bấm Tải lại.');
  });
  let renderErrorLogged = false;
  const drawCampus = () => {
    const cam = playerController?.activeCamera?.() || (cameraModes ? cameraModes.activeCamera() : camera);
    if (postPipeline && usePostPipeline) {
      try {
        postPipeline.setCamera(cam);
        postPipeline.render();
      } catch (renderErr) {
        if (!document.body.dataset.renderError) {
          console.error('[ANPHIM RENDER PIPELINE ERROR]', renderErr);
          document.body.dataset.renderError = (renderErr?.stack || renderErr?.message || String(renderErr)).slice(0, 600);
          report.errors.push('pipeline: ' + (renderErr?.message || String(renderErr)));
        }
        try { renderer.render(scene, cam); } catch (e2) {
          if (!renderErrorLogged) { renderErrorLogged = true; showRuntimeGpuBanner('Lỗi vẽ 3D: ' + (e2?.message || e2)); }
        }
      }
    } else {
      try {
        renderer.render(scene, cam);
      } catch (renderErr) {
        if (!renderErrorLogged) {
          renderErrorLogged = true;
          console.error('[ANPHIM DIRECT RENDER ERROR]', renderErr);
          document.body.dataset.renderError = (renderErr?.stack || renderErr?.message || String(renderErr)).slice(0, 600);
          report.errors.push('render: ' + (renderErr?.message || String(renderErr)));
          showRuntimeGpuBanner(`Lỗi đồ họa (${report.backend}): ${renderErr?.message || renderErr}`);
        }
      }
    }
  };
  // While a building is open the animator draws the frame: the campus as a sketch, the room on top
  const drawFrame = () => { if (!cutawayAnimator?.render(renderer, drawCampus)) drawCampus(); };
  let lastInEdit = null;
  const _csmPrevPos = new T.Vector3(1e9, 1e9, 1e9);
  const _csmPrevQuat = new T.Quaternion();
  let _csmPrevZoom = -1;
  let _csmPendingRefresh = false;
  let _csmLastMoveAt = 0;
  let _pointerDragging = false;
  addEventListener('pointerdown', () => { _pointerDragging = true; }, { passive: true });
  addEventListener('pointerup', () => { _pointerDragging = false; }, { passive: true });
  addEventListener('pointercancel', () => { _pointerDragging = false; }, { passive: true });
  addEventListener('blur', () => { _pointerDragging = false; }, { passive: true });
  let pageUnloading = false;
  let rafId = 0;
  const teardownWebGPU = () => {
    if (pageUnloading) return;
    pageUnloading = true;
    if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
    try { renderer.setAnimationLoop?.(null); } catch {}
    try { postPipeline?.dispose?.(); } catch {}
    try { perfHud?.dispose?.(); } catch {}
    try { window.__rapierPhysics?.dispose?.(); } catch {}
    try { renderer.backend?.device?.destroy?.(); } catch {}
  };
  window.addEventListener('pagehide', teardownWebGPU, { once: true });
  window.addEventListener('beforeunload', teardownWebGPU, { once: true });

  function frame(now) {
    if (pageUnloading) return;
    rafId = requestAnimationFrame(frame);
    if (document.hidden) { previous = now; return; }
    const tCpuStart = performance.now();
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
    const activeCamPos = (chaseCam || (walking ? cameraModes.walkCamera : camera))?.position;
    const plotHoverMoving = clientDistricts.tickHover?.(now * 0.001, activeCamPos) === true;
    const buildMoving = buildAnimator.tick(now * 0.001);
    const statesMoving = stateVisuals.tick(now * 0.001, activeCamPos);
    campusGreenery?.tick?.(now * 0.001);
    cozyNature?.tick(now * 0.001, dayNight.amount, dayNight.golden);
    hqFountain?.tick(now * 0.001, dayNight.amount);
    overlookExplorer?.tick?.(now * 0.001);
    const viewCam = chaseCam || (walking ? cameraModes.walkCamera : camera);
    const dtFrame = Math.min((now - previous) / 1000, 0.05);
    clientDistricts.tickBoats?.(now * 0.001, dtFrame);
    campusLife?.tick(now * 0.001, dtFrame, dayNight.amount, (walking || chaseCam) ? viewCam.position : null);
    campusLife?.updateSpeechBubble?.(viewCam, renderer.domElement, {
      span,
      mapLabelsEnabled: !inEdit && !cutawayAnimator.isInspecting && !walking && !chaseCam
    });
    // Walk-Mode ONLY HQ Floor-1 Smooth Proximity Fade-In/Fade-Out (within 4.8m of HQ sảnh/glass!)
    const hqPeekMoving = updateHqWalkPeek(walking, chaseCam, inEdit, viewCam, dtFrame, now * 0.001);
    const activePlayerPos = chaseCam && playerController?.getPosition?.() ? playerController.getPosition() : null;
    ghibliMeadow?.tick(now * 0.001, viewCam, !!(walking || chaseCam), !!cutawayAnimator?.isInspecting, _pointerDragging || cameraMoving, activePlayerPos);
    if (scene.fog) {
      let targetNear, targetFar;
      if (walking || chaseCam) {
        // Atmospheric Ghibli distance haze in Walk / Character perspective views (soft blue-white depth + clean Fog Culling!)
        targetNear = 85;
        targetFar = 390;
      } else {
        // Smooth continuous distance fog anchored to orbit zoom (camDist) — zero abrupt pops when rotating 360°!
        const camDist = controls?.target ? viewCam.position.distanceTo(controls.target) : viewCam.position.length();
        const zoomExt = Math.max(0, camDist - 240);
        targetNear = 460 + zoomExt * 0.90;
        targetFar = 1180 + zoomExt * 1.35;
        // Adaptive Perspective near-plane (up to 20x higher 24-bit depth buffer precision when zoomed far out -> ZERO glass/wall Z-fighting!)
        if (camera.isPerspectiveCamera && viewCam === camera) {
          const desiredNear = cutawayAnimator?.isInspecting ? 0.8 : T.MathUtils.clamp(camDist * 0.045, 0.8, 18.0);
          if (Math.abs(camera.near - desiredNear) > Math.max(0.15, camera.near * 0.08)) {
            camera.near = desiredNear;
            camera.updateProjectionMatrix();
          }
        }
      }
      const fogAlpha = 1 - Math.exp(-5.0 * dtFrame);
      scene.fog.near += (targetNear - scene.fog.near) * fogAlpha;
      scene.fog.far += (targetFar - scene.fog.far) * fogAlpha;
    }
    terrain?.tick?.(now * 0.001);
    worldBackdrop?.userData?.tick?.(now * 0.001, dayNight.amount, dayNight.golden);
    const backdropCullMax = (walking || chaseCam)
      ? Math.min(395, (scene.fog ? scene.fog.far : 390) + 15)
      : (scene.fog ? Math.max(1180, scene.fog.far + 80) : 1180);
    let backdropFwd = null;
    if (walking || chaseCam) {
      viewCam.getWorldDirection(_shadowForward);
      backdropFwd = _shadowForward;
    }
    worldBackdrop?.userData?.updateCull?.(viewCam.position, backdropCullMax, false, backdropFwd);
    const skyMoving = dayNight.tick(now);
    if (bakedTreeShadowReady) {
      const bStr = (bakedTreeShadowsEnabled && cinematicShadowsOn && !isDraggingSun && !cutawayAnimator?.isInspecting)
        ? Math.max(0, 1 - dayNight.amount * 1.45)
        : 0;
      setBakedTreeShadowStrength(bStr);
    }
    // Cinematic golden-afternoon contrast in daytime views (keeps Cinematic Shadows crisp & syncs Walk mode!)
    if (!skyMoving && dayNight.amount < 0.02 && dayNight.golden < 0.02) {
      const targetMix = (walking || chaseCam) && !cutawayAnimator?.isInspecting ? 1 : 0;
      if (Math.abs(walkLightMix - targetMix) > 0.002 || walkLightApplied !== (targetMix > 0)) {
        walkLightMix += (targetMix - walkLightMix) * 0.12;
        if (Math.abs(walkLightMix - targetMix) < 0.004) walkLightMix = targetMix;
        applyCinematicShadowLighting(walkLightMix);
        walkLightApplied = walkLightMix > 0.001;
      }
    }
    skyDomeUniforms.uTime.value = now * 0.001;
    // Keep skyDome rotation locked at 0 so the 3D sun disc & sunset panorama stay 100% aligned
    // with world-space directional sun shadows & ocean shimmer (daytime clouds drift in UV space inside tsl-sky.js!)
    skyDome.rotation.y = 0;
    // Keep skyDome centered around perspective camera (Walk/Character or Diorama) so eye-ray direction matches world sunDir 1:1!
    if (walking || chaseCam) {
      skyDome.position.copy(viewCam.position);
      skyDome.scale.setScalar(0.355);
    } else if (camera.isPerspectiveCamera) {
      skyDome.position.copy(viewCam.position);
      skyDome.scale.setScalar(1);
    } else if (skyDome.scale.x !== 1 || skyDome.position.x !== 0 || skyDome.position.y !== 0 || skyDome.position.z !== 0) {
      skyDome.position.set(0, 0, 0);
      skyDome.scale.setScalar(1);
    }
    const fwEl = document.getElementById('ap-film-wash'); if (fwEl) fwEl.style.opacity = (inEdit || cutawayAnimator?.isInspecting || dayNight.amount > 0.5) ? '0' : '1';
    const playerMoving = playerController?.tick?.(Math.min((now - previous) / 1000, 0.05));
    const walkMoving = cameraModes?.tick?.(Math.min((now - previous) / 1000, 0.05)) === true;
    const insideShadowDirty = !!cutawayAnimator?.consumeShadowDirty?.();
    // Follow camera smoothly with crisp texel-snapped shadow frustum (zero shadow re-render stalls while dragging!)
    if (dayNight.amount < 0.72 && !cutawayAnimator?.isInspecting) {
      updateDynamicShadowCamera(viewCam, walking, chaseCam, cameraMoving, now, false, _pointerDragging);
    }
    // Sync Distance Blur focal distance & Height Fog / Aerial Perspective to live camera & time-of-day!
    if (postPipeline) {
      const orbitDist = controls?.target ? viewCam.position.distanceTo(controls.target) : viewCam.position.length();
      const focusDist = (walking || chaseCam)
        ? 26
        : (camera.isOrthographicCamera ? Math.max(120, orbitDist) : orbitDist);
      postPipeline.setFocusDistance(focusDist);
      postPipeline.setHeightFog?.(dayNight.amount, {
        golden: dayNight.golden,
        walking: !!(walking || chaseCam),
        inspecting: !!cutawayAnimator?.isInspecting,
        camDist: orbitDist
      });
    }
    // Never interrupt active camera rotation with periodic background crane shadow rebuilds!
    // In Explorer (chaseCam), player already has a live 60 FPS contact shadowDisc under boots, so refresh the full 2048px
    // sun shadow map at ~4.5 Hz ONLY while player is actually moving (0 Hz when standing still -> lifts Explorer toward 60 FPS!)
    const playerActuallyMoving = !!playerController?.isMoving?.();
    if (skyMoving || insideShadowDirty || inEdit || (chaseCam && playerActuallyMoving && now - lastShadowUpdate >= 220) || (buildMoving && now - lastShadowUpdate >= 180) || (!cameraMoving && !walking && !chaseCam && statesMoving && now - lastShadowUpdate >= SHADOW_CRANE_MS)) {
      markShadowsDirty();
      lastShadowUpdate = now;
    }
    // Keep glass sky strength & HQ 6-level Night Interior Showcase synced with day/night transitions
    archGlassUniforms.uGlassSunStrength.value = skyDomeUniforms.uSunStrength.value;
    archGlassUniforms.uGlassSunDir.value.copy(skyDomeUniforms.uSunDir.value);
    syncHqNightShowcaseCampus();
    // Keep CSMShadowNode camera synchronized across Diorama / Ortho / Walk / Character modes
    // ONLY AFTER CSMShadowNode._init(builder) has initialized mainFrustum & cascade shadow nodes!
    // Zero-Lag Debounced Shadow Caching: NEVER stall orbiting/panning with multi-cascade shadow passes while dragging;
    // update shadows once cleanly 180ms after camera settles (or every >10m walked in first-person Walk Mode)!
    if (csmShadowNode && csmShadowNode.mainFrustum) {
      const zoomVal = viewCam.isOrthographicCamera ? (viewCam.right - viewCam.left) : viewCam.fov;
      if (csmShadowNode.camera !== viewCam) {
        csmShadowNode.camera = viewCam;
        csmShadowNode.updateFrustums();
        _csmPrevPos.copy(viewCam.position);
        _csmPrevQuat.copy(viewCam.quaternion);
        _csmPrevZoom = zoomVal;
        _csmPendingRefresh = false;
        markShadowsDirty();
      } else {
        const distSq = _csmPrevPos.distanceToSquared(viewCam.position);
        const rotDelta = 1 - Math.abs(_csmPrevQuat.dot(viewCam.quaternion));
        const zoomDelta = Math.abs(zoomVal - _csmPrevZoom);
        if (distSq > 0.25 || rotDelta > 0.0005 || zoomDelta > 0.25) {
          _csmLastMoveAt = now;
          _csmPendingRefresh = true;
          // Cập nhật bóng đổ tức thì khi di chuyển camera sang khu mới (> 10m) hoặc đi bộ (> 6m) -> không còn trễ bóng khi pan sang quận xa!
          const moveThresholdSq = (walking || chaseCam) ? 36 : 100;
          if (distSq > moveThresholdSq || (now - lastShadowUpdate > 140 && (distSq > 9 || zoomDelta > 2.5))) {
            _csmPrevPos.copy(viewCam.position);
            _csmPrevQuat.copy(viewCam.quaternion);
            _csmPrevZoom = zoomVal;
            _csmPendingRefresh = false;
            lastShadowUpdate = now;
            markShadowsDirty();
          }
        } else if (_csmPendingRefresh && !_pointerDragging && (now - _csmLastMoveAt > 40)) {
          _csmPrevPos.copy(viewCam.position);
          _csmPrevQuat.copy(viewCam.quaternion);
          _csmPrevZoom = zoomVal;
          _csmPendingRefresh = false;
          lastShadowUpdate = now;
          markShadowsDirty();
        }
      }
    }
    const outlineMoving = tickBuildingHoverOutline(viewCam, Math.min((now - previous) / 1000, 0.05), inEdit || walking || !!chaseCam || !!cutawayAnimator?.isInspecting);
    const motionActive = skyMoving || cameraMoving || networkMoving || biomesMoving || plotHoverMoving || buildMoving || insideMoving || playerMoving || walkMoving || hqPeekMoving || outlineMoving || now < activeUntil;
    if (motionActive) postPipeline?.notifyMotion?.();
    const active = motionActive || !!postPipeline?.needsSettle?.();
    let drawSubmitMs = 0;
    let slowestPhase = '';
    if (active || now - lastRender >= IDLE_RENDER_MS) {
      lastRender = now;
      const tLod0 = performance.now();
      clientDistricts.updateLOD?.(viewCam.position);
      clientMapLabels.update({span, enabled: !inEdit && !cutawayAnimator.isInspecting && !walking && !chaseCam});
      const lodLabelMs = performance.now() - tLod0;
      const tFirst = !firstFrameCaptured ? performance.now() : 0;
      const tDraw0 = performance.now();
      drawFrame();
      drawSubmitMs = performance.now() - tDraw0;
      const tickMs = tLod0 - tCpuStart;
      slowestPhase = drawSubmitMs >= tickMs && drawSubmitMs >= lodLabelMs
        ? `drawSubmit ${drawSubmitMs.toFixed(1)}ms`
        : lodLabelMs >= tickMs
          ? `LOD/labels ${lodLabelMs.toFixed(1)}ms`
          : `tick ${tickMs.toFixed(1)}ms`;
      if (!firstFrameCaptured) {
        firstFrameCaptured = true;
        const finishTelemetry = () => {
          const firstFrameMs = performance.now() - tFirst;
          const matSet = new Set(), geoSet = new Set();
          const visByGroup = new Map();
          const matKeySet = new Map();
          let meshTotal = 0;
          const isAncVis = o => { let c = o; while (c) { if (c.visible === false) return false; c = c.parent; } return true; };
          const topName = o => { let c = o; while (c && c.parent && c.parent !== scene) c = c.parent; return c?.name || c?.type || 'root'; };
          scene.traverse(o => {
            if (!o.isMesh) return;
            meshTotal++;
            if (o.geometry) geoSet.add(o.geometry.uuid);
            const ms = Array.isArray(o.material) ? o.material : [o.material];
            const vis = isAncVis(o);
            const gName = topName(o);
            if (vis) {
              let g = visByGroup.get(gName);
              if (!g) { g = { meshes: 0, mats: new Set(), shadows: 0 }; visByGroup.set(gName, g); }
              g.meshes++;
              if (o.castShadow) g.shadows++;
              for (const m of ms) {
                if (!m) continue;
                g.mats.add(m.uuid);
                const sig = `${m.type}|cn:${!!m.colorNode}|pn:${!!m.positionNode}|rn:${!!m.roughnessNode}|nn:${!!m.normalNode}|out:${!!m.outputNode}|s:${m.side}|t:${m.transparent?1:0}|a:${m.alphaTest?1:0}|vc:${m.vertexColors?1:0}|fs:${m.flatShading?1:0}`;
                matKeySet.set(sig, (matKeySet.get(sig) || 0) + 1);
              }
            }
            for (const m of ms) if (m) matSet.add(m.uuid);
          });
          let auditObj = null;
          try {
            const topGroups = [...visByGroup.entries()]
              .map(([name, g]) => ({ name, meshes: g.meshes, mats: g.mats.size, shadows: g.shadows }))
              .sort((a, b) => b.mats - a.mats).slice(0, 12);
            const topSigs = [...matKeySet.entries()]
              .sort((a, b) => b[1] - a[1]).slice(0, 12)
              .map(([sig, count]) => ({ sig, count }));
            // Inspect actual Three.js WebGPU nodeBuilderCache entries (the exact compiled pipelines!)
            const nbCache = renderer._nodes?.nodeBuilderCache;
            const nbBuckets = new Map();
            if (nbCache && typeof nbCache.forEach === 'function') {
              nbCache.forEach((builder) => {
                const m = builder?.material;
                const o = builder?.object;
                const bKey = `${m?.type || 'none'}|${o?.isInstancedMesh ? 'Inst' : (o?.isBatchedMesh ? 'Batch' : 'Mesh')}|sh:${builder?.context?.shadow ? 1 : 0}|cn:${!!m?.colorNode}|pn:${!!m?.positionNode}|rn:${!!m?.roughnessNode}|out:${!!m?.outputNode}|map:${!!m?.map}|nm:${!!m?.normalMap}|vc:${m?.vertexColors ? 1 : 0}|t:${m?.transparent ? 1 : 0}|a:${m?.alphaTest ? 1 : 0}|s:${m?.side ?? 0}`;
                const cur = nbBuckets.get(bKey) || { count: 0, sample: o?.name || m?.name || topName(o) };
                cur.count++;
                nbBuckets.set(bKey, cur);
              });
            }
            const topPipelines = [...nbBuckets.entries()]
              .sort((a, b) => b[1].count - a[1].count).slice(0, 20)
              .map(([key, info]) => ({ key, count: info.count, sample: info.sample }));
            auditObj = {
              compiledPipelines: nbCache?.size ?? 0,
              uniqueMaterials: matSet.size,
              topPipelines,
              topGroups,
              topSigs
            };
            document.body.dataset.pipelineAudit = JSON.stringify(auditObj);
          } catch {}
          // Fast one-shot 360° Sky + 4K Clouds + Ground + EZ-Tree reflection probe (Desktop WebGPU only;
          // skipped on Mobile & WebGL2 Lite to prevent 6x full-scene CubeCamera VRAM spikes / webglcontextlost!)
          if (!globalThis.__ANPHIM_LITE_SHADERS__) {
            let activeGlassCubeRT = null;
            const bakeGlassCubeProbe = () => {
              try {
                const CubeRTClass = T.CubeRenderTarget;
                if (!CubeRTClass || !T.CubeCamera) return;
                const prevRT = activeGlassCubeRT;
                const glassCubeRT = new CubeRTClass(192, {
                  generateMipmaps: true,
                  minFilter: T.LinearMipmapLinearFilter,
                  magFilter: T.LinearFilter
                });
                const glassCubeCam = new T.CubeCamera(1.5, 2500, glassCubeRT);
                glassCubeCam.position.set(0, 14.5, 2.0);
                const keepNames = new Set(['continuous-ground', 'ez-tree-hero-groves', 'world-land', 'world-backdrop']);
                const keepObjs = new Set([skyDome, ezTreeGroves?.root, worldBackdrop].filter(Boolean));
                const hiddenRestore = [];
                for (const ch of scene.children) {
                  if (ch.isLight || keepObjs.has(ch) || keepNames.has(ch.name)) continue;
                  if (ch.visible) {
                    ch.visible = false;
                    hiddenRestore.push(ch);
                  }
                }
                glassCubeCam.update(renderer, scene);
                for (const ch of hiddenRestore) ch.visible = true;
                archGlassUniforms.uGlassEnvCube.value = glassCubeRT.texture;
                archGlassUniforms.uGlassEnvCubeReady.value = 1.0;
                activeGlassCubeRT = glassCubeRT;
                if (prevRT) prevRT.dispose();
                requestRender();
              } catch (e) {
                console.warn('[GlassProbe] CubeCamera fallback:', e);
              }
            };
            if (skyDomeUniforms.uSkyLoaded.value >= 0.5) {
              bakeGlassCubeProbe();
            } else {
              let bakedOnce = false;
              const waitSky = setInterval(() => {
                if (skyDomeUniforms.uSkyLoaded.value >= 0.5) {
                  clearInterval(waitSky);
                  bakedOnce = true;
                  bakeGlassCubeProbe();
                }
              }, 150);
              setTimeout(() => {
                if (!bakedOnce) bakeGlassCubeProbe();
              }, 1200);
              setTimeout(() => clearInterval(waitSky), 12000);
            }
          }
          bootLoader.finishFirstFrame({
            backend: report.backend,
            cacheHit: !!(campusCache?.terrain),
            firstFrameMs,
            uniqueMaterials: matSet.size,
            compiledPipelines: renderer._nodes?.nodeBuilderCache?.size ?? 0,
            uniqueGeometries: geoSet.size,
            totalMeshes: meshTotal,
            pipelineAudit: auditObj
          });
          // Progressive Post-Frame-1 Streaming (O(1) boot):
          // 1) Stream distant mountain/island forests + 11 client districts cleanly after Frame 1 paints!
          // 2) Bake 4K real-leaf static tree shadows on Desktop WebGPU right after stream settles.
          // 3) Preload Cutaway interiors quietly when idle (or immediately if user clicks a building).
          setTimeout(() => {
            try {
              Promise.resolve(worldBackdrop?.userData?.startScatterStream?.())
                .catch(e => console.warn('[STREAM] startScatterStream warning:', e));
            } catch {}
            try {
              clientDistricts?.startDistrictStream?.();
            } catch (e) { console.warn('[STREAM] startDistrictStream warning:', e); }
          }, 90);
          if (!globalThis.__ANPHIM_LITE_SHADERS__) {
            setTimeout(() => {
              try {
                report.bakedTreeShadowReceivers = applyBakedTreeShadowsToScene(scene, terrain);
                report.bakedTreeShadows = bakeStaticTreeShadows(renderer, scene, activeSunDir);
                lastBakedSunDir.copy(activeSunDir);
                bakedTreeShadowReady = true;
                window.rebakeTreeShadows = () => {
                  applyBakedTreeShadowsToScene(scene, terrain);
                  const res = bakeStaticTreeShadows(renderer, scene, activeSunDir);
                  lastBakedSunDir.copy(activeSunDir);
                  window.requestRender?.();
                  return res;
                };
                window.requestRender?.();
              } catch (e) { console.warn('[STREAM] bakeStaticTreeShadows warning:', e); }
            }, 320);
          }
          setTimeout(() => {
            if (!isMobileOrTablet) {
              ensureCutawayAnimator().catch(() => {});
            }
          }, 2600);
          // Chỉ còn các tác vụ nền cực nhẹ (BVH raycast & nâng cấp đèn GLB) chạy lúc rảnh — không còn đơ chuột!
          modularRoadRoot?.userData?.startGlbUpgrade?.();
          scheduleBuildingBVH();
          if (PERF_PROBE || new URLSearchParams(location.search).has('lint')) {
            setTimeout(async () => {
              const { runSpatialLint } = await import('./spatial-lint.js?rev=1');
              report.spatialLint = runSpatialLint(report.buildings, roads, terrain, buildingObjects, scene);
            }, 900);
          }
        };
        // Wait for real GPU queue completion + next visual paint frame so the timer matches a real stopwatch 1:1!
        const gpuQueue = renderer.backend?.device?.queue;
        if (gpuQueue && typeof gpuQueue.onSubmittedWorkDone === 'function') {
          gpuQueue.onSubmittedWorkDone()
            .catch(() => {})
            .finally(() => requestAnimationFrame(finishTelemetry));
        } else {
          requestAnimationFrame(finishTelemetry);
        }
      }
      cockpitFrame?.updateAnchor?.();
    }
    const frameDeltaMs = now - previous;
    const totalCpuMs = performance.now() - tCpuStart;
    perfHud?.recordFrame({
      now,
      frameMs: frameDeltaMs,
      jsMs: totalCpuMs,
      drawMs: drawSubmitMs,
      active,
      slowestPhase,
      hoverOutline: hoverOutlineAlpha > 0.002
    });
    frameTimes.push(frameDeltaMs);
    previous = now;
    if (frameTimes.length > 120) frameTimes.shift();
    if (now - lastReport >= REPORT_MS) {
      lastReport = now;
      const f = [...frameTimes].sort((a, b) => a - b);
      report.textureMemory = {textures: renderer.info.memory.textures, geometries: renderer.info.memory.geometries, note: 'GPU texture count; byte estimate not measured'};
      report.activeNPCs = 0;
      report.drawCalls = renderer.info.render.drawCalls ?? renderer.info.render.calls ?? 0;
      report.triangles = renderer.info.render.triangles ?? 0;
      report.frameMedian = f[Math.floor(f.length / 2)];
      report.frameP95 = f[Math.floor(f.length * 0.95)];
      report.rendering = active ? 'active' : 'idle';
      // Tự hạ/nâng độ phân giải theo tốc độ khung hình thật (học từ GeminIsland): giữ khung hình luôn mượt 50–60fps.
      if (active && report.frameMedian > 22 && renderer.getPixelRatio() > 1) {
        slowReports++;
        if (slowReports >= 2) { renderer.setPixelRatio(1); size(); perfHud?.noteResize?.(); slowReports = 0; fastReports = 0; console.info('[perf] hạ pixelRatio xuống 1 để giữ mượt'); }
      } else slowReports = 0;
      if (active && report.frameMedian < 17.5 && renderer.getPixelRatio() < Math.min(devicePixelRatio, pixelRatioCap)) {
        fastReports++;
        if (fastReports >= 8) { renderer.setPixelRatio(Math.min(devicePixelRatio, pixelRatioCap)); size(); perfHud?.noteResize?.(); fastReports = 0; }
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
  perfHud = createPerfHud({
    renderer,
    scene,
    camera,
    controls,
    getPostProcessing: () => !!postPipeline?.gtaoEnabled,
    setPostProcessing: (v) => { postPipeline?.setGTAO?.(!!v); window.requestRender?.(); },
    getCinematicShadows: () => cinematicShadowsOn,
    setCinematicShadows,
    requestRender: () => window.requestRender?.()
  });
  rafId = requestAnimationFrame(frame);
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
