// Exact Studio migration check against the PR base, independent of the authored
// mask. Also catches changing geometry/paint without increasing grid.land.
// Usage: node check-terrain-migration.mjs [origin/main]
import {execFileSync} from 'node:child_process';
import {mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join, posix, resolve} from 'node:path';
import {register} from 'node:module';
import {pathToFileURL} from 'node:url';

await import('./node-test-setup.mjs');
const base=process.argv[2]||'origin/main';
const three=pathToFileURL(resolve('vendor/three.webgpu.js')).href;
const threeTsl=pathToFileURL(resolve('vendor/three.tsl.js')).href;
register('data:text/javascript,'+encodeURIComponent(`export function resolve(s,c,next){if(s==='three'||s==='three/webgpu')return{url:${JSON.stringify(three)},shortCircuit:true};if(s==='three/tsl')return{url:${JSON.stringify(threeTsl)},shortCircuit:true};return next(s,c);}`));
const T=await import(three),{createTerrain}=await import('./terrain.js');
const json=file=>JSON.parse(readFileSync(file,'utf8'));
const next=createTerrain(new T.Scene(),json('campus-palette.json'),json('physical-topology.json'));
const root=mkdtempSync(join(tmpdir(),'campus-land-'));
try {
  writeFileSync(join(root,'package.json'),' {"type":"module"}');
  const copied=new Set();
  // Copy the base's module graph, not the working tree's new landform code.
  function copy(file) {
    if(copied.has(file))return;
    copied.add(file);
    const source=execFileSync('git',['show',`${base}:${file}`],{encoding:'utf8',maxBuffer:1<<26});
    mkdirSync(dirname(join(root,file)),{recursive:true});
    writeFileSync(join(root,file),source);
    for(const match of source.matchAll(/(?:from\s+|import\s*)['"](\.[^'"]+)['"]/g))
      copy(posix.normalize(posix.join(posix.dirname(file),match[1].split('?')[0])));
  }
  for(const file of ['terrain.js','physical-topology.json','campus-palette.json'])copy(file);
  const {createTerrain:createBefore}=await import(pathToFileURL(join(root,'terrain.js')));
  const before=createBefore(new T.Scene(),json(join(root,'campus-palette.json')),json(join(root,'physical-topology.json')));
  if(before.baseCount!==next.baseCount || ['x0','z0','nx','nz','stepX','stepZ'].some(k=>before.grid[k]!==next.grid[k]))
    throw Error('The Studio vertex grid changed; index-based saves need a separate migration.');
  if(next.grid.land<before.grid.land)
    throw Error('The terrain revision must never go backwards.');
  const sameRevision=before.grid.land===next.grid.land;
  for(const channel of ['height','color']) {
    const a=channel==='height'?before.origHeights:before.designColorArray;
    const b=channel==='height'?next.origHeights:next.designColorArray;
    const stride=channel==='height'?1:3;
    let kept=0,changed=0;
    for(let i=0;i<next.baseCount;i++) {
      const equal=Array.from({length:stride},(_,k)=>Math.abs(a[i*stride+k]-b[i*stride+k])<1e-5).every(Boolean);
      if(equal)kept++;else changed++;
      const x=next.grid.x0+(i%(next.grid.nx+1))*next.grid.stepX;
      const z=next.grid.z0+Math.floor(i/(next.grid.nx+1))*next.grid.stepZ;
      const actual=sameRevision || next.grid.kept(before.grid.land,x,z,channel);
      if(actual!==equal)throw Error(`${channel} mask mismatch at vertex ${i}: ${equal?'discarded unchanged':'kept obsolete'} ground`);
    }
    console.log(`${channel}: ${kept} unchanged vertices preserved; ${changed} changed vertices replaced (${base}, land ${before.grid.land} → ${next.grid.land})`);
  }
} finally {
  rmSync(root,{recursive:true,force:true});
}
