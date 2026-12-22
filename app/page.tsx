import type { Metadata } from 'next';

export const revalidate = 3600;

export const metadata: Metadata = {
  title: 'Something’s Working — closing the gap between what’s imagined and what’s real',
  description:
    'Closing the gap between what’s imagined and what’s real. A technology innovation studio rooted in graphic design, presented as one continuous plane.',
  /* Said out loud, because `/home` points here: this is the original. */
  alternates: { canonical: '/' },
};

// The shared layout renders the focused page, including its server HTML.
export default function Home() {
  return null;
}
