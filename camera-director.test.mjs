import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {register} from 'node:module';

const three=new URL('./vendor/three.module.js',import.meta.url).href;
register('data:text/javascript,'+encodeURIComponent(`export function resolve(s,c,next){return s==='three'?{url:${JSON.stringify(three)},shortCircuit:true}:next(s,c);}`));
const T=await import(three);
const {createCameraDirector}=await import('./camera-director.js');
const {districtGroundPads,districtPlan,slotFrame,slotLots}=await import('./district-layout.js');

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

test('the camera eases to a Winterland lot and reaches the edges of every district',()=>{
  const topology=JSON.parse(readFileSync(new URL('./physical-topology.json',import.meta.url)));
  const plan=districtPlan(topology), districtPads=districtGroundPads(topology);
  const snow=plan.slots.find(s=>s.clientId==='k87k'), frame=slotFrame(snow,plan.template);
  const {u,v,s}=slotLots(snow,plan.template).at(-1),[x,z]=frame.toWorld(u,v);
  const savedWindow=globalThis.window;
  globalThis.window={addEventListener(){}};
  try{
    let span=100;
    const camera=new T.OrthographicCamera(-100,100,100,-100,.1,2000);
    camera.position.set(0,70,100);
    const controls={target:new T.Vector3(),update(){},addEventListener(){},mouseButtons:{},
      minPolarAngle:0,maxPolarAngle:Math.PI,minDistance:0,maxDistance:Infinity};
    const director=createCameraDirector({camera,controls,domElement:{},getSpan:()=>span,setSpan:n=>{span=n;},districtPads});
    const target=new T.Vector3(x,frame.y+frame.road.elevation(s),z),offset=new T.Vector3(30,45,60);
    const position=target.clone().add(offset);
    director.flyTo({target,position,span:12},{duration:1000});
    director.update(1000);
    assert.deepEqual(controls.target.toArray(),[0,0,0]);
    director.update(1500);
    assert.ok(controls.target.x<0 && controls.target.x>x);
    assert.ok(director.isMoving());
    director.update(2000);
    assert.ok(controls.target.distanceTo(target)<1e-8);
    assert.ok(camera.position.distanceTo(position)<1e-8);
    assert.equal(span,12);
    assert.ok(!director.isMoving());
    for(const {id,x,z,hx,hz} of districtPads){
      for(const sign of [-1,1]){
        const corner=new T.Vector3(x+sign*hx,0,z+sign*hz);
        director.flyTo({target:corner,position:corner.clone().add(offset)},{immediate:true});
        director.update(2000);
        assert.ok(controls.target.distanceTo(corner)<1e-8,`Camera clamped ${id} at its edge`);
      }
    }
  }finally{
    if(savedWindow===undefined)delete globalThis.window;else globalThis.window=savedWindow;
  }
});
