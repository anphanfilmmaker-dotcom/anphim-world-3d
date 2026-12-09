const metersPerDegree = 111195;

export function roadCorridor(turf, points, halfWidth) {
  const coordinates = points.map(([x, z]) => [x / metersPerDegree, z / metersPerDegree]);
  const centerline = coordinates.length === 1 ? turf.point(coordinates[0]) : turf.lineString(coordinates);
  // Turf buffers geographic coordinates; Studio's X/Z coordinates are already in meters.
  const buffered = turf.buffer(centerline, halfWidth, {units: 'meters'});
  if (!buffered) return null;
  turf.coordEach(buffered, p => {
    p[0] *= metersPerDegree;
    p[1] *= metersPerDegree;
  });
  return buffered;
}

export function placementRectangle(turf, x, z, w, d, rotY = 0) {
  const c = Math.cos(rotY), s = Math.sin(rotY);
  const ring = [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]]
    .map(([dx, dz]) => [x + dx * c + dz * s, z - dx * s + dz * c]);
  return turf.polygon([[...ring, ring[0]]]);
}
