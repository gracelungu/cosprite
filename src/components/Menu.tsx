import React, { useEffect, useState } from 'react';

export interface MenuItem { label?: string; sc?: string; onClick?: () => void; danger?: boolean; sep?: boolean; icon?: React.ReactNode; disabled?: boolean; desc?: string; head?: string; checked?: boolean }

let openFn: ((m: { x: number; y: number; items: MenuItem[] } | null) => void) | null = null;
export function openMenu(e: { clientX: number; clientY: number } | DOMRect, items: MenuItem[]) {
  const x = 'clientX' in e ? e.clientX : e.left, y = 'clientY' in e ? e.clientY : e.bottom + 6;
  openFn?.({ x, y, items });
}

export function MenuHost() {
  const [m, setM] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  useEffect(() => { openFn = setM; return () => { openFn = null; }; }, []);
  useEffect(() => {
    if (!m) return;
    const close = () => setM(null);
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    setTimeout(() => { window.addEventListener('pointerdown', close); window.addEventListener('keydown', k); });
    return () => { window.removeEventListener('pointerdown', close); window.removeEventListener('keydown', k); };
  }, [m]);
  if (!m) return null;
  const h = m.items.reduce((a, it) => a + (it.sep ? 9 : it.head ? 26 : it.desc ? 46 : 32), 14);
  const wide = m.items.some((it) => it.desc);
  const top = Math.max(8, Math.min(m.y, window.innerHeight - h - 12)), left = Math.max(8, Math.min(m.x, window.innerWidth - (wide ? 300 : 230)));
  return (
    <div className="menu" style={{ top, left, maxHeight: window.innerHeight - 16, overflow: 'auto', ...(wide ? { width: 280 } : {}) }} onPointerDown={(e) => e.stopPropagation()}>
      {m.items.map((it, i) => it.sep ? <hr key={i} /> : it.head ? <div key={i} className="mhead">{it.head}</div> : (
        <button key={i} className={it.danger ? 'danger' : ''} disabled={it.disabled} style={it.disabled ? { opacity: 0.4 } : undefined}
          onClick={() => { setM(null); it.onClick?.(); }}>
          {it.icon}
          {it.desc ? <span style={{ flex: 1, minWidth: 0 }}>{it.label}<span className="mdesc">{it.desc}</span></span> : it.label}
          {it.checked && <span className="sc">✓</span>}
          {it.sc && <span className="sc">{it.sc}</span>}
        </button>
      ))}
    </div>
  );
}

// Simple promise-based dialogs ------------------------------------------------------------

type DialogSpec = { render: (close: (v?: any) => void) => React.ReactNode };
let dlgFn: ((d: (DialogSpec & { resolve: (v: any) => void }) | null) => void) | null = null;
export function showDialog<T = any>(render: DialogSpec['render']): Promise<T | undefined> {
  return new Promise((resolve) => dlgFn?.({ render, resolve }));
}
export function DialogHost() {
  const [d, setD] = useState<(DialogSpec & { resolve: (v: any) => void }) | null>(null);
  useEffect(() => { dlgFn = setD; return () => { dlgFn = null; }; }, []);
  // Esc closes the dialog even when focus isn't inside it (e.g. after clicking its picture)
  useEffect(() => {
    if (!d) return;
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); e.stopPropagation(); setD(null); d.resolve(undefined); } };
    window.addEventListener('keydown', k, true);
    return () => window.removeEventListener('keydown', k, true);
  }, [d]);
  if (!d) return null;
  const close = (v?: any) => { setD(null); d.resolve(v); };
  return (
    <div className="backdrop" onPointerDown={(e) => { if (e.target === e.currentTarget) close(); }} onKeyDown={(e) => { if (e.key === 'Escape') close(); e.stopPropagation(); }}>
      <div className="dialog">{d.render(close)}</div>
    </div>
  );
}

export function prompt(title: string, initial = '', message = ''): Promise<string | undefined> {
  return showDialog<string>((close) => <PromptBody title={title} initial={initial} message={message} close={close} />);
}
function PromptBody({ title, initial, message, close }: { title: string; initial: string; message: string; close: (v?: any) => void }) {
  const [v, setV] = useState(initial);
  return (
    <form onSubmit={(e) => { e.preventDefault(); close(v); }}>
      <h2>{title}</h2>
      {message && <p>{message}</p>}
      <div className="field" style={{ height: 34 }}><input autoFocus value={v} onChange={(e) => setV(e.target.value)} onFocus={(e) => e.target.select()} /></div>
      <div className="actions"><button type="button" className="btn" onClick={() => close()}>Cancel</button><button className="btn primary">OK</button></div>
    </form>
  );
}
export function confirm(title: string, message = '', ok = 'Delete'): Promise<boolean | undefined> {
  return showDialog<boolean>((close) => (
    <div>
      <h2>{title}</h2>{message && <p>{message}</p>}
      <div className="actions"><button className="btn" onClick={() => close(false)}>Cancel</button><button autoFocus className="btn primary" style={{ background: 'var(--red)' }} onClick={() => close(true)}>{ok}</button></div>
    </div>
  ));
}
