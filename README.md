# Something’s Working — infinite canvas prototype

Each page sits at a fixed position on one continuous 2D plane. Animated
Bézier curves connect the pages. Pan and zoom to explore, or follow a
link to move the camera to a page or a heading.

On a touch screen, use these gestures on the canvas or text.

- **Double-tap** to zoom in one step around that point. If you’re already
  closer than the page’s reading size, double-tap to return to reading size.
- **Tap with two fingers** to zoom out one step around their midpoint.
- **Double-tap and hold the second tap** to zoom continuously. Drag down to
  zoom in or up to zoom out. Lift your finger to stop.

Each step doubles or halves the scale over 350 ms. Reduced motion makes
steps immediate. A drag or pinch can interrupt a step at any time.

See the [original design record](docs/superpowers/specs/2026-12-01-infinite-canvas-design.md).

## Run

```bash
npm install
npm run dev
```

For a production preview while the dev server is running, keep its build
in a separate directory.

```
NEXT_DIST_DIR=.next-prod npm run build
NEXT_DIST_DIR=.next-prod npx next start -p 3001
```

## Google Analytics

The [Google tag](https://developers.google.com/tag-platform/gtagjs) for
`somethingsworking.com` uses the Vercel **Production** variable
`GOOGLE_TAG_ID` (`GTM-N27N75VT`). The container routes traffic to GA4
stream `G-EJR8YQ9PY9`. Redeploy after changing the variable. The tag stays
off in development, on Vercel previews and in builds without a container ID.

Keep [history-based page views](https://developers.google.com/analytics/devguides/collection/ga4/single-page-applications)
enabled under **Enhanced measurement → Page views → Show advanced settings**.
The shared layout loads the tag once. GA4 tracks the initial visit and
subsequent routes as the canvas updates browser history. To verify, open
the live site, follow a link to another page and check both page views
in **Reports → Realtime**.

The tag disables Google signals and ad personalization. It uses standard
analytics cookies and starts without a consent prompt.

## Edit the opening animation

```bash
npm run editor
```

This opens the [local Anime.js v5 editor](http://127.0.0.1:3148/)
with **Studio intro** selected. Scrub the timeline or select a track to
change its timing and easing. **Save** writes changes to
[`app/canvas/intro.ts`](app/canvas/intro.ts). The editor starts its own Next
dev server in `.next-editor` and a local save server on port 7348. Ctrl+C
stops both. Use `BROWSER=none npm run editor` to open the URL yourself.

**Pan right** moves across the viewport-high HTML wordmark in five 440 ms
beats. Each “o” has its own italic cue. **Full name** uses Sine Out
(`outSine`) for a 350 ms pullback. After a 930 ms hold, **Frame Home** uses
Sine In Out (`inOutSine`) for 350 ms. Its single `home` value drives both
position and scale, so adjusting the track keeps the zoom origin fixed.

On the public site, a click, a wheel gesture, Escape, Space or Tab skips the
intro. Direct links and in-app navigation skip it automatically. Outside the
intro, the two “o”s alternate between upright and italic, one change per
second while either is in view. Reduced motion disables both animations.

### Check intro smoothness

Open the browser console and load [/?profileIntro=1](http://localhost:3001/?profileIntro=1)
on the production preview above. Keep the tab in front and let the intro
finish. The console prints one table for the run. Normal visits and the
timeline editor skip the profiler.

- **gaps** counts frame intervals longer than 1.5 times the median interval
  for this run. At 60 Hz that usually means over 25 ms.
- **p95 ms** is the interval that 95% of samples in that phase meet or beat.
  **worst ms** shows the longest interval, and **at ms** gives its end time
  from the start of playback. **Handoff** covers the two frames after landing.

These measure camera updates. For a visible hitch with steady update times,
record a reload in the browser's Performance panel and inspect the frames
and painting around that point. Compare several runs on the same device
and viewport, including a fresh load.

## Browser checks

```bash
npx playwright install chromium webkit
npm run test:browser
```

The suite builds into `.next-prod`, serves on loopback port 3286 and checks a
desktop Chromium viewport and a touch viewport in WebKit. Stop any preview
using that directory or port first.

## Content pipeline

```
content/pages/*.md  +  content/layout.json
        │
        └── scripts/build-graph.mjs ──► content/graph.json
```

`npm run graph` regenerates the graph, and `prebuild` runs it automatically.

To keep a short name on one line, write `{{Los Angeles}}` in the Markdown
or `[{{Jono Brandel}}](https://www.jono.fyi/)` for a linked name. In JSX,
use `<NoWrap>Los Angeles</NoWrap>` from [no-wrap.tsx](app/canvas/no-wrap.tsx).

- **`content/pages/*.md`** — the copy. Frontmatter carries the Google Doc tab
  id and the citation metadata. Headings take `{#anchor}`, and `doc=h.xxxx`
  records the doc's own heading id. Internal links are `[label](page:slug#anchor)`.
- **`content/layout.json`** — authored coordinates. The desktop and phone
  measures share the same page origins.
- **`content/graph.json`** — pages, blocks, citations, edges, ports and the two
  layouts. Keep the interactive block heights in `app/canvas.css` and
  `scripts/build-graph.mjs` in sync and regenerate this file after changes.

`GRAPH_URL` overrides the committed file with a Google Cloud Storage object,
cached by Next for an hour and tagged `graph` for on-demand revalidation.
When using this override, update the remote graph after changing the layout
so shared links land at the new heading positions.

## Project media

Each case study has a `::cover` near the top. On Projects, the image,
title and arrow all follow the matching study link. A single tap on a cover
waits for the double-tap interval to pass. A second touch, drag, pinch or
wheel zoom cancels navigation. Mouse clicks and keyboard activation are
immediate. The browser can request a higher-resolution cover when zoomed in.

Keep the files in `public/media/<case-study-slug>/`. Each media line in
the Markdown gives the filename, an accessible description and a caption.
Include the year the image or film was made in each caption. If the
sentence already gives the date, there's no need to repeat it at the end.
Clips, hosted posts and sequence steps also need a short control label.

```md
::cover
research-beta.webp | A plant photograph beside a violet point cloud. | Living Encyclopedia in public beta, December 2024.

::media
calendar.webp | Available dates outlined in white. | The ticket calendar on our 2025 working staging site.

::media
dream.mp4 | A plant forms from a field of points and dissolves. | Nine second timelapse of Dream Mode. · 2025 | Dream Mode

::media youtube=lkbrWTHyr3I
curaturae.webp | Curaturae appears among paintings and prints. | An early film about the writing tool. · 2021 | Introducing Curaturae

::media instagram=Deu1OrFEtMc
kiosk.webp | Three maps of the galleries. | Visitors can wear their routes home. · 2026 | DATA.SHIRT
```

- Include a 960-pixel-wide `-960.webp` variant beside each full-size cover.
- For a silent inline MP4, include a matching `-poster.webp` at the video's
  dimensions. The poster holds the space until Play. The crossed-out
  speaker indicates that the clip has no audio track. Only the timeline
  captures a drag. Leaving the clip, switching pages or hiding the tab
  pauses playback. Without scripts the browser supplies the controls.
- Hosted films and posts use one local WebP as their poster. Only a tap
  or click loads the provider. YouTube plays in the column unless the
  player would be too large for the viewport. An enlarged film or the
  Instagram carousel opens in a fitted dialog. Close returns control to
  the canvas. Posters link directly to the provider without JavaScript.
- Group several WebP lines of the same aspect ratio under one `::media`
  to create a manual sequence. Use the labels or arrow keys to advance.
  The tallest caption sets the space for the whole sequence.

Run `npm run graph` after editing a figure. The build reads the images
and posters to reserve whole baselines at both column widths.

## Routes and rendering

The Next.js App Router serves each page at its own path, including
`/about`, `/offerings` and `/dataland`. Home lives at `/`, with `/home`
as an alias. Fragments such as `/offerings#build-the-proof` select a heading
or open an accordion panel. The sitemap lists each canonical page once.
Each route renders its focused page in full on the server. With scripting
disabled the same HTML reads as a document.

- [`app/layout.tsx`](app/layout.tsx) keeps the canvas mounted across routes.
  [`canvas-root.tsx`](app/canvas/canvas-root.tsx) handles real links,
  Back and Forward, direct entry and resizing. Following a link adds a
  history entry. Settling on a page after a gesture replaces the current
  entry. Free movement keeps the last readable URL.
- [`middleware.ts`](middleware.ts) redirects old `/?p=…&a=…` bookmarks to the
  corresponding path and fragment. The client can still restore old
  `/?c=x,y,scale` bookmarks. It removes the coordinates from the address bar.
- [`scene.tsx`](app/canvas/scene.tsx) drives the camera with Two.js ZUI.
  Each frame applies the same transform to the HTML pages and wordmark
  and to the grid, connectors and page textures in [`overlay.ts`](app/canvas/overlay.ts).
- [`blocks.tsx`](app/canvas/blocks.tsx) renders the prose and the five
  offering buttons. Exactly one panel is open. The body has equal side
  margins matching the title’s indent. Each closed heading takes three
  baselines, and the shared detail area reserves eleven desktop or sixteen
  phone baselines so the next section stays in place. Use the
  arrow keys, Home or End to move between headings and Enter or Space
  to open one.

## Link cards

On studio pages, a `::cta` block with an internal link creates a centered
card. Separate links with `·` or `•` to create a row. On desktop, 5:2 cards
stack the icon, title and description. Phone cards and case study cards
at any width show only the icon and title.

Rows with more than two desktop cards or one phone card become a
[carousel](app/canvas/card-carousel.tsx). The dots select the leading card.
On phones the next card peeks in from the right. Tapping the preview brings
it fully into view. Tapping the full card follows the link.
While in view, the row advances one card every four seconds. Hover or
keyboard focus suspends rotation. After a click, tap or pointer exit,
the timer restarts after one second of quiet. Reduced motion leaves the
dots available for manual navigation. Without JavaScript, all links wrap.

Home pairs a contact card with an external Substack card. Each offering
with a published case study uses a compact card for its evidence link.
Use the case study’s full page title as the link text, even when linking to a section.
[Marquee](app/canvas/marquee.tsx) scrolls the title only when it exceeds
the available width and the card is in view. With reduced motion or
scripting disabled, the full title can wrap inside the card.

[ContentLink](app/canvas/content-link.tsx) pairs each destination with a
filled Phosphor icon and an optional description. A section can have its own
icon, as in the Dataland ticketing link. The link text comes from Markdown.
Internal cards use the page label color. For an external card, add its URL
and color to the destination list. Hover or focus a card to expand that color
from the icon and slide in white text. Card titles and project buttons match
the 18px body copy. Card descriptions use 16px. Cards and project buttons
share a 300 ms transition. Touch devices use a solid pressed state on cards.
Reduced motion applies the final colors immediately.

## Trusted by

Home and About each have a `::clients` block. Edit the names separated by
`·` in the corresponding Markdown file and run `npm run graph`. Add new
artwork to [public/clients](public/clients) and set its display width in
[trusted-by.tsx](app/canvas/trusted-by.tsx).

One row moves left while the page is in focus and the strip is in view.
Hovering over the logos or moving focus away pauses the marquee.
The logos fade with the surrounding text as you zoom out. The canvas draws
one row of gray blocks at the same zoom levels as the text bands.
Reduced motion and the no-script layout show all the logos in a static list
at reading size.

The [Figma logo sheet](https://www.figma.com/design/nVVAvp1FVC7w1Ul7UOM6Zn/?node-id=41-1514)
supplies the marks, including the Google wordmark for Google Arts & Culture,
the [Clockshop export](https://www.figma.com/design/nVVAvp1FVC7w1Ul7UOM6Zn/?node-id=41-1532)
and the [WITHIN wordmark](https://www.figma.com/design/nVVAvp1FVC7w1Ul7UOM6Zn/?node-id=185-3801).
The Smithsonian uses the black secondary signature from page 29 of its
[brand guidelines](https://logo.si.edu/wp-content/uploads/2018/07/si_brandguide_12-08-22.pdf#page=29).

## How we work

The `::cycle` block uses the [desktop](https://www.figma.com/design/nVVAvp1FVC7w1Ul7UOM6Zn/?node-id=157-470)
and [phone](https://www.figma.com/design/nVVAvp1FVC7w1Ul7UOM6Zn/?node-id=157-487)
SVGs in `public/`. Each ring contains three pairs of paths, with the stroke
first and the arrowhead second. [WorkCycle](app/canvas/work-cycle.tsx) advances
[Two.Path.ending](https://two.js.org/docs/path/#ending) with Ease In Out Sine
on each stroke and turns its arrowhead along the curve. Each time the ring
enters the viewport, it runs once from
Define through Iterate and Deliver and back to Define. The panel below matches
the active step's color and reveals its description word by word. Selecting
a step by click, tap or keyboard keeps its description in place until the ring
leaves the viewport. Reduced motion shows the completed ring and full text
immediately. The steps also work without JavaScript.

In [Home](content/pages/home.md), put one step per line under `::cycle` in
the order of the arrows. Separate the title, caption and each paragraph
with `|`. The longest description determines the height of the shared area.

## Project links and credits

For case studies and external resources, put the main link first in a
`::cta` block. It renders as a centered
[Interactive Hover Button](app/canvas/interactive-hover-button.tsx)
adapted from [Magic UI](https://magicui.design/docs/components/interactive-hover-button)
under the [MIT license](docs/licenses/magic-ui.md). An external link after
`·` appears as a smaller link below the button, as on Home for Two.js.
Case studies can also use an internal follow-up link. Email links, inline
links and sources keep their usual styles.

Each `::sources` block renders a numbered bibliography in the main column.
Use one reference per line. Separate fields with a vertical bar and leave
unknown authors or dates empty. The title links to the original source.

```md
::sources
[Title](https://example.org/article) | Author | Publication | Date | Annotation.
```

The publication can include a platform in parentheses. The layout keeps
Google Slides IDs in the link and shows shorter web addresses in the text.
