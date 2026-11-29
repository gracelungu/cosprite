import React, { useEffect, useMemo, useRef, useState } from 'react';
import { showDialog } from './Menu';
import { api, kindOfPath, AssetKind } from '../lib/api';
import { useStore, openPath, set, get, commit, refreshTree, toast, setView } from '../store';
import { addRef } from '../agentStore';
import { I } from './Icons';
import { md } from './AgentPanel';
import { readPalette, readBdf, readFnt, readAtlas, readTilemap, parseCsv, loadImage, fetchText, PaletteColor, BitmapFont, MapRender } from '../lib/formats';
import { fromHex } from '../../shared/spritefmt.js';

const ext = (p: string) => p.split('.').pop()!.toLowerCase();

// ---------------------------------------------------------------------------------------
// One player at a time across the app: sounds use an <audio>, tracker music uses libopenmpt.

let current: { path: string; stop: () => void; playing: () => boolean } | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

let chip: any = null; // chiptune3 player (libopenmpt in an AudioWorklet), loaded on first use
async function tracker() {
  if (chip) return chip;
  const url = '/vendor/chiptune3/chiptune3.js';
  const mod: any = await import(/* @vite-ignore */ url);
  chip = new mod.ChiptuneJsPlayer({ repeatCount: 0 });
  await new Promise<void>((ok) => chip.onInitialized(ok));
  chip.onEnded(() => { chip.__playing = false; notify(); });
  return chip;
}

export async function togglePlay(path: string) {
  if (current?.path === path && current.playing()) { current.stop(); notify(); return; }
  current?.stop();
  if (kindOfPath(path) === 'tracker') {
    const p = await tracker();
    p.load(api.fileUrl(path, Date.now())); p.__playing = true;
    current = { path, stop: () => { p.stop(); p.__playing = false; }, playing: () => !!p.__playing };
  } else {
    const a = new Audio(api.fileUrl(path, Date.now()));
    a.onended = a.onpause = a.onplay = notify;
    a.play().catch(() => {});
    current = { path, stop: () => a.pause(), playing: () => !a.paused };
  }
  notify();
}
export function stopAudio() { current?.stop(); notify(); }
function usePlaying(path: string) {
  const [, tick] = useState(0);
  useEffect(() => { const l = () => tick((x) => x + 1); listeners.add(l); return () => { listeners.delete(l); }; }, []);
  return current?.path === path && current.playing();
}

// ---------------------------------------------------------------------------------------
// Thumbnails

export function AssetThumb({ path, size = 'md', kind }: { path: string; size?: 'sm' | 'md'; kind?: AssetKind }) {
  const ver = useStore((s) => s.fsVersion[path] || 0);
  const k = kind || kindOfPath(path);
  const playing = usePlaying(path);
  const sm = size === 'sm';
  switch (k) {
    case 'sprite': case 'aseprite': return <img src={api.previewUrl(path, ver, 1)} />;
    case 'image': case 'vector': return <img src={api.fileUrl(path, ver)} />;
    case 'video': return <span className="vthumb"><video src={api.fileUrl(path, ver) + '#t=0.1'} muted preload="metadata" /><I.playFill size={sm ? 10 : 16} /></span>;
    case 'audio': case 'tracker': return (
      <button className={'athumb-audio ' + (k === 'tracker' ? 'tracker ' : '') + (playing ? 'on' : '')} onClick={(e) => { e.stopPropagation(); togglePlay(path); }} title={playing ? 'Pause' : 'Play'}>
        {k === 'tracker' && !sm ? <span className="trk"><I.music size={22} /><span>{ext(path).toUpperCase()}</span></span> : <Wave playing={playing} small={sm} />}
        <span className="aplay">{playing ? <I.pauseFill size={sm ? 9 : 13} /> : <I.playFill size={sm ? 9 : 13} />}</span>
      </button>
    );
    case 'palette': return <PaletteThumb path={path} ver={ver} />;
    case 'font': return <FontThumb path={path} ver={ver} small={sm} />;
    case 'atlas': return <AtlasThumb path={path} ver={ver} />;
    case 'tilemap': return <span className="kthumb"><I.grid size={sm ? 14 : 26} />{!sm && <span>{ext(path).toUpperCase()}</span>}</span>;
    case 'model': return <span className="kthumb"><I.cube size={sm ? 14 : 26} />{!sm && <span>{ext(path).toUpperCase()}</span>}</span>;
    case 'text': case 'code': return sm ? <I.file size={14} /> : <TextThumb path={path} ver={ver} code={k === 'code'} />;
    case 'scene': return <I.scene size={sm ? 14 : 28} />;
    default: return <I.file size={sm ? 14 : 24} />;
  }
}

function Wave({ playing, small }: { playing: boolean; small?: boolean }) {
  const bars = small ? [4, 8, 5, 9, 6] : [5, 11, 7, 14, 9, 12, 6, 10, 4];
  return <span className={'wave ' + (playing ? 'on' : '')}>{bars.map((h, i) => <i key={i} style={{ height: h * (small ? 1 : 1.6), animationDelay: `${i * 0.08}s` }} />)}</span>;
}

function useAsync<T>(fn: () => Promise<T>, deps: any[]) {
  const [v, setV] = useState<{ data?: T; err?: string }>({});
  useEffect(() => { let on = true; fn().then((data) => on && setV({ data })).catch((e) => on && setV({ err: String(e.message || e) })); return () => { on = false; }; }, deps);
  return v;
}

function PaletteThumb({ path, ver }: { path: string; ver: number }) {
  const { data } = useAsync(() => readPalette(path), [path, ver]);
  const cols = data ? data.slice(0, 16) : [];
  return <span className="pthumb">{cols.map((c, i) => <i key={i} style={{ background: c.hex }} />)}</span>;
}

const fontFamilies = new Map<string, string>();
async function loadFontFace(path: string) {
  if (fontFamilies.has(path)) return fontFamilies.get(path)!;
  const fam = 'ss-font-' + fontFamilies.size;
  const face = new FontFace(fam, `url(${JSON.stringify(api.fileUrl(path, Date.now()))})`);
  await face.load(); (document.fonts as any).add(face);
  fontFamilies.set(path, fam);
  return fam;
}
function FontThumb({ path, ver, small }: { path: string; ver: number; small?: boolean }) {
  const bitmap = /\.(fnt|bdf)$/i.test(path);
  const { data: fam } = useAsync(() => (bitmap ? Promise.resolve('') : loadFontFace(path)), [path, ver]);
  return <span className="fthumb" style={fam ? { fontFamily: fam } : undefined}>{small ? 'Aa' : <>Aa<small>{bitmap ? 'bitmap font' : ext(path).toUpperCase()}</small></>}</span>;
}

function AtlasThumb({ path, ver }: { path: string; ver: number }) {
  const { data } = useAsync(() => readAtlas(path), [path, ver]);
  return data ? <img src={api.fileUrl(data.image, ver)} /> : <I.grid size={24} />;
}

function TextThumb({ path, ver, code }: { path: string; ver: number; code: boolean }) {
  const { data } = useAsync(() => fetchText(path).then((t) => t.slice(0, 260)), [path, ver]);
  return <span className={'tthumb ' + (code ? 'code' : '')}><span className="tbadge">{ext(path)}</span>{data}</span>;
}

// ---------------------------------------------------------------------------------------
// Preview window

export function previewAsset(path: string, kind?: AssetKind) {
  stopAudio();
  return showDialog((close) => <PreviewBody path={path} kind={kind || kindOfPath(path)} close={close} />);
}

/** First launch of the sample: show the film it was cut from, with the rooftop duel one click away. */
export function introFilm(path: string) {
  stopAudio();
  return showDialog((close) => <PreviewBody path={path} kind="video" close={close} intro />)
    .then(() => window.dispatchEvent(new Event('intro:closed')));
}

/** Play with sound if the browser allows it; otherwise play muted (the controls can unmute). */
function autoplay(v: HTMLVideoElement) {
  v.play().catch(() => { v.muted = true; v.play().catch(() => {}); });
}

function PreviewBody({ path, kind, close, intro }: { path: string; kind: AssetKind; close: () => void; intro?: boolean }) {
  const ver = useStore((s) => s.fsVersion[path] || 0);
  const name = path.split('/').pop()!;
  const [meta, setMeta] = useState('');
  const [extra, setExtra] = useState<React.ReactNode>(null);
  useEffect(() => () => stopAudio(), []);
  const stageClass = kind === 'audio' || kind === 'tracker' ? 'audio' : kind === 'text' || kind === 'code' || kind === 'model' || kind === 'font' ? 'plain' : 'checker';
  return (
    <div className={'preview' + (intro ? ' intro' : '')}>
      <div className="preview-h">
        <div className="preview-title">
          {intro
            ? <><b>Neon Rooftop: the film this sample was cut from</b><span className="faint">Every sprite, effect, background and sound in this project comes from it.{meta ? ' · ' + meta : ''}</span></>
            : <><b>{name.replace(/\.(sprite|scene)\.json$/, '')}</b><span className="faint mono">{path}{meta ? ' · ' + meta : ''}</span></>}
        </div>
        <span className="kind-pill">{KIND_NAME[kind]}</span>
        <button className="icon-btn" onClick={() => close()} title="Close (Esc)"><I.close size={15} /></button>
      </div>
      <div className={'preview-stage ' + stageClass}>
        {kind === 'sprite' && <img className="pix" src={api.previewUrl(path, ver, 8)} />}
        {kind === 'aseprite' && <AsepriteView path={path} ver={ver} setMeta={setMeta} setExtra={setExtra} close={close} />}
        {(kind === 'image' || kind === 'vector') && <img className={kind === 'image' ? 'pix' : 'vec'} src={api.fileUrl(path, ver)} onLoad={(e) => setMeta(`${(e.target as HTMLImageElement).naturalWidth}×${(e.target as HTMLImageElement).naturalHeight}`)} />}
        {kind === 'video' && <video src={api.fileUrl(path, ver)} controls autoPlay={!intro} loop playsInline ref={(v) => { if (v && intro && !v.dataset.started) { v.dataset.started = '1'; autoplay(v); } }} onLoadedMetadata={(e) => { const v = e.currentTarget; setMeta(`${v.duration.toFixed(2)}s · ${v.videoWidth}×${v.videoHeight}`); }} />}
        {kind === 'audio' && <><Wave playing /><audio src={api.fileUrl(path, ver)} controls autoPlay onLoadedMetadata={(e) => setMeta(`${e.currentTarget.duration.toFixed(2)}s`)} /></>}
        {kind === 'tracker' && <TrackerView path={path} setMeta={setMeta} />}
        {kind === 'palette' && <PaletteView path={path} ver={ver} setMeta={setMeta} setExtra={setExtra} />}
        {kind === 'font' && <FontView path={path} setMeta={setMeta} />}
        {kind === 'atlas' && <AtlasView path={path} ver={ver} setMeta={setMeta} />}
        {kind === 'tilemap' && <TilemapView path={path} ver={ver} setMeta={setMeta} />}
        {kind === 'model' && <ModelView path={path} setMeta={setMeta} />}
        {(kind === 'text' || kind === 'code') && <TextView path={path} ver={ver} code={kind === 'code'} setMeta={setMeta} />}
        {(kind === 'scene' || kind === 'file') && <div className="faint">No preview for this file type.</div>}
      </div>
      <div className="actions">
        <button className="btn" onClick={() => api.post('/api/reveal', { path })}><I.folder size={14} />Show in Finder</button>
        <button className="btn" onClick={() => { addRef(path, true); close(); }}><I.sparkle size={14} />Use in chat</button>
        {extra}
        {(kind === 'sprite' || kind === 'scene') && <button className="btn primary" onClick={() => { close(); openPath(path); set({ assetsFull: false }); }}>Open</button>}
        {intro && <button className="btn primary" onClick={() => { close(); if (get().scene) setView('scene'); }}>Open the rooftop duel<I.chevronRight size={14} /></button>}
      </div>
    </div>
  );
}

export const KIND_NAME: Record<AssetKind, string> = {
  sprite: 'Sprite', scene: 'Scene', image: 'Image', vector: 'Vector', aseprite: 'Aseprite', audio: 'Sound', tracker: 'Tracker music', video: 'Video',
  palette: 'Palette', font: 'Font', tilemap: 'Tilemap', atlas: 'Sprite sheet', model: '3D model', text: 'Text & data', code: 'Engine file', file: 'File',
};

type MetaProps = { setMeta: (s: string) => void };

// Aseprite: animated, with tags; import as a cosprite sprite
function AsepriteView({ path, ver, setMeta, setExtra, close }: { path: string; ver: number; setExtra: (n: React.ReactNode) => void; close: () => void } & MetaProps) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [tag, setTag] = useState('');
  const { data: info, err } = useAsync(async () => {
    const r = await fetch(`/api/aseprite?path=${encodeURIComponent(path)}`); const j = await r.json(); if (!r.ok) throw new Error(j.error);
    const sheet = await loadImage(api.previewUrl(path, ver, 1) + '&sheet=1');
    return { ...j, sheet } as { width: number; height: number; frames: number[]; tags: { name: string; from: number; to: number }[]; layers: string[]; sheet: HTMLImageElement };
  }, [path, ver]);
  useEffect(() => {
    if (!info) return;
    setMeta(`${info.width}×${info.height} · ${info.frames.length} frame${info.frames.length > 1 ? 's' : ''} · ${info.layers.length} layer${info.layers.length > 1 ? 's' : ''}`);
    setExtra(<button className="btn primary" onClick={async () => { try { const r = await api.post<{ path: string }>('/api/import-aseprite', { path }); await refreshTree(); close(); openPath(r.path); toast('Imported as ' + r.path); } catch (e) { toast((e as Error).message); } }}><I.import size={14} />Import as sprite</button>);
  }, [info]);
  useEffect(() => {
    if (!info || !ref.current) return;
    const c = ref.current, g = c.getContext('2d')!;
    const t = info.tags.find((x) => x.name === tag); const seq = t ? Array.from({ length: t.to - t.from + 1 }, (_, i) => t.from + i) : info.frames.map((_, i) => i);
    const k = Math.max(1, Math.min(16, Math.floor(320 / Math.max(info.width, info.height))));
    c.width = info.width * k; c.height = info.height * k; g.imageSmoothingEnabled = false;
    let i = 0, timer = 0;
    const step = () => { const f = seq[i % seq.length]; g.clearRect(0, 0, c.width, c.height); g.drawImage(info.sheet, f * info.width, 0, info.width, info.height, 0, 0, c.width, c.height); timer = window.setTimeout(step, info.frames[f]); i++; };
    step();
    return () => clearTimeout(timer);
  }, [info, tag]);
  if (err) return <div className="err">{err}</div>;
  return <div className="col-center"><canvas ref={ref} className="pix" />
    {info && info.tags.length > 0 && <div className="seg flat" style={{ marginTop: 14 }}><button className={!tag ? 'on' : ''} onClick={() => setTag('')}>All</button>{info.tags.map((t) => <button key={t.name} className={tag === t.name ? 'on' : ''} onClick={() => setTag(t.name)}>{t.name}</button>)}</div>}
  </div>;
}

function TrackerView({ path, setMeta }: { path: string } & MetaProps) {
  const playing = usePlaying(path);
  const [title, setTitle] = useState('');
  const [err, setErr] = useState('');
  useEffect(() => {
    let on = true;
    tracker().then((p) => { p.onMetadata((m: any) => { if (!on) return; setTitle(m.title || ''); setMeta([m.dur ? `${Math.floor(m.dur / 60)}:${String(Math.round(m.dur % 60)).padStart(2, '0')}` : '', m.type ? m.type.toUpperCase() : '', m.tracker || ''].filter(Boolean).join(' · ')); }); togglePlay(path); }).catch((e) => setErr(String(e.message || e)));
    return () => { on = false; stopAudio(); };
  }, [path]);
  return <div className="col-center">
    <Wave playing={playing} />
    {title && <div className="trk-title">{title}</div>}
    <button className="btn" style={{ marginTop: 14 }} onClick={() => togglePlay(path)}>{playing ? <><I.pauseFill size={12} />Pause</> : <><I.playFill size={12} />Play</>}</button>
    {err && <div className="err" style={{ marginTop: 10 }}>{err}</div>}
  </div>;
}

function PaletteView({ path, ver, setMeta, setExtra }: { path: string; ver: number; setExtra: (n: React.ReactNode) => void } & MetaProps) {
  const { data, err } = useAsync(() => readPalette(path), [path, ver]);
  const doc = useStore((s) => s.doc);
  useEffect(() => {
    if (!data) return;
    setMeta(`${data.length} colours`);
    setExtra(doc ? <button className="btn primary" onClick={() => {
      const d = get().doc!; const cur = new Set(d.palette);
      commit({ ...d, palette: [...d.palette, ...data.map((c) => fromHex(c.hex + 'ff')).filter((v) => !cur.has(v))] });
      toast(`Added ${data.length} colours to ${get().spritePath?.split('/').pop()?.replace('.sprite.json', '')}`);
    }}>Add to sprite palette</button> : null);
  }, [data, !!doc]);
  if (err) return <div className="err">{err}</div>;
  return <div className="palette-view">{(data || []).map((c: PaletteColor, i) => (
    <button key={i} className="pv-sw" title={'Copy ' + c.hex} onClick={() => { navigator.clipboard?.writeText(c.hex); toast('Copied ' + c.hex); }}>
      <i style={{ background: c.hex }} /><span className="mono">{c.hex}</span>{c.name && <span className="faint">{c.name}</span>}
    </button>))}</div>;
}

const SAMPLE = 'The quick brown fox jumps over the lazy dog';
function FontView({ path, setMeta }: { path: string } & MetaProps) {
  const bitmap = /\.(fnt|bdf)$/i.test(path);
  const [text, setText] = useState('GAME OVER · Press Start · 1234567890');
  const { data: fam, err } = useAsync(() => (bitmap ? Promise.resolve('') : loadFontFace(path)), [path]);
  const { data: bf, err: berr } = useAsync<BitmapFont | null>(() => (bitmap ? (ext(path) === 'bdf' ? readBdf(path) : readFnt(path)) : Promise.resolve(null)), [path]);
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => { if (bf) setMeta(`bitmap font · ${bf.glyphs.length} glyphs · ${bf.lineHeight}px line`); else if (fam) setMeta(ext(path).toUpperCase()); }, [bf, fam]);
  useEffect(() => {
    if (!bf || !ref.current) return;
    const c = ref.current, g = c.getContext('2d')!; const lines = [text, SAMPLE, bf.glyphs.join('')];
    c.width = 620; c.height = (bf.lineHeight * 3 + 6) * 3 + bf.lineHeight * 2 + 20; g.imageSmoothingEnabled = false;
    const lower = bf.glyphs.some((c) => c >= 'a' && c <= 'z');
    let y = 6; for (const [i, l] of lines.entries()) { const k = i === 0 ? 3 : 2; bf.draw(g, lower ? l : l.toUpperCase(), 8, y, k); y += bf.lineHeight * k + 10; }
  }, [bf, text]);
  if (err || berr) return <div className="err">{err || berr}</div>;
  return <div className="font-view">
    <input className="input" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.stopPropagation()} placeholder="Type to preview" />
    {bitmap ? <canvas ref={ref} className="pix" /> : fam && <div className="font-samples" style={{ fontFamily: fam }}>
      {[48, 32, 24, 16, 12].map((s) => <div key={s} style={{ fontSize: s }}><span className="fsz">{s}px</span>{s === 48 ? text : s === 12 ? 'ABCDEFGHIJKLMNOPQRSTUVWXYZ abcdefghijklmnopqrstuvwxyz 0123456789 !?.,:;' : SAMPLE}</div>)}
    </div>}
  </div>;
}

function AtlasView({ path, ver, setMeta }: { path: string; ver: number } & MetaProps) {
  const { data, err } = useAsync(async () => { const a = await readAtlas(path); return { a, img: await loadImage(api.fileUrl(a.image, ver)) }; }, [path, ver]);
  const play = useRef<HTMLCanvasElement>(null);
  const [tag, setTag] = useState('');
  useEffect(() => { if (data) setMeta(`${data.a.frames.length} frames · ${data.img.width}×${data.img.height} sheet`); }, [data]);
  useEffect(() => {
    if (!data || !play.current || !data.a.frames.length) return;
    const fr = data.a.frames; const t = data.a.tags.find((x) => x.name === tag);
    const seq = t ? fr.slice(t.from, t.to + 1) : fr;
    const mw = Math.max(...seq.map((f) => f.w)), mh = Math.max(...seq.map((f) => f.h));
    const k = Math.max(1, Math.min(10, Math.floor(200 / Math.max(mw, mh))));
    const c = play.current, g = c.getContext('2d')!; c.width = mw * k; c.height = mh * k; g.imageSmoothingEnabled = false;
    let i = 0, timer = 0;
    const step = () => { const f = seq[i++ % seq.length]; g.clearRect(0, 0, c.width, c.height); g.drawImage(data.img, f.x, f.y, f.w, f.h, 0, 0, f.w * k, f.h * k); timer = window.setTimeout(step, f.duration || 100); };
    step(); return () => clearTimeout(timer);
  }, [data, tag]);
  if (err) return <div className="err">{err}</div>;
  if (!data) return null;
  const k = Math.min(1, 420 / data.img.width, 260 / data.img.height) * Math.max(1, Math.floor(Math.min(420 / data.img.width, 260 / data.img.height)));
  return <div className="atlas-view">
    <div className="atlas-sheet checker" style={{ width: data.img.width * k, height: data.img.height * k }}>
      <img className="pix" src={data.img.src} style={{ width: '100%', height: '100%' }} />
      {data.a.frames.map((f, i) => <i key={i} title={f.name} style={{ left: f.x * k, top: f.y * k, width: f.w * k, height: f.h * k }} />)}
    </div>
    <div className="col-center"><canvas ref={play} className="pix checker" />
      {data.a.tags.length > 0 && <div className="seg flat" style={{ marginTop: 10 }}><button className={!tag ? 'on' : ''} onClick={() => setTag('')}>All</button>{data.a.tags.map((t) => <button key={t.name} className={tag === t.name ? 'on' : ''} onClick={() => setTag(t.name)}>{t.name}</button>)}</div>}
    </div>
  </div>;
}

function TilemapView({ path, ver, setMeta }: { path: string; ver: number } & MetaProps) {
  const { data, err } = useAsync<MapRender>(() => readTilemap(path), [path, ver]);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [zoom, setZoom] = useState(0);
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => { if (data) { setMeta(`${data.width}×${data.height} px${data.layers.length ? ` · ${data.layers.length} layers` : ''}`); setZoom(Math.max(0.25, Math.min(4, Math.floor(Math.min(640 / data.width, 320 / data.height) * 4) / 4 || 0.25))); } }, [data]);
  useEffect(() => {
    if (!data || !ref.current || !zoom) return;
    const c = ref.current; c.width = data.width; c.height = data.height;
    const g = c.getContext('2d')!; g.imageSmoothingEnabled = false; g.clearRect(0, 0, c.width, c.height); data.draw(g, hidden);
  }, [data, hidden, zoom]);
  if (err) return <div className="err">{err}</div>;
  return <div className="map-view">
    <div className="map-scroll"><canvas ref={ref} className="pix" style={data && zoom ? { width: data.width * zoom, height: data.height * zoom } : undefined} /></div>
    {data && <div className="map-bar">
      {data.layers.map((l) => <label key={l} className="map-layer"><input type="checkbox" checked={!hidden.has(l)} onChange={() => setHidden((h) => { const n = new Set(h); n.has(l) ? n.delete(l) : n.add(l); return n; })} />{l}</label>)}
      <span className="spacer" />
      <button className="icon-btn sm" onClick={() => setZoom((z) => Math.max(0.25, z / 2))}><I.minus size={12} /></button><span className="faint mono">{Math.round(zoom * 100)}%</span><button className="icon-btn sm" onClick={() => setZoom((z) => Math.min(8, z * 2))}><I.plus size={12} /></button>
    </div>}
  </div>;
}

function ModelView({ path, setMeta }: { path: string } & MetaProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    let dispose: (() => void) | null = null, on = true;
    import('../lib/model3d').then((m) => m.mountModel(ref.current!, path, (s) => on && setMeta(s))).then((d) => { if (on) dispose = d; else d(); }).catch((e) => setErr(String(e.message || e)));
    return () => { on = false; dispose?.(); };
  }, [path]);
  return <div className="model-view" ref={ref}>{err ? <div className="err">{err}</div> : <span className="model-hint">Drag to rotate · scroll to zoom</span>}</div>;
}

function TextView({ path, ver, code, setMeta }: { path: string; ver: number; code: boolean } & MetaProps) {
  const { data, err } = useAsync(() => fetchText(path), [path, ver]);
  const e = ext(path);
  useEffect(() => { if (data != null) setMeta(`${data.split('\n').length} lines`); }, [data]);
  const body = useMemo(() => {
    if (data == null) return null;
    if (e === 'md') return <div className="md text-md" dangerouslySetInnerHTML={{ __html: md(data) }} />;
    if (e === 'csv' || e === 'tsv') { const rows = parseCsv(data, e === 'tsv' ? '\t' : ','); return <div className="csv-wrap"><table className="csv">{rows.slice(0, 500).map((r, i) => <tr key={i}>{r.map((c, j) => (i === 0 ? <th key={j}>{c}</th> : <td key={j}>{c}</td>))}</tr>)}</table></div>; }
    let t = data; if (e === 'json') { try { t = JSON.stringify(JSON.parse(data), null, 2); } catch {} }
    const lines = t.split('\n').slice(0, 3000);
    return <pre className={'code-view ' + (code ? 'is-code' : '')}>{lines.map((l, i) => <div key={i}><span className="ln">{i + 1}</span>{l || ' '}</div>)}</pre>;
  }, [data]);
  if (err) return <div className="err">{err}</div>;
  return <div className="text-view">{body}</div>;
}
