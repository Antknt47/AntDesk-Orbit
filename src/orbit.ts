export type Vector = readonly [number, number, number];
export interface OrbitFrame {
  utcMs: number;
  width: number;
  height: number;
  positionKm: Vector;
  forward: Vector;
  right: Vector;
  up: Vector;
  radial: Vector;
  focalPx: number;
  earthRadiusKm: number;
}
const tilt = 51.6 * Math.PI / 180;
const c = Math.cos(tilt), s = Math.sin(tilt);
export interface Flight { origin: Vector; tangent: Vector; offset: number; direction: 1 | -1 }
export const initialFlight: Flight = {origin:[1,0,0],tangent:[0,c,s],offset:0,direction:1};
export const cross = (a: Vector,b: Vector): Vector => [
  a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]
];
export const dot = (a: Vector,b: Vector) => a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const radius = 6371;
const distance = radius + 400;
const sinDip = Math.sqrt(1 - (radius / distance) ** 2);
const cosDip = radius / distance;
export const periodMs = 2000 * Math.PI * Math.sqrt(distance ** 3 / 398600.4418);
const epoch = Date.UTC(2026, 11, 23, 10, 23, 45);

export const phaseAt = (utcMs:number) => ((utcMs - epoch) % periodMs) * 2 * Math.PI / periodMs;

// Mirror orbital time about the instant of reversal, keeping the same ground point.
export function reversed(state:Flight, utcMs:number):Flight {
  return {...state,direction:state.direction===1?-1:1,
    offset:state.offset+2*state.direction*phaseAt(utcMs)};
}

export interface Camera { lens: number; horizon: number; yaw: number; roll: number }
export const turn = (a: Vector, b: Vector, angle: number): Vector => {
  const m = Math.cos(angle), n = Math.sin(angle);
  return [a[0]*m+b[0]*n,a[1]*m+b[1]*n,a[2]*m+b[2]*n];
};

// Fit a 36 mm gate to the width. Lens zero retains the original vertical FOV.
export function orbitFrame(utcMs: number, width: number, height: number,
  camera: Camera = { lens:0, horizon:0, yaw:0, roll:0 }, flight = initialFlight): OrbitFrame {
  const angle = flight.direction*phaseAt(utcMs) + flight.offset;
  const focalPx = camera.lens ? width*camera.lens/36 : height/(2*Math.tan(Math.PI/6));
  const degrees = Math.PI/180;
  const radial = turn(flight.origin,flight.tangent,angle);
  const tangent:Vector = flight.direction===1 ? flight.tangent :
    [-flight.tangent[0],-flight.tangent[1],-flight.tangent[2]];
  const course = turn(tangent,flight.origin,-angle*flight.direction);
  const side = cross(tangent,flight.origin);
  const ahead = turn(course,side,camera.yaw*degrees);
  const right = turn(side,course,-camera.yaw*degrees);
  const shift = -camera.horizon/100;
  const pitch = Math.asin(sinDip)+Math.atan(shift*height/focalPx);
  const up = turn(radial,ahead,pitch);
  return {
    utcMs, width, height, earthRadiusKm: radius,
    positionKm: [distance*radial[0],distance*radial[1],distance*radial[2]],
    radial, forward: turn(ahead,radial,-pitch), focalPx,
    right: turn(right,up,camera.roll*degrees), up: turn(up,right,-camera.roll*degrees)
  };
}

export function horizonY(frame: OrbitFrame, x: number) {
  const u = (x - frame.width/2) / frame.focalPx;
  // Solve dot(radial, normalized ray) = -sinDip for the upper tangent.
  const dot = (v: Vector) => v[0]*frame.radial[0]+v[1]*frame.radial[1]+v[2]*frame.radial[2];
  const a = dot(frame.forward)+u*dot(frame.right), b = dot(frame.up);
  const d = b*b-sinDip*sinDip;
  const v = (-a*b-sinDip*Math.sqrt(a*a+d*(1+u*u)))/d;
  return frame.height/2-frame.focalPx*v;
}

// Subtract the observer position first for finite-distance objects.
export function project(direction: Vector, frame: OrbitFrame) {
  const dot = (v: Vector) => direction[0]*v[0]+direction[1]*v[1]+direction[2]*v[2];
  const z = dot(frame.forward);
  if (z <= 0) return null;
  return {x:frame.width/2+dot(frame.right)*frame.focalPx/z, y:frame.height/2-dot(frame.up)*frame.focalPx/z};
}

