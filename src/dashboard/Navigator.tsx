import { useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { ephemeris } from '../ephemeris';
import { axes, bank, current, dragFlight, flight, mask, navigate, isLocked, lockCamera, visit, orbitTime, reverseCourse, stopTransfer, tilt } from '../navigation';
import { settings, type Language } from '../quality';
import { nextSight, type Sight } from '../sights';
import { dot, type Flight, type Vector } from '../orbit';

const size = 192, radius = size/2;
const depth = 93*Math.sin(tilt);
const gapY = depth*Math.sqrt(1-(17/93)**2);
const track = `M-93 0A93 ${depth} 0 0 0 -17 ${gapY}M17 ${gapY}A93 ${depth} 0 0 0 93 0`;
const calculate = ephemeris();
let coast: Float32Array | undefined;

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
    if(hasLand && hasSea){
      coast=new Float32Array(1024*512);
      for(let i=0;i<coast.length;i++)coast[i]=Math.min(1,Math.max(0,(144-pixels[i*4])/32));
    }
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
    // Interpolate coverage across the date line instead of snapping coast pixels.
    const x=511.5+lon*512/Math.PI, y=Math.max(0,Math.min(511,255.5-lat*512/Math.PI));
    const ix=Math.floor(x), iy=Math.floor(y), fx=x-ix, fy=y-iy;
    const left=ix&1023, right=(ix+1)&1023, top=iy*1024, bottom=Math.min(511,iy+1)*1024;
    const land=coast ? ((1-fx)*coast[top+left]+fx*coast[top+right])*(1-fy)
      +((1-fx)*coast[bottom+left]+fx*coast[bottom+right])*fy : 0;
    const grid=17*Math.max(0,1-Math.min(Math.abs(Math.sin(lon*6)),Math.abs(Math.sin(lat*6)))/.074);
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

interface Start { id:number; x:number; y:number; width:number; utc:number; flight:Flight; marker:boolean; dragged:boolean }

export function Navigator({lang}:{lang:Language}) {
  const [,refresh]=useState(0);
  type Caption = Sight['name'] | 'reset' | undefined;
  const [message,setCaption]=useState<Caption>();
  const next=useRef(0), timer=useRef(0), hold=useRef(0), consumed=useRef(false);
  const locked=isLocked();
  const words={
    en:['Sightseeing','Hold 1.5 s to reset','Lock camera position','Resume flight','Default orbit','Drag to navigate','Reverse flight and view','Orbit navigation','Camera locked'],
    zh:['轨道观光','长按 1.5 秒复位','锁定相机位置','继续飞行','默认轨道','拖动地球仪变轨','反转飞行和视野方向','轨道导航','相机已锁定'],
    ja:['軌道ツアー','1.5 秒長押しでリセット','カメラ位置を固定','飛行を再開','初期軌道','ドラッグで軌道を変更','飛行方向と視線を反転','軌道ナビゲーション','カメラ固定中']
  }[lang];
  const peek=()=>nextSight(next.current,orbitTime(),innerWidth/Math.max(1,innerHeight));
  const caption=message==='reset'?words[4]:message?.[lang];
  function show(text?:Caption){
    clearTimeout(timer.current);
    setCaption(text);
    if(text)timer.current=window.setTimeout(()=>setCaption(undefined),2800);
  }
  function choose(reset:boolean){
    const scene=reset?undefined:peek();
    if(!reset && !scene)return;
    next.current=scene?.next??0;
    visit(settings,settings.speed,scene);
    show(scene?.sight.name??'reset');
  }
  function cancelHold(){clearTimeout(hold.current);}
  useLayoutEffect(()=>{
    const update=()=>refresh(v=>v+1);
    window.addEventListener('orbitnavigate',update);
    window.addEventListener('blur',cancelHold);
    window.addEventListener('pointerup',cancelHold,true);
    window.addEventListener('pointercancel',cancelHold,true);
    document.addEventListener('visibilitychange',cancelHold);
    return ()=>{
      cancelHold();clearTimeout(timer.current);
      window.removeEventListener('orbitnavigate',update);
      window.removeEventListener('blur',cancelHold);
      window.removeEventListener('pointerup',cancelHold,true);
      window.removeEventListener('pointercancel',cancelHold,true);
      document.removeEventListener('visibilitychange',cancelHold);
    };
  },[]);
  const map=useRef<HTMLCanvasElement>(null), label=useRef<HTMLOutputElement>(null);
  const start=useRef<Start>();
  const draw=()=>render(map.current!,label.current!);
  useLayoutEffect(draw,[]);
  useLayoutEffect(()=>{
    let raf=0;
    const update=()=>{ if(!raf) raf=requestAnimationFrame(()=>{raf=0;draw();}); };
    window.addEventListener('orbitpose',draw);
    window.addEventListener('orbitsettings',update);
    return ()=>{
      cancelAnimationFrame(raf);
      window.removeEventListener('orbitpose',draw);
      window.removeEventListener('orbitsettings',update);
    };
  },[]);
  useLayoutEffect(()=>{
    // Capture may be lost when the desktop takes focus or the cursor leaves
    // the globe. Finish matching pointers anywhere in the wallpaper window.
    function clear(){start.current=undefined;}
    function cancel(e:PointerEvent){if(start.current?.id===e.pointerId)clear();}
    // Wallpaper Engine reports buttons=0 during held drags. Trust the
    // matching down/up pair even when native capture drops mid-gesture.
    function finish(e:PointerEvent){
      const s=start.current;
      if(!s || s.id!==e.pointerId)return;
      move(e);
      clear();
      if(!isLocked() && s.marker && !s.dragged)reverseCourse();
    }
    window.addEventListener('pointermove',move,true);
    window.addEventListener('pointerup',finish,true);
    window.addEventListener('pointercancel',cancel,true);
    document.addEventListener('pointerleave',cancel);
    window.addEventListener('blur',clear);
    document.addEventListener('visibilitychange',clear);
    return ()=>{
      window.removeEventListener('pointermove',move,true);
      window.removeEventListener('pointerup',finish,true);
      window.removeEventListener('pointercancel',cancel,true);
      document.removeEventListener('pointerleave',cancel);
      window.removeEventListener('blur',clear);
      document.removeEventListener('visibilitychange',clear);
    };
  },[]);
  function begin(e:ReactPointerEvent<HTMLDivElement>){
    if(!current || isLocked() || !e.isPrimary || e.button!==0)return;
    show();stopTransfer();
    if(e.isTrusted){
      try { e.currentTarget.setPointerCapture(e.pointerId); }
      catch { /* The host may have already released the native pointer. */ }
    }
    start.current={id:e.pointerId,x:e.clientX,y:e.clientY,width:e.currentTarget.clientWidth,
      utc:current.utcMs,flight:{...flight},marker:!!(e.target as Element).closest('.camera-marker'),dragged:false};
  }
  function move(e:PointerEvent){
    const s=start.current;
    if(!s || s.id!==e.pointerId || isLocked())return;
    if(!s.dragged && Math.hypot(e.clientX-s.x,e.clientY-s.y)<5)return;
    s.dragged=true;
    const next=dragFlight(s.flight,s.utc,(e.clientX-s.x)/s.width,(e.clientY-s.y)/s.width);
    navigate(next);
  }
  return <section className="navigator" aria-label={words[7]}>
    <div className="globe" role="group" aria-label={locked?words[8]:words[5]+' · '+words[6]} aria-disabled={locked} tabIndex={0}
      title={locked?words[8]:words[5]}
      onPointerDown={begin}
      onKeyDown={e=>{
        if(isLocked())return;
        if(e.key==='Enter' && !e.repeat){reverseCourse();return;}
        if(!current || !['ArrowLeft','ArrowRight','ArrowDown','ArrowUp'].includes(e.key))return;
        e.preventDefault();
        const dx=Number(e.key==='ArrowLeft')-Number(e.key==='ArrowRight');
        const dy=Number(e.key==='ArrowUp')-Number(e.key==='ArrowDown');
        const next=dragFlight(flight,current.utcMs,dx/36,dy/36);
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
            <title>{locked?words[8]:words[6]}</title>
            <circle r="17" fill="transparent"/>
            <circle r="10" fill="#061426" stroke="white" strokeWidth="2"/>
            <circle r="5" fill="#7ce6ff"/>
          </g>
        </g>
      </svg>
    </div>
    <div className="navigation-info">
      <span className="sight-caption" aria-live="polite" key={caption}>{caption||{en:'ORBIT',zh:'轨道',ja:'軌道'}[lang]}</span><output ref={label}/>
      <div className="controls">
        <button type="button" aria-label={words[2]} aria-pressed={locked}
          title={locked?words[3]:words[2]} onClick={()=>{
            show();lockCamera(!locked);
          }}>
          <svg viewBox="0 0 20 20" aria-hidden><rect x="4" y="9" width="12" height="9" rx="2"/>
            <path d={locked?'M6 9V6a4 4 0 018 0v3':'M10 9V6a4 4 0 018 0'}/></svg>
        </button>
        <button type="button" className="sight" aria-label={words[0]} title={words[0]+' · '+words[1]}
          onPointerLeave={cancelHold}
          onPointerDown={e=>{
            if(!e.isPrimary || e.button!==0)return;
            consumed.current=false;cancelHold();
            hold.current=window.setTimeout(()=>{consumed.current=true;choose(true);},1500);
          }}
          onKeyDown={e=>{consumed.current=false;if(e.key==='Home'){e.preventDefault();choose(true);}}}
          onClick={()=>{
            cancelHold();
            if(!consumed.current)choose(false);
            consumed.current=false;
          }}>
          <svg viewBox="0 0 20 20" aria-hidden strokeLinecap="round" strokeLinejoin="round">
            <path d="M2 6V2h4m8 0h4v4m0 8v4h-4m-8 0H2v-4"/>
            <path d="M10 4.5 11.4 8.6 15.5 10 11.4 11.4 10 15.5 8.6 11.4 4.5 10 8.6 8.6Z" fill="currentColor" stroke="none"/>
          </svg>
        </button>
      </div>
    </div>
  </section>;
}
