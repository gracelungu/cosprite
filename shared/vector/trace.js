// Trace a raster image into a layered vector document.
//
// 1. Quantise to N colours (k-means++ with a fixed seed, so the same image traces the same way).
// 2. Clean up: a majority filter, then tiny regions are merged into their neighbours.
// 3. Order colours by area (largest at the bottom). Each layer's mask is its own pixels plus every
//    pixel of the layers drawn above it ("stacked"), so shapes tuck under each other: no gaps or
//    hairline seams between colours.
// 4. Trace mask outlines along pixel edges, take edge midpoints (which removes the staircase),
//    then fit smooth cubic Béziers.
import { fitCurve } from './boolean.js';
import { writePath, flatten } from './geom.js';
import { createVector, vid } from './model.js';

function rng(seed) { let s = seed >>> 0 || 1; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
const hex2 = (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');

/** k-means++ colour quantisation. pixels: Float32Array of r,g,b triples. */
function kmeans(px, k, iters = 12, seed = 7) {
  const n = px.length / 3;
  const rand = rng(seed);
  const cent = [];
  const first = Math.floor(rand() * n) * 3;
  cent.push([px[first], px[first + 1], px[first + 2]]);
  const dist = new Float32Array(n).fill(Infinity);
  while (cent.length < Math.min(k, n)) {
    const c = cent[cent.length - 1];
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const dr = px[i * 3] - c[0], dg = px[i * 3 + 1] - c[1], db = px[i * 3 + 2] - c[2];
      const d = dr * dr + dg * dg + db * db;
      if (d < dist[i]) dist[i] = d;
      sum += dist[i];
    }
    if (sum === 0) break;
    let r = rand() * sum, pick = 0;
    for (let i = 0; i < n; i++) { r -= dist[i]; if (r <= 0) { pick = i; break; } }
    cent.push([px[pick * 3], px[pick * 3 + 1], px[pick * 3 + 2]]);
  }
  const assign = new Int32Array(n);
  for (let it = 0; it < iters; it++) {
    const acc = cent.map(() => [0, 0, 0, 0]);
    let moved = 0;
    for (let i = 0; i < n; i++) {
      let best = 0, bd = Infinity;
      for (let j = 0; j < cent.length; j++) {
        const dr = px[i * 3] - cent[j][0], dg = px[i * 3 + 1] - cent[j][1], db = px[i * 3 + 2] - cent[j][2];
        const d = dr * dr + dg * dg + db * db;
        if (d < bd) { bd = d; best = j; }
      }
      if (assign[i] !== best) moved++;
      assign[i] = best;
      const a = acc[best]; a[0] += px[i * 3]; a[1] += px[i * 3 + 1]; a[2] += px[i * 3 + 2]; a[3]++;
    }
    acc.forEach((a, j) => { if (a[3]) cent[j] = [a[0] / a[3], a[1] / a[3], a[2] / a[3]]; });
    if (!moved) break;
  }
  return cent;
}

/** Label image with nearest palette entry; -1 for transparent. */
function labelPixels(rgba, w, h, palette, alphaCut) {
  const lab = new Int32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    if (rgba[i * 4 + 3] < alphaCut) { lab[i] = -1; continue; }
    let best = 0, bd = Infinity;
    for (let j = 0; j < palette.length; j++) {
      const dr = rgba[i * 4] - palette[j][0], dg = rgba[i * 4 + 1] - palette[j][1], db = rgba[i * 4 + 2] - palette[j][2];
      const d = dr * dr + dg * dg + db * db;
      if (d < bd) { bd = d; best = j; }
    }
    lab[i] = best;
  }
  return lab;
}

function majorityFilter(lab, w, h) {
  const out = lab.slice();
  const counts = new Map();
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    counts.clear();
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const v = lab[(y + dy) * w + x + dx]; counts.set(v, (counts.get(v) || 0) + 1); }
    let best = lab[y * w + x], bc = 0;
    for (const [v, c] of counts) if (c > bc) { bc = c; best = v; }
    if (bc >= 5) out[y * w + x] = best;
  }
  return out;
}

/** Merge connected regions smaller than minArea into their most common neighbour label. */
function mergeSmall(lab, w, h, minArea) {
  if (minArea <= 1) return lab;
  const seen = new Int32Array(w * h).fill(-1);
  const stack = [];
  let rid = 0;
  for (let i = 0; i < w * h; i++) {
    if (seen[i] !== -1) continue;
    const L = lab[i];
    const region = [];
    stack.push(i); seen[i] = rid;
    while (stack.length) {
      const p = stack.pop(); region.push(p);
      const x = p % w, y = (p / w) | 0;
      const nb = [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, y > 0 ? p - w : -1, y < h - 1 ? p + w : -1];
      for (const q of nb) if (q >= 0 && seen[q] === -1 && lab[q] === L) { seen[q] = rid; stack.push(q); }
    }
    if (region.length < minArea && L !== -1) {
      const counts = new Map();
      for (const p of region) {
        const x = p % w, y = (p / w) | 0;
        for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, y > 0 ? p - w : -1, y < h - 1 ? p + w : -1]) if (q >= 0 && lab[q] !== L) counts.set(lab[q], (counts.get(lab[q]) || 0) + 1);
      }
      let best = L, bc = 0;
      for (const [v, c] of counts) if (c > bc) { bc = c; best = v; }
      if (best !== L) for (const p of region) lab[p] = best;
    }
    rid++;
  }
  return lab;
}

/**
 * Outline loops of a binary mask along pixel edges (vertices on the (w+1)x(h+1) corner grid).
 * Outer outlines and holes come out with opposite winding. At a diagonal touch the walk always
 * prefers the same turn, so the result is consistent.
 */
export function maskLoops(mask, w, h) {
  const at = (x, y) => x >= 0 && y >= 0 && x < w && y < h && mask[y * w + x] === 1;
  const W = w + 1;
  const ex = [], ey = [], ed = []; // edge start vertex and direction (0 right, 1 down, 2 left, 3 up)
  const from = new Map();
  const add = (vx, vy, dir) => { const i = ed.length; ex.push(vx); ey.push(vy); ed.push(dir); const k = vy * W + vx; const l = from.get(k); if (l) l.push(i); else from.set(k, [i]); };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!at(x, y)) continue;
    if (!at(x, y - 1)) add(x + 1, y, 2);
    if (!at(x - 1, y)) add(x, y, 1);
    if (!at(x, y + 1)) add(x, y + 1, 0);
    if (!at(x + 1, y)) add(x + 1, y + 1, 3);
  }
  const DX = [1, 0, -1, 0], DY = [0, 1, 0, -1];
  const used = new Uint8Array(ed.length);
  const loops = [];
  for (let e0 = 0; e0 < ed.length; e0++) {
    if (used[e0]) continue;
    const loop = [];
    let e = e0;
    const sx = ex[e0], sy = ey[e0];
    for (let guard = 0; guard <= ed.length; guard++) {
      used[e] = 1;
      loop.push([ex[e], ey[e]]);
      const nx = ex[e] + DX[ed[e]], ny = ey[e] + DY[ed[e]];
      const cand = (from.get(ny * W + nx) || []).filter((i) => !used[i] || (i === e0 && nx === sx && ny === sy));
      if (!cand.length) break;
      const dir = ed[e];
      let next = -1;
      for (const p of [(dir + 1) % 4, dir, (dir + 3) % 4]) { const i = cand.find((c) => ed[c] === p); if (i != null) { next = i; break; } }
      if (next < 0 || next === e0) break;
      e = next;
    }
    if (loop.length >= 4) loops.push(loop);
  }
  return loops;
}

/** Signed area of a polygon (positive = clockwise in y-down screen space). */
function area(p) { let a = 0; for (let i = 0, j = p.length - 1; i < p.length; j = i++) a += (p[j][0] + p[i][0]) * (p[j][1] - p[i][1]); return a / 2; }

/** Midpoints of a pixel-edge loop, merged along straight runs. */
function midpoints(loop) {
  const n = loop.length;
  const mids = [];
  for (let i = 0; i < n; i++) { const a = loop[i], b = loop[(i + 1) % n]; mids.push([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]); }
  return mids;
}

function rdp(pts, eps) {
  if (pts.length < 3) return pts;
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [s, e] = stack.pop();
    const [ax, ay] = pts[s], [bx, by] = pts[e];
    const dx = bx - ax, dy = by - ay, L = Math.hypot(dx, dy) || 1;
    let md = 0, mi = -1;
    for (let i = s + 1; i < e; i++) { const d = Math.abs((pts[i][0] - ax) * dy - (pts[i][1] - ay) * dx) / L; if (d > md) { md = d; mi = i; } }
    if (md > eps && mi > 0) { keep[mi] = 1; stack.push([s, mi], [mi, e]); }
  }
  return pts.filter((_, i) => keep[i]);
}

/**
 * Fit one closed outline. Sharp corners (turning more than `cornerDeg` over `reach` px) are kept
 * as corner anchors; the runs between them are fitted with smooth curves.
 */
function relax(pts, closed, iters = 3) {
  let p = pts.map((q) => q.slice());
  const n = p.length;
  for (let k = 0; k < iters; k++) {
    const q = p.map((v) => v.slice());
    for (let i = 0; i < n; i++) {
      if (!closed && (i === 0 || i === n - 1)) continue;
      const a = p[(i - 1 + n) % n], b = p[(i + 1) % n];
      q[i][0] = 0.25 * a[0] + 0.5 * p[i][0] + 0.25 * b[0];
      q[i][1] = 0.25 * a[1] + 0.5 * p[i][1] + 0.25 * b[1];
    }
    p = q;
  }
  return p;
}

/**
 * Fit a closed pixel-edge loop with cubic curves, keeping sharp corners. The result is checked
 * against the pixel loop's area; a bad fit (tiny shapes, tight curls) falls back to a plainer one.
 */
export function fitLoop(pts, tol, eps, cornerDeg = 60, reach = 2.5, relaxIters = 3) {
  const want = Math.abs(area(pts));
  const good = (c) => {
    if (!c || c.pts.length < 3) return false;
    const poly = flatten([c], 0.25)[0]?.pts || [];
    return poly.length >= 3 && Math.abs(Math.abs(area(poly)) - want) <= Math.max(2, want * 0.08);
  };
  let c = fitLoopRaw(pts, tol, eps, cornerDeg, reach, relaxIters);
  if (good(c)) return c;
  c = fitLoopRaw(pts, tol * 0.5, eps, 180, reach, relaxIters); // no corners, tighter curves
  if (good(c)) return c;
  c = fitCurve(relax(pts, true, 1), true, Math.min(0.6, tol * 0.5))[0] || null; // small shapes: a close, light fit
  if (good(c)) return c;
  // last resort: the simplified polygon itself
  let far = 0, fd = -1;
  for (let i = 0; i < pts.length; i++) { const d = Math.hypot(pts[i][0] - pts[0][0], pts[i][1] - pts[0][1]); if (d > fd) { fd = d; far = i; } }
  const e2 = Math.max(0.3, eps * 0.6);
  const simple = rdp(pts.slice(0, far + 1), e2).concat(rdp(pts.slice(far).concat([pts[0]]), e2).slice(1, -1));
  if (simple.length < 3) return null;
  return { closed: true, pts: simple.map(([x, y]) => ({ x, y, ix: x, iy: y, ox: x, oy: y })) };
}

function fitLoopRaw(pts, tol, eps, cornerDeg = 60, reach = 2.5, relaxIters = 3) {
  const n = pts.length;
  if (n < 3) return null;
  // cumulative arc length for neighbour lookups
  const cum = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) cum[i + 1] = cum[i] + Math.hypot(pts[(i + 1) % n][0] - pts[i][0], pts[(i + 1) % n][1] - pts[i][1]);
  const total = cum[n];
  const at = (d) => { // point at arc distance d (wrapping)
    d = ((d % total) + total) % total;
    let lo = 0, hi = n;
    while (lo < hi - 1) { const m = (lo + hi) >> 1; if (cum[m] <= d) lo = m; else hi = m; }
    const seg = cum[lo + 1] - cum[lo] || 1, t = (d - cum[lo]) / seg;
    const a = pts[lo], b = pts[(lo + 1) % n];
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  };
  const turn = new Float64Array(n);
  if (cornerDeg < 180 && total > reach * 6) {
    for (let i = 0; i < n; i++) {
      const p = pts[i], a = at(cum[i] - reach), b = at(cum[i] + reach);
      const v1 = [p[0] - a[0], p[1] - a[1]], v2 = [b[0] - p[0], b[1] - p[1]];
      const ang = Math.abs(Math.atan2(v1[0] * v2[1] - v1[1] * v2[0], v1[0] * v2[0] + v1[1] * v2[1])) * 180 / Math.PI;
      turn[i] = ang;
    }
  }
  const corners = [];
  for (let i = 0; i < n; i++) {
    if (turn[i] < cornerDeg) continue;
    let isMax = true;
    for (let k = 1; k < n && cum[Math.min(n, i + k)] - cum[i] < reach * 1.5 && isMax; k++) if (turn[(i + k) % n] > turn[i]) isMax = false;
    for (let k = 1; k < n && isMax; k++) { const j = (i - k + n) % n; const dist = cum[i] - cum[j] + (j > i ? total : 0); if (dist >= reach * 1.5) break; if (turn[j] >= turn[i]) isMax = false; }
    if (isMax) corners.push(i);
  }
  const P = (x, y) => ({ x, y, ix: x, iy: y, ox: x, oy: y });
  if (corners.length === 0) {
    // split at the far point so RDP has a real baseline, then fit closed
    let far = 0, fd = -1;
    for (let i = 0; i < n; i++) { const d = Math.hypot(pts[i][0] - pts[0][0], pts[i][1] - pts[0][1]); if (d > fd) { fd = d; far = i; } }
    const a = rdp(pts.slice(0, far + 1), eps), b = rdp(pts.slice(far).concat([pts[0]]), eps);
    const simple = a.concat(b.slice(1, -1));
    if (simple.length < 3) return null;
    if (simple.length <= 4 && total < reach * 12) return { closed: true, pts: simple.map(([x, y]) => P(x, y)) };
    return fitCurve(relax(pts, true, relaxIters), true, tol)[0] || null;
  }
  const out = [];
  for (let k = 0; k < corners.length; k++) {
    const s0 = corners[k], s1 = corners[(k + 1) % corners.length];
    const run = [];
    for (let i = s0; ; i = (i + 1) % n) { run.push(pts[i]); if (i === s1 && run.length > 1) break; if (run.length > n + 1) break; }
    const simple = rdp(run, eps);
    let seg;
    if (simple.length <= 2) seg = simple.map(([x, y]) => P(x, y));
    else seg = fitCurve(relax(run, false, relaxIters), false, tol)[0].pts;
    // first anchor is the corner: keep its in-handle from the previous run
    if (out.length) { const last = out[out.length - 1]; last.ox = seg[0].ox; last.oy = seg[0].oy; seg = seg.slice(1); }
    else { seg[0].ix = seg[0].x; seg[0].iy = seg[0].y; }
    out.push(...seg);
  }
  // the last anchor duplicates the first corner: fold its in-handle onto the first
  if (out.length > 1) { const first = out[0], last = out[out.length - 1]; if (Math.hypot(first.x - last.x, first.y - last.y) < 1e-6) { first.ix = last.ix; first.iy = last.iy; out.pop(); } }
  return out.length >= 2 ? { closed: true, pts: out } : null;
}

/**
 * Trace RGBA pixels into a vector document.
 * opts: colors (default 8), minArea (px, default 12), tolerance (curve fit, default 1.2 px),
 * smooth (majority filter, default true), alphaCut (default 128), palette ([[r,g,b],...] to use
 * instead of k-means), maxSize (downscale longest side to this first, default 900),
 * background: 'keep' | 'drop' (drop the colour that covers most of the border), name.
 */
export function traceImage(rgba, w, h, opts = {}) {
  const k = Math.max(2, Math.min(64, opts.colors || 8));
  const alphaCut = opts.alphaCut ?? 128;
  // downscale large images (box filter) for speed; coordinates are scaled back up
  let data = rgba, W = w, H = h, s = 1;
  const maxSize = opts.maxSize || 900;
  if (Math.max(w, h) > maxSize) {
    s = Math.max(w, h) / maxSize;
    W = Math.round(w / s); H = Math.round(h / s);
    data = new Uint8ClampedArray(W * H * 4);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const x0 = Math.floor(x * s), x1 = Math.max(x0 + 1, Math.floor((x + 1) * s)), y0 = Math.floor(y * s), y1 = Math.max(y0 + 1, Math.floor((y + 1) * s));
      const acc = [0, 0, 0, 0]; let c = 0;
      for (let yy = y0; yy < y1 && yy < h; yy++) for (let xx = x0; xx < x1 && xx < w; xx++) { const p = (yy * w + xx) * 4; acc[0] += rgba[p]; acc[1] += rgba[p + 1]; acc[2] += rgba[p + 2]; acc[3] += rgba[p + 3]; c++; }
      const q = (y * W + x) * 4; for (let i = 0; i < 4; i++) data[q + i] = acc[i] / (c || 1);
    }
  }
  let palette = opts.palette;
  if (!palette) {
    const opaque = [];
    const step = Math.max(1, Math.floor((W * H) / 40000));
    for (let i = 0; i < W * H; i += step) if (data[i * 4 + 3] >= alphaCut) opaque.push(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]);
    palette = opaque.length ? kmeans(Float32Array.from(opaque), k, 14, opts.seed || 7) : [];
  }
  let lab = labelPixels(data, W, H, palette, alphaCut);
  if (opts.smooth !== false) lab = majorityFilter(lab, W, H);
  lab = mergeSmall(lab, W, H, Math.max(1, Math.round((opts.minArea ?? 12) / (s * s))));

  const counts = new Array(palette.length).fill(0);
  for (let i = 0; i < W * H; i++) if (lab[i] >= 0) counts[lab[i]]++;
  // background: the colour that covers most of the border
  const border = new Array(palette.length).fill(0);
  for (let x = 0; x < W; x++) { const a = lab[x], b = lab[(H - 1) * W + x]; if (a >= 0) border[a]++; if (b >= 0) border[b]++; }
  for (let y = 0; y < H; y++) { const a = lab[y * W], b = lab[y * W + W - 1]; if (a >= 0) border[a]++; if (b >= 0) border[b]++; }
  const bgIndex = border.indexOf(Math.max(...border));
  const order = palette.map((_, i) => i).filter((i) => counts[i] > 0).sort((a, b) => counts[b] - counts[a]);
  if (opts.background === 'drop' && bgIndex >= 0) { const at = order.indexOf(bgIndex); if (at >= 0) order.splice(at, 1); }
  else if (bgIndex >= 0) { const at = order.indexOf(bgIndex); if (at > 0) { order.splice(at, 1); order.unshift(bgIndex); } }

  const rank = new Int32Array(palette.length).fill(-1);
  order.forEach((ci, r) => { rank[ci] = r; });
  const tol = opts.tolerance ?? 1.2;
  const doc = createVector(w, h);
  const nodes = [];
  const mask = new Uint8Array(W * H);
  order.forEach((ci, r) => {
    for (let i = 0; i < W * H; i++) mask[i] = lab[i] >= 0 && rank[lab[i]] >= r ? 1 : 0;
    const loops = maskLoops(mask, W, H);
    const contours = [];
    for (const loop of loops) {
      if (Math.abs(area(loop)) * s * s < (opts.minArea ?? 12)) continue;
      const pts = midpoints(loop).map(([x, y]) => [x * s, y * s]);
      const c = fitLoop(pts, tol * Math.max(1, s * 0.75), 0.45 * s, opts.corners ?? 60, 2.5 * s);
      if (c) contours.push(c);
    }
    if (!contours.length) return;
    const c = palette[ci];
    const color = '#' + hex2(c[0]) + hex2(c[1]) + hex2(c[2]);
    nodes.push({ id: vid('trace'), type: 'path', name: `${r === 0 ? 'base' : 'colour ' + r} ${color}`, d: writePath(contours), fillRule: 'evenodd', fill: { type: 'solid', color }, visible: true, opacity: 1 });
  });
  doc.nodes = [{ id: vid('group'), type: 'group', name: opts.name || 'Trace', visible: true, opacity: 1, children: nodes }];
  doc.meta = { traced: { colors: order.length, source: opts.source || null } };
  return doc;
}
