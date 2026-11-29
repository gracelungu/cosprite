#!/usr/bin/env node
// Small CLI for agents (and humans) to inspect, render and convert cosprite sprites.
import fs from 'node:fs';
import path from 'node:path';
import { parseSprite, stringifySprite, createSprite, spriteFromRGBA, fromHex, toHex } from '../shared/spritefmt.js';
import { renderSprite, decodePNG } from '../server/workspace.mjs';

const [cmd, ...rest] = process.argv.slice(2);
const flags = {}; const pos = [];
for (let i = 0; i < rest.length; i++) {
  if (rest[i].startsWith('--')) { const k = rest[i].slice(2); const v = rest[i + 1] && !rest[i + 1].startsWith('--') ? rest[++i] : true; flags[k] = v; }
  else pos.push(rest[i]);
}
const die = (m) => { console.error(m); process.exit(1); };
const help = `sprite <command>
  info     <file.sprite.json>
  render   <file.sprite.json> [out.png] [--frame N] [--scale S] [--sheet]
  from-png <in.png> <out.sprite.json> [--frame-width W] [--frame-height H] [--frames N] [--duration MS] [--key #rrggbb]
  new      <out.sprite.json> <width> <height> [--frames N] [--duration MS]`;

if (!cmd || cmd === 'help' || flags.help) { console.log(help); process.exit(0); }

if (cmd === 'info') {
  const f = pos[0] || die(help);
  const doc = parseSprite(fs.readFileSync(f, 'utf8'));
  console.log(`${path.basename(f)}: ${doc.width}×${doc.height}, ${doc.layers.length} layer(s), ${doc.frames.length} frame(s)`);
  doc.layers.forEach((L, i) => console.log(`  layer ${i} "${L.name}" id=${L.id}${L.visible ? '' : ' (hidden)'} opacity=${L.opacity} cels=${L.cels.map((c) => (c ? '■' : '·')).join('')}`));
  console.log(`  frames (ms): ${doc.frames.map((x) => x.duration).join(', ')}`);
  for (const t of doc.tags) console.log(`  tag "${t.name}" ${t.from}-${t.to} ${t.direction}`);
  const used = new Set();
  for (const L of doc.layers) for (const c of L.cels) if (c) for (const v of c) if (v >>> 24) used.add(v);
  console.log(`  colours used (${used.size}): ${[...used].slice(0, 64).map(toHex).join(' ')}`);
  console.log(`  pivot: ${doc.pivot.x},${doc.pivot.y}`);
} else if (cmd === 'render') {
  const f = pos[0] || die(help);
  const out = pos[1] || f.replace(/\.sprite\.json$/, '') + '.png';
  const doc = parseSprite(fs.readFileSync(f, 'utf8'));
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
  fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
  fs.writeFileSync(out, stringifySprite(doc));
  console.log(`wrote ${out}: ${doc.width}×${doc.height}, ${doc.frames.length} frame(s)`);
} else if (cmd === 'new') {
  const [out, w, h] = pos;
  if (!out || !w || !h) die(help);
  const doc = createSprite(Number(w), Number(h), { frames: Number(flags.frames) || 1, duration: Number(flags.duration) || 100 });
  fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
  fs.writeFileSync(out, stringifySprite(doc));
  console.log(`wrote ${out}`);
} else die(help);
