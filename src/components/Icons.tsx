import React from 'react';

type P = { size?: number; className?: string; style?: React.CSSProperties };
const mk = (paths: React.ReactNode, fill = false) => ({ size = 20, className, style }: P) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill={fill ? 'currentColor' : 'none'} stroke={fill ? 'none' : 'currentColor'} strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" className={className} style={style} aria-hidden>
    {paths}
  </svg>
);

/** The cosprite mark: a four-point sparkle built from square pixels, with a small sparkle beside it. */
export function Logo({ size = 18, accent = '#7fb2ff' }: { size?: number; accent?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" shapeRendering="crispEdges" aria-hidden>
      <g fill="currentColor"><rect x="6" y="2" width="1" height="11" /><rect x="1" y="7" width="11" height="1" /><rect x="5" y="4" width="3" height="7" /><rect x="3" y="6" width="7" height="3" /><rect x="4" y="5" width="5" height="5" /></g>
      <g fill={accent}><rect x="12" y="2" width="1" height="3" /><rect x="11" y="3" width="3" height="1" /></g>
    </svg>
  );
}

export const I = {
  back: mk(<><circle cx="12" cy="12" r="9" /><path d="M13 8.5 9.5 12l3.5 3.5M9.8 12H16" /></>),
  chevronDown: mk(<path d="m7 10 5 5 5-5" />),
  chevronRight: mk(<path d="m10 7 5 5-5 5" />),
  chevronUp: mk(<path d="m7 14 5-5 5 5" />),
  expand: mk(<path d="M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7" />),
  shrink: mk(<path d="M20 10h-6V4M4 14h6v6M14 10l7-7M10 14l-7 7" />),
  assets: mk(<><rect x="3.5" y="3.5" width="7" height="7" rx="1" /><rect x="13.5" y="3.5" width="7" height="7" rx="1" /><rect x="3.5" y="13.5" width="7" height="7" rx="1" /><rect x="13.5" y="13.5" width="7" height="7" rx="1" /></>),
  pencil: mk(<><path d="M4 20l1-4L15.5 5.5a2.1 2.1 0 0 1 3 3L8 19l-4 1z" /><path d="M13.5 7.5l3 3" /></>),
  eraser: mk(<><path d="M8.5 19.5 3.8 14.8a1.8 1.8 0 0 1 0-2.6l8.4-8.4a1.8 1.8 0 0 1 2.6 0l5 5a1.8 1.8 0 0 1 0 2.6l-8 8.1z" /><path d="M8.5 19.5H20M7 9.5l7.5 7.5" /></>),
  fill: mk(<><path d="M5 11 12 4l7 7-6.5 6.5a2 2 0 0 1-2.9 0L5 12.9a1.3 1.3 0 0 1 0-1.9z" /><path d="M5 11h14" /><path d="M20 15.5s1.5 1.8 1.5 3a1.5 1.5 0 0 1-3 0c0-1.2 1.5-3 1.5-3z" /></>),
  line: mk(<><path d="M5 19 19 5" /><circle cx="5" cy="19" r="1.6" /><circle cx="19" cy="5" r="1.6" /></>),
  rect: mk(<rect x="4.5" y="5.5" width="15" height="13" rx="1.5" />),
  ellipse: mk(<ellipse cx="12" cy="12" rx="8" ry="6.5" />),
  picker: mk(<><path d="m14 6 4 4M16.5 3.5a2 2 0 0 1 2.8 0l1.2 1.2a2 2 0 0 1 0 2.8L18 10l-4-4z" /><path d="M14.5 8.5 6 17l-.5 2.5L8 19l8.5-8.5" /></>),
  select: mk(<><path d="M4 7V5a1 1 0 0 1 1-1h2M11 4h2M17 4h2a1 1 0 0 1 1 1v2M20 11v2M20 17v2a1 1 0 0 1-1 1h-2M13 20h-2M7 20H5a1 1 0 0 1-1-1v-2M4 13v-2" /></>),
  move: mk(<><path d="M12 3v18M3 12h18" /><path d="m9 6 3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3" /></>),
  hand: mk(<><path d="M8 13V5.5a1.5 1.5 0 0 1 3 0V11M11 10V4.5a1.5 1.5 0 0 1 3 0V11M14 10.5V6a1.5 1.5 0 0 1 3 0v7" /><path d="M17 9.5a1.5 1.5 0 0 1 3 0V14a7 7 0 0 1-7 7h-1a7 7 0 0 1-5.6-2.8L4 15.5a1.6 1.6 0 0 1 2.4-2l1.6 1.6" /></>),
  undo: mk(<><path d="M9 14 4 9l5-5" /><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" /></>),
  redo: mk(<><path d="m15 14 5-5-5-5" /><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13" /></>),
  play: mk(<><circle cx="12" cy="12" r="9" /><path d="M10 8.5v7l5.5-3.5z" /></>),
  playFill: mk(<path d="M7 4.8v14.4a1 1 0 0 0 1.5.9l11.3-7.2a1 1 0 0 0 0-1.7L8.5 3.9A1 1 0 0 0 7 4.8z" />, true),
  pauseFill: mk(<><rect x="6" y="4.5" width="4" height="15" rx="1.2" /><rect x="14" y="4.5" width="4" height="15" rx="1.2" /></>, true),
  stopFill: mk(<rect x="6" y="6" width="12" height="12" rx="2.5" />, true),
  onion: mk(<><circle cx="9" cy="12" r="6" opacity=".45" /><circle cx="15" cy="12" r="6" /></>),
  plus: mk(<path d="M12 5v14M5 12h14" />),
  plusCircle: mk(<><circle cx="12" cy="12" r="9" /><path d="M12 8v8M8 12h8" /></>),
  minus: mk(<path d="M5 12h14" />),
  trash: mk(<><path d="M4 7h16M9.5 7V4.8a.8.8 0 0 1 .8-.8h3.4a.8.8 0 0 1 .8.8V7" /><path d="M6 7l1 12.2a1.9 1.9 0 0 0 1.9 1.8h6.2a1.9 1.9 0 0 0 1.9-1.8L18 7" /><path d="M10 11v6M14 11v6" /></>),
  eye: mk(<><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" /><circle cx="12" cy="12" r="3" /></>),
  eyeOff: mk(<><path d="M3 3l18 18M10.6 6.1c.5-.1.9-.1 1.4-.1 6 0 9.5 6 9.5 6a17 17 0 0 1-2.6 3.3M6.6 6.7C4 8.5 2.5 12 2.5 12s3.5 6.5 9.5 6.5c1.6 0 3-.4 4.2-1" /><path d="M9.9 10a3 3 0 0 0 4.1 4.1" /></>),
  lock: mk(<><rect x="5" y="10.5" width="14" height="10" rx="2" /><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3" /></>),
  unlock: mk(<><rect x="5" y="10.5" width="14" height="10" rx="2" /><path d="M8 10.5V7.5a4 4 0 0 1 7.7-1.5" /></>),
  duplicate: mk(<><rect x="8" y="8" width="12" height="12" rx="2.5" /><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" /><path d="M14 11v6M11 14h6" /></>),
  folder: mk(<path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z" />),
  folderPlus: mk(<><path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z" /><path d="M12 10.5v5M9.5 13h5" /></>),
  file: mk(<><path d="M6 3.5h8l4 4V19a1.5 1.5 0 0 1-1.5 1.5h-10A1.5 1.5 0 0 1 5 19V5a1.5 1.5 0 0 1 1-1.5z" /><path d="M14 3.5V8h4" /></>),
  image: mk(<><rect x="3.5" y="4.5" width="17" height="15" rx="2.5" /><circle cx="9" cy="10" r="1.8" /><path d="m4 17 5-4.5 4 3.5 3-2.5 4 3.5" /></>),
  sprite: mk(<><rect x="4" y="4" width="16" height="16" rx="3" /><path d="M8 9h2v2H8zM14 9h2v2h-2zM8 14h8" /></>),
  scene: mk(<><rect x="3" y="5" width="18" height="14" rx="2.5" /><path d="M3 15l5-4 4 3 3-2 6 4" /><circle cx="16" cy="9" r="1.5" /></>),
  layers: mk(<><path d="m12 4 9 5-9 5-9-5z" /><path d="m3 13.5 9 5 9-5" /></>),
  sparkle: mk(<path d="M12 3.5c.6 3.9 2.6 5.9 6.5 6.5-3.9.6-5.9 2.6-6.5 6.5-.6-3.9-2.6-5.9-6.5-6.5 3.9-.6 5.9-2.6 6.5-6.5zM18.5 15.5c.3 1.6 1 2.3 2.5 2.5-1.5.2-2.2.9-2.5 2.5-.3-1.6-1-2.3-2.5-2.5 1.5-.2 2.2-.9 2.5-2.5z" />),
  terminal: mk(<><rect x="3" y="4.5" width="18" height="15" rx="2.5" /><path d="m7 9.5 3 2.5-3 2.5M12 15h5" /></>),
  chat: mk(<path d="M4.5 6.5a2 2 0 0 1 2-2h11a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H11l-4.5 3.5V16.5h0a2 2 0 0 1-2-2z" />),
  close: mk(<path d="M6 6l12 12M18 6 6 18" />),
  closeCircle: mk(<><circle cx="12" cy="12" r="9" /><path d="m9 9 6 6M15 9l-6 6" /></>),
  search: mk(<><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4 4" /></>),
  share: mk(<><rect x="5" y="4" width="14" height="16" rx="3" /><path d="M9.5 14.5 14.5 9.5M10.5 9.5h4v4" /></>),
  save: mk(<><path d="M6 3.5h8l4 4V19a1.5 1.5 0 0 1-1.5 1.5h-10A1.5 1.5 0 0 1 5 19V5a1.5 1.5 0 0 1 1-1.5z" /><circle cx="15.5" cy="16.5" r="3.5" /><path d="m14 16.5 1 1 2-2" /></>),
  newDoc: mk(<><path d="M11 4.5H6.5a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V13" /><path d="M17.5 3.5a2.1 2.1 0 0 1 3 3L13 14l-4 1 1-4z" /></>),
  flipH: mk(<><path d="M12 3v18" strokeDasharray="2 2" /><path d="M9 7 4 17h5zM15 7l5 10h-5z" /></>),
  flipV: mk(<><path d="M3 12h18" strokeDasharray="2 2" /><path d="M7 9 17 4v5zM7 15l10 5v-5z" /></>),
  rotate: mk(<><path d="M20 11a8 8 0 1 0-2.3 5.7" /><path d="M20 4v7h-7" /></>),
  magnet: mk(<><path d="M6 4h3v8a3 3 0 0 0 6 0V4h3v8a6 6 0 0 1-12 0z" /><path d="M6 8h3M15 8h3" /></>),
  front: mk(<><rect x="8" y="8" width="12" height="12" rx="2" fill="currentColor" fillOpacity=".25" /><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3" /></>),
  backward: mk(<><rect x="4" y="4" width="12" height="12" rx="2" /><path d="M8 16v3a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V9a1 1 0 0 0-1-1h-3" fill="currentColor" fillOpacity=".25" /></>),
  more: mk(<><circle cx="5.5" cy="12" r="1.3" fill="currentColor" /><circle cx="12" cy="12" r="1.3" fill="currentColor" /><circle cx="18.5" cy="12" r="1.3" fill="currentColor" /></>),
  grid: mk(<><rect x="4" y="4" width="16" height="16" rx="2" /><path d="M4 9.3h16M4 14.6h16M9.3 4v16M14.6 4v16" /></>),
  mirror: mk(<><path d="M12 3v18" /><path d="M9 7H5v10h4M15 7h4v10h-4" /></>),
  check: mk(<path d="m5 12.5 4.5 4.5L19 7.5" />),
  checkCircle: mk(<><circle cx="12" cy="12" r="9" /><path d="m8 12.5 2.8 2.8L16.5 9.5" /></>),
  arrowUp: mk(<path d="M12 19V5M6 11l6-6 6 6" />),
  sidebarLeft: mk(<><rect x="3" y="4.5" width="18" height="15" rx="2.5" /><path d="M9 4.5v15" /></>),
  sidebarRight: mk(<><rect x="3" y="4.5" width="18" height="15" rx="2.5" /><path d="M15 4.5v15" /></>),
  timeline: mk(<><rect x="3" y="4.5" width="18" height="15" rx="2.5" /><path d="M3 14h18M8 14v5.5M13 14v5.5" /></>),
  zoomIn: mk(<><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4 4M11 8v6M8 11h6" /></>),
  zoomOut: mk(<><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4 4M8 11h6" /></>),
  fit: mk(<path d="M4 9V5a1 1 0 0 1 1-1h4M15 4h4a1 1 0 0 1 1 1v4M20 15v4a1 1 0 0 1-1 1h-4M9 20H5a1 1 0 0 1-1-1v-4" />),
  import: mk(<><path d="M12 4v11M7.5 10.5 12 15l4.5-4.5" /><path d="M4 17v1.5A1.5 1.5 0 0 0 5.5 20h13a1.5 1.5 0 0 0 1.5-1.5V17" /></>),
  export: mk(<><path d="M12 15V4M7.5 8.5 12 4l4.5 4.5" /><path d="M4 17v1.5A1.5 1.5 0 0 0 5.5 20h13a1.5 1.5 0 0 0 1.5-1.5V17" /></>),
  tag: mk(<><path d="M3.5 11.6V5a1.5 1.5 0 0 1 1.5-1.5h6.6a1.5 1.5 0 0 1 1 .4l7.5 7.5a1.5 1.5 0 0 1 0 2.2l-6.6 6.6a1.5 1.5 0 0 1-2.2 0l-7.5-7.5a1.5 1.5 0 0 1-.3-1.1z" /><circle cx="8" cy="8" r="1.4" /></>),
  repeat: mk(<><path d="M17 3.5 20 6.5 17 9.5" /><path d="M4 12V10a3.5 3.5 0 0 1 3.5-3.5H20M7 20.5 4 17.5 7 14.5" /><path d="M20 12v2a3.5 3.5 0 0 1-3.5 3.5H4" /></>),
  stepBack: mk(<><path d="M17 6v12L8 12z" /><path d="M6 6v12" /></>),
  stepFwd: mk(<><path d="M7 6v12l9-6z" /><path d="M18 6v12" /></>),
  code: mk(<><path d="m8.5 7-5 5 5 5M15.5 7l5 5-5 5" /></>),
  gear: mk(<><circle cx="12" cy="12" r="3" /><path d="M12 2.8v2.4M12 18.8v2.4M21.2 12h-2.4M5.2 12H2.8M18.5 5.5l-1.7 1.7M7.2 16.8l-1.7 1.7M18.5 18.5l-1.7-1.7M7.2 7.2 5.5 5.5" /></>),
  brush: mk(<><path d="M14.5 4.5 19.5 9.5 11 18l-5-5z" /><path d="M6 13c-2 0-3 1.5-3 3.5 0 1.5-.5 2.5-1 3 3 .5 7 0 7-3.5" /></>),
  wand: mk(<><path d="m4 20 11-11M13 7l2-2 4 4-2 2" /><path d="M7 3v3M5.5 4.5h3M19 14v3M17.5 15.5h3" /></>),
  brain: mk(<><path d="M9.5 4.5a2.5 2.5 0 0 0-2.5 2.5v.3A3 3 0 0 0 5 10a3 3 0 0 0 .8 2A3 3 0 0 0 7 17a2.5 2.5 0 0 0 5 .5V7a2.5 2.5 0 0 0-2.5-2.5z" /><path d="M14.5 4.5A2.5 2.5 0 0 1 17 7v.3a3 3 0 0 1 2 2.7 3 3 0 0 1-.8 2A3 3 0 0 1 17 17a2.5 2.5 0 0 1-5 .5" /></>),
  history: mk(<><path d="M4 12a8 8 0 1 0 2.4-5.7" /><path d="M4 4.5V8h3.5" /><path d="M12 8v4.2l2.8 1.8" /></>),
  plug: mk(<><path d="M9 3.5V8M15 3.5V8" /><path d="M6.5 8h11v3a5.5 5.5 0 0 1-11 0z" /><path d="M12 16.5V21" /></>),
  cube: mk(<><path d="M12 3 20 7.5v9L12 21l-8-4.5v-9z" /><path d="M4 7.5 12 12l8-4.5M12 12v9" /></>),
  music: mk(<><path d="M9 18V6l11-2v12" /><circle cx="6.5" cy="18" r="2.5" /><circle cx="17.5" cy="16" r="2.5" /></>),
  clip: mk(<path d="M20 11.5 12.2 19.3a5 5 0 0 1-7.1-7.1l8.1-8.1a3.4 3.4 0 0 1 4.8 4.8l-8 8a1.7 1.7 0 0 1-2.4-2.4l7.3-7.3" />),
  send: mk(<><path d="M12 19V6" /><path d="m6.5 11.5 5.5-5.5 5.5 5.5" /></>),
  keyboard: mk(<><rect x="2.5" y="6" width="19" height="12" rx="2.5" /><path d="M6 10h.01M9.5 10h.01M13 10h.01M16.5 10h.01M7 14h10" /></>),
};
