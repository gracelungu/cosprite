import { create } from 'zustand';
import { api, TreeNode, ProviderInfo, ProjectInfo } from './lib/api';
import { parseSprite, stringifySprite, fromHex, createSprite, createScene } from '../shared/spritefmt.js';
import type { SpriteDoc, Rect } from './lib/ops';
import { withCel } from './lib/ops';
import { sampleFilm, FILM_DISMISSED_KEY } from './lib/firstOpen';
import { openVector, onVectorFs, vundo, vredo, vget, setVectorToast } from './vector/vstore';

export type Tool = 'pencil' | 'eraser' | 'fill' | 'line' | 'rect' | 'ellipse' | 'picker' | 'select' | 'move' | 'hand';
export type View = 'sprite' | 'scene' | 'vector' | 'image';

export interface SceneObject {
  id: string; name: string; sprite: string; x: number; y: number; scale: number; flipX: boolean; flipY: boolean;
  opacity: number; animation: string | null; playing: boolean; visible: boolean; locked: boolean;
}
export interface SceneDoc { format: string; viewport: { preset: string; width: number; height: number }; background: string; grid: number; objects: SceneObject[] }

interface Clip { w: number; h: number; px: Uint32Array }

interface State {
  // workspace
  info: { workspace: string; workspaceName: string; project: ProjectInfo; appDir: string; pty: boolean } | null;
  tree: TreeNode[];
  agents: Record<string, ProviderInfo>;
  fsVersion: Record<string, number>; // bumps when a file changes on disk (for thumbnails)
  agentTouched: Record<string, number>; // files changed externally recently (highlight)
  view: View;
  imagePath: string | null; // the picture shown in the Image tab
  toast: { text: string; id: number } | null;

  // sprite editor
  spritePath: string | null;
  doc: SpriteDoc | null;
  past: SpriteDoc[]; future: SpriteDoc[];
  savedText: string; saveState: 'saved' | 'saving' | 'dirty' | 'error';
  frame: number; layer: number; selFrames: number[];
  selection: Rect | null;
  tool: Tool; primary: number; secondary: number; brush: number;
  pixelPerfect: boolean; mirrorX: boolean; mirrorY: boolean; contiguous: boolean; filled: boolean;
  zoom: number; pan: { x: number; y: number }; showGrid: boolean; showTileGrid: number;
  onion: boolean; onionBefore: number; onionAfter: number;
  playing: boolean; loop: boolean; playTag: string | null;
  renderTick: number;
  clipboard: Clip | null;
  recentColors: number[];

  // scene
  scenePath: string | null;
  scene: SceneDoc | null;
  scenePast: SceneDoc[]; sceneFuture: SceneDoc[];
  sceneSaved: string; sceneSaveState: 'saved' | 'saving' | 'dirty' | 'error';
  sceneSel: string[];
  sceneZoom: number; snap: boolean; scenePlaying: boolean; sceneGrid: boolean; showOutside: boolean;
  spriteCache: Record<string, SpriteDoc>;

  // panels
  leftOpen: boolean; rightOpen: boolean; agentOpen: boolean; timelineOpen: boolean; colorsOpen: boolean;
  /** Bottom panel: one docked area with tabs (Timeline, Assets). Closed at start; its tab strip is always visible. */
  bottomOpen: boolean; bottomTab: 'timeline' | 'assets'; assetsFull: boolean;
  agentWidth: number;
}

export const useStore = create<State>(() => ({
  info: null, tree: [], agents: {}, fsVersion: {}, agentTouched: {}, view: 'sprite', imagePath: null, toast: null,
  spritePath: null, doc: null, past: [], future: [], savedText: '', saveState: 'saved',
  frame: 0, layer: 0, selFrames: [], selection: null,
  tool: 'pencil', primary: fromHex('#1a1c2c'), secondary: 0, brush: 1,
  pixelPerfect: true, mirrorX: false, mirrorY: false, contiguous: true, filled: false,
  zoom: 12, pan: { x: 0, y: 0 }, showGrid: true, showTileGrid: 0,
  onion: false, onionBefore: 1, onionAfter: 1,
  playing: false, loop: true, playTag: null, renderTick: 0, clipboard: null,
  recentColors: [],
  scenePath: null, scene: null, scenePast: [], sceneFuture: [], sceneSaved: '', sceneSaveState: 'saved', sceneSel: [],
  sceneZoom: 3, snap: true, scenePlaying: true, sceneGrid: false, showOutside: true, spriteCache: {},
  // Everything starts closed so the canvas gets the room; the agent rail, assets dock and inspector open on demand.
  leftOpen: false, rightOpen: false, agentOpen: false, timelineOpen: true, colorsOpen: false,
  bottomOpen: false, bottomTab: 'timeline', assetsFull: false,
  agentWidth: Number(localStorage.getItem('agentWidth')) || 380,
}));

const S = useStore;
export const get = () => S.getState();
export const set = (p: Partial<State> | ((s: State) => Partial<State>)) => S.setState(p as any);

/** Open the bottom panel on a tab, or close it if that tab is already showing. */
/** Folder for a kind of asset in the open project's engine layout (e.g. "characters" → Assets/Art/Sprites/Characters). */
export function folderFor(kind: string) {
  return get().info?.project?.layout?.folders?.[kind] ?? '';
}

export function toggleBottom(tab: 'timeline' | 'assets', force?: boolean) {
  const s = get();
  if (force === true || !(s.bottomOpen && s.bottomTab === tab)) set({ bottomOpen: true, bottomTab: tab });
  else set({ bottomOpen: false, assetsFull: false });
}

export function toast(text: string) { set({ toast: { text, id: Date.now() } }); }
setVectorToast(toast);

// ---------------------------------------------------------------------------------------
// Workspace

export async function refreshTree() { set({ tree: await api.tree() }); }

/** Boots the app. Returns the sample clip to show in the corner player, if any. */
export async function boot(): Promise<{ film: string | null } | undefined> {
  const [info, tree] = await Promise.all([api.info(), api.tree()]);
  // Chat sessions are stored per project (their CLI sessions belong to that folder).
  if (safeLocal('currentProject') !== info.workspace) {
    const first = safeLocal('currentProject') == null;
    saveLocal('currentProject', info.workspace);
    if (!first && !sessionStorage.getItem('projectReload')) { sessionStorage.setItem('projectReload', '1'); location.reload(); return; }
  }
  sessionStorage.removeItem('projectReload');
  set({ info, tree });
  api.agents().then((agents) => set({ agents })).catch(() => {});
  // Read the saved view before opening anything: openSprite() records view='sprite' itself.
  const last = safeLocal('lastSprite'), lastScene = safeLocal('lastScene'), v = safeLocal('view') as View | null;
  const all = flatten(tree);
  const film = sampleFilm(safeLocal(FILM_DISMISSED_KEY) != null, all.map((n) => n.path));
  const firstSprite = all.find((n) => n.path === 'characters/ninja/ninja.sprite.json') || all.find((n) => n.kind === 'sprite');
  const firstScene = all.find((n) => n.path === 'scenes/01-rooftop-duel.scene.json') || all.find((n) => n.kind === 'scene');
  const sp = last && all.some((n) => n.path === last) ? last : firstSprite?.path;
  const sc = lastScene && all.some((n) => n.path === lastScene) ? lastScene : firstScene?.path;
  if (sp) await openSprite(sp);
  if (sc) await openScene(sc, false);
  // A fresh launch opens the ninja sprite; otherwise restore the last view.
  const lastVector = safeLocal('lastVector');
  if (lastVector && all.some((n) => n.path === lastVector)) { try { await openVector(lastVector); } catch {} }
  const lastImage = safeLocal('lastImage');
  if (lastImage && all.some((n) => n.path === lastImage)) set({ imagePath: lastImage });
  if (v === 'image') setView('image');
  else if (v === 'scene' && get().scene) setView('scene');
  else if (v === 'vector' && vget().doc) setView('vector');
  else if (v) saveLocal('view', v === 'vector' ? 'sprite' : v);
  return { film };
}

function safeLocal(k: string) { try { return localStorage.getItem(k); } catch { return null; } }
function saveLocal(k: string, v: string) { try { localStorage.setItem(k, v); } catch {} }

export function flatten(nodes: TreeNode[], out: TreeNode[] = []) {
  for (const n of nodes) { if (n.type === 'file') out.push(n); if (n.children) flatten(n.children, out); }
  return out;
}

export async function openPath(path: string) {
  if (path.endsWith('.vector.json')) { await openVector(path); setView('vector'); return; }
  if (/\.(png|jpe?g|webp|gif|bmp)$/i.test(path)) return openImage(path);
  if (path.endsWith('.sprite.json')) return openSprite(path);
  if (path.endsWith('.scene.json')) return openScene(path);
}

export async function openSprite(path: string) {
  await flushSave();
  const text = await api.read(path);
  const doc = parseSprite(text) as SpriteDoc;
  set((s) => ({
    spritePath: path, doc, past: [], future: [], savedText: text, saveState: 'saved', view: 'sprite',
    frame: 0, layer: Math.max(0, doc.layers.length - 1), selection: null, selFrames: [], playing: false, playTag: null,
    spriteCache: { ...s.spriteCache, [path]: doc },
  }));
  saveLocal('lastSprite', path); saveLocal('view', 'sprite');
  fitZoom();
}

export async function openScene(path: string, switchView = true) {
  await flushSceneSave();
  const text = await api.read(path);
  const scene = JSON.parse(text) as SceneDoc;
  scene.objects = (scene.objects || []).map((o) => ({ ...({ scale: 1, flipX: false, flipY: false, opacity: 1, animation: null, playing: true, visible: true, locked: false } as Partial<SceneObject>), ...o }) as SceneObject);
  set({ scenePath: path, scene, scenePast: [], sceneFuture: [], sceneSaved: text, sceneSaveState: 'saved', sceneSel: [] });
  if (switchView) { set({ view: 'scene' }); saveLocal('view', 'scene'); }
  saveLocal('lastScene', path);
  await loadSceneSprites(scene);
}

export function setView(view: View) { set({ view }); saveLocal('view', view); }

/** Show a picture (a generated sheet, a reference, a background) in the Image tab. */
export function openImage(path: string | null) { set({ imagePath: path, view: 'image' }); saveLocal('view', 'image'); if (path) saveLocal('lastImage', path); }

export async function loadSceneSprites(scene: SceneDoc, force?: string) {
  const need = [...new Set(scene.objects.map((o) => o.sprite))].filter((p) => force === p || !get().spriteCache[p]);
  await Promise.all(need.map(async (p) => {
    try { const doc = parseSprite(await api.read(p)) as SpriteDoc; set((s) => ({ spriteCache: { ...s.spriteCache, [p]: doc } })); } catch {}
  }));
}

/** A file changed on disk (an agent, another app, or our own save). */
export async function onFsEvent(ev: { event: string; path: string }) {
  const s = get();
  set((st) => ({ fsVersion: { ...st.fsVersion, [ev.path]: Date.now() } }));
  if (['add', 'unlink', 'addDir', 'unlinkDir'].includes(ev.event)) refreshTree();
  else if (ev.event === 'change') refreshTree();
  if (ev.event === 'unlink' || ev.event === 'unlinkDir') return;
  if (ev.path.endsWith('.vector.json')) {
    if (await onVectorFs(ev.path)) { set((st) => ({ agentTouched: { ...st.agentTouched, [ev.path]: Date.now() } })); toast('Drawing updated on disk. ⌘Z to undo the change.'); }
    return;
  }
  if (ev.path.endsWith('.sprite.json')) {
    let text: string;
    try { text = await api.read(ev.path); } catch { return; }
    const ours = ev.path === s.spritePath && text === get().savedText;
    if (ours) return;
    let doc: SpriteDoc;
    try { doc = parseSprite(text) as SpriteDoc; } catch { return; }
    set((st) => ({ spriteCache: { ...st.spriteCache, [ev.path]: doc }, agentTouched: { ...st.agentTouched, [ev.path]: Date.now() } }));
    if (ev.path === get().spritePath && get().doc) {
      // External edit to the open sprite: take it, but keep it undoable.
      const cur = get().doc!;
      set((st) => ({
        past: [...st.past, cur].slice(-200), future: [], doc, savedText: text, saveState: 'saved',
        frame: Math.min(st.frame, doc.frames.length - 1), layer: Math.min(st.layer, doc.layers.length - 1),
      }));
      toast('Sprite updated on disk. ⌘Z to undo the change.');
    }
  } else if (ev.path.endsWith('.scene.json') && ev.path === s.scenePath) {
    let text: string;
    try { text = await api.read(ev.path); } catch { return; }
    if (text === get().sceneSaved) return;
    try {
      const scene = JSON.parse(text) as SceneDoc;
      const cur = get().scene!;
      set((st) => ({ scenePast: [...st.scenePast, cur].slice(-200), sceneFuture: [], scene, sceneSaved: text, sceneSaveState: 'saved', agentTouched: { ...st.agentTouched, [ev.path]: Date.now() } }));
      loadSceneSprites(scene);
      toast('Scene updated on disk. ⌘Z to undo the change.');
    } catch {}
  }
}

// ---------------------------------------------------------------------------------------
// Sprite document: history + autosave

let saveTimer: any = null;

/** Replace the doc, recording the previous one for undo. */
export function commit(doc: SpriteDoc, record = true) {
  const s = get();
  if (!s.doc) return;
  set({
    doc,
    past: record ? [...s.past, s.doc].slice(-200) : s.past,
    future: record ? [] : s.future,
    frame: Math.min(s.frame, doc.frames.length - 1),
    layer: Math.min(s.layer, doc.layers.length - 1),
    renderTick: s.renderTick + 1,
  });
  scheduleSave();
}

/** Start an in-place edit: copy the current cel so the old doc stays intact in history. */
export function beginCelEdit(): Uint32Array | null {
  const s = get();
  if (!s.doc) return null;
  const L = s.doc.layers[s.layer];
  if (!L || L.locked || !L.visible) { toast(L?.locked ? 'Layer is locked' : 'Layer is hidden'); return null; }
  const cel = L.cels[s.frame] ? (L.cels[s.frame] as Uint32Array).slice() : new Uint32Array(s.doc.width * s.doc.height);
  const doc = withCel(s.doc, s.layer, s.frame, cel);
  // withCel nulls empty cels; keep our working array attached while drawing
  doc.layers[s.layer].cels[s.frame] = cel;
  set({ doc, past: [...s.past, s.doc].slice(-200), future: [] });
  return cel;
}

export function endCelEdit() {
  const s = get();
  if (!s.doc) return;
  const cel = s.doc.layers[s.layer].cels[s.frame];
  if (cel) { let empty = true; for (let i = 0; i < cel.length; i++) if (cel[i] >>> 24) { empty = false; break; } if (empty) s.doc.layers[s.layer].cels[s.frame] = null; }
  set({ renderTick: s.renderTick + 1 });
  scheduleSave();
}

export const redraw = () => set((s) => ({ renderTick: s.renderTick + 1 }));

export function undo() {
  const s = get();
  if (s.view === 'vector') return vundo();
  if (s.view === 'scene') return sceneUndo();
  if (!s.past.length || !s.doc) return;
  const doc = s.past[s.past.length - 1];
  set({ doc, past: s.past.slice(0, -1), future: [s.doc, ...s.future].slice(0, 200), frame: Math.min(s.frame, doc.frames.length - 1), layer: Math.min(s.layer, doc.layers.length - 1), renderTick: s.renderTick + 1 });
  scheduleSave();
}
export function redo() {
  const s = get();
  if (s.view === 'vector') return vredo();
  if (s.view === 'scene') return sceneRedo();
  if (!s.future.length || !s.doc) return;
  const doc = s.future[0];
  set({ doc, future: s.future.slice(1), past: [...s.past, s.doc], frame: Math.min(s.frame, doc.frames.length - 1), layer: Math.min(s.layer, doc.layers.length - 1), renderTick: s.renderTick + 1 });
  scheduleSave();
}

function scheduleSave() {
  set({ saveState: 'dirty' });
  clearTimeout(saveTimer);
  saveTimer = setTimeout(save, 600);
}

export async function save() {
  clearTimeout(saveTimer); saveTimer = null;
  const s = get();
  if (!s.doc || !s.spritePath) return;
  const text = stringifySprite(s.doc);
  if (text === s.savedText) { set({ saveState: 'saved' }); return; }
  set({ saveState: 'saving', savedText: text });
  try {
    await api.write(s.spritePath, text);
    set((st) => ({ saveState: st.saveState === 'saving' ? 'saved' : st.saveState, spriteCache: { ...st.spriteCache, [s.spritePath!]: s.doc! } }));
  } catch (e) { set({ saveState: 'error' }); toast('Save failed: ' + (e as Error).message); }
}
export async function flushSave() { if (saveTimer) await save(); }

// ---------------------------------------------------------------------------------------
// Scene document

let sceneTimer: any = null;
export function sceneCommit(scene: SceneDoc, record = true) {
  const s = get();
  if (!s.scene) return;
  set({ scene, scenePast: record ? [...s.scenePast, s.scene].slice(-200) : s.scenePast, sceneFuture: record ? [] : s.sceneFuture, sceneSaveState: 'dirty' });
  clearTimeout(sceneTimer);
  sceneTimer = setTimeout(saveScene, 500);
}
export function sceneUndo() {
  const s = get();
  if (!s.scenePast.length || !s.scene) return;
  set({ scene: s.scenePast[s.scenePast.length - 1], scenePast: s.scenePast.slice(0, -1), sceneFuture: [s.scene, ...s.sceneFuture] });
  clearTimeout(sceneTimer); sceneTimer = setTimeout(saveScene, 500);
}
export function sceneRedo() {
  const s = get();
  if (!s.sceneFuture.length || !s.scene) return;
  set({ scene: s.sceneFuture[0], sceneFuture: s.sceneFuture.slice(1), scenePast: [...s.scenePast, s.scene] });
  clearTimeout(sceneTimer); sceneTimer = setTimeout(saveScene, 500);
}
export async function saveScene() {
  clearTimeout(sceneTimer); sceneTimer = null;
  const s = get();
  if (!s.scene || !s.scenePath) return;
  const text = JSON.stringify(s.scene, null, 2) + '\n';
  if (text === s.sceneSaved) { set({ sceneSaveState: 'saved' }); return; }
  set({ sceneSaveState: 'saving', sceneSaved: text });
  try { await api.write(s.scenePath, text); set({ sceneSaveState: 'saved' }); }
  catch (e) { set({ sceneSaveState: 'error' }); toast('Save failed: ' + (e as Error).message); }
}
export async function flushSceneSave() { if (sceneTimer) await saveScene(); }

// ---------------------------------------------------------------------------------------
// New assets

export async function newSprite(dir: string, name: string, w: number, h: number, frames = 1) {
  const safe = name.trim().replace(/[\\/:*?"<>|]/g, '-') || 'sprite';
  const path = (dir ? dir + '/' : '') + safe + '.sprite.json';
  const doc = createSprite(w, h, { frames });
  await api.write(path, stringifySprite(doc));
  await refreshTree();
  await openSprite(path);
}

export async function newScene(dir: string, name: string, preset: { id: string; width: number; height: number }) {
  const safe = name.trim().replace(/[\\/:*?"<>|]/g, '-') || 'scene';
  const path = (dir ? dir + '/' : '') + safe + '.scene.json';
  await api.write(path, JSON.stringify(createScene(preset), null, 2) + '\n');
  await refreshTree();
  await openScene(path);
}

// ---------------------------------------------------------------------------------------
// View helpers

export let canvasSize = { w: 800, h: 600 };
export function setCanvasSize(w: number, h: number) { canvasSize = { w, h }; }

export function fitZoom() {
  const { doc } = get();
  if (!doc) return;
  const availW = canvasSize.w - 96, availH = canvasSize.h - 170; // leave room for the floating tool bar
  const exact = Math.min(Math.max(200, availW) / doc.width, Math.max(160, availH) / doc.height);
  const z = exact >= 1 ? Math.min(64, Math.floor(exact)) : exact >= 0.5 ? 0.5 : 0.25;
  set({ zoom: z, pan: { x: 0, y: 0 } });
}

export function addRecentColor(c: number) {
  if (!(c >>> 24)) return;
  set((s) => ({ recentColors: [c, ...s.recentColors.filter((x) => x !== c)].slice(0, 16) }));
}
