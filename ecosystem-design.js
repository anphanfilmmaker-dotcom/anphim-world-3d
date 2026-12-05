import * as T from 'three';
import { applyStoneGrain } from './paving-pattern.js?rev=9';
export async function createEcosystemDesign(scene,P,L,terrain,roads,registry,layers,report,A){
 // The former terracotta courts are lawn again. Keep the connected footpaths
 // and the small stone threshold at HQ, not a coloured rectangle per building.
 // Old Studio saves must not silently put the retired seed courts back.
 terrain.retiredCourtIds=new Set(['HQ Forecourt','Central Commons','Administration',
  'Documents Forecourt','Finance','IT Technical Court','IT Link','Finance Plaza',
  'Internal Upper','Internal Middle','Internal Lower','Internal Level 1']);
  // (arrival-low-curb cu da go bo hoan toan de triet tieu 4 rau go da tho ra nga ba duong chinh)
 // Grounded stair assemblies with bottom and top landings. Adjacent paths remain ramps.
 // The central stone threshold follows the same triangulated terrain.
 terrain.courts.push({id:'HQ Stone Apron',x:0,z:6.55,w:12.0,d:5.0,r:1.0,kind:5,useGroundTriangles:true,hidden:true});
 terrain.rebuild(roads.paths);
 const stairDefs=terrain.stairDefs;
 // Chiếu nghỉ đầu/cuối bậc thang cùng tông đá với bậc (vật liệu địa hình cần vertex attribute riêng nên lên khối hộp bị đen)
 const landingMat=new T.MeshStandardMaterial({color:'#beb6a3',roughness:.9,polygonOffset:true,polygonOffsetFactor:-5,polygonOffsetUnits:-5});
 const hqRiser=applyStoneGrain(new T.MeshStandardMaterial({color:'#aaa799',roughness:.9}), 0.85);
 const hqTread=applyStoneGrain(new T.MeshStandardMaterial({color:'#d4d2c5',roughness:.9}), 1.0);
 const hqStairMat=[hqRiser,hqRiser,hqTread,hqRiser,hqRiser,hqRiser];
 report.stairs=[];
 for(const def of stairDefs){const s={...def,rise:(def.high-def.low)/def.count};terrain.stairs.push(s);
 const isHQ=s.id==='HQ arrival stair';
 const checks=[];for(let i=0;i<s.count;i++){const a=s.start+i*(s.end-s.start)/s.count,b=s.start+(i+1)*(s.end-s.start)/s.count,top=s.high-i*s.rise;
 const x=s.axis==='x'?(a+b)/2:s.cross,z=s.axis==='z'?(a+b)/2:s.cross,w=s.axis==='x'?b-a:s.width,d=s.axis==='z'?b-a:s.width;
 const base=Math.min(terrain.height(x-w/2,z-d/2),terrain.height(x+w/2,z+d/2),s.low)-.08;
 const stairMat = isHQ ? hqStairMat : landingMat;
    const mesh = new T.Mesh(new T.BoxGeometry(w, Math.max(.1, top - base), d), stairMat);mesh.position.set(x,(top+base)/2,z);mesh.name='stair:'+s.id+':'+i;mesh.castShadow=mesh.receiveShadow=true;scene.add(mesh);checks.push({top,base});}
 for(const [a,top]of [[s.start-.6,s.high],[s.end+.6,s.low]]){
   // Không tạo landing màu cam cho cầu thang sảnh chính HQ để loại bỏ hoàn toàn chấm cam ở 2 đầu cầu thang
   if (isHQ) continue;
   const x=s.axis==='x'?a:s.cross,z=s.axis==='z'?a:s.cross,w=s.axis==='x'?1.2:s.width,d=s.axis==='z'?1.2:s.width,base=Math.min(terrain.height(x,z),top)-.12;const m=new T.Mesh(new T.BoxGeometry(w,top-base,d),landingMat);m.position.set(x,(base+top)/2,z);m.name='landing:'+s.id;m.castShadow=m.receiveShadow=true;scene.add(m);
 }
 if (isHQ) {
   const depth = L.roadPlan.arrival.dropoffXZ[1] - L.roadPlan.arrival.width / 2 - s.end;
   if (depth > 0) {
     const z = s.end + depth / 2;
     const base = Math.min(s.low, ...[-1, 1].flatMap(x => [-1, 1].map(dz =>
       terrain.height(x * s.width / 2, z + dz * depth / 2)))) - .1;
     const landing = new T.Mesh(new T.BoxGeometry(s.width,s.low-base,depth),hqStairMat);
     landing.position.set(s.cross,(s.low+base)/2,z);
     landing.receiveShadow = true;
     landing.name = 'landing:' + s.id + ':dropoff';
     scene.add(landing);
   }
 }
 report.stairs.push({...s,checks});}
 report.campusDesign={courts:terrain.courts,visitorDropoff:[0,17.5],commons:[0,-21],addedTrees:0,addedShrubs:0};
 report.terrainIntegration={singleSurface:true,zones:terrain.zones,surfaceTriangles:terrain.surfaces,curbHeight:.08,terrainLibraryModelsUsed:[],note:'Procedural surfaces selected; no coarse cliff modules placed. No additional landscape polish.'};
}
