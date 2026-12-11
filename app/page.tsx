import type { Metadata, Viewport } from 'next';
import { loadGraph } from '@/lib/graph.server';
import { CanvasRoot } from './canvas/canvas-root';

export const revalidate = 3600;

export const viewport: Viewport = {
  viewportFit: 'cover',
};

export const metadata: Metadata = {
  title: 'Something’s Working — closing the gap between what’s imagined and what’s real',
  description:
    'Closing the gap between what’s imagined and what’s real. A technology innovation studio rooted in graphic design, presented as one continuous plane.',
  /* Said out loud, because `/home` points here: this is the original. */
  alternates: { canonical: '/' },
};

export default async function Home() {
  const graph = await loadGraph();
  return (
    <div className="canvas-page">
      <CanvasRoot graph={graph} />
    </div>
  );
}
