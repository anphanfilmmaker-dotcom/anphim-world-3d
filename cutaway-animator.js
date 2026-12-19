/**
 * cutaway-animator.js
 * Going inside a building, the way The Sims goes to a lot: the camera zooms in, the campus gives way to a
 * plain lot with a few trees, and the building itself opens from the roof down to the storey being looked at.
 * What is seen inside is the same building at the same size: its walls, its gate, its storeys.
 */

import * as T from 'three';
import { FullScreenQuad } from './vendor/postprocessing/Pass.js';
import { buildFloor, buildInterior, buildLot, fitRoom, FLOOR_Y } from './interior-builder.js?rev=interior_v11';
import { aboveSlabCutAt, buildShell, planOf, sectionOf, STUB_H } from './building-section.js?rev=section_v10';
import { addWindowDaylight } from './interior-lighting.js';
import { approveSection, floorHoles, holedFloor } from './floor-plans.js';
import { slabEdgeGeometry } from './floor-geometry.js';
import { disposeObject } from './dispose-helper.js';

const ROOM_LAYER = 1;
const FLY_IN_MS = 520;    // snappy camera glide into the building
const FADE_MS = 380;      // clean quick campus dissolve into the lot
const OPEN_AT_MS = 90;    // start opening right away after click
const OPEN_MS = 380, CLOSE_MS = 220;   // roof coming off, and going back on
const FLOOR_MS = 320;     // camera following a change of storey
const ROOM_SUN = 1.5, ROOM_SKY = 1.7;
const WORLD_UP = new T.Vector3(0, 1, 0);
const DAY_TOP = new T.Vector3(0.87,0.91,0.94), DAY_BOTTOM = new T.Vector3(0.91,0.94,0.90);
const NIGHT_TOP = new T.Vector3(0.08,0.12,0.20), NIGHT_BOTTOM = new T.Vector3(0.16,0.21,0.29);
const smooth = k => k * k * (3 - 2 * k), easeOut = k => 1 - Math.pow(1 - k, 3);
const toward = (v, goal, step) => v < goal ? Math.min(goal, v + step) : Math.max(goal, v - step);
/** Height a building is cut at to show a storey: just under the floor above. */
const cutAt = (section, floor) => Math.min(section.floors[floor].top - 0.06, section.floors[floor].y + 3.6);
export const cutawayFloorY = (section, floor) => {
  const {y, blocks} = section.floors[floor];
  return y + (blocks && floor > 0 ? 0.001 : 0.07);
};

/** Shows the campus frame (`uAway` 0) dissolving into the plain backdrop of the lot (`uAway` 1). */
const BACKDROP_SHADER = {
  uniforms: {
    tCampus: {value: null}, uAway: {value: 0},
    uTop: {value: DAY_TOP.clone()}, uBottom: {value: DAY_BOTTOM.clone()}
  },
  vertexShader: `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
  fragmentShader: `
    uniform sampler2D tCampus;
    uniform float uAway;
    uniform vec3 uTop, uBottom;
    varying vec2 vUv;
    void main() {
      // tCampus is the frame as it was shown on screen, so its colours are final already
      gl_FragColor = vec4(mix(texture2D(tCampus, vUv).rgb, mix(uBottom, uTop, vUv.y), uAway), 1.0);
    }`
};

export class CutawayAnimator {
  constructor(scene, camera, controls, buildingObjects, setSpanFn, getSpanFn, director = null) {
    this.scene = scene;
    this.camera = camera;
    this.controls = controls;
    this.buildingObjects = buildingObjects;
    this.setSpan = setSpanFn;
    this.getSpan = getSpanFn;
    this.director = director;

    this.currentInspectedId = null;
    this.isInspecting = false;
    this.originalCameraState = null;
    this.room = null;            // the building that should be on screen
    this.closing = null;         // the room still on screen while its building closes again
    this.staged = false;         // true once the building has started to open
    this.shell = null;           // the building cut open (building-section buildShell); null for a room of its own
    this.lot = null;             // ground and trees around the open building
    this.currentInterior = null; // floor, furniture and people of the storey on screen
    this.fade = 0;               // 0 = campus, 1 = lot
    this.grown = 0;              // 0 = building closed, 1 = open down to the storey
    this.level = this.aboveSlabLevel = this.ceiling = this.roof = 0;
    this.openAt = null;          // when the building opens into the room that `this.room` asks for
    this.hiddenHost = [];
    this.lastNow = null;
    this.onFloors = null;        // called with (indices, current) when the storeys on offer change

    this.sunLight = null;
    this.hemiLight = null;
    this.scene.traverse(child => {
      if (child.isDirectionalLight && !this.sunLight) this.sunLight = child;
      if (child.isHemisphereLight && !this.hemiLight) this.hemiLight = child;
    });

    this.campusTexture = null; // the campus as last drawn on screen, kept to dissolve from
    this.campusSnapshotValid = false;
    this.shadowDirty = false;
    this.size = new T.Vector2();
    this.forward = new T.Vector3();
    this.backdrop = new FullScreenQuad(new T.ShaderMaterial({...BACKDROP_SHADER, uniforms: T.UniformsUtils.clone(BACKDROP_SHADER.uniforms), depthTest: false, depthWrite: false, toneMapped: false}));
  }

  /** Storeys of the open building that can be looked at. */
  inspect(buildingId, bInfo = {}) {
    const host = this.buildingObjects.get(bInfo.hostId || buildingId);
    if (!host) return;

    this.isInspecting = true;
    this.currentInspectedId = buildingId;
    this.campusSnapshotValid = false;

    if (!this.originalCameraState) {
      this.originalCameraState = {
        position: this.camera.position.clone(),
        target: this.controls.target.clone(),
        span: this.getSpan ? this.getSpan() : 95
      };
    }

    // Coming from another room, that room goes at once; the building is measured as it stands on the campus
    this.unstage();
    const isUndergroundVault = (bInfo.hostId || buildingId) === 'bld:facility:reserve';
    const section = approveSection(sectionOf(host), buildingId);
    const view = bInfo.view || {type: null, id: buildingId, title: bInfo.name, connected: false, agents: []};
    const floors = (view.type === 'schedule' || isUndergroundVault) ? [] : section.floors.flatMap((_, i) => planOf(section, i) ? [i] : []);
    const room = {host, hostId: bInfo.hostId || buildingId, view, section, floors, floor: floors[0] ?? 0,
      undergroundVault: isUndergroundVault, calendarSelection: view.selectedDay};

    // While inside: no panning, every mouse button orbits the room
    this.controls.enablePan = false;
    this.controls.mouseButtons.LEFT = T.MOUSE.ROTATE;
    this.controls.mouseButtons.MIDDLE = T.MOUSE.ROTATE;
    this.controls.mouseButtons.RIGHT = T.MOUSE.ROTATE;

    this.room = room;
    this.frame(this.entryOffset(), FLY_IN_MS);
    this.openAt = performance.now() + OPEN_AT_MS;
    this.onFloors?.(floors, room.floor);
    window.requestRender?.();
  }

  /** World position of a point given in the open building's plan coordinates. */
  place(x, y, z, out = new T.Vector3()) {
    const {pos, rot} = this.room.section;
    return out.set(pos.x + x * Math.cos(rot) + z * Math.sin(rot), y, pos.z - x * Math.sin(rot) + z * Math.cos(rot));
  }

  /** World-space entrance pose, floor height, and movement limits for the player inside the open room. */
  getPlayerRoomPose() {
    const {room} = this;
    if (!room) return null;
    const {section, floor, floors} = room;
    const [gx = 0, gz = 1] = section.gate || [0, 1];
    if (!floors.length) {
      const {box, pos} = section;
      const floorOffsetY = this.currentInterior?.userData.playerFloorOffsetY;
      const floorY = floorOffsetY !== undefined
        ? this.currentInterior.localToWorld(new T.Vector3(0, floorOffsetY, 0)).y
        : pos.y + 0.05;
      const cx = (box.x0 + box.x1) / 2;
      const cz = (box.z0 + box.z1) / 2;
      const ax = cx + Math.sign(gx) * Math.max(0.8, (box.x1 - box.x0) * 0.25);
      const az = cz + Math.sign(gz) * Math.max(0.8, (box.z1 - box.z0) * 0.25);
      const world = this.place(ax, floorY, az);
      const centerWorld = this.place(cx, floorY, cz);
      return {
        key: `${this.currentInspectedId}:0`,
        buildingId: this.currentInspectedId,
        pos: world,
        yaw: Math.atan2(centerWorld.x - world.x, centerWorld.z - world.z),
        bounds: {x0: box.x0 + 0.6, x1: box.x1 - 0.6, z0: box.z0 + 0.6, z1: box.z1 - 0.6},
        resolvePlayerStep: this.currentInterior?.userData.resolvePlayerStep,
        floorY,
        section
      };
    }
    const {inner} = planOf(section, floor);
    const floorY = cutawayFloorY(section, floor) + 0.02;
    const cx = (inner.x0 + inner.x1) / 2;
    const cz = (inner.z0 + inner.z1) / 2;
    const ax = cx + Math.sign(gx) * (inner.x1 - inner.x0) * 0.32;
    const az = cz + Math.sign(gz) * (inner.z1 - inner.z0) * 0.32;
    const world = this.place(ax, floorY, az);
    const centerWorld = this.place(cx, floorY, cz);
    return {
      key: `${this.currentInspectedId}:${floor}`,
      buildingId: this.currentInspectedId,
      pos: world,
      yaw: Math.atan2(centerWorld.x - world.x, centerWorld.z - world.z),
      bounds: {
        x0: inner.x0 + 0.65,
        x1: inner.x1 - 0.65,
        z0: inner.z0 + 0.65,
        z1: inner.z1 - 0.65
      },
      floorY,
      section
    };
  }

  entryOffset() {
    const {view, section, floors, floor, undergroundVault} = this.room;
    if (undergroundVault) return new T.Vector3(2.5, 22.5, 27.0);
    const {x0,x1,z0,z1} = floors.length ? planOf(section, floor).inner : section.box;
    const w = x1-x0, d = z1-z0, [gx,gz] = section.gate;
    const cameraSide = new T.Vector3((w > 1.3*d ? 0.42 : 0.85) * (Math.sign(gx) || 1), 1.19,
      (d > 1.3*w ? 0.48 : 1) * (Math.sign(gz) || 1)).multiplyScalar(16);
    return (view.type === 'schedule' ? new T.Vector3(0.60, 2.45, 10) : cameraSide).applyAxisAngle(WORLD_UP, section.rot);
  }

  /** Flies the camera to look at the storey on screen from `offset`. */
  frame(offset, duration) {
    const {room} = this;
    const aspect = this.getFrameAspect?.() ?? innerWidth / innerHeight;
    if (room.undergroundVault) {
      const {pos} = room.section;
      const at = new T.Vector3(pos.x - 0.5, pos.y - 5.4, pos.z - 2.2);
      const span = Math.max(26, 34 / Math.max(0.85, aspect));
      this.tweenCameraZoom(at.clone().add(offset), at, span, duration);
      return;
    }
    if (!room.floors.length) {
      const {box, pos} = room.section, calendar = room.view.type === 'schedule';
      const at = this.place((box.x0+box.x1)/2, calendar ? pos.y+1.23 : (box.y0+box.y1)/2, (box.z0+box.z1)/2+(calendar ? 0.52 : 0));
      const span = calendar ? Math.max(4.9, (box.x1-box.x0+0.30)/aspect)
        : Math.max(9, (box.x1-box.x0+box.z1-box.z0)*0.95);
      this.tweenCameraZoom(at.clone().add(offset), at, span, duration);
      return;
    }
    const {section, floor} = room, {y, top} = section.floors[floor];
    const {inner, geometry, layout} = planOf(section, floor);
    const eye = offset.clone().applyAxisAngle(WORLD_UP, -section.rot).normalize();
    const right = new T.Vector3(eye.z, 0, -eye.x).normalize(), up = eye.cross(right);
    const cx = (inner.x0+inner.x1)/2, cz = (inner.z0+inner.z1)/2, vertices = geometry.attributes.position;
    let xmin = Infinity, xmax = -Infinity, ymin = Infinity, ymax = -Infinity;
    for (let i = 0; i < vertices.count; i++) {
      const x = vertices.getX(i)-cx, z = vertices.getZ(i)-cz;
      const sx = x*right.x+z*right.z, sy = x*up.x+z*up.z;
      xmin = Math.min(xmin,sx); xmax = Math.max(xmax,sx);
      ymin = Math.min(ymin,sy); ymax = Math.max(ymax,sy);
    }
    if (layout?.outdoorTerrace) {
      const {x0, x1, z0, z1} = layout.outdoorTerrace;
      for (const [px, pz] of [[x0,z0],[x1,z0],[x1,z1],[x0,z1]]) {
        const x = px - cx, z = pz - cz;
        const sx = x*right.x+z*right.z, sy = x*up.x+z*up.z;
        xmin = Math.min(xmin,sx); xmax = Math.max(xmax,sx);
        ymin = Math.min(ymin,sy); ymax = Math.max(ymax,sy);
      }
    }
    ymax += Math.min(top-y, 2.5)*up.y;
    const side = (xmin+xmax)/2;
    const lift = up.y > 0.1 ? T.MathUtils.clamp((ymin+ymax)/(2*up.y),0.45,1.4) : 0.8;
    const at = this.place(cx+side*right.x, y+lift, cz+side*right.z);
    const fitBetweenPanels = (xmax-xmin+0.36)/aspect;
    const fitHeight = (ymax-ymin+0.28)/(layout ? 0.95 : 0.80);
    const span = Math.max(3.9, fitBetweenPanels, fitHeight);
    this.tweenCameraZoom(at.clone().add(offset), at, span, duration);
  }

  /** Shows another storey of the open building. */
  setFloor(floor) {
    const {room} = this;
    if (!room?.floors.includes(floor) || floor === room.floor) return;
    room.floor = floor;
    this.buildInterior(room.view);
    this.frame(this.camera.position.clone().sub(this.controls.target), FLOOR_MS);
    this.onFloors?.(room.floors, floor);
    window.requestRender?.();
  }

  /** Rebuilds what stands on the storey from a new view (data refresh) without touching the camera or the building. */
  buildInterior(view, calendarSelection = this.room?.calendarSelection) {
    const {room} = this;
    if (!room) return;
    room.view = view;
    room.calendarSelection = calendarSelection;
    if (!this.staged) return;
    if (this.currentInterior) disposeObject(this.currentInterior);
    this.currentInterior = null;
    if (room.undergroundVault) {
      const vault = buildUndergroundMegaVault(room.section.pos);
      vault.traverse(o => { o.layers.set(ROOM_LAYER); });
      this.currentInterior = vault;
      this.scene.add(vault);
      if (room.vaultUnlocked) {
        vault.userData.setVaultUnlocked?.(true, true);
      }
      return;
    }
    if (!room.floors.length) {
      if (view.type !== 'schedule') return;
      this.currentInterior = buildInterior(view, {hx:0, hz:0, calendar:view.calendar, selected:calendarSelection});
      this.currentInterior.position.copy(room.section.pos);
      this.currentInterior.rotation.y = room.section.rot;
      if (room.pendingDay != null) {
        this.currentInterior.userData.selectCalendarDay(room.pendingDay);
        room.pendingDay = null;
      }
    } else {
      const {section, floor} = room, plan = planOf(section, floor);
      const level = section.floors[floor].y;
      const house = this.currentInterior = new T.Group();
      house.position.set(section.pos.x, 0, section.pos.z);
      house.rotation.y = section.rot;
      const prev = room.floors[room.floors.indexOf(floor) - 1];
      const approved = section.approved?.[floor], holes = floorHoles(approved, prev != null);
      // The building's own slab, and anything over the flight below, is cut open there too
      const frame = new T.Matrix4().compose(new T.Vector3(section.pos.x, 0, section.pos.z),
        new T.Quaternion().setFromAxisAngle(WORLD_UP, section.rot), new T.Vector3(1, 1, 1));
      const y0 = prev != null ? section.floors[prev].y + 0.05 : level;
      this.shell.setHoles(holes.map(([x0, x1, z0, z1]) => ({matrix: frame, x0: x0 + 0.02, x1: x1 - 0.02, z0: z0 + 0.02, z1: z1 - 0.02, y0, y1: level + 0.065})));
      const ground = buildFloor(holedFloor(plan.geometry, holes, approved?.bridges), view.type,
        {authored: !!plan.layout, wood: plan.generated});
      ground.position.y = cutawayFloorY(section, floor);
      if (approved?.slabDepth) {
        const material = new T.MeshStandardMaterial({color: ground.material.color, roughness: ground.material.roughness});
        const edge = new T.Mesh(slabEdgeGeometry(plan.outline, approved.slabDepth), material);
        edge.receiveShadow = true;
        ground.add(edge);
      }
      house.add(ground);
      house.userData.daylight = addWindowDaylight(ground, this.shell.windows, section, floor, this.sunLight,
        {directOnly: view.type === 'hq'});
      const clearance = section.floors[floor].top - level;
      if (plan.layout || plan.rect) {
        const fit = plan.layout ? {hx:0,hz:0,turn:0,layout:plan.layout,nextLayout:section.floors[floor+1]?.layout} : fitRoom(plan.rect, section.gate);
        // Measured storeys (the seven facility buildings among them) get the storey's position among those on offer,
        // its rooms, its height and its approved plan
        const measured = plan.layout ? {floor} : {floor: room.floors.indexOf(floor), floors: room.floors.length, storey: plan,
          height: clearance, gate: section.gate, top: planOf(section, room.floors.at(-1)).areas, approved: section.approved?.[floor],
          below: prev != null ? level - section.floors[prev].y : 0};
        const things = buildInterior(view, {...fit, ...measured, clearance});
        things.position.set(plan.rect?.cx ?? 0, ground.position.y + 0.01 - FLOOR_Y, plan.rect?.cz ?? 0);
        things.rotation.y = fit.turn;
        house.add(things);
        house.userData.update = things.userData.update;
      }
      const points = (view.type === 'hq' && floor === 2 ? [] : plan.layout?.fixtures)
        ?.filter(([kind]) => kind !== 'plant') || [];
      const main = points[0], far = main && points.find(([, , a,b,c,d]) =>
        Math.hypot((a+c-main[2]-main[4])/2,(b+d-main[3]-main[5])/2) > 5.5);
      for (const [, , a,b,c,d] of [main,far].filter(Boolean)) {
        const lamp = new T.PointLight(0xffd9aa,0,8);
        lamp.position.set((a+c)/2,level+Math.min(clearance-0.15,2.38),(b+d)/2);
        lamp.userData.nightIntensity = 42;
        house.add(lamp);
      }
    }
    // The house is drawn in its own pass, on top of the backdrop
    const roomLights = [];
    this.currentInterior.traverse(o => {
      o.layers.set(ROOM_LAYER);
      if (o.isLight && o.userData.nightIntensity) roomLights.push([o,o.intensity]);
    });
    this.currentInterior.userData.roomLights = roomLights;
    this.scene.add(this.currentInterior);
    this.shadowDirty = true;
    this.pose(performance.now());
  }

  selectCalendarDay(key) {
    if (this.room?.view.type !== 'schedule') return;
    this.room.calendarSelection = key;
    if (this.currentInterior) this.currentInterior.userData.selectCalendarDay(key);
    else this.room.pendingDay = key;
    window.requestRender?.();
  }

  /** What the pointer ray hits in the house: undefined (nothing), null (the house, nothing clickable) or {section, id}. */
  pick(raycaster) {
    if (!this.staged) return undefined;
    raycaster.layers.enable(ROOM_LAYER);
    const hits = raycaster.intersectObjects([this.currentInterior, this.shell?.group].filter(Boolean), true);
    raycaster.layers.disable(ROOM_LAYER);
    // The part of the building that is cut away is not there to be clicked
    const hit = hits.find(h => h.object.visible && (!h.object.userData.clip || h.object.userData.clip.every(p => p.distanceToPoint(h.point) >= 0)));
    if (!hit) return undefined;
    let o = hit.object;
    while (o && !o.userData.focus) o = o.parent;
    return o?.userData.focus || null;
  }

  /** The building opens: it is taken off the campus and stands on its lot, cut open. */
  stage() {
    this.unstage();
    const {room} = this;
    if (!room) return;
    this.staged = true;
    this.grown = 0;
    const {section} = room, {box} = section;
    if (room.undergroundVault) {
      this.buildInterior(room.view);
      this.hideHost();
      mountVaultPasswordUI(
        () => this.currentInterior,
        (isUnlocked) => {
          if (this.room) this.room.vaultUnlocked = isUnlocked;
        }
      );
      return;
    }
    this.shell = buildShell(room.host, ROOM_LAYER, room.floors.length > 0);
    this.scene.add(this.shell.group);
    if (room.floors.length) {
      this.roof = box.y1 + 0.1;
      this.level = section.floors[room.floor].y;
      this.aboveSlabLevel = aboveSlabCutAt(section, room.floor);
      this.ceiling = cutAt(section, room.floor);
    }
    const radius = Math.hypot(box.x1 - box.x0, box.z1 - box.z0) / 2 + 5;
    this.lot = buildLot(radius, section.gate, room.hostId);
    this.lot.position.set(section.pos.x, section.pos.y + 0.02, section.pos.z);
    this.lot.rotation.y = section.rot;
    this.lot.traverse(o => o.layers.set(ROOM_LAYER));
    this.scene.add(this.lot);
    this.buildInterior(room.view);
    this.hideHost();
    this.shadowDirty = true;
  }

  /** The house stands where the building is, so the building and what is built around it step aside. */
  hideHost() {
    for (const o of this.hiddenHost) o.visible = true;
    this.hiddenHost = [];
    const {host, hostId} = this.room;
    this.scene.traverse(o => {
      // Lights reach the house's pass too, so both passes are lit by the same set
      if (o.isLight) o.layers.enable(ROOM_LAYER);
      if ((o === host || o.userData.buildingId === hostId) && o.visible) {
        o.visible = false;
        this.hiddenHost.push(o);
      }
    });
  }

  unstage() {
    unmountVaultPasswordUI();
    this.staged = false;
    this.openAt = null;
    this.shell?.dispose();
    this.shell = null;
    for (const key of ['lot', 'currentInterior']) {
      if (this[key]) disposeObject(this[key]);
      this[key] = null;
    }
    for (const o of this.hiddenHost) o.visible = true;
    this.hiddenHost = [];
    this.closing = null;
    this.shadowDirty = true;
  }

  exit({restoreCamera = true} = {}) {
    if (!this.isInspecting) return;
    this.isInspecting = false;
    this.campusSnapshotValid = false;
    if (this.staged) this.closing = this.room;
    this.room = null;
    this.openAt = null;
    this.onFloors?.([], 0);
    window.requestRender?.();

    // Restore free campus navigation controls
    this.controls.enablePan = true;
    this.controls.mouseButtons.LEFT = -1;
    this.controls.mouseButtons.MIDDLE = T.MOUSE.ROTATE;
    this.controls.mouseButtons.RIGHT = T.MOUSE.PAN;

    // Restore camera position, lookAt target, and Orthographic Span
    if (!restoreCamera) this.originalCameraState = null;
    else if (this.originalCameraState) {
      this.tweenCameraZoom(
        this.originalCameraState.position,
        this.originalCameraState.target,
        this.originalCameraState.span,
        null,
        () => {
          this.originalCameraState = null;
        },
        reason => {
          // Re-entering a room during the return keeps the saved campus camera.
          if (reason !== 'replaced' || !this.isInspecting) this.originalCameraState = null;
        }
      );
    }

    this.currentInspectedId = null;
  }

  tweenCameraZoom(endPos, endTarget, endSpan, duration, onComplete, onCancel) {
    if (this.director) {
      this.director.flyTo({ position: endPos, target: endTarget, span: endSpan }, { duration, onComplete, onCancel });
      return;
    }
    const startPos = this.camera.position.clone();
    const startTarget = this.controls.target.clone();
    const startSpan = this.getSpan ? this.getSpan() : 95;
    const startTime = performance.now();
    duration ??= 900;

    const anim = (now) => {
      const elapsed = now - startTime;
      const progress = Math.min(elapsed / duration, 1.0);
      const ease = 1 - Math.pow(1 - progress, 3); // Ease out cubic

      this.camera.position.lerpVectors(startPos, endPos, ease);
      this.controls.target.lerpVectors(startTarget, endTarget, ease);
      this.controls.update();

      if (this.setSpan) {
        const curSpan = startSpan + (endSpan - startSpan) * ease;
        this.setSpan(curSpan);
      }

      if (progress < 1.0) {
        requestAnimationFrame(anim);
      } else if (onComplete) {
        onComplete();
      }
    };
    requestAnimationFrame(anim);
  }

  /** Finds the nearest interactive interior object (userData.focus) to a world position. */
  getNearestInteriorFocus(worldPos, maxDist = 2.8) {
    if (!this.staged || !this.currentInterior || !worldPos) return null;
    const box = new T.Box3();
    const center = new T.Vector3();
    let best = null;
    let bestD = maxDist;
    this.currentInterior.traverse(o => {
      const f = o.userData?.focus;
      if (!f || !o.visible) return;
      box.setFromObject(o);
      if (box.isEmpty()) return;
      box.getCenter(center);
      const d = Math.hypot(worldPos.x - center.x, worldPos.z - center.z);
      if (d < bestD && Math.abs(worldPos.y - box.min.y) < 3.2) {
        bestD = d;
        best = {focus: f, distance: d};
      }
    });
    return best;
  }

  /** True only while fade/open/close animation is actively changing (not while idle inside a settled room). */
  isTransitioning() {
    return (this.fade > 0 && this.fade < 1) || (this.staged && this.grown < 1) || this.openAt !== null || (!this.room && this.staged) || Boolean(this.currentInterior?.userData?.isVaultAnimating?.());
  }

  /** Consumes one-shot shadow dirty flag so Campus shadows are NEVER re-baked 60x/sec during cutaway zoom. */
  consumeShadowDirty() {
    if (this.shadowDirty) {
      this.shadowDirty = false;
      return true;
    }
    return Boolean(this.currentInterior?.userData?.isVaultAnimating?.());
  }

  /** Advances the transition and moves the people in the house; true while there is something to draw every frame. */
  update(now = performance.now()) {
    const dt = now - (this.lastNow ?? now);
    this.lastNow = now;
    this.fade = toward(this.fade, this.isInspecting ? 1 : 0, dt / FADE_MS);
    if (this.openAt !== null && now >= this.openAt) this.stage();
    if (this.staged) {
      this.grown = toward(this.grown, this.room ? 1 : 0, dt / (this.room ? OPEN_MS : CLOSE_MS));
      if (!this.room && this.grown === 0) this.unstage();
      else this.pose(now, dt);
    }
    return this.fade > 0 || this.staged || this.openAt !== null;
  }

  /** Puts the cut, the lot and the people where they are at this moment. */
  pose(now, dt = 0) {
    const room = this.room || this.closing, open = easeOut(this.grown);
    if (this.shell && room.floors.length) {
      const {section, floor} = room, {planes} = this.shell;
      // The cut follows the storey on show, and comes down from the roof while the building opens
      const k = 1 - Math.exp(-dt / 110);
      this.level += (section.floors[floor].y - this.level) * (dt ? k : 1);
      this.aboveSlabLevel += (aboveSlabCutAt(section, floor) - this.aboveSlabLevel) * (dt ? k : 1);
      this.ceiling += (cutAt(section, floor) - this.ceiling) * (dt ? k : 1);
      const stubAt = level => this.roof + (Math.min(level, this.ceiling) - this.roof) * open;
      this.shell.setStub(stubAt(this.level + STUB_H), stubAt(this.aboveSlabLevel));
      planes.cut.constant = this.roof + (this.ceiling - this.roof) * open;

      this.forward.copy(this.controls.target).sub(this.camera.position);
      this.shell.showPerimeter(section, floor, this.forward);
    }
    this.lot?.userData.update(this.camera, smooth(this.fade));
    if (room?.undergroundVault && this.currentInterior?.userData.baseFloorY !== undefined) {
      // Cảm giác đi sâu xuống lòng đất thật khi mở hầm
      this.currentInterior.position.y = this.currentInterior.userData.baseFloorY - (1 - open) * 4.2;
    }
    this.currentInterior?.userData.update?.(now / 1000, this.camera, dt);
  }

  /**
   * Draws the frame while a building is open or opening: the campus dissolving into the backdrop, then the
   * lot and the house on top. Returns false when the campus is to be drawn the normal way.
   */
  /** Ceiling lamps inside: off by day, up as night falls (night 0..1). */
  lightRoom(night) {
    const house = this.currentInterior;
    if (!house) return;
    if (!house.userData.lamps) { house.userData.lamps = []; house.traverse(o => { if (o.userData.night) house.userData.lamps.push(o); }); }
    for (const l of house.userData.lamps) { l.intensity = l.userData.night.power * night; l.userData.night.shade.emissiveIntensity = 0.05 + 1.8 * night; }
  }

  render(renderer, drawCampus) {
    if (this.fade <= 0 && !this.staged) return false;
    const {camera} = this, size = renderer.getDrawingBufferSize(this.size);
    if (this.fade < 1) {
      // Snapshot the campus ONCE on entry (eliminates 60Hz full-campus re-render + D3D11 copyFramebufferToTexture stalls!),
      // and redraw live campus only while zooming back out (!this.isInspecting).
      const needResize = !this.campusTexture || this.campusTexture.image.width !== size.x || this.campusTexture.image.height !== size.y;
      if (needResize) {
        this.campusTexture?.dispose();
        this.campusTexture = new T.FramebufferTexture(size.x, size.y);
        this.campusTexture.minFilter = this.campusTexture.magFilter = T.LinearFilter;
        this.campusSnapshotValid = false;
      }
      if (!this.isInspecting || !this.campusSnapshotValid) {
        drawCampus();
        renderer.setRenderTarget(null);
        renderer.copyFramebufferToTexture(this.campusTexture);
        if (this.isInspecting) this.campusSnapshotValid = true;
      }
    }
    const u = this.backdrop.material.uniforms;
    const night = smooth(this.dayNight?.amount ?? 0);
    u.tCampus.value = this.campusTexture;
    u.uAway.value = smooth(this.fade);
    if (this.room?.undergroundVault) {
      u.uTop.value.set(0.035, 0.050, 0.072);
      u.uBottom.value.set(0.068, 0.092, 0.125);
    } else {
      u.uTop.value.lerpVectors(DAY_TOP,NIGHT_TOP,night);
      u.uBottom.value.lerpVectors(DAY_BOTTOM,NIGHT_BOTTOM,night);
    }
    this.lightRoom(night);
    this.backdrop.render(renderer);

    if (this.staged) {
      const {scene} = this, {autoClear} = renderer, {background, fog} = scene, mask = camera.layers.mask;
      const sun = this.sunLight?.intensity, sky = this.hemiLight?.intensity;
      renderer.autoClear = false;
      scene.background = scene.fog = null;
      camera.layers.set(ROOM_LAYER);
      if (this.sunLight) this.sunLight.intensity = T.MathUtils.lerp(ROOM_SUN,0.20,night);
      if (this.hemiLight) this.hemiLight.intensity = T.MathUtils.lerp(ROOM_SKY,0.64,night);
      const {daylight, roomLights} = this.currentInterior?.userData ?? {};
      if (daylight) daylight.emissiveIntensity = (1-night)*0.88;
      for (const [lamp,day] of roomLights || []) lamp.intensity = T.MathUtils.lerp(day,lamp.userData.nightIntensity,night);
      renderer.clearDepth();
      renderer.render(scene, camera);
      if (this.sunLight) this.sunLight.intensity = sun;
      if (this.hemiLight) this.hemiLight.intensity = sky;
      camera.layers.mask = mask;
      scene.background = background;
      scene.fog = fog;
      renderer.autoClear = autoClear;
    }
    return true;
  }
}

/**
 * Interactive Password HUD for the Underground Bank Vault (mounted only while inside Kho Dự Trữ)
 */
let _vaultUi = null;
let _vaultKeyHandler = null;

function unmountVaultPasswordUI() {
  if (_vaultKeyHandler) {
    window.removeEventListener('keydown', _vaultKeyHandler);
    _vaultKeyHandler = null;
  }
  if (_vaultUi) {
    _vaultUi.pill.remove();
    _vaultUi.wrap.remove();
    _vaultUi = null;
  }
}

function mountVaultPasswordUI(getVaultGroup, onStateChange) {
  unmountVaultPasswordUI();
  if (typeof getVaultGroup !== 'function') return;

  const CORRECT_PIN = '2027';
  let pin = '';
  let unlocked = false;
  let modalOpen = false;

  const wrap = document.createElement('div');
  wrap.id = 'anphim-vault-security-ui';
  wrap.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:1800;font-family:"Be Vietnam Pro",system-ui,sans-serif;';

  const playHud = document.querySelector('#ap-play-hud.active');
  const pill = document.createElement('button');
  pill.id = 'btn-vault-password-trigger';
  pill.style.cssText = [
    playHud ? '' : 'position:fixed;left:50%;bottom:84px;transform:translateX(-50%);',
    'pointer-events:auto;max-width:calc(100vw - 24px);',
    'display:flex;align-items:center;gap:10px;padding:11px 22px;border-radius:999px;',
    'background:rgba(15,23,34,0.92);color:#fef3c7;border:1.5px solid #e8833a;',
    'box-shadow:0 10px 30px rgba(0,0,0,0.55),0 0 18px rgba(232,131,58,0.28);',
    'font-size:13px;font-weight:800;letter-spacing:0.3px;cursor:pointer;backdrop-filter:blur(10px);',
    'transition:all 0.2s ease;'
  ].join('');

  const updatePill = () => {
    if (unlocked) {
      pill.style.borderColor = '#10b981';
      pill.style.boxShadow = '0 10px 30px rgba(0,0,0,0.5),0 0 18px rgba(16,185,129,0.32)';
      pill.style.color = '#a7f3d0';
      pill.innerHTML = '<span>🔓</span><span>PHÒNG BANK VAULT ĐÃ MỞ KHÓA</span><span style="font-size:11px;opacity:0.8;padding:2px 8px;border-radius:999px;background:rgba(16,185,129,0.18);">Bấm để khóa lại</span>';
    } else {
      pill.style.borderColor = '#e8833a';
      pill.style.boxShadow = '0 10px 30px rgba(0,0,0,0.55),0 0 18px rgba(232,131,58,0.28)';
      pill.style.color = '#fef3c7';
      pill.innerHTML = '<span>🔐</span><span>NHẬP PASSWORD ĐỂ MỞ PHÒNG BANK VAULT</span>';
    }
  };
  updatePill();

  // Glassmorphism Keypad Modal
  const backdrop = document.createElement('div');
  backdrop.style.cssText = 'position:fixed;inset:0;background:rgba(4,8,14,0.62);backdrop-filter:blur(5px);display:none;align-items:center;justify-content:center;pointer-events:auto;';

  const card = document.createElement('div');
  card.style.cssText = [
    'width:320px;padding:22px;border-radius:20px;background:linear-gradient(160deg,#121c27,#0b1118);',
    'border:1.5px solid rgba(232,131,58,0.65);box-shadow:0 24px 60px rgba(0,0,0,0.75);color:#f8fafc;text-align:center;'
  ].join('');
  card.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
      <span style="font-size:11px;font-weight:800;letter-spacing:1.2px;color:#fbbf24;">AN PHIM SECURITY · VAULT ACCESS</span>
      <button id="vault-pin-close" style="background:rgba(255,255,255,0.08);color:#cbd5e1;border:none;border-radius:8px;width:28px;height:28px;cursor:pointer;font-weight:800;">✕</button>
    </div>
    <div style="font-size:16px;font-weight:800;margin-bottom:4px;">🔐 Mở Khóa Cửa Tròn Bank Vault</div>
    <div style="font-size:11.5px;color:#94a3b8;margin-bottom:14px;">Nhập mã PIN 4 số để xoay mở cửa két sắt <span style="color:#fbbf24;font-weight:700;">(Gợi ý: 2027)</span></div>
    <div id="vault-pin-dots" style="display:flex;justify-content:center;gap:12px;margin-bottom:10px;"></div>
    <div id="vault-pin-status" style="min-height:18px;font-size:11.5px;font-weight:700;color:#94a3b8;margin-bottom:12px;">Đang chờ xác thực...</div>
    <div id="vault-pin-grid" style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;"></div>
  `;
  backdrop.appendChild(card);

  const dotsEl = card.querySelector('#vault-pin-dots');
  const statusEl = card.querySelector('#vault-pin-status');
  const gridEl = card.querySelector('#vault-pin-grid');

  const renderDots = () => {
    dotsEl.innerHTML = '';
    for (let i = 0; i < 4; i++) {
      const filled = i < pin.length;
      const d = document.createElement('div');
      d.style.cssText = [
        'width:42px;height:46px;border-radius:12px;display:flex;align-items:center;justify-content:center;',
        'font-size:20px;font-weight:800;transition:all 0.15s;',
        filled
          ? 'background:rgba(232,131,58,0.22);border:1.5px solid #e8833a;color:#fef3c7;'
          : 'background:rgba(255,255,255,0.05);border:1.5px solid rgba(148,163,184,0.25);color:#475569;'
      ].join('');
      d.textContent = filled ? '●' : '·';
      dotsEl.appendChild(d);
    }
  };
  renderDots();

  const submitPin = () => {
    if (pin === CORRECT_PIN) {
      statusEl.style.color = '#34d399';
      statusEl.textContent = '✅ XÁC THỰC THÀNH CÔNG · ĐANG XOAY MỞ CỬA KÉT...';
      unlocked = true;
      onStateChange?.(true);
      getVaultGroup()?.userData?.setVaultUnlocked?.(true);
      updatePill();
      setTimeout(() => {
        modalOpen = false;
        backdrop.style.display = 'none';
        pin = '';
        renderDots();
      }, 360);
    } else {
      statusEl.style.color = '#f87171';
      statusEl.textContent = '❌ Sai mật khẩu! Thử lại (Gợi ý: 2027)';
      pin = '';
      renderDots();
    }
  };

  const pushDigit = (digit) => {
    if (pin.length >= 4) return;
    pin += digit;
    statusEl.style.color = '#94a3b8';
    statusEl.textContent = 'Đang nhập mã bảo mật...';
    renderDots();
    if (pin.length === 4) setTimeout(submitPin, 120);
  };

  const keys = ['1','2','3','4','5','6','7','8','9','⌫','0','✓'];
  for (const k of keys) {
    const b = document.createElement('button');
    b.textContent = k;
    const isOk = k === '✓';
    const isDel = k === '⌫';
    b.style.cssText = [
      'height:44px;border-radius:11px;font-size:16px;font-weight:800;cursor:pointer;border:1px solid rgba(148,163,184,0.2);',
      isOk ? 'background:#e8833a;color:#fff;border-color:#f59e0b;'
        : isDel ? 'background:rgba(239,68,68,0.16);color:#fca5a5;'
        : 'background:rgba(255,255,255,0.07);color:#f8fafc;'
    ].join('');
    b.onclick = () => {
      if (isDel) { pin = pin.slice(0, -1); renderDots(); }
      else if (isOk) submitPin();
      else pushDigit(k);
    };
    gridEl.appendChild(b);
  }

  card.querySelector('#vault-pin-close').onclick = () => {
    modalOpen = false;
    backdrop.style.display = 'none';
  };
  backdrop.onclick = (e) => {
    if (e.target === backdrop) { modalOpen = false; backdrop.style.display = 'none'; }
  };

  pill.onclick = () => {
    if (unlocked) {
      unlocked = false;
      onStateChange?.(false);
      getVaultGroup()?.userData?.setVaultUnlocked?.(false);
      updatePill();
      return;
    }
    pin = '';
    renderDots();
    statusEl.style.color = '#94a3b8';
    statusEl.textContent = 'Đang chờ xác thực...';
    modalOpen = true;
    backdrop.style.display = 'flex';
  };

  _vaultKeyHandler = (e) => {
    if (!modalOpen) return;
    if (e.key >= '0' && e.key <= '9') { e.preventDefault(); pushDigit(e.key); }
    else if (e.key === 'Backspace') { e.preventDefault(); pin = pin.slice(0, -1); renderDots(); }
    else if (e.key === 'Enter') { e.preventDefault(); submitPin(); }
    else if (e.key === 'Escape') { e.preventDefault(); modalOpen = false; backdrop.style.display = 'none'; }
  };
  window.addEventListener('keydown', _vaultKeyHandler);

  (playHud || wrap).prepend(pill);
  wrap.appendChild(backdrop);
  document.body.appendChild(wrap);
  _vaultUi = {wrap, pill};
}

/**
 * Isolated Subterranean Complex for Kho Dự Trữ (bld:facility:reserve):
 * - RIGHT (+X): Partial cutaway of Metro Escalators & Central Stairs descending from surface earth
 * - CENTER (x in [-1.5..+7.0]): Security Screening Lobby (2 biometric arches, X-ray belt, guard desk, keypad)
 * - TOP / NORTH (z < -7.5): Illuminated Secret Underground Tunnel running straight into the BANK basement
 * - LEFT (x in [-14.5..-1.5]): Grand Bank Vault Chamber behind a Giant Circular Titanium Vault Door (Password-Locked!)
 */
function buildUndergroundMegaVault(origin) {
  const g = new T.Group();
  g.name = 'underground-mega-vault';
  const floorY = origin.y - 7.5;
  g.position.set(origin.x, floorY, origin.z);
  g.userData.baseFloorY = floorY;

  // --- Procedural Checkered White-and-Black Diamond Marble Floor for Bank Vault (like reference photo) ---
  const marbleCv = document.createElement('canvas');
  marbleCv.width = 512; marbleCv.height = 512;
  const mCtx = marbleCv.getContext('2d');
  mCtx.fillStyle = '#ece9e1';
  mCtx.fillRect(0, 0, 512, 512);
  mCtx.strokeStyle = '#d3cfc4';
  mCtx.lineWidth = 3;
  const step = 64;
  for (let i = 0; i <= 512; i += step) {
    mCtx.beginPath(); mCtx.moveTo(i, 0); mCtx.lineTo(i, 512); mCtx.stroke();
    mCtx.beginPath(); mCtx.moveTo(0, i); mCtx.lineTo(512, i); mCtx.stroke();
  }
  mCtx.fillStyle = '#1f262e';
  for (let y = 0; y <= 512; y += step) {
    for (let x = 0; x <= 512; x += step) {
      mCtx.save();
      mCtx.translate(x, y);
      mCtx.rotate(Math.PI / 4);
      mCtx.fillRect(-10, -10, 20, 20);
      mCtx.restore();
    }
  }
  const vaultMarbleTex = new T.CanvasTexture(marbleCv);
  vaultMarbleTex.wrapS = vaultMarbleTex.wrapT = T.RepeatWrapping;
  vaultMarbleTex.repeat.set(3.5, 4.0);
  vaultMarbleTex.colorSpace = T.SRGBColorSpace;
  vaultMarbleTex.anisotropy = 8;

  // --- Procedural Brushed-Steel Safe Deposit Box Wall Texture (like reference photo) ---
  const lockerCv = document.createElement('canvas');
  lockerCv.width = 512; lockerCv.height = 512;
  const lCtx = lockerCv.getContext('2d');
  lCtx.fillStyle = '#6f7985';
  lCtx.fillRect(0, 0, 512, 512);
  for (let r = 0; r < 12; r++) {
    for (let c = 0; c < 6; c++) {
      const lx = c * (512 / 6), ly = r * (512 / 12);
      const lw = 512 / 6 - 3, lh = 512 / 12 - 3;
      lCtx.fillStyle = ((r + c) % 2 === 0) ? '#848f9c' : '#7b8694';
      lCtx.fillRect(lx + 1.5, ly + 1.5, lw, lh);
      lCtx.strokeStyle = '#3d4650';
      lCtx.lineWidth = 2;
      lCtx.strokeRect(lx + 1.5, ly + 1.5, lw, lh);
      // Tiny brass lock dots on each deposit box
      lCtx.fillStyle = '#d4a359';
      lCtx.fillRect(lx + 10, ly + lh * 0.45, 5, 5);
      lCtx.fillRect(lx + 19, ly + lh * 0.45, 5, 5);
    }
  }
  const lockerTex = new T.CanvasTexture(lockerCv);
  lockerTex.wrapS = lockerTex.wrapT = T.RepeatWrapping;
  lockerTex.repeat.set(2.5, 1.2);
  lockerTex.colorSpace = T.SRGBColorSpace;

  const earthMat      = new T.MeshStandardMaterial({ color: 0x1e252e, roughness: 0.96 });
  const lobbyFloorMat = new T.MeshStandardMaterial({ color: 0x2c3642, roughness: 0.65, metalness: 0.16 });
  const vaultFloorMat = new T.MeshStandardMaterial({ map: vaultMarbleTex, roughness: 0.42, metalness: 0.08 });
  const lockerWallMat = new T.MeshStandardMaterial({ map: lockerTex, roughness: 0.34, metalness: 0.72 });
  const wallMat       = new T.MeshStandardMaterial({ color: 0x45515e, roughness: 0.82 });
  const wallTopMat    = new T.MeshStandardMaterial({ color: 0x606f80, roughness: 0.74 });
  const concreteMat   = new T.MeshStandardMaterial({ color: 0xb9b6ae, roughness: 0.85 });
  const steelMat      = new T.MeshStandardMaterial({ color: 0x9aa6b5, metalness: 0.84, roughness: 0.24 });
  const titaniumMat   = new T.MeshStandardMaterial({ color: 0x5c6773, metalness: 0.88, roughness: 0.28 });
  const darkMetalMat  = new T.MeshStandardMaterial({ color: 0x1b232c, metalness: 0.52, roughness: 0.44 });
  const orangeMat     = new T.MeshStandardMaterial({ color: 0xe8833a, roughness: 0.40, metalness: 0.18 });
  const goldMat       = new T.MeshStandardMaterial({ color: 0xf6c33b, metalness: 0.90, roughness: 0.18 });
  const cashMat       = new T.MeshStandardMaterial({ color: 0x4d8b5a, roughness: 0.75 });
  const woodPalletMat = new T.MeshStandardMaterial({ color: 0x8d633d, roughness: 0.88 });
  const blueStrapMat  = new T.MeshStandardMaterial({ color: 0x2563eb, roughness: 0.45 });
  const glassMat      = new T.MeshStandardMaterial({ color: 0x38bdf8, roughness: 0.12, metalness: 0.25, transparent: true, opacity: 0.46 });
  const stripeMat     = new T.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.55 });
  const tunnelFloorMat = new T.MeshStandardMaterial({ color: 0x1f2832, roughness: 0.86 });
  const warmGlowMat   = new T.MeshStandardMaterial({ color: 0xffd27d, emissive: 0xffb347, emissiveIntensity: 2.2 });
  const whiteLedMat   = new T.MeshStandardMaterial({ color: 0xf8fafc, emissive: 0xe0f2fe, emissiveIntensity: 2.6 });
  const cyanGlowMat   = new T.MeshStandardMaterial({ color: 0x22d3ee, emissive: 0x06b6d4, emissiveIntensity: 2.2 });
  const greenGlowMat  = new T.MeshStandardMaterial({ color: 0x10b981, emissive: 0x10b981, emissiveIntensity: 2.2 });
  const lockStatusMat = new T.MeshStandardMaterial({ color: 0xef4444, emissive: 0xef4444, emissiveIntensity: 2.4 });

  const addBox = (parent, w, h, d, x, y, z, mat) => {
    const m = new T.Mesh(new T.BoxGeometry(w, h, d), mat);
    m.position.set(x, y + h / 2, z);
    m.castShadow = m.receiveShadow = true;
    parent.add(m);
    return m;
  };
  const makeLabel = (text, w, h, bg = '#101820', fg = '#fde68a', border = '#e8833a') => {
    const cv = document.createElement('canvas');
    cv.width = 512; cv.height = 128;
    const ctx = cv.getContext('2d');
    ctx.fillStyle = bg; ctx.fillRect(0, 0, 512, 128);
    ctx.strokeStyle = border; ctx.lineWidth = 8; ctx.strokeRect(4, 4, 504, 120);
    ctx.fillStyle = fg; ctx.font = '800 38px "Be Vietnam Pro", Arial, sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(text, 256, 66, 480);
    const tex = new T.CanvasTexture(cv);
    tex.colorSpace = T.SRGBColorSpace;
    return new T.Mesh(new T.PlaneGeometry(w, h), new T.MeshBasicMaterial({ map: tex, side: T.DoubleSide }));
  };

  // =========================================================================
  // 1. DEEP SUBTERRANEAN FOUNDATION & TWO-ZONE FLOOR (LEFT: BANK VAULT | CENTER: SECURITY LOBBY — trimmed cleanly at x = +7.0!)
  // =========================================================================
  // Main chamber bedrock sub-slab (x in [-14.8 .. +7.4], z in [-8.0 .. +8.0]) — NO empty dead spaces beside the stairs!
  addBox(g, 22.2, 0.75, 16.0, -3.7, -0.75, 0, earthMat);
  const floorThickness = 0.10;
  // LEFT ZONE: Grand Bank Vault Chamber floor (x in [-14.2 .. -1.4], z in [-7.4 .. +7.4]) — Checkered Marble!
  addBox(g, 12.8, floorThickness, 14.8, -7.8, 0, 0, vaultFloorMat);
  // CENTER ZONE: Security Screening Lobby floor (x in [-1.4 .. +7.0], z in [-7.4 .. +7.4])
  addBox(g,  8.4, floorThickness, 14.8,  2.8, 0, 0, lobbyFloorMat);
  g.userData.playerFloorOffsetY = floorThickness;
  // Cyan illuminated security zone strips in the lobby
  addBox(g, 7.6, 0.02, 0.12, 2.8, 0.10,  5.6, cyanGlowMat);
  addBox(g, 7.6, 0.02, 0.12, 2.8, 0.10, -5.6, cyanGlowMat);

  // =========================================================================
  // 2. OUTER REINFORCED CONCRETE WALLS & HEAVY VAULT PARTITION WALL (x = -1.4)
  // =========================================================================
  const WH = 4.6;
  // North Back Wall (z = -7.5): solid along Vault (-14.4..+0.8), opening at x = +2.8 for Secret Tunnel, solid (+4.8..+7.2)
  addBox(g, 15.2, WH, 0.65, -6.8, 0, -7.5, wallMat);
  addBox(g,  2.6, WH, 0.65,  6.0, 0, -7.5, wallMat);
  addBox(g,  4.0, 1.25, 0.65, 2.8, WH - 1.25, -7.5, wallMat);
  // West Vault Wall (x = -14.4)
  addBox(g, 0.65, WH, 15.4, -14.4, 0, 0, wallMat);
  // Low South Cutaway Curb (z = +7.5) ending cleanly at x = +7.2
  addBox(g, 21.8, 0.55, 0.55, -3.6, 0, 7.5, wallTopMat);

  // --- HEAVY REINFORCED VAULT BULKHEAD PARTITION (x = -1.4) WITH TRUE CIRCULAR CUTOUT (ZERO 4-CORNER GAPS!) ---
  const bulkheadX = -1.4, bulkheadDepth = 0.85, bulkheadHalfSpan = 7.5;
  const doorwayY = 2.08, frameRadius = 2.04, frameTube = 0.20;
  {
    const wallShape = new T.Shape();
    wallShape.moveTo(-bulkheadHalfSpan, 0);
    wallShape.lineTo( bulkheadHalfSpan, 0);
    wallShape.lineTo( bulkheadHalfSpan, WH);
    wallShape.lineTo(-bulkheadHalfSpan, WH);
    wallShape.closePath();

    const circHole = new T.Path();
    circHole.absarc(0, doorwayY, 2.02, 0, Math.PI * 2, true);
    wallShape.holes.push(circHole);

    const wallGeo = new T.ExtrudeGeometry(wallShape, { depth: bulkheadDepth, bevelEnabled: false, curveSegments: 36 });
    wallGeo.rotateY(Math.PI / 2); // shapeX -> -worldZ, shapeY -> +worldY, extrudeZ -> +worldX
    wallGeo.translate(bulkheadX - bulkheadDepth / 2, 0, 0);
    const bulkheadMesh = new T.Mesh(wallGeo, concreteMat);
    bulkheadMesh.castShadow = bulkheadMesh.receiveShadow = true;
    g.add(bulkheadMesh);
  }
  // Heavy brushed-steel circular door ring frame embedded cleanly into the circular concrete cutout
  const doorFrameRing = new T.Mesh(new T.TorusGeometry(frameRadius, frameTube, 14, 40), steelMat);
  doorFrameRing.rotation.y = Math.PI / 2;
  doorFrameRing.position.set(bulkheadX, doorwayY, 0);
  g.add(doorFrameRing);

  // =========================================================================
  // 3. RIGHT SIDE (+X): CLEAN PROTRUDING STAIRWELL SHAFT (NO DEAD SIDE SPACES!) + LANDING + 2 TRUE ESCALATORS + WALL-WASH DAYLIGHT
  // =========================================================================
  const stairGroup = new T.Group();
  // Dedicated protruding stairwell bedrock & floor slab (x in [+7.0 .. +14.8], z in [-3.4 .. +3.4])
  addBox(stairGroup, 8.0, 0.75, 7.0, 10.9, -0.75, 0, earthMat);
  addBox(stairGroup, 7.8, 0.10, 6.2, 10.9,  0.00, 0, lobbyFloorMat);

  // Baked warm daylight wall-wash texture on the North stairwell concrete wall (giả ánh sáng nắng chiếu xuống hắt vào tường!)
  const washCv = document.createElement('canvas');
  washCv.width = 512; washCv.height = 256;
  const wCtx = washCv.getContext('2d');
  wCtx.fillStyle = '#475463';
  wCtx.fillRect(0, 0, 512, 256);
  // Soft diagonal sunlit beam washing from upper-right (surface opening) down-left across the stairwell wall!
  const wGrad = wCtx.createLinearGradient(512, 0, 90, 240);
  wGrad.addColorStop(0.0, 'rgba(255, 249, 224, 0.88)');
  wGrad.addColorStop(0.32, 'rgba(255, 238, 192, 0.52)');
  wGrad.addColorStop(0.68, 'rgba(255, 226, 168, 0.16)');
  wGrad.addColorStop(1.0, 'rgba(71, 84, 99, 0.0)');
  wCtx.fillStyle = wGrad;
  wCtx.beginPath();
  wCtx.moveTo(310, 0);
  wCtx.lineTo(512, 0);
  wCtx.lineTo(512, 256);
  wCtx.lineTo(110, 256);
  wCtx.closePath();
  wCtx.fill();
  const wallWashTex = new T.CanvasTexture(washCv);
  wallWashTex.colorSpace = T.SRGBColorSpace;
  const sunlitWallMat = new T.MeshStandardMaterial({ map: wallWashTex, roughness: 0.80 });

  // North stairwell concrete wall (with realistic diagonal daylight wash!) & low South cutaway curb
  const northStairWall = addBox(stairGroup, 7.8, WH, 0.36, 10.9, 0.10, -3.12, wallMat);
  const northWashFace = new T.Mesh(new T.PlaneGeometry(7.6, WH - 0.1), sunlitWallMat);
  northWashFace.position.set(10.9, WH / 2 + 0.05, -2.93);
  stairGroup.add(northWashFace);
  // Low South cutaway wall along the stairs so camera sees both escalators & center steps clearly
  addBox(stairGroup, 7.8, 0.62, 0.36, 10.9, 0.10,  3.12, wallTopMat);

  // Subtle sunlit floor reflection patch on the flat landing vestibule (x = +7.0 .. +8.8)
  const floorWashCv = document.createElement('canvas');
  floorWashCv.width = 256; floorWashCv.height = 256;
  const fCtx = floorWashCv.getContext('2d');
  const fGrad = fCtx.createLinearGradient(256, 128, 0, 128);
  fGrad.addColorStop(0.0, 'rgba(255, 244, 210, 0.36)');
  fGrad.addColorStop(0.65, 'rgba(255, 236, 185, 0.14)');
  fGrad.addColorStop(1.0, 'rgba(255, 236, 185, 0.0)');
  fCtx.fillStyle = fGrad;
  fCtx.fillRect(0, 0, 256, 256);
  const floorWashTex = new T.CanvasTexture(floorWashCv);
  floorWashTex.colorSpace = T.SRGBColorSpace;
  const floorWashPlane = new T.Mesh(
    new T.PlaneGeometry(2.6, 5.6),
    new T.MeshBasicMaterial({ map: floorWashTex, transparent: true, blending: T.AdditiveBlending, depthWrite: false })
  );
  floorWashPlane.rotation.x = -Math.PI / 2;
  floorWashPlane.position.set(8.4, 0.12, 0);
  stairGroup.add(floorWashPlane);

  // --- STAIRWELL SHIFTED RIGHT (+X): 1.8m flat landing vestibule (x = 7.0..8.8) BEFORE the stairs! ---
  const xTop = 14.3, xBot = 9.0;
  const xMid = (xTop + xBot) * 0.5;
  const runX = xTop - xBot; // 5.3m run
  const yTopS = 3.65, yBotS = 0.10;
  const yMidS = (yTopS + yBotS) * 0.5;
  const dropYS = yTopS - yBotS;
  const sAngle = Math.atan2(dropYS, runX);
  const sLen = Math.hypot(dropYS, runX);

  // --- A. CENTER STONE STAIRCASE (2.10m wide, alternating light concrete steps + center steel rail) ---
  const stCount = 10;
  for (let i = 0; i < stCount; i++) {
    const t = i / (stCount - 1);
    const sx = xTop - t * runX;
    const sy = yTopS - t * dropYS;
    addBox(stairGroup, 0.56, 0.24, 2.10, sx, sy, 0, i % 2 === 0 ? concreteMat : wallTopMat);
    if (i % 2 === 1) {
      addBox(stairGroup, 0.05, 0.028, 1.92, sx - 0.25, sy + 0.22, 0, warmGlowMat);
    }
  }
  const centerStairRail = new T.Mesh(new T.BoxGeometry(sLen, 0.06, 0.06), steelMat);
  centerStairRail.position.set(xMid, yMidS + 0.85, 0);
  centerStairRail.rotation.z = sAngle;
  stairGroup.add(centerStairRail);
  for (const [px, py] of [[xTop, yTopS], [xMid, yMidS], [xBot, yBotS]]) {
    addBox(stairGroup, 0.05, 0.78, 0.05, px, py + 0.12, 0, steelMat);
  }

  // --- B. TWO UNMISTAKABLE METALLIC METRO ESCALATORS (Left z = -2.02 DOWN, Right z = +2.02 UP) ---
  const escTreadMat = new T.MeshStandardMaterial({ color: 0x3b4552, metalness: 0.78, roughness: 0.34 });
  const escYellowMat = new T.MeshStandardMaterial({ color: 0xfacc15, emissive: 0xeab308, emissiveIntensity: 0.55, roughness: 0.4 });
  for (const [cz, isUp] of [[-2.02, false], [2.02, true]]) {
    // Heavy stainless steel escalator side-truss & machinery housing
    const truss = new T.Mesh(new T.BoxGeometry(sLen + 0.25, 0.38, 1.46), steelMat);
    truss.position.set(xMid, yMidS - 0.10, cz);
    truss.rotation.z = sAngle;
    stairGroup.add(truss);

    // 14 Dark ribbed metallic escalator steps with bright yellow safety comb borders on EVERY step!
    const eSteps = 14;
    for (let i = 0; i < eSteps; i++) {
      const t = i / (eSteps - 1);
      const sx = xTop - t * runX;
      const sy = yTopS - t * dropYS;
      addBox(stairGroup, 0.42, 0.18, 1.08, sx, sy + 0.04, cz, escTreadMat);
      // Yellow escalator safety line along front edge & both side cheeks of each moving step
      addBox(stairGroup, 0.05, 0.025, 1.06, sx - 0.19, sy + 0.215, cz, escYellowMat);
      addBox(stairGroup, 0.38, 0.025, 0.05, sx, sy + 0.215, cz - 0.50, escYellowMat);
      addBox(stairGroup, 0.38, 0.025, 0.05, sx, sy + 0.215, cz + 0.50, escYellowMat);
    }

    // Stainless steel bottom landing comb plate (x = 8.45..9.0) + illuminated UP/DOWN direction indicator
    addBox(stairGroup, 0.65, 0.04, 1.44, xBot - 0.32, 0.10, cz, steelMat);
    addBox(stairGroup, 0.24, 0.045, 0.60, xBot - 0.48, 0.11, cz, isUp ? greenGlowMat : warmGlowMat);

    // Brushed-steel skirt + glass balustrade + AN PHIM Orange moving handrail + iconic curved bottom newel loop!
    for (const bs of [-1, 1]) {
      const bz = cz + bs * 0.66;
      const skirt = new T.Mesh(new T.BoxGeometry(sLen + 0.20, 0.28, 0.12), steelMat);
      skirt.position.set(xMid, yMidS + 0.26, bz);
      skirt.rotation.z = sAngle;
      stairGroup.add(skirt);
      const bal = new T.Mesh(new T.BoxGeometry(sLen, 0.76, 0.05), glassMat);
      bal.position.set(xMid, yMidS + 0.74, bz);
      bal.rotation.z = sAngle;
      stairGroup.add(bal);
      const rail = new T.Mesh(new T.BoxGeometry(sLen + 0.18, 0.09, 0.12), orangeMat);
      rail.position.set(xMid, yMidS + 1.12, bz);
      rail.rotation.z = sAngle;
      stairGroup.add(rail);
      // Horizontal bottom landing balustrade + curved escalator handrail newel return loop!
      addBox(stairGroup, 0.55, 0.64, 0.12, xBot - 0.28, 0.10, bz, steelMat);
      addBox(stairGroup, 0.52, 0.09, 0.12, xBot - 0.26, 0.96, bz, orangeMat);
      const botNewel = new T.Mesh(new T.TorusGeometry(0.28, 0.048, 8, 14, Math.PI), orangeMat);
      botNewel.rotation.z = Math.PI / 2;
      botNewel.position.set(xBot - 0.52, 0.72, bz);
      stairGroup.add(botNewel);
    }
  }

  // --- C. EXTERIOR-MATCHED 4-PANEL LOCKED SECURITY GLASS DOOR WALL AT x = +7.0 (Separating Landing from Security Lobby) ---
  const entryWall = new T.Group();
  const entryGlassMat = new T.MeshStandardMaterial({
    color: 0x26899b,
    roughness: 0.12,
    metalness: 0.35,
    transparent: true,
    opacity: 0.64,
    depthWrite: false
  });
  // Solid concrete flanking walls outside the 5.7m stairwell opening (|z| > 2.9)
  addBox(entryWall, 0.42, WH, 4.5, 7.0, 0.10, -5.20, wallMat);
  addBox(entryWall, 0.42, WH, 4.5, 7.0, 0.10,  5.20, wallMat);
  // Concrete header transom above the 4-panel glass door
  addBox(entryWall, 0.42, WH - 2.95, 6.0, 7.0, 3.05, 0, wallMat);
  // Heavy charcoal steel perimeter door frame (exact exterior 5.6m x 2.95m proportion!)
  addBox(entryWall, 0.18, 2.98, 5.76, 7.0, 0.10, 0, darkMetalMat);
  // 4 Teal security glass panels (2 fixed sidelights + 2 central double doors, exact exterior layout!)
  addBox(entryWall, 0.07, 2.74, 1.18, 7.0, 0.18, -2.02, entryGlassMat);
  addBox(entryWall, 0.07, 2.74, 1.24, 7.0, 0.18, -0.68, entryGlassMat);
  addBox(entryWall, 0.07, 2.74, 1.24, 7.0, 0.18,  0.68, entryGlassMat);
  addBox(entryWall, 0.07, 2.74, 1.18, 7.0, 0.18,  2.02, entryGlassMat);
  // 3 Vertical brushed-steel mullions (exact exterior z = -1.34, 0, +1.34)
  for (const mz of [-1.34, 0, 1.34]) {
    addBox(entryWall, 0.20, 2.86, 0.10, 7.0, 0.14, mz, steelMat);
  }
  // Exact exterior AN PHIM Orange biometric lock block + glowing green LED on BOTH faces of the glass door
  addBox(entryWall, 0.28, 0.34, 0.44, 7.0, 1.38, 0, orangeMat);
  for (const fx of [6.84, 7.16]) {
    const entryLed = new T.Mesh(new T.SphereGeometry(0.08, 10, 10), greenGlowMat);
    entryLed.position.set(fx, 1.66, 0.40);
    entryWall.add(entryLed);
  }
  stairGroup.add(entryWall);

  g.add(stairGroup);

  // =========================================================================
  // 4. CENTER (x in [-1.0 .. +7.0]): SCI-FI SECURITY COMMAND & SCREENING BAY (Inspired by Reference Photo!)
  // =========================================================================
  // --- A. Perforated Hex-Mesh Sci-Fi Wall Texture + Dark Crimson/Orange Structural Framing ---
  const hexCv = document.createElement('canvas');
  hexCv.width = 256; hexCv.height = 256;
  const hCtx = hexCv.getContext('2d');
  hCtx.fillStyle = '#242c36';
  hCtx.fillRect(0, 0, 256, 256);
  // Subtle X-brace behind the perforated mesh (like reference photo!)
  hCtx.strokeStyle = '#3d1c1c';
  hCtx.lineWidth = 18;
  hCtx.beginPath();
  hCtx.moveTo(0, 0); hCtx.lineTo(256, 256);
  hCtx.moveTo(256, 0); hCtx.lineTo(0, 256);
  hCtx.stroke();
  // Crisp perforated dark metallic hex-dot grid
  hCtx.fillStyle = '#11161d';
  for (let y = 6; y < 256; y += 14) {
    const xOff = (Math.floor(y / 14) % 2) * 7;
    for (let x = 4; x < 256; x += 14) {
      hCtx.beginPath();
      hCtx.arc(x + xOff, y, 4.2, 0, Math.PI * 2);
      hCtx.fill();
    }
  }
  const hexWallTex = new T.CanvasTexture(hexCv);
  hexWallTex.wrapS = hexWallTex.wrapT = T.RepeatWrapping;
  hexWallTex.repeat.set(2.5, 2.0);
  hexWallTex.colorSpace = T.SRGBColorSpace;
  const scifiMeshMat = new T.MeshStandardMaterial({ map: hexWallTex, roughness: 0.48, metalness: 0.65 });
  const scifiFrameMat = new T.MeshStandardMaterial({ color: 0x6b2620, roughness: 0.46, metalness: 0.45 });
  const shieldGlowMat = new T.MeshStandardMaterial({ color: 0xff8c24, emissive: 0xff6a00, emissiveIntensity: 2.2, roughness: 0.25 });

  // Sci-Fi Hex-Mesh Wall Panels & Dark Crimson Structural Framing on Lobby-side of Vault Bulkhead (x = -0.94)
  for (const pz of [-4.8, 4.8]) {
    addBox(g, 0.08, WH - 0.25, 4.4, -0.94, 0.12, pz, scifiMeshMat);
    // Horizontal & vertical structural sci-fi rib frames
    addBox(g, 0.14, 0.18, 4.5, -0.92, 2.25, pz, scifiFrameMat);
    addBox(g, 0.14, WH - 0.2, 0.18, -0.92, 0.10, pz - 2.22, scifiFrameMat);
    addBox(g, 0.14, WH - 0.2, 0.18, -0.92, 0.10, pz + 2.22, scifiFrameMat);
  }
  // Sci-Fi Hex-Mesh Panels on North Lobby Wall flanking the Secret Tunnel (z = -7.14)
  addBox(g, 1.9, WH - 0.25, 0.08, -0.05, 0.12, -7.14, scifiMeshMat);
  addBox(g, 1.9, WH - 0.25, 0.08,  5.75, 0.12, -7.14, scifiMeshMat);

  // --- B. Procedural Glowing Cyan Sci-Fi Tactical CCTV Monitor Texture ---
  const makeScifiScreenMat = (mode) => {
    const cv = document.createElement('canvas');
    cv.width = 256; cv.height = 128;
    const ctx = cv.getContext('2d');
    ctx.fillStyle = '#082c38';
    ctx.fillRect(0, 0, 256, 128);
    // Subtle scanlines
    ctx.fillStyle = 'rgba(34,211,238,0.10)';
    for (let y = 0; y < 128; y += 6) ctx.fillRect(0, y, 256, 2);
    ctx.strokeStyle = '#38e8ff';
    ctx.lineWidth = 3;
    ctx.strokeRect(6, 6, 244, 116);
    if (mode === 0) {
      // Tactical schematic grid & radar sweep
      ctx.beginPath();
      ctx.arc(128, 64, 38, 0, Math.PI * 2);
      ctx.moveTo(80, 64); ctx.lineTo(176, 64);
      ctx.moveTo(128, 18); ctx.lineTo(128, 110);
      ctx.stroke();
    } else if (mode === 1) {
      // Geometric cyber emblem (like reference photo!)
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.moveTo(92, 36); ctx.lineTo(148, 36); ctx.lineTo(166, 64);
      ctx.lineTo(148, 92); ctx.lineTo(92, 92); ctx.closePath();
      ctx.stroke();
    } else {
      // Security waveform & data bars
      for (let i = 0; i < 10; i++) {
        const bh = 24 + ((i * 29) % 68);
        ctx.fillStyle = '#22d3ee';
        ctx.fillRect(24 + i * 21, 108 - bh, 12, bh);
      }
    }
    const tex = new T.CanvasTexture(cv);
    tex.colorSpace = T.SRGBColorSpace;
    return new T.MeshBasicMaterial({ map: tex, toneMapped: false });
  };

  // --- C. 2x2 Wall-Mounted Sci-Fi Tactical Monitor Matrix + Long Security Command Console (x = -0.82, z = +3.3..+6.4) ---
  const screenMats = [makeScifiScreenMat(0), makeScifiScreenMat(1), makeScifiScreenMat(2), makeScifiScreenMat(1)];
  // Horizontal steel mounting rails on wall
  addBox(g, 0.08, 0.14, 3.6, -0.86, 2.35, 4.85, steelMat);
  addBox(g, 0.08, 0.14, 3.6, -0.86, 3.45, 4.85, steelMat);
  // 4 Glowing Cyan Holographic Tactical Screens (2 rows x 2 columns)
  let sIdx = 0;
  for (const sy of [2.42, 3.52]) {
    for (const sz of [3.95, 5.75]) {
      addBox(g, 0.08, 0.88, 1.56, -0.80, sy - 0.44, sz, darkMetalMat);
      const scr = new T.Mesh(new T.PlaneGeometry(1.44, 0.78), screenMats[sIdx++]);
      scr.rotation.y = Math.PI / 2;
      scr.position.set(-0.75, sy, sz);
      g.add(scr);
    }
  }
  // Long Sci-Fi Security Command Console Desk (x = -0.15, z = +4.85) + 2 Desktop Terminals + Swivel Chair
  addBox(g, 1.15, 0.08, 3.8, -0.15, 0.96, 4.85, steelMat);
  for (const lz of [3.15, 4.85, 6.55]) addBox(g, 0.08, 0.96, 0.08, 0.35, 0.10, lz, darkMetalMat);
  for (const dz of [4.05, 5.65]) {
    addBox(g, 0.08, 0.46, 0.76, -0.45, 1.06, dz, darkMetalMat);
    const dScr = new T.Mesh(new T.PlaneGeometry(0.68, 0.38), screenMats[1]);
    dScr.rotation.y = Math.PI / 2;
    dScr.position.set(-0.40, 1.29, dz);
    g.add(dScr);
    // Glowing cyan keyboard pad
    addBox(g, 0.24, 0.03, 0.48, 0.05, 1.04, dz, cyanGlowMat);
  }
  // Ergonomic Dark Swivel Security Chair at the console
  addBox(g, 0.56, 0.10, 0.56, 0.95, 0.54, 4.35, darkMetalMat);
  addBox(g, 0.12, 0.82, 0.52, 1.18, 0.62, 4.35, darkMetalMat);
  addBox(g, 0.10, 0.44, 0.10, 0.95, 0.10, 4.35, steelMat);

  // --- D. Glowing Orange Sci-Fi Energy Riot Shield leaning near the North Bulkhead (exact detail from photo!) ---
  const shieldG = new T.Group();
  shieldG.position.set(-0.68, 0.95, -5.2);
  shieldG.rotation.z = -0.16;
  addBox(shieldG, 0.10, 1.55, 0.86, 0, -0.77, 0, darkMetalMat);
  addBox(shieldG, 0.12, 1.38, 0.72, 0.02, -0.69, 0, shieldGlowMat);
  addBox(shieldG, 0.15, 0.08, 0.64, 0.03, -0.04, 0, darkMetalMat);
  addBox(shieldG, 0.15, 1.20, 0.08, 0.03, -0.60, 0, darkMetalMat);
  g.add(shieldG);

  // --- E. Open Illuminated Tactical Security Locker on North-East Corner (x = +5.75, z = -6.55) ---
  addBox(g, 1.65, 2.35, 0.78, 5.75, 0.10, -6.65, darkMetalMat);
  addBox(g, 1.48, 0.06, 0.58, 5.75, 2.32, -6.55, whiteLedMat); // bright interior overhead LED strip!
  // Open locker door swinging outward on left hinge
  addBox(g, 0.08, 2.28, 0.85, 4.92, 0.12, -5.85, titaniumMat);
  // Tactical vertical gear silhouettes inside the illuminated locker
  for (const gx of [5.35, 5.75, 6.15]) {
    addBox(g, 0.08, 1.45, 0.12, gx, 0.25, -6.65, steelMat);
    addBox(g, 0.10, 0.26, 0.14, gx, 0.52, -6.62, orangeMat);
  }

  // --- F. 2 Sci-Fi Laser-Grid Biometric Scanner Arches (x = +4.4, z = -1.6 & +1.6) & X-Ray Conveyor ---
  const laserCurtainMat = new T.MeshBasicMaterial({
    color: 0x22d3ee,
    transparent: true,
    opacity: 0.18,
    blending: T.AdditiveBlending,
    depthWrite: false,
    side: T.DoubleSide
  });
  for (const az of [-1.6, 1.6]) {
    addBox(g, 0.58, 2.72, 0.26, 4.4, 0.10, az - 0.88, darkMetalMat);
    addBox(g, 0.58, 2.72, 0.26, 4.4, 0.10, az + 0.88, darkMetalMat);
    addBox(g, 0.66, 0.34, 2.04, 4.4, 2.76, az, darkMetalMat);
    addBox(g, 0.07, 2.40, 0.07, 4.4, 0.22, az - 0.72, cyanGlowMat);
    addBox(g, 0.07, 2.40, 0.07, 4.4, 0.22, az + 0.72, cyanGlowMat);
    addBox(g, 0.14, 0.10, 1.25, 4.4, 2.92, az, greenGlowMat);
    // Subtle sci-fi holographic cyan scanning curtain inside each arch
    const curtain = new T.Mesh(new T.PlaneGeometry(1.48, 2.45), laserCurtainMat);
    curtain.rotation.y = Math.PI / 2;
    curtain.position.set(4.4, 1.42, az);
    g.add(curtain);
  }
  // Sleek X-Ray Baggage Conveyor Scanner (x = +4.4, z = +4.6)
  addBox(g, 3.0, 0.72, 1.15, 4.4, 0.10, 4.6, darkMetalMat);
  addBox(g, 1.3, 1.05, 1.25, 4.4, 0.82, 4.6, steelMat);
  addBox(g, 1.36, 0.08, 1.28, 4.4, 1.85, 4.6, orangeMat);
  // Glowing Cyan Floor Pathway Guiding from Glass Door -> Scanners -> Bank Vault Door
  addBox(g, 6.2, 0.02, 0.10, 2.6, 0.10,  0.0, cyanGlowMat);
  // Biometric Password Keypad Pedestal right next to the Vault Door (x = -0.45, z = +2.55)
  addBox(g, 0.42, 1.35, 0.42, -0.45, 0.10, 2.55, darkMetalMat);
  addBox(g, 0.08, 0.42, 0.34, -0.22, 1.05, 2.55, lockStatusMat);

  // =========================================================================
  // 5. TOP / NORTH OF LOBBY (x = +2.8, z = -7.5 .. -17.5): SECRET TUNNEL & BRUSHED-STEEL BANK ELEVATOR
  // =========================================================================
  const tunnelG = new T.Group();
  tunnelG.position.set(2.8, 0, -7.5);
  addBox(tunnelG, 3.6, 0.12, 10.2, 0, 0, -5.1, tunnelFloorMat);
  addBox(tunnelG, 0.45, 3.2, 10.2, -1.95, 0, -5.1, wallMat);
  addBox(tunnelG, 0.45, 3.2, 10.2,  1.95, 0, -5.1, wallMat);
  for (let i = 0; i < 5; i++) {
    const tz = -1.1 - i * 2.05;
    const arch = new T.Mesh(new T.TorusGeometry(1.85, 0.16, 8, 16, Math.PI), wallTopMat);
    arch.position.set(0, 2.95, tz);
    tunnelG.add(arch);
    for (const side of [-1, 1]) {
      addBox(tunnelG, 0.10, 0.14, 0.72, side * 1.66, 2.25, tz, warmGlowMat);
      addBox(tunnelG, 0.10, 0.06, 0.88, side * 1.56, 0.12, tz, stripeMat);
    }
  }
  // --- SLEEK BRUSHED-STEEL BANK ELEVATOR AT THE END OF THE TUNNEL (z = -10.0) ---
  const elevDoorMat = new T.MeshStandardMaterial({ color: 0xb8c2ce, metalness: 0.86, roughness: 0.22 });
  // Heavy dark architectural elevator surround jamb & header
  addBox(tunnelG, 3.50, 3.25, 0.38, 0, 0.10, -10.15, darkMetalMat);
  addBox(tunnelG, 2.75, 2.72, 0.16, 0, 0.10, -9.96, titaniumMat);
  // Double sliding brushed-steel elevator doors with crisp dark center seam
  addBox(tunnelG, 1.18, 2.58, 0.10, -0.61, 0.12, -9.88, elevDoorMat);
  addBox(tunnelG, 1.18, 2.58, 0.10,  0.61, 0.12, -9.88, elevDoorMat);
  addBox(tunnelG, 0.05, 2.58, 0.12,  0.00, 0.12, -9.87, darkMetalMat);
  // Subtle horizontal brushed-steel kickplates at bottom of elevator doors
  addBox(tunnelG, 1.14, 0.18, 0.12, -0.61, 0.14, -9.86, steelMat);
  addBox(tunnelG, 1.14, 0.18, 0.12,  0.61, 0.14, -9.86, steelMat);
  // Minimalist digital floor indicator panel above elevator doors ("▲ 1F" sleek amber LED dot-matrix)
  const indCv = document.createElement('canvas');
  indCv.width = 256; indCv.height = 64;
  const iCtx = indCv.getContext('2d');
  iCtx.fillStyle = '#090d12';
  iCtx.fillRect(0, 0, 256, 64);
  iCtx.fillStyle = '#fbbf24';
  iCtx.font = 'bold 38px monospace';
  iCtx.textAlign = 'center';
  iCtx.textBaseline = 'middle';
  iCtx.fillText('▲  1F', 128, 34);
  const indTex = new T.CanvasTexture(indCv);
  indTex.colorSpace = T.SRGBColorSpace;
  addBox(tunnelG, 1.05, 0.30, 0.10, 0, 2.86, -9.92, darkMetalMat);
  const indFace = new T.Mesh(new T.PlaneGeometry(0.92, 0.23), new T.MeshBasicMaterial({ map: indTex, toneMapped: false }));
  indFace.position.set(0, 3.01, -9.86);
  tunnelG.add(indFace);
  // Stainless elevator call-button plate on right jamb with glowing amber UP button
  addBox(tunnelG, 0.22, 0.44, 0.08, 1.48, 1.25, -9.94, steelMat);
  const callBtn = new T.Mesh(new T.CylinderGeometry(0.045, 0.045, 0.05, 12), warmGlowMat);
  callBtn.rotation.x = Math.PI / 2;
  callBtn.position.set(1.48, 1.47, -9.89);
  tunnelG.add(callBtn);
  g.add(tunnelG);

  // =========================================================================
  // 6. GIANT CIRCULAR TITANIUM BANK VAULT DOOR (Hinged at x = -1.4, z = -2.05, animates OPEN on Password!)
  // =========================================================================
  const doorPivot = new T.Group();
  doorPivot.position.set(-1.15, doorwayY, -2.05);
  // Heavy hinge arm + multi-tier titanium circular vault door (centered at local z = +2.05)
  const doorSlab = new T.Mesh(new T.CylinderGeometry(1.92, 1.92, 0.46, 36), titaniumMat);
  doorSlab.rotation.z = Math.PI / 2;
  doorSlab.position.set(0, 0, 2.05);
  doorSlab.castShadow = true;
  doorPivot.add(doorSlab);
  // Inner mechanical gear ring + 16 radial steel locking bolts (inspired by reference photo)
  const innerRing = new T.Mesh(new T.TorusGeometry(1.38, 0.12, 10, 28), steelMat);
  innerRing.rotation.y = Math.PI / 2;
  innerRing.position.set(0.24, 0, 2.05);
  doorPivot.add(innerRing);
  const lockRing = new T.Mesh(new T.TorusGeometry(0.76, 0.085, 10, 24), lockStatusMat);
  lockRing.rotation.y = Math.PI / 2;
  lockRing.position.set(0.28, 0, 2.05);
  doorPivot.add(lockRing);
  const hubWheel = new T.Mesh(new T.TorusGeometry(0.42, 0.06, 8, 18), orangeMat);
  hubWheel.rotation.y = Math.PI / 2;
  hubWheel.position.set(0.32, 0, 2.05);
  doorPivot.add(hubWheel);
  for (let i = 0; i < 16; i++) {
    const ang = (i / 16) * Math.PI * 2;
    const bolt = new T.Mesh(new T.CylinderGeometry(0.065, 0.065, 0.34, 8), steelMat);
    bolt.position.set(0.08, Math.sin(ang) * 1.88, 2.05 + Math.cos(ang) * 1.88);
    bolt.rotation.x = ang;
    doorPivot.add(bolt);
  }
  g.add(doorPivot);

  // =========================================================================
  // 7. LEFT SIDE (x in [-14.2 .. -1.8]): AAA LUXURY BANK VAULT (HD 24K GOLD INGOTS & HD $100 CASH BUNDLES!)
  // =========================================================================
  const vaultContents = new T.Group();
  const texLoader = new T.TextureLoader();

  // --- A. HD Studio Texture 24K Swiss Gold Bullion Bar ("FINE GOLD 999.9 1000g") + Beveled Prism ---
  const goldTopTex = texLoader.load('./textures/gold_bar_top.jpg?v=1', () => window.requestRender?.());
  goldTopTex.colorSpace = T.SRGBColorSpace;
  goldTopTex.anisotropy = 8;

  const luxuryGoldSideMat = new T.MeshStandardMaterial({
    color: 0xdca52a,
    emissive: 0x3b2400,
    emissiveIntensity: 0.22,
    metalness: 0.62,
    roughness: 0.22
  });
  const luxuryGoldTopMat = new T.MeshStandardMaterial({
    map: goldTopTex,
    bumpMap: goldTopTex,
    bumpScale: 0.014,
    color: 0xffe48a,
    emissive: 0x2a1800,
    emissiveIntensity: 0.16,
    metalness: 0.55,
    roughness: 0.20
  });
  // Build beveled trapezoidal gold ingot (authentic Swiss bullion prism!)
  const ingotShape = new T.Shape();
  ingotShape.moveTo(-0.17, 0);
  ingotShape.lineTo( 0.17, 0);
  ingotShape.lineTo( 0.125, 0.16);
  ingotShape.lineTo(-0.125, 0.16);
  ingotShape.closePath();
  const goldIngotGeo = new T.ExtrudeGeometry(ingotShape, {
    depth: 0.64,
    bevelEnabled: true,
    bevelThickness: 0.024,
    bevelSize: 0.020,
    bevelSegments: 2
  });
  goldIngotGeo.translate(0, 0, -0.32);
  const goldStampGeo = new T.PlaneGeometry(0.25, 0.62);
  goldStampGeo.rotateX(-Math.PI / 2);

  const addGoldIngot = (parent, x, y, z, rotY = 0, scale = 1.0) => {
    const ig = new T.Group();
    ig.position.set(x, y, z);
    ig.rotation.y = rotY;
    if (scale !== 1) ig.scale.setScalar(scale);
    const body = new T.Mesh(goldIngotGeo, luxuryGoldSideMat);
    body.castShadow = body.receiveShadow = true;
    ig.add(body);
    // Crisp stamped "FINE GOLD 999.9 1000g" top plate flush with the beveled crown
    const topPlate = new T.Mesh(goldStampGeo, luxuryGoldTopMat);
    topPlate.position.y = 0.186;
    ig.add(topPlate);
    parent.add(ig);
    return ig;
  };

  // --- B. HD Photoreal $100 Banknote Cash Bundle (HD Engraved Top + High-Contrast Paper Stack Sides + $10,000 Band!) ---
  const billTopTex = texLoader.load('./textures/cash_bill_top.jpg?v=1', () => window.requestRender?.());
  billTopTex.colorSpace = T.SRGBColorSpace;
  billTopTex.anisotropy = 8;

  const billSideCv = document.createElement('canvas');
  billSideCv.width = 256; billSideCv.height = 128;
  const bsCtx = billSideCv.getContext('2d');
  bsCtx.fillStyle = '#c9d1be';
  bsCtx.fillRect(0, 0, 256, 128);
  // Crisp individual stacked banknote paper layers
  for (let y = 0; y < 128; y += 6) {
    bsCtx.fillStyle = (y % 12 === 0) ? '#4b6350' : '#8ea18e';
    bsCtx.fillRect(0, y, 256, 2);
  }
  // Matching golden-tan $10,000 currency belly-band wrapping down both sides
  bsCtx.fillStyle = '#e5d4ad';
  bsCtx.fillRect(102, 0, 52, 128);
  bsCtx.fillStyle = '#b4822c';
  bsCtx.fillRect(102, 0, 8, 128);
  bsCtx.fillRect(146, 0, 8, 128);
  const billSideTex = new T.CanvasTexture(billSideCv);
  billSideTex.colorSpace = T.SRGBColorSpace;
  billSideTex.anisotropy = 8;

  const cashTopMat = new T.MeshStandardMaterial({ map: billTopTex, color: 0xe6ece2, roughness: 0.72, metalness: 0.04 });
  const cashSideMat = new T.MeshStandardMaterial({ map: billSideTex, color: 0xdbe2d5, roughness: 0.78, metalness: 0.02 });
  const cashBundleGeo = new T.BoxGeometry(0.58, 0.14, 0.32);
  const cashBundleMats = [cashSideMat, cashSideMat, cashTopMat, cashTopMat, cashSideMat, cashSideMat];

  const addCashBundle = (parent, x, y, z, rotY = 0) => {
    const m = new T.Mesh(cashBundleGeo, cashBundleMats);
    m.position.set(x, y + 0.07, z);
    m.rotation.y = rotY;
    m.castShadow = m.receiveShadow = true;
    parent.add(m);
    return m;
  };

  // Floor-to-ceiling Brushed-Steel Safe Deposit Box Walls on North (-Z) & West (-X)
  addBox(vaultContents, 12.2, WH - 0.15, 0.42, -7.8, 0.10, -7.02, lockerWallMat);
  addBox(vaultContents, 0.42, WH - 0.15, 14.0, -13.9, 0.10, 0.0, lockerWallMat);
  // 3 Physical pulled-open steel safe-deposit drawers on the West wall with gleaming gold bars inside
  for (const [dz, dy] of [[-2.4, 1.35], [1.2, 1.75], [3.6, 0.95]]) {
    addBox(vaultContents, 0.85, 0.46, 0.95, -13.35, dy, dz, steelMat);
    addGoldIngot(vaultContents, -13.30, dy + 0.22, dz - 0.16, Math.PI / 2, 0.85);
    addGoldIngot(vaultContents, -13.30, dy + 0.22, dz + 0.16, Math.PI / 2, 0.85);
  }

  // Central Stainless-Steel Inspection Table piled with Beveled 24K Gold Pyramid & Printed Banknote Stacks (x = -7.8, z = -0.2)
  const tbl = new T.Group();
  tbl.position.set(-7.8, 0.10, -0.2);
  addBox(tbl, 4.1, 0.10, 2.2, 0, 1.15, 0, steelMat);
  addBox(tbl, 3.9, 0.08, 2.0, 0, 0.38, 0, steelMat);
  for (const lx of [-1.90, 1.90]) for (const lz of [-0.98, 0.98]) addBox(tbl, 0.10, 1.18, 0.10, lx, 0, lz, steelMat);
  // 3-Tier Gleaming 24K Gold Bullion Pyramid on back-left of tabletop
  for (let row = 0; row < 3; row++) {
    for (let b = -2 + row; b <= 2 - row; b++) {
      addGoldIngot(tbl, -0.55 + b * 0.42, 1.25 + row * 0.18, -0.45, 0, 1.0);
    }
  }
  // Extra loose diagonal gold ingots on right side of table (natural heist-vault look)
  addGoldIngot(tbl, 1.15, 1.25, -0.45, 0.25, 1.0);
  addGoldIngot(tbl, 1.48, 1.25, -0.30, -0.15, 1.0);
  addGoldIngot(tbl, 1.32, 1.43, -0.38, 0.08, 1.0);
  // Neat double-stacked printed banknote bundles on front of tabletop & lower shelf!
  for (let c = -2; c <= 2; c++) {
    addCashBundle(tbl, c * 0.68, 1.25, 0.56, 0.04 * c);
    addCashBundle(tbl, c * 0.68, 1.39, 0.56, -0.05 * c);
    if (Math.abs(c) <= 1) addCashBundle(tbl, c * 0.68, 1.53, 0.56, 0.08 * c);
    // Lower shelf: alternating gold ingots & cash stacks
    addCashBundle(tbl, c * 0.68, 0.46, 0.48, 0);
    addCashBundle(tbl, c * 0.68, 0.60, 0.48, 0.06);
    addGoldIngot(tbl, c * 0.48, 0.46, -0.45, 0, 0.95);
    addGoldIngot(tbl, c * 0.48, 0.63, -0.45, 0, 0.95);
  }
  vaultContents.add(tbl);

  // 3 Slatted Wooden Euro-Pallets stacked high with Gleaming Beveled 24K Gold Bullion Ingots + Blue Straps!
  for (const [px, pz, rotP] of [[-4.5, 4.1, 0], [-10.7, 4.0, 0.06], [-10.8, -4.2, -0.05]]) {
    const pal = new T.Group();
    pal.position.set(px, 0.10, pz);
    pal.rotation.y = rotP;
    // Realistic slatted wooden Euro-pallet (3 runner beams + 5 top deck planks)
    for (const rz of [-0.72, 0, 0.72]) addBox(pal, 2.35, 0.12, 0.18, 0, 0, rz, woodPalletMat);
    for (let s = -2; s <= 2; s++) addBox(pal, 2.40, 0.05, 0.28, 0, 0.12, s * 0.36, woodPalletMat);
    // 4 Tiers of gleaming beveled 24K Gold Bullion Ingots (2 rows deep x 5 wide)
    for (let ly = 0; ly < 4; ly++) {
      for (let bx = -2; bx <= 2; bx++) {
        addGoldIngot(pal, bx * 0.42, 0.17 + ly * 0.185, -0.38, 0, 1.0);
        addGoldIngot(pal, bx * 0.42, 0.17 + ly * 0.185,  0.38, 0, 1.0);
      }
    }
    // Blue security tension straps wrapped tightly around the gold bullion stacks
    addBox(pal, 0.08, 0.80, 1.56, -0.62, 0.16, 0, blueStrapMat);
    addBox(pal, 0.08, 0.80, 1.56,  0.62, 0.16, 0, blueStrapMat);
    vaultContents.add(pal);
  }

  // 2 Open Brushed-Steel Bullion & Cash Chests (with hinged steel lids propped open!)
  for (const [cx, cz, rotC] of [[-4.6, -4.0, 0.2], [-10.8, 0.1, -0.15]]) {
    const chest = new T.Group();
    chest.position.set(cx, 0.10, cz);
    chest.rotation.y = rotC;
    addBox(chest, 1.50, 0.95, 1.15, 0, 0, 0, steelMat);
    addBox(chest, 1.38, 0.18, 1.03, 0, 0.82, 0, darkMetalMat);
    // Hinged steel lid propped open 65° at the back
    const lidPivot = new T.Group();
    lidPivot.position.set(0, 0.96, -0.56);
    lidPivot.rotation.x = -1.12;
    addBox(lidPivot, 1.52, 0.09, 1.16, 0, 0, 0.58, steelMat);
    chest.add(lidPivot);
    // Overflowing printed banknote stacks + gold ingots inside the open chest
    for (let bx = -1; bx <= 1; bx++) {
      addCashBundle(chest, bx * 0.42, 0.95,  0.18, Math.PI / 2);
      addCashBundle(chest, bx * 0.42, 1.09,  0.18, Math.PI / 2);
      addGoldIngot(chest,  bx * 0.42, 0.95, -0.22, 0, 0.85);
    }
    vaultContents.add(chest);
  }

  // Linear White LED Ceiling Bars & 2 Dome CCTV Cameras inside Bank Vault
  for (const lz of [-3.4, 3.4]) {
    addBox(vaultContents, 9.6, 0.10, 0.22, -7.8, WH - 0.12, lz, whiteLedMat);
  }
  for (const cz of [-2.4, 2.4]) {
    const camDome = new T.Mesh(new T.SphereGeometry(0.24, 12, 10), darkMetalMat);
    camDome.position.set(-2.1, WH - 0.25, cz);
    vaultContents.add(camDome);
  }
  g.add(vaultContents);

  // Dark Security Privacy Veil covering the Left Bank Vault while LOCKED (zero cheap text banner!)
  const lockedVeilMat = new T.MeshStandardMaterial({
    color: 0x090e14,
    roughness: 0.9,
    transparent: true,
    opacity: 0.88,
    depthWrite: false
  });
  const lockedVeil = new T.Mesh(new T.BoxGeometry(12.6, WH + 0.1, 14.6), lockedVeilMat);
  lockedVeil.position.set(-7.9, WH / 2 + 0.1, 0);
  g.add(lockedVeil);

  // =========================================================================
  // 8. LIGHTING & REAL-TIME VAULT DOOR ANIMATION STATE
  // =========================================================================
  const lobbyLight = new T.PointLight(0xe0f2fe, 52, 26, 1.35);
  lobbyLight.position.set(3.2, 5.4, 0.5);
  g.add(lobbyLight);
  const stairLight = new T.PointLight(0xfff4d2, 110, 26, 1.2);
  stairLight.position.set(13.8, 5.6, 0);
  g.add(stairLight);
  const stairLandingGlow = new T.PointLight(0xffe8b8, 46, 16, 1.3);
  stairLandingGlow.position.set(8.6, 2.8, 0);
  g.add(stairLandingGlow);
  const tunnelLight = new T.PointLight(0xffb347, 36, 18, 1.35);
  tunnelLight.position.set(2.8, 3.0, -13.0);
  g.add(tunnelLight);
  const vaultLight1 = new T.PointLight(0xfff5dc, 4, 24, 1.3);
  vaultLight1.position.set(-7.8, 5.0, -1.5);
  g.add(vaultLight1);
  const vaultLight2 = new T.PointLight(0xffdf8e, 2, 18, 1.4);
  vaultLight2.position.set(-7.8, 4.2, 3.2);
  g.add(vaultLight2);

  let targetOpen = 0; // 0 = locked/closed, 1 = unlocked/open
  let curOpen = 0;
  let animRaf = 0;

  const playerRadius = 0.28;
  const wallHalfWidth = bulkheadDepth / 2 + playerRadius;
  const wallHalfSpan = bulkheadHalfSpan + playerRadius;
  // Clearance near the bottom of the round opening, allowing a step over the sill.
  const stepY = floorThickness + 0.4;
  const doorwayHalfSpan = Math.sqrt((frameRadius - frameTube) ** 2 - (doorwayY - stepY) ** 2) - playerRadius;
  g.userData.resolvePlayerStep = (x, z, nx, nz) => {
    const wallX = g.position.x + bulkheadX, centerZ = g.position.z;
    const minX = wallX - wallHalfWidth, maxX = wallX + wallHalfWidth;
    const minZ = centerZ - wallHalfSpan, maxZ = centerZ + wallHalfSpan;
    const gapMinZ = centerZ - doorwayHalfSpan, gapMaxZ = centerZ + doorwayHalfSpan;
    const doorOpen = targetOpen === 1 && curOpen === 1;
    // Clip each axis in turn so the player can slide along the wall and doorway jamb.
    if (z > minZ && z < maxZ && (!doorOpen || z < gapMinZ || z > gapMaxZ)) {
      nx = x < wallX ? Math.min(nx, minX) : Math.max(nx, maxX);
    }
    if (nx > minX && nx < maxX) {
      if (z <= minZ) nz = Math.min(nz, minZ);
      else if (z >= maxZ) nz = Math.max(nz, maxZ);
      else nz = T.MathUtils.clamp(nz, gapMinZ, gapMaxZ);
    }
    return [nx, nz];
  };

  const applyVaultOpenState = (v) => {
    // Swing giant circular titanium vault door open 112° cleanly outward into the lobby
    doorPivot.rotation.y = v * 1.95;
    // Fade dark security privacy veil
    lockedVeilMat.opacity = 0.88 * (1 - v);
    lockedVeil.visible = v < 0.98;
    // Balanced museum-grade Bank Vault interior lighting (crisp contrast without blowing out banknote/gold detail!)
    vaultLight1.intensity = 4 + 62 * v;
    vaultLight2.intensity = 2 + 38 * v;
    window.requestRender?.();
  };

  const stepVaultAnim = () => {
    animRaf = 0;
    const diff = targetOpen - curOpen;
    if (Math.abs(diff) <= 0.004) {
      curOpen = targetOpen;
      applyVaultOpenState(curOpen);
      return;
    }
    curOpen += diff * 0.12;
    applyVaultOpenState(curOpen);
    animRaf = requestAnimationFrame(stepVaultAnim);
  };

  g.userData.isVaultAnimating = () => animRaf !== 0;

  g.userData.setVaultUnlocked = (isUnlocked, immediate = false) => {
    targetOpen = isUnlocked ? 1 : 0;
    if (isUnlocked) {
      lockStatusMat.color.setHex(0x10b981);
      lockStatusMat.emissive.setHex(0x10b981);
    } else {
      lockStatusMat.color.setHex(0xef4444);
      lockStatusMat.emissive.setHex(0xef4444);
    }
    if (immediate) {
      if (animRaf) { cancelAnimationFrame(animRaf); animRaf = 0; }
      curOpen = targetOpen;
      applyVaultOpenState(curOpen);
      return;
    }
    if (!animRaf) animRaf = requestAnimationFrame(stepVaultAnim);
    window.requestRender?.();
  };

  g.userData.update = () => {
    // Animation driven smoothly by requestAnimationFrame in stepVaultAnim
  };

  return g;
}
