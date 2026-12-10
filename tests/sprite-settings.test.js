import { describe, it, expect } from 'vitest';
import { spriteSettingsContext, setSpriteSettings, spriteSettingsLabel, useSpriteSettings } from '../src/spriteSettings.ts';

describe('sprite settings in the chat', () => {
  it('sends nothing while switched off', () => {
    setSpriteSettings({ on: false });
    expect(spriteSettingsContext()).toBe('');
  });
  it('turns the settings into gen flags for the agent', () => {
    setSpriteSettings({ on: true, mode: 'sheet', frames: 6, frameSize: 48, colors: 16, fps: 10, style: 'dark outline', provider: 'fal', keepBg: true });
    const ctx = spriteSettingsContext();
    expect(ctx).toContain('`gen sheet`');
    expect(ctx).toContain('--frames 6 --frame-size 48 --colors 16 --fps 10 --style "dark outline" --provider fal');
    expect(spriteSettingsLabel(useSpriteSettings.getState())).toBe('Sprite sheet · 6 frames · 48px');
  });
  it('lets the agent pick the kind in auto mode', () => {
    setSpriteSettings({ on: true, mode: 'auto', style: '', provider: '', keepBg: false });
    expect(spriteSettingsContext()).toContain('pick the generation type');
  });
  it('a Codex chat draws with image_gen on a strictly transparent background, then slices', () => {
    setSpriteSettings({ on: true, mode: 'sheet', frames: 8, frameSize: 64, colors: 32, fps: 8, style: '', provider: '' });
    const ctx = spriteSettingsContext('codex');
    expect(ctx).toContain('image_gen');
    expect(ctx).toContain('STRICTLY transparent background');
    expect(ctx).toContain('sprite slice <sheet.png> <out.sprite.json> --frame-size 64 --colors 32 --fps 8');
    expect(ctx).not.toContain('--keep-bg');
  });
});
