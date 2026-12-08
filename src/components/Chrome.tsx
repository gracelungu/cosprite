import React from 'react';
import { useStore, set, get, setView, save, saveScene, undo, redo, openSprite, openScene, refreshTree, toast, toggleBottom, openImage } from '../store';
import { I, Logo } from './Icons';
import { openMenu } from './Menu';
import { prompt, confirm } from './Menu';
import { newAssetDialog, exportDialog, shortcutsDialog, newProjectDialog, engineDialog } from './Dialogs';
import ColorPopover, { css } from './ColorPopover';
import * as A from '../actions';
import { api } from '../lib/api';
import type { Tool } from '../store';
import { useV, vget, saveVector, flushVectorSave, openVector, vundo, vredo } from '../vector/vstore';
import { exportVectorDialog } from '../vector/VectorPanels';
import { generateInChat, providersDialog, editFrameInChat } from './Generate';

/** Square icon button used across the docked chrome. */
export function TB({ icon, on, onClick, disabled, title, label, accent }: { icon: React.ReactNode; on?: boolean; onClick?: (e: React.MouseEvent) => void; disabled?: boolean; title?: string; label?: string; accent?: boolean }) {
  return (
    <button className={'tb ' + (on ? 'on ' : '') + (accent ? 'accent ' : '') + (label ? 'wide' : '')} onClick={onClick} disabled={disabled} title={title}>
      {icon}{label && <span>{label}</span>}
    </button>
  );
}

export function TopBar() {
  const view = useStore((s) => s.view);
  const spritePath = useStore((s) => s.spritePath), scenePath = useStore((s) => s.scenePath), imagePath = useStore((s) => s.imagePath);
  const vpath = useV((s) => s.path), vsave = useV((s) => s.saveState), vpast = useV((s) => s.past.length), vfuture = useV((s) => s.future.length), vdoc = useV((s) => s.doc);
  const saveState0 = useStore((s) => (s.view === 'sprite' ? s.saveState : s.sceneSaveState));
  const saveState = view === 'vector' ? vsave : view === 'image' ? 'saved' : saveState0;
  const agentOpen = useStore((s) => s.agentOpen), rightOpen = useStore((s) => s.rightOpen);
  const past0 = useStore((s) => (s.view === 'sprite' ? s.past.length : s.scenePast.length));
  const future0 = useStore((s) => (s.view === 'sprite' ? s.future.length : s.sceneFuture.length));
  const past = view === 'vector' ? vpast : view === 'image' ? 0 : past0, future = view === 'vector' ? vfuture : view === 'image' ? 0 : future0;
  const path = view === 'sprite' ? spritePath : view === 'vector' ? vpath : view === 'image' ? imagePath : scenePath;
  const title = path ? path.split('/').pop()!.replace(/\.(sprite|scene|vector)\.json$/, '') : 'cosprite';
  const stateColor = saveState === 'saved' ? 'var(--green)' : saveState === 'error' ? 'var(--red)' : 'var(--orange)';

  const docMenu = (e: React.MouseEvent) => {
    if (!path || view === 'image') return;
    openMenu((e.currentTarget as HTMLElement).getBoundingClientRect(), [
      { label: 'Rename…', onClick: async () => {
        const ext = view === 'sprite' ? '.sprite.json' : view === 'vector' ? '.vector.json' : '.scene.json';
        const n = await prompt('Rename', title); if (!n || n === title) return;
        const to = path.split('/').slice(0, -1).concat(n + ext).join('/');
        await (view === 'sprite' ? save() : view === 'vector' ? saveVector() : saveScene());
        try { await api.rename(path, to); await refreshTree(); view === 'sprite' ? await openSprite(to) : view === 'vector' ? await openVector(to) : await openScene(to); } catch (err) { toast((err as Error).message); }
      } },
      { label: 'Duplicate', onClick: async () => { if (view === 'vector') await flushVectorSave(); const r = await api.duplicate(path); await refreshTree(); view === 'sprite' ? openSprite(r.path) : view === 'vector' ? openVector(r.path) : openScene(r.path); } },
      ...(view === 'sprite' ? [{ label: 'Export…', sc: '⇧⌘E', onClick: exportDialog }, { sep: true }, { label: 'Resize canvas…', onClick: resizeDialog }, { label: 'Trim to content', onClick: A.trimToContent },
        { label: 'Line up all frames', onClick: () => A.alignFrames('bottom') }, { label: 'Remove background', onClick: () => A.removeBackground() },
        { label: 'Edit frame with AI…', icon: <I.wand size={14} />, onClick: editFrameInChat }, { label: 'Animate with AI…', icon: <I.sparkle size={14} />, onClick: () => generateInChat('Animate this sprite: ', 'animate') }] : []),
      ...(view === 'vector' ? [{ label: 'Export…', sc: '⇧⌘E', onClick: exportVectorDialog }] : []),
      { sep: true },
      { label: 'Copy path for agent', onClick: () => { navigator.clipboard?.writeText(path); toast('Copied ' + path); } },
      { label: 'Keyboard shortcuts', sc: '?', onClick: shortcutsDialog },
      { sep: true },
      { label: 'Move to trash', danger: true, onClick: async () => { if (await confirm(`Delete “${title}”?`, 'It moves to .studio/trash inside your workspace.')) { await api.remove(path); await refreshTree(); } } },
    ]);
  };

  const doc = useStore((s) => s.doc), scene = useStore((s) => s.scene);
  const sub = view === 'vector' && vdoc ? `Vector · ${vdoc.width}×${vdoc.height}${vdoc.rig ? ` · rig ${vdoc.rig.bones.length} bones · ${(vdoc.clips || []).length} clips` : ''}`
    : view === 'sprite' && doc ? `Sprite · ${doc.width}×${doc.height} · ${doc.frames.length} frame${doc.frames.length > 1 ? 's' : ''}`
    : view === 'image' ? (imagePath ? 'Image' + (imagePath.startsWith('generated/') ? ' · AI generation' : '') : 'Pictures') : view === 'scene' && scene ? `Scene · ${scene.viewport.width}×${scene.viewport.height} · ${scene.objects.length} objects` : 'No file open';
  const bottomOpen = useStore((s) => s.bottomOpen);
  const ask = () => { set({ agentOpen: true }); setTimeout(() => window.dispatchEvent(new Event('agent:focus')), 60); };

  return (
    <div className="topbar">
      <div className="logo" aria-hidden="true"><Logo size={16} /></div>
      <ProjectChip />
      <span className="crumb-sep">/</span>
      <button className="chip" onClick={docMenu} title="File menu">
        <span className="chip-text">
          <b>{title}</b>
          <span className="sub"><span className="dot" style={{ background: stateColor }} />{sub}</span>
        </span>
        <I.chevronDown size={12} />
      </button>
      <div className="tb-group">
        <button className="icon-btn" onClick={() => (view === 'vector' ? vundo() : undo())} disabled={!past} title="Undo (⌘Z)"><I.undo size={16} /></button>
        <button className="icon-btn" onClick={() => (view === 'vector' ? vredo() : redo())} disabled={!future} title="Redo (⇧⌘Z)"><I.redo size={16} /></button>
      </div>

      <div className="tb-center">
        <div className="segmented mode-switch" role="tablist" aria-label="Editor">
          <button role="tab" aria-selected={view === 'sprite'} className={view === 'sprite' ? 'on' : ''} onClick={() => setView('sprite')} title="Draw pixel sprites"><I.grid size={13} />Draw</button>
          <button role="tab" aria-selected={view === 'vector'} className={view === 'vector' ? 'on' : ''} onClick={() => { if (!vget().doc) return void newAssetDialog('', 'vector'); setView('vector'); }} title="Vector drawings and 2D rigs"><I.brush size={13} />Vector</button>
          <button role="tab" aria-selected={view === 'image'} className={view === 'image' ? 'on' : ''} onClick={() => openImage(get().imagePath)} title="Pictures and AI-generated sprite sheets"><I.image size={13} />Image</button>
        </div>
        <div className="segmented">
          <button className={view === 'scene' ? 'on' : ''} onClick={() => { if (!get().scene) return void newAssetDialog('scenes', 'scene'); setView('scene'); }} title="Compose sprites into a scene"><I.scene size={13} />Compose</button>
        </div>
      </div>

      <div className="panel-toggles" role="group" aria-label="Panels">
        <button className={'icon-btn ' + (agentOpen ? 'on' : '')} onClick={() => set({ agentOpen: !agentOpen })} title="Agent chat (⌘J)"><I.sidebarLeft size={16} /></button>
        <button className={'icon-btn ' + (bottomOpen ? 'on' : '')} onClick={() => (bottomOpen ? set({ bottomOpen: false, assetsFull: false }) : toggleBottom(get().bottomTab, true))} title="Timeline & assets (⌘B)"><I.timeline size={16} /></button>
        <button className={'icon-btn ' + (rightOpen ? 'on' : '')} onClick={() => set({ rightOpen: !rightOpen })} title="Layers & properties (⌘2)"><I.sidebarRight size={16} /></button>
      </div>
      <button className="btn" onClick={() => newAssetDialog('', view === 'scene' ? 'scene' : view === 'vector' ? 'vector' : 'sprite')} title="New sprite, drawing or scene"><I.plus size={14} />New</button>
      <button className="btn" onClick={() => (view === 'sprite' ? exportDialog() : view === 'vector' ? exportVectorDialog() : toast('Open a sprite to export it'))} title="Export (⇧⌘E)"><I.export size={14} />Export</button>
      <button className="btn primary" onClick={ask} title="Ask the agent (⌘K)"><I.sparkle size={14} />Ask Claude</button>
    </div>
  );
}


function ProjectChip() {
  const info = useStore((s) => s.info);
  const p = info?.project;
  const menu = async (e: React.MouseEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    let list: { path: string; name: string; engine: string }[] = [];
    let engines: Record<string, { name: string }> = {};
    try { const d = await api.projects(); list = d.projects; engines = d.engines; } catch {}
    const home = info?.workspace.match(/^\/(Users|home)\/[^/]+/)?.[0] || '';
    openMenu(r, [
      { head: 'Projects' },
      ...list.map((x) => ({
        label: x.name, desc: `${engines[x.engine]?.name || x.engine} · ${x.path.replace(home, '~')}`, checked: x.path === info?.workspace,
        onClick: () => { if (x.path !== info?.workspace) api.post('/api/projects/open', { path: x.path }).catch((err) => toast(err.message)); },
      })),
      { sep: true },
      { label: 'New project…', icon: <I.plus size={14} />, onClick: newProjectDialog },
      { label: 'Open folder…', icon: <I.folder size={14} />, onClick: async () => {
        try {
          const r = await api.post<{ path?: string }>('/api/pick-folder', { prompt: 'Open a folder as a project (for example your Godot or Unity project)' });
          if (r.path) await api.post('/api/projects/open', { path: r.path });
        } catch (err) { toast((err as Error).message); }
      } },
      { sep: true },
      { label: `Game engine: ${p?.layout?.name || 'none'}…`, icon: <I.gear size={14} />, onClick: engineDialog },
      { label: 'Image & video providers…', icon: <I.wand size={14} />, onClick: () => providersDialog() },
      { label: 'Show in Finder', icon: <I.folder size={14} />, onClick: () => api.post('/api/reveal', {}) },
      { sep: true },
      { label: 'Take the tour', icon: <I.sparkle size={14} />, onClick: () => import('./Tour').then((m) => m.startTour()) },
    ]);
  };
  return (
    <button className="chip project-chip" onClick={menu} title={info?.workspace}>
      <I.folder size={15} />
      <span className="chip-text">
        <b>{p?.name || info?.workspaceName || 'Project'}</b>
        <span className="sub">{p?.layout?.name || 'No engine'}</span>
      </span>
      <I.chevronDown size={12} />
    </button>
  );
}


export async function resizeDialog() {
  const d = get().doc; if (!d) return;
  const v = await prompt('Resize canvas', `${d.width}x${d.height}`, 'New size as WIDTHxHEIGHT. Add “scale” to scale pixels instead of cropping, e.g. 64x64 scale.');
  if (!v) return;
  const m = v.match(/(\d+)\s*[x×, ]\s*(\d+)/i);
  if (!m) return toast('Use the form 64x64');
  A.resize(+m[1], +m[2], /scale/i.test(v));
}

const TOOLS: { id: Tool; icon: keyof typeof I; label: string; kbd: string }[] = [
  { id: 'move', icon: 'move', label: 'Move', kbd: 'V' },
  { id: 'select', icon: 'select', label: 'Select', kbd: 'M' },
  { id: 'pencil', icon: 'pencil', label: 'Pencil', kbd: 'B' },
  { id: 'eraser', icon: 'eraser', label: 'Eraser', kbd: 'E' },
  { id: 'fill', icon: 'fill', label: 'Fill', kbd: 'G' },
  { id: 'line', icon: 'line', label: 'Line', kbd: 'L' },
  { id: 'rect', icon: 'rect', label: 'Rectangle', kbd: 'U' },
  { id: 'ellipse', icon: 'ellipse', label: 'Ellipse', kbd: 'O' },
  { id: 'picker', icon: 'picker', label: 'Eyedropper', kbd: 'I' },
];

/** Floating tool bar centred at the bottom of the canvas (the Designer canvas toolbar). */
export function ToolRail() {
  const tool = useStore((s) => s.tool);
  const primary = useStore((s) => s.primary), secondary = useStore((s) => s.secondary);
  const colorsOpen = useStore((s) => s.colorsOpen);
  const mirrorX = useStore((s) => s.mirrorX);
  const groups: Tool[][] = [['move', 'select', 'hand'], ['pencil', 'eraser', 'fill', 'picker'], ['line', 'rect', 'ellipse']];
  const meta = Object.fromEntries(TOOLS.map((t) => [t.id, t]));
  meta.hand = { id: 'hand', icon: 'hand', label: 'Hand', kbd: 'H' } as any;
  const ask = () => { set({ agentOpen: true }); setTimeout(() => window.dispatchEvent(new Event('agent:focus')), 60); };
  return (
    <div className="toolbar" onPointerDown={(e) => e.stopPropagation()}>
      {groups.map((g, gi) => (
        <React.Fragment key={gi}>
          {gi > 0 && <span className="tbar-sep" />}
          {g.map((id) => { const t = meta[id]; const Ico = I[t.icon as keyof typeof I]; return (
            <button key={id} className={'tbar-btn ' + (tool === id ? 'on' : '')} onClick={() => set({ tool: id })} title={`${t.label} (${t.kbd})`}><Ico size={17} /></button>
          ); })}
        </React.Fragment>
      ))}
      <span className="tbar-sep" />
      <button className={'tbar-btn ' + (mirrorX ? 'on' : '')} onClick={() => set({ mirrorX: !mirrorX })} title="Mirror drawing horizontally"><I.mirror size={17} /></button>
      <div className="tbar-colors" title="Primary / secondary colour (X swaps)">
        <button className="chip back checker" onClick={() => set({ primary: secondary, secondary: primary })}><i style={{ background: css(secondary) }} /></button>
        <button className="chip front checker" onClick={() => set({ colorsOpen: !colorsOpen })}><i style={{ background: css(primary) }} /></button>
      </div>
      <span className="tbar-sep" />
      <button className="tbar-ai" onClick={ask} title="Ask the agent to draw or change this (⌘K)"><I.sparkle size={15} />Ask</button>
      {colorsOpen && <ColorPopover style={{ position: 'absolute', left: '50%', transform: 'translateX(-50%)', bottom: 'calc(100% + 10px)', zIndex: 40 }} />}
    </div>
  );
}

