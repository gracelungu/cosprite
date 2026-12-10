import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { PNG } from 'pngjs';
import {
  parseSprite, compositeFrame, stringifySprite, createSprite, spriteFromRGBA, pack,
} from '../shared/spritefmt.js';

export const ASSET_EXT = ['.sprite.json', '.scene.json', '.png', '.gif', '.json', '.md'];

/** Resolve a workspace-relative path safely. Throws on escape attempts. */
export function resolveIn(root, rel = '') {
  const clean = String(rel).replace(/\\/g, '/').replace(/^\/+/, '');
  if (clean.includes('\0')) throw Object.assign(new Error('bad path'), { status: 400 });
  const abs = path.resolve(root, clean);
  if (abs !== root && !abs.startsWith(root + path.sep)) throw Object.assign(new Error('path outside workspace'), { status: 400 });
  // A symlink inside the project must not lead outside it.
  let real = null;
  try { real = fs.realpathSync(abs); } catch { try { real = path.join(fs.realpathSync(path.dirname(abs)), path.basename(abs)); } catch {} }
  if (real) {
    let rootReal = root; try { rootReal = fs.realpathSync(root); } catch {}
    if (real !== rootReal && !real.startsWith(rootReal + path.sep)) throw Object.assign(new Error('path outside workspace'), { status: 400 });
  }
  return abs;
}

export function kindOf(name) {
  const n = name.toLowerCase();
  if (n.endsWith('.sprite.json')) return 'sprite';
  if (n.endsWith('.scene.json')) return 'scene';
  if (n.endsWith('.vector.json')) return 'vector';
  const ext = n.split('.').pop();
  for (const [kind, exts] of Object.entries(KINDS)) if (exts.includes(ext)) return kind;
  return 'file';
}

/** File extensions per asset kind. The UI picks a preview for each kind. */
export const KINDS = {
  image: ['png', 'gif', 'jpg', 'jpeg', 'webp', 'bmp'],
  vector: ['svg'],
  aseprite: ['aseprite', 'ase'],
  audio: ['wav', 'mp3', 'ogg', 'oga', 'm4a', 'aac', 'flac', 'opus'],
  tracker: ['xm', 'mod', 'it', 's3m', 'mptm'],
  video: ['mp4', 'webm', 'mov', 'm4v'],
  palette: ['gpl', 'hex', 'pal', 'act'],
  font: ['ttf', 'otf', 'woff', 'woff2', 'fnt', 'bdf'],
  tilemap: ['tmx', 'tmj', 'tsx', 'tsj', 'ldtk'],
  atlas: ['atlas'],
  model: ['glb', 'gltf', 'obj', 'vox'],
  text: ['md', 'txt', 'csv', 'tsv', 'json', 'yaml', 'yml', 'yarn', 'ink', 'xml', 'toml', 'ini', 'cfg'],
  code: ['tscn', 'tres', 'gd', 'gdshader', 'shader', 'glsl', 'hlsl', 'cs', 'prefab', 'unity', 'asset', 'mat', 'lua', 'js', 'ts', 'godot', 'import', 'uproject', 'yy', 'gml'],
};

/** A .json file that is really sprite-sheet data (TexturePacker / Aseprite export). */
async function sniffJson(abs) {
  try {
    const fh = await fsp.open(abs, 'r');
    const { buffer, bytesRead } = await fh.read(Buffer.alloc(4096), 0, 4096, 0);
    await fh.close();
    const head = buffer.toString('utf8', 0, bytesRead);
    return /"frames"\s*:/.test(head) && /"meta"\s*:|"image"\s*:/.test(head) ? 'atlas' : 'text';
  } catch { return 'text'; }
}

const HIDDEN = new Set(['.studio', '.git', 'node_modules', '.DS_Store', '.claude', '.codex']);

export async function listTree(root, rel = '') {
  const abs = resolveIn(root, rel);
  const entries = await fsp.readdir(abs, { withFileTypes: true }).catch(() => []);
  const out = [];
  for (const e of entries) {
    if (HIDDEN.has(e.name) || e.name.startsWith('.')) continue;
    const r = rel ? rel + '/' + e.name : e.name;
    if (e.isDirectory()) out.push({ name: e.name, path: r, type: 'dir', children: await listTree(root, r) });
    else {
      const st = await fsp.stat(path.join(abs, e.name)).catch(() => null);
      let kind = kindOf(e.name);
      if (kind === 'text' && e.name.toLowerCase().endsWith('.json')) kind = await sniffJson(path.join(abs, e.name));
      out.push({ name: e.name, path: r, type: 'file', kind, size: st?.size || 0, mtime: st?.mtimeMs || 0 });
    }
  }
  out.sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name, undefined, { numeric: true }) : a.type === 'dir' ? -1 : 1));
  return out;
}

export function encodePNG(pixels, w, h, scale = 1) {
  scale = Math.max(1, Math.min(32, scale | 0));
  const png = new PNG({ width: w * scale, height: h * scale });
  for (let y = 0; y < h * scale; y++) for (let x = 0; x < w * scale; x++) {
    const v = pixels[Math.floor(y / scale) * w + Math.floor(x / scale)];
    const p = (y * w * scale + x) * 4;
    png.data[p] = v & 255; png.data[p + 1] = (v >>> 8) & 255; png.data[p + 2] = (v >>> 16) & 255; png.data[p + 3] = v >>> 24;
  }
  return PNG.sync.write(png);
}

export function decodePNG(buf) {
  const png = PNG.sync.read(buf);
  return { width: png.width, height: png.height, data: png.data };
}

/** Render a sprite to PNG: one frame, or a horizontal strip of all frames. */
export function renderSprite(doc, { frame = 0, scale = 1, sheet = false } = {}) {
  if (!sheet) return encodePNG(compositeFrame(doc, Math.min(frame, doc.frames.length - 1)), doc.width, doc.height, scale);
  const n = doc.frames.length, W = doc.width * n, H = doc.height;
  const strip = new Uint32Array(W * H);
  for (let f = 0; f < n; f++) {
    const px = compositeFrame(doc, f);
    for (let y = 0; y < H; y++) for (let x = 0; x < doc.width; x++) strip[y * W + f * doc.width + x] = px[y * doc.width + x];
  }
  return encodePNG(strip, W, H, scale);
}

// ---------------------------------------------------------------------------------------
// Agent instructions written into the workspace so Claude Code and Codex know the formats.

export function agentGuide(appDir, meta, engine) {
  const cli = path.join(appDir, 'bin', 'sprite.mjs');
  const layout = engine ? Object.entries(engine.folders).map(([k, v]) => `- ${k}: \`${v}/\``).join('\n') : '';
  const project = meta && engine ? `
## This project: ${meta.name} (${engine.name})
Put every new asset in the folder for its kind. Create the folder if it is missing. Never drop
assets in the project root.
${layout}

Sources (\`.sprite.json\`, \`.scene.json\`) go in the art folders above. Exported PNGs, sprite
sheets and GIFs go in \`${engine.folders.exports}/\` (use \`node "${cli}" render <file> <out.png> --sheet\`).
${engine.notes}
` : '';
  return `# cosprite workspace
${project}
You are working inside a **cosprite** workspace: a pixel-art asset folder that the user has
open in the cosprite editor at the same time. Every file you write here shows up live in the
editor (the user sees your change immediately and can undo it), so prefer small, focused edits.

## Files
- \`*.sprite.json\` — a sprite: layers × frames of pixels, plus palette, animation tags and pivot.
- \`*.scene.json\` — a composition: sprites placed inside a game viewport (e.g. SNES 256×224).
- \`*.vector.json\` — a vector drawing (shapes, paths, gradients), optionally rigged and animated.
- \`*.png\` — plain images (references, exports). \`exports/\` holds exported sheets and GIFs.

## Sprite format (\`cosprite/sprite@1\`)
\`\`\`jsonc
{
  "format": "cosprite/sprite@1",
  "width": 16, "height": 16,
  "encoding": "indexed",              // or "rgba" (8 hex chars RRGGBBAA per pixel)
  "palette": ["#00000000", "#1a1c2cff", "#f4f4f4ff"],   // index 00 is ALWAYS transparent
  "layers": [{ "id": "body", "name": "Body", "visible": true, "opacity": 1 }],
  "frames": [{ "duration": 100 }, { "duration": 100 }], // ms per frame
  "tags": [{ "name": "idle", "from": 0, "to": 1, "direction": "forward", "color": "#0a84ff" }],
  "pivot": { "x": 8, "y": 15 },
  "cels": {
    "body": [                          // one entry per frame; null = empty cel
      ["0000010100000000", "...16 rows, each = width × 2 hex chars (palette index)..."],
      null
    ]
  }
}
\`\`\`
Rules: every row string is exactly \`width * 2\` characters (indexed) or \`width * 8\` (rgba); there are
exactly \`height\` rows per cel; \`cels\` has a key for every layer id and one entry per frame.
Layers are drawn bottom (first) to top (last). Keep palettes small and deliberate — this is pixel art.

## Scene format (\`cosprite/scene@1\`)
\`\`\`jsonc
{
  "format": "cosprite/scene@1",
  "viewport": { "preset": "snes", "width": 256, "height": 224 },
  "background": "#1d2b53", "grid": 16,
  "objects": [
    { "id": "o1", "name": "Hero", "sprite": "characters/hero.sprite.json",
      "x": 40, "y": 160, "scale": 1, "flipX": false, "flipY": false, "opacity": 1,
      "animation": "idle", "playing": true, "visible": true, "locked": false }
  ]
}
\`\`\`
\`x\`/\`y\` are the top-left of the sprite in viewport pixels; later objects draw on top.

## Helper CLI
Use the bundled CLI instead of hand-writing large pixel grids where it helps:
\`\`\`sh
node "${cli}" info   <file.sprite.json>                      # size, layers, frames, tags, palette
node "${cli}" render <file.sprite.json> [out.png] [--frame N] [--scale S] [--sheet]
node "${cli}" from-png <in.png> <out.sprite.json> [--frame-width W] [--frame-height H] [--frames N] [--duration MS] [--key "#rrggbb"]
node "${cli}" new <out.sprite.json> <width> <height> [--frames N]
\`\`\`
Sprite sheets, video and AI generation (see the ai-sprite-sheet skill for the full list):
\`\`\`sh
node "${cli}" slice <sheet.png> <out.sprite.json> [--cols C --rows R]   # cut + clean an AI or found sheet
node "${cli}" from-video <clip.mp4> <out.sprite.json> [--frames 12]
node "${cli}" frames <file> order|move|reverse|delete|duplicate|flip|fps …
node "${cli}" align <file> · remove-bg <file>
node "${cli}" providers                                                 # image/video models with keys
node "${cli}" gen sheet|turnaround|animate|image|edit-frame …           # costs the user money: one try per ask
\`\`\`
A good loop for drawing: write pixels (JSON directly, or draw a PNG with Python/PIL and convert with
\`from-png\`), then \`render ... --scale 8\` and look at the PNG to check your work before finishing.
Render previews to \`.studio/tmp/\` so they don't clutter the user's asset browser.

## Vector drawings (\`cosprite/vector@1\`)
The editor's Draw tab has a Pixel / Vector switch. Vector drawings are \`*.vector.json\`:
\`\`\`jsonc
{
  "format": "cosprite/vector@1", "width": 1080, "height": 1080, "background": "#ffffff", "fps": 24,
  "nodes": [                                   // bottom (first) to top (last)
    { "id": "body", "type": "group", "name": "Body", "transform": { "x": 0, "y": 0, "rotation": 0, "scaleX": 1, "scaleY": 1 },
      "children": [
        { "id": "torso", "type": "path", "d": "M500 400C560 390 600 420 600 500L590 700L490 700Z",
          "fill": { "type": "linear", "x1": 500, "y1": 400, "x2": 600, "y2": 700, "stops": [[0, "#4f7cf7"], [1, "#2e4fb0"]] },
          "stroke": { "paint": "#1d1d2b", "width": 5, "join": "round" } },
        { "id": "eye", "type": "ellipse", "cx": 520, "cy": 300, "rx": 14, "ry": 18, "fill": "#1d1d2b" }
      ] },
    { "id": "cut", "type": "boolean", "op": "subtract", "children": [ /* first shape minus the rest, stays editable */ ] },
    { "id": "mouth", "type": "switch", "active": "rest", "children": [ /* one child per mouth shape, named rest, A, O … */ ] }
  ],
  "rig": { /* bones, ik, constraints, springs, params, roles: write it with the rig CLI, not by hand */ },
  "clips": [ /* animation clips: made by the rig CLI */ ]
}
\`\`\`
Types: group, path (\`d\` = SVG path data), rect (x y w h rx), ellipse (cx cy rx ry), star (cx cy r1 r2
points), boolean (union | subtract | intersect | exclude), switch (shows the child named \`active\`), image.
A paint is \`"#hex"\`, \`{ "type": "solid", "color" }\`, or a linear/radial gradient in the node's own coordinates.

\`\`\`sh
node "${path.join(appDir, 'bin', 'vector.mjs')}" info|validate <file.vector.json>
node "${path.join(appDir, 'bin', 'vector.mjs')}" render <file.vector.json> [out.png] [--width W]
node "${path.join(appDir, 'bin', 'vector.mjs')}" from-svg <in.svg> <out.vector.json>      # and to-svg
node "${path.join(appDir, 'bin', 'vector.mjs')}" trace <image> <out.vector.json> [--colors 8] [--drop-background]
node "${path.join(appDir, 'bin', 'rig.mjs')}" ops | info | apply | render | sheet | analyze   # 2D rigging and animation
\`\`\`
Skills explain the craft: \`vector-handbook\` (how the system works, the full format and op reference, worked
examples), \`vector-art\` (draw), \`vector-trace\` (trace a picture), \`vector-edit\` (change an open drawing),
\`rig-build\` (bones and controls) and \`rig-animate\` (clips and timing). Render to \`.studio/tmp/\` and look at
the PNG before you finish.

## Editor context
The user's messages may start with a line like \`[Studio context: open=…, frame=…, layer=…]\`. That
tells you which asset and frame the user is looking at right now.
`;
}

const MARK = '# cosprite workspace';
// Guides written before the rename start with the old heading; they are still ours to rewrite.
const OLD_MARKS = ['# Sprite Studio workspace'];

/**
 * Write the agent guide. In a real game project we must not clobber the team's own AGENTS.md or
 * CLAUDE.md, so the guide lives in .studio/agent-guide.md and is only imported/linked from them.
 */
export async function ensureWorkspace(root, appDir, { seed = false, meta = null, engine = null } = {}) {
  await fsp.mkdir(path.join(root, '.studio', 'tmp'), { recursive: true });
  const guide = agentGuide(appDir, meta, engine);
  await fsp.writeFile(path.join(root, '.studio', 'agent-guide.md'), guide);
  const agentsMd = path.join(root, 'AGENTS.md');
  const cur = fs.existsSync(agentsMd) ? await fsp.readFile(agentsMd, 'utf8') : null;
  if (cur == null || cur.startsWith(MARK) || OLD_MARKS.some((m) => cur.startsWith(m))) await fsp.writeFile(agentsMd, guide);
  else if (!cur.includes('.studio/agent-guide.md')) await fsp.appendFile(agentsMd, '\n\nPixel art for this project is made in cosprite; see .studio/agent-guide.md for formats and folders.\n');
  const claudeMd = path.join(root, 'CLAUDE.md');
  const cm = fs.existsSync(claudeMd) ? await fsp.readFile(claudeMd, 'utf8') : null;
  if (cm == null) await fsp.writeFile(claudeMd, '@.studio/agent-guide.md\n');
  else if (!cm.includes('@.studio/agent-guide.md') && !cm.includes('@AGENTS.md')) await fsp.appendFile(claudeMd, '\n@.studio/agent-guide.md\n');
  if (!seed) return;
  const entries = (await fsp.readdir(root)).filter((n) => !n.startsWith('.') && !['AGENTS.md', 'CLAUDE.md'].includes(n));
  if (entries.length === 0) await seedSamples(root, appDir);
}

// ---------------------------------------------------------------------------------------
// Sample content. The first launch opens a copy of samples/neon-rooftop: a ninja vs demon knight
// rooftop fight split into sprites, effects, parallax backgrounds, audio, fonts, palettes and data.

export const SAMPLE_NAME = 'neon-rooftop';

async function copyTree(src, dst) {
  await fsp.mkdir(dst, { recursive: true });
  for (const e of await fsp.readdir(src, { withFileTypes: true })) {
    if (e.name === '.DS_Store') continue;
    const s = path.join(src, e.name), d = path.join(dst, e.name);
    if (e.isDirectory()) await copyTree(s, d);
    else if (e.isFile() && !fs.existsSync(d)) await fsp.copyFile(s, d);
  }
}

/** Copy the bundled sample project into `root`. Existing files are never overwritten. */
export async function seedSamples(root, appDir) {
  const src = path.join(appDir, 'samples', SAMPLE_NAME);
  if (!fs.existsSync(src)) { console.warn('sample project not found at', src); return; }
  await copyTree(src, root);
  await fsp.mkdir(resolveIn(root, 'exports'), { recursive: true });
}

export { parseSprite, stringifySprite, createSprite, spriteFromRGBA, pack };
