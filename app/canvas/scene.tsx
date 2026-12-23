'use client';

import { memo, useEffect, useMemo, useRef } from 'react';
import { eases } from 'animejs';
import { Group, useFrame, useTwo, useZUI, type RefGroup } from 'react-two.js';
import type { Graph, Layout } from '@/lib/graph';
import { centreOn, planFlight, planFollow, type Flight, type Target } from '@/lib/camera';
import { editing, introCamera, playIntro } from './intro';
import { TouchZoom } from './touch-zoom';
import { wordmarkBox } from './wordmark';
import {
  BODY,
  LEGIBLE,
  buildOverlay,
  labelOpacity,
  drawOverlay,
  resizeOverlay,
  stepOverlay,
  type Texture,
} from './overlay';

export type FlightCommand = {
  target: Target;
  mode: 'intro' | 'snap' | 'fly' | 'resize';
  /** Ride this wire there instead of flying over the plane. */
  viaEdge?: string | null;
};

export type SceneBridge = {
  /** Set by the host to request a flight. Consumed on the next frame. */
  command: FlightCommand | null;
  /** Line boxes measured from mounted prose, per page, in scene units. */
  texture: Texture;
  /** Edge id under the pointer, or null. */
  highlight: string | null;
  /** Written every frame so the host can read camera state without re-rendering. */
  scale: number;
  /** Pages the camera has come close enough to that they should mount. */
  onReveal?: (ids: string[]) => void;
  /** Where the camera came to rest, once it has. Drives the address bar. */
  onPlace?: (at: Place | null) => void;
};

/** A camera at rest after a manual gesture. */
export type Place = {
  pageId: string;
  anchor: string | null;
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

/** The same throw, for zoom. Velocity is measured in log-scale per
 *  millisecond, which is the space ZUI's own `zoomBy` works in and the space
 *  zooming is even in: a constant velocity here doubles the scale in a
 *  constant time, whatever the scale happens to be. A pinch and a wheel both
 *  feed it, and both are judged by the same staleness rule as a pan — hold
 *  the pinch still before letting go and it stops where you left it. */
const ZOOM = {
  /** Below this the glide is over: 230ms of it moves the scale under a tenth
   *  of a percent. */
  floor: 0.00004,
  /** A flick should not cross the zoom range: e^(0.005 × 230) ≈ 3.2x. */
  ceiling: 0.005,
};

const TAP_ZOOM_MS = 350;
const CLICK_SLOP = 6; // CSS pixels, independent of the camera scale.

type ActiveFlight =
  | { kind: 'page'; from: number; flight: Flight }
  | { kind: 'tap'; from: number; x: number; y: number; start: number; end: number };

/** The camera has to be this still before the prose is re-rastered and the
 *  address bar is rewritten. */
const SETTLE = 180;

const clampTo = (v: number, max: number) => Math.max(-max, Math.min(max, v));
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

export const Scene = memo(function Scene({
  graph,
  layout,
  readingScale,
  readingCenterX,
  bridge,
  surfaceEl,
  viewportEl,
  overlayEl,
  labelsEl,
}: {
  graph: Graph;
  layout: Layout;
  readingScale: number;
  readingCenterX: number;
  bridge: React.MutableRefObject<SceneBridge>;
  surfaceEl: React.RefObject<HTMLDivElement | null>;
  viewportEl: React.RefObject<HTMLDivElement | null>;
  overlayEl: React.RefObject<HTMLCanvasElement | null>;
  labelsEl: React.RefObject<HTMLDivElement | null>;
}) {
  /* The two.js scene graph is deliberately empty. react-two.js is here for the
   * camera — ZUI's input model and the frame clock — and the group it drives is
   * the one authority both layers read, in the same frame, from the same three
   * numbers: the HTML pages take a CSS transform, the embellishment canvas
   * folds them into its own point transform. Two renderers, one camera, with
   * no state to keep in step.
   *
   * Everything that used to hang off this group — page frames, link curves,
   * ports — now draws in `overlay.ts`, for the reason stated at its top. */
  const { two } = useTwo();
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

  const flight = useRef<ActiveFlight | null>(null);
  const intro = useRef<ReturnType<typeof playIntro> | null>(null);
  const logo = useMemo(() => wordmarkBox(layout, graph.units.cell), [layout, graph.units.cell]);
  const clock = useRef(0);
  const ctx = useRef<CanvasRenderingContext2D | null>(null);

  const drag = useRef(false);
  const press = useRef({ x: 0, y: 0, dragged: false, touch: false });
  const trail = useRef<{ t: number; x: number; y: number; z: number }[]>([]);
  const glide = useRef({ vx: 0, vy: 0, vz: 0, ax: 0, ay: 0 });
  /** Live pointers, so a pinch is only released when the last finger lifts. */
  const touches = useRef(new Map<number, { x: number; y: number }>());
  const touchZoom = useMemo(() => new TouchZoom(), []);
  const centre = useRef({ x: 0, y: 0 });
  /** A wheel gesture has no end event; this is how we notice it stopped. */
  const wheel = useRef({ last: 0, x: 0, y: 0, live: false });
  const still = useRef(0);
  const movedByUser = useRef(false);
  /** Set by the listener effect, called by the frame loop. */
  const stopWheel = useRef<() => void>(() => {});
  const revealed = useRef<Set<string>>(new Set());
  const opened = useRef(false);

  // Last values actually written to the DOM. NaN forces the first frame.
  const wrote = useRef({
    transform: '',
    prose: -1,
    distant: null as boolean | null,
    moving: false,
  });

  useEffect(() => {
    const view = viewportEl.current;
    // Register after ZUI's listeners for the mounted renderer.
    if (!two || !view) return;

    const skip = () => {
      if (intro.current && !editing) bridge.current.command = { target: intro.current.target, mode: 'snap' };
    };
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onKey = (event: KeyboardEvent) => {
      if (!intro.current || editing) return;
      if (event.key === 'Escape' || event.key === 'Tab' || event.key === ' ') {
        event.preventDefault();
        skip();
      }
    };

    // The viewport clips instead of scrolling. Give keyboard focus the
    // same protection a scrolling document would, without moving on click.
    const onFocus = (event: FocusEvent) => {
      const el = event.target;
      if (!(el instanceof HTMLElement) || !el.matches(':focus-visible') || intro.current) return;
      const box = el.getBoundingClientRect();
      const clip = view.getBoundingClientRect();
      const dx = box.left < clip.left ? clip.left - box.left + 16
        : box.right > clip.right ? clip.right - box.right - 16 : 0;
      const dy = box.top < clip.top ? clip.top - box.top + 16
        : box.bottom > clip.bottom ? clip.bottom - box.bottom - 16 : 0;
      if (dx || dy) zui.panBy(dx, dy);
    };

    /* The release velocity of whichever gesture just ended. A wheel moves the
     * camera's translation too — an anchored zoom slides the plane under the
     * cursor — so only a pointer release is allowed to throw a pan, or every
     * scroll would end in a sideways skid. */
    const launch = (withPan: boolean) => {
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

      if (withPan) {
        let vx = (last.x - first.x) / dt;
        let vy = (last.y - first.y) / dt;
        const speed = Math.hypot(vx, vy);
        if (speed > GLIDE.ceiling) {
          vx = (vx / speed) * GLIDE.ceiling;
          vy = (vy / speed) * GLIDE.ceiling;
        }
        if (speed >= GLIDE.floor) {
          glide.current.vx = vx;
          glide.current.vy = vy;
        }
      }

      // And the pinch half of the same gesture.
      const vz = clampTo((last.z - first.z) / dt, ZOOM.ceiling);
      if (Math.abs(vz) >= ZOOM.floor) {
        glide.current.vz = vz;
        glide.current.ax = centre.current.x;
        glide.current.ay = centre.current.y;
      }
    };

    // A link moves with the pointer during a pan. Remember any excursion
    // beyond tap tolerance, even if the pointer returns to its starting point.
    const trackTravel = (event: PointerEvent) => {
      const start = press.current;
      if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > CLICK_SLOP) start.dragged = true;
    };
    const guardClick = (event: MouseEvent) => {
      if (event.detail === 0) return;
      // Firefox can report detail 1 for Enter, with no pointing device.
      if (event instanceof PointerEvent && event.pointerId === -1) return;
      if (!press.current.dragged) {
        // WebKit can deliver a mouse click for a touch. Use the original
        // pointer type so mouse and keyboard links still open immediately.
        if (!press.current.touch || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        const link = event.target instanceof Element && event.target.closest<HTMLAnchorElement>('a[data-media-link]');
        if (!link) return;
        touchZoom.followTap(link);
      }
      event.preventDefault();
      event.stopPropagation();
    };
    // Keep the pointer stream on the canvas in browsers without -webkit-user-drag.
    const preventNativeDrag = (event: DragEvent) => {
      if (event.target instanceof Element && event.target.closest('a, img')) event.preventDefault();
    };
    const down = (event: PointerEvent) => {
      press.current = {
        x: event.clientX, y: event.clientY, dragged: touches.current.size > 0, touch: event.pointerType === 'touch',
      };
      // Stop the animation immediately. A quick repeat should reverse the
      // intended step even when the camera has barely started moving.
      const depth = flight.current?.kind === 'tap' ? flight.current.end : zui.state.current.scale;
      if (flight.current?.kind === 'tap') flight.current = null;
      if (intro.current || flight.current || bridge.current.command) touchZoom.reset();
      else touchZoom.down(event, touches.current.size, depth);
      skip();
      drag.current = true;
      wheel.current.live = false;
      trail.current.length = 0;
      touches.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
      centre.current = { x: event.clientX, y: event.clientY };
      glide.current.vx = 0;
      glide.current.vy = 0;
      glide.current.vz = 0;
    };

    /* Registered after ZUI's own pointermove, so the camera has already been
     * moved by this event by the time the sample is taken. */
    const move = (event: PointerEvent) => {
      const previous = touches.current.get(event.pointerId);
      if (!previous) return;
      trackTravel(event);
      touches.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
      const zoom = touchZoom.move(event, previous, zui.state.current.scale);
      if (zoom) {
        // ZUI already panned by this pointer delta. Undo it before the next
        // paint so only the zoom around the second tap reaches the screen.
        zui.panBy(previous.x - event.clientX, previous.y - event.clientY);
        if (zoom.delta) {
          zui.zoomBy(zoom.delta, zoom.anchor.x, zoom.anchor.y);
          movedByUser.current = true;
        }
        return;
      }
      movedByUser.current = true;
      // Two fingers zoom about the point between them, so that is where the
      // zoom glide has to carry on from.
      let cx = 0, cy = 0;
      for (const t of touches.current.values()) { cx += t.x; cy += t.y; }
      const n = touches.current.size || 1;
      centre.current = { x: cx / n, y: cy / n };

      const cam = zui.state.current;
      const arr = trail.current;
      arr.push({ t: performance.now(), x: cam.x, y: cam.y, z: Math.log(cam.scale) });
      while (arr.length > 2 && arr[arr.length - 1].t - arr[0].t > GLIDE.window * 2) arr.shift();
    };

    const up = (event: PointerEvent) => {
      if (!touches.current.delete(event.pointerId)) return;
      // The final movement can arrive with the release instead of a move.
      if (event.type === 'pointerup') trackTravel(event);
      else press.current.dragged = true;
      const step = touchZoom.up(event, touches.current.size, readingScale);
      // One finger of a pinch lifting is not the end of the gesture; the
      // other is still driving the camera, and throwing now would fight it.
      if (touches.current.size > 0) {
        trail.current.length = 0;
        return;
      }
      drag.current = false;
      if (!step) {
        // Click slop is tighter than the zoom recognizer's tap tolerance.
        // A short pan must not turn the next deliberate tap into a zoom.
        if (press.current.dragged) touchZoom.reset();
        return;
      }
      if (step === 'pan') return launch(true);
      const { x, y } = step;
      const start = zui.state.current.scale;
      const end = Math.max(graph.camera.minZoom, Math.min(graph.camera.maxZoom, step.scale));
      if (start === end) return;
      movedByUser.current = true;
      if (motion.matches) zui.zoomTo(end, x, y);
      else flight.current = { kind: 'tap', from: clock.current, x, y, start, end };
    };

    /* ZUI has already applied this event's zoom by the time this runs, so the
     * sample is of the camera and not of the deltas — which means trackpad,
     * mouse wheel and pinch all measure the same quantity in the same units. */
    const spin = (event: WheelEvent) => {
      if (touches.current.size) press.current.dragged = true;
      touchZoom.reset();
      if (flight.current?.kind === 'tap') flight.current = null;
      skip();
      movedByUser.current = true;
      glide.current.vx = 0;
      glide.current.vy = 0;
      glide.current.vz = 0;
      const cam = zui.state.current;
      const arr = trail.current;
      const now = performance.now();
      if (!wheel.current.live) arr.length = 0;
      arr.push({ t: now, x: cam.x, y: cam.y, z: Math.log(cam.scale) });
      while (arr.length > 2 && arr[arr.length - 1].t - arr[0].t > GLIDE.window * 2) arr.shift();
      wheel.current = { last: now, x: event.clientX, y: event.clientY, live: true };
    };

    /* A wheel gesture ends by going quiet. The frame loop watches for that and
     * calls this; a trackpad's own momentum has already decayed to nothing by
     * then, so what this adds is a tail on a gesture that stopped abruptly. */
    stopWheel.current = () => {
      centre.current = { x: wheel.current.x, y: wheel.current.y };
      launch(false);
    };

    motion.addEventListener('change', skip);
    window.addEventListener('keydown', onKey);
    view.addEventListener('focusin', onFocus);
    view.addEventListener('click', guardClick, true);
    view.addEventListener('auxclick', guardClick, true);
    view.addEventListener('dragstart', preventNativeDrag);
    view.addEventListener('pointerdown', down, { passive: true });
    window.addEventListener('pointermove', move, { passive: true });
    window.addEventListener('pointerup', up, { passive: true });
    window.addEventListener('pointercancel', up, { passive: true });
    window.addEventListener('lostpointercapture', up, { passive: true });
    view.addEventListener('wheel', spin, { passive: true });
    return () => {
      touchZoom.reset();
      motion.removeEventListener('change', skip);
      window.removeEventListener('keydown', onKey);
      view.removeEventListener('focusin', onFocus);
      view.removeEventListener('click', guardClick, true);
      view.removeEventListener('auxclick', guardClick, true);
      view.removeEventListener('dragstart', preventNativeDrag);
      view.removeEventListener('pointerdown', down);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      window.removeEventListener('lostpointercapture', up);
      view.removeEventListener('wheel', spin);
    };
  }, [two, viewportEl, zui, bridge, touchZoom, readingScale, graph.camera]);

  useEffect(() => () => { intro.current?.dispose(); }, []);

  useFrame((_elapsed, delta) => {
    const view = viewportEl.current;
    if (!view || !zui.instance.current) return;
    clock.current += delta;

    const state = zui.state.current;
    const viewport = { width: view.clientWidth, height: view.clientHeight };
    // Read the Safari bleed before changing the surface or map labels.
    // Reading it after those writes forces layout in the middle of the frame.
    const canvas = overlayEl.current;
    const overlayHeight = canvas?.clientHeight ?? 0;
    const overlayTop = canvas?.offsetTop ?? 0;

    /* 1 — advance any flight. One authority for the camera. */
    const cmd = bridge.current.command;
    if (cmd) {
      bridge.current.command = null;
      opened.current = true;
      movedByUser.current = false;
      touchZoom.reset();
      flight.current = null;
      glide.current.vx = 0;
      glide.current.vy = 0;
      glide.current.vz = 0;
      wheel.current.live = false;
      if (intro.current && cmd.mode === 'resize') {
        intro.current.target = cmd.target;
      } else {
        intro.current?.dispose();
        intro.current = null;
        const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        if (cmd.mode === 'intro' && (!reduce || editing)) {
          intro.current = playIntro(view, cmd.target);
        } else if (cmd.mode === 'fly' && !reduce) {
          const wire = cmd.viaEdge ? overlay.edges.find((L) => L.id === cmd.viaEdge) : undefined;
          flight.current = {
            kind: 'page',
            flight: wire
              ? planFollow(state, wire, cmd.target, viewport, graph.camera)
              : planFlight(state, cmd.target, viewport, graph.camera),
            from: clock.current,
          };
        } else {
          const at = centreOn(cmd.target, viewport);
          zui.zoomTo(at.scale, viewport.width / 2, viewport.height / 2);
          zui.panTo(at.x, at.y);
        }
      }
    }
    if (!opened.current || (intro.current && !intro.current.ready)) return;

    // A wheel gesture that has gone quiet is a wheel gesture that ended.
    if (wheel.current.live && !drag.current && !flight.current &&
        performance.now() - wheel.current.last > GLIDE.stale) {
      wheel.current.live = false;
      stopWheel.current();
    }

    if (intro.current) {
      const run = intro.current;
      // Paint the landing before enabling Home's animations on the next frame.
      const landed = run.done;
      if (!landed) run.advance();
      const at = introCamera(run.shot, logo, run.target, viewport);
      zui.zoomTo(at.scale, viewport.width / 2, viewport.height / 2);
      zui.panTo(at.x, at.y);
      if (landed) {
        run.dispose();
        intro.current = null;
      }
    } else if (flight.current?.kind === 'tap') {
      const { from, start, end, x, y } = flight.current;
      const t = Math.min(1, (clock.current - from) / TAP_ZOOM_MS);
      zui.zoomTo(start + (end - start) * eases.inOutSine(t), x, y);
      if (t >= 1) flight.current = null;
    } else if (flight.current) {
      const { flight: f, from } = flight.current;
      const t = Math.min(1, (clock.current - from) / f.duration);
      const next = f.at(t);
      zui.zoomTo(next.scale, viewport.width / 2, viewport.height / 2);
      zui.panTo(next.x, next.y);
      if (t >= 1) flight.current = null;
    } else if (!drag.current && (glide.current.vx !== 0 || glide.current.vy !== 0 || glide.current.vz !== 0)) {
      const g = glide.current;
      // Integrate against a bounded step. A dropped frame or a tab waking up
      // hands back a delta of hundreds of milliseconds, and `v × delta` would
      // fling the plane across the scene in one jump; losing a little
      // distance on a hitch is the better failure.
      const step = Math.min(delta, 48);
      if (g.vx !== 0 || g.vy !== 0) zui.panBy(g.vx * step, g.vy * step);
      // Zoom carries on about the point the gesture was centred on, so the
      // thing under the cursor stays under the cursor as it coasts.
      if (g.vz !== 0) zui.zoomBy(g.vz * step, g.ax, g.ay);
      const decay = Math.exp(-step / GLIDE.tau);
      g.vx *= decay;
      g.vy *= decay;
      g.vz *= decay;
      if (Math.hypot(g.vx, g.vy) < GLIDE.floor) { g.vx = 0; g.vy = 0; }
      if (Math.abs(g.vz) < ZOOM.floor) g.vz = 0;
    }

    const after = zui.state.current;
    const s = after.scale;
    const bodyPx = BODY * s;
    const labelAlpha = labelOpacity(bodyPx);

    /* 2 — mirror the camera onto the DOM layer, same frame, same values.
     *     Replaced by jonobr1/react-two.js#41: with <ForeignObject> the HTML
     *     inherits the group matrix and this step disappears. */
    const dom = surfaceEl.current;
    if (dom) {
      // The intro zooms across the entire plane. Forcing a composited
      // layer here makes WebKit allocate large tiles during both zooms.
      const position = intro.current
        ? `translate(${after.x}px, ${after.y}px)`
        : `translate3d(${after.x}px, ${after.y}px, 0)`;
      const tf = `${position} scale(${s})`;
      if (tf !== wrote.current.transform) {
        wrote.current.transform = tf;
        dom.style.transform = tf;
        dom.classList.toggle('is-zoomed-out', bodyPx < LEGIBLE);
        still.current = 0;
        /* Promote the prose to its own layer for the duration of the move.
         * While it is promoted the browser reuses one raster, which is what
         * makes the move cheap and what makes the type soft at any scale it
         * was not rastered at. */
        if (!wrote.current.moving) {
          wrote.current.moving = true;
          dom.classList.add('is-moving');
        }
      } else if (wrote.current.moving) {
        still.current += delta;
        // Stopped. Hand the layer back and let the text be painted at the
        // size it is actually being read at.
        if (still.current >= SETTLE) {
          wrote.current.moving = false;
          dom.classList.remove('is-moving');
          // CSS transforms don't contribute to responsive image selection.
          // Let the browser upgrade covers once the camera rests, retaining
          // the larger source on the way back out.
          if (s > 1) {
            const width = Math.ceil(layout.measure * s);
            for (const image of dom.querySelectorAll<HTMLImageElement>('.media-art[sizes]')) {
              if (width > parseInt(image.sizes, 10)) image.sizes = `${width}px`;
            }
          }
        }
      }
      /* Hand the prose over to the canvas as a line stops being a line —
       * across exactly the band the map labels rise on, so that a page's own
       * heading and its pill, which are the same word in the same place,
       * dissolve into one another rather than both being legible at once.
       * One custom property on the surface, inherited by every page, written
       * only when it changes: tied to the camera the crossfade belongs to the
       * zoom, where a timed transition at a threshold ran on its own clock
       * and arrived after the zoom that triggered it had finished. */
      const prose = Math.round((1 - labelAlpha) * 1000) / 1000;
      if (prose !== wrote.current.prose) {
        wrote.current.prose = prose;
        dom.style.setProperty('--prose', String(prose));
      }
      // Gone, rather than invisible: it should not still be taking the clicks.
      const distant = prose <= 0;
      if (distant !== wrote.current.distant) {
        wrote.current.distant = distant;
        dom.classList.toggle('is-distant', distant);
      }
    }
    bridge.current.scale = s;
    if (!view.hasAttribute('data-ready')) view.setAttribute('data-ready', '');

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
      bridge.current.onReveal && !intro.current && !flight.current &&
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

    /* 3b — the map labels. Real anchors in the DOM, placed from this same
     *      camera at a constant size: the page's name where its heading would
     *      be if you could read it, and the way you get there from the map. */
    const labels = labelsEl.current;
    if (labels) {
      const kids = labels.children;
      for (let i = 0; i < overlay.frames.length; i++) {
        const el = kids[i] as HTMLElement | undefined;
        if (!el) continue;
        const f = overlay.frames[i];
        const x = f.x * s + after.x;
        const y = f.y * s + after.y;
        const off =
          labelAlpha <= 0.004 ||
          x > viewport.width || y > viewport.height ||
          x + f.w * s < 0 || y + f.h * s < 0;
        if (off) {
          if (el.style.display !== 'none') el.style.display = 'none';
          continue;
        }
        if (el.style.display === 'none') el.style.display = '';
        el.style.transform = `translate3d(${Math.round(x)}px, ${Math.round(y) - 30}px, 0)`;
        el.style.opacity = labelAlpha.toFixed(3);
      }
    }

    // A deliberate navigation already has a URL. Only infer a new reading
    // position after the user has moved the camera and let it settle.
    if (bridge.current.onPlace && movedByUser.current && !intro.current &&
        !flight.current && !drag.current && still.current >= SETTLE) {
      movedByUser.current = false;
      // The center of a spread can be in the fold, outside both columns.
      const cx = (readingCenterX - after.x) / s;
      const cy = (viewport.height / 2 - after.y) / s;
      let pageId: string | null = null;
      for (const f of overlay.frames) {
        if (cx >= f.x && cx <= f.x + f.w && cy >= f.y && cy <= f.y + f.h) { pageId = f.id; break; }
      }
      // Being over a page is not the same as reading it; from the map the
      // centre of the viewport is over something most of the time.
      if (pageId && bodyPx < REVEAL.bodyPx) pageId = null;
      let anchor: string | null = null;
      if (pageId) {
        const place = layout.pages[pageId];
        // The last heading above the top third of the view — the one whose
        // section you are in, which is what an anchor in a URL means.
        const probe = (viewport.height / 3 - after.y) / s - place.y;
        let best = -Infinity;
        for (const [id, a] of Object.entries(place.anchors)) {
          if (a.y <= probe && a.y > best) { best = a.y; anchor = id; }
        }
      }
      bridge.current.onPlace(pageId ? { pageId, anchor } : null);
    }

    /* 4 — and onto the canvas layer, from the same three numbers. */
    if (!canvas) return;
    if (ctx.current?.canvas !== canvas) ctx.current = canvas.getContext('2d');
    const c2d = ctx.current;
    if (!c2d) return;

    // A third device pixel per axis doubles the fill for strokes a pixel wide.
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    resizeOverlay(canvas, viewport.width, overlayHeight, dpr);

    stepOverlay(overlay, delta, bridge.current.highlight);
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
      { ...after, y: after.y - overlayTop },
      { width: viewport.width, height: overlayHeight, dpr },
      clock.current,
      bridge.current.texture,
    );
  });

  return <Group ref={surface} />;
});
