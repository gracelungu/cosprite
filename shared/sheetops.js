// Sprite-sheet tools shared by the server, the `sprite` CLI and the browser app.
//
// These turn a big AI-generated image (a sprite sheet on a flat background, or frames pulled from a
// video) into clean, aligned pixel-art frames, and edit the frames of a sprite as a whole:
// reorder, reverse, flip, retime. They are the cosprite port of Sprite Studio's sheet editor
// ("Edit frames", "Fix alignment", background removal, frame strip).
//
// An image here is plain RGBA: { width, height, data: Uint8Array | Uint8ClampedArray } with 4
// bytes per pixel, the shape a decoded PNG or a canvas ImageData has.

import { createSprite, compositeFrame, pack, isEmpty } from './spritefmt.js';

/** @typedef {{width:number,height:number,data:Uint8Array|Uint8ClampedArray}} RGBAImage */
/** @typedef {{x:number,y:number,w:number,h:number,area:number}} Box */

export function makeImage(width, height) {
  return { width, height, data: new Uint8Array(width * height * 4) };
}

export function cloneImage(img) {
  return { width: img.width, height: img.height, data: new Uint8Array(img.data) };
}

const dist = (d, i, r, g, b) => {
  const dr = d[i] - r, dg = d[i + 1] - g, db = d[i + 2] - b;
  return Math.sqrt(dr * dr + dg * dg + db * db);
};

/**
 * Guess the background colour: the most common (coarsely bucketed) colour on the image border,
 * unless one colour fills most of the whole image (a sheet whose border is a drawn frame line).
 * Returns null when the border is mostly transparent already.
 */
export function estimateBackground(img) {
  const { width: w, height: h, data: d } = img;
  const tally = (counts, i) => {
    const key = (d[i] >> 3) << 10 | (d[i + 1] >> 3) << 5 | (d[i + 2] >> 3);
    const c = counts.get(key);
    if (c) { c.n++; c.r += d[i]; c.g += d[i + 1]; c.b += d[i + 2]; } else counts.set(key, { n: 1, r: d[i], g: d[i + 1], b: d[i + 2] });
  };
  const border = new Map();
  let transparent = 0, total = 0;
  const visit = (x, y) => { const i = (y * w + x) * 4; total++; if (d[i + 3] < 16) transparent++; else tally(border, i); };
  for (let x = 0; x < w; x++) { visit(x, 0); if (h > 1) visit(x, h - 1); }
  for (let y = 1; y < h - 1; y++) { visit(0, y); if (w > 1) visit(w - 1, y); }
  if (transparent > total / 2) return null;
  const top = (counts) => { let best = null; for (const c of counts.values()) if (!best || c.n > best.n) best = c; return best; };
  let best = top(border);
  // A drawn frame around the sheet makes the border lie: if one colour fills most of the whole
  // image (or the border is busy), that colour is the background.
  const all = new Map();
  const step = Math.max(1, Math.floor((w * h) / 200000));
  let seen = 0;
  for (let p = 0; p < w * h; p += step) { const i = p * 4; if (d[i + 3] >= 16) { tally(all, i); seen++; } }
  const g = top(all);
  if (g && (g.n > seen * 0.5 || (best && best.n < (total - transparent) * 0.6 && g.n > seen * 0.3))) best = g;
  return best ? { r: Math.round(best.r / best.n), g: Math.round(best.g / best.n), b: Math.round(best.b / best.n) } : null;
}

/**
 * Erase drawn grid lines, frame borders and ground lines that image models add to sprite sheets
 * even when told not to: long thin rows or columns of non-background pixels. Where a line crosses
 * a sprite (feet on a ground line) the pixels touching the sprite are kept. Returns a new image.
 */
export function removeGuideLines(img, opts = {}) {
  const out = cloneImage(img);
  const { width: w, height: h, data: d } = out;
  const bg = opts.color || estimateBackground(img);
  const tol = opts.tolerance ?? 40, span = opts.span ?? 0.6;
  const isBg = (p) => d[p * 4 + 3] < 16 || (bg && dist(d, p * 4, bg.r, bg.g, bg.b) <= tol);
  const paint = (p) => { if (bg) { d[p * 4] = bg.r; d[p * 4 + 1] = bg.g; d[p * 4 + 2] = bg.b; d[p * 4 + 3] = 255; } else d[p * 4 + 3] = 0; };
  const pass = (len, cross, at) => {
    const maxThick = opts.thickness ?? Math.max(3, Math.round(cross * 0.012));
    const hits = new Uint8Array(cross);
    for (let c = 0; c < cross; c++) { let n = 0; for (let i = 0; i < len; i++) if (!isBg(at(i, c))) n++; hits[c] = n >= len * span ? 1 : 0; }
    for (let c = 0; c < cross;) {
      if (!hits[c]) { c++; continue; }
      let e = c; while (e + 1 < cross && hits[e + 1]) e++;
      if (e - c + 1 <= maxThick) {
        for (let i = 0; i < len; i++) {
          const before = c > 0 ? isBg(at(i, c - 1)) : true, after = e < cross - 1 ? isBg(at(i, e + 1)) : true;
          if (before && after) for (let k = c; k <= e; k++) paint(at(i, k));
        }
      }
      c = e + 1;
    }
  };
  pass(w, h, (i, c) => c * w + i); // horizontal lines: rows
  pass(h, w, (i, c) => i * w + c); // vertical lines: columns
  return out;
}

/**
 * Remove a flat background. Pixels close to the background colour that are connected to the image
 * border are cleared (a flood fill, so the same colour inside the character survives). Pixels on
 * the cut edge within `softness` of the tolerance keep partial alpha, so the outline stays smooth.
 * With `global: true` every pixel near the colour is cleared, connected or not (good for the gaps
 * between limbs). Returns a new image.
 */
export function removeBackground(img, opts = {}) {
  const tolerance = opts.tolerance ?? 40, softness = opts.softness ?? 0;
  const out = cloneImage(img);
  const { width: w, height: h, data: d } = out;
  const bg = opts.color || estimateBackground(img);
  if (!bg) return out;
  const n = w * h;
  const removed = new Uint8Array(n);
  const near = (p) => d[p * 4 + 3] < 16 || dist(d, p * 4, bg.r, bg.g, bg.b) <= tolerance;
  if (opts.global) {
    for (let p = 0; p < n; p++) if (near(p)) removed[p] = 1;
  } else {
    const stack = new Int32Array(n);
    let sp = 0;
    const seed = (p) => { if (!removed[p] && near(p)) { removed[p] = 1; stack[sp++] = p; } };
    for (let x = 0; x < w; x++) { seed(x); seed((h - 1) * w + x); }
    for (let y = 0; y < h; y++) { seed(y * w); seed(y * w + w - 1); }
    while (sp) {
      const p = stack[--sp], x = p % w;
      if (x > 0) seed(p - 1);
      if (x < w - 1) seed(p + 1);
      if (p >= w) seed(p - w);
      if (p < n - w) seed(p + w);
    }
  }
  for (let p = 0; p < n; p++) if (removed[p]) { d[p * 4] = d[p * 4 + 1] = d[p * 4 + 2] = d[p * 4 + 3] = 0; }
  if (softness > 0) {
    for (let p = 0; p < n; p++) {
      if (removed[p]) continue;
      const x = p % w;
      const edge = (x > 0 && removed[p - 1]) || (x < w - 1 && removed[p + 1]) || (p >= w && removed[p - w]) || (p < n - w && removed[p + w]);
      if (!edge) continue;
      const k = (dist(d, p * 4, bg.r, bg.g, bg.b) - tolerance) / softness;
      if (k < 1) d[p * 4 + 3] = Math.round(d[p * 4 + 3] * Math.max(0, k));
    }
  }
  return out;
}

/** 1 where a pixel is content. Transparent images use alpha; opaque ones the distance from the background. */
export function contentMask(img, opts = {}) {
  const { width: w, height: h, data: d } = img;
  const mask = new Uint8Array(w * h);
  const bg = estimateBackground(img);
  const tol = opts.tolerance ?? 40;
  for (let p = 0; p < w * h; p++) {
    const i = p * 4;
    if (d[i + 3] < 32) continue;
    mask[p] = bg ? (dist(d, i, bg.r, bg.g, bg.b) > tol ? 1 : 0) : 1;
  }
  return mask;
}

/** Connected islands of a mask (8-neighbour), as bounding boxes with their pixel counts. */
export function findComponents(mask, w, h) {
  const seen = new Uint8Array(w * h);
  const stack = new Int32Array(w * h);
  /** @type {Box[]} */
  const boxes = [];
  for (let s = 0; s < w * h; s++) {
    if (!mask[s] || seen[s]) continue;
    let sp = 0, x0 = w, y0 = h, x1 = -1, y1 = -1, area = 0;
    stack[sp++] = s; seen[s] = 1;
    while (sp) {
      const p = stack[--sp], x = p % w, y = (p - x) / w;
      area++;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const q = ny * w + nx;
        if (mask[q] && !seen[q]) { seen[q] = 1; stack[sp++] = q; }
      }
    }
    boxes.push({ x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1, area });
  }
  return boxes;
}

/** Merge boxes that touch or sit within `gap` pixels of each other (a sword and its hand, a detached foot). */
export function mergeBoxes(boxes, gap = 4) {
  let cur = boxes.map((b) => ({ ...b }));
  let changed = true;
  while (changed) {
    changed = false;
    const next = [];
    const used = new Uint8Array(cur.length);
    for (let i = 0; i < cur.length; i++) {
      if (used[i]) continue;
      const a = { ...cur[i] };
      for (let j = i + 1; j < cur.length; j++) {
        if (used[j]) continue;
        const b = cur[j];
        if (a.x - gap <= b.x + b.w && b.x - gap <= a.x + a.w && a.y - gap <= b.y + b.h && b.y - gap <= a.y + a.h) {
          const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
          a.w = Math.max(a.x + a.w, b.x + b.w) - x; a.h = Math.max(a.y + a.h, b.y + b.h) - y; a.x = x; a.y = y; a.area += b.area;
          used[j] = 1; changed = true;
        }
      }
      next.push(a);
    }
    cur = next;
  }
  return cur;
}

/** Sort boxes in reading order: rows top to bottom (boxes whose vertical centre falls in a row), then left to right. */
export function readingOrder(boxes) {
  const rows = [];
  for (const b of [...boxes].sort((a, c) => a.y - c.y)) {
    const cy = b.y + b.h / 2;
    const row = rows.find((r) => cy >= r.y0 && cy <= r.y1);
    if (row) { row.items.push(b); row.y0 = Math.min(row.y0, b.y); row.y1 = Math.max(row.y1, b.y + b.h); }
    else rows.push({ y0: b.y, y1: b.y + b.h, items: [b] });
  }
  return rows.sort((a, b) => a.y0 - b.y0).flatMap((r) => r.items.sort((a, b) => a.x - b.x));
}

/**
 * Find the separate sprites on a sheet. Specks smaller than `minArea` (a share of the largest
 * island when below 1) are dropped as noise; nearby islands are merged.
 */
export function detectSprites(img, opts = {}) {
  const mask = contentMask(img, opts);
  let boxes = findComponents(mask, img.width, img.height);
  if (!boxes.length) return [];
  const biggest = Math.max(...boxes.map((b) => b.area));
  const min = opts.minArea == null ? biggest * 0.002 + 2 : opts.minArea < 1 ? biggest * opts.minArea : opts.minArea;
  boxes = boxes.filter((b) => b.area >= min);
  boxes = mergeBoxes(boxes, opts.gap ?? Math.max(2, Math.round(Math.max(img.width, img.height) / 200)));
  // After merging, drop what is still tiny next to a real sprite (stray marks, signatures).
  const big = Math.max(...boxes.map((b) => b.area));
  boxes = boxes.filter((b) => b.area >= big * (opts.keepRatio ?? 0.08));
  return readingOrder(boxes);
}

export function crop(img, x, y, w, h) {
  const out = makeImage(w, h);
  for (let yy = 0; yy < h; yy++) {
    const sy = y + yy; if (sy < 0 || sy >= img.height) continue;
    for (let xx = 0; xx < w; xx++) {
      const sx = x + xx; if (sx < 0 || sx >= img.width) continue;
      const si = (sy * img.width + sx) * 4, di = (yy * w + xx) * 4;
      out.data[di] = img.data[si]; out.data[di + 1] = img.data[si + 1]; out.data[di + 2] = img.data[si + 2]; out.data[di + 3] = img.data[si + 3];
    }
  }
  return out;
}

/** Cut a sheet into a cols × rows grid of equal cells, in reading order. */
export function sliceGrid(img, cols, rows, count) {
  const cw = Math.floor(img.width / cols), ch = Math.floor(img.height / rows);
  const frames = [];
  const n = Math.min(count || cols * rows, cols * rows);
  for (let i = 0; i < n; i++) frames.push(crop(img, (i % cols) * cw, Math.floor(i / cols) * ch, cw, ch));
  return frames;
}

/** Bounding box of the non-transparent pixels, or null. */
export function contentBox(img, alphaMin = 1) {
  const { width: w, height: h, data: d } = img;
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (d[(y * w + x) * 4 + 3] >= alphaMin) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/**
 * Put every frame's content into same-size cells, lined up the same way so the animation does not
 * jitter: `anchor` 'bottom' (feet on one baseline, centred across: characters), 'center', or
 * 'none' (keep each frame's own placement, just pad to the common size).
 */
export function alignFrames(frames, opts = {}) {
  const anchor = opts.anchor || 'bottom', pad = opts.pad ?? 1;
  if (anchor === 'none') {
    const W = Math.max(...frames.map((f) => f.width)), H = Math.max(...frames.map((f) => f.height));
    return frames.map((f) => { const o = makeImage(W, H); blit(o, f, 0, 0); return o; });
  }
  const boxes = frames.map((f) => contentBox(f, opts.alphaMin ?? 8));
  const W = Math.max(1, ...boxes.map((b) => (b ? b.w : 0))) + pad * 2;
  const H = Math.max(1, ...boxes.map((b) => (b ? b.h : 0))) + pad * 2;
  return frames.map((f, i) => {
    const o = makeImage(W, H), b = boxes[i];
    if (!b) return o;
    const dx = Math.floor((W - b.w) / 2) - b.x;
    const dy = (anchor === 'center' ? Math.floor((H - b.h) / 2) : H - pad - b.h) - b.y;
    blit(o, f, dx, dy);
    return o;
  });
}

function blit(dst, src, ox, oy) {
  for (let y = 0; y < src.height; y++) {
    const dy = y + oy; if (dy < 0 || dy >= dst.height) continue;
    for (let x = 0; x < src.width; x++) {
      const dx = x + ox; if (dx < 0 || dx >= dst.width) continue;
      const si = (y * src.width + x) * 4; if (!src.data[si + 3]) continue;
      const di = (dy * dst.width + dx) * 4;
      dst.data[di] = src.data[si]; dst.data[di + 1] = src.data[si + 1]; dst.data[di + 2] = src.data[si + 2]; dst.data[di + 3] = src.data[si + 3];
    }
  }
}

/**
 * Resample to w × h by area averaging (alpha-weighted, so the background does not bleed into the
 * colours). With `hardAlpha` (the default) alpha is snapped to 0 or 255, which is what pixel art wants.
 */
export function resize(img, w, h, opts = {}) {
  const hard = opts.hardAlpha !== false, cut = opts.alphaCut ?? 128;
  const out = makeImage(w, h);
  const sx = img.width / w, sy = img.height / h;
  const d = img.data;
  for (let y = 0; y < h; y++) {
    const y0 = y * sy, y1 = y0 + sy;
    for (let x = 0; x < w; x++) {
      const x0 = x * sx, x1 = x0 + sx;
      let r = 0, g = 0, b = 0, a = 0, area = 0;
      for (let yy = Math.floor(y0); yy < Math.ceil(y1); yy++) {
        const wy = Math.min(yy + 1, y1) - Math.max(yy, y0); if (wy <= 0 || yy >= img.height) continue;
        for (let xx = Math.floor(x0); xx < Math.ceil(x1); xx++) {
          const wx = Math.min(xx + 1, x1) - Math.max(xx, x0); if (wx <= 0 || xx >= img.width) continue;
          const k = wx * wy, i = (yy * img.width + xx) * 4, al = d[i + 3] / 255;
          r += d[i] * al * k; g += d[i + 1] * al * k; b += d[i + 2] * al * k; a += al * k; area += k;
        }
      }
      const o = (y * w + x) * 4;
      if (a > 0) { out.data[o] = Math.round(r / a); out.data[o + 1] = Math.round(g / a); out.data[o + 2] = Math.round(b / a); }
      const alpha = area ? (a / area) * 255 : 0;
      out.data[o + 3] = hard ? (alpha >= cut ? 255 : 0) : Math.round(alpha);
      if (!out.data[o + 3]) out.data[o] = out.data[o + 1] = out.data[o + 2] = 0;
    }
  }
  return out;
}

/** Nearest-neighbour resample (for previews and for scaling pixel art up without blur). */
export function resizeNearest(img, w, h) {
  const out = makeImage(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const si = (Math.min(img.height - 1, Math.floor(y * img.height / h)) * img.width + Math.min(img.width - 1, Math.floor(x * img.width / w))) * 4, di = (y * w + x) * 4;
    out.data[di] = img.data[si]; out.data[di + 1] = img.data[si + 1]; out.data[di + 2] = img.data[si + 2]; out.data[di + 3] = img.data[si + 3];
  }
  return out;
}

/**
 * Reduce all frames to one shared palette of at most `maxColors` colours (median cut), so the
 * result reads as pixel art and stays an indexed sprite. Returns { frames, palette } with the
 * palette as packed pixels.
 */
export function quantize(frames, maxColors = 32) {
  const counts = new Map();
  for (const f of frames) for (let i = 0; i < f.data.length; i += 4) {
    if (f.data[i + 3] < 128) continue;
    const k = (f.data[i] << 16) | (f.data[i + 1] << 8) | f.data[i + 2];
    counts.set(k, (counts.get(k) || 0) + 1);
  }
  let colors = [...counts.entries()].map(([k, n]) => ({ r: k >> 16 & 255, g: k >> 8 & 255, b: k & 255, n }));
  if (!colors.length) return { frames: frames.map(cloneImage), palette: [] };
  let boxes = [colors];
  while (boxes.length < maxColors) {
    // split the box with the widest channel range (weighted by population)
    let bi = -1, bestScore = 0, bestCh = 'r';
    boxes.forEach((bx, i) => {
      if (bx.length < 2) return;
      for (const ch of ['r', 'g', 'b']) {
        let lo = 255, hi = 0, pop = 0;
        for (const c of bx) { if (c[ch] < lo) lo = c[ch]; if (c[ch] > hi) hi = c[ch]; pop += c.n; }
        const score = (hi - lo) * Math.sqrt(pop);
        if (score > bestScore) { bestScore = score; bi = i; bestCh = ch; }
      }
    });
    if (bi < 0) break;
    const bx = boxes[bi].sort((a, b) => a[bestCh] - b[bestCh]);
    const total = bx.reduce((s, c) => s + c.n, 0);
    let acc = 0, cut = 1;
    for (let i = 0; i < bx.length - 1; i++) { acc += bx[i].n; if (acc >= total / 2) { cut = i + 1; break; } }
    boxes.splice(bi, 1, bx.slice(0, cut), bx.slice(cut));
  }
  const palette = boxes.map((bx) => {
    let r = 0, g = 0, b = 0, n = 0;
    for (const c of bx) { r += c.r * c.n; g += c.g * c.n; b += c.b * c.n; n += c.n; }
    return { r: Math.round(r / n), g: Math.round(g / n), b: Math.round(b / n) };
  });
  const cache = new Map();
  const nearest = (r, g, b) => {
    const k = (r << 16) | (g << 8) | b;
    let v = cache.get(k);
    if (v !== undefined) return v;
    let best = 0, bd = Infinity;
    palette.forEach((p, i) => { const d = (p.r - r) ** 2 + (p.g - g) ** 2 + (p.b - b) ** 2; if (d < bd) { bd = d; best = i; } });
    cache.set(k, best);
    return best;
  };
  const out = frames.map((f) => {
    const o = cloneImage(f);
    for (let i = 0; i < o.data.length; i += 4) {
      if (o.data[i + 3] < 128) { o.data[i] = o.data[i + 1] = o.data[i + 2] = o.data[i + 3] = 0; continue; }
      const p = palette[nearest(o.data[i], o.data[i + 1], o.data[i + 2])];
      o.data[i] = p.r; o.data[i + 1] = p.g; o.data[i + 2] = p.b; o.data[i + 3] = 255;
    }
    return o;
  });
  return { frames: out, palette: palette.map((p) => pack(p.r, p.g, p.b)) };
}

/**
 * The whole sheet pipeline: big generated image → clean pixel frames.
 *  layout     'auto' (find each sprite, Sprite Studio's "Fix alignment") or 'grid' (cols × rows)
 *  removeBg   clear the flat background (default true) · tolerance, softness
 *  removeLines erase grid lines and ground lines the model drew (default true)
 *  anchor     'bottom' | 'center' | 'none' (see alignFrames)
 *  frameSize  longest side of a frame in pixels after scaling (e.g. 64); 0 keeps the size
 *  colors     palette size limit (0 = keep every colour)
 *  count      keep only the first N frames
 * Returns { frames, palette, boxes }.
 */
export function sheetToFrames(img, opts = {}) {
  let src = img;
  if (opts.removeLines !== false) src = removeGuideLines(src, { tolerance: opts.tolerance });
  if (opts.removeBg !== false) src = removeBackground(src, { tolerance: opts.tolerance, softness: opts.softness });
  let frames, boxes = null;
  if ((opts.layout || 'auto') === 'grid') {
    frames = sliceGrid(src, Math.max(1, opts.cols | 0 || 1), Math.max(1, opts.rows | 0 || 1), opts.count);
    // In a grid, a cell that is empty after background removal is an unused slot.
    if (opts.dropEmpty !== false) frames = frames.filter((f) => contentBox(f, 8));
  } else {
    boxes = detectSprites(src, { tolerance: opts.tolerance });
    if (opts.count) boxes = boxes.slice(0, opts.count);
    frames = boxes.map((b) => crop(src, b.x, b.y, b.w, b.h));
  }
  if (!frames.length) throw new Error('No sprites found in the image. Try layout "grid", or a lower --tolerance.');
  return { ...finishFrames(frames, { ...opts, anchor: opts.anchor || 'bottom' }), boxes };
}

/**
 * The same clean-up for a list of separate frames (e.g. pulled from a video): remove each
 * frame's background, line them up, scale, reduce colours. With anchor 'none' every frame is
 * cropped to the union of their content, so real movement (a jump, a lunge) is kept.
 */
export function cleanFrames(frames, opts = {}) {
  let list = frames;
  if (opts.removeBg !== false) list = list.map((f) => removeBackground(f, { tolerance: opts.tolerance, softness: opts.softness }));
  if ((opts.anchor || 'none') === 'none') {
    const boxes = list.map((f) => contentBox(f, 8)).filter(Boolean);
    if (!boxes.length) throw new Error('The frames are empty after background removal. Try a lower --tolerance or --keep-bg.');
    const x0 = Math.min(...boxes.map((b) => b.x)), y0 = Math.min(...boxes.map((b) => b.y));
    const x1 = Math.max(...boxes.map((b) => b.x + b.w)), y1 = Math.max(...boxes.map((b) => b.y + b.h));
    list = list.map((f) => crop(f, x0, y0, x1 - x0, y1 - y0));
    return finishFrames(list, { ...opts, anchor: 'keep' });
  }
  return finishFrames(list, opts);
}

function finishFrames(frames, opts) {
  const pad = opts.pad ?? 1;
  // Align tight (no padding), scale, then add the margin so it survives downscaling.
  if (opts.anchor !== 'keep') frames = alignFrames(frames, { anchor: opts.anchor || 'bottom', pad: 0 });
  const size = opts.frameSize | 0;
  if (size > 0) {
    const W = frames[0].width, H = frames[0].height;
    const k = Math.max(1, size - pad * 2) / Math.max(W, H);
    if (k < 1 || opts.upscale) {
      const w = Math.max(1, Math.round(W * k)), h = Math.max(1, Math.round(H * k));
      frames = frames.map((f) => resize(f, w, h));
    }
  }
  if (pad > 0) frames = frames.map((f) => { const o = makeImage(f.width + pad * 2, f.height + pad * 2); blit(o, f, pad, pad); return o; });
  let palette = [];
  if (opts.palette && opts.palette.length) { frames = frames.map((f) => mapToPalette(f, opts.palette)); palette = opts.palette.slice(); }
  else if (opts.colors > 0) ({ frames, palette } = quantize(frames, opts.colors));
  return { frames, palette };
}

/** Snap every opaque pixel to the nearest colour of a palette (packed pixels), e.g. a sprite's own colours. */
export function mapToPalette(img, palette) {
  const cols = palette.filter((v) => v >>> 24).map((v) => ({ r: v & 255, g: (v >>> 8) & 255, b: (v >>> 16) & 255 }));
  const o = cloneImage(img);
  if (!cols.length) return o;
  const cache = new Map();
  for (let i = 0; i < o.data.length; i += 4) {
    if (o.data[i + 3] < 128) { o.data[i] = o.data[i + 1] = o.data[i + 2] = o.data[i + 3] = 0; continue; }
    const k = (o.data[i] << 16) | (o.data[i + 1] << 8) | o.data[i + 2];
    let p = cache.get(k);
    if (!p) {
      let bd = Infinity;
      for (const c of cols) { const d = (c.r - o.data[i]) ** 2 + (c.g - o.data[i + 1]) ** 2 + (c.b - o.data[i + 2]) ** 2; if (d < bd) { bd = d; p = c; } }
      cache.set(k, p);
    }
    o.data[i] = p.r; o.data[i + 1] = p.g; o.data[i + 2] = p.b; o.data[i + 3] = 255;
  }
  return o;
}

/** Frames (same size RGBA images) → a cosprite SpriteDoc with one layer. */
export function framesToSprite(frames, opts = {}) {
  if (!frames.length) throw new Error('no frames');
  const w = frames[0].width, h = frames[0].height;
  const doc = createSprite(w, h, { frames: frames.length, duration: opts.duration || 100, palette: opts.palette });
  doc.layers[0].name = opts.layerName || 'Layer 1';
  frames.forEach((f, i) => { doc.layers[0].cels[i] = rgbaToCel(f, w, h); });
  if (opts.tag) doc.tags = [{ name: opts.tag, from: 0, to: frames.length - 1, direction: 'forward', color: '#0a84ff' }];
  return doc;
}

/** RGBA image → cel (Uint32Array, or null when empty). Pads or crops to w × h from the top-left. */
export function rgbaToCel(img, w = img.width, h = img.height) {
  const cel = new Uint32Array(w * h);
  for (let y = 0; y < Math.min(h, img.height); y++) for (let x = 0; x < Math.min(w, img.width); x++) {
    const i = (y * img.width + x) * 4;
    if (img.data[i + 3]) cel[y * w + x] = pack(img.data[i], img.data[i + 1], img.data[i + 2], img.data[i + 3]);
  }
  return isEmpty(cel) ? null : cel;
}

/** One frame of a sprite (visible layers composited) as an RGBA image. */
export function frameToRGBA(doc, f) {
  const px = compositeFrame(doc, f);
  const img = makeImage(doc.width, doc.height);
  for (let i = 0; i < px.length; i++) {
    const v = px[i];
    img.data[i * 4] = v & 255; img.data[i * 4 + 1] = (v >>> 8) & 255; img.data[i * 4 + 2] = (v >>> 16) & 255; img.data[i * 4 + 3] = v >>> 24;
  }
  return img;
}

// ---------------------------------------------------------------------------------------
// Whole-frame edits on a SpriteDoc. Each returns a new doc and leaves the input alone.

const cloneDoc = (d) => ({ ...d, layers: d.layers.map((L) => ({ ...L, cels: L.cels.slice() })), frames: d.frames.map((f) => ({ ...f })), tags: d.tags.map((t) => ({ ...t })), palette: d.palette.slice(), pivot: { ...d.pivot }, meta: { ...(d.meta || {}) } });

function fixTags(doc) {
  const n = doc.frames.length;
  doc.tags = doc.tags.filter((t) => t.from < n).map((t) => ({ ...t, to: Math.min(t.to, n - 1) }));
  return doc;
}

/**
 * Rebuild the frame list from `order`, a list of source frame indices. It can reorder ([3,2,1,0]),
 * drop (leave an index out) and repeat (list one twice) frames in one go.
 */
export function reorderFrames(doc, order) {
  if (!order.length) throw new Error('order must keep at least one frame');
  for (const i of order) if (!(i >= 0 && i < doc.frames.length)) throw new Error(`no frame ${i} (sprite has ${doc.frames.length})`);
  const d = cloneDoc(doc);
  d.frames = order.map((i) => ({ ...doc.frames[i] }));
  d.layers = doc.layers.map((L) => ({ ...L, cels: order.map((i) => (L.cels[i] ? new Uint32Array(L.cels[i]) : null)) }));
  return fixTags(d);
}

export function reverseFrames(doc, from = 0, to = doc.frames.length - 1) {
  const order = doc.frames.map((_, i) => i);
  const seg = order.slice(from, to + 1).reverse();
  order.splice(from, seg.length, ...seg);
  return reorderFrames(doc, order);
}

export function moveFrames(doc, from, to) {
  const order = doc.frames.map((_, i) => i);
  const [x] = order.splice(from, 1);
  order.splice(to, 0, x);
  return reorderFrames(doc, order);
}

export function deleteFrames(doc, frames) {
  const drop = new Set(frames);
  return reorderFrames(doc, doc.frames.map((_, i) => i).filter((i) => !drop.has(i)));
}

export function duplicateFrames(doc, frames, times = 1) {
  const dup = new Set(frames);
  return reorderFrames(doc, doc.frames.flatMap((_, i) => (dup.has(i) ? Array(times + 1).fill(i) : [i])));
}

/** Mirror whole frames (every layer) horizontally ('h') or vertically ('v'). */
export function flipFrames(doc, frames, axis = 'h') {
  const d = cloneDoc(doc), W = doc.width, H = doc.height;
  for (const L of d.layers) for (const f of frames) {
    const c = L.cels[f]; if (!c) continue;
    const o = new Uint32Array(c.length);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) o[y * W + x] = axis === 'v' ? c[(H - 1 - y) * W + x] : c[y * W + (W - 1 - x)];
    L.cels[f] = o;
  }
  return d;
}

/** Set the playback speed: every listed frame (default all) lasts 1000 / fps ms. */
export function setFps(doc, fps, frames) {
  const d = cloneDoc(doc), ms = Math.max(10, Math.round(1000 / Math.max(0.1, fps)));
  (frames || d.frames.map((_, i) => i)).forEach((f) => { if (d.frames[f]) d.frames[f].duration = ms; });
  return d;
}

/** Shift every layer of a frame by (dx, dy), clearing what scrolls in. */
export function shiftFrame(doc, f, dx, dy) {
  const d = cloneDoc(doc), W = doc.width, H = doc.height;
  for (const L of d.layers) {
    const c = L.cels[f]; if (!c) continue;
    const o = new Uint32Array(c.length);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const sx = x - dx, sy = y - dy;
      if (sx >= 0 && sy >= 0 && sx < W && sy < H) o[y * W + x] = c[sy * W + sx];
    }
    L.cels[f] = isEmpty(o) ? null : o;
  }
  return d;
}

/**
 * "Fix alignment" on an existing sprite: line every frame up on the same baseline ('bottom') or
 * centre, measured on the composited frame and applied to every layer.
 */
export function alignSpriteFrames(doc, anchor = 'bottom') {
  let d = doc;
  const boxes = doc.frames.map((_, f) => contentBox(frameToRGBA(doc, f)));
  const ref = boxes.find(Boolean);
  if (!ref) return cloneDoc(doc);
  // target: centre horizontally on the canvas; bottom at the lowest bottom found (or vertical centre)
  const bottom = Math.max(...boxes.filter(Boolean).map((b) => b.y + b.h));
  boxes.forEach((b, f) => {
    if (!b) return;
    const dx = Math.floor((doc.width - b.w) / 2) - b.x;
    const dy = anchor === 'center' ? Math.floor((doc.height - b.h) / 2) - b.y : bottom - (b.y + b.h);
    if (dx || dy) d = shiftFrame(d, f, dx, dy);
  });
  return d;
}

/** Background removal on every cel of a sprite (for sheets imported with their background). */
export function removeSpriteBackground(doc, opts = {}) {
  const d = cloneDoc(doc), W = doc.width, H = doc.height;
  for (const L of d.layers) L.cels = L.cels.map((c) => {
    if (!c) return c;
    const img = makeImage(W, H);
    for (let i = 0; i < c.length; i++) { const v = c[i]; img.data[i * 4] = v & 255; img.data[i * 4 + 1] = (v >>> 8) & 255; img.data[i * 4 + 2] = (v >>> 16) & 255; img.data[i * 4 + 3] = v >>> 24; }
    return rgbaToCel(removeBackground(img, opts), W, H);
  });
  return d;
}

/** Replace one frame of one layer with an image, fitted to the sprite size. */
export function replaceFrameImage(doc, f, img, layer = 0) {
  const d = cloneDoc(doc);
  const fitted = img.width === doc.width && img.height === doc.height ? img : resize(img, doc.width, doc.height);
  d.layers[layer].cels[f] = rgbaToCel(fitted, doc.width, doc.height);
  return d;
}

/** Parse a frame list like "0,2,5-7" (0-based) against a frame count. "all" means every frame. */
export function parseFrameList(spec, n) {
  if (spec == null || spec === true || spec === 'all') return Array.from({ length: n }, (_, i) => i);
  const out = [];
  for (const part of String(spec).split(',')) {
    const m = part.trim().match(/^(\d+)(?:\s*-\s*(\d+))?$/);
    if (!m) throw new Error(`bad frame list "${spec}" (use e.g. 0,2,5-7)`);
    const a = +m[1], b = m[2] != null ? +m[2] : a;
    if (a <= b) for (let i = a; i <= b; i++) out.push(i); else for (let i = a; i >= b; i--) out.push(i);
  }
  for (const i of out) if (i < 0 || i >= n) throw new Error(`no frame ${i} (sprite has ${n}, numbered from 0)`);
  return out;
}
