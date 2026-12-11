'use client';

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { Canvas } from 'react-two.js';
import type { Graph, Layout, LayoutName, Page, Placement } from '@/lib/graph';
import { runsToText, splitMarginalia } from '@/lib/graph';
import { assignColors } from '@/lib/palette';
import { BlockView, CitationBlock, Copy, MarginNote } from './blocks';
import { BODY } from './overlay';
import { Playback } from './playback';
import { Scene, type Place, type SceneBridge } from './scene';

type Focus = { pageId: string; anchor: string | null };

/* Which measure this viewport gets.
 *
 * A media query rather than a user-agent string, because the thing that
 * decides is the viewport and not the device: a desktop window dragged narrow
 * should get the phone measure, and a user-agent read once at load cannot
 * know that it happened. The second clause is the navigator half of it —
 * `pointer: coarse` catches a phone held in landscape, which is 812 wide and
 * would otherwise be handed a desktop column it has no height for. */
const PHONE = '(max-width: 760px), (pointer: coarse) and (max-width: 940px)';

function useMeasure(): LayoutName {
  return useSyncExternalStore(
    (notify) => {
      const mq = window.matchMedia(PHONE);
      mq.addEventListener('change', notify);
      return () => mq.removeEventListener('change', notify);
    },
    () => (window.matchMedia(PHONE).matches ? 'phone' : 'desktop'),
    // The server has no viewport. It renders the desktop measure and the
    // client corrects on mount; the prose is identical either way, so this
    // costs a re-render and nothing a crawler can see.
    () => 'desktop',
  );
}

/** Body text smaller than this is not worth framing the marginalia for. */
const LEGIBLE = 11;

/** Blocks beyond the preview arrive in sequence rather than all at once. */
const STAGGER = 42;
const STAGGER_MAX = 560;
/* Measurement waits out that sequence. The line boxes come from
 * `getClientRects`, which includes transforms — and a block part-way through
 * its reveal is still ten pixels low. The first pass lands early so a page
 * that is zoomed away from immediately still has its texture; the second
 * corrects it once nothing is moving. Nothing visible depends on the first
 * one being right, because texture only appears well below reading size. */
const MEASURE_EARLY = 60;
const MEASURE_SETTLED = STAGGER_MAX + 640;

export function CanvasRoot({ graph }: { graph: Graph }) {
  const viewport = useRef<HTMLDivElement | null>(null);
  const surface = useRef<HTMLDivElement | null>(null);
  const overlayEl = useRef<HTMLCanvasElement | null>(null);
  const labels = useRef<HTMLDivElement | null>(null);
  const tokenRef = useRef(1);

  const measure = useMeasure();
  const layout: Layout = graph.layouts[measure];

  const bridge = useRef<SceneBridge>({
    command: null,
    texture: new Map(),
    highlight: null,
    scale: 1,
  });
  const getScale = useCallback(() => bridge.current.scale, []);

  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [pending, setPending] = useState<(Focus & { via: string | null }) | null>(null);
  const [focus, setFocus] = useState<Focus | null>(null);

  const byId = useMemo(() => new Map(graph.pages.map((p) => [p.id, p])), [graph.pages]);

  /* The page a bare `/` opens on. Chosen by kind, not by id or by position:
   * the origin of the plane is a coordinate decision and the first page in
   * reading order is an authoring one, and neither of them has to stay the
   * front door. */
  const homeId = useMemo(
    () => (graph.pages.find((page) => page.kind === 'home') ?? graph.pages[0])?.id ?? null,
    [graph.pages],
  );
  const colors = useMemo(() => assignColors(graph.pages.map((p) => p.id)), [graph.pages]);

  /* Mount the destination before the camera leaves, so nothing is ever seen
   * appearing. Phase one adds it to `open`; phase two, once React has
   * committed, starts the flight. */
  const goTo = useCallback((pageId: string, anchor: string | null, via: string | null = null) => {
    if (!byId.has(pageId)) return;
    setOpen((prev) => (prev.has(pageId) ? prev : new Set(prev).add(pageId)));
    setPending({ pageId, anchor, via });
  }, [byId]);

  /* Proximity mounting. The scene decides — it is the only thing that knows
   * the camera every frame — and hands over the whole set each time it grows.
   * No flight, no focus, no URL: arriving somewhere is not the same as being
   * sent there. */
  useEffect(() => {
    bridge.current.onReveal = (ids: string[]) => {
      setOpen((prev) => {
        let next: Set<string> | null = null;
        for (const id of ids) if (!prev.has(id)) (next ??= new Set(prev)).add(id);
        return next ?? prev;
      });
    };
    return () => { bridge.current.onReveal = undefined; };
  }, []);

  /* The address bar follows the camera, the way a map's does: the URL names
   * the page you are looking at, or the camera itself when you are not
   * looking at one. Written when the camera stops rather than while it moves,
   * and replaced rather than pushed — Back should leave the canvas, not
   * unwind every pan. A page URL stays `/?p=…`, which is the canvas; `/…` is
   * the same page as a plain document, and both are in the sitemap. */
  useEffect(() => {
    bridge.current.onPlace = (at: Place) => {
      const url = at.pageId
        ? `/?p=${at.pageId}${at.anchor ? `&a=${at.anchor}` : ''}`
        : `/?c=${at.x},${at.y},${Number(at.scale.toPrecision(3))}`;
      if (url === window.location.pathname + window.location.search) return;
      window.history.replaceState(null, '', url);
      setFocus(at.pageId ? { pageId: at.pageId, anchor: at.anchor } : null);
    };
    return () => { bridge.current.onPlace = undefined; };
  }, []);

  /* A layout effect, not a frame callback: the destination is already in the
   * DOM by the time this runs, so the flight can begin in the same commit with
   * no frame of latency and nothing a throttled rAF can defer. */
  useLayoutEffect(() => {
    if (!pending || !open.has(pending.pageId)) return;
    const view = viewport.current;
    const place = layout.pages[pending.pageId];
    if (!view || !place) return;

    /* Frame the column and its margin apparatus together — the notes are part
     * of the page, not an afterthought beside it — but only while both fit at
     * a size anyone would read. When they do not, frame the measure and leave
     * the notes a pan to the right, which is where marginalia has always
     * been. On a phone that is the difference between fifteen pixels of body
     * text and seven.
     *
     * Either way the frame gets a little less than the window. A column that
     * met both edges exactly would put the first glyph of every line on the
     * bezel and push the in-text marks, which hang to the left of the measure,
     * off the screen entirely. */
    const spread = place.width + graph.units.gutterGap + layout.gutter;
    const wide = (view.clientWidth * 0.88 * BODY) / spread >= LEGIBLE;
    const framed = wide ? spread : place.width;
    const scale = Math.min(
      graph.camera.maxZoom,
      Math.max(0.3, (view.clientWidth * (wide ? 0.88 : 0.92)) / framed),
    );

    const anchorY = pending.anchor ? place.anchors[pending.anchor]?.y : undefined;
    const y =
      anchorY !== undefined
        ? place.y + anchorY + view.clientHeight / (scale * 3)
        : place.y + Math.min(place.height, view.clientHeight / scale) / 2;

    tokenRef.current += 1;
    bridge.current.command = {
      token: tokenRef.current,
      target: { x: place.x + framed / 2, y, scale },
      viaEdge: pending.via,
    };
    setFocus({ pageId: pending.pageId, anchor: pending.anchor });
    setPending(null);

    const url = `/?p=${pending.pageId}${pending.anchor ? `&a=${pending.anchor}` : ''}`;
    window.history.replaceState(null, '', url);
  }, [pending, open, layout, graph.camera.maxZoom, graph.units.gutterGap]);

  /* The scale the whole plane sits at. The padding is in *scene* units, not
   * screen pixels: a fixed pixel inset eats a short viewport's height long
   * before it eats its width, which would frame the same map differently
   * depending on which axis happened to be tighter. */
  const fitAll = useCallback(
    (view: HTMLElement) => {
      const { minX, minY, maxX, maxY } = layout.bounds;
      const pad = graph.camera.overviewPadding;
      return Math.min(
        view.clientWidth / (maxX - minX + pad * 2),
        view.clientHeight / (maxY - minY + pad * 2),
      );
    },
    [layout, graph.camera.overviewPadding],
  );

  /* Place the surface at the overview before anything renders. Two.js owns
   * the transform from its first tick onward, but that tick is a frame away —
   * and never arrives at all in a backgrounded tab, where rAF is paused.
   * Without this the pages would paint once at raw scene coordinates. */
  useLayoutEffect(() => {
    const view = viewport.current;
    const dom = surface.current;
    if (!view || !dom || dom.style.transform) return;
    const { minX, minY, maxX, maxY } = layout.bounds;
    const scale = fitAll(view);
    dom.style.transform =
      `translate3d(${view.clientWidth / 2 - ((minX + maxX) / 2) * scale}px, ` +
      `${view.clientHeight / 2 - ((minY + maxY) / 2) * scale}px, 0) scale(${scale})`;
    bridge.current.scale = scale;
  }, [layout, fitAll]);

  useLayoutEffect(() => {
    const view = viewport.current;
    if (!view) return;

    // The Safari document has room for the drawing behind the browser bars.
    // Keep its scroll position at the start of the interactive viewport.
    const pinViewport = () => {
      const top = view.offsetTop;
      if (top > 0 && window.scrollY !== top) window.scrollTo(0, top);
    };

    const resize = () => {
      pinViewport();
      const { clientWidth: width, clientHeight: height } = view;
      setSize((prev) => prev?.width === width && prev.height === height ? prev : { width, height });
    };

    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(view);
    if (view.offsetTop > 0) window.addEventListener('scroll', pinViewport, { passive: true });
    return () => {
      observer.disconnect();
      window.removeEventListener('scroll', pinViewport);
    };
  }, []);

  /* Deep link on load. Either a page — /?p=offerings&a=explore-a-possibility —
   * or, when the camera came to rest somewhere that is not a page, the camera
   * itself: /?c=x,y,scale. Both are what the address bar was last left at, so
   * a copied URL reopens the view it was copied from.
   *
   * With neither — a bare `/`, or coordinates that do not parse — the canvas
   * opens on the home page. The plane is still the first thing you see,
   * because the opening flight departs from the overview; it just no longer
   * stops there, which left the front door on a map with no way in. */
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const p = params.get('p');
    if (p && byId.has(p)) { goTo(p, params.get('a')); return; }

    const c = params.get('c');
    const [x, y, z] = (c ?? '').split(',').map(Number);
    if (c && [x, y, z].every(Number.isFinite)) {
      tokenRef.current += 1;
      bridge.current.command = {
        token: tokenRef.current,
        target: {
          x,
          y,
          scale: Math.min(graph.camera.maxZoom, Math.max(graph.camera.minZoom, z)),
        },
      };
      return;
    }

    if (homeId) goTo(homeId, null);
  }, [byId, goTo, homeId, graph.camera.maxZoom, graph.camera.minZoom]);

  /* Changing measure changes every frame on the plane, so whatever the reader
   * was looking at has moved out from under them. Re-frame it. Skipped on the
   * first pass, where the deep link or the overview already owns the camera. */
  const lastMeasure = useRef(measure);
  useEffect(() => {
    if (lastMeasure.current === measure) return;
    lastMeasure.current = measure;
    if (focus) setPending({ ...focus, via: null });
  }, [measure, focus]);

  /* Intercept internal links. They remain real hrefs for crawlers and for
   * middle-click; on a plain click the camera moves instead — and when the
   * link has a wire on the plane, it moves *along* it. */
  const onClick = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      const el = (event.target as HTMLElement).closest<HTMLAnchorElement>('a[data-page]');
      if (!el) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
      event.preventDefault();
      goTo(el.dataset.page!, el.dataset.anchor || null, el.dataset.edgeId || null);
    },
    [goTo],
  );

  const onOver = useCallback((event: React.MouseEvent<HTMLDivElement>) => {
    const el = (event.target as HTMLElement).closest<HTMLAnchorElement>('a[data-edge-id]');
    bridge.current.highlight = el?.dataset.edgeId ?? null;
  }, []);

  /* Line boxes: a rectangle per line of set type, taken from the browser's own
   * layout with a Range over each text node, in scene units. This is what the
   * canvas draws instead of prose once a line is too small to be a line — and
   * because it *is* the layout rather than a guess at it, it cannot drift from
   * the text the way a drawn skeleton did.
   *
   * It is the only thing measured. The wires used to be measured here too,
   * and a socket that is measured is a socket that moves: it sat at its baked
   * place until the page it points into mounted, then slid to wherever that
   * load's text had put the heading. The plane does not work that way — a
   * page is at the same coordinates every time — so the sockets are baked
   * from the estimated anchor rows and nothing on screen revises them. */
  useEffect(() => {
    const host = surface.current;
    if (!host) return;

    const measureTexture = () => {
      const scale = bridge.current.scale || 1;
      const origin = host.getBoundingClientRect();

      const texture = new Map<string, Float32Array>();
      const range = document.createRange();
      for (const node of host.querySelectorAll<HTMLElement>('[data-page-node]')) {
        const id = node.dataset.pageNode;
        if (!id) continue;
        const quads: number[] = [];
        const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
        for (let text = walker.nextNode(); text; text = walker.nextNode()) {
          if (!text.nodeValue || !text.nodeValue.trim()) continue;
          range.selectNodeContents(text);
          // One rect per line fragment, so a paragraph broken around an inline
          // link gives its real pieces and the last line keeps its real rag.
          const rects = range.getClientRects();
          for (let i = 0; i < rects.length; i++) {
            const r = rects[i];
            if (r.width < 1 || r.height < 1) continue;
            quads.push(
              (r.left - origin.left) / scale,
              (r.top - origin.top) / scale,
              r.width / scale,
              r.height / scale,
            );
          }
        }
        if (quads.length) texture.set(id, new Float32Array(quads));
      }
      bridge.current.texture = texture;
    };

    const early = window.setTimeout(measureTexture, MEASURE_EARLY);
    const settled = window.setTimeout(measureTexture, MEASURE_SETTLED);
    window.addEventListener('resize', measureTexture);
    return () => {
      window.clearTimeout(early);
      window.clearTimeout(settled);
      window.removeEventListener('resize', measureTexture);
    };
  }, [open, layout]);

  return (
    <div className="viewport" ref={viewport} onClick={onClick} onMouseOver={onOver}>
      {/* Embellishments — the world grid, frames, labels, prose texture, link
        * curves and sockets — behind the prose, drawn in screen space from the
        * camera the scene below owns. */}
      <canvas className="overlay-layer" ref={overlayEl} aria-hidden="true" />

      <div className="scene-layer" aria-hidden="true">
        {size && (
          <Canvas type="SVGRenderer" width={size.width} height={size.height} autostart>
            <Scene
              graph={graph}
              layout={layout}
              bridge={bridge}
              surfaceEl={surface}
              viewportEl={viewport}
              overlayEl={overlayEl}
              labelsEl={labels}
            />
          </Canvas>
        )}
      </div>

      <div className="surface" ref={surface} data-measure={measure}>
        {graph.pages.map((page) => (
          <PageNode
            key={page.id}
            page={page}
            place={layout.pages[page.id]}
            gutter={layout.gutter}
            open={open.has(page.id)}
            focused={focus?.pageId === page.id}
            color={colors.get(page.id) ?? 'var(--ink)'}
            getScale={getScale}
            onOpen={() => goTo(page.id, null)}
          />
        ))}
      </div>

      {/* The map's own labels, placed every frame by the scene. Anchors, so
        * they are crawlable and middle-clickable; the click handler above
        * turns a plain click into a camera move. */}
      <div className="labels" ref={labels}>
        {graph.pages.map((page) => (
          <a
            key={page.id}
            className="page-label"
            href={`/${page.id}`}
            data-page={page.id}
            data-anchor=""
            style={{ ['--page' as string]: colors.get(page.id), display: 'none' }}
          >
            {page.shortTitle}
          </a>
        ))}
      </div>
    </div>
  );
}

function PageNode({
  page,
  place,
  gutter,
  open,
  focused,
  color,
  getScale,
  onOpen,
}: {
  page: Page;
  place: Placement;
  gutter: number;
  open: boolean;
  focused: boolean;
  color: string;
  getScale: () => number;
  onOpen: () => void;
}) {
  const article = useRef<HTMLElement | null>(null);
  const { column, notes } = useMemo(() => {
    const split = splitMarginalia(page);
    /* The map label, the page's own heading and a leading eyebrow that only
     * repeats one of them are three ways of saying the same word. Keep the
     * heading — it is the one that is set, anchored and read aloud — and drop
     * the eyebrow when it adds nothing. */
    const said = new Set([page.title, page.shortTitle, page.kind.replace('-', ' ')]
      .map((t) => t.trim().toLowerCase()));
    const column = split.column.filter(
      (b, i) => !(i === 0 && b.type === 'eyebrow' && said.has(runsToText(b.runs).trim().toLowerCase())),
    );
    return { column, notes: split.notes };
  }, [page]);
  /* Likewise the kicker: it names the kind of page this is, which is worth
   * saying for a case study and is noise when it is the title again. */
  const kind = page.kind.replace('-', ' ');
  const kicker = kind.toLowerCase() === page.title.trim().toLowerCase() ? '' : kind;
  /* The closed state shows a prefix of the column — never a filtered subset.
   * Same blocks, same order, same container, same type scale as the open
   * state, so opening a page only ever appends below; nothing already on
   * screen moves by a pixel. Cut after the lede, or after three blocks. */
  const preview = useMemo(() => {
    const lede = column.findIndex((b) => b.type === 'lede');
    return column.slice(0, lede >= 0 ? lede + 1 : Math.min(3, column.length));
  }, [column]);
  const anchorIndex = useMemo(
    () => new Map(notes.map((n, i) => [n.attach ?? `note-${i}`, i])),
    [notes],
  );

  return (
    <div
      className={`page-node${focused ? ' is-focused' : ''}${open ? ' is-open' : ''}`}
      data-page-node={page.id}
      data-kind={page.kind}
      style={{
        left: place.x,
        top: place.y,
        width: place.width,
        minHeight: place.height,
        ['--page' as string]: color,
        ['--gutter' as string]: `${gutter}px`,
      }}
    >
      <header className="page-head" data-no-speech>
        <div className="page-head-row">
          <span className="page-kind">{kicker}</span>
          <span className="page-tab">{page.tabId}</span>
        </div>
        <h2 className="page-name">
          <a href={`/${page.id}`} data-page={page.id} data-anchor="">
            <Copy text={page.title} />
          </a>
        </h2>
        <Playback container={article} title={page.title} getScale={getScale} />
      </header>

      <aside className="gutter" data-no-speech>
        <CitationBlock page={page} />
        {notes.map((note, i) => (
          <MarginNote key={i} block={note} index={i} />
        ))}
      </aside>

      <article
        className={`prose${open ? '' : ' is-preview'}`}
        ref={article}
        onPointerDown={(event) => event.stopPropagation()}
      >
        {(open ? column : preview).map((block, i) => {
          const mark = open && block.anchor ? anchorIndex.get(block.anchor) : undefined;
          /* Everything the preview already showed is exactly where it was, and
           * is left alone. Only what the opening actually added arrives, in
           * reading order, a beat apart. Opacity and transform only — a block
           * that animated its height would move the blocks below it. */
          const fresh = open && i >= preview.length;
          return (
            <div
              className={`block${fresh ? ' is-fresh' : ''}`}
              key={i}
              data-block={block.type}
              style={
                fresh
                  ? { animationDelay: `${Math.min((i - preview.length) * STAGGER, STAGGER_MAX)}ms` }
                  : undefined
              }
            >
              {mark !== undefined && (
                <sup className="in-text-mark" data-no-speech aria-hidden="true">
                  {mark + 1}
                </sup>
              )}
              <BlockView block={block} />
            </div>
          );
        })}
        {!open && (
          <button type="button" className="open-page" onClick={onOpen} data-no-speech>
            Open page
          </button>
        )}
      </article>
    </div>
  );
}
