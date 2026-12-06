#!/usr/bin/env node
// CLI for agents to rig, animate, tune and render cosprite vector documents without a GUI.
import fs from 'node:fs';
import path from 'node:path';
import { parseVector, stringifyVector } from '../shared/vector/model.js';
import { applyOps, describe, OPS } from '../shared/rig/api.js';
import { createPlayer } from '../shared/rig/evaluate.js';
import { findClip } from '../shared/rig/clips.js';
import { frameSVG, contactSheetSVG, onionSVG, trailsSVG } from '../shared/rig/render.js';
import { analyzeClip, lintRig } from '../shared/rig/analyze.js';
import { MOTIONS, STYLES } from '../shared/rig/motion.js';
import { EASES } from '../shared/rig/curves.js';
import { svgToPng, encodeFrames } from '../server/raster.mjs';

const [cmd, ...rest] = process.argv.slice(2);
const flags = {}; const pos = [];
for (let i = 0; i < rest.length; i++) {
  if (rest[i].startsWith('--')) { const k = rest[i].slice(2); const v = rest[i + 1] && !rest[i + 1].startsWith('--') ? rest[++i] : true; flags[k] = v; }
  else pos.push(rest[i]);
}
const die = (m) => { console.error(m); process.exit(1); };
const help = `rig <command>
  info    <doc.vector.json>                     bones, roles, IK, params, clips and rig warnings (JSON)
  apply   <doc.vector.json> <ops.json|-> [--out other.vector.json] [--dry]
                                                run a list of ops atomically (see: rig ops)
  render  <doc.vector.json> <out.png|gif|mp4|dir/> [--clip ID] [--frame N] [--from A --to B]
          [--scale S] [--width W] [--bones] [--fps N]
  sheet   <doc.vector.json> <out.png> --clip ID [--every 2] [--cols 6] [--cell 240] [--bones]
  onion   <doc.vector.json> <out.png> --clip ID --frame N [--before 3] [--after 0] [--every 2]
  trails  <doc.vector.json> <out.png> --clip ID [--bones hand_l,hand_r,foot_l,foot_r,head]
  analyze <doc.vector.json> --clip ID           timing, smoothness, contacts, twinning, loop seam (JSON)
  ops                                           list ops, motions, styles and eases`;

if (!cmd || cmd === 'help' || flags.help) { console.log(help); process.exit(0); }
const read = (f) => parseVector(fs.readFileSync(f, 'utf8'));
const write = (f, s) => { fs.mkdirSync(path.dirname(path.resolve(f)), { recursive: true }); fs.writeFileSync(f, s); };
const clipOf = (doc) => {
  const id = flags.clip || (doc.clips && doc.clips[0] && doc.clips[0].id);
  const c = id ? findClip(doc, id) : null;
  if (flags.clip && !c) die(`no clip "${flags.clip}". Clips: ${(doc.clips || []).map((x) => x.id).join(', ') || 'none'}`);
  return c;
};

try {
  if (cmd === 'ops') {
    console.log(JSON.stringify({ ops: Object.keys(OPS), motions: Object.keys(MOTIONS), styles: Object.fromEntries(Object.entries(STYLES).map(([k, v]) => [k, v.describe])), eases: Object.keys(EASES) }, null, 2));
  } else if (cmd === 'info') {
    const doc = read(pos[0] || die(help));
    console.log(JSON.stringify({ ...describe(doc), warnings: lintRig(doc) }, null, 2));
  } else if (cmd === 'apply') {
    const [f, opsFile] = pos;
    if (!f || !opsFile) die(help);
    const ops = JSON.parse(opsFile === '-' ? fs.readFileSync(0, 'utf8') : fs.readFileSync(opsFile, 'utf8'));
    const { doc, results, problems } = applyOps(read(f), ops);
    if (!flags.dry) write(flags.out || f, stringifyVector(doc));
    console.log(JSON.stringify({ ok: true, wrote: flags.dry ? null : flags.out || f, results, problems, warnings: lintRig(doc) }, null, 2));
  } else if (cmd === 'render') {
    const [f, out] = pos;
    if (!f || !out) die(help);
    const doc = read(f);
    const clip = clipOf(doc);
    const player = createPlayer(doc, clip || { id: '_', length: 1, tracks: [] });
    const opts = { scale: Number(flags.scale || 1), bones: !!flags.bones };
    const width = flags.width ? Number(flags.width) : undefined;
    const still = /\.png$/i.test(out);
    if (still) {
      write(out, Buffer.from(await svgToPng(frameSVG(doc, player.frame(Number(flags.frame || 0)), opts), { width })));
      console.log(`wrote ${out}`);
    } else {
      const from = Number(flags.from || 0), to = Number(flags.to ?? (clip ? clip.length - (clip.loop ? 1 : 0) : 0));
      const n = Math.max(1, to - from + 1);
      const t0 = Date.now();
      await encodeFrames(out, n, (i) => frameSVG(doc, player.frame(from + i), opts), { fps: Number(flags.fps || doc.fps || 24), width });
      console.log(`wrote ${out}: ${n} frames in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
    }
  } else if (cmd === 'sheet') {
    const [f, out] = pos;
    const doc = read(f || die(help));
    const clip = clipOf(doc) || die('sheet needs --clip');
    const every = Number(flags.every || 2);
    const frames = []; for (let i = 0; i < clip.length; i += every) frames.push(i);
    const svg = contactSheetSVG(doc, createPlayer(doc, clip), frames, { cols: Number(flags.cols || 6), cell: Number(flags.cell || 240), bones: !!flags.bones });
    write(out, Buffer.from(await svgToPng(svg)));
    console.log(`wrote ${out}: ${frames.length} frames`);
  } else if (cmd === 'onion') {
    const [f, out] = pos;
    const doc = read(f || die(help));
    const clip = clipOf(doc) || die('onion needs --clip');
    const svg = onionSVG(doc, createPlayer(doc, clip), Number(flags.frame || 0), { before: Number(flags.before ?? 3), after: Number(flags.after ?? 0), every: Number(flags.every || 2), bones: !!flags.bones });
    write(out, Buffer.from(await svgToPng(svg, { width: flags.width ? Number(flags.width) : undefined })));
    console.log(`wrote ${out}`);
  } else if (cmd === 'trails') {
    const [f, out] = pos;
    const doc = read(f || die(help));
    const clip = clipOf(doc) || die('trails needs --clip');
    const roles = doc.rig?.roles || {};
    const bones = flags.bones ? String(flags.bones).split(',') : [roles.arm_l?.at(-1), roles.arm_r?.at(-1), roles.leg_l?.at(-1), roles.leg_r?.at(-1), roles.head].filter(Boolean);
    const frames = []; for (let i = 0; i <= clip.length; i++) frames.push(i);
    write(out, Buffer.from(await svgToPng(trailsSVG(doc, createPlayer(doc, clip), frames, bones, { frame: Number(flags.frame || 0) }), { width: flags.width ? Number(flags.width) : undefined })));
    console.log(`wrote ${out}: trails of ${bones.join(', ')}`);
  } else if (cmd === 'analyze') {
    const doc = read(pos[0] || die(help));
    const clip = clipOf(doc) || die('analyze needs --clip');
    console.log(JSON.stringify(analyzeClip(doc, clip), null, 2));
  } else die(help);
} catch (e) {
  die('error: ' + e.message);
}
