// Geometry for cosprite vector documents: 2D affine matrices, SVG path parsing and writing,
// cubic Bézier contours, bounds, flattening and hit testing. Pure ESM, no DOM.
//
// A contour is { closed: boolean, pts: Point[] } where a Point is
//   { x, y, ix, iy, ox, oy }   (anchor, incoming handle, outgoing handle; all absolute).
// A handle equal to its anchor means "no handle" (a straight segment on that side).
// The segment from pts[i] to pts[i+1] is the cubic (x,y) (ox,oy) (ix',iy') (x',y').

// ---------------------------------------------------------------------------------------
// Matrices: [a, b, c, d, e, f] maps (x, y) to (a x + c y + e, b x + d y + f), like SVG/canvas.

export const IDENTITY = Object.freeze([1, 0, 0, 1, 0, 0]);
export const DEG = Math.PI / 180;

export function mul(m, n) {
  return [
    m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}
export function invert(m) {
  const det = m[0] * m[3] - m[1] * m[2];
  if (!det) return IDENTITY.slice();
  const id = 1 / det;
  return [m[3] * id, -m[1] * id, -m[2] * id, m[0] * id, (m[2] * m[5] - m[3] * m[4]) * id, (m[1] * m[4] - m[0] * m[5]) * id];
}
export function apply(m, x, y) { return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]; }
export function translate(x, y) { return [1, 0, 0, 1, x, y]; }
export function scale(sx, sy = sx) { return [sx, 0, 0, sy, 0, 0]; }
export function rotate(deg) { const r = deg * DEG, c = Math.cos(r), s = Math.sin(r); return [c, s, -s, c, 0, 0]; }
export function skewX(deg) { return [1, 0, Math.tan(deg * DEG), 1, 0, 0]; }
export function isIdentity(m) { return Math.abs(m[0] - 1) < 1e-9 && Math.abs(m[1]) < 1e-9 && Math.abs(m[2]) < 1e-9 && Math.abs(m[3] - 1) < 1e-9 && Math.abs(m[4]) < 1e-9 && Math.abs(m[5]) < 1e-9; }
/** Mean scale factor of a matrix (for stroke widths). */
export function meanScale(m) { return Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 0; }

/**
 * Node transform { x, y, rotation, scaleX, scaleY, skewX, ox, oy } to a matrix.
 * (ox, oy) is the pivot in local coordinates: the node rotates and scales about it, and (x, y)
 * moves it. With all defaults the matrix is the identity, so art drawn in place stays in place.
 */
export function trsMatrix(t) {
  if (!t) return IDENTITY.slice();
  const x = t.x || 0, y = t.y || 0, r = t.rotation || 0, sx = t.scaleX ?? 1, sy = t.scaleY ?? 1, k = t.skewX || 0, ox = t.ox || 0, oy = t.oy || 0;
  let m = translate(x + ox, y + oy);
  if (r) m = mul(m, rotate(r));
  if (k) m = mul(m, skewX(k));
  if (sx !== 1 || sy !== 1) m = mul(m, scale(sx, sy));
  return mul(m, translate(-ox, -oy));
}

/** Decompose a matrix into { x, y, rotation, scaleX, scaleY, skewX } (pivot at 0,0). */
export function decompose(m) {
  const [a, b, c, d, e, f] = m;
  const sx = Math.hypot(a, b);
  const rotation = Math.atan2(b, a) / DEG;
  const det = a * d - b * c;
  const sy = sx ? det / sx : 0;
  const skew = sx ? Math.atan2(a * c + b * d, sx * sx) / DEG : 0;
  return { x: e, y: f, rotation, scaleX: sx, scaleY: sy, skewX: skew };
}

// ---------------------------------------------------------------------------------------
// Number formatting

export function fmt(n) {
  if (!Number.isFinite(n)) return '0';
  const r = Math.round(n * 100) / 100;
  return (Object.is(r, -0) ? 0 : r).toString();
}

// ---------------------------------------------------------------------------------------
// SVG path data -> contours

const CMD = /([MmLlHhVvCcSsQqTtAaZz])|([-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)/g;

function tokenize(d) {
  const out = [];
  let m;
  CMD.lastIndex = 0;
  while ((m = CMD.exec(String(d || '')))) out.push(m[1] ? m[1] : Number(m[2]));
  return out;
}

const pt = (x, y) => ({ x, y, ix: x, iy: y, ox: x, oy: y });

/** Parse SVG path data into contours of cubic segments. Arcs and quadratics become cubics. */
export function parsePath(d) {
  const toks = tokenize(d);
  const contours = [];
  let cur = null, cx = 0, cy = 0, sx = 0, sy = 0, cmd = '', i = 0;
  let lastC = null, lastQ = null; // reflected control points for S and T
  const num = () => { const v = toks[i++]; return typeof v === 'number' ? v : 0; };
  const hasNum = () => typeof toks[i] === 'number';
  const start = (x, y) => { cur = { closed: false, pts: [pt(x, y)] }; contours.push(cur); sx = x; sy = y; };
  const ensure = () => { if (!cur) start(cx, cy); };
  const cubic = (x1, y1, x2, y2, x, y) => {
    ensure();
    const last = cur.pts[cur.pts.length - 1];
    last.ox = x1; last.oy = y1;
    const p = pt(x, y); p.ix = x2; p.iy = y2;
    cur.pts.push(p); cx = x; cy = y;
  };
  const line = (x, y) => { ensure(); cur.pts.push(pt(x, y)); cx = x; cy = y; };
  while (i < toks.length) {
    if (typeof toks[i] === 'string') cmd = toks[i++];
    else if (!cmd) { i++; continue; }
    const rel = cmd === cmd.toLowerCase() && cmd !== 'z' ? true : false;
    const C = cmd.toUpperCase();
    const ox = rel ? cx : 0, oy = rel ? cy : 0;
    if (C === 'Z') {
      if (cur) closeContour(cur);
      cx = sx; cy = sy; cur = null; lastC = lastQ = null;
      continue;
    }
    if (!hasNum()) { i++; continue; }
    if (C === 'M') {
      const x = num() + ox, y = num() + oy;
      start(x, y); cx = x; cy = y;
      cmd = rel ? 'l' : 'L'; // following pairs are implicit line-tos
      lastC = lastQ = null;
      continue;
    }
    if (C === 'L') { line(num() + ox, num() + oy); lastC = lastQ = null; }
    else if (C === 'H') { line(num() + (rel ? cx : 0), cy); lastC = lastQ = null; }
    else if (C === 'V') { line(cx, num() + (rel ? cy : 0)); lastC = lastQ = null; }
    else if (C === 'C') {
      const x1 = num() + ox, y1 = num() + oy, x2 = num() + ox, y2 = num() + oy, x = num() + ox, y = num() + oy;
      cubic(x1, y1, x2, y2, x, y); lastC = [x2, y2]; lastQ = null;
    } else if (C === 'S') {
      const x1 = lastC ? 2 * cx - lastC[0] : cx, y1 = lastC ? 2 * cy - lastC[1] : cy;
      const x2 = num() + ox, y2 = num() + oy, x = num() + ox, y = num() + oy;
      cubic(x1, y1, x2, y2, x, y); lastC = [x2, y2]; lastQ = null;
    } else if (C === 'Q') {
      const qx = num() + ox, qy = num() + oy, x = num() + ox, y = num() + oy;
      cubic(cx + (2 / 3) * (qx - cx), cy + (2 / 3) * (qy - cy), x + (2 / 3) * (qx - x), y + (2 / 3) * (qy - y), x, y);
      lastQ = [qx, qy]; lastC = null;
    } else if (C === 'T') {
      const qx = lastQ ? 2 * cx - lastQ[0] : cx, qy = lastQ ? 2 * cy - lastQ[1] : cy;
      const x = num() + ox, y = num() + oy;
      cubic(cx + (2 / 3) * (qx - cx), cy + (2 / 3) * (qy - cy), x + (2 / 3) * (qx - x), y + (2 / 3) * (qy - y), x, y);
      lastQ = [qx, qy]; lastC = null;
    } else if (C === 'A') {
      const rx = num(), ry = num(), rot = num(), large = num(), sweep = num(), x = num() + ox, y = num() + oy;
      for (const c of arcToCubics(cx, cy, rx, ry, rot, !!large, !!sweep, x, y)) cubic(...c);
      lastC = lastQ = null;
    } else i++;
  }
  return contours.filter((c) => c.pts.length > 0);
}

/** Close a contour; drop a duplicated end point that lands on the start (moving its in-handle). */
function closeContour(c) {
  c.closed = true;
  if (c.pts.length > 1) {
    const a = c.pts[0], b = c.pts[c.pts.length - 1];
    if (Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.y - b.y) < 1e-6) { a.ix = b.ix; a.iy = b.iy; c.pts.pop(); }
  }
}

function arcToCubics(x1, y1, rx, ry, angle, large, sweep, x2, y2) {
  if (rx === 0 || ry === 0 || (x1 === x2 && y1 === y2)) return [[x1, y1, x2, y2, x2, y2]];
  const phi = angle * DEG, cos = Math.cos(phi), sin = Math.sin(phi);
  const dx = (x1 - x2) / 2, dy = (y1 - y2) / 2;
  const x1p = cos * dx + sin * dy, y1p = -sin * dx + cos * dy;
  rx = Math.abs(rx); ry = Math.abs(ry);
  const lam = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lam > 1) { const s = Math.sqrt(lam); rx *= s; ry *= s; }
  const num = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
  const den = rx * rx * y1p * y1p + ry * ry * x1p * x1p;
  let co = Math.sqrt(Math.max(0, num / den));
  if (large === sweep) co = -co;
  const cxp = co * ((rx * y1p) / ry), cyp = co * (-(ry * x1p) / rx);
  const cx = cos * cxp - sin * cyp + (x1 + x2) / 2, cy = sin * cxp + cos * cyp + (y1 + y2) / 2;
  const ang = (ux, uy, vx, vy) => { const a = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy); return a; };
  const t1 = ang(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
  let dt = ang((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
  if (!sweep && dt > 0) dt -= 2 * Math.PI; else if (sweep && dt < 0) dt += 2 * Math.PI;
  const n = Math.max(1, Math.ceil(Math.abs(dt) / (Math.PI / 2)));
  const step = dt / n, k = (4 / 3) * Math.tan(step / 4);
  const out = [];
  let t = t1;
  const P = (t) => [cx + rx * Math.cos(t) * cos - ry * Math.sin(t) * sin, cy + rx * Math.cos(t) * sin + ry * Math.sin(t) * cos];
  const D = (t) => [-rx * Math.sin(t) * cos - ry * Math.cos(t) * sin, -rx * Math.sin(t) * sin + ry * Math.cos(t) * cos];
  for (let s = 0; s < n; s++) {
    const a = P(t), b = P(t + step), da = D(t), db = D(t + step);
    out.push([a[0] + k * da[0], a[1] + k * da[1], b[0] - k * db[0], b[1] - k * db[1], s === n - 1 ? x2 : b[0], s === n - 1 ? y2 : b[1]]);
    t += step;
  }
  return out;
}

// ---------------------------------------------------------------------------------------
// Contours -> SVG path data

const isLineSeg = (a, b) => a.ox === a.x && a.oy === a.y && b.ix === b.x && b.iy === b.y;

/** Write contours as absolute M/L/C/Z path data. */
export function writePath(contours) {
  const parts = [];
  for (const c of contours) {
    if (!c.pts.length) continue;
    const p0 = c.pts[0];
    parts.push('M' + fmt(p0.x) + ' ' + fmt(p0.y));
    const n = c.pts.length;
    const segs = c.closed ? n : n - 1;
    for (let i = 0; i < segs; i++) {
      const a = c.pts[i], b = c.pts[(i + 1) % n];
      if (c.closed && i === n - 1 && isLineSeg(a, b)) break; // Z draws the closing line
      if (isLineSeg(a, b)) parts.push('L' + fmt(b.x) + ' ' + fmt(b.y));
      else parts.push('C' + fmt(a.ox) + ' ' + fmt(a.oy) + ' ' + fmt(b.ix) + ' ' + fmt(b.iy) + ' ' + fmt(b.x) + ' ' + fmt(b.y));
    }
    if (c.closed) parts.push('Z');
  }
  return parts.join('');
}

/** Normalise any SVG path data to the canonical absolute M/L/C/Z form. */
export const normalizePath = (d) => writePath(parsePath(d));

export function cloneContours(cs) { return cs.map((c) => ({ closed: c.closed, pts: c.pts.map((p) => ({ ...p })) })); }

/** Number of anchors (the indexing used by skin weights and blend shapes). */
export function anchorCount(cs) { let n = 0; for (const c of cs) n += c.pts.length; return n; }

/** Same command structure (contour count, closed flags, anchor counts)? Needed for blend shapes. */
export function sameStructure(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i].pts.length !== b[i].pts.length || a[i].closed !== b[i].closed) return false;
  return true;
}

export function transformContours(cs, m) {
  if (isIdentity(m)) return cloneContours(cs);
  return cs.map((c) => ({
    closed: c.closed,
    pts: c.pts.map((p) => {
      const [x, y] = apply(m, p.x, p.y), [ix, iy] = apply(m, p.ix, p.iy), [ox, oy] = apply(m, p.ox, p.oy);
      return { x, y, ix, iy, ox, oy };
    }),
  }));
}

// ---------------------------------------------------------------------------------------
// Primitive shapes as contours

const KAPPA = 0.5522847498307936;

export function rectContours(x, y, w, h, rx = 0) {
  rx = Math.max(0, Math.min(rx || 0, Math.abs(w) / 2, Math.abs(h) / 2));
  if (!rx) return [{ closed: true, pts: [pt(x, y), pt(x + w, y), pt(x + w, y + h), pt(x, y + h)] }];
  const k = rx * KAPPA, r = rx;
  const P = (ax, ay, ix, iy, ox, oy) => ({ x: ax, y: ay, ix, iy, ox, oy });
  return [{ closed: true, pts: [
    P(x + r, y, x + r - k, y, x + r, y), P(x + w - r, y, x + w - r, y, x + w - r + k, y),
    P(x + w, y + r, x + w, y + r - k, x + w, y + r), P(x + w, y + h - r, x + w, y + h - r, x + w, y + h - r + k),
    P(x + w - r, y + h, x + w - r + k, y + h, x + w - r, y + h), P(x + r, y + h, x + r, y + h, x + r - k, y + h),
    P(x, y + h - r, x, y + h - r + k, x, y + h - r), P(x, y + r, x, y + r, x, y + r - k),
  ] }];
}

export function ellipseContours(cx, cy, rx, ry) {
  const kx = rx * KAPPA, ky = ry * KAPPA;
  const P = (x, y, ix, iy, ox, oy) => ({ x, y, ix, iy, ox, oy });
  return [{ closed: true, pts: [
    P(cx + rx, cy, cx + rx, cy - ky, cx + rx, cy + ky),
    P(cx, cy + ry, cx + kx, cy + ry, cx - kx, cy + ry),
    P(cx - rx, cy, cx - rx, cy + ky, cx - rx, cy - ky),
    P(cx, cy - ry, cx - kx, cy - ry, cx + kx, cy - ry),
  ] }];
}

export function starContours(cx, cy, r1, r2, points = 5, rotation = 0) {
  const n = Math.max(3, points | 0);
  const pts = [];
  const poly = r2 == null || Math.abs(r1 - r2) < 1e-9;
  const count = poly ? n : n * 2;
  for (let i = 0; i < count; i++) {
    const a = (rotation - 90) * DEG + (i * 2 * Math.PI) / count;
    const r = poly || i % 2 === 0 ? r1 : r2;
    pts.push(pt(cx + Math.cos(a) * r, cy + Math.sin(a) * r));
  }
  return [{ closed: true, pts }];
}

// ---------------------------------------------------------------------------------------
// Evaluation, bounds, flattening

export function cubicAt(p0, p1, p2, p3, t) {
  const u = 1 - t;
  return u * u * u * p0 + 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t * p3;
}

function cubicExtrema(p0, p1, p2, p3) {
  // derivative coefficients
  const a = -p0 + 3 * p1 - 3 * p2 + p3, b = 2 * (p0 - 2 * p1 + p2), c = p1 - p0;
  const ts = [];
  if (Math.abs(a) < 1e-12) { if (Math.abs(b) > 1e-12) ts.push(-c / b); }
  else {
    const disc = b * b - 4 * a * c;
    if (disc >= 0) { const s = Math.sqrt(disc); ts.push((-b + s) / (2 * a), (-b - s) / (2 * a)); }
  }
  return ts.filter((t) => t > 0 && t < 1);
}

export function segments(c) {
  const out = [];
  const n = c.pts.length;
  const segs = c.closed ? n : n - 1;
  for (let i = 0; i < segs; i++) { const a = c.pts[i], b = c.pts[(i + 1) % n]; out.push([a.x, a.y, a.ox, a.oy, b.ix, b.iy, b.x, b.y]); }
  return out;
}

export function bounds(cs) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const add = (x, y) => { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; };
  for (const c of cs) {
    for (const p of c.pts) add(p.x, p.y);
    for (const s of segments(c)) {
      for (const t of cubicExtrema(s[0], s[2], s[4], s[6])) add(cubicAt(s[0], s[2], s[4], s[6], t), cubicAt(s[1], s[3], s[5], s[7], t));
      for (const t of cubicExtrema(s[1], s[3], s[5], s[7])) add(cubicAt(s[0], s[2], s[4], s[6], t), cubicAt(s[1], s[3], s[5], s[7], t));
    }
  }
  if (x0 === Infinity) return null;
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

export function unionBounds(a, b) {
  if (!a) return b; if (!b) return a;
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}

/** Flatten contours to polylines ([[x,y],...] per contour) with `tol` max deviation (approx). */
export function flatten(cs, tol = 0.5) {
  return cs.map((c) => {
    const out = [];
    if (!c.pts.length) return { closed: c.closed, pts: out };
    out.push([c.pts[0].x, c.pts[0].y]);
    for (const s of segments(c)) {
      const len = Math.hypot(s[2] - s[0], s[3] - s[1]) + Math.hypot(s[4] - s[2], s[5] - s[3]) + Math.hypot(s[6] - s[4], s[7] - s[5]);
      const straight = s[0] === s[2] && s[1] === s[3] && s[4] === s[6] && s[5] === s[7];
      const n = straight ? 1 : Math.max(2, Math.min(64, Math.ceil(Math.sqrt(len / Math.max(0.05, tol)))));
      for (let k = 1; k <= n; k++) { const t = k / n; out.push([cubicAt(s[0], s[2], s[4], s[6], t), cubicAt(s[1], s[3], s[5], s[7], t)]); }
    }
    return { closed: c.closed, pts: out };
  });
}

/** Point-in-fill test for contours. */
export function containsPoint(cs, x, y, fillRule = 'nonzero') {
  let wind = 0, cross = 0;
  for (const poly of flatten(cs, 0.75)) {
    const p = poly.pts, n = p.length;
    if (n < 3) continue;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const [xi, yi] = p[i], [xj, yj] = p[j];
      if ((yi > y) !== (yj > y)) {
        const xa = ((xj - xi) * (y - yi)) / (yj - yi) + xi;
        if (x < xa) { cross++; wind += yj < yi ? 1 : -1; }
      }
    }
  }
  return fillRule === 'evenodd' ? (cross & 1) === 1 : wind !== 0;
}

/** Shortest distance from a point to the outline of contours. */
export function distanceToOutline(cs, x, y) {
  let best = Infinity;
  for (const poly of flatten(cs, 0.5)) {
    const p = poly.pts;
    const n = p.length;
    const segs = poly.closed ? n : n - 1;
    for (let i = 0; i < segs; i++) {
      const [ax, ay] = p[i], [bx, by] = p[(i + 1) % n];
      const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
      const t = l2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2)) : 0;
      const d = Math.hypot(ax + t * dx - x, ay + t * dy - y);
      if (d < best) best = d;
    }
  }
  return best;
}

/** Split the segment after anchor `i` of contour `c` at parameter t (de Casteljau); returns the new anchor index. */
export function splitSegment(c, i, t) {
  const n = c.pts.length;
  const a = c.pts[i], b = c.pts[(i + 1) % n];
  const lerp = (p, q) => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
  const P0 = [a.x, a.y], P1 = [a.ox, a.oy], P2 = [b.ix, b.iy], P3 = [b.x, b.y];
  const A = lerp(P0, P1), B = lerp(P1, P2), C = lerp(P2, P3), D = lerp(A, B), E = lerp(B, C), F = lerp(D, E);
  const straight = isLineSeg(a, b);
  a.ox = straight ? a.x : A[0]; a.oy = straight ? a.y : A[1];
  b.ix = straight ? b.x : C[0]; b.iy = straight ? b.y : C[1];
  const np = straight ? pt(F[0], F[1]) : { x: F[0], y: F[1], ix: D[0], iy: D[1], ox: E[0], oy: E[1] };
  c.pts.splice(i + 1, 0, np);
  return i + 1;
}

/** Nearest point on the contours: { contour, seg, t, x, y, dist }. */
export function nearestOnPath(cs, x, y) {
  let best = null;
  cs.forEach((c, ci) => {
    segments(c).forEach((s, si) => {
      const N = 48;
      for (let k = 0; k <= N; k++) {
        const t = k / N;
        const px = cubicAt(s[0], s[2], s[4], s[6], t), py = cubicAt(s[1], s[3], s[5], s[7], t);
        const d = Math.hypot(px - x, py - y);
        if (!best || d < best.dist) best = { contour: ci, seg: si, t, x: px, y: py, dist: d };
      }
    });
  });
  return best;
}
