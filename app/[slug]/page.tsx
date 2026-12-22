import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { loadGraph } from '@/lib/graph.server';
import { pageById, pageHref, runsToText } from '@/lib/graph';
import { documentTitle } from '@/lib/site';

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
  const graph = await loadGraph();
  const page = pageById(graph, slug);
  if (!page) return {};

  const lede = page.blocks.find((b) => b.type === 'lede') ?? page.blocks.find((b) => b.type === 'h1');
  const description = runsToText(lede?.runs).slice(0, 180);
  const canonical = pageHref(page.id);

  return {
    title: documentTitle(page.title),
    description,
    alternates: { canonical },
    openGraph: { title: page.title, description, type: 'article', url: canonical },
  };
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
