import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import {
  useAgents, agents, newSession, closeSession, patchSession, sendPrompt, stopRun, studioContext, PROVIDER_META, CLI_PROVIDERS, PERMISSION_MODES, Provider, Session, Item,
  autoRef, baseName, addRef, removeRef, addSkill, removeSkill, addAttachment, removeAttachment, loadSkills, Skill, loadCatalog, effortLabel,
} from '../agentStore';
import { useSpriteSettings, setSpriteSettings, spriteSettingsDialog, spriteSettingsLabel } from './Generate';
import { useStore, set as setStudio, flatten, toast } from '../store';
import { api, bytesToBase64, kindOfPath } from '../lib/api';
import { I } from './Icons';
import { openMenu } from './Menu';
import ToolsPanel from './ToolsPanel';
import { AssetThumb, previewAsset } from './Preview';
import { openPath } from '../store';

export default function AgentPanel() {
  const { sessions, active } = useAgents();
  const providers = useStore((s) => s.agents);
  const width = useStore((s) => s.agentWidth);
  const open = useStore((s) => s.agentOpen);
  const info = useStore((s) => s.info);
  const cur = sessions.find((s) => s.id === active) || null;

  useEffect(() => {
    if (!agents.get().sessions.length) newSession('claude', 'chat');
    loadSkills();
  }, []);

  const resize = (e: React.PointerEvent) => {
    const x0 = e.clientX, w0 = width;
    const mv = (ev: PointerEvent) => { const w = Math.max(320, Math.min(window.innerWidth - 480, w0 + (ev.clientX - x0))); setStudio({ agentWidth: w }); };
    const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); localStorage.setItem('agentWidth', String(useStore.getState().agentWidth)); };
    window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
  };

  const [view, setView] = useState<'chat' | 'history' | 'tools'>('chat');

  /** Pick the agent. An empty chat switches in place; otherwise a new chat opens with that agent. */
  const choose = (p: Provider, mode: 'chat' | 'terminal' = 'chat') => {
    setView('chat');
    const inst = providers[p];
    if (inst && !inst.available) { toast(`${PROVIDER_META[p].name} isn’t installed. ${INSTALL[p] || ''}`); return; }
    const c = agents.get().sessions.find((x) => x.id === agents.get().active);
    if (c && !c.running && !c.items.length && !c.sessionId && c.provider !== 'shell' && p !== 'shell' && p !== 'custom') {
      patchSession(c.id, () => ({ provider: p, mode, title: PROVIDER_META[p].name, model: localStorage.getItem('model:' + p) || '', effort: localStorage.getItem('effort:' + p) || '', permissionMode: localStorage.getItem('perm:' + p) || (PERMISSION_MODES[p]?.[0]?.id ?? 'default') }));
    } else newSession(p, mode);
  };
  const providerMenu = (e: React.MouseEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const rows = CLI_PROVIDERS.map((p) => {
      const inst = providers[p];
      const desc = !inst ? 'Checking…' : inst.available ? `${(inst.version || 'Installed').replace(/\(.*\)/, '').trim()} · ${inst.path?.replace(/^\/(Users|home)\/[^/]+/, '~')}` : `Not installed · ${INSTALL[p]}`;
      return { label: PROVIDER_META[p].name, desc, icon: <ProvIcon p={p} />, checked: cur?.provider === p, disabled: !!inst && !inst.available, onClick: () => choose(p) };
    });
    openMenu(r, [
      { head: 'Agent' }, ...rows,
      { sep: true },
      { label: 'Shell terminal', icon: <ProvIcon p="shell" />, onClick: () => choose('shell', 'terminal') },
      { label: 'Custom command…', icon: <ProvIcon p="custom" />, onClick: () => { const s = newSession('custom', 'chat'); patchSession(s.id, () => ({ customCommand: 'ollama run llama3.2 {prompt}' })); } },
      { sep: true },
      { label: 'Check again for installed CLIs', icon: <I.rotate size={14} />, onClick: async () => { const a = await api.agents(true); setStudio({ agents: a }); const n = Object.values(a).filter((x) => x.available).length; toast(`${n} agent CLI${n === 1 ? '' : 's'} found`); } },
    ]);
  };

  return (
    <>
      {!open && <AgentRail />}
      <div className="agent" style={{ width, display: open ? 'flex' : 'none' }}>
        <div className="resizer" onPointerDown={resize} />
        <div className="agent-top">
          <button className="prov-pick" onClick={providerMenu} title="Choose the agent">
            {cur ? <ProvIcon p={cur.provider} /> : <I.sparkle size={16} />}
            <span className="pp-text">
              <b>{cur ? PROVIDER_META[cur.provider].name : 'Agent'}</b>
              <span className="sub">{cur && providers[cur.provider] ? (providers[cur.provider].available ? (providers[cur.provider].version || 'installed').replace(/\(.*\)/, '').trim() : 'not installed') : cur?.provider === 'shell' ? 'your login shell' : 'checking…'}</span>
            </span>
            <I.chevronDown size={12} />
          </button>
          <span className="spacer" />
          {cur && cur.provider !== 'shell' && (
            <div className="seg">
              <button className={cur.mode === 'chat' ? 'on' : ''} onClick={() => patchSession(cur.id, () => ({ mode: 'chat' }))} title="Chat"><I.chat size={13} /></button>
              <button className={cur.mode === 'terminal' ? 'on' : ''} onClick={() => patchSession(cur.id, () => ({ mode: 'terminal' }))} title="The real CLI in a terminal"><I.terminal size={13} /></button>
            </div>
          )}
          <button className={'icon-btn ' + (view === 'tools' ? 'on' : '')} onClick={() => setView(view === 'tools' ? 'chat' : 'tools')} title="Skills & connectors"><I.plug size={16} /></button>
          <button className={'icon-btn ' + (view === 'history' ? 'on' : '')} onClick={() => setView(view === 'history' ? 'chat' : 'history')} title="Chat history"><I.history size={16} /></button>
          <button className="icon-btn" onClick={() => { setView('chat'); newSession(cur && cur.provider !== 'shell' ? cur.provider : 'claude', 'chat'); }} title="New chat"><I.newDoc size={16} /></button>
          <button className="icon-btn" onClick={() => setStudio({ agentOpen: false })} title="Collapse to the side (⌘J)"><I.sidebarLeft size={16} /></button>
        </div>
        <div className="agent-tabs" style={view !== 'chat' ? { display: 'none' } : undefined}>
          {sessions.map((s) => (
            <div key={s.id} className={'agent-tab ' + (s.id === active ? 'on' : '')} onClick={() => agents.set({ active: s.id })} onAuxClick={(e) => e.button === 1 && closeSession(s.id)}>
              <ProvIcon p={s.provider} small />
              <span style={{ maxWidth: 130, overflow: 'hidden', textOverflow: 'ellipsis' }}>{s.title}</span>
              {s.running && <span className="dot" style={{ background: 'var(--orange)' }} />}
              <button className="ib xs x" onClick={(e) => { e.stopPropagation(); closeSession(s.id); }}><I.close size={11} /></button>
            </div>
          ))}
        </div>
        {view === 'history' && <History onDone={() => setView('chat')} />}
        {view === 'tools' && <ToolsPanel onDone={() => setView('chat')} />}
        <div className="agent-body" style={view !== 'chat' ? { display: 'none' } : undefined}>
          {sessions.map((s) => (
            <div key={s.id + ':' + s.mode + ':' + s.termKey} style={{ display: s.id === active ? 'flex' : 'none', flexDirection: 'column', flex: 1, minHeight: 0 }}>
              {s.mode === 'terminal' ? <Term s={s} visible={open && s.id === active} pty={!!info?.pty} /> : <Chat s={s} visible={open && s.id === active} />}
            </div>
          ))}
          {!sessions.length && <div className="empty"><div><I.sparkle size={32} /><h2>No agents running</h2><button className="btn primary" onClick={() => newSession('claude')}>Start Claude Code</button></div></div>}
        </div>
      </div>
    </>
  );
}

/**
 * When the chat is collapsed it takes no space at all. Only when something needs attention (an
 * agent is working, or references are waiting in the composer) a labelled pill floats over the
 * top-left of the canvas; click it to open the chat.
 */
function AgentRail() {
  const { sessions, refs, images, skills } = useAgents();
  const [, tick] = useState(0);
  const running = sessions.filter((s) => s.running);
  useEffect(() => { if (!running.length) return; const id = setInterval(() => tick((x) => x + 1), 1000); return () => clearInterval(id); }, [running.length]);
  const pending = refs.length + images.length + skills.length;
  if (!running.length && !pending) return null;
  const expand = () => { setStudio({ agentOpen: true }); setTimeout(() => window.dispatchEvent(new Event('agent:focus')), 60); };
  const r = running[0];
  return (
    <button className="agent-pill" onClick={expand} title="Open the chat (⌘J)">
      {r ? <>
        <span className="spark spin" style={{ color: PROVIDER_META[r.provider].color }}>{PROVIDER_META[r.provider].glyph}</span>
        <span><b>{PROVIDER_META[r.provider].name.replace(' Code', '')} is working</b> · {Math.floor((Date.now() - r.startedAt) / 1000)}s{running.length > 1 ? ` · ${running.length} chats` : ''}</span>
      </> : <>
        <I.chat size={14} />
        <span><b>{pending} item{pending > 1 ? 's' : ''}</b> waiting in the chat</span>
      </>}
      <span className="pill-open">Open</span>
    </button>
  );
}

const INSTALL: Partial<Record<Provider, string>> = {
  claude: 'npm i -g @anthropic-ai/claude-code',
  codex: 'npm i -g @openai/codex',
  gemini: 'npm i -g @google/gemini-cli',
  opencode: 'npm i -g opencode-ai',
};

/** Past chats: open tabs, plus every Claude Code session saved for this project's folder. */
function History({ onDone }: { onDone: () => void }) {
  const { sessions, active } = useAgents();
  const [list, setList] = useState<{ id: string; title: string; turns: number; updatedAt: number }[] | null>(null);
  const [q, setQ] = useState('');
  const [err, setErr] = useState('');
  useEffect(() => { api.history().then(setList).catch((e) => setErr(e.message)); }, []);
  const open = async (id: string, title: string) => {
    const have = agents.get().sessions.find((s) => s.sessionId === id);
    if (have) { agents.set({ active: have.id }); onDone(); return; }
    try {
      const { items } = await api.session(id);
      const st = agents.get();
      const blank = st.sessions.find((x) => x.id === st.active && x.provider === 'claude' && x.mode === 'chat' && !x.items.length && !x.sessionId && !x.running);
      const s = blank || newSession('claude', 'chat');
      patchSession(s.id, () => ({ sessionId: id, items, title: title.slice(0, 32) + (title.length > 32 ? '…' : '') }));
      onDone();
    } catch (e) { toast((e as Error).message); }
  };
  const match = (t: string) => !q || t.toLowerCase().includes(q.toLowerCase());
  const openTabs = sessions.filter((s) => match(s.title));
  const past = (list || []).filter((h) => !sessions.some((s) => s.sessionId === h.id) && match(h.title));
  return (
    <div className="history">
      <div className="history-search"><I.search size={13} /><input autoFocus placeholder="Search chats" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape') onDone(); }} /></div>
      <div className="history-list">
        {openTabs.length > 0 && <div className="h-sec">Open</div>}
        {openTabs.map((s) => (
          <button key={s.id} className={'h-row ' + (s.id === active ? 'on' : '')} onClick={() => { agents.set({ active: s.id }); onDone(); }}>
            <ProvIcon p={s.provider} small /><span className="h-t">{s.title}</span>
            <span className="h-m">{s.running ? 'working…' : `${s.items.filter((i) => i.t === 'user').length} msg`}</span>
          </button>
        ))}
        <div className="h-sec">Claude Code in this project</div>
        {!list && !err && <div className="h-empty">Loading…</div>}
        {err && <div className="h-empty">{err}</div>}
        {list && !past.length && <div className="h-empty">{q ? 'No chats match.' : 'No earlier sessions in this folder yet.'}</div>}
        {past.map((h) => (
          <button key={h.id} className="h-row" onClick={() => open(h.id, h.title)} title="Open and continue this session">
            <ProvIcon p="claude" small /><span className="h-t">{h.title}</span>
            <span className="h-m">{ago(h.updatedAt)}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function ago(t: number) {
  const s = (Date.now() - t) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return Math.floor(s / 60) + 'm ago';
  if (s < 86400) return Math.floor(s / 3600) + 'h ago';
  if (s < 86400 * 7) return Math.floor(s / 86400) + 'd ago';
  return new Date(t).toLocaleDateString();
}

function ProvIcon({ p, small }: { p: Provider; small?: boolean }) {
  const m = PROVIDER_META[p];
  return <span className="prov-ico" style={{ background: m.bg, color: m.color, width: small ? 16 : 18, height: small ? 16 : 18, fontSize: p === 'codex' ? 8 : 11 }}>{m.glyph}</span>;
}

// ---------------------------------------------------------------------------------------
// Terminal mode: the real CLI in a PTY

function Term({ s, visible, pty }: { s: Session; visible: boolean; pty: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const [exited, setExited] = useState(false);
  useEffect(() => {
    const term = new Terminal({
      fontFamily: '"SF Mono", ui-monospace, Menlo, monospace', fontSize: 12.5, lineHeight: 1.25, cursorBlink: true, allowProposedApi: true,
      theme: { background: '#161618', foreground: '#e6e6e6', cursor: '#e6e6e6', selectionBackground: 'rgba(10,132,255,.4)', black: '#1c1c1e', brightBlack: '#6e6e73', red: '#ff6b6b', green: '#4cd964', yellow: '#ffd60a', blue: '#5ac8fa', magenta: '#bf5af2', cyan: '#64d2ff', white: '#e6e6e6' },
      macOptionIsMeta: true, scrollback: 5000,
    });
    const fit = new FitAddon(); fitRef.current = fit;
    term.loadAddon(fit);
    term.open(ref.current!);
    try { fit.fit(); } catch {}
    const q = new URLSearchParams({ provider: s.provider, cols: String(term.cols), rows: String(term.rows) });
    if (s.model) q.set('model', s.model);
    if (s.effort) q.set('effort', s.effort);
    if (s.permissionMode) q.set('permissionMode', s.permissionMode);
    if (s.sessionId) q.set('resume', s.sessionId);
    if (s.customCommand) q.set('command', s.customCommand.replace(/\{prompt\}/g, ''));
    const ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/pty?' + q);
    ws.onmessage = (e) => { const d = String(e.data); if (d === '\u0000EXIT') { setExited(true); return; } term.write(d); };
    ws.onclose = () => setExited(true);
    const sub = term.onData((d) => ws.readyState === 1 && ws.send(d));
    const rs = term.onResize(({ cols, rows }) => ws.readyState === 1 && ws.send('\u0000' + JSON.stringify({ resize: true, cols, rows })));
    // Shift+Enter → newline in Claude Code (it understands ESC+CR)
    term.attachCustomKeyEventHandler((e) => {
      if (e.type === 'keydown' && e.key === 'Enter' && e.shiftKey) { ws.readyState === 1 && ws.send('\x1b\r'); return false; }
      if (e.type === 'keydown' && (e.metaKey) && e.key === 'k') return false;
      return true;
    });
    const ro = new ResizeObserver(() => { try { fit.fit(); } catch {} });
    ro.observe(ref.current!);
    const ins = (e: Event) => { if (agents.get().active === s.id) { ws.readyState === 1 && ws.send((e as CustomEvent).detail); term.focus(); } };
    window.addEventListener('agent:insert', ins);
    const ctx = () => { if (agents.get().active === s.id) { const c = studioContext(); if (c) ws.send(c + ' '); term.focus(); } };
    window.addEventListener('agent:context', ctx);
    setTimeout(() => term.focus(), 50);
    return () => { sub.dispose(); rs.dispose(); ro.disconnect(); ws.close(); term.dispose(); window.removeEventListener('agent:insert', ins); window.removeEventListener('agent:context', ctx); };
  }, []);
  useLayoutEffect(() => { if (visible) setTimeout(() => { try { fitRef.current?.fit(); } catch {} }, 0); }, [visible]);
  return (
    <>
      {!pty && <div className="cli err" style={{ flex: 'none', padding: '8px 14px' }}>Terminal support (node-pty) didn’t load. Run npm install again, or use Chat mode.</div>}
      <div className="term-wrap" ref={ref} />
      <div className="cli-foot" style={{ fontFamily: 'var(--font)' }}>
        <span>Real {PROVIDER_META[s.provider].name} running in your workspace</span>
        <span style={{ display: 'flex', gap: 10 }}>
          <span className="mode" onClick={() => window.dispatchEvent(new Event('agent:context'))} title="Type the current editor context into the terminal">+ context</span>
          {exited && <span className="mode" style={{ color: 'var(--text)', fontWeight: 600 }} onClick={() => patchSession(s.id, (x) => ({ termKey: x.termKey + 1 }))}>↻ restart</span>}
        </span>
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------------------
// Chat mode: headless runs, rendered the way the CLI renders them

const VERBS = ['Pixelating', 'Dithering', 'Palettizing', 'Shading', 'Outlining', 'Tweening', 'Sprite-smithing', 'Anti-aliasing (not really)', 'Onion-skinning', 'Keyframing', 'Squashing', 'Stretching', 'Tiling'];
const STARS = ['·', '✢', '✳', '✶', '✻', '✽', '✻', '✶', '✳', '✢'];
const SLASH = [
  { cmd: '/clear', desc: 'Start a fresh conversation' },
  { cmd: '/model', desc: 'Set the model (e.g. /model opus)', arg: true },
  { cmd: '/permissions', desc: 'Cycle permission mode (also shift+tab)' },
  { cmd: '/context', desc: 'Toggle sending editor context with prompts' },
  { cmd: '/terminal', desc: 'Switch this session to the real interactive CLI' },
  { cmd: '/cost', desc: 'Show cost and tokens for this session' },
  { cmd: '/help', desc: 'Show help' },
];

type PopItem = { kind: 'skill'; skill: Skill } | { kind: 'cmd'; cmd: string; desc: string; arg?: boolean };

async function attachFiles(files: File[]) {
  const imgs = files.filter((f) => f.type.startsWith('image/'));
  if (!imgs.length && files.length) { toast('Only images can be attached'); return; }
  for (const f of imgs) {
    const ext = (f.type.split('/')[1] || 'png').replace('jpeg', 'jpg').replace(/\+.*/, '');
    const raw = f.name && !/^image\.(png|jpe?g)$/i.test(f.name) ? f.name : `pasted.${ext}`;
    const name = raw.replace(/[^\w.-]+/g, '_').slice(-60);
    const rel = `.studio/attachments/${Date.now()}-${name}`;
    try {
      await api.writeBinary(rel, bytesToBase64(new Uint8Array(await f.arrayBuffer())));
      addAttachment({ path: rel, name });
    } catch (e) { toast('Attach failed: ' + (e as Error).message); }
  }
}

function pickFiles() {
  const inp = document.createElement('input');
  inp.type = 'file'; inp.accept = 'image/*'; inp.multiple = true;
  inp.onchange = () => attachFiles(Array.from(inp.files || []));
  inp.click();
}

function Chat({ s, visible }: { s: Session; visible: boolean }) {
  const [text, setText] = useState('');
  const [hist, setHist] = useState<{ i: number; list: string[] }>({ i: -1, list: [] });
  const [atI, setAtI] = useState(0);
  const [pop, setPop] = useState<null | { via: 'button' | 'slash'; q: string; i: number }>(null);
  const [expand, setExpand] = useState<Record<string, boolean>>({});
  const [dragOver, setDragOver] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const ta = useRef<HTMLTextAreaElement>(null);
  const { contextOn, refs, images, skills: chosenSkills, dismissedAuto, skillList, catalogs, catalogLoading } = useAgents();
  const sprite = useSpriteSettings();
  const catalog = catalogs[s.provider];
  useEffect(() => { loadCatalog(s.provider); }, [s.provider]);
  const curModel = catalog?.models.find((m) => m.id === (s.model || 'default')) || catalog?.models.find((m) => m.id === 'default') || null;
  const efforts = curModel?.efforts || [];
  const effort = s.effort && efforts.includes(s.effort) ? s.effort : '';
  const providers = useStore((st) => st.agents);
  const info = useStore((st) => st.info);
  const tree = useStore((st) => st.tree);
  useStore((st) => `${st.spritePath}|${st.frame}|${st.layer}|${st.view}|${st.scenePath}|${st.sceneSel.join()}|${!!st.doc}|${!!st.scene}`); // refresh the auto chip
  const meta = PROVIDER_META[s.provider];
  const isCodex = s.provider === 'codex';
  const stick = useRef(true);
  const auto = autoRef();
  const showAuto = !!auto && auto.key !== dismissedAuto;

  useEffect(() => {
    const el = scroller.current; if (!el) return;
    if (stick.current) el.scrollTop = el.scrollHeight;
  });
  useEffect(() => { if (visible) setTimeout(() => ta.current?.focus(), 30); }, [visible]);
  useEffect(() => {
    const ins = (e: Event) => { if (agents.get().active === s.id) { setText((t) => t + (e as CustomEvent).detail); ta.current?.focus(); } };
    const focus = () => { if (agents.get().active === s.id) ta.current?.focus(); };
    window.addEventListener('agent:insert', ins); window.addEventListener('agent:focus', focus);
    return () => { window.removeEventListener('agent:insert', ins); window.removeEventListener('agent:focus', focus); };
  }, [s.id]);

  // spinner tick
  const [, force] = useState(0);
  useEffect(() => { if (!s.running) return; const id = setInterval(() => force((x) => x + 1), 120); return () => clearInterval(id); }, [s.running]);

  const modes = PERMISSION_MODES[s.provider] || [];
  const mode = modes.find((m) => m.id === s.permissionMode) || modes[0];
  const cycleMode = () => {
    if (!modes.length) return;
    const i = modes.findIndex((m) => m.id === s.permissionMode);
    const next = modes[(i + 1) % modes.length].id;
    patchSession(s.id, () => ({ permissionMode: next }));
    localStorage.setItem('perm:' + s.provider, next);
  };

  // "/" in the composer opens the skills + commands popover, filtered by what follows.
  const slashQ = text.match(/^\/(\S*)$/)?.[1];
  const popState = pop?.via === 'button' ? pop : slashQ != null ? { via: 'slash' as const, q: slashQ, i: pop?.via === 'slash' ? pop.i : 0 } : null;
  const popItems: PopItem[] = useMemo(() => {
    if (!popState) return [];
    const q = popState.q.toLowerCase();
    const sk = skillList.filter((x) => !q || x.name.toLowerCase().includes(q) || x.description.toLowerCase().includes(q)).map((skill) => ({ kind: 'skill' as const, skill }));
    const cm = SLASH.filter((c) => !q || c.cmd.slice(1).startsWith(q) || c.desc.toLowerCase().includes(q)).map((c) => ({ kind: 'cmd' as const, ...c }));
    return [...sk, ...cm];
  }, [popState?.q, popState?.via, skillList]);
  const popI = popItems.length ? (popState?.i || 0) % popItems.length : 0;
  const setPopI = (i: number) => setPop(popState ? { ...popState, i } : null);

  const atMatch = text.match(/@([\w./ -]*)$/);
  const atItems = useMemo(() => {
    if (!atMatch) return [];
    const q = atMatch[1].toLowerCase();
    return flatten(tree).filter((n) => n.path.toLowerCase().includes(q)).slice(0, 8);
  }, [atMatch?.[1], tree]);

  const runSlash = (cmd: string, arg = '') => {
    setText('');
    const sys = (t: string) => patchSession(s.id, (x) => ({ items: [...x.items, { t: 'user', text: cmd + (arg ? ' ' + arg : '') }, { t: 'sys', text: t }] }));
    if (cmd === '/clear') patchSession(s.id, () => ({ items: [], sessionId: null, costUsd: 0 }));
    else if (cmd === '/model') setModel(arg, true);
    else if (cmd === '/permissions') cycleMode();
    else if (cmd === '/context') { agents.set({ contextOn: !contextOn }); sys(`Editor context ${!contextOn ? 'on' : 'off'}`); }
    else if (cmd === '/terminal') patchSession(s.id, () => ({ mode: 'terminal' }));
    else if (cmd === '/cost') sys(`Total cost: $${s.costUsd.toFixed(4)}\nSession: ${s.sessionId || '(none yet)'}`);
    else if (cmd === '/help') sys('Enter sends · Shift+Enter newline · Esc interrupts · Shift+Tab cycles permission mode · ↑ history · @ mentions a file · / skills and commands.\nPaste or drop images to attach them. Click an asset (or its ✦) to reference it.\nChat mode runs the CLI headless per message and resumes the same session. Switch to Terminal for the full interactive CLI.');
    else sys(`Unknown command ${cmd}`);
  };
  const setModel = (m: string, announce = false) => {
    patchSession(s.id, () => ({ model: m })); localStorage.setItem('model:' + s.provider, m);
    if (announce) patchSession(s.id, (x) => ({ items: [...x.items, { t: 'sys', text: m ? `Model set to ${m}` : 'Model reset to the CLI default' }] }));
  };

  const pick = (it: PopItem) => {
    if (it.kind === 'skill') {
      addSkill(it.skill.name);
      if (popState?.via === 'slash') setText('');
    } else if (it.arg) setText(it.cmd + ' ');
    else runSlash(it.cmd);
    setPop(null);
    setTimeout(() => ta.current?.focus(), 0);
  };

  const submit = () => {
    const t = text.trim();
    if (t.startsWith('/') && !t.includes('\n')) { const [c, ...rest] = t.split(' '); if (SLASH.some((x) => x.cmd === c)) return runSlash(c, rest.join(' ')); }
    if (s.running) return;
    if (!t && !images.length && !chosenSkills.length) return;
    if (t) setHist((h) => ({ i: -1, list: [t, ...h.list.filter((x) => x !== t)].slice(0, 50) }));
    setText('');
    stick.current = true;
    sendPrompt(s.id, t);
  };

  const popKeys = (e: React.KeyboardEvent): boolean => {
    if (!popState || !popItems.length) { if (popState && e.key === 'Escape') { e.preventDefault(); setPop(null); if (popState.via === 'slash') setText(''); return true; } return false; }
    if (e.key === 'ArrowDown') { e.preventDefault(); setPopI((popI + 1) % popItems.length); return true; }
    if (e.key === 'ArrowUp') { e.preventDefault(); setPopI((popI - 1 + popItems.length) % popItems.length); return true; }
    if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); pick(popItems[popI]); return true; }
    if (e.key === 'Escape') { e.preventDefault(); setPop(null); if (popState.via === 'slash') setText(''); return true; }
    return false;
  };

  const onKey = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.metaKey || e.ctrlKey) && ['1', '2', 'b', 'j', 'k'].includes(e.key.toLowerCase())) return; // app-wide panel shortcuts
    e.stopPropagation();
    if (popState?.via === 'slash' && popKeys(e)) return;
    if (atItems.length) {
      if (e.key === 'ArrowDown') { e.preventDefault(); setAtI((i) => (i + 1) % atItems.length); return; }
      if (e.key === 'ArrowUp') { e.preventDefault(); setAtI((i) => (i - 1 + atItems.length) % atItems.length); return; }
      if (e.key === 'Tab' || e.key === 'Enter') { e.preventDefault(); setText(text.replace(/@[\w./ -]*$/, '@' + atItems[atI % atItems.length].path + ' ')); return; }
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.altKey) { e.preventDefault(); submit(); return; }
    if (e.key === 'Escape') { if (pop) setPop(null); else if (s.running) stopRun(s.id); else setText(''); return; }
    if (e.key === 'Tab' && e.shiftKey) { e.preventDefault(); cycleMode(); return; }
    if (e.key === 'Backspace' && !text && (ta.current?.selectionStart || 0) === 0) {
      const st = agents.get();
      if (st.skills.length) removeSkill(st.skills[st.skills.length - 1]);
      else if (st.images.length) removeAttachment(st.images[st.images.length - 1].path);
      else if (st.refs.length) removeRef(st.refs[st.refs.length - 1]);
      return;
    }
    if (e.key === 'ArrowUp' && !text.includes('\n') && (ta.current?.selectionStart || 0) === 0 && hist.list.length) {
      e.preventDefault(); const i = Math.min(hist.i + 1, hist.list.length - 1); setHist({ ...hist, i }); setText(hist.list[i]);
    }
    if (e.key === 'ArrowDown' && hist.i >= 0 && !text.includes('\n')) { e.preventDefault(); const i = hist.i - 1; setHist({ ...hist, i }); setText(i < 0 ? '' : hist.list[i]); }
  };

  const onPaste = (e: React.ClipboardEvent) => {
    const files = Array.from(e.clipboardData.files || []).filter((f) => f.type.startsWith('image/'));
    if (files.length) { e.preventDefault(); attachFiles(files); }
  };
  const dragHasPayload = (e: React.DragEvent) => e.dataTransfer.types.includes('Files') || e.dataTransfer.types.includes('application/x-sprite');
  const onDrop = (e: React.DragEvent) => {
    setDragOver(false);
    const sprite = e.dataTransfer.getData('application/x-sprite');
    if (sprite) { e.preventDefault(); e.stopPropagation(); addRef(sprite, false, true); return; }
    if (e.dataTransfer.files.length) { e.preventDefault(); e.stopPropagation(); attachFiles(Array.from(e.dataTransfer.files)); }
  };

  const hasCatalog = CLI_PROVIDERS.some((p) => p === s.provider);
  const modelMenu = (e: React.MouseEvent) => {
    const list = catalog?.models || [];
    openMenu((e.currentTarget as HTMLElement).getBoundingClientRect(), [
      { head: catalog?.source === 'cli' ? `${meta.name} models` : `${meta.name} models (offline list)` },
      ...list.map((m) => ({ label: m.name, desc: m.description || m.id, checked: (s.model || 'default') === m.id, onClick: () => setModel(m.id === 'default' ? '' : m.id) })),
      { sep: true },
      { label: 'Refresh model list', onClick: () => loadCatalog(s.provider, true) },
      { label: 'Other model id…', onClick: () => { setText('/model '); ta.current?.focus(); } },
    ]);
  };
  const effortMenu = (e: React.MouseEvent) => {
    openMenu((e.currentTarget as HTMLElement).getBoundingClientRect(), [
      { head: 'Thinking effort' },
      { label: 'Default', desc: 'Let the CLI decide', checked: !effort, onClick: () => setEffort('') },
      ...efforts.map((lv, i) => ({ label: effortLabel(lv), desc: i === 0 ? 'Fastest, fewest tokens' : i === efforts.length - 1 ? 'Deepest thinking; slower and uses more tokens' : undefined, checked: effort === lv, onClick: () => setEffort(lv) })),
    ]);
  };
  const setEffort = (lv: string) => { patchSession(s.id, () => ({ effort: lv })); localStorage.setItem('effort:' + s.provider, lv); };

  const elapsed = s.running ? Math.floor((Date.now() - s.startedAt) / 1000) : 0;
  const star = STARS[Math.floor(Date.now() / 120) % STARS.length];
  const verb = VERBS[Math.floor(s.startedAt / 1000) % VERBS.length];
  const inst = providers[s.provider];
  const hasUser = s.items.some((it) => it.t === 'user');
  const chipCount = (showAuto ? 1 : 0) + refs.filter((p) => !(showAuto && auto!.paths.includes(p))).length + images.length + chosenSkills.length;
  const canSend = !!text.trim() || images.length > 0 || chosenSkills.length > 0;
  const preview = popItems[popI];

  return (
    <div className={'chat ' + (dragOver ? 'drag' : '')}
      onDragOver={(e) => { if (dragHasPayload(e)) { e.preventDefault(); setDragOver(true); } }}
      onDragLeave={(e) => { if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) setDragOver(false); }}
      onDrop={onDrop}>
      <div className="cli" ref={scroller} onScroll={(e) => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40; }}>
        {!hasUser && <Welcome s={s} cwd={info?.workspace || ''} version={inst?.version || null} installed={inst ? inst.available : true} />}
        {s.items.map((it, i) => <Row key={i} it={it} codex={isCodex} expand={!!expand[i]} onExpand={() => setExpand((x) => ({ ...x, [i]: !x[i] }))} />)}
        {s.liveThinking && <div className="blk think"><span className="bul">✻</span><div className="body">{s.liveThinking.slice(-600)}</div></div>}
        {s.live && <div className="blk"><span className="bul" style={{ color: '#fff' }}>{isCodex ? '•' : '⏺'}</span><div className="body md prose" dangerouslySetInnerHTML={{ __html: md(s.live) }} /></div>}
        {s.running && genTool(s) && <GenPlaceholder started={genTool(s)!.started} video={genTool(s)!.video} />}
        {s.running && (
          <div className="spin">
            <span className="star" style={{ color: meta.color }}>{isCodex ? '◦' : star}</span>
            <span style={{ color: meta.color }}>{isCodex ? 'Working' : verb + '…'}</span>
            <span className="hint">({elapsed}s{s.outTokens ? ` · ↓ ${fmtTok(s.outTokens)} tokens` : ''} · esc to interrupt)</span>
          </div>
        )}
      </div>

      <div className="composer-wrap">
        {popState && (
          <div className="skpop" onMouseDown={(e) => { if ((e.target as HTMLElement).tagName !== 'INPUT') e.preventDefault(); }}>
            {popState.via === 'button' && (
              <div className="skpop-search"><I.search size={13} />
                <input autoFocus placeholder="Search skills and commands" value={popState.q} onChange={(e) => setPop({ via: 'button', q: e.target.value, i: 0 })}
                  onKeyDown={(e) => { e.stopPropagation(); if (!popKeys(e) && e.key === 'Escape') setPop(null); }} />
                <button className="ib xs" onClick={() => setPop(null)}><I.close size={11} /></button>
              </div>
            )}
            <div className="skpop-main">
              <div className="skpop-list">
                {popItems.map((it, i) => {
                  const first = i === 0 || popItems[i - 1].kind !== it.kind;
                  return (
                    <React.Fragment key={it.kind === 'skill' ? 'sk:' + it.skill.name : it.cmd}>
                      {first && <div className="skpop-sec">{it.kind === 'skill' ? 'Skills' : 'Commands'}</div>}
                      <div className={'skpop-it ' + (i === popI ? 'on' : '')} onMouseEnter={() => setPopI(i)} onClick={() => pick(it)}>
                        {it.kind === 'skill' ? <><I.wand size={13} /><span className="nm">{it.skill.name}</span>{chosenSkills.includes(it.skill.name) && <I.check size={12} />}<span className="src">{it.skill.source}</span></>
                          : <><span className="slash-g">/</span><span className="nm">{it.cmd.slice(1)}</span></>}
                      </div>
                    </React.Fragment>
                  );
                })}
                {!popItems.length && <div className="faint" style={{ padding: '10px 12px' }}>No skills or commands match.</div>}
              </div>
              <div className="skpop-prev">
                {preview?.kind === 'skill' ? <>
                  <div className="pv-h"><I.wand size={14} /><b>{preview.skill.name}</b><span className="src">{preview.skill.source === 'workspace' ? 'workspace' : '~/.claude'}</span></div>
                  <div className="pv-d">{preview.skill.description}</div>
                  <div className="md prose pv-b" dangerouslySetInnerHTML={{ __html: md(preview.skill.body.slice(0, 6000)) }} />
                </> : preview?.kind === 'cmd' ? <>
                  <div className="pv-h"><b>{preview.cmd}</b></div>
                  <div className="pv-d">{preview.desc}</div>
                </> : <div className="faint">Skills teach the agent a way of working. Pick one to add it to your message.</div>}
              </div>
            </div>
          </div>
        )}
        {atItems.length > 0 && !popState && <div className="slash">{atItems.map((n, i) => <div key={n.path} className={i === atI % atItems.length ? 'on' : ''} onClick={() => setText(text.replace(/@[\w./ -]*$/, '@' + n.path + ' '))}><b style={{ width: 'auto' }}>@{n.path}</b></div>)}</div>}

        <div className={'composer ' + (s.running ? 'busy' : '')}>
          <div className="composer-mode" role="tablist" aria-label="How the agent makes sprites">
            <div className="seg-mini">
              <button role="tab" aria-selected={!sprite.on} className={!sprite.on ? 'on' : ''} onClick={() => setSpriteSettings({ on: false })} title="The agent draws sprites itself, pixel by pixel, with code"><I.code size={12} />Code</button>
              <button role="tab" aria-selected={sprite.on} className={sprite.on ? 'on' : ''} onClick={() => setSpriteSettings({ on: true })} title="The agent generates sprite sheets with an image or video model"><I.image size={12} />Image</button>
            </div>
            {sprite.on && <button className="mode-sum" onClick={() => spriteSettingsDialog()} title="Sprite settings">{spriteSettingsLabel(sprite)}</button>}
          </div>
          {chipCount > 0 && <div className="composer-chips-top">
                <div className="cchips">
                  {showAuto && <RefChip paths={auto!.paths} label={auto!.label} note={contextOn ? auto!.note : auto!.note + ' · no context'} auto onRemove={() => agents.set({ dismissedAuto: auto!.key })} />}
                  {refs.filter((p) => !(showAuto && auto!.paths.includes(p))).map((p) => <RefChip key={p} paths={[p]} label={baseName(p)} note={kindLabel(p)} onRemove={() => removeRef(p)} />)}
                  {images.map((a) => (
                    <span key={a.path} className="cchip">
                      <span className="th checker"><img src={api.fileUrl(a.path)} /></span>
                      <span className="lbl">{a.name.replace(/^\d+-/, '')}</span><span className="sub">image</span>
                      <button className="x" onClick={() => removeAttachment(a.path)} title="Remove"><I.close size={10} /></button>
                    </span>
                  ))}
                  {chosenSkills.map((n) => (
                    <span key={n} className="cchip skill" title={skillList.find((x) => x.name === n)?.description}>
                      <span className="th"><I.wand size={13} /></span>
                      <span className="lbl">{n}</span><span className="sub">skill</span>
                      <button className="x" onClick={() => removeSkill(n)} title="Remove"><I.close size={10} /></button>
                    </span>
                  ))}
                </div>
          </div>}
              <textarea ref={ta} rows={Math.min(8, Math.max(1, text.split('\n').length))} value={text}
                placeholder={s.running ? 'Agent is working… (esc to interrupt)' : sprite.on ? 'Describe the sprite, e.g. a knight walking' : 'Ask your agent, or type / for skills'}
                onChange={(e) => { setText(e.target.value); setAtI(0); if (pop?.via === 'slash') setPop({ ...pop, i: 0 }); if (pop?.via === 'button') setPop(null); }}
                onKeyDown={onKey} onPaste={onPaste} />
          <div className="composer-bar">

            {hasCatalog ? (
              <button className="pick" onClick={modelMenu} title={curModel?.description || 'Model'}>
                <ProvIcon p={s.provider} small /><span className="v">{curModel?.name || s.model || (catalogLoading[s.provider] ? 'Loading models…' : 'Default')}</span><I.chevronDown size={11} />
              </button>
            ) : <span className="pick"><ProvIcon p={s.provider} small /><span className="v">{meta.name}</span></span>}
            <span className="agent-divider" />
            <button className="cbtn" onClick={pickFiles} title="Attach images (or paste / drop them)"><I.clip size={14} /></button>
            <button className={'cbtn ' + (popState ? 'on' : '')} onClick={() => { if (popState) { setPop(null); if (popState.via === 'slash') setText(''); } else { loadSkills(); setPop({ via: 'button', q: '', i: 0 }); } }} title="Skills and commands (/)"><I.wand size={14} /><span>Skills</span></button>
            <button className={'cbtn sprite-settings ' + (sprite.on ? 'on' : '')} onClick={() => spriteSettingsDialog()} title="Sprite settings: kind of sprite, frames, pixel size, provider and keys" aria-label="Sprite settings"><I.gear size={14} /></button>
            <span className="spacer" />
            {s.costUsd > 0 && <span className="cost-t">${s.costUsd.toFixed(3)}</span>}
                {s.running
                  ? <button className="send stop" onClick={() => stopRun(s.id)} title="Stop (esc)"><I.stopFill size={11} /></button>
                  : <button className="send" disabled={!canSend} onClick={submit} title="Send (enter)"><I.send size={14} /></button>}
          </div>
        </div>
        <div className="composer-opts">
          {hasCatalog && (
            <button className="opt" onClick={effortMenu} disabled={!efforts.length} title={efforts.length ? 'Thinking effort' : 'This model uses its default thinking'}>
              <I.brain size={13} />{efforts.length ? (effort ? effortLabel(effort) : 'Default') : 'Default thinking'}<I.chevronDown size={10} />
            </button>
          )}
          {mode?.label && <button className="opt mode" style={{ color: mode.color }} onClick={cycleMode} title="Permission mode (shift+tab)">{mode.label}</button>}
        </div>
        <div className="composer-status">
          {meta.name}{catalog ? ` · ${catalog.models.length} models${catalog.commands.length ? ` · ${catalog.commands.length} commands` : ''}${catalog.source === 'fallback' ? ' · offline list' : ''}` : catalogLoading[s.provider] ? ' · discovering models…' : ''}{skillList.length ? ` · ${skillList.length} skills` : ''}
        </div>
      </div>
      {dragOver && <div className="chat-drop">Drop images to attach · drop assets to reference</div>}
    </div>
  );
}

function kindLabel(p: string) { const k = kindOfPath(p); return k === 'audio' ? 'sound' : k; }


function RefChip({ paths, label, note, auto, onRemove }: { paths: string[]; label: string; note: string; auto?: boolean; onRemove: () => void }) {
  return (
    <span className={'cchip ' + (auto ? 'auto' : '')} title={paths.join('\n') + (auto ? '\n(what you have open; sent as a reference)' : '')}>
      <span className="th checker"><AssetThumb path={paths[0]} size="sm" /></span>
      <span className="lbl">{label}</span><span className="sub">{note}</span>
      <button className="x" onClick={onRemove} title="Remove"><I.close size={10} /></button>
    </span>
  );
}


function Welcome({ s, cwd, version, installed }: { s: Session; cwd: string; version: string | null; installed: boolean }) {
  const meta = PROVIDER_META[s.provider];
  if (s.provider === 'codex') return (
    <div className="welcome" style={{ borderColor: '#4a4a4e' }}>
      <div><b>&gt;_ OpenAI Codex</b> <span className="faint">{version ? `(${version.replace(/^codex(-cli)?\s*/i, '')})` : ''}</span></div>
      <div style={{ marginTop: 6 }}><span className="faint">model:</span>     {s.model || 'default'}</div>
      <div><span className="faint">directory:</span> {short(cwd)}</div>
      {!installed && <div className="err" style={{ marginTop: 6 }}>codex isn’t on your PATH. npm i -g @openai/codex</div>}
    </div>
  );
  return (
    <div className="hello">
      <span className="spark" style={{ color: meta.color }}>{meta.glyph}</span>
      <h2>What should we make?</h2>
      <p>Describe a sprite, an animation or a tileset and {meta.name.replace(' Code', '').replace(' CLI', '')} will draw it here.</p>
      {!installed && <div className="err">{meta.name} isn’t installed. {INSTALL[s.provider] || ''}</div>}
      {s.provider === 'custom' && (
        <div className="row" style={{ padding: 0, width: '100%' }}>
          <span className="faint">Command</span>
          <input className="input mono" style={{ flex: 1 }} value={s.customCommand} onChange={(e) => patchSession(s.id, () => ({ customCommand: e.target.value }))} />
        </div>
      )}
    </div>
  );
}

function Row({ it, codex, expand, onExpand }: { it: Item; codex: boolean; expand: boolean; onExpand: () => void }) {
  const bullet = codex ? '•' : '⏺';
  switch (it.t) {
    case 'user': {
      const extras = (it.images?.length || 0) + (it.refs?.length || 0) + (it.skills?.length || 0);
      return (
        <div className="ubub">
          <span className="gt">{codex ? '›' : '>'}</span>
          <div className="ub-body">
            {it.text && <div className="txt">{it.text}</div>}
            {extras > 0 && (
              <div className="ub-x">
                {it.images?.map((p) => <a key={p} className="ub-img checker" href={api.fileUrl(p)} target="_blank" rel="noreferrer" title={p}><img src={api.fileUrl(p)} /></a>)}
                {it.refs?.map((p) => <span key={p} className="ub-ref" title={p}><span className="th checker"><AssetThumb path={p} size="sm" /></span>{baseName(p)}</span>)}
                {it.skills?.map((n) => <span key={n} className="ub-ref skill"><I.wand size={11} />{n}</span>)}
              </div>
            )}
          </div>
        </div>
      );
    }
    case 'text':
      return <div className="blk"><span className="bul" style={{ color: '#fff' }}>{bullet}</span><div className="body md prose" dangerouslySetInnerHTML={{ __html: md(it.text) }} /></div>;
    case 'thinking':
      return <div className="blk think" onClick={onExpand} style={{ cursor: 'pointer' }}><span className="bul">✻</span><div className="body">{codex ? 'thinking' : 'Thinking…'}{expand ? '\n' + it.text : ''}</div></div>;
    case 'tool': {
      const out = (it.result || '').replace(/\s+$/, '');
      const lines = out ? out.split('\n') : [];
      const dotColor = !it.done ? (Math.floor(Date.now() / 500) % 2 ? '#808080' : '#F5F5F5') : it.isError ? '#F43F5E' : '#14AE5C';
      const label = toolLabel(it);
      const metaTxt = !it.done ? 'running…' : it.isError ? 'error' : lines.length ? `${lines.length} line${lines.length > 1 ? 's' : ''}` : summaryFor(it);
      return (
        <div className={'trow ' + (expand ? 'open ' : '') + (it.isError ? 'err' : '')}>
          <div className="trow-h" onClick={onExpand}>
            <span className="bul" style={{ color: dotColor }}>{bullet}</span>
            <span className="name">{codex && it.name === 'Bash' ? 'Ran' : label.name}</span>
            {label.args ? <span className="args">{label.args}</span> : <span className="args" />}
            <span className="tmeta">{metaTxt}</span>
            <I.chevronRight size={12} className="chev" />
          </div>
          {expand && (
            <div className="tout">
              {it.input && it.name !== 'Bash' && it.name !== 'Read' && <pre className="tin">{fmtInput(it)}</pre>}
              <pre>{lines.length ? out.slice(0, 20000) : summaryFor(it)}</pre>
            </div>
          )}
        </div>
      );
    }
    case 'todo':
      return (
        <div>
          <div className="blk tool" style={{ marginBottom: 0 }}><span className="bul" style={{ color: '#14AE5C' }}>{bullet}</span><div className="body"><span className="name">Update Todos</span></div></div>
          <div className="todo">{it.items.map((t, i) => <div key={i} className={t.status === 'completed' ? 'done' : t.status === 'in_progress' ? 'active' : ''}><span className="faint">{i === 0 ? '⎿ ' : '  '}</span>{t.status === 'completed' ? '☒' : '☐'} {t.text}</div>)}</div>
        </div>
      );
    case 'files':
      return (
        <div className="made">
          <div className="made-h"><I.sparkle size={12} />{it.files.length === 1 ? '1 file' : `${it.files.length} files`} made in this turn</div>
          <div className="made-grid">
            {it.files.map((f) => (
              <button key={f.path} className="made-card" title={f.path}
                onClick={() => (/\.(sprite|scene)\.json$/.test(f.path) ? openPath(f.path) : previewAsset(f.path))}>
                <span className={'made-th ' + (/\.(wav|mp3|ogg|oga|m4a|aac|flac|opus)$/i.test(f.path) ? 'sound' : 'checker')}><AssetThumb path={f.path} /></span>
                <span className="made-name">{f.path.split('/').pop()!.replace(/\.(sprite|scene)\.json$/, '')}</span>
                <span className={'made-st ' + f.status}>{f.status === 'new' ? 'New' : 'Updated'}</span>
              </button>
            ))}
          </div>
        </div>
      );
    case 'sys': return <div className="ln sys">{it.text}</div>;
    case 'error': return <div className="ln err" style={{ marginBottom: 8 }}>  ⎿  {it.text}</div>;
    case 'result': return <div className="ln cost">{it.text}</div>;
  }
}

function fmtInput(it: Extract<Item, { t: 'tool' }>) {
  const inp = { ...(it.input || {}) };
  for (const k of ['content', 'new_string', 'old_string']) if (typeof inp[k] === 'string' && inp[k].length > 600) inp[k] = inp[k].slice(0, 600) + ` … (${inp[k].length} chars)`;
  try { return JSON.stringify(inp, null, 2); } catch { return ''; }
}

function toolLabel(it: Extract<Item, { t: 'tool' }>) {
  const map: Record<string, string> = { Read: 'Read', Write: 'Write', Edit: 'Update', MultiEdit: 'Update', Bash: 'Bash', Glob: 'Search', Grep: 'Search', LS: 'List', WebFetch: 'Fetch', WebSearch: 'Web Search', Task: 'Task', TodoWrite: 'Update Todos', NotebookEdit: 'Update', Skill: 'Skill' };
  const name = map[it.name] || it.name.replace(/^mcp__/, '').replace(/__/g, ' - ');
  let args = it.summary;
  const ws = useStore.getState().info?.workspace;
  if (it.input?.file_path) args = String(it.input.file_path).replace(ws ? ws + '/' : /^$/, '');
  if (ws && args) args = args.split(ws + '/').join('');
  if (it.name === 'Grep' && it.input?.pattern) args = `pattern: "${it.input.pattern}"${it.input.path ? `, path: "${it.input.path}"` : ''}`;
  if (it.name === 'Skill' && it.input?.skill) args = String(it.input.skill);
  return { name, args: args || (it.name === 'TodoWrite' ? null : '') };
}

function summaryFor(it: Extract<Item, { t: 'tool' }>) {
  if (!it.done) return 'Running…';
  if (it.name === 'Write' && it.input?.content) return `${String(it.input.content).split('\n').length} lines`;
  if (it.name === 'Edit') return 'updated';
  if (it.name === 'Read') return 'read';
  return 'done';
}

function fmtTok(n: number) { return n >= 1000 ? (n / 1000).toFixed(1) + 'k' : String(n); }
function short(p: string) { return p.replace(/^\/(Users|home)\/[^/]+/, '~'); }

// Small, safe markdown → HTML (escape first, then format).
export function md(src: string) {
  const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const inline = (h: string) => h
    .replace(/`([^`\n]+)`/g, (_m, c) => `<code>${c.replace(/\*/g, '&#42;').replace(/_/g, '&#95;')}</code>`)
    .replace(/\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noreferrer">$1</a>')
    .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*\w])\*([^*\n]+)\*(?!\w)/g, '$1<em>$2</em>')
    .replace(/(^|[^\w])_([^_\n]+)_(?!\w)/g, '$1<em>$2</em>');
  const blocks = src.split(/```/);
  return blocks.map((b, i) => {
    if (i % 2 === 1) { const nl = b.indexOf('\n'); return `<pre><code>${esc(nl >= 0 ? b.slice(nl + 1) : b).replace(/\n$/, '')}</code></pre>`; }
    const lines = esc(b).split('\n');
    const out: string[] = [];
    let para: string[] = [];
    const flush = () => { if (para.length) { out.push(`<p>${inline(para.join('<br>'))}</p>`); para = []; } };
    for (let k = 0; k < lines.length; k++) {
      const l = lines[k];
      let m: RegExpMatchArray | null;
      if (!l.trim()) { flush(); continue; }
      if ((m = l.match(/^(#{1,4}) (.*)$/))) { flush(); const n = Math.min(4, m[1].length + 1); out.push(`<h${n}>${inline(m[2])}</h${n}>`); continue; }
      if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(l)) { flush(); out.push('<hr>'); continue; }
      if (/^\s*\|.*\|\s*$/.test(l)) {
        flush();
        const rows: string[] = [];
        while (k < lines.length && /^\s*\|.*\|\s*$/.test(lines[k])) rows.push(lines[k++]);
        k--;
        const cells = (r: string) => r.trim().replace(/^\||\|$/g, '').split('|').map((c) => inline(c.trim()));
        const body = rows.filter((r) => !/^\s*\|[\s:|-]+\|\s*$/.test(r));
        const [h, ...rest] = body;
        out.push(`<table><thead><tr>${cells(h).map((c) => `<th>${c}</th>`).join('')}</tr></thead><tbody>${rest.map((r) => `<tr>${cells(r).map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`);
        continue;
      }
      if (/^&gt; ?/.test(l)) {
        flush();
        const q: string[] = [];
        while (k < lines.length && /^&gt; ?/.test(lines[k])) q.push(lines[k++].replace(/^&gt; ?/, ''));
        k--;
        out.push(`<blockquote>${inline(q.join('<br>'))}</blockquote>`);
        continue;
      }
      if (/^\s*([-*+]|\d+[.)]) /.test(l)) {
        flush();
        const ordered = /^\s*\d/.test(l);
        const items: string[] = [];
        while (k < lines.length && (/^\s*([-*+]|\d+[.)]) /.test(lines[k]) || (/^\s{2,}\S/.test(lines[k]) && items.length))) {
          const t = lines[k++];
          if (/^\s*([-*+]|\d+[.)]) /.test(t)) items.push(t.replace(/^\s*([-*+]|\d+[.)]) /, '').replace(/^\[( |x)\] /i, (_m, c) => (c === ' ' ? '☐ ' : '☒ ')));
          else items[items.length - 1] += ' ' + t.trim();
        }
        k--;
        out.push(`<${ordered ? 'ol' : 'ul'}>${items.map((x) => `<li>${inline(x)}</li>`).join('')}</${ordered ? 'ol' : 'ul'}>`);
        continue;
      }
      para.push(l);
    }
    flush();
    return out.join('');
  }).join('');
}

/** The image or video generation the agent is running right now, if any (sprite gen, Codex image_gen). */
const genStarts = new Map<string, number>();
function genTool(s: Session): { started: number; video: boolean } | null {
  for (let i = s.items.length - 1; i >= 0; i--) {
    const it = s.items[i];
    if (it.t !== 'tool') continue;
    if (it.done) return null;
    const text = it.name + ' ' + it.summary + ' ' + (typeof it.input === 'string' ? it.input : JSON.stringify(it.input || ''));
    if (!/image_gen|imagegen|sprite\.mjs"?\s+gen\s|\bgen (sheet|turnaround|animate|image|edit-frame)\b/.test(text)) return null;
    if (!genStarts.has(it.id)) genStarts.set(it.id, Date.now());
    return { started: genStarts.get(it.id)!, video: /gen animate|from-video/.test(text) };
  }
  return null;
}

/** "Creating image": a soft, blurred colour field that slowly comes into focus, like ChatGPT's. */
function GenPlaceholder({ started, video }: { started: number; video: boolean }) {
  const [, tick] = useState(0);
  useEffect(() => { const id = setInterval(() => tick((x) => x + 1), 1000); return () => clearInterval(id); }, []);
  const secs = Math.floor((Date.now() - started) / 1000);
  return (
    <div className="gen-ph" role="status" aria-live="polite">
      <div className="gen-ph-canvas">
        <i className="b1" /><i className="b2" /><i className="b3" />
        <div className="gen-ph-sheen" />
      </div>
      <div className="gen-ph-label"><span className="gen-ph-text">{video ? 'Animating' : 'Creating image'}</span><span className="faint">{secs}s</span></div>
    </div>
  );
}
