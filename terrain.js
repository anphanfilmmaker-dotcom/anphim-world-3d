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
 const stairDefs=[{id:'HQ arrival stair',axis:'z',cross:0,start:10,end:15,high:6.8,low:5.2,count:10,width:5.0}];
 const zones=[{id:'forecourt',x:0,z:6,hx:10.5,hz:4,y:6.8},{id:'commons',x:0,z:-21,hx:10,hz:4,y:5.2},{id:'admin',x:-26,z:-21,hx:12.5,hz:11.5,y:4},{id:'finance',x:-28.5,z:14,hx:11.5,hz:13.5,y:4},{id:'it',x:33.5,z:11.5,hx:13.5,hz:11.5,y:3.8},...pads];
 function unroundedHeight(x,z){let y=.5+5.5*Math.exp(-((x*x)/4225+(z*z)/3364))+.3*Math.sin(x*.05)*Math.cos(z*.04);y+=5*Math.exp(-((x+100)**2/2200+(z+85)**2/900))+7*Math.exp(-((x-112)**2/2300+(z+95)**2/1600));
 for(const p of zones){const d=Math.hypot(Math.max(0,Math.abs(x-p.x)-p.hx),Math.max(0,Math.abs(z-p.z)-p.hz));y=T.MathUtils.lerp(y,p.y,1-smooth(d/9));}
 // District pads: the nearest one sets the level, so two pads close together do not pull each other's ground.
 {let m=0,lv=0,sh=0;for(const p of districtPads){const d=p.gap(x,z);if(d<10){const k=1-smooth(d/10),w=k/(d*d+1e-4);m=Math.max(m,k);lv+=w*p.height(x,z);sh+=w;}}if(sh)y=T.MathUtils.lerp(y,lv/sh,m);}
 // Landscapes around the client districts and on to the far mountains and the sea.
 y=world.shape(x,z,y);
 for(const p of lodgeBenches){const d=Math.hypot(Math.max(0,Math.abs(x-p.x)-10),Math.max(0,Math.abs(z-p.z)-6));if(d<9)y=T.MathUtils.lerp(y,p.y,1-smooth(d/9));}
 // Four continuous working terraces, stitched to existing fixed building platforms.
 if(x>15&&x<57&&z>-35&&z<-11){let ty=5.2-.7*smooth((x-29)/3)-.7*smooth((x-40)/3)-.7*smooth((x-50)/3);const w=(1-smooth(Math.max(0,Math.abs(z+24)-7)/6))*(1-smooth(Math.max(0,Math.abs(x-36)-17)/5)); y=T.MathUtils.lerp(y,ty,w);}
 // A broad longitudinal grading corridor, not a raised road extrusion.
 if(Math.abs(x)<17&&z>6&&z<40){const target=z<10?6.8:(z<15?6.8-1.6*T.MathUtils.clamp((z-10)/5,0,1):(z<24.5?5.2:5.2-T.MathUtils.clamp((z-24.5)/11.5,0,1)));const w=(1-smooth((Math.abs(x)-10)/7))*smooth((z-6)/3)*(1-smooth((z-36)/4));y=T.MathUtils.lerp(y,target,w);}
 if(z>32&&z<42&&Math.abs(x)<26){const w=(1-smooth((Math.abs(x)-12)/14))*(1-smooth((32-z)/3))*(1-smooth((z-39)/3));if(z>=36)y=T.MathUtils.lerp(y,4.2,w);}
 // Exact foundation contact wins at the building footprint, feathered outside.
 for(const p of pads){const d=Math.hypot(Math.max(0,Math.abs(x-p.x)-p.hx),Math.max(0,Math.abs(z-p.z)-p.hz));const maxD=p.feather||3;if(d<maxD)y=T.MathUtils.lerp(y,p.y,1-smooth(d/maxD));}
 // Sunken stairwell trench for Kho Dự Trữ (bld:facility:reserve): drops cleanly deep below stairs/escalators (-2.75m) so zero terrain clips into steps, keeping forecourt flat (lz > 2.2)
 {const res=L.buildings.find(b=>b.id==='bld:facility:reserve');if(res){const rx=res.position[0],rz=res.position[2],ry=res.position[1],rot=res.rotationY||0,c=Math.cos(rot),s=Math.sin(rot);const dxw=x-rx,dzw=z-rz,lx=Math.abs(dxw*c-dzw*s),lz=dxw*s+dzw*c;if(lx<3.45&&lz>-2.1&&lz<2.35){const tAlong=smooth((2.15-lz)/1.65);const wx=1-smooth((lx-2.75)/.65);const wz=smooth((lz+2.1)/.45)*(1-smooth((lz-2.05)/.3));y=T.MathUtils.lerp(y,ry-2.75*tAlong,wx*wz);}}}
 for(const s of stairDefs){const a=s.axis==='x'?x:z,c=s.axis==='x'?z:x;const dAcross=Math.abs(c-s.cross)-s.width/2,dAlong=Math.max(s.start-.5-a,a-s.end-.5),d=Math.max(dAcross,dAlong);if(d<1.5){const t=T.MathUtils.clamp((a-s.start)/(s.end-s.start),0,1);const stepIdx=Math.min(s.count-1,Math.floor(t*s.count));const treadTop=s.high-stepIdx*((s.high-s.low)/s.count);const target=Math.min(treadTop-.11,T.MathUtils.lerp(s.high,s.low,t)-.12);y=T.MathUtils.lerp(y,target,1-smooth(Math.max(0,d)/1.5));}}
 // Natural sunken HQ backyard Koi Pond basin (x=0, z=-38): gently levels the 360° grassy shoreline rim then carves a smooth 0.95m sunken bowl so water sits naturally recessed in the earth!
 {const px=x,pz=z+38;if(Math.abs(px)<18&&Math.abs(pz)<12){const pa=Math.atan2(pz,px),pPinch=1-0.16*Math.cos(2*pa-0.35)+0.08*Math.sin(3*pa),pR=Math.hypot(px/(8.4*pPinch),pz/(4.8*pPinch));if(pR<1.95){const rimY=4.22,rimW=1-smooth((pR-1.02)/0.93);y=T.MathUtils.lerp(y,rimY,rimW);if(pR<1.08){const bowl=1-smooth((pR-0.52)/0.56);y-=0.95*bowl;}}}}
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
  baseColorArray[i*3]   = T.MathUtils.clamp(1.0 + variation * 0.85, 0.86, 1.12) * ao;
  baseColorArray[i*3+1] = T.MathUtils.clamp(1.0 + variation * 1.05, 0.86, 1.12) * ao;
  baseColorArray[i*3+2] = T.MathUtils.clamp(1.0 + variation * 0.65, 0.86, 1.12) * ao;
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
 const terrainShaderUniforms = { uTime: { value: 0 } };
 {
  const groundMat = materials[0];
  groundMat.onBeforeCompile = (shader) => {
   shader.uniforms.uTime = terrainShaderUniforms.uTime;
   shader.vertexShader =
    'varying vec3 vTerrWPos;\nvarying vec3 vTerrWNorm;\n' +
    shader.vertexShader.replace(
     '#include <worldpos_vertex>',
     `#include <worldpos_vertex>
      vTerrWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
      vTerrWNorm = normalize(mat3(modelMatrix) * objectNormal);`
    );
   shader.fragmentShader =
    `uniform float uTime;
     varying vec3 vTerrWPos;
     varying vec3 vTerrWNorm;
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
       {
         float camDist = length(vViewPosition);
         float detailFade = 1.0 - smoothstep(220.0, 560.0, camDist);
         vec2 wp = vTerrWPos.xz;
         float nMacro = terrNoise(wp * 0.065);
         float nMid = terrNoise(wp * 0.28 + vec2(nMacro * 1.4, -nMacro * 1.1));
         float nFine = terrNoise(wp * 1.15);
         float slopeAmt = 1.0 - clamp(vTerrWNorm.y, 0.0, 1.0);
         float lum = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
         float snowMask = smoothstep(0.58, 0.78, lum) * smoothstep(-0.02, 0.08, diffuseColor.b - diffuseColor.g * 0.86);
         float sandMask = smoothstep(0.45, 0.72, lum) * smoothstep(0.04, 0.16, diffuseColor.r - diffuseColor.b) * (1.0 - snowMask);
         // Deep natural Ghibli olive-moss meadow palette & lush earthy micro-texture (matches Sunwind Photos 1 & 2!)
         float grassMask = smoothstep(0.015, 0.11, diffuseColor.g - max(diffuseColor.r, diffuseColor.b)) * (1.0 - snowMask) * (1.0 - sandMask);
         float nUltra = terrNoise(wp * 3.8 + vec2(nFine * 1.3));
         float grassGrain = ((nMid - 0.5) * 0.21 + (nFine - 0.5) * 0.14 + (nUltra - 0.5) * 0.09) * detailFade;
         vec3 meadowOlive = mix(vec3(0.18, 0.30, 0.11), vec3(0.36, 0.45, 0.16), smoothstep(0.22, 0.80, nMacro));
         diffuseColor.rgb = mix(diffuseColor.rgb, mix(diffuseColor.rgb * vec3(0.68, 0.72, 0.54), meadowOlive, 0.56), grassMask);
         vec3 warmTint = mix(vec3(0.88, 0.98, 0.90), vec3(1.14, 1.06, 0.82), nMacro);
         diffuseColor.rgb *= mix(vec3(1.0), warmTint, 0.58 * detailFade * (1.0 - snowMask));
         diffuseColor.rgb *= (1.0 + grassGrain * (1.0 - 0.55 * snowMask));
         // Organic geological strata & mineral grain on steeper slopes (rich rocky earth texture)
         float rockSlope = smoothstep(0.14, 0.44, slopeAmt) * detailFade * (1.0 - snowMask);
         if (rockSlope > 0.01) {
           float strata = sin(vTerrWPos.y * 1.45 + nMacro * 4.2 + nMid * 1.4) * 0.5 + 0.5;
           float mineral = (terrNoise(vec2(wp.x * 0.55, vTerrWPos.y * 1.05) + vec2(nMacro * 1.8)) - 0.5) * 0.16;
           float slopeGrain = (strata - 0.5) * 0.16 + mineral + (nFine - 0.5) * 0.09;
           diffuseColor.rgb *= (1.0 + slopeGrain * rockSlope);
         }
         // Crisp alpine wind-ripples & sunlit snow crystal micro-variation
         float snowWave = (terrNoise(wp * vec2(0.18, 0.42) + vec2(0.0, nMacro * 1.6)) - 0.5) * 0.065 * snowMask * detailFade;
         diffuseColor.rgb += vec3(snowWave * 0.85, snowWave * 0.92, snowWave * 1.08);
         // Gentle sand ripple grain on beaches
         float sandWave = (terrNoise(wp * 0.75) - 0.5) * 0.065 * sandMask * detailFade;
         diffuseColor.rgb *= (1.0 + sandWave);
         // Living shoreline surf & seafoam wash on warm wet sand right along the waterline (SEA_LEVEL = 0.18)
         float sandRimBand = (1.0 - smoothstep(0.05, 0.92, vTerrWPos.y - 0.18)) * smoothstep(-0.35, 0.05, vTerrWPos.y);
         if (sandRimBand > 0.01) {
           vec3 beachSand = mix(vec3(0.79, 0.72, 0.52), vec3(0.92, 0.85, 0.65), smoothstep(0.16, 0.75, vTerrWPos.y));
           diffuseColor.rgb = mix(diffuseColor.rgb, beachSand, sandRimBand * 0.68);
         }
         float shoreBand = (1.0 - smoothstep(0.02, 0.34, abs(vTerrWPos.y - 0.22))) * smoothstep(-0.18, 0.06, vTerrWPos.y);
         if (shoreBand > 0.01) {
           float wave = sin(uTime * 1.75 - vTerrWPos.y * 15.0 + nMacro * 5.2 + nMid * 2.4) * 0.5 + 0.5;
           float foam = smoothstep(0.56, 0.92, wave) * shoreBand * detailFade;
           diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.96, 0.98, 1.0), foam * 0.58);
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
         float wetShore = (1.0 - smoothstep(0.0, 0.55, abs(vTerrWPos.y - 0.24))) * smoothstep(-0.2, 0.1, vTerrWPos.y);
         roughnessFactor = clamp(roughnessFactor + (rNoise - 0.5) * 0.08 * rFade + slopeR * 0.05 - snowR * 0.14 * rFade - wetShore * 0.36 * rFade, 0.42, 0.99);
       }`
     );
  };
  groundMat.customProgramCacheKey = () => 'anphim-aaa-terrain-surface-v3';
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
 return {world,seam,grid:{x0:GX0,z0:GZ0,nx,nz,stepX,stepZ,legacy:[506,453],land:15,kept:(rev,x,z,channel)=>landKept(rev,Math.round((x-GX0)/stepX),Math.round((z-GZ0)/stepZ),channel)},designColorArray,designHeight,height,surfaceHeight,stairs,stairDefs,pads,zones,terrain,courts,rebuild,surfaces,riverZ,riverR,waterNormalY:1,riverWidth:[4.6,8.2],materials,baseCount,basePosArray,origHeights,baseColorArray,syncLiveBuffers,tick(t){terrainShaderUniforms.uTime.value=t;},onHeightSync(listener){heightSyncListeners.push(listener);}};
}
export function ribbon(){throw Error('Art C surfaces must be part of continuous ground');}
import {districtGroundPads} from './district-layout.js';
import {createWorldLandform,createSeam} from './world-landscape.js';
import {landKept} from './land-kept.js';
