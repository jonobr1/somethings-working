import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { SpringSim, type SpringActionName } from './spring-sim';
import {
  createPoseBuffers,
  restPose,
  solidRatio,
  solvePose,
  type SpringRig,
} from './spring-rig';

/**
 * Bake simulated actions into keyframed clips so the rig works outside this
 * site: Blender, Spline, model-viewer, or any glTF player.
 */
export function bakeClip(
  rig: SpringRig,
  action: SpringActionName,
  { fps = 30, maxSeconds = 8, tail = 0.25 } = {},
): THREE.AnimationClip {
  const sim = new SpringSim({
    nodes: rig.options.bones,
    restLength: rig.options.height,
    solidRatio: solidRatio(rig.options),
  });
  sim.idleAmplitude = 0;
  sim.play(action);
  const pose = createPoseBuffers(sim.n);
  const times: number[] = [];
  const position = rig.joints.map(() => [] as number[]);
  const quaternion = rig.joints.map(() => [] as number[]);
  const scale = rig.joints.map(() => [] as number[]);

  const record = (time: number) => {
    solvePose(sim, pose);
    times.push(time);
    for (let i = 0; i < sim.n; i++) {
      position[i].push(...pose.position.subarray(i * 3, i * 3 + 3));
      quaternion[i].push(...pose.quaternion.subarray(i * 4, i * 4 + 4));
      scale[i].push(...pose.scale.subarray(i * 3, i * 3 + 3));
    }
  };

  let time = 0;
  let settled = 0;
  record(0);
  while (time < maxSeconds && settled < tail) {
    sim.step(1 / fps);
    time += 1 / fps;
    if (!sim.busy) settled += 1 / fps;
    record(time);
  }

  const tracks: THREE.KeyframeTrack[] = [];
  rig.joints.forEach((bone, i) => {
    tracks.push(new THREE.VectorKeyframeTrack(`${bone.name}.position`, times, position[i]));
    tracks.push(new THREE.QuaternionKeyframeTrack(`${bone.name}.quaternion`, times, quaternion[i]));
    tracks.push(new THREE.VectorKeyframeTrack(`${bone.name}.scale`, times, scale[i]));
  });
  return new THREE.AnimationClip(action, time, tracks);
}

export const EXPORT_ACTIONS: SpringActionName[] = ['push', 'pop', 'bounce', 'slinky', 'walk'];

/** Export the rigged coil plus baked clips as a binary glTF (.glb). */
export async function exportSpringGLB(rig: SpringRig): Promise<Blob> {
  const saved = rig.joints.map((b) => [b.position.clone(), b.quaternion.clone(), b.scale.clone()] as const);
  restPose(rig);
  rig.mesh.updateMatrixWorld(true);
  const animations = EXPORT_ACTIONS.map((action) => bakeClip(rig, action));
  const exporter = new GLTFExporter();
  try {
    const result = await exporter.parseAsync(rig.mesh, { binary: true, animations });
    return new Blob([result as ArrayBuffer], { type: 'model/gltf-binary' });
  } finally {
    rig.joints.forEach((bone, i) => {
      bone.position.copy(saved[i][0]);
      bone.quaternion.copy(saved[i][1]);
      bone.scale.copy(saved[i][2]);
    });
  }
}
