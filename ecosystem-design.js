import * as T from 'three';
import { applyStoneGrain } from './paving-pattern.js?rev=9';
import { getArchPalette, getSharedNatureMaterials, getSharedMat } from './shared-materials.js';
import { batchStaticGroup } from './batch-static.js';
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
   const hqArch = new T.Group();
   hqArch.name = 'hq-grand-stair-architecture';
   scene.add(hqArch);

   const arch = getArchPalette();
   const sharedNature = getSharedNatureMaterials();
   const cheekWallMat = arch?.travertine || getSharedMat('eco:cheekWall', () => applyStoneGrain(new T.MeshStandardMaterial({ color: '#c9c4b6', roughness: 0.86 }), 0.75));
   const cheekCapMat  = cheekWallMat;
   const bronzeMat    = arch?.dark || getSharedMat('eco:bronze', () => new T.MeshStandardNodeMaterial({ color: '#2b323b', roughness: 0.38, metalness: 0.72 }));
   const teakMat      = arch?.walk || getSharedMat('eco:teak', () => new T.MeshStandardNodeMaterial({ color: '#a86b3a', roughness: 0.74, metalness: 0.04 }));
   const lampGlowMat  = arch?.warmLamp || sharedNature.warmLamp;
   lampGlowMat.userData.nightLamp = true;

   // 1. Bottom of stairs terminates cleanly at s.end (z=13.5), flush with the north edge of the continuous horizontal walkway (z=13.5..15.5)
   // so pedestrians walk straight across left-to-right completely unobstructed!
   // (Only a thin flush sill under the bottom riser seals the joint between bottom step and walkway paving.)
   const sillDepth = 0.22;
   const sillZ = s.end + sillDepth / 2 - 0.04;
   const sillTop = s.low + 0.045;
   const sillBase = s.low - 0.25;
   const sill = new T.Mesh(new T.BoxGeometry(s.width + 0.04, sillTop - sillBase, sillDepth), hqStairMat);
   sill.position.set(s.cross, (sillTop + sillBase) / 2, sillZ);
   sill.receiveShadow = true;
   sill.name = 'landing:' + s.id + ':sill';
   sill.userData.keepInArrivalZone = true;
   hqArch.add(sill);

   // 2. Solid architectural limestone cheek walls (má thang đá), coping caps, 4 glowing newel piers & dark-bronze handrails
   //    Bottom piers stop strictly at the north edge of the walkway (z=13.38) so the entire walkway stays 100% clear!
   const cheekW = 0.44;
   const cheekXOff = s.width / 2 + cheekW / 2 - 0.01;
   const zTop = s.start - 0.04, zBot = s.end - 0.14;
   const yTop = s.high + 0.24, yBot = s.low + 0.24;
   const spanZ = zBot - zTop, dropY = yTop - yBot;
   const slopeLen = Math.hypot(spanZ, dropY);
   const slopeAngle = Math.atan2(dropY, spanZ);

   // Extruded solid cheek-wall profile (plumbs deep below terrain so ZERO grass slivers can ever poke through!)
   const wallShape = new T.Shape();
   wallShape.moveTo(zTop, s.low - 0.65);
   wallShape.lineTo(zBot, s.low - 0.65);
   wallShape.lineTo(zBot, yBot);
   wallShape.lineTo(zTop, yTop);
   wallShape.closePath();
   const wallGeo = new T.ExtrudeGeometry(wallShape, { depth: cheekW, bevelEnabled: false });
   // Rotate ExtrudeGeometry from XY->Z extrusion into YZ->X extrusion (x = extrusion across cheekW, y = height, z = stair Z)
   wallGeo.translate(0, 0, -cheekW / 2);
   wallGeo.rotateY(-Math.PI / 2);

   for (const side of [-1, 1]) {
     const cx = s.cross + side * cheekXOff;
     const wall = new T.Mesh(wallGeo, cheekWallMat);
     wall.position.set(cx, 0, 0);
     wall.castShadow = true;
     wall.receiveShadow = true;
     wall.userData.keepInArrivalZone = true;
     hqArch.add(wall);

     // Smooth sloped travertine coping cap along top of cheek wall
     const cap = new T.Mesh(new T.BoxGeometry(cheekW + 0.08, 0.075, slopeLen + 0.06), cheekCapMat);
     cap.position.set(cx, (yTop + yBot) / 2 + 0.035, (zTop + zBot) / 2);
     cap.rotation.x = slopeAngle;
     cap.castShadow = true;
     cap.receiveShadow = true;
     cap.userData.keepInArrivalZone = true;
     hqArch.add(cap);

     // Sleek dark-bronze architectural handrail supported by 2 slim balusters along each cheek wall
     const railH = 0.64;
     const rail = new T.Mesh(new T.BoxGeometry(0.06, 0.045, slopeLen + 0.04), bronzeMat);
     rail.position.set(cx, (yTop + yBot) / 2 + railH, (zTop + zBot) / 2);
     rail.rotation.x = slopeAngle;
     rail.castShadow = true;
     rail.userData.keepInArrivalZone = true;
     hqArch.add(rail);
     for (const frac of [0.32, 0.68]) {
       const pz = T.MathUtils.lerp(zTop, zBot, frac);
       const py = T.MathUtils.lerp(yTop, yBot, frac);
       const post = new T.Mesh(new T.CylinderGeometry(0.022, 0.024, railH - 0.02, 8), bronzeMat);
       post.position.set(cx, py + (railH - 0.02) / 2 + 0.04, pz);
       post.castShadow = true;
       post.userData.keepInArrivalZone = true;
       hqArch.add(post);
     }

     // Top & bottom architectural limestone newel piers with warm LED lantern bands (bottom pier edge stops cleanly at z=13.58, flush with walkway north curb!)
     for (const [pz, baseY] of [[zTop - 0.06, s.high], [zBot - 0.02, s.low]]) {
       const pierH = 0.86;
       const pier = new T.Mesh(new T.BoxGeometry(0.52, pierH, 0.52), cheekWallMat);
       pier.position.set(cx, baseY + pierH / 2 - 0.04, pz);
       pier.castShadow = true;
       pier.receiveShadow = true;
       pier.userData.keepInArrivalZone = true;
       hqArch.add(pier);

       const ledBand = new T.Mesh(new T.BoxGeometry(0.46, 0.13, 0.46), lampGlowMat);
       ledBand.position.set(cx, baseY + pierH + 0.02, pz);
       ledBand.userData.keepInArrivalZone = true;
       hqArch.add(ledBand);

       const pierCap = new T.Mesh(new T.BoxGeometry(0.58, 0.075, 0.58), cheekCapMat);
       pierCap.position.set(cx, baseY + pierH + 0.12, pz);
       pierCap.castShadow = true;
       pierCap.receiveShadow = true;
       pierCap.userData.keepInArrivalZone = true;
       hqArch.add(pierCap);
     }
   }

   // 3. Symmetric architectural teak-and-limestone benches firmly seated on grounded HQ Forecourt wings (well clear of stairs & curbs!)
   const plazaY = s.high + 0.050;
   for (const side of [-1, 1]) {
     const bench = new T.Group();
     bench.name = side < 0 ? 'hq-plaza-bench-west' : 'hq-plaza-bench-east';
     bench.position.set(side * 5.05, plazaY, 8.48);
     // Face inward toward the central HQ plaza axis (slight welcoming angle)
     bench.rotation.y = side < 0 ? Math.PI - 0.18 : Math.PI + 0.18;
     for (const lx of [-0.68, 0.68]) {
       const leg = new T.Mesh(new T.BoxGeometry(0.16, 0.42, 0.46), cheekWallMat);
       leg.position.set(lx, 0.21, 0);
       leg.castShadow = true;
       leg.receiveShadow = true;
       bench.add(leg);
     }
     for (const sz of [-0.14, 0, 0.14]) {
       const slat = new T.Mesh(new T.BoxGeometry(1.76, 0.055, 0.115), teakMat);
       slat.position.set(0, 0.445, sz);
       slat.castShadow = true;
       slat.receiveShadow = true;
       bench.add(slat);
     }
     // Low angled backrest slats + slim bronze supports
     for (const lx of [-0.62, 0.62]) {
       const sup = new T.Mesh(new T.BoxGeometry(0.045, 0.34, 0.045), bronzeMat);
       sup.position.set(lx, 0.60, -0.22);
       sup.rotation.x = -0.18;
       sup.castShadow = true;
       bench.add(sup);
     }
     for (const by of [0.60, 0.72]) {
       const backSlat = new T.Mesh(new T.BoxGeometry(1.76, 0.09, 0.045), teakMat);
       backSlat.position.set(0, by, -0.22 - (by - 0.45) * 0.18);
       backSlat.rotation.x = -0.18;
       backSlat.castShadow = true;
       backSlat.receiveShadow = true;
       bench.add(backSlat);
     }
     bench.traverse(o => { o.userData.keepInArrivalZone = true; });
     hqArch.add(bench);

     // 4. Symmetric pair of slim modern plaza lamps framing the upper-left & upper-right wings of HQ Forecourt
     const lampG = new T.Group();
     lampG.name = side < 0 ? 'hq-plaza-lamp-west' : 'hq-plaza-lamp-east';
     lampG.position.set(side * 5.95, plazaY, 3.65);
     const lBase = new T.Mesh(new T.CylinderGeometry(0.14, 0.17, 0.18, 12), bronzeMat);
     lBase.position.y = 0.09;
     lBase.castShadow = true;
     const lPole = new T.Mesh(new T.CylinderGeometry(0.042, 0.055, 2.25, 10), bronzeMat);
     lPole.position.y = 1.28;
     lPole.castShadow = true;
     const lGlobe = new T.Mesh(new T.SphereGeometry(0.16, 12, 10), lampGlowMat);
     lGlobe.position.y = 2.48;
     const lCap = new T.Mesh(new T.CylinderGeometry(0.05, 0.19, 0.07, 12), bronzeMat);
     lCap.position.y = 2.63;
     lampG.add(lBase, lPole, lGlobe, lCap);
     lampG.traverse(o => { o.userData.keepInArrivalZone = true; });
     hqArch.add(lampG);
   }
   batchStaticGroup(hqArch, { skip: o => o.material?.userData?.nightLamp || o.name === 'landing:' + s.id + ':sill' });
   hqArch.traverse(o => { if (o.isMesh) o.userData.keepInArrivalZone = true; });
 }
 report.stairs.push({...s,checks});}
 report.campusDesign={courts:terrain.courts,visitorDropoff:[0,17.5],commons:[0,-21],addedTrees:0,addedShrubs:0};
 report.terrainIntegration={singleSurface:true,zones:terrain.zones,surfaceTriangles:terrain.surfaces,curbHeight:.08,terrainLibraryModelsUsed:[],note:'Procedural surfaces selected; no coarse cliff modules placed. No additional landscape polish.'};
}
