// Spring chains: overlap, drag and follow-through from physics.
//
// Each bone in a spring chain has a simulated world angle that chases the angle the animation
// wants (its parent's simulated angle plus its animated local rotation) like a damped spring,
// pushed around by its pivot's acceleration (inertia) and gravity. Fixed time step, so a given
// frame always simulates the same way.
//
// spring: { id, bones: [ids root..tip], stiffness = 150 (1/s²), damping = 10 (1/s),
//           gravity = 0 (px/s², down), inertia = 1, mix = 1, limit = 80 (max degrees of lag) }
import { computeWorld, angleOf, normDeg, boneHead } from './skeleton.js';
import { DEG } from '../vector/geom.js';

export function createPhysicsState() { return { bones: {}, frame: null }; }

/**
 * Advance the springs by one frame and write the simulated rotations into the local pose L
 * (in place), recomputing W. `dt` is seconds per frame.
 */
export function stepSprings(rig, W, L, order, state, dt, substeps = 4) {
  const springs = rig.springs || [];
  if (!springs.length) return;
  const byId = new Map(rig.bones.map((b) => [b.id, b]));
  for (const sp of springs) {
    const k = sp.stiffness ?? 150, c = sp.damping ?? 10, g = sp.gravity ?? 0, inert = sp.inertia ?? 1, mix = sp.mix ?? 1, limit = sp.limit ?? 80;
    if (!mix) continue;
    const targets = sp.bones.map((id) => (L[id] ? L[id].rotation : 0)); // animated local rotations
    const h = dt / substeps;
    for (let i = 0; i < sp.bones.length; i++) {
      const id = sp.bones[i];
      const b = byId.get(id); if (!b || !W[id]) continue;
      const head = boneHead(W, id);
      const parentAngle = b.parent && W[b.parent] ? angleOf(W[b.parent]) : 0;
      const want = parentAngle + targets[i];
      let st = state.bones[id];
      if (!st) st = state.bones[id] = { a: want, w: 0, head, vel: [0, 0] };
      // pivot velocity and acceleration, measured once per frame (the pivot only moves between frames)
      const vel = [(head[0] - st.head[0]) / dt, (head[1] - st.head[1]) / dt];
      const acc = state.fresh ? [0, 0] : [(vel[0] - st.vel[0]) / dt, (vel[1] - st.vel[1]) / dt];
      st.head = head; st.vel = vel;
      const len = Math.max(4, (b.length || 10) * 0.5);
      for (let s = 0; s < substeps; s++) {
        const n = [-Math.sin(st.a * DEG), Math.cos(st.a * DEG)]; // direction of increasing angle
        const accInertia = ((-(acc[0] * n[0] + acc[1] * n[1]) / len) * inert) / DEG;
        const accGravity = ((g * n[1]) / len) / DEG;
        const alpha = k * normDeg(want - st.a) - c * st.w + accInertia + accGravity;
        st.w += alpha * h;
        st.a += st.w * h;
        const lag = normDeg(st.a - want);
        if (Math.abs(lag) > limit) { st.a = want + Math.sign(lag) * limit; st.w *= 0.3; }
      }
      const local = normDeg(st.a - parentAngle);
      L[id].rotation = targets[i] + normDeg(local - targets[i]) * mix;
      Object.assign(W, computeWorld(rig, L, order));
    }
  }
  state.fresh = false;
}
