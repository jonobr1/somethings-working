# Something's Working — infinite canvas site

Design record · 2026-12-01

## Intent

Replace the single-page mockup with one continuous 2D plane. Each page of the site
copy occupies permanent coordinates on that plane. Internal links are not
navigation — they are drawn, as animated bezier curves between the pages they
join. Pan and zoom behave like Figma; a camera flies to a page or to an anchor
inside one, and permalinks restore that camera.

**Why.** The studio sells work that is hard to categorise, at prices that need
justifying on sight. A conventional page of prose argues for the studio in words;
this argues in behaviour. The copy's own methodology is juxtaposition — "bringing
distinct images, words, tools, or ways of thinking into a relationship that
suggests something new" — and the canvas is that method applied to the studio's
own site. It is also self-referential in a way that is earned rather than cute:
the renderer is Two.js, which the studio maintains, and the text-editor-beside-a-
canvas form is the studio's own prior work (Write with Open Access).

## Goals

- The camera and the navigation are the product. Everything else serves them.
- Make the apparatus of the writing visible: link structure, tags, CTAs, and
  academic marginalia (word count, last updated, author, project timescale,
  cross-references) in the gutters, in the manner of scholia on a classical text.
- Per-page playback in the founder's cloned voice, with Descript-style karaoke
  highlighting at word level.
- Flawless on desktop and mobile, despite being an unorthodox UI for a webpage.
- Crawlable. The copy is the substance; it has to be indexable.

## Non-goals

- Zoom as progressive disclosure. Zoom is spatial only — the same content exists
  at every scale. No level-of-detail where "Offerings" appears far out and project
  detail appears close in.
- A CMS. The JSON is generated and committed/hosted; nobody edits it in a browser.
- Editing, collaboration, or multiplayer. It is a document to read, not a canvas
  to author in.

## Anti-goals

Things that would make this a failure even if it worked:

- **Anything that cuts.** No hard transitions, no pop-in, no snapping, no loading
  states that interrupt a move. The camera is a motion-graphics instrument: every
  change of state is a continuous move with easing and a readable arc. If a page
  has to mount mid-flight, the mount must be invisible inside the move.
- Feeling like a gimmick wrapped around a brochure. The canvas has to carry
  information a normal page cannot.
- Losing the reader. An unorthodox UI that strands someone is worse than a
  conventional one.

## Constraints

- `react-two.js` `<Canvas>` accepts only react-two.js children, and `Two.Text` is
  a single unwrapped string. Both are being addressed upstream —
  jonobr1/react-two.js#41 (`<ForeignObject>`) and jonobr1/two.js#907
  (`Two.TextBlock`) — but the prototype cannot wait on them.
- Content source is JSON, hosted in Google Cloud Storage, fetched and cached
  server-side by Next.js. A Doc→JSON script comes later; for now the JSON is
  generated once from the Google Doc and committed, with a GCS URL switchable by
  env var.
- SVG renderer, not canvas.
- Pages mount on request. Coordinates are permanent regardless of mount state.
- Grows out of the existing app: Next 15, React 19, Instrument Serif / Instrument
  Sans / DM Mono, `#020202` on `#F3F3F5`.

## Approaches considered

**Rendering.** Three ways to get prose onto the plane:

1. *All in the scene.* Hand-break every line into a `Two.Text`. Thousands of SVG
   `<text>` nodes, no semantic HTML, no selection, no screen reader, and karaoke
   would need a Text object per word. Rejected — it loses SEO and playback at once.
2. *Sibling overlay.* HTML in a div above the canvas, transform mirrored from the
   ZUI each frame. Works, but the overlay is a single plane: curves are either
   over all text or under all of it, never woven between pages. Rejected as the
   end state; used as the stopgap until #41 lands, because the component boundary
   is identical.
3. *`<ForeignObject>` in the scene graph.* HTML at a specific depth, inheriting
   the camera transform from its parent group, clippable by scene geometry.
   **Chosen.** Depth becomes document order, so an edge can pass behind one page
   and in front of the next, and there is one camera rather than two.

**Coordinates.** Three ways for a curve to aim at a page that has not mounted:

1. *Bake the layout* — line-break at build time so every heading has a known `y`.
   Exact, but welds the JSON to one font metric and one measure, and mobile cannot
   reflow. Rejected.
2. *Measure on mount* — aim at an estimate, correct on arrival. The correction is
   visible on exactly the links being looked at. Rejected.
3. *Ports, then refine.* **Chosen.** See below.

## The coordinate model

Every page is a node with an authored origin, a fixed column width, and a height
quantised to a band derived from word count. All three live in the JSON. Nothing
is measured to place anything.

A link docks to a **port** on the node boundary — a point on the page's edge,
chosen by the relative direction of the target. Ports are always known, so a
curve to an unmounted page is as correct as a curve to a mounted one. This is
also what an effects composer actually does: edges meet node edges, not arbitrary
interior points.

When a page mounts and the camera is close enough, the endpoint **refines** from
the port to the exact heading anchor inside the page, as a continuous move. The
refinement is the graph resolving detail as you approach, not a correction of an
error. It is the one place where mount state is allowed to change what is drawn,
and it is expressed as motion rather than a swap.

**Addresses.** A page's identity is its Google Doc tab id (`t.ndwaxdifh4jq`),
aliased to a slug (`offerings`). An anchor's identity is the doc heading id
(`h.3hirjfikwstx`), aliased to a slug (`signature-interaction`). The doc's own
internal links already carry both, so the link graph is extracted rather than
authored. The public URL is `/offerings#signature-interaction` — a complete
server-rendered document to a crawler, a camera target to a reader.

**Geography.** Authored to make the backlinks long. Homepage at the origin;
Offerings and Projects pushed far apart on the row below it; About below the
origin; the three case studies in a row beneath Projects. Because each case study
links back to a specific offering, those edges become long diagonals sweeping
across the plane past About and the homepage — which is both the visual signature
and the argument for interleaving.

## Closed pages

A page that has not been opened draws a vector stand-in for its prose: rules at
line pitch, heavier and shorter for headings, derived from the block structure.
It is not level of detail — the content never changes with zoom, and the texture
is keyed to mount state, which the reader controls. Without it the plane reads
as seven empty frames at any distance, which undersells the body of work. The
texture fades out as the real prose fades in.

## Continuity rules

These are the ones that decide whether it feels like motion graphics or like a
website with a zoom feature.

- One camera, one authority: the ZUI's state. Every follower reads it; nothing
  else writes position.
- Every camera change is a tween with an arc — zoom out, translate, zoom in —
  never a linear interpolation of the transform, which reads as a slide.
- Flights pre-mount their destination, so a page is never seen appearing.
- Curves animate their endpoints; they are never rebuilt. A link whose target
  refines moves its anchor, it does not swap paths.
- Nothing fades in on scroll. Opacity changes belong to the camera's distance,
  not to time.
- Interrupting a flight blends into the new one from current velocity.

## Playback

The play button drives a word-level highlight from a timings array per page.
Browser speech synthesis stands in so it demos today, behind the same interface a
real cloned-voice track will use (`{ src, timings: [{ wordIndex, start, end }] }`).
Word geometry comes from DOM ranges while prose is DOM; it moves to
`TextBlock.rectForWord()` when jonobr1/two.js#907 lands.

## What is left to the builder

- Exact easing curves and flight durations; the rules above fix the shape, not the
  numbers.
- Marginalia collision behaviour when two notes in one gutter overlap.
- Mobile gutter treatment: the margins cannot sit beside the column at phone
  width. Likely a tap-to-expand note marker inline, keeping the same data.
- Whether the existing force-directed graph survives as the far-zoom texture or is
  retired.
