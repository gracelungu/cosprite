// Prompt templates for sprite generation, ported from Sprite Studio and tuned for pixel art.

export const SPRITE_SHEET_RULES = `You are an expert technical artist who makes sprite sheets for video games.
Generate one clean, professional sprite sheet for the request below.

1. Layout: one image holding a grid of frames, {LAYOUT}. Each frame has enough empty space that
   the subject never crosses into a neighbouring cell.
2. Content: the frames are one continuous animation (walk, idle, attack, jump…). The subject keeps
   the same size, volume and perspective in every frame, centred in its own cell, standing on the
   same baseline.
3. Background: fully transparent (alpha 0) everywhere outside the subject, saved as a PNG with an alpha channel. Only if transparency is impossible, use solid pure white (#FFFFFF) and nothing else. No text, numbers, labels, grid lines,
   borders, separators, shadows on the ground or watermarks.
4. Coherence: this is for animation, so the motion is fluid and the last frame leads back into the
   first. Never draw unrelated icons or a single big illustration.
5. Reference images, when given, are the absolute truth for the character's design, proportions,
   colours and style. Apply the requested action to exactly that character.
6. Style: {STYLE}.`;

export const TRANSPARENT_IMAGE = `Output a PNG with a fully transparent background (alpha 0) around the subject: no backdrop,
floor, ground shadow, frame or scenery. Only if transparency is impossible, use solid pure white
(#FFFFFF) and nothing else.`;

export const ENHANCED_RULES = `
7. Fixed style language: one consistent line weight, shading and palette in every frame.
8. Constant resolution and proportions in every frame, to avoid drift.
9. Intentional deltas: only the body parts the action needs move. Face, clothing, props and
   accessories stay identical from frame to frame.
10. Clean loop: start clearly, go through the main action, return to the starting pose.`;

export const BASE_FRAME_RULES = `You are an expert technical artist.
Generate ONE full-body character or object, centred, on a transparent background (alpha 0; only if transparency
is impossible, solid pure white #FFFFFF), with no text, grid or ground shadow. It will be the first frame of an animation, so use a clear, neutral
pose with the whole silhouette visible and generous empty space around it. Style: {STYLE}.`;

export const TURNAROUND_RULES = `You are an expert technical artist making a character turnaround sheet for a game.
Output ONE image containing exactly these views of the same character, side by side in one row,
in this order: {VIEWS}. Every view is full-body, the same scale, standing on the same baseline,
with clear space between views. Transparent background (alpha 0; only if transparency is impossible, solid pure white
#FFFFFF). No labels, arrows, text, panels or
scenery. If a reference image is given, keep its design, colours and costume exactly. Style: {STYLE}.`;

export const FRAME_EDIT_RULES = `You are an expert technical artist making a minimal edit to ONE animation frame.
Output exactly one image with the same framing, pose, camera angle, proportions, silhouette and
colours as the input, changing only what the request asks. The output background is
transparent (alpha 0); only if transparency is impossible, solid pure white #FFFFFF.
Do not turn it into a sprite sheet or collage. Do not add text, borders, shadows or scenery.
A small request gets a small edit. Style: {STYLE}.`;

export const VIDEO_MOTION = (motion) =>
  `Smooth game animation of the character: ${motion}. The camera is locked off and never moves, pans or zooms. The character stays in place in the centre of the frame, full body visible at all times, on a plain pure white background. No scene, no props appearing, no cuts.`;

export const DEFAULT_STYLE = 'clean pixel art with crisp hard edges, flat colours, a limited palette and a dark 1px outline';

/** Grid shape for a frame count: as square as possible, wider than tall. */
export function gridFor(count) {
  const n = Math.max(1, Math.min(36, count | 0 || 8));
  const cols = Math.ceil(Math.sqrt(n));
  return { cols, rows: Math.ceil(n / cols) };
}

export function sheetSystem({ cols, rows, count, style, enhance }) {
  const n = count || cols * rows;
  const layout = `exactly ${cols} columns × ${rows} rows${n < cols * rows ? `, with the first ${n} cells filled in reading order and the rest left empty and transparent` : ` (${n} frames)`}`;
  return SPRITE_SHEET_RULES.replace('{LAYOUT}', layout).replace('{STYLE}', style || DEFAULT_STYLE) + (enhance === false ? '' : ENHANCED_RULES);
}

export const baseFrameSystem = (style) => BASE_FRAME_RULES.replace('{STYLE}', style || DEFAULT_STYLE);
export const turnaroundSystem = (views, style) => TURNAROUND_RULES.replace('{VIEWS}', views.join(', ')).replace('{STYLE}', style || DEFAULT_STYLE);
export const frameEditSystem = (style) => FRAME_EDIT_RULES.replace('{STYLE}', style || 'match the input exactly');

/** Aspect ratio that best fits a cols × rows grid of square cells. */
export function aspectFor(cols, rows) {
  const r = cols / rows;
  const options = [['21:9', 21 / 9], ['16:9', 16 / 9], ['3:2', 1.5], ['4:3', 4 / 3], ['1:1', 1], ['3:4', 0.75], ['2:3', 2 / 3], ['9:16', 9 / 16]];
  return options.reduce((a, b) => (Math.abs(Math.log(b[1] / r)) < Math.abs(Math.log(a[1] / r)) ? b : a))[0];
}
