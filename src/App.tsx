import React, { useEffect, useRef, useState } from 'react';
import { useStore, boot, onFsEvent, set, get, save, saveScene, undo, redo, fitZoom, toggleBottom } from './store';
import { connectEvents, onEvent } from './lib/api';
import SpriteCanvas, { isTyping, stepZoom } from './components/SpriteCanvas';
import SceneComposer, { SceneBottomBar, SceneInspector } from './components/SceneComposer';
import { TopBar, ToolRail } from './components/Chrome';
import BottomPanel from './components/BottomPanel';
import ZoomControl from './components/ZoomControl';
import Tour from './components/Tour';
import { GenJobs, generateInChat } from './components/Generate';
import FilmCard from './components/FilmCard';
import { FILM_DISMISSED_KEY } from './lib/firstOpen';
import Inspector from './components/Inspector';
import AgentPanel from './components/AgentPanel';
import { MenuHost, DialogHost } from './components/Menu';
import { exportDialog, shortcutsDialog, newAssetDialog } from './components/Dialogs';
import { I } from './components/Icons';
import * as A from './actions';
import type { Tool } from './store';
import VectorCanvas from './vector/VectorCanvas';
import { ImageView } from './components/ImageView';
import { VectorToolbar, VectorInspector, RigBar, exportVectorDialog } from './vector/VectorPanels';
import { useV, saveVector } from './vector/vstore';

const TOOL_KEYS: Record<string, Tool> = { b: 'pencil', p: 'pencil', e: 'eraser', g: 'fill', l: 'line', u: 'rect', o: 'ellipse', i: 'picker', m: 'select', v: 'move', h: 'hand' };

export default function App() {
  const view = useStore((s) => s.view);
  const doc = useStore((s) => s.doc), scene = useStore((s) => s.scene);
  const bottomOpen = useStore((s) => s.bottomOpen), bottomTab = useStore((s) => s.bottomTab), rightOpen = useStore((s) => s.rightOpen), agentOpen = useStore((s) => s.agentOpen);
  const toast = useStore((s) => s.toast);
  const vdoc = useV((s) => s.doc);
  const stageRef = useRef<HTMLDivElement>(null);
  const [stageW, setStageW] = useState(1200);
  const [hidden, setHidden] = useState(false);
  const [booted, setBooted] = useState<string | null>(null);
  const [film, setFilm] = useState<string | null>(null);
  const dismissFilm = () => { setFilm(null); try { localStorage.setItem(FILM_DISMISSED_KEY, '1'); } catch {} };

  useEffect(() => {
    connectEvents();
    const off = onEvent((m) => {
      if (m.type === 'fs') onFsEvent(m);
      // Another project was opened (here or in another window): start fresh in it.
      if (m.type === 'project' && m.project?.path && m.project.path !== get().info?.workspace) { try { localStorage.setItem('currentProject', m.project.path); } catch {} location.reload(); }
      if (m.type === 'project' && m.project?.path === get().info?.workspace) { import('./lib/api').then(({ api }) => api.info()).then((info) => set({ info })); }
    });
    boot().then((r) => { setBooted('ok'); setFilm(r?.film ?? null); }).catch((e) => setBooted(String(e.message || e)));
    return off;
  }, []);

  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setStageW(e.contentRect.width));
    ro.observe(stageRef.current!);
    return () => ro.disconnect();
  }, []);

  // collapsing/expanding the agent panel changes the stage width: re-fit the sprite once it settles
  useEffect(() => { const id = setTimeout(() => { if (get().view === 'sprite') fitZoom(); }, 260); return () => clearTimeout(id); }, [agentOpen, bottomOpen, bottomTab, rightOpen]);

  useEffect(() => { if (toast) { const id = setTimeout(() => set({ toast: null }), 2600); return () => clearTimeout(id); } }, [toast?.id]);

  // global shortcuts
  useEffect(() => {
    const kd = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      const s = get();
      if (mod && e.key.toLowerCase() === 'j') { e.preventDefault(); set({ agentOpen: !s.agentOpen }); return; }
      if (mod && e.key.toLowerCase() === 'k') { e.preventDefault(); set({ agentOpen: true }); setTimeout(() => window.dispatchEvent(new Event('agent:focus')), 50); return; }
      // panel shortcuts work everywhere, even while typing in the chat
      if (mod && e.key.toLowerCase() === 'g' && !e.shiftKey) { e.preventDefault(); generateInChat(); return; }
      if (mod && e.key === '1') { e.preventDefault(); toggleBottom('assets'); return; }
      if (mod && e.key.toLowerCase() === 'b') { e.preventDefault(); toggleBottom(s.view === 'sprite' && s.doc ? 'timeline' : 'assets'); return; }
      if (mod && e.key === '2') { e.preventDefault(); set({ rightOpen: !s.rightOpen }); return; }
      if (isTyping(e)) return;
      if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
      if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); return; }
      if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); (s.view === 'sprite' ? save() : s.view === 'vector' ? saveVector() : saveScene()).then(() => set({ toast: { text: 'Saved', id: Date.now() } })); return; }
      if (mod && e.shiftKey && e.key.toLowerCase() === 'e') { e.preventDefault(); if (s.view === 'sprite') exportDialog(); if (s.view === 'vector') exportVectorDialog(); return; }
      if (e.key === 'Tab' && !mod) { e.preventDefault(); setHidden((h) => !h); return; }
      if (e.key === '?') { shortcutsDialog(); return; }
      if (s.view !== 'sprite' || !s.doc) return;
      if (mod) {
        const k = e.key.toLowerCase();
        if (k === 'c') { e.preventDefault(); A.copy(); }
        else if (k === 'x') { e.preventDefault(); A.copy(true); }
        else if (k === 'v') { e.preventDefault(); A.paste(); }
        else if (k === 'a') { e.preventDefault(); A.selectAll(); }
        else if (k === 'd') { e.preventDefault(); A.deselect(); }
        else if (k === '=' || k === '+') { e.preventDefault(); set({ zoom: stepZoom(s.zoom, 1) }); }
        else if (k === '-') { e.preventDefault(); set({ zoom: stepZoom(s.zoom, -1) }); }
        else if (k === '0') { e.preventDefault(); fitZoom(); }
        return;
      }
      const k = e.key.toLowerCase();
      if (TOOL_KEYS[k] && !e.altKey) { set({ tool: TOOL_KEYS[k] }); return; }
      if (k === 'x') { set({ primary: s.secondary, secondary: s.primary }); return; }
      if (e.key === '[') { set({ brush: Math.max(1, s.brush - 1) }); return; }
      if (e.key === ']') { set({ brush: Math.min(16, s.brush + 1) }); return; }
      if (e.key === ',') { A.stepFrame(-1); return; }
      if (e.key === '.') { A.stepFrame(1); return; }
      if (e.key === 'Enter') { A.togglePlay(); return; }
      if (k === 'n') { A.addFrame(e.shiftKey); return; }
      if (e.key === '0') { fitZoom(); return; }
      if (e.key === '=' || e.key === '+') { set({ zoom: stepZoom(s.zoom, 1) }); return; }
      if (e.key === '-') { set({ zoom: stepZoom(s.zoom, -1) }); return; }
      if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); A.clearSelection(); return; }
      if (e.key === 'Escape') { set({ selection: null, colorsOpen: false }); return; }
      if (e.key === 'ArrowUp' && e.altKey) { set({ layer: Math.min(s.doc.layers.length - 1, s.layer + 1) }); return; }
      if (e.key === 'ArrowDown' && e.altKey) { set({ layer: Math.max(0, s.layer - 1) }); return; }
      if (e.key === 'ArrowLeft') { A.stepFrame(-1); return; }
      if (e.key === 'ArrowRight') { A.stepFrame(1); return; }
    };
    window.addEventListener('keydown', kd);
    return () => window.removeEventListener('keydown', kd);
  }, []);

  // paste images from the clipboard straight in as sprites
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (isTyping(e as any)) return;
      const f = Array.from(e.clipboardData?.files || []).find((x) => x.type.startsWith('image/'));
      if (f) { e.preventDefault(); A.importImage(f); }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, []);

  const showRight = rightOpen && !hidden && stageW >= 420;
  const hasDoc = view === 'image' || (view === 'sprite' && !!doc) || (view === 'scene' && !!scene) || (view === 'vector' && !!vdoc);

  return (
    <div className="app">
      {!hidden && <TopBar />}
      <div className="app-body">
        {!hidden && <AgentPanel />}
        <div className="center">
          <div className="stage" ref={stageRef}
            onPointerDown={() => { if (get().colorsOpen) set({ colorsOpen: false }); }}>
            {view === 'sprite' && doc && <SpriteCanvas />}
            {view === 'scene' && scene && <SceneComposer />}
            {view === 'vector' && vdoc && <VectorCanvas />}
            {view === 'image' && <ImageView />}
            {!hasDoc && (
              <div className="empty">
                <div>
                  {booted && booted !== 'ok' ? <><I.closeCircle size={36} /><h2>Can’t reach the cosprite server</h2><p className="muted">{booted}</p></> : <>
                    <I.sprite size={36} />
                    <h2>{view === 'sprite' ? 'Open or create a sprite' : view === 'vector' ? 'Open or create a vector drawing' : 'Open or create a scene'}</h2>
                    <p className="muted" style={{ marginBottom: 16 }}>Open Assets, drop a PNG anywhere, or ask Claude to draw one.</p>
                    <div style={{ display: 'flex', gap: 8, justifyContent: 'center' }}>
                      <button className="btn" onClick={() => toggleBottom('assets', true)}>Browse assets</button>
                      <button className="btn primary" onClick={() => newAssetDialog('', view === 'scene' ? 'scene' : view === 'vector' ? 'vector' : 'sprite')}>New {view === 'vector' ? 'drawing' : view}</button>
                    </div>
                  </>}
                </div>
              </div>
            )}
            {!hidden && view === 'sprite' && doc && <ToolRail />}
            {!hidden && view === 'vector' && vdoc && <VectorToolbar />}
            {!hidden && view === 'vector' && vdoc && vdoc.rig && <RigBar />}
            {!hidden && view === 'scene' && scene && <SceneBottomBar />}
            {!hidden && hasDoc && view !== 'vector' && view !== 'image' && <ZoomControl />}
            {!hidden && film && <FilmCard path={film} onClose={dismissFilm} />}
            {!hidden && !agentOpen && <button className="float-toggle left" onClick={() => { set({ agentOpen: true }); setTimeout(() => window.dispatchEvent(new Event('agent:focus')), 60); }} title="Show the chat (⌘J)" aria-label="Show the chat"><I.sidebarLeft size={16} /></button>}
            {!hidden && !rightOpen && view !== 'image' && hasDoc && <button className="float-toggle right" onClick={() => set({ rightOpen: true })} title="Show layers & properties (⌘2)" aria-label="Show layers and properties"><I.sidebarRight size={16} /></button>}
            <StageDrop />
          </div>
          {!hidden && <BottomPanel />}
        </div>
        {showRight && view === 'sprite' && doc && <Inspector />}
        {showRight && view === 'scene' && scene && <SceneInspector />}
        {showRight && view === 'vector' && vdoc && <VectorInspector />}
      </div>
      {toast && <div className="toast" key={toast.id}><I.checkCircle size={16} style={{ color: 'var(--green)' }} />{toast.text}</div>}
      <GenJobs />
      <Tour />
      <MenuHost />
      <DialogHost />
    </div>
  );
}

function StageDrop() {
  const [on, setOn] = useState(false);
  useEffect(() => {
    let depth = 0;
    // drops onto the agent panel are chat attachments, not sprite imports
    const inAgent = (e: Event) => !!(e.target as Element | null)?.closest?.('.agent');
    const enter = (e: DragEvent) => { if (inAgent(e)) return; if (e.dataTransfer?.types.includes('Files')) { depth++; setOn(true); } };
    const leave = (e: DragEvent) => { if (inAgent(e)) return; depth = Math.max(0, depth - 1); if (!depth) setOn(false); };
    const over = (e: DragEvent) => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); };
    const drop = async (e: DragEvent) => {
      depth = 0; setOn(false);
      if (inAgent(e) || !e.dataTransfer?.files.length) return;
      e.preventDefault();
      for (const f of Array.from(e.dataTransfer.files)) {
        if (get().view === 'vector') { const V = await import('./vector/vops'); if (/svg/.test(f.type) || f.name.endsWith('.svg')) await V.importSVGFile(f); else if (f.type.startsWith('image/')) await V.traceFile(f, { colors: 8, detail: 5, dropBackground: true }); continue; }
        if (f.type.startsWith('image/')) await A.importImage(f);
      }
    };
    window.addEventListener('dragenter', enter); window.addEventListener('dragleave', leave); window.addEventListener('dragover', over); window.addEventListener('drop', drop);
    return () => { window.removeEventListener('dragenter', enter); window.removeEventListener('dragleave', leave); window.removeEventListener('dragover', over); window.removeEventListener('drop', drop); };
  }, []);
  return on ? <div className="drop-hint">{get().view === 'vector' ? 'Drop an SVG to import it, or a picture to trace it' : 'Drop to import as a new sprite'}</div> : null;
}
