import * as T from 'three';
import {campusRingCurve} from './road-surfaces.js';
export async function createRoads(scene,P,L,terrain,adapter,report){
 const paths=[];
 const ring=campusRingCurve(L.roadPlan);
 paths.push({id:'road:campus-ring',width:8,class:3,curve:ring,renderedSurface:true});
 const a=L.roadPlan.arrival,r=a.turnRadius,k=.5522847498,z=a.centerXZ[1],curve=new T.CurvePath();
 if(L.roadPlan.flowingArrival) {
   // A continuous elongated oval, not short, kink-prone S-bends before a U.
   const front=z-r;
   curve.add(new T.CubicBezierCurve3(new T.Vector3(-r,0,36),new T.Vector3(-r,0,27),new T.Vector3(-r,0,front),new T.Vector3(0,0,front)));
   curve.add(new T.CubicBezierCurve3(new T.Vector3(0,0,front),new T.Vector3(r,0,front),new T.Vector3(r,0,27),new T.Vector3(r,0,36)));
 } else {
 curve.add(new T.LineCurve3(new T.Vector3(-r,0,36),new T.Vector3(-r,0,z)));
 curve.add(new T.CubicBezierCurve3(new T.Vector3(-r,0,z),new T.Vector3(-r,0,z-k*r),new T.Vector3(-k*r,0,z-r),new T.Vector3(0,0,z-r)));
 curve.add(new T.CubicBezierCurve3(new T.Vector3(0,0,z-r),new T.Vector3(k*r,0,z-r),new T.Vector3(r,0,z-k*r),new T.Vector3(r,0,z)));
 curve.add(new T.LineCurve3(new T.Vector3(r,0,z),new T.Vector3(r,0,36)));
 }
 paths.push({id:a.id,width:4,class:2,curve,renderedSurface:true});
 function walk(id,points){const curve=new T.CatmullRomCurve3(points.map(p=>new T.Vector3(p[0],0,p[1])),false,'centripetal');const p={id,points,width:2,class:1,curve};paths.push(p);return p;}
 for(const [id,points]of L.roadPlan.walks){
   if(id === 'walk:visitor-sidewalk' || id === 'walk:dropoff-commons' || id === 'walk:arrival-ramp-west' || id === 'walk:arrival-ramp-east') continue;
   walk(id,points);
 }

 // Đã gỡ bỏ 2 đường đi bộ ở 2 bên đường chữ U (Lịch làm việc & Kho dự trữ) theo yêu cầu của Sếp.
 // ĐÃ BỎ walk:direct-arrival để xóa vĩnh viễn chấm cam ở 2 chân và đầu cầu thang
 return {paths,walk,walkMat:terrain.materials[2]};
}
