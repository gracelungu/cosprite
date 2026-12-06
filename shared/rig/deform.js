// Deformation: rigid binding, skinning (linear blend of bone matrices per anchor), blend shapes
// and automatic weights.
import { parsePath, writePath, transformContours, mul, invert, apply, IDENTITY } from '../vector/geom.js';

/** Deformation matrix of each bone: posedWorld × setupWorld⁻¹ (identity at the setup pose). */
export function deformMatrices(setupWorld, posedWorld) {
  const D = {};
  for (const id of Object.keys(posedWorld)) D[id] = mul(posedWorld[id], invert(setupWorld[id] || IDENTITY));
  return D;
}

/** Blend shapes: base contours + Σ weight × (target − base), point by point (anchors and handles). */
export function blendShapes(baseContours, shapes, weights) {
  const active = Object.entries(weights || {}).filter(([k, w]) => w && shapes && shapes[k]);
  if (!active.length) return baseContours;
  const out = baseContours.map((c) => ({ closed: c.closed, pts: c.pts.map((p) => ({ ...p })) }));
  for (const [name, w] of active) {
    const target = parsePath(shapes[name]);
    if (target.length !== out.length) continue;
    out.forEach((c, ci) => {
      const tc = target[ci], bc = baseContours[ci];
      if (!tc || tc.pts.length !== c.pts.length) return;
      c.pts.forEach((p, pi) => {
        const t = tc.pts[pi], b = bc.pts[pi];
        p.x += (t.x - b.x) * w; p.y += (t.y - b.y) * w;
        p.ix += (t.ix - b.ix) * w; p.iy += (t.iy - b.iy) * w;
        p.ox += (t.ox - b.ox) * w; p.oy += (t.oy - b.oy) * w;
      });
    });
  }
  return out;
}

/**
 * Skin contours (already in document space at the setup pose). `skin` is { bones, weights } with
 * one weight row per anchor. Handles move with their anchor's blended matrix.
 */
export function skinContours(docContours, skin, D) {
  const bones = skin.bones || [];
  const rows = skin.weights || [];
  let k = 0;
  return docContours.map((c) => ({
    closed: c.closed,
    pts: c.pts.map((p) => {
      const row = rows[k++] || [];
      const m = [0, 0, 0, 0, 0, 0];
      let total = 0;
      bones.forEach((b, i) => {
        const w = row[i] || 0;
        if (!w || !D[b]) return;
        total += w;
        for (let j = 0; j < 6; j++) m[j] += D[b][j] * w;
      });
      if (total < 1e-6) return { ...p };
      if (Math.abs(total - 1) > 1e-6) for (let j = 0; j < 6; j++) m[j] /= total;
      const [x, y] = apply(m, p.x, p.y), [ix, iy] = apply(m, p.ix, p.iy), [ox, oy] = apply(m, p.ox, p.oy);
      return { x, y, ix, iy, ox, oy };
    }),
  }));
}

function segDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2)) : 0;
  return { d: Math.hypot(ax + t * dx - px, ay + t * dy - py), t };
}

/**
 * Automatic weights for a path, from distance to each bone segment (setup pose).
 * opts: bones (ids to consider), power (falloff sharpness, default 4), maxInfluences (default 3),
 * smooth (neighbour smoothing passes along the outline, default 2), bias: { [bone]: multiplier }.
 */
export function autoWeights(docContours, bones, setupWorld, opts = {}) {
  const power = opts.power ?? 4;
  const maxInf = opts.maxInfluences ?? 3;
  const segs = bones.map((b) => {
    const m = setupWorld[b.id];
    const [ax, ay] = apply(m, 0, 0), [bx, by] = apply(m, Math.max(1e-3, b.length || 0), 0);
    return { id: b.id, ax, ay, bx, by };
  });
  const rows = [];
  for (const c of docContours) for (const p of c.pts) {
    let ws = segs.map((s) => { const { d } = segDist(p.x, p.y, s.ax, s.ay, s.bx, s.by); return (opts.bias?.[s.id] ?? 1) / Math.pow(Math.max(d, 0.5), power); });
    // keep the strongest influences
    const order = ws.map((w, i) => [w, i]).sort((a, b) => b[0] - a[0]);
    const keep = new Set(order.slice(0, maxInf).map((x) => x[1]));
    ws = ws.map((w, i) => (keep.has(i) ? w : 0));
    const sum = ws.reduce((s, w) => s + w, 0) || 1;
    rows.push(ws.map((w) => w / sum));
  }
  // smooth along each contour so neighbouring anchors blend gently
  for (let pass = 0; pass < (opts.smooth ?? 2); pass++) {
    let k = 0;
    for (const c of docContours) {
      const n = c.pts.length, start = k;
      const copy = rows.slice(start, start + n).map((r) => r.slice());
      for (let i = 0; i < n; i++) {
        const prev = copy[(i - 1 + n) % n], next = copy[(i + 1) % n];
        if (!c.closed && (i === 0 || i === n - 1)) continue;
        rows[start + i] = copy[i].map((w, j) => 0.5 * w + 0.25 * prev[j] + 0.25 * next[j]);
      }
      k += n;
    }
  }
  return { bones: bones.map((b) => b.id), weights: rows.map((r) => r.map((w) => Math.round(w * 1000) / 1000)) };
}

/** Geometry of a path node in document space at the setup pose. */
export function setupDocContours(node, worldMatrix) {
  return transformContours(parsePath(node.d), worldMatrix);
}

export { writePath };
