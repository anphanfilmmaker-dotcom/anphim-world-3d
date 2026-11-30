import * as T from 'three';
export async function createRoads(scene,P,L,terrain,adapter,report){
 const paths=[];
 const ring=new T.CurvePath(),radius=L.roadPlan.ringCornerRadius;
 const arcs=L.roadPlan.ringCorners.map(([cx,cz,start])=>{
   const a=start*Math.PI/180,b=a+Math.PI/2,k=radius*.5522847498;
   const point=t=>new T.Vector3(cx+radius*Math.cos(t),0,cz+radius*Math.sin(t));
   const tangent=t=>new T.Vector3(-Math.sin(t),0,Math.cos(t));
   const from=point(a),to=point(b);
   return new T.CubicBezierCurve3(from,from.clone().addScaledVector(tangent(a),k),to.clone().addScaledVector(tangent(b),-k),to);
 });
 arcs.forEach((arc,i)=>{
   ring.add(arc);
   ring.add(new T.LineCurve3(arc.v3,arcs[(i+1)%arcs.length].v0));
 });
 paths.push({id:'road:campus-ring',width:8,class:3,curve:ring,renderedSurface:true});
 const a=L.roadPlan.arrival,r=a.turnRadius,k=.5522847498,z=a.centerXZ[1],curve=new T.CurvePath();
 curve.add(new T.LineCurve3(new T.Vector3(-r,0,36),new T.Vector3(-r,0,z)));
 curve.add(new T.CubicBezierCurve3(new T.Vector3(-r,0,z),new T.Vector3(-r,0,z-k*r),new T.Vector3(-k*r,0,z-r),new T.Vector3(0,0,z-r)));
 curve.add(new T.CubicBezierCurve3(new T.Vector3(0,0,z-r),new T.Vector3(k*r,0,z-r),new T.Vector3(r,0,z-k*r),new T.Vector3(r,0,z)));
 curve.add(new T.LineCurve3(new T.Vector3(r,0,z),new T.Vector3(r,0,36)));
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
