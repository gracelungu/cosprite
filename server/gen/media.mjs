// Image and video decoding for the generation pipeline. PNG is decoded in-process; other image
// formats (JPEG, WebP from some providers) and every video go through ffmpeg when it is installed.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { PNG } from 'pngjs';

const FFMPEG = process.env.COSPRITE_FFMPEG || 'ffmpeg';
const FFPROBE = process.env.COSPRITE_FFPROBE || 'ffprobe';

let ffmpegOk = null;
export async function hasFfmpeg() {
  if (ffmpegOk !== null) return ffmpegOk;
  ffmpegOk = await new Promise((ok) => execFile(FFMPEG, ['-version'], { timeout: 5000 }, (err) => ok(!err)));
  return ffmpegOk;
}
const NO_FFMPEG = 'This needs ffmpeg (brew install ffmpeg, or apt install ffmpeg) to read video and non-PNG images.';

export const isPNG = (buf) => buf.length > 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;

/** Any image buffer → RGBA { width, height, data }. */
export async function decodeImage(buf) {
  if (isPNG(buf)) { const p = PNG.sync.read(buf); return { width: p.width, height: p.height, data: p.data }; }
  if (!(await hasFfmpeg())) throw new Error('The image is not a PNG. ' + NO_FFMPEG);
  const png = await new Promise((ok, bad) => {
    const p = spawn(FFMPEG, ['-v', 'error', '-i', 'pipe:0', '-frames:v', '1', '-f', 'image2pipe', '-vcodec', 'png', 'pipe:1']);
    const chunks = []; let err = '';
    p.stdout.on('data', (c) => chunks.push(c));
    p.stderr.on('data', (c) => { err += c; });
    p.on('error', bad);
    p.on('close', (code) => (code === 0 ? ok(Buffer.concat(chunks)) : bad(new Error('ffmpeg could not read the image: ' + err.slice(0, 200)))));
    p.stdin.end(buf);
  });
  const p = PNG.sync.read(png);
  return { width: p.width, height: p.height, data: p.data };
}

export function encodeRGBA(img) {
  const png = new PNG({ width: img.width, height: img.height });
  png.data = Buffer.from(img.data.buffer, img.data.byteOffset, img.data.byteLength);
  return PNG.sync.write(png);
}

export async function videoDuration(file) {
  return new Promise((ok, bad) => execFile(FFPROBE, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { timeout: 20000 }, (err, out) => {
    if (err) return bad(new Error('ffprobe could not read the video: ' + err.message));
    const d = parseFloat(String(out).trim());
    d > 0 ? ok(d) : bad(new Error('could not read the video length'));
  }));
}

/**
 * Pull `count` evenly spaced frames from a video (optionally only between `start` and `end`
 * seconds), as RGBA images. `maxSide` downsizes big videos while decoding to keep memory sane.
 */
export async function videoFrames(file, { count = 12, start = 0, end = null, maxSide = 512 } = {}) {
  if (!(await hasFfmpeg())) throw new Error(NO_FFMPEG);
  const total = await videoDuration(file);
  const s = Math.max(0, Math.min(total, start || 0));
  const e = Math.max(s + 0.05, Math.min(total, end || total));
  const n = Math.max(1, Math.min(240, count | 0));
  const span = e - s;
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'cosprite-frames-'));
  try {
    // Sample at n frames over the span. fps filter picks the frame nearest each tick.
    const fps = n / span;
    const scale = `scale='if(gt(iw,ih),min(${maxSide},iw),-2)':'if(gt(iw,ih),-2,min(${maxSide},ih))':flags=area`;
    await new Promise((ok, bad) => execFile(FFMPEG, ['-v', 'error', '-ss', String(s), '-t', String(span), '-i', file, '-vf', `fps=${fps},${scale}`, '-frames:v', String(n), path.join(tmp, '%04d.png')], { timeout: 120000 }, (err, _o, se) => (err ? bad(new Error('ffmpeg failed: ' + (se || err.message).slice(0, 300))) : ok())));
    const names = (await fsp.readdir(tmp)).filter((x) => x.endsWith('.png')).sort();
    if (!names.length) throw new Error('ffmpeg produced no frames');
    const frames = [];
    for (const name of names) { const p = PNG.sync.read(fs.readFileSync(path.join(tmp, name))); frames.push({ width: p.width, height: p.height, data: p.data }); }
    return frames;
  } finally {
    await fsp.rm(tmp, { recursive: true, force: true });
  }
}
