# Vector mode and the 2D rig and animation system

Status: design, with the first slices built on branch `vector-rig` (see "What is built" at the end).

## The short version

cosprite gets a second kind of drawing next to the pixel sprite: a **vector document**
(`*.vector.json`). The editor gets a **Pixel | Vector** switch in Draw. Vector mode has the tools
you would expect from a vector editor (shapes, pen, node editing, fills, strokes, gradients,
groups as layers, transforms, booleans and live boolean groups, SVG in and out) and the same
cooperative loop as pixels: the agent writes the file, the editor shows it live, you fix details,
everything is undoable.

The same document can carry a **rig** and **clips**. The rig and animation core is a headless
JavaScript library (`shared/vector`, `shared/rig`) that runs the same in the browser, in Node and
from a CLI, so a model can build, rig, animate, tune and render a character without a GUI. The
editor is a viewer and fine-tuning surface on top of it, not the only way in.

Design principle: **everything is data a model can write**. Paths are SVG path strings, blend
shapes are the same path with points moved, poses are numbers on bones, motion is keys on named
channels, and every higher level tool (auto rig, motion library, style presets, in-betweening,
physics, tuning) is a function that writes those same keys. Nothing a tool produces is opaque.

## What we learned from the existing app

- cosprite is a Vite + React + zustand front end over a small Express server that serves a project
  folder, watches it, and runs agent CLIs (Claude Code, Codex, Gemini) inside it.
- AI generation works by **files, not by an in-app model call**: the agent writes
  `*.sprite.json` in the project, the watcher pushes the change to the editor, and the open
  document reloads as an undoable edit. Skills seeded into `<project>/.claude/skills`
  (`pixel-sprite`, `animation-cycle`, `tileset`, `sprite-from-reference`) and an agent guide
  (`.studio/agent-guide.md`) teach the agent the format and the `bin/sprite.mjs` CLI it uses to
  validate and render its work so it can look at it.
- File formats live in `shared/` as plain ESM JavaScript so the browser, server and CLI share one
  implementation.

Vector and rig follow exactly the same pattern: a shared format and library, a CLI for agents,
seeded skills, and an editor view.

## How studios rig, and what we take from each

| Tool | Idea we borrow |
| --- | --- |
| Toon Boom Harmony (cut-out TV production) | Drawing substitution (mouth, eye, hand swaps), master controllers that drive many parts from one slider, pegs as pure transform nodes, deformation chains |
| Spine / DragonBones | Bones with local setup pose; IK, transform and physics constraints; skins; JSON as the source of truth |
| Live2D Cubism | Parameters with keyforms: one number (head angle X) blends several deformations; physics groups driven by parameters |
| Moho | Smart bones (a bone's angle drives shape actions), switch layers, bone dynamics |
| Rive | Bones + meshes + constraints, joystick controls blending clips, a runtime-first file |
| Blender | Actions, NLA layers, F-curves with modifiers (noise, cycles, stepped), drivers, graph editor |

## 1. The vector document (`cosprite/vector@1`)

```jsonc
{
  "format": "cosprite/vector@1",
  "width": 1080, "height": 1080,          // artboard in document units (px)
  "background": "#f3efe6",                 // or null for transparent
  "fps": 24,
  "nodes": [ /* top-level nodes = layers, bottom to top */ ],
  "rig": { /* optional, section 3 */ },
  "clips": [ /* optional, section 4 */ ],
  "meta": {}
}
```

### Nodes

Every node has `id`, `type`, optional `name`, `visible`, `locked`, `opacity`, `blend`,
`transform`, and paint where it applies.

| type | fields | notes |
| --- | --- | --- |
| `group` | `children` | a layer is a top-level group |
| `path` | `d`, `fillRule` | `d` is an SVG path string. Any SVG commands are accepted; the editor normalises to absolute `M L C Z` when it edits points |
| `rect` | `x y w h rx` | live shape, convertible to path |
| `ellipse` | `cx cy rx ry` | live shape |
| `star` | `cx cy r1 r2 points` | polygon when `r1 == r2` |
| `boolean` | `op`, `children` | live boolean group: `union`, `subtract`, `intersect`, `exclude`. Children stay editable; the result is computed on render |
| `switch` | `children`, `active` | drawing substitution: shows one child (by id or name). Mouth and eye charts, hand poses, frame-by-frame drawings |
| `image` | `href x y w h` | reference images, tracing sources |

`transform` is `{ x, y, rotation, scaleX, scaleY, skewX, ox, oy }`; `(ox, oy)` is the pivot in
the node's own coordinates. Paint:

```jsonc
"fill":   { "type": "solid", "color": "#e0b07a" }
"fill":   { "type": "linear", "x1": 0, "y1": 0, "x2": 0, "y2": 100, "stops": [[0, "#fff"], [1, "#000"]] }
"fill":   { "type": "radial", "cx": 50, "cy": 50, "r": 50, "fx": 40, "fy": 40, "stops": [...] }
"stroke": { "paint": { "type": "solid", "color": "#1b1b1b" }, "width": 6, "cap": "round", "join": "round", "dash": [] }
```

Gradient coordinates are in the node's local space (SVG `userSpaceOnUse`), so they move with the
shape. A string is accepted as shorthand for a solid paint (`"fill": "#e0b07a"`).

Why `d` strings: models write SVG path data fluently, it is compact in diffs, and the same string
round-trips to SVG files. Point indices for skin weights and blend shapes are counted on the
normalised path (every anchor of every contour, in order).

### Editor tools (matching the pixel side)

Select and transform (move, scale, rotate with handles, flip), direct select (anchors and
handles, convert corner/smooth, add and delete points, join and break), pen (click for corners,
drag for curves, close on the first point), pencil (freehand with curve fitting), rectangle,
ellipse, star/polygon, line, eyedropper, hand and zoom. Fill and stroke panel with solid, linear
and radial gradients. Layers panel as a tree (groups, reorder, show/hide, lock, rename). Boolean
operations: apply (destructive, makes a path) or make a live boolean group. Group, ungroup,
duplicate, arrange, align, copy and paste, undo. Import and export SVG, export PNG.

### AI: generating and tracing

- **Generate**: the `vector-art` skill teaches the format and a check loop
  (`vector info`, `vector render`, look at the PNG). The agent writes `*.vector.json` directly, or
  writes SVG and converts it with `vector from-svg`.
- **Trace**: `vector trace <image> <out.vector.json> --colors N` quantises the image, traces each
  colour region with stacking so there are no gaps, and fits smooth Bézier curves. It runs in the
  editor too (Trace image). The `vector-trace` skill tells the agent to trace, then clean up:
  merge shapes, name and group parts so they can be rigged.

## 2. The library

```
shared/vector/   model.js  geom.js  svg.js  boolean.js  trace.js
shared/rig/      math.js  skeleton.js  ik.js  constraints.js  curves.js  clips.js
                 physics.js  deform.js  params.js  pose.js  motion/  analyze.js  render.js  api.js
bin/vector.mjs   bin/rig.mjs
```

Plain ESM, no DOM, deterministic. Booleans and curve fitting use paper.js (MIT, headless);
PNG rendering in Node uses resvg; MP4 uses ffmpeg when present, GIF uses gifenc.

## 3. The rig

```jsonc
"rig": {
  "bones": [
    { "id": "hips", "parent": null, "x": 540, "y": 620, "rotation": -90, "length": 120 },
    { "id": "chest", "parent": "hips", "x": 120, "y": 0, "rotation": 0, "length": 140 }
  ],
  "roles": { "root": "root", "hips": "hips", "spine": ["chest"], "head": "head",
             "arm_l": ["upperarm_l", "forearm_l", "hand_l"], "leg_l": ["thigh_l", "shin_l", "foot_l"] },
  "ik":   [ { "id": "leg_l", "bones": ["thigh_l", "shin_l"], "target": "foot_ctrl_l", "bend": 1, "mix": 1 } ],
  "constraints": [ { "type": "aim", "bone": "eye_l", "target": "look_ctrl", "mix": 1 },
                   { "type": "limit", "bone": "head", "min": -35, "max": 35 } ],
  "springs": [ { "id": "hair", "bones": ["hair1", "hair2", "hair3"], "stiffness": 120, "damping": 9, "gravity": 0 } ],
  "params": [ { "id": "head_turn", "min": -1, "max": 1, "default": 0,
                "drive": [ { "target": "bone:head.x", "map": [[-1, -14], [0, 0], [1, 14]] },
                           { "target": "switch:eyes.active", "map": [[-1, "left"], [0, "front"], [1, "right"]] },
                           { "target": "shape:nose.turn_r", "map": [[0, 0], [1, 1]] } ] } ]
}
```

- **Bones.** Local setup pose `x y rotation scaleX scaleY` relative to the parent, plus `length`.
  World transforms are 2D affine matrices composed parent to child (FK). Control bones
  (`"control": true`) carry no art and act as IK targets, look-at targets and handles.
- **Binding art.** Any node can follow a bone rigidly (`"bone": "head"`), or be skinned
  (`"skin": { "bones": [...], "weights": [[...], ...] }`, one weight row per anchor). Art is drawn
  in place at the setup pose; the posed transform is `boneWorld(pose) × boneWorld(setup)⁻¹`.
  Handles follow their anchor's blended matrix, so curves bend smoothly (this is our mesh
  deformation; a lattice/warp deformer comes later).
- **Weights.** `autoWeights` gives each anchor weights from its distance to bone segments with a
  smooth falloff, then normalises and smooths along the path. Weight painting in the editor edits
  the same numbers.
- **IK.** Two-bone analytic IK with a bend direction (limbs), FABRIK for longer chains (tails,
  tentacles), each with a `mix` so FK and IK blend and switch.
- **Constraints.** `aim` (look-at), `limit` (rotation range), `copy` (copy rotation/position with
  mix and offset), `transform` (map one bone's channel to another's). Applied after FK and IK, in
  list order.
- **Blend shapes.** `"shapes": { "smile": "<d with the same structure>" }` on a path. A weight
  channel blends point-wise. Models can write a shape by copying the path and moving points.
- **Swaps.** `switch` nodes with an animatable `active` (stepped).
- **Parameters and drivers (the control rig).** A parameter is one number with a range. Each
  `drive` entry maps it, piecewise linearly (or stepped for swaps), onto any channel. Several
  parameters add up on the same channel. This is how one `mouth_open`, `head_turn` or `smile`
  control moves many parts at once, like Harmony master controllers or Live2D parameters.
- **Physics.** Spring chains give overlap and follow-through: each bone's rotation is a damped
  angular spring chasing its animated target, driven by its parent's motion, gravity and a wind
  term. Simulated at a fixed step from the start of the clip, so the same frame always renders
  the same way.

## 4. Animation

```jsonc
"clips": [ {
  "id": "wave", "length": 48, "loop": true,
  "tracks": [
    { "target": "bone:upperarm_r.rotation",
      "keys": [ { "f": 0, "v": 0, "ease": "inOut" }, { "f": 12, "v": -110, "ease": [0.2, 0, 0.1, 1.2] }, { "f": 48, "v": 0 } ],
      "modifiers": [ { "type": "noise", "amp": 2, "freq": 0.5, "seed": 3 } ] },
    { "target": "switch:mouth.active", "keys": [ { "f": 0, "v": "smile" }, { "f": 30, "v": "o" } ] },
    { "target": "param:head_turn", "keys": [ { "f": 0, "v": 0 }, { "f": 20, "v": 1, "ease": "snap" } ] }
  ],
  "step": 2
} ]
```

- **Channels**: `bone:<id>.<rotation|x|y|scaleX|scaleY>` (offsets from the setup pose),
  `param:<id>`, `shape:<node>.<shape>`, `switch:<node>.active`, `node:<id>.<opacity|visible|x|y|rotation|scaleX|scaleY>`,
  `ik:<id>.mix`, `ik:<id>.bend`.
- **Keys and curves**: time in frames (fractional allowed). Interpolation per segment: `auto`
  (smooth, clamped so it never overshoots between keys, like Blender's auto-clamped),
  `bezier` with an ease (named or `[x1, y1, x2, y2]`; y outside 0..1 overshoots), `linear`, `step`.
  Named eases: `linear in out inOut snap anticipate overshoot`.
- **Modifiers** (Blender F-curve modifiers): `noise`, `cycle`, `stepped` (on twos and threes),
  `delay`, `scale`.
- **Layers.** A clip can be played alone or as a stack: `[{ clip, weight, mode: "override" | "add", mask: [bones] }]`,
  so a walk, an additive breathing layer and a talking face layer play together.
- **Clip-level `step`** holds every N frames (limited animation), applied after evaluation so
  physics and curves are still computed smoothly underneath.

### Higher-level tools (all write ordinary keys)

- **In-betweens**: `inbetween(poseA, poseB, { frames, spacing, favor, arc })` makes breakdowns
  with spacing charts (slow in, slow out, favouring), and arcs for translated controls.
- **Motion library** (works on any rig that fills `roles`): `walk`, `run`, `idle`, `breathe`,
  `blink`, `talk` (mouth swaps from text or phoneme timings), `headTurn`, `nod`, `wave`, `point`,
  `shrug`, `jump`, `take`.
- **Overlap and follow-through without physics**: `overlap(chain, { delay, decay })` offsets a
  chain's keys down the hierarchy; `settle(track, { overshoot, frames })` adds a damped settle
  after a stop.
- **Style presets** shape timing and spacing, not just speed:
  - `limited-tv` (the look of shows like Rick and Morty): body mostly held, animation on twos,
    poses that pop with 2 to 3 frame transitions, a held head and blinking, mouth swaps carry the
    performance, small head tilts and eyebrow accents, occasional jittery "take" accents.
  - `full`: on ones, slow in and slow out, overlap and follow-through, arcs.
  - `snappy`: fast transitions with overshoot and long holds (modern TV cartoon timing).
  - `rubber-hose`: bendy limbs, continuous bounce on the beat, loose follow-through.
  - `anime-limited`: on threes, held poses, sharp accents, smear-friendly.

## 5. Tuning and evaluation (for an AI that cannot watch)

`rig analyze <doc> --clip walk` returns numbers and warnings, and `rig sheet` and `rig trails`
render pictures the agent can open:

- **Timing**: drawings per second (unique poses), hold ratio, key spacing chart per channel.
- **Smoothness**: peak angular speed and jerk per bone, pops (single-frame jumps).
- **Contacts**: foot slide while planted, ground penetration.
- **Twinning**: left and right limbs moving in mirror sync (a classic stiffness flaw).
- **Loop seam**: pose and velocity difference between the last and first frame.
- **Rig health**: IK targets out of reach, joint limits hit, weights that do not sum to one,
  blend shapes whose structure does not match their path.
- **Pictures**: contact sheet, onion-skin overlay and motion trails of hands, feet and head.

## 6. The API a model drives

Three layers, all on the same data:

1. **Files**: write `*.vector.json` by hand (art, rig, clips).
2. **Library** (Node or browser): `import * as rig from 'cosprite/shared/rig/api.js'`.
3. **CLI with JSON op lists** (best for agents: validated, atomic, explains errors):

```sh
node bin/rig.mjs apply character.vector.json ops.json      # run a list of edits atomically
node bin/rig.mjs info character.vector.json                # bones, roles, params, clips, warnings
node bin/rig.mjs render character.vector.json out.mp4 --clip walk [--scale 0.5] [--frames 0-48]
node bin/rig.mjs sheet character.vector.json sheet.png --clip walk --every 2
node bin/rig.mjs analyze character.vector.json --clip walk  # JSON report
```

Ops include `addBone`, `autoRig` (biped from landmarks), `bind`, `autoWeights`, `addIK`,
`addConstraint`, `addSpring`, `addParam`, `addShape`, `addClip`, `setKey`, `motion` (apply a
library motion with a style), `inbetween`, `overlap`, `settle`, `bake`.

## 7. Phases

1. **Foundations (this branch).** Vector format, SVG import and export, booleans, tracing;
   vector editor with the core tools; rig core (bones, FK, two-bone IK and FABRIK, aim and limit,
   rigid and skinned binding, auto weights, blend shapes, swaps, params and drivers, springs);
   clips with curves, modifiers, layers and stepping; a first motion library with style presets;
   analyze; render to PNG, GIF and MP4; CLI; skills; a rigged demo character.
2. **Editor for rigging.** Bone tool, pose mode, weight painting, IK handles, parameter sliders,
   keyframe timeline with a graph editor, onion skin and motion trails in the editor.
3. **Deformers and depth.** Lattice/warp deformers, bend deformers along a chain, turnarounds
   (front, 3/4, side as switch sets driven by one `turn` parameter), z-order swaps per pose.
4. **Library depth.** More motions, lip sync from audio, a pose library per character, studio
   style packs as editable JSON, retargeting clips between rigs through roles.
5. **Scenes and film.** Vector characters in scenes with cameras, an export path to the
   Playable film timeline, game engine runtimes (Godot, Unity) through baked transforms or Spine
   compatible JSON.

## Open questions for Grace

- Should vector documents get their own top-level Draw entry (Pixel | Vector), or should the
  switch convert the open sprite? The first build uses a switch that opens or creates a vector
  document; pixels and vectors stay separate files.
- Which style matters first for your films: the limited TV look, or full animation for the
  cine-ink shorts? The library has both, but tuning time should go to one.

## What is built (branch `vector-rig`)

**Vector library (`shared/vector`).** The `cosprite/vector@1` model (group, path, rect, ellipse,
star, boolean, switch, image), cubic path geometry (parse any SVG path, bounds, hit tests, split,
nearest point), SVG export and import (paths, basic shapes, groups, transforms, gradients, with
warnings for what is dropped), booleans through paper.js (union, subtract, intersect, exclude,
destructive or live), curve fitting, and a colour tracer that turns a PNG or JPG into layered
paths. CLI: `node bin/vector.mjs info|render|to-svg|from-svg|trace|validate`.

**Vector editor.** A Pixel | Vector switch in Draw. Select, direct (node) select, pen, pencil,
rectangle, ellipse, star, line, picker and hand, with the usual modifiers; move, scale and rotate
handles; marquee; double-click to enter groups and edit nodes; copy, paste, duplicate, group,
ungroup, arrange, align, flip. Layers panel with drag reorder, rename, lock and hide. Properties:
transform, opacity and blend, fill (none, solid, linear, radial, with stops), stroke (width, dash,
caps, joins), live boolean groups, switches. SVG import (also by drag and drop), image tracing,
export to SVG and PNG, autosave, one undo step per gesture.

**Rig and animation library (`shared/rig`).** Bones with FK; two-bone IK with bend direction and
reach reporting; FABRIK chains; aim, limit, copy and transform constraints; rigid binding and
skinning with automatic weights; blend shapes; swaps; parameters that drive any channel through
maps (one `happy` slider can move a blend shape, swap the eyes and tilt the head); springs for
secondary motion; clips with eased keys, step and bezier interpolation, modifiers, layers and
stepping on twos or threes; a motion library (idle, blink, talk from text, walk, wave, nod, head
turn, shrug, jump, take, point); studio styles (`limited-tv`, `full`, `snappy`, `rubber-hose`,
`anime-limited`); in-betweening, overlap, settle and bake; an `autoRig` op that builds a biped
from landmarks. Everything is JSON ops applied atomically (`applyOps`), so a model can rig and
animate without a GUI. CLI: `node bin/rig.mjs info|apply|render|sheet|onion|trails|analyze|ops`.

**Evaluation for a model that cannot watch.** `analyze` reports drawings per second, holds, pops
(aware of stepping and style), jerk, foot contacts and sliding, twinning and loop seams; `lintRig`
checks the rig itself; `sheet`, `onion` and `trails` render contact sheets, onion skins and motion
paths a model can look at as one image.

**In the editor.** A rig bar for rigged documents (clip, play, scrub, step), a bones overlay,
parameter sliders and an Analyze button. Posing previews do not change the art.

**AI.** Six skills shipped as folders in `skills/` and seeded into every project
(`.claude/skills/`): `vector-handbook` (how the system is built, how we made Pim and a character
cut from a traced frame, and full references for the format, every rig op, the editor and the
analyze warnings), `vector-art`, `vector-trace`, `vector-edit`, `rig-build` and `rig-animate`. A
manifest in each seeded folder lets new app versions update the files a user has not edited. Plus
a vector section in the agent guide. The demo character Pim (`samples/rig-demo/build-pim.mjs`) was rigged and animated
entirely through ops, the way an agent would do it.

**Not built yet** (phase 2 and later): a bone tool, pose mode and weight painting in the editor;
a keyframe timeline and graph editor for vector clips; lattice and bend deformers; turnarounds;
lip sync from audio; retargeting; scene and engine export.
