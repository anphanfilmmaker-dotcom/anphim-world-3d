import * as T from 'three';

export function createGridRoadGrassMask() {
  const layers = [];
  const tiles = new Map();

  function addLayer(mesh, swayX, swayZ) {
    mesh.geometry.computeBoundingBox();
    const bounds = mesh.geometry.boundingBox;
    const height = Math.max(Math.abs(bounds.min.y), Math.abs(bounds.max.y));
    const wind = new T.Vector3(swayX, 0, swayZ).multiplyScalar(height);
    const windBounds = bounds.clone().expandByVector(wind);
    const matrix = new T.Matrix4();
    mesh.updateWorldMatrix(true, false);
    const footprints = Array.from({length: mesh.count}, (_, i) => {
      mesh.getMatrixAt(i, matrix);
      return windBounds.clone().applyMatrix4(matrix.premultiply(mesh.matrixWorld));
    });
    const cover = new T.InstancedBufferAttribute(new Uint8Array(mesh.count), 1);
    cover.setUsage(T.DynamicDrawUsage);
    mesh.geometry.setAttribute('gridRoadCovered', cover);
    const counts = new Uint32Array(mesh.count);
    layers.push({footprints, cover, counts});

    const source = mesh.material;
    const masked = source.clone();
    masked.onBeforeCompile = (shader, renderer) => {
      source.onBeforeCompile(shader, renderer);
      shader.vertexShader = 'attribute float gridRoadCovered;\n' + shader.vertexShader.replace(
        '#include <project_vertex>',
        '#include <project_vertex>\nif (gridRoadCovered > 0.5) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);'
      );
    };
    masked.customProgramCacheKey = () => source.customProgramCacheKey() + '|grid-road-grass';
    mesh.material = masked;

    const raycast = mesh.raycast.bind(mesh);
    mesh.raycast = (raycaster, hits) => {
      const start = hits.length;
      raycast(raycaster, hits);
      let end = start;
      for (let i = start; i < hits.length; i++) {
        if (!cover.getX(hits[i].instanceId)) hits[end++] = hits[i];
      }
      hits.length = end;
    };
  }

  function setCovered({cover, counts}, i, delta) {
    const covered = Number((counts[i] += delta) > 0);
    if (cover.getX(i) !== covered) {
      cover.setX(i, covered);
      cover.needsUpdate = true;
    }
  }

  function removeTile(key) {
    const overlaps = tiles.get(key);
    if (!overlaps) return;
    for (const [layer, index] of overlaps) setCovered(layer, index, -1);
    tiles.delete(key);
  }

  function setTile(key, x, z, halfSize) {
    removeTile(key);
    const overlaps = [];
    for (const layer of layers) {
      layer.footprints.forEach(({min, max}, i) => {
        if (min.x > x + halfSize || max.x < x - halfSize ||
            min.z > z + halfSize || max.z < z - halfSize) return;
        overlaps.push([layer, i]);
        setCovered(layer, i, 1);
      });
    }
    if (overlaps.length) tiles.set(key, overlaps);
  }

  function clear() {
    for (const key of tiles.keys()) removeTile(key);
  }

  return {addLayer, setTile, removeTile, clear};
}
