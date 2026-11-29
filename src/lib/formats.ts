// Parsers and renderers for the asset types cosprite previews in the browser:
// palettes, bitmap fonts (BDF, AngelCode .fnt), sprite-sheet data, tilemaps (Tiled, LDtk),
// and MagicaVoxel models.
import { api } from './api';

const dir = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/') + 1) : '');
/** Resolve a path written inside an asset file relative to that file, within the project. */
export function relTo(file: string, ref: string) {
  const parts = (dir(file) + ref.replace(/\\/g, '/')).split('/');
  const out: string[] = [];
  for (const s of parts) { if (s === '..') out.pop(); else if (s && s !== '.') out.push(s); }
  return out.join('/');
}
export const loadImage = (url: string) => new Promise<HTMLImageElement>((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => bad(new Error('Could not load ' + url)); i.src = url; });
export const fetchText = async (p: string) => { const r = await fetch(api.fileUrl(p, Date.now())); if (!r.ok) throw new Error(`${p}: ${r.status}`); return r.text(); };
export const fetchBytes = async (p: string) => { const r = await fetch(api.fileUrl(p, Date.now())); if (!r.ok) throw new Error(`${p}: ${r.status}`); return new Uint8Array(await r.arrayBuffer()); };

// ---------------------------------------------------------------------------------------
// Palettes: GIMP .gpl, .hex (one colour per line), JASC .pal, Adobe .act

export interface PaletteColor { hex: string; name?: string }
export async function readPalette(path: string): Promise<PaletteColor[]> {
  const ext = path.split('.').pop()!.toLowerCase();
  const h = (r: number, g: number, b: number) => '#' + [r, g, b].map((v) => (v & 255).toString(16).padStart(2, '0')).join('');
  if (ext === 'act') {
    const b = await fetchBytes(path);
    const n = b.length >= 772 ? ((b[768] << 8) | b[769]) || 256 : Math.floor(b.length / 3);
    return Array.from({ length: Math.min(256, n) }, (_, i) => ({ hex: h(b[i * 3], b[i * 3 + 1], b[i * 3 + 2]) }));
  }
  const text = await fetchText(path);
  const out: PaletteColor[] = [];
  const lines = text.split(/\r?\n/);
  if (ext === 'hex') { for (const l of lines) { const m = l.trim().match(/^#?([0-9a-f]{6})/i); if (m) out.push({ hex: '#' + m[1].toLowerCase() }); } return out; }
  if (/^JASC-PAL/.test(text)) { for (const l of lines.slice(3)) { const m = l.trim().match(/^(\d+)\s+(\d+)\s+(\d+)/); if (m) out.push({ hex: h(+m[1], +m[2], +m[3]) }); } return out; }
  for (const l of lines) { // GIMP
    const m = l.match(/^\s*(\d{1,3})\s+(\d{1,3})\s+(\d{1,3})\s*(.*)$/);
    if (m) out.push({ hex: h(+m[1], +m[2], +m[3]), name: m[4]?.trim() || undefined });
  }
  return out;
}

// ---------------------------------------------------------------------------------------
// Bitmap fonts

export interface BitmapFont { lineHeight: number; draw: (g: CanvasRenderingContext2D, text: string, x: number, y: number, scale: number, color?: string) => number; glyphs: string[] }

export async function readBdf(path: string): Promise<BitmapFont> {
  const text = await fetchText(path);
  const glyphs = new Map<number, { w: number; h: number; ox: number; oy: number; dx: number; rows: number[] }>();
  let ascent = 8, descent = 2;
  const am = text.match(/FONT_ASCENT\s+(-?\d+)/), dm = text.match(/FONT_DESCENT\s+(-?\d+)/);
  if (am) ascent = +am[1]; if (dm) descent = +dm[1];
  for (const block of text.split('STARTCHAR').slice(1)) {
    const enc = +(block.match(/ENCODING\s+(-?\d+)/)?.[1] ?? -1);
    const bbx = block.match(/BBX\s+(-?\d+)\s+(-?\d+)\s+(-?\d+)\s+(-?\d+)/);
    const dw = block.match(/DWIDTH\s+(-?\d+)/);
    const bm = block.split('BITMAP')[1]?.split('ENDCHAR')[0].trim().split(/\s+/).filter(Boolean) || [];
    if (enc < 0 || !bbx) continue;
    glyphs.set(enc, { w: +bbx[1], h: +bbx[2], ox: +bbx[3], oy: +bbx[4], dx: dw ? +dw[1] : +bbx[1] + 1, rows: bm.map((r) => parseInt(r, 16)) });
  }
  const draw = (g: CanvasRenderingContext2D, s: string, x: number, y: number, k: number, color = '#f5f5f5') => {
    g.fillStyle = color; let cx = x;
    for (const ch of s) {
      const gl = glyphs.get(ch.codePointAt(0)!) || glyphs.get(63);
      if (!gl) { cx += 4 * k; continue; }
      const bytes = Math.ceil(gl.w / 8);
      gl.rows.forEach((row, ry) => { for (let bx = 0; bx < gl.w; bx++) if (row & (1 << (bytes * 8 - 1 - bx))) g.fillRect(cx + (gl.ox + bx) * k, y + (ascent - gl.oy - gl.h + ry) * k, k, k); });
      cx += gl.dx * k;
    }
    return cx - x;
  };
  return { lineHeight: ascent + descent, draw, glyphs: [...glyphs.keys()].filter((c) => c > 32 && c < 0x2000).map((c) => String.fromCodePoint(c)) };
}

/** AngelCode BMFont (.fnt), text or XML flavour, with its page image(s). */
export async function readFnt(path: string): Promise<BitmapFont> {
  const text = await fetchText(path);
  const attrs = (line: string) => Object.fromEntries([...line.matchAll(/(\w+)=("([^"]*)"|\S+)/g)].map((m) => [m[1], m[3] ?? m[2]]));
  const lines = text.includes('<font') ? [...text.matchAll(/<(common|page|char)\s([^>]*)\/?>/g)].map((m) => [m[1], m[2]] as const) : text.split(/\r?\n/).map((l) => [l.split(/\s/)[0], l] as const);
  let lineHeight = 16, base = 12;
  const pages: HTMLImageElement[] = [];
  const chars = new Map<number, Record<string, string>>();
  for (const [tag, rest] of lines) {
    const a = attrs(rest);
    if (tag === 'common') { lineHeight = +a.lineHeight || lineHeight; base = +a.base || base; }
    else if (tag === 'page') pages[+a.id] = await loadImage(api.fileUrl(relTo(path, a.file)));
    else if (tag === 'char') chars.set(+a.id, a);
  }
  const draw = (g: CanvasRenderingContext2D, s: string, x: number, y: number, k: number) => {
    g.imageSmoothingEnabled = false; let cx = x;
    for (const ch of s) {
      const c = chars.get(ch.codePointAt(0)!) || chars.get(63);
      if (!c) { cx += 4 * k; continue; }
      const img = pages[+c.page || 0];
      if (img && +c.width) g.drawImage(img, +c.x, +c.y, +c.width, +c.height, cx + +c.xoffset * k, y + +c.yoffset * k, +c.width * k, +c.height * k);
      cx += +c.xadvance * k;
    }
    return cx - x;
  };
  return { lineHeight, draw, glyphs: [...chars.keys()].filter((c) => c > 32).map((c) => String.fromCodePoint(c)) };
}

// ---------------------------------------------------------------------------------------
// Sprite-sheet data: TexturePacker / Aseprite JSON (hash or array) and libGDX/Spine .atlas

export interface AtlasFrame { name: string; x: number; y: number; w: number; h: number; duration?: number }
export interface Atlas { image: string; frames: AtlasFrame[]; tags: { name: string; from: number; to: number }[] }
export async function readAtlas(path: string): Promise<Atlas> {
  const text = await fetchText(path);
  if (path.toLowerCase().endsWith('.atlas')) {
    const lines = text.split(/\r?\n/);
    let image = '', cur: AtlasFrame | null = null;
    const frames: AtlasFrame[] = [];
    for (const raw of lines) {
      const l = raw.trim();
      if (!l) continue;
      if (!image && /\.(png|webp|jpe?g)$/i.test(l)) { image = l; continue; }
      const kv = l.match(/^(\w+):\s*(.*)$/);
      if (!kv) { cur = { name: l, x: 0, y: 0, w: 0, h: 0 }; frames.push(cur); continue; }
      if (!cur) continue;
      const nums = kv[2].split(',').map((v) => +v.trim());
      if (kv[1] === 'xy') { cur.x = nums[0]; cur.y = nums[1]; }
      else if (kv[1] === 'size') { cur.w = nums[0]; cur.h = nums[1]; }
      else if (kv[1] === 'bounds') { [cur.x, cur.y, cur.w, cur.h] = nums; }
    }
    return { image: relTo(path, image), frames: frames.filter((f) => f.w), tags: [] };
  }
  const j = JSON.parse(text);
  const list = Array.isArray(j.frames) ? j.frames.map((f: any) => [f.filename ?? f.name, f]) : Object.entries(j.frames || {});
  const frames = list.map(([name, f]: [string, any]) => ({ name, x: f.frame.x, y: f.frame.y, w: f.frame.w, h: f.frame.h, duration: f.duration }));
  return { image: relTo(path, j.meta?.image || j.image || path.replace(/\.json$/i, '.png').split('/').pop()), frames, tags: (j.meta?.frameTags || []).map((t: any) => ({ name: t.name, from: t.from, to: t.to })) };
}

// ---------------------------------------------------------------------------------------
// Tilemaps: Tiled (.tmx/.tmj, with external .tsx/.tsj tilesets) and LDtk (.ldtk)

interface Tileset { firstgid: number; img: HTMLImageElement; tw: number; th: number; cols: number; spacing: number; margin: number }
export interface MapRender { width: number; height: number; layers: string[]; draw: (g: CanvasRenderingContext2D, hidden: Set<string>) => void }

async function decodeData(enc: string | null, comp: string | null, text: string): Promise<number[]> {
  if (enc === 'csv' || !enc) return text.split(/[\s,]+/).filter(Boolean).map(Number);
  let bytes = Uint8Array.from(atob(text.trim()), (c) => c.charCodeAt(0));
  if (comp === 'zlib' || comp === 'gzip') bytes = new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream(comp === 'zlib' ? 'deflate' : 'gzip'))).arrayBuffer());
  const dv = new DataView(bytes.buffer); const out: number[] = [];
  for (let i = 0; i + 3 < bytes.length; i += 4) out.push(dv.getUint32(i, true));
  return out;
}

async function tiledTileset(mapPath: string, ts: { firstgid: number; source?: string; el?: Element; json?: any }): Promise<Tileset> {
  let base = mapPath, el = ts.el, json = ts.json;
  if (ts.source) {
    base = relTo(mapPath, ts.source);
    const t = await fetchText(base);
    if (/\.tsj$|\.json$/i.test(base)) json = JSON.parse(t); else el = new DOMParser().parseFromString(t, 'text/xml').documentElement;
  }
  if (json) return { firstgid: ts.firstgid, img: await loadImage(api.fileUrl(relTo(base, json.image))), tw: json.tilewidth, th: json.tileheight, cols: json.columns, spacing: json.spacing || 0, margin: json.margin || 0 };
  const im = el!.querySelector('image')!;
  return { firstgid: ts.firstgid, img: await loadImage(api.fileUrl(relTo(base, im.getAttribute('source')!))), tw: +el!.getAttribute('tilewidth')!, th: +el!.getAttribute('tileheight')!, cols: +(el!.getAttribute('columns') || 0) || Math.floor(+im.getAttribute('width')! / +el!.getAttribute('tilewidth')!), spacing: +(el!.getAttribute('spacing') || 0), margin: +(el!.getAttribute('margin') || 0) };
}

function drawGid(g: CanvasRenderingContext2D, sets: Tileset[], raw: number, dx: number, dy: number) {
  const gid = raw & 0x1fffffff; if (!gid) return;
  const fh = raw & 0x80000000, fv = raw & 0x40000000;
  const ts = [...sets].reverse().find((s) => gid >= s.firstgid); if (!ts) return;
  const id = gid - ts.firstgid;
  const sx = ts.margin + (id % ts.cols) * (ts.tw + ts.spacing), sy = ts.margin + Math.floor(id / ts.cols) * (ts.th + ts.spacing);
  g.save(); g.translate(dx + (fh ? ts.tw : 0), dy + (fv ? ts.th : 0)); g.scale(fh ? -1 : 1, fv ? -1 : 1);
  g.drawImage(ts.img, sx, sy, ts.tw, ts.th, 0, 0, ts.tw, ts.th); g.restore();
}

export async function readTilemap(path: string): Promise<MapRender> {
  const ext = path.split('.').pop()!.toLowerCase();
  const text = await fetchText(path);
  if (ext === 'ldtk') {
    const j = JSON.parse(text);
    const lvl = j.levels?.[0]; if (!lvl) throw new Error('No levels in this LDtk file');
    const defs = new Map<number, any>((j.defs?.tilesets || []).map((t: any) => [t.uid, t]));
    const imgs = new Map<number, HTMLImageElement>();
    for (const [uid, t] of defs) if (t.relPath) imgs.set(uid, await loadImage(api.fileUrl(relTo(path, t.relPath))));
    const layers = [...(lvl.layerInstances || [])].reverse();
    return {
      width: lvl.pxWid, height: lvl.pxHei, layers: layers.map((l: any) => l.__identifier),
      draw: (g, hidden) => {
        if (lvl.__bgColor) { g.fillStyle = lvl.__bgColor; g.fillRect(0, 0, lvl.pxWid, lvl.pxHei); }
        for (const l of layers) {
          if (hidden.has(l.__identifier)) continue;
          const img = imgs.get(l.__tilesetDefUid); const gs = l.__gridSize;
          if (l.__type === 'IntGrid' && !l.autoLayerTiles?.length) {
            const vals = j.defs.layers.find((d: any) => d.uid === l.layerDefUid)?.intGridValues || [];
            l.intGridCsv?.forEach((v: number, i: number) => { if (!v) return; g.fillStyle = vals.find((x: any) => x.value === v)?.color || '#888'; g.fillRect((i % l.__cWid) * gs, Math.floor(i / l.__cWid) * gs, gs, gs); });
          }
          for (const t of [...(l.autoLayerTiles || []), ...(l.gridTiles || [])]) {
            if (!img) continue;
            g.save(); g.translate(t.px[0] + (t.f & 1 ? gs : 0) + l.__pxTotalOffsetX, t.px[1] + (t.f & 2 ? gs : 0) + l.__pxTotalOffsetY); g.scale(t.f & 1 ? -1 : 1, t.f & 2 ? -1 : 1);
            g.drawImage(img, t.src[0], t.src[1], gs, gs, 0, 0, gs, gs); g.restore();
          }
          for (const e of l.entityInstances || []) { g.strokeStyle = '#ff6b81'; g.lineWidth = 1; g.strokeRect(e.px[0] - e.width * e.__pivot[0] + 0.5, e.px[1] - e.height * e.__pivot[1] + 0.5, e.width - 1, e.height - 1); }
        }
      },
    };
  }
  if (ext === 'tsx' || ext === 'tsj') { // a tileset on its own: show the sheet with its grid
    const ts = await tiledTileset(path, ext === 'tsj' ? { firstgid: 1, json: JSON.parse(text) } : { firstgid: 1, el: new DOMParser().parseFromString(text, 'text/xml').documentElement });
    return { width: ts.img.width, height: ts.img.height, layers: [], draw: (g) => {
      g.drawImage(ts.img, 0, 0); g.strokeStyle = 'rgba(12,140,233,.5)'; g.lineWidth = 1;
      for (let x = ts.margin; x < ts.img.width; x += ts.tw + ts.spacing) for (let y = ts.margin; y < ts.img.height; y += ts.th + ts.spacing) g.strokeRect(x + 0.5, y + 0.5, ts.tw - 1, ts.th - 1);
    } };
  }
  let mw: number, mh: number, tw: number, th: number, sets: Tileset[] = [], layers: { name: string; data: number[]; w: number; visible: boolean; opacity: number }[] = [], bg = '';
  if (ext === 'tmj') {
    const j = JSON.parse(text);
    ({ width: mw, height: mh, tilewidth: tw, tileheight: th } = j); bg = j.backgroundcolor || '';
    sets = await Promise.all(j.tilesets.map((t: any) => tiledTileset(path, t.source ? { firstgid: t.firstgid, source: t.source } : { firstgid: t.firstgid, json: t })));
    for (const l of j.layers) if (l.type === 'tilelayer') layers.push({ name: l.name, w: l.width, visible: l.visible !== false, opacity: l.opacity ?? 1, data: Array.isArray(l.data) ? l.data : await decodeData('base64', l.compression || null, l.data) });
  } else {
    const doc = new DOMParser().parseFromString(text, 'text/xml').documentElement;
    mw = +doc.getAttribute('width')!; mh = +doc.getAttribute('height')!; tw = +doc.getAttribute('tilewidth')!; th = +doc.getAttribute('tileheight')!; bg = doc.getAttribute('backgroundcolor') || '';
    sets = await Promise.all([...doc.querySelectorAll(':scope > tileset')].map((t) => tiledTileset(path, { firstgid: +t.getAttribute('firstgid')!, source: t.getAttribute('source') || undefined, el: t })));
    for (const l of doc.querySelectorAll(':scope > layer')) {
      const d = l.querySelector('data')!;
      layers.push({ name: l.getAttribute('name') || 'Layer', w: +l.getAttribute('width')!, visible: l.getAttribute('visible') !== '0', opacity: +(l.getAttribute('opacity') || 1), data: await decodeData(d.getAttribute('encoding'), d.getAttribute('compression'), d.textContent || '') });
    }
  }
  return {
    width: mw * tw, height: mh * th, layers: layers.map((l) => l.name),
    draw: (g, hidden) => {
      if (bg) { g.fillStyle = bg; g.fillRect(0, 0, mw * tw, mh * th); }
      for (const l of layers) {
        if (!l.visible || hidden.has(l.name)) continue;
        g.globalAlpha = l.opacity;
        l.data.forEach((gid, i) => drawGid(g, sets, gid, (i % l.w) * tw, Math.floor(i / l.w) * th));
        g.globalAlpha = 1;
      }
    },
  };
}

// ---------------------------------------------------------------------------------------
// MagicaVoxel .vox

export interface Voxels { size: [number, number, number]; voxels: { x: number; y: number; z: number; c: number }[]; palette: number[] }
export async function readVox(path: string): Promise<Voxels> {
  const b = await fetchBytes(path); const dv = new DataView(b.buffer);
  if (String.fromCharCode(...b.slice(0, 4)) !== 'VOX ') throw new Error('Not a MagicaVoxel file');
  let size: [number, number, number] = [0, 0, 0]; const voxels: Voxels['voxels'] = []; let palette: number[] = [];
  let o = 8;
  const walk = (end: number) => {
    while (o < end) {
      const id = String.fromCharCode(...b.slice(o, o + 4)); const n = dv.getUint32(o + 4, true), kids = dv.getUint32(o + 8, true); o += 12;
      const body = o;
      if (id === 'SIZE' && !size[0]) size = [dv.getUint32(o, true), dv.getUint32(o + 4, true), dv.getUint32(o + 8, true)];
      else if (id === 'XYZI' && !voxels.length) { const k = dv.getUint32(o, true); for (let i = 0; i < k; i++) voxels.push({ x: b[o + 4 + i * 4], y: b[o + 5 + i * 4], z: b[o + 6 + i * 4], c: b[o + 7 + i * 4] }); }
      else if (id === 'RGBA') palette = Array.from({ length: 256 }, (_, i) => (b[body + i * 4] << 16) | (b[body + i * 4 + 1] << 8) | b[body + i * 4 + 2]);
      o = body + n;
      if (kids) walk(o + kids);
    }
  };
  const mainN = dv.getUint32(12, true), mainKids = dv.getUint32(16, true); o = 20 + mainN; walk(o + mainKids);
  if (!palette.length) palette = Array.from({ length: 256 }, (_, i) => { const v = 255 - i; return (v << 16) | (v << 8) | v; });
  return { size, voxels, palette };
}

// ---------------------------------------------------------------------------------------
// CSV

export function parseCsv(text: string, sep = text.split('\n')[0].includes('\t') ? '\t' : ','): string[][] {
  const rows: string[][] = []; let row: string[] = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; continue; }
    if (c === '"') q = true; else if (c === sep) { row.push(cell); cell = ''; } else if (c === '\n') { row.push(cell.replace(/\r$/, '')); rows.push(row); row = []; cell = ''; } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
