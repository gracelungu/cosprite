---
name: vector-handbook
description: Use for background before any vector drawing, tracing, rigging or animation work in cosprite, or when a vector or rig task goes wrong. It explains how the vector and rig system is built and why, how we have made characters with it so far (drawn from scratch, and cut from a traced frame), and where the full format, op and editor references are.
---

# The cosprite vector and rig handbook

This is the background the other vector skills lean on. Read it once per task, then follow the skill
that fits the job:

| Job | Skill |
| --- | --- |
| Draw something new as vectors | `vector-art` |
| Turn a picture or film frame into vectors | `vector-trace` |
| Change a drawing the user has open in the editor | `vector-edit` |
| Give a drawing bones, a face rig and controls | `rig-build` |
| Make it move: clips, motions, styles, timing checks | `rig-animate` |

## How the system is built (and why)

- **Everything is data a model can write.** A drawing is one `*.vector.json` file
  (`cosprite/vector@1`). Paths are SVG path strings, poses are numbers on bones, motion is keys on
  named channels, and every higher-level tool (auto rig, motion library, styles, in-betweens,
  physics) only writes those same keys. Nothing a tool makes is opaque: you can read it back and
  change it.
- **Files, not an in-app model call.** You write the file; the server watches the project and the
  editor reloads it live as one undoable edit. The user sees your work the moment you save, so
  write once, cleanly, rather than many half-finished saves.
- **One headless library for everyone.** `shared/vector` (geometry, SVG in/out, booleans, tracing)
  and `shared/rig` (bones, IK, skinning, clips, motions, analysis) run the same in the browser, in
  Node and from the CLIs. What you render with the CLI is what the user sees in the editor.
- **The CLIs are your hands and eyes.**
  - `{{VECTOR}}` info, validate, render, to-svg, from-svg, trace
  - `{{RIG}}` ops, info, apply, render, sheet, onion, trails, analyze
  Rig edits go through `rig apply` with a JSON list of ops. It checks every op and applies the list
  atomically: if one op fails, nothing changes and the error names the op (`op 3 (bind): unknown
  bone "hed"`). Never hand-edit `rig` or `clips`.
- **You cannot watch, so you measure and look at stills.** `vector render` gives a PNG; `rig sheet`,
  `onion` and `trails` turn motion into one picture; `rig analyze` reports timing, pops, foot slide,
  twinning and loop seams as numbers. Open every picture you render with your Read tool.
- **Borrowed from the studios.** Drawing substitution for mouths, eyes and hands, and master
  controllers that drive many parts from one slider (Toon Boom Harmony); bones with a setup pose,
  IK and JSON as the source of truth (Spine, DragonBones); parameters that blend several
  deformations (Live2D); smart bones and switch layers (Moho); F-curves with modifiers and
  additive layers (Blender).

## How we went about it so far

Two characters were made end to end with these tools. Copy what worked.

1. **Pim, drawn from scratch** (`references/worked-pim.md`). Drawn in code as a cut-out puppet: one
   node per body part, in an A-pose, ground at a known y. Limbs are thick round-capped strokes so
   they bend like rubber hose when skinned; hands, shoes and the head are bound rigidly. The face is
   two `switch` nodes (eyes: open, half, closed; mouth: ten visemes). Hair tufts got two-bone chains
   with springs. Then `autoRig` from landmark points, `bind`/`skin`, three parameters
   (`head_turn`, `brows`, `look_x`), face roles, and seven clips from the motion library in two
   styles. Every step was ops, the way an agent works.
2. **A character cut from a traced TV frame** (`references/worked-trace-to-rig.md`). The frame was
   traced to layered flat-colour SVG first. A second picture with the character painted out (a
   clean plate) was traced as the background, so nothing opens up behind him when he moves. The
   character was cut into head, torso, arm and foot by intersecting every traced colour layer with
   a part outline, keeping only the character's own colours. A skin-coloured patch covers the
   traced mouth so new mouth drawings can swap over it. Nine hand-placed bones, skinned torso and
   arm, a rigidly bound head and foot, then a talk clip keyed by hand in the limited-TV style.

Lessons that cost us time:
- **Overlap the joints.** Parts must overlap where they bend (a round shoulder under the sleeve, the
  torso's own copy of the area under the arm), or gaps open up when they rotate.
- **Draw in the rest pose.** Art is drawn where it stands at the setup pose; the rig moves it from
  there. Arms down or in an A-pose, legs straight, facing the camera or in clean profile.
- **Skin only paths, and only to the bones they should follow.** `skin` needs a `path`
  (convert rects and ellipses to paths first, in the editor: Convert to path). Skinning a torso to
  every bone makes it smear when the arm moves.
- **A parameter that drives a switch overrides the clip's keys for that switch** only when the
  parameter itself is keyed or set. (Before a fix it always did, which silently killed lip sync.)
  If mouth keys seem ignored, check `rig info` for a parameter driving the same switch.
- **Front-view walks walk in place.** The walk motion animates the legs and a body bob; moving the
  character across the frame is a separate `bone:root.x` track.
- **Limited TV is mostly the face.** Hold the body, step on twos, let mouth swaps, blinks, brows
  and small head accents carry the performance.

## References (in this folder)

- `references/format.md`: the full `cosprite/vector@1` format: nodes, paint, transforms, rig and
  clip data, channels.
- `references/rig-ops.md`: every rig op with its arguments, the motion library with its options,
  styles, eases and the `analyze` warnings with what fixes each.
- `references/editor.md`: what the user can do in the vector editor, the studio context you get
  with their prompt, and how your saves show up.
- `references/worked-pim.md`, `references/worked-trace-to-rig.md`: the two builds above, step by
  step, with the ops.

- `references/build-pim.mjs`: the complete script that draws, rigs and animates Pim, to read as an
  example (it runs from the app folder, `{{APP}}/samples/rig-demo/`).

The design document for the whole system is `{{APP}}/docs/vector-and-rig.md` (outside the project:
reading it may need the user's approval; everything you need is in this folder).
