# Worked example: a character cut from a traced film frame

The brief was: take one frame of a flat-colour TV cartoon, trace it exactly, then rig the
character in it and make him talk, without redrawing him. This is how it was done; the same steps
work for any flat-colour picture.

## 1. Trace the frame, faithfully

- Pick a frame where the character is clear, in a neutral pose, and not overlapped by others.
- Trace at full resolution (1920×1080) into layered flat-colour paths: one layer per colour,
  stacked largest first, with line colours as their own layers on top. cosprite's
  `{{VECTOR}} trace <image> <out.vector.json> --colors N` does this; for an exact match on a busy
  frame, raise `--colors`, lower `--min-area` and `--tolerance`, and compare renders side by side.
- Check the trace by rendering it and comparing with the frame. Fix it by changing the settings and
  tracing again, not by hand-editing hundreds of anchors.

## 2. Make a clean plate for the background

When a part moves, whatever was behind it shows. A trace has nothing behind the character, so
holes open up. Make a **clean plate**: a copy of the frame with the character painted out
(extend the wall, floor and furniture behind him), trace that, and use it as the bottom layer
(`locked: true`, named `Room (plate)`). Now he can move anywhere and the room stays whole.

## 3. Cut the character into parts with booleans

- Decide the parts by how he must move for the scene: here head, torso, the gesturing arm and the
  dangling foot. Fewer parts are better; only cut what moves.
- Draw an outline polygon for each part (in document px). Make the outlines **overlap at the
  joints** and keep the torso's own copy of the area under the arm, so nothing opens up when the
  arm turns.
- For each part, **intersect every traced colour layer** with the outline and keep only the
  character's own colours (list them; everything else inside the outline is room). Each result is
  one path with the trace's exact colour, in the trace's paint order. In code this is
  `booleanContours('intersect', ...)` from `shared/vector/boolean.js`; in the editor it is a live
  intersect boolean.
- Every line and colour is the trace's own, so the rigged character matches the frame exactly at
  rest.

## 4. New mouths over the traced one

- The traced mouth is part of the face paths. Cover it with a small skin-coloured patch (a
  rounded rect in the face colour), then put a `switch` called `mouth` on top.
- Make the first child the traced mouth itself (cut out of the trace with a small rectangle), so
  frame one still matches the original exactly.
- Draw the other mouths **to match the trace**: the same line weight (measure it: about 3.5 px
  there), the same ink and inner-mouth colours. Here: `teeth` (traced), `closed`, `smile`, `small`,
  `O`, `open`, `wide`. Crop and compare each against the face at 4× before using it.

## 5. Bones by hand

`autoRig` needs a standing biped. A seated character in 3/4 view gets bones placed with `addBone`
from points read off the picture: a `root` control, `hips → chest → neck → head`, `upperarm →
forearm → hand` for the gesturing arm, and a `foot` bone from the root for the dangling foot.
Then:
- `bind` the head group to `head` and the foot to `foot` (rigid parts).
- `skin` each torso path to `hips` and `chest`, and each arm path to `chest, upperarm, forearm,
  hand`, with `smooth: 3` so the traced outlines bend without kinks.
- `setRoles` with the head, arm, `facing: "three-quarter"` and the face mouth map
  (`rest: teeth, MBP: closed, A: open, E: wide, O: O, U: small, …`).

## 6. Animate in the show's style

The show uses limited TV animation, so: `motion talk` with the line of dialogue, hand-keyed
gestures on the arm with `snap` and `overshoot` on the stressed words (the elbow follows the hand
by a couple of frames), a small lean in on the question, a slow foot bob, then `style limited-tv`
last. A second `listen` clip: breathing on the chest, one nod, the foot bob, and a smile swap.

## 7. What went wrong, so you don't repeat it

- A `mood` parameter mapped to the mouth switch kept forcing its default mouth over the lip sync.
  Fixed in cosprite: a parameter now drives a switch only when it is set or keyed. If lip sync is
  ignored, look for a parameter driving the same switch.
- Holes behind the arm until the torso kept its own copy of the overlap.
- Keep traced artwork that belongs to someone else out of public repos and shared samples.
