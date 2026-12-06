import React, { useEffect, useState } from 'react';
import { showDialog } from './Menu';
import { newSprite, newScene, refreshTree, get, folderFor, toast } from '../store';
import { VIEWPORT_PRESETS } from '../../shared/spritefmt.js';
import { api, EngineDef } from '../lib/api';
import { I } from './Icons';
import { exportPNG, exportSheet, exportGIF } from '../actions';
import { newVector } from '../vector/vstore';
import { setView } from '../store';

type NewKind = 'sprite' | 'vector' | 'scene' | 'folder';
const VSIZES: [string, number, number][] = [['Square 1080', 1080, 1080], ['Portrait 9:16', 1080, 1920], ['Landscape 16:9', 1920, 1080], ['Icon 512', 512, 512]];

export function newAssetDialog(dir = '', initial: NewKind = 'sprite') {
  return showDialog((close) => <NewAsset dir={dir} initial={initial} close={close} />);
}

function NewAsset({ dir, initial, close }: { dir: string; initial: NewKind; close: () => void }) {
  const [kind, setKind] = useState(initial);
  const [name, setName] = useState(initial === 'scene' ? 'level' : initial === 'folder' ? 'folder' : initial === 'vector' ? 'drawing' : 'sprite');
  const [vw, setVw] = useState(1080), [vh, setVh] = useState(1080), [vbg, setVbg] = useState(true);
  const [w, setW] = useState(32), [h, setH] = useState(32), [frames, setFrames] = useState(1);
  const [preset, setPreset] = useState('pc');
  const layout = get().info?.project?.layout;
  const CATS = [['characters', 'Character'], ['items', 'Item'], ['tiles', 'Tile'], ['backgrounds', 'Background'], ['ui', 'UI'], ['effects', 'Effect']] as const;
  const [cat, setCat] = useState<string>(initial === 'scene' ? 'scenes' : dir ? '' : 'characters');
  const [folder, setFolder] = useState(dir || (initial === 'scene' ? folderFor('scenes') : folderFor('characters')));
  const pickCat = (c: string) => { setCat(c); setFolder(folderFor(c)); if (c === 'tiles') { setW(16); setH(16); } };
  const sizes = [8, 16, 24, 32, 48, 64, 96, 128];
  const go = async (e: React.FormEvent) => {
    e.preventDefault();
    if (kind === 'sprite') await newSprite(folder, name, w, h, frames);
    else if (kind === 'vector') { await newVector(folder, name, vw, vh, vbg ? '#ffffff' : null); await refreshTree(); setView('vector'); try { localStorage.setItem('drawMode', 'vector'); } catch {} }
    else if (kind === 'scene') await newScene(folder, name, VIEWPORT_PRESETS.find((p: any) => p.id === preset) || VIEWPORT_PRESETS[0]);
    else { await api.mkdir((folder ? folder + '/' : '') + name); await refreshTree(); }
    close();
  };
  return (
    <form onSubmit={go}>
      <h2>New {kind}</h2>
      <p>Saved into {get().info?.project?.name || 'your project'}{layout ? ` using the ${layout.name} folder layout` : ''}, where the agents can see it too.</p>
      <div className="seg" style={{ marginBottom: 14 }}>
        {(['sprite', 'vector', 'scene', 'folder'] as const).map((k) => <button type="button" key={k} className={kind === k ? 'on' : ''} onClick={() => { setKind(k); setName(k === 'scene' ? 'level' : k === 'vector' ? 'drawing' : k); if (k === 'scene') { setCat('scenes'); setFolder(folderFor('scenes')); } }}>{k === 'sprite' ? 'Pixel sprite' : k === 'vector' ? 'Vector drawing' : k[0].toUpperCase() + k.slice(1)}</button>)}
      </div>
      {kind === 'sprite' && layout && (
        <div className="cats">
          {CATS.map(([c, label]) => <button type="button" key={c} className={cat === c ? 'on' : ''} onClick={() => pickCat(c)}>{label}</button>)}
        </div>
      )}
      <div className="row"><label>Name</label><div className="field"><input autoFocus value={name} onChange={(e) => setName(e.target.value)} onFocus={(e) => e.target.select()} /></div></div>
      <div className="row"><label>Folder</label><div className="field"><input value={folder} placeholder="(project root)" onChange={(e) => { setFolder(e.target.value); setCat(''); }} /></div></div>
      {kind === 'sprite' && (
        <>
          <div className="presets" style={{ marginTop: 12 }}>
            {sizes.map((s) => <button type="button" key={s} className={w === s && h === s ? 'on' : ''} onClick={() => { setW(s); setH(s); }}>{s} × {s}</button>)}
          </div>
          <div className="row">
            <label>Size</label>
            <div className="field"><span className="k">W</span><input type="number" min={1} max={1024} value={w} onChange={(e) => setW(+e.target.value)} /></div>
            <div className="field"><span className="k">H</span><input type="number" min={1} max={1024} value={h} onChange={(e) => setH(+e.target.value)} /></div>
          </div>
          <div className="row"><label>Frames</label><div className="field"><input type="number" min={1} max={256} value={frames} onChange={(e) => setFrames(Math.max(1, +e.target.value))} /></div></div>
        </>
      )}
      {kind === 'vector' && (
        <>
          <div className="presets" style={{ marginTop: 12 }}>
            {VSIZES.map(([label, a, b]) => <button type="button" key={label} className={vw === a && vh === b ? 'on' : ''} onClick={() => { setVw(a); setVh(b); }}>{label}</button>)}
          </div>
          <div className="row">
            <label>Size</label>
            <div className="field"><span className="k">W</span><input type="number" min={1} max={16384} value={vw} onChange={(e) => setVw(+e.target.value)} /></div>
            <div className="field"><span className="k">H</span><input type="number" min={1} max={16384} value={vh} onChange={(e) => setVh(+e.target.value)} /></div>
          </div>
          <div className="row"><label>Background</label><div className="seg"><button type="button" className={vbg ? 'on' : ''} onClick={() => setVbg(true)}>White</button><button type="button" className={!vbg ? 'on' : ''} onClick={() => setVbg(false)}>Transparent</button></div></div>
        </>
      )}
      {kind === 'scene' && (
        <div className="viewports">
          {VIEWPORT_PRESETS.filter((p: any) => !p.legacy).map((p: any) => {
            const k = 22 / Math.max(p.width, p.height);
            return (
              <button type="button" key={p.id} className={'vp ' + (preset === p.id ? 'on' : '')} onClick={() => setPreset(p.id)}>
                <span className="vp-shape"><i style={{ width: Math.round(p.width * k), height: Math.round(p.height * k) }} /></span>
                <span className="vp-text"><b>{p.name}</b><span>{p.hint}</span></span>
                <span className="vp-size mono">{p.width}×{p.height}</span>
              </button>
            );
          })}
        </div>
      )}
      <div className="actions"><button type="button" className="btn" onClick={() => close()}>Cancel</button><button className="btn primary">Create</button></div>
    </form>
  );
}

export function exportDialog() {
  return showDialog((close) => <Export close={close} />);
}

function Export({ close }: { close: () => void }) {
  const d = get().doc!;
  const [kind, setKind] = useState<'png' | 'sheet' | 'gif'>(d.frames.length > 1 ? 'sheet' : 'png');
  const [scale, setScale] = useState(kind === 'gif' ? 4 : 1);
  const [cols, setCols] = useState(0);
  const [dest, setDest] = useState<'download' | 'workspace'>('workspace');
  const go = async () => {
    const ws = dest === 'workspace';
    if (kind === 'png') await exportPNG(scale, ws);
    else if (kind === 'sheet') await exportSheet(scale, ws, cols);
    else await exportGIF(scale, ws);
    close();
  };
  return (
    <div>
      <h2>Export</h2>
      <p>{d.width}×{d.height}, {d.frames.length} frame{d.frames.length > 1 ? 's' : ''}. Sprite sheets come with a JSON atlas (frames, durations, tags, pivot) that game engines can read.</p>
      <div className="seg" style={{ marginBottom: 14 }}>
        <button className={kind === 'png' ? 'on' : ''} onClick={() => setKind('png')}>Frame PNG</button>
        <button className={kind === 'sheet' ? 'on' : ''} onClick={() => setKind('sheet')}>Sprite sheet</button>
        <button className={kind === 'gif' ? 'on' : ''} onClick={() => { setKind('gif'); setScale(Math.max(scale, 4)); }}>GIF</button>
      </div>
      <div className="row"><label>Scale</label>
        <div className="seg" style={{ flex: 1 }}>{[1, 2, 4, 8, 10].map((s) => <button key={s} className={scale === s ? 'on' : ''} onClick={() => setScale(s)}>{s}×</button>)}</div>
      </div>
      {kind === 'sheet' && <div className="row"><label>Columns</label><div className="field"><input type="number" min={0} value={cols} onChange={(e) => setCols(Math.max(0, +e.target.value))} /><span className="u">{cols ? '' : 'one row'}</span></div></div>}
      <div className="row"><label>Save to</label>
        <div className="seg" style={{ flex: 1 }}>
          <button className={dest === 'workspace' ? 'on' : ''} onClick={() => setDest('workspace')}>{(folderFor('exports') || 'exports')}/ folder</button>
          <button className={dest === 'download' ? 'on' : ''} onClick={() => setDest('download')}>Download</button>
        </div>
      </div>
      <div className="actions"><button className="btn" onClick={() => close()}>Cancel</button><button className="btn primary" onClick={go}>Export</button></div>
    </div>
  );
}

export function shortcutsDialog() {
  const rows: [string, string][] = [
    ['B / E / G', 'Pencil, eraser, fill'], ['L / U / O', 'Line, rectangle, ellipse'], ['I or Alt-click', 'Eyedropper'], ['M / V / H', 'Select, move, hand'],
    ['Space + drag', 'Pan'], ['⌘ + scroll, pinch', 'Zoom'], ['0', 'Fit to screen'], ['[ ]', 'Brush size'], ['X', 'Swap colours'], ['Right-click', 'Draw with secondary colour'],
    ['Shift (shapes)', 'Square / 45° line'], ['Shift (fill)', 'Replace colour everywhere'], ['⌘Z / ⇧⌘Z', 'Undo / redo'], ['⌘C ⌘X ⌘V', 'Copy, cut, paste'], ['⌘A / ⌘D', 'Select all / deselect'],
    ['Delete', 'Clear selection'], [', and .', 'Previous / next frame'], ['Enter', 'Play / pause'], ['N / ⇧N', 'New frame / duplicate frame'], ['⌘J', 'Toggle agent panel'], ['⌘K', 'Focus agent prompt'], ['Tab', 'Hide panels'],
  ];
  return showDialog((close) => (
    <div>
      <h2>Keyboard shortcuts</h2>
      <div style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '6px 18px', margin: '14px 0' }}>
        {rows.map(([k, v]) => <React.Fragment key={k}><span className="mono" style={{ color: 'var(--text)' }}>{k}</span><span className="muted">{v}</span></React.Fragment>)}
      </div>
      <div className="actions"><button className="btn primary" onClick={() => close()}>Done</button></div>
    </div>
  ));
}

// ---------------------------------------------------------------------------------------
// Projects

export function newProjectDialog() {
  return showDialog((close) => <NewProject close={close} />);
}

const ENGINE_ORDER = ['none', 'godot', 'unity', 'unreal', 'gamemaker', 'phaser'];

function NewProject({ close }: { close: () => void }) {
  const [engines, setEngines] = useState<Record<string, EngineDef>>({});
  const [name, setName] = useState('My game');
  const [parent, setParent] = useState('');
  const [home, setHome] = useState('');
  const [engine, setEngine] = useState('godot');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => { api.projects().then((p) => { setEngines(p.engines); setHome(p.home); setParent(p.defaultParent); }).catch((e) => setErr(e.message)); }, []);
  const [picking, setPicking] = useState(false);
  const pick = async () => {
    setPicking(true);
    try { const r = await api.post<{ path?: string; canceled?: boolean }>('/api/pick-folder', { start: parent, prompt: 'Where should the new project go?' }); if (r.path) setParent(r.path); }
    catch (x) { setErr((x as Error).message); }
    setPicking(false);
  };
  const go = async (ev: React.FormEvent) => {
    ev.preventDefault();
    setBusy(true); setErr('');
    try { await api.post('/api/projects/create', { name, parent, engine }); toast('Project created'); }
    catch (x) { setErr((x as Error).message); setBusy(false); }
    // the server announces the switch and the app reloads into the new project
  };
  return (
    <form onSubmit={go} className="new-project">
      <h2>New project</h2>
      <p>A project is a folder. Claude works inside it, and assets are filed the way your engine expects.</p>
      <div className="row"><label>Name</label><div className="field"><input autoFocus value={name} onChange={(x) => setName(x.target.value)} onFocus={(x) => x.target.select()} /></div></div>
      <div className="row"><label>Location</label>
        <button type="button" className="folder-field" onClick={pick} disabled={picking} title="Choose the folder the project goes in">
          <I.folder size={14} /><span className="mono">{picking ? 'Choose a folder in the Finder window…' : (parent || '~').replace(home, '~')}</span>
          <span className="btn small">Choose…</span>
        </button>
      </div>
      <div className="faint" style={{ margin: '-2px 0 14px 66px', fontSize: 11 }}>Creates <span className="mono">{(parent || '~').replace(home, '~')}/{name || '…'}</span></div>
      <div className="section-t" style={{ marginBottom: 6 }}>Game engine</div>
      <div className="engines">
        {ENGINE_ORDER.filter((k) => engines[k]).map((k) => (
          <button type="button" key={k} className={'engine ' + (engine === k ? 'on' : '')} onClick={() => setEngine(k)}>
            <b>{engines[k].name}</b>
            <span>{engines[k].blurb}</span>
          </button>
        ))}
      </div>
      {err && <div className="err-box">{err}</div>}
      <div className="actions"><button type="button" className="btn" onClick={() => close()}>Cancel</button><button className="btn primary" disabled={busy || !name.trim()}>{busy ? 'Creating…' : 'Create project'}</button></div>
    </form>
  );
}

export function engineDialog() {
  return showDialog((close) => <EnginePicker close={close} />);
}

function EnginePicker({ close }: { close: () => void }) {
  const [engines, setEngines] = useState<Record<string, EngineDef>>({});
  const cur = get().info?.project?.engine || 'none';
  const [engine, setEngine] = useState(cur);
  useEffect(() => { api.projects().then((p) => setEngines(p.engines)); }, []);
  return (
    <div className="new-project">
      <h2>Game engine</h2>
      <p>Switching adds that engine's folders. Nothing is moved; ask Claude to reorganise existing assets if you want.</p>
      <div className="engines">
        {ENGINE_ORDER.filter((k) => engines[k]).map((k) => (
          <button type="button" key={k} className={'engine ' + (engine === k ? 'on' : '')} onClick={() => setEngine(k)}><b>{engines[k].name}</b><span>{engines[k].blurb}</span></button>
        ))}
      </div>
      <div className="actions"><button className="btn" onClick={() => close()}>Cancel</button>
        <button className="btn primary" disabled={engine === cur} onClick={async () => { await api.post('/api/projects/update', { engine }); toast('Engine set to ' + engines[engine].name); refreshTree(); close(); }}>Use {engines[engine]?.name || ''}</button></div>
    </div>
  );
}
