import * as T from 'three';
import { applyStoneGrain } from './paving-pattern.js?rev=9';
import { getArchPalette, getSharedNatureMaterials, getSharedMat } from './shared-materials.js';
import { batchStaticGroup } from './batch-static.js';
import { cloneOutdoorAmenity } from './outdoor-amenities.js';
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
   hqArch.userData.keepInArrivalZone = true;
   hqArch.userData.isProtectedArchitecture = true;
   scene.add(hqArch);

   const arch = getArchPalette();
   const sharedNature = getSharedNatureMaterials();
   // Dedicated protected PBR stone & dark-bronze materials (noDedup + DoubleSide on extruded cheek walls)
   // so HQ Grand Stair piers, cheek walls & handrails stay 100% solid in both Day & Night WebGPU passes!
   const cheekWallMat = getSharedMat('eco:hqStairStone', () => {
     const m = applyStoneGrain(new T.MeshStandardNodeMaterial({ color: '#e6e0d2', roughness: 0.80, metalness: 0.02 }), 0.72);
     m.side = T.DoubleSide;
     m.userData = { ...(m.userData || {}), noDedup: true };
     return m;
   });
   const cheekCapMat = getSharedMat('eco:hqStairCap', () => {
     const m = applyStoneGrain(new T.MeshStandardNodeMaterial({ color: '#efeae0', roughness: 0.74, metalness: 0.02 }), 0.55);
     m.userData = { ...(m.userData || {}), noDedup: true };
     return m;
   });
   const bronzeMat = getSharedMat('eco:hqStairBronze', () => {
     const m = new T.MeshStandardNodeMaterial({ color: '#2b323b', roughness: 0.36, metalness: 0.72 });
     m.userData = { ...(m.userData || {}), noDedup: true };
     return m;
   });
   const lampGlowMat = arch?.warmLamp || sharedNature.warmLamp;
   lampGlowMat.userData.nightLamp = true;

   const tagStairPart = (mesh, name) => {
     mesh.name = name;
     mesh.userData.keepInArrivalZone = true;
     mesh.userData.noBatch = true;
     mesh.userData.isProtectedArchitecture = true;
     mesh.frustumCulled = false;
     return mesh;
   };

   // 1. Bottom of stairs terminates cleanly at s.end (z=13.5), flush with the north edge of the continuous horizontal walkway (z=13.5..15.5)
   // so pedestrians walk straight across left-to-right completely unobstructed!
   const sillDepth = 0.22;
   const sillZ = s.end + sillDepth / 2 - 0.04;
   const sillTop = s.low + 0.045;
   const sillBase = s.low - 0.25;
   const sill = new T.Mesh(new T.BoxGeometry(s.width + 0.04, sillTop - sillBase, sillDepth), hqStairMat);
   sill.position.set(s.cross, (sillTop + sillBase) / 2, sillZ);
   sill.receiveShadow = true;
   tagStairPart(sill, 'landing:' + s.id + ':sill');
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
   wallGeo.computeVertexNormals();
   wallGeo.computeBoundingBox();
   wallGeo.computeBoundingSphere();

   for (const side of [-1, 1]) {
     const sideKey = side < 0 ? 'west' : 'east';
     const cx = s.cross + side * cheekXOff;
     const wall = new T.Mesh(wallGeo, cheekWallMat);
     wall.position.set(cx, 0, 0);
     wall.castShadow = true;
     wall.receiveShadow = true;
     tagStairPart(wall, `hq-stair-cheek-${sideKey}`);
     hqArch.add(wall);

     // Smooth sloped travertine coping cap along top of cheek wall
     const cap = new T.Mesh(new T.BoxGeometry(cheekW + 0.08, 0.075, slopeLen + 0.06), cheekCapMat);
     cap.position.set(cx, (yTop + yBot) / 2 + 0.035, (zTop + zBot) / 2);
     cap.rotation.x = slopeAngle;
     cap.castShadow = true;
     cap.receiveShadow = true;
     tagStairPart(cap, `hq-stair-cap-${sideKey}`);
     hqArch.add(cap);

     // Sleek dark-bronze architectural handrail supported by 2 slim balusters along each cheek wall
     const railH = 0.64;
     const rail = new T.Mesh(new T.BoxGeometry(0.06, 0.045, slopeLen + 0.04), bronzeMat);
     rail.position.set(cx, (yTop + yBot) / 2 + railH, (zTop + zBot) / 2);
     rail.rotation.x = slopeAngle;
     rail.castShadow = true;
     tagStairPart(rail, `hq-stair-rail-${sideKey}`);
     hqArch.add(rail);
     for (const [fi, frac] of [0.32, 0.68].entries()) {
       const pz = T.MathUtils.lerp(zTop, zBot, frac);
       const py = T.MathUtils.lerp(yTop, yBot, frac);
       const post = new T.Mesh(new T.CylinderGeometry(0.022, 0.024, railH - 0.02, 8), bronzeMat);
       post.position.set(cx, py + (railH - 0.02) / 2 + 0.04, pz);
       post.castShadow = true;
       tagStairPart(post, `hq-stair-post-${sideKey}-${fi}`);
       hqArch.add(post);
     }

     // 4 Top & bottom architectural limestone newel piers with warm LED lantern bands & bevelled stone caps
     for (const [posKey, pz, baseY] of [['top', zTop - 0.06, s.high], ['bot', zBot - 0.02, s.low]]) {
       const pierH = 0.86;
       const pier = new T.Mesh(new T.BoxGeometry(0.52, pierH, 0.52), cheekWallMat);
       pier.position.set(cx, baseY + pierH / 2 - 0.04, pz);
       pier.castShadow = true;
       pier.receiveShadow = true;
       tagStairPart(pier, `hq-stair-pier-${sideKey}-${posKey}`);
       hqArch.add(pier);

       const ledBand = new T.Mesh(new T.BoxGeometry(0.46, 0.13, 0.46), lampGlowMat);
       ledBand.position.set(cx, baseY + pierH + 0.02, pz);
       tagStairPart(ledBand, `hq-stair-led-${sideKey}-${posKey}`);
       hqArch.add(ledBand);

       const pierCap = new T.Mesh(new T.BoxGeometry(0.58, 0.075, 0.58), cheekCapMat);
       pierCap.position.set(cx, baseY + pierH + 0.12, pz);
       pierCap.castShadow = true;
       pierCap.receiveShadow = true;
       tagStairPart(pierCap, `hq-stair-piercap-${sideKey}-${posKey}`);
       hqArch.add(pierCap);
     }
   }

   // 3. Symmetric architectural benches & corner park lamps from Xưởng Tiện Ích (`a_bench_park` & `a_lamp_park`)
   // Kept in their own container (batched per-instance) so clicking ANY bench or lamp selects the ENTIRE object cleanly!
   const hqFurniture = new T.Group();
   hqFurniture.name = 'hq-plaza-furniture-container';
   hqFurniture.userData.keepInArrivalZone = true;
   scene.add(hqFurniture);

   const plazaY = s.high + 0.050;
   for (const side of [-1, 1]) {
     const bench = cloneOutdoorAmenity('a_bench_park');
     bench.name = side < 0 ? 'hq-plaza-bench-west' : 'hq-plaza-bench-east';
     bench.position.set(side * 5.15, plazaY, 8.45);
     // Face outward (+Z) overlooking the grand stairs & boulevard!
     bench.rotation.y = side < 0 ? 0.14 : -0.14;
     batchStaticGroup(bench);
     bench.userData.selectableGroup = true;
     bench.userData.amenityId = 'a_bench_park';
     bench.userData.isProp = true;
     bench.userData.assetType = 'a_bench_park';
     bench.traverse(o => { o.userData.keepInArrivalZone = true; });
     hqFurniture.add(bench);

     // 4. Symmetric pair of park lamps placed cleanly at the 2 outer corners of HQ Plaza (NOT inside the courtyard!)
     const lampG = cloneOutdoorAmenity('a_lamp_park', { castPointLight: true });
     lampG.name = side < 0 ? 'hq-plaza-lamp-west' : 'hq-plaza-lamp-east';
     lampG.position.set(side * 8.65, plazaY, 8.95);
     lampG.rotation.y = side < 0 ? Math.PI * 0.78 : -Math.PI * 0.78;
     batchStaticGroup(lampG);
     lampG.userData.selectableGroup = true;
     lampG.userData.amenityId = 'a_lamp_park';
     lampG.userData.isProp = true;
     lampG.userData.assetType = 'a_lamp_park';
     lampG.traverse(o => { o.userData.keepInArrivalZone = true; });
     hqFurniture.add(lampG);
   }
   // Keep HQ Grand Stair architectural elements unbatched (20 explicit named meshes, protected from batch-name collisions!)
   hqArch.traverse(o => {
     if (o.isMesh) {
       o.userData.keepInArrivalZone = true;
       o.userData.isProtectedArchitecture = true;
       o.matrixAutoUpdate = true;
       o.updateMatrix();
     }
   });
 }
 report.stairs.push({...s,checks});}
 report.campusDesign={courts:terrain.courts,visitorDropoff:[0,17.5],commons:[0,-21],addedTrees:0,addedShrubs:0};
 report.terrainIntegration={singleSurface:true,zones:terrain.zones,surfaceTriangles:terrain.surfaces,curbHeight:.08,terrainLibraryModelsUsed:[],note:'Procedural surfaces selected; no coarse cliff modules placed. No additional landscape polish.'};
}
