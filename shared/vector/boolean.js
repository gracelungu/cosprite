// Boolean operations and curve fitting on contours, backed by paper.js (MIT) running headless.
import paper from 'paper/dist/paper-core.js';
import { parsePath, writePath } from './geom.js';

let scope = null;
function P() {
  if (!scope) {
    scope = new paper.PaperScope();
    scope.setup(new scope.Size(1, 1));
  }
  scope.activate();
  return scope;
}

function toItem(contours, fillRule = 'nonzero') {
  const ps = P();
  const item = new ps.CompoundPath({ pathData: writePath(contours.map((c) => ({ ...c, closed: true }))), insert: false });
  item.fillRule = fillRule;
  return item;
}

function fromItem(item) {
  if (!item) return [];
  const d = item.pathData || '';
  return parsePath(d);
}

/**
 * Combine shapes. `shapes` is a list of { contours, fillRule } in drawing order (bottom first).
 * union: all of them; subtract: the first minus the rest; intersect: common area of all;
 * exclude: areas covered an odd number of times.
 */
export function booleanContours(op, shapes) {
  const list = shapes.filter((s) => s.contours && s.contours.length);
  if (!list.length) return [];
  P();
  let acc = toItem(list[0].contours, list[0].fillRule);
  // Resolve self-overlaps of the first shape so later ops see a clean region.
  if (list.length === 1) return fromItem(acc.unite(acc, { insert: false }));
  for (let i = 1; i < list.length; i++) {
    const b = toItem(list[i].contours, list[i].fillRule);
    const opts = { insert: false };
    if (op === 'subtract') acc = acc.subtract(b, opts);
    else if (op === 'intersect') acc = acc.intersect(b, opts);
    else if (op === 'exclude') acc = acc.exclude(b, opts);
    else acc = acc.unite(b, opts);
  }
  return fromItem(acc);
}

/**
 * Fit smooth cubic curves through a polyline ([[x,y],...]). `tolerance` is the allowed error in
 * document units (Schneider's algorithm, via paper.js simplify).
 */
export function fitCurve(points, closed = false, tolerance = 2.5) {
  if (points.length < 3) return [{ closed, pts: points.map(([x, y]) => ({ x, y, ix: x, iy: y, ox: x, oy: y })) }];
  if (closed) {
    // paper's simplify can collapse a closed path to one segment: fit two open halves instead,
    // split at the point farthest from the start, and join them with smooth seams
    let far = 0, fd = -1;
    for (let i = 0; i < points.length; i++) { const d = Math.hypot(points[i][0] - points[0][0], points[i][1] - points[0][1]); if (d > fd) { fd = d; far = i; } }
    if (far < 2 || far > points.length - 2) return fitCurveOpenAsClosed(points, tolerance);
    const a = fitCurve(points.slice(0, far + 1), false, tolerance)[0].pts;
    const b = fitCurve(points.slice(far).concat([points[0]]), false, tolerance)[0].pts;
    const out = a.slice(0, -1);
    const join = { ...a[a.length - 1], ox: b[0].ox, oy: b[0].oy };
    out.push(join, ...b.slice(1, -1));
    out[0] = { ...out[0], ix: b[b.length - 1].ix, iy: b[b.length - 1].iy };
    return [{ closed: true, pts: out }];
  }
  return fitCurveOpenAsClosed(points, tolerance, false);
}

function fitCurveOpenAsClosed(points, tolerance, closed = true) {
  const ps = P();
  const path = new ps.Path({ segments: points, closed, insert: false });
  path.simplify(tolerance);
  return parsePath(path.pathData);
}

/** Smooth an existing contour's handles (Catmull-Rom style), keeping anchors. */
export function smoothContours(contours) {
  const ps = P();
  const item = new ps.CompoundPath({ pathData: writePath(contours), insert: false });
  item.smooth({ type: 'continuous' });
  return parsePath(item.pathData);
}
