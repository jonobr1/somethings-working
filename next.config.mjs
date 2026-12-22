/** @type {import('next').NextConfig} */
const nextConfig = {
  // Lets a production build run without clobbering the dev server's .next:
  //   NEXT_DIST_DIR=.next-prod npm run build
  //   NEXT_DIST_DIR=.next-prod npx next start -p 3001
  distDir: process.env.NEXT_DIST_DIR || '.next',
  ...(process.env.NEXT_PUBLIC_INTRO_EDITOR === '1' && { devIndicators: false }),
};

export default nextConfig;
