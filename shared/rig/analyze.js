// Tuning and evaluation: numbers and warnings about a clip, for a model that cannot watch it.
import { createPlayer, prepareRig } from './evaluate.js';
import { angleOf, normDeg, boneTip } from './skeleton.js';
import { findClip } from './clips.js';
import { apply } from '../vector/geom.js';
import { parsePath } from '../vector/geom.js';

const R = (n, d = 2) => Math.round(n * 10 ** d) / 10 ** d;

function corr(a, b) {
  const n = Math.min(a.length, b.length);
  if (n < 3) return 0;
  let ma = 0, mb = 0; for (let i = 0; i < n; i++) { ma += a[i]; mb += b[i]; } ma /= n; mb /= n;
  let sab = 0, saa = 0, sbb = 0;
  for (let i = 0; i < n; i++) { const x = a[i] - ma, y = b[i] - mb; sab += x * y; saa += x * x; sbb += y * y; }
  return saa < 1e-6 || sbb < 1e-6 ? 0 : sab / Math.sqrt(saa * sbb);
}

/** Static checks on a rig (no clip needed). */
export function lintRig(doc) {
  const out = [];
  const rig = doc.rig;
  if (!rig) return out;
  const ids = new Set(rig.bones.map((b) => b.id));
  for (const ik of rig.ik || []) {
    for (const b of ik.bones) if (!ids.has(b)) out.push({ code: 'ik-bone', level: 'error', message: `IK "${ik.id}" uses unknown bone "${b}"` });
    if (typeof ik.target === 'string' && !ids.has(ik.target)) out.push({ code: 'ik-target', level: 'error', message: `IK "${ik.id}" targets unknown bone "${ik.target}"` });
  }
  const walk = (ns) => ns.forEach((n) => {
    if (n.bone && !ids.has(n.bone)) out.push({ code: 'bind', level: 'error', message: `node "${n.id}" is bound to unknown bone "${n.bone}"` });
    if (n.skin) {
      for (const b of n.skin.bones || []) if (!ids.has(b)) out.push({ code: 'skin-bone', level: 'error', message: `skin on "${n.id}" uses unknown bone "${b}"` });
      const count = parsePath(n.d || '').reduce((s, c) => s + c.pts.length, 0);
      if ((n.skin.weights || []).length !== count) out.push({ code: 'skin-rows', level: 'error', message: `skin on "${n.id}" has ${(n.skin.weights || []).length} weight rows, the path has ${count} anchors`, fix: `{"op":"skin","node":"${n.id}","auto":true}` });
      (n.skin.weights || []).forEach((row, i) => { const s = row.reduce((a, b) => a + b, 0); if (Math.abs(s - 1) > 0.02 && i < 3) out.push({ code: 'skin-sum', level: 'warn', message: `skin on "${n.id}" anchor ${i}: weights sum to ${R(s)} (should be 1)` }); });
    }
    if (n.children) walk(n.children);
  });
  walk(doc.nodes || []);
  const unbound = [];
  (doc.nodes || []).forEach((n) => { const any = (x) => x.bone || x.skin || (x.children || []).some(any); if (!any(n) && rig.bones.length) unbound.push(n.name || n.id); });
  if (unbound.length) out.push({ code: 'unbound', level: 'info', message: `top-level art not attached to any bone (it will not move): ${unbound.slice(0, 6).join(', ')}` });
  return out;
}

/**
 * Analyse a clip. Returns { clip, frames, fps, timing, bones, contacts, twinning, loop, ik, warnings }.
 * opts.frames limits the range; opts.ground (y) overrides rig.roles.ground.
 */
export function analyzeClip(doc, clipRef, opts = {}) {
  const clip = typeof clipRef === 'string' ? findClip(doc, clipRef) : clipRef;
  if (!clip) throw new Error(`no clip "${clipRef}"`);
  const player = createPlayer(doc, clip);
  const rig = doc.rig || { bones: [] };
  const n = Math.max(1, Math.round(opts.frames || clip.length));
  const fps = doc.fps || 24;
  const roles = rig.roles || {};
  const art = rig.bones.filter((b) => !b.control);
  const ang = {}, tip = {};
  for (const b of rig.bones) { ang[b.id] = []; tip[b.id] = []; }
  const ikMiss = {};
  const poses = [];
  for (let f = 0; f <= n; f++) {
    const p = player.frame(f);
    poses.push(p);
    for (const b of rig.bones) { const m = p.world[b.id]; ang[b.id].push(angleOf(m)); tip[b.id].push(apply(m, b.length || 0, 0)); }
    for (const [id, r] of Object.entries(p.ik || {})) if (r && r.reached === false) ikMiss[id] = (ikMiss[id] || 0) + 1;
  }
  const warnings = [...lintRig(doc)];

  // timing: drawings (frames that differ from the previous one) per second, holds
  let changes = 0, longestHold = 0, hold = 0;
  for (let f = 1; f <= n; f++) {
    let diff = 0;
    for (const b of rig.bones) { diff = Math.max(diff, Math.abs(normDeg(ang[b.id][f] - ang[b.id][f - 1])), Math.hypot(tip[b.id][f][0] - tip[b.id][f - 1][0], tip[b.id][f][1] - tip[b.id][f - 1][1]) * 0.2); }
    const sw = JSON.stringify(poses[f].channels && Object.entries(poses[f].channels).filter(([k, v]) => typeof v === 'string')) !== JSON.stringify(poses[f - 1].channels && Object.entries(poses[f - 1].channels).filter(([k, v]) => typeof v === 'string'));
    if (diff > 0.05 || sw) { changes++; hold = 0; } else { hold++; longestHold = Math.max(longestHold, hold); }
  }
  const seconds = n / fps;
  const timing = { drawingsPerSecond: R(changes / seconds, 1), heldFrames: R(1 - changes / n, 2), longestHold: longestHold + 1, step: clip.step || 1 };

  // per-bone speed, pops, jerk
  const bones = {};
  const stepN = Math.max(1, clip.step || 1);
  for (const b of art) {
    // on twos/threes, compare drawing to drawing (a jump after a hold is the style, not a pop)
    const a = ang[b.id].filter((_, i) => i % stepN === 0);
    const v = a.slice(1).map((x, i) => normDeg(x - a[i]) / stepN);
    const acc = v.slice(1).map((x, i) => x - v[i]);
    const jerk = acc.slice(1).map((x, i) => Math.abs(x - acc[i]));
    const peak = Math.max(0, ...v.map(Math.abs));
    // unwrap so a bone crossing ±180° does not read as a 300°+ swing
    const u = [a[0]]; for (let i = 1; i < a.length; i++) u.push(u[i - 1] + normDeg(a[i] - a[i - 1]));
    const range = Math.max(...u) - Math.min(...u);
    let pops = 0;
    for (let i = 1; i < v.length - 1; i++) if (Math.abs(v[i]) > 25 && Math.abs(v[i]) > 4 * (Math.abs(v[i - 1]) + Math.abs(v[i + 1]) + 1)) pops++;
    if (range > 0.5) bones[b.id] = { range: R(range, 1), peakDegPerFrame: R(peak, 1), meanJerk: R(jerk.reduce((s, x) => s + x, 0) / Math.max(1, jerk.length), 2), pops };
    if (pops) {
      // in snappy and limited styles a one-frame snap between holds is the technique, not a fault
      const snapStyle = ['snappy', 'limited-tv', 'anime-limited'].includes(clip.style);
      warnings.push(snapStyle
        ? { code: 'pop', level: 'info', message: `"${b.id}" snaps between holds on ${pops} frame(s); fine for the ${clip.style} style, add an in-between if it strobes`, bone: b.id }
        : { code: 'pop', level: 'warn', message: `"${b.id}" jumps on ${pops} frame(s) (a one-frame spike); smooth the keys or add an in-between`, bone: b.id });
    }
    if (peak > 40 && (clip.step || 1) === 1) warnings.push({ code: 'fast', level: 'info', message: `"${b.id}" turns up to ${R(peak, 0)}° in one frame; on ones that can strobe, consider a smear or an extra in-between`, bone: b.id });
  }

  // contacts: foot slide while planted
  const contacts = {};
  for (const s of ['l', 'r']) {
    const leg = roles['leg_' + s];
    const foot = leg && (leg[2] || leg[1]);
    if (!foot || !tip[foot]) continue;
    const ys = tip[foot].map((p) => p[1]);
    const ground = opts.ground ?? roles.ground ?? Math.max(...ys);
    const tolerance = Math.max(2, (Math.max(...ys) - Math.min(...ys)) * 0.06);
    let planted = 0, slide = 0, below = 0;
    for (let f = 1; f <= n; f++) {
      const p = tip[foot][f], q = tip[foot][f - 1];
      if (p[1] > ground + 1) below = Math.max(below, p[1] - ground);
      if (Math.abs(p[1] - ground) < tolerance && Math.abs(q[1] - ground) < tolerance) { planted++; slide += Math.abs(p[0] - q[0]); }
    }
    contacts[foot] = { plantedFrames: planted, slidePerFrame: R(planted ? slide / planted : 0, 2), maxBelowGround: R(below, 1) };
  }
  // twinning: left and right moving in lockstep (bad) vs opposition
  const twinning = {};
  for (const [a, b] of [['arm_l', 'arm_r'], ['leg_l', 'leg_r']]) {
    const A = roles[a]?.[0], B = roles[b]?.[0];
    if (!A || !B || !ang[A] || !ang[B]) continue;
    const da = ang[A].map((x) => x - ang[A][0]), db = ang[B].map((x) => x - ang[B][0]);
    const r = corr(da, db);
    const mirror = corr(da, db.map((x) => -x));
    twinning[a.split('_')[0]] = { correlation: R(r), mirrored: R(mirror) };
    // limbs that only follow the body (IK legs whose feet are not keyed) bend together by nature: not twinning
    const keyed = (limb) => {
      const bonesOf = new Set(limb || []);
      for (const ik of rig.ik || []) if (ik.bones.some((x) => bonesOf.has(x)) && typeof ik.target === 'string') bonesOf.add(ik.target);
      return (clip.tracks || []).some((t) => [...bonesOf].some((x) => t.target.startsWith(`bone:${x}.`)));
    };
    const moving = keyed(roles[a]) && keyed(roles[b]) && Math.max(...da.map(Math.abs)) > 3 && Math.max(...db.map(Math.abs)) > 3;
    if (moving && (r > 0.95 || mirror > 0.95)) warnings.push({ code: 'twinning', level: 'warn', message: `${a.split('_')[0]}s move in exact sync (r=${R(Math.max(r, mirror))}): offset one side by a few frames or change its amplitude so the pose reads as natural` });
  }
  // loop seam
  let loop = null;
  if (clip.loop) {
    let pd = 0, vd = 0;
    const sprung = new Set((rig.springs || []).flatMap((sp) => sp.bones));
    for (const b of art) {
      if (sprung.has(b.id)) continue; // physics is not keyed, it settles on its own
      const a = ang[b.id];
      pd = Math.max(pd, Math.abs(normDeg(a[n] - a[0])));
      if (n > 2) vd = Math.max(vd, Math.abs(normDeg(a[1] - a[0]) - normDeg(a[n] - a[n - 1])));
    }
    loop = { poseJumpDeg: R(pd, 1), velocityJumpDeg: R(vd, 1) };
    if (pd > 2) warnings.push({ code: 'loop-seam', level: 'warn', message: `loop does not close: the last frame differs from the first by ${R(pd, 1)}°` });
  }
  for (const [id, k] of Object.entries(ikMiss)) warnings.push({ code: 'ik-reach', level: 'warn', message: `IK "${id}" cannot reach its target on ${k} frame(s): the limb is fully stretched (pops at the knee/elbow)` });
  for (const [foot, c] of Object.entries(contacts)) if (c.slidePerFrame > 1.5) warnings.push({ code: 'foot-slide', level: 'warn', message: `"${foot}" slides ${c.slidePerFrame}px per frame while planted: key the planted phase linearly at ground speed, or pin it with IK` });

  return { clip: clip.id, frames: n, fps, timing, bones, contacts, twinning, loop, warnings };
}

export { prepareRig };
