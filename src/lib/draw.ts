// Raster helpers for pixel tools.
import type { Rect } from './ops';

export function linePoints(x0: number, y0: number, x1: number, y1: number): [number, number][] {
  const pts: [number, number][] = [];
  const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
  let err = dx + dy;
  for (;;) {
    pts.push([x0, y0]);
    if (x0 === x1 && y0 === y1) break;
    const e2 = 2 * err;
    if (e2 >= dy) { err += dy; x0 += sx; }
    if (e2 <= dx) { err += dx; y0 += sy; }
  }
  return pts;
}

export function rectPoints(x0: number, y0: number, x1: number, y1: number, filled: boolean): [number, number][] {
  const pts: [number, number][] = [];
  const ax = Math.min(x0, x1), bx = Math.max(x0, x1), ay = Math.min(y0, y1), by = Math.max(y0, y1);
  for (let y = ay; y <= by; y++) for (let x = ax; x <= bx; x++) if (filled || y === ay || y === by || x === ax || x === bx) pts.push([x, y]);
  return pts;
}

/** Pixel-art ellipse inscribed in the box (x0,y0)-(x1,y1). */
export function ellipsePoints(x0: number, y0: number, x1: number, y1: number, filled: boolean): [number, number][] {
  const ax = Math.min(x0, x1), bx = Math.max(x0, x1), ay = Math.min(y0, y1), by = Math.max(y0, y1);
  const w = bx - ax + 1, h = by - ay + 1;
  const cx = ax + w / 2, cy = ay + h / 2, rx = w / 2, ry = h / 2;
  const inside = (x: number, y: number) => { const dx = (x + 0.5 - cx) / rx, dy = (y + 0.5 - cy) / ry; return dx * dx + dy * dy <= 1.0001; };
  const pts: [number, number][] = [];
  for (let y = ay; y <= by; y++) for (let x = ax; x <= bx; x++) {
    if (!inside(x, y)) continue;
    if (filled || !inside(x - 1, y) || !inside(x + 1, y) || !inside(x, y - 1) || !inside(x, y + 1)) pts.push([x, y]);
  }
  if (!pts.length) pts.push([ax, ay]);
  return pts;
}

/** Flood fill (4-way) or global replace. Restricted to `clip` when given. */
export function floodFill(cel: Uint32Array, W: number, H: number, x: number, y: number, color: number, contiguous: boolean, clip: Rect | null) {
  const target = cel[y * W + x];
  if (target === color) return;
  const inClip = (px: number, py: number) => !clip || (px >= clip.x && py >= clip.y && px < clip.x + clip.w && py < clip.y + clip.h);
  if (!contiguous) {
    for (let py = 0; py < H; py++) for (let px = 0; px < W; px++) if (cel[py * W + px] === target && inClip(px, py)) cel[py * W + px] = color;
    return;
  }
  const stack = [x, y];
  const seen = new Uint8Array(W * H);
  while (stack.length) {
    const py = stack.pop()!, px = stack.pop()!;
    if (px < 0 || py < 0 || px >= W || py >= H) continue;
    const i = py * W + px;
    if (seen[i] || cel[i] !== target || !inClip(px, py)) continue;
    seen[i] = 1;
    cel[i] = color;
    stack.push(px + 1, py, px - 1, py, px, py + 1, px, py - 1);
  }
}
