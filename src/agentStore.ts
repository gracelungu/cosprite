import { vget } from './vector/vstore';
import { VM } from './vector/lib';
import { create } from 'zustand';
import { onEvent, sendEvent } from './lib/api';
import { get as getStudio, set as setStudio } from './store';
import { spriteSettingsContext } from './spriteSettings';

export type Provider = 'claude' | 'codex' | 'gemini' | 'opencode' | 'shell' | 'custom';
export type Item =
  | { t: 'user'; text: string; images?: string[]; refs?: string[]; skills?: string[] }
  | { t: 'text'; text: string }
  | { t: 'thinking'; text: string }
  | { t: 'tool'; id: string; name: string; summary: string; input?: any; result?: string; isError?: boolean; done: boolean }
  | { t: 'todo'; items: { text: string; status: string }[] }
  | { t: 'sys'; text: string }
  | { t: 'error'; text: string }
  | { t: 'result'; text: string }
  | { t: 'files'; files: { path: string; status: 'new' | 'edited' }[] };

export interface Session {
  id: string; provider: Provider; mode: 'chat' | 'terminal'; title: string;
  items: Item[]; live: string; liveThinking: string;
  sessionId: string | null; model: string; effort?: string; permissionMode: string; customCommand: string;
  running: boolean; startedAt: number; outTokens: number; inTokens: number; costUsd: number;
  termKey: number; // bump to restart terminal
}

export const PROVIDER_META: Record<Provider, { name: string; color: string; glyph: string; bg: string }> = {
  claude: { name: 'Claude Code', color: '#d97757', glyph: '✻', bg: 'rgba(217,119,87,.14)' },
  codex: { name: 'Codex', color: '#F5F5F5', glyph: '>_', bg: 'rgba(255,255,255,.1)' },
  gemini: { name: 'Gemini CLI', color: '#7ea6ff', glyph: '✦', bg: 'rgba(66,133,244,.12)' },
  opencode: { name: 'OpenCode', color: '#47c9a2', glyph: '◈', bg: 'rgba(71,201,162,.14)' },
  shell: { name: 'Shell', color: '#B3B3B3', glyph: '$', bg: 'rgba(255,255,255,.08)' },
  custom: { name: 'Custom', color: '#B392F0', glyph: '⌘', bg: 'rgba(130,80,223,.12)' },
};

export const PERMISSION_MODES: Record<string, { id: string; label: string; color: string }[]> = {
  claude: [
    { id: 'acceptEdits', label: '⏵⏵ accept edits on', color: '#B392F0' },
    { id: 'plan', label: '⏸ plan mode on', color: '#56D364' },
    { id: 'bypassPermissions', label: '⏵⏵ bypass permissions on', color: '#FF7B72' },
    { id: 'default', label: '? for shortcuts', color: '#B3B3B3' },
  ],
  codex: [
    { id: 'acceptEdits', label: 'workspace-write · on-failure', color: '#B3B3B3' },
    { id: 'plan', label: 'read-only', color: '#56D364' },
    { id: 'bypassPermissions', label: 'full access (no sandbox)', color: '#FF7B72' },
  ],
  gemini: [{ id: 'acceptEdits', label: 'YOLO mode', color: '#FF7B72' }, { id: 'default', label: 'default', color: '#B3B3B3' }],
  opencode: [{ id: 'default', label: 'OpenCode permissions', color: '#B3B3B3' }],
  shell: [{ id: 'default', label: '', color: '#B3B3B3' }],
  custom: [{ id: 'default', label: '', color: '#B3B3B3' }],
};

export const CLI_PROVIDERS = ['claude', 'codex', 'gemini', 'opencode'] as const;

export interface CatalogModel { id: string; name: string; description: string; efforts: string[] }
export interface Catalog { provider: string; source: 'cli' | 'fallback'; models: CatalogModel[]; commands: { name: string; description: string }[]; version?: string | null; error?: string }
export const EFFORT_LABEL: Record<string, string> = { none: 'Off', minimal: 'Minimal', low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Maximum', ultra: 'Ultra' };
export const effortLabel = (e: string) => EFFORT_LABEL[e] || (e ? e[0].toUpperCase() + e.slice(1) : 'Default');

export interface Skill { name: string; description: string; source: 'workspace' | 'user'; path: string; body: string }
/** An image attached to the composer, uploaded into <workspace>/.studio/attachments. */
export interface Attachment { path: string; name: string }

interface AState {
  sessions: Session[]; active: string | null; contextOn: boolean;
  // composer chips (shared by all chat sessions)
  refs: string[]; images: Attachment[]; skills: string[]; dismissedAuto: string;
  skillList: Skill[];
  catalogs: Record<string, Catalog>; catalogLoading: Record<string, boolean>;
}

// One chat history per project folder (a CLI session can only resume in the folder it ran in).
const SESSIONS_KEY = (() => { try { const p = localStorage.getItem('currentProject'); return p ? 'agentSessions:' + p : 'agentSessions'; } catch { return 'agentSessions'; } })();
const persisted = (() => { try { return JSON.parse(localStorage.getItem(SESSIONS_KEY) || (SESSIONS_KEY.endsWith('/workspace') ? localStorage.getItem('agentSessions') : null) || 'null'); } catch { return null; } })();

export const useAgents = create<AState>(() => ({
  sessions: (persisted?.sessions || []).map((s: Session) => ({ ...s, running: false, live: '', liveThinking: '', termKey: 0 })),
  active: persisted?.active || null,
  contextOn: persisted?.contextOn ?? true,
  refs: [], images: [], skills: [], dismissedAuto: '', skillList: [], catalogs: {}, catalogLoading: {},
}));
const A = useAgents;
const setA = (p: Partial<AState> | ((s: AState) => Partial<AState>)) => A.setState(p as any);

let persistTimer: any;
A.subscribe((s) => {
  clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    try { localStorage.setItem(SESSIONS_KEY, JSON.stringify({ active: s.active, contextOn: s.contextOn, sessions: s.sessions.map((x) => ({ ...x, items: x.items.slice(-300) })) })); } catch {}
  }, 400);
});

export function patchSession(id: string, fn: (s: Session) => Partial<Session>) {
  setA((st) => ({ sessions: st.sessions.map((x) => (x.id === id ? { ...x, ...fn(x) } : x)) }));
}

export function newSession(provider: Provider, mode: 'chat' | 'terminal' = provider === 'shell' ? 'terminal' : 'chat') {
  const n = A.getState().sessions.filter((s) => s.provider === provider).length + 1;
  const s: Session = {
    id: 'chat_' + Math.random().toString(36).slice(2, 9), provider, mode, title: PROVIDER_META[provider].name + (n > 1 ? ' ' + n : ''),
    items: [], live: '', liveThinking: '', sessionId: null, model: localStorage.getItem('model:' + provider) || '', effort: localStorage.getItem('effort:' + provider) || '',
    permissionMode: localStorage.getItem('perm:' + provider) || (PERMISSION_MODES[provider]?.[0]?.id ?? 'default'), customCommand: '',
    running: false, startedAt: 0, outTokens: 0, inTokens: 0, costUsd: 0, termKey: 0,
  };
  setA((st) => ({ sessions: [...st.sessions, s], active: s.id }));
  return s;
}

export function closeSession(id: string) {
  const s = A.getState().sessions.find((x) => x.id === id);
  if (s?.running) sendEvent({ type: 'chat:stop', chatId: id });
  setA((st) => {
    const sessions = st.sessions.filter((x) => x.id !== id);
    return { sessions, active: st.active === id ? sessions[sessions.length - 1]?.id || null : st.active };
  });
}

export function studioContext(): string {
  const s = getStudio();
  const parts: string[] = [];
  if (s.view === 'sprite' && s.spritePath && s.doc) {
    parts.push(`open=${s.spritePath} (${s.doc.width}×${s.doc.height}, ${s.doc.layers.length} layers, ${s.doc.frames.length} frames)`);
    parts.push(`frame=${s.frame + 1}/${s.doc.frames.length}`);
    parts.push(`layer="${s.doc.layers[s.layer]?.name}" (id ${s.doc.layers[s.layer]?.id})`);
    if (s.selection) parts.push(`selection=x${s.selection.x} y${s.selection.y} w${s.selection.w} h${s.selection.h}`);
  } else if (s.view === 'vector' && vget().path && vget().doc) {
    const v = vget(), d = v.doc!;
    parts.push(`open=${v.path} (vector ${d.width}×${d.height}${d.rig ? `, rig ${d.rig.bones.length} bones, clips: ${(d.clips || []).map((c: any) => c.id).join('/') || 'none'}` : ''})`);
    const names = v.sel.map((id) => { const n = VM.findNode(d, id); return n ? `${n.name || n.type} (id ${n.id})` : null; }).filter(Boolean);
    if (names.length) parts.push(`selected=${names.join('; ')}`);
    if (v.scope) parts.push(`inside group ${v.scope}`);
    if (v.clip) parts.push(`clip=${v.clip} frame=${v.frame + 1}`);
  } else if (s.view === 'scene' && s.scenePath && s.scene) {
    parts.push(`open=${s.scenePath} (scene ${s.scene.viewport.width}×${s.scene.viewport.height}, ${s.scene.objects.length} objects)`);
    const sel = s.scene.objects.filter((o) => s.sceneSel.includes(o.id)).map((o) => `${o.name}@${o.x},${o.y}`);
    if (sel.length) parts.push(`selected=${sel.join('; ')}`);
  }
  return parts.length ? `[Studio context: ${parts.join(', ')}]` : '';
}

/** What the editor is showing right now, offered as a removable reference chip. */
export interface AutoRef { key: string; paths: string[]; label: string; note: string }
export function autoRef(): AutoRef | null {
  const s = getStudio();
  if (s.view === 'sprite' && s.spritePath && s.doc) {
    return { key: 'sprite:' + s.spritePath, paths: [s.spritePath], label: baseName(s.spritePath), note: `frame ${s.frame + 1} · ${s.doc.layers[s.layer]?.name || ''}` };
  }
  if (s.view === 'scene' && s.scenePath && s.scene) {
    const sel = s.scene.objects.filter((o) => s.sceneSel.includes(o.id));
    if (sel.length) {
      const paths = [...new Set(sel.map((o) => o.sprite))];
      return { key: 'obj:' + sel.map((o) => o.id).join(','), paths, label: sel.length === 1 ? sel[0].name : `${sel.length} objects`, note: 'scene object' + (sel.length > 1 ? 's' : '') };
    }
    return { key: 'scene:' + s.scenePath, paths: [s.scenePath], label: baseName(s.scenePath), note: `scene · ${s.scene.objects.length} objects` };
  }
  return null;
}
export const baseName = (p: string) => p.split('/').pop()!.replace(/\.(sprite|scene)\.json$/, '');

/** Reference an asset in the composer. A plain pick replaces the references; additive (⇧/⌘/Ctrl) adds or toggles. */
export function addRef(path: string, reveal = false, additive = false) {
  setA((st) => ({
    refs: !additive ? [path] : st.refs.includes(path) ? st.refs.filter((p) => p !== path) : [...st.refs, path].slice(-8),
    ...(additive ? {} : { dismissedAuto: '' }),
  }));
  if (reveal) { setStudio({ agentOpen: true }); setTimeout(() => window.dispatchEvent(new Event('agent:focus')), 60); }
}
export function removeRef(path: string) { setA((st) => ({ refs: st.refs.filter((p) => p !== path) })); }
export function addSkill(name: string) { setA((st) => ({ skills: st.skills.includes(name) ? st.skills : [...st.skills, name] })); }
export function removeSkill(name: string) { setA((st) => ({ skills: st.skills.filter((n) => n !== name) })); }
export function addAttachment(a: Attachment) { setA((st) => ({ images: [...st.images, a] })); }
export function removeAttachment(path: string) { setA((st) => ({ images: st.images.filter((a) => a.path !== path) })); }

export async function loadCatalog(provider: Provider, refresh = false) {
  if (!CLI_PROVIDERS.some((p) => p === provider)) return;
  if (!refresh && (A.getState().catalogs[provider] || A.getState().catalogLoading[provider])) return;
  setA((st) => ({ catalogLoading: { ...st.catalogLoading, [provider]: true } }));
  try {
    const r = await fetch('/api/models?provider=' + provider + (refresh ? '&refresh=1' : ''));
    if (r.ok) { const c = await r.json(); setA((st) => ({ catalogs: { ...st.catalogs, [provider]: c } })); }
  } catch {}
  setA((st) => ({ catalogLoading: { ...st.catalogLoading, [provider]: false } }));
}

export async function loadSkills() {
  try { const r = await fetch('/api/skills'); if (r.ok) setA({ skillList: await r.json() }); } catch {}
}

export function sendPrompt(id: string, text: string) {
  const s = A.getState().sessions.find((x) => x.id === id);
  const st = A.getState();
  if (!s || (!text.trim() && !st.images.length && !st.skills.length)) return;
  const auto = autoRef();
  const useAuto = !!auto && auto.key !== st.dismissedAuto;
  const ctx = [st.contextOn && useAuto ? studioContext() : '', spriteSettingsContext(s.provider)].filter(Boolean).join('\n');
  const body = text.trim() || (st.images.length ? 'Look at the attached image.' : 'Go ahead.');
  const prompt = ctx ? `${ctx}\n\n${body}` : body;
  const refs = [...new Set([...(useAuto ? auto!.paths : []), ...st.refs])];
  const images = st.images.map((a) => a.path);
  const skills = st.skills.slice();
  patchSession(id, (x) => ({
    items: [...x.items, { t: 'user', text: text.trim(), images, refs, skills }], running: true, startedAt: Date.now(), outTokens: 0, live: '', liveThinking: '',
    title: x.items.some((i) => i.t === 'user') ? x.title : (body.slice(0, 32) + (body.length > 32 ? '…' : '')),
  }));
  setA({ refs: [], images: [], skills: [] });
  sendEvent({ type: 'chat:send', chatId: id, provider: s.provider, prompt, refs, images, skills, sessionId: s.sessionId, model: s.model || null, effort: s.effort || null, permissionMode: s.permissionMode, customCommand: s.customCommand });
}

export function stopRun(id: string) { sendEvent({ type: 'chat:stop', chatId: id }); }

function flushLive(x: Session): Partial<Session> {
  const items = x.items.slice();
  if (x.liveThinking.trim()) items.push({ t: 'thinking', text: x.liveThinking });
  if (x.live.trim()) items.push({ t: 'text', text: x.live });
  return { items, live: '', liveThinking: '' };
}

// Assets created or changed while an agent runs, shown as cards when the run ends.
const made = new Map<string, Map<string, 'new' | 'edited'>>();
const isAsset = (p: string) => !p.startsWith('.') && !/(^|\/)\./.test(p) && /\.(sprite\.json|scene\.json|png|gif|jpe?g|webp|wav|mp3|ogg|oga|m4a|aac|flac|opus|mp4|webm|mov|m4v)$/i.test(p);
onEvent((m) => {
  if (m.type !== 'fs' || (m.event !== 'add' && m.event !== 'change') || !isAsset(m.path)) return;
  for (const s of A.getState().sessions) if (s.running) {
    const f = made.get(s.id) || new Map();
    if (!f.has(m.path) || m.event === 'add') f.set(m.path, m.event === 'add' ? 'new' : f.get(m.path) || 'edited');
    made.set(s.id, f);
  }
});

onEvent((m) => {
  if (m.type !== 'chat:event') return;
  const ev = m.ev;
  patchSession(m.chatId, (x) => {
    switch (ev.kind) {
      case 'start': made.delete(m.chatId); return {};
      case 'session': return ev.id ? { sessionId: ev.id } : {};
      case 'text_delta': return { live: x.live + ev.text };
      case 'thinking_delta': return { liveThinking: x.liveThinking + ev.text };
      case 'text': return { items: [...x.items, ...(x.liveThinking.trim() ? [{ t: 'thinking', text: x.liveThinking } as Item] : []), { t: 'text', text: ev.text }], live: '', liveThinking: '' };
      case 'thinking': return { items: [...x.items, { t: 'thinking', text: ev.text }], liveThinking: '' };
      case 'text_end': return x.live || x.liveThinking ? flushLive(x) : {};
      case 'tool_start': {
        const base = flushLive(x);
        return { ...base, items: [...(base.items || x.items), { t: 'tool', id: ev.id, name: ev.name, summary: ev.summary, input: ev.input, done: false }] };
      }
      case 'tool_result': return { items: x.items.map((it) => (it.t === 'tool' && it.id === ev.id ? { ...it, result: ev.output, isError: ev.isError, done: true } : it)) };
      case 'todo': return { items: [...x.items, { t: 'todo', items: ev.items }] };
      case 'usage': return { outTokens: ev.output != null ? Math.max(x.outTokens, ev.output) : x.outTokens, inTokens: ev.input ?? x.inTokens };
      case 'result': {
        const base = flushLive(x);
        return { ...base, costUsd: x.costUsd + (ev.costUsd || 0), items: [...(base.items || x.items), ...(ev.text ? [{ t: 'error', text: String(ev.text) } as Item] : [])] };
      }
      case 'error': return { items: [...x.items, { t: 'error', text: ev.text }] };
      case 'stderr': return { live: x.live + ev.text };
      case 'raw': return { items: [...x.items, { t: 'sys', text: ev.text }] };
      case 'done': {
        const base = flushLive(x);
        const secs = Math.round((Date.now() - x.startedAt) / 1000);
        const its = (base.items || x.items).map((it) => (it.t === 'tool' && !it.done ? { ...it, done: true } : it));
        if (ev.interrupted) its.push({ t: 'error', text: 'Interrupted by user' });
        const f = made.get(m.chatId);
        if (f?.size) {
          its.push({ t: 'files', files: [...f].map(([path, status]) => ({ path, status })) });
          made.delete(m.chatId);
          // show what was made: open a newly drawn sprite (or scene) in the editor
          const first = [...f].find(([p, st]) => st === 'new' && /\.(sprite|scene)\.json$/.test(p));
          if (first) setTimeout(() => import('./store').then((st) => st.openPath(first[0])), 300);
        }
        return { ...base, items: its, running: false, ...(secs ? {} : {}) };
      }
    }
    return {};
  });
});

export const agents = { get: A.getState, set: setA };
