// Authored land masses, not a noise blanket or a wall at a district's boundary.
// The topology still owns every working pad, road entrance and building position.
const smooth = t => {t = Math.max(0,Math.min(1,t)); return t*t*(3-2*t);};
// Polynomial smooth-max: joins overlapping mesas/ridges cleanly without harsh C0 V-crevices.
const smax = (a, b, k = 2.4) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.max(a, b) + h * h * k * 0.25; };

const SHELVES = [
  {kind:'meadow', top:1.7, foot:1.1, points:[[-64,85],[-55,61],[-10,48],[51,50],[83,63],[96,91],[83,116],[48,126],[8,121],[-21,132],[-52,115]]},
  {kind:'snow-mountain', top:7, foot:1.3, points:[[-82,-127],[-84,-151],[-122,-180],[-193,-164],[-229,-125],[-220,-77],[-177,-68],[-134,-87],[-100,-109]]},
  {kind:'red-canyon', top:6, foot:1.5, points:[[80,-145],[112,-174],[176,-181],[227,-161],[241,-121],[211,-91],[156,-90],[108,-100],[84,-116]]}
];

// Elliptical, rotated massifs overlap into saddles; distinct summits replace
// Winterland's old enclosing rim. Mesas have broad benches and broken buttresses.
const MASSIFS = [
  ['snow-mountain',-245,-111,44,50,24,.2,'ridge'],
  ['snow-mountain',-196,-65,28,24,14,.4,'ridge'],
  ['snow-mountain',-83,-109,18,15,12,-.2,'ridge'],
  ['red-canyon',164,-217,61,42,45,-.2,'mesa'],
  ['red-canyon',238,-153,39,42,33,.4,'mesa'],
  ['red-canyon',110,-183,26,26,27,-.1,'mesa'],
  ['red-canyon',282,-109,23,27,24,.5,'mesa'],
  ['red-canyon',98,-88,16,12,13,-.3,'mesa'],
  ['film-set',-42,-342,94,58,46,.04,'ridge'],
  ['film-set',30,-297,30,23,18,-.3,'ridge'],
  ['pine-forest',-215,77,36,34,27,-.4,'ridge'],
  ['pine-forest',-105,36,28,19,14,.6,'ridge'],
  ['grassland',192,13,21,12,4.8,.2,'ridge'],
  ['flower-hills',244,99,32,16,5.2,-.3,'ridge']
].map(([kind,x,z,rx,rz,top,turn,form])=>({kind,x,z,rx,rz,top,turn,form,cos:Math.cos(turn),sin:Math.sin(turn)}));

// Signed distance to an irregular, deliberately drawn silhouette. Rounded
// terrace corners come from the warped distance field, not repeating cylinders.
function polygonDistance(x,z,points) {
  let inside=false, nearest=Infinity;
  for(let i=0,j=points.length-1;i<points.length;j=i++) {
    const a=points[j],b=points[i],dx=b[0]-a[0],dz=b[1]-a[1];
    const t=Math.max(0,Math.min(1,((x-a[0])*dx+(z-a[1])*dz)/(dx*dx+dz*dz)));
    nearest=Math.min(nearest,Math.hypot(x-a[0]-t*dx,z-a[1]-t*dz));
    if((a[1]>z)!==(b[1]>z) && x<(b[0]-a[0])*(z-a[1])/(b[1]-a[1])+a[0])inside=!inside;
  }
  return inside?nearest:-nearest;
}

export function createSculptedLandforms() {
  const bins=new Map(),cell=64;
  const forms=[...SHELVES,...MASSIFS];
  for(const f of forms) {
    const reach=f.points?null:Math.max(f.rx,f.rz)*1.2;
    const margin=f.kind==='meadow'?22:f.kind==='red-canyon'?10:9;
    const box=f.points?[Math.min(...f.points.map(p=>p[0]))-margin,Math.min(...f.points.map(p=>p[1]))-margin,Math.max(...f.points.map(p=>p[0]))+margin,Math.max(...f.points.map(p=>p[1]))+margin]:[f.x-reach,f.z-reach,f.x+reach,f.z+reach];
    for(let i=Math.floor(box[0]/cell);i<=Math.floor(box[2]/cell);i++)for(let j=Math.floor(box[1]/cell);j<=Math.floor(box[3]/cell);j++) {
      const key=i+','+j;
      if(!bins.has(key))bins.set(key,[]);
      bins.get(key).push(f);
    }
  }
  const nearby=(x,z)=>bins.get(Math.floor(x/cell)+','+Math.floor(z/cell))||[];
  function sample(f,x,z,withPaint=false) {
    if(f.points) {
      const d=polygonDistance(x,z,f.points)+1.1*Math.sin(x*.13+z*.07)+.65*Math.sin(z*.23-x*.09);
      // The reserve meadow is a broad rolling shoulder, not a stack of
      // polygonal green walls. Keep the rock/snow shelves deliberately tiered.
      if(f.kind==='meadow')return d< -20?null:{height:f.foot+(f.top-f.foot)*smooth((d+20)/42),weight:smooth((d+20)/20)};
      if(f.kind==='snow-mountain')return d< -8?null:{height:f.foot+(f.top-f.foot)*smooth((d+8)/22),weight:smooth((d+8)/10),paint:smooth((d+7.5)/5.5)};
      if(d<(withPaint?-8:-5))return null;
      // Three planted benches with smooth beveled rock faces (wide enough for 0.75m grid without diagonal sawtooth ribbing).
      const step=.25*smooth((d+1.2)/4.2)+.3*smooth((d-4.2)/4.0)+.45*smooth((d-9.0)/4.6);
      return {height:f.foot+(f.top-f.foot)*step,weight:smooth((d+5)/5),paint:smooth((d+8)/5)};
    }
    const dx=x-f.x,dz=z-f.z,u0=(dx*f.cos+dz*f.sin)/f.rx,v0=(-dx*f.sin+dz*f.cos)/f.rz;
    // Two-stage domain warping (CK42BB procedural-landscapes recipe) for natural curved spurs & valleys.
    const qx=.09*Math.sin(v0*2.6+f.x*.07)+.045*Math.cos(u0*3.3-f.z*.05);
    const qy=.09*Math.cos(u0*2.4+f.z*.07)-.045*Math.sin(v0*3.0+f.x*.05);
    const u=u0+qx+.04*Math.sin((v0+qy)*4.8+f.z*.09);
    const v=v0+qy+.04*Math.cos((u0+qx)*4.5-f.x*.09);
    const angle=Math.atan2(v,u),r0=Math.hypot(u,v);
    const r=f.form==='mesa'
      ? r0*(1+.04*Math.sin(5*angle+f.x)*smooth(r0/.45))
      : r0*(1+.05*Math.sin(5*angle+f.x)+.032*Math.sin(9*angle+f.z));
    if(r>=1)return null;
    let h;
    if(f.form==='mesa') {
      // Aspect-aware three-tier mesa bevels: keeps stepped plateau silhouette while capping cliff slope (~55-65 deg) to prevent diagonal grid sawtooth.
      const b=Math.min(.28,Math.max(.18,(f.top/Math.min(f.rx,f.rz))*.26));
      h=.28*smooth((1-r)/b)+.34*smooth((.72-r)/b)+.38*smooth((.42-r)/b);
    } else if(f.form==='peak') {
      // Smooth sculpted alpine shoulders with natural rounded crests instead of needle spikes.
      h=Math.pow(smooth(1-r),1.18)*(1-.08*Math.abs(Math.sin(angle*3+.4))*smooth(r/.35));
      const raw=f.top*h, band=raw/10, tier=Math.floor(band);
      const ledge=10*(tier+smooth((band-tier-.35)/.45));
      h+=(ledge-raw)/f.top*.32*smooth((r-.22)/.25);
    } else {
      // Gentle rolling hillside ridge that merges seamlessly into surrounding terrain.
      const rib=1+.05*Math.sin(u*4.0+v*2.4)+.03*Math.cos(u*2.6-v*3.2+f.x*.1);
      const exp=f.kind==='film-set'?.44:1.05;
      h=Math.pow(smooth(1-r),exp)*rib;
    }
    return {height:1.2+f.top*h,weight:smooth((1-r)/(f.form==='mesa'?.32:.18))};
  }
  function height(x,z,base) {
    let y=base;
    for(const f of nearby(x,z)) {
      const s=sample(f,x,z);
      if(!s)continue;
      if(f.points) {
        const next=y+(s.height-y)*s.weight;
        // Red Canyon shelf builds terraced benches upward without carving a V-trench through taller mesas at its polygon border.
        y=f.kind==='red-canyon'?smax(y,next,2.2):next;
      } else {
        const raised=smax(y,s.height,f.form==='mesa'?2.8:1.6);
        y+=(raised-y)*s.weight;
      }
    }
    return y;
  }
  function biome(x,z,paint) {
    let best=null,weight=0;
    if(paint)paint.canyon=paint.snow=0;
    for(const f of nearby(x,z)) {
      const s=sample(f,x,z,!!paint);
      if(paint && s && f.kind==='red-canyon')paint.canyon=Math.max(paint.canyon,s.paint ?? smooth(s.weight/.25));
      if(paint && s && f.kind==='snow-mountain')paint.snow=Math.max(paint.snow,s.paint ?? smooth(s.weight/.5));
      if(s && s.weight>weight){best=f.kind;weight=s.weight;}
    }
    return weight>.25?best:null;
  }
  // Rendering-only detail mask: retain carved summit/mesa silhouettes without
  // extending the inhabited hills' fine mesh across the entire world.
  const detail=(x,z)=>nearby(x,z).some(f=>{
    if(f.points||f.top<10)return false;
    const dx=x-f.x,dz=z-f.z,u=(dx*f.cos+dz*f.sin)/f.rx,v=(-dx*f.sin+dz*f.cos)/f.rz;
    return u*u+v*v<1.15;
  });
  return {height,biome,detail};
}
