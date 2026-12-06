// Rendering helpers for rigged documents: posed frames, bone overlays, contact sheets, onion
// skins and motion trails, all as SVG strings (rasterise with resvg in Node or a canvas in the
// browser).
import { toSVG } from '../vector/svg.js';
import { apply, fmt } from '../vector/geom.js';

/** One posed frame as SVG. opts as toSVG, plus bones: true to draw the skeleton. */
export function frameSVG(doc, pose, opts = {}) {
  const overlay = (opts.bones ? bonesOverlay(doc, pose, opts) : '') + (opts.overlay || '');
  return toSVG(doc, { ...opts, pose, overlay });
}

/** The skeleton drawn as tapered bones with joint dots; control bones as diamonds. */
export function bonesOverlay(doc, pose, opts = {}) {
  const rig = doc.rig; if (!rig || !pose) return '';
  const W = pose.world;
  const scale = Math.max(doc.width, doc.height) / 1000;
  const out = [];
  const sel = new Set(opts.selectedBones || []);
  for (const b of rig.bones) {
    const m = W[b.id]; if (!m) continue;
    const [hx, hy] = apply(m, 0, 0);
    if (b.control) {
      const r = 9 * scale;
      out.push(`<path d="M${fmt(hx)} ${fmt(hy - r)}L${fmt(hx + r)} ${fmt(hy)}L${fmt(hx)} ${fmt(hy + r)}L${fmt(hx - r)} ${fmt(hy)}Z" fill="${sel.has(b.id) ? '#ffd60a' : '#ff9f0a'}" fill-opacity="0.85" stroke="#1c1c1e" stroke-width="${fmt(1.5 * scale)}"/>`);
      continue;
    }
    const len = b.length || 0;
    const [tx, ty] = apply(m, len, 0);
    const w = Math.max(3 * scale, Math.min(14 * scale, len * 0.12));
    const [ax, ay] = apply(m, len * 0.18, w), [bx, by] = apply(m, len * 0.18, -w);
    const fill = sel.has(b.id) ? '#0a84ff' : opts.boneColor || '#5e5ce6';
    out.push(`<path d="M${fmt(hx)} ${fmt(hy)}L${fmt(ax)} ${fmt(ay)}L${fmt(tx)} ${fmt(ty)}L${fmt(bx)} ${fmt(by)}Z" fill="${fill}" fill-opacity="0.55" stroke="#ffffff" stroke-opacity="0.9" stroke-width="${fmt(1.2 * scale)}"/>`);
    out.push(`<circle cx="${fmt(hx)}" cy="${fmt(hy)}" r="${fmt(w * 0.55)}" fill="#ffffff" stroke="${fill}" stroke-width="${fmt(1.2 * scale)}"/>`);
  }
  return `<g>${out.join('')}</g>`;
}

/** Strip the outer <svg> of a toSVG string and re-wrap it at a position and size. */
export function placeSVG(svg, x, y, w, h) {
  return svg.replace(/^<svg [^>]*?(viewBox="[^"]*")[^>]*>/, (_, vb) => `<svg x="${fmt(x)}" y="${fmt(y)}" width="${fmt(w)}" height="${fmt(h)}" ${vb}>`);
}

/**
 * A contact sheet of frames. player: from createPlayer. frames: list of frame numbers.
 * opts: cols (default 6), cell (cell width in px, default 240), labels (default true), bones.
 */
export function contactSheetSVG(doc, player, frames, opts = {}) {
  const cols = Math.min(opts.cols || 6, frames.length);
  const cw = opts.cell || 240, ch = Math.round((cw * doc.height) / doc.width);
  const labelH = opts.labels === false ? 0 : 22;
  const rows = Math.ceil(frames.length / cols);
  const W = cols * cw, H = rows * (ch + labelH);
  const parts = [];
  frames.forEach((f, i) => {
    const pose = player.frame(f);
    const x = (i % cols) * cw, y = Math.floor(i / cols) * (ch + labelH);
    parts.push(placeSVG(frameSVG(doc, pose, { bones: opts.bones, idPrefix: `c${i}_`, background: opts.background ?? doc.background ?? '#ffffff' }), x, y, cw, ch));
    if (labelH) parts.push(`<text x="${x + 8}" y="${y + ch + 16}" font-family="Helvetica, Arial, sans-serif" font-size="13" fill="#3a3a3c">f ${f}</text>`);
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><rect width="${W}" height="${H}" fill="#f2f2f7"/>${parts.join('')}</svg>`;
}

/** Onion skin: several frames drawn over each other with falling opacity, plus the current frame. */
export function onionSVG(doc, player, frame, opts = {}) {
  const before = opts.before ?? 3, after = opts.after ?? 0, every = opts.every ?? 2;
  const layers = [];
  for (let k = before; k >= 1; k--) layers.push({ f: frame - k * every, o: 0.12 + 0.18 * (1 - k / (before + 1)) });
  for (let k = after; k >= 1; k--) layers.push({ f: frame + k * every, o: 0.12 + 0.18 * (1 - k / (after + 1)) });
  const parts = layers.map(({ f, o }, i) => `<g opacity="${fmt(o)}">${placeSVG(frameSVG(doc, player.frame(f), { background: null, idPrefix: `o${i}_` }), 0, 0, doc.width, doc.height)}</g>`);
  parts.push(placeSVG(frameSVG(doc, player.frame(frame), { background: null, bones: opts.bones }), 0, 0, doc.width, doc.height));
  const bg = doc.background ? `<rect width="${doc.width}" height="${doc.height}" fill="${doc.background}"/>` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${doc.width * (opts.scale || 1)}" height="${doc.height * (opts.scale || 1)}" viewBox="0 0 ${doc.width} ${doc.height}">${bg}${parts.join('')}</svg>`;
}

/** Motion trails: the path traced by bone tips (hands, feet, head) across frames, over one frame. */
export function trailsSVG(doc, player, frames, bones, opts = {}) {
  const colors = ['#ff375f', '#0a84ff', '#30d158', '#ff9f0a', '#bf5af2', '#64d2ff'];
  const byId = Object.fromEntries((doc.rig?.bones || []).map((b) => [b.id, b]));
  const paths = bones.map(() => []);
  for (const f of frames) {
    const pose = player.frame(f);
    bones.forEach((id, i) => { const m = pose.world[id]; if (m) paths[i].push(apply(m, byId[id]?.length || 0, 0)); });
  }
  const s = Math.max(doc.width, doc.height) / 1000;
  const overlay = paths.map((p, i) => {
    const c = colors[i % colors.length];
    const d = p.map(([x, y], k) => (k ? 'L' : 'M') + fmt(x) + ' ' + fmt(y)).join('');
    const dots = p.map(([x, y]) => `<circle cx="${fmt(x)}" cy="${fmt(y)}" r="${fmt(3 * s)}" fill="${c}"/>`).join('');
    return `<path d="${d}" fill="none" stroke="${c}" stroke-width="${fmt(2 * s)}" stroke-opacity="0.8"/>${dots}`;
  }).join('');
  return frameSVG(doc, player.frame(opts.frame ?? frames[0]), { ...opts, overlay });
}
