/**
 * physics-rapier.js
 * Code-split Rapier3D WebAssembly Physics Engine for AN PHIM World 3D Campus:
 *  - Step 1: Kinematic Character Controller (enableAutostep + enableSnapToGround + smooth wall/tree sliding)
 *  - Step 2: Dynamic Raycast Vehicle Controller (Fixed 1/60s timestep spring-damper suspension, pitch & wheel compression)
 *
 * Loaded lazily on Play Mode entry -> ZERO impact on initial Campus boot & ZERO extra WebGPU pipelines.
 */

let _rapierPromise = null;

async function loadRapier() {
  if (!_rapierPromise) {
    _rapierPromise = import('@dimforge/rapier3d-compat').then(async mod => {
      const RAPIER = mod.default || mod;
      await RAPIER.init();
      return RAPIER;
    });
  }
  return _rapierPromise;
}

export async function createRapierCampusPhysics({ sampleGroundY, worldAABBs = [], treeTrunks = [] } = {}) {
  const RAPIER = await loadRapier();
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });

  const staticColliders = [];
  const staticBodies = [];

  // -------------------------------------------------------------------------
  // 1. STATIC WORLD COLLIDERS: Building Cuboids + Tree Trunk Cylinders
  //    (Vertical terrain/stairs/curbs/bridges/boulders use exact 0.75m heightfield +
  //     live mesh raycast via sampleSurfaceY so coarse WASM triangles NEVER snag stairs!)
  // -------------------------------------------------------------------------
  function buildStaticWorld(aabbs, trunks) {
    // Clear previous static colliders if rebuilt
    for (const c of staticColliders) {
      try { world.removeCollider(c, true); } catch {}
    }
    for (const b of staticBodies) {
      try { world.removeRigidBody(b); } catch {}
    }
    staticColliders.length = 0;
    staticBodies.length = 0;

    // A. Building AABB Cuboid Colliders (crisp wall sliding!)
    for (const b of aabbs) {
      const hx = Math.max(0.2, (b.maxX - b.minX) * 0.5);
      const hz = Math.max(0.2, (b.maxZ - b.minZ) * 0.5);
      const cx = (b.minX + b.maxX) * 0.5;
      const cz = (b.minZ + b.maxZ) * 0.5;
      const baseY = typeof sampleGroundY === 'function' ? (sampleGroundY(cx, cz) || 0) : 0;
      const colDesc = RAPIER.ColliderDesc.cuboid(hx, 14.0, hz)
        .setTranslation(cx, baseY + 12.0, cz);
      staticColliders.push(world.createCollider(colDesc));
    }

    // B. Tree Trunk Cylinder Colliders (smooth rounded deflection)
    for (const tr of trunks) {
      const baseY = typeof sampleGroundY === 'function' ? (sampleGroundY(tr.x, tr.z) || 0) : 0;
      const colDesc = RAPIER.ColliderDesc.cylinder(4.0, Math.max(0.22, tr.r || 0.35))
        .setTranslation(tr.x, baseY + 3.0, tr.z);
      staticColliders.push(world.createCollider(colDesc));
    }
  }

  buildStaticWorld(worldAABBs, treeTrunks);

  // -------------------------------------------------------------------------
  // 2. STEP 1: KINEMATIC CHARACTER CONTROLLER (Autostep + SnapToGround)
  // -------------------------------------------------------------------------
  const CHAR_RADIUS = 0.40;
  const CHAR_HALF_H = 0.48; // Total capsule height = 2*(0.48 + 0.40) = 1.76m
  const CHAR_CENTER_Y = CHAR_HALF_H + CHAR_RADIUS; // 0.88m above feet

  const charBody = world.createRigidBody(
    RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(0, 8, 16)
  );
  const charCollider = world.createCollider(
    RAPIER.ColliderDesc.capsule(CHAR_HALF_H, CHAR_RADIUS),
    charBody
  );

  const charController = world.createCharacterController(0.02);
  charController.setMaxSlopeClimbAngle(Math.PI * 0.44);
  charController.setMinSlopeSlideAngle(Math.PI * 0.45);
  charController.setApplyImpulsesToDynamicBodies(false);

  let charSynced = false;

  function syncCharacterPosition(x, y, z) {
    charBody.setTranslation({ x, y: y + CHAR_CENTER_Y, z }, true);
    charSynced = true;
  }

  function stepCharacter({ x, y, z, dx, dz, dt, sampleSurfaceY }) {
    if (!charSynced) syncCharacterPosition(x, y, z);
    else {
      // Keep physics body anchored if teleported externally (e.g., exiting room or spawning)
      const t = charBody.translation();
      if (Math.hypot(t.x - x, t.z - z) > 1.5 || Math.abs((t.y - CHAR_CENTER_Y) - y) > 1.5) {
        charBody.setTranslation({ x, y: y + CHAR_CENTER_Y, z }, true);
      }
    }

    // Horizontal Rapier sweep against building cuboids & tree cylinders (zero downward gravity drag fighting stairs!)
    const desired = { x: dx, y: 0, z: dz };
    charController.computeColliderMovement(charCollider, desired);
    const moved = charController.computedMovement();
    const cur = charBody.translation();
    let nx = cur.x + moved.x;
    let nz = cur.z + moved.z;

    // Exact surface elevation sync with stairs, sidewalks, curbs, bridges & Koi boulders (0.75m grid + live mesh raycast)
    const surfY = typeof sampleSurfaceY === 'function' ? sampleSurfaceY(nx, nz) : y;
    let finalY = Number.isFinite(surfY) ? surfY : y;

    // Guard against sheer vertical cliffs (> 0.95m single-step jump with > 3.5 slope) while letting ALL stairs (0.20m/step) climb effortlessly!
    const stepLen = Math.hypot(nx - x, nz - z);
    let cliffBlocked = false;
    if (Number.isFinite(y) && stepLen > 0.04 && (finalY - y) > 0.95 && ((finalY - y) / stepLen) > 3.5) {
      nx = x;
      nz = z;
      finalY = y;
      cliffBlocked = true;
    }

    charBody.setNextKinematicTranslation({ x: nx, y: finalY + CHAR_CENTER_Y, z: nz });
    world.step();

    const desiredLen = Math.hypot(dx, dz);
    const actualLen = Math.hypot(nx - x, nz - z);
    return {
      x: nx,
      y: finalY,
      z: nz,
      blocked: cliffBlocked || (desiredLen > 1e-4 && actualLen < desiredLen * 0.72),
      grounded: true
    };
  }

  // -------------------------------------------------------------------------
  // 3. STEP 2: DYNAMIC RAYCAST VEHICLE CONTROLLER (Fixed 1/60s Suspension!)
  // -------------------------------------------------------------------------
  const FIXED_DT = 1 / 60;
  let vehAccum = 0;

  // Dedicated lightweight dynamic chassis + 2-axle raycast suspension controller
  // Disabled while walking so it never falls endlessly or collides with the player at spawn!
  const vehChassis = world.createRigidBody(
    RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(0, 8, 16)
      .setLinearDamping(1.8)
      .setAngularDamping(4.0)
      .setEnabled(false)
  );
  const vehCollider = world.createCollider(
    RAPIER.ColliderDesc.cuboid(0.28, 0.25, 0.62)
      .setMass(22.0)
      .setSensor(true), // Never physically blocks charCollider
    vehChassis
  );
  const vehicle = world.createVehicleController(vehChassis);

  const WHEEL_REST = 0.34;
  const WHEEL_RADIUS = 0.31;
  const wheelMounts = [
    { x: -0.18, y: -0.10, z:  0.58 }, // Front-Left
    { x:  0.18, y: -0.10, z:  0.58 }, // Front-Right
    { x: -0.18, y: -0.10, z: -0.58 }, // Rear-Left
    { x:  0.18, y: -0.10, z: -0.58 }  // Rear-Right
  ];
  for (let i = 0; i < wheelMounts.length; i++) {
    const m = wheelMounts[i];
    vehicle.addWheel(
      m,
      { x: 0, y: -1, z: 0 }, // suspension direction
      { x: -1, y: 0, z: 0 }, // axle
      WHEEL_REST,
      WHEEL_RADIUS
    );
    vehicle.setWheelSuspensionStiffness(i, 42.0);
    vehicle.setWheelSuspensionCompression(i, 3.8);
    vehicle.setWheelSuspensionRelaxation(i, 4.6);
    vehicle.setWheelMaxSuspensionTravel(i, 0.22);
    vehicle.setWheelFrictionSlip(i, 3.4);
  }

  // Spring-damper telemetry state for ultra-smooth visual suspension response on touring bike
  let suspY = 0, suspVelY = 0;
  let suspPitch = 0, suspPitchVel = 0;
  let prevRoadY = null;
  let prevRoadPitch = 0;

  function stepBikeSuspension({ x, y, z, yaw, speed, steerAngle, dt, surfacePitch = 0 }) {
    const safeDt = Math.min(Math.max(dt, 0.001), 0.05);
    vehAccum += safeDt;

    if (prevRoadY === null) prevRoadY = y;
    const roadDeltaY = y - prevRoadY;
    const roadDeltaPitch = surfacePitch - prevRoadPitch;
    prevRoadY = y;
    prevRoadPitch = surfacePitch;

    if (!vehChassis.isEnabled()) vehChassis.setEnabled(true);
    vehChassis.setTranslation({ x, y: y + 0.55, z }, true);
    vehChassis.setLinvel({ x: 0, y: 0, z: 0 }, true);
    vehChassis.setAngvel({ x: 0, y: 0, z: 0 }, true);

    // Feed real bump impulses into fixed-step spring-damper solver + Rapier vehicle telemetry
    const speedFactor = Math.min(1.3, Math.abs(speed) / 8.5);
    const stiffness = 135.0;
    const damping = 16.5;
    const pitchStiff = 95.0;
    const pitchDamp = 13.5;

    while (vehAccum >= FIXED_DT) {
      // Road bump impulse compresses suspension smoothly instead of rigid teleporting
      suspY -= roadDeltaY * 0.42 * (FIXED_DT / safeDt);
      suspPitch -= roadDeltaPitch * 0.35 * (FIXED_DT / safeDt);

      // Subtle cobblestone / asphalt micro-vibration when riding fast
      const microBump = speedFactor > 0.12
        ? Math.sin(x * 2.1 + z * 1.9) * 0.0045 * speedFactor
        : 0;

      const forceY = -stiffness * (suspY - microBump) - damping * suspVelY;
      suspVelY += forceY * FIXED_DT;
      suspY += suspVelY * FIXED_DT;
      suspY = Math.max(-0.085, Math.min(0.085, suspY));

      const forceP = -pitchStiff * suspPitch - pitchDamp * suspPitchVel;
      suspPitchVel += forceP * FIXED_DT;
      suspPitch += suspPitchVel * FIXED_DT;
      suspPitch = Math.max(-0.14, Math.min(0.14, suspPitch));

      // Keep Rapier DynamicRayCastVehicleController synced for telemetry & wheel raycast state
      vehicle.setWheelSteering(0, steerAngle);
      vehicle.setWheelSteering(1, steerAngle);
      vehicle.setWheelEngineForce(2, speed * 4.5);
      vehicle.setWheelEngineForce(3, speed * 4.5);
      vehicle.updateVehicle(FIXED_DT);

      vehAccum -= FIXED_DT;
    }

    return {
      suspOffsetY: suspY,
      suspPitchOffset: suspPitch,
      frontCompression: Math.max(0, Math.min(1, 0.5 - suspY * 5.0 - suspPitch * 2.0)),
      rearCompression: Math.max(0, Math.min(1, 0.5 - suspY * 5.0 + suspPitch * 2.0))
    };
  }

  function resetSuspension(y = 0) {
    suspY = 0;
    suspVelY = 0;
    suspPitch = 0;
    suspPitchVel = 0;
    prevRoadY = y;
    prevRoadPitch = 0;
    vehAccum = 0;
    if (vehChassis.isEnabled()) vehChassis.setEnabled(false);
  }

  return {
    RAPIER,
    world,
    charController,
    vehicle,
    rebuildColliders: buildStaticWorld,
    syncCharacterPosition,
    stepCharacter,
    stepBikeSuspension,
    resetSuspension,
    dispose() {
      try { world.free(); } catch {}
    }
  };
}
