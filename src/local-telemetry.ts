import { settings } from './quality';
import { units, type Metric, type Snapshot, type TelemetryProvider } from './ports';

export function decodeSnapshot(input: unknown): Snapshot {
  if (!input || typeof input !== 'object') return {};
  const {timestamp,values} = input as {timestamp?:unknown; values?:Record<string,unknown>};
  if (typeof timestamp !== 'number' || !Number.isFinite(timestamp) || !values || typeof values !== 'object') return {};
  const snapshot: Snapshot = {};
  for (const key of Object.keys(units) as Metric[]) {
    const value = values[key];
    if (typeof value === 'number' && Number.isFinite(value)) {
      snapshot[key] = {value,unit:units[key],timestamp,status:'available'};
    }
  }
  return snapshot;
}

export function localTelemetry(): TelemetryProvider {
  const listeners = new Set<(s:Snapshot)=>void>();
  let timer: number | undefined;
  let request: AbortController | undefined;
  let running = false;

  async function poll() {
    if (!running || document.hidden || request) return;
    const started = performance.now();
    let interval = 1000;
    const controller = request = new AbortController();
    const timeout = window.setTimeout(()=>controller.abort(),1800);
    try {
      const result = await fetch('http://127.0.0.1:48127/v1/snapshot', {
        cache:'no-store', credentials:'omit', redirect:'error', signal:controller.signal
      });
      if (result.ok) {
        const sample = decodeSnapshot(await result.json());
        interval = 500;
        if (request === controller) listeners.forEach(fn=>fn(sample));
      }
    } catch {
      // Let the last reading expire normally while the collector restarts.
    } finally {
      clearTimeout(timeout);
      if (request === controller) {
        request = undefined;
        timer = window.setTimeout(poll,Math.max(0,interval-(performance.now()-started)));
      }
    }
  }
  function sync() {
    clearTimeout(timer);
    request?.abort();
    request = undefined;
    if (running && !document.hidden) void poll();
  }
  function pause(event:Event) {
    running = !(event as CustomEvent<boolean>).detail;
    sync();
  }
  return {
    subscribe(fn) { listeners.add(fn); return ()=>listeners.delete(fn); },
    async start() {
      running = !settings.paused;
      document.addEventListener('visibilitychange',sync);
      window.addEventListener('orbitpause',pause);
      sync();
    },
    async stop() {
      running = false;
      document.removeEventListener('visibilitychange',sync);
      window.removeEventListener('orbitpause',pause);
      sync();
    }
  };
}
