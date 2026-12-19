// Authored land masses, not a noise blanket or a wall at a district's boundary.
// The topology still owns every working pad, road entrance and building position.
const smooth = t => {t = Math.max(0,Math.min(1,t)); return t*t*(3-2*t);};
// Polynomial smooth-max: joins overlapping mesas/ridges cleanly without harsh C0 V-crevices.
const smax = (a, b, k = 2.4) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.max(a, b) + h * h * k * 0.25; };

const SHELVES = [
  {kind:'meadow', top:1.7, foot:1.1, points:[[-64,85],[-55,61],[-10,48],[51,50],[82,62],[93,81],[88,101],[74,116],[52,124],[18,123],[-21,132],[-52,115]]},
  {kind:'snow-mountain', top:7, foot:1.3, points:[[-82,-127],[-84,-151],[-122,-180],[-193,-164],[-229,-125],[-220,-77],[-177,-68],[-134,-87],[-100,-109]]},
  {kind:'red-canyon', top:6, foot:1.5, points:[[80,-145],[112,-174],[176,-181],[227,-161],[241,-121],[211,-91],[156,-90],[108,-100],[84,-116]]}
];

// Elliptical, rotated massifs overlap into saddles; distinct summits replace
// Winterland's old enclosing rim. Mesas have broad benches and broken buttresses.
const MASSIFS = [
  ['snow-mountain',-245,-111,48,54,28,.2,'peak'],
  ['snow-mountain',-196,-65,32,26,17,.4,'peak'],
  ['snow-mountain',-83,-109,21,17,14,-.2,'peak'],
  ['red-canyon',164,-217,64,46,34,-.2,'mesa'],
  ['red-canyon',238,-153,44,46,27,.4,'mesa'],
  ['red-canyon',110,-183,30,28,22,-.1,'mesa'],
  ['red-canyon',282,-109,26,30,19,.5,'mesa'],
  ['red-canyon',98,-88,18,14,12,-.3,'mesa'],
  ['film-set',-42,-342,96,60,48,.04,'ridge'],
  ['film-set',30,-297,32,25,19,-.3,'ridge'],
  ['pine-forest',-215,77,40,36,30,-.4,'peak'],
  ['pine-forest',-105,36,30,21,15,.6,'ridge'],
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
  const bins=new Map(),cell=64,EMPTY=[];
  const forms=[...SHELVES,...MASSIFS];
  for(const f of forms) {
    const reach=f.points?null:Math.max(f.rx,f.rz)*1.2;
    const margin=f.kind==='meadow'?22:f.kind==='red-canyon'?10:9;
    const box=f.points?[Math.min(...f.points.map(p=>p[0]))-margin,Math.min(...f.points.map(p=>p[1]))-margin,Math.max(...f.points.map(p=>p[0]))+margin,Math.max(...f.points.map(p=>p[1]))+margin]:[f.x-reach,f.z-reach,f.x+reach,f.z+reach];
    const i0=Math.floor(box[0]/cell),i1=Math.floor(box[2]/cell),j0=Math.floor(box[1]/cell),j1=Math.floor(box[3]/cell);
    for(let i=i0;i<=i1;i++)for(let j=j0;j<=j1;j++) {
      const key=(i+4096)*8192+(j+4096);
      let b=bins.get(key);
      if(!b){b=[];bins.set(key,b);}
      b.push(f);
    }
  }
  const nearby=(x,z)=>bins.get((Math.floor(x/cell)+4096)*8192+(Math.floor(z/cell)+4096))||EMPTY;
  const _sampleOut={height:0,weight:0,paint:undefined};
  function sample(f,x,z,withPaint=false) {
    if(f.points) {
      const d=polygonDistance(x,z,f.points)+1.1*Math.sin(x*.13+z*.07)+.65*Math.sin(z*.23-x*.09);
      // The reserve meadow is a broad rolling shoulder, not a stack of
      // polygonal green walls. Keep the rock/snow shelves deliberately tiered.
      if(f.kind==='meadow'){if(d<-20)return null;_sampleOut.height=f.foot+(f.top-f.foot)*smooth((d+20)/42);_sampleOut.weight=smooth((d+20)/20);_sampleOut.paint=undefined;return _sampleOut;}
      if(f.kind==='snow-mountain'){if(d<-8)return null;_sampleOut.height=f.foot+(f.top-f.foot)*smooth((d+8)/22);_sampleOut.weight=smooth((d+8)/10);_sampleOut.paint=smooth((d+7.5)/5.5);return _sampleOut;}
      if(d<(withPaint?-8:-5))return null;
      // Three planted benches with smooth beveled rock faces (wide enough for 0.75m grid without diagonal sawtooth ribbing).
      const step=.25*smooth((d+1.2)/4.2)+.3*smooth((d-4.2)/4.0)+.45*smooth((d-9.0)/4.6);
      _sampleOut.height=f.foot+(f.top-f.foot)*step;_sampleOut.weight=smooth((d+5)/5);_sampleOut.paint=smooth((d+8)/5);return _sampleOut;
    }
    const dx=x-f.x,dz=z-f.z,u0=(dx*f.cos+dz*f.sin)/f.rx,v0=(-dx*f.sin+dz*f.cos)/f.rz;
    // Stronger multi-stage domain warping breaks circular blobs into asymmetric mountain spurs, buttresses & gullies!
    const warpMul = f.form==='mesa' ? 1.45 : f.form==='peak' ? 1.35 : 1.05;
    const qx=(.10*Math.sin(v0*2.4+f.x*.07)+.055*Math.cos(u0*3.1-f.z*.05))*warpMul;
    const qy=(.10*Math.cos(u0*2.2+f.z*.07)-.055*Math.sin(v0*2.9+f.x*.05))*warpMul;
    const u=u0+qx+.055*Math.sin((v0+qy)*4.6+f.z*.08);
    const v=v0+qy+.055*Math.cos((u0+qx)*4.3-f.x*.08);
    const angle=Math.atan2(v,u),r0=Math.sqrt(u*u+v*v);
    // Asymmetric eroded rock spurs + dendritic arroyos (kills round "wedding cake" look on mesas & round domes on peaks!)
    const spur = f.form==='mesa'
      ? (.14*Math.sin(3*angle+f.x*.11)+.09*Math.cos(5*angle-f.z*.09)+.05*Math.sin(8*angle+f.x*.05))*smooth(r0/.28)
      : (.12*Math.sin(3*angle+f.x*.09)+.08*Math.cos(6*angle+f.z*.07)+.045*Math.sin(10*angle-f.x*.04))*smooth(r0/.25);
    const r=r0*(1+spur);
    if(r>=1)return null;
    let h;
    if(f.form==='mesa') {
      // Authentic Utah / Monument Valley Table Mesa: broad sloping talus fan -> steep fluted cliff escarpment -> flat horizontal tabletop cap!
      const cliffEdge = 0.56 + 0.065 * Math.sin(3 * angle + f.x * 0.09) + 0.045 * Math.cos(5 * angle - f.z * 0.07);
      const talus = 0.34 * Math.pow(smooth((1 - r) / 0.58), 1.45);
      const escarpment = 0.66 * smooth((cliffEdge - r) / 0.16);
      // Vertical rain-carved cliff couloirs ONLY along the steep escarpment wall, keeping the tabletop flat & crisp
      const gully = Math.pow(Math.abs(Math.sin(5 * angle + f.z * 0.11 + 0.5 * r)), 1.7) * 0.085 * smooth((r - 0.38) / 0.18) * (1 - smooth((r - 0.84) / 0.16));
      const tilt = 1 + 0.045 * u - 0.035 * v;
      h = Math.max(0, (talus + escarpment - gully) * tilt);
    } else if(f.form==='peak') {
      // Crisp sculpted Alpine mountain massif: distinct pyramidal ridges + eroded glacial couloirs + broad foothill apron!
      const ridgeCrest = 1 - .22 * Math.abs(Math.sin(angle * 2.5 + f.x * .08)) * smooth(r / .22);
      const couloir = .10 * Math.pow(Math.max(0, Math.sin(angle * 5.0 - f.z * .11 + r * 1.4)), 2.0) * smooth((r - .16) / .30) * (1 - smooth((r - .82) / .18));
      const baseSlope = Math.pow(smooth(1 - r), 1.32);
      const sharpSpine = Math.pow(Math.max(0, 1 - r), 1.75) * ridgeCrest;
      h = Math.max(0, baseSlope * 0.48 + sharpSpine * 0.62 - couloir);
    } else {
      // Natural undulating ridge with sunlit spine & subtle valley creases (Hollywood Hills & rolling meadow crests!)
      const spine = 1 + .11 * Math.sin(u * 3.2 + v * 1.8) + .06 * Math.cos(u * 4.8 - v * 3.6 + f.x * .1);
      const valley = .07 * Math.pow(Math.max(0, Math.sin(angle * 4.0 + f.z * .09)), 2.0) * smooth((r - .25) / .4);
      const exp = f.kind === 'film-set' ? .58 : 1.15;
      h = Math.max(0, Math.pow(smooth(1 - r), exp) * spine - valley);
    }
    _sampleOut.height=1.2+f.top*h;_sampleOut.weight=smooth((1-r)/(f.form==='mesa'?.30:.20));_sampleOut.paint=undefined;return _sampleOut;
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
