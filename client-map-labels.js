import * as T from 'three';

/** Read-only map annotations; never part of a building, lot or picking target. */
export function createClientMapLabels({camera, canvas, getDistricts}) {
  const style = document.createElement('style');
  style.textContent = `
    .client-map-labels{position:fixed;inset:0;z-index:32;pointer-events:none;user-select:none;overflow:hidden}
    .client-map-label{position:absolute;left:0;top:0;white-space:nowrap;padding:7px 13px;
      border:1px solid rgba(239,220,176,.8);border-radius:10px;background:rgba(22,43,36,.94);
      color:#fff8e8;font:800 13px/1.2 ui-rounded,"Segoe UI",system-ui,sans-serif;
      letter-spacing:.02em;box-shadow:0 3px 12px #071b2855}
    .client-map-label::after{content:"";position:absolute;top:100%;left:50%;height:10px;
      border-left:1px solid #efdcb0;box-shadow:0 1px 2px #071b2855}
  `;
  document.head.append(style);
  const root = document.createElement('div');
  root.className = 'client-map-labels';
  root.hidden = true;
  root.setAttribute('aria-label', 'Tên khách hàng trên bản đồ');
  document.body.append(root);
  const labels = new Map(), point = new T.Vector3();
  let previousDistricts;

  function sync(districts) {
    if (districts === previousDistricts) return;
    previousDistricts = districts;
    const held = new Set();
    for (const district of districts) {
      if (!district.client) continue;
      held.add(district.id);
      let entry = labels.get(district.id);
      if (!entry) {
        const element = document.createElement('div');
        element.className = 'client-map-label';
        root.append(element);
        entry = {element};
        labels.set(district.id, entry);
      }
      // Use the same live client and district centre as the cockpit's district menu.
      entry.element.textContent = district.client.name;
      entry.center = district.center;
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
      const rect = canvas.getBoundingClientRect();
      camera.updateMatrixWorld();
      for (const {element, center} of labels.values()) {
        point.fromArray(center); // Copy only; never modify district coordinates.
        point.y += 2;
        point.project(camera);
        const onScreen = Math.abs(point.x) <= 1 && Math.abs(point.y) <= 1 && Math.abs(point.z) <= 1;
        element.hidden = !onScreen;
        if (!onScreen) continue;
        const halfWidth = element.offsetWidth / 2 + 8;
        const x = T.MathUtils.clamp((point.x + 1) * rect.width / 2, halfWidth, rect.width - halfWidth);
        // The anchor can still be visible while an above-anchor pill is outside the viewport.
        const y = T.MathUtils.clamp((1 - point.y) * rect.height / 2 - 12, element.offsetHeight + 8, rect.height - 12);
        element.style.transform = `translate(${rect.left + x}px,${rect.top + y}px) translate(-50%,-100%)`;
      }
    },
    dispose() { root.remove(); style.remove(); }
  };
}
