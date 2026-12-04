import type * as THREE_NS from 'three';
import { restPose, type SpringRig } from './spring-rig';

/**
 * The logomark view: where the 3D coil has to sit, and how it has to be
 * seen, for its silhouette to match `public/brand/logomark.svg`.
 *
 * The mark is close to an orthographic drawing (every loop is the same size),
 * so the pose uses an orthographic camera. Placement is in the SVG's own
 * viewBox units, which means a stage sized like the SVG (or any box, with the
 * mark "contained" in it) shows the coil exactly where the SVG would draw.
 *
 * The numbers come from `fitLogomark()` in `spring-fit.ts` (dev only), which
 * renders the coil's silhouette and maximises its overlap with the SVG.
 */

export const LOGOMARK_VIEWBOX = { width: 64, height: 72.24 } as const;

export interface LogomarkView {
  /** Camera elevation above the coil's equator, degrees. */
  elevation: number;
  /** Camera roll about its view axis, degrees (positive turns the image clockwise). */
  roll: number;
  /** ViewBox units per world unit. */
  scale: number;
  /** Where the point `axisHeight` up the coil's axis lands, in viewBox units (y down). */
  centerX: number;
  centerY: number;
  /** Height up the coil's axis (from its base, at rest) that lands on the centre. */
  axisHeight: number;
  /**
   * Lean of the stack: loops slide sideways (x) and toward the camera (z) by
   * this much per unit of height above `axisHeight`, staying level, like a
   * leaning slinky.
   */
  shearX: number;
  shearZ: number;
}

/** Fitted against the Figma logomark (node 29:1125). See README, "Fit". */
export const LOGOMARK_VIEW: LogomarkView = {
  elevation: 31.61,
  roll: 18.43,
  scale: 48.66,
  centerX: 35.28,
  centerY: 37.85,
  // Mid-height of the fitted 3.019 turns, inside the lengthened coil.
  axisHeight: 0.5186,
  shearX: -0.0723,
  shearZ: -0.2398,
};

/** Joints at rest, sheared into the mark's lean. */
export function applyLogomarkPose(rig: SpringRig, view: LogomarkView = LOGOMARK_VIEW) {
  restPose(rig);
  for (const bone of rig.joints) {
    const above = bone.position.y - view.axisHeight;
    bone.position.x = view.shearX * above;
    bone.position.z = view.shearZ * above;
  }
}

/**
 * The mark's roll, as a rotation of the coil instead of the camera: seen
 * from the view's elevation (camera up = world up), a coil turned by this
 * looks like the mark. Lets orbit controls start from the mark's angle.
 */
export function logomarkTilt(THREE: typeof THREE_NS, view: LogomarkView = LOGOMARK_VIEW) {
  const e = (view.elevation * Math.PI) / 180;
  const towardCamera = new THREE.Vector3(0, Math.sin(e), Math.cos(e));
  return new THREE.Quaternion().setFromAxisAngle(towardCamera, (-view.roll * Math.PI) / 180);
}

/**
 * Point an orthographic camera so that `target` (the point `axisHeight` up
 * the coil's axis, in world space) lands at the view's centre, and the frustum shows the
 * SVG viewBox contained in a `width × height` box (any units, same aspect as
 * the canvas).
 */
export function setLogomarkCamera(
  camera: THREE_NS.OrthographicCamera,
  target: THREE_NS.Vector3,
  view: LogomarkView,
  width: number = LOGOMARK_VIEWBOX.width,
  height: number = LOGOMARK_VIEWBOX.height,
) {
  const e = (view.elevation * Math.PI) / 180;
  const distance = 20;
  camera.position.set(target.x, target.y + Math.sin(e) * distance, target.z + Math.cos(e) * distance);
  camera.up.set(0, 1, 0);
  camera.lookAt(target);
  camera.rotateZ((view.roll * Math.PI) / 180);

  // "Contain" the viewBox in the box, then express the box in viewBox units.
  const { width: vw, height: vh } = LOGOMARK_VIEWBOX;
  const fit = Math.min(width / vw, height / vh);
  const boxW = width / fit;
  const boxH = height / fit;
  const left = vw / 2 - boxW / 2;
  const top = vh / 2 - boxH / 2;

  camera.left = (left - view.centerX) / view.scale;
  camera.right = (left + boxW - view.centerX) / view.scale;
  camera.top = (view.centerY - top) / view.scale;
  camera.bottom = (view.centerY - (top + boxH)) / view.scale;
  camera.near = 0.1;
  camera.far = distance * 2;
  camera.updateProjectionMatrix();
}
