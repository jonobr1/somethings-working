/* One colour per destination.
 *
 * A wire's colour answers "where does this go?" before you follow it, which is
 * the only question a node graph's edges can usefully answer at a glance. So
 * the key is the target page, not the link text: every wire into Offerings is
 * the same colour, on the curve, on both of its ports, on its frame label and
 * behind its pill on the map. Four places, one hash, nothing to keep in step.
 *
 * Hashed rather than assigned, so adding a page never renumbers the others.
 * But a bare `hash % n` collides at about n = 4 for seven keys — and two
 * destinations sharing a colour is worse than no colour at all, because it
 * reads as a claim about the graph that isn't true. So the hash picks a seat
 * and a linear probe finds the next free one. Order comes from the sorted key
 * list, never from insertion, so the assignment is identical on the server and
 * in the browser and cannot shift between renders.
 */

/** Mid-dark, muted, roughly even around the wheel, and all legible on paper
 *  at a stroke a pixel wide. Ten seats for seven pages. */
export const PALETTE = [
  '#b34a2d', // terracotta
  '#2a5fa6', // slate
  '#3f7a3a', // moss
  '#a33a69', // plum
  '#8a6a12', // ochre
  '#16756e', // teal
  '#6a4aa6', // violet
  '#6f5540', // umber
  '#2f6aa8', // harbour
  '#9c4b1f', // rust
] as const;

/** FNV-1a. Small, stable, and no dependence on the host's string hashing. */
function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Stable colour per key. Sorted input, linear probing: distinct colours for
 *  as many keys as there are seats, and the same answer everywhere. */
export function assignColors(keys: string[], palette: readonly string[] = PALETTE): Map<string, string> {
  const out = new Map<string, string>();
  const taken = new Array<boolean>(palette.length).fill(false);
  for (const key of [...keys].sort()) {
    let i = hash(key) % palette.length;
    // Past capacity every seat is taken; the probe wraps and we double up,
    // which is the honest degradation rather than an exception.
    for (let n = 0; n < palette.length && taken[i]; n++) i = (i + 1) % palette.length;
    taken[i] = true;
    out.set(key, palette[i]);
  }
  return out;
}

/** `#rrggbb` → `rgba(r, g, b, a)`, for the canvas, which has no colour-mix. */
export function withAlpha(hex: string, alpha: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}
