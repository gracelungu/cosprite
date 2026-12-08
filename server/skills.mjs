// Skills: SKILL.md folders from ~/.claude/skills and <workspace>/.claude/skills, plus the
// built-in sprite skills and the bundled skill folders (skills/) this app seeds into the workspace
// on startup.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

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
    'ai-sprite-sheet': {
      description: 'Use when the user wants a sprite, sprite sheet, animation or character generated with an AI image or video model (fal, OpenAI, Gemini, Replicate), or wants generated frames sliced, cleaned, reordered, flipped, retimed or edited.',
      body: `# AI sprite sheets (image and video generation)

cosprite can call image and video models and turn what they make into clean pixel sprites. You run
it through the CLI from the project folder. Every command writes files the user sees live.

${fmt}

## 0. Check the providers
\`node "${cli}" providers\` lists fal, OpenAI, Gemini, Codex and Replicate, which are ready, and the
default models. **Codex** needs no key: it draws with OpenAI's image model through the user's Codex
CLI and ChatGPT sign-in (\`--provider codex\`). If nothing is ready, stop and tell the user to add a
key in cosprite (**Sprite settings** under the chat box, then **Providers**), install Codex, or to set FAL_KEY / OPENAI_API_KEY / GEMINI_API_KEY / REPLICATE_API_TOKEN.
Never ask the user to paste a key into the chat. Generations cost the user money: make one
generation per request, never loop retries, and say which provider and model you used.

**If you are Codex** (running in its sandbox), \`gen\` cannot start a second Codex or reach the
network. Draw the sheet with your built-in \`image_gen\` tool, copy it into \`generated/\`, then run
\`node "${cli}" slice <sheet.png> <out.sprite.json> --frame-size 64 --colors 32\`.

**Transparent backgrounds, strictly.** Every sprite, sheet, turnaround and frame edit must come out
with a fully transparent background: say so in any prompt you write, never pass \`--keep-bg\`, and
if a result still has a coloured background run \`node "${cli}" remove-bg <sprite>\`.

**Full-size animations from a picture.** The editor's **Image** tab plays a sheet as an animation
without pixelating it. Its frames live next to the picture in \`<name>.anim.json\`:
\`{"format":"cosprite/image-anim@1","image":"generated/x.png","fps":8,"loop":true,"anchor":"bottom",
"frames":[{"x":0,"y":0,"w":256,"h":256}, …]}\` (rectangles on the picture in play order, optional
\`"ms"\` per frame). Write or edit that file when the user wants the sheet itself animated, reordered
or retimed; make a \`.sprite.json\` only when they want pixel art.

**Generations are slow.** A sheet takes 20–90 s, Codex up to a few minutes, a video 2–6 minutes. Run
\`gen\` commands with a long command timeout (10 minutes; in Claude Code pass \`timeout: 600000\` to
Bash) and never start a second copy while one is running.

## 1. Generate
The user asks for sprites in the chat. When their message starts with a \`[Sprite settings: …]\` line,
use the generation type and flags it gives (they picked them in the app); otherwise pick sensible ones.
- **Sprite sheet** (prompt, plus references to stay on-model):
  \`node "${cli}" gen sheet "a knight walking, side view" characters/knight-walk.sprite.json --frames 8 --ref characters/knight.sprite.json\`
- **Character turnaround** (one frame and tag per view):
  \`node "${cli}" gen turnaround "a fox ranger" characters/fox.sprite.json --views front,side,back\`
- **Animate with video** (Sprite Studio's Pro mode: start frame → video → frames). Best for smooth
  motion; slower and pricier:
  \`node "${cli}" gen animate "swings the sword overhead" characters/knight-attack.sprite.json --ref characters/knight.sprite.json --frames 12 --seconds 4\`
- **Edit one frame** with the image model ("close the eyes", "make the blade glow"):
  \`node "${cli}" gen edit-frame characters/knight-walk.sprite.json 3 "raise the shield higher"\`
- **Plain image** (concept, reference, base frame): \`node "${cli}" gen image "…" [out.png]\`
Options that matter: \`--frame-size 64\` (longest side in pixels, the pixel-art scale), \`--colors 32\`
(palette limit), \`--fps 8\`, \`--style "…"\`, \`--provider fal --model <id>\` to pick a model.
Backgrounds are always removed. Raw generations are kept in \`generated/\`.
If the user has an image or video MCP connector instead, generate with it, save the file into the
project, then import it with \`slice\` or \`from-video\` below.

## 2. Import sheets and clips that already exist
- \`node "${cli}" slice generated/sheet.png characters/x.sprite.json\` finds every sprite (auto);
  add \`--cols 4 --rows 2\` for an exact grid.
- \`node "${cli}" from-video clip.mp4 characters/x.sprite.json --frames 12 --start 0.5 --end 2.5\`

## 3. Fix the frames (you have full control)
\`\`\`sh
node "${cli}" frames <file> order 0,2,1,3       # reorder; leave out to drop, repeat to hold
node "${cli}" frames <file> move 5 0
node "${cli}" frames <file> reverse 2-5
node "${cli}" frames <file> delete 6,7
node "${cli}" frames <file> duplicate 3 --times 2
node "${cli}" frames <file> flip all --axis h     # face the other way
node "${cli}" frames <file> fps 10
node "${cli}" align <file>                        # same baseline: no jitter
node "${cli}" remove-bg <file> --tolerance 30
\`\`\`
Frames are numbered from 0. Edit the JSON directly for pixel fixes, tags and pivot.

## 4. Check before you finish
Render the strip and look at it: \`node "${cli}" render <file> .studio/tmp/check.png --sheet --scale 4\`.
Look for: frames out of order, a frame that is a different character, cut-off limbs, leftover
background specks, jitter. Fix with the commands above, or edit-frame one bad frame rather than
regenerating the whole sheet. Then tell the user what you made, how many frames, and the cost
drivers you used (provider, model, video or not).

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
    const file = path.join(dir, name, 'SKILL.md'), mfile = path.join(dir, name, MANIFEST);
    const text = `---\nname: ${name}\ndescription: ${JSON.stringify(s.description)}\n---\n\n${s.body}`;
    let cur = null, shipped = null;
    try { cur = await fsp.readFile(file, 'utf8'); } catch {}
    try { shipped = JSON.parse(await fsp.readFile(mfile, 'utf8')).files?.['SKILL.md'] || null; } catch {}
    // Update the copy when it is missing or still exactly as shipped (the manifest's hash), or for
    // ai-sprite-sheet copies from before the manifest (that skill never shipped in a release).
    // A user's own edits are kept; only CLI paths in them are refreshed.
    const preManifest = !shipped && cur != null && name === 'ai-sprite-sheet' && cur.includes('# AI sprite sheets (image and video generation)');
    if (cur == null || cur === text || preManifest || (shipped && sha(cur) === shipped)) {
      await fsp.mkdir(path.dirname(file), { recursive: true });
      if (cur !== text) await fsp.writeFile(file, text);
      await fsp.writeFile(mfile, JSON.stringify({ files: { 'SKILL.md': sha(text) } }, null, 2) + '\n');
    } else await refreshSkill(file, cli);
  }
  await seedBundledSkills(dir, appDir);
  // Codex-only skills go where Codex finds project skills natively (<project>/.agents/skills).
  await seedBundledSkills(path.join(root, '.agents', 'skills'), appDir, CODEX_BUNDLED_DIR);
}

// ---------------------------------------------------------------------------------------
// Bundled skill folders (skills/<name>/SKILL.md plus references), shipped with the app.
//
// They are copied into every project with {{VECTOR}}, {{RIG}} and {{APP}} filled in. A manifest
// (.cosprite-skill.json) records the hash of each file as shipped, so a later app version updates
// the files the user has not edited and leaves their own edits alone.

export const BUNDLED_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'skills');
/** Skills only Codex can use (it has a built-in image_gen tool), seeded into <project>/.agents/skills. */
export const CODEX_BUNDLED_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'skills-codex');
const MANIFEST = '.cosprite-skill.json';
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

/** Text the vector and rig skills shipped with before they became folders (2026-12, branch vector-rig). */
const LEGACY_MARKERS = {
  'vector-art': "Draw editable vector art the user can keep working on in cosprite's Vector mode.",
  'vector-trace': '# Trace an image into vectors\n\nVector drawings are `*.vector.json` files',
  'rig-animate': 'The rig lives inside the `.vector.json` (`rig` and `clips`). Never hand-edit it: send ops to the\nrig CLI',
};

export function renderSkillText(text, appDir) {
  return text
    .replace(/\{\{VECTOR\}\}/g, `node "${path.join(appDir, 'bin', 'vector.mjs')}"`)
    .replace(/\{\{RIG\}\}/g, `node "${path.join(appDir, 'bin', 'rig.mjs')}"`)
    .replace(/\{\{APP\}\}/g, appDir);
}

async function filesUnder(dir, base = dir) {
  const out = [];
  for (const e of await fsp.readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...await filesUnder(p, base));
    else if (e.isFile() && !e.name.startsWith('.')) out.push(path.relative(base, p));
  }
  return out.sort();
}

export async function seedBundledSkills(dir, appDir, from = BUNDLED_DIR) {
  for (const e of await fsp.readdir(from, { withFileTypes: true }).catch(() => [])) {
    if (!e.isDirectory() || !fs.existsSync(path.join(from, e.name, 'SKILL.md'))) continue;
    const name = e.name, src = path.join(from, name), dst = path.join(dir, name);
    const mfile = path.join(dst, MANIFEST);
    let manifest = null;
    try { manifest = JSON.parse(await fsp.readFile(mfile, 'utf8')); } catch {}
    const shipped = manifest?.files || {};
    const next = {};
    for (const rel of await filesUnder(src)) {
      const text = renderSkillText(await fsp.readFile(path.join(src, rel), 'utf8'), appDir);
      const file = path.join(dst, rel);
      let cur = null;
      try { cur = await fsp.readFile(file, 'utf8'); } catch {}
      const legacy = !manifest && rel === 'SKILL.md' && cur != null && LEGACY_MARKERS[name] && cur.includes(LEGACY_MARKERS[name]);
      if (cur == null || cur === text || legacy || (shipped[rel] && sha(cur) === shipped[rel])) {
        if (legacy) await fsp.writeFile(file + '.bak', cur);
        if (cur !== text) { await fsp.mkdir(path.dirname(file), { recursive: true }); await fsp.writeFile(file, text); }
        next[rel] = sha(text);
      } else {
        // edited by the user: keep it, but still fix CLI paths if the app folder moved
        if (rel.endsWith('.md')) await refreshSkill(file, path.join(appDir, 'bin', 'sprite.mjs'));
        if (shipped[rel]) next[rel] = shipped[rel];
      }
    }
    await fsp.writeFile(mfile, JSON.stringify({ source: 'cosprite', files: next }, null, 2) + '\n');
  }
}
