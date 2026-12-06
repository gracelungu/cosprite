export type AssetKind = 'sprite' | 'scene' | 'image' | 'vector' | 'aseprite' | 'audio' | 'tracker' | 'video' | 'palette' | 'font' | 'tilemap' | 'atlas' | 'model' | 'text' | 'code' | 'file';
export const ASSET_KINDS: AssetKind[] = ['sprite', 'scene', 'image', 'vector', 'aseprite', 'audio', 'tracker', 'video', 'palette', 'font', 'tilemap', 'atlas', 'model', 'text', 'code'];
const EXT: Record<string, AssetKind> = {};
for (const [k, list] of Object.entries({
  image: 'png gif jpg jpeg webp bmp', vector: 'svg', aseprite: 'aseprite ase', audio: 'wav mp3 ogg oga m4a aac flac opus', tracker: 'xm mod it s3m mptm',
  video: 'mp4 webm mov m4v', palette: 'gpl hex pal act', font: 'ttf otf woff woff2 fnt bdf', tilemap: 'tmx tmj tsx tsj ldtk', atlas: 'atlas', model: 'glb gltf obj vox',
  text: 'md txt csv tsv json yaml yml yarn ink xml toml ini cfg', code: 'tscn tres gd gdshader shader glsl hlsl cs prefab unity asset mat lua js ts godot import uproject yy gml',
})) for (const e of list.split(' ')) EXT[e] = k as AssetKind;
/** Asset kind from a path (the server's tree also sniffs .json sprite-sheet data, so prefer node.kind when you have it). */
export function kindOfPath(p: string): AssetKind {
  const n = p.toLowerCase();
  if (n.endsWith('.sprite.json')) return 'sprite';
  if (n.endsWith('.scene.json')) return 'scene';
  if (n.endsWith('.vector.json')) return 'vector';
  return EXT[n.split('.').pop() || ''] || 'file';
}
export interface TreeNode { name: string; path: string; type: 'dir' | 'file'; kind?: AssetKind; size?: number; mtime?: number; children?: TreeNode[] }
export interface EngineDef { name: string; blurb: string; folders: Record<string, string>; extra: string[]; notes: string }
export interface ProjectInfo { path: string; name: string; engine: string; layout?: EngineDef }
export interface ProviderInfo { id: string; name: string; path: string | null; version: string | null; available: boolean }

async function j<T>(res: Response): Promise<T> {
  if (!res.ok) { let m = res.statusText; try { m = (await res.json()).error || m; } catch {} throw new Error(m); }
  return res.json();
}

export const api = {
  info: () => fetch('/api/info').then((r) => j<{ workspace: string; workspaceName: string; project: ProjectInfo; appDir: string; pty: boolean; host: { platform: string } }>(r)),
  projects: () => fetch('/api/projects').then((r) => j<{ current: ProjectInfo; projects: ProjectInfo[]; engines: Record<string, EngineDef>; defaultParent: string; home: string }>(r)),
  post: <T = any>(url: string, body: object) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((r) => j<T>(r)),
  agents: (refresh = false) => fetch('/api/agents' + (refresh ? '?refresh=1' : '')).then((r) => j<Record<string, ProviderInfo>>(r)),
  history: () => fetch('/api/history').then((r) => j<{ id: string; title: string; turns: number; updatedAt: number }[]>(r)),
  session: (id: string) => fetch('/api/history/' + encodeURIComponent(id)).then((r) => j<{ id: string; items: any[] }>(r)),
  tree: () => fetch('/api/tree').then((r) => j<TreeNode[]>(r)),
  read: async (path: string) => { const r = await fetch('/api/file?path=' + encodeURIComponent(path)); if (!r.ok) throw new Error((await r.text()) || r.statusText); return r.text(); },
  write: (path: string, content: string) => fetch('/api/file', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path, content }) }).then((r) => j(r)),
  writeBinary: (path: string, base64: string) => fetch('/api/file', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path, base64 }) }).then((r) => j(r)),
  mkdir: (path: string) => fetch('/api/mkdir', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path }) }).then((r) => j(r)),
  rename: (from: string, to: string) => fetch('/api/rename', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ from, to }) }).then((r) => j(r)),
  duplicate: (path: string) => fetch('/api/duplicate', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path }) }).then((r) => j<{ path: string }>(r)),
  remove: (path: string) => fetch('/api/file?path=' + encodeURIComponent(path), { method: 'DELETE' }).then((r) => j(r)),
  importPng: (path: string, base64: string, frameWidth?: number, frameHeight?: number) =>
    fetch('/api/import-png', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path, base64, frameWidth, frameHeight }) }).then((r) => j<{ path: string }>(r)),
  previewUrl: (path: string, v: number | string = 0, scale = 1) => `/api/preview?path=${encodeURIComponent(path)}&scale=${scale}&v=${v}`,
  fileUrl: (path: string, v: number | string = 0) => `/api/file?path=${encodeURIComponent(path)}&v=${v}`,
};

type Listener = (msg: any) => void;
const listeners = new Set<Listener>();
let socket: WebSocket | null = null;
let queue: string[] = [];

export function connectEvents() {
  const url = (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws';
  const ws = new WebSocket(url);
  socket = ws;
  ws.onopen = () => { for (const m of queue) ws.send(m); queue = []; listeners.forEach((l) => l({ type: 'socket', open: true })); };
  ws.onmessage = (e) => { let m; try { m = JSON.parse(e.data); } catch { return; } listeners.forEach((l) => l(m)); };
  ws.onclose = () => { listeners.forEach((l) => l({ type: 'socket', open: false })); setTimeout(connectEvents, 1000); };
}
export function onEvent(l: Listener) { listeners.add(l); return () => { listeners.delete(l); }; }
export function sendEvent(m: object) {
  const s = JSON.stringify(m);
  if (socket && socket.readyState === 1) socket.send(s); else queue.push(s);
}

export function bytesToBase64(bytes: Uint8Array) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
