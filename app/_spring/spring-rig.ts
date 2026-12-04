import * as THREE from 'three';
import type { SpringSim } from './spring-sim';

/**
 * Geometry + skeleton for the Something's Working coil.
 *
 * The logomark is three loops of a helix seen from slightly above. Here it is
 * a true helix swept with a round wire, like a thick spaghetti noodle: solid,
 * with hemispherical tips. Proportions are fitted to the SVG mark (see
 * `spring-fit.ts`), with the end loops carried a little further round so the
 * top and bottom rings read as complete.
 *
 * Rig: a root bone with a flat list of joint bones stacked up the coil's
 * axis. Every vertex is skinned to the two joints nearest its height. Joints
 * can be posed anywhere (not just as a chain), which is what lets the coil
 * compress unevenly, arch over, and land on its other end.
 */

export interface CoilOptions {
  /** Number of turns. The logomark reads as three loops. */
  turns: number;
  /** Axial rest length. */
  height: number;
  /** Coil (helix) radius. */
  radius: number;
  /** Radius of the round wire. */
  wireRadius: number;
  /** Rings per full turn of the helix. */
  segmentsPerTurn: number;
  /** Vertices around the wire. */
  radialSegments: number;
  /** Joint bones up the axis. Must match the simulation's node count. */
  bones: number;
  /** Starting angle of the helix, radians. */
  phase: number;
  /** 1 for a right-handed helix, -1 for left-handed. */
  handedness: 1 | -1;
}

/**
 * Fitted to `public/brand/logomark.svg` (with `LOGOMARK_VIEW`) by
 * `fitLogomark()`: 3.019 turns, 1 unit tall, phase 3.459. Then:
 *  - the wire is a little thicker than the mark's stroke (0.028), for a
 *    thick-noodle feel;
 *  - both ends carry on round at the same pitch (bottom +0.056 turn, top
 *    +0.154) until, seen from the mark's angle, each tip stops one wire
 *    thickness short of the neighbouring loop, so the end rings read as
 *    complete. Hence the extra height and the shifted phase.
 */
export const DEFAULT_COIL: CoilOptions = {
  turns: 3.2288,
  height: 1.0696,
  radius: 0.371,
  wireRadius: 0.034,
  segmentsPerTurn: 220,
  radialSegments: 28,
  bones: 24,
  phase: 3.8107,
  handedness: -1,
};

/** Fully compressed joint spacing as a fraction of rest: coils touching. */
export function solidRatio(o: CoilOptions) {
  return Math.min(0.9, (2 * o.wireRadius) / (o.height / o.turns));
}

export interface SpringRig {
  mesh: THREE.SkinnedMesh;
  root: THREE.Bone;
  joints: THREE.Bone[];
  options: CoilOptions;
}

/** Length of the helix centreline. */
export function helixLength(o: Pick<CoilOptions, 'turns' | 'height' | 'radius'>) {
  return Math.hypot(2 * Math.PI * o.radius * o.turns, o.height);
}

/** Ring parameters along the helix, denser inside the end caps. */
function ringParameters(o: CoilOptions) {
  const total = Math.ceil(o.turns * o.segmentsPerTurn);
  // Each tip is a hemisphere: the cap is one wire radius long.
  const cap = o.wireRadius / helixLength(o);
  const capRings = 14;
  const ts: number[] = [];
  // Rings bunch up toward each tip, where the rounded profile turns fastest.
  const ease = (i: number) => 1 - Math.cos((i / capRings) * (Math.PI / 2));
  for (let i = 0; i <= capRings; i++) ts.push(cap * ease(i));
  for (let i = 1; i < total; i++) {
    const t = i / total;
    if (t > cap && t < 1 - cap) ts.push(t);
  }
  for (let i = capRings; i >= 0; i--) ts.push(1 - cap * ease(i));
  // Caps: first and last rings collapse to a point.
  return { ts, cap };
}

export function createCoilGeometry(options: Partial<CoilOptions> = {}) {
  const o = { ...DEFAULT_COIL, ...options };
  const { ts, cap } = ringParameters(o);
  const rings = ts.length;
  const sides = o.radialSegments;
  const omega = o.handedness * Math.PI * 2 * o.turns;

  const positions = new Float32Array(rings * sides * 3);
  // Exact normals: the cross-section is a circle perpendicular to the wire,
  // and each tip is a hemisphere one wire radius long. (Vertex normals
  // averaged over the collapsed tip rings pinch into a bright spot that
  // reads as a hole.)
  const normalArray = new Float32Array(rings * sides * 3);
  const skinIndex = new Uint16Array(rings * sides * 4);
  const skinWeight = new Float32Array(rings * sides * 4);
  const indices: number[] = [];

  const p = new THREE.Vector3();
  const tangent = new THREE.Vector3();
  const radial = new THREE.Vector3();
  const binormal = new THREE.Vector3();
  const v = new THREE.Vector3();
  const ring = new THREE.Vector3();

  for (let r = 0; r < rings; r++) {
    const t = ts[r];
    const angle = o.phase + omega * t;
    const h = o.height * t;
    p.set(o.radius * Math.cos(angle), h, o.radius * Math.sin(angle));
    tangent
      .set(-o.radius * Math.sin(angle) * omega, o.height, o.radius * Math.cos(angle) * omega)
      .normalize();
    radial.set(Math.cos(angle), 0, Math.sin(angle));
    binormal.crossVectors(tangent, radial).normalize();
    if (binormal.y < 0) binormal.negate();

    // Hemispherical tips: a circular profile that closes to a point.
    // x runs 0 → 1 from the base of the cap to the tip; (x, s) is on the unit circle.
    const d = Math.min(t, 1 - t);
    const x = d >= cap ? 0 : 1 - d / cap;
    const s = Math.sqrt(Math.max(0, 1 - x * x));
    const outward = t < 0.5 ? -1 : 1;

    // Skin to the two joints bracketing this ring's height.
    const along = t * (o.bones - 1);
    const i0 = Math.min(o.bones - 2, Math.floor(along));
    const w1 = along - i0;

    for (let j = 0; j < sides; j++) {
      const phi = (j / sides) * Math.PI * 2;
      ring.copy(radial).multiplyScalar(Math.cos(phi)).addScaledVector(binormal, Math.sin(phi));
      v.copy(p).addScaledVector(ring, o.wireRadius * s);
      const k = r * sides + j;
      positions.set([v.x, v.y, v.z], k * 3);
      ring.multiplyScalar(s).addScaledVector(tangent, outward * x).normalize();
      normalArray.set([ring.x, ring.y, ring.z], k * 3);
      skinIndex.set([i0, i0 + 1, 0, 0], k * 4);
      skinWeight.set([1 - w1, w1, 0, 0], k * 4);
    }
  }

  for (let r = 0; r < rings - 1; r++) {
    for (let j = 0; j < sides; j++) {
      const a = r * sides + j;
      const b = r * sides + ((j + 1) % sides);
      const c = (r + 1) * sides + j;
      const d = (r + 1) * sides + ((j + 1) % sides);
      if (o.handedness > 0) indices.push(a, c, b, b, c, d);
      else indices.push(a, b, c, b, d, c);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndex, 4));
  geometry.setAttribute('skinWeight', new THREE.BufferAttribute(skinWeight, 4));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();

  // Make sure triangles face outward regardless of handedness.
  const normals = geometry.getAttribute('normal') as THREE.BufferAttribute;
  const pos = geometry.getAttribute('position') as THREE.BufferAttribute;
  const mid = Math.floor(rings / 2) * sides;
  const t = ts[Math.floor(rings / 2)];
  const angle = o.phase + omega * t;
  const center = new THREE.Vector3(o.radius * Math.cos(angle), o.height * t, o.radius * Math.sin(angle));
  const out = new THREE.Vector3(pos.getX(mid), pos.getY(mid), pos.getZ(mid)).sub(center);
  const n0 = new THREE.Vector3(normals.getX(mid), normals.getY(mid), normals.getZ(mid));
  if (out.dot(n0) < 0) {
    const index = geometry.getIndex()!;
    for (let k = 0; k < index.count; k += 3) {
      const b = index.getX(k + 1);
      index.setX(k + 1, index.getX(k + 2));
      index.setX(k + 2, b);
    }
  }

  geometry.setAttribute('normal', new THREE.BufferAttribute(normalArray, 3));

  geometry.computeBoundingSphere();
  return { geometry, options: o };
}

export function createSpringRig(
  material: THREE.Material,
  options: Partial<CoilOptions> = {},
): SpringRig {
  const { geometry, options: o } = createCoilGeometry(options);
  const root = new THREE.Bone();
  root.name = 'spring_root';
  const joints: THREE.Bone[] = [];
  for (let i = 0; i < o.bones; i++) {
    const bone = new THREE.Bone();
    bone.name = `spring_joint_${String(i).padStart(2, '0')}`;
    bone.position.set(0, (o.height * i) / (o.bones - 1), 0);
    root.add(bone);
    joints.push(bone);
  }

  const mesh = new THREE.SkinnedMesh(geometry, material);
  mesh.name = 'somethings_working_spring';
  mesh.add(root);
  mesh.updateMatrixWorld(true);
  mesh.bind(new THREE.Skeleton(joints));
  // Bones travel far from the bind pose when walking or popping.
  mesh.frustumCulled = false;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return { mesh, root, joints, options: o };
}

/* -------------------------------------------------------------------------- */
/* Pose                                                                        */
/* -------------------------------------------------------------------------- */

export interface PoseBuffers {
  position: Float32Array;
  quaternion: Float32Array;
  scale: Float32Array;
}

export function createPoseBuffers(bones: number): PoseBuffers {
  return {
    position: new Float32Array(bones * 3),
    quaternion: new Float32Array(bones * 4),
    scale: new Float32Array(bones * 3),
  };
}

/**
 * Turn simulation state into joint transforms (root-local space).
 *
 * The backbone is a circular arc of the coil's current length, planted at
 * the bottom node and bending toward ±x by `bend` radians (0 = straight).
 * Each joint sits at its node's arc length along that backbone, rotated to
 * follow it. When the sim is `inverted` the rig's tip is the bottom node and
 * every joint is flipped, so a walking coil can land on either end.
 * Joints squeezed together bulge slightly; stretched ones slim down.
 * `twist` turns the coil about its own axis (radians) without turning the
 * direction it bends or walks in: the idle spin.
 */
export function solvePose(sim: SpringSim, out: PoseBuffers, bulge = 0.07, twist = 0) {
  const { n, u, spacing } = sim;
  const length = Math.max(1e-6, u[n - 1] - u[0]);
  const { bend, dir } = sim.bend;
  const radius = bend > 1e-4 ? length / bend : Infinity;
  const cosS = Math.cos(sim.spin);
  const sinS = Math.sin(sim.spin);
  const sy = Math.sin(sim.spin / 2);
  const cy = Math.cos(sim.spin / 2);
  // Twist about each joint's own Y (along the coil). A walk step keeps each
  // joint's Y physically where it was, so the twist stays continuous.
  const st = Math.sin(twist / 2);
  const ct = Math.cos(twist / 2);

  for (let i = 0; i < n; i++) {
    const node = sim.inverted ? n - 1 - i : i;
    const sigma = u[node] - u[0];
    let px: number, py: number, dx: number, dy: number;
    if (radius === Infinity) {
      px = 0;
      py = sigma;
      dx = 0;
      dy = 1;
    } else {
      const phi = sigma / radius;
      px = dir * radius * (1 - Math.cos(phi));
      py = radius * Math.sin(phi);
      dx = dir * Math.sin(phi);
      dy = Math.cos(phi);
    }
    // Joint Y axis runs base → tip; flip it when the tip is planted.
    const vx = sim.inverted ? -dx : dx;
    const vy = sim.inverted ? -dy : dy;
    const alpha = Math.atan2(-vx, vy);
    const sz = Math.sin(alpha / 2);
    const cz = Math.cos(alpha / 2);

    out.position[i * 3] = sim.x + px * cosS;
    out.position[i * 3 + 1] = u[0] + py;
    out.position[i * 3 + 2] = -px * sinS;

    // q = yaw(spin) * roll(alpha) * yaw(twist)
    const qx = sy * sz;
    const qy = sy * cz;
    const qz = cy * sz;
    const qw = cy * cz;
    out.quaternion[i * 4] = qx * ct - qz * st;
    out.quaternion[i * 4 + 1] = qy * ct + qw * st;
    out.quaternion[i * 4 + 2] = qz * ct + qx * st;
    out.quaternion[i * 4 + 3] = qw * ct - qy * st;

    // Local spacing → radial squash/stretch.
    const lo = node > 0 ? u[node] - u[node - 1] : u[1] - u[0];
    const hi = node < n - 1 ? u[node + 1] - u[node] : lo;
    const compression = Math.max(-2, Math.min(0.9, 1 - (lo + hi) / (2 * spacing)));
    const radial = 1 + bulge * compression;
    out.scale[i * 3] = radial;
    out.scale[i * 3 + 1] = 1;
    out.scale[i * 3 + 2] = radial;
  }
}

export function applyPose(rig: SpringRig, pose: PoseBuffers) {
  rig.joints.forEach((bone, i) => {
    bone.position.fromArray(pose.position, i * 3);
    bone.quaternion.fromArray(pose.quaternion, i * 4);
    bone.scale.fromArray(pose.scale, i * 3);
  });
}

/** Put every joint back in its bind pose. */
export function restPose(rig: SpringRig) {
  const { height, bones } = rig.options;
  rig.joints.forEach((bone, i) => {
    bone.position.set(0, (height * i) / (bones - 1), 0);
    bone.quaternion.identity();
    bone.scale.setScalar(1);
  });
}
