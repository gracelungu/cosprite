// Aseprite (.aseprite / .ase) reader → a cosprite sprite doc (layers × frames, tags,
// palette, frame durations). Spec: https://github.com/aseprite/aseprite/blob/main/docs/ase-file-specs.md
import zlib from 'node:zlib';
import { pack, uid } from '../shared/spritefmt.js';

export function readAseprite(buf) {
  let o = 0;
  const u8 = () => buf.readUInt8(o++);
  const u16 = () => { const v = buf.readUInt16LE(o); o += 2; return v; };
  const i16 = () => { const v = buf.readInt16LE(o); o += 2; return v; };
  const u32 = () => { const v = buf.readUInt32LE(o); o += 4; return v; };
  const str = () => { const n = u16(); const s = buf.toString('utf8', o, o + n); o += n; return s; };

  u32(); // file size
  if (u16() !== 0xa5e0) throw new Error('Not an Aseprite file');
  const nFrames = u16(), W = u16(), H = u16(), depth = u16();
  const flags = u32(); u16(); u32(); u32();
  const transparent = u8(); o += 3; u16(); // ncolors
  o = 128;
  const layerOpacityValid = (flags & 1) !== 0;

  const layers = []; // { name, visible, opacity, type, level }
  const palette = []; // packed colours by index
  const tags = [];
  const frames = [];

  for (let f = 0; f < nFrames; f++) {
    const fStart = o;
    const fSize = u32();
    if (u16() !== 0xf1fa) throw new Error('Corrupt Aseprite frame');
    const oldChunks = u16(); const duration = u16(); o += 2;
    const newChunks = u32();
    const nChunks = newChunks || oldChunks;
    const cels = [];
    for (let c = 0; c < nChunks; c++) {
      const cStart = o;
      const cSize = u32(); const type = u16();
      const end = cStart + cSize;
      if (type === 0x2004) { // layer
        const lflags = u16(); const ltype = u16(); const level = u16(); u16(); u16(); const blend = u16(); const opacity = u8(); o += 3;
        const name = str();
        layers.push({ name, visible: (lflags & 1) !== 0, opacity: layerOpacityValid ? opacity / 255 : 1, type: ltype, level, blend });
      } else if (type === 0x2005) { // cel
        const li = u16(); const x = i16(); const y = i16(); const op = u8(); const ctype = u16(); o += 7;
        if (ctype === 1) cels.push({ li, x, y, op, link: u16() });
        else if (ctype === 0 || ctype === 2) {
          const w = u16(), h = u16();
          let data = buf.subarray(o, end);
          if (ctype === 2) data = zlib.inflateSync(data);
          cels.push({ li, x, y, op, w, h, data });
        }
      } else if (type === 0x2019) { // palette
        u32(); const from = u32(); const to = u32(); o += 8;
        for (let k = from; k <= to; k++) {
          const eflags = u16(); const r = u8(), g = u8(), b = u8(), a = u8();
          palette[k] = pack(r, g, b, a);
          if (eflags & 1) str();
        }
      } else if (type === 0x0004 || type === 0x0011) { // old palette
        const packets = u16(); let k = 0;
        for (let p = 0; p < packets; p++) { k += u8(); let n = u8(); if (n === 0) n = 256; for (let q = 0; q < n; q++, k++) { const m = type === 0x0011 ? 4 : 1; palette[k] = pack(u8() * m & 255, u8() * m & 255, u8() * m & 255, 255); } }
      } else if (type === 0x2018) { // tags
        const n = u16(); o += 8;
        for (let t = 0; t < n; t++) {
          const from = u16(), to = u16(); const dir = u8(); u16(); o += 6; const r = u8(), g = u8(), b = u8(); o += 1;
          tags.push({ name: str(), from, to, direction: ['forward', 'reverse', 'pingpong', 'pingpong'][dir] || 'forward', color: '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('') });
        }
      }
      o = end;
    }
    frames.push({ duration: duration || 100, cels });
    o = fStart + fSize;
  }

  // Effective visibility: a layer inside a hidden group is hidden too.
  const vis = [];
  const stack = [];
  layers.forEach((L, i) => { stack.length = L.level; const parentHidden = stack.some((v) => !v); vis[i] = L.visible && !parentHidden; stack[L.level] = L.visible && !parentHidden; });

  const px = (data, k) => {
    if (depth === 32) return pack(data[k * 4], data[k * 4 + 1], data[k * 4 + 2], data[k * 4 + 3]);
    if (depth === 16) { const v = data[k * 2], a = data[k * 2 + 1]; return pack(v, v, v, a); }
    const idx = data[k]; return idx === transparent ? 0 : palette[idx] || 0;
  };

  // Image layers only (groups and tilemaps are skipped), bottom to top like Aseprite.
  const imgLayers = layers.map((L, i) => ({ ...L, i })).filter((L) => L.type === 0);
  const doc = {
    width: W, height: H,
    layers: imgLayers.map((L) => ({ id: uid('layer'), name: L.name || 'Layer', visible: vis[L.i], opacity: L.opacity, locked: false, cels: [] })),
    frames: frames.map((f) => ({ duration: f.duration })),
    tags,
    palette: depth === 8 ? palette.filter((c, i) => c != null && i !== transparent) : [],
    pivot: { x: Math.floor(W / 2), y: H - 1 },
    meta: { importedFrom: 'aseprite' },
  };
  const celAt = (f, li) => frames[f].cels.find((c) => c.li === li);
  imgLayers.forEach((L, k) => {
    for (let f = 0; f < frames.length; f++) {
      let c = celAt(f, L.i);
      if (c && c.link != null) c = celAt(c.link, L.i);
      if (!c || !c.data) { doc.layers[k].cels.push(null); continue; }
      const out = new Uint32Array(W * H);
      const a = c.op / 255;
      for (let y = 0; y < c.h; y++) for (let x = 0; x < c.w; x++) {
        const tx = c.x + x, ty = c.y + y;
        if (tx < 0 || ty < 0 || tx >= W || ty >= H) continue;
        let v = px(c.data, y * c.w + x);
        if (a < 1 && (v >>> 24)) v = ((v & 0xffffff) | (Math.round((v >>> 24) * a) << 24)) >>> 0;
        out[ty * W + tx] = v;
      }
      doc.layers[k].cels.push(out);
    }
  });
  if (!doc.layers.length) doc.layers.push({ id: uid('layer'), name: 'Layer 1', visible: true, opacity: 1, locked: false, cels: frames.map(() => null) });
  return doc;
}
