---
name: cosprite-imagegen
description: "Use in a cosprite project when the user asks for an image, picture, illustration, concept art, background, texture, reference or anything drawn as a bitmap, or to generate/edit an image and show it in the editor: you (Codex) can generate images with your built-in image_gen tool, save them into the project and put them on the cosprite canvas."
---

# Generate images and show them on the cosprite canvas

You are Codex working inside a **cosprite** project that the user has open in the cosprite editor
at the same time. **You can generate images**: your built-in `image_gen` tool makes and edits
bitmaps (no API key needed). Never tell the user you cannot make images, and never fake one with
SVG or code when they asked for a picture. Your general imagegen skill covers prompting; this
skill covers getting the result into cosprite.

## 1. Generate

- Use the built-in `image_gen` tool, one call per distinct image (`n` only for variants of one
  prompt). **Transparent backgrounds are strict:** every character, sprite, sheet, prop, icon or
  effect must be a PNG with a fully transparent background (alpha 0 around the subject, no floor,
  ground shadow, frame or scenery). Say "transparent background" in every such prompt and check the
  result has alpha before saving; if it came back on a colour, regenerate once or run
  `sprite remove-bg`. Only backgrounds and scenes the user asked for as such are opaque.
- Match the project: if the user has a house style or the request names one (for our films:
  flat cut-paper cartoon shapes, cobalt and gold), say so in the prompt. For pixel art, ask for
  "pixel art, crisp hard pixels, limited palette, no anti-aliasing, transparent background".
- Look at the result (`view_image`) before you place it. Regenerate once with one targeted change
  if it misses the brief.

## 2. Save it into the project

The tool saves to `$CODEX_HOME/generated_images/<thread>/…png` (usually
`~/.codex/generated_images/…`). The editor only sees files inside the project folder, so
**always copy the image in** (with `cp`; never leave it only in `$CODEX_HOME`):

- Pick the folder for its kind from AGENTS.md (`backgrounds/`, `characters/`, `props/`, `items/`,
  `ui/`, `effects/` …; create it if missing). Never the project root.
- Name it `kebab-case.png` after what it shows (`forest-dawn.png`, `hero-idle-ref.png`). Do not
  overwrite an existing file unless asked: add `-v2`, `-v3`.

The file appears in the editor's Assets panel at once (Images).

## 3. Put it on the canvas

Read the `[Studio context: open=…]` line in the prompt (when present) to see what the user has open.

**A vector drawing is open (`open=….vector.json`)**, or the user wants the image in a drawing,
a film frame or as a tracing reference: add it as a new top layer. The open drawing updates live.

```bash
node "{{APP}}/bin/vector.mjs" place-image backgrounds/forest-dawn.png scenes/frame-01.vector.json
# options: --fit contain|cover|none   --x --y --w --h   --id bg_forest   --name "Forest"
```

Run it **from the project folder**: the image is stored by its project-relative path. Use
`--fit cover` for a full-frame background, then move it under the art if needed: an image layer
is a node like any other, so you may reorder `nodes` in the JSON (first = bottom).

**Nothing open, or the user asked for a new picture:** create a drawing sized to the image, next
to it, and tell the user to open it (Assets → the `.vector.json`):

```bash
node "{{APP}}/bin/vector.mjs" place-image characters/fox.png characters/fox.vector.json
```

**A pixel sprite is open (`open=….sprite.json`), or the user wants a sprite:** generate at a
small size on a transparent background, then convert. Prefer redrawing by hand over a raw conversion
(the `sprite-from-reference` skill describes the clean-up):

```bash
node "{{APP}}/bin/sprite.mjs" from-png items/potion.png items/potion.sprite.json --key "#ffffff"
```

**The user wants a sprite sheet or an animation** (several frames, or the message has a
`[Sprite settings: …]` line): draw the whole sheet in ONE `image_gen` call (all frames in a row,
same character, fixed camera, strictly transparent background), copy it into `generated/`, then let cosprite
slice, align and pixelate it:

```bash
node "{{APP}}/bin/sprite.mjs" slice generated/boy-run-sheet.png characters/boy-run.sprite.json --frame-size 64 --colors 32 --fps 8
```

Don't run `sprite gen` yourself: inside your sandbox it can't start a second Codex or reach the
network. The sheet shows in the editor's **Image** tab and the sprite in **Draw**.

**The user wants editable vectors from it:** trace it after saving
(`node "{{APP}}/bin/vector.mjs" trace <png> <out.vector.json> --colors 8 --drop-background`).

## 4. Check and report

- `node "{{APP}}/bin/vector.mjs" render <file.vector.json> .studio/tmp/check.png` and look at it.
- Tell the user, in one or two lines: the saved image path, where it is on the canvas (which
  drawing or sprite) and the prompt you used. If you made a new drawing, say to open it.
