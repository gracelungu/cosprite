# The `cosprite/vector@1` format

One drawing is one `*.vector.json` file. The library normalises what you write (fills in ids,
`visible`, `opacity`, string paints), so you can write the short forms below.

```jsonc
{
  "format": "cosprite/vector@1",
  "width": 1080, "height": 1080,      // artboard in px; 1920×1080 for 16:9 film frames, 1080×1920 for 9:16
  "background": "#f3efe6",            // or null for transparent
  "fps": 24,
  "nodes": [ /* top-level nodes are the layers, drawn bottom (first) to top (last) */ ],
  "rig":   { /* optional: bones, ik, constraints, springs, params, roles. Write with rig ops */ },
  "clips": [ /* optional: animation clips. Write with rig ops */ ],
  "meta":  {}
}
```

## Nodes

Every node has `id` (short, unique, meaningful: `head`, `arm_l`), `type`, and optionally `name`,
`visible`, `locked`, `opacity` (0..1), `blend`, `transform`, `fill`, `stroke`.

| type | fields | notes |
| --- | --- | --- |
| `group` | `children` | a top-level group is a layer; groups are how you build a cut-out puppet |
| `path` | `d`, `fillRule` | `d` is SVG path data (any commands; the editor normalises to absolute `M L C Z`). `fillRule`: `nonzero` (default) or `evenodd` (overlaps cut holes) |
| `rect` | `x y w h rx` | live shape |
| `ellipse` | `cx cy rx ry` | live shape |
| `star` | `cx cy r1 r2 points` | polygon when `r1 == r2` |
| `boolean` | `op`, `children` | live boolean: `union`, `subtract` (first child minus the rest), `intersect`, `exclude`. Children stay editable |
| `switch` | `children`, `active` | shows only the child whose `id` or `name` equals `active`. Mouth charts, eye states, hand poses, frame-by-frame drawings |
| `image` | `href x y w h` | reference or tracing source |

Rig-related node fields (written by rig ops, not by hand):
- `bone: "head"`: the node and everything inside it follows that bone rigidly.
- `skin: { bones: [...], weights: [[...], ...] }`: one weight row per anchor of the path (every
  anchor of every contour, in order), each row summing to 1.
- `shapes: { smile: "<d>" }`: blend shapes on a path. Same contours and anchor counts as `d`.

### Transform

`{ "x": 0, "y": 0, "rotation": 0, "scaleX": 1, "scaleY": 1, "skewX": 0, "ox": 0, "oy": 0 }`,
rotation in degrees, `(ox, oy)` the pivot in the node's own coordinates. Any field may be left out.
Prefer drawing in document coordinates and leaving transforms empty: it keeps rigging simple.

### Paint

```jsonc
"fill": "#e0b07a"                                             // shorthand for solid
"fill": { "type": "solid", "color": "#e0b07a" }
"fill": { "type": "linear", "x1": 0, "y1": 0, "x2": 0, "y2": 100, "stops": [[0, "#ffffff"], [1, "#000000"]] }
"fill": { "type": "radial", "cx": 50, "cy": 50, "r": 50, "fx": 40, "fy": 40, "stops": [[0, "#fff"], [1, "#000"]] }
"fill": null                                                  // no fill (a pure line)
"stroke": { "paint": "#1b1b1b", "width": 6, "cap": "round", "join": "round", "dash": [] }
```

Gradient coordinates are in the node's own space (like SVG `userSpaceOnUse`), so they move with
the shape. Colours are `#rrggbb` or `#rrggbbaa` (`#00000022` for a soft shadow).

## Rig data (`rig`)

```jsonc
"rig": {
  "bones": [ { "id": "hips", "parent": "root", "x": 0, "y": -280, "rotation": -90, "length": 115 } ],
  "roles": { "root": "root", "hips": "hips", "spine": ["spine"], "neck": "neck", "head": "head",
             "arm_l": ["upperarm_l", "forearm_l", "hand_l"], "leg_l": ["thigh_l", "shin_l", "foot_l"],
             "foot_ctrl_l": "foot_ctrl_l", "ground": 980, "facing": "front",
             "face": { "blink": {...}, "mouth": {...}, "brows": "param:brows", "turn": "param:head_turn" } },
  "ik": [ { "id": "leg_l", "bones": ["thigh_l", "shin_l"], "target": "foot_ctrl_l", "bend": 1, "mix": 1 } ],
  "constraints": [ { "type": "aim", "bone": "eye_l", "target": "look_ctrl", "mix": 1 },
                   { "type": "limit", "bone": "head", "min": -35, "max": 35 } ],
  "springs": [ { "id": "hair", "bones": ["hair1", "hair2"], "stiffness": 120, "damping": 8, "inertia": 0.35 } ],
  "params": [ { "id": "head_turn", "min": -1, "max": 1, "default": 0,
                "drive": [ { "target": "node:features.x", "map": [[-1, -34], [0, 0], [1, 34]] } ] } ]
}
```

- Bones store a local setup pose relative to their parent (`x y rotation length`, plus
  `scaleX scaleY`). You place them in document space with `addBone { head, tail }` and the op
  converts. `control: true` bones carry no art: IK targets, look-at targets, handles.
- `roles` tell the motion library which bones are which, so walk, wave, talk and blink work on
  any rig that fills them.
- Art is drawn in place at the setup pose. Posed art = bone world now × bone world at setup⁻¹.

## Clips (`clips`)

```jsonc
{ "id": "wave", "length": 48, "loop": true, "step": 2, "style": "snappy",
  "tracks": [
    { "target": "bone:upperarm_r.rotation",
      "keys": [ { "f": 0, "v": 0, "ease": "inOut" }, { "f": 12, "v": -110, "ease": "overshoot" }, { "f": 48, "v": 0 } ],
      "modifiers": [ { "type": "noise", "amp": 2, "freq": 0.5, "seed": 3 } ] },
    { "target": "switch:mouth.active", "keys": [ { "f": 0, "v": "rest" }, { "f": 30, "v": "O" } ] } ] }
```

### Channels (track targets)

| target | value |
| --- | --- |
| `bone:<id>.rotation` (or just `bone:<id>`), `.x`, `.y`, `.scaleX`, `.scaleY` | offsets from the setup pose (degrees, px, factor) |
| `param:<id>` | the parameter's value (within its min..max) |
| `shape:<node>.<shape>` | blend shape weight, 0..1 |
| `switch:<node>.active` (or `switch:<node>`) | the child to show (always steps) |
| `node:<id>.opacity`, `.visible`, `.x`, `.y`, `.rotation`, `.scaleX`, `.scaleY` | node properties |
| `ik:<id>.mix`, `ik:<id>.bend` | blend IK and FK, flip the knee or elbow |

### Keys

`{ "f": frame, "v": value, "ease": name | [x1, y1, x2, y2], "interp": "auto" | "bezier" | "linear" | "step" }`.
Frames may be fractional. The segment from one key to the next uses the first key's ease. Without
an ease, `auto` passes smoothly through the keys and never overshoots between them. String values
(swaps) always step. Clip `step: 2` holds every 2 frames (on twos) after everything is evaluated,
so curves and springs stay smooth underneath.

Modifiers (applied in order): `noise { amp, freq (cycles a second), seed, octaves }`,
`sine { amp, period (seconds), phase }`, `cycle` (repeat the keys), `stepped { step, offset }`,
`delay { frames }`, `scale { factor, offset }`, `clamp { min, max }`.
