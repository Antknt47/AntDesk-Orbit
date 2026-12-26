import { useCallback, useLayoutEffect, useRef } from 'react';
import { animate } from '../instrument/motion';
import { Gauge } from '../instrument/GaugeLayer';
import { units, type Metric, type Snapshot } from '../ports';
import { getValidValue } from '../telemetry-utils';
import { typography } from '../typeface';
import { Digits, Reading } from '../typeface/Digits';
import { palette } from '../palette';
import type { Language } from '../quality';
import { Navigator } from './Navigator';

const clock = new Intl.DateTimeFormat('en-US', {
  hourCycle: 'h23', hour: '2-digit', minute: '2-digit', second: '2-digit'
});
const labels = {
  en:{demo:'SIMULATED',down:'DOWN',up:'UP',temp:'TEMP',power:'POWER'},
  zh:{demo:'模拟数据',down:'下行',up:'上行',temp:'温度',power:'功耗'},
  ja:{demo:'シミュレーション',down:'受信',up:'送信',temp:'温度',power:'消費電力'}
};
const dateFormat = (locale:string) => new Intl.DateTimeFormat(locale, {
  weekday: 'long', year: 'numeric', month: 'long', day: 'numeric'
});

const dates = {en:dateFormat('en-US'),zh:dateFormat('zh-CN'),ja:dateFormat('ja-JP')};

function Transfer({rate}:{rate:number}) {
  const beam=useRef<SVGPathElement>(null);
  const phase=useRef(0);
  useLayoutEffect(()=>{
    const path=beam.current!;
    path.style.opacity='0';
    if (rate<.05) return;
    let last=performance.now();
    const strength=Math.min(1,Math.log1p(rate*2)/Math.log(201));
    return animate((stamp,snap)=>{
      phase.current=(phase.current+Math.max(0,stamp-last)*(.00053+.00125*strength))%1;
      last=stamp;
      path.style.opacity=snap?'0':String(.58+.42*strength);
      path.setAttribute('stroke-dashoffset',String(4-20*phase.current));
      return true;
    });
  },[rate]);
  return <svg className="transfer" viewBox="0 0 14 16" aria-hidden>
    <path d="M7 1v13M2 9l5 5 5-5"/>
    <path ref={beam} className="beam" d="M7 1V14" strokeDasharray="4 16"/>
  </svg>;
}

function Memory({name,used,total,timestamp}:{
  name:'ram'|'vram';used:number;total:number|null;timestamp?:number
}) {
  const meter=useRef<HTMLMeterElement>(null);
  const showUsed=useCallback((value:number)=>{
    if (meter.current) meter.current.value=Math.min(value,meter.current.max);
  },[total]);
  return <div data-metric={name}>
    {total!==null && total>0 && <meter ref={meter} min={0} max={total} aria-label={name.toUpperCase()}/>}
    <span>{name.toUpperCase()}</span>
    <b><Reading timestamp={timestamp} value={used} precision={1} onDisplay={showUsed}/></b>
    <small>{total ? <><Digits text={'/ ' + total.toFixed(1)} />{' '}</> : null}GiB</small>
  </div>;
}

interface Props { now: number; data: Snapshot; sky: React.ReactNode; language: Language; offline: boolean; demo: boolean }

export function OrbitalTelemetry({ now, data, sky, language, offline, demo }: Props) {
  const words = labels[language];
  const read = (key: Metric) => getValidValue(data, key, now);
  const detail = (key: Metric, label: string) => {
    const value = read(key);
    if (value === null) return null;
    return <div data-metric={key}><span>{(key==='up'||key==='down') &&
      <Transfer rate={value}/>}{label}</span>
      <b><Reading timestamp={data[key]?.timestamp} value={value} precision={units[key] === 'W' || value >= 100 ? 0 : 1} /></b>
      <small>{units[key]}</small></div>;
  };
  const memory = (key: 'ram' | 'vram') => {
    const used = read(key);
    const total = read(key === 'ram' ? 'ramTotal' : 'vramTotal');
    if (used === null || (total !== null && used > total)) return null;
    return <Memory name={key} used={used} total={total} timestamp={data[key]?.timestamp}/>;
  };
  return <main style={{ ...typography.surface, color: palette.text }}>
    {sky}
    {!offline && demo && <aside>{words.demo}</aside>}
    <footer className={offline?'orbit-only':undefined}>
      <section className="system">
        <header>
          <time data-testid="clock" style={{ textShadow: palette.shadow }}><Digits text={clock.format(now)} /></time>
          <div data-testid="date">{dates[language].format(now)}</div>
        </header>
        {!offline && <div className="details">
          {detail('down', words.down)}{detail('up', words.up)}{detail('ssdTemp', 'SSD')}
        </div>}
      </section>
      {!offline && <div className="processors">
        {(['cpu', 'gpu'] as const).map(key => <section className={key} key={key}>
          <Gauge label={key.toUpperCase()} value={read(key)} timestamp={data[key]?.timestamp} />
          <div className="details">
            {detail(key === 'cpu' ? 'cpuTemp' : 'gpuTemp', words.temp)}
            {detail(key === 'cpu' ? 'cpuPower' : 'gpuPower', words.power)}
          </div>
          <div className="memory">{memory(key==='cpu'?'ram':'vram')}</div>
        </section>)}
      </div>}
      <Navigator lang={language}/>
    </footer>
  </main>;
}

