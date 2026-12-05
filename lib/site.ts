/**
 * Who this site says it is, in one place.
 *
 * The origin was written out in the sitemap and nowhere else, which meant the
 * canonical links resolved against whatever host happened to serve the page —
 * fine on the live domain, and wrong on every preview deployment, where each
 * copy then declared itself the original. `metadataBase` in the root layout
 * reads from here, so one constant settles the sitemap, the canonicals, the
 * robots file and the Open Graph URLs together.
 */

/** No trailing slash: everything below joins paths onto it. */
export const SITE_URL = (process.env.SITE_URL ?? 'https://somethingsworking.com').replace(/\/$/, '');

export const SITE_NAME = 'Something’s Working';

/**
 * A document's `<title>`: the page, then the studio — unless the page is
 * already called that, which is how the home document introduced itself as
 * "Something's Working — Something's Working" in search results.
 *
 * The comparison ignores the apostrophe, because the pages are written with a
 * typewriter apostrophe and the studio's name is set with a typographic one.
 * They are the same word and only one of them should be in the title.
 */
export function documentTitle(pageTitle: string) {
  const plain = (s: string) => s.replace(/['’]/g, '').trim().toLowerCase();
  return plain(pageTitle) === plain(SITE_NAME) ? SITE_NAME : `${pageTitle} — ${SITE_NAME}`;
}
