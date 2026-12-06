// The evaluation pipeline: channels -> parameters/drivers -> bone pose -> FK -> IK -> constraints
// -> springs -> deformation -> per-node overrides ready for the SVG renderer.
import { sortBones, setupLocals, posedLocals, computeWorld, solve, BONE_CHANNELS } from './skeleton.js';
import { applyDrivers, parseTarget, sampleClip, sampleLayers, findClip } from './clips.js';
import { deformMatrices, blendShapes, skinContours } from './deform.js';
import { stepSprings, createPhysicsState } from './physics.js';
import { parsePath, writePath, transformContours, mul, IDENTITY } from '../vector/geom.js';
import { localMatrix } from '../vector/model.js';

/** Precompute what does not change between frames. Call again after editing the document. */
export function prepareRig(doc) {
  const rig = doc.rig || { bones: [] };
  rig.bones = rig.bones || [];
  const order = sortBones(rig.bones);
  const setupL = setupLocals(rig);
  const setupW = computeWorld(rig, setupL, order);
  // rest world matrix of every node, and which nodes have shapes/skins
  const restWorld = {};
  const skinned = [], shaped = [];
  const walk = (nodes, parentM) => nodes.forEach((n) => {
    const m = mul(parentM, localMatrix(n));
    restWorld[n.id] = m;
    if (n.type === 'path' && n.skin && n.skin.weights) skinned.push(n);
    else if (n.type === 'path' && n.shapes) shaped.push(n);
    if (n.children) walk(n.children, m);
  });
  walk(doc.nodes || [], IDENTITY);
  const parentWorld = {};
  const walkP = (nodes, parentM) => nodes.forEach((n) => { parentWorld[n.id] = parentM; if (n.children) walkP(n.children, restWorld[n.id]); });
  walkP(doc.nodes || [], IDENTITY);
  const nodesById = {};
  const walkN = (nodes) => nodes.forEach((n) => { nodesById[n.id] = n; if (n.children) walkN(n.children); });
  walkN(doc.nodes || []);
  return { doc, rig, order, setupL, setupW, restWorld, parentWorld, skinned, shaped, nodesById, baseContours: {} };
}

/**
 * Evaluate one pose from channel values. `physics` (optional) is a state from
 * createPhysicsState(); pass the same state frame after frame to simulate springs.
 */
export function evaluate(ctx, channelsIn, opts = {}) {
  const { doc, rig, order } = ctx;
  const { channels, params } = applyDrivers(rig, channelsIn || {});
  // gather bone offsets, ik overrides, node overrides
  const offsets = {}, ikO = {}, nodeCh = {}, shapes = {}, switches = {};
  for (const [target, v] of Object.entries(channels)) {
    const t = parseTarget(target);
    if (!t) continue;
    if (t.kind === 'bone' && BONE_CHANNELS.includes(t.prop) && typeof v === 'number') (offsets[t.id] ||= {})[t.prop] = v;
    else if (t.kind === 'ik' && typeof v === 'number') (ikO[t.id] ||= {})[t.prop] = v;
    else if (t.kind === 'node') (nodeCh[t.id] ||= {})[t.prop] = v;
    else if (t.kind === 'shape' && typeof v === 'number') (shapes[t.id] ||= {})[t.prop] = v;
    else if (t.kind === 'switch') switches[t.id] = v;
  }
  const L = posedLocals(rig, offsets);
  const W = computeWorld(rig, L, order);
  const ik = solve(rig, W, L, order, ikO);
  if (opts.physics && (rig.springs || []).length) stepSprings(rig, W, L, order, opts.physics, 1 / (doc.fps || 24));
  const D = deformMatrices(ctx.setupW, W);

  const nodes = {};
  for (const [id, ch] of Object.entries(nodeCh)) {
    const n = ctx.nodesById[id]; if (!n) continue;
    const o = (nodes[id] ||= {});
    const t = { ...(n.transform || {}) };
    let touched = false;
    for (const p of ['x', 'y', 'rotation']) if (typeof ch[p] === 'number') { t[p] = (t[p] || 0) + ch[p]; touched = true; }
    for (const p of ['scaleX', 'scaleY']) if (typeof ch[p] === 'number') { t[p] = (t[p] ?? 1) * ch[p]; touched = true; }
    if (touched) o.transform = t;
    if (ch.opacity != null) o.opacity = Math.max(0, Math.min(1, Number(ch.opacity)));
    if (ch.visible != null) o.visible = typeof ch.visible === 'number' ? ch.visible >= 0.5 : !!ch.visible;
  }
  for (const [id, v] of Object.entries(switches)) { if (ctx.nodesById[id]) (nodes[id] ||= {}).active = v; }
  const base = (n) => ctx.baseContours[n.id] || (ctx.baseContours[n.id] = parsePath(n.d));
  for (const n of ctx.shaped) {
    const w = shapes[n.id];
    if (!w) continue;
    (nodes[n.id] ||= {}).d = writePath(blendShapes(base(n), n.shapes, w));
  }
  for (const n of ctx.skinned) {
    const local = n.shapes && shapes[n.id] ? blendShapes(base(n), n.shapes, shapes[n.id]) : base(n);
    const docC = transformContours(local, ctx.restWorld[n.id]);
    (nodes[n.id] ||= {}).docD = writePath(skinContours(docC, n.skin, D));
  }
  return { nodes, deform: (bone) => D[bone], world: W, locals: L, D, params, channels, ik };
}

/**
 * A player evaluates frames of a clip (or a stack of layers) in order, simulating springs.
 * source: a clip id/object, or a function f -> layers ([{ clip, time, weight, mode, mask }]).
 * Random access re-simulates from the start (with a pre-roll for looping clips so springs start
 * settled).
 */
export function createPlayer(doc, source, opts = {}) {
  const ctx = prepareRig(doc);
  const clip = typeof source === 'function' ? null : typeof source === 'string' ? findClip(doc, source) : source;
  const hasSprings = (ctx.rig.springs || []).length > 0;
  const channelsAt = (f) => {
    if (typeof source === 'function') return sampleLayers(doc, source(f), { fps: doc.fps });
    if (!clip) return {};
    return sampleClip(clip, f, { fps: doc.fps });
  };
  const preroll = opts.preroll ?? (clip && clip.loop ? clip.length : 0);
  let state = null, last = null;
  const reset = () => {
    state = createPhysicsState(); state.fresh = true; last = null;
    for (let f = -preroll; f < 0; f++) { evaluate(ctx, channelsAt(f), { physics: state }); last = f; }
  };
  const step = clip && clip.step > 1 ? clip.step : 1;
  const frame = (f) => {
    // limited animation: hold the whole pose (springs included) for `step` frames
    if (step > 1) f = Math.floor(f / step) * step;
    if (!hasSprings) return evaluate(ctx, channelsAt(f));
    if (state == null || last == null || f <= last || f - last > 600) reset();
    let pose;
    const start = last == null ? Math.min(0, f) : last + 1;
    for (let k = start; k <= f; k++) { pose = evaluate(ctx, channelsAt(k), { physics: state }); last = k; }
    return pose;
  };
  return { ctx, clip, frame, length: clip ? clip.length : opts.length || 48 };
}
