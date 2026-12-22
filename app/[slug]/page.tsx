import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { loadGraph } from '@/lib/graph.server';
import { pageById } from '@/lib/graph';
import { metadataForPage } from '@/lib/metadata';

export const revalidate = 3600;

export async function generateStaticParams() {
  const graph = await loadGraph();
  return graph.pages.map((page) => ({ slug: page.id }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  return metadataForPage(slug);
}

// The shared layout owns the canvas and renders this route's full text.
export default async function Section({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const graph = await loadGraph();
  if (!pageById(graph, slug)) notFound();
  return null;
}
