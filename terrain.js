import * as T from 'three';
import {applyCampusPaving} from './paving-pattern.js';
export function createTerrain(scene,P,L){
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
 const CELL=[380/506,340/453],nx=632,nz=557,GROUND=[-190,-170,-190+nx*CELL[0],-170+nz*CELL[1]],[GX0,GZ0,GX1,GZ1]=GROUND,GW=GX1-GX0,GD=GZ1-GZ0,world=createWorldLandform(L,{riverZ,fine:GROUND});
 const stairDefs=[{id:'HQ arrival stair',axis:'z',cross:0,start:10,end:13.5,high:6.8,low:5.2,count:8,width:5.0}];
 const zones=[{id:'forecourt',x:0,z:6,hx:10.5,hz:4,y:6.8},{id:'commons',x:0,z:-21,hx:10,hz:4,y:5.2},{id:'admin',x:-26,z:-21,hx:12.5,hz:11.5,y:4},{id:'finance',x:-28.5,z:14,hx:11.5,hz:13.5,y:4},{id:'it',x:33.5,z:11.5,hx:13.5,hz:11.5,y:3.8},...pads];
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
 if(Math.abs(x)<21&&z>6&&z<40){const target=z<=10?6.8:(z<13.5?6.8-1.6*T.MathUtils.clamp((z-10)/3.5,0,1):(z<=24.5?5.2:5.2-smooth((z-24.5)/11.5)));const w=(1-smooth((Math.abs(x)-11.5)/9.5))*smooth((z-6)/2.5)*(1-smooth((z-36)/4));y=T.MathUtils.lerp(y,target,w);}
 // Dedicated level-cross-slope promenade grading along the horizontal walkway (z=13.5..15.5, x=-21..+21):
 // Dead-flat 5.20m in front of HQ stair & arrival loop (|x|<=7.0), then one long silky-even monotonic ramp to Finance (4.0m) & IT (3.8m) with ZERO hump or sideways tilt!
 if(Math.abs(x)<23&&z>13.0&&z<19.0){const endY=x<0?4.0:3.8;const rampT=smooth((Math.abs(x)-7.0)/13.0);const promY=T.MathUtils.lerp(5.2,endY,rampT);const wz=smooth((z-13.0)/0.5)*(1-smooth((z-16.0)/3.0));const wx=1-smooth((Math.abs(x)-20.0)/3.0);y=T.MathUtils.lerp(y,promY,wz*wx);}
 if(z>32&&z<42&&Math.abs(x)<26){const w=(1-smooth((Math.abs(x)-12)/14))*(1-smooth((32-z)/3))*(1-smooth((z-39)/3));if(z>=36)y=T.MathUtils.lerp(y,4.2,w);}
 // Exact foundation contact wins at the building footprint, feathered outside.
 for(const p of pads){const d=Math.hypot(Math.max(0,Math.abs(x-p.x)-p.hx),Math.max(0,Math.abs(z-p.z)-p.hz));const maxD=p.feather||3;if(d<maxD)y=T.MathUtils.lerp(y,p.y,1-smooth(d/maxD));}
 // Sunken stairwell trench for Kho Dự Trữ (bld:facility:reserve): drops cleanly deep below stairs/escalators (-2.75m) so zero terrain clips into steps, keeping forecourt flat (lz > 2.2)
 {const res=L.buildings.find(b=>b.id==='bld:facility:reserve');if(res){const rx=res.position[0],rz=res.position[2],ry=res.position[1],rot=res.rotationY||0,c=Math.cos(rot),s=Math.sin(rot);const dxw=x-rx,dzw=z-rz,lx=Math.abs(dxw*c-dzw*s),lz=dxw*s+dzw*c;if(lx<3.45&&lz>-2.1&&lz<2.35){const tAlong=smooth((2.15-lz)/1.65);const wx=1-smooth((lx-2.75)/.65);const wz=smooth((lz+2.1)/.45)*(1-smooth((lz-2.05)/.3));y=T.MathUtils.lerp(y,ry-2.75*tAlong,wx*wz);}}}
 for(const s of stairDefs){const a=s.axis==='x'?x:z,c=s.axis==='x'?z:x;const dAcross=Math.abs(c-s.cross)-s.width/2,dAlong=Math.max(s.start-.25-a,a-(s.end-.05)),d=Math.max(dAcross,dAlong);if(d<0.85){const t=T.MathUtils.clamp((a-s.start)/(s.end-s.start),0,1);const endFade=1-smooth((a-(s.end-.45))/0.45);const stepIdx=Math.min(s.count-1,Math.floor(t*s.count));const treadTop=s.high-stepIdx*((s.high-s.low)/s.count);const underStair=Math.min(treadTop-.11,T.MathUtils.lerp(s.high,s.low,t)-.12);const target=T.MathUtils.lerp(s.low,underStair,endFade);y=T.MathUtils.lerp(y,target,1-smooth(Math.max(0,d)/0.85));}}
 // Deep Excavated Japanese Koi Lake basin (x=0, z=-38.5, 27.6m x 15.6m, 2.95m deep below lawn!):
 // Levels outer garden lawn to 4.24m, drops a crisp excavated retaining embankment inside pR<1.06, and deepens to a 2.95m bowl!
 {const px=x,pz=z+38.5;if(Math.abs(px)<26&&Math.abs(pz)<16){const pa=Math.atan2(pz,px),pPinch=1-0.14*Math.cos(2*pa-0.30)+0.09*Math.sin(3*pa+0.4)-0.04*Math.cos(5*pa),pR=Math.hypot(px/(13.8*pPinch),pz/(7.8*pPinch));if(pR<1.72){const rimY=4.24,rimW=1-smooth((pR-1.08)/0.64);y=T.MathUtils.lerp(y,rimY,rimW);if(pR<1.07){const wallDrop=1-smooth((pR-0.91)/0.16);const deepFloor=1-smooth((pR-0.22)/0.68);y-=1.25*wallDrop+1.70*deepFloor;}}}}
 const dist=Math.abs(z-riverZ(x)),rr=riverR(x);if(dist<rr+5)y=Math.min(y,T.MathUtils.lerp(-.25,y,smooth((dist-rr)/5)));return y;}
 function designHeight(x,z){
  const y=unroundedHeight(x,z);
  if(x<=49||x>=91||z<=145||z>=180)return y;
  const shoulder=1-smooth(Math.hypot((x-70)/21,(z-162)/17));
  if(!shoulder)return y;
  const r=4,round=(unroundedHeight(x-r,z)+unroundedHeight(x+r,z)+unroundedHeight(x,z-r)+unroundedHeight(x,z+r))/4;
  return T.MathUtils.lerp(y,round,shoulder);
 }
 const stepX=CELL[0],stepZ=CELL[1],geo=new T.PlaneGeometry(GW,GD,nx,nz);geo.rotateX(-Math.PI/2);geo.translate((GX0+GX1)/2,0,(GZ0+GZ1)/2);const pos=geo.attributes.position;
 const baseCount=pos.count;
 const basePosArray=new Float32Array(baseCount*3);
 const origHeights=new Float32Array(baseCount);
 const baseColorArray=new Float32Array(baseCount*3);
 // Near its border the ground takes its height and shading from the lattice it shares with the far land.
 const seam=createSeam(designHeight,GROUND,14,(x,z)=>districtPads.some(p=>(p.id==='district:W3'||p.id==='district:N1')&&p.gap(x,z)<12)),shade=()=>{geo.computeVertexNormals();seam.shade(geo.attributes.position,geo.attributes.normal);};
 const AO_REACH=1.05,AO_STRENGTH=.16;
 const _sunP=P?.lighting?.sunPosition||[-80,120,60],_sunH=Math.hypot(_sunP[0],_sunP[2])||1,_sunX=_sunP[0]/_sunH,_sunZ=_sunP[2]/_sunH;
 for(let i=0;i<baseCount;i++){
  const x=pos.getX(i),z=pos.getZ(i),y=seam.height(x,z);
  pos.setY(i,y);
  origHeights[i]=y;
  basePosArray[i*3]=x;
  basePosArray[i*3+1]=y;
  basePosArray[i*3+2]=z;

  // P3: Biến thiên hữu cơ ±5-8% độ sáng và sắc cỏ (vertex colors mảng loang tự nhiên)
  const n1 = Math.sin(x * 0.08) * Math.cos(z * 0.06);
  const n2 = Math.sin(x * 0.025 + z * 0.02) * 0.5 + Math.cos(x * 0.04 - z * 0.05) * 0.5;
  // Mảng loang lớn, mềm (cỏ trong ảnh tham chiếu có vệt sáng / tối như tô tay)
  const n3 = Math.sin(x * 0.047 + 1.3) * Math.sin(z * 0.053 - 0.7) + 0.6 * Math.sin((x + z) * 0.021 + 2.1);
  const variation = n1 * 0.04 + n2 * 0.035 + n3 * 0.045;
  // Contact AO đúng hướng nắng nướng vào vertex color: phía đón nắng (dot > 0) sáng sạch 100%, phía khuất nắng chỉ gài bóng tiếp địa rất mảnh (1.05m, 16%).
  let ao = 1;
  for (const p of pads) {
    if (p.feather) continue;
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
  let vr = T.MathUtils.clamp(1.0 + variation * 0.85, 0.86, 1.12) * ao;
  let vg = T.MathUtils.clamp(1.0 + variation * 1.05, 0.86, 1.12) * ao;
  let vb = T.MathUtils.clamp(1.0 + variation * 0.65, 0.86, 1.12) * ao;
  // Deep dark slate-moss excavated lakebed & damp stone bank shadow inside the Koi Pond basin!
  {const px=x,pz=z+38.5;if(Math.abs(px)<20&&Math.abs(pz)<12){const pa=Math.atan2(pz,px),pPinch=1-0.14*Math.cos(2*pa-0.30)+0.09*Math.sin(3*pa+0.4)-0.04*Math.cos(5*pa),pR=Math.hypot(px/(13.8*pPinch),pz/(7.8*pPinch));if(pR<1.07){const sub=1-smooth((pR-0.98)/0.09);const deep=1-smooth((pR-0.32)/0.62);const bedR=T.MathUtils.lerp(0.42,0.08,deep),bedG=T.MathUtils.lerp(0.46,0.18,deep),bedB=T.MathUtils.lerp(0.38,0.16,deep);vr=T.MathUtils.lerp(vr,bedR,sub*0.95);vg=T.MathUtils.lerp(vg,bedG,sub*0.95);vb=T.MathUtils.lerp(vb,bedB,sub*0.95);}}}
  baseColorArray[i*3]   = vr;
  baseColorArray[i*3+1] = vg;
  baseColorArray[i*3+2] = vb;
 }
 geo.setAttribute('color',new T.Float32BufferAttribute(new Float32Array(baseColorArray),3));
 // Sample the actual triangle plane from basePosArray using exact PlaneGeometry stepX/stepZ so height(x,z) matches rendered triangles 100%.
 function height(x,z){if(x<GX0||x>GX1||z<GZ0||z>GZ1)return designHeight(x,z);const u=T.MathUtils.clamp((x-GX0)/stepX,0,nx-.00001),v=T.MathUtils.clamp((z-GZ0)/stepZ,0,nz-.00001),i=Math.floor(u),j=Math.floor(v),a=u-i,b=v-j,k=j*(nx+1)+i;const h00=basePosArray[k*3+1],h10=basePosArray[(k+1)*3+1],h01=basePosArray[(k+nx+1)*3+1],h11=basePosArray[(k+nx+2)*3+1];return a+b<=1?h00+(h10-h00)*a+(h01-h00)*b:h11+(h01-h11)*(1-a)+(h10-h11)*(1-b);}
 const materials = [
    '#6fa659',  // 0: Nền cỏ xanh tươi sáng theo ảnh tham chiếu (Campus Builder)
    P.colors.asphalt || '#59646a',  // 1: Neutral mineral asphalt
    P.colors.walk || '#dca658',  // 2: Lối đi bộ màu vàng (campus-palette.json → colors.walk)
    '#d4d2c5',  // 3: Neutral paving for user-created courts
    '#918c7c', '#d1c6ae'   // 4: Chân đế móng
  ].map(color => new T.MeshStandardMaterial({ color, roughness: 0.94, vertexColors: true }));
 // AAA world-space procedural surface detail on shared ground/backdrop material (0 extra draw calls/textures).
 // Also carries sub-centimeter GPU building Contact AO + worn earth skirt + wet south riverbank shading (preserves baseColorArray for Studio migration!).
 const MAX_AO_PADS = 24;
 const aoPadList = pads.filter(p => !p.feather).slice(0, MAX_AO_PADS);
 const aoPadUniformArr = Array.from({length: MAX_AO_PADS}, (_, idx) => {
   const p = aoPadList[idx];
   return p ? new T.Vector4(p.x, p.z, p.hx - 0.18, p.hz - 0.18) : new T.Vector4(9999, 9999, 0, 0);
 });
 // Bake 1 seamless tileable 256x256 terrain micro-detail RGBA texture ONCE at boot (~8ms, 256KB VRAM, hardware mipmaps + anisotropy=4):
 // R,G = 3D rock-fracture & micro-relief normal slopes (dx, dz); B = sharp Voronoi rock crevices & strata AO; A = organic meadow/soil micro-grain.
 // ---- Real CC0 Photogrammetry PBR Terrain Textures (Poly Haven & AmbientCG, 489 KB total, anti-tiling dual-scale + triplanar!) ----
 const makeSolidTex = (r, g, b, isSRGB = false) => {
   const t = new T.DataTexture(new Uint8Array([r, g, b, 255]), 1, 1, T.RGBAFormat);
   t.colorSpace = isSRGB ? T.SRGBColorSpace : T.NoColorSpace;
   t.needsUpdate = true;
   return t;
 };
 const bakedSplat = (typeof document !== 'undefined' && world.bakeSplatmap)
   ? world.bakeSplatmap(designHeight, { size: 512, range: 480 })
   : null;
 const terrainShaderUniforms = {
   uTime: { value: 0 },
   uSunXZ: { value: new T.Vector2(_sunX, _sunZ) },
   uPadCount: { value: aoPadList.length },
   uPadRects: { value: aoPadUniformArr },
   uSplatMap:  { value: bakedSplat ? bakedSplat.texture : makeSolidTex(0, 0, 0, false) },
   uSplatRange:{ value: bakedSplat ? bakedSplat.range : 480.0 },
   uGrassDiff: { value: makeSolidTex(130, 158, 86, true) },
   uGrassNor:  { value: makeSolidTex(128, 128, 255, false) },
   uRockDiff:  { value: makeSolidTex(136, 130, 122, true) },
   uRockNor:   { value: makeSolidTex(128, 128, 255, false) },
   uSandDiff:  { value: makeSolidTex(196, 184, 152, true) },
   uSandNor:   { value: makeSolidTex(128, 128, 255, false) },
   uSnowDiff:  { value: makeSolidTex(228, 232, 236, true) },
   uSnowNor:   { value: makeSolidTex(128, 128, 255, false) }
 };
 if (typeof document !== 'undefined') {
   const pbrLoader = new T.TextureLoader();
   const loadPbr = (file, uniformKey, isSRGB) => {
     pbrLoader.load('./assets/textures/terrain/' + file, (tex) => {
       tex.wrapS = T.RepeatWrapping;
       tex.wrapT = T.RepeatWrapping;
       tex.minFilter = T.LinearMipmapLinearFilter;
       tex.magFilter = T.LinearFilter;
       tex.anisotropy = 8;
       tex.colorSpace = isSRGB ? T.SRGBColorSpace : T.NoColorSpace;
       tex.needsUpdate = true;
       terrainShaderUniforms[uniformKey].value = tex;
       if (typeof window !== 'undefined') window.requestRender?.();
     });
   };
   loadPbr('pbr_grass_diff.jpg', 'uGrassDiff', true);
   loadPbr('pbr_grass_nor.jpg',  'uGrassNor',  false);
   loadPbr('pbr_rock_diff.jpg',  'uRockDiff',  true);
   loadPbr('pbr_rock_nor.jpg',   'uRockNor',   false);
   loadPbr('pbr_sand_diff.jpg',  'uSandDiff',  true);
   loadPbr('pbr_sand_nor.jpg',   'uSandNor',   false);
   loadPbr('pbr_snow_diff.jpg',  'uSnowDiff',  true);
   loadPbr('pbr_snow_nor.jpg',   'uSnowNor',   false);
 }
 {
  const groundMat = materials[0];
  groundMat.onBeforeCompile = (shader) => {
   shader.uniforms.uTime = terrainShaderUniforms.uTime;
   shader.uniforms.uSunXZ = terrainShaderUniforms.uSunXZ;
   shader.uniforms.uPadCount = terrainShaderUniforms.uPadCount;
   shader.uniforms.uPadRects = terrainShaderUniforms.uPadRects;
   shader.uniforms.uSplatMap   = terrainShaderUniforms.uSplatMap;
   shader.uniforms.uSplatRange = terrainShaderUniforms.uSplatRange;
   shader.uniforms.uGrassDiff = terrainShaderUniforms.uGrassDiff;
   shader.uniforms.uGrassNor  = terrainShaderUniforms.uGrassNor;
   shader.uniforms.uRockDiff  = terrainShaderUniforms.uRockDiff;
   shader.uniforms.uRockNor   = terrainShaderUniforms.uRockNor;
   shader.uniforms.uSandDiff  = terrainShaderUniforms.uSandDiff;
   shader.uniforms.uSandNor   = terrainShaderUniforms.uSandNor;
   shader.uniforms.uSnowDiff  = terrainShaderUniforms.uSnowDiff;
   shader.uniforms.uSnowNor   = terrainShaderUniforms.uSnowNor;
   shader.vertexShader =
    'varying vec3 vTerrWPos;\nvarying vec3 vTerrWNorm;\nvarying vec3 vTerrVX;\nvarying vec3 vTerrVY;\nvarying vec3 vTerrVZ;\n' +
    shader.vertexShader.replace(
     '#include <worldpos_vertex>',
     `#include <worldpos_vertex>
      vTerrWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
      vTerrWNorm = normalize(mat3(modelMatrix) * objectNormal);
      vTerrVX = normalize((viewMatrix * vec4(1.0, 0.0, 0.0, 0.0)).xyz);
      vTerrVY = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
      vTerrVZ = normalize((viewMatrix * vec4(0.0, 0.0, 1.0, 0.0)).xyz);`
    );
   shader.fragmentShader =
    `uniform float uTime;
     uniform vec2 uSunXZ;
     uniform int uPadCount;
     uniform vec4 uPadRects[${MAX_AO_PADS}];
     uniform sampler2D uSplatMap;
     uniform float uSplatRange;
     uniform sampler2D uGrassDiff;
     uniform sampler2D uGrassNor;
     uniform sampler2D uRockDiff;
     uniform sampler2D uRockNor;
     uniform sampler2D uSandDiff;
     uniform sampler2D uSandNor;
     uniform sampler2D uSnowDiff;
     uniform sampler2D uSnowNor;
     varying vec3 vTerrWPos;
     varying vec3 vTerrWNorm;
     varying vec3 vTerrVX;
     varying vec3 vTerrVY;
     varying vec3 vTerrVZ;
     // Dual-scale cross-rotated anti-tiling sampler (40deg rotation + irrational 1.73x ratio = ZERO grid repetition!)
     vec3 terrSampleAntiTile(sampler2D tex, vec2 wp, float sA, float sB, float blendT){
       vec3 a = texture2D(tex, wp * sA).rgb;
       vec2 uvB = mat2(0.766, -0.643, 0.643, 0.766) * (wp * sB) + vec2(0.37, 0.61);
       vec3 b = texture2D(tex, uvB).rgb;
       return mix(a, b, blendT);
     }
     // Fast branch-pruned triplanar sampler for real photoreal cliff rock (ZERO UV stretch on vertical cliffs!)
     vec3 terrTriPbr(sampler2D tex, vec3 p, vec3 n, float scale){
       vec3 w = pow(abs(n), vec3(4.0));
       w /= max(w.x + w.y + w.z, 1e-4);
       vec3 acc = vec3(0.0);
       if (w.y > 0.05) acc += texture2D(tex, p.xz * scale).rgb * w.y;
       if (w.x > 0.05) acc += texture2D(tex, p.zy * scale).rgb * w.x;
       if (w.z > 0.05) acc += texture2D(tex, p.xy * scale).rgb * w.z;
       return acc;
     }
     float terrRiverZ(float x){
       float t = clamp((x + 72.0) / 52.0, 0.0, 1.0);
       float s = t * t * (3.0 - 2.0 * t);
       return 126.0 + 22.0 * s + 6.0 * sin(x * 0.041 + 0.4) + 2.6 * sin(x * 0.093 + 1.1) + 1.1 * sin(x * 0.19);
     }
     float terrRiverR(float x){
       return 3.2 + 0.55 * sin(x * 0.035) + 0.35 * cos(x * 0.083);
     }
     float terrHash(vec2 p){
       vec3 p3 = fract(vec3(p.xyx) * 0.1031);
       p3 += dot(p3, p3.yzx + 33.33);
       return fract((p3.x + p3.y) * p3.z);
     }
     vec2 terrHash2(vec2 p){
       vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
       p3 += dot(p3, p3.yzx + 33.33);
       return fract((p3.xx + p3.yz) * p3.zy);
     }
     float terrNoise(vec2 p){
       vec2 i = floor(p), f = fract(p);
       vec2 u = f * f * (3.0 - 2.0 * f);
       return mix(
         mix(terrHash(i), terrHash(i + vec2(1.0, 0.0)), u.x),
         mix(terrHash(i + vec2(0.0, 1.0)), terrHash(i + vec2(1.0, 1.0)), u.x),
         u.y
       );
     }
     // Fast 3x3 Voronoi edge distance (f2 - f1) from CK42BB procedural-landscapes for cliff & canyon rock fractures.
     float terrVoronoiEdge(vec2 p){
       vec2 ip = floor(p), fp = fract(p);
       float d1 = 8.0, d2 = 8.0;
       for (int j = -1; j <= 1; j++) {
         for (int i = -1; i <= 1; i++) {
           vec2 g = vec2(float(i), float(j));
           vec2 o = terrHash2(ip + g);
           vec2 r = g + o - fp;
           float d = dot(r, r);
           if (d < d1) { d2 = d1; d1 = d; }
           else if (d < d2) { d2 = d; }
         }
       }
       return sqrt(d2) - sqrt(d1);
     }\n` +
    shader.fragmentShader
     .replace(
      '#include <color_fragment>',
      `#include <color_fragment>
       vec2 _terrBump2 = vec2(0.0);
       float _terrBumpAmp = 0.06;
       float _terrSlopeN = 0.0;
       {
         float camDist = length(vViewPosition);
         float detailFade = 1.0 - smoothstep(320.0, 860.0, camDist);
         vec2 wp = vTerrWPos.xz;
         float nMacro = terrNoise(wp * 0.044);
         float nMid = terrNoise(wp * 0.16 + vec2(nMacro * 1.5, -nMacro * 1.2));
         float antiTileMix = smoothstep(0.22, 0.78, nMacro * 0.65 + nMid * 0.35);
         float slopeAmt = 1.0 - clamp(vTerrWNorm.y, 0.0, 1.0);
         _terrSlopeN = slopeAmt;
         // 4-Channel World Splatmap DataTexture (R=Sand, G=RedCanyon, B=Snow, A=EcologicalMoisture) — ZERO RGB-guessing cross-talk!
         vec2 splatUv = clamp((wp + vec2(uSplatRange)) / (uSplatRange * 2.0), 0.0, 1.0);
         vec4 worldSplat = texture2D(uSplatMap, splatUv);
         float splatActive = smoothstep(uSplatRange - 4.0, uSplatRange - 36.0, max(abs(wp.x), abs(wp.y)));

         float lum = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
         // Far-backdrop fallback masks (only active beyond ±444m outside the 512x512 world splatmap)
         float snowZone = max(smoothstep(5.5, 9.5, vTerrWPos.y), smoothstep(-8.0, -42.0, vTerrWPos.x) * smoothstep(-60.0, -100.0, vTerrWPos.z));
         float snowFallback = smoothstep(0.58, 0.78, lum) * smoothstep(-0.02, 0.08, diffuseColor.b - diffuseColor.g * 0.86) * snowZone;
         float snowMask = mix(snowFallback, worldSplat.b, splatActive);

         float canyonZone = smoothstep(45.0, 75.0, wp.x) * smoothstep(-48.0, -74.0, wp.y);
         float canyonEdgeNoise = (nMacro - 0.5) * 0.16 + (nMid - 0.5) * 0.08;
         float canyonFallback = smoothstep(-0.04, 0.24, (diffuseColor.r - diffuseColor.g * 1.02) + canyonEdgeNoise)
                              * smoothstep(0.20, 0.48, diffuseColor.r)
                              * smoothstep(0.36, 0.24, diffuseColor.b)
                              * canyonZone * (1.0 - snowMask);
         float canyonSplat = clamp(worldSplat.g + canyonEdgeNoise * sin(clamp(worldSplat.g, 0.0, 1.0) * 3.14159265) * 1.2, 0.0, 1.0) * (1.0 - snowMask);
         float canyonMask = mix(canyonFallback, canyonSplat, splatActive);

         float hAboveSea = vTerrWPos.y - 0.18;
         float linearSandRatio = clamp((diffuseColor.b - 0.115) / (0.425 - 0.115), 0.0, 1.0);
         float warmSandGuard = smoothstep(-0.24, -0.02, diffuseColor.r - diffuseColor.g * 0.94)
                             * smoothstep(0.02, 0.12, diffuseColor.g - diffuseColor.b);
         float sandFallback = linearSandRatio * warmSandGuard * (1.0 - smoothstep(1.65, 2.55, hAboveSea)) * (1.0 - snowMask) * (1.0 - canyonMask);
         float authoredSand = mix(sandFallback, worldSplat.r, splatActive) * (1.0 - snowMask) * (1.0 - canyonMask);
         float sandMask = authoredSand;
         // Keep PBR grass at full strength underneath the entire sand transition so raw vertex color NEVER leaks out!
         float grassMask = (1.0 - snowMask) * (1.0 - canyonMask) * smoothstep(-0.18, 0.28, hAboveSea);
         float mottleBig = nMacro * 0.65 + nMid * 0.35;
         float mottleSoft = nMid;
         float nFine = nMid;
         float gHeight = 0.5;

         // 1. ECOLOGICAL SUNLIT MEADOW (Velvety fine-turf PBR Grass — crisp up close, lush rolling sweeps from afar, ZERO wormy blotches!)
         vec3 meadowVelvet = vec3(0.28, 0.46, 0.12);
         if (grassMask > 0.01 || sandMask > 0.01) {
           float nearTurf = 1.0 - smoothstep(14.0, 56.0, camDist);
           // Fine realistic turf scales (0.42 & 0.26 repeats/m) instead of over-magnified 0.084 tiles
           vec3 gDiff = terrSampleAntiTile(uGrassDiff, wp, 0.42, 0.26, antiTileMix);
           vec3 gNor  = terrSampleAntiTile(uGrassNor,  wp, 0.42, 0.26, antiTileMix);
           if (nearTurf > 0.02) {
             vec3 gMicro = texture2D(uGrassDiff, wp * 0.88 + vec2(0.19, 0.43)).rgb;
             gDiff = mix(gDiff, gDiff * 0.55 + gMicro * 0.45, nearTurf * 0.65);
           }
           float gLum = max(dot(gDiff, vec3(0.299, 0.587, 0.114)), 0.04);
           // Gentle velvety blade variation (eliminates harsh pale wormy noise!)
           float gBladeRel = clamp(mix(1.0, gLum / 0.175, 0.36 + 0.14 * nearTurf), 0.85, 1.15);
           gHeight = clamp((gBladeRel - 0.85) / 0.30, 0.0, 1.0);
           // Broad painterly meadow sunlight & ecological moisture sweeps (20m-55m)
           float noiseMoist = terrNoise(wp * 0.019 + vec2(11.3, -7.8));
           float moisture = mix(noiseMoist, worldSplat.a * 0.76 + noiseMoist * 0.24, splatActive);
           float crestSun = smoothstep(5.5, 22.0, vTerrWPos.y) * smoothstep(0.25, 0.85, dot(vTerrWNorm, normalize(vec3(-0.68, 0.52, 0.51))));
           vec3 valleyLush = vec3(0.125, 0.295, 0.075);
           vec3 brightLeaf = vec3(0.270, 0.460, 0.118);
           vec3 sunCrest   = vec3(0.430, 0.540, 0.155);
           vec3 wildEarth  = vec3(0.365, 0.310, 0.175);
           meadowVelvet = mix(valleyLush, brightLeaf, smoothstep(0.15, 0.85, mottleBig * 0.58 + (1.0 - moisture) * 0.42));
           meadowVelvet = mix(meadowVelvet, sunCrest, clamp(crestSun * 0.56 + smoothstep(0.54, 0.88, nMacro * 0.62 + nMid * 0.38) * 0.26, 0.0, 0.70));
           float outsideCampus = smoothstep(64.0, 92.0, max(abs(wp.x), abs(wp.y)));
           float loamPatch = smoothstep(0.70, 0.90, terrNoise(wp * 0.032 + vec2(3.7, -2.1))) * outsideCampus * (1.0 - smoothstep(0.16, 0.30, slopeAmt));
           meadowVelvet = mix(meadowVelvet, wildEarth, loamPatch * 0.26);
           vec3 photoGrass = mix(meadowVelvet * gBladeRel, gDiff * vec3(1.48, 1.82, 1.10), 0.18 + 0.10 * nearTurf);
           meadowVelvet = mix(meadowVelvet, photoGrass, 0.58 + 0.34 * detailFade);
           diffuseColor.rgb = mix(diffuseColor.rgb, meadowVelvet, grassMask * 0.92);
           _terrBump2 = (gNor.rg * 2.0 - 1.0);
           _terrBumpAmp = (0.075 + 0.045 * nearTurf) * grassMask;
           nFine = clamp(gBladeRel * 0.5, 0.0, 1.0);
         }
         // Sub-centimeter GPU Building Foundation Contact AO + organic worn-earth skirt (grounds every structure into lawn!)
         if (abs(wp.x) < 76.0 && abs(wp.y) < 62.0) {
           float bldAO = 1.0;
           float bldWear = 0.0;
           for (int pi = 0; pi < ${MAX_AO_PADS}; pi++) {
             if (pi >= uPadCount) break;
             vec4 pr = uPadRects[pi];
             vec2 dq = max(abs(wp - pr.xy) - pr.zw, 0.0);
             float bd = length(dq);
             if (bd < 2.35) {
               vec2 rel = wp - pr.xy;
               float sDot = dot(normalize(rel + vec2(1e-4)), uSunXZ);
               float shadowSide = 1.0 - smoothstep(-0.18, 0.42, sDot);
               float tightCrease = (1.0 - smoothstep(0.0, 0.88, bd)) * 0.22;
               float sideShadow = (1.0 - smoothstep(0.0, 2.25, bd)) * 0.26 * shadowSide;
               bldAO = min(bldAO, 1.0 - clamp(tightCrease + sideShadow, 0.0, 0.44));
               float wearNoise = 0.68 + 0.64 * mottleSoft;
               bldWear = max(bldWear, (1.0 - smoothstep(0.05, 1.48 * wearNoise, bd)));
             }
           }
           vec3 wornEarth = mix(vec3(0.42, 0.36, 0.24), vec3(0.55, 0.46, 0.31), mottleSoft);
           diffuseColor.rgb = mix(diffuseColor.rgb, wornEarth, bldWear * grassMask * 0.34);
           diffuseColor.rgb *= bldAO;
         }
         // South Riverbed dark mossy pebbles + capillary wet darkened riverbank (bờ ẩm)
         float rivDist = abs(wp.y - terrRiverZ(wp.x)) - terrRiverR(wp.x);
         if (wp.x > -200.0 && wp.x < 96.0 && rivDist < 3.4) {
           float bedMask = (1.0 - smoothstep(-0.2, 0.75, rivDist)) * (1.0 - smoothstep(0.18, 0.42, vTerrWPos.y));
           vec3 riverBed = mix(vec3(0.14, 0.20, 0.15), vec3(0.26, 0.28, 0.20), nMid);
           diffuseColor.rgb = mix(diffuseColor.rgb, riverBed, bedMask * 0.78);
           float wetBand = (1.0 - smoothstep(0.16, 1.08 + nMid * 0.25, vTerrWPos.y))
             * smoothstep(-0.25, 0.14, vTerrWPos.y)
             * (1.0 - smoothstep(0.4, 2.9, rivDist));
           vec3 dampSoil = mix(diffuseColor.rgb * 0.56, vec3(0.24, 0.22, 0.15), 0.36);
           diffuseColor.rgb = mix(diffuseColor.rgb, dampSoil, wetBand * 0.78);
         }
         // Gentle drifting cumulus cloud shadows sweeping across green hills
         float cloudDrift = terrNoise(wp * 0.0145 + vec2(uTime * 0.0085, -uTime * 0.0055));
         float cloudDetail = terrNoise(wp * 0.032 - vec2(uTime * 0.004, uTime * 0.006));
         float cloudShadow = smoothstep(0.50, 0.78, cloudDrift * 0.72 + cloudDetail * 0.28) * (1.0 - snowMask * 0.65);
         diffuseColor.rgb *= mix(vec3(1.0), vec3(0.84, 0.89, 0.90), cloudShadow * 0.44);

         // 2. REAL CC0 PHOTOGRAMMETRY MOUNTAIN & CLIFF ROCK (Poly Haven rock_face_03, Triplanar!) — ONLY on genuine steep cliffs & peaks!
         float rockNoiseWarp = (nMacro - 0.5) * 0.09 + (nMid - 0.5) * 0.06;
         float cliffLo = mix(0.185, 0.115, snowMask);
         float cliffHi = mix(0.360, 0.255, snowMask);
         float cliffMask = smoothstep(cliffLo + rockNoiseWarp, cliffHi + rockNoiseWarp, slopeAmt);
         if (cliffMask > 0.01 || canyonMask > 0.05) {
           vec3 rDiff = terrTriPbr(uRockDiff, vTerrWPos, vTerrWNorm, 0.068);
           vec3 rNor  = terrTriPbr(uRockNor,  vTerrWPos, vTerrWNorm, 0.068);
           float rLum = dot(rDiff, vec3(0.299, 0.587, 0.114));
           float rockNormW = max(cliffMask, canyonMask * 0.55);
           _terrBump2 = mix(_terrBump2, rNor.rg * 2.0 - 1.0, rockNormW);
           _terrBumpAmp = mix(_terrBumpAmp, 0.72, rockNormW);

           // Coastal & mountain granite cliff (desaturate warm rock slightly into crisp bright sunlit granite + mossy horizontal shelves!)
           vec3 graniteTone = mix(vec3(rLum), rDiff, 0.34) * vec3(1.42, 1.44, 1.40);
           float shelfMoss = smoothstep(0.60, 0.88, vTerrWNorm.y) * smoothstep(0.34, 0.74, nMid) * (1.0 - snowMask) * (1.0 - canyonMask);
           graniteTone = mix(graniteTone, vec3(0.16, 0.31, 0.085), shelfMoss * 0.56);

           // Red Canyon natural weathered Utah sandstone (driven by real rock_face_03 PBR + non-periodic weathering — ZERO zebra stripes!)
           float rockWeather = terrNoise(vec2(vTerrWPos.y * 0.085 + nMacro * 2.1, nMid * 1.6 + wp.x * 0.012));
           vec3 canyDeep  = vec3(0.28, 0.115, 0.062);
           vec3 canyMid   = vec3(0.56, 0.265, 0.132);
           vec3 canyTan   = vec3(0.72, 0.485, 0.285);
           vec3 canyonCol = mix(canyDeep, canyMid, smoothstep(0.18, 0.78, rockWeather * 0.55 + rLum * 1.9));
           canyonCol = mix(canyonCol, canyTan, smoothstep(0.55, 0.88, vTerrWNorm.y) * 0.45 + smoothstep(0.66, 0.94, rockWeather) * 0.22);
           canyonCol *= clamp(rLum / 0.16, 0.58, 1.32);

           // Alpine Snow-Mountain cool blue-slate granite piercing snowfields (K87K)
           vec3 alpGranite = mix(vec3(rLum), rDiff, 0.18) * vec3(1.18, 1.32, 1.52);

           vec3 finalCliff = mix(graniteTone, canyonCol, canyonMask);
           finalCliff = mix(finalCliff, alpGranite, snowMask * 0.92);
           // AAA Height-based PBR cliff outcrop blending: rocky crevices break sharply through hillside turf!
           float rockHeightAdv = (clamp(rLum * 3.8, 0.0, 1.0) - gHeight) * 0.18 * (1.0 - snowMask);
           float sharpCliff = smoothstep(0.05, 0.95, cliffMask + rockHeightAdv * sin(cliffMask * 3.14159265));
           float cliffBlend = sharpCliff * mix(0.95, 0.88, snowMask) * (0.72 + 0.28 * detailFade);
           diffuseColor.rgb = mix(diffuseColor.rgb, finalCliff, cliffBlend);
           if (canyonMask > 0.05) {
             // Natural dusty red-tan canyon desert floor with subtle rock grit & dry olive sagebrush variation (no flat neon orange!)
             vec3 cFloorDiff = terrSampleAntiTile(uSandDiff, wp, 0.11, 0.064, antiTileMix);
             float cFloorLum = dot(cFloorDiff, vec3(0.299, 0.587, 0.114));
             float floorCanyVar = clamp((cFloorLum * 0.65 + rLum * 0.35) / 0.20, 0.72, 1.24);
             vec3 dustyFloor = mix(vec3(0.54, 0.33, 0.18), vec3(0.68, 0.47, 0.28), smoothstep(0.22, 0.78, mottleBig));
             vec3 dryScrub = vec3(0.38, 0.41, 0.19);
             float scrubPatch = smoothstep(0.68, 0.90, terrNoise(wp * 0.036 + vec2(-5.4, 8.2))) * (1.0 - cliffMask);
             dustyFloor = mix(dustyFloor, dryScrub, scrubPatch * 0.32) * floorCanyVar;
             diffuseColor.rgb = mix(diffuseColor.rgb, dustyFloor, canyonMask * (1.0 - cliffMask) * (0.62 + 0.32 * detailFade));
             // Natural arid steppe dry-grass rim right where canyon sandstone meets lush green meadow (eliminates sharp seam!)
             float canyonSteppeRim = canyonMask * (1.0 - canyonMask) * 4.0 * (1.0 - cliffMask);
             vec3 steppeCol = mix(vec3(0.39, 0.43, 0.17), vec3(0.56, 0.45, 0.22), mottleSoft) * floorCanyVar;
             diffuseColor.rgb = mix(diffuseColor.rgb, steppeCol, canyonSteppeRim * 0.58);
           }
         }

         // 3. REAL CC0 PHOTOGRAMMETRY ALPINE SNOW (AmbientCG Snow006) — clean powdery snow + real snow normal map!
         if (snowMask > 0.02) {
           vec3 sDiff = terrSampleAntiTile(uSnowDiff, wp, 0.085, 0.049, antiTileMix);
           vec3 sNor  = terrSampleAntiTile(uSnowNor,  wp, 0.085, 0.049, antiTileMix);
           float snowPowder = (1.0 - cliffMask) * snowMask;
           float sLum = dot(sDiff, vec3(0.299, 0.587, 0.114));
           float driftWave = sin(wp.x * 0.18 + wp.y * 0.11 + nMacro * 2.4) * 0.5 + 0.5;
           vec3 snowBright = mix(vec3(0.84, 0.90, 0.99), vec3(1.03, 1.03, 1.02), driftWave) * clamp(sLum / 0.58, 0.86, 1.08);
           float iceGlint = smoothstep(0.84, 0.98, terrNoise(wp * 3.8 + vec2(nMid * 1.4))) * detailFade * 0.08;
           diffuseColor.rgb = diffuseColor.rgb * mix(vec3(1.0), snowBright, snowPowder * (0.55 + 0.45 * detailFade)) + vec3(iceGlint * snowPowder);
           _terrBump2 = mix(_terrBump2, sNor.rg * 2.0 - 1.0, snowPowder);
           _terrBumpAmp = mix(_terrBumpAmp, 0.26, snowPowder);
         }

         // 4. NATURAL COASTAL & LAGOON BEACH SAND (Poly Haven aerial_beach_01) — STRICTLY on authored beaches & shoreline waterlines (NEVER flooding inland valleys!)
         float inlandRiverMask = (1.0 - smoothstep(30.0, 58.0, wp.x)) * (1.0 - smoothstep(0.6, 5.2, rivDist));
         float edgeWarp = (nMacro - 0.5) * 0.65 + (mottleSoft - 0.5) * 0.30 + (nFine - 0.5) * 0.10;
         float flatBeachAllowance = 1.0 - smoothstep(0.22, 0.38, slopeAmt);
         // Steep coastal banks meeting the ocean (like VistaX north strait) ALWAYS reveal natural weathered coastal rock/pebble apron instead of green grass sliced straight into water!
         float steepCoastRim = (1.0 - flatBeachAllowance) * (1.0 - smoothstep(0.45 + edgeWarp * 0.35, 1.55 + edgeWarp * 0.45, hAboveSea)) * smoothstep(-1.2, 0.05, hAboveSea) * (1.0 - inlandRiverMask) * (1.0 - snowMask);
         if (steepCoastRim > 0.01) {
           vec3 cRkDiff = terrTriPbr(uRockDiff, vTerrWPos, vTerrWNorm, 0.082);
           vec3 cRkNor  = terrTriPbr(uRockNor,  vTerrWPos, vTerrWNorm, 0.082);
           float cRkLum = dot(cRkDiff, vec3(0.299, 0.587, 0.114));
           vec3 coastStone = mix(vec3(cRkLum), cRkDiff, 0.38) * vec3(1.25, 1.24, 1.16);
           diffuseColor.rgb = mix(diffuseColor.rgb, coastStone, steepCoastRim * 0.88);
           _terrBump2 = mix(_terrBump2, cRkNor.rg * 2.0 - 1.0, steepCoastRim * 0.8);
           _terrBumpAmp = mix(_terrBumpAmp, 0.64, steepCoastRim * 0.8);
         }
         float wetCoastalCliff = (1.0 - flatBeachAllowance) * (1.0 - smoothstep(0.05, 1.35, hAboveSea)) * smoothstep(-0.6, 0.1, hAboveSea) * (1.0 - inlandRiverMask);
         diffuseColor.rgb *= mix(1.0, 0.74, wetCoastalCliff);
         // Authored coastal/lagoon/Clevergroup sand with AAA multi-scale organic grass-tufts spreading naturally onto the beach sand!
         float nTuft = terrNoise(wp * 0.42 + vec2(nMacro * 2.4, -nMid * 1.9));
         float nBladeClump = terrNoise(wp * 1.25 - vec2(nTuft * 1.8, nMid * 1.4));
         // Multi-scale organic warp: broad grass tongues (nMacro) + broken turf patches (nMid) + individual coastal grass tufts (nTuft/nBladeClump)
         float grassSpreadNoise = (nMacro - 0.5) * 0.52 + (nMid - 0.5) * 0.36 + (nTuft - 0.5) * 0.28 + (nBladeClump - 0.5) * 0.16;
         float transitionBell = sin(clamp(authoredSand, 0.0, 1.0) * 3.14159265);
         float authoredBeach = clamp(authoredSand + grassSpreadNoise * transitionBell * 1.45, 0.0, 1.0) * flatBeachAllowance * (1.0 - snowMask);
         float shorelineApron = (1.0 - smoothstep(0.14 + edgeWarp * 0.32, 0.98 + edgeWarp * 0.34, hAboveSea))
                              * (1.0 - inlandRiverMask) * (1.0 - snowMask) * flatBeachAllowance;
         float totalSand = max(authoredBeach, shorelineApron);
         if (totalSand > 0.005) {
           // Fine silky-smooth coastal beach sand (higher micro-grain frequency + gentle low-contrast shading + delicate wind-ripple normal)
           vec3 bDiff = terrSampleAntiTile(uSandDiff, wp, 0.23, 0.132, antiTileMix);
           vec3 bNor  = terrSampleAntiTile(uSandNor,  wp, 0.23, 0.132, antiTileMix);
           float bLum = dot(bDiff, vec3(0.299, 0.587, 0.114));
           float bRel = clamp(bLum / 0.24, 0.89, 1.11);
           float fineRipple = sin(wp.x * 0.85 + wp.y * 0.65 + nMacro * 3.8) * 0.5 + 0.5;
           float microSpark = smoothstep(0.80, 0.97, terrNoise(wp * 13.5 - vec2(nMid * 2.0)));
           vec3 drySand   = vec3(0.85, 0.76, 0.56);
           vec3 midSand   = vec3(0.77, 0.67, 0.47);
           vec3 wetSand   = vec3(0.55, 0.46, 0.31);
           vec3 seabedCol = vec3(0.70, 0.68, 0.51);
           vec3 deepBed   = vec3(0.20, 0.46, 0.54);
           float washCycle = sin(uTime * 1.35 + nMacro * 5.0 + wp.x * 0.065 + wp.y * 0.055) * 0.5 + 0.5;
           float wetLimit = 0.32 + washCycle * 0.22 + (mottleSoft - 0.5) * 0.14;
           float dryT = smoothstep(0.36, 1.32, hAboveSea);
           vec3 sandBase = mix(midSand, drySand, dryT) * mix(1.0, bRel, 0.42 * detailFade) * (0.985 + 0.03 * fineRipple);
           sandBase += vec3(0.055, 0.050, 0.035) * microSpark * dryT * detailFade * 0.35;
           float wetBand = (1.0 - smoothstep(0.02, wetLimit + 0.26, hAboveSea)) * smoothstep(-0.35, 0.05, hAboveSea);
           sandBase = mix(sandBase, wetSand * mix(1.0, bRel, 0.32), wetBand * 0.80);
           float subMask = 1.0 - smoothstep(-0.55, 0.06, hAboveSea);
           vec3 subCol = mix(seabedCol * mix(1.0, bRel, 0.35), deepBed, smoothstep(0.45, 3.6, -hAboveSea));
           sandBase = mix(sandBase, subCol, subMask);
           // AAA Height-based PBR grass-to-sand splatting: tall PBR grass tufts (gHeight) poke naturally through windblown sand hollows (sHeight)!
           float tSand = clamp(totalSand, 0.0, 1.0);
           float sHeight = clamp((bRel - 0.89) / 0.22, 0.0, 1.0);
           float tuftStrength = smoothstep(0.28, 0.78, nTuft * 0.55 + nBladeClump * 0.25 + gHeight * 0.20) * smoothstep(0.38, 1.15, hAboveSea);
           float heightBias = (sHeight - gHeight) * 0.11 * sin(tSand * 3.14159265);
           // Scattered green dune-grass patches surviving further onto the dry sand edge
           float grassSurvive = (1.0 - smoothstep(0.10, 0.88, tSand + heightBias - tuftStrength * 0.26));
           float sandReveal = 1.0 - grassSurvive;
           // Warm sun-kissed sandy-turf tint only right where sparse blades mix with sand grains
           float sparseEdge = grassSurvive * sandReveal * 4.0 * smoothstep(0.38, 1.15, hAboveSea);
           vec3 sandyGrassTint = mix(meadowVelvet * vec3(1.08, 1.04, 0.82), vec3(0.64, 0.64, 0.34), 0.45);
           diffuseColor.rgb = mix(diffuseColor.rgb, sandyGrassTint, sparseEdge * 0.48);
           diffuseColor.rgb = mix(diffuseColor.rgb, sandBase, sandReveal);
           float sandNormW = smoothstep(0.15, 0.85, sandReveal);
           _terrBump2 = mix(_terrBump2, bNor.rg * 2.0 - 1.0, sandNormW);
           _terrBumpAmp = mix(_terrBumpAmp, 0.085 * (0.45 + 0.55 * dryT), sandNormW);
         }
         // Subtle organic receding wet foam kiss ONLY on gentle sandy beaches (never draws a jagged white thread on vertical rock cliffs!)
         float shoreBand = (1.0 - smoothstep(0.0, 0.22, abs(hAboveSea - 0.05)))
                         * (1.0 - inlandRiverMask) * (1.0 - snowMask) * flatBeachAllowance * smoothstep(0.25, 0.65, totalSand);
         if (shoreBand > 0.01) {
           float wave = sin(uTime * 1.45 - hAboveSea * 14.0 + nMacro * 5.2 + nMid * 2.6) * 0.5 + 0.5;
           float lace = smoothstep(0.38, 0.80, terrNoise(wp * 2.4 + vec2(uTime * 0.18, -uTime * 0.12)));
           float foam = smoothstep(0.52, 0.90, wave) * (0.55 + 0.45 * lace) * shoreBand * detailFade;
           diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.96, 0.985, 1.0), foam * 0.45);
         }
         // Re-apply capillary damp soil darkening right along inland river waterline AFTER coastal sand pass
         if (inlandRiverMask > 0.01) {
           float wetRiverEdge = (1.0 - smoothstep(0.16, 1.15 + nMid * 0.24, vTerrWPos.y))
             * smoothstep(-0.30, 0.14, vTerrWPos.y)
             * (1.0 - smoothstep(0.2, 2.8, rivDist)) * inlandRiverMask;
           vec3 wetMossBank = mix(vec3(0.19, 0.20, 0.13), vec3(0.27, 0.24, 0.16), nMid);
           diffuseColor.rgb = mix(diffuseColor.rgb, wetMossBank, wetRiverEdge * 0.72);
         }
       }`
     )
     .replace(
      '#include <normal_fragment_maps>',
      `#include <normal_fragment_maps>
       {
         // Zero-extra-tap biome-specific 3D normal relief (soft grass blades, powdery snowdrifts, beach ripples, craggy rock ONLY on cliffs!)
         float camDistN = length(vViewPosition);
         float nFade = 1.0 - smoothstep(260.0, 720.0, camDistN);
         if (nFade > 0.01 && _terrBumpAmp > 0.002) {
           float bumpAmp = _terrBumpAmp * nFade;
           vec3 worldPerturb = vec3(_terrBump2.x, _terrBump2.y * _terrSlopeN * 0.48, _terrBump2.y) * bumpAmp;
           vec3 viewPerturb = vTerrVX * worldPerturb.x + vTerrVY * worldPerturb.y + vTerrVZ * worldPerturb.z;
           normal = normalize(normal + viewPerturb);
         }
       }`
     )
     .replace(
      '#include <roughnessmap_fragment>',
      `#include <roughnessmap_fragment>
       {
         float camDistR = length(vViewPosition);
         float rFade = 1.0 - smoothstep(200.0, 520.0, camDistR);
         float rNoise = terrNoise(vTerrWPos.xz * 0.55);
         float lumR = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
         float snowR = smoothstep(0.58, 0.78, lumR) * smoothstep(-0.02, 0.08, diffuseColor.b - diffuseColor.g * 0.86);
         float slopeR = 1.0 - clamp(vTerrWNorm.y, 0.0, 1.0);
         float cliffR = smoothstep(0.14, 0.36, slopeR);
         float grassR = smoothstep(0.015, 0.11, diffuseColor.g - max(diffuseColor.r, diffuseColor.b)) * (1.0 - snowR) * (1.0 - cliffR);
         float wetShore = (1.0 - smoothstep(0.0, 0.52, abs(vTerrWPos.y - 0.30))) * smoothstep(-0.22, 0.08, vTerrWPos.y);
         float rivDistR = abs(vTerrWPos.z - terrRiverZ(vTerrWPos.x)) - terrRiverR(vTerrWPos.x);
         float wetRivR = (vTerrWPos.x > -200.0 && vTerrWPos.x < 96.0)
           ? (1.0 - smoothstep(0.14, 0.98, vTerrWPos.y)) * smoothstep(-0.2, 0.12, vTerrWPos.y) * (1.0 - smoothstep(0.2, 2.7, rivDistR))
           : 0.0;
         float baseR = mix(roughnessFactor, 0.95, grassR * 0.85);
         baseR = mix(baseR, 0.78, cliffR * 0.70);
         roughnessFactor = clamp(baseR + (rNoise - 0.5) * 0.08 * rFade - snowR * 0.18 * rFade - max(wetShore * 0.62, wetRivR * 0.54) * rFade, 0.22, 0.99);
       }`
     );
  };
  groundMat.customProgramCacheKey = () => 'anphim-aaa-terrain-pbr-splat-v14';
 }
 shade();
 world.paint(basePosArray,baseColorArray,geo.attributes.normal.array,materials[0].color);
 // The ground colours as designed, for the Studio to go back to when it clears its paint.
 const designColorArray=new Float32Array(baseColorArray);
 applyCampusPaving(P,materials[3],materials[2]);
 const terrain=new T.Mesh(geo,materials);terrain.name='continuous-ground';terrain.receiveShadow=true;scene.add(terrain);
 const stairs=[],surfaceHeight=(x,z)=>{for(const s of stairs){const along=s.axis==='x'?x:z,across=s.axis==='x'?z:x;if(Math.abs(across-s.cross)<=s.width/2&&along>=s.start-1.2&&along<=s.end+1.2){const t=T.MathUtils.clamp((along-s.start)/(s.end-s.start),0,1);return s.high-Math.min(s.count,Math.floor(t*s.count))*s.rise;}}return height(x,z);};
 const courts=[],surfaces=[],bins=new Map(),midpointList=[],heightSyncListeners=[];let pathList=[];
 const key=(x,z)=>Math.floor(x/5)+','+Math.floor(z/5);
 function syncLiveBuffers(updatePos=true,updateCol=true,brush){
  const pAttr=geo.attributes.position,cAttr=geo.attributes.color;
  if(updatePos&&pAttr){
   for(let i=0;i<baseCount;i++)pAttr.setY(i,basePosArray[i*3+1]);
   for(let m=0;m<midpointList.length;m++){const [n,a,b]=midpointList[m];pAttr.setY(n,(pAttr.getY(a)+pAttr.getY(b))*.5);}
   pAttr.needsUpdate=true;
   shade();
   for(const listener of heightSyncListeners)listener(brush);
  }
  if(updateCol&&cAttr){
   for(let i=0;i<baseCount;i++)cAttr.setXYZ(i,baseColorArray[i*3],baseColorArray[i*3+1],baseColorArray[i*3+2]);
   for(let m=0;m<midpointList.length;m++){const [n,a,b]=midpointList[m];cAttr.setXYZ(n,(cAttr.getX(a)+cAttr.getX(b))*.5,(cAttr.getY(a)+cAttr.getY(b))*.5,(cAttr.getZ(a)+cAttr.getZ(b))*.5);}
   cAttr.needsUpdate=true;
  }
 }
 function rebuild(paths){if(paths)pathList=paths;bins.clear();for(const p of pathList){if(p.hidden||!p.curve||p.renderedSurface||(p.class===1&&!p.useGroundTriangles))continue;const n=Math.max(2,Math.ceil(p.curve.getLength()/.4));let prev=p.curve.getPointAt(0);for(let i=1;i<=n;i++){const q=p.curve.getPointAt(i/n),r=p.width/2,seg={a:prev,b:q,r,kind:p.materialKind||(p.class===1?2:1),id:p.id};for(let x=Math.floor((Math.min(prev.x,q.x)-r)/5);x<=Math.floor((Math.max(prev.x,q.x)+r)/5);x++)for(let z=Math.floor((Math.min(prev.z,q.z)-r)/5);z<=Math.floor((Math.max(prev.z,q.z)+r)/5);z++){const k=x+','+z;if(!bins.has(k))bins.set(k,[]);bins.get(k).push(seg);}prev=q;}}
 const index=materials.map(()=>[]);function type(x,z){let kind=0;for(const s of bins.get(key(x,z))||[]){const dx=s.b.x-s.a.x,dz=s.b.z-s.a.z,t=T.MathUtils.clamp(((x-s.a.x)*dx+(z-s.a.z)*dz)/(dx*dx+dz*dz||1),0,1);if(Math.hypot(x-s.a.x-t*dx,z-s.a.z-t*dz)<=s.r){if(s.kind===1)return 1;kind=s.kind||2;}}for(const c of courts){if(c.hidden||!c.useGroundTriangles)continue;const rx=x-c.x,rz=z-c.z,rot=c.rotY||0,cos=rot?Math.cos(-rot):1,sin=rot?Math.sin(-rot):0,lx=rx*cos-rz*sin,lz=rx*sin+rz*cos,cr=Math.min(c.r??1,c.w/2,c.d/2),dx=Math.max(Math.abs(lx)-(c.w/2-cr),0),dz=Math.max(Math.abs(lz)-(c.d/2-cr),0);if(dx*dx+dz*dz<=cr*cr)kind=c.kind||3;}return kind;}
 const vertices=Array.from(basePosArray),vColors=Array.from(baseColorArray),midCache=new Map();midpointList.length=0;
 function midpoint(a,b){const k=Math.min(a,b)+':'+Math.max(a,b);if(midCache.has(k))return midCache.get(k);const n=vertices.length/3;vertices.push((vertices[a*3]+vertices[b*3])/2,(vertices[a*3+1]+vertices[b*3+1])/2,(vertices[a*3+2]+vertices[b*3+2])/2);vColors.push((vColors[a*3]+vColors[b*3])/2,(vColors[a*3+1]+vColors[b*3+1])/2,(vColors[a*3+2]+vColors[b*3+2])/2);midCache.set(k,n);midpointList.push([n,a,b]);return n;}
 function triangle(a,b,c,depth){const ax=vertices[a*3],az=vertices[a*3+2],bx=vertices[b*3],bz=vertices[b*3+2],cx=vertices[c*3],cz=vertices[c*3+2],kind=type((ax+bx+cx)/3,(az+bz+cz)/3);
 if(depth>0&&(type(ax,az)!==kind||type(bx,bz)!==kind||type(cx,cz)!==kind)){const ab=midpoint(a,b),bc=midpoint(b,c),ca=midpoint(c,a);triangle(a,ab,ca,depth-1);triangle(ab,b,bc,depth-1);triangle(ca,bc,c,depth-1);triangle(ab,bc,ca,depth-1);}else index[kind].push(a,b,c);}
 for(let j=0;j<nz;j++)for(let i=0;i<nx;i++){const a=j*(nx+1)+i,b=a+1,c=a+nx+1,d=c+1,x=GX0+i*stepX,z=GZ0+j*stepZ;if(Math.abs(x)>70||z<-65||z>45){index[0].push(a,c,b,b,c,d);}else{triangle(a,c,b,2);triangle(b,c,d,2);}}
 geo.setAttribute('position',new T.Float32BufferAttribute(vertices,3));
 geo.setAttribute('color', new T.Float32BufferAttribute(vColors, 3));
 const uvs = new Float32Array((vertices.length / 3) * 2);
 const uvScale = 0.45;
 for (let vi = 0; vi < vertices.length / 3; vi++) {
   uvs[vi * 2]     = vertices[vi * 3]     * uvScale;
   uvs[vi * 2 + 1] = vertices[vi * 3 + 2] * uvScale;
 }
 geo.setAttribute("uv", new T.Float32BufferAttribute(uvs, 2));
 geo.clearGroups();let start=0;index.forEach((arr,i)=>{geo.addGroup(start,arr.length,i);start+=arr.length;});const data=new Uint32Array(start);let offset=0;for(const arr of index){data.set(arr,offset);offset+=arr.length;}geo.setIndex(new T.BufferAttribute(data,1));shade();surfaces.splice(0,surfaces.length,...index.map((a,i)=>({material:i,triangles:a.length/3})));}
 const wg=new T.PlaneGeometry(GW,1,320,1);wg.rotateX(-Math.PI/2);const wp=wg.attributes.position;for(let i=0;i<wp.count;i++){let x=wp.getX(i)+(GX0+GX1)/2,s=wp.getZ(i)>0?1:-1;wp.setXYZ(i,x,.18,riverZ(x)+s*riverR(x));}wg.computeVertexNormals();const water=new T.Mesh(wg,new T.MeshStandardMaterial({color:P.colors.water,roughness:0.04,metalness:0.25,transparent:true,opacity:0.90}));water.name='river-only';scene.add(water);
 return {world,seam,grid:{x0:GX0,z0:GZ0,nx,nz,stepX,stepZ,legacy:[506,453],land:15,kept:(rev,x,z,channel)=>landKept(rev,Math.round((x-GX0)/stepX),Math.round((z-GZ0)/stepZ),channel)},designColorArray,designHeight,height,surfaceHeight,stairs,stairDefs,pads,zones,terrain,courts,rebuild,surfaces,riverZ,riverR,waterNormalY:1,riverWidth:[4.6,8.2],materials,baseCount,basePosArray,origHeights,baseColorArray,syncLiveBuffers,tick(t){terrainShaderUniforms.uTime.value=t;},setSunPosition(sx,sz){const l=Math.hypot(sx,sz)||1;terrainShaderUniforms.uSunXZ.value.set(sx/l,sz/l);},onHeightSync(listener){heightSyncListeners.push(listener);}};
}
export function ribbon(){throw Error('Art C surfaces must be part of continuous ground');}
import {districtGroundPads} from './district-layout.js';
import {createWorldLandform,createSeam} from './world-landscape.js';
import {landKept} from './land-kept.js';
