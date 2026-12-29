import { cross, dot, initialFlight, orbitFrame, phaseAt, type Camera, reversed, turn, type Flight, type OrbitFrame, type Vector } from './orbit';

import { cityRoute, sunriseEntry, earthBasis, type Sight } from './sights';
import { sampleScript, type SightScript } from './sight-script';
import { pilotTime } from './pilot';
export const orbitTime = () => import.meta.env.MODE==='localpilot' ? pilotTime() : Date.now();

export const bank = 18*Math.PI/180;
export const tilt = 8*Math.PI/180;
export const flight: Flight = {...initialFlight};
let activeScript:SightScript|undefined;
let departure:number|undefined;
type Route = 'sunrise'|'cities'|'classic';
let homeRoute:Route|undefined;

export function selectRoute(route:Route,base:Camera,degrees:number){
  if(homeRoute===route)return;
  const switching=homeRoute!==undefined;
  homeRoute=route;
  // A cold host can deliver its first route after a sightseeing click.
  if(!switching && (tour?.script || activeScript))return;
  if(!switching && (held || target || tour))return;
  if(switching && current)visit(base,degrees,undefined,false);
  else {
    activeScript=route==='classic'?undefined:cityRoute;
    departure=undefined;
  }
}

export function leaveRoute(){
  activeScript=undefined;
  view=undefined;
}
export let current: OrbitFrame | undefined;
export let mask: HTMLImageElement | undefined;

// Share the actual rendered pose, including frozen or reduced-motion frames.
export function publish(frame: OrbitFrame, shore: HTMLImageElement) {
  current = frame;
  mask = shore;
}

export function axes(frame: OrbitFrame, state: Flight) {
  const pole = cross(state.origin,state.tangent);
  const course = cross(pole,frame.radial);
  // Tilt around the course before applying the on-screen bank.
  const north = turn(pole,frame.radial,-tilt);
  return { right: turn(course,north,-bank), up: turn(north,course,bank),
    view: turn(frame.radial,pole,tilt) };
}

function rotate(v: Vector, axis: Vector, angle: number): Vector {
  const a = turn(v,cross(axis,v),angle);
  const k = dot(v,axis)*(1-Math.cos(angle));
  return [a[0]+axis[0]*k,a[1]+axis[1]*k,a[2]+axis[2]*k];
}

// Use the drag-start basis so motion is independent of pointer sampling rate.
export function dragFlight(start: Flight, utc: number, dx: number, dy: number) {
  const frame = orbitFrame(utc,1,1,undefined,start);
  const {right,up} = axes(frame,start);
  const spin = (v: Vector) => rotate(rotate(v,up,-dx*Math.PI),right,-dy*Math.PI);
  return {...start,origin:spin(start.origin),tangent:spin(start.tangent)};
}

let target: Flight | undefined;
let speed = 0, last = 0;

export function stopTransfer() {
  tour=undefined;
  target = undefined;
  speed = 0;
}

export function reverseCourse() {
  activeScript=undefined;
  stopTransfer();
  Object.assign(flight,reversed(flight,orbitTime()));
  navigate({...flight});
}

export function navigate(next: Flight) {
  activeScript=undefined;
  tour=undefined;
  if (next.direction!==flight.direction) Object.assign(flight,reversed(flight,orbitTime()));
  const idle = !target;
  target = next;
  if (idle) {
    last = performance.now();
    window.dispatchEvent(new Event('orbitnavigate'));
  }
}

// Extract a rigid rotation between orbital bases. At a half turn the
// skew part vanishes, but the longest pair sum still gives the axis.
function planeRotation(a: Basis,b: Basis) {
  const from=[a.origin,a.tangent,cross(a.origin,a.tangent)];
  const to=[b.origin,b.tangent,cross(b.origin,b.tangent)];
  const skew=[0,0,0];
  let trace=0, longest=-Infinity, index=0;
  for(let i=0;i<3;i++){
    const v=cross(from[i],to[i]), d=dot(from[i],to[i]);
    for(let j=0;j<3;j++) skew[j]+=v[j];
    trace+=d;
    if(d>longest){longest=d;index=i;}
  }
  const sine=Math.hypot(...skew);
  const angle=Math.atan2(sine,trace-1);
  if(sine<1e-9 && trace<1){
    for(let j=0;j<3;j++) skew[j]=from[index][j]+to[index][j];
  }
  const length=Math.hypot(...skew)||1;
  const axis:Vector=[skew[0]/length,skew[1]/length,skew[2]/length];
  return {angle,axis};
}

type Basis = Pick<Flight,'origin'|'tangent'>;
const rad=Math.PI/180;
let held: {basis:Basis; direction:Flight['direction']} | undefined;
let view: Camera | undefined;
let tour: {start:Basis; axis:Vector; base:Camera; from:Camera; script?:SightScript; entry:number; elapsed:number; duration:number} | undefined;

export const cameraFor=(base:Camera)=>view??base;
export const isLocked=()=>!!held;

function localBasis(state:Flight,utc:number,yaw:number):Basis {
  const angle=state.direction*phaseAt(utc)+state.offset;
  const origin=turn(state.origin,state.tangent,angle);
  const along=turn(state.tangent,state.origin,-angle);
  const tangent=turn(along,cross(along,origin),yaw*rad+(state.direction<0?Math.PI:0));
  return {origin,tangent};
}

function followGround(utc:number) {
  if(!held)return;
  const basis=earthBasis(utc);
  const restore=(v:Vector):Vector=>{
    const component=(i:number)=>v[0]*basis[0][i]+v[1]*basis[1][i]+v[2]*basis[2][i];
    return [component(0),component(1),component(2)];
  };
  flight.origin=restore(held.basis.origin);
  flight.tangent=restore(held.basis.tangent);
  flight.offset=-held.direction*phaseAt(utc);
}

export function lockCamera(lock:boolean) {
  stopTransfer();
  if(lock && current){
    if(!activeScript?.nearestElapsed)activeScript=undefined;
    const utc=current.utcMs, basis=earthBasis(utc);
    const fixed=(v:Vector):Vector=>[dot(v,basis[0]),dot(v,basis[1]),dot(v,basis[2])];
    const a=flight.direction*phaseAt(utc)+flight.offset;
    held={direction:flight.direction,basis:{origin:fixed(current.radial),tangent:fixed(turn(flight.tangent,flight.origin,-a))}};
  }else{
    const utc=orbitTime();
    followGround(utc);
    if(held && current && activeScript?.nearestElapsed){
      departure=utc-activeScript.nearestElapsed(current.utcMs,current.radial);
    }
    held=undefined;
  }
  window.dispatchEvent(new Event('orbitnavigate'));
}

export let sightPhotography=false;

export function clearView(hostCamera=false){
  if(hostCamera && homeRoute===undefined && (tour?.script || activeScript))return;
  if(activeScript && !activeScript.nearestElapsed)activeScript=undefined;
  sightPhotography=false;
  if(tour)stopTransfer();
  view=undefined;
}

export function visit(base:Camera,degrees:number,scene?:{script:SightScript;sight:Sight},nearest=!!scene) {
  lockCamera(false);
  sightPhotography=!!scene?.sight.photography;
  const utc=orbitTime();
  const home=homeRoute==='cities' || homeRoute==='sunrise'?cityRoute:undefined;
  const script=scene?.script ?? home;
  // Measure from the last displayed frame, including paused and locked views.
  const entry=!scene && homeRoute==='sunrise' ? sunriseEntry(utc)
    : nearest && current ? script?.nearestElapsed?.(current.utcMs,current.radial)??0 : 0;
  const from={...cameraFor(base)};
  const {flight:end,camera:to}=script?sampleScript(script,utc,entry,base):{flight:initialFlight,camera:base};
  leaveRoute();
  const a=localBasis(flight,utc,from.yaw), b=localBasis(end,utc,to.yaw);
  const {angle,axis}=planeRotation(a,b);
  const arc=angle/rad;
  const duration=Math.max(.8,1.5*arc/degrees);
  tour={start:a,axis,from,base:{...base},script,entry,elapsed:0,duration};
  last=performance.now();
  window.dispatchEvent(new Event('orbitnavigate'));
}

// Blend the viewing frames directly. A rear-facing shot need not spin the
// camera through 180 degrees in addition to the change of orbital plane.
function moveView(dt:number,instant:boolean,utc:number,wide:number) {
  const t=tour!;
  t.elapsed+=dt;
  const x=instant?1:Math.min(1,t.elapsed/t.duration);
  const f=x*x*(3-2*x);
  // Hold the selected ground point through transfer, then start its clock on arrival.
  const {flight:end,camera:to}=t.script?sampleScript(t.script,utc,t.entry,t.base):{flight:initialFlight,camera:t.base};
  if(x===1){
    Object.assign(flight,end);
    activeScript=t.script;
    departure=t.script?utc-t.entry:undefined;
    view=t.script?to:undefined;
    tour=undefined;
    return 'arrived';
  }
  const endYaw=to.yaw;
  const a=t.start, b=localBasis(end,utc,endYaw);
  const {axis,angle:shortest}=planeRotation(a,b);
  // Keep the same arc if the moving home orbit crosses the antipode.
  const angle=shortest>Math.PI*.5 && dot(axis,t.axis)<0?shortest-2*Math.PI:shortest;
  const origin=rotate(a.origin,axis,angle*f), heading=rotate(a.tangent,axis,angle*f);
  const mix=(a:number,b:number)=>a+(b-a)*f;
  const delta=(endYaw-t.from.yaw)*rad;
  const yaw=t.from.yaw+Math.atan2(Math.sin(delta),Math.cos(delta))*f/rad;
  view={yaw,roll:mix(t.from.roll,to.roll),horizon:mix(t.from.horizon,to.horizon),
    lens:mix(t.from.lens||wide,to.lens||wide)};
  const tangent=turn(heading,cross(heading,origin),-yaw*rad);
  Object.assign(flight,{origin,tangent,offset:-phaseAt(utc),direction:1});
  return 'moving';
}

// Called only by the background frame scheduler. Input replaces the destination
// without drawing or restarting the acceleration ramp on each pointer event.
export function advance(now:number, base:Camera, fps:number, instant:boolean, degrees:number, utc:number, wide:number) {
  if(activeScript && !held){
    departure??=homeRoute==='sunrise'?utc-sunriseEntry(utc):utc;
    const elapsed=Math.max(0,utc-departure);
    const pose=sampleScript(activeScript,utc,elapsed,base);
    Object.assign(flight,pose.flight);
    view=pose.camera;
  }
  followGround(utc);
  if(!target && !tour) return 'idle';
  const dt=Math.min(Math.max(0,(now-last)/1000),Math.min(.20,1.5/Math.max(1,fps)));
  last=now;
  if(tour)return moveView(dt,instant,utc,wide);
  const pose=target!;
  const change=pose.offset-flight.offset;
  const phase=Math.atan2(Math.sin(change),Math.cos(change));
  const {angle,axis}=planeRotation(flight,pose);
  const remaining=Math.abs(phase)+angle;
  const limit=degrees*Math.PI/180*Math.min(1,45/Math.max(1,cameraFor(base).lens));
  speed=Math.min(limit,speed+dt*limit*4.5,Math.sqrt(2*limit*3.2*remaining));
  const step=speed*dt;
  if(instant || remaining<=Math.max(.00001,step)){
    Object.assign(flight,pose);
    stopTransfer();
    return 'arrived';
  }else{
    const t=step/remaining;
    if(angle>1e-10){
      flight.origin=rotate(flight.origin,axis,angle*t);
      flight.tangent=rotate(flight.tangent,axis,angle*t);
    }
    flight.offset+=phase*t;
  }
  return 'moving';
}
