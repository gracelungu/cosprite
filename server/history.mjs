// Chat history: Claude Code keeps every session for a folder in ~/.claude/projects/<folder>/<id>.jsonl.
// We list the ones for the open project and turn one back into transcript items to resume it.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import readline from 'node:readline';

const dirFor = (root) => path.join(os.homedir(), '.claude', 'projects', root.replace(/[^a-zA-Z0-9]/g, '-'));

/** The words the person typed: our prompts add context blocks around them, which we drop. */
export function userText(content) {
  const raw = typeof content === 'string' ? content : Array.isArray(content) ? content.filter((c) => c.type === 'text').map((c) => c.text).join('\n') : '';
  if (!raw || /^<(command|local-command|system)/.test(raw.trim())) return '';
  const skip = /^(\[Studio context|\[Project:|Use the [\w-]+ skill\.|Referenced assets:|Rendered previews|Attached images|<skill )/;
  return raw.split(/\n{2,}/).filter((b) => !skip.test(b.trim())).join('\n\n').trim();
}

async function* jsonl(file) {
  const rl = readline.createInterface({ input: fs.createReadStream(file, 'utf8'), crlfDelay: Infinity });
  for await (const line of rl) { if (!line.trim()) continue; try { yield JSON.parse(line); } catch {} }
}

export async function listSessions(root, limit = 60) {
  const dir = dirFor(root);
  const files = (await fsp.readdir(dir).catch(() => [])).filter((f) => f.endsWith('.jsonl'));
  const stats = await Promise.all(files.map(async (f) => ({ f, st: await fsp.stat(path.join(dir, f)).catch(() => null) })));
  const recent = stats.filter((x) => x.st).sort((a, b) => b.st.mtimeMs - a.st.mtimeMs).slice(0, limit);
  const out = [];
  for (const { f, st } of recent) {
    let title = '', turns = 0;
    for await (const j of jsonl(path.join(dir, f))) {
      if (j.type === 'user' && !j.isSidechain && !j.isMeta) {
        const t = userText(j.message?.content);
        if (t) { turns++; if (!title) title = t; }
      }
    }
    if (!turns) continue;
    out.push({ id: f.replace(/\.jsonl$/, ''), title: title.replace(/\s+/g, ' ').slice(0, 90), turns, updatedAt: st.mtimeMs });
  }
  return out;
}

/** Rebuild a transcript (user text, assistant text, tool calls) from a saved session. */
export async function loadSession(root, id) {
  if (!/^[\w-]{8,80}$/.test(id)) throw Object.assign(new Error('bad session id'), { status: 400 });
  const file = path.join(dirFor(root), id + '.jsonl');
  const items = [];
  const tools = new Map();
  for await (const j of jsonl(file)) {
    if (j.isSidechain) continue;
    if (j.type === 'user') {
      const c = j.message?.content;
      if (Array.isArray(c)) for (const b of c) if (b.type === 'tool_result' && tools.has(b.tool_use_id)) {
        const it = tools.get(b.tool_use_id);
        it.result = typeof b.content === 'string' ? b.content : Array.isArray(b.content) ? b.content.map((x) => x.text || (x.type === 'image' ? '[image]' : '')).join('\n') : '';
        it.isError = !!b.is_error;
      }
      const t = j.isMeta ? '' : userText(c);
      if (t) items.push({ t: 'user', text: t });
    } else if (j.type === 'assistant') {
      for (const b of j.message?.content || []) {
        if (b.type === 'text' && b.text.trim()) items.push({ t: 'text', text: b.text });
        else if (b.type === 'tool_use') {
          const s = b.input?.file_path || b.input?.command || b.input?.pattern || b.input?.skill || b.input?.description || '';
          const it = { t: 'tool', id: b.id, name: b.name, summary: String(s).replace(/\s+/g, ' ').slice(0, 90), input: b.input, done: true };
          tools.set(b.id, it); items.push(it);
        }
      }
    }
  }
  return { id, items };
}
