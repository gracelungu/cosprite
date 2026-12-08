// Vector editor chrome: the floating tool bar, the right-hand inspector (layers, appearance,
// transform, booleans, arrange) and the rig bar (clips, playback, parameters, analysis).
import React, { useEffect, useRef, useState } from 'react';
import { useV, vget, vset, nodeById, parentWorld, mutate, vcommit, fitVector, vtoast, playerFor } from './vstore';
import { VM, G, AN, type VDoc, type VNode, type Paint } from './lib';
import * as V from './vops';
import { I } from '../components/Icons';
import { NumField, Toggle } from '../components/Inspector';
import { openMenu, showDialog } from '../components/Menu';
import { set as setApp } from '../store';

// ---------------------------------------------------------------------------------------
// icons that the pixel side does not have

const Svg = ({ children, size = 17 }: { children: React.ReactNode; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round">{children}</svg>
);
export const VI = {
  select: (p: any) => <Svg {...p}><path d="M5 3l14 8-6 1.6L10 19z" fill="currentColor" stroke="none" /></Svg>,
  direct: (p: any) => <Svg {...p}><path d="M5 3l14 8-6 1.6L10 19z" /></Svg>,
  pen: (p: any) => <Svg {...p}><path d="M12 3l6 9-6 9-6-9z" /><circle cx="12" cy="12" r="1.6" /><path d="M12 3v7.4" /></Svg>,
  pencil: (p: any) => <Svg {...p}><path d="M4 18c3-6 5 2 8-4s5-6 8-8" /></Svg>,
  rect: (p: any) => <Svg {...p}><rect x="4" y="5" width="16" height="14" rx="1.5" /></Svg>,
  ellipse: (p: any) => <Svg {...p}><ellipse cx="12" cy="12" rx="8" ry="7" /></Svg>,
  star: (p: any) => <Svg {...p}><path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.8L12 16.8l-5.2 2.8 1-5.8-4.3-4.1 5.9-.8z" /></Svg>,
  line: (p: any) => <Svg {...p}><path d="M5 19L19 5" /></Svg>,
  picker: (p: any) => <Svg {...p}><path d="M14.5 4.5l5 5M17 7l-9.5 9.5L5 19l2.5-2.5" /><path d="M13 6l5 5" /></Svg>,
  hand: (p: any) => <Svg {...p}><path d="M8 12V6a1.5 1.5 0 013 0v5V4.5a1.5 1.5 0 013 0V11V6a1.5 1.5 0 013 0v8a6 6 0 01-6 6h-1a6 6 0 01-5-2.7L4 14a1.5 1.5 0 012.4-1.8L8 14" /></Svg>,
  union: (p: any) => <Svg {...p}><path d="M4 4h10v6h6v10H10v-6H4z" fill="currentColor" fillOpacity={0.35} /></Svg>,
  subtract: (p: any) => <Svg {...p}><path d="M4 4h10v6h-4v4H4z" fill="currentColor" fillOpacity={0.35} /><path d="M10 10h10v10H10z" strokeDasharray="2 2" /></Svg>,
  intersect: (p: any) => <Svg {...p}><path d="M4 4h10v10H4zM10 10h10v10H10z" /><path d="M10 10h4v4h-4z" fill="currentColor" /></Svg>,
  exclude: (p: any) => <Svg {...p}><path d="M4 4h10v6h-4v4H4zM14 10h6v10H10v-6h4z" fill="currentColor" fillOpacity={0.35} /><path d="M4 4h10v10H4zM10 10h10v10H10z" /></Svg>,
  bone: (p: any) => <Svg {...p}><path d="M6 18L18 6" /><circle cx="6" cy="18" r="2.2" /><circle cx="18" cy="6" r="1.6" /></Svg>,
  trace: (p: any) => <Svg {...p}><rect x="3.5" y="3.5" width="17" height="17" rx="2" strokeDasharray="2.5 2" /><path d="M7 16c2-5 4-7 6-4s3 1 4-3" /></Svg>,
  group: (p: any) => <Svg {...p}><rect x="3.5" y="3.5" width="17" height="17" rx="2" strokeDasharray="3 2" /><rect x="7" y="7" width="6" height="6" /><circle cx="15" cy="15" r="2.5" /></Svg>,
  path: (p: any) => <Svg {...p}><path d="M4 18C8 4 16 20 20 6" /></Svg>,
  switch: (p: any) => <Svg {...p}><rect x="4" y="6" width="10" height="12" rx="1.5" /><path d="M17 8v8M20 10v4" /></Svg>,
  alignL: (p: any) => <Svg {...p}><path d="M4 3v18M8 7h10M8 13h6" strokeWidth={2.4} /></Svg>,
  alignC: (p: any) => <Svg {...p}><path d="M12 3v18M6 7h12M8 13h8" strokeWidth={2.4} /></Svg>,
  alignR: (p: any) => <Svg {...p}><path d="M20 3v18M6 7h10M10 13h6" strokeWidth={2.4} /></Svg>,
  alignT: (p: any) => <Svg {...p}><path d="M3 4h18M7 8v10M13 8v6" strokeWidth={2.4} /></Svg>,
  alignM: (p: any) => <Svg {...p}><path d="M3 12h18M7 6v12M13 8v8" strokeWidth={2.4} /></Svg>,
  alignB: (p: any) => <Svg {...p}><path d="M3 20h18M7 6v10M13 10v6" strokeWidth={2.4} /></Svg>,
};

const TOOLS: [string, keyof typeof VI, string, string][] = [
  ['select', 'select', 'Select and transform', 'V'], ['direct', 'direct', 'Edit nodes', 'A'], ['hand', 'hand', 'Hand', 'H / space'],
  ['pen', 'pen', 'Pen (click corners, drag curves, click the first node to close)', 'P'], ['pencil', 'pencil', 'Pencil (freehand, smoothed into curves)', 'B'],
  ['rect', 'rect', 'Rectangle', 'R'], ['ellipse', 'ellipse', 'Ellipse', 'E'], ['star', 'star', 'Star', 'S'], ['line', 'line', 'Line', 'L'], ['picker', 'picker', 'Eyedropper', 'I'],
];

export function VectorToolbar() {
  const tool = useV((s) => s.tool), fill = useV((s) => s.fill), stroke = useV((s) => s.stroke);
  const ask = () => { setApp({ agentOpen: true }); setTimeout(() => window.dispatchEvent(new Event('agent:focus')), 60); };
  const groups = [TOOLS.slice(0, 3), TOOLS.slice(3, 5), TOOLS.slice(5, 9), TOOLS.slice(9)];
  return (
    <div className="toolbar" onPointerDown={(e) => e.stopPropagation()}>
      {groups.map((g, gi) => (
        <React.Fragment key={gi}>
          {gi > 0 && <span className="tbar-sep" />}
          {g.map(([id, icon, label, kbd]) => { const Ico = VI[icon]; return <button key={id} className={'tbar-btn ' + (tool === id ? 'on' : '')} onClick={() => vset({ tool: id as any })} title={`${label} (${kbd})`}><Ico /></button>; })}
        </React.Fragment>
      ))}
      <span className="tbar-sep" />
      <div className="vt-swatches" title="Default fill and stroke for new shapes">
        <label className="vt-sw checker" title="Fill"><i style={{ background: fill || 'transparent' }} className={fill ? '' : 'none'} /><input type="color" value={fill || '#ffffff'} onChange={(e) => vset({ fill: e.target.value })} /></label>
        <label className="vt-sw ring checker" title="Stroke"><i style={{ borderColor: stroke || 'transparent' }} /><input type="color" value={stroke || '#000000'} onChange={(e) => vset({ stroke: e.target.value })} /></label>
      </div>
      <span className="tbar-sep" />
      <button className="tbar-btn" title="Trace an image into vectors" onClick={traceDialog}><VI.trace /></button>
      <button className="tbar-ai" onClick={ask} title="Ask the agent to draw, trace or rig (⌘K)"><I.sparkle size={15} />Ask</button>
    </div>
  );
}

// ---------------------------------------------------------------------------------------
// inspector

const typeIcon = (n: VNode) => n.type === 'group' ? VI.group : n.type === 'boolean' ? (VI as any)[n.op] || VI.union : n.type === 'switch' ? VI.switch : n.type === 'rect' ? VI.rect : n.type === 'ellipse' ? VI.ellipse : n.type === 'star' ? VI.star : VI.path;

export function VectorInspector() {
  const doc = useV((s) => s.doc)!;
  const sel = useV((s) => s.sel);
  const nodes = sel.map((id) => nodeById(doc, id)).filter(Boolean) as VNode[];
  const one = nodes.length === 1 ? nodes[0] : null;
  return (
    <div className="side vside">
      <div className="card layers-card vlayers">
        <div className="card-h">Layers<span className="grow" />
          <button className="ib xs" title="Group (⌘G)" disabled={!sel.length} onClick={() => V.groupSelection()}><VI.group size={14} /></button>
          <button className="ib xs" title="Duplicate (⌘D)" disabled={!sel.length} onClick={() => V.duplicateSelection()}><I.duplicate size={14} /></button>
          <button className="ib xs" title="Delete" disabled={!sel.length} onClick={V.deleteSelection}><I.trash size={14} /></button>
        </div>
        <div className="layer-list"><LayerTree nodes={doc.nodes} depth={0} /></div>
      </div>
      <div className="card grow">
        <div className="card-h">{one ? one.name || one.type : nodes.length ? `${nodes.length} selected` : 'Document'}</div>
        <div className="scroll">
          {nodes.length ? <>
            <TransformSection nodes={nodes} />
            <AppearanceSection nodes={nodes} />
            {one?.type === 'boolean' && <BooleanGroupSection n={one} />}
            {one?.type === 'switch' && <SwitchSection n={one} />}
            <ArrangeSection count={nodes.length} />
          </> : <DocumentSection doc={doc} />}
          {doc.rig && <RigSection doc={doc} />}
        </div>
      </div>
    </div>
  );
}

function LayerTree({ nodes, depth }: { nodes: VNode[]; depth: number }) {
  const sel = useV((s) => s.sel), scope = useV((s) => s.scope);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [renaming, setRenaming] = useState<string | null>(null);
  const [drag, setDrag] = useState<string | null>(null);
  // top of the list is the top of the stack
  return <>{[...nodes].reverse().map((n) => {
    const Ico = typeIcon(n);
    const isOpen = open[n.id] ?? (n.id === scope);
    return (
      <React.Fragment key={n.id}>
        <div className={'layer-row vrow ' + (sel.includes(n.id) ? 'sel ' : '') + (drag === n.id ? 'drop' : '')} style={{ paddingLeft: 8 + depth * 14 }}
          draggable onDragStart={(e) => { e.dataTransfer.setData('text/x-vnode', n.id); }}
          onDragOver={(e) => { if (e.dataTransfer.types.includes('text/x-vnode')) { e.preventDefault(); setDrag(n.id); } }} onDragLeave={() => setDrag(null)}
          onDrop={(e) => { setDrag(null); const id = e.dataTransfer.getData('text/x-vnode'); if (id && id !== n.id) moveNodeAbove(id, n.id); }}
          onClick={(e) => { const s = vget(); vset({ sel: e.shiftKey || e.metaKey ? (s.sel.includes(n.id) ? s.sel.filter((x) => x !== n.id) : [...s.sel, n.id]) : [n.id], anchors: [], scope: VM.parentOf(s.doc, n.id)?.id ?? null }); }}
          onDoubleClick={() => setRenaming(n.id)}
          onContextMenu={(e) => { e.preventDefault(); vset({ sel: [n.id] }); nodeMenu(e); }}>
          {n.children ? <button className="ib xs vtw" onClick={(e) => { e.stopPropagation(); setOpen({ ...open, [n.id]: !isOpen }); }}>{isOpen ? <I.chevronDown size={11} /> : <I.chevronRight size={11} />}</button> : <span className="vtw" />}
          <span className="vicon"><Ico size={14} /></span>
          {renaming === n.id
            ? <input className="lname" autoFocus defaultValue={n.name || ''} onBlur={(e) => { const v = e.target.value; mutate((d) => { const m = nodeById(d, n.id); if (m) m.name = v || undefined; }); setRenaming(null); }} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') setRenaming(null); e.stopPropagation(); }} />
            : <span className="lname" style={{ opacity: n.visible === false ? 0.45 : 1 }}>{n.name || n.type}{n.bone ? <span className="vtag">◆ {n.bone}</span> : n.skin ? <span className="vtag">skin</span> : null}</span>}
          <button className="ib xs" onClick={(e) => { e.stopPropagation(); mutate((d) => { const m = nodeById(d, n.id); if (m) m.locked = !m.locked || undefined; }); }} style={{ opacity: n.locked ? 1 : 0.35 }}>{n.locked ? <I.lock size={13} /> : <I.unlock size={13} />}</button>
          <button className="ib xs" onClick={(e) => { e.stopPropagation(); mutate((d) => { const m = nodeById(d, n.id); if (m) m.visible = m.visible === false; }); }}>{n.visible !== false ? <I.eye size={13} /> : <I.eyeOff size={13} />}</button>
        </div>
        {n.children && isOpen && <LayerTree nodes={n.children} depth={depth + 1} />}
      </React.Fragment>
    );
  })}</>;
}

function moveNodeAbove(id: string, targetId: string) {
  const d0 = vget().doc!;
  if (VM.nodePath(d0, targetId)?.some((n: VNode) => n.id === id)) return; // not into itself
  mutate((d) => {
    const from = VM.containerOf(d, id); const [n] = from.list.splice(from.index, 1);
    const P0 = from.parent ? VM.worldMatrix(d, from.parent.id) : [1, 0, 0, 1, 0, 0];
    const to = VM.containerOf(d, targetId);
    const P1 = to.parent ? VM.worldMatrix(d, to.parent.id) : [1, 0, 0, 1, 0, 0];
    const t = G.decompose(G.mul(G.mul(G.invert(P1), P0), VM.localMatrix(n)));
    n.transform = t;
    to.list.splice(to.index + 1, 0, n);
  });
}

function nodeMenu(e: React.MouseEvent) {
  openMenu(e, [
    { label: 'Duplicate', sc: '⌘D', onClick: () => V.duplicateSelection() },
    { label: 'Group', sc: '⌘G', onClick: () => V.groupSelection() },
    { label: 'Ungroup', sc: '⇧⌘G', onClick: V.ungroupSelection },
    { label: 'Convert to path', onClick: V.convertToPath },
    { sep: true },
    { label: 'Bring to front', sc: '⇧⌘]', onClick: () => V.arrange('front') },
    { label: 'Send to back', sc: '⇧⌘[', onClick: () => V.arrange('back') },
    { sep: true },
    { label: 'Delete', danger: true, onClick: V.deleteSelection },
  ]);
}

function TransformSection({ nodes }: { nodes: VNode[] }) {
  const doc = useV((s) => s.doc)!;
  const b = V.selectionBounds(doc);
  if (!b) return null;
  const one = nodes.length === 1 ? nodes[0] : null;
  const rot = one?.transform?.rotation ?? 0;
  const T = (M: number[]) => mutate((d) => { for (const n of V.selectedNodes(d)) V.transformNode(d, n, M); });
  const R = (v: number) => Math.round(v * 10) / 10;
  return (
    <div className="section">
      <div className="section-t">Transform<span className="grow" />
        <button className="ib xs" title="Flip horizontally" onClick={() => V.flip('h')}><I.flipH size={14} /></button>
        <button className="ib xs" title="Flip vertically" onClick={() => V.flip('v')}><I.flipV size={14} /></button>
      </div>
      <div className="row"><label>Position</label>
        <NumField k="X" value={R(b.x)} onCommit={(x) => T(G.translate(x - b.x, 0))} />
        <NumField k="Y" value={R(b.y)} onCommit={(y) => T(G.translate(0, y - b.y))} />
      </div>
      <div className="row"><label>Size</label>
        <NumField k="W" value={R(b.w)} min={0.1} onCommit={(w) => T(G.mul(G.mul(G.translate(b.x, b.y), G.scale(w / (b.w || 1), 1)), G.translate(-b.x, -b.y)))} />
        <NumField k="H" value={R(b.h)} min={0.1} onCommit={(h) => T(G.mul(G.mul(G.translate(b.x, b.y), G.scale(1, h / (b.h || 1))), G.translate(-b.x, -b.y)))} />
      </div>
      <div className="row"><label>Rotate</label>
        <NumField k="°" value={R(rot)} onCommit={(r) => { const cx = b.x + b.w / 2, cy = b.y + b.h / 2; T(G.mul(G.mul(G.translate(cx, cy), G.rotate(r - rot)), G.translate(-cx, -cy))); }} />
        {one?.type === 'rect' && <NumField k="R" value={one.rx || 0} min={0} onCommit={(rx) => V.setOnSelection((n) => { if (n.type === 'rect') n.rx = rx; })} />}
        {one?.type === 'star' && <NumField k="Pts" value={one.points || 5} min={3} max={64} onCommit={(p) => V.setOnSelection((n) => { if (n.type === 'star') n.points = Math.round(p); })} />}
      </div>
      {one?.type === 'star' && <div className="row"><label>Inner</label><NumField k="r" value={R(one.r2 ?? 0)} min={0} onCommit={(r2) => V.setOnSelection((n) => { n.r2 = r2; })} /><NumField k="R" value={R(one.r1 ?? 0)} min={0} onCommit={(r1) => V.setOnSelection((n) => { n.r1 = r1; })} /></div>}
    </div>
  );
}

const solidOf = (p: Paint | null | undefined) => (p?.type === 'solid' ? p.color! : p?.stops?.[0]?.[1]) || '#000000';
const hex6 = (c: string) => { const m = /^#([0-9a-f]{3,8})$/i.exec(c.trim()); if (!m) return '#000000'; let h = m[1]; if (h.length <= 4) h = h.split('').map((x) => x + x).join(''); return '#' + h.slice(0, 6); };

function PaintEditor({ paint, onChange, node, allowNone = true }: { paint: Paint | null | undefined; onChange: (p: Paint | null, record?: boolean) => void; node: VNode; allowNone?: boolean }) {
  const kind = paint ? paint.type : 'none';
  const stops = paint?.stops || [[0, solidOf(paint)], [1, '#ffffff']];
  const setKind = (k: string) => {
    if (k === 'none') return onChange(null);
    if (k === 'solid') return onChange({ type: 'solid', color: solidOf(paint) });
    onChange(V.gradientFor(node, k as any, stops as any, paint?.type === 'linear' ? V.gradientAngle(paint) : 90));
  };
  return <>
    <div className="row"><div className="seg vseg">
      {(allowNone ? ['none', 'solid', 'linear', 'radial'] : ['solid', 'linear', 'radial']).map((k) => <button key={k} className={kind === k ? 'on' : ''} onClick={() => setKind(k)}>{k === 'none' ? 'None' : k === 'solid' ? 'Solid' : k === 'linear' ? 'Linear' : 'Radial'}</button>)}
    </div></div>
    {paint?.type === 'solid' && <ColorRow color={paint.color!} onChange={(c, rec) => onChange({ type: 'solid', color: c }, rec)} />}
    {paint && paint.type !== 'solid' && <>
      {stops.map(([o, c], i) => (
        <div className="row" key={i}>
          <label>Stop {i + 1}</label>
          <ColorSwatch color={c} onChange={(nc, rec) => onChange({ ...paint, stops: stops.map((s, j) => (j === i ? [s[0], nc] : s)) as any }, rec)} />
          <NumField k="%" value={Math.round(o * 100)} min={0} max={100} onCommit={(v) => onChange({ ...paint, stops: stops.map((s, j) => (j === i ? [v / 100, s[1]] : s)) as any })} />
          {stops.length > 2 && <button className="ib xs" onClick={() => onChange({ ...paint, stops: stops.filter((_, j) => j !== i) as any })}><I.minus size={12} /></button>}
        </div>
      ))}
      <div className="row">
        {paint.type === 'linear' && <><label>Angle</label><NumField k="°" value={V.gradientAngle(paint)} onCommit={(a) => onChange(V.gradientFor(node, 'linear', stops as any, a))} /></>}
        <button className="btn ghost" onClick={() => onChange({ ...paint, stops: [...stops, [1, stops[stops.length - 1][1]]].sort((a: any, b: any) => a[0] - b[0]) as any })}><I.plus size={12} />Stop</button>
      </div>
    </>}
  </>;
}

function ColorSwatch({ color, onChange }: { color: string; onChange: (c: string, record?: boolean) => void }) {
  const first = useRef(true);
  return <label className="vswatch checker"><i style={{ background: color }} /><input type="color" value={hex6(color)} onFocus={() => { first.current = true; }} onChange={(e) => { onChange(e.target.value, first.current); first.current = false; }} /></label>;
}
function ColorRow({ color, onChange }: { color: string; onChange: (c: string, record?: boolean) => void }) {
  const [v, setV] = useState(color);
  useEffect(() => setV(color), [color]);
  return <div className="row"><label>Color</label><ColorSwatch color={color} onChange={onChange} />
    <div className="field"><input value={v} onChange={(e) => setV(e.target.value)} onBlur={() => /^#?[0-9a-f]{3,8}$/i.test(v.trim()) ? onChange(v.trim().startsWith('#') ? v.trim() : '#' + v.trim()) : setV(color)} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); e.stopPropagation(); }} /></div>
  </div>;
}

function AppearanceSection({ nodes }: { nodes: VNode[] }) {
  const n = nodes[0];
  const container = n.children && n.type !== 'boolean';
  const adoptBooleanPaint = (m: VNode) => { if (m.type === 'boolean' && m.fill === undefined && m.stroke === undefined) { const c = (m.children || []).find((k) => k.fill !== undefined || k.stroke); if (c) { m.fill = c.fill === undefined ? null : JSON.parse(JSON.stringify(c.fill)); m.stroke = c.stroke ? JSON.parse(JSON.stringify(c.stroke)) : null; } } };
  const setFill = (p: Paint | null, record = true) => V.setOnSelection((m) => { adoptBooleanPaint(m); m.fill = p && p.type !== 'solid' && m !== n ? V.gradientFor(m, p.type as any, p.stops as any, V.gradientAngle(p)) : p ? JSON.parse(JSON.stringify(p)) : null; }, record);
  const setStroke = (p: Paint | null, record = true) => V.setOnSelection((m) => { adoptBooleanPaint(m); m.stroke = p ? { width: m.stroke?.width ?? 2, cap: 'round', join: 'round', ...(m.stroke || {}), paint: JSON.parse(JSON.stringify(p)) } : null; }, record);
  const st = n.type === 'boolean' && n.stroke === undefined ? (n.children || []).find((c) => c.fill !== undefined || c.stroke)?.stroke : n.stroke;
  return <>
    <div className="section">
      <div className="section-t">Layer</div>
      <div className="row"><label>Opacity</label>
        <input type="range" className="slider" min={0} max={100} value={Math.round((n.opacity ?? 1) * 100)} onPointerDown={() => V.setOnSelection(() => {})} onChange={(e) => V.setOnSelection((m) => { m.opacity = +e.target.value / 100; }, false)} />
        <span className="mono" style={{ width: 34, textAlign: 'right' }}>{Math.round((n.opacity ?? 1) * 100)}%</span>
      </div>
      <div className="row"><label>Blend</label><div className="field"><select value={n.blend || 'normal'} onChange={(e) => V.setOnSelection((m) => { m.blend = e.target.value === 'normal' ? undefined : e.target.value; })}>
        {['normal', 'multiply', 'screen', 'overlay', 'darken', 'lighten', 'color-dodge', 'color-burn', 'soft-light', 'hard-light', 'difference', 'hue', 'color'].map((b) => <option key={b}>{b}</option>)}</select></div></div>
    </div>
    {!container && <>
      <div className="section"><div className="section-t">Fill{n.type === 'path' && <><span className="grow" /><div className="seg vseg sm"><button className={n.fillRule !== 'evenodd' ? 'on' : ''} onClick={() => V.setOnSelection((m) => { delete m.fillRule; })} title="Non-zero winding">Nonzero</button><button className={n.fillRule === 'evenodd' ? 'on' : ''} onClick={() => V.setOnSelection((m) => { m.fillRule = 'evenodd'; })} title="Even-odd: overlaps cut holes">Even-odd</button></div></>}</div>
        <PaintEditor paint={effectiveFill(n)} node={n} onChange={setFill} />
      </div>
      <div className="section"><div className="section-t">Stroke</div>
        <PaintEditor paint={st?.paint} node={n} onChange={setStroke} />
        {st && <>
          <div className="row"><label>Width</label><NumField value={st.width} min={0} onCommit={(w) => V.setOnSelection((m) => { if (m.stroke) m.stroke.width = w; })} />
            <div className="field"><select value={st.dash?.length ? 'dash' : 'solid'} onChange={(e) => V.setOnSelection((m) => { if (!m.stroke) return; if (e.target.value === 'dash') m.stroke.dash = [m.stroke.width * 3, m.stroke.width * 2]; else delete m.stroke.dash; })}><option value="solid">Solid</option><option value="dash">Dashed</option></select></div>
          </div>
          <div className="row"><label>Caps</label><div className="seg vseg sm">{['butt', 'round', 'square'].map((c) => <button key={c} className={(st.cap || 'round') === c ? 'on' : ''} onClick={() => V.setOnSelection((m) => { if (m.stroke) m.stroke.cap = c; })}>{c}</button>)}</div></div>
          <div className="row"><label>Joins</label><div className="seg vseg sm">{['miter', 'round', 'bevel'].map((c) => <button key={c} className={(st.join || 'round') === c ? 'on' : ''} onClick={() => V.setOnSelection((m) => { if (m.stroke) m.stroke.join = c; })}>{c}</button>)}</div></div>
        </>}
      </div>
    </>}
  </>;
}

/** What a node is painted with (a live boolean without its own paint shows its first child's). */
function effectiveFill(n: VNode): Paint | null {
  if (n.type === 'boolean' && n.fill === undefined && n.stroke === undefined) { const c = (n.children || []).find((k) => k.fill !== undefined || k.stroke); if (c) return effectiveFill(c); }
  return n.fill === undefined && !n.stroke ? { type: 'solid', color: '#000000' } : n.fill ?? null;
}

const OPNAME = (op: string) => op[0].toUpperCase() + op.slice(1);
function BooleanGroupSection({ n }: { n: VNode }) {
  return <div className="section"><div className="section-t">Boolean group</div>
    <div className="row"><div className="seg vseg">{['union', 'subtract', 'intersect', 'exclude'].map((op) => { const Ico = (VI as any)[op]; return <button key={op} className={n.op === op ? 'on' : ''} title={op} onClick={() => V.setOnSelection((m) => { if (!m.name || m.name === OPNAME(m.op)) m.name = OPNAME(op); m.op = op; })}><Ico size={15} /></button>; })}</div></div>
    <p className="faint vnote">Live: move or edit the shapes inside (double-click to enter) and the result updates. Flatten turns it into one path.</p>
    <div className="row"><button className="btn" onClick={V.convertToPath}>Flatten to path</button><button className="btn ghost" onClick={V.ungroupSelection}>Release</button></div>
  </div>;
}

function SwitchSection({ n }: { n: VNode }) {
  return <div className="section"><div className="section-t">Drawing swap</div>
    <p className="faint vnote">Shows one child at a time (mouth shapes, eye states, hand poses). Animate it with the channel switch:{n.id}.active.</p>
    <div className="row"><div className="field"><select value={n.active ?? ''} onChange={(e) => V.setOnSelection((m) => { m.active = e.target.value; })}>
      {(n.children || []).map((c) => <option key={c.id} value={c.name || c.id}>{c.name || c.id}</option>)}</select></div></div>
  </div>;
}

function ArrangeSection({ count }: { count: number }) {
  return <div className="section"><div className="section-t">Combine and arrange</div>
    <div className="row vbool">
      {(['union', 'subtract', 'intersect', 'exclude'] as const).map((op) => { const Ico = VI[op]; return (
        <button key={op} className="ib" disabled={count < 2} title={`${op[0].toUpperCase() + op.slice(1)} (click: one path; ⌥-click: live boolean group)`} onClick={(e) => (e.altKey ? V.groupSelection('boolean', op) : V.applyBoolean(op))}><Ico size={17} /></button>
      ); })}
      <button className="ib" disabled={count < 2} title="Live boolean group (union), editable later" onClick={() => V.groupSelection('boolean', 'union')}><VI.group size={17} /></button>
    </div>
    <div className="row vbool">
      <button className="ib" title="Align left" onClick={() => V.align('left')}><VI.alignL size={16} /></button>
      <button className="ib" title="Align centre" onClick={() => V.align('hcenter')}><VI.alignC size={16} /></button>
      <button className="ib" title="Align right" onClick={() => V.align('right')}><VI.alignR size={16} /></button>
      <button className="ib" title="Align top" onClick={() => V.align('top')}><VI.alignT size={16} /></button>
      <button className="ib" title="Align middle" onClick={() => V.align('vcenter')}><VI.alignM size={16} /></button>
      <button className="ib" title="Align bottom" onClick={() => V.align('bottom')}><VI.alignB size={16} /></button>
    </div>
    <p className="faint vnote">{count > 1 ? 'Aligns to the selection.' : 'Aligns to the canvas.'}</p>
    <div className="row">
      <button className="btn" onClick={() => V.arrange('front')} title="⇧⌘]">To front</button>
      <button className="btn" onClick={() => V.arrange('back')} title="⇧⌘[">To back</button>
      <button className="btn ghost" onClick={V.convertToPath} title="Turn shapes into editable paths">To path</button>
    </div>
  </div>;
}

function DocumentSection({ doc }: { doc: VDoc }) {
  const fill = useV((s) => s.fill), stroke = useV((s) => s.stroke), strokeWidth = useV((s) => s.strokeWidth);
  return <>
    <div className="section"><div className="section-t">Canvas</div>
      <div className="row"><label>Size</label>
        <NumField k="W" value={doc.width} min={1} onCommit={(w) => V.setDocProps({ width: w })} />
        <NumField k="H" value={doc.height} min={1} onCommit={(h) => V.setDocProps({ height: h })} />
      </div>
      <div className="row"><label>Background</label><Toggle on={!!doc.background} onChange={(v) => V.setDocProps({ background: v ? '#ffffff' : null })} />
        {doc.background && <ColorSwatch color={doc.background} onChange={(c) => V.setDocProps({ background: c })} />}</div>
      <div className="row"><label>Frame rate</label><NumField k="fps" value={doc.fps} min={1} max={120} onCommit={(fps) => V.setDocProps({ fps })} /></div>
    </div>
    <div className="section"><div className="section-t">New shapes</div>
      <div className="row"><label>Fill</label><Toggle on={!!fill} onChange={(v) => vset({ fill: v ? '#4a7cf7' : null })} />{fill && <ColorSwatch color={fill} onChange={(c) => vset({ fill: c })} />}</div>
      <div className="row"><label>Stroke</label><Toggle on={!!stroke} onChange={(v) => vset({ stroke: v ? '#1d1d2b' : null })} />{stroke && <><ColorSwatch color={stroke} onChange={(c) => vset({ stroke: c })} /><NumField k="W" value={strokeWidth} min={0} onCommit={(w) => vset({ strokeWidth: w })} /></>}</div>
    </div>
    <div className="section"><div className="section-t">File</div>
      <div className="row" style={{ flexWrap: 'wrap' }}>
        <button className="btn" onClick={importSVGPick}><I.import size={14} />Import SVG</button>
        <button className="btn" onClick={traceDialog}><VI.trace size={14} />Trace image</button>
        <button className="btn" onClick={() => exportVectorDialog()}><I.export size={14} />Export</button>
      </div>
      <p className="faint vnote">Double-click a shape to edit its nodes, a group to work inside it. ⌥-click a boolean button for a live boolean group.</p>
    </div>
  </>;
}

// ---------------------------------------------------------------------------------------
// rig: clips, parameters, bones

function RigSection({ doc }: { doc: VDoc }) {
  const params = useV((s) => s.params), clip = useV((s) => s.clip), showBones = useV((s) => s.showBones);
  const rig = doc.rig;
  const [report, setReport] = useState<any>(null);
  useEffect(() => setReport(null), [clip, doc]);
  return <div className="section"><div className="section-t">Rig<span className="grow" /><span className="faint">{rig.bones.length} bones · {(doc.clips || []).length} clips</span></div>
    <div className="row"><label style={{ flex: 1, width: 'auto' }}>Show bones</label><Toggle on={showBones} onChange={(v) => vset({ showBones: v })} /></div>
    {!clip && (rig.params || []).map((p: any) => (
      <div className="row" key={p.id}><label title={p.id}>{p.name || p.id}</label>
        <input type="range" className="slider" min={p.min ?? -1} max={p.max ?? 1} step={0.01} value={params[p.id] ?? p.default ?? 0} onChange={(e) => vset((s) => ({ params: { ...s.params, [p.id]: +e.target.value } }))} />
        <span className="mono" style={{ width: 34, textAlign: 'right' }}>{(params[p.id] ?? p.default ?? 0).toFixed(2)}</span>
      </div>
    ))}
    {!clip && Object.keys(params).length > 0 && <div className="row"><button className="btn ghost" onClick={() => vset({ params: {} })}>Reset pose</button></div>}
    {clip && <div className="row"><button className="btn" onClick={() => { try { setReport(AN.analyzeClip(doc, clip)); } catch (e) { vtoast((e as Error).message); } }}>Analyze “{clip}”</button></div>}
    {report && <div className="vreport">
      <div className="mono">{report.timing.drawingsPerSecond} drawings/s · held {Math.round(report.timing.heldFrames * 100)}%{report.loop ? ` · loop seam ${report.loop.poseJumpDeg}°` : ''}</div>
      {report.warnings.filter((w: any) => w.level !== 'info').length === 0 && <div className="ok">No warnings.</div>}
      {report.warnings.filter((w: any) => w.code !== 'unbound').slice(0, 8).map((w: any, i: number) => <div key={i} className={'w ' + w.level}>{w.message}</div>)}
    </div>}
  </div>;
}

/** Floating playback bar for rigged drawings. */
export function RigBar() {
  const doc = useV((s) => s.doc)!;
  const clip = useV((s) => s.clip), frame = useV((s) => s.frame), playing = useV((s) => s.playing);
  const clips = doc.clips || [];
  const c = clips.find((x: any) => x.id === clip);
  const len = c ? Math.max(1, Math.round(c.length)) : 0;
  useEffect(() => {
    if (!playing || !c) return;
    let raf = 0, last = performance.now(), acc = 0;
    const tick = (now: number) => {
      acc += (now - last) / 1000; last = now;
      const step = 1 / (doc.fps || 24);
      if (acc >= step) {
        const n = Math.floor(acc / step); acc -= n * step;
        vset((s) => { let f = s.frame + n; if (f >= len) f = c.loop === false ? len - 1 : f % len; return { frame: f, playing: c.loop === false && f >= len - 1 ? false : s.playing }; });
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, clip, len, doc.fps]);
  if (!doc.rig) return null;
  return (
    <div className="rigbar" onPointerDown={(e) => e.stopPropagation()}>
      <VI.bone size={16} />
      <div className="field" style={{ flex: 'none', width: 150 }}><select value={clip || ''} onChange={(e) => vset({ clip: e.target.value || null, frame: 0, playing: !!e.target.value })}>
        <option value="">Rest pose (edit)</option>
        {clips.map((x: any) => <option key={x.id} value={x.id}>{x.name || x.id}{x.style ? ` · ${x.style}` : ''}</option>)}
      </select></div>
      <button className="ib" disabled={!c} onClick={() => vset({ frame: Math.max(0, frame - 1), playing: false })} title="Previous frame"><I.stepBack size={15} /></button>
      <button className="ib" disabled={!c} onClick={() => vset({ playing: !playing })} title="Play / pause">{playing ? <I.pauseFill size={15} /> : <I.playFill size={15} />}</button>
      <button className="ib" disabled={!c} onClick={() => vset({ frame: Math.min(len - 1, frame + 1), playing: false })} title="Next frame"><I.stepFwd size={15} /></button>
      <input type="range" className="slider" disabled={!c} min={0} max={Math.max(0, len - 1)} value={frame} onChange={(e) => vset({ frame: +e.target.value, playing: false })} style={{ width: 220 }} />
      <span className="mono rb-f">{c ? `${frame + 1}/${len}` : '—'}</span>
    </div>
  );
}

// ---------------------------------------------------------------------------------------
// dialogs

function pickFile(accept: string): Promise<File | null> {
  return new Promise((res) => { const i = document.createElement('input'); i.type = 'file'; i.accept = accept; i.onchange = () => res(i.files?.[0] || null); i.click(); });
}
export async function importSVGPick() { const f = await pickFile('.svg,image/svg+xml'); if (f) V.importSVGFile(f); }

export function traceDialog() {
  showDialog((close) => <TraceDialog close={close} />);
}
function TraceDialog({ close }: { close: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [colors, setColors] = useState(8), [detail, setDetail] = useState(5), [drop, setDrop] = useState(true);
  const [busy, setBusy] = useState(false);
  const url = file ? URL.createObjectURL(file) : null;
  return <div>
    <h2>Trace image into vectors</h2>
    <p className="muted">Turns a picture into layered, editable shapes: each colour becomes one smooth path, stacked largest first.</p>
    <div className="row"><button className="btn" onClick={async () => setFile(await pickFile('image/*'))}><I.image size={14} />{file ? file.name : 'Choose image…'}</button></div>
    {url && <img src={url} style={{ maxWidth: '100%', maxHeight: 180, borderRadius: 6, marginBottom: 10 }} />}
    <div className="row"><label>Colours</label><input type="range" className="slider" min={2} max={24} value={colors} onChange={(e) => setColors(+e.target.value)} /><span className="mono">{colors}</span></div>
    <div className="row"><label>Detail</label><input type="range" className="slider" min={1} max={10} value={detail} onChange={(e) => setDetail(+e.target.value)} /><span className="mono">{detail}</span></div>
    <div className="row"><label style={{ flex: 1, width: 'auto' }}>Drop the background colour</label><Toggle on={drop} onChange={setDrop} /></div>
    <div className="actions"><button className="btn ghost" onClick={close}>Cancel</button>
      <button className="btn primary" disabled={!file || busy} onClick={async () => { setBusy(true); try { await V.traceFile(file!, { colors, detail, dropBackground: drop }); close(); } catch (e) { vtoast('Trace failed: ' + (e as Error).message); setBusy(false); } }}>{busy ? 'Tracing…' : 'Trace'}</button></div>
  </div>;
}

export function exportVectorDialog() {
  showDialog((close) => <ExportDialog close={close} />);
}
function ExportDialog({ close }: { close: () => void }) {
  const doc = useV((s) => s.doc)!, path = useV((s) => s.path);
  const [scale, setScale] = useState(1);
  const base = (path || 'drawing').split('/').pop()!.replace(/\.vector\.json$/, '');
  return <div>
    <h2>Export drawing</h2>
    <div className="row"><label>PNG scale</label><div className="seg">{[0.5, 1, 2, 4].map((s) => <button key={s} className={scale === s ? 'on' : ''} onClick={() => setScale(s)}>{s}×</button>)}</div><span className="faint">{Math.round(doc.width * scale)}×{Math.round(doc.height * scale)}</span></div>
    <p className="faint">Animated exports (MP4, GIF, sheets) come from the rig CLI: <span className="mono">node bin/rig.mjs render {base}.vector.json out.mp4 --clip walk</span></p>
    <div className="actions">
      <button className="btn" onClick={() => { V.download(base + '.svg', V.exportSVGText(doc), 'image/svg+xml'); close(); }}>Download SVG</button>
      <button className="btn" onClick={async () => { await V.saveSVGToProject(); close(); }}>Save SVG to project</button>
      <button className="btn primary" onClick={async () => { V.download(base + '.png', await V.rasterize(doc, scale)); close(); }}>Download PNG</button>
    </div>
  </div>;
}
