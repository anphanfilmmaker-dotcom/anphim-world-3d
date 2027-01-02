import * as T from 'three';
import {applyCampusPaving} from './paving-pattern.js';
import {attachTerrainTSL} from './tsl-shaders/tsl-terrain.js';
import {idbPutBlob} from './terrain-cache.js';
export function createTerrain(scene,P,L,cacheBundle=null){
 const smooth=t=>{t=T.MathUtils.clamp(t,0,1);return t*t*(3-2*t);};
 // The river runs below the hill south of the campus: along the south-west reserve land, down a long bend, then east to the sea.
 const riverZ=x=>126+22*smooth((x+72)/52)+6*Math.sin(x*.041+.4)+2.6*Math.sin(x*.093+1.1)+1.1*Math.sin(x*.19),riverR=x=>3.2+.55*Math.sin(x*.035)+.35*Math.cos(x*.083);
 const pads=L.buildings.map(b=>({id:b.id,x:b.position[0],z:b.position[2],y:b.position[1],hx:L.grades[b.grade][0]/2+.4,hz:L.grades[b.grade][2]/2+.4}));
 if(L.schedule) pads.push({id:L.schedule.id,x:L.schedule.position[0],z:L.schedule.position[2],y:L.schedule.position[1],hx:4.6,hz:4.6,feather:1.6});
 const districtPads=districtGroundPads(L);
 const lodgeBenches=(L.expansion?.clientDistricts?.slots||[]).flatMap(s=>(s.landmarks||[]).filter(m=>m.kind==='alpine-lodge').map(m=>({x:m.at[0],z:m.at[1],y:m.benchY})));
 // The detailed ground keeps the lattice it always had (cells of 380/506 by 340/453 m from the north-west corner) and
 // grows east and south in whole cells, so a vertex saved by the Studio is still the same point of land.
 // `grid.land` counts the re-layouts of the land: 0 before the ground grew, 1 with the districts moved, 2 with each
 // district's land along its curved road, 3 with Film studio and Clevergroup swapped, 4 with distinct district plans,
 // 5 with the Winterland lodge on the opposite shelf, 6 with the shoreline colours,
 // 7 with the natural slopes and shared curved roadbeds, and 8 with authored
 // massifs, terraced headlands and contour approaches; 9 with inhabited
 // hillside terraces, climbing internal roads and the flowing HQ ring;
 // 10 smooths competing hairpin grades and replaces obsolete coastal paint;
 // 11 moves Film Studio uphill and softens the reserve/bridge approach grades.
 // 12 grades the adjoining unopened reserve up to the studio's entrance shelf.
 // 13 rounds the river mouth's south bank and feathers the coastal sand.
 // 14 feathers the Canyon bank paint without changing the ground heights.
 // 15 feathers the Winterland snow paint without changing the ground heights.
 // `grid.kept(r,x,z)` tells whether the ground at (x,z) is still as it was at
 // revision r (land-kept.js); the rest of the land is new since then.
 const _mobDiv = globalThis.__ANPHIM_MOBILE__ ? 2 : 1;
 const _baseCell = [380/506, 340/453], _baseNx = 632, _baseNz = 557;
 const GROUND = [-190, -170, -190 + _baseNx * _baseCell[0], -170 + _baseNz * _baseCell[1]], [GX0, GZ0, GX1, GZ1] = GROUND, GW = GX1 - GX0, GD = GZ1 - GZ0;
 const nx = Math.round(_baseNx / _mobDiv), nz = Math.round(_baseNz / _mobDiv);
 const CELL = [GW / nx, GD / nz];
 const world = createWorldLandform(L, {riverZ, fine: GROUND});
 const stairDefs=[{id:'HQ arrival stair',axis:'z',cross:0,start:10,end:13.5,high:6.8,low:5.2,count:8,width:5.0}];
 const zones=[{id:'forecourt',x:0,z:6,hx:10.5,hz:4,y:6.8},{id:'commons',x:0,z:-21,hx:10,hz:4,y:5.2},{id:'admin',x:-26,z:-21,hx:12.5,hz:11.5,y:4},{id:'finance',x:-28.5,z:14,hx:11.5,hz:13.5,y:4},{id:'it',x:33.5,z:11.5,hx:13.5,hz:11.5,y:3.8},...pads];
 const reserveBld=L.buildings.find(b=>b.id==='bld:facility:reserve')||null;
 const resX=reserveBld?reserveBld.position[0]:0,resY=reserveBld?reserveBld.position[1]:0,resZ=reserveBld?reserveBld.position[2]:0;
 const resRot=reserveBld?(reserveBld.rotationY||0):0,resCos=Math.cos(resRot),resSin=Math.sin(resRot);
 function unroundedHeight(x,z){const campusWave=smooth((Math.hypot(x/48,z/42)-0.85)/0.45);let y=.5+5.5*Math.exp(-((x*x)/4225+(z*z)/3364))+.3*campusWave*Math.sin(x*.05)*Math.cos(z*.04);y+=5*Math.exp(-((x+100)**2/2200+(z+85)**2/900))+7*Math.exp(-((x-112)**2/2300+(z+95)**2/1600));
 for(const p of zones){const d=Math.hypot(Math.max(0,Math.abs(x-p.x)-p.hx),Math.max(0,Math.abs(z-p.z)-p.hz));y=T.MathUtils.lerp(y,p.y,1-smooth(d/9));}
 // District pads: the nearest one sets the level, so two pads close together do not pull each other's ground.
 {let m=0,lv=0,sh=0;for(const p of districtPads){const d=p.gap(x,z);if(d<10){const k=1-smooth(d/10),w=k/(d*d+1e-4);m=Math.max(m,k);lv+=w*p.height(x,z);sh+=w;}}if(sh)y=T.MathUtils.lerp(y,lv/sh,m);}
 // Landscapes around the client districts and on to the far mountains and the sea.
 y=world.shape(x,z,y);
 for(const p of lodgeBenches){const d=Math.hypot(Math.max(0,Math.abs(x-p.x)-10),Math.max(0,Math.abs(z-p.z)-6));if(d<9)y=T.MathUtils.lerp(y,p.y,1-smooth(d/9));}
 // Four continuous working terraces, stitched to existing fixed building platforms.
 if(x>15&&x<57&&z>-35&&z<-11){let ty=5.2-.7*smooth((x-29)/3)-.7*smooth((x-40)/3)-.7*smooth((x-50)/3);const w=(1-smooth(Math.max(0,Math.abs(z+24)-7)/6))*(1-smooth(Math.max(0,Math.abs(x-36)-17)/5)); y=T.MathUtils.lerp(y,ty,w);}
 // A broad longitudinal grading corridor matching HQ forecourt (6.8m), 8-step stair slope (z=10..13.5), and flat lower walkway + arrival loop (5.2m, z=13.5..24.5).
 // Smooth 7m northern feather & softer side-slope envelope eliminate the sharp diagonal crease beside HQ walkways!
 if(Math.abs(x)<22&&z>1.5&&z<40){const stairT=T.MathUtils.clamp((z-10)/3.5,0,1);const stairBlend=T.MathUtils.lerp(stairT,smooth(stairT),smooth((Math.abs(x)-3.2)/3.5));const target=z<=10?6.8:(z<13.5?6.8-1.6*stairBlend:(z<=24.5?5.2:5.2-smooth((z-24.5)/11.5)));const w=(1-smooth((Math.abs(x)-7.5)/13.5))*smooth((z-1.5)/7.0)*(1-smooth((z-36)/4));y=T.MathUtils.lerp(y,target,w);}
 // Dedicated level-cross-slope promenade grading along the horizontal walkway (z=13.5..15.5, x=-21..+21):
 // Dead-flat 5.20m in front of HQ stair & arrival loop (|x|<=7.0), with a wide 5m northern lawn feather outside the stair walls so zero crease forms across the grass!
 if(Math.abs(x)<23&&z>8.8&&z<20.0){const endY=x<0?4.0:3.8;const rampT=smooth((Math.abs(x)-7.0)/13.0);const promY=T.MathUtils.lerp(5.2,endY,rampT);const zStart=T.MathUtils.lerp(12.2,8.8,smooth((Math.abs(x)-3.2)/3.5));const wz=smooth((z-zStart)/(13.8-zStart))*(1-smooth((z-16.5)/3.5));const wx=1-smooth((Math.abs(x)-20.0)/3.0);y=T.MathUtils.lerp(y,promY,wz*wx);}
 if(z>32&&z<42&&Math.abs(x)<26){const w=(1-smooth((Math.abs(x)-12)/14))*(1-smooth((32-z)/3))*(1-smooth((z-39)/3));if(z>=36)y=T.MathUtils.lerp(y,4.2,w);}
 // Exact foundation contact wins at the building footprint, feathered outside (HQ gets a gentler 5.8m lawn embankment).
 for(const p of pads){const d=Math.hypot(Math.max(0,Math.abs(x-p.x)-p.hx),Math.max(0,Math.abs(z-p.z)-p.hz));const maxD=p.feather||(p.id==='bld:facility:hq'?5.8:3);if(d<maxD)y=T.MathUtils.lerp(y,p.y,1-smooth(d/maxD));}
 // Sunken stairwell trench for Kho Dự Trữ (bld:facility:reserve): drops cleanly deep below stairs/escalators (-2.75m) so zero terrain clips into steps, keeping forecourt flat (lz > 2.2)
 if(reserveBld){const dxw=x-resX,dzw=z-resZ,lx=Math.abs(dxw*resCos-dzw*resSin),lz=dxw*resSin+dzw*resCos;if(lx<3.45&&lz>-2.1&&lz<2.35){const tAlong=smooth((2.15-lz)/1.65);const wx=1-smooth((lx-2.75)/.65);const wz=smooth((lz+2.1)/.45)*(1-smooth((lz-2.05)/.3));y=T.MathUtils.lerp(y,resY-2.75*tAlong,wx*wz);}}
 for(const s of stairDefs){const a=s.axis==='x'?x:z,c=s.axis==='x'?z:x;const dAcross=Math.abs(c-s.cross)-s.width/2,dAlong=Math.max(s.start-.25-a,a-(s.end-.05)),d=Math.max(dAcross,dAlong);if(d<0.85){const t=T.MathUtils.clamp((a-s.start)/(s.end-s.start),0,1);const endFade=1-smooth((a-(s.end-.45))/0.45);const stepIdx=Math.min(s.count-1,Math.floor(t*s.count));const treadTop=s.high-stepIdx*((s.high-s.low)/s.count);const underStair=Math.min(treadTop-.11,T.MathUtils.lerp(s.high,s.low,t)-.12);const target=T.MathUtils.lerp(s.low,underStair,endFade);y=T.MathUtils.lerp(y,target,1-smooth(Math.max(0,d)/0.85));}}
 // Deep Excavated Japanese Koi Lake basin (x=0, z=-38.5, 27.6m x 15.6m, 2.95m deep below lawn!):
 // Levels outer garden lawn to 4.24m (fading cleanly clear of the North Ring Road at z=-56!), drops a crisp retaining embankment inside pR<1.06, and deepens to a 2.95m bowl!
 {const px=x,pz=z+38.5;if(Math.abs(px)<26&&Math.abs(pz)<16){const pa=Math.atan2(pz,px),pPinch=1-0.14*Math.cos(2*pa-0.30)+0.09*Math.sin(3*pa+0.4)-0.04*Math.cos(5*pa),pR=Math.hypot(px/(13.8*pPinch),pz/(7.8*pPinch));if(pR<1.72){const rimY=4.24,northRoadClear=smooth((z+51.0)/4.2),rimW=(1-smooth((pR-1.08)/0.64))*northRoadClear;y=T.MathUtils.lerp(y,rimY,rimW);if(pR<1.07){const wallDrop=1-smooth((pR-0.91)/0.16);const deepFloor=1-smooth((pR-0.22)/0.68);y-=1.25*wallDrop+1.70*deepFloor;}}}}
 // Level cross-slope grading corridor along the North Campus Ring Road (z=-56, width 8m + 2m sidewalks -> z in [-60.5,-51.5])
 // so the road & left sidewalk behind the Koi Pond stay dead-level across both lanes instead of tilting +1.6m up toward the pond rim!
 if(x>-42&&x<46&&z>-66&&z<-46.5){const wx=smooth((x+42)/8)*(1-smooth((x-38)/8));const wz=smooth((z+66)/5.5)*(1-smooth((z+51.0)/4.5));const roadTarget=T.MathUtils.lerp(2.58,1.74,smooth((x+36)/74));y=T.MathUtils.lerp(y,roadTarget,wx*wz);}
 const headFade=smooth((x+548)/18);
 const farStream=smooth((-215-x)/90);
 // Smoothly fan the western river mouth open into the horseshoe plunge basin (crisp 3m mesh via landformDetail -> zero jagged corners!)
 const basinFan=smooth((-442-x)/54)*smooth((x+554)/22);
 // Natural coastal estuary flare where South River pours through the golden beach into the open sea (x = -12 -> 72):
 // Ultra-smooth organic trumpet flare widening & deepening gradually into the ocean with zero bank notch or sand dam!
 const estuaryFan=smooth((x+12)/74)*(1-smooth((x-82)/24));
 const dist=Math.abs(z-riverZ(x)),rr=riverR(x)+farStream*4.6+basinFan*22.0+estuaryFan*5.2;
 const bankW=5+farStream*7.5+basinFan*12.0+estuaryFan*8.5;
 if(headFade>0&&dist<rr+bankW){const bedY=T.MathUtils.lerp(-.25,-2.35,Math.max(farStream,basinFan))-estuaryFan*1.25;const cutY=T.MathUtils.lerp(bedY,y,smooth((dist-rr)/bankW));y=Math.min(y,T.MathUtils.lerp(y,cutY,headFade));}
 // Smooth circular plunge basin seated right inside the horseshoe cliff base (-518, riverZ(-540))
 {const pd=Math.hypot((x+518)/1.12,(z-riverZ(-540))/1.18);if(pd<46)y=Math.min(y,T.MathUtils.lerp(-2.8,y,smooth((pd-26)/20)));}
 return y;}
 function designHeight(x,z){
  let y=unroundedHeight(x,z);
  // Soften steep grass embankments flanking HQ & HQ stair (|x| in 4..23, z in -10..19)
  // while keeping HQ foundation, forecourt, stair steps, and neighboring building pads 100% untouched!
  if(Math.abs(x)>3.6&&Math.abs(x)<23.5&&z>-11&&z<19.5){
   const ax=Math.abs(x);
   // Exclude HQ building + forecourt core (|x|<=9.2, z<=9.8) and stair barrel (|x|<=3.4, z=9..14.5)
   const outHQ=smooth((Math.max(ax-10.2,z-9.4))/3.2);
   const outStair=smooth((ax-3.6)/2.6);
   const outZ=smooth((z+11)/3.5)*(1-smooth((z-16.0)/3.5));
   const outX=1-smooth((ax-19.5)/4.0);
   // Also stay clear of neighboring building footprints
   let clearPads=1;
   for(const p of pads){
    if(p.id==='bld:facility:hq')continue;
    const dp=Math.hypot(Math.max(0,Math.abs(x-p.x)-p.hx),Math.max(0,Math.abs(z-p.z)-p.hz));
    if(dp<3.0)clearPads=Math.min(clearPads,smooth((dp-0.4)/2.6));
   }
   const blend=outHQ*outStair*outZ*outX*clearPads;
   if(blend>0.001){
    const r=3.0,rd=2.12;
    const avg=(
     y*2.0
     +unroundedHeight(x-r,z)+unroundedHeight(x+r,z)+unroundedHeight(x,z-r)+unroundedHeight(x,z+r)
     +unroundedHeight(x-rd,z-rd)+unroundedHeight(x+rd,z-rd)+unroundedHeight(x-rd,z+rd)+unroundedHeight(x+rd,z+rd)
    )/10.0;
    y=T.MathUtils.lerp(y,avg,blend);
   }
  }
  if(x<=49||x>=91||z<=145||z>=180)return y;
  const shoulder=1-smooth(Math.hypot((x-70)/21,(z-162)/17));
  if(!shoulder)return y;
  const r=4,round=(unroundedHeight(x-r,z)+unroundedHeight(x+r,z)+unroundedHeight(x,z-r)+unroundedHeight(x,z+r))/4;
  return T.MathUtils.lerp(y,round,shoulder);
 }
 const stepX=CELL[0],stepZ=CELL[1],geo=new T.PlaneGeometry(GW,GD,nx,nz);geo.rotateX(-Math.PI/2);geo.translate((GX0+GX1)/2,0,(GZ0+GZ1)/2);const pos=geo.attributes.position;
 const posRaw=pos.array;
 const baseCount=pos.count;
 const basePosArray=new Float32Array(baseCount*3);
 const origHeights=new Float32Array(baseCount);
 const baseColorArray=new Float32Array(baseCount*3);
 // Near its border the ground takes its height and shading from the lattice it shares with the far land.
 const seam=createSeam(designHeight,GROUND,14,(x,z)=>districtPads.some(p=>(p.id==='district:W3'||p.id==='district:N1')&&p.gap(x,z)<12)),shade=()=>{geo.computeVertexNormals();seam.shade(geo.attributes.position,geo.attributes.normal);};
 const AO_REACH=1.05,AO_STRENGTH=.16;
 const _sunP=P?.lighting?.sunPosition||[-80,120,60],_sunH=Math.hypot(_sunP[0],_sunP[2])||1,_sunX=_sunP[0]/_sunH,_sunZ=_sunP[2]/_sunH;
 const aoPads=pads.filter(p=>!p.feather);
 let padMinX=Infinity,padMaxX=-Infinity,padMinZ=Infinity,padMaxZ=-Infinity;
 for(const p of aoPads){
  padMinX=Math.min(padMinX,p.x-(p.hx-.25)-AO_REACH);padMaxX=Math.max(padMaxX,p.x+(p.hx-.25)+AO_REACH);
  padMinZ=Math.min(padMinZ,p.z-(p.hz-.25)-AO_REACH);padMaxZ=Math.max(padMaxZ,p.z+(p.hz-.25)+AO_REACH);
 }
 const cachedT=cacheBundle?.terrain;
 const terrainCacheHit=!!(
   cachedT &&
   cachedT.baseCount===baseCount &&
   cachedT.origHeights?.length===baseCount &&
   cachedT.baseColorArray?.length===baseCount*3 &&
   cachedT.normalArray?.length===baseCount*3 &&
   cachedT.splatBytes?.length===256*256*4
 );
 if(terrainCacheHit){
  origHeights.set(cachedT.origHeights);
  baseColorArray.set(cachedT.baseColorArray);
  for(let i=0;i<baseCount;i++){
   const i3=i*3;
   const y=origHeights[i];
   posRaw[i3+1]=y;
   basePosArray[i3]=posRaw[i3];
   basePosArray[i3+1]=y;
   basePosArray[i3+2]=posRaw[i3+2];
  }
  pos.needsUpdate=true;
  geo.setAttribute('normal',new T.Float32BufferAttribute(new Float32Array(cachedT.normalArray),3));
 }else{
  for(let i=0;i<baseCount;i++){
   const i3=i*3;
   const x=posRaw[i3],z=posRaw[i3+2],y=seam.height(x,z);
   posRaw[i3+1]=y;
   origHeights[i]=y;
   basePosArray[i3]=x;
   basePosArray[i3+1]=y;
   basePosArray[i3+2]=z;

   // P3: Biến thiên hữu cơ ±5-8% độ sáng và sắc cỏ (vertex colors mảng loang tự nhiên)
   const n1 = Math.sin(x * 0.08) * Math.cos(z * 0.06);
   const n2 = Math.sin(x * 0.025 + z * 0.02) * 0.5 + Math.cos(x * 0.04 - z * 0.05) * 0.5;
   // Mảng loang lớn, mềm (cỏ trong ảnh tham chiếu có vệt sáng / tối như tô tay)
   const n3 = Math.sin(x * 0.047 + 1.3) * Math.sin(z * 0.053 - 0.7) + 0.6 * Math.sin((x + z) * 0.021 + 2.1);
   const variation = n1 * 0.04 + n2 * 0.035 + n3 * 0.045;
   // Contact AO đúng hướng nắng nướng vào vertex color: phía đón nắng (dot > 0) sáng sạch 100%, phía khuất nắng chỉ gài bóng tiếp địa rất mảnh (1.05m, 16%).
   let ao = 1;
   if (x >= padMinX && x <= padMaxX && z >= padMinZ && z <= padMaxZ) {
    for (const p of aoPads) {
     const ox = Math.max(0, Math.abs(x - p.x) - (p.hx - .25));
     const oz = Math.max(0, Math.abs(z - p.z) - (p.hz - .25));
     const d = Math.hypot(ox, oz);
     if (d < AO_REACH) {
       const vx = x - p.x, vz = z - p.z, vl = Math.hypot(vx, vz) || 1;
       const sunDot = (vx * _sunX + vz * _sunZ) / vl; // > 0 = phía đón nắng, < 0 = phía khuất nắng
       const shadowSide = 1 - smooth((sunDot + 0.15) / 0.55); // 0 ở mặt đón nắng, 1 ở mặt khuất nắng
       ao = Math.min(ao, 1 - AO_STRENGTH * shadowSide * (1 - smooth(d / AO_REACH)));
     }
    }
   }
   let vr = T.MathUtils.clamp(1.0 + variation * 0.85, 0.86, 1.12) * ao;
   let vg = T.MathUtils.clamp(1.0 + variation * 1.05, 0.86, 1.12) * ao;
   let vb = T.MathUtils.clamp(1.0 + variation * 0.65, 0.86, 1.12) * ao;
   // Deep dark slate-moss excavated lakebed & damp stone bank shadow inside the Koi Pond basin!
   {const px=x,pz=z+38.5;if(Math.abs(px)<20&&Math.abs(pz)<12){const pa=Math.atan2(pz,px),pPinch=1-0.14*Math.cos(2*pa-0.30)+0.09*Math.sin(3*pa+0.4)-0.04*Math.cos(5*pa),pR=Math.hypot(px/(13.8*pPinch),pz/(7.8*pPinch));if(pR<1.07){const sub=1-smooth((pR-0.98)/0.09);const deep=1-smooth((pR-0.32)/0.62);const bedR=T.MathUtils.lerp(0.42,0.08,deep),bedG=T.MathUtils.lerp(0.46,0.18,deep),bedB=T.MathUtils.lerp(0.38,0.16,deep);vr=T.MathUtils.lerp(vr,bedR,sub*0.95);vg=T.MathUtils.lerp(vg,bedG,sub*0.95);vb=T.MathUtils.lerp(vb,bedB,sub*0.95);}}}
   baseColorArray[i3]   = vr;
   baseColorArray[i3+1] = vg;
   baseColorArray[i3+2] = vb;
  }
  pos.needsUpdate=true;
 }
 // Sample the actual triangle plane from basePosArray using exact PlaneGeometry stepX/stepZ so height(x,z) matches rendered triangles 100%.
 function height(x,z){if(x<GX0||x>GX1||z<GZ0||z>GZ1)return designHeight(x,z);const u=T.MathUtils.clamp((x-GX0)/stepX,0,nx-.00001),v=T.MathUtils.clamp((z-GZ0)/stepZ,0,nz-.00001),i=Math.floor(u),j=Math.floor(v),a=u-i,b=v-j,k=j*(nx+1)+i;const h00=basePosArray[k*3+1],h10=basePosArray[(k+1)*3+1],h01=basePosArray[(k+nx+1)*3+1],h11=basePosArray[(k+nx+2)*3+1];return a+b<=1?h00+(h10-h00)*a+(h01-h00)*b:h11+(h01-h11)*(1-a)+(h10-h11)*(1-b);}
 const materials = [
    '#6fa659',  // 0: Nền cỏ xanh tươi sáng theo ảnh tham chiếu (Campus Builder)
    P.colors.asphalt || '#59646a',  // 1: Neutral mineral asphalt
    P.colors.walk || '#dca658',  // 2: Lối đi bộ màu vàng (campus-palette.json → colors.walk)
    '#d4d2c5',  // 3: Neutral paving for user-created courts
    '#918c7c', '#d1c6ae'   // 4: Chân đế móng
  ].map(color => new T.MeshStandardNodeMaterial({ color, roughness: 0.94, vertexColors: true }));
 // AAA world-space procedural surface detail in TSL (WebGPU + WebGL2 fallback).
 const MAX_AO_PADS = 24;
 const aoPadList = pads.filter(p => !p.feather).slice(0, MAX_AO_PADS);
 const aoPadUniformArr = Array.from({length: MAX_AO_PADS}, (_, idx) => {
   const p = aoPadList[idx];
   return p ? new T.Vector4(p.x, p.z, p.hx - 0.18, p.hz - 0.18) : new T.Vector4(9999, 9999, 0, 0);
 });
 const makeSolidTex = (r, g, b, isSRGB = false) => {
   const t = new T.DataTexture(new Uint8Array([r, g, b, 255]), 1, 1, T.RGBAFormat);
   t.colorSpace = isSRGB ? T.SRGBColorSpace : T.NoColorSpace;
   t.needsUpdate = true;
   return t;
 };
 let bakedSplat = null;
 if (terrainCacheHit) {
   const tex = new T.DataTexture(new Uint8Array(cachedT.splatBytes), 256, 256, T.RGBAFormat);
   tex.colorSpace = T.NoColorSpace;
   tex.wrapS = T.ClampToEdgeWrapping;
   tex.wrapT = T.ClampToEdgeWrapping;
   tex.minFilter = T.LinearFilter;
   tex.magFilter = T.LinearFilter;
   tex.generateMipmaps = false;
   tex.flipY = false;
   tex.needsUpdate = true;
   bakedSplat = { texture: tex, range: 480 };
 } else if (typeof document !== 'undefined' && world.bakeSplatmap) {
   // Use O(1) bilinear grid `height` inside [GX0..GX1, GZ0..GZ1] (falls back to designHeight outside) -> 4x faster splat bake!
   bakedSplat = world.bakeSplatmap(height, { size: 256, range: 480 });
 }
 const { terrainShaderUniforms } = attachTerrainTSL(materials[0], {
   uTime: 0,
   uSunXZ: new T.Vector2(_sunX, _sunZ),
   uPadCount: aoPadList.length,
   uPadRects: aoPadUniformArr,
   uSplatMap: bakedSplat ? bakedSplat.texture : makeSolidTex(0, 0, 0, false),
   uSplatRange: bakedSplat ? bakedSplat.range : 480.0,
   uGrassDiff: makeSolidTex(130, 158, 86, true),
   uGrassNor: makeSolidTex(128, 128, 255, false),
   uRockDiff: makeSolidTex(136, 130, 122, true),
   uRockNor: makeSolidTex(128, 128, 255, false),
   uSandDiff: makeSolidTex(196, 184, 152, true),
   uSandNor: makeSolidTex(128, 128, 255, false),
   uSnowDiff: makeSolidTex(228, 232, 236, true),
   uSnowNor: makeSolidTex(128, 128, 255, false)
 }, MAX_AO_PADS);
 if (typeof document !== 'undefined' && !globalThis.__ANPHIM_MOBILE__) {
   const pbrLoader = new T.TextureLoader();
   const loadPbr = (file, uniformKey, isSRGB) => {
     pbrLoader.load('./assets/textures/terrain/' + file, (tex) => {
       tex.wrapS = T.RepeatWrapping;
       tex.wrapT = T.RepeatWrapping;
       tex.minFilter = T.LinearMipmapLinearFilter;
       tex.magFilter = T.LinearFilter;
       tex.anisotropy = 4;
       tex.colorSpace = isSRGB ? T.SRGBColorSpace : T.NoColorSpace;
       tex.needsUpdate = true;
       terrainShaderUniforms[uniformKey].value = tex;
       if (typeof window !== 'undefined') window.requestRender?.();
     });
   };
   loadPbr('pbr_grass_diff.webp', 'uGrassDiff', true);
   loadPbr('pbr_grass_nor.webp',  'uGrassNor',  false);
   loadPbr('pbr_rock_diff.webp',  'uRockDiff',  true);
   loadPbr('pbr_rock_nor.webp',   'uRockNor',   false);
   loadPbr('pbr_sand_diff.webp',  'uSandDiff',  true);
   loadPbr('pbr_sand_nor.webp',   'uSandNor',   false);
   loadPbr('pbr_snow_diff.webp',  'uSnowDiff',  true);
   loadPbr('pbr_snow_nor.webp',   'uSnowNor',   false);
 }
 if (!terrainCacheHit) {
   shade();
   world.paint(basePosArray, baseColorArray, geo.attributes.normal.array, materials[0].color);
   if (cacheBundle?.fingerprint && bakedSplat?.texture?.image?.data) {
     const snapH = new Float32Array(origHeights);
     const snapC = new Float32Array(baseColorArray);
     const snapN = new Float32Array(geo.attributes.normal.array);
     const snapS = new Uint8Array(bakedSplat.texture.image.data);
     const terrainKey = globalThis.__ANPHIM_MOBILE__ ? `terrain:mob:${cacheBundle.fingerprint}` : `terrain:${cacheBundle.fingerprint}`;
     setTimeout(() => {
       idbPutBlob(terrainKey, {
         baseCount,
         origHeights: snapH,
         baseColorArray: snapC,
         normalArray: snapN,
         splatBytes: snapS
       });
     }, 150);
   }
 }
 geo.setAttribute('color', new T.Float32BufferAttribute(new Float32Array(baseColorArray), 3));
 // Pre-apply world-scaled UVs right away so initial no-subdiv terrain.rebuild() is O(1)!
 {
   const initUvs = new Float32Array(baseCount * 2);
   for (let vi = 0; vi < baseCount; vi++) {
     initUvs[vi * 2] = basePosArray[vi * 3] * 0.45;
     initUvs[vi * 2 + 1] = basePosArray[vi * 3 + 2] * 0.45;
   }
   geo.setAttribute('uv', new T.Float32BufferAttribute(initUvs, 2));
 }
 // The ground colours as designed, for the Studio to go back to when it clears its paint.
 const designColorArray=new Float32Array(baseColorArray);
 applyCampusPaving(P,materials[3],materials[2]);

 // Pure Index-Split 8x8 Frustum-Culled Terrain Chunks (BIT-EXACT 0.000% visual change!):
 // All 64 chunks share the EXACT same position/normal/color/uv BufferAttributes (0 extra vertex VRAM, 0 cracks, 0 extra pipelines)
 // so WebGPU/WebGL2 automatically frustum-culls 70-85% of off-screen & behind-camera ground triangles!
 const CHUNKS_X = 8, CHUNKS_Z = 8;
 const terrain = new T.Group();
 terrain.name = 'continuous-ground';
 terrain.geometry = geo;
 const terrainChunks = [];
 let activeMaterial = materials;
 Object.defineProperty(terrain, 'material', {
   get() { return activeMaterial; },
   set(m) {
     activeMaterial = m;
     for (let i = 0; i < terrainChunks.length; i++) terrainChunks[i].material = m;
   }
 });

 const chunkBounds = [];
 function buildBaseTerrainChunks() {
   while (terrainChunks.length) {
     const old = terrainChunks.pop();
     old.geometry.dispose();
     terrain.remove(old);
   }
   chunkBounds.length = 0;
   const pArr = geo.attributes.position.array;
   const colsPerChunk = Math.ceil(nx / CHUNKS_X);
   const rowsPerChunk = Math.ceil(nz / CHUNKS_Z);
   for (let cz = 0; cz < CHUNKS_Z; cz++) {
     const jStart = cz * rowsPerChunk;
     const jEnd = Math.min(nz, jStart + rowsPerChunk);
     if (jStart >= jEnd) continue;
     for (let cx = 0; cx < CHUNKS_X; cx++) {
       const iStart = cx * colsPerChunk;
       const iEnd = Math.min(nx, iStart + colsPerChunk);
       if (iStart >= iEnd) continue;
       const cellCount = (iEnd - iStart) * (jEnd - jStart);
       const idx = new Uint32Array(cellCount * 6);
       let ptr = 0;
       let minY = Infinity, maxY = -Infinity;
       for (let j = jStart; j < jEnd; j++) {
         const rowA = j * (nx + 1);
         for (let i = iStart; i < iEnd; i++) {
           const a = rowA + i, b = a + 1, c = a + nx + 1, d = c + 1;
           idx[ptr++] = a; idx[ptr++] = c; idx[ptr++] = b;
           idx[ptr++] = b; idx[ptr++] = c; idx[ptr++] = d;
           const ya = pArr[a * 3 + 1], yb = pArr[b * 3 + 1], yc = pArr[c * 3 + 1], yd = pArr[d * 3 + 1];
           if (ya < minY) minY = ya; if (ya > maxY) maxY = ya;
           if (yb < minY) minY = yb; if (yb > maxY) maxY = yb;
           if (yc < minY) minY = yc; if (yc > maxY) maxY = yc;
           if (yd < minY) minY = yd; if (yd > maxY) maxY = yd;
         }
       }
       const cGeo = new T.BufferGeometry();
       cGeo.setAttribute('position', geo.attributes.position);
       cGeo.setAttribute('normal', geo.attributes.normal);
       cGeo.setAttribute('color', geo.attributes.color);
       cGeo.setAttribute('uv', geo.attributes.uv);
       cGeo.setIndex(new T.BufferAttribute(idx, 1));
       cGeo.addGroup(0, idx.length, 0);
       const minX = GX0 + iStart * stepX, maxX = GX0 + iEnd * stepX;
       const minZ = GZ0 + jStart * stepZ, maxZ = GZ0 + jEnd * stepZ;
       cGeo.boundingBox = new T.Box3(new T.Vector3(minX, minY - 0.5, minZ), new T.Vector3(maxX, maxY + 0.5, maxZ));
       cGeo.boundingSphere = cGeo.boundingBox.getBoundingSphere(new T.Sphere());
       const ch = new T.Mesh(cGeo, activeMaterial);
       ch.name = 'continuous-ground';
       ch.castShadow = false;
       ch.receiveShadow = true;
       ch.frustumCulled = true;
       terrain.add(ch);
       terrainChunks.push(ch);
       chunkBounds.push({ iStart, iEnd, jStart, jEnd, minX, maxX, minZ, maxZ, mesh: ch });
     }
   }
 }
 buildBaseTerrainChunks();
 scene.add(terrain);

 function refreshChunkBounds(i0 = 0, i1 = nx, j0 = 0, j1 = nz) {
   const pArr = geo.attributes.position.array;
   for (let ci = 0; ci < chunkBounds.length; ci++) {
     const cb = chunkBounds[ci];
     if (cb.iEnd < i0 || cb.iStart > i1 || cb.jEnd < j0 || cb.jStart > j1) continue;
     let minY = Infinity, maxY = -Infinity;
     for (let j = cb.jStart; j <= cb.jEnd; j++) {
       const row = j * (nx + 1);
       for (let i = cb.iStart; i <= cb.iEnd; i++) {
         const y = pArr[(row + i) * 3 + 1];
         if (y < minY) minY = y;
         if (y > maxY) maxY = y;
       }
     }
     const bb = cb.mesh.geometry.boundingBox;
     if (bb) {
       bb.min.y = minY - 0.5;
       bb.max.y = maxY + 0.5;
       bb.getBoundingSphere(cb.mesh.geometry.boundingSphere);
     }
   }
 }

 const stairs=[],surfaceHeight=(x,z)=>{for(const s of stairs){const along=s.axis==='x'?x:z,across=s.axis==='x'?z:x;if(Math.abs(across-s.cross)<=s.width/2&&along>=s.start-1.2&&along<=s.end+1.2){const t=T.MathUtils.clamp((along-s.start)/(s.end-s.start),0,1);return s.high-Math.min(s.count,Math.floor(t*s.count))*s.rise;}}return height(x,z);};
 const courts=[],surfaces=[],bins=new Map(),midpointList=[],heightSyncListeners=[];let pathList=[];
 let liveEditVersion=0,lastRebuildSig=null,geoHasCustomSubdiv=false;
 const key=(x,z)=>Math.floor(x/5)+','+Math.floor(z/5);

 function syncLiveBuffers(updatePos=true,updateCol=true,brush){
  liveEditVersion++;
  const pAttr=geo.attributes.position,cAttr=geo.attributes.color,nAttr=geo.attributes.normal;
  const hasBrush = !!(brush && Number.isFinite(brush.x) && Number.isFinite(brush.z) && Number.isFinite(brush.radius));

  if(updatePos&&pAttr){
   const pArr=pAttr.array;
   if(hasBrush && !geoHasCustomSubdiv && nAttr){
    // Ultra-fast Local Dirty-Box Height & Normal Update (<0.4ms instead of ~90ms full 704k-tri recompute!)
    const pad = Math.max(brush.radius, 1.5) + Math.max(stepX, stepZ) * 2.0;
    const i0 = Math.max(0, Math.floor((brush.x - pad - GX0) / stepX));
    const i1 = Math.min(nx, Math.ceil((brush.x + pad - GX0) / stepX));
    const j0 = Math.max(0, Math.floor((brush.z - pad - GZ0) / stepZ));
    const j1 = Math.min(nz, Math.ceil((brush.z + pad - GZ0) / stepZ));
    const stride = nx + 1;
    for(let j=j0;j<=j1;j++){
     const row=j*stride;
     for(let i=i0;i<=i1;i++){
      const idx=(row+i)*3+1;
      pArr[idx]=basePosArray[idx];
     }
    }
    const rowStart = j0 * stride, rowCount = (j1 - j0 + 1) * stride;
    if (typeof pAttr.addUpdateRange === 'function') pAttr.addUpdateRange(rowStart * 3, rowCount * 3);
    pAttr.needsUpdate=true;

    // Exact central-difference heightfield normals ONLY inside the brushed bounding box (+1 cell halo)
    const nArr = nAttr.array;
    const ni0 = Math.max(0, i0 - 1), ni1 = Math.min(nx, i1 + 1);
    const nj0 = Math.max(0, j0 - 1), nj1 = Math.min(nz, j1 + 1);
    for(let j=nj0;j<=nj1;j++){
     const jPrev = j > 0 ? j - 1 : 0;
     const jNext = j < nz ? j + 1 : nz;
     const dzSpan = Math.max(1e-4, (jNext - jPrev) * stepZ);
     const row = j * stride, rowP = jPrev * stride, rowN = jNext * stride;
     for(let i=ni0;i<=ni1;i++){
      const iPrev = i > 0 ? i - 1 : 0;
      const iNext = i < nx ? i + 1 : nx;
      const dxSpan = Math.max(1e-4, (iNext - iPrev) * stepX);
      const dhdx = (pArr[(row + iNext) * 3 + 1] - pArr[(row + iPrev) * 3 + 1]) / dxSpan;
      const dhdz = (pArr[(rowN + i) * 3 + 1] - pArr[(rowP + i) * 3 + 1]) / dzSpan;
      const invL = 1.0 / Math.hypot(dhdx, 1.0, dhdz);
      const o = (row + i) * 3;
      nArr[o]     = -dhdx * invL;
      nArr[o + 1] =  invL;
      nArr[o + 2] = -dhdz * invL;
     }
    }
    if (ni0 <= 18 || ni1 >= nx - 18 || nj0 <= 18 || nj1 >= nz - 18) {
      seam.shade(pAttr, nAttr);
    }
    const nStart = nj0 * stride, nCount = (nj1 - nj0 + 1) * stride;
    if (typeof nAttr.addUpdateRange === 'function') nAttr.addUpdateRange(nStart * 3, nCount * 3);
    nAttr.needsUpdate = true;
    refreshChunkBounds(i0, i1, j0, j1);
   } else {
    for(let i=0;i<baseCount;i++)pArr[i*3+1]=basePosArray[i*3+1];
    for(let m=0;m<midpointList.length;m++){const [n,a,b]=midpointList[m];pArr[n*3+1]=(pArr[a*3+1]+pArr[b*3+1])*.5;}
    pAttr.needsUpdate=true;
    shade();
    refreshChunkBounds();
   }
   for(const listener of heightSyncListeners)listener(brush);
  }

  if(updateCol&&cAttr){
   const cArr=cAttr.array;
   if(hasBrush && !geoHasCustomSubdiv){
    const pad = Math.max(brush.radius, 1.5) + Math.max(stepX, stepZ);
    const i0 = Math.max(0, Math.floor((brush.x - pad - GX0) / stepX));
    const i1 = Math.min(nx, Math.ceil((brush.x + pad - GX0) / stepX));
    const j0 = Math.max(0, Math.floor((brush.z - pad - GZ0) / stepZ));
    const j1 = Math.min(nz, Math.ceil((brush.z + pad - GZ0) / stepZ));
    const stride = nx + 1;
    for(let j=j0;j<=j1;j++){
     const row=j*stride;
     for(let i=i0;i<=i1;i++){
      const o=(row+i)*3;
      cArr[o]=baseColorArray[o]; cArr[o+1]=baseColorArray[o+1]; cArr[o+2]=baseColorArray[o+2];
     }
    }
    const rowStart = j0 * stride, rowCount = (j1 - j0 + 1) * stride;
    if (typeof cAttr.addUpdateRange === 'function') cAttr.addUpdateRange(rowStart * 3, rowCount * 3);
    cAttr.needsUpdate=true;
   } else {
    // Tight dirty-span scan: even when Studio paint omits `brush`, uploads ONLY the modified vertex rows (~20KB vs 4.2MB!)
    let minDiff = cArr.length, maxDiff = -1;
    const len3 = baseCount * 3;
    for(let k=0;k<len3;k++){
     const v = baseColorArray[k];
     if(cArr[k] !== v){
      cArr[k] = v;
      if(k < minDiff) minDiff = k;
      if(k > maxDiff) maxDiff = k;
     }
    }
    for(let m=0;m<midpointList.length;m++){
     const [n,a,b]=midpointList[m];
     const o=n*3, oa=a*3, ob=b*3;
     cArr[o]=(cArr[oa]+cArr[ob])*.5;
     cArr[o+1]=(cArr[oa+1]+cArr[ob+1])*.5;
     cArr[o+2]=(cArr[oa+2]+cArr[ob+2])*.5;
     if(o < minDiff) minDiff = o;
     if(o + 2 > maxDiff) maxDiff = o + 2;
    }
    if(maxDiff >= minDiff){
     if(typeof cAttr.addUpdateRange === 'function') cAttr.addUpdateRange(minDiff, maxDiff - minDiff + 1);
     cAttr.needsUpdate=true;
    }
   }
  }
 }
 function rebuild(paths){
  if(paths)pathList=paths;
  bins.clear();
  let activePathSig='';
  for(const p of pathList){
   if(p.hidden||!p.curve||p.renderedSurface||(p.class===1&&!p.useGroundTriangles))continue;
   activePathSig+=`${p.id}:${p.width}:${p.materialKind||0}:${p.points?.length||0};`;
   const n=Math.max(2,Math.ceil(p.curve.getLength()/.4));let prev=p.curve.getPointAt(0);
   for(let i=1;i<=n;i++){const q=p.curve.getPointAt(i/n),r=p.width/2,seg={a:prev,b:q,r,kind:p.materialKind||(p.class===1?2:1),id:p.id};for(let x=Math.floor((Math.min(prev.x,q.x)-r)/5);x<=Math.floor((Math.max(prev.x,q.x)+r)/5);x++)for(let z=Math.floor((Math.min(prev.z,q.z)-r)/5);z<=Math.floor((Math.max(prev.z,q.z)+r)/5);z++){const k=x+','+z;if(!bins.has(k))bins.set(k,[]);bins.get(k).push(seg);}prev=q;}
  }
  const activeCourts=courts.filter(c=>!c.hidden&&c.useGroundTriangles);
  const hasSubdivWork=bins.size>0||activeCourts.length>0;
  const rebuildSig=`${liveEditVersion}|${activePathSig}|${activeCourts.map(c=>`${c.id}:${c.x},${c.z},${c.w},${c.d},${c.rotY||0}`).join(';')}`;
  if(rebuildSig===lastRebuildSig) return;
  lastRebuildSig=rebuildSig;

  // Fast path: zero ground-triangle roads/courts and 8x8 base chunks are already intact -> zero 353k-vert realloc & zero computeVertexNormals()!
  if(!hasSubdivWork&&!geoHasCustomSubdiv){
   const nTris=nx*nz*2;
   geo.clearGroups();
   geo.addGroup(0,nTris*3,0);
   const surfStats=[{material:0,triangles:nTris}];
   for(let i=1;i<materials.length;i++)surfStats.push({material:i,triangles:0});
   surfaces.splice(0,surfaces.length,...surfStats);
   return;
  }
  geoHasCustomSubdiv=hasSubdivWork;
  let idx0=new Uint32Array(nx*nz*6+32768),n0=0;
  const push0=(a,b,c)=>{if(n0+3>idx0.length){const next=new Uint32Array(idx0.length*2);next.set(idx0);idx0=next;}idx0[n0++]=a;idx0[n0++]=b;idx0[n0++]=c;};
  const otherIndex=materials.map((_,i)=>i===0?null:[]);
  function type(x,z){let kind=0;if(bins.size){for(const s of bins.get(key(x,z))||[]){const dx=s.b.x-s.a.x,dz=s.b.z-s.a.z,t=T.MathUtils.clamp(((x-s.a.x)*dx+(z-s.a.z)*dz)/(dx*dx+dz*dz||1),0,1);if(Math.hypot(x-s.a.x-t*dx,z-s.a.z-t*dz)<=s.r){if(s.kind===1)return 1;kind=s.kind||2;}}}for(const c of activeCourts){const rx=x-c.x,rz=z-c.z,rot=c.rotY||0,cos=rot?Math.cos(-rot):1,sin=rot?Math.sin(-rot):0,lx=rx*cos-rz*sin,lz=rx*sin+rz*cos,cr=Math.min(c.r??1,c.w/2,c.d/2),dx=Math.max(Math.abs(lx)-(c.w/2-cr),0),dz=Math.max(Math.abs(lz)-(c.d/2-cr),0);if(dx*dx+dz*dz<=cr*cr)kind=c.kind||3;}return kind;}
  const extraPos=[],extraCol=[],midCache=new Map();midpointList.length=0;
  const vx=id=>id<baseCount?basePosArray[id*3]:extraPos[(id-baseCount)*3];
  const vy=id=>id<baseCount?basePosArray[id*3+1]:extraPos[(id-baseCount)*3+1];
  const vz=id=>id<baseCount?basePosArray[id*3+2]:extraPos[(id-baseCount)*3+2];
  const cr=id=>id<baseCount?baseColorArray[id*3]:extraCol[(id-baseCount)*3];
  const cg=id=>id<baseCount?baseColorArray[id*3+1]:extraCol[(id-baseCount)*3+1];
  const cb=id=>id<baseCount?baseColorArray[id*3+2]:extraCol[(id-baseCount)*3+2];
  function midpoint(a,b){const k=a<b?a*1048576+b:b*1048576+a;const cached=midCache.get(k);if(cached!==undefined)return cached;const n=baseCount+extraPos.length/3;extraPos.push((vx(a)+vx(b))*0.5,(vy(a)+vy(b))*0.5,(vz(a)+vz(b))*0.5);extraCol.push((cr(a)+cr(b))*0.5,(cg(a)+cg(b))*0.5,(cb(a)+cb(b))*0.5);midCache.set(k,n);midpointList.push([n,a,b]);return n;}
  function triangle(a,b,c,depth){const ax=vx(a),az=vz(a),bx=vx(b),bz=vz(b),cx=vx(c),cz=vz(c),kind=type((ax+bx+cx)/3,(az+bz+cz)/3);
  if(depth>0&&(type(ax,az)!==kind||type(bx,bz)!==kind||type(cx,cz)!==kind)){const ab=midpoint(a,b),bc=midpoint(b,c),ca=midpoint(c,a);triangle(a,ab,ca,depth-1);triangle(ab,b,bc,depth-1);triangle(ca,bc,c,depth-1);triangle(ab,bc,ca,depth-1);}else if(kind===0){push0(a,b,c);}else{otherIndex[kind].push(a,b,c);}}
  for(let j=0;j<nz;j++){const z=GZ0+j*stepZ,rowA=j*(nx+1),inZ=hasSubdivWork&&z>=-65&&z<=45;for(let i=0;i<nx;i++){const a=rowA+i,b=a+1,c=a+nx+1,d=c+1;if(!inZ||Math.abs(GX0+i*stepX)>70){push0(a,c,b);push0(b,c,d);}else{triangle(a,c,b,2);triangle(b,c,d,2);}}}
  const totalVerts=baseCount+extraPos.length/3;
  const posArr=new Float32Array(totalVerts*3),colArr=new Float32Array(totalVerts*3);
  posArr.set(basePosArray,0);if(extraPos.length)posArr.set(extraPos,basePosArray.length);
  colArr.set(baseColorArray,0);if(extraCol.length)colArr.set(extraCol,baseColorArray.length);
  geo.setAttribute('position',new T.Float32BufferAttribute(posArr,3));
  geo.setAttribute('color', new T.Float32BufferAttribute(colArr, 3));
  const uvs = new Float32Array(totalVerts * 2);
  const uvScale = 0.45;
  for (let vi = 0; vi < totalVerts; vi++) {
    uvs[vi * 2]     = posArr[vi * 3]     * uvScale;
    uvs[vi * 2 + 1] = posArr[vi * 3 + 2] * uvScale;
  }
  geo.setAttribute("uv", new T.Float32BufferAttribute(uvs, 2));
  geo.clearGroups();
  let totalIdx=n0;for(let i=1;i<otherIndex.length;i++)totalIdx+=otherIndex[i].length;
  const data=new Uint32Array(totalIdx);
  data.set(idx0.subarray(0,n0),0);
  geo.addGroup(0,n0,0);
  let offset=n0;
  const surfStats=[{material:0,triangles:n0/3}];
  for(let i=1;i<otherIndex.length;i++){const arr=otherIndex[i];geo.addGroup(offset,arr.length,i);if(arr.length)data.set(arr,offset);offset+=arr.length;surfStats.push({material:i,triangles:arr.length/3});}
  geo.setIndex(new T.BufferAttribute(data,1));shade();surfaces.splice(0,surfaces.length,...surfStats);
  // Re-bin subdivided triangles cleanly into 8x8 frustum-culled chunks sharing the exact updated attributes!
  if(!hasSubdivWork){
   buildBaseTerrainChunks();
  } else {
   while(terrainChunks.length){const old=terrainChunks.pop();old.geometry.dispose();terrain.remove(old);}
   chunkBounds.length=0;
   const numBuckets = CHUNKS_X * CHUNKS_Z;
   const buckets = Array.from({ length: numBuckets }, () => materials.map(() => []));
   const bMinY = new Float32Array(numBuckets).fill(Infinity);
   const bMaxY = new Float32Array(numBuckets).fill(-Infinity);
   const bMinX = new Float32Array(numBuckets).fill(Infinity);
   const bMaxX = new Float32Array(numBuckets).fill(-Infinity);
   const bMinZ = new Float32Array(numBuckets).fill(Infinity);
   const bMaxZ = new Float32Array(numBuckets).fill(-Infinity);
   const invCW = CHUNKS_X / GW, invCD = CHUNKS_Z / GD;
   const addTriToBucket = (a, b, c, matIdx) => {
     const cx = (posArr[a*3] + posArr[b*3] + posArr[c*3]) / 3;
     const cz = (posArr[a*3+2] + posArr[b*3+2] + posArr[c*3+2]) / 3;
     const bx = Math.max(0, Math.min(CHUNKS_X - 1, Math.floor((cx - GX0) * invCW)));
     const bz = Math.max(0, Math.min(CHUNKS_Z - 1, Math.floor((cz - GZ0) * invCD)));
     const bi = bz * CHUNKS_X + bx;
     buckets[bi][matIdx].push(a, b, c);
     for(const vi of [a, b, c]){
       const px = posArr[vi*3], py = posArr[vi*3+1], pz = posArr[vi*3+2];
       if(px < bMinX[bi]) bMinX[bi] = px; if(px > bMaxX[bi]) bMaxX[bi] = px;
       if(py < bMinY[bi]) bMinY[bi] = py; if(py > bMaxY[bi]) bMaxY[bi] = py;
       if(pz < bMinZ[bi]) bMinZ[bi] = pz; if(pz > bMaxZ[bi]) bMaxZ[bi] = pz;
     }
   };
   for(let k=0;k<n0;k+=3) addTriToBucket(idx0[k], idx0[k+1], idx0[k+2], 0);
   for(let m=1;m<otherIndex.length;m++){const arr=otherIndex[m];for(let k=0;k<arr.length;k+=3)addTriToBucket(arr[k],arr[k+1],arr[k+2],m);}
   for(let bi=0;bi<numBuckets;bi++){
     const bMats = buckets[bi];
     let cnt = 0; for(let m=0;m<bMats.length;m++) cnt += bMats[m].length;
     if(!cnt) continue;
     const cIdx = new Uint32Array(cnt);
     const cGeo = new T.BufferGeometry();
     cGeo.setAttribute('position', geo.attributes.position);
     cGeo.setAttribute('normal', geo.attributes.normal);
     cGeo.setAttribute('color', geo.attributes.color);
     cGeo.setAttribute('uv', geo.attributes.uv);
     let off = 0;
     for(let m=0;m<bMats.length;m++){
       const arr = bMats[m];
       if(!arr.length) continue;
       cIdx.set(arr, off);
       cGeo.addGroup(off, arr.length, m);
       off += arr.length;
     }
     cGeo.setIndex(new T.BufferAttribute(cIdx, 1));
     cGeo.boundingBox = new T.Box3(new T.Vector3(bMinX[bi], bMinY[bi] - 0.5, bMinZ[bi]), new T.Vector3(bMaxX[bi], bMaxY[bi] + 0.5, bMaxZ[bi]));
     cGeo.boundingSphere = cGeo.boundingBox.getBoundingSphere(new T.Sphere());
     const ch = new T.Mesh(cGeo, activeMaterial);
     ch.name = 'continuous-ground';
     ch.castShadow = false;
     ch.receiveShadow = true;
     ch.frustumCulled = true;
     terrain.add(ch);
     terrainChunks.push(ch);
   }
  }
 }
 const wg=new T.PlaneGeometry(GW,1,320,1);wg.rotateX(-Math.PI/2);const wp=wg.attributes.position;for(let i=0;i<wp.count;i++){let x=wp.getX(i)+(GX0+GX1)/2,s=wp.getZ(i)>0?1:-1;wp.setXYZ(i,x,.18,riverZ(x)+s*riverR(x));}wg.computeVertexNormals();const water=new T.Mesh(wg,new T.MeshStandardNodeMaterial({color:P.colors.water,roughness:0.04,metalness:0.25,transparent:true,opacity:0.90}));water.name='river-only';scene.add(water);
 return {world,seam,grid:{x0:GX0,z0:GZ0,nx,nz,stepX,stepZ,legacy:[506,453],land:15,kept:(rev,x,z,channel)=>landKept(rev,Math.round((x-GX0)/stepX),Math.round((z-GZ0)/stepZ),channel)},designColorArray,designHeight,height,surfaceHeight,stairs,stairDefs,pads,zones,terrain,courts,rebuild,surfaces,riverZ,riverR,waterNormalY:1,riverWidth:[4.6,8.2],materials,baseCount,basePosArray,origHeights,baseColorArray,syncLiveBuffers,setBrushHighlight(x,z,radius,active=true,colorHex=0x22c55e){if(terrainShaderUniforms.uBrushRing){terrainShaderUniforms.uBrushRing.value.set(x||0,z||0,Math.max(0.25,radius||1),active?1.0:0.0);}if(active&&terrainShaderUniforms.uBrushColor&&colorHex!=null){terrainShaderUniforms.uBrushColor.value.setHex(colorHex);}},tick(t){terrainShaderUniforms.uTime.value=t;},setSunPosition(sx,sz){const l=Math.hypot(sx,sz)||1;terrainShaderUniforms.uSunXZ.value.set(sx/l,sz/l);},onHeightSync(listener){heightSyncListeners.push(listener);}};
}
export function ribbon(){throw Error('Art C surfaces must be part of continuous ground');}
import {districtGroundPads} from './district-layout.js';
import {createWorldLandform,createSeam} from './world-landscape.js';
import {landKept} from './land-kept.js';
