import React from 'react';
import { useStore, set, get, toggleBottom, fitZoom } from '../store';
import { I } from './Icons';
import Timeline from './Timeline';
import AssetDrawer from './AssetBrowser';
import * as A from '../actions';
import { stepZoom } from './SpriteCanvas';

/**
 * One docked panel under the canvas. Its tab strip is always visible: click a tab to open the
 * panel on it, click the open tab (or the chevron) to close it. Document facts and zoom live on
 * the right of the same strip, so there is no separate status bar.
 */
export default function BottomPanel() {
  const open = useStore((s) => s.bottomOpen), tab = useStore((s) => s.bottomTab), full = useStore((s) => s.assetsFull);
  const view = useStore((s) => s.view);
  const doc = useStore((s) => s.doc), scene = useStore((s) => s.scene);
  const frame = useStore((s) => s.frame), playing = useStore((s) => s.playing);
  const zoom = useStore((s) => s.zoom);
  const saveState = useStore((s) => (s.view === 'sprite' ? s.saveState : s.sceneSaveState));
  const tree = useStore((s) => s.tree);
  const hasTimeline = view === 'sprite' && !!doc;
  const cur = hasTimeline ? tab : 'assets';
  const count = countAssets(tree);
  const facts = view === 'sprite' && doc ? `${doc.width}×${doc.height} px · ${doc.layers.length} layer${doc.layers.length > 1 ? 's' : ''}`
    : view === 'scene' && scene ? `${scene.viewport.width}×${scene.viewport.height} · ${scene.objects.length} objects` : '';

  const tabBtn = (id: 'timeline' | 'assets', label: string, icon: React.ReactNode, extra?: React.ReactNode, kbd?: string) => (
    <button className={open && cur === id ? 'on' : ''} onClick={() => toggleBottom(id)} title={`${label}${kbd ? ` (${kbd})` : ''}`}>
      {icon}{label}{extra}
    </button>
  );

  return (
    <div className={'bottom ' + (open ? 'open' : '')}>
      <div className="bottom-strip">
        <div className="tabs">
          {hasTimeline && tabBtn('timeline', 'Timeline', <I.timeline size={13} />, doc && doc.frames.length > 1 ? <span className="tcount">{doc.frames.length}</span> : null, '⌘B')}
          {tabBtn('assets', 'Assets', <I.assets size={13} />, <span className="tcount">{count}</span>, '⌘1')}
        </div>
        {hasTimeline && !(open && cur === 'timeline') && doc && (
          <div className="mini-transport">
            <button className="icon-btn sm" onClick={A.togglePlay} title="Play (Enter)">{playing ? <I.pauseFill size={11} /> : <I.playFill size={11} />}</button>
            <span className="faint">Frame {frame + 1} / {doc.frames.length}</span>
          </div>
        )}
        <span className="spacer" />
        <span className="faint facts">{facts}</span>
        {view === 'sprite' && doc && (
          <div className="zoom">
            <button className="icon-btn sm" onClick={() => set({ zoom: stepZoom(get().zoom, -1) })} title="Zoom out (−)"><I.minus size={12} /></button>
            <button className="zoom-v" onClick={fitZoom} title="Fit (0)">{Math.round(zoom * 100)}%</button>
            <button className="icon-btn sm" onClick={() => set({ zoom: stepZoom(get().zoom, 1) })} title="Zoom in (+)"><I.plus size={12} /></button>
          </div>
        )}
        <span className={'save-state ' + saveState}>{saveState === 'saved' ? 'Saved' : saveState === 'saving' ? 'Saving…' : saveState === 'error' ? 'Save failed' : 'Edited'}</span>
        <button className="icon-btn sm" onClick={() => (open ? set({ bottomOpen: false, assetsFull: false }) : toggleBottom(cur, true))} title={open ? 'Close panel' : 'Open panel'}>
          {open ? <I.chevronDown size={14} /> : <I.chevronUp size={14} />}
        </button>
      </div>
      {(open || full) && (
        <div className={'bottom-body ' + cur}>
          {cur === 'timeline' && hasTimeline ? <Timeline /> : <AssetDrawer />}
        </div>
      )}
    </div>
  );
}

function countAssets(nodes: any[]): number {
  let n = 0;
  for (const x of nodes) { if (x.type === 'file' && (x.kind === 'sprite' || x.kind === 'scene' || x.kind === 'vector' || x.kind === 'image')) n++; if (x.children) n += countAssets(x.children); }
  return n;
}
