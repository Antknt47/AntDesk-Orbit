export const units = {
  cpu: '%', gpu: '%', ram: 'GiB', ramTotal: 'GiB', vram: 'GiB', vramTotal: 'GiB',
  cpuTemp: '°C', gpuTemp: '°C', cpuPower: 'W', gpuPower: 'W',
  down: 'MB/s', up: 'MB/s', ssdTemp: '°C', boardTemp: '°C', power: 'W', cuda: '%'
} as const;
export type Metric = keyof typeof units;
export interface Reading {
  value: number | null;
  unit: string;
  timestamp: number;
  status: 'available' | 'unavailable' | 'stale';
}
// Each event replaces the previous snapshot. Times are Unix milliseconds.
export type Snapshot = Partial<Record<Metric, Reading>>;
export interface TelemetryProvider {
  start(): Promise<void>;
  stop(): Promise<void>;
  subscribe(listener: (snapshot: Snapshot) => void): () => void;
}
export interface BackgroundSource {
  draw(ctx: CanvasRenderingContext2D, timeMs: number): void;
}
declare global {
  interface Window {
    wallpaperPropertyListener?: {
      setPaused(value: boolean): void;
      applyUserProperties(properties: Record<string, { value: unknown }>): void;
      applyGeneralProperties(properties: { fps?: number; language?: string }): void;
    };
    orbitSources?: { telemetry?: TelemetryProvider; background?: BackgroundSource };
  }
}


