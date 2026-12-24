import { cross, dot, initialFlight, orbitFrame, reversed, turn, type Flight, type OrbitFrame, type Vector } from './orbit';

export const bank = 18*Math.PI/180;
export const tilt = 8*Math.PI/180;
export const flight: Flight = {...initialFlight};
export const navigation = { locked:true };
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
export function dragFlight(start: Flight, utc: number, locked: boolean, dx: number, dy: number) {
  if (locked) {
    const step = Math.PI*(-dx*Math.cos(bank)+dy*Math.sin(bank));
    return {...start,offset:start.offset+step};
  }
  const frame = orbitFrame(utc,1,1,undefined,start);
  const {right,up} = axes(frame,start);
  const spin = (v: Vector) => rotate(rotate(v,up,-dx*Math.PI),right,-dy*Math.PI);
  return {...start,origin:spin(start.origin),tangent:spin(start.tangent)};
}

let target: Flight | undefined;
let speed = 0, last = 0;

export function stopTransfer() {
  target = undefined;
  speed = 0;
}

export function reverseCourse() {
  stopTransfer();
  Object.assign(flight,reversed(flight,Date.now()));
  navigate({...flight});
}

export function navigate(next: Flight) {
  if (next.direction!==flight.direction) Object.assign(flight,reversed(flight,Date.now()));
  const idle = !target;
  target = next;
  if (idle) {
    last = performance.now();
    window.dispatchEvent(new Event('orbitnavigate'));
  }
}

// Extract a rigid rotation between orbital bases. At a half turn the
// skew part vanishes, but the longest pair sum still gives the axis.
function planeRotation(a: Flight,b: Flight) {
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

// Called only by the background frame scheduler. Input replaces the destination
// without drawing or restarting the acceleration ramp on each pointer event.
export function advance(now:number, lens:number, fps:number, instant:boolean, degrees:number) {
  if(!target) return 'idle';
  const pose=target;
  const dt=Math.min(Math.max(0,(now-last)/1000),Math.min(.20,1.5/Math.max(1,fps)));
  last=now;
  const change=pose.offset-flight.offset;
  const phase=Math.atan2(Math.sin(change),Math.cos(change));
  const {angle,axis}=planeRotation(flight,pose);
  const remaining=Math.abs(phase)+angle;
  const limit=degrees*Math.PI/180*Math.min(1,45/Math.max(1,lens));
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
