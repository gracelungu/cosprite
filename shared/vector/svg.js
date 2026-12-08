// SVG export and import for cosprite vector documents.
import { parsePath, writePath, transformContours, mul, invert, IDENTITY, isIdentity, fmt, apply, translate, scale as scaleM, rotate as rotateM, skewX as skewXM, decompose, meanScale, rectContours, ellipseContours } from './geom.js';
import { nodeContours, localMatrix, isShape, isActiveChild, createVector, normNode, vid, normPaint } from './model.js';
import { booleanContours } from './boolean.js';

/** An image href that names a file in the project (relative path), not a data:, http(s):, blob: or absolute URL. */
export const isProjectHref = (h) => typeof h === 'string' && h !== '' && !/^(data:|https?:|blob:|\/|#)/i.test(h);

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const mat = (m) => `matrix(${m.map(fmt).join(' ')})`;

/**
 * Render a document to an SVG string.
 * opts.pose   optional evaluated rig state: { nodes: { [id]: overrides }, deform: (boneId) => matrix }
 *             overrides may set transform, opacity, visible, active, d (local geometry) or
 *             docD (geometry already in document space, used by skinned paths).
 * opts.scale  output pixel scale (default 1); opts.background overrides doc.background;
 * opts.width/height force the output size; opts.resolveHref(href) maps image hrefs.
 * opts.overlay extra SVG markup appended on top (in document units).
 */
export function toSVG(doc, opts = {}) {
  const s = opts.scale || 1;
  const W = opts.width || Math.round(doc.width * s), H = opts.height || Math.round(doc.height * s);
  const defs = [];
  let gid = 0;
  const pose = opts.pose || null;
  const ov = (n) => (pose && pose.nodes && pose.nodes[n.id]) || null;

  const paintAttr = (p, attr, m) => {
    if (!p) return `${attr}="none"`;
    if (p.type === 'solid') return colorAttr(attr, p.color);
    const id = (opts.idPrefix || 'g') + (++gid);
    const stops = (p.stops || []).map(([o, c]) => { const { rgb, a } = splitColor(c); return `<stop offset="${fmt(o)}" stop-color="${rgb}"${a < 1 ? ` stop-opacity="${fmt(a)}"` : ''}/>`; }).join('');
    const gt = m && !isIdentity(m) ? ` gradientTransform="${mat(m)}"` : '';
    if (p.type === 'linear') defs.push(`<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${fmt(p.x1 || 0)}" y1="${fmt(p.y1 || 0)}" x2="${fmt(p.x2 ?? 100)}" y2="${fmt(p.y2 || 0)}"${gt}>${stops}</linearGradient>`);
    else defs.push(`<radialGradient id="${id}" gradientUnits="userSpaceOnUse" cx="${fmt(p.cx || 0)}" cy="${fmt(p.cy || 0)}" r="${fmt(p.r ?? 50)}" fx="${fmt(p.fx ?? p.cx ?? 0)}" fy="${fmt(p.fy ?? p.cy ?? 0)}"${gt}>${stops}</radialGradient>`);
    return `${attr}="url(#${id})"`;
  };

  const styleOf = (n, gradM) => {
    const a = [];
    const fill = n.fill === undefined ? (n.stroke ? null : { type: 'solid', color: '#000000' }) : n.fill;
    a.push(paintAttr(fill, 'fill', gradM));
    if (n.fillRule === 'evenodd') a.push('fill-rule="evenodd"');
    if (n.stroke && n.stroke.paint && n.stroke.width > 0) {
      const st = n.stroke;
      a.push(paintAttr(st.paint, 'stroke', gradM));
      a.push(`stroke-width="${fmt(st.width)}"`);
      if (st.cap && st.cap !== 'butt') a.push(`stroke-linecap="${st.cap}"`);
      if (st.join && st.join !== 'miter') a.push(`stroke-linejoin="${st.join}"`);
      if (st.miter) a.push(`stroke-miterlimit="${fmt(st.miter)}"`);
      if (st.dash && st.dash.length) a.push(`stroke-dasharray="${st.dash.map(fmt).join(' ')}"`);
    }
    return a.join(' ');
  };

  const effTransform = (n) => { const o = ov(n); return o && o.transform ? o.transform : n.transform; };
  const nodeLocal = (n) => { const t = effTransform(n); return t ? localMatrix({ transform: t }) : IDENTITY.slice(); };

  /** Geometry of a node in its own space, after pose overrides (blend shapes). */
  const geomOf = (n) => { const o = ov(n); if (o && o.d != null) return parsePath(o.d); return nodeContours(n); };

  const booleanGeom = (n) => {
    const shapes = [];
    for (const c of n.children) {
      if (!visibleOf(c)) continue;
      const m = nodeLocal(c);
      let cs;
      if (isShape(c)) cs = transformContours(geomOf(c), m);
      else if (c.type === 'boolean') cs = transformContours(booleanGeom(c), m);
      else if (c.children) cs = transformContours(flattenGroup(c), m);
      else continue;
      shapes.push({ contours: cs, fillRule: c.fillRule || 'nonzero' });
    }
    return booleanContours(n.op, shapes);
  };
  const flattenGroup = (g) => {
    const shapes = [];
    for (const c of g.children) {
      if (!visibleOf(c)) continue;
      const m = nodeLocal(c);
      if (isShape(c)) shapes.push({ contours: transformContours(geomOf(c), m) });
      else if (c.type === 'boolean') shapes.push({ contours: transformContours(booleanGeom(c), m) });
      else if (c.children) shapes.push({ contours: transformContours(flattenGroup(c), m) });
    }
    return booleanContours('union', shapes);
  };

  const visibleOf = (n) => { const o = ov(n); return (o && o.visible != null ? o.visible : n.visible) !== false; };
  const opacityOf = (n) => { const o = ov(n); return o && o.opacity != null ? o.opacity : n.opacity ?? 1; };

  // restWorld: parent's world (with animated node transforms); D: inherited bone deformation.
  const emit = (n, parentWorld, D) => {
    if (!visibleOf(n)) return '';
    const o = ov(n);
    const world = mul(parentWorld, nodeLocal(n));
    const Dn = n.bone && pose && pose.deform ? pose.deform(n.bone) || D : D;
    const full = mul(Dn, world);
    const op = opacityOf(n);
    const wrap = (inner) => {
      if (!inner) return '';
      const attrs = [];
      if (op < 1) attrs.push(`opacity="${fmt(op)}"`);
      if (n.blend && n.blend !== 'normal') attrs.push(`style="mix-blend-mode:${n.blend}"`);
      if (opts.ids) attrs.push(`data-id="${esc(n.id)}"`);
      return attrs.length || opts.ids ? `<g ${attrs.join(' ')}>${inner}</g>` : inner;
    };
    if (n.type === 'group') return wrap(n.children.map((c) => emit(c, world, Dn)).join(''));
    if (n.type === 'switch') {
      const active = o && o.active != null ? o.active : n.active;
      return wrap(n.children.filter((c) => isActiveChild(n, c, active)).map((c) => emit(c, world, Dn)).join(''));
    }
    if (n.type === 'image') {
      const href = opts.resolveHref ? opts.resolveHref(n.href) : n.href;
      if (!href) return '';
      return wrap(`<image href="${esc(href)}" x="${fmt(n.x || 0)}" y="${fmt(n.y || 0)}" width="${fmt(n.w || 0)}" height="${fmt(n.h || 0)}" preserveAspectRatio="none"${isIdentity(full) ? '' : ` transform="${mat(full)}"`}/>`);
    }
    let d, m = full, gradM = null;
    if (o && o.docD != null) { d = o.docD; m = IDENTITY; gradM = world; }
    else if (n.type === 'boolean') d = writePath(booleanGeom(n));
    else d = writePath(geomOf(n));
    if (!d) return '';
    const paintNode = n.type === 'boolean' && n.fill === undefined && n.stroke === undefined ? (n.children.find((c) => c.fill !== undefined || c.stroke) || n) : n;
    return wrap(`<path d="${d}"${isIdentity(m) ? '' : ` transform="${mat(m)}"`} ${styleOf(paintNode, gradM)}${paintNode.fillRule === 'evenodd' && paintNode !== n ? ' fill-rule="evenodd"' : ''}/>`);
  };

  const body = doc.nodes.map((n) => emit(n, IDENTITY, IDENTITY)).join('');
  const bg = opts.background !== undefined ? opts.background : doc.background;
  const vb = opts.viewBox || [0, 0, doc.width, doc.height];
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${W}" height="${H}" viewBox="${vb.map(fmt).join(' ')}">`
    + (defs.length ? `<defs>${defs.join('')}</defs>` : '')
    + (bg ? `<rect x="${fmt(vb[0])}" y="${fmt(vb[1])}" width="${fmt(vb[2])}" height="${fmt(vb[3])}" ${colorAttr('fill', bg)}/>` : '')
    + body + (opts.overlay || '') + '</svg>';
}

function splitColor(c) {
  const s = String(c || '#000').trim();
  const m = s.match(/^#([0-9a-f]{3,8})$/i);
  if (m) {
    let h = m[1];
    if (h.length === 3 || h.length === 4) h = h.split('').map((x) => x + x).join('');
    const a = h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1;
    return { rgb: '#' + h.slice(0, 6), a };
  }
  return { rgb: s, a: 1 };
}
function colorAttr(attr, c) {
  const { rgb, a } = splitColor(c);
  return `${attr}="${rgb}"${a < 1 ? ` ${attr}-opacity="${fmt(a)}"` : ''}`;
}

// ---------------------------------------------------------------------------------------
// Import

/** Minimal XML parser: returns the root element { tag, attrs, children, text }. */
export function parseXML(text) {
  const root = { tag: '#root', attrs: {}, children: [], text: '' };
  const stack = [root];
  const re = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<![^>]*>|<\?[\s\S]*?\?>|<\/\s*([^\s>]+)\s*>|<\s*([^\s/>]+)((?:\s+[^\s=/>]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*(\/?)>|([^<]+)/g;
  let m;
  while ((m = re.exec(text))) {
    const top = stack[stack.length - 1];
    if (m[1] != null) { top.text += m[1]; continue; }
    if (m[2]) { // close
      for (let i = stack.length - 1; i > 0; i--) if (stack[i].tag === m[2]) { stack.length = i; break; }
      continue;
    }
    if (m[3]) {
      const attrs = {};
      const ar = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
      let a;
      while ((a = ar.exec(m[4] || ''))) attrs[a[1]] = decodeEntities(a[2] ?? a[3] ?? a[4] ?? '');
      const el = { tag: m[3], attrs, children: [], text: '' };
      top.children.push(el);
      if (!m[5]) stack.push(el);
      continue;
    }
    if (m[6] != null) top.text += decodeEntities(m[6]);
  }
  return root.children.find((c) => c.tag === 'svg' || c.tag.endsWith(':svg')) || root.children[0] || root;
}

function decodeEntities(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, e) => {
    if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
    return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[e.toLowerCase()];
  });
}

/** Parse an SVG transform attribute into a matrix. */
export function parseTransform(s) {
  let m = IDENTITY.slice();
  if (!s) return m;
  const re = /(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/g;
  let t;
  while ((t = re.exec(s))) {
    const a = t[2].split(/[\s,]+/).filter(Boolean).map(Number);
    let n = IDENTITY.slice();
    if (t[1] === 'matrix' && a.length === 6) n = a;
    else if (t[1] === 'translate') n = translate(a[0] || 0, a[1] || 0);
    else if (t[1] === 'scale') n = scaleM(a[0] ?? 1, a[1] ?? a[0] ?? 1);
    else if (t[1] === 'rotate') n = a.length >= 3 ? mul(mul(translate(a[1], a[2]), rotateM(a[0])), translate(-a[1], -a[2])) : rotateM(a[0] || 0);
    else if (t[1] === 'skewX') n = skewXM(a[0] || 0);
    else if (t[1] === 'skewY') { const k = Math.tan(((a[0] || 0) * Math.PI) / 180); n = [1, k, 0, 1, 0, 0]; }
    m = mul(m, n);
  }
  return m;
}

const NAMED = { black: '#000000', white: '#ffffff', red: '#ff0000', green: '#008000', blue: '#0000ff', yellow: '#ffff00', orange: '#ffa500', purple: '#800080', gray: '#808080', grey: '#808080', none: 'none', transparent: '#00000000', currentcolor: '#000000' };

function normColor(c, opacity = 1) {
  if (c == null) return null;
  let s = String(c).trim().toLowerCase();
  if (NAMED[s]) s = NAMED[s];
  if (s === 'none') return 'none';
  let rgb = null, a = 1;
  let m;
  if ((m = s.match(/^#([0-9a-f]{3,8})$/))) {
    let h = m[1];
    if (h.length === 3 || h.length === 4) h = h.split('').map((x) => x + x).join('');
    rgb = h.slice(0, 6); if (h.length === 8) a = parseInt(h.slice(6), 16) / 255;
  } else if ((m = s.match(/^rgba?\(([^)]*)\)$/))) {
    const p = m[1].split(/[\s,/]+/).filter(Boolean);
    const ch = (v) => (v.endsWith('%') ? Math.round(parseFloat(v) * 2.55) : Math.round(Number(v)));
    rgb = [ch(p[0]), ch(p[1]), ch(p[2])].map((v) => Math.max(0, Math.min(255, v)).toString(16).padStart(2, '0')).join('');
    if (p[3] != null) a = p[3].endsWith('%') ? parseFloat(p[3]) / 100 : Number(p[3]);
  } else return s.startsWith('url(') ? s : '#000000';
  a *= opacity;
  return '#' + rgb + (a < 1 ? Math.round(Math.max(0, a) * 255).toString(16).padStart(2, '0') : '');
}

function parseStyle(s) {
  const out = {};
  for (const part of String(s || '').split(';')) {
    const i = part.indexOf(':');
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}

function parseCSS(text) {
  const rules = [];
  const re = /([^{}]+)\{([^}]*)\}/g;
  let m;
  while ((m = re.exec(text.replace(/\/\*[\s\S]*?\*\//g, '')))) {
    const decl = parseStyle(m[2]);
    for (const sel of m[1].split(',')) rules.push({ sel: sel.trim(), decl });
  }
  return rules;
}

const PRESENTATION = ['fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'stroke-miterlimit', 'stroke-dasharray', 'fill-rule', 'opacity', 'fill-opacity', 'stroke-opacity', 'display', 'visibility', 'stop-color', 'stop-opacity'];
const INHERITED = ['fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'stroke-miterlimit', 'stroke-dasharray', 'fill-rule', 'fill-opacity', 'stroke-opacity', 'visibility'];

/**
 * Import SVG markup as a vector document. Shapes become path/rect/ellipse nodes, groups stay
 * groups (named from id/inkscape:label), transforms on groups are kept as node transforms when
 * they decompose cleanly and baked into the geometry otherwise. Gradients are converted to
 * userSpace paints. Text, filters, masks and clip paths are skipped (reported in meta.warnings).
 */
export function fromSVG(text) {
  const svg = parseXML(text);
  const warnings = new Set();
  const vb = (svg.attrs.viewBox || svg.attrs.viewbox || '').split(/[\s,]+/).filter(Boolean).map(Number);
  const num = (v, d = 0) => { const n = parseFloat(v); return Number.isFinite(n) ? n : d; };
  const width = vb.length === 4 ? vb[2] : num(svg.attrs.width, 512);
  const height = vb.length === 4 ? vb[3] : num(svg.attrs.height, 512);
  const doc = createVector(Math.round(width) || 512, Math.round(height) || 512);
  const rootM = vb.length === 4 ? translate(-vb[0], -vb[1]) : IDENTITY.slice();

  // collect ids, css, gradients
  const byId = {};
  const css = [];
  const visit = (el) => { if (el.attrs.id) byId[el.attrs.id] = el; if (el.tag === 'style') css.push(...parseCSS(el.text)); el.children.forEach(visit); };
  visit(svg);

  const styleFor = (el, inherited) => {
    const st = { ...inherited };
    for (const k of PRESENTATION) if (el.attrs[k] != null) st[k] = el.attrs[k];
    const classes = (el.attrs.class || '').split(/\s+/).filter(Boolean);
    for (const r of css) {
      const sel = r.sel;
      if ((sel.startsWith('.') && classes.includes(sel.slice(1))) || sel === el.tag || (sel.startsWith('#') && el.attrs.id === sel.slice(1))) Object.assign(st, r.decl);
    }
    Object.assign(st, parseStyle(el.attrs.style));
    return st;
  };

  const gradientPaint = (id, bboxOf, opacity) => {
    let el = byId[id];
    if (!el) return null;
    // follow href chains for stops and attributes
    const chain = [];
    while (el && chain.length < 8) { chain.push(el); const h = el.attrs.href || el.attrs['xlink:href']; el = h && h.startsWith('#') ? byId[h.slice(1)] : null; }
    const attr = (k) => { for (const e of chain) if (e.attrs[k] != null) return e.attrs[k]; return null; };
    const stopsEl = chain.find((e) => e.children.some((c) => c.tag === 'stop'));
    const stops = (stopsEl ? stopsEl.children.filter((c) => c.tag === 'stop') : []).map((s) => {
      const st = { ...s.attrs, ...parseStyle(s.attrs.style) };
      const off = String(st.offset || '0');
      return [off.endsWith('%') ? parseFloat(off) / 100 : num(off), normColor(st['stop-color'] || '#000', num(st['stop-opacity'], 1) * opacity)];
    });
    const obb = (attr('gradientUnits') || 'objectBoundingBox') === 'objectBoundingBox';
    const b = obb ? bboxOf() : null;
    const X = (v, d) => { const s = v == null ? d : String(v); const f = s.endsWith('%') ? parseFloat(s) / 100 : num(s); return obb && b ? b.x + f * b.w : f; };
    const Y = (v, d) => { const s = v == null ? d : String(v); const f = s.endsWith('%') ? parseFloat(s) / 100 : num(s); return obb && b ? b.y + f * b.h : f; };
    const gt = attr('gradientTransform');
    if (gt) warnings.add('gradientTransform approximated');
    const gm = gt ? parseTransform(gt) : IDENTITY;
    const P = (x, y) => apply(gm, x, y);
    if (chain[0].tag.endsWith('linearGradient')) {
      const [x1, y1] = P(X(attr('x1'), '0%'), Y(attr('y1'), '0%')), [x2, y2] = P(X(attr('x2'), '100%'), Y(attr('y2'), '0%'));
      return { type: 'linear', x1, y1, x2, y2, stops };
    }
    const [cx, cy] = P(X(attr('cx'), '50%'), Y(attr('cy'), '50%'));
    const [fx, fy] = P(X(attr('fx') ?? attr('cx'), '50%'), Y(attr('fy') ?? attr('cy'), '50%'));
    const rr = String(attr('r') ?? '50%');
    const rf = rr.endsWith('%') ? parseFloat(rr) / 100 : num(rr);
    const r = (obb && b ? rf * Math.max(b.w, b.h) : rf) * meanScale(gm);
    return { type: 'radial', cx, cy, r, fx, fy, stops };
  };

  const paintFrom = (val, opacity, bboxOf) => {
    if (val == null || val === 'none') return null;
    const u = String(val).match(/url\(\s*['"]?#([^'")\s]+)['"]?\s*\)/);
    if (u) return gradientPaint(u[1], bboxOf, opacity) || null;
    const c = normColor(val, opacity);
    return c === 'none' ? null : { type: 'solid', color: c };
  };

  const shapeContours = (el) => {
    const a = el.attrs;
    switch (el.tag) {
      case 'path': return parsePath(a.d || '');
      case 'rect': { const w = num(a.width), h = num(a.height); if (!w || !h) return []; return rectContours(num(a.x), num(a.y), w, h, num(a.rx ?? a.ry)); }
      case 'circle': return ellipseContours(num(a.cx), num(a.cy), num(a.r), num(a.r));
      case 'ellipse': return ellipseContours(num(a.cx), num(a.cy), num(a.rx), num(a.ry ?? a.rx));
      case 'line': return parsePath(`M${num(a.x1)} ${num(a.y1)}L${num(a.x2)} ${num(a.y2)}`);
      case 'polyline': case 'polygon': {
        const p = String(a.points || '').split(/[\s,]+/).filter(Boolean).map(Number);
        if (p.length < 4) return [];
        let d = `M${p[0]} ${p[1]}`; for (let i = 2; i + 1 < p.length; i += 2) d += `L${p[i]} ${p[i + 1]}`;
        return parsePath(d + (el.tag === 'polygon' ? 'Z' : ''));
      }
    }
    return [];
  };

  const convert = (el, m, inherited) => {
    const tag = el.tag.replace(/^svg:/, '');
    if (['defs', 'style', 'title', 'desc', 'metadata', 'linearGradient', 'radialGradient', 'clipPath', 'mask', 'pattern', 'symbol', 'marker', 'filter'].includes(tag) || tag.includes(':')) return null;
    const st = styleFor(el, inherited);
    if (st.display === 'none') return null;
    const local = parseTransform(el.attrs.transform);
    const mm = mul(m, local);
    const name = el.attrs['inkscape:label'] || el.attrs.id || undefined;
    const op = num(st.opacity, 1);
    if (el.attrs.mask || el.attrs['clip-path'] || st['clip-path'] || st.mask) warnings.add('masks and clip paths were ignored');
    if (el.attrs.filter || st.filter) warnings.add('filters were ignored');
    if (tag === 'g' || tag === 'svg' || tag === 'a' || tag === 'switch') {
      const inh = {}; for (const k of INHERITED) if (st[k] != null) inh[k] = st[k];
      const kids = el.children.map((c) => convert(c, mm, inh)).filter(Boolean);
      if (!kids.length) return null;
      const g = { id: vid('group'), type: 'group', name, children: kids };
      if (op < 1) g.opacity = op;
      return g;
    }
    if (tag === 'use') {
      const h = el.attrs.href || el.attrs['xlink:href'];
      const ref = h && h.startsWith('#') ? byId[h.slice(1)] : null;
      if (!ref) return null;
      const off = translate(num(el.attrs.x), num(el.attrs.y));
      const inh = {}; for (const k of INHERITED) if (st[k] != null) inh[k] = st[k];
      return convert({ ...ref, attrs: { ...ref.attrs, id: undefined } }, mul(mm, off), inh);
    }
    if (tag === 'text') { warnings.add('text was skipped (convert text to outlines before importing)'); return null; }
    if (tag === 'image') {
      return { id: vid('image'), type: 'image', name, href: el.attrs.href || el.attrs['xlink:href'], x: num(el.attrs.x), y: num(el.attrs.y), w: num(el.attrs.width), h: num(el.attrs.height), transform: isIdentity(mm) ? undefined : { ...decompose(mm) } };
    }
    const cs0 = shapeContours({ ...el, tag });
    if (!cs0.length) return null;
    const cs = transformContours(cs0, mm);
    const bboxOf = () => { let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (const c of cs0) for (const p of c.pts) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); } return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }; };
    const fillPaintRaw = paintFrom(st.fill ?? '#000000', num(st['fill-opacity'], 1), bboxOf);
    // gradients were computed in the shape's own space: move them into document space with the geometry
    const movePaint = (p) => {
      if (!p || p.type === 'solid' || isIdentity(mm)) return p;
      if (p.type === 'linear') { const [x1, y1] = apply(mm, p.x1, p.y1), [x2, y2] = apply(mm, p.x2, p.y2); return { ...p, x1, y1, x2, y2 }; }
      const [cx, cy] = apply(mm, p.cx, p.cy), [fx, fy] = apply(mm, p.fx, p.fy); return { ...p, cx, cy, fx, fy, r: p.r * meanScale(mm) };
    };
    const node = { id: vid('path'), type: 'path', name, d: writePath(cs), fill: movePaint(fillPaintRaw) };
    if (tag === 'line' || tag === 'polyline') if (st.fill == null) node.fill = null;
    if (st['fill-rule'] === 'evenodd') node.fillRule = 'evenodd';
    const sp = paintFrom(st.stroke, num(st['stroke-opacity'], 1), bboxOf);
    if (sp) {
      node.stroke = { paint: movePaint(sp), width: num(st['stroke-width'], 1) * meanScale(mm), cap: st['stroke-linecap'] || 'butt', join: st['stroke-linejoin'] || 'miter' };
      if (st['stroke-dasharray'] && st['stroke-dasharray'] !== 'none') node.stroke.dash = st['stroke-dasharray'].split(/[\s,]+/).map(Number).filter(Number.isFinite).map((v) => v * meanScale(mm));
      if (st['stroke-miterlimit']) node.stroke.miter = num(st['stroke-miterlimit'], 4);
    }
    if (op < 1) node.opacity = op;
    return node;
  };

  const inh = {}; const rootSt = styleFor(svg, {}); for (const k of INHERITED) if (rootSt[k] != null) inh[k] = rootSt[k];
  doc.nodes = svg.children.map((c) => convert(c, rootM, inh)).filter(Boolean).map((n) => normNode(n));
  if (warnings.size) doc.meta = { ...doc.meta, warnings: [...warnings] };
  return doc;
}

// keep normPaint referenced for consumers that import from here
export { normPaint };
