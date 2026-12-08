// The vector canvas: renders the drawing as live SVG (from the shared renderer, so what you see is
// what the agent's CLI renders) and handles every tool. Hit-testing uses the SVG DOM itself: each
// node is wrapped in <g data-id>, so the element under the pointer names the node.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useV, vget, vset, beginGesture, gestureBaseDoc, liveDoc, endGesture, setVCanvasSize, fitVector, nodeById, mutate, scopeWorld, parentWorld, playerFor, vtoast } from './vstore';
import { VM, G, SVG, B, EV, RR, type VDoc, type VNode } from './lib';
import * as V from './vops';
import { api } from '../lib/api';

/** Image nodes name project files by relative path; the canvas loads them through the file API. */
const projectHref = (h: string) => (SVG.isProjectHref(h) ? api.fileUrl(h) : h);

type Handle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'rot';
const CURSORS: Record<string, string> = { nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize', n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize', rot: 'grab' };
const isTyping = (e: KeyboardEvent) => { const t = e.target as HTMLElement; return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable); };

/** The pose to draw: a clip frame, live parameter sliders, or none (rest pose, editable). */
export function usePose(doc: VDoc | null) {
  const clip = useV((s) => s.clip), frame = useV((s) => s.frame), params = useV((s) => s.params);
  return useMemo(() => {
    if (!doc || !doc.rig) return null;
    try {
      if (clip) return playerFor(doc, clip).frame(frame);
      const ch: Record<string, number> = {};
      for (const [k, v] of Object.entries(params)) ch['param:' + k] = v;
      if (Object.keys(ch).length) return EV.evaluate(EV.prepareRig(doc), ch);
    } catch (e) { console.warn('pose', e); }
    return null;
  }, [doc, clip, frame, params]);
}

export default function VectorCanvas() {
  const doc = useV((s) => s.doc)!;
  const zoom = useV((s) => s.zoom), pan = useV((s) => s.pan);
  const sel = useV((s) => s.sel), anchors = useV((s) => s.anchors), tool = useV((s) => s.tool), scope = useV((s) => s.scope);
  const showBones = useV((s) => s.showBones);
  const wrap = useRef<HTMLDivElement>(null);
  const paper = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 1000, h: 700 });
  const [hover, setHover] = useState<string | null>(null);
  const [marquee, setMarquee] = useState<null | { x0: number; y0: number; x1: number; y1: number }>(null);
  const [draft, setDraft] = useState<null | { kind: string; d: string }>(null); // shape being drawn (doc-space path d)
  const [pen, setPen] = useState<null | { pts: any[]; cursor?: [number, number] }>(null);
  const [space, setSpace] = useState(false);
  const penRef = useRef<typeof pen>(null);
  penRef.current = pen;
  const pose = usePose(doc);
  const posed = !!pose;

  useEffect(() => {
    const ro = new ResizeObserver(([e]) => { setSize({ w: e.contentRect.width, h: e.contentRect.height }); setVCanvasSize(e.contentRect.width, e.contentRect.height); });
    ro.observe(wrap.current!);
    return () => ro.disconnect();
  }, []);
  const firstFit = useRef(false);
  useEffect(() => { if (!firstFit.current && size.w > 200) { firstFit.current = true; fitVector(); } }, [size.w]);

  const ox = size.w / 2 - (doc.width * zoom) / 2 + pan.x, oy = size.h / 2 - (doc.height * zoom) / 2 + pan.y;
  const toDoc = (cx: number, cy: number): [number, number] => { const r = wrap.current!.getBoundingClientRect(); return [(cx - r.left - ox) / zoom, (cy - r.top - oy) / zoom]; };
  const S = (x: number, y: number): [number, number] => [ox + x * zoom, oy + y * zoom];
  const screenM = [zoom, 0, 0, zoom, ox, oy];

  // ---- art
  const restPose = useMemo(() => { try { return doc.rig && showBones ? EV.evaluate(EV.prepareRig(doc), {}) : null; } catch { return null; } }, [doc, showBones]);
  const artSVG = useMemo(() => {
    try {
      const bones = showBones && doc.rig ? RR.bonesOverlay(doc, pose || restPose) : '';
      return SVG.toSVG(doc, { ids: true, resolveHref: projectHref, pose: pose || undefined, width: Math.max(1, Math.round(doc.width * zoom)), height: Math.max(1, Math.round(doc.height * zoom)), idPrefix: 'vc', overlay: bones ? `<g class="bones" pointer-events="none">${bones}</g>` : '' });
    } catch (e) { return `<svg xmlns="http://www.w3.org/2000/svg"><text x="10" y="20" fill="red">${String((e as Error).message).replace(/</g, '&lt;')}</text></svg>`; }
  }, [doc, pose, restPose, zoom, showBones]);

  // ---- hit testing through the DOM
  const chainAt = (target: EventTarget | null): string[] => {
    const out: string[] = [];
    let el = target as Element | null;
    while (el && el !== paper.current) { const id = el.getAttribute?.('data-id'); if (id) out.push(id); el = el.parentElement; }
    return out; // innermost first
  };
  /** The node a click selects: the ancestor that lives directly in the entered group (or top level). */
  const pickable = (chain: string[], x?: number, y?: number): string | null => {
    if (!chain.length) return null;
    const outer = [...chain].reverse(); // outermost first
    if (!scope) return firstUnlocked(outer.slice(0, 1));
    const i = outer.indexOf(scope);
    if (i < 0) return null;
    if (i === outer.length - 1) return x == null ? null : geomPick(scope, x, y!); // inside a live boolean: its parts are not separate elements
    return firstUnlocked([outer[i + 1]]);
  };
  /** Geometric hit test among a container's children, top-most first (fills, then near outlines). */
  const geomPick = (containerId: string, x: number, y: number): string | null => {
    const g = nodeById(doc, containerId); if (!g?.children) return null;
    const tol = 6 / zoom;
    for (const c of [...g.children].reverse()) {
      if (c.locked || c.visible === false) continue;
      try {
        const cs = G.transformContours(V.flatGeometry(c), G.mul(parentWorld(doc, c.id), VM.localMatrix(c)));
        if (G.containsPoint(cs, x, y, c.fillRule || 'nonzero') || G.distanceToOutline(cs, x, y) < tol) return c.id;
      } catch {}
    }
    return null;
  };
  const firstUnlocked = (ids: string[]) => { for (const id of ids) { const n = nodeById(doc, id); if (n && !n.locked) return id; } return null; };

  // ---- keyboard
  useEffect(() => {
    const kd = (e: KeyboardEvent) => {
      if (isTyping(e)) return;
      const mod = e.metaKey || e.ctrlKey, k = e.key.toLowerCase();
      if (e.key === ' ' && !space) { setSpace(true); e.preventDefault(); return; }
      const st = vget();
      if (mod) {
        if (k === 'c') { e.preventDefault(); V.copySelection(); }
        else if (k === 'x') { e.preventDefault(); V.copySelection(true); }
        else if (k === 'v') { e.preventDefault(); V.pasteClipboard(); }
        else if (k === 'd') { e.preventDefault(); V.duplicateSelection(); }
        else if (k === 'a') { e.preventDefault(); vset({ sel: (st.scope ? nodeById(st.doc!, st.scope)?.children || [] : st.doc!.nodes).filter((n: VNode) => !n.locked).map((n: VNode) => n.id) }); }
        else if (k === 'g') { e.preventDefault(); e.shiftKey ? V.ungroupSelection() : V.groupSelection(); }
        else if (k === ']') { e.preventDefault(); V.arrange(e.shiftKey ? 'front' : 'up'); }
        else if (k === '[') { e.preventDefault(); V.arrange(e.shiftKey ? 'back' : 'down'); }
        else if (k === '0') { e.preventDefault(); fitVector(); }
        else if (k === '=' || k === '+') { e.preventDefault(); zoomBy(1.25); }
        else if (k === '-') { e.preventDefault(); zoomBy(0.8); }
        return;
      }
      if (e.key === 'Enter') { if (pen) finishPen(false); return; }
      if (e.key === 'Escape') {
        if (pen) return finishPen(false);
        if (st.anchors.length) return vset({ anchors: [] });
        if (st.tool === 'direct') return vset({ tool: 'select' });
        if (st.sel.length) return vset({ sel: [] });
        if (st.scope) return vset({ scope: VM.parentOf(st.doc, st.scope)?.id || null });
        return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        if (st.tool === 'direct' && st.anchors.length) return deleteAnchors();
        return V.deleteSelection();
      }
      if (e.key.startsWith('Arrow')) {
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0, dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
        if (st.tool === 'direct' && st.anchors.length) return moveAnchorsBy(dx, dy);
        return V.nudge(dx, dy);
      }
      const keys: Record<string, any> = { v: 'select', a: 'direct', p: 'pen', b: 'pencil', n: 'pencil', r: 'rect', m: 'rect', u: 'rect', e: 'ellipse', o: 'ellipse', s: 'star', l: 'line', i: 'picker', h: 'hand' };
      if (keys[k] && !e.altKey) { if (pen) finishPen(false); vset({ tool: keys[k] }); }
    };
    const ku = (e: KeyboardEvent) => { if (e.key === ' ') setSpace(false); };
    window.addEventListener('keydown', kd); window.addEventListener('keyup', ku);
    return () => { window.removeEventListener('keydown', kd); window.removeEventListener('keyup', ku); };
  });

  const zoomBy = (f: number, at?: [number, number]) => {
    const st = vget();
    const z = Math.max(0.05, Math.min(32, st.zoom * f));
    const r = wrap.current!.getBoundingClientRect();
    const [cx, cy] = at || [r.left + r.width / 2, r.top + r.height / 2];
    // keep the point under the cursor fixed
    const dx = cx - r.left - size.w / 2 - st.pan.x, dy = cy - r.top - size.h / 2 - st.pan.y;
    vset({ zoom: z, pan: { x: st.pan.x - dx * (z / st.zoom - 1), y: st.pan.y - dy * (z / st.zoom - 1) } });
  };

  const onWheel = (e: React.WheelEvent) => {
    if (e.ctrlKey || e.metaKey) zoomBy(Math.exp(-e.deltaY * 0.01), [e.clientX, e.clientY]);
    else vset((s) => ({ pan: { x: s.pan.x - e.deltaX, y: s.pan.y - e.deltaY } }));
  };
  useEffect(() => { const el = wrap.current!; const stop = (e: WheelEvent) => e.preventDefault(); el.addEventListener('wheel', stop, { passive: false }); return () => el.removeEventListener('wheel', stop); }, []);

  // ---- direct selection helpers
  const editNode = tool === 'direct' && sel.length === 1 ? nodeById(doc, sel[0]) : null;
  const editM = editNode ? G.mul(parentWorld(doc, editNode.id), VM.localMatrix(editNode)) : null;
  const editContours: any[] = editNode && VM.isShape(editNode) ? VM.nodeContours(editNode) : [];

  const rigged = (n: VNode) => !!(n.skin || (n.shapes && Object.keys(n.shapes).length));
  function deleteAnchors() {
    const st = vget(); const n = nodeById(st.doc!, st.sel[0]); if (!n) return;
    if (rigged(n)) return vtoast('This path is skinned or has blend shapes: its anchor count is fixed');
    const kill = new Set(st.anchors);
    mutate((d) => {
      const m = VM.toPathNode(nodeById(d, n.id)!); const cs = VM.nodeContours(m);
      const out = cs.map((c: any, ci: number) => ({ ...c, pts: c.pts.filter((_: any, pi: number) => !kill.has(ci + ':' + pi)) })).filter((c: any) => c.pts.length >= 2);
      const c = VM.containerOf(d, n.id);
      if (!out.length) c.list.splice(c.index, 1); else c.list[c.index] = { ...m, d: G.writePath(out) };
    });
    vset({ anchors: [] });
  }
  function moveAnchorsBy(dx: number, dy: number) {
    const st = vget(); const n = nodeById(st.doc!, st.sel[0]); if (!n) return;
    const M = G.mul(parentWorld(st.doc!, n.id), VM.localMatrix(n)); const inv = G.invert(M);
    const [lx, ly] = G.apply(inv, dx, dy), [l0x, l0y] = G.apply(inv, 0, 0);
    const ddx = lx - l0x, ddy = ly - l0y;
    const keys = new Set(st.anchors);
    mutate((d) => {
      const c = VM.containerOf(d, n.id); const m = VM.toPathNode(c.list[c.index]); const cs = VM.nodeContours(m);
      cs.forEach((cc: any, ci: number) => cc.pts.forEach((p: any, pi: number) => { if (keys.has(ci + ':' + pi)) { p.x += ddx; p.y += ddy; p.ix += ddx; p.iy += ddy; p.ox += ddx; p.oy += ddy; } }));
      c.list[c.index] = { ...m, d: G.writePath(cs) };
    });
  }

  // ---- pen
  function finishPen(closed: boolean, ptsIn?: any[]) {
    const p = ptsIn ? { pts: ptsIn } : penRef.current; setPen(null);
    if (!p || p.pts.length < 2) return;
    const paint = V.currentPaint();
    const cs = V.toScopeSpace(doc, [{ closed, pts: p.pts }]);
    V.insertNode({ type: 'path', name: closed ? 'Shape' : 'Path', d: G.writePath(cs), fill: closed ? paint.fill : null, stroke: paint.stroke || (closed ? null : { paint: { type: 'solid', color: '#1d1d2b' }, width: 3 }) });
  }

  // ---- pointer
  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button === 1 || e.button === 2) return;
    const st = vget();
    const [x, y] = toDoc(e.clientX, e.clientY);
    const target = e.target as Element;
    const handle = target.getAttribute?.('data-handle') as Handle | null;
    const anchorKey = target.getAttribute?.('data-anchor');
    const hKey = target.getAttribute?.('data-h');
    const startX = e.clientX, startY = e.clientY;
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    const el = e.currentTarget as Element;
    const drag = (move: (ev: PointerEvent, dx: number, dy: number, p: [number, number]) => void, up?: (ev: PointerEvent, moved: boolean, p: [number, number]) => void) => {
      let moved = false;
      const mv = (ev: PointerEvent) => { if (Math.hypot(ev.clientX - startX, ev.clientY - startY) > 2) moved = true; if (moved) move(ev, (ev.clientX - startX) / vget().zoom, (ev.clientY - startY) / vget().zoom, toDoc(ev.clientX, ev.clientY)); };
      const done = (ev: PointerEvent) => { el.removeEventListener('pointermove', mv as any); el.removeEventListener('pointerup', done as any); up?.(ev, moved, toDoc(ev.clientX, ev.clientY)); };
      el.addEventListener('pointermove', mv as any); el.addEventListener('pointerup', done as any);
    };

    const t = space ? 'hand' : st.tool;
    if (t === 'hand' || (posed && t !== 'picker')) {
      const p0 = { ...st.pan };
      if (posed && t !== 'hand') vtoast('Showing a pose: stop the clip (rig bar) to edit the rest pose');
      return drag((ev) => vset({ pan: { x: p0.x + ev.clientX - startX, y: p0.y + ev.clientY - startY } }));
    }

    if (t === 'select') {
      if (handle && st.sel.length) return transformDrag(handle, x, y, e.shiftKey, e.altKey, drag);
      const id = pickable(chainAt(target), x, y);
      if (id) {
        let selNow = st.sel;
        if (e.shiftKey) { selNow = st.sel.includes(id) ? st.sel.filter((s) => s !== id) : [...st.sel, id]; vset({ sel: selNow }); if (!selNow.includes(id)) return; }
        else if (!st.sel.includes(id)) { selNow = [id]; vset({ sel: selNow, anchors: [] }); }
        // move (alt duplicates first)
        if (e.altKey) V.duplicateSelection(0);
        beginGesture();
        return drag((_, dx, dy) => {
          const base = gestureBaseDoc()!; const d = VM.cloneVector(base);
          for (const n of V.selectedNodes(d)) V.transformNode(d, n, G.translate(dx, dy));
          liveDoc(d);
        }, (_, moved) => endGesture(moved));
      }
      if (!e.shiftKey) vset({ sel: [], anchors: [] });
      return drag((_, __, ___, p) => setMarquee({ x0: x, y0: y, x1: p[0], y1: p[1] }), (ev, moved, p) => {
        setMarquee(null); if (!moved) return;
        const r = { x: Math.min(x, p[0]), y: Math.min(y, p[1]), w: Math.abs(p[0] - x), h: Math.abs(p[1] - y) };
        const d = vget().doc!; const list = st.scope ? nodeById(d, st.scope)?.children || [] : d.nodes;
        const hit = list.filter((n: VNode) => !n.locked && n.visible !== false && intersects(VM.nodeBounds(n, parentWorld(d, n.id)), r)).map((n: VNode) => n.id);
        vset({ sel: ev.shiftKey ? [...new Set([...vget().sel, ...hit])] : hit });
      });
    }

    if (t === 'direct') {
      const n = editNode;
      if (n && anchorKey) {
        let keys = st.anchors;
        if (e.shiftKey) keys = keys.includes(anchorKey) ? keys.filter((k) => k !== anchorKey) : [...keys, anchorKey];
        else if (!keys.includes(anchorKey)) keys = [anchorKey];
        vset({ anchors: keys });
        return anchorDrag(n, keys, drag);
      }
      if (n && hKey) return handleDrag(n, hKey, e.altKey, drag);
      const chain = chainAt(target);
      if (n && chain[0] === n.id && e.altKey) return addAnchorAt(n, x, y);
      const inner = chain[0] && nodeById(doc, chain[0])?.type === 'boolean' ? geomPick(chain[0], x, y) : null;
      const id = inner || chain.find((cid) => { const k = nodeById(doc, cid); return k && !k.locked && (VM.isShape(k) || k.type === 'boolean'); }) || null;
      if (id) { if (id !== st.sel[0]) vset({ sel: [id], anchors: [] }); return; }
      vset({ anchors: [] });
      if (!n) return;
      return drag((_, __, ___, p) => setMarquee({ x0: x, y0: y, x1: p[0], y1: p[1] }), (_, moved, p) => {
        setMarquee(null); if (!moved || !editM) return;
        const r = { x: Math.min(x, p[0]), y: Math.min(y, p[1]), w: Math.abs(p[0] - x), h: Math.abs(p[1] - y) };
        const keys: string[] = [];
        editContours.forEach((c, ci) => c.pts.forEach((pt: any, pi: number) => { const [px, py] = G.apply(editM, pt.x, pt.y); if (px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h) keys.push(ci + ':' + pi); }));
        vset({ anchors: keys });
      });
    }

    if (t === 'pen') {
      const pts = pen?.pts || [];
      if (pts.length >= 2) { const [fx, fy] = S(pts[0].x, pts[0].y), [sx, sy] = S(x, y); if (Math.hypot(fx - sx, fy - sy) < 9) return finishPen(true); }
      const p = { x, y, ix: x, iy: y, ox: x, oy: y };
      const next = [...pts, p];
      setPen({ pts: next });
      return drag((_, __, ___, q) => { p.ox = q[0]; p.oy = q[1]; p.ix = 2 * x - q[0]; p.iy = 2 * y - q[1]; setPen({ pts: [...next] }); });
    }

    if (t === 'pencil') {
      const pts: [number, number][] = [[x, y]];
      return drag((_, __, ___, p) => { const l = pts[pts.length - 1]; if (Math.hypot(p[0] - l[0], p[1] - l[1]) * vget().zoom > 2) { pts.push(p); setDraft({ kind: 'pencil', d: 'M' + pts.map((q) => q.map((v) => v.toFixed(1)).join(' ')).join('L') }); } }, () => {
        setDraft(null);
        if (pts.length < 3) return;
        const closed = Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) * vget().zoom < 12;
        const cs = B.fitCurve(closed ? pts.slice(0, -1) : pts, closed, 2.2 / vget().zoom);
        const paint = V.currentPaint();
        V.insertNode({ type: 'path', name: 'Stroke', d: G.writePath(V.toScopeSpace(doc, cs)), fill: closed ? paint.fill : null, stroke: paint.stroke || { paint: { type: 'solid', color: '#1d1d2b' }, width: 3, cap: 'round', join: 'round' } });
      });
    }

    if (t === 'rect' || t === 'ellipse' || t === 'star' || t === 'line') {
      const shape = (p: [number, number], ev: PointerEvent | React.PointerEvent) => {
        let x0 = x, y0 = y, w = p[0] - x, h = p[1] - y;
        if (ev.shiftKey && t !== 'line') { const m = Math.max(Math.abs(w), Math.abs(h)); w = Math.sign(w || 1) * m; h = Math.sign(h || 1) * m; }
        if (ev.shiftKey && t === 'line') { const a = Math.round(Math.atan2(h, w) / (Math.PI / 4)) * (Math.PI / 4), l = Math.hypot(w, h); w = Math.cos(a) * l; h = Math.sin(a) * l; }
        if (ev.altKey && t !== 'line') { x0 -= w; y0 -= h; w *= 2; h *= 2; }
        const X = Math.min(x0, x0 + w), Y = Math.min(y0, y0 + h), W = Math.abs(w), H = Math.abs(h);
        if (t === 'rect') return { type: 'rect', name: 'Rectangle', x: R(X), y: R(Y), w: R(W), h: R(H), rx: 0 };
        if (t === 'ellipse') return { type: 'ellipse', name: 'Ellipse', cx: R(X + W / 2), cy: R(Y + H / 2), rx: R(W / 2), ry: R(H / 2) };
        if (t === 'star') return { type: 'star', name: 'Star', cx: R(X + W / 2), cy: R(Y + H / 2), r1: R(Math.max(W, H) / 2), r2: R(Math.max(W, H) / 4.6), points: 5 };
        return { type: 'path', name: 'Line', d: `M${R(x0)} ${R(y0)}L${R(x0 + w)} ${R(y0 + h)}` };
      };
      let last: any = null;
      return drag((ev, __, ___, p) => { last = shape(p, ev); setDraft({ kind: t, d: G.writePath(VM.nodeContours(last)) }); }, (ev, moved) => {
        setDraft(null);
        if (!moved || !last) return;
        const paint = V.currentPaint();
        const W = scopeWorld(doc);
        const node: any = { ...last, fill: t === 'line' ? null : paint.fill, stroke: t === 'line' ? (paint.stroke || { paint: { type: 'solid', color: '#1d1d2b' }, width: 3 }) : paint.stroke };
        if (!G.isIdentity(W)) node.transform = G.decompose(G.invert(W));
        V.insertNode(node);
      });
    }

    if (t === 'picker') {
      const id = chainAt(target)[0];
      const n = id && nodeById(doc, id);
      if (!n) return;
      const fill = n.fill?.type === 'solid' ? n.fill.color : n.fill?.stops?.[0]?.[1] ?? null;
      const stroke = n.stroke?.paint?.type === 'solid' ? n.stroke.paint.color : null;
      vset({ fill: fill ?? null, stroke, strokeWidth: n.stroke?.width ?? vget().strokeWidth });
      if (st.sel.length && !st.sel.includes(n.id)) V.setOnSelection((m) => { m.fill = n.fill ? JSON.parse(JSON.stringify(n.fill)) : null; m.stroke = n.stroke ? JSON.parse(JSON.stringify(n.stroke)) : null; });
    }
  };

  function transformDrag(handle: Handle, x: number, y: number, _shift: boolean, _alt: boolean, drag: any) {
    const b = V.selectionBounds(doc); if (!b) return;
    beginGesture();
    const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
    const a0 = Math.atan2(y - cy, x - cx);
    drag((ev: PointerEvent, _dx: number, _dy: number, p: [number, number]) => {
      let T: number[];
      if (handle === 'rot') {
        let deg = ((Math.atan2(p[1] - cy, p[0] - cx) - a0) * 180) / Math.PI;
        if (ev.shiftKey) deg = Math.round(deg / 15) * 15;
        T = G.mul(G.mul(G.translate(cx, cy), G.rotate(deg)), G.translate(-cx, -cy));
      } else {
        const ax = handle.includes('w') ? b.x + b.w : handle.includes('e') ? b.x : cx;
        const ay = handle.includes('n') ? b.y + b.h : handle.includes('s') ? b.y : cy;
        const px = ev.altKey ? cx : ax, py = ev.altKey ? cy : ay;
        let sx = handle === 'n' || handle === 's' ? 1 : (p[0] - px) / ((handle.includes('w') ? b.x : b.x + b.w) - px || 1);
        let sy = handle === 'e' || handle === 'w' ? 1 : (p[1] - py) / ((handle.includes('n') ? b.y : b.y + b.h) - py || 1);
        if (ev.shiftKey) { const m = handle.length === 2 ? Math.max(Math.abs(sx), Math.abs(sy)) : handle === 'n' || handle === 's' ? Math.abs(sy) : Math.abs(sx); sx = Math.sign(sx || 1) * m; sy = Math.sign(sy || 1) * m; }
        if (Math.abs(sx) < 1e-3) sx = 1e-3; if (Math.abs(sy) < 1e-3) sy = 1e-3;
        T = G.mul(G.mul(G.translate(px, py), G.scale(sx, sy)), G.translate(-px, -py));
      }
      const d = VM.cloneVector(gestureBaseDoc()!);
      for (const n of V.selectedNodes(d)) V.transformNode(d, n, T);
      liveDoc(d);
    }, (_: any, moved: boolean) => endGesture(moved));
  }

  /** Path edits work on a path copy; shapes become paths the first time their nodes move. */
  function editPath(d: VDoc, id: string, fn: (cs: any[], inv: number[]) => void) {
    const c = VM.containerOf(d, id); const n = VM.toPathNode(c.list[c.index]);
    const M = G.mul(parentWorld(d, id), VM.localMatrix(n));
    const cs = VM.nodeContours(n); fn(cs, G.invert(M));
    c.list[c.index] = { ...n, d: G.writePath(cs) };
  }
  const localDelta = (inv: number[], dx: number, dy: number) => { const [a, b] = G.apply(inv, dx, dy), [c, e] = G.apply(inv, 0, 0); return [a - c, b - e]; };

  function anchorDrag(n: VNode, keys: string[], drag: any) {
    beginGesture();
    const set = new Set(keys);
    drag((_: any, dx: number, dy: number) => {
      const d = VM.cloneVector(gestureBaseDoc()!);
      editPath(d, n.id, (cs, inv) => { const [lx, ly] = localDelta(inv, dx, dy); cs.forEach((c, ci) => c.pts.forEach((p: any, pi: number) => { if (set.has(ci + ':' + pi)) { p.x += lx; p.y += ly; p.ix += lx; p.iy += ly; p.ox += lx; p.oy += ly; } })); });
      liveDoc(d);
    }, (_: any, moved: boolean) => endGesture(moved));
  }

  function handleDrag(n: VNode, key: string, breakIt: boolean, drag: any) {
    const [ci, pi, side] = key.split(':'); const c = +ci, i = +pi;
    beginGesture();
    const base = VM.nodeContours(n)[c].pts[i];
    const smooth = !breakIt && isSmooth(base);
    const otherLen = side === 'in' ? Math.hypot(base.ox - base.x, base.oy - base.y) : Math.hypot(base.ix - base.x, base.iy - base.y);
    drag((_: any, dx: number, dy: number) => {
      const d = VM.cloneVector(gestureBaseDoc()!);
      editPath(d, n.id, (cs, inv) => {
        const [lx, ly] = localDelta(inv, dx, dy); const p = cs[c].pts[i];
        const hx = (side === 'in' ? base.ix : base.ox) + lx, hy = (side === 'in' ? base.iy : base.oy) + ly;
        if (side === 'in') { p.ix = hx; p.iy = hy; } else { p.ox = hx; p.oy = hy; }
        if (smooth) { const l = Math.hypot(hx - p.x, hy - p.y) || 1; const ux = (p.x - hx) / l, uy = (p.y - hy) / l; if (side === 'in') { p.ox = p.x + ux * otherLen; p.oy = p.y + uy * otherLen; } else { p.ix = p.x + ux * otherLen; p.iy = p.y + uy * otherLen; } }
      });
      liveDoc(d);
    }, (_: any, moved: boolean) => endGesture(moved));
  }

  function toggleSmooth(n: VNode, key: string) {
    const [c, i] = key.split(':').map(Number);
    mutate((d) => editPath(d, n.id, (cs) => {
      const C = cs[c], p = C.pts[i], N = C.pts.length;
      const corner = Math.hypot(p.ix - p.x, p.iy - p.y) < 0.01 && Math.hypot(p.ox - p.x, p.oy - p.y) < 0.01;
      if (!corner) { p.ix = p.x; p.iy = p.y; p.ox = p.x; p.oy = p.y; return; }
      const prev = C.pts[(i - 1 + N) % N], next = C.pts[(i + 1) % N];
      const tx = next.x - prev.x, ty = next.y - prev.y, l = Math.hypot(tx, ty) || 1;
      const k = Math.min(Math.hypot(next.x - p.x, next.y - p.y), Math.hypot(prev.x - p.x, prev.y - p.y)) / 3;
      p.ox = p.x + (tx / l) * k; p.oy = p.y + (ty / l) * k; p.ix = p.x - (tx / l) * k; p.iy = p.y - (ty / l) * k;
    }));
  }

  function addAnchorAt(n: VNode, x: number, y: number) {
    if (rigged(n)) return vtoast('This path is skinned or has blend shapes: its anchor count is fixed');
    const M = G.mul(parentWorld(doc, n.id), VM.localMatrix(n));
    const [lx, ly] = G.apply(G.invert(M), x, y);
    const hit = G.nearestOnPath(VM.nodeContours(n), lx, ly);
    if (!hit) return;
    mutate((d) => editPath(d, n.id, (cs) => { G.splitSegment(cs[hit.contour], hit.seg, hit.t); }));
    vset({ anchors: [] });
  }

  /** Double-click: enter a group (booleans too), edit a shape's nodes, toggle a node smooth/corner, add a node, finish a pen path. */
  const onDoubleClick = (e: React.MouseEvent) => {
    const st = vget();
    if (posed) return;
    const [x, y] = toDoc(e.clientX, e.clientY);
    // pointer capture retargets dblclick to the stage: look up what is really under the pointer
    const target = (document.elementFromPoint(e.clientX, e.clientY) || e.target) as Element;
    if (st.tool === 'select') {
      const id = pickable(chainAt(target), x, y);
      if (!id) { if (st.scope) vset({ scope: VM.parentOf(st.doc, st.scope)?.id || null, sel: [] }); return; }
      const n = nodeById(st.doc!, id)!;
      if (n.children) vset({ scope: id, sel: [] });
      else vset({ tool: 'direct', sel: [id], anchors: [] });
      return;
    }
    if (st.tool === 'direct' && editNode) {
      const key = target.getAttribute?.('data-anchor');
      if (key) return toggleSmooth(editNode, key);
      if (chainAt(target)[0] === editNode.id) return addAnchorAt(editNode, x, y);
    }
    const pp = penRef.current;
    if (st.tool === 'pen' && pp) finishPen(false, pp.pts.filter((q: any, i: number, a: any[]) => i === 0 || Math.hypot(q.x - a[i - 1].x, q.y - a[i - 1].y) > 0.5));
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (vget().tool === 'pen' && pen) { const p = toDoc(e.clientX, e.clientY); setPen((q) => q && { ...q, cursor: p }); }
    if (vget().tool === 'select' && !e.buttons) { const [hx, hy] = toDoc(e.clientX, e.clientY); const id = pickable(chainAt(e.target), hx, hy); if (id !== hover) setHover(id); }
  };

  // ---- overlay (screen space)
  const overlay: React.ReactNode[] = [];
  const outline = (n: VNode, cls: string, key: string) => {
    try { const cs = G.transformContours(V.flatGeometry(n), G.mul(screenM, G.mul(parentWorld(doc, n.id), VM.localMatrix(n)))); overlay.push(<path key={key} className={cls} d={G.writePath(cs)} />); } catch {}
  };
  if (!posed) {
    if (scope) { const g = nodeById(doc, scope); if (g?.type === 'boolean') (g.children || []).forEach((c) => outline(c, 'v-part', 'part' + c.id)); }
    if (scope) { const g = nodeById(doc, scope); if (g) { const b = VM.nodeBounds(g, parentWorld(doc, g.id)); if (b) { const [x0, y0] = S(b.x, b.y); overlay.push(<rect key="scope" className="v-scope" x={x0 - 6} y={y0 - 6} width={b.w * zoom + 12} height={b.h * zoom + 12} />); } } }
    if (hover && !sel.includes(hover) && tool === 'select') { const n = nodeById(doc, hover); if (n) outline(n, 'v-hover', 'hover'); }
    const selNodes = V.selectedNodes(doc);
    if (tool === 'select' && selNodes.length) {
      selNodes.forEach((n) => outline(n, 'v-selout', 'so' + n.id));
      const b = V.selectionBounds(doc);
      if (b) {
        const [x0, y0] = S(b.x, b.y), w = b.w * zoom, h = b.h * zoom;
        overlay.push(<rect key="sb" className="v-selbox" x={x0} y={y0} width={w} height={h} />);
        const pts: [Handle, number, number][] = [['nw', x0, y0], ['n', x0 + w / 2, y0], ['ne', x0 + w, y0], ['e', x0 + w, y0 + h / 2], ['se', x0 + w, y0 + h], ['s', x0 + w / 2, y0 + h], ['sw', x0, y0 + h], ['w', x0, y0 + h / 2]];
        overlay.push(<line key="rl" className="v-selbox" x1={x0 + w / 2} y1={y0} x2={x0 + w / 2} y2={y0 - 22} />);
        overlay.push(<circle key="rot" data-handle="rot" className="v-handle rot" cx={x0 + w / 2} cy={y0 - 24} r={5} style={{ cursor: CURSORS.rot }} />);
        for (const [hn, hx, hy] of pts) overlay.push(<rect key={hn} data-handle={hn} className="v-handle" x={hx - 4} y={hy - 4} width={8} height={8} style={{ cursor: CURSORS[hn] }} />);
        overlay.push(<text key="dim" className="v-dim" x={x0 + w / 2} y={y0 + h + 18}>{Math.round(b.w)} × {Math.round(b.h)}</text>);
      }
    }
    if (editNode && editM) {
      outline(editNode, 'v-selout', 'edit');
      const SM = G.mul(screenM, editM);
      const aset = new Set(anchors);
      editContours.forEach((c, ci) => c.pts.forEach((p: any, pi: number) => {
        const key = ci + ':' + pi;
        const [ax, ay] = G.apply(SM, p.x, p.y);
        const on = aset.has(key);
        // show handles on selected anchors and their neighbours (like every vector app)
        const near = on || aset.has(ci + ':' + ((pi + 1) % c.pts.length)) || aset.has(ci + ':' + ((pi - 1 + c.pts.length) % c.pts.length));
        if (near) for (const side of ['in', 'out'] as const) {
          const hx = side === 'in' ? p.ix : p.ox, hy = side === 'in' ? p.iy : p.oy;
          if (Math.hypot(hx - p.x, hy - p.y) < 0.01) continue;
          const [sx, sy] = G.apply(SM, hx, hy);
          overlay.push(<line key={'hl' + key + side} className="v-hline" x1={ax} y1={ay} x2={sx} y2={sy} />);
          overlay.push(<circle key={'h' + key + side} data-h={key + ':' + side} className="v-hdot" cx={sx} cy={sy} r={3.5} />);
        }
        overlay.push(<rect key={'a' + key} data-anchor={key} className={'v-anchor ' + (on ? 'on' : '')} x={ax - 4} y={ay - 4} width={8} height={8} />);
      }));
    }
    if (pen && pen.pts.length) {
      const cs = [{ closed: false, pts: pen.pts }];
      overlay.push(<path key="penp" className="v-draft" d={G.writePath(G.transformContours(cs, screenM))} />);
      const l = pen.pts[pen.pts.length - 1];
      if (pen.cursor) { const [a, b] = S(l.x, l.y), [c, d] = S(pen.cursor[0], pen.cursor[1]); overlay.push(<line key="rub" className="v-rubber" x1={a} y1={b} x2={c} y2={d} />); }
      pen.pts.forEach((p: any, i: number) => { const [ax, ay] = S(p.x, p.y); overlay.push(<rect key={'pp' + i} className={'v-anchor ' + (i === 0 ? 'first' : '')} x={ax - 4} y={ay - 4} width={8} height={8} />); });
      const [hx, hy] = S(l.ox, l.oy), [ax, ay] = S(l.x, l.y);
      if (Math.hypot(hx - ax, hy - ay) > 1) { const [ix, iy] = S(l.ix, l.iy); overlay.push(<line key="pin" className="v-hline" x1={ix} y1={iy} x2={hx} y2={hy} />, <circle key="pho" className="v-hdot" cx={hx} cy={hy} r={3.5} />, <circle key="phi" className="v-hdot" cx={ix} cy={iy} r={3.5} />); }
    }
    if (draft) overlay.push(<path key="draft" className="v-draft" d={G.writePath(G.transformContours(G.parsePath(draft.d), screenM))} />);
    if (marquee) { const [a, b] = S(Math.min(marquee.x0, marquee.x1), Math.min(marquee.y0, marquee.y1)); overlay.push(<rect key="mq" className="v-marquee" x={a} y={b} width={Math.abs(marquee.x1 - marquee.x0) * zoom} height={Math.abs(marquee.y1 - marquee.y0) * zoom} />); }
  }

  const t = space ? 'hand' : tool;
  const cursor = t === 'hand' || posed ? 'grab' : t === 'select' || t === 'direct' ? 'default' : t === 'picker' ? 'copy' : 'crosshair';

  return (
    <div className="vstage" ref={wrap} style={{ cursor }} onPointerDown={onPointerDown} onDoubleClick={onDoubleClick} onPointerMove={onPointerMove} onWheel={onWheel} onPointerLeave={() => setHover(null)}>
      <div ref={paper} className={'vpaper ' + (doc.background ? '' : 'checker')} style={{ left: ox, top: oy, width: doc.width * zoom, height: doc.height * zoom }} dangerouslySetInnerHTML={{ __html: artSVG }} />
      <svg className="voverlay" width={size.w} height={size.h}>{overlay}</svg>
      {scope && !posed && <div className="v-scopebar">Editing inside “{nodeById(doc, scope)?.name || 'group'}” · <button onClick={() => vset({ scope: null, sel: [] })}>Exit group</button></div>}
      {posed && <div className="v-scopebar">Previewing a pose · art edits apply to the rest pose</div>}
    </div>
  );
}

const R = (v: number) => Math.round(v * 100) / 100;
const intersects = (b: any, r: any) => b && b.x <= r.x + r.w && b.x + b.w >= r.x && b.y <= r.y + r.h && b.y + b.h >= r.y;
const isSmooth = (p: any) => { const ax = p.x - p.ix, ay = p.y - p.iy, bx = p.ox - p.x, by = p.oy - p.y; const la = Math.hypot(ax, ay), lb = Math.hypot(bx, by); if (la < 0.01 || lb < 0.01) return false; return (ax * bx + ay * by) / (la * lb) > 0.98; };
