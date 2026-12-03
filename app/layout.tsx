import type { Metadata } from "next";
import "@fontsource/instrument-serif/400.css";
import "@fontsource/instrument-serif/400-italic.css";
import "@fontsource/instrument-sans/400.css";
import "@fontsource/dm-mono/400.css";
import "./globals.css";
import "./canvas.css";

export const metadata: Metadata = {
  title: "Something’s Working",
  description: "Closing the gap between what’s imagined and what’s real.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
