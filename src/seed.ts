// Synthetic sensor data only. Temperatures in Celsius, memory in GiB, power in watts.
export function readTelemetry(now = Date.now()) {
  const seconds = Math.floor(now / 1000);
  const wave = (phase: number) => Math.sin(seconds / 7 + phase) * 0.7 + Math.sin(seconds * 0.77 + phase) * 0.3;
  const value = (base: number, amplitude: number, phase: number) =>
    Math.round((base + amplitude * wave(phase)) * 10) / 10;
  const cpu = value(37, 30, 0);
  const gpu = value(68, 26, 2);
  return {
    cpu, gpu, ramTotal: 64, vramTotal: 16,
    ram: value(23, 6, 1), // of 64 GiB
    vram: value(10, 4, 3), // of 16 GiB
    down: value(12, 10, 3), up: value(2, 1.8, 2), // percent
    cpuTemp: value(57, 14, 0),
    gpuTemp: value(64, 11, 2),
    ssdTemp: value(44, 4, 4),
    cpuPower: Math.round(14 + cpu * 0.85),
    gpuPower: Math.round(18 + gpu * 1.5),
  };
}

