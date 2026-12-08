import React from 'react';
import { useStore, set, get, commit } from '../store';
import { I } from './Icons';
import * as A from '../actions';
import * as ops from '../lib/ops';
import { openMenu, prompt } from './Menu';
import { compositeFrame } from '../../shared/spritefmt.js';
import { editFrameInChat } from './Generate';

export default function Timeline({ style }: { style?: React.CSSProperties }) {
  const doc = useStore((s) => s.doc);
  const frame = useStore((s) => s.frame), layer = useStore((s) => s.layer), selFrames = useStore((s) => s.selFrames);
  const playing = useStore((s) => s.playing), loop = useStore((s) => s.loop), playTag = useStore((s) => s.playTag), onion = useStore((s) => s.onion);
  const [dragFrom, setDragFrom] = React.useState<number | null>(null);
  const [dropAt, setDropAt] = React.useState<number | null>(null);
  const open = true; // lives in the bottom panel, which owns showing and hiding
  if (!doc) return null;
  const n = doc.frames.length;
  const order = doc.layers.map((_, i) => i).reverse();
  const totalMs = doc.frames.reduce((a, f) => a + f.duration, 0);

  const pickFrame = (f: number, e: React.MouseEvent) => {
    if (e.shiftKey) {
      const a = Math.min(frame, f), b = Math.max(frame, f);
      set({ selFrames: Array.from({ length: b - a + 1 }, (_, i) => a + i), frame: f, playing: false });
    } else set({ frame: f, selFrames: [], playing: false });
  };

  const frameMenu = (f: number, e: React.MouseEvent) => {
    e.preventDefault();
    set({ frame: f });
    openMenu(e, [
      { label: 'New frame', sc: 'N', onClick: () => A.addFrame(false) },
      { label: 'Duplicate frame', sc: '⇧N', onClick: () => A.addFrame(true) },
      { label: 'Move left', onClick: () => A.moveFrame(-1) },
      { label: 'Move right', onClick: () => A.moveFrame(1) },
      { label: 'Set duration…', onClick: async () => {
        const v = await prompt('Frame duration (ms)', String(doc.frames[f].duration), selFrames.length > 1 ? `Applies to ${selFrames.length} selected frames.` : '');
        if (v && +v > 0) commit(ops.setFrameDuration(get().doc!, selFrames.length > 1 ? selFrames : f, +v));
      } },
      { label: 'Set speed (FPS)…', onClick: async () => {
        const v = await prompt('Frames per second', String(Math.round(1000 / doc.frames[f].duration)), selFrames.length > 1 ? `Applies to ${selFrames.length} selected frames.` : 'Applies to every frame.');
        if (v && +v > 0) A.setFps(+v);
      } },
      { label: 'Tag selected frames', onClick: A.addTag },
      { sep: true },
      { label: selFrames.length > 1 ? 'Reverse selected frames' : 'Reverse all frames', onClick: A.reverseFrames },
      { label: 'Flip horizontally', onClick: () => A.flipFrames('h') },
      { label: 'Flip vertically', onClick: () => A.flipFrames('v') },
      { label: 'Line up all frames', onClick: () => A.alignFrames('bottom') },
      { label: 'Edit frame with AI…', icon: <I.wand size={14} />, onClick: editFrameInChat },
      { sep: true },
      { label: selFrames.length > 1 ? `Delete ${selFrames.length} frames` : 'Delete frame', danger: true, disabled: n < 2, onClick: A.deleteFrames },
    ]);
  };

  const cur = doc.frames[frame];
  const editDuration = async (f: number) => {
    const v = await prompt('Frame duration (ms)', String(doc.frames[f].duration), selFrames.length > 1 ? `Applies to ${selFrames.length} selected frames.` : '');
    if (v && +v > 0) commit(ops.setFrameDuration(get().doc!, selFrames.length > 1 ? selFrames : f, +v));
  };
  const COL = 52;

  return (
    <div className={'timeline ' + (open ? '' : 'collapsed')} style={style}>
      <div className="tl-head">
        <div className="tl-transport">
          <button className="ib xs" onClick={() => A.stepFrame(-1)} title="Previous frame (,)"><I.stepBack size={14} /></button>
          <button className={'tl-play ' + (playing ? 'on' : '')} onClick={A.togglePlay} title="Play (Enter)">{playing ? <I.pauseFill size={12} /> : <I.playFill size={12} />}</button>
          <button className="ib xs" onClick={() => A.stepFrame(1)} title="Next frame (.)"><I.stepFwd size={14} /></button>
        </div>
        <span className="tl-pos"><b>{frame + 1}</b> / {n}<span className="faint"> · {cur?.duration ?? 0} ms · {(totalMs / 1000).toFixed(2)}s</span></span>
        <button className={'tl-tog ' + (loop ? 'on' : '')} onClick={() => set({ loop: !loop })} title="Loop"><I.repeat size={14} /></button>
        <button className={'tl-tog ' + (onion ? 'on' : '')} onClick={() => set({ onion: !onion })} title="Onion skin"><I.onion size={14} /></button>
        {doc.tags.length > 0 && (
          <div className="field tl-tagsel">
            <I.tag size={12} />
            <select value={playTag || ''} onChange={(e) => set({ playTag: e.target.value || null })}>
              <option value="">All frames</option>
              {doc.tags.map((t) => <option key={t.name} value={t.name}>{t.name}</option>)}
            </select>
          </div>
        )}
        <div className="spacer" />
        <button className="ib xs" onClick={() => A.addFrame(false)} title="New frame (N)"><I.plus size={15} /></button>
        <button className="ib xs" onClick={() => A.addFrame(true)} title="Duplicate frame (⇧N)"><I.duplicate size={15} /></button>
        <button className="ib xs" onClick={A.reverseFrames} title="Reverse frames (selected, or all)"><I.repeat size={15} /></button>
        <button className="ib xs" onClick={editFrameInChat} title="Edit this frame with AI"><I.wand size={15} /></button>
        <button className="ib xs" onClick={A.deleteFrames} disabled={n < 2} title="Delete frame (or the selected frames)"><I.trash size={15} /></button>
      </div>
      {open && (
        <div className="tl-body">
          <div className="tl-layers">
            <div className="tl-gap-tags" />
            <div className="tl-lhead">
              <span>Layers</span>
              <button className="ib xs" onClick={A.addLayer} title="New layer"><I.plus size={13} /></button>
            </div>
            {order.map((li) => {
              const L = doc.layers[li];
              return (
                <div key={L.id} className={'tl-lname ' + (li === layer ? 'sel' : '')} onClick={() => set({ layer: li })}>
                  <button className="ib xs" onClick={(e) => { e.stopPropagation(); commit(ops.updateLayer(doc, li, { visible: !L.visible })); }} title={L.visible ? 'Hide layer' : 'Show layer'}>{L.visible ? <I.eye size={13} /> : <I.eyeOff size={13} />}</button>
                  <span style={{ opacity: L.visible ? 1 : 0.5 }}>{L.name}</span>
                  {L.locked && <I.lock size={11} />}
                </div>
              );
            })}
          </div>
          <div className="tl-cells" style={{ ['--col' as any]: COL + 'px' }}>
            <div className="tl-tags" style={{ width: n * COL }}>
              {doc.tags.map((t, i) => (
                <div key={i} className={'tl-tag ' + (playTag === t.name ? 'on' : '')} title={`${t.name} (${t.direction}) · click to play only this`} style={{ left: t.from * COL + 2, width: (t.to - t.from + 1) * COL - 4, ['--tag' as any]: t.color }}
                  onClick={() => set({ playTag: playTag === t.name ? null : t.name })}>{t.name}</div>
              ))}
            </div>
            <div className="tl-frames">
              {doc.frames.map((fr, f) => (
                <div key={f} className={'tl-frame ' + (f === frame ? 'cur ' : '') + (selFrames.includes(f) ? 'msel ' : '') + (dropAt === f && dragFrom !== null && dragFrom !== f ? (dragFrom < f ? 'drop-after' : 'drop-before') : '')}
                  draggable onDragStart={(e) => { setDragFrom(f); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('application/x-frame', String(f)); }}
                  onDragOver={(e) => { if (dragFrom !== null) { e.preventDefault(); setDropAt(f); } }}
                  onDragEnd={() => { setDragFrom(null); setDropAt(null); }}
                  onDrop={(e) => { e.preventDefault(); if (dragFrom !== null) A.moveFrameTo(dragFrom, f); setDragFrom(null); setDropAt(null); }}
                  onClick={(e) => pickFrame(f, e)} onContextMenu={(e) => frameMenu(f, e)} onDoubleClick={() => editDuration(f)} title={`Frame ${f + 1} · ${fr.duration} ms (double-click to change)`}>
                  <FrameThumb f={f} />
                  <span className="tl-fmeta"><b>{f + 1}</b>{fr.duration}</span>
                </div>
              ))}
              <button className="tl-add" onClick={() => A.addFrame(true)} title="Duplicate this frame (⇧N)"><I.plus size={14} /></button>
            </div>
            {order.map((li) => (
              <div key={li} className={'tl-row ' + (li === layer ? 'sel' : '')}>
                {doc.frames.map((_, f) => (
                  <div key={f} className={'tl-cell ' + (f === frame ? 'cur ' : '')} onClick={(e) => { pickFrame(f, e); set({ layer: li }); }} onContextMenu={(e) => frameMenu(f, e)}>
                    <div className={'c ' + (doc.layers[li].cels[f] ? 'full' : '')} />
                  </div>
                ))}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/** A live, pixel-exact preview of one frame (all visible layers). */
function FrameThumb({ f }: { f: number }) {
  const ref = React.useRef<HTMLCanvasElement>(null);
  const doc = useStore((s) => s.doc);
  const tick = useStore((s) => (s.frame === f ? s.renderTick : 0));
  React.useEffect(() => {
    const c = ref.current; if (!c || !doc || !doc.frames[f]) return;
    c.width = doc.width; c.height = doc.height;
    const px = compositeFrame(doc, f) as Uint32Array;
    const img = new ImageData(new Uint8ClampedArray(px.buffer.slice(0)), doc.width, doc.height);
    c.getContext('2d')!.putImageData(img, 0, 0);
  }, [doc, f, tick]);
  const r = doc ? doc.width / doc.height : 1;
  return <span className="tl-thumb checker"><canvas ref={ref} style={r >= 1 ? { width: '100%' } : { height: '100%' }} /></span>;
}
