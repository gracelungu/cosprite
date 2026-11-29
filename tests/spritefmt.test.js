import { describe, it, expect } from 'vitest';
import { createSprite, stringifySprite, parseSprite, compositeFrame, pack, toHex, fromHex, spriteFromRGBA } from '../shared/spritefmt.js';

describe('sprite format', () => {
  it('round-trips pixels, layers, frames and tags', () => {
    const doc = createSprite(4, 3, { frames: 2, duration: 90 });
    const cel = new Uint32Array(12); cel[0] = pack(255, 0, 0); cel[11] = pack(0, 0, 255);
    doc.layers[0].cels[1] = cel;
    doc.tags = [{ name: 'idle', from: 0, to: 1, direction: 'pingpong', color: '#30d158' }];
    const back = parseSprite(stringifySprite(doc));
    expect(back.width).toBe(4); expect(back.height).toBe(3);
    expect(back.frames.map((f) => f.duration)).toEqual([90, 90]);
    expect(back.tags[0]).toMatchObject({ name: 'idle', from: 0, to: 1, direction: 'pingpong' });
    expect(back.layers[0].cels[0]).toBeNull();
    expect(Array.from(back.layers[0].cels[1])).toEqual(Array.from(cel));
  });

  it('switches to rgba encoding when there are more than 256 colours', () => {
    const doc = createSprite(20, 20);
    const cel = new Uint32Array(400); for (let i = 0; i < 400; i++) cel[i] = pack(i % 256, (i * 7) % 256, Math.floor(i / 256) * 50);
    doc.layers[0].cels[0] = cel;
    const json = JSON.parse(stringifySprite(doc));
    expect(json.encoding).toBe('rgba');
    expect(Array.from(parseSprite(json).layers[0].cels[0])).toEqual(Array.from(cel));
  });

  it('composites visible layers bottom to top and skips hidden ones', () => {
    const doc = createSprite(1, 1);
    doc.layers[0].cels[0] = Uint32Array.of(pack(255, 0, 0));
    doc.layers.push({ id: 'top', name: 'Top', visible: true, opacity: 1, locked: false, cels: [Uint32Array.of(pack(0, 255, 0))] });
    expect(toHex(compositeFrame(doc, 0)[0])).toBe('#00ff00ff');
    doc.layers[1].visible = false;
    expect(toHex(compositeFrame(doc, 0)[0])).toBe('#ff0000ff');
  });

  it('converts hex both ways', () => {
    expect(toHex(fromHex('#1a1c2c'))).toBe('#1a1c2cff');
    expect(toHex(fromHex('#11223380'))).toBe('#11223380');
  });

  it('slices an RGBA image into frames', () => {
    const W = 4, H = 2, data = new Uint8Array(W * H * 4);
    for (let i = 0; i < W * H; i++) data.set(i % W < 2 ? [255, 0, 0, 255] : [0, 0, 255, 255], i * 4);
    const doc = spriteFromRGBA(data, W, H, { frameWidth: 2, frameHeight: 2 });
    expect(doc.frames.length).toBe(2);
    expect(toHex(compositeFrame(doc, 1)[0])).toBe('#0000ffff');
  });
});

describe('format IDs after the cosprite rename', async () => {
  const fmt = await import('../shared/spritefmt.js');
  it('writes the cosprite IDs', () => {
    expect(fmt.SPRITE_FORMAT).toBe('cosprite/sprite@1');
    expect(fmt.SCENE_FORMAT).toBe('cosprite/scene@1');
    const out = JSON.parse(fmt.stringifySprite(fmt.parseSprite({ width: 2, height: 2 })));
    expect(out.format).toBe('cosprite/sprite@1');
  });
  it('still reads sprites saved under the old sprite-studio ID, and upgrades them on save', () => {
    const doc = fmt.parseSprite({ format: 'sprite-studio/sprite@1', width: 2, height: 1, palette: ['#00000000', '#ff0000'],
      layers: [{ id: 'l1', name: 'L' }], cels: { l1: [['0101']] } });
    expect(doc.width).toBe(2);
    expect(JSON.parse(fmt.stringifySprite(doc)).format).toBe('cosprite/sprite@1');
    expect(fmt.LEGACY_FORMATS).toContain('sprite-studio/sprite@1');
  });
});
