// Builds a small but real Aseprite file in memory: 4×4, 2 frames, 2 layers, one tag.
import zlib from 'node:zlib';

const chunk = (type, data) => { const h = Buffer.alloc(6); h.writeUInt32LE(data.length + 6, 0); h.writeUInt16LE(type, 4); return Buffer.concat([h, data]); };
const str = (s) => { const b = Buffer.from(s, 'utf8'); const h = Buffer.alloc(2); h.writeUInt16LE(b.length); return Buffer.concat([h, b]); };
const layer = (name, visible = true) => { const b = Buffer.alloc(16); b.writeUInt16LE(visible ? 3 : 2, 0); b.writeUInt8(255, 12); return chunk(0x2004, Buffer.concat([b, str(name)])); };
const cel = (li, w, h, rgba) => {
  const b = Buffer.alloc(16); b.writeUInt16LE(li, 0); b.writeInt16LE(0, 2); b.writeInt16LE(0, 4); b.writeUInt8(255, 6); b.writeUInt16LE(2, 7);
  const size = Buffer.alloc(4); size.writeUInt16LE(w, 0); size.writeUInt16LE(h, 2);
  return chunk(0x2005, Buffer.concat([b, size, zlib.deflateSync(Buffer.from(rgba))]));
};
const tags = (name, from, to) => {
  const head = Buffer.alloc(10); head.writeUInt16LE(1, 0);
  const t = Buffer.alloc(17); t.writeUInt16LE(from, 0); t.writeUInt16LE(to, 2); t.writeUInt8(2, 4); t.writeUInt8(255, 13); t.writeUInt8(0, 14); t.writeUInt8(0, 15);
  return chunk(0x2018, Buffer.concat([head, t, str(name)]));
};
const frame = (chunks, duration) => {
  const body = Buffer.concat(chunks);
  const h = Buffer.alloc(16); h.writeUInt32LE(16 + body.length, 0); h.writeUInt16LE(0xf1fa, 4); h.writeUInt16LE(chunks.length, 6); h.writeUInt16LE(duration, 8); h.writeUInt32LE(chunks.length, 12);
  return Buffer.concat([h, body]);
};
const solid = (n, rgba) => Array.from({ length: n }, () => rgba).flat();

export function makeAseprite() {
  const W = 4, H = 4;
  const red = solid(W * H, [255, 0, 0, 255]);
  const dot = [...solid(W * H, [0, 0, 0, 0])]; dot.splice(0, 4, 255, 255, 255, 255); // top-left white on layer 2
  const frames = [
    frame([layer('Base'), layer('Detail'), tags('blink', 0, 1), cel(0, W, H, red), cel(1, W, H, dot)], 120),
    frame([cel(0, W, H, solid(W * H, [0, 0, 255, 255]))], 80),
  ];
  const fb = Buffer.concat(frames);
  const hdr = Buffer.alloc(128);
  hdr.writeUInt32LE(128 + fb.length, 0); hdr.writeUInt16LE(0xa5e0, 4); hdr.writeUInt16LE(frames.length, 6);
  hdr.writeUInt16LE(W, 8); hdr.writeUInt16LE(H, 10); hdr.writeUInt16LE(32, 12); hdr.writeUInt32LE(1, 14);
  return Buffer.concat([hdr, fb]);
}
