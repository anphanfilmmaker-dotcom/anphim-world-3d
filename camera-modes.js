/**
 * camera-modes.js
 * Thanh điều khiển camera kiểu GeminIsland: Pan / Orbit / Walk + Recentre + Character.
 * - Pan:   kéo chuột trái để di chuyển bản đồ, chuột phải để xoay.
 * - Orbit: kéo chuột trái để xoay, chuột phải để di chuyển (mặc định cũ của campus).
 * - Walk:  góc nhìn thứ nhất bằng PerspectiveCamera riêng. Kéo chuột để nhìn, W/A/S/D hoặc mũi tên để đi,
 *          Shift chạy nhanh, Esc để thoát. Camera bám theo mặt đất/mặt đường.
 * - Recentre: bay về toàn cảnh; la bàn xoay theo hướng camera.
 * - Character: mở sảnh chọn nhân vật (player-controller) hoặc thoát chế độ nhân vật.
 */
import * as T from 'three';

const EYE_HEIGHT = 1.56;
const WALK_SPEED = 9, SPRINT_SPEED = 22;
const LOOK_SENS = 0.0042;
const MOVE_KEYS = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ShiftLeft', 'ShiftRight', 'Space']);

const ICONS = {
  pan: '<path d="M12 3v18M3 12h18M12 3l-3 3M12 3l3 3M12 21l-3-3M12 21l3-3M3 12l3-3M3 12l3 3M21 12l-3-3M21 12l-3 3"/>',
  orbit: '<path d="M21 12a9 9 0 1 1-2.64-6.36"/><polyline points="21 3 21 9 15 9"/>',
  walk: '<circle cx="12" cy="4.5" r="2"/><path d="M8.5 20.5L10.8 14l3.2 2.8.6 3.7"/><path d="M10.8 14l1-5.2"/><path d="M7.5 12.4l3.8-3.4 3.4 1 2.3 2.2"/>',
  character: '<rect x="7.5" y="3.5" width="9" height="8" rx="2"/><path d="M5.5 20.5v-2.2a3.8 3.8 0 0 1 3.8-3.8h5.4a3.8 3.8 0 0 1 3.8 3.8v2.2"/>',
  diorama: '<path d="M4 9l8-5 8 5-8 5-8-5z"/><path d="M4 15l8 5 8-5"/><path d="M4 9v6M20 9v6"/>'
};
const svg = (body, extra = '') => `<svg class="apc-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" ${extra}>${body}</svg>`;

export function createCameraModes({
  camera, controls, director, renderer, groundHeight,
  homeView, recentre, playerController,
  getProjectionMode = null, setProjectionMode = null,
  collidables = () => [], isEditing = () => false, onChange = () => {}
}) {
  let mode = 'orbit';
  let prevMode = 'orbit';

  // ---- First-person camera (Walk) ----
  const walkCam = new T.PerspectiveCamera(68, innerWidth / innerHeight, 0.1, 4000);
  walkCam.rotation.order = 'YXZ';
  let yaw = 0, pitch = 0, eyeY = 0;
  const keys = new Set();
  const _f = new T.Vector3(), _r = new T.Vector3(), _m = new T.Vector3();
  let dragging = false, lastX = 0, lastY = 0;

  // ---- UI ----
  const style = document.createElement('style');
  style.textContent = `
    #ap-cam-controls { position: fixed; left: 50%; top: 14px; transform: translateX(-50%); z-index: 55; display: flex; gap: 6px; align-items: center;
      font-family: "Be Vietnam Pro", system-ui, sans-serif; pointer-events: none; white-space: nowrap; }
    @media (max-width: 1480px) and (min-width: 1001px) { #ap-cam-controls { left: 43%; } }
    @media (max-width: 1000px) { #ap-cam-controls { top: 62px; } }
    #ap-cam-controls.hidden { display: none; }
    .apc-group { pointer-events: auto; display: inline-flex; padding: 3px; border-radius: 999px; background: rgba(255,255,255,.94);
      box-shadow: 0 8px 24px rgba(15,28,18,.18); }
    .apc-mode, .apc-pill { appearance: none; border: 0; font: inherit; font-size: 12px; font-weight: 600; cursor: pointer;
      display: inline-flex; align-items: center; gap: 5px; border-radius: 999px; transition: background .14s, color .14s, transform .14s; }
    .apc-mode { background: transparent; color: #5b6560; padding: 5px 10px; min-height: 29px; }
    .apc-mode:hover:not(.on) { color: #161b18; }
    .apc-mode.on { background: #161b18; color: #fff; }
    .apc-pill { pointer-events: auto; background: rgba(255,255,255,.94); color: #161b18; padding: 5px 11px 5px 9px; min-height: 35px;
      box-shadow: 0 8px 24px rgba(15,28,18,.18); }
    .apc-pill:hover { transform: translateY(-1px); }
    .apc-pill.on { background: #161b18; color: #fff; }
    .apc-icon { width: 15px; height: 15px; flex-shrink: 0; }
    .apc-dot { width: 8px; height: 8px; border-radius: 50%; background: #8b5cf6; border: 1px solid rgba(22,27,24,.22); }
    #ap-walk-hint { position: fixed; left: 50%; bottom: 72px; transform: translateX(-50%); z-index: 55; display: none;
      background: rgba(14,19,27,.82); color: #eef3f8; padding: 8px 14px; border-radius: 999px; font: 600 12px "Be Vietnam Pro", system-ui, sans-serif; }
    #ap-walk-hint kbd { background: rgba(255,255,255,.14); border-radius: 5px; padding: 1px 6px; margin: 0 2px; font: inherit; }
    body.ap-walking #ap-walk-hint { display: block; }
    body.ap-walking canvas { cursor: grab; }
    body.ap-walking.ap-looking canvas { cursor: grabbing; }
    body.ap-panning canvas { cursor: grab; }
    body.ap-panning.ap-pan-dragging canvas { cursor: grabbing; }
    @media (max-width: 768px) {
      #ap-cam-controls {
        top: calc(env(safe-area-inset-top, 0px) + 56px);
        left: 50%;
        transform: translateX(-50%);
        max-width: calc(100vw - 16px);
        gap: 4px;
      }
      #ap-cam-controls .apc-mode[data-mode="walk"] { display: none; }
      #ap-cam-controls .apc-group { padding: 2px; background: rgba(16, 25, 32, .84); border: 1px solid rgba(255,255,255,.16); backdrop-filter: blur(12px); -webkit-backdrop-filter: blur(12px); }
      #ap-cam-controls .apc-mode { padding: 5px 9px; min-height: 30px; font-size: 11px; color: #b8ccc5; gap: 4px; }
      #ap-cam-controls .apc-mode.on { background: linear-gradient(155deg,#ffae42 0%,#f08214 100%); color: #172125; }
      #ap-cam-controls .apc-pill { padding: 5px 9px 5px 7px; min-height: 34px; font-size: 11px; background: rgba(16, 25, 32, .84); color: #f7fbf9; border: 1px solid rgba(255,255,255,.16); backdrop-filter: blur(12px); -webkit-backdrop-filter: blur(12px); }
      #ap-cam-controls .apc-pill.on { background: linear-gradient(155deg,#ffae42 0%,#f08214 100%); color: #172125; border-color: rgba(255,255,255,.35); }
      #ap-cam-controls .apc-icon { width: 13px; height: 13px; }
      body.ap-exploring #ap-cam-controls { display: none !important; }
    }
  `;
  document.head.append(style);

  const root = document.createElement('div');
  root.id = 'ap-cam-controls';
  root.setAttribute('role', 'toolbar');
  root.innerHTML = `
    <div class="apc-group" role="group" aria-label="Chế độ camera">
      <button type="button" class="apc-mode" data-mode="pan" title="Kéo chuột trái để di chuyển bản đồ">${svg(ICONS.pan)}<span>Pan</span></button>
      <button type="button" class="apc-mode" data-mode="orbit" title="Kéo chuột trái để xoay và nghiêng">${svg(ICONS.orbit)}<span>Orbit</span></button>
      <button type="button" class="apc-mode" data-mode="walk" title="Đi bộ góc nhìn thứ nhất (W/A/S/D)">${svg(ICONS.walk)}<span>Walk</span></button>
    </div>
    <button type="button" class="apc-pill" id="apc-proj" title="Chuyển góc ống kính Diorama 3D (FOV 34°) ↔ Bản đồ phẳng (Ortho)">${svg(ICONS.diorama)}<span id="apc-proj-label">Diorama</span></button>
    <button type="button" class="apc-pill" id="apc-recentre" title="Về toàn cảnh">
      <svg class="apc-icon" viewBox="0 0 24 24" fill="none" aria-hidden="true" style="width:17px;height:17px">
        <circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="1.8" stroke-opacity=".35"/>
        <g id="apc-compass"><polygon points="12,4.2 14.7,12 9.3,12" fill="#d94e43"/><polygon points="12,19.8 14.7,12 9.3,12" fill="currentColor" fill-opacity=".55"/></g>
      </svg><span>Recentre</span>
    </button>
  `;
  document.body.append(root);
  const hint = document.createElement('div');
  hint.id = 'ap-walk-hint';
  hint.innerHTML = '<kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> đi · <kbd>Shift</kbd> chạy · kéo chuột để nhìn · đi sát cửa chính HQ tự mở · <kbd>Esc</kbd> thoát';
  document.body.append(hint);

  const modeBtns = [...root.querySelectorAll('.apc-mode')];
  const compass = root.querySelector('#apc-compass');
  const projBtn = root.querySelector('#apc-proj');
  const projLabel = root.querySelector('#apc-proj-label');
  if (projBtn && (!getProjectionMode || !setProjectionMode)) projBtn.style.display = 'none';

  function syncUI() {
    for (const b of modeBtns) {
      const on = b.dataset.mode === mode;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', String(on));
    }
    window.__cockpitFrame?.renderExplorerState?.(!!playerController?.isPlaying?.());
    if (projBtn && getProjectionMode) {
      const isDiorama = getProjectionMode() === 'diorama';
      projBtn.classList.toggle('on', isDiorama && mode !== 'walk');
      projBtn.setAttribute('aria-pressed', String(isDiorama));
      projBtn.style.display = mode === 'walk' ? 'none' : '';
      if (projLabel) projLabel.textContent = isDiorama ? 'Diorama 3D' : 'Bản đồ';
    }
    document.body.classList.toggle('ap-walking', mode === 'walk');
    document.body.classList.toggle('ap-panning', mode === 'pan');
  }

  // ---- Walk mode ----
  const _spawnBox = new T.Box3();
  const _spawnSocket = new T.Vector3();
  const _spawnCenter = new T.Vector3();
  function resolveSafeWalkSpawn(tx, tz) {
    const list = collidables();
    let sx = tx, sz = tz;
    let faceTarget = null;
    for (const obj of list) {
      if (!obj?.visible) continue;
      _spawnBox.setFromObject(obj);
      if (!Number.isFinite(_spawnBox.min.x)) continue;
      const pad = 1.2;
      if (sx >= _spawnBox.min.x - pad && sx <= _spawnBox.max.x + pad && sz >= _spawnBox.min.z - pad && sz <= _spawnBox.max.z + pad) {
        // Never spawn trapped inside any building! Use its front entry-socket if present, else step cleanly outside toward camera.
        const sock = obj.getObjectByName?.('entry-socket');
        if (sock) {
          sock.updateWorldMatrix(true, false);
          sock.getWorldPosition(_spawnSocket);
          _spawnBox.getCenter(_spawnCenter);
          let dx = _spawnSocket.x - _spawnCenter.x;
          let dz = _spawnSocket.z - _spawnCenter.z;
          const len = Math.hypot(dx, dz) || 1;
          dx /= len; dz /= len;
          const cx = _spawnSocket.x + dx * 3.0;
          const cz = _spawnSocket.z + dz * 3.0;
          const cgy = groundHeight(cx, cz);
          if (Number.isFinite(cgy) && cgy > 0.15) {
            sx = cx; sz = cz;
            faceTarget = [_spawnSocket.x, _spawnSocket.z];
            break;
          }
        }
        // Fallback: push outward along camera direction until 2.4m clear of the building box
        let dx = camera.position.x - tx, dz = camera.position.z - tz;
        const len = Math.hypot(dx, dz) || 1;
        dx /= len; dz /= len;
        for (let dist = 2.0; dist <= 26.0; dist += 1.5) {
          const cx = tx + dx * dist, cz = tz + dz * dist;
          const outside = cx < _spawnBox.min.x - 1.8 || cx > _spawnBox.max.x + 1.8 || cz < _spawnBox.min.z - 1.8 || cz > _spawnBox.max.z + 1.8;
          const cgy = groundHeight(cx, cz);
          if (outside && Number.isFinite(cgy) && cgy > 0.15) {
            sx = cx; sz = cz;
            faceTarget = [tx, tz];
            break;
          }
        }
        break;
      }
    }
    return { x: sx, z: sz, faceTarget };
  }

  function enterWalk() {
    // Đứng tại điểm camera đang nhìn — nếu đang chĩa vào trong tòa nhà (như HQ), tự đưa ra ngay sảnh trước cửa để không bao giờ bị kẹt!
    const t = controls.target;
    const safe = resolveSafeWalkSpawn(t.x, t.z);
    if (safe.faceTarget) {
      const fx = safe.faceTarget[0] - safe.x;
      const fz = safe.faceTarget[1] - safe.z;
      yaw = Math.atan2(-fx, -fz);
    } else {
      camera.getWorldDirection(_f);
      yaw = Math.atan2(-_f.x, -_f.z);
    }
    pitch = -0.05;
    const gy = groundHeight(safe.x, safe.z);
    eyeY = (Number.isFinite(gy) ? gy : t.y) + EYE_HEIGHT;
    walkCam.position.set(safe.x, eyeY, safe.z);
    walkCam.aspect = innerWidth / innerHeight;
    walkCam.updateProjectionMatrix();
    walkCam.rotation.set(pitch, yaw, 0);
    controls.enabled = false;
    director.cancel?.();
    keys.clear();
  }

  function exitWalk() {
    controls.enabled = true;
    dragging = false;
    document.body.classList.remove('ap-looking');
    keys.clear();
    // Trả về camera bản đồ, nhìn xuống đúng chỗ đang đứng.
    const p = walkCam.position;
    const y = eyeY - EYE_HEIGHT;
    const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
    director.flyTo({target: [p.x, y + 1, p.z], position: [p.x - fx * 46, y + 44, p.z - fz * 46], span: 42});
  }

  function setMode(next) {
    if (next === mode) { syncUI(); return; }
    if (next === 'walk' && isEditing()) return;
    if (next === 'walk' && playerController?.isPlaying?.()) playerController.exitPlayMode?.();
    if (mode === 'walk') exitWalk();
    prevMode = mode === 'walk' ? prevMode : mode;
    mode = next;
    if (mode === 'walk') enterWalk();
    else {
      controls.enabled = true;
      controls.enablePan = true;
      director.syncButtons?.();
    }
    syncUI();
    onChange(mode);
    window.requestRender?.();
  }

  // Va chạm tường thông minh:
  // - Chỉ chặn mặt tường hướng về phía người đi (dot < -0.05) -> nếu lỡ ở bên trong vẫn luôn đi thoát ra ngoài được, KHÔNG BAO GIỜ KẸT!
  // - Bỏ qua các cánh cửa trượt đang mở (noWalkBlock) và ruột nội thất trang trí (hqNightShowcase).
  // - Hỗ trợ trượt mượt dọc tường (wall-sliding) khi đi xiên góc.
  const wallRay = new T.Raycaster();
  wallRay.firstHitOnly = false;
  const _o = new T.Vector3();
  const _n = new T.Vector3();
  const _slide = new T.Vector3();
  function isVisibleWalkBlocker(obj) {
    for (let cur = obj; cur; cur = cur.parent) {
      if (!cur.visible) return false;
      if (cur.userData?.noWalkBlock || cur.userData?.hqNightShowcase) return false;
    }
    return true;
  }
  function blocked(dir, step) {
    const list = collidables();
    if (!list.length) return false;
    _o.set(walkCam.position.x, eyeY - EYE_HEIGHT * 0.45, walkCam.position.z);
    wallRay.set(_o, dir);
    wallRay.far = step + 0.72;
    const hits = wallRay.intersectObjects(list, true);
    for (let i = 0; i < hits.length; i++) {
      const h = hits[i];
      if (!h.face || !isVisibleWalkBlocker(h.object)) continue;
      _n.copy(h.face.normal).transformDirection(h.object.matrixWorld).normalize();
      if (Math.abs(_n.y) >= 0.7) continue;
      // Only block when moving INTO a front-facing wall; walking outward from inside is always allowed so you can never get trapped!
      if (_n.dot(dir) < -0.05) return true;
    }
    return false;
  }

  function stepWalk(dt) {
    let f = 0, s = 0;
    if (keys.has('KeyW') || keys.has('ArrowUp')) f += 1;
    if (keys.has('KeyS') || keys.has('ArrowDown')) f -= 1;
    if (keys.has('KeyD') || keys.has('ArrowRight')) s += 1;
    if (keys.has('KeyA') || keys.has('ArrowLeft')) s -= 1;
    let moved = false;
    if (f || s) {
      _f.set(-Math.sin(yaw), 0, -Math.cos(yaw));
      _r.set(-_f.z, 0, _f.x);
      _m.set(0, 0, 0).addScaledVector(_f, f).addScaledVector(_r, s).normalize();
      const sp = (keys.has('ShiftLeft') || keys.has('ShiftRight')) ? SPRINT_SPEED : WALK_SPEED;
      const dist = sp * dt;
      const tryStep = (dx, dz) => {
        const len = Math.hypot(dx, dz);
        if (len < 1e-4) return false;
        _slide.set(dx / len, 0, dz / len);
        const nx = walkCam.position.x + dx, nz = walkCam.position.z + dz;
        const gy = groundHeight(nx, nz);
        if (Number.isFinite(gy) && gy > 0.15 && !blocked(_slide, len)) {
          walkCam.position.x = nx;
          walkCam.position.z = nz;
          return true;
        }
        return false;
      };
      if (!tryStep(_m.x * dist, _m.z * dist)) {
        // Smooth wall-sliding along X or Z axis when grazing a wall or doorway
        if (!tryStep(_m.x * dist, 0)) tryStep(0, _m.z * dist);
      }
      moved = true;
    }
    const gy = groundHeight(walkCam.position.x, walkCam.position.z);
    if (Number.isFinite(gy)) {
      const goal = gy + EYE_HEIGHT;
      eyeY += (goal - eyeY) * Math.min(1, dt * 10);
      if (Math.abs(goal - eyeY) > 0.01) moved = true;
    }
    walkCam.position.y = eyeY;
    walkCam.rotation.set(pitch, yaw, 0);
    return moved || dragging;
  }

  // Kéo chuột để nhìn quanh (không cần khóa con trỏ).
  const canvas = renderer.domElement;
  canvas.addEventListener('pointerdown', e => {
    if (mode === 'pan' && e.button === 0) document.body.classList.add('ap-pan-dragging');
    if (mode !== 'walk') return;
    e.stopImmediatePropagation();
    dragging = true; lastX = e.clientX; lastY = e.clientY;
    document.body.classList.add('ap-looking');
    canvas.setPointerCapture?.(e.pointerId);
  }, {capture: true});
  canvas.addEventListener('pointermove', e => {
    if (mode !== 'walk' || !dragging) return;
    e.stopImmediatePropagation();
    yaw -= (e.clientX - lastX) * LOOK_SENS;
    pitch = T.MathUtils.clamp(pitch - (e.clientY - lastY) * LOOK_SENS, -1.35, 1.2);
    lastX = e.clientX; lastY = e.clientY;
    window.requestRender?.();
  }, {capture: true});
  const endDrag = e => {
    document.body.classList.remove('ap-pan-dragging');
    if (mode !== 'walk') return;
    e.stopImmediatePropagation();
    dragging = false;
    document.body.classList.remove('ap-looking');
  };
  canvas.addEventListener('pointerup', endDrag, {capture: true});
  canvas.addEventListener('pointercancel', endDrag, {capture: true});
  canvas.addEventListener('click', e => { if (mode === 'walk') e.stopImmediatePropagation(); }, {capture: true});
  canvas.addEventListener('wheel', e => { if (mode === 'walk') { e.preventDefault(); e.stopImmediatePropagation(); } }, {capture: true, passive: false});

  // Phím trong Walk: chặn trước để không kích hoạt phím tắt của editor/nhân vật.
  window.addEventListener('keydown', e => {
    if (mode !== 'walk') return;
    const tag = document.activeElement?.tagName?.toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
    if (e.code === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); setMode(prevMode); return; }
    if (MOVE_KEYS.has(e.code)) { e.preventDefault(); e.stopImmediatePropagation(); keys.add(e.code); window.requestRender?.(); }
  }, {capture: true});
  window.addEventListener('keyup', e => { if (mode === 'walk' && keys.delete(e.code)) e.stopImmediatePropagation(); }, {capture: true});
  window.addEventListener('blur', () => keys.clear());
  window.addEventListener('resize', () => { walkCam.aspect = innerWidth / innerHeight; walkCam.updateProjectionMatrix(); });

  for (const b of modeBtns) b.addEventListener('click', () => setMode(b.dataset.mode));
  if (projBtn && getProjectionMode && setProjectionMode) {
    projBtn.addEventListener('click', () => {
      if (mode === 'walk') setMode(prevMode);
      setProjectionMode(getProjectionMode() === 'diorama' ? 'ortho' : 'diorama');
      syncUI();
    });
  }
  root.querySelector('#apc-recentre').addEventListener('click', () => {
    if (mode === 'walk') setMode(prevMode);
    recentre();
  });

  // ---- Compass (Recentre) ----
  const homeTheta = Math.atan2(homeView.pos[0] - homeView.target[0], homeView.pos[2] - homeView.target[2]);
  let lastDeg = NaN;
  function updateCompass() {
    let theta;
    if (mode === 'walk') theta = yaw;
    else theta = Math.atan2(camera.position.x - controls.target.x, camera.position.z - controls.target.z);
    const deg = Math.round(T.MathUtils.radToDeg(theta - homeTheta));
    if (deg !== lastDeg) {
      lastDeg = deg;
      compass.setAttribute('transform', `rotate(${deg} 12 12)`);
    }
  }

  let lastEdit = null, lastPlaying = null;
  /** Gọi mỗi khung hình. Trả về true khi Walk đang di chuyển/nhìn. */
  function tick(dt) {
    const editing = isEditing();
    if (editing !== lastEdit) {
      lastEdit = editing;
      root.classList.toggle('hidden', editing);
      if (editing && mode === 'walk') setMode(prevMode);
    }
    const playing = !!playerController?.isPlaying?.();
    if (playing !== lastPlaying) { lastPlaying = playing; syncUI(); }
    updateCompass();
    return mode === 'walk' ? stepWalk(dt) : false;
  }

  syncUI();
  return {
    tick,
    setMode,
    getMode: () => mode,
    isWalking: () => mode === 'walk',
    /** Kiểu kéo chuột trái cho camera-director: 'pan' | 'rotate'. */
    leftDrag: () => (mode === 'pan' ? 'pan' : 'rotate'),
    activeCamera: () => (mode === 'walk' ? walkCam : camera),
    walkCamera: walkCam
  };
}
