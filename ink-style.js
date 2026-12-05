import * as T from 'three';

/**
 * Applies a 2D architectural illustration look (merged ink crease edges + subtle cel-shading
 * + silhouette rim darkening) to a single building group without affecting other buildings.
 */
export function apply2DInkStyle(root) {
  if (!root || root.userData.has2DInkStyle) return;
  root.userData.has2DInkStyle = true;
  root.updateMatrixWorld(true);

  const invRoot = new T.Matrix4().copy(root.matrixWorld).invert();
  const relMat = new T.Matrix4();
  const v = new T.Vector3();
  const edgePositions = [];
  const clonedMats = new WeakMap();

  root.traverse(obj => {
    if (!obj.isMesh || !obj.geometry || obj.userData.isInkOverlay) return;
    if (obj.name === 'entry-socket') return;

    const geo = obj.geometry;
    if (!geo.boundingSphere) geo.computeBoundingSphere();
    if (!geo.boundingSphere || geo.boundingSphere.radius < 0.22) return;

    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    const isTransparent = mats.some(m => m && m.transparent && m.opacity < 0.65);

    // 1. Collect architectural ink crease edges (threshold 25 deg) into one merged buffer
    if (!isTransparent) {
      const edges = new T.EdgesGeometry(geo, 25);
      const pos = edges.attributes.position;
      if (pos && pos.count > 0) {
        relMat.multiplyMatrices(invRoot, obj.matrixWorld);
        for (let i = 0; i < pos.count; i++) {
          v.fromBufferAttribute(pos, i).applyMatrix4(relMat);
          edgePositions.push(v.x, v.y, v.z);
        }
      }
      edges.dispose();
    }

    // 2. Apply subtle 2D cel-shading & rim ink to opaque standard materials (cloned locally)
    if (!isTransparent) {
      const nextMats = mats.map(m => {
        if (!m || !m.isMeshStandardMaterial) return m;
        if (m.emissive && m.emissiveIntensity > 0.4) return m;
        if (clonedMats.has(m)) return clonedMats.get(m);

        const cm = m.clone();
        cm.roughness = Math.max(cm.roughness, 0.85);
        cm.metalness = Math.min(cm.metalness, 0.08);
        cm.onBeforeCompile = shader => {
          shader.fragmentShader = shader.fragmentShader.replace(
            '#include <lights_fragment_end>',
            `#include <lights_fragment_end>
            {
              // Subtle 3-band cel quantization for 2D illustrated planes
              float lum = dot(reflectedLight.directDiffuse, vec3(0.299, 0.587, 0.114));
              if (lum > 0.001) {
                float stepped = floor(lum * 3.2 + 0.35) / 3.2;
                float factor = mix(1.0, stepped / lum, 0.62);
                reflectedLight.directDiffuse *= factor;
              }
              // Crisp 2D silhouette rim darkening at grazing angles
              float ndotv = clamp(dot(normalize(vNormal), normalize(vViewPosition)), 0.0, 1.0);
              float rimInk = smoothstep(0.32, 0.08, ndotv);
              reflectedLight.indirectDiffuse *= (1.0 - rimInk * 0.28);
            }`
          );
        };
        cm.customProgramCacheKey = () => 'anphim_2d_ink_v1';
        clonedMats.set(m, cm);
        return cm;
      });
      obj.material = Array.isArray(obj.material) ? nextMats : nextMats[0];
    }
  });

  if (edgePositions.length > 0) {
    const mergedGeo = new T.BufferGeometry();
    mergedGeo.setAttribute('position', new T.Float32BufferAttribute(edgePositions, 3));
    const lineMat = new T.LineBasicMaterial({
      color: 0x161b22,
      transparent: true,
      opacity: 0.72,
      depthWrite: false
    });
    const inkLines = new T.LineSegments(mergedGeo, lineMat);
    inkLines.name = 'hq-2d-ink-edges';
    inkLines.userData.isInkOverlay = true;
    inkLines.userData.buildingId = root.userData.buildingId;
    inkLines.renderOrder = 1;
    root.add(inkLines);
  }
}
