/** The 16:9 film the sample project was cut from. A fresh launch shows it first. */
export const SAMPLE_FILM = 'video/neon-rooftop-16x9.mp4';

/**
 * Which video (if any) to show when the app opens. Only a first launch (no saved view yet) in a
 * project that has the sample film gets it; returning users go straight back to their last view.
 */
export function firstOpenVideo(savedView: string | null, paths: string[]): string | null {
  if (savedView != null) return null;
  return paths.includes(SAMPLE_FILM) ? SAMPLE_FILM : null;
}
