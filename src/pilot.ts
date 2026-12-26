import { earthBasis, sunsetFlight } from './sights';
import { cross, initialFlight, phaseAt, turn, type Flight, type Vector } from './orbit';

const rad = Math.PI/180;
let anchor = 0, start = 0, rate = 1;
export let rear = false;
export const pilotTime = () => anchor + (Date.now()-start)*rate;

// Local pilot commands: sunset,azimuth,clearance,utcMs,rate or
// fly,latitude,longitude,bearing,utcMs,rate. Angles are in degrees.
export function pilot(command:unknown, flight:Flight, stop:()=>void) {
  if (typeof command!=='string' || !command) return;
  const [mode,...fields] = command.split(',');
  const values = fields.map(Number);
  if (!fields.every(Boolean) || !values.every(Number.isFinite)) return;
  if (mode==='reset') {
    stop();
    Object.assign(flight,initialFlight);
    anchor=start=0; rate=1; rear=false;
    return;
  }
  if (mode==='hold' || mode==='play') {
    anchor=pilotTime(); start=Date.now(); rate=Number(mode==='play');
    return;
  }
  const sunset=mode==='sunset';
  if ((!sunset && mode!=='fly') || values.length!==(sunset?4:5)) return;
  const [a,b,h] = values;
  const [utc,speed] = values.slice(-2);
  if (utc<946684800000 || utc>4102444800000 || speed<0 || speed>10) return;
  let origin:Vector, tangent:Vector;
  if (sunset) {
    ({origin,tangent}=sunsetFlight(utc,a,b));
  } else {
    if (Math.abs(a)>90 || Math.abs(b)>180) return;
    const [x,y,z]=earthBasis(utc);
    const east=turn(y,x,-b*rad);
    origin=turn(turn(x,y,b*rad),z,a*rad);
    tangent=turn(cross(origin,east),east,h*rad);
  }
  const offset=-phaseAt(utc);
  stop();
  Object.assign(flight,{origin,tangent,offset,direction:1});
  anchor=utc; start=Date.now(); rate=speed; rear=sunset;
}
