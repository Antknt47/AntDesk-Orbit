import { useCallback, useLayoutEffect, useRef } from 'react';
import { Reading } from '../typeface/Digits';
import { animate } from './motion';

type Sample = { time:number; value:number };
const path = 'M 36.36 163.64 A 90 90 0 1 1 163.64 163.64';
const windowMs = 30000;

export function Gauge({label,value,timestamp}:{label:string;value:number|null;timestamp?:number}) {
  const arc=useRef<SVGPathElement>(null);
  const trace=useRef<SVGGElement>(null);
  const head=useRef<SVGCircleElement>(null);
  const history=useRef<Sample[]>([]);
  const showReading=useCallback((position:number)=>{
    arc.current!.setAttribute('stroke-dasharray',position+' 100');
    arc.current!.style.opacity=position>0?'1':'0';
  },[]);
  const id=label.toLowerCase();
  useLayoutEffect(()=>{
    const samples=history.current;
    if (value===null || timestamp===undefined) {
      samples.length=0;
      return;
    }
    const last=samples.at(-1);
    if (last && (timestamp<last.time || timestamp-last.time>5000)) samples.length=0;
    if (samples.at(-1)?.time!==timestamp) samples.push({time:timestamp,value});
    while (samples.length>180 || samples[0].time<timestamp-windowMs-2000) samples.shift();

    // Scroll only the history. Extend the latest level to the fixed head until the next sample.
    const y=(v:number)=>181-v*.24;
    const x=(t:number)=>151+(t-timestamp)*102/windowMs;
    const line=samples.map(({time,value},i)=>(i?'L':'M')+x(time).toFixed(2)+' '+y(value).toFixed(2)).join('');
    const group=trace.current!;
    group.querySelector('.trend')!.setAttribute('d',line);
    group.querySelector('.area')!.setAttribute('d',line+'L151 182H'+x(samples[0].time).toFixed(2)+'Z');
    const level=String(y(value));
    head.current!.setAttribute('cy',level);
    const tail=group.querySelector('line')!;
    tail.setAttribute('y1',level);
    tail.setAttribute('y2',level);
    const scroll=()=>{
      const age=Math.max(0,Date.now()-timestamp);
      group.setAttribute('transform','translate('+(-age*102/windowMs).toFixed(2)+' 0)');
      return true;
    };
    scroll();
    return animate(scroll);
  },[value,timestamp]);

  return <div className="gauge" data-metric={id}>
    <svg viewBox="0 0 200 200" aria-hidden="true">
      <path d={path} className="track" />
      {value!==null && <>
        <path ref={arc} d={path} pathLength="100" className="active" strokeDasharray="0 100" opacity="0"/>
        <defs>
          <clipPath id={id+'-window'}><rect x="49" y="153" width="102" height="32"/></clipPath>
          <linearGradient id={id+'-fade'} x2="0" y2="1">
            <stop stopColor="#98deff" stopOpacity=".16"/>
            <stop offset="1" stopColor="#98deff" stopOpacity="0"/>
          </linearGradient>
        </defs>
        <g clipPath={'url(#'+id+'-window)'}>
          <g ref={trace}>
            <path className="area" fill={'url(#'+id+'-fade)'}/>
            <path className="trend"/>
            <line className="trend-extension" x1="151" x2="168"/>
          </g>
        </g>
        <circle ref={head} cx="151" r="2.3" fill="#bcecff"/>
      </>}
    </svg>
    <span>{label}</span>
    <strong>{value===null?'—':<Reading onDisplay={showReading} timestamp={timestamp} value={value} precision={1}/>}</strong>
    <small>%</small>
  </div>;
}
