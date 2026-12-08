import { describe, it, expect } from 'vitest';
import { createSprite, pack } from '../shared/spritefmt.js';
import * as S from '../shared/sheetops.js';
import { fakeSheet } from './helpers/fake-sheet.js';

describe('background removal', () => {
  it('clears the flat background around sprites but keeps the same colour inside them', () => {
    const img = fakeSheet(1, { cell: 30, s: 10 });
    // a white "eye" inside the square that is not connected to the border
    const W = 30; const i = (15 * W + 15) * 4; img.data[i] = img.data[i + 1] = img.data[i + 2] = 255;
    const out = S.removeBackground(img);
    expect(out.data[3]).toBe(0); // corner gone
    expect(out.data[i + 3]).toBe(255); // enclosed white stays
    expect(S.contentBox(out)).toEqual({ x: 10, y: 10, w: 10, h: 10 });
    expect(S.removeBackground(img, { global: true }).data[i + 3]).toBe(0);
  });
  it('guesses the background from the border', () => {
    const img = fakeSheet(2);
    expect(S.estimateBackground(img)).toEqual({ r: 255, g: 255, b: 255 });
  });
});

describe('sprite detection and alignment', () => {
  it('erases grid lines, frame borders and ground lines the model drew, but not the sprites', () => {
    const img = fakeSheet(4, { cell: 60, s: 20 });
    const W = img.width, H = img.height;
    const ink = (x, y) => { const i = (y * W + x) * 4; img.data[i] = img.data[i + 1] = img.data[i + 2] = 20; };
    for (let x = 0; x < W; x++) { ink(x, 0); ink(x, H - 1); ink(x, 39); } // border + ground line under the squares (they end at y=39)
    for (let y = 0; y < H; y++) for (let c = 0; c <= 4; c++) ink(Math.min(W - 1, c * 60), y); // cell dividers
    expect(S.estimateBackground(img)).toEqual({ r: 255, g: 255, b: 255 });
    const { frames } = S.sheetToFrames(img, { frameSize: 0, colors: 0 });
    expect(frames).toHaveLength(4);
    for (const f of frames) expect(S.contentBox(f)).toMatchObject({ w: 20 });
  });
  it('finds each sprite in reading order and drops specks', () => {
    const img = fakeSheet(4, { offsets: [0, 5, -5, 3] });
    const i = (2 * 200 + 2) * 4; img.data[i] = 0; img.data[i + 1] = 0; img.data[i + 2] = 0; // a 1px speck
    const boxes = S.detectSprites(S.removeBackground(img));
    expect(boxes).toHaveLength(4);
    expect(boxes.map((b) => b.x)).toEqual([15, 65, 115, 165]);
  });
  it('lines frames up on one baseline so the animation does not jitter', () => {
    const { frames } = S.sheetToFrames(fakeSheet(4, { offsets: [0, 7, -7, 3] }), { frameSize: 0, colors: 0 });
    expect(frames).toHaveLength(4);
    const boxes = frames.map((f) => S.contentBox(f));
    for (const b of boxes) expect(b).toEqual(boxes[0]);
  });
  it('grid mode cuts equal cells and skips empty ones', () => {
    const img = fakeSheet(4);
    for (let y = 0; y < 50; y++) for (let x = 150; x < 200; x++) img.data.fill(255, (y * 200 + x) * 4, (y * 200 + x) * 4 + 4);
    const { frames } = S.sheetToFrames(img, { layout: 'grid', cols: 4, rows: 1, frameSize: 0, colors: 0, anchor: 'none' });
    expect(frames).toHaveLength(3);
  });
  it('scales to a pixel size and limits the palette', () => {
    const { frames, palette } = S.sheetToFrames(fakeSheet(4), { frameSize: 11, colors: 2 });
    expect(Math.max(frames[0].width, frames[0].height)).toBe(11);
    expect(palette).toHaveLength(2);
    const doc = S.framesToSprite(frames, { duration: 125, palette, tag: 'walk' });
    expect(doc.frames).toHaveLength(4);
    expect(doc.frames[0].duration).toBe(125);
    expect(doc.tags[0]).toMatchObject({ name: 'walk', from: 0, to: 3 });
  });
  it('cleanFrames keeps real motion with anchor none', () => {
    const frames = [0, 6].map((off) => { const f = fakeSheet(1, { offsets: [off] }); return f; });
    const { frames: out } = S.cleanFrames(frames, { frameSize: 0, colors: 0 });
    const [a, b] = out.map((f) => S.contentBox(f));
    expect(b.y - a.y).toBe(6);
  });
});

describe('frame edits', () => {
  const doc = () => {
    const d = createSprite(2, 1, { frames: 4 });
    d.layers[0].cels = [0, 1, 2, 3].map((k) => new Uint32Array([pack(k * 10, 0, 0), 0]));
    d.tags = [{ name: 'all', from: 0, to: 3, direction: 'forward', color: '#fff' }];
    return d;
  };
  const reds = (d) => d.layers[0].cels.map((c) => c[0] & 255);
  it('reorders, drops and repeats frames', () => {
    expect(reds(S.reorderFrames(doc(), [3, 2, 2, 0]))).toEqual([30, 20, 20, 0]);
    const d = S.deleteFrames(doc(), [1, 2]);
    expect(reds(d)).toEqual([0, 30]);
    expect(d.tags[0].to).toBe(1);
    expect(reds(S.duplicateFrames(doc(), [1], 2))).toEqual([0, 10, 10, 10, 20, 30]);
    expect(reds(S.moveFrames(doc(), 0, 3))).toEqual([10, 20, 30, 0]);
    expect(reds(S.reverseFrames(doc(), 1, 3))).toEqual([0, 30, 20, 10]);
    expect(() => S.reorderFrames(doc(), [9])).toThrow(/no frame 9/);
  });
  it('flips, retimes and aligns frames', () => {
    const f = S.flipFrames(doc(), [1], 'h');
    expect(f.layers[0].cels[1][1] & 255).toBe(10);
    expect(S.setFps(doc(), 10).frames.every((x) => x.duration === 100)).toBe(true);
    const a = S.alignSpriteFrames(doc());
    // a 1px pixel in a 2px canvas centres to x=0 (floor), already there
    expect(reds(a)).toEqual([0, 10, 20, 30]);
  });
  it('parses frame lists', () => {
    expect(S.parseFrameList('0,2-4', 6)).toEqual([0, 2, 3, 4]);
    expect(S.parseFrameList('3-1', 6)).toEqual([3, 2, 1]);
    expect(S.parseFrameList('all', 3)).toEqual([0, 1, 2]);
    expect(() => S.parseFrameList('7', 3)).toThrow();
  });
});
