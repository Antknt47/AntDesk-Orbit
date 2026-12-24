export interface Reading {
  label: string;
  value: number;
  unit: string;
  min: number;
  max: number;
  digits?: number;
}

type TextRole = 'label' | 'value' | 'unit';
interface GaugeStyle {
  fonts: Record<TextRole, string>;
  colors: Record<TextRole | 'track' | 'active', string>;
}

export function drawGauge(ctx: CanvasRenderingContext2D, point: { x: number; y: number; radius: number },
  {label, value, unit, min, max, digits = 1}: Reading, style: GaugeStyle) {
  if (![value,min,max].every(Number.isFinite) || max <= min || !Number.isInteger(digits) || digits < 0 || digits > 100) {
    throw new RangeError('Invalid gauge reading, scale or precision');
  }
  const fraction = Math.max(0, Math.min(1, (value - min) / (max - min)));
  ctx.save();
  const {x, y, radius} = point;
  ctx.strokeStyle = style.colors.track;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(x, y, radius, -Math.PI * 0.75, Math.PI * 0.75);
  ctx.stroke();

  ctx.strokeStyle = style.colors.active;
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(x, y, radius, -Math.PI * 0.75, -Math.PI * 0.75 + fraction * Math.PI * 1.5);
  ctx.stroke();

  // Gauge text
  ctx.fillStyle = style.colors.label;
  ctx.font = style.fonts.label;
  ctx.textAlign = 'center';
  ctx.fillText(label, x, y - radius - 20);

  ctx.fillStyle = style.colors.value;
  ctx.font = style.fonts.value;
  ctx.fillText(value.toFixed(digits), x, y + 10);

  ctx.fillStyle = style.colors.unit;
  ctx.font = style.fonts.unit;
  ctx.fillText(unit, x, y + 30);
  ctx.restore();
}
