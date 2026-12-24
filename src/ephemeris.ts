import { Body, GeoVector, KM_PER_AU, Rotation_EQJ_EQD, SiderealTime } from 'astronomy-engine';
import type { OrbitFrame, Vector } from './orbit';

function geocentric(body: Body, time: Date): Vector {
  const v = GeoVector(body, time, true);
  return [v.x * KM_PER_AU, v.y * KM_PER_AU, v.z * KM_PER_AU];
}

function apparent(body: Vector, observer: Vector, radius: number) {
  const delta = body.map((x, i) => x - observer[i]);
  const range = Math.hypot(...delta);
  return [delta[0]/range, delta[1]/range, delta[2]/range, radius/range] as const;
}

// Interpolate the geocentric ephemeris. Apply observer parallax every frame.
export function ephemeris() {
  function sample(ms: number) {
    const date = new Date(ms);
    return { sun: geocentric(Body.Sun, date), moon: geocentric(Body.Moon, date),
      rotation: Rotation_EQJ_EQD(date).rot.flat(), gast: SiderealTime(date) * Math.PI / 12 };
  }
  let start = NaN;
  let a: ReturnType<typeof sample>, b: typeof a;
  return (frame: OrbitFrame) => {
    const t = Math.floor(frame.utcMs / 60000) * 60000;
    if (start !== t) {
      a = start + 60000 === t ? b : sample(t);
      b = sample(t + 60000);
      start = t;
    }
    const f = (frame.utcMs - start) / 60000;
    const lerp = (x: Vector, y: Vector): Vector => [
      x[0]+(y[0]-x[0])*f, x[1]+(y[1]-x[1])*f, x[2]+(y[2]-x[2])*f
    ];
    const sun = lerp(a.sun,b.sun), moon = lerp(a.moon,b.moon);
    const angle = a.gast + f * ((b.gast-a.gast+2*Math.PI) % (2*Math.PI));
    return {
      sun: apparent(sun, frame.positionKm, 695700),
      moon: apparent(moon, frame.positionKm, 1737.4),
      light: apparent(sun, moon, 0).slice(0,3),
      rotation: a.rotation, angle
    };
  };
}
