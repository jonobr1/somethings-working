/**
 * Camera flights.
 *
 * Every move is a single continuous arc: zoom out far enough that the whole
 * journey is on screen, travel, zoom back in. Linear interpolation of the
 * transform reads as a slide and is never used. The scale curve is a quadratic
 * through three points in log space, which is the cheap version of van Wijk's
 * smooth-and-efficient zooming — enough to feel authored without a solver.
 */

export type Viewport = { width: number; height: number };
export type CameraState = { x: number; y: number; scale: number };

/** Scene point to centre, and the scale to hold once there. */
export type Target = { x: number; y: number; scale: number };

export type Flight = {
  duration: number;
  at: (t: number) => CameraState;
};

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Translation that puts scene point (x, y) at the centre of the viewport. */
export function centreOn(target: Target, view: Viewport): CameraState {
  return {
    scale: target.scale,
    x: view.width / 2 - target.x * target.scale,
    y: view.height / 2 - target.y * target.scale,
  };
}

/** Scene point currently at the centre of the viewport. */
export function focusOf(state: CameraState, view: Viewport) {
  return {
    x: (view.width / 2 - state.x) / state.scale,
    y: (view.height / 2 - state.y) / state.scale,
  };
}

/* Cubic in-out. Zero velocity at both ends, so an uninterrupted flight never
 * shows a seam against a resting camera. */
const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

export function planFlight(
  from: CameraState,
  target: Target,
  view: Viewport,
  opts: { minZoom: number; maxZoom: number; padding?: number } = { minZoom: 0.06, maxZoom: 3 },
): Flight {
  const origin = focusOf(from, view);
  const dx = target.x - origin.x;
  const dy = target.y - origin.y;
  const travel = Math.hypot(dx, dy);

  const endScale = clamp(target.scale, opts.minZoom, opts.maxZoom);
  const padding = opts.padding ?? 1.35;

  // The scale at which the whole journey, plus some air, fits on screen.
  const fitScale = travel > 1
    ? Math.min(view.width, view.height) / (travel * padding + 1)
    : Math.min(from.scale, endScale);

  // Only dip if the dip is actually a zoom out; short hops stay flat.
  const midScale = clamp(Math.min(from.scale, endScale, fitScale), opts.minZoom, opts.maxZoom);

  const logStart = Math.log(from.scale);
  const logEnd = Math.log(endScale);
  const logMid = Math.log(midScale);

  // Distance drives duration, but sub-linearly, and it is always bounded.
  const dip = Math.max(0, Math.min(logStart, logEnd) - logMid);
  const duration = clamp(620 + Math.sqrt(travel) * 26 + dip * 190, 620, 2100);

  return {
    duration,
    at(t: number) {
      const e = ease(clamp(t, 0, 1));

      // Quadratic Bezier through the three log-scale values.
      const control = 2 * logMid - (logStart + logEnd) / 2;
      const log = (1 - e) * (1 - e) * logStart + 2 * (1 - e) * e * control + e * e * logEnd;
      const scale = Math.exp(log);

      // Travel is weighted toward the zoomed-out middle, so the camera covers
      // ground while it is cheap to read and slows as detail returns.
      const p = e * e * (3 - 2 * e);
      const fx = origin.x + dx * p;
      const fy = origin.y + dy * p;

      return centreOn({ x: fx, y: fy, scale }, view);
    },
  };
}

/** Scale that fits a rect in the viewport. */
export function scaleToFit(
  rect: { width: number; height: number },
  view: Viewport,
  padding = 120,
) {
  return Math.min(
    (view.width - padding * 2) / rect.width,
    (view.height - padding * 2) / rect.height,
  );
}

/* --------------------------------------------------------- following a wire */

/** The four control points of a link curve, in scene units. */
export type Cubic = {
  ax: number; ay: number;
  c1x: number; c1y: number;
  c2x: number; c2y: number;
  bx: number; by: number;
};

const smoothstep = (a: number, b: number, t: number) => {
  const u = clamp((t - a) / (b - a), 0, 1);
  return u * u * (3 - 2 * u);
};

/**
 * Travel along the wire instead of over it.
 *
 * `planFlight` answers "get me there": it zooms out until the journey fits,
 * crosses, and zooms back in. That is the right move from a map label, where
 * the destination has no spatial relationship to where you are. It is the
 * wrong move from a link, because the link already *is* the relationship — the
 * curve on screen is the thing the click is about, and flying over it discards
 * the one piece of information the graph was drawn to carry. Here the camera
 * holds your zoom and rides the curve, so the wire you clicked is what
 * delivers you.
 *
 * Two details carry it. The curve is walked by arc length, not by `t`: a cubic
 * covers ground unevenly where its control points bunch, and a camera that
 * surges and stalls reads as a dropped frame rather than as a choice. And both
 * ends are blended — in from wherever the camera actually is, out to the
 * framing the page wants — so the path is a continuous whole rather than a cut
 * to the wire's start and another cut off its end.
 */
export function planFollow(
  from: CameraState,
  curve: Cubic,
  target: Target,
  view: Viewport,
  opts: { minZoom: number; maxZoom: number },
): Flight {
  // Arc-length table. 48 samples is far finer than the eye can resolve on a
  // curve whose on-screen span is at most a couple of thousand pixels.
  const N = 48;
  const px = new Float64Array(N + 1);
  const py = new Float64Array(N + 1);
  const len = new Float64Array(N + 1);
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    const m = 1 - t;
    const a = m * m * m, b = 3 * m * m * t, c = 3 * m * t * t, d = t * t * t;
    px[i] = a * curve.ax + b * curve.c1x + c * curve.c2x + d * curve.bx;
    py[i] = a * curve.ay + b * curve.c1y + c * curve.c2y + d * curve.by;
    len[i] = i === 0 ? 0 : len[i - 1] + Math.hypot(px[i] - px[i - 1], py[i] - py[i - 1]);
  }
  const total = len[N] || 1;

  /** Point at a fraction of the arc, linearly interpolated between samples. */
  const walk = (u: number) => {
    const want = clamp(u, 0, 1) * total;
    let i = 1;
    while (i < N && len[i] < want) i++;
    const span = len[i] - len[i - 1] || 1;
    const f = (want - len[i - 1]) / span;
    return { x: px[i - 1] + (px[i] - px[i - 1]) * f, y: py[i - 1] + (py[i] - py[i - 1]) * f };
  };

  const origin = focusOf(from, view);
  const endScale = clamp(target.scale, opts.minZoom, opts.maxZoom);

  // Duration from the distance actually covered *on screen*. The same wire is
  // a flick at overview and a journey at reading zoom, and should feel it.
  const onScreen = total * from.scale;
  const duration = clamp(780 + Math.sqrt(onScreen) * 15, 780, 2800);

  const logStart = Math.log(from.scale);
  const logEnd = Math.log(endScale);

  return {
    duration,
    at(t: number) {
      const e = ease(clamp(t, 0, 1));

      // Hold the zoom you arrived with, then settle into the page's framing
      // over the last stretch — the move is a traverse, not a dive.
      const q = smoothstep(0.52, 1, e);
      const scale = Math.exp(logStart + (logEnd - logStart) * q);

      const on = walk(e);
      // Join the wire, ride it, leave it. Both blends are smooth at their
      // seams, so there is no frame where the camera changes its mind.
      const head = smoothstep(0, 0.2, e);
      const tail = smoothstep(0.78, 1, e);
      let fx = origin.x + (on.x - origin.x) * head;
      let fy = origin.y + (on.y - origin.y) * head;
      fx += (target.x - fx) * tail;
      fy += (target.y - fy) * tail;

      return centreOn({ x: fx, y: fy, scale }, view);
    },
  };
}
