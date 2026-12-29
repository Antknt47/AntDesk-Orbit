import { pilot } from './pilot';
import { nextSight } from './sights';
import { selectRoute, leaveRoute, flight, clearView, lockCamera, visit, orbitTime } from './navigation';

const presets = {
  atlas: { fps: 5, scale: .75, pixels: 1280*720, texture: 4096 },
  balanced: { fps: 15, scale: 1, pixels: Infinity, texture: 8192 },
  ultra: { fps: 30, scale: 1.25, pixels: 3840*2160, texture: 16384 },
  extreme: { fps: 30, scale: 1, pixels: 1920*1080, texture: 16384 }
};
export type Quality = keyof typeof presets;
export type Photography = 'realistic' | 'cinematic';
export type Language = 'en'|'zh'|'ja';
let preference:Language|'auto' = 'auto';
let hostLanguage = '';
function updateLanguage() {
  const locale = (hostLanguage || navigator.language || 'en').toLowerCase();
  const automatic = locale.startsWith('zh')?'zh':locale.startsWith('ja')?'ja':'en';
  const language = preference==='auto' ? automatic : preference;
  document.documentElement.lang = language==='zh' ? 'zh-Hans' : language;
  if (settings.language===language) return;
  settings.language = language;
  window.dispatchEvent(new Event('orbitlanguage'));
}

export const settings = {
  language:'en' as Language,
  live: location.protocol === 'file:' || new URLSearchParams(location.search).has('live'),
  photo: 'realistic' as Photography, quality: 'balanced' as Quality, motion: 'auto', limit: 30, paused: false,
  lens: 0, horizon: 0, yaw: 0, roll: 0, grade: 'auto', stars: 'auto', ghosts: 'auto', exposure: 0, glare: 100, speed: 30
};

export function look() {
  const cinema = settings.photo === 'cinematic';
  const film = settings.grade === 'auto' ? cinema : settings.grade !== 'neutral';
  const stars = settings.stars === 'auto' ? Number(cinema) :
    settings.stars === 'deep' ? 2 : Number(settings.stars === 'cinematic');
  const ghosts = settings.ghosts === 'auto' ? (cinema ? 2 : 1) :
    ['off','realistic','cinematic','artistic'].indexOf(settings.ghosts);
  return { ghosts, film: Number(film), soft: Number(settings.grade === 'soft'), stars,
    exposure: 2 ** (settings.exposure/100), glare: settings.glare/100 };
}

export function profile() {
  const preset = presets[settings.quality];
  const target = settings.motion === 'auto' ? preset.fps : settings.motion === 'static' ? 0 : Number(settings.motion);
  return { ...preset, fps: Math.min(target,settings.limit) };
}

function change() { window.dispatchEvent(new Event('orbitsettings')); }

let pilotScene=false;
let taskbar = 'auto', manualInset = 48;
function updateInset() {
  let inset = 0;
  if (taskbar === 'manual') inset = manualInset;
  if (taskbar === 'auto' && Math.abs(innerHeight-screen.height) <= 1) {
    // A full-height wallpaper starts at the monitor origin, even above the primary screen.
    const reserved = screen.height-screen.availHeight;
    const top = (screen as Screen & {availTop?:number}).availTop;
    const above = top === undefined ? 0 : top-window.screenY;
    inset = Number.isFinite(reserved) && reserved >= 0 && reserved < screen.height/2
      ? reserved-(above >= 0 && above <= reserved ? above : 0) : manualInset;
  }
  document.documentElement.style.setProperty('--taskbar-inset',inset+'px');
}

updateLanguage();
window.addEventListener('languagechange',updateLanguage);
updateInset();
window.addEventListener('resize',updateInset);
if (screen instanceof EventTarget) screen.addEventListener('change',updateInset);
document.addEventListener('visibilitychange',updateInset);

// Register before React mounts so the initial host callback is retained.
window.wallpaperPropertyListener = {
  applyUserProperties(properties) {
    const language = properties.orbitlanguage?.value;
    if (language==='auto' || language==='zh' || language==='ja' || language==='en') {
      preference = language;
      updateLanguage();
    }
    const source = properties.orbittelemetry?.value;
    if (source === 'live' || source === 'demo') {
      settings.live = source === 'live';
      window.dispatchEvent(new Event('orbittelemetry'));
    }
    const mode = properties.orbittaskbar?.value;
    if (mode === 'auto' || mode === 'manual' || mode === 'off') taskbar = mode;
    const inset = properties.orbitinset?.value;
    if (typeof inset === 'number' && Number.isFinite(inset)) manualInset = Math.round(Math.min(160,Math.max(0,inset)));
    updateInset();
    if (Object.keys(properties).every(key => key === 'orbitlanguage' || key === 'orbittelemetry' || key === 'orbittaskbar' || key === 'orbitinset')) return;
    const quality = properties.orbitquality?.value;
    const photo = properties.orbitphoto?.value;
    if (photo === 'realistic' || photo === 'cinematic') settings.photo = photo;
    const before=[settings.lens,settings.horizon,settings.roll,settings.yaw];
    const lens = Number(properties.orbitlens?.value);
    if ([0,28,35,45,58,85,170].includes(lens)) settings.lens = lens;
    const ghosts = String(properties.orbitghosts?.value);
    if (['auto','off','realistic','cinematic','artistic'].includes(ghosts)) settings.ghosts = ghosts;
    const grade = String(properties.orbitgrade?.value), stars = String(properties.orbitstars?.value);
    if (['auto','neutral','film','soft'].includes(grade)) settings.grade = grade;
    if (['auto','realistic','cinematic','deep'].includes(stars)) settings.stars = stars;
    for (const [key,min,max] of [['horizon',-15,15],['roll',-5,5],['yaw',-30,30],
      ['exposure',-100,50],['glare',0,150],['speed',5,90]] as const) {
      const value = Number(properties['orbit'+key]?.value);
      if (Number.isFinite(value)) settings[key] = Math.max(min,Math.min(max,value));
    }
    if([settings.lens,settings.horizon,settings.roll,settings.yaw].some((v,i)=>v!==before[i]))clearView(true);
    if(import.meta.env.MODE==='localpilot'){
      const command=properties.orbitpilot?.value;
      if(command==='sight' && !pilotScene){
        pilot('reset',flight,()=>{clearView();lockCamera(false);});
        visit(settings,settings.speed,nextSight(0,orbitTime()));
        pilotScene=true;
      }else if(command && command!=='sight'){
        pilotScene=false;
        pilot(command,flight,()=>{leaveRoute();clearView();lockCamera(false);});
      }
    }
    const route=properties.orbitroute?.value;
    if (route==='sunrise' || route==='cities' || route==='classic') selectRoute(route,settings,settings.speed);
    const motion = properties.orbitmotion?.value;
    if (quality === 'atlas' || quality === 'balanced' || quality === 'ultra' || quality === 'extreme') settings.quality = quality;
    if (['auto','static','5','10','15','30'].includes(String(motion))) settings.motion = String(motion);
    change();
  },
  applyGeneralProperties(properties) {
    if (typeof properties.language==='string') {
      hostLanguage = properties.language;
      updateLanguage();
    }
    const fps = Number(properties.fps);
    if (Number.isFinite(fps) && fps > 0) { settings.limit = fps; change(); }
  },
  setPaused(value) {
    settings.paused = value;
    if (!value) updateInset();
    window.dispatchEvent(new CustomEvent('orbitpause', { detail: value }));
  }
};
