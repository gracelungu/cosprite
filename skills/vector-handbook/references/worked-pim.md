# Worked example: Pim, drawn and rigged from scratch

Pim is cosprite's sample character. He was made entirely through code and ops, the way an agent
works, to prove the whole chain. Full script: `.claude/skills/vector-handbook/references/build-pim.mjs`
(a copy of `{{APP}}/samples/rig-demo/build-pim.mjs`); the result is
`{{APP}}/samples/rig-demo/pim.vector.json` (`rig info` on it shows a finished rig).

## 1. Plan the puppet before drawing

- Artboard 1080×1080, 24 fps, ground line at y = 980, front view, arms slightly out (A-pose).
- A small palette first: line `#1d1a24`, skin and its shade, shirt and its shade, pants, shoes,
  hair, mouth, tongue, wall, floor, a transparent shadow `#00000022`.
- A list of parts in paint order (bottom to top): set (floor, shadow) → legs → shoes → pants →
  shirt → neck → head group → arms → hands → hair. Arms sit **in front of** the head so a raised
  hand reads; hair is last so springs can swing it over everything.

## 2. Draw parts that will bend well

- **Limbs are strokes**, not filled shapes: a path down the middle of the limb with a thick round
  stroke (`width` 30–40, `cap: round`). Skinned to two bones, a stroke bends like rubber hose and
  never shows a crack at the joint.
- **Rigid parts are closed shapes**: hands (ellipses), shoes, the pants block, the neck (a rounded
  rect). They will be bound, not skinned.
- **The torso is one closed path** with a linear gradient for form, skinned to `spine` and `hips`.
- **The head is a group**: ears, face (radial gradient), and a `features` group with brows, the
  eye switch, nose and the mouth switch. Grouping the features lets one parameter slide them all
  for a head turn.
- **Eyes**: a `switch` with `open`, `half`, `closed`. Pupils in their own group so a `look_x`
  parameter can move them.
- **Mouth**: a `switch` with ten drawings named for visemes: `rest A E O U MBP FV L WQ etc`. Each
  is a group (lips, inner mouth, teeth or tongue).
- **Hair**: three separate tuft strokes, so each can get its own bone chain and spring.

## 3. Rig with ops

```jsonc
[
  { "op": "autoRig", "facing": "front", "landmarks": {
    "ground": 980, "hips": [540, 700], "chest": [540, 470], "neck": [540, 430], "headTop": [540, 140],
    "shoulder_r": [474, 490], "elbow_r": [432, 600], "wrist_r": [415, 700], "hand_r": [412, 740],
    "shoulder_l": [606, 490], "elbow_l": [648, 600], "wrist_l": [665, 700], "hand_l": [668, 740],
    "hip_r": [505, 715], "knee_r": [500, 840], "ankle_r": [495, 950], "toe_r": [450, 975],
    "hip_l": [575, 715], "knee_l": [580, 840], "ankle_l": [585, 950], "toe_l": [630, 975] } },
  // landmarks are read straight off the drawing: the ends of each limb stroke, the joint bends
  { "op": "addBone", "id": "hair_b1", "parent": "head", "head": [540, 144], "tail": [546, 96] },
  { "op": "addBone", "id": "hair_b2", "parent": "hair_b1", "head": [546, 96], "tail": [560, 50] },
  { "op": "addSpring", "id": "hair_b", "bones": ["hair_b1", "hair_b2"], "stiffness": 110, "damping": 7, "inertia": 0.4 },
  { "op": "bind", "node": "head", "bone": "head" },
  { "op": "bind", "node": "pants", "bone": "hips" },
  { "op": "skin", "node": "torso", "bones": ["spine", "hips"], "power": 3 },
  { "op": "skin", "node": "arm_r", "bones": ["upperarm_r", "forearm_r"] },
  { "op": "bind", "node": "hand_r", "bone": "hand_r" },
  { "op": "skin", "node": "leg_r", "bones": ["thigh_r", "shin_r"] },
  { "op": "bind", "node": "shoe_r", "bone": "foot_r" },
  { "op": "skin", "node": "tuft_b", "bones": ["hair_b1", "hair_b2"] }
  // ... the same for the other side and the other tufts
]
```

## 4. The control rig: one number moves many parts

```jsonc
{ "op": "addParam", "id": "head_turn", "min": -1, "max": 1, "default": 0, "drive": [
  { "target": "node:features.x", "map": [[-1, -34], [0, 0], [1, 34]] },   // the face slides
  { "target": "node:ear_l.x",    "map": [[-1, -14], [0, 0], [1, 16]] },   // ears slide less (parallax)
  { "target": "node:ear_r.x",    "map": [[-1, -16], [0, 0], [1, 14]] },
  { "target": "node:pupils.x",   "map": [[-1, -8],  [0, 0], [1, 8]] },
  { "target": "bone:head.rotation", "map": [[-1, 3], [0, 0], [1, -3]] } ] },
{ "op": "addParam", "id": "brows", "drive": [{ "target": "node:brows.y", "map": [[-1, 8], [0, 0], [1, -16]] }] },
{ "op": "addParam", "id": "look_x", "drive": [{ "target": "node:pupils.x", "map": [[-1, -12], [0, 0], [1, 12]] }] },
{ "op": "setRoles", "roles": { "face": {
  "blink": { "target": "switch:eyes.active", "open": "open", "half": "half", "closed": "closed" },
  "mouth": { "target": "switch:mouth.active", "visemes": { "rest": "rest", "A": "A", "E": "E", "O": "O", "U": "U", "MBP": "MBP", "FV": "FV", "L": "L", "WQ": "WQ", "etc": "etc" } },
  "brows": "param:brows", "turn": "param:head_turn" } } }
```

A fake 3/4 head turn from a front drawing: slide the features further than the ears, the pupils a
little, and tilt the head a touch against the turn. It reads as a turn without new drawings.

## 5. Clips

```jsonc
{ "op": "motion", "clip": "idle", "type": "idle", "style": "full" },
{ "op": "motion", "clip": "idle", "type": "blink", "mode": "add", "length": 72 },
{ "op": "motion", "clip": "walk", "type": "walk", "style": "full", "length": 24 },
{ "op": "motion", "clip": "wave", "type": "wave", "side": "r", "style": "snappy", "length": 60, "waves": 3 },
{ "op": "motion", "clip": "take", "type": "take", "style": "snappy" },
{ "op": "motion", "clip": "talk_tv", "type": "talk", "text": "Okay. So here's the thing. I built a rig, and it animates itself!", "style": "limited-tv" },
{ "op": "motion", "clip": "talk_tv", "type": "idle", "mode": "add", "amount": 0.6 },
{ "op": "motion", "clip": "talk_tv", "type": "blink", "mode": "add", "seed": 9 },
{ "op": "style", "clip": "talk_tv", "style": "limited-tv" }
```

Order matters: lay down the main motion, add layers (`mode: "add"`), and apply the style **last**
so it re-times everything together.

A hand-keyed head turn (the `look` clip) shows the craft the library does not do for you: the turn
is a `param:head_turn` key over 10 frames, the head **dips** 5–6° at the middle of the turn (a
breakdown, so it travels on an arc instead of sliding), the brows lift on arrival with
`overshoot`, and blinks are added on top. Blinking during a head turn is what animators do: it
hides the change and reads as natural.

## 6. Check

`rig analyze` on every clip, `rig sheet` on the walk (feet planted, no twinning), `rig trails` on
the wave (the hand on an arc), and a reel rendered with `rig render ... .mp4`. Pim's walk is
front-view in place; a walk across the frame adds `bone:root.x` keys at stride speed.
