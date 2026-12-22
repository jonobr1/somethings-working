import type { Metadata } from 'next';
import { pageById, pageHref, runsToText } from './graph';
import { loadGraph } from './graph.server';
import { documentTitle, SITE_NAME, SITE_URL } from './site';

const image = {
  url: new URL('/social-preview.png', SITE_URL),
  alt: 'The Something’s Working wordmark surrounded by pages connected with colored curves on a grid.',
};

// Use the page title unless it needs more context outside the canvas.
const previews: Record<string, { title?: string; description: string }> = {
  home: {
    title: `${SITE_NAME} — Design Innovation Studio`,
    description: 'A Los Angeles design innovation studio rooted in graphic design and creative technology. We help teams explore ideas, test prototypes, and launch new experiences.',
  },
  about: {
    description: 'Work directly with the designers and developers at Something’s Working. Meet founder Jono Brandel and see how our Los Angeles studio explores new ideas.',
  },
  offerings: {
    description: 'Compare five ways to work with our design innovation studio. Choose a direction, test a prototype, bring an idea to life, or refine an interaction.',
  },
  projects: {
    description: 'Explore design projects with Dataland, Miami City Ballet, and Cooper Hewitt, from a museum experience before opening day to a ballet imagined in light.',
  },
  contact: {
    description: 'Who are you trying to reach? What would you like them to be able to do? Tell us where you’re stuck, even if you’re still figuring out what to make.',
  },
  dataland: {
    description: 'More than 2,000 people tried Living Encyclopedia at one pop-up before Dataland opened. See how the website and ticketing decisions still shape a visit.',
  },
  'miami-city-ballet': {
    description: 'Two Swan Lake concepts helped Miami City Ballet choose a different direction. The company went on to secure Knight Foundation funding for new programming.',
  },
  'write-with-open-access': {
    description: 'Discover Smithsonian objects through your own words in ten languages. Write with Open Access was one of seven prototypes commissioned by Cooper Hewitt.',
  },
};

export async function metadataForPage(id: string): Promise<Metadata> {
  const page = pageById(await loadGraph(), id);
  if (!page) return {};

  const canonical = pageHref(page.id);
  const preview = previews[page.id];
  const title = preview?.title ?? documentTitle(page.title);
  const lede = page.blocks.find((b) => b.type === 'lede') ?? page.blocks.find((b) => b.type === 'h1');
  const description = preview?.description || runsToText(lede?.runs) || page.title;

  return {
    title,
    description,
    alternates: { canonical },
    robots: { 'max-image-preview': 'large' },
    openGraph: {
      title,
      description,
      siteName: SITE_NAME,
      url: canonical,
      images: [{ ...image, width: 1200, height: 630, type: 'image/png' }],
      ...(page.kind === 'case-study'
        ? { type: 'article', modifiedTime: page.citation.updated ?? undefined }
        : { type: 'website' }),
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      images: [image],
    },
  };
}
