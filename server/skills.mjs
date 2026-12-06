// Skills: SKILL.md folders from ~/.claude/skills and <workspace>/.claude/skills, plus the
// built-in sprite skills this app seeds into the workspace on startup.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

export function parseFrontmatter(text) {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  const meta = {};
  if (!m) return { meta, body: text };
  for (const line of m[1].split(/\r?\n/)) {
    const kv = line.match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
    if (!kv) continue;
    let v = kv[2].trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1).replace(/\\"/g, '"');
    meta[kv[1]] = v;
  }
  return { meta, body: text.slice(m[0].length) };
}

async function scan(dir, source) {
  const out = [];
  const entries = await fsp.readdir(dir, { withFileTypes: true }).catch(() => []);
  for (const e of entries) {
    if (!e.isDirectory() && !e.isSymbolicLink()) continue;
    const file = path.join(dir, e.name, 'SKILL.md');
    let text;
    try { text = await fsp.readFile(file, 'utf8'); } catch { continue; }
    const { meta, body } = parseFrontmatter(text);
    out.push({ name: meta.name || e.name, description: meta.description || '', source, path: file, body: body.trim() });
  }
  return out;
}

/**
 * The skills cosprite ships (seeded into <project>/.claude/skills) plus any the project adds.
 * Personal skills in ~/.claude/skills stay available to Claude natively but aren't listed here.
 */
export async function listSkills(root) {
  return (await scan(path.join(root, '.claude', 'skills'), 'workspace')).sort((a, b) => a.name.localeCompare(b.name));
}

// ---------------------------------------------------------------------------------------
// Built-in skills

function builtins(cli) {
  const vcli = path.join(path.dirname(cli), 'vector.mjs');
  const rcli = path.join(path.dirname(cli), 'rig.mjs');
  const docs = path.join(path.dirname(path.dirname(cli)), 'docs', 'vector-and-rig.md');
  const vfmt = `Vector drawings are \`*.vector.json\` files in the \`cosprite/vector@1\` format described in
AGENTS.md: \`nodes\` drawn bottom (first) to top (last); node types group, path (SVG \`d\`), rect,
ellipse, star, boolean, switch and image; each with optional \`transform\`, \`fill\`, \`stroke\`, \`opacity\`.`;
  const vloop = `## Check your work
1. Write the file (JSON directly, or an SVG converted with \`node "${vcli}" from-svg in.svg out.vector.json\`).
2. \`node "${vcli}" info <file>\` for structure and problems.
3. \`node "${vcli}" render <file> .studio/tmp/check.png --width 800\` and look at the PNG with your
   Read tool. Fix what reads badly before you finish.
The editor shows every save live (Draw → Vector), so the user is watching. Prefer one clean write.`;
  const fmt = `Sprites are \`*.sprite.json\` files in the \`cosprite/sprite@1\` format described in
AGENTS.md: indexed palette (index \`00\` is always transparent), layers × frames of cels, one row
string per pixel row (\`width * 2\` hex chars), animation \`tags\` and per-frame \`duration\` in ms.`;
  const loop = `## Check your work
1. Write the file (JSON directly, or draw a PNG with Python and convert it with \`from-png\`).
2. \`node "${cli}" info <file>\` to validate size, layers, frames and colours.
3. \`node "${cli}" render <file> .studio/tmp/check.png --scale 8 --sheet\` and look at the PNG with
   your Read tool. Fix anything that reads badly before you finish.
The editor shows every save live, so the user is watching. Prefer one clean write over many.`;
  return {
    'pixel-sprite': {
      description: 'Use when drawing a new pixel-art sprite or redrawing one: limited palette, clean 1px outlines, a readable silhouette at 1x, written as a cosprite .sprite.json.',
      body: `# Pixel sprite

Draw a single sprite (one or more frames) that reads well at 1x in a game.

${fmt}

## Rules of thumb
- **Palette first.** Pick 4–12 colours before drawing: an outline colour, then 2–3 ramp steps per
  material (shadow, base, light). Shift hue along a ramp (cooler shadows, warmer lights) rather than
  only darkening. Reuse the workspace palette (e.g. the PICO/Sweetie-style colours in existing
  sprites) when the user wants things to match.
- **Silhouette.** Block in the shape with one flat colour first. If it is not recognisable as a
  solid blob, fix the shape before shading.
- **Outlines.** 1px, darkest colour, no doubled pixels on curves (keep lines "pixel perfect":
  steps of 1-2-3, never jaggy L-corners). Inner lines can use a dark ramp colour instead of black.
- **Light** from the top-left by default. One highlight cluster, one shadow side.
- **No noise.** Avoid single stray pixels and pillow shading (shading that follows the outline
  all round). No anti-aliasing unless asked.
- **Size.** Common sizes: 16×16, 24×24, 32×32, 48×48. Leave a 1px margin and set \`pivot\` to the
  feet (bottom centre) for characters.
- Name layers meaningfully (\`body\`, \`outline\`, \`shadow\`) when you use more than one.

${loop}
`,
    },
    'animation-cycle': {
      description: 'Use when animating a sprite: idle, walk, run or attack cycles with key poses, tags and per-frame timing in a cosprite .sprite.json.',
      body: `# Animation cycle

Build or extend an animation inside a sprite: frames, per-frame timing and tags.

${fmt}

## Cycles that read well
| Cycle  | Frames | Timing (ms) | Notes |
|--------|--------|-------------|-------|
| idle   | 2–4    | 150–250     | breathing: body moves 1px down/up, head lags a frame |
| walk   | 4–8    | 90–120      | contact, down, passing, up; arms swing opposite to legs |
| run    | 6–8    | 70–90       | lean forward, longer stride, both feet off the ground once |
| attack | 3–6    | anticipation 120, strike 50–70, hold 120, recover 100 | big pose changes, smear frame on the strike |
| hit    | 2–3    | 60–100      | flash or squash, knock back 1–2px |

- **Keys first.** Draw the extreme poses, then the in-betweens.
- **Loop cleanly.** The last frame must lead into the first; never duplicate frame 1 at the end.
- **Squash and stretch** by 1px is plenty at small sizes. Keep total volume roughly constant.
- **Keep the pivot fixed** (feet on the same row) unless the character jumps.
- **Tags.** Add one tag per cycle: \`{ "name": "walk", "from": 0, "to": 5, "direction": "forward" }\`.
  Use \`"pingpong"\` for breathing idles. Several cycles can live in one sprite on different frames.
- Copy the previous frame's cel and change only what moves; it keeps the character on-model.

${loop}
Render the strip with \`--sheet\` to see every frame side by side.
`,
    },
    tileset: {
      description: 'Use when making tiles or a tileset: seamless 16x16 or 32x32 pixel tiles (grass, stone, water, walls) that wrap on every edge, as cosprite sprites.',
      body: `# Tileset

Make tiles that repeat without visible seams.

${fmt}

## Seamless tiles
- **Size:** 16×16 or 32×32 per tile. Set \`pivot\` to \`{ "x": 0, "y": 0 }\`.
- **Wrap every edge.** Whatever leaves the right edge must continue on the left; same for top and
  bottom. Check by rendering a 3×3 repeat (draw it with Python into \`.studio/tmp/\`) and looking at
  it, or mentally offset the tile by half its size.
- **Avoid a grid look.** Break up the tile with 2–3 detail clusters of different sizes, not evenly
  spaced dots. Keep contrast low inside the tile; save strong contrast for edges and tops.
- **Ramps.** 3–4 colours per material. Ground tiles: darker at the bottom, lighter "lip" on top.
- **Variants.** For larger areas make 2–4 variants of the base tile, plus edges/corners if asked
  (top edge, inner and outer corners). Put each tile in its own sprite under \`tiles/\`, or one tile
  per frame in a single sprite with a tag per family.
- Match existing tiles in \`tiles/\` (look at grass and stone) for palette and scale.

${loop}
`,
    },
    'sprite-from-reference': {
      description: 'Use when the user attaches an image or photo and wants it turned into a pixel sprite: reduce to a small size and palette, clean up by hand, write a cosprite .sprite.json.',
      body: `# Sprite from a reference image

Turn an attached image (the prompt lists its absolute path) into a clean pixel sprite.

${fmt}

## Steps
1. **Look** at the image with your Read tool. Describe the subject, its key shapes and colours in a
   sentence before drawing, and decide what to keep: the silhouette and 2–3 defining details.
2. **Pick a target size** (16, 24, 32 or 48 px tall) and a palette of 6–16 colours sampled from
   the image, then nudged to clean ramps.
3. **Downscale** with Python (PIL, nearest or box filter) to the target size, quantise to the
   palette, and save to \`.studio/tmp/ref-small.png\`. Treat this as a rough draft only.
4. **Clean up by hand:** redraw the outline as clean 1px lines, remove orphan pixels, fix the
   face/eyes (usually 1–2px each), and make sure the silhouette reads at 1x.
5. Convert with \`node "${cli}" from-png <png> <out.sprite.json>\` or write the JSON directly.
   Remove the background (transparent index 00); use \`--key "#rrggbb"\` for a flat background.
6. If the user wants it animated, follow the animation-cycle skill afterwards.

${loop}
`,
    },

    'vector-art': {
      description: 'Use when drawing vector art (characters, props, icons, backgrounds) as a cosprite .vector.json: layered shapes and bezier paths with fills, strokes and gradients, grouped so it can be rigged later.',
      body: `# Vector art

Draw editable vector art the user can keep working on in cosprite's Vector mode.

${vfmt}

## How to build a good drawing
- **Plan the layers** like a cut-out puppet even if nobody asked for animation: one group per body
  part (head, torso, upper arm, forearm, hand, thigh, shin, foot), named, drawn bottom to top.
  Overlapping joints (a round shoulder under the sleeve, a knee under the shin) keep it riggable.
- **Shapes before paths.** Use \`rect\`, \`ellipse\` and \`star\` for simple forms and paths for the rest.
  Write curves with \`C\` commands; 4–12 anchors per shape is plenty. Smooth anchors keep their two
  handles in a straight line.
- **Paint.** Pick a small palette first (base, shadow, light per material, one dark line colour).
  Use a stroke for outlines (\`width\` 3–8 at 1080 px) with round joins, or no stroke for a flat look.
  Gradients are in the node's own coordinates: \`{ "type": "linear", "x1", "y1", "x2", "y2", "stops": [[0, "#hex"], [1, "#hex"]] }\`.
- **Booleans.** For cut-outs and merged silhouettes use a \`boolean\` node (op union, subtract,
  intersect, exclude) around the shapes: it stays editable. Even-odd \`fillRule\` makes holes in one path.
- **Swaps.** Mouths, eyes and hands that change drawing go in a \`switch\` node whose children are named
  for each state (\`rest\`, \`A\`, \`O\`, \`MBP\` …, or \`open\`/\`half\`/\`closed\`).
- Keep ids short and meaningful (\`head\`, \`arm_l\`): the rig and the user both refer to them.

${vloop}
`,
    },
    'vector-trace': {
      description: 'Use when the user attaches an image and wants it traced or redrawn as vectors: automatic colour tracing into layered paths, then clean-up into a tidy cosprite .vector.json.',
      body: `# Trace an image into vectors

${vfmt}

## Steps
1. **Look** at the image (the prompt lists its absolute path) and decide how many flat colours carry
   it (usually 4–12) and whether the background should go.
2. **Trace:** \`node "${vcli}" trace <image> <out.vector.json> --colors 8 [--drop-background]\`.
   Raise \`--colors\` for more detail, raise \`--min-area\` to drop specks, lower \`--tolerance\` for
   tighter curves, \`--corners 45\` keeps more sharp corners.
3. **Render and compare** (\`render\` below) with the original side by side. Re-run with other settings
   rather than hand-fixing hundreds of anchors.
4. **Tidy up** for the user: name the layers by what they show (\`hair\`, \`skin\`, \`shirt\`), delete
   leftover specks, and group parts that belong together. If it will be animated, redraw joints as
   separate overlapping pieces (see the vector-art skill) instead of keeping one flat trace.
5. Place it where the user is working: a new file, or (if they had a drawing open) add the traced
   group to that document's \`nodes\`.

${vloop}
`,
    },
    'rig-animate': {
      description: 'Use when rigging or animating a vector character: bones, IK, skinning, mouth and eye swaps, springy hair, parameters, and clips (walk, talk, wave, takes) in a chosen style such as limited TV animation, all through the cosprite rig CLI.',
      body: `# Rig and animate a vector character

The rig lives inside the \`.vector.json\` (\`rig\` and \`clips\`). Never hand-edit it: send ops to the
rig CLI, which checks every op and applies the list atomically (nothing changes if one fails).

\`\`\`sh
node "${rcli}" info  <doc.vector.json>                 # bones, roles, IK, params, clips, warnings
node "${rcli}" ops                                     # every op, motion, style and ease
node "${rcli}" apply <doc.vector.json> ops.json        # or pipe JSON to "-"; --dry to test
node "${rcli}" sheet <doc> .studio/tmp/walk.png --clip walk --every 2   # look at the frames
node "${rcli}" analyze <doc> --clip walk               # timing, pops, foot slide, twinning, loop seam
node "${rcli}" render <doc> exports/walk.mp4 --clip walk   # .mp4, .gif, a PNG, or a folder of PNGs
\`\`\`
Full reference: \`${docs}\`. A complete worked example (art, rig, face, springs, seven clips):
\`${path.join(path.dirname(path.dirname(cli)), 'samples', 'rig-demo', 'build-pim.mjs')}\`.

## Order of work
1. **Art first.** One group or path per part, drawn in the rest pose (arms down or in an A pose).
2. **Skeleton.** For a person or animal standing up, \`autoRig\` from landmarks (document coordinates):
   \`{ "op": "autoRig", "facing": "front"|"side", "landmarks": { "ground": 980, "hips": [x,y], "chest": [x,y], "neck": [x,y], "headTop": [x,y],
   "shoulder_l": [x,y], "elbow_l": [x,y], "wrist_l": [x,y], "hand_l": [x,y], "hip_l": [x,y], "knee_l": [x,y], "ankle_l": [x,y], "toe_l": [x,y], … the same with _r } }\`
   (_l is the character's left, on the right of the picture when it faces you).
   It makes the bones, IK legs with foot controls, and roles. Otherwise \`addBone\` with \`head\`/\`tail\` points.
3. **Attach art.** \`bind\` rigid parts (\`{ "op": "bind", "node": "head", "bone": "head" }\`) and \`skin\`
   bending paths with automatic weights (\`{ "op": "skin", "node": "shirt", "bones": ["spine", "hips"] }\`).
   Only skin a path to the bones it should follow.
4. **Face.** Mouth and eye \`switch\` nodes, then \`setRoles\` with
   \`face: { blink: { target: "switch:eyes.active", open: "open", half: "half", closed: "closed" }, mouth: { target: "switch:mouth.active", visemes: { rest: "rest", A: "A", O: "O", MBP: "MBP", … } }, brows: "param:brows" }\`.
   \`addParam\` for sliders that drive several channels (head turn, look direction).
5. **Secondary motion.** \`addSpring\` on chains of hair, ears, tails, cloth (stiffness 100–160, damping 6–9).
6. **Animate** with library motions, then style them:
   \`{ "op": "motion", "clip": "talk", "type": "talk", "text": "Hello there!", "style": "limited-tv" }\`,
   \`{ "op": "motion", "clip": "talk", "type": "blink", "mode": "add" }\`. Motions: idle, breathe, blink,
   talk, walk, wave, nod, headTurn, shrug, jump, take, point. Styles: limited-tv (held poses on twos,
   the face does the acting), full, snappy, rubber-hose, anime-limited.
   Hand keys go through \`setKeys\` on channels such as \`bone:head.rotation\`, \`param:head_turn\`,
   \`switch:mouth.active\`, \`shape:mouth.smile\` with eases (slowIn, slowOut, snap, overshoot …).
7. **Check like an animator.** Look at a sheet and run \`analyze\`; fix every warning (pops, foot
   slide, twins, loop seams, IK overstretch) before you render the final video.

The editor shows the rig live: the user can pick a clip in the rig bar and scrub it while you work.
`,
    },
  };
}

/**
 * A seeded skill may be edited by the user, so it is never rewritten wholesale. But it names the
 * `sprite` CLI by absolute path and the file format by ID: when the app folder moves (or the IDs
 * change, as in the Sprite Studio → cosprite rename) fix just those references in place.
 */
export async function refreshSkill(file, cli) {
  const text = await fsp.readFile(file, 'utf8');
  const next = text
    .replace(/node "([^"]*\/bin\/sprite\.mjs)"/g, (m, p) => (p === cli || fs.existsSync(p) ? m : `node "${cli}"`))
    .replace(/node "([^"]*\/bin\/(vector|rig)\.mjs)"/g, (m, p, name) => { const want = path.join(path.dirname(cli), name + '.mjs'); return p === want || fs.existsSync(p) ? m : `node "${want}"`; })
    .replace(/sprite-studio\/(sprite|scene)@1/g, 'cosprite/$1@1')
    .replace(/Sprite Studio/g, 'cosprite');
  if (next !== text) await fsp.writeFile(file, next);
}

export async function seedSkills(root, appDir) {
  const cli = path.join(appDir, 'bin', 'sprite.mjs');
  const dir = path.join(root, '.claude', 'skills');
  for (const [name, s] of Object.entries(builtins(cli))) {
    const file = path.join(dir, name, 'SKILL.md');
    if (fs.existsSync(file)) { await refreshSkill(file, cli); continue; }
    await fsp.mkdir(path.dirname(file), { recursive: true });
    await fsp.writeFile(file, `---\nname: ${name}\ndescription: ${JSON.stringify(s.description)}\n---\n\n${s.body}`);
  }
}
