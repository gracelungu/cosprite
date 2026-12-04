import { describe, it, expect } from 'vitest';
import { PALETTES, colorGrid, rgbHex, hslHex, hsvToRgb, rgbToHsv } from '../src/lib/palettes';

const HEX = /^#[0-9a-f]{6}$/;

describe('palette data', () => {
  it('gives every palette the size its name promises, with no repeated colours', () => {
    const sizes = { 'Sweetie 16': 16, 'PICO-8': 16, 'Endesga 32': 32, 'Game Boy': 4, Apple: 16, 'Grayscale 8': 8 };
    for (const [name, size] of Object.entries(sizes)) {
      const colours = PALETTES[name];
      expect(colours, name).toHaveLength(size);
      expect(new Set(colours).size, name).toBe(size);
      for (const hex of colours) expect(hex, name).toMatch(HEX);
    }
  });
});

describe('rgbHex', () => {
  it('pads, rounds and clamps', () => {
    expect(rgbHex(0, 0, 0)).toBe('#000000');
    expect(rgbHex(255, 236, 39)).toBe('#ffec27');
    expect(rgbHex(12.4, 12.6, 9)).toBe('#0c0d09');
    expect(rgbHex(-4, 300, 128)).toBe('#00ff80');
  });
});

describe('hslHex', () => {
  it('hits the primaries at full saturation', () => {
    expect(hslHex(0, 1, 0.5)).toBe('#ff0000');
    expect(hslHex(120, 1, 0.5)).toBe('#00ff00');
    expect(hslHex(240, 1, 0.5)).toBe('#0000ff');
  });
  it('gives white and black at the ends of lightness', () => {
    expect(hslHex(200, 0.5, 1)).toBe('#ffffff');
    expect(hslHex(200, 0.5, 0)).toBe('#000000');
  });
});

describe('hsvToRgb and rgbToHsv', () => {
  it('converts the primaries both ways', () => {
    expect(hsvToRgb(0, 1, 1)).toEqual([255, 0, 0]);
    expect(hsvToRgb(120, 1, 1)).toEqual([0, 255, 0]);
    expect(hsvToRgb(240, 1, 1)).toEqual([0, 0, 255]);
    expect(rgbToHsv(255, 0, 0)).toEqual([0, 1, 1]);
    expect(rgbToHsv(0, 0, 255)).toEqual([240, 1, 1]);
  });
  it('reads grey as no hue and no saturation', () => {
    expect(rgbToHsv(128, 128, 128)).toEqual([0, 0, 128 / 255]);
  });
  it('round-trips every colour of every palette', () => {
    for (const [name, colours] of Object.entries(PALETTES)) {
      for (const hex of colours) {
        const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
        expect(hsvToRgb(...rgbToHsv(r, g, b)), `${name} ${hex}`).toEqual([r, g, b]);
      }
    }
  });
});

describe('colorGrid', () => {
  it('is one grey row followed by nine hue rows of twelve', () => {
    const grid = colorGrid();
    expect(grid).toHaveLength(10);
    for (const row of grid) expect(row).toHaveLength(12);
    for (const row of grid) for (const hex of row) expect(hex).toMatch(HEX);
  });
  it('runs the grey row from white to black', () => {
    expect(colorGrid()[0][0]).toBe('#ffffff');
    expect(colorGrid()[0][11]).toBe('#000000');
  });
});
