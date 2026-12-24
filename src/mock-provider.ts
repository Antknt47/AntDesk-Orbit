import { units, type Snapshot } from './ports';
import { readTelemetry } from './seed';

export function mockSnapshot(timestamp: number): Snapshot {
  const data = readTelemetry(timestamp);
  const snapshot: Snapshot = {};
  for (const key of Object.keys(data) as Array<keyof typeof data>) {
    snapshot[key] = { value: data[key], unit: units[key], timestamp, status: 'available' };
  }
  return snapshot;
}
