import React, { useEffect, useRef } from 'react';
import { useStore, get, set, sceneCommit, openSprite, flatten } from '../store';
import type { SceneObject, SceneDoc } from '../store';
import type { SpriteDoc } from '../lib/ops';
import { compositeFrame, tagFrames, frameAt, VIEWPORT_PRESETS, uid } from '../../shared/spritefmt.js';
import { I } from './Icons';
import { addSpriteToScene } from './AssetBrowser';
import { openMenu } from './Menu';
import { NumField, Toggle } from './Inspector';

// Cache rendered frames per sprite doc object (a new doc object means it changed).
const frameCache = new WeakMap<SpriteDoc, Map<number, HTMLCanvasElement>>();
function frameCanvas(doc: SpriteDoc, f: number) {
  let m = frameCache.get(doc);
  if (!m) { m = new Map(); frameCache.set(doc, m); }
  let c = m.get(f);
  if (!c) {
    c = document.createElement('canvas'); c.width = doc.width; c.height = doc.height;
    const g = c.getContext('2d')!; const img = g.createImageData(doc.width, doc.height);
    new Uint32Array(img.data.buffer).set(compositeFrame(doc, f)); g.putImageData(img, 0, 0);
    m.set(f, c);
  }
  return c;
}

function objFrame(o: SceneObject, doc: SpriteDoc, t: number, playing: boolean) {
  const seq = tagFrames(doc, o.animation && doc.tags.some((x) => x.name === o.animation) ? o.animation : null);
  return playing && o.playing ? frameAt(doc, seq, t) : seq[0];
}

const bbox = (o: SceneObject, d?: SpriteDoc) => ({ x: o.x, y: o.y, w: (d?.width || 16) * o.scale, h: (d?.height || 16) * o.scale });

export default function SceneComposer() {
  const ref = useRef<HTMLCanvasElement>(null);
  const view = useRef({ panX: 0, panY: 0 });
  const drag = useRef<null | { kind: 'move' | 'pan' | 'marquee' | 'scale'; sx: number; sy: number; orig: Record<string, { x: number; y: number; scale: number }>; base?: SceneDoc; px?: number; py?: number; mx?: number; my?: number; committed?: boolean }>(null);
  const t0 = useRef(performance.now());
  const space = useRef(false);

  const geom = () => {
    const c = ref.current!, s = get(), sc = s.scene!;
    const z = s.sceneZoom;
    const W = c.clientWidth, H = c.clientHeight;
    const ox = Math.round(W / 2 + view.current.panX - (sc.viewport.width * z) / 2), oy = Math.round(H / 2 + view.current.panY - (sc.viewport.height * z) / 2 - 20);
    return { W, H, z, ox, oy, sc };
  };

  useEffect(() => {
    let id = 0;
    const loop = () => { draw(); id = requestAnimationFrame(loop); };
    id = requestAnimationFrame(loop);
    const ro = new ResizeObserver(() => fit());
    ro.observe(ref.current!);
    return () => { cancelAnimationFrame(id); ro.disconnect(); };
  }, []);

  const fit = () => {
    const s = get(); if (!s.scene || !ref.current) return;
    const W = ref.current.clientWidth - 600, H = ref.current.clientHeight - 260;
    const W2 = ref.current.clientWidth - 140, H2 = ref.current.clientHeight - 170;
    const exact = Math.min(Math.max(120, W2) / s.scene.viewport.width, Math.max(100, H2) / s.scene.viewport.height);
    // whole-number zoom when the viewport fits (crisp pixels); otherwise shrink it to fit
    const z = exact >= 1 ? Math.max(1, Math.floor(Math.min(Math.max(200, W) / s.scene.viewport.width, Math.max(150, H) / s.scene.viewport.height, exact))) : Math.max(0.05, Math.floor(exact * 100) / 100);
    view.current = { panX: 0, panY: 0 };
    set({ sceneZoom: z });
  };
  const scenePath = useStore((s) => s.scenePath);
  useEffect(() => { fit(); }, [scenePath]);
  useEffect(() => { const f = () => fit(); window.addEventListener('scene:fit', f); return () => window.removeEventListener('scene:fit', f); }, []);

  const draw = () => {
    const c = ref.current, s = get();
    if (!c || !s.scene) return;
    const dpr = window.devicePixelRatio || 1;
    const Wc = c.clientWidth, Hc = c.clientHeight;
    if (c.width !== Math.round(Wc * dpr) || c.height !== Math.round(Hc * dpr)) { c.width = Math.round(Wc * dpr); c.height = Math.round(Hc * dpr); }
    const g = c.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.imageSmoothingEnabled = false;
    const { z, ox, oy, sc } = geom();
    const vw = sc.viewport.width * z, vh = sc.viewport.height * z;
    g.fillStyle = '#0A0A0A'; g.fillRect(0, 0, Wc, Hc);
    g.strokeStyle = 'rgba(255,255,255,0.03)'; g.beginPath();
    for (let x = ((ox % 24) + 24) % 24; x < Wc; x += 24) { g.moveTo(x + .5, 0); g.lineTo(x + .5, Hc); }
    for (let y = ((oy % 24) + 24) % 24; y < Hc; y += 24) { g.moveTo(0, y + .5); g.lineTo(Wc, y + .5); }
    g.stroke();
    // device bezel
    g.save(); g.shadowColor = 'rgba(0,0,0,.5)'; g.shadowBlur = 30; g.shadowOffsetY = 8;
    g.fillStyle = '#161616'; rr(g, ox - 10, oy - 10, vw + 20, vh + 20, 14); g.fill(); g.restore();
    g.fillStyle = sc.background; g.fillRect(ox, oy, vw, vh);
    const t = performance.now() - t0.current;
    const draws = (clip: boolean) => {
      g.save();
      if (clip) { g.beginPath(); g.rect(ox, oy, vw, vh); g.clip(); }
      for (const o of sc.objects) {
        if (!o.visible) continue;
        const d = s.spriteCache[o.sprite];
        if (!d) { g.strokeStyle = '#ff453a'; g.strokeRect(ox + o.x * z, oy + o.y * z, 16 * z, 16 * z); continue; }
        const f = objFrame(o, d, t, s.scenePlaying);
        const fc = frameCanvas(d, f);
        g.globalAlpha = o.opacity * (clip ? 1 : 0.28);
        const w = d.width * o.scale * z, h = d.height * o.scale * z;
        g.save();
        g.translate(ox + o.x * z + (o.flipX ? w : 0), oy + o.y * z + (o.flipY ? h : 0));
        g.scale(o.flipX ? -1 : 1, o.flipY ? -1 : 1);
        g.drawImage(fc, 0, 0, w, h);
        g.restore();
      }
      g.globalAlpha = 1; g.restore();
    };
    if (s.showOutside) draws(false);
    draws(true);
    if (s.sceneGrid && sc.grid > 1) {
      g.strokeStyle = 'rgba(255,255,255,.12)'; g.beginPath();
      for (let x = sc.grid; x < sc.viewport.width; x += sc.grid) { g.moveTo(ox + x * z + .5, oy); g.lineTo(ox + x * z + .5, oy + vh); }
      for (let y = sc.grid; y < sc.viewport.height; y += sc.grid) { g.moveTo(ox, oy + y * z + .5); g.lineTo(ox + vw, oy + y * z + .5); }
      g.stroke();
    }
    const preset = VIEWPORT_PRESETS.find((p: any) => p.id === sc.viewport.preset);
    pill(g, `${preset ? preset.name + ' · ' : ''}${sc.viewport.width}×${sc.viewport.height} @${z}×`, ox - 10, oy - 40);
    // selection
    const sel = sc.objects.filter((o) => s.sceneSel.includes(o.id));
    if (sel.length) {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const o of sel) { const b = bbox(o, s.spriteCache[o.sprite]); x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.x + b.w); y1 = Math.max(y1, b.y + b.h); }
      const X = ox + x0 * z, Y = oy + y0 * z, Wd = (x1 - x0) * z, Hd = (y1 - y0) * z;
      g.strokeStyle = '#0C8CE9'; g.setLineDash([5, 4]); g.lineWidth = 1.2; g.strokeRect(X - 6.5, Y - 6.5, Wd + 13, Hd + 13); g.setLineDash([]);
      for (const [hx, hy] of [[0, 0], [.5, 0], [1, 0], [0, .5], [1, .5], [0, 1], [.5, 1], [1, 1]]) {
        g.beginPath(); g.arc(X - 6.5 + (Wd + 13) * hx, Y - 6.5 + (Hd + 13) * hy, 6, 0, Math.PI * 2); g.fillStyle = '#fff'; g.fill(); g.lineWidth = 2; g.strokeStyle = '#0C8CE9'; g.stroke();
      }
      g.lineWidth = 1;
      pill(g, `${x1 - x0} PX`, X, Y - 36);
      pill(g, `${y1 - y0} PX`, X + Wd + 18, Y + Hd, true);
      if (sel.length === 1) pill(g, `${sel[0].x}, ${sel[0].y}`, X, Y + Hd + 14);
    }
    const dr = drag.current;
    if (dr?.kind === 'marquee' && dr.mx != null) {
      g.fillStyle = 'rgba(12,140,233,.1)'; g.strokeStyle = 'rgba(12,140,233,.9)';
      const x = Math.min(dr.sx, dr.mx), y = Math.min(dr.sy, dr.my!), w = Math.abs(dr.mx - dr.sx), h = Math.abs(dr.my! - dr.sy);
      g.fillRect(x, y, w, h); g.strokeRect(x + .5, y + .5, w, h);
    }
  };

  const toScene = (e: { clientX: number; clientY: number }) => {
    const r = ref.current!.getBoundingClientRect(); const { z, ox, oy } = geom();
    return { x: (e.clientX - r.left - ox) / z, y: (e.clientY - r.top - oy) / z, sx: e.clientX - r.left, sy: e.clientY - r.top };
  };

  const hit = (x: number, y: number): SceneObject | null => {
    const s = get(); const sc = s.scene!;
    const t = performance.now() - t0.current;
    for (let i = sc.objects.length - 1; i >= 0; i--) {
      const o = sc.objects[i];
      if (!o.visible) continue;
      const d = s.spriteCache[o.sprite]; const b = bbox(o, d);
      if (x < b.x || y < b.y || x >= b.x + b.w || y >= b.y + b.h) continue;
      if (!d) return o;
      let px = Math.floor((x - o.x) / o.scale), py = Math.floor((y - o.y) / o.scale);
      if (o.flipX) px = d.width - 1 - px; if (o.flipY) py = d.height - 1 - py;
      const f = objFrame(o, d, t, s.scenePlaying);
      if (compositeFrame(d, f)[py * d.width + px] >>> 24) return o;
    }
    return null;
  };

  const onDown = (e: React.PointerEvent) => {
    const s = get(); if (!s.scene) return;
    (e.target as Element).setPointerCapture(e.pointerId);
    const p = toScene(e);
    if (e.button === 1 || space.current) { drag.current = { kind: 'pan', sx: e.clientX, sy: e.clientY, orig: {}, px: view.current.panX, py: view.current.panY }; return; }
    const o = hit(p.x, p.y);
    if (!o || (o.locked && !e.altKey)) {
      if (!e.shiftKey) set({ sceneSel: [] });
      drag.current = { kind: 'marquee', sx: p.sx, sy: p.sy, orig: {} };
      return;
    }
    let sel = s.sceneSel;
    if (e.shiftKey) sel = sel.includes(o.id) ? sel.filter((x) => x !== o.id) : [...sel, o.id];
    else if (!sel.includes(o.id)) sel = [o.id];
    set({ sceneSel: sel });
    if (e.altKey && !o.locked) {
      // alt-drag duplicates
      const copies = s.scene.objects.filter((x) => sel.includes(x.id)).map((x) => ({ ...x, id: uid('obj') }));
      sceneCommit({ ...s.scene, objects: [...s.scene.objects, ...copies] });
      sel = copies.map((c) => c.id); set({ sceneSel: sel });
    }
    const orig: Record<string, any> = {};
    for (const x of get().scene!.objects) if (sel.includes(x.id) && !x.locked) orig[x.id] = { x: x.x, y: x.y, scale: x.scale };
    drag.current = { kind: 'move', sx: p.x, sy: p.y, orig, base: get().scene! };
  };

  const onMove = (e: React.PointerEvent) => {
    const dr = drag.current; const s = get();
    if (!dr || !s.scene) return;
    if (dr.kind === 'pan') { view.current.panX = dr.px! + e.clientX - dr.sx; view.current.panY = dr.py! + e.clientY - dr.sy; return; }
    const p = toScene(e);
    if (dr.kind === 'marquee') {
      dr.mx = p.sx; dr.my = p.sy;
      const { z, ox, oy } = geom();
      const x0 = (Math.min(dr.sx, p.sx) - ox) / z, y0 = (Math.min(dr.sy, p.sy) - oy) / z, x1 = (Math.max(dr.sx, p.sx) - ox) / z, y1 = (Math.max(dr.sy, p.sy) - oy) / z;
      const ids = s.scene.objects.filter((o) => { if (o.locked || !o.visible) return false; const b = bbox(o, s.spriteCache[o.sprite]); return b.x < x1 && b.x + b.w > x0 && b.y < y1 && b.y + b.h > y0; }).map((o) => o.id);
      set({ sceneSel: ids });
      return;
    }
    if (dr.kind === 'move') {
      let dx = Math.round(p.x - dr.sx), dy = Math.round(p.y - dr.sy);
      if (e.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
      const grid = s.snap ? s.scene.grid || 8 : 1;
      const objects = dr.base!.objects.map((o) => {
        const og = dr.orig[o.id]; if (!og) return o;
        let nx = og.x + dx, ny = og.y + dy;
        if (grid > 1) { nx = Math.round(nx / grid) * grid; ny = Math.round(ny / grid) * grid; }
        return { ...o, x: nx, y: ny };
      });
      // first move records history, later moves replace in place
      sceneCommit({ ...dr.base!, objects }, !dr.committed);
      dr.committed = true;
    }
  };

  const onUp = () => { const dr = drag.current; drag.current = null; if (dr?.kind === 'marquee') set({}); };

  const onWheel = (e: React.WheelEvent) => {
    if (e.ctrlKey || e.metaKey) {
      const s = get(); const nz = Math.max(0.05, Math.min(16, s.sceneZoom * Math.pow(1.0025, -e.deltaY)));
      set({ sceneZoom: Math.round(nz * 1000) / 1000 });
    } else { view.current.panX -= e.deltaX; view.current.panY -= e.deltaY; }
  };

  const onDrop = (e: React.DragEvent) => {
    const path = e.dataTransfer.getData('application/x-sprite');
    if (!path) return;
    e.preventDefault();
    const p = toScene(e);
    const d = get().spriteCache[path];
    addSpriteToScene(path, Math.round(p.x - (d?.width || 16) / 2), Math.round(p.y - (d?.height || 16) / 2));
  };

  useEffect(() => {
    const kd = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.closest?.('.xterm')) return;
      if (e.code === 'Space') { space.current = true; return; }
      const s = get(); if (!s.scene || get().view !== 'scene') return;
      const step = e.shiftKey ? (s.scene.grid || 8) : 1;
      const mv: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
      if (mv[e.key] && s.sceneSel.length) {
        e.preventDefault();
        sceneCommit({ ...s.scene, objects: s.scene.objects.map((o) => (s.sceneSel.includes(o.id) && !o.locked ? { ...o, x: o.x + mv[e.key][0], y: o.y + mv[e.key][1] } : o)) });
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && s.sceneSel.length) { e.preventDefault(); deleteSel(); }
      if (e.key === 'Escape') set({ sceneSel: [] });
      if ((e.metaKey || e.ctrlKey) && e.key === 'd') { e.preventDefault(); duplicateSel(); }
      if ((e.metaKey || e.ctrlKey) && e.key === 'a') { e.preventDefault(); set({ sceneSel: s.scene.objects.filter((o) => !o.locked).map((o) => o.id) }); }
      if (e.key === '0' && !e.metaKey) fit();
      if (e.key === 'Enter') set({ scenePlaying: !s.scenePlaying });
    };
    const ku = (e: KeyboardEvent) => { if (e.code === 'Space') space.current = false; };
    window.addEventListener('keydown', kd); window.addEventListener('keyup', ku);
    return () => { window.removeEventListener('keydown', kd); window.removeEventListener('keyup', ku); };
  }, []);

  return (
    <canvas ref={ref} className="main" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onWheel={onWheel}
      onDragOver={(e) => { if (e.dataTransfer.types.includes('application/x-sprite')) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } }} onDrop={onDrop}
      onDoubleClick={(e) => { const p = toScene(e); const o = hit(p.x, p.y); if (o) openSprite(o.sprite); }}
      onContextMenu={(e) => {
        e.preventDefault();
        const p = toScene(e); const o = hit(p.x, p.y);
        if (o && !get().sceneSel.includes(o.id)) set({ sceneSel: [o.id] });
        if (!get().sceneSel.length) return;
        openMenu(e, [
          { label: 'Edit sprite', onClick: () => o && openSprite(o.sprite) },
          { label: 'Duplicate', sc: '⌘D', onClick: duplicateSel },
          { label: 'Bring to front', onClick: () => reorder('front') }, { label: 'Send to back', onClick: () => reorder('back') },
          { label: 'Flip horizontally', onClick: () => patchSel((x) => ({ flipX: !x.flipX })) },
          { label: 'Lock', onClick: () => patchSel((x) => ({ locked: !x.locked })) },
          { sep: true }, { label: 'Delete', danger: true, sc: '⌫', onClick: deleteSel },
        ]);
      }} />
  );
}

function rr(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath(); (g as any).roundRect ? (g as any).roundRect(x, y, w, h, r) : g.rect(x, y, w, h);
}
function pill(g: CanvasRenderingContext2D, text: string, x: number, y: number, vertical = false) {
  g.save();
  g.font = '600 11px -apple-system, BlinkMacSystemFont, "SF Pro Text", Inter, sans-serif';
  const w = g.measureText(text).width + 18, h = 22;
  g.translate(x, y); if (vertical) g.rotate(-Math.PI / 2);
  g.fillStyle = 'rgba(30,30,30,.92)'; rr(g, 0, 0, w, h, 11); g.fill();
  g.fillStyle = '#f5f5f7'; g.textBaseline = 'middle'; g.fillText(text, 9, h / 2 + .5);
  g.restore();
}

// ---------------------------------------------------------------------------------------
// Scene commands

export function patchSel(fn: (o: SceneObject) => Partial<SceneObject>) {
  const s = get(); if (!s.scene) return;
  sceneCommit({ ...s.scene, objects: s.scene.objects.map((o) => (s.sceneSel.includes(o.id) ? { ...o, ...fn(o) } : o)) });
}
export function deleteSel() {
  const s = get(); if (!s.scene) return;
  sceneCommit({ ...s.scene, objects: s.scene.objects.filter((o) => !s.sceneSel.includes(o.id)) });
  set({ sceneSel: [] });
}
export function duplicateSel() {
  const s = get(); if (!s.scene) return;
  const copies = s.scene.objects.filter((o) => s.sceneSel.includes(o.id)).map((o) => ({ ...o, id: uid('obj'), name: o.name, x: o.x + 8, y: o.y + 8 }));
  sceneCommit({ ...s.scene, objects: [...s.scene.objects, ...copies] });
  set({ sceneSel: copies.map((c) => c.id) });
}
export function reorder(where: 'front' | 'back' | 'up' | 'down') {
  const s = get(); if (!s.scene) return;
  const objs = s.scene.objects.slice();
  const sel = objs.filter((o) => s.sceneSel.includes(o.id)), rest = objs.filter((o) => !s.sceneSel.includes(o.id));
  let out: SceneObject[];
  if (where === 'front') out = [...rest, ...sel];
  else if (where === 'back') out = [...sel, ...rest];
  else {
    out = objs;
    const idxs = objs.map((o, i) => (s.sceneSel.includes(o.id) ? i : -1)).filter((i) => i >= 0);
    if (where === 'up') for (const i of idxs.reverse()) { if (i < out.length - 1) [out[i], out[i + 1]] = [out[i + 1], out[i]]; }
    else for (const i of idxs) { if (i > 0) [out[i], out[i - 1]] = [out[i - 1], out[i]]; }
  }
  sceneCommit({ ...s.scene, objects: out });
}

// ---------------------------------------------------------------------------------------
// Scene bottom bar (mirrors the reference: Snap · Duplicate · Flip · Front · Back · Hide · Delete)

export function SceneBottomBar() {
  const snap = useStore((s) => s.snap), playing = useStore((s) => s.scenePlaying), sel = useStore((s) => s.sceneSel), grid = useStore((s) => s.sceneGrid);
  const tree = useStore((s) => s.tree);
  const outside = useStore((s) => s.showOutside);
  const none = !sel.length;
  const items: [string, React.ReactNode, () => void][] = [
    ['Duplicate', <I.duplicate size={17} />, duplicateSel], ['Flip', <I.flipH size={17} />, () => patchSel((o) => ({ flipX: !o.flipX }))],
    ['Bring to front', <I.front size={17} />, () => reorder('front')], ['Send to back', <I.backward size={17} />, () => reorder('back')],
    ['Hide', <I.eyeOff size={17} />, () => patchSel((o) => ({ visible: !o.visible }))], ['Lock', <I.lock size={17} />, () => patchSel((o) => ({ locked: !o.locked }))], ['Delete', <I.trash size={17} />, deleteSel],
  ];
  const addMenu = (e: React.MouseEvent) => {
    const sprites = flatten(tree).filter((n) => n.kind === 'sprite');
    openMenu((e.currentTarget as HTMLElement).getBoundingClientRect(), sprites.map((n) => ({ label: n.path.replace(/\.sprite\.json$/, ''), onClick: () => addSpriteToScene(n.path) })));
  };
  return (
    <div className="toolbar" onPointerDown={(e) => e.stopPropagation()}>
      <button className="tbar-btn" onClick={addMenu} title="Add sprite"><I.plusCircle size={17} /></button>
      <span className="tbar-sep" />
      {items.map(([l, ic, fn]) => <button key={l} className="tbar-btn" onClick={fn} disabled={none} title={l}>{ic}</button>)}
      <span className="tbar-sep" />
      <button className={'tbar-btn ' + (snap ? 'on' : '')} onClick={() => set({ snap: !snap })} title="Snap to grid"><I.magnet size={17} /></button>
      <button className={'tbar-btn ' + (grid ? 'on' : '')} onClick={() => set({ sceneGrid: !grid })} title="Show grid"><I.grid size={17} /></button>
      <button className={'tbar-btn ' + (outside ? 'on' : '')} onClick={() => set({ showOutside: !outside })} title="Show objects outside the viewport"><I.fit size={17} /></button>
      <span className="tbar-sep" />
      <button className={'tbar-btn ' + (playing ? 'on' : '')} onClick={() => set({ scenePlaying: !playing })} title="Play animations">{playing ? <I.pauseFill size={15} /> : <I.playFill size={15} />}</button>
    </div>
  );
}

// ---------------------------------------------------------------------------------------
// Scene inspector

export function SceneInspector({ style }: { style?: React.CSSProperties }) {
  const scene = useStore((s) => s.scene);
  const sel = useStore((s) => s.sceneSel);
  const cache = useStore((s) => s.spriteCache);
  const tree = useStore((s) => s.tree);
  if (!scene) return null;
  const selected = scene.objects.filter((o) => sel.includes(o.id));
  const o = selected.length === 1 ? selected[0] : null;
  const d = o ? cache[o.sprite] : null;
  const upd = (patch: Partial<SceneDoc>) => sceneCommit({ ...scene, ...patch });
  const sprites = flatten(tree).filter((n) => n.kind === 'sprite');
  return (
    <div className="side" style={style}>
      <div className="card grow">
      <div className="card-h">{o ? 'Object' : 'Scene'}</div>
      <div className="scroll">
        {o ? (
          <div className="section">
            <div className="section-t">Object<span className="grow" /><button className="btn ghost" style={{ height: 22, fontSize: 11 }} onClick={() => openSprite(o.sprite)}>Edit sprite</button></div>
            <div className="row"><label>Name</label><div className="field"><input value={o.name} onChange={(e) => patchSel(() => ({ name: e.target.value }))} /></div></div>
            <div className="row"><label>Sprite</label><div className="field"><select value={o.sprite} onChange={(e) => { patchSel(() => ({ sprite: e.target.value })); import('../store').then((m) => m.loadSceneSprites(get().scene!)); }}>
              {sprites.map((n) => <option key={n.path} value={n.path}>{n.path.replace(/\.sprite\.json$/, '')}</option>)}</select></div></div>
            <div className="row"><label>Position</label><NumField k="X" value={o.x} onCommit={(x) => patchSel(() => ({ x }))} /><NumField k="Y" value={o.y} onCommit={(y) => patchSel(() => ({ y }))} /></div>
            <div className="row"><label>Scale</label>
              <div className="seg" style={{ flex: 1 }}>{[1, 2, 3, 4].map((k) => <button key={k} className={o.scale === k ? 'on' : ''} onClick={() => patchSel(() => ({ scale: k }))}>{k}×</button>)}</div>
            </div>
            <div className="row"><label>Flip</label>
              <div className="seg" style={{ flex: 1 }}><button className={o.flipX ? 'on' : ''} onClick={() => patchSel((x) => ({ flipX: !x.flipX }))}><I.flipH size={14} />H</button><button className={o.flipY ? 'on' : ''} onClick={() => patchSel((x) => ({ flipY: !x.flipY }))}><I.flipV size={14} />V</button></div>
            </div>
            <div className="row"><label>Opacity</label><input type="range" className="slider" min={0} max={100} value={Math.round(o.opacity * 100)} onChange={(e) => patchSel(() => ({ opacity: +e.target.value / 100 }))} /><span className="mono" style={{ width: 34, textAlign: 'right' }}>{Math.round(o.opacity * 100)}%</span></div>
            {d && (
              <div className="row"><label>Animation</label><div className="field"><select value={o.animation || ''} onChange={(e) => patchSel(() => ({ animation: e.target.value || null }))}>
                <option value="">{d.frames.length > 1 ? 'All frames' : 'Static'}</option>
                {d.tags.map((t) => <option key={t.name}>{t.name}</option>)}</select></div>
                <button className={'ib xs ' + (o.playing ? 'on' : '')} onClick={() => patchSel((x) => ({ playing: !x.playing }))}>{o.playing ? <I.pauseFill size={11} /> : <I.playFill size={11} />}</button>
              </div>
            )}
            <div className="row"><label>Visible</label><Toggle on={o.visible} onChange={(v) => patchSel(() => ({ visible: v }))} /><span className="spacer" /><label style={{ width: 'auto' }}>Locked</label><Toggle on={o.locked} onChange={(v) => patchSel(() => ({ locked: v }))} /></div>
            {d && <div className="faint" style={{ fontSize: 11 }}>{d.width}×{d.height} px · {d.frames.length} frame{d.frames.length > 1 ? 's' : ''}</div>}
          </div>
        ) : (
          <div className="section">
            <div className="section-t">Viewport</div>
            <div className="row"><label>Device</label><div className="field"><select value={scene.viewport.preset} onChange={(e) => { const p = VIEWPORT_PRESETS.find((x: any) => x.id === e.target.value); upd({ viewport: p ? { preset: p.id, width: p.width, height: p.height } : { ...scene.viewport, preset: 'custom' } }); }}>
              {VIEWPORT_PRESETS.filter((p: any) => !p.legacy || p.id === scene.viewport.preset).map((p: any) => <option key={p.id} value={p.id}>{p.name} ({p.width}×{p.height})</option>)}
              <option value="custom">Custom</option></select></div></div>
            <div className="row"><label>Size</label>
              <NumField k="W" value={scene.viewport.width} min={16} max={4096} onCommit={(w) => upd({ viewport: { preset: 'custom', width: w, height: scene.viewport.height } })} />
              <NumField k="H" value={scene.viewport.height} min={16} max={4096} onCommit={(h) => upd({ viewport: { preset: 'custom', width: scene.viewport.width, height: h } })} />
            </div>
            <div className="row"><label>Fill</label><div className="field"><input type="color" value={scene.background.slice(0, 7)} onChange={(e) => upd({ background: e.target.value })} style={{ width: 22, height: 20, padding: 0, border: 0, background: 'none' }} /><input value={scene.background} onChange={(e) => upd({ background: e.target.value })} className="mono" /></div></div>
            <div className="row"><label>Grid</label><NumField value={scene.grid} unit="px" min={1} max={256} onCommit={(grid) => upd({ grid })} /></div>
            <div className="faint" style={{ fontSize: 11, lineHeight: 1.5, marginTop: 8 }}>Drag sprites from Assets onto the screen. ⌥-drag duplicates, arrows nudge, ⇧ snaps to the grid, double-click edits a sprite.</div>
          </div>
        )}
        <div className="section">
          <div className="section-t">Objects<span className="faint" style={{ textTransform: 'none', fontWeight: 400 }}>{scene.objects.length}</span><span className="grow" />
            <button className="ib xs" onClick={() => reorder('up')} disabled={!sel.length} title="Move up"><I.arrowUp size={13} /></button>
            <button className="ib xs" onClick={() => reorder('down')} disabled={!sel.length} title="Move down"><I.arrowUp size={13} style={{ transform: 'rotate(180deg)' }} /></button>
          </div>
          {scene.objects.slice().reverse().map((ob) => (
            <div key={ob.id} className={'layer-row ' + (sel.includes(ob.id) ? 'sel' : '')} onClick={(e) => set({ sceneSel: e.shiftKey ? [...sel, ob.id] : [ob.id] })}>
              <span className="lname" style={{ opacity: ob.visible ? 1 : .45 }}>{ob.name}</span>
              <span className="faint mono" style={{ fontSize: 10 }}>{ob.x},{ob.y}</span>
              <button className="ib xs" style={{ opacity: ob.locked ? 1 : .35 }} onClick={(e) => { e.stopPropagation(); upd({ objects: scene.objects.map((x) => (x.id === ob.id ? { ...x, locked: !x.locked } : x)) }); }}>{ob.locked ? <I.lock size={12} /> : <I.unlock size={12} />}</button>
              <button className="ib xs" onClick={(e) => { e.stopPropagation(); upd({ objects: scene.objects.map((x) => (x.id === ob.id ? { ...x, visible: !x.visible } : x)) }); }}>{ob.visible ? <I.eye size={12} /> : <I.eyeOff size={12} />}</button>
            </div>
          ))}
        </div>
      </div>
      </div>
    </div>
  );
}
