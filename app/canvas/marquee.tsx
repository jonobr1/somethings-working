import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';

const GAP = 32;
const SPEED = 50; // Canvas units per second

/** Adapted from the lnm-explorer marquee. Keep both hover states on the
 * same track so changing the link color never restarts its movement. */
export function Marquee({ children }: { children: ReactNode }) {
  const frame = useRef<HTMLSpanElement>(null);
  const track = useRef<HTMLSpanElement>(null);
  const [duration, setDuration] = useState(0);

  useEffect(() => {
    const box = frame.current!;
    const content = track.current!;
    // Layout widths ignore the camera transform. Watching both boxes also
    // catches font loading, changes of measure and reduced-motion changes.
    const size = new ResizeObserver(() => {
      const width = content.offsetWidth;
      setDuration(width > box.clientWidth + 1 ? (width + GAP) / SPEED : 0);
    });
    size.observe(box);
    size.observe(content);

    const visibility = new IntersectionObserver(([entry]) => {
      box.toggleAttribute('data-visible', entry.isIntersecting);
    });
    visibility.observe(box);
    return () => {
      size.disconnect();
      visibility.disconnect();
    };
  }, []);

  return (
    <span className="marquee" ref={frame} data-overflow={duration > 0 || undefined}>
      <span
        className="marquee-track"
        ref={track}
        style={{ animationDuration: `${duration}s`, '--marquee-gap': `${GAP}px` } as CSSProperties}
      >
        {children}
        {duration > 0 && <span className="marquee-repeat" aria-hidden="true">{children}</span>}
      </span>
    </span>
  );
}
