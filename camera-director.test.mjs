import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {register} from 'node:module';

const three=new URL('./vendor/three.module.js',import.meta.url).href;
register('data:text/javascript,'+encodeURIComponent(`export function resolve(s,c,next){return s==='three'?{url:${JSON.stringify(three)},shortCircuit:true}:next(s,c);}`));
const T=await import(three);
const {createCameraDirector}=await import('./camera-director.js');
const {districtPlan,slotFrame,slotLots}=await import('./district-layout.js');

test('Film Studio district and every project lot remain at their requested camera target',()=>{
  const plan=districtPlan(JSON.parse(readFileSync(new URL('./physical-topology.json',import.meta.url))));
  const slot=plan.slots.find(s=>s.id==='district:N1'),frame=slotFrame(slot,plan.template);
  const targets=[frame.center,...slotLots(slot,plan.template).map(l=>frame.toWorld(l.u,l.v))];
  const savedWindow=globalThis.window;
  globalThis.window={addEventListener(){}};
  try{
    let span=100;
    const camera=new T.OrthographicCamera(-100,100,100,-100,.1,2000);
    camera.position.set(0,70,100);
    const controls={target:new T.Vector3(),update(){},addEventListener(){},mouseButtons:{}};
    const director=createCameraDirector({camera,controls,domElement:{},getSpan:()=>span,setSpan:s=>{span=s;}});
    for(const [x,z] of targets){
      const target=new T.Vector3(x,frame.height(x,z),z),position=target.clone().add(new T.Vector3(30,45,60));
      director.flyTo({target,position,span:45},{immediate:true});
      director.update(1000);
      assert.ok(controls.target.distanceTo(target)<1e-8,`Camera clamped Film Studio target at ${x},${z}`);
      assert.ok(camera.position.distanceTo(position)<1e-8,'Camera position shifted with the clamped target');
    }
  }finally{
    if(savedWindow===undefined)delete globalThis.window;else globalThis.window=savedWindow;
  }
});
