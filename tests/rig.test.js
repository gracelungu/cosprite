import { describe, it, expect } from 'vitest';
import { parseVector } from '../shared/vector/model.js';
import { parsePath } from '../shared/vector/geom.js';
import { applyOps, describe as describeRig } from '../shared/rig/api.js';
import { EASES, evalKeys, prepareKeys } from '../shared/rig/curves.js';
import { parseTarget, findClip } from '../shared/rig/clips.js';
import { prepareRig, evaluate, createPlayer } from '../shared/rig/evaluate.js';
import { boneTip } from '../shared/rig/skeleton.js';
import { STYLES, textToVisemes } from '../shared/rig/motion.js';
import { analyzeClip, lintRig } from '../shared/rig/analyze.js';

const near = (a, b, eps = 0.5) => Math.abs(a - b) < eps;

/** A small arm: shoulder at (100,100), upper arm and forearm 100 long each, pointing right. */
function armDoc() {
  const base = parseVector({
    width: 400, height: 300, fps: 24,
    nodes: [
      { type: 'path', id: 'sleeve', d: 'M100 100 L150 100 L200 100 L250 100 L300 100', fill: null, stroke: { paint: '#000', width: 10 } },
      { type: 'rect', id: 'hand', x: 290, y: 90, w: 20, h: 20, fill: '#f00' },
      { type: 'path', id: 'mouth', d: 'M0 0 L10 0 L20 0', fill: null, stroke: { paint: '#000', width: 2 } },
      { type: 'switch', id: 'eyes', active: 'open', children: [
        { type: 'rect', id: 'open', name: 'open', x: 0, y: 0, w: 4, h: 4 },
        { type: 'rect', id: 'shut', name: 'shut', x: 0, y: 0, w: 4, h: 1 },
      ] },
    ],
  });
  // bend the elbow slightly so the IK has a preferred side
  return applyOps(base, [
    { op: 'addBone', id: 'upper', head: [100, 100], tail: [200, 102] },
    { op: 'addBone', id: 'fore', parent: 'upper', head: [200, 102], tail: [300, 100] },
    { op: 'addBone', id: 'hand_ctrl', head: [300, 100], tail: [320, 100], control: true },
    { op: 'skin', node: 'sleeve', bones: ['upper', 'fore'] },
    { op: 'bind', node: 'hand', bone: 'fore' },
    { op: 'addIK', id: 'arm', bones: ['upper', 'fore'], target: 'hand_ctrl' },
    { op: 'addShape', node: 'mouth', name: 'smile', move: [[0, 0, -4], [2, 0, -4]] },
    { op: 'addParam', id: 'happy', min: 0, max: 1, default: 0, drive: [
      { target: 'shape:mouth.smile', factor: 1 },
      { target: 'switch:eyes', map: [[0, 'open'], [1, 'shut']] },
    ] },
  ]).doc;
}

describe('rig ops', () => {
  it('builds bones, skin, IK, shapes and params atomically', () => {
    const doc = armDoc();
    expect(doc.rig.bones.map((b) => b.id)).toEqual(['upper', 'fore', 'hand_ctrl']);
    const sleeve = doc.nodes.find((n) => n.id === 'sleeve');
    expect(sleeve.skin.bones).toEqual(['upper', 'fore']);
    expect(sleeve.skin.weights.length).toBe(5);
    expect(doc.nodes.find((n) => n.id === 'mouth').shapes.smile).toBeTruthy();
    const d = describeRig(doc);
    expect(d.ik[0]).toContain('upper→fore');
    expect(d.params[0]).toContain('happy');
  });

  it('rejects a bad batch without touching the document', () => {
    const doc = armDoc();
    const before = JSON.stringify(doc);
    expect(() => applyOps(doc, [{ op: 'addBone', id: 'extra', head: [0, 0], tail: [10, 0] }, { op: 'bind', node: 'nope', bone: 'upper' }])).toThrow(/op 1 \(bind\)/);
    expect(() => applyOps(doc, [{ op: 'addShape', node: 'mouth', name: 'bad', d: 'M0 0 L5 5' }])).toThrow(/same anchors/);
    expect(() => applyOps(doc, [{ op: 'frobnicate' }])).toThrow(/unknown op/);
    expect(JSON.stringify(doc)).toBe(before);
  });

  it('parses channel targets', () => {
    expect(parseTarget('bone:upper')).toEqual({ kind: 'bone', id: 'upper', prop: 'rotation' });
    expect(parseTarget('bone:upper.x')).toMatchObject({ prop: 'x' });
    expect(parseTarget('switch:eyes')).toMatchObject({ kind: 'switch', prop: 'active' });
    expect(parseTarget('nonsense')).toBeNull();
  });
});

describe('rig evaluation', () => {
  it('solves two-bone IK to a reachable target and reports reach', () => {
    const doc = armDoc();
    const ctx = prepareRig(doc);
    const pose = evaluate(ctx, { 'bone:hand_ctrl.x': -60, 'bone:hand_ctrl.y': 40 });
    const tip = boneTip(pose.world, doc.rig, 'fore');
    expect(near(tip[0], 240, 1)).toBe(true);
    expect(near(tip[1], 140, 1)).toBe(true);
    expect(pose.ik.arm.reached).toBe(true);
    // out of reach: the arm points at the target, fully extended, and says so
    const far = evaluate(ctx, { 'bone:hand_ctrl.x': 300 });
    expect(far.ik.arm.reached).toBe(false);
    const t2 = boneTip(far.world, doc.rig, 'fore');
    expect(near(Math.hypot(t2[0] - 100, t2[1] - 100), 200, 1)).toBe(true);
  });

  it('deforms skinned paths and moves bound nodes with their bone', () => {
    const doc = armDoc();
    const ctx = prepareRig(doc);
    const pose = evaluate(ctx, { 'bone:hand_ctrl.x': -60, 'bone:hand_ctrl.y': 40 });
    const pts = parsePath(pose.nodes.sleeve.docD)[0].pts;
    expect(near(pts[0].x, 100, 1) && near(pts[0].y, 100, 1)).toBe(true); // root stays put
    expect(near(pts[4].x, 240, 3) && near(pts[4].y, 140, 3)).toBe(true); // tip follows the hand
    const D = pose.deform('fore');
    expect(D).toBeTruthy();
    // the rest pose leaves everything where it was drawn
    const rest = evaluate(ctx, {});
    const restPts = parsePath(rest.nodes.sleeve.docD)[0].pts;
    expect(near(restPts[4].x, 300, 0.5)).toBe(true);
  });

  it('drives blend shapes and swaps from one parameter', () => {
    const doc = armDoc();
    const ctx = prepareRig(doc);
    const neutral = evaluate(ctx, {});
    expect(neutral.params.happy).toBe(0);
    expect(neutral.nodes.eyes.active).toBe('open');
    const happy = evaluate(ctx, { 'param:happy': 1 });
    expect(happy.nodes.eyes.active).toBe('shut');
    const m = parsePath(happy.nodes.mouth.d)[0].pts;
    expect(m[0].y).toBe(-4);
    expect(m[1].y).toBe(0);
    const half = evaluate(ctx, { 'param:happy': 0.5 });
    expect(parsePath(half.nodes.mouth.d)[0].pts[0].y).toBe(-2);
    // a parameter left at its default does not override a swap the clip keys itself
    expect(evaluate(ctx, { 'switch:eyes': 'shut' }).nodes.eyes.active).toBe('shut');
    expect(evaluate(ctx, { 'switch:eyes': 'shut', 'param:happy': 0 }).nodes.eyes.active).toBe('open');
    // params clamp to their range
    expect(evaluate(ctx, { 'param:happy': 5 }).params.happy).toBe(1);
  });

  it('springs lag behind and settle', () => {
    let doc = armDoc();
    doc = applyOps(doc, [
      { op: 'addSpring', id: 'flop', bones: ['fore'], stiffness: 120, damping: 8 },
      { op: 'removeClip', id: 'x' },
      { op: 'setKeys', clip: 'swing', target: 'bone:upper', keys: [{ f: 0, v: 0 }, { f: 4, v: 60, interp: 'step' }, { f: 60, v: 60 }] },
    ]).doc;
    doc.rig.ik = [];
    const clip = findClip(doc, 'swing');
    clip.loop = false;
    const player = createPlayer(doc, clip);
    const rot = (f) => player.frame(f).locals.fore.rotation;
    const rest = rot(0);
    const kick = Math.abs(rot(6) - rest);
    expect(kick).toBeGreaterThan(1); // the forearm lags when the shoulder snaps
    expect(Math.abs(rot(60) - rest)).toBeLessThan(kick); // and settles back
  });
});

describe('curves and timing', () => {
  it('interpolates keys with eases, step holds and bezier handles', () => {
    const ks = prepareKeys([{ f: 0, v: 0 }, { f: 10, v: 100 }]);
    expect(evalKeys(ks, -5)).toBe(0);
    expect(evalKeys(ks, 5)).toBeCloseTo(50, 5);
    expect(evalKeys(ks, 20)).toBe(100);
    const eased = prepareKeys([{ f: 0, v: 0, ease: 'inOut' }, { f: 10, v: 100 }]);
    expect(evalKeys(eased, 2)).toBeLessThan(20);
    expect(evalKeys(eased, 5)).toBeCloseTo(50, 0);
    const held = prepareKeys([{ f: 0, v: 0, interp: 'step' }, { f: 10, v: 100 }]);
    expect(evalKeys(held, 9)).toBe(0);
    expect(Object.keys(EASES)).toContain('snap');
  });

  it('turns text into a mouth shape sequence', () => {
    const seq = textToVisemes('Hello, Bob!');
    const shapes = seq.filter((s) => s.v !== 'rest').map((s) => s.v);
    expect(shapes.length).toBeGreaterThan(2);
    expect(shapes).toContain('MBP');
    expect(seq.some((s) => s.v === 'rest' && s.len >= 4)).toBe(true);
  });

  it('applies a studio style: limited TV holds poses on twos', () => {
    let doc = armDoc();
    doc = applyOps(doc, [
      { op: 'setKeys', clip: 'wave', target: 'bone:upper', keys: [{ f: 0, v: 0 }, { f: 12, v: 40 }, { f: 24, v: 0 }] },
      { op: 'style', clip: 'wave', style: 'limited-tv' },
    ]).doc;
    const clip = findClip(doc, 'wave');
    expect(clip.step).toBe(STYLES['limited-tv'].step);
    const player = createPlayer(doc, clip);
    const a = player.frame(4).locals.upper.rotation, b = player.frame(5).locals.upper.rotation;
    expect(a).toBe(b);
  });
});

describe('analysis', () => {
  it('lints a healthy rig without errors', () => {
    const errs = lintRig(armDoc()).filter((w) => w.level === 'error');
    expect(errs).toEqual([]);
  });

  it('reports timing and catches a pop', () => {
    let doc = armDoc();
    doc.rig.ik = [];
    doc = applyOps(doc, [
      { op: 'setKeys', clip: 'smooth', target: 'bone:upper', keys: [{ f: 0, v: 0, ease: 'inOut' }, { f: 24, v: 45, ease: 'inOut' }, { f: 48, v: 0 }] },
      { op: 'setKeys', clip: 'pop', target: 'bone:upper', keys: [{ f: 0, v: 0 }, { f: 23, v: 0 }, { f: 24, v: 120 }, { f: 48, v: 120 }] },
    ]).doc;
    findClip(doc, 'pop').loop = false;
    const smooth = analyzeClip(doc, 'smooth');
    expect(smooth.frames).toBe(48);
    expect(smooth.warnings.filter((w) => /pop/i.test(w.message || w.text || JSON.stringify(w)))).toEqual([]);
    const pop = analyzeClip(doc, 'pop');
    expect(JSON.stringify(pop.warnings)).toMatch(/pop|snap|jump/i);
  });
  it('measures a bone range across the ±180° seam without wrapping', () => {
    let doc = armDoc();
    doc.rig.ik = [];
    // the arm points right (0°); swing it to ±170°-ish so its world angle crosses 180°
    doc = applyOps(doc, [{ op: 'setKeys', clip: 'wrap', target: 'bone:upper', keys: [{ f: 0, v: 170 }, { f: 12, v: 190 }, { f: 24, v: 170 }] }]).doc;
    const r = analyzeClip(doc, 'wrap').bones.upper.range;
    expect(r).toBeGreaterThan(15);
    expect(r).toBeLessThan(25);
  });
});
