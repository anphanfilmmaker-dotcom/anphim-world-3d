/**
 * perf-hud.js
 * Live FPS Monitor, Frame-Time Sparkline, Automatic Stutter/Lag Cause Detector
 * & 1-Click 7-Case GPU/CPU A/B Isolation Benchmark for AN PHIM World 3D.
 *
 * - Collapsed state: tiny 1-line live FPS pill at bottom-left (~0.02ms/frame overhead).
 * - Expanded state (click pill or press F9):
 *   1. 120-frame live Frame-Time Sparkline (CPU JS vs GPU/Wait + 16.7ms/33.3ms lines + Shadow Rebuild ticks)
 *   2. Real-time CPU Tick, Draw Submit, GPU Wait, Triangles, Draw Calls, DPR, Shadow Rebuilds/s
 *   3. Automatic Stutter Log (captures every active frame > 32ms with exact Vietnamese diagnosis)
 *   4. 5 live A/B toggles (Campus ez-tree, District/Near ez-tree, Alpha Leaf Shadows, GTAO/PostFX, Shadows)
 *   5. 1-click Automated A/B Isolation Benchmark (also triggered via ?perfbench=1)
 */

const SPIKE_THRESHOLD_MS = 32;
const HISTORY_LEN = 120;

export function createPerfHud({
  renderer,
  scene,
  camera,
  controls,
  getPostProcessing,
  setPostProcessing,
  getCinematicShadows,
  setCinematicShadows,
  requestRender
} = {}) {
  if (typeof document === 'undefined' || !renderer || !scene) {
    return {
      recordFrame() {},
      noteShadowRebuild() {},
      noteResize() {},
      runIsolationBenchmark: async () => null,
      dispose() {}
    };
  }

  let open = false;
  let shadowRebuiltThisFrame = false;
  let resizedThisFrame = false;
  let shadowRebuildsWindow = [];
  let benchRunning = false;
  let benchResult = null;
  let lastHudPaintMs = 0;

  // Ring buffer of last 120 ACTIVE frames (plus latest snapshot for idle indicator)
  const history = [];
  const spikes = [];
  let activeFps = 0;
  let lastActiveState = false;
  let latestSnapshot = {
    frameMs: 16.7,
    jsMs: 0,
    drawMs: 0,
    gpuWaitMs: 0,
    tris: 0,
    draws: 0,
    dpr: 1,
    active: false,
    slowestPhase: ''
  };

  // Toggle state tracking for live A/B isolation
  const toggles = {
    campusEz: true,
    nearEz: true,
    alphaLeafShadow: true,
    foliageSelfShadow: true,
    postFx: getPostProcessing ? !!getPostProcessing() : true,
    shadows: getCinematicShadows ? !!getCinematicShadows() : true
  };
  const savedAlphaShadow = new WeakMap();

  const isCampusEzMesh = (o) => {
    let p = o;
    while (p) {
      if (p.name === 'ez-tree-hero-groves') return true;
      p = p.parent;
    }
    return false;
  };
  const isNearWorldOrDistrictEzMesh = (o) => {
    const n = o.name || '';
    return (
      n.startsWith('ez-district-') ||
      n.startsWith('world-forest-round') ||
      n.startsWith('world-forest-conifer') ||
      n.startsWith('world-forest-frostconifer') ||
      n.startsWith('world-forest-snowconifer') ||
      n.startsWith('cozy-film-hill-pine')
    );
  };
  const isEzCanopyMesh = (o) => {
    if (!o.isMesh) return false;
    const n = o.name || '';
    if (n.includes('-shadow-proxy')) return true;
    const m = Array.isArray(o.material) ? o.material[0] : o.material;
    if (!m || !(m.alphaTest > 0)) return false;
    return (
      isCampusEzMesh(o) ||
      n.startsWith('ez-district-') ||
      n.startsWith('world-forest-round-') ||
      n.startsWith('world-forest-conifer-') ||
      n.startsWith('world-forest-frostconifer-') ||
      n.startsWith('world-forest-snowconifer-') ||
      n.startsWith('cozy-film-hill-pines')
    );
  };

  function applyToggle(key, val) {
    toggles[key] = !!val;
    if (key === 'campusEz') {
      const grp = scene.getObjectByName('ez-tree-hero-groves');
      if (grp) grp.visible = toggles.campusEz;
      window.markShadowsDirty?.();
    } else if (key === 'nearEz') {
      const worldForestRoot = scene.getObjectByName('world-forest-3d-root');
      if (worldForestRoot) worldForestRoot.visible = toggles.nearEz;
      scene.traverse(o => {
        if (o.isMesh && ((o.name || '').startsWith('ez-district-') || (o.name || '').startsWith('cozy-film-hill-pine') || (o.name || '').startsWith('world-shadow-proxy-'))) {
          o.visible = toggles.nearEz;
        }
      });
      window.markShadowsDirty?.();
    } else if (key === 'alphaLeafShadow') {
      window.__setBakedTreeShadowsEnabled?.(toggles.alphaLeafShadow);
      scene.traverse(o => {
        if (!isEzCanopyMesh(o)) return;
        if (!savedAlphaShadow.has(o)) savedAlphaShadow.set(o, o.castShadow);
        o.castShadow = toggles.alphaLeafShadow ? savedAlphaShadow.get(o) : false;
      });
      window.markShadowsDirty?.();
    } else if (key === 'foliageSelfShadow') {
      window.__setBakedFoliageSelfShadow?.(toggles.foliageSelfShadow);
    } else if (key === 'postFx') {
      setPostProcessing?.(toggles.postFx);
    } else if (key === 'shadows') {
      setCinematicShadows?.(toggles.shadows);
    }
    requestRender?.();
    syncToggleInputs();
  }

  // ---- Mount compact FPS pill & expandable profiler panel ----
  const existing = document.getElementById('ap-perf-hud-wrap');
  if (existing) existing.remove();

  let dock = document.getElementById('ap-debug-pill-dock');
  if (!dock) {
    dock = document.createElement('div');
    dock.id = 'ap-debug-pill-dock';
    dock.style.cssText = 'position:fixed;left:14px;bottom:70px;z-index:9998;display:flex;align-items:center;gap:8px;flex-wrap:nowrap;pointer-events:none;';
    document.body.appendChild(dock);
  }

  const wrap = document.createElement('div');
  wrap.id = 'ap-perf-hud-wrap';
  wrap.style.cssText = 'position:relative;pointer-events:auto;font-family:Inter,system-ui,-apple-system,sans-serif;order:2;';

  const pill = document.createElement('button');
  pill.id = 'ap-perf-pill';
  pill.type = 'button';
  pill.title = 'Mở bộ đo FPS & bắt nguyên nhân giật lag trực tiếp (phím F9)';
  pill.style.cssText = 'display:flex;align-items:center;gap:6px;padding:5px 10px;border-radius:999px;background:rgba(15,23,42,.88);border:1px solid rgba(148,163,184,.35);color:#f1f5f9;font-size:11px;font-weight:700;cursor:pointer;backdrop-filter:blur(10px);box-shadow:0 4px 14px rgba(0,0,0,.35);font-variant-numeric:tabular-nums;';
  pill.innerHTML = `<span id="ap-perf-dot" style="width:7px;height:7px;border-radius:50%;background:#34d399;display:inline-block;"></span><span id="ap-perf-fps">-- FPS</span><span id="ap-perf-ms" style="color:#94a3b8;font-weight:500;">--ms</span><span id="ap-perf-spike-badge" style="display:none;background:#ef4444;color:#fff;border-radius:999px;padding:0 5px;font-size:9px;">!</span>`;

  const panel = document.createElement('div');
  panel.id = 'ap-perf-panel';
  panel.style.cssText = 'display:none;position:absolute;bottom:34px;left:0;width:390px;max-width:calc(100vw - 32px);background:rgba(10,16,30,.96);border:1px solid rgba(56,189,248,.38);border-radius:14px;padding:11px 13px;color:#e2e8f0;box-shadow:0 16px 40px rgba(0,0,0,.62);backdrop-filter:blur(16px);font-size:11px;font-variant-numeric:tabular-nums;';

  panel.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:7px;padding-bottom:6px;border-bottom:1px solid rgba(255,255,255,.1);">
      <b style="color:#38bdf8;font-size:11.5px;">📊 ĐO FPS & BẮT LỖI GIẬT LAG (LIVE · F9)</b>
      <div style="display:flex;gap:5px;">
        <button id="ap-perf-bench-btn" type="button" style="background:#0284c7;color:#fff;border:none;border-radius:6px;padding:2px 8px;font-size:10px;font-weight:700;cursor:pointer;">▶ Đo cô lập (5s)</button>
        <button id="ap-perf-copy-btn" type="button" style="background:#1e293b;color:#38bdf8;border:1px solid rgba(56,189,248,.35);border-radius:6px;padding:2px 7px;font-size:10px;cursor:pointer;">Copy</button>
      </div>
    </div>
    <canvas id="ap-perf-canvas" width="360" height="62" style="width:100%;height:62px;display:block;background:rgba(15,23,42,.85);border:1px solid rgba(148,163,184,.2);border-radius:8px;margin-bottom:7px;"></canvas>
    <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:5px;margin-bottom:8px;">
      <div style="background:rgba(30,41,59,.7);border-radius:7px;padding:5px 7px;">
        <div style="color:#94a3b8;font-size:9.5px;">FPS / Median</div>
        <div id="ap-m-fps" style="font-weight:700;font-size:12px;">--</div>
      </div>
      <div style="background:rgba(30,41,59,.7);border-radius:7px;padding:5px 7px;">
        <div style="color:#94a3b8;font-size:9.5px;">CPU JS / GPU Chờ</div>
        <div id="ap-m-split" style="font-weight:700;font-size:11px;">--</div>
      </div>
      <div style="background:rgba(30,41,59,.7);border-radius:7px;padding:5px 7px;">
        <div style="color:#94a3b8;font-size:9.5px;">Tam giác / Draw</div>
        <div id="ap-m-geo" style="font-weight:700;font-size:11px;">--</div>
      </div>
    </div>
    <div id="ap-m-sub" style="color:#94a3b8;font-size:10px;margin-bottom:7px;display:flex;justify-content:space-between;">
      <span>DPR: <b id="ap-m-dpr" style="color:#e2e8f0;">1.0</b> · Shadow/s: <b id="ap-m-sh" style="color:#facc15;">0</b></span>
      <span>P95: <b id="ap-m-p95" style="color:#e2e8f0;">--</b> · Đỉnh: <b id="ap-m-max" style="color:#f87171;">--</b></span>
    </div>
    <div style="margin-bottom:8px;padding:6px 8px;background:rgba(30,41,59,.55);border-radius:8px;">
      <div style="color:#7dd3fc;font-size:10px;font-weight:700;margin-bottom:4px;">🎛️ BẬT/TẮT CÔ LẬP TRỰC TIẾP (KIỂM TRA NGUYÊN NHÂN LAG)</div>
      <div style="display:flex;flex-wrap:wrap;gap:6px 10px;font-size:10.5px;">
        <label style="display:flex;align-items:center;gap:4px;cursor:pointer;"><input type="checkbox" data-perf-toggle="campusEz" checked>🌳 ez-tree Campus</label>
        <label style="display:flex;align-items:center;gap:4px;cursor:pointer;"><input type="checkbox" data-perf-toggle="nearEz" checked>🌲 ez-tree Quận/Rừng</label>
        <label style="display:flex;align-items:center;gap:4px;cursor:pointer;"><input type="checkbox" data-perf-toggle="alphaLeafShadow" checked>🍃 Bóng lá Bake</label>
        <label style="display:flex;align-items:center;gap:4px;cursor:pointer;"><input type="checkbox" data-perf-toggle="foliageSelfShadow" checked>🌿 Bóng nhánh-lên-nhánh</label>
        <label style="display:flex;align-items:center;gap:4px;cursor:pointer;"><input type="checkbox" data-perf-toggle="postFx" checked>🧱 GTAO/PostFX</label>
        <label style="display:flex;align-items:center;gap:4px;cursor:pointer;"><input type="checkbox" data-perf-toggle="shadows" checked>☀️ Shadows</label>
      </div>
    </div>
    <div id="ap-perf-bench-box" style="display:none;margin-bottom:8px;padding:6px 8px;background:rgba(15,23,42,.9);border:1px solid rgba(56,189,248,.3);border-radius:8px;font-size:10px;max-height:145px;overflow:auto;"></div>
    <div style="border-top:1px solid rgba(255,255,255,.08);padding-top:6px;">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;">
        <span style="color:#fca5a5;font-size:10px;font-weight:700;">🚨 NHẬT KÝ NHỊP GIẬT (&gt; 32ms KHI ĐANG KÉO)</span>
        <button id="ap-perf-clear-btn" type="button" style="background:transparent;color:#94a3b8;border:none;font-size:9.5px;cursor:pointer;text-decoration:underline;">Xóa log</button>
      </div>
      <div id="ap-perf-spikes" style="max-height:110px;overflow:auto;color:#cbd5e1;font-size:10px;">
        <div style="color:#64748b;">Chưa ghi nhận nhịp giật nào — hãy kéo/xoay bản đồ để theo dõi.</div>
      </div>
    </div>
  `;

  wrap.append(panel, pill);
  dock.appendChild(wrap);

  const dotEl = pill.querySelector('#ap-perf-dot');
  const fpsEl = pill.querySelector('#ap-perf-fps');
  const msEl = pill.querySelector('#ap-perf-ms');
  const badgeEl = pill.querySelector('#ap-perf-spike-badge');
  const canvas = panel.querySelector('#ap-perf-canvas');
  const ctx = canvas.getContext('2d');
  const mFps = panel.querySelector('#ap-m-fps');
  const mSplit = panel.querySelector('#ap-m-split');
  const mGeo = panel.querySelector('#ap-m-geo');
  const mDpr = panel.querySelector('#ap-m-dpr');
  const mSh = panel.querySelector('#ap-m-sh');
  const mP95 = panel.querySelector('#ap-m-p95');
  const mMax = panel.querySelector('#ap-m-max');
  const spikesEl = panel.querySelector('#ap-perf-spikes');
  const benchBox = panel.querySelector('#ap-perf-bench-box');
  const benchBtn = panel.querySelector('#ap-perf-bench-btn');
  const copyBtn = panel.querySelector('#ap-perf-copy-btn');
  const clearBtn = panel.querySelector('#ap-perf-clear-btn');

  function syncToggleInputs() {
    panel.querySelectorAll('[data-perf-toggle]').forEach(inp => {
      const k = inp.dataset.perfToggle;
      if (k in toggles) inp.checked = !!toggles[k];
    });
  }
  panel.querySelectorAll('[data-perf-toggle]').forEach(inp => {
    inp.onchange = () => applyToggle(inp.dataset.perfToggle, inp.checked);
  });

  const toggleOpen = () => {
    open = !open;
    panel.style.display = open ? 'block' : 'none';
    if (open) {
      badgeEl.style.display = 'none';
      toggles.postFx = getPostProcessing ? !!getPostProcessing() : toggles.postFx;
      toggles.shadows = getCinematicShadows ? !!getCinematicShadows() : toggles.shadows;
      syncToggleInputs();
      renderPanel();
    }
  };
  pill.onclick = toggleOpen;
  const onKey = (e) => {
    if (e.key === 'F9') {
      e.preventDefault();
      toggleOpen();
    }
  };
  window.addEventListener('keydown', onKey);

  clearBtn.onclick = () => {
    spikes.length = 0;
    renderSpikes();
  };
  copyBtn.onclick = () => {
    const payload = {
      live: latestSnapshot,
      activeFps: Math.round(activeFps),
      toggles: { ...toggles },
      recentSpikes: spikes.slice(0, 12),
      benchmark: benchResult
    };
    navigator.clipboard?.writeText(JSON.stringify(payload, null, 2)).catch(() => {});
    copyBtn.textContent = 'Đã Copy!';
    setTimeout(() => { copyBtn.textContent = 'Copy'; }, 1200);
  };

  function diagnoseSpike(entry) {
    if (entry.unfocused) return '🪟 Cửa sổ không focus (Windows/Chrome tự hạ xuống 15Hz)';
    if (entry.resized) return '📐 Đổi độ phân giải DPR (tạo lại Swapchain)';
    if (entry.shadowRebuilt) return `☀️ Vẽ lại Shadow Map (${(entry.tris / 1e6).toFixed(2)}M tris)`;
    if (entry.hoverOutline) return '✨ Hover Outline (Vẽ viền tòa nhà)';
    if (entry.jsMs >= 12) return `🧠 Nghẽn CPU JS (${entry.jsMs.toFixed(1)}ms · ${entry.slowestPhase || 'tick'})`;
    if (entry.frameMs >= 180 && entry.jsMs < 8) return '🧊 Khựng trình duyệt / GC hoặc GPU Stall';
    if (entry.tris >= 3_500_000) return `🔺 Nghẽn GPU: Quá tải Tam giác / Lá Alpha (${(entry.tris / 1e6).toFixed(2)}M tris)`;
    if (toggles.postFx) return '🧱 Nghẽn GPU Fillrate / Hậu kỳ GTAO';
    return '⚡ Nghẽn GPU tổng hợp (Draw/Fragment)';
  }

  function renderSpikes() {
    if (!spikes.length) {
      spikesEl.innerHTML = '<div style="color:#64748b;">Chưa ghi nhận nhịp giật nào — hãy kéo/xoay bản đồ để theo dõi.</div>';
      return;
    }
    spikesEl.innerHTML = spikes.slice(0, 8).map(sp => {
      const col = sp.frameMs >= 60 ? '#f87171' : '#fbbf24';
      return `<div style="display:flex;justify-content:space-between;gap:6px;padding:3px 0;border-bottom:1px solid rgba(255,255,255,.05);">
        <span style="color:#94a3b8;flex-shrink:0;">${sp.time}</span>
        <span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${sp.reason}">${sp.reason}</span>
        <b style="color:${col};flex-shrink:0;">${Math.round(sp.frameMs)}ms</b>
      </div>`;
    }).join('');
  }

  function renderSparkline() {
    const W = canvas.width, H = canvas.height;
    ctx.clearRect(0, 0, W, H);
    const maxMs = 66.7; // 15 FPS ceiling for graph readability
    const yFor = (ms) => H - Math.min(H - 2, (ms / maxMs) * (H - 6)) - 2;

    // Reference lines: 16.7ms (60 FPS) & 33.3ms (30 FPS)
    ctx.strokeStyle = 'rgba(52, 211, 153, 0.35)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    const y60 = yFor(16.7);
    ctx.moveTo(0, y60); ctx.lineTo(W, y60);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(251, 191, 36, 0.35)';
    ctx.beginPath();
    const y30 = yFor(33.3);
    ctx.moveTo(0, y30); ctx.lineTo(W, y30);
    ctx.stroke();

    const n = history.length;
    const barW = W / HISTORY_LEN;
    for (let i = 0; i < n; i++) {
      const h = history[i];
      const x = (HISTORY_LEN - n + i) * barW;
      const totalH = Math.min(H - 2, (h.frameMs / maxMs) * (H - 6));
      const jsH = Math.min(totalH, (h.jsMs / maxMs) * (H - 6));
      ctx.fillStyle = h.frameMs > 33.3 ? '#ef4444' : h.frameMs > 20 ? '#f59e0b' : '#22c55e';
      ctx.fillRect(x, H - totalH, Math.max(1.5, barW - 0.8), totalH);
      // Overlay bright cyan slice at bottom showing CPU JS portion
      ctx.fillStyle = '#38bdf8';
      ctx.fillRect(x, H - jsH, Math.max(1.5, barW - 0.8), jsH);
      // Yellow dot on top if Shadow Map rebuilt on this frame
      if (h.shadowRebuilt) {
        ctx.fillStyle = '#fde047';
        ctx.fillRect(x, 1, Math.max(2, barW), 3);
      }
    }
    ctx.fillStyle = 'rgba(148,163,184,.75)';
    ctx.font = '9px monospace';
    ctx.fillText('60fps (16.7ms)', 4, y60 - 2);
    ctx.fillText('30fps (33.3ms)', 4, y30 - 2);
  }

  function renderPanel() {
    if (!open) return;
    renderSparkline();
    const sorted = history.map(h => h.frameMs).sort((a, b) => a - b);
    const med = sorted.length ? sorted[Math.floor(sorted.length * 0.5)] : latestSnapshot.frameMs;
    const p95 = sorted.length ? sorted[Math.floor(sorted.length * 0.95)] : med;
    const mx = sorted.length ? sorted[sorted.length - 1] : med;
    const fps = med > 0.1 ? Math.min(144, Math.round(1000 / med)) : 0;
    const col = fps >= 50 ? '#34d399' : fps >= 30 ? '#fbbf24' : '#f87171';
    mFps.innerHTML = `<span style="color:${col}">${fps} FPS</span> <span style="color:#94a3b8;font-weight:500;">(${med.toFixed(1)}ms)</span>`;
    mSplit.innerHTML = `<span style="color:#38bdf8">${latestSnapshot.jsMs.toFixed(1)}ms</span> / <span style="color:#f59e0b">${Math.max(0, latestSnapshot.gpuWaitMs).toFixed(1)}ms</span>`;
    const trisStr = latestSnapshot.tris >= 1e6 ? `${(latestSnapshot.tris / 1e6).toFixed(2)}M` : `${Math.round(latestSnapshot.tris / 1000)}K`;
    mGeo.innerHTML = `<span style="color:${latestSnapshot.tris > 3.5e6 ? '#f87171' : '#e2e8f0'}">${trisStr}</span> <span style="color:#94a3b8">/ ${latestSnapshot.draws}</span>`;
    mDpr.textContent = latestSnapshot.dpr.toFixed(2);
    mSh.textContent = String(shadowRebuildsWindow.length);
    mP95.textContent = `${p95.toFixed(1)}ms`;
    mMax.textContent = `${Math.round(mx)}ms`;
    renderSpikes();
  }

  function recordFrame({
    now,
    frameMs,
    jsMs = 0,
    drawMs = 0,
    active = false,
    slowestPhase = '',
    hoverOutline = false
  }) {
    const sh = shadowRebuiltThisFrame;
    const rs = resizedThisFrame;
    shadowRebuiltThisFrame = false;
    resizedThisFrame = false;

    if (sh) shadowRebuildsWindow.push(now);
    while (shadowRebuildsWindow.length && now - shadowRebuildsWindow[0] > 1000) {
      shadowRebuildsWindow.shift();
    }

    const tris = renderer.info?.render?.triangles ?? 0;
    const draws = renderer.info?.render?.drawCalls ?? renderer.info?.render?.calls ?? 0;
    const dpr = renderer.getPixelRatio ? renderer.getPixelRatio() : 1;
    const clampedMs = Math.min(frameMs, 2000);
    const unfocused = typeof document.hasFocus === 'function' ? !document.hasFocus() : false;
    const entry = {
      frameMs: clampedMs,
      jsMs,
      drawMs,
      gpuWaitMs: Math.max(0, clampedMs - jsMs),
      tris,
      draws,
      dpr,
      active,
      shadowRebuilt: sh,
      resized: rs,
      hoverOutline: !!hoverOutline,
      unfocused,
      slowestPhase
    };
    latestSnapshot = entry;

    // Only record active frames into FPS sparkline & stutter detector (ignore idle 16fps power-saving sleeps)
    if (active && lastActiveState) {
      history.push(entry);
      if (history.length > HISTORY_LEN) history.shift();
      if (clampedMs > SPIKE_THRESHOLD_MS) {
        const d = new Date();
        const ts = `${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
        spikes.unshift({
          time: ts,
          frameMs: clampedMs,
          jsMs: Number(jsMs.toFixed(1)),
          tris,
          draws,
          shadowRebuilt: sh,
          hoverOutline: !!hoverOutline,
          unfocused,
          reason: diagnoseSpike(entry)
        });
        if (spikes.length > 25) spikes.pop();
        if (!open) {
          badgeEl.textContent = `${Math.round(clampedMs)}ms`;
          badgeEl.style.display = 'inline-block';
        }
      }
    }
    lastActiveState = active;

    // Throttle DOM text updates to ~4Hz (zero layout thrash)
    if (now - lastHudPaintMs >= 250) {
      lastHudPaintMs = now;
      const recent = history.slice(-24).map(h => h.frameMs).sort((a, b) => a - b);
      const med = recent.length ? recent[Math.floor(recent.length * 0.5)] : clampedMs;
      activeFps = med > 0.1 ? Math.min(144, 1000 / med) : 0;
      const fpsRound = Math.round(activeFps);
      const col = fpsRound >= 50 ? '#34d399' : fpsRound >= 30 ? '#fbbf24' : '#f87171';
      dotEl.style.background = active ? col : '#64748b';
      fpsEl.textContent = recent.length ? `${fpsRound} FPS` : '-- FPS';
      fpsEl.style.color = active ? col : '#cbd5e1';
      msEl.textContent = active ? `${med.toFixed(0)}ms` : 'nghỉ';
      if (open) renderPanel();
    }
  }

  // ---- Automated 7-Case Live GPU/CPU A/B Isolation Benchmark ----
  async function runIsolationBenchmark() {
    if (benchRunning) return benchResult;
    benchRunning = true;
    if (!open) toggleOpen();
    benchBtn.disabled = true;
    benchBtn.textContent = 'Đang đo...';
    benchBox.style.display = 'block';
    benchBox.innerHTML = '<div style="color:#38bdf8;">⏳ Đang xoay camera & cô lập 7 trường hợp trực tiếp trên GPU (~5 giây)...</div>';

    const savedState = {
      campusEz: toggles.campusEz,
      nearEz: toggles.nearEz,
      alphaLeafShadow: toggles.alphaLeafShadow,
      foliageSelfShadow: toggles.foliageSelfShadow,
      postFx: getPostProcessing ? !!getPostProcessing() : toggles.postFx,
      shadows: getCinematicShadows ? !!getCinematicShadows() : toggles.shadows,
      camPos: camera?.position?.clone?.(),
      target: controls?.target?.clone?.()
    };

    const defPost = savedState.postFx;
    const cases = [
      { id: 'baseline', label: '0. Hiện tại (Mặc định)', patch: { campusEz: true, nearEz: true, alphaLeafShadow: true, postFx: defPost, shadows: true } },
      { id: 'no_near_ez', label: '1. Tắt ez-tree Quận/Rừng mới', patch: { campusEz: true, nearEz: false, alphaLeafShadow: true, postFx: defPost, shadows: true } },
      { id: 'no_campus_ez', label: '2. Tắt ez-tree Campus (85 cây)', patch: { campusEz: false, nearEz: true, alphaLeafShadow: true, postFx: defPost, shadows: true } },
      { id: 'no_all_ez', label: '3. Tắt TOÀN BỘ ez-tree', patch: { campusEz: false, nearEz: false, alphaLeafShadow: true, postFx: defPost, shadows: true } },
      { id: 'no_leaf_shadow', label: '4. Tắt bóng lá Bake (giữ cây)', patch: { campusEz: true, nearEz: true, alphaLeafShadow: false, postFx: defPost, shadows: true } },
      { id: 'with_gtao', label: '5. Bật thêm GTAO (nặng GPU)', patch: { campusEz: true, nearEz: true, alphaLeafShadow: true, postFx: true, shadows: true } },
      { id: 'no_shadows', label: '6. Tắt toàn bộ Shadows', patch: { campusEz: true, nearEz: true, alphaLeafShadow: true, postFx: defPost, shadows: false } }
    ];

    const measureCase = (cDef) => new Promise(resolve => {
      for (const [k, v] of Object.entries(cDef.patch)) applyToggle(k, v);
      const samples = [];
      let frames = 0;
      const warmup = 6;
      const totalFrames = 26;
      let prev = performance.now();
      const basePos = savedState.camPos ? savedState.camPos.clone() : null;
      const step = (now) => {
        // Gentle orbit/pan motion every frame so engine stays 100% active just like user dragging!
        if (camera && basePos && controls?.target) {
          const ang = Math.sin(frames * 0.22) * 0.14;
          const dx = basePos.x - controls.target.x;
          const dz = basePos.z - controls.target.z;
          const ca = Math.cos(ang), sa = Math.sin(ang);
          camera.position.x = controls.target.x + dx * ca - dz * sa;
          camera.position.z = controls.target.z + dx * sa + dz * ca;
          camera.lookAt(controls.target);
        }
        requestRender?.();
        const dt = now - prev;
        prev = now;
        if (frames >= warmup) {
          samples.push({
            ms: dt,
            jsMs: latestSnapshot.jsMs,
            tris: renderer.info?.render?.triangles ?? 0,
            draws: renderer.info?.render?.drawCalls ?? renderer.info?.render?.calls ?? 0
          });
        }
        frames++;
        if (frames < totalFrames) {
          requestAnimationFrame(step);
        } else {
          const sorted = samples.map(s => s.ms).sort((a, b) => a - b);
          const med = sorted[Math.floor(sorted.length * 0.5)] || 0;
          const p95 = sorted[Math.floor(sorted.length * 0.95)] || med;
          const avgJs = samples.reduce((a, s) => a + s.jsMs, 0) / Math.max(1, samples.length);
          const last = samples[samples.length - 1] || { tris: 0, draws: 0 };
          resolve({
            id: cDef.id,
            label: cDef.label,
            fps: med > 0.1 ? Number((1000 / med).toFixed(1)) : 0,
            medianMs: Number(med.toFixed(1)),
            p95Ms: Number(p95.toFixed(1)),
            avgJsMs: Number(avgJs.toFixed(2)),
            tris: last.tris,
            draws: last.draws
          });
        }
      };
      requestAnimationFrame(step);
    });

    const results = [];
    for (const cDef of cases) {
      results.push(await measureCase(cDef));
    }

    // Restore original camera & toggle states cleanly
    for (const k of ['campusEz', 'nearEz', 'alphaLeafShadow', 'foliageSelfShadow', 'postFx', 'shadows']) {
      applyToggle(k, savedState[k]);
    }
    if (camera && savedState.camPos && controls?.target) {
      camera.position.copy(savedState.camPos);
      controls.target.copy(savedState.target);
      camera.lookAt(controls.target);
    }
    requestRender?.();

    const base = results[0];
    benchResult = {
      timestamp: new Date().toISOString(),
      dpr: renderer.getPixelRatio ? renderer.getPixelRatio() : 1,
      viewport: `${window.innerWidth}x${window.innerHeight}`,
      results: results.map(r => ({
        ...r,
        deltaMs: Number((r.medianMs - base.medianMs).toFixed(1))
      }))
    };
    window.__perfBench = benchResult;
    document.body.dataset.perfBench = JSON.stringify(benchResult);

    benchBox.innerHTML = `
      <div style="color:#34d399;font-weight:700;margin-bottom:4px;">✅ KẾT QUẢ ĐO CÔ LẬP TRỰC TIẾP (DPR ${benchResult.dpr.toFixed(2)})</div>
      <table style="width:100%;border-collapse:collapse;font-size:10px;">
        <thead><tr style="color:#94a3b8;text-align:left;border-bottom:1px solid rgba(255,255,255,.12);">
          <th style="padding:2px 0;">Trường hợp</th><th style="text-align:right;">FPS</th><th style="text-align:right;">ms</th><th style="text-align:right;">Tris</th>
        </tr></thead>
        <tbody>
          ${benchResult.results.map(r => {
            const dCol = r.deltaMs <= -3 ? '#34d399' : r.deltaMs >= 3 ? '#f87171' : '#94a3b8';
            const dTxt = r.id === 'baseline' ? '' : ` (${r.deltaMs > 0 ? '+' : ''}${r.deltaMs})`;
            return `<tr style="border-bottom:1px solid rgba(255,255,255,.05);">
              <td style="padding:2px 0;">${r.label}</td>
              <td style="text-align:right;font-weight:700;color:${r.fps >= 50 ? '#34d399' : r.fps >= 30 ? '#fbbf24' : '#f87171'};">${r.fps}</td>
              <td style="text-align:right;">${r.medianMs}<span style="color:${dCol};font-size:9px;">${dTxt}</span></td>
              <td style="text-align:right;color:#94a3b8;">${(r.tris / 1e6).toFixed(2)}M</td>
            </tr>`;
          }).join('')}
        </tbody>
      </table>
    `;
    benchBtn.disabled = false;
    benchBtn.textContent = '▶ Đo lại (5s)';
    benchRunning = false;
    return benchResult;
  }

  benchBtn.onclick = () => { runIsolationBenchmark(); };
  window.__runPerfBench = runIsolationBenchmark;

  // Optional auto-run via ?perfbench=1 after scene finishes booting
  if (new URLSearchParams(window.location.search).has('perfbench')) {
    const waitReady = setInterval(() => {
      if (document.body.dataset.bootProfile) {
        clearInterval(waitReady);
        setTimeout(() => runIsolationBenchmark(), 1200);
      }
    }, 300);
  }

  return {
    recordFrame,
    noteShadowRebuild() { shadowRebuiltThisFrame = true; },
    noteResize() { resizedThisFrame = true; },
    runIsolationBenchmark,
    dispose() {
      window.removeEventListener('keydown', onKey);
      wrap.remove();
    }
  };
}
