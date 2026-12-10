import React from 'react';
import { useStore, set, get, fitZoom } from '../store';
import { I } from './Icons';
import { ZOOMS, stepZoom } from './SpriteCanvas';

/**
 * Floating vertical zoom slider on the right of the canvas: + / slider / − / percentage / fit.
 * The slider is logarithmic so small zooms (a Full HD scene at 20%) get as much travel as big
 * ones. Sprite zoom snaps to whole steps so pixels stay square; scene zoom is continuous.
 */
const RANGE = { sprite: [0.25, 64], scene: [0.05, 16] } as const;

export default function ZoomControl() {
  const view = useStore((s) => s.view);
  const z = useStore((s) => (s.view === 'sprite' ? s.zoom : s.sceneZoom));
  const [lo, hi] = RANGE[view === "sprite" ? "sprite" : "scene"];
  const toT = (v: number) => Math.round((Math.log(v / lo) / Math.log(hi / lo)) * 1000);
  const fromT = (t: number) => lo * Math.pow(hi / lo, t / 1000);

  const apply = (v: number) => {
    if (view === 'sprite') {
      const snap = ZOOMS.reduce((a, b) => (Math.abs(Math.log(b / v)) < Math.abs(Math.log(a / v)) ? b : a));
      const s = get(); const k = snap / s.zoom;
      set({ zoom: snap, pan: { x: s.pan.x * k, y: s.pan.y * k } });
    } else set({ sceneZoom: Math.round(Math.max(lo, Math.min(hi, v)) * 1000) / 1000 });
  };
  const step = (dir: 1 | -1) => {
    if (view === 'sprite') apply(stepZoom(get().zoom, dir));
    else apply(get().sceneZoom * (dir > 0 ? 1.25 : 0.8));
  };
  const fit = () => (view === 'sprite' ? fitZoom() : window.dispatchEvent(new Event('scene:fit')));
  const pct = Math.round(z * 100);

  return (
    <div className="zoomctl" onPointerDown={(e) => e.stopPropagation()} onWheel={(e) => e.stopPropagation()}>
      <button className="zc-btn" onClick={() => step(1)} title="Zoom in (+)"><I.plus size={14} /></button>
      <div className="zc-track">
        <input type="range" min={0} max={1000} value={toT(z)} onChange={(e) => apply(fromT(+e.target.value))} aria-label="Zoom" title={`${pct}%`} />
      </div>
      <button className="zc-btn" onClick={() => step(-1)} title="Zoom out (−)"><I.minus size={14} /></button>
      <button className="zc-pct" onClick={() => apply(1)} title="Actual size (100%)">{pct}%</button>
      <button className="zc-btn" onClick={fit} title="Fit to screen (0)"><I.fit size={14} /></button>
    </div>
  );
}
