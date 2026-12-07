---
name: rig-animate
description: Use when animating a rigged cosprite vector character: clips such as walk, talk, wave, idle and reactions from the motion library or keyed by hand, lip sync from a line of dialogue, studio styles (limited TV, full, snappy, rubber hose, anime), layering, timing and spacing, and checking the motion with analyze, contact sheets and trails before rendering video.
---

# Animate a rigged vector character

Clips live in the `.vector.json` (`clips`) and are written with ops through
`{{RIG}} apply <doc> ops.json`. If the drawing has no rig yet, do `rig-build` first. Background
and the two animated characters we have made: the `vector-handbook` skill. Every op, motion
option, style, ease and analyze warning: `.claude/skills/vector-handbook/references/rig-ops.md`.

## 1. Start from the acting, not the tool

Before any op, write the beat in a sentence: who, what they want, the key poses, and the timing
in frames (24 fps: 12 frames is half a second). "He leans in on 'feel', hand turns out on 'how',
holds, then settles back" is a plan; "make him talk" is not. Pick the style from the project:

| style | when |
| --- | --- |
| `limited-tv` | dialogue-heavy TV cartoon look: body held, on twos, the face acts |
| `full` | cinematic shorts (our cine-bounce films): on ones, slow in and out, overlap |
| `snappy` | comedy timing: fast moves with overshoot into long holds |
| `rubber-hose` | bouncy, playful loops |
| `anime-limited` | on threes, sharp accents |

## 2. Build the clip in layers

1. **Main motion** from the library when one fits:
   `{ "op": "motion", "clip": "talk", "type": "talk", "text": "So tell me. How did that make you feel?" }`
   Motions: `idle`, `breathe`, `blink`, `talk`, `walk`, `wave`, `nod`, `headTurn`, `shrug`, `jump`,
   `take`, `point`. Use `mode: "new"` to start the clip fresh.
2. **Hand keys** for the performance the library can't guess, with `setKeys` on channels such as
   `bone:forearm_r.rotation`, `bone:spine.rotation`, `bone:root.x`, `param:head_turn`,
   `param:brows`, `switch:mouth.active`, `shape:mouth.smile`.
   - Key the **extremes** first, then **breakdowns** (the in-between that defines the arc: a head
     turn dips in the middle), then let curves do the rest. `inbetween` with `breakdown: { at,
     favor }` makes these for you.
   - Eases carry the style: `slowOut` into a pose, `snap` for TV pops, `overshoot` on arrivals,
     `anticipate` before a big move. Hold a pose by repeating its value on a later key.
   - **Overlap**: the parts down a chain arrive later: forearm 2 frames after the upper arm, hand 2
     after that (`overlap` op, or offset the keys). Springs handle hair and ears by themselves.
   - **Asymmetry**: never move both arms or both brows identically (analyze calls it twinning).
3. **Additive layers**: `{ "op": "motion", "clip": "talk", "type": "idle", "mode": "add",
   "amount": 0.6 }` for breathing under everything, then `blink` with `mode: "add"`. Blink on head
   turns and before big moves, not on a metronome.
4. **Style after the layers**: `{ "op": "style", "clip": "talk", "style": "limited-tv" }` re-times the
   whole clip together (holds, stepping, eases). It also **scales body channels** (limited-tv to about
   55%, anime-limited 75%, rubber-hose 135%) while face channels keep full strength. So: library
   motions and layers → `style` → then hand-key the acting accents you want at exact angles (a 35°
   gesture stays 35°; give those keys the style's eases and holds yourself, e.g. `snap` and a repeated
   value). Applying the style before the layers leaves the layers un-styled.
5. **Re-keying a channel**: `setKeys` replaces the keys but keeps any modifiers already on that track
   (a `sine` or `noise` from a library motion). Pass `"modifiers": []` to clear them.

Waves and points on characters with big heads or wide bodies: the default arm raise can cross the
face. Raise less (`height`), key `bone:upperarm_r.rotation` further out to the side, and check the
sheet for the hand covering the face.

Walks: the library walk is in place. To cross the frame, key `bone:root.x` at the stride speed
(about `0.8 × leg length` per half cycle) and check `foot-slide`. Loops: end on the first pose so
the seam is invisible.

## 3. Check it like an animator who cannot watch

1. `{{RIG}} analyze <doc> --clip <id>`: fix every `warn` (pops, twinning, loop seams, IK reach, foot
   slide). The reference page says what fixes each.
2. `{{RIG}} sheet <doc> .studio/tmp/<id>-sheet.png --clip <id> --every 2` and open it: are the key
   poses clear in silhouette? Do holds hold? Does the mouth change on the words?
3. `{{RIG}} trails <doc> .studio/tmp/<id>-trails.png --clip <id>`: hands, feet and head should travel
   on smooth arcs, not straight lines or zigzags.
4. `{{RIG}} onion <doc> .studio/tmp/<id>-onion.png --clip <id> --frame <n>` around anything that
   looks like it pops.
5. Fix with more ops (or `--dry` first), and check again.

## 4. Deliver

- `{{RIG}} render <doc> exports/<id>.mp4 --clip <id>` (or `.gif`; `--scale 0.5` for a quick preview;
  a folder path writes PNG frames). Open a frame or two of the render before you say it's done.
- The user can pick the clip in the editor's rig bar and scrub it. Tell them the clips, their
  lengths and style, and what to look at.
