import { metadataForPage } from '@/lib/metadata';

export const revalidate = 3600;

export function generateMetadata() {
  return metadataForPage('home');
}

// The shared layout renders the focused page, including its server HTML.
export default function Home() {
  return null;
}
