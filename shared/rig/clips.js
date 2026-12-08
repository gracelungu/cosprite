// Clips, channels, layers and parameter drivers.
//
// A channel is a string target:
//   bone:<id>.<rotation|x|y|scaleX|scaleY>     offset from the setup pose
//   param:<id>                                  a rig parameter
//   shape:<node>.<shape>                        blend shape weight (0..1)
//   switch:<node>.active                        which drawing a switch shows (stepped)
//   node:<id>.<opacity|visible|x|y|rotation|scaleX|scaleY>
//   ik:<id>.<mix|bend>
// A clip is { id, name?, length, loop?, step?, tracks: [{ target, keys, modifiers? }] }.
import { evalTrack } from './curves.js';

export function parseTarget(t) {
  const m = /^(bone|param|shape|switch|node|ik):([^.]+)(?:\.(.+))?$/.exec(String(t || ''));
  if (!m) return null;
  return { kind: m[1], id: m[2], prop: m[3] || (m[1] === 'switch' ? 'active' : m[1] === 'param' ? null : 'rotation') };
}

const SCALE_PROPS = new Set(['scaleX', 'scaleY']);
/** The neutral value of a channel (what "no animation" means). */
export function neutralOf(target) {
  const t = parseTarget(target);
  if (!t) return 0;
  if (t.kind === 'bone' || t.kind === 'node') return SCALE_PROPS.has(t.prop) ? 1 : t.prop === 'opacity' || t.prop === 'visible' ? null : 0;
  return null; // params, shapes, switches, ik: no neutral offset, absent means "use default"
}

export function findClip(doc, ref) {
  return (doc.clips || []).find((c) => c.id === ref || c.name === ref) || null;
}

/** Frame inside a clip for a playhead f (loops, clip step). */
export function clipFrame(clip, f) {
  const len = clip.length || 1;
  let t = clip.loop ? ((f % len) + len) % len : Math.max(0, Math.min(len, f));
  if (clip.step && clip.step > 1) t = Math.floor(t / clip.step) * clip.step;
  return t;
}

/** Sample every track of a clip at frame f: { target: value }. */
export function sampleClip(clip, f, ctx = {}) {
  const t = clipFrame(clip, f);
  const out = {};
  for (const tr of clip.tracks || []) {
    if (!tr || !tr.target || tr.mute) continue;
    out[tr.target] = evalTrack(tr, t, ctx);
  }
  return out;
}

/**
 * Blend several layers. Each layer is { clip, time, weight?, mode?: 'override'|'add', mask? }.
 * `mask` limits a layer to some bones (by id) or channel prefixes.
 */
export function sampleLayers(doc, layers, ctx = {}) {
  const out = {};
  for (const L of layers) {
    const clip = typeof L.clip === 'string' ? findClip(doc, L.clip) : L.clip;
    if (!clip) continue;
    const w = L.weight ?? 1;
    if (w <= 0) continue;
    const vals = sampleClip(clip, L.time ?? 0, { ...ctx, fps: doc.fps });
    for (const [target, v] of Object.entries(vals)) {
      if (L.mask && !maskAllows(L.mask, target)) continue;
      const prev = out[target];
      if (typeof v !== 'number') { if (w >= 0.5 || prev === undefined) out[target] = v; continue; }
      const neutral = neutralOf(target) ?? 0;
      const base = typeof prev === 'number' ? prev : neutral;
      const t = parseTarget(target);
      const isScale = t && SCALE_PROPS.has(t.prop);
      if ((L.mode || 'override') === 'add') out[target] = isScale ? base * (1 + (v - 1) * w) : base + (v - neutral) * w;
      else out[target] = base + (v - base) * w;
    }
  }
  return out;
}

function maskAllows(mask, target) {
  const t = parseTarget(target);
  return mask.some((m) => m === target || (t && t.id === m) || target.startsWith(m));
}

// ---------------------------------------------------------------------------------------
// Parameters and drivers

/** Piecewise-linear (numbers) or nearest-step (strings) lookup in [[in, out], ...]. */
export function mapValue(map, x) {
  if (!map || !map.length) return undefined;
  const pts = map.slice().sort((a, b) => a[0] - b[0]);
  if (typeof pts[0][1] !== 'number') {
    // swaps: pick the entry whose input is closest
    let best = pts[0], bd = Infinity;
    for (const p of pts) { const d = Math.abs(p[0] - x); if (d < bd) { bd = d; best = p; } }
    return best[1];
  }
  if (x <= pts[0][0]) return pts[0][1];
  if (x >= pts[pts.length - 1][0]) return pts[pts.length - 1][1];
  for (let i = 0; i < pts.length - 1; i++) {
    const [x0, y0] = pts[i], [x1, y1] = pts[i + 1];
    if (x >= x0 && x <= x1) return x1 === x0 ? y1 : y0 + ((x - x0) / (x1 - x0)) * (y1 - y0);
  }
  return pts[pts.length - 1][1];
}

/**
 * Resolve parameters and apply their drivers onto the channel values.
 * Numeric driver outputs add to the channel (several params can drive one channel); string
 * outputs (swaps) replace it. Returns { channels, params }.
 */
export function applyDrivers(rig, channels) {
  const params = {};
  for (const p of (rig && rig.params) || []) {
    const v = channels['param:' + p.id];
    params[p.id] = Math.max(p.min ?? -Infinity, Math.min(p.max ?? Infinity, typeof v === 'number' ? v : p.default ?? 0));
  }
  const out = { ...channels };
  for (const p of (rig && rig.params) || []) {
    const x = params[p.id];
    for (const d of p.drive || []) {
      let y;
      if (d.map) y = mapValue(d.map, x);
      else y = x * (d.factor ?? 1) + (d.offset || 0);
      if (y === undefined) continue;
      if (typeof y !== 'number') {
        // a swap from a parameter left at its default must not hide the clip's own swap keys
        if (typeof channels['param:' + p.id] !== 'number' && out[d.target] !== undefined) continue;
        out[d.target] = y; continue;
      }
      const t = parseTarget(d.target);
      const isScale = t && SCALE_PROPS.has(t.prop);
      const prev = out[d.target];
      if (isScale) out[d.target] = (typeof prev === 'number' ? prev : 1) * y;
      else out[d.target] = (typeof prev === 'number' ? prev : 0) + y;
    }
  }
  return { channels: out, params };
}

/** Every channel a clip or rig can animate, for UIs and validation. */
export function listChannels(doc) {
  const out = [];
  const rig = doc.rig || {};
  for (const b of rig.bones || []) for (const p of ['rotation', 'x', 'y', 'scaleX', 'scaleY']) out.push(`bone:${b.id}.${p}`);
  for (const p of rig.params || []) out.push(`param:${p.id}`);
  for (const ik of rig.ik || []) out.push(`ik:${ik.id}.mix`, `ik:${ik.id}.bend`);
  const walk = (ns) => ns.forEach((n) => {
    if (n.type === 'switch') out.push(`switch:${n.id}.active`);
    if (n.shapes) for (const k of Object.keys(n.shapes)) out.push(`shape:${n.id}.${k}`);
    if (n.children) walk(n.children);
  });
  walk(doc.nodes || []);
  return out;
}
