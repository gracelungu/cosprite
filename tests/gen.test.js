// Generation pipeline against fake provider APIs (no network, no keys spent).
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { PNG } from 'pngjs';
import { createSprite, stringifySprite, parseSprite, pack } from '../shared/spritefmt.js';
import { fakeSheet } from './helpers/fake-sheet.js';

let P, G, root, home;
const saved = {};
const ENV = ['CODEX_BIN', 'CODEX_ARGS_LOG', 'FAL_KEY', 'FAL_API_KEY', 'OPENAI_API_KEY', 'GEMINI_API_KEY', 'GOOGLE_API_KEY', 'REPLICATE_API_TOKEN', 'COSPRITE_HOME'];
const png = (img) => { const p = new PNG({ width: img.width, height: img.height }); p.data = Buffer.from(img.data); return PNG.sync.write(p); };
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
let hasFfmpeg = true;
try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); } catch { hasFfmpeg = false; }

beforeAll(async () => {
  for (const k of ENV) { saved[k] = process.env[k]; delete process.env[k]; }
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'cos-gen-home-'));
  process.env.COSPRITE_HOME = home;
  process.env.CODEX_BIN = '/nonexistent/codex'; // a real signed-in Codex on this machine must not count as set up
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cos-gen-')));
  P = await import('../server/gen/providers.mjs');
  G = await import('../server/gen/pipeline.mjs');
});
afterAll(() => { P.setFetch(null); for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } });

describe('providers', () => {
  it('reports nothing set up, then picks up env keys and saved settings without exposing keys', async () => {
    expect(P.listProviders().defaults.image).toBeNull();
    await expect(G.genSheet({ root }, { prompt: 'x' })).rejects.toThrow(/No image provider/);
    process.env.FAL_KEY = 'fal-secret-1234';
    let info = P.listProviders();
    expect(info.defaults).toEqual({ image: 'fal', video: 'fal' });
    const fal = info.providers.find((p) => p.id === 'fal');
    expect(fal).toMatchObject({ configured: true, source: 'FAL_KEY', hint: '…1234' });
    expect(JSON.stringify(info)).not.toContain('fal-secret');
    info = await P.saveProvider('openai', { key: 'sk-test-9999', image: 'my-image-model', defaultFor: ['image'] });
    expect(info.defaults.image).toBe('openai');
    expect(info.providers.find((p) => p.id === 'openai').models.image).toBe('my-image-model');
    expect((fs.statSync(P.CONFIG_FILE).mode & 0o777).toString(8)).toBe('600');
    await P.saveProvider('openai', { key: '', image: '', defaultFor: ['image'] });
    expect(P.listProviders().providers.find((p) => p.id === 'openai').configured).toBe(false);
  });
});

describe('sheet generation through fal', () => {
  it('generates, slices and saves a sprite, keeping the raw image', async () => {
    process.env.FAL_KEY = 'fal-secret-1234';
    const sheet = fakeSheet(4, { cell: 120, s: 60, offsets: [0, 6, -6, 2] });
    const calls = [];
    P.setFetch(async (url, init = {}) => {
      calls.push({ url, init });
      if (url === 'https://queue.fal.run/google/nano-banana-2.1') return json({ request_id: 'r1', status_url: 'https://queue.fal.run/google/requests/r1/status', response_url: 'https://queue.fal.run/google/requests/r1' });
      if (url.endsWith('/status')) return json({ status: 'COMPLETED' });
      if (url.endsWith('/r1')) return json({ images: [{ url: 'data:image/png;base64,' + png(sheet).toString('base64') }] });
      throw new Error('unexpected ' + url);
    });
    const statuses = [];
    const r = await G.genSheet({ root, onStatus: (s) => statuses.push(s) }, { prompt: 'knight walking', frames: 4, frameSize: 32, colors: 8 });
    expect(r.path).toBe('characters/knight-walking.sprite.json');
    expect(r.frames).toBe(4);
    expect(Math.max(r.width, r.height)).toBe(32);
    expect(fs.existsSync(path.join(root, r.source))).toBe(true);
    const body = JSON.parse(calls[0].init.body);
    expect(body.prompt).toMatch(/exactly 2 columns × 2 rows/);
    expect(body.prompt).toMatch(/knight walking/);
    expect(calls[0].init.headers.Authorization).toBe('Key fal-secret-1234');
    const doc = parseSprite(fs.readFileSync(path.join(root, r.path), 'utf8'));
    expect(doc.meta.generated).toMatchObject({ kind: 'sheet', provider: 'fal', prompt: 'knight walking' });
    expect(doc.tags[0].name).toBe('knight-walking');
    expect(statuses.some((s) => /slicing/.test(s))).toBe(true);
    // a second run never overwrites
    const r2 = await G.genSheet({ root }, { prompt: 'knight walking', frames: 4 });
    expect(r2.path).toBe('characters/knight-walking-2.sprite.json');
  });

  it('sends project sprites as big reference images', async () => {
    const doc = createSprite(8, 8); doc.layers[0].cels[0] = new Uint32Array(64).fill(pack(10, 200, 10));
    fs.mkdirSync(path.join(root, 'characters'), { recursive: true });
    fs.writeFileSync(path.join(root, 'characters', 'slime.sprite.json'), stringifySprite(doc));
    const ref = await G.loadReference(root, 'characters/slime.sprite.json');
    expect(ref.width).toBe(512);
    await expect(G.loadReference(root, '../outside.png')).rejects.toThrow(/escapes/);
  });
});

describe('frame edit through OpenAI', () => {
  it('redraws one frame and snaps it to the sprite palette', async () => {
    delete process.env.FAL_KEY;
    process.env.OPENAI_API_KEY = 'sk-test';
    const doc = createSprite(16, 16, { frames: 2 });
    const red = pack(220, 20, 20), blue = pack(20, 20, 220);
    doc.layers[0].cels = [new Uint32Array(256).fill(red), new Uint32Array(256).fill(red)];
    doc.layers[0].cels[0][0] = blue;
    fs.writeFileSync(path.join(root, 'hero.sprite.json'), stringifySprite(doc));
    // the "model" answers with a 512px image: a slightly-off blue square on white
    const out = fakeSheet(1, { cell: 512, s: 256, colors: [[30, 30, 210]] });
    let form;
    P.setFetch(async (url, init) => {
      expect(url).toBe('https://api.openai.com/v1/images/edits');
      form = init.body;
      return json({ data: [{ b64_json: png(out).toString('base64') }] });
    });
    const r = await G.editFrame({ root }, { sprite: 'hero.sprite.json', frame: 1, prompt: 'make it blue' });
    expect(r.frame).toBe(1);
    expect(form.get('model')).toBe('gpt-image-2.5-sunburst');
    expect(form.get('prompt')).toMatch(/make it blue/);
    const back = parseSprite(fs.readFileSync(path.join(root, 'hero.sprite.json'), 'utf8'));
    const cel = back.layers[0].cels[1];
    expect(cel[8 * 16 + 8]).toBe(blue); // centre snapped to the sprite's own blue
    expect(cel[0]).toBe(0); // white background removed
    expect(back.layers[0].cels[0][1]).toBe(red); // other frames untouched
    delete process.env.OPENAI_API_KEY;
  });
});

describe('Gemini image', () => {
  it('reads inline image data from generateContent', async () => {
    process.env.GEMINI_API_KEY = 'g-key';
    const img = fakeSheet(1);
    let body;
    P.setFetch(async (url, init) => {
      expect(url).toMatch(/models\/gemini-3\.1-flash-image-preview:generateContent$/);
      body = JSON.parse(init.body);
      return json({ candidates: [{ content: { parts: [{ text: 'here' }, { inlineData: { mimeType: 'image/png', data: png(img).toString('base64') } }] } }] });
    });
    const r = await G.genImage({ root }, { prompt: 'a potion', provider: 'gemini' });
    expect(r.image).toMatch(/^generated\/a-potion-\d+\.png$/);
    expect(body.generationConfig.responseModalities).toContain('IMAGE');
    delete process.env.GEMINI_API_KEY;
  });
});

describe('Codex as an image provider', () => {
  it('needs no key, runs codex exec with $imagegen and the references, and reads the saved PNG', async () => {
    process.env.CODEX_BIN = '/nonexistent/codex';
    expect(P.listProviders().providers.find((p) => p.id === 'codex').configured).toBe(false);
    const bin = new URL('./helpers/codex-fixture.mjs', import.meta.url).pathname;
    process.env.CODEX_BIN = bin;
    process.env.CODEX_ARGS_LOG = path.join(home, 'codex-args.json');
    const codex = P.listProviders().providers.find((p) => p.id === 'codex');
    expect(codex).toMatchObject({ configured: true, cli: true, hint: null });
    const r = await G.genImage({ root }, { prompt: 'a blue gem', provider: 'codex', refs: ['hero.sprite.json'] });
    expect(r).toMatchObject({ provider: 'codex', width: 64, height: 64 });
    const log = JSON.parse(fs.readFileSync(process.env.CODEX_ARGS_LOG, 'utf8'));
    expect(log.args.slice(0, 2)).toEqual(['exec', '--skip-git-repo-check']);
    expect(log.args).toContain('-i');
    expect(log.args[log.args.length - 1]).toMatch(/^\$imagegen [\s\S]*a blue gem/);
    expect(log.refs).toContain('reference-1.png');
  });
});

describe.skipIf(!hasFfmpeg)('video → sprite', () => {
  it('animates a start frame through a video model and extracts frames', async () => {
    process.env.FAL_KEY = 'fal-secret-1234';
    // a 2 s clip of a dark box moving right on white
    const clip = path.join(root, 'clip.mp4');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=white:s=320x240:d=2:r=24', '-f', 'lavfi', '-i', 'color=black:s=60x80:d=2:r=24', '-filter_complex', "[0][1]overlay=x='40+t*60':y=80", '-pix_fmt', 'yuv420p', '-y', clip]);
    const video = fs.readFileSync(clip);
    let input;
    P.setFetch(async (url, init = {}) => {
      if (url === 'https://queue.fal.run/fal-ai/kling-video/v3/pro/image-to-video') { input = JSON.parse(init.body); return json({ status_url: 'https://q/s', response_url: 'https://q/r' }); }
      if (url === 'https://q/s') return json({ status: 'COMPLETED' });
      if (url === 'https://q/r') return json({ video: { url: 'https://cdn/v.mp4' } });
      if (url === 'https://cdn/v.mp4') return new Response(video, { headers: { 'content-type': 'video/mp4' } });
      throw new Error('unexpected ' + url);
    });
    const r = await G.genAnimation({ root }, { ref: 'hero.sprite.json', motion: 'slides right', frames: 6, frameSize: 48, colors: 4 });
    expect(r.frames).toBe(6);
    expect(input.start_image_url).toMatch(/^data:image\/png;base64,/);
    expect(input.prompt).toMatch(/slides right/);
    expect(fs.existsSync(path.join(root, r.video))).toBe(true);
    const doc = parseSprite(fs.readFileSync(path.join(root, r.path), 'utf8'));
    expect(doc.frames).toHaveLength(6);
    // anchor "none" keeps the motion: the box moves right across frames
    const firstX = (cel) => { for (let x = 0; x < doc.width; x++) for (let y = 0; y < doc.height; y++) if (cel?.[y * doc.width + x]) return x; return -1; };
    expect(firstX(doc.layers[0].cels[5])).toBeGreaterThan(firstX(doc.layers[0].cels[0]));
    // and an existing video asset imports the same way
    const v = await G.fromVideo({ root }, { video: 'clip.mp4', frames: 4 });
    expect(v.frames).toBe(4);
  }, 60000);
});

describe('codex sandbox', () => {
  it('explains the image_gen + slice route instead of nesting Codex inside its own sandbox', async () => {
    process.env.CODEX_SANDBOX = 'seatbelt';
    try {
      expect(P.inCodexSandbox()).toBe(true);
      await expect(P.generateImage({ prompt: 'x', provider: 'codex' })).rejects.toThrow(/image_gen.*sprite slice/s);
    } finally { delete process.env.CODEX_SANDBOX; }
  });
});

describe('transparent output', () => {
  it('asks OpenAI for alpha, and clears a white backdrop when a model ignores it', async () => {
    const { encodeRGBA } = await import('../server/gen/media.mjs');
    const w = 8, h = 8, data = new Uint8ClampedArray(w * h * 4).fill(255);
    for (const p of [27, 28, 35, 36]) { data[p * 4] = 200; data[p * 4 + 1] = 0; data[p * 4 + 2] = 0; }
    const png = encodeRGBA({ width: w, height: h, data });
    let sent;
    P.setFetch(async (url, init) => { sent = JSON.parse(init.body); return json({ data: [{ b64_json: Buffer.from(png).toString('base64') }] }); });
    process.env.OPENAI_API_KEY = 'sk-test';
    try {
      const r = await G.genImage({ root }, { prompt: 'a red gem', provider: 'openai' });
      expect(sent).toMatchObject({ background: 'transparent', output_format: 'png' });
      const out = PNG.sync.read(fs.readFileSync(path.join(root, r.image)));
      expect(out.data[3]).toBe(0); // the white corner is gone
      expect(out.data[(27 * 4) + 3]).toBe(255); // the gem stays
    } finally { delete process.env.OPENAI_API_KEY; P.setFetch(null); }
  });
});
