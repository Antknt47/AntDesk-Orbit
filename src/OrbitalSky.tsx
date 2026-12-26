/// <reference types="vite/client" />
import shoreUrl from './shore.png';
import slopesUrl from './slopes.png';
import earthUrl from './earth.jpg';
import cloudUrl from './clouds.jpg';
import detailUrl from './sky-detail.jpg';
import atlasUrl from './sky-atlas.jpg';
import skyUrl from './eso0932a.jpg';
import nightUrl from './night.jpg';
import { useLayoutEffect, useRef, memo } from 'react';
import { look, profile, settings } from './quality';
import { surface } from './surface';
import { rear } from './pilot';
import { advance, cameraFor, flight, orbitTime, publish, sightPhotography } from './navigation';
import catalog from './stars.json';
import matches from './sky-matches.json';
import { orbitFrame, horizonY, project, type OrbitFrame, type Vector } from './orbit';
import type { BackgroundSource } from './ports';

const starGain = 1.16;
const stars = catalog.stars.map(([,ra,dec,m,bv]) => {
  const direction: Vector = [Math.cos(dec!)*Math.cos(ra!),Math.cos(dec!)*Math.sin(ra!),Math.sin(dec!)];
  return {direction, mag:m!, color:bv??0.5, background:0};
});

// Invert the ESO rotation at the measured centroids, not at rounded catalog positions.
const highlights = matches.map(([index,x,y,r,g,bg]) => {
  const lon=(3000-x)*Math.PI/3000, lat=(1500-y)*Math.PI/3000;
  const a=Math.cos(lon)*Math.cos(lat), b=Math.sin(lon)*Math.cos(lat), c=Math.sin(lat);
  const direction:Vector=[-.00183018*a+.48021005*b-.87715162*c,
    -.89094650*a-.39910294*b-.21663604*c,-.45410460*a+.78109867*b+.42857191*c];
  return {...stars[index],direction,background:(r+2*g+bg)/1020};
});

function renderer(gl: WebGL2RenderingContext) {
  const program = gl.createProgram()!;
  function shader(kind:number, text:string) {
    const s = gl.createShader(kind)!;
    gl.shaderSource(s,text);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s,gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(s)??'Sky shader');
    gl.attachShader(program,s);
    gl.deleteShader(s);
  }
  shader(gl.VERTEX_SHADER,`#version 300 es
    layout(location=0) in vec3 direction;
    layout(location=1) in vec3 photometry;
    uniform vec3 forward, up, right;
    uniform vec2 scale;
    uniform vec2 starStyle;
    uniform bool hybrid, faint;
    const float portrait=.82;
    out vec2 profile;
    out vec2 diffusion;
    out vec3 rgb;
    // Display-space peaks for an isolated star. Preserve headroom between bright magnitudes.
    float peakForMagnitude(float m){
      const float stops[8]=float[8](1.,.98,.93,.83,.68,.46,.28,.20);
      float t=clamp(m,-1.,4.)+2.;
      if(m< -1.)t=clamp((m+1.5)*2.,0.,1.);
      if(m>4.)t=6.+clamp((m-4.)*2.,0.,1.);
      int i=min(int(t),6);
      return mix(stops[i],stops[i+1],t-float(i));
    }
    void main(){
      float depth=dot(direction,forward);
      gl_Position=vec4(dot(direction,right)*scale.x,dot(direction,up)*scale.y,0.,depth);
      gl_PointSize=max(3.,6.5-photometry.x*.55)*starStyle.y;
      vec3 tint=mix(vec3(.73,.84,1.),vec3(1.),smoothstep(-.1,.55,photometry.y));
      tint=mix(tint,vec3(1.,.82,.63),smoothstep(.55,1.45,photometry.y));
      rgb=tint*min(1.4,${.25*starGain}*pow(1.55,6.5-photometry.x));
      profile=vec2(0.);
      diffusion=vec2(0.);
      rgb *= 1.+starStyle.x*smoothstep(2.,6.5,photometry.x)*.48;
      if(faint){
        float gain=photometry.x;
        float zoom=clamp(sqrt(scale.x/1.945),.85,1.45);
        // Keep a minimum footprint for stable subpixel motion at 30 Hz.
        float radius=.60+.24*gain;
        float sigma=max(.62,radius*sqrt(zoom)*starStyle.y);
        gl_PointSize=ceil(7.*sigma);
        profile=vec2(-gl_PointSize/sigma,0.);
        // Expand the bright tail while keeping faint stars below the main catalog stars.
        float energy=.013+.39*gain+.29*gain*gain;
        vec3 chroma=vec3(photometry.y,0.,photometry.z);
        chroma-=dot(chroma,vec3(.2126,.7152,.0722));
        vec3 hue=1.+clamp(chroma*3.4,vec3(-.42,-.19,-.42),vec3(.50,.15,.50));
        // Compress only the strongest photographic peaks, retaining their colour ratios.
        float excess=max(0.,energy-.16);
        energy=min(.16,energy)+.15*excess/(.15+excess);
        float visibility=.46+.49*smoothstep(.05,.78,gain);
        rgb=hue*energy*visibility*(.65+.35*starStyle.x);
      }else if(hybrid){
        // Group the sky by apparent magnitude without hard jumps between classes.
        float mag=photometry.x;
        float bright=1.-smoothstep(-1.,4.8,mag);
        float guide=1.-smoothstep(1.25,3.85,mag);
        float primary=1.-smoothstep(-1.5,1.8,mag);
        float zoom=clamp(scale.x/1.945, .83, 2.5);
        float width=(.66+.58*bright+.34*guide+.48*primary)
                    *min(1.12,sqrt(zoom))*starStyle.y;
        // Local plate luminance follows the star, so framing cannot pump its contrast.
        float crowd=smoothstep(.11,.52,photometry.z);
        float anchor=1.-smoothstep(2.25,4.25,mag);
        width=max(.66,width*(1.+anchor*(.19+.065*crowd)));
        diffusion=portrait*vec2(anchor*(.70+.30*crowd),1.-smoothstep(.15,1.15,mag));
        gl_PointSize=ceil((15.+5.*diffusion.y)*width);
        profile=vec2(gl_PointSize/width,bright);
        float peak=min(1.,peakForMagnitude(mag)*(1.+.24*anchor));
        float style=starStyle.x-1.;
        peak+=.18*peak*(style<0.?style:style*(1.-peak));
        rgb=mix(vec3(1.),tint,1.34)*peak;
      }
    }`);
  shader(gl.FRAGMENT_SHADER,`#version 300 es
    precision highp float;
    in vec2 profile;
    in vec2 diffusion;
    in vec3 rgb;
    out vec4 color;
    void main(){
      vec2 p=gl_PointCoord-.5;
      float q=dot(p,p);
      float intensity=exp(-19.*q);
      if(profile.x<0.){
        intensity=exp(-.5*q*profile.x*profile.x);
      }else if(profile.x>0.){
        q*=profile.x*profile.x;
        // Unit peak: move more of the brightest stars' light into the outer halo.
        float halo=.018+.052*profile.y;
        intensity=(.84-halo)*exp(-.59*q)+.16*exp(-.17*q)+halo*exp(-.048*q);
      }
      vec3 light=rgb*intensity;
      if(profile.x>0.){
        // Desaturate the core without adding energy above the magnitude limit.
        float peak=max(rgb.r,max(rgb.g,rgb.b));
        light=mix(light,vec3(peak*intensity),.76*smoothstep(.12,.48,profile.y)*exp(-.76*q));
        // Combine a sharp exposure and a broad coloured diffusion exposure.
        // Both profiles are bounded by the same photometric peak.
        float soft=.34*exp(-.145*q)+.065*exp(-.044*q);
        light=mix(light,max(light,rgb*soft),diffusion.x);
        if(diffusion.y>0.){
          vec2 d=abs(p*profile.x);
          float spike=exp(-5.*min(d.x,d.y))*exp(-.32*max(d.x,d.y));
          float fade=smoothstep(1.,5.,q)*(1.-smoothstep(.32,.49,max(abs(p.x),abs(p.y))));
          light+=rgb*(.08*diffusion.y*spike*fade);
        }
      }
      color=vec4(light,1.);
    }`);
  gl.linkProgram(program);
  if(!gl.getProgramParameter(program,gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program)??'Link');
  gl.useProgram(program);
  const buffer=gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
  gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(stars.concat(highlights).flatMap(s=>[...s.direction,s.mag,s.color,s.background])),gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.enableVertexAttribArray(1);
  bind(buffer);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE,gl.ONE);
  const locations=['forward','up','right','scale','starStyle','hybrid','faint'].map(name=>gl.getUniformLocation(program,name));
  const faintBuffer=gl.createBuffer();
  let uploaded:Float32Array|undefined;
  function bind(source:WebGLBuffer|null) {
    const stride=24;
    gl.bindBuffer(gl.ARRAY_BUFFER,source);
    gl.vertexAttribPointer(0,3,gl.FLOAT,false,stride,0);
    gl.vertexAttribPointer(1,3,gl.FLOAT,false,stride,12);
  }
  return {
    draw(frame:OrbitFrame, style:number, hybrid=false, peaks?:Float32Array) {
      gl.useProgram(program);
      gl.blendFunc(gl.ONE,gl.ONE);
      gl.viewport(0,0,frame.width,frame.height);
      gl.clearColor(hybrid?0:2/255,hybrid?0:5/255,hybrid?0:12/255,1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform3f(locations[0],...frame.forward);
      gl.uniform3f(locations[1],...frame.up);
      gl.uniform3f(locations[2],...frame.right);
      gl.uniform2f(locations[3],2*frame.focalPx/frame.width,2*frame.focalPx/frame.height);
      gl.uniform2f(locations[4],style,hybrid ? Math.max(.75,frame.height/1080) : 1.+style*.18*Math.min(2,frame.height/720));
      gl.uniform1i(locations[5],Number(hybrid));
      if(hybrid && peaks){
        bind(faintBuffer);
        if(uploaded!==peaks){
          gl.bufferData(gl.ARRAY_BUFFER,peaks,gl.STATIC_DRAW);
          uploaded=peaks;
        }
        gl.uniform1i(locations[6],1);
        gl.drawArrays(gl.POINTS,0,peaks.length/6);
        gl.uniform1i(locations[6],0);
        bind(buffer);
      }
      gl.drawArrays(gl.POINTS,hybrid?stars.length:0,hybrid?highlights.length:stars.length);
    },
    dispose(){ gl.deleteBuffer(faintBuffer); gl.deleteBuffer(buffer); gl.deleteProgram(program); }
  };
}

function fallback(ctx:CanvasRenderingContext2D, frame:OrbitFrame) {
  ctx.fillStyle='#02050c';
  ctx.fillRect(0,0,frame.width,frame.height);
  for(const s of stars){
    const p=project(s.direction,frame);
    if(!p||p.x<0||p.x>frame.width||p.y<0||p.y>frame.height)continue;
    ctx.fillStyle=s.color<.25?'#c0d9ff':s.color>.9?'#ffd5a5':'#fff';
    ctx.globalAlpha=Math.min(1,.16*starGain*Math.pow(1.55,6.5-s.mag));
    ctx.beginPath();
    ctx.arc(p.x,p.y,Math.max(.55,1.7-.18*s.mag),0,2*Math.PI);
    ctx.fill();
  }
  ctx.globalAlpha=1;
}


export const OrbitalSky = memo(function OrbitalSky({ override }: { override?: BackgroundSource }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const canvas = ref.current!;
    const gl = override ? null : canvas.getContext('webgl2',{alpha:false,antialias:false,depth:false,stencil:false});
    const ctx = gl ? null : canvas.getContext('2d');
    let points = gl ? renderer(gl) : null;
    let planet: ReturnType<typeof surface> | undefined;
    const image = new Image();
    let panorama = new Image();
    const detail = new Image();
    const night = new Image();
    const cloud = new Image();
    const shore = new Image();
    const slopes = new Image();
    const layers = [night,cloud,shore,slopes];
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    const stationary = new URLSearchParams(location.search).get('sky') === 'static';
    let timer = 0, paused = settings.paused, deadline = 0;
    let nextGlobe = 0, globeTimer = 0;
    let quality = settings.quality;
    const wantsPhoto=()=>quality==='extreme'||sightPhotography;
    let photoRequested=wantsPhoto();
    // Visits on lower presets can keep flying against catalog stars during decode.
    function skyReady() {
      if (!photoRequested) return;
      if (quality==='extreme' || !planet) ready();
      else syncSky();
    }
    function requestSky(){
      if(!photoRequested || panorama.src)return;
      panorama.decoding='async';
      panorama.onload=panorama.onerror=skyReady;
      panorama.src=quality==='atlas'?atlasUrl:skyUrl;
    }
    function syncSky(){
      if(!planet || quality==='extreme')return;
      requestSky();
      const photo=photoRequested && panorama.complete && panorama.naturalWidth ? panorama : undefined;
      if(planet.photographic===!!photo)return;
      planet.setSky(photo);
      canvas.dataset.sky=photo?'eso0932a':'catalog';
      refresh();
    }
    // During a transfer the small globe can advance between low-rate planet draws.
    function pose(stamp:number,fps:number,intermediate=false){
      const w=canvas.width,h=canvas.height,utc=orbitTime();
      const instant=stationary || reduced.matches || !fps;
      const transfer=advance(stamp,settings,fps,instant,settings.speed,utc,36*h/w/(2*Math.tan(Math.PI/6)));
      const camera=cameraFor(import.meta.env.MODE==='localpilot' && rear ? {...settings,yaw:settings.yaw+180} : settings);
      const frame=orbitFrame(utc,w,h,camera,flight);
      publish(frame,shore);
      if(transfer==='arrived' || instant || stamp>=nextGlobe){
        nextGlobe=stamp+(transfer==='moving'?24:180);
        // Submit the planet first. CPU coastline sampling must not delay WebGL.
        queueMicrotask(()=>window.dispatchEvent(new Event('orbitpose')));
      }
      if(transfer==='moving' && fps<30 && !globeTimer){
        globeTimer=window.setTimeout(stepGlobe,Math.max(1,33-(performance.now()-stamp)));
      }
      if(!intermediate)canvas.dataset.lens=String(camera.lens);
      return frame;
    }
    function stepGlobe(){
      globeTimer=0;
      if(!paused && !document.hidden && !gl?.isContextLost() && !canvas.dataset.pendingSky)
        pose(performance.now(),profile().fps,true);
    }
    function draw() {
      clearTimeout(timer);
      timer = 0;
      if (paused || document.hidden || gl?.isContextLost() || canvas.dataset.pendingSky) return;
      const options = profile();
      const scale = Math.min(2,devicePixelRatio*options.scale,
        Math.sqrt(options.pixels/(canvas.clientWidth*canvas.clientHeight)));
      canvas.dataset.quality = quality;
      canvas.dataset.photo = settings.photo;
      canvas.dataset.grade = settings.grade;
      canvas.dataset.stars = settings.stars;
      canvas.dataset.fps = String(options.fps);
      const w = Math.round(canvas.clientWidth*scale), h = Math.round(canvas.clientHeight*scale);
      if (!w || !h) return;
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      const frame=pose(performance.now(),options.fps);
      if (override && ctx) { override.draw(ctx,frame.utcMs); return; }
      if (points && planet) {
        const style = look();
        if(planet.photographic && !planet.hybrid)gl!.viewport(0,0,w,h);
        else points.draw(frame,style.stars,planet.hybrid,planet.peaks);
        planet.draw(frame,settings.photo,style);
      } else if (ctx) {
        fallback(ctx,frame);
        ctx.fillStyle='#08182b';
        ctx.beginPath();
        ctx.moveTo(0,h);
        for (let x=0;x<=w;x++) ctx.lineTo(x,horizonY(frame,x));
        ctx.lineTo(w,h);
        ctx.fill();
      }
      // Present the first transfer frame before requesting a cold panorama.
      if (photoRequested && !panorama.src && planet) syncSky();
      if (stationary || reduced.matches || !options.fps) return;
      const now = performance.now(), step = 1000/(gl ? options.fps : Math.min(5,options.fps));
      deadline = deadline + step <= now ? now + step : deadline + step;
      timer = window.setTimeout(draw,Math.max(1,deadline-now));
    }
    function refresh() { deadline = performance.now(); draw(); }
    function wake() {
      nextGlobe=0;
      if(gl && photoRequested!==wantsPhoto()){
        photoRequested=wantsPhoto();
        if(!photoRequested || panorama.src)syncSky();
      }
      if(!globeTimer && !stationary && !reduced.matches && profile().fps>0 && profile().fps<30)
        globeTimer=window.setTimeout(stepGlobe,1);
      if ((!timer || profile().fps<15) && !paused && !document.hidden){
        clearTimeout(timer);
        timer=window.setTimeout(refresh,16);
      }
    }
    function ready() {
      if (gl && !gl.isContextLost() && image.complete && image.naturalWidth && layers.every(layer => layer.complete)) {
        requestSky();
        if (quality==='extreme' && !detail.src) {
          detail.onload = detail.onerror = skyReady;
          detail.src = detailUrl;
        }
        if (quality==='extreme' && (!panorama.complete || !detail.complete)) {
          canvas.dataset.pendingSky = 'true';
          return;
        }
        delete canvas.dataset.pendingSky;
        const photo = photoRequested && panorama.complete && panorama.naturalWidth ? panorama : undefined;
        planet?.dispose();
        planet = surface(gl,image,night,cloud,shore,slopes,quality,profile().texture,photo,
          detail.naturalWidth===6000 && detail.naturalHeight===3000 ? detail : undefined);
        canvas.dataset.sky = photo ? 'eso0932a' : 'catalog';
        canvas.dataset.renderer = layers.every(layer => layer.naturalWidth) ? 'webgl2' : 'missing-layer';
        refresh();
      }
    }
    function configure() {
      if (quality !== settings.quality) {
        if((quality==='atlas')!==(settings.quality==='atlas')){
          panorama.onload=panorama.onerror=null;
          panorama=new Image();
        }
        quality = settings.quality;
        photoRequested=wantsPhoto();
        if (gl) { ready(); return; }
      }
      if(photoRequested!==wantsPhoto()){
        photoRequested=wantsPhoto();
        syncSky();
      }
      refresh();
    }
    const pause = (event: Event) => { paused = (event as CustomEvent).detail; refresh(); };
    const lost = (event: Event) => { event.preventDefault(); clearTimeout(timer); planet = undefined; };
    const restored = () => { points = renderer(gl!); ready(); };
    if (gl) {
      shore.onload = shore.onerror = ready;
      shore.src = shoreUrl;
      slopes.onload = slopes.onerror = ready;
      slopes.src = slopesUrl;
      cloud.onload = cloud.onerror = ready;
      cloud.src = cloudUrl;
      night.onload = night.onerror = ready;
      night.src = nightUrl;
      image.onload = ready;
      image.onerror = () => { canvas.dataset.renderer = 'texture-error'; };
      image.src = earthUrl;
    } else canvas.dataset.renderer = 'canvas';
    canvas.addEventListener('webglcontextlost',lost);
    canvas.addEventListener('webglcontextrestored',restored);
    window.addEventListener('orbitsettings',configure);
    window.addEventListener('orbitnavigate',wake);
    window.addEventListener('orbitpause',pause);
    document.addEventListener('visibilitychange',refresh);
    window.addEventListener('resize',refresh);
    reduced.addEventListener('change',refresh);
    refresh();
    return () => {
      clearTimeout(timer);
      clearTimeout(globeTimer);
      detail.onload = detail.onerror = null;
      panorama.onload = panorama.onerror = null;
      image.onload = image.onerror = null;
      night.onload = night.onerror = null;
      cloud.onload = cloud.onerror = null;
      shore.onload = shore.onerror = null;
      slopes.onload = slopes.onerror = null;
      canvas.removeEventListener('webglcontextlost',lost);
      canvas.removeEventListener('webglcontextrestored',restored);
      window.removeEventListener('orbitsettings',configure);
      window.removeEventListener('orbitnavigate',wake);
      window.removeEventListener('orbitpause',pause);
      document.removeEventListener('visibilitychange',refresh);
      window.removeEventListener('resize',refresh);
      reduced.removeEventListener('change',refresh);
      points?.dispose();
      planet?.dispose();
      planet=undefined;
    };
  },[override]);
  return <canvas aria-hidden ref={ref} />;
});



