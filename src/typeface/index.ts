const family = "'Orbit Blender', 'Orbit Rajdhani', 'Segoe UI', Arial, sans-serif";

export const typography = {
  surface: { fontFamily: family },
  primary: { fontSize: '120px', fontWeight: 'bold', letterSpacing: '0.05em' },
  secondary: { fontSize: '28px' },
  label: { fontSize: '14px' },
  value: { fontSize: '42px', fontWeight: 'bold' },
  unit: { fontSize: '12px' },
  smallLabel: { fontSize: '12px' },
  smallValue: { fontSize: '20px', fontWeight: 'bold' },
  smallUnit: { fontSize: '11px' },
  badge: { fontSize: '12px' },
  detail: { fontSize: '18px' },
  gauge: { label: `600 14px ${family}`, value: `600 36px ${family}`, unit: `500 12px ${family}` }
} as const;
