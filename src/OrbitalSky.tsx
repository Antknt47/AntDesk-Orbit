/// <reference types="vite/client" />
import shoreUrl from './shore.png';
import slopesUrl from './slopes.png';
import earthUrl from './earth.jpg';
import cloudUrl from './clouds.jpg';
import nightUrl from './night.jpg';
import { useLayoutEffect, useRef, memo } from 'react';
import { look, profile, settings } from './quality';
import { surface } from './surface';
import { advance, flight, publish } from './navigation';
import catalog from './stars.json';
import { orbitFrame, horizonY, project, type OrbitFrame, type Vector } from './orbit';
import type { BackgroundSource } from './ports';

const starGain = 1.16;
const stars = catalog.stars.map(([,ra,dec,m,bv]) => {
  const direction: Vector = [Math.cos(dec!)*Math.cos(ra!),Math.cos(dec!)*Math.sin(ra!),Math.sin(dec!)];
  return {direction, mag:m!, color:bv??0.5};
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
    layout(location=1) in vec2 photometry;
    uniform vec3 forward, up, right;
    uniform vec2 scale;
    uniform vec2 starStyle;
    out vec3 rgb;
    void main(){
      float depth=dot(direction,forward);
      gl_Position=vec4(dot(direction,right)*scale.x,dot(direction,up)*scale.y,0.,depth);
      gl_PointSize=max(3.,6.5-photometry.x*.55)*starStyle.y;
      vec3 tint=mix(vec3(.73,.84,1.),vec3(1.),smoothstep(-.1,.55,photometry.y));
      tint=mix(tint,vec3(1.,.82,.63),smoothstep(.55,1.45,photometry.y));
      rgb=tint*min(1.4,${.25*starGain}*pow(1.55,6.5-photometry.x));
      rgb *= 1.+starStyle.x*smoothstep(2.,6.5,photometry.x)*.48;
    }`);
  shader(gl.FRAGMENT_SHADER,`#version 300 es
    precision highp float;
    in vec3 rgb;
    out vec4 color;
    void main(){
      vec2 p=gl_PointCoord-.5;
      color=vec4(rgb*exp(-19.*dot(p,p)),1.);
    }`);
  gl.linkProgram(program);
  if(!gl.getProgramParameter(program,gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program)??'Link');
  gl.useProgram(program);
  const buffer=gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
  gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(stars.flatMap(s=>[...s.direction,s.mag,s.color])),gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0,3,gl.FLOAT,false,20,0);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1,2,gl.FLOAT,false,20,12);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE,gl.ONE);
  gl.clearColor(2/255,5/255,12/255,1);
  const locations=['forward','up','right','scale','starStyle'].map(name=>gl.getUniformLocation(program,name));
  return {
    draw(frame:OrbitFrame, style:number) {
      gl.useProgram(program);
      gl.blendFunc(gl.ONE,gl.ONE);
      gl.viewport(0,0,frame.width,frame.height);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform3f(locations[0],...frame.forward);
      gl.uniform3f(locations[1],...frame.up);
      gl.uniform3f(locations[2],...frame.right);
      gl.uniform2f(locations[3],2*frame.focalPx/frame.width,2*frame.focalPx/frame.height);
      gl.uniform2f(locations[4],style,1.+style*.18*Math.min(2,frame.height/720));
      gl.drawArrays(gl.POINTS,0,stars.length);
    },
    dispose(){ gl.deleteBuffer(buffer); gl.deleteProgram(program); }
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
    const night = new Image();
    const cloud = new Image();
    const shore = new Image();
    const slopes = new Image();
    const layers = [night,cloud,shore,slopes];
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    const stationary = new URLSearchParams(location.search).get('sky') === 'static';
    let timer = 0, paused = settings.paused, deadline = 0;
    let nextGlobe = 0;
    let quality = settings.quality;
    function draw() {
      clearTimeout(timer);
      timer = 0;
      if (paused || document.hidden || gl?.isContextLost()) return;
      const options = profile();
      const scale = Math.min(2,devicePixelRatio*options.scale,
        Math.sqrt(options.pixels/(canvas.clientWidth*canvas.clientHeight)));
      canvas.dataset.quality = quality;
      canvas.dataset.photo = settings.photo;
      canvas.dataset.lens = String(settings.lens);
      canvas.dataset.grade = settings.grade;
      canvas.dataset.stars = settings.stars;
      canvas.dataset.fps = String(options.fps);
      const w = Math.round(canvas.clientWidth*scale), h = Math.round(canvas.clientHeight*scale);
      if (!w || !h) return;
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      const stamp = performance.now();
      const transfer = advance(stamp,settings.lens,options.fps,stationary || reduced.matches || !options.fps,settings.speed);
      const frame = orbitFrame(Date.now(),w,h,settings,flight);
      publish(frame,shore);
      if (transfer === 'arrived' || (transfer === 'moving' && stamp>=nextGlobe)) {
        nextGlobe = stamp+80;
        window.dispatchEvent(new Event('orbitpose'));
      }
      if (override && ctx) { override.draw(ctx,frame.utcMs); return; }
      if (points && planet) {
        const style = look();
        points.draw(frame,style.stars);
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
      if (stationary || reduced.matches || !options.fps) return;
      const now = performance.now(), step = 1000/(gl ? options.fps : Math.min(5,options.fps));
      deadline = deadline + step <= now ? now + step : deadline + step;
      timer = window.setTimeout(draw,Math.max(1,deadline-now));
    }
    function refresh() { deadline = performance.now(); draw(); }
    function wake() {
      if (!timer && !paused && !document.hidden) timer=window.setTimeout(refresh,16);
    }
    function ready() {
      if (gl && !gl.isContextLost() && image.complete && image.naturalWidth && layers.every(layer => layer.complete)) {
        planet?.dispose();
        planet = surface(gl,image,night,cloud,shore,slopes,quality,profile().texture);
        canvas.dataset.renderer = layers.every(layer => layer.naturalWidth) ? 'webgl2' : 'missing-layer';
        refresh();
      }
    }
    function configure() {
      if (quality !== settings.quality) {
        quality = settings.quality;
        if (planet) { ready(); return; }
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
    };
  },[override]);
  return <canvas aria-hidden ref={ref} />;
});



