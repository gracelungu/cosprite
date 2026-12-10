import React, { useEffect, useLayoutEffect, useState } from 'react';
import { set, toggleBottom } from '../store';
import { Logo } from './Icons';

/**
 * First-run tour: a spotlight walks through the real interface (opening the chat or the bottom
 * panel when a step needs it) with a short note on what each part is. Skippable at any point;
 * replay it from the project menu.
 */
interface Step { target?: string; title: string; body: string; before?: () => void; place?: 'right' | 'below' | 'above' | 'left' }

const STEPS: Step[] = [
  { title: 'Welcome to cosprite', body: 'Claude designs, draws, animates and files your game art. You review it here and make small changes. This tour takes about a minute.' },
  { target: '.project-chip', title: 'Your project', body: 'A project is a folder on your Mac. Pick a game engine (Godot, Unity, Unreal…) and assets are filed the way that engine expects. Claude works inside this folder.', place: 'below' },
  { target: '.tb-center', title: 'Draw, Vector, Image and Compose', body: 'Draw is the pixel editor. Vector is for smooth drawings and 2D rigs. Image shows pictures and AI-generated sprite sheets, ready to turn into sprites. Compose puts your sprites together in a scene.', place: 'below' },
  { target: '.topbar .btn.primary', title: 'Ask Claude', body: 'Opens the chat. You can also press ⌘K from anywhere.', place: 'below' },
  { target: '.composer', title: 'Tell Claude what to make', body: 'Describe a sprite, an animation or a tileset. Type / for skills, @ for files, paste or drop images for reference, and click an asset to point Claude at it (⇧-click adds more).', before: () => set({ agentOpen: true }), place: 'right' },
  { target: '.composer .composer-mode', title: 'Code or Image', body: 'Code: Claude draws the sprite itself, pixel by pixel. Image: Claude generates a sprite sheet with an image or video model (Codex, fal, OpenAI, Gemini…), then cosprite slices and pixelates it. The gear icon below sets the kind (sheet, video, turnaround), frames, pixel size, provider and keys.', before: () => set({ agentOpen: true }), place: 'right' },
  { target: '.prov-pick', title: 'Pick your agent', body: 'Claude Code by default. Pick Codex, Gemini, or OpenCode here if you’ve installed the CLI.', before: () => set({ agentOpen: true }), place: 'right' },
  { target: '.agent-top button[title="Skills & connectors"]', title: 'Skills & connectors', body: 'Skills teach Claude pixel-art techniques. Connectors (like ElevenLabs for sound) give it new abilities, and Claude can install new ones for you.', place: 'right' },
  { target: '.agent-top button[title="Chat history"]', title: 'History', body: 'Every chat in this project, including Claude Code sessions from your terminal. Open one to carry on where you left off.', place: 'right' },
  { target: '.toolbar', title: 'Touch-up tools', body: 'Pencil, eraser, fill, shapes and colours for small fixes. Every change Claude makes can be undone with ⌘Z.', place: 'above' },
  { target: '.zoomctl', title: 'Zoom', body: 'Drag to zoom in and out, click the percentage for 100%, or fit the canvas to the screen.', place: 'left' },
  { target: '.bottom', title: 'Timeline & assets', body: 'The timeline shows every frame of an animation. Assets lists everything in the project: sprites, scenes, images, sounds and video. Click a sound to play it, or anything else to preview it.', before: () => toggleBottom('assets', true), place: 'above' },
  { target: '.panel-toggles', title: 'Panels', body: 'Show or hide the chat, the bottom panel and Layers & Properties. Everything starts closed so the canvas gets the room.', place: 'below' },
  { title: 'You’re set', body: 'Ask Claude for your first sprite. You can replay this tour any time from the project menu.' },
];

export function startTour() { window.dispatchEvent(new Event('tour:start')); }

export default function Tour() {
  const [i, setI] = useState<number | null>(null);
  const [rect, setRect] = useState<DOMRect | null>(null);

  useEffect(() => {
    const start = () => setI(0);
    window.addEventListener('tour:start', start);
    let seen = true; try { seen = !!localStorage.getItem('tourDone'); } catch {}
    const t = seen ? 0 : window.setTimeout(start, 900);
    return () => { window.removeEventListener('tour:start', start); clearTimeout(t); };
  }, []);

  const finish = () => { setI(null); try { localStorage.setItem('tourDone', '1'); } catch {} };
  const go = async (n: number, dir = 1) => {
    // skip steps whose part of the UI isn't on screen (e.g. tools when nothing is open);
    // a step that opens a panel first gets a moment for it to render before we look
    let k = n;
    while (k >= 0 && k < STEPS.length) {
      const st = STEPS[k];
      if (st.before) { st.before(); await new Promise((r) => setTimeout(r, 120)); }
      if (!st.target) break;
      const el = document.querySelector(st.target);
      if (el && el.getBoundingClientRect().width) break;
      k += dir;
    }
    if (k < 0) k = 0;
    if (k >= STEPS.length) return finish();
    setI(k);
  };

  useLayoutEffect(() => {
    if (i == null) return;
    const s = STEPS[i];
    s.before?.();
    const measure = () => { const el = s.target ? document.querySelector(s.target) : null; setRect(el ? el.getBoundingClientRect() : null); };
    const t = setTimeout(measure, 280); measure();
    window.addEventListener('resize', measure);
    return () => { clearTimeout(t); window.removeEventListener('resize', measure); };
  }, [i]);

  useEffect(() => {
    if (i == null) return;
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(); }
      else if (e.key === 'ArrowRight' || e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); go(i + 1); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); e.stopPropagation(); go(i - 1, -1); }
    };
    window.addEventListener('keydown', k, true);
    return () => window.removeEventListener('keydown', k, true);
  }, [i]);

  if (i == null) return null;
  const s = STEPS[i];
  const last = i === STEPS.length - 1;
  const pad = 6, W = 300, H = 170, vw = window.innerWidth, vh = window.innerHeight;
  let pos: React.CSSProperties = { left: vw / 2 - 180, top: vh / 2 - 110, width: 360 };
  if (s.target && rect) {
    const order = [s.place || 'below', 'below', 'right', 'above', 'left'];
    const fits = { below: rect.bottom + 14 + H < vh, above: rect.top - 14 - H > 0, right: rect.right + 14 + W < vw, left: rect.left - 14 - W > 0 } as Record<string, boolean>;
    const p = order.find((o) => fits[o]) || 'below';
    const cx = Math.max(12, Math.min(vw - W - 12, rect.left + rect.width / 2 - W / 2));
    const cy = Math.max(12, Math.min(vh - H - 12, rect.top + rect.height / 2 - H / 2));
    pos = p === 'below' ? { left: cx, top: rect.bottom + 14, width: W } : p === 'above' ? { left: cx, top: rect.top - 14, width: W, transform: 'translateY(-100%)' }
      : p === 'right' ? { left: rect.right + 14, top: cy, width: W } : { left: rect.left - 14 - W, top: cy, width: W };
  }
  const steps = STEPS.filter((x) => x.target).length;
  const n = STEPS.slice(0, i + 1).filter((x) => x.target).length;

  return (
    <div className="tour" role="dialog" aria-label="Tour">
      {s.target && rect
        ? <div className="tour-spot" style={{ left: rect.left - pad, top: rect.top - pad, width: rect.width + pad * 2, height: rect.height + pad * 2 }} />
        : <div className="tour-dim" />}
      <div className={'tour-card ' + (s.target ? '' : 'center')} style={pos}>
        {!s.target && <div className="tour-logo"><Logo size={32} /></div>}
        <div className="tour-t">{s.title}</div>
        <div className="tour-b">{s.body}</div>
        <div className="tour-f">
          {s.target && <span className="faint">{n} of {steps}</span>}
          <span className="spacer" />
          {!last && <button className="btn ghost small" onClick={finish}>{i === 0 ? 'Skip' : 'Skip tour'}</button>}
          {i > 0 && !last && <button className="btn small" onClick={() => go(i - 1, -1)}>Back</button>}
          <button className="btn primary small" onClick={() => (last ? finish() : go(i + 1))} autoFocus>{i === 0 ? 'Show me around' : last ? 'Start creating' : 'Next'}</button>
        </div>
      </div>
    </div>
  );
}
