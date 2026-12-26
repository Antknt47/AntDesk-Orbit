import { periodMs, phaseAt, type Camera, type Flight, type Vector } from './orbit';

// UTC drives lighting. Only the script clock controls travel and camera cues.
export interface SightScript {
  path: (utc:number,elapsedMs:number) => Flight;
  camera: (utc:number,elapsedMs:number,flight:Flight,base:Camera) => Camera;
  nearestElapsed?: (utc:number,radial:Vector) => number;
}

export function sampleScript(script:SightScript,utc:number,elapsedMs:number,base:Camera) {
  const flight=script.path(utc,elapsedMs);
  return {flight,camera:script.camera(utc,elapsedMs,flight,base)};
}

interface Cue extends Camera {
  seconds:number;
  cut?:boolean;
}

// A cut holds the previous shot up to the exact cue. All other shots use
// zero endpoint velocity and take the shortest arc through the yaw seam.
export function cameraTrack(keys:readonly [Cue,...Cue[]]):SightScript['camera'] {
  for(let i=1;i<keys.length;i++){
    if(keys[i].seconds<=keys[i-1].seconds)throw Error('Camera cues must be in time order');
  }
  return (_,ms)=>{
    const seconds=ms/1000;
    let a=keys[0];
    for(let i=1;i<keys.length;i++){
      const b=keys[i];
      if(seconds>=b.seconds){a=b;continue;}
      if(b.cut || seconds<=a.seconds)return a;
      const x=(seconds-a.seconds)/(b.seconds-a.seconds);
      const f=x*x*(3-2*x);
      const mix=(u:number,v:number)=>u+f*(v-u);
      const delta=(b.yaw-a.yaw)*Math.PI/180;
      return {yaw:a.yaw+Math.atan2(Math.sin(delta),Math.cos(delta))*f*180/Math.PI,
        roll:mix(a.roll,b.roll),horizon:mix(a.horizon,b.horizon),lens:mix(a.lens,b.lens)};
    }
    return a;
  };
}

// Integrate a smooth speed ramp analytically. Sampling after a pause or a
// skipped frame yields the same pose as uninterrupted playback.
export function flyby(start:Flight,rate:number,holdSeconds:number,rampSeconds:number):SightScript['path'] {
  return (utc,ms)=>{
    const t=ms/1000;
    const x=Math.min(1,Math.max(0,(t-holdSeconds)/rampSeconds));
    const ramp=rampSeconds*x*x*x*(1-.5*x);
    const cruise=Math.max(0,t-holdSeconds-rampSeconds);
    const travel=rate*t+(1-rate)*(ramp+cruise);
    const angle=2*Math.PI*(travel*1000%periodMs)/periodMs;
    return {...start,offset:start.direction*(angle-phaseAt(utc))};
  };
}
