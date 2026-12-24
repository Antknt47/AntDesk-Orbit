import { settings } from './quality';
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { OrbitalTelemetry } from './dashboard/OrbitalTelemetry';
import { localTelemetry } from './local-telemetry';
import { getValidValue } from './telemetry-utils';
import { mockSnapshot } from './mock-provider';
import { OrbitalSky } from './OrbitalSky';
import type { Snapshot } from './ports';

const injected = window.orbitSources?.telemetry;
const local = localTelemetry();
const sky = window.orbitSources?.background;

function App() {
  const [demoLabel,setDemoLabel] = useState(settings.demoLabel);
  const [live,setLive] = useState(settings.live);
  const provider = injected ?? (live ? local : undefined);
  const [frame, setFrame] = useState({ now: Date.now(), data: {} as Snapshot, provider });
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const select = () => setLive(settings.live);
    window.addEventListener('orbittelemetry',select);
    const translate = () => setDemoLabel(settings.demoLabel);
    window.addEventListener('orbitlanguage',translate);
    select();
    translate();
    return () => {
      window.removeEventListener('orbittelemetry',select);
      window.removeEventListener('orbitlanguage',translate);
    };
  },[]);
  useEffect(() => {
    setFailed(false);
    let timer: number | undefined;
    let unsubscribe: (() => void) | undefined;
    let latest: Snapshot = {};
    const tick = () => {
      const now = Date.now();
      setFrame({ now, data: provider ? latest : mockSnapshot(now), provider });
      timer = window.setTimeout(tick, 1000 - now % 1000);
    };
    const sync = () => {
      clearTimeout(timer);
      if (!settings.paused && !document.hidden) tick();
    };
    window.addEventListener('orbitpause', sync);
    document.addEventListener('visibilitychange', sync);
    const start = async () => {
      if (!provider) return;
      try {
        unsubscribe = provider.subscribe(data => {
          latest = data ?? {};
          if (!settings.paused && !document.hidden) setFrame({now:Date.now(),data:latest,provider});
        });
        await provider.start();
      } catch {
        setFailed(true);
      }
    };
    void start();
    sync();
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', sync);
      window.removeEventListener('orbitpause', sync);
      unsubscribe?.();
      void provider?.stop().catch(console.warn);
    };
  }, [provider]);
  const data = frame.provider === provider ? frame.data : {};
  const offline = failed || (provider === local && getValidValue(data,'ram',frame.now) === null);
  return <OrbitalTelemetry now={frame.now} data={data} sky={<OrbitalSky override={sky} />}
    badge={offline ? 'OFFLINE' : provider ? '' : demoLabel} />;
}

createRoot(document.getElementById('root')!).render(<App />);

