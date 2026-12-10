// The Image tab: pictures and AI-generated sprite sheets on the canvas, at full resolution.
// A sheet can be split into frames (auto-detect or a grid) and played as one animation by stepping
// across the image, Sprite Studio style, with a timeline to reorder, cut and time the frames and an
// export to PNG frames, a strip or a GIF. "Pixel sprite" still turns it into a sprite for Draw.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { GIFEncoder, quantize, applyPalette } from 'gifenc';
import { useStore, openImage, flatten, refreshTree, toast } from '../store';
import { api, bytesToBase64 } from '../lib/api';
import { I } from './Icons';
import { openMenu } from './Menu';
import { addRef } from '../agentStore';
import { sheetImportDialog, generateInChat } from './Generate';
import {
  ImageAnim, Rect, animPathFor, newAnim, parseAnim, gridFrames, autoFrames, cellSize, placeInCell, frameMs,
  moveFrame, deleteFrame, duplicateFrame, reverseFrames, pingPong,
} from '../lib/imageAnim';
import { removeBackground, estimateBackground } from '../../shared/sheetops.js';

const IMG = /\.(png|jpe?g|webp|gif|bmp)$/i;

/** Project pictures, AI generations first, newest first. */
function useImages() {
  const tree = useStore((s) => s.tree);
  return useMemo(() => flatten(tree)
    .filter((n) => IMG.test(n.path) && !n.path.startsWith('.studio/') && !n.path.startsWith('exports/'))
    .sort((a, b) => Number(b.path.startsWith('generated/')) - Number(a.path.startsWith('generated/')) || (b.mtime || 0) - (a.mtime || 0)), [tree]);
}

function loadImage(src: string) {
  return new Promise<HTMLImageElement>((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => rej(new Error('Could not load the image')); im.src = src; });
}

/** One frame drawn into its playback cell (every frame gets the same size, standing on the same line). */
function frameCanvas(im: HTMLImageElement, a: ImageAnim, i: number, scale = 1) {
  const cell = cellSize(a.frames), f = a.frames[i];
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(cell.w * scale)); c.height = Math.max(1, Math.round(cell.h * scale));
  const g = c.getContext('2d')!;
  const { dx, dy } = placeInCell(f, cell, a.anchor);
  g.imageSmoothingEnabled = scale < 1;
  g.drawImage(im, f.x, f.y, f.w, f.h, dx * scale, dy * scale, f.w * scale, f.h * scale);
  return c;
}
const canvasB64 = (c: HTMLCanvasElement) => new Promise<string>((res) => c.toBlob(async (b) => res(bytesToBase64(new Uint8Array(await b!.arrayBuffer()))), 'image/png'));

export function ImageView() {
  const path = useStore((s) => s.imagePath);
  const v = useStore((s) => (path ? s.fsVersion[path] || 0 : 0));
  const images = useImages();
  const exists = !!path && images.some((n) => n.path === path);
  const [im, setIm] = useState<HTMLImageElement | null>(null);
  const [anim, setAnimState] = useState<ImageAnim | null>(null);
  const [cur, setCur] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [mode, setMode] = useState<'sheet' | 'play'>('sheet');
  const saveT = useRef<number>();

  // Load the picture and its animation (if it has been split before).
  useEffect(() => {
    setIm(null); setAnimState(null); setCur(0); setPlaying(false); setMode('sheet');
    if (!exists) return;
    let live = true;
    loadImage(api.fileUrl(path!, v)).then((x) => live && setIm(x)).catch((e) => toast(e.message));
    api.read(animPathFor(path!)).then((t) => { const a = parseAnim(t, path!); if (live && a) { setAnimState(a); if (a.frames.length > 1) { setMode('play'); setPlaying(true); } } }).catch(() => {});
    return () => { live = false; };
  }, [path, exists, v]);

  const setAnim = (a: ImageAnim | null) => {
    setAnimState(a);
    if (!path) return;
    clearTimeout(saveT.current);
    saveT.current = window.setTimeout(() => {
      if (a && a.frames.length) api.write(animPathFor(path), JSON.stringify(a, null, 2) + '\n').then(refreshTree).catch((e) => toast(e.message));
      else api.remove(animPathFor(path)).then(refreshTree).catch(() => {});
    }, 300);
  };
  const setFrames = (frames: Rect[], sel = cur) => { if (!anim) return; setAnim({ ...anim, frames }); setCur(Math.max(0, Math.min(frames.length - 1, sel))); };

  // Playback: step across the sheet.
  const n = anim?.frames.length || 0;
  useEffect(() => {
    if (!playing || !anim || n < 2) return;
    const t = window.setTimeout(() => {
      if (cur + 1 < n) setCur(cur + 1); else if (anim.loop) setCur(0); else setPlaying(false);
    }, frameMs(anim, cur));
    return () => clearTimeout(t);
  }, [playing, cur, anim, n]);

  const split = (how: 'auto' | 'grid', cols = 4, rows = 1) => {
    if (!im || !path) return;
    let frames: Rect[];
    if (how === 'grid') frames = gridFrames(im.naturalWidth, im.naturalHeight, cols, rows);
    else {
      const c = document.createElement('canvas'); c.width = im.naturalWidth; c.height = im.naturalHeight;
      const g = c.getContext('2d')!; g.drawImage(im, 0, 0);
      frames = autoFrames(g.getImageData(0, 0, c.width, c.height));
      if (frames.length < 2) toast(`Found ${frames.length} sprite${frames.length === 1 ? '' : 's'}. Try cutting it into a grid instead.`);
    }
    setAnim({ ...(anim || newAnim(path)), frames });
    setCur(0); setMode(frames.length > 1 ? 'play' : 'sheet'); setPlaying(frames.length > 1);
  };

  // Make the picture transparent in place (the original is kept under .studio/originals/).
  const opaque = useMemo(() => {
    if (!im) return false;
    const c = document.createElement('canvas'); c.width = im.naturalWidth; c.height = im.naturalHeight;
    const g = c.getContext('2d')!; g.drawImage(im, 0, 0);
    return !!estimateBackground(g.getImageData(0, 0, c.width, c.height));
  }, [im]);
  const clearBackground = async () => {
    if (!im || !path) return;
    try {
      const c = document.createElement('canvas'); c.width = im.naturalWidth; c.height = im.naturalHeight;
      const g = c.getContext('2d')!; g.drawImage(im, 0, 0);
      const img = g.getImageData(0, 0, c.width, c.height);
      const out = removeBackground({ width: img.width, height: img.height, data: img.data }, { tolerance: 40, softness: 12 });
      const backup = '.studio/originals/' + path;
      const orig = new Uint8Array(await (await fetch(api.fileUrl(path, Date.now()))).arrayBuffer());
      await api.writeBinary(backup, bytesToBase64(orig));
      g.putImageData(new ImageData(new Uint8ClampedArray(out.data), out.width, out.height), 0, 0);
      await api.writeBinary(path.replace(/\.[a-z0-9]+$/i, '.png'), await canvasB64(c));
      toast('Background removed. The original is in ' + backup);
      await refreshTree();
      setIm(await loadImage(api.fileUrl(path, Date.now())));
    } catch (e) { toast((e as Error).message); }
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (!anim || !n || (e.target as HTMLElement).closest('input')) return;
    if (e.key === ' ') { e.preventDefault(); setPlaying(!playing); }
    else if (e.key === 'ArrowRight') { setPlaying(false); setCur((cur + 1) % n); }
    else if (e.key === 'ArrowLeft') { setPlaying(false); setCur((cur - 1 + n) % n); }
    else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); setFrames(deleteFrame(anim.frames, cur), cur); }
  };

  return (
    <div className="imgview" tabIndex={-1} onKeyDown={onKey}>
      <div className="imgview-main">
        <div className="imgview-stage">
          {!exists ? (
            <div className="empty"><div>
              <I.image size={36} />
              <h2>{images.length ? 'Pick a picture' : 'No pictures yet'}</h2>
              <p className="muted" style={{ marginBottom: 16 }}>Generated sprite sheets land here. Ask in the chat with <b>Image</b> mode on, or drop a PNG into the project.</p>
              <button className="btn primary" onClick={() => generateInChat('', 'sheet')}><I.sparkle size={14} />Generate a sprite sheet</button>
            </div></div>
          ) : im && (mode === 'play' && anim && n ? <Player im={im} anim={anim} cur={cur} /> : <Sheet im={im} anim={anim} cur={cur} onPick={(i) => { setPlaying(false); setCur(i); }} />)}
          {exists && (
            <div className="imgview-bar">
              <span className="imgview-name" title={path!}>{path!.split('/').pop()}{im ? <span className="faint"> · {im.naturalWidth}×{im.naturalHeight}</span> : null}</span>
              <span className="agent-divider" />
              {opaque && /\.png$/i.test(path!) && <button className="btn small primary" onClick={clearBackground} title="Make the background transparent (the original is kept)"><I.eraser size={13} />Remove background</button>}
              <button className="btn small" onClick={() => sheetImportDialog(path!, 'image')} title="Slice, line up and pixelate it into a pixel sprite for the Draw tab"><I.grid size={13} />Pixel sprite</button>
              <button className="btn small" onClick={() => { addRef(path!); generateInChat(`Animate ${path} as a sprite: `, 'animate'); }} title="Animate it with a video model, in the chat"><I.sparkle size={13} />Animate with AI</button>
              <button className="btn small" onClick={() => addRef(path!, true)} title="Point the agent at this picture"><I.chat size={13} />Use in chat</button>
            </div>
          )}
        </div>
        {exists && im && (
          <ImageTimeline im={im} path={path!} anim={anim} cur={cur} playing={playing} mode={mode}
            setCur={(i) => { setPlaying(false); setCur(i); }} setPlaying={setPlaying} setMode={setMode}
            setAnim={setAnim} setFrames={setFrames} split={split} />
        )}
      </div>
      <div className="imgview-list" aria-label="Pictures in this project">
        {images.map((nn) => (
          <button key={nn.path} className={'imgview-thumb ' + (nn.path === path ? 'sel' : '')} onClick={() => openImage(nn.path)} title={nn.path}>
            <img src={api.fileUrl(nn.path, nn.mtime || 0)} alt="" loading="lazy" />
            {nn.path.startsWith('generated/') && <i className="gen-dot" title="AI generation" />}
          </button>
        ))}
      </div>
    </div>
  );
}

/** The whole picture, with the frames outlined and numbered; the current one moves across it. */
function Sheet({ im, anim, cur, onPick }: { im: HTMLImageElement; anim: ImageAnim | null; cur: number; onPick: (i: number) => void }) {
  const W = im.naturalWidth, H = im.naturalHeight;
  return (
    <div className="sheet-wrap" style={{ aspectRatio: `${W} / ${H}`, width: `min(100%, calc((100vh - 360px) * ${(W / H).toFixed(4)}), ${Math.max(W, 360)}px)` }}>
      <img src={im.src} alt="" draggable={false} className={W < 400 ? 'px' : ''} />
      {anim?.frames.map((f, i) => (
        <button key={i} className={'sheet-box ' + (i === cur ? 'on' : '')} onClick={() => onPick(i)} title={`Frame ${i + 1}`}
          style={{ left: `${(f.x / W) * 100}%`, top: `${(f.y / H) * 100}%`, width: `${(f.w / W) * 100}%`, height: `${(f.h / H) * 100}%` }}>
          <span>{i + 1}</span>
        </button>
      ))}
    </div>
  );
}

/** The animation itself: the current frame, large, in a fixed cell. */
function Player({ im, anim, cur }: { im: HTMLImageElement; anim: ImageAnim; cur: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const cell = cellSize(anim.frames);
  useEffect(() => {
    const c = ref.current; if (!c || !anim.frames[cur]) return;
    c.width = cell.w; c.height = cell.h;
    const g = c.getContext('2d')!; g.clearRect(0, 0, c.width, c.height);
    const f = anim.frames[cur], { dx, dy } = placeInCell(f, cell, anim.anchor);
    g.drawImage(im, f.x, f.y, f.w, f.h, dx, dy, f.w, f.h);
  }, [im, anim, cur, cell.w, cell.h]);
  return <canvas ref={ref} className={'player ' + (cell.w < 200 ? 'px' : '')} style={{ aspectRatio: `${cell.w} / ${cell.h}`, width: `min(100%, calc((100vh - 360px) * ${(cell.w / cell.h).toFixed(4)}), ${Math.max(cell.w * 4, 240)}px)` }} />;
}

function Thumb({ im, f }: { im: HTMLImageElement; f: Rect }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current; if (!c) return;
    const s = Math.min(56 / f.w, 56 / f.h);
    c.width = Math.max(1, Math.round(f.w * s)); c.height = Math.max(1, Math.round(f.h * s));
    const g = c.getContext('2d')!; g.imageSmoothingEnabled = s < 1;
    g.drawImage(im, f.x, f.y, f.w, f.h, 0, 0, c.width, c.height);
  }, [im, f.x, f.y, f.w, f.h]);
  return <canvas ref={ref} />;
}

function ImageTimeline({ im, path, anim, cur, playing, mode, setCur, setPlaying, setMode, setAnim, setFrames, split }: {
  im: HTMLImageElement; path: string; anim: ImageAnim | null; cur: number; playing: boolean; mode: 'sheet' | 'play';
  setCur: (i: number) => void; setPlaying: (p: boolean) => void; setMode: (m: 'sheet' | 'play') => void;
  setAnim: (a: ImageAnim) => void; setFrames: (f: Rect[], sel?: number) => void; split: (how: 'auto' | 'grid', cols?: number, rows?: number) => void;
}) {
  const [cols, setCols] = useState(4), [rows, setRows] = useState(1);
  const [drag, setDrag] = useState<number | null>(null), [over, setOver] = useState<number | null>(null);
  const frames = anim?.frames || [];
  const base = path.split('/').pop()!.replace(/\.[a-z0-9]+$/i, '');

  const exportAs = async (kind: 'frames' | 'strip' | 'gif') => {
    if (!anim || !frames.length) return;
    try {
      if (kind === 'frames') {
        for (let i = 0; i < frames.length; i++) await api.writeBinary(`exports/${base}/${base}-${String(i + 1).padStart(2, '0')}.png`, await canvasB64(frameCanvas(im, anim, i)));
        toast(`Saved ${frames.length} frames to exports/${base}/`);
      } else if (kind === 'strip') {
        const cell = cellSize(frames), c = document.createElement('canvas');
        c.width = cell.w * frames.length; c.height = cell.h;
        const g = c.getContext('2d')!;
        frames.forEach((_, i) => g.drawImage(frameCanvas(im, anim, i), i * cell.w, 0));
        await api.writeBinary(`exports/${base}-strip.png`, await canvasB64(c));
        await api.write(`exports/${base}-strip.json`, JSON.stringify({ image: `${base}-strip.png`, frameWidth: cell.w, frameHeight: cell.h, frames: frames.length, fps: anim.fps, durations: frames.map((_, i) => frameMs(anim, i)) }, null, 2) + '\n');
        toast(`Saved exports/${base}-strip.png (${frames.length} frames of ${cell.w}×${cell.h})`);
      } else {
        const cell = cellSize(frames), scale = Math.min(1, 512 / Math.max(cell.w, cell.h));
        const enc = GIFEncoder();
        for (let i = 0; i < frames.length; i++) {
          const c = frameCanvas(im, anim, i, scale), W = c.width, H = c.height;
          const data = c.getContext('2d')!.getImageData(0, 0, W, H).data;
          const palette = quantize(data, 256, { format: 'rgba4444', oneBitAlpha: true });
          const index = applyPalette(data, palette, 'rgba4444');
          const ti = palette.findIndex((p: number[]) => p[3] === 0);
          enc.writeFrame(index, W, H, { palette, delay: frameMs(anim, i), transparent: ti >= 0, transparentIndex: Math.max(0, ti), dispose: 2, repeat: anim.loop ? 0 : -1 });
        }
        enc.finish();
        await api.writeBinary(`exports/${base}.gif`, bytesToBase64(enc.bytes()));
        toast(`Saved exports/${base}.gif`);
      }
      refreshTree();
    } catch (e) { toast((e as Error).message); }
  };

  const frameMenu = (e: React.MouseEvent, i: number) => {
    e.preventDefault(); setCur(i);
    openMenu(e, [
      { label: 'Duplicate', onClick: () => setFrames(duplicateFrame(frames, i), i + 1) },
      { label: 'Move left', onClick: () => { if (i > 0) setFrames(moveFrame(frames, i, i - 1), i - 1); } },
      { label: 'Move right', onClick: () => { if (i < frames.length - 1) setFrames(moveFrame(frames, i, i + 1), i + 1); } },
      { sep: true },
      { label: 'Delete', danger: true, onClick: () => setFrames(deleteFrame(frames, i), i) },
    ]);
  };

  return (
    <div className="imgtl">
      <div className="imgtl-bar">
        {frames.length > 0 && anim && <>
          <div className="seg-mini">
            <button className={mode === 'sheet' ? 'on' : ''} onClick={() => setMode('sheet')} title="The whole sheet, with the frames outlined"><I.image size={12} />Sheet</button>
            <button className={mode === 'play' ? 'on' : ''} onClick={() => setMode('play')} title="Just the animation"><I.play size={12} />Animation</button>
          </div>
          <button className="icon-btn" onClick={() => setCur((cur - 1 + frames.length) % frames.length)} title="Previous frame (←)"><I.stepBack size={14} /></button>
          <button className="icon-btn" onClick={() => setPlaying(!playing)} title="Play or pause (space)">{playing ? <I.pauseFill size={14} /> : <I.playFill size={14} />}</button>
          <button className="icon-btn" onClick={() => setCur((cur + 1) % frames.length)} title="Next frame (→)"><I.stepFwd size={14} /></button>
          <span className="imgtl-pos">{cur + 1} / {frames.length}</span>
          <label className="imgtl-num" title="Frames per second">
            <input type="number" min={1} max={60} value={anim.fps} onChange={(e) => setAnim({ ...anim, fps: Math.max(1, Math.min(60, +e.target.value || 1)) })} />fps
          </label>
          <button className={'icon-btn ' + (anim.loop ? 'on' : '')} onClick={() => setAnim({ ...anim, loop: !anim.loop })} title={anim.loop ? 'Looping' : 'Plays once'}><I.repeat size={14} /></button>
          <span className="agent-divider" />
          <button className="btn small" onClick={() => setFrames(reverseFrames(frames), frames.length - 1 - cur)} title="Play the frames backwards">Reverse</button>
          <button className="btn small" onClick={() => setFrames(pingPong(frames), cur)} title="Add the frames back in reverse: 1 2 3 4 3 2">Ping-pong</button>
          <button className="btn small" onClick={() => setAnim({ ...anim, anchor: anim.anchor === 'bottom' ? 'center' : 'bottom' })} title="How frames of different sizes line up">{anim.anchor === 'bottom' ? 'Align: feet' : 'Align: centre'}</button>
        </>}
        <span className="spacer" />
        <span className="imgtl-split">
          <button className="btn small" onClick={() => split('auto')} title="Find each sprite on the sheet"><I.wand size={13} />{frames.length ? 'Re-detect' : 'Split into frames'}</button>
          <span className="faint">or grid</span>
          <label className="imgtl-num"><input type="number" min={1} max={32} value={cols} onChange={(e) => setCols(+e.target.value || 1)} />×</label>
          <label className="imgtl-num"><input type="number" min={1} max={32} value={rows} onChange={(e) => setRows(+e.target.value || 1)} /></label>
          <button className="btn small" onClick={() => split('grid', cols, rows)} title="Cut the image into equal cells">Cut</button>
        </span>
        {frames.length > 0 && <button className="btn small primary" onClick={(e) => openMenu((e.currentTarget as HTMLElement).getBoundingClientRect(), [
          { label: 'Frames as PNGs', onClick: () => exportAs('frames') },
          { label: 'Sprite strip (PNG + JSON)', onClick: () => exportAs('strip') },
          { label: 'Animated GIF', onClick: () => exportAs('gif') },
          { sep: true },
          { label: 'Pixel sprite for Draw…', onClick: () => sheetImportDialog(path, 'image') },
        ])}><I.export size={13} />Export</button>}
      </div>
      <div className="imgtl-frames" onDragOver={(e) => e.preventDefault()}>
        {!frames.length && <div className="imgtl-empty faint">Split the picture into frames to play it as an animation. Frames stay at full size: nothing is pixelated.</div>}
        {frames.map((f, i) => (
          <div key={i} className={'imgtl-frame ' + (i === cur ? 'sel ' : '') + (over === i && drag !== null && drag !== i ? (drag < i ? 'drop-after' : 'drop-before') : '')}
            draggable onDragStart={(e) => { setDrag(i); e.dataTransfer.effectAllowed = 'move'; }} onDragEnd={() => { setDrag(null); setOver(null); }}
            onDragOver={(e) => { e.preventDefault(); setOver(i); }} onDrop={(e) => { e.preventDefault(); if (drag !== null && drag !== i) setFrames(moveFrame(frames, drag, i), i); setDrag(null); setOver(null); }}
            onClick={() => setCur(i)} onContextMenu={(e) => frameMenu(e, i)} title={`Frame ${i + 1} · ${f.w}×${f.h} · drag to reorder, right-click for more`}>
            <Thumb im={im} f={f} />
            <span className="n">{i + 1}</span>
            <button className="x" onClick={(e) => { e.stopPropagation(); setFrames(deleteFrame(frames, i), i); }} title="Delete frame"><I.close size={10} /></button>
          </div>
        ))}
      </div>
    </div>
  );
}
