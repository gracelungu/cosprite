#!/usr/bin/env node
// CLI for agents (and humans) to inspect, render, convert and trace cosprite vector documents.
import fs from 'node:fs';
import path from 'node:path';
import { parseVector, stringifyVector, validateVector, walk, docBounds, createVector } from '../shared/vector/model.js';
import { toSVG, fromSVG, isProjectHref } from '../shared/vector/svg.js';
import { traceImage } from '../shared/vector/trace.js';
import { svgToPng, readImageRGBA } from '../server/raster.mjs';

const [cmd, ...rest] = process.argv.slice(2);
const flags = {}; const pos = [];
for (let i = 0; i < rest.length; i++) {
  if (rest[i].startsWith('--')) { const k = rest[i].slice(2); const v = rest[i + 1] && !rest[i + 1].startsWith('--') ? rest[++i] : true; flags[k] = v; }
  else pos.push(rest[i]);
}
const die = (m) => { console.error(m); process.exit(1); };
const help = `vector <command>
  info     <file.vector.json>                       layers, nodes, size, problems
  render   <file.vector.json> [out.png] [--scale S] [--width W] [--background "#fff"|none]
  to-svg   <file.vector.json> [out.svg]
  from-svg <in.svg> <out.vector.json>
  trace    <image.png|jpg> <out.vector.json> [--colors 8] [--min-area 12] [--tolerance 1.2]
           [--corners 60] [--drop-background] [--max-size 900] [--name Trace]
  validate <file.vector.json>
  place-image <image.png|jpg|webp> <file.vector.json> [--id img] [--name Name] [--fit contain|cover|none]
           [--x X --y Y --w W --h H] [--width W --height H] [--background "#fff"|none]
           Adds the image as a new top layer, centred and scaled down to fit (--fit). Creates the
           drawing if missing: sized to the image, or to --width/--height.
           The image is referenced by its project-relative path, so run this from the project folder.

Image nodes reference files by project-relative path (e.g. "backgrounds/sky.png"); render and
to-svg embed them, resolving from the current folder or the drawing's parent folders.`;

if (!cmd || cmd === 'help' || flags.help) { console.log(help); process.exit(0); }
const read = (f) => parseVector(fs.readFileSync(f, 'utf8'));
const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', svg: 'image/svg+xml' };
/** Map project-relative image hrefs to data: URLs so resvg and standalone SVGs can show them. */
const embedHrefs = (docFile) => (href) => {
  if (!isProjectHref(href)) return href;
  const tries = [path.resolve(href)];
  for (let d = path.dirname(path.resolve(docFile)); ; d = path.dirname(d)) { tries.push(path.join(d, href)); if (path.dirname(d) === d) break; }
  const f = tries.find((t) => fs.existsSync(t));
  if (!f) { console.warn(`warning: image not found: ${href}`); return null; }
  return `data:${MIME[path.extname(f).slice(1).toLowerCase()] || 'application/octet-stream'};base64,${fs.readFileSync(f).toString('base64')}`;
};
const write = (f, s) => { fs.mkdirSync(path.dirname(path.resolve(f)), { recursive: true }); fs.writeFileSync(f, s); };

if (cmd === 'info') {
  const f = pos[0] || die(help);
  const doc = read(f);
  let count = 0;
  console.log(`${path.basename(f)}: ${doc.width}×${doc.height}${doc.background ? ' bg ' + doc.background : ''}, fps ${doc.fps}`);
  walk(doc.nodes, (n, p, i, depth) => {
    count++;
    const extra = n.type === 'path' ? ` d=${n.d.length}ch` : n.type === 'boolean' ? ` op=${n.op}` : n.type === 'switch' ? ` active=${n.active ?? '(first)'}` : '';
    const paint = n.fill ? ` fill=${n.fill.type === 'solid' ? n.fill.color : n.fill.type}` : '';
    console.log(`${'  '.repeat(depth + 1)}${n.type} ${n.id}${n.name ? ` "${n.name}"` : ''}${extra}${paint}${n.stroke ? ` stroke=${n.stroke.width}` : ''}${n.bone ? ` bone=${n.bone}` : ''}${n.visible === false ? ' (hidden)' : ''}`);
  });
  const b = docBounds(doc);
  console.log(`  ${count} nodes; art bounds ${b ? `${Math.round(b.x)},${Math.round(b.y)} ${Math.round(b.w)}×${Math.round(b.h)}` : 'empty'}`);
  if (doc.rig) console.log(`  rig: ${doc.rig.bones?.length || 0} bones, ${(doc.clips || []).length} clips (see: node bin/rig.mjs info)`);
  const probs = validateVector(doc);
  for (const p of probs) console.log('  problem: ' + p);
} else if (cmd === 'validate') {
  const probs = validateVector(read(pos[0] || die(help)));
  if (probs.length) { probs.forEach((p) => console.log(p)); process.exit(1); }
  console.log('ok');
} else if (cmd === 'render') {
  const f = pos[0] || die(help);
  const out = pos[1] || f.replace(/\.vector\.json$/, '') + '.png';
  const doc = read(f);
  const bg = flags.background === 'none' ? null : flags.background;
  const svg = toSVG(doc, { scale: Number(flags.scale || 1), resolveHref: embedHrefs(f), ...(bg !== undefined ? { background: bg } : {}) });
  write(out, Buffer.from(await svgToPng(svg, { width: flags.width ? Number(flags.width) : undefined })));
  console.log(`wrote ${out}`);
} else if (cmd === 'to-svg') {
  const f = pos[0] || die(help);
  const out = pos[1] || f.replace(/\.vector\.json$/, '') + '.svg';
  write(out, toSVG(read(f), { resolveHref: embedHrefs(f) }));
  console.log(`wrote ${out}`);
} else if (cmd === 'from-svg') {
  const [inp, out] = pos;
  if (!inp || !out) die(help);
  const doc = fromSVG(fs.readFileSync(inp, 'utf8'));
  write(out, stringifyVector(doc));
  console.log(`wrote ${out}: ${doc.width}×${doc.height}${doc.meta?.warnings ? ' (' + doc.meta.warnings.join('; ') + ')' : ''}`);
} else if (cmd === 'trace') {
  const [inp, out] = pos;
  if (!inp || !out) die(help);
  const img = readImageRGBA(inp);
  const t0 = Date.now();
  const doc = traceImage(img.data, img.width, img.height, {
    colors: Number(flags.colors || 8), minArea: Number(flags['min-area'] || 12), tolerance: Number(flags.tolerance || 1.2),
    corners: Number(flags.corners || 60), background: flags['drop-background'] ? 'drop' : 'keep', maxSize: Number(flags['max-size'] || 900),
    name: flags.name || path.basename(inp).replace(/\.[^.]+$/, ''), source: path.basename(inp),
  });
  write(out, stringifyVector(doc));
  const layers = doc.nodes[0].children;
  console.log(`wrote ${out}: ${layers.length} colour layers in ${Date.now() - t0} ms`);
  for (const n of layers) console.log(`  ${n.id} ${n.fill.color} (${n.d.length} chars of path data)`);
} else if (cmd === 'place-image') {
  const [img, f] = pos;
  if (!img || !f) die(help);
  if (!fs.existsSync(img)) die(`no such image: ${img}`);
  const href = path.relative(process.cwd(), path.resolve(img)).split(path.sep).join('/');
  if (href.startsWith('..')) die(`copy the image into the project folder first (and run from there): ${img}`);
  const { width: iw, height: ih } = readImageRGBA(img);
  const exists = fs.existsSync(f);
  const doc = exists ? read(f) : createVector(Number(flags.width) || iw, Number(flags.height) || ih);
  if (!exists && flags.background) doc.background = flags.background === 'none' ? null : flags.background;
  let w = iw, h = ih, x, y;
  const fit = flags.fit || 'contain';
  if (fit !== 'none') { const k = fit === 'cover' ? Math.max(doc.width / iw, doc.height / ih) : Math.min(1, doc.width / iw, doc.height / ih); w = iw * k; h = ih * k; }
  if (flags.w) { w = Number(flags.w); if (!flags.h) h = ih * w / iw; }
  if (flags.h) { h = Number(flags.h); if (!flags.w) w = iw * h / ih; }
  x = flags.x != null ? Number(flags.x) : (doc.width - w) / 2;
  y = flags.y != null ? Number(flags.y) : (doc.height - h) / 2;
  const ids = new Set(); walk(doc.nodes, (n) => ids.add(n.id));
  let id = String(flags.id || 'img_' + path.basename(img).replace(/\.[^.]+$/, '').replace(/[^A-Za-z0-9_]+/g, '_').toLowerCase()).slice(0, 40), k = 2;
  while (ids.has(id)) id = `${String(flags.id || id).replace(/_\d+$/, '')}_${k++}`;
  const r = (v) => Math.round(v * 100) / 100;
  doc.nodes.push({ id, type: 'image', name: flags.name || path.basename(img), href, x: r(x), y: r(y), w: r(w), h: r(h) });
  write(f, stringifyVector(parseVector(stringifyVector(doc))));
  console.log(`${exists ? 'added to' : 'created'} ${f}: image ${id} (${href}, ${iw}×${ih}) at ${r(x)},${r(y)} ${r(w)}×${r(h)} on a ${doc.width}×${doc.height} artboard`);
} else die(help);
