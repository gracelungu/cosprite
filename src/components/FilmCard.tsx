import React from 'react';
import { api } from '../lib/api';
import { I } from './Icons';

/** Small corner player for the sample's source clip: paused until played, dismissable. */
export default function FilmCard({ path, onClose }: { path: string; onClose: () => void }) {
  return (
    <div className="film-card" onPointerDown={(e) => e.stopPropagation()}>
      <div className="film-card-h">
        <div>
          <b>Sample output</b>
          <span>The clip this demo project was cut from. Every sprite, effect and sound here comes from it.</span>
        </div>
        <button className="icon-btn" onClick={onClose} title="Dismiss"><I.close size={14} /></button>
      </div>
      <video src={api.fileUrl(path, 0) + '#t=0.1'} controls playsInline preload="auto" />
    </div>
  );
}
