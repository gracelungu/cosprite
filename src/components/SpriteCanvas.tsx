import React, { useEffect, useRef } from 'react';
import { useStore, get, set, beginCelEdit, endCelEdit, redraw, setCanvasSize, addRecentColor, toast } from '../store';
import { compositeFrame, tagFrames, frameAt } from '../../shared/spritefmt.js';
import { linePoints, rectPoints, ellipsePoints, floodFill } from '../lib/draw';
import type { Rect } from '../lib/ops';

export const ZOOMS = [0.25, 0.5, 1, 2, 3, 4, 5, 6, 8, 10, 12, 14, 16, 20, 24, 28, 32, 40, 48, 64];
export function stepZoom(z: number, dir: 1 | -1) {
  if (dir > 0) return ZOOMS.find((v) => v > z) ?? 64;
  return [...ZOOMS].reverse().find((v) => v < z) ?? ZOOMS[0];
}

interface Stroke {
  tool: string; color: number; sx: number; sy: number; lx: number; ly: number;
  cel: Uint32Array; base: Uint32Array; pp: [number, number][]; moved: boolean;
  region?: Rect; lifted?: Uint32Array;
}

export default function SpriteCanvas() {
  const ref = useRef<HTMLCanvasElement>(null);
  const hover = useRef<{ x: number; y: number } | null>(null);
  const stroke = useRef<Stroke | null>(null);
  const pan = useRef<{ x: number; y: number; px: number; py: number } | null>(null);
  const selDrag = useRef<{ x: number; y: number } | null>(null);
  const space = useRef(false);
  const off = useRef<HTMLCanvasElement>(document.createElement('canvas'));
  const onionC = useRef<HTMLCanvasElement>(document.createElement('canvas'));
  const raf = useRef(0);

  // --- drawing -------------------------------------------------------------------------
  const geom = () => {
    const c = ref.current!, s = get(), d = s.doc!;
    const cw = c.clientWidth, ch = c.clientHeight;
    const z = s.zoom;
    const ox = Math.round(cw / 2 + s.pan.x - (d.width * z) / 2), oy = Math.round(ch / 2 - 30 + s.pan.y - (d.height * z) / 2); // centred above the floating tool bar
    return { cw, ch, z, ox, oy, d };
  };

  const render = () => {
    raf.current = 0;
    const c = ref.current;
    const s = get();
    if (!c || !s.doc) return;
    const dpr = window.devicePixelRatio || 1;
    const W = c.clientWidth, H = c.clientHeight;
    if (c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr)) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); setCanvasSize(W, H); }
    const g = c.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const { z, ox, oy, d } = geom();
    // background with a soft engineering grid like the reference
    g.fillStyle = '#0A0A0A'; g.fillRect(0, 0, W, H);
    g.strokeStyle = 'rgba(255,255,255,0.025)'; g.lineWidth = 1;
    const step = 24;
    g.beginPath();
    for (let x = ((ox % step) + step) % step; x < W; x += step) { g.moveTo(x + 0.5, 0); g.lineTo(x + 0.5, H); }
    for (let y = ((oy % step) + step) % step; y < H; y += step) { g.moveTo(0, y + 0.5); g.lineTo(W, y + 0.5); }
    g.stroke();

    const sw = d.width * z, sh = d.height * z;
    // drop shadow + checkerboard
    g.save(); g.shadowColor = 'rgba(0,0,0,.45)'; g.shadowBlur = 24; g.shadowOffsetY = 6; g.fillStyle = '#181818'; g.fillRect(ox, oy, sw, sh); g.restore();
    const ck = Math.max(4, Math.min(16, z * 2));
    g.save(); g.beginPath(); g.rect(ox, oy, sw, sh); g.clip();
    for (let y = 0; y < sh; y += ck) for (let x = 0; x < sw; x += ck) {
      g.fillStyle = ((x / ck + y / ck) & 1) ? '#222222' : '#181818';
      g.fillRect(ox + x, oy + y, ck, ck);
    }
    g.restore();

    const o = off.current;
    if (o.width !== d.width || o.height !== d.height) { o.width = d.width; o.height = d.height; }
    const og = o.getContext('2d')!;
    const img = og.createImageData(d.width, d.height);
    const u32 = new Uint32Array(img.data.buffer);

    g.imageSmoothingEnabled = false;
    // onion skin
    if (s.onion && !s.playing) {
      const oc = onionC.current; oc.width = d.width; oc.height = d.height;
      const ocg = oc.getContext('2d')!;
      const tints: [number, number, string][] = [];
      for (let k = s.onionBefore; k >= 1; k--) tints.push([s.frame - k, 0.32 / k, '255,69,58']);
      for (let k = s.onionAfter; k >= 1; k--) tints.push([s.frame + k, 0.32 / k, '48,209,88']);
      for (const [f, a, rgb] of tints) {
        if (f < 0 || f >= d.frames.length) continue;
        u32.set(compositeFrame(d, f));
        ocg.clearRect(0, 0, d.width, d.height);
        ocg.putImageData(img, 0, 0);
        ocg.globalCompositeOperation = 'source-atop'; ocg.fillStyle = `rgba(${rgb},0.55)`; ocg.fillRect(0, 0, d.width, d.height); ocg.globalCompositeOperation = 'source-over';
        g.globalAlpha = a * 2; g.drawImage(oc, ox, oy, sw, sh); g.globalAlpha = 1;
      }
    }
    u32.set(compositeFrame(d, s.frame));
    og.putImageData(img, 0, 0);
    g.drawImage(o, ox, oy, sw, sh);

    // pixel grid
    if (s.showGrid && z >= 6) {
      g.strokeStyle = 'rgba(255,255,255,0.07)'; g.beginPath();
      for (let x = 1; x < d.width; x++) { g.moveTo(ox + x * z + 0.5, oy); g.lineTo(ox + x * z + 0.5, oy + sh); }
      for (let y = 1; y < d.height; y++) { g.moveTo(ox, oy + y * z + 0.5); g.lineTo(ox + sw, oy + y * z + 0.5); }
      g.stroke();
    }
    if (s.showTileGrid > 0) {
      const t = s.showTileGrid;
      g.strokeStyle = 'rgba(12,140,233,0.45)'; g.beginPath();
      for (let x = t; x < d.width; x += t) { g.moveTo(ox + x * z + 0.5, oy); g.lineTo(ox + x * z + 0.5, oy + sh); }
      for (let y = t; y < d.height; y += t) { g.moveTo(ox, oy + y * z + 0.5); g.lineTo(ox + sw, oy + y * z + 0.5); }
      g.stroke();
    }
    // mirror axes
    if (s.mirrorX || s.mirrorY) {
      g.strokeStyle = 'rgba(12,140,233,.8)'; g.setLineDash([4, 4]); g.beginPath();
      if (s.mirrorX) { g.moveTo(ox + sw / 2 + 0.5, oy - 12); g.lineTo(ox + sw / 2 + 0.5, oy + sh + 12); }
      if (s.mirrorY) { g.moveTo(ox - 12, oy + sh / 2 + 0.5); g.lineTo(ox + sw + 12, oy + sh / 2 + 0.5); }
      g.stroke(); g.setLineDash([]);
    }
    // dimension pills
    pill(g, `${d.width} px`, ox + 4, oy - 26, false);
    pill(g, `${d.height} px`, ox + sw + 10, oy + sh - 4, true);

    // selection
    const sel = s.selection;
    if (sel) {
      const t = (performance.now() / 60) % 8;
      g.lineWidth = 1;
      g.strokeStyle = '#000'; g.setLineDash([]); g.strokeRect(ox + sel.x * z + 0.5, oy + sel.y * z + 0.5, sel.w * z, sel.h * z);
      g.strokeStyle = '#fff'; g.setLineDash([4, 4]); g.lineDashOffset = -t; g.strokeRect(ox + sel.x * z + 0.5, oy + sel.y * z + 0.5, sel.w * z, sel.h * z);
      g.setLineDash([]);
      // handles like the reference
      for (const [hx, hy] of [[0, 0], [0.5, 0], [1, 0], [0, 0.5], [1, 0.5], [0, 1], [0.5, 1], [1, 1]]) {
        const x = ox + (sel.x + sel.w * hx) * z, y = oy + (sel.y + sel.h * hy) * z;
        g.beginPath(); g.arc(x, y, 5, 0, Math.PI * 2); g.fillStyle = '#fff'; g.fill(); g.lineWidth = 2; g.strokeStyle = '#111'; g.stroke(); g.lineWidth = 1;
      }
      pill(g, `${sel.w} × ${sel.h}`, ox + sel.x * z, oy + sel.y * z - 30, false);
      if (!raf.current) raf.current = requestAnimationFrame(render); // animate ants
    }

    // brush preview
    const h = hover.current;
    if (h && !pan.current && ['pencil', 'eraser'].includes(s.tool) && !space.current) {
      const b = s.brush, o2 = Math.floor((b - 1) / 2);
      const pts: [number, number][] = [[h.x, h.y]];
      if (s.mirrorX) pts.push([d.width - 1 - h.x, h.y]);
      if (s.mirrorY) pts.push([h.x, d.height - 1 - h.y]);
      if (s.mirrorX && s.mirrorY) pts.push([d.width - 1 - h.x, d.height - 1 - h.y]);
      for (const [px, py] of pts) {
        const x = ox + (px - o2) * z, y = oy + (py - o2) * z;
        if (s.tool === 'pencil' && !stroke.current) { g.fillStyle = hexA(s.primary, 0.85); g.fillRect(x, y, b * z, b * z); }
        g.strokeStyle = 'rgba(255,255,255,.9)'; g.strokeRect(x + 0.5, y + 0.5, b * z - 1, b * z - 1);
      }
    }
  };

  const schedule = () => { if (!raf.current) raf.current = requestAnimationFrame(render); };

  useEffect(() => {
    const unsub = useStore.subscribe(schedule);
    const ro = new ResizeObserver(schedule);
    ro.observe(ref.current!);
    schedule();
    return () => { unsub(); ro.disconnect(); cancelAnimationFrame(raf.current); };
  }, []);

  // playback loop
  useEffect(() => {
    let id = 0, t0 = performance.now();
    const tick = () => {
      const s = get();
      if (s.playing && s.doc) {
        const seq = tagFrames(s.doc, s.playTag);
        const t = performance.now() - t0;
        const total = seq.reduce((a: number, f: number) => a + s.doc!.frames[f].duration, 0);
        if (!s.loop && t >= total) { set({ playing: false }); }
        else { const f = frameAt(s.doc, seq, t); if (f !== s.frame) set({ frame: f }); }
      } else t0 = performance.now();
      id = requestAnimationFrame(tick);
    };
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, []);

  // --- input ---------------------------------------------------------------------------
  const toPx = (e: { clientX: number; clientY: number }) => {
    const r = ref.current!.getBoundingClientRect();
    const { z, ox, oy } = geom();
    return { x: Math.floor((e.clientX - r.left - ox) / z), y: Math.floor((e.clientY - r.top - oy) / z) };
  };

  const plot = (cel: Uint32Array, x: number, y: number, color: number) => {
    const s = get(), d = s.doc!;
    const b = s.brush, o = Math.floor((b - 1) / 2);
    const sel = s.selection;
    const put = (px: number, py: number) => {
      for (let j = 0; j < b; j++) for (let i = 0; i < b; i++) {
        const X = px - o + i, Y = py - o + j;
        if (X < 0 || Y < 0 || X >= d.width || Y >= d.height) continue;
        if (sel && (X < sel.x || Y < sel.y || X >= sel.x + sel.w || Y >= sel.y + sel.h)) continue;
        cel[Y * d.width + X] = color;
      }
    };
    put(x, y);
    if (s.mirrorX) put(d.width - 1 - x, y);
    if (s.mirrorY) put(x, d.height - 1 - y);
    if (s.mirrorX && s.mirrorY) put(d.width - 1 - x, d.height - 1 - y);
  };

  const sample = (x: number, y: number) => {
    const s = get(), d = s.doc!;
    if (x < 0 || y < 0 || x >= d.width || y >= d.height) return null;
    return compositeFrame(d, s.frame)[y * d.width + x];
  };

  const onDown = (e: React.PointerEvent) => {
    const s = get();
    if (!s.doc) return;
    (e.target as Element).setPointerCapture(e.pointerId);
    if (e.button === 1 || s.tool === 'hand' || space.current) {
      pan.current = { x: e.clientX, y: e.clientY, px: s.pan.x, py: s.pan.y };
      return;
    }
    if (s.playing) set({ playing: false });
    const p = toPx(e);
    const right = e.button === 2;
    let tool: string = s.tool;
    if (e.altKey && ['pencil', 'eraser', 'fill', 'line', 'rect', 'ellipse'].includes(tool)) tool = 'picker';
    if (tool === 'picker') {
      const v = sample(p.x, p.y);
      if (v != null) { if (right) set({ secondary: v }); else set({ primary: v }); if (v >>> 24) addRecentColor(v); }
      return;
    }
    if (tool === 'select') {
      selDrag.current = { x: p.x, y: p.y };
      set({ selection: null });
      return;
    }
    const cel = beginCelEdit();
    if (!cel) return;
    const color = tool === 'eraser' ? 0 : right ? s.secondary : s.primary;
    if (color >>> 24) addRecentColor(color);
    const st: Stroke = { tool, color, sx: p.x, sy: p.y, lx: p.x, ly: p.y, cel, base: cel.slice(), pp: [], moved: false };
    stroke.current = st;
    if (tool === 'pencil' || tool === 'eraser') { plot(cel, p.x, p.y, color); st.pp.push([p.x, p.y]); }
    else if (tool === 'fill') {
      const d = s.doc;
      if (p.x >= 0 && p.y >= 0 && p.x < d.width && p.y < d.height) floodFill(cel, d.width, d.height, p.x, p.y, color, s.contiguous && !e.shiftKey, s.selection);
    } else if (tool === 'move') {
      const d = s.doc;
      const region = s.selection || { x: 0, y: 0, w: d.width, h: d.height };
      const lifted = new Uint32Array(region.w * region.h);
      for (let y = 0; y < region.h; y++) for (let x = 0; x < region.w; x++) {
        const X = region.x + x, Y = region.y + y;
        if (X >= 0 && Y >= 0 && X < d.width && Y < d.height) lifted[y * region.w + x] = st.base[Y * d.width + X];
      }
      st.region = region; st.lifted = lifted;
    }
    redraw();
  };

  const onMove = (e: React.PointerEvent) => {
    const s = get();
    if (!s.doc) return;
    if (pan.current) {
      set({ pan: { x: pan.current.px + e.clientX - pan.current.x, y: pan.current.py + e.clientY - pan.current.y } });
      return;
    }
    const p = toPx(e);
    const prev = hover.current;
    hover.current = p;
    if (selDrag.current) {
      const a = selDrag.current, d = s.doc;
      const x0 = clamp(Math.min(a.x, p.x), 0, d.width - 1), y0 = clamp(Math.min(a.y, p.y), 0, d.height - 1);
      const x1 = clamp(Math.max(a.x, p.x), 0, d.width - 1), y1 = clamp(Math.max(a.y, p.y), 0, d.height - 1);
      set({ selection: { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 } });
      return;
    }
    const st = stroke.current;
    if (!st) { if (!prev || prev.x !== p.x || prev.y !== p.y) schedule(); return; }
    if (p.x === st.lx && p.y === st.ly) return;
    st.moved = true;
    const d = s.doc;
    if (st.tool === 'pencil' || st.tool === 'eraser') {
      const pts = linePoints(st.lx, st.ly, p.x, p.y).slice(1);
      for (const [x, y] of pts) {
        plot(st.cel, x, y, st.color);
        st.pp.push([x, y]);
        // pixel-perfect: drop the corner pixel of L-shaped steps
        if (s.pixelPerfect && s.brush === 1 && st.pp.length >= 3) {
          const [a, b, c] = st.pp.slice(-3);
          if (Math.abs(a[0] - c[0]) === 1 && Math.abs(a[1] - c[1]) === 1 && (b[0] === a[0] || b[1] === a[1])) {
            const restore = (X: number, Y: number) => { if (X >= 0 && Y >= 0 && X < d.width && Y < d.height) st.cel[Y * d.width + X] = st.base[Y * d.width + X]; };
            restore(b[0], b[1]);
            if (s.mirrorX) restore(d.width - 1 - b[0], b[1]);
            if (s.mirrorY) restore(b[0], d.height - 1 - b[1]);
            if (s.mirrorX && s.mirrorY) restore(d.width - 1 - b[0], d.height - 1 - b[1]);
            st.pp.splice(st.pp.length - 2, 1);
          }
        }
      }
    } else if (st.tool === 'line' || st.tool === 'rect' || st.tool === 'ellipse') {
      st.cel.set(st.base);
      let ex = p.x, ey = p.y;
      if (e.shiftKey) {
        if (st.tool === 'line') {
          const dx = ex - st.sx, dy = ey - st.sy;
          const ang = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
          const len = Math.max(Math.abs(dx), Math.abs(dy));
          ex = st.sx + Math.round(Math.cos(ang) * len); ey = st.sy + Math.round(Math.sin(ang) * len);
        } else { const m = Math.max(Math.abs(ex - st.sx), Math.abs(ey - st.sy)); ex = st.sx + Math.sign(ex - st.sx || 1) * m; ey = st.sy + Math.sign(ey - st.sy || 1) * m; }
      }
      const filled = s.filled !== e.altKey;
      const pts = st.tool === 'line' ? linePoints(st.sx, st.sy, ex, ey) : st.tool === 'rect' ? rectPoints(st.sx, st.sy, ex, ey, filled) : ellipsePoints(st.sx, st.sy, ex, ey, filled);
      for (const [x, y] of pts) plot(st.cel, x, y, st.color);
    } else if (st.tool === 'move' && st.region && st.lifted) {
      const dx = p.x - st.sx, dy = p.y - st.sy, r = st.region;
      st.cel.set(st.base);
      for (let y = 0; y < r.h; y++) for (let x = 0; x < r.w; x++) { const X = r.x + x, Y = r.y + y; if (X >= 0 && Y >= 0 && X < d.width && Y < d.height) st.cel[Y * d.width + X] = 0; }
      for (let y = 0; y < r.h; y++) for (let x = 0; x < r.w; x++) {
        const v = st.lifted[y * r.w + x]; if (!(v >>> 24)) continue;
        const X = r.x + x + dx, Y = r.y + y + dy;
        if (X >= 0 && Y >= 0 && X < d.width && Y < d.height) st.cel[Y * d.width + X] = v;
      }
      if (s.selection) set({ selection: { ...r, x: r.x + dx, y: r.y + dy } });
    }
    st.lx = p.x; st.ly = p.y;
    redraw();
  };

  const onUp = () => {
    if (pan.current) { pan.current = null; return; }
    if (selDrag.current) {
      selDrag.current = null;
      const sel = get().selection;
      if (sel && sel.w <= 1 && sel.h <= 1) set({ selection: null });
      return;
    }
    if (stroke.current) { stroke.current = null; endCelEdit(); }
  };

  const onWheel = (e: React.WheelEvent) => {
    const s = get();
    if (!s.doc) return;
    if (e.ctrlKey || e.metaKey || e.altKey) {
      const r = ref.current!.getBoundingClientRect();
      const mx = e.clientX - r.left - r.width / 2, my = e.clientY - r.top - r.height / 2;
      const nz = stepZoom(s.zoom, e.deltaY < 0 ? 1 : -1);
      if (nz === s.zoom) return;
      const k = nz / s.zoom;
      set({ zoom: nz, pan: { x: mx - (mx - s.pan.x) * k, y: my - (my - s.pan.y) * k } });
    } else set({ pan: { x: s.pan.x - e.deltaX, y: s.pan.y - e.deltaY } });
  };

  useEffect(() => {
    const kd = (e: KeyboardEvent) => { if (e.code === 'Space' && !isTyping(e)) { space.current = true; if (ref.current) ref.current.style.cursor = 'grab'; e.preventDefault(); } };
    const ku = (e: KeyboardEvent) => { if (e.code === 'Space') { space.current = false; if (ref.current) ref.current.style.cursor = ''; } };
    window.addEventListener('keydown', kd); window.addEventListener('keyup', ku);
    return () => { window.removeEventListener('keydown', kd); window.removeEventListener('keyup', ku); };
  }, []);

  const tool = useStore((s) => s.tool);
  const cursor = tool === 'hand' ? 'grab' : tool === 'move' ? 'move' : tool === 'picker' ? 'copy' : tool === 'select' ? 'crosshair' : 'none';

  return (
    <canvas
      ref={ref}
      className="main"
      style={{ cursor }}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
      onPointerLeave={() => { hover.current = null; schedule(); }}
      onWheel={onWheel}
      onContextMenu={(e) => e.preventDefault()}
    />
  );
}

function clamp(v: number, a: number, b: number) { return Math.max(a, Math.min(b, v)); }
export function isTyping(e: KeyboardEvent) {
  const t = e.target as HTMLElement;
  return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable || !!t.closest?.('.xterm'));
}
function hexA(v: number, a: number) { return `rgba(${v & 255},${(v >>> 8) & 255},${(v >>> 16) & 255},${((v >>> 24) / 255) * a})`; }

function pill(g: CanvasRenderingContext2D, text: string, x: number, y: number, vertical: boolean) {
  g.save();
  g.font = '600 11px -apple-system, BlinkMacSystemFont, "SF Pro Text", Inter, sans-serif';
  const w = g.measureText(text).width + 16, h = 20;
  g.translate(x, y);
  if (vertical) g.rotate(-Math.PI / 2);
  g.fillStyle = 'rgba(30,30,30,.92)';
  g.beginPath(); (g as any).roundRect ? (g as any).roundRect(0, 0, w, h, 10) : g.rect(0, 0, w, h); g.fill();
  g.fillStyle = '#f5f5f7'; g.textBaseline = 'middle'; g.fillText(text, 8, h / 2 + 0.5);
  g.restore();
}

export { toast };
