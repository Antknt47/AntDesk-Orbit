import { cameraTrack, flyby, type SightScript } from './sight-script';
import { ephemeris } from './ephemeris';
import { cross, dot, orbitFrame, periodMs, phaseAt, turn, type Camera, type Flight, type Vector } from './orbit';

const calculate = ephemeris();
const rad = Math.PI/180;

export interface Sight {
  name: Record<'en'|'zh'|'ja',string>;
  photography?: boolean;
  create: (utc:number,aspect:number) => SightScript | undefined;
}

// J1 uses the solar limb geometry at the visitor's time, not a recorded date.
export function sunsetFlight(utc:number, azimuth:number, clearance:number):Flight {
  const frame=orbitFrame(utc,1,1);
  const {sun}=calculate({...frame,positionKm:[0,0,0]});
  const light:Vector=[sun[0],sun[1],sun[2]];
  const length=Math.hypot(light[0],light[1]);
  const east:Vector=[-light[1]/length,light[0]/length,0];
  const plane=turn(cross(light,east),east,azimuth*rad);
  const arc=Math.PI-Math.asin(frame.earthRadiusKm/Math.hypot(...frame.positionKm))-clearance*rad;
  return {origin:turn(light,plane,arc),tangent:turn(plane,light,-arc),offset:-phaseAt(utc),direction:1};
}

// J2000 axes of the ESO panorama, matching the calibration in surface.ts.
const center:Vector=[-.00183018,-.89094650,-.45410460];
const east:Vector=[.48021005,-.39910294,.78109867];
const pole=cross(center,east);
const galaxyCamera={lens:28,horizon:15,yaw:0,roll:0};

export function milkyWay(utc:number,aspect=16/9) {
  const frame=orbitFrame(utc,1,1);
  const sky=calculate({...frame,positionKm:[0,0,0]});
  const sun:Vector=[sky.sun[0],sky.sun[1],sky.sun[2]];
  const moon:Vector=[sky.moon[0],sky.moon[1],sky.moon[2]];
  const dip=Math.acos(frame.earthRadiusKm/Math.hypot(...frame.positionKm));
  // Place the band in the upper third. The camera travels towards it, so
  // its altitude above the limb increases during the following minute.
  const gate=36/(galaxyCamera.lens*aspect);
  // Near opposition the core is high over the night side. Open the
  // vertical field and raise the camera instead of flying into daylight.
  const opposition=Math.acos(Math.min(1,-dot(center,sun)));
  const wide=opposition<38*rad;
  const camera=wide?{...galaxyCamera,lens:0,horizon:30}:galaxyCamera;
  const clearance=wide?Math.max(28*rad,Math.min(42*rad,53*rad-opposition)):
    Math.min(16*rad,2*Math.atan(.15*gate));
  const elevation=clearance-dip;
  let best=-Infinity, result:{flight:Flight; camera:Camera; longitude:number; target:Vector}|undefined;
  const travel=2*Math.PI*90000/periodMs;
  for(let longitude=-90;longitude<=90;longitude+=3){
    const target=turn(center,east,longitude*rad);
    const separation=dot(target,sun);
    if(separation>Math.cos(48*rad))continue;
    const along=cross(pole,target);
    const moonPenalty=Math.max(0,dot(target,moon)-.93)*25;
    for(let angle=-180;angle<180;angle+=5){
      const up=turn(pole,along,angle*rad);
      const origin=turn(up,target,elevation);
      const tangent=turn(target,up,-elevation);
      const solar=dot(origin,sun), rate=dot(tangent,sun);
      // Reject sunlit orbits and bright ground at the tangent point.
      const end=solar*Math.cos(travel)+rate*Math.sin(travel);
      const limb=solar*Math.cos(dip)+rate*Math.sin(dip);
      if(Math.max(solar,end)>-Math.sin(dip+7*rad) || limb>-.20)continue;
      const slope=Math.abs(Math.sin(angle*rad));
      const score=-Math.abs(longitude)/32-Math.abs(slope-.32)*1.5
        -.75*Math.max(solar,end)-.5*limb-moonPenalty;
      if(score<=best)continue;
      best=score;
      result={camera,flight:{origin,tangent,offset:-phaseAt(utc),direction:1},longitude,target};
    }
  }
  return result;
}

// Periodic timing fitted to the land mask eight degrees ahead of the camera.
// Slow over cities and coasts without a speed step at the Pacific crossing.
function scenicOffset(t:number) {
  return -.1344 + .1458*Math.cos(t) - .3543*Math.sin(t)
    + .0410*Math.cos(2*t) + .1152*Math.sin(2*t)
    - .0603*Math.cos(3*t) + .0045*Math.sin(3*t)
    - .0096*Math.cos(4*t) + .0498*Math.sin(4*t)
    + .0249*Math.cos(5*t) + .0283*Math.sin(5*t)
    - .0036*Math.cos(6*t) - .0092*Math.sin(6*t)
    - .0048*Math.cos(7*t) + .0094*Math.sin(7*t)
    - .0010*Math.cos(8*t) + .0083*Math.sin(8*t);
}

// Repeat ground track selected by a tapered Natural Earth urban population score.
function trackBasis(utc:number) {
  const [x,y,z]=earthBasis(utc);
  const node=49*rad;
  const origin=turn(x,y,node);
  const tangent=turn(turn(y,x,-node),z,35.5*rad);
  return {origin,tangent};
}

// Invert scenic timing at 150 degrees along the track, south of Hawaii.
const pacificPhase=2.942777571668;

function cityPath(utc:number, elapsedMs:number) {
  const {origin,tangent}=trackBasis(utc);
  // Only orbital phase is relative to departure. Earth and Sun still use UTC.
  const phase=pacificPhase+2*Math.PI*(elapsedMs%periodMs)/periodMs;
  const angleAlong=phase+scenicOffset(phase);
  return {origin,tangent,direction:1 as const,offset:angleAlong-phaseAt(utc)};
}

function cityCamera(utc:number,_elapsed:number,flight:Flight,base:Camera) {
  const {origin,tangent}=flight;
  const angleAlong=phaseAt(utc)+flight.offset;
  const frame=orbitFrame(utc,1,1,undefined,flight);
  const {sun}=calculate(frame);
  const light:Vector=[sun[0],sun[1],sun[2]];
  const along=turn(tangent,origin,-angleAlong);
  const across=dot(light,cross(tangent,origin));
  const forward=dot(light,along);
  // Two deliberate reverse-angle cuts at local solar extrema, well away
  // from the limb. Between cuts only the slow change in solar latitude pans.
  const radius=frame.earthRadiusKm/Math.hypot(...frame.positionKm);
  const angle=Math.asin(Math.max(-1,Math.min(1,across/radius)))/rad;
  const yaw=forward>=0?angle:180-angle;
  return {...base,yaw:base.yaw+yaw};
}

export const cityRoute:SightScript={
  path:cityPath,
  camera:cityCamera,
  nearestElapsed(utc,radial){
    const {origin,tangent}=trackBasis(utc);
    const x=dot(radial,origin), y=dot(radial,tangent);
    // At the pole every point is equidistant. Prefer the normal departure.
    if(Math.hypot(x,y)<1e-9)return 0;
    const target=Math.atan2(y,x);
    // The timing curve is monotone and its correction is bounded by one radian.
    let lo=target-1, hi=target+1;
    for(let i=0;i<36;i++){
      const phase=(lo+hi)/2;
      if(phase+scenicOffset(phase)<target)lo=phase;
      else hi=phase;
    }
    const elapsed=((lo+hi)/2-pacificPhase)*periodMs/(2*Math.PI);
    return (elapsed+periodMs)%periodMs;
  }
};

// Find the rising intersection of the existing ground track and the solar limb.
// Invert scenic timing once at departure, then let the route advance normally.
export function sunriseEntry(utc:number) {
  const {origin,tangent}=trackBasis(utc);
  const frame=orbitFrame(utc,1,1);
  const {sun}=calculate({...frame,positionKm:[0,0,0]});
  const light:Vector=[sun[0],sun[1],sun[2]];
  const x=dot(light,origin), y=dot(light,tangent);
  const dip=Math.acos(frame.earthRadiusKm/Math.hypot(...frame.positionKm));
  const target=Math.sin(.55*rad-dip);
  const angle=Math.atan2(y,x)-Math.acos(Math.max(-1,target/Math.hypot(x,y)));
  return cityRoute.nearestElapsed!(utc,turn(origin,tangent,angle));
}

const sights:Sight[]=[{
  name:{en:'Golden Sunset',zh:'黄金日落',ja:'黄金の夕景'},
  create:utc=>({
    path:flyby(sunsetFlight(utc,285,2),.10,350,120),
    camera:cameraTrack([
      {seconds:0,lens:45,horizon:0,yaw:171,roll:1},
      {seconds:255,lens:45,horizon:-15,yaw:180-5.93741609948,roll:2},
      {seconds:350,lens:45,horizon:-15,yaw:175,roll:2},
      {seconds:620,lens:45,horizon:0,yaw:180,roll:0}
    ])
  })
},{
  name:{en:'Milky Way',zh:'银河',ja:'天の川'},
  photography:true,
  create(utc,aspect){
    const aim=milkyWay(utc,aspect);
    if(!aim)return;
    const {camera,flight}=aim;
    // Stretch the solver's 90 seconds of clear sky over four minutes.
    return {
      path:flyby(flight,.375,240,120),
      camera:cameraTrack([
        {...camera,seconds:0},
        {...camera,seconds:240,yaw:2,horizon:camera.horizon+5},
        {...camera,seconds:540,yaw:0}
      ])
    };
  }
},{
  name:{en:'Default orbit',zh:'默认轨道',ja:'初期軌道'},
  create:()=>cityRoute
}];

export function nextSight(index:number,utc:number,aspect=16/9) {
  for(let i=0;i<sights.length;i++){
    const slot=(index+i)%sights.length;
    const sight=sights[slot], script=sight.create(utc,aspect);
    if(script)return {sight,script,next:(slot+1)%sights.length};
  }
}

// Express the local frame in Earth-fixed coordinates and invert it on demand.
export function earthBasis(utc:number) {
  const {angle,rotation:m}=calculate(orbitFrame(utc,1,1));
  const inertial=([x,y,z]:Vector):Vector=>[
    m[0]*x+m[1]*y+m[2]*z,m[3]*x+m[4]*y+m[5]*z,m[6]*x+m[7]*y+m[8]*z
  ];
  return [inertial([Math.cos(angle),Math.sin(angle),0]),
    inertial([-Math.sin(angle),Math.cos(angle),0]),inertial([0,0,1])] as const;
}
