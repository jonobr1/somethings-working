/* The embellishment layer: the world grid, page boundaries, frame labels,
 * prose texture, link curves and their sockets, drawn to a 2D canvas in
 * *screen* space.
 *
 * Screen space is the whole argument. Holding a constant on-screen stroke
 * weight under a scaling transform costs one attribute write per element per
 * frame in SVG — 112 of them per frame here, measured during a camera flight —
 * because the weight lives in scene units and the scene units are what is
 * changing. Transforming the four control points of a cubic by hand instead
 * costs eight multiplies, and then `lineWidth` is literally pixels: nothing to
 * compensate, nothing to re-serialise, nothing to re-flag.
 *
 * Drawing in screen space is not the same as *thinking* in it. Anything that
 * belongs to the content — the dash train on a wire, the grid the plane is
 * measured by — is specified in world units and multiplied through by the
 * scale here, so it attenuates with the plane like everything else. The one
 * exception is stroke weight, which stays a hairline on purpose: a wire that
 * thinned with distance would take the graph with it.
 *
 * It also draws true cubics. The SVG path carried a 32-sample polyline per
 * curve because that is what a Two.Path holds; `bezierCurveTo` takes the curve
 * itself and stays smooth at any zoom.
 *
 * Nothing here touches the DOM or React. The camera, the measured endpoints
 * and the measured line boxes are the only input.
 */

import type { Edge, Graph, Layout, Side } from '@/lib/graph';
import { assignColors } from '@/lib/palette';

const INK = '#020202';
const PAPER = '#f3f3f5';
const FRAME = 'rgba(2, 2, 2, 0.18)';
const TAU = Math.PI * 2;

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (u: number) => u * u * (3 - 2 * u);
/** 1 at or below `lo`, 0 at or above `hi`. */
const fall = (v: number, lo: number, hi: number) => smooth(clamp((hi - v) / (hi - lo), 0, 1));
/** 0 at or below `lo`, 1 at or above `hi`. */
const rise = (v: number, lo: number, hi: number) => smooth(clamp((v - lo) / (hi - lo), 0, 1));

/** Ease toward a target and *land* on it, rather than approach an asymptote. */
function approach(current: number, target: number, k: number) {
  const next = current + (target - current) * k;
  return Math.abs(target - next) < 1e-4 ? target : next;
}

/** Deterministic [0, 1) from a string, for per-edge phase and bow direction. */
function jitter(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return ((h >>> 0) % 1000) / 1000;
}

const NORMALS: Record<Side, [number, number]> = { n: [0, -1], e: [1, 0], s: [0, 1], w: [-1, 0] };

/* The world grid. A grid at one fixed spacing either vanishes or fills in
 * solid within a single octave of zoom, and this plane spans six. So the
 * spacing is chosen per frame as the smallest power-of-four multiple of the
 * base unit whose cell is still at least `min` pixels across, which keeps a
 * cell between 40 and 160 pixels at every zoom. Two levels are drawn: that
 * one, and its enclosing fourfold. The fine level fades up from nothing as
 * its cell grows, so crossing a level is a dissolve and not a pop.
 *
 * The base is one baseline of prose. Every line box and every margin in the
 * column is a whole number of those (`--line` in app/canvas.css), and every
 * frame's height is sixteen, so the lines the grid draws are the lines the
 * text already sits on rather than a second, unrelated rhythm laid over it. */
const GRID = { base: 30, min: 40, fadeTo: 82 };

/** Sockets are a connector affordance, not a landmark: constant on-screen size
 *  while a page is readable, receding with the plane after that. Pinned at a
 *  constant size they become the loudest thing in the overview. Each pair is
 *  [overview, readable] and they interpolate together. */
const PORT = { fullAt: 0.45, out: [1.3, 3.6], in: [1.0, 2.6], stroke: [0.5, 1.1], opacity: [0.35, 1] };

const WEIGHT = { rest: 1.15, hot: 2.4 };
const ALPHA = { cta: 0.62, quiet: 0.34, hot: 1 };

/* Dash geometry after wiremarks, at a 3 : 2 ratio — the gap shorter than the
 * dash, so the train reads as a moving line rather than a row of ticks.
 * travelling at a little under seven periods a second. Those numbers are
 * Its own numbers are stated against a `unit` of 200; these are taken
 * against a 720-unit column and tightened. They
 * are world units, so the pulse train attenuates with the plane rather than
 * holding a fixed size on screen, and a wire seen from far enough away
 * resolves back into the continuous line it is. Below about a pixel a dash is
 * shimmer rather than a mark, so the pulse pass fades out and leaves the wire. */
const FLOW = { dash: 15, gap: 10, speed: 233, visibleAt: [1, 2.6] };

/* Everything below is keyed to the on-screen size of body text — 18 scene
 * units — rather than to raw scale, because that is the quantity the reader
 * experiences, and a phone and a desktop sit at very different scales while
 * reading the same column. */
export const BODY = 18;
/** Prose becomes texture once a line is too small to be a line. */
const TEXTURE = { on: 5, full: 2.8, alpha: 0.46 };
/** Map labels take over from the page's own heading as it stops rendering. */
const LABEL = { on: 12, full: 7 };

/** How present the map labels should be at this zoom. Full once the page's
 *  own 44-unit heading has stopped being readable, gone by the time it is —
 *  the scene reads this so the DOM labels and the canvas agree on one rule. */
export function labelOpacity(bodyPx: number) {
  return fall(bodyPx, LABEL.full, LABEL.on);
}

export type Camera = { x: number; y: number; scale: number };
/** Measured line boxes, per page, flattened as x, y, w, h in scene units. */
export type Texture = Map<string, Float32Array>;

type LiveEdge = {
  id: string;
  base: number;
  color: string;
  ax: number; ay: number;
  bx: number; by: number;
  c1x: number; c1y: number;
  c2x: number; c2y: number;
  fromN: [number, number];
  toN: [number, number];
  /** The boundary socket, which is the truth until the target page mounts. */
  restB: [number, number];
  /** Signed sideways push for wires with no curve left in them. */
  bow: number;
  /** Fraction of a dash period, so neighbours do not pulse in lockstep. */
  phase: number;
  opacity: number;
  weight: number;
  hot: boolean;
};

export type LiveFrame = {
  id: string;
  title: string;
  color: string;
  x: number; y: number; w: number; h: number;
};

export type Overlay = {
  edges: LiveEdge[];
  frames: LiveFrame[];
  colors: Map<string, string>;
};

/** Control points are derived, not authored: each end leaves its page along
 *  that edge's outward normal, by a reach that grows with the span. */
function controls(L: LiveEdge) {
  const dx = L.bx - L.ax, dy = L.by - L.ay;
  const span = Math.hypot(dx, dy) || 1;
  const reach = Math.min(1900, Math.max(240, span * 0.46));
  let c1x = L.ax + L.fromN[0] * reach, c1y = L.ay + L.fromN[1] * reach;
  let c2x = L.bx + L.toN[0] * reach, c2y = L.by + L.toN[1] * reach;

  /* A wire whose two ends both face along the chord has no curve left in it:
   * every control point lands on the straight line between the endpoints. Two
   * pages stacked in one column produce a handful of these at once and they
   * collapse into a ladder. Bow them out, perpendicular to the chord, by a
   * signed amount that is stable per edge so neighbours separate instead of
   * overlapping. */
  const ux = dx / span, uy = dy / span;
  const straight = Math.min(
    Math.abs(L.fromN[0] * uy - L.fromN[1] * ux),
    Math.abs(L.toN[0] * uy - L.toN[1] * ux),
  );
  if (straight < 0.3) {
    const bow = (1 - straight / 0.3) * span * 0.19 * L.bow;
    c1x += -uy * bow; c1y += ux * bow;
    c2x += -uy * bow; c2y += ux * bow;
  }

  L.c1x = c1x; L.c1y = c1y; L.c2x = c2x; L.c2y = c2y;
}

export function buildOverlay(graph: Graph, layout: Layout): Overlay {
  const colors = assignColors(graph.pages.map((p) => p.id));

  const edges = layout.edges.map((edge: Edge) => {
    const base = edge.kind === 'cta' ? ALPHA.cta : ALPHA.quiet;
    // Keyed on the destination: the colour answers where the wire goes.
    const color = colors.get(edge.to.pageId) ?? INK;
    const j = jitter(edge.id);
    const L: LiveEdge = {
      id: edge.id,
      base,
      color,
      ax: edge.path.a[0], ay: edge.path.a[1],
      bx: edge.path.b[0], by: edge.path.b[1],
      c1x: 0, c1y: 0, c2x: 0, c2y: 0,
      fromN: NORMALS[edge.from.side],
      toN: NORMALS[edge.to.side],
      restB: [edge.path.b[0], edge.path.b[1]],
      bow: j < 0.5 ? -1 + j : 0.5 + j,
      phase: j,
      opacity: base,
      weight: WEIGHT.rest,
      hot: false,
    };
    controls(L);
    return L;
  });

  return {
    edges,
    colors,
    frames: graph.pages.map((p) => {
      const f = layout.pages[p.id];
      return {
        id: p.id,
        title: p.shortTitle,
        color: colors.get(p.id) ?? INK,
        x: f.x, y: f.y, w: f.width, h: f.height,
      };
    }),
  };
}

/** Advance the model one frame. The pulses mean there is always something
 *  moving, so this no longer gates the redraw; it still gates the control
 *  point recomputation, which is the part worth skipping. */
export function stepOverlay(
  overlay: Overlay,
  delta: number,
  refinements: Map<string, { x: number; y: number }>,
  highlight: string | null,
) {
  const k = 1 - Math.exp(-delta / 130);

  for (const L of overlay.edges) {
    /* Ease toward the endpoint's current truth: the measured heading if the
     * target page is mounted, the boundary socket otherwise. Never a swap. */
    const refined = refinements.get(L.id);
    const bx = refined ? refined.x : L.restB[0];
    const by = refined ? refined.y : L.restB[1];
    if (Math.abs(bx - L.bx) > 0.05 || Math.abs(by - L.by) > 0.05) {
      L.bx += (bx - L.bx) * k;
      L.by += (by - L.by) * k;
      controls(L);
    }

    L.hot = highlight === L.id;
    L.opacity = approach(L.opacity, L.hot ? ALPHA.hot : L.base, k);
    L.weight = approach(L.weight, L.hot ? WEIGHT.hot : WEIGHT.rest, k);
  }
}

/** Match the backing store to the viewport. Returns true if it changed. */
export function resizeOverlay(
  canvas: HTMLCanvasElement,
  width: number,
  height: number,
  dpr: number,
): boolean {
  const w = Math.max(1, Math.round(width * dpr));
  const h = Math.max(1, Math.round(height * dpr));
  if (canvas.width === w && canvas.height === h) return false;
  canvas.width = w;
  canvas.height = h;
  return true;
}

export type View = { width: number; height: number; dpr: number };

/** One level of the world grid: every line at `step` world units, clipped to
 *  the viewport and drawn as a single path. */
function gridLevel(
  ctx: CanvasRenderingContext2D,
  step: number, s: number, tx: number, ty: number,
  width: number, height: number,
  color: string, alpha: number,
) {
  if (alpha < 0.004) return;
  const px = step * s;
  if (px < 2) return;

  ctx.globalAlpha = alpha;
  ctx.strokeStyle = color;
  ctx.lineWidth = 1;
  ctx.beginPath();

  /* Drawn at the exact transformed position, with no pixel snapping.
   * Rounding each line to the nearest device pixel buys a crisper hairline
   * and costs the only thing the grid is for: a snapped line slides up to
   * half a pixel against the page it is supposed to be measuring, so the
   * whole field creeps as you pan and shivers as you zoom. A soft line that
   * stays locked to the plane beats a sharp one that drifts off it. */
  const firstX = Math.ceil(-tx / px) * px + tx;
  for (let x = firstX; x <= width; x += px) {
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
  }
  const firstY = Math.ceil(-ty / px) * px + ty;
  for (let y = firstY; y <= height; y += px) {
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
  }
  ctx.stroke();
}

export function drawOverlay(
  ctx: CanvasRenderingContext2D,
  overlay: Overlay,
  cam: Camera,
  view: View,
  clock: number,
  texture: Texture,
) {
  const s = cam.scale, tx = cam.x, ty = cam.y;
  const { width, height, dpr } = view;
  const bodyPx = BODY * s;

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  /* ------------------------------------------------------------ the world *
   * Drawn here rather than as a scaling background behind the pages, where
   * it was a dot pattern that aliased to mush at one end of the zoom range
   * and to a single dot at the other. Ruled in world units, so the lines a
   * page is aligned to are the same lines at every zoom.                    */
  const k = Math.ceil(Math.log(GRID.min / (GRID.base * s)) / Math.log(4));
  const step = GRID.base * Math.pow(4, clamp(k, -8, 8));
  gridLevel(ctx, step, s, tx, ty, width, height,
    INK, rise(step * s, GRID.min, GRID.fadeTo) * 0.055);
  gridLevel(ctx, step * 4, s, tx, ty, width, height, INK, 0.1);

  /* ---------------------------------------------------------------- frames */
  ctx.globalAlpha = 1;
  ctx.strokeStyle = FRAME;
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  const onScreen: LiveFrame[] = [];
  for (const f of overlay.frames) {
    const x = f.x * s + tx, y = f.y * s + ty, w = f.w * s, h = f.h * s;
    if (x > width || y > height || x + w < 0 || y + h < 0) continue;
    onScreen.push(f);
    ctx.rect(x, y, w, h);
  }
  ctx.stroke();

  /* --------------------------------------------------------- prose texture *
   * The stand-in that drifted was a guess at where the text would fall. This
   * one is measured from the text itself: one rectangle per line box, taken
   * from the browser's own layout with a Range. There is no second layout
   * engine to disagree with the first, so it cannot drift — and as a band of
   * ink rather than two-pixel glyphs it stays crisp at any zoom instead of
   * dissolving into grey. It fades in only once a line is too small to be a
   * line, which is well below the smallest size anything is read at.        */
  const textureAlpha = fall(bodyPx, TEXTURE.full, TEXTURE.on) * TEXTURE.alpha;
  if (textureAlpha > 0.004 && texture.size) {
    ctx.globalAlpha = textureAlpha;
    ctx.fillStyle = INK;
    ctx.beginPath();
    for (const f of onScreen) {
      const lines = texture.get(f.id);
      if (!lines) continue;
      for (let i = 0; i < lines.length; i += 4) {
        const h = lines[i + 3] * s;
        // The band is the x-height of the line, not the line box: full-height
        // bars read as a filled block rather than as set type.
        const bh = Math.max(0.55, h * 0.5);
        const x = lines[i] * s + tx;
        const y = lines[i + 1] * s + ty + h * 0.24;
        const w = lines[i + 2] * s;
        if (x > width || y > height || x + w < 0 || y + bh < 0) continue;
        ctx.rect(x, y, w, bh);
      }
    }
    ctx.fill();
  }

  /* ----------------------------------------------------------------- wires *
   * Each curve is two strokes: a faint continuous wire, and the pulses that
   * run along it. The pulse carries direction, which a static curve cannot,
   * and the colour carries destination. Both are free here — a dash offset is
   * one number on the context, where in SVG it is an attribute write.       */
  const dash = FLOW.dash * s;
  const gap = FLOW.gap * s;
  const period = dash + gap;
  const pulse = rise(dash, FLOW.visibleAt[0], FLOW.visibleAt[1]);
  const travel = -((clock / 1000) * FLOW.speed * s) % period;

  for (const L of overlay.edges) {
    const ax = L.ax * s + tx, ay = L.ay * s + ty;
    const bx = L.bx * s + tx, by = L.by * s + ty;
    const c1x = L.c1x * s + tx, c1y = L.c1y * s + ty;
    const c2x = L.c2x * s + tx, c2y = L.c2y * s + ty;

    // A cubic is contained by the convex hull of its control points, so their
    // bounding box is a sound cull — it never clips a curve that would be seen.
    const pad = L.weight * 2 + 2;
    if (
      Math.max(ax, bx, c1x, c2x) < -pad || Math.min(ax, bx, c1x, c2x) > width + pad ||
      Math.max(ay, by, c1y, c2y) < -pad || Math.min(ay, by, c1y, c2y) > height + pad
    ) continue;

    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.bezierCurveTo(c1x, c1y, c2x, c2y, bx, by);

    /* The wire carries the colour on its own once the pulses have attenuated
     * away, and steps back to let them lead when they have not. Destination
     * is most worth knowing at the zoom where the dashes are too small to
     * draw, so it must not fade out with them. */
    ctx.globalAlpha = L.opacity * (0.88 - 0.46 * pulse);
    ctx.strokeStyle = L.color;
    ctx.lineWidth = L.weight;
    ctx.stroke();

    if (pulse > 0) {
      ctx.globalAlpha = L.opacity * pulse;
      ctx.strokeStyle = L.color;
      ctx.lineWidth = L.weight * (L.hot ? 1.1 : 1.35);
      ctx.setLineDash([dash, gap]);
      // Negative offset runs with the drawing direction, which is source first.
      ctx.lineDashOffset = travel + L.phase * period;
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  /* --------------------------------------------------------------- sockets *
   * Derived from the wires rather than from the graph file. A socket used to
   * be its own record at its own coordinates, which agreed with the curve
   * until a page mounted and the curve's endpoint eased to a measured
   * heading — at which point the dots stayed behind and the wires appeared to
   * miss them. A socket is not a thing a wire happens to meet; it is the
   * wire's end.                                                             */
  const t = clamp(s / PORT.fullAt, 0, 1);
  const rOut = lerp(PORT.out[0], PORT.out[1], t);
  const rIn = lerp(PORT.in[0], PORT.in[1], t);
  const margin = Math.max(rOut, rIn) + 2;
  const portAlpha = lerp(PORT.opacity[0], PORT.opacity[1], t);
  ctx.lineWidth = lerp(PORT.stroke[0], PORT.stroke[1], t);

  /* Batched by colour, then by role, so a wire and both of its sockets always
   * read as one object. */
  const byColor = new Map<string, LiveEdge[]>();
  for (const L of overlay.edges) {
    const list = byColor.get(L.color);
    if (list) list.push(L); else byColor.set(L.color, [L]);
  }

  for (const [color, list] of byColor) {
    for (const role of ['out', 'in'] as const) {
      const r = role === 'out' ? rOut : rIn;
      ctx.beginPath();
      let any = false;
      for (const L of list) {
        const x = (role === 'out' ? L.ax : L.bx) * s + tx;
        const y = (role === 'out' ? L.ay : L.by) * s + ty;
        if (x < -margin || y < -margin || x > width + margin || y > height + margin) continue;
        // moveTo before arc, or consecutive circles are joined by a chord.
        ctx.moveTo(x + r, y);
        ctx.arc(x, y, r, 0, TAU);
        any = true;
      }
      if (!any) continue;
      ctx.globalAlpha = portAlpha;
      if (role === 'out') {
        ctx.fillStyle = color;
        ctx.fill();
      } else {
        // Hollow: an arrowhead would need a tangent, a ring needs nothing.
        ctx.fillStyle = PAPER;
        ctx.strokeStyle = color;
        ctx.fill();
        ctx.stroke();
      }
    }
  }

  /* Labels are not drawn here any more. They are real anchors in the DOM
   * (`.page-label`), positioned by the scene from this same camera: a label
   * you can click, tab to, and middle-click, which a canvas glyph is not.
   * `LABEL` still states when they belong on screen, and the scene reads it
   * from here so the two layers agree. */
}
