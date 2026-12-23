import * as T from 'three';

/** Interactive zoom-out map labels for client districts, HQ, and Hollywood Overlook. */
export function createClientMapLabels({camera, canvas, getDistricts, onSelectDistrict, getExtraMarkers}) {
  const style = document.createElement('style');
  style.textContent = `
    .client-map-labels{position:fixed;inset:0;z-index:32;pointer-events:none;user-select:none;overflow:hidden}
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
  `;
  document.head.append(style);
  const root = document.createElement('div');
  root.className = 'client-map-labels';
  root.hidden = true;
  root.setAttribute('aria-label', 'Tên các khu vực trên bản đồ');
  document.body.append(root);
  const labels = new Map(), point = new T.Vector3();
  let previousDistricts;
  let previousExtraKey = '';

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

  return {
    update({span, enabled = true}) {
      // Keep close-up architecture clean, fading into readable, fixed-size names on the map.
      const opacity = T.MathUtils.smoothstep(span, 95, 130);
      root.hidden = !enabled || opacity === 0;
      if (root.hidden) return;
      root.style.opacity = String(opacity);
      sync(getDistricts());
      if (rectDirty) {
        const r = canvas.getBoundingClientRect();
        cachedRect = { left: r.left, top: r.top, width: r.width || window.innerWidth, height: r.height || window.innerHeight };
        rectDirty = false;
      }
      const rect = cachedRect;
      camera.updateMatrixWorld();
      // Batch DOM reads first (only once per label ever!) before any style.transform writes -> ZERO layout thrash!
      for (const entry of labels.values()) {
        if (!entry.w && !entry.element.hidden) {
          entry.w = entry.element.offsetWidth || 96;
          entry.h = entry.element.offsetHeight || 28;
        }
      }
      for (const entry of labels.values()) {
        const {element, center} = entry;
        point.fromArray(center); // Copy only; never modify district coordinates.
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
    },
    dispose() { window.removeEventListener('resize', markRectDirty); root.remove(); style.remove(); }
  };
}
