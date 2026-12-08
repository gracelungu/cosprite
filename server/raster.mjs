// Node-side rasterising for vector documents: SVG -> PNG (resvg), frames -> MP4 (ffmpeg) or GIF.
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { PNG } from 'pngjs';

let Resvg = null;
async function resvg() {
  if (Resvg) return Resvg;
  try { ({ Resvg } = await import('@resvg/resvg-js')); }
  catch { throw new Error('PNG rendering needs @resvg/resvg-js (an optional dependency). Run npm install in the cosprite folder.'); }
  return Resvg;
}

/** Rasterise an SVG string to PNG bytes. fitWidth scales the output to that width. */
export async function svgToPng(svg, opts = {}) {
  const R = await resvg();
  const r = new R(svg, { fitTo: opts.width ? { mode: 'width', value: opts.width } : { mode: 'original' }, font: { loadSystemFonts: true }, background: opts.background });
  return r.render().asPng();
}

export async function svgToRGBA(svg, opts = {}) {
  const png = await svgToPng(svg, opts);
  const img = PNG.sync.read(Buffer.from(png));
  return { width: img.width, height: img.height, data: img.data };
}

export function hasFfmpeg() {
  try { return spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status === 0; } catch { return false; }
}

/**
 * Encode frames to a video. frameAt(i) returns an SVG string. Formats by extension: .mp4 (H.264
 * via ffmpeg), .gif (gifenc, no ffmpeg needed), or a folder ending in / for a PNG sequence.
 */
export async function encodeFrames(out, count, frameAt, opts = {}) {
  const fps = opts.fps || 24;
  fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
  if (out.endsWith('/')) {
    fs.mkdirSync(out, { recursive: true });
    for (let i = 0; i < count; i++) fs.writeFileSync(path.join(out, `frame_${String(i).padStart(4, '0')}.png`), await svgToPng(frameAt(i), opts));
    return out;
  }
  if (out.toLowerCase().endsWith('.gif')) {
    const { GIFEncoder, quantize, applyPalette } = await import('gifenc');
    const gif = GIFEncoder();
    for (let i = 0; i < count; i++) {
      const { width, height, data } = await svgToRGBA(frameAt(i), opts);
      const palette = quantize(data, 256);
      gif.writeFrame(applyPalette(data, palette), width, height, { palette, delay: Math.round(1000 / fps) });
    }
    gif.finish();
    fs.writeFileSync(out, Buffer.from(gif.bytes()));
    return out;
  }
  if (!hasFfmpeg()) throw new Error('MP4 needs ffmpeg on PATH; render a .gif or a PNG folder (out/) instead');
  const args = ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(fps), '-c:v', 'png', '-i', '-', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', String(opts.crf ?? 18), '-preset', 'medium', '-movflags', '+faststart', '-vf', 'pad=ceil(iw/2)*2:ceil(ih/2)*2', out];
  const ff = spawn('ffmpeg', args, { stdio: ['pipe', 'inherit', 'inherit'] });
  const done = new Promise((resolve, reject) => { ff.on('error', reject); ff.on('close', (code) => (code === 0 ? resolve(out) : reject(new Error('ffmpeg exited with ' + code)))); });
  for (let i = 0; i < count; i++) {
    const png = await svgToPng(frameAt(i), opts);
    if (!ff.stdin.write(Buffer.from(png))) await new Promise((r) => ff.stdin.once('drain', r));
  }
  ff.stdin.end();
  return done;
}

/** Read a raster image as RGBA. PNG natively; other formats through ffmpeg when available. */
export function readImageRGBA(file) {
  if (/\.png$/i.test(file)) { const img = PNG.sync.read(fs.readFileSync(file)); return { width: img.width, height: img.height, data: img.data }; }
  if (!hasFfmpeg()) throw new Error('only PNG can be read without ffmpeg; convert the image to PNG first');
  const r = spawnSync('ffmpeg', ['-loglevel', 'error', '-i', file, '-f', 'image2pipe', '-c:v', 'png', '-frames:v', '1', '-'], { maxBuffer: 1 << 28 });
  if (r.status !== 0) throw new Error('could not decode ' + file);
  const img = PNG.sync.read(r.stdout);
  return { width: img.width, height: img.height, data: img.data };
}
