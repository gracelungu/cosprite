// The cosprite vector document (`*.vector.json`, format `cosprite/vector@1`).
//
// A document is { format, width, height, background, fps, nodes, rig?, clips?, meta }.
// `nodes` are the top-level layers, drawn bottom (first) to top (last). Node types:
//   group   { children }
//   path    { d, fillRule }                 d = SVG path data
//   rect    { x, y, w, h, rx }
//   ellipse { cx, cy, rx, ry }
//   star    { cx, cy, r1, r2, points }
//   boolean { op: union|subtract|intersect|exclude, children }   live boolean group
//   switch  { children, active }            shows one child (drawing substitution)
//   image   { href, x, y, w, h }
// Every node may carry: id, name, visible, locked, opacity, blend, transform, fill, stroke,
// bone (rigid attachment), skin { bones, weights }, shapes { name: d } (blend shapes on paths).
import { parsePath, writePath, rectContours, ellipseContours, starContours, trsMatrix, mul, IDENTITY, bounds, transformContours, unionBounds } from './geom.js';

export const VECTOR_FORMAT = 'cosprite/vector@1';
export const NODE_TYPES = ['group', 'path', 'rect', 'ellipse', 'star', 'boolean', 'switch', 'image'];
export const CONTAINER_TYPES = ['group', 'boolean', 'switch'];
export const BOOLEAN_OPS = ['union', 'subtract', 'intersect', 'exclude'];

let counter = 0;
export function vid(prefix = 'n') {
  counter = (counter + 1) % 1e6;
  return prefix + '_' + Date.now().toString(36).slice(-4) + Math.random().toString(36).slice(2, 5) + counter.toString(36);
}

/** Normalise a paint: string shorthand -> solid, `none`/null -> null. */
export function normPaint(p) {
  if (p == null || p === 'none' || p === false) return null;
  if (typeof p === 'string') return { type: 'solid', color: p };
  if (!p.type) return p.color ? { type: 'solid', color: p.color } : null;
  if (p.type === 'linear' || p.type === 'radial') return { ...p, stops: (p.stops || []).map((s) => Array.isArray(s) ? [Number(s[0]) || 0, String(s[1])] : [Number(s.offset) || 0, String(s.color)]) };
  return { ...p };
}

export function normStroke(s) {
  if (s == null || s === 'none' || s === false) return null;
  if (typeof s === 'string') return { paint: { type: 'solid', color: s }, width: 1, cap: 'round', join: 'round' };
  const paint = normPaint(s.paint ?? s.color ?? s.fill);
  if (!paint) return null;
  return { paint, width: s.width == null ? 1 : Number(s.width), cap: s.cap || 'round', join: s.join || 'round', ...(s.dash && s.dash.length ? { dash: s.dash.map(Number) } : {}), ...(s.miter ? { miter: Number(s.miter) } : {}) };
}

/** Fill in defaults and normalise one node (recursively). Returns a new object. */
export function normNode(n, seen = new Set()) {
  if (!n || typeof n !== 'object') throw new Error('node must be an object');
  const type = NODE_TYPES.includes(n.type) ? n.type : n.children ? 'group' : n.d != null ? 'path' : null;
  if (!type) throw new Error(`unknown node type "${n.type}"`);
  let id = String(n.id || vid(type));
  while (seen.has(id)) id = id + '_' + Math.random().toString(36).slice(2, 5);
  seen.add(id);
  const out = { ...n, id, type };
  if (out.visible === undefined) out.visible = true;
  if (out.opacity === undefined) out.opacity = 1;
  if (out.fill !== undefined) out.fill = normPaint(out.fill);
  if (out.stroke !== undefined) out.stroke = normStroke(out.stroke);
  if (CONTAINER_TYPES.includes(type)) out.children = (n.children || []).map((c) => normNode(c, seen));
  if (type === 'boolean' && !BOOLEAN_OPS.includes(out.op)) out.op = 'union';
  if (type === 'path') out.d = String(n.d || '');
  return out;
}

export function createVector(width = 1080, height = 1080, opts = {}) {
  return { format: VECTOR_FORMAT, width, height, background: opts.background ?? null, fps: opts.fps || 24, nodes: [], meta: {} };
}

/** Parse a .vector.json object or string into a normalised document. */
export function parseVector(input) {
  const j = typeof input === 'string' ? JSON.parse(input) : input;
  const width = Number(j.width) || 0, height = Number(j.height) || 0;
  if (!width || !height) throw new Error('vector document needs width and height');
  const seen = new Set();
  const doc = {
    format: VECTOR_FORMAT,
    width, height,
    background: j.background ?? null,
    fps: Number(j.fps) || 24,
    nodes: (j.nodes || []).map((n) => normNode(n, seen)),
    meta: j.meta || {},
  };
  if (j.rig) doc.rig = j.rig;
  if (j.clips) doc.clips = j.clips;
  if (j.timeline) doc.timeline = j.timeline;
  return doc;
}

/** Serialise to pretty JSON. Paths keep their `d` strings, one key per line stays diff-friendly. */
export function stringifyVector(doc) {
  const out = { format: VECTOR_FORMAT, width: doc.width, height: doc.height, background: doc.background ?? null, fps: doc.fps || 24, nodes: doc.nodes };
  if (doc.rig) out.rig = doc.rig;
  if (doc.clips) out.clips = doc.clips;
  if (doc.timeline) out.timeline = doc.timeline;
  if (doc.meta && Object.keys(doc.meta).length) out.meta = doc.meta;
  return JSON.stringify(out, (k, v) => (v === undefined ? undefined : v), 2) + '\n';
}

// ---------------------------------------------------------------------------------------
// Tree helpers

/** Visit every node depth-first. cb(node, parent, index, depth). Return false to skip children. */
export function walk(nodes, cb, parent = null, depth = 0) {
  nodes.forEach((n, i) => {
    if (cb(n, parent, i, depth) === false) return;
    if (n.children) walk(n.children, cb, n, depth + 1);
  });
}

export function findNode(doc, id) {
  let found = null;
  walk(doc.nodes, (n) => { if (!found && (n.id === id)) found = n; return !found; });
  return found;
}

/** Find by id, or by name when no id matches. */
export function findNodeRef(doc, ref) {
  return findNode(doc, ref) || (() => { let f = null; walk(doc.nodes, (n) => { if (!f && n.name === ref) f = n; return !f; }); return f; })();
}

/** Path from root to node: [ancestors..., node]. */
export function nodePath(doc, id) {
  const stack = [];
  const go = (list) => {
    for (const n of list) {
      stack.push(n);
      if (n.id === id) return true;
      if (n.children && go(n.children)) return true;
      stack.pop();
    }
    return false;
  };
  return go(doc.nodes) ? stack : null;
}

export function parentOf(doc, id) {
  const p = nodePath(doc, id);
  return p && p.length > 1 ? p[p.length - 2] : null;
}

/** The array that holds the node and its index there. */
export function containerOf(doc, id) {
  const parent = parentOf(doc, id);
  const list = parent ? parent.children : doc.nodes;
  return { list, index: list.findIndex((n) => n.id === id), parent };
}

/** Deep copy of a document (JSON-safe). */
export const cloneVector = (doc) => JSON.parse(JSON.stringify(doc));

/** Copy a node subtree giving every node a fresh id. */
export function cloneWithNewIds(node) {
  const c = JSON.parse(JSON.stringify(node));
  walk([c], (n) => { n.id = vid(n.type); });
  return c;
}

export function localMatrix(n) { return n.transform ? trsMatrix(n.transform) : IDENTITY.slice(); }

/** Matrix from a node's local space to document space (rest pose, no rig). */
export function worldMatrix(doc, id) {
  const p = nodePath(doc, id);
  if (!p) return IDENTITY.slice();
  let m = IDENTITY.slice();
  for (const n of p) m = mul(m, localMatrix(n));
  return m;
}

/** Geometry of a shape node as contours in its own space (no transform). */
export function nodeContours(n) {
  switch (n.type) {
    case 'path': return parsePath(n.d);
    case 'rect': return rectContours(n.x || 0, n.y || 0, n.w || 0, n.h || 0, n.rx || 0);
    case 'ellipse': return ellipseContours(n.cx || 0, n.cy || 0, n.rx || 0, n.ry ?? n.rx ?? 0);
    case 'star': return starContours(n.cx || 0, n.cy || 0, n.r1 || 0, n.r2 ?? n.r1 ?? 0, n.points || 5, n.rotation || 0);
    default: return [];
  }
}

export const isShape = (n) => ['path', 'rect', 'ellipse', 'star'].includes(n.type);

/** Bounds of a node in its parent's space (includes its own transform), or null. */
export function nodeBounds(n, m = IDENTITY) {
  const mm = mul(m, localMatrix(n));
  if (isShape(n)) {
    const b = bounds(transformContours(nodeContours(n), mm));
    if (b && n.stroke && n.stroke.width) { const s = n.stroke.width / 2; return { x: b.x - s, y: b.y - s, w: b.w + 2 * s, h: b.h + 2 * s }; }
    return b;
  }
  if (n.type === 'image') return bounds(transformContours(rectContours(n.x || 0, n.y || 0, n.w || 0, n.h || 0), mm));
  if (n.children) {
    let b = null;
    const kids = n.type === 'switch' ? n.children.filter((c) => isActiveChild(n, c)) : n.children;
    for (const c of kids) if (c.visible !== false) b = unionBounds(b, nodeBounds(c, mm));
    return b;
  }
  return null;
}

export function isActiveChild(sw, child, active = sw.active) {
  if (active == null) return sw.children[0] === child;
  return child.id === active || child.name === active;
}

export function docBounds(doc) {
  let b = null;
  for (const n of doc.nodes) if (n.visible !== false) b = unionBounds(b, nodeBounds(n));
  return b;
}

/** Convert a shape node to a path node in place (keeps id, paint, transform). */
export function toPathNode(n) {
  if (n.type === 'path') return n;
  const d = writePath(nodeContours(n));
  const { x, y, w, h, rx, cx, cy, ry, r1, r2, points, ...rest } = n;
  return { ...rest, type: 'path', d };
}

/** Light validation; returns a list of problems (empty when fine). */
export function validateVector(doc) {
  const problems = [];
  const ids = new Set();
  walk(doc.nodes, (n) => {
    if (ids.has(n.id)) problems.push(`duplicate node id "${n.id}"`);
    ids.add(n.id);
    if (n.type === 'path') {
      const cs = parsePath(n.d);
      if (!cs.length) problems.push(`path "${n.id}" has no geometry`);
      if (n.shapes) for (const [k, d] of Object.entries(n.shapes)) {
        const t = parsePath(d);
        const same = t.length === cs.length && t.every((c, i) => c.pts.length === cs[i].pts.length);
        if (!same) problems.push(`blend shape "${k}" on "${n.id}" does not match the path's points (${cs.map((c) => c.pts.length).join('+')} anchors expected)`);
      }
      if (n.skin && n.skin.weights) {
        const count = cs.reduce((s, c) => s + c.pts.length, 0);
        if (n.skin.weights.length !== count) problems.push(`skin on "${n.id}" has ${n.skin.weights.length} weight rows for ${count} anchors`);
      }
    }
    if (n.type === 'switch' && n.active != null && !n.children.some((c) => isActiveChild(n, c))) problems.push(`switch "${n.id}" active "${n.active}" matches no child`);
  });
  return problems;
}
