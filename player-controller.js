/**
 * player-controller.js
 * Hollywood Overlook Character-Select Lobby + Sunwind-Style 3rd-Person Exploration Mode.
 * - Real-world human scale (1.66m standing / ~1.68m seated on bike — ~55% of HQ's 3.0m front door).
 * - Fully articulated character with straw sun hat, rolled-sleeve linen shirt, navy trousers,
 *   leather boots, flowing crimson-gold cape, and a real-scale teal touring bicycle.
 * - True cycling pose (hands gripping steering handlebars, legs pedaling the rotating crank!)
 *   and natural walking/running gait when on foot.
 * - Rock-solid capture-phase WASD / Arrow / Vietnamese IME controls + Space Cruise + Shift Sprint.
 */
import * as T from 'three';
import {MeshBVH, acceleratedRaycast} from './vendor/three-mesh-bvh.module.js';

const PALETTE = [0x9e1c24, 0x10b981, 0xd97706, 0x7c3aed, 0x0891b2, 0xdb2777];

// Perspective chase camera presets tuned for a real-scale 1.66m human character
const CHASE_PRESETS = [
  {label: 'Gần', dist: 4.1, height: 1.92, lookY: 1.24},
  {label: 'Rộng', dist: 8.2, height: 3.65, lookY: 1.32},
  {label: 'Bản đồ', ortho: true}
];

export function createPlayerGroundHeight({terrain, clientDistricts, backdropLand}) {
  const {x0, z0, nx, nz, stepX, stepZ} = terrain.grid;
  const x1 = x0 + nx * stepX, z1 = z0 + nz * stepZ;
  const ray = new T.Raycaster(new T.Vector3(), new T.Vector3(0, -1, 0));
  ray.firstHitOnly = true;
  const hits = [];
  return (x, z) => {
    let landY;
    if (backdropLand && (x < x0 || x > x1 || z < z0 || z > z1)) {
      backdropLand.geometry.boundsTree ??= new MeshBVH(backdropLand.geometry, {indirect: true});
      ray.ray.origin.set(x, 1000, z);
      hits.length = 0;
      acceleratedRaycast.call(backdropLand, ray, hits);
      landY = hits[0]?.point.y;
    }
    landY ??= (terrain.surfaceHeight || terrain.height)(x, z);
    const streetY = clientDistricts?.streetSurfaceHeight?.(x, z);
    return streetY == null ? landY : Math.max(streetY, landY ?? -Infinity);
  };
}

export function createPlayerController({
  scene,
  terrain,
  backdropLand,
  camera,
  controls,
  director,
  dataConnector,
  buildingObjects,
  clientDistricts,
  overlookExplorer,
  onEnterBuilding,
  onEnterDistrict,
  onFocusRoomObject,
  onExitBuilding,
  cutawayAnimator
}) {
  let playing = false;
  let lobbyOpen = false;
  let selectedId = 'director';
  let playerRoot = null;
  let avatar = null; // articulated Sunwind character rig
  let capeObj = null;
  let bikeObj = null;
  let yaw = 0;
  let nearestTarget = null;
  let nearestRoomFocus = null;
  let movingNow = false;
  let activeRoomPose = null;
  let outsideReturnPos = null;
  let outsideReturnYaw = 0;

  // Chase camera & riding physics state
  const chaseCam = new T.PerspectiveCamera(54, innerWidth / innerHeight, 0.08, 4000);
  let camPreset = 0;
  let chaseYaw = 0, chasePitch = 0.20, chaseDistBoost = 0;
  let chaseDragging = false, chaseLastX = 0, chaseLastY = 0;
  const chasePos = new T.Vector3(), chaseLook = new T.Vector3();
  let cycling = true, cruise = false;
  let wheelSpin = 0, pedalPhase = 0, walkPhase = 0, capeTime = 0, curSpeed = 0, bikeLean = 0, steerAngle = 0;

  // Logical input flags (immune to Unikey/IME or key-code quirks)
  const input = {fwd: false, back: false, left: false, right: false, sprint: false};
  const _fwd = new T.Vector3();
  const _right = new T.Vector3();
  const _move = new T.Vector3();
  const _pos = new T.Vector3();

  // ---- Character Roster ----
  function getRoster() {
    const dbAgents = (dataConnector?.getAgents?.() || []).map((a, i) => ({
      id: a.id || `agent_${i}`,
      name: a.name || `Nhân sự ${i + 1}`,
      role: a.role || 'AN PHIM Team',
      status: a.status || 'active',
      color: PALETTE[(i + 1) % PALETTE.length],
      source: dataConnector?.cache?.sample === false ? 'Database' : 'Source'
    }));
    const directorLead = {
      id: 'director',
      name: 'An Phan',
      role: 'Đạo diễn · Nhà thám hiểm',
      status: 'active',
      color: PALETTE[0],
      source: 'Source'
    };
    return [directorLead, ...dbAgents];
  }

  // ---- Styles & HUD Elements ----
  const style = document.createElement('style');
  style.textContent = `
    #ap-lobby {
      position: fixed; top: 74px; left: 74px; z-index: 60; width: 278px;
      background: rgba(14, 19, 27, 0.88); color: #eef3f8;
      border: 1px solid rgba(255,255,255,0.14); border-radius: 16px;
      padding: 14px; backdrop-filter: blur(14px);
      box-shadow: 0 16px 40px rgba(0,0,0,0.45);
      font-family: "Be Vietnam Pro", system-ui, sans-serif;
      display: none; flex-direction: column; gap: 10px;
    }
    #ap-lobby.open { display: flex; }
    .ap-lb-hdr { display: flex; align-items: center; justify-content: space-between; }
    .ap-lb-title { font-size: 13px; font-weight: 800; letter-spacing: .04em; color: #ffb84d; text-transform: uppercase; }
    .ap-lb-sub { font-size: 11px; color: #94a3b8; margin-top: 2px; }
    .ap-lb-close { background: rgba(255,255,255,0.08); border: 0; color: #cbd5e1; width: 26px; height: 26px; border-radius: 8px; cursor: pointer; font-weight: 700; }
    .ap-lb-list { display: flex; flex-direction: column; gap: 6px; max-height: 280px; overflow-y: auto; padding-right: 2px; }
    .ap-lb-card {
      display: flex; align-items: center; gap: 10px; padding: 8px 10px;
      background: rgba(255,255,255,0.05); border: 1px solid rgba(255,255,255,0.08);
      border-radius: 11px; cursor: pointer; text-align: left; color: inherit; transition: all .15s;
    }
    .ap-lb-card:hover { background: rgba(255,255,255,0.1); }
    .ap-lb-card.sel { background: rgba(255,184,77,0.16); border-color: #ffb84d; }
    .ap-lb-dot { width: 12px; height: 12px; border-radius: 50%; flex-shrink: 0; box-shadow: 0 0 8px currentColor; }
    .ap-lb-name { font-size: 13px; font-weight: 700; line-height: 1.2; }
    .ap-lb-role { font-size: 11px; color: #94a3b8; margin-top: 2px; }
    .ap-lb-src { margin-left: auto; font-size: 10px; padding: 2px 6px; border-radius: 6px; background: rgba(45,212,191,0.14); color: #5eead4; font-weight: 600; }
    .ap-lb-start {
      width: 100%; padding: 11px 14px; border-radius: 11px; border: 0; cursor: pointer;
      background: linear-gradient(135deg, #ffb84d, #f97316); color: #111827;
      font-size: 13px; font-weight: 800; letter-spacing: .02em;
      box-shadow: 0 6px 18px rgba(249,115,22,0.35);
    }
    .ap-lb-start:hover { filter: brightness(1.07); }

    #ap-play-hud {
      position: fixed; bottom: 86px; left: 50%; transform: translateX(-50%);
      z-index: 65; display: none; flex-direction: column; align-items: center; gap: 8px;
      pointer-events: none; font-family: "Be Vietnam Pro", system-ui, sans-serif;
    }
    #ap-play-hud.active { display: flex; }
    #ap-action-pill {
      display: none; pointer-events: auto; cursor: pointer;
      background: rgba(20, 38, 43, 0.92); color: #ecfdf5;
      border: 1px solid #2dd4bf; border-radius: 999px; padding: 8px 18px;
      font-size: 13px; font-weight: 700; box-shadow: 0 8px 24px rgba(0,0,0,0.4);
      backdrop-filter: blur(10px);
    }
    #ap-action-pill.show { display: inline-flex; align-items: center; gap: 8px; }
    #ap-action-pill kbd, .ap-ctrl-bar kbd {
      background: rgba(255,255,255,0.16); border: 1px solid rgba(255,255,255,0.28);
      border-radius: 5px; padding: 1px 6px; font: 700 11px/1.3 ui-monospace, monospace; color: #fff;
    }
    .ap-ctrl-bar {
      pointer-events: auto; display: flex; align-items: center; gap: 10px;
      background: rgba(14, 19, 27, 0.88); color: #e2e8f0;
      border: 1px solid rgba(255,255,255,0.14); border-radius: 999px;
      padding: 7px 14px; font-size: 12px; backdrop-filter: blur(12px);
      box-shadow: 0 10px 28px rgba(0,0,0,0.4); white-space: nowrap;
    }
    .ap-ctrl-btn {
      background: rgba(255,255,255,0.10); border: 1px solid rgba(255,255,255,0.20);
      color: #f1f5f9; border-radius: 999px; padding: 4px 10px; font-size: 11px;
      font-weight: 700; cursor: pointer; display: inline-flex; align-items: center; gap: 4px;
    }
    .ap-ctrl-btn:hover { background: rgba(255,255,255,0.18); }
    .ap-ctrl-btn.on { background: rgba(45,212,191,0.24); border-color: #2dd4bf; color: #99f6e4; }
    .ap-ctrl-speed {
      font-variant-numeric: tabular-nums; font-weight: 800; color: #fde68a;
      background: rgba(250,204,21,0.14); border: 1px solid rgba(250,204,21,0.32);
      border-radius: 999px; padding: 3px 9px; font-size: 11px;
    }
    .ap-ctrl-exit {
      background: rgba(239,68,68,0.2); border: 1px solid rgba(239,68,68,0.5);
      color: #fca5a5; border-radius: 999px; padding: 4px 10px; font-size: 11px;
      font-weight: 700; cursor: pointer;
    }
    .ap-ctrl-exit:hover { background: rgba(239,68,68,0.35); color: #fff; }
  `;
  document.head.appendChild(style);

  const lobbyEl = document.createElement('div');
  lobbyEl.id = 'ap-lobby';
  document.body.appendChild(lobbyEl);

  const playHud = document.createElement('div');
  playHud.id = 'ap-play-hud';
  playHud.innerHTML = `
    <button id="ap-action-pill" type="button"></button>
    <div class="ap-ctrl-bar">
      <span id="ap-ctrl-who" style="font-weight:700;color:#ffb84d"></span>
      <span class="ap-ctrl-speed" id="ap-ctrl-speed">0 km/h</span>
      <button class="ap-ctrl-btn" id="ap-bike-btn" type="button" title="Đổi đi bộ / đạp xe (phím B)">🚲 Đạp xe <kbd>B</kbd></button>
      <button class="ap-ctrl-btn" id="ap-cruise-btn" type="button" title="Tự chạy (phím Space)">▶ Tự chạy <kbd>Space</kbd></button>
      <button class="ap-ctrl-btn" id="ap-cam-btn" type="button" title="Đổi góc máy (phím C)">🎥 Gần <kbd>C</kbd></button>
      <span><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd></span>
      <span><kbd>E</kbd> Vào</span>
      <button class="ap-ctrl-exit" id="ap-exit-btn" type="button"><kbd>Q</kbd> Thoát</button>
    </div>
  `;
  document.body.appendChild(playHud);
  const actionPill = playHud.querySelector('#ap-action-pill');
  const whoEl = playHud.querySelector('#ap-ctrl-who');
  const speedEl = playHud.querySelector('#ap-ctrl-speed');
  const bikeBtn = playHud.querySelector('#ap-bike-btn');
  const cruiseBtn = playHud.querySelector('#ap-cruise-btn');
  const camBtn = playHud.querySelector('#ap-cam-btn');

  playHud.querySelector('#ap-exit-btn').addEventListener('click', e => { e.currentTarget.blur(); exitPlayMode(); });
  bikeBtn.addEventListener('click', e => { e.currentTarget.blur(); toggleBike(); });
  cruiseBtn.addEventListener('click', e => { e.currentTarget.blur(); toggleCruise(); });
  camBtn.addEventListener('click', e => { e.currentTarget.blur(); cycleCameraPreset(); });
  actionPill.addEventListener('click', e => {
    e.currentTarget.blur();
    if (cutawayAnimator?.isInspecting && cutawayAnimator.staged && !nearestRoomFocus) onExitBuilding?.();
    else triggerAction();
  });

  function renderLobby() {
    const roster = getRoster();
    if (!roster.some(r => r.id === selectedId)) selectedId = roster[0].id;
    const active = roster.find(r => r.id === selectedId) || roster[0];
    overlookExplorer?.setCharacterTint?.(active.color);
    lobbyEl.innerHTML = `
      <div class="ap-lb-hdr">
        <div>
          <div class="ap-lb-title">Chọn nhân vật</div>
          <div class="ap-lb-sub">Sảnh chờ · Góc nhìn Hollywood</div>
        </div>
        <button class="ap-lb-close" type="button" title="Đóng bảng chọn">✕</button>
      </div>
      <div class="ap-lb-list">
        ${roster.map(c => `
          <button class="ap-lb-card ${c.id === selectedId ? 'sel' : ''}" data-char="${c.id}" type="button">
            <span class="ap-lb-dot" style="background:#${c.color.toString(16).padStart(6, '0')};color:#${c.color.toString(16).padStart(6, '0')}"></span>
            <div>
              <div class="ap-lb-name">${c.name}</div>
              <div class="ap-lb-role">${c.role}</div>
            </div>
            <span class="ap-lb-src">${c.source}</span>
          </button>
        `).join('')}
      </div>
      <button class="ap-lb-start" type="button">▶ VÀO SẢNH HQ (BẮT ĐẦU)</button>
    `;
    lobbyEl.querySelector('.ap-lb-close').onclick = () => hideLobby();
    lobbyEl.querySelectorAll('[data-char]').forEach(btn => {
      btn.onclick = () => { selectedId = btn.dataset.char; renderLobby(); };
    });
    lobbyEl.querySelector('.ap-lb-start').onclick = e => {
      e.currentTarget.blur();
      const chosen = getRoster().find(r => r.id === selectedId) || getRoster()[0];
      enterPlayMode(chosen);
    };
  }

  function showLobby() {
    if (playing) return;
    lobbyOpen = true;
    renderLobby();
    lobbyEl.classList.add('open');
  }

  function hideLobby() {
    lobbyOpen = false;
    lobbyEl.classList.remove('open');
  }

  // ---- Ground Height & Shadow ----
  const groundY = createPlayerGroundHeight({terrain, clientDistricts, backdropLand});

  function setPlayerLayer(layer) {
    if (!playerRoot) return;
    playerRoot.traverse(o => o.layers.set(layer));
  }

  function createContactShadow() {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const ctx = c.getContext('2d');
    const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
    g.addColorStop(0, 'rgba(10, 14, 18, 0.44)');
    g.addColorStop(0.55, 'rgba(10, 14, 18, 0.18)');
    g.addColorStop(1, 'rgba(10, 14, 18, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
    const tex = new T.CanvasTexture(c);
    const mat = new T.MeshBasicMaterial({map: tex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1});
    const disc = new T.Mesh(new T.CircleGeometry(0.68, 20), mat);
    disc.rotation.x = -Math.PI / 2;
    disc.position.y = 0.03;
    return disc;
  }

  function useChaseCam() {
    return playing && !cutawayAnimator?.isInspecting && !CHASE_PRESETS[camPreset]?.ortho;
  }

  function syncHudButtons() {
    if (bikeBtn) {
      bikeBtn.classList.toggle('on', cycling);
      bikeBtn.innerHTML = cycling ? '🚶 Đi bộ <kbd>B</kbd>' : '🚲 Đạp xe <kbd>B</kbd>';
    }
    if (cruiseBtn) {
      cruiseBtn.classList.toggle('on', cruise);
      cruiseBtn.innerHTML = cruise ? '⏸ Đang chạy <kbd>Space</kbd>' : '▶ Tự chạy <kbd>Space</kbd>';
    }
    if (camBtn) {
      const p = CHASE_PRESETS[camPreset];
      camBtn.innerHTML = `🎥 ${p.label} <kbd>C</kbd>`;
    }
  }

  function toggleBike(forceVal) {
    cycling = typeof forceVal === 'boolean' ? forceVal : !cycling;
    if (!cycling) cruise = false;
    if (bikeObj) bikeObj.visible = cycling && !activeRoomPose;
    if (playerRoot?.userData?.shadowDisc) {
      playerRoot.userData.shadowDisc.scale.set(cycling ? 0.95 : 0.72, cycling ? 1.45 : 0.72, 1);
    }
    syncHudButtons();
    window.requestRender?.();
  }

  function toggleCruise() {
    cruise = !cruise;
    syncHudButtons();
    window.requestRender?.();
  }

  function cycleCameraPreset() {
    camPreset = (camPreset + 1) % CHASE_PRESETS.length;
    chaseDistBoost = 0;
    const isChase = useChaseCam();
    controls.enabled = !isChase;
    if (!isChase && playerRoot) {
      const p = playerRoot.position;
      director.flyTo({target: [p.x, p.y + 1.4, p.z], position: [p.x + 10, p.y + 14, p.z + 22], span: 24, duration: 500});
    }
    syncHudButtons();
    window.requestRender?.();
  }

  // ---- Sunwind-Style Flowing Crimson-Gold Cape (1.66m real-scale!) ----
  function createBillowingCape(accentHex = 0x9e1c24) {
    const c = document.createElement('canvas');
    c.width = c.height = 256;
    const ctx = c.getContext('2d');
    ctx.clearRect(0, 0, 256, 256);
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(76, 6);
    ctx.lineTo(180, 6);
    ctx.quadraticCurveTo(226, 130, 240, 238);
    ctx.quadraticCurveTo(128, 254, 16, 238);
    ctx.quadraticCurveTo(30, 130, 76, 6);
    ctx.closePath();
    ctx.clip();
    const baseCol = new T.Color(accentHex);
    const darkCol = baseCol.clone().multiplyScalar(0.72);
    const grd = ctx.createLinearGradient(0, 0, 256, 256);
    grd.addColorStop(0, '#' + darkCol.getHexString());
    grd.addColorStop(0.5, '#' + baseCol.getHexString());
    grd.addColorStop(1, '#' + darkCol.getHexString());
    ctx.fillStyle = grd;
    ctx.fillRect(0, 0, 256, 256);
    // Gold-stitched border
    ctx.strokeStyle = '#e8b948';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(82, 14);
    ctx.lineTo(174, 14);
    ctx.quadraticCurveTo(216, 130, 228, 228);
    ctx.quadraticCurveTo(128, 242, 28, 228);
    ctx.quadraticCurveTo(40, 130, 82, 14);
    ctx.closePath();
    ctx.stroke();
    // Sunwind golden sun emblem
    ctx.strokeStyle = '#f2c75a';
    ctx.fillStyle = '#f2c75a';
    ctx.lineWidth = 3.2;
    ctx.beginPath(); ctx.arc(128, 128, 20, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.arc(128, 128, 10, 0, Math.PI * 2); ctx.fill();
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const r0 = 23, r1 = i % 2 === 0 ? 40 : 31;
      ctx.beginPath();
      ctx.moveTo(128 + Math.cos(a) * r0, 128 + Math.sin(a) * r0);
      ctx.lineTo(128 + Math.cos(a) * r1, 128 + Math.sin(a) * r1);
      ctx.stroke();
    }
    ctx.restore();
    const tex = new T.CanvasTexture(c);
    tex.colorSpace = T.SRGBColorSpace;
    const geo = new T.PlaneGeometry(0.68, 1.02, 10, 14);
    geo.translate(0, -0.51, 0);
    const basePos = new Float32Array(geo.attributes.position.array);
    const mat = new T.MeshStandardMaterial({map: tex, alphaTest: 0.45, roughness: 0.78, side: T.DoubleSide});
    const mesh = new T.Mesh(geo, mat);
    mesh.name = 'player-billowing-cape';
    mesh.userData.basePos = basePos;
    return mesh;
  }

  function updateCape(dt, speedRatio) {
    if (!capeObj || !capeObj.visible) return;
    capeTime += dt * (2.6 + speedRatio * 6.5);
    const pos = capeObj.geometry.attributes.position;
    const base = capeObj.userData.basePos;
    const eff = 0.18 + speedRatio * 0.82;
    const lift = 0.14 + eff * 0.86;
    const flutter = 0.032 + eff * 0.105;
    for (let i = 0; i < pos.count; i++) {
      const bx = base[i * 3], by = base[i * 3 + 1];
      const v = Math.min(1, Math.max(0, -by / 1.02));
      const u = bx / 0.34;
      const shoulderWrap = -u * u * 0.08 * (1 - v * 0.55);
      const pleats = Math.cos(u * 4.5 + Math.sin(capeTime * 0.65) * 0.4) * 0.032 * v;
      const windSweepX = Math.sin(capeTime * 0.9 - v * 2.6) * 0.12 * v * eff;
      const wave = Math.sin(capeTime - v * 4.8 + u * 1.4) * flutter * v;
      const spread = 0.72 + v * (0.36 + speedRatio * 0.22);
      const archZ = shoulderWrap + pleats - v * (0.16 + lift * 0.74) - Math.pow(v, 1.5) * eff * 0.24 + wave;
      const archY = by * (1 - lift * 0.36) + v * eff * 0.14 + wave * 0.24;
      pos.setXYZ(i, bx * spread + windSweepX, archY, archZ);
    }
    pos.needsUpdate = true;
    capeObj.geometry.computeVertexNormals();
  }

  // ---- Real-Scale Sunwind Touring Bicycle (wheels Ø 62cm, saddle 84cm, total length 1.52m) ----
  function createTouringBike() {
    const g = new T.Group();
    g.name = 'player-touring-bike';
    const frameMat = new T.MeshStandardMaterial({color: 0x1b8a8f, metalness: 0.48, roughness: 0.30});
    const tireMat = new T.MeshStandardMaterial({color: 0x22272c, roughness: 0.88});
    const rimMat = new T.MeshStandardMaterial({color: 0xdce4eb, metalness: 0.68, roughness: 0.24});
    const leatherMat = new T.MeshStandardMaterial({color: 0x7a4320, roughness: 0.70});
    const bedrollMat = new T.MeshStandardMaterial({color: 0x386a88, roughness: 0.82});
    const brassMat = new T.MeshStandardMaterial({color: 0xd4a44a, metalness: 0.6, roughness: 0.35});

    const wheelR = 0.31;
    const makeWheel = () => {
      const wg = new T.Group();
      const tire = new T.Mesh(new T.TorusGeometry(wheelR, 0.032, 8, 24), tireMat);
      tire.rotation.y = Math.PI / 2;
      const rim = new T.Mesh(new T.TorusGeometry(wheelR - 0.035, 0.015, 6, 22), rimMat);
      rim.rotation.y = Math.PI / 2;
      const hub = new T.Mesh(new T.CylinderGeometry(0.025, 0.025, 0.07, 8).rotateZ(Math.PI / 2), rimMat);
      wg.add(tire, rim, hub);
      for (let i = 0; i < 8; i++) {
        const sp = new T.Mesh(new T.CylinderGeometry(0.005, 0.005, (wheelR - 0.035) * 2, 4), rimMat);
        sp.rotation.x = (i / 8) * Math.PI;
        wg.add(sp);
      }
      return wg;
    };

    const tube = (parent, a, b, r = 0.018, mat = frameMat) => {
      const va = new T.Vector3(...a), vb = new T.Vector3(...b);
      const dir = vb.clone().sub(va), len = dir.length();
      const m = new T.Mesh(new T.CylinderGeometry(r, r, len, 7), mat);
      m.position.copy(va).add(vb).multiplyScalar(0.5);
      m.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), dir.normalize());
      parent.add(m);
      return m;
    };

    // Rear wheel at z = -0.52, bottom bracket (crank) at z = -0.02, y = 0.32
    const rearWheel = makeWheel();
    rearWheel.position.set(0, wheelR, -0.52);
    g.add(rearWheel);

    // Front steerable fork + handlebar assembly pivoted at head tube [0, 0.80, 0.38]
    const steerGroup = new T.Group();
    steerGroup.position.set(0, 0.78, 0.38);
    g.add(steerGroup);
    const frontWheel = makeWheel();
    frontWheel.position.set(0, wheelR - 0.78, 0.14);
    steerGroup.add(frontWheel);
    // Twin fork blades + stem + curved touring handlebars + brown leather grips
    tube(steerGroup, [-0.035, wheelR - 0.78, 0.14], [-0.02, 0.0, 0.0], 0.014, frameMat);
    tube(steerGroup, [ 0.035, wheelR - 0.78, 0.14], [ 0.02, 0.0, 0.0], 0.014, frameMat);
    tube(steerGroup, [0, 0.0, 0.0], [0, 0.14, -0.03], 0.016, rimMat);
    tube(steerGroup, [-0.26, 0.15, -0.06], [0.26, 0.15, -0.06], 0.014, rimMat);
    for (const sx of [-0.24, 0.24]) {
      const grip = new T.Mesh(new T.CylinderGeometry(0.020, 0.020, 0.10, 8).rotateZ(Math.PI / 2), leatherMat);
      grip.position.set(sx, 0.15, -0.06);
      steerGroup.add(grip);
    }
    // Classic brass headlight on front stem
    const lamp = new T.Mesh(new T.CylinderGeometry(0.032, 0.026, 0.06, 10).rotateX(Math.PI / 2), brassMat);
    lamp.position.set(0, 0.06, 0.07);
    steerGroup.add(lamp);

    // Main teal touring diamond frame
    tube(g, [0, 0.31, -0.52], [0, 0.32, -0.02], 0.015); // chainstay
    tube(g, [0, 0.31, -0.52], [0, 0.76, -0.20], 0.014); // seatstay
    tube(g, [0, 0.32, -0.02], [0, 0.82, -0.22], 0.019); // seat tube
    tube(g, [0, 0.32, -0.02], [0, 0.72, 0.38], 0.020);  // down tube
    tube(g, [0, 0.75, -0.19], [0, 0.78, 0.38], 0.018);  // top tube
    tube(g, [0, 0.68, 0.39], [0, 0.82, 0.37], 0.022);   // head tube

    // Rotating crankset & pedals at [0, 0.32, -0.02]
    const crankGroup = new T.Group();
    crankGroup.position.set(0, 0.32, -0.02);
    g.add(crankGroup);
    const chainring = new T.Mesh(new T.CylinderGeometry(0.085, 0.085, 0.012, 16).rotateZ(Math.PI / 2), rimMat);
    chainring.position.x = 0.045;
    crankGroup.add(chainring);
    tube(crankGroup, [-0.09, -0.13, 0], [-0.09, 0, 0], 0.010, rimMat);
    tube(crankGroup, [ 0.09,  0.13, 0], [ 0.09, 0, 0], 0.010, rimMat);
    const pLeft = new T.Mesh(new T.BoxGeometry(0.07, 0.018, 0.06), tireMat);
    pLeft.position.set(-0.12, -0.13, 0);
    const pRight = new T.Mesh(new T.BoxGeometry(0.07, 0.018, 0.06), tireMat);
    pRight.position.set(0.12, 0.13, 0);
    crankGroup.add(pLeft, pRight);

    // Sculpted brown leather saddle at [0, 0.85, -0.22]
    const saddle = new T.Mesh(new T.BoxGeometry(0.15, 0.055, 0.25), leatherMat);
    saddle.position.set(0, 0.85, -0.22);
    g.add(saddle);

    // Rear luggage rack + twin leather touring saddlebags with brass buckles + rolled bedroll
    const rack = new T.Mesh(new T.BoxGeometry(0.17, 0.025, 0.38), rimMat);
    rack.position.set(0, 0.67, -0.50);
    g.add(rack);
    for (const sx of [-0.145, 0.145]) {
      const bag = new T.Mesh(new T.BoxGeometry(0.11, 0.25, 0.29), leatherMat);
      bag.position.set(sx, 0.54, -0.52);
      g.add(bag);
      // Brass buckle accents on each pannier
      const strap = new T.Mesh(new T.BoxGeometry(0.116, 0.03, 0.035), brassMat);
      strap.position.set(sx, 0.58, -0.52);
      g.add(strap);
    }
    const roll = new T.Mesh(new T.CylinderGeometry(0.075, 0.075, 0.32, 12).rotateZ(Math.PI / 2), bedrollMat);
    roll.position.set(0, 0.75, -0.50);
    g.add(roll);
    // Tail red reflector
    const tail = new T.Mesh(new T.SphereGeometry(0.024, 8, 6), new T.MeshBasicMaterial({color: 0xef4444}));
    tail.position.set(0, 0.66, -0.70);
    g.add(tail);

    g.userData = {wheels: [frontWheel, rearWheel], steerGroup, crankGroup, wheelR};
    return g;
  }

  // ---- Real-Proportion Articulated Sunwind Character (1.66m tall standing!) ----
  function createSunwindCharacter(accentHex = 0x9e1c24) {
    const root = new T.Group();
    root.name = 'sunwind-character-rig';

    const skinMat = new T.MeshStandardMaterial({color: 0xf1c29b, roughness: 0.72});
    const hairMat = new T.MeshStandardMaterial({color: 0x3d2415, roughness: 0.85});
    const hatMat = new T.MeshStandardMaterial({color: 0xd9b06a, roughness: 0.88});
    const ribbonMat = new T.MeshStandardMaterial({color: accentHex, roughness: 0.65});
    const shirtMat = new T.MeshStandardMaterial({color: 0xf4efe4, roughness: 0.82});
    const pantsMat = new T.MeshStandardMaterial({color: 0x264369, roughness: 0.86});
    const bootMat = new T.MeshStandardMaterial({color: 0x6b3b1e, roughness: 0.74});
    const beltMat = new T.MeshStandardMaterial({color: 0x522d16, roughness: 0.72});

    // Pelvis (hips root) — seated at y=0.88 on bike, standing at y=0.84
    const hips = new T.Group();
    hips.position.set(0, 0.84, 0);
    root.add(hips);
    const pelvisMesh = new T.Mesh(new T.CapsuleGeometry(0.125, 0.08, 6, 12), pantsMat);
    pelvisMesh.scale.set(1.12, 0.85, 0.86);
    hips.add(pelvisMesh);
    const belt = new T.Mesh(new T.CylinderGeometry(0.145, 0.145, 0.045, 14), beltMat);
    belt.scale.set(1.06, 1, 0.82);
    belt.position.y = 0.06;
    hips.add(belt);

    // Torso (upper body)
    const torso = new T.Group();
    torso.position.set(0, 0.07, 0);
    hips.add(torso);
    const chest = new T.Mesh(new T.CapsuleGeometry(0.135, 0.24, 6, 14), shirtMat);
    chest.scale.set(1.12, 1.0, 0.78);
    chest.position.y = 0.21;
    torso.add(chest);
    // Crimson shoulder mantle / collar clasp tying the cape cleanly
    const mantle = new T.Mesh(new T.CylinderGeometry(0.115, 0.195, 0.11, 14), ribbonMat);
    mantle.scale.set(1.08, 1, 0.84);
    mantle.position.y = 0.37;
    torso.add(mantle);

    // Head + Hair + Woven Straw Sun Hat (real human proportion: head Ø 0.20m)
    const headGroup = new T.Group();
    headGroup.position.set(0, 0.44, 0.01);
    torso.add(headGroup);
    const neck = new T.Mesh(new T.CylinderGeometry(0.048, 0.056, 0.08, 10), skinMat);
    neck.position.y = 0.03;
    headGroup.add(neck);
    const head = new T.Mesh(new T.SphereGeometry(0.102, 14, 12), skinMat);
    head.scale.set(0.92, 1.06, 0.98);
    head.position.y = 0.145;
    headGroup.add(head);
    // Hair cap + neat low ponytail tucked at nape
    const hair = new T.Mesh(new T.SphereGeometry(0.108, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.65), hairMat);
    hair.scale.set(0.94, 1.04, 1.02);
    hair.position.set(0, 0.155, -0.01);
    headGroup.add(hair);
    const pony = new T.Mesh(new T.CapsuleGeometry(0.038, 0.11, 5, 8), hairMat);
    pony.rotation.x = 0.22;
    pony.position.set(0, 0.07, -0.105);
    headGroup.add(pony);
    // Iconic Sunwind woven straw hat (wide brim + dome crown + crimson band)
    const brim = new T.Mesh(new T.CylinderGeometry(0.245, 0.265, 0.016, 22), hatMat);
    brim.position.set(0, 0.205, -0.005);
    brim.rotation.x = -0.07;
    const crown = new T.Mesh(new T.CylinderGeometry(0.102, 0.122, 0.088, 18), hatMat);
    crown.position.set(0, 0.248, -0.008);
    crown.rotation.x = -0.07;
    const band = new T.Mesh(new T.CylinderGeometry(0.118, 0.123, 0.024, 18), ribbonMat);
    band.position.set(0, 0.218, -0.006);
    band.rotation.x = -0.07;
    headGroup.add(brim, crown, band);

    // Articulated Arms (shoulder -> upper sleeve -> elbow -> forearm -> hand)
    const makeArm = (side) => {
      const shoulder = new T.Group();
      shoulder.position.set(side * 0.19, 0.37, 0);
      torso.add(shoulder);
      const sleeve = new T.Mesh(new T.CapsuleGeometry(0.046, 0.16, 5, 10), shirtMat);
      sleeve.position.y = -0.11;
      shoulder.add(sleeve);
      const elbow = new T.Group();
      elbow.position.set(0, -0.24, 0);
      shoulder.add(elbow);
      const forearm = new T.Mesh(new T.CapsuleGeometry(0.034, 0.17, 5, 10), skinMat);
      forearm.position.y = -0.10;
      const hand = new T.Mesh(new T.SphereGeometry(0.036, 8, 8), skinMat);
      hand.position.y = -0.22;
      elbow.add(forearm, hand);
      return {shoulder, elbow};
    };
    const leftArm = makeArm(-1);
    const rightArm = makeArm(1);

    // Articulated Legs (hip -> thigh -> knee -> shin -> leather boot)
    const makeLeg = (side) => {
      const hip = new T.Group();
      hip.position.set(side * 0.095, -0.04, 0);
      hips.add(hip);
      const thigh = new T.Mesh(new T.CapsuleGeometry(0.062, 0.28, 5, 10), pantsMat);
      thigh.position.y = -0.18;
      hip.add(thigh);
      const knee = new T.Group();
      knee.position.set(0, -0.38, 0);
      hip.add(knee);
      const shin = new T.Mesh(new T.CapsuleGeometry(0.048, 0.26, 5, 10), pantsMat);
      shin.position.y = -0.16;
      const boot = new T.Mesh(new T.BoxGeometry(0.09, 0.11, 0.20), bootMat);
      boot.position.set(0, -0.35, 0.035);
      knee.add(shin, boot);
      return {hip, knee};
    };
    const leftLeg = makeLeg(-1);
    const rightLeg = makeLeg(1);

    // Attach cape directly to upper back of torso so it flows naturally with torso lean!
    const capeMount = new T.Group();
    capeMount.position.set(0, 0.39, -0.12);
    torso.add(capeMount);

    return {root, hips, torso, headGroup, leftArm, rightArm, leftLeg, rightLeg, capeMount};
  }

  /** Analytic 2-bone knee/hip pose for cycling pedals & natural walking gait. */
  function poseCharacter(dt) {
    if (!avatar) return;
    const {hips, torso, headGroup, leftArm, rightArm, leftLeg, rightLeg} = avatar;

    if (cycling && !activeRoomPose) {
      // Seated squarely on the touring saddle (y = 0.87, z = -0.22), leaning forward naturally
      hips.position.set(0, 0.87, -0.22);
      torso.rotation.x = 0.38;
      headGroup.rotation.x = -0.30; // look straight ahead down the road

      // Arms reach forward & grip the touring handlebars cleanly!
      const steerReach = steerAngle * 0.18;
      leftArm.shoulder.rotation.set(-1.12, 0.06 + steerReach, 0.16);
      leftArm.elbow.rotation.set(-0.28, 0, 0);
      rightArm.shoulder.rotation.set(-1.12, -0.06 + steerReach, -0.16);
      rightArm.elbow.rotation.set(-0.28, 0, 0);

      // 2-bone IK onto the rotating bicycle pedals around bottom bracket [0, 0.32, -0.02]
      const L1 = 0.38, L2 = 0.38;
      const solvePedalLeg = (leg, phase) => {
        const py = 0.32 + Math.sin(phase) * 0.13;
        const pz = -0.02 + Math.cos(phase) * 0.13;
        const dy = py - (hips.position.y - 0.04); // negative (downward)
        const dz = pz - hips.position.z;          // positive (forward)
        const dist = T.MathUtils.clamp(Math.hypot(dy, dz), 0.18, L1 + L2 - 0.02);
        const baseAng = Math.atan2(dz, -dy);      // angle forward from straight down
        const cosA = T.MathUtils.clamp((L1 * L1 + dist * dist - L2 * L2) / (2 * L1 * dist), -1, 1);
        const cosB = T.MathUtils.clamp((L1 * L1 + L2 * L2 - dist * dist) / (2 * L1 * L2), -1, 1);
        const hipFlex = baseAng + Math.acos(cosA);
        const kneeBend = Math.PI - Math.acos(cosB);
        // In Three.js local +Z forward, -X rotation swings thigh forward; +X bends shin backward
        leg.hip.rotation.set(-hipFlex, 0, 0);
        leg.knee.rotation.set(kneeBend, 0, 0);
      };
      solvePedalLeg(leftLeg, pedalPhase);
      solvePedalLeg(rightLeg, pedalPhase + Math.PI);
    } else {
      // Natural upright standing / walking / jogging gait (1.66m real height!)
      const spRatio = Math.min(1, curSpeed / 9);
      if (movingNow) walkPhase += dt * (5.5 + spRatio * 4.5);
      else walkPhase += (Math.round(walkPhase / Math.PI) * Math.PI - walkPhase) * Math.min(1, dt * 10);

      const swing = movingNow ? Math.sin(walkPhase) * (0.48 + spRatio * 0.25) : 0;
      const bob = movingNow ? Math.abs(Math.sin(walkPhase)) * 0.045 : 0;

      hips.position.set(0, 0.80 + bob, 0);
      torso.rotation.x = movingNow ? 0.06 + spRatio * 0.08 : 0;
      headGroup.rotation.x = -torso.rotation.x * 0.7;

      leftLeg.hip.rotation.set(-swing, 0, 0);
      leftLeg.knee.rotation.set(Math.max(0, swing * 0.85), 0, 0);
      rightLeg.hip.rotation.set(swing, 0, 0);
      rightLeg.knee.rotation.set(Math.max(0, -swing * 0.85), 0, 0);

      leftArm.shoulder.rotation.set(swing * 0.72, 0, 0.07);
      leftArm.elbow.rotation.set(-0.18 - Math.max(0, -swing * 0.45), 0, 0);
      rightArm.shoulder.rotation.set(-swing * 0.72, 0, -0.07);
      rightArm.elbow.rotation.set(-0.18 - Math.max(0, swing * 0.45), 0, 0);
    }
  }

  function clearInputs() {
    input.fwd = input.back = input.left = input.right = input.sprint = false;
  }

  function enterPlayMode(character) {
    hideLobby();
    overlookExplorer?.setVisible?.(false);
    document.activeElement?.blur?.();
    playing = true;
    cruise = false;
    clearInputs();
    playHud.classList.add('active');
    whoEl.textContent = `● ${character.name}`;

    // Spawn cleanly on HQ Forecourt plaza facing south down the sunny boulevard
    const sx = 0, sz = 16;
    const sy = groundY(sx, sz) ?? 6.2;
    yaw = 0; // +Z in Three.js is south toward AN PHIM WORLD gate & boulevard!
    camPreset = 0;
    chaseYaw = yaw;
    chasePitch = 0.20;
    chaseDistBoost = 0;
    cycling = true;
    curSpeed = 0;
    wheelSpin = 0;
    pedalPhase = 0;
    walkPhase = 0;
    bikeLean = 0;
    steerAngle = 0;

    if (playerRoot) scene.remove(playerRoot);
    playerRoot = new T.Group();
    playerRoot.name = 'active-player-character';
    playerRoot.position.set(sx, sy, sz);
    playerRoot.rotation.y = yaw;

    const shadowDisc = createContactShadow();
    shadowDisc.scale.set(0.95, 1.45, 1);
    playerRoot.userData.shadowDisc = shadowDisc;
    playerRoot.add(shadowDisc);

    avatar = createSunwindCharacter(character.color);
    capeObj = createBillowingCape(character.color);
    avatar.capeMount.add(capeObj);
    bikeObj = createTouringBike();
    bikeObj.visible = cycling;
    playerRoot.add(avatar.root, bikeObj);
    scene.add(playerRoot);

    poseCharacter(0);

    // Position perspective chase camera cleanly behind player facing +Z (south toward gate)
    chaseCam.aspect = innerWidth / innerHeight;
    chaseCam.updateProjectionMatrix();
    const p0 = CHASE_PRESETS[0];
    chasePos.set(sx - Math.sin(chaseYaw) * p0.dist, sy + p0.height, sz - Math.cos(chaseYaw) * p0.dist);
    chaseLook.set(sx, sy + p0.lookY, sz + 1.2);
    chaseCam.position.copy(chasePos);
    chaseCam.lookAt(chaseLook);
    controls.enabled = false;
    director.cancel?.();
    syncHudButtons();
    window.requestRender?.();
  }

  function exitPlayMode() {
    if (!playing) return;
    if (cutawayAnimator?.isInspecting) cutawayAnimator.exit({restoreCamera: false});
    playing = false;
    cruise = false;
    controls.enabled = true;
    chaseDragging = false;
    activeRoomPose = null;
    outsideReturnPos = null;
    clearInputs();
    nearestTarget = null;
    actionPill.classList.remove('show');
    playHud.classList.remove('active');
    if (playerRoot) {
      scene.remove(playerRoot);
      playerRoot = null;
      avatar = null;
      capeObj = null;
      bikeObj = null;
    }
    overlookExplorer?.setVisible?.(true);
    director.flyTo(overlookExplorer.viewpoint);
    showLobby();
    window.requestRender?.();
  }

  function findNearestInteractable(px, pz) {
    let best = null, bestD = 16;
    if (buildingObjects) {
      for (const obj of buildingObjects.values()) {
        const b = obj?.userData?.binding;
        if (!b || !b.position) continue;
        const d = Math.hypot(px - b.position[0], pz - b.position[2]);
        if (d < bestD) {
          bestD = d;
          best = {kind: 'building', label: `Vào ${b.name || b.id}`, binding: b};
        }
      }
    }
    if (clientDistricts?.districts) {
      for (const d of clientDistricts.districts) {
        const pt = d.slot?.gateXZ || d.gateXZ || d.center;
        if (!pt) continue;
        const [gx, gz] = pt.length === 3 ? [pt[0], pt[2]] : pt;
        const dist = Math.hypot(px - gx, pz - gz);
        if (dist < bestD) {
          bestD = dist;
          best = {
            kind: 'district',
            label: d.client ? `Tới ${d.client.name}` : `Xem khu ${d.slot?.label || d.label || d.id}`,
            district: d
          };
        }
      }
    }
    return best;
  }

  function describeFocus(focus) {
    if (!focus) return 'Xem chi tiết';
    const map = {
      agent: 'Xem bàn nhân sự', project: 'Xem dự án', task: 'Xem công việc',
      kpi: 'Xem chỉ số', 'calendar-day': 'Xem lịch', document: 'Xem tài liệu',
      receipt: 'Xem phiếu thu/chi', vault: 'Xem két sắt / quỹ', server: 'Xem hệ thống'
    };
    return map[focus.section] || 'Xem mục này';
  }

  function triggerAction() {
    if (!playing) return;
    if (cutawayAnimator?.isInspecting && cutawayAnimator?.staged) {
      if (nearestRoomFocus) onFocusRoomObject?.(nearestRoomFocus);
      return;
    }
    if (!nearestTarget) return;
    if (nearestTarget.kind === 'building') onEnterBuilding?.(nearestTarget.binding);
    else if (nearestTarget.kind === 'district') onEnterDistrict?.(nearestTarget.district);
  }

  function tick(dt) {
    if (!playing || !playerRoot) { movingNow = false; return false; }

    // ---- Indoor Building Cutaway Exploration ----
    const inBuilding = !!(cutawayAnimator?.isInspecting && cutawayAnimator?.staged);
    if (inBuilding) {
      const pose = cutawayAnimator.getPlayerRoomPose?.();
      if (pose && (!activeRoomPose || activeRoomPose.key !== pose.key)) {
        if (!activeRoomPose) {
          outsideReturnPos = playerRoot.position.clone();
          outsideReturnYaw = yaw;
          setPlayerLayer(1);
        }
        playerRoot.position.copy(pose.pos);
        yaw = pose.yaw;
        playerRoot.rotation.y = yaw;
      }
      if (pose) activeRoomPose = pose;
      if (activeRoomPose) {
        if (bikeObj) bikeObj.visible = false;
        if (capeObj) capeObj.visible = false;
        controls.enabled = true;
        playerRoot.position.y = activeRoomPose.floorY;
        const f = (input.fwd ? 1 : 0) - (input.back ? 1 : 0);
        const s = (input.right ? 1 : 0) - (input.left ? 1 : 0);
        movingNow = f !== 0 || s !== 0;
        if (movingNow) {
          camera.getWorldDirection(_fwd);
          _fwd.y = 0;
          if (_fwd.lengthSq() < 1e-4) _fwd.set(0, 0, -1); else _fwd.normalize();
          _right.crossVectors(_fwd, camera.up).normalize();
          _move.set(0, 0, 0).addScaledVector(_fwd, f).addScaledVector(_right, s).normalize();
          curSpeed = input.sprint ? 6.2 : 3.8;
          const nx = playerRoot.position.x + _move.x * curSpeed * dt;
          const nz = playerRoot.position.z + _move.z * curSpeed * dt;
          const {pos: rPos, rot: rRot} = activeRoomPose.section;
          const dx = nx - rPos.x, dz = nz - rPos.z;
          const cos = Math.cos(rRot), sin = Math.sin(rRot);
          const lx = T.MathUtils.clamp(dx * cos - dz * sin, activeRoomPose.bounds.x0, activeRoomPose.bounds.x1);
          const lz = T.MathUtils.clamp(dx * sin + dz * cos, activeRoomPose.bounds.z0, activeRoomPose.bounds.z1);
          let roomX = rPos.x + lx * cos + lz * sin;
          let roomZ = rPos.z - lx * sin + lz * cos;
          if (activeRoomPose.resolvePlayerStep) {
            [roomX, roomZ] = activeRoomPose.resolvePlayerStep(playerRoot.position.x, playerRoot.position.z, roomX, roomZ);
          }
          playerRoot.position.x = roomX;
          playerRoot.position.z = roomZ;
          const targetYaw = Math.atan2(_move.x, _move.z);
          let diff = ((targetYaw - yaw + Math.PI) % (Math.PI * 2)) - Math.PI;
          if (diff < -Math.PI) diff += Math.PI * 2;
          yaw += diff * Math.min(1, dt * 12);
          playerRoot.rotation.y = yaw;
        } else {
          curSpeed = 0;
        }
        poseCharacter(dt);
        const nearObj = cutawayAnimator.getNearestInteriorFocus?.(playerRoot.position, 2.8);
        nearestRoomFocus = nearObj?.focus || null;
        actionPill.innerHTML = nearestRoomFocus
          ? `<kbd>E</kbd> ${describeFocus(nearestRoomFocus)} &nbsp;·&nbsp; <kbd>ESC</kbd> Ra ngoài`
          : `<kbd>ESC</kbd> Ra khỏi tòa nhà`;
        actionPill.classList.add('show');
      } else {
        movingNow = false;
      }
      window.requestRender?.();
      return true;
    }
    nearestRoomFocus = null;

    if (activeRoomPose && !cutawayAnimator?.isInspecting) {
      setPlayerLayer(0);
      activeRoomPose = null;
      if (bikeObj) bikeObj.visible = cycling;
      if (capeObj) capeObj.visible = true;
      controls.enabled = !useChaseCam();
      if (outsideReturnPos) {
        playerRoot.position.copy(outsideReturnPos);
        yaw = outsideReturnYaw;
        playerRoot.rotation.y = yaw;
      }
      outsideReturnPos = null;
    }
    if (cutawayAnimator?.isInspecting) { movingNow = false; return true; }

    // ---- Outdoor Movement (Sunwind Bike Steering / Natural On-Foot Movement) ----
    const throttle = (input.fwd || cruise ? 1 : 0) - (input.back ? 1 : 0);
    const turnIn = (input.left ? 1 : 0) - (input.right ? 1 : 0);
    if (input.back && cruise) { cruise = false; syncHudButtons(); }

    const isChase = useChaseCam();
    const maxSpeed = cycling ? (input.sprint ? 21 : 13.5) : (input.sprint ? 12.5 : 6.8);

    if (cycling && isChase) {
      // Intuitive Sunwind bike steering: W/Space pedals forward, S brakes/reverses, A/D steers smoothly!
      const targetSteer = turnIn * 0.42;
      steerAngle += (targetSteer - steerAngle) * Math.min(1, dt * 10);
      if (bikeObj?.userData?.steerGroup) bikeObj.userData.steerGroup.rotation.y = steerAngle;

      const targetSpeed = throttle > 0 ? maxSpeed : (throttle < 0 ? -4.5 : 0);
      curSpeed += (targetSpeed - curSpeed) * Math.min(1, dt * (throttle !== 0 ? 4.5 : 3.8));
      movingNow = Math.abs(curSpeed) > 0.15 || turnIn !== 0;

      // Turn yaw smoothly (even gently when stationary so player can aim easily!)
      const turnRate = Math.abs(curSpeed) > 0.4 ? 2.15 : 1.75;
      const dirSign = curSpeed < -0.2 ? -1 : 1;
      if (turnIn !== 0) {
        yaw += turnIn * turnRate * dirSign * dt;
      }
      const stepDist = curSpeed * dt;
      const nx = playerRoot.position.x + Math.sin(yaw) * stepDist;
      const nz = playerRoot.position.z + Math.cos(yaw) * stepDist;
      const ny = groundY(nx, nz);

      if (Number.isFinite(ny) && ny > 0.15) {
        playerRoot.position.set(nx, ny, nz);
        if (bikeObj?.userData?.wheels) {
          wheelSpin += stepDist / (bikeObj.userData.wheelR || 0.31);
          for (const w of bikeObj.userData.wheels) w.rotation.x = wheelSpin;
          pedalPhase += stepDist * 2.1;
          if (bikeObj.userData.crankGroup) bikeObj.userData.crankGroup.rotation.x = pedalPhase;
        }
      } else {
        curSpeed *= 0.2;
      }

      playerRoot.rotation.y = yaw;
      // Smooth realistic banking lean into corners
      const targetLean = T.MathUtils.clamp(-turnIn * Math.min(1, Math.abs(curSpeed) / 10) * 0.22, -0.24, 0.24);
      bikeLean += (targetLean - bikeLean) * Math.min(1, dt * 8);
      if (bikeObj) bikeObj.rotation.z = bikeLean;
      if (avatar) avatar.root.rotation.z = bikeLean * 0.85;

      // Gently glide chase camera behind bike unless user is dragging to orbit
      if (!chaseDragging && (Math.abs(curSpeed) > 0.3 || turnIn !== 0)) {
        let cDiff = ((yaw - chaseYaw + Math.PI) % (Math.PI * 2)) - Math.PI;
        if (cDiff < -Math.PI) cDiff += Math.PI * 2;
        chaseYaw += cDiff * Math.min(1, dt * 3.4);
      }
    } else {
      // Camera-relative on-foot movement (or Classic Ortho Map follow)
      const f = throttle;
      const s = -turnIn;
      movingNow = f !== 0 || s !== 0;
      const activeCam = isChase ? chaseCam : camera;
      if (movingNow) {
        activeCam.getWorldDirection(_fwd);
        _fwd.y = 0;
        if (_fwd.lengthSq() < 1e-4) _fwd.set(0, 0, -1); else _fwd.normalize();
        _right.crossVectors(_fwd, activeCam.up).normalize();
        _move.set(0, 0, 0).addScaledVector(_fwd, f).addScaledVector(_right, s).normalize();
        curSpeed += (maxSpeed - curSpeed) * Math.min(1, dt * 9);
        const stepDist = curSpeed * dt;
        const nx = playerRoot.position.x + _move.x * stepDist;
        const nz = playerRoot.position.z + _move.z * stepDist;
        const ny = groundY(nx, nz);
        if (Number.isFinite(ny) && ny > 0.15) {
          const dx = nx - playerRoot.position.x, dz = nz - playerRoot.position.z, dy = ny - playerRoot.position.y;
          playerRoot.position.set(nx, ny, nz);
          if (!isChase) {
            controls.target.set(nx, ny + 1.4, nz);
            camera.position.x += dx;
            camera.position.y += dy;
            camera.position.z += dz;
          }
          if (cycling && bikeObj?.userData?.wheels) {
            wheelSpin += stepDist / (bikeObj.userData.wheelR || 0.31);
            for (const w of bikeObj.userData.wheels) w.rotation.x = wheelSpin;
            pedalPhase += stepDist * 2.1;
            if (bikeObj.userData.crankGroup) bikeObj.userData.crankGroup.rotation.x = pedalPhase;
          }
        }
        const targetYaw = Math.atan2(_move.x, _move.z);
        let diff = ((targetYaw - yaw + Math.PI) % (Math.PI * 2)) - Math.PI;
        if (diff < -Math.PI) diff += Math.PI * 2;
        yaw += diff * Math.min(1, dt * 11);
        playerRoot.rotation.y = yaw;
        if (isChase && !chaseDragging && f > 0) {
          let cDiff = ((yaw - chaseYaw + Math.PI) % (Math.PI * 2)) - Math.PI;
          if (cDiff < -Math.PI) cDiff += Math.PI * 2;
          chaseYaw += cDiff * Math.min(1, dt * 2.4);
        }
      } else {
        curSpeed += (0 - curSpeed) * Math.min(1, dt * 8);
      }
      bikeLean += (0 - bikeLean) * Math.min(1, dt * 8);
      if (bikeObj) bikeObj.rotation.z = bikeLean;
      if (avatar) avatar.root.rotation.z = bikeLean;
    }

    poseCharacter(dt);
    updateCape(dt, Math.min(1, Math.abs(curSpeed) / 15));
    if (speedEl) speedEl.textContent = `${Math.round(Math.abs(curSpeed) * 2.4)} km/h`;

    // Smooth Perspective Chase Camera follow with ground-clearance guard
    if (isChase) {
      const preset = CHASE_PRESETS[camPreset];
      const dist = T.MathUtils.clamp(preset.dist + chaseDistBoost, 2.6, 18);
      const px = playerRoot.position.x, py = playerRoot.position.y, pz = playerRoot.position.z;
      const cosP = Math.cos(chasePitch), sinP = Math.sin(chasePitch);
      let gx = px - Math.sin(chaseYaw) * dist * cosP;
      let gz = pz - Math.cos(chaseYaw) * dist * cosP;
      let gy = py + preset.lookY + dist * sinP + (preset.height - preset.lookY) * 0.45;
      const camGround = groundY(gx, gz);
      if (Number.isFinite(camGround)) gy = Math.max(gy, camGround + 0.72);
      const k = 1 - Math.exp(-dt * 11);
      chasePos.lerp(_pos.set(gx, gy, gz), k);
      chaseLook.lerp(_move.set(px + Math.sin(yaw) * 1.1, py + preset.lookY, pz + Math.cos(yaw) * 1.1), k);
      chaseCam.position.copy(chasePos);
      chaseCam.lookAt(chaseLook);
    }

    nearestTarget = findNearestInteractable(playerRoot.position.x, playerRoot.position.z);
    if (nearestTarget) {
      actionPill.innerHTML = `<kbd>E</kbd> ${nearestTarget.label}`;
      actionPill.classList.add('show');
    } else {
      actionPill.classList.remove('show');
    }
    window.requestRender?.();
    return true;
  }

  // ---- Capture-Phase Rock-Solid Keyboard Controls (Immune to Editor/Director/Unikey IME conflicts!) ----
  function mapKeyAction(e) {
    const c = e.code;
    const k = (e.key || '').toLowerCase();
    if (c === 'KeyW' || c === 'ArrowUp' || k === 'w' || k === 'ư') return 'fwd';
    if (c === 'KeyS' || c === 'ArrowDown' || k === 's') return 'back';
    if (c === 'KeyA' || c === 'ArrowLeft' || k === 'a') return 'left';
    if (c === 'KeyD' || c === 'ArrowRight' || k === 'd') return 'right';
    if (c === 'ShiftLeft' || c === 'ShiftRight' || k === 'shift') return 'sprint';
    return null;
  }

  window.addEventListener('keydown', e => {
    const tag = document.activeElement?.tagName?.toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
    if (lobbyOpen && e.code === 'Enter') {
      e.preventDefault();
      e.stopImmediatePropagation();
      const chosen = getRoster().find(r => r.id === selectedId) || getRoster()[0];
      enterPlayMode(chosen);
      return;
    }
    if (!playing) return;
    const act = mapKeyAction(e);
    if (act) {
      e.preventDefault();
      e.stopImmediatePropagation();
      input[act] = true;
      window.requestRender?.();
      return;
    }
    if (e.code === 'Space') {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (!e.repeat) toggleCruise();
    } else if (e.code === 'KeyB') {
      e.preventDefault(); e.stopImmediatePropagation();
      if (!e.repeat) toggleBike();
    } else if (e.code === 'KeyC') {
      e.preventDefault(); e.stopImmediatePropagation();
      if (!e.repeat) cycleCameraPreset();
    } else if (e.code === 'KeyE') {
      e.preventDefault(); e.stopImmediatePropagation();
      if (!e.repeat) triggerAction();
    } else if (e.code === 'KeyQ') {
      e.preventDefault(); e.stopImmediatePropagation();
      exitPlayMode();
    }
  }, {capture: true});

  window.addEventListener('keyup', e => {
    if (!playing) return;
    const act = mapKeyAction(e);
    if (act) {
      input[act] = false;
      e.stopImmediatePropagation();
    }
  }, {capture: true});

  window.addEventListener('blur', () => { clearInputs(); chaseDragging = false; });
  window.addEventListener('resize', () => { chaseCam.aspect = innerWidth / innerHeight; chaseCam.updateProjectionMatrix(); });

  // Pointer-drag orbit & wheel zoom around character while in Perspective Chase mode
  const dom = controls?.domElement;
  if (dom) {
    dom.addEventListener('pointerdown', e => {
      if (!useChaseCam()) return;
      e.stopImmediatePropagation();
      document.activeElement?.blur?.();
      chaseDragging = true; chaseLastX = e.clientX; chaseLastY = e.clientY;
    }, {capture: true});
    dom.addEventListener('pointermove', e => {
      if (!useChaseCam() || !chaseDragging) return;
      e.stopImmediatePropagation();
      chaseYaw -= (e.clientX - chaseLastX) * 0.0055;
      chasePitch = T.MathUtils.clamp(chasePitch + (e.clientY - chaseLastY) * 0.0045, 0.04, 0.92);
      chaseLastX = e.clientX; chaseLastY = e.clientY;
      window.requestRender?.();
    }, {capture: true});
    const endChaseDrag = e => {
      if (!chaseDragging) return;
      chaseDragging = false;
      if (useChaseCam()) e.stopImmediatePropagation();
    };
    dom.addEventListener('pointerup', endChaseDrag, {capture: true});
    dom.addEventListener('pointercancel', endChaseDrag, {capture: true});
    dom.addEventListener('wheel', e => {
      if (!useChaseCam()) return;
      e.preventDefault(); e.stopImmediatePropagation();
      chaseDistBoost = T.MathUtils.clamp(chaseDistBoost + e.deltaY * 0.0045, -1.6, 8);
      window.requestRender?.();
    }, {capture: true, passive: false});
  }

  return {
    showLobby,
    hideLobby,
    enterPlayMode,
    exitPlayMode,
    toggleBike,
    toggleCruise,
    cycleCameraPreset,
    tick,
    activeCamera: () => (useChaseCam() ? chaseCam : null),
    isPlaying: () => playing,
    isMoving: () => movingNow
  };
}
