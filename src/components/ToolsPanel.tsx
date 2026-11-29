import React, { useEffect, useState } from 'react';
import { useAgents, agents, newSession, sendPrompt, addSkill, loadSkills, autoRef, Skill } from '../agentStore';
import { toast } from '../store';
import { api } from '../lib/api';
import { I } from './Icons';
import { md } from './AgentPanel';

export interface Connector { name: string; target: string; transport: string; status: 'connected' | 'failed' | 'pending' | 'needs-auth'; detail: string; source: 'claude.ai' | 'local' }

/** Ideas for connectors that help make games; Claude looks up the official server and installs it. */
const SUGGESTED = [
  { name: 'ElevenLabs', match: 'elevenlabs', what: 'Sound effects, voices and music' },
  { name: 'fal', match: 'fal', what: 'Image, video and 3D generation models' },
  { name: 'Figma', match: 'figma', what: 'Bring in UI mockups and design files' },
  { name: 'GitHub', match: 'github', what: 'Commit assets and open pull requests' },
  { name: 'Notion', match: 'notion', what: 'Read your game design docs' },
  { name: 'Linear', match: 'linear', what: 'Turn art tasks into tickets' },
];

/** Send a request to Claude in the chat (a fresh chat if the current one is busy). */
export function askClaude(text: string) {
  const st = agents.get();
  let s = st.sessions.find((x) => x.id === st.active);
  if (!s || s.running || s.mode !== 'chat' || s.provider !== 'claude') s = newSession('claude', 'chat');
  agents.set({ dismissedAuto: autoRef()?.key || '', refs: [], images: [], skills: [] }); // keep the request clean of editor references
  sendPrompt(s.id, text);
}

export default function ToolsPanel({ onDone }: { onDone: () => void }) {
  const [tab, setTab] = useState<'skills' | 'connectors'>(() => (sessionStorage.getItem('toolsTab') as any) || 'skills');
  useEffect(() => { sessionStorage.setItem('toolsTab', tab); }, [tab]);
  return (
    <div className="tools">
      <div className="tools-head">
        <div className="segmented full">
          <button className={tab === 'skills' ? 'on' : ''} onClick={() => setTab('skills')}><I.wand size={13} />Skills</button>
          <button className={tab === 'connectors' ? 'on' : ''} onClick={() => setTab('connectors')}><I.plug size={13} />Connectors</button>
        </div>
      </div>
      {tab === 'skills' ? <Skills onDone={onDone} /> : <Connectors onDone={onDone} />}
    </div>
  );
}

function Skills({ onDone }: { onDone: () => void }) {
  const list = useAgents((a) => a.skillList);
  const chosen = useAgents((a) => a.skills);
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => { loadSkills(); }, []);
  return (
    <div className="tools-body">
      <p className="tools-intro">Skills teach Claude a way of working. These ship with cosprite and live in this project’s <span className="mono">.claude/skills</span>, so Claude Code uses them natively.</p>
      {list.map((s: Skill) => (
        <div key={s.name} className={'tool-card ' + (open === s.name ? 'open' : '')}>
          <button className="tool-row" onClick={() => setOpen(open === s.name ? null : s.name)}>
            <span className="tool-ico"><I.wand size={14} /></span>
            <span className="tool-text"><b>{s.name}</b><span>{s.description}</span></span>
            <I.chevronRight size={13} className="chev" />
          </button>
          {open === s.name && (
            <div className="tool-detail">
              <div className="tool-actions">
                <button className="btn small primary" onClick={() => { addSkill(s.name); onDone(); setTimeout(() => window.dispatchEvent(new Event('agent:focus')), 50); }}>{chosen.includes(s.name) ? 'In your message' : 'Use in chat'}</button>
                <button className="btn small" onClick={() => api.post('/api/reveal', { path: '.claude/skills/' + s.name + '/SKILL.md' })}>Show in Finder</button>
              </div>
              <div className="md tool-md" dangerouslySetInnerHTML={{ __html: md(s.body.slice(0, 8000)) }} />
            </div>
          )}
        </div>
      ))}
      <button className="tool-ask" onClick={() => { onDone(); askClaude('Create a new Claude Code skill for this cosprite project in .claude/skills/<name>/SKILL.md (with name and description frontmatter). Ask me what the skill should do first.'); }}>
        <I.sparkle size={14} /><span><b>Ask Claude to make a skill</b><span>Describe a way of working and Claude writes the SKILL.md</span></span>
      </button>
    </div>
  );
}

function Connectors({ onDone }: { onDone: () => void }) {
  const [data, setData] = useState<{ connectors: Connector[]; checkedAt: number } | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ name: '', url: '' });
  const load = (refresh = false) => {
    setBusy(true); setErr('');
    fetch('/api/connectors' + (refresh ? '?refresh=1' : '')).then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error); setData(j); })
      .catch((e) => setErr(e.message)).finally(() => setBusy(false));
  };
  useEffect(() => { load(); }, []);
  const list = data?.connectors || [];
  const has = (m: string) => list.find((c) => c.name.toLowerCase().replace('claude.ai ', '').includes(m));
  const install = (name: string, what: string) => { onDone(); askClaude(`Connect the ${name} MCP server to Claude Code so I can use it here (${what.toLowerCase()}). Find the official remote MCP address in ${name}'s docs, add it with \`claude mcp add --transport http --scope user\`, then run \`claude mcp list\` to check it connects. If it needs a sign-in or API key, tell me exactly what to do.`); };
  const add = async () => {
    setBusy(true); setErr('');
    try { await api.post('/api/connectors/add', { name: form.name.trim(), url: form.url.trim() }); toast(`Added ${form.name}`); setAdding(false); setForm({ name: '', url: '' }); load(true); }
    catch (e) { setErr((e as Error).message); setBusy(false); }
  };
  const remove = async (c: Connector) => {
    if (!confirm(`Remove the ${c.name} connector from Claude Code?`)) return;
    setBusy(true);
    try { await api.post('/api/connectors/remove', { name: c.name }); toast(`Removed ${c.name}`); load(true); } catch (e) { setErr((e as Error).message); setBusy(false); }
  };
  const label = { connected: 'Connected', failed: 'Failed', pending: 'Needs approval', 'needs-auth': 'Needs sign-in' } as const;

  return (
    <div className="tools-body">
      <p className="tools-intro">Connectors are Claude Code’s MCP servers. They give Claude extra abilities, like making sounds with ElevenLabs. This list is what Claude Code itself has connected.</p>
      <div className="tools-bar">
        <span className="faint">{busy ? 'Checking connectors…' : data ? `${list.filter((c) => c.status === 'connected').length} of ${list.length} connected` : ''}</span>
        <span className="spacer" />
        <button className="icon-btn sm" onClick={() => load(true)} disabled={busy} title="Check again"><I.rotate size={13} /></button>
        <button className="btn small" onClick={() => setAdding(!adding)}><I.plus size={13} />Add</button>
      </div>
      {adding && (
        <div className="tool-add">
          <div className="field"><input placeholder="Name, e.g. elevenlabs" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} onKeyDown={(e) => e.stopPropagation()} /></div>
          <div className="field"><input placeholder="https:// address of the MCP server" value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} onKeyDown={(e) => e.stopPropagation()} /></div>
          <div className="tool-actions"><button className="btn small primary" disabled={busy || !form.name || !form.url} onClick={add}>Add connector</button><button className="btn small ghost" onClick={() => setAdding(false)}>Cancel</button>
            <span className="faint" style={{ fontSize: 11 }}>Don’t know the address? Pick one below and Claude will find it.</span></div>
        </div>
      )}
      {err && <div className="err-box">{err}</div>}
      {!data && busy && <div className="h-empty">Asking Claude Code which connectors it has…</div>}
      {list.map((c) => (
        <div key={c.name} className="tool-card">
          <div className="tool-row static">
            <span className={'cstatus ' + c.status} title={label[c.status]} />
            <span className="tool-text"><b>{c.name.replace(/^claude\.ai /, '')}{c.source === 'claude.ai' && <span className="tag">claude.ai</span>}</b><span className="mono">{c.target.replace(/^https?:\/\//, '')}</span>
              {c.status !== 'connected' && <span className={'cdetail ' + c.status}>{label[c.status]}{c.detail ? ` · ${c.detail}` : ''}</span>}</span>
            {c.status !== 'connected' && <button className="btn small" onClick={() => { onDone(); askClaude(`The ${c.name} connector (MCP server at ${c.target}) isn't working in Claude Code: "${c.detail || label[c.status]}". Work out why and fix it, or tell me exactly what I need to do (for example sign in or add an API key). Check with \`claude mcp list\` when done.`); }}>Fix with Claude</button>}
            {c.source === 'local' && <button className="icon-btn sm" onClick={() => remove(c)} title="Remove"><I.trash size={13} /></button>}
          </div>
        </div>
      ))}
      <div className="h-sec" style={{ paddingLeft: 2 }}>Add with Claude</div>
      <div className="suggest">
        {SUGGESTED.map((s) => {
          const on = has(s.match);
          return (
            <button key={s.name} className="suggest-item" disabled={!!on && on.status === 'connected'} onClick={() => install(s.name, s.what)}>
              <b>{s.name}</b><span>{on && on.status === 'connected' ? 'Connected' : s.what}</span>
            </button>
          );
        })}
      </div>
      <button className="tool-ask" onClick={() => { onDone(); window.dispatchEvent(new CustomEvent('agent:insert', { detail: 'Connect the … MCP server to Claude Code so I can use it here. Find its official address, add it with `claude mcp add`, and check it with `claude mcp list`.' })); }}>
        <I.sparkle size={14} /><span><b>Ask Claude to connect something else</b><span>Name the service; Claude finds and installs its connector</span></span>
      </button>
    </div>
  );
}
