import { profile, settings } from '../quality';

type Paint = (stamp: number, snap: boolean) => boolean;
const paints = new Set<Paint>();
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
let timer = 0;
let raf = 0;
let due = 0;

function rate() {
  if (settings.paused || document.hidden || reduced.matches) return 0;
  return Math.min(profile().fps,settings.quality==='atlas'?5:settings.quality==='balanced'?15:30);
}

// Share the HUD clock without involving React or requesting another planet draw.
function paint(stamp: number) {
  timer = raf = 0;
  const fps = rate();
  for (const fn of paints) if (!fn(stamp,!fps)) paints.delete(fn);
  if (!fps || !paints.size) return;
  const interval = 1000/fps;
  due = Math.max(due+interval,stamp+interval*.5);
  timer = window.setTimeout(()=>{ raf=requestAnimationFrame(paint); },Math.max(0,due-performance.now()-6));
}

function reset() {
  clearTimeout(timer);
  cancelAnimationFrame(raf);
  due = performance.now();
  paint(due);
}
window.addEventListener('orbitpause',reset);
window.addEventListener('orbitsettings',reset);
document.addEventListener('visibilitychange',reset);
reduced.addEventListener('change',reset);

export function animate(fn: Paint) {
  paints.add(fn);
  if (!timer && !raf) reset();
  return () => { paints.delete(fn); };
}
