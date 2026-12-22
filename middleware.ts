import { NextResponse, type NextRequest } from 'next/server';
import { pageHref } from '@/lib/graph';

// Bookmarks from the original canvas should load the destination HTML,
// including its metadata, even if JavaScript is disabled.
export const config = {
  matcher: [{ source: '/', has: [{ type: 'query', key: 'p' }] }],
};

export function middleware(request: NextRequest) {
  const url = request.nextUrl.clone();
  const page = url.searchParams.get('p');
  if (!page || !/^[a-z0-9-]+$/.test(page)) return NextResponse.next();
  url.pathname = pageHref(page);
  url.hash = url.searchParams.get('a') ?? '';
  url.searchParams.delete('p');
  url.searchParams.delete('a');
  return NextResponse.redirect(url, 308);
}
