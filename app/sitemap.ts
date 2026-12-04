import type { MetadataRoute } from 'next';
import { loadGraph } from '@/lib/graph.server';

const BASE = process.env.SITE_URL ?? 'https://somethingsworking.com';

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const graph = await loadGraph();
  return [
    { url: BASE, changeFrequency: 'monthly', priority: 1 },
    ...graph.pages.map((page) => ({
      url: `${BASE}/${page.id}`,
      lastModified: page.citation.updated ?? graph.generatedAt,
      changeFrequency: 'monthly' as const,
      priority: page.kind === 'case-study' ? 0.8 : 0.9,
    })),
  ];
}
