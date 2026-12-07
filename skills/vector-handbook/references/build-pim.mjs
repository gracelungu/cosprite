#!/usr/bin/env node
// Builds "Pim", a small rigged cartoon character, the way an agent would: draw the parts as a
// vector document, then rig and animate it with JSON ops. Run from the cosprite folder:
//   node samples/rig-demo/build-pim.mjs samples/rig-demo/pim.vector.json
import fs from 'node:fs';
import { parseVector, stringifyVector } from '../../shared/vector/model.js';
import { applyOps } from '../../shared/rig/api.js';

const out = process.argv[2] || 'samples/rig-demo/pim.vector.json';

// --- palette -------------------------------------------------------------------------------
const C = {
  line: '#1d1a24', skin: '#f2c49b', skinShade: '#d99f78', shirt: '#4f7cff', shirtShade: '#3b5fd1',
  pants: '#2b2d42', shoe: '#e85d4a', hair: '#3a2a4d', white: '#ffffff', mouth: '#5a1a2b', tongue: '#ef6f8a',
  wall: '#f4ecdf', floor: '#e3d3bd', shadow: '#00000022',
};
const ink = (w = 6) => ({ paint: C.line, width: w, cap: 'round', join: 'round' });
const limb = (color, w) => ({ paint: color, width: w, cap: 'round', join: 'round' });

// --- art, drawn in place at the setup pose (front view, ground at y = 980) -------------------
const mouthShape = (name, children) => ({ type: 'group', name, children });
const doc = parseVector({
  width: 1080, height: 1080, background: C.wall, fps: 24,
  nodes: [
    { type: 'group', id: 'set', name: 'Set', children: [
      { type: 'rect', id: 'floor', x: 0, y: 900, w: 1080, h: 180, fill: C.floor },
      { type: 'ellipse', id: 'shadow', cx: 540, cy: 982, rx: 150, ry: 18, fill: C.shadow },
    ] },
    // legs: rubber-hose strokes skinned to thigh/shin
    { type: 'path', id: 'leg_r', name: 'Leg R', d: 'M505 715 C503 780 500 800 500 840 C500 880 497 920 495 950', fill: null, stroke: limb(C.pants, 40) },
    { type: 'path', id: 'leg_l', name: 'Leg L', d: 'M575 715 C577 780 580 800 580 840 C580 880 583 920 585 950', fill: null, stroke: limb(C.pants, 40) },
    { type: 'path', id: 'shoe_r', name: 'Shoe R', d: 'M470 948 C470 930 500 928 512 940 C520 950 522 976 512 980 L440 980 C426 980 426 960 446 954 Z', fill: C.shoe, stroke: ink(5) },
    { type: 'path', id: 'shoe_l', name: 'Shoe L', d: 'M610 948 C610 930 580 928 568 940 C560 950 558 976 568 980 L640 980 C654 980 654 960 634 954 Z', fill: C.shoe, stroke: ink(5) },
    // torso and pants
    { type: 'path', id: 'pants', name: 'Pants', d: 'M470 670 L610 670 C618 700 616 728 596 738 L484 738 C464 728 462 700 470 670 Z', fill: C.pants, stroke: ink(5) },
    { type: 'path', id: 'torso', name: 'Shirt', d: 'M470 470 C500 455 580 455 610 470 C628 540 626 620 612 690 C580 700 500 700 468 690 C454 620 452 540 470 470 Z', fill: { type: 'linear', x1: 470, y1: 0, x2: 612, y2: 0, stops: [[0, C.shirtShade], [0.35, C.shirt], [1, C.shirt]] }, stroke: ink(6) },
    // arms: strokes skinned to upper arm/forearm, hands bound rigidly
    { type: 'rect', id: 'neck', name: 'Neck', x: 522, y: 405, w: 36, h: 70, rx: 10, fill: C.skinShade, stroke: ink(5) },
    // head
    { type: 'group', id: 'head', name: 'Head', children: [
      { type: 'ellipse', id: 'ear_r', name: 'Ear R', cx: 392, cy: 300, rx: 26, ry: 34, fill: C.skin, stroke: ink(6) },
      { type: 'ellipse', id: 'ear_l', name: 'Ear L', cx: 688, cy: 300, rx: 26, ry: 34, fill: C.skin, stroke: ink(6) },
      { type: 'path', id: 'face', name: 'Face', d: 'M540 140 C632 140 694 205 694 290 C694 380 630 432 540 432 C450 432 386 380 386 290 C386 205 448 140 540 140 Z', fill: { type: 'radial', cx: 510, cy: 250, r: 220, stops: [[0, '#f7d3b0'], [1, C.skin]] }, stroke: ink(7) },
      { type: 'group', id: 'features', name: 'Face features', children: [
        { type: 'group', id: 'brows', name: 'Brows', children: [
          { type: 'path', id: 'brow_r', d: 'M462 228 C478 214 500 212 516 220', fill: null, stroke: ink(9) },
          { type: 'path', id: 'brow_l', d: 'M564 220 C580 212 602 214 618 228', fill: null, stroke: ink(9) },
        ] },
        { type: 'switch', id: 'eyes', name: 'Eyes', active: 'open', children: [
          { type: 'group', name: 'open', children: [
            { type: 'ellipse', cx: 495, cy: 278, rx: 30, ry: 36, fill: C.white, stroke: ink(6) },
            { type: 'ellipse', cx: 585, cy: 278, rx: 30, ry: 36, fill: C.white, stroke: ink(6) },
            { type: 'group', id: 'pupils', name: 'Pupils', children: [
              { type: 'ellipse', cx: 500, cy: 284, rx: 11, ry: 13, fill: C.line },
              { type: 'ellipse', cx: 580, cy: 284, rx: 11, ry: 13, fill: C.line },
            ] },
          ] },
          { type: 'group', name: 'half', children: [
            { type: 'path', d: 'M465 278 C465 258 525 258 525 278 C525 300 510 314 495 314 C480 314 465 300 465 278 Z', fill: C.white, stroke: ink(6) },
            { type: 'path', d: 'M555 278 C555 258 615 258 615 278 C615 300 600 314 585 314 C570 314 555 300 555 278 Z', fill: C.white, stroke: ink(6) },
            { type: 'path', d: 'M463 280 L527 280', fill: null, stroke: ink(7) },
            { type: 'path', d: 'M553 280 L617 280', fill: null, stroke: ink(7) },
            { type: 'ellipse', cx: 500, cy: 292, rx: 10, ry: 9, fill: C.line },
            { type: 'ellipse', cx: 580, cy: 292, rx: 10, ry: 9, fill: C.line },
          ] },
          { type: 'group', name: 'closed', children: [
            { type: 'path', d: 'M466 284 C480 298 510 298 524 284', fill: null, stroke: ink(7) },
            { type: 'path', d: 'M556 284 C570 298 600 298 614 284', fill: null, stroke: ink(7) },
          ] },
        ] },
        { type: 'path', id: 'nose', name: 'Nose', d: 'M540 300 C556 312 560 330 546 338 C540 341 532 340 528 336', fill: null, stroke: ink(6) },
        { type: 'switch', id: 'mouth', name: 'Mouth', active: 'rest', children: [
          mouthShape('rest', [{ type: 'path', d: 'M508 366 C524 380 556 380 572 366', fill: null, stroke: ink(7) }]),
          mouthShape('A', [
            { type: 'path', d: 'M502 356 C520 350 560 350 578 356 C578 392 562 410 540 410 C518 410 502 392 502 356 Z', fill: C.mouth, stroke: ink(6) },
            { type: 'path', d: 'M516 396 C526 384 554 384 564 396 C556 406 524 406 516 396 Z', fill: C.tongue },
          ]),
          mouthShape('E', [
            { type: 'path', d: 'M500 358 C524 352 556 352 580 358 C574 384 558 392 540 392 C522 392 506 384 500 358 Z', fill: C.mouth, stroke: ink(6) },
            { type: 'path', d: 'M506 361 C526 356 554 356 574 361 L571 370 C552 366 528 366 509 370 Z', fill: C.white },
          ]),
          mouthShape('O', [{ type: 'ellipse', cx: 540, cy: 374, rx: 20, ry: 25, fill: C.mouth, stroke: ink(6) }]),
          mouthShape('U', [{ type: 'ellipse', cx: 540, cy: 372, rx: 12, ry: 14, fill: C.mouth, stroke: ink(6) }]),
          mouthShape('MBP', [{ type: 'path', d: 'M514 370 C528 366 552 366 566 370', fill: null, stroke: ink(9) }]),
          mouthShape('FV', [
            { type: 'path', d: 'M510 366 C524 360 556 360 570 366 C562 380 518 380 510 366 Z', fill: C.mouth, stroke: ink(6) },
            { type: 'rect', x: 522, y: 360, w: 36, h: 9, rx: 3, fill: C.white },
          ]),
          mouthShape('L', [
            { type: 'path', d: 'M504 358 C524 352 556 352 576 358 C572 386 558 396 540 396 C522 396 508 386 504 358 Z', fill: C.mouth, stroke: ink(6) },
            { type: 'path', d: 'M522 368 C530 360 550 360 558 368 C552 376 528 376 522 368 Z', fill: C.tongue },
          ]),
          mouthShape('WQ', [{ type: 'ellipse', cx: 540, cy: 370, rx: 9, ry: 10, fill: C.mouth, stroke: ink(6) }]),
          mouthShape('etc', [
            { type: 'path', d: 'M508 360 C526 356 554 356 572 360 C566 378 554 384 540 384 C526 384 514 378 508 360 Z', fill: C.mouth, stroke: ink(6) },
            { type: 'path', d: 'M512 362 C530 358 550 358 568 362 L566 368 C550 365 530 365 514 368 Z', fill: C.white },
          ]),
        ] },
      ] },
    ] },
    // arms in front of the head so a raised hand reads
    { type: 'path', id: 'arm_r', name: 'Arm R', d: 'M474 490 C455 530 440 560 432 600 C425 640 418 670 415 700', fill: null, stroke: limb(C.shirt, 30) },
    { type: 'path', id: 'arm_l', name: 'Arm L', d: 'M606 490 C625 530 640 560 648 600 C655 640 662 670 665 700', fill: null, stroke: limb(C.shirt, 30) },
    { type: 'ellipse', id: 'hand_r', name: 'Hand R', cx: 413, cy: 718, rx: 24, ry: 26, fill: C.skin, stroke: ink(5) },
    { type: 'ellipse', id: 'hand_l', name: 'Hand L', cx: 667, cy: 718, rx: 24, ry: 26, fill: C.skin, stroke: ink(5) },
    // hair tufts on top (separate so springs can swing them)
    { type: 'group', id: 'hair', name: 'Hair', children: [
      { type: 'path', id: 'tuft_a', d: 'M500 150 C490 120 470 100 440 92', fill: null, stroke: limb(C.hair, 22) },
      { type: 'path', id: 'tuft_b', d: 'M540 144 C545 110 548 80 560 50', fill: null, stroke: limb(C.hair, 24) },
      { type: 'path', id: 'tuft_c', d: 'M580 150 C595 122 615 108 645 104', fill: null, stroke: limb(C.hair, 22) },
    ] },
  ],
});

// --- rig, as JSON ops -------------------------------------------------------------------------
const ops = [
  { op: 'autoRig', facing: 'front', landmarks: {
    ground: 980, hips: [540, 700], chest: [540, 470], neck: [540, 430], headTop: [540, 140],
    shoulder_r: [474, 490], elbow_r: [432, 600], wrist_r: [415, 700], hand_r: [412, 740],
    shoulder_l: [606, 490], elbow_l: [648, 600], wrist_l: [665, 700], hand_l: [668, 740],
    hip_r: [505, 715], knee_r: [500, 840], ankle_r: [495, 950], toe_r: [450, 975],
    hip_l: [575, 715], knee_l: [580, 840], ankle_l: [585, 950], toe_l: [630, 975],
  } },
  // hair strands: two-bone chains with springs for follow-through
  { op: 'addBone', id: 'hair_a1', parent: 'head', head: [500, 150], tail: [470, 108] },
  { op: 'addBone', id: 'hair_a2', parent: 'hair_a1', head: [470, 108], tail: [440, 92] },
  { op: 'addBone', id: 'hair_b1', parent: 'head', head: [540, 144], tail: [546, 96] },
  { op: 'addBone', id: 'hair_b2', parent: 'hair_b1', head: [546, 96], tail: [560, 50] },
  { op: 'addBone', id: 'hair_c1', parent: 'head', head: [580, 150], tail: [608, 116] },
  { op: 'addBone', id: 'hair_c2', parent: 'hair_c1', head: [608, 116], tail: [645, 104] },
  { op: 'addSpring', id: 'hair_a', bones: ['hair_a1', 'hair_a2'], stiffness: 140, damping: 8, inertia: 0.35 },
  { op: 'addSpring', id: 'hair_b', bones: ['hair_b1', 'hair_b2'], stiffness: 110, damping: 7, inertia: 0.4 },
  { op: 'addSpring', id: 'hair_c', bones: ['hair_c1', 'hair_c2'], stiffness: 140, damping: 8, inertia: 0.35 },
  // bind and skin the art
  { op: 'bind', node: 'head', bone: 'head' },
  { op: 'bind', node: 'neck', bone: 'neck' },
  { op: 'bind', node: 'pants', bone: 'hips' },
  { op: 'skin', node: 'torso', bones: ['spine', 'hips'], power: 3 },
  { op: 'skin', node: 'arm_r', bones: ['upperarm_r', 'forearm_r'] },
  { op: 'skin', node: 'arm_l', bones: ['upperarm_l', 'forearm_l'] },
  { op: 'bind', node: 'hand_r', bone: 'hand_r' },
  { op: 'bind', node: 'hand_l', bone: 'hand_l' },
  { op: 'skin', node: 'leg_r', bones: ['thigh_r', 'shin_r'] },
  { op: 'skin', node: 'leg_l', bones: ['thigh_l', 'shin_l'] },
  { op: 'bind', node: 'shoe_r', bone: 'foot_r' },
  { op: 'bind', node: 'shoe_l', bone: 'foot_l' },
  { op: 'skin', node: 'tuft_a', bones: ['hair_a1', 'hair_a2'] },
  { op: 'skin', node: 'tuft_b', bones: ['hair_b1', 'hair_b2'] },
  { op: 'skin', node: 'tuft_c', bones: ['hair_c1', 'hair_c2'] },
  // the control rig: one number moves many parts
  { op: 'addParam', id: 'head_turn', min: -1, max: 1, default: 0, drive: [
    { target: 'node:features.x', map: [[-1, -34], [0, 0], [1, 34]] },
    { target: 'node:ear_l.x', map: [[-1, -14], [0, 0], [1, 16]] },
    { target: 'node:ear_r.x', map: [[-1, -16], [0, 0], [1, 14]] },
    { target: 'node:pupils.x', map: [[-1, -8], [0, 0], [1, 8]] },
    { target: 'bone:head.rotation', map: [[-1, 3], [0, 0], [1, -3]] },
  ] },
  { op: 'addParam', id: 'brows', min: -1, max: 1, default: 0, drive: [{ target: 'node:brows.y', map: [[-1, 8], [0, 0], [1, -16]] }] },
  { op: 'addParam', id: 'look_x', min: -1, max: 1, default: 0, drive: [{ target: 'node:pupils.x', map: [[-1, -12], [0, 0], [1, 12]] }] },
  { op: 'setRoles', roles: { face: {
    blink: { target: 'switch:eyes.active', open: 'open', half: 'half', closed: 'closed' },
    mouth: { target: 'switch:mouth.active', visemes: { rest: 'rest', A: 'A', E: 'E', O: 'O', U: 'U', MBP: 'MBP', FV: 'FV', L: 'L', WQ: 'WQ', etc: 'etc' } },
    brows: 'param:brows', turn: 'param:head_turn',
  } } },
  // --- animation: library motions with style presets
  { op: 'motion', clip: 'idle', type: 'idle', style: 'full' },
  { op: 'motion', clip: 'idle', type: 'blink', mode: 'add', length: 72 },
  { op: 'motion', clip: 'walk', type: 'walk', style: 'full', length: 24 },
  { op: 'motion', clip: 'walk', type: 'blink', mode: 'add', length: 24, minGap: 3, maxGap: 4 },
  { op: 'motion', clip: 'wave', type: 'wave', side: 'r', style: 'snappy', length: 60, waves: 3 },
  { op: 'motion', clip: 'wave', type: 'blink', mode: 'add', length: 60, seed: 4 },
  { op: 'motion', clip: 'take', type: 'take', style: 'snappy' },
  { op: 'motion', clip: 'talk_tv', type: 'talk', text: "Okay. So here's the thing. I built a rig, and it animates itself!", style: 'limited-tv' },
  { op: 'motion', clip: 'talk_tv', type: 'idle', mode: 'add', amount: 0.6 },
  { op: 'motion', clip: 'talk_tv', type: 'blink', mode: 'add', seed: 9 },
  { op: 'style', clip: 'talk_tv', style: 'limited-tv' },
  { op: 'motion', clip: 'talk_full', type: 'talk', text: "Okay. So here's the thing. I built a rig, and it animates itself!" },
  { op: 'motion', clip: 'talk_full', type: 'idle', mode: 'add', amount: 1 },
  { op: 'motion', clip: 'talk_full', type: 'blink', mode: 'add', seed: 9 },
  { op: 'style', clip: 'talk_full', style: 'full' },
  // a head turn that reads, built from the param plus a dipping breakdown
  { op: 'motion', clip: 'look', type: 'headTurn', to: 1, length: 14 },
  { op: 'setKeys', clip: 'look', target: 'param:head_turn', keys: [{ f: 0, v: 0, ease: 'inOut' }, { f: 10, v: 1 }, { f: 40, v: 1, ease: 'inOut' }, { f: 52, v: -1 }, { f: 80, v: -1, ease: 'inOut' }, { f: 92, v: 0 }] },
  { op: 'setKeys', clip: 'look', target: 'bone:head.rotation', keys: [{ f: 0, v: 0 }, { f: 5, v: 5 }, { f: 10, v: 0 }, { f: 40, v: 0 }, { f: 46, v: 6 }, { f: 52, v: 0 }, { f: 80, v: 0 }, { f: 86, v: 5 }, { f: 92, v: 0 }] },
  { op: 'setKeys', clip: 'look', target: 'param:brows', keys: [{ f: 0, v: 0 }, { f: 12, v: 0.6, ease: 'overshoot' }, { f: 40, v: 0.4 }, { f: 54, v: -0.6, ease: 'snap' }, { f: 80, v: -0.5 }, { f: 94, v: 0 }] },
  { op: 'motion', clip: 'look', type: 'blink', mode: 'add', length: 96, seed: 2 },
];

const { doc: rigged, problems } = applyOps(doc, ops);
const look = rigged.clips.find((c) => c.id === 'look'); look.length = 96; look.loop = true;
if (problems.length) console.warn(problems.join('\n'));
fs.writeFileSync(out, stringifyVector(rigged));
console.log(`wrote ${out}: ${rigged.rig.bones.length} bones, ${rigged.clips.length} clips (${rigged.clips.map((c) => c.id).join(', ')})`);
