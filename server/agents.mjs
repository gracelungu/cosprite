// Drives the locally installed agent CLIs (Claude Code, Codex, Gemini, OpenCode, or any command).
// Two ways in:
//   1. Chat: one headless run per message with JSON streaming, normalised into a common
//      event stream the UI renders in the CLI's own style.
//   2. Terminal: the real interactive CLI inside a pseudo-terminal, piped to xterm.js.
import { spawn, execFile } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';

const SHELL = process.env.SHELL || (process.platform === 'win32' ? 'cmd.exe' : '/bin/bash');

export const PROVIDERS = {
  claude: { id: 'claude', name: 'Claude Code', bin: 'claude', env: 'CLAUDE_BIN' },
  codex: { id: 'codex', name: 'Codex', bin: 'codex', env: 'CODEX_BIN' },
  gemini: { id: 'gemini', name: 'Gemini CLI', bin: 'gemini', env: 'GEMINI_BIN' },
  opencode: { id: 'opencode', name: 'OpenCode', bin: 'opencode', env: 'OPENCODE_BIN' },
};

const binCache = new Map();

/** Find a binary the way the user's login shell would (GUI-launched Node often has a thin PATH). */
export function resolveBin(name, envVar) {
  if (envVar && process.env[envVar]) return Promise.resolve(process.env[envVar]);
  if (binCache.has(name)) return Promise.resolve(binCache.get(name));
  return new Promise((resolve) => {
    if (process.platform === 'win32') {
      execFile('where', [name], (err, out) => { const p = err ? null : out.split(/\r?\n/)[0].trim() || null; binCache.set(name, p); resolve(p); });
      return;
    }
    execFile(SHELL, ['-lc', `command -v ${name}`], { timeout: 8000 }, (err, out) => {
      const p = err ? null : out.trim().split('\n').pop() || null;
      binCache.set(name, p);
      resolve(p);
    });
  });
}

let loginPath = null;
export async function loginEnv() {
  if (loginPath == null && process.platform !== 'win32') {
    loginPath = await new Promise((r) => execFile(SHELL, ['-lc', 'printf %s "$PATH"'], { timeout: 8000 }, (e, o) => r(e ? '' : o)));
  }
  const env = { ...process.env, FORCE_COLOR: '1' };
  if (loginPath) env.PATH = loginPath;
  // the skills run `node bin/*.mjs`: make sure the node running cosprite is on the agent's PATH
  const nodeDir = path.dirname(process.execPath);
  if (!(env.PATH || '').split(path.delimiter).includes(nodeDir)) env.PATH = (env.PATH ? env.PATH + path.delimiter : '') + nodeDir;
  delete env.CLAUDECODE; // allow launching Claude Code from inside a Claude Code session
  return env;
}

export async function detectProviders(refresh = false) {
  if (refresh) { binCache.clear(); loginPath = null; await loginEnv(); }
  const out = {};
  for (const p of Object.values(PROVIDERS)) {
    const bin = await resolveBin(p.bin, p.env);
    let version = null;
    if (bin) version = await new Promise((r) => execFile(bin, ['--version'], { timeout: 10000, env: { ...process.env, PATH: (loginPath || process.env.PATH) } }, (e, o) => r(e ? null : String(o).trim().split('\n')[0])));
    out[p.id] = { id: p.id, name: p.name, path: bin, version, available: !!bin };
  }
  return out;
}

// ---------------------------------------------------------------------------------------
// Model catalogs: ask the CLI itself which models (and thinking efforts) it offers.

const openCodeDefault = { id: 'default', name: 'Default', description: 'The model selected in OpenCode', efforts: [] };
const FALLBACK = {
  opencode: [openCodeDefault],
  claude: [
    { id: 'default', name: 'Default', description: 'The CLI default', efforts: ['low', 'medium', 'high', 'xhigh', 'max'] },
    { id: 'opus', name: 'Opus', description: '', efforts: ['low', 'medium', 'high', 'xhigh', 'max'] },
    { id: 'sonnet', name: 'Sonnet', description: '', efforts: ['low', 'medium', 'high', 'xhigh', 'max'] },
    { id: 'haiku', name: 'Haiku', description: '', efforts: ['low', 'medium', 'high', 'xhigh', 'max'] },
  ],
  codex: [
    { id: 'default', name: 'Default', description: 'The CLI default', efforts: ['minimal', 'low', 'medium', 'high'] },
    { id: 'gpt-5-codex', name: 'GPT-5 Codex', description: '', efforts: ['low', 'medium', 'high'] },
    { id: 'gpt-5', name: 'GPT-5', description: '', efforts: ['minimal', 'low', 'medium', 'high'] },
  ],
  gemini: [
    { id: 'default', name: 'Default', description: 'The CLI default', efforts: [] },
    { id: 'gemini-2.5-pro', name: 'Gemini 2.5 Pro', description: '', efforts: [] },
    { id: 'gemini-2.5-flash', name: 'Gemini 2.5 Flash', description: '', efforts: [] },
  ],
};
const catalogCache = new Map();

/**
 * Claude Code answers an `initialize` control request on its stream-json input with its model
 * list (with supported effort levels), slash commands and account. No model request is made.
 */
function claudeCatalog(cwd) {
  return new Promise(async (resolve, reject) => {
    const bin = await resolveBin('claude', 'CLAUDE_BIN');
    if (!bin) return reject(new Error('claude is not on your PATH'));
    const env = await loginEnv();
    const child = spawn(bin, ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose'], { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] });
    const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error('timed out asking claude for its models')); }, 25000);
    let done = false;
    lines(child.stdout, (l) => {
      let j; try { j = JSON.parse(l); } catch { return; }
      if (j.type !== 'control_response' || done) return;
      done = true; clearTimeout(timer);
      const r = j.response?.response || {};
      try { child.stdin.end(); } catch {}
      setTimeout(() => { try { child.kill('SIGTERM'); } catch {} }, 200);
      if (j.response?.subtype === 'error') return reject(new Error(j.response.error || 'initialize failed'));
      resolve({
        models: (r.models || []).map((m) => ({
          id: m.value, name: m.displayName || m.value, description: m.description || '',
          efforts: m.supportsEffort === false ? [] : m.supportedEffortLevels || [],
        })),
        commands: (r.commands || []).map((c) => ({ name: c.name, description: c.description || '', argumentHint: c.argumentHint || '' })),
        version: r.claude_code_version || null,
      });
    });
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', () => { clearTimeout(timer); if (!done) reject(new Error('claude exited before answering')); });
    child.stdin.write(JSON.stringify({ type: 'control_request', request_id: 'models_1', request: { subtype: 'initialize' } }) + '\n');
  });
}

async function openCodeCatalog(cwd) {
  const bin = await resolveBin('opencode', 'OPENCODE_BIN');
  if (!bin) throw new Error('opencode is not on your PATH');
  const env = { ...await loginEnv(), PWD: cwd };
  const stdout = await new Promise((resolve, reject) => {
    execFile(bin, ['models'], { cwd, env, timeout: 10000 }, (err, output) => err ? reject(err) : resolve(output));
  });
  const ids = [...new Set(stdout.split(/\r?\n/).map((line) => line.trim()).filter((line) => /^[\w.-]+\/[\w.:/-]+$/.test(line)))];
  return { models: [openCodeDefault, ...ids.map((id) => ({ id, name: id, description: '', efforts: [] }))], commands: [] };
}

/**
 * Codex's app-server speaks JSON-RPC on stdio and answers `model/list` with the models the signed-in
 * account can use (with their reasoning efforts). If that fails, read the CLI's own models cache.
 */
const codexDefault = { id: 'default', name: 'Default', description: 'The CLI default', efforts: [] };
function codexModel(m) {
  return {
    id: m.model || m.id || m.slug, name: m.displayName || m.display_name || m.model || m.slug, description: m.description || '',
    efforts: (m.supportedReasoningEfforts || m.supported_reasoning_levels || []).map((e) => e.reasoningEffort || e.effort).filter(Boolean),
  };
}
function codexCatalog(cwd) {
  return new Promise(async (resolve, reject) => {
    const bin = await resolveBin('codex', 'CODEX_BIN');
    if (!bin) return reject(new Error('codex is not on your PATH'));
    const env = await loginEnv();
    const child = spawn(bin, ['app-server'], { cwd, env, stdio: ['pipe', 'pipe', 'ignore'] });
    const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error('timed out asking codex for its models')); }, 25000);
    const models = [];
    let done = false;
    const send = (o) => { try { child.stdin.write(JSON.stringify(o) + '\n'); } catch {} };
    const finish = (err) => {
      if (done) return; done = true; clearTimeout(timer);
      try { child.stdin.end(); } catch {}
      setTimeout(() => { try { child.kill('SIGTERM'); } catch {} }, 200);
      if (err) return reject(err);
      const def = models.find((m) => m.isDefault);
      resolve({
        models: [{ ...codexDefault, description: def ? `The CLI default (${def.displayName || def.model})` : codexDefault.description, efforts: def ? codexModel(def).efforts : [] },
          ...models.filter((m) => !m.hidden).map(codexModel)],
        commands: [],
      });
    };
    let page = 0;
    lines(child.stdout, (l) => {
      let j; try { j = JSON.parse(l); } catch { return; }
      if (j.id === 1) { send({ method: 'initialized' }); send({ id: 2, method: 'model/list', params: {} }); return; }
      if (typeof j.id !== 'number' || j.id < 2) return;
      if (j.error) return finish(new Error(j.error.message || 'model/list failed'));
      models.push(...(j.result?.data || []));
      const next = j.result?.nextCursor;
      if (next && ++page < 20) send({ id: 2 + page, method: 'model/list', params: { cursor: next } });
      else finish();
    });
    child.on('error', (e) => finish(e));
    child.on('close', () => finish(new Error('codex exited before answering')));
    send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'cosprite', version: '1' } } });
  });
}
async function codexCacheCatalog() {
  const fs = await import('node:fs/promises');
  const home = process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
  const j = JSON.parse(await fs.readFile(path.join(home, 'models_cache.json'), 'utf8'));
  const list = (j.models || []).filter((m) => (m.visibility || 'list') === 'list');
  if (!list.length) throw new Error('codex models cache is empty');
  return { models: [codexDefault, ...list.map(codexModel)], commands: [] };
}

export async function modelCatalog(provider, cwd, refresh = false) {
  const key = provider === 'opencode' ? `opencode:${cwd}` : provider;
  if (!refresh && catalogCache.has(key)) return catalogCache.get(key);
  let out;
  if (provider === 'claude') {
    try { out = { provider, source: 'cli', ...(await claudeCatalog(cwd)) }; }
    catch (e) { out = { provider, source: 'fallback', models: FALLBACK.claude, commands: [], error: String(e.message || e) }; }
  } else if (provider === 'opencode') {
    try { out = { provider, source: 'cli', ...(await openCodeCatalog(cwd)) }; }
    catch (e) { out = { provider, source: 'fallback', models: FALLBACK.opencode, commands: [], error: String(e.message || e) }; }
  } else if (provider === 'codex') {
    try { out = { provider, source: 'cli', ...(await codexCatalog(cwd)) }; }
    catch (e) {
      try { out = { provider, source: 'cli', ...(await codexCacheCatalog()), error: String(e.message || e) }; }
      catch { out = { provider, source: 'fallback', models: FALLBACK.codex, commands: [], error: String(e.message || e) }; }
    }
  } else {
    out = { provider, source: 'fallback', models: FALLBACK[provider] || [], commands: [] };
  }
  if (out.source === 'cli') catalogCache.set(key, out);
  return out;
}

// ---------------------------------------------------------------------------------------
// Chat runs

function summarizeToolInput(name, input = {}) {
  const pick = input.file_path || input.path || input.notebook_path || input.pattern || input.command || input.url || input.query || input.description || input.prompt;
  if (!pick) return '';
  const s = String(pick).replace(/\s+/g, ' ');
  return s.length > 90 ? s.slice(0, 87) + '…' : s;
}

function toolResultText(content) {
  if (content == null) return '';
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map((c) => (c.type === 'text' ? c.text : c.type === 'image' ? '[image]' : '')).join('\n');
  return JSON.stringify(content);
}

/** Line-splitting helper for child stdout. */
function lines(stream, cb) {
  let buf = '';
  stream.setEncoding('utf8');
  stream.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); if (l.trim()) cb(l); }
  });
  stream.on('end', () => { if (buf.trim()) cb(buf); });
}

export class ChatRun {
  /**
   * @param {object} o
   * @param {'claude'|'codex'|'gemini'|'opencode'|'custom'} o.provider
   * @param {string} o.prompt
   * @param {string} o.cwd
   * @param {string|null} o.sessionId
   * @param {string|null} o.model
   * @param {string} o.permissionMode
   * @param {string} [o.customCommand]
   * @param {(ev:object)=>void} o.emit
   */
  constructor(o) { Object.assign(this, o); this.child = null; this.stopped = false; }

  async start() {
    const env = await loginEnv();
    let bin, args;
    const { provider, prompt } = this;
    if (provider === 'claude') {
      bin = await resolveBin('claude', 'CLAUDE_BIN');
      args = ['-p', prompt, '--output-format', 'stream-json', '--verbose', '--include-partial-messages'];
      if (this.permissionMode === 'bypassPermissions') args.push('--dangerously-skip-permissions');
      else args.push('--permission-mode', this.permissionMode || 'acceptEdits');
      if (this.permissionMode !== 'plan') args.push('--allowedTools', 'Bash(claude mcp:*)', 'Bash(node:*)', 'Bash(python3:*)', 'Bash(python:*)', 'Bash(ls:*)', 'Bash(mkdir:*)', 'Bash(cp:*)', 'Bash(mv:*)');
      if (this.model && this.model !== 'default') args.push('--model', this.model);
      if (this.effort) args.push('--effort', this.effort);
      if (this.sessionId) args.push('--resume', this.sessionId);
    } else if (provider === 'codex') {
      bin = await resolveBin('codex', 'CODEX_BIN');
      args = ['exec', '--json', '--skip-git-repo-check'];
      if (this.permissionMode === 'bypassPermissions') args.push('--dangerously-bypass-approvals-and-sandbox');
      else if (this.permissionMode === 'plan') args.push('--sandbox', 'read-only');
      else args.push('--sandbox', 'workspace-write'); // codex dropped --full-auto; exec never stops for approvals
      if (this.model && this.model !== 'default') args.push('--model', this.model);
      if (this.effort) args.push('-c', `model_reasoning_effort="${this.effort}"`);
      for (const img of this.images || []) args.push('-i', img);
      if (this.sessionId) args.push('resume', this.sessionId, prompt);
      else args.push(prompt);
    } else if (provider === 'gemini') {
      bin = await resolveBin('gemini', 'GEMINI_BIN');
      args = ['-p', prompt];
      if (this.permissionMode === 'bypassPermissions' || this.permissionMode === 'acceptEdits') args.push('--yolo');
      if (this.model && this.model !== 'default') args.push('-m', this.model);
    } else if (provider === 'opencode') {
      bin = await resolveBin('opencode', 'OPENCODE_BIN');
      // OpenCode uses PWD to resolve its project even when the child already has a cwd.
      env.PWD = this.cwd;
      args = ['run', '--format', 'json'];
      if (this.model && this.model !== 'default') args.push('--model=' + this.model);
      if (this.sessionId) args.push('--session=' + this.sessionId);
      for (const img of this.images || []) args.push('--file=' + img);
    } else {
      const tpl = this.customCommand || 'echo {prompt}';
      const quoted = "'" + prompt.replace(/'/g, `'\\''`) + "'";
      bin = SHELL; args = ['-lc', tpl.includes('{prompt}') ? tpl.split('{prompt}').join(quoted) : `${tpl} ${quoted}`];
    }
    if (!bin) {
      this.emit({ kind: 'error', text: `${PROVIDERS[provider]?.name || provider} CLI was not found on your PATH. Install it, or set ${PROVIDERS[provider]?.env || 'the *_BIN env var'} to its full path.` });
      this.emit({ kind: 'done', ok: false });
      return;
    }
    if (this.stopped) { this.emit({ kind: 'done', ok: false, interrupted: true }); return; }
    this.startedAt = Date.now();
    this.emit({ kind: 'start', provider, command: [bin, ...args.map((a) => (a === prompt ? '<prompt>' : a))].join(' ') });
    const structured = provider === 'claude' || provider === 'codex' || provider === 'opencode';
    const child = spawn(bin, args, { cwd: this.cwd, env, stdio: [provider === 'opencode' ? 'pipe' : 'ignore', 'pipe', 'pipe'] });
    this.child = child;
    const parse = provider === 'claude' ? this.onClaude.bind(this) : provider === 'codex' ? this.onCodex.bind(this) : provider === 'opencode' ? this.onOpenCode.bind(this) : (l) => this.emit({ kind: 'text_delta', text: l + '\n' });
    lines(child.stdout, (l) => {
      if (structured) {
        let j; try { j = JSON.parse(l); } catch { this.emit({ kind: 'raw', text: l }); return; }
        try { parse(j); } catch (e) { this.emit({ kind: 'raw', text: l }); }
      } else parse(l);
    });
    if (provider === 'opencode') {
      // stdin preserves the prompt exactly, even when it starts with a CLI flag or contains newlines.
      child.stdin.on('error', () => {}); // an early CLI exit is reported by the child
      child.stdin.end(prompt);
    }
    let stderr = '';
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (d) => { stderr = (stderr + d).slice(-2000); if (!structured) this.emit({ kind: 'stderr', text: d }); });
    child.on('error', (e) => this.emit({ kind: 'error', text: String(e.message || e) }));
    child.on('close', (code) => {
      if (code && !this.stopped && !this.openCodeError && stderr.trim() && structured) this.emit({ kind: 'error', text: stderr.trim().slice(-2000) });
      this.emit({ kind: 'text_end' });
      this.emit({ kind: 'done', ok: code === 0 && !this.stopped && !this.openCodeError, interrupted: this.stopped, code, durationMs: Date.now() - this.startedAt });
    });
  }

  stop() {
    this.stopped = true;
    if (this.child && !this.child.killed) {
      this.child.kill('SIGINT');
      setTimeout(() => { try { this.child.kill('SIGKILL'); } catch {} }, 2500);
    }
  }

  // Claude Code --output-format stream-json
  onClaude(j) {
    if (j.type === 'system' && j.subtype === 'init') {
      this.emit({ kind: 'session', id: j.session_id, model: j.model, cwd: j.cwd, tools: j.tools?.length, permissionMode: j.permissionMode });
      return;
    }
    if (j.type === 'stream_event') {
      const ev = j.event || {};
      if (j.parent_tool_use_id) return; // subagent chatter
      if (ev.type === 'content_block_delta') {
        if (ev.delta?.type === 'text_delta') this.emit({ kind: 'text_delta', text: ev.delta.text });
        else if (ev.delta?.type === 'thinking_delta') this.emit({ kind: 'thinking_delta', text: ev.delta.thinking });
      } else if (ev.type === 'message_start') {
        this.emit({ kind: 'usage', input: ev.message?.usage?.input_tokens, output: ev.message?.usage?.output_tokens });
      } else if (ev.type === 'message_delta' && ev.usage) {
        this.emit({ kind: 'usage', output: ev.usage.output_tokens });
      }
      return;
    }
    if (j.type === 'assistant') {
      const sub = !!j.parent_tool_use_id;
      for (const b of j.message?.content || []) {
        if (b.type === 'text' && !sub) this.emit({ kind: 'text', text: b.text });
        else if (b.type === 'thinking' && !sub) this.emit({ kind: 'thinking', text: b.thinking });
        else if (b.type === 'tool_use') {
          if (b.name === 'TodoWrite' && Array.isArray(b.input?.todos)) this.emit({ kind: 'todo', items: b.input.todos.map((t) => ({ text: t.content, status: t.status })) });
          this.emit({ kind: 'tool_start', id: b.id, name: b.name, summary: summarizeToolInput(b.name, b.input), input: b.input, sub });
        }
      }
      return;
    }
    if (j.type === 'user') {
      for (const b of j.message?.content || []) {
        if (b.type === 'tool_result') this.emit({ kind: 'tool_result', id: b.tool_use_id, output: toolResultText(b.content), isError: !!b.is_error });
      }
      return;
    }
    if (j.type === 'result') {
      if (j.session_id) this.emit({ kind: 'session', id: j.session_id });
      this.emit({ kind: 'result', costUsd: j.total_cost_usd, durationMs: j.duration_ms, turns: j.num_turns, isError: j.is_error, usage: j.usage, text: j.subtype !== 'success' ? j.result || j.subtype : undefined });
      return;
    }
  }

  // OpenCode `run --format json` emits completed message parts as JSON lines.
  onOpenCode(j) {
    if (j.sessionID && j.sessionID !== this.openCodeSession) {
      this.openCodeSession = j.sessionID;
      this.emit({ kind: 'session', id: j.sessionID });
    }
    const p = j.part || {};
    if (j.type === 'text' && typeof p.text === 'string') this.emit({ kind: 'text', text: p.text });
    if (j.type === 'reasoning' && typeof p.text === 'string') this.emit({ kind: 'thinking', text: p.text });
    if (j.type === 'tool_use' && p.callID && p.state) {
      const { input, output, error, status, title } = p.state;
      this.emit({ kind: 'tool_start', id: p.callID, name: p.tool, summary: title || summarizeToolInput(p.tool, input), input });
      this.emit({ kind: 'tool_result', id: p.callID, output: toolResultText(error ?? output), isError: status === 'error' });
    }
    if (j.type === 'step_finish') {
      const cost = Number(p.cost) || 0;
      this.emit({ kind: 'result', costUsd: cost });
      this.openCodeTokens ||= { input: 0, output: 0 };
      this.openCodeTokens.input += Number(p.tokens?.input) || 0;
      this.openCodeTokens.output += Number(p.tokens?.output) || 0;
      this.emit({ kind: 'usage', ...this.openCodeTokens });
    }
    if (j.type === 'error') {
      const error = j.error;
      const message = error?.data?.message || error?.message || (typeof error === 'string' ? error : error?.name) || 'OpenCode could not complete the run.';
      if (this.openCodeError !== message) this.emit({ kind: 'error', text: message });
      this.openCodeError = message;
    }
  }

  // Codex `exec --json` (thread/turn/item events). Older builds wrapped events in {msg:{type}}.
  onCodex(j) {
    const t = j.type || j.msg?.type;
    if (t === 'thread.started') { this.emit({ kind: 'session', id: j.thread_id }); return; }
    if (t === 'session_configured') { this.emit({ kind: 'session', id: j.msg?.session_id, model: j.msg?.model }); return; }
    if (t === 'turn.completed') { this.emit({ kind: 'result', usage: j.usage, isError: false }); return; }
    if (t === 'turn.failed') { this.emit({ kind: 'error', text: j.error?.message || 'turn failed' }); return; }
    if (t === 'error') { this.emit({ kind: 'error', text: j.message || j.msg?.message || 'error' }); return; }
    if (t === 'item.started' || t === 'item.updated' || t === 'item.completed') {
      const it = j.item || {};
      const done = t === 'item.completed';
      const type = it.type || it.item_type;
      if (type === 'agent_message' || type === 'assistant_message') { if (done) this.emit({ kind: 'text', text: it.text || '' }); return; }
      if (type === 'reasoning') { if (done) this.emit({ kind: 'thinking', text: it.text || '' }); return; }
      if (type === 'command_execution') {
        if (t === 'item.started') this.emit({ kind: 'tool_start', id: it.id, name: 'Bash', summary: String(it.command || '').replace(/^bash -lc /, '') });
        if (done) this.emit({ kind: 'tool_result', id: it.id, output: it.aggregated_output || '', isError: it.exit_code != null && it.exit_code !== 0 });
        return;
      }
      if (type === 'file_change') {
        if (done) {
          const files = (it.changes || []).map((c) => `${c.kind || 'update'} ${c.path}`).join(', ');
          this.emit({ kind: 'tool_start', id: it.id, name: 'Edit', summary: files });
          this.emit({ kind: 'tool_result', id: it.id, output: (it.changes || []).map((c) => `${c.kind} ${c.path}`).join('\n'), isError: it.status === 'failed' });
        }
        return;
      }
      if (type === 'mcp_tool_call') {
        if (t === 'item.started') this.emit({ kind: 'tool_start', id: it.id, name: `${it.server}.${it.tool}`, summary: '' });
        if (done) this.emit({ kind: 'tool_result', id: it.id, output: it.status || '', isError: it.status === 'failed' });
        return;
      }
      if (type === 'web_search') { if (done) { this.emit({ kind: 'tool_start', id: it.id, name: 'WebSearch', summary: it.query || '' }); this.emit({ kind: 'tool_result', id: it.id, output: '' }); } return; }
      if (type === 'todo_list') { this.emit({ kind: 'todo', items: (it.items || []).map((x) => ({ text: x.text, status: x.completed ? 'completed' : 'pending' })) }); return; }
      if (type === 'error') { this.emit({ kind: 'error', text: it.message || 'error' }); return; }
      return;
    }
    // Legacy event shapes
    if (t === 'agent_message') { this.emit({ kind: 'text', text: j.msg.message }); return; }
    if (t === 'agent_message_delta') { this.emit({ kind: 'text_delta', text: j.msg.delta }); return; }
    if (t === 'agent_reasoning') { this.emit({ kind: 'thinking', text: j.msg.text }); return; }
    if (t === 'exec_command_begin') { this.emit({ kind: 'tool_start', id: j.msg.call_id, name: 'Bash', summary: (j.msg.command || []).join(' ') }); return; }
    if (t === 'exec_command_end') { this.emit({ kind: 'tool_result', id: j.msg.call_id, output: j.msg.aggregated_output || j.msg.stdout || '', isError: j.msg.exit_code !== 0 }); return; }
    if (t === 'turn.started' || t === 'task_started' || t === 'task_complete' || t === 'token_count') return;
  }
}

// ---------------------------------------------------------------------------------------
// Interactive terminals

let ptyMod;
export async function loadPty() {
  if (ptyMod !== undefined) return ptyMod;
  try { ptyMod = await import('@lydell/node-pty'); }
  catch {
    try { ptyMod = await import('node-pty'); } catch { ptyMod = null; }
  }
  return ptyMod;
}

export async function spawnPty({ provider, cwd, cols, rows, model, effort, permissionMode, customCommand, resume }) {
  if (model === 'default') model = null;
  const pty = await loadPty();
  if (!pty) throw new Error('Terminal mode needs node-pty. Run `npm install` again, or use Chat mode.');
  const env = await loginEnv();
  env.TERM = 'xterm-256color';
  env.COLORTERM = 'truecolor';
  if (provider === 'opencode') {
    env.PWD = cwd;
    const bin = await resolveBin('opencode', 'OPENCODE_BIN');
    if (!bin) throw new Error('OpenCode CLI was not found on your PATH. Install it, or set OPENCODE_BIN to its full path.');
    const args = [];
    if (model) args.push('--model=' + model);
    if (resume) args.push('--session=' + resume);
    return pty.spawn(bin, args, { name: 'xterm-256color', cols: cols || 100, rows: rows || 30, cwd, env });
  }
  let cmd = '';
  const q = (s) => "'" + String(s).replace(/'/g, `'\\''`) + "'";
  if (provider === 'claude') {
    cmd = 'claude';
    if (model) cmd += ' --model ' + q(model);
    if (effort) cmd += ' --effort ' + q(effort);
    if (permissionMode === 'bypassPermissions') cmd += ' --dangerously-skip-permissions';
    else if (permissionMode && permissionMode !== 'default') cmd += ' --permission-mode ' + q(permissionMode);
    if (resume) cmd += ' --resume ' + q(resume);
  } else if (provider === 'codex') {
    cmd = resume ? 'codex resume ' + q(resume) : 'codex';
    if (model) cmd += ' --model ' + q(model);
    if (effort) cmd += ' -c ' + q(`model_reasoning_effort="${effort}"`);
    if (permissionMode === 'bypassPermissions') cmd += ' --dangerously-bypass-approvals-and-sandbox';
    else if (permissionMode === 'acceptEdits') cmd += ' --sandbox workspace-write --ask-for-approval on-request'; // what --full-auto used to mean
  } else if (provider === 'gemini') {
    cmd = 'gemini';
    if (model) cmd += ' -m ' + q(model);
  } else if (provider === 'shell') {
    cmd = '';
  } else cmd = customCommand || '';
  const shell = process.platform === 'win32' ? 'powershell.exe' : SHELL;
  const args = process.platform === 'win32' ? (cmd ? ['-NoExit', '-Command', cmd] : []) : cmd ? ['-lc', cmd] : ['-l'];
  return pty.spawn(shell, args, { name: 'xterm-256color', cols: cols || 100, rows: rows || 30, cwd, env });
}

export const hostInfo = () => ({ platform: process.platform, shell: SHELL, home: os.homedir() });
