import { describe, it, expect } from 'vitest';
import { gridFrames, autoFrames, cellSize, placeInCell, moveFrame, deleteFrame, duplicateFrame, reverseFrames, pingPong, parseAnim, animPathFor, newAnim, frameMs } from '../src/lib/imageAnim.ts';

const sheet = () => {
  // 3 red blocks of different heights on a white 60×20 sheet
  const w = 60, h = 20, data = new Uint8ClampedArray(w * h * 4).fill(255);
  const block = (x0, hgt) => { for (let y = h - 2 - hgt; y < h - 2; y++) for (let x = x0; x < x0 + 8; x++) { const i = (y * w + x) * 4; data[i] = 220; data[i + 1] = 20; data[i + 2] = 20; } };
  block(4, 10); block(26, 14); block(48, 8);
  return { width: w, height: h, data };
};

describe('image animations', () => {
  it('cuts a grid in reading order', () => {
    expect(gridFrames(100, 50, 2, 2)).toEqual([{ x: 0, y: 0, w: 50, h: 25 }, { x: 50, y: 0, w: 50, h: 25 }, { x: 0, y: 25, w: 50, h: 25 }, { x: 50, y: 25, w: 50, h: 25 }]);
    expect(gridFrames(100, 50, 4, 1, 3)).toHaveLength(3);
  });
  it('finds each sprite on a sheet at full size', () => {
    const f = autoFrames(sheet(), 1);
    expect(f.map((r) => r.x)).toEqual([3, 25, 47]);
    expect(f.map((r) => r.w)).toEqual([10, 10, 10]);
  });
  it('plays frames of different sizes in one cell, feet on the ground', () => {
    const f = autoFrames(sheet(), 0), cell = cellSize(f);
    expect(cell).toEqual({ w: 8, h: 14 });
    expect(placeInCell(f[2], cell, 'bottom')).toEqual({ dx: 0, dy: 6 });
    expect(placeInCell(f[2], cell, 'center')).toEqual({ dx: 0, dy: 3 });
  });
  it('edits the timeline', () => {
    const a = [1, 2, 3, 4].map((x) => ({ x, y: 0, w: 1, h: 1 }));
    expect(moveFrame(a, 0, 2).map((f) => f.x)).toEqual([2, 3, 1, 4]);
    expect(deleteFrame(a, 1).map((f) => f.x)).toEqual([1, 3, 4]);
    expect(duplicateFrame(a, 1).map((f) => f.x)).toEqual([1, 2, 2, 3, 4]);
    expect(reverseFrames(a).map((f) => f.x)).toEqual([4, 3, 2, 1]);
    expect(pingPong(a).map((f) => f.x)).toEqual([1, 2, 3, 4, 3, 2]);
  });
  it('saves next to the picture and reads back', () => {
    expect(animPathFor('generated/boy-run.png')).toBe('generated/boy-run.anim.json');
    const a = newAnim('generated/boy-run.png', [{ x: 0, y: 0, w: 10, h: 10 }], 12);
    expect(parseAnim(JSON.stringify(a), 'generated/boy-run.png')).toEqual(a);
    expect(parseAnim('{"nope":1}', 'x.png')).toBeNull();
    expect(frameMs(a, 0)).toBe(83);
  });
});
