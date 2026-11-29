import React, { useMemo, useRef, useState } from 'react';
import { useStore, set, get, commit } from '../store';
import { I } from './Icons';
import { colorGrid, hsvToRgb, rgbToHsv, PALETTES } from '../lib/palettes';
import { fromHex, toHex, pack, unpack } from '../../shared/spritefmt.js';
import { usedColors } from '../lib/ops';

export const css = (v: number) => { const { r, g, b, a } = unpack(v); return `rgba(${r},${g},${b},${a / 255})`; };
export const cssOpaque = (v: number) => { const { r, g, b } = unpack(v); return `rgb(${r},${g},${b})`; };

export default function ColorPopover({ style }: { style?: React.CSSProperties }) {
  const [tab, setTab] = useState<'grid' | 'spectrum' | 'sliders'>(() => (localStorage.getItem('colorTab') as any) || 'grid');
  const primary = useStore((s) => s.primary);
  const doc = useStore((s) => s.doc);
  const recent = useStore((s) => s.recentColors);
  const { r, g, b, a } = unpack(primary);
  const setColor = (v: number) => set({ primary: v >>> 0 });
  const setRGB = (rr: number, gg: number, bb: number) => setColor(pack(rr, gg, bb, a || 255));
  const grid = useMemo(colorGrid, []);
  const hex = toHex(primary).slice(1, 7);
  const choose = (t: typeof tab) => { setTab(t); try { localStorage.setItem('colorTab', t); } catch {} };

  const palette = doc ? (doc.palette.length ? doc.palette : usedColors(doc).slice(0, 32)) : [];
  const addToPalette = () => {
    const d = get().doc; if (!d) return;
    const base = d.palette.length ? d.palette : usedColors(d);
    if (base.includes(primary)) return;
    commit({ ...d, palette: [...base, primary] });
  };

  return (
    <div className="panel colors" style={style} onPointerDown={(e) => e.stopPropagation()}>
      <h3>Colors<button className="ib sm" onClick={() => set({ colorsOpen: false })}><I.close size={14} /></button></h3>
      <div className="seg big">
        <button className={tab === 'grid' ? 'on' : ''} onClick={() => choose('grid')}>Grid</button>
        <button className={tab === 'spectrum' ? 'on' : ''} onClick={() => choose('spectrum')}>Spectrum</button>
        <button className={tab === 'sliders' ? 'on' : ''} onClick={() => choose('sliders')}>Sliders</button>
      </div>
      {tab === 'grid' && (
        <div className="cgrid">
          {grid.flat().map((h, i) => (
            <div key={i} style={{ background: h }} className={h.slice(1) === hex ? 'on' : ''} onClick={() => setColor(fromHex(h + (a.toString(16).padStart(2, '0'))))} />
          ))}
        </div>
      )}
      {tab === 'spectrum' && <Spectrum r={r} g={g} b={b} onChange={setRGB} />}
      {tab === 'sliders' && (
        <div style={{ margin: '14px 0 6px' }}>
          {([['R', r], ['G', g], ['B', b]] as const).map(([k, v], i) => (
            <div className="slider-row" key={k}>
              <span>{k}</span>
              <input type="range" className="slider" min={0} max={255} value={v} onChange={(e) => { const n = [r, g, b]; n[i] = +e.target.value; setRGB(n[0], n[1], n[2]); }}
                style={{ background: `linear-gradient(90deg, rgb(${i === 0 ? 0 : r},${i === 1 ? 0 : g},${i === 2 ? 0 : b}), rgb(${i === 0 ? 255 : r},${i === 1 ? 255 : g},${i === 2 ? 255 : b}))` }} />
              <div className="field num"><input value={v} onChange={(e) => { const n = [r, g, b]; n[i] = Math.max(0, Math.min(255, +e.target.value || 0)); setRGB(n[0], n[1], n[2]); }} /></div>
            </div>
          ))}
          <div className="row"><label style={{ width: 30 }}>Hex</label><div className="field"><span className="u">#</span><HexInput value={hex} onChange={(h) => setColor(fromHex(h + a.toString(16).padStart(2, '0')))} /></div></div>
        </div>
      )}
      <div className="section-t" style={{ marginTop: 4, marginBottom: 8 }}>Opacity</div>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
        <Opacity color={primary} onChange={(na) => setColor(pack(r, g, b, na))} />
        <div className="oppct">{Math.round((a / 255) * 100)}%</div>
      </div>
      <div style={{ borderTop: '1px solid var(--hair)', margin: '14px -16px 14px' }} />
      <div style={{ display: 'flex', gap: 14 }}>
        <div className="cbig checker"><div style={{ position: 'absolute', inset: 0, background: css(primary) }} /></div>
        <div className="cswatches">
          {(palette.length ? palette : recent).slice(0, 9).map((c, i) => (
            <button key={i} className={'swatch ' + (c === primary ? 'on' : '')} style={{ background: css(c), color: cssOpaque(c) }} onClick={() => setColor(c)} />
          ))}
          <button className="swatch" style={{ background: 'var(--raised)', display: 'grid', placeItems: 'center' }} onClick={addToPalette} title="Add colour to sprite palette"><I.plus size={16} /></button>
        </div>
      </div>
      <div className="row" style={{ marginTop: 14 }}>
        <div className="field" style={{ flex: 1 }}><span className="u">#</span><HexInput value={hex} onChange={(h) => setColor(fromHex(h + a.toString(16).padStart(2, '0')))} /></div>
        <select className="btn" value="" onChange={(e) => {
          const d = get().doc; const p = PALETTES[e.target.value]; if (!d || !p) return;
          commit({ ...d, palette: p.map((h) => fromHex(h)) });
        }}>
          <option value="" disabled>Load palette…</option>
          {Object.keys(PALETTES).map((k) => <option key={k}>{k}</option>)}
        </select>
      </div>
    </div>
  );
}

export function HexInput({ value, onChange }: { value: string; onChange: (h: string) => void }) {
  const [v, setV] = useState(value);
  const [focus, setFocus] = useState(false);
  return (
    <input className="mono" value={focus ? v : value} onFocus={() => { setFocus(true); setV(value); }} onBlur={() => setFocus(false)}
      onChange={(e) => { const t = e.target.value.replace(/[^0-9a-f]/gi, '').slice(0, 6); setV(t); if (t.length === 6) onChange(t); }}
      onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />
  );
}

function drag(el: HTMLElement, e: React.PointerEvent, cb: (fx: number, fy: number) => void) {
  const r = el.getBoundingClientRect();
  const f = (ev: PointerEvent | React.PointerEvent) => cb(Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width)), Math.max(0, Math.min(1, (ev.clientY - r.top) / r.height)));
  f(e);
  const mv = (ev: PointerEvent) => f(ev);
  const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); };
  window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
}

function Spectrum({ r, g, b, onChange }: { r: number; g: number; b: number; onChange: (r: number, g: number, b: number) => void }) {
  const [h0, s, v] = rgbToHsv(r, g, b);
  const hueRef = useRef(h0);
  if (s > 0.01 && v > 0.01) hueRef.current = h0;
  const h = hueRef.current;
  const sq = useRef<HTMLDivElement>(null), hu = useRef<HTMLDivElement>(null);
  return (
    <>
      <div ref={sq} className="spectrum" style={{ background: `linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, hsl(${h},100%,50%))` }}
        onPointerDown={(e) => drag(sq.current!, e, (fx, fy) => onChange(...hsvToRgb(hueRef.current, fx, 1 - fy)))}>
        <div className="knob" style={{ left: `${s * 100}%`, top: `${(1 - v) * 100}%`, background: `rgb(${r},${g},${b})` }} />
      </div>
      <div ref={hu} className="hue" onPointerDown={(e) => drag(hu.current!, e, (fx) => { hueRef.current = fx * 360; onChange(...hsvToRgb(fx * 360, s || 1, v || 1)); })}>
        <div className="knob" style={{ left: `${(h / 360) * 100}%`, background: `hsl(${h},100%,50%)` }} />
      </div>
    </>
  );
}

function Opacity({ color, onChange }: { color: number; onChange: (a: number) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const { r, g, b, a } = unpack(color);
  return (
    <div ref={ref} className="optrack checker" onPointerDown={(e) => drag(ref.current!, e, (fx) => onChange(Math.round(fx * 255)))}>
      <div style={{ position: 'absolute', inset: 0, background: `linear-gradient(90deg, rgba(${r},${g},${b},0), rgb(${r},${g},${b}))` }} />
      <div className="knob" style={{ left: `calc(13px + ${(a / 255)} * (100% - 26px))`, background: `rgb(${r},${g},${b})` }} />
    </div>
  );
}
