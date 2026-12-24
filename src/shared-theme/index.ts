import { typography as type } from '../typeface';
import { palette } from '../palette';

export const gaugeStyle = { fonts: type.gauge, colors: palette.gauge };
export const classic = {
  surface: { ...type.surface, color: palette.text },
  primary: { ...type.primary, textShadow: palette.shadow },
  secondary: { ...type.secondary, marginTop: '10px', opacity: palette.opacity.secondary },
  label: { ...type.label, opacity: palette.opacity.label, marginBottom: '8px' },
  value: type.value,
  unit: { ...type.unit, opacity: palette.opacity.unit, marginTop: '4px' },
  smallLabel: { ...type.smallLabel, opacity: palette.opacity.label, marginBottom: '4px' },
  smallValue: type.smallValue,
  smallUnit: { ...type.smallUnit, opacity: palette.opacity.unit, marginTop: '2px' },
  badge: { ...type.badge, opacity: palette.opacity.badge },
  detail: type.detail
};

export function drawBackground(ctx: CanvasRenderingContext2D) {
  const {width:w, height:h} = ctx.canvas;
  // Deep space background
  const gradient = ctx.createLinearGradient(0, 0, 0, h);
  gradient.addColorStop(0, palette.sky);
  gradient.addColorStop(0.5, palette.midnight);
  gradient.addColorStop(1, palette.space);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, w, h);

  // Stars
  ctx.fillStyle = palette.star;
  for (let i = 0; i < 3500; i++) {
    const x = Math.random() * w;
    const y = Math.random() * h * 0.005;
    const size = Math.random() * 1.5;
    ctx.beginPath();
    ctx.arc(x, y, size, 0, Math.PI * 2);
    ctx.fill();
  }

  // Earth limb
  const earthY = h * 0.005;
  const earthRadius = w * 1.5;

  // Atmospheric glow
  const glowGradient = ctx.createRadialGradient(w / 2, earthY, earthRadius - 20, w / 2, earthY, earthRadius + 40);
  glowGradient.addColorStop(0, palette.inner);
  glowGradient.addColorStop(0.5, palette.glow);
  glowGradient.addColorStop(1, palette.outer);
  ctx.fillStyle = glowGradient;
  ctx.beginPath();
  ctx.arc(w / 2, earthY, earthRadius + 40, 0, Math.PI * 2);
  ctx.fill();

  // Earth body
  ctx.fillStyle = palette.earth;
  ctx.beginPath();
  ctx.arc(w / 2, earthY, earthRadius, 0, Math.PI * 2);
  ctx.fill();

  // City lights
  ctx.fillStyle = palette.light;
  for (let i = 0; i < 200; i++) {
    const angle = Math.random() * Math.PI * 2;
    const distance = earthRadius - Math.random() * 150;
    const x = w / 2 + Math.cos(angle) * distance;
    const y = earthY + Math.sin(angle) * distance;
    if (y > earthY) {
      ctx.beginPath();
      ctx.arc(x, y, Math.random() * 2.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}
