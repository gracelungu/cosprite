// State for the vector editor (Draw → Vector). Kept apart from the pixel store so the two modes
// never step on each other; the app's view decides which one the canvas, inspector and top bar use.
import { create } from 'zustand';
import { api } from '../lib/api';
import { VM, EV, type VDoc, type VNode } from './lib';

export type VTool = 'select' | 'direct' | 'pen' | 'pencil' | 'rect' | 'ellipse' | 'star' | 'line' | 'picker' | 'hand' | 'bone';

export interface VState {
  path: string | null;
  doc: VDoc | null;
  past: VDoc[]; future: VDoc[];
  savedText: string; saveState: 'saved' | 'saving' | 'dirty' | 'error';
  sel: string[];               // selected node ids
  scope: string | null;        // group the user has entered (double-click); null = top level
  anchors: string[];           // direct selection: "contour:point" keys on sel[0]
  tool: VTool;
  fill: string | null; stroke: string | null; strokeWidth: number;
  zoom: number; pan: { x: number; y: number };
  // rig preview
  clip: string | null; frame: number; playing: boolean; showBones: boolean; params: Record<string, number>;
  tick: number;
}

export const useV = create<VState>(() => ({
  path: null, doc: null, past: [], future: [], savedText: '', saveState: 'saved',
  sel: [], scope: null, anchors: [], tool: 'select',
  fill: '#4a7cf7', stroke: '#1d1d2b', strokeWidth: 4,
  zoom: 0.5, pan: { x: 0, y: 0 },
  clip: null, frame: 0, playing: false, showBones: false, params: {}, tick: 0,
}));

export const vget = () => useV.getState();
export const vset = (p: Partial<VState> | ((s: VState) => Partial<VState>)) => useV.setState(p as any);

let toastFn: (t: string) => void = () => {};
export function setVectorToast(fn: (t: string) => void) { toastFn = fn; }
export const vtoast = (t: string) => toastFn(t);

const clone = (d: VDoc): VDoc => VM.cloneVector(d);
const stringify = (d: VDoc): string => VM.stringifyVector(d);

// ---------------------------------------------------------------------------------------
// open / save / history

export async function openVector(path: string) {
  await flushVectorSave();
  const text = await api.read(path);
  const doc = VM.parseVector(text) as VDoc;
  vset({ path, doc, past: [], future: [], savedText: text, saveState: 'saved', sel: [], scope: null, anchors: [], clip: null, frame: 0, playing: false, params: {} });
  try { localStorage.setItem('lastVector', path); } catch {}
  fitVector();
}

export async function newVector(dir: string, name: string, w: number, h: number, background: string | null = '#ffffff') {
  const safe = name.trim().replace(/[\\/:*?"<>|]/g, '-') || 'drawing';
  const path = (dir ? dir + '/' : '') + safe + '.vector.json';
  await api.write(path, stringify(VM.createVector(w, h, { background })));
  await openVector(path);
  return path;
}

let saveTimer: any = null;
function scheduleSave() {
  vset({ saveState: 'dirty' });
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveVector, 600);
}
export async function saveVector() {
  clearTimeout(saveTimer); saveTimer = null;
  const s = vget();
  if (!s.doc || !s.path) return;
  const text = stringify(s.doc);
  if (text === s.savedText) { vset({ saveState: 'saved' }); return; }
  vset({ saveState: 'saving', savedText: text });
  try { await api.write(s.path, text); vset((st) => ({ saveState: st.saveState === 'saving' ? 'saved' : st.saveState })); }
  catch (e) { vset({ saveState: 'error' }); vtoast('Save failed: ' + (e as Error).message); }
}
export async function flushVectorSave() { if (saveTimer) await saveVector(); }

/** Replace the document, recording the previous one for undo. */
export function vcommit(doc: VDoc, record = true) {
  const s = vget();
  if (!s.doc) return;
  vset({ doc, past: record ? [...s.past, s.doc].slice(-150) : s.past, future: record ? [] : s.future, tick: s.tick + 1 });
  pruneSelection();
  scheduleSave();
}

/** Clone, change, commit. */
export function mutate(fn: (d: VDoc) => void, record = true) {
  const s = vget();
  if (!s.doc) return;
  const d = clone(s.doc);
  fn(d);
  vcommit(d, record);
}

// gestures (drags): one undo step for the whole drag
let gestureBase: VDoc | null = null;
export function beginGesture() { gestureBase = vget().doc; }
export function gestureBaseDoc() { return gestureBase; }
export function liveDoc(doc: VDoc) { vset((s) => ({ doc, tick: s.tick + 1 })); }
export function endGesture(changed = true) {
  const base = gestureBase; gestureBase = null;
  if (!base || !changed) return;
  vset((s) => ({ past: [...s.past, base].slice(-150), future: [] }));
  scheduleSave();
}

export function vundo() {
  const s = vget();
  if (!s.past.length || !s.doc) return;
  vset({ doc: s.past[s.past.length - 1], past: s.past.slice(0, -1), future: [s.doc, ...s.future].slice(0, 150), tick: s.tick + 1 });
  pruneSelection(); scheduleSave();
}
export function vredo() {
  const s = vget();
  if (!s.future.length || !s.doc) return;
  vset({ doc: s.future[0], future: s.future.slice(1), past: [...s.past, s.doc], tick: s.tick + 1 });
  pruneSelection(); scheduleSave();
}

function pruneSelection() {
  const s = vget();
  if (!s.doc) return;
  const sel = s.sel.filter((id) => VM.findNode(s.doc, id));
  const scope = s.scope && VM.findNode(s.doc, s.scope) ? s.scope : null;
  if (sel.length !== s.sel.length || scope !== s.scope) vset({ sel, scope, anchors: sel.length ? s.anchors : [] });
  if (s.clip && !(s.doc.clips || []).some((c: any) => c.id === s.clip)) vset({ clip: null, frame: 0, playing: false });
}

/** A file changed on disk: take an outside edit of the open drawing (an agent at work). */
export async function onVectorFs(path: string) {
  const s = vget();
  if (path !== s.path) return false;
  let text: string;
  try { text = await api.read(path); } catch { return false; }
  if (text === vget().savedText) return false;
  let doc: VDoc;
  try { doc = VM.parseVector(text); } catch { return false; }
  const cur = vget().doc;
  vset((st) => ({ doc, savedText: text, saveState: 'saved', past: cur ? [...st.past, cur].slice(-150) : st.past, future: [], tick: st.tick + 1 }));
  pruneSelection();
  return true;
}

// ---------------------------------------------------------------------------------------
// view

export let vcanvasSize = { w: 1000, h: 700 };
export function setVCanvasSize(w: number, h: number) { vcanvasSize = { w, h }; }
export function fitVector() {
  const d = vget().doc;
  if (!d) return;
  const z = Math.min((vcanvasSize.w - 120) / d.width, (vcanvasSize.h - 170) / d.height);
  vset({ zoom: Math.max(0.05, Math.min(8, z)), pan: { x: 0, y: -20 } });
}

// ---------------------------------------------------------------------------------------
// helpers on the tree

export function nodeById(doc: VDoc, id: string): VNode | null { return VM.findNode(doc, id); }
/** The list that holds a node (its parent's children, or the top level). */
export function siblingsOf(doc: VDoc, id: string): VNode[] { const p = VM.parentOf(doc, id); return p ? p.children : doc.nodes; }
/** The list new art goes into: the entered group, or the top level. */
export function scopeList(doc: VDoc): VNode[] { const s = vget().scope; const g = s && VM.findNode(doc, s); return g && g.children ? g.children : doc.nodes; }
export function parentWorld(doc: VDoc, id: string) { const p = VM.parentOf(doc, id); return p ? VM.worldMatrix(doc, p.id) : [1, 0, 0, 1, 0, 0]; }
export function scopeWorld(doc: VDoc) { const s = vget().scope; return s && VM.findNode(doc, s) ? VM.worldMatrix(doc, s) : [1, 0, 0, 1, 0, 0]; }

/** A rig player for the open drawing's clip (cached per document version). */
let playerCache: { doc: VDoc | null; clip: string | null; player: any } = { doc: null, clip: null, player: null };
export function playerFor(doc: VDoc, clip: string) {
  if (playerCache.doc === doc && playerCache.clip === clip && playerCache.player) return playerCache.player;
  const player = EV.createPlayer(doc, clip);
  playerCache = { doc, clip, player };
  return player;
}

// handy from the browser console (and for automated UI checks)
if (typeof window !== 'undefined') (window as any).cospriteVector = { get: vget, set: vset };
