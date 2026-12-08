// Editing operations for the vector editor: everything works on the current selection and is
// one undo step. Geometry comes from the shared library so the agent's CLI and the editor agree.
import { vget, vset, mutate, nodeById, siblingsOf, scopeList, scopeWorld, parentWorld, vtoast, vcommit } from './vstore';
import { VM, G, SVG, B, TR, type VDoc, type VNode, type Paint } from './lib';
import { api } from '../lib/api';

const ID: number[] = [1, 0, 0, 1, 0, 0];
const decomp = (m: number[]) => { const t = G.decompose(m); const r = (v: number, k = 1000) => Math.round(v * k) / k; return { x: r(t.x), y: r(t.y), rotation: r(t.rotation), scaleX: r(t.scaleX, 1e5), scaleY: r(t.scaleY, 1e5), skewX: r(t.skewX) }; };
const isIdentityT = (t: any) => !t || (!t.x && !t.y && !t.rotation && (t.scaleX ?? 1) === 1 && (t.scaleY ?? 1) === 1 && !t.skewX);

/** Selected nodes, top-most ancestors only (a child is dropped when its group is selected too). */
export function selectedNodes(doc: VDoc): VNode[] {
  const ids = new Set(vget().sel);
  const out: VNode[] = [];
  VM.walk(doc.nodes, (n: VNode) => { if (ids.has(n.id)) { out.push(n); return false; } });
  return out;
}

/** Bounds of the selection in document space. */
export function selectionBounds(doc: VDoc) {
  let b: any = null;
  for (const n of selectedNodes(doc)) b = G.unionBounds(b, VM.nodeBounds(n, parentWorld(doc, n.id)));
  return b as { x: number; y: number; w: number; h: number } | null;
}

/** Apply a document-space matrix to a node: new local = P⁻¹ · T · P · local. */
export function transformNode(doc: VDoc, n: VNode, T: number[]) {
  const P = parentWorld(doc, n.id);
  const local = VM.localMatrix(n);
  const m = G.mul(G.mul(G.mul(G.invert(P), T), P), local);
  const t = decomp(m);
  n.transform = isIdentityT(t) ? undefined : t;
  if (!n.transform) delete n.transform;
}

export function insertNode(node: any, select = true) {
  let id = '';
  mutate((d) => {
    const n = VM.normNode(node);
    id = n.id;
    scopeList(d).push(n);
  });
  if (select) vset({ sel: [id], anchors: [] });
  return id;
}

/** Contours drawn in document space, brought into the entered group's space. */
export function toScopeSpace(doc: VDoc, cs: any[]) {
  const W = scopeWorld(doc);
  return G.isIdentity(W) ? cs : G.transformContours(cs, G.invert(W));
}

export function currentPaint(): { fill: Paint | null; stroke: any } {
  const s = vget();
  return { fill: s.fill ? { type: 'solid', color: s.fill } : null, stroke: s.stroke && s.strokeWidth > 0 ? { paint: { type: 'solid', color: s.stroke }, width: s.strokeWidth, cap: 'round', join: 'round' } : null };
}

// ---------------------------------------------------------------------------------------
// selection-level commands

export function deleteSelection() {
  const s = vget(); if (!s.doc || !s.sel.length) return;
  mutate((d) => { for (const id of s.sel) { const c = VM.containerOf(d, id); if (c.index >= 0) c.list.splice(c.index, 1); } });
  vset({ sel: [], anchors: [] });
}

export function duplicateSelection(offset = 20) {
  const s = vget(); if (!s.doc || !s.sel.length) return;
  const ids: string[] = [];
  mutate((d) => {
    for (const n of selectedNodes(d)) {
      const c = VM.containerOf(d, n.id);
      const copy = VM.cloneWithNewIds(n);
      if (copy.name) copy.name = copy.name + ' copy';
      c.list.splice(c.index + 1, 0, copy);
      if (offset) transformNode(d, copy, G.translate(offset, offset));
      ids.push(copy.id);
    }
  });
  vset({ sel: ids });
}

let clipboard: VNode[] = [];
export function copySelection(cut = false) {
  const s = vget(); if (!s.doc || !s.sel.length) return;
  clipboard = selectedNodes(s.doc).map((n) => {
    // keep the look: bake the parent's transform into the copy's own
    const c = JSON.parse(JSON.stringify(n));
    const P = parentWorld(s.doc!, n.id);
    if (!G.isIdentity(P)) { const t = decomp(G.mul(P, VM.localMatrix(c))); c.transform = isIdentityT(t) ? undefined : t; }
    return c;
  });
  try { navigator.clipboard?.writeText(JSON.stringify({ format: 'cosprite/vector-nodes', nodes: clipboard })); } catch {}
  if (cut) deleteSelection();
}
export function pasteClipboard() {
  if (!clipboard.length) return;
  const ids: string[] = [];
  mutate((d) => {
    const list = scopeList(d);
    const W = scopeWorld(d);
    for (const n of clipboard) {
      const c = VM.normNode(VM.cloneWithNewIds(n));
      list.push(c);
      if (!G.isIdentity(W)) { const t = decomp(G.mul(G.invert(W), VM.localMatrix(c))); c.transform = isIdentityT(t) ? undefined : t; }
      transformNode(d, c, G.translate(16, 16));
      ids.push(c.id);
    }
  });
  vset({ sel: ids });
}

export function nudge(dx: number, dy: number) {
  const s = vget(); if (!s.doc || !s.sel.length) return;
  mutate((d) => { for (const n of selectedNodes(d)) transformNode(d, n, G.translate(dx, dy)); });
}

export function groupSelection(type: 'group' | 'boolean' = 'group', op = 'union') {
  const s = vget(); if (!s.doc || !s.sel.length) return;
  let gid = '';
  mutate((d) => {
    const nodes = selectedNodes(d);
    // group within the list of the top-most selected node; others move in keeping their look
    const first = VM.containerOf(d, nodes[0].id);
    const g: any = VM.normNode(type === 'boolean' ? { type: 'boolean', op, name: op[0].toUpperCase() + op.slice(1), children: [] } : { type: 'group', name: 'Group', children: [] });
    gid = g.id;
    const P = first.parent ? VM.worldMatrix(d, first.parent.id) : ID;
    // order children as they stack in the drawing
    const order: string[] = [];
    VM.walk(d.nodes, (n: VNode) => { order.push(n.id); });
    nodes.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
    const at = Math.min(...nodes.filter((n) => VM.containerOf(d, n.id).list === first.list).map((n) => VM.containerOf(d, n.id).index));
    for (const n of nodes) {
      const Pn = parentWorld(d, n.id);
      const c = VM.containerOf(d, n.id);
      c.list.splice(c.index, 1);
      const m = G.mul(G.mul(G.invert(P), Pn), VM.localMatrix(n));
      const t = decomp(m); n.transform = isIdentityT(t) ? undefined : t;
      g.children.push(n);
    }
    first.list.splice(Math.min(at, first.list.length), 0, g);
  });
  vset({ sel: [gid] });
}

export function ungroupSelection() {
  const s = vget(); if (!s.doc) return;
  const ids: string[] = [];
  mutate((d) => {
    for (const g of selectedNodes(d)) {
      if (!g.children) continue;
      const c = VM.containerOf(d, g.id);
      const L = VM.localMatrix(g);
      const kids = g.children.map((k) => { const t = decomp(G.mul(L, VM.localMatrix(k))); k.transform = isIdentityT(t) ? undefined : t; if ((g.opacity ?? 1) < 1) k.opacity = (k.opacity ?? 1) * (g.opacity ?? 1); ids.push(k.id); return k; });
      c.list.splice(c.index, 1, ...kids);
    }
  });
  vset({ sel: ids, scope: null });
}

/** Destructive boolean: replace the selection with one path. */
export function applyBoolean(op: string) {
  const s = vget(); if (!s.doc) return;
  const nodes = selectedNodes(s.doc);
  if (nodes.length < 2) return vtoast('Select two or more shapes');
  let id = '';
  mutate((d) => {
    const ns = selectedNodes(d);
    const order: string[] = []; VM.walk(d.nodes, (n: VNode) => { order.push(n.id); });
    ns.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
    const shapes = ns.map((n) => ({ contours: G.transformContours(flatGeometry(n), G.mul(parentWorld(d, n.id), VM.localMatrix(n))), fillRule: n.fillRule || 'nonzero' }));
    const result = B.booleanContours(op, shapes);
    const base = ns[0];
    const c = VM.containerOf(d, base.id);
    const P = parentWorld(d, base.id);
    const path: any = VM.normNode({ type: 'path', name: base.name || op, d: G.writePath(G.transformContours(result, G.invert(P))), fill: base.fill ?? null, stroke: base.stroke, fillRule: 'nonzero', opacity: base.opacity });
    if (path.fill === null && !path.stroke) path.fill = { type: 'solid', color: '#000000' };
    id = path.id;
    for (const n of ns) { const k = VM.containerOf(d, n.id); if (k.index >= 0) k.list.splice(k.index, 1); }
    const at = Math.min(c.index, c.list.length);
    c.list.splice(at, 0, path);
  });
  vset({ sel: [id] });
}

/** Geometry of any node in its own space (groups and live booleans flattened). */
export function flatGeometry(n: VNode): any[] {
  if (n.type === 'boolean') {
    const shapes = (n.children || []).filter((c) => c.visible !== false).map((c) => ({ contours: G.transformContours(flatGeometry(c), VM.localMatrix(c)), fillRule: c.fillRule || 'nonzero' }));
    return B.booleanContours(n.op, shapes);
  }
  if (n.children) return n.children.filter((c) => c.visible !== false).flatMap((c) => G.transformContours(flatGeometry(c), VM.localMatrix(c)));
  return VM.nodeContours(n);
}

/** Outline: shapes and booleans become editable paths. */
export function convertToPath() {
  const s = vget(); if (!s.doc) return;
  mutate((d) => {
    for (const n of selectedNodes(d)) {
      const c = VM.containerOf(d, n.id);
      if (n.type === 'boolean') {
        const paintFrom = n.fill !== undefined ? n : (n.children || []).find((k) => k.fill !== undefined) || n;
        c.list[c.index] = VM.normNode({ id: n.id, type: 'path', name: n.name, d: G.writePath(flatGeometry(n)), transform: n.transform, fill: paintFrom.fill ?? { type: 'solid', color: '#000000' }, stroke: paintFrom.stroke, opacity: n.opacity });
      } else if (VM.isShape(n)) c.list[c.index] = VM.toPathNode(n);
    }
  });
}

export function arrange(dir: 'front' | 'back' | 'up' | 'down') {
  const s = vget(); if (!s.doc || !s.sel.length) return;
  mutate((d) => {
    for (const id of s.sel) {
      const c = VM.containerOf(d, id); if (c.index < 0) continue;
      const [n] = c.list.splice(c.index, 1);
      const to = dir === 'front' ? c.list.length : dir === 'back' ? 0 : dir === 'up' ? Math.min(c.list.length, c.index + 1) : Math.max(0, c.index - 1);
      c.list.splice(to, 0, n);
    }
  });
}

export function align(kind: 'left' | 'hcenter' | 'right' | 'top' | 'vcenter' | 'bottom') {
  const s = vget(); if (!s.doc || !s.sel.length) return;
  mutate((d) => {
    const ns = selectedNodes(d);
    const all = ns.length > 1 ? selectionBounds(d)! : { x: 0, y: 0, w: d.width, h: d.height };
    for (const n of ns) {
      const b = VM.nodeBounds(n, parentWorld(d, n.id)); if (!b) continue;
      let dx = 0, dy = 0;
      if (kind === 'left') dx = all.x - b.x; if (kind === 'right') dx = all.x + all.w - (b.x + b.w); if (kind === 'hcenter') dx = all.x + all.w / 2 - (b.x + b.w / 2);
      if (kind === 'top') dy = all.y - b.y; if (kind === 'bottom') dy = all.y + all.h - (b.y + b.h); if (kind === 'vcenter') dy = all.y + all.h / 2 - (b.y + b.h / 2);
      transformNode(d, n, G.translate(dx, dy));
    }
  });
}

export function flip(axis: 'h' | 'v') {
  const s = vget(); if (!s.doc || !s.sel.length) return;
  mutate((d) => {
    const b = selectionBounds(d); if (!b) return;
    const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
    const T = G.mul(G.mul(G.translate(cx, cy), axis === 'h' ? G.scale(-1, 1) : G.scale(1, -1)), G.translate(-cx, -cy));
    for (const n of selectedNodes(d)) transformNode(d, n, T);
  });
}

/** Set a property on every selected node (fill, stroke, opacity, name …). */
export function setOnSelection(fn: (n: VNode) => void, record = true) {
  const s = vget(); if (!s.doc || !s.sel.length) return;
  mutate((d) => { for (const id of s.sel) { const n = nodeById(d, id); if (n) fn(n); } }, record);
}

// ---------------------------------------------------------------------------------------
// paints

/** A gradient laid across a node's own bounds (userSpace, in the node's local coordinates). */
export function gradientFor(n: VNode, type: 'linear' | 'radial', stops: [number, string][], angle = 90): Paint {
  const b = VM.nodeBounds({ ...n, transform: undefined }) || { x: 0, y: 0, w: 100, h: 100 };
  const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
  if (type === 'radial') return { type, cx: r2(cx), cy: r2(cy), r: r2(Math.max(b.w, b.h) / 2), stops };
  const a = (angle * Math.PI) / 180, half = (Math.abs(Math.cos(a)) * b.w + Math.abs(Math.sin(a)) * b.h) / 2;
  return { type, x1: r2(cx - Math.cos(a) * half), y1: r2(cy - Math.sin(a) * half), x2: r2(cx + Math.cos(a) * half), y2: r2(cy + Math.sin(a) * half), stops };
}
const r2 = (v: number) => Math.round(v * 100) / 100;
export function gradientAngle(p: Paint) { return p.type === 'linear' ? Math.round((Math.atan2((p.y2 ?? 0) - (p.y1 ?? 0), (p.x2 ?? 0) - (p.x1 ?? 0)) * 180) / Math.PI) : 0; }

// ---------------------------------------------------------------------------------------
// import / export / trace

export function exportSVGText(doc: VDoc) { return SVG.toSVG(doc, {}); } // project images stay as project-relative paths

export async function importSVGFile(file: File) {
  const text = await file.text();
  let res: any;
  try { res = SVG.fromSVG(text); } catch (e) { return vtoast('Could not read SVG: ' + (e as Error).message); }
  placeImported(res, file.name.replace(/\.svg$/i, ''));
  const w = res.meta?.warnings || [];
  if (w.length) vtoast(`Imported with notes: ${w.slice(0, 2).join('; ')}`);
}

/** Put another document's art into the open one as a group, scaled to fit if it is larger. */
export function placeImported(src: VDoc, name: string) {
  const s = vget(); if (!s.doc) return;
  const k = Math.min(1, (s.doc.width * 0.9) / src.width, (s.doc.height * 0.9) / src.height);
  const x = (s.doc.width - src.width * k) / 2, y = (s.doc.height - src.height * k) / 2;
  const g = { type: 'group', name, transform: { x: r2(x), y: r2(y), scaleX: r2(k * 1000) / 1000, scaleY: r2(k * 1000) / 1000 }, children: src.nodes };
  insertNode(g);
}

export async function readImageFile(file: File): Promise<{ rgba: Uint8ClampedArray; w: number; h: number }> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    await new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(new Error('not an image')); img.src = url; });
    const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
    const g = c.getContext('2d')!; g.drawImage(img, 0, 0);
    return { rgba: g.getImageData(0, 0, c.width, c.height).data, w: c.width, h: c.height };
  } finally { URL.revokeObjectURL(url); }
}

export async function traceFile(file: File, opts: { colors: number; detail: number; dropBackground: boolean }) {
  const { rgba, w, h } = await readImageFile(file);
  const t0 = performance.now();
  const res = TR.traceImage(rgba, w, h, { colors: opts.colors, tolerance: 2.4 - opts.detail * 0.2, minArea: Math.round(40 / (opts.detail + 1)), background: opts.dropBackground ? 'drop' : 'keep', name: file.name.replace(/\.[a-z0-9]+$/i, '') });
  const doc = res.doc || res;
  placeImported(doc, 'Trace of ' + file.name);
  vtoast(`Traced ${countPaths(doc)} shapes in ${Math.round(performance.now() - t0)} ms`);
}
const countPaths = (doc: VDoc) => { let n = 0; VM.walk(doc.nodes, (x: VNode) => { if (x.type === 'path') n++; }); return n; };

/** Project images as data: URLs, for SVG that is loaded as an image (which cannot fetch files). */
export async function embeddedHrefs(doc: VDoc): Promise<(h: string) => string> {
  const map = new Map<string, string>();
  const hrefs = new Set<string>(); VM.walk(doc.nodes, (n: VNode) => { if (n.type === 'image' && SVG.isProjectHref((n as any).href)) hrefs.add((n as any).href); });
  await Promise.all([...hrefs].map(async (h) => {
    try {
      const blob = await (await fetch(api.fileUrl(h))).blob();
      map.set(h, await new Promise<string>((res) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.readAsDataURL(blob); }));
    } catch {}
  }));
  return (h: string) => map.get(h) ?? h;
}

export async function rasterize(doc: VDoc, scale = 1, pose?: any): Promise<Blob> {
  const svg = SVG.toSVG(doc, { scale, pose, resolveHref: await embeddedHrefs(doc) });
  const img = new Image();
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    await new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(new Error('render failed')); img.src = url; });
    const c = document.createElement('canvas'); c.width = Math.round(doc.width * scale); c.height = Math.round(doc.height * scale);
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
    return await new Promise((res) => c.toBlob((b) => res(b!), 'image/png'));
  } finally { URL.revokeObjectURL(url); }
}

export function download(name: string, data: Blob | string, type = 'application/octet-stream') {
  const blob = typeof data === 'string' ? new Blob([data], { type }) : data;
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

/** Save an SVG next to the drawing in the project (so agents and engines can use it). */
export async function saveSVGToProject() {
  const s = vget(); if (!s.doc || !s.path) return;
  const p = s.path.replace(/\.vector\.json$/, '.svg');
  await api.write(p, exportSVGText(s.doc));
  vtoast('Saved ' + p);
}

export function setDocProps(p: Partial<VDoc>) { const s = vget(); if (!s.doc) return; vcommit({ ...s.doc, ...p }); }
