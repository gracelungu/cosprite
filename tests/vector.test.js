import { describe, it, expect } from 'vitest';
import { parsePath, writePath, bounds, containsPoint, trsMatrix, decompose, mul, apply, splitSegment, nearestOnPath, anchorCount } from '../shared/vector/geom.js';
import { parseVector, stringifyVector, createVector, findNode, worldMatrix, nodeBounds, validateVector, toPathNode, cloneWithNewIds } from '../shared/vector/model.js';
import { toSVG, fromSVG } from '../shared/vector/svg.js';
import { booleanContours, fitCurve } from '../shared/vector/boolean.js';
import { traceImage } from '../shared/vector/trace.js';

const near = (a, b, eps = 0.01) => Math.abs(a - b) < eps;

describe('vector geometry', () => {
  it('parses every SVG path command into absolute cubic contours', () => {
    const cs = parsePath('M10 10 h20 v20 H10 z m40 0 l10 0 q5 5 10 0 t10 0 c 1 1 2 2 3 3 s 4 4 5 5 a5 5 0 0 1 10 0');
    expect(cs.length).toBe(2);
    expect(cs[0].closed).toBe(true);
    expect(cs[0].pts.map((p) => [p.x, p.y])).toEqual([[10, 10], [30, 10], [30, 30], [10, 30]]);
    expect(cs[1].pts[0]).toMatchObject({ x: 50, y: 10 });
    // round trip through writePath keeps the geometry
    const again = parsePath(writePath(cs));
    expect(anchorCount(again)).toBe(anchorCount(cs));
  });
  it('measures bounds including curve extrema', () => {
    const b = bounds(parsePath('M0 0C0 -40 100 -40 100 0'));
    expect(near(b.y, -30, 0.5)).toBe(true);
    expect(b.w).toBe(100);
  });
  it('tests containment with nonzero and even-odd rules', () => {
    const ring = parsePath('M0 0H100V100H0Z M25 25H75V75H25Z');
    expect(containsPoint(ring, 50, 50, 'evenodd')).toBe(false);
    expect(containsPoint(ring, 10, 10, 'evenodd')).toBe(true);
    expect(containsPoint(ring, 50, 50, 'nonzero')).toBe(true);
  });
  it('builds and decomposes transforms', () => {
    const t = { x: 30, y: -10, rotation: 35, scaleX: 2, scaleY: 0.5 };
    const d = decompose(trsMatrix(t));
    for (const k of Object.keys(t)) expect(near(d[k], t[k], 1e-6)).toBe(true);
    const m = mul(trsMatrix({ x: 10 }), trsMatrix({ rotation: 90 }));
    const [x, y] = apply(m, 1, 0);
    expect(near(x, 10) && near(y, 1)).toBe(true);
  });
  it('splits a segment and finds the nearest point', () => {
    // a click finds the nearest point, and splitting there puts the new anchor under the click
    const cs = parsePath('M0 0L100 0C130 0 130 60 100 60');
    const hit = nearestOnPath(cs, 40, 7);
    expect(hit.contour).toBe(0);
    expect(near(hit.x, 40, 2.1) && near(hit.y, 0)).toBe(true);
    const i = splitSegment(cs[0], hit.seg, hit.t);
    expect(near(cs[0].pts[i].x, hit.x) && near(cs[0].pts[i].y, hit.y)).toBe(true);
    // splitting a curve keeps its shape
    const before = bounds(cs);
    const h2 = nearestOnPath(cs, 125, 30);
    splitSegment(cs[0], h2.seg, h2.t);
    expect(near(bounds(cs).w, before.w, 0.01)).toBe(true);
  });
});

describe('vector document', () => {
  const doc = parseVector({
    width: 200, height: 100,
    nodes: [
      { id: 'g', type: 'group', transform: { x: 50 }, children: [{ id: 'r', type: 'rect', x: 0, y: 0, w: 20, h: 10, fill: '#ff0000' }] },
      { id: 'sw', type: 'switch', active: 'b', children: [{ id: 'a', name: 'a', type: 'ellipse', cx: 5, cy: 5, rx: 5 }, { id: 'b', name: 'b', type: 'ellipse', cx: 9, cy: 9, rx: 3 }] },
    ],
  });
  it('normalises paints and walks the tree', () => {
    expect(findNode(doc, 'r').fill).toEqual({ type: 'solid', color: '#ff0000' });
    expect(worldMatrix(doc, 'r')[4]).toBe(50);
    expect(nodeBounds(findNode(doc, 'g'))).toEqual({ x: 50, y: 0, w: 20, h: 10 });
  });
  it('round-trips through JSON and validates', () => {
    const again = parseVector(stringifyVector(doc));
    expect(again.nodes.length).toBe(2);
    expect(validateVector(again)).toEqual([]);
    expect(validateVector({ ...again, nodes: [{ ...again.nodes[1], active: 'nope' }] }).length).toBeGreaterThan(0);
  });
  it('converts shapes to paths and copies with fresh ids', () => {
    const p = toPathNode(findNode(doc, 'r'));
    expect(p.type).toBe('path');
    expect(anchorCount(parsePath(p.d))).toBe(4);
    const c = cloneWithNewIds(findNode(doc, 'g'));
    expect(c.id).not.toBe('g');
    expect(c.children[0].id).not.toBe('r');
  });
  it('renders SVG with only the active switch child and data ids', () => {
    const svg = toSVG(doc, { ids: true });
    expect(svg).toContain('data-id="r"');
    expect(svg).toContain('data-id="b"');
    expect(svg).not.toContain('data-id="a"');
    expect(svg).toContain('fill="#ff0000"');
  });
  it('imports SVG: groups, transforms, gradients and classes', () => {
    const v = fromSVG(`<svg viewBox="0 0 100 50"><style>.k{fill:#00ff00}</style>
      <defs><linearGradient id="lg"><stop offset="0" stop-color="#000"/><stop offset="1" stop-color="#fff"/></linearGradient></defs>
      <g transform="translate(10 5)"><rect class="k" width="10" height="10"/><circle cx="30" cy="10" r="5" fill="url(#lg)"/></g></svg>`);
    expect([v.width, v.height]).toEqual([100, 50]);
    const leaves = [];
    const walk = (ns) => ns.forEach((n) => (n.children ? walk(n.children) : leaves.push(n)));
    walk(v.nodes);
    expect(leaves[0].fill).toMatchObject({ type: 'solid', color: '#00ff00' });
    expect(leaves[1].fill.type).toBe('linear');
    expect(bounds(parsePath(leaves[0].d)).x).toBe(10);
  });
  it('creates an empty document', () => {
    expect(createVector(64, 32)).toMatchObject({ format: 'cosprite/vector@1', width: 64, height: 32, nodes: [] });
  });
});

describe('booleans and curve fitting', () => {
  const sq = (x, y, s) => parsePath(`M${x} ${y}h${s}v${s}h${-s}z`);
  const area = (cs) => { let a = 0; for (const c of cs) { const p = c.pts; for (let i = 0; i < p.length; i++) { const q = p[(i + 1) % p.length]; a += p[i].x * q.y - q.x * p[i].y; } } return Math.abs(a / 2); };
  it('unions, subtracts and intersects', () => {
    const A = { contours: sq(0, 0, 10) }, B = { contours: sq(5, 0, 10) };
    expect(near(area(booleanContours('union', [A, B])), 150, 0.5)).toBe(true);
    expect(near(area(booleanContours('subtract', [A, B])), 50, 0.5)).toBe(true);
    expect(near(area(booleanContours('intersect', [A, B])), 50, 0.5)).toBe(true);
  });
  it('fits smooth curves through a noisy polyline', () => {
    const pts = Array.from({ length: 60 }, (_, i) => [i * 5, Math.sin(i / 6) * 40 + (i % 2) * 0.6]);
    const cs = fitCurve(pts, false, 2);
    expect(cs[0].pts.length).toBeLessThan(15);
    expect(cs[0].pts[0].x).toBeCloseTo(0, 0);
  });
});

describe('tracing', () => {
  it('turns flat colour regions into layered paths', () => {
    const w = 60, h = 40, rgba = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const inside = (x - 30) ** 2 + (y - 20) ** 2 < 12 ** 2;
      rgba.set(inside ? [220, 40, 40, 255] : [255, 255, 255, 255], i);
    }
    const doc = traceImage(rgba, w, h, { colors: 2 });
    expect([doc.width, doc.height]).toEqual([w, h]);
    const paths = [];
    const walk = (ns) => ns.forEach((n) => (n.children ? walk(n.children) : paths.push(n)));
    walk(doc.nodes);
    expect(paths.length).toBe(2);
    const red = paths.find((p) => /^#(d|e)/i.test(p.fill.color));
    const b = bounds(parsePath(red.d));
    expect(near(b.w, 24, 2.5) && near(b.h, 24, 2.5)).toBe(true);
    expect(containsPoint(parsePath(red.d), 30, 20)).toBe(true);
  });
});
