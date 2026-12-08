// Sprite Studio's generation flows, as cosprite operations on a project folder:
//
//   sheet       prompt (+ reference) → AI sprite sheet → sliced, aligned, pixelated .sprite.json
//   turnaround  prompt (+ reference) → front/side/back views → one frame per view, tagged
//   animate     "Pro mode": start frame → AI video → frames → .sprite.json
//   image       prompt (+ reference) → a plain PNG (concept art, a base frame)
//   from-image  an existing PNG sheet in the project → .sprite.json
//   from-video  an existing video in the project → .sprite.json
//   edit-frame  one frame of a sprite + an instruction → that frame redrawn by the image model
//
// The server routes, the `sprite gen …` CLI and the agents all call these. Raw generations are kept
// in `generated/` so nothing paid for is ever lost.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { parseSprite, stringifySprite, compositeFrame } from '../../shared/spritefmt.js';
import {
  sheetToFrames, cleanFrames, framesToSprite, frameToRGBA, makeImage, resizeNearest, resize, contentBox,
  removeBackground, crop, replaceFrameImage, mapToPalette,
} from '../../shared/sheetops.js';
import { generateImage, generateVideo } from './providers.mjs';
import { decodeImage, encodeRGBA, videoFrames } from './media.mjs';
import * as P from './prompts.mjs';

/** Keep paths inside the project. */
function inside(root, rel) {
  const abs = path.resolve(root, String(rel || ''));
  if (abs !== root && !abs.startsWith(root + path.sep)) throw Object.assign(new Error('path escapes the project'), { status: 400 });
  return abs;
}
const relOf = (root, abs) => path.relative(root, abs).split(path.sep).join('/');

export function slug(text, fallback = 'sprite') {
  const s = String(text || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').split('-').slice(0, 5).join('-');
  return s || fallback;
}

function unique(root, rel) {
  let abs = inside(root, rel);
  const m = abs.match(/^(.*?)((\.sprite)?\.[a-z0-9]+)$/i);
  const stem = m ? m[1] : abs, ext = m ? m[2] : '';
  for (let n = 2; fs.existsSync(abs); n++) abs = `${stem}-${n}${ext}`;
  return abs;
}

async function writeFile(abs, data) {
  await fsp.mkdir(path.dirname(abs), { recursive: true });
  await fsp.writeFile(abs, data);
}

const stamp = () => new Date().toISOString().replace(/[-:T]/g, '').slice(0, 12);

/** Save a raw generation into generated/. */
async function keepRaw(root, name, buffer, ext) {
  const abs = unique(root, `generated/${name}-${stamp()}.${ext}`);
  await writeFile(abs, buffer);
  return relOf(root, abs);
}

/**
 * A project file as a reference image for a model. Sprites are rendered (first frame, or `frame`)
 * scaled up with hard pixels and put on white, since image models read small images badly.
 */
export async function loadReference(root, rel, { frame = 0, minSide = 512, background = '#ffffff' } = {}) {
  const abs = inside(root, rel);
  let img;
  if (/\.sprite\.json$/i.test(rel)) {
    const doc = parseSprite(await fsp.readFile(abs, 'utf8'));
    img = frameToRGBA(doc, Math.min(frame, doc.frames.length - 1));
    const k = Math.max(1, Math.ceil(minSide / Math.max(img.width, img.height)));
    img = resizeNearest(img, img.width * k, img.height * k);
  } else {
    const buf = await fsp.readFile(abs);
    img = await decodeImage(buf);
  }
  if (background) img = flatten(img, background);
  return { buffer: encodeRGBA(img), mime: 'image/png', width: img.width, height: img.height };
}

function hexRGB(hex) { const s = hex.replace('#', ''); return { r: parseInt(s.slice(0, 2), 16), g: parseInt(s.slice(2, 4), 16), b: parseInt(s.slice(4, 6), 16) }; }

/** Composite an image over a solid colour (models and video models want an opaque start). */
function flatten(img, color) {
  const c = hexRGB(color), out = makeImage(img.width, img.height);
  for (let i = 0; i < img.data.length; i += 4) {
    const a = img.data[i + 3] / 255;
    out.data[i] = Math.round(img.data[i] * a + c.r * (1 - a));
    out.data[i + 1] = Math.round(img.data[i + 1] * a + c.g * (1 - a));
    out.data[i + 2] = Math.round(img.data[i + 2] * a + c.b * (1 - a));
    out.data[i + 3] = 255;
  }
  return out;
}

/** Place an image centred on a W × H white canvas, scaled to `fill` of its height (nearest for small pixel art). */
function stage(img, W, H, fill = 0.7) {
  const box = contentBox(img, 8) || { x: 0, y: 0, w: img.width, h: img.height };
  const sub = crop(img, box.x, box.y, box.w, box.h);
  const k = Math.min((H * fill) / sub.height, (W * 0.8) / sub.width);
  const w = Math.max(1, Math.round(sub.width * k)), h = Math.max(1, Math.round(sub.height * k));
  const scaled = k >= 1 ? resizeNearest(sub, w, h) : resize(sub, w, h, { hardAlpha: false });
  const out = flatten(makeImage(W, H), '#ffffff');
  const ox = Math.floor((W - w) / 2), oy = Math.floor((H - h) / 2);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const si = (y * w + x) * 4, di = ((y + oy) * W + x + ox) * 4, a = scaled.data[si + 3] / 255;
    for (let c = 0; c < 3; c++) out.data[di + c] = Math.round(scaled.data[si + c] * a + out.data[di + c] * (1 - a));
  }
  return out;
}

function sheetOptions(o) {
  return {
    removeBg: o.removeBg !== false, tolerance: num(o.tolerance), softness: num(o.softness),
    anchor: o.anchor, frameSize: o.frameSize == null ? 64 : num(o.frameSize), colors: o.colors == null ? 32 : num(o.colors), pad: num(o.pad),
  };
}
const num = (v) => (v == null || v === '' ? undefined : Number(v));
const durationOf = (o) => Math.max(10, Math.round(1000 / Math.max(0.5, Number(o.fps) || 8)));

async function saveSprite(ctx, o, frames, palette, meta, fallbackName) {
  const doc = framesToSprite(frames, { duration: durationOf(o), palette, tag: o.tag || null });
  if (o.tags) doc.tags = o.tags;
  doc.meta = { generated: { ...meta, at: new Date().toISOString() } };
  const folder = ctx.folders?.characters || 'characters';
  const rel = o.out || `${folder}/${slug(fallbackName)}.sprite.json`;
  const abs = o.out && o.overwrite ? inside(ctx.root, rel) : unique(ctx.root, rel.endsWith('.sprite.json') ? rel : rel + '.sprite.json');
  await writeFile(abs, stringifySprite(doc));
  return { path: relOf(ctx.root, abs), width: doc.width, height: doc.height, frames: doc.frames.length };
}

async function refs(ctx, list) {
  const out = [];
  for (const r of [].concat(list || []).filter(Boolean)) out.push(await loadReference(ctx.root, r));
  return out;
}

// ---------------------------------------------------------------------------------------

/** prompt → PNG in generated/. */
export async function genImage(ctx, o) {
  const status = ctx.onStatus || (() => {});
  const images = await refs(ctx, o.refs);
  // Transparent by default, strictly: only --opaque (a background or scene) keeps the backdrop.
  const opaque = !!o.opaque;
  const system = o.raw ? undefined : o.kind === 'base' ? P.baseFrameSystem(o.style) : opaque ? undefined : P.TRANSPARENT_IMAGE;
  const r = await generateImage({ provider: o.provider, model: o.model, prompt: o.prompt, system, images, aspect: o.aspect, resolution: o.resolution, extra: o.extra, transparent: !opaque, onStatus: status });
  let img = await decodeImage(r.buffer);
  if (!opaque && !transparentBorder(img)) { status('removing the background'); img = removeBackground(img); }
  const rel = o.out ? relOf(ctx.root, unique(ctx.root, o.out)) : null;
  const saved = rel ? (await writeFile(inside(ctx.root, rel), encodeRGBA(img)), rel) : await keepRaw(ctx.root, slug(o.prompt, 'image'), encodeRGBA(img), 'png');
  return { image: saved, provider: r.provider, model: r.model, width: img.width, height: img.height };
}

/** Most of the image's edge is already fully transparent (the model honoured the request). */
function transparentBorder(img) {
  const { width: w, height: h, data: d } = img;
  let clear = 0, n = 0;
  const at = (x, y) => { n++; if (d[(y * w + x) * 4 + 3] === 0) clear++; };
  for (let x = 0; x < w; x++) { at(x, 0); at(x, h - 1); }
  for (let y = 1; y < h - 1; y++) { at(0, y); at(w - 1, y); }
  return clear / n > 0.9;
}

/** prompt (+ refs) → sprite sheet → .sprite.json. */
export async function genSheet(ctx, o) {
  const status = ctx.onStatus || (() => {});
  const count = Math.max(1, Math.min(36, Number(o.frames) || (o.cols && o.rows ? o.cols * o.rows : 8)));
  const { cols, rows } = o.cols && o.rows ? { cols: +o.cols, rows: +o.rows } : P.gridFor(count);
  const images = await refs(ctx, o.refs);
  const system = P.sheetSystem({ cols, rows, count, style: o.style, enhance: o.enhance });
  const r = await generateImage({ transparent: true, provider: o.provider, model: o.model, prompt: o.prompt, system, images, aspect: o.aspect || P.aspectFor(cols, rows), resolution: o.resolution, extra: o.extra, onStatus: status });
  const img = await decodeImage(r.buffer);
  const raw = await keepRaw(ctx.root, slug(o.prompt, 'sheet'), encodeRGBA(img), 'png');
  status('slicing and cleaning up the frames');
  const layout = o.layout || 'auto';
  let res;
  try { res = sheetToFrames(img, { ...sheetOptions(o), layout, cols, rows, count: layout === 'grid' ? count : undefined }); }
  catch (e) { if (layout === 'auto') res = sheetToFrames(img, { ...sheetOptions(o), layout: 'grid', cols, rows, count }); else throw e; }
  // If auto-detect found far more islands than asked for, the model drew loose bits: fall back to the grid.
  if (layout === 'auto' && res.frames.length > count * 1.5) res = sheetToFrames(img, { ...sheetOptions(o), layout: 'grid', cols, rows, count });
  const tag = o.tag ?? slug(o.motion || o.prompt, 'anim').split('-').slice(0, 2).join('-');
  const out = await saveSprite(ctx, { ...o, tag }, res.frames, res.palette, { kind: 'sheet', prompt: o.prompt, provider: r.provider, model: r.model, source: raw, refs: o.refs || [] }, o.name || o.prompt);
  return { ...out, source: raw, provider: r.provider, model: r.model };
}

/** Character builder: one image with the requested views → one tagged frame per view. */
export async function genTurnaround(ctx, o) {
  const status = ctx.onStatus || (() => {});
  const views = (o.views && o.views.length ? o.views : ['front', 'side', 'back']).map(String);
  const images = await refs(ctx, o.refs);
  const r = await generateImage({ transparent: true, provider: o.provider, model: o.model, prompt: o.prompt, system: P.turnaroundSystem(views, o.style), images, aspect: views.length > 2 ? '16:9' : '4:3', resolution: o.resolution, extra: o.extra, onStatus: status });
  const img = await decodeImage(r.buffer);
  const raw = await keepRaw(ctx.root, slug(o.prompt, 'turnaround'), encodeRGBA(img), 'png');
  status('splitting the views');
  let res = sheetToFrames(img, { ...sheetOptions(o), layout: 'auto', count: views.length });
  if (res.frames.length < views.length) res = sheetToFrames(img, { ...sheetOptions(o), layout: 'grid', cols: views.length, rows: 1 });
  const tags = res.frames.map((_, i) => ({ name: views[i] || `view-${i + 1}`, from: i, to: i, direction: 'forward', color: ['#0a84ff', '#30d158', '#ff9f0a', '#bf5af2', '#ff375f', '#64d2ff'][i % 6] }));
  const out = await saveSprite(ctx, { ...o, tags }, res.frames, res.palette, { kind: 'turnaround', prompt: o.prompt, views, provider: r.provider, model: r.model, source: raw }, (o.name || o.prompt) + ' turnaround');
  return { ...out, source: raw, provider: r.provider, model: r.model };
}

/**
 * Sprite Studio "Pro mode": a start frame (a project sprite/image, or one generated from the
 * prompt) → an AI video of the motion → evenly spaced frames → a sprite.
 */
export async function genAnimation(ctx, o) {
  const status = ctx.onStatus || (() => {});
  let start, base = o.ref || null;
  if (base) start = await decodeImage((await loadReference(ctx.root, base, { minSide: 720 })).buffer);
  else {
    if (!o.prompt) throw new Error('give a reference sprite/image or a prompt for the start frame');
    status('drawing the start frame');
    const g = await genImage(ctx, { prompt: o.prompt, kind: 'base', style: o.style, provider: o.provider, model: o.model, refs: o.refs });
    base = g.image;
    start = await decodeImage(await fsp.readFile(inside(ctx.root, base)));
  }
  const aspect = o.aspect === '9:16' ? '9:16' : '16:9';
  const framed = aspect === '9:16' ? stage(start, 720, 1280, 0.5) : stage(start, 1280, 720, 0.7);
  const motion = o.motion || o.prompt;
  const v = await generateVideo({ provider: o.videoProvider, model: o.videoModel, prompt: P.VIDEO_MOTION(motion), image: { buffer: encodeRGBA(framed), mime: 'image/png' }, duration: Number(o.seconds) || 4, aspect, extra: o.videoExtra, onStatus: status });
  const video = await keepRaw(ctx.root, slug(motion, 'animation'), v.buffer, 'mp4');
  status('extracting frames');
  const frames = await videoFrames(inside(ctx.root, video), { count: Number(o.frames) || 12, start: num(o.start), end: num(o.end) });
  const res = cleanFrames(frames, { ...sheetOptions(o), anchor: o.anchor || 'none' });
  const out = await saveSprite(ctx, { ...o, tag: o.tag ?? slug(motion, 'anim').split('-').slice(0, 2).join('-') }, res.frames, res.palette, { kind: 'animation', prompt: o.prompt || null, motion, start: base, video, provider: v.provider, model: v.model }, o.name || motion);
  return { ...out, video, start: base, provider: v.provider, model: v.model };
}

/** A PNG sheet already in the project → sprite. */
export async function fromImage(ctx, o) {
  const img = await decodeImage(await fsp.readFile(inside(ctx.root, o.image)));
  const res = sheetToFrames(img, { ...sheetOptions(o), layout: o.layout || 'auto', cols: num(o.cols), rows: num(o.rows), count: num(o.count) });
  const name = path.basename(o.image).replace(/\.[a-z0-9]+$/i, '');
  const out = o.out || `${path.posix.dirname(o.image) === '.' ? (ctx.folders?.characters || 'characters') : path.posix.dirname(o.image)}/${slug(name)}.sprite.json`;
  return saveSprite(ctx, { ...o, out, tag: o.tag ?? null }, res.frames, res.palette, { kind: 'import', source: o.image }, name);
}

/** A video already in the project → sprite. */
export async function fromVideo(ctx, o) {
  const frames = await videoFrames(inside(ctx.root, o.video), { count: Number(o.frames) || 12, start: num(o.start), end: num(o.end) });
  const res = cleanFrames(frames, { ...sheetOptions(o), anchor: o.anchor || 'none' });
  const name = path.basename(o.video).replace(/\.[a-z0-9]+$/i, '');
  const out = o.out || `${ctx.folders?.characters || 'characters'}/${slug(name)}.sprite.json`;
  return saveSprite(ctx, { ...o, out, tag: o.tag ?? null }, res.frames, res.palette, { kind: 'video', source: o.video }, name);
}

/**
 * Redraw one frame with the image model ("make the sword glow", "close the eyes"). The result is
 * fitted back into the sprite, snapped to the sprite's own colours (unless keepPalette is false),
 * and written into the frame: on a one-layer sprite it replaces the cel; on a layered sprite the
 * frame is flattened into `layer` (default the bottom one), since the model sees the whole frame.
 */
export async function editFrame(ctx, o) {
  const status = ctx.onStatus || (() => {});
  const abs = inside(ctx.root, o.sprite);
  const doc = parseSprite(await fsp.readFile(abs, 'utf8'));
  const f = Math.max(0, Math.min(doc.frames.length - 1, Number(o.frame) || 0));
  const k = Math.max(1, Math.ceil(512 / Math.max(doc.width, doc.height)));
  const sent = flatten(resizeNearest(frameToRGBA(doc, f), doc.width * k, doc.height * k), '#ffffff');
  const r = await generateImage({ transparent: true, provider: o.provider, model: o.model, prompt: o.prompt, system: P.frameEditSystem(o.style), images: [{ buffer: encodeRGBA(sent), mime: 'image/png' }], aspect: o.aspect, extra: o.extra, onStatus: status });
  let img = await decodeImage(r.buffer);
  const raw = await keepRaw(ctx.root, slug(path.basename(o.sprite).replace(/\.sprite\.json$/, '') + '-frame-' + f + '-edit'), encodeRGBA(img), 'png');
  status('fitting the new frame');
  // Letterbox the reply back to the aspect we sent, then scale to the sprite size.
  if (Math.abs(img.width / img.height - sent.width / sent.height) > 0.02) {
    const s = Math.min(sent.width / img.width, sent.height / img.height);
    const w = Math.round(img.width * s), h = Math.round(img.height * s);
    const scaled = resize(img, w, h, { hardAlpha: false });
    const canvas = flatten(makeImage(sent.width, sent.height), '#ffffff');
    const ox = Math.floor((sent.width - w) / 2), oy = Math.floor((sent.height - h) / 2);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 4; c++) canvas.data[((y + oy) * sent.width + x + ox) * 4 + c] = scaled.data[(y * w + x) * 4 + c];
    img = canvas;
  }
  img = removeBackground(img, { tolerance: num(o.tolerance) });
  img = resize(img, doc.width, doc.height);
  if (o.keepPalette !== false) {
    const used = new Set();
    for (const L of doc.layers) for (const c of L.cels) if (c) for (const v of c) if (v >>> 24) used.add(v | 0xff000000);
    if (used.size && used.size <= 256) img = mapToPalette(img, [...used].map((v) => v >>> 0));
  }
  const layer = Math.max(0, Math.min(doc.layers.length - 1, Number(o.layer) || 0));
  let next = replaceFrameImage(doc, f, img, layer);
  if (doc.layers.length > 1) next.layers.forEach((L, i) => { if (i !== layer) L.cels[f] = null; });
  next.meta = { ...(next.meta || {}), lastEdit: { frame: f, prompt: o.prompt, provider: r.provider, model: r.model, source: raw, at: new Date().toISOString() } };
  await fsp.writeFile(abs, stringifySprite(next));
  return { path: o.sprite, frame: f, source: raw, provider: r.provider, model: r.model };
}

export { compositeFrame };
