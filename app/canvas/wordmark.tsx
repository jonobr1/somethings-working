import { useEffect, useRef } from 'react';
import type { Layout } from '@/lib/graph';

// Instrument Serif at the original −.048em tracking, with each o occupying
// the advance of its upright glyph even when the italic face is showing.
const NAME = 6.331;
const CROSS = 0.195;

export function wordmarkBox(layout: Layout, cell: number) {
  const { about, dataland, home } = layout.pages;
  const gap = 6 * cell;
  const x = about.x + about.width + gap;
  const width = dataland.x - gap - x;
  const fontSize = width / (NAME + 2 * CROSS);
  const height = fontSize * (0.98 + CROSS);
  return { x, y: home.y - gap - height, width, height, fontSize };
}

export function Wordmark({ box }: { box: ReturnType<typeof wordmarkBox> }) {
  const { x, y, width, height, fontSize } = box;
  const word = useRef<HTMLSpanElement>(null);

  // The two letters share one beat, even when only one is in the frame.
  useEffect(() => {
    const name = word.current!;
    const visible = new Set<Element>();
    const observer = new IntersectionObserver(entries => {
      for (const { target, isIntersecting } of entries) {
        if (isIntersecting) visible.add(target);
        else visible.delete(target);
      }
      name.toggleAttribute('data-in-view', visible.size > 0);
    });
    for (const letter of name.children) observer.observe(letter);
    return () => observer.disconnect();
  }, []);

  return (
    <div
      className="wordmark-frame"
      style={{ left: x, top: y, width, height, fontSize }}
      role="img"
      aria-label="Something’s Working"
    >
      <span className="registration registration-tl" aria-hidden="true">+</span>
      <span className="registration registration-tr" aria-hidden="true">+</span>
      <span className="wordmark" ref={word} aria-hidden="true">
        S<span className="o1">o</span>mething’s W<span className="o2">o</span>rking
      </span>
      <span className="registration registration-bl" aria-hidden="true">+</span>
      <span className="registration registration-br" aria-hidden="true">+</span>
    </div>
  );
}
