import { describe, it, expect } from 'vitest';
import { readAseprite } from '../server/aseprite.mjs';
import { compositeFrame, toHex } from '../shared/spritefmt.js';
import { makeAseprite } from './helpers/aseprite-fixture.js';

describe('Aseprite reader', () => {
  const doc = readAseprite(makeAseprite());
  it('reads size, layers, frame timing and tags', () => {
    expect([doc.width, doc.height]).toEqual([4, 4]);
    expect(doc.layers.map((l) => l.name)).toEqual(['Base', 'Detail']);
    expect(doc.frames.map((f) => f.duration)).toEqual([120, 80]);
    expect(doc.tags).toEqual([expect.objectContaining({ name: 'blink', from: 0, to: 1, direction: 'pingpong' })]);
  });
  it('decodes compressed cels and composites layers', () => {
    expect(toHex(compositeFrame(doc, 0)[0])).toBe('#ffffffff'); // Detail on top
    expect(toHex(compositeFrame(doc, 0)[5])).toBe('#ff0000ff');
    expect(toHex(compositeFrame(doc, 1)[5])).toBe('#0000ffff');
    expect(doc.layers[1].cels[1]).toBeNull(); // Detail has no cel in frame 2
  });
  it('rejects files that are not Aseprite', () => {
    expect(() => readAseprite(Buffer.alloc(200))).toThrow(/Not an Aseprite/);
  });
});
