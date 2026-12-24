import { useLayoutEffect, useRef, useState } from 'react';
import { animate } from '../instrument/motion';

export function Digits({text}:{text:string}) {
  const anchor=text.includes('.')?text.indexOf('.'):text.length;
  return <>{Array.from(text,(char,index)=>
    /[0-9]/.test(char) ? <i className="digit" key={index-anchor}>{char}</i> : char
  )}</>;
}

// Average five distinct samples. Reset only on a stale stream or a clock rewind.
export function Reading({value,precision,timestamp,onDisplay}:{
  value:number;precision:number;timestamp?:number;onDisplay?:(value:number)=>void
}) {
  const [display,setDisplay]=useState(value.toFixed(precision));
  const samples=useRef<{time:number;value:number}[]>([]);
  const motion=useRef({from:value,to:value,start:0,precision});
  const stop=useRef<()=>void>();
  useLayoutEffect(()=>()=>stop.current?.(),[]);
  useLayoutEffect(()=>{
    const time=timestamp ?? 0;
    const recent=samples.current;
    const last=recent.at(-1);
    if (last && (time<last.time || time-last.time>5000)) recent.length=0;
    if (last?.time===time) recent.pop();
    recent.push({time,value});
    if (recent.length>5) recent.shift();
    const target=recent.reduce((sum,p)=>sum+p.value,0)/recent.length;
    const m=motion.current;
    if (m.to===target && m.from===target && m.precision===precision) return;
    stop.current?.();
    // Retarget each 500 ms sample from the unrounded position halfway through the ramp.
    const position=(stamp:number)=>{
      const t=Math.min(1,Math.max(0,stamp-m.start)/1000);
      return t===1?m.to:m.from+(m.to-m.from)*t;
    };
    const start=performance.now();
    m.from=position(start);
    m.start=start;
    m.to=target;
    m.precision=precision;
    stop.current=animate((stamp,snap)=>{
      if (snap) m.from=m.to;
      const next=position(stamp);
      if (next===m.to) m.from=m.to;
      setDisplay(next.toFixed(precision));
      return next!==m.to;
    });
  },[value,precision,timestamp]);
  // Commit the arc and the rounded text in the same frame.
  useLayoutEffect(()=>{onDisplay?.(Number(display));},[display,onDisplay]);
  return <Digits text={display}/>;
}
