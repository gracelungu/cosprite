---
name: vector-trace
description: Use when the user gives an image, sketch or film frame and wants it traced or redrawn as cosprite vectors: automatic colour tracing into layered paths, checking the trace against the original, cleaning it up, and cutting a traced character into rig-ready parts with a clean background plate.
---

# Trace an image into vectors

Background and lessons: the `vector-handbook` skill. The full worked example of tracing a TV frame
and rigging the character in it: `.claude/skills/vector-handbook/references/worked-trace-to-rig.md`.

## 1. Look first

Open the image (the prompt gives its absolute path) and decide:
- How many flat colours carry it (flat cartoons: 6–16; painted art needs more, or a redraw).
- Whether the background should go (`--drop-background`) or stay as its own layer.
- Whether the user wants an **exact trace** (keep every colour and line as it is) or a **clean
  redraw** (fewer, nicer shapes; then use the `vector-art` skill with the image as reference).

## 2. Trace

```sh
{{VECTOR}} trace <image> <out.vector.json> --colors 8 [--drop-background] [--name Trace]
```

Settings: `--colors` more for detail; `--min-area` (12) higher to drop specks; `--tolerance` (1.2)
lower for tighter curves; `--corners` (60) lower keeps more sharp corners; `--max-size` (900) the
working size, raise it for large frames that need fine lines. Each colour becomes one smooth path,
stacked largest first so no gaps show between them. The editor's Trace image dialog does the same.

## 3. Compare and iterate on settings, not anchors

Render (`{{VECTOR}} render <out> .studio/tmp/trace.png --width 1200`) and open it next to the
original. Wrong colours, lost lines or blobby corners mean other settings: trace again. Never fix
hundreds of anchors by hand.

## 4. Tidy for the user

- Name layers by what they show (`hair`, `skin`, `shirt`, `outline`), not `color_3`.
- Delete specks, merge near-identical colours, group what belongs together (a `Character` group,
  a `Room` group). Lock the background group.
- Put it where the user is working: a new file in the right folder, or add the traced group to the
  drawing they have open (see `vector-edit`).

## 5. If it will be animated: cut it into parts

A flat trace is one sheet of paint: nothing can move without tearing. To rig a traced character:

1. **Clean plate.** Get a version of the background with the character removed (paint it out in
   the image, or ask the user for one) and trace it as the bottom layer. Without it, holes appear
   wherever a part moves.
2. **Part outlines.** One polygon per moving part (head, torso, each arm, each leg or foot),
   overlapping at the joints. Only cut what the scene needs to move.
3. **Cut with booleans.** Intersect each of the character's colour layers with each outline
   (`booleanContours('intersect', …)` from `{{APP}}/shared/vector/boolean.js` in a Node script, or
   live intersect booleans). Keep only the character's own colours; drop the room colours inside
   the outlines. Every line stays the trace's own.
4. **Mouths and eyes.** Cover the traced mouth with a skin-coloured patch, add a `switch` whose
   first child is the traced mouth, and draw new mouths that match the trace's line weight and
   colours. Same for blinks.
5. Then follow `rig-build`, with hand-placed bones if the pose isn't a standing biped.

If the picture belongs to someone else, keep it in the user's project only: never in a public
repo or a shared sample.
