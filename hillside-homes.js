import * as T from 'three';
import { batchStaticGroup } from './batch-static.js';
import { createEditableBatch, hasSavedAmenityConfig, applySavedAmenityConfig } from './outdoor-amenities.js';

/** Non-interactive neighborhood scenery. No project, lot or destination IDs:
 * these cabins and backlot villa sets stand only in validated inter-plot gaps. */
export function buildHillsideHomes({frame,slot,parent,batch,mat,editable=false}) {
  const snow=slot.landscape==='snow-mountain';
  const amenityId = snow ? 'a_hillside_snow' : 'a_hillside_villa';
  const useEditable = Boolean(editable || hasSavedAmenityConfig(amenityId));
  const homes = frame.homes();
  if (!homes.length) return;
  const sceneryRoot = new T.Group();
  sceneryRoot.name = `scenery:${slot.id}`;
  sceneryRoot.userData.landscapeProp = true;
  for(const [i,home] of homes.entries()) {
    const group=new T.Group(),b=useEditable ? createEditableBatch() : batch();
    group.name=`scenery:${slot.id}:${i}`;
    group.userData.landscapeProp=true;
    group.position.set(home.u,frame.road.elevation(home.s),home.v);
    group.rotation.y=frame.road.heading(home.s)+(home.side>0?0:Math.PI);
    const stone=mat(snow?0x9baab0:0xc8b493),trim=mat(0xf7efdd),wood=mat(0x794830),glass=mat(snow?0xfbdd9c:0x79c6d2),roof=mat(snow?0xeff6f9:0xb75531);
    b.box(stone,home.w,3.1,home.d,0,-3.05,0);
    b.box(trim,home.w+.12,.18,home.d+.12,0,-.06,0);
    if(snow) {
      b.box(mat(0xe7c99a),5.5,2.8,4.8,0,.12,0);
      b.box(wood,6.2,.18,1.4,0,.12,-2.9);
      for(const x of [-2.7,2.7]) {
        b.box(wood,.12,1.0,1.4,x,.27,-2.9);
        for(const z of [-3.45,-2.35])b.box(wood,.14,1.05,.14,x,.25,z);
      }
      b.box(wood,6.0,.12,.12,0,1.2,-3.48);
      for(const x of [-1.65,-.55,.55,1.65])b.box(wood,.09,.84,.09,x,.32,-3.48);
      for(const side of [-1,1]) {
        const panel=new T.BoxGeometry(6.5,.26,3.6).rotateX(side*.49);
        b.solid(roof,panel,0,3.85,side*1.58);
      }
      b.box(stone,.72,1.7,.72,-1.7,3.95,1.2);
      for(const x of [-1.7,1.7]) {
        b.box(wood,1.35,1.15,.16,x,1.16,-2.46);
        b.box(glass,1.02,.85,.18,x,1.31,-2.55);
        b.box(wood,.08,.85,.2,x,1.31,-2.57);
      }
      b.box(wood,.9,1.9,.16,0,.25,-2.5);
    } else {
      b.box(mat(0xf0dcb9),5.9,2.7,4.7,0,.12,0);
      b.box(roof,6.5,.23,5.1,0,2.9,0);
      b.box(trim,4.2,2.2,3.65,.55,3.12,.35);
      b.box(roof,4.8,.22,4.2,.55,5.32,.35);
      b.solid(roof,new T.ConeGeometry(3.2,.9,4).rotateY(Math.PI/4).scale(1.06,1,.94),.55,5.95,.35);
      b.box(wood,3.9,2.05,.16,-.3,.4,-2.43);
      b.box(glass,3.55,1.78,.18,-.3,.53,-2.53);
      b.box(trim,.13,1.78,.2,-.3,.53,-2.56);
      b.box(glass,2.9,1.35,.12,.55,3.56,-1.55);
      b.box(trim,4.6,.18,1.1,.55,3.12,-2.05);
      b.box(trim,4.5,.11,.11,.55,3.97,-2.55);
      for(const x of [-1.55,-.5,.55,1.6,2.65])b.box(trim,.07,.75,.07,x,3.28,-2.55);
      b.box(stone,2.0,.5,.6,-2.2,.23,-2.95);
      b.box(mat(0x608c43),1.8,.35,.45,-2.2,.73,-2.95);
      b.box(mat(0xd381aa),1.6,.18,.34,-2.2,1.08,-2.95);
    }
    b.build(group,{studioPassThrough:true});
    if (!editable && hasSavedAmenityConfig(amenityId)) {
      applySavedAmenityConfig(group, amenityId, { castPointLight: true });
    }
    sceneryRoot.add(group);
  }
  if (!editable) batchStaticGroup(sceneryRoot);
  sceneryRoot.traverse(o => { if (o.isMesh) { o.userData.studioPassThrough = true; o.userData.landscapeProp = true; } });
  parent.add(sceneryRoot);
}
