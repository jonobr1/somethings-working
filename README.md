# Something’s Working — infinite canvas prototype

One continuous 2D plane. Each page of the site copy sits at permanent
coordinates; internal links are drawn as animated bezier curves between the
pages they join. Pan and zoom behave like Figma, and a camera flies to a page
or to an anchor inside one.

Design record: [`docs/superpowers/specs/2026-12-01-infinite-canvas-design.md`](docs/superpowers/specs/2026-12-01-infinite-canvas-design.md)

## Run

```bash
npm install
npm run dev
```

To build while the dev server is running, send the build somewhere else —
they otherwise share `.next/` and the dev server starts returning 500s:

```
NEXT_DIST_DIR=.next-prod npm run build
NEXT_DIST_DIR=.next-prod npx next start -p 3001
```

Worth doing when you are judging motion: React's dev build double-renders
every component, which costs about 100ms on each navigation. That stall is
not in the production bundle, so flight smoothness should only ever be
judged against `next start`.

## Content pipeline

```
content/pages/*.md  +  content/layout.json
        │
        └── scripts/build-graph.mjs ──► content/graph.json
```

`npm run graph` regenerates it; `prebuild` runs it automatically.

- **`content/pages/*.md`** — the copy. Frontmatter carries the Google Doc tab
  id and the citation metadata. Headings take `{#anchor}`, and `doc=h.xxxx`
  records the doc's own heading id. Internal links are `[label](page:slug#anchor)`.
- **`content/layout.json`** — authored coordinates. Nothing is computed or
  simulated; a page is where it is put.
- **`content/graph.json`** — pages, blocks, citations, edges, ports, and a
  vector text-density texture per page.

`GRAPH_URL` overrides the committed file with a Google Cloud Storage object,
cached by Next for an hour and tagged `graph` for on-demand revalidation. The
eventual Doc→JSON importer replaces only the front half of `build-graph.mjs`.

## Architecture

- **`app/canvas/scene.tsx`** — the Two.js SVG scene: edges, ports, node frames,
  text texture. One `useFrame` loop is the single clock: it advances the camera
  flight, mirrors the transform onto the DOM layer, and eases edge endpoints.
- **`app/canvas/canvas-root.tsx`** — mounting, link interception, anchor
  measurement, history.
- **`app/canvas/blocks.tsx`** — blocks to semantic HTML. Used by both the canvas
  and the document routes.
- **`lib/camera.ts`** — flight planning. Zoom out, travel, zoom back in, as one
  arc in log-scale space.

Prose is real DOM, not scene text, because `<Canvas>` accepts only react-two.js
children and `Two.Text` is a single unwrapped string. Two upstream issues would
let the prose move into the scene graph:

- jonobr1/react-two.js#41 — `<ForeignObject>`, HTML interleaved in the SVG scene
- jonobr1/two.js#907 — `Two.TextBlock`, wrapped prose with queryable geometry

Until then the DOM layer is a sibling whose transform is written from the same
camera state in the same frame. The component boundary does not change when
`<ForeignObject>` lands; step 2 of the frame loop simply disappears.

## SEO

Every page is also a complete server-rendered document at `/[slug]`, built from
the same blocks by the same components, and listed in `/sitemap.xml`. Internal
links on the canvas are real `<a href>` that the canvas intercepts on click.
`/dataland` serves ~1,600 visible words with twelve anchored headings.
