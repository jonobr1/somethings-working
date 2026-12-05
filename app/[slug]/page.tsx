import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { loadGraph } from '@/lib/graph.server';
import { pageById, runsToText, splitMarginalia } from '@/lib/graph';
import { documentTitle } from '@/lib/site';
import { BlockView, CitationBlock, Copy, MarginNote } from '../canvas/blocks';

export const revalidate = 3600;

/**
 * The crawlable half. Every page on the canvas is also a complete document at
 * its own URL, rendered from the same blocks by the same components, so the
 * canvas never has to be the only way in. This is also the no-JS fallback and
 * the permalink target.
 */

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

  const lede = page.blocks.find((b) => b.type === 'lede');
  const description = runsToText(lede?.runs).slice(0, 180);

  /* The home page is the canvas at `/`; this is the same writing served as a
   * document, so it points there rather than competing with it. Every other
   * page is its own canonical. */
  const canonical = page.kind === 'home' ? '/' : `/${page.id}`;

  return {
    title: documentTitle(page.title),
    description,
    alternates: { canonical },
    openGraph: { title: page.title, description, type: 'article', url: canonical },
  };
}

export default async function DocumentPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const graph = await loadGraph();
  const page = pageById(graph, slug);
  if (!page) notFound();

  const { column, notes } = splitMarginalia(page);

  return (
    <main className="document">
      <header className="doc-head">
        <p className="eyebrow">{page.kind.replace('-', ' ')}</p>
        <h1 className="doc-title"><Copy text={page.title} /></h1>
        <Link className="back" href={`/?p=${page.id}`}>
          Open on the canvas →
        </Link>
      </header>

      <aside className="gutter">
        <CitationBlock page={page} />
        {notes.map((note, i) => (
          <MarginNote key={i} block={note} index={i} />
        ))}
      </aside>

      <article className="prose">
        {column.map((block, i) => (
          <div className="block" key={i} data-block={block.type}>
            <BlockView block={block} />
          </div>
        ))}
      </article>

      <nav className="cta" aria-label="Other pages">
        {graph.pages
          .filter((p) => p.id !== page.id)
          .map((p) => (
            <Link key={p.id} className="link link-internal" href={`/${p.id}`}>
              {p.shortTitle}
            </Link>
          ))}
      </nav>
    </main>
  );
}
