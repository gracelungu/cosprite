# Rig ops, motions, styles, eases and checks

Run ops with `{{RIG}} apply <doc.vector.json> ops.json` (or pipe JSON to `-`). Add `--dry` to test
without writing, `--out other.vector.json` to write elsewhere. The list is applied atomically: an
error names the op (`op 4 (skin): ...`) and nothing changes. `{{RIG}} ops` prints the live list of
ops, motions, styles and eases; trust it over this page if they differ.

Coordinates in ops are **document coordinates** (the same px as the art).

## Skeleton

| op | arguments | notes |
| --- | --- | --- |
| `autoRig` | `facing: "front" \| "side"`, `landmarks: { ground, hips, chest, neck, headTop, shoulder_l, elbow_l, wrist_l, hand_l, hip_l, knee_l, ankle_l, toe_l, …_r }`, `ik: false` to skip leg IK | Biped in one op: `root` (control), `hips`, `spine`, `neck`, `head`, `upperarm/forearm/hand_l/r`, `thigh/shin/foot_l/r`, IK legs to `foot_ctrl_l/r` with feet kept level, and roles. Missing limbs are skipped. `_l` is the character's own left (on the right of the picture when it faces you) |
| `addBone` | `id`, `parent?`, `head: [x,y]`, `tail: [x,y]`, `control?`, `name?` | or local `x, y, rotation, length` |
| `setBone` | `id` and any of `x y rotation length scaleX scaleY name control parent` | local values |
| `removeBone` | `id` | children move up to its parent |
| `setRoles` | `roles: {...}` | merged into existing roles. Fill `root hips spine neck head arm_l arm_r leg_l leg_r foot_ctrl_l foot_ctrl_r ground facing face` so library motions work |

## Attaching art

| op | arguments | notes |
| --- | --- | --- |
| `bind` | `node`, `bone` | the node and all its children follow the bone rigidly. Use for heads, hands, shoes, props |
| `skin` | `node`, `bones: [...]`, `power?` (falloff, default 4), `smooth?` (passes, default 2), `maxInfluences?` (3), `bias?: { bone: factor }`, or explicit `weights` | **path nodes only**. Automatic weights from distance to the bones. Use for limbs, torsos, tails, hair strokes. Lower `power` = softer bend; raise `smooth` for long strokes |
| `unbind` | `node` | removes `bone` and `skin` |
| `addShape` | `node`, `name`, `d` (same anchors) or `move: [[anchorIndex, dx, dy], ...]` | blend shape, driven by `shape:<node>.<name>` 0..1 |

## Controls and constraints

| op | arguments | notes |
| --- | --- | --- |
| `addIK` | `id`, `bones: [a, b]` (two-bone analytic) or a longer chain (FABRIK), `target` (bone id), `bend?: 1 \| -1`, `mix?` | bend is picked to keep the setup pose when left out |
| `addConstraint` | `aim { bone, target, offset }` (look at a bone), `limit { bone, min, max }` (degrees), `copy { bone, target, offset, rotation: true, position: false }`, `transform { bone, source, from: "rotation", to: "rotation", factor, offset }`; all take `mix` | applied after FK and IK, in list order. `transform` is a driver: a jaw that opens as the head tilts back, a sleeve that scales as the arm lifts |
| `addSpring` | `id`, `bones: [...]`, `stiffness` (100–160), `damping` (6–10), `inertia` (0.3–1), `gravity` (px/s², 0), `limit` (max lag degrees, 80), `mix` | overlap and follow-through for hair, ears, tails, cloth. Deterministic: simulated from frame 0 |
| `addParam` | `id`, `min`, `max`, `default`, `drive: [{ target, map: [[in, out], ...] } \| { target, factor, offset }]` | one slider drives many channels (piecewise linear; stepped for switches). Several params add up on one channel |

Face roles (with `setRoles`):

```json
{ "face": {
  "blink": { "target": "switch:eyes.active", "open": "open", "half": "half", "closed": "closed" },
  "mouth": { "target": "switch:mouth.active", "visemes": { "rest": "rest", "A": "A", "E": "E", "O": "O", "U": "U", "MBP": "MBP", "FV": "FV", "L": "L", "WQ": "WQ", "etc": "etc" } },
  "brows": "param:brows", "turn": "param:head_turn" } }
```

Visemes you do not draw fall back to near ones (A↔E, O↔U, WQ→U, MBP→rest, FV/L/etc→E), so a
four-mouth chart (rest, A, O, MBP) already talks. `blink.open/closed` may also be numbers when the
target is a param or shape.

## Clips and keys

| op | arguments | notes |
| --- | --- | --- |
| `addClip` | `id`, `length` (frames), `loop` (true), `step?`, `tracks?` | replaces a clip with the same id |
| `removeClip` | `id` | |
| `setKeys` | `clip`, `target`, `keys: [{ f, v, ease?, interp? }]`, `merge?`, `modifiers?` | creates the clip if missing; extends its length to the last key |
| `motion` | `clip`, `type`, `style?`, `mode: "replace" \| "add" \| "new"`, and the motion's options | library motion (below). `add` layers numeric channels on top (breathing under a talk) |
| `style` | `clip`, `style` | re-times a clip to a studio style |
| `inbetween` | `clip`, `from: {channel: v}`, `to: {channel: v}`, `f0`, `f1`, `spacing?` (ease), `breakdown?: { at, favor, offsets: {channel: dv} }` | breakdowns with spacing and favouring |
| `overlap` | `clip`, `chain: [bones]`, `delay` (2), `decay` (0.6) | each bone repeats its parent's rotation later and smaller |
| `settle` | `clip`, `target`, `at?` (frame), `overshoot` (0.15), `frames` (8), `bounces` (2) | damped settle after a stop |
| `bake` | `clip`, `every` (1) | key every frame (for export) |

## Motion library (`motion` op `type`)

All need `roles`. Common options: `length` (frames), `seed`, `style`, `amount`.

| type | options | needs |
| --- | --- | --- |
| `idle` / `breathe` | `period` (s, 3), `amount` (1) | hips/spine/head |
| `blink` | `minGap` (1.8 s), `maxGap` (4.5 s), `doubleChance` (0.2), `seed` | `face.blink` |
| `talk` | `text`, `start` (frame), `rate` (1 ≈ 12 mouth shapes a second), `accents` (true: head and brow hits on stressed words) | `face.mouth` |
| `walk` | `stride` (0.8 leg lengths), `lift` (0.22), `bob` (0.06), `facing`, `direction` (+1 right), `armSwing` | legs with IK; in place, move `bone:root.x` yourself |
| `wave` | `side` ("r"), `waves` (3), `height` (118) | arm role |
| `nod` | `amount` (10) | head |
| `headTurn` | `to` (1), `from` (0), `dip` (6) | `face.turn` param and/or head |
| `shrug` | `height` | arms, head |
| `jump` | `height` (0.8 leg lengths) | legs |
| `take` | `length` (36) | surprise: anticipation down, pop up, hold, settle |
| `point` | `side`, `height` (85) | arm |

## Styles (`style` op, or `style` on `motion`)

| style | what it does | use for |
| --- | --- | --- |
| `limited-tv` | on twos, body moves ~55%, long holds, poses pop over 2–3 frames with `snap`, face channels keep full acting | adult TV cartoon dialogue (the Rick and Morty look) |
| `full` | on ones, slow-in/slow-out, overlap down the arms (delay 2, decay 0.65) | cinematic shorts, the cine-bounce house look |
| `snappy` | on ones, fast transitions with overshoot into long holds | modern TV cartoon timing, comedy beats |
| `rubber-hose` | on ones, bigger loose motion (×1.35) and a bounce on the beat | 1930s feel, playful loops |
| `anime-limited` | on threes, sharp accents between holds | anime-style limited motion |

## Eases

`linear`, `in`, `out`, `inOut`, `slowIn` (gathers, then goes), `slowOut` (leaves fast, cushions into
the pose), `snap` (pops almost at once and settles: limited and TV timing), `anticipate` (pulls back
first), `overshoot` (passes the pose and comes back), `back`. Or `[x1, y1, x2, y2]` like CSS.

## Checks: `rig info`, `rig analyze`, pictures

`rig info` lists nodes with their bones, bones, roles, IK, params, clips and rig warnings.

| warning | meaning | fix |
| --- | --- | --- |
| `ik-bone`, `ik-target` (error) | IK names a missing bone | fix the ids |
| `bind`, `skin-bone` (error) | art points at a missing bone | re-`bind` or re-`skin` |
| `skin-rows` (error) | weight rows ≠ anchors (the path was edited after skinning) | `skin` it again |
| `skin-sum` (warn) | a weight row does not sum to 1 | `skin` it again |
| `unbound` (info) | top-level art that follows no bone | fine for backgrounds; bind character parts |

`rig analyze <doc> --clip <id>` reports `timing` (drawings per second, holds), per-bone range,
peak degrees per frame and jerk, foot `contacts`, `twinning` and `loop`, and warnings:

| warning | meaning | fix |
| --- | --- | --- |
| `pop` | a one-frame jump bigger than its neighbours | add an in-between or ease into it; on twos a held step is fine |
| `fast` (info) | over 40° in one frame on ones | it can strobe: add a breakdown, a smear drawing, or step it |
| `twinning` | left and right move in exact mirror sync | offset one side by a few frames or change its amplitude |
| `loop-seam` | last frame ≠ first by more than 2° | end the clip on its first pose, or set the last key equal to the first |
| `ik-reach` | an IK target is beyond the limb's reach | shorten the stride or move the control |
| `foot-slide` | a planted foot slides over 1.5 px a frame | match `bone:root.x` speed to the stride, or key the foot control |

Pictures (open them with Read): `rig sheet <doc> out.png --clip walk --every 2` (contact sheet),
`rig onion <doc> out.png --clip walk --frame 12 --before 3` (onion skin), `rig trails <doc> out.png
--clip walk` (hand, foot and head paths: arcs should be smooth curves, not zigzags), and
`rig render <doc> out.png --clip walk --frame 6 --bones` (one frame with the skeleton drawn).
Final output: `rig render <doc> exports/walk.mp4 --clip walk` (also `.gif`, or a folder for PNGs;
MP4 needs ffmpeg).
