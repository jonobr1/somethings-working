import type { Metadata, Viewport } from "next";
import { loadGraph } from "@/lib/graph.server";
import { SITE_NAME, SITE_URL } from "@/lib/site";
import { CanvasRoot } from "./canvas/canvas-root";
import { GoogleAnalytics } from "./google-analytics";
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

export const viewport: Viewport = { viewportFit: "cover" };

const editor = process.env.NODE_ENV === 'development' && process.env.NEXT_PUBLIC_INTRO_EDITOR === '1';

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const graph = await loadGraph();
  return (
    // The editor sets its own --tweaks-gui-scale on <html> before hydration.
    <html lang="en" suppressHydrationWarning={editor}>
      <head>
        <GoogleAnalytics />
        {editor && <script src="http://localhost:7348/__docked__/iframe.js" />}
      </head>
      <body>
        {/* The scene survives route changes, including a trip back to Home. */}
        <CanvasRoot graph={graph} />
        {children}
      </body>
    </html>
  );
}
