import * as T from 'three';

/** Interactive zoom-out map labels for client districts, HQ, and Campus building identity pills. */
export function createClientMapLabels({camera, canvas, getDistricts, onSelectDistrict, getExtraMarkers, getCampusBuildings, onSelectBuilding}) {
  const style = document.createElement('style');
  style.textContent = `
    .client-map-labels,.campus-bldg-labels{position:fixed;inset:0;z-index:32;pointer-events:none;user-select:none;overflow:hidden}
    .campus-bldg-labels{z-index:30}
    body.cf-clean-showcase .campus-bldg-labels{display:none!important}
    .client-map-label{position:absolute;left:0;top:0;white-space:nowrap;padding:7px 13px;
      border:1px solid rgba(239,220,176,.8);border-radius:10px;background:rgba(22,43,36,.94);
      color:#fff8e8;font:800 13px/1.2 ui-rounded,"Segoe UI",system-ui,sans-serif;
      letter-spacing:.02em;box-shadow:0 3px 12px #071b2855;pointer-events:auto;cursor:pointer;
      transition:border-color .15s ease,background .15s ease,box-shadow .15s ease}
    .client-map-label:hover{border-color:#ffd06b;background:rgba(30,58,48,.98);box-shadow:0 6px 18px rgba(7,27,40,.55)}
    .client-map-label[data-kind="hq"]{border-color:rgba(255,184,77,.9);background:rgba(28,24,18,.94);color:#ffd68a}
    .client-map-label[data-kind="hq"]:hover{border-color:#ffd06b;background:rgba(46,36,20,.98)}
    .client-map-label[data-kind="hollywood"]{border-color:rgba(147,197,253,.88);background:rgba(18,28,44,.94);color:#e0f0ff}
    .client-map-label[data-kind="hollywood"]:hover{border-color:#93c5fd;background:rgba(26,42,66,.98)}
    .client-map-label::after{content:"";position:absolute;top:100%;left:50%;height:10px;
      border-left:1px solid #efdcb0;box-shadow:0 1px 2px #071b2855}
    /* Crisp compact 2D editorial identity pills above each Campus building */
    .campus-bldg-pill{position:absolute;left:0;top:0;display:inline-flex;align-items:center;gap:5px;
      white-space:nowrap;padding:3px 9px;border-radius:999px;
      background:rgba(250,246,238,.94);border:1.8px solid #18222D;color:#18222D;
      font:800 10.5px/1.2 Inter,system-ui,-apple-system,sans-serif;letter-spacing:.01em;
      box-shadow:2px 2px 0 rgba(24,34,45,.88);pointer-events:auto;cursor:pointer;
      transition:transform .14s ease,background .14s ease}
    .campus-bldg-pill:hover{background:#fff8ea;transform:translate(-50%,-108%) scale(1.06)!important}
    .campus-bldg-pill[data-hero="1"]{background:#1F3A36;color:#FFF6E0;border-color:#F5B841;
      box-shadow:2.5px 2.5px 0 #18222D;padding:4px 11px;font-size:11.5px}
    .campus-bldg-pill .cb-dot{width:7px;height:7px;border-radius:50%;background:var(--cb-accent,#1F6E65);
      border:1.2px solid #18222D;flex:none}
    .campus-bldg-pill::after{content:"";position:absolute;top:100%;left:50%;transform:translateX(-50%);
      width:0;height:0;border-left:4px solid transparent;border-right:4px solid transparent;border-top:5px solid #18222D}
  `;
  document.head.append(style);
  const root = document.createElement('div');
  root.className = 'client-map-labels';
  root.hidden = true;
  root.setAttribute('aria-label', 'Tên các khu vực trên bản đồ');
  document.body.append(root);

  const bldgRoot = document.createElement('div');
  bldgRoot.className = 'campus-bldg-labels';
  bldgRoot.hidden = true;
  bldgRoot.setAttribute('aria-label', 'Nhãn nhận diện các tòa nhà Campus');
  document.body.append(bldgRoot);

  const labels = new Map(), bldgLabels = new Map(), point = new T.Vector3();
  let previousDistricts;
  let previousExtraKey = '';
  let previousBldgKey = '';

  function upsertLabel(key, {text, center, kind = 'district', onClick}) {
    let entry = labels.get(key);
    if (!entry) {
      const element = document.createElement('button');
      element.type = 'button';
      element.className = 'client-map-label';
      element.dataset.kind = kind;
      element.addEventListener('click', ev => {
        ev.stopPropagation();
        entry.onClick?.();
      });
      root.append(element);
      entry = {element};
      labels.set(key, entry);
    }
    entry.element.textContent = text;
    entry.element.dataset.kind = kind;
    entry.center = center;
    entry.onClick = onClick;
    entry.w = 0;
    entry.h = 0;
  }

  let cachedRect = { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
  let rectDirty = true;
  const markRectDirty = () => { rectDirty = true; };
  window.addEventListener('resize', markRectDirty, { passive: true });

  function sync(districts) {
    const extras = getExtraMarkers ? getExtraMarkers() : [];
    const extraKey = extras.map(m => `${m.id}:${m.label}`).join('|');
    if (districts === previousDistricts && extraKey === previousExtraKey) return;
    previousDistricts = districts;
    previousExtraKey = extraKey;
    const held = new Set();
    for (const district of districts) {
      if (!district.client) continue;
      held.add(district.id);
      upsertLabel(district.id, {
        text: district.client.name,
        center: district.center,
        kind: 'district',
        onClick: () => onSelectDistrict?.(district)
      });
    }
    for (const marker of extras) {
      held.add(marker.id);
      upsertLabel(marker.id, {
        text: marker.label,
        center: marker.center,
        kind: marker.kind || 'hq',
        onClick: marker.onClick
      });
    }
    for (const [id, entry] of labels) if (!held.has(id)) {
      entry.element.remove();
      labels.delete(id);
    }
  }

  function syncBuildings() {
    if (!getCampusBuildings) return;
    const list = getCampusBuildings() || [];
    const key = list.map(b => `${b.id}:${b.label}`).join('|');
    if (key === previousBldgKey) return;
    previousBldgKey = key;
    const held = new Set();
    for (const item of list) {
      held.add(item.id);
      let entry = bldgLabels.get(item.id);
      if (!entry) {
        const el = document.createElement('button');
        el.type = 'button';
        el.className = 'campus-bldg-pill';
        el.addEventListener('click', ev => {
          ev.stopPropagation();
          entry.onClick?.();
        });
        bldgRoot.append(el);
        entry = {element: el};
        bldgLabels.set(item.id, entry);
      }
      entry.element.dataset.hero = item.hero ? '1' : '0';
      entry.element.style.setProperty('--cb-accent', item.accent || '#1F6E65');
      entry.element.innerHTML = `<span class="cb-dot"></span><span>${item.icon ? `${item.icon} ` : ''}${item.label}</span>`;
      entry.center = item.center;
      entry.onClick = () => onSelectBuilding?.(item);
      entry.w = 0;
      entry.h = 0;
    }
    for (const [id, entry] of bldgLabels) if (!held.has(id)) {
      entry.element.remove();
      bldgLabels.delete(id);
    }
  }

  return {
    update({span, enabled = true}) {
      // 1. High-altitude District / HQ map labels (fade in when zoomed out > 95)
      const opacity = T.MathUtils.smoothstep(span, 95, 130);
      root.hidden = !enabled || opacity === 0;
      // 2. Campus Building Identity pills (cleanly visible in Diorama Overview 26..118, auto-fade in close-up & far map)
      const bldgFadeIn = T.MathUtils.smoothstep(span, 24, 34);
      const bldgFadeOut = 1 - T.MathUtils.smoothstep(span, 102, 124);
      const bldgOpacity = getCampusBuildings ? (bldgFadeIn * bldgFadeOut) : 0;
      bldgRoot.hidden = !enabled || bldgOpacity < 0.02;

      if (root.hidden && bldgRoot.hidden) return;
      if (rectDirty) {
        const r = canvas.getBoundingClientRect();
        cachedRect = { left: r.left, top: r.top, width: r.width || window.innerWidth, height: r.height || window.innerHeight };
        rectDirty = false;
      }
      const rect = cachedRect;
      camera.updateMatrixWorld();

      if (!root.hidden) {
        root.style.opacity = String(opacity);
        sync(getDistricts());
        for (const entry of labels.values()) {
          if (!entry.w && !entry.element.hidden) {
            entry.w = entry.element.offsetWidth || 96;
            entry.h = entry.element.offsetHeight || 28;
          }
        }
        for (const entry of labels.values()) {
          const {element, center} = entry;
          point.fromArray(center);
          point.y += 2;
          point.project(camera);
          const onScreen = Math.abs(point.x) <= 1 && Math.abs(point.y) <= 1 && Math.abs(point.z) <= 1;
          if (element.hidden === onScreen) element.hidden = !onScreen;
          if (!onScreen) continue;
          const halfWidth = (entry.w || 96) * 0.5 + 8;
          const x = T.MathUtils.clamp((point.x + 1) * rect.width * 0.5, halfWidth, rect.width - halfWidth);
          const y = T.MathUtils.clamp((1 - point.y) * rect.height * 0.5 - 12, (entry.h || 28) + 8, rect.height - 12);
          element.style.transform = `translate3d(${(rect.left + x).toFixed(1)}px,${(rect.top + y).toFixed(1)}px,0) translate(-50%,-100%)`;
        }
      }

      if (!bldgRoot.hidden) {
        bldgRoot.style.opacity = String(bldgOpacity.toFixed(3));
        syncBuildings();
        for (const entry of bldgLabels.values()) {
          const {element, center} = entry;
          point.fromArray(center);
          point.project(camera);
          const onScreen = Math.abs(point.x) <= 0.96 && Math.abs(point.y) <= 0.92 && Math.abs(point.z) <= 1;
          if (element.hidden === onScreen) element.hidden = !onScreen;
          if (!onScreen) continue;
          const x = (point.x + 1) * rect.width * 0.5;
          const y = (1 - point.y) * rect.height * 0.5 - 8;
          element.style.transform = `translate3d(${(rect.left + x).toFixed(1)}px,${(rect.top + y).toFixed(1)}px,0) translate(-50%,-100%)`;
        }
      }
    },
    dispose() { window.removeEventListener('resize', markRectDirty); root.remove(); bldgRoot.remove(); style.remove(); }
  };
}
