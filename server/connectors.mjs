// Connectors = Claude Code's MCP servers, read and changed through the CLI itself (`claude mcp …`)
// so the list is exactly what Claude sees: local servers, project .mcp.json ones, and claude.ai
// connectors on the account.
import { execFile } from 'node:child_process';
import { resolveBin, loginEnv } from './agents.mjs';

let cache = null; // { at, root, data }

function run(args, cwd, timeout = 60000) {
  return new Promise(async (resolve, reject) => {
    const bin = await resolveBin('claude', 'CLAUDE_BIN');
    if (!bin) return reject(new Error('Claude Code is not installed'));
    execFile(bin, args, { cwd, env: await loginEnv(), timeout, maxBuffer: 4 << 20 }, (err, out, errOut) => {
      if (err && !out) return reject(new Error((errOut || err.message).trim().split('\n').slice(-3).join(' ')));
      resolve(String(out));
    });
  });
}

/** Parse `claude mcp list`: "name: target (HTTP) - ✔ Connected" per line. */
export function parseList(text) {
  const out = [];
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    const m = line.match(/^(.+?): (.+?) - ([✔✓✘✗⏸!⚠])\s*(.*)$/u);
    if (!m) continue;
    let [, name, target, mark, detail] = m;
    const tm = target.match(/^(.*?)\s*\((HTTP|SSE|stdio|WebSocket)\)$/i);
    const transport = tm ? tm[2].toLowerCase() : /^https?:/.test(target) ? 'http' : 'stdio';
    if (tm) target = tm[1];
    const status = mark === '✔' || mark === '✓' ? 'connected' : mark === '⏸' ? 'pending' : /needs? auth|authenticat|sign.?in|log.?in|401|403|unauthori[sz]ed/i.test(detail) ? 'needs-auth' : 'failed';
    out.push({ name, target, transport, status, detail: detail.replace(/^(Connected|Failed to connect)\s*[—-]?\s*/i, ''), source: name.startsWith('claude.ai ') ? 'claude.ai' : 'local' });
  }
  return out;
}

export async function listConnectors(root, refresh = false) {
  if (!refresh && cache && cache.root === root && Date.now() - cache.at < 60000) return cache.data;
  const data = { connectors: parseList(await run(['mcp', 'list'], root, 90000)), checkedAt: Date.now() };
  cache = { at: Date.now(), root, data };
  return data;
}

export async function addConnector(root, { name, url, transport = 'http', scope = 'user' }) {
  if (!/^[A-Za-z0-9._-]{1,60}$/.test(name || '')) throw Object.assign(new Error('Use a short name: letters, numbers, dot, dash or underscore'), { status: 400 });
  if (!/^https?:\/\/[^\s]+$/.test(url || '')) throw Object.assign(new Error('Give the connector’s https:// address'), { status: 400 });
  if (!['http', 'sse'].includes(transport)) transport = 'http';
  if (!['user', 'project', 'local'].includes(scope)) scope = 'user';
  const out = await run(['mcp', 'add', '--transport', transport, '--scope', scope, name, url], root);
  cache = null;
  return out.trim();
}

export async function removeConnector(root, name) {
  if (!name || name.startsWith('claude.ai ')) throw Object.assign(new Error('claude.ai connectors are managed in claude.ai → Settings → Connectors'), { status: 400 });
  let last;
  for (const scope of ['local', 'project', 'user']) {
    try { const out = await run(['mcp', 'remove', '--scope', scope, name], root); cache = null; return out.trim(); } catch (e) { last = e; }
  }
  throw last;
}
