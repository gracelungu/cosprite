// Animation curves: keys, interpolation, eases and modifiers.
//
// A key is { f, v, interp?, ease? }. Time `f` is in frames (fractional allowed). The segment from
// one key to the next uses the first key's interp and ease:
//   auto    smooth through the keys, clamped so it never overshoots between them (default)
//   bezier  cubic-bezier ease [x1, y1, x2, y2] or a named ease; y outside 0..1 overshoots
//   linear  straight line
//   step    hold until the next key
// String values (swaps) always step.

export const EASES = {
  linear: [0, 0, 1, 1],
  in: [0.42, 0, 1, 1],
  out: [0, 0, 0.58, 1],
  inOut: [0.42, 0, 0.58, 1],
  slowIn: [0.6, 0, 1, 1],          // gathers slowly, then goes
  slowOut: [0, 0, 0.4, 1],         // leaves fast, cushions into the pose
  snap: [0.05, 0.75, 0.15, 1],     // pops almost immediately and settles (limited / TV timing)
  anticipate: [0.5, -0.35, 0.7, 1],
  overshoot: [0.3, 1.45, 0.6, 1],
  back: [0.6, -0.28, 0.4, 1.28],
};

export function easeOf(e) {
  if (Array.isArray(e) && e.length === 4) return e;
  if (typeof e === 'string' && EASES[e]) return EASES[e];
  return null;
}

/** y for x on a cubic-bezier ease curve from (0,0) to (1,1). */
export function cubicBezierY(e, x) {
  const [x1, y1, x2, y2] = e;
  if (x <= 0) return 0; if (x >= 1) return 1;
  const bx = (t) => 3 * (1 - t) * (1 - t) * t * x1 + 3 * (1 - t) * t * t * x2 + t * t * t;
  const by = (t) => 3 * (1 - t) * (1 - t) * t * y1 + 3 * (1 - t) * t * t * y2 + t * t * t;
  const dbx = (t) => 3 * (1 - t) * (1 - t) * x1 + 6 * (1 - t) * t * (x2 - x1) + 3 * t * t * (1 - x2);
  let t = x;
  for (let i = 0; i < 8; i++) { const d = dbx(t); if (Math.abs(d) < 1e-6) break; const nt = t - (bx(t) - x) / d; if (nt < 0 || nt > 1) break; t = nt; }
  if (Math.abs(bx(t) - x) > 1e-4) { let lo = 0, hi = 1; for (let i = 0; i < 40; i++) { t = (lo + hi) / 2; if (bx(t) < x) lo = t; else hi = t; } }
  return by(t);
}

/** Monotone (Fritsch-Carlson) tangents: smooth, and flat at local extremes, so no overshoot. */
function autoTangents(keys) {
  const n = keys.length;
  const m = new Array(n).fill(0);
  const delta = [];
  for (let i = 0; i < n - 1; i++) { const h = keys[i + 1].f - keys[i].f || 1e-6; delta.push((keys[i + 1].v - keys[i].v) / h); }
  for (let i = 1; i < n - 1; i++) {
    if (delta[i - 1] * delta[i] <= 0) m[i] = 0;
    else {
      const h0 = keys[i].f - keys[i - 1].f, h1 = keys[i + 1].f - keys[i].f;
      const w1 = 2 * h1 + h0, w2 = h1 + 2 * h0;
      m[i] = (w1 + w2) / (w1 / delta[i - 1] + w2 / delta[i]);
    }
  }
  // ends: flat (keys at the ends of a clip are usually holds/contacts)
  return m;
}

/** Sort and sanitise keys; caches tangents. */
export function prepareKeys(keys) {
  const ks = (keys || []).filter((k) => k && Number.isFinite(Number(k.f))).map((k) => ({ ...k, f: Number(k.f) })).sort((a, b) => a.f - b.f);
  const numeric = ks.every((k) => typeof k.v === 'number');
  if (numeric && ks.length > 1) { const m = autoTangents(ks); ks.forEach((k, i) => { k._m = m[i]; }); }
  return ks;
}

/** Value of prepared keys at frame f. */
export function evalKeys(ks, f) {
  if (!ks.length) return undefined;
  if (f <= ks[0].f) return ks[0].v;
  const last = ks[ks.length - 1];
  if (f >= last.f) return last.v;
  let i = 0;
  // binary search for the segment
  let lo = 0, hi = ks.length - 1;
  while (lo < hi - 1) { const mid = (lo + hi) >> 1; if (ks[mid].f <= f) lo = mid; else hi = mid; }
  i = lo;
  const a = ks[i], b = ks[i + 1];
  if (typeof a.v !== 'number' || typeof b.v !== 'number') return a.v;
  const h = b.f - a.f;
  const u = h ? (f - a.f) / h : 1;
  const interp = a.interp || (a.ease != null ? 'bezier' : 'auto');
  if (interp === 'step' || interp === 'hold') return a.v;
  if (interp === 'linear') return a.v + (b.v - a.v) * u;
  if (interp === 'bezier') {
    const e = easeOf(a.ease) || EASES.inOut;
    return a.v + (b.v - a.v) * cubicBezierY(e, u);
  }
  // auto: cubic Hermite with monotone tangents
  const m0 = (a._m ?? 0) * h, m1 = (b._m ?? 0) * h;
  const u2 = u * u, u3 = u2 * u;
  return (2 * u3 - 3 * u2 + 1) * a.v + (u3 - 2 * u2 + u) * m0 + (-2 * u3 + 3 * u2) * b.v + (u3 - u2) * m1;
}

// ---------------------------------------------------------------------------------------
// Modifiers (like Blender's F-curve modifiers). Time modifiers change f before evaluation,
// value modifiers change v after it.

function hash(n, seed) { let x = Math.sin(n * 127.1 + seed * 311.7) * 43758.5453; return x - Math.floor(x); }
/** Smooth 1D value noise in -1..1. */
export function noise1(x, seed = 0) {
  const i = Math.floor(x), t = x - i;
  const a = hash(i, seed) * 2 - 1, b = hash(i + 1, seed) * 2 - 1;
  const s = t * t * (3 - 2 * t);
  return a + (b - a) * s;
}

export function timeModifiers(mods, f, ctx = {}) {
  for (const m of mods || []) {
    if (m.type === 'stepped') { const st = Math.max(1, m.step || 2), off = m.offset || 0; f = Math.floor((f - off) / st) * st + off; }
    else if (m.type === 'delay') f -= m.frames || 0;
    else if (m.type === 'cycle' && ctx.keys && ctx.keys.length > 1) {
      const f0 = ctx.keys[0].f, f1 = ctx.keys[ctx.keys.length - 1].f, len = f1 - f0;
      if (len > 0 && (f < f0 || f > f1)) {
        const k = Math.floor((f - f0) / len);
        let local = f - f0 - k * len;
        if (m.mode === 'pingpong' && (k & 1)) local = len - local;
        f = f0 + local;
      }
    }
  }
  return f;
}

export function valueModifiers(mods, v, f, ctx = {}) {
  if (typeof v !== 'number') return v;
  const fps = ctx.fps || 24;
  for (const m of mods || []) {
    if (m.type === 'noise' || m.type === 'wiggle') {
      const freq = m.freq ?? 1; // cycles per second
      const x = (f / fps) * freq;
      let n = 0, amp = 1, norm = 0;
      for (let o = 0; o < (m.octaves || 1); o++) { n += noise1(x * (1 << o), (m.seed || 0) + o * 17) * amp; norm += amp; amp *= 0.5; }
      v += (n / norm) * (m.amp ?? 1);
    } else if (m.type === 'sine') {
      v += Math.sin(((f / fps) / (m.period || 1)) * 2 * Math.PI + (m.phase || 0) * 2 * Math.PI) * (m.amp ?? 1);
    } else if (m.type === 'scale') v = v * (m.factor ?? 1) + (m.offset || 0);
    else if (m.type === 'clamp') v = Math.max(m.min ?? -Infinity, Math.min(m.max ?? Infinity, v));
  }
  return v;
}

/** Evaluate one track ({ keys, modifiers }) at frame f. */
const prepared = new WeakMap(); // keys array -> prepared keys (replace the array to change keys)
export function evalTrack(track, f, ctx = {}) {
  const raw = track.keys || [];
  let ks = prepared.get(raw);
  if (!ks) { ks = prepareKeys(raw); prepared.set(raw, ks); }
  const tf = timeModifiers(track.modifiers, f, { ...ctx, keys: ks });
  let v = evalKeys(ks, tf);
  if (v === undefined) v = typeof track.base === 'number' ? track.base : 0;
  return valueModifiers(track.modifiers, v, f, ctx);
}

/** Forget cached tangents after keys were changed in place. */
export function invalidate(track) { if (track && track.keys) prepared.delete(track.keys); }
