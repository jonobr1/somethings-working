import type { Metadata } from "next";
import { SITE_NAME, SITE_URL } from "@/lib/site";
import "@fontsource/instrument-serif/400.css";
import "@fontsource/instrument-serif/400-italic.css";
import "@fontsource/instrument-sans/400.css";
import "@fontsource/dm-mono/400.css";
import "./globals.css";
import "./canvas.css";

export const metadata: Metadata = {
  /* Every canonical, Open Graph URL and sitemap entry resolves against this.
   * Without it Next emits bare paths, which a preview deployment resolves to
   * itself — so each preview declares itself the original of the page it is a
   * copy of. */
  metadataBase: new URL(SITE_URL),
  title: SITE_NAME,
  description: "Closing the gap between what’s imagined and what’s real.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
