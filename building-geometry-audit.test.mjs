import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

await import('./node-test-setup.mjs');
const THREE = await import('three');
const { createArchitecture } = await import('./architecture.js');
const { getArchPalette } = await import('./shared-materials.js');
const {
  STUDIO_MATERIAL_PRESETS,
  getBuildingMaterialPresetKeys,
  detectMeshMaterialPreset,
  applyPartAppearance,
  createAddedStudioPart
} = await import('./studio-building-ops.js');
const {
  syncBankNightShellCutout,
  setBankNightShowcaseState
} = await import('./bank-night-interior.js');
const { bankNightShellUniformsTSL } = await import('./tsl-shaders/tsl-architecture.js');
const { optimizeSceneMaterialsAndPipelines } = await import('./tsl-shaders/tsl-optimizer.js');
const { setOutdoorAmenityConfigs, cloneOutdoorAmenity } = await import('./outdoor-amenities.js');
const {
  applyPartCornerRounding,
  canRoundMeshCorners,
  getEffectiveCornerRadii,
  getMaxCornerRadius
} = await import('./part-corner-round.js');

const palette = JSON.parse(readFileSync(new URL('./campus-palette.json', import.meta.url), 'utf8'));

test('part-corner-round protects non-box primitives from destructive AABB squaring', () => {
  const mat = new THREE.MeshStandardMaterial();
  const primitives = [
    new THREE.CylinderGeometry(1, 1, 3, 16),
    new THREE.SphereGeometry(2, 12, 8),
    new THREE.TorusGeometry(2, 0.2, 8, 16),
    new THREE.ConeGeometry(1, 2, 12)
  ];
  for (const geo of primitives) {
    const mesh = new THREE.Mesh(geo, mat);
    assert.equal(canRoundMeshCorners(mesh), false, `${geo.type} must not be roundable`);
    const ok = applyPartCornerRounding(mesh, { fl: 0.3, fr: 0.3, bl: 0.3, br: 0.3 });
    assert.equal(ok, false);
    assert.equal(mesh.geometry, geo, `${geo.type} geometry must remain untouched`);
  }
});

test('part-corner-round inherits chunkyBoxRadius and stays physically circular under non-uniform scale', () => {
  const A = createArchitecture(palette);
  const hq = A.HQ();
  let chunkyMesh = null;
  hq.traverse(o => {
    if (!chunkyMesh && o.isMesh && o.geometry?.userData?.chunkyBoxRadius > 0.1) chunkyMesh = o;
  });
  assert.ok(chunkyMesh, 'HQ must expose chunkyBoxRadius metadata on chunkyBox bodies');
  const eff = getEffectiveCornerRadii(chunkyMesh);
  const expectedR = chunkyMesh.geometry.userData.chunkyBoxRadius;
  assert.deepEqual(eff, { fl: expectedR, fr: expectedR, bl: expectedR, br: expectedR, top: 0, bottom: 0 });

  // Verify scale compensation: 2m x 2m x 2m box scaled (2, 1, 0.5) => 4m x 2m x 1m in world space.
  // Rounding fl=0.4m must produce equal 0.4m X and Z corner setbacks in world meters, lean vertices, and smooth normals.
  const boxMesh = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), new THREE.MeshStandardMaterial());
  boxMesh.scale.set(2, 1, 0.5);
  assert.equal(getMaxCornerRadius(boxMesh), 0.5);
  assert.equal(applyPartCornerRounding(boxMesh, { fl: 0.4, fr: 0, bl: 0, br: 0 }), true);

  const geo = boxMesh.geometry;
  const pos = geo.attributes.position;
  const norm = geo.attributes.normal;
  assert.ok(pos.count <= 600, `Rounded box should stay lean (got ${pos.count} verts)`);
  assert.ok(geo.attributes.uv, 'Rounded box must include UVs');
  assert.ok(norm, 'Rounded box must include normals');

  // Verify FL corner setback in world space: X goes from -2.0 -> -1.6 along Z = +0.5, and Z goes from +0.5 -> +0.1 along X = -2.0
  let minXOnFront = Infinity;
  let maxZOnLeft = -Infinity;
  for (let i = 0; i < pos.count; i++) {
    const wx = pos.getX(i) * boxMesh.scale.x;
    const wz = pos.getZ(i) * boxMesh.scale.z;
    if (Math.abs(wz - 0.5) < 0.002 && wx < minXOnFront) minXOnFront = wx;
    if (Math.abs(wx - (-2.0)) < 0.002 && wz > maxZOnLeft) maxZOnLeft = wz;
  }
  const setbackX = minXOnFront - (-2.0);
  const setbackZ = 0.5 - maxZOnLeft;
  assert.ok(Math.abs(setbackX - 0.4) < 0.02, `Expected world X setback ~0.40m, got ${setbackX}`);
  assert.ok(Math.abs(setbackZ - 0.4) < 0.02, `Expected world Z setback ~0.40m, got ${setbackZ}`);
});

test('all 14 campus buildings have UVs on every mesh, zero glass Z-fighting, and zero chunkyBox corner pokes', () => {
  const A = createArchitecture(palette);
  const builders = [
    ['hq', () => A.HQ()],
    ['bank', () => A.bankBuilding()],
    ['vault', () => A.vaultBuilding()],
    ['hermes', () => A.hermesLab()],
    ['telegram', () => A.telegramTower()],
    ['oracle', () => A.oracleCloudBuilding()],
    ['database', () => A.databaseBuilding()],
    ['google', () => A.googleCloudBuilding()],
    ['documents', () => A.smallCampusBuilding('documents')],
    ['drive', () => A.smallCampusBuilding('drive')],
    ['ai', () => A.smallCampusBuilding('ai')],
    ['project', () => A.smallCampusBuilding('project')],
    ['office', () => A.officeBuilding()],
    ['kiosk', () => A.scheduleKiosk()]
  ];

  for (const [name, build] of builders) {
    const g = build();
    g.updateMatrixWorld(true);
    const meshes = [];
    g.traverse(o => {
      if (!o.isMesh || !o.geometry || !o.visible) return;
      if (o.userData?.hqNightShowcase || o.parent?.name === 'hq-f1-hollow' || o.name === 'hq-entrance-doors') return;
      assert.ok(o.geometry.attributes.position, `${name}: mesh missing position`);
      assert.ok(o.geometry.attributes.normal, `${name}: mesh missing normal`);
      assert.ok(o.geometry.attributes.uv, `${name}: mesh missing uv`);
      const b = new THREE.Box3().setFromObject(o);
      const isGlass = !!(
        o.material?.userData?.archSurfaceApplied?.includes('glass') ||
        o.material?.userData?.hqInteriorParallax ||
        o.userData?.windowPane ||
        o.material?.transparent
      );
      meshes.push({ o, b, isGlass, gt: o.geometry.type });
    });

    if (name === 'hq') continue; // HQ uses hq.json customized placements verified separately

    for (let i = 0; i < meshes.length; i++) {
      const a = meshes[i];
      const sa = new THREE.Vector3();
      a.b.getSize(sa);
      if (a.isGlass) {
        for (let j = 0; j < meshes.length; j++) {
          if (i === j) continue;
          const c = meshes[j];
          if (c.isGlass) continue;
          const sc = new THREE.Vector3();
          c.b.getSize(sc);
          if ((sc.x < 0.25 && sc.z < 0.25) || (sc.y < 0.25 && sc.z < 0.25) || (sc.x < 0.25 && sc.y < 0.25)) continue;
          const ox = Math.min(a.b.max.x, c.b.max.x) - Math.max(a.b.min.x, c.b.min.x);
          const oy = Math.min(a.b.max.y, c.b.max.y) - Math.max(a.b.min.y, c.b.min.y);
          const oz = Math.min(a.b.max.z, c.b.max.z) - Math.max(a.b.min.z, c.b.min.z);
          if (oy > 0.3 && ox > 0.3 && oz > 0.001) {
            const dMaxZ = Math.abs(a.b.max.z - c.b.max.z), dMinZ = Math.abs(a.b.min.z - c.b.min.z);
            const dMaxX = Math.abs(a.b.max.x - c.b.max.x), dMinX = Math.abs(a.b.min.x - c.b.min.x);
            const zFight = (sa.z < 0.25 && (dMaxZ < 0.006 || dMinZ < 0.006)) || (sa.x < 0.25 && (dMaxX < 0.006 || dMinX < 0.006));
            assert.equal(zFight, false, `${name}: glass Z-fighting detected against solid wall`);
          }
          // Glass must not poke past chunkyBox rounded corners
          const r = c.o.geometry.userData?.chunkyBoxRadius || 0;
          if (r > 0.1 && oy > 0.4) {
            if (sa.z < 0.25 && (Math.abs(a.b.min.z - c.b.max.z) < 0.16 || Math.abs(a.b.max.z - c.b.min.z) < 0.16)) {
              const pokes = (a.b.min.x < c.b.min.x + r - 0.06 && a.b.min.x > c.b.min.x - 0.25) ||
                (a.b.max.x > c.b.max.x - r + 0.06 && a.b.max.x < c.b.max.x + 0.25);
              assert.equal(pokes, false, `${name}: Z-face glass pokes past chunkyBox rounded corner (r=${r})`);
            }
            if (sa.x < 0.25 && (Math.abs(a.b.min.x - c.b.max.x) < 0.16 || Math.abs(a.b.max.x - c.b.min.x) < 0.16)) {
              const pokes = (a.b.min.z < c.b.min.z + r - 0.06 && a.b.min.z > c.b.min.z - 0.25) ||
                (a.b.max.z > c.b.max.z - r + 0.06 && a.b.max.z < c.b.max.z + 0.25);
              assert.equal(pokes, false, `${name}: X-face glass pokes past chunkyBox rounded corner (r=${r})`);
            }
          }
        }
      } else if (['bank', 'database', 'documents', 'drive', 'ai', 'project', 'oracle', 'hermes', 'google', 'office'].includes(name) && (sa.x >= 0.4 || sa.z >= 0.4)) {
        for (let j = i + 1; j < meshes.length; j++) {
          const c = meshes[j];
          if (c.isGlass) continue;
          const sc = new THREE.Vector3();
          c.b.getSize(sc);
          if (sc.x < 0.4 && sc.z < 0.4) continue;
          const ox = Math.min(a.b.max.x, c.b.max.x) - Math.max(a.b.min.x, c.b.min.x);
          const oy = Math.min(a.b.max.y, c.b.max.y) - Math.max(a.b.min.y, c.b.min.y);
          const oz = Math.min(a.b.max.z, c.b.max.z) - Math.max(a.b.min.z, c.b.min.z);
          if (ox > 0.15 && oy > 0.15 && oz > 0.15) {
            const coTop = Math.abs(a.b.max.y - c.b.max.y) < 0.003 && ox > 0.4 && oz > 0.4;
            const coF = Math.abs(a.b.max.z - c.b.max.z) < 0.003 && ox > 0.4 && oy > 0.4;
            const coB = Math.abs(a.b.min.z - c.b.min.z) < 0.003 && ox > 0.4 && oy > 0.4;
            assert.equal(coTop || coF || coB, false, `${name}: coplanar solid Z-fighting detected`);
          }
        }
      }
    }
  }
});

test('hq.json deletedPartIds contains zero stale hq-f1-hollow internal mesh IDs', () => {
  const A = createArchitecture(palette);
  const hq = A.HQ();
  let idx = 0;
  const hollowIds = new Set();
  hq.traverse(c => {
    if (!c.isMesh) return;
    if (c.userData?.hqNightShowcase || c.parent?.userData?.hqNightShowcase) return;
    const pid = `hq_part_${idx++}`;
    if (c.parent?.name === 'hq-f1-hollow') hollowIds.add(pid);
  });
  const cfg = JSON.parse(readFileSync(new URL('./buildings_config/hq.json', import.meta.url), 'utf8'));
  const offending = (cfg.deletedPartIds || []).filter(id => hollowIds.has(id));
  assert.deepEqual(offending, []);
});

test('Building Studio exposes only building-native architectural materials (no lights or unused presets)', () => {
  assert.equal(Object.prototype.hasOwnProperty.call(STUDIO_MATERIAL_PRESETS, 'emissive'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(STUDIO_MATERIAL_PRESETS, 'concrete'), false);

  const A = createArchitecture(palette);
  const hqKeys = getBuildingMaterialPresetKeys(A.HQ());
  const bankKeys = getBuildingMaterialPresetKeys(A.bankBuilding());
  const dbKeys = getBuildingMaterialPresetKeys(A.databaseBuilding());
  const hermesKeys = getBuildingMaterialPresetKeys(A.hermesLab());

  assert.deepEqual(hqKeys, ['travertine', 'glass', 'darkMetal', 'orange', 'wood', 'frostedGlass', 'plaster', 'rock', 'burlap']);
  assert.ok(bankKeys.includes('terracotta') && bankKeys.includes('gold') && bankKeys.includes('umbrellaFabric'));
  assert.ok(dbKeys.includes('tealRoof') && dbKeys.includes('supabaseGreen'));
  assert.deepEqual(hermesKeys, ['travertine', 'glass', 'darkMetal', 'orange', 'plaster', 'rock', 'burlap']);
});

test('Building Studio presets reuse exact shared Campus Master Materials with zero extra material spawns', () => {
  const A = createArchitecture(palette);
  const M = getArchPalette();
  const hq = A.HQ();

  let hqGlassMat = null;
  hq.traverse(o => {
    if (!hqGlassMat && o.isMesh && o.material?.userData?.archSurfaceApplied === 'glass-hq') {
      hqGlassMat = o.material;
    }
  });
  assert.ok(hqGlassMat, 'HQ native glass-hq material exists');

  const partA = createAddedStudioPart({ partId: 'test_box_1', kind: 'primitive', shape: 'box', materialPreset: 'travertine' }, null, { buildingRoot: hq });
  const partB = createAddedStudioPart({ partId: 'test_glass_1', kind: 'primitive', shape: 'glass', materialPreset: 'glass' }, null, { buildingRoot: hq });
  assert.equal(partA.material, M.travertine, 'Added travertine box reuses exact shared M.travertine');
  assert.equal(partA.userData.customMatOwned, false);
  assert.equal(partB.material, hqGlassMat, 'Added glass on HQ reuses exact shared glass-hq');
  assert.equal(detectMeshMaterialPreset(partA), 'travertine');
  assert.equal(detectMeshMaterialPreset(partB), 'glass');

  applyPartAppearance(partA, { color: null, materialPreset: 'orange', buildingRoot: hq });
  assert.equal(partA.material, M.orange, 'Preset switch reuses exact shared M.orange');

  // Identical custom tints share a single cached material instance across meshes
  applyPartAppearance(partA, { color: '#336699', materialPreset: 'travertine', buildingRoot: hq });
  applyPartAppearance(partB, { color: '#336699', materialPreset: 'travertine', buildingRoot: hq });
  assert.equal(partA.material, partB.material, 'Identical custom tints share one cached material');
  assert.equal(partA.material.userData?.isCachedStudioMat, true);
});

test('Bank single-shell 3D see-through interior keeps 100% bank_part_* indices and auto-cutout sync', () => {
  const A = createArchitecture(palette);
  const bank = A.bankBuilding();
  const showcase = bank.getObjectByName('bank-night-showcase');
  assert.ok(showcase, 'Bank contains bank-night-showcase group');
  assert.equal(showcase.visible, false, 'Bank interior hidden by default in daytime');

  // Verify single draw call baked interior mesh with raycast disabled
  const bakedMeshes = [];
  showcase.traverse(o => { if (o.isMesh) bakedMeshes.push(o); });
  assert.equal(bakedMeshes.length, 1, 'Bank interior merges into exactly 1 draw call');
  assert.equal(bakedMeshes[0].userData.hqNightShowcase, true);
  assert.equal(bakedMeshes[0].userData.bankNightShowcase, true);

  // Verify bank.json deletedPartIds still map to exact glass & dark mullion parts (0 index drift!)
  let idx = 0;
  let part84 = null;
  bank.traverse(c => {
    if (!c.isMesh || c.userData?.hqNightShowcase) return;
    const pid = `bank_part_${idx++}`;
    if (pid === 'bank_part_84') part84 = c;
  });
  assert.ok(part84 && part84.userData?.glazedShell, 'bank_part_84 remains exact front-left VIP glass pane');

  // Sync Bank auto-cutout and verify solid count (2) & live window count (12 -> 11 after removing part 84)
  syncBankNightShellCutout(bank);
  assert.equal(bankNightShellUniformsTSL.uBankSolidCount.value, 2);
  const fullWinCount = bankNightShellUniformsTSL.uBankWinCount.value;
  assert.equal(fullWinCount, 12, 'All 12 raw Bank windows harvested');

  part84.visible = false;
  syncBankNightShellCutout(bank);
  assert.equal(bankNightShellUniformsTSL.uBankWinCount.value, 11, 'Deleted/hidden window auto-excluded from cutout');

  // Verify toggle ON/OFF switches cutout uniform, interior visibility & glass transparency cleanly
  setBankNightShowcaseState(bank, true);
  assert.equal(showcase.visible, true);
  assert.equal(bankNightShellUniformsTSL.uBankNightCutout.value, 1.0);
  assert.equal(part84.material.transparent, true);
  assert.equal(part84.material.depthWrite, false);

  setBankNightShowcaseState(bank, false);
  assert.equal(showcase.visible, false);
  assert.equal(bankNightShellUniformsTSL.uBankNightCutout.value, 0.0);
  assert.equal(part84.material.transparent, false);
  assert.equal(part84.material.depthWrite, true);
});

test('tsl-optimizer preserves Studio materialRotation, materialScale, and archUvLocal on amenities & buildings', () => {
  createArchitecture(palette);
  const M = getArchPalette();
  const benchCfg = JSON.parse(readFileSync(new URL('./buildings_config/a_bench_park.json', import.meta.url), 'utf8'));
  setOutdoorAmenityConfigs({ a_bench_park: benchCfg });

  const scene = new THREE.Scene();
  // First add a default world-space wood mesh (archUvRot = 0, archUvLocal = 0)
  const deckMesh = new THREE.Mesh(new THREE.BoxGeometry(2, 0.2, 2), M.walk);
  scene.add(deckMesh);

  // Then add two Studio-configured park benches (materialRotation = 90°, archUvLocal = 1.0)
  const benchA = cloneOutdoorAmenity('a_bench_park');
  const benchB = cloneOutdoorAmenity('a_bench_park');
  scene.add(benchA, benchB);

  optimizeSceneMaterialsAndPipelines(scene);

  const findPart0 = root => {
    let hit = null;
    root.traverse(o => { if (o.isMesh && o.userData.partId === 'a_bench_park_part_0') hit = o; });
    return hit;
  };
  const slatA = findPart0(benchA);
  const slatB = findPart0(benchB);
  assert.ok(slatA && slatB, 'Both benches contain slat part_0');
  assert.notEqual(slatA.material, deckMesh.material, 'Rotated local-UV bench wood must NEVER merge into unrotated world wood');
  assert.ok(Math.abs((slatA.material.userData?.archUvRot || 0) - Math.PI / 2) < 1e-3, 'Bench wood preserves exact 90° rotation');
  assert.equal(slatA.material.userData?.archUvLocal, 1.0, 'Bench wood preserves local-space UV lock');
  assert.equal(slatA.material, slatB.material, 'Identical rotated benches still share one deduplicated material');
  // Architectural glass must NEVER use negative polygonOffset (which swallows window mullions at oblique angles)
  assert.ok(!(M.glass.polygonOffset && M.glass.polygonOffsetFactor < 0), 'M.glass must not have negative polygonOffsetFactor');
});
