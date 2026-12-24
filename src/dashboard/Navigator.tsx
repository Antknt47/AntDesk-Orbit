import { useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { ephemeris } from '../ephemeris';
import { axes, bank, current, dragFlight, flight, mask, navigate, navigation, reverseCourse, stopTransfer, tilt } from '../navigation';
import { dot, initialFlight, type Flight, type Vector } from '../orbit';

const size = 192, radius = size/2;
const depth = 93*Math.sin(tilt);
const gapY = depth*Math.sqrt(1-(17/93)**2);
const track = `M-93 0A93 ${depth} 0 0 0 -17 ${gapY}M17 ${gapY}A93 ${depth} 0 0 0 93 0`;
const calculate = ephemeris();
let coast: Uint8ClampedArray | undefined;

// Sample a reduced copy of the same coastline mask used by the planet.
function render(canvas: HTMLCanvasElement, label: HTMLOutputElement) {
  if (!current) return;
  if (!coast && mask?.complete && mask.naturalWidth) {
    const tex = document.createElement('canvas');
    tex.width=1024; tex.height=512;
    const ctx=tex.getContext('2d',{willReadFrequently:true})!;
    ctx.drawImage(mask,0,0,1024,512);
    const pixels=ctx.getImageData(0,0,1024,512).data;
    // A blank readback looks like solid land. Retry on the next globe update.
    let hasLand=false, hasSea=false;
    for(let y=8;y<512;y+=16) for(let x=8;x<1024;x+=16){
      const k=(y*1024+x)*4;
      if(pixels[k+3]!==255) return;
      hasLand ||= pixels[k]<112;
      hasSea ||= pixels[k]>144;
    }
    if(hasLand && hasSea) coast=pixels;
  }
  const {angle,rotation:m,sun} = calculate(current);
  const {right,up,view} = axes(current,flight);
  const fixed = ([a,b,c]:Vector): Vector => {
    const x=m[0]*a+m[3]*b+m[6]*c, y=m[1]*a+m[4]*b+m[7]*c;
    return [x*Math.cos(angle)+y*Math.sin(angle),y*Math.cos(angle)-x*Math.sin(angle),m[2]*a+m[5]*b+m[8]*c];
  };
  const [x,y,z]=fixed(current.radial);
  const coord=(v:number,positive:string,negative:string) =>
    (Math.abs(v)*180/Math.PI).toFixed(1)+'°'+(v<0?negative:positive);
  label.textContent=coord(Math.asin(Math.max(-1,Math.min(1,z))),'N','S')+'  '+coord(Math.atan2(y,x),'E','W');
  // Project the same Sun direction used by the main scene into the globe basis.
  const direction:Vector=[sun[0],sun[1],sun[2]];
  const sx=dot(direction,right), sy=dot(direction,up), sz=dot(direction,view);
  const r=fixed(right), u=fixed(up), v=fixed(view);
  const ctx=canvas.getContext('2d')!;
  const image=ctx.createImageData(size,size);
  for(let j=0;j<size;j++) for(let i=0;i<size;i++){
    const a=(i+.5-radius)/radius, b=(radius-j-.5)/radius, h=1-a*a-b*b;
    if(h<=0) continue;
    const d=Math.sqrt(h);
    const lon=Math.atan2(a*r[1]+b*u[1]+d*v[1],a*r[0]+b*u[0]+d*v[0]);
    const lat=Math.asin(Math.max(-1,Math.min(1,a*r[2]+b*u[2]+d*v[2])));
    const tx=Math.floor(512+lon*512/Math.PI)&1023, ty=Math.min(511,Math.floor(256-lat*512/Math.PI));
    const value=coast?.[(ty*1024+tx)*4]??255;
    const land=Math.min(1,Math.max(0,(144-value)/32));
    const grid=Math.min(Math.abs(Math.sin(lon*6)),Math.abs(Math.sin(lat*6)))<.037 ? 17 : 0;
    const solar=a*sx+b*sy+d*sz;
    const day=Math.max(0,Math.min(1,.5+solar*7));
    const light=.23+day*(.53+.24*Math.max(0,solar));
    const k=(j*size+i)*4, rim=1-d;
    const sea=day*(.72+.28*solar);
    image.data[k]=6+grid*.65+land*136*light+rim*18+sea*20;
    image.data[k+1]=15+grid*.8+land*150*light+rim*36+sea*46;
    image.data[k+2]=32+grid+land*146*light+rim*54+sea*60;
    image.data[k+3]=Math.min(255,h*radius*150);
  }
  ctx.putImageData(image,0,0);

  // Project the camera heading onto the local tangent plane before drawing the sector.
  const pitch=dot(current.forward,current.radial);
  const heading=(axis:Vector) => dot(current!.forward,axis)-pitch*dot(current!.radial,axis);
  const bearing=Math.atan2(-heading(up),heading(right));
  const half=Math.atan(current.width/(2*current.focalPx));
  ctx.save();
  ctx.translate(radius*(1+dot(current.radial,right)),radius*(1-dot(current.radial,up)));
  ctx.rotate(bearing);
  const glow=ctx.createRadialGradient(0,0,10,0,0,42);
  glow.addColorStop(0,'#79dfff70');
  glow.addColorStop(1,'#79dfff00');
  ctx.beginPath();
  ctx.arc(0,0,42,-half,half);
  ctx.arc(0,0,13,half,-half,true);
  ctx.fillStyle=glow;
  ctx.fill();
  ctx.restore();
}

interface Start { id:number; x:number; y:number; width:number; utc:number; flight:Flight; locked:boolean; marker:boolean; dragged:boolean }

export function Navigator({now}:{now:number}) {
  const [locked,setLocked]=useState(navigation.locked);
  const map=useRef<HTMLCanvasElement>(null), label=useRef<HTMLOutputElement>(null);
  const start=useRef<Start>();
  const draw=()=>render(map.current!,label.current!);
  useLayoutEffect(draw,[now]);
  useLayoutEffect(()=>{
    let raf=0;
    const update=()=>{ if(!raf) raf=requestAnimationFrame(()=>{raf=0;draw();}); };
    window.addEventListener('orbitpose',update);
    window.addEventListener('orbitsettings',update);
    return ()=>{
      cancelAnimationFrame(raf);
      window.removeEventListener('orbitpose',update);
      window.removeEventListener('orbitsettings',update);
    };
  },[]);
  function begin(e:PointerEvent<HTMLDivElement>){
    if(!current || !e.isPrimary || e.button!==0)return;
    stopTransfer();
    if(e.isTrusted) e.currentTarget.setPointerCapture(e.pointerId);
    start.current={id:e.pointerId,x:e.clientX,y:e.clientY,width:e.currentTarget.clientWidth,
      utc:current.utcMs,flight:{...flight},locked,marker:!!(e.target as Element).closest('.camera-marker'),dragged:false};
  }
  function move(e:PointerEvent<HTMLDivElement>){
    const s=start.current;
    if(!s || s.id!==e.pointerId)return;
    if(!s.dragged && Math.hypot(e.clientX-s.x,e.clientY-s.y)<5)return;
    s.dragged=true;
    const next=dragFlight(s.flight,s.utc,s.locked,(e.clientX-s.x)/s.width,(e.clientY-s.y)/s.width);
    navigate(next);
  }
  return <section className="navigator" aria-label="Orbit navigation">
    <div className="globe" role="group" aria-label="Drag to navigate, press Enter to reverse flight and view" tabIndex={0}
      title={locked?'Drag along orbit':'Drag to rotate orbit and camera'}
      onPointerDown={begin} onPointerMove={move} onPointerUp={e=>{
        const s=start.current;
        if(!s || s.id!==e.pointerId)return;
        move(e);
        if(s.marker && !s.dragged)reverseCourse();
        start.current=undefined;
      }}
      onLostPointerCapture={()=>{start.current=undefined;}} onPointerCancel={()=>{start.current=undefined;}}
      onKeyDown={e=>{
        if(e.key==='Enter' && !e.repeat){reverseCourse();return;}
        if(!current || !['ArrowLeft','ArrowRight','ArrowDown','ArrowUp'].includes(e.key))return;
        e.preventDefault();
        const dx=Number(e.key==='ArrowLeft')-Number(e.key==='ArrowRight');
        const dy=Number(e.key==='ArrowUp')-Number(e.key==='ArrowDown');
        const next=dragFlight(flight,current.utcMs,locked,dx/36,dy/36);
        navigate(next);
      }}>
      <canvas ref={map} width={size} height={size} aria-hidden />
      <svg viewBox="-112 -112 224 224" aria-hidden>
        <circle r="93" stroke="#91bfd9" strokeOpacity=".65"/>
        <g transform={'rotate('+(-bank*180/Math.PI)+')'}>
          <defs>
            <linearGradient id="orbit-track" gradientUnits="userSpaceOnUse" x1="-93" x2="93" y1="0" y2="0">
              <stop stopColor="#cddbea" stopOpacity="0"/>
              <stop offset=".4" stopColor="#f5f9ff" stopOpacity=".88"/>
              <stop offset=".6" stopColor="#f5f9ff" stopOpacity=".88"/>
              <stop offset="1" stopColor="#cddbea" stopOpacity="0"/>
            </linearGradient>
          </defs>
          <path d={track} stroke="url(#orbit-track)" strokeWidth="1.6"/>
          <g className="camera-marker" cursor="pointer" transform={`translate(0 ${depth})`}>
            <title>Reverse flight and view</title>
            <circle r="17" fill="transparent"/>
            <circle r="10" fill="#061426" stroke="white" strokeWidth="2"/>
            <circle r="5" fill="#7ce6ff"/>
          </g>
        </g>
      </svg>
    </div>
    <div className="navigation-info">
      <span>ORBIT</span><output ref={label}/>
      <div className="controls">
        <button type="button" aria-label="Lock orbit" aria-pressed={locked}
          title={locked?'Orbit locked · Click to unlock':'Free rotation · Click to lock'} onClick={()=>{
          stopTransfer();
          navigation.locked=!locked;setLocked(!locked);
        }}>
          <svg viewBox="0 0 20 20" aria-hidden><rect x="4" y="9" width="12" height="9" rx="2"/>
            <path d={locked?'M6 9V6a4 4 0 018 0v3':'M10 9V6a4 4 0 018 0'}/></svg>
        </button>
        <button type="button" aria-label="Reset orbit" title="Reset orbit" onClick={()=>navigate(initialFlight)}>
          <svg viewBox="0 0 20 20" aria-hidden><path d="M3 4v5h5M3 9a7 7 0 117 8"/></svg>
        </button>
      </div>
    </div>
  </section>;
}
