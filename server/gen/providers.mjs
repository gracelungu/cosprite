// Image and video generation connectors. Each provider turns { prompt, reference images } into an
// image, and { prompt, start image } into a video, through the provider's own HTTP API. Nothing
// here is tied to one vendor: OpenAI and Gemini are called directly, and fal and Replicate give
// access to hundreds of other models by model id (any fal endpoint, any Replicate model).
//
// API keys come from the environment (OPENAI_API_KEY, GEMINI_API_KEY, FAL_KEY, REPLICATE_API_TOKEN)
// or from ~/.cosprite/providers.json (written by the app's settings, mode 600). Keys never leave
// this machine except to the provider they belong to, and the browser only ever sees whether one is set.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFileSync, spawn } from 'node:child_process';

const HOME = process.env.COSPRITE_HOME || process.env.STUDIO_HOME || path.join(os.homedir(), '.cosprite');
export const CONFIG_FILE = path.join(HOME, 'providers.json');

/**
 * The providers. `image` / `edit` / `video` are default model ids; every one can be changed in the
 * settings or per request. Model catalogues move fast, so these are only starting points.
 */
export const PROVIDERS = {
  fal: {
    name: 'fal', env: ['FAL_KEY', 'FAL_API_KEY'], site: 'https://fal.ai/dashboard/keys',
    image: 'google/nano-banana-2.1', edit: 'google/nano-banana-2.1/edit', video: 'fal-ai/kling-video/v3/pro/image-to-video',
    blurb: 'Hundreds of image and video models (Nano Banana, Flux, Kling, Veo, Wan…) by endpoint id.',
  },
  openai: {
    name: 'OpenAI', env: ['OPENAI_API_KEY'], site: 'https://platform.openai.com/api-keys',
    image: 'gpt-image-2.5-sunburst', edit: 'gpt-image-2.5-sunburst', video: null,
    blurb: 'GPT Image: generation and reference edits. No video.',
  },
  gemini: {
    name: 'Google Gemini', env: ['GEMINI_API_KEY', 'GOOGLE_API_KEY'], site: 'https://aistudio.google.com/apikey',
    image: 'gemini-3.1-flash-image-preview', edit: 'gemini-3.1-flash-image-preview', video: 'veo-3.1-lite-generate-preview',
    blurb: 'Nano Banana images and Veo video, straight from the Gemini API (what Sprite Studio used).',
  },
  codex: {
    name: 'Codex (ChatGPT)', env: [], cli: true, site: 'https://github.com/openai/codex',
    image: 'default', edit: 'default', video: null,
    blurb: 'OpenAI image generation through the Codex CLI and your ChatGPT sign-in ($imagegen). No API key needed.',
  },
  replicate: {
    name: 'Replicate', env: ['REPLICATE_API_TOKEN'], site: 'https://replicate.com/account/api-tokens',
    image: 'google/nano-banana', edit: 'google/nano-banana', video: 'kwaivgi/kling-v2.1',
    blurb: 'Any public model as owner/name or owner/name:version.',
  },
};

// ---------------------------------------------------------------------------------------
// Settings

export function readConfig() {
  try { return JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')); } catch { return { providers: {}, defaults: {} }; }
}

async function writeConfig(cfg) {
  await fsp.mkdir(HOME, { recursive: true });
  await fsp.writeFile(CONFIG_FILE, JSON.stringify(cfg, null, 2), { mode: 0o600 });
  try { await fsp.chmod(CONFIG_FILE, 0o600); } catch {}
}

const CODEX_BIN = () => process.env.CODEX_BIN || 'codex';
const codexFound = new Map();
/** Is the Codex CLI installed? (checked once per binary path) */
export function codexAvailable() {
  const bin = CODEX_BIN();
  if (!codexFound.has(bin)) {
    try { execFileSync(bin, ['--version'], { stdio: 'ignore', timeout: 5000 }); codexFound.set(bin, true); } catch { codexFound.set(bin, false); }
  }
  return codexFound.get(bin);
}

function keyFor(id, cfg = readConfig()) {
  const p = PROVIDERS[id];
  if (!p) return { key: null, source: null };
  if (p.cli) return codexAvailable() ? { key: 'cli', source: 'Codex CLI sign-in' } : { key: null, source: null };
  const saved = cfg.providers?.[id]?.key;
  if (saved) return { key: saved, source: 'settings' };
  for (const e of p.env) if (process.env[e]) return { key: process.env[e], source: e };
  return { key: null, source: null };
}

/** What the app may see: which providers are ready, their models, and the defaults. Never the keys. */
export function listProviders() {
  const cfg = readConfig();
  const list = Object.entries(PROVIDERS).map(([id, p]) => {
    const { key, source } = keyFor(id, cfg);
    const s = cfg.providers?.[id] || {};
    return {
      id, name: p.name, blurb: p.blurb, site: p.site, env: p.env,
      configured: !!key, source, hint: key && !p.cli ? '…' + key.slice(-4) : null, cli: !!p.cli,
      models: { image: s.image || p.image, edit: s.edit || p.edit, video: p.video === null ? null : s.video || p.video },
    };
  });
  const ready = list.filter((p) => p.configured);
  const pick = (kind) => {
    const want = cfg.defaults?.[kind];
    if (want && list.find((p) => p.id === want && p.configured && p.models[kind])) return want;
    return ready.find((p) => p.models[kind])?.id || null;
  };
  return { providers: list, defaults: { image: pick('image'), video: pick('video') }, configFile: CONFIG_FILE };
}

/** Save a key and/or model ids for a provider. An empty key string removes the saved key. */
export async function saveProvider(id, patch = {}) {
  if (!PROVIDERS[id]) throw new Error(`unknown provider "${id}" (one of ${Object.keys(PROVIDERS).join(', ')})`);
  const cfg = readConfig();
  cfg.providers = cfg.providers || {};
  const cur = { ...(cfg.providers[id] || {}) };
  if (typeof patch.key === 'string') { if (patch.key.trim()) cur.key = patch.key.trim(); else delete cur.key; }
  for (const k of ['image', 'edit', 'video']) if (typeof patch[k] === 'string') { if (patch[k].trim()) cur[k] = patch[k].trim(); else delete cur[k]; }
  cfg.providers[id] = cur;
  if (patch.defaultFor) { cfg.defaults = cfg.defaults || {}; for (const k of [].concat(patch.defaultFor)) cfg.defaults[k] = id; }
  await writeConfig(cfg);
  return listProviders();
}

function resolve(kind, provider, model, hasRefs) {
  const info = listProviders();
  const id = provider || info.defaults[kind];
  if (!id) throw new Error(`No ${kind} provider is set up. Add a key in cosprite (Sprite settings in the chat → Providers), install the Codex CLI, or set one of: ${Object.values(PROVIDERS).flatMap((p) => p.env).join(', ')}.`);
  const p = info.providers.find((x) => x.id === id);
  if (!p) throw new Error(`unknown provider "${id}"`);
  const { key } = keyFor(id);
  if (!key) throw new Error(PROVIDERS[id].cli ? 'The Codex CLI is not installed (npm install -g @openai/codex, then run codex once and sign in with ChatGPT).' : `${p.name} has no API key. Add one in cosprite (Sprite settings in the chat → Providers) or set ${p.env[0]}.`);
  const m = model || (kind === 'image' && hasRefs ? p.models.edit : p.models[kind]);
  if (!m) throw new Error(`${p.name} has no ${kind} model. Pick another provider.`);
  return { id, key, model: m };
}

// ---------------------------------------------------------------------------------------
// Helpers

let fetchImpl = (...a) => fetch(...a);
/** Tests swap the network out. */
export function setFetch(fn) { fetchImpl = fn || ((...a) => fetch(...a)); }

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const dataUri = (img) => `data:${img.mime || 'image/png'};base64,${Buffer.from(img.buffer).toString('base64')}`;

async function asJson(res, who) {
  const text = await res.text();
  let j; try { j = JSON.parse(text); } catch { j = null; }
  if (!res.ok) {
    const msg = j?.error?.message || j?.detail?.[0]?.msg || (typeof j?.detail === 'string' ? j.detail : null) || j?.error || text.slice(0, 300) || res.statusText;
    throw new Error(`${who}: ${res.status} ${typeof msg === 'string' ? msg : JSON.stringify(msg)}`);
  }
  return j;
}

async function download(url, headers = {}) {
  if (url.startsWith('data:')) {
    const m = url.match(/^data:([^;,]+)?(;base64)?,(.*)$/s);
    return { buffer: m[2] ? Buffer.from(m[3], 'base64') : Buffer.from(decodeURIComponent(m[3])), mime: m[1] || 'application/octet-stream' };
  }
  const res = await fetchImpl(url, { headers, redirect: 'follow' });
  if (!res.ok) throw new Error(`download failed: ${res.status} ${res.statusText}`);
  return { buffer: Buffer.from(await res.arrayBuffer()), mime: res.headers.get('content-type') || 'application/octet-stream' };
}

/** Wait for a long job. `check` returns a value when done, or undefined to keep waiting. */
async function poll(check, { every = 2000, timeout = 300000, onWait } = {}) {
  const t0 = Date.now();
  for (let i = 0; ; i++) {
    const v = await check(i);
    if (v !== undefined) return v;
    if (Date.now() - t0 > timeout) throw new Error(`timed out after ${Math.round(timeout / 1000)}s`);
    onWait?.(Math.round((Date.now() - t0) / 1000));
    await sleep(every);
  }
}

const ASPECTS = ['21:9', '16:9', '3:2', '4:3', '5:4', '1:1', '4:5', '3:4', '2:3', '9:16'];
function openaiSize(aspect) {
  if (!aspect || aspect === '1:1') return '1024x1024';
  const [a, b] = aspect.split(':').map(Number);
  return a > b ? '1536x1024' : '1024x1536';
}

// ---------------------------------------------------------------------------------------
// Image

/**
 * Generate one image.
 * @param {{provider?:string, model?:string, prompt:string, system?:string, images?:{buffer:Buffer,mime?:string}[],
 *   aspect?:string, resolution?:'1K'|'2K'|'4K', extra?:object, onStatus?:(s:string)=>void}} req
 * @returns {Promise<{buffer:Buffer, mime:string, provider:string, model:string}>}
 */
export async function generateImage(req) {
  const refs = req.images || [];
  const { id, key, model } = resolve('image', req.provider, req.model, refs.length > 0);
  if (id !== 'codex' && process.env.CODEX_SANDBOX_NETWORK_DISABLED === '1') throw new Error(SANDBOX_HELP);
  const status = req.onStatus || (() => {});
  const full = req.system ? `${req.system.trim()}\n\nREQUEST:\n${req.prompt}` : req.prompt;
  const aspect = ASPECTS.includes(req.aspect) ? req.aspect : undefined;
  status(`asking ${PROVIDERS[id].name} (${model})`);
  let out;
  if (id === 'codex') {
    out = await codexImage({ ...req, model: model === 'default' ? null : model, full }, status);
  } else if (id === 'openai') {
    let j;
    // gpt-image models can return real alpha; ask for it, and retry without if a model refuses.
    const alpha = req.transparent ? { background: 'transparent', output_format: 'png' } : {};
    const call = async (extra) => {
    if (refs.length) {
      const fd = new FormData();
      fd.append('model', model);
      fd.append('prompt', full);
      fd.append('size', openaiSize(aspect));
      refs.forEach((r, i) => fd.append('image[]', new Blob([r.buffer], { type: r.mime || 'image/png' }), `ref${i}.png`));
      for (const [k, v] of Object.entries({ ...extra, ...(req.extra || {}) })) fd.append(k, String(v));
      j = await asJson(await fetchImpl('https://api.openai.com/v1/images/edits', { method: 'POST', headers: { Authorization: `Bearer ${key}` }, body: fd }), 'OpenAI');
    } else {
      j = await asJson(await fetchImpl('https://api.openai.com/v1/images/generations', {
        method: 'POST', headers: { Authorization: `Bearer ${key}`, 'content-type': 'application/json' },
        body: JSON.stringify({ model, prompt: full, size: openaiSize(aspect), n: 1, ...extra, ...(req.extra || {}) }),
      }), 'OpenAI');
    }
    return j;
    };
    try { j = await call(alpha); } catch (e) { if (req.transparent && /background|output_format|transparen/i.test(e.message)) j = await call({}); else throw e; }
    const d = j?.data?.[0];
    if (d?.b64_json) out = { buffer: Buffer.from(d.b64_json, 'base64'), mime: 'image/png' };
    else if (d?.url) out = await download(d.url);
    else throw new Error('OpenAI returned no image');
  } else if (id === 'gemini') {
    const parts = [{ text: req.prompt }, ...refs.map((r) => ({ inlineData: { mimeType: r.mime || 'image/png', data: Buffer.from(r.buffer).toString('base64') } }))];
    const body = {
      contents: [{ role: 'user', parts }],
      generationConfig: { responseModalities: ['TEXT', 'IMAGE'], imageConfig: { imageSize: req.resolution || '1K', ...(aspect ? { aspectRatio: aspect } : {}) } },
      ...(req.system ? { systemInstruction: { parts: [{ text: req.system }] } } : {}),
      ...(req.extra || {}),
    };
    const j = await asJson(await fetchImpl(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST', headers: { 'x-goog-api-key': key, 'content-type': 'application/json' }, body: JSON.stringify(body),
    }), 'Gemini');
    const part = (j?.candidates || []).flatMap((c) => c?.content?.parts || []).find((p) => p.inlineData || p.inline_data);
    const inl = part?.inlineData || part?.inline_data;
    if (!inl) throw new Error('Gemini returned no image' + (j?.candidates?.[0]?.finishReason ? ` (${j.candidates[0].finishReason})` : ''));
    out = { buffer: Buffer.from(inl.data, 'base64'), mime: inl.mimeType || inl.mime_type || 'image/png' };
  } else if (id === 'fal') {
    const input = { prompt: full, num_images: 1, output_format: 'png', ...(aspect ? { aspect_ratio: aspect } : {}), ...(req.resolution ? { resolution: req.resolution } : {}) };
    if (refs.length) { input.image_urls = refs.map(dataUri); input.image_url = input.image_urls[0]; }
    const j = await falRun(key, model, { ...input, ...(req.extra || {}) }, status, 300000);
    const url = j?.images?.[0]?.url || j?.image?.url || j?.output?.url;
    if (!url) throw new Error('fal returned no image');
    out = await download(url);
  } else if (id === 'replicate') {
    const input = { prompt: full, output_format: 'png', ...(aspect ? { aspect_ratio: aspect } : {}) };
    if (refs.length) { input.image_input = refs.map(dataUri); input.image = input.image_input[0]; }
    const output = await replicateRun(key, model, { ...input, ...(req.extra || {}) }, status, 300000);
    const url = firstUrl(output);
    if (!url) throw new Error('Replicate returned no image');
    out = await download(url);
  }
  return { ...out, provider: id, model };
}

// ---------------------------------------------------------------------------------------
// Video

/**
 * Animate a start image into a short video.
 * @param {{provider?:string, model?:string, prompt:string, image:{buffer:Buffer,mime?:string}, duration?:number,
 *   aspect?:string, extra?:object, onStatus?:(s:string)=>void}} req
 * @returns {Promise<{buffer:Buffer, mime:string, provider:string, model:string}>}
 */
export async function generateVideo(req) {
  const { id, key, model } = resolve('video', req.provider, req.model, true);
  if (id !== 'codex' && process.env.CODEX_SANDBOX_NETWORK_DISABLED === '1') throw new Error(SANDBOX_HELP);
  const status = req.onStatus || (() => {});
  const seconds = Math.max(2, Math.min(15, Math.round(req.duration || 4)));
  status(`asking ${PROVIDERS[id].name} (${model}) for a ${seconds}s clip`);
  let out;
  if (id === 'gemini') {
    const base = 'https://generativelanguage.googleapis.com/v1beta';
    const veoSeconds = [4, 6, 8].reduce((a, b) => (Math.abs(b - seconds) < Math.abs(a - seconds) ? b : a));
    let op = await asJson(await fetchImpl(`${base}/models/${encodeURIComponent(model)}:predictLongRunning`, {
      method: 'POST', headers: { 'x-goog-api-key': key, 'content-type': 'application/json' },
      body: JSON.stringify({
        instances: [{ prompt: req.prompt, image: { bytesBase64Encoded: Buffer.from(req.image.buffer).toString('base64'), mimeType: req.image.mime || 'image/png' } }],
        parameters: { aspectRatio: req.aspect === '9:16' ? '9:16' : '16:9', durationSeconds: veoSeconds, ...(req.extra || {}) },
      }),
    }), 'Gemini Veo');
    op = await poll(async () => {
      if (op.done) return op;
      op = await asJson(await fetchImpl(`${base}/${op.name}`, { headers: { 'x-goog-api-key': key } }), 'Gemini Veo');
      return op.done ? op : undefined;
    }, { every: 5000, timeout: 600000, onWait: (s) => status(`rendering video… ${s}s`) });
    if (op.error) throw new Error('Gemini Veo: ' + (op.error.message || JSON.stringify(op.error)));
    const uri = op.response?.generateVideoResponse?.generatedSamples?.[0]?.video?.uri || op.response?.generatedVideos?.[0]?.video?.uri;
    if (!uri) throw new Error('Gemini Veo returned no video (it may have been filtered)');
    out = await download(uri, { 'x-goog-api-key': key });
  } else if (id === 'fal') {
    const img = dataUri(req.image);
    // Video endpoints name their start image differently; fal ignores the names a model doesn't use.
    const input = { prompt: req.prompt, image_url: img, start_image_url: img, duration: String(seconds), generate_audio: false, ...(req.aspect ? { aspect_ratio: req.aspect } : {}), ...(req.extra || {}) };
    const j = await falRun(key, model, input, status, 900000);
    const url = j?.video?.url || j?.videos?.[0]?.url || j?.output?.url;
    if (!url) throw new Error('fal returned no video');
    out = await download(url);
  } else if (id === 'replicate') {
    const img = dataUri(req.image);
    const output = await replicateRun(key, model, { prompt: req.prompt, start_image: img, image: img, first_frame_image: img, duration: seconds, ...(req.extra || {}) }, status, 900000);
    const url = firstUrl(output);
    if (!url) throw new Error('Replicate returned no video');
    out = await download(url);
  } else throw new Error(`${PROVIDERS[id].name} can’t make video`);
  return { ...out, mime: out.mime.startsWith('video/') ? out.mime : 'video/mp4', provider: id, model };
}

// ---------------------------------------------------------------------------------------
// Codex: `codex exec '$imagegen …'` draws with OpenAI's image model on the user's ChatGPT plan
// and saves a PNG. We ask it to write to a known path in a scratch folder, and fall back to the
// newest file in ~/.codex/generated_images.

let spawnImpl = spawn;
/** Tests swap the Codex process out. */
export function setSpawn(fn) { spawnImpl = fn || spawn; }

/** True inside a Codex agent's sandbox, where a nested `codex exec` and network calls are blocked. */
export function inCodexSandbox(env = process.env) { return !!env.CODEX_SANDBOX || env.CODEX_SANDBOX_NETWORK_DISABLED === '1'; }
const SANDBOX_HELP = 'You are running inside the Codex sandbox, which blocks a second Codex and network calls. Draw the sheet with your built-in image_gen tool instead, copy it into generated/, then run `sprite slice <sheet.png> <out.sprite.json> --frame-size 64 --colors 32` (see the cosprite-imagegen skill).';

async function codexImage(req, status) {
  if (inCodexSandbox()) throw new Error(SANDBOX_HELP);
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'cosprite-codex-'));
  const t0 = Date.now();
  try {
    const out = path.join(tmp, 'output.png');
    const args = ['exec', '--skip-git-repo-check', '--sandbox', 'workspace-write', '-C', tmp];
    if (req.model) args.push('-m', req.model);
    const refs = req.images || [];
    for (let i = 0; i < refs.length; i++) {
      const f = path.join(tmp, `reference-${i + 1}.png`);
      await fsp.writeFile(f, refs[i].buffer);
      args.push('-i', f);
    }
    const prompt = `$imagegen ${req.full}\n\n${refs.length ? `Use the attached reference image${refs.length > 1 ? 's' : ''} (also saved as reference-*.png in this folder) as described. ` : ''}Generate exactly ONE image and save it as a PNG at this exact path: ${out}\nDo not ask questions and do not create any other files.`;
    args.push(prompt);
    status('asking Codex to draw it with your ChatGPT plan');
    await new Promise((ok, bad) => {
      const p = spawnImpl(CODEX_BIN(), args, { cwd: tmp, env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });
      let err = '';
      const timer = setTimeout(() => { try { p.kill(); } catch {} bad(new Error('Codex took longer than 6 minutes')); }, 360000);
      p.stdout?.on('data', () => status('Codex is drawing…'));
      p.stderr?.on('data', (d) => { err = (err + d).slice(-2000); });
      p.on('error', (e) => { clearTimeout(timer); bad(e); });
      p.on('close', (code) => { clearTimeout(timer); code === 0 ? ok() : bad(new Error(`Codex exited with ${code}: ${err.trim().split('\n').slice(-3).join(' ')}`)); });
    });
    let file = fs.existsSync(out) ? out : null;
    if (!file) {
      // the image tool saves into CODEX_HOME/generated_images; take the newest one from this run
      const dirs = [path.join(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'generated_images'), tmp];
      let best = null;
      for (const d of dirs) {
        const walk = async (dir) => {
          for (const e of await fsp.readdir(dir, { withFileTypes: true }).catch(() => [])) {
            const f = path.join(dir, e.name);
            if (e.isDirectory()) { await walk(f); continue; }
            if (!/\.(png|jpe?g|webp)$/i.test(e.name) || /^reference-\d+\.png$/.test(e.name)) continue;
            const st = await fsp.stat(f);
            if (st.mtimeMs >= t0 - 1000 && (!best || st.mtimeMs > best.t)) best = { f, t: st.mtimeMs };
          }
        };
        await walk(d);
      }
      file = best?.f || null;
    }
    if (!file) throw new Error('Codex finished but saved no image. Check that your ChatGPT plan includes image generation.');
    const buffer = await fsp.readFile(file);
    return { buffer, mime: /\.jpe?g$/i.test(file) ? 'image/jpeg' : /\.webp$/i.test(file) ? 'image/webp' : 'image/png' };
  } finally {
    await fsp.rm(tmp, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------------------------------
// fal and Replicate job runners

async function falRun(key, model, input, status, timeout) {
  const headers = { Authorization: `Key ${key}`, 'content-type': 'application/json' };
  const sub = await asJson(await fetchImpl(`https://queue.fal.run/${model}`, { method: 'POST', headers, body: JSON.stringify(input) }), 'fal');
  if (sub.images || sub.video) return sub; // some endpoints answer synchronously
  const statusUrl = sub.status_url, responseUrl = sub.response_url;
  if (!statusUrl || !responseUrl) throw new Error('fal: unexpected queue reply');
  await poll(async () => {
    const s = await asJson(await fetchImpl(statusUrl, { headers }), 'fal');
    if (s.status === 'COMPLETED') { if (s.error) throw new Error('fal: ' + s.error); return true; }
    if (s.status === 'IN_QUEUE') status(`in fal's queue${s.queue_position != null ? ` (position ${s.queue_position})` : ''}`);
    return undefined;
  }, { every: 2000, timeout, onWait: (t) => status(`generating… ${t}s`) });
  return asJson(await fetchImpl(responseUrl, { headers }), 'fal');
}

async function replicateRun(key, model, input, status, timeout) {
  const headers = { Authorization: `Bearer ${key}`, 'content-type': 'application/json', Prefer: 'wait=30' };
  const [name, version] = model.split(':');
  const url = version ? 'https://api.replicate.com/v1/predictions' : `https://api.replicate.com/v1/models/${name}/predictions`;
  let p = await asJson(await fetchImpl(url, { method: 'POST', headers, body: JSON.stringify(version ? { version, input } : { input }) }), 'Replicate');
  p = await poll(async () => {
    if (p.status === 'succeeded') return p;
    if (p.status === 'failed' || p.status === 'canceled') throw new Error('Replicate: ' + (p.error || p.status));
    p = await asJson(await fetchImpl(p.urls.get, { headers: { Authorization: `Bearer ${key}` } }), 'Replicate');
    return p.status === 'succeeded' ? p : undefined;
  }, { every: 2000, timeout, onWait: (t) => status(`generating… ${t}s`) });
  return p.output;
}

function firstUrl(o) {
  if (!o) return null;
  if (typeof o === 'string') return o;
  if (Array.isArray(o)) return firstUrl(o[0]);
  return o.url || o.video || o.image || null;
}
