---
name: vector-art
description: Use when drawing new vector art in cosprite (characters, props, icons, backgrounds, film frames) as a .vector.json: layered shapes and bezier paths with fills, strokes and gradients, built as a cut-out puppet so it can be rigged and animated later.
---

# Draw vector art

You write a `*.vector.json` (`cosprite/vector@1`) that the user keeps working on in Draw → Vector.
Background and lessons: the `vector-handbook` skill. Full format:
`.claude/skills/vector-handbook/references/format.md`.

## 1. Plan before drawing

- **Size and frame.** 1080×1080 for a character or prop sheet, 1920×1080 for a 16:9 film frame,
  1080×1920 for 9:16. `fps: 24`. Decide a ground line (y) for anything that stands.
- **Palette first.** A small set per material: base, shadow, light, plus one dark line colour and a
  transparent shadow (`#00000022`). If the project has a house style (for our films, the cine-ink
  skill: flat shapes cut as silhouettes, painted volume, cobalt and gold), follow it.
- **Parts list, in paint order** (bottom to top). Write it down before any path. Ask: what will
  move? Everything that moves on its own is its own node.

## 2. Build it like a cut-out puppet, even if nobody asked for animation

- One group or path per part, with short ids: `head`, `torso`, `arm_l`, `hand_l`, `thigh_r`.
  `_l` is the character's own left.
- **Draw in the rest pose**: standing, arms down or in an A-pose, facing the camera or in clean
  profile. Never bake a gesture into the art.
- **Overlap at joints.** A round shoulder under the sleeve, a knee cap under the shin, the torso
  continuing under the arm. Gaps open up at every joint that doesn't overlap.
- **Limbs as thick round-capped strokes** (`fill: null`, `stroke.width` 25–45, `cap`/`join`
  `round`) along the limb's centre line bend cleanly when skinned (the rubber-hose way Pim is
  built). For an **outlined** limb, use two strokes on the same centre line: a dark one a few px
  wider underneath (the outline) and the colour on top, starting a little further in at the
  shoulder or hip so the outline does not show inside the body; skin both to the same bones.
  Limbs as closed outlines also work; give them 3–5 anchors per segment so they can bend.
- **Rigid parts as closed shapes**: heads, hands, shoes, props.
- **Faces as switches**: `switch` nodes for the eyes (`open`, `half`, `closed`) and the mouth
  (`rest`, `A`, `O`, `MBP` at least; ten visemes for real dialogue: `rest A E O U MBP FV L WQ etc`).
  Pupils and brows in their own groups so a parameter can move them.
- **Loose bits separate**: hair tufts, ears, tails, scarves as their own strokes so they can get
  springs.

## 3. Draw well

- **Shapes before paths.** `rect`, `ellipse`, `star` for simple forms; `path` for the rest.
- Curves with `C` commands, 4–12 anchors a shape. Smooth anchors keep their two handles on one
  straight line. Avoid many tiny segments: they look traced and bend badly.
- **Silhouette first.** Fill the dark mass so the pose reads in black, then add interior detail.
  Vary line weight (thicker outside, thinner inside), round joins.
- **Form with paint, not lines.** A linear gradient across a torso or a radial one on a face
  (coordinates in the node's own space) gives volume with no extra shapes. Shadows as separate
  darker shapes on top work well for flat styles.
- **Booleans** for cut-outs and merged silhouettes: a `boolean` node (`subtract`: first child minus
  the rest) stays editable. `fillRule: "evenodd"` makes holes in one path.
- SVG is fine as a source: write SVG and convert with `{{VECTOR}} from-svg in.svg out.vector.json`
  (gradients, groups and transforms survive; it warns about what it drops).
- For many parts, write a small Node script that builds the JSON (see
  `.claude/skills/vector-handbook/references/build-pim.mjs`) instead of typing thousands of numbers by hand.

## 4. Check your work, then hand over

1. `{{VECTOR}} validate <file>` and `{{VECTOR}} info <file>`: structure, duplicate ids, empty paths.
2. `{{VECTOR}} render <file> .studio/tmp/check.png --width 900` and open the PNG with Read. Look at
   the silhouette, line weights, overlaps at joints, and anything off-model. Fix and render again.
3. Save into the right folder for its kind (characters/, props/, backgrounds/ …) as
   `<name>.vector.json`. The editor shows it at once; one clean write is better than many.
4. Tell the user what the parts are and, if it is a character, that it is ready for `rig-build`.
