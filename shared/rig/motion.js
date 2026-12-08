// The motion library: procedural motions that write ordinary keys, style presets that reshape
// timing and spacing, and the in-betweening tools (inbetween, overlap, settle, bake).
//
// Motions work on any rig that fills `rig.roles` (autoRig fills them for a biped):
//   root, hips, spine: [..], neck, head, arm_l/arm_r: [upper, fore, hand], leg_l/leg_r:
//   [thigh, shin, foot], foot_ctrl_l/foot_ctrl_r, facing: 'side' | 'front', ground: y,
//   face: { blink: { target, open, closed, half? }, mouth: { target, visemes: { rest, A, E, O, U,
//           MBP, FV, L, WQ, etc } }, brows?: 'param:brows', turn?: 'param:head_turn' }
import { sortBones, setupLocals, computeWorld, angleOf, normDeg } from './skeleton.js';
import { parseTarget } from './clips.js';
import { evalTrack } from './curves.js';

// ---------------------------------------------------------------------------------------
// helpers

const R = (n) => Math.round(n * 100) / 100;
function rngOf(seed) { let s = (seed >>> 0) || 1; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

export function rigInfo(doc) {
  const rig = doc.rig || { bones: [] };
  const order = sortBones(rig.bones || []);
  const W = computeWorld(rig, setupLocals(rig), order);
  const byId = Object.fromEntries((rig.bones || []).map((b) => [b.id, b]));
  const roles = rig.roles || {};
  const has = (id) => !!(id && byId[id]);
  const len = (id) => (byId[id] ? byId[id].length || 0 : 0);
  const head = (id) => (W[id] ? [W[id][4], W[id][5]] : [0, 0]);
  const worldAngle = (id) => (W[id] ? angleOf(W[id]) : 0);
  const legLen = len(roles.leg_l?.[0]) + len(roles.leg_l?.[1]) || len(roles.leg_r?.[0]) + len(roles.leg_r?.[1]) || 100;
  const bodyX = has(roles.hips) ? head(roles.hips)[0] : doc.width / 2;
  // which way does "outward" rotation go for each side's arm (away from the body)?
  const outward = (side) => { const arm = roles['arm_' + side]; if (!arm || !has(arm[0])) return side === 'l' ? -1 : 1; return head(arm[0])[0] < bodyX ? 1 : -1; };
  return { rig, roles, byId, W, has, len, head, worldAngle, legLen, bodyX, outward, facing: roles.facing || 'front', fps: doc.fps || 24 };
}

const key = (f, v, ease) => (ease ? { f: R(f), v: typeof v === 'number' ? R(v) : v, ease } : { f: R(f), v: typeof v === 'number' ? R(v) : v });
const track = (target, keys, extra = {}) => ({ target, keys, ...extra });

/** Keys for a smooth loop through values spread evenly over `length` frames (last = first). */
function loopKeys(values, length, offset = 0) {
  const n = values.length;
  const ks = values.map((v, i) => ({ f: ((i * length) / n + offset + length) % length, v }));
  ks.sort((a, b) => a.f - b.f);
  // wrap: ensure keys at 0 and length with the same value
  const at0 = sampleLoop(values, length, offset, 0);
  const out = [key(0, at0), ...ks.filter((k) => k.f > 0.01 && k.f < length - 0.01).map((k) => key(k.f, k.v)), key(length, at0)];
  return out;
}
function sampleLoop(values, length, offset, f) {
  // cosine interpolation between the evenly spread values (matches auto curves closely)
  const n = values.length, p = (((f - offset) / length) * n % n + n) % n;
  const i = Math.floor(p), t = p - i, a = values[i], b = values[(i + 1) % n];
  return a + (b - a) * (1 - Math.cos(t * Math.PI)) / 2;
}

/** Sine loop as keys (peaks and zero crossings), offset in frames. */
function sineKeys(amp, length, offset = 0, base = 0) { return loopKeys([base, base + amp, base, base - amp], length, offset); }

// ---------------------------------------------------------------------------------------
// motions. Each returns { length, loop, tracks }.

export const MOTIONS = {};

MOTIONS.breathe = MOTIONS.idle = (doc, o = {}) => {
  const I = rigInfo(doc), r = I.roles;
  const L = o.length || Math.round(I.fps * (o.period || 3));
  const amp = o.amount ?? 1;
  const tr = [];
  if (I.has(r.hips)) tr.push(track(`bone:${r.hips}.y`, loopKeys([0, 1.5 * amp * (I.legLen / 120), 3 * amp * (I.legLen / 120), 1.5 * amp * (I.legLen / 120)], L, L * 0.25)));
  const spine = (r.spine || []).filter(I.has);
  spine.forEach((b, i) => tr.push(track(`bone:${b}.scaleX`, loopKeys([1, 1 + 0.025 * amp, 1, 1 - 0.005 * amp], L, 2 + i * 2))));
  spine.forEach((b, i) => tr.push(track(`bone:${b}.rotation`, sineKeys(1.2 * amp, L, L * 0.1 + i * 3))));
  if (I.has(r.head)) tr.push(track(`bone:${r.head}.rotation`, sineKeys(-1.5 * amp, L, L * 0.1 + 6)));
  for (const s of ['l', 'r']) {
    const arm = r['arm_' + s]; if (!arm) continue;
    if (I.has(arm[0])) tr.push(track(`bone:${arm[0]}.rotation`, sineKeys(2 * amp * I.outward(s), L, L * 0.3 + (s === 'l' ? 0 : 4))));
    if (I.has(arm[1])) tr.push(track(`bone:${arm[1]}.rotation`, sineKeys(2.5 * amp * I.outward(s), L, L * 0.3 + 4 + (s === 'l' ? 0 : 4))));
  }
  return { length: L, loop: true, tracks: tr };
};

MOTIONS.blink = (doc, o = {}) => {
  const I = rigInfo(doc), b = I.roles.face?.blink;
  if (!b) throw new Error('blink needs rig.roles.face.blink { target, open, closed }');
  const L = o.length || I.fps * 6;
  const rand = rngOf(o.seed || 11);
  const keys = [key(0, b.open)];
  let f = Math.round(I.fps * (0.6 + rand() * 1.2));
  const isParam = typeof b.open === 'number';
  while (f < L - 6) {
    if (b.half != null) keys.push(key(f, b.half));
    keys.push(key(f + (b.half != null ? 1 : 0), b.closed));
    keys.push(key(f + (b.half != null ? 3 : 2), b.half != null ? b.half : b.open));
    if (b.half != null) keys.push(key(f + 4, b.open));
    if (rand() < (o.doubleChance ?? 0.2)) { keys.push(key(f + 6, b.closed), key(f + 8, b.open)); f += 8; }
    f += Math.round(I.fps * ((o.minGap ?? 1.8) + rand() * ((o.maxGap ?? 4.5) - (o.minGap ?? 1.8))));
  }
  keys.push(key(L, b.open));
  const ks = isParam ? keys.map((k) => ({ ...k, interp: 'linear' })) : keys;
  return { length: L, loop: true, tracks: [track(b.target, ks)] };
};

// Preston Blair style mouth chart from letters (a cheap stand-in for real phoneme timing).
const LETTER_VISEME = { a: 'A', i: 'A', e: 'E', y: 'E', o: 'O', u: 'U', w: 'WQ', q: 'WQ', m: 'MBP', b: 'MBP', p: 'MBP', f: 'FV', v: 'FV', l: 'L', t: 'L', d: 'L', n: 'L', th: 'L' };
export function textToVisemes(text) {
  const words = String(text).toLowerCase().split(/(\s+|[.,!?;:]+)/).filter((x) => x !== '');
  const out = [];
  for (const w of words) {
    if (/^[.,!?;:]+$/.test(w)) { out.push({ v: 'rest', len: /[.!?]/.test(w) ? 8 : 4 }); continue; }
    if (/^\s+$/.test(w)) { out.push({ v: 'rest', len: 1, gap: true }); continue; }
    let s = w.replace(/[^a-z]/g, '').replace(/e$/, '').replace(/([bcdfgkpstw])h/g, '$1').replace(/(.)\1+/g, '$1');
    const vis = [];
    for (let i = 0; i < s.length; i++) {
      const two = s.slice(i, i + 2);
      if (two === 'th') { vis.push('L'); i++; continue; }
      vis.push(LETTER_VISEME[s[i]] || 'etc');
    }
    // collapse repeats, drop weak consonants between vowels so the mouth reads
    const col = vis.filter((v, i) => i === 0 || v !== vis[i - 1]);
    col.forEach((v, i) => out.push({ v, len: 2, stress: i === 0 && col.length > 2 }));
  }
  return out;
}

MOTIONS.talk = (doc, o = {}) => {
  const I = rigInfo(doc), m = I.roles.face?.mouth;
  if (!m) throw new Error('talk needs rig.roles.face.mouth { target, visemes }');
  const vis = m.visemes || {};
  const pick = (v) => vis[v] ?? vis[{ A: 'E', E: 'A', O: 'U', U: 'O', WQ: 'U', MBP: 'rest', FV: 'E', L: 'E', etc: 'E' }[v]] ?? vis.etc ?? vis.rest;
  const seq = textToVisemes(o.text || 'Hello there');
  const rate = o.rate ?? 1; // 1 = about 12 mouth shapes a second
  const hold = Math.max(1, Math.round((I.fps / 12) / rate * 1)) ;
  let f = o.start || 0;
  const keys = [key(f, pick('rest'))];
  const accents = [];
  f += 2;
  for (const s of seq) {
    const v = pick(s.v);
    const n = s.gap ? 1 : Math.max(1, Math.round(s.len * hold / 2));
    if (s.stress) accents.push(f);
    if (keys[keys.length - 1].v !== v) keys.push(key(f, v));
    f += n;
  }
  keys.push(key(f, pick('rest')));
  const L = Math.max(o.length || 0, f + 6);
  const tr = [track(m.target, keys)];
  // head and brow accents on stressed words
  if (o.accents !== false && I.has(I.roles.head)) {
    const hk = [key(0, 0)];
    let sign = 1;
    for (const a of accents) { hk.push(key(Math.max(0, a - 3), 0), key(a + 1, -3 * sign), key(a + 6, -1 * sign)); sign = -sign; }
    hk.push(key(L, 0));
    tr.push(track(`bone:${I.roles.head}.rotation`, dedupe(hk)));
  }
  if (o.accents !== false && I.roles.face?.brows) {
    const bk = [key(0, 0)];
    for (const a of accents.filter((_, i) => i % 2 === 0)) bk.push(key(Math.max(0, a - 2), 0), key(a, 1), key(a + 8, 0.3), key(a + 14, 0));
    bk.push(key(L, 0));
    tr.push(track(I.roles.face.brows, dedupe(bk)));
  }
  return { length: L, loop: false, tracks: tr };
};

function dedupe(keys) {
  const out = [];
  for (const k of keys.sort((a, b) => a.f - b.f)) { if (out.length && Math.abs(out[out.length - 1].f - k.f) < 0.5) out[out.length - 1] = k; else out.push(k); }
  return out;
}

MOTIONS.walk = (doc, o = {}) => {
  const I = rigInfo(doc), r = I.roles;
  const L = o.length || Math.round(I.fps); // one cycle = two steps
  const half = L / 2;
  const stride = (o.stride ?? 0.8) * I.legLen;
  const lift = (o.lift ?? 0.22) * I.legLen;
  const bob = (o.bob ?? 0.06) * I.legLen;
  const side = (o.facing || I.facing) === 'side';
  const dir = o.direction ?? 1; // +1 walks to the right
  const tr = [];
  const feet = [['l', 0], ['r', half]];
  for (const [s, ph] of feet) {
    const ctrl = r['foot_ctrl_' + s];
    if (I.has(ctrl)) {
      if (side) {
        // plant phase: foot slides back at ground speed (linear, so it never skates)
        const xs = [
          { f: 0, x: stride / 2, y: 0, lin: true },
          { f: half, x: -stride / 2, y: 0 },
          { f: half + half * 0.35, x: -stride * 0.2, y: -lift },
          { f: half + half * 0.7, x: stride * 0.35, y: -lift * 0.6 },
          { f: L, x: stride / 2, y: 0 },
        ];
        const shift = (k) => ({ ...k, f: (k.f + ph) % L });
        const pts = xs.map(shift);
        const kx = [], ky = [];
        for (const p of pts) { kx.push({ f: p.f, v: R(p.x * dir), ...(p.lin ? { interp: 'linear' } : {}) }); ky.push({ f: p.f, v: R(p.y), ...(p.lin ? { interp: 'linear' } : {}) }); }
        tr.push(track(`bone:${ctrl}.x`, wrapLoop(kx, L)), track(`bone:${ctrl}.y`, wrapLoop(ky, L)));
      } else {
        // front view: lift the foot in place, alternating
        const ky = [{ f: 0, v: 0 }, { f: half * 0.5, v: -lift * 0.8 }, { f: half, v: 0, interp: 'linear' }, { f: L, v: 0 }].map((k) => ({ ...k, f: (k.f + ph) % L }));
        tr.push(track(`bone:${ctrl}.y`, wrapLoop(ky, L)));
      }
    } else {
      const leg = r['leg_' + s] || [];
      if (I.has(leg[0])) tr.push(track(`bone:${leg[0]}.rotation`, sineKeys(22 * dir, L, ph + L * 0.75)));
      if (I.has(leg[1])) tr.push(track(`bone:${leg[1]}.rotation`, loopKeys([0, 35 * dir, 10 * dir, 0], L, ph + half)));
    }
  }
  if (I.has(r.hips)) {
    // lowest just after contact (the "down" pose), highest at passing
    tr.push(track(`bone:${r.hips}.y`, loopKeys([0.7, 1.3, 0.7, 0.15, 0.7, 1.3, 0.7, 0.15].map((v) => R(v * bob + bob * 0.4)), L, 0)));
    if (!side) tr.push(track(`bone:${r.hips}.x`, sineKeys(0.04 * I.legLen, L, L * 0.25)));
    tr.push(track(`bone:${r.hips}.rotation`, sineKeys(side ? 0 : 3, L, 0)));
  }
  const spine = (r.spine || []).filter(I.has);
  if (spine.length) tr.push(track(`bone:${spine[0]}.rotation`, sineKeys(side ? 2 : -3, L, 2)));
  if (side && spine.length) tr.push(track(`bone:${spine[0]}.rotation`, loopKeys([4 * dir, 5 * dir, 4 * dir, 3 * dir], L, 0)));
  if (I.has(r.head)) tr.push(track(`bone:${r.head}.rotation`, loopKeys([0, 1.5, 0, -1.5, 0, 1.5, 0, -1.5], L, 2)));
  // arms swing opposite to the legs, forearms drag behind
  for (const [s, ph] of feet) {
    const arm = r['arm_' + s]; if (!arm) continue;
    // side view: arms swing opposite to the legs. Front view: a small sway with the hips, the
    // second arm a little later and smaller so the two never move as mirror twins.
    const swing = side ? (o.armSwing ?? 24) * -dir : (o.armSwing ?? 7) * (s === 'l' ? 1 : 0.8);
    const lag = side ? 0 : s === 'l' ? 0 : 2;
    const phase = side ? ph : 0;
    if (I.has(arm[0])) tr.push(track(`bone:${arm[0]}.rotation`, sineKeys(swing, L, phase + L * 0.25 + lag)));
    if (I.has(arm[1])) tr.push(track(`bone:${arm[1]}.rotation`, sineKeys(swing * 0.6, L, phase + L * 0.25 + 2 + lag, side ? -8 * dir : 4 * I.outward(s))));
  }
  return { length: L, loop: true, tracks: tr };
};

function wrapLoop(keys, L) {
  const ks = keys.slice().sort((a, b) => a.f - b.f);
  // make sure frame 0 and L exist and match
  const at = (f) => evalTrack({ keys: ks.concat(ks.map((k) => ({ ...k, f: k.f + L }))) }, f);
  const v0 = ks[0].f === 0 ? ks[0].v : R(at(L));
  const out = ks.filter((k) => k.f > 0 && k.f < L);
  return [{ f: 0, v: v0, ...(ks[0].f === 0 && ks[0].interp ? { interp: ks[0].interp } : {}) }, ...out, { f: L, v: v0 }];
}

MOTIONS.wave = (doc, o = {}) => {
  const I = rigInfo(doc), r = I.roles;
  const s = o.side || 'r';
  const arm = r['arm_' + s]; if (!arm) throw new Error(`wave needs rig.roles.arm_${s}`);
  const out = I.outward(s);
  const L = o.length || Math.round(I.fps * 2.5);
  const up = (o.height ?? 118) * out; // shoulder rotation to raise the arm
  const k = [];
  const tr = [];
  const a0 = 0, raise = 8, waves = o.waves || 3;
  k.push(key(a0, 0, 'anticipate'), key(raise, up, 'inOut'), key(L - 8, up, 'inOut'), key(L, 0));
  tr.push(track(`bone:${arm[0]}.rotation`, k));
  if (I.has(arm[1])) {
    const fk = [key(0, 0), key(raise, 12 * out)];
    const span = (L - 8 - raise - 4) / waves;
    for (let i = 0; i < waves; i++) { fk.push(key(raise + 2 + i * span + span * 0.5, 42 * out), key(raise + 2 + (i + 1) * span, -18 * out)); }
    fk.push(key(L - 6, 30 * out), key(L, 0));
    tr.push(track(`bone:${arm[1]}.rotation`, dedupe(fk)));
  }
  if (arm[2] && I.has(arm[2])) tr.push(track(`bone:${arm[2]}.rotation`, [key(0, 0), key(raise + 3, -10 * out), key(L - 6, -10 * out), key(L, 0)], { modifiers: [{ type: 'sine', amp: 12, period: (L - raise) / waves / I.fps }] }));
  if (I.has(r.head)) tr.push(track(`bone:${r.head}.rotation`, [key(0, 0), key(raise + 2, 4 * out, 'overshoot'), key(L - 6, 4 * out), key(L, 0)]));
  return { length: L, loop: false, tracks: tr };
};

MOTIONS.nod = (doc, o = {}) => {
  const I = rigInfo(doc), h = I.roles.head;
  const L = o.length || 18, a = o.amount ?? 10;
  return { length: L, loop: false, tracks: [track(`bone:${h}.rotation`, [key(0, 0), key(3, -2), key(7, a, 'snap'), key(12, -a * 0.2), key(L, 0)])] };
};

MOTIONS.headTurn = (doc, o = {}) => {
  const I = rigInfo(doc), turn = I.roles.face?.turn, h = I.roles.head;
  const L = o.length || 16, to = o.to ?? 1;
  const tr = [];
  if (turn) tr.push(track(turn, [key(0, o.from ?? 0, 'inOut'), key(L, to)]));
  // the classic breakdown: the head dips on the way round
  if (I.has(h)) tr.push(track(`bone:${h}.rotation`, [key(0, 0), key(L * 0.5, (o.dip ?? 6) * Math.sign(to || 1)), key(L, 0)]));
  return { length: L, loop: false, tracks: tr };
};

MOTIONS.shrug = (doc, o = {}) => {
  const I = rigInfo(doc), r = I.roles;
  const L = o.length || 30;
  const tr = [];
  for (const s of ['l', 'r']) {
    const arm = r['arm_' + s]; if (!arm) continue;
    const out = I.outward(s);
    if (I.has(arm[0])) tr.push(track(`bone:${arm[0]}.rotation`, [key(0, 0), key(6, 18 * out, 'overshoot'), key(20, 16 * out), key(L, 0)]));
    if (I.has(arm[1])) tr.push(track(`bone:${arm[1]}.rotation`, [key(0, 0), key(7, -70 * out, 'overshoot'), key(20, -65 * out), key(L, 0)]));
  }
  const spine = (r.spine || []).filter(I.has);
  if (spine.length) tr.push(track(`bone:${spine[spine.length - 1]}.scaleX`, [key(0, 1), key(6, 1.05, 'overshoot'), key(20, 1.04), key(L, 1)]));
  if (I.has(r.head)) tr.push(track(`bone:${r.head}.rotation`, [key(0, 0), key(6, -6), key(20, -5), key(L, 0)]));
  return { length: L, loop: false, tracks: tr };
};

MOTIONS.jump = (doc, o = {}) => {
  const I = rigInfo(doc), r = I.roles;
  const L = o.length || 30, hgt = (o.height ?? 0.8) * I.legLen;
  const tr = [];
  const crouch = 0.18 * I.legLen;
  const yk = [key(0, 0), key(6, crouch, 'slowOut'), key(9, -hgt * 0.15, 'out'), key(16, -hgt, 'in'), key(23, 0), key(26, crouch * 0.6), key(L, 0)];
  if (I.has(r.root)) tr.push(track(`bone:${r.root}.y`, yk.map((k) => ({ ...k, v: R(Math.min(0, k.v)) }))));
  if (I.has(r.hips)) tr.push(track(`bone:${r.hips}.y`, [key(0, 0), key(6, crouch, 'slowOut'), key(9, -crouch * 0.2), key(16, -crouch * 0.4), key(22, 0), key(25, crouch * 0.7), key(L, 0)]));
  const spine = (r.spine || []).filter(I.has);
  if (spine.length) tr.push(track(`bone:${spine[0]}.scaleX`, [key(0, 1), key(6, 0.9), key(10, 1.12, 'out'), key(16, 1.02), key(24, 0.92), key(L, 1)]));
  for (const s of ['l', 'r']) {
    const arm = r['arm_' + s]; if (!arm || !I.has(arm[0])) continue;
    const out = I.outward(s);
    tr.push(track(`bone:${arm[0]}.rotation`, [key(0, 0), key(6, -25 * out), key(10, 140 * out, 'out'), key(18, 120 * out), key(24, 30 * out), key(L, 0)]));
  }
  return { length: L, loop: false, tracks: tr };
};

MOTIONS.take = (doc, o = {}) => {
  // a surprise take: anticipation down, pop up, hold, settle
  const I = rigInfo(doc), r = I.roles;
  const L = o.length || 36;
  const tr = [];
  if (I.has(r.hips)) tr.push(track(`bone:${r.hips}.y`, [key(0, 0), key(5, 0.08 * I.legLen, 'slowOut'), key(8, 0, 'snap'), key(22, 0), key(L, 0)]));
  const spine = (r.spine || []).filter(I.has);
  spine.forEach((b) => tr.push(track(`bone:${b}.scaleX`, [key(0, 1), key(5, 0.9), key(8, 1.15, 'snap'), key(12, 1.06), key(L, 1)])));
  if (I.has(r.head)) tr.push(track(`bone:${r.head}.rotation`, [key(0, 0), key(5, 6), key(8, -10, 'snap'), key(14, -7), key(L, 0)]));
  if (I.roles.face?.brows) tr.push(track(I.roles.face.brows, [key(0, 0), key(5, -0.5), key(8, 1, 'snap'), key(L - 6, 0.8), key(L, 0)]));
  for (const s of ['l', 'r']) {
    const arm = r['arm_' + s]; if (!arm || !I.has(arm[0])) continue;
    const out = I.outward(s);
    // the two arms never move as mirror twins: the second side lands a frame later and a little smaller
    const d = s === 'r' ? 1 : 0, k = s === 'r' ? 0.85 : 1;
    tr.push(track(`bone:${arm[0]}.rotation`, [key(0, 0), key(5 + d, -6 * out), key(8 + d, 45 * k * out, 'snap'), key(20 + d, 40 * k * out), key(L, 0)]));
    if (I.has(arm[1])) tr.push(track(`bone:${arm[1]}.rotation`, [key(0, 0), key(8 + d, -60 * k * out, 'snap'), key(20 + d, -55 * k * out), key(L, 0)]));
  }
  return { length: L, loop: false, tracks: tr };
};

MOTIONS.point = (doc, o = {}) => {
  const I = rigInfo(doc), r = I.roles;
  const s = o.side || 'r', arm = r['arm_' + s];
  if (!arm) throw new Error(`point needs rig.roles.arm_${s}`);
  const out = I.outward(s), L = o.length || 30;
  const tr = [track(`bone:${arm[0]}.rotation`, [key(0, 0), key(4, -10 * out), key(9, (o.height ?? 85) * out, 'overshoot'), key(L - 6, (o.height ?? 85) * out), key(L, 0)])];
  if (I.has(arm[1])) tr.push(track(`bone:${arm[1]}.rotation`, [key(0, 0), key(4, 30 * out), key(10, 0, 'overshoot'), key(L, 0)]));
  return { length: L, loop: false, tracks: tr };
};

// ---------------------------------------------------------------------------------------
// styles: reshape a clip's timing and spacing

export const STYLES = {
  'limited-tv': { step: 2, body: 0.55, holds: 0.7, transition: 3, ease: 'snap', noise: false, describe: 'Held poses on twos that pop over 2-3 frames; the body moves little and the face (mouth swaps, blinks, brows, head tilts) carries the acting. The economical look of limited TV animation such as Rick and Morty.' },
  full: { step: 1, body: 1, overlap: { delay: 2, decay: 0.65 }, describe: 'On ones with smooth slow-in and slow-out, overlap down the arms and follow-through.' },
  snappy: { step: 1, body: 1.05, holds: 0.55, transition: 4, ease: 'overshoot', describe: 'Fast transitions with a small overshoot into long holds: modern TV cartoon timing.' },
  'rubber-hose': { step: 1, body: 1.35, bounce: 0.05, describe: 'Bigger, loose, bouncy motion on the beat, 1930s cartoon feel.' },
  'anime-limited': { step: 3, body: 0.75, holds: 0.75, transition: 2, ease: 'snap', describe: 'On threes, sharp accents between held poses.' },
};

const isFace = (target, doc) => {
  const f = doc.rig?.roles?.face || {};
  const faceTargets = [f.blink?.target, f.mouth?.target, f.brows, f.turn].filter(Boolean);
  return faceTargets.includes(target) || target.startsWith('switch:') || target.startsWith('shape:') || target.startsWith('param:');
};

/** Apply a style preset to a clip (in place). Returns the clip. */
export function applyStyle(doc, clip, styleName) {
  const st = STYLES[styleName];
  if (!st) throw new Error(`unknown style "${styleName}". Styles: ${Object.keys(STYLES).join(', ')}`);
  clip.step = st.step > 1 ? st.step : undefined;
  clip.style = styleName;
  const head = doc.rig?.roles?.head;
  for (const tr of clip.tracks) {
    const t = parseTarget(tr.target);
    if (!t) continue;
    const face = isFace(tr.target, doc);
    const numeric = tr.keys.every((k) => typeof k.v === 'number');
    if (!numeric) continue;
    // amplitude
    const amp = face ? 1 : (t.kind === 'bone' && t.id === head ? Math.max(1, st.body) : st.body ?? 1);
    if (amp !== 1) {
      const neutral = t.prop === 'scaleX' || t.prop === 'scaleY' ? 1 : 0;
      const isCtrlPos = t.kind === 'bone' && (t.prop === 'x' || t.prop === 'y') && /ctrl/.test(t.id);
      if (!isCtrlPos) tr.keys = tr.keys.map((k) => ({ ...k, v: R(neutral + (k.v - neutral) * amp) }));
    }
    if (st.noise === false && tr.modifiers) tr.modifiers = tr.modifiers.filter((m) => m.type !== 'noise' && m.type !== 'wiggle');
    // holds: keep each pose most of the way, then move in `transition` frames
    if (st.holds && !face && tr.keys.length > 1 && !tr.keys.some((k) => k.interp === 'linear')) tr.keys = holdKeys(tr.keys, st.holds, st.transition, st.ease);
    else if (st.ease === 'overshoot' && !face) tr.keys = tr.keys.map((k, i) => (i < tr.keys.length - 1 && !k.interp ? { ...k, ease: 'overshoot' } : k));
  }
  if (st.overlap) {
    for (const s of ['l', 'r']) { const arm = doc.rig?.roles?.['arm_' + s]; if (arm) overlap(doc, clip, arm, st.overlap); }
  }
  if (st.bounce && doc.rig?.roles?.hips) {
    const hips = doc.rig.roles.hips, I = rigInfo(doc);
    const beat = Math.max(6, Math.round(clip.length / Math.max(1, Math.round(clip.length / 12))));
    const tr = clip.tracks.find((x) => x.target === `bone:${hips}.y`) || (clip.tracks.push({ target: `bone:${hips}.y`, keys: [key(0, 0), key(clip.length, 0)] }), clip.tracks[clip.tracks.length - 1]);
    tr.modifiers = [...(tr.modifiers || []), { type: 'sine', amp: R(st.bounce * I.legLen), period: beat / I.fps / 1 }];
  }
  return clip;
}

function holdKeys(keys, holdFrac, trans, ease) {
  const out = [];
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i], n = keys[i + 1];
    out.push({ ...k, interp: 'step', ease: undefined });
    if (!n) break;
    const gap = n.f - k.f;
    const tf = Math.max(1, Math.min(trans || 3, Math.round(gap * (1 - holdFrac))));
    if (gap > tf + 0.5) out.push({ f: R(n.f - tf), v: k.v, ease });
    else out[out.length - 1] = { ...k, ease, interp: undefined };
  }
  return out.map((k) => { const c = { ...k }; if (c.ease === undefined) delete c.ease; if (c.interp === undefined) delete c.interp; return c; });
}

// ---------------------------------------------------------------------------------------
// in-betweening and secondary motion

/**
 * Make keys from pose A (frame f0) to pose B (frame f1). Poses are { channel: value }.
 * opts.spacing: an ease name or bezier (default 'inOut'); opts.breakdown: { at: 0..1 (time),
 * favor: 0..1 (how far toward B the breakdown pose is, default = at), offsets: { channel: delta } }
 * for the classic breakdown that is not a straight blend (head dips during a turn).
 */
export function inbetween(clip, poseA, poseB, f0, f1, opts = {}) {
  const spacing = opts.spacing || 'inOut';
  const bd = opts.breakdown;
  const channels = new Set([...Object.keys(poseA), ...Object.keys(poseB)]);
  for (const ch of channels) {
    const a = poseA[ch] ?? 0, b = poseB[ch] ?? a;
    const keys = [];
    if (typeof a !== 'number' || typeof b !== 'number') { keys.push({ f: f0, v: a }, { f: f1, v: b }); }
    else if (bd) {
      const fb = R(f0 + (f1 - f0) * (bd.at ?? 0.5));
      const favor = bd.favor ?? bd.at ?? 0.5;
      const vb = a + (b - a) * favor + (bd.offsets?.[ch] || 0);
      keys.push({ f: f0, v: R(a), ease: 'slowOut' }, { f: fb, v: R(vb), ease: 'slowIn' }, { f: f1, v: R(b) });
    } else keys.push({ f: f0, v: R(a), ease: spacing }, { f: f1, v: R(b) });
    setKeys(clip, ch, keys, { merge: true });
  }
  return clip;
}

/** Overlap / drag: each bone down a chain repeats its parent's rotation later and smaller. */
export function overlap(doc, clip, chain, opts = {}) {
  const delay = opts.delay ?? 2, decay = opts.decay ?? 0.6;
  const src = clip.tracks.find((t) => t.target === `bone:${chain[0]}.rotation`);
  if (!src || chain.length < 2) return clip;
  const len = clip.length || 1;
  for (let i = 1; i < chain.length; i++) {
    const target = `bone:${chain[i]}.rotation`;
    const existing = clip.tracks.find((t) => t.target === target);
    const k = [];
    const n = Math.min(240, Math.ceil(len));
    const step = Math.max(1, Math.round(n / 24));
    for (let f = 0; f <= n; f += step) {
      const lagged = clip.loop ? ((f - delay * i) % len + len) % len : Math.max(0, f - delay * i);
      const now = evalTrack(src, f, { fps: doc.fps }), then = evalTrack(src, lagged, { fps: doc.fps });
      // drag: the child lags, so it rotates back by the parent's change it has not caught up with
      const own = existing ? evalTrack(existing, f, { fps: doc.fps }) : 0;
      k.push({ f, v: R(own + (then - now) * Math.pow(decay, i - 1) * (opts.amount ?? 1)) });
    }
    if (clip.loop) k[k.length - 1] = { f: k[k.length - 1].f, v: k[0].v };
    setKeys(clip, target, k);
  }
  return clip;
}

/**
 * Follow-through settle after a key: overshoot past the value, then damp back.
 * opts: at (frame of the stop key, default the last key), overshoot (fraction of the move, 0.15),
 * frames (settle time, 8), bounces (2).
 */
export function settle(clip, target, opts = {}) {
  const tr = clip.tracks.find((t) => t.target === target);
  if (!tr || tr.keys.length < 2) return clip;
  const ks = tr.keys.slice().sort((a, b) => a.f - b.f);
  const i = opts.at != null ? ks.findIndex((k) => Math.abs(k.f - opts.at) < 0.5) : ks.length - 1;
  if (i <= 0) return clip;
  const stop = ks[i], prev = ks[i - 1];
  if (typeof stop.v !== 'number') return clip;
  const move = stop.v - prev.v, frames = opts.frames ?? 8, bounces = opts.bounces ?? 2;
  const out = ks.slice(0, i + 1);
  out[i] = { ...stop, v: R(stop.v + move * (opts.overshoot ?? 0.15)), ease: 'slowIn' };
  delete out[i].interp;
  let amp = move * (opts.overshoot ?? 0.15);
  for (let b = 1; b <= bounces; b++) {
    amp *= -0.45;
    out.push({ f: R(stop.f + (frames * b) / (bounces + 1)), v: R(stop.v + amp) });
  }
  out.push({ f: R(stop.f + frames), v: stop.v });
  for (const k of ks.slice(i + 1)) if (k.f > stop.f + frames) out.push(k);
  tr.keys = out;
  if (clip.length < stop.f + frames) clip.length = Math.ceil(stop.f + frames);
  return clip;
}

/** Replace (or merge into) a track's keys. */
export function setKeys(clip, target, keys, opts = {}) {
  let tr = clip.tracks.find((t) => t.target === target);
  if (!tr) { tr = { target, keys: [] }; clip.tracks.push(tr); }
  if (opts.merge) {
    const map = new Map(tr.keys.map((k) => [R(k.f), k]));
    for (const k of keys) map.set(R(k.f), k);
    tr.keys = [...map.values()].sort((a, b) => a.f - b.f);
  } else tr.keys = keys.slice().sort((a, b) => a.f - b.f);
  return tr;
}

/** Bake every track to one key per `every` frames (modifiers and stepping included). */
export function bake(doc, clip, every = 1) {
  for (const tr of clip.tracks) {
    const ks = [];
    for (let f = 0; f <= clip.length; f += every) {
      let t = f;
      if (clip.step > 1) t = Math.floor(f / clip.step) * clip.step;
      const v = evalTrack(tr, t, { fps: doc.fps });
      ks.push(typeof v === 'number' ? { f, v: R(v), interp: 'linear' } : { f, v });
    }
    tr.keys = ks; delete tr.modifiers;
  }
  clip.step = undefined;
  return clip;
}

/** Make a clip from a motion (optionally styled). */
export function makeMotion(doc, type, opts = {}) {
  const gen = MOTIONS[type];
  if (!gen) throw new Error(`unknown motion "${type}". Motions: ${Object.keys(MOTIONS).join(', ')}`);
  const m = gen(doc, opts);
  const clip = { id: opts.id || type, length: m.length, loop: opts.loop ?? m.loop, tracks: m.tracks };
  if (opts.style) applyStyle(doc, clip, opts.style);
  return clip;
}

/** Merge tracks of `src` into `dst` (src wins on the same channel unless mode 'add'). */
export function mergeClip(dst, src, mode = 'replace') {
  for (const tr of src.tracks) {
    const i = dst.tracks.findIndex((t) => t.target === tr.target);
    if (i < 0) { dst.tracks.push(tr); continue; }
    if (mode === 'add' && tr.keys.every((k) => typeof k.v === 'number')) {
      // bake the sum at the union of key times
      const a = dst.tracks[i];
      const times = [...new Set([...a.keys.map((k) => k.f), ...tr.keys.map((k) => k.f)])].sort((x, y) => x - y);
      const neutral = /scale/.test(tr.target) ? 1 : 0;
      a.keys = times.map((f) => ({ f, v: R(evalTrack(a, f) + evalTrack(tr, f) - neutral) }));
    } else dst.tracks[i] = tr;
  }
  dst.length = Math.max(dst.length || 0, src.length || 0);
  return dst;
}

export { normDeg };
