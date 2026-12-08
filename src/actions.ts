// Editor commands shared by toolbars, menus, the inspector and keyboard shortcuts.
import { get, set, commit, toast, undo, redo, fitZoom, refreshTree, openSprite, sceneCommit } from './store';
import { folderFor } from './store';
import * as ops from './lib/ops';
import { compositeFrame, tagFrames, stringifySprite } from '../shared/spritefmt.js';
import { api, bytesToBase64 } from './lib/api';
import { GIFEncoder, quantize, applyPalette } from 'gifenc';
import * as sheet from '../shared/sheetops.js';

export { undo, redo };

const doc = () => get().doc!;
const fullRect = () => ({ x: 0, y: 0, w: doc().width, h: doc().height });

export function clearSelection() {
  const s = get(); if (!s.doc) return;
  const cel = s.doc.layers[s.layer].cels[s.frame];
  if (!cel) return;
  const r = s.selection || fullRect();
  const out = cel.slice();
  for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) out[y * s.doc.width + x] = 0;
  commit(ops.withCel(s.doc, s.layer, s.frame, out));
}

export function copy(cut = false) {
  const s = get(); if (!s.doc) return;
  const cel = s.doc.layers[s.layer].cels[s.frame];
  const r = s.selection || fullRect();
  const px = new Uint32Array(r.w * r.h);
  if (cel) for (let y = 0; y < r.h; y++) for (let x = 0; x < r.w; x++) px[y * r.w + x] = cel[(r.y + y) * s.doc.width + r.x + x];
  set({ clipboard: { w: r.w, h: r.h, px } });
  if (cut) clearSelection();
  toast(cut ? 'Cut' : 'Copied');
}

export function paste() {
  const s = get(); if (!s.doc || !s.clipboard) return;
  const c = s.clipboard, d = s.doc;
  const L = d.layers[s.layer];
  if (L.locked) return toast('Layer is locked');
  const out = L.cels[s.frame] ? (L.cels[s.frame] as Uint32Array).slice() : new Uint32Array(d.width * d.height);
  const ox = s.selection ? s.selection.x : Math.max(0, Math.floor((d.width - c.w) / 2)), oy = s.selection ? s.selection.y : Math.max(0, Math.floor((d.height - c.h) / 2));
  for (let y = 0; y < c.h; y++) for (let x = 0; x < c.w; x++) {
    const v = c.px[y * c.w + x]; const X = ox + x, Y = oy + y;
    if (v >>> 24 && X < d.width && Y < d.height) out[Y * d.width + X] = v;
  }
  commit(ops.withCel(d, s.layer, s.frame, out));
  set({ selection: { x: ox, y: oy, w: Math.min(c.w, d.width - ox), h: Math.min(c.h, d.height - oy) }, tool: 'move' });
}

export function flip(axis: 'h' | 'v', allFrames = false) {
  const s = get(); if (!s.doc) return;
  const r = s.selection || fullRect();
  let d = s.doc;
  const frames = allFrames ? d.frames.map((_, i) => i) : [s.frame];
  const layers = allFrames && !s.selection ? d.layers.map((_, i) => i) : [s.layer];
  for (const li of layers) for (const fi of frames) {
    const cel = d.layers[li].cels[fi];
    if (cel) d = ops.withCel(d, li, fi, ops.flipCel(cel, d.width, r, axis));
  }
  commit(d);
}

export function rotate(cw: boolean) {
  const s = get(); if (!s.doc) return;
  const cel = s.doc.layers[s.layer].cels[s.frame];
  if (cel) commit(ops.withCel(s.doc, s.layer, s.frame, ops.rotateCel(cel, s.doc.width, s.doc.height, cw)));
}

export function selectAll() { const s = get(); if (s.doc) set({ selection: fullRect() }); }
export function deselect() { set({ selection: null }); }

// layers
export function addLayer() { const s = get(); if (!s.doc) return; commit(ops.addLayer(s.doc, s.layer + 1)); set({ layer: s.layer + 1 }); }
export function duplicateLayer() { const s = get(); if (!s.doc) return; commit(ops.duplicateLayer(s.doc, s.layer)); set({ layer: s.layer + 1 }); }
export function deleteLayer() { const s = get(); if (!s.doc || s.doc.layers.length < 2) return; commit(ops.deleteLayer(s.doc, s.layer)); set({ layer: Math.max(0, s.layer - 1) }); }
export function moveLayer(dir: 1 | -1) { const s = get(); if (!s.doc) return; const to = s.layer + dir; if (to < 0 || to >= s.doc.layers.length) return; commit(ops.moveLayer(s.doc, s.layer, to)); set({ layer: to }); }
export function mergeDown() { const s = get(); if (!s.doc || s.layer < 1) return; commit(ops.mergeDown(s.doc, s.layer)); set({ layer: s.layer - 1 }); }

// frames
export function addFrame(copyCurrent = false) { const s = get(); if (!s.doc) return; commit(ops.addFrame(s.doc, s.frame + 1, copyCurrent ? s.frame : undefined)); set({ frame: s.frame + 1 }); }
export function deleteFrame() { const s = get(); if (!s.doc || s.doc.frames.length < 2) return; commit(ops.deleteFrame(s.doc, s.frame)); set({ frame: Math.max(0, s.frame - 1) }); }
export function moveFrame(dir: 1 | -1) { const s = get(); if (!s.doc) return; const to = s.frame + dir; if (to < 0 || to >= s.doc.frames.length) return; commit(ops.moveFrame(s.doc, s.frame, to)); set({ frame: to }); }

// Whole-frame edits (Sprite Studio's frame strip). They act on the selected frames, or the current one.
const targetFrames = () => { const s = get(); return s.selFrames.length > 1 ? s.selFrames.slice().sort((a, b) => a - b) : [s.frame]; };
/** Drag-and-drop reorder: move frame `from` to position `to`. */
export function moveFrameTo(from: number, to: number) {
  const s = get(); if (!s.doc || from === to) return;
  commit(sheet.moveFrames(s.doc, from, to));
  set({ frame: to, selFrames: [] });
}
export function deleteFrames() {
  const s = get(); if (!s.doc) return;
  const list = targetFrames();
  if (list.length >= s.doc.frames.length) return toast('A sprite needs at least one frame');
  commit(sheet.deleteFrames(s.doc, list));
  set({ frame: Math.max(0, Math.min(list[0], s.doc.frames.length - list.length - 1)), selFrames: [] });
}
export function reverseFrames() {
  const s = get(); if (!s.doc) return;
  const list = s.selFrames.length > 1 ? targetFrames() : s.doc.frames.map((_, i) => i);
  commit(sheet.reverseFrames(s.doc, list[0], list[list.length - 1]));
}
export function flipFrames(axis: 'h' | 'v' = 'h', all = false) {
  const s = get(); if (!s.doc) return;
  commit(sheet.flipFrames(s.doc, all ? s.doc.frames.map((_, i) => i) : targetFrames(), axis));
}
export function setFps(fps: number) { const s = get(); if (!s.doc) return; commit(sheet.setFps(s.doc, fps, s.selFrames.length > 1 ? targetFrames() : undefined)); }
export function alignFrames(anchor: 'bottom' | 'center' = 'bottom') { const s = get(); if (!s.doc) return; commit(sheet.alignSpriteFrames(s.doc, anchor)); toast('Frames lined up'); }
export function removeBackground(tolerance = 40) { const s = get(); if (!s.doc) return; commit(sheet.removeSpriteBackground(s.doc, { tolerance })); toast('Background removed'); }

export function stepFrame(dir: 1 | -1) {
  const s = get(); if (!s.doc) return;
  const n = s.doc.frames.length;
  set({ frame: (s.frame + dir + n) % n, playing: false });
}
export function togglePlay() { const s = get(); set({ playing: !s.playing }); }

export function addTag() {
  const s = get(); if (!s.doc) return;
  const sel = s.selFrames.length > 1 ? s.selFrames : null;
  const from = sel ? Math.min(...sel) : 0, to = sel ? Math.max(...sel) : s.doc.frames.length - 1;
  const colors = ['#0a84ff', '#30d158', '#ff9f0a', '#bf5af2', '#ff375f', '#64d2ff'];
  let n = 1; while (s.doc.tags.some((t) => t.name === `anim${n}`)) n++;
  commit({ ...s.doc, tags: [...s.doc.tags, { name: s.doc.tags.length ? `anim${n}` : 'idle', from, to, direction: 'forward', color: colors[s.doc.tags.length % colors.length] }] });
}

// ---------------------------------------------------------------------------------------
// Export

function frameCanvas(d: ops.SpriteDoc, f: number, scale: number) {
  const c = document.createElement('canvas');
  c.width = d.width; c.height = d.height;
  const g = c.getContext('2d')!;
  const img = g.createImageData(d.width, d.height);
  new Uint32Array(img.data.buffer).set(compositeFrame(d, f));
  g.putImageData(img, 0, 0);
  if (scale === 1) return c;
  const o = document.createElement('canvas');
  o.width = d.width * scale; o.height = d.height * scale;
  const og = o.getContext('2d')!; og.imageSmoothingEnabled = false; og.drawImage(c, 0, 0, o.width, o.height);
  return o;
}

function baseName() { const p = get().spritePath || 'sprite.sprite.json'; return p.split('/').pop()!.replace(/\.sprite\.json$/, ''); }

async function deliver(name: string, blob: Blob, toWorkspace: boolean) {
  if (toWorkspace) {
    const b64 = bytesToBase64(new Uint8Array(await blob.arrayBuffer()));
    const dir = folderFor('exports') || 'exports';
    await api.writeBinary(dir + '/' + name, b64);
    toast(`Saved ${dir}/${name}`);
    refreshTree();
  } else {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
}

const canvasBlob = (c: HTMLCanvasElement) => new Promise<Blob>((r) => c.toBlob((b) => r(b!), 'image/png'));

export async function exportPNG(scale = 1, toWorkspace = false) {
  const s = get(); if (!s.doc) return;
  await deliver(`${baseName()}${s.doc.frames.length > 1 ? '_f' + s.frame : ''}${scale > 1 ? '@' + scale + 'x' : ''}.png`, await canvasBlob(frameCanvas(s.doc, s.frame, scale)), toWorkspace);
}

export async function exportSheet(scale = 1, toWorkspace = false, columns = 0) {
  const s = get(); if (!s.doc) return;
  const d = s.doc, n = d.frames.length;
  const cols = columns > 0 ? columns : n;
  const rows = Math.ceil(n / cols);
  const fw = d.width * scale, fh = d.height * scale;
  const c = document.createElement('canvas'); c.width = fw * cols; c.height = fh * rows;
  const g = c.getContext('2d')!; g.imageSmoothingEnabled = false;
  const frames: any[] = [];
  for (let f = 0; f < n; f++) {
    const x = (f % cols) * fw, y = Math.floor(f / cols) * fh;
    g.drawImage(frameCanvas(d, f, scale), x, y);
    frames.push({ filename: `${baseName()} ${f}`, frame: { x, y, w: fw, h: fh }, rotated: false, trimmed: false, spriteSourceSize: { x: 0, y: 0, w: fw, h: fh }, sourceSize: { w: fw, h: fh }, duration: d.frames[f].duration });
  }
  const name = `${baseName()}_sheet${scale > 1 ? '@' + scale + 'x' : ''}`;
  const meta = {
    frames,
    meta: {
      app: 'cosprite', version: '1', image: name + '.png', format: 'RGBA8888', size: { w: c.width, h: c.height }, scale: String(scale),
      frameTags: d.tags.map((t) => ({ name: t.name, from: t.from, to: t.to, direction: t.direction })),
      pivot: d.pivot,
    },
  };
  await deliver(name + '.png', await canvasBlob(c), toWorkspace);
  await deliver(name + '.json', new Blob([JSON.stringify(meta, null, 2)], { type: 'application/json' }), toWorkspace);
}

export async function exportGIF(scale = 4, toWorkspace = false) {
  const s = get(); if (!s.doc) return;
  const d = s.doc;
  const seq = tagFrames(d, s.playTag);
  const enc = GIFEncoder();
  const W = d.width * scale, H = d.height * scale;
  for (const f of seq) {
    const c = frameCanvas(d, f, scale);
    const data = c.getContext('2d')!.getImageData(0, 0, W, H).data;
    const palette = quantize(data, 256, { format: 'rgba4444', oneBitAlpha: true });
    const index = applyPalette(data, palette, 'rgba4444');
    const ti = palette.findIndex((p: number[]) => p[3] === 0);
    enc.writeFrame(index, W, H, { palette, delay: d.frames[f].duration, transparent: ti >= 0, transparentIndex: Math.max(0, ti), dispose: 2 });
  }
  enc.finish();
  await deliver(`${baseName()}${s.playTag ? '_' + s.playTag : ''}.gif`, new Blob([enc.bytes()], { type: 'image/gif' }), toWorkspace);
}

// ---------------------------------------------------------------------------------------
// Import

export function readFileB64(file: File) {
  return new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = rej; r.readAsDataURL(file); });
}

export async function importImage(file: File, dir = 'imported', frameWidth?: number, frameHeight?: number) {
  const b64 = await readFileB64(file);
  if (!/png$/i.test(file.type) && !/\.png$/i.test(file.name)) {
    // Convert other formats to PNG in the browser first.
    const bmp = await createImageBitmap(file);
    const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
    c.getContext('2d')!.drawImage(bmp, 0, 0);
    const blob = await canvasBlob(c);
    return importB64(bytesToBase64(new Uint8Array(await blob.arrayBuffer())), file.name, dir, frameWidth, frameHeight);
  }
  return importB64(b64, file.name, dir, frameWidth, frameHeight);
}

async function importB64(b64: string, name: string, dir: string, fw?: number, fh?: number) {
  const base = name.replace(/\.[a-z0-9]+$/i, '').replace(/[^\w\- ]/g, '_');
  const r = await api.importPng(`${dir}/${base}.sprite.json`, b64, fw, fh);
  await refreshTree();
  await openSprite(r.path);
  toast('Imported ' + r.path);
}

export function resize(w: number, h: number, scale = false, anchor: [number, number] = [0.5, 0.5]) {
  const s = get(); if (!s.doc) return;
  commit(ops.resizeCanvas(s.doc, w, h, anchor, scale));
  set({ selection: null });
  fitZoom();
}

export function trimToContent() {
  const s = get(); if (!s.doc) return;
  const d = s.doc;
  let r: ops.Rect | null = null;
  for (const L of d.layers) for (const c of L.cels) {
    const b = ops.contentBounds(c, d.width, d.height);
    if (!b) continue;
    if (!r) r = { ...b };
    else { const x1 = Math.max(r.x + r.w, b.x + b.w), y1 = Math.max(r.y + r.h, b.y + b.h); r.x = Math.min(r.x, b.x); r.y = Math.min(r.y, b.y); r.w = x1 - r.x; r.h = y1 - r.y; }
  }
  if (!r) return;
  const shifted = ops.resizeCanvas(d, r.w, r.h, [0, 0]);
  // resizeCanvas anchors top-left; shift content by -r.x,-r.y
  const layers = d.layers.map((L) => ({ ...L, cels: L.cels.map((c) => { if (!c) return null; const o = new Uint32Array(r!.w * r!.h); for (let y = 0; y < r!.h; y++) for (let x = 0; x < r!.w; x++) o[y * r!.w + x] = c[(r!.y + y) * d.width + r!.x + x]; return o; }) }));
  commit({ ...shifted, layers, pivot: { x: d.pivot.x - r.x, y: d.pivot.y - r.y } });
  fitZoom();
}

export async function saveAsCopy() {
  const s = get(); if (!s.doc || !s.spritePath) return;
  const r = await api.duplicate(s.spritePath);
  await refreshTree();
  await openSprite(r.path);
}

export function stringify() { return stringifySprite(doc()); }

// scene helpers used by toolbars
export function sceneUpdate(ids: string[], patch: (o: any) => any) {
  const s = get(); if (!s.scene) return;
  sceneCommit({ ...s.scene, objects: s.scene.objects.map((o) => (ids.includes(o.id) ? { ...o, ...patch(o) } : o)) });
}
