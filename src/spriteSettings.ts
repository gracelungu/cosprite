// Sprite settings: what kind of generation the agent runs when you ask for a sprite in the chat.
// Picked with the "Sprite settings" button in the composer, kept in localStorage, and sent with each
// message as a short [Sprite settings: …] line while switched on.
import { create } from 'zustand';

export type GenMode = 'auto' | 'sheet' | 'animate' | 'turnaround' | 'image';
export interface SpriteSettings {
  on: boolean; mode: GenMode; frames: number; frameSize: number; colors: number; fps: number; seconds: number;
  views: string; style: string; keepBg: boolean; provider: string; videoProvider: string; model: string;
}
const SETTINGS_KEY = 'spriteSettings';
const DEFAULT_SETTINGS: SpriteSettings = { on: false, mode: 'auto', frames: 8, frameSize: 64, colors: 32, fps: 8, seconds: 4, views: 'front, side, back', style: '', keepBg: false, provider: '', videoProvider: '', model: '' };
export const useSpriteSettings = create<SpriteSettings>(() => {
  try { return { ...DEFAULT_SETTINGS, ...JSON.parse(globalThis.localStorage?.getItem(SETTINGS_KEY) || '{}') }; } catch { return DEFAULT_SETTINGS; }
});
useSpriteSettings.subscribe((s) => { try { globalThis.localStorage?.setItem(SETTINGS_KEY, JSON.stringify(s)); } catch {} });
export const setSpriteSettings = (p: Partial<SpriteSettings>) => useSpriteSettings.setState(p);

export const MODES: { id: GenMode; label: string; short: string; hint: string }[] = [
  { id: 'auto', label: 'Let Claude pick', short: 'Auto', hint: 'Claude chooses a sheet, a video animation, a turnaround or an image from what you ask for.' },
  { id: 'sheet', label: 'Sprite sheet', short: 'Sheet', hint: 'One image model call draws every frame on a sheet; cosprite slices, aligns and pixelates it.' },
  { id: 'animate', label: 'Animate (video)', short: 'Video', hint: 'Pro mode: a start frame is animated by a video model, then frames are pulled out. Smoother, slower, pricier.' },
  { id: 'turnaround', label: 'Turnaround', short: 'Turnaround', hint: 'Character builder: front, side and back views as one frame each, tagged by view.' },
  { id: 'image', label: 'Image', short: 'Image', hint: 'A plain image into generated/: concept art, a reference or a start frame.' },
];
export const modeLabel = (m: GenMode) => MODES.find((x) => x.id === m)?.label || m;

/** Short label for the composer chip, e.g. "Sprite sheet · 8 frames · 64px". */
export function spriteSettingsLabel(s: SpriteSettings = useSpriteSettings.getState()) {
  const bits = [s.mode === 'auto' ? 'Sprite' : modeLabel(s.mode)];
  if (s.mode === 'auto' || s.mode === 'sheet' || s.mode === 'animate') bits.push(`${s.frames} frames`);
  if (s.mode !== 'image') bits.push(s.frameSize ? `${s.frameSize}px` : 'full size');
  return bits.join(' · ');
}

/** The settings as prompt text for the agent, or '' when they are switched off. */
export function spriteSettingsContext(agent = ''): string {
  const s = useSpriteSettings.getState();
  if (!s.on) return '';
  const flags: string[] = [];
  const add = (f: string, v: string | number | boolean | undefined) => { if (v === true) flags.push(f); else if (v !== undefined && v !== '' && v !== false) flags.push(`${f} ${typeof v === 'string' && /\s/.test(v) ? JSON.stringify(v) : v}`); };
  if (s.mode === 'auto' || s.mode === 'sheet' || s.mode === 'animate') add('--frames', s.frames);
  if (s.mode === 'animate') add('--seconds', s.seconds);
  if (s.mode === 'turnaround') add('--views', s.views.split(',').map((v) => v.trim()).filter(Boolean).join(','));
  if (s.mode !== 'image') { add('--frame-size', s.frameSize); add('--colors', s.colors); add('--fps', s.fps); }
  add('--style', s.style.trim());
  add('--provider', s.provider); add('--model', s.model.trim());
  if (s.mode === 'animate' || s.mode === 'auto') add('--video-provider', s.videoProvider);
  const kind = s.mode === 'auto' ? 'pick the generation type that fits the request' : `use \`gen ${s.mode}\``;
  if (agent === 'codex') {
    // Codex runs sandboxed: a nested `codex exec` (and network calls) fail there, so it draws with its own image tool.
    const slice = flags.filter((f) => /^--(frame-size|colors|fps|keep-bg)\b/.test(f)).join(' ');
    return `[Sprite settings: if this message asks for a sprite to be generated, draw the whole sheet in ONE call of your built-in image_gen tool (${s.frames} frames in a row, same character, STRICTLY transparent background: alpha 0 around the character, no floor, shadow or scenery${s.style.trim() ? ', style: ' + s.style.trim() : ''}), copy it into generated/, then run \`sprite slice <sheet.png> <out.sprite.json>${slice ? ' ' + slice : ''}\`. Do not run \`sprite gen\`: inside your sandbox it cannot start Codex or reach the network. See the cosprite-imagegen skill.]`;
  }
  return `[Sprite settings: if this message asks for something to be generated, ${kind} with ${flags.join(' ') || 'the defaults'}. One generation per request; see the ai-sprite-sheet skill.]`;
}
