#!/usr/bin/env node
// cosprite local server: serves the app, reads/writes the asset workspace, watches it for
// changes (from you or from an agent), and runs Claude Code / Codex for the agent panel.
import express from 'express';
import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { exec, execFile } from 'node:child_process';
import { WebSocketServer } from 'ws';
import chokidar from 'chokidar';
import {
  resolveIn, listTree, ensureWorkspace, renderSprite, parseSprite, decodePNG, kindOf,
} from './workspace.mjs';
import { spriteFromRGBA, stringifySprite } from '../shared/spritefmt.js';
import { readAseprite } from './aseprite.mjs';
import { ChatRun, detectProviders, spawnPty, hostInfo, loadPty, modelCatalog } from './agents.mjs';
import { listSkills, seedSkills } from './skills.mjs';
import { listSessions, loadSession } from './history.mjs';
import { listConnectors, addConnector, removeConnector } from './connectors.mjs';
import { makeGuards, httpGuard, upgradeAllowed, FILE_HEADERS } from './security.mjs';
import { listProviders, saveProvider } from './gen/providers.mjs';
import * as gen from './gen/pipeline.mjs';
import { hasFfmpeg } from './gen/media.mjs';
import { ENGINES, DEFAULT_PARENT, readRegistry, projectMeta, writeMeta, scaffold, remember, knownProjects, safeName } from './projects.mjs';

const APP_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const arg = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
const DEV = argv.includes('--dev');
// COSPRITE_* settings; the older STUDIO_* names still work.
const env = (name) => process.env['COSPRITE_' + name] ?? process.env['STUDIO_' + name];
const PORT = Number(arg('--port') || env('PORT') || 4777);
const HOST = arg('--host') || env('HOST') || '127.0.0.1';
const SAMPLE = path.join(APP_DIR, 'workspace');
const explicit = arg('--workspace') || env('WORKSPACE');
const remembered = readRegistry().current;
/** The open project's folder. Every file API, the watcher and the agents work inside it. */
let ROOT = path.resolve(explicit || (remembered && fs.existsSync(remembered) ? remembered : SAMPLE));
let PROJECT = null;

async function prepare(root) {
  await fsp.mkdir(root, { recursive: true });
  const meta = await projectMeta(root, root === SAMPLE ? 'Sample project' : undefined);
  await ensureWorkspace(root, APP_DIR, { seed: root === SAMPLE, meta, engine: ENGINES[meta.engine] });
  await seedSkills(root, APP_DIR).catch((e) => console.warn('could not seed skills:', e.message));
  await remember(root, meta);
  return meta;
}
PROJECT = await prepare(ROOT);

const app = express();
const guards = makeGuards({ host: HOST, port: PORT, dev: DEV });
app.disable('x-powered-by');
app.use(httpGuard(guards));
app.use(express.json({ limit: '50mb' }));

const wrap = (fn) => (req, res) => Promise.resolve(fn(req, res)).catch((e) => {
  res.status(e.status || (e.code === 'ENOENT' ? 404 : 500)).json({ error: String(e.message || e) });
});

app.get('/api/info', wrap(async (_req, res) => {
  res.json({ workspace: ROOT, workspaceName: PROJECT?.name || path.basename(ROOT), project: { path: ROOT, ...PROJECT, layout: ENGINES[PROJECT?.engine || 'none'] }, appDir: APP_DIR, host: hostInfo(), pty: !!(await loadPty()) });
}));

// ---------------------------------------------------------------------------------------
// Projects

app.get('/api/projects', wrap(async (_req, res) => {
  res.json({ current: { path: ROOT, ...PROJECT }, projects: knownProjects(), engines: ENGINES, defaultParent: DEFAULT_PARENT, home: os.homedir() });
}));

app.post('/api/projects/create', wrap(async (req, res) => {
  const name = safeName(req.body.name);
  if (!name) return res.status(400).json({ error: 'Give the project a name' });
  const engine = ENGINES[req.body.engine] ? req.body.engine : 'none';
  const parent = path.resolve(String(req.body.parent || DEFAULT_PARENT).replace(/^~(?=$|\/)/, os.homedir()));
  const root = path.join(parent, name);
  if (fs.existsSync(root) && (await fsp.readdir(root)).filter((n) => !n.startsWith('.')).length) return res.status(409).json({ error: `${root.replace(os.homedir(), '~')} already exists and isn’t empty. Open it instead, or pick another name.` });
  await fsp.mkdir(root, { recursive: true });
  await writeMeta(root, { name, engine, createdAt: Date.now() });
  await scaffold(root, engine);
  await switchProject(root);
  res.json({ ok: true, path: root });
}));

app.post('/api/projects/open', wrap(async (req, res) => {
  const root = path.resolve(String(req.body.path || '').replace(/^~(?=$|\/)/, os.homedir()));
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) return res.status(404).json({ error: 'That folder doesn’t exist' });
  await switchProject(root);
  res.json({ ok: true, path: root });
}));

app.post('/api/projects/update', wrap(async (req, res) => {
  const meta = { ...PROJECT };
  if (req.body.name) meta.name = safeName(req.body.name) || meta.name;
  if (req.body.engine && ENGINES[req.body.engine]) meta.engine = req.body.engine;
  await writeMeta(ROOT, meta);
  if (req.body.engine) await scaffold(ROOT, meta.engine);
  await switchProject(ROOT);
  res.json({ ok: true });
}));

/** Native folder picker (macOS: Finder's "Choose folder" dialog). Returns { path } or { canceled }. */
app.post('/api/pick-folder', wrap(async (req, res) => {
  if (process.platform !== 'darwin') return res.status(501).json({ error: 'Folder picking needs macOS here; type a path instead.' });
  const start = String(req.body.start || '').replace(/^~(?=$|\/)/, os.homedir());
  const where = start && fs.existsSync(start) ? start : os.homedir();
  const prompt = String(req.body.prompt || 'Choose a folder').replace(/["\\]/g, '');
  const script = `POSIX path of (choose folder with prompt "${prompt}" default location (POSIX file "${where.replace(/["\\]/g, '')}"))`;
  execFile('osascript', ['-e', 'tell application "System Events" to activate', '-e', script], { timeout: 300000 }, (err, out) => {
    if (err) return res.json({ canceled: true });
    res.json({ path: out.trim().replace(/\/$/, '') });
  });
}));

app.post('/api/reveal', wrap(async (req, res) => {
  const target = req.body.path ? resolveIn(ROOT, req.body.path) : ROOT;
  if (process.platform === 'darwin') execFile('open', ['-R', target], () => {});
  else execFile(process.platform === 'win32' ? 'explorer' : 'xdg-open', [path.dirname(target)], () => {});
  res.json({ ok: true });
}));

app.get('/api/agents', wrap(async (req, res) => res.json(await detectProviders(req.query.refresh === '1'))));

app.get('/api/history', wrap(async (_req, res) => res.json(await listSessions(ROOT))));
app.get('/api/history/:id', wrap(async (req, res) => res.json(await loadSession(ROOT, req.params.id))));

app.get('/api/models', wrap(async (req, res) => res.json(await modelCatalog(String(req.query.provider || 'claude'), ROOT, req.query.refresh === '1'))));

app.get('/api/connectors', wrap(async (req, res) => res.json(await listConnectors(ROOT, req.query.refresh === '1'))));
app.post('/api/connectors/add', wrap(async (req, res) => res.json({ ok: true, output: await addConnector(ROOT, req.body) })));
app.post('/api/connectors/remove', wrap(async (req, res) => res.json({ ok: true, output: await removeConnector(ROOT, String(req.body.name || '')) })));

app.get('/api/skills', wrap(async (_req, res) => res.json(await listSkills(ROOT))));

app.get('/api/tree', wrap(async (_req, res) => res.json(await listTree(ROOT))));

app.get('/api/file', wrap(async (req, res) => {
  const abs = resolveIn(ROOT, req.query.path);
  // Every asset is served as-is (binary formats like fonts, models and Aseprite files included);
  // range requests work, so audio and video can seek.
  const type = /\.(json|tmj|tsj|ldtk|gltf)$/i.test(abs) ? 'application/json' : /\.(md|txt|csv|tsv|yaml|yml|yarn|ink|tscn|tres|gd|gdshader|shader|glsl|hlsl|cs|prefab|unity|asset|mat|lua|godot|import|atlas|fnt|bdf|gpl|hex|pal|tmx|tsx|xml|toml|ini|cfg|yy|gml|uproject)$/i.test(abs) ? 'text/plain; charset=utf-8' : undefined;
  res.sendFile(abs, { headers: { 'Cache-Control': 'no-cache', ...FILE_HEADERS, ...(type ? { 'Content-Type': type } : {}) } });
}));

app.put('/api/file', wrap(async (req, res) => {
  const abs = resolveIn(ROOT, req.body.path);
  await fsp.mkdir(path.dirname(abs), { recursive: true });
  if (req.body.base64) await fsp.writeFile(abs, Buffer.from(req.body.base64, 'base64'));
  else await fsp.writeFile(abs, String(req.body.content ?? ''));
  res.json({ ok: true });
}));

app.post('/api/mkdir', wrap(async (req, res) => {
  await fsp.mkdir(resolveIn(ROOT, req.body.path), { recursive: true });
  res.json({ ok: true });
}));

app.post('/api/rename', wrap(async (req, res) => {
  const from = resolveIn(ROOT, req.body.from), to = resolveIn(ROOT, req.body.to);
  if (fs.existsSync(to)) return res.status(409).json({ error: 'a file with that name already exists' });
  await fsp.mkdir(path.dirname(to), { recursive: true });
  await fsp.rename(from, to);
  res.json({ ok: true });
}));

app.post('/api/duplicate', wrap(async (req, res) => {
  const from = resolveIn(ROOT, req.body.path);
  const m = String(req.body.path).match(/^(.*?)((\.sprite|\.scene)?\.[a-z0-9]+)?$/i);
  const stem = m[1], ext = m[2] || '';
  let n = 2, rel;
  do { rel = `${stem} copy${n > 2 ? ' ' + n : ''}${ext}`; n++; } while (fs.existsSync(resolveIn(ROOT, rel)));
  await fsp.cp(from, resolveIn(ROOT, rel), { recursive: true });
  res.json({ ok: true, path: rel });
}));

app.delete('/api/file', wrap(async (req, res) => {
  const abs = resolveIn(ROOT, req.query.path);
  if (abs === ROOT) return res.status(400).json({ error: 'refusing to delete the workspace' });
  // Move to a workspace trash rather than deleting outright.
  const trash = path.join(ROOT, '.studio', 'trash', Date.now() + '_' + path.basename(abs));
  await fsp.mkdir(path.dirname(trash), { recursive: true });
  await fsp.rename(abs, trash);
  res.json({ ok: true });
}));

// Server-side PNG render of a sprite (used for thumbnails and by agents through the CLI).
app.get('/api/preview', wrap(async (req, res) => {
  const abs = resolveIn(ROOT, req.query.path);
  if (/\.vector\.json$/i.test(abs)) {
    // vector drawings preview as SVG (rest pose, or a clip frame with ?clip=&frame=)
    const { parseVector } = await import('../shared/vector/model.js');
    const { toSVG, isProjectHref } = await import('../shared/vector/svg.js');
    const doc = parseVector(await fsp.readFile(abs, 'utf8'));
    // an SVG shown as <img> cannot fetch files: embed project images
    const embedded = new Map();
    const { walk } = await import('../shared/vector/model.js');
    const hrefs = []; walk(doc.nodes, (n) => { if (n.type === 'image' && isProjectHref(n.href)) hrefs.push(n.href); });
    for (const h of new Set(hrefs)) {
      try { const ext = path.extname(h).slice(1).toLowerCase(); embedded.set(h, `data:image/${ext === 'jpg' ? 'jpeg' : ext === 'svg' ? 'svg+xml' : ext};base64,${(await fsp.readFile(resolveIn(ROOT, h))).toString('base64')}`); } catch {}
    }
    const resolveHref = (h) => embedded.get(h) ?? (isProjectHref(h) ? null : h);
    let pose;
    if (req.query.clip && doc.rig) { const { createPlayer } = await import('../shared/rig/evaluate.js'); pose = createPlayer(doc, String(req.query.clip)).frame(Number(req.query.frame || 0)); }
    const k = Math.min(1, 320 / Math.max(doc.width, doc.height)) * Number(req.query.scale || 1);
    return res.set('Cache-Control', 'no-store').type('image/svg+xml').send(toSVG(doc, { scale: k, pose, resolveHref }));
  }
  const doc = /\.(aseprite|ase)$/i.test(abs) ? readAseprite(await fsp.readFile(abs)) : parseSprite(await fsp.readFile(abs, 'utf8'));
  const png = renderSprite(doc, { frame: Number(req.query.frame || 0), scale: Number(req.query.scale || 1), sheet: req.query.sheet === '1' });
  res.set('Cache-Control', 'no-store').type('png').send(png);
}));

// Aseprite: frame timing and tags for the animated preview, and a one-click import.
app.get('/api/aseprite', wrap(async (req, res) => {
  const doc = readAseprite(await fsp.readFile(resolveIn(ROOT, req.query.path)));
  res.json({ width: doc.width, height: doc.height, frames: doc.frames.map((f) => f.duration), tags: doc.tags, layers: doc.layers.map((l) => l.name) });
}));
app.post('/api/import-aseprite', wrap(async (req, res) => {
  const src = String(req.body.path || '');
  const doc = readAseprite(await fsp.readFile(resolveIn(ROOT, src)));
  let rel = src.replace(/\.(aseprite|ase)$/i, '.sprite.json'), n = 2;
  while (fs.existsSync(resolveIn(ROOT, rel))) rel = src.replace(/\.(aseprite|ase)$/i, ` ${n++}.sprite.json`);
  await fsp.writeFile(resolveIn(ROOT, rel), stringifySprite(doc));
  res.json({ ok: true, path: rel });
}));

// Import an image (PNG) as a sprite, optionally slicing it into frames.
app.post('/api/import-png', wrap(async (req, res) => {
  const buf = Buffer.from(req.body.base64, 'base64');
  const img = decodePNG(buf);
  const doc = spriteFromRGBA(img.data, img.width, img.height, {
    frameWidth: req.body.frameWidth || img.width, frameHeight: req.body.frameHeight || img.height,
    duration: req.body.duration || 100,
  });
  let rel = req.body.path;
  let n = 2;
  while (fs.existsSync(resolveIn(ROOT, rel))) rel = req.body.path.replace(/\.sprite\.json$/, ` ${n++}.sprite.json`);
  await fsp.mkdir(path.dirname(resolveIn(ROOT, rel)), { recursive: true });
  await fsp.writeFile(resolveIn(ROOT, rel), stringifySprite(doc));
  res.json({ ok: true, path: rel });
}));

// ---------------------------------------------------------------------------------------
// AI generation (Sprite Studio flows): image/video providers, sheets, animation, frame edits.
// Each call can take minutes; progress goes out on the event socket as { type: 'gen', id, text }.

app.get('/api/gen/providers', wrap(async (_req, res) => res.json({ ...listProviders(), ffmpeg: await hasFfmpeg() })));
app.post('/api/gen/providers', wrap(async (req, res) => {
  const { id, key, image, edit, video, defaultFor } = req.body || {};
  res.json(await saveProvider(String(id || ''), { key, image, edit, video, defaultFor }));
}));

const GEN = { image: gen.genImage, sheet: gen.genSheet, turnaround: gen.genTurnaround, animate: gen.genAnimation, 'from-image': gen.fromImage, 'from-video': gen.fromVideo, 'edit-frame': gen.editFrame };
app.post('/api/gen/:op', wrap(async (req, res) => {
  const fn = GEN[req.params.op];
  if (!fn) return res.status(404).json({ error: 'unknown generation ' + req.params.op });
  const id = String(req.body.jobId || Date.now());
  const ctx = { root: ROOT, folders: ENGINES[PROJECT?.engine || 'none']?.folders, onStatus: (text) => broadcast({ type: 'gen', id, text }) };
  try {
    const out = await fn(ctx, req.body || {});
    broadcast({ type: 'gen', id, done: true, result: out });
    res.json({ ok: true, ...out });
  } catch (e) {
    broadcast({ type: 'gen', id, done: true, error: String(e.message || e) });
    throw e;
  }
}));

// ---------------------------------------------------------------------------------------
// Static app

const dist = path.join(APP_DIR, 'dist');
if (!DEV && fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.get('*', (_req, res) => res.sendFile(path.join(dist, 'index.html')));
} else if (!DEV) {
  app.get('/', (_req, res) => res.type('text').send('Build the app first: npm run build (or use npm run dev).'));
}

const server = http.createServer(app);

// ---------------------------------------------------------------------------------------
// Event socket: file changes + chat runs

const wss = new WebSocketServer({ noServer: true });
const ptyWss = new WebSocketServer({ noServer: true });
const clients = new Set();
const broadcast = (msg) => { const s = JSON.stringify(msg); for (const c of clients) if (c.readyState === 1) c.send(s); };

const runs = new Map(); // chatId -> ChatRun

wss.on('connection', (ws) => {
  clients.add(ws);
  ws.on('close', () => clients.delete(ws));
  ws.on('message', async (raw) => {
    let m; try { m = JSON.parse(String(raw)); } catch { return; }
    if (m.type === 'chat:send') {
      runs.get(m.chatId)?.stop();
      let built;
      try { built = await buildPrompt(m); }
      catch (e) { built = { prompt: m.prompt, images: [] }; broadcast({ type: 'chat:event', chatId: m.chatId, ev: { kind: 'error', text: 'Could not prepare references: ' + (e.message || e) } }); }
      const run = new ChatRun({
        provider: m.provider, prompt: built.prompt, images: built.images, cwd: ROOT, sessionId: m.sessionId || null, model: m.model || null, effort: m.effort || null,
        permissionMode: m.permissionMode || 'acceptEdits', customCommand: m.customCommand,
        emit: (ev) => broadcast({ type: 'chat:event', chatId: m.chatId, ev }),
      });
      runs.set(m.chatId, run);
      run.start().catch((e) => broadcast({ type: 'chat:event', chatId: m.chatId, ev: { kind: 'error', text: String(e.message || e) } }));
    } else if (m.type === 'chat:stop') {
      runs.get(m.chatId)?.stop();
    }
  });
});

/**
 * Turn the composer's chips into prompt text: skills (Claude loads them by name, other CLIs get the
 * SKILL.md inlined), referenced assets (sprites are rendered to PNG so the agent can look at
 * them) and attached images (absolute paths; Codex also gets them through -i).
 */
async function buildPrompt(m) {
  const head = [], tail = [];
  // Remind the agent where this project files things (the full guide is in .studio/agent-guide.md).
  const eng = ENGINES[PROJECT?.engine || 'none'];
  if (eng) {
    const map = Object.entries(eng.folders).map(([k, v]) => `${k} → ${v}/`).join(', ');
    tail.push(`[Project: ${PROJECT.name} (${eng.name}). Save each new asset in the folder for its kind: ${map}. Paths are relative to the project folder.]`);
  }
  // Codex has a built-in image_gen tool; point it at the skill that lands images in the editor.
  if (m.provider === 'codex') tail.push('[You can generate and edit images with your built-in image_gen tool. When the user wants a picture, follow the cosprite-imagegen skill to save it into this project and show it on the canvas.]');
  const skills = Array.isArray(m.skills) ? m.skills.filter(Boolean) : [];
  if (skills.length) {
    if (m.provider === 'claude') for (const s of skills) head.push(`Use the ${s} skill.`);
    else {
      const all = await listSkills(ROOT);
      for (const name of skills) {
        const sk = all.find((x) => x.name === name);
        if (sk) tail.push(`<skill name="${sk.name}">\n${sk.body}\n</skill>`);
      }
    }
  }
  const refs = Array.isArray(m.refs) ? [...new Set(m.refs.filter(Boolean))] : [];
  if (refs.length) {
    tail.push(`Referenced assets: ${refs.join(', ')}`);
    const rendered = [];
    for (const rel of refs) {
      const abs = resolveIn(ROOT, rel);
      if (rel.endsWith('.sprite.json') || /\.(aseprite|ase)$/i.test(rel)) {
        try {
          const doc = rel.endsWith('.sprite.json') ? parseSprite(await fsp.readFile(abs, 'utf8')) : readAseprite(await fsp.readFile(abs));
          const n = doc.frames.length;
          const scale = Math.max(1, Math.min(16, Math.floor(256 / Math.max(doc.width, doc.height)), Math.floor(2048 / (doc.width * n))));
          const out = path.join(ROOT, '.studio', 'refs', path.basename(rel).replace(/\.(sprite\.json|aseprite|ase)$/, '') + '.png');
          await fsp.mkdir(path.dirname(out), { recursive: true });
          await fsp.writeFile(out, renderSprite(doc, { scale, sheet: n > 1 }));
          rendered.push(`${out} (${rel}, ${doc.width}×${doc.height}${n > 1 ? `, ${n} frames left to right` : ''}, ${scale}x)`);
        } catch {}
      } else if (kindOf(rel) === 'image') rendered.push(`${abs} (${rel})`);
    }
    if (rendered.length) tail.push(`Rendered previews of the referenced assets (look at them with your Read tool):\n${rendered.map((r) => '- ' + r).join('\n')}`);
  }
  const images = (Array.isArray(m.images) ? m.images : []).map((p) => resolveIn(ROOT, p)).filter((p) => fs.existsSync(p));
  if (images.length) tail.push(`Attached images (look at them with your Read tool): ${images.join(', ')}`);
  const prompt = [head.join(' '), m.prompt, tail.join('\n\n')].filter((x) => x && x.trim()).join('\n\n');
  return { prompt, images };
}

// Interactive terminal: one socket per terminal, raw data both ways, JSON for control.
ptyWss.on('connection', async (ws, req) => {
  const u = new URL(req.url, 'http://x');
  let term;
  try {
    term = await spawnPty({
      provider: u.searchParams.get('provider') || 'shell', cwd: ROOT,
      cols: Number(u.searchParams.get('cols')) || 100, rows: Number(u.searchParams.get('rows')) || 30,
      model: u.searchParams.get('model') || null, effort: u.searchParams.get('effort') || null, permissionMode: u.searchParams.get('permissionMode') || null,
      customCommand: u.searchParams.get('command') || null, resume: u.searchParams.get('resume') || null,
    });
  } catch (e) {
    ws.send(`\r\n\x1b[31m${e.message}\x1b[0m\r\n`);
    ws.close();
    return;
  }
  term.onData((d) => { if (ws.readyState === 1) ws.send(d); });
  term.onExit(({ exitCode }) => {
    if (ws.readyState === 1) { ws.send(`\r\n\x1b[2m[process exited with code ${exitCode}]\x1b[0m\r\n`); ws.send('\u0000EXIT'); }
  });
  ws.on('message', (raw, isBinary) => {
    const s = String(raw);
    if (!isBinary && s.startsWith('\u0000')) {
      try { const c = JSON.parse(s.slice(1)); if (c.resize) term.resize(Math.max(10, c.cols), Math.max(4, c.rows)); } catch {}
      return;
    }
    term.write(s);
  });
  ws.on('close', () => { try { term.kill(); } catch {} });
});

server.on('upgrade', (req, socket, head) => {
  if (!upgradeAllowed(guards, req)) { socket.write('HTTP/1.1 403 Forbidden\r\n\r\n'); socket.destroy(); return; }
  const p = new URL(req.url, 'http://x').pathname;
  if (p === '/ws') wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
  else if (p === '/pty') ptyWss.handleUpgrade(req, socket, head, (ws) => ptyWss.emit('connection', ws, req));
  else socket.destroy();
});

// ---------------------------------------------------------------------------------------
// Watch the workspace so edits by agents (or other apps) show up live.

const pending = new Map();
let watcher = null;
function watch(root) {
  watcher?.close();
  watcher = chokidar.watch(root, {
    ignored: (p) => /(^|[/\\])(\.studio|\.git|node_modules|\.godot|Library|Temp|obj|Intermediate|Saved|DerivedDataCache)([/\\]|$)/.test(p) || /\.DS_Store$/.test(p),
    ignoreInitial: true,
    awaitWriteFinish: { stabilityThreshold: 120, pollInterval: 40 },
  }).on('all', (event, abs) => {
    const rel = path.relative(root, abs).split(path.sep).join('/');
    clearTimeout(pending.get(rel));
    pending.set(rel, setTimeout(() => { pending.delete(rel); broadcast({ type: 'fs', event, path: rel }); }, 60));
  });
}
watch(ROOT);

/** Open another project: stop agent runs, move every API and the watcher to its folder, tell the UI. */
async function switchProject(root) {
  for (const r of runs.values()) r.stop();
  runs.clear();
  ROOT = root;
  PROJECT = await prepare(root);
  watch(root);
  broadcast({ type: 'project', project: { path: ROOT, ...PROJECT } });
}

if (!['127.0.0.1', 'localhost', '::1'].includes(HOST)) {
  console.warn(`\n  ⚠  Listening on ${HOST}: anyone who can reach this address can control your AI agents and shell.`);
  console.warn('     Only do this on a network you trust.\n');
}
server.listen(PORT, HOST, () => {
  const url = `http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`;
  console.log(`\n  cosprite ${DEV ? 'API (dev) ' : ''}running`);
  console.log(`  ➜  App:        ${DEV ? 'http://localhost:5173' : url}`);
  console.log(`  ➜  Workspace:  ${ROOT.replace(os.homedir(), '~')}\n`);
  if (!DEV && !argv.includes('--no-open')) {
    const opener = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'start ""' : 'xdg-open';
    if (process.platform === 'win32') exec(`start "" "${url}"`, () => {}); else execFile(opener, [url], () => {});
  }
});
