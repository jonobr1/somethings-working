'use client';

import { useEffect, useMemo, useRef } from 'react';
import { Group, useFrame, useZUI, type RefGroup } from 'react-two.js';
import type { Graph, Layout } from '@/lib/graph';
import { centreOn, planFlight, planFollow, type Flight, type Target } from '@/lib/camera';
import {
  BODY,
  buildOverlay,
  drawOverlay,
  resizeOverlay,
  stepOverlay,
  type Texture,
} from './overlay';

export type FlightCommand = {
  target: Target;
  token: number;
  /** Ride this wire there instead of flying over the plane. */
  viaEdge?: string | null;
} | null;

export type SceneBridge = {
  /** Set by the host to request a flight. Consumed on the next frame. */
  command: FlightCommand;
  /** Edge ids whose endpoint has been measured inside a mounted page. */
  refinements: Map<string, { x: number; y: number }>;
  /** Line boxes measured from mounted prose, per page, in scene units. */
  texture: Texture;
  /** Edge id under the pointer, or null. */
  highlight: string | null;
  /** Written every frame so the host can read camera state without re-rendering. */
  scale: number;
  /** Pages the camera has come close enough to that they should mount. */
  onReveal?: (ids: string[]) => void;
  onSettle?: () => void;
};

/** Inertia. A pan that stops dead the instant the finger lifts feels like the
 *  plane is bolted down; iOS taught everyone otherwise.
 *
 *  Velocity is measured from the *camera*, sampled on pointermove after ZUI
 *  has already moved it — not from the pointer. Two things fall out of that
 *  for free. A drag ZUI declined to act on contributes nothing, because the
 *  camera did not move. And the release is judged against the clock, not
 *  against the last thing the finger did: hold still and the moves stop
 *  arriving, so by the time you lift, the newest sample is stale and the
 *  throw is zero. "The longer you hold, the less inertia" is not a rule here,
 *  it is what measuring the right quantity already says.
 */
const GLIDE = {
  /** Window the release velocity is averaged over. */
  window: 90,
  /** A release this long after the last movement is a placement, not a throw. */
  stale: 70,
  /** Time constant of the decay. Distance is roughly v × tau. */
  tau: 230,
  /** Below this the glide is over, in screen pixels per millisecond. */
  floor: 0.02,
  /** A flick should not cross the plane. */
  ceiling: 4.5,
};
/** Mounting is decided per page against the frustum, not by a zoom level the
 *  whole plane crosses at once. A page arrives when its own frame is actually
 *  in view and big enough to read — so coming in over one page mounts that
 *  page, and its neighbour mounts when the neighbour is what you are looking
 *  at. Keyed to the on-screen size of body text rather than to a scale, so a
 *  440-unit phone column and a 720-unit desktop column reach it at the point
 *  where each is nearly readable rather than at the same zoom. */
const REVEAL = {
  /** Body text this large on screen is close enough to reading to be worth it. */
  bodyPx: 8,
  /** Reach past the viewport edge, as a share of it: mount just before entry. */
  margin: 0.1,
  /** And it must be properly on screen, not a sliver at the edge. */
  share: 0.05,
};

/** Below this on-screen body size the prose is drawn as texture instead. */
const DISTANT = 5;

export function Scene({
  graph,
  layout,
  bridge,
  surfaceEl,
  viewportEl,
  overlayEl,
}: {
  graph: Graph;
  layout: Layout;
  bridge: React.MutableRefObject<SceneBridge>;
  surfaceEl: React.RefObject<HTMLDivElement | null>;
  viewportEl: React.RefObject<HTMLDivElement | null>;
  overlayEl: React.RefObject<HTMLCanvasElement | null>;
}) {
  /* The two.js scene graph is deliberately empty. react-two.js is here for the
   * camera — ZUI's input model and the frame clock — and the group it drives is
   * the one authority both layers read, in the same frame, from the same three
   * numbers: the HTML pages take a `translate3d`, the embellishment canvas
   * folds them into its own point transform. Two renderers, one camera, with
   * no state to keep in step.
   *
   * Everything that used to hang off this group — page frames, link curves,
   * ports — now draws in `overlay.ts`, for the reason stated at its top. */
  const surface = useRef<RefGroup | null>(null);
  const zui = useZUI(surface, {
    minZoom: graph.camera.minZoom,
    maxZoom: graph.camera.maxZoom,
    pan: 'always',
    domElement: viewportEl.current,
  });

  // Allocated once and mutated in place; React never re-renders for a camera
  // change, an endpoint move or a pulse.
  const overlay = useMemo(() => buildOverlay(graph, layout), [graph, layout]);

  const flight = useRef<{ flight: Flight; from: number; token: number } | null>(null);
  const clock = useRef(0);
  const ctx = useRef<CanvasRenderingContext2D | null>(null);

  const drag = useRef(false);
  const trail = useRef<{ t: number; x: number; y: number }[]>([]);
  const glide = useRef({ vx: 0, vy: 0 });
  const revealed = useRef<Set<string>>(new Set());
  const opened = useRef(false);

  // Last values actually written to the DOM. NaN forces the first frame.
  const wrote = useRef({ transform: '', distant: null as boolean | null });

  /* ZUI owns the drag itself; these listeners only decide when a release
   * should become momentum. They never preventDefault or stop propagation, so
   * nothing downstream behaves differently. `zui` is read through a ref: the
   * hook returns a fresh object every render and the listeners must not be
   * torn down and rebuilt each time. */
  const zuiRef = useRef(zui);
  zuiRef.current = zui;

  useEffect(() => {
    const view = viewportEl.current;
    if (!view) return;

    const down = () => {
      drag.current = true;
      trail.current.length = 0;
      glide.current.vx = 0;
      glide.current.vy = 0;
    };

    /* Registered after ZUI's own pointermove, so the camera has already been
     * moved by this event by the time the sample is taken. */
    const move = () => {
      if (!drag.current) return;
      const cam = zuiRef.current.state.current;
      const arr = trail.current;
      arr.push({ t: performance.now(), x: cam.x, y: cam.y });
      while (arr.length > 2 && arr[arr.length - 1].t - arr[0].t > GLIDE.window * 2) arr.shift();
    };

    const up = () => {
      if (!drag.current) return;
      drag.current = false;
      const arr = trail.current;
      const last = arr[arr.length - 1];
      // Nothing moved, or nothing moved recently: a placement, not a throw.
      if (!last || performance.now() - last.t > GLIDE.stale) return;
      let first = last;
      for (let i = arr.length - 1; i >= 0; i--) {
        if (last.t - arr[i].t > GLIDE.window) break;
        first = arr[i];
      }
      const dt = last.t - first.t;
      if (dt < 8) return;
      let vx = (last.x - first.x) / dt;
      let vy = (last.y - first.y) / dt;
      const speed = Math.hypot(vx, vy);
      if (speed < GLIDE.floor) return;
      if (speed > GLIDE.ceiling) {
        vx = (vx / speed) * GLIDE.ceiling;
        vy = (vy / speed) * GLIDE.ceiling;
      }
      glide.current.vx = vx;
      glide.current.vy = vy;
    };

    const stop = () => { glide.current.vx = 0; glide.current.vy = 0; };

    view.addEventListener('pointerdown', down, { passive: true });
    window.addEventListener('pointermove', move, { passive: true });
    window.addEventListener('pointerup', up, { passive: true });
    window.addEventListener('pointercancel', up, { passive: true });
    view.addEventListener('wheel', stop, { passive: true });
    return () => {
      view.removeEventListener('pointerdown', down);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      view.removeEventListener('wheel', stop);
    };
  }, [viewportEl]);

  useFrame((_elapsed, delta) => {
    const view = viewportEl.current;
    if (!view) return;
    clock.current += delta;

    const state = zui.state.current;
    const viewport = { width: view.clientWidth, height: view.clientHeight };

    /* 1 — advance any flight. One authority for the camera. */
    const cmd = bridge.current.command;
    if (cmd && flight.current?.token !== cmd.token) {
      const opts = { minZoom: graph.camera.minZoom, maxZoom: graph.camera.maxZoom };
      const wire = cmd.viaEdge ? overlay.edges.find((L) => L.id === cmd.viaEdge) : undefined;
      flight.current = {
        // Following uses the wire's *live* geometry, refined endpoint and all,
        // so the camera rides the curve that is actually on screen.
        flight: wire
          ? planFollow(state, wire, cmd.target, viewport, opts)
          : planFlight(state, cmd.target, viewport, opts),
        from: clock.current,
        token: cmd.token,
      };
      glide.current.vx = 0;
      glide.current.vy = 0;
    }

    if (flight.current) {
      const { flight: f, from } = flight.current;
      const t = Math.min(1, (clock.current - from) / f.duration);
      const next = f.at(t);
      zui.zoomTo(next.scale, viewport.width / 2, viewport.height / 2);
      zui.panTo(next.x, next.y);
      if (t >= 1) {
        flight.current = null;
        bridge.current.command = null;
        bridge.current.onSettle?.();
      }
    } else if (!drag.current && (glide.current.vx !== 0 || glide.current.vy !== 0)) {
      const g = glide.current;
      // Integrate against a bounded step. A dropped frame or a tab waking up
      // hands back a delta of hundreds of milliseconds, and `v × delta` would
      // fling the plane across the scene in one jump; losing a little
      // distance on a hitch is the better failure.
      const step = Math.min(delta, 48);
      zui.panBy(g.vx * step, g.vy * step);
      const decay = Math.exp(-step / GLIDE.tau);
      g.vx *= decay;
      g.vy *= decay;
      if (Math.hypot(g.vx, g.vy) < GLIDE.floor) { g.vx = 0; g.vy = 0; }
    }

    const after = zui.state.current;
    const s = after.scale;
    const bodyPx = BODY * s;

    /* 2 — mirror the camera onto the DOM layer, same frame, same values.
     *     Replaced by jonobr1/react-two.js#41: with <ForeignObject> the HTML
     *     inherits the group matrix and this step disappears. */
    const dom = surfaceEl.current;
    if (dom) {
      const tf = `translate3d(${after.x}px, ${after.y}px, 0) scale(${s})`;
      if (tf !== wrote.current.transform) {
        wrote.current.transform = tf;
        dom.style.transform = tf;
      }
      // Hand the prose over to the canvas once a line stops being a line.
      const distant = bodyPx < DISTANT;
      if (distant !== wrote.current.distant) {
        wrote.current.distant = distant;
        dom.classList.toggle('is-distant', distant);
      }
    }
    bridge.current.scale = s;

    /* 3 — mount what the camera has come close to. Only ever grows: a page
     *     that unmounted on the way past would take its measured endpoints and
     *     line boxes with it, and the wires would snap back to the boundary. */
    /*     Not while a flight is running, and not before the opening one has
     *     been issued. ZUI starts at scale 1 translated to the origin, which
     *     is a frame in which Home fills the screen — a page would mount
     *     because of a camera state that existed for sixteen milliseconds and
     *     was never seen. And a flight that passes over the plane at reading
     *     zoom would mount everything it crossed; proximity should mount what
     *     *you* went to, not what the camera flew past. */
    if (
      bridge.current.onReveal && opened.current && !flight.current &&
      bodyPx >= REVEAL.bodyPx
    ) {
      const mx = viewport.width * REVEAL.margin;
      const my = viewport.height * REVEAL.margin;
      const enough = viewport.width * viewport.height * REVEAL.share;
      let added = false;
      for (const f of overlay.frames) {
        if (revealed.current.has(f.id)) continue;
        const x = f.x * s + after.x, y = f.y * s + after.y;
        // The frustum, inflated a little, against this page's own frame.
        const vw = Math.min(x + f.w * s, viewport.width + mx) - Math.max(x, -mx);
        const vh = Math.min(y + f.h * s, viewport.height + my) - Math.max(y, -my);
        if (vw <= 0 || vh <= 0 || vw * vh < enough) continue;
        revealed.current.add(f.id);
        added = true;
      }
      if (added) bridge.current.onReveal([...revealed.current]);
    }

    /* 4 — and onto the canvas layer, from the same three numbers. */
    const canvas = overlayEl.current;
    if (!canvas) return;
    if (ctx.current?.canvas !== canvas) ctx.current = canvas.getContext('2d');
    const c2d = ctx.current;
    if (!c2d) return;

    // A third device pixel per axis doubles the fill for strokes a pixel wide.
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    resizeOverlay(canvas, viewport.width, viewport.height, dpr);

    stepOverlay(overlay, delta, bridge.current.refinements, bridge.current.highlight);
    /* This redraws every frame now, where before a parked camera over a
     * settled graph drew nothing. Travelling pulses are what cost it: there is
     * no longer any such thing as a settled graph. The bill is one clear plus
     * 36 cubics, 72 arcs and a few hundred culled rectangles — well under a
     * millisecond — and it buys an edge that shows its direction without
     * being asked. The SVG version of the same effect was 112 attribute
     * writes a frame, which is why it was only ever on for one edge at a time. */
    drawOverlay(
      c2d,
      overlay,
      after,
      { width: viewport.width, height: viewport.height, dpr },
      clock.current,
      bridge.current.texture,
    );
  });

  // Open at the overview, framed on the whole plane. Once, and only once:
  // `useZUI` returns a fresh object each render, so without the guard every
  // re-render would re-issue this command and stamp on a flight in progress.
  useEffect(() => {
    const view = viewportEl.current;
    if (!view || opened.current) return;
    opened.current = true;
    const { minX, minY, maxX, maxY } = layout.bounds;
    const pad = graph.camera.overviewPadding;
    const scale = Math.min(
      view.clientWidth / (maxX - minX + pad * 2),
      view.clientHeight / (maxY - minY + pad * 2),
    );
    const viewport = { width: view.clientWidth, height: view.clientHeight };
    const centre = { x: (minX + maxX) / 2, y: (minY + maxY) / 2 };

    /* A deep link claims the camera in a layout effect, which runs before
     * this one — `/?p=offerings` sets its flight and then this would overrule
     * it with the overview, and every shared link would land on the map
     * instead of the page. Leave the flight alone and only put the camera
     * where the DOM already is, so it departs from the overview the first
     * paint showed rather than from ZUI's untouched identity transform. */
    if (bridge.current.command) {
      const at = centreOn({ ...centre, scale }, viewport);
      zui.zoomTo(scale, viewport.width / 2, viewport.height / 2);
      zui.panTo(at.x, at.y);
      return;
    }

    bridge.current.command = { token: 1, target: { ...centre, scale } };
    // Start parked at the destination's scale but off to one side, so the
    // opening move is a short settle rather than a jump cut.
    zui.zoomTo(scale * 0.82, viewport.width / 2, viewport.height / 2);
  }, [graph, layout, viewportEl, zui, bridge]);

  return <Group ref={surface} />;
}
