#!/usr/bin/env node
// CLI for agents (and humans) to inspect, render, convert, edit and AI-generate cosprite sprites.
// Run it from the project folder: paths are relative to the current directory.
import fs from 'node:fs';
import path from 'node:path';
import { parseSprite, stringifySprite, createSprite, spriteFromRGBA, fromHex, toHex } from '../shared/spritefmt.js';
import * as S from '../shared/sheetops.js';
import { renderSprite, decodePNG } from '../server/workspace.mjs';

const [cmd, ...rest] = process.argv.slice(2);
const flags = {}; const pos = [];
for (let i = 0; i < rest.length; i++) {
  if (rest[i].startsWith('--')) {
    const k = rest[i].slice(2); const v = rest[i + 1] != null && !rest[i + 1].startsWith('--') ? rest[++i] : true;
    // repeatable flags (--ref a --ref b) collect into a comma list
    flags[k] = flags[k] != null && flags[k] !== true && v !== true ? flags[k] + ',' + v : v;
  } else pos.push(rest[i]);
}
const die = (m) => { console.error(m); process.exit(1); };
const help = `sprite <command>        (run from the project folder; frames are numbered from 0)

Inspect and convert
  info       <file.sprite.json>
  render     <file.sprite.json> [out.png] [--frame N] [--scale S] [--sheet]
  new        <out.sprite.json> <width> <height> [--frames N] [--duration MS]
  from-png   <in.png> <out.sprite.json> [--frame-width W] [--frame-height H] [--frames N] [--duration MS] [--key "#rrggbb"]
             (exact pixel slicing of a pixel-art strip; for AI sheets use "slice")

Sheets and video (Sprite Studio's sheet editor)
  slice      <sheet.png> <out.sprite.json> [--layout auto|grid] [--cols C --rows R] [--count N]
             [--keep-bg] [--tolerance 40] [--anchor bottom|center|none] [--frame-size 64] [--colors 32] [--fps 8]
             auto finds each sprite on the sheet; grid cuts C × R equal cells.
  from-video <clip.mp4> <out.sprite.json> [--frames 12] [--start S] [--end S] [--anchor none|bottom|center]
             [--keep-bg] [--tolerance 40] [--frame-size 64] [--colors 32] [--fps 12]     (needs ffmpeg)

Edit frames
  frames <file> order <list>          rebuild the frame list, e.g. 3,2,1,0 or 0-3,3,2 (drop or repeat frames too)
  frames <file> move <from> <to>
  frames <file> reverse [<list>]      reverse all frames, or a range like 2-5
  frames <file> delete <list>
  frames <file> duplicate <list> [--times N]
  frames <file> flip <list|all> [--axis h|v]
  frames <file> fps <n> [--frames <list>]
  frames <file> duration <ms> [--frames <list>]
  align      <file.sprite.json> [--anchor bottom|center]      line every frame up (fixes jitter)
  remove-bg  <file.sprite.json> [--tolerance 40] [--softness 0] [--global]

AI generation (image and video providers: see "providers")
  providers                                   list providers, which have keys, default models
  providers set <fal|openai|gemini|replicate> [--key K] [--image M] [--edit M] [--video M] [--default image,video]
  gen sheet      "<prompt>" [out.sprite.json] [--frames 8] [--cols C --rows R] [--ref file]… [--style "…"]
                 [--provider P] [--model M] [--layout auto|grid] [--frame-size 64] [--colors 32] [--keep-bg] [--fps 8] [--no-enhance]
  gen turnaround "<prompt>" [out.sprite.json] [--views front,side,back] [--ref file]
  gen animate    "<motion>" [out.sprite.json] (--ref sprite-or-image | --prompt "character") [--frames 12] [--seconds 4]
                 [--video-provider P] [--video-model M] [--anchor none|bottom] [--start S --end S]
  gen image      "<prompt>" [out.png] [--ref file]… [--aspect 1:1] [--raw] [--opaque]
                 transparent background unless --opaque (for backgrounds and scenes)
  gen edit-frame <file.sprite.json> <frame> "<instruction>" [--layer L] [--any-colors]
  Raw generations are kept in generated/. --ref takes .sprite.json (rendered big) or images.`;

if (!cmd || cmd === 'help' || flags.help) { console.log(help); process.exit(0); }

const load = (f) => parseSprite(fs.readFileSync(f || die(help), 'utf8'));
const save = (f, doc) => { fs.mkdirSync(path.dirname(path.resolve(f)), { recursive: true }); fs.writeFileSync(f, stringifySprite(doc)); };
const n = (v, d) => (v == null || v === true ? d : Number(v));
const summary = (doc) => `${doc.width}×${doc.height}, ${doc.frames.length} frame(s)`;
const cleanOpts = () => ({
  removeBg: !flags['keep-bg'], tolerance: n(flags.tolerance), softness: n(flags.softness), anchor: flags.anchor === true ? undefined : flags.anchor,
  frameSize: n(flags['frame-size'], 64), colors: n(flags.colors, 32), pad: n(flags.pad),
});

async function main() {
  if (cmd === 'info') {
    const f = pos[0];
    const doc = load(f);
    console.log(`${path.basename(f)}: ${doc.width}×${doc.height}, ${doc.layers.length} layer(s), ${doc.frames.length} frame(s)`);
    doc.layers.forEach((L, i) => console.log(`  layer ${i} "${L.name}" id=${L.id}${L.visible ? '' : ' (hidden)'} opacity=${L.opacity} cels=${L.cels.map((c) => (c ? '■' : '·')).join('')}`));
    console.log(`  frames (ms): ${doc.frames.map((x) => x.duration).join(', ')}`);
    for (const t of doc.tags) console.log(`  tag "${t.name}" ${t.from}-${t.to} ${t.direction}`);
    const used = new Set();
    for (const L of doc.layers) for (const c of L.cels) if (c) for (const v of c) if (v >>> 24) used.add(v);
    console.log(`  colours used (${used.size}): ${[...used].slice(0, 64).map(toHex).join(' ')}`);
    console.log(`  pivot: ${doc.pivot.x},${doc.pivot.y}`);
    if (doc.meta?.generated) console.log(`  generated: ${JSON.stringify(doc.meta.generated)}`);
  } else if (cmd === 'render') {
    const f = pos[0] || die(help);
    const out = pos[1] || f.replace(/\.sprite\.json$/, '') + '.png';
    const doc = load(f);
    fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
    fs.writeFileSync(out, renderSprite(doc, { frame: Number(flags.frame || 0), scale: Number(flags.scale || 1), sheet: !!flags.sheet }));
    console.log(`wrote ${out}`);
  } else if (cmd === 'from-png') {
    const [inp, out] = pos;
    if (!inp || !out) die(help);
    const img = decodePNG(fs.readFileSync(inp));
    const doc = spriteFromRGBA(img.data, img.width, img.height, {
      frameWidth: Number(flags['frame-width']) || undefined, frameHeight: Number(flags['frame-height']) || undefined,
      frames: Number(flags.frames) || undefined, duration: Number(flags.duration) || 100,
      transparentColor: flags.key ? fromHex(flags.key) : null,
    });
    save(out, doc);
    console.log(`wrote ${out}: ${summary(doc)}`);
  } else if (cmd === 'new') {
    const [out, w, h] = pos;
    if (!out || !w || !h) die(help);
    save(out, createSprite(Number(w), Number(h), { frames: Number(flags.frames) || 1, duration: Number(flags.duration) || 100 }));
    console.log(`wrote ${out}`);
  } else if (cmd === 'slice') {
    const [inp, out] = pos;
    if (!inp || !out) die(help);
    const { decodeImage } = await import('../server/gen/media.mjs');
    const img = await decodeImage(fs.readFileSync(inp));
    const res = S.sheetToFrames(img, { ...cleanOpts(), layout: flags.layout || (flags.cols ? 'grid' : 'auto'), cols: n(flags.cols), rows: n(flags.rows, 1), count: n(flags.count) });
    const doc = S.framesToSprite(res.frames, { duration: Math.round(1000 / n(flags.fps, 8)), palette: res.palette });
    save(out, doc);
    console.log(`wrote ${out}: ${summary(doc)}${res.boxes ? ` (found ${res.boxes.length} sprites)` : ''}`);
  } else if (cmd === 'from-video') {
    const [inp, out] = pos;
    if (!inp || !out) die(help);
    const { videoFrames } = await import('../server/gen/media.mjs');
    const frames = await videoFrames(inp, { count: n(flags.frames, 12), start: n(flags.start), end: n(flags.end) });
    const res = S.cleanFrames(frames, { ...cleanOpts(), anchor: flags.anchor === true || !flags.anchor ? 'none' : flags.anchor });
    const doc = S.framesToSprite(res.frames, { duration: Math.round(1000 / n(flags.fps, 12)), palette: res.palette });
    save(out, doc);
    console.log(`wrote ${out}: ${summary(doc)}`);
  } else if (cmd === 'frames') {
    const [f, action, a, b] = pos;
    if (!f || !action) die(help);
    let doc = load(f);
    const N = doc.frames.length;
    const list = (spec) => S.parseFrameList(spec, N);
    if (action === 'order') doc = S.reorderFrames(doc, list(a ?? die('give the new order, e.g. 3,2,1,0')));
    else if (action === 'move') doc = S.moveFrames(doc, Number(a), Number(b));
    else if (action === 'reverse') { const l = a ? list(a) : list('all'); doc = S.reverseFrames(doc, Math.min(...l), Math.max(...l)); }
    else if (action === 'delete') doc = S.deleteFrames(doc, list(a ?? die('which frames?')));
    else if (action === 'duplicate') doc = S.duplicateFrames(doc, list(a ?? die('which frames?')), n(flags.times, 1));
    else if (action === 'flip') doc = S.flipFrames(doc, list(a ?? 'all'), flags.axis === 'v' ? 'v' : 'h');
    else if (action === 'fps') doc = S.setFps(doc, Number(a), flags.frames ? list(flags.frames) : undefined);
    else if (action === 'duration') { const ms = Number(a); for (const i of flags.frames ? list(flags.frames) : list('all')) doc.frames[i].duration = Math.max(10, ms); }
    else die(help);
    save(f, doc);
    console.log(`${action}: ${f} now ${summary(doc)}`);
  } else if (cmd === 'align') {
    const f = pos[0];
    const doc = S.alignSpriteFrames(load(f), flags.anchor === 'center' ? 'center' : 'bottom');
    save(f, doc);
    console.log(`aligned ${f}`);
  } else if (cmd === 'remove-bg') {
    const f = pos[0];
    const doc = S.removeSpriteBackground(load(f), { tolerance: n(flags.tolerance), softness: n(flags.softness), global: !!flags.global });
    save(f, doc);
    console.log(`removed background in ${f}`);
  } else if (cmd === 'providers') {
    const P = await import('../server/gen/providers.mjs');
    if (pos[0] === 'set') {
      const id = pos[1] || die('providers set <id> …');
      await P.saveProvider(id, { key: typeof flags.key === 'string' ? flags.key : undefined, image: flags.image, edit: flags.edit, video: flags.video, defaultFor: typeof flags.default === 'string' ? flags.default.split(',') : undefined });
    }
    const info = P.listProviders();
    for (const p of info.providers) {
      console.log(`${p.configured ? '✓' : '·'} ${p.id.padEnd(10)} ${p.cli ? (p.configured ? 'Codex CLI installed (uses its ChatGPT sign-in)' : 'Codex CLI not installed') : p.configured ? `key from ${p.source} (${p.hint})` : `no key (set ${p.env[0]} or: sprite providers set ${p.id} --key …)`}`);
      console.log(`    image ${p.models.image} · edit ${p.models.edit} · video ${p.models.video || '—'}`);
    }
    console.log(`default image provider: ${info.defaults.image || 'none'} · default video provider: ${info.defaults.video || 'none'}`);
  } else if (cmd === 'gen') {
    await genCommand();
  } else die(help);
}

async function genCommand() {
  const G = await import('../server/gen/pipeline.mjs');
  const { readMeta, ENGINES } = await import('../server/projects.mjs');
  const root = path.resolve(typeof flags.project === 'string' ? flags.project : process.cwd());
  const meta = readMeta(root);
  const ctx = { root, folders: ENGINES[meta?.engine || 'none']?.folders, onStatus: (t) => process.stderr.write(`  … ${t}\n`) };
  const rel = (p) => (p ? path.relative(root, path.resolve(p)).split(path.sep).join('/') : undefined);
  const refsList = typeof flags.ref === 'string' ? flags.ref.split(',').map(rel) : [];
  const common = {
    provider: flags.provider, model: flags.model, style: flags.style, refs: refsList, aspect: flags.aspect, resolution: flags.resolution,
    fps: n(flags.fps), frameSize: n(flags['frame-size']), colors: n(flags.colors), removeBg: !flags['keep-bg'], tolerance: n(flags.tolerance),
    anchor: typeof flags.anchor === 'string' ? flags.anchor : undefined, name: typeof flags.name === 'string' ? flags.name : undefined,
  };
  const [sub, a, b, c] = pos;
  let r;
  if (sub === 'sheet') r = await G.genSheet(ctx, { ...common, prompt: a || die('gen sheet "<prompt>"'), out: rel(b), frames: n(flags.frames), cols: n(flags.cols), rows: n(flags.rows), layout: flags.layout, enhance: !flags['no-enhance'] });
  else if (sub === 'turnaround') r = await G.genTurnaround(ctx, { ...common, prompt: a || die('gen turnaround "<prompt>"'), out: rel(b), views: typeof flags.views === 'string' ? flags.views.split(',') : undefined });
  else if (sub === 'animate') {
    const ref = refsList[0];
    r = await G.genAnimation(ctx, { ...common, refs: refsList.slice(1), ref, motion: a || die('gen animate "<motion>"'), prompt: typeof flags.prompt === 'string' ? flags.prompt : undefined, out: rel(b), frames: n(flags.frames), seconds: n(flags.seconds), videoProvider: flags['video-provider'], videoModel: flags['video-model'], start: n(flags.start), end: n(flags.end) });
  } else if (sub === 'image') r = await G.genImage(ctx, { ...common, prompt: a || die('gen image "<prompt>"'), out: rel(b), raw: !!flags.raw, opaque: !!flags.opaque });
  else if (sub === 'edit-frame') r = await G.editFrame(ctx, { ...common, sprite: rel(a || die(help)), frame: Number(b), prompt: c || die('gen edit-frame <file> <frame> "<instruction>"'), layer: n(flags.layer), keepPalette: !flags['any-colors'] });
  else die(help);
  console.log(JSON.stringify(r, null, 2));
}

main().catch((e) => die('error: ' + (e.message || e)));
