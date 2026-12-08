// The Image tab: generated sheets, references and other pictures in the project, shown on the
// canvas. From here a sheet becomes a sprite (slice, align, pixelate), gets animated in the chat,
// or goes to the agent as a reference.
import React, { useMemo, useState } from 'react';
import { useStore, openImage, flatten } from '../store';
import { api } from '../lib/api';
import { I } from './Icons';
import { addRef } from '../agentStore';
import { sheetImportDialog, generateInChat } from './Generate';

const IMG = /\.(png|jpe?g|webp|gif|bmp)$/i;

/** Project pictures, AI generations first, newest first. */
function useImages() {
  const tree = useStore((s) => s.tree);
  return useMemo(() => flatten(tree)
    .filter((n) => IMG.test(n.path) && !n.path.startsWith('.studio/'))
    .sort((a, b) => Number(b.path.startsWith('generated/')) - Number(a.path.startsWith('generated/')) || (b.mtime || 0) - (a.mtime || 0)), [tree]);
}

export function ImageView() {
  const path = useStore((s) => s.imagePath);
  const v = useStore((s) => (path ? s.fsVersion[path] || 0 : 0));
  const images = useImages();
  const [actual, setActual] = useState(false);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const exists = !!path && images.some((n) => n.path === path);

  return (
    <div className="imgview">
      <div className="imgview-stage">
        {exists ? (
          <img key={path + v} src={api.fileUrl(path!, v)} alt={path!} className={actual ? 'actual' : 'fit'}
            onLoad={(e) => setSize({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
            onClick={() => setActual(!actual)} title={actual ? 'Click to fit' : 'Click for actual size'} />
        ) : (
          <div className="empty"><div>
            <I.image size={36} />
            <h2>{images.length ? 'Pick a picture' : 'No pictures yet'}</h2>
            <p className="muted" style={{ marginBottom: 16 }}>Generated sprite sheets land here. Ask in the chat with <b>Image</b> mode on, or drop a PNG into the project.</p>
            <button className="btn primary" onClick={() => generateInChat('', 'sheet')}><I.sparkle size={14} />Generate a sprite sheet</button>
          </div></div>
        )}
        {exists && (
          <div className="imgview-bar">
            <span className="imgview-name" title={path!}>{path!.split('/').pop()}{size ? <span className="faint"> · {size.w}×{size.h}</span> : null}</span>
            <span className="agent-divider" />
            <button className="btn primary" onClick={() => sheetImportDialog(path!, 'image')} title="Slice the sheet into frames, line them up, pixelate and save a sprite"><I.wand size={14} />Make sprite</button>
            <button className="btn" onClick={() => { addRef(path!); generateInChat(`Animate ${path} as a sprite: `, 'animate'); }} title="Animate it with a video model, in the chat"><I.sparkle size={14} />Animate</button>
            <button className="btn" onClick={() => addRef(path!, true)} title="Point the agent at this picture"><I.sparkle size={14} />Use in chat</button>
          </div>
        )}
      </div>
      <div className="imgview-list" aria-label="Pictures in this project">
        {images.map((n) => (
          <button key={n.path} className={'imgview-thumb ' + (n.path === path ? 'sel' : '')} onClick={() => openImage(n.path)} title={n.path}>
            <img src={api.fileUrl(n.path, n.mtime || 0)} alt="" loading="lazy" />
            {n.path.startsWith('generated/') && <i className="gen-dot" title="AI generation" />}
          </button>
        ))}
      </div>
    </div>
  );
}
