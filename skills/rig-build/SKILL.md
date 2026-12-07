---
name: rig-build
description: Use when giving a cosprite vector drawing bones and controls (rigging): auto rig from landmarks or hand-placed bones, binding and skinning art, IK legs and arms, constraints, mouth and eye swaps, face roles, parameters that drive many parts, springs for hair and cloth, and checking the rig before any animation.
---

# Rig a vector character

The rig lives inside the `.vector.json` (`rig`). Never hand-edit it: write ops and run
`{{RIG}} apply <doc> ops.json`; the list is atomic and errors name the op. Background and the two
builds we have done: the `vector-handbook` skill. Every op and its arguments:
`.claude/skills/vector-handbook/references/rig-ops.md`. A finished rig, built step by step:
`.claude/skills/vector-handbook/references/worked-pim.md` and `build-pim.mjs` next to it.

## 0. Is the art ready?

`{{VECTOR}} info <doc>`. You need one node per moving part, drawn in the rest pose, overlapping at
joints, with ids. Anything you will `skin` must be a `path` (rects and ellipses: Convert to path in
the editor, or redraw as a path). If the art is one flat sheet (a raw trace), cut it into parts
first (the `vector-trace` skill, step 5). If parts are missing, say so instead of rigging a broken
drawing.

## 1. Skeleton

- **A standing biped (front or side view):** one `autoRig` with landmarks read off the drawing, in
  document px. For stroke limbs, the landmarks are the stroke's ends and its bend points:
  ```json
  { "op": "autoRig", "facing": "front", "landmarks": { "ground": 980,
    "hips": [540, 700], "chest": [540, 470], "neck": [540, 430], "headTop": [540, 140],
    "shoulder_l": [606, 490], "elbow_l": [648, 600], "wrist_l": [665, 700], "hand_l": [668, 740],
    "hip_l": [575, 715], "knee_l": [580, 840], "ankle_l": [585, 950], "toe_l": [630, 975],
    "…_r": "the same for the other side" } }
  ```
  `_l` is the character's own left (on the right of the picture when it faces you). You get
  `root`, `hips`, `spine`, `neck`, `head`, arm and leg bones, IK legs to `foot_ctrl_l/r` (knees
  bend outward in front view, feet stay level) and the roles the motion library needs.
- **Anything else** (seated, 3/4 view, animals, props, creatures): `addBone` with `head` and `tail`
  points, parent before child. Start with a `root` control at the ground or seat, then the spine
  chain, then limbs. Fill `setRoles` yourself (`head`, `hips`, `spine`, `arm_r: [upper, fore,
  hand]`, `facing`) so library motions still work.
- Extra chains: two or three bones per hair tuft, ear, tail or scarf, parented to the bone they
  hang from.
- Run `{{RIG}} render <doc> .studio/tmp/bones.png --bones` and look: every bone should run down the
  middle of its part, joints at the bends.

## 2. Attach the art

- `bind` rigid parts: head group → `head`, hands → `hand_*`, shoes → `foot_*`, props → the hand
  that holds them, the pants block → `hips`.
- `skin` parts that bend, **only to the bones they should follow**: a limb stroke to its two bones,
  the torso to `spine` and `hips` (`power: 3` for a softer bend), a traced torso piece to `hips,
  chest` with `smooth: 3`, an arm piece to `chest, upperarm, forearm, hand`. Skinning to too many
  bones smears; to too few, it cracks.
- Nothing that moves should stay unbound (`rig info` warns `unbound`); backgrounds may.

## 3. Face

1. Mouth and eye `switch` nodes, children named for their state (see `vector-art`).
2. `setRoles` with `face.blink` (`target`, `open`, `half`, `closed`), `face.mouth` (`target`,
   `visemes` map from `rest A E O U MBP FV L WQ etc` to your child names; missing ones fall back to
   near shapes), `face.brows` and `face.turn` (param targets).
3. Brows: an `addParam` `brows` driving `node:brows.y` (and rotation for a frown).

## 4. Controls: one slider, many parts

`addParam` maps one number onto many channels, like a studio master controller:
- `head_turn` (−1..1): the features group slides further than the ears, pupils follow, the head
  tilts a touch against the turn. A 3/4 turn from one front drawing.
- `look_x` / `look_y`: pupils. `mood` or `smile`: a blend shape weight, brows, maybe a mouth swap.
- Beware: a param mapped to a **switch** takes that switch over whenever the param is set or keyed.
  Don't key it in clips that lip-sync the same switch.

## 5. Constraints and physics

- `addConstraint` `limit` on necks and heads (±35°), `aim` for eyes or a head that tracks a
  control bone, `transform` for drivers (a jaw from the head angle).
- `addSpring` on hair, ears, tails, cloth: `stiffness` 100–160, `damping` 6–10, `inertia` 0.3–1.
  Lower stiffness = floppier and later.
- IK for arms only if hands must stay planted (on a table, a wall): `addIK` with a control bone.

## 6. Check the rig before animating

1. `{{RIG}} info <doc>`: no errors; read the warnings (`skin-rows`, `skin-sum`, `unbound`).
2. Test poses in a throwaway clip: `addClip` `test` with a short `length` (one frame per pose,
   e.g. 8), then key extreme rotations (arm up 120°, knee bent, head ±30°,
   `head_turn` ±1, every mouth) with `setKeys`, then `{{RIG}} sheet <doc> .studio/tmp/test.png
   --clip test --every 1` and look for cracks, gaps, smears and parts left behind. Fix by
   re-skinning with other bones or `power`/`smooth`, or by fixing the art's overlaps. Then
   `removeClip` the test clip.
3. Tell the user the bones, controls and face states it has, and that the editor shows the bones,
   parameter sliders and an Analyze button for it. Then animate with `rig-animate`.
