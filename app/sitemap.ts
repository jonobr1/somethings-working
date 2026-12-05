import type { MetadataRoute } from 'next';
import { loadGraph } from '@/lib/graph.server';
import { SITE_URL } from '@/lib/site';

/**
 * One URL per thing there is to read.
 *
 * The home page is the canvas at `/`, and `/home` is the same writing served
 * as a document — so only the first is listed, and the second points at it
 * with a canonical link (see `app/[slug]/page.tsx`). Submitting both was
 * submitting the same page twice, which leaves the choice of which one is
 * real to the search engine rather than to us.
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
