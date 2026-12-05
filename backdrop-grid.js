import * as T from 'three';

/** Coarse far terrain, refined only in occupied hills. Every border segment
 * is shared with its neighbour, including the immutable Studio vertex grid. */
export function buildBackdropGrid(terrain, reach, hash) {
  const g=terrain.grid, base=terrain.basePosArray, cols=g.nx+1;
  const x0=base[0],z0=base[2],x1=base[g.nx*3],z1=base[g.nz*cols*3+2];
  const axis=(nodes,lo,hi)=>{
    const a=[...nodes];a[0]=lo;a[a.length-1]=hi;
    for(let v=lo,step=4.48;v>-reach;step=Math.min(22,step*1.12))a.unshift(v-=step);
    for(let v=hi,step=4.48;v<reach;step=Math.min(22,step*1.12))a.push(v+=step);
    return a.map(Math.fround);
  };
  const xs=axis(terrain.seam.xs,x0,x1),zs=axis(terrain.seam.zs,z0,z1),nx=xs.length-1,nz=zs.length-1;
  const fine=new Uint8Array(nx*nz),fixed=new Uint8Array((nx+1)*(nz+1)),inside=(x,z)=>x>x0&&x<x1&&z>z0&&z<z1;
  for(let j=0;j<nz;j++)for(let i=0;i<nx;i++) {
    const a=xs[i],b=xs[i+1],c=zs[j],d=zs[j+1];
    if(inside((a+b)/2,(c+d)/2))continue;
    // Only the nearby inhabited districts need the Studio's sub-metre mesh.
    const samples=[[a,c],[a,d],[b,c],[b,d],[(a+b)/2,(c+d)/2]];
    fine[j*nx+i]=samples.some(([x,z])=>terrain.seam.precise(x,z))?2:samples.some(([x,z])=>terrain.world.landformDetail(x,z))?1:0;
    if(fine[j*nx+i])for(let v=Math.max(0,j-1);v<=Math.min(nz,j+2);v++)for(let u=Math.max(0,i-1);u<=Math.min(nx,i+2);u++)fixed[v*(nx+1)+u]=1;
  }
  const refined=(i,j)=>i>=0&&j>=0&&i<nx&&j<nz&&fine[j*nx+i];
  const fineLines=(lo,hi,start,step,count,component,stride=1)=>{
    const out=[lo];
    for(let k=stride*Math.ceil((lo-start)/(step*stride));start+k*step<hi;k+=stride) {
      const v=k>=0&&k<=count?base[(component===0?k:k*cols)*3+component]:Math.fround(start+k*step);
      if(v>lo+1e-5&&v<hi-1e-5)out.push(v);
    }
    out.push(hi);return out;
  };
  const onBorder=(x,z)=>(x===x0||x===x1)&&z>=z0&&z<=z1||(z===z0||z===z1)&&x>=x0&&x<=x1;
  const edgeHeight=(x,z)=>{
    const horizontal=z===z0||z===z1,start=horizontal?x0:z0,step=horizontal?g.stepX:g.stepZ;
    const k=Math.max(0,Math.min((horizontal?g.nx:g.nz)-1,Math.floor(((horizontal?x:z)-start)/step)));
    const a=horizontal?(z===z0?0:g.nz*cols)+k:k*cols+(x===x0?0:g.nx),b=a+(horizontal?1:cols);
    const component=horizontal?0:2,t=((horizontal?x:z)-base[a*3+component])/(base[b*3+component]-base[a*3+component]);
    return base[a*3+1]+(base[b*3+1]-base[a*3+1])*t;
  };
  const pos=[],col=[],uv=[],idx=[],cache=new Map(),xi=new Map(xs.map((x,i)=>[x,i])),zi=new Map(zs.map((z,j)=>[z,j]));
  const vertex=(x,z)=>{
    const key=x+','+z;if(cache.has(key))return cache.get(key);
    const i=xi.get(x),j=zi.get(z),distance=Math.hypot(Math.max(x0-x,0,x-x1),Math.max(z0-z,0,z-z1));
    let px=x,pz=z;
    // Keep all patch interfaces axis-aligned; distant cells retain their facets.
    if(distance>14&&i>0&&j>0&&i<nx&&j<nz&&!fixed[j*(nx+1)+i]) {
      const loose=.62*Math.min(1,(distance-14)/13);
      px+=(hash(i+5,j+9)-.5)*loose*Math.min(xs[i+1]-x,x-xs[i-1]);
      pz+=(hash(i+23,j+2)-.5)*loose*Math.min(zs[j+1]-z,z-zs[j-1]);
    }
    const y=onBorder(x,z)?edgeHeight(x,z):terrain.designHeight(px,pz),n=pos.length/3;
    pos.push(px,y,pz);uv.push(px*.45,pz*.45);
    const shade=.04*Math.sin(x*.08)*Math.cos(z*.06)+.035*(Math.sin(x*.025+z*.02)*.5+Math.cos(x*.04-z*.05)*.5)+.045*(Math.sin(x*.047+1.3)*Math.sin(z*.053-.7)+.6*Math.sin((x+z)*.021+2.1));
    col.push(...[.85,1.05,.65].map(f=>T.MathUtils.clamp(1+shade*f,.86,1.12)));
    cache.set(key,n);return n;
  };
  const up=(p,q,r)=>(pos[q*3+2]-pos[p*3+2])*(pos[r*3]-pos[p*3])-(pos[q*3]-pos[p*3])*(pos[r*3+2]-pos[p*3+2])>0;
  const emit=(a,b,c,d,left,right,bottom,top)=>{
    const boundary=[...left.map(z=>vertex(a,z)),...top.slice(1).map(x=>vertex(x,d)),...right.slice(0,-1).reverse().map(z=>vertex(b,z)),...bottom.slice(1,-1).reverse().map(x=>vertex(x,c))];
    if(boundary.length===4) {
      const [p,q,s,r]=boundary,first=up(p,q,r)&&up(r,q,s),second=up(p,q,s)&&up(p,s,r);
      if(first&&(!second||hash(Math.round(a),Math.round(c))<.5))idx.push(p,q,r,r,q,s);else idx.push(p,q,s,p,s,r);
    } else {
      const mid=vertex((a+b)/2,(c+d)/2);
      boundary.forEach((p,k)=>idx.push(mid,p,boundary[(k+1)%boundary.length]));
    }
  };
  for(let j=0;j<nz;j++)for(let i=0;i<nx;i++) {
    const a=xs[i],b=xs[i+1],c=zs[j],d=zs[j+1];
    if(inside((a+b)/2,(c+d)/2))continue;
    const xx=fineLines(a,b,g.x0,g.stepX,g.nx,0),zz=fineLines(c,d,g.z0,g.stepZ,g.nz,2);
    const vertical=x=>(x===x0||x===x1)&&c>=z0&&d<=z1;
    const horizontal=z=>(z===z0||z===z1)&&a>=x0&&b<=x1;
    if(refined(i,j)===2) {
      for(let v=0;v<zz.length-1;v++)for(let u=0;u<xx.length-1;u++) {
        const p=vertex(xx[u],zz[v]),q=vertex(xx[u],zz[v+1]),r=vertex(xx[u+1],zz[v]),s=vertex(xx[u+1],zz[v+1]);
        idx.push(p,q,r,r,q,s);
      }
    } else if(refined(i,j)===1) {
      // Three-metre summit detail; only edges next to an occupied hill or the
      // Studio ground need sub-metre nodes. Other edges share the medium grid.
      const mx=fineLines(a,b,g.x0,g.stepX,g.nx,0,4),mz=fineLines(c,d,g.z0,g.stepZ,g.nz,2,4);
      const dl=refined(i-1,j)===2||vertical(a),dr=refined(i+1,j)===2||vertical(b),db=refined(i,j-1)===2||horizontal(c),dt=refined(i,j+1)===2||horizontal(d);
      for(let v=0;v<mz.length-1;v++)for(let u=0;u<mx.length-1;u++) {
        const x=mx[u],y=mx[u+1],z=mz[v],w=mz[v+1];
        const fx=()=>fineLines(x,y,g.x0,g.stepX,g.nx,0),fz=()=>fineLines(z,w,g.z0,g.stepZ,g.nz,2);
        emit(x,y,z,w,u===0&&dl?fz():[z,w],u===mx.length-2&&dr?fz():[z,w],v===0&&db?fx():[x,y],v===mz.length-2&&dt?fx():[x,y]);
      }
    } else {
      const mz=()=>fineLines(c,d,g.z0,g.stepZ,g.nz,2,4),mx=()=>fineLines(a,b,g.x0,g.stepX,g.nx,0,4);
      const left=refined(i-1,j)===2||vertical(a)?zz:refined(i-1,j)?mz():[c,d],right=refined(i+1,j)===2||vertical(b)?zz:refined(i+1,j)?mz():[c,d];
      const bottom=refined(i,j-1)===2||horizontal(c)?xx:refined(i,j-1)?mx():[a,b],top=refined(i,j+1)===2||horizontal(d)?xx:refined(i,j+1)?mx():[a,b];
      emit(a,b,c,d,left,right,bottom,top);
    }
  }
  const geo=new T.BufferGeometry();
  geo.setAttribute('position',new T.Float32BufferAttribute(pos,3));
  geo.setAttribute('color',new T.Float32BufferAttribute(col,3));
  geo.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
  geo.setIndex(idx);geo.computeVertexNormals();return geo;
}
