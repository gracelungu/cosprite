// Skeleton: bones, forward kinematics, inverse kinematics and constraints.
//
// Coordinates are document units with y pointing down (like SVG). Angles are degrees; a positive
// rotation turns clockwise on screen. Each bone has a local setup pose relative to its parent's
// bone frame (x along the parent bone): { x, y, rotation, scaleX, scaleY, length }. A pose adds
// offsets: rotation and x/y are added, scale multiplies.
import { mul, apply, invert, IDENTITY, DEG } from '../vector/geom.js';

export const BONE_CHANNELS = ['rotation', 'x', 'y', 'scaleX', 'scaleY'];

/** Local matrix of a bone: T(x,y) R(rotation) S(scaleX, scaleY). */
export function boneLocal(l) {
  const r = (l.rotation || 0) * DEG, c = Math.cos(r), s = Math.sin(r);
  const sx = l.scaleX ?? 1, sy = l.scaleY ?? 1;
  return [c * sx, s * sx, -s * sy, c * sy, l.x || 0, l.y || 0];
}

export const angleOf = (m) => Math.atan2(m[1], m[0]) / DEG;
export const normDeg = (a) => { a = ((a + 180) % 360 + 360) % 360 - 180; return a; };
export const lerpAngle = (a, b, t) => a + normDeg(b - a) * t;

/** Bones sorted parents first. Throws on unknown parents or cycles. */
export function sortBones(bones) {
  const byId = new Map(bones.map((b) => [b.id, b]));
  const out = [], state = new Map();
  const visit = (b) => {
    const s = state.get(b.id);
    if (s === 2) return; if (s === 1) throw new Error(`bone cycle at "${b.id}"`);
    state.set(b.id, 1);
    if (b.parent) { const p = byId.get(b.parent); if (!p) throw new Error(`bone "${b.id}" has unknown parent "${b.parent}"`); visit(p); }
    state.set(b.id, 2); out.push(b);
  };
  bones.forEach(visit);
  return out;
}

/**
 * Convert a bone given in document space ({ head: [x,y], tail: [x,y] }) to local setup values,
 * given the parent's world matrix. Returns { x, y, rotation, length }.
 */
export function localFromHeadTail(head, tail, parentWorld = IDENTITY) {
  const inv = invert(parentWorld);
  const [hx, hy] = apply(inv, head[0], head[1]);
  const [tx, ty] = apply(inv, tail[0], tail[1]);
  return { x: hx, y: hy, rotation: Math.atan2(ty - hy, tx - hx) / DEG, length: Math.hypot(tx - hx, ty - hy) };
}

/** The setup pose's local values for each bone. */
export function setupLocals(rig) {
  const L = {};
  for (const b of rig.bones || []) L[b.id] = { x: b.x || 0, y: b.y || 0, rotation: b.rotation || 0, scaleX: b.scaleX ?? 1, scaleY: b.scaleY ?? 1 };
  return L;
}

/** Apply channel offsets ({ id: { rotation, x, y, scaleX, scaleY } }) to setup locals. */
export function posedLocals(rig, offsets = {}) {
  const L = setupLocals(rig);
  for (const [id, o] of Object.entries(offsets)) {
    const l = L[id]; if (!l) continue;
    if (o.rotation) l.rotation += o.rotation;
    if (o.x) l.x += o.x;
    if (o.y) l.y += o.y;
    if (o.scaleX != null) l.scaleX *= o.scaleX;
    if (o.scaleY != null) l.scaleY *= o.scaleY;
  }
  return L;
}

/** Forward kinematics: world matrix per bone from local values. */
export function computeWorld(rig, locals, order = sortBones(rig.bones || [])) {
  const W = {};
  for (const b of order) {
    const local = boneLocal(locals[b.id]);
    W[b.id] = b.parent ? mul(W[b.parent], local) : local;
  }
  return W;
}

export const boneHead = (W, id) => [W[id][4], W[id][5]];
export function boneTip(W, rig, id) {
  const b = rig.bones.find((x) => x.id === id);
  return apply(W[id], b ? b.length || 0 : 0, 0);
}

/** Set a bone's local rotation so its world angle becomes `worldDeg` (given its parent's world). */
function setWorldAngle(rig, W, L, id, worldDeg) {
  const b = rig.bones.find((x) => x.id === id);
  const parentAngle = b && b.parent ? angleOf(W[b.parent]) : 0;
  L[id].rotation = normDeg(worldDeg - parentAngle);
}

// ---------------------------------------------------------------------------------------
// IK

/**
 * Two-bone IK (thigh/shin, upper arm/forearm). Rotates bones[0] and bones[1] so the tip of
 * bones[1] reaches `target` (document space). `bend` is 1 or -1 (which way the joint points).
 * `mix` blends with the FK pose. Returns { reached, distance, reach }.
 */
export function solveTwoBone(rig, W, L, ik, target, order) {
  const [a, b] = ik.bones;
  const A = rig.bones.find((x) => x.id === a), B = rig.bones.find((x) => x.id === b);
  if (!A || !B) return { reached: false };
  const mix = ik.mix ?? 1;
  const bend = (ik.bend ?? 1) >= 0 ? 1 : -1;
  const pA = boneHead(W, a);
  const pB = boneHead(W, b);
  const pT = boneTip(W, rig, b);
  const l1 = Math.hypot(pB[0] - pA[0], pB[1] - pA[1]);
  const l2 = Math.hypot(pT[0] - pB[0], pT[1] - pB[1]);
  const dx = target[0] - pA[0], dy = target[1] - pA[1];
  const reach = l1 + l2;
  let d = Math.hypot(dx, dy);
  const reached = d <= reach + Math.max(0.5, reach * 0.002) && d >= Math.abs(l1 - l2) - 0.5;
  d = Math.max(Math.abs(l1 - l2) + 1e-4, Math.min(reach - 1e-4, d));
  const base = Math.atan2(dy, dx);
  const cosA = (l1 * l1 + d * d - l2 * l2) / (2 * l1 * d);
  const angA = base - bend * Math.acos(Math.max(-1, Math.min(1, cosA)));
  const elbow = [pA[0] + Math.cos(angA) * l1, pA[1] + Math.sin(angA) * l1];
  const angB = Math.atan2(pA[1] + Math.sin(base) * d - elbow[1], pA[0] + Math.cos(base) * d - elbow[0]);
  // current world angles of the segments (head A -> head B, head B -> tip B)
  const curA = Math.atan2(pB[1] - pA[1], pB[0] - pA[0]) / DEG;
  const curB = Math.atan2(pT[1] - pB[1], pT[0] - pB[0]) / DEG;
  const fkA = angleOf(W[a]), fkB = angleOf(W[b]);
  // rotate bone A by the change of its segment angle, then recompute and do the same for B
  const newA = lerpAngle(fkA, fkA + normDeg(angA / DEG - curA), mix);
  setWorldAngle(rig, W, L, a, newA);
  Object.assign(W, computeWorld(rig, L, order));
  const pB2 = boneHead(W, b), pT2 = boneTip(W, rig, b);
  const curB2 = Math.atan2(pT2[1] - pB2[1], pT2[0] - pB2[0]) / DEG;
  const fkB2 = angleOf(W[b]);
  const wantB = Math.atan2(pA[1] + Math.sin(base) * d - pB2[1], pA[0] + Math.cos(base) * d - pB2[0]) / DEG;
  setWorldAngle(rig, W, L, b, lerpAngle(fkB2, fkB2 + normDeg(wantB - curB2), mix));
  void curB; void fkB; void angB;
  Object.assign(W, computeWorld(rig, L, order));
  return { reached, distance: Math.hypot(dx, dy), reach };
}

/** FABRIK for chains of any length. Rotates every bone in `ik.bones` (root first). */
export function solveChain(rig, W, L, ik, target, order, iterations = 16) {
  const ids = ik.bones;
  const pts = ids.map((id) => boneHead(W, id));
  pts.push(boneTip(W, rig, ids[ids.length - 1]));
  const lens = [];
  for (let i = 0; i < ids.length; i++) lens.push(Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]));
  const root = pts[0].slice();
  const total = lens.reduce((s, x) => s + x, 0);
  const dist = Math.hypot(target[0] - root[0], target[1] - root[1]);
  const mix = ik.mix ?? 1;
  const P = pts.map((p) => p.slice());
  if (dist >= total) {
    const ux = (target[0] - root[0]) / dist, uy = (target[1] - root[1]) / dist;
    for (let i = 1; i < P.length; i++) { P[i][0] = P[i - 1][0] + ux * lens[i - 1]; P[i][1] = P[i - 1][1] + uy * lens[i - 1]; }
  } else {
    for (let it = 0; it < iterations; it++) {
      P[P.length - 1] = target.slice();
      for (let i = P.length - 2; i >= 0; i--) { const dx = P[i][0] - P[i + 1][0], dy = P[i][1] - P[i + 1][1], d = Math.hypot(dx, dy) || 1; P[i] = [P[i + 1][0] + (dx / d) * lens[i], P[i + 1][1] + (dy / d) * lens[i]]; }
      P[0] = root.slice();
      for (let i = 1; i < P.length; i++) { const dx = P[i][0] - P[i - 1][0], dy = P[i][1] - P[i - 1][1], d = Math.hypot(dx, dy) || 1; P[i] = [P[i - 1][0] + (dx / d) * lens[i - 1], P[i - 1][1] + (dy / d) * lens[i - 1]]; }
      const e = P[P.length - 1];
      if (Math.hypot(e[0] - target[0], e[1] - target[1]) < 0.01) break;
    }
  }
  for (let i = 0; i < ids.length; i++) {
    const h = boneHead(W, ids[i]);
    const t = i + 1 < ids.length ? boneHead(W, ids[i + 1]) : boneTip(W, rig, ids[i]);
    const cur = Math.atan2(t[1] - h[1], t[0] - h[0]) / DEG;
    const want = Math.atan2(P[i + 1][1] - P[i][1], P[i + 1][0] - P[i][0]) / DEG;
    const fk = angleOf(W[ids[i]]);
    setWorldAngle(rig, W, L, ids[i], lerpAngle(fk, fk + normDeg(want - cur), mix));
    Object.assign(W, computeWorld(rig, L, order));
  }
  return { reached: dist <= total, distance: dist, reach: total };
}

/** Where an IK or aim target is: a bone's head, or a fixed [x, y]. */
export function targetPoint(W, t) {
  if (Array.isArray(t)) return t;
  if (typeof t === 'string' && W[t]) return boneHead(W, t);
  if (t && typeof t === 'object' && t.bone && W[t.bone]) return apply(W[t.bone], t.x || 0, t.y || 0);
  return null;
}

// ---------------------------------------------------------------------------------------
// Constraints: aim, limit, copy, transform. Applied in list order after IK.

export function applyConstraint(rig, W, L, c, order) {
  const mix = c.mix ?? 1;
  if (!mix || !L[c.bone]) return;
  if (c.type === 'aim') {
    const p = targetPoint(W, c.target); if (!p) return;
    const h = boneHead(W, c.bone);
    const want = Math.atan2(p[1] - h[1], p[0] - h[0]) / DEG + (c.offset || 0);
    const fk = angleOf(W[c.bone]);
    setWorldAngle(rig, W, L, c.bone, lerpAngle(fk, want, mix));
  } else if (c.type === 'limit') {
    const r = L[c.bone].rotation;
    const lo = c.min ?? -180, hi = c.max ?? 180;
    L[c.bone].rotation = r + (Math.max(lo, Math.min(hi, r)) - r) * mix;
  } else if (c.type === 'copy') {
    const src = c.target; if (!W[src]) return;
    if (c.rotation !== false) {
      const want = angleOf(W[src]) + (c.offset || 0);
      const fk = angleOf(W[c.bone]);
      setWorldAngle(rig, W, L, c.bone, lerpAngle(fk, want, mix));
    }
    if (c.position) {
      const b = rig.bones.find((x) => x.id === c.bone);
      const parentInv = b.parent ? invert(W[b.parent]) : IDENTITY;
      const [x, y] = apply(parentInv, W[src][4], W[src][5]);
      L[c.bone].x += (x - L[c.bone].x) * mix; L[c.bone].y += (y - L[c.bone].y) * mix;
    }
  } else if (c.type === 'transform') {
    // dst channel += (src local channel - src setup) * factor
    const src = L[c.source]; if (!src) return;
    const setup = (rig.bones.find((x) => x.id === c.source) || {});
    const from = c.from || 'rotation', to = c.to || 'rotation';
    const base = from === 'scaleX' || from === 'scaleY' ? (setup[from] ?? 1) : (setup[from] || 0);
    const delta = (src[from] - base) * (c.factor ?? 1) + (c.offset || 0);
    if (to === 'scaleX' || to === 'scaleY') L[c.bone][to] *= 1 + delta * mix; else L[c.bone][to] += delta * mix;
  }
  Object.assign(W, computeWorld(rig, L, order));
}

/** Run IK solvers then constraints. `ikState` may override mix/bend per solver. Returns IK reports. */
export function solve(rig, W, L, order, ikOverrides = {}) {
  const reports = {};
  for (const ik of rig.ik || []) {
    const o = ikOverrides[ik.id] || {};
    const solver = { ...ik, ...(o.mix != null ? { mix: o.mix } : {}), ...(o.bend != null ? { bend: o.bend } : {}) };
    if (!(solver.mix ?? 1)) continue;
    const p = targetPoint(W, ik.target);
    if (!p) continue;
    reports[ik.id] = ik.bones.length === 2 ? solveTwoBone(rig, W, L, solver, p, order) : solveChain(rig, W, L, solver, p, order);
  }
  for (const c of rig.constraints || []) applyConstraint(rig, W, L, c, order);
  return reports;
}
