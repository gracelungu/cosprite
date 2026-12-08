// Image animations: a picture (usually an AI sprite sheet) played as an animation by stepping
// across it, Sprite Studio style. The frames are rectangles on the image, kept at full resolution
// (no pixelating), saved next to the picture as <name>.anim.json:
//   { format: 'cosprite/image-anim@1', image, fps, loop, anchor, frames: [{ x, y, w, h, ms? }] }
import { detectSprites } from '../../shared/sheetops.js';

export interface Rect { x: number; y: number; w: number; h: number; ms?: number }
export interface ImageAnim { format: 'cosprite/image-anim@1'; image: string; fps: number; loop: boolean; anchor: 'bottom' | 'center'; frames: Rect[] }
export interface Pixels { width: number; height: number; data: Uint8ClampedArray | Uint8Array }

export const animPathFor = (image: string) => image.replace(/\.[a-z0-9]+$/i, '') + '.anim.json';
export const newAnim = (image: string, frames: Rect[] = [], fps = 8): ImageAnim => ({ format: 'cosprite/image-anim@1', image, fps, loop: true, anchor: 'bottom', frames });

export function parseAnim(text: string, image: string): ImageAnim | null {
  try {
    const a = JSON.parse(text);
    if (a?.format !== 'cosprite/image-anim@1' || !Array.isArray(a.frames)) return null;
    return { ...newAnim(image), ...a, image, frames: a.frames.filter((f: Rect) => f && f.w > 0 && f.h > 0) };
  } catch { return null; }
}

/** Equal cells, reading order. */
export function gridFrames(width: number, height: number, cols: number, rows: number, count?: number): Rect[] {
  cols = Math.max(1, Math.floor(cols)); rows = Math.max(1, Math.floor(rows));
  const cw = Math.floor(width / cols), ch = Math.floor(height / rows);
  const n = Math.min(count || cols * rows, cols * rows), out: Rect[] = [];
  for (let i = 0; i < n; i++) out.push({ x: (i % cols) * cw, y: Math.floor(i / cols) * ch, w: cw, h: ch });
  return out;
}

/** Find each sprite on the sheet (background and stray marks ignored), with a little margin. */
export function autoFrames(img: Pixels, pad = 2): Rect[] {
  const boxes = detectSprites(img) as Rect[];
  return boxes.map((b) => {
    const x = Math.max(0, b.x - pad), y = Math.max(0, b.y - pad);
    return { x, y, w: Math.min(img.width, b.x + b.w + pad) - x, h: Math.min(img.height, b.y + b.h + pad) - y };
  });
}

/** The playback cell: big enough for every frame, so the character doesn't jump in size. */
export function cellSize(frames: Rect[]) {
  return { w: Math.max(1, ...frames.map((f) => f.w)), h: Math.max(1, ...frames.map((f) => f.h)) };
}

/** Where a frame sits in the cell: centred, standing on the bottom (or centred both ways). */
export function placeInCell(f: Rect, cell: { w: number; h: number }, anchor: 'bottom' | 'center') {
  return { dx: Math.floor((cell.w - f.w) / 2), dy: anchor === 'bottom' ? cell.h - f.h : Math.floor((cell.h - f.h) / 2) };
}

export const frameMs = (a: ImageAnim, i: number) => a.frames[i]?.ms || Math.round(1000 / Math.max(1, a.fps));

// --- timeline edits (all return a new frame list) ---
export function moveFrame(frames: Rect[], from: number, to: number) {
  const out = frames.slice(); const [f] = out.splice(from, 1); out.splice(Math.max(0, Math.min(out.length, to)), 0, f); return out;
}
export const deleteFrame = (frames: Rect[], i: number) => frames.filter((_, j) => j !== i);
export const duplicateFrame = (frames: Rect[], i: number) => [...frames.slice(0, i + 1), { ...frames[i] }, ...frames.slice(i + 1)];
export const reverseFrames = (frames: Rect[]) => frames.slice().reverse();
/** Ping-pong: 1 2 3 4 → 1 2 3 4 3 2, for idles and breathing loops. */
export const pingPong = (frames: Rect[]) => [...frames, ...frames.slice(1, -1).reverse().map((f) => ({ ...f }))];

