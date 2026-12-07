# The vector editor, from the agent's side

The user works in cosprite's Draw tab, switched to **Vector**. Whatever you save to a
`*.vector.json` appears there at once as one undoable step, so the user can undo you with ⌘Z.

## What you are told with each prompt

The chat adds a studio context line to the user's message, for example:

```
[Studio context: open=characters/pim.vector.json (vector 1080×1080, rig 24 bones, clips: idle/walk/wave),
 selected=Head (id head); Arm R (id arm_r), inside group head, clip=walk frame=12]
```

- `open=` the drawing on screen. "This", "it" and "the drawing" mean that file.
- `selected=` the nodes the user picked, by name and id. "Make this bigger" means those nodes.
  Change only them (and what they need), never the whole drawing.
- `inside group` the user double-clicked into a group to edit inside it.
- `clip=… frame=…` the user is scrubbing that clip at that frame. "Here" means that pose.

The user may also attach images (absolute paths in the prompt) or reference other assets.

## What the user can do by hand (so you know what not to redo)

- Tools: Select and transform (V), Edit nodes (A: anchors and handles, corner/smooth, add and
  delete points), Hand (H or space), Pen (P: click corners, drag curves, click the first node to
  close), Pencil (B: freehand smoothed into curves), Rectangle (R), Ellipse (E), Star (S), Line (L),
  Eyedropper (I).
- Move, scale and rotate with handles; flip; marquee select; double-click to enter a group, again
  to edit a path's nodes; arrow keys nudge (shift: 10 px).
- ⌘C ⌘X ⌘V copy, cut, paste; ⌘D duplicate; ⌘G group, ⇧⌘G ungroup; ⌘] ⌘[ forward and back
  (with ⇧: to front, to back); ⌘A select all; ⌘0 fit; Delete.
- Layers panel: drag to reorder, rename, lock, hide.
- Properties: transform, opacity and blend, fill (none, solid, linear, radial with stops), stroke
  (width, dash, caps, joins), fill rule (non-zero or even-odd), align, convert shapes to paths,
  live boolean groups, switch children.
- Import SVG (also by drag and drop), **Trace image** (colours, detail, drop background), export SVG
  or PNG, save SVG into the project.
- For rigged drawings: a **rig bar** (pick a clip or "Rest pose (edit)", play, step, scrub), a bones
  overlay, **parameter sliders**, and an **Analyze** button that shows the same warnings as
  `rig analyze`. Posing with sliders is a preview: it does not change the art.

Not in the editor yet (do these with the rig CLI): placing bones, pose mode, weight painting, a
keyframe timeline or graph editor, lattice deformers, lip sync from audio.

## Working well alongside the user

- **Read before you write.** `{{VECTOR}} info <file>` (structure) and `{{RIG}} info <file>` (rig).
  Find nodes by the ids in the studio context.
- **Keep ids.** Bones, skins, switches, params and clips refer to node ids. Renaming or replacing a
  node breaks them silently. Change a node in place.
- **Keep anchor counts on skinned or shaped paths.** `skin.weights` has one row per anchor, and blend
  shapes must match the path's anchors. If you must redraw a skinned path, `skin` it again
  afterwards; if it has `shapes`, redraw those too.
- **Locked nodes are the user's.** Don't change a node with `locked: true` unless asked.
- **One clean write.** Build the whole change, then save once. For many edits, write a small Node
  script that loads the JSON, edits it and writes it back; for rig changes, one `rig apply` list.
- **Show your check.** Render to `.studio/tmp/` (not the asset folders), look at it, and fix what
  reads badly before you answer.
