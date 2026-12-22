import type { MetadataRoute } from 'next';
import { loadGraph } from '@/lib/graph.server';
import { SITE_URL } from '@/lib/site';

/**
 * One URL per thing there is to read.
 *
 * Both `/` and the `/home` alias focus the same page on the canvas.
 * List its canonical URL once.
 *
 * `changefreq` and `priority` used to be here and are gone: Google ignores
 * both outright, and a number that looks like a signal and is not one is
 * worse than no number. `lastmod`, which is read, comes from the page's own
 * `updated` date.
 */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const graph = await loadGraph();
  const home = graph.pages.find((page) => page.kind === 'home');

  return [
    { url: SITE_URL, lastModified: home?.citation.updated ?? graph.generatedAt },
    ...graph.pages
      .filter((page) => page.kind !== 'home')
      .map((page) => ({
        url: `${SITE_URL}/${page.id}`,
        lastModified: page.citation.updated ?? graph.generatedAt,
      })),
  ];
}
