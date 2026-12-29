import assert from 'node:assert/strict';
import { runnerImport } from 'vite';
import { dot, orbitFrame, periodMs, project, phaseAt, turn } from '../src/orbit.ts';
import { ephemeris } from '../src/ephemeris.ts';

const load = async name => (await runnerImport('./src/'+name+'.ts',{configFile:false})).module;
const { cityRoute, sunriseEntry, nextSight } = await load('sights');
const { sampleScript, cameraTrack } = await load('sight-script');
const calc=ephemeris();
const base={lens:35,horizon:15,yaw:0,roll:0};
const camera=cameraTrack([
  {...base,seconds:0,yaw:179},
  {...base,seconds:10,yaw:-179},
  {...base,seconds:20,yaw:30,cut:true}
]);
assert.equal(camera(0,5000).yaw,180);
assert.equal(camera(0,19999).yaw,-179);
assert.equal(camera(0,20000).yaw,30);

function frameAt(script,start,ms) {
  const utc=start+ms;
  const {flight,camera}=sampleScript(script,utc,ms,base);
  const frame=orbitFrame(utc,1920,1080,camera,flight);
  const sun=calc(frame).sun;
  const altitude=(Math.asin(dot(sun,frame.radial))+Math.acos(6371/6771))*180/Math.PI;
  const point=project(sun,frame);
  const visible=altitude>=0 && point && point.x>0 && point.x<1920 && point.y>0 && point.y<1080;
  const along=turn(flight.tangent,flight.origin,-phaseAt(utc)-flight.offset);
  return {frame,camera,point,visible,altitude,forward:dot(along,sun)};
}

let cuts=0, crossings=0, maxPan=0;
for(const month of [2,5,8,11]){
  const start=Date.UTC(2026,month,20);
  for(let h=0;h<24;h++){
    const utc=start+h*3600000, entry=sunriseEntry(utc);
    const shot=frameAt(cityRoute,utc-entry,entry);
    assert.ok(shot.visible && Math.abs(shot.altitude-.55)<.01);
    assert.ok(Math.abs(shot.point.x-960)<40);
    assert.ok(frameAt(cityRoute,utc-entry,entry+5000).altitude>shot.altitude);
  }
  const sunset=nextSight(0,start).script;
  const galaxy=nextSight(1,start).script;
  assert.notEqual(galaxy,cityRoute);
  const initial=frameAt(galaxy,start,0);
  const later=frameAt(galaxy,start,240000);
  // The ephemeris basis uses single-precision components.
  assert.ok(Math.abs(dot(initial.frame.radial,later.frame.radial)-Math.cos(90000*2*Math.PI/periodMs))<1e-6);
  assert.ok(later.altitude<0);
  let last=frameAt(sunset,start,0);
  assert.ok(Math.abs(last.altitude-2)<.01);
  for(let sec=1;sec<=350;sec++){
    const f=frameAt(sunset,start,sec*1000);
    assert.ok(f.altitude<last.altitude);
    if(sec<=300)assert.ok(f.visible,'Sun outside sunset shot at '+sec);
    assert.ok(Math.abs(f.camera.yaw-last.camera.yaw)<.03);
    last=f;
  }
  assert.ok(last.altitude<0);
  last=frameAt(cityRoute,start,0);
  for(let t=10000;t<=2*periodMs;t+=10000){
    const cur=frameAt(cityRoute,start,t);
    assert.ok(dot(cur.frame.radial,last.frame.radial)>.9997);
    const pan=Math.abs(cur.camera.yaw-last.camera.yaw)/10;
    if(cur.forward*last.forward<0){
      assert.ok(pan*10>20);
      assert.ok(Math.abs(cur.altitude)>8);
      cuts++;
    }else{
      maxPan=Math.max(maxPan,pan);
      assert.ok(pan<.01);
    }
    if(last.altitude*cur.altitude<0){
      const at=t-10000*cur.altitude/(cur.altitude-last.altitude);
      const limb=frameAt(cityRoute,start,at);
      assert.ok(Math.abs(limb.point.x-960)<2);
      crossings++;
    }
    last=cur;
  }
}
assert.ok(cuts>=16 && crossings>=16);
console.log('Sight scripts OK',{cuts,crossings,maxPan});
