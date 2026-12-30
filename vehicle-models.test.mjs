import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

await import('./node-test-setup.mjs');
const T = await import('three');
const {
  VEHICLE_STUDIO_ITEMS,
  VEHICLE_AMENITY_IDS,
  VEHICLE_KEY_TO_AMENITY_ID,
  AMENITY_ID_TO_VEHICLE_KEY,
  buildEditableVehicle,
  applyVehicleStudioConfig,
  syncVehicleRigNightMaterials
} = await import('./vehicle-models.js');
const { ALL_AMENITY_IDS } = await import('./outdoor-amenities.js');
const { AMENITY_STUDIO_GROUPS, AMENITY_BUILDING_IDS } = await import('./studio-amenities.js');

test('All 8 campus vehicles are registered in Studio, ALL_AMENITY_IDS, and Vite save whitelist', () => {
  assert.equal(VEHICLE_STUDIO_ITEMS.length, 8);
  const group = AMENITY_STUDIO_GROUPS.find(g => g.id === 'vehicles');
  assert.ok(group, 'vehicles group exists in AMENITY_STUDIO_GROUPS');
  assert.equal(group.buildings.length, 8);

  const viteSrc = readFileSync(new URL('./vite.config.js', import.meta.url), 'utf8');
  for (const id of VEHICLE_AMENITY_IDS) {
    assert.ok(ALL_AMENITY_IDS.includes(id), `${id} in ALL_AMENITY_IDS`);
    assert.ok(AMENITY_BUILDING_IDS.includes(id), `${id} in AMENITY_BUILDING_IDS`);
    assert.ok(viteSrc.includes(`'${id}'`), `${id} whitelisted in vite.config.js`);
    const key = AMENITY_ID_TO_VEHICLE_KEY[id];
    assert.equal(VEHICLE_KEY_TO_AMENITY_ID[key], id);
  }
});

test('applyVehicleStudioConfig moves headlight lenses, syncs night SpotLights, and resets idempotently', () => {
  const root = buildEditableVehicle('a_car_sedan');
  const spotLeft = new T.SpotLight(0xfff4d6, 20, 22);
  spotLeft.name = 'campus-ev-spot-left';
  const spotRight = new T.SpotLight(0xfff4d6, 20, 22);
  spotRight.name = 'campus-ev-spot-right';
  root.add(spotLeft, spotLeft.target, spotRight, spotRight.target);

  const findPart = (partId) => {
    let found = null;
    root.traverse(c => { if (c.isMesh && c.userData?.partId === partId) found = c; });
    return found;
  };
  const hlLeft = findPart('a_car_sedan_headlight_left');
  const hlRight = findPart('a_car_sedan_headlight_right');
  const tlLeft = findPart('a_car_sedan_taillight_left');
  const tlRight = findPart('a_car_sedan_taillight_right');
  assert.ok(hlLeft && hlRight && tlLeft && tlRight, 'all 4 semantic lamp lenses exist');
  const origLeftPos = hlLeft.position.clone();

  // Move left headlight & delete right headlight via Studio config
  applyVehicleStudioConfig(root, 'a_car_sedan', {
    buildingType: 'a_car_sedan',
    version: 3,
    modifiedParts: [
      {
        partId: 'a_car_sedan_headlight_left',
        position: { x: -0.52, y: 0.75, z: 1.41 },
        scale: { x: 1.25, y: 0.9, z: 1.0 },
        rotation: { x: 0, y: 0.1, z: 0 },
        visible: true
      }
    ],
    addedParts: [],
    deletedPartIds: ['a_car_sedan_headlight_right']
  }, { spotLights: [spotLeft, spotRight], keepTrafficTags: true });

  assert.ok(Math.abs(hlLeft.position.x - (-0.52)) < 1e-6);
  assert.ok(Math.abs(hlLeft.position.y - 0.75) < 1e-6);
  assert.ok(Math.abs(hlLeft.position.z - 1.41) < 1e-6);
  assert.ok(Math.abs(spotLeft.position.x - (-0.52)) < 1e-6, 'left SpotLight follows moved lens X');
  assert.ok(Math.abs(spotLeft.position.y - 0.75) < 1e-6, 'left SpotLight follows moved lens Y');
  assert.ok(Math.abs(spotLeft.position.z - 1.49) < 1e-6, 'left SpotLight sits 0.08m ahead of lens Z');
  assert.equal(spotLeft.userData.disabledByStudio, false);
  assert.equal(hlRight.visible, false);
  assert.equal(spotRight.userData.disabledByStudio, true);
  assert.equal(spotRight.intensity, 0);

  // Resetting to empty config restores baseline transforms & re-enables right SpotLight cleanly
  applyVehicleStudioConfig(root, 'a_car_sedan', {
    buildingType: 'a_car_sedan',
    version: 3,
    modifiedParts: [],
    addedParts: [],
    deletedPartIds: []
  }, { spotLights: [spotLeft, spotRight], keepTrafficTags: true });

  assert.ok(hlLeft.position.distanceTo(origLeftPos) < 1e-6, 'baseline position restored');
  assert.equal(hlRight.visible, true);
  assert.equal(spotRight.userData.disabledByStudio, false);
});

test('Deleting default headlights and replacing with added car_headlight parts keeps both SpotLights & night glow active', () => {
  const root = buildEditableVehicle('a_car_sedan');
  const spotLeft = new T.SpotLight(0xfff4d6, 0, 22);
  spotLeft.name = 'campus-ev-spot-left';
  const spotRight = new T.SpotLight(0xfff4d6, 0, 22);
  spotRight.name = 'campus-ev-spot-right';
  root.add(spotLeft, spotLeft.target, spotRight, spotRight.target);

  applyVehicleStudioConfig(root, 'a_car_sedan', {
    buildingType: 'a_car_sedan',
    version: 3,
    modifiedParts: [],
    deletedPartIds: ['a_car_sedan_headlight_left', 'a_car_sedan_headlight_right'],
    addedParts: [
      {
        partId: 'a_car_sedan_light_1',
        kind: 'light',
        shape: 'car_headlight',
        isLight: true,
        position: { x: -0.40, y: 0.68, z: 1.22 },
        scale: { x: 0.24, y: 0.11, z: 0.05 },
        rotation: { x: 0, y: 0, z: 0 },
        lightColor: '#fff4d6',
        lightIntensity: 4.2,
        lightCastRadius: 0,
        nightOnly: true,
        visible: true
      },
      {
        partId: 'a_car_sedan_light_2',
        kind: 'light',
        shape: 'car_headlight',
        isLight: true,
        position: { x: 0.44, y: 0.68, z: 1.22 },
        scale: { x: 0.24, y: 0.11, z: 0.05 },
        rotation: { x: 0, y: 0, z: 0 },
        lightColor: '#fff4d6',
        lightIntensity: 4.2,
        lightCastRadius: 0,
        nightOnly: true,
        visible: true
      }
    ]
  }, { spotLights: [spotLeft, spotRight], keepTrafficTags: true });

  assert.equal(spotLeft.userData.disabledByStudio, false, 'left SpotLight binds to left added car_headlight');
  assert.equal(spotRight.userData.disabledByStudio, false, 'right SpotLight binds to right added car_headlight');
  assert.ok(Math.abs(spotLeft.position.x - (-0.40)) < 1e-6);
  assert.ok(Math.abs(spotRight.position.x - 0.44) < 1e-6);
  assert.ok(root.userData.vehicleDynamicLampMats.length >= 2, 'added car_headlight mats tracked for night glow');

  syncVehicleRigNightMaterials(root, null, null, 1.0, 0);
  for (const entry of root.userData.vehicleDynamicLampMats) {
    assert.ok(entry.mat.emissiveIntensity > 4.0, 'added car_headlight glows brightly at night');
  }
});
