// cosprite file formats, shared by the browser app, the server and the `sprite` CLI.
//
// A sprite lives in `<name>.sprite.json`. Pixels are stored per cel (one layer x one frame)
// as an array of `height` row strings. With "encoding": "indexed" every pixel is two hex
// characters indexing into `palette` (index 00 is always fully transparent). Sprites with
// more than 255 colours use "encoding": "rgba", where every pixel is 8 hex chars RRGGBBAA.
// A cel that is `null` is empty.
//
// In memory a pixel is a Uint32 in little-endian ABGR order, so a cel's Uint32Array can be
// copied straight into an ImageData buffer.

export const SPRITE_FORMAT = 'cosprite/sprite@1';
export const SCENE_FORMAT = 'cosprite/scene@1';
/** IDs written before the rename. Readers accept them (the format field is not checked); saving upgrades. */
export const LEGACY_FORMATS = ['sprite-studio/sprite@1', 'sprite-studio/scene@1'];

/** @param {number} r @param {number} g @param {number} b @param {number} [a] */
export function pack(r, g, b, a = 255) {
  return ((a & 255) << 24 | (b & 255) << 16 | (g & 255) << 8 | (r & 255)) >>> 0;
}
/** @param {number} v */
export function unpack(v) {
  return { r: v & 255, g: (v >>> 8) & 255, b: (v >>> 16) & 255, a: (v >>> 24) & 255 };
}
const h2 = (n) => n.toString(16).padStart(2, '0');
/** Packed pixel -> "#rrggbbaa" */
export function toHex(v) {
  const { r, g, b, a } = unpack(v);
  return '#' + h2(r) + h2(g) + h2(b) + h2(a);
}
/** "#rgb" | "#rrggbb" | "#rrggbbaa" -> packed pixel */
export function fromHex(hex) {
  let s = String(hex).trim().replace(/^#/, '');
  if (s.length === 3 || s.length === 4) s = s.split('').map((c) => c + c).join('');
  if (s.length === 6) s += 'ff';
  if (!/^[0-9a-fA-F]{8}$/.test(s)) return 0;
  return pack(parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16), parseInt(s.slice(6, 8), 16));
}

let idCounter = 0;
export function uid(prefix = 'id') {
  idCounter = (idCounter + 1) % 1e6;
  return prefix + '_' + Date.now().toString(36).slice(-5) + Math.random().toString(36).slice(2, 6) + idCounter.toString(36);
}

/**
 * @typedef {{id:string,name:string,visible:boolean,opacity:number,locked:boolean,cels:(Uint32Array|null)[]}} Layer
 * @typedef {{duration:number}} Frame
 * @typedef {{name:string,from:number,to:number,direction:'forward'|'reverse'|'pingpong',color:string}} Tag
 * @typedef {{width:number,height:number,layers:Layer[],frames:Frame[],tags:Tag[],palette:number[],pivot:{x:number,y:number},meta:Record<string,any>}} SpriteDoc
 */

/** @returns {SpriteDoc} */
export function createSprite(width = 32, height = 32, opts = {}) {
  const frames = opts.frames || 1;
  return {
    width, height,
    layers: [{ id: uid('layer'), name: 'Layer 1', visible: true, opacity: 1, locked: false, cels: Array.from({ length: frames }, () => null) }],
    frames: Array.from({ length: frames }, () => ({ duration: opts.duration || 100 })),
    tags: [],
    palette: opts.palette ? opts.palette.slice() : [],
    pivot: { x: Math.floor(width / 2), y: height - 1 },
    meta: {},
  };
}

/** Parse a .sprite.json object (or string) into an in-memory SpriteDoc. */
export function parseSprite(input) {
  const j = typeof input === 'string' ? JSON.parse(input) : input;
  const width = j.width | 0, height = j.height | 0;
  if (!width || !height) throw new Error('sprite needs width and height');
  const frames = (j.frames && j.frames.length ? j.frames : [{ duration: 100 }]).map((f) => ({ duration: Math.max(10, Number(f.duration) || 100) }));
  const palette = (j.palette || []).map(fromHex);
  if (j.encoding !== 'rgba' && palette.length) palette[0] = 0; // index 0 is transparent
  const enc = j.encoding === 'rgba' ? 'rgba' : 'indexed';
  const layersIn = j.layers && j.layers.length ? j.layers : [{ id: 'layer_1', name: 'Layer 1' }];
  const cels = j.cels || {};
  const layers = layersIn.map((L, li) => {
    const id = String(L.id || 'layer_' + (li + 1));
    const raw = cels[id] || [];
    const arr = frames.map((_, fi) => decodeCel(raw[fi], width, height, enc, palette));
    return { id, name: String(L.name || 'Layer ' + (li + 1)), visible: L.visible !== false, opacity: L.opacity == null ? 1 : Math.max(0, Math.min(1, Number(L.opacity))), locked: !!L.locked, cels: arr };
  });
  const tags = (j.tags || []).map((t) => ({
    name: String(t.name || 'tag'),
    from: Math.max(0, Math.min(frames.length - 1, t.from | 0)),
    to: Math.max(0, Math.min(frames.length - 1, t.to == null ? frames.length - 1 : t.to | 0)),
    direction: ['forward', 'reverse', 'pingpong'].includes(t.direction) ? t.direction : 'forward',
    color: t.color || '#0a84ff',
  }));
  const pivot = j.pivot && typeof j.pivot.x === 'number' ? { x: j.pivot.x, y: j.pivot.y } : { x: Math.floor(width / 2), y: height - 1 };
  return { width, height, layers, frames, tags, palette: (j.palette || []).map(fromHex).filter((v) => v >>> 24), pivot, meta: j.meta || {} };
}

function decodeCel(rows, w, h, enc, palette) {
  if (!rows) return null;
  if (typeof rows === 'string') rows = rows.split('\n');
  const out = new Uint32Array(w * h);
  const step = enc === 'rgba' ? 8 : 2;
  let any = false;
  for (let y = 0; y < h; y++) {
    const row = rows[y] || '';
    for (let x = 0; x < w; x++) {
      const s = row.substr(x * step, step);
      if (s.length < step) continue;
      let v;
      if (enc === 'rgba') v = fromHex(s);
      else { const i = parseInt(s, 16); v = i > 0 && i < palette.length ? palette[i] : 0; }
      if (v >>> 24) { out[y * w + x] = v; any = true; }
    }
  }
  return any ? out : null;
}

/** Serialize an in-memory SpriteDoc to the on-disk JSON object. */
export function serializeSprite(doc) {
  const { width: w, height: h } = doc;
  // Collect colours: keep the document palette order first, then any extra colours used.
  const index = new Map();
  const palette = [0];
  index.set(0, 0);
  const add = (v) => { if (!(v >>> 24)) return; if (!index.has(v)) { index.set(v, palette.length); palette.push(v); } };
  for (const c of doc.palette || []) add(c);
  for (const L of doc.layers) for (const cel of L.cels) if (cel) for (let i = 0; i < cel.length; i++) add(cel[i]);
  const rgba = palette.length > 256;
  const cels = {};
  for (const L of doc.layers) {
    cels[L.id] = L.cels.map((cel) => {
      if (!cel || isEmpty(cel)) return null;
      const rows = [];
      for (let y = 0; y < h; y++) {
        let s = '';
        for (let x = 0; x < w; x++) {
          const v = cel[y * w + x];
          if (rgba) s += (v >>> 24) ? toHex(v).slice(1) : '00000000';
          else s += h2((v >>> 24) ? index.get(v) : 0);
        }
        rows.push(s);
      }
      return rows;
    });
  }
  const out = {
    format: SPRITE_FORMAT,
    width: w, height: h,
    encoding: rgba ? 'rgba' : 'indexed',
    palette: rgba ? (doc.palette || []).map(toHex) : palette.map((v, i) => (i === 0 ? '#00000000' : toHex(v))),
    layers: doc.layers.map((L) => ({ id: L.id, name: L.name, visible: L.visible, opacity: L.opacity, locked: L.locked || undefined })),
    frames: doc.frames.map((f) => ({ duration: f.duration })),
    tags: doc.tags,
    pivot: doc.pivot,
    cels,
  };
  if (doc.meta && Object.keys(doc.meta).length) out.meta = doc.meta;
  return out;
}

export function stringifySprite(doc) {
  // One row per line keeps diffs and agent edits readable.
  const j = serializeSprite(doc);
  const celsJson = Object.entries(j.cels).map(([id, arr]) => {
    const frames = arr.map((rows) => rows ? '[\n      ' + rows.map((r) => JSON.stringify(r)).join(',\n      ') + '\n    ]' : 'null');
    return `    ${JSON.stringify(id)}: [\n    ${frames.join(',\n    ')}\n    ]`;
  }).join(',\n');
  const { cels, ...rest } = j;
  const head = JSON.stringify(rest, null, 2);
  return head.slice(0, -2) + ',\n  "cels": {\n' + celsJson + '\n  }\n}\n';
}

export function isEmpty(cel) {
  for (let i = 0; i < cel.length; i++) if (cel[i] >>> 24) return false;
  return true;
}

/** Alpha-composite src pixel over dst pixel with an extra opacity multiplier. */
export function blend(dst, src, opacity = 1) {
  const sa = ((src >>> 24) / 255) * opacity;
  if (sa <= 0) return dst;
  const da = (dst >>> 24) / 255;
  if (sa >= 1 || da === 0) {
    if (sa >= 1) return src;
    return ((Math.round(sa * 255) << 24) | (src & 0xffffff)) >>> 0;
  }
  const oa = sa + da * (1 - sa);
  const ch = (shift) => {
    const s = (src >>> shift) & 255, d = (dst >>> shift) & 255;
    return Math.round((s * sa + d * da * (1 - sa)) / oa) & 255;
  };
  return pack(ch(0), ch(8), ch(16), Math.round(oa * 255));
}

/** Composite all visible layers of one frame into a new Uint32Array. */
export function compositeFrame(doc, frame, opts = {}) {
  const out = new Uint32Array(doc.width * doc.height);
  doc.layers.forEach((L, li) => {
    if (!L.visible && !(opts.includeHidden)) return;
    let cel = L.cels[frame];
    if (opts.override && opts.override.layer === li && opts.override.frame === frame) cel = opts.override.cel;
    if (!cel) return;
    const op = L.opacity;
    for (let i = 0; i < out.length; i++) {
      const s = cel[i];
      if (s >>> 24) out[i] = op >= 1 && (s >>> 24) === 255 ? s : blend(out[i], s, op);
    }
  });
  return out;
}

/** Frames (indices) to play for a tag name, or all frames. */
export function tagFrames(doc, tagName) {
  const tag = tagName ? doc.tags.find((t) => t.name === tagName) : null;
  const from = tag ? tag.from : 0, to = tag ? tag.to : doc.frames.length - 1;
  const seq = [];
  for (let i = Math.min(from, to); i <= Math.max(from, to); i++) seq.push(i);
  if (tag && tag.direction === 'reverse') seq.reverse();
  if (tag && tag.direction === 'pingpong' && seq.length > 2) return seq.concat(seq.slice(1, -1).reverse());
  return seq;
}

/** Frame index to show at time t (ms) for a tag sequence. */
export function frameAt(doc, seq, t) {
  const total = seq.reduce((s, f) => s + doc.frames[f].duration, 0);
  if (!total) return seq[0] || 0;
  let m = ((t % total) + total) % total;
  for (const f of seq) { if (m < doc.frames[f].duration) return f; m -= doc.frames[f].duration; }
  return seq[seq.length - 1];
}

/** Build a sprite from raw RGBA bytes (e.g. a decoded PNG), optionally slicing into frames. */
export function spriteFromRGBA(data, imgW, imgH, opts = {}) {
  const fw = opts.frameWidth || imgW, fh = opts.frameHeight || imgH;
  const cols = Math.max(1, Math.floor(imgW / fw)), rows = Math.max(1, Math.floor(imgH / fh));
  let count = opts.frames || cols * rows;
  count = Math.min(count, cols * rows);
  const key = opts.transparentColor != null ? opts.transparentColor : null;
  const doc = createSprite(fw, fh, { frames: count, duration: opts.duration || 100 });
  for (let f = 0; f < count; f++) {
    const ox = (f % cols) * fw, oy = Math.floor(f / cols) * fh;
    const cel = new Uint32Array(fw * fh);
    for (let y = 0; y < fh; y++) for (let x = 0; x < fw; x++) {
      const p = ((oy + y) * imgW + ox + x) * 4;
      let v = pack(data[p], data[p + 1], data[p + 2], data[p + 3]);
      if (key != null && (v & 0xffffff) === (key & 0xffffff)) v = 0;
      if (v >>> 24) cel[y * fw + x] = v;
    }
    doc.layers[0].cels[f] = isEmpty(cel) ? null : cel;
  }
  return doc;
}

/** Default empty scene. */
export function createScene(preset = { id: 'snes', width: 256, height: 224 }) {
  return {
    format: SCENE_FORMAT,
    viewport: { preset: preset.id, width: preset.width, height: preset.height },
    background: '#1d2b53',
    grid: 16,
    objects: [],
  };
}

/**
 * Scene viewports = the game's internal resolution. The first five are offered for new scenes:
 * modern targets whose sizes scale by whole numbers to real screens, so pixels stay crisp.
 * The retro ones stay so existing scenes keep their names.
 */
export const VIEWPORT_PRESETS = [
  { id: 'pc', name: 'PC & consoles', width: 640, height: 360, hint: '16:9 · Switch, PlayStation, Xbox, Steam · ×3 at 1080p, ×4 at 1440p, ×6 at 4K' },
  { id: 'pc-chunky', name: 'PC & consoles, big pixels', width: 320, height: 180, hint: '16:9 · chunkier pixel art · ×6 at 1080p, ×12 at 4K' },
  { id: 'deck', name: 'Steam Deck', width: 640, height: 400, hint: '16:10 · ×2 on the Deck’s 1280×800 screen' },
  { id: 'mobile', name: 'Mobile', width: 360, height: 640, hint: '9:16 portrait · ×3 on 1080×1920 phones' },
  { id: 'fullhd', name: 'Full HD', width: 1920, height: 1080, hint: '16:9 · high-resolution art, no pixel scaling' },
  { id: 'pico8', name: 'PICO-8', width: 128, height: 128, legacy: true },
  { id: 'gb', name: 'Game Boy', width: 160, height: 144, legacy: true },
  { id: 'gba', name: 'Game Boy Advance', width: 240, height: 160, legacy: true },
  { id: 'nes', name: 'NES', width: 256, height: 240, legacy: true },
  { id: 'snes', name: 'SNES', width: 256, height: 224, legacy: true },
  { id: 'hd180', name: '320 × 180 (16:9)', width: 320, height: 180, legacy: true },
  { id: 'hd270', name: '480 × 270 (16:9)', width: 480, height: 270, legacy: true },
  { id: 'hd360', name: '640 × 360 (16:9)', width: 640, height: 360, legacy: true },
  { id: 'phone', name: 'Phone portrait 180 × 320', width: 180, height: 320, legacy: true },
  { id: 'phone2', name: 'Phone portrait 270 × 480', width: 270, height: 480, legacy: true },
  { id: 'tablet', name: 'Tablet 320 × 240', width: 320, height: 240, legacy: true },
];
