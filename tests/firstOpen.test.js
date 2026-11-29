import { describe, it, expect } from 'vitest';
import { firstOpenVideo, SAMPLE_FILM } from '../src/lib/firstOpen';

describe('first-open video', () => {
  const sample = ['scenes/01-rooftop-duel.scene.json', SAMPLE_FILM, 'characters/ninja/ninja.sprite.json'];
  it('shows the sample film on a fresh launch', () => {
    expect(firstOpenVideo(null, sample)).toBe(SAMPLE_FILM);
  });
  it('keeps returning users on their last view', () => {
    expect(firstOpenVideo('scene', sample)).toBeNull();
    expect(firstOpenVideo('sprite', sample)).toBeNull();
  });
  it('does nothing in projects without the film', () => {
    expect(firstOpenVideo(null, ['scenes/01-rooftop-duel.scene.json'])).toBeNull();
  });
});
