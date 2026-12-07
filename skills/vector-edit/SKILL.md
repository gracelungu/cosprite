---
name: vector-edit
description: Use when the user asks to change a vector drawing they have open or selected in cosprite's vector editor (recolour, reshape, move, add or remove parts, booleans, mouth or eye swaps, import or export SVG), so the edit is surgical, keeps ids, and does not break an existing rig or animation.
---

# Edit a vector drawing alongside the user

The user is looking at the drawing in Draw → Vector and sees every save at once. Background:
the `vector-handbook` skill; what the editor offers and the studio context you receive:
`.claude/skills/vector-handbook/references/editor.md`.

## 1. Find exactly what to change

- The prompt's `[Studio context: …]` names the open file (`open=`), the selected nodes
  (`selected=Name (id x)`), the group the user is inside, and the clip and frame on screen.
  "This", "it", "here" refer to those.
- Read the structure: `{{VECTOR}} info <file>`; if it is rigged, also `{{RIG}} info <file>` (which
  nodes are bound or skinned, which switches the face roles use, which params drive what).
- If the request is ambiguous ("make it nicer"), change the selection only and say what you chose.

## 2. Change it without breaking anything

- **Edit nodes in place, keep their ids.** Bones, skins, switches, params, clips and the user's
  memory all refer to ids. Never delete and re-create a node to change it.
- **Skinned paths** (`skin` in `rig info`): their weight rows match the anchor count. Moving anchors
  is fine; adding or removing anchors breaks the skin. If you must redraw one, run
  `{ "op": "skin", "node": "<id>", "bones": [same bones] }` again afterwards.
- **Paths with blend shapes** (`shapes`): every shape must keep the same anchors as `d`. Move the
  same anchors in the shapes too, or redraw them.
- **Switches**: add a new mouth or eye drawing as a new child named for its state; don't rename
  children the face roles point at (`rig info` → roles.face).
- **Locked nodes** (`locked: true`) belong to the user. Leave them unless asked.
- **Colours**: change paints, keep gradient geometry. Recolouring a whole character usually means a
  palette map (old hex → new hex) over every node: do it in a script so nothing is missed.
- **Order**: paint order is array order (first is bottom). Move nodes within their parent array.
- **Booleans**: prefer a live `boolean` group (children stay editable) over baking a new path,
  unless the user wants one flat shape.
- Rest pose vs animation: art edits change the rest pose for every clip. To change a pose only in
  one clip, key it with `rig-animate`, not by moving art.

## 3. Write once, check, say what changed

- For more than a couple of edits, write a short Node script: read the JSON, change it, write it
  back. One save means one undo step for the user.
- `{{VECTOR}} validate <file>`; if rigged, `{{RIG}} info <file>` must show no new errors.
- Render the area you changed: `{{VECTOR}} render <file> .studio/tmp/edit.png --width 900`, and for
  a rigged drawing one frame of a clip: `{{RIG}} render <file> .studio/tmp/pose.png --clip <id>
  --frame <n>`. Open them and fix anything off.
- Tell the user in a line which nodes you changed, by name.

SVG round trips: `{{VECTOR}} to-svg <file> out.svg` and `{{VECTOR}} from-svg in.svg out.vector.json`.
Importing an SVG into an existing drawing: convert it, then add its nodes as a new group (fresh
ids) in the open document.
