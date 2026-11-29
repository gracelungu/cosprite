// Common pixel-art palettes (lists of hex colours).
export const PALETTES: Record<string, string[]> = {
  'Sweetie 16': ['#1a1c2c', '#5d275d', '#b13e53', '#ef7d57', '#ffcd75', '#a7f070', '#38b764', '#257179', '#29366f', '#3b5dc9', '#41a6f6', '#73eff7', '#f4f4f4', '#94b0c2', '#566c86', '#333c57'],
  'PICO-8': ['#000000', '#1d2b53', '#7e2553', '#008751', '#ab5236', '#5f574f', '#c2c3c7', '#fff1e8', '#ff004d', '#ffa300', '#ffec27', '#00e436', '#29adff', '#83769c', '#ff77a8', '#ffccaa'],
  'Endesga 32': ['#be4a2f', '#d77643', '#ead4aa', '#e4a672', '#b86f50', '#733e39', '#3e2731', '#a22633', '#e43b44', '#f77622', '#feae34', '#fee761', '#63c74d', '#3e8948', '#265c42', '#193c3e', '#124e89', '#0099db', '#2ce8f5', '#ffffff', '#c0cbdc', '#8b9bb4', '#5a6988', '#3a4466', '#262b44', '#181425', '#ff0044', '#68386c', '#b55088', '#f6757a', '#e8b796', '#c28569'],
  'Game Boy': ['#0f380f', '#306230', '#8bac0f', '#9bbc0f'],
  'Apple': ['#ff453a', '#ff9f0a', '#ffd60a', '#30d158', '#66d4cf', '#40c8e0', '#64d2ff', '#0a84ff', '#5e5ce6', '#bf5af2', '#ff375f', '#ac8e68', '#ffffff', '#98989d', '#48484a', '#1c1c1e'],
  'Grayscale 8': ['#000000', '#242424', '#494949', '#6d6d6d', '#929292', '#b6b6b6', '#dbdbdb', '#ffffff'],
};

/** The colour grid shown in the Colors popover: one grey row, then hue columns by lightness. */
export function colorGrid(): string[][] {
  const rows: string[][] = [];
  const greys: string[] = [];
  for (let i = 0; i < 12; i++) { const v = Math.round(255 - (i * 255) / 11); greys.push(rgbHex(v, v, v)); }
  rows.push(greys);
  const hues = [200, 220, 250, 280, 320, 0, 20, 35, 48, 58, 75, 100];
  const levels = [[0.95, 0.18], [0.95, 0.26], [0.9, 0.34], [0.85, 0.42], [0.85, 0.5], [0.95, 0.58], [0.9, 0.68], [0.85, 0.78], [0.8, 0.88]];
  for (const [s, l] of levels) rows.push(hues.map((h) => hslHex(h, s, l)));
  return rows;
}

export function rgbHex(r: number, g: number, b: number) {
  return '#' + [r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
}
export function hslHex(h: number, s: number, l: number) {
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => { const k = (n + h / 30) % 12; return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)); };
  return rgbHex(f(0) * 255, f(8) * 255, f(4) * 255);
}
export function hsvToRgb(h: number, s: number, v: number) {
  const f = (n: number) => { const k = (n + h / 60) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); };
  return [f(5) * 255, f(3) * 255, f(1) * 255].map(Math.round) as [number, number, number];
}
export function rgbToHsv(r: number, g: number, b: number) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  let h = 0;
  if (d) {
    if (max === r) h = ((g - b) / d) % 6; else if (max === g) h = (b - r) / d + 2; else h = (r - g) / d + 4;
    h *= 60; if (h < 0) h += 360;
  }
  return [h, max ? d / max : 0, max] as [number, number, number];
}
