import { units, type Snapshot, type Metric } from './ports';

export function getValidValue(snapshot: Snapshot, metric: Metric, now: number): number | null {
  const reading = snapshot[metric];
  if (!reading || reading.status !== 'available' || reading.unit !== units[metric]) return null;
  const { value, timestamp } = reading;
  if (!Number.isFinite(timestamp) || now - timestamp > 5000 || timestamp > now + 1000) return null;
  if (value === null || !Number.isFinite(value)) return null;
  if (units[metric] !== '°C' && value < 0) return null;
  if (units[metric] === '%' && value > 100) return null;
  return value;
}
