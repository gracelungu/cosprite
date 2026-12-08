// The rig API: a list of JSON operations applied atomically to a vector document. This is the
// surface a model drives (through `bin/rig.mjs apply`, or by importing this module).
//
//   const { doc, results } = applyOps(doc, [
//     { op: 'autoRig', landmarks: { ... } },
//     { op: 'bind', node: 'head-group', bone: 'head' },
//     { op: 'motion', clip: 'walk', type: 'walk', style: 'full' },
//   ]);
//
// Every op validates its input and throws `op 3 (bind): unknown bone "hed"` style errors; on any
// error nothing is changed.
import { cloneVector, findNodeRef, walk, validateVector } from '../vector/model.js';
import { parsePath, writePath, transformContours, mul, IDENTITY, apply } from '../vector/geom.js';
import { localMatrix } from '../vector/model.js';
import { sortBones, setupLocals, computeWorld, localFromHeadTail, solveTwoBone, angleOf } from './skeleton.js';
import { autoWeights } from './deform.js';
import { makeMotion, mergeClip, applyStyle, inbetween, overlap, settle, setKeys, bake, STYLES, MOTIONS } from './motion.js';
import { parseTarget, findClip, listChannels } from './clips.js';
import { EASES } from './curves.js';

const R = (n) => Math.round(n * 100) / 100;

function rigOf(doc) {
  if (!doc.rig) doc.rig = { bones: [] };
  doc.rig.bones ||= [];
  return doc.rig;
}
function boneById(rig, id) { return rig.bones.find((b) => b.id === id); }
function needBone(rig, id, what = 'bone') { if (!boneById(rig, id)) throw new Error(`unknown ${what} "${id}"`); return boneById(rig, id); }
function setupWorld(rig) { return computeWorld(rig, setupLocals(rig), sortBones(rig.bones)); }

/** Rest world matrix of a node (document space). */
function nodeWorld(doc, id) {
  let found = null;
  const go = (ns, m) => ns.some((n) => { const mm = mul(m, localMatrix(n)); if (n.id === id) { found = mm; return true; } return n.children ? go(n.children, mm) : false; });
  go(doc.nodes, IDENTITY);
  return found || IDENTITY;
}

function clipOf(doc, id, create = false, opts = {}) {
  doc.clips ||= [];
  let c = findClip(doc, id);
  if (!c && create) { c = { id, length: opts.length || 48, loop: opts.loop ?? true, tracks: [] }; doc.clips.push(c); }
  if (!c) throw new Error(`unknown clip "${id}"`);
  return c;
}

export const OPS = {
  /** { id, parent?, head: [x,y], tail: [x,y] } in document space, or local { x, y, rotation, length }. control: true for handles. */
  addBone(doc, o) {
    const rig = rigOf(doc);
    if (!o.id) throw new Error('addBone needs an id');
    if (boneById(rig, o.id)) throw new Error(`bone "${o.id}" already exists`);
    if (o.parent) needBone(rig, o.parent, 'parent bone');
    let local;
    if (o.head) {
      const W = setupWorld(rig);
      const tail = o.tail || [o.head[0] + (o.length || 20), o.head[1]];
      local = localFromHeadTail(o.head, tail, o.parent ? W[o.parent] : IDENTITY);
    } else local = { x: o.x || 0, y: o.y || 0, rotation: o.rotation || 0, length: o.length ?? 20 };
    const b = { id: o.id, parent: o.parent || null, x: R(local.x), y: R(local.y), rotation: R(local.rotation), length: R(local.length) };
    if (o.control) b.control = true;
    if (o.name) b.name = o.name;
    rig.bones.push(b);
    return b.id;
  },
  setBone(doc, o) {
    const b = needBone(rigOf(doc), o.id);
    for (const k of ['x', 'y', 'rotation', 'length', 'scaleX', 'scaleY', 'name', 'control']) if (o[k] !== undefined) b[k] = o[k];
    if (o.parent !== undefined) { if (o.parent) needBone(doc.rig, o.parent, 'parent bone'); b.parent = o.parent; sortBones(doc.rig.bones); }
    return b.id;
  },
  removeBone(doc, o) {
    const rig = rigOf(doc);
    const b = needBone(rig, o.id);
    for (const c of rig.bones) if (c.parent === b.id) c.parent = b.parent;
    rig.bones = rig.bones.filter((x) => x !== b);
    return b.id;
  },
  /** Bind a node (and everything inside it) rigidly to a bone. */
  bind(doc, o) {
    needBone(rigOf(doc), o.bone);
    const n = findNodeRef(doc, o.node); if (!n) throw new Error(`unknown node "${o.node}"`);
    n.bone = o.bone;
    return n.id;
  },
  unbind(doc, o) { const n = findNodeRef(doc, o.node); if (!n) throw new Error(`unknown node "${o.node}"`); delete n.bone; delete n.skin; return n.id; },
  /** Skin a path to bones. auto: true computes weights (bones defaults to all non-control bones). */
  skin(doc, o) {
    const rig = rigOf(doc);
    const n = findNodeRef(doc, o.node); if (!n) throw new Error(`unknown node "${o.node}"`);
    if (n.type !== 'path') throw new Error(`skin needs a path node; "${n.id}" is a ${n.type} (convert shapes with toPath first)`);
    const ids = o.bones || rig.bones.filter((b) => !b.control).map((b) => b.id);
    const bones = ids.map((id) => needBone(rig, id));
    if (o.weights) {
      const count = parsePath(n.d).reduce((s, c) => s + c.pts.length, 0);
      if (o.weights.length !== count) throw new Error(`skin weights need ${count} rows (one per anchor), got ${o.weights.length}`);
      n.skin = { bones: ids, weights: o.weights };
    } else {
      const docC = transformContours(parsePath(n.d), nodeWorld(doc, n.id));
      n.skin = autoWeights(docC, bones, setupWorld(rig), o);
    }
    delete n.bone;
    return n.id;
  },
  addIK(doc, o) {
    const rig = rigOf(doc);
    if (!o.id || !o.bones || o.bones.length < 2) throw new Error('addIK needs id and at least two bones');
    o.bones.forEach((b) => needBone(rig, b));
    if (typeof o.target === 'string') needBone(rig, o.target, 'target bone');
    rig.ik ||= [];
    rig.ik = rig.ik.filter((x) => x.id !== o.id);
    const ik = { id: o.id, bones: o.bones, target: o.target, bend: o.bend ?? 1, mix: o.mix ?? 1 };
    if (o.bend == null && o.bones.length === 2) ik.bend = pickBend(rig, ik);
    rig.ik.push(ik);
    return ik.id;
  },
  addConstraint(doc, o) {
    const rig = rigOf(doc);
    if (!['aim', 'limit', 'copy', 'transform'].includes(o.type)) throw new Error('constraint type must be aim, limit, copy or transform');
    needBone(rig, o.bone);
    if (o.type !== 'limit' && typeof (o.target ?? o.source) === 'string') needBone(rig, o.target ?? o.source, 'target bone');
    const { op, ...c } = o;
    rig.constraints ||= [];
    rig.constraints.push(c);
    return c.type + ':' + c.bone;
  },
  addSpring(doc, o) {
    const rig = rigOf(doc);
    if (!o.id || !o.bones?.length) throw new Error('addSpring needs id and bones');
    o.bones.forEach((b) => needBone(rig, b));
    const { op, ...s } = o;
    rig.springs = (rig.springs || []).filter((x) => x.id !== s.id).concat([s]);
    return s.id;
  },
  /** { id, min, max, default, drive: [{ target, map: [[in, out], ...] } | { target, factor, offset }] } */
  addParam(doc, o) {
    const rig = rigOf(doc);
    if (!o.id) throw new Error('addParam needs an id');
    for (const d of o.drive || []) if (!parseTarget(d.target)) throw new Error(`bad drive target "${d.target}"`);
    const { op, ...p } = o;
    rig.params = (rig.params || []).filter((x) => x.id !== p.id).concat([{ min: -1, max: 1, default: 0, ...p }]);
    return p.id;
  },
  /** A blend shape: { node, name, d } (same anchors as the path) or { node, name, move: [[index, dx, dy], ...] }. */
  addShape(doc, o) {
    const n = findNodeRef(doc, o.node); if (!n) throw new Error(`unknown node "${o.node}"`);
    if (n.type !== 'path') throw new Error('blend shapes need a path node');
    const base = parsePath(n.d);
    let target;
    if (o.d) target = parsePath(o.d);
    else if (o.move) {
      target = base.map((c) => ({ closed: c.closed, pts: c.pts.map((p) => ({ ...p })) }));
      const flat = target.flatMap((c) => c.pts);
      for (const [i, dx, dy] of o.move) { const p = flat[i]; if (!p) throw new Error(`anchor ${i} does not exist`); p.x += dx; p.y += dy; p.ix += dx; p.iy += dy; p.ox += dx; p.oy += dy; }
    } else throw new Error('addShape needs d or move');
    const same = target.length === base.length && target.every((c, i) => c.pts.length === base[i].pts.length);
    if (!same) throw new Error(`shape "${o.name}" must have the same anchors as the path (${base.map((c) => c.pts.length).join('+')})`);
    n.shapes = { ...(n.shapes || {}), [o.name]: writePath(target) };
    return `${n.id}.${o.name}`;
  },
  setRoles(doc, o) { const rig = rigOf(doc); rig.roles = { ...(rig.roles || {}), ...o.roles }; return 'roles'; },
  addClip(doc, o) {
    doc.clips ||= [];
    if (!o.id) throw new Error('addClip needs an id');
    doc.clips = doc.clips.filter((c) => c.id !== o.id);
    doc.clips.push({ id: o.id, length: o.length || 48, loop: o.loop ?? true, ...(o.step ? { step: o.step } : {}), tracks: o.tracks || [] });
    return o.id;
  },
  removeClip(doc, o) { doc.clips = (doc.clips || []).filter((c) => c.id !== o.id); return o.id; },
  /** { clip, target, keys: [{ f, v, ease?, interp? }], merge?, modifiers? } */
  setKeys(doc, o) {
    const c = clipOf(doc, o.clip, true);
    if (!parseTarget(o.target)) throw new Error(`bad target "${o.target}"`);
    const tr = setKeys(c, o.target, o.keys || [], { merge: !!o.merge });
    if (o.modifiers) tr.modifiers = o.modifiers;
    for (const k of tr.keys) if (k.ease && typeof k.ease === 'string' && !EASES[k.ease]) throw new Error(`unknown ease "${k.ease}". Eases: ${Object.keys(EASES).join(', ')}`);
    const end = Math.max(...tr.keys.map((k) => k.f));
    if (end > c.length) c.length = Math.ceil(end);
    return o.target;
  },
  /** Apply a library motion: { clip, type, style?, mode?: 'replace'|'add'|'new', ...motion options } */
  motion(doc, o) {
    const id = o.clip || o.type;
    const { op, clip: _c, type, mode, ...opts } = o;
    const made = makeMotion(doc, type, { ...opts, id });
    doc.clips ||= [];
    const existing = findClip(doc, id);
    if (!existing || mode === 'new') { doc.clips = doc.clips.filter((c) => c.id !== id); doc.clips.push(made); }
    else mergeClip(existing, made, mode === 'add' ? 'add' : 'replace');
    return id;
  },
  style(doc, o) { applyStyle(doc, clipOf(doc, o.clip), o.style); return o.clip; },
  inbetween(doc, o) { inbetween(clipOf(doc, o.clip, true), o.from || {}, o.to || {}, o.f0 ?? 0, o.f1 ?? 12, o); return o.clip; },
  overlap(doc, o) { o.chain.forEach((b) => needBone(rigOf(doc), b)); overlap(doc, clipOf(doc, o.clip), o.chain, o); return o.clip; },
  settle(doc, o) { settle(clipOf(doc, o.clip), o.target, o); return o.clip; },
  bake(doc, o) { bake(doc, clipOf(doc, o.clip), o.every || 1); return o.clip; },
  /** Build a biped skeleton, IK legs and roles from landmark points (document space). */
  autoRig(doc, o) { return autoRigBiped(doc, o); },
};

/** Choose the bend direction that keeps the setup pose as it is. */
function pickBend(rig, ik) {
  const order = sortBones(rig.bones);
  const L0 = setupLocals(rig);
  const W0 = computeWorld(rig, L0, order);
  const tipB = (() => { const b = boneById(rig, ik.bones[1]); return apply(W0[b.id], b.length || 0, 0); })();
  let best = 1, bestErr = Infinity;
  for (const bend of [1, -1]) {
    const L = setupLocals(rig), W = computeWorld(rig, L, order);
    solveTwoBone(rig, W, L, { ...ik, bend }, tipB, order);
    const err = Math.abs(L[ik.bones[0]].rotation - L0[ik.bones[0]].rotation) + Math.abs(L[ik.bones[1]].rotation - L0[ik.bones[1]].rotation);
    if (err < bestErr) { bestErr = err; best = bend; }
  }
  return best;
}

/** Bend sign that moves the knee away from the body's centre line when the foot lifts. */
function kneeOutward(rig, ik, centerX) {
  const order = sortBones(rig.bones);
  let best = ik.bend, bestX = -Infinity;
  for (const bend of [1, -1]) {
    const L = setupLocals(rig), W = computeWorld(rig, L, order);
    const b = boneById(rig, ik.bones[1]);
    const [tx, ty] = apply(W[b.id], b.length || 0, 0);
    const lift = (boneById(rig, ik.bones[0]).length + b.length) * 0.25;
    solveTwoBone(rig, W, L, { ...ik, bend }, [tx, ty - lift], order);
    const knee = [W[b.id][4], W[b.id][5]];
    const out = Math.abs(knee[0] - centerX);
    if (out > bestX) { bestX = out; best = bend; }
  }
  return best;
}

/**
 * landmarks (document space): ground (y), hips, chest, neck (base of the head), headTop,
 * shoulder_l/elbow_l/wrist_l/hand_l, hip_l/knee_l/ankle_l/toe_l and the same with _r.
 * Optional: facing ('front' | 'side'), prefix for bone ids. Missing limbs are skipped.
 */
export function autoRigBiped(doc, o) {
  const L = o.landmarks || o;
  const need = (k) => { if (!L[k]) throw new Error(`autoRig needs landmark "${k}"`); return L[k]; };
  const rig = rigOf(doc);
  const hips = need('hips'), chest = need('chest');
  const ground = L.ground ?? Math.max(L.ankle_l?.[1] ?? 0, L.ankle_r?.[1] ?? 0, hips[1]);
  const add = (id, parent, head, tail, extra = {}) => OPS.addBone(doc, { id, parent, head, tail, ...extra });
  const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  add('root', null, [hips[0], ground], [hips[0] + 60, ground], { control: true });
  add('hips', 'root', hips, mid(hips, chest));
  add('spine', 'hips', mid(hips, chest), chest);
  const roles = { root: 'root', hips: 'hips', spine: ['spine'], ground, facing: o.facing || L.facing || 'front' };
  if (L.neck) {
    add('neck', 'spine', chest, L.neck);
    roles.neck = 'neck';
    if (L.headTop) { add('head', 'neck', L.neck, L.headTop); roles.head = 'head'; }
  }
  for (const s of ['l', 'r']) {
    if (L['shoulder_' + s] && L['elbow_' + s] && L['wrist_' + s]) {
      const parent = 'spine';
      add('upperarm_' + s, parent, L['shoulder_' + s], L['elbow_' + s]);
      add('forearm_' + s, 'upperarm_' + s, L['elbow_' + s], L['wrist_' + s]);
      const arm = ['upperarm_' + s, 'forearm_' + s];
      if (L['hand_' + s]) { add('hand_' + s, 'forearm_' + s, L['wrist_' + s], L['hand_' + s]); arm.push('hand_' + s); }
      roles['arm_' + s] = arm;
    }
    if (L['hip_' + s] && L['knee_' + s] && L['ankle_' + s]) {
      add('thigh_' + s, 'hips', L['hip_' + s], L['knee_' + s]);
      add('shin_' + s, 'thigh_' + s, L['knee_' + s], L['ankle_' + s]);
      const leg = ['thigh_' + s, 'shin_' + s];
      const toe = L['toe_' + s];
      if (toe) { add('foot_' + s, 'shin_' + s, L['ankle_' + s], toe); leg.push('foot_' + s); }
      roles['leg_' + s] = leg;
      if (o.ik !== false) {
        const a = L['ankle_' + s];
        add('foot_ctrl_' + s, 'root', a, [a[0] + 30, a[1]], { control: true });
        OPS.addIK(doc, { id: 'leg_' + s, bones: ['thigh_' + s, 'shin_' + s], target: 'foot_ctrl_' + s });
        if ((o.facing || L.facing || 'front') === 'front') {
          // a straight front-view leg has no natural bend: make the knee go outward when it bends
          const ik = rig.ik.find((x) => x.id === 'leg_' + s);
          ik.bend = kneeOutward(rig, ik, hips[0]);
        }
        roles['foot_ctrl_' + s] = 'foot_ctrl_' + s;
        if (toe) {
          // keep the foot level with its control while the shin turns
          const W = setupWorld(rig);
          OPS.addConstraint(doc, { type: 'copy', bone: 'foot_' + s, target: 'foot_ctrl_' + s, offset: R(angleOf(W['foot_' + s]) - angleOf(W['foot_ctrl_' + s])) });
        }
      }
    }
  }
  rig.roles = { ...(rig.roles || {}), ...roles };
  return 'biped';
}

/** Apply ops to a copy of the document. Returns { doc, results, problems }. Throws with the op index on error. */
export function applyOps(doc, ops) {
  const next = cloneVector(doc);
  const results = [];
  (Array.isArray(ops) ? ops : [ops]).forEach((o, i) => {
    const fn = OPS[o && o.op];
    if (!fn) throw new Error(`op ${i}: unknown op "${o && o.op}". Ops: ${Object.keys(OPS).join(', ')}`);
    try { results.push(fn(next, o)); }
    catch (e) { throw new Error(`op ${i} (${o.op}): ${e.message}`); }
  });
  return { doc: next, results, problems: validateVector(next) };
}

/** A compact description of a rigged document for a model to read. */
export function describe(doc) {
  const rig = doc.rig || { bones: [] };
  const nodes = [];
  walk(doc.nodes || [], (n, p, i, depth) => { nodes.push(`${'  '.repeat(depth)}${n.type} ${n.id}${n.name ? ` "${n.name}"` : ''}${n.bone ? ` → bone ${n.bone}` : ''}${n.skin ? ` skinned(${n.skin.bones.length})` : ''}${n.shapes ? ` shapes[${Object.keys(n.shapes).join(',')}]` : ''}${n.type === 'switch' ? ` active=${n.active ?? n.children[0]?.name ?? n.children[0]?.id}` : ''}`); });
  return {
    size: [doc.width, doc.height], fps: doc.fps,
    nodes,
    bones: rig.bones.map((b) => `${b.id}${b.parent ? ` ← ${b.parent}` : ''}${b.control ? ' (control)' : ''} len ${b.length}`),
    roles: rig.roles || {},
    ik: (rig.ik || []).map((k) => `${k.id}: ${k.bones.join('→')} to ${typeof k.target === 'string' ? k.target : JSON.stringify(k.target)} bend ${k.bend}`),
    constraints: rig.constraints || [], springs: (rig.springs || []).map((s) => `${s.id}: ${s.bones.join('→')}`),
    params: (rig.params || []).map((p) => `${p.id} [${p.min}..${p.max}] drives ${(p.drive || []).map((d) => d.target).join(', ')}`),
    clips: (doc.clips || []).map((c) => `${c.id}: ${c.length}f${c.loop ? ' loop' : ''}${c.step ? ` on ${c.step}s` : ''}${c.style ? ` style ${c.style}` : ''}, ${c.tracks.length} tracks`),
    channels: listChannels(doc).length,
    motions: Object.keys(MOTIONS), styles: Object.keys(STYLES),
  };
}
