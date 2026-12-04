import * as THREE from 'three';
import { createCoilGeometry, type CoilOptions } from './spring-rig';
import { LOGOMARK_VIEW, LOGOMARK_VIEWBOX, setLogomarkCamera, type LogomarkView } from './spring-logomark';

/**
 * Dev tool: fit the coil and the logomark camera to the SVG mark.
 *
 * Renders the coil's silhouette (flat black, orthographic) at the SVG's
 * aspect, compares it with the rasterised SVG, and maximises intersection
 * over union with Nelder–Mead from a handful of starts, coarse to fine.
 * Run it from the console on /spring in development:
 *
 *   await __springFit.run()      // ~1 min; logs progress
 *   __springFit.result           // { coil, view, iou }
 *   __springFit.overlay()        // data URL: SVG red, coil blue, overlap black
 */

/**
 * Fitted coils are 1 unit tall, and the view centres on their mid-height.
 * `DEFAULT_COIL` then carries the end loops further round (taller, same pitch),
 * so copy fitted numbers across with that in mind (see README, "Fit").
 */
type Coil = Pick<CoilOptions, 'turns' | 'radius' | 'wireRadius' | 'phase' | 'handedness'>;
const FIT_HEIGHT = 1;

export interface FitResult {
  coil: Coil;
  view: LogomarkView;
  iou: number;
}

type Vec = number[];

function unpack(x: Vec, handedness: 1 | -1): { coil: Coil; view: LogomarkView } {
  const [turns, radius, wireRadius, phase, elevation, roll, scale, centerX, centerY, shearX, shearZ] = x;
  return {
    coil: {
      turns,
      radius: Math.abs(radius),
      wireRadius: Math.abs(wireRadius),
      phase,
      handedness,
    },
    view: { elevation, roll, scale, centerX, centerY, axisHeight: FIT_HEIGHT / 2, shearX, shearZ },
  };
}

function pack(coil: Coil, view: LogomarkView): Vec {
  return [coil.turns, coil.radius, coil.wireRadius, coil.phase, view.elevation, view.roll, view.scale, view.centerX, view.centerY, view.shearX, view.shearZ];
}

class Silhouette {
  renderer = new THREE.WebGLRenderer({ antialias: false, preserveDrawingBuffer: true });
  scene = new THREE.Scene();
  camera = new THREE.OrthographicCamera();
  material = new THREE.MeshBasicMaterial({ color: 0x000000, side: THREE.DoubleSide });
  mesh = new THREE.Mesh(new THREE.BufferGeometry(), this.material);
  width = 0;
  height = 0;
  pixels = new Uint8Array(0);
  target = new Uint8Array(0);
  /** Distance (px) from each pixel to the nearest ink in the SVG. */
  targetDistance = new Float32Array(0);
  distance = new Float32Array(0);

  constructor() {
    this.renderer.setClearColor(0xffffff, 1);
    this.scene.add(this.mesh);
  }

  async setSize(width: number, svgUrl: string) {
    this.width = width;
    this.height = Math.round((width * LOGOMARK_VIEWBOX.height) / LOGOMARK_VIEWBOX.width);
    this.renderer.setSize(this.width, this.height, false);
    this.pixels = new Uint8Array(this.width * this.height * 4);
    this.target = await rasterise(svgUrl, this.width, this.height);
    this.targetDistance = new Float32Array(this.width * this.height);
    this.distance = new Float32Array(this.width * this.height);
    distanceTransform(this.target, this.width, this.height, this.targetDistance);
  }

  /** Coil silhouette as a 0/1 mask, rows top to bottom. */
  render(coil: Coil, view: LogomarkView, segmentsPerTurn: number) {
    const { geometry } = createCoilGeometry({ ...coil, height: FIT_HEIGHT, segmentsPerTurn, radialSegments: 16 });
    shear(geometry, view);
    this.mesh.geometry.dispose();
    this.mesh.geometry = geometry;
    setLogomarkCamera(this.camera, new THREE.Vector3(0, view.axisHeight, 0), view);
    this.renderer.render(this.scene, this.camera);
    const gl = this.renderer.getContext();
    gl.readPixels(0, 0, this.width, this.height, gl.RGBA, gl.UNSIGNED_BYTE, this.pixels);
    const mask = new Uint8Array(this.width * this.height);
    for (let y = 0; y < this.height; y++) {
      const src = (this.height - 1 - y) * this.width;
      for (let x = 0; x < this.width; x++) mask[y * this.width + x] = this.pixels[(src + x) * 4] < 128 ? 1 : 0;
    }
    return mask;
  }

  iou(coil: Coil, view: LogomarkView, segmentsPerTurn = 90) {
    const mask = this.render(coil, view, segmentsPerTurn);
    let both = 0;
    let either = 0;
    for (let i = 0; i < mask.length; i++) {
      both += mask[i] & this.target[i];
      either += mask[i] | this.target[i];
    }
    return either ? both / either : 0;
  }

  /**
   * Symmetric chamfer distance between the two silhouettes, as a fraction of
   * the image width. Unlike IoU it still improves when thin strokes that
   * don't yet overlap move toward each other, so the search can't stall.
   */
  chamfer(coil: Coil, view: LogomarkView, segmentsPerTurn = 90) {
    const mask = this.render(coil, view, segmentsPerTurn);
    distanceTransform(mask, this.width, this.height, this.distance);
    let toTarget = 0;
    let inked = 0;
    let toMask = 0;
    let targetInk = 0;
    for (let i = 0; i < mask.length; i++) {
      if (mask[i]) {
        toTarget += this.targetDistance[i];
        inked++;
      }
      if (this.target[i]) {
        toMask += this.distance[i];
        targetInk++;
      }
    }
    if (!inked) return 1;
    return (toTarget / inked + toMask / targetInk) / this.width;
  }

  overlay(coil: Coil, view: LogomarkView) {
    const mask = this.render(coil, view, 220);
    const canvas = document.createElement('canvas');
    canvas.width = this.width;
    canvas.height = this.height;
    const ctx = canvas.getContext('2d')!;
    const image = ctx.createImageData(this.width, this.height);
    for (let i = 0; i < mask.length; i++) {
      const a = this.target[i];
      const b = mask[i];
      const [r, g, bl] = a && b ? [20, 20, 20] : a ? [235, 70, 50] : b ? [60, 120, 235] : [255, 255, 255];
      image.data.set([r, g, bl, 255], i * 4);
    }
    ctx.putImageData(image, 0, 0);
    return canvas.toDataURL('image/png');
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.material.dispose();
    this.renderer.dispose();
  }
}

/** Same lean the stage applies through the joints (`applyLogomarkPose`). */
function shear(geometry: THREE.BufferGeometry, view: LogomarkView) {
  const position = geometry.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < position.count; i++) {
    const y = position.getY(i);
    position.setX(i, position.getX(i) + view.shearX * (y - view.axisHeight));
    position.setZ(i, position.getZ(i) + view.shearZ * (y - view.axisHeight));
  }
}

/** Two-pass 3-4 chamfer distance transform (in pixels) to the nearest set pixel. */
function distanceTransform(mask: Uint8Array, width: number, height: number, out: Float32Array) {
  const far = 1e6;
  for (let i = 0; i < mask.length; i++) out[i] = mask[i] ? 0 : far;
  const a = 1;
  const b = Math.SQRT2;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      let d = out[i];
      if (x > 0) d = Math.min(d, out[i - 1] + a);
      if (y > 0) {
        d = Math.min(d, out[i - width] + a);
        if (x > 0) d = Math.min(d, out[i - width - 1] + b);
        if (x < width - 1) d = Math.min(d, out[i - width + 1] + b);
      }
      out[i] = d;
    }
  }
  for (let y = height - 1; y >= 0; y--) {
    for (let x = width - 1; x >= 0; x--) {
      const i = y * width + x;
      let d = out[i];
      if (x < width - 1) d = Math.min(d, out[i + 1] + a);
      if (y < height - 1) {
        d = Math.min(d, out[i + width] + a);
        if (x < width - 1) d = Math.min(d, out[i + width + 1] + b);
        if (x > 0) d = Math.min(d, out[i + width - 1] + b);
      }
      out[i] = d;
    }
  }
}

async function rasterise(url: string, width: number, height: number) {
  const image = new Image();
  image.src = url;
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(image, 0, 0, width, height);
  const data = ctx.getImageData(0, 0, width, height).data;
  const mask = new Uint8Array(width * height);
  for (let i = 0; i < mask.length; i++) mask[i] = data[i * 4] < 128 ? 1 : 0;
  return mask;
}

/** Nelder–Mead minimiser. Yields to the page between iterations. */
async function nelderMead(f: (x: Vec) => number, x0: Vec, steps: Vec, iterations: number) {
  const n = x0.length;
  let simplex: Vec[] = [x0.slice()];
  for (let i = 0; i < n; i++) {
    const x = x0.slice();
    x[i] += steps[i];
    simplex.push(x);
  }
  let values = simplex.map(f);
  let lastYield = performance.now();
  for (let it = 0; it < iterations; it++) {
    const order = values.map((v, i) => i).sort((a, b) => values[a] - values[b]);
    simplex = order.map((i) => simplex[i]);
    values = order.map((i) => values[i]);
    const centroid = new Array(n).fill(0);
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) centroid[j] += simplex[i][j] / n;
    const worst = simplex[n];
    const at = (t: number) => centroid.map((c, j) => c + t * (worst[j] - c));
    const reflected = at(-1);
    const fr = f(reflected);
    if (fr < values[0]) {
      const expanded = at(-2);
      const fe = f(expanded);
      [simplex[n], values[n]] = fe < fr ? [expanded, fe] : [reflected, fr];
    } else if (fr < values[n - 1]) {
      [simplex[n], values[n]] = [reflected, fr];
    } else {
      const contracted = at(fr < values[n] ? -0.5 : 0.5);
      const fc = f(contracted);
      if (fc < Math.min(fr, values[n])) {
        [simplex[n], values[n]] = [contracted, fc];
      } else {
        for (let i = 1; i <= n; i++) {
          simplex[i] = simplex[i].map((v, j) => simplex[0][j] + 0.5 * (v - simplex[0][j]));
          values[i] = f(simplex[i]);
        }
      }
    }
    if (performance.now() - lastYield > 250) {
      await new Promise((r) => setTimeout(r, 0));
      lastYield = performance.now();
    }
  }
  const best = values.indexOf(Math.min(...values));
  return { x: simplex[best], value: values[best] };
}

const STEPS: Vec = [0.25, 0.05, 0.008, 0.5, 6, 6, 5, 3, 3, 0.1, 0.1];

export async function fitLogomark({
  svgUrl = '/brand/logomark.svg',
  log = (message: string) => console.log(message),
  from,
}: {
  svgUrl?: string;
  log?: (message: string) => void;
  /** Skip the coarse multi-start search and refine from here. */
  from?: { coil: Coil; view: LogomarkView };
} = {}): Promise<FitResult & { overlay: string }> {
  const s = new Silhouette();
  try {
    const start: Coil = {
      turns: 3,
      radius: 0.38,
      wireRadius: 0.03,
      phase: 2.9,
      handedness: -1,
    };

    // Stage 1: coarse, many starts (handedness × phase × turns).
    await s.setSize(96, svgUrl);
    const candidates: Array<{ x: Vec; h: 1 | -1; value: number }> = [];
    if (from) candidates.push({ x: pack(from.coil, from.view), h: from.coil.handedness, value: 0 });
    else for (const h of [1, -1] as const) {
      for (const turns of [3, 3.5]) {
        for (let k = 0; k < 4; k++) {
          const x0 = pack({ ...start, turns, handedness: h, phase: (k * Math.PI) / 2 }, LOGOMARK_VIEW);
          const r = await nelderMead((x) => s.chamfer(unpack(x, h).coil, unpack(x, h).view, 60), x0, STEPS, 260);
          candidates.push({ x: r.x, h, value: r.value });
          log(`coarse h=${h} turns≈${turns} phase≈${k}π/2 → chamfer ${r.value.toFixed(4)}`);
        }
      }
    }
    candidates.sort((a, b) => a.value - b.value);

    // Stage 2: refine the best three on chamfer distance. Stage 3: polish the
    // winner on pixel overlap (IoU), once the strokes already sit on each other.
    await s.setSize(192, svgUrl);
    const refined = [];
    for (const c of candidates.slice(0, 3)) {
      const r = await nelderMead((x) => s.chamfer(unpack(x, c.h).coil, unpack(x, c.h).view, 120), c.x, STEPS.map((v) => v / 3), 500);
      refined.push({ ...r, h: c.h });
      log(`refine h=${c.h} → chamfer ${r.value.toFixed(4)}, IoU ${s.iou(unpack(r.x, c.h).coil, unpack(r.x, c.h).view, 120).toFixed(3)}`);
    }
    refined.sort((a, b) => a.value - b.value);
    const winner = refined[0];

    await s.setSize(384, svgUrl);
    const final = await nelderMead(
      (x) => 1 - s.iou(unpack(x, winner.h).coil, unpack(x, winner.h).view, 220),
      winner.x,
      STEPS.map((v) => v / 10),
      400,
    );
    const { coil, view } = unpack(final.x, winner.h);
    const iou = 1 - final.value;
    log(`chamfer ${s.chamfer(coil, view, 220).toFixed(4)}`);
    log(`final IoU ${iou.toFixed(4)} ${JSON.stringify({ coil, view })}`);
    return { coil, view, iou, overlay: s.overlay(coil, view) };
  } finally {
    s.dispose();
  }
}

/** Score a given coil + view against the SVG at 384px wide. */
export async function scoreLogomark(coil: Coil, view: LogomarkView, svgUrl = '/brand/logomark.svg') {
  const s = new Silhouette();
  try {
    await s.setSize(384, svgUrl);
    return { iou: s.iou(coil, view, 220), chamfer: s.chamfer(coil, view, 220), overlay: s.overlay(coil, view) };
  } finally {
    s.dispose();
  }
}

