// Pure document operations. Documents are treated as immutable: every op returns a new doc
// that shares untouched cel arrays with the old one, which keeps undo snapshots cheap.
import { uid, isEmpty } from '../../shared/spritefmt.js';

export type Cel = Uint32Array | null;
export interface Layer { id: string; name: string; visible: boolean; opacity: number; locked: boolean; cels: Cel[] }
export interface Frame { duration: number }
export interface Tag { name: string; from: number; to: number; direction: 'forward' | 'reverse' | 'pingpong'; color: string }
export interface SpriteDoc { width: number; height: number; layers: Layer[]; frames: Frame[]; tags: Tag[]; palette: number[]; pivot: { x: number; y: number }; meta: Record<string, any> }
export interface Rect { x: number; y: number; w: number; h: number }

export const cloneDoc = (d: SpriteDoc): SpriteDoc => ({ ...d, layers: d.layers.map((L) => ({ ...L, cels: L.cels.slice() })), frames: d.frames.map((f) => ({ ...f })), tags: d.tags.map((t) => ({ ...t })), palette: d.palette.slice(), pivot: { ...d.pivot } });

export function withCel(d: SpriteDoc, li: number, fi: number, cel: Cel): SpriteDoc {
  const layers = d.layers.slice();
  const cels = layers[li].cels.slice();
  cels[fi] = cel && isEmpty(cel) ? null : cel;
  layers[li] = { ...layers[li], cels };
  return { ...d, layers };
}

export function updateLayer(d: SpriteDoc, li: number, patch: Partial<Layer>): SpriteDoc {
  const layers = d.layers.slice();
  layers[li] = { ...layers[li], ...patch };
  return { ...d, layers };
}

export function addLayer(d: SpriteDoc, at: number, name?: string): SpriteDoc {
  const layers = d.layers.slice();
  const n = d.layers.length + 1;
  layers.splice(at, 0, { id: uid('layer'), name: name || `Layer ${n}`, visible: true, opacity: 1, locked: false, cels: d.frames.map(() => null) });
  return { ...d, layers };
}

export function duplicateLayer(d: SpriteDoc, li: number): SpriteDoc {
  const L = d.layers[li];
  const layers = d.layers.slice();
  layers.splice(li + 1, 0, { ...L, id: uid('layer'), name: L.name + ' copy', cels: L.cels.map((c) => (c ? c.slice() : null)) });
  return { ...d, layers };
}

export function deleteLayer(d: SpriteDoc, li: number): SpriteDoc {
  if (d.layers.length <= 1) return d;
  const layers = d.layers.slice();
  layers.splice(li, 1);
  return { ...d, layers };
}

export function moveLayer(d: SpriteDoc, from: number, to: number): SpriteDoc {
  if (to < 0 || to >= d.layers.length || from === to) return d;
  const layers = d.layers.slice();
  const [L] = layers.splice(from, 1);
  layers.splice(to, 0, L);
  return { ...d, layers };
}

export function mergeDown(d: SpriteDoc, li: number): SpriteDoc {
  if (li <= 0) return d;
  const top = d.layers[li], bot = d.layers[li - 1];
  const cels = bot.cels.map((c, fi) => {
    const t = top.cels[fi];
    if (!t || !top.visible) return c;
    const out = c ? c.slice() : new Uint32Array(d.width * d.height);
    for (let i = 0; i < out.length; i++) if (t[i] >>> 24) out[i] = blendPx(out[i], t[i], top.opacity);
    return out;
  });
  const layers = d.layers.slice();
  layers[li - 1] = { ...bot, cels };
  layers.splice(li, 1);
  return { ...d, layers };
}

function blendPx(dst: number, src: number, op: number) {
  const sa = ((src >>> 24) / 255) * op;
  const da = (dst >>> 24) / 255;
  if (sa >= 1 || da === 0) return sa >= 1 ? src : (((Math.round(sa * 255) << 24) | (src & 0xffffff)) >>> 0);
  const oa = sa + da * (1 - sa);
  const ch = (s: number) => Math.round((((src >>> s) & 255) * sa + ((dst >>> s) & 255) * da * (1 - sa)) / oa) & 255;
  return ((Math.round(oa * 255) << 24) | (ch(16) << 16) | (ch(8) << 8) | ch(0)) >>> 0;
}

function shiftTags(tags: Tag[], at: number, delta: number, count: number): Tag[] {
  return tags.map((t) => {
    const fix = (i: number) => (i >= at ? Math.max(at, i + delta) : i);
    return { ...t, from: Math.min(count - 1, Math.max(0, fix(t.from))), to: Math.min(count - 1, Math.max(0, fix(t.to))) };
  });
}

export function addFrame(d: SpriteDoc, at: number, copyFrom?: number): SpriteDoc {
  const frames = d.frames.slice();
  frames.splice(at, 0, { duration: copyFrom != null ? d.frames[copyFrom].duration : d.frames[Math.max(0, at - 1)]?.duration || 100 });
  const layers = d.layers.map((L) => {
    const cels = L.cels.slice();
    cels.splice(at, 0, copyFrom != null && L.cels[copyFrom] ? (L.cels[copyFrom] as Uint32Array).slice() : null);
    return { ...L, cels };
  });
  return { ...d, frames, layers, tags: shiftTags(d.tags, at, 1, frames.length) };
}

export function deleteFrame(d: SpriteDoc, fi: number): SpriteDoc {
  if (d.frames.length <= 1) return d;
  const frames = d.frames.slice();
  frames.splice(fi, 1);
  const layers = d.layers.map((L) => { const cels = L.cels.slice(); cels.splice(fi, 1); return { ...L, cels }; });
  return { ...d, frames, layers, tags: shiftTags(d.tags, fi + 1, -1, frames.length) };
}

export function moveFrame(d: SpriteDoc, from: number, to: number): SpriteDoc {
  if (to < 0 || to >= d.frames.length || from === to) return d;
  const mv = <T,>(a: T[]) => { const b = a.slice(); const [x] = b.splice(from, 1); b.splice(to, 0, x); return b; };
  return { ...d, frames: mv(d.frames), layers: d.layers.map((L) => ({ ...L, cels: mv(L.cels) })) };
}

export function setFrameDuration(d: SpriteDoc, fi: number | number[], ms: number): SpriteDoc {
  const set = new Set(Array.isArray(fi) ? fi : [fi]);
  return { ...d, frames: d.frames.map((f, i) => (set.has(i) ? { duration: Math.max(10, Math.round(ms)) } : f)) };
}

export function resizeCanvas(d: SpriteDoc, w: number, h: number, anchor: [number, number] = [0.5, 0.5], scale = false): SpriteDoc {
  w = Math.max(1, Math.min(1024, w | 0)); h = Math.max(1, Math.min(1024, h | 0));
  const ox = Math.round((w - d.width) * anchor[0]), oy = Math.round((h - d.height) * anchor[1]);
  const layers = d.layers.map((L) => ({
    ...L,
    cels: L.cels.map((c) => {
      if (!c) return null;
      const out = new Uint32Array(w * h);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        let sx, sy;
        if (scale) { sx = Math.floor((x * d.width) / w); sy = Math.floor((y * d.height) / h); }
        else { sx = x - ox; sy = y - oy; }
        if (sx >= 0 && sy >= 0 && sx < d.width && sy < d.height) out[y * w + x] = c[sy * d.width + sx];
      }
      return isEmpty(out) ? null : out;
    }),
  }));
  const pivot = scale ? { x: Math.round((d.pivot.x * w) / d.width), y: Math.round((d.pivot.y * h) / d.height) } : { x: d.pivot.x + ox, y: d.pivot.y + oy };
  return { ...d, width: w, height: h, layers, pivot };
}

/** Flip pixels horizontally or vertically within a rect of one cel (or every frame if allFrames). */
export function flipCel(cel: Uint32Array, W: number, r: Rect, axis: 'h' | 'v') {
  const out = cel.slice();
  for (let y = 0; y < r.h; y++) for (let x = 0; x < r.w; x++) {
    const sx = axis === 'h' ? r.w - 1 - x : x, sy = axis === 'v' ? r.h - 1 - y : y;
    out[(r.y + y) * W + r.x + x] = cel[(r.y + sy) * W + r.x + sx];
  }
  return out;
}

export function rotateCel(cel: Uint32Array, W: number, H: number, cw: boolean) {
  // Rotates around the centre, clipping to the canvas (square canvases rotate losslessly).
  const out = new Uint32Array(W * H);
  const cx = (W - 1) / 2, cy = (H - 1) / 2;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const dx = x - cx, dy = y - cy;
    const sx = Math.round(cw ? cx + dy : cx - dy), sy = Math.round(cw ? cy - dx : cy + dx);
    if (sx >= 0 && sy >= 0 && sx < W && sy < H) out[y * W + x] = cel[sy * W + sx];
  }
  return out;
}

/** Bounding box of non-transparent pixels in a cel. */
export function contentBounds(cel: Cel, W: number, H: number): Rect | null {
  if (!cel) return null;
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (cel[y * W + x] >>> 24) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

export function usedColors(d: SpriteDoc): number[] {
  const seen = new Map<number, number>();
  for (const L of d.layers) for (const c of L.cels) if (c) for (let i = 0; i < c.length; i++) { const v = c[i]; if (v >>> 24) seen.set(v, (seen.get(v) || 0) + 1); }
  return [...seen.entries()].sort((a, b) => b[1] - a[1]).map(([v]) => v);
}

/** Replace one colour with another everywhere (palette swap). */
export function replaceColor(d: SpriteDoc, from: number, to: number): SpriteDoc {
  return {
    ...d,
    palette: d.palette.map((c) => (c === from ? to : c)),
    layers: d.layers.map((L) => ({ ...L, cels: L.cels.map((c) => { if (!c || !c.includes(from)) return c; const o = c.slice(); for (let i = 0; i < o.length; i++) if (o[i] === from) o[i] = to; return o; }) })),
  };
}
