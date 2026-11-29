import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readPalette, readAtlas, readVox, parseCsv, relTo, readBdf } from '../src/lib/formats';

// The parsers fetch files through the app's /api/file; serve them from memory instead.
let files = {};
beforeEach(() => {
  files = {};
  vi.stubGlobal('fetch', async (url) => {
    const p = decodeURIComponent(String(url).match(/path=([^&]+)/)[1]);
    if (!(p in files)) return new Response('nope', { status: 404 });
    return new Response(files[p]);
  });
});

describe('palettes', () => {
  it('reads GIMP .gpl with names', async () => {
    files['p.gpl'] = 'GIMP Palette\nName: t\n#\n  0   0   0\tblack\n255 236  39\tyellow\n';
    expect(await readPalette('p.gpl')).toEqual([{ hex: '#000000', name: 'black' }, { hex: '#ffec27', name: 'yellow' }]);
  });
  it('reads .hex, JASC .pal and Adobe .act', async () => {
    files['p.hex'] = '1a1c2c\n#F4F4F4\n';
    files['p.pal'] = 'JASC-PAL\n0100\n2\n255 0 0\n0 255 0\n';
    files['p.act'] = new Uint8Array([255, 0, 0, 0, 0, 255, ...new Array(762).fill(0), 0, 2, 0, 0]);
    expect((await readPalette('p.hex')).map((c) => c.hex)).toEqual(['#1a1c2c', '#f4f4f4']);
    expect((await readPalette('p.pal')).map((c) => c.hex)).toEqual(['#ff0000', '#00ff00']);
    expect((await readPalette('p.act')).map((c) => c.hex)).toEqual(['#ff0000', '#0000ff']);
  });
});

describe('sprite-sheet data', () => {
  it('reads TexturePacker / Aseprite JSON (hash) with tags', async () => {
    files['art/s.json'] = JSON.stringify({ frames: { 'a 0': { frame: { x: 0, y: 0, w: 8, h: 8 }, duration: 100 }, 'a 1': { frame: { x: 8, y: 0, w: 8, h: 8 }, duration: 50 } }, meta: { image: 's.png', frameTags: [{ name: 'run', from: 0, to: 1 }] } });
    const a = await readAtlas('art/s.json');
    expect(a.image).toBe('art/s.png');
    expect(a.frames.map((f) => [f.x, f.duration])).toEqual([[0, 100], [8, 50]]);
    expect(a.tags).toEqual([{ name: 'run', from: 0, to: 1 }]);
  });
  it('reads array-style JSON and libGDX .atlas', async () => {
    files['s2.json'] = JSON.stringify({ frames: [{ filename: 'x', frame: { x: 1, y: 2, w: 3, h: 4 } }], meta: { image: 'img.png' } });
    expect((await readAtlas('s2.json')).frames[0]).toMatchObject({ name: 'x', x: 1, y: 2, w: 3, h: 4 });
    files['ui/a.atlas'] = 'sheet.png\nsize: 64,64\nfilter: Nearest,Nearest\nbutton\n  xy: 2, 4\n  size: 10, 12\nicon\n  bounds: 20,0,8,8\n';
    const a = await readAtlas('ui/a.atlas');
    expect(a.image).toBe('ui/sheet.png');
    expect(a.frames).toEqual([{ name: 'button', x: 2, y: 4, w: 10, h: 12 }, { name: 'icon', x: 20, y: 0, w: 8, h: 8 }]);
  });
});

describe('MagicaVoxel', () => {
  it('reads size, voxels and palette', async () => {
    const chunk = (id, data, kids = new Uint8Array()) => { const h = new Uint8Array(12); h.set([...id].map((c) => c.charCodeAt(0))); new DataView(h.buffer).setUint32(4, data.length, true); new DataView(h.buffer).setUint32(8, kids.length, true); return new Uint8Array([...h, ...data, ...kids]); };
    const u32 = (...v) => { const b = new Uint8Array(v.length * 4); v.forEach((x, i) => new DataView(b.buffer).setUint32(i * 4, x, true)); return b; };
    const rgba = new Uint8Array(1024); rgba.set([10, 20, 30, 255], 0);
    const kids = new Uint8Array([...chunk('SIZE', u32(2, 3, 4)), ...chunk('XYZI', new Uint8Array([...u32(1), 1, 2, 3, 1])), ...chunk('RGBA', rgba)]);
    files['m.vox'] = new Uint8Array([...'VOX '].map((c) => c.charCodeAt(0)).concat([150, 0, 0, 0]).concat([...chunk('MAIN', new Uint8Array(), kids)]));
    const v = await readVox('m.vox');
    expect(v.size).toEqual([2, 3, 4]);
    expect(v.voxels).toEqual([{ x: 1, y: 2, z: 3, c: 1 }]);
    expect(v.palette[0]).toBe((10 << 16) | (20 << 8) | 30);
  });
});

describe('bitmap fonts', () => {
  it('reads BDF glyphs', async () => {
    files['f.bdf'] = 'STARTFONT 2.1\nFONT_ASCENT 5\nFONT_DESCENT 1\nCHARS 1\nSTARTCHAR A\nENCODING 65\nDWIDTH 4 0\nBBX 3 5 0 0\nBITMAP\n40\nA0\nE0\nA0\nA0\nENDCHAR\nENDFONT\n';
    const f = await readBdf('f.bdf');
    expect(f.lineHeight).toBe(6);
    expect(f.glyphs).toEqual(['A']);
  });
});

describe('helpers', () => {
  it('parses CSV with quotes, commas and newlines', () => {
    expect(parseCsv('a,b\n"x, y","say ""hi"""\n')).toEqual([['a', 'b'], ['x, y', 'say "hi"']]);
  });
  it('resolves paths relative to a file', () => {
    expect(relTo('maps/level.tmx', '../tiles/t.tsx')).toBe('tiles/t.tsx');
    expect(relTo('maps/level.tmx', 'tiles.png')).toBe('maps/tiles.png');
  });
});
