import { describe, it, expect } from 'vitest';
import { sampleFilm, SAMPLE_FILM } from '../src/lib/firstOpen';

describe('sample clip player', () => {
  const sample = ['scenes/01-rooftop-duel.scene.json', SAMPLE_FILM, 'characters/ninja/ninja.sprite.json'];
  it('shows the sample clip until it is dismissed', () => {
    expect(sampleFilm(false, sample)).toBe(SAMPLE_FILM);
    expect(sampleFilm(true, sample)).toBeNull();
  });
  it('does nothing in projects without the clip', () => {
    expect(sampleFilm(false, ['characters/ninja/ninja.sprite.json'])).toBeNull();
  });
});
