// Time in ms, distances in CSS pixels. A second press inside the interval
// can be held as long as needed before starting a one-finger zoom.
const HOLD = 280;
const INTERVAL = 340;
const RADIUS = 36;
const TRAVEL = 10;
const DRAG_THRESHOLD = 6;
const PIXELS_PER_DOUBLING = 120;

type Point = { x: number; y: number };
type Contact = Point & { id: number; time: number };
type Gesture =
  | { kind: 'first' | 'waiting' | 'second' | 'drag'; start: Contact; depth: number }
  | { kind: 'pair'; start: Contact; other: Contact; depth: number };

function distance(point: Point, event: PointerEvent) {
  return Math.hypot(event.clientX - point.x, event.clientY - point.y);
}

/** Recognize touch zoom alongside ZUI's ordinary one-finger pan and pinch. */
export class TouchZoom {
  private gesture: Gesture | null = null;
  private pendingLink?: number;

  reset() {
    window.clearTimeout(this.pendingLink);
    this.pendingLink = undefined;
    this.gesture = null;
  }

  // Only a completed first tap can open media. The next contact cancels
  // it on pointerdown, even if the second finger stays down to zoom.
  followTap(link: HTMLAnchorElement) {
    if (this.gesture?.kind !== 'waiting' || this.pendingLink !== undefined) return;
    this.pendingLink = window.setTimeout(() => {
      this.reset();
      if (link.isConnected) link.click();
    }, INTERVAL);
  }

  down(event: PointerEvent, held: number, depth: number) {
    const previous = this.gesture;
    this.reset();
    if (event.pointerType !== 'touch' ||
        (event.target instanceof Element && event.target.closest('a:not([data-media-link]), button, input, label, select, textarea'))) return;

    const start = { x: event.clientX, y: event.clientY, time: event.timeStamp, id: event.pointerId };
    if (held === 0 && event.isPrimary) {
      if (previous?.kind === 'waiting' && start.time - previous.start.time <= INTERVAL &&
          distance(previous.start, event) <= RADIUS) {
        this.gesture = { kind: 'second', start, depth: previous.depth };
      } else {
        this.gesture = { kind: 'first', start, depth };
      }
    } else if (held === 1 && (previous?.kind === 'first' || previous?.kind === 'second')) {
      this.gesture = { kind: 'pair', start: previous.start, other: start, depth };
    }
  }

  private moved(event: PointerEvent) {
    const g = this.gesture;
    if (!g) return false;
    const origin = g.kind === 'pair' && event.pointerId === g.other.id ? g.other : g.start;
    return distance(origin, event) > TRAVEL;
  }

  /** Return a log-scale increment only while the second press owns the drag. */
  move(event: PointerEvent, previous: Point, scale: number) {
    const g = this.gesture;
    if (!g) return;
    // A small pinch can change the scale appreciably even when neither
    // finger has left the usual tap tolerance.
    if (g.kind === 'pair' && Math.abs(scale / g.depth - 1) > 0.04) {
      this.reset();
      return;
    }
    if (g.kind === 'second' || g.kind === 'drag') {
      // Include the initial travel once the drag is clear. Incremental changes
      // after that let the finger reverse immediately at either zoom limit.
      const dy = event.clientY - (g.kind === 'drag' ? previous.y : g.start.y);
      if (g.kind === 'drag' || Math.abs(dy) >= DRAG_THRESHOLD) {
        g.kind = 'drag';
        const delta = dy * Math.LN2 / PIXELS_PER_DOUBLING;
        return { anchor: g.start, delta };
      }
      if (!this.moved(event)) return { anchor: g.start, delta: 0 };
    }
    if (this.moved(event)) this.reset();
  }

  up(event: PointerEvent, remaining: number, readingScale: number): (Point & { scale: number }) | 'pan' | null {
    const g = this.gesture;
    if (event.type !== 'pointerup') {
      this.reset();
      return null;
    }
    if (!g) return 'pan';
    if (g.kind === 'drag' || this.moved(event) || event.timeStamp - g.start.time > HOLD) {
      this.reset();
      return null;
    }
    if (remaining) return null;
    this.reset();
    const { start, depth } = g;
    if (g.kind === 'pair') {
      return { x: (start.x + g.other.x) / 2, y: (start.y + g.other.y) / 2, scale: depth / 2 };
    }
    if (g.kind === 'first') {
      this.gesture = { kind: 'waiting', start: { ...start, time: event.timeStamp }, depth };
      return null;
    }
    // Ignore rounding noise around the reading size, but let even a small
    // pinch-in be undone with a double-tap.
    const scale = depth > readingScale * 1.01 ? readingScale : Math.min(depth * 2, readingScale * 2);
    return { x: start.x, y: start.y, scale };
  }
}
