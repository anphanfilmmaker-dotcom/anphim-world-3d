/**
 * player-controller.js
 * Hollywood Overlook Character-Select Lobby + 3rd-Person Campus Exploration Mode.
 * - Lobby appears when entering the Hollywood overlook vista; loads characters from
 *   Supabase / DataConnector (or built-in source roster) and previews them live.
 * - Entering Play Mode spawns the chosen character at HQ Forecourt (Sảnh HQ),
 *   controlled with W/A/S/D (+ Shift sprint), E for context actions, Q to exit.
 */
import * as T from 'three';
import {GLTFLoader} from './vendor/GLTFLoader.js';
import {MeshBVH, acceleratedRaycast} from './vendor/three-mesh-bvh.module.js';

const PALETTE = [0xc93b34, 0x10b981, 0xf59e0b, 0x8b5cf6, 0x06b6d4, 0xec4899];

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
  let playerModel = null;
  let mixer = null;
  let idleAction = null;
  let walkAction = null;
  let activeAction = null;
  let yaw = 0;
  let nearestTarget = null;
  let nearestRoomFocus = null;
  let movingNow = false;
  let outdoorScale = 1;
  let indoorScale = 1;
  let activeRoomPose = null;
  let outsideReturnPos = null;
  let outsideReturnYaw = 0;
  const keys = new Set();
  const _fwd = new T.Vector3();
  const _right = new T.Vector3();
  const _move = new T.Vector3();
  const _pos = new T.Vector3();

  // ---- Character Roster (Database / Source) ----
  function getRoster() {
    const dbAgents = (dataConnector?.getAgents?.() || []).map((a, i) => ({
      id: a.id || `agent_${i}`,
      name: a.name || `Nhân sự ${i + 1}`,
      role: a.role || 'AN PHIM Team',
      status: a.status || 'active',
      color: PALETTE[(i + 1) % PALETTE.length],
      source: dataConnector?.cache?.sample === false ? 'Database' : 'Source',
      modelUrl: './assets/hiker_round3.glb'
    }));
    const directorLead = {
      id: 'director',
      name: 'An Phan',
      role: 'Đạo diễn · Nhà thám hiểm',
      status: 'active',
      color: PALETTE[0],
      source: 'Source',
      modelUrl: './assets/hiker_round3.glb'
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
      pointer-events: auto; display: flex; align-items: center; gap: 12px;
      background: rgba(14, 19, 27, 0.88); color: #e2e8f0;
      border: 1px solid rgba(255,255,255,0.14); border-radius: 999px;
      padding: 7px 14px; font-size: 12px; backdrop-filter: blur(12px);
      box-shadow: 0 10px 28px rgba(0,0,0,0.4);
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
      <span><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> Di chuyển</span>
      <span><kbd>E</kbd> Tương tác</span>
      <button class="ap-ctrl-exit" id="ap-exit-btn" type="button"><kbd>Q</kbd> Thoát</button>
    </div>
  `;
  document.body.appendChild(playHud);
  const actionPill = playHud.querySelector('#ap-action-pill');
  const whoEl = playHud.querySelector('#ap-ctrl-who');
  playHud.querySelector('#ap-exit-btn').addEventListener('click', () => exitPlayMode());
  actionPill.addEventListener('click', () => {
    if (cutawayAnimator?.isInspecting && cutawayAnimator.staged && !nearestRoomFocus) {
      onExitBuilding?.();
    } else {
      triggerAction();
    }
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
      btn.onclick = () => {
        selectedId = btn.dataset.char;
        renderLobby();
      };
    });
    lobbyEl.querySelector('.ap-lb-start').onclick = () => {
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

  // ---- 3rd-Person Play Mode ----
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
    g.addColorStop(0, 'rgba(10, 14, 18, 0.42)');
    g.addColorStop(0.55, 'rgba(10, 14, 18, 0.18)');
    g.addColorStop(1, 'rgba(10, 14, 18, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
    const tex = new T.CanvasTexture(c);
    const mat = new T.MeshBasicMaterial({map: tex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1});
    const disc = new T.Mesh(new T.CircleGeometry(0.85, 20), mat);
    disc.rotation.x = -Math.PI / 2;
    disc.position.y = 0.03;
    return disc;
  }

  function applyPlayerScale(s) {
    if (!playerModel) return;
    const c = playerModel.userData.center;
    const minY = playerModel.userData.minY ?? 0;
    playerModel.scale.setScalar(s);
    if (c) playerModel.position.set(-c.x * s, -minY * s, -c.z * s);
    if (playerRoot?.userData?.shadowDisc) {
      const ds = s / (outdoorScale || 1);
      playerRoot.userData.shadowDisc.scale.setScalar(ds);
    }
  }

  function enterPlayMode(character) {
    hideLobby();
    overlookExplorer?.setVisible?.(false);
    playing = true;
    keys.clear();
    playHud.classList.add('active');
    whoEl.textContent = `● ${character.name}`;

    // Spawn at HQ Forecourt (Sảnh HQ)
    const sx = 0, sz = 16;
    const sy = groundY(sx, sz) ?? 6.2;
    yaw = 0;

    if (playerRoot) scene.remove(playerRoot);
    playerRoot = new T.Group();
    playerRoot.name = 'active-player-character';
    playerRoot.position.set(sx, sy, sz);
    const shadowDisc = createContactShadow();
    playerRoot.userData.shadowDisc = shadowDisc;
    playerRoot.add(shadowDisc);
    scene.add(playerRoot);

    new GLTFLoader().load(character.modelUrl || './assets/hiker_round3.glb', gltf => {
      if (!playing || !playerRoot) return;
      playerModel = gltf.scene;
      playerModel.traverse(o => {
        if (!o.isMesh) return;
        // Contact shadow disc handles character grounding at 0ms GPU cost (avoids campus shadow-map spikes)
        o.castShadow = false;
        o.receiveShadow = false;
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of mats) {
          if (m?.color && m.color.r > 0.35 && m.color.r > m.color.g * 1.6 && m.color.r > m.color.b * 1.6) {
            m.color.set(character.color);
          }
        }
      });
      playerModel.updateMatrixWorld(true);
      const box = new T.Box3().setFromObject(playerModel);
      const size = box.getSize(new T.Vector3());
      const center = box.getCenter(new T.Vector3());
      outdoorScale = 2.52 / (size.y || 1.75);
      indoorScale = 1.78 / (size.y || 1.75);
      playerModel.userData.center = center.clone();
      playerModel.userData.minY = box.min.y;
      applyPlayerScale(activeRoomPose ? indoorScale : outdoorScale);
      setPlayerLayer(activeRoomPose ? 1 : 0);
      playerRoot.add(playerModel);

      if (gltf.animations?.length) {
        mixer = new T.AnimationMixer(playerModel);
        const idleClip = gltf.animations.find(a => /idle/i.test(a.name)) || gltf.animations[0];
        const walkClip = gltf.animations.find(a => /walk|run/i.test(a.name)) || idleClip;
        idleAction = mixer.clipAction(idleClip);
        walkAction = mixer.clipAction(walkClip);
        idleAction.play();
        activeAction = idleAction;
      }
      window.requestRender?.();
    });

    // Fly smoothly into 3rd-person camera behind HQ Forecourt
    director.flyTo({
      target: [sx, sy + 2.2, sz],
      position: [sx + 10, sy + 14, sz + 22],
      span: 26,
      duration: 900
    });
  }

  function exitPlayMode() {
    if (!playing) return;
    if (cutawayAnimator?.isInspecting) cutawayAnimator.exit({restoreCamera: false});
    playing = false;
    activeRoomPose = null;
    outsideReturnPos = null;
    keys.clear();
    nearestTarget = null;
    actionPill.classList.remove('show');
    playHud.classList.remove('active');
    if (playerRoot) {
      scene.remove(playerRoot);
      playerRoot = null;
      playerModel = null;
      mixer = null;
      idleAction = null;
      walkAction = null;
      activeAction = null;
    }
    overlookExplorer?.setVisible?.(true);
    director.flyTo(overlookExplorer.viewpoint);
    showLobby();
    window.requestRender?.();
  }

  function switchAnim(next) {
    if (!next || next === activeAction) return;
    next.reset().fadeIn(0.18).play();
    activeAction?.fadeOut(0.18);
    activeAction = next;
  }

  function findNearestInteractable(px, pz) {
    let best = null, bestD = 18;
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
      agent: 'Xem bàn nhân sự',
      project: 'Xem dự án',
      task: 'Xem công việc',
      kpi: 'Xem chỉ số',
      'calendar-day': 'Xem lịch',
      document: 'Xem tài liệu',
      receipt: 'Xem phiếu thu/chi',
      vault: 'Xem két sắt / quỹ',
      server: 'Xem hệ thống'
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
    if (nearestTarget.kind === 'building') {
      onEnterBuilding?.(nearestTarget.binding);
    } else if (nearestTarget.kind === 'district') {
      onEnterDistrict?.(nearestTarget.district);
    }
  }

  function tick(dt) {
    if (!playing || !playerRoot) { movingNow = false; return false; }
    if (mixer) mixer.update(dt);

    const inBuilding = !!(cutawayAnimator?.isInspecting && cutawayAnimator?.staged);
    if (inBuilding) {
      const pose = cutawayAnimator.getPlayerRoomPose?.();
      if (pose && (!activeRoomPose || activeRoomPose.key !== pose.key)) {
        if (!activeRoomPose) {
          outsideReturnPos = playerRoot.position.clone();
          outsideReturnYaw = yaw;
          setPlayerLayer(1);
          applyPlayerScale(indoorScale);
        }
        playerRoot.position.copy(pose.pos);
        yaw = pose.yaw;
        playerRoot.rotation.y = yaw;
      }
      if (pose) activeRoomPose = pose;
      if (activeRoomPose) {
        playerRoot.position.y = activeRoomPose.floorY;
        let f = 0, s = 0;
        if (keys.has('KeyW')) f += 1;
        if (keys.has('KeyS')) f -= 1;
        if (keys.has('KeyD')) s += 1;
        if (keys.has('KeyA')) s -= 1;

        movingNow = f !== 0 || s !== 0;
        if (movingNow) {
          camera.getWorldDirection(_fwd);
          _fwd.y = 0;
          if (_fwd.lengthSq() < 1e-4) _fwd.set(0, 0, -1); else _fwd.normalize();
          _right.crossVectors(_fwd, camera.up).normalize();
          _move.set(0, 0, 0).addScaledVector(_fwd, f).addScaledVector(_right, s).normalize();

          const speed = (keys.has('ShiftLeft') || keys.has('ShiftRight')) ? 6.8 : 4.2;
          const nx = playerRoot.position.x + _move.x * speed * dt;
          const nz = playerRoot.position.z + _move.z * speed * dt;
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
          switchAnim(walkAction);
        } else {
          switchAnim(idleAction);
        }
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
      applyPlayerScale(outdoorScale);
      const secPos = activeRoomPose.section?.pos;
      if (outsideReturnPos && (!secPos || Math.hypot(outsideReturnPos.x - secPos.x, outsideReturnPos.z - secPos.z) < 22)) {
        playerRoot.position.copy(outsideReturnPos);
        yaw = outsideReturnYaw;
        playerRoot.rotation.y = yaw;
      } else if (secPos) {
        const [gx = 0, gz = 1] = activeRoomPose.section.gate || [0, 1];
        const rot = activeRoomPose.section.rot || 0;
        const gLen = Math.hypot(gx, gz) || 1;
        const lx = (gx / gLen) * 11, lz = (gz / gLen) * 11;
        const ox = secPos.x + lx * Math.cos(rot) + lz * Math.sin(rot);
        const oz = secPos.z - lx * Math.sin(rot) + lz * Math.cos(rot);
        const oy = groundY(ox, oz) ?? secPos.y;
        playerRoot.position.set(ox, oy, oz);
      }
      activeRoomPose = null;
      outsideReturnPos = null;
    }
    if (cutawayAnimator?.isInspecting) { movingNow = false; return true; }

    let f = 0, s = 0;
    if (keys.has('KeyW')) f += 1;
    if (keys.has('KeyS')) f -= 1;
    if (keys.has('KeyD')) s += 1;
    if (keys.has('KeyA')) s -= 1;

    movingNow = f !== 0 || s !== 0;
    if (movingNow) {
      camera.getWorldDirection(_fwd);
      _fwd.y = 0;
      if (_fwd.lengthSq() < 1e-4) _fwd.set(0, 0, -1); else _fwd.normalize();
      _right.crossVectors(_fwd, camera.up).normalize();
      _move.set(0, 0, 0).addScaledVector(_fwd, f).addScaledVector(_right, s).normalize();

      const speed = (keys.has('ShiftLeft') || keys.has('ShiftRight')) ? 19 : 11;
      const nx = playerRoot.position.x + _move.x * speed * dt;
      const nz = playerRoot.position.z + _move.z * speed * dt;
      const ny = groundY(nx, nz);

      if (ny > 0.15) {
        const dx = nx - playerRoot.position.x;
        const dz = nz - playerRoot.position.z;
        const dy = ny - playerRoot.position.y;
        playerRoot.position.set(nx, ny, nz);
        controls.target.set(nx, ny + 2.2, nz);
        camera.position.x += dx;
        camera.position.y += dy;
        camera.position.z += dz;
      }

      const targetYaw = Math.atan2(_move.x, _move.z);
      let diff = ((targetYaw - yaw + Math.PI) % (Math.PI * 2)) - Math.PI;
      if (diff < -Math.PI) diff += Math.PI * 2;
      yaw += diff * Math.min(1, dt * 12);
      playerRoot.rotation.y = yaw;
      switchAnim(walkAction);
    } else {
      switchAnim(idleAction);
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

  window.addEventListener('keydown', e => {
    const tag = document.activeElement?.tagName?.toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
    if (lobbyOpen && e.code === 'Enter') {
      const chosen = getRoster().find(r => r.id === selectedId) || getRoster()[0];
      enterPlayMode(chosen);
      return;
    }
    if (!playing) return;
    if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ShiftLeft', 'ShiftRight'].includes(e.code)) {
      keys.add(e.code);
    } else if (e.code === 'KeyE') {
      triggerAction();
    } else if (e.code === 'KeyQ') {
      exitPlayMode();
    }
  });
  window.addEventListener('keyup', e => keys.delete(e.code));
  window.addEventListener('blur', () => keys.clear());

  return {
    showLobby,
    hideLobby,
    enterPlayMode,
    exitPlayMode,
    tick,
    isPlaying: () => playing,
    isMoving: () => movingNow
  };
}
