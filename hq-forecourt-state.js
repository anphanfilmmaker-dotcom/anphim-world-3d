const axisId = 'walk:HQ-entrance-axis';
const forecourtId = 'HQ Forecourt';
const legacyWalks = new Map([
  ['walk:commons-ring', [[7,5.5],[9.5,8.3],[9.25,11.8],[7,14.5],[3.5,14.1],[0,14.15],
    [-3.5,14.1],[-7,14.5],[-9.25,11.8],[-9.5,8.3],[-7,5.5]]],
  ['walk:HQ-west', [[-7,5.5],[-13,3],[-19,0]]],
  ['walk:HQ-east', [[7,5.5],[13,3],[19,0]]]
]);

function matchesLegacyWalk(walk, points) {
  return walk && !walk.hidden && (walk.width ?? 2) === 2 &&
    walk.points?.length === points.length &&
    points.every(([x,z], i) => walk.points[i]?.[0] === x && walk.points[i]?.[1] === z);
}

export function migrateHQForecourt(state, initialWalks, initialCourts) {
  const {nativeWalksState: walks, nativeCourtsState: courts} = state;
  if (!Array.isArray(walks) || !Array.isArray(courts) || walks.some(w => w?.id === axisId)) return state;
  const court = courts.find(c => c?.id === forecourtId);
  if (!court || court.hidden || court.x !== 0 || court.z !== 6.1 ||
      court.w !== 23 || court.d !== 8.2 || court.r !== .6 || (court.rotY ?? 0) !== 0) return state;
  for (const [id, points] of legacyWalks) {
    if (!matchesLegacyWalk(walks.find(w => w?.id === id), points)) return state;
  }

  const newCourt = initialCourts.find(c => c.id === forecourtId) ||
    initialCourts.find(c => c.id === 'HQ Stone Apron');
  const newWalks = initialWalks.filter(w => w.id === axisId || legacyWalks.has(w.id));
  if (newWalks.length !== legacyWalks.size + 1) return state;
  return {
    ...state,
    nativeWalksState: [...newWalks, ...walks.filter(w => !legacyWalks.has(w?.id))],
    nativeCourtsState: courts.flatMap(c => c === court ? (newCourt ? [newCourt] : []) : [c])
  };
}
