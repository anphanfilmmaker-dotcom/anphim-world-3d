import * as T from 'three';
import {insideFloor} from './floor-geometry.js';

const UP = new T.Vector3(0, 1, 0);

function paneBounds({mesh, alongX, axis, start = 0, count = mesh.geometry.attributes.position.count}) {
  const along = axis ? new T.Vector3(...axis) : new T.Vector3(alongX ? 1 : 0,0,alongX ? 0 : 1);
  along.y = 0;
  along.normalize();
  const normal = new T.Vector3(-along.z,0,along.x);
  const vertices = mesh.geometry.attributes.position, p = new T.Vector3();
  let a = Infinity, b = -Infinity, lo = Infinity, hi = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (let i=start; i<start+count; i++) {
    p.fromBufferAttribute(vertices,i);
    const t = p.dot(along), n = p.dot(normal);
    a = Math.min(a,t); b = Math.max(b,t);
    lo = Math.min(lo,n); hi = Math.max(hi,n);
    y0 = Math.min(y0,p.y); y1 = Math.max(y1,p.y);
  }
  const base = normal.multiplyScalar((lo+hi)/2);
  const left = base.clone().addScaledVector(along,a).applyMatrix4(mesh.matrixWorld);
  const right = base.clone().addScaledVector(along,b).applyMatrix4(mesh.matrixWorld);
  const center = base.addScaledVector(along,(a+b)/2);
  const height = y => { center.y = y; return p.copy(center).applyMatrix4(mesh.matrixWorld).y; };
  return {left,right,lo:height(y0),hi:height(y1)};
}

function shellPanesAtFloor({mesh,start,count,skipRear}, y, top) {
  const pos = mesh.geometry.attributes.position, faces = new Map();
  const planeY = y+Math.min(1.4,(top-y)*0.5);
  const xyz = [new T.Vector3(),new T.Vector3(),new T.Vector3()];
  const n = new T.Vector3(), ab = new T.Vector3(), ac = new T.Vector3();
  for (let i=start;i<start+count;i+=3) {
    xyz.forEach((p,k) => p.fromBufferAttribute(pos,i+k).applyMatrix4(mesh.matrixWorld));
    n.crossVectors(ab.subVectors(xyz[1],xyz[0]),ac.subVectors(xyz[2],xyz[0])).normalize();
    if (Math.abs(n.y)>0.8 || n.lengthSq()<0.5) continue;
    if (skipRear && n.z < -0.8) continue;
    const key = Math.round(Math.atan2(n.z,n.x)*8/Math.PI) & 15;
    if (!faces.has(key)) faces.set(key, {points:[],lo:Infinity,hi:-Infinity,tangent:new T.Vector3(-n.z,0,n.x).normalize()});
    const face = faces.get(key);
    for (let k=0;k<3;k++) {
      const a=xyz[k], b=xyz[(k+1)%3];
      face.lo=Math.min(face.lo,a.y); face.hi=Math.max(face.hi,a.y);
      if ((a.y>planeY)!==(b.y>planeY)) face.points.push(a.clone().lerp(b,(planeY-a.y)/(b.y-a.y)));
    }
  }
  return [...faces.values()].flatMap(({points,tangent,lo,hi}) => {
    if (points.length<2) return [];
    points.sort((a,b) => a.dot(tangent)-b.dot(tangent));
    const left=points[0], right=points.at(-1);
    return [{left,right,lo,hi,cols:Math.max(1,Math.round(left.distanceTo(right)/0.9)),rows:Math.max(1,Math.round((hi-lo)/1.3))}];
  });
}

export function windowSpansAtFloor(windows, y, top) {
  return windows.flatMap(pane => pane.shell ? shellPanesAtFloor(pane,y,top) : [{...pane,...paneBounds(pane)}]);
}

// The campus models can have solid shells behind their glazing. Project the real panes onto the floor
// for the cutaway instead of changing the exterior geometry to make the glass physically transmissive.
export function addWindowDaylight(ground, windows, section, floor, sun, {directOnly = false} = {}) {
  const {inner, outline} = section.plans[floor], {y, top} = section.floors[floor];
  if (!outline.length || !windows.length) return;
  const canvas = document.createElement('canvas');
  const width = inner.x1-inner.x0, depth = inner.z1-inner.z0;
  canvas.width = Math.ceil(width*36);
  canvas.height = Math.ceil(depth*36);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.filter = 'blur(2px)';
  const local = point => point.sub(section.pos).applyAxisAngle(UP, -section.rot);
  const solar = sun ? sun.target.position.clone().sub(sun.position).applyAxisAngle(UP,-section.rot) : new T.Vector3(-1,-1,-1);
  if (directOnly && solar.y >= 0) return;
  const sunPlan = new T.Vector2(solar.x,solar.z).normalize();
  const draw = (x,z,first) => ctx[first ? 'moveTo' : 'lineTo']((x-inner.x0)*36,(z-inner.z0)*36);
  let count = 0;
  const panes = windowSpansAtFloor(windows,y,top);
  for (const {rows,cols,left,right,lo,hi} of panes) {
    local(left); local(right);
    const center = new T.Vector2((left.x+right.x)/2,(left.z+right.z)/2);
    const tangent = new T.Vector2(right.x-left.x,right.z-left.z);
    const span = tangent.length();
    if (span < 0.32) continue;
    tangent.divideScalar(span);
    const inward = new T.Vector2(tangent.y,-tangent.x);
    const reachesFloor = sign => [0.28,0.58,0.95,1.28].some(distance =>
      insideFloor([center.x+sign*distance*inward.x,center.y+sign*distance*inward.y], outline));
    const plus = reachesFloor(1), minus = reachesFloor(-1);
    if (plus === minus) continue;
    if (!plus) inward.negate();
    const y0 = lo-y, y1 = hi-y;
    const limit = Math.min(top-y-0.06,3.6);
    if (Math.min(y1,limit)-Math.max(0.12,y0) < 0.23) continue;
    const direct = inward.dot(sunPlan);
    if (directOnly && direct <= 0) continue;
    const strength = Math.max(0,direct);
    const ray = directOnly ? new T.Vector2(solar.x,solar.z).divideScalar(-solar.y)
      : inward.multiplyScalar(0.94 + 0.25*strength).addScaledVector(tangent, sunPlan.dot(tangent)*strength*0.50);
    ctx.fillStyle = `rgba(255,245,222,${0.24+0.32*strength})`;
    const cell = (a,h,first) => draw(center.x+tangent.x*a+ray.x*h, center.y+tangent.y*a+ray.y*h, first);
    for (let r=0; r<rows; r++) {
      const low = Math.max(0.16,T.MathUtils.lerp(y0,y1,r/rows)+0.035);
      const high = Math.min(limit,T.MathUtils.lerp(y0,y1,(r+1)/rows)-0.035);
      if (high <= low) continue;
      for (let c=0; c<cols; c++) {
        const a = span*(c/cols-0.5)+0.04, b = span*((c+1)/cols-0.5)-0.04;
        ctx.beginPath();
        cell(a,low,true); cell(b,low); cell(b,high); cell(a,high);
        ctx.closePath(); ctx.fill();
        count++;
      }
    }
  }
  if (!count) return;
  const position = ground.geometry.attributes.position, uv = new Float32Array(position.count*2);
  for (let i=0; i<position.count; i++) {
    uv[2*i] = (position.getX(i)-inner.x0)*36/canvas.width;
    uv[2*i+1] = 1-(position.getZ(i)-inner.z0)*36/canvas.height;
  }
  ground.geometry.setAttribute('uv1', new T.BufferAttribute(uv, 2));
  const texture = new T.CanvasTexture(canvas);
  texture.channel = 1;
  texture.colorSpace = T.SRGBColorSpace;
  ground.material.emissiveMap = texture;
  ground.material.emissive.set(0xffe6bb);
  ground.userData.daylightPanes = count;
  return ground.material;
}
