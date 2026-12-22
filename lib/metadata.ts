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
    title: `${SITE_NAME} — Technology Innovation Studio`,
    description: 'Closing the gap between what’s imagined and what’s real. Our Los Angeles studio draws on graphic design to build prototypes and interactive experiences.',
  },
  about: {
    description: 'Meet founder Jono Brandel and see how our independent Los Angeles studio uses sketches, software, and prototypes to explore ideas with clients.',
  },
  offerings: {
    description: 'Explore five ways to work with Something’s Working, from researching emerging technology and testing a prototype to designing a signature interaction.',
  },
  projects: {
    description: 'See how we explored Swan Lake with Miami City Ballet, built tools for Dataland, and connected writing to the Smithsonian’s collection.',
  },
  contact: {
    description: 'Tell us what you’re making, who it’s for, and what’s still unresolved. We work with teams in Los Angeles and around the world.',
  },
  dataland: {
    description: 'How Jono Brandel worked with Refik Anadol Studio on Dataland’s museum website, Living Encyclopedia, and interactive kiosks.',
  },
  'miami-city-ballet': {
    title: documentTitle('Art and Technology at Miami City Ballet'),
    description: 'How Jono Brandel and Miami City Ballet explored light, motion, and new media art as ways to bring Swan Lake beyond the stage.',
  },
  'write-with-open-access': {
    description: 'As you write, this text editor finds images from the Smithsonian’s collection. See how the team built the prototype for Cooper Hewitt.',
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
