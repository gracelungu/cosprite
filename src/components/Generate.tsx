// AI generation in the app. Generating happens in the chat: the agent runs `sprite gen …`, with the
// sprite settings picked here. This file also holds the provider keys dialog and sheet/video import,
// which run on the local server with progress on the event socket.
import React, { useEffect, useState } from 'react';
import { create } from 'zustand';
import { showDialog } from './Menu';
import { get, set, refreshTree, openSprite, toast } from '../store';
import { api, onEvent } from '../lib/api';
import { uid } from '../../shared/spritefmt.js';
import { I } from './Icons';
import { MODES, useSpriteSettings, setSpriteSettings, type GenMode, type SpriteSettings } from '../spriteSettings';
export { useSpriteSettings, setSpriteSettings, spriteSettingsContext, spriteSettingsLabel } from '../spriteSettings';

interface ProviderRow { cli?: boolean; id: string; name: string; blurb: string; site: string; env: string[]; configured: boolean; source: string | null; hint: string | null; models: { image: string; edit: string; video: string | null } }
interface ProviderInfo { providers: ProviderRow[]; defaults: { image: string | null; video: string | null }; configFile: string; ffmpeg: boolean }
const loadProviders = () => fetch('/api/gen/providers').then((r) => r.json() as Promise<ProviderInfo>);

// ---------------------------------------------------------------------------------------
// Jobs: generations take from seconds to minutes, so they run in the background with a status pill.

interface Job { id: string; label: string; text: string; error?: string; done?: boolean; path?: string }
const useJobs = create<{ jobs: Job[] }>(() => ({ jobs: [] }));
const patchJob = (id: string, p: Partial<Job>) => useJobs.setState((s) => ({ jobs: s.jobs.map((j) => (j.id === id ? { ...j, ...p } : j)) }));
const dropJob = (id: string) => useJobs.setState((s) => ({ jobs: s.jobs.filter((j) => j.id !== id) }));

/** Run one generation on the server. Resolves with its result; also opens the sprite it made. */
export async function runGen<T = any>(op: string, body: object, label: string, open = true): Promise<T | undefined> {
  const id = uid('gen');
  useJobs.setState((s) => ({ jobs: [...s.jobs, { id, label, text: 'starting…' }] }));
  const off = onEvent((m) => { if (m.type === 'gen' && m.id === id && m.text) patchJob(id, { text: m.text }); });
  try {
    const r = await api.post<any>(`/api/gen/${op}`, { ...body, jobId: id });
    patchJob(id, { done: true, text: r.path ? `saved ${r.path}` : r.image ? `saved ${r.image}` : 'done', path: r.path || r.image });
    await refreshTree();
    if (open && r.path && r.path.endsWith('.sprite.json')) await openSprite(r.path);
    setTimeout(() => dropJob(id), 6000);
    return r as T;
  } catch (e) {
    patchJob(id, { done: true, error: (e as Error).message });
    return undefined;
  } finally { off(); }
}

export function GenJobs() {
  const jobs = useJobs((s) => s.jobs);
  if (!jobs.length) return null;
  return (
    <div className="gen-jobs">
      {jobs.map((j) => (
        <div key={j.id} className={'gen-job ' + (j.error ? 'err' : j.done ? 'ok' : '')}>
          {j.error ? <I.closeCircle size={15} /> : j.done ? <I.checkCircle size={15} /> : <span className="gen-spin" />}
          <span className="gj-text"><b>{j.label}</b><span>{j.error || j.text}</span></span>
          {(j.done || j.error) && <button className="ib xs" onClick={() => dropJob(j.id)} title="Dismiss"><I.close size={12} /></button>}
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------------------
// Sprite settings: generation happens in the chat. You describe the sprite to the agent, and these
// settings (picked with the "Sprite settings" button in the composer) travel with your message so
// the agent runs `sprite gen …` with them.

/** Open the chat ready to generate: settings on, optional text in the message box. */
export function generateInChat(text = '', mode?: GenMode) {
  setSpriteSettings({ on: true, ...(mode ? { mode } : {}) });
  set({ agentOpen: true });
  setTimeout(() => {
    if (text) window.dispatchEvent(new CustomEvent('agent:insert', { detail: text }));
    window.dispatchEvent(new Event('agent:focus'));
  }, 120);
}

/** Redraw the current frame: the chat gets "Redraw frame N of <sprite>: " to finish. */
export function editFrameInChat() {
  const s = get();
  if (!s.doc || !s.spritePath) return;
  generateInChat(`In ${s.spritePath}, redraw frame ${s.frame + 1} (index ${s.frame}): `);
}

export async function spriteSettingsDialog() {
  const info = await loadProviders().catch(() => null);
  return showDialog((close) => <SettingsBody info={info} close={close} />);
}

function SettingsBody({ info, close }: { info: ProviderInfo | null; close: () => void }) {
  const cur = useSpriteSettings();
  const [s, setS] = useState<SpriteSettings>(cur);
  const put = (p: Partial<SpriteSettings>) => setS((x) => ({ ...x, ...p }));
  const [more, setMore] = useState(false);
  const ready = (info?.providers || []).filter((p) => p.configured);
  const videoReady = ready.filter((p) => p.models.video);
  const canVideo = videoReady.length > 0 && !!info?.ffmpeg;
  const hint = MODES.find((m) => m.id === s.mode)!.hint;
  const save = (e: React.FormEvent) => { e.preventDefault(); setSpriteSettings({ ...s, on: true }); close(); setTimeout(() => window.dispatchEvent(new Event('agent:focus')), 60); };
  const multi = s.mode === 'auto' || s.mode === 'sheet' || s.mode === 'animate';

  return (
    <form onSubmit={save} className="gen-dialog">
      <h2><I.sparkle size={16} /> Sprite settings</h2>
      <p className="faint">Describe what you want in the chat. Claude generates it with these settings.</p>
      {info && !ready.length && <p className="warn">No image provider has a key yet, so Claude can’t generate. Add one under <b>Providers</b>.</p>}
      <div className="seg" style={{ marginBottom: 10 }}>
        {MODES.map((m) => <button type="button" key={m.id} className={s.mode === m.id ? 'on' : ''} disabled={m.id === 'animate' && !canVideo} title={m.id === 'animate' && !canVideo ? (info?.ffmpeg ? 'Add a key for a provider with video (fal, Gemini or Replicate)' : 'Needs ffmpeg installed') : ''} onClick={() => put({ mode: m.id })}>{m.short}</button>)}
      </div>
      <p>{hint}</p>

      {multi && <div className="row"><label>Frames</label>
        <div className="seg" style={{ flex: 1 }}>{(s.mode === 'animate' ? [8, 12, 16, 24] : [4, 6, 8, 12, 16]).map((n) => <button type="button" key={n} className={s.frames === n ? 'on' : ''} onClick={() => put({ frames: n })}>{n}</button>)}</div>
      </div>}
      {s.mode === 'animate' && <div className="row"><label>Clip</label>
        <div className="seg" style={{ flex: 1 }}>{[3, 4, 5, 6, 8].map((n) => <button type="button" key={n} className={s.seconds === n ? 'on' : ''} onClick={() => put({ seconds: n })}>{n}s</button>)}</div>
      </div>}
      {s.mode === 'turnaround' && <div className="row"><label>Views</label><div className="field"><input value={s.views} onChange={(e) => put({ views: e.target.value })} /></div></div>}
      {s.mode !== 'image' && <div className="row"><label>Pixel size</label>
        <div className="seg" style={{ flex: 1 }}>{[32, 48, 64, 96, 128, 0].map((n) => <button type="button" key={n} className={s.frameSize === n ? 'on' : ''} onClick={() => put({ frameSize: n })}>{n || 'Full'}</button>)}</div>
      </div>}

      <button type="button" className="link" onClick={() => setMore(!more)}>{more ? 'Fewer options' : 'More options'}</button>
      {more && <>
        <div className="row"><label>Provider</label>
          <div className="field"><select value={s.provider} onChange={(e) => put({ provider: e.target.value, model: '' })}>
            <option value="">Default{info?.defaults.image ? ` (${info.providers.find((p) => p.id === info.defaults.image)?.name})` : ''}</option>
            {ready.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select></div>
          <div className="field"><input value={s.model} placeholder={info?.providers.find((p) => p.id === (s.provider || info.defaults.image))?.models.image || 'model'} onChange={(e) => put({ model: e.target.value })} /></div>
        </div>
        {(s.mode === 'animate' || s.mode === 'auto') && videoReady.length > 0 && <div className="row"><label>Video</label>
          <div className="field"><select value={s.videoProvider} onChange={(e) => put({ videoProvider: e.target.value })}>
            <option value="">Default</option>
            {videoReady.map((p) => <option key={p.id} value={p.id}>{p.name} · {p.models.video}</option>)}
          </select></div>
        </div>}
        <div className="row"><label>Style</label><div className="field"><input value={s.style} placeholder="clean pixel art, limited palette, dark 1px outline" onChange={(e) => put({ style: e.target.value })} /></div></div>
        {s.mode !== 'image' && <div className="row"><label>Colours</label><div className="field"><input type="number" min={0} max={256} value={s.colors} onChange={(e) => put({ colors: Math.max(0, +e.target.value) })} /><span className="u">{s.colors ? 'max' : 'keep all'}</span></div>
          <label style={{ width: 'auto' }}>FPS</label><div className="field"><input type="number" min={1} max={60} value={s.fps} onChange={(e) => put({ fps: Math.max(1, +e.target.value) })} /></div></div>}
        {s.mode !== 'image' && <label className="check"><input type="checkbox" checked={s.keepBg} onChange={(e) => put({ keepBg: e.target.checked })} /> Keep the background</label>}
      </>}
      <div className="actions">
        <button type="button" className="btn" onClick={() => { close(); providersDialog(); }}><I.gear size={14} />Providers</button>
        <span className="spacer" />
        {cur.on && <button type="button" className="btn" onClick={() => { setSpriteSettings({ on: false }); close(); }} title="Switch the chat back to Code: the agent draws sprites itself">Use Code instead</button>}
        <button className="btn primary"><I.check size={14} />Use these settings</button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------------------------------
// Providers

export function providersDialog(message = '') {
  return showDialog((close) => <Providers message={message} close={close} />);
}

function Providers({ message, close }: { message: string; close: () => void }) {
  const [info, setInfo] = useState<ProviderInfo | null>(null);
  const [edit, setEdit] = useState<Record<string, { key?: string; image?: string; edit?: string; video?: string }>>({});
  useEffect(() => { loadProviders().then(setInfo).catch((e) => toast(e.message)); }, []);
  if (!info) return <div><h2>Image & video providers</h2><p className="muted">Loading…</p></div>;
  const field = (id: string, k: 'key' | 'image' | 'edit' | 'video', v: string) => setEdit({ ...edit, [id]: { ...edit[id], [k]: v } });
  const saveAll = async () => {
    try {
      let next = info;
      for (const [id, p] of Object.entries(edit)) next = { ...next, ...(await api.post<ProviderInfo>('/api/gen/providers', { id, ...p })) };
      setInfo({ ...info, ...next });
      setEdit({});
      toast('Providers saved');
      close();
    } catch (e) { toast((e as Error).message); }
  };
  const setDefault = async (kind: 'image' | 'video', id: string) => setInfo({ ...info, ...(await api.post<ProviderInfo>('/api/gen/providers', { id, defaultFor: [kind] })) });
  return (
    <div className="providers">
      <h2>Image & video providers</h2>
      <p>{message || 'cosprite calls these on your behalf from this computer. Keys are saved in ' + info.configFile.replace(/^\/(Users|home)\/[^/]+/, '~') + ' and never shown again; environment variables work too.'}</p>
      {!info.ffmpeg && <p className="warn">ffmpeg is not installed, so video animation and video import are off. Install it with <code>brew install ffmpeg</code>.</p>}
      {info.providers.map((p) => (
        <div key={p.id} className={'prov ' + (p.configured ? 'on' : '')}>
          <div className="prov-h">
            <b>{p.name}</b>
            <span className="faint">{p.cli ? (p.configured ? 'installed, uses your ChatGPT sign-in' : 'Codex CLI not installed') : p.configured ? `key ${p.hint} from ${p.source === 'settings' ? 'settings' : p.source}` : 'no key'}</span>
            <span className="spacer" />
            <a href={p.site} target="_blank" rel="noreferrer" className="link">{p.cli ? 'Get Codex' : 'Get a key'}</a>
          </div>
          <p className="faint">{p.blurb}</p>
          {p.cli ? (!p.configured && <p className="faint">Install with <code>npm install -g @openai/codex</code>, run <code>codex</code> once and sign in with ChatGPT, then reopen this window.</p>) : <div className="row">
            <div className="field"><input type="password" autoComplete="off" placeholder={p.configured ? 'Replace key…' : `Paste key (or set ${p.env[0]})`} value={edit[p.id]?.key ?? ''} onChange={(e) => field(p.id, 'key', e.target.value)} /></div>
          </div>}
          {!p.cli && <div className="row models">
            <div className="field"><span className="k">Image</span><input value={edit[p.id]?.image ?? p.models.image} onChange={(e) => field(p.id, 'image', e.target.value)} /></div>
            <div className="field"><span className="k">Edit</span><input value={edit[p.id]?.edit ?? p.models.edit} onChange={(e) => field(p.id, 'edit', e.target.value)} /></div>
            {p.models.video !== null && <div className="field"><span className="k">Video</span><input value={edit[p.id]?.video ?? p.models.video ?? ''} onChange={(e) => field(p.id, 'video', e.target.value)} /></div>}
          </div>}
          {p.configured && <div className="prov-defaults">
            <label className="check"><input type="radio" name="dimg" checked={info.defaults.image === p.id} onChange={() => setDefault('image', p.id)} /> Default for images</label>
            {p.models.video && <label className="check"><input type="radio" name="dvid" checked={info.defaults.video === p.id} onChange={() => setDefault('video', p.id)} /> Default for video</label>}
            {p.source === 'settings' && <button className="link danger" onClick={async () => setInfo({ ...info, ...(await api.post<ProviderInfo>('/api/gen/providers', { id: p.id, key: '' })) })}>Remove key</button>}
          </div>}
        </div>
      ))}
      <div className="actions"><button className="btn" onClick={() => close()}>Close</button><button className="btn primary" disabled={!Object.keys(edit).length} onClick={saveAll}>Save</button></div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------
// Import a sheet image or a video from the project as a sprite (Sprite Studio's "Edit frames")

export function sheetImportDialog(path: string, kind: 'image' | 'video') {
  return showDialog((close) => <SheetImport path={path} kind={kind} close={close} />);
}

function SheetImport({ path, kind, close }: { path: string; kind: 'image' | 'video'; close: () => void }) {
  const [layout, setLayout] = useState<'auto' | 'grid'>('auto');
  const [cols, setCols] = useState(4), [rows, setRows] = useState(1);
  const [frames, setFrames] = useState(12);
  const [start, setStart] = useState(''), [end, setEnd] = useState('');
  const [frameSize, setFrameSize] = useState(64), [colors, setColors] = useState(32);
  const [keepBg, setKeepBg] = useState(false);
  const [anchor, setAnchor] = useState(kind === 'video' ? 'none' : 'bottom');
  const go = () => {
    const common = { frameSize, colors, removeBg: !keepBg, anchor };
    close();
    if (kind === 'image') runGen('from-image', { image: path, layout, cols, rows, ...common }, 'Sheet · ' + path.split('/').pop());
    else runGen('from-video', { video: path, frames, start: start || undefined, end: end || undefined, ...common }, 'Video · ' + path.split('/').pop());
  };
  return (
    <div>
      <h2>{kind === 'image' ? 'Make a sprite from this sheet' : 'Extract frames to a sprite'}</h2>
      <p>{path}</p>
      {kind === 'image' ? <>
        <div className="seg" style={{ marginBottom: 12 }}>
          <button className={layout === 'auto' ? 'on' : ''} onClick={() => setLayout('auto')}>Find sprites</button>
          <button className={layout === 'grid' ? 'on' : ''} onClick={() => setLayout('grid')}>Grid</button>
        </div>
        {layout === 'grid' && <div className="row"><label>Grid</label>
          <div className="field"><span className="k">Cols</span><input type="number" min={1} value={cols} onChange={(e) => setCols(Math.max(1, +e.target.value))} /></div>
          <div className="field"><span className="k">Rows</span><input type="number" min={1} value={rows} onChange={(e) => setRows(Math.max(1, +e.target.value))} /></div>
        </div>}
      </> : <>
        <div className="row"><label>Frames</label><div className="field"><input type="number" min={1} max={240} value={frames} onChange={(e) => setFrames(Math.max(1, +e.target.value))} /></div></div>
        <div className="row"><label>Range</label>
          <div className="field"><span className="k">From</span><input value={start} placeholder="0 s" onChange={(e) => setStart(e.target.value)} /></div>
          <div className="field"><span className="k">To</span><input value={end} placeholder="end" onChange={(e) => setEnd(e.target.value)} /></div>
        </div>
      </>}
      <div className="row"><label>Line up</label>
        <div className="seg" style={{ flex: 1 }}>{[['bottom', 'Feet'], ['center', 'Centre'], ['none', 'Keep motion']].map(([v, l]) => <button key={v} className={anchor === v ? 'on' : ''} onClick={() => setAnchor(v)}>{l}</button>)}</div>
      </div>
      <div className="row"><label>Pixel size</label>
        <div className="seg" style={{ flex: 1 }}>{[32, 48, 64, 96, 128, 0].map((n) => <button key={n} className={frameSize === n ? 'on' : ''} onClick={() => setFrameSize(n)}>{n || 'Full'}</button>)}</div>
      </div>
      <div className="row"><label>Colours</label><div className="field"><input type="number" min={0} max={256} value={colors} onChange={(e) => setColors(Math.max(0, +e.target.value))} /><span className="u">{colors ? 'max' : 'keep all'}</span></div></div>
      <label className="check"><input type="checkbox" checked={keepBg} onChange={(e) => setKeepBg(e.target.checked)} /> Keep the background</label>
      <div className="actions"><button className="btn" onClick={() => close()}>Cancel</button><button className="btn primary" onClick={go}>Make sprite</button></div>
    </div>
  );
}
