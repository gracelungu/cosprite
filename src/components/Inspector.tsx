import React, { useEffect, useRef, useState } from 'react';
import { useStore, set, get, commit } from '../store';
import { I } from './Icons';
import * as A from '../actions';
import * as ops from '../lib/ops';
import { css } from './ColorPopover';
import { openMenu, showDialog } from './Menu';
import { PALETTES } from '../lib/palettes';
import { fromHex, toHex } from '../../shared/spritefmt.js';
import { stepZoom } from './SpriteCanvas';

export function NumField({ k, value, onCommit, unit, min, max, width }: { k?: string; value: number; onCommit: (v: number) => void; unit?: string; min?: number; max?: number; width?: number }) {
  const [v, setV] = useState(String(value));
  const [focus, setFocus] = useState(false);
  useEffect(() => { if (!focus) setV(String(value)); }, [value, focus]);
  const done = () => { const n = Number(v); if (Number.isFinite(n)) onCommit(Math.max(min ?? -Infinity, Math.min(max ?? Infinity, n))); else setV(String(value)); };
  return (
    <div className="field" style={width ? { flex: 'none', width } : undefined}>
      {k && <span className="k">{k}</span>}
      <input value={focus ? v : String(value)} onFocus={(e) => { setFocus(true); setV(String(value)); e.target.select(); }} onBlur={() => { setFocus(false); done(); }}
        onChange={(e) => setV(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); const n = (Number(v) || 0) + (e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 10 : 1); setV(String(n)); onCommit(Math.max(min ?? -Infinity, Math.min(max ?? Infinity, n))); }
        }} />
      {unit && <span className="u">{unit}</span>}
    </div>
  );
}

export function Toggle({ on, onChange }: { on: boolean; onChange: (v: boolean) => void }) {
  return <button className={'toggle ' + (on ? 'on' : '')} onClick={() => onChange(!on)} />;
}

function CelThumb({ cel, w, h, tick }: { cel: Uint32Array | null; w: number; h: number; tick?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current!; c.width = w; c.height = h;
    const g = c.getContext('2d')!; g.clearRect(0, 0, w, h);
    if (!cel) return;
    const img = g.createImageData(w, h); new Uint32Array(img.data.buffer).set(cel); g.putImageData(img, 0, 0);
  }, [cel, w, h, tick]);
  return <canvas ref={ref} className="layer-thumb checker" style={{ objectFit: 'contain' }} />;
}

export default function Inspector({ style }: { style?: React.CSSProperties }) {
  const doc = useStore((s) => s.doc);
  const s = useStore();
  const [renaming, setRenaming] = useState<number | null>(null);
  if (!doc) return null;
  const L = doc.layers[s.layer];
  const palette = doc.palette.length ? doc.palette : ops.usedColors(doc);
  const tool = s.tool;
  const toolName: Record<string, string> = { pencil: 'Pencil', eraser: 'Eraser', fill: 'Fill', line: 'Line', rect: 'Rectangle', ellipse: 'Ellipse', picker: 'Eyedropper', select: 'Select', move: 'Move', hand: 'Hand' };

  return (
    <div className="side" style={style}>
      <div className="card layers-card">
          <div className="card-h">Layers<span className="grow" />
            <button className="ib xs" title="New layer" onClick={A.addLayer}><I.plus size={14} /></button>
            <button className="ib xs" title="Duplicate layer" onClick={A.duplicateLayer}><I.duplicate size={14} /></button>
            <button className="ib xs" title="Delete layer" onClick={A.deleteLayer} disabled={doc.layers.length < 2}><I.trash size={14} /></button>
          </div>
          <div className="layer-list">
          {doc.layers.map((_, i) => doc.layers.length - 1 - i).map((li) => {
            const layer = doc.layers[li];
            return (
              <div key={layer.id} className={'layer-row ' + (li === s.layer ? 'sel' : '')} onClick={() => set({ layer: li })} onDoubleClick={() => setRenaming(li)}
                onContextMenu={(e) => { e.preventDefault(); set({ layer: li }); openMenu(e, [
                  { label: 'Rename', onClick: () => setRenaming(li) }, { label: 'Duplicate', onClick: A.duplicateLayer },
                  { label: 'Move up', onClick: () => A.moveLayer(1) }, { label: 'Move down', onClick: () => A.moveLayer(-1) },
                  { label: 'Merge down', disabled: li === 0, onClick: A.mergeDown }, { sep: true },
                  { label: 'Delete', danger: true, disabled: doc.layers.length < 2, onClick: A.deleteLayer },
                ]); }}>
                <CelThumb cel={layer.cels[s.frame]} w={doc.width} h={doc.height} tick={s.renderTick} />
                {renaming === li ? (
                  <input className="lname" autoFocus defaultValue={layer.name} onBlur={(e) => { commit(ops.updateLayer(get().doc!, li, { name: e.target.value || layer.name })); setRenaming(null); }}
                    onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') setRenaming(null); e.stopPropagation(); }} />
                ) : <span className="lname" style={{ opacity: layer.visible ? 1 : 0.45 }}>{layer.name}</span>}
                <button className="ib xs" onClick={(e) => { e.stopPropagation(); commit(ops.updateLayer(doc, li, { locked: !layer.locked })); }} style={{ opacity: layer.locked ? 1 : 0.35 }}>{layer.locked ? <I.lock size={13} /> : <I.unlock size={13} />}</button>
                <button className="ib xs" onClick={(e) => { e.stopPropagation(); commit(ops.updateLayer(doc, li, { visible: !layer.visible })); }}>{layer.visible ? <I.eye size={13} /> : <I.eyeOff size={13} />}</button>
              </div>
            );
          })}
          </div>
          {L && (
            <div className="row layer-opacity"><label>Opacity</label>
              <input type="range" className="slider" min={0} max={100} value={Math.round(L.opacity * 100)} onChange={(e) => commit(ops.updateLayer(get().doc!, s.layer, { opacity: +e.target.value / 100 }), false)} onPointerDown={() => commit(get().doc!)} />
              <span className="mono" style={{ width: 34, textAlign: 'right' }}>{Math.round(L.opacity * 100)}%</span>
            </div>
          )}
        </div>

      <div className="card grow">
      <div className="card-h">Properties</div>
      <div className="scroll">
        <div className="section">
          <div className="section-t">{toolName[tool]}</div>
          {(tool === 'pencil' || tool === 'eraser' || tool === 'line' || tool === 'rect' || tool === 'ellipse') && (
            <div className="row"><label>Size</label><input type="range" className="slider" min={1} max={16} value={s.brush} onChange={(e) => set({ brush: +e.target.value })} /><span className="mono" style={{ width: 28, textAlign: 'right' }}>{s.brush}px</span></div>
          )}
          {tool === 'pencil' && <div className="row"><label style={{ flex: 1, width: 'auto' }}>Pixel-perfect strokes</label><Toggle on={s.pixelPerfect} onChange={(v) => set({ pixelPerfect: v })} /></div>}
          {tool === 'fill' && <div className="row"><label style={{ flex: 1, width: 'auto' }}>Contiguous <span className="faint">(⇧ for all)</span></label><Toggle on={s.contiguous} onChange={(v) => set({ contiguous: v })} /></div>}
          {(tool === 'rect' || tool === 'ellipse') && <div className="row"><label style={{ flex: 1, width: 'auto' }}>Filled <span className="faint">(⌥ inverts)</span></label><Toggle on={s.filled} onChange={(v) => set({ filled: v })} /></div>}
          <div className="row"><label style={{ flex: 1, width: 'auto' }}>Mirror X / Y</label>
            <div className="seg"><button className={s.mirrorX ? 'on' : ''} onClick={() => set({ mirrorX: !s.mirrorX })}>X</button><button className={s.mirrorY ? 'on' : ''} onClick={() => set({ mirrorY: !s.mirrorY })}>Y</button></div>
          </div>
          {s.selection && (
            <div className="row" style={{ marginTop: 10, flexWrap: 'wrap' }}>
              <button className="btn" onClick={() => A.flip('h')}><I.flipH size={14} />Flip H</button>
              <button className="btn" onClick={() => A.flip('v')}><I.flipV size={14} />Flip V</button>
              <button className="btn" onClick={A.clearSelection}><I.trash size={14} />Clear</button>
              <button className="btn ghost" onClick={A.deselect}>Deselect</button>
            </div>
          )}
        </div>

        <div className="section">
          <div className="section-t">Canvas<span className="grow" /><button className="ib xs" title="More" onClick={(e) => openMenu(e, [
            { label: 'Flip all frames horizontally', onClick: () => A.flip('h', true) },
            { label: 'Flip all frames vertically', onClick: () => A.flip('v', true) },
            { label: 'Rotate cel 90° clockwise', onClick: () => A.rotate(true) },
            { label: 'Rotate cel 90° counter-clockwise', onClick: () => A.rotate(false) },
            { sep: true },
            { label: 'Scale ×2 (nearest)', onClick: () => A.resize(doc.width * 2, doc.height * 2, true) },
            { label: 'Scale ×½ (nearest)', onClick: () => A.resize(Math.max(1, doc.width >> 1), Math.max(1, doc.height >> 1), true) },
            { label: 'Trim to content', onClick: A.trimToContent },
          ])}><I.more size={14} /></button></div>
          <div className="row"><label>Size</label>
            <NumField k="W" value={doc.width} min={1} max={1024} onCommit={(w) => w !== doc.width && A.resize(w, doc.height)} />
            <NumField k="H" value={doc.height} min={1} max={1024} onCommit={(h) => h !== doc.height && A.resize(doc.width, h)} />
          </div>
          <div className="row"><label>Pivot</label>
            <NumField k="X" value={doc.pivot.x} onCommit={(x) => commit({ ...doc, pivot: { ...doc.pivot, x } })} />
            <NumField k="Y" value={doc.pivot.y} onCommit={(y) => commit({ ...doc, pivot: { ...doc.pivot, y } })} />
          </div>
          <div className="row"><label>Zoom</label>
            <button className="ib xs" onClick={() => set({ zoom: stepZoom(s.zoom, -1) })}><I.minus size={13} /></button>
            <span className="mono" style={{ flex: 1, textAlign: 'center' }}>{s.zoom * 100}%</span>
            <button className="ib xs" onClick={() => set({ zoom: stepZoom(s.zoom, 1) })}><I.plus size={13} /></button>
          </div>
          <div className="row"><label>Grid</label>
            <button className={'btn ' + (s.showGrid ? 'primary' : '')} style={{ flex: 1 }} onClick={() => set({ showGrid: !s.showGrid })}>Pixels</button>
            <div className="field"><span className="u">Tiles</span><select value={s.showTileGrid} onChange={(e) => set({ showTileGrid: +e.target.value })}>
              {[0, 8, 16, 32, 64].map((t) => <option key={t} value={t}>{t ? `${t}×${t}` : 'Off'}</option>)}</select></div>
          </div>
        </div>

        <div className="section">
          <div className="section-t">Frame {s.frame + 1}<span className="grow" /><button className="ib xs" title="Add animation tag" onClick={A.addTag}><I.tag size={14} /></button></div>
          <div className="row"><label>Duration</label><NumField value={doc.frames[s.frame]?.duration ?? 100} unit="ms" min={10} max={10000} onCommit={(v) => commit(ops.setFrameDuration(doc, s.selFrames.length > 1 ? s.selFrames : s.frame, v))} /></div>
          <div className="row"><label>All frames</label>
            <NumField value={Math.round(1000 / (doc.frames.reduce((a, f) => a + f.duration, 0) / doc.frames.length))} unit="fps" min={1} max={60} onCommit={(fps) => commit(ops.setFrameDuration(doc, doc.frames.map((_, i) => i), 1000 / fps))} />
          </div>
          {doc.tags.map((t, i) => (
            <div key={i} style={{ background: 'var(--bg-2)', borderRadius: 8, padding: 8, marginTop: 8 }}>
              <div className="row">
                <span className="dot" style={{ background: t.color, width: 10, height: 10 }} />
                <div className="field"><input value={t.name} onChange={(e) => commit({ ...doc, tags: doc.tags.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) }, false)} /></div>
                <button className="ib xs" onClick={() => commit({ ...doc, tags: doc.tags.filter((_, j) => j !== i) })}><I.trash size={13} /></button>
              </div>
              <div className="row">
                <NumField k="⟵" value={t.from + 1} min={1} max={doc.frames.length} onCommit={(v) => commit({ ...doc, tags: doc.tags.map((x, j) => (j === i ? { ...x, from: v - 1 } : x)) })} />
                <NumField k="⟶" value={t.to + 1} min={1} max={doc.frames.length} onCommit={(v) => commit({ ...doc, tags: doc.tags.map((x, j) => (j === i ? { ...x, to: v - 1 } : x)) })} />
                <div className="field"><select value={t.direction} onChange={(e) => commit({ ...doc, tags: doc.tags.map((x, j) => (j === i ? { ...x, direction: e.target.value as any } : x)) })}>
                  <option value="forward">→</option><option value="reverse">←</option><option value="pingpong">↔</option></select></div>
              </div>
            </div>
          ))}
        </div>

        <div className="section">
          <div className="section-t">Palette<span className="faint" style={{ textTransform: 'none', fontWeight: 400 }}>{palette.length} colours</span><span className="grow" />
            <button className="ib xs" title="Palette options" onClick={(e) => openMenu(e, [
              { label: 'Add current colour', onClick: () => { if (!palette.includes(s.primary)) commit({ ...doc, palette: [...palette, s.primary] }); } },
              { label: 'Rebuild from pixels', onClick: () => commit({ ...doc, palette: ops.usedColors(doc) }) },
              { sep: true },
              ...Object.keys(PALETTES).map((k) => ({ label: 'Load ' + k, onClick: () => commit({ ...doc, palette: PALETTES[k].map((h) => fromHex(h)) }) })),
            ])}><I.more size={14} /></button>
          </div>
          <div className="pal">
            {palette.map((c, i) => (
              <div key={i} className={'pc checker ' + (c === s.primary ? 'on' : '')} title={toHex(c)} onClick={() => set({ primary: c })}
                onContextMenu={(e) => { e.preventDefault(); openMenu(e, [
                  { label: 'Use as secondary', onClick: () => set({ secondary: c }) },
                  { label: 'Replace with current colour everywhere', onClick: () => commit(ops.replaceColor(doc, c, s.primary)) },
                  { label: 'Remove from palette', onClick: () => commit({ ...doc, palette: palette.filter((x) => x !== c) }) },
                ]); }}>
                <div style={{ position: 'absolute', inset: 0, borderRadius: 6, background: css(c) }} />
              </div>
            ))}
            <div className="pc" style={{ background: 'var(--raised)', display: 'grid', placeItems: 'center' }} onClick={() => set({ colorsOpen: true })}><I.plus size={12} /></div>
          </div>
        </div>
      </div>
      </div>
    </div>
  );
}

export { showDialog };
