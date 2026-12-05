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
const FLY_IN_MS = 1200;   // camera zoom into the building
const FADE_MS = 900;      // campus giving way to the lot (or coming back)
const OPEN_AT_MS = 380;   // the building starts to open this long after the click
const OPEN_MS = 750, CLOSE_MS = 260;   // roof coming off, and going back on
const FLOOR_MS = 500;     // camera following a change of storey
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

    if (!this.originalCameraState) {
      this.originalCameraState = {
        position: this.camera.position.clone(),
        target: this.controls.target.clone(),
        span: this.getSpan ? this.getSpan() : 95
      };
    }

    // Coming from another room, that room goes at once; the building is measured as it stands on the campus
    this.unstage();
    const section = approveSection(sectionOf(host), buildingId);
    const view = bInfo.view || {type: null, id: buildingId, title: bInfo.name, connected: false, agents: []};
    const floors = view.type === 'schedule' ? [] : section.floors.flatMap((_, i) => planOf(section, i) ? [i] : []);
    const room = {host, hostId: bInfo.hostId || buildingId, view, section, floors, floor: floors[0] ?? 0,
      calendarSelection: view.selectedDay};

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

  /** World-space entrance pose, floor height, and walkable bounds for the player inside the open room. */
  getPlayerRoomPose() {
    const {room} = this;
    if (!room) return null;
    const {section, floor, floors} = room;
    const [gx = 0, gz = 1] = section.gate || [0, 1];
    if (!floors.length) {
      const {box, pos} = section;
      const floorY = pos.y + 0.05;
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
    const {view, section, floors, floor} = this.room;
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
      const ground = buildFloor(holedFloor(plan.geometry, holes, approved?.bridges), view.type, !!plan.layout);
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
  }

  exit({restoreCamera = true} = {}) {
    if (!this.isInspecting) return;
    this.isInspecting = false;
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
    return (this.fade > 0 && this.fade < 1) || (this.staged && this.grown < 1) || this.openAt !== null || (!this.room && this.staged);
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
    this.currentInterior?.userData.update?.(now / 1000, this.camera);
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
      // The campus is drawn the normal way and that frame is kept to dissolve from
      if (this.campusTexture?.image.width !== size.x || this.campusTexture.image.height !== size.y) {
        this.campusTexture?.dispose();
        this.campusTexture = new T.FramebufferTexture(size.x, size.y);
        this.campusTexture.minFilter = this.campusTexture.magFilter = T.LinearFilter;
      }
      drawCampus();
      renderer.setRenderTarget(null);
      renderer.copyFramebufferToTexture(this.campusTexture);
    }
    const u = this.backdrop.material.uniforms;
    const night = smooth(this.dayNight?.amount ?? 0);
    u.tCampus.value = this.campusTexture;
    u.uAway.value = smooth(this.fade);
    u.uTop.value.lerpVectors(DAY_TOP,NIGHT_TOP,night);
    u.uBottom.value.lerpVectors(DAY_BOTTOM,NIGHT_BOTTOM,night);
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
